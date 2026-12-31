/**
 * 蛟龙大战 · 本地联调权威服务器（零 npm 依赖、零成本、仅局域网测试用）
 *
 * 直接 require('../game.js') 复用与单机完全一致的服务端权威内核 Game：
 * 迷宫、NPC AI、子弹、碰撞、果子、计分、命数全在服务端 20Hz step() 里裁决，
 * 客户端只上报 {t:'input', turn, shoot} 意图，只收快照渲染，不再自己推进权威世界。
 *
 * 微信真机走「局域网通信」规则：基础库 2.4.0+ 允许 wx.connectSocket('ws://<同网段非本机IP>:<PORT>/ws')，
 * 同网段不做域名校验、不要求 wss；本机局域网 IP 192.168.1.5，手机连同一 WiFi 即可。
 * 本文件是「本地测试服务器」，不是生产后端；生产部署见 docs/蛟龙大战-独立Web联机版部署策划.md。
 *
 * 2026-12-26 完善（本地可验证，不碰生产）：
 *   ① 重连接管：客户端带 token 重连，30 秒存档窗口内原龙原位置续上，不用从零开局
 *   ② 心跳清扫：20 秒无消息的死连接主动断开；过期 token 存档与空房一起回收
 *   ③ 房间上限：单房最多 4 条龙，超员回 {t:'full'} 并断开，客户端提示换房
 *   ④ 输入限流：单连接每秒最多 60 条消息，超了丢弃，防卡顿狂发拖垮 tick
 *   ⑤ /rooms 端点：联调时查哪间房几个人，方便两台手机手动进同一间
 *   ⑥ 房间配置（2026-12-26）：地图大小 / NPC 在场数量 / NPC 总数量读 server/net-config.js，
 *      建房和重开都按配置生成（单机不受影响，仍是 13×17）；快照带 killsToWin 给客户端 HUD 显示
 *
 * 启动：node server/local-relay.js [port]   默认 8787
 */
'use strict';
const http = require('http');
const crypto = require('crypto');
const path = require('path');
const kernel = require(path.join(__dirname, '..', 'game.js'));
const { TUNING, applyLevel, Game, createGame, generateMaze } = kernel;
const { NET_CONFIG, sanitizeNetConfig } = require(path.join(__dirname, 'net-config.js'));

// 网络版房间配置（地图大小 / NPC 在场数量 / NPC 总数量），改 server/net-config.js 后重启生效。
// 单机不走这里：单机永远是 13×17、3 在场、10 总数。
const NET_CFG = sanitizeNetConfig(NET_CONFIG);
// 权威内核 TUNING 是全局单例：createRoom / restart 先 applyLevel(1,1) 复位，再叠这份网络配置
function applyNetConfig() {
    TUNING.enemiesOnField = NET_CFG.enemiesOnField;
    TUNING.killsToWin = NET_CFG.npcTotal; // NPC 总数量 = 击杀胜利门槛（Game 的 enemiesRemaining 初值）
    TUNING.npcSpawnTotal = NET_CFG.npcTotal;
}
function mazeOpts() {
    return { cols: NET_CFG.mapCols, rows: NET_CFG.mapRows };
}

const PORT = Number(process.argv[2] || 8787);
const TICK_MS = 50; // 20Hz 权威 tick，与网络版策划一致
const SNAPSHOT_EVERY = 2; // 每 2 tick 广播一次快照（10Hz），足够本地联调
const FIXED_DT = TICK_MS / 1000;
// 联机健壮性四件套（2026-12-26 完善）：重连窗口 / 房间上限 / 心跳超时 / 输入限流
const MAX_PLAYERS = 4;           // 单房最多 4 条龙，超了直接回 full 并断开
const TOKEN_TTL_MS = 30000;      // 掉线后 30 秒内带同一 token 回来可接管原龙原位置
const IDLE_TIMEOUT_MS = 20000;   // 20 秒一条消息都没有 = 死连接，主动清掉
const MAX_MSG_PER_SEC = 60;      // 单连接每秒最多 60 条消息（输入意图 + ping），超了丢弃

const rooms = new Map(); // roomId -> { id, seed, game, players: Map, gone: Map, tick, createdAt }
const conns = new Set(); // 全部活跃连接 { ws, socket, player }，心跳超时清扫用
let connSeq = 0;
// 常开公共房间：玩家随进随出，地图常驻服务端，不随空房删除
const PUBLIC_ROOM_ID = '7788';

function send(ws, obj) {
    if (ws.readyState === 1) ws.send(JSON.stringify(obj));
}
function broadcast(room, obj) {
    const msg = JSON.stringify(obj);
    for (const p of room.players.values()) {
        if (p.ws.readyState === 1) p.ws.send(msg);
    }
}
function makeRoomId() {
    return String(1000 + Math.floor(Math.random() * 9000));
}
let enemySeq = 0;
function packCreature(c) {
    if (!c.snapshotId) c.snapshotId = 'e' + (++enemySeq);
    return {
        id: c.snapshotId,
        cells: c.cells.map((p) => ({ x: p.x, y: p.y })),
        dir: c.dir,
        length: c.cells.length,
        color: c.color,
        accent: c.accent,
        alive: c.alive,
        warning: c.warning || 0,
        invincible: c.invincible || 0,
        shootFlash: c.shootFlash || 0,
        behavior: c.behavior || '',
        aiState: c.aiState || '',
        rageTimer: c.rageTimer || 0,
        rageWarnTimer: c.rageWarnTimer || 0,
        spawnDir: c.spawnDir || null,
        moveProgress: c.moveProgress || 0,
        trail: (c.trail || []).map((p) => ({ x: p.x, y: p.y })),
    };
}
function roomSnapshot(room) {
    const g = room.game;
    const players = [];
    // 按实体对象去重：首位玩家实体同时挂在 'local' 锚点和 pN 两个 key 下，
    // 只算一个玩家（否则单人房快照就有 2 项、双人房 3 项，客户端/测试的
    // players.length===2 语义全乱）。遍历顺序 pN 在 'local' 前，先遇到的带真实 name/color。
    const seenEntity = new Set();
    for (const [id, p] of g.players.entries()) {
        if (!p || seenEntity.has(p)) continue;
        seenEntity.add(p);
        const member = room.players.get(id);
        players.push({
            id,
            name: member ? member.name : (id === 'local' ? '玩家1' : id),
            x: p.cells[0].x, y: p.cells[0].y,
            dir: p.dir,
            desiredDir: p.desiredDir,
            score: g.score,
            alive: p.alive,
            color: member ? member.color : (p.color || '#ffffff'),
            cells: p.cells.map((q) => ({ x: q.x, y: q.y })),
            trail: (p.trail || []).map((q) => ({ x: q.x, y: q.y })),
            moveProgress: p.moveProgress || 0,
            shootFlash: p.shootFlash || 0,
            invincible: p.invincible || 0,
        });
    }
    return {
        t: 'snapshot',
        seq: room.tick,
        serverTs: Date.now(),
        phase: g.phase,
        elapsed: g.elapsed,
        score: g.score,
        kills: g.kills,
        lives: g.lives,
        headLives: g.headLives,
        enemiesRemaining: g.enemiesRemaining,
        killsToWin: TUNING.killsToWin, // 网络版 NPC 总数量由服务端配置决定，客户端 HUD 据此显示目标
        enemiesOnField: TUNING.enemiesOnField,
        playerBulletLoad: g.playerBulletLoad,
        respawnTimer: g.respawnTimer || 0,
        respawnSpot: g.respawnSpot || null,
        respawnDir: g.respawnDir || null,
        mazeSeed: room.seed,
        mazeRows: room.template.rows,
        players,
        enemies: g.enemies.filter((e) => e.alive).map(packCreature),
        bullets: g.bullets.map((b) => ({
            id: b.id, x: b.x, y: b.y,
            dir: { x: b.dir.x, y: b.dir.y },
            owner: b.owner, life: b.life,
        })),
        fruits: g.fruits.map((f) => ({ x: f.x, y: f.y })),
        beacons: g.getBeacons().map((b) => ({ x: b.x, y: b.y, ownerId: b.ownerId })),
    };
}
/** 20Hz 权威推进：服务端跑完整 Game，不信任客户端坐标/分数。 */
function stepRoom(room) {
    room.tick++;
    // 空房（公共房允许无人常驻）：内核 step() 里 getLocalPlayer() 为 null 会抛
    // Cannot read properties of null (reading 'shootFlash')，没人可模拟就直接跳过。
    if (!room.game.getLocalPlayer()) return;
    try {
        room.game.step(FIXED_DT);
    } catch (e) {
        console.error('[蛟龙大战] 房间 ' + room.id + ' 权威步进异常:', e.message);
    }
    // 多人房：单人不该拖全房死。只要还有活玩家，phase 保持 playing，
    // 避免一个人死亡导致所有客户端操作全部失效；只有全员死才保持 dead。
    if (room.game.getPlayers().length > 0 && room.game.phase === 'dead') {
        room.game.phase = 'playing';
    }
    if (room.tick % SNAPSHOT_EVERY === 0) broadcast(room, roomSnapshot(room));
}
function createRoom(roomId, seed) {
    applyLevel(1, 1);
    applyNetConfig();
    const template = generateMaze(seed, mazeOpts());
    const g = createGame(template, seed, {});
    // 服务端权威内核里的单机锚点 'local' 绑定到首个加入者；
    // 其余多玩家通过 players Map 参与 AI/碰撞/定位点，render 快照按 id 拆给各客户端。
    // gone：掉线玩家的「龙位存档」（token -> 位置/长度/颜色），30 秒内重连可原样接管。
    const room = { id: roomId, seed, template, spawns: computeSpawns(template), game: g, players: new Map(), gone: new Map(), tick: 0, createdAt: Date.now() };
    rooms.set(roomId, room);
    return room;
}
// 单机 13×17 原出生坐标（小图沿用老坐标）；大地图按四象限比例找最近的可走格
const SPAWNS_DEFAULT = [
    { x: 2, y: 8 }, { x: 10, y: 8 }, { x: 2, y: 14 }, { x: 10, y: 14 },
];
function computeSpawns(template) {
    const rows = template.rows.length, cols = template.rows[0].length;
    if (cols === 13 && rows === 17) return SPAWNS_DEFAULT;
    const isOpen = (x, y) => y >= 0 && y < rows && x >= 0 && x < cols && template.rows[y][x] === '.';
    const exits = (x, y) => [[1, 0], [-1, 0], [0, 1], [0, -1]].filter(([dx, dy]) => isOpen(x + dx, y + dy)).length;
    const used = new Set();
    const nearest = (ax, ay) => {
        let best = null, bestD = Infinity, fallback = null, fallbackD = Infinity;
        for (let y = 1; y < rows - 1; y++) for (let x = 1; x < cols - 1; x++) {
            if (!isOpen(x, y) || exits(x, y) < 2) continue;
            const d = (x - ax) * (x - ax) + (y - ay) * (y - ay);
            if (used.has(x + ',' + y)) { if (d < fallbackD) { fallbackD = d; fallback = { x, y }; } }
            else if (d < bestD) { bestD = d; best = { x, y }; }
        }
        if (!best) best = fallback;
        if (!best) {
            for (let y = 0; y < rows && !best; y++) for (let x = 0; x < cols && !best; x++) if (isOpen(x, y)) best = { x, y };
        }
        if (best) used.add(best.x + ',' + best.y);
        return best || { x: 1, y: 1 };
    };
    const anchors = [
        [Math.round(cols * 0.25), Math.round(rows * 0.5)],
        [Math.round(cols * 0.75), Math.round(rows * 0.5)],
        [Math.round(cols * 0.25), Math.round(rows * 0.82)],
        [Math.round(cols * 0.75), Math.round(rows * 0.82)],
    ];
    return anchors.map(([ax, ay]) => nearest(ax, ay));
}

const server = http.createServer((req, res) => {
    if (req.url === '/health') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, rooms: rooms.size, tickMs: TICK_MS, authoritative: 'game', maxPlayers: MAX_PLAYERS, config: NET_CFG }));
        return;
    }
    // 房间列表：联调时看哪间房有几个人，方便两台手机手动进同一间
    if (req.url === '/rooms') {
        const list = [];
        for (const room of rooms.values()) {
            list.push({
                id: room.id, players: room.players.size, max: MAX_PLAYERS,
                tick: room.tick, createdAt: room.createdAt, seed: room.seed,
                cols: room.template.rows[0].length, rows: room.template.rows.length,
                killsToWin: TUNING.killsToWin,
            });
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, publicRoom: PUBLIC_ROOM_ID, rooms: list }));
        return;
    }
    res.writeHead(404); res.end('not found');
});

// 手写最小 RFC6455 WebSocket 帧解析（零 npm 依赖，本地联调够用；生产请用 ws 库）
server.on('upgrade', (req, socket) => {
    const key = req.headers['sec-websocket-key'];
    if (!key) { socket.destroy(); return; }
    const accept = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    socket.write('HTTP/1.1 101 Switching Protocols\r\n' +
        'Upgrade: websocket\r\nConnection: Upgrade\r\n' +
        'Sec-WebSocket-Accept: ' + accept + '\r\n\r\n');

    const ws = { readyState: 1, send: (str) => {
        const data = Buffer.from(str, 'utf8');
        const len = data.length;
        let head;
        if (len < 126) { head = Buffer.from([0x81, len]); }
        else if (len < 65536) { head = Buffer.alloc(4); head[0] = 0x81; head[1] = 126; head.writeUInt16BE(len, 2); }
        else { head = Buffer.alloc(10); head[0] = 0x81; head[1] = 127; head.writeBigUInt64BE(BigInt(len), 2); }
        socket.write(Buffer.concat([head, data]));
    }};

    // 连接登记：心跳超时清扫靠它，close 时摘掉
    const conn = { ws, socket, player: null, createdAt: Date.now() };
    conns.add(conn);

    let buf = Buffer.alloc(0);
    let fragOp = 0;          // 分片消息的起始 opcode（0x1 文本 / 0x2 二进制）
    let fragChunks = [];     // 分片载荷累积
    let player = null;
    let winStart = Date.now(); // 输入限流滑动窗口起点
    let winCount = 0;          // 窗口内消息计数
    const close = () => {
        if (ws.readyState !== 1) return;
        ws.readyState = 3;
        conns.delete(conn);
        // 对端 FIN 到达时把服务端这半边也收尾，别留半开连接占着文件描述符
        try { socket.end(); } catch (e) {}
        if (player && player.room) {
            const room = player.room;
            room.players.delete(player.id);
            const wasAnchor = room.game.getLocalPlayer() === player.entity;
            // 掉线不立刻抹掉龙：按 token 暂存 30 秒（位置/长度/颜色），
            // 期间同一 token 回来直接接管原龙，不用从零开局。
            if (player.token) {
                room.gone.set(player.token, {
                    id: player.id, name: player.name, color: player.color,
                    cells: player.entity.cells.map((c) => ({ x: c.x, y: c.y })),
                    dir: player.entity.dir ? { x: player.entity.dir.x, y: player.entity.dir.y } : { x: 1, y: 0 },
                    length: player.entity.cells.length,
                    expireAt: Date.now() + TOKEN_TTL_MS,
                });
            }
            room.game.removePlayer(player.id);
            // 首个锚点掉线时，把 'local' 指向仍在房内的玩家，保证权威内核不空转
            if (wasAnchor) {
                room.game.players.delete('local');
                const next = room.players.keys().next().value;
                if (next) room.game.players.set('local', room.game.players.get(next));
            }
            broadcast(room, { t: 'leave', id: player.id });
            // 常开公共房间不随空房删除；非公共空房由清扫器按 5 秒周期回收
            // if (room.players.size === 0 && room.id !== PUBLIC_ROOM_ID) rooms.delete(room.id);
        }
    };
    socket.on('data', (chunk) => {
        buf = Buffer.concat([buf, chunk]);
        while (buf.length >= 2) {
            const fin = (buf[0] & 0x80) !== 0;
            const op = buf[0] & 0x0f;
            const masked = (buf[1] & 0x80) !== 0;
            let len = buf[1] & 0x7f, off = 2;
            if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; }
            else if (len === 127) { if (buf.length < 10) return; len = Number(buf.readBigUInt64BE(2)); off = 10; }
            const need = off + (masked ? 4 : 0) + len;
            if (buf.length < need) return;
            let payload;
            if (masked) {
                // WebSocket 客户端帧：header + maskKey(4B) + maskedPayload，掩码键在载荷前
                const maskKey = buf.slice(off, off + 4);
                payload = buf.slice(off + 4, off + 4 + len);
                for (let i = 0; i < payload.length; i++) payload[i] ^= maskKey[i % 4];
            } else {
                payload = Buffer.from(buf.slice(off, off + len));
            }
            buf = buf.slice(off + (masked ? 4 : 0) + len);
            if (op === 0x8) { close(); socket.destroy(); return; }
            if (op === 0x9) { socket.write(Buffer.from([0x8a, 0])); continue; }
            if (op === 0xa) continue;
            // RFC6455 分片帧：首帧 opcode=0x1/0x2 且 FIN=0，后续 opcode=0x0，末帧 FIN=1 才合成完整消息
            if (op === 0x1 || op === 0x2) {
                if (!fin) { fragOp = op; fragChunks = [payload]; continue; }
                fragOp = 0; fragChunks = [];
            } else if (op === 0x0) {
                if (!fragOp) continue;
                fragChunks.push(payload);
                if (!fin) continue;
                payload = Buffer.concat(fragChunks);
                const finalOp = fragOp;
                fragOp = 0; fragChunks = [];
                if (finalOp !== 0x1) continue;
            } else continue;
            let msg;
            try { msg = JSON.parse(payload.toString('utf8')); } catch (e) { continue; }
            // 输入限流：单连接每秒超过 60 条消息直接丢弃（不处理、不回复、不断线），
            // 防止真机卡顿时狂发意图把服务端 tick 拖垮。
            const nowTs = Date.now();
            if (nowTs - winStart > 1000) { winStart = nowTs; winCount = 0; }
            if (++winCount > MAX_MSG_PER_SEC) continue;
            if (player) player.lastSeen = nowTs;
            if (msg.t === 'hello') {
                // 默认进常开公共房间；如客户端带 roomId 则进指定房间
                const roomId = String(msg.roomId || PUBLIC_ROOM_ID);
                let room = rooms.get(roomId);
                if (!room) room = createRoom(roomId, (Date.now() + Math.floor(Math.random() * 100000)) >>> 0);
                // 重连接管优先：带同一 token 回来且存档未过期 → 原龙原位置续上，不受满房阻挡
                // （掉线玩家的龙位已暂存在 room.gone，重连是拿回自己的位置，不是新占一个槽）
                const token = String(msg.token || '').slice(0, 64) || ('t' + (++connSeq) + '-' + Date.now().toString(36));
                const resume = room.gone.get(token) || null;
                // 房间满员：回 full 后直接断开，客户端据 t==='full' 提示换房
                if (!resume && room.players.size >= MAX_PLAYERS) {
                    send(ws, { t: 'full', roomId, max: MAX_PLAYERS });
                    ws.readyState = 3;
                    conns.delete(conn); // 没走 close()，这里手动摘连接登记，别漏在清扫表里
                    try { socket.end(); } catch (e) {}
                    return;
                }
                const first = room.players.size === 0;
                const id = resume ? resume.id : 'p' + (++connSeq);
                const color = resume ? resume.color
                    : ['#9dffe4', '#ffe27a', '#ff9fb0', '#8fc8e8'][room.players.size % 4];
                const spawn = resume && resume.cells.length
                    ? { x: resume.cells[0].x, y: resume.cells[0].y }
                    : room.spawns[room.players.size % room.spawns.length];
                const startDir = resume ? (resume.dir || { x: 1, y: 0 }) : { x: 1, y: 0 };
                const startLen = resume && resume.length ? resume.length : TUNING.initialLength;
                let entity;
                if (first) {
                    // 首位玩家直接接管内核自带的 'local' 实体，保证单机计分/命数/复活逻辑原样跑
                    entity = room.game.makeCreature('player', spawn, startDir, startLen);
                } else {
                    entity = room.game.addPlayer(id, spawn, startDir, startLen);
                }
                if (resume && resume.cells.length) {
                    // 恢复原龙：整条身子按存档铺回去，别让重连玩家缩成一颗头
                    entity.cells = resume.cells.map((c) => ({ x: c.x, y: c.y }));
                    entity.trail = entity.cells.map((c) => ({ x: c.x, y: c.y }));
                    entity.lastHead = { x: entity.cells[0].x, y: entity.cells[0].y };
                    room.gone.delete(token);
                }
                entity.id = id;
                entity.color = color;
                entity.accent = color;
                room.game.players.set(id, entity);
                if (first) room.game.players.set('local', entity);
                player = {
                    id, ws, room, color, entity, token,
                    name: msg.name || (resume ? resume.name : id),
                    lastSeen: Date.now(),
                };
                conn.player = player;
                room.players.set(id, player);
                send(ws, {
                    t: 'welcome', playerId: id, roomId, seed: room.seed, tickMs: TICK_MS,
                    token, resumed: !!resume, players: room.players.size, max: MAX_PLAYERS,
                });
                broadcast(room, { t: 'join', id, roomId, name: player.name });
                send(ws, roomSnapshot(room));
            } else if (player && msg.t === 'input') {
                player.room.game.applyIntent(player.id, { turn: msg.turn, shoot: msg.shoot });
            } else if (player && msg.t === 'restart') {
                // 客户端要求重开：重置房间权威 Game，所有玩家回出生点，phase 设为 playing
                const room = player.room;
                const seed = (Date.now() + Math.floor(Math.random() * 100000)) >>> 0;
                room.seed = seed;
                applyLevel(1, 1);
                applyNetConfig();
                room.template = generateMaze(seed, mazeOpts());
                room.spawns = computeSpawns(room.template);
                room.game = createGame(room.template, seed, {});
                room.tick = 0;
                // 所有玩家回出生点，重新注册实体
                const spawns = room.spawns;
                let idx = 0;
                room.players.forEach((p) => {
                    const spawn = spawns[idx % spawns.length];
                    idx++;
                    const entity = room.game.addPlayer(p.id, spawn, { x: 1, y: 0 }, TUNING.initialLength);
                    entity.id = p.id;
                    entity.color = p.color;
                    entity.accent = p.color;
                    room.game.players.set(p.id, entity);
                    if (idx === 1) room.game.players.set('local', entity);
                });
                broadcast(room, { t: 'restart', roomId: room.id, seed });
                broadcast(room, roomSnapshot(room));
            } else if (player && msg.t === 'ping') {
                send(ws, { t: 'pong', ts: msg.ts, serverTs: Date.now() });
            }
        }
    });
    socket.on('end', close);
    socket.on('close', close);
    socket.on('error', close);
});

setInterval(() => { for (const room of rooms.values()) stepRoom(room); }, TICK_MS);

// 清扫器（5 秒一轮）：死连接、过期龙位存档、非公共空房一起收
setInterval(() => {
    const now = Date.now();
    for (const c of conns) {
        const last = c.player ? c.player.lastSeen : c.createdAt;
        if (now - last > IDLE_TIMEOUT_MS) {
            try { c.socket.destroy(); } catch (e) {}
        }
    }
    for (const room of rooms.values()) {
        for (const [token, snap] of room.gone) {
            if (now > snap.expireAt) room.gone.delete(token);
        }
        if (room.players.size === 0 && room.id !== PUBLIC_ROOM_ID) rooms.delete(room.id);
    }
}, 5000);

server.listen(PORT, '0.0.0.0', () => {
    console.log('[蛟龙大战] 本地权威联调服务器已启动: ws://<本机局域网IP>:' + PORT + '/ws');
    console.log('[蛟龙大战] 健康检查: http://127.0.0.1:' + PORT + '/health');
});

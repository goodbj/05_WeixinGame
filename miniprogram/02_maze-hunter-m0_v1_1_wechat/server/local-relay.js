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
 * 启动：node server/local-relay.js [port]   默认 8787
 */
'use strict';
const http = require('http');
const crypto = require('crypto');
const path = require('path');
const kernel = require(path.join(__dirname, '..', 'game.js'));
const { TUNING, applyLevel, Game, createGame, generateMaze } = kernel;

const PORT = Number(process.argv[2] || 8787);
const TICK_MS = 50; // 20Hz 权威 tick，与网络版策划一致
const SNAPSHOT_EVERY = 2; // 每 2 tick 广播一次快照（10Hz），足够本地联调
const FIXED_DT = TICK_MS / 1000;

const rooms = new Map(); // roomId -> { id, seed, game, players: Map, tick, createdAt }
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
    const template = generateMaze(seed);
    const g = createGame(template, seed, {});
    // 服务端权威内核里的单机锚点 'local' 绑定到首个加入者；
    // 其余多玩家通过 players Map 参与 AI/碰撞/定位点，render 快照按 id 拆给各客户端。
    const room = { id: roomId, seed, template, game: g, players: new Map(), tick: 0, createdAt: Date.now() };
    rooms.set(roomId, room);
    return room;
}
const SPAWNS = [
    { x: 2, y: 8 }, { x: 10, y: 8 }, { x: 2, y: 14 }, { x: 10, y: 14 },
];

const server = http.createServer((req, res) => {
    if (req.url === '/health') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, rooms: rooms.size, tickMs: TICK_MS, authoritative: 'game' }));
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

    let buf = Buffer.alloc(0);
    let player = null;
    const close = () => {
        if (ws.readyState !== 1) return;
        ws.readyState = 3;
        if (player && player.room) {
            const room = player.room;
            room.players.delete(player.id);
            const wasAnchor = room.game.getLocalPlayer() === player.entity;
            room.game.removePlayer(player.id);
            // 首个锚点掉线时，把 'local' 指向仍在房内的玩家，保证权威内核不空转
            if (wasAnchor) {
                room.game.players.delete('local');
                const next = room.players.keys().next().value;
                if (next) room.game.players.set('local', room.game.players.get(next));
            }
            broadcast(room, { t: 'leave', id: player.id });
            // 常开公共房间不随空房删除；如需只删除非公共房间，取消下面注释
            // if (room.players.size === 0 && room.id !== PUBLIC_ROOM_ID) rooms.delete(room.id);
        }
    };
    socket.on('data', (chunk) => {
        buf = Buffer.concat([buf, chunk]);
        while (buf.length >= 2) {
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
                payload = buf.slice(off, off + len);
            }
            buf = buf.slice(off + (masked ? 4 : 0) + len);
            if (op === 0x8) { close(); socket.destroy(); return; }
            if (op === 0x9) { socket.write(Buffer.from([0x8a, 0])); continue; }
            if (op !== 0x1) continue;
            let msg;
            try { msg = JSON.parse(payload.toString('utf8')); } catch (e) { continue; }
            if (msg.t === 'hello') {
                // 默认进常开公共房间；如客户端带 roomId 则进指定房间
                const roomId = String(msg.roomId || PUBLIC_ROOM_ID);
                let room = rooms.get(roomId);
                if (!room) room = createRoom(roomId, (Date.now() + Math.floor(Math.random() * 100000)) >>> 0);
                const id = 'p' + (++connSeq);
                const color = ['#9dffe4', '#ffe27a', '#ff9fb0', '#8fc8e8'][room.players.size % 4];
                const spawn = SPAWNS[room.players.size % SPAWNS.length];
                let entity;
                if (room.players.size === 0) {
                    // 首位玩家直接接管内核自带的 'local' 实体，保证单机计分/命数/复活逻辑原样跑
                    entity = room.game.makeCreature('player', spawn, { x: 1, y: 0 }, TUNING.initialLength);
                } else {
                    entity = room.game.addPlayer(id, spawn, { x: 1, y: 0 }, TUNING.initialLength);
                }
                entity.id = id;
                entity.color = color;
                entity.accent = color;
                room.game.players.set(id, entity);
                if (room.players.size === 0) room.game.players.set('local', entity);
                player = { id, ws, room, name: msg.name || id, color, entity };
                room.players.set(id, player);
                send(ws, { t: 'welcome', playerId: id, roomId, seed: room.seed, tickMs: TICK_MS });
                broadcast(room, { t: 'join', id, roomId });
                send(ws, roomSnapshot(room));
            } else if (player && msg.t === 'input') {
                player.room.game.applyIntent(player.id, { turn: msg.turn, shoot: msg.shoot });
            } else if (player && msg.t === 'restart') {
                // 客户端要求重开：重置房间权威 Game，所有玩家回出生点，phase 设为 playing
                const room = player.room;
                const seed = (Date.now() + Math.floor(Math.random() * 100000)) >>> 0;
                room.seed = seed;
                room.template = generateMaze(seed);
                room.game = createGame(room.template, seed, {});
                room.tick = 0;
                // 所有玩家回出生点，重新注册实体
                const spawns = SPAWNS;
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
server.listen(PORT, '0.0.0.0', () => {
    console.log('[蛟龙大战] 本地权威联调服务器已启动: ws://<本机局域网IP>:' + PORT + '/ws');
    console.log('[蛟龙大战] 健康检查: http://127.0.0.1:' + PORT + '/health');
});

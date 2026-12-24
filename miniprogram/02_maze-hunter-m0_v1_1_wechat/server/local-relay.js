/**
 * 蛟龙大战 · 本地联调服务器（零依赖、零成本、仅局域网测试用）
 *
 * 作用：两台手机/模拟器在同一 WiFi 下连本机 IP:8787，做双人同房间权威状态同步联调。
 * 微信真机走「局域网通信」规则：基础库 2.4.0+ 允许 wx.connectSocket('ws://<同网段非本机IP>:<PORT>/ws')，
 * 同网段不做域名校验、不要求 wss；本机局域网 IP 192.168.1.5，手机连同一 WiFi 即可。
 *
 * 严守网络版架构口径：服务端权威 20Hz tick、客户端只发输入意图、广播快照，不信任客户端坐标/分数。
 * 本文件是「本地测试服务器」，不是生产后端；生产部署见 docs/蛟龙大战-独立Web联机版部署策划.md。
 *
 * 启动：node server/local-relay.js [port]   默认 8787
 */
'use strict';
const http = require('http');
const crypto = require('crypto');

const PORT = Number(process.argv[2] || 8787);
const TICK_MS = 50; // 20Hz 权威 tick，与网络版策划一致
const SNAPSHOT_EVERY = 2; // 每 2 tick 广播一次快照（10Hz），足够本地联调

const rooms = new Map(); // roomId -> { id, seed, players: Map, tick, createdAt }
let connSeq = 0;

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
function roomSnapshot(room) {
    return {
        t: 'snapshot',
        seq: room.tick,
        serverTs: Date.now(),
        players: Array.from(room.players.values()).map((p) => ({
            id: p.id,
            name: p.name,
            x: p.x, y: p.y,
            dir: p.dir,
            score: p.score,
            alive: p.alive,
            color: p.color,
        })),
    };
}
/** 20Hz 权威推进：只按客户端上报的输入意图移动，不信任客户端坐标。 */
function stepRoom(room) {
    room.tick++;
    for (const p of room.players.values()) {
        if (!p.alive) continue;
        if (p.pendingTurn) {
            // 禁止 180° 掉头（与本机 Game.guardTurn 同口径）
            const d = p.pendingTurn;
            if (!(d.x === -p.dir.x && d.y === -p.dir.y)) p.dir = d;
            p.pendingTurn = null;
        }
        p.moveProgress += 0.05; // 固定步长 50ms
        if (p.moveProgress >= 1) {
            p.moveProgress -= 1;
            p.x += p.dir.x;
            p.y += p.dir.y;
            // 边界回绕仅作本地联调可视化，生产版用 Maze.canStep 权威碰撞
            if (p.x < 0) p.x = 12; if (p.x > 12) p.x = 0;
            if (p.y < 0) p.y = 16; if (p.y > 16) p.y = 0;
        }
    }
    if (room.tick % SNAPSHOT_EVERY === 0) broadcast(room, roomSnapshot(room));
}

const server = http.createServer((req, res) => {
    if (req.url === '/health') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, rooms: rooms.size, tickMs: TICK_MS }));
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
            player.room.players.delete(player.id);
            broadcast(player.room, { t: 'leave', id: player.id });
            if (player.room.players.size === 0) rooms.delete(player.room.id);
        }
    };
    socket.on('data', (chunk) => {
        buf = Buffer.concat([buf, chunk]);
        while (buf.length >= 2) {
            const op = buf[0] & 0x0f;
            let len = buf[1] & 0x7f, off = 2;
            if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; }
            else if (len === 127) { if (buf.length < 10) return; len = Number(buf.readBigUInt64BE(2)); off = 10; }
            if (buf.length < off + len) return;
            const payload = buf.slice(off, off + len);
            buf = buf.slice(off + len);
            if (op === 0x8) { close(); socket.destroy(); return; }
            if (op === 0x9) { socket.write(Buffer.from([0x8a, 0])); continue; }
            if (op !== 0x1) continue;
            let msg;
            try { msg = JSON.parse(payload.toString('utf8')); } catch (e) { continue; }
            if (msg.t === 'hello') {
                const roomId = String(msg.roomId || makeRoomId());
                let room = rooms.get(roomId);
                if (!room) { room = { id: roomId, seed: Date.now(), players: new Map(), tick: 0, createdAt: Date.now() }; rooms.set(roomId, room); }
                const id = 'p' + (++connSeq);
                const color = ['#9dffe4', '#ffe27a', '#ff9fb0', '#8fc8e8'][room.players.size % 4];
                player = { id, ws, room, name: msg.name || id, x: 2 + room.players.size, y: 8,
                    dir: { x: 1, y: 0 }, pendingTurn: null, moveProgress: 0, score: 0, alive: true, color };
                room.players.set(id, player);
                send(ws, { t: 'welcome', playerId: id, roomId, seed: room.seed, tickMs: TICK_MS });
                broadcast(room, { t: 'join', id, roomId });
            } else if (player && msg.t === 'input') {
                if (msg.turn && typeof msg.turn.x === 'number' && typeof msg.turn.y === 'number') {
                    player.pendingTurn = { x: msg.turn.x, y: msg.turn.y };
                }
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
    console.log('[蛟龙大战] 本地联调服务器已启动: ws://<本机局域网IP>:' + PORT + '/ws');
    console.log('[蛟龙大战] 健康检查: http://127.0.0.1:' + PORT + '/health');
});

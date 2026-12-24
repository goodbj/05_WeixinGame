/**
 * 蛟龙大战 · 本地联调服务器自检（零依赖）
 *
 * 用法：node tools/local-relay-test.js
 * 自动拉起 server/local-relay.js（随机空闲端口），用两个最小 WS 客户端同房连接，
 * 验证：/health、握手、welcome、join、10Hz 权威 snapshot、输入意图转向、断开广播 leave。
 * 这是本地联调服务器的回归测试，不是生产后端测试。
 */
'use strict';
const http = require('http');
const net = require('net');
const crypto = require('crypto');
const { spawn } = require('child_process');

const PORT = 18000 + Math.floor(Math.random() * 1000);
let pass = 0, fail = 0;
function assert(cond, msg) {
    if (cond) { pass++; console.log('PASS', msg); }
    else { fail++; console.log('FAIL', msg); }
}

/** 最小 RFC6455 客户端（支持 126/127 扩展长度，能解析完整快照帧） */
function connectWs(port, onOpen, onMsg) {
    const key = crypto.randomBytes(16).toString('base64');
    const sock = net.connect(port, '127.0.0.1', () => {
        sock.write('GET /ws HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\n' +
            'Connection: Upgrade\r\nSec-WebSocket-Key: ' + key + '\r\nSec-WebSocket-Version: 13\r\n\r\n');
    });
    let buf = Buffer.alloc(0), opened = false;
    sock.on('data', (chunk) => {
        buf = Buffer.concat([buf, chunk]);
        if (!opened) {
            const i = buf.indexOf('\r\n\r\n');
            if (i < 0) return;
            assert(buf.slice(0, i).toString().indexOf('101 Switching Protocols') >= 0, 'WS 101 握手');
            opened = true;
            buf = buf.slice(i + 4);
            onOpen(send);
        }
        while (buf.length >= 2) {
            const b0 = buf[0], b1 = buf[1];
            const fin = (b0 & 0x80) !== 0, op = b0 & 0x0f;
            let len = b1 & 0x7f, off = 2;
            if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; }
            else if (len === 127) { if (buf.length < 10) return; len = Number(buf.readBigUInt64BE(2)); off = 10; }
            if (!fin || op !== 0x1 || buf.length < off + len) return;
            const msg = JSON.parse(buf.slice(off, off + len).toString('utf8'));
            buf = buf.slice(off + len);
            onMsg(msg);
        }
    });
    function send(obj) {
        const data = Buffer.from(JSON.stringify(obj), 'utf8');
        const len = data.length;
        let head;
        if (len < 126) head = Buffer.from([0x81, len]);
        else if (len < 65536) { head = Buffer.alloc(4); head[0] = 0x81; head[1] = 126; head.writeUInt16BE(len, 2); }
        else { head = Buffer.alloc(10); head[0] = 0x81; head[1] = 127; head.writeBigUInt64BE(BigInt(len), 2); }
        sock.write(Buffer.concat([head, data]));
    }
    return sock;
}

const srv = spawn('node', ['server/local-relay.js', String(PORT)], { stdio: ['ignore', 'pipe', 'pipe'] });
let srvErr = '';
srv.stderr.on('data', (d) => { srvErr += d; });

function done(code) {
    if (srvErr) console.log('SERVER STDERR:', srvErr);
    srv.kill();
    console.log('----');
    console.log('LOCAL RELAY:', pass, 'PASS /', fail, 'FAIL');
    process.exit(code);
}

setTimeout(() => {
    http.get('http://127.0.0.1:' + PORT + '/health', (res) => {
        let body = '';
        res.on('data', (d) => { body += d; });
        res.on('end', () => {
            let health = null;
            try { health = JSON.parse(body); } catch (e) {}
            assert(health && health.ok === true && health.tickMs === 50, '/health 返回 20Hz 权威 tick');
            testClients();
        });
    }).on('error', (e) => { assert(false, '/health 可访问: ' + e.message); done(1); });
}, 350);

function testClients() {
    const ROOM = '7788';
    const seenA = [], seenB = [];
    let sendA = null, sendB = null, gotSnapshot = false, gotTurn = false, gotLeave = false;
    const a = connectWs(PORT, (send) => { sendA = send; send({ t: 'hello', roomId: ROOM, name: '龙A' }); }, (m) => {
        seenA.push(m.t);
        if (m.t === 'welcome') assert(m.playerId && m.roomId === ROOM && m.tickMs === 50, '客户端 A 收到 welcome');
        if (m.t === 'join' && m.id !== 'p1') assert(true, '客户端 A 收到 B 的 join');
        if (m.t === 'snapshot' && !gotSnapshot) {
            gotSnapshot = true;
            assert(m.players.length === 2, '同房快照含 2 名玩家（权威状态）');
            assert(m.players.every((p) => typeof p.x === 'number' && typeof p.y === 'number'), '快照只广播服务端权威坐标');
        }
        if (m.t === 'leave') gotLeave = true;
    });
    const b = connectWs(PORT, (send) => { sendB = send; send({ t: 'hello', roomId: ROOM, name: '龙B' }); }, (m) => {
        seenB.push(m.t);
        if (m.t === 'welcome') {
            assert(m.roomId === ROOM, '客户端 B 收到 welcome');
            // 上报转向意图：测试服务端权威输入处理（禁止 180° 掉头同口径）
            setTimeout(() => { if (sendB) sendB({ t: 'input', seq: 1, turn: { x: 0, y: 1 } }); }, 120);
        }
        if (m.t === 'snapshot' && m.players.length === 2 && !gotTurn) {
            const pb = m.players.find((p) => p.name === '龙B');
            if (pb && pb.dir.y === 1) {
                gotTurn = true;
                assert(true, '服务端按输入意图推进并广播新朝向');
                a.end();
                setTimeout(() => {
                    assert(seenB.indexOf('leave') >= 0, '掉线后同房另一客户端收到 leave');
                    b.end();
                    done(fail === 0 ? 0 : 1);
                }, 250);
            }
        }
    });
    setTimeout(() => {
        if (!gotSnapshot || !gotTurn) {
            assert(gotSnapshot, '收到 10Hz 权威快照');
            assert(gotTurn, '收到转向后权威快照');
            a.end(); b.end(); done(1);
        }
    }, 3000);
}

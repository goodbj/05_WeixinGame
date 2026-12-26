/**
 * 蛟龙大战 · 本地联调权威服务器自检（零依赖）
 *
 * 用法：node tools/local-relay-test.js
 * 自动拉起 server/local-relay.js（随机空闲端口），用两个最小 WS 客户端同房连接，
 * 验证：/health、握手、welcome、join、10Hz 权威快照（含 NPC/子弹/果子）、
 * 输入意图转向与开火、服务端 NPC 与子弹随权威 tick 推进、断开广播 leave。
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
    sock.on('error', () => {}); // 主动断开时忽略 ECONNRESET，测试断言统一由 leave/超时收口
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
        // 客户端帧按真机 wx.connectSocket 口径带掩码（WebSocket 规范要求，服务端必须解掩码）
        const mask = crypto.randomBytes(4);
        const masked = Buffer.from(data);
        for (let i = 0; i < masked.length; i++) masked[i] ^= mask[i % 4];
        let head;
        if (len < 126) head = Buffer.from([0x81, 0x80 | len]);
        else if (len < 65536) { head = Buffer.alloc(4); head[0] = 0x81; head[1] = 0x80 | 126; head.writeUInt16BE(len, 2); }
        else { head = Buffer.alloc(10); head[0] = 0x81; head[1] = 0x80 | 127; head.writeBigUInt64BE(BigInt(len), 2); }
        sock.write(Buffer.concat([head, mask, masked]));
    }
    return sock;
}

const srv = spawn('node', ['server/local-relay.js', String(PORT)], { stdio: ['ignore', 'pipe', 'pipe'] });
let srvErr = '';
srv.stderr.on('data', (d) => { srvErr += d; });

let finished = false;
function done(code) {
    if (finished) return;
    finished = true;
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
            assert(health && health.ok === true && health.tickMs === 50 && health.authoritative === 'game',
                '/health 返回 20Hz 权威 Game 内核');
            const netCfg = require('../server/net-config.js').NET_CONFIG;
            assert(health && health.config && health.config.mapCols === netCfg.mapCols && health.config.mapRows === netCfg.mapRows
                && health.config.enemiesOnField === netCfg.enemiesOnField && health.config.npcTotal === netCfg.npcTotal,
                '/health 带网络版房间配置（地图大小 / NPC 在场 / NPC 总数）');
            testClients();
        });
    }).on('error', (e) => { assert(false, '/health 可访问: ' + e.message); done(1); });
}, 350);

function testClients() {
    const ROOM = '7788';
    const seenA = [], seenB = [];
    let sendA = null, sendB = null;
    let gotFullSnap = false, gotTurn = false, gotBullet = false, gotNpcMove = false, gotLeave = false;
    let prevEnemyPos = null, playerBId = null;
    const a = connectWs(PORT, (send) => { sendA = send; send({ t: 'hello', roomId: ROOM, name: '龙A' }); }, (m) => {
        seenA.push(m.t);
        if (m.t === 'welcome') assert(m.playerId && m.roomId === ROOM && m.tickMs === 50, '客户端 A 收到 welcome');
        if (m.t === 'join' && m.id !== 'p1') assert(true, '客户端 A 收到 B 的 join');
        if (m.t === 'snapshot' && m.players.length === 2 && !gotFullSnap) {
            gotFullSnap = true;
            assert(m.players.every((p) => typeof p.x === 'number' && typeof p.y === 'number'), '快照只广播服务端权威坐标');
            assert(m.phase === 'playing' && typeof m.score === 'number', '快照含服务端权威局状态');
            assert(Array.isArray(m.enemies) && m.enemies.length > 0 && m.enemies[0].cells.length > 0, '快照含服务端权威 NPC');
            assert(Array.isArray(m.bullets) && Array.isArray(m.fruits), '快照含服务端权威子弹与果子');
            const netCfg = require('../server/net-config.js').NET_CONFIG;
            assert(m.mazeRows.length === netCfg.mapRows && m.mazeRows[0].length === netCfg.mapCols,
                '快照迷宫尺寸按网络配置生成（' + netCfg.mapCols + '×' + netCfg.mapRows + '）');
            assert(m.killsToWin === netCfg.npcTotal, '快照带 NPC 总数量 killsToWin=' + netCfg.npcTotal);
            assert(m.enemies.length <= netCfg.enemiesOnField, '在场 NPC 数不超过配置 enemiesOnField');
            const spawnOpen = m.players.every((p) => m.mazeRows[p.y] && m.mazeRows[p.y][p.x] === '.');
            assert(spawnOpen, '多人大地图出生点都落在开放格上');
        }
        if (m.t === 'leave') gotLeave = true;
    });
    const b = connectWs(PORT, (send) => { sendB = send; send({ t: 'hello', roomId: ROOM, name: '龙B' }); }, (m) => {
        seenB.push(m.t);
        if (m.t === 'welcome') {
            playerBId = m.playerId;
            assert(m.roomId === ROOM, '客户端 B 收到 welcome');
            // 上报转向 + 开火意图：测试服务端权威输入处理（禁止 180° 掉头同口径）
            setTimeout(() => {
                if (sendB) sendB({ t: 'input', seq: 1, turn: { x: 0, y: 1 }, shoot: true });
            }, 120);
        }
        if (m.t === 'snapshot' && m.players.length === 2) {
            // 单条开火意图偶发撞上建局初期 phase 未就绪被内核丢弃（shoot 要求 phase=playing），
            // 轮询补发直到出弹，杜绝偶发 FAIL（内核 0.1 秒连发节流会自然挡住重复弹）。
            if (!gotBullet && sendB) sendB({ t: 'input', seq: 2, shoot: true });
            const pb = m.players.find((p) => p.id === playerBId);
            if (pb && pb.desiredDir.y === 1 && !gotTurn) {
                gotTurn = true;
                assert(true, '服务端按输入意图推进并广播新朝向');
            }
            if (m.bullets.some((bul) => bul.owner === 'player') && !gotBullet) {
                gotBullet = true;
                assert(true, '服务端权威开火并广播玩家子弹');
            }
            const en = m.enemies.length ? m.enemies[0] : null;
            const ep = en ? en.cells[0] : null;
            // NPC 落地前有 3 秒预警倒计时，同样属于服务端权威推进
            if (ep && prevEnemyPos && (ep.x !== prevEnemyPos.x || ep.y !== prevEnemyPos.y || en.warning < prevEnemyPos.warning) && !gotNpcMove) {
                gotNpcMove = true;
                assert(true, 'NPC 在服务端权威 tick 中自主推进（预警/位移）');
            }
            if (ep) prevEnemyPos = { x: ep.x, y: ep.y, warning: en.warning };
            if (gotTurn && gotBullet && gotNpcMove) {
                a.end();
                setTimeout(() => {
                    assert(seenB.indexOf('leave') >= 0, '掉线后同房另一客户端收到 leave');
                    b.end();
                    testResume();
                }, 250);
            }
        }
    });
    setTimeout(() => {
        if (!gotFullSnap || !gotTurn || !gotBullet || !gotNpcMove) {
            assert(gotFullSnap, '收到含 NPC/子弹/果子的权威快照');
            assert(gotTurn, '收到转向后权威快照');
            assert(gotBullet, '收到服务端权威玩家子弹');
            assert(gotNpcMove, '收到服务端权威 NPC 推进');
            if (a) a.end(); if (b) b.end(); done(1);
        }
    }, 4000);
}

/** 重连接管：同一 token 在 30 秒存档窗口内回来，服务端应回 resumed 且 playerId 不变 */
function testResume() {
    const ROOM = '7799';
    const TOKEN = 'tok-resume-1';
    let firstId = null;
    const c1 = connectWs(PORT, (send) => send({ t: 'hello', roomId: ROOM, name: '龙R', token: TOKEN }), (m) => {
        if (m.t !== 'welcome') return;
        firstId = m.playerId;
        assert(m.token === TOKEN, '服务端把重连凭证 token 回给客户端');
        assert(m.resumed === false && m.max === 4, '首次进房 resumed=false 且下发房间上限');
        c1.end();
        setTimeout(() => {
            const c2 = connectWs(PORT, (send) => send({ t: 'hello', roomId: ROOM, name: '龙R', token: TOKEN }), (m2) => {
                if (m2.t !== 'welcome') return;
                assert(m2.resumed === true, '同一 token 30 秒内重连：服务端按存档接管');
                assert(m2.playerId === firstId, '重连接管后 playerId 与掉线前一致');
                c2.end();
                setTimeout(testRoomCap, 250);
            });
        }, 300);
    });
}

/** 房间上限：4 人房第 5 个玩家应收到 full 并被拒 */
function testRoomCap() {
    const ROOM = '9100';
    const clients = [];
    let fullSeen = false;
    for (let i = 0; i < 5; i++) {
        clients.push(connectWs(PORT, (send) => send({ t: 'hello', roomId: ROOM, name: '龙' + i }), (m) => {
            if (m.t === 'full') {
                fullSeen = true;
                assert(m.max === 4, '第 5 个玩家进 4 人房收到 full（房间上限生效）');
                clients.forEach((c) => { try { c.end(); } catch (e) {} });
                setTimeout(testRoomsEndpoint, 250);
            }
        }));
    }
    setTimeout(() => { if (!fullSeen) { assert(false, '房间满员未收到 full'); done(1); } }, 3000);
}

/** 房间列表端点：联调时查哪间房几个人 */
function testRoomsEndpoint() {
    http.get('http://127.0.0.1:' + PORT + '/rooms', (res) => {
        let body = '';
        res.on('data', (d) => { body += d; });
        res.on('end', () => {
            let list = null;
            try { list = JSON.parse(body); } catch (e) {}
            assert(list && list.ok === true && Array.isArray(list.rooms), '/rooms 返回房间列表');
            assert(list && list.publicRoom === '7788', '/rooms 标出常开公共房间号');
            done(fail === 0 ? 0 : 1);
        });
    }).on('error', (e) => { assert(false, '/rooms 可访问: ' + e.message); done(1); });
}

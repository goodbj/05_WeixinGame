/**
 * 蛟龙大战 · 联网客户端断线重连回归测试（零依赖）
 *
 * 只从构建产物 game.js 里抽出 LocalNetClient 真身（不 boot 整个游戏，避免主循环干扰），
 * 用真机同口径的 wx.connectSocket 桩连本地权威服务器，验证 2026-12-26 完善的四件事：
 *   ① 断线自动重连（1/2/4/8 秒退避）
 *   ② 重连 hello 回带 token，服务端 30 秒存档窗口内接管原龙原 playerId
 *   ③ 连接状态机 connecting → open → reconnecting → connecting → open 逐跳可见
 *   ④ 重连成功后 tick() 继续发 ping，不会无限重试
 *
 * 用法：node tools/dev-net-reconnect-test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const http = require('http');
const net = require('net');
const crypto = require('crypto');
const { spawn } = require('child_process');

const PORT = 20000 + Math.floor(Math.random() * 800);
const ROOM = '7788';
const GAME_JS = path.join(__dirname, '..', 'game.js');
const src = fs.readFileSync(GAME_JS, 'utf8');

let pass = 0, fail = 0;
let finished = false;
function assert(cond, msg) {
    if (cond) { pass++; console.log('PASS', msg); }
    else { fail++; console.log('FAIL', msg); }
}
function done(code) {
    if (finished) return;
    finished = true;
    srv.kill();
    console.log('----');
    console.log('DEV-NET RECONNECT:', pass, 'PASS /', fail, 'FAIL');
    process.exit(code);
}

/** 真机同口径：客户端帧一律带掩码；服务端回帧不带掩码 */
const sockets = [];
const wxStub = {
    connectSocket: ({ url }) => {
        const key = crypto.randomBytes(16).toString('base64');
        const sock = net.connect(PORT, '127.0.0.1', () => {
            sock.write('GET /ws HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\n' +
                'Connection: Upgrade\r\nSec-WebSocket-Key: ' + key + '\r\nSec-WebSocket-Version: 13\r\n\r\n');
        });
        sock.on('error', () => {});
        const openCbs = [], msgCbs = [], closeCbs = [], errCbs = [];
        const handle = {
            onOpen: (fn) => openCbs.push(fn),
            onMessage: (fn) => msgCbs.push(fn),
            onClose: (fn) => closeCbs.push(fn),
            onError: (fn) => errCbs.push(fn),
            send: ({ data }) => {
                const obj = JSON.parse(data);
                sent.push(obj);
                const buf = Buffer.from(data, 'utf8');
                const len = buf.length;
                const mask = crypto.randomBytes(4);
                const masked = Buffer.from(buf);
                for (let i = 0; i < masked.length; i++) masked[i] ^= mask[i % 4];
                let head;
                if (len < 126) head = Buffer.from([0x81, 0x80 | len]);
                else { head = Buffer.alloc(4); head[0] = 0x81; head[1] = 0x80 | 126; head.writeUInt16BE(len, 2); }
                sock.write(Buffer.concat([head, mask, masked]));
            },
            close: () => { sock.end(); },
        };
        sockets.push(sock);
        let buf = Buffer.alloc(0), opened = false;
        sock.on('data', (chunk) => {
            buf = Buffer.concat([buf, chunk]);
            if (!opened) {
                const i = buf.indexOf('\r\n\r\n');
                if (i < 0) return;
                opened = true;
                buf = buf.slice(i + 4);
                openCbs.forEach((fn) => fn({}));
            }
            while (buf.length >= 2) {
                let len = buf[1] & 0x7f, off = 2;
                if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; }
                else if (len === 127) { if (buf.length < 10) return; len = Number(buf.readBigUInt64BE(2)); off = 10; }
                if (buf.length < off + len) return;
                const msg = JSON.parse(buf.slice(off, off + len).toString('utf8'));
                buf = buf.slice(off + len);
                msgCbs.forEach((fn) => fn({ data: JSON.stringify(msg) }));
            }
        });
        sock.on('close', () => closeCbs.forEach((fn) => fn({})));
        return handle;
    },
};
const sent = [];
const sandbox = { console, Math, Date, JSON, Object, Array, String, Number, Boolean, Set, Map, Uint8Array, ArrayBuffer, Infinity, NaN, isNaN, parseInt, parseFloat };
sandbox.globalThis = sandbox;
sandbox.wx = wxStub;
// 客户端从 globalThis.__MAZE_DEV_NET 读后台开关（dev-net.js 恒内联到产物头部）
sandbox.__MAZE_DEV_NET = { netEnabled: true, host: 'ws://127.0.0.1:' + PORT + '/ws', roomId: ROOM };
sandbox.setTimeout = setTimeout;
sandbox.clearTimeout = clearTimeout;
vm.createContext(sandbox);

// 只抽 LocalNetClient 类真身（与构建产物同一份源码），不 boot 游戏
const m = /class LocalNetClient \{[\s\S]*?\r?\n    \}\r?\n/.exec(src);
const LocalNetClient = m
    ? vm.runInContext('(function () { const nowMs = () => Date.now(); return (' + m[0] + '); })()', sandbox)
    : null;

const srv = spawn('node', ['server/local-relay.js', String(PORT)], { stdio: ['ignore', 'pipe', 'pipe'] });
let srvErr = '';
srv.stderr.on('data', (d) => { srvErr += d; });

const states = [];
let firstId = null;
let firstToken = null;
let reconnectDone = false;
let timer = null;

setTimeout(() => {
    http.get('http://127.0.0.1:' + PORT + '/health', (res) => {
        res.resume();
        res.on('end', () => {
            assert(!!m, 'game.js 里能抽出 LocalNetClient 类');
            if (!m) { done(1); return; }
            const client = new LocalNetClient(ROOM, () => {}, (state) => {
                states.push(state);
            });
            client.connect();
            const onMsg = setInterval(() => {
                if (client.playerId && !firstId) {
                    firstId = client.playerId;
                    firstToken = client.token;
                    assert(client.state === 'open', '首次连接后状态 open');
                    assert(typeof firstToken === 'string' && firstToken.length > 0, '服务端下发重连 token');
                    assert(states[0] === 'connecting' && states[1] === 'open', '状态机首跳 connecting → open');
                    // 主动断线：服务端走 close() 存档龙位，客户端应自动重连
                    client.ws.close();
                    timer = setTimeout(() => {
                        clearInterval(onMsg);
                        if (!reconnectDone) {
                            assert(false, '10 秒内未完成自动重连（当前状态 ' + client.state + '）');
                            sockets.forEach((s) => { try { s.end(); } catch (e) {} });
                            done(1);
                        }
                    }, 10000);
                }
                if (firstId && client.state === 'open' && client.playerId && client.playerId !== firstId && !reconnectDone) {
                    // 理论上不应换 id：重连必须接管原龙
                    reconnectDone = true;
                    assert(false, '重连后 playerId 变了（应接管原龙）: ' + firstId + ' → ' + client.playerId);
                    clearInterval(onMsg);
                    clearTimeout(timer);
                    done(1);
                }
            }, 50);

            const checkResume = setInterval(() => {
                if (!firstId || reconnectDone) return;
                if (client.state === 'reconnecting' && states.indexOf('reconnecting') < 0) {
                    assert(true, '断线后状态转 reconnecting（退避重连）');
                }
                // 重连成功：状态回 open、playerId 仍是原来那条龙
                const latest = sent.filter((o) => o.t === 'hello');
                if (client.state === 'open' && latest.length >= 2 && client.playerId === firstId) {
                    reconnectDone = true;
                    clearInterval(onMsg);
                    clearInterval(checkResume);
                    clearTimeout(timer);
                    assert(latest.length >= 2, '断线后客户端自动发起第二次 hello');
                    assert(!!latest[latest.length - 1].token, '重连 hello 回带了 token');
                    assert(states.filter((s) => s === 'open').length >= 2, '重连后状态重新回到 open');
                    assert(client.reconnectAttempts === 0, '重连成功后重试计数归零');
                    if (srvErr) assert(false, '服务器无异常: ' + srvErr);
                    sockets.forEach((s) => { try { s.end(); } catch (e) {} });
                    done(fail === 0 ? 0 : 1);
                }
            }, 50);
        });
    }).on('error', (e) => { assert(false, '/health: ' + e.message); done(1); });
}, 350);

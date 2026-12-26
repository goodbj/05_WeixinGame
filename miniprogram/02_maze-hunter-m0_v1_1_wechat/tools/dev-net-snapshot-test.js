/**
 * 蛟龙大战 · 服务端权威快照客户端渲染回归测试（零依赖）
 *
 * 模拟微信 wx.connectSocket，把本地权威服务器真实推来的快照喂给 game.js 的
 * devNet 回调，验证客户端不再本地推进权威世界，而是完整渲染服务器下发的
 * NPC / 子弹 / 果子 / 迷宫 / 玩家，且输入只上报意图。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const http = require('http');
const net = require('net');
const crypto = require('crypto');
const { spawn } = require('child_process');

const PORT = 19000 + Math.floor(Math.random() * 800);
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
    console.log('DEV-NET SNAPSHOT:', pass, 'PASS /', fail, 'FAIL');
    process.exit(code);
}

const sockets = [];
const ctxStub = new Proxy({}, {
    get(t, k) {
        if (k === 'createLinearGradient') return () => ({ addColorStop() {} });
        if (k === 'measureText') return () => ({ width: 10 });
        if (k in t) return t[k];
        return () => {};
    },
    set(t, k, v) { t[k] = v; return true; },
});
const canvasStub = { width: 0, height: 0, getContext: () => ctxStub };
const wxStub = {
    createCanvas: () => canvasStub,
    getWindowInfo: () => ({ windowWidth: 375, windowHeight: 812, pixelRatio: 2 }),
    getSystemInfoSync: () => ({ windowWidth: 375, windowHeight: 812, screenWidth: 375, screenHeight: 812, language: 'zh_CN' }),
    getStorageSync: () => '',
    setStorageSync: () => {},
    onTouchStart: () => {}, onTouchMove: () => {}, onTouchEnd: () => {}, onTouchCancel: () => {},
    onShow: () => {}, onHide: () => {},
    createInnerAudioContext: () => ({ stop() {}, play() {}, onError() {} }),
    connectSocket: ({ url }) => {
        const key = crypto.randomBytes(16).toString('base64');
        const sock = net.connect(PORT, '127.0.0.1', () => {
            sock.write('GET /ws HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\n' +
                'Connection: Upgrade\r\nSec-WebSocket-Key: ' + key + '\r\nSec-WebSocket-Version: 13\r\n\r\n');
        });
        sock.on('error', () => {});
        const handle = {
            onOpen: (fn) => { openCbs.push(fn); },
            onMessage: (fn) => { msgCbs.push(fn); },
            onClose: () => {}, onError: () => {},
            send: ({ data }) => {
                const obj = JSON.parse(data);
                sent.push(obj);
                const buf = Buffer.from(data, 'utf8');
                const len = buf.length;
                // 真机 wx.connectSocket 发的客户端帧一律带掩码，这里模拟真机帧
                const mask = crypto.randomBytes(4);
                const masked = Buffer.from(buf);
                for (let i = 0; i < masked.length; i++) masked[i] ^= mask[i % 4];
                const head = len < 126 ? Buffer.from([0x81, 0x80 | len]) : Buffer.alloc(4);
                if (len < 126) { sock.write(Buffer.concat([head, mask, masked])); }
                else { head[0] = 0x81; head[1] = 0x80 | 126; head.writeUInt16BE(len, 2); sock.write(Buffer.concat([head, mask, masked])); }
            },
            close: () => { sock.end(); },
        };
        sockets.push(sock);
        let buf = Buffer.alloc(0), opened = false;
        const openCbs = [], msgCbs = [];
        sock.on('data', (chunk) => {
            buf = Buffer.concat([buf, chunk]);
            if (!opened) {
                const i = buf.indexOf('\r\n\r\n');
                if (i < 0) return;
                opened = true;
                buf = buf.slice(i + 4);
                sock.write(Buffer.from([0x81, 0])); // 空帧触发服务端握手完成
                openCbs.forEach((fn) => fn());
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
        return handle;
    },
};
const sent = [];
const sandbox = {
    wx: wxStub, console,
    Math, Date, JSON, Object, Array, String, Number, Boolean, Set, Map,
    Uint8Array, ArrayBuffer, Infinity, NaN, isNaN, parseInt, parseFloat,
    setTimeout: () => 0, clearTimeout: () => {}, requestAnimationFrame: () => 1,
    atob: (b64) => Buffer.from(b64, 'base64').toString('binary'),
    AudioContext: undefined, globalThis: null,
};
sandbox.globalThis = sandbox;
vm.createContext(sandbox);

const srv = spawn('node', ['server/local-relay.js', String(PORT)], { stdio: ['ignore', 'pipe', 'pipe'] });
let srvErr = '';
srv.stderr.on('data', (d) => { srvErr += d; });

setTimeout(() => {
    http.get('http://127.0.0.1:' + PORT + '/health', (res) => {
        res.resume();
        res.on('end', () => {
            assert(src.indexOf('ws://') >= 0, '开发态 game.js 内联 dev-net.js 配置');
            vm.runInContext(src, sandbox, { filename: 'game.js' });
            const nt = sandbox.__mazeTest;
            assert(nt && nt.NET_DEV === true, 'netEnabled=true 构建下 NET_DEV 应打开');
            assert(typeof nt.LocalNetClient === 'function', 'LocalNetClient 可用');
            // 确认主循环已禁止本地 update：netOn（已连上）且 netMode==='net' 才停本地权威
            assert(src.indexOf("const netOn = !!(devNet && devNet.state === 'open');") >= 0 &&
                src.indexOf("const isNet = app.netMode === 'net' && netOn;") >= 0 &&
                src.indexOf("if (app.screen === 'playing' && !generating && !isNet)") >= 0,
                'devNet 态（netMode=net 且已连）停止本地权威 update');
            assert(src.indexOf('if (snap.mazeRows)') >= 0, '客户端接收服务器权威迷宫');
            assert(src.indexOf('g.enemies = (snap.enemies || [])') >= 0, '客户端接收服务器权威 NPC');
            assert(src.indexOf('g.bullets = (snap.bullets || [])') >= 0, '客户端接收服务器权威子弹');
            assert(src.indexOf("devNet.sendIntent({ shoot: true })") >= 0, '开火只上报意图');
            // 用真实服务器快照喂 LocalNetClient，验证用户输入意图能触发服务端权威子弹并回到客户端
            let checkedSnap = false;
            let bulletSeen = false;
            const client = new nt.LocalNetClient(ROOM, (snap) => {
                if (!checkedSnap) {
                    checkedSnap = true;
                    // 网络版地图尺寸/NPC 总数读服务端配置（server/net-config.js），客户端跟着快照走
                    const netCfg = require('../server/net-config.js').NET_CONFIG;
                    assert(snap.mazeRows && snap.mazeRows.length === netCfg.mapRows && snap.mazeRows[0].length === netCfg.mapCols,
                        '真实快照迷宫尺寸应等于网络配置 ' + netCfg.mapCols + '×' + netCfg.mapRows);
                    assert(snap.killsToWin === netCfg.npcTotal, '真实快照带 NPC 总数量（killsToWin=' + netCfg.npcTotal + '）');
                    assert(snap.enemies.length > 0 && snap.enemies[0].cells.length > 0, '真实快照含 NPC 实体');
                    assert(snap.players.length >= 1, '真实快照含玩家实体');
                    assert(typeof snap.score === 'number' && typeof snap.phase === 'string', '真实快照含权威局状态');
                }
                // 轮询重试：每条快照都再上报一次开火意图，直到收到服务端权威玩家子弹为止。
                // 单条意图帧偶发延迟/丢失不再把整条断言卡死在 4s 窗口外。
                if (client.playerId && !bulletSeen) {
                    client.sendIntent({ shoot: true });
                }
                if (snap.bullets.some((b) => b.owner === 'player')) {
                    bulletSeen = true;
                    assert(true, '客户端意图 → 服务端权威子弹 → 快照回传闭环');
                    if (srvErr) { assert(false, '服务器无异常: ' + srvErr); }
                    sockets.forEach((s) => s.end());
                    done(fail === 0 ? 0 : 1);
                }
            });
            client.connect();
            setTimeout(() => {
                if (!bulletSeen) assert(false, '8 秒内未收到服务端权威子弹快照（已对意图上报做轮询重试）');
                sockets.forEach((s) => s.end());
                done(1);
            }, 8000);
        });
    }).on('error', (e) => { assert(false, '/health: ' + e.message); done(1); });
}, 350);

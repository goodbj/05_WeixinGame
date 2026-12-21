/**
 * 微信 V1.1 坐标换算行为测试：
 * 把已知画布坐标的按钮，按 canvas.width/windowWidth 反算成屏幕 clientX/clientY，
 * 喂给 wx.onTouchStart 回调，验证游戏行为（开火/暂停）真的触发。
 * 若坐标换算写错（比如漏乘比例），按钮会点不中，测试失败。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const GAME_JS = path.join(__dirname, '..', 'game.js');
const src = fs.readFileSync(GAME_JS, 'utf8');

const WIN_W = 375, WIN_H = 812;
const CW = 312, CH = 600;
const touch = { start: [], move: [], end: [] };
let ctxCalls = {};
const ctxStub = new Proxy({}, {
    get(t, k) {
        if (k === 'createLinearGradient') return () => ({ addColorStop() {} });
        if (k === 'measureText') return () => ({ width: 10 });
        if (typeof k === 'string' && k.startsWith('_')) return t[k];
        return (...a) => { ctxCalls[k] = (ctxCalls[k] || 0) + 1; };
    },
    set(t, k, v) { t[k] = v; return true; },
});
const canvas = { width: 0, height: 0, getContext: () => ctxStub };
const wx = {
    createCanvas: () => canvas,
    getWindowInfo: () => ({ windowWidth: WIN_W, windowHeight: WIN_H, pixelRatio: 2 }),
    getSystemInfoSync: () => ({ windowWidth: WIN_W, windowHeight: WIN_H, screenWidth: WIN_W, screenHeight: WIN_H, language: 'zh_CN' }),
    getStorageSync: () => '', setStorageSync: () => {},
    onTouchStart: (h) => touch.start.push(h), onTouchMove: (h) => touch.move.push(h),
    onTouchEnd: (h) => touch.end.push(h), onTouchCancel: () => {},
    onShow: () => {}, onHide: () => {},
    createInnerAudioContext: () => ({ stop() {}, play() {}, onError() {} }),
};
const sb = {
    wx, console, Math, Date, JSON, Object, Array, String, Number, Boolean, Set, Map,
    Uint8Array, ArrayBuffer, Infinity, NaN, isNaN, parseInt, parseFloat,
    setTimeout: () => 0, clearTimeout: () => {},
    requestAnimationFrame: () => 0, performance: { now: () => Date.now() },
    atob: (s) => Buffer.from(s, 'base64').toString('binary'), AudioContext: undefined,
};
sb.globalThis = sb;
vm.createContext(sb);
vm.runInContext(src, sb, { filename: 'game.js' });

const app = sb.__mazeHunter;
let pass = 0, fail = 0;
function ok(name, cond, extra) {
    if (cond) { console.log('PASS ' + name); pass++; }
    else { console.log('FAIL ' + name + (extra ? ' :: ' + extra : '')); fail++; }
}

// 画布坐标 → 屏幕 client 坐标（反算，模拟真机触摸）
const toClient = (cx, cy) => ({ clientX: cx * WIN_W / CW, clientY: cy * WIN_H / CH });
function tap(cx, cy) {
    const p = toClient(cx, cy);
    touch.start[0]({ touches: [{ identifier: 1, clientX: p.clientX, clientY: p.clientY }] });
    touch.end[0]({ changedTouches: [{ identifier: 1 }] });
}

ok('boot 后 app 存在且初始暂停', !!app && app.paused === true && app.started === false);

// 点开始按钮 (176, 536) → started=true, paused=false
tap(176, 536);
ok('点开始按钮 → 开跑', app.started === true && app.paused === false,
    'started=' + app.started + ' paused=' + app.paused);

// 点暂停按钮 (176, 536) → paused=true
tap(176, 536);
ok('点暂停按钮 → 暂停', app.paused === true, 'paused=' + app.paused);

// 点继续按钮 (176, 536) → paused=false
tap(176, 536);
ok('点继续按钮 → 恢复', app.paused === false, 'paused=' + app.paused);

// 点开火按钮 (256, 536) → bullets 增加
const before = app.game.bullets.length;
tap(256, 536);
ok('点开火按钮 → 发出子弹', app.game.bullets.length > before,
    'bullets ' + before + ' → ' + app.game.bullets.length);

// 错误坐标（漏换算，直接把画布坐标当 client 传）应点不中开火：
// client=(256,536) 会换算成画布 (256*312/375, 536*600/812) ≈ (213, 396)，落在迷宫区而非开火键。
const before2 = app.game.bullets.length;
touch.start[0]({ touches: [{ identifier: 2, clientX: 256, clientY: 536 }] });
touch.end[0]({ changedTouches: [{ identifier: 2 }] });
ok('未换算坐标点不中开火（证明换算必要且生效）', app.game.bullets.length === before2,
    'bullets ' + before2 + ' → ' + app.game.bullets.length);

console.log('\n=== 结果: ' + pass + ' PASS / ' + fail + ' FAIL ===');
process.exit(fail ? 1 : 0);

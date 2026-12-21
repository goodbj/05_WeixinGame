/**
 * 微信 V1.1 坐标换算行为测试（铺满+等比居中模型）：
 * 微信主 canvas 物理尺寸 = 窗口CSS * dpr；逻辑 312×600 等比缩放居中。
 * 把已知逻辑坐标的按钮，按 __wxLayout 正变换算成屏幕 clientX/clientY，
 * 喂给 wx.onTouchStart，验证游戏行为（开火/暂停/继续）真触发。
 * 另测：画布物理尺寸铺满、布局居中、漏换算点不中。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const GAME_JS = path.join(__dirname, '..', 'game.js');
const src = fs.readFileSync(GAME_JS, 'utf8');

const WIN_W = 375, WIN_H = 812, DPR = 2;
const CW = 312, CH = 600;
const PH_W = WIN_W * DPR, PH_H = WIN_H * DPR; // 750 × 1624
const touch = { start: [], move: [], end: [] };
const ctxStub = new Proxy({}, {
    get(t, k) {
        if (k === 'createLinearGradient') return () => ({ addColorStop() {} });
        if (k === 'measureText') return () => ({ width: 10 });
        if (typeof k === 'string' && k.startsWith('_')) return t[k];
        return () => {};
    },
    set(t, k, v) { t[k] = v; return true; },
});
const canvas = { width: 0, height: 0, getContext: () => ctxStub };
const wx = {
    createCanvas: () => canvas,
    getWindowInfo: () => ({ windowWidth: WIN_W, windowHeight: WIN_H, pixelRatio: DPR }),
    getSystemInfoSync: () => ({ windowWidth: WIN_W, windowHeight: WIN_H, screenWidth: WIN_W, screenHeight: WIN_H, pixelRatio: DPR, language: 'zh_CN' }),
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
const layout = sb.__wxLayout;
let pass = 0, fail = 0;
function ok(name, cond, extra) {
    if (cond) { console.log('PASS ' + name); pass++; }
    else { console.log('FAIL ' + name + (extra ? ' :: ' + extra : '')); fail++; }
}

ok('画布物理尺寸铺满窗口', canvas.width === PH_W && canvas.height === PH_H,
    'canvas ' + canvas.width + 'x' + canvas.height + ' 期望 ' + PH_W + 'x' + PH_H);
ok('布局层存在且等比居中', !!layout && layout.scale > 0 && layout.ox >= 0 && layout.oy >= 0,
    JSON.stringify(layout));
ok('boot 后 app 存在且初始暂停', !!app && app.paused === true && app.started === false);

// 逻辑坐标 → 屏幕 CSS client 坐标（正变换，模拟真机触摸）
const toClient = (lx, ly) => ({
    clientX: (layout.ox + lx * layout.scale) / layout.dpr,
    clientY: (layout.oy + ly * layout.scale) / layout.dpr,
});
function tap(lx, ly) {
    const p = toClient(lx, ly);
    touch.start[0]({ touches: [{ identifier: 1, clientX: p.clientX, clientY: p.clientY }] });
    touch.end[0]({ changedTouches: [{ identifier: 1 }] });
}

// 开始/暂停按钮已挪顶栏：逻辑 (122, 46)
tap(122, 46);
ok('点顶栏开始按钮(逻辑122,46) → 开跑', app.started === true && app.paused === false,
    'started=' + app.started + ' paused=' + app.paused);
// 暂停
tap(122, 46);
ok('点顶栏按钮 → 暂停', app.paused === true, 'paused=' + app.paused);
// 继续
tap(122, 46);
ok('点顶栏按钮 → 恢复', app.paused === false, 'paused=' + app.paused);
// 开火按钮：逻辑 (256, 536)
const before = app.game.bullets.length;
tap(256, 536);
ok('点开火按钮(逻辑256,536) → 发出子弹', app.game.bullets.length > before,
    'bullets ' + before + ' → ' + app.game.bullets.length);

// 漏换算（直接把逻辑坐标当 client 传）应点不中开火
const before2 = app.game.bullets.length;
touch.start[0]({ touches: [{ identifier: 2, clientX: 256, clientY: 536 }] });
touch.end[0]({ changedTouches: [{ identifier: 2 }] });
ok('未换算坐标点不中开火（证明逆变换必要且生效）', app.game.bullets.length === before2,
    'bullets ' + before2 + ' → ' + app.game.bullets.length);

// 顶栏声音按钮（逻辑 160,46）：热区随常量挪到顶栏，点它应切换音乐
const musicBefore = app.musicOn;
tap(160, 46);
ok('点顶栏声音按钮(逻辑160,46) → 音乐开关翻转', app.musicOn === !musicBefore,
    'musicOn ' + musicBefore + ' → ' + app.musicOn);
// 顶栏语言按钮（逻辑 198,46）：点它应切换中/英
const titleBefore = sb.__mazeTest.t('shortTitle');
tap(198, 46);
ok('点顶栏语言按钮(逻辑198,46) → 中英切换', sb.__mazeTest.t('shortTitle') !== titleBefore,
    'shortTitle ' + titleBefore + ' → ' + sb.__mazeTest.t('shortTitle'));
// 点回中文，避免影响其它断言
if (sb.__mazeTest.t('shortTitle') !== '蛟龙大战') tap(198, 46);
// 关卡文案中英文都不带 Level 文字（老泡儿 2026-12-22）
ok('关卡文案无文字提示：中英文都只 1-1', sb.__mazeTest.t('level', 1, 1) === '1-1' && sb.__mazeTest.I18N.en.level === '{0}-{1}',
    'zh=' + sb.__mazeTest.t('level', 1, 1) + ' en=' + sb.__mazeTest.I18N.en.level);

console.log('\n=== 结果: ' + pass + ' PASS / ' + fail + ' FAIL ===');
process.exit(fail ? 1 : 0);

/**
 * 迷阵猎手 V1.1 网页版 → 微信小游戏 转换脚本
 * 从 02_maze-hunter-m0_web/迷阵猎手-网页版V1.1.html 抽 <script>，
 * 修掉微信端 DOM/音频/触摸坐标坑，输出单文件 game.js。
 * 真源只读；本脚本与产物都落 02_maze-hunter-m0_v1_1_wechat/。
 */
'use strict';
const fs = require('fs');
const path = require('path');

const WEB_HTML = path.resolve(__dirname, '..', '..', '02_maze-hunter-m0_web', '迷阵猎手-网页版V1.1.html');
const OUT_JS = path.join(__dirname, '..', 'game.js');

let html = fs.readFileSync(WEB_HTML, 'utf8');
const m = html.match(/<script>([\s\S]*?)<\/script>/);
if (!m) {
    console.error('未找到 <script> 块');
    process.exit(1);
}
let js = m[1];
const beforeLen = js.length;

// ---- 1. 修微信端触摸坐标：createWechatSurface 用 clientX/clientY 直接用，需按窗口尺寸换算 ----
function patchWechatTouchCoords(src) {
    // 在 createWechatSurface 开头插入窗口尺寸与换算函数
    const anchor = /function createWechatSurface\(wx\) \{\r?\n\s*const canvas = wx\.createCanvas\(\);/;
    const inject = `function createWechatSurface(wx) {
    // 微信 touch.clientX/clientY 是屏幕 CSS 像素；画布是 312×600 逻辑像素，必须换算。
    let _winW = 0, _winH = 0;
    try {
        const wi = (typeof wx.getWindowInfo === 'function') ? wx.getWindowInfo() : wx.getSystemInfoSync();
        _winW = wi.windowWidth || wi.screenWidth || 0;
        _winH = wi.windowHeight || wi.screenHeight || 0;
    } catch (e) {}
    const toX = (clientX) => (_winW > 0 ? Math.round(clientX * canvas.width / _winW) : clientX);
    const toY = (clientY) => (_winH > 0 ? Math.round(clientY * canvas.height / _winH) : clientY);
    const canvas = wx.createCanvas();`;
    if (!anchor.test(src)) {
        console.error('createWechatSurface 锚点未找到');
        process.exit(1);
    }
    src = src.replace(anchor, inject);
    // 把 createWechatSurface 内部的 t.clientX/t.clientY 换成 toX/toY（只在这个函数体范围内）
    const start = src.indexOf('function createWechatSurface(wx) {');
    const end = src.indexOf('function createBrowserSurface()', start);
    if (start < 0 || end < 0) {
        console.error('createWechatSurface 范围定位失败');
        process.exit(1);
    }
    let body = src.slice(start, end);
    body = body.replace(/t\.clientX/g, 'toX(t.clientX)').replace(/t\.clientY/g, 'toY(t.clientY)');
    src = src.slice(0, start) + body + src.slice(end);
    return src;
}
js = patchWechatTouchCoords(js);

// ---- 2. localStorage → loadString/saveString（仅 initLang 与 handleTap 里裸写的几处） ----
js = js.replace("MUSIC_ON = localStorage.getItem('maze-hunter-music') === 'on';",
    "MUSIC_ON = loadString('maze-hunter-music') === 'on';");
js = js.replace("saved = localStorage.getItem('maze-hunter-lang') || '';",
    "saved = loadString('maze-hunter-lang') || '';");
js = js.replace("sys = (navigator.language || '').toLowerCase();",
    "const sysInfo = (typeof wx !== 'undefined' && wx.getSystemInfoSync) ? wx.getSystemInfoSync() : null; sys = ((sysInfo && sysInfo.language) || (typeof navigator !== 'undefined' && navigator.language) || '').toLowerCase();");
js = js.replace("localStorage.setItem('maze-hunter-lang', LANG);",
    "saveString('maze-hunter-lang', LANG);");
js = js.replace("try { localStorage.setItem('maze-hunter-music', MUSIC_ON ? 'on' : 'off'); } catch {}",
    "saveString('maze-hunter-music', MUSIC_ON ? 'on' : 'off');");

// ---- 3. refreshTip 里的 document.getElementById('tip') 在微信端已 try/catch 吞掉，保留无害；
//        但 initLang 里 navigator 引用已上面替换。 ----

// ---- 3.5 指针/触摸双发铁律：微信端 onPointerDown 强制 noop。
//        网页版 createWechatSurface 的 wx.onTouchStart 本来就不调 pointerDownHandlers，
//        但 main.js 同时注册了 onTouchTap(handleTap) 与 onPointerDown(handleTap)。
//        这里把微信 surface 的 onPointerDown 换空，确保单指只走 onTouchTap 一套，
//        绝不开→关/暂→恢复双发。 ----
js = js.replace(
    /onPointerDown\(h\) \{ pointerDownHandlers\.push\(h\); \},/,
    `onPointerDown(h) { void h; /* 微信端禁用 pointer 回调：触摸只走 onTouchTap，防双发 */ },`
);

// ---- 4. BGM：微信端无 AudioContext，createBgm 的 ensure() 返回 null → 静默。
//        这里不改逻辑（音乐默认关，用户主动开才尝试；微信端静默不影响玩法），
//        保留 base64 内联（1.48MB）以便将来接 wx.createInnerAudioContext。 ----

// ---- 5. boot 判断：微信端认 wx.createCanvas，网页端认 document ——原文已兼容，保留。 ----

// ---- 6. 写产物 ----
const header = `/**
 * 迷阵猎手 V1.1 · 微信小游戏单文件入口
 * 由 scripts/build-wechat-v1_1.js 从 02_maze-hunter-m0_web/迷阵猎手-网页版V1.1.html 抽出并转换。
 * 玩法/数值/手感与网页版 V1.1 完全一致；仅做微信端适配（触摸坐标换算、存储、音频降级）。
 * 真源只读，勿手改本文件；改玩法请改网页版真源后重跑构建。
 */
`;
fs.writeFileSync(OUT_JS, header + js, 'utf8');
console.log(`构建完成: ${OUT_JS}`);
console.log(`  HTML script ${beforeLen} → game.js ${(header + js).length} 字节`);

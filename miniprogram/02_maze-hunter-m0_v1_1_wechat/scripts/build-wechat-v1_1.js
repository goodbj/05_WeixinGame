/**
 * 迷阵猎手 V1.1 网页版 → 微信小游戏 转换脚本
 * 从 02_maze-hunter-m0_web/迷阵猎手-网页版V1.1.html 抽 <script>，
 * 修掉微信端 DOM/音频/触摸坐标/画布铺满坑，输出单文件 game.js。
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

function die(msg) { console.error(msg); process.exit(1); }

// ============================================================
// 1. 微信端布局统一层：画布铺满窗口 + 逻辑 312×600 等比居中 + 触摸逆变换
//    ——网页版靠 CSS 把 canvas 等比缩放居中；微信没 CSS，必须手动做。
// ============================================================

// 1a. 在 createWechatSurface 开头注入布局计算 + 触摸逆变换
//     画布物理尺寸 = 窗口 CSS 尺寸 * dpr；逻辑内容按 short 边等比居中。
const surfaceAnchor = /function createWechatSurface\(wx\) \{\r?\n\s*const canvas = wx\.createCanvas\(\);/;
const surfaceInject = `function createWechatSurface(wx) {
    // === 微信布局层：主 canvas 铺满窗口，逻辑 312×600 等比居中 ===
    let _winW = 0, _winH = 0, _dpr = 1;
    try {
        const wi = (typeof wx.getWindowInfo === 'function') ? wx.getWindowInfo() : wx.getSystemInfoSync();
        _winW = wi.windowWidth || wi.screenWidth || 375;
        _winH = wi.windowHeight || wi.screenHeight || 667;
        _dpr = wi.pixelRatio || 1;
    } catch (e) {}
    const canvas = wx.createCanvas();
    // 物理像素铺满窗口（微信主 canvas 必须等于窗口物理尺寸才铺满）
    canvas.width = Math.round(_winW * _dpr);
    canvas.height = Math.round(_winH * _dpr);
    // 逻辑比例 VIEW_W×VIEW_H 在物理画布里的缩放与居中偏移（VIEW_W/VIEW_H 在 boot 前已定义）
    const _scale = Math.min(canvas.width / VIEW_W, canvas.height / VIEW_H);
    const _ox = (canvas.width - VIEW_W * _scale) / 2;
    const _oy = (canvas.height - VIEW_H * _scale) / 2;
    // 暴露给 render：setTransform(_scale,0,0,_scale,_ox,_oy) 后按逻辑坐标绘制
    globalThis.__wxLayout = { scale: _scale, ox: _ox, oy: _oy, physW: canvas.width, physH: canvas.height, dpr: _dpr };
    // 触摸逆变换：clientX/clientY(CSS px) → 物理(*dpr) → 逻辑((phys-ox)/scale)
    const toX = (clientX) => Math.round((clientX * _dpr - _ox) / _scale);
    const toY = (clientY) => Math.round((clientY * _dpr - _oy) / _scale);`;
if (!surfaceAnchor.test(js)) die('createWechatSurface 锚点未找到');
js = js.replace(surfaceAnchor, surfaceInject);

// 1b. 把 createWechatSurface 内部的 t.clientX/t.clientY 换成 toX/toY（只在该函数体）
{
    const s = js.indexOf('function createWechatSurface(wx) {');
    const e = js.indexOf('function createBrowserSurface()', s);
    if (s < 0 || e < 0) die('createWechatSurface 范围定位失败');
    let body = js.slice(s, e);
    body = body.replace(/t\.clientX/g, 'toX(t.clientX)').replace(/t\.clientY/g, 'toY(t.clientY)');
    js = js.slice(0, s) + body + js.slice(e);
}

// 1b1. 触摸换算已真机验证（390×844 dpr3：client→逻辑坐标精准，按钮命中一致）

// 1c. boot()：微信端不再把 canvas 暴力设成 312×600（那是画布没铺满的根儿）。
//     浏览器端保持原样（CSS 控制显示尺寸）。
const bootCanvasAnchor = `    const canvas = surface.canvas;\r\n    canvas.width = VIEW_W;\r\n    canvas.height = VIEW_H;`;
const bootCanvasReplace = `    const canvas = surface.canvas;
    // 微信端主 canvas 已在 createWechatSurface 里按窗口物理尺寸铺满（铺满+居中由 __wxLayout 负责），
    // 这里只给浏览器端设 312×600 逻辑尺寸（浏览器靠 CSS 等比缩放居中）。
    if (typeof wx === 'undefined' || typeof wx.createCanvas !== 'function') {
        canvas.width = VIEW_W;
        canvas.height = VIEW_H;
        try {
            canvas.style.width = VIEW_W + 'px';
            canvas.style.height = VIEW_H + 'px';
        } catch (e) {}
    }`;
if (js.indexOf(bootCanvasAnchor) >= 0) {
    js = js.replace(bootCanvasAnchor, bootCanvasReplace);
} else {
    // 兼容 LF 换行
    const lf = `    const canvas = surface.canvas;\n    canvas.width = VIEW_W;\n    canvas.height = VIEW_H;`;
    if (js.indexOf(lf) < 0) die('boot canvas 锚点未找到');
    js = js.replace(lf, bootCanvasReplace);
}

// 1c2. boot() 里游离的 canvas.style.width/height 赋值：
//      微信端若 style 可写会把主 canvas 显示尺寸强行压成 312×600 CSS px → 画面只占屏上部。
//      style 已挪进上面的浏览器分支，这里按行删掉原来游离的 try/catch 块。
{
    const lines = js.split('\n');
    const hit = lines.findIndex(l => l.indexOf('canvas.style.width = `${VIEW_W}px`') >= 0 && l.indexOf('try') < 0);
    if (hit < 0) die('游离 style 赋值行未找到');
    // 该块结构：注释行 / try { / style.width / style.height / } / catch {...}
    // 从命中行向上找 try {，向下找 catch 行
    let start = hit, end = hit;
    while (start > 0 && lines[start].indexOf('try {') < 0) start--;
    while (end < lines.length - 1 && lines[end].indexOf('catch') < 0) end++;
    // 把注释行也带上（try 上面一行）
    if (start > 0 && lines[start - 1].indexOf('浏览器需要 CSS 尺寸') >= 0) start--;
    lines.splice(start, end - start + 1);
    js = lines.join('\n');
}

// 1d. render()：每帧开头先清空整个物理画布，再设逻辑变换。
//     clearRect 必须在 setTransform 之前用物理尺寸清（否则只清逻辑 312×600 那块，边上留残影）。
const renderAnchor = `    ctx.clearRect(0, 0, VIEW_W, VIEW_H);`;
const renderReplace = `    // 微信端：先按物理尺寸清全屏，再设逻辑变换（浏览器端无 __wxLayout，变换为单位阵）
    const _wx = globalThis.__wxLayout;
    if (_wx) {
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, _wx.physW, _wx.physH);
        ctx.setTransform(_wx.scale, 0, 0, _wx.scale, _wx.ox, _wx.oy);
    } else {
        ctx.clearRect(0, 0, VIEW_W, VIEW_H);
    }`;
if (js.indexOf(renderAnchor) < 0) die('render clearRect 锚点未找到');
js = js.replace(renderAnchor, renderReplace);

// 1d2. 布局变换已真机验证（画布铺满、等比居中，无诊断残留）

// ============================================================
// 2. localStorage → loadString/saveString（微信端走 wx.storage）
// ============================================================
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

// ============================================================
// 3. 指针/触摸双发铁律：微信端 onPointerDown noop
// ============================================================
js = js.replace(
    /onPointerDown\(h\) \{ pointerDownHandlers\.push\(h\); \},/,
    `onPointerDown(h) { void h; /* 微信端禁用 pointer 回调：触摸只走 onTouchTap，防双发 */ },`
);

// ============================================================
// 4. BGM：微信无 AudioContext → 静默降级（音乐默认关，不影响玩法）
//    真机 JSCore 解析 1.48MB 单行 base64 对象字面量会卡在启动 → 微信版直接剥离 BGM 数据。
//    网页版真源保留 base64（双击 file:// 能听歌）；本产物 game.js 只留空对象，秒开。
// ============================================================
const bgmRe = /const BGM_TRACKS = \/\*__BGM_DATA__\*\/ \{[^\n]*\};/;
if (!bgmRe.test(js)) die('BGM_TRACKS 数据行未找到');
js = js.replace(bgmRe, 'const BGM_TRACKS = {}; // 微信端剥离：无 AudioContext，避免真机解析超长 base64 卡死');

// 4b. performance.now() → nowMs()：微信真机 JSCore 没有 performance 全局（模拟器 V8 有），
//     帧循环第一帧就 ReferenceError。在 IIFE 顶部注入 nowMs 兜底函数，并替换所有调用点。
{
    const pfRe = /performance\.now\(\)/g;
    const n = (js.match(pfRe) || []).length;
    if (n !== 2) die('performance.now() 调用点数量异常: ' + n);
    js = js.replace(pfRe, 'nowMs()');
    // 注入 nowMs：插到 IIFE 开头 `(function () { 'use strict';` 之后（兼容空格/CRLF）
    const iifeAnchor = /\(function\s*\(\)\s*\{\s*'use strict';/;
    if (!iifeAnchor.test(js)) die('IIFE 锚点未找到');
    js = js.replace(iifeAnchor, (m0) => m0 + `
    // 帧时钟：微信真机无 performance（模拟器有），统一兜底 Date.now()
    const nowMs = (typeof performance !== 'undefined' && typeof performance.now === 'function') ? function () { return performance.now(); } : function () { return Date.now(); };`);
}

// ============================================================
// 5. 写产物
// ============================================================
const header = `/**
 * 迷阵猎手 V1.1 · 微信小游戏单文件入口
 * 由 scripts/build-wechat-v1_1.js 从 02_maze-hunter-m0_web/迷阵猎手-网页版V1.1.html 抽出并转换。
 * 玩法/数值/手感与网页版 V1.1 完全一致；仅做微信端适配（画布铺满+等比居中、触摸逆变换、存储、音频降级）。
 * 真源只读，勿手改本文件；改玩法请改网页版真源后重跑构建。
 */
`;
fs.writeFileSync(OUT_JS, header + js, 'utf8');
console.log(`构建完成: ${OUT_JS}`);
console.log(`  HTML script ${beforeLen} → game.js ${(header + js).length} 字节`);

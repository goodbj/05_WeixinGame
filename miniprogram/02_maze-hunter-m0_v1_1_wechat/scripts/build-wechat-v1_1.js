/**
 * 蛟龙大战 V1.1 网页版 → 微信小游戏 转换脚本
 * 从 02_maze-hunter-m0_web/蛟龙大战-网页版V1.1.html 抽 <script>，
 * 修掉微信端 DOM/音频/触摸坐标/画布铺满坑，输出单文件 game.js。
 * 真源只读；本脚本与产物都落 02_maze-hunter-m0_v1_1_wechat/。
 */
'use strict';
const fs = require('fs');
const path = require('path');

const WEB_HTML = path.resolve(__dirname, '..', '..', '02_maze-hunter-m0_web', '蛟龙大战-网页版V1.1.html');
const OUT_JS = path.join(__dirname, '..', 'game.js');

// 发布版本号（老泡儿 2026-12-31：每次发布前同步首页图标下面的版本号）：
// 改这一个号，构建时自动把首页「MAZE HUNTER · V…」竖屏/横屏两处都写成它；CLI upload -v 用同一个号。
const RELEASE_VERSION = '1.2.3';
// 临时诊断行 app.replayDiag（屏底黄字 RP s1 r1 ...）：发版/提审前关掉；真机排查回放再临时开 true
const REPLAY_DIAG = false;
// 流量主广告位（2027-01-01 老泡儿开通流量主；2027-01-02 回填后台申请好的三个广告位）：
// 到 mp.weixin.qq.com「流量主 → 广告位管理」建广告位，把 adunit-xxxxxxxx 填到对应格子里，重跑构建即可生效；
// 哪格留空（或者运行环境没有对应广告 API）= 那个广告位整体降级（不画入口按钮、不建实例、不弹不卡，玩法完全照旧）。
//   reward       激励视频 adunit-84c225d344722007：阵亡结算页「看广告续命」（每轮上限 3 次）、过关结算页「看广告 → 下一关连发 5 发」（第 5 关没有；2027-01-02 老泡儿把原来的 +1 命改成连发 5 发）
//   interstitial 插屏     adunit-34e13be9825ddb6c：只在结算页点「下一关 / 再来一局 / 返回首页」时弹；启动 60s 内不弹、两次间隔 ≥90s、刚看完激励视频 60s 内不弹
//   banner       底部横幅 adunit-48d73a3165097b1c：后台建的是「原生模板广告」（自定义模式 · 横幅模板，模板托管开着，
//                引擎在横幅类模板里择优，高度会变——靠 onResize 的真实高度兜，拿不到再按 20:7 估）。
//                注意：微信自基础库 3.5.5 起 Banner 广告（wx.createBannerAd）停止维护、后台「Banner广告」页也写明统一升级为原生模板，
//                所以这一格走 wx.createCustomAd（原生模板），不再用 createBannerAd。只在竖屏结算页底部
//                （地图下沿那条底栏，刷暗底压住摇杆/开火），进局/首页/弹层一律隐藏，横屏不放，位子不够也宁可不放。
const AD_UNITS = {
    reward: 'adunit-84c225d344722007',
    interstitial: 'adunit-34e13be9825ddb6c',
    banner: 'adunit-48d73a3165097b1c'
};

// 集中难度配置（tuning.env，老泡儿改这一个文件即可全局调难度）。
// 解析成 KEY=VALUE 映射；值保留原样（数字/算术表达式原样注入，其他做字符串）。
const ENV_FILE = path.join(__dirname, '..', 'tuning.env');
const ENV_OVERRIDES = {};
// 三档地图预设（mapSmall*/mapMedium*/mapLarge*/mapDefaultSize）单独收：它们不进全局 ENV_OVERRIDES，
// 而是由 applySingleMapPreset 在切档时覆盖 TUNING（老泡儿 2026-12-27 改 tuning.env 中图 6→8 时发现这里没读）。
const MAP_ENV = {};
(() => {
    let raw = '';
    try { raw = fs.readFileSync(ENV_FILE, 'utf8'); } catch (e) { return; }
    const isMapPresetKey = (k) => k === 'mapDefaultSize' || /^map(Small|Medium|Large)/.test(k);
    for (const line of raw.split(/\r?\n/)) {
        const s = line.trim();
        if (!s || s.charAt(0) === '#') continue;
        const eq = s.indexOf('=');
        if (eq < 0) continue;
        const key = s.slice(0, eq).trim();
        const val = s.slice(eq + 1).trim();
        if (!key || !val) continue;
        if (isMapPresetKey(key)) { MAP_ENV[key] = val; continue; }
        ENV_OVERRIDES[key] = /^[0-9.+\-*/() ]+$/.test(val) ? val : JSON.stringify(val);
    }
})();
function envCode(skip) {
    const keys = Object.keys(ENV_OVERRIDES).filter((k) => !skip || !skip(k));
    if (!keys.length) return '';
    return '    // 集中难度配置（tuning.env）：改这一个文件即可全局调难度，无需翻找 TUNING\n' +
        '    const ENV_OVERRIDES = {\n' +
        keys.map((k) => '        ' + k + ': ' + ENV_OVERRIDES[k] + ',').join('\n') +
        '\n    };';
}
// 单机三档地图预设（tuning.env 可配，设置页运行时切换：小 / 中 / 大）：
const MAP_PRESET_ORDER = ['small', 'medium', 'large'];
const MAP_PRESETS = (() => {
    const n = (k, d) => {
        const v = parseInt(MAP_ENV[k], 10);
        return Number.isFinite(v) && v > 0 ? v : d;
    };
    return {
        small: {
            // 小图尺寸跟屏幕视口锁死（竖屏 13×17 / 横屏 17×13），不读 tuning.env 的 mapSmallCols/mapSmallRows
            cols: 13, rows: 17,
            enemiesOnField: n('mapSmallEnemiesOnField', 3),
            killsToWin: n('mapSmallKillsToWin', 10),
            targetSearchRange: n('mapSmallTargetSearchRange', 1000),
            maxFruits: n('mapSmallMaxFruits', 1),
        },
        medium: {
            cols: n('mapMediumCols', 26), rows: n('mapMediumRows', 34),
            enemiesOnField: n('mapMediumEnemiesOnField', 6),
            killsToWin: n('mapMediumKillsToWin', 20),
            targetSearchRange: n('mapMediumTargetSearchRange', 14),
            maxFruits: n('mapMediumMaxFruits', 3),
        },
        large: {
            cols: n('mapLargeCols', 40), rows: n('mapLargeRows', 40),
            enemiesOnField: n('mapLargeEnemiesOnField', 10),
            killsToWin: n('mapLargeKillsToWin', 30),
            targetSearchRange: n('mapLargeTargetSearchRange', 16),
            maxFruits: n('mapLargeMaxFruits', 5),
        },
    };
})();
const MAP_DEFAULT_SIZE = MAP_PRESET_ORDER.indexOf(MAP_ENV.mapDefaultSize) >= 0
    ? MAP_ENV.mapDefaultSize : 'small';
if (MAP_ENV.mapSmallCols !== undefined || MAP_ENV.mapSmallRows !== undefined) {
    console.warn('[build] 提示：tuning.env 的 mapSmallCols/mapSmallRows 不生效——小图尺寸跟屏幕视口锁死（竖屏 13×17 / 横屏 17×13），已忽略。');
}

let html = fs.readFileSync(WEB_HTML, 'utf8');
const m = html.match(/<script>([\s\S]*?)<\/script>/);
if (!m) {
    console.error('未找到 <script> 块');
    process.exit(1);
}
let js = m[1].replace(/\r\n/g, '\n').replace(/\n/g, '\r\n'); // 统一 CRLF：锚点按 \r\n 写，检出成 LF 也不怕

// 精确替换顶层函数：按大括号配平找函数边界，避免跨函数正则贪婪吃代码。
function replaceFunction(src, name, newCode) {
    const re = new RegExp('^function ' + name + '\\(', 'm');
    const hit = re.exec(src);
    if (!hit) die('replaceFunction: 未找到函数 ' + name);
    const start = hit.index;
    // 从函数声明后的第一个 { 开始数括号
    let i = src.indexOf('{', start);
    if (i < 0) die('replaceFunction: 函数 ' + name + ' 无左括号');
    let depth = 0, end = -1;
    for (; i < src.length; i++) {
        const ch = src[i];
        if (ch === '{') depth++;
        else if (ch === '}') { depth--; if (depth === 0) { end = i + 1; break; } }
    }
    if (end < 0) die('replaceFunction: 函数 ' + name + ' 括号不配平');
    return src.slice(0, start) + newCode + src.slice(end);
}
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
    const canvas = wx.createCanvas();
    // 布局可变对象：横竖屏切换 / PC 拖窗口（onWindowResize）后原地更新，
    // render 每帧读 globalThis.__wxLayout 的字段、触摸逆变换读同一对象，所以只需重算不用重挂。
    const layout = { scale: 1, ox: 0, oy: 0, physW: 0, physH: 0, dpr: 1, winW: 0, winH: 0 };
    const readWindow = () => {
        try {
            const wi = (typeof wx.getWindowInfo === 'function') ? wx.getWindowInfo() : wx.getSystemInfoSync();
            return {
                w: wi.windowWidth || wi.screenWidth || 375,
                h: wi.windowHeight || wi.screenHeight || 667,
                dpr: wi.pixelRatio || 1,
            };
        } catch (e) {
            return null;
        }
    };
    const relayout = () => {
        const wi = readWindow();
        if (!wi) return;
        layout.winW = wi.w;
        layout.winH = wi.h;
        layout.dpr = wi.dpr;
        // 物理像素铺满窗口（微信主 canvas 必须等于窗口物理尺寸才铺满）
        layout.physW = Math.round(wi.w * wi.dpr);
        layout.physH = Math.round(wi.h * wi.dpr);
        if (canvas.width !== layout.physW) canvas.width = layout.physW;
        if (canvas.height !== layout.physH) canvas.height = layout.physH;
        // 逻辑比例 VIEW_W×VIEW_H 在物理画布里的缩放与居中偏移（VIEW_W/VIEW_H 在 boot 前已定义）
        layout.scale = Math.min(layout.physW / VIEW_W, layout.physH / VIEW_H);
        layout.ox = (layout.physW - VIEW_W * layout.scale) / 2;
        layout.oy = (layout.physH - VIEW_H * layout.scale) / 2;
    };
    relayout();
    globalThis.__wxLayout = layout;
    // 横竖屏切换（wx.setDeviceOrientation 成功后会回调 onDeviceOrientationChange）与 PC 拉窗口都走这里。
    // 有的机型回调时 getWindowInfo 还没换新尺寸，补一次 80ms 后的重算兜底。
    const onResize = () => {
        relayout();
        try { setTimeout(relayout, 80); } catch (e) {}
    };
    if (typeof wx.onWindowResize === 'function') { try { wx.onWindowResize(onResize); } catch (e) {} }
    if (typeof wx.onDeviceOrientationChange === 'function') { try { wx.onDeviceOrientationChange(onResize); } catch (e) {} }
    // 上次选了横屏：启动后补调一次接口（game.json 只能定初始竖屏，运行期切回来）
    if (typeof ORIENT === 'string' && ORIENT === 'landscape' && typeof wx.setDeviceOrientation === 'function') {
        try { wx.setDeviceOrientation({ value: 'landscape' }); } catch (e) {}
    }
    // 触摸逆变换：clientX/clientY(CSS px) → 物理(*dpr) → 逻辑((phys-ox)/scale)
    const toX = (clientX) => Math.round((clientX * layout.dpr - layout.ox) / layout.scale);
    const toY = (clientY) => Math.round((clientY * layout.dpr - layout.oy) / layout.scale);`;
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
        // 宽窗口（横屏 / PC 拉宽）：两侧留白铺深色底 + 竖亮边，别露透明底
        if (_wx.physW > _wx.physH * 1.02) {
            ctx.fillStyle = '#050f24';
            ctx.fillRect(0, 0, _wx.physW, _wx.physH);
            ctx.fillStyle = 'rgba(94,200,255,0.16)';
            ctx.fillRect(_wx.ox - 1, 0, 1, _wx.physH);
            ctx.fillRect(_wx.ox + VIEW_W * _wx.scale, 0, 1, _wx.physH);
        }
        ctx.setTransform(_wx.scale, 0, 0, _wx.scale, _wx.ox, _wx.oy);
    } else {
        ctx.clearRect(0, 0, VIEW_W, VIEW_H);
    }`;
if (js.indexOf(renderAnchor) < 0) die('render clearRect 锚点未找到');
js = js.replace(renderAnchor, renderReplace);

// 1d1. 真机红晕修复：JSCore 上 shadowBlur=0 不会清掉 shadowColor，
//      上一帧开火按钮的 #ff5d73 红影会泄漏到下一帧所有 fillRect（迷宫背景/摇杆底盘）。
//      每帧开头把 shadow 状态显式清零（浏览器端也无害）。
//      注意：这只挡跨帧泄漏；同帧内的二次泄漏由 1d3 全局堵死。
{
    const resetAnchor = /    const \{ game, hud \} = app;\r?\n    const time = game\.elapsed;/;
    const resetInject = (m0) => m0 + `
    // 真机 JSCore 防 shadow 跨帧泄漏：shadowBlur=0 不清 shadowColor，必须显式双清
    clearShadow(ctx);`;
    if (!resetAnchor.test(js)) die('render shadow 重置锚点未找到');
    js = js.replace(resetAnchor, resetInject);
}

// 1d3. 真机红晕根治：全局统一 clearShadow()，堵死所有 shadow 泄漏点。
//      病根：JSCore 上 shadowBlur=0 不清 shadowColor，save/restore 也不保证复位 shadow；
//      开火按钮裸设红 shadow 后，同帧后面的语言/声音按钮、对话框、开始画面全带红晕。
//      策略：定义 clearShadow()，在所有绘制文字/UI 前、所有 shadowBlur=0 处强制清零。
{
    // 3a. 注入 clearShadow 定义（放在 roundedRect 前，text/drawCreature 等都能用）
    const defAnchor = `/** 自定义圆形/弧线绘制（微信小游戏 Canvas 无 roundRect）。 */`;
    const defCode = `// 真机 JSCore 兼容：shadowBlur=0 不清 shadowColor，必须显式全清。
// 所有文字/UI 绘制前调用，杜绝红色阴影跨帧/跨元素泄漏。
function clearShadow(ctx) {
    ctx.shadowColor = 'rgba(0,0,0,0)';
    ctx.shadowBlur = 0; // CLEAR_SHADOW_INTERNAL
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 0;
}
` + defAnchor;
    if (js.indexOf(defAnchor) < 0) die('clearShadow 定义锚点未找到');
    js = js.replace(defAnchor, defCode);

    // 3b. text() 辅助函数：所有文字绘制前先清 shadow（按钮标签/对话框/HUD 全走它）
    //     2027-01-01 起 text() 多一个可选 maxWidth（窄按钮防英文撑出格，见 overlayNew 主按钮/分享键）
    const textAnchor = /(function text\(ctx, str, x, y, size, color, align = 'left', weight = '600'(?:, maxWidth)?\) \{\r?\n)(    ctx\.font)/;
    const textInject = (m0, head, body) => head + '    clearShadow(ctx);\n' + body;
    if (!textAnchor.test(js)) die('text() 清 shadow 锚点未找到');
    js = js.replace(textAnchor, textInject);

    // 3c. 所有 shadowBlur=0 收尾点 → clearShadow （真机 blur=0 不清 color）
    //     注意：跳过 clearShadow 函数定义内部那行（带 CLEAR_SHADOW_INTERNAL 标记），否则无限递归。
    const internalMark = 'ctx.shadowBlur = 0; // CLEAR_SHADOW_INTERNAL';
    const protectedJs = js.split(internalMark).join('__CLEAR_SHADOW_INTERNAL_SENTINEL__');
    const blurZeroCount = (protectedJs.match(/ctx\.shadowBlur = 0;/g) || []).length;
    if (blurZeroCount < 4) die('shadowBlur=0 收尾点数量异常: ' + blurZeroCount);
    js = protectedJs.replace(/ctx\.shadowBlur = 0;/g, 'clearShadow(ctx);');
    js = js.split('__CLEAR_SHADOW_INTERNAL_SENTINEL__').join(internalMark);

    // 3d. 世界层绘制完、UI 层开始前清一次（隔离世界层的 shadow 残留）
    const uiAnchor = /(    ctx\.restore\(\);\r?\n)(    drawHud\(ctx, app\);)/;
    const uiInject = (m0, a, b) => a + '    clearShadow(ctx);\n' + b;
    if (!uiAnchor.test(js)) die('UI 层隔离锚点未找到');
    js = js.replace(uiAnchor, uiInject);

    // 3e. 开火按钮后清一次（保护同帧后面的语言/声音按钮）——开火按钮的 shadowBlur=0 已被 3c 替换为 clearShadow，
    //     这里再加一道保险，确保开火按钮自己的红影不漏到紧随其后的 UI 元素。
    const fireAnchor = /(    text\(ctx, t\('fire'\), fireX, fireY, 13, '#fff', 'center', '700'\);\r?\n)(?:    drawKeyHint\(ctx, t\('keyFire'\), fireX, fireY \+ 42\);[^\n]*\r?\n)?(    \/\/ 语言切换按钮)/;
    const fireInject = (m0, a, b) => a + '    clearShadow(ctx);\n' + b;
    if (!fireAnchor.test(js)) die('开火按钮后清 shadow 锚点未找到');
    js = js.replace(fireAnchor, fireInject);

    // 3f. 飘字循环裸设 shadow 后：blur=0 已被 3c 替换，但为保险在循环结束后再清一次
    const ftAnchor = /(    ctx\.globalAlpha = 1;\r?\n)(    for \(const corpse of game\.corpses\))/;
    const ftInject = (m0, a, b) => a + '    clearShadow(ctx);\n' + b;
    if (!ftAnchor.test(js)) die('飘字循环后清 shadow 锚点未找到');
    js = js.replace(ftAnchor, ftInject);

    // 3g. 暴露 clearShadow 探针到 __mazeTest，供 smoke-test 动态验证（无副作用）
    const exportAnchor = /(globalThis\.__mazeTest = \{[^}]*)(setLang)( \};)/;
    const exportInject = (m0, a, b, c) => a + b + ', __clearShadowProbe: clearShadow' + c;
    if (!exportAnchor.test(js)) die('__mazeTest 导出锚点未找到');
    js = js.replace(exportAnchor, exportInject);
}

// 1d2. 布局变换已真机验证（画布铺满、等比居中，无诊断残留）

// ============================================================
// 2. localStorage → loadString/saveString（微信端走 wx.storage）
// ============================================================
js = js.replace("MUSIC_ON = localStorage.getItem('maze-hunter-music') === 'on';",
    "MUSIC_ON = loadString('maze-hunter-music') === 'on';");
js = js.replace("let LANG = 'zh';",
    "let LANG = 'zh';\n" +
    "let SFX_ON = loadString('maze-hunter-sfx') !== 'off'; // 音效开关，默认开；localStorage/wx.storage 持久化\n" +
    "let LEFT_HAND = loadString('maze-hunter-left-hand') === 'on'; // 左手玩家：摇杆与开火左右互换，默认关");
js = js.replace("saved = localStorage.getItem('maze-hunter-lang') || '';",
    "saved = loadString('maze-hunter-lang') || '';");
js = js.replace("sys = (navigator.language || '').toLowerCase();",
    "const sysInfo = (typeof wx !== 'undefined' && wx.getSystemInfoSync) ? wx.getSystemInfoSync() : null; sys = ((sysInfo && sysInfo.language) || (typeof navigator !== 'undefined' && navigator.language) || '').toLowerCase();");
js = js.replace("localStorage.setItem('maze-hunter-lang', LANG);",
    "saveString('maze-hunter-lang', LANG);");
js = js.replace("try { localStorage.setItem('maze-hunter-music', MUSIC_ON ? 'on' : 'off'); } catch {}",
    "saveString('maze-hunter-music', MUSIC_ON ? 'on' : 'off');");

// 2b. 本机战绩数据层（老泡儿 2026-12-23：单机版只做本机战绩/我的最高分，真排行榜留未来联机版上云数据库）。
//     读写全部收口在这两个函数里，将来换云存储只换这一层，UI 与结算逻辑不用动。
//     结构：{ v: 1, totalGames, clearCount, list: [{score, level, round, kills, date, ts}, ...最多10条] }
const recordsLayer = `
const RECORDS_KEY = 'maze-hunter-records';
const RECORDS_MAX = 10;
function loadRecords() {
    const empty = { v: 1, totalGames: 0, clearCount: 0, list: [] };
    // 容错：真机本地缓存一旦被写坏/截断，JSON.parse 会抛 Unexpected end of JSON input
    // 并让整个 game.js 顶层启动失败；坏数据一律放回空战绩并清掉缓存，绝不阻断开局。
    let raw = '';
    try { raw = loadString(RECORDS_KEY); } catch (e) { return empty; }
    if (!raw || (raw.charAt(0) !== '{' && raw.charAt(0) !== '[')) { try { saveString(RECORDS_KEY, ''); } catch (e) {} return empty; }
    try {
        const d = JSON.parse(raw);
        if (!d || typeof d !== 'object' || !Array.isArray(d.list)) return empty;
        const list = d.list.filter(r => r && typeof r.score === 'number' && isFinite(r.score))
            .slice(0, RECORDS_MAX)
            .map(r => ({
                score: Math.max(0, Math.floor(r.score)),
                level: Math.max(1, Math.floor(r.level || 1)),
                round: Math.max(1, Math.floor(r.round || 1)),
                kills: Math.max(0, Math.floor(r.kills || 0)),
                date: typeof r.date === 'string' ? r.date.slice(0, 16) : '',
                ts: typeof r.ts === 'number' ? r.ts : 0,
                win: !!r.win,
            }));
        list.sort((a, b) => b.score - a.score || b.ts - a.ts);
        return {
            v: 1,
            totalGames: Math.max(list.length, Math.floor(d.totalGames) || 0),
            clearCount: Math.max(0, Math.floor(d.clearCount) || 0),
            list,
        };
    } catch (e) {
        try { saveString(RECORDS_KEY, ''); } catch (e2) {}
        return empty;
    }
}
function saveRecords(records) {
    try {
        const clean = {
            v: 1,
            totalGames: Math.max(0, Math.floor(records.totalGames) || 0),
            clearCount: Math.max(0, Math.floor(records.clearCount) || 0),
            list: (records.list || []).slice(0, RECORDS_MAX),
        };
        saveString(RECORDS_KEY, JSON.stringify(clean));
    } catch (e) { /* 存储失败不影响玩法 */ }
}
function appendRecord(entry) {
    const rec = loadRecords();
    rec.totalGames += 1;
    if (entry.win) rec.clearCount += 1;
    rec.list.push({
        score: Math.max(0, Math.floor(entry.score || 0)),
        level: Math.max(1, Math.floor(entry.level || 1)),
        round: Math.max(1, Math.floor(entry.round || 1)),
        kills: Math.max(0, Math.floor(entry.kills || 0)),
        date: entry.date || '',
        ts: entry.ts || Date.now(),
        win: !!entry.win,
    });
    rec.list.sort((a, b) => b.score - a.score || b.ts - a.ts);
    rec.list = rec.list.slice(0, RECORDS_MAX);
    saveRecords(rec);
    return rec;
}
function formatRecordDate(ts) {
    try {
        const d = new Date(ts);
        const p = (n) => (n < 10 ? '0' + n : '' + n);
        return (d.getMonth() + 1) + '/' + d.getDate() + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
    } catch (e) { return ''; }
}
`;
const recordsAnchor = '/** 构造 Surface；wx 环境走全局 GameGlobal.canvas，浏览器走普通 DOM canvas。 */';
if (!js.includes(recordsAnchor)) die('本机战绩数据层锚点未找到（2b）');
js = js.replace(recordsAnchor, recordsLayer.trim() + '\n' + recordsAnchor);

// ============================================================
// 3. 指针/触摸双发铁律：微信端 pointer 回调禁用；键盘已接 wx.onKeyDown/onKeyUp（PC 端，2026-12-28）不再抹成 noop
// ============================================================
// 注：V1.1 真源 createWechatSurface 里的 onKeyDown/onKeyUp 已走 wx.onKeyDown/onKeyUp（PC 基础库 3.6.0+），
// 这里不再替换成 noop，避免把 PC 键盘支持抹掉。
// pauseHint（暂停页「点按屏幕或 ▶ 继续」提示条）已随提示条一并删除，连 i18n 死词条一起清
js = js.replace("paused: '已暂停', pauseHint: '按 P / Esc 或点按屏幕继续',", "paused: '已暂停',");
js = js.replace("paused: 'Paused', pauseHint: 'Press P / Esc or tap to resume',", "paused: 'Paused',");
js = js.replace("startHint: '点击 ▶ 开始',", "startHint: '点按 ▶ 开始',");

// 顶栏热区随等高 26px/间距 6px 的新布局收紧：32x32 等宽、相邻零重叠，避免误触隔壁按钮。
js = js.replace("<= PAUSE_BUTTON.r + 8", "<= PAUSE_BUTTON.r + 3");
js = js.replace("LANG_BUTTON.w / 2 + 4 && Math.abs(y - LANG_BUTTON.y) <= LANG_BUTTON.h / 2 + 4", "LANG_BUTTON.w / 2 + 4 && Math.abs(y - LANG_BUTTON.y) <= LANG_BUTTON.h / 2 + 4");
js = js.replace("HELP_BUTTON.w / 2 + 4 && Math.abs(y - HELP_BUTTON.y) <= HELP_BUTTON.h / 2 + 4", "HELP_BUTTON.w / 2 + 4 && Math.abs(y - HELP_BUTTON.y) <= HELP_BUTTON.h / 2 + 4");
js = js.replace("MUSIC_BUTTON.w / 2 + 4 && Math.abs(y - MUSIC_BUTTON.y) <= MUSIC_BUTTON.h / 2 + 4", "MUSIC_BUTTON.w / 2 + 4 && Math.abs(y - MUSIC_BUTTON.y) <= MUSIC_BUTTON.h / 2 + 4");

js = js.replace("手机：左下摇杆移动 / 中间开始暂停 / 右下开火 · 电脑：WASD/方向键 + 空格 + P", "左下摇杆移动 / 顶栏开始暂停 / 右下开火");
js = js.replace("Mobile: joystick to move / center start-pause / fire button · PC: WASD/Arrows + Space + P", "Left stick to move / top bar pause / bottom-right FIRE");
js = js.replace(
    /onPointerDown\(h\) \{ pointerDownHandlers\.push\(h\); \},/,
    `onPointerDown(h) { void h; /* 微信端禁用 pointer 回调：触摸只走 onTouchTap，防双发 */ },`
);

// ============================================================
// 4. BGM：老泡儿 2026-12-23 选定 5 首节奏曲，按关卡 1→5 接入
//    1关=#10 星海漂流(116) → 2关=#1 霓虹脉冲(124) → 3关=#7 糖果冲刺(136)
//    → 4关=#4 赛博疾风(142) → 5关=#9 涡轮过载(150)。
//    不用网页版 1.48MB 单行 base64 MP3（真机 JSCore 解析会卡启动），改由 tools/bgm-synth.js
//    注入纯 WebAudio 程序化合成器，优先 wx.createWebAudioContext、零外链零大内存，秒开即播。
// I18N：本机战绩 / 我的最高分（不叫排行榜，真榜留联机版）
// 胜利文案原网页写死「10 个 NPC」→ 改成 {0} 占位（按当前地图档位 killsToWin 动态带入），原处直接改掉，避免同对象里重复 key
js = js.replace("victoryDesc: '10 个 NPC 全部消灭，星巢归于宁静'", "victoryDesc: '消灭全部 {0} 条敌龙，星巢归于宁静'")
    .replace("victoryBanner: '清场完成！10 个 NPC 全部消灭！'", "victoryBanner: '清场完成！{0} 条敌龙全部消灭！'")
    .replace("victoryDesc: 'All 10 foes cleared. The nest is quiet.'", "victoryDesc: 'All {0} foes cleared. The nest is quiet.'")
    .replace("victoryBanner: 'All clear! 10 foes defeated!'", "victoryBanner: 'All clear! {0} foes defeated!'");
js = js.replace("tip: '左下摇杆移动 / 顶栏开始暂停 / 右下开火',\r\n",
    "tip: '左下摇杆移动 / 顶栏开始暂停 / 右下开火',\r\n" +
    "        records: '本机战绩', myBest: '我的最高分', totalGames: '累计场次', clearCount: '通关次数',\r\n" +
    "        recordsEmpty: '暂无战绩，开一局试试', recordsClose: '✕  关闭', restartGame: '重玩游戏', help: '玩法帮助',\r\n" +
    "        backHome: '返回首页', resume: '继续游戏', home: '首页',\r\n" +
    "        settings: '设置', settingsLabel: '游戏设置', musicLabel: '背景音乐', sfxLabel: '游戏音效',\r\n" +
    "        languageLabel: '界面语言', mapSizeLabel: '地图大小', mapSizeSmall: '小', mapSizeMedium: '中', mapSizeLarge: '大', rightHandLabel: '右手操作', leftHandLabel: '左手操作',\r\n" +
    "        orientLabel: '屏幕方向', orientPortrait: '竖屏', orientLandscape: '横屏', orientUnsupported: '当前微信版本不支持切换屏幕方向',\r\n" +
    "        on: '开', off: '关', panelClose: '✕  返回',\r\n" +
    "        recordRow: '{0}. {1} 分 · {2}-{3} · 击败 {4} · {5}',\r\n" +
    "        helpClose: '✕  关闭', helpNext: '下一提示 →', helpHeader: '怎么玩 · ', helpTip: '帮助提示',\r\n" +
    "        helpTap1: '点迷宫道路格，龙头自动寻路', helpTap2: '仅 {0} 格内生效，细线标出实走轨迹',\r\n" +
    "        helpStick1: '用{0}摇杆控制方向', helpStick2: '不能立刻掉头，只能上下左右拐弯',\r\n" +
    "        helpFire1: '点{0}开火键吐弹', helpFire2: '子弹打掉 NPC 尾巴，一节一节削',\r\n" +
    "        helpTipLeft: '左下', helpTipRight: '右下',\r\n" +
    "        helpPage0: '点击操作', helpPage1: '摇杆移动', helpPage2: '吃果', helpPage3: '开火', helpPage4: '撞红龙', helpPage5: '撞黄龙',\r\n" +
    "        helpGrow1: '吃黄色星星，身体长一节', helpGrow2: '节数越少，出星越快，越容易翻盘',\r\n" +
    "        helpRed1: '两条龙头迎面撞：长的赢', helpRed2: '撞红龙：对方比你长，玩家出局',\r\n" +
    "        helpGold1: '两条龙头迎面撞：一样长也算你赢', helpGold2: '撞黄龙：同长，黄龙出局、玩家赢',\r\n" +
    "        tipRight: '左下摇杆移动 / 顶栏开始暂停 / 右下开火', tipLeft: '右下摇杆移动 / 顶栏开始暂停 / 左下开火',\r\n" +
    "        keyMove: 'WASD', keyFire: '空格', keyPause: 'P / Esc',\r\n" +
    "        friendsEntry: '好友榜', friendsTitle: '好友榜', friendsNeedWechat: '好友榜仅在微信小游戏里显示', friendsNeedAuth: '需允许使用微信朋友信息才能看好友榜', friendsAuthTitle: '需要授权', friendsAuthTip: '好友榜需要读取你的微信朋友信息，允许后就能看好友榜', friendsAuthGo: '去设置', friendsAuthLater: '以后再说', friendsAuthDenied: '没授权，先看不了好友榜', friendsAuthFail: '好友榜暂时打不开', privacyLink: '隐私保护指引', replayShare: '分享回放',\r\n" +
    "        subscribeEntry: '新版本提醒', subscribedEntry: '已订阅更新', subscribeOk: '订阅成功，有新版本会提醒您', subscribeDeclined: '已取消订阅', subscribeFail: '订阅未成功，稍后再试',\r\n");
js = js.replace("tip: 'Left stick to move / top bar pause / bottom-right FIRE',\r\n",
    "tip: 'Left stick to move / top bar pause / bottom-right FIRE',\r\n" +
    "        records: 'Local Records', myBest: 'My Best', totalGames: 'Games', clearCount: 'Clears',\r\n" +
    "        recordsEmpty: 'No records yet — start a run', recordsClose: '✕  CLOSE', restartGame: 'Restart Game', help: 'How to Play',\r\n" +
    "        backHome: 'Back to Home', resume: 'Resume', home: 'Home',\r\n" +
    "        settings: 'Settings', settingsLabel: 'Game Settings', musicLabel: 'Background Music', sfxLabel: 'Sound Effects',\r\n" +
    "        languageLabel: 'Language', mapSizeLabel: 'Map Size', mapSizeSmall: 'S', mapSizeMedium: 'M', mapSizeLarge: 'L', rightHandLabel: 'Right-handed', leftHandLabel: 'Left-handed',\r\n" +
    "        orientLabel: 'Screen', orientPortrait: 'Portrait', orientLandscape: 'Landscape', orientUnsupported: 'This WeChat version cannot switch orientation',\r\n" +
    "        on: 'ON', off: 'OFF', panelClose: '✕  BACK',\r\n" +
    "        recordRow: '{0}. {1} pts · {2}-{3} · {4} kills · {5}',\r\n" +
    "        helpClose: '✕  CLOSE', helpNext: 'NEXT TIP →', helpHeader: 'How to Play · ', helpTip: 'HELP TIP',\r\n" +
    "        helpTap1: 'Tap a maze tile to auto-steer', helpTap2: 'Within {0} tiles; thin line shows route',\r\n" +
    "        helpStick1: 'Use the {0} stick to turn', helpStick2: 'No instant reverse. Turn in 4 directions',\r\n" +
    "        helpFire1: 'Tap FIRE ({0}) to shoot', helpFire2: 'Shots chip off NPC tails, one by one',\r\n" +
    "        helpTipLeft: 'bottom-left', helpTipRight: 'bottom-right',\r\n" +
    "        helpPage0: 'TAP TO STEER', helpPage1: 'STICK MOVE', helpPage2: 'GROW', helpPage3: 'FIRE', helpPage4: 'RED CRASH', helpPage5: 'GOLD CRASH',\r\n" +
    "        helpGrow1: 'Eat yellow stars to grow longer', helpGrow2: 'Shorter snake = faster stars = comeback',\r\n" +
    "        helpRed1: 'Head-on crash: the longer snake wins', helpRed2: 'Red dragon is longer — you lose',\r\n" +
    "        helpGold1: 'Head-on crash: tie goes to you', helpGold2: 'Gold dragon is your length — you win',\r\n" +
    "        tipRight: 'Left stick to move / top bar pause / bottom-right FIRE', tipLeft: 'Right stick to move / top bar pause / bottom-left FIRE',\r\n" +
    "        keyMove: 'WASD', keyFire: 'SPACE', keyPause: 'P / Esc',\r\n" +
    "        friendsEntry: 'Friends', friendsTitle: 'Friend Ranking', friendsNeedWechat: 'Friend ranking is available in WeChat only', friendsNeedAuth: 'Allow friend info access to see the friend ranking', friendsAuthTitle: 'Permission needed', friendsAuthTip: 'The friend ranking reads your WeChat friend info. Allow it to see the ranking.', friendsAuthGo: 'Settings', friendsAuthLater: 'Later', friendsAuthDenied: 'Not authorized - no friend ranking yet', friendsAuthFail: 'Friend ranking unavailable', privacyLink: 'Privacy Guide', replayShare: 'Share Replay',\r\n" +
    "        subscribeEntry: 'Update Alerts', subscribedEntry: 'Subscribed', subscribeOk: 'Subscribed! We will alert you on new versions', subscribeDeclined: 'Subscription declined', subscribeFail: 'Subscription failed, try again later',\r\n");

// tip 文案随左右手布局动态取（网页真源靠 DOM #tip，微信端无 DOM）
// 注意：按语言各取各的（不能走 t()，否则当前 LANG=en 时 zh.tip 会被写成英文）
{
    const rtAnchor = 'function refreshTip() {';
    if (!js.includes(rtAnchor)) die('tip 动态化：refreshTip 锚点未找到');
    js = js.replace(rtAnchor, rtAnchor + '\r\n' +
        "    I18N.zh.tip = I18N.zh[LEFT_HAND ? 'tipLeft' : 'tipRight'];\r\n" +
        "    I18N.en.tip = I18N.en[LEFT_HAND ? 'tipLeft' : 'tipRight'];");
    const lhAnchor = "let LEFT_HAND = loadString('maze-hunter-left-hand') === 'on';";
    if (!js.includes(lhAnchor)) die('tip 动态化：LEFT_HAND 锚点未找到');
    js = js.replace(lhAnchor, lhAnchor + '\r\nrefreshTip(); // 启动即按已保存的左右手布局刷新提示文案');
}

// 2c. 屏幕方向（老泡儿 2026-12-28 wx.setDeviceOrientation 能力）：取向持久化 + 运行期切换。
{
    const anchor = 'refreshTip(); // 启动即按已保存的左右手布局刷新提示文案';
    if (!js.includes(anchor)) die('ORIENT 锚点未找到');
    js = js.replace(anchor, anchor + '\r\n' + [
        '/** 屏幕方向（老泡儿 2026-12-28 接入 wx.setDeviceOrientation 能力）：',
        ' *  game.json 初始固定竖屏；玩家在设置里切「横屏」后运行期调接口横过来，选择持久化。',
        ' *  宽窗口（手机横屏 / PC 把窗口拉宽）时，摇杆与开火键搬到画面两侧留白，312×600 画面仍等比居中。 */',
        "let ORIENT = loadString('maze-hunter-orient') === 'landscape' ? 'landscape' : 'portrait';",
        'function applyOrientation(value) {',
        "    const v = value === 'landscape' ? 'landscape' : 'portrait';",
        '    ORIENT = v;',
        "    try { saveString('maze-hunter-orient', v); } catch (e) {}",
        '    try {',
        "        if (typeof wx !== 'undefined' && typeof wx.setDeviceOrientation === 'function')",
        "            wx.setDeviceOrientation({ value: v });",
        '    } catch (e) {}',
        '}',
    ].join('\r\n'));
}

// ============================================================
const bgmRe = /const BGM_TRACKS = \/\*__BGM_DATA__\*\/ \{[^\n]*\};/;
if (!bgmRe.test(js)) die('BGM_TRACKS 数据行未找到');
// 先整块摘掉网页真源那套 decodeAudioData 版 createBgm，避免后定义覆盖新合成器
const oldBgmStart = js.indexOf('function createBgm() {');
const oldBgmEnd = js.indexOf('function createSfx()', oldBgmStart);
if (oldBgmStart < 0 || oldBgmEnd < 0) die('旧 createBgm 定位失败');
js = js.slice(0, oldBgmStart) + js.slice(oldBgmEnd);
const bgmSynth = fs.readFileSync(path.join(__dirname, '..', 'tools', 'bgm-synth.js'), 'utf8');
js = js.replace(bgmRe, bgmSynth.trim());
// 主循环排程 tick 放在 4c8 帮助页注入之后统一加（此时 render 前的行已定型）。
// 4c. 微信真机音效修复：JSCore 无 AudioContext，但 wx.createWebAudioContext（基础库 2.19+）可用，
//     接口与标准 AudioContext 一致（createOscillator/createGain/currentTime/destination 都有）。
//     原 createSfx 只认 globalThis.AudioContext → 真机 failed=true → 所有音效静默。
//     改为优先 wx.createWebAudioContext()，浏览器回退标准 AudioContext。
{
    const sfxAnchor = /(            if \(!ctx\) \{\r?\n)                const Ctor = globalThis\.AudioContext;\r?\n                if \(!Ctor\) \{\r?\n                    failed = true;\r?\n                    return null;\r?\n                \}\r?\n                ctx = new Ctor\(\);\r?\n(            \})/;
    const sfxInject = (m0, head, tail) => head +
`                // 微信真机 JSCore 无 AudioContext，优先用 wx.createWebAudioContext（2.19+）
                try {
                    if (typeof wx !== 'undefined' && typeof wx.createWebAudioContext === 'function')
                        ctx = wx.createWebAudioContext();
                } catch (e) {}
                if (!ctx && globalThis.AudioContext) {
                    try { ctx = new globalThis.AudioContext(); } catch (e) {}
                }
                if (!ctx) {
                    failed = true;
                    return null;
                }
` + tail;
    if (!sfxAnchor.test(js)) die('createSfx ensure 锚点未找到');
    js = js.replace(sfxAnchor, sfxInject);
}
// 4c0. 音效总开关：所有 sfx.play 统一过 SFX_ON 闸门，设置页切换即时生效（与 BGM 音乐开关各自独立）
{
    const playAnchor = "        play(name) {";
    if (!js.includes(playAnchor)) die('音效开关：createSfx play 锚点未找到');
    js = js.replace(playAnchor, "        play(name) {\r\n            if (!SFX_ON) return;");
}

// 4d. 得分文字左移 80px：原 VIEW_W-16（x=296 右对齐）撞右上角微信胶囊按钮 → VIEW_W-96（x=216）。
//     只改 HUD 顶行得分（`${t('score')} ${hud.score}`），结算面板居中那处不动。
{
    const scoreAnchor = /(text\(ctx, `\$\{t\('score'\)\} \$\{hud\.score\}`, VIEW_W - )16(, 18, 14, '#ffe27a', 'right', '700'\);)/;
    const scoreInject = (m0, a, b) => a + '96' + b;
    if (!scoreAnchor.test(js)) die('得分文字锚点未找到');
    js = js.replace(scoreAnchor, scoreInject);
}

// 4e. 出生预警改闪烁龙头 + 龙头加龙嘴凹陷：
//     - 抽公共 drawHeadShape()：预警预览与实走身体共用同一套真龙头，杜绝出生/落地两个样。
//     - 修朝向：真身段头部原本拿 p - dir（后方）算角度，复眼高光画反了 → 改用 p + 前方向。
//     - 加龙嘴：头前端画深色小凹陷（张嘴缺口），NPC 玩家都有，方向感一眼可辨。
//     - 预警期先算好 spawnDir，落地第一步沿用，保证龙头朝向 = 真实前进方向。
{
    // e1. beginSpawnWarning：从出生格可行方向里挑 spawnDir，替换硬编码 { x: -1, y: 0 }
    const spawnAnchor = /(        const enemy = this\.makeCreature\(behavior === 'chase' \? 'hunter' : behavior === 'wander' \? 'drifter' : 'ambusher', \{ x, y \}, )\{ x: -1, y: 0 \}(, TUNING\.enemyInitialLength\);)/;
    const spawnInject = (m0, a, b) => a + `(() => {
            const opts = DIRECTIONS.filter((d) => this.maze.canStep(x, y, d.x, d.y));
            return opts.length ? this.rng.pick(opts) : { x: 1, y: 0 };
        })()` + b;
    if (!spawnAnchor.test(js)) die('出生预警方向锚点未找到');
    js = js.replace(spawnAnchor, spawnInject);

    // e2. 把算好的 spawnDir 挂到 enemy 上，并设成初始 dir/desiredDir
    const warnAnchor = /(        enemy\.warning = TUNING\.npcSpawnWarning; \/\/ >0 = 预警中（不可打、不可碰、不移动）\r?\n)/;
    const warnInject = (m0, a) => a +
`        enemy.spawnDir = { x: enemy.desiredDir.x, y: enemy.desiredDir.y }; // 龙头朝向 = 落地首步方向
        enemy.firstStepPending = true; // 落地后首步沿用 spawnDir，保证预警朝向与实走一致
`;
    if (!warnAnchor.test(js)) die('enemy.warning 锚点未找到');
    js = js.replace(warnAnchor, warnInject);

    // e3. updateAi：落地首格必须严格按 spawnDir 迈出去，迈进去之前不许任何 AI（红龙奔定位点/追击/重选方向）
    //     把 desiredDir 拧走——老泡儿实测「闪烁时头朝向和出生后行走方向不一致」的真凶就是
    //     firstStepPending 第一帧就清掉、而那一帧 moveProgress 还没到 1，下一帧就被 beacon 改向。
    const aiAnchor = /(    updateAi\(e, index, dt\) \{\r?\n)(        const head = e\.cells\[0\];)/;
    const aiInject = (m0, a, b) => a +
`        if (e.firstStepPending) {
            const h0 = e.cells[0];
            if (e.spawnDir && this.maze.canStep(h0.x, h0.y, e.spawnDir.x, e.spawnDir.y)) {
                e.dir = { x: e.spawnDir.x, y: e.spawnDir.y };
                e.desiredDir = { x: e.spawnDir.x, y: e.spawnDir.y };
                this.updateCreature(e, dt);
                // 头真正进入下一格才算首步走完，此时才交还 AI 决策权
                if (e.cells[0].x !== h0.x || e.cells[0].y !== h0.y) e.firstStepPending = false;
                return;
            }
            e.firstStepPending = false;
        }
` + b;
    if (!aiAnchor.test(js)) die('updateAi 锚点未找到');
    js = js.replace(aiAnchor, aiInject);

    // e4. 注入公共 drawHeadShape：局部坐标，头前端朝 -Y；复眼/高光/龙嘴全在这套里。
    //     调用前须 translate 到头中心、rotate 到"前端朝向 -Y"的角度。
    const headDefAnchor = `/** 生物身体：每节带渐变高光的六边形甲片 + 头部复眼，星际虫巢原创造型。 */`;
    const headDef = `// 真龙头样式（预警预览与实走身体共用）：局部坐标，前端朝 -Y。
// 含额头高光、复眼、龙嘴凹陷；调用前 translate 到头中心并 rotate 使 -Y 指向前进方向。
function drawHeadShape(ctx, size, color, accent, alpha, showMouth) {
    ctx.fillStyle = color;
    ctx.globalAlpha = alpha;
    ctx.beginPath();
    ctx.ellipse(0, 0, size, size * 1.15, 0, 0, Math.PI * 2);
    ctx.fill();
    clearShadow(ctx);
    ctx.fillStyle = accent;
    ctx.globalAlpha *= 0.75;
    ctx.beginPath();
    ctx.ellipse(0, -size * 0.25, size * 0.34, size * 0.5, 0, 0, Math.PI * 2);
    ctx.fill();
    // 复眼（前端 -Y 两侧）
    ctx.globalAlpha = alpha;
    ctx.fillStyle = '#08131c';
    for (const sign of [-1, 1]) {
        ctx.beginPath();
        ctx.arc(sign * size * 0.36, -size * 0.38, size * 0.14, 0, Math.PI * 2);
        ctx.fill();
    }
    // 龙嘴：前端小凹陷（深色三角缺口），强化方向感；NPC 玩家都画
    if (showMouth) {
        ctx.fillStyle = '#08131c';
        ctx.globalAlpha = alpha;
        ctx.beginPath();
        ctx.moveTo(-size * 0.26, -size * 0.92);
        ctx.lineTo(size * 0.26, -size * 0.92);
        ctx.lineTo(0, -size * 0.62);
        ctx.closePath();
        ctx.fill();
    }
}
` + headDefAnchor;
    if (js.indexOf(headDefAnchor) < 0) die('drawHeadShape 定义锚点未找到');
    js = js.replace(headDefAnchor, headDef);

    // e5. 预警分支：用公共 drawHeadShape（真龙头），朝向 spawnDir
    const drawAnchor = /(    \/\/ 第 2 条：出生预警)[^\r\n]*(\r?\n    if \(c\.warning > 0\) \{)[\s\S]*?(\r?\n        return;\r?\n    \})/;
    const drawInject = (m0, head, head2, tail) => `    // 第 2 条：出生预警——闪烁真龙头（朝向落地首步方向），3 秒后落地。` + head2 + `
        const hx = (c.cells[0].x + 0.5) * CELL;
        const hy = HUD_TOP + (c.cells[0].y + 0.5) * CELL;
        const dir = c.spawnDir || c.dir;
        // 前端朝 -Y：要让 -Y 指向 dir，rotate 角 = atan2(dir.y,dir.x) + PI/2
        const angle = Math.atan2(dir.y, dir.x) + Math.PI / 2;
        const blink = 0.35 + 0.65 * Math.abs(Math.sin(time * 9));
        ctx.save();
        ctx.translate(hx, hy);
        ctx.rotate(angle);
        ctx.shadowColor = c.color;
        ctx.shadowBlur = 10;
        drawHeadShape(ctx, CELL * 0.42, c.color, c.accent, blink, true, 0, c.kind !== 'player');
        ctx.restore();` + tail;
    if (!drawAnchor.test(js)) die('预警绘制分支锚点未找到');
    js = js.replace(drawAnchor, drawInject);

    // e6. 实走身段头部：用公共 drawHeadShape，并修朝向（原 nx=p-dir 指向后方，复眼画反）
    const bodyHeadAnchor = /(        const nx = i > 0 \? pts\[i - 1\] : \{ x: p\.x - c\.dir\.x \* CELL, y: p\.y - c\.dir\.y \* CELL \};)/;
    const bodyHeadInject = (m0, a) => `        const nx = i > 0 ? pts[i - 1] : { x: p.x + c.dir.x * CELL, y: p.y + c.dir.y * CELL };`;
    if (!bodyHeadAnchor.test(js)) die('身段头部朝向锚点未找到');
    js = js.replace(bodyHeadAnchor, bodyHeadInject);

    // e7. 身段整段绘制：从 rotate 到游走标记，整块替换为「头用 drawHeadShape(含龙嘴) + 身段椭圆」，
    //     游走标记留在头节（i===0）内。整段替换避免零散删块残留括号。
    const bodyDrawAnchor = /(        ctx\.rotate\(angle \+ Math\.PI \/ 2\);)[\s\S]*?(\r?\n        ctx\.restore\(\);\r?\n    \})/;
    if (!bodyDrawAnchor.test(js)) die('身段绘制整段锚点未找到');
    js = js.replace(bodyDrawAnchor, (m0, head, tail) => head + `
        ctx.shadowColor = c.color;
        ctx.shadowBlur = i === 0 ? 12 : 6;
        const headAlpha = c.invincible > 0 ? 0.45 + 0.4 * Math.sin(time * 22) : 1 - i / (n * 2.4);
        if (i === 0) {
            drawHeadShape(ctx, size, c.color, c.accent, headAlpha, true); // 真龙头 + 龙嘴
        } else {
            ctx.fillStyle = c.color;
            ctx.globalAlpha = headAlpha;
            ctx.beginPath();
            ctx.ellipse(0, 0, size, size * 1.15, 0, 0, Math.PI * 2);
            ctx.fill();
            clearShadow(ctx);
            ctx.fillStyle = c.accent;
            ctx.globalAlpha = headAlpha * 0.75;
            ctx.beginPath();
            ctx.ellipse(0, -size * 0.25, size * 0.34, size * 0.5, 0, 0, Math.PI * 2);
            ctx.fill();
        }` + tail);
}

// 4f. 龙皮肤系统（可换肤）：皮肤对象提供 head/segment/tail 三个绘制函数，换肤只写一个对象+setDragonSkin。
//     用 replaceFunction 整段替换三个函数，避免跨函数正则贪婪。玩法逻辑（移动/碰撞/AI）一行不碰。
{
    // f1. 注入皮肤注册表/默认皮肤/换肤入口（放在 drawHeadShape 原定义位置，整段替换它）
    const pearlSkin = fs.readFileSync(path.join(__dirname, 'pearl-dragon.js'), 'utf8').trim();
    const npcSkin = fs.readFileSync(path.join(__dirname, 'npc-dragon.js'), 'utf8').trim();
    const skinSystem = `/* ==== 龙皮肤系统 ====
 * 换肤：写一个皮肤对象 { head, segment, tail }，调 setDragonSkin('名字', 对象)。
 * 坐标约定：head/segment 调用前已 translate 到该节中心、rotate 使局部 -Y 指向前进方向；
 *           tail 收世界坐标的尾端与背离方向。换肤不影响玩法/碰撞/AI。
 */
function clearShadow(ctx) {
    ctx.shadowColor = 'rgba(0,0,0,0)';
    ctx.shadowBlur = 0; // CLEAR_SHADOW_INTERNAL
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 0;
}
const DRAGON_SKINS = {};
const CLASSIC_DRAGON_SKIN = {
    head(ctx, size, color, accent, alpha, showMouth, shootFlash, isEnemy) {
        // 忠实移植「头部设计01.html」原设计：渐变头 + 后脑金角/粉鳍 + 前方双眼 + 高光斑。
        // 局部坐标：前端 -Y（调用前已 translate 到头中心并 rotate 使 -Y 指向前进方向），size=头半径。
        const r = size;
        const flash = Math.min(1, Math.max(0, shootFlash || 0)); // 0=闭嘴 1=张嘴最大
        ctx.globalAlpha = alpha;
        // 头：径向渐变（原设计玩家白龙渐变；主色走参数以保留敌人红/黄/绿动态变色）
        const gg = ctx.createRadialGradient(-r * 0.30, -r * 0.34, r * 0.12, 0, 0, r);
        gg.addColorStop(0, '#ffffff'); gg.addColorStop(0.42, color); gg.addColorStop(1, color);
        ctx.fillStyle = gg;
        ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.fill();
        clearShadow(ctx);
        ctx.lineWidth = Math.max(1, r * 0.14);
        ctx.strokeStyle = isEnemy ? 'rgba(255,180,190,0.55)' : 'rgba(120,190,255,0.55)';
        ctx.stroke();
        // 后脑装饰：玩家金角（两颗圆）/ 敌人粉鳍（两片三角）——原设计 drawHorns / drawFins
        if (isEnemy) {
            // 敌人粉鳍：老泡儿 2026-12-22 定稿放大 50%（长度 0.62→0.93、张角 0.26→0.39，锚点位置不动）。
            ctx.fillStyle = '#ff7a88';
            for (const s of [-1, 1]) {
                const ax = s * r * 0.52, ay = r * 0.62;
                ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(ax, ay + r * 0.93);
                ctx.lineTo(ax + s * r * 0.39, ay); ctx.closePath(); ctx.fill();
            }
        } else {
            ctx.fillStyle = '#ffd75e';
            for (const s of [-1, 1]) { ctx.beginPath(); ctx.arc(s * r * 0.62, r * 0.72, r * 0.20, 0, Math.PI * 2); ctx.fill(); }
        }
        // 高光斑（原设计敌人有，玩家渐变自带；统一补淡斑更耐看）
        ctx.fillStyle = 'rgba(255,255,255,0.28)';
        ctx.beginPath(); ctx.arc(-r * 0.22, -r * 0.26, r * 0.30, 0, Math.PI * 2); ctx.fill();
        // 眼睛：原设计前方两侧两颗深色圆点（局部 -Y 为前）
        ctx.fillStyle = isEnemy ? '#3a0710' : '#12304d';
        for (const s of [-1, 1]) { ctx.beginPath(); ctx.arc(s * r * 0.40, -r * 0.26, r * 0.17, 0, Math.PI * 2); ctx.fill(); }
        // 嘴：原设计没有，游戏要求吐弹有变化——前端小 ω；吐弹张 O + 弹丸残影（0.18s 回弹）
        if (showMouth) {
            const my = -r * 0.86;
            if (flash > 0.05) {
                // 老泡儿 2026-12-22 定稿：吐弹张 O 嘴整体再放大一倍（口腔/弹丸残影同步放大），常态小 ω 不变。
                // 2026-12-24：张嘴口腔改细线圆圈（原实心太粗），弹丸残影保留。
                ctx.strokeStyle = '#08131c'; ctx.lineWidth = Math.max(1, r * 0.05);
                ctx.beginPath(); ctx.ellipse(0, my, r * (0.20 + 0.20 * flash), r * (0.20 + 0.28 * flash), 0, 0, Math.PI * 2); ctx.stroke();
                ctx.fillStyle = '#ff8fa8';
                ctx.beginPath(); ctx.ellipse(0, my, r * 0.12 * flash, r * 0.14 * flash, 0, 0, Math.PI * 2); ctx.fill();
                ctx.fillStyle = accent; ctx.globalAlpha = alpha * 0.9 * flash;
                ctx.beginPath(); ctx.arc(0, my - r * (0.52 + 0.1 * flash), r * 0.20, 0, Math.PI * 2); ctx.fill();
                ctx.globalAlpha = alpha * 0.45 * flash;
                ctx.beginPath(); ctx.arc(0, my - r * (0.80 + 0.1 * flash), r * 0.14, 0, Math.PI * 2); ctx.fill();
                ctx.globalAlpha = alpha;
            } else {
                ctx.strokeStyle = '#08131c'; ctx.lineWidth = Math.max(1.5, r * 0.06);
                ctx.beginPath();
                ctx.moveTo(-r * 0.15, my); ctx.quadraticCurveTo(-r * 0.07, my - r * 0.1, 0, my);
                ctx.quadraticCurveTo(r * 0.07, my - r * 0.1, r * 0.15, my); ctx.stroke();
            }
        }
    },
    segment(ctx, size, color, accent, alpha) {
        ctx.fillStyle = color; ctx.globalAlpha = alpha;
        ctx.beginPath(); ctx.ellipse(0, 0, size, size * 1.15, 0, 0, Math.PI * 2); ctx.fill();
        clearShadow(ctx);
        ctx.fillStyle = accent; ctx.globalAlpha *= 0.75;
        ctx.beginPath(); ctx.ellipse(0, -size * 0.25, size * 0.34, size * 0.5, 0, 0, Math.PI * 2); ctx.fill();
    },
    tail(ctx, tailEnd, backX, backY, tailBase, color, alpha) {
        const prong = (dirX, dirY, len, w) => {
            const tipX = tailEnd.x + dirX * len, tipY = tailEnd.y + dirY * len;
            const px = -dirY, py = dirX;
            const rootX = tailEnd.x - dirX * w * 0.5, rootY = tailEnd.y - dirY * w * 0.5;
            ctx.moveTo(tipX, tipY);
            ctx.quadraticCurveTo(tailEnd.x + px * w, tailEnd.y + py * w, rootX, rootY);
            ctx.quadraticCurveTo(tailEnd.x - px * w, tailEnd.y - py * w, tipX, tipY);
        };
        const SPREAD = 0.85, cosS = Math.cos(SPREAD), sinS = Math.sin(SPREAD);
        ctx.fillStyle = color; ctx.globalAlpha = alpha;
        ctx.beginPath();
        prong(backX, backY, CELL * 0.55, tailBase * 0.8);
        prong(backX * cosS - backY * sinS, backX * sinS + backY * cosS, CELL * 0.52, tailBase * 0.58);
        prong(backX * cosS + backY * sinS, -backX * sinS + backY * cosS, CELL * 0.52, tailBase * 0.58);
        ctx.fill();
    },
};
DRAGON_SKINS.classic = CLASSIC_DRAGON_SKIN;
${pearlSkin}
DRAGON_SKINS.pearl = PEARL_DRAGON_SKIN;
${npcSkin}
DRAGON_SKINS.npc = NPC_DRAGON_SKIN;
let activeDragonSkin = PEARL_DRAGON_SKIN;
/** 换肤入口：setDragonSkin('pearl') 恢复默认；setDragonSkin('classic') 切回旧版。 */
function setDragonSkin(name, skin) {
    if (skin) DRAGON_SKINS[name] = skin;
    const s = DRAGON_SKINS[name];
    if (!s || typeof s.head !== 'function' || typeof s.segment !== 'function' || typeof s.tail !== 'function') {
        if (typeof console !== 'undefined' && console.warn) console.warn('[皮肤] 无效皮肤：' + name);
        return false;
    }
    activeDragonSkin = s;
    return true;
}
/** 默认 pearl 下，NPC 使用赤鳍邪蛟；显式切回 classic 时，所有龙恢复经典画法。 */
function dragonSkinFor(isEnemy) {
    return isEnemy && activeDragonSkin === PEARL_DRAGON_SKIN ? NPC_DRAGON_SKIN : activeDragonSkin;
}
/** 皮肤自带尾根珠 → 末节那一格交给完整尾鳍，不再垫圆球。
 *  赤鳍邪蛟恒真（尾根自带半颗珠）；白龙只在白色为真（非白色在皮肤内部退回经典画法，经典要那颗球）。 */
function hideTailBeadFor(skin, white) {
    if (skin === NPC_DRAGON_SKIN) return true;
    return skin === PEARL_DRAGON_SKIN && !!white;
}
/** 兼容旧调用：转发到当前皮肤。 */
function drawHeadShape(ctx, size, color, accent, alpha, showMouth, shootFlash, isEnemy) {
    dragonSkinFor(!!isEnemy).head(ctx, size, color, accent, alpha, showMouth, shootFlash, isEnemy);
}`;
    // 注意：clearShadow 原定义在 1d3 已注入，这里 skinSystem 又定义一次会重复 → 用 KEEP 保护后删旧的
    // 先把 1d3 注入的 clearShadow 定义整段删掉，skinSystem 里带的那份成为唯一定义
    const oldClearDef = /(\/\/ 真机 JSCore 兼容：shadowBlur=0 不清 shadowColor，必须显式全清。\r?\n\/\/ 所有文字\/UI 绘制前调用，杜绝红色阴影跨帧\/跨元素泄漏。\r?\n)function clearShadow\(ctx\) \{[\s\S]*?\n\}/;
    if (!oldClearDef.test(js)) die('皮肤系统：旧 clearShadow 定义未找到');
    js = js.replace(oldClearDef, '');
    js = replaceFunction(js, 'drawHeadShape', skinSystem);

    // f2. drawCreature：尾巴 prong 块 → 皮肤 tail；身段绘制 → 皮肤 head/segment
    const creatureNew = `function drawCreature(ctx, c, time, debug) {
    if (!c.alive || c.cells.length === 0) return;
    const skin = dragonSkinFor(c.kind !== 'player');
    // 出生预警：闪烁真龙头（朝向落地首步方向），3 秒后落地
    if (c.warning > 0) {
        const hx = (c.cells[0].x + 0.5) * CELL;
        const hy = HUD_TOP + (c.cells[0].y + 0.5) * CELL;
        const dir = c.spawnDir || c.dir;
        const angle = Math.atan2(dir.y, dir.x) + Math.PI / 2; // 前端 -Y 指向 dir
        const blink = 0.35 + 0.65 * Math.abs(Math.sin(time * 9));
        ctx.save();
        ctx.translate(hx, hy);
        ctx.rotate(angle);
        ctx.shadowColor = c.color;
        ctx.shadowBlur = 10;
        drawHeadShape(ctx, CELL * 0.42, c.color, c.accent, blink, true, 0, c.kind !== 'player');
        ctx.restore();
        return;
    }
    const n = c.cells.length;
    const t = Math.min(1, Math.max(0, c.moveProgress));
    const pts = [];
    const trail = c.trail || [];
    for (let i = 0; i < n; i++) {
        const cur = trail[i] || c.cells[i];
        const prev = trail[i + 1] || cur;
        pts.push({ x: (prev.x + (cur.x - prev.x) * t + 0.5) * CELL, y: HUD_TOP + (prev.y + (cur.y - prev.y) * t + 0.5) * CELL });
    }
    // 尾端与背离方向
    const tailEnd = pts[n - 1];
    const tailPrev = pts[n - 2] || tailEnd;
    let tx = tailPrev.x - tailEnd.x, ty = tailPrev.y - tailEnd.y;
    const tl = Math.hypot(tx, ty) || 1;
    tx /= tl; ty /= tl;
    const backX = -tx, backY = -ty;
    const tailBase = CELL * 0.3 * (1 - (n - 1) / (n * 6));
    const tailPhase = time * 4 + (n - 1) * 0.8;
    const tailTipSway = Math.sin(tailPhase) * CELL * 0.05 * (n > 1 ? 1 : 0);
    const tailAnchor = { x: tailEnd.x - ty * tailTipSway, y: tailEnd.y + tx * tailTipSway };
    ctx.save();
    ctx.shadowColor = c.color;
    ctx.shadowBlur = 6;
    // 尾尖沿用末节摆动的相位，只改变装饰轮廓。
    skin.tail(ctx, tailAnchor, backX, backY, tailBase, c.color,
        c.invincible > 0 ? 0.45 + 0.4 * Math.sin(time * 22) : 0.55, tailPhase);
    ctx.restore();
    // 龙头朝向：头走在 trail[0]→trail[1] 的插值段上，路口格刚改向时不能立刻把嘴拧 90°；
    // 只有头真正进入新方向那一格（trail[0] 与 trail[1] 沿当前 dir 对齐）才转向，否则沿来路直行。
    const cur0 = trail[0] || c.cells[0];
    const prev0 = trail[1] || cur0;
    const stepX = cur0.x - prev0.x, stepY = cur0.y - prev0.y;
    const aligned = stepX * c.dir.x + stepY * c.dir.y > 0;
    // 路口格刚改向：头还在沿来路步进，此时按上一节身体来向画头（stepX/stepY），不提前拧 90°；
    // 等头真正进入新方向的下一格，step 与新 dir 对齐，才顺滑转过去。
    const headDir = aligned ? c.dir : (stepX || stepY ? { x: stepX, y: stepY } : c.dir);
    // 身段：尾→头逐节绘制
    // 细化皮肤（白龙/赤鳍邪蛟）自带尾根珠：末节那一格交给完整尾鳍，尾鳍居中压在本格上，不再额外垫一颗圆球。
    const hideTailBead = n > 1 && hideTailBeadFor(skin, c.color === '#ffffff');
    for (let i = n - 1; i >= 0; i--) {
        if (hideTailBead && i === n - 1) continue;
        const p = pts[i];
        const nx = i > 0 ? pts[i - 1] : { x: p.x + headDir.x * CELL, y: p.y + headDir.y * CELL };
        const angle = Math.atan2(nx.y - p.y, nx.x - p.x);
        const size = CELL * (i === 0 ? 0.42 : 0.34) * (1 - i / (n * 6));
        // 行走中尾巴轻微左右摇摆（老泡儿 2026-12-29）：沿身体法线方向正弦摆动，尾尖摆幅大、尾根趋零；
        //   time 是全局时钟，i 是节段序号（尾尖 i=n-1 摆幅最大），幅度 CELL*0.05 轻微不破坏身姿。
        const tailSway = Math.sin(time * 4 + i * 0.8) * CELL * 0.05 * (n > 1 ? i / (n - 1) : 0);
        const swayX = -Math.sin(angle) * tailSway, swayY = Math.cos(angle) * tailSway;
        ctx.save();
        ctx.translate(p.x + swayX, p.y + swayY);
        ctx.rotate(angle + Math.PI / 2);
        ctx.shadowColor = c.color;
        ctx.shadowBlur = i === 0 ? 12 : 6;
        const headAlpha = c.invincible > 0 ? 0.45 + 0.4 * Math.sin(time * 22) : 1 - i / (n * 2.4);
        if (i === 0) {
            drawHeadShape(ctx, size, c.color, c.accent, headAlpha, true, (c.shootFlash || 0) / 0.18, c.kind !== 'player'); // 玩家 pearl / NPC 赤鳍邪蛟
        } else {
            skin.segment(ctx, size, c.color, c.accent, headAlpha);
        }
        ctx.restore();
    }
    if (debug && c.alive) text(ctx, c.label + ' ' + n + '节', (c.cells[0].x + 0.5) * CELL, HUD_TOP + (c.cells[0].y - 0.35) * CELL, 10, c.accent, 'center');
}`;
    js = replaceFunction(js, 'drawCreature', creatureNew);

    // f2-2. makeCorpse 撞头死回退修正（老泡儿 2026-12-22 报：死亡瞬间往前猛探一下，第二节跑到头前面）。
    //      病根：lastHead = 本帧移动前的头；碰撞时 cells[0]/trail[0] 是已探进对方格的新头，trail[1] 才是旧头。
    //      旧写法 [lastHead].concat(cells.slice(0,-1)) 把新头留成第二节 → 顶到回退后的头前面。
    //      正解：整条退回碰撞前一帧 —— cells=trail.slice(1)（碰撞前整条蛇），trail 补一个尾端供插值。
    {
        const oldBody = '        let cells = c.cells.slice();\r\n        if (c.lastHead && cells.length > 1) {\r\n            const headNow = cells[0];\r\n            if (headNow.x !== c.lastHead.x || headNow.y !== c.lastHead.y) {\r\n                cells = [ { x: c.lastHead.x, y: c.lastHead.y } ].concat(cells.slice(0, cells.length - 1));\r\n            }\r\n        }\r\n        // trail 也要同步回退：尸体渲染优先读 trail[0]，不回退头还是探出去的\r\n        let trail = (c.trail || []).slice();\r\n        if (c.lastHead && trail.length > 1 && (trail[0].x !== c.lastHead.x || trail[0].y !== c.lastHead.y)) {\r\n            trail = [ { x: c.lastHead.x, y: c.lastHead.y } ].concat(trail.slice(0, trail.length - 1));\r\n        }';
        const newBody = '        // 尸体冻结在死亡瞬间的视觉位置：trail/cells 都原样保留，moveProgress 取当时值。\r\n' +
            '        // 活蛇头画在 trail[0]→trail[1] 按 moveProgress 插值的中间点；回退一格会把头硬拽回旧头格 → 死亡一帧跳动。\r\n' +
            '        // 原始"第二节跑到头前"病根是旧 [lastHead].concat(cells.slice(0,-1)) 写法，已废弃；trail 自然顺序下第二节永远在头后。\r\n' +
            '        let trail = (c.trail || []).slice();\r\n' +
            '        let cells = c.cells.slice();';
        if (js.indexOf(oldBody) < 0) die('撞头死回退：makeCorpse 回退块未找到');
        js = js.replace(oldBody, newBody);
        // 尸体存 isEnemy：绘制头时决定画金角(玩家)还是粉鳍(敌人)
        const corpseOld = "            accent: c.accent || '#ffffff',\r\n            age: 0,\r\n        });";
        const corpseNew2 = "            accent: c.accent || '#ffffff',\r\n            age: 0,\r\n            moveProgress: c.moveProgress || 0,\r\n            isEnemy: c.kind !== 'player',\r\n        });";
        if (js.indexOf(corpseOld) < 0) die('尸体 isEnemy：corpse.push 锚点未找到');
        js = js.replace(corpseOld, corpseNew2);
    }

    // f2-3. 死亡音效：短促 0.6s 锯齿 → 悲凉长音（三段下行 sine 哀鸣，~1.8s，老泡儿 2026-12-22 要"悲凉点的长音"）
    // 2026-12-28 起网页真源已换新 death（泄气泡泡，试听台 defeat/01），自带 case 'death': { 就跳过旧改写
    if (!js.includes("case 'death': {")) {
        const deathSfxAnchor = /(                case 'death':\r?\n)                    blip\(220, 0\.6, 'sawtooth', 0\.09, 55\);/;
        if (!deathSfxAnchor.test(js)) die('死亡音效锚点未找到');
        js = js.replace(deathSfxAnchor, (m0, a) => a +
`                    blip(440, 0.9, 'sine', 0.09, 220);   // 哀鸣起
                    blip(330, 1.2, 'sine', 0.07, 110);   // 下行悲鸣
                    blip(220, 1.6, 'sine', 0.06, 55);    // 低沉余韵`);
    }

    // f3. drawCorpse：尸体也走皮肤（灰化色由 corpseColor 算好传入，皮肤只管形状），活死同款
    const corpseNew = `function drawCorpse(ctx, corpse) {
    const cells = corpse.cells;
    const n = cells.length;
    if (!n) return;
    const skin = dragonSkinFor(!!corpse.isEnemy);
    const fx = corpseColor(corpse.color, corpse.age);
    const ac = corpseColor(corpse.accent, corpse.age);
    const pts = [];
    const trail = corpse.trail || [];
    // 尸体头按撞击瞬间的真实插值进度画：makeCorpse 回退后 moveProgress=0，头停在碰撞前一帧（旧头），不再往前突进。
    const t = Math.min(1, Math.max(0, corpse.moveProgress || 0));
    for (let i = 0; i < n; i++) {
        const cur = trail[i] || cells[i];
        const prev = trail[i + 1] || cur;
        pts.push({ x: (prev.x + (cur.x - prev.x) * t + 0.5) * CELL, y: HUD_TOP + (prev.y + (cur.y - prev.y) * t + 0.5) * CELL });
    }
    const tailEnd = pts[n - 1];
    const tailPrev = pts[n - 2] || tailEnd;
    let tx = tailPrev.x - tailEnd.x, ty = tailPrev.y - tailEnd.y;
    const tl = Math.hypot(tx, ty) || 1;
    tx /= tl; ty /= tl;
    const backX = -tx, backY = -ty;
    const tailBase = CELL * 0.3 * (1 - (n - 1) / (n * 6));
    ctx.save();
    skin.tail(ctx, tailEnd, backX, backY, tailBase, fx.color, fx.alpha * 0.55, 0, fx.whiteLevel);
    ctx.restore();
    // 细化皮肤的尸体同样把末节圆球让给尾鳍，灰化鳞纹仍随 whiteLevel 一起变暗。
    const hideTailBead = n > 1 && hideTailBeadFor(skin, fx.whiteLevel > 0);
    for (let i = n - 1; i >= 0; i--) {
        if (hideTailBead && i === n - 1) continue;
        const p = pts[i];
        const nx = i > 0 ? pts[i - 1] : { x: p.x + corpse.dir.x * CELL, y: p.y + corpse.dir.y * CELL };
        const angle = Math.atan2(nx.y - p.y, nx.x - p.x);
        const size = CELL * (i === 0 ? 0.42 : 0.34) * (1 - i / (n * 6));
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(angle + Math.PI / 2);
        const bodyAlpha = fx.alpha * (1 - i / (n * 2.4));
        if (i === 0) {
            skin.head(ctx, size, fx.color, ac.color, fx.alpha, true, 0, !!corpse.isEnemy, fx.whiteLevel);
        } else {
            skin.segment(ctx, size, fx.color, ac.color, bodyAlpha, fx.whiteLevel);
        }
        ctx.restore();
    }
}`;
    js = replaceFunction(js, 'drawCorpse', corpseNew);

    // f4. 导出换肤入口
    const exportAnchor = /(__clearShadowProbe: clearShadow)( \};)/;
    if (!exportAnchor.test(js)) die('皮肤系统：导出锚点未找到');
    js = js.replace(exportAnchor, (m0, a, b) => a + ', setDragonSkin, DRAGON_SKINS' + b);
}

// 4g. 开局玩家随机方向：出生方向原本写死 {x:1,y:0}，若那边是墙玩家就原地不动。
//     改为从出生格的可行方向里随机挑一个，开局就能往前走（此调用点 maze/rng 均已初始化）。
{
    const spawnDirAnchor = /(        const localPlayer = this\.makeCreature\('player', spawns\.player, )\{ x: 1, y: 0 \}(, TUNING\.initialLength\);)/;
    const spawnDirInject = (m0, a, b) => a + `(() => {
        const opts = DIRECTIONS.filter((d) => this.maze.canStep(spawns.player.x, spawns.player.y, d.x, d.y));
        return opts.length ? this.rng.pick(opts) : { x: 1, y: 0 };
    })()` + b;
    if (!spawnDirAnchor.test(js)) die('开局玩家随机方向锚点未找到');
    js = js.replace(spawnDirAnchor, spawnDirInject);
}

// 4g-2. 玩家死亡后有命 → 2 秒重生缓冲（老泡儿 2026-12-22：现在出生太快无缝衔接，玩家反应不过来）
//      ① 死亡不立即复活，设 respawnTimer=2 + 出生点闪龙头（复用 drawHeadShape）+ 防撞免疫
//      ② 倒计时期间玩家不 advance、不参与碰撞；到期才真复活并给 2 秒无敌
//      ③ 只动"有命"分支，全命没了直接 dead 结算不变
{
    // (a) 出生点坐标计算 + 随机方向：抽成全局函数，供 respawnPlayer 与闪现共用
    const helper = `
function __respawnSpot(maze){
    const cx=Math.floor(maze.cols/2),cy=Math.floor(maze.rows/2);
    let sx=cx,sy=cy;
    if(maze.isWall(sx,sy)){
        let best=null,bestD=Infinity;
        for(let y=0;y<maze.rows;y++)for(let x=0;x<maze.cols;x++){
            if(maze.isWall(x,y))continue;
            const d=(x-cx)*(x-cx)+(y-cy)*(y-cy);
            if(d<bestD){bestD=d;best=[x,y];}
        }
        if(best){sx=best[0];sy=best[1];}
    }
    return {x:sx,y:sy};
}
function __respawnDir(maze,spot){
    const opts=DIRECTIONS.filter(d=>maze.canStep(spot.x,spot.y,d.x,d.y));
    return opts.length?opts[Math.floor(Math.random()*opts.length)]:{x:1,y:0};
}`;
    const helperAnchor = /(const CELL = 24;[^\r\n]*\r?\n)/;
    if (!helperAnchor.test(js)) die('重生缓冲：CELL 锚点未找到');
    js = js.replace(helperAnchor, (m0, a) => a + helper + '\n');

    // (b) 两处死亡有命分支：respawnPlayer → scheduleRespawn
    const respawnCall = /this\.respawnPlayer\(this\.lives > 0 \? TUNING\.initialLength : 1\);/g;
    const respawnCount = (js.match(respawnCall) || []).length;
    if (respawnCount !== 2) die('重生缓冲：respawnPlayer 调用点应为 2，实为 ' + respawnCount);
    js = js.replace(respawnCall, `this.scheduleRespawn(this.lives > 0 ? TUNING.initialLength : 1);`);
    // 撞 NPC 输的分支（老泡儿 2026-12-28 音效）：带 byCrash=true，死亡音/复活音让位 crashLose
    const crashRespawn = /(this\.scheduleRespawn\(this\.lives > 0 \? TUNING\.initialLength : 1)\);(\r?\n\s+this\.getLocalPlayer\(\)\.invincible = (?:2\.0|TUNING\.respawnInvincible);)/;
    if (!crashRespawn.test(js)) die('重生缓冲：撞死分支 respawn 锚点未找到');
    js = js.replace(crashRespawn, '$1, true);$2');
    // 死亡分支的 onRespawn 横幅/音效挪到真复活时（这里先存命数，屏蔽原回调）
    // 老泡儿 2026-12-28 音效：撞死分支的 onRespawn 可能已带第三参 true，一并收掉
    const onRespawnDeath = /if \(this\.events && this\.events\.onRespawn\) this\.events\.onRespawn\(remainLives, remainHeadLives(?:, true)?\);/g;
    js = js.replace(onRespawnDeath, `this.respawnLives = remainLives; this.respawnHeadLives = remainHeadLives;`);

    // (c) 新增 scheduleRespawn 方法 + 改 respawnPlayer 用随机方向（插在 respawnPlayer 定义前）
    const schedAnchor = /(\/\*\* 玩家阵亡但有命：从屏幕中央格复活。)/;
    if (!schedAnchor.test(js)) die('重生缓冲：respawnPlayer 注释锚点未找到');
    js = js.replace(schedAnchor, `    /** 玩家阵亡但有命：先留 2 秒重生预告（出生点闪龙头），到期再真复活。 */
    scheduleRespawn(length, byCrash){
        const p=this.getLocalPlayer();
        p.alive=false;
        this.respawnTimer=2.0;
        this.respawnLen=Math.max(1,length||TUNING.initialLength);
        this.respawnByCrash=byCrash===true; // 撞 NPC 输：音效由 crashLose 接管，跳过死亡音/复活音
        const spot=__respawnSpot(this.maze);
        this.respawnSpot=spot;
        this.respawnDir=__respawnDir(this.maze,spot);
        // 有命死亡也要在撞的瞬间播死亡音（原来只有全命没了才 onDeath 播，3条命+头命阶段全静音）
        if(this.events && this.events.onPlayerDeath) this.events.onPlayerDeath(this.respawnByCrash);
    }
` + '$1');
    // respPlayer 内把写死 dir {1,0} 换成随机方向（scheduleRespawn 算好的）
    const dirAnchor = /(        p\.dir = )\{ x: 1, y: 0 \}(;\r?\n        p\.desiredDir = )\{ x: 1, y: 0 \}(;)/;
    if (!dirAnchor.test(js)) die('重生缓冲：respawnPlayer 方向锚点未找到');
    js = js.replace(dirAnchor, (m0,a,b,c) => a + '(this.respawnDir||{x:1,y:0})' + b + '(this.respawnDir||{x:1,y:0})' + c);
    // 免疫时长走 TUNING.respawnInvincible（tuning.env respawnInvincible 可调，默认 2.0）

    // (d) update：倒计时推进，期间玩家冻结；到期真复活
    const updAnchor = /(        this\.elapsed \+= dt;\r?\n        for \(const p of this\.getPlayers\(\)\) p\.invincible = Math\.max\(0, p\.invincible - dt\);)/;
    if (!updAnchor.test(js)) die('重生缓冲：update 锚点未找到');
    js = js.replace(updAnchor, (m0, a) => a + `
        // 重生缓冲：2 秒预告期间玩家不推进、不参与碰撞
        if(this.respawnTimer>0){
            this.respawnTimer=Math.max(0,this.respawnTimer-dt);
            if(this.respawnTimer===0){
                this.respawnPlayer(this.respawnLen);
                this.respawnSpot=null;
                if(this.events && this.events.onRespawn) this.events.onRespawn(this.respawnLives, this.respawnHeadLives, this.respawnByCrash===true);
                this.respawnByCrash=false;
            }
        }`);
    // advance 玩家：仅 alive 且不在预告期才推进
    const advAnchor = /(        for \(const p of this\.getPlayers\(\)\) this\.advance\(p, dt, speedForLength\(p\.cells\.length\) \* TUNING\.playerSpeedBonus\);)/;
    if (!advAnchor.test(js)) die('重生缓冲：advance 玩家锚点未找到');
    js = js.replace(advAnchor, `        for (const p of this.getPlayers()) if (p.alive && !(this.respawnTimer>0)) this.advance(p, dt, speedForLength(p.cells.length) * TUNING.playerSpeedBonus);`);

    // 重生缓冲碰撞闸 + 头头虚拟碰撞点判定（老泡儿 2026-12-22 定稿）：
    // 不用逻辑格 cells[0] 判死（迎面时逻辑头已互换但视觉头还差一格，会提前判死短的一方）。
    // 正解：每个头挂一个虚拟碰撞点（默认半径 0.22 格，比视觉头小一圈），用和 drawCreature 同一套
    // trail+moveProgress 插值算视觉中心，两个碰撞点圆相交才算真撞；头图形叠了但点没相交就擦身并行。
    const collisionAnchor = /(    resolveHeadCollisions\(\) \{\r?\n        var _a, _b, _c, _d;\r?\n)/;
    if (!collisionAnchor.test(js)) die('重生缓冲：碰撞函数锚点未找到');
    js = js.replace(collisionAnchor, (m0, a) => a + `        if (!this.getLocalPlayer().alive) return; // 重生预告期玩家不在场，不参与碰撞
        // 头头虚拟碰撞点：视觉插值中心 + 半径（格），可用 c.hitRadius 覆盖。
        const HIT_R = 0.22;
        const vhead = (c) => {
            const t = Math.min(1, Math.max(0, c.moveProgress || 0));
            const cur = (c.trail && c.trail[0]) || c.cells[0];
            const prev = (c.trail && c.trail[1]) || cur;
            return { x: prev.x + (cur.x - prev.x) * t, y: prev.y + (cur.y - prev.y) * t,
                     r: (typeof c.hitRadius === 'number' ? c.hitRadius : HIT_R) };
        };
`);
    // 判定改为：两个虚拟碰撞点圆相交才算头头相撞（侧撞/迎面通用，逻辑格不再参与）
    const hitAnchor = /            const headTouch = playerHead\.x === enemyHead\.x && playerHead\.y === enemyHead\.y;\r?\n            const cross = e\.lastHead\r?\n                && this\.getLocalPlayer\(\)\.lastHead\.x === enemyHead\.x && this\.getLocalPlayer\(\)\.lastHead\.y === enemyHead\.y\r?\n                && e\.lastHead\.x === playerHead\.x && e\.lastHead\.y === playerHead\.y;\r?\n            if \(!headTouch && !cross\)\r?\n                continue;/;
    if (!hitAnchor.test(js)) die('迎面对撞判定：命中锚点未找到');
    js = js.replace(hitAnchor, `            // 虚拟碰撞点相交判定：视觉头中心距离 < 两点半径和才算真撞。
            // 头图形可能叠一起，但只要碰撞点没相交就并行前进；迎面还差一格时永远不会误判。
            const ph = vhead(this.getLocalPlayer()), eh = vhead(e);
            const dx = ph.x - eh.x, dy = ph.y - eh.y;
            const hit = (dx * dx + dy * dy) < ((ph.r + eh.r) * (ph.r + eh.r));
            if (!hit) continue;`);

    // 尾部虚拟碰撞点（老泡儿 2026-12-22：尾部也采用头头那套小碰撞点，杜绝子弹没打到就消失）。
    // 旧 bulletHitsTail 用 0.45/0.36/0.26 半径，比真尾巴宽近 3 倍 → 擦边飞过也判中。
    // 新法：沿尾锥中轴取 5 个虚拟碰撞点，半径按尾锥实际宽度递减；子弹本帧线段到点距离 < 半径才算打中。
    const tailHitBody = `/** 尾部虚拟碰撞点判定：沿尾锥中轴取 5 个小点，半径按尾锥实际宽度递减，
     *  子弹本帧位移线段到某点距离 < 该点半径才算打中。和头头碰撞点模型一致，擦边不再误判。 */
    static bulletHitsTail(x0, y0, x1, y1, c) {
        const axis = Game.tailAxis(c);
        if (!axis) return false;
        const n = c.cells.length;
        const baseHalf = 0.3 * (1 - (n - 1) / (n * 6)); // 尾根半宽（格），与 drawCreature 的 tailBase 同口径
        const pts = [
            [axis.rootX, axis.rootY, Math.max(0.12, baseHalf * 0.85)],
            [(axis.rootX * 3 + axis.tipX) / 4, (axis.rootY * 3 + axis.tipY) / 4, Math.max(0.10, baseHalf * 0.68)],
            [(axis.rootX + axis.tipX) / 2, (axis.rootY + axis.tipY) / 2, Math.max(0.09, baseHalf * 0.52)],
            [(axis.rootX + axis.tipX * 3) / 4, (axis.rootY + axis.tipY * 3) / 4, Math.max(0.07, baseHalf * 0.36)],
            [axis.tipX, axis.tipY, 0.07],
        ];
        for (const [px, py, r] of pts) {
            if (Game.segDist2(px, py, x0, y0, x1, y1) < r * r) return true;
        }
        return false;
    }`;
    const tailHitAnchor = /    static bulletHitsTail\(x0, y0, x1, y1, c\) \{[\s\S]*?\r?\n    \}\r?\n/;
    if (!tailHitAnchor.test(js)) die('尾部碰撞点：bulletHitsTail 锚点未找到');
    js = js.replace(tailHitAnchor, tailHitBody + '\r\n');

    // 4g-3. 连发节流：两颗子弹之间至少隔 0.1 秒（老泡儿 2026-12-22 最新拍板：「第二颗子弹发射延迟改成 0.1」）。
    //      历史：曾试 0.1（当时嫌重叠）→ 0.5（太钝）→ 0.3（定稿）→ 老泡儿当天又拍回 0.1，以本值为准。
    //      用 shootCooldown 倒计时，发一颗锁 0.1s；update 两个分支都递减，死亡/结算也不影响。
    const SHOOT_GAP = 0.1; // 【定稿常量·禁改】老泡儿 2026-12-22 拍板 0.1，任何时候都不要再变
    const shootOld = `    shoot() {\r\n        var _a, _b;\r\n        // 只限玩家在场子弹最多 2 颗，不限发射速度：按多快发多快。\r\n        const inField = this.bullets.filter((b) => b.owner === 'player').length;\r\n        if ((this.phase !== 'playing' && this.phase !== 'victory_delay') || inField >= 2)\r\n            return;`;
    const shootNew = `    shoot() {\r\n        var _a, _b;\r\n        // 连发节流：两颗子弹至少隔 0.1 秒（老泡儿 2026-12-22 定稿），杜绝点太快两颗叠一起看不出第二颗。\r\n        // 在场子弹上限：默认 2 颗；过关看广告领了「下一关连发 5 发」时 burstMax=5（老泡儿 2027-01-02），最多同时在场 5 颗。\r\n        const inField = this.bullets.filter((b) => b.owner === 'player').length;\r\n        if ((this.phase !== 'playing' && this.phase !== 'victory_delay') || inField >= (this.burstMax || 2) || (this.shootCooldown || 0) > 0)\r\n            return;\r\n        this.shootCooldown = ${SHOOT_GAP};\r\n        this.getLocalPlayer().shootFlash = 0.18; // 吐弹张嘴：0.18 秒回弹（绘制层读此值驱动嘴部）`;
    if (js.indexOf(shootOld) < 0) die('连发节流：shoot 锚点未找到');
    js = js.replace(shootOld, () => shootNew);
    // 冷却环分母跟着在场子弹上限走：默认 2；连发 5 发那关按 5 算（满 5 颗才画满环、按钮变暗）
    const loadOld = "        return Math.min(1, this.bullets.filter((b) => b.owner === 'player').length / 2);";
    const loadCount = js.split(loadOld).length - 1;
    if (loadCount !== 1) die('连发节流：playerBulletLoad 锚点应为 1，实为 ' + loadCount);
    js = js.replace(loadOld, () => "        return Math.min(1, this.bullets.filter((b) => b.owner === 'player').length / (this.burstMax || 2));");
    // update 两个分支递减：在每处 `this.elapsed += dt;` 后紧跟注入
    const updDecAnchor = /(this\.elapsed \+= dt;)/g;
    const updDecCount = (js.match(updDecAnchor) || []).length;
    if (updDecCount !== 2) die('连发节流：update 递减锚点应为 2，实为 ' + updDecCount);
    js = js.replace(updDecAnchor, (m0, a) => a + `\r\n        this.shootCooldown = Math.max(0, (this.shootCooldown || 0) - dt);\r\n        this.getLocalPlayer().shootFlash = Math.max(0, (this.getLocalPlayer().shootFlash || 0) - dt);`);

    // 4g-4. 吐弹嘴部：NPC 开火置 shootFlash + 递减（玩家已在 4g-3 置位/递减）
    // enemyShoot 里 push 之后置 e.shootFlash（在 onShoot 调用前插）
    const enemyFlashAnchor = /(            dir, owner: 'enemy',[^\r\n]*\r?\n        \}\);\r?\n        \(_b = \(_a = this\.events\)\.onShoot\))/;
    if (!enemyFlashAnchor.test(js)) die('吐弹嘴部：enemyShoot flash 锚点未找到');
    js = js.replace(enemyFlashAnchor, (m0, a) => a.replace(/\r?\n        \(_b/, '\r\n        e.shootFlash = 0.18; // 敌人吐弹张嘴\r\n        (_b'));
    // NPC 递减：updateEnemyFire 循环里每只敌蛇都减（在 e.fireTimer 递减后）
    const enemyDecAnchor = /(            e\.fireTimer = \(e\.fireTimer \|\| 0\) - dt;)/;
    if (!enemyDecAnchor.test(js)) die('吐弹嘴部：NPC 递减锚点未找到');
    js = js.replace(enemyDecAnchor, (m0, a) => a + `\r\n            e.shootFlash = Math.max(0, (e.shootFlash || 0) - dt);`);

    // (f) 绘制：倒计时期间在出生点闪龙头（插在 drawCreature(player) 之后、restore 之前）
    const drawAnchor = /(    drawCreature\(ctx, game\.player, time, \(_b = options\.debug\) !== null && _b !== void 0 \? _b : false\);)/;
    if (!drawAnchor.test(js)) die('重生缓冲：玩家绘制锚点未找到');
    js = js.replace(drawAnchor, (m0, a) => a + `
    // 重生预告：出生点闪龙头（朝向落地首步方向），2 秒后真复活
    if(game.respawnTimer>0 && game.respawnSpot){
        const sp=game.respawnSpot;
        const hx=(sp.x+0.5)*CELL, hy=HUD_TOP+(sp.y+0.5)*CELL;
        const dir=game.respawnDir||{x:1,y:0};
        const angle=Math.atan2(dir.y,dir.x)+Math.PI/2;
        const blink=0.35+0.65*Math.abs(Math.sin(time*9));
        ctx.save();
        ctx.translate(hx,hy);
        ctx.rotate(angle);
        ctx.shadowColor=game.player.color;
        ctx.shadowBlur=10;
        drawHeadShape(ctx, CELL*0.42, game.player.color, game.player.accent, blink, true, 0, false);
        ctx.restore();
        clearShadow(ctx);
    }`);

    // (g) app 事件绑定：有命死亡也播死亡音+轻震（撞的瞬间给反馈，原来只有最后一条命才响）
    //     老泡儿 2026-12-28 音效：撞 NPC 输由 crashLose 接管，byCrash=true 时跳过死亡音
    const appDeathAnchor = /(        onDeath: \(cause, byCrash\) => \{ if \(!byCrash\) sfx\.play\('death'\); shake = 14; setBanner\(cause\); \},)/;
    if (!appDeathAnchor.test(js)) die('重生缓冲：onDeath 绑定锚点未找到');
    js = js.replace(appDeathAnchor, (m0, a) => a + `
        onPlayerDeath: (byCrash) => { if (byCrash) return; sfx.play('death'); shake = 10; },`);
}

// 4h. UI 改版「深空水晶舱」（老泡儿 2026-12-22：别照搬换色，要真好看）。
//     全矢量图标（无 emoji，规避 JSCore 豆腐块）、玻璃拟态层次、呼吸光晕、确定性星光、墙块浮雕。
//     铁律：312×600 不动、按钮热区不动、五关 palette 不动、shadow 显式清、ES2020。
{
    // 4h-1. 注入主题工具 + 矢量图标（插在 drawHud 前）
    const uiKit = `/* ==== 视觉主题：深空水晶舱 ==== */
var UIK = {
    ink: '#eaf6ff', gold: '#ffd54d', gold2: '#f5a623',
    teal: '#31e2c8', teal2: '#0f8f7c', coral: '#ff5e7a', coral2: '#d63a5b',
    sky: '#5ec8ff', line: 'rgba(150,220,255,0.35)'
};
function uiGlass(ctx, x, y, w, h, r, alpha) {
    ctx.save();
    const a = alpha === undefined ? 0.72 : alpha;
    const g = ctx.createLinearGradient(x, y, x, y + h);
    g.addColorStop(0, 'rgba(42,86,138,' + a + ')');
    g.addColorStop(1, 'rgba(9,24,50,' + a + ')');
    ctx.fillStyle = g;
    roundedRect(ctx, x, y, w, h, r); ctx.fill();
    ctx.strokeStyle = 'rgba(150,220,255,0.30)'; ctx.lineWidth = 1;
    roundedRect(ctx, x + 0.5, y + 0.5, w - 1, h - 1, r); ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.10)';
    roundedRect(ctx, x + 4, y + 2, w - 8, 2, 1); ctx.fill();
    ctx.restore();
}
function uiGlow(ctx, str, x, y, size, color, glow, align, weight) {
    ctx.save();
    ctx.font = (weight || '700') + ' ' + size + 'px "Microsoft YaHei", "PingFang SC", sans-serif';
    ctx.textAlign = align || 'left'; ctx.textBaseline = 'middle';
    ctx.shadowColor = glow; ctx.shadowBlur = 10;
    ctx.fillStyle = color; ctx.fillText(str, x, y);
    clearShadow(ctx); ctx.restore();
}
function uiHeart(ctx, cx, cy, s, color) {
    ctx.save(); ctx.fillStyle = color;
    ctx.shadowColor = color; ctx.shadowBlur = 8;
    ctx.beginPath();
    ctx.moveTo(cx, cy + s * 0.78);
    ctx.bezierCurveTo(cx - s * 1.55, cy - s * 0.15, cx - s * 0.62, cy - s * 1.12, cx, cy - s * 0.34);
    ctx.bezierCurveTo(cx + s * 0.62, cy - s * 1.12, cx + s * 1.55, cy - s * 0.15, cx, cy + s * 0.78);
    ctx.closePath(); ctx.fill();
    clearShadow(ctx);
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    ctx.beginPath(); ctx.arc(cx - s * 0.38, cy - s * 0.34, s * 0.18, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
}
function uiCrown(ctx, cx, cy, s, color) {
    ctx.save(); ctx.fillStyle = color;
    ctx.shadowColor = color; ctx.shadowBlur = 8;
    ctx.beginPath();
    ctx.moveTo(cx - s, cy + s * 0.5);
    ctx.lineTo(cx - s * 1.05, cy - s * 0.45);
    ctx.lineTo(cx - s * 0.4, cy + s * 0.05);
    ctx.lineTo(cx, cy - s * 0.7);
    ctx.lineTo(cx + s * 0.4, cy + s * 0.05);
    ctx.lineTo(cx + s * 1.05, cy - s * 0.45);
    ctx.lineTo(cx + s, cy + s * 0.5);
    ctx.closePath(); ctx.fill();
    clearShadow(ctx);
    ctx.fillStyle = 'rgba(255,255,255,0.65)';
    ctx.fillRect(cx - s, cy + s * 0.28, s * 2, s * 0.16);
    ctx.restore();
}
function uiFlag(ctx, cx, cy, color) {
    ctx.save();
    ctx.strokeStyle = color; ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.moveTo(cx - 2, cy - 7); ctx.lineTo(cx - 2, cy + 7); ctx.stroke();
    ctx.fillStyle = color;
    ctx.beginPath(); ctx.moveTo(cx, cy - 7); ctx.lineTo(cx + 8, cy - 4);
    ctx.lineTo(cx, cy - 1); ctx.closePath(); ctx.fill();
    ctx.restore();
}
function uiArrow(ctx, cx, cy, dir, s, color) {
    ctx.save(); ctx.fillStyle = color;
    ctx.beginPath();
    if (dir === 0) { ctx.moveTo(cx, cy - s); ctx.lineTo(cx - s, cy + s); ctx.lineTo(cx + s, cy + s); }
    else if (dir === 1) { ctx.moveTo(cx, cy + s); ctx.lineTo(cx - s, cy - s); ctx.lineTo(cx + s, cy - s); }
    else if (dir === 2) { ctx.moveTo(cx - s, cy); ctx.lineTo(cx + s, cy - s); ctx.lineTo(cx + s, cy + s); }
    else { ctx.moveTo(cx + s, cy); ctx.lineTo(cx - s, cy - s); ctx.lineTo(cx - s, cy + s); }
    ctx.closePath(); ctx.fill(); ctx.restore();
}
function uiNote(ctx, cx, cy, color, muted) {
    ctx.save(); ctx.fillStyle = color; ctx.strokeStyle = color;
    ctx.beginPath(); ctx.ellipse(cx - 3, cy + 4, 3.4, 2.5, -0.35, 0, Math.PI * 2); ctx.fill();
    ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.moveTo(cx + 0.2, cy + 4); ctx.lineTo(cx + 0.2, cy - 6);
    ctx.quadraticCurveTo(cx + 3, cy - 5, cx + 5, cy - 7); ctx.stroke();
    if (muted) { ctx.strokeStyle = UIK.coral; ctx.lineWidth = 1.6;
        ctx.beginPath(); ctx.moveTo(cx - 7, cy + 8); ctx.lineTo(cx + 7, cy - 8); ctx.stroke(); }
    ctx.restore();
}
function uiGear(ctx, cx, cy, r, color) {
    // 老泡儿 2026-12-27：原来 8 根放射线像个太阳/星号，换成正经八齿齿轮：
    // 梯形齿（齿顶窄、齿根宽）+ 齿根圆弧连起来 + 中心孔挖空（反向绕圈 nonzero 填充），一眼就是齿轮。
    ctx.save();
    ctx.fillStyle = color;
    const teeth = 8;
    const rOut = r * 1.28;   // 齿顶圆
    const rRoot = r * 0.88;  // 齿根圆（齿槽底）
    const rHole = r * 0.34;  // 中心孔
    const step = Math.PI * 2 / teeth;
    const halfTip = step * 0.2;
    const halfRoot = step * 0.32;
    ctx.beginPath();
    for (let i = 0; i < teeth; i++) {
        const mid = i * step - Math.PI / 2; // 起始让一个齿正朝上
        const a1 = mid - halfRoot, a2 = mid - halfTip, a3 = mid + halfTip, a4 = mid + halfRoot;
        const x1 = cx + Math.cos(a1) * rRoot, y1 = cy + Math.sin(a1) * rRoot;
        const x2 = cx + Math.cos(a2) * rOut, y2 = cy + Math.sin(a2) * rOut;
        const x3 = cx + Math.cos(a3) * rOut, y3 = cy + Math.sin(a3) * rOut;
        const x4 = cx + Math.cos(a4) * rRoot, y4 = cy + Math.sin(a4) * rRoot;
        if (i === 0) ctx.moveTo(x1, y1); else ctx.lineTo(x1, y1);
        ctx.lineTo(x2, y2); // 齿根左 → 齿顶左
        ctx.lineTo(x3, y3); // 齿顶
        ctx.lineTo(x4, y4); // 齿顶右 → 齿根右
        ctx.arc(cx, cy, rRoot, a4, mid + step - halfRoot, false); // 齿根圆弧连到下一个齿
    }
    ctx.closePath();
    // 中心孔：反向绕一圈，nonzero 填充自然挖空（不依赖 evenodd / 不破坏底下的玻璃背景）
    ctx.moveTo(cx + rHole, cy);
    ctx.arc(cx, cy, rHole, 0, Math.PI * 2, true);
    ctx.fill();
    ctx.restore();
}
/** 心形路径（老泡儿 2026-12-27 首页点头像爱心）：纯贝塞尔心形，s ≈ 半宽。 */
function uiHeartPath(ctx, s) {
    ctx.beginPath();
    ctx.moveTo(0, s * 0.78);
    ctx.bezierCurveTo(-s * 1.02, s * 0.06, -s * 1.06, -s * 0.74, -s * 0.46, -s * 0.74);
    ctx.bezierCurveTo(-s * 0.16, -s * 0.74, 0, -s * 0.48, 0, -s * 0.34);
    ctx.bezierCurveTo(0, -s * 0.48, s * 0.16, -s * 0.74, s * 0.46, -s * 0.74);
    ctx.bezierCurveTo(s * 1.06, -s * 0.74, s * 1.02, s * 0.06, 0, s * 0.78);
    ctx.closePath();
}
function uiQuestion(ctx, cx, cy, r, color) {
    ctx.save(); ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineWidth = 1.8;
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();
    ctx.font = '800 ' + Math.round(r * 1.25) + 'px "Microsoft YaHei UI",sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('?', cx, cy + 0.5);
    ctx.restore();
}
function uiSpeaker(ctx, cx, cy, color, muted) {
    ctx.save(); ctx.fillStyle = color; ctx.strokeStyle = color;
    ctx.beginPath();
    ctx.moveTo(cx - 7, cy - 3.5); ctx.lineTo(cx - 3, cy - 3.5);
    ctx.lineTo(cx + 2, cy - 7.5); ctx.lineTo(cx + 2, cy + 7.5);
    ctx.lineTo(cx - 3, cy + 3.5); ctx.lineTo(cx - 7, cy + 3.5);
    ctx.closePath(); ctx.fill();
    if (muted) {
        ctx.lineWidth = 1.6;
        ctx.beginPath(); ctx.moveTo(cx + 4.5, cy - 4); ctx.lineTo(cx + 9.5, cy + 4); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(cx + 9.5, cy - 4); ctx.lineTo(cx + 4.5, cy + 4); ctx.stroke();
    } else {
        ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.arc(cx + 2, cy, 5.2, -0.85, 0.85); ctx.stroke();
        ctx.beginPath(); ctx.arc(cx + 2, cy, 8, -0.75, 0.75); ctx.stroke();
    }
    ctx.restore();
}
function uiTransport(ctx, cx, cy, kind, color) {
    ctx.save(); ctx.fillStyle = color;
    if (kind === 'pause') {
        roundedRect(ctx, cx - 6, cy - 7, 4, 14, 1.5); ctx.fill();
        roundedRect(ctx, cx + 2, cy - 7, 4, 14, 1.5); ctx.fill();
    } else if (kind === 'resume') {
        ctx.beginPath(); ctx.moveTo(cx - 8, cy - 7); ctx.lineTo(cx - 1, cy); ctx.lineTo(cx - 8, cy + 7); ctx.closePath(); ctx.fill();
        ctx.beginPath(); ctx.moveTo(cx + 1, cy - 7); ctx.lineTo(cx + 8, cy); ctx.lineTo(cx + 1, cy + 7); ctx.closePath(); ctx.fill();
    } else {
        ctx.beginPath(); ctx.moveTo(cx - 4, cy - 7); ctx.lineTo(cx + 8, cy); ctx.lineTo(cx - 4, cy + 7); ctx.closePath(); ctx.fill();
    }
    ctx.restore();
}
// 结算用过关/阵亡矢量徽记（无 emoji）
function uiTrophy(ctx, cx, cy, s, color) {
    ctx.save(); ctx.fillStyle = color;
    ctx.shadowColor = color; ctx.shadowBlur = 10;
    ctx.beginPath();
    ctx.moveTo(cx - s * 0.55, cy - s * 0.8); ctx.lineTo(cx + s * 0.55, cy - s * 0.8);
    ctx.lineTo(cx + s * 0.45, cy - s * 0.1);
    ctx.quadraticCurveTo(cx + s * 0.7, cy + s * 0.35, cx, cy + s * 0.5);
    ctx.quadraticCurveTo(cx - s * 0.7, cy + s * 0.35, cx - s * 0.45, cy - s * 0.1);
    ctx.closePath(); ctx.fill();
    clearShadow(ctx);
    // 两侧把手
    ctx.strokeStyle = color; ctx.lineWidth = Math.max(1.6, s * 0.18);
    ctx.beginPath(); ctx.arc(cx - s * 0.62, cy - s * 0.5, s * 0.28, Math.PI * 0.5, Math.PI * 1.5); ctx.stroke();
    ctx.beginPath(); ctx.arc(cx + s * 0.62, cy - s * 0.5, s * 0.28, Math.PI * 0.5, Math.PI * 1.5); ctx.stroke();
    // 底座
    ctx.fillRect(cx - s * 0.18, cy + s * 0.5, s * 0.36, s * 0.22);
    ctx.fillRect(cx - s * 0.42, cy + s * 0.72, s * 0.84, s * 0.16);
    ctx.restore();
}
// 订阅消息入口用的小铃铛（老泡儿 2026-12-28，纯矢量无 emoji）
function uiBell(ctx, cx, cy, r, color) {
    ctx.save(); ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(cx - r * 1.15, cy + r * 0.62);
    ctx.quadraticCurveTo(cx - r * 0.72, cy + r * 0.3, cx - r * 0.72, cy - r * 0.05);
    ctx.quadraticCurveTo(cx - r * 0.72, cy - r * 1.05, cx, cy - r * 1.05);
    ctx.quadraticCurveTo(cx + r * 0.72, cy - r * 1.05, cx + r * 0.72, cy - r * 0.05);
    ctx.quadraticCurveTo(cx + r * 0.72, cy + r * 0.3, cx + r * 1.15, cy + r * 0.62);
    ctx.closePath(); ctx.fill();
    ctx.beginPath(); ctx.arc(cx, cy + r * 0.95, r * 0.34, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
}
function uiSkull(ctx, cx, cy, s, color) {
    ctx.save(); ctx.fillStyle = color;
    ctx.shadowColor = color; ctx.shadowBlur = 9;
    ctx.beginPath(); ctx.arc(cx, cy - s * 0.12, s * 0.68, Math.PI, Math.PI * 2); ctx.fill();
    ctx.fillRect(cx - s * 0.5, cy - s * 0.12, s, s * 0.45);
    clearShadow(ctx);
    // 眼窝 + 牙缝
    ctx.fillStyle = '#08131c';
    ctx.beginPath(); ctx.arc(cx - s * 0.27, cy - s * 0.12, s * 0.2, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(cx + s * 0.27, cy - s * 0.12, s * 0.2, 0, Math.PI * 2); ctx.fill();
    ctx.fillRect(cx - s * 0.04, cy + s * 0.12, s * 0.08, s * 0.18);
    ctx.fillRect(cx - s * 0.3, cy + s * 0.33, s * 0.1, s * 0.1);
    ctx.fillRect(cx - s * 0.05, cy + s * 0.33, s * 0.1, s * 0.1);
    ctx.fillRect(cx + s * 0.2, cy + s * 0.33, s * 0.1, s * 0.1);
    ctx.restore();
}
/** PC 端热键名外显开关（老泡儿 2026-12-28）：微信 PC 端（windows/mac）或桌面浏览器才标键帽，手机端不显示。 */
const SHOW_KEY_HINTS = (() => {
    try {
        const wx = globalThis.wx;
        if (wx && (typeof wx.getDeviceInfo === 'function' || typeof wx.getSystemInfoSync === 'function')) {
            const info = typeof wx.getDeviceInfo === 'function' ? wx.getDeviceInfo() : wx.getSystemInfoSync();
            const p = String((info && info.platform) || '').toLowerCase();
            return p === 'windows' || p === 'mac';
        }
        if (typeof navigator !== 'undefined')
            return !/Mobi|Android|iPhone|iPad|iPod/i.test(String(navigator.userAgent || ''));
    } catch (e) {}
    return false;
})();
/** 画一个小键帽热键徽记（label 如 'P' / '空格' / 'WASD'），中心 (cx, cy)；非 PC 端直接跳过。 */
function drawKeyHint(ctx, label, cx, cy) {
    if (!SHOW_KEY_HINTS || !label) return;
    ctx.save();
    ctx.font = '700 7px "Microsoft YaHei", "PingFang SC", sans-serif';
    const tw = (ctx.measureText && ctx.measureText(label).width) || 0;
    const w = Math.max(12, Math.ceil(tw) + 8), h = 11;
    const x = Math.round(cx - w / 2), y = Math.round(cy - h / 2);
    ctx.fillStyle = 'rgba(4,14,30,0.92)';
    roundedRect(ctx, x, y, w, h, 3.5); ctx.fill();
    ctx.strokeStyle = 'rgba(160,225,255,0.85)'; ctx.lineWidth = 1;
    roundedRect(ctx, x + 0.5, y + 0.5, w - 1, h - 1, 3); ctx.stroke();
    ctx.fillStyle = '#dff4ff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(label, cx, cy + 0.5);
    ctx.restore();
}
`;
    // 4h-1b. 顶栏按钮重排（老泡儿 2026-12-22：分数放最左加宽，曾得过 20000 五位数）
    //         命中判定 nearLangButton/nearMusicButton/nearPauseButton 直接读常量，改常量即热区同步移动。
    //         下行：得分卡最左 x8..104(宽96) → ▶开始 → 音符 → EN → 命头贴最右 x248..306（真机已确认躲开系统控件）。
    const langOld = 'const LANG_BUTTON = { x: 176, y: HUD_TOP + MAP_ROWS * CELL + 104, w: 40, h: 26 };';
    const musicOld = 'const MUSIC_BUTTON = { x: 136, y: HUD_TOP + MAP_ROWS * CELL + 104, w: 34, h: 26 };';
    const pauseOld = 'const PAUSE_BUTTON = {\n    x: 176, // 从 190 左移：开火热区（圆心256半径32）左缘 224，本按钮热区（半径30）右缘 206，留 18px 缝，点开火绝不误触\n    y: HUD_TOP + MAP_ROWS * CELL + 64,\n    r: 22,\n};';
    // 顶栏下行统一 26px 高卡槽、6px 等距，尺寸一致不大小不一（老泡儿：控件大小/间距捯饬齐整）
    const langNew = 'const LANG_BUTTON = { x: 195, y: 46, w: 26, h: 26 }; // 首页设置项，局内不绘制（保留常量兼容构建锚点）';
    const musicNew = 'const MUSIC_BUTTON = { x: 163, y: 46, w: 26, h: 26 }; // 首页设置项，局内不绘制';
    const sfxNew = 'const SFX_BUTTON = { x: 131, y: 46, w: 26, h: 26 }; // 首页设置项，局内不绘制';
    const helpNew = 'const HELP_BUTTON = { x: 227, y: 46, w: 26, h: 26 }; // 首页设置项，局内不绘制';
    const helpCloseNew = 'const HELP_CLOSE = { x: 98, y: 441, w: 108, h: 30 }; // 帮助页关闭按钮：帮助提示卡下方左键（中心坐标）';
    const helpNextNew = 'const HELP_NEXT = { x: 214, y: 441, w: 108, h: 30 }; // 帮助页「下一个」按钮：与关闭并排（中心坐标）';
    const helpCountNew = 'const HELP_COUNT = 6; // 点击操作 → 摇杆移动 → 吃果 → 开火 → 撞红龙 → 撞黄龙（删掉冗余的撞绿龙空档页）';
    const homeBtnNew = '';
    const pauseNewConst = 'const PAUSE_BUTTON = {\n    x: 133, // 顶栏下行：得分卡右缘 112 → 8px 缝，与敌龙计数卡等高等距\n    y: 46,\n    r: 13,\n};';
    if (js.indexOf(langOld) < 0 || js.indexOf(musicOld) < 0) die('UI 改版：语言/音乐按钮常量锚点未找到');
    js = js.replace(langOld, langNew).replace(musicOld, musicNew);
    // 帮助页 nearHelpButton 调用的 HELP_BUTTON 常量必须随产物注入，否则 ReferenceError（体检 P1-4）
    const langConstLine = 'const LANG_BUTTON = { x: 195, y: 46, w: 26, h: 26 }; // 首页设置项，局内不绘制（保留常量兼容构建锚点）';
    if (!js.includes(langConstLine)) die('帮助页：LANG_BUTTON 常量锚点未找到，无法注入 HELP_BUTTON 定义');
    js = js.replace(langConstLine, langConstLine + '\r\n' + helpNew);
    js = js.replace(musicNew, musicNew); // 设置项常量只保留语义锚点，实际热区在 4c8b 统一声明
    // PAUSE_BUTTON 常量行尾可能是 CRLF，用正则替换
    const pauseConstRe = /const PAUSE_BUTTON = \{[\s\S]*?\n\};/;
    if (!pauseConstRe.test(js)) die('UI 改版：PAUSE_BUTTON 常量锚点未找到');
    js = js.replace(pauseConstRe, pauseNewConst);
    // 英文关卡文案去掉 "Level "，中英文都只显示 1-1（老泡儿 2026-12-22：关卡显示不用文字提示）
    js = js.replace("level: 'Level {0}-{1}'", "level: '{0}-{1}'");

    const kitAnchor = /(function drawHud\(ctx, app\) \{)/;
    if (!kitAnchor.test(js)) die('UI 改版：drawHud 锚点未找到');
    // 主界面：独立全屏标题页（不再拿暂停卡叠在迷宫上，老泡儿 2026-12-23）
    // 首页徽章：老泡儿提供的线稿上色版（珊瑚粉龙身 + 金角 + 深藏青描边），
    // 以 base64 内嵌 PNG 直出，零外链、真机加载无跨域/无异步竞态。
    
    const homeUi = `function drawDragonEmblem(ctx, cx, cy, scale) {
    const time = Date.now() / 1000;
    // 呼吸节律：3.1 秒一吸一呼，微幅缩放 + 上下起伏，像活物在洞口喘气
    const breath = Math.sin(time * 2.03);
    const breatheScale = 1 + 0.022 * breath;
    const floatY = -1.1 * breath;
    // 微歪头：约 ±1.8°，慢周期，不晃眼
    const tilt = 0.031 * Math.sin(time * 0.87 + 0.6);
    // 眨眼：每 4.6 秒一次，闭合 0.17 秒（快速合上再睁开）
    const blinkPhase = (time + 1.2) % 4.6;
    const blink = blinkPhase < 0.17
        ? Math.sin(blinkPhase / 0.17 * Math.PI)
        : 0;
    ctx.save(); ctx.translate(cx, cy); ctx.scale(scale, scale);
    // 洞口：深空径向渐变 + 内缘暗影，营造圆洞纵深
    ctx.shadowColor = 'rgba(49,226,200,0.55)'; ctx.shadowBlur = 24;
    const g = ctx.createRadialGradient(0, 0, 6, 0, 0, 46);
    g.addColorStop(0, '#1c4a80'); g.addColorStop(0.68, '#0a2244'); g.addColorStop(1, '#041029');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, 46, 0, Math.PI * 2); ctx.fill();
    clearShadow(ctx);
    // 洞壁内阴影
    const inner = ctx.createRadialGradient(0, -4, 26, 0, 0, 46);
    inner.addColorStop(0, 'rgba(0,0,0,0)'); inner.addColorStop(1, 'rgba(1,8,22,0.55)');
    ctx.fillStyle = inner; ctx.beginPath(); ctx.arc(0, 0, 46, 0, Math.PI * 2); ctx.fill();
    // 后环（完整外圈，龙头探出后会盖住上半段，形成穿插）
    ctx.strokeStyle = 'rgba(94,200,255,0.8)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(0, 0, 46, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = 'rgba(49,226,200,0.42)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(0, 0, 39, 0, Math.PI * 2); ctx.stroke();

    const img = getHomeDragonImage();
    if (img && img.width > 0) {
        // 上色龙头：比圆洞略大（102x93.5 vs 直径 92），角尖探出圆顶、脸在洞内
        ctx.save();
        ctx.translate(0, floatY);
        ctx.rotate(tilt);
        ctx.scale(breatheScale, breatheScale);
        const DW = 102, DH = 93.5, dx = -51, dy = -55;
        ctx.drawImage(img, dx, dy, DW, DH);
        // 微表情：眨眼时粉色眼皮合上 + 一条弯弯的闭眼线，像眯眼笑
        if (blink > 0.02) {
            const sx = DW / 96, sy = DH / 88;
            // 眼睛在 96x88 原图上的中心：(25.5,54) 与 (55,54)，半径约 9
            const eyes = [[25.5, 54], [55, 54]];
            for (const [ex, ey] of eyes) {
                const x = dx + ex * sx, y = dy + ey * sy;
                const rx = 9.5 * sx, ry = 9.5 * sy;
                // 眼皮从上方压下，盖住眼白与黑瞳
                ctx.save();
                ctx.beginPath(); ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2); ctx.clip();
                const lidTop = y - ry - 1;
                const lidH = (ry * 2 + 2) * blink;
                const lid = ctx.createLinearGradient(0, lidTop, 0, lidTop + lidH);
                lid.addColorStop(0, '#f6b2b6'); lid.addColorStop(1, '#e9969b');
                ctx.fillStyle = lid;
                ctx.fillRect(x - rx - 1, lidTop, rx * 2 + 2, lidH);
                ctx.restore();
                // 闭眼时的弯弧眼缝
                if (blink > 0.5) {
                    ctx.strokeStyle = 'rgba(24,38,62,' + (blink * 0.85).toFixed(2) + ')';
                    ctx.lineWidth = 1.3;
                    ctx.beginPath();
                    ctx.moveTo(x - rx * 0.72, y + ry * 0.15);
                    ctx.quadraticCurveTo(x, y + ry * 0.52, x + rx * 0.72, y + ry * 0.15);
                    ctx.stroke();
                }
            }
        }
        ctx.restore();
    } else {
        // 图片未就绪时的矢量兜底（首帧或真机 createImage 暂不可用）
        ctx.save();
        ctx.translate(0, floatY); ctx.rotate(tilt); ctx.scale(breatheScale, breatheScale);
        ctx.fillStyle = UIK.coral;
        ctx.beginPath();
        ctx.moveTo(-18, -12); ctx.lineTo(6, -16); ctx.lineTo(20, -6); ctx.lineTo(28, 2);
        ctx.lineTo(16, 8); ctx.lineTo(20, 14); ctx.lineTo(2, 16); ctx.lineTo(-18, 10);
        ctx.closePath(); ctx.fill();
        ctx.strokeStyle = 'rgba(255,198,209,0.85)'; ctx.lineWidth = 1.2; ctx.stroke();
        ctx.fillStyle = UIK.gold;
        ctx.beginPath(); ctx.moveTo(-6, -14); ctx.lineTo(-14, -25); ctx.lineTo(2, -16); ctx.closePath(); ctx.fill();
        ctx.beginPath(); ctx.moveTo(4, -15); ctx.lineTo(0, -26); ctx.lineTo(12, -13); ctx.closePath(); ctx.fill();
        ctx.fillStyle = '#eaf6ff'; ctx.beginPath(); ctx.arc(11, -3, 3, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#08182f'; ctx.beginPath(); ctx.arc(12, -3, 1.4, 0, Math.PI * 2); ctx.fill();
        ctx.restore();
    }
    // 洞口前缘：下半弧压在龙下巴上，形成「从圆洞里探出头」的前后遮挡
    ctx.shadowColor = 'rgba(49,226,200,0.35)'; ctx.shadowBlur = 10;
    ctx.strokeStyle = 'rgba(94,200,255,0.9)'; ctx.lineWidth = 2.4;
    ctx.beginPath(); ctx.arc(0, 0, 46, 0.16 * Math.PI, 0.84 * Math.PI); ctx.stroke();
    clearShadow(ctx);
    ctx.restore();
}
/** 首页点头像爱心（老泡儿 2026-12-27）：淡淡的粉心从点击处上漂、先弹后缓、渐渐消失。
 *  数据挂在 app.homeHearts（{x,y,born,dur,size,sway,rot}），按时间戳算进度，不用另开定时器。 */
function drawHomeHearts(ctx, app) {
    const hs = app && app.homeHearts;
    if (!hs || !hs.length) return;
    const now = Date.now();
    for (let i = hs.length - 1; i >= 0; i--) {
        const h = hs[i];
        const p = (now - h.born) / h.dur; // 0→1 生命周期
        if (p >= 1) { hs.splice(i, 1); continue; }
        const ease = 1 - Math.pow(1 - p, 2);           // 先快后缓地往上飘
        const y = h.y - 88 * ease;
        const x = h.x + Math.sin(p * Math.PI * 1.2) * 10 * h.sway;
        // 弹出缩放：前 15% 从 0.6 放大到 1.12，再回落定到 1.0
        const k = p < 0.15 ? 0.6 + (p / 0.15) * 0.52 : 1.12 - 0.12 * Math.min(1, (p - 0.15) / 0.25);
        // 淡入 8%，保持，后半程渐隐
        const fade = p < 0.08 ? p / 0.08 : p > 0.45 ? Math.max(0, 1 - (p - 0.45) / 0.55) : 1;
        const a = fade * 0.62; // 「淡淡的」：最高 62% 不透明度
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(h.rot * (0.6 + p));
        ctx.scale(k, k);
        ctx.globalAlpha = a;
        ctx.shadowColor = 'rgba(255,120,165,0.85)';
        ctx.shadowBlur = 16;
        ctx.fillStyle = '#ff9dbb';
        uiHeartPath(ctx, h.size);
        ctx.fill();
        clearShadow(ctx);
        // 左上高光一点，心形更立体
        ctx.globalAlpha = a * 0.85;
        ctx.fillStyle = 'rgba(255,238,244,0.92)';
        ctx.beginPath();
        ctx.ellipse(-h.size * 0.42, -h.size * 0.38, h.size * 0.22, h.size * 0.14, -0.6, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
    }
}
function drawHome(ctx, app) {
    const W = VIEW_W, H = VIEW_H, cx = W / 2;
    const time = Date.now() / 1000;
    // 全屏深空渐变，不露局内 HUD / 迷宫 / 摇杆
    const bg = ctx.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, '#041024'); bg.addColorStop(0.45, '#091d3c'); bg.addColorStop(1, '#040d1e');
    ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
    // 确定性星尘 + 柔光氛围
    for (let i = 0; i < 38; i++) {
        const sx = (i * 79 + 13) % W;
        const sy = (i * 127 + 29) % H;
        const tw = 0.25 + 0.75 * Math.abs(Math.sin(time * 1.2 + i * 1.7));
        ctx.fillStyle = 'rgba(160,220,255,' + (tw * 0.36).toFixed(3) + ')';
        ctx.fillRect(sx, sy, 2, 2);
    }
    const aura = ctx.createRadialGradient(cx, 148, 12, cx, 148, 150);
    aura.addColorStop(0, 'rgba(49,226,200,0.22)'); aura.addColorStop(1, 'rgba(49,226,200,0)');
    ctx.fillStyle = aura; ctx.fillRect(0, 0, W, 320);
    // 顶部：腾讯小游戏胶囊留白（y<58 不摆任何可点元素）
    uiGlow(ctx, 'MAZE HUNTER', cx, 86, 10, 'rgba(158,220,255,0.75)', 'rgba(94,200,255,0.35)', 'center', '800');
    drawDragonEmblem(ctx, cx, 154, 1.12);
    drawHomeHearts(ctx, app); // 首页点头像的爱心上漂（老泡儿 2026-12-27）
    // 标题：大号发光主标题 + 副标题
    const title = t('startTitle');
    uiGlow(ctx, title, cx, 236, title.length > 6 ? 30 : 36, '#9dffe4', 'rgba(49,226,200,0.65)', 'center', '800');
    ctx.save(); ctx.strokeStyle = 'rgba(49,226,200,0.55)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(cx - 62, 260); ctx.lineTo(cx + 62, 260); ctx.stroke(); ctx.restore();
    text(ctx, 'MAZE HUNTER · V1.1', cx, 280, 11, 'rgba(150,200,230,0.72)', 'center', '700');
    // 主按钮：开始游戏（保持尺寸）
    const startY = 332;
    uiGlass(ctx, cx - 106, startY, 212, 50, 16, 0.82);
    ctx.save(); ctx.strokeStyle = 'rgba(49,226,200,0.9)'; ctx.lineWidth = 1.8;
    ctx.shadowColor = 'rgba(49,226,200,0.45)'; ctx.shadowBlur = 14;
    roundedRect(ctx, cx - 105.5, startY + 0.5, 211, 49, 16); ctx.stroke(); ctx.restore();
    uiTransport(ctx, cx - 62, startY + 25, 'play', UIK.teal);
    // 有未打完的局（回首页但没重置）→ 继续游戏；刚开箱/重玩过/已阵亡 → 开始
    // 阵亡回首页不再算「进行中」：再点开始会作废死局、从 1-1 开新局（老泡儿 2026-12-28 复核）
    const canResume = !!(app && app.runActive && !(app.game && app.game.phase === 'dead'));
    text(ctx, canResume ? t('resume') : t('start'), cx + 10, startY + 25, 19, '#eafffa', 'center', '800');
    // 单机/联网模式选择（netEnabled 才显示；关闭则纯单机，不出任何联机入口）
    if (typeof NET_ENABLED !== 'undefined' && NET_ENABLED) {
        const modeY = startY + 60;
        // 联网模式把连接状态挂到模式名后面：连接中/已连接/重连中一眼可见
        const modeName = app.netMode === 'net'
            ? t('netModeNet') + (app.netState === 'open' ? '·' + t('netOn')
                : app.netState === 'connecting' ? '·' + t('netConnecting')
                : app.netState === 'reconnecting' ? '·' + t('netReconnecting')
                : '')
            : t('netModeSingle');
        text(ctx, t('switchMode') + '：' + modeName + '（点击切换）', cx, modeY, 13, '#9fc3d1', 'center');
    }
    // 我的最高分：卡片即战绩入口（点它进战绩）
    const rec = app.records || loadRecords();
    const bestY = 410;
    uiGlass(ctx, cx - 106, bestY, 212, 54, 14, 0.64);
    ctx.save(); ctx.strokeStyle = 'rgba(255,213,77,0.45)'; ctx.lineWidth = 1;
    roundedRect(ctx, cx - 105.5, bestY + 0.5, 211, 53, 14); ctx.stroke(); ctx.restore();
    text(ctx, '★ ' + t('myBest') + '  ' + ((app && app.hud && app.hud.best) || 0), cx, bestY + 20, 16, '#ffe27a', 'center', '800');
    text(ctx, t('totalGames') + ' ' + rec.totalGames + '   ·   ' + t('clearCount') + ' ' + rec.clearCount, cx, bestY + 41, 10, '#9fc3d1', 'center');
    // 新版本提醒（订阅消息，老泡儿 2026-12-28）：点一次申请一次性订阅「版本更新提醒」；非微信/不支持时不画
    if (typeof globalThis.__mazeSubscribeAvailable === 'function' && globalThis.__mazeSubscribeAvailable()) {
        const subOn = typeof globalThis.__mazeSubscribeAccepted === 'function' && globalThis.__mazeSubscribeAccepted();
        uiGlass(ctx, cx - 62, 482, 124, 32, 10, subOn ? 0.62 : 0.45);
        ctx.save(); ctx.strokeStyle = subOn ? 'rgba(49,226,200,0.75)' : 'rgba(120,160,190,0.35)'; ctx.lineWidth = 1;
        roundedRect(ctx, cx - 61.5, 482.5, 123, 31, 10); ctx.stroke(); ctx.restore();
        uiBell(ctx, cx - 40, 498, 6, subOn ? 'rgba(157,255,228,0.95)' : 'rgba(255,213,77,0.9)');
        text(ctx, t(subOn ? 'subscribedEntry' : 'subscribeEntry'), cx + 10, 498, 13, subOn ? '#9dffe4' : 'rgba(197,234,255,0.88)', 'center', '700');
    }
    // 帮助入口：小问号图标（左上角最高处）
    uiGlass(ctx, 12, 10, 32, 32, 10, 0.45);
    uiQuestion(ctx, 28, 26, 9, 'rgba(197,234,255,0.78)');
    // 设置入口：小齿轮图标（底部居中）
    uiGlass(ctx, cx - 16, 532, 32, 32, 10, 0.45);
    uiGear(ctx, cx, 548, 8, 'rgba(197,234,255,0.78)');
    // 好友榜入口（右下，老泡儿 2026-12-28）：奖杯 + 文字；左下同一高度留给原生游戏圈按钮
    uiGlass(ctx, 204, 532, 96, 32, 10, 0.45);
    uiTrophy(ctx, 224, 548, 7, 'rgba(255,213,77,0.88)');
    text(ctx, t('friendsEntry'), 240, 548, 13, 'rgba(197,234,255,0.88)', 'left', '700');
    // 底部版本落款 + 右下隐私保护指引入口（小字，不抢眼）
    uiGlow(ctx, 'YouPick', cx, 586, 13, '#8fc8e8', 'rgba(94,200,255,0.2)', 'center', '700');
    text(ctx, t('privacyLink'), 300, 586, 9, 'rgba(150,200,230,0.66)', 'right', '600');
}
`;
    js = js.replace(kitAnchor, (m0, a) => homeUi + uiKit + a);
    js = js.replace('function drawHome(ctx, app) {',
        'let homeDragonImg = null;\n' +
        'function getHomeDragonImage() {\n' +
        '    if (homeDragonImg !== null) return homeDragonImg;\n' +
        '    if (typeof wx === \'undefined\' || !wx.createImage) { homeDragonImg = false; return false; }\n' +
        '    try {\n' +
        '        const img = wx.createImage();\n' +
        '        img.onerror = () => { homeDragonImg = false; };\n' +
        '        img.src = \'assets/home-dragon.png\';\n' +
        '        homeDragonImg = img; return img;\n' +
        '    } catch (e) { homeDragonImg = false; return false; }\n' +
        '}\n' +
        'function drawHome(ctx, app) {');

    // 主界面热区（与 drawHome 一一对应）
    const homeHot = `const HOME_START = { x: 156, y: 357, w: 212, h: 50 };
const HOME_BEST = { x: 156, y: 437, w: 212, h: 54 };
const HOME_HELP = { x: 28, y: 26, w: 32, h: 32 };
const HOME_SETTINGS = { x: 156, y: 548, w: 32, h: 32 };
const HOME_FRIENDS = { x: 252, y: 548, w: 96, h: 32 };
const HOME_SUBSCRIBE = { x: 156, y: 498, w: 128, h: 32 };
const HOME_PRIVACY = { x: 272, y: 586, w: 70, h: 20 };
const HOME_AVATAR = { x: 156, y: 154, r: 56 }; // 首页龙头头像（drawDragonEmblem 圆心 156,154，半径 46*1.12≈52）：点头像弹爱心
const nearHome = (b, x, y) => Math.abs(x - b.x) <= b.w / 2 + 4 && Math.abs(y - b.y) <= b.h / 2 + 4;
`;
    js = js.replace('function drawHud(ctx, app) {', homeHot + 'function drawHud(ctx, app) {');
    // 4h-2. 顶栏重排（老泡儿 2026-12-22）：上行关卡号(左)+居中标题；下行 [开始暂停][音乐][语言][得分(居中)][命][头(最右)]
    //       关卡中英文都只显示 1-1，无 "Level" 文字；命头贴右止步 x224 避胶囊。
    const hudNew = `function drawHud(ctx, app) {
    const { game, hud } = app;
    const g = ctx.createLinearGradient(0, 0, VIEW_W, HUD_TOP);
    g.addColorStop(0, '#0b1c3c'); g.addColorStop(0.55, '#0d2a4a'); g.addColorStop(1, '#08182f');
    ctx.fillStyle = g; ctx.fillRect(0, 0, VIEW_W, HUD_TOP);
    // 顶部斜向光束
    ctx.save(); ctx.globalAlpha = 0.10; ctx.fillStyle = UIK.sky;
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(120, 0); ctx.lineTo(40, HUD_TOP); ctx.lineTo(0, HUD_TOP); ctx.closePath(); ctx.fill();
    ctx.restore();
    // 霓虹下沿（双层：外柔光 + 内亮线）
    ctx.fillStyle = 'rgba(49,226,200,0.18)'; ctx.fillRect(0, HUD_TOP - 4, VIEW_W, 4);
    ctx.fillStyle = 'rgba(94,200,255,0.85)'; ctx.fillRect(0, HUD_TOP - 2, VIEW_W, 2);
    // 上行左：关卡徽章（老泡儿 2026-12-22：关卡号只显示 1-1，无 "Level" 文字）
    uiGlass(ctx, 8, 5, 52, 20, 9, 0.6);
    ctx.save(); ctx.strokeStyle = 'rgba(255,213,77,0.65)'; ctx.lineWidth = 1;
    roundedRect(ctx, 8.5, 5.5, 51, 19, 9); ctx.stroke(); ctx.restore();
    uiFlag(ctx, 17, 15, UIK.gold);
    uiGlow(ctx, t('level', app.round, app.level), 27, 15, 12, UIK.gold, 'rgba(255,213,77,0.45)', 'left', '800');
    // 上行正中：标题（中文“蛟龙大战”/英文“Dragon Duel”，字号按英文自动收一档防溢出）
    const st = t('shortTitle');
    uiGlow(ctx, st, 156, 15, st.length > 6 ? 16 : 19, '#eaf6ff', 'rgba(94,200,255,0.55)', 'center', '800');
    ctx.save(); ctx.strokeStyle = 'rgba(49,226,200,0.55)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(122, 27); ctx.lineTo(190, 27); ctx.stroke(); ctx.restore();
    // 下行 y33..59：一排全 26px 高、全 8px 圆角的等距卡槽，间距统一 6px
    // [得分 8..112][▶ 120..146][敌龙 152..240][命 246..272][头 278..304]
    // 设置项（音乐/音效/语言/帮助）与返回首页键均只在首页，局内不留重复入口。
    const helpDim = !!app.helpOpen || !!app.helpDim;
    const cardY = 33, cardH = 26, cardR = 8, gap = 6;
    const drawRow = () => {
    const pb = PAUSE_BUTTON;
    const over = game.phase !== 'playing' && game.phase !== 'victory_delay';
    const playState = over || !app.started || app.paused;
    // 得分主卡：x8..104（宽96），五位数自适应字号不溢出
    uiGlass(ctx, 8, cardY, 104, cardH, cardR, 0.66);
    ctx.save(); ctx.font = '600 7px "Microsoft YaHei", "PingFang SC", sans-serif';
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#ffdca0';
    ctx.fillText('SCORE / ' + t('score'), 15, cardY + 6); ctx.restore();
    const scoreStr = String(hud.score);
    uiGlow(ctx, scoreStr, 15, cardY + 18, scoreStr.length >= 5 ? 13 : scoreStr.length >= 4 ? 15 : 17, UIK.gold, 'rgba(255,213,77,0.55)', 'left', '800');
    // 开始/暂停
    uiGlass(ctx, pb.x - pb.r, pb.y - pb.r, pb.r * 2, pb.r * 2, cardR, playState ? 0.9 : 0.72);
    ctx.save(); ctx.strokeStyle = playState ? 'rgba(49,226,200,0.85)' : 'rgba(120,200,255,0.4)';
    ctx.lineWidth = 1.2; roundedRect(ctx, pb.x - pb.r + 0.5, pb.y - pb.r + 0.5, pb.r * 2 - 1, pb.r * 2 - 1, cardR); ctx.stroke(); ctx.restore();
    uiTransport(ctx, pb.x, pb.y, playState ? 'play' : 'pause', playState ? '#a3fff0' : '#bfe3ff');
    drawKeyHint(ctx, 'P', pb.x + pb.r - 2, pb.y + pb.r - 2); // PC 热键名：顶栏开始/暂停键 = P（暂停卡里写明 P / Esc）
    // 剩余敌龙计数徽章（老泡儿 2026-12-27：从底栏挪到顶栏空位，龙头徽记 + 敌龙标签 + 大号数字）
    {
        const remainFoes = Math.max(0, game.enemiesRemaining);
        const fx = 152, fy = cardY, fw = 88;
        uiGlass(ctx, fx, fy, fw, cardH, cardR, 0.72);
        ctx.save(); ctx.strokeStyle = 'rgba(255,94,122,0.72)'; ctx.lineWidth = 1.2;
        roundedRect(ctx, fx + 0.5, fy + 0.5, fw - 1, cardH - 1, cardR); ctx.stroke(); ctx.restore();
        // 小龙头徽记（矢量，真机 JSCore 无 emoji 字形）
        ctx.save(); ctx.fillStyle = UIK.coral;
        ctx.beginPath(); ctx.moveTo(fx + 9, fy + 8); ctx.lineTo(fx + 15, fy + 13); ctx.lineTo(fx + 9, fy + 18); ctx.closePath(); ctx.fill();
        ctx.restore();
        text(ctx, t('foes'), fx + 24, fy + 7, 8, '#ffb7c4', 'left', '700');
        uiGlow(ctx, String(remainFoes), fx + fw - 10, fy + 18, 15, '#ffe27a', 'rgba(255,213,77,0.45)', 'right', '800');
    }
    // 命 / 头：与暂停/敌龙同高同圆角，贴最右止步 x304（下行在胶囊下方）
    const lifeX = 246, headX = 278;
    uiGlass(ctx, lifeX, cardY, 26, cardH, cardR, 0.62);
    uiHeart(ctx, lifeX + 13, cardY + 8, 4, UIK.coral);
    ctx.save(); ctx.font = '700 11px "Microsoft YaHei", "PingFang SC", sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#ffd7e0';
    ctx.fillText('x' + game.lives, lifeX + 13, cardY + 19); ctx.restore();
    uiGlass(ctx, headX, cardY, 26, cardH, cardR, 0.62);
    uiCrown(ctx, headX + 13, cardY + 8, 4, UIK.gold);
    ctx.save(); ctx.font = '700 11px "Microsoft YaHei", "PingFang SC", sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#ffe9a8';
    ctx.fillText('x' + (app.bankedHeadLives || 0), headX + 13, cardY + 19); ctx.restore();
    };
    drawRow();
}`;
    // 标准游戏状态机（老泡儿 2026-12-24）：单一真源 app.screen + app.homePanel，
    // 首页弹层统一 help/records/settings，局内顶栏只留暂停/继续与返回首页。
    const bootStateAnchor = '    let paused = true; // 初始等待「开始」，点按钮/点屏后开跑\r\n    let started = false; // 本局是否已开跑（区分初始「开始」与中途「继续」）';
    if (!js.includes(bootStateAnchor) && !js.includes(bootStateAnchor.replace(/\r\n/g, '\n')))
        die('状态机：boot started/paused 锚点未找到');
    js = js.replace(bootStateAnchor, bootStateAnchor.replace(/\r\n/g, '\n').replace(/\n/g, '\r\n') + '\r\n' +
`    // 合法迁移：home→playing→paused→playing / result；paused|result→home；home 弹层 help/records/settings。
    const setScreen = (next) => {
        if (app.screen === next) return;
        app.screen = next;
        started = next !== 'home';
        paused = next !== 'playing';
        app.started = started;
        app.paused = paused;
        app.navGuide = null;
        if (next !== 'home') { app.homePanel = null; app.helpOpen = false; app.recordsOpen = false; app.settingsOpen = false; app.friendsOpen = false; app.friendsPosted = false; }
        if (next === 'playing') { app.runActive = true; bgm.resume(); }
        else bgm.pause();
    };
    const openHomePanel = (panel) => {
        if (app.screen !== 'home') return;
        app.homePanel = panel;
        app.helpOpen = panel === 'help';
        app.recordsOpen = panel === 'records';
        app.settingsOpen = panel === 'settings';
        app.friendsOpen = panel === 'friends';
        app.friendsPosted = false;
        if (panel === 'records') app.records = loadRecords();
        if (panel === 'help') { app.helpPage = 0; app.helpAnim = 0; app.helpDemo = null; app.tapHelpDemo = null; }
    };
    const closeHomePanel = () => openHomePanel(null);
    // 好友榜入口（老泡儿 2026-12-29）：开放数据域 wx.getFriendCloudStorage 微信文档要求先授权 scope.WxFriendInteraction
    // （使用你的微信朋友信息）。授权必须在用户点击手势里发起：已授权直接 success 不弹窗；拒绝/失败给提示、不硬开面板。
    // 2026-12-29 真机「点好友榜没反应」修复：反馈改走 wx.showToast（首页能看见），之前 app.setBanner 的横幅只在局内画，首页不显示；
    // 拒绝过的情况微信不再弹授权窗，弹 showModal 引导去设置里手动开 wx.openSetting。
    const friendsToast = (msg) => {
        const s = String(msg).slice(0, 45);
        try {
            if (typeof wx !== 'undefined' && typeof wx.showToast === 'function') {
                wx.showToast({ title: s, icon: 'none', duration: 2600 });
                return;
            }
        } catch (e) {}
        if (typeof app.setBanner === 'function') app.setBanner(s);
    };
    const friendsGuideSettings = () => {
        try {
            if (typeof wx !== 'undefined' && typeof wx.showModal === 'function') {
                wx.showModal({
                    title: t('friendsAuthTitle'),
                    content: t('friendsAuthTip'),
                    confirmText: t('friendsAuthGo'),
                    cancelText: t('friendsAuthLater'),
                    success: (res) => {
                        if (!res || !res.confirm) return;
                        try {
                            if (typeof wx.openSetting !== 'function') { friendsToast(t('friendsAuthDenied')); return; }
                            wx.openSetting({
                                success: (s) => {
                                    if (s && s.authSetting && s.authSetting['scope.WxFriendInteraction'] === true) openHomePanel('friends');
                                    else friendsToast(t('friendsAuthDenied'));
                                },
                                fail: () => friendsToast(t('friendsAuthDenied'))
                            });
                        } catch (e2) { friendsToast(t('friendsAuthDenied')); }
                    }
                });
                return;
            }
        } catch (e) {}
        friendsToast(t('friendsAuthDenied'));
    };
    const openFriendsPanel = () => {
        if (app.screen !== 'home') return;
        if (typeof wx === 'undefined' || typeof wx.authorize !== 'function') { openHomePanel('friends'); return; }
        try {
            wx.authorize({
                scope: 'scope.WxFriendInteraction',
                success: () => { openHomePanel('friends'); },
                fail: (err) => {
                    const _m = String((err && err.errMsg) || 'authorize:fail');
                    try { console.warn('[friends] authorize fail:', _m); } catch (e2) {}
                    if (_m.indexOf('deny') >= 0) { friendsGuideSettings(); return; }
                    // 其他失败（隐私指引没声明 / 平台没给权限等）：原因直接弹出来，别再「点了没反应」
                    friendsToast(t('friendsAuthFail') + '：' + _m.replace(/^authorize:fail */i, '').slice(0, 28));
                },
            });
        } catch (e3) { friendsToast(t('friendsAuthFail')); }
    };`);
    // app 对象创建后立刻注入标准状态机字段
    const appObjAnchor = "    const app = {\r\n        game: null, hud, control, surface, level: 1, round: 1,";
    if (!js.includes(appObjAnchor) && !js.includes(appObjAnchor.replace(/\r\n/g, '\n')))
        die('状态机：app 对象锚点未找到');
    js = js.replace(appObjAnchor, appObjAnchor.replace(/\r\n/g, '\n').replace(/\n/g, '\r\n') + '\r\n' +
        "        screen: 'home', homePanel: null, runActive: false, setScreen, openHomePanel, closeHomePanel, openFriendsPanel,\r\n");
    js = replaceFunction(js, 'drawHud', hudNew);

    // 4h-3. 底栏：玻璃渐变 + 确定性星尘 + 矢量箭头摇杆 + 矢量播放/暂停 + 呼吸开火钮
    const controlsNew = `// 底栏小地图（老泡儿 2026-12-27）：摇杆与开火之间一个小框，敌龙=彩色像素点（红追猎/黄游荡/紫伏击），玩家=青点；
// 不画迷宫不画墙，越简单越好，只用来一眼看出哪边敌人多、哪边敌人少。
function drawMiniMap(ctx, app, y) {
    const game = app && app.game;
    const maze = game && game.maze;
    if (!maze || !maze.cols || !maze.rows) return;
    const maxW = 72, maxH = 72;
    const scale = Math.min(maxW / maze.cols, maxH / maze.rows);
    const w = Math.max(20, Math.round(maze.cols * scale));
    const h = Math.max(20, Math.round(maze.rows * scale));
    const bx = Math.round(VIEW_W / 2 - w / 2);
    const by = Math.round(y + 64 - h / 2);
    ctx.save();
    ctx.fillStyle = 'rgba(4,16,30,0.72)';
    roundedRect(ctx, bx, by, w, h, 4); ctx.fill();
    ctx.strokeStyle = 'rgba(120,200,255,0.5)'; ctx.lineWidth = 1;
    roundedRect(ctx, bx + 0.5, by + 0.5, w - 1, h - 1, 4); ctx.stroke();
    const mx = (gx) => bx + ((gx + 0.5) / maze.cols) * w;
    const my = (gy) => by + ((gy + 0.5) / maze.rows) * h;
    const dot = 3;
    // 像素点左上角（夹在框内，贴边格子的点不会画出框外）
    const putDot = (c, color, size) => {
        const d = size || dot;
        const dx = Math.max(bx, Math.min(bx + w - d, Math.round(mx(c.x) - d / 2)));
        const dy = Math.max(by, Math.min(by + h - d, Math.round(my(c.y) - d / 2)));
        ctx.fillStyle = color;
        ctx.fillRect(dx, dy, d, d);
    };
    // 老泡儿 2026-12-29：小地图里显示死端（红 X）与星果（粉色点）。
    //   死端 = 开放格可走出口 ≤1（与 drawDeadEndMarkers 同一判据）。小地图每格只有几像素，
    //   红 X 画成固定较大尺寸（约格宽一半再放大，最小 3px 半长），保证一眼可见；超出格子是刻意的（标记优先）。
    //   星果 = game.fruits 里每一颗，粉色点比敌龙点大、带深色描边，一眼认出。
    ctx.save();
    const deadCol = 'rgba(255,77,102,0.98)'; // 死端红 X（更实，小地图上才扎眼）
    for (let gy = 0; gy < maze.rows; gy++) {
        for (let gx = 0; gx < maze.cols; gx++) {
            if (maze.isWall(gx, gy)) continue;
            let exits = 0;
            for (const d of DIRECTIONS) {
                if (maze.canStep(gx, gy, d.x, d.y)) exits++;
            }
            if (exits > 1) continue;
            const cx = mx(gx), cy = my(gy);
            // 半长：至少 3px，随格宽放大但封顶 6px（老泡儿 2026-12-29 要求红叉大一点）
            const half = Math.max(3, Math.min(6, (w / maze.cols) * 0.5));
            ctx.lineWidth = Math.max(1.2, Math.min(2, half * 0.34));
            ctx.strokeStyle = deadCol;
            ctx.beginPath();
            ctx.moveTo(cx - half, cy - half); ctx.lineTo(cx + half, cy + half);
            ctx.moveTo(cx + half, cy - half); ctx.lineTo(cx - half, cy + half);
            ctx.stroke();
        }
    }
    // 星果：粉色点，闪烁（老泡儿 2026-12-29：小地图果子做成闪烁的；尺寸适中不盖格子，3~4px 呼吸）
    if (game.fruits) {
        const ftime = (app && app.elapsed) || 0; // 游戏时间驱动闪烁，跟场景同拍
        for (const f of game.fruits) {
            if (!f) continue;
            const cx = mx(f.x), cy = my(f.y);
            const pulse = 0.5 + 0.5 * Math.sin(ftime * 5 + (f.x + f.y) * 1.3); // 每颗相位错开，不齐闪
            const r = 2.5 + pulse * 1.5; // 2.5~4px 半径（即 5~8px 直径，但用圆点不显方）
            ctx.globalAlpha = 0.55 + pulse * 0.45; // 0.55~1.0 透明度脉动
            ctx.fillStyle = '#ff8bde';
            ctx.beginPath();
            ctx.arc(cx, cy, r, 0, Math.PI * 2);
            ctx.fill();
            if (pulse > 0.72) { // 亮相时加个亮心，更醒目
                ctx.fillStyle = '#fff';
                ctx.beginPath();
                ctx.arc(cx - r * 0.3, cy - r * 0.3, r * 0.28, 0, Math.PI * 2);
                ctx.fill();
            }
        }
        ctx.globalAlpha = 1;
    }
    ctx.restore();
    // 敌龙像素点：按当前颜色（追猎红 / 游荡黄 / 伏击紫）画；预警中的也画（落地前先知道那边要多）
    for (const e of game.enemies) {
        if (!e || !e.alive || !e.cells || !e.cells.length) continue;
        putDot(e.cells[0], e.color || '#ff5d73');
    }
    // 玩家自己的龙头：白点，比敌龙点大一圈（老泡儿 2026-12-27：白点一眼找到自己）
    const lp = game.getLocalPlayer ? game.getLocalPlayer() : game.player;
    if (lp && lp.alive && lp.cells && lp.cells.length) putDot(lp.cells[0], '#ffffff', 5);
    ctx.restore();
}
function drawTouchControls(ctx, app) {
    const y = HUD_TOP + MAP_ROWS * CELL;
    const bg = ctx.createLinearGradient(0, y, 0, VIEW_H);
    bg.addColorStop(0, '#0d2547'); bg.addColorStop(0.5, '#091c39'); bg.addColorStop(1, '#050f24');
    ctx.fillStyle = bg; ctx.fillRect(0, y, VIEW_W, VIEW_H - y);
    // 确定性星尘（不消耗 rng，不动游戏状态）
    for (let i = 0; i < 22; i++) {
        const sx = (i * 67 + 11) % VIEW_W;
        const sy = y + 6 + ((i * 43 + 9) % 116);
        const tw = 0.3 + 0.7 * Math.abs(Math.sin(Date.now() / 900 + i * 1.3));
        ctx.fillStyle = 'rgba(160,220,255,' + (tw * 0.4).toFixed(3) + ')';
        ctx.fillRect(sx, sy, 2, 2);
    }
    ctx.fillStyle = 'rgba(94,200,255,0.35)'; ctx.fillRect(0, y, VIEW_W, 2);
    // 提示文字：挪到底栏上沿、摇杆上方
    {
        const remainEnemies = Math.max(0, app.game.enemiesRemaining);
        let tip;
        if (app.hud.bannerTimer > 0) {
            tip = app.hud.banner;
        } else {
            const hs = app.totalHeadShots || 0;
            tip = t('foes') + ' ' + remainEnemies + ' · ' + t('headshots') + ' ' + hs + ' · ' + t('best') + ' ' + app.hud.best;
        }
        // 自适应字号：英文长句缩到 8px 完整显示，不再省略号截断（老泡儿：英文溢出全面检查）
        const tipSize = tip.length > 34 ? 8 : tip.length > 24 ? 8.5 : 9;
        ctx.save();
        ctx.font = '700 ' + tipSize + 'px "Microsoft YaHei", "PingFang SC", sans-serif';
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillStyle = app.hud.bannerTimer > 0 ? '#ffe9a8' : '#a9d4f5';
        if (app.hud.bannerTimer > 0) ctx.globalAlpha = Math.min(1, app.hud.bannerTimer / 0.4);
        ctx.fillText(tip, VIEW_W / 2, y + 9); ctx.restore();
    }
    // 摇杆
    const lh = typeof LEFT_HAND !== 'undefined' && LEFT_HAND;
    const _ctl = ctrlLayout();
    const jx = _ctl.stick.x;
    const jy = _ctl.stick.y, jr = JOYSTICK.r, jk = JOYSTICK.knob;
    const joyActive = app.control.joyId >= 0;
    const jg = ctx.createRadialGradient(jx - jr * 0.35, jy - jr * 0.35, 3, jx, jy, jr);
    jg.addColorStop(0, 'rgba(64,150,230,0.34)'); jg.addColorStop(1, 'rgba(8,24,52,0.82)');
    ctx.fillStyle = jg; ctx.beginPath(); ctx.arc(jx, jy, jr, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = joyActive ? 'rgba(49,226,200,0.95)' : 'rgba(120,200,255,0.5)';
    ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(jx, jy, jr, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = 'rgba(120,200,255,0.18)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(jx, jy, jr - 7, 0, Math.PI * 2); ctx.stroke();
    // 矢量方向箭头（上右下左）
    uiArrow(ctx, jx, jy - jr + 10, 0, 4, '#7fd4ff');
    uiArrow(ctx, jx + jr - 10, jy, 3, 4, '#7fd4ff');
    uiArrow(ctx, jx, jy + jr - 10, 1, 4, '#7fd4ff');
    uiArrow(ctx, jx - jr + 10, jy, 2, 4, '#7fd4ff');
    ctx.strokeStyle = 'rgba(120,200,255,0.16)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(jx - jr + 16, jy); ctx.lineTo(jx + jr - 16, jy);
    ctx.moveTo(jx, jy - jr + 16); ctx.lineTo(jx, jy + jr - 16); ctx.stroke();
    // 旋钮：径向渐变 + 内环高光
    const kx = jx + app.control.joyX * jr * 0.55, ky = jy + app.control.joyY * jr * 0.55;
    const kg = ctx.createRadialGradient(kx - 5, ky - 5, 2, kx, ky, jk);
    kg.addColorStop(0, '#b6fff0'); kg.addColorStop(0.55, UIK.teal); kg.addColorStop(1, UIK.teal2);
    ctx.fillStyle = kg; ctx.shadowColor = 'rgba(49,226,200,0.65)'; ctx.shadowBlur = 12;
    ctx.beginPath(); ctx.arc(kx, ky, jk, 0, Math.PI * 2); ctx.fill(); clearShadow(ctx);
    ctx.strokeStyle = 'rgba(255,255,255,0.5)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(kx, ky, jk - 3, 0, Math.PI * 2); ctx.stroke();
    drawKeyHint(ctx, t('keyMove'), jx, jy + jr + 9); // PC 热键名：摇杆 = WASD / 方向键
    // 开始/暂停按钮已挪顶栏（老泡儿 2026-12-22 重排），底栏只留摇杆 + 开火
    // 开火大钮：呼吸光晕 + 径向渐变 + 双层描边 + 冷却环（热区 x>212,y>472 不变）
    const fx = _ctl.fire.x, fy = _ctl.fire.y;
    const cooling = app.game.playerBulletLoad;
    const breath = 0.5 + 0.5 * Math.sin(Date.now() / 340);
    const fg = ctx.createRadialGradient(fx - 9, fy - 10, 3, fx, fy, 30);
    fg.addColorStop(0, '#ffa7b6'); fg.addColorStop(0.5, UIK.coral); fg.addColorStop(1, UIK.coral2);
    ctx.fillStyle = cooling >= 1 ? 'rgba(110,48,64,0.85)' : fg;
    ctx.shadowColor = 'rgba(255,94,122,' + (0.4 + breath * 0.35).toFixed(3) + ')';
    ctx.shadowBlur = cooling >= 1 ? 0 : 12 + breath * 10;
    ctx.beginPath(); ctx.arc(fx, fy, 30, 0, Math.PI * 2); ctx.fill(); clearShadow(ctx);
    ctx.strokeStyle = 'rgba(255,198,209,0.9)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(fx, fy, 30, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,0.25)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(fx, fy, 25, 0, Math.PI * 2); ctx.stroke();
    if (cooling > 0) {
        ctx.strokeStyle = '#ffd0d8'; ctx.lineWidth = 3.5;
        ctx.beginPath(); ctx.arc(fx, fy, 34, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * cooling); ctx.stroke();
    }
    text(ctx, t('fire'), fx, fy - 2, 12, '#fff', 'center', '800');
    ctx.save(); ctx.font = '700 7px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(255,255,255,0.7)'; ctx.fillText('FIRE', fx, fy + 10); ctx.restore();
    drawKeyHint(ctx, t('keyFire'), fx, fy + 42); // PC 热键名：开火 = 空格 / J
    drawMiniMap(ctx, app, y);
}`;
    js = replaceFunction(js, 'drawTouchControls', controlsNew);

    // 4h-4. 迷宫：五关 palette 原样保留，提高通道/墙对比度（老泡儿 2026-12-22：夜里暗光看不清路和墙）
    //       通道=提亮通透走廊 + 清晰网格；墙=压暗实心砖 + 亮顶边/亮描边，凸起感一眼分明。
    const mazeNew = `function drawMaze(ctx, maze, time, level) {
    const pal = LEVELS[Math.max(0, Math.min(LEVELS.length - 1, level - 1))].palette;
    // 地图实际尺寸（网络版大地图随服务器下发；单机 13×17 时与视口相等）
    const mw = maze.cols * CELL, mh = maze.rows * CELL;
    ctx.fillStyle = pal.bg;
    ctx.fillRect(0, HUD_TOP, mw, mh);
    // 通道提亮层：让「路」比「墙」明显亮，夜里一眼可辨（不改五关 palette 原值）
    const corridor = ctx.createLinearGradient(0, HUD_TOP, 0, HUD_TOP + mh);
    corridor.addColorStop(0, 'rgba(120,200,245,0.13)');
    corridor.addColorStop(1, 'rgba(80,160,210,0.07)');
    ctx.fillStyle = corridor;
    ctx.fillRect(0, HUD_TOP, mw, mh);
    // 确定性星光（坐标由序号取模，不碰 rng，不闪成一片）；数量按地图面积等比放大
    const starCount = Math.round(24 * (maze.cols * maze.rows) / (13 * 17));
    for (let i = 0; i < starCount; i++) {
        const sx = ((i * 79 + 5) % (mw - 4)) + 2;
        const sy = HUD_TOP + ((i * 131 + 7) % (mh - 4)) + 2;
        const tw = 0.3 + 0.7 * Math.abs(Math.sin(time * 1.5 + i * 1.9));
        ctx.fillStyle = 'rgba(190,235,255,' + (tw * 0.32).toFixed(3) + ')';
        ctx.fillRect(sx, sy, 2, 2);
    }
    ctx.strokeStyle = pal.grid; ctx.lineWidth = 1;
    for (let x = 0; x <= maze.cols; x++) { ctx.beginPath(); ctx.moveTo(x * CELL, HUD_TOP); ctx.lineTo(x * CELL, HUD_TOP + mh); ctx.stroke(); }
    for (let y = 0; y <= maze.rows; y++) { ctx.beginPath(); ctx.moveTo(0, HUD_TOP + y * CELL); ctx.lineTo(mw, HUD_TOP + y * CELL); ctx.stroke(); }
    // 通道格线提亮（用 pal.wallTop 取主题色，低透明不抢戏）
    ctx.strokeStyle = 'rgba(' + pal.wallTop + ',0.14)'; ctx.lineWidth = 1;
    for (let x = 1; x < maze.cols; x++) { ctx.beginPath(); ctx.moveTo(x * CELL, HUD_TOP); ctx.lineTo(x * CELL, HUD_TOP + mh); ctx.stroke(); }
    for (let y = 1; y < maze.rows; y++) { ctx.beginPath(); ctx.moveTo(0, HUD_TOP + y * CELL); ctx.lineTo(mw, HUD_TOP + y * CELL); ctx.stroke(); }
    ctx.fillStyle = pal.border;
    for (let x = 0; x < maze.cols; x++) { ctx.fillRect(x * CELL, HUD_TOP, CELL, CELL); ctx.fillRect(x * CELL, HUD_TOP + (maze.rows - 1) * CELL, CELL, CELL); }
    for (let y = 0; y < maze.rows; y++) { ctx.fillRect(0, HUD_TOP + y * CELL, CELL, CELL); ctx.fillRect((maze.cols - 1) * CELL, HUD_TOP + y * CELL, CELL, CELL); }
    ctx.strokeStyle = pal.stroke; ctx.lineWidth = 2;
    ctx.strokeRect(1, HUD_TOP + 1, mw - 2, mh - 2);
    ctx.strokeStyle = pal.stroke2; ctx.lineWidth = 1;
    ctx.strokeRect(0.5, HUD_TOP + 0.5, mw - 1, mh - 1);
    // 墙砖：压暗实心砖 + 亮顶边/亮描边（跟提亮的通道形成明确明暗反差）
    for (let y = 0; y < maze.rows; y++) {
        for (let x = 0; x < maze.cols; x++) {
            if (!maze.isWall(x, y)) continue;
            const px = x * CELL, py = HUD_TOP + y * CELL;
            const pulse = 0.5 + 0.5 * Math.sin(time * 1.7 + x * 0.6 + y * 0.4);
            const w = pal.wall, wp = pal.wallPulse;
            // 主体压暗 35%：墙明显比通道暗，夜里一眼分出路和墙
            const base = 'rgb(' + Math.round((w[0] + Math.round(pulse * wp[0])) * 0.65) + ',' + Math.round((w[1] + Math.round(pulse * wp[1])) * 0.65) + ',' + Math.round((w[2] + Math.round(pulse * wp[2])) * 0.65) + ')';
            ctx.fillStyle = base;
            roundedRect(ctx, px + 1.5, py + 1.5, CELL - 3, CELL - 3, 5); ctx.fill();
            ctx.fillStyle = 'rgba(' + pal.wallTop + ',' + (0.30 + pulse * 0.18).toFixed(3) + ')';
            roundedRect(ctx, px + 3.5, py + 3, CELL - 7, 3, 1.5); ctx.fill();
            ctx.fillStyle = 'rgba(0,0,0,0.55)';
            roundedRect(ctx, px + 3.5, py + CELL - 6.5, CELL - 7, 3, 1.5); ctx.fill();
            ctx.strokeStyle = 'rgba(' + pal.wallTop + ',0.42)'; ctx.lineWidth = 1.2;
            roundedRect(ctx, px + 1.5, py + 1.5, CELL - 3, CELL - 3, 5); ctx.stroke();
        }
    }
}`;
    js = replaceFunction(js, 'drawMaze', mazeNew);

    // 4h-5. 结算遮罩「深空水晶框」（老泡儿 2026-12-22：过关UI丑，改成水晶框）。
    //       老泡儿 2026-12-27：猎手阵亡页三个按钮太挤，重排拉开间距——
    //       卡片 cy-126..cy+192（高 318），按钮宽 200：主按钮 cy+28 高 40、返回首页 cy+82 高 34、
    //       看广告续命 cy+128 高 36，间距 14/12；热区常量 OVERLAY_MAIN/HOME/AD 与绘制逐像素对齐。
    // 2027-01-01 流量主广告版：结算页多一行「激励视频」——
    //   阵亡：看广告续命（每轮上限 TUNING.reviveMaxPerRun 次，用完这行消失）
    //   过关（非第 5 关）：看广告 → 下一关连发 5 发子弹（2027-01-02 老泡儿：原来的 +1 命改成这个；看完广告 adBurstNext=true，这行就收起来）
    //   广告位留空 / 开关关：整行不出现，下面两行回到原布局（replay cy+82 / home cy+128 / tapRestart 提示）
    // 有这一行时的行位：激励行 cy+74 高 34、分享回放 cy+113 高 34、返回首页 cy+152 高 34（不画 tapRestart 提示）；
    // 热区常量 OVERLAY_REWARD / OVERLAY_REPLAY_AD / OVERLAY_HOME_AD（handleTapRaw 同口径）。
    const overlayNew = `function overlayRewardRow(app) {
    const g = app && app.game;
    if (!g) return '';
    if (g.phase === 'dead') {
        return (globalThis.MAZE_REVIVE_BY_AD === true && (app.reviveUsed || 0) < app.reviveMax) ? 'revive' : '';
    }
    if (g.phase === 'victory') {
        return (globalThis.MAZE_REWARD_AD_ON === true && app.level < LEVELS.length && !app.adBurstNext) ? 'burst' : '';
    }
    return '';
}
function drawOverlay(ctx, app) {
    const { game } = app;
    if (game.phase === 'playing' || game.phase === 'victory_delay') return;
    const cx = VIEW_W / 2;
    const cy = HUD_TOP + MAP_ROWS * CELL / 2;
    const win = game.phase === 'victory';
    const key = win ? UIK.teal : UIK.coral;
    const keySoft = win ? 'rgba(49,226,200,' : 'rgba(255,94,122,';
    // 遮罩底：先设暗色再刷，别继承上一段的薄荷绿（横屏专属布局下连两侧留白一起暗掉）
    const _side = HUD_TOP === 0 ? sideLayout() : null;
    const _lx = _side ? -_side.leftW : 0;
    const _lw = _side ? _side.leftW + VIEW_W + _side.rightW : VIEW_W;
    ctx.fillStyle = 'rgba(4,14,21,0.82)';
    ctx.fillRect(_lx, HUD_TOP, _lw, MAP_ROWS * CELL);
    // 横屏专属布局（VIEW_H=312）：318 高结算卡按 overlayFit() 收一点并居中（竖屏 of=null 原样不动）
    const _of = overlayFit();
    if (_of) {
        ctx.save();
        ctx.translate(_of.cx, _of.screenCy);
        ctx.scale(_of.k, _of.k);
        ctx.translate(-_of.cx, -_of.cardCy);
    }
    // 水晶主卡：深空玻璃渐变 + 外发光 + 双层霓虹描边 + 顶部高光
    ctx.save();
    ctx.shadowColor = keySoft + '0.45)'; ctx.shadowBlur = 26;
    const card = ctx.createLinearGradient(cx - 150, cy - 126, cx + 150, cy + 192);
    card.addColorStop(0, 'rgba(16,42,72,0.97)');
    card.addColorStop(0.5, 'rgba(9,25,48,0.97)');
    card.addColorStop(1, 'rgba(6,16,34,0.97)');
    ctx.fillStyle = card;
    roundedRect(ctx, cx - 150, cy - 126, 300, 318, 18); ctx.fill();
    clearShadow(ctx);
    ctx.strokeStyle = keySoft + '0.85)'; ctx.lineWidth = 2;
    roundedRect(ctx, cx - 149, cy - 125, 298, 316, 17); ctx.stroke();
    ctx.strokeStyle = keySoft + '0.28)'; ctx.lineWidth = 1;
    roundedRect(ctx, cx - 145, cy - 121, 290, 308, 15); ctx.stroke();
    // 顶部高光条 + 斜向光束
    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    roundedRect(ctx, cx - 132, cy - 117, 264, 2, 1); ctx.fill();
    ctx.save(); ctx.globalAlpha = 0.07; ctx.fillStyle = UIK.sky;
    ctx.beginPath(); ctx.moveTo(cx - 150, cy - 126); ctx.lineTo(cx - 50, cy - 126);
    ctx.lineTo(cx - 110, cy + 192); ctx.lineTo(cx - 150, cy + 192); ctx.closePath(); ctx.fill();
    ctx.restore();
    ctx.restore();
    // 矢量徽记（奖杯/骷髅）+ 标题
    const iconY = cy - 86;
    if (win) uiTrophy(ctx, cx - 92, iconY - 2, 11, UIK.gold);
    else uiSkull(ctx, cx - 92, iconY - 2, 10, UIK.coral);
    uiGlow(ctx, win ? t('victory') : t('defeat'), cx + 8, iconY, 27, win ? '#9dffe4' : '#ff9fb0', keySoft + '0.55)', 'center', '800');
    // 四角小水晶点缀
    const corners = [[cx - 138, cy - 114], [cx + 138, cy - 114], [cx - 138, cy + 180], [cx + 138, cy + 180]];
    ctx.fillStyle = keySoft + '0.7)';
    for (const c of corners) { ctx.beginPath(); ctx.arc(c[0], c[1], 2.2, 0, Math.PI * 2); ctx.fill(); }
    // 描述
    const desc = win && app.level >= 5 ? t('allClear') : win ? t('victoryDesc', game.killsToWin || TUNING.killsToWin) : game.cause;
    text(ctx, desc, cx, cy - 54, 12, '#c5deea', 'center');
    // 得分 / 击败：玻璃小卡
    uiGlass(ctx, cx - 120, cy - 40, 240, 28, 12, 0.55);
    const shownScore = (app.runScore || 0) + game.score;
    text(ctx, t('score') + ' ' + shownScore + '  ·  ' + t('kills') + ' ' + game.kills, cx, cy - 26, 15, '#ffe27a', 'center', '700');
    // 新纪录 / 最佳
    if (shownScore > 0 && shownScore >= app.hud.best) {
        uiGlow(ctx, t('newRecord'), cx, cy, 12, '#9dffe4', 'rgba(49,226,200,0.5)', 'center', '700');
    } else {
        text(ctx, t('best') + ' ' + app.hud.best, cx, cy, 11, '#9fc3d1', 'center');
    }
    // 主按钮（2026-12-30 调位：变窄到 104 宽占左半，y cy+28 高 40，热区 OVERLAY_MAIN 对齐）
    const mainLabel = win ? (app.level >= 5 ? t('playAgain') : t('nextLevel')) : t('playAgain');
    ctx.save();
    ctx.shadowColor = keySoft + '0.55)'; ctx.shadowBlur = 16;
    const bg = ctx.createLinearGradient(cx - 100, cy + 28, cx - 100, cy + 68);
    bg.addColorStop(0, win ? '#7ff0d8' : '#ff9aac');
    bg.addColorStop(1, win ? '#31c9ac' : '#e04560');
    ctx.fillStyle = bg;
    roundedRect(ctx, cx - 100, cy + 28, 104, 40, 11); ctx.fill();
    clearShadow(ctx);
    ctx.strokeStyle = 'rgba(255,255,255,0.45)'; ctx.lineWidth = 1;
    roundedRect(ctx, cx - 99, cy + 29, 102, 38, 10); ctx.stroke();
    ctx.restore();
    // maxWidth 92 = 按钮 104 宽留 6px 边距：英文「Play Again」等真机字体偏宽时压回按钮内，不出格（老泡儿 2027-01-01）
    text(ctx, mainLabel, cx - 48, cy + 48, 15, '#07131d', 'center', '700', 92);
    // 分享我的成就（合规方案一，2026-12-30 调位：挪到主按钮右边 88×40、明亮金色，热区 OVERLAY_SHARE 对齐）
    const shareLabel = t('shareAchievement');
    ctx.save();
    ctx.shadowColor = 'rgba(255,200,60,0.55)'; ctx.shadowBlur = 14;
    const shBg = ctx.createLinearGradient(cx + 12, cy + 28, cx + 12, cy + 68);
    shBg.addColorStop(0, '#fff3a8');
    shBg.addColorStop(1, '#ffb52e');
    ctx.fillStyle = shBg;
    roundedRect(ctx, cx + 12, cy + 28, 88, 40, 11); ctx.fill();
    clearShadow(ctx);
    ctx.strokeStyle = 'rgba(255,255,255,0.6)'; ctx.lineWidth = 1;
    roundedRect(ctx, cx + 13, cy + 29, 86, 38, 10); ctx.stroke();
    ctx.restore();
    // maxWidth 78 = 按钮 88 宽留 5px 边距（英文已缩成 Share，再兜一道不出格）
    text(ctx, shareLabel, cx + 56, cy + 48, 11, '#3a2600', 'center', '700', 78);
    // 激励视频行（2027-01-01 流量主广告版；2027-01-02 过关行改成看广告 → 下一关连发 5 发）：阵亡=看广告续命（剩 N 次）/ 过关=看广告下一关连发 5 发；广告位留空时整行不画
    const rw = overlayRewardRow(app);
    if (rw) {
        const rwBg = ctx.createLinearGradient(cx - 100, cy + 74, cx - 100, cy + 108);
        rwBg.addColorStop(0, '#7d5cff'); rwBg.addColorStop(1, '#4b2fb8');
        ctx.fillStyle = rwBg;
        roundedRect(ctx, cx - 100, cy + 74, 200, 34, 10); ctx.fill();
        ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.lineWidth = 1;
        roundedRect(ctx, cx - 99.5, cy + 74.5, 199, 33, 10); ctx.stroke();
        const rwLabel = rw === 'revive' ? t('reviveLeft', app.reviveMax - (app.reviveUsed || 0)) : t('adBurstBtn');
        text(ctx, rwLabel, cx, cy + 91, 12, '#ffffff', 'center', '700', 184);
    }
    // 有激励行时，分享回放 / 返回首页整体下移给激励行腾位（见 overlayRewardRow 注释）
    const rpY = rw ? cy + 113 : cy + 82;
    const hmY = rw ? cy + 152 : cy + 128;
    // 分享回放（2026-12-30 改走 wx.operateGameRecorderVideo，12-31 调位到主按钮下一行 200×34）
    if (app.replayShareReady) {
        const rpBg = ctx.createLinearGradient(cx - 100, rpY, cx - 100, rpY + 34);
        rpBg.addColorStop(0, '#2fd6b4'); rpBg.addColorStop(1, '#0e8a78');
        ctx.fillStyle = rpBg;
        roundedRect(ctx, cx - 100, rpY, 200, 34, 10); ctx.fill();
        ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.lineWidth = 1;
        roundedRect(ctx, cx - 99.5, rpY + 0.5, 199, 33, 10); ctx.stroke();
        text(ctx, t('replayShare'), cx, rpY + 17, 13, '#ffffff', 'center', '700');
    }
    // 返回首页：卡片最下面的独立入口（无激励行 cy+128 / 有激励行 cy+152，热区 OVERLAY_HOME / OVERLAY_HOME_AD 对齐）
    uiGlass(ctx, cx - 100, hmY, 200, 34, 10, 0.72);
    ctx.save(); ctx.strokeStyle = 'rgba(158,220,255,0.65)'; ctx.lineWidth = 1;
    roundedRect(ctx, cx - 99.5, hmY + 0.5, 199, 33, 10); ctx.stroke(); ctx.restore();
    text(ctx, t('backHome'), cx, hmY + 17, 12, '#c5eaff', 'center', '700');
    if (!rw) text(ctx, t('tapRestart'), cx, cy + 180, 10, '#8fb8d8', 'center');
    if (_of) ctx.restore();
    // 竖屏结算页底部横幅（2027-01-01 流量主广告版，广告位是原生模板广告）：把底栏（地图下沿到屏底）刷成暗底，
    // 压住底下的摇杆/开火控件；广告实例由 __mazeBannerSync 贴屏底浮在上面。横屏（_of 非空）不放，这里也不刷。
    if (!_of && globalThis.__mazeBanner && globalThis.__mazeBanner.enabled) {
        const barTop = HUD_TOP + MAP_ROWS * CELL;
        if (barTop < VIEW_H) {
            ctx.fillStyle = '#04101a';
            ctx.fillRect(0, barTop, VIEW_W, VIEW_H - barTop);
        }
    }
    if (app.replayDiag) {
        const rdStr = String(app.replayDiag);
        const rdCut = rdStr.indexOf(' g');
        const rd1 = rdCut > 0 ? rdStr.slice(0, rdCut) : rdStr;
        const rd2 = rdCut > 0 ? rdStr.slice(rdCut + 1) : '';
        text(ctx, rd1, cx, rd2 ? VIEW_H - 24 : VIEW_H - 10, 10, '#ffd27a', 'center');
        if (rd2) text(ctx, rd2, cx, VIEW_H - 11, 10, '#ffd27a', 'center');
    }
}`;
    js = replaceFunction(js, 'drawOverlay', overlayNew);

    // 4h-6. 开始/暂停画面水晶框（老泡儿：别一条条说，自己把该改的全改了）。
    //       开始画面第一眼就看到，原来纯文字浮在迷宫上，跟水晶主题脱节。
    //       铁律：不碰按钮热区（开始键在底栏 176,536），只画框与文字。
    const pauseNew = `function drawPauseOverlay(ctx, started, app) {
    ctx.fillStyle = 'rgba(3,10,17,0.66)';
    ctx.fillRect(0, HUD_TOP, VIEW_W, MAP_ROWS * CELL);
    const cx = VIEW_W / 2;
    const cy = HUD_TOP + MAP_ROWS * CELL / 2;
    const key = UIK.teal;
    // 水晶主卡（开始/暂停共用）：渐变玻璃 + 外发光 + 双层霓虹描边 + 顶部高光 + 斜光束
    ctx.save();
    ctx.shadowColor = 'rgba(49,226,200,0.4)'; ctx.shadowBlur = 24;
    const card = ctx.createLinearGradient(cx - 132, cy - 102, cx + 132, cy + 104);
    card.addColorStop(0, 'rgba(16,42,72,0.96)');
    card.addColorStop(0.5, 'rgba(9,25,48,0.96)');
    card.addColorStop(1, 'rgba(6,16,34,0.96)');
    ctx.fillStyle = card;
    roundedRect(ctx, cx - 132, cy - 102, 264, 206, 18); ctx.fill();
    clearShadow(ctx);
    ctx.strokeStyle = 'rgba(49,226,200,0.8)'; ctx.lineWidth = 2;
    roundedRect(ctx, cx - 131, cy - 101, 262, 204, 17); ctx.stroke();
    ctx.strokeStyle = 'rgba(49,226,200,0.25)'; ctx.lineWidth = 1;
    roundedRect(ctx, cx - 127, cy - 97, 254, 196, 15); ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    roundedRect(ctx, cx - 112, cy - 94, 224, 2, 1); ctx.fill();
    ctx.save(); ctx.globalAlpha = 0.07; ctx.fillStyle = UIK.sky;
    ctx.beginPath(); ctx.moveTo(cx - 132, cy - 102); ctx.lineTo(cx - 40, cy - 102);
    ctx.lineTo(cx - 100, cy + 104); ctx.lineTo(cx - 132, cy + 104); ctx.closePath(); ctx.fill();
    ctx.restore();
    // 四角水晶点
    ctx.fillStyle = 'rgba(49,226,200,0.7)';
    const corners = [[cx - 122, cy - 92], [cx + 122, cy - 92], [cx - 122, cy + 92], [cx + 122, cy + 92]];
    for (const c of corners) { ctx.beginPath(); ctx.arc(c[0], c[1], 2.2, 0, Math.PI * 2); ctx.fill(); }
    ctx.restore();
    if (!started) {
        // 奖杯徽记居中于标题上方（老泡儿：英文 Dragon Duel 长标题不再和图标重叠）
        uiTrophy(ctx, cx, cy - 70, 9, UIK.gold);
        const st = t('startTitle');
        uiGlow(ctx, st, cx, cy - 46, st.length > 6 ? 22 : 27, '#9dffe4', 'rgba(49,226,200,0.5)', 'center', '800');
        // 开始提示：发光胶囊
        uiGlass(ctx, cx - 92, cy - 24, 184, 26, 13, 0.7);
        text(ctx, t('startHint'), cx, cy - 11, 14, '#ffd9c4', 'center', '700');
        // 我的最高分：本机 storage 里读出来的历史最高分（老泡儿 2026-12-23）
        uiGlass(ctx, cx - 92, cy + 6, 184, 22, 10, 0.55);
        text(ctx, '★ ' + t('myBest') + '  ' + ((app && app.hud && app.hud.best) || 0), cx, cy + 17, 12, '#ffe27a', 'center', '700');
        // 玩法提示：玻璃小条（英文更长时自动缩字号，防溢出）
        const tip = t('startTip');
        uiGlass(ctx, cx - 112, cy + 32, 224, 22, 10, 0.55);
        text(ctx, tip, cx, cy + 43, tip.length > 24 ? 9 : 10, '#9fc3d1', 'center');
        // 本机战绩入口（真榜留未来联机版）
        uiGlass(ctx, cx - 92, cy + 60, 184, 26, 12, 0.7);
        ctx.strokeStyle = 'rgba(255,213,77,0.55)'; ctx.lineWidth = 1;
        roundedRect(ctx, cx - 91.5, cy + 60.5, 183, 25, 12); ctx.stroke();
        text(ctx, t('records') + '  ›', cx, cy + 73, 13, '#ffe27a', 'center', '700');
    } else {
        uiTransport(ctx, cx, cy - 76, 'pause', UIK.teal);
        const pt = t('paused');
        uiGlow(ctx, pt, cx, cy - 52, pt.length > 6 ? 22 : 26, '#9dffe4', 'rgba(49,226,200,0.5)', 'center', '800');
        // 继续游戏：暂停卡主按钮（与下方两个次按钮分层，避免误触）
        uiGlass(ctx, cx - 92, cy - 22, 184, 34, 13, 0.78);
        ctx.save(); ctx.strokeStyle = 'rgba(49,226,200,0.75)'; ctx.lineWidth = 1;
        roundedRect(ctx, cx - 91.5, cy - 21.5, 183, 33, 13); ctx.stroke(); ctx.restore();
        text(ctx, t('resume'), cx, cy - 5, 14, '#9dffe4', 'center', '800');
        drawKeyHint(ctx, t('keyPause'), cx + 66, cy - 5); // PC 热键名：继续 = P / Esc
        // 返回首页：保留当前对局进度与本机战绩
        uiGlass(ctx, cx - 92, cy + 24, 184, 30, 12, 0.62);
        ctx.save(); ctx.strokeStyle = 'rgba(158,220,255,0.55)'; ctx.lineWidth = 1;
        roundedRect(ctx, cx - 91.5, cy + 24.5, 183, 29, 12); ctx.stroke(); ctx.restore();
        text(ctx, t('backHome'), cx, cy + 39, 13, '#c5eaff', 'center', '700');
        // 重玩游戏：与重新打开小程序同效，从 1-1 开始、所有数据初始化（老泡儿 2026-12-23）
        uiGlass(ctx, cx - 92, cy + 66, 184, 30, 12, 0.62);
        ctx.save(); ctx.strokeStyle = 'rgba(255,94,122,0.65)'; ctx.lineWidth = 1;
        roundedRect(ctx, cx - 91.5, cy + 66.5, 183, 29, 12); ctx.stroke(); ctx.restore();
        text(ctx, t('restartGame') + '  ↻', cx, cy + 81, 13, '#ff9fb0', 'center', '700');
    }
}`;
    js = replaceFunction(js, 'drawPauseOverlay', pauseNew);

    // 4h-7. 星果升级水晶棱面体（老泡儿：该改的全改了）——六边形切面 + 内部高光 + 旋转微光，跟水晶主题统一
    const fruitNew = `function drawFruit(ctx, f, time) {
    const cx = (f.x + 0.5) * CELL;
    const cy = HUD_TOP + (f.y + 0.5) * CELL + Math.sin(time * 4 + f.x) * 2;
    const colors = ['#ffdf66', '#ff8bde', '#8ef2ff'];
    const col = colors[f.kind];
    const r = CELL * 0.3;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(time * 0.8 + f.x);
    ctx.shadowColor = col; ctx.shadowBlur = 14;
    // 六边形水晶主体
    ctx.fillStyle = col;
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
        const a = Math.PI / 3 * i - Math.PI / 2;
        const px = Math.cos(a) * r, py = Math.sin(a) * r;
        if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.closePath(); ctx.fill();
    clearShadow(ctx);
    // 内部切面：三块三角高光/暗面
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    ctx.beginPath(); ctx.moveTo(0, -r); ctx.lineTo(-r * 0.86, r * 0.5); ctx.lineTo(0, 0); ctx.closePath(); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.18)';
    ctx.beginPath(); ctx.moveTo(0, -r); ctx.lineTo(r * 0.86, r * 0.5); ctx.lineTo(0, 0); ctx.closePath(); ctx.fill();
    ctx.fillStyle = 'rgba(0,0,0,0.16)';
    ctx.beginPath(); ctx.moveTo(-r * 0.86, r * 0.5); ctx.lineTo(r * 0.86, r * 0.5); ctx.lineTo(0, r); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.6)'; ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
        const a = Math.PI / 3 * i - Math.PI / 2;
        const px = Math.cos(a) * r, py = Math.sin(a) * r;
        if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.closePath(); ctx.stroke();
    ctx.restore();
}`;
    js = replaceFunction(js, 'drawFruit', fruitNew);

    // 4h-8. 生成中提示文字色统一主题青（老绿色 #8affdc → #9dffe4）
    const genAnchor = /(text\(ctx, t\('generating'\), VIEW_W \/ 2, HUD_TOP \+ MAP_ROWS \* CELL \/ 2, 18, )'#8affdc'('center', '700'\);)/;
    if (genAnchor.test(js)) js = js.replace(genAnchor, (m0, a, b) => a + "'#9dffe4'" + b);

    // 4h-9. 死路标记 ⚠ emoji → 矢量三角警示（真机 JSCore 无 emoji 字形，会出豆腐块）
    const warnAnchor = /(                ctx\.fillStyle = '#ff5d73';\r?\n                ctx\.font = '700 15px sans-serif';\r?\n                ctx\.textAlign = 'center';\r?\n                ctx\.textBaseline = 'middle';\r?\n)                ctx\.fillText\('⚠', cx, cy\);/;
    const warnNew = (m0, head) => head +
`                // 矢量三角警示（无 emoji，规避真机豆腐块）
                ctx.fillStyle = '#ff5d73';
                ctx.beginPath();
                ctx.moveTo(cx, cy - 6); ctx.lineTo(cx + 6, cy + 5); ctx.lineTo(cx - 6, cy + 5);
                ctx.closePath(); ctx.fill();
                ctx.fillStyle = '#1a0a10';
                ctx.fillRect(cx - 0.8, cy - 2, 1.6, 4.5);
                ctx.fillRect(cx - 0.8, cy + 3.2, 1.6, 1.4);`;
    if (warnAnchor.test(js)) js = js.replace(warnAnchor, warnNew);
    else console.warn('警告：死路标记 ⚠ 锚点未找到（可能已被替换）');

    // 4h-12. 迷宫规则重设计 V5（老泡儿 2026-12-22 定稿）：按 4xN → 3xN → 2xN 顺序补空场，剩余即保留双通道
    //        ① 每关随机 1~2 个死端，形态 60% 两砖通道 / 35% 三砖块 / 10% 一砖块
    //        ② 取消 2 格宽双通路预留；先定死端骨架，再按 4xN(1x2/2x2/2xN) → 3xN(1x1/1x2/1xN) → 2xN(1x1/1x2/1xN) 补砖
    //        ③ 2xN 阶段降到双排格占比 ≤28% 即收手，保留少量双通道；禁 3x3 空场、禁中字形
    //        ④ 通道不过长（连续 1 格窄通道 ≤3、单线路宽通道 ≤4），四周边路纳入全图判定且禁放砖
    //        100 seed 0 违规、0 个 3xN 空场；双排格占比 61.3% → 46.1%、四通口 12 → 3.7。
    //        玩法/数值/出生点/四角 NPC 出生区/五关配色一律不动；第 5 关固定棋盘格不动。
    const mazeGenNew = `
    function buildOpenMaze() {
        const COLS = 13, ROWS = 17;
        const rows = Array.from({ length: ROWS }, () => Array.from({ length: COLS }, () => '.').join(''));
        const player = [6, 8];
        const enemySpawns = [];
        const corners = [[0, 0], [COLS - 1, 0], [0, ROWS - 1], [COLS - 1, ROWS - 1]];
        for (const [cx, cy] of corners) {
            const band = []; // 沿两条边各取 5 格，与第5关模板同口径
            for (let dy = -5; dy <= 5; dy++) for (let dx = -5; dx <= 5; dx++) {
                const x = cx + dx, y = cy + dy;
                if (x < 0 || y < 0 || x >= COLS || y >= ROWS) continue;
                if (x === 0 || y === 0 || x === COLS - 1 || y === ROWS - 1) band.push([x, y]);
            }
            enemySpawns.push(band);
        }
        return { id: 'maze-open', name: '全空彩蛋', rows, playerSpawn: player, enemySpawns };
    }
    function generateMaze(seed, opts) {
    // 地图尺寸可配：单机不传 opts 走默认 13×17；网络版服务端传 { cols, rows } 生成大地图
    const COLS = ((opts && opts.cols) | 0) || 13, ROWS = ((opts && opts.rows) | 0) || 17;
    // 3% 彩蛋：全空无墙开阔图，直接取预写模板（同第5关做法）；只对单机标准 13×17 生效
    if (COLS === 13 && ROWS === 17 && ((seed >>> 0) % 100) < 3) return buildOpenMaze();
    // V31 原型：禁 3xN 及以上空场（任意 3x3 全空块都不允许），边路禁放砖、纳入全图判定
    const DIRS=[[1,0],[-1,0],[0,1],[0,-1]];
    // 性能：大图（26×34 / 40×40）生成时各校验函数每秒被调几千次，用扁平数组复用缓冲替代 Set 字符串 key
    const _N=COLS*ROWS, _vis=new Int32Array(_N), _vis2=new Int32Array(_N), _q=new Int32Array(_N);
    let _visGen=0, _vis2Gen=0;
    const at=(g,x,y)=>(x<0||y<0||x>=COLS||y>=ROWS)?'#':g[y][x];
    function openConnected(g){let o=0;for(let y=0;y<ROWS;y++)for(let x=0;x<COLS;x++)if(g[y][x]==='.')o++;_visGen++;let head=0,tail=0;_q[tail++]=0;_vis[0]=_visGen;let seen=1;while(head<tail){const ci=_q[head++];const cx=ci%COLS,cy=(ci-cx)/COLS;for(let d=0;d<4;d++){const nx=cx+DIRS[d][0],ny=cy+DIRS[d][1];if(nx<0||ny<0||nx>=COLS||ny>=ROWS)continue;const ni=ny*COLS+nx;if(_vis[ni]===_visGen||g[ny][nx]==='#')continue;_vis[ni]=_visGen;_q[tail++]=ni;seen++;}}return seen===o;}
    function deadEnds(g){let n=0;for(let y=0;y<ROWS;y++)for(let x=0;x<COLS;x++){if(g[y][x]!=='.')continue;let e=0;for(const[dx,dy]of DIRS){const nx=x+dx,ny=y+dy;if(nx>=0&&ny>=0&&nx<COLS&&ny<ROWS&&g[ny][nx]==='.')e++;}if(e<=1)n++;}return n;}
    function maxNarrowRun(g){let best=0;const isN=(x,y)=>((at(g,x-1,y)==='#'&&at(g,x+1,y)==='#')||(at(g,x,y-1)==='#'&&at(g,x,y+1)==='#'));_visGen++;for(let y=0;y<ROWS;y++)for(let x=0;x<COLS;x++){const si=y*COLS+x;if(g[y][x]!=='.'||_vis[si]===_visGen||!isN(x,y))continue;let head=0,tail=0;_q[tail++]=si;_vis[si]=_visGen;let size=1;while(head<tail){const ci=_q[head++];const cx=ci%COLS,cy=(ci-cx)/COLS;for(let d=0;d<4;d++){const nx=cx+DIRS[d][0],ny=cy+DIRS[d][1];if(nx<0||ny<0||nx>=COLS||ny>=ROWS)continue;const ni=ny*COLS+nx;if(_vis[ni]===_visGen||g[ny][nx]!=='.'||!isN(nx,ny))continue;_vis[ni]=_visGen;_q[tail++]=ni;size++;}}if(size>best)best=size;}return best;}
    function hasMiddleShape(g){for(let y=0;y<ROWS;y++){let r=0;for(let x=0;x<COLS;x++){if(g[y][x]==='.'&&at(g,x,y-1)==='#'&&at(g,x,y+1)==='#'){r++;if(r>=5)return true;}else r=0;}}for(let x=0;x<COLS;x++){let r=0;for(let y=0;y<ROWS;y++){if(g[y][x]==='.'&&at(g,x-1,y)==='#'&&at(g,x+1,y)==='#'){r++;if(r>=6)return true;}else r=0;}}for(let y=2;y<ROWS-2;y++){let f=true;for(let x=0;x<COLS;x++)if(g[y][x]!=='.'){f=false;break;}if(!f)continue;let u=0,d=0;for(let x=1;x<COLS-1;x++){if(g[y-1][x]==='#')u++;if(g[y+1][x]==='#')d++;}if(u>=6&&d>=6)return true;}for(let x=2;x<COLS-2;x++){let f=true;for(let y=0;y<ROWS;y++)if(g[y][x]!=='.'){f=false;break;}if(!f)continue;let l=0,r=0;for(let y=1;y<ROWS-1;y++){if(g[y][x-1]==='#')l++;if(g[y][x+1]==='#')r++;}if(l>=9&&r>=9)return true;}return false;}
    function fourWay(g){let n=0;for(let y=0;y<ROWS;y++)for(let x=0;x<COLS;x++)if(g[y][x]==='.'&&at(g,x-1,y)==='.'&&at(g,x+1,y)==='.'&&at(g,x,y-1)==='.'&&at(g,x,y+1)==='.')n++;return n;}
    function maxCorridorRun(g){let best=0;for(let w=1;w<=2;w++){for(let y=0;y+w<=ROWS;y++){let r=0;for(let x=0;x<COLS;x++){let ok=true;for(let dy=0;dy<w;dy++)if(g[y+dy][x]!=='.'){ok=false;break;}if(ok&&(at(g,x,y-1)!=='#'||at(g,x,y+w)!=='#'))ok=false;if(ok){r++;best=Math.max(best,r);}else r=0;}}for(let x=0;x+w<=COLS;x++){let r=0;for(let y=0;y<ROWS;y++){let ok=true;for(let dx=0;dx<w;dx++)if(g[y][x+dx]!=='.'){ok=false;break;}if(ok&&(at(g,x-1,y)!=='#'||at(g,x+w,y)!=='#'))ok=false;if(ok){r++;best=Math.max(best,r);}else r=0;}}}return best;}
    function open2x2(g){let n=0;for(let y=0;y<ROWS-1;y++)for(let x=0;x<COLS-1;x++)if(g[y][x]==='.'&&g[y][x+1]==='.'&&g[y+1][x]==='.'&&g[y+1][x+1]==='.')n++;return n;}
    // 3x3 全空块个数 = 3xN / 4xN / 更大空场的充要指标
    function big3(g){let n=0,spots=[];for(let y=0;y<ROWS-2;y++)for(let x=0;x<COLS-2;x++){let ok=true;for(let dy=0;dy<3&&ok;dy++)for(let dx=0;dx<3;dx++)if(g[y+dy][x+dx]!=='.'){ok=false;break;}if(ok){n++;spots.push([x,y]);}}return {n,spots};}
    function blobOk(g){_visGen++;for(let y=1;y<ROWS-1;y++)for(let x=1;x<COLS-1;x++){const si=y*COLS+x;if(g[y][x]!=='#'||_vis[si]===_visGen)continue;let head=0,tail=0;_q[tail++]=si;_vis[si]=_visGen;let size=1,mnx=x,mxx=x,mny=y,mxy=y;while(head<tail){const ci=_q[head++];const cx=ci%COLS,cy=(ci-cx)/COLS;if(cx<mnx)mnx=cx;if(cx>mxx)mxx=cx;if(cy<mny)mny=cy;if(cy>mxy)mxy=cy;for(let d=0;d<4;d++){const nx=cx+DIRS[d][0],ny=cy+DIRS[d][1];if(nx<1||ny<1||nx>COLS-2||ny>ROWS-2)continue;const ni=ny*COLS+nx;if(_vis[ni]===_visGen||g[ny][nx]!=='#')continue;_vis[ni]=_visGen;_q[tail++]=ni;size++;}}if(size>8||(mxx-mnx+1)>5||(mxy-mny+1)>5)return false;}return true;}
    // 主走廊位置按地图中心算（13×17 时 = 原写死的 7 / 5），大地图同样落在正中
    function makeCorridor(rng){const c=new Set(),len=5+rng.int(4),width=2;if(rng.int(2)===0){const cy=Math.floor(ROWS/2)-1+rng.int(2),sx=2+rng.int(COLS-2-len);for(let x=sx;x<sx+len;x++)for(let w=0;w<width;w++)c.add(x+','+(cy+w));}else{const cx=Math.floor(COLS/2)-1+rng.int(2),sy=3+rng.int(ROWS-4-len);for(let y=sy;y<sy+len;y++)for(let w=0;w<width;w++)c.add((cx+w)+','+y);}return c;}
    // 连续 w 行/列全空的带数（4xN / 3xN / 2xN 空场）
    function wideSpots(g,w){const out=[];for(let y=0;y+w<=ROWS;y++)for(let x=0;x<COLS;x++){let ok=true;for(let dy=0;dy<w&&ok;dy++)if(g[y+dy][x]!=='.')ok=false;if(ok)out.push([x,y,0]);}for(let x=0;x+w<=COLS;x++)for(let y=0;y<ROWS;y++){let ok=true;for(let dx=0;dx<w&&ok;dx++)if(g[y][x+dx]!=='.')ok=false;if(ok)out.push([x,y,1]);}return out;}
    function doubleRatio(g){_visGen++;let o=0,d=0;for(let y=0;y<ROWS;y++)for(let x=0;x<COLS;x++)if(g[y][x]==='.'){o++;if(x+1<COLS&&y+1<ROWS&&g[y][x+1]==='.'&&g[y+1][x]==='.'&&g[y+1][x+1]==='.'){const a=y*COLS+x,b=a+1,c=a+COLS,e=c+1;if(_vis[a]!==_visGen){_vis[a]=_visGen;d++;}if(_vis[b]!==_visGen){_vis[b]=_visGen;d++;}if(_vis[c]!==_visGen){_vis[c]=_visGen;d++;}if(_vis[e]!==_visGen){_vis[e]=_visGen;d++;}}}return o?d/o:0;}

    // 错位墙：任意 2x2 内恰好 2 块墙且对角分布（#./.# 或 .#/#.）
    function diagWall(g){let n=0;for(let y=0;y<ROWS-1;y++)for(let x=0;x<COLS-1;x++){
      const a=(g[y][x]==='#')?1:0,b=(g[y][x+1]==='#')?1:0,c=(g[y+1][x]==='#')?1:0,d=(g[y+1][x+1]==='#')?1:0;
      if(a+b+c+d===2&&a===d&&b===c)n++;
    }return n;}
    // 1 格 T 字出口：内圈空格有 >=3 个空邻，却不属于任何 2x2 全空块（出口宽度仅 1 格）
    function in2x2(g,x,y){for(let dy=-1;dy<=0;dy++)for(let dx=-1;dx<=0;dx++){
      const ox=x+dx,oy=y+dy;if(ox<0||oy<0||ox+1>=COLS||oy+1>=ROWS)continue;
      if(g[oy][ox]==='.'&&g[oy][ox+1]==='.'&&g[oy+1][ox]==='.'&&g[oy+1][ox+1]==='.')return true;
    }return false;}
    function tinyJunction(g){let n=0;for(let y=1;y<ROWS-1;y++)for(let x=1;x<COLS-1;x++){
      if(g[y][x]!=='.'||in2x2(g,x,y))continue;
      let e=0;for(const[dx,dy]of DIRS)if(at(g,x+dx,y+dy)==='.')e++;
      if(e>=3)n++;
    }return n;}
    // 相邻拐角连成串 ≤2
    function maxCornerChain(g){_visGen++;const cg=_visGen;_vis2Gen++;let best=0;for(let y=0;y<ROWS;y++)for(let x=0;x<COLS;x++){if(g[y][x]!=='.')continue;const u=at(g,x,y-1)==='.',dn=at(g,x,y+1)==='.',l=at(g,x-1,y)==='.',r=at(g,x+1,y)==='.';const n=(u?1:0)+(dn?1:0)+(l?1:0)+(r?1:0);if(n===2&&((l||r)&&(u||dn)))_vis[y*COLS+x]=cg;}for(let y=0;y<ROWS;y++)for(let x=0;x<COLS;x++){const si=y*COLS+x;if(_vis[si]!==cg||_vis2[si]===_vis2Gen)continue;let head=0,tail=0;_q[tail++]=si;_vis2[si]=_vis2Gen;let size=1;while(head<tail){const ci=_q[head++];const cx=ci%COLS,cy=(ci-cx)/COLS;for(let d=0;d<4;d++){const nx=cx+DIRS[d][0],ny=cy+DIRS[d][1];if(nx<0||ny<0||nx>=COLS||ny>=ROWS)continue;const ni=ny*COLS+nx;if(_vis[ni]!==cg||_vis2[ni]===_vis2Gen)continue;_vis2[ni]=_vis2Gen;_q[tail++]=ni;size++;}}if(size>best)best=size;}return best;}
    // 图12 病灶：孤空死端 S 挂在岔路口 A（A 出口≥3）上 → S 是孤零零 1 格，难拐进去打头
    // 图13 好死路：A 只有 2 出口（S + 通道），那是标准 2 格死端，不动
    function loneOpenCells(g){const out=new Set();for(let y=0;y<ROWS-1;y++)for(let x=0;x<COLS-1;x++){
      let cnt=0,ox=-1,oy=-1;for(let dy=0;dy<2;dy++)for(let dx=0;dx<2;dx++)if(g[y+dy][x+dx]==='.'){cnt++;ox=x+dx;oy=y+dy;}
      if(cnt===1)out.add(ox+','+oy);
    }return out;}
    function hasLoneDead(g){for(let y=0;y<ROWS-1;y++)for(let x=0;x<COLS-1;x++){let cnt=0,ox=-1,oy=-1;for(let dy=0;dy<2;dy++)for(let dx=0;dx<2;dx++)if(g[y+dy][x+dx]==='.'){cnt++;ox=x+dx;oy=y+dy;}if(cnt===1){let e=0;if(at(g,ox+1,oy)==='.')e++;if(at(g,ox-1,oy)==='.')e++;if(at(g,ox,oy+1)==='.')e++;if(at(g,ox,oy-1)==='.')e++;if(e<=1)return true;}}return false;}
    // 死端入口岔口化：死端尽头 S 的唯一空邻 A 若有 >=3 出口，S 就是孤零零挂在岔口上，玩家拐不进去打不了头
    // 老泡儿定策（2026-12-22）：只有「孤零零一格」挂岔口才是病灶；2格通道挂岔口是完美死端，不消灭
    // 一次遍历统计：死端尽头 S（出口1）沿唯一路走，[1,2,2]=标准2格死端，[1,3]/[1,4]=孤零零挂岔口
    function deadStats(g){let dj=0,d2=0;for(let y=0;y<ROWS;y++)for(let x=0;x<COLS;x++){
      if(g[y][x]!=='.')continue;const e0=DIRS.filter(([dx,dy])=>at(g,x+dx,y+dy)==='.');if(e0.length!==1)continue;
      const[dx,dy]=e0[0];const ax=x+dx,ay=y+dy;const e1=DIRS.filter(([ex,ey])=>at(g,ax+ex,ay+ey)==='.');
      if(e1.length>=3){dj++;continue;}
      // e1==2：继续走一步到 A，看 A 出口数
      let nx=-1,ny=-1;
      for(const[ex,ey]of e1){if(ax+ex===x&&ay+ey===y)continue;nx=ax+ex;ny=ay+ey;break;}
      if(nx<0)continue;
      const e2=DIRS.filter(([ex,ey])=>at(g,nx+ex,ny+ey)==='.');
      if(e2.length===2)d2++;
    }return {dj,d2};}
    // 老泡儿 2026-12-22 新规：死端纵深≥6 且带拐弯 → 禁止；直通道 6/7 格允许。
    // 从死端尽头 S 沿唯一路走到岔口/尽头，steps = 走出的格数，len = steps+1（龙头算1格）。
    // 统计拐弯次数，len>=6 且 turns>=1 判违规。
    function deadLongBent(g){
      for(let y=0;y<ROWS;y++)for(let x=0;x<COLS;x++){
        if(g[y][x]!=='.')continue;
        const e0=DIRS.filter(([dx,dy])=>at(g,x+dx,y+dy)==='.');
        if(e0.length!==1)continue;
        let cx=x,cy=y,prev=null,steps=0,turns=0;
        while(steps<20){
          const es=DIRS.filter(([dx,dy])=>at(g,cx+dx,cy+dy)==='.'&&!(prev&&cx+dx===cx-prev[0]&&cy+dy===cy-prev[1]));
          if(es.length!==1)break;
          const[dx,dy]=es[0];
          if(prev&&!(prev[0]===dx&&prev[1]===dy))turns++;
          prev=[dx,dy];cx+=dx;cy+=dy;steps++;
          const en=DIRS.filter(([ex,ey])=>at(g,cx+ex,cy+ey)==='.');
          if(en.length>=3)break;
        }
        if(steps+1>=6&&turns>=1)return true;
      }
      return false;
    }
    function deadJunction(g){return deadStats(g).dj;}
    function deadLen2(g){return deadStats(g).d2;}
    function fixDeadJunction(g){
      // 老泡儿 2026-12-22：一格死端的根病是「拐进去就撞头，没开炮时间」。
      // 死端尽头 S 的唯一邻 A 若出口>=3（岔口），S 就是一格死端。
      // 修法：堵掉 A 的多余出口，让 A 变回通道格（出口2），玩家拐进去有 A→B 一段开炮通道。
      // 收敛放宽：堵一个出口常冒新 dj，只要求 dj 不增、连通、死端数守住，多轮收敛（guard 加到 12）。
      const valid=()=>openConnected(g)&&deadEnds(g)>=1&&deadEnds(g)<=targetDead&&big3(g).n===0
        &&!hasMiddleShape(g)&&!hasLoneDead(g);
      for(let guard=0;guard<12;guard++){
        if(bigMapDeadline&&Date.now()>bigMapDeadline)return false;
        const djNow=deadJunction(g);
        if(djNow===0)return true;
        let did=false;
        for(let y=0;y<ROWS-1&&!did;y++)for(let x=0;x<COLS-1&&!did;x++){
          if(g[y][x]!=='.')continue;
          const sn=DIRS.filter(([dx,dy])=>at(g,x+dx,y+dy)==='.');
          if(sn.length!==1)continue;
          const ax=x+sn[0][0],ay=y+sn[0][1];
          const an=DIRS.filter(([dx,dy])=>at(g,ax+dx,ay+dy)==='.');
          if(an.length<3)continue;
          // 堵 A 的多余出口：让 A 从岔口退回通道格，给死端留出开炮缓冲
          for(const[dx,dy]of an){
            const bx=ax+dx,by=ay+dy;
            if(bx===x&&by===y)continue;
            if(bx<1||by<1||bx>COLS-2||by>ROWS-2||g[by][bx]!=='.')continue;
            g[by][bx]='#';
            const after=DIRS.filter(([ex,ey])=>at(g,ax+ex,ay+ey)==='.');
            if(after.length<an.length&&valid()&&deadJunction(g)<=djNow){did=true;break;}
            g[by][bx]='.';
          }
          if(!did && x>=1 && x<=COLS-2 && y>=1 && y<=ROWS-2){
            // A 的多余出口全在边路（禁放砖）→ 拆 S 旁边一块墙让 S 变通路，A 出口降回 2
            for(const[dx,dy]of DIRS){
              const wx=x+dx,wy=y+dy;
              if(wx<1||wy<1||wx>COLS-2||wy>ROWS-2||g[wy][wx]!=='#')continue;
              g[wy][wx]='.';
              if(valid()&&doubleRatio(g)<=dblTarget+0.005&&maxNarrowRun(g)<=3&&maxCorridorRun(g)<=4&&maxCornerChain(g)<=2&&deadJunction(g)<=djNow){did=true;break;}
              g[wy][wx]='#';
            }
          }
        }
        if(!did)return false;
      }
      return deadJunction(g)===0;
    }
    function fixLoneOpen(g){
      // 老泡儿图14：孤空尽头 S 是 1 格死端 → 补砖消掉（补一块不行补两块）
      // 只动内圈，守住全连通/死端1~2/空场/双排/中字形/窄通道/单线路/拐角
      const valid=()=>openConnected(g)&&deadEnds(g)>=1&&deadEnds(g)<=2&&big3(g).n===0
        &&doubleRatio(g)<=dblTarget+0.005&&!hasMiddleShape(g)&&maxNarrowRun(g)<=3
        &&maxCorridorRun(g)<=4&&maxCornerChain(g)<=2;
      const badCells=()=>{const bad=new Set();for(const k of loneOpenCells(g)){const[x,y]=k.split(',').map(Number);let e=0;for(const[dx,dy]of DIRS)if(at(g,x+dx,y+dy)==='.')e++;if(e<=1)bad.add(k);}return bad;};
      for(let guard=0;guard<48;guard++){
        if(bigMapDeadline&&Date.now()>bigMapDeadline)return false;
        const bad=badCells();if(!bad.size)return true;
        let did=false;
        for(const k of bad){
          const[sx,sy]=k.split(',').map(Number);
          const cand=new Set();
          for(const[dx,dy]of DIRS){const ax=sx+dx,ay=sy+dy;
            if(at(g,ax,ay)!=='.')continue;
            if(ax>=1&&ay>=1&&ax<=COLS-2&&ay<=ROWS-2)cand.add(ax+','+ay);
            for(const[ex,ey]of DIRS){const bx=ax+ex,by=ay+ey;
              if(at(g,bx,by)==='.'&&!(bx===sx&&by===sy)&&bx>=1&&by>=1&&bx<=COLS-2&&by<=ROWS-2)cand.add(bx+','+by);}
          }
          const list=Array.from(cand);
          for(const ck of list){const[bx,by]=ck.split(',').map(Number);g[by][bx]='#';
            if(valid()){did=true;break;}g[by][bx]='.';}
          if(did)break;
          outer2: for(let i=0;i<list.length;i++)for(let j=i+1;j<list.length;j++){
            const[b1x,b1y]=list[i].split(',').map(Number),[b2x,b2y]=list[j].split(',').map(Number);
            g[b1y][b1x]='#';g[b2y][b2x]='#';
            if(valid()){did=true;break outer2;}
            g[b1y][b1x]='.';g[b2y][b2x]='.';
          }
          if(did)break;
        }
        if(!did)return false;
      }
      return true;
    }
    const BRICKS=[[1,1],[1,2],[2,1],[2,2],[1,3],[3,1],[1,4],[4,1],[2,3],[3,2]];

      function genOnce(seed,relax,targetDead) {
      const rng=new MazeRng(((seed>>>0)||1)^0x5bf03635);
      // 大地图（网络版/中图/大图）单候选时间闸：13×17 单机不设闸，行为/随机序列与原来逐字节一致
      // 大图优化后单候选约 1~3 秒，单候选给 5 秒、整张图总预算 9 秒（_genEnd），避免旧版 8 候选×2 秒全超时空转十几秒
      bigMapDeadline=(COLS===13&&ROWS===17)?0:Math.min(Date.now()+5000,_genEnd);
      // —— 老泡儿定策：2格死端是主力，候选池优先挑 deadLen2 多的图 ——
      // ① 只建 2 格通道死端 / 3 砖块死端，不建 1 格孤零零死端
      // ② 候选池按「完美2格死端数」排序（dj=0 是孤空挂岔，必须清）
      const pickKind=()=>{const r=rng.next();return r<0.75?'corridor2':'block3';};
      const dblTarget=0.10+((seed>>>0)%21)/100-0.015;
      const g=Array.from({length:ROWS},()=>Array(COLS).fill('.'));
      const corridor=makeCorridor(rng);
      // ① 老泡儿 2026-12-22 硬杠杠：开图先按概率布局死端，且死端必须有开炮进深。
      //   NPC 卡在死端被一节节打，最后剩头在尽头，玩家要用子弹打头拿高分。
      //   一格死端拐进去撞头没开炮机会；2~4 格盲巷有缓冲。盲巷 = S(尽头) + 2~4 格通道，
      //   通道两侧全墙（每格出口=2），巷口接开阔区。这样 dj 天生为 0，不用事后修。
      let placedDead=0;
      const order=[];for(let y=1;y<ROWS-1;y++)for(let x=1;x<COLS-1;x++)order.push([x,y]);
      for(let i=order.length-1;i>0;i--){const j=rng.int(i+1);const t=order[i];order[i]=order[j];order[j]=t;}
      const deadKinds=[];
      // 后续每步相对前一步的方向（旋转量：0=直行,1=右转,-1=左转），相对初始 dx,dy。
      // 龙头→标2 固定直行（cells[0] 恒为 0），标3/标4 可拐（老泡儿铁律）。
      const DEAD_SHAPES=[
        {kind:'dead2', turns:[0]},           // 龙头→标2 封口
        {kind:'T3',    turns:[0,0]},         // →标3 岔口
        {kind:'T4',    turns:[0,0,0]},       // →标4 岔口
        {kind:'L4',    turns:[0,0,1]}        // →标4 处右转继续
      ];
      for(let step=0;step<targetDead;step++){
        const h=(((seed>>>0)^Math.imul(step+1,0x9e3779b9))>>>0);
        const roll=((h>>>8)%1000)/1000;
        const shape=DEAD_SHAPES[Math.floor(roll*DEAD_SHAPES.length)%DEAD_SHAPES.length];
        deadKinds.push(shape.kind);
        let built=false;
        outer2: for(const[sx,sy]of order){
          if(corridor.has(sx+','+sy))continue;
          if(g[sy][sx]!=='.')continue;
          for(const[dx,dy]of DIRS){
            const path=[[sx,sy]];let ok=true,cdir=[dx,dy];
            for(const turn of shape.turns){
              if(turn===1)cdir=[-cdir[1],cdir[0]];      // 右转
              else if(turn===-1)cdir=[cdir[1],-cdir[0]];// 左转
              const cx=path[path.length-1][0]+cdir[0],cy=path[path.length-1][1]+cdir[1];
              if(cx<1||cy<1||cx>COLS-2||cy>ROWS-2||g[cy][cx]!=='.'||corridor.has(cx+','+cy)){ok=false;break;}
              path.push([cx,cy]);
            }
            if(!ok)continue;
            // 堵墙：龙头三邻 + 路径每格的侧向（末格留通路，让岔口/拐弯自然形成）
            const walls=new Set();
            for(const[ex,ey]of DIRS){
              if(ex===dx&&ey===dy)continue;
              const nx=sx+ex,ny=sy+ey;
              if(nx<1||ny<1||nx>COLS-2||ny>ROWS-2){ok=false;break;}
              if(g[ny][nx]==='.')walls.add(nx+','+ny);
            }
            if(!ok)continue;
            const keep=new Set(path.map(p=>p[0]+','+p[1]));
            for(let i=1;i<path.length;i++){
              if(i===path.length-1&&shape.kind!=='dead2')continue; // 末格留岔口/拐弯通路
              const[cx,cy]=path[i];
              for(const[ex,ey]of DIRS){
                const nx=cx+ex,ny=cy+ey;
                if(nx<1||ny<1||nx>COLS-2||ny>ROWS-2){ok=false;break;}
                if(g[ny][nx]==='.'&&!keep.has(nx+','+ny))walls.add(nx+','+ny);
              }
            }
            if(!ok)continue;
            for(const k of walls){const[wx,wy]=k.split(',').map(Number);g[wy][wx]='#';}
            if(deadEnds(g)===placedDead+1&&openConnected(g)&&!hasMiddleShape(g)&&!hasLoneDead(g)){
              placedDead++;built=true;break outer2;
            }
            for(const k of walls){const[wx,wy]=k.split(',').map(Number);g[wy][wx]='.';}
          }
        }
        if(!built){
          // 兜底：内圈找不到位置，沿用老骨架建 2 格死端
          for(const[x,y]of order){
            if(corridor.has(x+','+y))continue;
            const wallDirs=DIRS.filter(([dx,dy])=>at(g,x+dx,y+dy)==='#');
            if(wallDirs.length!==1)continue;
            const openDirs=DIRS.filter(([dx,dy])=>at(g,x+dx,y+dy)==='.');
            if(openDirs.length!==3)continue;
            const keepDir=openDirs[rng.int(openDirs.length)];
            const added=[];let good=true;
            for(const d of openDirs){if(d===keepDir)continue;const nx=x+d[0],ny=y+d[1];if(nx<1||ny<1||nx>COLS-2||ny>ROWS-2||corridor.has(nx+','+ny)){good=false;break;}g[ny][nx]='#';added.push([nx,ny]);}
            if(good&&deadEnds(g)===placedDead+1&&openConnected(g)&&!hasMiddleShape(g)){placedDead++;deadKinds.push('dead2');break;}
            for(const[ax,ay]of added)g[ay][ax]='.';
          }
        }
      }
      if(!placedDead)g[1][3]='#';
      // 大地图兜底分支不查孤空死端：死端摆完已带孤空死端/死端数超标的候选直接判废换下一个，
      // 别让补砖阶段在必败状态里空转（26×34 实测某个 seed 单候选能磨 38 秒）
      if(bigMapDeadline){
        const _de=deadEnds(g);
        if(_de<1||_de>targetDead||hasLoneDead(g)){
          return {g,deadKinds,relax,targetDead,big3:big3(g).n,diag:diagWall(g),tiny:tinyJunction(g),dbl:1,conn:false,dead:_de,mid:hasMiddleShape(g),neck:0,run:0,blob:false,dj:1,d2:0,lone:true,longBent:false};
        }
      }
      // ② 按老泡儿顺序补空场：4xN → 3xN → 2xN，剩余即保留的双通道
      // 性能：大图每次放砖要试上千次，基线值（放砖前）缓存到 _base，放砖成功后失效；先判便宜的否决项再跑 BFS
      let _base=null;
      const fitAndScore=(cells,mode)=>{
        for(const[x,y]of cells){if(x<1||x>COLS-2||y<1||y>ROWS-2||g[y][x]!=='.')return null;}
        if(!_base)_base={b0:big3(g).n,w0:wideSpots(g,4).length,o20:open2x2(g),fw0:fourWay(g),dr0:doubleRatio(g),dg0:diagWall(g)};
        const B=_base;
        for(const[x,y]of cells)g[y][x]='#';
        const revert=()=>{for(const[x,y]of cells)g[y][x]='.';return null;};
        if(mode===4){if(!(wideSpots(g,4).length<B.w0))return revert();}
        else if(mode===3){if(!(big3(g).n<B.b0))return revert();}
        else{if(big3(g).n>B.b0)return revert();if(!(doubleRatio(g)<B.dr0))return revert();}
        const de=deadEnds(g);
        if(de<1||de>targetDead)return revert();
        if(hasLoneDead(g))return revert();
        if(hasMiddleShape(g))return revert();
        if(!openConnected(g))return revert();
        if(fourWay(g)>(relax?B.fw0+2:B.fw0))return revert();
        if(open2x2(g)>B.o20)return revert();
        if(diagWall(g)>B.dg0)return revert();
        if(maxNarrowRun(g)>3)return revert();
        if(maxCorridorRun(g)>(relax?5:4))return revert();
        if(!relax&&!blobOk(g))return revert();
        if(maxCornerChain(g)>2)return revert();
        _base=null;
        return true;
      };
      const pool4=[[1,2],[2,2],[2,3],[2,4],[4,2]];     // 4xN：1x2 / 2x2 / 2xN
      const poolN=[[1,1],[1,2],[2,1],[1,3],[3,1],[1,4],[4,1]]; // 3xN / 2xN：1x1 / 1x2 / 1xN（横竖排列）
      let walls=0;
      const wallCap=Math.round((COLS-2)*(ROWS-2)*0.533)+rng.int(8); // 墙数上限按内圈面积等比缩放（13×17 = 88）
      const fillStage=(mode,pool,goal)=>{
        for(let iter=0;iter<320;iter++){
          if(walls>=wallCap||goal())break;
          if(bigMapDeadline&&Date.now()>bigMapDeadline)break;
          let spots=mode===4?wideSpots(g,4).filter(s=>s[2]===0):mode===3?big3(g).spots.map(s=>[s[0],s[1],0]):[];
          if(mode===2){spots=[];for(let y=0;y<ROWS-1;y++)for(let x=0;x<COLS-1;x++)if(g[y][x]==='.'&&g[y][x+1]==='.'&&g[y+1][x]==='.'&&g[y+1][x+1]==='.')spots.push([x,y,0]);}
          if(!spots.length)break;
          for(let i=spots.length-1;i>0;i--){const j=rng.int(i+1);const t=spots[i];spots[i]=spots[j];spots[j]=t;}
          let done=false;
          for(const[sx,sy,dir]of spots){
            const cands=pool.slice();for(let i=cands.length-1;i>0;i--){const j=rng.int(i+1);const t=cands[i];cands[i]=cands[j];cands[j]=t;}
            for(const[bw,bh]of cands){
              let ox,oy;
              if(dir===0){ox=sx+rng.int(Math.min(bw,3));oy=sy+1-bh+rng.int(bh);}
              else{ox=sx+1-bw+rng.int(bw);oy=sy+rng.int(Math.min(bh,3));}
              const cells=[];let good=true;
              for(let dy=0;dy<bh;dy++)for(let dx=0;dx<bw;dx++){const x=ox+dx,y=oy+dy;if(x<1||x>COLS-2||y<1||y>ROWS-2||g[y][x]!=='.'){good=false;break;}cells.push([x,y]);}
              if(!good)continue;
              if(fitAndScore(cells,mode)!==null){walls+=cells.length;done=true;break;}
            }
            if(done)break;
          }
          if(!done)break;
        }
      };
      // 边路 3x3 空场兜底：边路禁放砖，只能在内圈贴边补砖消除
      const clearBig3=()=>{
        for(let iter=0;iter<160;iter++){
          const sp=big3(g).spots;
          if(!sp.length||walls>=wallCap)break;
          if(bigMapDeadline&&Date.now()>bigMapDeadline)break;
          let doneE=false;
          for(const[sx,sy]of sp){
            const cands=poolN.slice();for(let i=cands.length-1;i>0;i--){const j=rng.int(i+1);const t=cands[i];cands[i]=cands[j];cands[j]=t;}
            for(const[bw,bh]of cands){
              const ox=sx+1-bw+1+rng.int(Math.min(bw,3)),oy=sy+1-bh+1+rng.int(Math.min(bh,3));
              const cells=[];let good=true;
              for(let dy=0;dy<bh;dy++)for(let dx=0;dx<bw;dx++){const x=ox+dx,y=oy+dy;if(x<1||x>COLS-2||y<1||y>ROWS-2||g[y][x]!=='.'){good=false;break;}cells.push([x,y]);}
              if(!good)continue;
              if(fitAndScore(cells,3)!==null){walls+=cells.length;doneE=true;break;}
            }
            if(doneE)break;
          }
          if(!doneE)break;
        }
      };
      clearBig3();
      fillStage(4,pool4,()=>wideSpots(g,4).length===0);
      fillStage(3,poolN,()=>big3(g).n===0);
      fillStage(2,poolN,()=>doubleRatio(g)<=dblTarget);
      // 精修：1x1 单砖逐格拆剩余双排空块（大砖塞不进的角落用单砖收）
      const finish2x2=()=>{
        for(let iter=0;iter<600;iter++){
          if(walls>=wallCap||doubleRatio(g)<=dblTarget)break;
          if(bigMapDeadline&&Date.now()>bigMapDeadline)break;
          const spots=[];
          for(let y=0;y<ROWS-1;y++)for(let x=0;x<COLS-1;x++)
            if(g[y][x]==='.'&&g[y][x+1]==='.'&&g[y+1][x]==='.'&&g[y+1][x+1]==='.')spots.push([x,y]);
          if(!spots.length)break;
          for(let i=spots.length-1;i>0;i--){const j=rng.int(i+1);const t=spots[i];spots[i]=spots[j];spots[j]=t;}
          let doneF=false;
          for(const[sx,sy]of spots){
            const quads=[[sx,sy],[sx+1,sy],[sx,sy+1],[sx+1,sy+1]];
            for(let i=quads.length-1;i>0;i--){const j=rng.int(i+1);const t=quads[i];quads[i]=quads[j];quads[j]=t;}
            for(const[x,y]of quads){
              if(x<1||x>COLS-2||y<1||y>ROWS-2||g[y][x]!=='.')continue;
              if(fitAndScore([[x,y]],2)!==null){walls++;doneF=true;break;}
              // 墙回退：先撤掉邻近 1 块墙腾出空间，再试放 2 块砖（净增 1 墙）
              const near=DIRS.map(([dx,dy])=>[x+dx,y+dy]).filter(([nx,ny])=>nx>=1&&nx<=COLS-2&&ny>=1&&ny<=ROWS-2&&g[ny][nx]==='#');
              for(const[nx,ny]of near){
                _base=null; g[ny][nx]='.';
                const res=fitAndScore([[x,y],[nx,ny]],2);
                if(res!==null){walls++;doneF=true;break;}
                g[ny][nx]='#'; _base=null;
              }
              if(doneF)break;
            }
            if(doneF)break;
          }
          if(!doneF)break;
        }
      };
      finish2x2();
      clearBig3();
      // 老泡儿硬杠杠：先清孤空死端，再清挂岔口死端（两者都可能互相制造，兜底各跑一次）
      fixLoneOpen(g);
      fixDeadJunction(g);
      return {g,deadKinds,relax,targetDead,big3:big3(g).n,diag:diagWall(g),tiny:tinyJunction(g),dbl:doubleRatio(g),conn:openConnected(g),dead:deadEnds(g),mid:hasMiddleShape(g),neck:maxNarrowRun(g),run:maxCorridorRun(g),blob:blobOk(g),dj:deadJunction(g),d2:deadLen2(g),lone:hasLoneDead(g),longBent:deadLongBent(g)};
    }

      // 每关随机 1~2 个死端 + 10%~30% 双排收手线（由 seed 确定）
      const targetDead = 1 + ((seed >>> 0) % 2);
      const dblTarget = 0.10 + ((seed >>> 0) % 21) / 100;
      var best_r = null, fallback_r = null, bigMapDeadline = 0;
      // 大图：整张图总预算 9 秒、最多 4 个候选（13×17 维持 8 候选、无闸，逐字节不变）
      const _isBig = !(COLS===13&&ROWS===17), _genEnd = Date.now()+9000;
      // 16 候选：死端岔口化残留靠候选池挑 dj=0 的图；24 候选残留数不降（那几个 seed 的候选池里就没 dj=0 图），回退省时间
      const _maxA = _isBig ? 4 : 8;
      for (var a = 0; a < _maxA; a++) {
        if (_isBig && a > 0 && Date.now() >= _genEnd) break;
        var r = genOnce(((seed + a * 1013904223) >>> 0), a < 4 ? 0 : 1, targetDead);
        // 老泡儿硬杠杠：dj=0（有开炮进深）是铁律；双排比不在候选阶段卡（交给 post 补砖循环压），
        // 让第一个 dj=0 的候选立刻收工，把生成速度从 8 秒压回毫秒级。
        // 老泡儿硬杠杠：尽头出来第一步必须是通道格（dj=0），保证开炮缓冲；
        // T型变体岔口在标3（第二步），标2仍是通道格，也满足 dj=0。
        var ok = r.dj === 0 && r.big3 === 0 && r.conn && r.dead >= 1 && r.dead <= targetDead && !r.mid && r.neck <= 3 && r.run <= 4 && r.blob && !r.longBent;
        if (ok) {
          // 全部 dj=0：挑双排比低的，其次 d2 多的（标准2格死端），窄通道达标优先
          if (!best_r || r.dbl < best_r.dbl || (r.dbl === best_r.dbl && r.d2 > best_r.d2)) best_r = r;
          // 老泡儿硬杠杠：dj=0 + 规整合规立即收工；双排比交给 post 补砖循环压
          break;
        } else if (!fallback_r || (r.dj < fallback_r.dj) || (r.dj === fallback_r.dj && r.dbl < fallback_r.dbl) || (r.dj === fallback_r.dj && r.dbl === fallback_r.dbl && r.d2 > fallback_r.d2)) fallback_r = r;
      }
      if (!best_r) best_r = fallback_r;
      var rows = best_r.g.map(function(r){return r.join('');});
      function gAt(g,x,y){return at(g,x,y);}
      function postConn(g){var seen=new Set(['0,0']),q=[[0,0]];for(var h=0;h<q.length;h++){var x=q[h][0],y=q[h][1];for(var d=0;d<4;d++){var ax=x+DIRS[d][0],ay=y+DIRS[d][1];if(ax<0||ay<0||ax>=COLS||ay>=ROWS)continue;var k=ax+','+ay;if(seen.has(k)||g[ay][ax]==='#')continue;seen.add(k);q.push([ax,ay]);}}var o=0;for(var y2=0;y2<ROWS;y2++)for(var x2=0;x2<COLS;x2++)if(g[y2][x2]==='.')o++;return seen.size===o;}
      function postDead(g){var n=0;for(var y=0;y<ROWS;y++)for(var x=0;x<COLS;x++){if(g[y][x]!=='.')continue;var e=0;for(var d=0;d<4;d++){var ax=x+DIRS[d][0],ay=y+DIRS[d][1];if(at(g,ax,ay)==='.')e++;}if(e<=1)n++;}return n;}
      function postLoneOpen(g){var out=new Set();for(var y=0;y<ROWS-1;y++)for(var x=0;x<COLS-1;x++){var cnt=0,ox=-1,oy=-1;for(var dy=0;dy<2;dy++)for(var dx=0;dx<2;dx++)if(g[y+dy][x+dx]==='.'){cnt++;ox=x+dx;oy=y+dy;}if(cnt===1)out.add(ox+','+oy);}return out;}
      function postHasLoneDead(g){for(var k of postLoneOpen(g)){var p=k.split(',').map(Number),e=0;for(var d=0;d<4;d++)if(at(g,p[0]+DIRS[d][0],p[1]+DIRS[d][1])==='.')e++;if(e<=1)return true;}return false;}
      // ===== 图10 红框禁墙：死端入口前的 2x2 3空1墙，直接拆掉那块孤砖 =====
      // 只拆边路以外、且拆后 0 个 3x3 空场、死端 1~2、双排不超本关目标、不破连通的孤砖
      for(var p=0;p<4;p++){
        var changed=false;
        for(var y=0;y<ROWS-1&&!changed;y++)for(var x=0;x<COLS-1&&!changed;x++){
          var wCount=0,bx=-1,by=-1;
          for(var dy=0;dy<2;dy++)for(var dx=0;dx<2;dx++){
            if(best_r.g[y+dy][x+dx]==='#'){wCount++;bx=x+dx;by=y+dy;}
          }
          if(wCount!==1||bx<1||bx>COLS-2||by<1||by>ROWS-2)continue;
          best_r.g[by][bx]='.';
          if(big3(best_r.g).n===0&&postDead(best_r.g)>=1&&postDead(best_r.g)<=2
             &&postConn(best_r.g)&&doubleRatio(best_r.g)<=dblTarget+0.06&&!postHasLoneDead(best_r.g)
             &&maxCornerChain(best_r.g)<=2&&!deadLongBent(best_r.g)){changed=true;}
          else best_r.g[by][bx]='#';
        }
        if(!changed)break;
      }
      // ===== 长窄走廊保险丝：两侧夹墙的 1 格窄走廊连续超 7 格，从中间拆一块墙变通路 =====
      // 老泡儿口径：图11 这种竖着 4 格算 4 格，不超 7 不动；只管 >7 的，拆完让两侧分段都 <7
      // 拆墙只动内圈，且守住 0 个 3x3 空场、死端 1~2、双排不超本关目标、禁中字形、窄通道≤3、单线路≤4、全连通
      function postMid(g){for(let yy=0;yy<ROWS;yy++){let r=0;for(let xx=0;xx<COLS;xx++){if(g[yy][xx]==='.'&&at(g,xx,yy-1)==='#'&&at(g,xx,yy+1)==='#'){r++;if(r>=5)return true;}else r=0;}}for(let xx=0;xx<COLS;xx++){let r=0;for(let yy=0;yy<ROWS;yy++){if(g[yy][xx]==='.'&&at(g,xx-1,yy)==='#'&&at(g,xx+1,yy)==='#'){r++;if(r>=6)return true;}else r=0;}}return false;}
      function postNeck(g){let best=0;const isN=(x,y)=>(at(g,x-1,y)==='#'&&at(g,x+1,y)==='#')||(at(g,x,y-1)==='#'&&at(g,x,y+1)==='#');const seen=new Set();for(let y=0;y<ROWS;y++)for(let x=0;x<COLS;x++){if(g[y][x]!=='.'||!isN(x,y)||seen.has(x+','+y))continue;const q=[[x,y]],s=new Set([x+','+y]);seen.add(x+','+y);for(let h=0;h<q.length;h++){const[cx,cy]=q[h];for(const[dx,dy]of DIRS){const nx=cx+dx,ny=cy+dy;if(nx<0||ny<0||nx>=COLS||ny>=ROWS)continue;const k=nx+','+ny;if(s.has(k)||g[ny][nx]!=='.'||!isN(nx,ny))continue;s.add(k);seen.add(k);q.push([nx,ny]);}}best=Math.max(best,s.size);}return best;}
      function postRun(g){let best=0;for(let w=1;w<=2;w++){for(let y=0;y+w<=ROWS;y++){let r=0;for(let x=0;x<COLS;x++){let ok=true;for(let dy=0;dy<w;dy++)if(g[y+dy][x]!=='.'){ok=false;break;}if(ok&&(at(g,x,y-1)!=='#'||at(g,x,y+w)!=='#'))ok=false;if(ok){r++;best=Math.max(best,r);}else r=0;}}for(let x=0;x+w<=COLS;x++){let r=0;for(let y=0;y<ROWS;y++){let ok=true;for(let dx=0;dx<w;dx++)if(g[y][x+dx]!=='.'){ok=false;break;}if(ok&&(at(g,x-1,y)!=='#'||at(g,x+w,y)!=='#'))ok=false;if(ok){r++;best=Math.max(best,r);}else r=0;}}}return best;}
      function maxNarrowLine(g){let best=0;
        // 横向：一整行连续空带，上下两侧同列都夹墙才算窄走廊
        for(let y=0;y<ROWS;y++){let run=0;for(let x=0;x<COLS;x++){
          if(g[y][x]==='.'&&at(g,x,y-1)==='#'&&at(g,x,y+1)==='#'){run++;if(run>best)best=run;}else run=0;}}
        // 纵向：一整列连续空带，左右两侧同行都夹墙才算窄走廊
        for(let x=0;x<COLS;x++){let run=0;for(let y=0;y<ROWS;y++){
          if(g[y][x]==='.'&&at(g,x-1,y)==='#'&&at(g,x+1,y)==='#'){run++;if(run>best)best=run;}else run=0;}}
        return best;}
      // 补砖专用判定：双排比交给外层 postDblOk 管，窄通道放宽到 ≤4 给补砖留空间（生成端也是 ≤4）
      function postValidForDbl(g){return big3(g).n===0&&postDead(g)>=1&&postDead(g)<=2&&postConn(g)
        &&!postMid(g)&&postNeck(g)<=4&&postRun(g)<=4&&maxCornerChain(g)<=2&&!deadLongBent(g);}
      function postValid(g){return big3(g).n===0&&postDead(g)>=1&&postDead(g)<=2&&postConn(g)
        &&!postMid(g)&&postNeck(g)<=3&&postRun(g)<=4&&maxCornerChain(g)<=2&&!deadLongBent(g);}
      function postValidDbl(g){return postValid(g)&&doubleRatio(g)<=dblTarget+0.005;}
      for(var guard=0;guard<32;guard++){
        if(maxNarrowLine(best_r.g)<=7)break;
        if(bigMapDeadline&&Date.now()>bigMapDeadline)break;
        var cut=null;
        // 找最长窄走廊的中段，拆它旁边一块内圈墙（上下/左右任选一个能过的）
        for(let y=0;y<ROWS&&!cut;y++)for(let x=0;x<COLS&&!cut;x++){
          if(gAt(best_r.g,x,y)!=='.')continue;
          const horiz=gAt(best_r.g,x,y-1)==='#'&&gAt(best_r.g,x,y+1)==='#';
          const vert=gAt(best_r.g,x-1,y)==='#'&&gAt(best_r.g,x+1,y)==='#';
          if(!horiz&&!vert)continue;
          // 只在中段附近动刀（两端 2 格不动），拆完让两侧分段都 ≤7
          let left=0,right=0;
          if(horiz){for(let xx=x-1;xx>=0&&gAt(best_r.g,xx,y)==='.'&&gAt(best_r.g,xx,y-1)==='#'&&gAt(best_r.g,xx,y+1)==='#';xx--)left++;for(let xx=x+1;xx<COLS&&gAt(best_r.g,xx,y)==='.'&&gAt(best_r.g,xx,y-1)==='#'&&gAt(best_r.g,xx,y+1)==='#';xx++)right++;}
          else{for(let yy=y-1;yy>=0&&gAt(best_r.g,x,yy)==='.'&&gAt(best_r.g,x-1,yy)==='#'&&gAt(best_r.g,x+1,yy)==='#';yy--)left++;for(let yy=y+1;yy<ROWS&&gAt(best_r.g,x,yy)==='.'&&gAt(best_r.g,x-1,yy)==='#'&&gAt(best_r.g,x+1,yy)==='#';yy++)right++;}
          const total=left+right+1;if(total<=7)continue;
          if(left<2||right<2)continue; // 中段：离两端都至少 2 格
          const cand=horiz?[[x,y-1],[x,y+1]]:[[x-1,y],[x+1,y]];
          for(const[wx,wy]of cand){
            if(wx<1||wy<1||wx>COLS-2||wy>ROWS-2||best_r.g[wy][wx]!=='#')continue;
            best_r.g[wy][wx]='.';
            if(postValidDbl(best_r.g)){cut=[wx,wy];break;}
            best_r.g[wy][wx]='#';
          }
        }
        if(!cut)break;
      }
      if(typeof fixLoneOpen==='function')fixLoneOpen(best_r.g);
      // 图10「3空1墙拆孤砖」后处理会造出孤空死端/岔口死端，补跑一轮清掉
      if(typeof fixLoneOpen==='function')fixLoneOpen(best_r.g);
      if(typeof fixDeadJunction==='function')fixDeadJunction(best_r.g);
      // 补砖降双排：2x2 全空格补一块砖，直接削掉 4 个双排格。守住 dj=0（开炮进深）铁律。
      // 老泡儿硬杠杠：一格死端（dj>0）绝不允许，补砖前后都查。
      function postDblOk(g){return doubleRatio(g)<=dblTarget+0.005;}
      for(var dg=0;dg<80;dg++){
        if(postDblOk(best_r.g))break;
        if(bigMapDeadline&&Date.now()>bigMapDeadline)break;
        var before=doubleRatio(best_r.g),pick=null;
        for(var y=0;y<ROWS-1&&!pick;y++)for(var x=0;x<COLS-1&&!pick;x++){
          if(!(best_r.g[y][x]==='.'&&best_r.g[y][x+1]==='.'&&best_r.g[y+1][x]==='.'&&best_r.g[y+1][x+1]==='.'))continue;
          for(const[cx,cy]of [[x,y],[x+1,y],[x,y+1],[x+1,y+1]]){
            if(cx<1||cy<1||cx>COLS-2||cy>ROWS-2)continue;
            best_r.g[cy][cx]='#';
            if(postValid(best_r.g)&&postHasLoneDead_less(best_r.g)&&!postHasLoneOpenDead(best_r.g)&&!deadLongBent(best_r.g)){pick=[cx,cy];break;}
            best_r.g[cy][cx]='.';
            // 墙回退：拆一堵邻墙腾地方，再补两堵砖（净增 1 墙），找严格合规的位置
            if(pick)break;
            for(const[dx,dy]of DIRS){
              const wx=cx+dx,wy=cy+dy;
              if(wx<1||wy<1||wx>COLS-2||wy>ROWS-2||best_r.g[wy][wx]!=='#')continue;
              best_r.g[wy][wx]='.';best_r.g[cy][cx]='#';
              if(postValid(best_r.g)&&postHasLoneDead_less(best_r.g)&&!postHasLoneOpenDead(best_r.g)&&!deadLongBent(best_r.g)){pick=[cx,cy];break;}
              best_r.g[wy][wx]='#';best_r.g[cy][cx]='.';
            }
          }
        }
        if(!pick)break;
      }
      function postHasLoneDead_less(g){return typeof deadJunction!=='function'||deadJunction(g)===0;}
      // 孤空尽头格（2x2 里唯一空 + 出口≤1）= 一格死端，补砖绝不能造出来
      function postHasLoneOpenDead(g){
        for(var y=0;y<ROWS-1;y++)for(var x=0;x<COLS-1;x++){
          var cnt=0,ox=-1,oy=-1;
          for(var dy=0;dy<2;dy++)for(var dx=0;dx<2;dx++)if(g[y+dy][x+dx]==='.'){cnt++;ox=x+dx;oy=y+dy;}
          if(cnt!==1)continue;
          var e=0;for(var d=0;d<4;d++)if(gAt(g,ox+DIRS[d][0],oy+DIRS[d][1])==='.')e++;
          if(e<=1)return true;
        }
        return false;
      }
      rows = best_r.g.map(function(r){return r.join('');});
      // 最终兜底：只拆「≥6格且带拐弯」那条死端本身，不碰别处（直通道6/7格是允许的）。
      // 找到违规死端 → 沿它的路径从尽头往外试墙格：补墙让通道变短/变直，或拆旁边墙让它变开阔。
      // 只动内圈，守住连通/死端数/3x3空场/双排/窄通道/单线路/孤空死端/一格死端。
      function findLongBent(g){
        for(let y=0;y<ROWS;y++)for(let x=0;x<COLS;x++){
          if(g[y][x]!=='.')continue;
          const e0=DIRS.filter(([dx,dy])=>at(g,x+dx,y+dy)==='.');
          if(e0.length!==1)continue;
          let cx=x,cy=y,prev=null,steps=0,turns=0;const path=[[x,y]];
          while(steps<20){
            const es=DIRS.filter(([dx,dy])=>at(g,cx+dx,cy+dy)==='.'&&!(prev&&cx+dx===cx-prev[0]&&cy+dy===cy-prev[1]));
            if(es.length!==1)break;
            const[dx,dy]=es[0];
            if(prev&&!(prev[0]===dx&&prev[1]===dy))turns++;
            prev=[dx,dy];cx+=dx;cy+=dy;steps++;path.push([cx,cy]);
            const en=DIRS.filter(([ex,ey])=>at(g,cx+ex,cy+ey)==='.');
            if(en.length>=3)break;
          }
          if(steps+1>=6&&turns>=1)return path;
        }
        return null;
      }
      for(var lbg=0;lbg<40;lbg++){
        if(bigMapDeadline&&Date.now()>bigMapDeadline)break;
        var path=findLongBent(best_r.g);if(!path)break;
        var fix=null;
        // 从拐弯点往外试补墙：把拐弯后的通路掐断，让死端退回直通道或更短。
        for(var pi=path.length-2;pi>=1&&!fix;pi--){
          const[px,py]=path[pi];
          for(const[dx,dy]of DIRS){
            const wx=px+dx,wy=py+dy;
            if(wx<1||wy<1||wx>COLS-2||wy>ROWS-2||best_r.g[wy][wx]!=='.')continue;
            best_r.g[wy][wx]='#';
            if(postValidDbl(best_r.g)&&postHasLoneDead_less(best_r.g)&&!postHasLoneOpenDead(best_r.g))fix=[wx,wy];
            else best_r.g[wy][wx]='.';
          }
        }
        if(!fix)break;
      }
      var isOpenAt = function(x, y) { return y >= 0 && y < ROWS && x >= 0 && x < COLS && rows[y][x] === '.'; };
      var exits2 = function(p) { return DIRS.filter(function(d){return isOpenAt(p[0]+d[0], p[1]+d[1]);}).length; };
      var player = [Math.floor(COLS / 2), Math.floor(ROWS / 2)];
      if (!isOpenAt(player[0], player[1]) || exits2(player) < 2) {
        var cx = player[0], cy = player[1], found = null, bestD = Infinity;
        for (var y = 0; y < ROWS; y++) for (var x = 0; x < COLS; x++) {
          if (!isOpenAt(x, y) || exits2([x, y]) < 2) continue;
          var dd = (x - cx) * (x - cx) + (y - cy) * (y - cy);
          if (dd < bestD) { bestD = dd; found = [x, y]; }
        }
        if (found) player = found;
      }
      var enemySpawns = [];
      var corners = [[0, 0], [COLS - 1, 0], [0, ROWS - 1], [COLS - 1, ROWS - 1]];
      var onBorder = function(x, y) { return x === 0 || y === 0 || x === COLS - 1 || y === ROWS - 1; };
      for (var ci = 0; ci < corners.length; ci++) {
        var c = corners[ci], band = [];
        for (var dy = -5; dy <= 5; dy++) for (var dx = -5; dx <= 5; dx++) {
          var x = c[0] + dx, y = c[1] + dy;
          if (x < 0 || y < 0 || x >= COLS || y >= ROWS) continue;
          if (onBorder(x, y) && isOpenAt(x, y)) band.push([x, y]);
        }
        if (!band.length) band.push([c[0], c[1]]);
        enemySpawns.push(band);
      }
      return {
        id: 'maze-' + (seed >>> 0 || 1).toString(36),
        name: t('mazeName', (seed >>> 0 || 1) % 97),
        rows: rows,
        playerSpawn: player,
        enemySpawns: enemySpawns,
      };

    }
`;
js = replaceFunction(js, 'generateMaze', mazeGenNew);
if (!js.includes('function buildOpenMaze()')) die('全空彩蛋模板注入失败');
}

// 4h-13. 摄像机平滑跟随（2026-12-27）：不再按逻辑格一格一格跳，按龙头渲染插值坐标指数平滑逼近
//       真源 HTML 已带 cameraTargetOf/cameraTick/cameraOf，这里只做换图/重开时清掉旧相机，
//       避免从上一张图的相机位置飞过来；主循环 cameraTick 已随真源 HTML 一并带入。
{
    const clearAnchor = '        shake = 0;\r\n        app.shake = 0;';
    if (!js.includes(clearAnchor)) die('平滑摄像机：startLevel 相机复位锚点未找到');
    js = js.replace(clearAnchor, clearAnchor + '\r\n        app.cam = null;');
}

// 4c9. NPC 开火随机化（老泡儿 2026-12-23）：总频率不动，但间隔在 [min,max] 基础上
//      再叠随机乘子 0.45~1.75 并夹在 [min*0.45, max*1.75]，打乱"固定间隔"的节奏感；
//      追尾目标 0.6s 一枪不动，预警/死胡同禁射不变。
{
    const fireAnchor = '            e.fireTimer = TUNING.enemyFireMin + this.rng.next() * (TUNING.enemyFireMax - TUNING.enemyFireMin);';
    if (!js.includes(fireAnchor)) die('NPC开火随机化锚点未找到');
    js = js.replace(fireAnchor, `            // 随机抖动间隔：总频率不变（均值仍是 enemyFireMin~Max 区间），但每次间隔波动更大、无规律
            const baseGap = TUNING.enemyFireMin + this.rng.next() * (TUNING.enemyFireMax - TUNING.enemyFireMin);
            e.fireTimer = Math.max(TUNING.enemyFireMin * 0.45, Math.min(TUNING.enemyFireMax * 1.75, baseGap * (0.45 + this.rng.next() * 1.30)));`);
}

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

// 4c. 手机端整体难度降维 40%（老泡儿 2026-12-22 定策 + 拍板）：
//     一处全局常量 GAME_TIME_SCALE=0.6，只作用于「难度相关」的速度/计时；
//     与难度无关的玩家容错与视觉节奏保持原样：死后重生预告 2s / 出生预警 3s / 复活免疫 1.6s /
//     尸体动画 / 视觉脉冲 / 横幅，都不乘这个系数。
//     applyLevel 里 mul = GAME_TIME_SCALE * (1+(round-1)*0.125)，让移动速度、子弹速度、
//     追人视野概率时长、开火间隔、追尾全降维；timeScale=1/mul 再把写死的难度计时同步拉长。
//     轮次相对梯度（每轮 +12.5%、不封顶）100% 保留。要调快慢只改 GAME_TIME_SCALE 一处。
{
    const iifeAnchor = /\(function\s*\(\)\s*\{\s*'use strict';/;
    if (!iifeAnchor.test(js)) die('IIFE 锚点未找到');
    js = js.replace(iifeAnchor, (m0) => m0 + `
    // 手机端整体难度降维系数（老泡儿 2026-12-22 定策：0.6=降40%，1.0=电脑原速）
    // 只作用于难度相关参数；与难度无关的死后重生2s/出生预警3s/复活免疫1.6s/视觉脉冲保持原样
    const GAME_TIME_SCALE = 0.6;`);

    const mulRe = /const mul = 1 \+ \(r - 1\) \* 0\.125;/;
    if (!mulRe.test(js)) die('applyLevel 轮数倍率锚点未找到（真源结构变了？）');
    js = js.replace(mulRe, `const mul = GAME_TIME_SCALE * (1 + (r - 1) * 0.125); // 手机端整体难度降维（GAME_TIME_SCALE=0.6）`);

    const roundAnchor = '    TUNING.roundMul = mul;';
    if (!js.includes(roundAnchor)) die('applyLevel roundMul 锚点未找到');
    js = js.replace(roundAnchor, roundAnchor + '\n    TUNING.timeScale = 1 / mul; // 难度相关写死计时按 1/mul 同步拉长（玩家容错类不乘）');

    // 星果按玩家节数动态调频（老泡儿 2026-12-22 定，目的是控难度不是换分）：
    // 满节(8节)慢出 ×1.6，压住敌龙也吃满变黄龙、保住满屏红龙压迫感；
    // 低于满节越短越勤（7节 ×0.90、1节 ×0.35），帮玩家快点长起来；
    // 基础 30~90 与全局 TUNING.timeScale 联动都不动，只叠一个随当前节数变化的间隔倍率。
    // 锚点按正则匹配注入行，不写死 0.6，改 GAME_TIME_SCALE 一处即可重建。
    const fruitScaleRe = /^    const GAME_TIME_SCALE = [0-9.]+;$/m;
    if (!fruitScaleRe.test(js)) die('星果调频插入锚点未找到');
    js = js.replace(fruitScaleRe, (m0) => m0 + `
    // 星果出果间隔倍率：满节 1.6 倍慢出，越短越勤（7节 0.90、1节 0.35）
    function fruitLengthScale(len) {
        const max = TUNING.maxLength;
        if (len >= max) return 1.6;
        const span = Math.max(1, max - 2);
        const deficit = Math.max(0, Math.min(span, (max - 1) - Math.max(1, len || 1)));
        return 0.9 - 0.55 * (deficit / span);
    }`);

    // 只补难度相关的写死计时点；玩家容错（respawnTimer=2.0/npcSpawnWarning=3；respawnInvincible 已接 TUNING.respawnInvincible，tuning.env 可调）与视觉脉冲一律不动
    const subs = [
        ['const stuck = stall.time > 1.2;', 'const stuck = stall.time > 1.2 * TUNING.timeScale;'],
        ['if (e.deadEndTime >= 10) {', 'if (e.deadEndTime >= 10 * TUNING.timeScale) {'],
        ['enemy.fireTimer = 3 + this.rng.next() * 2;', 'enemy.fireTimer = (3 + this.rng.next() * 2) * TUNING.timeScale;'],
        ['e.fireTimer = Math.min(e.fireTimer, 0.6);', 'e.fireTimer = Math.min(e.fireTimer, 0.6 * TUNING.timeScale);'],
        ['this.victoryDelayTimer = 5;', 'this.victoryDelayTimer = 5 * TUNING.timeScale;'],
        ['this.fruitTimer = TUNING.fruitIntervalMin + this.rng.next() * (TUNING.fruitIntervalMax - TUNING.fruitIntervalMin); // 开场第一颗 30~90 秒后随机出现',
         'this.fruitTimer = (TUNING.fruitIntervalMin + this.rng.next() * (TUNING.fruitIntervalMax - TUNING.fruitIntervalMin)) * TUNING.timeScale * fruitLengthScale(TUNING.initialLength); // 开场第一颗按初始节数调频'],
        ['this.fruitTimer = TUNING.fruitIntervalMin + this.rng.next() * (TUNING.fruitIntervalMax - TUNING.fruitIntervalMin);',
         'this.fruitTimer = (TUNING.fruitIntervalMin + this.rng.next() * (TUNING.fruitIntervalMax - TUNING.fruitIntervalMin)) * TUNING.timeScale * fruitLengthScale(this.getLocalPlayer().cells.length);'],
        ['this.rng.next() < dt * 0.6', 'this.rng.next() < dt * 0.6 / TUNING.timeScale'],
    ];
    for (const [from, to] of subs) {
        if (!js.includes(from)) die('计时降维锚点未找到: ' + from);
        js = js.split(from).join(to);
    }

    // 4c3. 子弹寿命按固定格数（TUNING.bulletLifeTiles=20 格），不再按地图对角线：
    //      老泡儿实测：大地图通道太长，发射两颗子弹如果不撞墙要等好久才能再发射。
    //      改为固定 20 格寿命（按弹速 9 格/秒 ≈ 2.22 秒），子弹飞完消失，不阻塞开火。
    js = js.split('dir, owner: \'player\', life: Math.hypot(this.maze.cols, this.maze.rows) / TUNING.playerBulletSpeed + 0.5,').join('dir, owner: \'player\', life: TUNING.bulletLifeTiles / TUNING.playerBulletSpeed,');
    js = js.split('dir, owner: \'enemy\', life: Math.hypot(this.maze.cols, this.maze.rows) / TUNING.bulletSpeed + 0.5,').join('dir, owner: \'enemy\', life: TUNING.bulletLifeTiles / TUNING.bulletSpeed,');
    if (!js.includes('TUNING.bulletLifeTiles / TUNING.playerBulletSpeed')) die('玩家子弹寿命锚点未找到');
    if (!js.includes('TUNING.bulletLifeTiles / TUNING.bulletSpeed')) die('敌方子弹寿命锚点未找到');

    // 4c4. NPC 出生朝向统一：预警头 spawnDir、落地首步、身体渲染 dir 三处彻底一致。
    //      原来 makeCreature 给 dir/desiredDir 随机方向、spawnDir 只拷一份，落地后身子朝向有时跟预警头岔劈。
    const npcSpawnDirAnchor = `        enemy.spawnDir = { x: enemy.desiredDir.x, y: enemy.desiredDir.y }; // 龙头朝向 = 落地首步方向`;
    if (!js.includes(npcSpawnDirAnchor)) die('NPC 出生朝向锚点未找到');
    js = js.replace(npcSpawnDirAnchor, `        enemy.spawnDir = { x: enemy.desiredDir.x, y: enemy.desiredDir.y }; // 龙头朝向 = 落地首步方向
        enemy.dir = { x: enemy.spawnDir.x, y: enemy.spawnDir.y }; // 身体朝向同步锁死，避免预警头与落地身子岔劈
        enemy.desiredDir = { x: enemy.spawnDir.x, y: enemy.spawnDir.y };`);

    // 4c5. 吃果后定下一颗（老泡儿 2026-12-22 定稿）：
    //      玩家 1 节（只剩头）→ 吃完立刻刷（谁吃都刷）；
    //      玩家 >=2 节 → 严格按对照表 fruitLengthScale 重新计时，绝不用 3~10s 那种高频短间隔。
    //      真源 HTML 是 CRLF，锚点只用单行，避开换行符差异。
    const fruitEatenAnchor = '                this.events.onEnemyFruit(c);\r\n            }';
    if (!js.includes(fruitEatenAnchor)) die('吃果结算锚点未找到');
    js = js.replace(fruitEatenAnchor, fruitEatenAnchor + `
            // 吃完就定下一颗：1 节立刻刷；>=2 节按对照表重新计时（2 节 22~66s，满节 80~240s）
            if (this.getLocalPlayer().cells.length <= 1) {
                this.fruitTimer = 0;
                this.spawnFruit();
            } else {
                this.fruitTimer = (TUNING.fruitIntervalMin + this.rng.next() * (TUNING.fruitIntervalMax - TUNING.fruitIntervalMin)) * TUNING.timeScale * fruitLengthScale(this.getLocalPlayer().cells.length);
            }`);
    if (!js.includes('fruitLengthScale(this.getLocalPlayer().cells.length);\r\n            }') && !js.includes('fruitLengthScale(this.getLocalPlayer().cells.length);\n            }')) die('吃果后按对照表计时注入失败');
}

// 4c6. 老泡儿 2026-12-22 四项：查出果设定(仅核对)、头命铃铛音、命奖励喜悦音、过关延时1秒算图。
{
    // ② 清脆铃铛音：新增 case 'headLife'（0.1UP 头命奖励）。
    //    老泡儿 2026-12-27：升级成「叮-铃」双响铃声（delay 排程真正一前一后响，不是同时叠一起）。
    const bellAnchor = "                case 'bonus':\r\n                    blip(784, 0.1, 'sine', 0.07, 1174);";
    if (!js.includes(bellAnchor) && !js.includes(bellAnchor.replace(/\r\n/g, '\n'))) die('铃铛音：bonus 音效锚点未找到');
    const bellNew = "                case 'headLife': {\r\n" +
        "                    blip(1568, 0.22, 'sine', 0.085, 1568, 0);      // 叮：基音\r\n" +
        "                    blip(3136, 0.12, 'sine', 0.03, 3136, 0);        // 泛音：提亮\r\n" +
        "                    blip(1046, 0.30, 'triangle', 0.045, 1046, 0);   // 底音托住\r\n" +
        "                    blip(2093, 0.28, 'sine', 0.07, 2093, 0.085);    // 铃：第二响（延迟 85ms）\r\n" +
        "                    blip(4186, 0.14, 'sine', 0.025, 4186, 0.085);   // 高泛音尾\r\n" +
        "                    break;\r\n" +
        "                }\r\n" +
        bellAnchor;
    // 网页真源若已自带 case 'headLife'（音效副本同步过），跳过避免重复 case
    if (!js.includes("case 'headLife':")) {
        js = js.replace(bellAnchor, bellNew).replace(bellAnchor.replace(/\r\n/g, '\n'), bellNew.replace(/\r\n/g, '\n'));
    }

    // ③ 喜悦音：新增 case 'lifeUp'（1UP 整命奖励）。
    //    老泡儿 2026-12-27：升级成真正的上行琶音（delay 排程依次响）+ 顶音余韵 + 高八度星屑 + 低音垫。
    const joyAnchor = "                case 'victory':\r\n                    blip(523, 0.4, 'triangle', 0.08, 1046);";
    if (!js.includes("case 'lifeUp':") && !js.includes(joyAnchor) && !js.includes(joyAnchor.replace(/\r\n/g, '\n'))) die('喜悦音：victory 音效锚点未找到');
    const joyNew = "                case 'lifeUp': {\r\n" +
        "                    blip(523, 0.16, 'triangle', 0.07, 523, 0);       // C\r\n" +
        "                    blip(659, 0.16, 'triangle', 0.07, 659, 0.075);   // E\r\n" +
        "                    blip(784, 0.16, 'triangle', 0.07, 784, 0.15);    // G\r\n" +
        "                    blip(1046, 0.22, 'triangle', 0.08, 1046, 0.225); // 高音 C：冲顶\r\n" +
        "                    blip(1046, 0.42, 'sine', 0.05, 1046, 0.30);      // 顶音余韵\r\n" +
        "                    blip(2093, 0.28, 'sine', 0.028, 2093, 0.36);     // 高八度星屑\r\n" +
        "                    blip(262, 0.30, 'triangle', 0.05, 262, 0);       // 低音垫 C4\r\n" +
        "                    break;\r\n" +
        "                }\r\n" +
        joyAnchor;
    // 网页真源若已自带 case 'lifeUp'，跳过避免重复 case
    if (!js.includes("case 'lifeUp':")) {
        js = js.replace(joyAnchor, joyNew).replace(joyAnchor.replace(/\r\n/g, '\n'), joyNew.replace(/\r\n/g, '\n'));
    }

    // ③ 命奖励处播喜悦音（跟在 setBanner(t('lifeBonus')) 后；真源已带则不重复插）
    const lifeBanner = "                    setBanner(t('lifeBonus'));";
    if (!js.includes(lifeBanner)) die('命奖励 banner 锚点未找到');
    if (!js.includes("setBanner(t('lifeBonus'));\r\n                    sfx.play('lifeUp');")) {
        js = js.replace(lifeBanner, lifeBanner + "\r\n                    sfx.play('lifeUp'); // 得分奖励命：喜悦音");
    }

    // ② 头命奖励处播铃铛音（跟在 setBanner(t('killLife3')) 后；真源已带则不重复插）
    const headBanner = "                setBanner(t('killLife3'));";
    if (!js.includes(headBanner)) die('头命奖励 banner 锚点未找到');
    if (!js.includes("setBanner(t('killLife3'));\r\n                sfx.play('headLife');")) {
        js = js.replace(headBanner, headBanner + "\r\n                sfx.play('headLife'); // 每3次爆头奖励头命：清脆铃铛音");
    }

    // ④ 过关算图延时 32ms → 1000ms（敌龙清零进入自由活动后，1 秒才开始算下一关地图）
    const prefetchAnchor = '            }, 32);';
    if (!js.includes(prefetchAnchor)) die('过关算图延时锚点未找到');
    js = js.replace(prefetchAnchor, '            }, 1000); // 敌龙清零1秒后才开始算下一关地图');
}

// 4c7. 老泡儿 2026-12-22 三项：①每关胜利播3~5秒胜利音乐 ②吐弹嘴再大一倍 ③1头/1头1尾出果实测无效修复。
{
    // ⑤ 胜利音乐：blip 扩展第6参 delay（按音频时钟排程，不靠 setTimeout），victory case 播 4 秒上行旋律。
    // 胜利音乐：铺满整段「清场后等待下一关生图」的自由活动时间（老泡儿 2026-12-23）：
    // 等待时长 = victoryDelayTimer = 5 * TUNING.timeScale（1-1 约 8.3s，随轮次递增），
    // 旋律按该时长动态铺满全段、留 0.15s 尾韵，不再出现「曲子早放完干等」。
    // 2026-12-28：网页真源若已带 delay 形参（音效副本改过），两版锚点都认，避免重复替换/误杀
    const blipAnchor = '    const blip = (freq, dur, type, gain, slideTo) => {';
    const blipAnchorNew = '    const blip = (freq, dur, type, gain, slideTo, delay) => {';
    if (js.includes(blipAnchor)) js = js.replace(blipAnchor, blipAnchorNew);
    else if (!js.includes(blipAnchorNew)) die('胜利音乐：blip 定义锚点未找到');
    const t0Anchor = '            const t0 = ac.currentTime;';
    const t0AnchorNew = '            const t0 = ac.currentTime + (delay || 0); // 支持延时排程：整段旋律一次排完，不靠 setTimeout';
    if (js.includes(t0Anchor)) js = js.replace(t0Anchor, t0AnchorNew);
    else if (!js.includes(t0AnchorNew)) die('胜利音乐：blip t0 锚点未找到');

    const victoryOld = "                case 'victory':\r\n                    blip(523, 0.4, 'triangle', 0.08, 1046);\r\n                    break;";
    const victoryOldLf = victoryOld.replace(/\r\n/g, '\n');
    const victoryNew = `                case 'victory': {
                    // 过关「喜悦胜利曲」（老泡儿 2026-12-31：表驱动 4 小节 VICTORY_TUNE，拍速按自由活动等待时长自适应）
                    const span = Math.max(2.5, 5 * (TUNING.timeScale || 1) - 0.15);
                    const beat = Math.max(0.30, Math.min(0.52, span / VICTORY_TUNE.beats));
                    for (let i = 0; i < VICTORY_TUNE.mel.length; i++) {
                        const n = VICTORY_TUNE.mel[i];
                        blip(n[1], n[2] * beat, 'sine', n[3], undefined, n[0] * beat);
                        if (n[2] >= 0.8) blip(n[1] * 2, n[2] * beat * 0.8, 'sine', n[3] * 0.20, undefined, n[0] * beat);
                    }
                    for (let i = 0; i < VICTORY_TUNE.bass.length; i++) {
                        const n = VICTORY_TUNE.bass[i];
                        blip(n[1], n[2] * beat, 'triangle', n[3], undefined, n[0] * beat);
                    }
                    for (let i = 0; i < VICTORY_TUNE.chord.length; i++) {
                        const c = VICTORY_TUNE.chord[i];
                        for (let j = 0; j < c[1].length; j++) blip(c[1][j], c[2] * beat, 'sine', c[3], undefined, c[0] * beat);
                    }
                    for (let i = 0; i < VICTORY_TUNE.bubble.length; i++) {
                        const b = VICTORY_TUNE.bubble[i];
                        bubbleBlip(b[1], b[3] * beat, b[4], b[2], 0, 0, b[0] * beat);
                    }
                    for (let i = 0; i < VICTORY_TUNE.noise.length; i++) {
                        const s = VICTORY_TUNE.noise[i];
                        noiseBurst(s[1] * beat, s[2], s[3], s[4], 0.8, undefined, s[0] * beat);
                    }
                    break;
                }`;
    if (js.includes(victoryOld) || js.includes(victoryOldLf)) {
        js = js.replace(victoryOld, victoryNew).replace(victoryOldLf, victoryNew.replace(/\r\n/g, '\n'));
    } else if (!js.includes('// 胜利结算 = 泡泡凯旋号') && !js.includes('VICTORY_TUNE.mel')) die('胜利音乐：victory case 锚点未找到');
    // 2026-12-31 修构建假死：网页真源 V1.1 已同步「喜悦胜利曲」（case 'victory' 里直接用 VICTORY_TUNE.mel），
    // 原来只认旧凯旋号锚点，真源自带新曲时会误判「锚点未找到」直接 die，重建必失败。
    // 2026-12-31 直改回填：VICTORY_TUNE 表定义（与 victory case 同属 createSfx 外层作用域）
    const victoryTune = `
// 过关「喜悦胜利曲」（2026-12-31）：4 小节 C 大调 I–IV–V–I，拍速按自由活动等待时长自适应
const VICTORY_TUNE = {
    beats: 16,
    mel: [
        [0.00, 659.25, 0.45, 0.50], [0.50, 659.25, 0.45, 0.46], [1.00, 783.99, 0.90, 0.55],
        [2.00, 880.00, 0.45, 0.50], [2.50, 783.99, 0.45, 0.46], [3.00, 659.25, 0.45, 0.48], [3.50, 587.33, 0.45, 0.44],
        [4.00, 698.46, 0.45, 0.50], [4.50, 698.46, 0.45, 0.46], [5.00, 880.00, 0.90, 0.55],
        [6.00, 783.99, 0.45, 0.48], [6.50, 698.46, 0.45, 0.44], [7.00, 659.25, 0.45, 0.46], [7.50, 698.46, 0.45, 0.44],
        [8.00, 783.99, 0.45, 0.52], [8.50, 783.99, 0.45, 0.48], [9.00, 987.77, 0.90, 0.58],
        [10.00, 880.00, 0.45, 0.50], [10.50, 783.99, 0.45, 0.46], [11.00, 698.46, 0.45, 0.48], [11.50, 587.33, 0.45, 0.46],
        [12.00, 659.25, 0.45, 0.52], [12.50, 783.99, 0.45, 0.50], [13.00, 1046.50, 0.45, 0.58], [13.50, 783.99, 0.45, 0.46],
        [14.00, 1046.50, 1.80, 0.62],
    ],
    bass: [
        [0.00, 130.81, 1.8, 0.34], [2.00, 196.00, 1.8, 0.30],
        [4.00, 174.61, 1.8, 0.34], [6.00, 130.81, 1.8, 0.30],
        [8.00, 196.00, 1.8, 0.34], [10.00, 146.83, 1.8, 0.30],
        [12.00, 130.81, 1.8, 0.34], [14.00, 130.81, 1.8, 0.36],
    ],
    chord: [
        [0.00, [261.63, 329.63, 392.00], 3.6, 0.12],
        [4.00, [349.23, 440.00, 523.25], 3.6, 0.12],
        [8.00, [392.00, 493.88, 587.33], 3.6, 0.12],
        [12.00, [261.63, 329.63, 392.00], 1.8, 0.12],
        [14.00, [261.63, 329.63, 392.00, 523.25, 659.25], 1.9, 0.16],
    ],
    bubble: [[0.00, 520, 1700, 0.14, 0.26], [4.00, 560, 1600, 0.12, 0.20], [14.00, 520, 2100, 0.16, 0.26]],
    noise: [
        [0.00, 0.06, 0.12, 'highpass', 2800], [4.00, 0.05, 0.09, 'highpass', 3000],
        [8.00, 0.05, 0.10, 'highpass', 3000], [12.00, 0.06, 0.11, 'highpass', 2800],
        [14.00, 0.30, 0.16, 'bandpass', 3400],
    ],
};`;
    if (!js.includes('const VICTORY_TUNE =')) {
        if (!js.includes('function createSfx() {')) die('VICTORY_TUNE 插入锚点未找到');
        js = js.replace('function createSfx() {', victoryTune.replace(/\r\n/g, '\n') + '\nfunction createSfx() {');
    }
    // 2026-12-31 修构建假死：__mazeTest.VICTORY_TUNE 的导出改到后面「5x」导出块里做（那时 __mazeTest 才存在且有锚点），
    // 这里只查表定义是否已插入；最终产物有没有导出由文末 REQUIRED_MARKERS 兜底（缺了必 die）。
    if (!js.includes('const VICTORY_TUNE =')) die('VICTORY_TUNE 表定义未插入');

    // 只在「敌龙清零、进入自由活动等待」那一刻播一次；结算界面 onVictory 不再重复播（老泡儿 2026-12-23 第②条）。
    // 2026-12-30：网页真源 V1.1 已同步这两处（onVictoryDelay 播、onVictory 不播），真源自带就跳过，避免锚点对不上。
    const vdPlayedLf = "onVictoryDelay: () => {\n            sfx.play('victory'); // 清场即播，旋律铺满整段等待下一关生图时间";
    const vdAnchor = '        onVictoryDelay: () => {\r\n            // 全清自由活动这 5 秒先别闲着';
    const vdAnchorLf = vdAnchor.replace(/\r\n/g, '\n');
    if (js.includes(vdPlayedLf) || js.includes(vdPlayedLf.replace(/\n/g, '\r\n'))) {
        // 网页真源已自带：不用补
    } else if (js.includes(vdAnchor) || js.includes(vdAnchorLf)) {
        js = js.replace(vdAnchor, '        onVictoryDelay: () => {\r\n            sfx.play(\'victory\'); // 清场即播，旋律铺满整段等待下一关生图时间\r\n            // 全清自由活动这 5 秒先别闲着')
            .replace(vdAnchorLf, '        onVictoryDelay: () => {\n            sfx.play(\'victory\'); // 清场即播，旋律铺满整段等待下一关生图时间\n            // 全清自由活动这 5 秒先别闲着');
    } else die('胜利音乐：onVictoryDelay 锚点未找到');
    const ovNew = "        onVictory: () => { setBanner(t('victoryBanner', TUNING.killsToWin)); }, // 胜利音乐已在 onVictoryDelay 播过，结算不重播";
    const ovAnchorOld = "        onVictory: () => { sfx.play('victory'); setBanner(t('victoryBanner')); },";
    const ovAnchorSynced = "        onVictory: () => { setBanner(t('victoryBanner')); }, // 胜利音乐已在 onVictoryDelay 播过，结算不重播";
    if (!js.includes(ovNew)) {
        if (js.includes(ovAnchorOld)) js = js.replace(ovAnchorOld, ovNew);
        else if (js.includes(ovAnchorSynced)) js = js.replace(ovAnchorSynced, ovNew);
        else die('胜利音乐：onVictory 锚点未找到');
    }

    // 4c6. NPC 边道绕圈降频（老泡儿实测后二次收紧）：
    //      四周通路（x<=2 / x>=COLS-3 / y<=2 / y>=ROWS-3）只准沿环行进，
    //      靠近内侧的第一道闸口才按概率切进内圈；游走选向强降权最近走过格，
    //      且只有真路口低频重选，追踪模式完全不受影响。
    {
        const wanderAnchor = `        } else {\r
            e.desiredDir = this.rng.pick(options);\r
        }\r
        void index;`;
        const wanderLf = wanderAnchor.replace(/\r\n/g, '\n');
        if (!js.includes(wanderAnchor) && !js.includes(wanderLf)) die('NPC 游走选向锚点未找到');
        const wanderNew = `        } else {
            // 短记忆：刚走过/待过的格子大幅降权，但仍留小概率回头，避免把 NPC 逼死在死端。
            if (!e.recentCells) e.recentCells = [];
            const recent = e.recentCells;
            const weights = options.map((d) => {
                const k = keyOf(h.x + d.x, h.y + d.y);
                const rank = recent.indexOf(k);
                return rank < 0 ? 1.0 : 0.03 + 0.04 * (rank / Math.max(1, recent.length));
            });
            // 四周通路降频（老泡儿实测二次收紧）：在边道里贴边走降权，够得着内圈就优先往里钻；
            // 内圈也少往边道回流，转圈变成偶发而非常态。
            // 边格/内格是 Maze 的固有属性（构造时打在 this.edge 上），与地图尺寸无关。
            const onRing = (x, y) => this.maze.isEdge(x, y);
            const hereOnRing = onRing(h.x, h.y);
            // 边道滞留逃逸锁：贴边逛超过阈值就强制往内圈钻，直到真正跨进内圈才解锁。
            // 概率闸门是每次决策独立掷骰子，没法保证「不赖着不走」；滞留时间驱动才有上界。
            // 连最近的向内岔口都还隔着几格时，用「离内圈还有几步」给方向加权，主动奔入口去，不再沿环傻绕。
            const escapingRing = !chasing && !tailMode && (e.ringStay || 0) > TUNING.ringEscapeAfter * TUNING.timeScale;
            const distToInner = (x, y) => {
                if (!onRing(x, y)) return 0;
                for (const d of DIRECTIONS) {
                    const ax = x + d.x, ay = y + d.y;
                    if (this.maze.canStep(x, y, d.x, d.y) && !onRing(ax, ay)) return 1;
                }
                let best = 9;
                for (const d of DIRECTIONS) {
                    if (!this.maze.canStep(x, y, d.x, d.y)) continue;
                    const ax = x + d.x, ay = y + d.y;
                    for (const d2 of DIRECTIONS) {
                        if (this.maze.canStep(ax, ay, d2.x, d2.y) && !onRing(ax + d2.x, ay + d2.y))
                            best = Math.min(best, 2);
                    }
                }
                return best;
            };
            // 硬约束（老泡儿实测绕边路仍严重）：边道上有一步能进内圈的出口 → 强选内切，不再靠概率。
            const hasDirectInner = options.some((d) => !onRing(h.x + d.x, h.y + d.y));
            for (let i = 0; i < options.length; i++) {
                const nx = h.x + options[i].x, ny = h.y + options[i].y;
                const targetOnRing = onRing(nx, ny);
                if (hereOnRing && hasDirectInner) {
                    weights[i] = targetOnRing ? 0.02 : 12; // 有内圈出口必钻内圈，贴边压死
                } else if (hereOnRing) {
                    if (targetOnRing) {
                        weights[i] *= escapingRing ? 0.04 : TUNING.ringStayWeight;
                        if (escapingRing) weights[i] *= Math.max(0.15, 1 / (distToInner(nx, ny) - 1));
                    } else if (escapingRing || this.rng.next() < TUNING.ringInnerExitChance) {
                        weights[i] *= escapingRing ? 8 : 4;
                    }
                } else if (targetOnRing) {
                    weights[i] *= TUNING.ringReentryWeight; // 内圈少往边道回流（0.22 → 0.05）
                }
            }
            let total = 0;
            for (const w of weights) total += w;
            let roll = this.rng.next() * total, chosen = options[options.length - 1];
            for (let i = 0; i < options.length; i++) {
                roll -= weights[i];
                if (roll <= 0) { chosen = options[i]; break; }
            }
            // 硬规则（老泡儿实测绕墙仍严重）：沿墙线连续走超过 ringMaxCells(默认30) 格，
            // 必须转进内格；只从 guardTurn 允许的方向（不 180° 掉头）里挑内格，转完计数清零。
            if (hereOnRing && (e.ringCells || 0) > TUNING.ringMaxCells) {
                const innerOpts = options.filter((d) => !onRing(h.x + d.x, h.y + d.y) && this.guardTurn(e, d));
                if (innerOpts.length) {
                    chosen = innerOpts[Math.floor(this.rng.next() * innerOpts.length)];
                    e.ringCells = 0;
                }
            }
            e.desiredDir = chosen;
        }
        void index;`;
        js = js.replace(wanderAnchor, wanderNew).replace(wanderLf, wanderNew.replace(/\r\n/g, '\n'));
        if (!js.includes('if (!e.recentCells) e.recentCells = [];')) die('NPC 短记忆注入失败');

        // 只在跨入新格时记录足迹，并只在真路口（>2 个可行方向）或撞墙兜底时重选游走方向，
        // 不再每帧 0.36 次随机换向——边道一条道走到黑再自然拐弯，不再原地打转。
        const aiAnchor = '        const head = e.cells[0];\r\n        // 卡墙兜底：同格滞留超过 1.2s 就强制换方向，防止顶墙原地打转。';
        const aiLf = aiAnchor.replace(/\r\n/g, '\n');
        if (!js.includes(aiAnchor) && !js.includes(aiLf)) die('NPC AI 头部锚点未找到');
        const aiNew = `        const head = e.cells[0];
        // 最近走过格短记忆（防边道频繁绕圈）：进新格才记，最多留 16 格
        if (!e.recentCells) e.recentCells = [];
        const hk = keyOf(head.x, head.y);
        if (e.recentCells[e.recentCells.length - 1] !== hk) {
            e.recentCells.push(hk);
            if (e.recentCells.length > 16) e.recentCells.shift();
            // 沿墙线连续走的格数：进内格立刻清零（老泡儿硬规则：超 ringMaxCells 强制转内格）
            e.ringCells = this.maze.isEdge(head.x, head.y) ? (e.ringCells || 0) + 1 : 0;
        }
        // 卡墙兜底：同格滞留超过 1.2s 就强制换方向，防止顶墙原地打转。`;
        js = js.replace(aiAnchor, aiNew).replace(aiLf, aiNew.replace(/\r\n/g, '\n'));

        const rerollAnchor = '        if (!this.canContinue(e) || stuck || this.rng.next() < dt * 0.6 / TUNING.timeScale)\r\n            this.pickAiDirection(e, index, chase > 0 || tailChaser, tailChaser);';
        const rerollLf = rerollAnchor.replace(/\r\n/g, '\n');
        if (!js.includes(rerollAnchor) && !js.includes(rerollLf)) die('NPC 随机换向锚点未找到');
        const rerollNew = `        // 边道滞留计时：游走且待在四周通路时累加，进内圈/追击即清零。
        // 光靠每次决策独立掷骰子压不住连续绕圈，用时间上界保证偶发而非常态。
        const onRingNow = this.maze.isEdge(head.x, head.y);
        e.ringStay = (onRingNow && chase <= 0 && !tailChaser) ? (e.ringStay || 0) + dt : 0;
        // 期望方向才是 advance 实际要走的；顶墙重选只看 e.dir 会每帧覆盖新方向，
        // 造成边道拐角上下横跳（老泡儿实测「转圈太频繁」真凶），改判 desiredDir。
        // 沿墙线格数超上限必须重选方向（硬规则触发闸门），否则只在真路口极低频重选
        const ringForced = onRingNow && (e.ringCells || 0) > TUNING.ringMaxCells;
        const reroll = chase > 0 || tailChaser || ringForced
            ? (ringForced ? true : (this.rng.next() < dt * 0.6 / TUNING.timeScale))
            : (openDirs.length >= 3 && this.rng.next() < dt * 0.04 / TUNING.timeScale); // 游走只在真路口极低频重选
        // 第3条：范围内搜最近定位点，只有比最近玩家身体长的 NPC（红龙）强制奔 beacon（老泡儿规定），
        // 等长/更短的龙不参与；去死端途中者 selfDestructTarget 除外，不掉头。
        const nearBeacon = this.nearestBeacon(head, TUNING.targetSearchRange);
        const nearPlayerForBeacon = this.nearestPlayer(head, TUNING.targetSearchRange);
        const toBeacon = nearBeacon && nearPlayerForBeacon && e.cells.length > nearPlayerForBeacon.cells.length && !e.selfDestructTarget;
        if (toBeacon) {
            e.beaconBoost = true; // 参与即红龙（比玩家长），恒有速度加成
            const step = this.navStepTowards(head, nearBeacon);
            // 180° 掉头调用一律无效（guardTurn 返回 null）：保持原方向；死端 NPC 因此自然冻结不奔 beacon。
            const t = step && this.guardTurn(e, step);
            if (t) e.desiredDir = t;
            else if (!step) this.removeBeacon(nearBeacon); // 不可达才撤销该定位点（掉头无效不撤销，下帧再试）
        } else {
            e.beaconBoost = false;
        }
        // 去死端途中者按自毁路径走，不走普通 AI 选向（避免被 pickAiDirection 覆盖掉自毁方向）。
        if ((!toBeacon && !e.selfDestructTarget) && (!this.canDesire(e) || stuck || reroll))
            this.pickAiDirection(e, index, chase > 0 || tailChaser, tailChaser);`;
        js = js.replace(rerollAnchor, rerollNew).replace(rerollLf, rerollNew.replace(/\r\n/g, '\n'));

        // 边道内切闸门概率（放 TUNING 便于自测/调参）
        const tuningAnchor = '    killsToWin: 10,          // 每关击杀 10 个 NPC 才算赢';
        if (!js.includes(tuningAnchor)) die('NPC 边道闸门：TUNING 锚点未找到');
        js = js.replace(tuningAnchor, tuningAnchor + '\n' +
            '    ringInnerExitChance: 0.45, // 四周通路游走时，每次决策向内侧切出的额外加权概率（老泡儿实测降频）\n' +
            '    ringStayWeight: 0.12,    // 四周通路内继续贴边走的权重倍率，越小越不绕圈\n' +
            '    ringEscapeAfter: 1.2,    // 贴边滞留超过该秒数强制往内圈钻（老泡儿实测降频二次收紧）\n' +
            '    ringReentryWeight: 0.05, // 内圈往边道回流的权重倍率，越小越少回流（改 0.22 → 0.05）\n' +
            '    ringMaxCells: 30,        // 沿墙线连续走超过该格数强制转进内格，转完计数清零（tuning.env 可调）\n' +
            '    targetSearchRange: 1000, // NPC 搜索最近玩家/定位点的最大格距（网络版多玩家预留，tuning.env 可调）\n' +
            '    enemiesOnField: 3,       // 场上常驻敌龙条数（tuning.env 可调，补位与开局都按 min(enemiesOnField, enemiesRemaining)）\n' +
            '    // 第1条：暴走前红圈预警秒数（不要字幕，只闪红圈给反应时间）\n' +
            '    rageWarnSeconds: 3,\n' +
            '    rageSpeedMul: 1.95,      // 狂暴行走倍率（1节/2节超子弹，3节及以上慢于子弹；tuning.env 可调）\n' +
            '    lastNpcTimeoutMin: 60,\n' +
            '    lastNpcTimeoutMax: 120,\n' +
            '    // 第3条：定位点机制（beacon）。滚动判定间隔（秒），随机变量上限 0~beaconMax（默认10），掷0则在玩家当前位置立beacon。\n' +
            '    beaconRollInterval: 1,   // 老泡儿实测：6 秒一掷太慢，改 1 秒一掷\n' +
            '    beaconMax: 10,\n' +
            '    beaconRedBoost: 1.25,    // 红龙（节数比玩家多的敌龙）奔定位点的速度加成倍率\n' +
            '    beaconAvoidDeadEnd: 1,   // 玩家窝在死端（可走方向≤1）时禁止在死端格范围内立定位点（1开 0关）');

        // 集中难度配置（tuning.env）：改一个文件即可全局调难度。
        // 常量插在 TUNING_DEFAULTS 前；每关 applyLevel 算完关卡/轮次倍率后，再压一遍 env 用户设定。
        // 地图预设字段（map*）仅作构建期配置，不进 ENV_OVERRIDES 全局拍平，否则盖掉运行时选择。
        const envCodeStr = envCode();
        const envPresetStr = '    const MAP_PRESETS = ' + JSON.stringify(MAP_PRESETS) + ';\r\n' +
            '    const MAP_PRESET_ORDER = ' + JSON.stringify(MAP_PRESET_ORDER) + ';\r\n' +
            '    const MAP_DEFAULT_SIZE = ' + JSON.stringify(MAP_DEFAULT_SIZE) + ';\r\n';
        if (envCodeStr) {
            const tdB4Anchor = 'const TUNING_DEFAULTS = Object.assign({}, TUNING);';
            if (!js.includes(tdB4Anchor)) die('集中配置：TUNING_DEFAULTS 锚点未找到');
            js = js.replace(tdB4Anchor, envPresetStr + envCodeStr + '\n' + tdB4Anchor);
            const applyEndAnchor = '    TUNING.bulletSpeed *= TUNING.speedScale;       // NPC 弹速随关卡+轮数同步提速';
            if (!js.includes(applyEndAnchor)) die('集中配置：applyLevel 尾部锚点未找到');
            js = js.replace(applyEndAnchor, applyEndAnchor + '\n    // 集中难度配置（tuning.env）最后覆盖，关卡/轮次算完再压一遍用户设定\n    Object.assign(TUNING, ENV_OVERRIDES);\n' +
                '    // tuning.env enemyFireIntervalMul：敌人开火间隔倍率（>1 更慢 / <1 更频繁），保留五关+轮次梯度；\n    // 若 env 里填了绝对 enemyFireMin/Max 则以绝对值为准（不再乘倍率）。\n    const _fireMul = Number(TUNING.enemyFireIntervalMul);\n    if (Number.isFinite(_fireMul) && _fireMul > 0 && _fireMul !== 1 && !(\'enemyFireMin\' in ENV_OVERRIDES) && !(\'enemyFireMax\' in ENV_OVERRIDES)) {\n        TUNING.enemyFireMin *= _fireMul;\n        TUNING.enemyFireMax *= _fireMul;\n    }\n' +
                '    if (typeof applySingleMapPreset === \'function\') applySingleMapPreset(!!(globalThis.__mazeHunter && globalThis.__mazeHunter.netMode === \'net\'));');
        }

        // 第4条：补位上限必须挂计数器——计数器剩 3 时场上最多 3 条，剩 2 时最多 2 条，剩 0 不再出龙。
        // 旧逻辑只按 TUNING.enemiesOnField 硬补，导致计数器减到 0 时场上还杵着 2~3 条活龙。
        {
            const replenishAnchor = '        const aliveCount = this.enemies.filter((e) => e.alive).length;\r\n        if (aliveCount < Math.min(TUNING.enemiesOnField, this.enemiesRemaining) && this.phase === \'playing\') {';
            const replenishLf = replenishAnchor.replace(/\r\n/g, '\n');
            if (!js.includes(replenishAnchor) && !js.includes(replenishLf)) die('第4条：补位条件锚点未找到');
            const replenishNew = `        // 第4条：补位上限 = min(场上常驻数, 剩余配额)，计数器剩几条场上最多几条，剩 0 不再刷 NPC。
        const aliveCount = this.enemies.filter((e) => e.alive).length;
        if (aliveCount < Math.min(TUNING.enemiesOnField, this.enemiesRemaining) && this.phase === 'playing') {`;
            js = js.replace(replenishAnchor, replenishNew).replace(replenishLf, replenishNew.replace(/\r\n/g, '\n'));
        }
        {
            const spawnCapAnchor = '        if (this.spawnedCount >= TUNING.npcSpawnTotal || this.phase !== \'playing\')\r\n            return;';
            const spawnCapLf = spawnCapAnchor.replace(/\r\n/g, '\n');
            if (!js.includes(spawnCapAnchor) && !js.includes(spawnCapLf)) die('第4条：beginSpawnWarning 上限锚点未找到');
            const spawnCapNew = `        if (this.phase !== 'playing') return; // 第4条：常驻补位无总产量上限（spawnedCount 只做行为轮换编号）`;
            js = js.replace(spawnCapAnchor, spawnCapNew).replace(spawnCapLf, spawnCapNew.replace(/\r\n/g, '\n'));
        }


        // 期望方向可行性判定：与 advance 实际走的 direction 一致，避免顶墙每帧重选。
        const ccAnchor = '    canContinue(e) {';
        if (!js.includes(ccAnchor)) die('NPC 期望方向判定：canContinue 锚点未找到');
        js = js.replace(ccAnchor, '    canDesire(e) {\r\n        const h = e.cells[0];\r\n        const d = e.desiredDir;\r\n        return this.maze.canStep(h.x, h.y, d.x, d.y);\r\n    }\r\n    canContinue(e) {');
    }

    // 4c6b. NPC 狂暴机制（老泡儿 2026-12-23 第⑤条）：
    //      场景里只剩最后 1 只已落地 NPC 时，每 10 秒有 30% 概率激活狂暴，持续 10 秒；
    //      狂暴只把该 NPC 的行走速度 ×5（1~5 关都快过玩家子弹速度，出现子弹追不上龙的滑稽场面），
    //      子弹速度、AI 决策、长度、颜色规则一律不变；红龙暴走自带压迫感并给横幅提示。
    {
        const ctorAnchor = '        this.victoryDelayTimer = 0; // 全清后自由活动倒计时（秒）';
        if (!js.includes(ctorAnchor)) die('狂暴机制：构造函数锚点未找到');
        js = js.replace(ctorAnchor, ctorAnchor + '\n        this.rageCheckTimer = 10; // 最后一只 NPC 狂暴检定倒计时（每 10 秒一次，30% 概率）\n' +
            '        this.rageWarnTimer = 0; // 第1条：暴走预警红圈闪烁剩余秒数（>0 时红圈闪，不计入 rageTimer）\n' +
            '        this.rageLoopOn = false; // 暴走音床是否在响（老泡儿 2026-12-28：整段暴走持续沙沙 + 低鸣）\n' +
            '        this.lastNpcTimer = 0; // 最后一条敌龙倒计时导航死端剩余秒数\n' +
            '        this.lastNpcTimeout = 0; // 本次随机超时阈值（lastNpcTimeoutMin~Max）\n' +
            '        this.killsToWin = TUNING.killsToWin; // 本局过关击杀数（按当前地图档位快照，结算文案用）\n' +
            '        // 第3条：定位点统一走 this.beacons[]（带 ownerId），多玩家各自产出\n' +
            '        this.beaconRollTimer = 0; // 第3条：定位点滚动判定计时器（秒）');

        const updAnchor = '        this.enemies.forEach((e, i) => { if (e.alive && e.warning === 0)\r\n            this.updateAi(e, i, dt); });';
        const updLf = updAnchor.replace(/\r\n/g, '\n');
        if (!js.includes(updAnchor) && !js.includes(updLf)) die('狂暴机制：update 调用锚点未找到');
        const updNew = `        this.enemies.forEach((e, i) => { if (e.alive && e.warning === 0)
            this.updateAi(e, i, dt); });
        this.updateRage(dt);
        this.updateBeacon(dt);
        this.updateLastNpcSelfDestruct(dt);`;
        js = js.replace(updAnchor, updNew);

        // 第2条：最后一只 NPC 寻路到死端后，交给死端自身机制（倒计时 → 自爆 → 计入击杀与补位），
        // 站桩等爆头的自尽龙同样是死亡，计数同样减 1（老泡儿规定：只要死亡都算，计数器都要减 1）。
        const reAnchor = '    retireEnemy(e, cause) {';
        if (!js.includes(reAnchor)) die('第2条：retireEnemy 锚点未找到');
        js = js.replace(reAnchor, `    /** NPC 自然消亡（死胡同自爆等）：计入击杀并启动补位，避免最后一只没了游戏停滞。 */
    retireEnemy(e, cause) {
`);

        const aiDefAnchor = '    updateAi(e, index, dt) {';
        if (!js.includes(aiDefAnchor)) die('狂暴机制：updateAi 定义锚点未找到');
        const rageMethod = `    updateRage(dt) {
        // 只统计已落地的存活 NPC；预警中的不算「最后一只」，避免刚刷出来就检定。
        let last = null, aliveCount = 0, raging = 0;
        for (const e of this.enemies) {
            if (e.rageTimer > 0) e.rageTimer = Math.max(0, e.rageTimer - dt);
            // 第1条：暴走前红圈预警倒计时，3 秒后才真正暴走；预警期不计入 rageTimer，NPC 保持正常速度。
            if (e.rageWarnTimer > 0) {
                if (e.rageWarnTimer <= dt) {
                    e.rageWarnTimer = 0;
                    e.rageTimer = 10 + this.rng.next() * 10; // 预警结束，真正进入狂暴 10~20 秒
                    if (this.events && this.events.onRage) this.events.onRage(e);
                } else {
                    e.rageWarnTimer -= dt;
                }
            }
            if ((e.rageTimer || 0) > 0) raging++;
            if (e.alive && e.warning === 0 && (e.rageTimer || 0) === 0 && (e.rageWarnTimer || 0) === 0) { aliveCount++; last = e; }
        }
        // 暴走音床（老泡儿 2026-12-28）：整段狂暴期间持续沙沙 + 低鸣，进出统一在这里开关；
        // 狂暴 NPC 被打死/狂暴时间到 → raging 归零 → 关掉，不会一直响。
        if (raging > 0 && !this.rageLoopOn) {
            this.rageLoopOn = true;
            if (this.events && this.events.onRageLoop) this.events.onRageLoop(true);
        } else if (raging === 0 && this.rageLoopOn) {
            this.rageLoopOn = false;
            if (this.events && this.events.onRageLoop) this.events.onRageLoop(false);
        }
        if (aliveCount !== 1 || !last) {
            this.rageCheckTimer = 10; // 预警中、狂暴中或不止 1 只时重置 10 秒检定倒计时
            return;
        }
        this.rageCheckTimer -= dt;
        if (this.rageCheckTimer <= 0) {
            if (this.rng.next() < 0.30) {
                last.rageWarnTimer = TUNING.rageWarnSeconds; // 第1条：先闪 3 秒红圈预警，不要字幕
                this.rageCheckTimer = 10;
            } else {
                this.rageCheckTimer = 10; // 未中标：每 10 秒再掷一次 30%
            }
        }
    }
`;
        js = js.replace(aiDefAnchor, rageMethod + `    /** 最后一条敌龙倒计时导航死端：场上只剩 1 条已落地敌龙时随机 60~120 秒倒计时，
     *  超时后寻路到最近死端并沿路前进；到达后站桩等爆头，若死端 10 秒自爆则正常计入击杀。
     *  不设任何绕开计数器的判负旁路。 */
    updateLastNpcSelfDestruct(dt) {
        // 老泡儿 2026-12-27 实测修复：狂暴/预警不能打断自毁导航——最后一条龙就算狂暴暴走，
        // 也照样得引去死端（狂暴只是提速，路径导航仍成立）。旧写法把狂暴中的龙排除出 alive，
        // 狂暴一触发 alive=0 → 倒计时清零 → 狂暴结束重掷 60~120 秒，往复循环永远走不完。
        const alive = this.enemies.filter((e) => e.alive && e.warning === 0);
        if (alive.length !== 1) {
            this.lastNpcTimer = 0;
            this.lastNpcTimeout = 0;
            if (alive[0]) { alive[0].selfDestructTarget = null; alive[0].selfDestructPath = null; }
            return;
        }
        const e = alive[0];
        // 关键：倒计时归零并锁定死端后 lastNpcTimer 已是 0，不能凭「timer==0」重新起一轮倒计时，
        // 否则下一帧就把 selfDestructTarget 清掉、敌龙原地回去乱逛（「像没生效」的根因）。
        if (!this.lastNpcTimer && !e.selfDestructTarget) {
            const lo = TUNING.lastNpcTimeoutMin || 60, hi = TUNING.lastNpcTimeoutMax || 120;
            this.lastNpcTimeout = lo + this.rng.next() * Math.max(0, hi - lo);
            this.lastNpcTimer = this.lastNpcTimeout;
            e.selfDestructPath = null;
        }
        if (this.lastNpcTimer > 0) {
            this.lastNpcTimer = Math.max(0, this.lastNpcTimer - dt);
            if (this.lastNpcTimer > 0) return;
        }
        if (!e.selfDestructTarget) {
            const deadEnd = this.findNearestDeadEnd(e.cells[0]);
            if (deadEnd) {
                e.selfDestructTarget = deadEnd;
                e.selfDestructPath = this.navFindPathUnlimited(e.cells[0], deadEnd);
            }
        }
        if (e.selfDestructPath && e.selfDestructPath.length > 0) {
            const head = e.cells[0];
            if (e.selfDestructPath[0].x !== head.x || e.selfDestructPath[0].y !== head.y) {
                e.selfDestructPath = this.navFindPathUnlimited(head, e.selfDestructTarget);
            }
            this.stepAlongPath(e, e.selfDestructPath);
        }
    }
    /** 无步数上限的 BFS 最短路，返回从 from 到 goal 的格数组（含终点）。 */
    navFindPathUnlimited(from, goal) {
        const key = (x, y) => x + ',' + y;
        const q = [[from.x, from.y]];
        const prev = new Map();
        prev.set(key(from.x, from.y), null);
        let head = 0;
        while (head < q.length) {
            const [x, y] = q[head++];
            if (x === goal.x && y === goal.y) {
                const path = [];
                let cur = key(x, y);
                while (cur) {
                    const [cx, cy] = cur.split(',').map(Number);
                    path.push({ x: cx, y: cy });
                    cur = prev.get(cur);
                }
                path.reverse();
                return path;
            }
            for (const dir of DIRECTIONS) {
                const nx = x + dir.x, ny = y + dir.y, k = key(nx, ny);
                if (!this.maze.isWall(nx, ny) && !prev.has(k)) {
                    prev.set(k, key(x, y));
                    q.push([nx, ny]);
                }
            }
        }
        return null;
    }
    /** 找最近死端（可走方向 ≤1 的开放格），返回 {x,y} 或 null。 */
    findNearestDeadEnd(from) {
        const key = (x, y) => x + ',' + y;
        const q = [[from.x, from.y, 0]];
        const seen = new Set([key(from.x, from.y)]);
        let head = 0;
        while (head < q.length) {
            const [x, y, d] = q[head++];
            let exits = 0;
            for (const dir of DIRECTIONS) {
                if (this.maze.canStep(x, y, dir.x, dir.y)) exits++;
            }
            if ((d > 0 || exits <= 1) && !(x === from.x && y === from.y && exits > 1)) {
                if (exits <= 1) return { x, y };
            }
            for (const dir of DIRECTIONS) {
                const nx = x + dir.x, ny = y + dir.y, k = key(nx, ny);
                if (!this.maze.isWall(nx, ny) && !seen.has(k)) {
                    seen.add(k);
                    q.push([nx, ny, d + 1]);
                }
            }
        }
        return null;
    }
    /** 沿路径走一步：把 NPC 的 desiredDir 设为下一格方向（180° 掉头的调用无效，保持原方向）。 */
    stepAlongPath(e, path) {
        if (!path || path.length < 2) return;
        const head = e.cells[0];
        const next = path[1]; // path[0] 是当前格
        const t = this.guardTurn(e, { x: next.x - head.x, y: next.y - head.y });
        if (t) e.desiredDir = t;
    }
    /** 寻路一步：从 from 出发朝 goal 的下一步方向；不可达返回 null。 */
    navStepTowards(from, goal) {
        const path = this.navFindPathUnlimited(from, goal);
        if (!path || path.length < 2) return null;
        return { x: path[1].x - from.x, y: path[1].y - from.y };
    }
    /** 第4条：NPC 任何时候禁止突然 180° 掉头——违反这条的任何转向调用一律无效。
     *  wantDir 若与当前行进方向 e.dir 完全反向：从可行方向里挑一个与 wantDir 夹角最小的非反向方向，
     *  让 NPC 先拐弯绕行；若一个非反向可行方向都没有（死端唯一出路就是反向），返回 null，调用处保持原方向。
     *  死端 NPC 因此自然冻结：不掉头出死端、不奔定位点，只等死端自爆。 */
    guardTurn(e, wantDir) {
        const head = e.cells[0];
        const backX = -e.dir.x, backY = -e.dir.y;
        if (!(wantDir.x === backX && wantDir.y === backY)) return wantDir;
        const open = DIRECTIONS.filter((d) => this.maze.canStep(head.x, head.y, d.x, d.y) && !(d.x === backX && d.y === backY));
        if (!open.length) return null; // 180° 掉头调用无效：无非反向可行方向，保持原方向
        let best = open[0], bestScore = Infinity;
        for (const d of open) {
            const score = Math.abs(d.x - wantDir.x) + Math.abs(d.y - wantDir.y);
            if (score < bestScore) { bestScore = score; best = d; }
        }
        return best;
    }
    /** 定位点集合操作：单机每玩家最多 1 个，网络版直接按 ownerId 扩容，无需改 AI。 */
    setBeacon(b) {
        const idx = this.beacons.findIndex((x) => x.ownerId === b.ownerId);
        if (idx >= 0) this.beacons[idx] = b;
        else this.beacons.push(b);
    }
    removeBeacon(b) {
        const idx = this.beacons.indexOf(b);
        if (idx >= 0) this.beacons.splice(idx, 1);
    }
    removeBeaconByOwner(ownerId) {
        this.beacons = this.beacons.filter((x) => x.ownerId !== ownerId);
    }
    /** 范围内按曼哈顿格距搜最近玩家，超 maxRange 视为不可见。 */
    nearestPlayer(from, maxRange) {
        const limit = maxRange === undefined ? TUNING.targetSearchRange : maxRange;
        let best = null, bestD = Infinity;
        for (const p of this.getPlayers()) {
            if (!p || !p.alive || !p.cells || !p.cells.length) continue;
            const h = p.cells[0];
            const d = Math.abs(h.x - from.x) + Math.abs(h.y - from.y);
            if (d <= limit && d < bestD) { bestD = d; best = p; }
        }
        return best;
    }
    /** 范围内按曼哈顿格距搜最近定位点，超 maxRange 视为不可见。 */
    nearestBeacon(from, maxRange) {
        const limit = maxRange === undefined ? TUNING.targetSearchRange : maxRange;
        let best = null, bestD = Infinity;
        for (const b of this.getBeacons()) {
            if (!b) continue;
            const d = Math.abs(b.x - from.x) + Math.abs(b.y - from.y);
            if (d <= limit && d < bestD) { bestD = d; best = b; }
        }
        return best;
    }
    /** 第3条：定位点机制。滚动判定（每 beaconRollInterval 秒掷 0~beaconMax，掷0则在玩家头格立 beacon）；
     *  只有比玩家身体长的 NPC（红龙）强制奔 beacon（老泡儿规定），红龙到达 beacon 格则 beacon 清除，
     *  NPC 恢复自由 AI。等长/更短的龙不参与，踩过 beacon 也不清除。
     */
    updateBeacon(dt) {
        this.beaconRollTimer = Math.max(0, (this.beaconRollTimer || 0) - dt);
        if (this.beaconRollTimer <= 0) {
            this.beaconRollTimer = TUNING.beaconRollInterval;
            if (this.rng.nextInt ? false : this.rng.next() * (TUNING.beaconMax + 1) < 1) {
                // 范围内搜最近玩家产定位点（网络版多玩家自适应；单机等价 this.getLocalPlayer()）
                const local = this.getLocalPlayer();
                const near = this.nearestPlayer(local ? local.cells[0] : { x: 0, y: 0 }, TUNING.targetSearchRange);
                if (!near) return;
                const ph = near.cells[0];
                // 玩家窝在死端（可走方向 ≤1）时，禁止在死端格范围内立定位点——
                // NPC 全涌过来把唯一出口一堵，玩家必死。本轮跳过，等下一轮再掷。
                if (TUNING.beaconAvoidDeadEnd) {
                    let exits = 0;
                    for (const d of DIRECTIONS) if (this.maze.canStep(ph.x, ph.y, d.x, d.y)) exits++;
                    if (exits > 1) this.setBeacon({ x: ph.x, y: ph.y, ownerId: near.id || 'local' });
                    else this.removeBeaconByOwner(near.id || 'local');
                } else {
                    this.setBeacon({ x: ph.x, y: ph.y, ownerId: near.id || 'local' });
                }
            }
        }
        for (let i = this.beacons.length - 1; i >= 0; i--) {
            const b = this.beacons[i];
            // 只有红龙（比范围内最近玩家身体长）踩到 beacon 格才清除定位点——等长/更短的龙路过不打断。
            for (const e of this.enemies) {
                const near = this.nearestPlayer(e.cells[0] || b, TUNING.targetSearchRange);
                if (e.alive && near && e.cells.length > near.cells.length &&
                    e.cells[0].x === b.x && e.cells[0].y === b.y) {
                    this.removeBeacon(b);
                    break;
                }
            }
        }
    }
` + aiDefAnchor);

        const ucAnchor = `    updateCreature(c, dt) {\r
        this.advance(c, dt, speedForLength(c.cells.length));\r
    }`;
        const ucLf = ucAnchor.replace(/\r\n/g, '\n');
        if (!js.includes(ucAnchor) && !js.includes(ucLf)) die('狂暴机制：updateCreature 锚点未找到');
        const ucNew = `    updateCreature(c, dt) {
        // 狂暴只提速行走（倍率 tuning.env 可调，默认 1.8：仅 1 节时快过子弹，2 节及以上慢于子弹），
        // 子弹速度、转向规则、长度一律不变。
        this.advance(c, dt, speedForLength(c.cells.length) * (c.rageTimer > 0 ? TUNING.rageSpeedMul : 1) * (c.beaconBoost ? TUNING.beaconRedBoost : 1));
    }`;
        js = js.replace(ucAnchor, ucNew).replace(ucLf, ucNew.replace(/\r\n/g, '\n'));

        const stAnchor = "        e.aiState = (chase > 0 || tailChaser) ? '追踪中' : '游走中';";
        if (!js.includes(stAnchor)) die('狂暴机制：aiState 锚点未找到');
        js = js.replace(stAnchor, "        e.aiState = e.rageTimer > 0 ? '狂暴暴走' : ((chase > 0 || tailChaser) ? '追踪中' : '游走中');");

        // 狂暴视觉：龙头外一圈脉动红光 + 速度尾迹，红龙暴走一眼看出压迫感；无 emoji，真机稳。
        const dcAnchor = 'function drawCreature(ctx, c, time, debug) {\r\n    if (!c.alive || c.cells.length === 0) return;';
        const dcLf = dcAnchor.replace(/\r\n/g, '\n');
        if (!js.includes(dcAnchor) && !js.includes(dcLf)) die('狂暴机制：drawCreature 锚点未找到');
        const dcNew = `function drawCreature(ctx, c, time, debug) {
    if (!c.alive || c.cells.length === 0) return;
    if (c.rageTimer > 0 || c.rageWarnTimer > 0) {
        const h = c.cells[0];
        const pulse = 0.5 + 0.5 * Math.sin(time * 18);
        ctx.save();
        ctx.strokeStyle = 'rgba(255,70,90,' + (0.55 + 0.4 * pulse).toFixed(2) + ')';
        ctx.lineWidth = 2.5;
        ctx.shadowColor = '#ff3355'; ctx.shadowBlur = 14;
        ctx.beginPath();
        ctx.arc((h.x + 0.5) * CELL, HUD_TOP + (h.y + 0.5) * CELL, CELL * (0.72 + 0.16 * pulse), 0, Math.PI * 2);
        ctx.stroke();
        clearShadow(ctx);
        ctx.restore();
    }`;
        js = js.replace(dcAnchor, dcNew).replace(dcLf, dcNew.replace(/\r\n/g, '\n'));

        // 狂暴激活给横幅提示 + 警示音（仅这一处事件，未定义的演示局自动跳过）
        const evAnchor = "        onVictory: () => { setBanner(t('victoryBanner', TUNING.killsToWin)); }, // 胜利音乐已在 onVictoryDelay 播过，结算不重播";
        if (!js.includes(evAnchor)) die('狂暴机制：events 锚点未找到');
        js = js.replace(evAnchor, evAnchor + `
        onRage: (e) => { sfx.play('rage'); setBanner(t('rageOn', e.label)); }, // 暴走提示音 = NO.07 轻快哒哒（老泡儿 2026-12-28）
        onRageLoop: (on) => { if (on) sfx.startRageLoop(); else sfx.stopRageLoop(); }, // 暴走整段持续沙沙 + 低鸣恐怖音床（老泡儿 2026-12-28）`);
        // 中英文狂暴横幅词条
        const i18nZh = "        tailChase: '{0} 锁定玩家尾巴，追尾射击 {1} 秒！',";
        const i18nEn = "        tailChase: '{0} targets your tail — firing for {1}s!',";
        if (!js.includes(i18nZh) || !js.includes(i18nEn)) die('狂暴机制：I18N 锚点未找到');
        js = js.replace(i18nZh, i18nZh + "\n        rageOn: '⚠ {0} 狂暴暴走！',");
        js = js.replace(i18nEn, i18nEn + "\n        rageOn: '⚠ {0} ENRAGED!',");
    }

    // 4c7. 出果实测无效修复：吃果后判断玩家节数时，push 已经先把玩家从 1 节变 2 节了，
    //    所以"1节立刻刷"永远进不去。改为吃果前记录玩家节数（playerLenBefore），用它判断。
    const eatersAnchor = '        const eaters = [{ c: this.getLocalPlayer(), isPlayer: true }]';
    if (!js.includes(eatersAnchor)) die('出果修复：eaters 锚点未找到');
    js = js.replace(eatersAnchor, '        const playerLenBefore = this.getLocalPlayer().cells.length; // 吃果前节数（吃果后 push 会让 1 节变 2 节，不能用它判断）\r\n' + eatersAnchor);
    const decideAnchor = '            if (this.getLocalPlayer().cells.length <= 1) {\r\n                this.fruitTimer = 0;\r\n                this.spawnFruit();\r\n            } else {\r\n                this.fruitTimer = (TUNING.fruitIntervalMin + this.rng.next() * (TUNING.fruitIntervalMax - TUNING.fruitIntervalMin)) * TUNING.timeScale * fruitLengthScale(this.getLocalPlayer().cells.length);\r\n            }';
    if (!js.includes(decideAnchor) && !js.includes(decideAnchor.replace(/\r\n/g, '\n'))) die('出果修复：吃果后判断锚点未找到');
    const decideNew = '            if (playerLenBefore <= 1) {\r\n                this.fruitTimer = 0;\r\n                this.spawnFruit();\r\n            } else {\r\n                this.fruitTimer = (TUNING.fruitIntervalMin + this.rng.next() * (TUNING.fruitIntervalMax - TUNING.fruitIntervalMin)) * TUNING.timeScale * fruitLengthScale(playerLenBefore);\r\n            }';
    js = js.replace(decideAnchor, decideNew).replace(decideAnchor.replace(/\r\n/g, '\n'), decideNew.replace(/\r\n/g, '\n'));

    // ⑦ 老泡儿 2026-12-22 定稿：刷果按玩家剩余节数的设定，应在「玩家尾部被击中后」判定，不是每帧比对节数。
    //    在 shrink()（玩家尾巴被击中）与子弹命中玩家尾巴的分支里，减节后立即按新节数重算 fruitTimer。
    //    删掉上一版 _lastFruitLen 每帧比对（不准：复活/非受击掉节也会触发，跟"尾部被击中"不是一回事）。
    // 老泡儿 2026-12-22 定稿：NPC 把玩家尾巴打掉、剩一个头时，若场上无果子 → 当场立刻刷一颗。
    // 真凶：旧写法 fruitTimer=0 要等下一帧，且没判断场上有没有果子；按倍率算又是17.5秒，都不是"立刻"。
    // 正解：1节时直接调 spawnFruit()（内部 fruits.length>=1 保护 = 场上无果才刷）；>=2节才按新节数倍率重算。
    const recomputeLine = 'if (this.getLocalPlayer() && this.getLocalPlayer().cells.length >= 1) { if (this.getLocalPlayer().cells.length <= 1) { this.fruitTimer = 0; this.spawnFruit(); } else { this.fruitTimer = Math.min(this.fruitTimer, (TUNING.fruitIntervalMin + this.rng.next() * (TUNING.fruitIntervalMax - TUNING.fruitIntervalMin)) * TUNING.timeScale * fruitLengthScale(this.getLocalPlayer().cells.length)); } } // 尾部被击中：剩1头且场上无果立刻刷，>=2节按新节数重算';

    // 路径一：shrink(c, amount) 里减节后（玩家被打尾巴走这）。
    const shrinkAnchor = '        c.cells.length -= amount;\r\n        this.syncTrail(c);\r\n        if (c.kind !== \'player\') this.score += TUNING.tailHitScore;';
    if (!js.includes(shrinkAnchor) && !js.includes(shrinkAnchor.replace(/\r\n/g, '\n'))) die('出果修复：shrink 减节锚点未找到');
    const shrinkNew = '        c.cells.length -= amount;\r\n        this.syncTrail(c);\r\n        if (c.kind === \'player\') ' + recomputeLine + '\r\n        if (c.kind !== \'player\') this.score += TUNING.tailHitScore;';
    js = js.replace(shrinkAnchor, shrinkNew).replace(shrinkAnchor.replace(/\r\n/g, '\n'), shrinkNew.replace(/\r\n/g, '\n'));

    // 路径二：updateBullets 里敌方子弹命中玩家尾巴的 else 分支（p.cells.length -= 1 那条）。
    //      老泡儿 2026-12-28 音效：onHit 带 side 参数（'player'），新旧两种写法都认，原样保留
    const bulletTailCallNew = "                        (_f = (_e = this.events).onHit) === null || _f === void 0 ? void 0 : _f.call(_e, p, 'player'); // 敌人打掉玩家尾巴 → 悠悠气泡";
    const bulletTailCallOld = "                        (_f = (_e = this.events).onHit) === null || _f === void 0 ? void 0 : _f.call(_e, p);";
    const bulletTailCall = js.includes(bulletTailCallNew) ? bulletTailCallNew : (js.includes(bulletTailCallOld) ? bulletTailCallOld : '');
    if (!bulletTailCall) die('出果修复：子弹命中玩家尾巴锚点未找到');
    const bulletTailAnchor = '                        p.cells.length -= 1;\r\n                        this.syncTrail(p);\r\n' + bulletTailCall;
    if (!js.includes(bulletTailAnchor) && !js.includes(bulletTailAnchor.replace(/\r\n/g, '\n'))) die('出果修复：子弹命中玩家尾巴锚点未找到');
    const bulletTailNew = '                        p.cells.length -= 1;\r\n                        this.syncTrail(p);\r\n                        ' + recomputeLine + '\r\n' + bulletTailCall;
    js = js.replace(bulletTailAnchor, bulletTailNew).replace(bulletTailAnchor.replace(/\r\n/g, '\n'), bulletTailNew.replace(/\r\n/g, '\n'));
}

// 4c8. 帮助页（老泡儿 2026-12-22）：语言按钮旁加 ? 按钮，点开图形动画规则页，教玩家怎么玩。
{
    // ① 命中函数 + 动画状态：插在 nearLangButton 定义后。
    const nearAnchor = '    const nearLangButton = (x, y) => Math.abs(x - LANG_BUTTON.x) <= LANG_BUTTON.w / 2 + 4 && Math.abs(y - LANG_BUTTON.y) <= LANG_BUTTON.h / 2 + 4;';
    if (!js.includes(nearAnchor)) die('帮助页：nearLangButton 锚点未找到');
    js = js.replace(nearAnchor, nearAnchor + `
    const nearHelpButton = (x, y) => Math.abs(x - HELP_BUTTON.x) <= HELP_BUTTON.w / 2 + 4 && Math.abs(y - HELP_BUTTON.y) <= HELP_BUTTON.h / 2 + 4;
    const nearHelpClose = (x, y) => Math.abs(x - HELP_CLOSE.x) <= HELP_CLOSE.w / 2 + 4 && Math.abs(y - HELP_CLOSE.y) <= HELP_CLOSE.h / 2 + 4;
    const nearHelpNext = (x, y) => Math.abs(x - HELP_NEXT.x) <= HELP_NEXT.w / 2 + 4 && Math.abs(y - HELP_NEXT.y) <= HELP_NEXT.h / 2 + 4;
    app.tapHelpDemo = null;
    app.helpOpen = false; app.helpPage = 0; app.helpAnim = 0;
    app.helpDemo = null; app.helpDemoStep = (dt) => { if (app.helpDemo) helpDemoStep(app, dt); };`);

    // 顶栏三枚 26x26 矩形键热区统一收紧到 32x32（+3），与相邻键 6px 间距不重叠，防误触
    js = js.replace('LANG_BUTTON.w / 2 + 4 && Math.abs(y - LANG_BUTTON.y) <= LANG_BUTTON.h / 2 + 4', 'LANG_BUTTON.w / 2 + 3 && Math.abs(y - LANG_BUTTON.y) <= LANG_BUTTON.h / 2 + 3');
    js = js.replace('HELP_BUTTON.w / 2 + 4 && Math.abs(y - HELP_BUTTON.y) <= HELP_BUTTON.h / 2 + 4', 'HELP_BUTTON.w / 2 + 3 && Math.abs(y - HELP_BUTTON.y) <= HELP_BUTTON.h / 2 + 3');
    js = js.replace('MUSIC_BUTTON.w / 2 + 4 && Math.abs(y - MUSIC_BUTTON.y) <= MUSIC_BUTTON.h / 2 + 4', 'MUSIC_BUTTON.w / 2 + 3 && Math.abs(y - MUSIC_BUTTON.y) <= MUSIC_BUTTON.h / 2 + 3');
    // ② 点击分发：帮助页优先（开时点右半翻页、点左半关、点 ? 关），插在 handleTap 开头。
    const tapStart = '    const handleTapRaw = (x, y) => {\r\n        if (nearMusicButton(x, y)) {';
    if (!js.includes(tapStart) && !js.includes(tapStart.replace(/\r\n/g, '\n'))) die('帮助页：handleTap 锚点未找到');
    const tapHelp = '    const handleTapRaw = (x, y) => {\r\n' +
        '        if (app.helpOpen) { // 帮助页：点 ✕ 或左半关闭，点「下一个」或上方右半翻页\r\n' +
        '            if (nearHelpClose(x, y) || x < VIEW_W * 0.28) { app.helpOpen = false; app.helpDemo = null; app.tapHelpDemo = null; return true; }\r\n' +
        '            if (nearHelpNext(x, y) || y < HELP_NEXT.y - HELP_NEXT.h / 2) {\r\n' +
        '                app.helpPage = (app.helpPage + 1) % HELP_COUNT; app.helpAnim = 0; app.helpDemo = null; app.tapHelpDemo = null;\r\n' +
        '            }\r\n' +
        '            return true;\r\n' +
        '        }\r\n' +
        '        if (nearHelpButton(x, y)) { app.helpOpen = true; app.helpPage = 0; app.helpAnim = 0; app.helpDemo = null; app.tapHelpDemo = null; return true; }\r\n' +
        '        if (nearMusicButton(x, y)) {';
    js = js.replace(tapStart, tapHelp).replace(tapStart.replace(/\r\n/g, '\n'), tapHelp.replace(/\r\n/g, '\n'));

    // ③ 动画计时：主循环每帧推进 helpAnim，并驱动独立的「演示局」按脚本跑真游戏逻辑。
    //    演示局不碰 app.game（正在跑的那一局），且帮助页打开时暂停真局，6 页复刻的全是游戏自己的地图/HUD/摇杆/龙/星果/子弹/尸体。
    const updateAnchor = '        if (!paused && !generating)\r\n            app.game.update(dt);';
    if (!js.includes(updateAnchor) && !js.includes(updateAnchor.replace(/\r\n/g, '\n'))) die('帮助页：主循环 game.update 锚点未找到');
    const updateNew = "        if (app.screen === 'playing' && !generating)\r\n            app.game.update(dt);";
    js = js.replace(updateAnchor, updateNew).replace(updateAnchor.replace(/\r\n/g, '\n'), updateNew.replace(/\r\n/g, '\n'));
    const renderAnchor = '        render(ctx, app);\r\n        surface.requestFrame(loop);';
    if (!js.includes(renderAnchor) && !js.includes(renderAnchor.replace(/\r\n/g, '\n'))) die('帮助页：主循环 render 锚点未找到');
    // BGM 排程 tick：每帧提前 0.32s 铺音符，不依赖 setInterval；暂停时 ctx.suspend 同步冻结
    const loopNew = '        if (app.helpOpen) { app.helpAnim += dt; if (app.helpPage === 0) tapHelpStep(app, dt); else app.helpDemoStep(dt); }\r\n        bgm.tick();\r\n        if (globalThis.__mazeWechatTick) globalThis.__mazeWechatTick();\r\n' + renderAnchor;
    js = js.replace(renderAnchor, loopNew).replace(renderAnchor.replace(/\r\n/g, '\n'), loopNew.replace(/\r\n/g, '\n'));

    // ④ 绘制：在 render() 末尾 drawOverlay 之后画帮助页（最上层）。
    const overlayAnchor = '    drawOverlay(ctx, app);\r\n    void hud;\r\n}';
    if (!js.includes(overlayAnchor) && !js.includes(overlayAnchor.replace(/\r\n/g, '\n'))) die('帮助页：drawOverlay 锚点未找到');
    const overlayNew = '    drawOverlay(ctx, app);\r\n    void hud;\r\n}';
    js = js.replace(overlayAnchor, overlayNew).replace(overlayAnchor.replace(/\r\n/g, '\n'), overlayNew.replace(/\r\n/g, '\n'));
    // 主界面：started=false 直接全屏画主界面，不画局内 HUD / 迷宫 / 摇杆 / 暂停卡
    const homeRenderAnchor = '    drawHud(ctx, app);\n    drawTouchControls(ctx, app);';
    if (!js.includes(homeRenderAnchor) && !js.includes(homeRenderAnchor.replace(/\n/g, '\r\n')))
        die('主界面：render 锚点未找到');
    const homeRenderNew = '    if (app.screen === \'home\') {\n        drawHome(ctx, app);\n        if (app.homePanel === \'help\') drawHelpPage(ctx, app);\n        else if (app.homePanel === \'records\') drawRecordsPanel(ctx, app);\n        else if (app.homePanel === \'settings\') drawSettingsPanel(ctx, app);\n        else if (app.homePanel === \'friends\') drawFriendsPanel(ctx, app);\n        void hud;\n        return;\n    }\n' + homeRenderAnchor;
    js = js.replace(homeRenderAnchor, homeRenderNew).replace(homeRenderAnchor.replace(/\n/g, '\r\n'), homeRenderNew.replace(/\n/g, '\r\n'));

    // ⑤ 演示局：完全独立的 Game 实例（不碰 app.game），用游戏自己的地图/HUD/摇杆/龙/星果/子弹/尸体复刻实机场景。
    //    插在 drawHud 定义之前（全局作用域），保证 drawDemoScene 能直接调 drawMaze/drawFruit/drawCreature 等。
    //    页序：0=点击操作 / 1=摇杆移动 / 2=吃果 / 3=开火 / 4=撞红龙 / 5=撞黄龙（撞绿龙页已删），
    //    下列 page 的分支编号沿用旧值（2=吃果、3/4/5=对撞三连），运行时统一 +1 映射。
    const drawHudAnchor = 'function drawHud(ctx, app) {';
    if (!js.includes(drawHudAnchor)) die('帮助页：drawHud 定义锚点未找到');
    const helpFn = `// ===== 帮助页：实机场景复刻（独立演示局，零新绘制轮子） =====
const HELP_DEMO_SEED = 20261222;
function helpDemoCreate(page) {
    const demoIdx = page - 1; // 演示局内部编号：0=移动 / 1=吃果 / 2=打尾巴 / 3..5=对撞三连
    const saved = {};
    for (const k of ['baseSpeed', 'speedStep', 'enemyFireMin', 'enemyFireMax', 'chaseChance', 'tailChaseInterval'])
        saved[k] = TUNING[k];
    // 演示局只调慢节奏，不改任何绘制/碰撞规则；真实 1-1 地图与配色原样复用。
    TUNING.baseSpeed = 2.6; TUNING.speedStep = 0.12;
    TUNING.enemyFireMin = 999; TUNING.enemyFireMax = 999;
    TUNING.chaseChance = 0; TUNING.tailChaseInterval = 999;
    const demoSeed = demoIdx === 2 ? 203 : HELP_DEMO_SEED; // 打尾巴用自带 y=10 真死端通道（x=11 尽头、x=12 实墙）的 1-1 真地图
    const template = generateMaze(demoSeed);
    const game = createGame(template, demoSeed);
    applyLevel(1, 1);
    for (const k of Object.keys(saved)) TUNING[k] = saved[k];
    // 演示局不靠游戏内刷果，逐页脚本精准投放真星果、真 NPC。
    game.fruitTimer = 999999;
    for (const e of game.enemies) { e.alive = false; e.warning = 0; }
    game.enemies = [];
    game.spawnedCount = 999;
    game.player.cells = Array.from({ length: demoIdx === 2 ? 2 : 3 }, () => ({ x: template.playerSpawn[0], y: template.playerSpawn[1] }));
    game.syncTrail(game.player);
    // 开火页从真出生点朝左直行出发（不先朝右再猛拐），到路口格中心才转向下拐进死端通道
    const initDir = demoIdx === 2 ? { x: -1, y: 0 } : { x: 1, y: 0 };
    game.player.dir = { x: initDir.x, y: initDir.y }; game.player.desiredDir = { x: initDir.x, y: initDir.y };
    game.player.color = '#ffffff'; game.player.accent = '#ffffff';
    const hud = {
        time: 0, score: 0, best: 8880, kills: 0,
        length: game.player.cells.length, speed: speedForLength(game.player.cells.length),
        mapName: template.name, banner: '', bannerTimer: 0,
    };
    const demoApp = {
        game, hud, control: { fire: false, restart: false, joyId: -1, joyX: 0, joyY: 0 },
        level: 1, round: 1, generating: false, paused: false, started: true, shake: 0,
        playing: false, overlay: '', t: 0, step: 0, bankedHeadLives: 0, helpDim: true,
    };
    return demoApp;
}
function helpDemoNpc(game, cell, dir, len, color, accent) {
    const e = game.makeCreature('hunter', cell, dir, len);
    e.color = color; e.accent = accent; e.warning = 0;
    e.shootFlash = 0; e.label = '';
    game.enemies.push(e);
    e.aiState = '游走中'; e.aiStall = { key: '', time: 0 };
    e.chaseTimer = 0; e.fireTimer = 999;
    return e;
}
function helpDemoClear(game) {
    game.enemies = [];
    game.bullets = []; game.fruits = []; game.particles = []; game.corpses = []; game.floatTexts = [];
    game.phase = 'playing'; game.kills = 0;
}
/** 帮助页演示专用：迷宫 BFS 求下一步方向（沿真道路走，不穿墙）。 */
function helpDemoBfsDir(maze, from, goal) {
    const q = [[from[0], from[1]]], prev = new Map();
    prev.set(from[0] + ',' + from[1], null);
    while (q.length) {
        const [x, y] = q.shift();
        if (x === goal[0] && y === goal[1]) break;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const nx = x + dx, ny = y + dy, k = nx + ',' + ny;
            if (!maze.isWall(nx, ny) && !prev.has(k)) { prev.set(k, [x, y]); q.push([nx, ny]); }
        }
    }
    let cur = goal;
    while (cur) {
        const par = prev.get(cur[0] + ',' + cur[1]);
        if (par && par[0] === from[0] && par[1] === from[1]) return { x: cur[0] - from[0], y: cur[1] - from[1] };
        cur = par;
    }
    return null;
}
function helpDemoStep(app, dt) {
    if (app.helpPage === 0) return; // 第 1 页「点击操作」由 tapHelpStep 驱动，不跑演示局
    const d = app.helpDemo;
    if (!d) return;
    const p0Raw = d.page;
    const p0 = p0Raw - 1; // 演示局内部编号：0=移动 / 1=吃果 / 2=打尾巴 / 3..5=对撞三连
    d.t += dt;
    const g = d.game, p = g.player, H = p.cells[0];
    if (p0 >= 3 && p0 <= 5) { g.bullets.length = 0; g.floatTexts.length = 0; g.fruits.length = 0; }
    const setDir = (dx, dy) => { p.desiredDir = { x: dx, y: dy }; };
    const turn = (dir) => { p.dir = dir; p.desiredDir = dir; };
    const fruitAhead = (dist) => {
        const x = H.x + p.dir.x * dist, y = H.y + p.dir.y * dist;
        return !g.maze.isWall(x, y) && !g.fruits.length ? { x, y, kind: 0, born: g.elapsed } : null;
    };
    if (p0 === 0) { // 移动：真迷宫里真龙前进 + 拐弯，摇杆旋钮随方向动，无 NPC 无果
        if (d.t > 1.0 && d.t < 1.0 + dt && g.maze.canStep(H.x, H.y, 0, 1)) setDir(0, 1);
        if (d.t > 2.0 && d.t < 2.0 + dt && g.maze.canStep(H.x, H.y, -1, 0)) setDir(-1, 0);
        if (d.t > 3.0 && d.t < 3.0 + dt && d.step === 0) { helpDemoClear(g); d.step = 1; }
        g.update(dt);
        d.control.joyX = p.dir.x; d.control.joyY = p.dir.y;
        d.hud.banner = t('startTip'); d.hud.bannerTimer = 2;
    } else if (p0 === 1) { // 吃果：真星果放正前方，真龙吃进去、真长一节、真加分、真爆粒子
        if (d.step === 0) {
            const f = fruitAhead(3);
            if (f) { g.fruits.push(f); d.step = 1; }
        } else if (d.step === 1 && g.fruits.length === 0) {
            d.step = 2; d.ate = true; d.hud.banner = t('fruit', TUNING.fruitScore); d.hud.bannerTimer = 2;
        }
        g.update(dt);
        if (!d.ate) { const f = fruitAhead(3); if (f && !g.fruits.length) g.fruits.push(f); }
        d.control.joyX = p.dir.x; d.control.joyY = p.dir.y;
    } else if (p0 === 2) { // 打尾巴：玩家从真出生点走往死端，NPC 一字排开顶死端不动，逐节打光并随长度变色
        if (d.step === 0) {
            // 玩家用真出生点 [6,8] 的 2 节白龙（绝不瞬移）；NPC 一字排开顶在 seed 203 的 y=10 真死端 x=10，
            // 头在 x=10 朝右顶墙，身体依次 x=9..5，共 6 节。
            const e = helpDemoNpc(g, { x: 11, y: 10 }, { x: 1, y: 0 }, 6, '#ff5d73', '#ffd0d8');
            e.cells = Array.from({ length: 6 }, (_, i) => ({ x: 11 - i, y: 10 }));
            e.trail = e.cells.map((c) => ({ x: c.x, y: c.y }));
            e.trail.push({ x: 5, y: 10 });
            e.aiStates = 0; d.e = e; d.eStartLen = 6; d.step = 1;
        } else if (d.step === 1) {
            // 玩家真诚推进 + 真 shoot 节流；不调 g.update 的 AI/头头判定，
            // 红龙顶死端不动，真子弹逐节削尾，每帧跑真 updateEnemyColors() 按长度红→黄→绿变色。
            g.elapsed += dt;
            g.shootCooldown = Math.max(0, (g.shootCooldown || 0) - dt);
            g.player.shootFlash = Math.max(0, (g.player.shootFlash || 0) - dt);
            const ph = p.cells[0], eh = d.e && d.e.cells[0];
            // 玩家速度降 50%（0.9 → 0.45）；从真出生点走到路口再拐进死端通道，绝不提前转向。
            // 严格走到路口格才转向：只在当前格已可沿新方向直行时才改向，绝不提前预拐。
            // 路口顺序：出生点[6,8]→[4,8]下拐→[4,10]右拐→一路直行到死端[11,10]。
            if (!d.turnedDown && ph.x === 4 && ph.y === 8 && p.moveProgress >= 0.5) {
                d.turnedDown = true;
                p.dir = { x: 0, y: 1 }; p.desiredDir = { x: 0, y: 1 };
            }
            if (!d.inCorridor && ph.x === 4 && ph.y === 10 && p.moveProgress >= 0.5) d.inCorridor = true;
            if (d.inCorridor) {
                p.dir = { x: 1, y: 0 }; p.desiredDir = { x: 1, y: 0 };
                // 一直往前走，直到顶到死端墙（x=11 是 NPC 头占据的死端尽头格，再往前是 x=12 实墙）
                if (!d.e || d.e.alive || ph.x < 10)
                    g.advance(p, dt, speedForLength(p.cells.length) * TUNING.playerSpeedBonus * 0.45);
            } else {
                // 还没走到 [4,10] 路口：沿当前方向直行，不提前转向
                g.advance(p, dt, speedForLength(p.cells.length) * TUNING.playerSpeedBonus * 0.45);
            }
            g.updateEnemyColors();
            // 进入死端通道且位于红龙左侧才真吐弹，路上不浪费子弹
            const p2 = p.cells[0];
            if (d.e && d.e.alive && p2.y === 10 && p2.x >= 5 && p2.x < eh.x && d.t >= 4.0 && !g.bullets.some((b) => b.owner === 'player')) g.shoot();
            if (d.e && d.e.alive && d.e.cells.length < d.eStartLen) {
                d.eStartLen = d.e.cells.length;
                d.hud.banner = t('hit', 'NPC'); d.hud.bannerTimer = 1.6;
            }
            if (d.e && d.e.alive) { d.eCells = d.e.cells.slice(); d.eTrail = (d.e.trail || []).slice(); d.eDir = { x: d.e.dir.x, y: d.e.dir.y }; }
            if (d.e && !d.e.alive && d.step === 1) {
                d.step = 2; d.hud.kills = 1; d.hud.banner = t('killHead', 'NPC', TUNING.headShotScore); d.hud.bannerTimer = 3;
                // 爆头击杀没有对撞尸体，补一具真尸体（同 makeCorpse 路径，dir 必须有）
                g.corpses.push({ cells: d.eCells, trail: d.eTrail, dir: d.eDir, moveProgress: d.e.moveProgress || 0,
                    color: d.e.color, accent: d.e.accent, age: 0, isEnemy: true });
            }
        } else {
            // 击杀后玩家继续往死端走，顶到尽头格 x=11（x=12 实墙）才停住，等尸体渐隐完自动重播
            if (p.cells[0].x < 11) g.advance(p, dt, speedForLength(p.cells.length) * TUNING.playerSpeedBonus * 0.45);
            g.updateCorpses(dt);
        }
        g.updateBullets(dt); g.updateParticles(dt); g.updateFloatTexts(dt); g.updateCorpses(dt);
        g.player.shootFlash = Math.max(0, (g.player.shootFlash || 0) - dt);
        g.shootCooldown = Math.max(0, (g.shootCooldown || 0) - dt);
        d.hud.bannerTimer = Math.max(0, (d.hud.bannerTimer || 0) - dt);
        if (d.hud.bannerTimer === 0) d.hud.banner = '';
        d.control.joyX = p.dir.x; d.control.joyY = p.dir.y;
    } else if (p0 === 3 || p0 === 4 || p0 === 5) { // 对撞三连：红龙(玩家输) / 黄龙(同长玩家赢) / 绿龙(玩家赢)
        // 颜色完全照游戏 updateEnemyColors() 真实规则：比玩家长=红、同长=黄、比玩家短=绿。
        const cfg = p0 === 3 ? { pLen: 2, eLen: 5, color: '#ff5d73', accent: '#ffd0d8', win: false }
                  : p0 === 4 ? { pLen: 3, eLen: 3, color: '#ffcf5a', accent: '#fff3c4', win: true }
                  :            { pLen: 4, eLen: 2, color: '#5ce08a', accent: '#d4ffdc', win: true };
        if (d.step === 0) {
            // 对撞起点挪到 y=8（提示卡只盖 y≥12，撞头与撞后前进全程都看得见）
            const origin = { x: 6, y: 8 };
            const f = !g.maze.isWall(origin.x + 4, origin.y) ? { x: origin.x + 4, y: origin.y, kind: 0, born: g.elapsed } : null;
            if (f) {
                g.debugSetLength(p, cfg.pLen);
                g.player.cells = Array.from({ length: cfg.pLen }, (_, i) => ({ x: origin.x - i, y: origin.y }));
                g.player.dir = { x: 1, y: 0 }; g.player.desiredDir = { x: 1, y: 0 };
                g.syncTrail(g.player);
                g.fruits = [];
                const e = helpDemoNpc(g, f, { x: -1, y: 0 }, cfg.eLen, cfg.color, cfg.accent);
                e.cells = Array.from({ length: cfg.eLen }, (_, i) => ({ x: f.x + i, y: f.y }));
                e.trail = e.cells.map((c) => ({ x: c.x, y: c.y }));
                e.trail.push({ x: f.x + cfg.eLen, y: f.y });
                e.aiStates = 0; d.e = e; d.step = 1;
                // 演示速度统一放慢约 35%，让对撞与撞后继续前进看得更清楚（不改游戏真规则）
                d.spd = speedForLength(cfg.pLen) * TUNING.playerSpeedBonus * 0.65;
                d.eSpd = speedForLength(cfg.eLen) * 0.65;
            }
        } else if (d.step === 1) {
            // 只推玩家与演示 NPC，走的是真 advance + 真 resolveHeadCollisions（长胜短死，同长玩家赢）
            if (p.alive) g.advance(p, dt, d.spd);
            if (d.e && d.e.alive) g.advance(d.e, dt, d.eSpd);
            g.resolveHeadCollisions(); g.updateCorpses(dt); g.updateParticles(dt);
            if (g.corpses.length) {
                d.step = 2;
                // 对撞演示干净收场：撞完只剩尸体与撞散粒子，不留子弹/加分浮字/计分/击杀数，
                // 让老泡儿一眼看清「这就是撞头」，不是开火打死的。
                g.bullets = []; g.floatTexts = []; g.fruits = []; g.score = 0; g.kills = 0;
                d.hud.banner = (LANG === 'zh' ? (cfg.win ? '对撞获胜 · 对方出局！' : '对撞失败 · 玩家出局！')
                                              : (cfg.win ? 'Head-on win — foe dies!' : 'Head-on crash — you lose!'));
                d.hud.bannerTimer = 3;
            }
        } else {
            // 对撞结束后赢家继续往前走，不停住：撞红龙=红龙继续，撞黄/绿龙=玩家继续。
            // 确定性 BFS 沿真道路推进：撞红龙后红龙持续朝长通道跑，撞黄/绿龙后玩家持续朝右跑，
            // 绝不依赖 pickAiDirection 的随机撞墙换向，也不会原地卡住。
            const drive = (c, route, key, spd) => {
                if (!c.alive) return;
                const h = c.cells[0];
                if (!d[key] || (h.x === route[d[key]][0] && h.y === route[d[key]][1])) {
                    d[key] = Math.min((d[key] || 0) + 1, route.length - 1);
                }
                const goal = route[d[key]];
                const nd = helpDemoBfsDir(g.maze, [h.x, h.y], goal);
                if (nd && g.maze.canStep(h.x, h.y, nd.x, nd.y)) { c.dir = nd; c.desiredDir = nd; }
                g.advance(c, dt, spd);
            };
            // 撞黄/绿龙：玩家先沿 y=8 冲到 x=12，再沿真道路下拐到 y=10 长通道一路向左跑，全程不停且始终在提示卡上方
            if (p.alive) drive(p, [[12, 8], [10, 10], [0, 10]], 'pRoute', d.spd);
            // 撞红龙：红龙先沿真道路下拐到 y=10 长通道，再一路向左跑到底
            if (d.e && d.e.alive) drive(d.e, [[3, 10], [0, 10]], 'eRoute', d.eSpd);
            // 撞散粒子和尸体必须一起自然淡出，否则粒子冻在原地像「子弹一直没消失」
            g.updateCorpses(dt); g.updateParticles(dt); g.updateFloatTexts(dt);
        }
    }
    d.hud.score = g.score; d.hud.length = p.cells.length; d.hud.kills = g.kills;
    d.hud.time = g.elapsed; d.hud.speed = speedForLength(p.cells.length);
    // 打尾巴页：尸体 2 秒渐隐完自动重播；对撞三页：给赢家留足 4 秒继续前进再重播，
    // 随时点开都能看见完整过程，不会只剩一条龙干跑。
    const replayAt = p0 === 2 ? 3 : 8;
    if ((p0 === 2 || p0 === 3 || p0 === 4 || p0 === 5) && d.step >= 2 && !g.corpses.length && d.t > replayAt) {
        const fresh = helpDemoCreate(p0Raw); fresh.page = p0Raw;
        app.helpDemo = fresh;
    }
}
function drawDemoScene(ctx, d) {
    const g = d.game;
    clearShadow(ctx);
    ctx.save();
    drawMaze(ctx, g.maze, g.elapsed, 1);
    if (g.drawDeadEndMarkers) g.drawDeadEndMarkers(ctx, g.elapsed);
    // 对撞三页只画地图/尸体/龙，不画星果/子弹/粒子/加分浮字（撞头演示干净，不混开火得分）
    // 放在 drawHelpPage 步进之后、绘制之前，保证这一帧新生成的果/弹/粒子/浮字也不露脸。
    const cleanCrash = d.page >= 4 && d.page <= 6;
    if (cleanCrash) { g.bullets.length = 0; g.floatTexts.length = 0; g.fruits.length = 0; }
    if (!cleanCrash) for (const f of g.fruits) drawFruit(ctx, f, g.elapsed);
    if (!cleanCrash) for (const b of g.bullets) {
        const enemyShot = b.owner === 'enemy';
        ctx.save();
        ctx.shadowColor = enemyShot ? '#ff8a5c' : '#9de8ff'; ctx.shadowBlur = 10;
        ctx.fillStyle = enemyShot ? '#ffd9c4' : '#dff8ff';
        ctx.beginPath(); ctx.arc((b.x + 0.5) * CELL, HUD_TOP + (b.y + 0.5) * CELL, 3.5, 0, Math.PI * 2); ctx.fill();
        ctx.restore();
    }
    for (const pt of g.particles) {
        if (pt.delay > 0) continue;
        ctx.globalAlpha = Math.max(0, pt.life / pt.maxLife);
        ctx.fillStyle = pt.color;
        const s = pt.size || 3;
        ctx.fillRect((pt.x + 0.5) * CELL - s / 2, HUD_TOP + (pt.y + 0.5) * CELL - s / 2, s, s);
    }
    ctx.globalAlpha = 1;
    if (!cleanCrash) for (const ft of g.floatTexts) {
        const ftAlpha = Math.max(0, ft.life / 1.0);
        ctx.globalAlpha = ftAlpha;
        text(ctx, ft.text, (ft.x + 0.5) * CELL, HUD_TOP + (ft.y + 0.5) * CELL - (1 - ftAlpha) * 22, 15, ft.color || '#ffe27a', 'center', '800');
    }
    ctx.globalAlpha = 1;
    clearShadow(ctx);
    for (const corpse of g.corpses) drawCorpse(ctx, corpse);
    for (const e of g.enemies) drawCreature(ctx, e, g.elapsed, false);
    drawCreature(ctx, g.player, g.elapsed, false);
    clearShadow(ctx);
    ctx.restore();
    drawHud(ctx, d);
    drawTouchControls(ctx, d);
    if (d.overlay) {
        ctx.save();
        ctx.fillStyle = 'rgba(4,14,21,0.72)';
        ctx.fillRect(0, HUD_TOP, VIEW_W, MAP_ROWS * CELL);
        text(ctx, d.overlay, VIEW_W / 2, HUD_TOP + 30, 14, '#ffe27a', 'center', '800');
        ctx.restore();
    }
}
`;
    js = js.replace(drawHudAnchor, helpFn + drawHudAnchor);

    // ⑥ drawHelpPage：整屏实机演示 + 顶部说明条 + 底部「关闭 / 下一个」并排按钮。
    const helpCommon = `function drawHelpHeader(ctx, p, title) {
    const W = VIEW_W;
    ctx.save();
    ctx.fillStyle = 'rgba(4,12,24,0.98)'; ctx.fillRect(0, 0, W, 32);
    ctx.fillStyle = 'rgba(94,200,255,0.45)'; ctx.fillRect(0, 31, W, 1);
    text(ctx, t('helpHeader') + title, 12, 16, 13, '#ffe27a', 'left', '800');
    text(ctx, (p + 1) + ' / ' + HELP_COUNT, W - 42, 16, 11, '#7fe8dc', 'center', '700');
    ctx.restore();
}
function drawHelpButtons(ctx) {
    const hc = HELP_CLOSE, hn = HELP_NEXT;
    ctx.save();
    ctx.fillStyle = 'rgba(255,90,110,0.94)';
    roundedRect(ctx, hc.x - hc.w / 2, hc.y - hc.h / 2, hc.w, hc.h, 12); ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.55)'; ctx.lineWidth = 1;
    roundedRect(ctx, hc.x - hc.w / 2 + 0.5, hc.y - hc.h / 2 + 0.5, hc.w - 1, hc.h - 1, 12); ctx.stroke();
    text(ctx, t('helpClose'), hc.x, hc.y, 14, '#fff', 'center', '800');
    ctx.fillStyle = 'rgba(49,226,200,0.92)';
    roundedRect(ctx, hn.x - hn.w / 2, hn.y - hn.h / 2, hn.w, hn.h, 12); ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.55)'; ctx.lineWidth = 1;
    roundedRect(ctx, hn.x - hn.w / 2 + 0.5, hn.y - hn.h / 2 + 0.5, hn.w - 1, hn.h - 1, 12); ctx.stroke();
    text(ctx, t('helpNext'), hn.x, hn.y, 14, '#07202c', 'center', '800');
    ctx.restore();
}
/** 第 1 页「点击操作」专用演示局初始状态：真 1-1 迷宫 + 真龙 + 7 格导航路径 + 时间线。 */
function tapHelpCreate() {
    const tpl = generateMaze(HELP_DEMO_SEED);
    const maze = new Maze(tpl);
    const from = { x: tpl.playerSpawn[0], y: tpl.playerSpawn[1] };
    // 挑一条 7 格（上限）且多拐弯的路径：点击位置与整条轨迹都在龙头上方，远离底部提示卡，不被挡住
    // 演示动画按 7 格节奏设计（1.2s 出线、6.2s 走到位），navMaxSteps 调大后仍按 7 格挑，不能跟着变长
    const DEMO_STEPS = Math.min(NAV_MAX_STEPS, 7);
    const candidates = [];
    for (let y = 0; y < maze.rows; y++) {
        for (let x = 0; x < maze.cols; x++) {
            const p = navFindPath(maze, from, { x, y });
            if (!p || p.length - 1 !== DEMO_STEPS) continue;
            if (y >= from.y) continue; // 点击位置必须在龙头上方，不往下
            if (p.some(c => c.y > from.y)) continue; // 整条轨迹不得下到龙头所在行以下
            let turns = 0;
            for (let i = 2; i < p.length; i++) {
                const ax = p[i - 1].x - p[i - 2].x, ay = p[i - 1].y - p[i - 2].y;
                const bx = p[i].x - p[i - 1].x, by = p[i].y - p[i - 1].y;
                if (ax !== bx || ay !== by) turns++;
            }
            candidates.push({ goal: { x, y }, path: p, turns, dist: Math.hypot(x - from.x, y - from.y) });
        }
    }
    candidates.sort((a, b) => (b.turns - a.turns) || (b.dist - a.dist));
    const pick = candidates.length ? candidates[0] : { goal: { x: from.x - 2, y: from.y - 5 }, path: navFindPath(maze, from, { x: from.x - 2, y: from.y - 5 }) || [from] };
    const goal = pick.goal, path = pick.path;
    const d = helpDemoCreate(0);
    d.page = 0;
    d.game.maze = maze;
    d.game.fruits = []; d.game.bullets = []; d.game.particles = []; d.game.corpses = []; d.game.floatTexts = [];
    d.game.enemies = [];
    d.game.player.cells = Array.from({ length: 3 }, () => ({ x: from.x, y: from.y }));
    d.game.syncTrail(d.game.player);
    const first = path[1] || from;
    const dir = { x: first.x - from.x, y: first.y - from.y };
    d.game.player.dir = { x: dir.x, y: dir.y };
    d.game.player.desiredDir = { x: dir.x, y: dir.y };
    d.game.player.moveProgress = 0;
    // 动画节拍：0~0.65s 手图标移到目标格 → 0.9s 点下出现圆点 → 1.2s 出导航线并沿路走 → 走到目标后停 1.4s → 循环
    d.t = 0; d.tapGoal = goal; d.path = path; d.from = from; d.tapPhase = 0; d.arrivedAt = 0;
    return d;
}
/** 每帧推进第 1 页「点击操作」演示：手先点 → 出圆点/导航线 → 真 advance 逐格走到目标 → 停一下重置循环。 */
function tapHelpStep(app, dt) {
    let d = app.tapHelpDemo;
    if (!d) { d = app.tapHelpDemo = tapHelpCreate(); }
    d.t += dt;
    const cycle = d.arrivedAt ? d.arrivedAt + 1.4 : 6.8; // 走到目标后停 1.4 秒再重播，绝不在半路掐断
    if (d.t >= cycle) {
        d = app.tapHelpDemo = tapHelpCreate();
        d.t = dt;
    }
    const g = d.game, p = g.player, H = p.cells[0];
    const path = d.path, goal = d.tapGoal;
    const HAND_ARRIVE = 0.65, TAP_AT = 0.9, LINE_AT = 1.2, WALK_CAP = 6.2;
    d.handArrive = HAND_ARRIVE; d.tapAt = TAP_AT; d.lineAt = LINE_AT;
    const atGoal = H.x === goal.x && H.y === goal.y;
    if (atGoal) {
        p.moveProgress = 0; // 到点后把插值归零，龙头稳稳落在目标格心
        d.arrivedAt = d.arrivedAt || d.t;
        d.tapPhase = 3;
    } else if (d.t >= LINE_AT && d.t < WALK_CAP) {
        d.tapPhase = 2;
        // 逐格对齐路径：头在 path[i] 且下一步是 path[i+1]，就朝该方向走真 advance；
        // 一直走到终点格才停，绝不中途按固定时间掐断。
        let idx = -1;
        for (let i = 0; i < path.length; i++) {
            if (H.x === path[i].x && H.y === path[i].y) idx = i;
        }
        if (idx >= 0 && idx < path.length - 1) {
            const next = path[idx + 1];
            const dir = { x: next.x - H.x, y: next.y - H.y };
            if (dir.x && dir.y === 0 || dir.y && dir.x === 0) {
                p.dir = dir; p.desiredDir = dir;
                g.advance(p, dt, 2.6);
            }
        }
    } else if (d.t >= TAP_AT) {
        d.tapPhase = 1;
    } else {
        d.tapPhase = 0;
    }
    d.control.joyX = p.dir.x; d.control.joyY = p.dir.y;
    return d;
}
/** 画「食指点击」简约线性手势图标（指尖落在 fx,fy）：纯描边 + 圆角，仿老泡儿选定图标，无放射波纹。 */
function drawTapHandIcon(ctx, fx, fy, press) {
    ctx.save();
    ctx.translate(fx, fy + press * 2);
    const s = 0.4 - press * 0.02; // 缩小 50%
    ctx.scale(s, s);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.shadowColor = 'rgba(0,0,0,0.5)'; ctx.shadowBlur = 5; ctx.shadowOffsetY = 2;
    ctx.strokeStyle = '#f4fbff';
    ctx.lineWidth = 4;
    ctx.beginPath();
    // 食指左侧 → 食指圆顶（指尖 0,0）→ 食指右侧
    ctx.moveTo(-6, 36);
    ctx.lineTo(-6, 8);
    ctx.quadraticCurveTo(-6, 0, 0, 0);
    ctx.quadraticCurveTo(6, 0, 6, 8);
    ctx.lineTo(6, 34);
    // 中指
    ctx.quadraticCurveTo(6, 26, 8.5, 24);
    ctx.quadraticCurveTo(12, 21, 14.5, 24);
    ctx.quadraticCurveTo(17, 26, 17, 35);
    // 无名指
    ctx.quadraticCurveTo(17, 29, 19.5, 27);
    ctx.quadraticCurveTo(23, 24, 25.5, 27);
    ctx.quadraticCurveTo(28, 29, 28, 38);
    // 小指
    ctx.quadraticCurveTo(28, 33, 30.5, 31);
    ctx.quadraticCurveTo(34, 29, 36.5, 32);
    ctx.quadraticCurveTo(39, 35, 39, 42);
    ctx.lineTo(39, 58);
    ctx.quadraticCurveTo(39, 62, 35, 66);
    ctx.lineTo(26, 74);
    // 底座上沿 → 左下 → 拇指
    ctx.lineTo(-4, 74);
    ctx.lineTo(-13, 58);
    ctx.quadraticCurveTo(-23, 54, -20, 46);
    ctx.quadraticCurveTo(-18, 41, -13, 43);
    ctx.lineTo(-6, 47);
    ctx.lineTo(-6, 36);
    ctx.stroke();
    clearShadow(ctx);
    // 独立手腕底座矩形
    roundedRect(ctx, -5, 74, 33, 12, 3);
    ctx.stroke();
    ctx.restore();
}
/** 第 1 页：动画演示「手图标点屏幕 → 出现圆点和导航线 → 龙头沿路走到点击处」。 */
function drawTapSteerHelp(ctx, app) {
    const W = VIEW_W;
    const d = tapHelpStep(app, 0); // drawHelpPage 在步进后调用，这里只保底不推进时间
    const g = d.game, p = g.player, H = p.cells[0];
    drawHelpHeader(ctx, 0, LANG === 'zh' ? '点击操作' : 'TAP TO STEER');    drawMaze(ctx, g.maze, app.helpAnim || 0, 1);
    // 点击范围内的淡青光晕（与真机口径一致，以当前龙头为中心；半径同样按视口半对角线封顶）
    const cx = (H.x + 0.5) * CELL, cy = HUD_TOP + (H.y + 0.5) * CELL;
    const helpHaloR = CELL * Math.min(NAV_MAX_STEPS + 0.7, Math.hypot(MAP_COLS, MAP_ROWS) / 2);
    const halo = ctx.createRadialGradient(cx, cy, CELL * 0.4, cx, cy, helpHaloR);
    halo.addColorStop(0, 'rgba(49,226,200,0.075)');
    halo.addColorStop(0.72, 'rgba(49,226,200,0.03)');
    halo.addColorStop(1, 'rgba(49,226,200,0)');
    ctx.fillStyle = halo;
    ctx.beginPath(); ctx.arc(cx, cy, helpHaloR, 0, Math.PI * 2); ctx.fill();
    const target = d.tapGoal;
    const tx = (target.x + 0.5) * CELL, ty = HUD_TOP + (target.y + 0.5) * CELL;
    // ① 手图标：从目标格右下方斜移到目标格，0.9s 点下（有短促下压），点完淡出退场
    if (d.tapPhase <= 1) {
        const u = Math.min(1, d.t / d.handArrive);
        const ease = 1 - (1 - u) * (1 - u);
        const sx = tx + 54, sy = ty + 54;
        const hx = sx + (tx - sx) * ease, hy = sy + (ty - sy) * ease;
        const press = d.tapPhase === 1 ? Math.min(1, (d.t - d.tapAt) / 0.18) : 0;
        ctx.save();
        ctx.globalAlpha = d.tapPhase === 1 ? Math.max(0, 1 - (d.t - d.tapAt) / 0.45) : 1;
        drawTapHandIcon(ctx, hx, hy, press);
        ctx.restore();
        // 指尖点下瞬间的扩散圈（伴随圆点出现）
        if (d.tapPhase === 1) {
            const q = Math.min(1, (d.t - d.tapAt) / 0.3);
            ctx.strokeStyle = 'rgba(120,255,232,' + (0.85 * (1 - q)).toFixed(3) + ')';
            ctx.lineWidth = 2;
            ctx.beginPath(); ctx.arc(tx, ty, CELL * (0.25 + q * 0.9), 0, Math.PI * 2); ctx.stroke();
        }
    }
    // ② 点下之后才出现目标圆点（本页不画导航连线，只靠龙头沿真路径移动演示）
    if (d.tapPhase >= 1) {
        const pulse = 0.5 + 0.5 * Math.sin(Date.now() / 260);
        ctx.save();
        // 目标格圆点 + 脉冲光圈
        ctx.strokeStyle = 'rgba(49,226,200,' + (0.45 + pulse * 0.45).toFixed(3) + ')';
        ctx.lineWidth = 1.6;
        ctx.beginPath(); ctx.arc(tx, ty, CELL * (0.36 + pulse * 0.1), 0, Math.PI * 2); ctx.stroke();
        ctx.fillStyle = 'rgba(49,226,200,0.16)';
        ctx.fillRect(target.x * CELL + 2, HUD_TOP + target.y * CELL + 2, CELL - 4, CELL - 4);
        ctx.fillStyle = 'rgba(120,255,232,0.9)';
        ctx.beginPath(); ctx.arc(tx, ty, 3, 0, Math.PI * 2); ctx.fill();
        ctx.restore();
    }
    // 真龙（含真插值轨迹绘制）沿路径前进、逐格自动拐弯
    drawCreature(ctx, p, app.helpAnim || 0, false);
    clearShadow(ctx);
    // 说明卡 + 「关闭 / 下一个」并排按钮
    const cardW = W - 32, cardH = 118, cardX = 16, cardY = 344;
    const big = LANG === 'zh' ? 14 : 12, sm = LANG === 'zh' ? 12 : 11;
    ctx.save();
    uiGlass(ctx, cardX, cardY, cardW, cardH, 14, 0.94);
    ctx.fillStyle = 'rgba(94,200,255,0.55)'; ctx.fillRect(cardX + 14, cardY + 29, cardW - 28, 1);
    text(ctx, t('helpTip'), W / 2, cardY + 16, 14, '#ffe27a', 'center', '800');
    text(ctx, t('helpTap1'), W / 2, cardY + 46, big, '#dff2ff', 'center', '700');
    text(ctx, t('helpTap2', NAV_MAX_STEPS), W / 2, cardY + 67, sm, '#a8e8ff', 'center', '600');
    ctx.restore();
    drawHelpButtons(ctx);
}
`;
    const helpPage = `function drawHelpPage(ctx, app) {
    const W = VIEW_W, H = VIEW_H, p = app.helpPage || 0;
    if (p === 0) {
        // 第 1 页「点击操作」：主循环每帧先推进 tapHelpStep，再进这里绘制
        drawTapSteerHelp(ctx, app);
        return;
    }
    if (!app.helpDemo || app.helpDemo.page !== p) {
        app.helpDemo = helpDemoCreate(p); app.helpDemo.page = p;
        app.helpDemoStep = (dt) => helpDemoStep(app, dt);
    }
    helpDemoStep(app, 0);
    // 整屏就是游戏自己的场景：真迷宫、真 HUD、真摇杆、真龙、真果、真子弹、真特效。
    drawDemoScene(ctx, app.helpDemo);
    // 顶部轻提示条：标题 + 页码 + 操作说明（不遮 HUD 与地图主体）
    drawHelpHeader(ctx, p, t('helpPage' + p));
    // 底部规则说明（压在操作栏上沿，不挡地图）
    const stickSide = t(typeof LEFT_HAND !== 'undefined' && LEFT_HAND ? 'helpTipRight' : 'helpTipLeft');
    const fireSide = t(typeof LEFT_HAND !== 'undefined' && LEFT_HAND ? 'helpTipLeft' : 'helpTipRight');
    const lines = [
        [t('helpTap1'), t('helpTap2', NAV_MAX_STEPS)],
        [t('helpStick1', stickSide), t('helpStick2')],
        [t('helpGrow1'), t('helpGrow2')],
        [t('helpFire1', fireSide), t('helpFire2')],
        [t('helpRed1'), t('helpRed2')],
        [t('helpGold1'), t('helpGold2')],
    ];
    // 帮助提示卡片：挪到地图中间偏下，带「帮助提示」主题标题 + 放大的字号 + 底部大关闭按钮，
    // 让玩家一眼分清「正在看帮助页」而不是真局，同时不挡顶栏与底部摇杆/开火键。
    const ls = lines[p];
    const cardW = W - 32, cardH = 118, cardX = 16, cardY = 344;
    const big = LANG === 'zh' ? 14 : 12, sm = LANG === 'zh' ? 12 : 11;
    ctx.save();
    uiGlass(ctx, cardX, cardY, cardW, cardH, 14, 0.94);
    ctx.fillStyle = 'rgba(94,200,255,0.55)'; ctx.fillRect(cardX + 14, cardY + 29, cardW - 28, 1);
    text(ctx, t('helpTip'), W / 2, cardY + 16, 14, '#ffe27a', 'center', '800');
    text(ctx, ls[0], W / 2, cardY + 46, big, '#dff2ff', 'center', '700');
    text(ctx, ls[1], W / 2, cardY + 67, sm, '#a8e8ff', 'center', '600');
    ctx.restore();
    drawHelpButtons(ctx);
}
`;
    js = js.replace(drawHudAnchor, helpCommon + helpPage + drawHudAnchor);
}

// 4c8b. 标准页面体系（老泡儿 2026-12-24）：单机战绩数据层 + 设置页 + 统一页面栈点击分发。
//      真源：app.screen（home/playing/paused/result）与 app.homePanel（null/help/records/settings）。
//      真榜留未来联机版上云数据库，本机战绩只做本地存储收口。
{
    // ① 设置页 + 战绩页绘制（首页下层弹层，统一深空水晶卡风格）
    const panels = `
function drawPanelBase(ctx, title, icon) {
    const cx = VIEW_W / 2, cy = VIEW_H / 2;
    ctx.save();
    ctx.fillStyle = 'rgba(3,10,17,0.82)';
    ctx.fillRect(0, 0, VIEW_W, VIEW_H);
    ctx.shadowColor = 'rgba(49,226,200,0.35)'; ctx.shadowBlur = 24;
    const card = ctx.createLinearGradient(cx - 136, cy - 190, cx + 136, cy + 196);
    card.addColorStop(0, 'rgba(16,42,72,0.98)');
    card.addColorStop(0.5, 'rgba(9,25,48,0.98)');
    card.addColorStop(1, 'rgba(6,16,34,0.98)');
    ctx.fillStyle = card;
    roundedRect(ctx, cx - 136, cy - 190, 272, 386, 18); ctx.fill();
    clearShadow(ctx);
    ctx.strokeStyle = 'rgba(49,226,200,0.75)'; ctx.lineWidth = 2;
    roundedRect(ctx, cx - 135, cy - 189, 270, 384, 17); ctx.stroke();
    ctx.strokeStyle = 'rgba(49,226,200,0.22)'; ctx.lineWidth = 1;
    roundedRect(ctx, cx - 131, cy - 185, 262, 376, 15); ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.10)';
    roundedRect(ctx, cx - 114, cy - 182, 228, 2, 1); ctx.fill();
    ctx.restore();
    icon(ctx, cx, cy - 160, 8, UIK.gold);
    uiGlow(ctx, title, cx, cy - 134, 22, '#9dffe4', 'rgba(49,226,200,0.5)', 'center', '800');
}
function drawRecordsPanel(ctx, app) {
    const rec = app.records || loadRecords();
    const cx = VIEW_W / 2, cy = VIEW_H / 2;
    drawPanelBase(ctx, t('records'), uiTrophy);
    uiGlass(ctx, cx - 118, cy - 114, 236, 30, 12, 0.7);
    text(ctx, '★ ' + t('myBest') + '  ' + (app.hud.best || 0), cx, cy - 99, 16, '#ffe27a', 'center', '700');
    uiGlass(ctx, cx - 118, cy - 78, 236, 24, 10, 0.55);
    text(ctx, t('totalGames') + ' ' + rec.totalGames + '   ·   ' + t('clearCount') + ' ' + rec.clearCount, cx, cy - 66, 11, '#9fc3d1', 'center');
    const list = rec.list || [];
    if (!list.length) {
        text(ctx, t('recordsEmpty'), cx, cy + 30, 12, '#9fc3d1', 'center');
    } else {
        text(ctx, t('score') + ' / ' + t('level') + ' / ' + t('kills'), cx - 112, cy - 42, 9, '#6e9ab5', 'left');
        for (let i = 0; i < list.length; i++) {
            const r = list[i], ry = cy - 24 + i * 17;
            if (i % 2 === 0) {
                ctx.fillStyle = 'rgba(120,190,230,0.08)';
                roundedRect(ctx, cx - 118, ry - 8, 236, 16, 6); ctx.fill();
            }
            const row = t('recordRow', (i + 1), r.score, r.round, r.level, r.kills, formatRecordDate(r.ts));
            text(ctx, row, cx - 110, ry, 9, i === 0 ? '#ffe27a' : '#d6ebf7', 'left', i === 0 ? '700' : '600');
        }
    }
    const rc = PANEL_CLOSE;
    uiGlass(ctx, rc.x - rc.w / 2, rc.y - rc.h / 2, rc.w, rc.h, 12, 0.8);
    ctx.strokeStyle = 'rgba(255,255,255,0.55)'; ctx.lineWidth = 1;
    roundedRect(ctx, rc.x - rc.w / 2 + 0.5, rc.y - rc.h / 2 + 0.5, rc.w - 1, rc.h - 1, 12); ctx.stroke();
    text(ctx, t('recordsClose'), rc.x, rc.y, 14, '#fff', 'center', '800');
}
// 好友榜（开放数据域，老泡儿 2026-12-28）：主域只管开面板/定 sharedCanvas 尺寸/上屏，
// 拉好友数据、排序、头像、文案全在 openDataContext/index.js 里画；点关闭键回首页。
function drawFriendsPanel(ctx, app) {
    const cx = VIEW_W / 2, cy = VIEW_H / 2;
    drawPanelBase(ctx, t('friendsTitle'), uiTrophy);
    const px = cx - 118, py = cy - 114, pw = 236, ph = 260;
    let odc = null;
    try {
        if (typeof wx !== 'undefined' && typeof wx.getOpenDataContext === 'function') odc = wx.getOpenDataContext();
    } catch (e) { odc = null; }
    if (odc && odc.canvas) {
        // 每次打开面板只发一次 show（openHomePanel 重置 friendsPosted），主域定 2 倍稿尺寸
        if (!app.friendsPosted) {
            app.friendsPosted = true;
            try {
                if (odc.canvas.width !== pw * 2) odc.canvas.width = pw * 2;
                if (odc.canvas.height !== ph * 2) odc.canvas.height = ph * 2;
                if (typeof odc.postMessage === 'function') odc.postMessage({ type: 'show', lang: LANG });
            } catch (e) {}
        }
        try {
            ctx.save();
            roundedRect(ctx, px, py, pw, ph, 12);
            ctx.clip();
            ctx.drawImage(odc.canvas, px, py, pw, ph);
            ctx.restore();
        } catch (e) {}
    } else {
        // 非微信环境 / 旧基础库未开开放数据域：给一句提示，别空着
        text(ctx, t('friendsNeedWechat'), cx, cy, 12, '#9fc3d1', 'center');
    }
    const rc = PANEL_CLOSE;
    uiGlass(ctx, rc.x - rc.w / 2, rc.y - rc.h / 2, rc.w, rc.h, 12, 0.8);
    ctx.strokeStyle = 'rgba(255,255,255,0.55)'; ctx.lineWidth = 1;
    roundedRect(ctx, rc.x - rc.w / 2 + 0.5, rc.y - rc.h / 2 + 0.5, rc.w - 1, rc.h - 1, 12); ctx.stroke();
    text(ctx, t('panelClose'), rc.x, rc.y, 14, '#fff', 'center', '800');
}
function drawSettingsRow(ctx, x, y, label, value, on) {
    uiGlass(ctx, x, y, 236, 40, 12, 0.62);
    ctx.save(); ctx.strokeStyle = on ? 'rgba(49,226,200,0.65)' : 'rgba(120,160,190,0.35)'; ctx.lineWidth = 1;
    roundedRect(ctx, x + 0.5, y + 0.5, 235, 39, 12); ctx.stroke(); ctx.restore();
    text(ctx, label, x + 14, y + 20, 14, '#d6ebf7', 'left', '700');
    // 胶囊状态开关：右侧 44x22，青色=开、灰蓝=关
    const swX = x + 236 - 56, swY = y + 9;
    uiGlass(ctx, swX, swY, 44, 22, 11, on ? 0.95 : 0.55);
    ctx.save(); ctx.strokeStyle = on ? 'rgba(49,226,200,0.9)' : 'rgba(140,170,195,0.55)'; ctx.lineWidth = 1;
    roundedRect(ctx, swX + 0.5, swY + 0.5, 43, 21, 11); ctx.stroke(); ctx.restore();
    ctx.fillStyle = on ? '#9dffe4' : '#9fb6c4';
    ctx.beginPath(); ctx.arc(on ? swX + 33 : swX + 11, swY + 11, 8, 0, Math.PI * 2); ctx.fill();
    // 值文字放开关胶囊左侧，不压胶囊
    if (value) text(ctx, value, swX - 10, y + 20, 11, '#9fc3d1', 'right');
}
/** 控制键几何（老泡儿 2026-12-28 横竖屏）：默认在 312×600 画面底栏内；
 *  窗口够宽（手机横屏 / PC 把窗口拉宽）且两侧留白各 ≥104 逻辑像素时，摇杆与开火键搬到画面外侧留白
 *  （拇指自然落点），左手模式左右对调。返回逻辑坐标，触摸逆变换后直接可用。 */
function ctrlLayout() {
    const lh = typeof LEFT_HAND !== 'undefined' && LEFT_HAND;
    const barY = HUD_TOP + MAP_ROWS * CELL;
    const fallback = {
        wide: false,
        stick: { x: lh ? VIEW_W - JOYSTICK.x : JOYSTICK.x, y: JOYSTICK.y },
        fire: { x: lh ? 56 : VIEW_W - 56, y: barY + 64 },
    };
    const L = globalThis.__wxLayout;
    if (!L || !(L.physW > L.physH * 1.02) || !(L.scale > 0)) return fallback;
    const leftW = L.ox / L.scale;
    const rightW = (L.physW - L.ox - VIEW_W * L.scale) / L.scale;
    if (leftW < 104 || rightW < 104) return fallback;
    const y = VIEW_H - 88;
    const stickLeft = { x: -leftW / 2, y };
    const stickRight = { x: VIEW_W + rightW / 2, y };
    return {
        wide: true,
        stick: lh ? stickRight : stickLeft,
        fire: lh ? stickLeft : stickRight,
    };
}
/** 地图大小是否锁定（老泡儿 2026-12-27 定，2026-12-28 复核补漏）：
 *  只要这一局还没结束，一律锁死——正在玩、暂停、清场倒计时、**过关结算页**、暂停后回首页都算；
 *  只有「首页还没有进行中的局」或「已经阵亡（这局到此为止）」才可选。
 *  过关（victory）也必须锁：从结算页回首页改档，下一关会拿新档生成，等于中途换地图，属必杜绝的乱子。
 *  阵亡后回首页改档 = 作废死局开新局（见 handleTap 设置页/开始按钮），不会再回到那盘死局。 */
function mapSizeLocked(app) {
    if (!app) return false;
    if (app.screen === 'playing') return true;
    const ph = app.game && app.game.phase;
    return !!(app.runActive && ph !== 'dead');
}
function drawSettingsMapRow(ctx, x, y, app) {
    const inGame = mapSizeLocked(app);
    uiGlass(ctx, x, y, 236, 44, 12, 0.62);
    ctx.save(); ctx.strokeStyle = 'rgba(49,226,200,0.45)'; ctx.lineWidth = 1;
    roundedRect(ctx, x + 0.5, y + 0.5, 235, 43, 12); ctx.stroke(); ctx.restore();
    text(ctx, t('mapSizeLabel'), x + 14, y + 22, 14, '#d6ebf7', 'left', '700');
    const names = [t('mapSizeSmall'), t('mapSizeMedium'), t('mapSizeLarge')];
    const centers = [SET_MAP_SMALL, SET_MAP_MEDIUM, SET_MAP_LARGE];
    for (let i = 0; i < 3; i++) {
        const b = centers[i], active = MAP_SIZE === MAP_PRESET_ORDER[i];
        const disabled = inGame;
        uiGlass(ctx, b.x - b.w / 2, b.y - b.h / 2, b.w, b.h, 10, disabled ? 0.3 : (active ? 0.95 : 0.5));
        ctx.save(); ctx.strokeStyle = disabled ? 'rgba(80,100,120,0.3)' : (active ? 'rgba(49,226,200,0.95)' : 'rgba(120,160,190,0.35)'); ctx.lineWidth = active ? 1.5 : 1;
        roundedRect(ctx, b.x - b.w / 2 + 0.5, b.y - b.h / 2 + 0.5, b.w - 1, b.h - 1, 10); ctx.stroke(); ctx.restore();
        text(ctx, names[i], b.x, b.y, 13, disabled ? '#5a6a7a' : (active ? '#9dffe4' : '#9fc3d1'), 'center', active ? '800' : '600');
    }
}
function drawSettingsPanel(ctx, app) {
    const cx = VIEW_W / 2, cy = VIEW_H / 2;
    drawPanelBase(ctx, t('settings'), uiFlag);
    // 5 行 × 40 高、42 间距（老泡儿 2026-12-28 加「屏幕方向」后压紧排版），地图档位与关闭键位置不动
    const x = cx - 118, y0 = cy - 114;
    drawSettingsRow(ctx, x, y0, t('musicLabel'), MUSIC_ON ? t('on') : t('off'), MUSIC_ON);
    drawSettingsRow(ctx, x, y0 + 42, t('sfxLabel'), SFX_ON ? t('on') : t('off'), SFX_ON);
    // 老泡儿 2026-12-27：语言开关跟 LANG 联动——中文=开（右/青），English=关（左/灰），切了有图上反馈
    drawSettingsRow(ctx, x, y0 + 84, t('languageLabel'), LANG === 'zh' ? '中文' : 'English', LANG === 'zh');
    drawSettingsRow(ctx, x, y0 + 126, t(LEFT_HAND ? 'leftHandLabel' : 'rightHandLabel'), LEFT_HAND ? t('on') : t('off'), LEFT_HAND);
    // 屏幕方向：竖屏=关、横屏=开（wx.setDeviceOrientation，基础库 2.26.0+；旧版本点了给提示）
    drawSettingsRow(ctx, x, y0 + 168, t('orientLabel'), ORIENT === 'landscape' ? t('orientLandscape') : t('orientPortrait'), ORIENT === 'landscape');
    // 地图大小：仅单机显示（联网模式地图由服务端下发，不让客户端改）
    if (!(typeof NET_ENABLED !== 'undefined' && NET_ENABLED) || app.netMode !== 'net') {
        drawSettingsMapRow(ctx, x, y0 + 214, app);
    }
    const rc = PANEL_CLOSE;
    uiGlass(ctx, rc.x - rc.w / 2, rc.y - rc.h / 2, rc.w, rc.h, 12, 0.8);
    ctx.strokeStyle = 'rgba(255,255,255,0.55)'; ctx.lineWidth = 1;
    roundedRect(ctx, rc.x - rc.w / 2 + 0.5, rc.y - rc.h / 2 + 0.5, rc.w - 1, rc.h - 1, 12); ctx.stroke();
    text(ctx, t('panelClose'), rc.x, rc.y, 14, '#fff', 'center', '800');
}
`;
    const beforeHelp = 'function drawHud(ctx, app) {';
    if (!js.includes(beforeHelp)) die('页面体系：drawHud 锚点未找到');
    js = js.replace(beforeHelp, panels.trim() + '\r\n' + beforeHelp);

    // ② 统一热区常量（首页 / 设置页 / 结算页 / 暂停卡 / 局内顶栏）
    const hcAnchor = 'const MUSIC_BUTTON = { x: 163, y: 46, w: 26, h: 26 }; // 首页设置项，局内不绘制';
    if (!js.includes(hcAnchor)) die('页面体系：MUSIC_BUTTON 锚点未找到');
    js = js.replace(hcAnchor, hcAnchor + '\r\n' +
        '    const HELP_CLOSE = { x: 98, y: 441, w: 108, h: 30 };\r\n' +
        '    const PANEL_CLOSE = { x: 156, y: 470, w: 116, h: 30 };\r\n' +
        '    const SET_MUSIC = { x: 156, y: 206, w: 236, h: 40 };\r\n' +
        '    const SET_SFX = { x: 156, y: 248, w: 236, h: 40 };\r\n' +
        '    const SET_LANG = { x: 156, y: 290, w: 236, h: 40 };\r\n' +
        '    const SET_LEFT = { x: 156, y: 332, w: 236, h: 40 };\r\n' +
        '    const SET_ORIENT = { x: 156, y: 374, w: 236, h: 40 };\r\n' +
        '    const SET_MAP_SMALL = { x: 152, y: 422, w: 40, h: 28 };\r\n' +
        '    const SET_MAP_MEDIUM = { x: 196, y: 422, w: 40, h: 28 };\r\n' +
        '    const SET_MAP_LARGE = { x: 240, y: 422, w: 40, h: 28 };\r\n' +
        '    const OVERLAY_MAIN = { x: 108, y: 316, w: 104, h: 40 };\r\n' +
        '    const OVERLAY_HOME = { x: 156, y: 413, w: 200, h: 34 };\r\n' +
        '    const OVERLAY_AD = { x: 156, y: 414, w: 200, h: 36 };\r\n' +
        '    const OVERLAY_SHARE = { x: 212, y: 316, w: 88, h: 40 };\r\n' +
        '    const OVERLAY_REPLAY = { x: 156, y: 367, w: 200, h: 34 };\r\n' +
        // 2027-01-01 流量主广告版：激励视频行 + 有激励行时下移后的分享回放 / 返回首页热区（与 drawOverlay 逐像素对齐）
        '    const OVERLAY_REWARD = { x: 156, y: 359, w: 200, h: 34 };\r\n' +
        '    const OVERLAY_REPLAY_AD = { x: 156, y: 398, w: 200, h: 34 };\r\n' +
        '    const OVERLAY_HOME_AD = { x: 156, y: 437, w: 200, h: 34 };\r\n' +
        '    const PAUSE_RESUME = { x: 156, y: 263, w: 184, h: 34 };\r\n' +
        '    const PAUSE_HOME = { x: 156, y: 307, w: 184, h: 30 };\r\n' +
        '    const RESTART_GAME = { x: 156, y: 349, w: 184, h: 30 };\r\n' +
        '    const nearRect = (b, x, y, pad) => Math.abs(x - b.x) <= b.w / 2 + (pad || 4) && Math.abs(y - b.y) <= b.h / 2 + (pad || 4);\r\n' +
        '    const HELP_NEXT = { x: 214, y: 441, w: 108, h: 30 };\r\n' +
        '    const HELP_COUNT = 6;\r\n');

    // ③ app 状态：只保留渲染/数据所需字段，迁移全部由 app.setScreen / app.openHomePanel 负责
    const helpStateFull = '    app.helpOpen = false; app.helpPage = 0; app.helpAnim = 0;';
    const helpStateAnchor = js.includes(helpStateFull) ? helpStateFull : helpStateFull.slice(4);
    if (!js.includes(helpStateAnchor)) die('页面体系：helpOpen 状态锚点未找到');
    js = js.replace(helpStateAnchor,
        '    app.helpOpen = false; app.helpPage = 0; app.helpAnim = 0;\r\n' +
        '    app.recordsOpen = false; app.settingsOpen = false; app.records = loadRecords();\r\n' +
        // 死局作废回「没开局」状态（老泡儿 2026-12-28 复核）：阵亡后点开始/换地图档位都走这里
        '    const resetRunToIdle = () => {\r\n' +
        '        paused = true; app.paused = true;\r\n' +
        '        started = false; app.started = false;\r\n' +
        '        app.runActive = false;\r\n' +
        '        bgm.stop();\r\n' +
        '        app.level = 1; app.round = 1;\r\n' +
        '        applyLevel(1);\r\n' +
        '        resetRunCounters();\r\n' +
        '        nextTemplateCache = null;\r\n' +
        '        currentTemplate = generateMaze(Date.now() & 0x7fffffff);\r\n' +
        '        currentTemplate.level = 1; currentTemplate.round = 1;\r\n' +
        '        app.game = makeGame();\r\n' +
        '        hud.score = 0; hud.kills = 0; hud.time = 0;\r\n' +
        '        hud.length = TUNING.initialLength; hud.speed = speedForLength(TUNING.initialLength);\r\n' +
        '        hud.mapName = currentTemplate.name;\r\n' +
        '        hud.banner = t(\'startTip\'); hud.bannerTimer = 4;\r\n' +
        '        control.joyId = -1; control.joyX = 0; control.joyY = 0;\r\n' +
        '        control.fire = false; control.restart = false;\r\n' +
        '        app.navGuide = null;\r\n' +
        '        shake = 0; app.shake = 0;\r\n' +
        '        app.cam = null;\r\n' +
        '        generating = false; app.generating = false;\r\n' +
        '        resultSaved = false;\r\n' +
        '    };\r\n' +
        '    app.restartGame = () => {\r\n' +
        '        // 与重新打开小程序同效：清本机最高分与本机战绩，关卡/分数/命/头命/爆头/奖励全初始化，停 BGM 回到首页\r\n' +
        '        saveString(\'maze-hunter-best\', \'0\');\r\n' +
        '        saveString(RECORDS_KEY, \'\');\r\n' +
        '        best = 0;\r\n' +
        '        hud.best = 0;\r\n' +
        '        app.records = loadRecords();\r\n' +
        '        openHomePanel(null);\r\n' +
        '        app.screen = \'home\';\r\n' +
        '        resetRunToIdle();\r\n' +
        '    };');

    // ④ 统一点击分发（一处入口，按 弹层 → 首页 → 顶栏 → 结算 → 暂停 → 操作 单层判定）
    const tapStartMarker = js.includes('    const handleTapRaw = (x, y) => {') ? '    const handleTapRaw = (x, y) => {' : '    const handleTap = (x, y) => {';
    const tapStart = js.indexOf(tapStartMarker);
    if (tapStart < 0) die('页面体系：handleTap 锚点未找到');
    const tapEnd = js.indexOf('    // touchstart 当下就分发按钮/结算页点击', tapStart);
    if (tapEnd < 0) die('页面体系：handleTap 结束锚点未找到');
    const handleTapNew = `    const handleTapRaw = (x, y) => {
        // ① 首页弹层：帮助 / 本机战绩 / 设置，同一时刻只可能开一个
        if (app.homePanel === 'help') {
            // 只认按钮：关闭 / 下一页，点屏幕别处不翻页、不关面板
            if (nearHelpClose(x, y)) { closeHomePanel(); return true; }
            if (nearHelpNext(x, y)) {
                app.helpPage = (app.helpPage + 1) % HELP_COUNT; app.helpAnim = 0;
                app.helpDemo = null; app.tapHelpDemo = null;
            }
            return true;
        }
        if (app.homePanel === 'friends') {
            // 好友榜：只认关闭键，点榜单别处吞掉不关、不穿透到设置项
            if (nearRect(PANEL_CLOSE, x, y)) { closeHomePanel(); return true; }
            return true;
        }
        if (app.homePanel === 'records' || app.homePanel === 'settings') {
            // 只认关闭按钮（战绩面板与设置面板），点屏幕别处吞掉不关
            if (nearRect(PANEL_CLOSE, x, y)) { closeHomePanel(); return true; }
            if (nearRect(SET_MUSIC, x, y)) {
                MUSIC_ON = !MUSIC_ON;
                saveString('maze-hunter-music', MUSIC_ON ? 'on' : 'off');
                if (MUSIC_ON) bgm.unlock(); else bgm.stop();
                return true;
            }
            if (nearRect(SET_SFX, x, y)) {
                SFX_ON = !SFX_ON;
                saveString('maze-hunter-sfx', SFX_ON ? 'on' : 'off');
                if (SFX_ON) sfx.unlock();
                return true;
            }
            if (nearRect(SET_LANG, x, y)) { app.setLang(LANG === 'zh' ? 'en' : 'zh'); return true; }
            if (nearRect(SET_LEFT, x, y)) {
                LEFT_HAND = !LEFT_HAND;
                saveString('maze-hunter-left-hand', LEFT_HAND ? 'on' : 'off');
                if (typeof refreshTip === 'function') refreshTip();
                return true;
            }
            if (nearRect(SET_ORIENT, x, y)) {
                // 横竖屏切换（老泡儿 2026-12-28）：调 wx.setDeviceOrientation，成功后窗口尺寸变了由
                // createWechatSurface 的 onWindowResize/onDeviceOrientationChange 重排；选择持久化。
                const next = ORIENT === 'landscape' ? 'portrait' : 'landscape';
                if (typeof wx === 'undefined' || typeof wx.setDeviceOrientation !== 'function') {
                    app.setBanner(t('orientUnsupported'));
                    return true;
                }
                applyOrientation(next);
                app.setBanner(next === 'landscape' ? t('orientLandscape') : t('orientPortrait'));
                return true;
            }
            if (!(typeof NET_ENABLED !== 'undefined' && NET_ENABLED) || app.netMode !== 'net') {
                // 游戏中禁用地图大小切换（只在开新局时生效）：进行中/过关结算/暂停回首页一律锁死，点了不切换
                if (mapSizeLocked(app)) {
                    const mapBtns = [[SET_MAP_SMALL, 'small'], [SET_MAP_MEDIUM, 'medium'], [SET_MAP_LARGE, 'large']];
                    for (const [b, size] of mapBtns) {
                        if (nearRect(b, x, y, 2)) {
                            return true; // 吃掉点击，不做任何事
                        }
                    }
                } else {
                    const mapBtns = [[SET_MAP_SMALL, 'small'], [SET_MAP_MEDIUM, 'medium'], [SET_MAP_LARGE, 'large']];
                    for (const [b, size] of mapBtns) {
                        if (nearRect(b, x, y, 2)) {
                            // 换档后一律作废重来（分享复活一并失效），下次开始按新档开新局。
                            // 顺序要紧（老泡儿 2026-12-28 实测：大地图玩完换小图进场还是一堆 NPC）——
                            // 必须先切档再作废：反过来的话 resetRunToIdle 里的 makeGame 按旧档位（大地图 10 条）建局，
                            // 小图开局又不走 startLevelAsync 重建，玩家进场看到的还是大图那批 NPC。
                            // 不只阵亡死局（老泡儿 2026-12-28 复核）：重玩游戏（app.restartGame→resetRunToIdle）后是首页空闲态
                            //（runActive=false），app.game 同样是按旧档位预设 makeGame 的（中图 8 条），换小图不重建就会沿用 8 条。
                            mapSizeCycle(size);
                            resetRunToIdle();
                            return true;
                        }
                    }
                }
            }
            return true;
        }
        // ② 首页：开始 / 最高分(战绩) / 帮助(问号) / 设置(齿轮)
        if (app.screen === 'home') {
            // 首页模式切换：netEnabled 才出现，点击在单机/联网之间切换，不开跑
            if (typeof NET_ENABLED !== 'undefined' && NET_ENABLED && x >= 100 && x <= 212 && y >= 385 && y <= 400) {
                app.netMode = app.netMode === 'net' ? 'single' : 'net';
                // 切回单机就断开 WS（自动重连一并停），别在首页挂条没人管的连接
                if (app.netMode === 'single' && typeof devNet !== 'undefined' && devNet) devNet.close();
                return true;
            }
            if (nearHome(HOME_START, x, y)) {
                // 隐私授权必须在用户手势内触发（老泡儿 2026-12-28）：同意/拒绝都不拦着进游戏
                if (typeof globalThis.__mazePrivacyOnGesture === 'function') globalThis.__mazePrivacyOnGesture();
                // 选联机后才建 WS 并走服务端权威；单机则纯本地推进
                if (app.netMode === 'net' && typeof devNet !== 'undefined' && devNet) devNet.connect();
                // 阵亡后回首页再点开始 = 开新局：死局作废（不再保留分享复活），从 1-1 重来（老泡儿 2026-12-28 复核）
                if (app.runActive && app.game && app.game.phase === 'dead') resetRunToIdle();
                const wasRunActive = app.runActive; // 暂停后回首页再点「继续游戏」不清局
                app.setScreen('playing'); bgm.play(app.level);
                // 单机中/大地图：boot 只生成小图秒开首页，这里再走异步生成所选档位地图（先画“地图生成中…”）
                if (!wasRunActive && app.netMode !== 'net' && typeof MAP_SIZE !== 'undefined' && MAP_SIZE !== 'small') startLevelAsync(app.level);
                return true;
            }
            if (nearHome(HOME_BEST, x, y)) { openHomePanel('records'); return true; }
            if (nearHome(HOME_HELP, x, y)) { openHomePanel('help'); return true; }
            if (nearHome(HOME_SETTINGS, x, y)) { if (app.screen === 'playing') return true; openHomePanel('settings'); return true; }
            if (nearHome(HOME_FRIENDS, x, y)) { openHomePanel('friends'); return true; }
            if (nearHome(HOME_SUBSCRIBE, x, y)) {
                // 订阅消息必须在「用户点击的 touchend」同步栈里申请（小游戏端硬规矩，老泡儿 2026-12-29 真机踩坑）：
                // 这里 touchstart 只记一笔，真正的 requestSubscribeMessage 在 boot 的 onTouchEnd 里同步调
                try { if (typeof globalThis.__mazeSubscribeArm === 'function') globalThis.__mazeSubscribeArm(); } catch (e) {}
                return true;
            }
            if (nearHome(HOME_PRIVACY, x, y)) { if (typeof globalThis.__mazePrivacyLinkTap === 'function') globalThis.__mazePrivacyLinkTap(); return true; }
            // 首页点头像（龙头徽章）：弹一颗淡淡的粉心上漂渐隐 + 软萌音效（老泡儿 2026-12-27）
            if (Math.hypot(x - HOME_AVATAR.x, y - HOME_AVATAR.y) <= HOME_AVATAR.r) {
                if (!app.homeHearts) app.homeHearts = [];
                if (app.homeHearts.length > 16) app.homeHearts.shift(); // 连点封顶，别无限堆
                app.homeHearts.push({
                    x, y,
                    born: Date.now(),
                    dur: 1150 + Math.random() * 250,
                    size: 15 + Math.random() * 3,          // 半宽 15~18 → 心宽约 32~38px，不能太小
                    sway: (Math.random() - 0.5) * 2,
                    rot: (Math.random() - 0.5) * 0.5,
                });
                sfx.play('heart');
                return true;
            }
            return true;
        }
        // ③ 局内顶栏：暂停·继续（返回首页只在暂停卡/结算页，局内误触风险大）
        if (nearPauseButton(x, y)) {
            if (app.game.phase === 'victory_delay' || app.game.phase === 'victory' || app.game.phase === 'dead') return true;
            app.setScreen(paused ? 'playing' : 'paused');
            return true;
        }
        // ④ 结算页：只认按钮（主按钮「下一关/再来一局」、返回首页、分享我的成就、分享回放、激励视频行），点屏幕其他位置一律吞掉
        //    2027-01-01 流量主广告版：激励行（看广告续命 / 看广告下一关连发 5 发，2027-01-02 改）与 drawOverlay 同口径由 overlayRewardRow(app) 决定有没有；
        //    有这行时分享回放/返回首页下移，命中改用 OVERLAY_REPLAY_AD / OVERLAY_HOME_AD。
        //    插屏：只在点「主按钮 / 返回首页」时弹（__mazeInterstitial 自带冷却），关掉后再执行原动作。
        if (app.game.phase === 'victory' || app.game.phase === 'dead') {
            // 横屏结算卡按 overlayFit() 缩放居中（drawOverlay 同口径），命中点先逆变换回未缩放坐标
            const _of = overlayFit();
            const _ox = _of ? _of.cx + (x - _of.cx) / _of.k : x;
            const _oy = _of ? _of.cardCy + (y - _of.screenCy) / _of.k : y;
            const ovx = _ox - hdx;
            const ovy = _oy - ((HUD_TOP + MAP_ROWS * CELL / 2) - 268);
            const _rw = (typeof overlayRewardRow === 'function') ? overlayRewardRow(app) : '';
            const _homeHit = _rw ? OVERLAY_HOME_AD : OVERLAY_HOME;
            const _replayHit = _rw ? OVERLAY_REPLAY_AD : OVERLAY_REPLAY;
            const afterInterstitial = (fn) => {
                const it = globalThis.__mazeInterstitial;
                if (it && typeof it.maybeShow === 'function') it.maybeShow(fn); else fn();
            };
            if (nearRect(OVERLAY_MAIN, ovx, ovy)) {
                afterInterstitial(() => { if (app.game.phase === 'victory') app.nextLevel(); else restart(); });
                return true;
            }
            if (nearRect(_homeHit, ovx, ovy)) { afterInterstitial(() => app.setScreen('home')); return true; }
            // 激励视频行：阵亡看广告续命 / 过关看广告 → 下一关连发 5 发（玩家主动点才拉起，完整看完才发奖）
            if (_rw && nearRect(OVERLAY_REWARD, ovx, ovy)) {
                if (_rw === 'revive') app.provideRevive(() => {});
                else if (_rw === 'burst') app.provideAdBurst(() => {});
                return true;
            }
            // 分享我的成就（合规方案一）：点这个按钮拉起微信分享面板，不承诺任何奖励
            if (nearRect(OVERLAY_SHARE, ovx, ovy)) {
                try { beginSharePause(); } catch (e) {}
                if (typeof wx.shareAppMessage === 'function') {
                    wx.shareAppMessage({
                        title: '蛟龙大战 · 我挑战了第 ' + app.level + ' 关，来一起盘它！',
                        imageUrl: 'assets/share-friend-600x480.jpg', // 5:4 转发卡面（自带品牌+得分，无复活表述）
                        query: 'from=share&invite=1'
                    });
                }
                return true;
            }
            // 分享回放：touchstart 只 arm，真正调用在 surface.onTouchEnd 同步 flush（wx 只认 touchend 同步栈）
            if (app.replayShareReady && nearRect(_replayHit, ovx, ovy)) {
                try { if (typeof globalThis.__mazeReplayShareArm === 'function') globalThis.__mazeReplayShareArm(); } catch (e) {}
                return true;
            }
            return true;
        }
        // victory_delay 阶段不拦截：与战斗中一样支持点格引导与开火，玩家可自由吃果子。
        // ⑤ 暂停卡：继续 / 返回首页 / 重玩游戏
        if (app.screen === 'paused') {
            if (nearRect(PAUSE_RESUME, x, y)) { app.setScreen('playing'); return true; }
            if (nearRect(PAUSE_HOME, x, y)) { app.setScreen('home'); return true; }
            if (nearRect(RESTART_GAME, x, y)) { app.restartGame(); return true; }
            return true;
        }
        // ⑥ 战斗中：开火 / 点击引导（左手玩家：开火炮台搬到左下角；宽窗口开火键在画面外侧留白）
        const _fc = ctrlLayout();
        const fireHit = _fc.wide
            ? Math.hypot(x - _fc.fire.x, y - _fc.fire.y) <= 40
            : (y > VIEW_H - 128 && (LEFT_HAND ? x < 100 : x > VIEW_W - 100));
        if (fireHit) {
            app.game.shoot(); control.fire = true;
            if (devNet) devNet.sendIntent({ shoot: true });
            setTimeout(() => { control.fire = false; }, 100);
            return true;
        }
        if (y >= HUD_TOP && y < HUD_TOP + MAP_ROWS * CELL && x >= 0 && x < MAP_COLS * CELL) {
            // 大地图摄像机平移：屏幕点 → 世界格（单机 cam=(0,0) 时与原算式一致）
            const cam = cameraOf(app.game);
            const gx = Math.floor((x + cam.x) / CELL), gy = Math.floor((y - HUD_TOP + cam.y) / CELL);
            const path = navFindPath(app.game.maze, app.game.player.cells[0], { x: gx, y: gy });
            if (path) {
                app.navGuide = { path, stepsLeft: path.length - 1 };
                app.game.setDirection({ x: path[1].x - path[0].x, y: path[1].y - path[0].y });
                if (devNet) devNet.sendIntent({ turn: { x: path[1].x - path[0].x, y: path[1].y - path[0].y } });
            }
            return true;
        }
        return false;
    };
    // 摇杆遮罩（老泡儿 2027-01-01 真机）：摇杆本体 r 外再放 34px 都算「摇杆的地盘」。
    // 手指推摇杆时行程有限会滑进地图区，旧逻辑把它当成「点地图到目标」→ 一设 navGuide 就自动寻路，操控当场断。
    const STICK_MASK_PAD = 34;
    const inStickMask = (x, y) => {
        const S = ctrlLayout().stick;
        return Math.hypot(x - S.x, y - S.y) <= JOYSTICK.r + STICK_MASK_PAD;
    };
    // UI 按钮/界面音（试听台 ui/01_soft_tap，老泡儿 2026-12-28 选定）：点到按钮/弹层/暂停/结算返回 true 时播软啵嗒；
    // 首页首次点开始（wasStarted=false）、开火键、点格引导（局内战场区域）不叠 UI 音。
    const handleTap = (x, y, id) => {
        // 推摇杆那根手指拖到哪都不算点屏幕（不然一滑进地图就变成「点地图到目标」，操控直接断）
        if (typeof id === 'number' && id === control.joyId) return true;
        // 正在推摇杆时，遮罩圈里的点也吞掉（多指时另一根手指按在圈边）
        if (control.joyId >= 0 && inStickMask(x, y)) return true;
        const wasStarted = started;
        const _fc = ctrlLayout();
        const isCtrlTap = _fc.wide
            ? Math.hypot(x - _fc.fire.x, y - _fc.fire.y) <= 40
            : (y > VIEW_H - 128 && (LEFT_HAND ? x < 100 : x > VIEW_W - 100));
        const inField = !nearPauseButton(x, y) && app.screen === 'playing' && y >= HUD_TOP && y < HUD_TOP + MAP_ROWS * CELL && x >= 0 && x < VIEW_W;
        const hit = handleTapRaw(x, y);
        if (hit && !isCtrlTap && !inField && wasStarted) sfx.play('ui');
        return hit;
    };
`;
    js = js.slice(0, tapStart) + handleTapNew + js.slice(tapEnd);

    // ⑤ 结算落定：与 maze-hunter-best 同处一次性写一条战绩
    const bestAnchor = "            if (finalScore > best) {\r\n                best = finalScore;\r\n                saveString('maze-hunter-best', String(best));\r\n            }\r\n            hud.best = best;";
    if (!js.includes(bestAnchor)) die('页面体系：结算最高分锚点未找到');
    const bestNew = "            if (finalScore > best) {\r\n                best = finalScore;\r\n                saveString('maze-hunter-best', String(best));\r\n            }\r\n" +
        "            if (!resultSaved) {\r\n" +
        "                resultSaved = true;\r\n" +
        "                const now = Date.now();\r\n" +
        "                app.records = appendRecord({\r\n" +
        "                    score: finalScore, level: app.level, round: app.round, kills: app.game.kills,\r\n" +
        "                    win: app.game.phase === 'victory', date: formatRecordDate(now), ts: now,\r\n" +
        "                });\r\n" +
        "            }\r\n" +
        "            hud.best = best;";
    js = js.replace(bestAnchor, bestNew);
    // 去掉块首提前置位：否则守卫恒真，结算页停留会每帧重复落盘战绩
    const earlySave = "            resultSaved = true;\r\n            const finalScore";
    if (!js.includes(earlySave)) die('页面体系：resultSaved 提前置位锚点未找到');
    js = js.replace(earlySave, "            const finalScore");

    // ⑥ 探针：供冒烟测试动态验证数据层与页面
    js = js.replace('globalThis.__mazeTest.BGM_SCORES = BGM_SCORES;',
        'globalThis.__mazeTest.BGM_SCORES = BGM_SCORES;\r\n' +
        'globalThis.__mazeTest.loadRecords = loadRecords;\r\n' +
        'globalThis.__mazeTest.saveRecords = saveRecords;\r\n' +
        'globalThis.__mazeTest.appendRecord = appendRecord;\r\n' +
        'globalThis.__mazeTest.drawRecordsPanel = drawRecordsPanel;\r\n' +
        'globalThis.__mazeTest.drawSettingsPanel = drawSettingsPanel;\r\n' +
        'globalThis.__mazeTest.RECORDS_KEY = RECORDS_KEY;\r\n' +
        'globalThis.__mazeTest.RECORDS_MAX = RECORDS_MAX;\r\n' +
        'globalThis.__mazeTest.drawTouchControls = drawTouchControls;\r\n' +
        'globalThis.__mazeTest.drawHud = drawHud;\r\n' +
        'globalThis.__mazeTest.getHomeDragonImage = getHomeDragonImage;\r\n' +
        'globalThis.__mazeTest.drawHome = drawHome;\r\n' +
        'globalThis.__mazeTest.HOME_START = HOME_START;\r\n' +
        'globalThis.__mazeTest.HOME_BEST = HOME_BEST;\r\n' +
        'globalThis.__mazeTest.HOME_HELP = HOME_HELP;\r\n' +
        'globalThis.__mazeTest.HOME_SETTINGS = HOME_SETTINGS;\r\n' +
        'globalThis.__mazeTest.PAUSE_BUTTON = PAUSE_BUTTON;\r\n' +
        'globalThis.__mazeTest.SET_MUSIC = SET_MUSIC;\r\n' +
        'globalThis.__mazeTest.SET_SFX = SET_SFX;\r\n' +
        'globalThis.__mazeTest.SET_LANG = SET_LANG;\r\n' +
        'globalThis.__mazeTest.SET_LEFT = SET_LEFT;\r\n' +
        'globalThis.__mazeTest.SET_ORIENT = SET_ORIENT;\r\n' +
        'globalThis.__mazeTest.SET_MAP_SMALL = SET_MAP_SMALL;\r\n' +
        'globalThis.__mazeTest.SET_MAP_MEDIUM = SET_MAP_MEDIUM;\r\n' +
        'globalThis.__mazeTest.SET_MAP_LARGE = SET_MAP_LARGE;\r\n' +
        'globalThis.__mazeTest.getMapSize = () => MAP_SIZE;\r\n' +
        'globalThis.__mazeTest.mapSizeCycle = mapSizeCycle;\r\n' +
        'globalThis.__mazeTest.getLeftHand = () => LEFT_HAND;\r\n' +
        'globalThis.__mazeTest.getOrient = () => ORIENT;\r\n' +
        'globalThis.__mazeTest.applyOrientation = applyOrientation;\r\n' +
        'globalThis.__mazeTest.ctrlLayout = ctrlLayout;\r\n' +
        'globalThis.__mazeTest.PANEL_CLOSE = PANEL_CLOSE;\r\n' +
        'globalThis.__mazeTest.getSfxOn = () => SFX_ON;\r\n' +
        'globalThis.__mazeTest.getMusicOn = () => MUSIC_ON;\r\n');
}

// 4c9. 局部 7 格点击自动引导（老泡儿 2026-12-23 定稿：全图 BFS 算最短路、只采用头起 ≤7 格路径；
//      引导期间不影响开火，摇杆/滑动/重开一碰即取消手动优先）。
{
    // ① 绘制引导光圈 + BFS 寻路：插在 drawTouchControls 定义前
    const navAnchor = 'function drawTouchControls(ctx, app) {';
    if (!js.includes(navAnchor)) die('点击导航：drawTouchControls 锚点未找到');
    const navFns = `// ===== 局部点击引导：可点范围光晕 + 目标格光圈 + BFS 最短路 =====
const NAV_MAX_STEPS = ${ENV_OVERRIDES.navMaxSteps || 7};
/** 点击落在墙体内时，找点击格周围最近的通道格当目标（老泡儿 2026-12-29 报：点到墙体没反应）。 */
function navNearestOpen(maze, goal, maxR) {
    if (!maze) return null;
    const cand = [];
    for (let dx = -maxR; dx <= maxR; dx++) {
        for (let dy = -maxR; dy <= maxR; dy++) {
            if (dx === 0 && dy === 0) continue;
            const x = goal.x + dx, y = goal.y + dy;
            if (!maze.isWall(x, y)) cand.push({ x, y, d: Math.abs(dx) + Math.abs(dy) });
        }
    }
    if (!cand.length) return null;
    cand.sort((a, b) => a.d - b.d);
    return cand[0];
}
/** 从玩家头格出发 BFS 最短路，返回路径数组；超过 NAV_MAX_STEPS 或不可达返回 null。 */
function navFindPath(maze, from, goal) {
    if (!maze) return null;
    // 点击偏到墙体上（老泡儿 2026-12-29：速度太快屏幕移动时点击总偏到墙上，残影没反应被 NPC 追死）
    //   → 先算最近通道格当目标，再 BFS；半径 3 格内搜不到（很厚的墙）才放弃。
    if (maze.isWall(goal.x, goal.y)) {
        goal = navNearestOpen(maze, goal, 3);
        if (!goal) return null;
    }
    if (goal.x === from.x && goal.y === from.y) return null;
    const key = (x, y) => x + ',' + y;
    const q = [[from.x, from.y, 0]];
    const prev = new Map();
    prev.set(key(from.x, from.y), null);
    let head = 0;
    while (head < q.length) {
        const [x, y, d] = q[head++];
        if (x === goal.x && y === goal.y) {
            if (d > NAV_MAX_STEPS) return null;
            const path = [];
            let cur = key(x, y);
            while (cur) {
                const [cx, cy] = cur.split(',').map(Number);
                path.push({ x: cx, y: cy });
                cur = prev.get(cur);
            }
            path.reverse();
            return path;
        }
        if (d >= NAV_MAX_STEPS) continue;
        for (const dir of DIRECTIONS) {
            const nx = x + dir.x, ny = y + dir.y, k = key(nx, ny);
            if (!maze.isWall(nx, ny) && !prev.has(k)) {
                prev.set(k, key(x, y));
                q.push([nx, ny, d + 1]);
            }
        }
    }
    return null;
}
/** 绘制可点范围光晕、目标格光圈，以及「点击原点 → 龙头」的实走路径轨迹线。 */
function drawNavGuide(ctx, app) {
    const nav = app.navGuide;
    if (!nav || nav.stepsLeft <= 0 || !app.started || app.paused) return;
    const g = app.game;
    const head = g.player.cells[0];
    const cx = (head.x + 0.5) * CELL;
    const cy = HUD_TOP + (head.y + 0.5) * CELL;
    const pulse = 0.5 + 0.5 * Math.sin(Date.now() / 260);
    ctx.save();
    // 可点范围光晕半径按视口半对角线封顶：navMaxSteps 调到很大（如 170）时，
    // 不封顶的话半径几千像素，整屏被抹成一片均匀青雾；可点范围本身仍按 NAV_MAX_STEPS 生效。
    const haloR = CELL * Math.min(NAV_MAX_STEPS + 0.7, Math.hypot(MAP_COLS, MAP_ROWS) / 2);
    const halo = ctx.createRadialGradient(cx, cy, CELL * 0.4, cx, cy, haloR);
    halo.addColorStop(0, 'rgba(49,226,200,0.075)');
    halo.addColorStop(0.72, 'rgba(49,226,200,0.03)');
    halo.addColorStop(1, 'rgba(49,226,200,0)');
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(cx, cy, haloR, 0, Math.PI * 2);
    ctx.fill();
    const target = nav.path[nav.path.length - 1];
    if (target) {
        const tx = (target.x + 0.5) * CELL;
        const ty = HUD_TOP + (target.y + 0.5) * CELL;
        // 路径轨迹线：从龙头插值位置出发，沿剩余路径的格心逐段连到点击原点，
        // 让玩家一眼看清 BFS 实走的拐弯，跟预想不同好及时改点目标。
        const np = nav.path;
        const prev = (g.player.trail && g.player.trail[1]) || head;
        const t = Math.min(1, Math.max(0, g.player.moveProgress || 0));
        const hx = (prev.x + (head.x - prev.x) * t + 0.5) * CELL;
        const hy = HUD_TOP + (prev.y + (head.y - prev.y) * t + 0.5) * CELL;
        const trace = (c) => {
            c.beginPath();
            c.moveTo(hx, hy);
            c.lineTo((np[0].x + 0.5) * CELL, HUD_TOP + (np[0].y + 0.5) * CELL);
            for (let i = 1; i < np.length; i++) {
                c.lineTo((np[i].x + 0.5) * CELL, HUD_TOP + (np[i].y + 0.5) * CELL);
            }
            c.stroke();
        };
        // 极细静实线：从龙头插值位置沿剩余路径格心连到点击原点，不闪不跑虚线；
        // 老泡儿 2026-12-23 定：0.8px 极细、70% 不透明，只留路线提示不闹腾。
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.lineWidth = 0.8;
        ctx.strokeStyle = 'rgba(120,255,232,0.7)';
        trace(ctx);
        ctx.strokeStyle = 'rgba(49,226,200,' + (0.45 + pulse * 0.45).toFixed(3) + ')';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(tx, ty, CELL * (0.36 + pulse * 0.1), 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = 'rgba(49,226,200,0.16)';
        ctx.fillRect(target.x * CELL + 2, HUD_TOP + target.y * CELL + 2, CELL - 4, CELL - 4);
    }
    ctx.restore();
}
`;
    js = js.replace(navAnchor, navFns + navAnchor);

    // ② 主循环每帧推进引导：插在 app.game.update(dt) 之后
    const updAnchor = "        if (app.screen === 'playing' && !generating)\r\n            app.game.update(dt);";
    if (!js.includes(updAnchor)) die('点击导航：主循环 update 锚点未找到');
    js = js.replace(updAnchor, updAnchor + '\r\n' +
        "        if (app.navGuide && app.screen === 'playing') {\r\n" +
        '            const nh = app.game.player.cells[0], np = app.navGuide.path;\r\n' +
        '            while (np.length > 1 && nh.x === np[1].x && nh.y === np[1].y) np.shift();\r\n' +
        '            if (np.length > 1 && Math.abs(nh.x - np[1].x) + Math.abs(nh.y - np[1].y) === 1 && app.game.maze.canStep(nh.x, nh.y, np[1].x - nh.x, np[1].y - nh.y)) {\r\n' +
        '                app.game.setDirection({ x: np[1].x - nh.x, y: np[1].y - nh.y });\r\n' +
        '            } else if (np.length <= 1 || (nh.x === np[0].x && nh.y === np[0].y) || Math.abs(nh.x - np[1].x) + Math.abs(nh.y - np[1].y) !== 1) {\r\n' +
        '                app.navGuide = null;\r\n' +
        '            }\r\n' +
        '        }');

    // ③ 绘制：迷宫之后、果实之前画导航光圈（世界层，跟随震动）
    const renderAnchor = '    drawMaze(ctx, game.maze, time, app.level);\r\n';
    if (!js.includes(renderAnchor)) die('点击导航：render 迷宫锚点未找到');
    js = js.replace(renderAnchor, renderAnchor + '    drawNavGuide(ctx, app);\r\n');

    // ④ handleTap 末尾：地图道路格点击 → 设引导（统一分发已含开火/引导，这里只做说明）
    //    见 4c8b 的 handleTapNew 第六段。

    // ⑤ 手动操作立即取消引导：摇杆/滑动、重开、换关/新局、暂停/切后台、结算
    const joyAnchor = '            if (len > 10) {\r\n';
    if (!js.includes(joyAnchor)) die('点击导航：摇杆转向锚点未找到');
    js = js.replace(joyAnchor, '            if (len > 10) {\r\n                app.navGuide = null;\r\n');
    const swipeAnchor = '        if (Math.max(Math.abs(dx), Math.abs(dy)) < 14)\r\n            return;\r\n';
    if (!js.includes(swipeAnchor)) die('点击导航：滑动转向锚点未找到');
    js = js.replace(swipeAnchor, swipeAnchor + '        app.navGuide = null;\r\n');
    const restartAnchor = '        control.fire = false; control.restart = false;\r\n';
    if (!js.includes(restartAnchor)) die('点击导航：重开清理锚点未找到');
    js = js.replace(restartAnchor, restartAnchor + '        app.navGuide = null;\r\n');
    const newGameAnchor = '        app.game = makeGame();\r\n';
    if (!js.includes(newGameAnchor)) die('点击导航：新局锚点未找到');
    js = js.replace(newGameAnchor, newGameAnchor + '        app.navGuide = null;\r\n');
    const settleAnchor = "        if (app.game.phase === 'victory' || app.game.phase === 'dead') {\r\n";
    if (!js.includes(settleAnchor)) die('点击导航：结算锚点未找到');
    js = js.replace(settleAnchor, settleAnchor + '            app.navGuide = null;\r\n');
    const hideAnchor = '        if (hidden && app.game.phase === \'playing\' && !paused) {\r\n';
    if (!js.includes(hideAnchor)) die('点击导航：切后台锚点未找到');
    js = js.replace(hideAnchor, hideAnchor + '            app.navGuide = null;\r\n');

    // ⑥ 探针统一挂在下一条 4c2 导出链末尾
}

// 4c10. 残局敌龙边框指引（老泡儿：非小图、还剩 ≤3 条且不在可视范围内时，视口边框画脉动圆点指示敌龙）
{
    const foeEdgeAnchor = 'function drawTouchControls(ctx, app) {';
    if (!js.includes(foeEdgeAnchor)) die('敌龙指引：drawTouchControls 锚点未找到');
    const foeEdgeFns = `
// ===== 残局敌龙边框指引：中/大图下还剩 ≤3 条敌龙且不在可视范围内时，视口边框画圆点指示敌龙 =====
const FOE_EDGE_MAX_REMAIN = 3;   // 还剩多少条以内触发边框指引（tuning.env 可再扩展成配置项）
const FOE_EDGE_PAD = 16;         // 圆点在视口边框内缩多少像素，别贴着边框尴尬
const FOE_EDGE_DOT = 6;         // 圆点半径（像素）
/** 在视口边框内缩处画脉动圆点指示敌龙方向。仅对中/大图残局生效。 */
function drawFoeEdgeMarkers(ctx, app) {
    if (typeof MAP_SIZE === 'undefined' || MAP_SIZE === 'small') return;  // 小图不画
    const g = app && app.game;
    if (!g || !app.started || app.paused || app.screen !== 'playing' || app.generating || g.phase !== 'playing') return;
    const remain = g.enemiesRemaining | 0;
    if (remain <= 0 || remain > FOE_EDGE_MAX_REMAIN) return;  // 只剩几条时才画，避免满屏乱箭
    const cam = cameraOf(g);
    const L = 0, R = VIEW_W, T = HUD_TOP, B = HUD_TOP + MAP_ROWS * CELL;
    const pad = FOE_EDGE_PAD;
    const cx = (L + R) / 2, cy = (T + B) / 2;
    const pulse = 0.65 + 0.35 * Math.sin(Date.now() / 220);
    for (const e of g.enemies || []) {
        if (!e.alive) continue;
        const h = e.cells && e.cells[0];
        if (h == null) continue;
        const sx = (h.x + 0.5) * CELL - cam.x;
        const sy = HUD_TOP + (h.y + 0.5) * CELL - cam.y;
        if (sx >= L && sx <= R && sy >= T && sy <= B) continue;  // 视口内不画，玩家自己能看见
        const dx = sx - cx, dy = sy - cy;
        const len = Math.hypot(dx, dy) || 1;
        const ux = dx / len, uy = dy / len;
        // 从视口中心朝敌龙方向射线，求与内缩矩形边框的交点
        let t = Infinity;
        if (ux > 0) t = Math.min(t, (R - pad - cx) / ux);
        else if (ux < 0) t = Math.min(t, (L + pad - cx) / ux);
        if (uy > 0) t = Math.min(t, (B - pad - cy) / uy);
        else if (uy < 0) t = Math.min(t, (T + pad - cy) / uy);
        if (!isFinite(t) || t <= 0) continue;
        const px = cx + ux * t, py = cy + uy * t;
        ctx.save();
        ctx.translate(px, py);
        const color = e.color || '#ff5d73';
        ctx.fillStyle = color;
        ctx.shadowColor = color;
        ctx.shadowBlur = 10;
        ctx.globalAlpha = pulse;
        ctx.beginPath();
        ctx.arc(0, 0, FOE_EDGE_DOT, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
    }
}
`;
    js = js.replace(foeEdgeAnchor, foeEdgeFns + foeEdgeAnchor);

    // 4c10b. render：中/大图残局在 drawHud 之前画边框指引（HUD 层，跟随视口裁剪之外稳固）
    const foeRenderAnchor = '    drawHud(ctx, app);\r\n';
    if (!js.includes(foeRenderAnchor)) die('敌龙指引：render drawHud 锚点未找到');
    js = js.replace(foeRenderAnchor, '    drawFoeEdgeMarkers(ctx, app);\r\n' + foeRenderAnchor);
}

// 4c2. 把星果调频探针挂到 __mazeTest（__mazeTest 定义之后，供 smoke 动态验证）
{
    const probeAnchor = 'globalThis.__mazeTest = {';
    const probeIdx = js.indexOf(probeAnchor);
    if (probeIdx < 0) die('__mazeTest 导出锚点未找到（4c2）');
    const lineEnd = js.indexOf('\r\n', probeIdx);
    js = js.slice(0, lineEnd) + '\r\nglobalThis.__mazeTest.fruitLengthScale = fruitLengthScale;' + js.slice(lineEnd);
    // 帮助页探针：供冒烟测试逐页渲染不崩
    const probe2 = 'globalThis.__mazeTest.drawHelpPage = drawHelpPage;';
    js = js.replace('globalThis.__mazeTest.fruitLengthScale = fruitLengthScale;', 'globalThis.__mazeTest.fruitLengthScale = fruitLengthScale;\r\n' + probe2);
    // BGM 探针：供冒烟测试动态验证 5 关曲目切换与排程
    js = js.replace('globalThis.__mazeTest.drawHelpPage = drawHelpPage;',
        'globalThis.__mazeTest.drawHelpPage = drawHelpPage;\r\nglobalThis.__mazeTest.createBgm = createBgm;\r\n' + 'globalThis.__mazeTest.BGM_TRACKS = BGM_TRACKS;\r\nglobalThis.__mazeTest.BGM_FILES = BGM_FILES;\r\nglobalThis.__mazeTest.BGM_SCORES = BGM_SCORES;\r\n' + 'globalThis.__mazeTest.loadRecords = loadRecords;\r\nglobalThis.__mazeTest.saveRecords = saveRecords;\r\n' + 'globalThis.__mazeTest.appendRecord = appendRecord;\r\nglobalThis.__mazeTest.drawRecordsPanel = drawRecordsPanel;\r\n' + 'globalThis.__mazeTest.RECORDS_KEY = RECORDS_KEY;\r\nglobalThis.__mazeTest.RECORDS_MAX = RECORDS_MAX;\r\nglobalThis.__mazeTest.drawTouchControls = drawTouchControls;\r\n' +
        'globalThis.__mazeTest.getHomeDragonImage = getHomeDragonImage;\r\n' +
        'globalThis.__mazeTest.drawHome = drawHome;\r\nglobalThis.__mazeTest.HOME_START = HOME_START;\r\nglobalThis.__mazeTest.HOME_BEST = HOME_BEST;\r\nglobalThis.__mazeTest.HOME_HELP = HOME_HELP;\r\nglobalThis.__mazeTest.HOME_SETTINGS = HOME_SETTINGS;\r\n' +
        'globalThis.__mazeTest.NAV_MAX_STEPS = NAV_MAX_STEPS;\r\n' +
        'globalThis.__mazeTest.navFindPath = navFindPath;\r\n' +
        'globalThis.__mazeTest.navNearestOpen = navNearestOpen;\r\n' +
        'globalThis.__mazeTest.drawNavGuide = drawNavGuide;\r\n' +
        'globalThis.__mazeTest.drawFoeEdgeMarkers = drawFoeEdgeMarkers;\r\n' +
        'globalThis.__mazeTest.FOE_EDGE_MAX_REMAIN = FOE_EDGE_MAX_REMAIN;\r\n' +
        'globalThis.__mazeTest.drawFloatTexts = drawFloatTexts;\r\n' +
        'globalThis.__mazeTest.drawMiniMap = drawMiniMap;\r\n' +
        'globalThis.__mazeTest.HUD_TOP = HUD_TOP;\r\nglobalThis.__mazeTest.CELL = CELL;\r\nglobalThis.__mazeTest.VIEW_W = VIEW_W;\r\nglobalThis.__mazeTest.VIEW_H = VIEW_H;\r\n' +
        'globalThis.__mazeTest.tapHelpStep = tapHelpStep;');
}

// A 块（IIFE 开关三常量 + LocalNetClient 整类）注入模板真源：注入与发布剥离共用这一份
const devNetIifeSrc = `
    // 后台配置开关（dev-net.js 恒内联，一个包不分叉）：netEnabled=false 纯单机；true 单机+联网都带
    const DEV_NET = (typeof globalThis !== 'undefined' && globalThis.__MAZE_DEV_NET) || null;
    const NET_ENABLED = !!(DEV_NET && DEV_NET.netEnabled);
    const NET_DEV = !!(NET_ENABLED && DEV_NET && DEV_NET.host);
    // 单机三档地图大小（设置页可切，小/中/大默认值全在 tuning.env）：
    //   MAP_SIZE 决定 generateMaze 的尺寸，applySingleMapPreset 同步覆盖 killsToWin/enemiesOnField/targetSearchRange。
    //   联网模式地图由服务端下发，客户端预设不插手。
    // 老泡儿 2026-12-27：默认档位固定取 tuning.env 的 mapDefaultSize（small）——
    //   每次冷启动都从小图开始，不再回读本机上次选的档位（老泡儿实测：之前切过中/大后重开还是中/大，默认不生效）
    let MAP_SIZE = ${JSON.stringify(MAP_DEFAULT_SIZE)};
    const getSingleMapOpts = () => {
        if (MAP_SIZE === 'small') {
            // 横屏专属布局（老泡儿 2026-12-28）：小图定稿 17×13（横屏），竖屏仍是 13×17。
            // 2026-12-29 修复①：横屏小图行数写死 LAND_MAP_ROWS=13，不能用 MAP_ROWS——生成时序里 MAP_ROWS
            //   可能还是 BASE_MAP_ROWS=17，会生成 17 行却塞进 13 行视口，格子被纵向压扁（老泡儿 PC 横屏小图 bug）。
            // 2026-12-29 修复②：横屏小图列数固定 17，不随视口宽高比变——老泡儿实机：iPhone 类宽屏 wideViewCols 算 18 列、
            //   PC 预览算 16 列，横屏小图一律 17×13（宽屏不拉成 18、PC 不提成 16，都定稿 17）。
            if (MAP_ROWS !== BASE_MAP_ROWS) return { cols: LAND_MAP_COLS, rows: LAND_MAP_ROWS };
            return null;
        }
        return { cols: MAP_PRESETS[MAP_SIZE].cols, rows: MAP_PRESETS[MAP_SIZE].rows };
    };
    const applySingleMapPreset = (isNet) => {
        if (isNet) return; // 联网地图与配额由服务端快照权威决定
        const p = MAP_PRESETS[MAP_SIZE] || MAP_PRESETS.small;
        TUNING.killsToWin = p.killsToWin;
        TUNING.enemiesOnField = p.enemiesOnField;
        TUNING.targetSearchRange = p.targetSearchRange;
        TUNING.maxFruits = p.maxFruits || 1; // 场景最多同时星果数（小1 / 中3 / 大5）
    };
    const mapSizeCycle = (next) => {
        if (['small', 'medium', 'large'].indexOf(next) < 0) return;
        MAP_SIZE = next;
        applySingleMapPreset(!!(globalThis.__mazeHunter && globalThis.__mazeHunter.netMode === 'net'));
    };
    // 本地联调适配器：只发输入意图（turn/shoot），只收服务端权威快照，不信任客户端坐标。
    // 2026-12-26 完善：断线自动重连（1/2/4/8 秒退避，最多 8 次）+ token 回带接管原龙 +
    // 连接状态上屏（connecting/open/reconnecting/closed）+ 5 秒无快照标记 stale（只提示，不擅自切单机）。
    class LocalNetClient {
        constructor(roomId, onSnapshot, onState) {
            this.roomId = roomId;
            this.onSnapshot = onSnapshot;
            this.onState = onState || null;
            this.ws = null;
            this.playerId = null;
            this.token = null;          // 服务端下发的重连凭证，重连时原样带回
            this.seq = 0;
            this.pingTimer = 0;
            this.lastSnapshotTs = 0;
            this.state = 'closed';      // closed | connecting | open | reconnecting
            this.latest = null;
            this.autoReconnect = true;
            this.reconnectAttempts = 0;
            this.reconnectTimer = 0;
            this.stale = false;         // 连上但 5 秒没收到快照（网络卡/服务端假死）
            this.roomFull = false;
        }
        _notify() {
            if (!this.onState) return;
            try { this.onState(this.state, this); } catch (e) {}
        }
        connect() {
            this.autoReconnect = true;
            this.roomFull = false;
            this.reconnectAttempts = 0;
            return this._open();
        }
        _open() {
            const host = (typeof globalThis !== 'undefined' && globalThis.__MAZE_DEV_NET && globalThis.__MAZE_DEV_NET.host) || '';
            if (!host) { this.state = 'closed'; this._notify(); return false; }
            if (typeof wx === 'undefined' || typeof wx.connectSocket !== 'function') { this.state = 'closed'; this._notify(); return false; }
            this.state = 'connecting';
            this._notify();
            try {
                this.ws = wx.connectSocket({ url: host, fail: () => { this._onDrop(); } });
            } catch (e) { this._onDrop(); return false; }
            if (this.ws && typeof this.ws.onOpen === 'function') {
                this.ws.onOpen(() => {
                    this.state = 'open';
                    this.reconnectAttempts = 0;
                    this.stale = false;
                    this.lastSnapshotTs = nowMs();
                    // hello 带上 token：服务端 30 秒存档窗口内直接接管原龙原位置
                    this.send({ t: 'hello', roomId: this.roomId, token: this.token || undefined });
                    this._notify();
                });
            }
            if (this.ws && typeof this.ws.onMessage === 'function') {
                this.ws.onMessage((res) => {
                    let msg;
                    try { msg = JSON.parse(res.data); } catch (e) { return; }
                    if (msg.t === 'welcome') {
                        this.playerId = msg.playerId;
                        if (msg.token) this.token = msg.token;
                    } else if (msg.t === 'full') {
                        // 房间满：不再重连，交给界面提示换房
                        this.roomFull = true;
                        this.autoReconnect = false;
                        this.state = 'closed';
                        this._notify();
                    } else if (msg.t === 'snapshot') {
                        this.latest = msg;
                        this.lastSnapshotTs = nowMs();
                        this.stale = false;
                        if (this.onSnapshot) this.onSnapshot(msg);
                    }
                });
            }
            if (this.ws && typeof this.ws.onClose === 'function') this.ws.onClose(() => { this._onDrop(); });
            if (this.ws && typeof this.ws.onError === 'function') this.ws.onError(() => { this._onDrop(); });
            return true;
        }
        _onDrop() {
            if (this.state === 'closed' || this.state === 'reconnecting') return;
            this.ws = null;
            if (!this.autoReconnect || this.reconnectAttempts >= 8) {
                this.state = 'closed';
                this._notify();
                return;
            }
            this.state = 'reconnecting';
            this._notify();
            const delay = Math.min(8000, 1000 * Math.pow(2, this.reconnectAttempts));
            this.reconnectAttempts++;
            const self = this;
            if (this.reconnectTimer) { try { clearTimeout(this.reconnectTimer); } catch (e) {} }
            this.reconnectTimer = setTimeout(() => { self.reconnectTimer = 0; self._open(); }, delay);
        }
        send(obj) {
            if (!this.ws || this.state !== 'open') return false;
            try { this.ws.send({ data: JSON.stringify(obj) }); return true; } catch (e) { return false; }
        }
        /** 客户端只上报输入意图，不报坐标/分数（服务端权威口径） */
        sendIntent(intent) {
            return this.send({ t: 'input', seq: ++this.seq, turn: intent.turn, shoot: !!intent.shoot });
        }
        ping() { return this.send({ t: 'ping', ts: Date.now() }); }
        tick(dt) {
            if (this.state !== 'open') return;
            this.pingTimer += dt;
            if (this.pingTimer >= 5) { this.pingTimer = 0; this.ping(); }
            // 连上却长时间收不到快照：只标 stale 让界面提示，绝不擅自切回单机（双权威打架）
            if (this.lastSnapshotTs && nowMs() - this.lastSnapshotTs > 5000) this.stale = true;
        }
        close() {
            this.autoReconnect = false;
            if (this.reconnectTimer) { try { clearTimeout(this.reconnectTimer); } catch (e) {} this.reconnectTimer = 0; }
            if (this.ws && typeof this.ws.close === 'function') {
                try { this.ws.close({}); } catch (e) {}
            }
            this.state = 'closed';
            this._notify();
        }
    }`;

// B 块（devNet 声明+快照回调）注入模板真源：注入与发布剥离（MAZE_RELEASE=1）共用这一份，不再抄第二份
const devNetDeclSrc = `    // 本地联调：客户端只渲染服务端权威快照（NPC/子弹/果子/玩家全来自服务器），
    // 绝不在本机推进 Game.update，避免双权威打架。
    const devNet = NET_DEV ? new LocalNetClient(DEV_NET.roomId || '7788', (snap) => {
        if (!app.game) return;
        const g = app.game;
        // 迷宫也由服务器下发，保证两端碰撞/渲染的墙完全一致
        if (snap.mazeRows) {
            const tpl = { id: 'net-' + snap.mazeSeed, name: 'net', rows: snap.mazeRows,
                playerSpawn: [snap.players[0].x, snap.players[0].y], enemySpawns: [] };
            g.maze = new Maze(tpl);
        }
        g.phase = snap.phase || 'playing';
        g.elapsed = snap.elapsed || 0;
        g.score = snap.score || 0;
        g.kills = snap.kills || 0;
        g.lives = snap.lives === undefined ? g.lives : snap.lives;
        g.headLives = snap.headLives === undefined ? g.headLives : snap.headLives;
        g.enemiesRemaining = snap.enemiesRemaining === undefined ? g.enemiesRemaining : snap.enemiesRemaining;
        // 网络版 NPC 总数量/胜利门槛由服务器配置下发，HUD 的「目标」跟着服务器走
        if (snap.killsToWin) TUNING.killsToWin = snap.killsToWin;
        g.respawnTimer = snap.respawnTimer || 0;
        g.respawnSpot = snap.respawnSpot || null;
        g.respawnDir = snap.respawnDir || null;
        g.fruits = (snap.fruits || []).map((f) => ({ x: f.x, y: f.y }));
        g.bullets = (snap.bullets || []).map((b) => ({
            id: b.id, x: b.x, y: b.y, dir: b.dir,
            owner: b.owner, life: b.life,
        }));
        g.beacons = (snap.beacons || []).map((b) => ({ x: b.x, y: b.y, ownerId: b.ownerId }));
        const seen = new Set();
        for (const rp of snap.players || []) {
            seen.add(rp.id);
            let other = g.players.get(rp.id);
            if (!other) {
                other = g.makeCreature('player', { x: rp.x, y: rp.y }, rp.dir || { x: 1, y: 0 }, 3);
                other.id = rp.id; other.label = rp.name || rp.id;
                g.players.set(rp.id, other);
            }
            other.cells = (rp.cells && rp.cells.length ? rp.cells : [{ x: rp.x, y: rp.y }]).map((q) => ({ x: q.x, y: q.y }));
            other.trail = (rp.trail || other.cells).map((q) => ({ x: q.x, y: q.y }));
            other.dir = rp.dir || other.dir;
            other.desiredDir = rp.dir || other.dir;
            other.moveProgress = rp.moveProgress || 0;
            other.shootFlash = rp.shootFlash || 0;
            other.invincible = rp.invincible || 0;
            other.alive = rp.alive;
            other.color = rp.color || other.color;
            other.accent = rp.color || other.accent;
            if (rp.id === devNet.playerId) g.players.set('local', other);
        }
        for (const key of Array.from(g.players.keys())) {
            if (key !== 'local' && !seen.has(key)) g.players.delete(key);
        }
        // 服务端权威 NPC 快照：按 id 对齐复用，不丢预警/狂暴/AI 状态
        const oldEnemies = new Map(g.enemies.map((e, i) => [e.id || ('e' + i), e]));
        g.enemies = (snap.enemies || []).map((se, i) => {
            const key = se.id || ('e' + i);
            const e = oldEnemies.get(key) || g.makeCreature('enemy', se.cells[0], se.dir || { x: 1, y: 0 }, se.cells.length);
            e.id = key;
            e.cells = se.cells.map((q) => ({ x: q.x, y: q.y }));
            e.trail = (se.trail && se.trail.length ? se.trail : e.cells).map((q) => ({ x: q.x, y: q.y }));
            e.dir = se.dir || e.dir;
            e.desiredDir = se.dir || e.desiredDir;
            e.color = se.color || e.color;
            e.accent = se.accent || e.accent;
            e.alive = se.alive;
            e.warning = se.warning || 0;
            e.invincible = se.invincible || 0;
            e.shootFlash = se.shootFlash || 0;
            e.behavior = se.behavior || e.behavior;
            e.aiState = se.aiState || e.aiState;
            e.rageTimer = se.rageTimer || 0;
            e.rageWarnTimer = se.rageWarnTimer || 0;
            e.spawnDir = se.spawnDir || null;
            e.moveProgress = se.moveProgress || 0;
            return e;
        });
    }, (state) => {
        // 连接状态上屏：首页模式行显示「已连接/重连中」，局内掉线重连弹横幅提示
        app.netState = state;
        if (state === 'reconnecting') setBanner(t('netReconnect'));
        else if (state === 'open' && app.netStatePrev === 'reconnecting') setBanner(t('netResumed'));
        else if (state === 'closed' && app.netStatePrev && app.netStatePrev !== 'closed') setBanner(t('netDisconnected'));
        app.netStatePrev = state;
    }) : null;
    // 默认单机，不自动联网：netEnabled 只控制「联机选项是否可见」，
    // 玩家在首页选「联机」后才 connect；选单机或 netEnabled=false 则纯本地推进。
    app.netMode = 'single';
    app.netState = 'closed';
    app.netStatePrev = '';
`;

// 4x8. 单机 / 网络同代码库 · 后台配置开关（一个包不分叉）
//   老泡儿 2026-12-25 拍板：产物始终同一份逻辑（含单机+联网两套能力），
//   由 dev-net.js 的 netEnabled 一个字段拨开关：
//     false → 纯单机（离线练习/送审微信小游戏：不创建 devNet、不连任何服务器）
//     true  → 单机+联网都带：进游戏尝试连常开地图，连不上/断线自动回退单机，不卡死
//   构建命令统一：node scripts/build-wechat-v1_1.js（不再有 MAZE_RELEASE 发布/开发二选一；
//   MAZE_RELEASE=1 仍可用：在构建末尾把联机代码剥净，产出纯单机包，见第 10 节）
//   联网联调：
//     1) 起本地权威中继：node server/local-relay.js 8787
//     2) dev-net.js 改 netEnabled=true、host 填 ws://<本机局域网IP>:8787/ws
//     3) 微信开发者工具勾「不校验合法域名」→ 预览/真机调试 → 两台手机扫码进同一房间。
{
    const iifeAnchor = /\(function\s*\(\)\s*\{\s*'use strict';/;
    if (!iifeAnchor.test(js)) die('联机开关：IIFE 锚点未找到');
    js = js.replace(iifeAnchor, (m0) => m0 + devNetIifeSrc);

    // 把联调客户端接进 boot：仅 NET_DEV 时创建，默认单机完全不走这段
    const appAnchor = '    /** 建局工厂：用当前局模板建局（模板由 restart/初始化时生成）。 */';
    if (!js.includes(appAnchor)) die('联机开关：makeGame 锚点未找到');
    js = js.replace(appAnchor, devNetDeclSrc + appAnchor);

    // 输入意图上报：键盘 + 摇杆两处 setDirection，以及开火
    const kbdAnchor = "        if (dir)\r\n            app.game.setDirection(dir);\r\n    });";
    if (!js.includes(kbdAnchor)) die('联机开关：键盘转向锚点未找到');
    js = js.replace(kbdAnchor, "        if (dir) {\r\n            app.game.setDirection(dir);\r\n            if (devNet) devNet.sendIntent({ turn: dir });\r\n        }\r\n    });");
    const joyAnchor = "        if (Math.abs(dx) > Math.abs(dy))\r\n            app.game.setDirection({ x: dx > 0 ? 1 : -1, y: 0 });\r\n        else\r\n            app.game.setDirection({ x: 0, y: dy > 0 ? 1 : -1 });";
    if (!js.includes(joyAnchor)) die('联机开关：滑动转向锚点未找到');
    js = js.replace(joyAnchor, "        let devTurn;\r\n        if (Math.abs(dx) > Math.abs(dy)) {\r\n            devTurn = { x: dx > 0 ? 1 : -1, y: 0 };\r\n            app.game.setDirection(devTurn);\r\n        } else {\r\n            devTurn = { x: 0, y: dy > 0 ? 1 : -1 };\r\n            app.game.setDirection(devTurn);\r\n        }\r\n        if (devNet) devNet.sendIntent({ turn: devTurn });");
    // 摇杆分支缩进是 16 空格（在 if (len > 10) 内），上面锚点是 8 空格只命中滑动分支，
    // 必须单独再打一发，否则真机摇杆转向不报服务端（敌龙会走、玩家不动）。
    const joyPadAnchor = "                if (Math.abs(dx) > Math.abs(dy))\r\n                    app.game.setDirection({ x: dx > 0 ? 1 : -1, y: 0 });\r\n                else\r\n                    app.game.setDirection({ x: 0, y: dy > 0 ? 1 : -1 });";
    if (!js.includes(joyPadAnchor)) die('联机开关：摇杆十字转向锚点未找到');
    js = js.replace(joyPadAnchor, "                let devTurn;\r\n                if (Math.abs(dx) > Math.abs(dy)) {\r\n                    devTurn = { x: dx > 0 ? 1 : -1, y: 0 };\r\n                    app.game.setDirection(devTurn);\r\n                } else {\r\n                    devTurn = { x: 0, y: dy > 0 ? 1 : -1 };\r\n                    app.game.setDirection(devTurn);\r\n                }\r\n                if (devNet) devNet.sendIntent({ turn: devTurn });");
    const shootAnchor = "        if (key === ' ' || key === 'j') {\r\n            control.fire = true;\r\n            app.game.shoot();";
    if (js.includes(shootAnchor)) js = js.replace(shootAnchor, "        if (key === ' ' || key === 'j') {\r\n            control.fire = true;\r\n            app.game.shoot();\r\n            if (devNet) devNet.sendIntent({ shoot: true });");
    // 触屏开火 sendIntent 已在 handleTapNew (⑥ 战斗中开火段) 直接注入，不再单独锚点替换。

    // 主循环心跳；netMode==='net' 且已连上（netOn）才走服务端权威，否则（单机/未连/断线）本地推进，永不卡死
    const loopAnchor = "        if (app.screen === 'playing' && !generating)\r\n            app.game.update(dt);";
    if (!js.includes(loopAnchor)) die('联机开关：主循环锚点未找到');
    js = js.replace(loopAnchor,
        "        // 分享期间游戏冻结（老泡儿 2026-12-28 实测：分享面板开着游戏还在跑，回来人已经死了）：\r\n" +
        "        // 分享拉起时 sharePending=true，这期间不推进对局；30 秒兜底防止漏了 onShow 永久冻住\r\n" +
        "        if (app.sharePending && Date.now() - (app.sharePendingAt || 0) > 30000) app.sharePending = false;\r\n" +
        "        const netOn = !!(devNet && devNet.state === 'open');\r\n" +
        "        const isNet = app.netMode === 'net' && netOn;\r\n" +
        "        if (app.screen === 'playing' && !generating && !isNet && !app.sharePending)\r\n            app.game.update(dt);\r\n" +
        "        // 暴走音床兜底：游戏不在进行中（阵亡/结算）就停掉，别让沙沙声一直响\r\n" +
        "        if (app.game && app.game.rageLoopOn && app.game.phase !== 'playing') { app.game.rageLoopOn = false; sfx.stopRageLoop(); }\r\n" +
        "        // 回首页/暂停也继续 tick：心跳 ping 不停，否则服务端 20 秒判死连接 → 首页反复重连\r\n" +
        "        if (app.netMode === 'net' && devNet) devNet.tick(dt);");
    const drawAnchor = '    drawCreature(ctx, g.player, g.elapsed, false);';
    if (!js.includes(drawAnchor)) die('联机开关：绘制锚点未找到');
    js = js.replace(drawAnchor, '    for (const rp of g.getPlayers()) if (rp !== g.player) drawCreature(ctx, rp, g.elapsed, false);\r\n' + drawAnchor);

    const probeAnchor = 'globalThis.__mazeTest.tapHelpStep = tapHelpStep;';
    if (!js.includes(probeAnchor)) die('联机开关：探针锚点未找到');
    js = js.replace(probeAnchor, probeAnchor + '\r\n' +
        'globalThis.__mazeTest.NET_ENABLED = NET_ENABLED;\r\n' +
        'globalThis.__mazeTest.NET_DEV = NET_DEV;\r\n' +
        'globalThis.__mazeTest.getSingleMapOpts = getSingleMapOpts;\r\n' +
        'globalThis.__mazeTest.MAP_PRESETS = MAP_PRESETS;\r\n' +
        'globalThis.__mazeTest.LocalNetClient = LocalNetClient;');

    // 单机地图大小：把单机实际对局的 generateMaze 调用统一换成带尺寸参数的版本
    //   getSingleMapOpts() 随设置页「地图大小」动态取小/中/大档；小地图返回 null = 13×17 原样（相机静止）。
    //   帮助页/演示局固定 13×17（演示场景没有摄像机平移，放大地图会跑出视口）。
    const genCalls = [
        'generateMaze(Date.now() ^ (Math.random() * 0x7fffffff))',
        'generateMaze(Date.now() & 0x7fffffff)',
    ];
    for (const gc of genCalls) {
        if (!js.includes(gc)) die('单机大地图试玩：生成调用锚点未找到 ' + gc);
        const idx = gc.indexOf('(');
        const gcWithOpts = gc.slice(0, idx + 1) + gc.slice(idx + 1, -1) + ', getSingleMapOpts())';
        js = js.split(gc).join(gcWithOpts);
    }
    // 第5关固定棋盘格地图同样跟随「地图大小」档位（老泡儿 2026-12-27：之前写死 13×17）
    const l5Call = 'buildLevel5Maze()';
    if (!js.includes(l5Call)) die('单机大地图试玩：第5关地图调用锚点未找到');
    js = js.split(l5Call).join('buildLevel5Maze(getSingleMapOpts())');
    // 启动/回首页提速：boot 初始模板和「重玩游戏」回首页都只生成小图（13×17）秒开；
    // 选了中/大图时，点首页「开始游戏」由 HOME_START 分支走 startLevelAsync 异步生成（先画“地图生成中…”）
    const bootGenCall = 'currentTemplate = generateMaze(Date.now() ^ (Math.random() * 0x7fffffff), getSingleMapOpts());';
    if (!js.includes(bootGenCall)) die('单机大地图试玩：boot 初始生成锚点未找到');
    js = js.replace(bootGenCall, 'currentTemplate = generateMaze(Date.now() ^ (Math.random() * 0x7fffffff)); // 启动先用小图秒开首页，中/大图点开始再异步生成');
    const restartGenCall = 'currentTemplate = generateMaze(Date.now() & 0x7fffffff, getSingleMapOpts());';
    if (!js.includes(restartGenCall)) die('单机大地图试玩：restartGame 生成锚点未找到');
    js = js.replace(restartGenCall, 'currentTemplate = generateMaze(Date.now() & 0x7fffffff); // 重玩回首页先用小图秒开，中/大图点开始再异步生成');
}

// 4x8b. 服务端复用同一套权威逻辑内核：game.js 在 Node 下 require 时只导出内核，不 boot、不碰 wx/DOM。
//       服务器直接 new ServerGame(master) 跑 Game 原版 update()，NPC/子弹/碰撞/计分全服务端裁决。
{
    const tailAnchor = "globalThis.__mazeTest.LocalNetClient = LocalNetClient;";
    if (!js.includes(tailAnchor)) die('权威内核导出：探针锚点未找到');
    const exportBlock = `
// 服务端权威内核导出（仅 Node require 时生效；微信/浏览器不进此分支）
if (typeof module !== 'undefined' && module.exports && typeof wx === 'undefined' && typeof document === 'undefined') {
    module.exports = {
        TUNING, LEVELS, applyLevel, Maze, Rng, Game, createGame, generateMaze,
        speedForLength, DIRECTIONS, keyOf,
        GAME_TIME_SCALE, fruitLengthScale, BEHAVIOR_META,
    };
}
`;
    js = js.replace(tailAnchor, tailAnchor + '\r\n' + exportBlock);
}

// 4x9. 页面体系常量探针统一补齐（冒烟测试用）
{
    const probeTail = "globalThis.__mazeTest.tapHelpStep = tapHelpStep;";
    if (!js.includes(probeTail)) die('页面探针：tapHelpStep 锚点未找到');
    js = js.replace(probeTail, probeTail + '\r\n' +
        'globalThis.__mazeTest.HOME_SETTINGS = HOME_SETTINGS;\r\n' +
        'globalThis.__mazeTest.HOME_FRIENDS = HOME_FRIENDS;\r\n' +
        'globalThis.__mazeTest.HANDLE_FRIENDS_ENABLED = HANDLE_FRIENDS_ENABLED;\r\n' +
        'globalThis.__mazeTest.HOME_SUBSCRIBE = HOME_SUBSCRIBE;\r\n' +
        'globalThis.__mazeTest.HOME_PRIVACY = HOME_PRIVACY;\r\n' +
        'globalThis.__mazeTest.drawFriendsPanel = drawFriendsPanel;\r\n' +
        'globalThis.__mazeTest.PAUSE_BUTTON = PAUSE_BUTTON;\r\n' +
        'globalThis.__mazeTest.SET_MUSIC = SET_MUSIC;\r\n' +
        'globalThis.__mazeTest.SET_SFX = SET_SFX;\r\n' +
        'globalThis.__mazeTest.SET_LANG = SET_LANG;\r\n' +
        'globalThis.__mazeTest.SET_LEFT = SET_LEFT;\r\n' +
        'globalThis.__mazeTest.SET_ORIENT = SET_ORIENT;\r\n' +
        'globalThis.__mazeTest.SET_MAP_SMALL = SET_MAP_SMALL;\r\n' +
        'globalThis.__mazeTest.SET_MAP_MEDIUM = SET_MAP_MEDIUM;\r\n' +
        'globalThis.__mazeTest.SET_MAP_LARGE = SET_MAP_LARGE;\r\n' +
        'globalThis.__mazeTest.getMapSize = () => MAP_SIZE;\r\n' +
        'globalThis.__mazeTest.mapSizeCycle = mapSizeCycle;\r\n' +
        'globalThis.__mazeTest.getLeftHand = () => LEFT_HAND;\r\n' +
        'globalThis.__mazeTest.getOrient = () => ORIENT;\r\n' +
        'globalThis.__mazeTest.applyOrientation = applyOrientation;\r\n' +
        'globalThis.__mazeTest.ctrlLayout = ctrlLayout;\r\n' +
        'globalThis.__mazeTest.drawHud = drawHud;\r\n' +
        'globalThis.__mazeTest.drawSettingsPanel = drawSettingsPanel;\r\n' +
        'globalThis.__mazeTest.drawOverlay = drawOverlay;\r\n' +
        'globalThis.__mazeTest.PANEL_CLOSE = PANEL_CLOSE;\r\n' +
        'globalThis.__mazeTest.OVERLAY_MAIN = OVERLAY_MAIN;\r\n' +
        'globalThis.__mazeTest.OVERLAY_HOME = OVERLAY_HOME;\r\n' +
        'globalThis.__mazeTest.OVERLAY_AD = OVERLAY_AD;\r\n' +
        'globalThis.__mazeTest.OVERLAY_SHARE = OVERLAY_SHARE;\r\n' +
        // 回放分享热区 + 胜利曲表：smoke 要验，导出必须留在产物里（2026-12-31 从原来过早的补丁位置挪到这儿）
        'globalThis.__mazeTest.OVERLAY_REPLAY = OVERLAY_REPLAY;\r\n' +
        // 2027-01-01 流量主广告版：激励视频行 + 有激励行时下移后的分享回放/返回首页热区（smoke 要验）
        'globalThis.__mazeTest.OVERLAY_REWARD = OVERLAY_REWARD;\r\n' +
        'globalThis.__mazeTest.OVERLAY_REPLAY_AD = OVERLAY_REPLAY_AD;\r\n' +
        'globalThis.__mazeTest.OVERLAY_HOME_AD = OVERLAY_HOME_AD;\r\n' +
        'globalThis.__mazeTest.overlayRewardRow = overlayRewardRow;\r\n' +
        'globalThis.__mazeTest.AD_UNITS = ' + JSON.stringify(AD_UNITS) + ';\r\n' +
        'globalThis.__mazeTest.VICTORY_TUNE = VICTORY_TUNE;\r\n' +
        'globalThis.__mazeTest.RESTART_GAME = RESTART_GAME;\r\n' +
        'globalThis.__mazeTest.PAUSE_RESUME = PAUSE_RESUME;\r\n' +
        'globalThis.__mazeTest.PAUSE_HOME = PAUSE_HOME;\r\n' +
        'globalThis.__mazeTest.getSfxOn = () => SFX_ON;\r\n' +
        'globalThis.__mazeTest.getMusicOn = () => MUSIC_ON;\r\n' +
        // 体检 P1-3：getRunActive 原引用 boot() 内不可见的局部 `app`，调用必抛 ReferenceError；
        // 改为读全局 `globalThis.__mazeHunter`（boot 已把 app 赋给它，作用域可见）。
        'globalThis.__mazeTest.getRunActive = () => !!(globalThis.__mazeHunter && globalThis.__mazeHunter.runActive);\r\n');
}

// 4y. 标准状态机收口（老泡儿 2026-12-24）：清理遗留的 togglePause 多用途与 paused 双重真源。
{
    const tpStart = js.indexOf('    const togglePause = () => {');
    const tpEnd = js.indexOf('    app.restart = ', tpStart);
    if (tpStart < 0 || tpEnd < 0) die('状态机收口：togglePause 区块未找到');
    js = js.slice(0, tpStart) +
`    // 键盘 P/Esc 专用暂停切换；点击分发统一走 app.setScreen
    // 只在真对局（phase=playing）里响应：清场倒计时/结算页按 P 不许切进一个没有遮罩的暂停态（老泡儿 2026-12-28 复核）
    const togglePause = () => {
        const ph = app.game && app.game.phase;
        if (app.screen === 'playing') { if (ph === 'playing') app.setScreen('paused'); }
        else if (app.screen === 'paused') app.setScreen('playing');
    };
` + js.slice(tpEnd);
    // startLevel：新关/换关后统一回到 playing 屏
    const startFlag = '        started = true;\r\n        app.started = true;\r\n        paused = false;\r\n        app.paused = false;';
    if (!js.includes(startFlag)) die('状态机收口：startLevel 标志锚点未找到');
    js = js.replace(startFlag, startFlag + "\r\n        app.screen = 'playing';\r\n        app.runActive = true;");
    // render：暂停卡由 app.screen 控制
    const pauseRender = /    if \(app\.paused && game\.phase === 'playing'\)\r?\n        drawPauseOverlay\(ctx, app\.started\);/;
    if (!pauseRender.test(js)) die('状态机收口：render 暂停卡锚点未找到');
    js = js.replace(pauseRender, "    if (app.screen === 'paused' && game.phase === 'playing')\n        drawPauseOverlay(ctx, app.started, app);");
}

// 5. 写产物
// ============================================================
// 4y2. 切后台自动暂停统一走 app.setScreen('paused')（状态机唯一真源）
{
    const visAnchor = /        if \(hidden && app\.game\.phase === 'playing' && !paused\) \{\r?\n            app\.navGuide = null;\r?\n            paused = true;\r?\n            app\.paused = true;\r?\n            bgm\.pause\(\);\r?\n        \}/;
    if (!visAnchor.test(js)) die('状态机收口：切后台暂停锚点未找到');
    js = js.replace(visAnchor, "        if (hidden && app.screen === 'playing' && app.game.phase === 'playing') {\r\n            app.setScreen('paused');\r\n        }");
}

// 4y3. 微信小游戏上架通用件（老泡儿 2026-12-26 拍板：一次补齐，免得缺件再等一轮审核）
//     ① showShareMenu 必须显式 menus:['shareAppMessage','shareTimeline']，否则转发按钮灰
//     ② onShareAppMessage / onShareTimeline 给分享标题 + 包内品牌卡面图 + 渠道参数（Issue #2：转发 5:4 图、朋友圈 1:1 图）
//     ③ getUpdateManager：新版本下载好弹窗提示重启，解决发版后 24h 静默更新慢的问题
//     ④ wx.onError 静默兜底，避免真机偶发异常直接白屏无反馈（不弹窗打扰玩家）
{
    const beforeBootAnchor = 'const g = globalThis;';
    const beforeBootLf = 'const g = globalThis;\nconst isBrowser = typeof document !== \'undefined\';';
    const wxCommon = `// === 微信小游戏上架通用件（仅 isWechat 分支生效，浏览器不碰）===
if (typeof wx !== 'undefined' && typeof wx.createCanvas === 'function') {
    // ① 分享入口：menus 必须显式声明，缺了转发/朋友圈按钮就是灰的
    try {
        wx.showShareMenu({ withShareTicket: true, menus: ['shareAppMessage', 'shareTimeline'] });
    } catch (e) {}
    // ② 分享朋友 / 朋友圈：带包内品牌卡面图 + 渠道参数（Issue #2；不指定 imageUrl 时微信只拿游戏画面截图）
    //    分享图在包内 assets/，project.config.json 的 packOptions.ignore 不得排除 assets
    const SHARE_TITLE = '蛟龙大战 · 贪吃蛇闯关打boss，来一起盘它！';
    if (typeof wx.onShareAppMessage === 'function') {
        wx.onShareAppMessage(() => {
            try { beginSharePause(); } catch (e) {} // 右上角菜单分享：面板拉起期间冻结对局，回来按「继续游戏」才开跑（老泡儿 2026-12-28）
            return {
                title: SHARE_TITLE,
                imageUrl: 'assets/share-friend-600x480.jpg', // 5:4 转发卡面（tools/make-share-images.py 生成）
                query: 'from=share&invite=1'
            };
        });
    }
    if (typeof wx.onShareTimeline === 'function') {
        wx.onShareTimeline(() => {
            // 朋友圈分享只做纯分享（选 C：不再给复活条件），面板拉起期间冻结对局
            try { beginSharePause(); } catch (e) {} // 朋友圈分享同样冻结对局（老泡儿 2026-12-28）
            return {
                title: SHARE_TITLE,
                imageUrl: 'assets/share-timeline-500x500.jpg', // 1:1 朋友圈卡片图
                query: 'from=timeline&invite=1'
            };
        });
    }
    // ②b 分享来源记账：点开转发/朋友圈卡片落地时 query 带 from/invite，存最近一次来源便于统计
    try {
        if (typeof wx.getLaunchOptionsSync === 'function') {
            const lq = (wx.getLaunchOptionsSync() || {}).query || {};
            if (lq.from) saveString('maze-hunter-launch-from', String(lq.from) + (lq.invite ? '&invite=' + String(lq.invite) : ''));
        }
    } catch (e) {}
    // ③ 新版本更新管理：有新版本下好后弹窗提示重启，不等微信 24h 静默下发
    try {
        if (typeof wx.getUpdateManager === 'function') {
            const updateMgr = wx.getUpdateManager();
            if (updateMgr) {
                updateMgr.onCheckForUpdate(() => {});
                updateMgr.onUpdateReady(() => {
                    if (typeof wx.showModal !== 'function') return;
                    wx.showModal({
                        title: '发现新版本',
                        content: '蛟龙大战已更新，重启即可玩到最新版，是否现在重启？',
                        showCancel: false,
                        confirmText: '立即重启',
                        success: (res) => {
                            if (res && res.confirm && typeof updateMgr.applyUpdate === 'function') updateMgr.applyUpdate();
                        }
                    });
                });
            }
        }
    } catch (e) {}
    // ④ 真机异常兜底：不弹窗、不打断玩法，仅避免未捕获异常直接白屏
    if (typeof wx.onError === 'function') {
        wx.onError(() => {});
    }
    // ⑤ 流量主广告层（2027-01-01 老泡儿开通流量主）：激励视频 / 插屏 / 结算页底部横幅 三件套，adUnitId 统一来自构建脚本顶部 AD_UNITS；
    //    哪格留空哪个就整体降级（不建实例、不画入口、不弹不卡），浏览器/无广告 SDK 环境同一兜底。
    //    合规红线：激励视频只由玩家主动点按钮拉起，必须 onClose 回调 res.isEnded===true 才发奖，不看/没看完不发；
    //    插屏只在结算页点按钮时弹，不打断局内；底部横幅只在竖屏结算页底部，不遮操作区。
    (() => {
        const AD = ${JSON.stringify(AD_UNITS)};
        // ⑤-a 激励视频：__mazeAd.show(cb)，cb(true)=完整看完可发奖，cb(false)=没看完/拉不到/连点
        (() => {
            const AD_UNIT_ID = AD.reward || '';
            if (!AD_UNIT_ID || typeof wx.createRewardedVideoAd !== 'function') {
                globalThis.__mazeAd = { enabled: false, show: (cb) => { try { cb && cb(false); } catch (e) {} } };
                return;
            }
            let rewardedAd = null;
            let loaded = false;
            let pending = null; // 本次 show 的待回调：onClose / onError 只认它一次，发奖只发一次
            const finish = (ok) => {
                const cb = pending;
                pending = null;
                if (ok) globalThis.__mazeAdLastAt = Date.now(); // 刚看完激励视频：插屏冷却用
                try { cb && cb(!!ok); } catch (e) {}
            };
            const ensure = () => {
                if (rewardedAd) return rewardedAd;
                try {
                    rewardedAd = wx.createRewardedVideoAd({ adUnitId: AD_UNIT_ID });
                    rewardedAd.onLoad(() => { loaded = true; });
                    rewardedAd.onError(() => { loaded = false; if (pending) finish(false); });
                    rewardedAd.onClose((res) => {
                        loaded = false;
                        const ok = !!(res && res.isEnded); // 只有完整看完（isEnded===true）才算数
                        if (pending) finish(ok);
                        try { rewardedAd && typeof rewardedAd.load === 'function' && rewardedAd.load().catch(() => {}); } catch (e) {}
                    });
                } catch (e) { rewardedAd = null; }
                return rewardedAd;
            };
            globalThis.__mazeAd = {
                enabled: true,
                show: (cb) => {
                    if (pending) { try { cb && cb(false); } catch (e) {} return; } // 连点防重：上一次还没结束
                    const ad = ensure();
                    if (!ad) { try { cb && cb(false); } catch (e) {} return; }
                    pending = cb || (() => {});
                    const go = () => {
                        try {
                            const p = ad.show();
                            if (p && typeof p.catch === 'function') p.catch(() => { if (pending) finish(false); });
                        } catch (e) { if (pending) finish(false); }
                    };
                    if (loaded) go();
                    else {
                        try { ad.load().then(go).catch(() => { if (pending) finish(false); }); }
                        catch (e) { if (pending) finish(false); }
                    }
                }
            };
            try { ensure(); } catch (e) {}
        })();
        // ⑤-b 插屏：结算页点「下一关/再来一局/返回首页」时调 __mazeInterstitial.maybeShow(cb)，
        //      cb 在插屏关闭（或判定不弹/拉不到）后必调一次，调用方在 cb 里做原本的动作。
        //      冷却：启动 60s 内不弹、两次插屏间隔 ≥90s、刚看完激励视频 60s 内不弹。
        (() => {
            const AD_UNIT_ID = AD.interstitial || '';
            const pass = (cb) => { try { cb && cb(); } catch (e) {} };
            if (!AD_UNIT_ID || typeof wx.createInterstitialAd !== 'function') {
                globalThis.__mazeInterstitial = { enabled: false, maybeShow: pass };
                return;
            }
            const BOOT_GRACE = 60000, COOLDOWN = 90000, AFTER_REWARD = 60000;
            const bootAt = Date.now();
            let ad = null, lastAt = 0;
            const ensure = () => {
                if (ad) return ad;
                try {
                    ad = wx.createInterstitialAd({ adUnitId: AD_UNIT_ID });
                    ad.onError(() => {});
                } catch (e) { ad = null; }
                return ad;
            };
            globalThis.__mazeInterstitial = {
                enabled: true,
                maybeShow: (cb) => {
                    const now = Date.now();
                    if (now - bootAt < BOOT_GRACE) return pass(cb);
                    if (now - lastAt < COOLDOWN) return pass(cb);
                    if (now - (globalThis.__mazeAdLastAt || 0) < AFTER_REWARD) return pass(cb);
                    const a = ensure();
                    if (!a) return pass(cb);
                    lastAt = now;
                    let done = false;
                    const fin = () => {
                        if (done) return;
                        done = true;
                        try { if (typeof a.offClose === 'function') a.offClose(fin); } catch (e) {}
                        pass(cb);
                    };
                    try { if (typeof a.onClose === 'function') a.onClose(fin); } catch (e) {}
                    try {
                        const p = a.show();
                        if (p && typeof p.catch === 'function') p.catch(() => { lastAt = 0; fin(); });
                    } catch (e) { lastAt = 0; fin(); }
                    setTimeout(fin, 30000); // 兜底：onClose 没回来也别把玩家卡死在结算页
                }
            };
        })();
        // ⑤-c 结算页底部横幅：后台这个广告位建的是「原生模板广告」（自定义模式 · 横幅模板，模板托管开着）。
        //      微信从基础库 3.5.5 起 Banner 广告（createBannerAd）停止维护、后台「Banner广告」页也写明统一升级成原生模板，
        //      所以这一格走 wx.createCustomAd，不再用 createBannerAd。只在竖屏结算页露出（地图下沿到屏底那截底栏，
        //      结算页控件已经点不动），进局/首页/弹层藏起来，横屏不放；render() 每帧调 __mazeBannerSync(app)。
        //      原生模板高度靠 onResize 给，拿不到就按 20:7 估（宽 × 7/20）；估出来的顶边要落在结算卡下沿之下，
        //      压到结算按钮就宁可不放（矮屏 iPad 竖屏这类情况）。
        (() => {
            const AD_UNIT_ID = AD.banner || '';
            if (!AD_UNIT_ID || typeof wx.createCustomAd !== 'function') {
                globalThis.__mazeBanner = { enabled: false };
                globalThis.__mazeBannerSync = () => {};
                return;
            }
            let ad = null, shown = false, dead = false, ah = 0;
            // 对外句柄：enabled 同时管着 drawOverlay 里那条底栏暗底——广告拉不到/玩家关掉就一并关掉，别留一条空暗条
            const cfg = { enabled: true, hide: null };
            const win = () => {
                let ww = 375, wh = 667;
                try {
                    const wi = (typeof wx.getWindowInfo === 'function') ? wx.getWindowInfo() : wx.getSystemInfoSync();
                    if (wi && wi.windowWidth) { ww = wi.windowWidth; wh = wi.windowHeight || wh; }
                } catch (e) {}
                return { ww: ww, wh: wh };
            };
            // 结算卡底边（竖屏基准逻辑 y=460 = 卡中心 268 + 192）折成屏幕 CSS 坐标；布局还没算出来就按 312×600 基准估
            const cardBottomCss = (ww, wh) => {
                const L = globalThis.__wxLayout || null;
                if (L && L.scale > 0 && L.dpr > 0) return (L.oy + 460 * L.scale) / L.dpr;
                const sc = Math.min(ww / 312, wh / 600);
                return (wh - 600 * sc) / 2 + 460 * sc;
            };
            const place = () => {
                if (!ad) return false;
                const w = win();
                const h = ah || Math.round(w.ww * 0.35); // 20:7 横幅卡片：高 ≈ 宽 × 7/20
                const top = Math.round(w.wh - h - 4);
                if (top < cardBottomCss(w.ww, w.wh) + 4) return false; // 位子不够：宁可不放，绝不盖结算按钮
                try { ad.style.left = 0; ad.style.width = w.ww; ad.style.top = top; } catch (e) { return false; }
                return true;
            };
            const hide = () => {
                if (shown && ad) { try { ad.hide(); } catch (e) {} }
                shown = false;
            };
            cfg.hide = hide;
            const kill = () => { dead = true; cfg.enabled = false; hide(); };
            const ensure = () => {
                if (ad) return ad;
                try {
                    ad = wx.createCustomAd({ adUnitId: AD_UNIT_ID, adIntervals: 30, style: { left: 0, top: 0, width: 300 } });
                    if (typeof ad.onResize === 'function') ad.onResize((res) => { if (res && res.height) ah = res.height; if (shown) place(); });
                    ad.onError(kill);
                    if (typeof ad.onLoad === 'function') ad.onLoad(() => { if (shown) place(); });
                    // 玩家点了广告上的关闭：本次会话不再弹（尊重用户，不反复骚扰）
                    if (typeof ad.onClose === 'function') ad.onClose(kill);
                    if (typeof ad.onHide === 'function') ad.onHide(() => { shown = false; });
                } catch (e) { ad = null; }
                return ad;
            };
            if (typeof wx.onWindowResize === 'function') { try { wx.onWindowResize(() => { if (shown) place(); }); } catch (e) {} }
            globalThis.__mazeBanner = cfg;
            globalThis.__mazeBannerSync = (app) => {
                if (dead) return;
                // 仅竖屏结算页（与 drawOverlay 同口径：overlayFit() 非空=横屏结算卡缩放布局，不放）
                const want = !!(app && app.screen === 'playing' && app.game && (app.game.phase === 'dead' || app.game.phase === 'victory') && !app.generating && !overlayFit());
                if (!want) { hide(); return; }
                const a = ensure();
                if (!a) return;
                if (shown) return;
                if (!place()) return;
                shown = true;
                try {
                    const p = a.show();
                    if (p && typeof p.catch === 'function') p.catch(() => { shown = false; });
                } catch (e) { shown = false; }
            };
        })();
    })();
    // ②c 热启动来源记账（老泡儿 2026-12-28）：从分享卡片/朋友圈再次切回前台时 onShow 会带 query，同样记一笔
    try {
        if (typeof wx.onShow === 'function') {
            wx.onShow((res) => {
                const q = (res && res.query) || {};
                if (q.from) saveString('maze-hunter-launch-from', String(q.from) + (q.invite ? '&invite=' + String(q.invite) : ''));
                // 分享回到前台（老泡儿 2026-12-28）：先解冻对局；选 C：不再按分享复活，只解冻并保持暂停，玩家按「继续游戏」才开跑。
                // 局内分享时 beginSharePause 已把 screen 切到 paused，这里保持暂停。
                try {
                    endSharePause();
                } catch (e) {}
            });
        }
    } catch (e) {}
    // ⑥ 游戏圈入口（老泡儿 2026-12-28）：首页左下角原生绿色游戏圈按钮，进局/开弹层自动隐藏
    let gameClubBtn = null;
    let gameClubVisible = false;
    const clubState = { supported: typeof wx.createGameClubButton === 'function', created: false, state: 'none', showCount: 0, hideCount: 0, left: 0, top: 0, error: '' };
    const cssLayout = () => {
        let ww = 375, wh = 667;
        try {
            const wi = (typeof wx.getWindowInfo === 'function') ? wx.getWindowInfo() : (typeof wx.getSystemInfoSync === 'function' ? wx.getSystemInfoSync() : null);
            if (wi && wi.windowWidth) { ww = wi.windowWidth; wh = wi.windowHeight || wh; }
        } catch (e) {}
        const sc = Math.min(ww / 312, wh / 600);
        return { ww, wh, sc, ox: (ww - 312 * sc) / 2, oy: (wh - 600 * sc) / 2 };
    };
    const initGameClub = () => {
        if (gameClubBtn || typeof wx.createGameClubButton !== 'function') return;
        try {
            const L = cssLayout();
            const left = Math.round(L.ox + 10 * L.sc);
            const top = Math.round(L.oy + 530 * L.sc);
            gameClubBtn = wx.createGameClubButton({
                icon: 'green',
                style: { left: left, top: top, width: 56, height: 56 }
            });
            if (!gameClubBtn) { clubState.state = 'failed'; return; }
            clubState.created = true;
            clubState.left = left;
            clubState.top = top;
            if (typeof gameClubBtn.onError === 'function') gameClubBtn.onError((res) => { clubState.error = (res && res.errMsg) || 'error'; });
            if (typeof gameClubBtn.hide === 'function') gameClubBtn.hide();
            clubState.state = 'ready';
        } catch (e) {
            gameClubBtn = null;
            clubState.state = 'failed';
            clubState.error = (e && e.message) || 'init:error';
        }
    };
    const syncGameClub = () => {
        const app = globalThis.__mazeHunter;
        const want = !!(app && app.screen === 'home' && !app.homePanel);
        if (want === gameClubVisible) return;
        gameClubVisible = want;
        if (!gameClubBtn) return;
        try {
            if (want && typeof gameClubBtn.show === 'function') { gameClubBtn.show(); clubState.showCount++; }
            else if (!want && typeof gameClubBtn.hide === 'function') { gameClubBtn.hide(); clubState.hideCount++; }
        } catch (e) {}
    };
    initGameClub();
    // ⑦ 隐私授权三件套（老泡儿 2026-12-28）：启动查状态 → 点开始游戏/隐私指引时按需申请 → 可打开隐私保护指引
    //    同意/拒绝/不支持都不拦着玩，别把玩家挡门外
    const privacyState = { supported: false, needAuthorization: false, contractName: '', authorized: false, asked: false, result: '' };
    const initPrivacy = () => {
        if (typeof wx.getPrivacySetting !== 'function') return;
        try {
            wx.getPrivacySetting({
                success: (res) => {
                    privacyState.supported = true;
                    privacyState.needAuthorization = !!(res && res.needAuthorization);
                    privacyState.contractName = (res && res.privacyContractName) || '';
                    privacyState.authorized = !privacyState.needAuthorization;
                },
                fail: (err) => { privacyState.result = (err && err.errMsg) || 'getPrivacySetting:fail'; }
            });
        } catch (e) { privacyState.result = (e && e.message) || 'getPrivacySetting:error'; }
    };
    const askPrivacy = () => {
        if (typeof wx.requirePrivacyAuthorize !== 'function') return;
        try {
            wx.requirePrivacyAuthorize({
                success: () => { privacyState.needAuthorization = false; privacyState.authorized = true; privacyState.result = 'agree'; },
                fail: (err) => { privacyState.result = (err && err.errMsg) || 'disagree'; }
            });
        } catch (e) { privacyState.result = (e && e.message) || 'requirePrivacyAuthorize:error'; }
    };
    globalThis.__mazePrivacyOnGesture = () => {
        if (privacyState.asked || !privacyState.needAuthorization) return;
        privacyState.asked = true;
        askPrivacy();
    };
    globalThis.__mazePrivacyLinkTap = () => {
        if (privacyState.needAuthorization) { privacyState.asked = true; askPrivacy(); return; }
        if (typeof wx.openPrivacyContract === 'function') {
            try { wx.openPrivacyContract({ fail: () => {} }); } catch (e) {}
        }
    };
    initPrivacy();
    // ⑧ 好友榜云端最高分：破纪录就把本机最高分写进微信托管数据，开放数据域读好友数据排榜
    let cloudBest = -1;
    const syncCloudBest = (bestNow) => {
        if (!(bestNow > 0) || bestNow === cloudBest) return;
        cloudBest = bestNow;
        if (typeof wx.setUserCloudStorage !== 'function') return;
        try {
            wx.setUserCloudStorage({ KVDataList: [{ key: 'maze_hunter_score', value: String(bestNow) }], fail: () => {} });
        } catch (e) {}
    };
    // ⑨ 对局回放录制 + 结算页「分享回放」按钮（老泡儿 2026-12-28）
    //    wx.getGameRecorder 录屏（开局自动开录、暂停停录、回首页丢弃）；结算时 stop，录像 >= 2 秒才亮分享按钮
    // stopped=true 仅由 recorder.on('stop') 给出 >=2s 视频时长时置位：官方「stop 事件触发才表示已有录制好的视频」，
    // 不能用本地累计时长冒充有视频，否则分享时必报 22603 no recorded video（尤其过关立刻点分享回放）。
    const replayState = { supported: false, state: 'idle', duration: 0, ready: false, stopped: false, error: '', btnState: 'none', btnVisible: false, timeRange: null, bgm: 'assets/replay-bgm.mp3', query: 'from=replay', stopAt: 0, recordingSince: 0, recordedMs: 0, cbMs: 0, localMs: 0, started: false, evLog: '', errCode: 0, sdk: '' };
    let recorder = null, shareBtn = null, shareVisible = false, replayFailAt = 0;
    // 本地累计录制时长（ms）：暂停/继续分段累加，只作诊断上界，不用于判定有视频
    const replayLocalMs = (now) => (replayState.localMs || 0) + (replayState.recordingSince ? Math.max(0, (now || Date.now()) - replayState.recordingSince) : 0);
    // 2026-12-31 1.0.18：不传 duration（默认 7200s），避免会话累计时钟提前触顶导致无录像；evLog 记录事件流水便于真机排查
    const replayLog = (tag) => { replayState.evLog = ((replayState.evLog || '') + tag).slice(-40); };
    const replayErrOf = (e) => (e && (e.errCode || e.code || (e.error && e.error.code))) || 0;
    // 回放剪辑区间（单位 ms）：以 stop 回调 duration 为准，窗口 ≤56s、末尾留 0.5s 余量
    const replayClipRange = () => {
        const cb = replayState.cbMs || 0;
        const tu = replayState.recordedMs || 0;
        const loc = replayState.localMs || 0;
        let end;
        if (cb >= 2000) end = cb;
        else if (tu >= 2000) end = tu;
        else end = loc >= 2000 ? loc : (replayState.duration || 0);
        if (loc >= 2000 && end > loc) end = loc;
        end = Math.max(2000, Math.floor(end) - 500);
        return [[Math.max(0, end - 56000), end]];
    };
    const shareCfg = (score, range) => ({
        query: 'from=replay',
        bgm: 'assets/replay-bgm.mp3',
        timeRange: range || [[0, 2000]],
        title: { template: 'default.score', data: { score: score || 0 } },
        button: { template: 'default.enter' }
    });
    const initReplay = () => {
        if (typeof wx.getGameRecorder !== 'function') return;
        try {
            recorder = wx.getGameRecorder();
            if (!recorder) return;
            let ok = true;
            if (typeof recorder.isFrameSupported === 'function') {
                try { ok = !!recorder.isFrameSupported(); } catch (e) { ok = false; }
            }
            replayState.supported = ok;
            if (!ok) return;
            if (typeof recorder.on === 'function') {
                try {
                    const bi = (typeof wx.getAppBaseInfo === 'function') ? wx.getAppBaseInfo() : ((typeof wx.getSystemInfoSync === 'function') ? wx.getSystemInfoSync() : null);
                    replayState.sdk = (bi && bi.SDKVersion) || '';
                } catch (e) {}
                recorder.on('start', () => {
                    if (replayState.state === 'starting') replayState.state = 'recording';
                    replayState.started = true;
                    replayState.recordingSince = Date.now(); // 真正开始录制才起算本地时长
                    replayState.stopped = false;
                    replayState.ready = false;
                    replayLog('S');
                });
                recorder.on('pause', () => replayLog('P'));
                recorder.on('resume', () => replayLog('R'));
                recorder.on('abort', () => {
                    replayState.started = false;
                    replayState.stopped = false;
                    replayState.ready = false;
                    replayState.duration = 0;
                    replayLog('A');
                });
                recorder.on('timeUpdate', (res) => {
                    const t = res && typeof res.currentTime === 'number' ? res.currentTime : 0;
                    if (t > 0) replayState.recordedMs = Math.max(replayState.recordedMs || 0, Math.round(t * 1000));
                });
                recorder.on('stop', (res) => {
                    replayLog('X');
                    replayState.state = 'idle';
                    const localMs = replayLocalMs(Date.now());
                    const cbMs = (res && res.duration) || 0;
                    replayState.cbMs = cbMs;
                    replayState.localMs = localMs;
                    // 官方：stop 事件触发才表示已经产出录制好的视频，res.duration 为视频时长(ms)。
                    // 只有 stop 回调给出 >=2000ms 才允许分享；本地累计 / timeUpdate 不可作为「有视频」依据（22603 根因）。
                    replayState.duration = cbMs;
                    replayState.stopped = cbMs >= 2000;
                    replayState.ready = replayState.stopped;
                    // 每次 stop 都刷新一次剪辑区间（含未就绪的兜底路径：缺 duration 时按 timeUpdate/本地累计夹回），只作诊断/兜底，不代表有视频
                    replayState.timeRange = replayClipRange();
                    replayState.recordingSince = 0;
                    if (!replayState.stopped) {
                        replayState.errCode = cbMs ? 22643 : 22603;
                        replayState.error = cbMs ? 'time range too short' : 'no recorded video';
                    }
                });
                recorder.on('error', (res) => {
                    const code = replayErrOf(res);
                    replayLog('E' + code);
                    replayState.errCode = code;
                    replayState.error = (res && res.error && res.error.message) || (res && res.errMsg) || 'error';
                    replayState.state = 'idle';
                    replayState.stopped = false;
                    replayState.ready = false;
                    replayState.duration = 0;
                    replayFailAt = Date.now();
                });
            }
        } catch (e) { replayState.supported = false; replayState.error = (e && e.message) || 'init:error'; }
    };
    const initShareButton = () => {
        if (shareBtn || typeof wx.createGameRecorderShareButton !== 'function') return;
        try {
            const L = cssLayout();
            shareBtn = wx.createGameRecorderShareButton({
                style: {
                    left: Math.round(L.ww / 2 - 64),
                    top: Math.round(L.oy + 80 * L.sc),
                    height: 40,
                    fontSize: 17,
                    color: '#ffffff',
                    textAlign: 'center',
                    backgroundColor: '#0e8a78',
                    borderRadius: 12,
                    paddingLeft: 16,
                    paddingRight: 16
                },
                text: '分享回放',
                share: shareCfg(0)
            });
            if (!shareBtn) { replayState.btnState = 'failed'; return; }
            replayState.btnState = 'ready';
            if (typeof shareBtn.onTap === 'function') {
                shareBtn.onTap((res) => { if (res && res.error && res.error.message) replayState.error = res.error.message; });
            }
            if (typeof shareBtn.hide === 'function') shareBtn.hide();
        } catch (e) {
            shareBtn = null;
            replayState.btnState = 'failed';
            replayState.error = (e && e.message) || 'shareBtn:error';
        }
    };
    const refreshShareBtn = (score) => {
        if (!shareBtn) return;
        try {
            const dur = replayState.duration || 0;
            if (dur < 2000) return;
            const range = replayClipRange(); // 以 stop 回调 duration 为准，窗口 ≤56s、至少 2s（22603/22633/22643 一并兜住）
            replayState.timeRange = range;
            shareBtn.share = shareCfg(score, range);
        } catch (e) {}
    };
    const refreshShareText = () => {
        if (!shareBtn) return;
        try {
            const want = (typeof t === 'function') ? t('replayShare') : '';
            if (want && shareBtn.text !== want) shareBtn.text = want;
        } catch (e) {}
    };
    initReplay();
    initShareButton();
    // 分享回放点击桥（2026-12-31）：touchstart 只 arm，boot 的 surface.onTouchEnd 同步 flush 才调 wx.operateGameRecorderVideo
    let replayShareArmedAt = 0;
    globalThis.__mazeReplayShareArm = () => { replayShareArmedAt = Date.now(); };
    globalThis.__mazeReplayShareFlush = () => {
        if (!replayShareArmedAt) return;
        const at = replayShareArmedAt;
        replayShareArmedAt = 0;
        if (Date.now() - at > 5000) return;
        const app = globalThis.__mazeHunter;
        // 必须等 recorder.on('stop') 确认产出 >=2s 视频才允许分享，避免 22603 no recorded video
        if (!app || !app.replayShareReady || !replayState.stopped || !replayState.ready) return;
        if (typeof wx.operateGameRecorderVideo !== 'function') return;
        try {
            wx.operateGameRecorderVideo({
                title: '蛟龙大战 · 第 ' + app.level + ' 关的精彩回放',
                query: 'from=replay',
                bgm: 'assets/replay-bgm.mp3',
                timeRange: replayClipRange(),
                success: () => { replayState.error = ''; },
                fail: (err) => {
                    const code = (err && (err.errCode || (err.error && err.error.code))) || 0;
                    const em = (err && (err.errMsg || (err.error && err.error.message))) || 'fail';
                    replayState.error = (code ? '[' + code + '] ' : '') + em;
                    try {
                        if (typeof wx.showModal === 'function') wx.showModal({ title: '分享回放失败', content: String(replayState.error).slice(0, 140), showCancel: false });
                        else if (typeof wx.showToast === 'function') wx.showToast({ title: '分享失败:' + String(em).slice(0, 30), icon: 'none', duration: 2400 });
                    } catch (e) {}
                }
            });
        } catch (e) {
            replayState.error = (e && e.message) || 'exception';
            try { if (typeof wx.showToast === 'function') wx.showToast({ title: '分享出错', icon: 'none', duration: 2000 }); } catch (e2) {}
        }
    };
    // ⑩ 续命 / 激励视频开关（2027-01-01 老泡儿开通流量主）：由构建脚本顶部 AD_UNITS.reward 是否填了广告位决定；
    //    留空则 __mazeAd.enabled=false → 续命入口/过关 +1 命按钮都不出现，走「广告暂未开放」兜底。
    globalThis.MAZE_REVIVE_BY_AD = !!(globalThis.__mazeAd && globalThis.__mazeAd.enabled === true);
    globalThis.MAZE_REWARD_AD_ON = !!(globalThis.__mazeAd && globalThis.__mazeAd.enabled === true);
    // 分享期间暂停对局（老泡儿 2026-12-28 实测：分享面板开着游戏还在跑，回来人已经死了）：
    // 右上角菜单/朋友圈分享 → 面板拉起期间冻结对局，回来按「继续游戏」才开跑（选 C：不再触发复活）
    const beginSharePause = () => {
        const app = globalThis.__mazeHunter;
        if (!app) return;
        app.sharePending = true;
        app.sharePendingAt = Date.now();
        try {
            if (app.screen === 'playing' && app.game && app.game.phase === 'playing') app.setScreen('paused');
        } catch (e) {}
    };
    const endSharePause = () => {
        const app = globalThis.__mazeHunter;
        if (app) app.sharePending = false;
    };
    // ⑪ 订阅消息（老泡儿 2026-12-28）：MP 后台「版本更新提醒」一次性订阅模板
    //    模板字段：版本号 character_string1 / 更新内容 thing7 / 更新日期 date3 / 更新时间 time4 / 温馨提示 thing5
    //    客户端只在玩家点首页「新版本提醒」时申请订阅；真正下发消息需服务端或云开发拿 openid 调 subscribeMessage.send
    const SUBSCRIBE_TMPL_ID = 'U7IDMYTysDtvHHNhcpGevAb1F3HBcReHtf4ae4blsYE';
    // 云端登记地址（老泡儿 2026-12-29）：CloudBase 云函数 subscribe 的 HTTP 网关路由，换 openid 入库 maze_subscriptions
    const SUBSCRIBE_API = 'https://central-tarsier-d0f203jsb0a65553-1315625949.ap-shanghai.app.tcloudbase.com/subscribe';
    const subscribeState = { tmplId: SUBSCRIBE_TMPL_ID, supported: typeof wx.requestSubscribeMessage === 'function', accepted: false, asked: false, count: 0, result: '', lastAt: 0, registered: '' };
    try { if (typeof loadString === 'function' && loadString('maze-hunter-subscribed') === 'on') subscribeState.accepted = true; } catch (e) {}
    globalThis.__mazeSubscribeAvailable = () => !!(subscribeState.supported && SUBSCRIBE_TMPL_ID);
    globalThis.__mazeSubscribeAccepted = () => subscribeState.accepted;
    globalThis.__mazeSubscribe = (cb) => {
        const done = (ok, why) => { if (typeof cb === 'function') cb(ok, why); };
        if (!subscribeState.supported || !SUBSCRIBE_TMPL_ID) { subscribeState.result = 'unsupported'; done(false, 'unsupported'); return; }
        try {
            wx.requestSubscribeMessage({
                tmplIds: [SUBSCRIBE_TMPL_ID],
                success: (res) => {
                    const r = res && res[SUBSCRIBE_TMPL_ID];
                    subscribeState.asked = true;
                    subscribeState.result = r || 'unknown';
                    if (r === 'accept') {
                        subscribeState.accepted = true;
                        subscribeState.count++;
                        subscribeState.lastAt = Date.now();
                        try { if (typeof saveString === 'function') saveString('maze-hunter-subscribed', 'on'); } catch (e) {}
                        // 老泡儿 2026-12-29：订阅成功后 wx.login 拿 code 报给云函数，换 openid 入库，供新版本 subscribeMessage.send 下发
                        if (SUBSCRIBE_API && typeof wx.login === 'function' && typeof wx.request === 'function') {
                            subscribeState.registered = 'pending';
                            try {
                                wx.login({
                                    success: (lr) => {
                                        const code = lr && lr.code;
                                        if (!code) { subscribeState.registered = 'no-code'; return; }
                                        try {
                                            wx.request({
                                                url: SUBSCRIBE_API,
                                                method: 'POST',
                                                header: { 'content-type': 'application/json' },
                                                data: { action: 'register', code: code, tmplId: SUBSCRIBE_TMPL_ID, ver: '1.0.5', page: '' },
                                                success: (res) => { subscribeState.registered = (res && res.statusCode === 200 && res.data && res.data.ok) ? 'ok' : ('fail:' + (res && res.statusCode)); },
                                                fail: (err) => { subscribeState.registered = 'fail:' + ((err && err.errMsg) || ''); }
                                            });
                                        } catch (e) { subscribeState.registered = 'error'; }
                                    },
                                    fail: () => { subscribeState.registered = 'login-fail'; }
                                });
                            } catch (e) { subscribeState.registered = 'error'; }
                        } else { subscribeState.registered = 'skip'; }
                        done(true, 'accept');
                    } else {
                        done(false, r === 'reject' ? 'reject' : (r || 'fail'));
                    }
                },
                fail: (err) => {
                    const em = (err && err.errMsg) || 'fail';
                    subscribeState.asked = true;
                    subscribeState.result = em;
                    const low = String(em).toLowerCase();
                    if (low.indexOf('cancel') >= 0 || low.indexOf('deny') >= 0 || low.indexOf('reject') >= 0) { done(false, 'reject'); return; }
                    try { console.warn('[subscribe] requestSubscribeMessage fail:', em); } catch (e) {}
                    done(false, em);
                }
            });
        } catch (e) { subscribeState.result = (e && e.message) || 'error'; try { console.warn('[subscribe] exception:', subscribeState.result); } catch (e2) {} done(false, subscribeState.result); }
    };
    // ⑪b 订阅手势桥（老泡儿 2026-12-29 真机踩坑）：小游戏端 wx.requestSubscribeMessage 只认「用户点击的 touchend 同步栈」，
    //     在 touchstart 里调会被微信直接拒：requestSubscribeMessage:fail require user interaction。
    //     touchstart 命中订阅热区时只 arm 记一笔；boot 的 surface.onTouchEnd 回调里同步 flush，才真正调 requestSubscribeMessage。
    let subscribeArmedAt = 0;
    subscribeState.armed = false;
    globalThis.__mazeSubscribeArm = () => { subscribeState.armed = true; subscribeArmedAt = Date.now(); };
    globalThis.__mazeSubscribeFlush = () => {
        if (!subscribeState.armed) return;
        subscribeState.armed = false;
        // 按住不放超过 5 秒才算过期，别在之后的无关点击里误弹订阅窗
        if (Date.now() - subscribeArmedAt > 5000) return;
        if (typeof globalThis.__mazeSubscribe !== 'function') return;
        globalThis.__mazeSubscribe((ok, why) => {
            try {
                if (typeof wx !== 'undefined' && typeof wx.showToast === 'function') {
                    const detail = (!ok && why && why !== 'reject') ? String(why).replace(/^requestSubscribeMessage:fail */i, '').slice(0, 50) : '';
                    const msg = ok ? t('subscribeOk') : (why === 'reject' ? t('subscribeDeclined') : t('subscribeFail') + (detail ? '：' + detail : ''));
                    wx.showToast({ title: String(msg).slice(0, 80), icon: 'none', duration: ok ? 2000 : 2600 });
                }
            } catch (e) {}
        });
    };
    // 每帧状态同步（主循环 render 前调用）：游戏圈按钮显隐、屏幕常亮、扣命轻震、最高分上云、回放开录/停录/分享按钮
    const wxTickState = { keepScreen: false, lastLives: -1 };
    globalThis.__mazeWechatTick = () => {
        const app = globalThis.__mazeHunter;
        if (!app) return;
        syncGameClub();
        // 屏幕常亮：局内（含暂停/结算）常亮，回首页关掉
        const wantKeep = app.screen === 'playing' || app.screen === 'paused';
        if (wantKeep !== wxTickState.keepScreen) {
            wxTickState.keepScreen = wantKeep;
            try { if (typeof wx.setKeepScreenOn === 'function') wx.setKeepScreenOn({ keepScreenOn: wantKeep }); } catch (e) {}
        }
        // 扣命轻震：只在战斗中命数减少那一下
        const lives = app.game && app.game.lives;
        if (typeof lives === 'number') {
            if (app.screen === 'playing' && wxTickState.lastLives >= 0 && lives < wxTickState.lastLives) {
                try { if (typeof wx.vibrateShort === 'function') wx.vibrateShort({ type: 'medium' }); } catch (e) {}
            }
            wxTickState.lastLives = lives;
        }
        // 好友榜：本机最高分同步到微信托管数据
        syncCloudBest((app.hud && app.hud.best) || 0);
        // 回放录制状态机
        if (replayState.supported && recorder) {
            const phase = app.game && app.game.phase;
            const over = app.screen === 'playing' && (phase === 'victory' || phase === 'dead');
            const playing = app.screen === 'playing' && !over;
            const now = Date.now();
            if (replayState.state === 'stopping' && now - (replayState.stopAt || 0) > 3000) {
                replayState.state = 'idle';
                replayFailAt = now;
            }
            try {
                if (playing && replayState.state === 'idle' && now - replayFailAt > 3000) {
                    replayState.state = 'starting';
                    replayState.ready = false;
                    replayState.stopped = false;
                    replayState.duration = 0;
                    replayState.recordedMs = 0;
                    replayState.cbMs = 0;
                    replayState.localMs = 0;
                    replayState.started = false;
                    replayState.recordingSince = now;
                    replayLog('s');
                    // 不传 duration（默认 7200 秒）：避免会话累计时钟提前触顶导致无录像
                    const p = recorder.start();
                    if (p && typeof p.catch === 'function') p.catch((e) => { replayState.errCode = replayErrOf(e); replayLog('!' + replayState.errCode); replayState.state = 'idle'; replayFailAt = Date.now(); });
                } else if (playing && replayState.state === 'paused') {
                    replayState.state = 'recording';
                    replayState.recordingSince = now;
                    replayLog('r');
                    const p2 = recorder.resume();
                    if (p2 && typeof p2.catch === 'function') p2.catch((e) => { replayState.errCode = replayErrOf(e); replayLog('!' + replayState.errCode); });
                } else if (app.screen === 'paused' && (replayState.state === 'recording' || replayState.state === 'starting')) {
                    replayState.state = 'paused';
                    replayState.localMs = replayLocalMs(now);
                    replayState.recordingSince = 0;
                    replayLog('p');
                    const p3 = recorder.pause();
                    if (p3 && typeof p3.catch === 'function') p3.catch((e) => { replayState.errCode = replayErrOf(e); replayLog('!' + replayState.errCode); });
                } else if (over && (replayState.state === 'recording' || replayState.state === 'paused' || replayState.state === 'starting')) {
                    // 未真正收到 on('start') 就结算：abort 而不是 stop，避免 22503 + 无录像
                    if (!replayState.started) {
                        replayState.state = 'idle';
                        replayState.ready = false;
                        replayState.stopped = false;
                        replayState.duration = 0;
                        replayLog('a');
                        if (typeof recorder.abort === 'function') recorder.abort();
                    } else {
                        replayState.state = 'stopping';
                        replayState.stopAt = now;
                        replayLog('x');
                        const p4 = recorder.stop();
                        // 本地累计只记诊断上界，绝不据此提前置 ready（22603 根因）
                        if (replayState.recordingSince) {
                            replayState.localMs = replayLocalMs(now);
                            replayState.recordingSince = 0;
                        }
                        if (p4 && typeof p4.catch === 'function') p4.catch((e) => { replayState.errCode = replayErrOf(e); replayLog('!' + replayState.errCode); replayState.state = 'idle'; replayState.stopped = false; replayState.ready = false; replayFailAt = Date.now(); });
                    }
                } else if (app.screen === 'home' && (replayState.state === 'recording' || replayState.state === 'paused' || replayState.state === 'starting')) {
                    replayState.state = 'idle';
                    replayState.ready = false;
                    replayState.stopped = false;
                    replayState.duration = 0;
                    replayState.recordedMs = 0;
                    replayState.cbMs = 0;
                    replayState.localMs = 0;
                    replayState.recordingSince = 0;
                    replayState.started = false;
                    replayLog('a');
                    if (typeof recorder.abort === 'function') recorder.abort();
                }
            } catch (e) { replayState.state = 'idle'; replayFailAt = Date.now(); }
        }
        // 「分享回放」按钮：只在 stop 事件确认产出 >=2s 视频后的胜利/阵亡结算页显示
        const phase2 = app.game && app.game.phase;
        const overPage = app.screen === 'playing' && (phase2 === 'victory' || phase2 === 'dead');
        const hasOpVideo = typeof wx.operateGameRecorderVideo === 'function';
        app.replayShareReady = !!(overPage && replayState.stopped && replayState.ready && hasOpVideo);
        app.replayDiag = 'RP s' + (replayState.supported ? 1 : 0) + ' r' + (replayState.ready ? 1 : 0) + ' st' + (replayState.stopped ? 1 : 0) + ' l' + Math.round((replayState.localMs || 0) / 100) / 10 + ' c' + Math.round((replayState.cbMs || 0) / 100) / 10 + ' t' + Math.round((replayState.recordedMs || 0) / 100) / 10 + ' o' + (hasOpVideo ? 1 : 0) + ' g' + Math.round(replayClipRange()[0][0] / 1000) + '-' + Math.round(replayClipRange()[0][1] / 1000) + ' h:' + (replayState.evLog || '-') + ' e' + (replayState.errCode || 0) + ' v' + (replayState.sdk || '?') + ' ' + (replayState.error || '').slice(0, 24);
        const wantShare = !!(overPage && replayState.stopped && replayState.ready && !hasOpVideo);
        if (wantShare || app.replayShareReady) {
            refreshShareBtn((app.hud && app.hud.best) || 0);
            refreshShareText();
        }
        if (wantShare !== shareVisible) {
            shareVisible = wantShare;
            replayState.btnVisible = wantShare;
            if (shareBtn) {
                try {
                    if (wantShare && typeof shareBtn.show === 'function') shareBtn.show();
                    else if (!wantShare && typeof shareBtn.hide === 'function') shareBtn.hide();
                } catch (e) {}
            }
        }
    };
    // 冒烟测试探针（只暴露状态，不参与玩法）
    globalThis.__mazeWechat = {
        club: clubState,
        privacy: privacyState,
        replay: replayState,
        // 选 C（2026-12-29）：分享复活已下线，revive 探针保留为 null（不再暴露 reviveState）；
        // 流量主开通后回填看广告续命时可在此恢复。
        revive: null,
        subscribe: subscribeState,
        get gameClubBtn() { return gameClubBtn; },
        get shareBtn() { return shareBtn; },
        get recorder() { return recorder; },
        get cloudBest() { return cloudBest; },
        get keepScreenOn() { return wxTickState.keepScreen; },
        initGameClub: initGameClub,
        initPrivacy: initPrivacy,
        initReplay: initReplay,
        initShareButton: initShareButton,
        cssLayout: cssLayout
    };
}`;
    if (js.indexOf(beforeBootAnchor) >= 0) js = js.replace(beforeBootAnchor, () => wxCommon + '\n' + beforeBootAnchor);
    else if (js.indexOf(beforeBootLf) >= 0) js = js.replace(beforeBootLf, () => wxCommon + '\n' + beforeBootLf);
    else die('上架通用件：before-boot 锚点未找到');
}

// 4y4. 续命路径（老泡儿选 C，2026-12-29）：下线分享复活入口，保留看广告续命代码原样（__mazeAd / MAZE_REVIVE_BY_AD / AD_UNIT_ID），
//      流量主开通后回填 AD_UNIT_ID + MAZE_REVIVE_BY_AD=true 即切回。不再触碰 wx.shareAppMessage / 分享文案。
{
    const adCallOld = "            const ad = globalThis.__mazeAd;\r\n            if (ad && typeof ad.show === 'function') ad.show(grant);\r\n            else { setBanner(t('adSoon')); done(false); }";
    const adCallOldLf = adCallOld.replace(/\r\n/g, '\n');
    const adCallNew = [
        "            // 续命：看广告续命（2027-01-01 流量主）：完整看完广告（isEnded）才复活，没看完给提示不发奖；广告位留空走 adSoon 兜底",
        "            if (globalThis.MAZE_REVIVE_BY_AD === true && globalThis.__mazeAd && typeof globalThis.__mazeAd.show === 'function') {",
        "                globalThis.__mazeAd.show((ok) => { if (ok) grant(); else { setBanner(t('adNotFinished')); done(false); } });",
        "            } else { setBanner(t('adSoon')); done(false); }",
    ].join('\r\n');
    if (js.includes(adCallOld)) js = js.replace(adCallOld, () => adCallNew);
    else if (js.includes(adCallOldLf)) js = js.replace(adCallOldLf, () => adCallNew.replace(/\r\n/g, '\n'));
    else die('续命：provideRevive 广告调用锚点未找到');
    // 文案：不再含「分享得复活」的违规表述；adSoon 只告知广告暂未开放（老泡儿选 C，分享复活已下线）
    // reviveLeft/reviveOk/reviveLimit/reviveReady/reviveReadyTip 已清空（web 真源 I18N 也已清空）
    const reviveI18n = [
        ["reviveAd: '看广告续命'", "reviveAd: '看广告续命'"],
        ["adSoon: '广告暂未开放'", "adSoon: '广告暂未开放'"],
        ["reviveAd: 'Watch Ad +1 Life'", "reviveAd: 'Watch Ad +1 Life'"],
        ["adSoon: 'Ads not available yet'", "adSoon: 'Ads not available yet'"],
        // 选 C：清空分享复活专属文案（reviveReady/reviveReadyTip），只保留看广告续命文案
        ["reviveReady: '点此复活'", "reviveReady: ''"],
        ["reviveReadyTip: '分享完成！点「点此复活」再战'", "reviveReadyTip: ''"],
        ["reviveReady: 'Tap to Revive'", "reviveReady: ''"],
        ["reviveReadyTip: 'Shared! Tap \"Tap to Revive\" to continue'", "reviveReadyTip: ''"],
    ];
    for (const [a, b] of reviveI18n) {
        if (!js.includes(a)) die('续命：文案锚点未找到：' + a);
        js = js.split(a).join(b);
    }
}

// 4y5. 过关看广告 → 下一关连发 5 发子弹（2027-01-02 老泡儿：把原来的「看广告 +1 命」改成这个）：
//      给 app 补 provideAdBurst，接在 provideRevive 后面（同一个 app 对象字面量里）。
//      只在过关结算页（非第 5 关）出现；完整看完激励视频才置 app.adBurstNext = true（下一关开始生效，见 4y6），没看完/拉不到不发奖。
{
    const anchorCrlf = "            } else { setBanner(t('adSoon')); done(false); }\r\n        },\r\n    };\r\n    // 本地联调：";
    const anchorLf = anchorCrlf.replace(/\r\n/g, '\n');
    const adBurstSrc = [
        "            } else { setBanner(t('adSoon')); done(false); }",
        "        },",
        "        // 过关看广告 → 下一关连发 5 发子弹（2027-01-02 老泡儿）：只在过关结算页且不是第 5 关出现；",
        "        // 完整看完广告才置 adBurstNext=true，下一关 startLevel 给新局 burstMax=5（在场子弹上限 2→5，0.1s 间隔不变）；没看完/拉不到不发奖。",
        "        provideAdBurst: (done) => {",
        "            const g = app.game;",
        "            if (!g || g.phase !== 'victory' || app.level >= LEVELS.length || app.adBurstNext) { done && done(false); return; }",
        "            const ad = globalThis.__mazeAd;",
        "            if (globalThis.MAZE_REWARD_AD_ON !== true || !ad || typeof ad.show !== 'function') { setBanner(t('adSoon')); done && done(false); return; }",
        "            ad.show((ok) => {",
        "                if (!ok) { setBanner(t('adNotFinished')); done && done(false); return; }",
        "                if (!app.game || app.game.phase !== 'victory' || app.level >= LEVELS.length) { done && done(false); return; } // 看广告期间已离开结算页：不白给",
        "                app.adBurstNext = true;",
        "                setBanner(t('adBurstOk'));",
        "                done && done(true);",
        "            });",
        "        },",
        "    };",
        "    // 本地联调：",
    ].join('\r\n');
    if (js.includes(anchorCrlf)) js = js.replace(anchorCrlf, () => adBurstSrc);
    else if (js.includes(anchorLf)) js = js.replace(anchorLf, () => adBurstSrc.replace(/\r\n/g, '\n'));
    else die('过关连发5发：provideRevive 尾部锚点未找到');
}

// 4y6. 连发 5 发能力生效/失效（2027-01-02 老泡儿）：adBurstNext 只在「过关进下一关」那一下兑现，给新局 burstMax=5，只保这一关。
//      - 过关 carry（非 keepRun）且 adBurstNext：新局 burstMax=5，随即清 adBurstNext（只保下一关）
//      - N 键换图 keepRun：沿用当关 burstMax（同关换图不丢能力）
//      - 死亡重开 / 重玩游戏 resetRunCounters：清 adBurstNext（能力不跨局）
{
    const carryAnchor = "        const carry = keepRun || (app.game && app.game.phase === 'victory');\r\n";
    const carryCount = js.split(carryAnchor).length - 1;
    if (carryCount !== 1) die('连发5发：startLevel carry 锚点应为 1，实为 ' + carryCount);
    js = js.replace(carryAnchor, () => carryAnchor + "        const carryBurst = (keepRun && app.game && app.game.burstMax) ? app.game.burstMax : 0; // 连发 5 发能力只在当关有效；N 键换图（keepRun）沿用当关\r\n");

    // 注意：4c9 点击导航已在 startLevel 的 makeGame 后插了一行 app.navGuide = null;（锚点必须带上它）
    const mkAnchor = "        app.game = makeGame();\r\n        app.navGuide = null;\r\n        // 头命库存跨局持久：过关新局从全局 bankedHeadLives 恢复，不清零（旧 bug：后台发2颗，重开显示头x0）";
    const mkCount = js.split(mkAnchor).length - 1;
    if (mkCount !== 1) die('连发5发：startLevel makeGame 锚点应为 1，实为 ' + mkCount);
    const mkNew = "        app.game = makeGame();\r\n" +
        "        // 连发 5 发能力（2027-01-02）：N 键换图沿用当关；过关进下一关时把看广告领的 adBurstNext 兑现成 burstMax=5，并清标记（只保这一关）\r\n" +
        "        if (carryBurst > 0) app.game.burstMax = carryBurst;\r\n" +
        "        else if (!keepRun && carry && app.adBurstNext) { app.game.burstMax = 5; app.adBurstNext = false; }\r\n" +
        "        app.navGuide = null;\r\n" +
        "        // 头命库存跨局持久：过关新局从全局 bankedHeadLives 恢复，不清零（旧 bug：后台发2颗，重开显示头x0）";
    js = js.replace(mkAnchor, () => mkNew);

    const resetAnchor = "        reviveUsed = 0; // 续命次数每轮重开清零\r\n";
    const resetCount = js.split(resetAnchor).length - 1;
    if (resetCount !== 1) die('连发5发：resetRunCounters 锚点应为 1，实为 ' + resetCount);
    js = js.replace(resetAnchor, () => resetAnchor + "        app.adBurstNext = false; // 过关看广告领的「下一关连发 5 发」：死亡重开/重玩游戏清零\r\n");
}

// 4z. 真机基础库兼容：ES2019 optional catch binding（catch {}）在部分旧 JSCore 上解析即崩，
//     全部注入/替换完成后统一降级为 catch (e) {}；放最末尾避免碰前面替换锚点。
js = js.replace(/catch \s*\{/g, 'catch (e) {');

// ============================================================
// 8. 左手玩家：触摸命中 / 摇杆中心 / 半屏转向随左右手互换
//    这段触摸逻辑来自网页真源（未被前面替换），构建层单点替换，不动真源文件。
// ============================================================
{
    const beforeTouch = js;
    js = js.replace(
        "const inJoystick = (x, y) => Math.hypot(x - JOYSTICK.x, y - JOYSTICK.y) <= JOYSTICK.r + 12;",
        "const inJoystick = (x, y) => {\r\n" +
        "        const S = ctrlLayout().stick;\r\n" +
        "        return Math.hypot(x - S.x, y - S.y) <= JOYSTICK.r + 12;\r\n" +
        "    };");
    js = js.replace(
        "const inFire = (x, y) => x > VIEW_W - 100 && y > VIEW_H - 128;",
        "const inFire = (x, y) => {\r\n" +
        "        const L = ctrlLayout();\r\n" +
        "        if (L.wide) return Math.hypot(x - L.fire.x, y - L.fire.y) <= 40;\r\n" +
        "        return LEFT_HAND ? (x < 100 && y > VIEW_H - 128) : (x > VIEW_W - 100 && y > VIEW_H - 128);\r\n" +
        "    };");
    js = js.replace(
        "const dx = x - JOYSTICK.x;\n            const dy = y - JOYSTICK.y;",
        "const S = ctrlLayout().stick;\n            const dx = x - S.x;\n            const dy = y - S.y;");
    js = js.replace(
        "if (x < VIEW_W * 0.6 && touchId < 0) {",
        "// 宽窗口：画面外侧留白只放摇杆/开火，按在留白空白处不启动滑动转向\r\n" +
        "        const _wide = ctrlLayout().wide;\r\n" +
        "        if ((_wide && (x < 0 || x > VIEW_W))) return;\r\n" +
        "        if ((LEFT_HAND ? x > VIEW_W * 0.4 : x < VIEW_W * 0.6) && touchId < 0) {");
    if (js === beforeTouch) die('左手玩家：触摸段锚点未找到（inJoystick/inFire/半屏）');
}
// ============================================================
// 8b. 虚拟摇杆周围加「屏幕点击遮罩」（老泡儿 2027-01-01 真机反馈）
//     现象：按住虚拟摇杆推角色时，摇杆行程有限，手指会滑到地图区上，被当成「点地图到目标」，
//           一设 app.navGuide 就顺着路径自动走，摇杆操控当场断掉。
//     根因两条：
//       ① 微信 surface 的 onTouchStart 遍历 e.touches（当前所有活动触点），把「早就按住的那根手指」
//          此刻的位置也当成一次新按下派发给了点击分发 —— 它拖到地图上就等于点了地图；
//       ② 摇杆命中只有 r+12，手指一出圈，没有任何东西接住它（点击分发先跑、摇杆后判）。
//     修法（三条，都在构建层做，网页真源不动）：
//       ① touchstart 只派发 e.changedTouches（本次新按下的触点），并把 identifier 一并交给 tap 回调；
//       ② 摇杆周围加一圈屏幕点击遮罩 inStickMask（摇杆本体 r 再外扩 34px）：圈内按下先归摇杆，
//          既不进点击分发（不点地图、不误点开火），也不启动半屏滑动转向；
//       ③ 摇杆那根手指的点击一律吞掉；正在推摇杆时落在遮罩圈里的点也吞掉。
//     竖屏摇杆在底栏（地图下沿外 64px），遮罩上沿压进地图约 16px，正好接住手指滑出圈那一下。
//     宽窗口（横屏/PC 留白）遮罩跟着 ctrlLayout().stick 走，左右手也自动跟着换边。
// ============================================================
{
    // 本段按 LF 锚点写（后面 9/10 段本来也先把 CRLF 归一成 LF，这里提前归一不影响）
    js = js.replace(/\r\n/g, '\n');
    // ① surface：只派发本次新按下的触点（老基础库/测试桩没给 changedTouches 时回落 e.touches）
    const surfOld = 'wx.onTouchStart((e) => {\n        for (const t of e.touches) {';
    const surfNew = 'wx.onTouchStart((e) => {\n' +
        '        // 只派发本次新按下的触点：e.touches 里还带着已按住的手指（正在推摇杆那根），\n' +
        '        // 逐个当「新按下」派发点击，就会在手指拖进地图时被当成点地图寻路（老泡儿 2027-01-01 真机）。\n' +
        '        const newly = (e && e.changedTouches) || (e && e.touches) || [];\n' +
        '        for (const t of newly) {';
    if (js.indexOf(surfOld) < 0) die('摇杆遮罩：微信 surface touchstart 锚点未找到');
    js = js.replace(surfOld, surfNew);

    // tap 回调补 identifier 第三参（老调用方只认 x,y，多的参数不影响）
    const tapCallOld = 'for (const h of tapHandlers) if (h(toX(t.clientX), toY(t.clientY))) tapped = true;';
    if (js.indexOf(tapCallOld) < 0) die('摇杆遮罩：tap 派发锚点未找到');
    js = js.replace(tapCallOld, 'for (const h of tapHandlers) if (h(toX(t.clientX), toY(t.clientY), t.identifier)) tapped = true;');

    // ② 遮罩定义 + handleTap 里挡一道：见上面 tap 分发模板（4c9 的 handleTapNew）。
    //    这里只做自检，防以后有人把那段模板改回去。
    if (js.indexOf('const inStickMask = (x, y) => {') < 0) die('摇杆遮罩：handleTap 里的遮罩定义丢失（检查 4c9 handleTapNew）');

    // ③ touchstart：遮罩圈内的按下先归摇杆，别掉进点击分发/半屏滑动
    const startOld = '    surface.onTouchStart((id, x, y) => {\n' +
        '        sfx.unlock();\n' +
        '        if (handleTap(x, y))\n' +
        '            return;\n' +
        '        if (inJoystick(x, y) && control.joyId < 0) {';
    const startNew = '    surface.onTouchStart((id, x, y) => {\n' +
        '        sfx.unlock();\n' +
        '        // 摇杆遮罩：圈内按下先归摇杆（比摇杆本体大一圈，手抖按偏也不误触地图/开火）\n' +
        '        if (inStickMask(x, y)) {\n' +
        '            if (control.joyId < 0) {\n' +
        '                control.joyId = id;\n' +
        '                control.joyX = 0;\n' +
        '                control.joyY = 0;\n' +
        '            }\n' +
        '            return;\n' +
        '        }\n' +
        '        if (handleTap(x, y))\n' +
        '            return;\n' +
        '        if (inJoystick(x, y) && control.joyId < 0) {';
    if (js.indexOf(startOld) < 0) die('摇杆遮罩：boot onTouchStart 锚点未找到');
    js = js.replace(startOld, startNew);
}
// ============================================================
// 8c. 结算页底部横幅同步（2027-01-01 流量主广告版，2027-01-02 改原生模板 createCustomAd）：
//     render() 每帧开头调一次 __mazeBannerSync(app)，只在竖屏结算页（dead/victory）显示，
//     进局/首页/弹层/横屏一律隐藏；广告实例与贴底定位在 wxCommon ⑤-c。
//     广告位留空时 __mazeBannerSync 是空函数，这里白调一下不做事。
// ============================================================
{
    const renderHeadOld = 'function render(ctx, app, options = {}) {\n    var _a, _b;\n    const { game, hud } = app;';
    const renderHeadNew = 'function render(ctx, app, options = {}) {\n    var _a, _b;\n    if (typeof globalThis.__mazeBannerSync === \'function\') globalThis.__mazeBannerSync(app);\n    const { game, hud } = app;';
    if (js.indexOf(renderHeadOld) < 0) die('Banner 同步：render 函数头锚点未找到');
    js = js.replace(renderHeadOld, renderHeadNew);
}
// ============================================================
// 9. 横屏专属布局回填（老泡儿 2026-12-28 截图定稿 / 2026-12-29 回填构建脚本）
//    这段是此前直接改在 game.js 里、没同步进构建脚本的横屏改动（提交 2857fad / 604e3ee /
//    bc79498 / f61d2b9 等，及同批直改的小修补）：按「旧片段 → 新片段」逐条唯一替换，
//    跑完构建脚本重出的 game.js 与 05_WeixinGame 仓 HEAD(f61d2b9) 的 game.js 逐字节一致。
//    竖屏定稿零改动：所有横屏分支都以 HUD_TOP===0 / sideLayout() 为门槛，竖屏走原路径。
//    以后改横屏布局：改这里或改网页真源后重跑构建，别再只改 game.js。
// ============================================================
{
    js = js.replace(/\r\n/g, '\n');
    const BACKFILL = [
    {"old":"        subscribeEntry: '新版本提醒', subscribedEntry: '已订阅更新', subscribeOk: '订阅成功，有新版本会提醒您', subscribeDeclined: '已取消订阅', subscribeFail: '订阅未成功，稍后再试',\n        keyMove: 'WASD', keyFire: '空格', keyPause: 'P / Esc',\n    },\n","new":"        subscribeEntry: '新版本提醒', subscribedEntry: '已订阅更新', subscribeOk: '订阅成功，有新版本会提醒您', subscribeDeclined: '已取消订阅', subscribeFail: '订阅未成功，稍后再试',\n    },\n"},
    {"old":"        subscribeEntry: 'Update Alerts', subscribedEntry: 'Subscribed', subscribeOk: 'Subscribed! We will alert you on new versions', subscribeDeclined: 'Subscription declined', subscribeFail: 'Subscription failed, try again later',\n        keyMove: 'WASD', keyFire: 'SPACE', keyPause: 'P / Esc',\n    },\n","new":"        subscribeEntry: 'Update Alerts', subscribedEntry: 'Subscribed', subscribeOk: 'Subscribed! We will alert you on new versions', subscribeDeclined: 'Subscription declined', subscribeFail: 'Subscription failed, try again later',\n    },\n"},
    {"old":"let LEFT_HAND = loadString('maze-hunter-left-hand') === 'on';\nrefreshTip(); // 启动即按已保存的左右手布局刷新提示文案\n/** 屏幕方向（老泡儿 2026-12-28 接入 wx.setDeviceOrientation 能力）：\n","new":"let LEFT_HAND = loadString('maze-hunter-left-hand') === 'on';\nrefreshTip(); // 启动即按已保存的左右手布局刷新提示文案 // 左手玩家：摇杆与开火左右互换，默认关\n/** 屏幕方向（老泡儿 2026-12-28 接入 wx.setDeviceOrientation 能力）：\n"},
    {"old":"    } catch (e) {}\n} // 左手玩家：摇杆与开火左右互换，默认关\nlet MUSIC_ON = false; // 音乐开关，默认关；localStorage 持久化（只有玩家主动存 'on' 才开）\n","new":"    } catch (e) {}\n}\nlet MUSIC_ON = false; // 音乐开关，默认关；localStorage 持久化（只有玩家主动存 'on' 才开）\n"},
    {"old":"}\nconst MAP_COLS = 13; // 含边框 13 列（内圈 11）\nconst MAP_ROWS = 17; // 含边框 17 行（内圈 15）——竖屏 9:16\nconst VIEW_W = MAP_COLS * CELL;            // 312\nconst VIEW_H = MAP_ROWS * CELL + 64 + 128; // 408+192=600（顶部 HUD 64px + 底部操作栏 128px，摇杆操作区翻倍）\nconst DIRECTIONS = [\n","new":"}\nconst MAP_COLS = 13; // 含边框 13 列（内圈 11）——竖屏基准\nconst BASE_MAP_ROWS = 17; // 竖屏基准 17 行（含边框，内圈 15）——9:16 小图（定稿不改动）\nconst LAND_MAP_ROWS = 13; // 横屏专属布局竖向 13 行：格子缩放与竖屏完全一致（老泡儿 2026-12-28）\nconst LAND_MAP_COLS = 17; // 横屏专属布局小图定稿 17 列（老泡儿 2026-12-29：不随视口宽高比变，PC/手机横屏都 17）\nlet MAP_ROWS = BASE_MAP_ROWS; // 当前视口行数：竖屏 17（定稿）；横屏 13\nconst BASE_VIEW_W = MAP_COLS * CELL;       // 312 竖屏基准逻辑宽\nconst BASE_VIEW_H = BASE_MAP_ROWS * CELL + 64 + 128; // 408+192=600（竖屏：顶部 HUD 64px + 底部操作栏 128px）\nconst LAND_VIEW_H = LAND_MAP_ROWS * CELL;  // 312：横屏竖向 13 格铺满（与竖屏同格子大小）\nlet VIEW_W = BASE_VIEW_W;                  // 当前逻辑视口宽：竖屏 312，横屏按动态列数拉宽\nlet VIEW_H = BASE_VIEW_H;                  // 当前逻辑视口高：竖屏 600，横屏 312\n/** 好友榜入口总开关（老泡儿 2026-12-29 选 B）：单机承诺下微信隐私指引锁死、好友榜天生不可用，先隐藏入口不画也不可点；\n *  等转联网版（需 ICP 备案）把这里改成 true 即恢复绘制与点击。 */\nconst HANDLE_FRIENDS_ENABLED = false;\n/** 横屏左右留白目标宽度（CSS px）：老泡儿 2026-12-28 定 150px，摇杆/开火居中放在留白里 */\nconst WIDE_GUTTER = 150;\n/** 两侧留白低于这个 CSS 宽就不算可用留白（退到底栏/竖屏布局） */\nconst WIDE_MIN_GUTTER_CSS = 60;\n/** 横屏动态宽迷宫列数上限（防超宽屏生成过慢） */\nconst WIDE_MAX_COLS = 56;\n/** 横屏动态宽视口列数：窗口宽 > 高×1.15 时按「竖向正好 13 格」的缩放铺满（与竖屏同 scale），\n *  左右各留 WIDE_GUTTER(CSS px) 给控制键，中间按 CELL 取整成列数；竖屏/近方形保持 13 列（312 宽）。\n *  入参 physW/physH 为物理像素，dpr 用于把 150 CSS px 换算成逻辑像素。 */\nfunction wideViewCols(physW, physH, dpr) {\n    if (!(physW > 0 && physH > 0) || physW <= physH * 1.15) return MAP_COLS;\n    const scale = physH / LAND_VIEW_H; // 与竖屏一致的缩放（竖向 13 格铺满）\n    const visible = physW / scale; // 可见逻辑宽度\n    const gutter = (WIDE_GUTTER * (dpr || 1)) / scale; // 150 CSS px → 逻辑像素\n    const cols = Math.floor((visible - gutter * 2) / CELL);\n    return Math.max(MAP_COLS, Math.min(cols, WIDE_MAX_COLS));\n}\n/** 居中类 UI 相对 312 竖屏基准的中心偏移（竖屏 0，横屏宽视口为正）。 */\nfunction viewDx() { return (VIEW_W - BASE_VIEW_W) / 2; }\n/** 横屏首页/弹层拟合参数（老泡儿 2026-12-28）：横屏专属布局下 312×600 整页按 VIEW_H/600 等比缩进 312 高；\n *  竖屏返回 null（原样 1:1 不动）。返回 { k: 缩放, offX: 逻辑 x 偏移 }。\n *  2026-12-28 晚：首页已改全宽专属布局（见 homeLandLayout），homeFit 只给弹层（帮助/战绩/设置/好友榜）用。 */\nfunction homeFit() {\n    if (!(HUD_TOP === 0 && VIEW_H < BASE_VIEW_H)) return null;\n    const k = VIEW_H / BASE_VIEW_H;\n    return { k, offX: VIEW_W / 2 - BASE_VIEW_W * k / 2 };\n}\n/** 横屏首页全宽专属布局（老泡儿 2026-12-28 截图定稿）：整屏铺满（含左右留白），\n *  左半品牌区（MAZE HUNTER 小字 / 龙徽 / 蛟龙大战 / 副标题），右半按钮列竖排\n *  （开始 → 我的最高分 → 新版本提醒 → 设置齿轮 + 好友榜）。坐标是全宽逻辑坐标（x 可负、可超 VIEW_W）；\n *  竖屏（HUD_TOP!==0）或留白不足（sideLayout 为 null）返回 null。 */\nfunction homeLandLayout() {\n    if (HUD_TOP !== 0) return null;\n    const S = sideLayout();\n    if (!S) return null;\n    const fullLeft = -S.leftW;\n    const fullW = S.leftW + VIEW_W + S.rightW;\n    const cxB = fullLeft + fullW * 0.297; // 左品牌区中心\n    const cxR = fullLeft + fullW * 0.757; // 右按钮列中心\n    const emR = 46 * 1.13;                // 龙徽半径（drawDragonEmblem 基准 46 × 1.13）\n    return {\n        fullLeft, fullW, brandCx: cxB, colCx: cxR,\n        smallY: 68, emblemY: 136, emblemScale: 1.13, titleY: 222, subY: 272,\n        start: { x: cxR, y: 90, w: 190, h: 44 },\n        best: { x: cxR, y: 158, w: 186, h: 46 },\n        subscribe: { x: cxR, y: 208, w: 104, h: 28 },\n        settings: { x: cxR + 64, y: 250, w: 28, h: 28 },   // 设置齿轮：在好友榜右边\n        friends: { x: cxR, y: 250, w: 80, h: 28 },         // 好友榜：与上面按钮列居中对齐\n        help: { x: fullLeft + 24, y: 24, w: 28, h: 28 },\n        privacy: { x: fullLeft + fullW - 42, y: VIEW_H - 12, w: 68, h: 18 },\n        avatar: { x: cxB, y: 136, r: emR + 6 },\n    };\n}\n/** 横屏结算卡拟合参数：竖屏 318 高结算卡在 312 高横屏里按 k 收一点并把卡片视觉中心对到屏幕中心；\n *  竖屏返回 null（1:1 不动）。cardCy 为原竖屏基准卡中心 dy（相对 cy 的 +33：卡顶 cy-126、卡底 cy+192）。 */\nfunction overlayFit() {\n    if (!(HUD_TOP === 0 && VIEW_H < 318)) return null;\n    const cy = HUD_TOP + MAP_ROWS * CELL / 2;\n    const k = Math.min(1, (VIEW_H - 8) / 318);\n    return { k, cx: VIEW_W / 2, cy, cardCy: cy + 33, screenCy: VIEW_H / 2 };\n}\nconst DIRECTIONS = [\n"},
    {"old":"    let ctx = null;\n    let failed = false;\n    const ensure = () => {\n        if (failed)\n            return null;\n","new":"    let ctx = null;\n    let failedAt = 0; // 上次创建失败的时间戳；失败后 3 秒内不反复创建（避免每帧重试刷屏），超时后自动重试，不永久静默\n    const ensure = () => {\n        const now = Date.now();\n        if (failedAt && now - failedAt < 3000)\n            return null;\n"},
    {"old":"                if (!ctx) {\n                    failed = true;\n                    return null;\n","new":"                if (!ctx) {\n                    failedAt = now;\n                    return null;\n"},
    {"old":"        catch (e) {\n            failed = true;\n            return null;\n","new":"        catch (e) {\n            failedAt = now;\n            ctx = null;\n            return null;\n"},
    {"old":"    // 暴走音床（老泡儿 2026-12-28）：「暴走期间都要沙沙声，恐怖感再加强点」——\n    // 整段狂暴期间持续不断的循环底噪：① 噪声缓冲循环 + 带通扫频（1700→3600Hz）= 一直「沙——沙——」的风声；\n    // ② 55Hz + 58.3Hz 微微失谐的低鸣叠拍（约 3.3Hz 嗡嗡颤）+ 110Hz 泛音 = 瘆人的压迫感。\n    const rampTo = (param, to, t0, dur) => {\n","new":"    // 暴走音床（老泡儿 2026-12-28）：「暴走期间都要沙沙声，恐怖感再加强点」——\n    // 原来 case 'rage' 只响一遍 0.5 秒就没了；这里做成整段狂暴期间持续不断的循环底噪：\n    // ① 噪声缓冲循环 + 带通扫频（1700→3600Hz）= 一直「沙——沙——」的风声；\n    // ② 55Hz + 58.3Hz 微微失谐的低鸣叠拍（约 3.3Hz 嗡嗡颤）+ 110Hz 泛音 = 瘆人的压迫感。\n    // 开关由 Game.updateRage 按「场上有没有狂暴中的 NPC」统一管，死亡/结算时主循环兜底关掉。\n    const rampTo = (param, to, t0, dur) => {\n"},
    {"old":"        try {\n            const t0 = ac.currentTime + (delay || 0); // 支持延时排程：整段旋律一次排完，不靠 setTimeout\n            const nodes = { ac, src: null, windGain: null, drone: null, oscs: [] };\n","new":"        try {\n            const t0 = ac.currentTime;\n            const nodes = { ac, src: null, windGain: null, drone: null, oscs: [] };\n"},
    {"old":"        // 进场很久才到 0 → 场上无果可吃。打单头就是要那颗果子（补一命）。\n        if (this.getLocalPlayer().cells.length === 1 && this.fruits.length === 0) {\n","new":"        // 进场很久才到 0 → 场上无果可吃。打单头就是要那颗果子（补一命）。\n        // 6402-6406 的吃完重算（1 节立刻刷）只处理「吃果」场景，不能管「刚进场只剩 1 头」。\n        if (this.getLocalPlayer().cells.length === 1 && this.fruits.length === 0) {\n"},
    {"old":"        if (canvas.height !== layout.physH) canvas.height = layout.physH;\n        // 逻辑比例 VIEW_W×VIEW_H 在物理画布里的缩放与居中偏移（VIEW_W/VIEW_H 在 boot 前已定义）\n        layout.scale = Math.min(layout.physW / VIEW_W, layout.physH / VIEW_H);\n        layout.ox = (layout.physW - VIEW_W * layout.scale) / 2;\n        layout.oy = (layout.physH - VIEW_H * layout.scale) / 2;\n    };\n","new":"        if (canvas.height !== layout.physH) canvas.height = layout.physH;\n        // 横屏专属布局（老泡儿 2026-12-28）：宽窗口竖向正好 13 格（缩放与竖屏一致），横向按 150px 留白取整列数，\n        // 中间整块给游戏场景（HUD_TOP=0），顶部图标搬左留白、小地图搬右留白、摇杆/开火落两侧留白正中；\n        // 竖屏（非横屏）定稿原样：13×17 + 顶部 64 + 600 高，一律不动。\n        const land = layout.physW > layout.physH * 1.15;\n        if (land) {\n            // 横屏列数：中/大图按视口宽高比自适（wideViewCols）；小图定稿 17x13，屏幕更宽也不再多列（老泡儿 2026-12-29 实机 18 列 -> 要 17）\n            const rawCols = wideViewCols(layout.physW, layout.physH, layout.dpr);\n            const cols = (typeof MAP_SIZE !== \"undefined\" && MAP_SIZE === \"small\") ? LAND_MAP_COLS : rawCols;\n            const viewW = cols * CELL;\n            if (VIEW_W !== viewW) VIEW_W = viewW;\n            if (MAP_ROWS !== LAND_MAP_ROWS) MAP_ROWS = LAND_MAP_ROWS;\n            if (VIEW_H !== LAND_VIEW_H) VIEW_H = LAND_VIEW_H;\n            if (HUD_TOP !== 0) HUD_TOP = 0;\n            // 缩放按高铺满 13 格：等于竖屏 scale（手机竖屏 scale = 物理宽/312 = 横屏物理高/312）\n            layout.scale = layout.physH / LAND_VIEW_H;\n            layout.ox = (layout.physW - VIEW_W * layout.scale) / 2;\n            layout.oy = (layout.physH - VIEW_H * layout.scale) / 2;\n        } else {\n            if (VIEW_W !== BASE_VIEW_W) VIEW_W = BASE_VIEW_W;\n            if (MAP_ROWS !== BASE_MAP_ROWS) MAP_ROWS = BASE_MAP_ROWS;\n            if (VIEW_H !== BASE_VIEW_H) VIEW_H = BASE_VIEW_H;\n            if (HUD_TOP !== BASE_HUD_TOP) HUD_TOP = BASE_HUD_TOP;\n            // 逻辑比例 VIEW_W×VIEW_H 在物理画布里的缩放与居中偏移\n            layout.scale = Math.min(layout.physW / VIEW_W, layout.physH / VIEW_H);\n            layout.ox = (layout.physW - VIEW_W * layout.scale) / 2;\n            layout.oy = (layout.physH - VIEW_H * layout.scale) / 2;\n        }\n    };\n"},
    {"old":"        relayout();\n        try { setTimeout(relayout, 80); } catch (e) {}\n    };\n","new":"        relayout();\n        const notify = () => {\n            if (typeof globalThis.__mazeOnViewResize === 'function') {\n                try { globalThis.__mazeOnViewResize(); } catch (e) {}\n            }\n        };\n        try { setTimeout(() => { relayout(); notify(); }, 80); } catch (e) {}\n        notify();\n    };\n"},
    {"old":"    // 上次选了横屏：启动后补调一次接口（game.json 只能定初始竖屏，运行期切回来）\n    if (typeof ORIENT === 'string' && ORIENT === 'landscape' && typeof wx.setDeviceOrientation === 'function') {\n        try { wx.setDeviceOrientation({ value: 'landscape' }); } catch (e) {}\n","new":"    // 上次选了横屏：启动后补调一次接口（game.json 只能定初始竖屏，运行期切回来）\n    if (typeof ORIENT !== 'undefined' && ORIENT === 'landscape' && typeof wx.setDeviceOrientation === 'function') {\n        try { wx.setDeviceOrientation({ value: 'landscape' }); } catch (e) {}\n"},
    {"old":"\nconst HUD_TOP = 64;\n/** 底栏中心按钮几何（main.ts 触屏命中判定共用）。开始/暂停/继续三态。 */\n","new":"\nconst BASE_HUD_TOP = 64;\n// 顶部 HUD 区高度（逻辑 px）：竖屏 64；横屏专属布局为 0（中间整块 0..VIEW_W×600 全给游戏场景，\n// 顶部图标搬左留白、小地图搬右留白——老泡儿 2026-12-28）\nlet HUD_TOP = BASE_HUD_TOP;\n/** 底栏中心按钮几何（main.ts 触屏命中判定共用）。开始/暂停/继续三态。 */\n"},
    {"old":"    knob: 16,\n};\n\n","new":"    knob: 16,\n};\n/** 宽窗口（手机横屏 / PC 拉宽）左右留白尺寸（逻辑像素）；非宽窗口或留白不足（<60 CSS px）返回 null。 */\nfunction sideLayout() {\n    const L = globalThis.__wxLayout;\n    if (!L || !(L.physW > L.physH * 1.02) || !(L.scale > 0)) return null;\n    const leftW = L.ox / L.scale;\n    const rightW = (L.physW - L.ox - VIEW_W * L.scale) / L.scale;\n    const dpr = L.dpr || 1;\n    const cssOf = (w) => (w * L.scale) / dpr;\n    if (cssOf(leftW) < WIDE_MIN_GUTTER_CSS || cssOf(rightW) < WIDE_MIN_GUTTER_CSS) return null;\n    return { leftW, rightW };\n}\n/** 横屏专属布局（老泡儿 2026-12-28）：顶部图标整排搬进左留白竖排——标题 / 关卡 / 得分 / 暂停+敌龙 / 命+头。\n *  返回逻辑坐标（左留白 x 为负）；非横屏专属布局返回 null。 */\nfunction landHudLayout() {\n    if (HUD_TOP !== 0) return null;\n    const S = sideLayout();\n    if (!S) return null;\n    const cx = -S.leftW / 2;\n    const cw = Math.max(40, Math.min(120, S.leftW - 12));\n    const half = (cw - 6) / 2;\n    const x0 = cx - cw / 2;\n    const pw = Math.max(16, Math.min(38, Math.round(cw * 0.42)));\n    return {\n        side: S, cx, cw,\n        titleY: 20,\n        level: { x: x0, y: 34, w: Math.min(cw, 72), h: 22 },\n        score: { x: x0, y: 64, w: cw, h: 42 },\n        pause: { x: x0, y: 114, w: pw, h: 28 },\n        foes: { x: x0 + pw + 4, y: 114, w: Math.max(18, cw - pw - 4), h: 28 },\n        lives: { x: x0, y: 150, w: half, h: 26 },\n        heads: { x: x0 + half + 6, y: 150, w: half, h: 26 },\n    };\n}\n/** 控制键几何（老泡儿 2026-12-28 横竖屏）：默认在 312×600 画面底栏内；\n *  窗口够宽（手机横屏 / PC 把窗口拉宽）且两侧留白够放时，摇杆与开火键搬到画面外侧留白正中\n *  （拇指自然落点，不压地图），左手模式左右对调。返回逻辑坐标，触摸逆变换后直接可用。 */\nfunction ctrlLayout() {\n    const lh = typeof LEFT_HAND !== 'undefined' && LEFT_HAND;\n    const barY = HUD_TOP + MAP_ROWS * CELL;\n    const fallback = {\n        wide: false,\n        stick: { x: lh ? VIEW_W - JOYSTICK.x : JOYSTICK.x, y: JOYSTICK.y },\n        fire: { x: lh ? 56 : VIEW_W - 56, y: barY + 64 },\n    };\n    const S = sideLayout();\n    if (!S) return fallback;\n    const y = VIEW_H - 88;\n    const stickLeft = { x: -S.leftW / 2, y }; // 左留白正中（老泡儿 2026-12-28：150px 留白的中间）\n    const stickRight = { x: VIEW_W + S.rightW / 2, y };\n    return {\n        wide: true,\n        stick: lh ? stickRight : stickLeft,\n        fire: lh ? stickLeft : stickRight,\n    };\n}\n\n"},
    {"old":"    ctx.closePath();\n}\n/** PC 端热键名外显开关（老泡儿 2026-12-28）：微信 PC 端（windows/mac）或桌面浏览器才标键帽，手机端不显示。 */\nconst SHOW_KEY_HINTS = (() => {\n    try {\n        const wx = typeof globalThis !== 'undefined' ? globalThis.wx : undefined;\n        if (wx && (typeof wx.getDeviceInfo === 'function' || typeof wx.getSystemInfoSync === 'function')) {\n            const info = typeof wx.getDeviceInfo === 'function' ? wx.getDeviceInfo() : wx.getSystemInfoSync();\n            const p = String((info && info.platform) || '').toLowerCase();\n            return p === 'windows' || p === 'mac';\n        }\n        if (typeof navigator !== 'undefined')\n            return !/Mobi|Android|iPhone|iPad|iPod/i.test(String(navigator.userAgent || ''));\n    } catch (e) {}\n    return false;\n})();\n/** 画一个小键帽热键徽记（label 如 'P' / '空格' / 'WASD'），中心 (cx, cy)；非 PC 端直接跳过。 */\nfunction drawKeyHint(ctx, label, cx, cy) {\n    if (!SHOW_KEY_HINTS || !label) return;\n    ctx.save();\n    ctx.font = '700 7px \"Microsoft YaHei\", \"PingFang SC\", sans-serif';\n    const tw = (ctx.measureText && ctx.measureText(label).width) || 0;\n    const w = Math.max(12, Math.ceil(tw) + 8), h = 11;\n    const x = Math.round(cx - w / 2), y = Math.round(cy - h / 2);\n    ctx.fillStyle = 'rgba(4,14,30,0.92)';\n    roundedRect(ctx, x, y, w, h, 3.5); ctx.fill();\n    ctx.strokeStyle = 'rgba(160,225,255,0.85)'; ctx.lineWidth = 1;\n    roundedRect(ctx, x + 0.5, y + 0.5, w - 1, h - 1, 3); ctx.stroke();\n    ctx.fillStyle = '#dff4ff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';\n    ctx.fillText(label, cx, cy + 0.5);\n    ctx.restore();\n}\n","new":"    ctx.closePath();\n}\n"},
    {"old":"    const time = Date.now() / 1000;\n    // 全屏深空渐变，不露局内 HUD / 迷宫 / 摇杆\n    const bg = ctx.createLinearGradient(0, 0, 0, H);\n    bg.addColorStop(0, '#041024'); bg.addColorStop(0.45, '#091d3c'); bg.addColorStop(1, '#040d1e');\n    ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);\n    // 确定性星尘 + 柔光氛围\n","new":"    const time = Date.now() / 1000;\n    // 全屏深空渐变，不露局内 HUD / 迷宫 / 摇杆（横屏专属布局下连左右留白一起铺满）\n    const _S = sideLayout();\n    const _bx = _S ? -_S.leftW : 0, _bw = _S ? _S.leftW + W + _S.rightW : W;\n    const bg = ctx.createLinearGradient(0, 0, 0, H);\n    bg.addColorStop(0, '#041024'); bg.addColorStop(0.45, '#091d3c'); bg.addColorStop(1, '#040d1e');\n    ctx.fillStyle = bg; ctx.fillRect(_bx, 0, _bw, H);\n    // 确定性星尘 + 柔光氛围\n"},
    {"old":"    aura.addColorStop(0, 'rgba(49,226,200,0.22)'); aura.addColorStop(1, 'rgba(49,226,200,0)');\n    ctx.fillStyle = aura; ctx.fillRect(0, 0, W, 320);\n    // 顶部：腾讯小游戏胶囊留白（y<58 不摆任何可点元素）\n","new":"    aura.addColorStop(0, 'rgba(49,226,200,0.22)'); aura.addColorStop(1, 'rgba(49,226,200,0)');\n    ctx.fillStyle = aura; ctx.fillRect(_bx, 0, _bw, 320);\n    // 顶部：腾讯小游戏胶囊留白（y<58 不摆任何可点元素）\n"},
    {"old":"    uiGear(ctx, cx, 548, 8, 'rgba(197,234,255,0.78)');\n    // 好友榜入口（右下，老泡儿 2026-12-28）：奖杯 + 文字；左下同一高度留给原生游戏圈按钮\n    uiGlass(ctx, 204, 532, 96, 32, 10, 0.45);\n    uiTrophy(ctx, 224, 548, 7, 'rgba(255,213,77,0.88)');\n    text(ctx, t('friendsEntry'), 240, 548, 13, 'rgba(197,234,255,0.88)', 'left', '700');\n    // 底部版本落款 + 右下隐私保护指引入口（小字，不抢眼）\n    uiGlow(ctx, 'YouPick', cx, 586, 13, '#8fc8e8', 'rgba(94,200,255,0.2)', 'center', '700');\n    text(ctx, t('privacyLink'), 300, 586, 9, 'rgba(150,200,230,0.66)', 'right', '600');\n}\n","new":"    uiGear(ctx, cx, 548, 8, 'rgba(197,234,255,0.78)');\n    // 好友榜入口（右下，老泡儿 2026-12-28）：奖杯 + 文字；左下同一高度留给原生游戏圈按钮（横屏宽视口贴右边）\n    // 2026-12-29 入口隐藏（老泡儿选 B）：单机隐私承诺锁死好友榜，不画也不可点；转联网版把 HANDLE_FRIENDS_ENABLED 置 true 恢复\n    if (HANDLE_FRIENDS_ENABLED) {\n        uiGlass(ctx, W - 108, 532, 96, 32, 10, 0.45);\n        uiTrophy(ctx, W - 88, 548, 7, 'rgba(255,213,77,0.88)');\n        text(ctx, t('friendsEntry'), W - 72, 548, 13, 'rgba(197,234,255,0.88)', 'left', '700');\n    }\n    // 底部版本落款 + 右下隐私保护指引入口（小字，不抢眼）\n    uiGlow(ctx, 'YouPick', cx, 586, 13, '#8fc8e8', 'rgba(94,200,255,0.2)', 'center', '700');\n    text(ctx, t('privacyLink'), W - 12, 586, 9, 'rgba(150,200,230,0.66)', 'right', '600');\n}\n/** 横屏首页全宽专属绘制（老泡儿 2026-12-28 截图定稿）：左品牌区 + 右按钮列，左右留白一起铺满。\n *  布局矩形全部来自 homeLandLayout()，与 handleTap 命中同一套坐标。 */\nfunction drawHomeLand(ctx, app) {\n    const L = homeLandLayout();\n    if (!L) return;\n    const H = VIEW_H;\n    const time = Date.now() / 1000;\n    // 全屏深空渐变（左右留白一起铺满）\n    const bg = ctx.createLinearGradient(0, 0, 0, H);\n    bg.addColorStop(0, '#041024'); bg.addColorStop(0.45, '#091d3c'); bg.addColorStop(1, '#040d1e');\n    ctx.fillStyle = bg; ctx.fillRect(L.fullLeft, 0, L.fullW, H);\n    // 确定性星尘\n    for (let i = 0; i < 38; i++) {\n        const sx = L.fullLeft + ((i * 79 + 13) % L.fullW);\n        const sy = (i * 127 + 29) % H;\n        const tw = 0.25 + 0.75 * Math.abs(Math.sin(time * 1.2 + i * 1.7));\n        ctx.fillStyle = 'rgba(160,220,255,' + (tw * 0.36).toFixed(3) + ')';\n        ctx.fillRect(sx, sy, 2, 2);\n    }\n    // 左品牌区柔光圆晕（圆洞氛围）\n    const aura = ctx.createRadialGradient(L.brandCx, 150, 12, L.brandCx, 150, 136);\n    aura.addColorStop(0, 'rgba(49,226,200,0.20)'); aura.addColorStop(1, 'rgba(49,226,200,0)');\n    ctx.fillStyle = aura; ctx.fillRect(L.brandCx - 144, 0, 288, H);\n    // 左：MAZE HUNTER 小字 / 龙徽 / 标题 / 副标题\n    uiGlow(ctx, 'MAZE HUNTER', L.brandCx, L.smallY, 11, 'rgba(158,220,255,0.78)', 'rgba(94,200,255,0.35)', 'center', '800');\n    drawDragonEmblem(ctx, L.brandCx, L.emblemY, L.emblemScale);\n    drawHomeHearts(ctx, app); // 首页点头像的爱心上漂（老泡儿 2026-12-27）\n    const title = t('startTitle');\n    uiGlow(ctx, title, L.brandCx, L.titleY, 36, '#9dffe4', 'rgba(49,226,200,0.65)', 'center', '800');\n    ctx.save(); ctx.strokeStyle = 'rgba(49,226,200,0.55)'; ctx.lineWidth = 1;\n    ctx.beginPath(); ctx.moveTo(L.brandCx - 72, L.titleY + 28); ctx.lineTo(L.brandCx + 72, L.titleY + 28); ctx.stroke(); ctx.restore();\n    text(ctx, 'MAZE HUNTER · V1.1', L.brandCx, L.subY, 11, 'rgba(150,200,230,0.72)', 'center', '700');\n    // 右：开始按钮（青绿发光主按钮 + 播放三角）\n    const st = L.start;\n    uiGlass(ctx, st.x - st.w / 2, st.y - st.h / 2, st.w, st.h, 14, 0.82);\n    ctx.save(); ctx.strokeStyle = 'rgba(49,226,200,0.9)'; ctx.lineWidth = 1.8;\n    ctx.shadowColor = 'rgba(49,226,200,0.45)'; ctx.shadowBlur = 14;\n    roundedRect(ctx, st.x - st.w / 2 + 0.5, st.y - st.h / 2 + 0.5, st.w - 1, st.h - 1, 14); ctx.stroke(); ctx.restore();\n    uiTransport(ctx, st.x - st.w / 2 + 30, st.y, 'play', UIK.teal);\n    const canResume = !!(app && app.runActive && !(app.game && app.game.phase === 'dead'));\n    text(ctx, canResume ? t('resume') : t('start'), st.x + 6, st.y, 16, '#eafffa', 'center', '800');\n    // 右：我的最高分卡（金色，点它进战绩）\n    const rec = (app && app.records) || loadRecords();\n    const b = L.best;\n    uiGlass(ctx, b.x - b.w / 2, b.y - b.h / 2, b.w, b.h, 14, 0.64);\n    ctx.save(); ctx.strokeStyle = 'rgba(255,213,77,0.45)'; ctx.lineWidth = 1;\n    roundedRect(ctx, b.x - b.w / 2 + 0.5, b.y - b.h / 2 + 0.5, b.w - 1, b.h - 1, 14); ctx.stroke(); ctx.restore();\n    text(ctx, '★ ' + t('myBest') + '  ' + ((app && app.hud && app.hud.best) || 0), b.x, b.y - 8, 13, '#ffe27a', 'center', '800');\n    text(ctx, t('totalGames') + ' ' + rec.totalGames + '   ·   ' + t('clearCount') + ' ' + rec.clearCount, b.x, b.y + 11, 9, '#9fc3d1', 'center');\n    // 右：新版本提醒（订阅消息；非微信/不支持时不画）\n    if (typeof globalThis.__mazeSubscribeAvailable === 'function' && globalThis.__mazeSubscribeAvailable()) {\n        const sb = L.subscribe;\n        const subOn = typeof globalThis.__mazeSubscribeAccepted === 'function' && globalThis.__mazeSubscribeAccepted();\n        uiGlass(ctx, sb.x - sb.w / 2, sb.y - sb.h / 2, sb.w, sb.h, 10, subOn ? 0.62 : 0.45);\n        ctx.save(); ctx.strokeStyle = subOn ? 'rgba(49,226,200,0.75)' : 'rgba(120,160,190,0.35)'; ctx.lineWidth = 1;\n        roundedRect(ctx, sb.x - sb.w / 2 + 0.5, sb.y - sb.h / 2 + 0.5, sb.w - 1, sb.h - 1, 10); ctx.stroke(); ctx.restore();\n        uiBell(ctx, sb.x - sb.w / 2 + 16, sb.y, 6, subOn ? 'rgba(157,255,228,0.95)' : 'rgba(255,213,77,0.9)');\n        text(ctx, t(subOn ? 'subscribedEntry' : 'subscribeEntry'), sb.x + 10, sb.y, 13, subOn ? '#9dffe4' : 'rgba(197,234,255,0.88)', 'center', '700');\n    }\n    // 右：设置齿轮 + 好友榜（底部并排）；好友榜入口 2026-12-29 起隐藏（老泡儿选 B：单机隐私承诺锁死用不了，等联网版再开 HANDLE_FRIENDS_ENABLED）\n    const sg = L.settings;\n    uiGlass(ctx, sg.x - sg.w / 2, sg.y - sg.h / 2, sg.w, sg.h, 9, 0.45);\n    uiGear(ctx, sg.x, sg.y, 8, 'rgba(197,234,255,0.78)');\n    if (HANDLE_FRIENDS_ENABLED) {\n        const fr = L.friends;\n        uiGlass(ctx, fr.x - fr.w / 2, fr.y - fr.h / 2, fr.w, fr.h, 10, 0.45);\n        uiTrophy(ctx, fr.x - fr.w / 2 + 16, fr.y, 7, 'rgba(255,213,77,0.88)');\n        text(ctx, t('friendsEntry'), fr.x - fr.w / 2 + 28, fr.y, 13, 'rgba(197,234,255,0.88)', 'left', '700');\n    }\n    // 左上帮助入口（小问号，不抢眼）+ 底部落款 / 隐私保护指引（小字）\n    const hp = L.help;\n    uiGlass(ctx, hp.x - hp.w / 2, hp.y - hp.h / 2, hp.w, hp.h, 9, 0.45);\n    uiQuestion(ctx, hp.x, hp.y, 8, 'rgba(197,234,255,0.78)');\n    uiGlow(ctx, 'YouPick', L.fullLeft + 46, H - 10, 11, '#8fc8e8', 'rgba(94,200,255,0.2)', 'center', '700');\n    const pv = L.privacy;\n    text(ctx, t('privacyLink'), pv.x + pv.w / 2, pv.y, 9, 'rgba(150,200,230,0.66)', 'right', '600');\n}\n"},
    {"old":"const HOME_AVATAR = { x: 156, y: 154, r: 56 }; // 首页龙头头像（drawDragonEmblem 圆心 156,154，半径 46*1.12≈52）：点头像弹爱心\nconst nearHome = (b, x, y) => Math.abs(x - b.x) <= b.w / 2 + 4 && Math.abs(y - b.y) <= b.h / 2 + 4;\n// ===== 帮助页：实机场景复刻（独立演示局，零新绘制轮子） =====\n","new":"const HOME_AVATAR = { x: 156, y: 154, r: 56 }; // 首页龙头头像（drawDragonEmblem 圆心 156,154，半径 46*1.12≈52）：点头像弹爱心\n/** 首页命中矩形：竖屏用上面 312×600 基准常量；横屏首页专属布局（homeLandLayout）下换成全宽专属矩形，\n *  保证 handleTap 里 nearHome(HOME_*, tx, ty) 的写法横竖屏通用。 */\nconst nearHome = (b, x, y) => {\n    const L = homeLandLayout();\n    let r = b;\n    if (L) {\n        if (b === HOME_START) r = L.start;\n        else if (b === HOME_BEST) r = L.best;\n        else if (b === HOME_HELP) r = L.help;\n        else if (b === HOME_SETTINGS) r = L.settings;\n        else if (b === HOME_FRIENDS) r = L.friends;\n        else if (b === HOME_SUBSCRIBE) r = L.subscribe;\n        else if (b === HOME_PRIVACY) r = L.privacy;\n    }\n    return Math.abs(x - r.x) <= r.w / 2 + 4 && Math.abs(y - r.y) <= r.h / 2 + 4;\n};\n/** 首页龙头头像圆心（竖屏 HOME_AVATAR；横屏首页专属布局用 homeLandLayout().avatar）。 */\nconst homeAvatar = () => { const L = homeLandLayout(); return L ? L.avatar : HOME_AVATAR; };\n// ===== 帮助页：实机场景复刻（独立演示局，零新绘制轮子） =====\n"},
    {"old":"function drawHelpPage(ctx, app) {\n    const W = VIEW_W, H = VIEW_H, p = app.helpPage || 0;\n","new":"function drawHelpPage(ctx, app) {\n    // 横屏宽视口（C 档）：帮助页与演示局按 312×600 竖屏基准居中显示。\n    // 画之前临时把 VIEW_W/HUD_TOP/MAP_ROWS 切回竖屏基准、隐藏宽布局层（ctrlLayout 回落底栏），画完原样恢复。\n    const dx = viewDx();\n    if (!(dx > 0)) { drawHelpPageBody(ctx, app); return; }\n    const savedW = VIEW_W, savedLayout = globalThis.__wxLayout, savedTop = HUD_TOP, savedRows = MAP_ROWS;\n    VIEW_W = BASE_VIEW_W;\n    HUD_TOP = BASE_HUD_TOP;\n    MAP_ROWS = BASE_MAP_ROWS;\n    globalThis.__wxLayout = null;\n    ctx.save();\n    ctx.translate(dx, 0);\n    try { drawHelpPageBody(ctx, app); }\n    finally { ctx.restore(); VIEW_W = savedW; globalThis.__wxLayout = savedLayout; HUD_TOP = savedTop; MAP_ROWS = savedRows; }\n}\nfunction drawHelpPageBody(ctx, app) {\n    const W = VIEW_W, H = VIEW_H, p = app.helpPage || 0;\n"},
    {"old":"    }\n    const rc = PANEL_CLOSE;\n    uiGlass(ctx, rc.x - rc.w / 2, rc.y - rc.h / 2, rc.w, rc.h, 12, 0.8);\n    ctx.strokeStyle = 'rgba(255,255,255,0.55)'; ctx.lineWidth = 1;\n    roundedRect(ctx, rc.x - rc.w / 2 + 0.5, rc.y - rc.h / 2 + 0.5, rc.w - 1, rc.h - 1, 12); ctx.stroke();\n    text(ctx, t('recordsClose'), rc.x, rc.y, 14, '#fff', 'center', '800');\n}\n","new":"    }\n    const rc = PANEL_CLOSE, rcx = VIEW_W / 2; // 关闭键随视口居中\n    uiGlass(ctx, rcx - rc.w / 2, rc.y - rc.h / 2, rc.w, rc.h, 12, 0.8);\n    ctx.strokeStyle = 'rgba(255,255,255,0.55)'; ctx.lineWidth = 1;\n    roundedRect(ctx, rcx - rc.w / 2 + 0.5, rc.y - rc.h / 2 + 0.5, rc.w - 1, rc.h - 1, 12); ctx.stroke();\n    text(ctx, t('recordsClose'), rcx, rc.y, 14, '#fff', 'center', '800');\n}\n"},
    {"old":"        text(ctx, t('friendsNeedWechat'), cx, cy, 12, '#9fc3d1', 'center');\n    }\n    const rc = PANEL_CLOSE;\n    uiGlass(ctx, rc.x - rc.w / 2, rc.y - rc.h / 2, rc.w, rc.h, 12, 0.8);\n    ctx.strokeStyle = 'rgba(255,255,255,0.55)'; ctx.lineWidth = 1;\n    roundedRect(ctx, rc.x - rc.w / 2 + 0.5, rc.y - rc.h / 2 + 0.5, rc.w - 1, rc.h - 1, 12); ctx.stroke();\n    text(ctx, t('panelClose'), rc.x, rc.y, 14, '#fff', 'center', '800');\n}\n","new":"        text(ctx, t('friendsNeedWechat'), cx, cy, 12, '#9fc3d1', 'center');\n    }\n    const rc = PANEL_CLOSE, rcx = VIEW_W / 2; // 关闭键随视口居中\n    uiGlass(ctx, rcx - rc.w / 2, rc.y - rc.h / 2, rc.w, rc.h, 12, 0.8);\n    ctx.strokeStyle = 'rgba(255,255,255,0.55)'; ctx.lineWidth = 1;\n    roundedRect(ctx, rcx - rc.w / 2 + 0.5, rc.y - rc.h / 2 + 0.5, rc.w - 1, rc.h - 1, 12); ctx.stroke();\n    text(ctx, t('panelClose'), rcx, rc.y, 14, '#fff', 'center', '800');\n}\n"},
    {"old":"    if (value) text(ctx, value, swX - 10, y + 20, 11, '#9fc3d1', 'right');\n}\n/** 控制键几何（老泡儿 2026-12-28 横竖屏）：默认在 312×600 画面底栏内；\n *  窗口够宽（手机横屏 / PC 把窗口拉宽）且两侧留白各 ≥104 逻辑像素时，摇杆与开火键搬到画面外侧留白\n *  （拇指自然落点），左手模式左右对调。返回逻辑坐标，触摸逆变换后直接可用。 */\nfunction ctrlLayout() {\n    const lh = typeof LEFT_HAND !== 'undefined' && LEFT_HAND;\n    const barY = HUD_TOP + MAP_ROWS * CELL;\n    const fallback = {\n        wide: false,\n        stick: { x: lh ? VIEW_W - JOYSTICK.x : JOYSTICK.x, y: JOYSTICK.y },\n        fire: { x: lh ? 56 : VIEW_W - 56, y: barY + 64 },\n    };\n    const L = globalThis.__wxLayout;\n    if (!L || !(L.physW > L.physH * 1.02) || !(L.scale > 0)) return fallback;\n    const leftW = L.ox / L.scale;\n    const rightW = (L.physW - L.ox - VIEW_W * L.scale) / L.scale;\n    if (leftW < 104 || rightW < 104) return fallback;\n    const y = VIEW_H - 88;\n    const stickLeft = { x: -leftW / 2, y };\n    const stickRight = { x: VIEW_W + rightW / 2, y };\n    return {\n        wide: true,\n        stick: lh ? stickRight : stickLeft,\n        fire: lh ? stickLeft : stickRight,\n    };\n}\n","new":"    if (value) text(ctx, value, swX - 10, y + 20, 11, '#9fc3d1', 'right');\n}\n"},
    {"old":"    const centers = [SET_MAP_SMALL, SET_MAP_MEDIUM, SET_MAP_LARGE];\n    for (let i = 0; i < 3; i++) {\n","new":"    const centers = [SET_MAP_SMALL, SET_MAP_MEDIUM, SET_MAP_LARGE];\n    const dx = viewDx(); // 横屏宽视口时三键跟面板一起居中\n    for (let i = 0; i < 3; i++) {\n"},
    {"old":"        const disabled = inGame;\n        uiGlass(ctx, b.x - b.w / 2, b.y - b.h / 2, b.w, b.h, 10, disabled ? 0.3 : (active ? 0.95 : 0.5));\n        ctx.save(); ctx.strokeStyle = disabled ? 'rgba(80,100,120,0.3)' : (active ? 'rgba(49,226,200,0.95)' : 'rgba(120,160,190,0.35)'); ctx.lineWidth = active ? 1.5 : 1;\n        roundedRect(ctx, b.x - b.w / 2 + 0.5, b.y - b.h / 2 + 0.5, b.w - 1, b.h - 1, 10); ctx.stroke(); ctx.restore();\n        text(ctx, names[i], b.x, b.y, 13, disabled ? '#5a6a7a' : (active ? '#9dffe4' : '#9fc3d1'), 'center', active ? '800' : '600');\n    }\n","new":"        const disabled = inGame;\n        const bx = b.x + dx;\n        uiGlass(ctx, bx - b.w / 2, b.y - b.h / 2, b.w, b.h, 10, disabled ? 0.3 : (active ? 0.95 : 0.5));\n        ctx.save(); ctx.strokeStyle = disabled ? 'rgba(80,100,120,0.3)' : (active ? 'rgba(49,226,200,0.95)' : 'rgba(120,160,190,0.35)'); ctx.lineWidth = active ? 1.5 : 1;\n        roundedRect(ctx, bx - b.w / 2 + 0.5, b.y - b.h / 2 + 0.5, b.w - 1, b.h - 1, 10); ctx.stroke(); ctx.restore();\n        text(ctx, names[i], bx, b.y, 13, disabled ? '#5a6a7a' : (active ? '#9dffe4' : '#9fc3d1'), 'center', active ? '800' : '600');\n    }\n"},
    {"old":"    }\n    const rc = PANEL_CLOSE;\n    uiGlass(ctx, rc.x - rc.w / 2, rc.y - rc.h / 2, rc.w, rc.h, 12, 0.8);\n    ctx.strokeStyle = 'rgba(255,255,255,0.55)'; ctx.lineWidth = 1;\n    roundedRect(ctx, rc.x - rc.w / 2 + 0.5, rc.y - rc.h / 2 + 0.5, rc.w - 1, rc.h - 1, 12); ctx.stroke();\n    text(ctx, t('panelClose'), rc.x, rc.y, 14, '#fff', 'center', '800');\n}\nfunction drawHud(ctx, app) {\n    const { game, hud } = app;\n","new":"    }\n    const rc = PANEL_CLOSE, rcx = VIEW_W / 2; // 关闭键随视口居中\n    uiGlass(ctx, rcx - rc.w / 2, rc.y - rc.h / 2, rc.w, rc.h, 12, 0.8);\n    ctx.strokeStyle = 'rgba(255,255,255,0.55)'; ctx.lineWidth = 1;\n    roundedRect(ctx, rcx - rc.w / 2 + 0.5, rc.y - rc.h / 2 + 0.5, rc.w - 1, rc.h - 1, 12); ctx.stroke();\n    text(ctx, t('panelClose'), rcx, rc.y, 14, '#fff', 'center', '800');\n}\n/** 横屏专属 HUD（老泡儿 2026-12-28）：顶部图标整排搬进左留白，竖排——\n *  标题 / 关卡徽章 / 得分卡 / 暂停键+敌龙计数 / 命+头。中间 0..VIEW_W 整块留给游戏场景，不再盖顶栏。 */\nfunction drawHudLandscape(ctx, app) {\n    const { game, hud } = app;\n    const L = landHudLayout();\n    if (!L) return;\n    const S = L.side;\n    // 两侧留白深空底（和中间迷宫区分开）\n    const bg = ctx.createLinearGradient(0, 0, 0, VIEW_H);\n    bg.addColorStop(0, '#0b1d3c'); bg.addColorStop(0.55, '#091a34'); bg.addColorStop(1, '#060f22');\n    ctx.save();\n    ctx.fillStyle = bg;\n    ctx.fillRect(-S.leftW, 0, S.leftW, VIEW_H);\n    ctx.fillRect(VIEW_W, 0, S.rightW, VIEW_H);\n    ctx.restore();\n    // 标题\n    const st = t('shortTitle');\n    uiGlow(ctx, st, L.cx, L.titleY, st.length > 6 ? 12 : 15, '#eaf6ff', 'rgba(94,200,255,0.55)', 'center', '800');\n    ctx.save(); ctx.strokeStyle = 'rgba(49,226,200,0.55)'; ctx.lineWidth = 1;\n    ctx.beginPath(); ctx.moveTo(L.cx - 28, L.titleY + 10); ctx.lineTo(L.cx + 28, L.titleY + 10); ctx.stroke(); ctx.restore();\n    // 关卡徽章\n    const lb = L.level;\n    uiGlass(ctx, lb.x, lb.y, lb.w, lb.h, 9, 0.6);\n    ctx.save(); ctx.strokeStyle = 'rgba(255,213,77,0.65)'; ctx.lineWidth = 1;\n    roundedRect(ctx, lb.x + 0.5, lb.y + 0.5, lb.w - 1, lb.h - 1, 9); ctx.stroke(); ctx.restore();\n    uiFlag(ctx, lb.x + 12, lb.y + lb.h / 2, UIK.gold);\n    uiGlow(ctx, t('level', app.round, app.level), lb.x + 23, lb.y + lb.h / 2, 12, UIK.gold, 'rgba(255,213,77,0.45)', 'left', '800');\n    // 得分主卡\n    const sc = L.score;\n    uiGlass(ctx, sc.x, sc.y, sc.w, sc.h, 10, 0.66);\n    ctx.save(); ctx.font = '600 7px \"Microsoft YaHei\", \"PingFang SC\", sans-serif';\n    ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#ffdca0';\n    ctx.fillText('SCORE / ' + t('score'), sc.x + 8, sc.y + 10); ctx.restore();\n    const scoreStr = String(hud.score);\n    uiGlow(ctx, scoreStr, sc.x + 8, sc.y + 28, scoreStr.length >= 5 ? 14 : scoreStr.length >= 4 ? 16 : 19, UIK.gold, 'rgba(255,213,77,0.55)', 'left', '800');\n    // 暂停键\n    const pb = L.pause;\n    const over = game.phase !== 'playing' && game.phase !== 'victory_delay';\n    const playState = over || !app.started || app.paused;\n    uiGlass(ctx, pb.x, pb.y, pb.w, pb.h, 8, playState ? 0.9 : 0.72);\n    ctx.save(); ctx.strokeStyle = playState ? 'rgba(49,226,200,0.85)' : 'rgba(120,200,255,0.4)';\n    ctx.lineWidth = 1.2; roundedRect(ctx, pb.x + 0.5, pb.y + 0.5, pb.w - 1, pb.h - 1, 8); ctx.stroke(); ctx.restore();\n    uiTransport(ctx, pb.x + pb.w / 2, pb.y + pb.h / 2, playState ? 'play' : 'pause', playState ? '#a3fff0' : '#bfe3ff');\n    // 剩余敌龙计数\n    const fb = L.foes;\n    const remainFoes = Math.max(0, game.enemiesRemaining);\n    uiGlass(ctx, fb.x, fb.y, fb.w, fb.h, 8, 0.72);\n    ctx.save(); ctx.strokeStyle = 'rgba(255,94,122,0.72)'; ctx.lineWidth = 1.2;\n    roundedRect(ctx, fb.x + 0.5, fb.y + 0.5, fb.w - 1, fb.h - 1, 8); ctx.stroke(); ctx.restore();\n    ctx.save(); ctx.fillStyle = UIK.coral;\n    ctx.beginPath(); ctx.moveTo(fb.x + 7, fb.y + 9); ctx.lineTo(fb.x + 13, fb.y + 14); ctx.lineTo(fb.x + 7, fb.y + 19); ctx.closePath(); ctx.fill();\n    ctx.restore();\n    text(ctx, t('foes'), fb.x + 16, fb.y + 8, 7, '#ffb7c4', 'left', '700');\n    uiGlow(ctx, String(remainFoes), fb.x + fb.w - 6, fb.y + 18, 15, '#ffe27a', 'rgba(255,213,77,0.45)', 'right', '800');\n    // 命 / 头\n    const hb = L.lives, kb = L.heads;\n    uiGlass(ctx, hb.x, hb.y, hb.w, hb.h, 8, 0.62);\n    uiHeart(ctx, hb.x + 12, hb.y + 9, 4, UIK.coral);\n    ctx.save(); ctx.font = '700 11px \"Microsoft YaHei\", \"PingFang SC\", sans-serif';\n    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#ffd7e0';\n    ctx.fillText('x' + game.lives, hb.x + hb.w / 2 + 5, hb.y + 14); ctx.restore();\n    uiGlass(ctx, kb.x, kb.y, kb.w, kb.h, 8, 0.62);\n    uiCrown(ctx, kb.x + 12, kb.y + 9, 4, UIK.gold);\n    ctx.save(); ctx.font = '700 11px \"Microsoft YaHei\", \"PingFang SC\", sans-serif';\n    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#ffe9a8';\n    ctx.fillText('x' + (app.bankedHeadLives || 0), kb.x + kb.w / 2 + 5, kb.y + 14); ctx.restore();\n}\nfunction drawHud(ctx, app) {\n    if (HUD_TOP === 0) { drawHudLandscape(ctx, app); return; }\n    const { game, hud } = app;\n"},
    {"old":"    uiGlow(ctx, t('level', app.round, app.level), 27, 15, 12, UIK.gold, 'rgba(255,213,77,0.45)', 'left', '800');\n    // 上行正中：标题（中文“蛟龙大战”/英文“Dragon Duel”，字号按英文自动收一档防溢出）\n    const st = t('shortTitle');\n    uiGlow(ctx, st, 156, 15, st.length > 6 ? 16 : 19, '#eaf6ff', 'rgba(94,200,255,0.55)', 'center', '800');\n    ctx.save(); ctx.strokeStyle = 'rgba(49,226,200,0.55)'; ctx.lineWidth = 1;\n    ctx.beginPath(); ctx.moveTo(122, 27); ctx.lineTo(190, 27); ctx.stroke(); ctx.restore();\n    // 下行 y33..59：一排全 26px 高、全 8px 圆角的等距卡槽，间距统一 6px\n","new":"    uiGlow(ctx, t('level', app.round, app.level), 27, 15, 12, UIK.gold, 'rgba(255,213,77,0.45)', 'left', '800');\n    // 上行正中：标题（中文“蛟龙大战”/英文“Dragon Duel”，字号按英文自动收一档防溢出）——随视口居中\n    const st = t('shortTitle');\n    uiGlow(ctx, st, VIEW_W / 2, 15, st.length > 6 ? 16 : 19, '#eaf6ff', 'rgba(94,200,255,0.55)', 'center', '800');\n    ctx.save(); ctx.strokeStyle = 'rgba(49,226,200,0.55)'; ctx.lineWidth = 1;\n    ctx.beginPath(); ctx.moveTo(VIEW_W / 2 - 34, 27); ctx.lineTo(VIEW_W / 2 + 34, 27); ctx.stroke(); ctx.restore();\n    // 下行 y33..59：一排全 26px 高、全 8px 圆角的等距卡槽，间距统一 6px\n"},
    {"old":"    };\n    drawRow();\n}\n","new":"    };\n    // 横屏宽视口（C 档）：整排卡槽跟标题一起居中（竖屏 viewDx()=0 原样不动）\n    const hdx = viewDx();\n    if (hdx > 0) { ctx.save(); ctx.translate(hdx, 0); drawRow(); ctx.restore(); }\n    else drawRow();\n}\n"},
    {"old":"    if (!maze || !maze.cols || !maze.rows) return;\n    const maxW = 72, maxH = 72;\n    const scale = Math.min(maxW / maze.cols, maxH / maze.rows);\n","new":"    if (!maze || !maze.cols || !maze.rows) return;\n    // 横屏专属布局：小地图搬到右留白顶部（居中于右留白，顶距 24）；竖屏仍在底栏正中\n    const S = HUD_TOP === 0 ? sideLayout() : null;\n    const maxW = S ? Math.max(48, Math.min(120, S.rightW - 30)) : 72;\n    const maxH = S ? 104 : 72;\n    const scale = Math.min(maxW / maze.cols, maxH / maze.rows);\n"},
    {"old":"    const h = Math.max(20, Math.round(maze.rows * scale));\n    const bx = Math.round(VIEW_W / 2 - w / 2);\n    const by = Math.round(y + 64 - h / 2);\n    ctx.save();\n","new":"    const h = Math.max(20, Math.round(maze.rows * scale));\n    const bx = S ? Math.round(VIEW_W + S.rightW / 2 - w / 2) : Math.round(VIEW_W / 2 - w / 2);\n    const by = S ? 24 : Math.round(y + 64 - h / 2);\n    ctx.save();\n"},
    {"old":"function drawFoeEdgeMarkers(ctx, app) {\n    if (typeof MAP_SIZE === 'undefined' || MAP_SIZE === 'small') return;  // 小图不画\n    const g = app && app.game;\n    if (!g || !app.started || app.paused || app.screen !== 'playing' || app.generating || g.phase !== 'playing') return;\n","new":"function drawFoeEdgeMarkers(ctx, app) {\n    const g = app && app.game;\n    // 小图不画；但横屏宽图转回竖屏窄视口时地图比视口大，仍要边框指引\n    if (typeof MAP_SIZE === 'undefined' || MAP_SIZE === 'small') {\n        if (!g || !g.maze || (g.maze.cols * CELL <= VIEW_W && g.maze.rows * CELL <= MAP_ROWS * CELL)) return;\n    }\n    if (!g || !app.started || app.paused || app.screen !== 'playing' || app.generating || g.phase !== 'playing') return;\n"},
    {"old":"    const y = HUD_TOP + MAP_ROWS * CELL;\n    const bg = ctx.createLinearGradient(0, y, 0, VIEW_H);\n    bg.addColorStop(0, '#0d2547'); bg.addColorStop(0.5, '#091c39'); bg.addColorStop(1, '#050f24');\n    ctx.fillStyle = bg; ctx.fillRect(0, y, VIEW_W, VIEW_H - y);\n    // 确定性星尘（不消耗 rng，不动游戏状态）\n    for (let i = 0; i < 22; i++) {\n        const sx = (i * 67 + 11) % VIEW_W;\n        const sy = y + 6 + ((i * 43 + 9) % 116);\n        const tw = 0.3 + 0.7 * Math.abs(Math.sin(Date.now() / 900 + i * 1.3));\n        ctx.fillStyle = 'rgba(160,220,255,' + (tw * 0.4).toFixed(3) + ')';\n        ctx.fillRect(sx, sy, 2, 2);\n    }\n    ctx.fillStyle = 'rgba(94,200,255,0.35)'; ctx.fillRect(0, y, VIEW_W, 2);\n    // 提示文字：挪到底栏上沿、摇杆上方\n    {\n","new":"    const y = HUD_TOP + MAP_ROWS * CELL;\n    // 竖屏底栏（HUD 下方 472..600）：渐变 + 星尘 + 上沿亮线；\n    // 横屏专属布局 HUD_TOP=0、y=600，中间整块是游戏场景，不画底栏（留白底由 drawHudLandscape 画）\n    if (HUD_TOP > 0) {\n        const bg = ctx.createLinearGradient(0, y, 0, VIEW_H);\n        bg.addColorStop(0, '#0d2547'); bg.addColorStop(0.5, '#091c39'); bg.addColorStop(1, '#050f24');\n        ctx.fillStyle = bg; ctx.fillRect(0, y, VIEW_W, VIEW_H - y);\n        // 确定性星尘（不消耗 rng，不动游戏状态）\n        for (let i = 0; i < 22; i++) {\n            const sx = (i * 67 + 11) % VIEW_W;\n            const sy = y + 6 + ((i * 43 + 9) % 116);\n            const tw = 0.3 + 0.7 * Math.abs(Math.sin(Date.now() / 900 + i * 1.3));\n            ctx.fillStyle = 'rgba(160,220,255,' + (tw * 0.4).toFixed(3) + ')';\n            ctx.fillRect(sx, sy, 2, 2);\n        }\n        ctx.fillStyle = 'rgba(94,200,255,0.35)'; ctx.fillRect(0, y, VIEW_W, 2);\n    }\n    // 提示文字：挪到底栏上沿、摇杆上方（横屏专属布局下画在右留白小地图下方）\n    {\n"},
    {"old":"        if (app.hud.bannerTimer > 0) ctx.globalAlpha = Math.min(1, app.hud.bannerTimer / 0.4);\n        ctx.fillText(tip, VIEW_W / 2, y + 9); ctx.restore();\n    }\n    // 摇杆\n    const lh = typeof LEFT_HAND !== 'undefined' && LEFT_HAND;\n","new":"        if (app.hud.bannerTimer > 0) ctx.globalAlpha = Math.min(1, app.hud.bannerTimer / 0.4);\n        const TS = HUD_TOP === 0 ? sideLayout() : null;\n        if (TS) {\n            // 横屏：右留白小地图下沿（24+104+6）放一行小字，太长就只显示横幅/截短\n            const tx = VIEW_W + TS.rightW / 2, ty = 140;\n            const short = tip.length > 16 ? tip.slice(0, 16) + '…' : tip;\n            ctx.font = '700 8px \"Microsoft YaHei\", \"PingFang SC\", sans-serif';\n            ctx.fillText(short, tx, ty);\n        } else {\n            ctx.fillText(tip, VIEW_W / 2, y + 9);\n        }\n        ctx.restore();\n    }\n    // 摇杆（宽窗口时搬到画面外侧留白，见 ctrlLayout）\n    const lh = typeof LEFT_HAND !== 'undefined' && LEFT_HAND;\n"},
    // drawOverlay 已在 4h-5 替换为 overlayNew（含横屏 _of 适配 + 分享按钮），此 BACKFILL 亦删除
    // drawOverlay 已在 4h-5 替换为 overlayNew（含横屏 _of 适配 + 分享按钮），不再用 BACKFILL 修补
    {"old":"        if (worldW > viewW) x = Math.max(0, Math.min(worldW - viewW, hx - viewW / 2));\n        if (worldH > viewH) y = Math.max(0, Math.min(worldH - viewH, hy - viewH / 2));\n","new":"        if (worldW > viewW) x = Math.max(0, Math.min(worldW - viewW, hx - viewW / 2));\n        else x = (worldW - viewW) / 2; // 横屏宽视口中/大图（worldW<viewW）：水平居中显示（老泡儿 2026-12-28 C 档）\n        if (worldH > viewH) y = Math.max(0, Math.min(worldH - viewH, hy - viewH / 2));\n"},
    {"old":"}\nfunction render(ctx, app, options = {}) {\n","new":"}\n/** 首页 + 弹层绘制（老泡儿 2026-12-28）：\n *  - 竖屏：原样 1:1（drawHome + 弹层）；\n *  - 横屏首页（无弹层）：全宽专属布局 drawHomeLand（左品牌区 + 右按钮列，左右留白铺满）；\n *  - 横屏弹层（帮助/战绩/设置/好友榜）：仍按竖屏 312×600 等比缩进 312 高居中（homeFit），\n *    以专属首页为底、整屏压暗再画弹层。 */\nfunction drawHomeAndPanel(ctx, app) {\n    const fit = homeFit();\n    if (!fit) {\n        drawHome(ctx, app);\n        if (app.homePanel === 'help') drawHelpPage(ctx, app);\n        else if (app.homePanel === 'records') drawRecordsPanel(ctx, app);\n        else if (app.homePanel === 'settings') drawSettingsPanel(ctx, app);\n        else if (app.homePanel === 'friends') drawFriendsPanel(ctx, app);\n        return;\n    }\n    const land = homeLandLayout();\n    if (land) {\n        drawHomeLand(ctx, app);\n        if (!app.homePanel) return;\n        ctx.save();\n        ctx.fillStyle = 'rgba(3,10,17,0.78)';\n        ctx.fillRect(land.fullLeft, 0, land.fullW, VIEW_H);\n        ctx.restore();\n    } else {\n        const vw0 = VIEW_W, vh0 = VIEW_H;\n        const bg = ctx.createLinearGradient(0, 0, 0, vh0);\n        bg.addColorStop(0, '#041024'); bg.addColorStop(0.45, '#091d3c'); bg.addColorStop(1, '#040d1e');\n        ctx.fillStyle = bg; ctx.fillRect(0, 0, vw0, vh0);\n    }\n    const savedW = VIEW_W, savedH = VIEW_H, savedLayout = globalThis.__wxLayout, savedTop = HUD_TOP, savedRows = MAP_ROWS;\n    VIEW_W = BASE_VIEW_W;\n    VIEW_H = BASE_VIEW_H;\n    HUD_TOP = BASE_HUD_TOP;\n    MAP_ROWS = BASE_MAP_ROWS;\n    globalThis.__wxLayout = null; // 让 sideLayout/viewDx 回落竖屏基准，页内布局与竖屏完全一致\n    ctx.save();\n    ctx.translate(fit.offX, 0);\n    ctx.scale(fit.k, fit.k);\n    try {\n        if (!land) drawHome(ctx, app);\n        if (app.homePanel === 'help') drawHelpPage(ctx, app);\n        else if (app.homePanel === 'records') drawRecordsPanel(ctx, app);\n        else if (app.homePanel === 'settings') drawSettingsPanel(ctx, app);\n        else if (app.homePanel === 'friends') drawFriendsPanel(ctx, app);\n    } finally {\n        ctx.restore();\n        VIEW_W = savedW; VIEW_H = savedH; globalThis.__wxLayout = savedLayout; HUD_TOP = savedTop; MAP_ROWS = savedRows;\n    }\n}\nfunction render(ctx, app, options = {}) {\n"},
    {"old":"    if (app.screen === 'home') {\n        drawHome(ctx, app);\n        if (app.homePanel === 'help') drawHelpPage(ctx, app);\n        else if (app.homePanel === 'records') drawRecordsPanel(ctx, app);\n        else if (app.homePanel === 'settings') drawSettingsPanel(ctx, app);\n        else if (app.homePanel === 'friends') drawFriendsPanel(ctx, app);\n        void hud;\n","new":"    if (app.screen === 'home') {\n        drawHomeAndPanel(ctx, app);\n        void hud;\n"},
    {"old":"    if (app.generating) {\n        ctx.fillStyle = 'rgba(3,10,17,0.72)';\n        ctx.fillRect(0, HUD_TOP, VIEW_W, VIEW_H - HUD_TOP);\n        text(ctx, t('generating'), VIEW_W / 2, HUD_TOP + MAP_ROWS * CELL / 2, 18, '#8affdc', 'center', '700');\n","new":"    if (app.generating) {\n        const _side = HUD_TOP === 0 ? sideLayout() : null;\n        const _lx = _side ? -_side.leftW : 0;\n        const _lw = _side ? _side.leftW + VIEW_W + _side.rightW : VIEW_W;\n        ctx.fillStyle = 'rgba(3,10,17,0.72)';\n        ctx.fillRect(_lx, HUD_TOP, _lw, VIEW_H - HUD_TOP);\n        text(ctx, t('generating'), VIEW_W / 2, HUD_TOP + MAP_ROWS * CELL / 2, 18, '#8affdc', 'center', '700');\n"},
    {"old":"function drawPauseOverlay(ctx, started, app) {\n    ctx.fillStyle = 'rgba(3,10,17,0.66)';\n    ctx.fillRect(0, HUD_TOP, VIEW_W, MAP_ROWS * CELL);\n    const cx = VIEW_W / 2;\n","new":"function drawPauseOverlay(ctx, started, app) {\n    const _side = HUD_TOP === 0 ? sideLayout() : null;\n    const _lx = _side ? -_side.leftW : 0;\n    const _lw = _side ? _side.leftW + VIEW_W + _side.rightW : VIEW_W;\n    ctx.fillStyle = 'rgba(3,10,17,0.66)';\n    ctx.fillRect(_lx, HUD_TOP, _lw, MAP_ROWS * CELL);\n    const cx = VIEW_W / 2;\n"},
    {"old":"        screen: 'home', homePanel: null, runActive: false, setScreen, openHomePanel, closeHomePanel, openFriendsPanel,\n generating: false,\n","new":"        screen: 'home', homePanel: null, runActive: false, setScreen, openHomePanel, closeHomePanel, openFriendsPanel,\n        sharePending: false, sharePendingAt: 0, // 分享面板拉起期间冻结对局（老泡儿 2026-12-28）\n generating: false,\n"},
    {"old":"            const grant = () => {\n                reviveUsed++;\n                g.lives = 1;\n","new":"            const grant = () => {\n                reviveUsed++;\n                g.lives = 1;\n"},
    {"old":"        // keepRun（N 键局内换图，老泡儿 2026-12-28）：换张同关新图而已，命/头命/爆头计数/尾巴长度/本轮分全部原样带着走，\n        // 不能因为换图白送满命、把本轮分清零。\n        const carry = keepRun || (app.game && app.game.phase === 'victory');\n","new":"        // keepRun（N 键局内换图，老泡儿 2026-12-28）：换张同关新图而已，命/头命/爆头计数/尾巴长度/本轮分全部原样带着走，\n        // 不能因为换图白送满命、把本轮分清零（旧写法走非 victory 分支，换一次图直接满血+分数归零）。\n        const carry = keepRun || (app.game && app.game.phase === 'victory');\n"},
    {"old":"        applyLevel(app.level, app.round);\n        if (prefetched && prefetched.level === app.level && prefetched.round === app.round) {\n            currentTemplate = prefetched.template;\n","new":"        applyLevel(app.level, app.round);\n        if (prefetched && prefetched.level === app.level && prefetched.round === app.round && templateMatchesView(prefetched.template)) {\n            currentTemplate = prefetched.template;\n"},
    {"old":"        app.runActive = true;\n        shake = 0;\n","new":"        app.runActive = true;\n        shake = 0;\n"},
    {"old":"        if (generating) return;\n        const cached = usePrefetched && nextTemplateCache && nextTemplateCache.level === level ? nextTemplateCache : null;\n        // 有预生成缓存命中：直接同步开新关，不闪“地图生成中”色块，过关无缝切图\n","new":"        if (generating) return;\n        const cached = usePrefetched && nextTemplateCache && nextTemplateCache.level === level && templateMatchesView(nextTemplateCache.template) ? nextTemplateCache : null;\n        // 有预生成缓存命中：直接同步开新关，不闪“地图生成中”色块，过关无缝切图\n"},
    {"old":"    };\n    // 键盘 P/Esc 专用暂停切换；点击分发统一走 app.setScreen\n","new":"    };\n    app.setBanner = setBanner; // wxCommon 分享结算回调里也要弹提示（老泡儿 2026-12-28）\n    // 键盘 P/Esc 专用暂停切换；点击分发统一走 app.setScreen\n"},
    {"old":"    app.nextMap = () => { startLevelAsync(app.level, false, true); }; // N 键：再随机一张同关新图（命/分/尾巴原样保留，不白送满命）\n    // 初始：第 1 关，暂停等待「开始」\n    applyLevel(1);\n    nextLifeAt = TUNING.extraLifeScore; nextHeadLifeAt = TUNING.killLifeEvery; // 首关 applyLevel 已压过 tuning.env，阈值同步取配置值（否则首条命按默认 200/3 算）\n    currentTemplate = generateMaze(Date.now() ^ (Math.random() * 0x7fffffff)); // 启动先用小图秒开首页，中/大图点开始再异步生成\n    hud.mapName = currentTemplate.name;\n    app.game = makeGame();\n    const nearPauseButton = (x, y) => Math.hypot(x - PAUSE_BUTTON.x, y - PAUSE_BUTTON.y) <= PAUSE_BUTTON.r + 3;\n    // 键盘\n","new":"    app.nextMap = () => { startLevelAsync(app.level, false, true); }; // N 键：再随机一张同关新图（命/分/尾巴原样保留，不白送满命）\n    /** 当前视口+档位下，模板的行列数是否吻合（横竖屏切换后旧模板列数对不上 → 需要重建） */\n    const templateMatchesView = (tpl) => {\n        if (!tpl || !tpl.rows || !tpl.rows[0]) return false;\n        const o = getSingleMapOpts();\n        const cols = o ? o.cols : MAP_COLS, rows = o ? o.rows : MAP_ROWS;\n        return tpl.rows.length === rows && tpl.rows[0].length === cols;\n    };\n    /** 当前局地图尺寸是否跟视口+档位对得上 */\n    const gameMatchesView = (g) => {\n        if (!g || !g.maze) return false;\n        const o = getSingleMapOpts();\n        const cols = o ? o.cols : MAP_COLS, rows = o ? o.rows : MAP_ROWS;\n        return g.maze.cols === cols && g.maze.rows === rows;\n    };\n    // 初始：第 1 关，暂停等待「开始」（竖屏 13×17；横屏 17×13，都是小图秒生成，点开始直接沿用不闪「生成中」）\n    applyLevel(1);\n    nextLifeAt = TUNING.extraLifeScore; nextHeadLifeAt = TUNING.killLifeEvery; // 首关 applyLevel 已压过 tuning.env，阈值同步取配置值（否则首条命按默认 200/3 算）\n    currentTemplate = generateMaze(Date.now() ^ (Math.random() * 0x7fffffff), getSingleMapOpts());\n    hud.mapName = currentTemplate.name;\n    app.game = makeGame();\n    // 暂停键命中：竖屏按顶栏园钮（基准坐标）；横屏专属布局按左留白暂停卡矩形（原始逻辑坐标，含负 x）\n    const nearPauseButton = (x, y) => {\n        const L = landHudLayout();\n        if (L) { const b = L.pause; return x >= b.x - 4 && x <= b.x + b.w + 4 && y >= b.y - 4 && y <= b.y + b.h + 4; }\n        const hx = x - viewDx();\n        return Math.hypot(hx - PAUSE_BUTTON.x, y - PAUSE_BUTTON.y) <= PAUSE_BUTTON.r + 3;\n    };\n    // 键盘\n"},
    {"old":"    app.recordsOpen = false; app.settingsOpen = false; app.records = loadRecords();\n    const resetRunToIdle = () => {\n","new":"    app.recordsOpen = false; app.settingsOpen = false; app.records = loadRecords();\n    /** 把这一局彻底作废、退回「还没开局」的首页状态（不动本机最高分/战绩）：\n     *  阵亡后点了开始、或阵亡后在设置里换了地图档位，都走这里——死局不再保留，分享复活一并失效。\n     *  和「重玩游戏」（restartGame）的区别：不清档案、不关首页弹层。 */\n    const resetRunToIdle = () => {\n"},
    {"old":"        app.runActive = false;\n        bgm.stop();\n","new":"        app.runActive = false;\n        bgm.stop();\n"},
    {"old":"        nextTemplateCache = null;\n        currentTemplate = generateMaze(Date.now() & 0x7fffffff); // 重玩回首页先用小图秒开，中/大图点开始再异步生成\n        currentTemplate.level = 1; currentTemplate.round = 1;\n","new":"        nextTemplateCache = null;\n        // 回首页：小图按当前视口秒开（竖屏 13×17 / 横屏 17×13）；中/大图仍用默认小图秒开，点开始再异步生成\n        currentTemplate = generateMaze(Date.now() & 0x7fffffff, MAP_SIZE === 'small' ? getSingleMapOpts() : null);\n        currentTemplate.level = 1; currentTemplate.round = 1;\n"},
    {"old":"        control.fire = false; control.restart = false;\n        app.navGuide = null;\n        app.navGuide = null;\n","new":"        control.fire = false; control.restart = false;\n        app.navGuide = null;\n"},
    {"old":"    const nearMusicButton = (x, y) => Math.abs(x - MUSIC_BUTTON.x) <= MUSIC_BUTTON.w / 2 + 3 && Math.abs(y - MUSIC_BUTTON.y) <= MUSIC_BUTTON.h / 2 + 3;\n    // 结算页按钮命中区（与 drawOverlay 对齐）\n    const overlayCy = HUD_TOP + MAP_ROWS * CELL / 2;\n    const inMainButton = (x, y) => Math.abs(x - VIEW_W / 2) <= 88 && y >= overlayCy + 30 && y <= overlayCy + 68;\n    const inAdButton = (x, y) => Math.abs(x - VIEW_W / 2) <= 88 && y >= overlayCy + 76 && y <= overlayCy + 108;\n    const handleTapRaw = (x, y) => {\n        // ① 首页弹层：帮助 / 本机战绩 / 设置，同一时刻只可能开一个\n","new":"    const nearMusicButton = (x, y) => Math.abs(x - MUSIC_BUTTON.x) <= MUSIC_BUTTON.w / 2 + 3 && Math.abs(y - MUSIC_BUTTON.y) <= MUSIC_BUTTON.h / 2 + 3;\n    // 结算页按钮命中区（与 drawOverlay 对齐；中心 y 随横竖屏 HUD_TOP/MAP_ROWS 实时算）\n    const overlayCenterY = () => HUD_TOP + MAP_ROWS * CELL / 2;\n    const inMainButton = (x, y) => Math.abs(x - VIEW_W / 2) <= 88 && y >= overlayCenterY() + 30 && y <= overlayCenterY() + 68;\n    const inAdButton = (x, y) => Math.abs(x - VIEW_W / 2) <= 88 && y >= overlayCenterY() + 76 && y <= overlayCenterY() + 108;\n    const handleTapRaw = (x, y) => {\n        // 横屏专属布局：中间整块是场景（HUD_TOP=0、13 行，VIEW_H=312）；居中类 UI 仍按 312 基准布局，\n        // 命中前先减 viewDx() 折回基准坐标；弹层按 homeFit() 拟合缩放反算（竖屏原样 1:1）；\n        // 横屏首页（没开弹层）走全宽专属布局 homeLandLayout，直接用全宽逻辑坐标（x 可负、可超 VIEW_W）。\n        const hdx = viewDx();\n        const hx = x - hdx;\n        const _hf = homeFit();\n        const _landHome = !app.homePanel && app.screen === 'home' && !!homeLandLayout();\n        const tx = _landHome ? x : (_hf ? (x - _hf.offX) / _hf.k : hx); // 首页/弹层命中 x（竖屏 = x）\n        const ty = _landHome ? y : (_hf ? y / _hf.k : y);               // 首页/弹层命中 y（竖屏 = y）\n        // 暂停卡中心随视口实时算：命中 y 用 vy 折回竖屏基准（竖屏 268，横屏 156）\n        const vy = y - ((HUD_TOP + MAP_ROWS * CELL / 2) - 268);\n        // ① 首页弹层：帮助 / 本机战绩 / 设置，同一时刻只可能开一个\n"},
    {"old":"            // 只认按钮：关闭 / 下一页，点屏幕别处不翻页、不关面板\n            if (nearHelpClose(x, y)) { closeHomePanel(); return true; }\n            if (nearHelpNext(x, y)) {\n                app.helpPage = (app.helpPage + 1) % HELP_COUNT; app.helpAnim = 0;\n","new":"            // 只认按钮：关闭 / 下一页，点屏幕别处不翻页、不关面板\n            if (nearHelpClose(tx, ty)) { closeHomePanel(); return true; }\n            if (nearHelpNext(tx, ty)) {\n                app.helpPage = (app.helpPage + 1) % HELP_COUNT; app.helpAnim = 0;\n"},
    {"old":"            // 好友榜：只认关闭键，点榜单别处吞掉不关、不穿透到设置项\n            if (nearRect(PANEL_CLOSE, x, y)) { closeHomePanel(); return true; }\n            return true;\n","new":"            // 好友榜：只认关闭键，点榜单别处吞掉不关、不穿透到设置项\n            if (nearRect(PANEL_CLOSE, tx, ty)) { closeHomePanel(); return true; }\n            return true;\n"},
    {"old":"            // 只认关闭按钮（战绩面板与设置面板），点屏幕别处吞掉不关\n            if (nearRect(PANEL_CLOSE, x, y)) { closeHomePanel(); return true; }\n            if (nearRect(SET_MUSIC, x, y)) {\n                MUSIC_ON = !MUSIC_ON;\n","new":"            // 只认关闭按钮（战绩面板与设置面板），点屏幕别处吞掉不关\n            if (nearRect(PANEL_CLOSE, tx, ty)) { closeHomePanel(); return true; }\n            if (nearRect(SET_MUSIC, tx, ty)) {\n                MUSIC_ON = !MUSIC_ON;\n"},
    {"old":"            }\n            if (nearRect(SET_SFX, x, y)) {\n                SFX_ON = !SFX_ON;\n","new":"            }\n            if (nearRect(SET_SFX, tx, ty)) {\n                SFX_ON = !SFX_ON;\n"},
    {"old":"            }\n            if (nearRect(SET_LANG, x, y)) { app.setLang(LANG === 'zh' ? 'en' : 'zh'); return true; }\n            if (nearRect(SET_LEFT, x, y)) {\n                LEFT_HAND = !LEFT_HAND;\n","new":"            }\n            if (nearRect(SET_LANG, tx, ty)) { app.setLang(LANG === 'zh' ? 'en' : 'zh'); return true; }\n            if (nearRect(SET_LEFT, tx, ty)) {\n                LEFT_HAND = !LEFT_HAND;\n"},
    {"old":"            }\n            if (nearRect(SET_ORIENT, x, y)) {\n                // 横竖屏切换（老泡儿 2026-12-28）：调 wx.setDeviceOrientation，成功后窗口尺寸变了由\n","new":"            }\n            if (nearRect(SET_ORIENT, tx, ty)) {\n                // 横竖屏切换（老泡儿 2026-12-28）：调 wx.setDeviceOrientation，成功后窗口尺寸变了由\n"},
    {"old":"            if (!(typeof NET_ENABLED !== 'undefined' && NET_ENABLED) || app.netMode !== 'net') {\n                // 游戏中禁用地图大小切换（只在开新局时生效）：进行中/过关结算/暂停回首页一律锁死，点了不切换\n                if (mapSizeLocked(app)) {\n","new":"            if (!(typeof NET_ENABLED !== 'undefined' && NET_ENABLED) || app.netMode !== 'net') {\n                // 游戏中禁用地图大小切换（只在开新局时生效）：正在玩 / 暂停回首页但局未结束都锁死，点了不切换\n                if (mapSizeLocked(app)) {\n"},
    {"old":"                    for (const [b, size] of mapBtns) {\n                        if (nearRect(b, x, y, 2)) {\n                            return true; // 吃掉点击，不做任何事\n","new":"                    for (const [b, size] of mapBtns) {\n                        if (nearRect(b, tx, ty, 2)) {\n                            return true; // 吃掉点击，不做任何事\n"},
    {"old":"                    for (const [b, size] of mapBtns) {\n                        if (nearRect(b, x, y, 2)) {\n                            // 换档后一律作废重来（分享复活一并失效），下次开始按新档开新局。\n","new":"                    for (const [b, size] of mapBtns) {\n                        if (nearRect(b, tx, ty, 2)) {\n                            // 换档后一律作废重来（分享复活一并失效），下次开始按新档开新局。\n"},
    {"old":"            // 首页模式切换：netEnabled 才出现，点击在单机/联网之间切换，不开跑\n            if (typeof NET_ENABLED !== 'undefined' && NET_ENABLED && x >= 100 && x <= 212 && y >= 385 && y <= 400) {\n                app.netMode = app.netMode === 'net' ? 'single' : 'net';\n","new":"            // 首页模式切换：netEnabled 才出现，点击在单机/联网之间切换，不开跑\n            if (typeof NET_ENABLED !== 'undefined' && NET_ENABLED && tx >= 100 && tx <= 212 && ty >= 385 && ty <= 400) {\n                app.netMode = app.netMode === 'net' ? 'single' : 'net';\n"},
    {"old":"            }\n            if (nearHome(HOME_START, x, y)) {\n                // 隐私授权必须在用户手势内触发（老泡儿 2026-12-28）：同意/拒绝都不拦着进游戏\n","new":"            }\n            if (nearHome(HOME_START, tx, ty)) {\n                // 隐私授权必须在用户手势内触发（老泡儿 2026-12-28）：同意/拒绝都不拦着进游戏\n"},
    {"old":"                app.setScreen('playing'); bgm.play(app.level);\n                // 单机中/大地图：boot 只生成小图秒开首页，这里再走异步生成所选档位地图（先画“地图生成中…”）\n                if (!wasRunActive && app.netMode !== 'net' && typeof MAP_SIZE !== 'undefined' && MAP_SIZE !== 'small') startLevelAsync(app.level);\n                return true;\n            }\n            if (nearHome(HOME_BEST, x, y)) { openHomePanel('records'); return true; }\n            if (nearHome(HOME_HELP, x, y)) { openHomePanel('help'); return true; }\n            if (nearHome(HOME_SETTINGS, x, y)) { if (app.screen === 'playing') return true; openHomePanel('settings'); return true; }\n            if (nearHome(HOME_FRIENDS, x, y)) { openHomePanel('friends'); return true; }\n            if (nearHome(HOME_SUBSCRIBE, x, y)) {\n                // 订阅消息必须在「用户点击的 touchend」同步栈里申请（小游戏端硬规矩，老泡儿 2026-12-29 真机踩坑）：\n","new":"                // 要重建地图（中/大档位或视口不匹配）时「三二一开跑」由 startLevel 里播，这里不重建才播，避免叠两遍\n                const _needRebuild = app.netMode !== 'net' && ((!wasRunActive && (MAP_SIZE !== 'small' || !gameMatchesView(app.game))) || (wasRunActive && MAP_SIZE === 'small' && !gameMatchesView(app.game)));\n                app.setScreen('playing'); bgm.play(app.level);\n                if (!_needRebuild) sfx.play('start'); // 首页点开始 = 三二一开跑\n                // 单机：视口/档位对不上（中/大档位，或横竖屏切换后模板列数变了）→ 异步重建；小图且模板吻合直接沿用\n                if (app.netMode !== 'net') {\n                    if (!wasRunActive && (MAP_SIZE !== 'small' || !gameMatchesView(app.game))) startLevelAsync(app.level);\n                    else if (wasRunActive && MAP_SIZE === 'small' && !gameMatchesView(app.game)) startLevelAsync(app.level, false, true);\n                }\n                return true;\n            }\n            if (nearHome(HOME_BEST, tx, ty)) { openHomePanel('records'); return true; }\n            if (nearHome(HOME_HELP, tx, ty)) { openHomePanel('help'); return true; }\n            if (nearHome(HOME_SETTINGS, tx, ty)) { if (app.screen === 'playing') return true; openHomePanel('settings'); return true; }\n            if (HANDLE_FRIENDS_ENABLED && nearHome(HOME_FRIENDS, tx, ty)) { openFriendsPanel(); return true; } // 好友榜入口 2026-12-29 隐藏（老泡儿选 B）\n            if (nearHome(HOME_SUBSCRIBE, tx, ty)) {\n                // 订阅消息必须在「用户点击的 touchend」同步栈里申请（小游戏端硬规矩，老泡儿 2026-12-29 真机踩坑）：\n"},
    {"old":"            }\n            if (nearHome(HOME_PRIVACY, x, y)) { if (typeof globalThis.__mazePrivacyLinkTap === 'function') globalThis.__mazePrivacyLinkTap(); return true; }\n            // 首页点头像（龙头徽章）：弹一颗淡淡的粉心上漂渐隐 + 软萌音效（老泡儿 2026-12-27）\n            if (Math.hypot(x - HOME_AVATAR.x, y - HOME_AVATAR.y) <= HOME_AVATAR.r) {\n                if (!app.homeHearts) app.homeHearts = [];\n","new":"            }\n            if (nearHome(HOME_PRIVACY, tx, ty)) { if (typeof globalThis.__mazePrivacyLinkTap === 'function') globalThis.__mazePrivacyLinkTap(); return true; }\n            // 首页点头像（龙头徽章）：弹一颗淡淡的粉心上漂渐隐 + 软萌音效（老泡儿 2026-12-27）\n            const _av = homeAvatar();\n            if (Math.hypot(tx - _av.x, ty - _av.y) <= _av.r) {\n                if (!app.homeHearts) app.homeHearts = [];\n"},
    {"old":"                app.homeHearts.push({\n                    x, y,\n                    born: Date.now(),\n","new":"                app.homeHearts.push({\n                    x: tx, y: ty,\n                    born: Date.now(),\n"},
    // 2026-12-31 删掉这条过期补丁：handleTap 已在「页面体系 ④」整段重写成 handleTapRaw（结算卡命中已是 ovx/ovy + overlayFit 逆变换），此处旧锚点必 count=0 让构建假死。
    // 2026-12-31 同上：handleTapRaw 重写后已是 ovx/ovy 口径，这条 x,y→ovx,ovy 补丁锚点不存在，删。
    {"old":"        if (app.screen === 'paused') {\n            if (nearRect(PAUSE_RESUME, x, y)) { app.setScreen('playing'); return true; }\n            if (nearRect(PAUSE_HOME, x, y)) { app.setScreen('home'); return true; }\n            if (nearRect(RESTART_GAME, x, y)) { app.restartGame(); return true; }\n            return true;\n","new":"        if (app.screen === 'paused') {\n            if (nearRect(PAUSE_RESUME, hx, vy)) {\n                // 横竖屏切换后旧局地图列数对不上宽视口：继续时重建同关新图（命/分/尾巴原样带过去）\n                if (app.netMode !== 'net' && MAP_SIZE === 'small' && !gameMatchesView(app.game)) startLevelAsync(app.level, false, true);\n                else app.setScreen('playing');\n                return true;\n            }\n            if (nearRect(PAUSE_HOME, hx, vy)) { app.setScreen('home'); return true; }\n            if (nearRect(RESTART_GAME, hx, vy)) { app.restartGame(); return true; }\n            return true;\n"},
    {"old":"        }\n        if (y >= HUD_TOP && y < HUD_TOP + MAP_ROWS * CELL && x >= 0 && x < MAP_COLS * CELL) {\n            // 大地图摄像机平移：屏幕点 → 世界格（单机 cam=(0,0) 时与原算式一致）\n            const cam = cameraOf(app.game);\n            const gx = Math.floor((x + cam.x) / CELL), gy = Math.floor((y - HUD_TOP + cam.y) / CELL);\n            const path = navFindPath(app.game.maze, app.game.player.cells[0], { x: gx, y: gy });\n            if (path) {\n                app.navGuide = { path, stepsLeft: path.length - 1 };\n                app.game.setDirection({ x: path[1].x - path[0].x, y: path[1].y - path[0].y });\n                if (devNet) devNet.sendIntent({ turn: { x: path[1].x - path[0].x, y: path[1].y - path[0].y } });\n            }\n","new":"        }\n        // 点格引导：可视区域按当前宽视口（横屏宽迷宫 x 可到 VIEW_W）；屏幕点 → 世界格再按地图边界 guard\n        if (y >= HUD_TOP && y < HUD_TOP + MAP_ROWS * CELL && x >= 0 && x < VIEW_W) {\n            // 大地图摄像机平移：屏幕点 → 世界格（单机 cam=(0,0) 时与原算式一致）\n            const cam = cameraOf(app.game);\n            const maze = app.game.maze;\n            const gx = Math.floor((x + cam.x) / CELL), gy = Math.floor((y - HUD_TOP + cam.y) / CELL);\n            if (gx >= 0 && gy >= 0 && gx < maze.cols && gy < maze.rows) {\n                const path = navFindPath(maze, app.game.player.cells[0], { x: gx, y: gy });\n                if (path) {\n                    app.navGuide = { path, stepsLeft: path.length - 1 };\n                    app.game.setDirection({ x: path[1].x - path[0].x, y: path[1].y - path[0].y });\n                    if (devNet) devNet.sendIntent({ turn: { x: path[1].x - path[0].x, y: path[1].y - path[0].y } });\n                }\n            }\n"},
    {"old":"    surface.onTouchTap(handleTap);\n    surface.onPointerDown((x, y) => {\n        sfx.unlock();\n        handleTap(x, y);\n    });","new":"    surface.onTouchTap(handleTap);\n    // 横屏/竖屏切换或 PC 拉窗口（老泡儿 2026-12-28 C 档）：视口列数变了 → 进行中的单机小图局按新视口重建同关图\n    // （startLevelAsync 自带 generating 守卫；首页/暂停/结算页不在这动，由「开始/继续」处按 gameMatchesView 决定）\n    globalThis.__mazeOnViewResize = () => {\n        try {\n            if (!app.game || generating || app.generating) return;\n            if (app.netMode === 'net' || MAP_SIZE !== 'small') return;\n            if (app.screen !== 'playing' || !app.runActive || app.paused) return;\n            if (app.game.phase !== 'playing' && app.game.phase !== 'victory_delay') return;\n            if (gameMatchesView(app.game)) return;\n            startLevelAsync(app.level, false, true);\n        } catch (e) {}\n    };\n    surface.onPointerDown((x, y) => {\n        sfx.unlock();\n        handleTap(x, y);\n        // 浏览器/工具鼠标点击没有 touchend：pointerdown 里直接 flush 分享回放（微信端本回调被禁用，不会双发）\n        try { if (typeof globalThis.__mazeReplayShareFlush === 'function') globalThis.__mazeReplayShareFlush(); } catch (e) {}\n    });"},
    {"old":"        if (id === control.joyId) {\n            const dx = x - JOYSTICK.x;\n            const dy = y - JOYSTICK.y;\n            const len = Math.hypot(dx, dy) || 1;\n","new":"        if (id === control.joyId) {\n            const S = ctrlLayout().stick;\n            const dx = x - S.x;\n            const dy = y - S.y;\n            const len = Math.hypot(dx, dy) || 1;\n"},
    {"old":"        last = now;\n        // 分享期间游戏冻结（老泡儿 2026-12-28 实测：分享面板开着游戏还在跑，回来人已经死了）：\n","new":"        last = now;\n        const netOn = !!(devNet && devNet.state === 'open');\n        const isNet = app.netMode === 'net' && netOn;\n        // 分享期间游戏冻结（老泡儿 2026-12-28 实测：分享面板开着游戏还在跑，回来人已经死了）：\n"},
    {"old":"        if (app.sharePending && Date.now() - (app.sharePendingAt || 0) > 30000) app.sharePending = false;\n        const netOn = !!(devNet && devNet.state === 'open');\n        const isNet = app.netMode === 'net' && netOn;\n        if (app.screen === 'playing' && !generating && !isNet && !app.sharePending)\n","new":"        if (app.sharePending && Date.now() - (app.sharePendingAt || 0) > 30000) app.sharePending = false;\n        if (app.screen === 'playing' && !generating && !isNet && !app.sharePending)\n"},
    {"old":"    const cssLayout = () => {\n        let ww = 375, wh = 667;\n        try {\n            const wi = (typeof wx.getWindowInfo === 'function') ? wx.getWindowInfo() : (typeof wx.getSystemInfoSync === 'function' ? wx.getSystemInfoSync() : null);\n            if (wi && wi.windowWidth) { ww = wi.windowWidth; wh = wi.windowHeight || wh; }\n        } catch (e) {}\n        const sc = Math.min(ww / 312, wh / 600);\n        return { ww, wh, sc, ox: (ww - 312 * sc) / 2, oy: (wh - 600 * sc) / 2 };\n    };\n","new":"    const cssLayout = () => {\n        let ww = 375, wh = 667, dpr = 1;\n        try {\n            const wi = (typeof wx.getWindowInfo === 'function') ? wx.getWindowInfo() : (typeof wx.getSystemInfoSync === 'function' ? wx.getSystemInfoSync() : null);\n            if (wi && wi.windowWidth) { ww = wi.windowWidth; wh = wi.windowHeight || wh; dpr = wi.pixelRatio || 1; }\n        } catch (e) {}\n        // 与 relayout 同一口径（老泡儿 2026-12-28）：横屏专属布局竖向 13 格、与竖屏同缩放，横向按 150px 留白取整列数；\n        // 首页整页按 homeFit() 缩进 312 高（k=312/600）。原生按钮/分享键跟着对位。\n        const physW = Math.round(ww * dpr), physH = Math.round(wh * dpr);\n        const land = physW > physH * 1.15;\n        const rawCols = wideViewCols(physW, physH, dpr);\n        const vw = land ? ((typeof MAP_SIZE !== \"undefined\" && MAP_SIZE === \"small\") ? LAND_MAP_COLS : rawCols) * CELL : BASE_VIEW_W;\n        const vh = land ? LAND_VIEW_H : BASE_VIEW_H;\n        const sc = land ? (physH / LAND_VIEW_H) / dpr : Math.min(ww / vw, wh / vh);\n        const k = land ? LAND_VIEW_H / BASE_VIEW_H : 1;\n        const offX = land ? (vw - BASE_VIEW_W * k) / 2 : 0; // 首页拟合 x 偏移（逻辑 px）\n        return { ww, wh, sc, ox: (ww - vw * sc) / 2, oy: (wh - vh * sc) / 2, k, offX };\n    };\n"},
    {"old":"            const L = cssLayout();\n            const left = Math.round(L.ox + 10 * L.sc);\n            const top = Math.round(L.oy + 530 * L.sc);\n            gameClubBtn = wx.createGameClubButton({\n","new":"            const L = cssLayout();\n            // 首页整页拟合（横屏 k=312/600）：按钮按首页坐标 (10,530..586) 换算到屏幕\n            const left = Math.round(L.ox + (L.offX + 10 * L.k) * L.sc);\n            const top = Math.round(L.oy + (530 * L.k) * L.sc);\n            gameClubBtn = wx.createGameClubButton({\n"},
    {"old":"                    left: Math.round(L.ww / 2 - 64),\n                    top: Math.round(L.oy + 80 * L.sc),\n                    height: 40,\n","new":"                    left: Math.round(L.ww / 2 - 64),\n                    top: Math.round(L.oy + 80 * L.k * L.sc),\n                    height: 40,\n"},
    {"old":"globalThis.__mazeTest.drawMiniMap = drawMiniMap;\nglobalThis.__mazeTest.HUD_TOP = HUD_TOP;\nglobalThis.__mazeTest.CELL = CELL;\nglobalThis.__mazeTest.VIEW_W = VIEW_W;\nglobalThis.__mazeTest.VIEW_H = VIEW_H;\nglobalThis.__mazeTest.tapHelpStep = tapHelpStep;\n","new":"globalThis.__mazeTest.drawMiniMap = drawMiniMap;\nglobalThis.__mazeTest.CELL = CELL;\n// 横屏专属布局：HUD_TOP / MAP_ROWS 随视口动态变化，导出 getter 供测试读实时值\nObject.defineProperty(globalThis.__mazeTest, 'HUD_TOP', { get: () => HUD_TOP, enumerable: true, configurable: true });\nObject.defineProperty(globalThis.__mazeTest, 'MAP_ROWS', { get: () => MAP_ROWS, enumerable: true, configurable: true });\nglobalThis.__mazeTest.BASE_HUD_TOP = BASE_HUD_TOP;\nglobalThis.__mazeTest.BASE_MAP_ROWS = BASE_MAP_ROWS;\nglobalThis.__mazeTest.sideLayout = sideLayout;\nglobalThis.__mazeTest.landHudLayout = landHudLayout;\n// 横屏 C 档：VIEW_W 随视口动态变化，导出 getter 供测试读实时值；BASE_VIEW_W 为竖屏基准 312\nObject.defineProperty(globalThis.__mazeTest, 'VIEW_W', { get: () => VIEW_W, enumerable: true, configurable: true });\nglobalThis.__mazeTest.BASE_VIEW_W = BASE_VIEW_W;\nglobalThis.__mazeTest.BASE_VIEW_H = BASE_VIEW_H;\nglobalThis.__mazeTest.LAND_MAP_ROWS = LAND_MAP_ROWS;\nglobalThis.__mazeTest.LAND_VIEW_H = LAND_VIEW_H;\nglobalThis.__mazeTest.WIDE_GUTTER = WIDE_GUTTER;\nglobalThis.__mazeTest.WIDE_MIN_GUTTER_CSS = WIDE_MIN_GUTTER_CSS;\nglobalThis.__mazeTest.wideViewCols = wideViewCols;\nglobalThis.__mazeTest.viewDx = viewDx;\nglobalThis.__mazeTest.homeFit = homeFit;\nglobalThis.__mazeTest.homeLandLayout = homeLandLayout;\nglobalThis.__mazeTest.drawHomeLand = drawHomeLand;\nglobalThis.__mazeTest.overlayFit = overlayFit;\nObject.defineProperty(globalThis.__mazeTest, 'VIEW_H', { get: () => VIEW_H, enumerable: true, configurable: true });\nglobalThis.__mazeTest.tapHelpStep = tapHelpStep;\n"},
    {"old":"globalThis.__mazeTest.drawOverlay = drawOverlay;\nglobalThis.__mazeTest.PANEL_CLOSE = PANEL_CLOSE;\n","new":"globalThis.__mazeTest.drawOverlay = drawOverlay;\nglobalThis.__mazeTest.drawPauseOverlay = drawPauseOverlay;\nglobalThis.__mazeTest.drawKeyHint = drawKeyHint;\nglobalThis.__mazeTest.getShowKeyHints = () => SHOW_KEY_HINTS;\nglobalThis.__mazeTest.PANEL_CLOSE = PANEL_CLOSE;\n"},
    // 音效 v6（老泡儿 2026-12-28 选定清单）：微信版胜利曲等待时长按 TUNING.timeScale 折算（手机端 0.6 倍速）
    // 尾部残影 / NPC 开火音效 / 死端不给分（老泡儿 2026-12-28 要求；05_01 直改 game.js 后 2026-12-29 回填构建脚本）
    {"old":"                    if (!okNoise) blip(660, 0.09, 'sine', 0.07, 990);          // 无噪声节点环境回退\n                    break;\n                }\n                case 'hitEnemy': {\n                    // 玩家打掉敌人尾巴（老泡儿 2026-12-28 选定 fire/08 啵唧弹射）：\n                    // 快速上滑泡泡 520→1900 + 弹射气流噪声 + 高频击点 + 低频弹射感。\n","new":"                    if (!okNoise) blip(660, 0.09, 'sine', 0.07, 990);          // 无噪声节点环境回退\n                    break;\n                }\n                case 'enemyShoot': {\n                    // NPC 发射子弹音：与玩家同款「经典啵泡泡」，但音量降 70%（所有 gain ×0.3）。\n                    // 老泡儿 2026-12-28：NPC 开火声太响、和玩家发射声混在一起分不清谁在打，降一档让玩家声为主。\n                    blip(420, 0.13, 'sine', 0.27, 1350);                         // 泡泡上滑 ×0.3\n                    const okNoise = noiseBurst(0.006, 0.075, 'highpass', 3000);  // 高频击点 ×0.3\n                    noiseBurst(0.07, 0.048, 'bandpass', 1200, 0.8, 350);        // 轻气声 ×0.3\n                    if (!okNoise) blip(660, 0.09, 'sine', 0.021, 990);          // 无噪声节点环境回退 ×0.3\n                    break;\n                }\n                case 'hitEnemy': {\n                    // 玩家打掉敌人尾巴（老泡儿 2026-12-28 选定 fire/08 啵唧弹射）：\n                    // 快速上滑泡泡 520→1900 + 弹射气流噪声 + 高频击点 + 低频弹射感。\n"},
    {"old":"        this.floatTexts = []; // 爆头/对撞得分浮字（显示在头消失处）\n        this.lastScorePos = null; // 最近一次得分位置（爆头/对撞/吃果/自爆）：奖励命 1UP 标志落在这里\n        this.corpses = []; // 头头对撞失败方尸体：原色→深灰→透明，2 秒后消失\n        this.phase = 'playing';\n        this.victoryDelayTimer = 0; // 全清后自由活动倒计时（秒）\n        this.rageCheckTimer = 10; // 最后一只 NPC 狂暴检定倒计时（每 10 秒一次，30% 概率）\n","new":"        this.floatTexts = []; // 爆头/对撞得分浮字（显示在头消失处）\n        this.lastScorePos = null; // 最近一次得分位置（爆头/对撞/吃果/自爆）：奖励命 1UP 标志落在这里\n        this.corpses = []; // 头头对撞失败方尸体：原色→深灰→透明，2 秒后消失\n        this.tailGhosts = []; // 尾部残影：被打掉的一节尾巴留原色→渐灰1秒→灰3秒→消失1秒（老泡儿 2026-12-28）\n        this.phase = 'playing';\n        this.victoryDelayTimer = 0; // 全清后自由活动倒计时（秒）\n        this.rageCheckTimer = 10; // 最后一只 NPC 狂暴检定倒计时（每 10 秒一次，30% 概率）\n"},
    {"old":"            this.updateFloatTexts(dt);\n            this.updateEnemyColors();\n            this.updateCorpses(dt);\n            // 吃果子在 updateFruits 里已处理（玩家分+1/长一节），无需重复。\n            if (this.victoryDelayTimer <= 0) {\n                this.phase = 'victory';\n","new":"            this.updateFloatTexts(dt);\n            this.updateEnemyColors();\n            this.updateCorpses(dt);\n            this.updateTailGhosts(dt); // 尾部残影动画（老泡儿 2026-12-28）\n            // 吃果子在 updateFruits 里已处理（玩家分+1/长一节），无需重复。\n            if (this.victoryDelayTimer <= 0) {\n                this.phase = 'victory';\n"},
    {"old":"        if (e.warning > 0) { this.enemiesRemaining--; return; } // 预警中死亡同样算死亡，计数减 1（不记击杀/得分）\n        this.kills++;\n        this.enemiesRemaining--; // NPC 总数减 1，剩 0 时胜利\n        this.score += cause === 'deadend' ? 5 : 10;\n        if (headAt) this.lastScorePos = { x: headAt.x, y: headAt.y };\n        this.spawnCooldown = 0.6;\n        if (this.events && this.events.onKill) this.events.onKill(e, this.getLocalPlayer());\n","new":"        if (e.warning > 0) { this.enemiesRemaining--; return; } // 预警中死亡同样算死亡，计数减 1（不记击杀/得分）\n        this.kills++;\n        this.enemiesRemaining--; // NPC 总数减 1，剩 0 时胜利\n        this.score += cause === 'deadend' ? 0 : 10; // 死路自爆不给玩家加分（老泡儿 2026-12-28）\n        if (headAt) this.lastScorePos = { x: headAt.x, y: headAt.y };\n        this.spawnCooldown = 0.6;\n        if (this.events && this.events.onKill) this.events.onKill(e, this.getLocalPlayer());\n"},
    {"old":"                        }\n                    }\n                    else {\n                        p.cells.length -= 1;\n                        this.syncTrail(p);\n                        if (this.getLocalPlayer() && this.getLocalPlayer().cells.length >= 1) { if (this.getLocalPlayer().cells.length <= 1) { this.fruitTimer = 0; this.spawnFruit(); } else { this.fruitTimer = Math.min(this.fruitTimer, (TUNING.fruitIntervalMin + this.rng.next() * (TUNING.fruitIntervalMax - TUNING.fruitIntervalMin)) * TUNING.timeScale * fruitLengthScale(this.getLocalPlayer().cells.length)); } } // 尾部被击中：剩1头且场上无果立刻刷，>=2节按新节数重算\n                        (_f = (_e = this.events).onHit) === null || _f === void 0 ? void 0 : _f.call(_e, p, 'player'); // 敌人打掉玩家尾巴 → 悠悠气泡\n                    }\n","new":"                        }\n                    }\n                    else {\n                        // 先算脱落位置，再减少龙尾（老泡儿 2026-12-29：残影不能跳到行进方向前一格）。\n                        //   龙在格间移动时尾节实际渲染位置 = trail[n-1]→trail[n] 按 moveProgress 插值（同 drawCreature 口径），\n                        //   不能直接存 cells 整数格坐标（否则残影画在格中心、龙尾实际在格间 → 视觉跳格）。\n                        //   trail 必须在 cells.length/syncTrail 之前取：syncTrail 会把尾端延伸格 trail[n] 裁掉。\n                        const ghostN = p.cells.length;\n                        const ghostT = Math.min(1, Math.max(0, p.moveProgress || 0));\n                        const ghostTrail = p.trail || [];\n                        const ghostCur = ghostTrail[ghostN - 1] || p.cells[ghostN - 1] || { x: 0, y: 0 };\n                        const ghostPrev = ghostTrail[ghostN] || ghostCur;\n                        const tailCut = { x: ghostPrev.x + (ghostCur.x - ghostPrev.x) * ghostT, y: ghostPrev.y + (ghostCur.y - ghostPrev.y) * ghostT }; // 脱落点精确位置（浮点格坐标，绘制时 +0.5 补格中心偏移）\n                        const tailPrev = p.cells[p.cells.length - 2] || p.cells[p.cells.length - 1];\n                        const bdx = tailPrev ? (p.cells[p.cells.length - 1].x - tailPrev.x) : 0, bdy = tailPrev ? (p.cells[p.cells.length - 1].y - tailPrev.y) : 0;\n                        const bl = Math.hypot(bdx, bdy);\n                        p.cells.length -= 1;\n                        this.syncTrail(p);\n                        this.tailGhosts.push({\n                                cells: [tailCut],\n                                dir: { x: p.dir.x, y: p.dir.y },\n                                // 刚出生叠格时尾节与前一节同格 → 零向量，兜底用 -dir（尾巴朝身后）\n                                tailDir: bl > 0 ? { x: bdx / bl, y: bdy / bl } : { x: -p.dir.x, y: -p.dir.y },\n                                color: p.color || '#ffffff',\n                                accent: p.accent || '#ffffff',\n                                age: 0,\n                            });\n                        if (this.getLocalPlayer() && this.getLocalPlayer().cells.length >= 1) { if (this.getLocalPlayer().cells.length <= 1) { this.fruitTimer = 0; this.spawnFruit(); } else { this.fruitTimer = Math.min(this.fruitTimer, (TUNING.fruitIntervalMin + this.rng.next() * (TUNING.fruitIntervalMax - TUNING.fruitIntervalMin)) * TUNING.timeScale * fruitLengthScale(this.getLocalPlayer().cells.length)); } } // 尾部被击中：剩1头且场上无果立刻刷，>=2节按新节数重算\n                        (_f = (_e = this.events).onHit) === null || _f === void 0 ? void 0 : _f.call(_e, p, 'player'); // 敌人打掉玩家尾巴 → 悠悠气泡\n                    }\n"},
    {"old":"            dir, owner: 'enemy', life: TUNING.bulletLifeTiles / TUNING.bulletSpeed,\n        });\n        e.shootFlash = 0.18; // 敌人吐弹张嘴\n        (_b = (_a = this.events).onShoot) === null || _b === void 0 ? void 0 : _b.call(_a);\n    }\n    /** NPC 按尾巴长度对范围内最近玩家的关系动态变色：比最近玩家长=红，一样长=黄，比最近玩家短=绿。 */\n    updateEnemyColors() {\n","new":"            dir, owner: 'enemy', life: TUNING.bulletLifeTiles / TUNING.bulletSpeed,\n        });\n        e.shootFlash = 0.18; // 敌人吐弹张嘴\n        (_b = (_a = this.events).onEnemyShoot) === null || _b === void 0 ? void 0 : _b.call(_a);\n    }\n    /** NPC 按尾巴长度对范围内最近玩家的关系动态变色：比最近玩家长=红，一样长=黄，比最近玩家短=绿。 */\n    updateEnemyColors() {\n"},
    {"old":"            }\n            return;\n        }\n        c.cells.length -= amount;\n        this.syncTrail(c);\n        if (c.kind === 'player') if (this.getLocalPlayer() && this.getLocalPlayer().cells.length >= 1) { if (this.getLocalPlayer().cells.length <= 1) { this.fruitTimer = 0; this.spawnFruit(); } else { this.fruitTimer = Math.min(this.fruitTimer, (TUNING.fruitIntervalMin + this.rng.next() * (TUNING.fruitIntervalMax - TUNING.fruitIntervalMin)) * TUNING.timeScale * fruitLengthScale(this.getLocalPlayer().cells.length)); } } // 尾部被击中：剩1头且场上无果立刻刷，>=2节按新节数重算\n        if (c.kind !== 'player') this.score += TUNING.tailHitScore; // 打掉一节尾巴\n    }\n","new":"            }\n            return;\n        }\n        // 尾部残影：存被削掉的尾巴节段插值位置（先算脱落位置再减少龙尾，老泡儿 2026-12-29）。\n        //   龙在格间移动时每节实际位置 = trail[idx]→trail[idx+1] 按 moveProgress 插值，不能存 cells 整数格坐标（会跳格）。\n        //   trail 必须在 cells.length/syncTrail 之前取，否则 syncTrail 裁掉尾端延伸格。\n        const ghostN = c.cells.length;\n        const ghostT = Math.min(1, Math.max(0, c.moveProgress || 0));\n        const ghostTrail = c.trail || [];\n        const cutCells = [];\n        for (let i = 0; i < amount; i++) {\n            const idx = ghostN - amount + i; // cells 索引；trail[idx] 当前格、trail[idx+1] 上一帧格\n            const cur = ghostTrail[idx] || c.cells[idx] || { x: 0, y: 0 };\n            const prev = ghostTrail[idx + 1] || cur;\n            cutCells.push({ x: prev.x + (cur.x - prev.x) * ghostT, y: prev.y + (cur.y - prev.y) * ghostT });\n        }\n        const bodyPrev = c.cells[c.cells.length - amount - 1] || c.cells[c.cells.length - 1];\n        const tip = c.cells[c.cells.length - 1];\n        const tipPrev = c.cells[c.cells.length - 2] || bodyPrev;\n        const bdx = tip.x - tipPrev.x, bdy = tip.y - tipPrev.y;\n        const bl = Math.hypot(bdx, bdy);\n        c.cells.length -= amount;\n        this.syncTrail(c);\n        this.tailGhosts.push({\n            cells: cutCells,\n            dir: { x: c.dir.x, y: c.dir.y },\n            // 叠格出生时尾节与前一节同格 → 零向量，兜底用 -dir（尾巴朝身后）\n            tailDir: bl > 0 ? { x: bdx / bl, y: bdy / bl } : { x: -c.dir.x, y: -c.dir.y },\n            color: c.color || '#ffffff',\n            accent: c.accent || '#ffffff',\n            age: 0,\n        });\n        if (c.kind === 'player') if (this.getLocalPlayer() && this.getLocalPlayer().cells.length >= 1) { if (this.getLocalPlayer().cells.length <= 1) { this.fruitTimer = 0; this.spawnFruit(); } else { this.fruitTimer = Math.min(this.fruitTimer, (TUNING.fruitIntervalMin + this.rng.next() * (TUNING.fruitIntervalMax - TUNING.fruitIntervalMin)) * TUNING.timeScale * fruitLengthScale(this.getLocalPlayer().cells.length)); } } // 尾部被击中：剩1头且场上无果立刻刷，>=2节按新节数重算\n        if (c.kind !== 'player') this.score += TUNING.tailHitScore; // 打掉一节尾巴\n    }\n"},
    {"old":"            if (this.corpses[i].age >= 2) this.corpses.splice(i, 1);\n        }\n    }\n    /** 自爆动画：身体从头部开始逐节炸开消失，每节延迟 0.16 秒；残骸留得更久。 */\n    explodeCreature(c) {\n        if (!c || !c.cells || !c.cells.length) return;\n","new":"            if (this.corpses[i].age >= 2) this.corpses.splice(i, 1);\n        }\n    }\n    /** 推进尾部残影动画：原色→渐灰1秒→灰3秒→消失1秒（老泡儿 2026-12-28）。 */\n    updateTailGhosts(dt) {\n        for (let i = this.tailGhosts.length - 1; i >= 0; i--) {\n            this.tailGhosts[i].age += dt;\n            if (this.tailGhosts[i].age >= 5) this.tailGhosts.splice(i, 1);\n        }\n    }\n    /** 自爆动画：身体从头部开始逐节炸开消失，每节延迟 0.16 秒；残骸留得更久。 */\n    explodeCreature(c) {\n        if (!c || !c.cells || !c.cells.length) return;\n"},
    {"old":"        ctx.restore();\n    }\n}\nfunction drawMaze(ctx, maze, time, level) {\n    const pal = LEVELS[Math.max(0, Math.min(LEVELS.length - 1, level - 1))].palette;\n    // 地图实际尺寸（网络版大地图随服务器下发；单机 13×17 时与视口相等）\n","new":"        ctx.restore();\n    }\n}\n/** 尾部残影 5 秒腐败渐隐：0~1s 原色→深灰（×0.35）；1~4s 灰保持；4~5s 灰→透明（老泡儿 2026-12-28）。 */\nfunction tailGhostColor(hex, age) {\n    const src = hexRgb(hex);\n    let col, alpha;\n    if (age < 1) {\n        const k = age / 1; // 0~1s 原色→深灰（每通道 ×0.35 是最终灰值）\n        col = [src[0] * (1 - k * 0.65), src[1] * (1 - k * 0.65), src[2] * (1 - k * 0.65)];\n        alpha = 1;\n    } else if (age < 4) {\n        col = [src[0] * 0.35, src[1] * 0.35, src[2] * 0.35]; // 1~4s 灰保持\n        alpha = 1;\n    } else {\n        const k = Math.min(1, (age - 4) / 1); // 4~5s 灰→透明\n        col = [src[0] * 0.35, src[1] * 0.35, src[2] * 0.35];\n        alpha = 1 - k;\n    }\n    return { color: rgbStr(col, 1), alpha: alpha };\n}\n/** 画尾部残影：真实尾巴节段（activeDragonSkin.segment/tail，同 drawCorpse 画法），按阶段渐灰渐隐（老泡儿 2026-12-28）。 */\nfunction drawTailGhosts(ctx, ghosts) {\n    for (const g of ghosts) {\n        const cells = g.cells;\n        const n = cells.length;\n        if (!n) continue;\n        const fx = tailGhostColor(g.color, g.age);\n        const ac = tailGhostColor(g.accent || g.color, g.age);\n        const pts = [];\n        for (let i = 0; i < n; i++) {\n            pts.push({ x: (cells[i].x + 0.5) * CELL, y: HUD_TOP + (cells[i].y + 0.5) * CELL });\n        }\n        const tailEnd = pts[n - 1];\n        let backX, backY;\n        if (n >= 2) {\n            const tailPrev = pts[n - 2];\n            let tx = tailPrev.x - tailEnd.x, ty = tailPrev.y - tailEnd.y;\n            const tl = Math.hypot(tx, ty) || 1;\n            backX = -tx / tl; backY = -ty / tl;\n        } else {\n            // 单节残影：没有前一点，用生成时记下的背离方向（否则三叉尾零长度画不出来）\n            backX = (g.tailDir && g.tailDir.x) || 0;\n            backY = (g.tailDir && g.tailDir.y) || 0;\n        }\n        const tailBase = CELL * 0.3 * (1 - (n - 1) / (n * 6));\n        ctx.save();\n        activeDragonSkin.tail(ctx, tailEnd, backX, backY, tailBase, fx.color, fx.alpha * 0.55);\n        ctx.restore();\n        for (let i = n - 1; i >= 0; i--) {\n            const p = pts[i];\n            const nx = i > 0 ? pts[i - 1] : { x: p.x - (g.tailDir ? g.tailDir.x : g.dir.x) * CELL, y: p.y - (g.tailDir ? g.tailDir.y : g.dir.y) * CELL }; // 单节残影长轴沿尾节实际走向（-tailDir 指向身体），转弯时不用头方向 dir（会差 90° 横竖颠倒）\n            const angle = Math.atan2(nx.y - p.y, nx.x - p.x);\n            const size = CELL * 0.34 * (1 - i / (n * 6));\n            ctx.save();\n            ctx.translate(p.x, p.y);\n            ctx.rotate(angle + Math.PI / 2);\n            const bodyAlpha = fx.alpha * (1 - i / (n * 2.4));\n            activeDragonSkin.segment(ctx, size, fx.color, ac.color, bodyAlpha);\n            ctx.restore();\n        }\n    }\n}\nfunction drawMaze(ctx, maze, time, level) {\n    const pal = LEVELS[Math.max(0, Math.min(LEVELS.length - 1, level - 1))].palette;\n    // 地图实际尺寸（网络版大地图随服务器下发；单机 13×17 时与视口相等）\n"},
    {"old":"}\nfunction helpDemoClear(game) {\n    game.enemies = [];\n    game.bullets = []; game.fruits = []; game.particles = []; game.corpses = []; game.floatTexts = [];\n    game.phase = 'playing'; game.kills = 0;\n}\n/** 帮助页演示专用：迷宫 BFS 求下一步方向（沿真道路走，不穿墙）。 */\n","new":"}\nfunction helpDemoClear(game) {\n    game.enemies = [];\n    game.bullets = []; game.fruits = []; game.particles = []; game.corpses = []; game.floatTexts = []; game.tailGhosts = [];\n    game.phase = 'playing'; game.kills = 0;\n}\n/** 帮助页演示专用：迷宫 BFS 求下一步方向（沿真道路走，不穿墙）。 */\n"},
    {"old":"            // 击杀后玩家继续往死端走，顶到尽头格 x=11（x=12 实墙）才停住，等尸体渐隐完自动重播\n            if (p.cells[0].x < 11) g.advance(p, dt, speedForLength(p.cells.length) * TUNING.playerSpeedBonus * 0.45);\n            g.updateCorpses(dt);\n        }\n        g.updateBullets(dt); g.updateParticles(dt); g.updateFloatTexts(dt); g.updateCorpses(dt);\n        g.player.shootFlash = Math.max(0, (g.player.shootFlash || 0) - dt);\n        g.shootCooldown = Math.max(0, (g.shootCooldown || 0) - dt);\n        d.hud.bannerTimer = Math.max(0, (d.hud.bannerTimer || 0) - dt);\n","new":"            // 击杀后玩家继续往死端走，顶到尽头格 x=11（x=12 实墙）才停住，等尸体渐隐完自动重播\n            if (p.cells[0].x < 11) g.advance(p, dt, speedForLength(p.cells.length) * TUNING.playerSpeedBonus * 0.45);\n            g.updateCorpses(dt);\n            g.updateTailGhosts(dt); // 尾部残影动画（老泡儿 2026-12-28）\n        }\n        g.updateBullets(dt); g.updateParticles(dt); g.updateFloatTexts(dt); g.updateCorpses(dt); g.updateTailGhosts(dt);\n        g.player.shootFlash = Math.max(0, (g.player.shootFlash || 0) - dt);\n        g.shootCooldown = Math.max(0, (g.shootCooldown || 0) - dt);\n        d.hud.bannerTimer = Math.max(0, (d.hud.bannerTimer || 0) - dt);\n"},
    {"old":"            // 只推玩家与演示 NPC，走的是真 advance + 真 resolveHeadCollisions（长胜短死，同长玩家赢）\n            if (p.alive) g.advance(p, dt, d.spd);\n            if (d.e && d.e.alive) g.advance(d.e, dt, d.eSpd);\n            g.resolveHeadCollisions(); g.updateCorpses(dt); g.updateParticles(dt);\n            if (g.corpses.length) {\n                d.step = 2;\n                // 对撞演示干净收场：撞完只剩尸体与撞散粒子，不留子弹/加分浮字/计分/击杀数，\n","new":"            // 只推玩家与演示 NPC，走的是真 advance + 真 resolveHeadCollisions（长胜短死，同长玩家赢）\n            if (p.alive) g.advance(p, dt, d.spd);\n            if (d.e && d.e.alive) g.advance(d.e, dt, d.eSpd);\n            g.resolveHeadCollisions(); g.updateCorpses(dt); g.updateParticles(dt); g.updateTailGhosts(dt);\n            if (g.corpses.length) {\n                d.step = 2;\n                // 对撞演示干净收场：撞完只剩尸体与撞散粒子，不留子弹/加分浮字/计分/击杀数，\n"},
    {"old":"            // 撞红龙：红龙先沿真道路下拐到 y=10 长通道，再一路向左跑到底\n            if (d.e && d.e.alive) drive(d.e, [[3, 10], [0, 10]], 'eRoute', d.eSpd);\n            // 撞散粒子和尸体必须一起自然淡出，否则粒子冻在原地像「子弹一直没消失」\n            g.updateCorpses(dt); g.updateParticles(dt); g.updateFloatTexts(dt);\n        }\n    }\n    d.hud.score = g.score; d.hud.length = p.cells.length; d.hud.kills = g.kills;\n","new":"            // 撞红龙：红龙先沿真道路下拐到 y=10 长通道，再一路向左跑到底\n            if (d.e && d.e.alive) drive(d.e, [[3, 10], [0, 10]], 'eRoute', d.eSpd);\n            // 撞散粒子和尸体必须一起自然淡出，否则粒子冻在原地像「子弹一直没消失」\n            g.updateCorpses(dt); g.updateParticles(dt); g.updateFloatTexts(dt); g.updateTailGhosts(dt);\n        }\n    }\n    d.hud.score = g.score; d.hud.length = p.cells.length; d.hud.kills = g.kills;\n"},
    {"old":"    ctx.globalAlpha = 1;\n    clearShadow(ctx);\n    for (const corpse of g.corpses) drawCorpse(ctx, corpse);\n    for (const e of g.enemies) drawCreature(ctx, e, g.elapsed, false);\n    for (const rp of g.getPlayers()) if (rp !== g.player) drawCreature(ctx, rp, g.elapsed, false);\n    drawCreature(ctx, g.player, g.elapsed, false);\n","new":"    ctx.globalAlpha = 1;\n    clearShadow(ctx);\n    for (const corpse of g.corpses) drawCorpse(ctx, corpse);\n    drawTailGhosts(ctx, g.tailGhosts); // 尾部残影（老泡儿 2026-12-28）\n    for (const e of g.enemies) drawCreature(ctx, e, g.elapsed, false);\n    for (const rp of g.getPlayers()) if (rp !== g.player) drawCreature(ctx, rp, g.elapsed, false);\n    drawCreature(ctx, g.player, g.elapsed, false);\n"},
    {"old":"    const d = helpDemoCreate(0);\n    d.page = 0;\n    d.game.maze = maze;\n    d.game.fruits = []; d.game.bullets = []; d.game.particles = []; d.game.corpses = []; d.game.floatTexts = [];\n    d.game.enemies = [];\n    d.game.player.cells = Array.from({ length: 3 }, () => ({ x: from.x, y: from.y }));\n    d.game.syncTrail(d.game.player);\n","new":"    const d = helpDemoCreate(0);\n    d.page = 0;\n    d.game.maze = maze;\n    d.game.fruits = []; d.game.bullets = []; d.game.particles = []; d.game.corpses = []; d.game.floatTexts = []; d.game.tailGhosts = [];\n    d.game.enemies = [];\n    d.game.player.cells = Array.from({ length: 3 }, () => ({ x: from.x, y: from.y }));\n    d.game.syncTrail(d.game.player);\n"},
    {"old":"    clearShadow(ctx);\n    for (const corpse of game.corpses)\n        drawCorpse(ctx, corpse);\n    for (const e of game.enemies)\n        drawCreature(ctx, e, time, (_a = options.debug) !== null && _a !== void 0 ? _a : false);\n    drawCreature(ctx, game.player, time, (_b = options.debug) !== null && _b !== void 0 ? _b : false);\n","new":"    clearShadow(ctx);\n    for (const corpse of game.corpses)\n        drawCorpse(ctx, corpse);\n    drawTailGhosts(ctx, game.tailGhosts); // 尾部残影（老泡儿 2026-12-28）：主场景渲染\n    for (const e of game.enemies)\n        drawCreature(ctx, e, time, (_a = options.debug) !== null && _a !== void 0 ? _a : false);\n    drawCreature(ctx, game.player, time, (_b = options.debug) !== null && _b !== void 0 ? _b : false);\n"},
    {"old":"    let lastDeflateAt = 0; // NPC 死端漏气音限流时间戳\n    const makeGame = () => createGame(currentTemplate, Date.now(), {\n        onShoot: () => sfx.play('shoot'),\n        onWallHit: () => sfx.play('wall'), // 子弹打金属墙（老泡儿 2026-12-28 换成 NO.02 咔嚓折断）\n        onCrashWin: () => { sfx.play('crashWin'); }, // 撞 NPC 玩家赢（老泡儿 2026-12-28 选定 NO.08 连环闷爆）\n        onKill: (victim, _p, isHead) => {\n","new":"    let lastDeflateAt = 0; // NPC 死端漏气音限流时间戳\n    const makeGame = () => createGame(currentTemplate, Date.now(), {\n        onShoot: () => sfx.play('shoot'),\n        onEnemyShoot: () => sfx.play('enemyShoot'), // NPC 发射子弹音（降 70% 音量，老泡儿 2026-12-28）\n        onWallHit: () => sfx.play('wall'), // 子弹打金属墙（老泡儿 2026-12-28 换成 NO.02 咔嚓折断）\n        onCrashWin: () => { sfx.play('crashWin'); }, // 撞 NPC 玩家赢（老泡儿 2026-12-28 选定 NO.08 连环闷爆）\n        onKill: (victim, _p, isHead) => {\n"},
    {"old":"        }\n        // 尸体动画独立推进：玩家对撞死亡后 phase=dead，仍要把 2 秒灰化渐隐走完\n        app.game.updateCorpses(dt);\n        if (generating) {\n            hud.banner = t('generating');\n            hud.bannerTimer = 3;\n","new":"        }\n        // 尸体动画独立推进：玩家对撞死亡后 phase=dead，仍要把 2 秒灰化渐隐走完\n        app.game.updateCorpses(dt);\n        app.game.updateTailGhosts(dt); // 尾部残影 5 秒计时（老泡儿 2026-12-28：必须每帧走，否则残影永不消失）\n        if (generating) {\n            hud.banner = t('generating');\n            hud.bannerTimer = 3;\n"},
    {"old":"    boot();\n\n// 逻辑自测钩子（不影响玩法；Node VM 里无 document/wx 时不 boot，用此句柄验证规则）\nglobalThis.__mazeTest = { Game, Maze, generateMaze, buildLevel5Maze, TUNING, LEVELS, applyLevel, speedForLength, loopify, createGame, createSfx, drawCreature, drawCorpse, corpseColor, I18N, t, cameraOf, setLang, __clearShadowProbe: clearShadow, setDragonSkin, DRAGON_SKINS };\nglobalThis.__mazeTest.fruitLengthScale = fruitLengthScale;\nglobalThis.__mazeTest.drawHelpPage = drawHelpPage;\nglobalThis.__mazeTest.createBgm = createBgm;\n","new":"    boot();\n\n// 逻辑自测钩子（不影响玩法；Node VM 里无 document/wx 时不 boot，用此句柄验证规则）\nglobalThis.__mazeTest = { Game, Maze, generateMaze, buildLevel5Maze, TUNING, LEVELS, applyLevel, speedForLength, loopify, createGame, createSfx, drawCreature, drawCorpse, corpseColor, drawTailGhosts, tailGhostColor, I18N, t, cameraOf, setLang, __clearShadowProbe: clearShadow, setDragonSkin, DRAGON_SKINS };\nglobalThis.__mazeTest.fruitLengthScale = fruitLengthScale;\nglobalThis.__mazeTest.drawHelpPage = drawHelpPage;\nglobalThis.__mazeTest.createBgm = createBgm;\n"},
    // 订阅消息：小游戏端 wx.requestSubscribeMessage 必须在用户点击的 touchend 同步栈里调（老泡儿 2026-12-29 真机踩坑）
    {"old":"    surface.onTouchEnd((id) => {\n        if (id === touchId)\n            touchId = -1;\n","new":"    // 订阅消息：小游戏端 wx.requestSubscribeMessage 必须在用户点击的 touchend 同步栈里调（touchstart 里调会被拒 require user interaction）\n    surface.onTouchEnd((id) => {\n        try { if (typeof globalThis.__mazeSubscribeFlush === 'function') globalThis.__mazeSubscribeFlush(); } catch (e) {}\n        // 分享回放：wx.operateGameRecorderVideo 同规矩（仅 touchend 同步栈），一并 flush\n        try { if (typeof globalThis.__mazeReplayShareFlush === 'function') globalThis.__mazeReplayShareFlush(); } catch (e) {}\n        if (id === touchId)\n            touchId = -1;\n"},
    // 2026-12-31 静态审查修复回填（此前只改了 game.js，未同步真源补丁，重建会回退）
    {"old":"                        if (escapingRing) weights[i] *= Math.max(0.15, 1 / (distToInner(nx, ny) - 1));\n",
     "new":"                        // distToInner 返回 1 表示邻格一步可进内圈，直接 1/(1-1) 会得 Infinity 权重让加权随机退化成固定选末项\n                        if (escapingRing) weights[i] *= Math.max(0.15, 1 / Math.max(1, distToInner(nx, ny) - 1));\n"},
    {"old":"        this.shootCooldown = 0.1;\n        this.getLocalPlayer().shootFlash = 0.18; // 吐弹张嘴：0.18 秒回弹（绘制层读此值驱动嘴部）\n        // 老泡儿 2026-12-27：玩家已阵亡不许开火——有命死亡后等 2 秒重生预告期（alive=false / respawnTimer>0）\n        // 原来这里不查，死了点开火还能从旧头位置吐子弹；全命没了（phase=dead）已由上一行挡掉。\n        const lpShoot = this.getLocalPlayer();\n        if (!lpShoot || !lpShoot.alive || (this.respawnTimer || 0) > 0 || !lpShoot.cells || !lpShoot.cells.length)\n            return;\n",
     "new":"        // 老泡儿 2026-12-27：玩家已阵亡不许开火——有命死亡后等 2 秒重生预告期（alive=false / respawnTimer>0）\n        // 原来这里不查，死了点开火还能从旧头位置吐子弹；全命没了（phase=dead）已由上一行挡掉。\n        const lpShoot = this.getLocalPlayer();\n        if (!lpShoot || !lpShoot.alive || (this.respawnTimer || 0) > 0 || !lpShoot.cells || !lpShoot.cells.length)\n            return;\n        this.shootCooldown = 0.1;\n        lpShoot.shootFlash = 0.18; // 吐弹张嘴：0.18 秒回弹（绘制层读此值驱动嘴部）\n"},
    {"old":"            let hitU = -1, hitType = '';\n            for (let s = 0; s <= samples; s++) {\n                const u = s / samples;\n                const sx = prevX + (b.x - prevX) * u;\n                const sy = prevY + (b.y - prevY) * u;\n                // 尾巴命中：用「从起点到当前采样点」的子段扫掠，保证擦边也能抓到\n                if (b.owner === 'player') {\n                    const victim = this.enemies.find((e) => e.alive && e.warning <= 0 && Game.bulletHitsTail(prevX, prevY, sx, sy, e));\n                    if (victim) { hitU = u; hitType = 'tail'; break; }\n                } else if (this.phase !== 'victory_delay' && this.getLocalPlayer().alive && (this.getLocalPlayer().invincible || 0) <= 0 && Game.bulletHitsTail(prevX, prevY, sx, sy, this.getLocalPlayer())) {\n                    hitU = u; hitType = 'tail'; break;\n                }\n",
     "new":"            let hitU = -1, hitType = '', hitPlayer = null;\n            for (let s = 0; s <= samples; s++) {\n                const u = s / samples;\n                const sx = prevX + (b.x - prevX) * u;\n                const sy = prevY + (b.y - prevY) * u;\n                // 尾巴命中：用「从起点到当前采样点」的子段扫掠，保证擦边也能抓到\n                if (b.owner === 'player') {\n                    const victim = this.enemies.find((e) => e.alive && e.warning <= 0 && Game.bulletHitsTail(prevX, prevY, sx, sy, e));\n                    if (victim) { hitU = u; hitType = 'tail'; break; }\n                } else if (this.phase !== 'victory_delay') {\n                    // 多人房：敌弹对所有存活玩家生效，不只是 'local' 锚点\n                    const p = this.getPlayers().find((pl) => pl.alive && (pl.invincible || 0) <= 0 && Game.bulletHitsTail(prevX, prevY, sx, sy, pl));\n                    if (p) { hitU = u; hitType = 'tail'; hitPlayer = p; break; }\n                }\n"},
    {"old":"                } else {\n                    const p = this.getLocalPlayer();\n                    this.tailBurst(b.x, b.y, '#ff8a5c');\n                    // 2026-12-21 老泡儿拍板：消尾不要免疫，被打掉尾巴立刻可再受击（删除了原 p.invincible = 0.5）\n                    if (p.cells.length <= 1) {\n",
     "new":"                } else {\n                    const p = hitPlayer || this.getLocalPlayer();\n                    this.tailBurst(b.x, b.y, '#ff8a5c');\n                    // 多人房非本机玩家：命/复活仍是全局单机口径，这里只消尾（或单头出局），不扣全局命\n                    if (p !== this.getLocalPlayer()) {\n                        if (p.cells.length > 1) { p.cells.length -= 1; this.syncTrail(p); }\n                        else p.alive = false;\n                        (_f = (_e = this.events).onHit) === null || _f === void 0 ? void 0 : _f.call(_e, p, 'player');\n                        this.bullets.splice(i, 1);\n                        continue;\n                    }\n                    // 2026-12-21 老泡儿拍板：消尾不要免疫，被打掉尾巴立刻可再受击（删除了原 p.invincible = 0.5）\n                    if (p.cells.length <= 1) {\n"},
    {"old":"        const eaters = [{ c: this.getLocalPlayer(), isPlayer: true }].concat(this.enemies.filter((e) => e.alive && e.warning <= 0).map((e) => ({ c: e, isPlayer: false })));\n",
     "new":"        // 多人房：所有存活玩家都能吃果（单机等价于 local 一条），只有本机玩家计分\n        const eaters = this.getPlayers().map((c) => ({ c, isPlayer: c === this.getLocalPlayer() }))\n            .concat(this.enemies.filter((e) => e.alive && e.warning <= 0).map((e) => ({ c: e, isPlayer: false })));\n"},
    {"old":"            const occupied = [this.getLocalPlayer(), ...this.enemies].some((c) => c.alive && c.cells.some((p) => p.x === x && p.y === y));\n",
     "new":"            const occupied = [...this.getPlayers(), ...this.enemies].some((c) => c.alive && c.cells.some((p) => p.x === x && p.y === y));\n"},
    {"old":"        for (const c of [this.getLocalPlayer(), ...this.enemies]) {\n            if (!c.alive)\n                continue;\n",
     "new":"        for (const c of [...this.getPlayers(), ...this.enemies]) {\n            if (!c.alive)\n                continue;\n"},
    ];
    BACKFILL.forEach((p, i) => {
        if (js.split(p.old).length !== 2) die('横屏回填补丁 #' + i + ' 锚点未找到或不唯一: ' + JSON.stringify(p.old.slice(0, 60)));
        js = js.replace(p.old, () => p.new);
    });
    // 尾部残影记录所属阵营，NPC 残影沿用赤鳍邪蛟轮廓；玩家残影仍走白龙。
    const ghostEnemyP = "                                accent: p.accent || '#ffffff',\n                                age: 0,";
    const ghostEnemyPNew = "                                accent: p.accent || '#ffffff',\n                                isEnemy: p.kind !== 'player',\n                                age: 0,";
    if (js.split(ghostEnemyP).length !== 2) die('NPC 残影：p 尾部记录锚点未找到或不唯一');
    js = js.replace(ghostEnemyP, ghostEnemyPNew);
    const ghostEnemyC = "            accent: c.accent || '#ffffff',\n            age: 0,";
    const ghostEnemyCNew = "            accent: c.accent || '#ffffff',\n            isEnemy: c.kind !== 'player',\n            age: 0,";
    if (js.split(ghostEnemyC).length < 2) die('NPC 残影：c 尾部记录锚点未找到');
    js = js.split(ghostEnemyC).join(ghostEnemyCNew);
    // 断尾绘制到这里才注入。尸体和断尾都从原有灰化结果取亮度，白龙的多色鳞纹随之一同变暗。
    // 旧皮肤仍收到原来的 rgba 颜色和 alpha；附加参数只供白龙皮肤使用。
    const bothEffects = (from, to) => {
        const parts = js.split(from);
        if (parts.length !== 3) die('白龙灰化：尸体/断尾锚点应各一处：' + from);
        js = parts.join(to);
    };
    bothEffects('return { color: rgbStr(col, 1), alpha: alpha };',
        "return { color: rgbStr(col, 1), alpha: alpha, whiteLevel: hex === '#ffffff' ? col[0] / 255 : 0 };");
    const ghostTailCall = 'activeDragonSkin.tail(ctx, tailEnd, backX, backY, tailBase, fx.color, fx.alpha * 0.55);';
    if (js.split(ghostTailCall).length !== 2) die('NPC 残影：尾鳍调用锚点未找到或不唯一');
    js = js.replace(ghostTailCall,
        'dragonSkinFor(!!g.isEnemy).tail(ctx, tailEnd, backX, backY, tailBase, fx.color, fx.alpha * 0.55, 0, fx.whiteLevel);');
    const ghostSegmentCall = 'activeDragonSkin.segment(ctx, size, fx.color, ac.color, bodyAlpha);';
    if (js.split(ghostSegmentCall).length !== 2) die('NPC 残影：身段调用锚点未找到或不唯一');
    js = js.replace(ghostSegmentCall,
        'dragonSkinFor(!!g.isEnemy).segment(ctx, size, fx.color, ac.color, bodyAlpha, fx.whiteLevel);');
    // 断尾残影同样把末节圆球让给尾鳍，避免尾鳍下再叠一颗圆球。
    const ghostBeadAnchor = '            const size = CELL * 0.34 * (1 - i / (n * 6));\n            ctx.save();';
    if (js.split(ghostBeadAnchor).length !== 2) die('白龙断尾：末节圆球锚点未找到或不唯一');
    js = js.replace(ghostBeadAnchor,
        '            if (i === n - 1 && hideTailBeadFor(dragonSkinFor(!!g.isEnemy), fx.whiteLevel > 0)) continue;\n' + ghostBeadAnchor);
    // 关键函数落位自检
    ['function wideViewCols(', 'function homeFit(', 'function homeLandLayout(', 'function drawHomeLand(', 'function overlayFit(',
     'function sideLayout(', 'function landHudLayout(', 'function ctrlLayout(', 'function drawHudLandscape(',
     'function drawHomeAndPanel(', 'const homeAvatar = ', 'const templateMatchesView = '].forEach((k) => {
        if (!js.includes(k)) die('横屏回填自检失败：缺少 ' + k);
    });
}

// ============================================================
// 9c. 首页版本号同步（老泡儿 2026-12-31：每次发布前把首页图标下面的版本号同步成发布号）
//     首页竖屏 drawHome 与横屏 drawHomeLand 各画一处 'MAZE HUNTER · V1.1'，统一换成 RELEASE_VERSION。
// ============================================================
{
    const HOME_VER_OLD = "'MAZE HUNTER · V1.1'";
    const homeVerCnt = js.split(HOME_VER_OLD).length - 1;
    if (homeVerCnt < 2) die('首页版本号锚点不足 2 处（竖屏+横屏各一），实为 ' + homeVerCnt);
    js = js.split(HOME_VER_OLD).join("'MAZE HUNTER · V" + RELEASE_VERSION + "'");
}

// ============================================================
// 9d. 临时诊断行开关（REPLAY_DIAG=false 时把 app.replayDiag 赋值清成空串，屏底黄字不再显示）
// ============================================================
if (!REPLAY_DIAG) {
    const reDiag = /^        app\.replayDiag = 'RP s'[^\r\n]*\.slice\(0, 24\);/m;
    if (!reDiag.test(js)) die('replayDiag 诊断行锚点未找到（9d）');
    js = js.replace(reDiag, "        app.replayDiag = '';");
}

// ============================================================
// 9b. 构建同步自检（防「只改 game.js 忘了回填构建脚本」导致重建丢修复）
//     2026-12-30/31 曾因直改 game.js 未回填，重跑构建会回退回放分享/胜利曲/结算按钮等修复。
//     凡新增「只改产物」的补丁，必须同步进本脚本并在此登记关键标记。
// ============================================================
{
    const REQUIRED_MARKERS = [
        'DRAGON_SKINS.pearl = PEARL_DRAGON_SKIN;', 'let activeDragonSkin = PEARL_DRAGON_SKIN;',
        'const VICTORY_TUNE =', 'globalThis.__mazeTest.VICTORY_TUNE = VICTORY_TUNE;',
        'const OVERLAY_REPLAY =', 'app.replayShareReady',
        'globalThis.__mazeReplayShareArm =', 'globalThis.__mazeReplayShareFlush =',
        'replayState.stopped', 'replayClipRange()', 'recorder.start()',
        'Math.max(1, distToInner(nx, ny) - 1)',
        'const eaters = this.getPlayers().map(',
        'const p = hitPlayer || this.getLocalPlayer();',
        // 摇杆遮罩（老泡儿 2027-01-01）：touchstart 只派发新触点 + 摇杆圈内点击吞掉
        'const newly = (e && e.changedTouches) || (e && e.touches) || [];',
        'const inStickMask = (x, y) =>',
        'if (typeof id === \'number\' && id === control.joyId) return true;',
        // 结算页英文按钮防出格（老泡儿 2027-01-01）：Play Again / Share 缩短 + 窄钮文字 maxWidth 兜底
        'if (maxWidth) ctx.fillText(str, x, y, maxWidth); else ctx.fillText(str, x, y);',
        "text(ctx, mainLabel, cx - 48, cy + 48, 15, '#07131d', 'center', '700', 92)",
        "text(ctx, shareLabel, cx + 56, cy + 48, 11, '#3a2600', 'center', '700', 78)",
        // 流量主广告版（老泡儿 2027-01-01）：激励视频看完才发奖 + 结算页激励行 + 插屏/结算页底部横幅层
        // 2027-01-02 回填后台三个广告位；banner 那格实为原生模板广告（Banner 广告基础库 3.5.5 起停维护），走 createCustomAd
        '"adunit-84c225d344722007"',
        '"adunit-34e13be9825ddb6c"',
        '"adunit-48d73a3165097b1c"',
        'ad = wx.createCustomAd({ adUnitId: AD_UNIT_ID, adIntervals: 30, style: { left: 0, top: 0, width: 300 } });',
        'const cardBottomCss = (ww, wh) => {',
        'const ok = !!(res && res.isEnded);',
        'globalThis.__mazeInterstitial = {',
        'BOOT_GRACE = 60000, COOLDOWN = 90000, AFTER_REWARD = 60000',
        'globalThis.__mazeBannerSync = (app) => {',
        'function overlayRewardRow(app) {',
        'const OVERLAY_REWARD = { x: 156, y: 359, w: 200, h: 34 };',
        "text(ctx, rwLabel, cx, cy + 91, 12, '#ffffff', 'center', '700', 184)",
        'provideAdBurst: (done) => {',
        "adBurstBtn: '看广告：下一关连发5发'",
        // 2027-01-02 老泡儿：过关激励行改成「看广告 → 下一关连发 5 发」（在场子弹上限 2→5，0.1s 间隔不变；只保下一关）
        'inField >= (this.burstMax || 2)',
        "length / (this.burstMax || 2));",
        'app.adBurstNext = true;',
        'if (carryBurst > 0) app.game.burstMax = carryBurst;',
        'else if (!keepRun && carry && app.adBurstNext) { app.game.burstMax = 5; app.adBurstNext = false; }',
        'app.adBurstNext = false; // 过关看广告领的「下一关连发 5 发」：死亡重开/重玩游戏清零',
        'else if (_rw === \'burst\') app.provideAdBurst(() => {});',
        'MAZE HUNTER · V' + RELEASE_VERSION,
    ];
    for (const k of REQUIRED_MARKERS) {
        if (!js.includes(k)) die('构建同步自检失败：产物缺少关键标记 ' + k + '（检查是否直改了 game.js 未回填本脚本）');
    }
}

// ============================================================
// 10. 发布剥离（MAZE_RELEASE=1；老泡儿 2026-12-29 修复）
//     2026-12-25 之后构建统一为单包不分叉（node scripts/build-wechat_v1_1.js 不再区分发布/开发），
//     发布剥离路径一直没人跑，锚点也随横屏回填/联机补丁漂了。现改为放在「9. 横屏回填」之后，
//     按最终产物原文（= 正常构建的 game.js 主体）逐条剥离，剥完做零残留 + 语法自检。
//     只剥联机相关代码；单机三档地图大小（MAP_SIZE/getSingleMapOpts/applySingleMapPreset/mapSizeCycle）保留。
// ============================================================
if (process.env.MAZE_RELEASE === '1') {
    js = js.replace(/\r\n/g, '\n');
    const r = (from, to) => {
        const n = js.split(from).length - 1;
        if (n !== 1) die('发布剥离：原文出现次数异常(' + n + '): ' + from.slice(0, 80).replace(/\n/g, '\\n'));
        js = js.replace(from, () => to);
    };

    // A. IIFE 注入块：只剥联机部分（DEV_NET/NET_ENABLED/NET_DEV 三常量 + LocalNetClient 整类），
    //    单机三档地图大小代码跟联机块同住在 devNetIifeSrc 里，不能整块剥。
    const iifeSingle = devNetIifeSrc
        .replace(/^[\s\S]*?(?=\n    \/\/ 单机三档地图大小)/, '')
        .replace(/\n    \/\/ 本地联调适配器[\s\S]*$/, '');
    if (!iifeSingle.includes('let MAP_SIZE') || iifeSingle.includes('LocalNetClient') || iifeSingle.includes('NET_ENABLED'))
        die('发布剥离：IIFE 单机子块提取失败');
    r(devNetIifeSrc, iifeSingle);
    // 单机版 applySingleMapPreset 入参恒 false（只有联网才跳过预设）
    js = js.split("!!(globalThis.__mazeHunter && globalThis.__mazeHunter.netMode === 'net')").join('false');

    // B. 快照回调 + devNet 声明 + app.netMode='single'
    r(devNetDeclSrc, '');

    // C. 主循环 isNet 分流还原（保留分享冻结/暴走音床兜底，去掉 netOn/isNet/tick）
    r(`        const netOn = !!(devNet && devNet.state === 'open');
        const isNet = app.netMode === 'net' && netOn;
        // 分享期间游戏冻结（老泡儿 2026-12-28 实测：分享面板开着游戏还在跑，回来人已经死了）：
        // 分享拉起时 sharePending=true，这期间不推进对局；30 秒兜底防止漏了 onShow 永久冻住
        if (app.sharePending && Date.now() - (app.sharePendingAt || 0) > 30000) app.sharePending = false;
        if (app.screen === 'playing' && !generating && !isNet && !app.sharePending)
            app.game.update(dt);
        // 暴走音床兜底：游戏不在进行中（阵亡/结算）就停掉，别让沙沙声一直响
        if (app.game && app.game.rageLoopOn && app.game.phase !== 'playing') { app.game.rageLoopOn = false; sfx.stopRageLoop(); }
        // 回首页/暂停也继续 tick：心跳 ping 不停，否则服务端 20 秒判死连接 → 首页反复重连
        if (app.netMode === 'net' && devNet) devNet.tick(dt);`,
        `        // 分享期间游戏冻结（老泡儿 2026-12-28 实测：分享面板开着游戏还在跑，回来人已经死了）：
        // 分享拉起时 sharePending=true，这期间不推进对局；30 秒兜底防止漏了 onShow 永久冻住
        if (app.sharePending && Date.now() - (app.sharePendingAt || 0) > 30000) app.sharePending = false;
        if (app.screen === 'playing' && !generating && !app.sharePending)
            app.game.update(dt);
        // 暴走音床兜底：游戏不在进行中（阵亡/结算）就停掉，别让沙沙声一直响
        if (app.game && app.game.rageLoopOn && app.game.phase !== 'playing') { app.game.rageLoopOn = false; sfx.stopRageLoop(); }`);

    // D. drawHome 模式选择 UI
    r(`    // 单机/联网模式选择（netEnabled 才显示；关闭则纯单机，不出任何联机入口）
    if (typeof NET_ENABLED !== 'undefined' && NET_ENABLED) {
        const modeY = startY + 60;
        // 联网模式把连接状态挂到模式名后面：连接中/已连接/重连中一眼可见
        const modeName = app.netMode === 'net'
            ? t('netModeNet') + (app.netState === 'open' ? '·' + t('netOn')
                : app.netState === 'connecting' ? '·' + t('netConnecting')
                : app.netState === 'reconnecting' ? '·' + t('netReconnecting')
                : '')
            : t('netModeSingle');
        text(ctx, t('switchMode') + '：' + modeName + '（点击切换）', cx, modeY, 13, '#9fc3d1', 'center');
    }
`, '');

    // E. 设置页「地图大小」行：去掉联网门槛，单机恒显示
    r(`    // 地图大小：仅单机显示（联网模式地图由服务端下发，不让客户端改）
    if (!(typeof NET_ENABLED !== 'undefined' && NET_ENABLED) || app.netMode !== 'net') {
        drawSettingsMapRow(ctx, x, y0 + 214, app);
    }`,
        `    drawSettingsMapRow(ctx, x, y0 + 214, app);`);

    // E2. 设置页地图大小点击块：去掉联网门槛（单机恒进，块体原样保留）
    r(`            if (!(typeof NET_ENABLED !== 'undefined' && NET_ENABLED) || app.netMode !== 'net') {`,
        `            {`);

    // F. 首页模式切换 tap 块
    r(`            // 首页模式切换：netEnabled 才出现，点击在单机/联网之间切换，不开跑
            if (typeof NET_ENABLED !== 'undefined' && NET_ENABLED && tx >= 100 && tx <= 212 && ty >= 385 && ty <= 400) {
                app.netMode = app.netMode === 'net' ? 'single' : 'net';
                // 切回单机就断开 WS（自动重连一并停），别在首页挂条没人管的连接
                if (app.netMode === 'single' && typeof devNet !== 'undefined' && devNet) devNet.close();
                return true;
            }
`, '');

    // G. 开始按钮 devNet.connect 及其注释
    r(`                // 选联机后才建 WS 并走服务端权威；单机则纯本地推进
                if (app.netMode === 'net' && typeof devNet !== 'undefined' && devNet) devNet.connect();
`, '');

    // H. 开始按钮/继续/视口重排里四处 app.netMode 门槛还原成单机原样
    r(`                const _needRebuild = app.netMode !== 'net' && ((!wasRunActive && (MAP_SIZE !== 'small' || !gameMatchesView(app.game))) || (wasRunActive && MAP_SIZE === 'small' && !gameMatchesView(app.game)));`,
        `                const _needRebuild = ((!wasRunActive && (MAP_SIZE !== 'small' || !gameMatchesView(app.game))) || (wasRunActive && MAP_SIZE === 'small' && !gameMatchesView(app.game)));`);
    r(`                if (app.netMode !== 'net') {
                    if (!wasRunActive && (MAP_SIZE !== 'small' || !gameMatchesView(app.game))) startLevelAsync(app.level);
                    else if (wasRunActive && MAP_SIZE === 'small' && !gameMatchesView(app.game)) startLevelAsync(app.level, false, true);
                }`,
        `                if (!wasRunActive && (MAP_SIZE !== 'small' || !gameMatchesView(app.game))) startLevelAsync(app.level);
                else if (wasRunActive && MAP_SIZE === 'small' && !gameMatchesView(app.game)) startLevelAsync(app.level, false, true);`);
    r(`                if (app.netMode !== 'net' && MAP_SIZE === 'small' && !gameMatchesView(app.game)) startLevelAsync(app.level, false, true);`,
        `                if (MAP_SIZE === 'small' && !gameMatchesView(app.game)) startLevelAsync(app.level, false, true);`);
    r(`            if (app.netMode === 'net' || MAP_SIZE !== 'small') return;`,
        `            if (MAP_SIZE !== 'small') return;`);

    // I. app 对象里 netMode 初始值
    r(`        paused: true, started: false, netMode: 'single', shake: 0,`,
        `        paused: true, started: false, shake: 0,`);

    // J. __mazeTest 探针（引用已被剥的常量/类；getSingleMapOpts/MAP_PRESETS 是单机的保留）
    r(`globalThis.__mazeTest.NET_ENABLED = NET_ENABLED;\n`, '');
    r(`globalThis.__mazeTest.NET_DEV = NET_DEV;\n`, '');
    r(`globalThis.__mazeTest.LocalNetClient = LocalNetClient;\n`, '');

    // K. restart 两处：只去 sendIntent 尾句，保留 restart 逻辑（单机重开按钮不能废）
    js = js.split(" if (typeof devNet !== 'undefined' && devNet) devNet.sendIntent({ restart: true });").join('');

    // L. tap 战斗中开火
    r(`            app.game.shoot(); control.fire = true;
            if (devNet) devNet.sendIntent({ shoot: true });`,
        `            app.game.shoot(); control.fire = true;`);

    // M. 点格转向
    r(`                    app.game.setDirection({ x: path[1].x - path[0].x, y: path[1].y - path[0].y });
                    if (devNet) devNet.sendIntent({ turn: { x: path[1].x - path[0].x, y: path[1].y - path[0].y } });`,
        `                    app.game.setDirection({ x: path[1].x - path[0].x, y: path[1].y - path[0].y });`);

    // N. 键盘开火 / 键盘转向
    r(`        if (key === ' ' || key === 'j') {
            control.fire = true;
            app.game.shoot();
            if (devNet) devNet.sendIntent({ shoot: true });`,
        `        if (key === ' ' || key === 'j') {
            control.fire = true;
            app.game.shoot();`);
    r(`        if (dir) {
            app.game.setDirection(dir);
            if (devNet) devNet.sendIntent({ turn: dir });
        }`,
        `        if (dir)
            app.game.setDirection(dir);`);

    // O. 滑动 devTurn
    r(`        let devTurn;
        if (Math.abs(dx) > Math.abs(dy)) {
            devTurn = { x: dx > 0 ? 1 : -1, y: 0 };
            app.game.setDirection(devTurn);
        } else {
            devTurn = { x: 0, y: dy > 0 ? 1 : -1 };
            app.game.setDirection(devTurn);
        }
        if (devNet) devNet.sendIntent({ turn: devTurn });`,
        `        if (Math.abs(dx) > Math.abs(dy))
            app.game.setDirection({ x: dx > 0 ? 1 : -1, y: 0 });
        else
            app.game.setDirection({ x: 0, y: dy > 0 ? 1 : -1 });`);

    // P. 摇杆 devTurn
    r(`                let devTurn;
                if (Math.abs(dx) > Math.abs(dy)) {
                    devTurn = { x: dx > 0 ? 1 : -1, y: 0 };
                    app.game.setDirection(devTurn);
                } else {
                    devTurn = { x: 0, y: dy > 0 ? 1 : -1 };
                    app.game.setDirection(devTurn);
                }
                if (devNet) devNet.sendIntent({ turn: devTurn });`,
        `                if (Math.abs(dx) > Math.abs(dy))
                    app.game.setDirection({ x: dx > 0 ? 1 : -1, y: 0 });
                else
                    app.game.setDirection({ x: 0, y: dy > 0 ? 1 : -1 });`);

    // Q. 绘制渲染注入（多玩家绘制还原为单玩家）
    r(`    for (const rp of g.getPlayers()) if (rp !== g.player) drawCreature(ctx, rp, g.elapsed, false);
    drawCreature(ctx, g.player, g.elapsed, false);`,
        `    drawCreature(ctx, g.player, g.elapsed, false);`);

    // R. i18n 联机文案（模式切换 UI 已剥，文案一并去掉）
    js = js.split("        netModeSingle: '单机', netModeNet: '联网', switchMode: '当前模式',\n").join('');
    js = js.split("        netConnecting: '连接中…', netOn: '已连接', netReconnecting: '重连中…',\n").join('');
    js = js.split("        netReconnect: '掉线了，正在重连…', netResumed: '已重连，继续开战',\n").join('');
    js = js.split("        netDisconnected: '连接已断开', netFull: '房间已满，换个房间试试',\n").join('');
    js = js.split("        netModeSingle: 'Single', netModeNet: 'Online', switchMode: 'Current mode',\n").join('');
    js = js.split("        netConnecting: 'Connecting…', netOn: 'Connected', netReconnecting: 'Reconnecting…',\n").join('');
    js = js.split("        netReconnect: 'Dropped — reconnecting…', netResumed: 'Reconnected, back in the fight',\n").join('');
    js = js.split("        netDisconnected: 'Disconnected', netFull: 'Room is full — try another room',\n").join('');

    // 零残留断言（对剥离后的产物主体 js）
    if (js.includes('devNet') || js.includes('__MAZE_DEV_NET') || js.includes('LocalNetClient') || js.includes('NET_ENABLED') || js.includes('NET_DEV'))
        die('发布剥离：产物仍有联机代码残留，检查剥离锚点：' + (js.match(/[^\n]*(devNet|__MAZE_DEV_NET|LocalNetClient|NET_ENABLED|NET_DEV)[^\n]*/g) || []).slice(0, 3).join(' | '));
    if (js.includes('ws://') || js.includes('connectSocket'))
        die('发布剥离：产物仍有网络地址/连接代码残留');
    if (js.includes('netMode') || js.includes('netState'))
        die('发布剥离：产物仍有联机模式/状态引用残留');

    // 语法自检：剥离后的主体必须能被解析，否则肯定是哪处删歪了
    try { new Function(js); } catch (e) { die('发布剥离：产物主体语法错误：' + e.message); }
    console.log('发布剥离完成：联机代码已剥净（主体 ' + js.length + ' 字节）');
}

const header = `/**
 * 蛟龙大战 V1.1 · 微信小游戏单文件入口
 * 由 scripts/build-wechat-v1_1.js 从 02_maze-hunter-m0_web/蛟龙大战-网页版V1.1.html 抽出并转换。
 * 玩法/数值/手感与网页版 V1.1 完全一致；仅做微信端适配（画布铺满+等比居中、触摸逆变换、存储、音频降级）。
 * 真源只读，勿手改本文件；改玩法请改网页版真源后重跑构建。
 */
`;
// 后台配置开关 dev-net.js：只在非发布构建内联（一个包不分叉）。
// netEnabled=false → 纯单机（离线练习/送审）；true → 单机+联网都带，连不上自动回退单机。
// MAZE_RELEASE=1 发布构建跳过 dev-net.js 内联，产物零联机痕迹。
const DEV_NET_FILE = path.join(__dirname, '..', 'dev-net.js');
let devNetCode = '';
if (process.env.MAZE_RELEASE !== '1' && fs.existsSync(DEV_NET_FILE)) {
    devNetCode = fs.readFileSync(DEV_NET_FILE, 'utf8').replace(/^\s*\/\*[\s\S]*?\*\//, '').trim();
}
fs.writeFileSync(OUT_JS, (header + (devNetCode ? devNetCode + '\r\n' : '') + js).replace(/\r\n/g, '\n').replace(/\n/g, '\r\n'), 'utf8');
console.log(`构建完成: ${OUT_JS}`);
console.log(`  HTML script ${beforeLen} → game.js ${(header + js).length} 字节`);

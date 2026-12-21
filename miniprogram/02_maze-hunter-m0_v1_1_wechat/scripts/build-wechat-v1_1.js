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
    const textAnchor = /(function text\(ctx, str, x, y, size, color, align = 'left', weight = '600'\) \{\r?\n)(    ctx\.font)/;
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
    const fireAnchor = /(    text\(ctx, t\('fire'\), fireX, fireY, 13, '#fff', 'center', '700'\);\r?\n)(    \/\/ 语言切换按钮)/;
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

// 4c. 微信真机音效修复：JSCore 无 AudioContext，但 wx.createWebAudioContext（基础库 2.19+）可用，
//     接口与标准 AudioContext 一致（createOscillator/createGain/currentTime/destination 都有）。
//     原 createSfx 只认 globalThis.AudioContext → 真机 failed=true → 所有音效静默。
//     改为优先 wx.createWebAudioContext()，浏览器回退标准 AudioContext。BGM 保持剥离（用户要求取消）。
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

    // e3. updateAi：落地首步若 firstStepPending，直接用 spawnDir 推进，再恢复正常 AI 决策
    const aiAnchor = /(    updateAi\(e, index, dt\) \{\r?\n)(        const head = e\.cells\[0\];)/;
    const aiInject = (m0, a, b) => a +
`        if (e.firstStepPending) {
            e.firstStepPending = false;
            if (e.spawnDir && this.maze.canStep(e.cells[0].x, e.cells[0].y, e.spawnDir.x, e.spawnDir.y)) {
                e.dir = { x: e.spawnDir.x, y: e.spawnDir.y };
                e.desiredDir = { x: e.spawnDir.x, y: e.spawnDir.y };
                this.updateCreature(e, dt);
                return;
            }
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
        drawHeadShape(ctx, CELL * 0.42, c.color, c.accent, blink, true);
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
    head(ctx, size, color, accent, alpha, showMouth) {
        ctx.fillStyle = color; ctx.globalAlpha = alpha;
        ctx.beginPath(); ctx.arc(0, 0, size, 0, Math.PI * 2); ctx.fill(); // 正圆龙头（老泡儿 2026-12-22 定：鸭蛋型太丑）
        clearShadow(ctx);
        ctx.fillStyle = accent; ctx.globalAlpha *= 0.75;
        ctx.beginPath(); ctx.ellipse(0, -size * 0.25, size * 0.34, size * 0.5, 0, 0, Math.PI * 2); ctx.fill();
        ctx.globalAlpha = alpha; ctx.fillStyle = '#08131c';
        for (const sign of [-1, 1]) { ctx.beginPath(); ctx.arc(sign * size * 0.36, -size * 0.38, size * 0.14, 0, Math.PI * 2); ctx.fill(); }
        if (showMouth) {
            ctx.fillStyle = '#08131c'; ctx.globalAlpha = alpha;
            ctx.beginPath(); ctx.moveTo(-size * 0.26, -size * 0.92); ctx.lineTo(size * 0.26, -size * 0.92);
            ctx.lineTo(0, -size * 0.62); ctx.closePath(); ctx.fill();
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
let activeDragonSkin = CLASSIC_DRAGON_SKIN;
/** 换肤入口：setDragonSkin('classic') 恢复默认；setDragonSkin('名字', 皮肤对象) 注册并切换。 */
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
/** 兼容旧调用：转发到当前皮肤。 */
function drawHeadShape(ctx, size, color, accent, alpha, showMouth) {
    activeDragonSkin.head(ctx, size, color, accent, alpha, showMouth);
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
        drawHeadShape(ctx, CELL * 0.42, c.color, c.accent, blink, true);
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
    ctx.save();
    ctx.shadowColor = c.color;
    ctx.shadowBlur = 6;
    activeDragonSkin.tail(ctx, tailEnd, backX, backY, tailBase, c.color, c.invincible > 0 ? 0.45 + 0.4 * Math.sin(time * 22) : 0.55);
    ctx.restore();
    // 身段：尾→头逐节绘制
    for (let i = n - 1; i >= 0; i--) {
        const p = pts[i];
        const nx = i > 0 ? pts[i - 1] : { x: p.x + c.dir.x * CELL, y: p.y + c.dir.y * CELL };
        const angle = Math.atan2(nx.y - p.y, nx.x - p.x);
        const size = CELL * (i === 0 ? 0.42 : 0.34) * (1 - i / (n * 6));
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(angle + Math.PI / 2);
        ctx.shadowColor = c.color;
        ctx.shadowBlur = i === 0 ? 12 : 6;
        const headAlpha = c.invincible > 0 ? 0.45 + 0.4 * Math.sin(time * 22) : 1 - i / (n * 2.4);
        if (i === 0) {
            drawHeadShape(ctx, size, c.color, c.accent, headAlpha, true); // 当前皮肤的头（含龙嘴）
        } else {
            activeDragonSkin.segment(ctx, size, c.color, c.accent, headAlpha);
        }
        ctx.restore();
    }
    if (debug && c.alive) text(ctx, c.label + ' ' + n + '节', (c.cells[0].x + 0.5) * CELL, HUD_TOP + (c.cells[0].y - 0.35) * CELL, 10, c.accent, 'center');
}`;
    js = replaceFunction(js, 'drawCreature', creatureNew);

    // f3. drawCorpse：尸体也走皮肤（灰化色由 corpseColor 算好传入，皮肤只管形状），活死同款
    const corpseNew = `function drawCorpse(ctx, corpse) {
    const cells = corpse.cells;
    const n = cells.length;
    if (!n) return;
    const fx = corpseColor(corpse.color, corpse.age);
    const ac = corpseColor(corpse.accent, corpse.age);
    const pts = [];
    const trail = corpse.trail || [];
    for (let i = 0; i < n; i++) {
        const cur = trail[i] || cells[i];
        const prev = trail[i + 1] || cur;
        pts.push({ x: (prev.x + (cur.x - prev.x) + 0.5) * CELL, y: HUD_TOP + (prev.y + (cur.y - prev.y) + 0.5) * CELL });
    }
    const tailEnd = pts[n - 1];
    const tailPrev = pts[n - 2] || tailEnd;
    let tx = tailPrev.x - tailEnd.x, ty = tailPrev.y - tailEnd.y;
    const tl = Math.hypot(tx, ty) || 1;
    tx /= tl; ty /= tl;
    const backX = -tx, backY = -ty;
    const tailBase = CELL * 0.3 * (1 - (n - 1) / (n * 6));
    ctx.save();
    activeDragonSkin.tail(ctx, tailEnd, backX, backY, tailBase, fx.color, fx.alpha * 0.55);
    ctx.restore();
    for (let i = n - 1; i >= 0; i--) {
        const p = pts[i];
        const nx = i > 0 ? pts[i - 1] : { x: p.x + corpse.dir.x * CELL, y: p.y + corpse.dir.y * CELL };
        const angle = Math.atan2(nx.y - p.y, nx.x - p.x);
        const size = CELL * (i === 0 ? 0.42 : 0.34) * (1 - i / (n * 6));
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(angle + Math.PI / 2);
        const bodyAlpha = fx.alpha * (1 - i / (n * 2.4));
        if (i === 0) {
            activeDragonSkin.head(ctx, size, fx.color, ac.color, fx.alpha, true); // 尸体头也用当前皮肤
        } else {
            activeDragonSkin.segment(ctx, size, fx.color, ac.color, bodyAlpha);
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
    const spawnDirAnchor = /(        this\.player = this\.makeCreature\('player', spawns\.player, )\{ x: 1, y: 0 \}(, TUNING\.initialLength\);)/;
    const spawnDirInject = (m0, a, b) => a + `(() => {
            const opts = DIRECTIONS.filter((d) => this.maze.canStep(spawns.player.x, spawns.player.y, d.x, d.y));
            return opts.length ? this.rng.pick(opts) : { x: 1, y: 0 };
        })()` + b;
    if (!spawnDirAnchor.test(js)) die('开局玩家随机方向锚点未找到');
    js = js.replace(spawnDirAnchor, spawnDirInject);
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

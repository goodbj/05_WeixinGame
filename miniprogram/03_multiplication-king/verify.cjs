const fs = require('fs');
const path = require('path');
const file = path.join(__dirname, 'game.js');
let raf = null;
const canvas = { width: 1280, height: 720, getContext: () => ctx };
global.windowWidth = Number(process.env.WW || 1280);
global.windowHeight = Number(process.env.WH || 720);
const noop = () => {};

// ★ 真机仿真模式（默认开）：微信小游戏真机没有全局 performance，只有 Date.now。
//   历史上 game.js 裸调 performance.now() 抛 ReferenceError，被渲染循环的 catch 静默吞掉，
//   导致血条数字之后的全部 HUD 元素（关卡徽章/题目/倒计时/菜单）在真机上凭空消失，
//   而本脚本在 Node 下有全局 performance，一直测不出来 —— 必须默认按真机环境跑。
const REAL_DEVICE = process.env.REAL_DEVICE !== '0';
if (REAL_DEVICE) {
  delete global.performance;
}

// 记录绘制出来的文字及其对齐方式，用于断言 HUD 元素真的画上了、且没偏位
const TEXTS = [];
const DRAWN = []; // { text, align, x, y }
const state = { textAlign: 'left' };
const noop2 = () => {};
const ctx = new Proxy(state, {
  get(t, k) {
    if (k === 'createLinearGradient' || k === 'createRadialGradient') return () => ({ addColorStop: noop });
    if (k === 'measureText') return () => ({ width: 10 });
    if (k === 'fillText') return (str, x, y) => {
      TEXTS.push(String(str));
      DRAWN.push({ text: String(str), align: t.textAlign, x, y });
    };
    if (k === 'strokeText') return (str) => { TEXTS.push('S:' + String(str)); };
    if (k === 'save') return () => { t._alignStack = t._alignStack || []; t._alignStack.push(t.textAlign); };
    if (k === 'restore') return () => { if (t._alignStack && t._alignStack.length) t.textAlign = t._alignStack.pop(); };
    if (typeof k === 'string' && /^(stroke|begin|move|line|quadratic|close|arc|translate|rotate|clear|rect|round)/i.test(k)) return noop2;
    return t[k] !== undefined ? t[k] : noop2;
  },
  set(t, k, v) { t[k] = v; return true; }
});
global.wx = {
  createCanvas: () => canvas,
  onTouchStart: (cb) => { global.__touchStart = cb; },
  onTouchMove: noop, onTouchEnd: noop, onTouchCancel: noop,
  createWebAudioContext: undefined
};
global.GameGlobal = {};
global.requestAnimationFrame = (cb) => { raf = cb; return 1; };
global.setTimeout = (fn) => { fn(); return 0; };
try {
  eval(fs.readFileSync(file, 'utf8'));
  let t = 0;
  for (let i = 0; i < 300; i++) { t += 16; const cb = raf; raf = null; if (cb) cb(t); }
  const st = global.GameGlobal.__multiplicationKing.state;
  var vw = global.windowWidth, vh = global.windowHeight;
  // 全屏拉伸：逻辑坐标 = 设备坐标 / (vw/SW, vh/SH)，无黑边
  var scx = vw / 1280, scy = vh / 720;
  var menuX = 640 * scx, menuY = 450 * scy;
  // 微信小游戏触摸对象用 clientX/clientY（不是 DOM 的 x/y），这里模拟真机行为
  global.__touchStart({ touches: [{ clientX: menuX, clientY: menuY }] });
  for (let i = 0; i < 20; i++) { t += 16; const cb = raf; raf = null; if (cb) cb(t); }
  const st2 = global.GameGlobal.__multiplicationKing.state;
  const b = st2.blocks.find(b => b.isCorrect);
  // 设备坐标 = 逻辑坐标 * scx/scy（全屏拉伸映射）
  const hitX = b ? (b.x + b.size/2) * scx : 0, hitY = b ? (b.y + b.size/2) * scy : 0;
  if (b) global.__touchStart({ touches: [{ clientX: hitX, clientY: hitY }] });
  for (let i = 0; i < 20; i++) { t += 16; const cb = raf; raf = null; if (cb) cb(t); }

  // ---- HUD 完整性断言：关键元素必须真的画出来 ----
  const HUD = [
    ['玩家血量数字', /^100$/],
    ['NPC血量数字', /^100$/],
    ['关卡徽章', /第.关/],
    ['得分', /得分/],
    ['击败', /击败/],
    ['底部操作提示', /点中正确的答案即可拔枪射击/],
    ['音乐开关', /♪/],
    ['开始菜单标题', /乘法格斗王/],
    ['菜单副标题', /九九乘法大决斗/],
    ['开始按钮', /开始决斗/],
  ];
  const missing = HUD.filter(([, re]) => !TEXTS.some(x => re.test(x))).map(([n]) => n);

  // ★ 题目必须真正居中（x=640 且 align='center'）。
  //   曾因 drawScore() 在 restore() 后多设一次 textAlign='left'，把题目冲成左对齐，
  //   截图表现为题目整体偏右；补这条断言防止再犯。
  const qDraw = DRAWN.filter(d => /^\d+ × \d+ = \?$/.test(d.text)).pop();
  const qCentered = !!qDraw && qDraw.align === 'center' && Math.abs(qDraw.x - 640) < 1;
  // 关卡徽章只显示「第几关 · 时辰」，不得再带乘数/方块数的副标题小字
  const noSubtitle = !TEXTS.some(x => /^乘数 \d+~\d+ · \d+ 个方块/.test(x));

  const renderErr = st.renderErr || '';
  const score = st2.score;
  const ok = missing.length === 0 && qCentered && noSubtitle && !renderErr && st2.npcHP < 100 && st2.score > 0;
  console.log(JSON.stringify({
    ok,
    realDevice: REAL_DEVICE,
    frames: 340,
    afterStart: st.phase,
    afterTap: st2.phase,
    blocks: st2.blocks.length,
    npcHP: st2.npcHP,
    score,
    renderErr: renderErr || null,
    missingHud: missing,
    questionCentered: qCentered,
    questionDraw: qDraw || null,
    noSubtitle,
    hitX, hitY
  }));
  if (!ok) process.exit(1);
} catch (e) {
  console.log(JSON.stringify({ ok: false, error: e.message, stack: e.stack }));
  process.exit(1);
}

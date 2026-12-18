const fs = require('fs');
const path = require('path');
const file = path.join(__dirname, 'game.js');
let raf = null;
const canvas = { width: 1280, height: 720, getContext: () => ctx };
global.windowWidth = Number(process.env.WW || 1280);
global.windowHeight = Number(process.env.WH || 720);
const noop = () => {};
const ctx = new Proxy({}, {
  get(t, k) {
    if (k === 'createLinearGradient' || k === 'createRadialGradient') return () => ({ addColorStop: noop });
    if (k === 'measureText') return () => ({ width: 10 });
    if (typeof k === 'string' && /^(fill|stroke|begin|move|line|quadratic|close|arc|save|restore|translate|rotate|clear|rect|round)/i.test(k)) return noop;
    return t[k] !== undefined ? t[k] : noop;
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
  console.log(JSON.stringify({ ok: true, frames: 340, afterStart: st.phase, afterTap: st2.phase, blocks: st2.blocks.length, npcHP: st2.npcHP, hitX, hitY }));
} catch (e) {
  console.log(JSON.stringify({ ok: false, error: e.message, stack: e.stack }));
  process.exit(1);
}

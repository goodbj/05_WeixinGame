const fs = require('fs');
const path = require('path');
const file = path.join(__dirname, 'game.js');
let raf = null;
const canvas = { width: 1280, height: 720, getContext: () => ctx };
global.windowWidth = 1280;
global.windowHeight = 720;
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
  var sc = Math.min(vw / 1280, vh / 720), ox = (vw - 1280 * sc) / 2, oy = (vh - 720 * sc) / 2;
  var menuX = ox + 640 * sc, menuY = oy + 450 * sc;
  global.__touchStart({ touches: [{ x: menuX, y: menuY }] });
  for (let i = 0; i < 20; i++) { t += 16; const cb = raf; raf = null; if (cb) cb(t); }
  const st2 = global.GameGlobal.__multiplicationKing.state;
  const b = st2.blocks.find(b => b.isCorrect);
  const hitX = b ? ox + (b.x + b.size/2) * sc : 0, hitY = b ? oy + (b.y + b.size/2) * sc : 0;
  if (b) global.__touchStart({ touches: [{ x: hitX, y: hitY }] });
  for (let i = 0; i < 20; i++) { t += 16; const cb = raf; raf = null; if (cb) cb(t); }
  console.log(JSON.stringify({ ok: true, frames: 340, afterStart: st.phase, afterTap: st2.phase, blocks: st2.blocks.length, npcHP: st2.npcHP, hitX, hitY }));
} catch (e) {
  console.log(JSON.stringify({ ok: false, error: e.message, stack: e.stack }));
  process.exit(1);
}

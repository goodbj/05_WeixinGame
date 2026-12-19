/**
 * 微信端冒烟自测：模拟微信小游戏环境（有 wx、无 document），
 * 加载根目录 game.js 入口，确认 boot() 执行、主循环跑两帧不崩。
 * 用法：npm run build && node ./scripts/wechat-smoke.cjs
 */
const noop = () => {};

const fakeCanvas = {
  width: 0,
  height: 0,
  style: {},
  getContext: () => ctxProxy,
};
// 兜底所有 2D ctx 方法：渲染不崩即可，值不重要
const ctxProxy = new Proxy({}, {
  get(_t, prop) {
    if (prop === 'canvas') return fakeCanvas;
    if (prop === 'measureText') return () => ({ width: 0, actualBoundingBoxAscent: 0, actualBoundingBoxDescent: 0 });
    return noop;
  },
  set() { return true; },
});

let rafCalls = 0;
globalThis.wx = {
  createCanvas: () => fakeCanvas,
  getStorageSync: () => '',
  setStorageSync: noop,
  onTouchStart: noop,
  onTouchMove: noop,
  onTouchEnd: noop,
  onTouchCancel: noop,
  onShow: noop,
  onHide: noop,
};
// 微信端主循环：跑两帧即停，避免脚本挂死
globalThis.requestAnimationFrame = (cb) => {
  if (++rafCalls <= 2) setTimeout(() => cb(globalThis.performance.now()), 0);
};

// node 无 document → typeof document === 'undefined'，与微信端一致（无需显式清）

try {
  require('../game.js');
  if (!globalThis.__mazeHunter) {
    throw new Error('boot 未执行：__mazeHunter 调试句柄没挂上（启动条件仍有问题）');
  }
  console.log('[OK] 微信端冒烟：入口加载 → boot 执行 → 主循环 2 帧渲染无异常');
  process.exit(0);
} catch (e) {
  console.error('[FAIL] 微信端冒烟：' + e.message);
  console.error(e.stack);
  process.exit(1);
}

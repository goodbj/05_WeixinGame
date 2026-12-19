/* 浏览器端 surface 适配器：鼠标（点击/拖拽/滚轮）+ 触摸 + 双指捏合
 * 关键：touch 与 mouse 的回调分开存，签名互不污染。
 *   - 鼠标回调：(x, y)
 *   - 触摸回调：(id, x, y)
 * 两套事件各走各的数组，绝不串味儿。
 */
/** 微信小游戏环境判定：wx.shareAppMessage 由微信运行时注入，浏览器里没有 */
export function isWechat() {
  return typeof wx !== 'undefined' && typeof wx.shareAppMessage === 'function';
}

/** 复制文本到剪贴板：微信走 wx.setClipboardData，浏览器走 navigator.clipboard + execCommand 降级。
 *  返回 Promise<boolean>：是否成功。 */
export async function copyText(text) {
  try {
    if (typeof wx !== 'undefined' && typeof wx.setClipboardData === 'function') {
      await new Promise((resolve, reject) => wx.setClipboardData({ data: text, success: resolve, fail: reject }));
      return true;
    }
  } catch (_) {}
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch (_) {}
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.cssText = 'position:fixed;left:-9999px;top:0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch (_) { return false; }
}

/** 发起微信好友/朋友圈分享：微信环境调 wx.shareAppMessage；浏览器返回 false（没法直接拉起）。 */
export function shareMessage(payload) {
  if (isWechat()) {
    wx.shareAppMessage(payload);
    return true;
  }
  return false;
}

/** 双端持久存储：微信走 wx.getStorageSync/setStorageSync，浏览器走 localStorage；失败一律静默。 */
export function loadString(key) {
  try {
    if (typeof wx !== 'undefined' && typeof wx.getStorageSync === 'function') {
      const v = wx.getStorageSync(key);
      return String(v === undefined || v === null ? '' : v);
    }
    const v2 = localStorage.getItem(key);
    return v2 === undefined || v2 === null ? '' : v2;
  } catch (_) { return ''; }
}

export function saveString(key, value) {
  try {
    if (typeof wx !== 'undefined' && typeof wx.setStorageSync === 'function') {
      wx.setStorageSync(key, value);
      return;
    }
    localStorage.setItem(key, value);
  } catch (_) { /* 存储失败不影响玩法 */ }
}

export function createBrowserSurface() {
  const canvas = document.getElementById('game');
  if (!canvas) throw new Error('缺少 #game canvas');

  const touchStartCbs = [], touchMoveCbs = [], touchEndCbs = [];
  const mouseDownCbs = [], mouseMoveCbs = [], mouseUpCbs = [];
  const keyCbs = [], wheelCbs = [];

  const toLocal = (clientX, clientY) => {
    const r = canvas.getBoundingClientRect();
    const sx = r.width > 0 ? canvas.width / r.width : 1;
    const sy = r.height > 0 ? canvas.height / r.height : 1;
    return { x: Math.round((clientX - r.left) * sx), y: Math.round((clientY - r.top) * sy) };
  };

  // ---- 触摸 ----
  canvas.addEventListener('touchstart', (e) => {
    e.preventDefault();
    for (const t of Array.from(e.changedTouches)) {
      const p = toLocal(t.clientX, t.clientY);
      for (const cb of touchStartCbs) cb(t.identifier, p.x, p.y);
      // 按钮/拖拽/干预统一走 pointer，touch 也转发过去（与微信端一致）
      for (const cb of mouseDownCbs) cb(p.x, p.y);
    }
  }, { passive: false });
  canvas.addEventListener('touchmove', (e) => {
    e.preventDefault();
    for (const t of Array.from(e.changedTouches)) {
      const p = toLocal(t.clientX, t.clientY);
      for (const cb of touchMoveCbs) cb(t.identifier, p.x, p.y);
      for (const cb of mouseMoveCbs) cb(p.x, p.y);
    }
  }, { passive: false });
  const finishTouch = (e) => {
    e.preventDefault();
    for (const t of Array.from(e.changedTouches)) {
      const p = toLocal(t.clientX, t.clientY);
      for (const cb of touchEndCbs) cb(t.identifier, p.x, p.y);
      for (const cb of mouseUpCbs) cb(p.x, p.y);
    }
  };
  canvas.addEventListener('touchend', finishTouch, { passive: false });
  canvas.addEventListener('touchcancel', finishTouch, { passive: false });

  // ---- 鼠标 ----
  canvas.addEventListener('mousedown', (e) => {
    const p = toLocal(e.clientX, e.clientY);
    for (const cb of mouseDownCbs) cb(p.x, p.y);
  });
  canvas.addEventListener('mousemove', (e) => {
    const p = toLocal(e.clientX, e.clientY);
    for (const cb of mouseMoveCbs) cb(p.x, p.y);
  });
  canvas.addEventListener('mouseup', (e) => {
    const p = toLocal(e.clientX, e.clientY);
    for (const cb of mouseUpCbs) cb(p.x, p.y);
  });
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const p = toLocal(e.clientX, e.clientY);
    for (const cb of wheelCbs) cb(p.x, p.y, e.deltaY < 0 ? 1 : -1);
  }, { passive: false });

  window.addEventListener('keydown', (e) => {
    if (!e.repeat) for (const cb of keyCbs) cb(e.key.toLowerCase());
  });

  return {
    canvas,
    onTouchStart(cb) { touchStartCbs.push(cb); },
    onTouchMove(cb) { touchMoveCbs.push(cb); },
    onTouchEnd(cb) { touchEndCbs.push(cb); },
    onPointerDown(cb) { mouseDownCbs.push(cb); },
    onPointerMove(cb) { mouseMoveCbs.push(cb); },
    onPointerUp(cb) { mouseUpCbs.push(cb); },
    onKeyDown(cb) { keyCbs.push(cb); },
    onWheel(cb) { wheelCbs.push(cb); },
    onVisibilityChange() {},
    requestFrame(cb) { requestAnimationFrame(cb); },
  };
}

/* ==================== 微信小游戏 surface ==================== */
/** 微信环境判据：wx 是微信小游戏运行时注入的全局对象，浏览器里没有。 */
function isWechatRuntime() {
  return typeof wx !== 'undefined' && typeof wx.createCanvas === 'function';
}

/**
 * 微信小游戏 surface：wx.createCanvas 建主屏，触摸走 wx.onTouchStart/Move/End。
 * 与浏览器 surface 同一套回调签名（鼠标/滚轮/键盘在手机上无意义，回调置空）。
 */
export function createWechatSurface() {
  const canvas = wx.createCanvas();
  const touchStartCbs = [], touchMoveCbs = [], touchEndCbs = [];
  const pointerDownCbs = [], pointerMoveCbs = [], pointerUpCbs = [];

  // ★ 坑位钉死：微信 clientX/clientY 是屏幕 CSS 像素，画布是 750×1334 逻辑分辨率。
  // 必须按比例换算，不能把 clientX 直接当画布坐标用。windowWidth/Height 是微信全局 CSS 尺寸。
  function winSize() {
    let w = 0, h = 0;
    try {
      if (typeof windowWidth === 'number' && windowWidth > 0) { w = windowWidth; h = windowHeight; }
    } catch (_) {}
    if (!w || !h) {
      try {
        const info = typeof wx.getWindowInfo === 'function' ? wx.getWindowInfo() : wx.getSystemInfoSync();
        w = info.windowWidth; h = info.windowHeight;
      } catch (_) {}
    }
    return { w: w || canvas.width, h: h || canvas.height };
  }
  function toCanvasXY(clientX, clientY) {
    const sz = winSize();
    return {
      x: Math.round(clientX * canvas.width / sz.w),
      y: Math.round(clientY * canvas.height / sz.h),
    };
  }

  wx.onTouchStart((e) => {
    for (const t of Array.from(e.changedTouches)) {
      const p = toCanvasXY(t.clientX, t.clientY);
      for (const cb of touchStartCbs) cb(t.identifier, p.x, p.y);
      // main.js 的按钮/拖拽都走 onPointerDown，微信端必须把 touchstart 转发过去
      for (const cb of pointerDownCbs) cb(p.x, p.y);
    }
  });
  wx.onTouchMove((e) => {
    for (const t of Array.from(e.changedTouches)) {
      const p = toCanvasXY(t.clientX, t.clientY);
      for (const cb of touchMoveCbs) cb(t.identifier, p.x, p.y);
      for (const cb of pointerMoveCbs) cb(p.x, p.y);
    }
  });
  const finish = (e) => {
    for (const t of Array.from(e.changedTouches)) {
      const p = toCanvasXY(t.clientX, t.clientY);
      for (const cb of touchEndCbs) cb(t.identifier, p.x, p.y);
      for (const cb of pointerUpCbs) cb(p.x, p.y);
    }
  };
  wx.onTouchEnd(finish);
  wx.onTouchCancel(finish);

  return {
    canvas,
    onTouchStart(cb) { touchStartCbs.push(cb); },
    onTouchMove(cb) { touchMoveCbs.push(cb); },
    onTouchEnd(cb) { touchEndCbs.push(cb); },
    onPointerDown(cb) { pointerDownCbs.push(cb); },
    onPointerMove(cb) { pointerMoveCbs.push(cb); },
    onPointerUp(cb) { pointerUpCbs.push(cb); },
    onKeyDown() {},
    onWheel() {},
    onVisibilityChange() {},
    requestFrame(cb) { requestAnimationFrame(cb); },
  };
}

/** 统一入口：微信走 createWechatSurface，浏览器走 createBrowserSurface。 */
export function createSurface() {
  return isWechatRuntime() ? createWechatSurface() : createBrowserSurface();
}

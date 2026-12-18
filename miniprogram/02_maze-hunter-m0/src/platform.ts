/** 微信小游戏 / 浏览器双端最小适配层。所有游戏代码只认这个接口。 */
export interface Surface {
  readonly canvas: HTMLCanvasElement;
  readonly width: number;
  readonly height: number;
  onTouchStart(handler: (id: number, x: number, y: number) => void): void;
  onTouchMove(handler: (id: number, x: number, y: number) => void): void;
  onTouchEnd(handler: (id: number) => void): void;
  onKeyDown(handler: (key: string) => void): void;
  onKeyUp(handler: (key: string) => void): void;
  onPointerDown(handler: (x: number, y: number) => void): void;
  onVisibilityChange(handler: (hidden: boolean) => void): void;
  requestFrame(callback: (timeMs: number) => void): void;
}

/** 轻量持久存储：微信走 wx.getStorageSync/setStorageSync，浏览器走 localStorage；失败一律静默。 */
export function loadString(key: string): string {
  try {
    const wx = (globalThis as unknown as { wx?: WechatMinigameGlobal }).wx;
    if (wx && typeof wx.getStorageSync === 'function') return String(wx.getStorageSync(key) ?? '');
    return localStorage.getItem(key) ?? '';
  } catch { return ''; }
}

export function saveString(key: string, value: string): void {
  try {
    const wx = (globalThis as unknown as { wx?: WechatMinigameGlobal }).wx;
    if (wx && typeof wx.setStorageSync === 'function') { wx.setStorageSync(key, value); return; }
    localStorage.setItem(key, value);
  } catch { /* 存储失败不影响玩法 */ }
}

/** 构造 Surface；wx 环境走全局 GameGlobal.canvas，浏览器走普通 DOM canvas。 */
export function createSurface(): Surface {
  const wx = (globalThis as unknown as { wx?: WechatMinigameGlobal }).wx;
  if (wx && typeof wx.createCanvas === 'function') {
    return createWechatSurface(wx);
  }
  return createBrowserSurface();
}

interface WechatMinigameGlobal {
  createCanvas(): HTMLCanvasElement;
  getStorageSync?(key: string): unknown;
  setStorageSync?(key: string, value: string): void;
  onTouchStart(cb: (e: { touches: Array<{ identifier: number; clientX: number; clientY: number }> }) => void): void;
  onTouchMove(cb: (e: { touches: Array<{ identifier: number; clientX: number; clientY: number }> }) => void): void;
  onTouchEnd(cb: (e: { changedTouches: Array<{ identifier: number }> }) => void): void;
  onTouchCancel(cb: (e: { changedTouches: Array<{ identifier: number }> }) => void): void;
  onShow(cb: () => void): void;
  onHide(cb: () => void): void;
}

function createWechatSurface(wx: WechatMinigameGlobal): Surface {
  const canvas = wx.createCanvas();
  const startHandlers: Array<(id: number, x: number, y: number) => void> = [];
  const moveHandlers: Array<(id: number, x: number, y: number) => void> = [];
  const endHandlers: Array<(id: number) => void> = [];
  const visibilityHandlers: Array<(hidden: boolean) => void> = [];
  wx.onTouchStart((e) => {
    for (const t of e.touches) for (const h of startHandlers) h(t.identifier, t.clientX, t.clientY);
  });
  wx.onTouchMove((e) => {
    for (const t of e.touches) for (const h of moveHandlers) h(t.identifier, t.clientX, t.clientY);
  });
  const end = (e: { changedTouches: Array<{ identifier: number }> }) => {
    for (const t of e.changedTouches) for (const h of endHandlers) h(t.identifier);
  };
  wx.onTouchEnd(end);
  wx.onTouchCancel(end);
  wx.onShow(() => { for (const h of visibilityHandlers) h(false); });
  wx.onHide(() => { for (const h of visibilityHandlers) h(true); });
  return {
    canvas,
    get width() { return canvas.width; },
    get height() { return canvas.height; },
    onTouchStart(h) { startHandlers.push(h); },
    onTouchMove(h) { moveHandlers.push(h); },
    onTouchEnd(h) { endHandlers.push(h); },
    onKeyDown() { /* 微信小游戏无物理键盘 */ },
    onKeyUp() { /* 微信小游戏无物理键盘 */ },
    onPointerDown() { /* 触屏走 onTouchStart */ },
    onVisibilityChange(h) { visibilityHandlers.push(h); },
    requestFrame(cb) { (globalThis as unknown as { requestAnimationFrame(f: (t: number) => void): void }).requestAnimationFrame(cb); },
  };
}

function createBrowserSurface(): Surface {
  const canvas = document.getElementById('game') as HTMLCanvasElement | null;
  if (!canvas) throw new Error('缺少 #game canvas');
  const startHandlers: Array<(id: number, x: number, y: number) => void> = [];
  const moveHandlers: Array<(id: number, x: number, y: number) => void> = [];
  const endHandlers: Array<(id: number) => void> = [];
  const downHandlers: Array<(x: number, y: number) => void> = [];
  const keyDownHandlers: Array<(key: string) => void> = [];
  const keyUpHandlers: Array<(key: string) => void> = [];
  const visibilityHandlers: Array<(hidden: boolean) => void> = [];
  /** 视口坐标 → 画布像素坐标：按 CSS 显示尺寸与画布分辨率的比例换算（页面可能整体缩放）。 */
  const scale = (client: number, css: number, size: number, cssSize: number): number =>
    Math.round((client - css) * (cssSize > 0 ? size / cssSize : 1));

  canvas.addEventListener('touchstart', (e) => {
    e.preventDefault();
    const rect = canvas.getBoundingClientRect();
    for (const t of Array.from(e.changedTouches)) {
      for (const h of startHandlers) h(t.identifier, scale(t.clientX, rect.left, canvas.width, rect.width), scale(t.clientY, rect.top, canvas.height, rect.height));
    }
  }, { passive: false });
  canvas.addEventListener('touchmove', (e) => {
    e.preventDefault();
    const rect = canvas.getBoundingClientRect();
    for (const t of Array.from(e.changedTouches)) {
      for (const h of moveHandlers) h(t.identifier, scale(t.clientX, rect.left, canvas.width, rect.width), scale(t.clientY, rect.top, canvas.height, rect.height));
    }
  }, { passive: false });
  const touchEnd = (e: TouchEvent) => {
    e.preventDefault();
    for (const t of Array.from(e.changedTouches)) for (const h of endHandlers) h(t.identifier);
  };
  canvas.addEventListener('touchend', touchEnd, { passive: false });
  canvas.addEventListener('touchcancel', touchEnd, { passive: false });
  canvas.addEventListener('mousedown', (e) => {
    const rect = canvas.getBoundingClientRect();
    for (const h of downHandlers) h(scale(e.clientX, rect.left, canvas.width, rect.width), scale(e.clientY, rect.top, canvas.height, rect.height));
  });
  window.addEventListener('keydown', (e) => {
    if (!e.repeat) for (const h of keyDownHandlers) h(e.key.toLowerCase());
  });
  window.addEventListener('keyup', (e) => {
    for (const h of keyUpHandlers) h(e.key.toLowerCase());
  });
  document.addEventListener('visibilitychange', () => {
    for (const h of visibilityHandlers) h(document.hidden);
  });

  return {
    canvas,
    get width() { return canvas.width; },
    get height() { return canvas.height; },
    onTouchStart(h) { startHandlers.push(h); },
    onTouchMove(h) { moveHandlers.push(h); },
    onTouchEnd(h) { endHandlers.push(h); },
    onKeyDown(h) { keyDownHandlers.push(h); },
    onKeyUp(h) { keyUpHandlers.push(h); },
    onPointerDown(h) { downHandlers.push(h); },
    onVisibilityChange(h) { visibilityHandlers.push(h); },
    requestFrame(cb) { requestAnimationFrame(cb); },
  };
}

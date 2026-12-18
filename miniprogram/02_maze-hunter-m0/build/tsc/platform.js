/** 轻量持久存储：微信走 wx.getStorageSync/setStorageSync，浏览器走 localStorage；失败一律静默。 */
export function loadString(key) {
    var _a, _b;
    try {
        const wx = globalThis.wx;
        if (wx && typeof wx.getStorageSync === 'function')
            return String((_a = wx.getStorageSync(key)) !== null && _a !== void 0 ? _a : '');
        return (_b = localStorage.getItem(key)) !== null && _b !== void 0 ? _b : '';
    }
    catch {
        return '';
    }
}
export function saveString(key, value) {
    try {
        const wx = globalThis.wx;
        if (wx && typeof wx.setStorageSync === 'function') {
            wx.setStorageSync(key, value);
            return;
        }
        localStorage.setItem(key, value);
    }
    catch { /* 存储失败不影响玩法 */ }
}
/** 构造 Surface；wx 环境走全局 GameGlobal.canvas，浏览器走普通 DOM canvas。 */
export function createSurface() {
    const wx = globalThis.wx;
    if (wx && typeof wx.createCanvas === 'function') {
        return createWechatSurface(wx);
    }
    return createBrowserSurface();
}
function createWechatSurface(wx) {
    const canvas = wx.createCanvas();
    const startHandlers = [];
    const moveHandlers = [];
    const endHandlers = [];
    const visibilityHandlers = [];
    wx.onTouchStart((e) => {
        for (const t of e.touches)
            for (const h of startHandlers)
                h(t.identifier, t.clientX, t.clientY);
    });
    wx.onTouchMove((e) => {
        for (const t of e.touches)
            for (const h of moveHandlers)
                h(t.identifier, t.clientX, t.clientY);
    });
    const end = (e) => {
        for (const t of e.changedTouches)
            for (const h of endHandlers)
                h(t.identifier);
    };
    wx.onTouchEnd(end);
    wx.onTouchCancel(end);
    wx.onShow(() => { for (const h of visibilityHandlers)
        h(false); });
    wx.onHide(() => { for (const h of visibilityHandlers)
        h(true); });
    return {
        canvas,
        get width() { return canvas.width; },
        get height() { return canvas.height; },
        onTouchStart(h) { startHandlers.push(h); },
        onTouchMove(h) { moveHandlers.push(h); },
        onTouchEnd(h) { endHandlers.push(h); },
        onKeyDown() { },
        onKeyUp() { },
        onPointerDown() { },
        onVisibilityChange(h) { visibilityHandlers.push(h); },
        requestFrame(cb) { globalThis.requestAnimationFrame(cb); },
    };
}
function createBrowserSurface() {
    const canvas = document.getElementById('game');
    if (!canvas)
        throw new Error('缺少 #game canvas');
    const startHandlers = [];
    const moveHandlers = [];
    const endHandlers = [];
    const downHandlers = [];
    const keyDownHandlers = [];
    const keyUpHandlers = [];
    const visibilityHandlers = [];
    /** 视口坐标 → 画布像素坐标：按 CSS 显示尺寸与画布分辨率的比例换算（页面可能整体缩放）。 */
    const scale = (client, css, size, cssSize) => Math.round((client - css) * (cssSize > 0 ? size / cssSize : 1));
    canvas.addEventListener('touchstart', (e) => {
        e.preventDefault();
        const rect = canvas.getBoundingClientRect();
        for (const t of Array.from(e.changedTouches)) {
            for (const h of startHandlers)
                h(t.identifier, scale(t.clientX, rect.left, canvas.width, rect.width), scale(t.clientY, rect.top, canvas.height, rect.height));
        }
    }, { passive: false });
    canvas.addEventListener('touchmove', (e) => {
        e.preventDefault();
        const rect = canvas.getBoundingClientRect();
        for (const t of Array.from(e.changedTouches)) {
            for (const h of moveHandlers)
                h(t.identifier, scale(t.clientX, rect.left, canvas.width, rect.width), scale(t.clientY, rect.top, canvas.height, rect.height));
        }
    }, { passive: false });
    const touchEnd = (e) => {
        e.preventDefault();
        for (const t of Array.from(e.changedTouches))
            for (const h of endHandlers)
                h(t.identifier);
    };
    canvas.addEventListener('touchend', touchEnd, { passive: false });
    canvas.addEventListener('touchcancel', touchEnd, { passive: false });
    canvas.addEventListener('mousedown', (e) => {
        const rect = canvas.getBoundingClientRect();
        for (const h of downHandlers)
            h(scale(e.clientX, rect.left, canvas.width, rect.width), scale(e.clientY, rect.top, canvas.height, rect.height));
    });
    window.addEventListener('keydown', (e) => {
        if (!e.repeat)
            for (const h of keyDownHandlers)
                h(e.key.toLowerCase());
    });
    window.addEventListener('keyup', (e) => {
        for (const h of keyUpHandlers)
            h(e.key.toLowerCase());
    });
    document.addEventListener('visibilitychange', () => {
        for (const h of visibilityHandlers)
            h(document.hidden);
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

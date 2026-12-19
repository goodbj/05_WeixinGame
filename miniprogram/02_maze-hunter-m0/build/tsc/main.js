import { createSurface, loadString, saveString } from './platform.js';
import { createSfx } from './audio.js';
import { TUNING, speedForLength } from './constants.js';
import { MAP_TEMPLATES, PAUSE_BUTTON, VIEW_H, VIEW_W, createGame, render } from './render.js';
const DIRS = {
    arrowup: { x: 0, y: -1 }, w: { x: 0, y: -1 },
    arrowdown: { x: 0, y: 1 }, s: { x: 0, y: 1 },
    arrowleft: { x: -1, y: 0 }, a: { x: -1, y: 0 },
    arrowright: { x: 1, y: 0 }, d: { x: 1, y: 0 },
};
export function boot() {
    const surface = createSurface();
    const canvas = surface.canvas;
    canvas.width = VIEW_W;
    canvas.height = VIEW_H;
    try {
        // 浏览器需要 CSS 尺寸；微信小游戏主屏 canvas 尺寸由 width/height 决定，style 可能不存在
        canvas.style.width = `${VIEW_W}px`;
        canvas.style.height = `${VIEW_H}px`;
    }
    catch { /* 微信端无 style 时忽略 */ }
    const ctx = canvas.getContext('2d');
    if (!ctx)
        throw new Error('Canvas 2D 上下文不可用');
    let mapIndex = 0;
    const sfx = createSfx();
    let best = parseInt(loadString('maze-hunter-best'), 10) || 0;
    let paused = false;
    let shake = 0;
    let resultSaved = false;
    const hud = {
        time: 0, score: 0, best, kills: 0, length: TUNING.initialLength,
        speed: speedForLength(TUNING.initialLength), mapName: MAP_TEMPLATES[0].name,
        banner: '长吃短 · 短躲长 · 打尾减节 · 吃果变长', bannerTimer: 4,
    };
    const control = { fire: false, restart: false };
    const app = {
        game: null, hud, control, surface,
        paused: false, shake: 0, restart: () => { }, nextMap: () => { }, togglePause: () => { },
    };
    /** 建局工厂：初始局与重开共用同一套事件（横幅 + 音效 + 震动）。 */
    const makeGame = () => createGame(MAP_TEMPLATES[mapIndex], Date.now(), {
        onShoot: () => sfx.play('shoot'),
        onKill: (victim) => {
            sfx.play('kill');
            shake = 8;
            setBanner(`击败 ${victim.label}！长度 +${TUNING.killBonus}`);
        },
        onFruit: () => { sfx.play('fruit'); setBanner('吃到星果，长度 +1'); },
        onHit: (victim) => { sfx.play('hit'); setBanner(`命中 ${victim.label}，敌长度 -1`); },
        onDeath: (cause) => { sfx.play('death'); shake = 14; setBanner(cause); },
        onVictory: () => { sfx.play('victory'); setBanner('突围成功！'); },
    });
    const restart = () => {
        const template = MAP_TEMPLATES[mapIndex];
        app.game = makeGame();
        hud.time = 0;
        paused = false;
        app.paused = false;
        shake = 0;
        app.shake = 0;
        resultSaved = false;
        setBanner(`第 ${mapIndex + 1} 张地图：${template.name}`);
    };
    const setBanner = (msg) => {
        hud.banner = msg;
        hud.bannerTimer = 3;
    };
    const togglePause = () => {
        if (app.game.phase !== 'playing')
            return;
        paused = !paused;
        app.paused = paused;
    };
    app.restart = restart;
    app.togglePause = togglePause;
    app.nextMap = () => { mapIndex = (mapIndex + 1) % MAP_TEMPLATES.length; restart(); };
    app.game = makeGame();
    const nearPauseButton = (x, y) => Math.hypot(x - PAUSE_BUTTON.x, y - PAUSE_BUTTON.y) <= PAUSE_BUTTON.r + 8;
    // 键盘
    surface.onKeyDown((key) => {
        sfx.unlock();
        if (key === 'r') {
            restart();
            return;
        }
        if (key === 'n') {
            app.nextMap();
            return;
        }
        if (key === 'p' || key === 'escape') {
            togglePause();
            return;
        }
        if (paused)
            return;
        if (key === ' ' || key === 'j') {
            control.fire = true;
            app.game.shoot();
            return;
        }
        const dir = DIRS[key];
        if (dir)
            app.game.setDirection(dir);
    });
    surface.onKeyUp((key) => {
        if (key === ' ' || key === 'j')
            control.fire = false;
    });
    surface.onPointerDown((x, y) => {
        sfx.unlock();
        if (nearPauseButton(x, y)) {
            togglePause();
            return;
        }
        if (paused) {
            togglePause();
            return;
        }
        if (y > VIEW_H - 64 && x > VIEW_W - 100) {
            app.game.shoot();
            control.fire = true;
            setTimeout(() => { control.fire = false; }, 100);
            return;
        }
        if (app.game.phase !== 'playing') {
            restart();
            return;
        }
    });
    // 触屏：左半屏滑动定四向；右下开火；暂停键切换暂停；结算页点击重开
    let touchId = -1;
    let touchOrigin = { x: 0, y: 0 };
    surface.onTouchStart((id, x, y) => {
        sfx.unlock();
        if (nearPauseButton(x, y)) {
            togglePause();
            return;
        }
        if (paused) {
            togglePause();
            return;
        }
        if (x > VIEW_W - 100 && y > VIEW_H - 64) {
            app.game.shoot();
            control.fire = true;
            return;
        }
        if (app.game.phase !== 'playing') {
            restart();
            return;
        }
        if (x < VIEW_W * 0.6 && touchId < 0) {
            touchId = id;
            touchOrigin = { x, y };
        }
    });
    surface.onTouchMove((id, x, y) => {
        if (id !== touchId)
            return;
        const dx = x - touchOrigin.x;
        const dy = y - touchOrigin.y;
        if (Math.max(Math.abs(dx), Math.abs(dy)) < 14)
            return;
        if (Math.abs(dx) > Math.abs(dy))
            app.game.setDirection({ x: dx > 0 ? 1 : -1, y: 0 });
        else
            app.game.setDirection({ x: 0, y: dy > 0 ? 1 : -1 });
        touchOrigin = { x, y };
    });
    surface.onTouchEnd((id) => {
        if (id === touchId)
            touchId = -1;
        if (control.fire)
            control.fire = false;
    });
    surface.onVisibilityChange((hidden) => {
        last = performance.now();
        // 切后台自动暂停，回到前台不偷跑
        if (hidden && app.game.phase === 'playing' && !paused) {
            paused = true;
            app.paused = true;
        }
    });
    // 主循环
    let last = performance.now();
    const loop = (now) => {
        const dt = Math.min((now - last) / 1000, 0.05);
        last = now;
        if (!paused)
            app.game.update(dt);
        shake = Math.max(0, shake - dt * 26);
        app.shake = shake;
        hud.time = app.game.elapsed;
        hud.score = app.game.score;
        hud.kills = app.game.kills;
        hud.length = app.game.player.cells.length;
        hud.speed = speedForLength(hud.length);
        hud.bannerTimer = Math.max(0, hud.bannerTimer - dt);
        // 结算落定：一次性写入最高分（浏览器 localStorage / 微信 storage 双端通用）
        if (app.game.phase !== 'playing' && !resultSaved) {
            resultSaved = true;
            if (app.game.score > best) {
                best = app.game.score;
                saveString('maze-hunter-best', String(best));
            }
            hud.best = best;
        }
        render(ctx, app);
        surface.requestFrame(loop);
    };
    surface.requestFrame(loop);
    // 暴露调试句柄，供浏览器自测脚本读取状态（不影响正式玩法）
    globalThis.__mazeHunter = app;
    return app;
}
// 双端启动：浏览器有 document，微信小游戏有 wx.createCanvas（无 DOM）。
// 光认 document 会让微信端永不 boot，白屏。
const g = globalThis;
const isWechat = typeof g.wx !== 'undefined' && typeof g.wx.createCanvas === 'function';
const isBrowser = typeof document !== 'undefined';
if (isBrowser || isWechat)
    boot();

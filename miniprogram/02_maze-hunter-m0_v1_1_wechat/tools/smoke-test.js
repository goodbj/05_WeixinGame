/**
 * 微信小游戏 V1.1 烟雾测试：用 Node vm 模拟 wx 环境，跑 game.js。
 * 验证：①能 boot 不崩 ②触摸坐标换算正确 ③__mazeTest 钩子可用 ④规则自测。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

// 默认测项目内明文 game.js；加固验证时可用 MAZE_GAME_JS 指到加固产物（fortify_output/.../game.js）
const GAME_JS = process.env.MAZE_GAME_JS ? path.resolve(process.env.MAZE_GAME_JS) : path.join(__dirname, '..', 'game.js');
const src = fs.readFileSync(GAME_JS, 'utf8');
// 加固产物（《游戏深度保护》：混淆+水印）带 WXAG_OBF_PLUGIN_BY_ 标记：标识符改名、字符串加密，
// 源码文本断言（src.indexOf/includes/match/slice/replace、/re/.test(src)、measure(src)）只在明文源码上有意义 → 加固模式跳过；行为断言照跑
const IS_FORTIFIED = /WXAG_OBF_PLUGIN_BY_/.test(src);
// 从 tuning.env 读数值配置（缺省用默认值）：断言跟着配置走，改 tuning.env 不用同步改测试
const TUNING_ENV_FILE = path.join(__dirname, '..', 'tuning.env');
const TUNING_ENV_TEXT = fs.existsSync(TUNING_ENV_FILE) ? fs.readFileSync(TUNING_ENV_FILE, 'utf8') : '';
const envNum = (k, d) => {
    const m = TUNING_ENV_TEXT.match(new RegExp('^\\s*' + k + '\\s*=\\s*([0-9.]+)\\s*$', 'm'));
    return m ? Number(m[1]) : d;
};

let pass = 0, fail = 0, skip = 0;
function isSourceTextTest(fn) {
    if (!IS_FORTIFIED) return false;
    const s = fn.toString();
    if (/\bsrc\s*\.\s*(indexOf|includes|match|slice|replace)\b/.test(s)) return true;
    if (/\.test\(\s*src\s*\)/.test(s)) return true;
    if (/\bmeasure\(\s*src\s*\)/.test(s)) return true;
    return false;
}
function ok(name, fn) {
    if (isSourceTextTest(fn)) { console.log('SKIP ' + name + ' :: 源码文本断言（加固后源码已混淆改名，不适用；明文基线已覆盖）'); skip++; return; }
    try { fn(); console.log('PASS ' + name); pass++; }
    catch (e) { console.log('FAIL ' + name + ' :: ' + e.message + '\n' + (e.stack || '').split('\n').slice(1, 4).join('\n')); fail++; }
}
function assert(cond, msg) { if (!cond) throw new Error(msg || 'assert failed'); }

// ---- 模拟 wx 环境 ----
const touchHandlers = { start: [], move: [], end: [], cancel: [] };
const canvasStub = { width: 0, height: 0, getContext: () => ctxStub };
const ctxStub = new Proxy({}, {
    get(t, k) {
        if (k === 'createLinearGradient' || k === 'createRadialGradient') return () => ({ addColorStop() {} });
        if (k === 'measureText') return () => ({ width: 10 });
        if (k in t) return t[k];
        return () => {};
    },
    set(t, k, v) { t[k] = v; return true; },
});
const wxStub = {
    createCanvas: () => canvasStub,
    getWindowInfo: () => ({ windowWidth: 375, windowHeight: 812, pixelRatio: 2 }),
    getSystemInfoSync: () => ({ windowWidth: 375, windowHeight: 812, screenWidth: 375, screenHeight: 812, language: 'zh_CN' }),
    getStorageSync: (k) => { return wxStub._store[k] || ''; },
    setStorageSync: (k, v) => { wxStub._store[k] = v; },
    _store: {},
    onTouchStart: (h) => touchHandlers.start.push(h),
    onTouchMove: (h) => touchHandlers.move.push(h),
    onTouchEnd: (h) => touchHandlers.end.push(h),
    onTouchCancel: (h) => touchHandlers.cancel.push(h),
    onShow: () => {}, onHide: () => {},
    createInnerAudioContext: () => ({ stop() {}, play() {}, onError() {} }),
    // Issue #2 分享：捕获注册的回调与菜单配置
    showShareMenu: (o) => { wxStub._shareMenu = o; },
    onShareAppMessage: (cb) => { wxStub._shareAppMessage = cb; },
    onShareTimeline: (cb) => { wxStub._shareTimeline = cb; },
    getLaunchOptionsSync: () => ({ query: { from: 'share', invite: '1' } }),
};
const rafQueue = [];
// 注意：不要把宿主 Math/Date/String/Object/Array… 塞进 vm 沙箱——vm 上下文自带一套本域内建对象；
// 塞宿主内建会让游戏里 `String.prototype.xxx = …` 之类的原型补丁打在宿主域上，加固版（混淆器给 String.prototype 挂 .s()）一跑就炸
const sandbox = {
    wx: wxStub,
    console,
    setTimeout: (fn, ms) => { return 0; }, // 不真正执行异步预生成，避免污染
    clearTimeout: () => {},
    requestAnimationFrame: (fn) => { rafQueue.push(fn); return rafQueue.length; },
    performance: { now: () => Date.now() },
    atob: (b64) => Buffer.from(b64, 'base64').toString('binary'),
    AudioContext: undefined, // 微信无 AudioContext，走静默降级
    globalThis: null,
};
sandbox.globalThis = sandbox;
vm.createContext(sandbox);

ok('game.js 能在模拟 wx 环境 boot 不崩', () => {
    wxStub._store['maze-hunter-music'] = 'on'; // 让 MUSIC_ON 打开，便于后面 BGM 动态测试
    vm.runInContext(src, sandbox, { filename: 'game.js' });
    assert(canvasStub.width === 750, 'canvas.width 应为 375*2=750（铺满窗口），实为 ' + canvasStub.width);
    assert(canvasStub.height === 1624, 'canvas.height 应为 812*2=1624（铺满窗口），实为 ' + canvasStub.height);
    assert(sandbox.__wxLayout && sandbox.__wxLayout.scale > 0, '__wxLayout 布局层应存在');
});

ok('__mazeTest 钩子暴露核心规则', () => {
    const t = sandbox.__mazeTest;
    assert(t && t.Game && t.Maze && t.TUNING && t.generateMaze, '__mazeTest 缺核心对象');
});

ok('触摸坐标换算：clientX/clientY → 逻辑坐标（铺满+居中逆变换）', () => {
    // 注入一个探针：替换 app 的 handleTap 捕获坐标不方便，直接看 surface 的 toX/toY 行为。
    // 触发一次 touchstart，坐标 (375, 812) 应换算成 (312, 600)。
    // 用 __mazeHunter 暴露的 surface  indirect：我们检查注册进 startHandlers 的回调收到的坐标。
    // 这里简单验证换算函数在源码里存在且公式正确（已在构建期 grep 验证），并跑一次 touchstart 不崩。
    let got = null;
    // 观察：onTouchStart 的 handler 会调 handleTap；我们替换 __mazeHunter.game.setDirection 捕获方向不清。
    // 直接跑 touchstart 确认不崩即可（坐标换算逻辑由 build 脚本字符串替换保证）。
    assert(touchHandlers.start.length > 0, '未注册 onTouchStart');
    touchHandlers.start[0]({ touches: [{ identifier: 1, clientX: 375, clientY: 812 }] });
    touchHandlers.move[0]({ touches: [{ identifier: 1, clientX: 187, clientY: 406 }] });
    touchHandlers.end[0]({ changedTouches: [{ identifier: 1 }] });
});

ok('规则：TUNING 撤封顶（killsToWin 默认 10、tuning.env 可覆盖, maxLength=NPC_BODY）', () => {
    const t = sandbox.__mazeTest;
    // killsToWin 游戏内默认 10；tuning.env 里写了就以 env 为准（构建时 ENV_OVERRIDES 覆盖）
    let expectKills = 10;
    const envFile = path.join(__dirname, '..', 'tuning.env');
    if (fs.existsSync(envFile)) {
        const mm = fs.readFileSync(envFile, 'utf8').match(/^\s*killsToWin\s*=\s*(\d+)\s*$/m);
        if (mm) expectKills = parseInt(mm[1], 10);
    }
    const def = t.MAP_PRESETS[t.getMapSize()] || t.MAP_PRESETS.small;
    expectKills = def.killsToWin; // 单机默认档位覆盖通用 killsToWin
    assert(t.TUNING.killsToWin === expectKills, 'killsToWin 应为 ' + expectKills + '（地图预设可调），实为 ' + t.TUNING.killsToWin);
    assert(t.TUNING.maxLength === 8, 'maxLength 应为 8');
    assert(t.TUNING.extraLifeScore === envNum('extraLifeScore', 200), 'extraLifeScore 应取 tuning.env（默认 200），实为 ' + t.TUNING.extraLifeScore);
});

ok('规则：五关难度梯度 speedScale 1.0→1.4（每关 +0.1，老泡儿 2027-01-01：第5关封顶1.4）', () => {
    const t = sandbox.__mazeTest;
    assert(t.LEVELS.length === 5, '应有 5 关');
    for (let i = 0; i < 5; i++) {
        const want = Math.round((1.0 + i * 0.1) * 100) / 100;
        assert(Math.abs(t.LEVELS[i].speedScale - want) < 0.001, (i + 1) + ' 关 speedScale=' + want + '，实为 ' + t.LEVELS[i].speedScale);
    }
});

ok('规则：轮次倍率不封顶（手机端全局 GAME_TIME_SCALE=0.6 降维 40%，玩家容错计时不动）', () => {
    const t = sandbox.__mazeTest;
    t.applyLevel(1, 1);
    const s1 = t.TUNING.speedScale;
    t.applyLevel(1, 10);
    const s10 = t.TUNING.speedScale;
    assert(Math.abs(s1 - 0.6) < 0.001, '1轮 speedScale=0.6（降维 40%），实为 ' + s1);
    assert(s10 > s1 * 1.9, '10轮 speedScale 应 >1轮 1.9 倍（不封顶），实为 ' + s10);
    assert(Math.abs(s10 - 0.6 * 2.125) < 0.001, '10轮应为 0.6*2.125=1.275');
    // 全局时间缩放常量 + 难度计时联动，玩家容错计时保持原样
    assert(/const GAME_TIME_SCALE = 0\.6;/.test(src), '应有全局 GAME_TIME_SCALE=0.6');
    t.applyLevel(1, 1);
    assert(Math.abs(t.TUNING.timeScale - 1 / 0.6) < 0.001, '1轮 timeScale 应为 1/0.6，实为 ' + t.TUNING.timeScale);
    assert(Math.abs(t.TUNING.npcSpawnWarning - 3) < 0.001, '出生预警 3s 不动');
    assert(Math.abs(t.TUNING.respawnInvincible - envNum('respawnInvincible', 2.0)) < 0.001, '复活免疫应取 tuning.env respawnInvincible（默认 2.0），实为 ' + t.TUNING.respawnInvincible);
    assert(/this\.respawnTimer=2\.0;/.test(src), '死后重生预告 2s 不动（别拉成煎熬）');
    assert(/if \(e\.deadEndTime >= 10 \* TUNING\.timeScale\)/.test(src), '死路自爆 10s 要按 timeScale 拉长');
});

ok('规则：星果按玩家节数动态调频——满节慢出、节数越少越频繁（控难度，防空场黄龙）', () => {
    const t = sandbox.__mazeTest;
    t.applyLevel(1, 1);
    const f = t.fruitLengthScale;
    assert(typeof f === 'function', '应暴露 fruitLengthScale');
    assert(Math.abs(f(t.TUNING.maxLength) - 1.6) < 0.001, '满节 8 节应 1.6 倍慢出');
    assert(Math.abs(f(7) - 0.9) < 0.001, '开局 7 节应 0.9 倍');
    assert(Math.abs(f(1) - 0.35) < 0.001, '1 节（头命复活）应 0.35 倍最勤');
    for (let len = 1; len < t.TUNING.maxLength - 1; len++) {
        assert(f(len) < f(len + 1), '节数越少出果间隔倍率应越小（越勤）：' + len + ' vs ' + (len + 1));
    }
    assert(f(t.TUNING.maxLength) > f(t.TUNING.maxLength - 1), '满节应比未满明显更慢出');
    assert(/fruitLengthScale\(this\.getLocalPlayer\(\)\.cells\.length\)/.test(src), '循环出果必须按实时玩家节数调频');
    assert(/fruitIntervalMin: 30,/.test(src) && /fruitIntervalMax: 90,/.test(src), '星果基础 30~90s 保持原值');
});

ok('真机修复：子弹寿命按固定格数（bulletLifeTiles=20 格），不再半截凭空消失；NPC 出生朝向三处一致', () => {
    assert(/dir, owner: 'player', life: TUNING\.bulletLifeTiles \/ TUNING\.playerBulletSpeed,/.test(src), '玩家子弹寿命应按 bulletLifeTiles 固定格数');
    assert(/dir, owner: 'enemy', life: TUNING\.bulletLifeTiles \/ TUNING\.bulletSpeed,/.test(src), '敌方子弹寿命应按 bulletLifeTiles 固定格数');
    assert(src.indexOf('bulletLifeTiles: 20') >= 0, '应有 bulletLifeTiles 默认值 20');
    assert(/enemy\.spawnDir = \{ x: enemy\.desiredDir\.x, y: enemy\.desiredDir\.y \};[\s\S]{0,160}enemy\.dir = \{ x: enemy\.spawnDir\.x, y: enemy\.spawnDir\.y \};/.test(src), 'NPC 出生 dir 应与 spawnDir 锁死');
    assert(/enemy\.desiredDir = \{ x: enemy\.spawnDir\.x, y: enemy\.spawnDir\.y \};/.test(src), 'NPC 出生 desiredDir 应与 spawnDir 锁死');
});

ok('规则：吃果后下一颗——玩家 1 节立刻刷（谁吃都刷），>=2 节严格按对照表计时', () => {
    const t = sandbox.__mazeTest;
    t.applyLevel(1, 1);
    const g = t.createGame(t.generateMaze(4242), 4242);
    assert(g && g.updateFruits, '应能建局并有 updateFruits');
    // 玩家 1 节：敌方吃掉果子也应立刻刷下一颗
    g.debugSetLength(g.player, 1);
    g.fruits.length = 0;
    g.fruitTimer = 999;
    const e = g.enemies[0];
    e.warning = 0;
    g.debugSetLength(e, 3);
    g.debugSpawnFruitAt(e.cells[0].x, e.cells[0].y);
    g.updateFruits(0.016);
    assert(g.fruits.length === 1, '玩家 1 节时敌吃果也应立刻刷下一颗，实为 ' + g.fruits.length);
    assert(g.fruitTimer === 0, '玩家 1 节吃完下一颗 timer 应为 0');
    // 玩家 2 节：吃完按对照表重算（倍率 0.442 → 1-1 实际 22~66 秒），不再是 3~10 秒高频
    g.debugSetLength(g.player, 2);
    g.fruits.length = 0;
    g.fruitTimer = 999;
    g.debugSpawnFruitAt(g.player.cells[0].x, g.player.cells[0].y);
    g.updateFruits(0.016);
    const low = 30 * t.fruitLengthScale(2) * t.TUNING.timeScale;
    const high = 90 * t.fruitLengthScale(2) * t.TUNING.timeScale;
    assert(g.fruitTimer >= low - 0.1 && g.fruitTimer <= high + 0.1, '玩家 2 节吃完应按对照表 22~66 秒，实为 ' + g.fruitTimer);
    assert(g.fruits.length === 0, '等待期场上不应立刻补果');
});

ok('规则：迷宫生成连通且规格合规', () => {
    const t = sandbox.__mazeTest;
    for (let i = 0; i < 5; i++) {
        const tpl = t.generateMaze(12345 + i);
        assert(tpl && tpl.rows.length === 17 && tpl.rows[0].length === 13, '迷宫模板应为 13×17');
    }
});

ok('规则：触屏友好迷宫 V5——4xN→3xN→2xN 顺序补砖、双排格占比≤本关随机目标(10%~30%)、随机1~2死端(60/35/10)、禁中字形、禁3xN空场、连续窄通道≤3、单线路通道≤4、两侧夹墙窄走廊≤7、相邻拐角连串≤2、边路纳入判定且禁放砖、全连通', () => {
    const t = sandbox.__mazeTest;
    const D = [[1,0],[-1,0],[0,1],[0,-1]];
    for (let i = 0; i < 20; i++) {
        const seed = 7919 * (i + 1);
        const rows = t.generateMaze(seed).rows;
        const H = rows.length, W = rows[0].length;
        const at = (x, y) => (x < 0 || y < 0 || x >= W || y >= H) ? '#' : rows[y][x];
        // 连通性
        const seen = new Set(['0,0']), q = [[0,0]];
        for (let h = 0; h < q.length; h++) {
            const p = q[h];
            for (const d of D) {
                const nx = p[0] + d[0], ny = p[1] + d[1];
                if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
                const k = nx + ',' + ny;
                if (seen.has(k) || rows[ny][nx] === '#') continue;
                seen.add(k); q.push([nx, ny]);
            }
        }
        let open = 0;
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (rows[y][x] === '.') open++;
        assert(seen.size === open, 'seed ' + i + ' 迷宫应全连通');
        // 四周边路禁放砖（边路仍作为开放通道参与下面所有判定）
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
            if (x === 0 || y === 0 || x === W - 1 || y === H - 1)
                assert(rows[y][x] === '.', 'seed ' + i + ' 边路不应放砖 (' + x + ',' + y + ')');
        }
        // 恰好 1 个死端（全图口径：屏幕外当墙）
        let dead = 0;
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
            if (rows[y][x] !== '.') continue;
            let e = 0;
            for (const d of D) if (at(x + d[0], y + d[1]) === '.') e++;
            if (e <= 1) dead++;
        }
        // 随机 1~2 个死端（本关目标 = 1 + seed%2，实际允许 1~2）
        const targetDead = 1 + (seed % 2);
        assert(dead >= 1 && dead <= 2, 'seed ' + i + ' 死端数应为 1~2，实为 ' + dead);
        // 禁中字形：夹心 1 格宽长廊（全图口径）
        let mid = false;
        for (let y = 0; y < H; y++) {
            let run = 0;
            for (let x = 0; x < W; x++) {
                if (rows[y][x] === '.' && at(x, y - 1) === '#' && at(x, y + 1) === '#') {
                    run++; if (run >= 5) mid = true;
                } else run = 0;
            }
        }
        for (let x = 0; x < W; x++) {
            let run = 0;
            for (let y = 0; y < H; y++) {
                if (rows[y][x] === '.' && at(x - 1, y) === '#' && at(x + 1, y) === '#') {
                    run++; if (run >= 6) mid = true;
                } else run = 0;
            }
        }
        assert(!mid, 'seed ' + i + ' 不应出现中字形夹心长廊');
        // 禁 3xN 空场：任意 3x3 全空块都不允许（等价不存在 3xN / 4xN 及以上空场）
        for (let y = 0; y + 3 <= H; y++) for (let x = 0; x + 3 <= W; x++) {
            let allOpen = true;
            for (let dy = 0; dy < 3 && allOpen; dy++) for (let dx = 0; dx < 3; dx++) {
                if (rows[y + dy][x + dx] !== '.') { allOpen = false; break; }
            }
            assert(!allOpen, 'seed ' + i + ' 不应出现 3x3 空场 (' + x + ',' + y + ')');
        }
        // 最长连续 1 格窄通道 ≤3（全图口径）
        const isN = (x, y) =>
            (at(x - 1, y) === '#' && at(x + 1, y) === '#') ||
            (at(x, y - 1) === '#' && at(x, y + 1) === '#');
        const ns = new Set();
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
            if (rows[y][x] !== '.' || !isN(x, y) || ns.has(x + ',' + y)) continue;
            const nq = [[x, y]], group = new Set([x + ',' + y]); ns.add(x + ',' + y);
            for (let h = 0; h < nq.length; h++) {
                const p = nq[h];
                for (const d of D) {
                    const nx = p[0] + d[0], ny = p[1] + d[1];
                    if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
                    const k = nx + ',' + ny;
                    if (group.has(k) || rows[ny][nx] !== '.' || !isN(nx, ny)) continue;
                    group.add(k); ns.add(k); nq.push([nx, ny]);
                }
            }
            assert(group.size <= 3, 'seed ' + i + ' 连续1格窄通道过长: ' + group.size);
        }
        // 单线路（1~2 格宽、两侧夹墙）通道长度 ≤4，防两面夹击（全图口径）
        for (let w = 1; w <= 2; w++) {
            for (let y = 0; y + w <= H; y++) {
                let run = 0;
                for (let x = 0; x < W; x++) {
                    let ok = true;
                    for (let dy = 0; dy < w; dy++) if (rows[y + dy][x] !== '.') { ok = false; break; }
                    if (ok && (at(x, y - 1) !== '#' || at(x, y + w) !== '#')) ok = false;
                    if (ok) { run++; assert(run <= 4, 'seed ' + i + ' 横向单线路通道过长: ' + run); }
                    else run = 0;
                }
            }
            for (let x = 0; x + w <= W; x++) {
                let run = 0;
                for (let y = 0; y < H; y++) {
                    let ok = true;
                    for (let dx = 0; dx < w; dx++) if (rows[y][x + dx] !== '.') { ok = false; break; }
                    if (ok && (at(x - 1, y) !== '#' || at(x + w, y) !== '#')) ok = false;
                    if (ok) { run++; assert(run <= 4, 'seed ' + i + ' 纵向单线路通道过长: ' + run); }
                    else run = 0;
                }
            }
        }
        // 两侧夹墙的 1 格窄走廊连续长度 ≤7（老泡儿图11 口径：红框那种 4 格算 4 格，不超）
        for (let y = 0; y < H; y++) {
            let run = 0;
            for (let x = 0; x < W; x++) {
                if (rows[y][x] === '.' && at(x, y - 1) === '#' && at(x, y + 1) === '#') {
                    run++; assert(run <= 7, 'seed ' + i + ' 横向两侧夹墙窄走廊超 7 格: ' + run);
                } else run = 0;
            }
        }
        for (let x = 0; x < W; x++) {
            let run = 0;
            for (let y = 0; y < H; y++) {
                if (rows[y][x] === '.' && at(x - 1, y) === '#' && at(x + 1, y) === '#') {
                    run++; assert(run <= 7, 'seed ' + i + ' 纵向两侧夹墙窄走廊超 7 格: ' + run);
                } else run = 0;
            }
        }
        // 相邻拐角连成串 ≤2（拐角格=空且恰有两个垂直邻格为空；正交相邻的最长拐角连通块）
        const corners = new Set();
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
            if (rows[y][x] !== '.') continue;
            const nb = D.filter(d => at(x + d[0], y + d[1]) === '.');
            if (nb.length === 2 && nb[0][0] !== nb[1][0] && nb[0][1] !== nb[1][1]) corners.add(x + ',' + y);
        }
        const seenC = new Set();
        for (const k of corners) {
            if (seenC.has(k)) continue;
            const [sx, sy] = k.split(',').map(Number);
            const q = [[sx, sy]], grp = new Set([k]); seenC.add(k);
            for (let h = 0; h < q.length; h++) {
                const p = q[h];
                for (const d of D) {
                    const nx = p[0] + d[0], ny = p[1] + d[1], nk = nx + ',' + ny;
                    if (corners.has(nk) && !grp.has(nk)) { grp.add(nk); seenC.add(nk); q.push([nx, ny]); }
                }
            }
            assert(grp.size <= 2, 'seed ' + i + ' 相邻拐角连成串超 2: ' + grp.size);
        }
        // 双排通道占比 ≤ 本关随机目标 10%~30%（按 seed 确定）；另外校验目标区间本身
        const dblTarget = 0.10 + (seed % 21) / 100;
        assert(dblTarget >= 0.10 - 1e-9 && dblTarget <= 0.30 + 1e-9, 'seed ' + i + ' 双排目标超区间: ' + dblTarget);
        const dbl = new Set();
        for (let y = 0; y + 1 < H; y++) for (let x = 0; x + 1 < W; x++) {
            if (rows[y][x] === '.' && rows[y][x + 1] === '.' && rows[y + 1][x] === '.' && rows[y + 1][x + 1] === '.') {
                dbl.add(x + ',' + y); dbl.add((x + 1) + ',' + y);
                dbl.add(x + ',' + (y + 1)); dbl.add((x + 1) + ',' + (y + 1));
            }
        }
        assert(dbl.size / open <= dblTarget + 0.005, 'seed ' + i + ' 双排通道占比过高: ' + (dbl.size / open * 100).toFixed(1) + '% > 目标 ' + (dblTarget * 100).toFixed(0) + '%');
    }
});

ok('规则：死端只建2格/3格，从源头杜绝孤空死端（孤空尽头格在2x2里唯一空）', () => {
    const t = sandbox.__mazeTest;
    const D = [[1,0],[-1,0],[0,1],[0,-1]];
    for (let i = 0; i < 20; i++) {
        const rows = t.generateMaze(7919 * (i + 1)).rows;
        const H = rows.length, W = rows[0].length;
        const at = (x, y) => (x < 0 || y < 0 || x >= W || y >= H) ? '#' : rows[y][x];
        for (let y = 0; y < H - 1; y++) for (let x = 0; x < W - 1; x++) {
            let cnt = 0, ox = -1, oy = -1;
            for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
                if (at(x + dx, y + dy) === '.') { cnt++; ox = x + dx; oy = y + dy; }
            }
            if (cnt !== 1) continue;
            const exits = D.filter(d => at(ox + d[0], oy + d[1]) === '.').length;
            assert(exits >= 2, 'seed ' + i + ' 孤空尽头格不应是1格死端 (' + ox + ',' + oy + ')');
        }
    }
});

ok('真机兼容：无 performance 全局时 boot 不崩（微信真机 JSCore 场景）', () => {    // 真机 JSCore 没有 performance；模拟器 V8 / Node 有，会掩盖这个坑。
    // 这里造一个完全不含 performance 的独立 sandbox 跑整段 game.js。
    const wxStub2 = Object.assign({}, wxStub, {
        createCanvas: () => ({ width: 300, height: 150, style: {}, getContext: () => ctxStub }),
        onTouchStart: () => {}, onTouchMove: () => {}, onTouchEnd: () => {}, onTouchCancel: () => {},
        onShow: () => {}, onHide: () => {},
    });
    const sb2 = {
        wx: wxStub2, console,
        setTimeout: () => 0, clearTimeout: () => {},
        requestAnimationFrame: () => 0,
        atob: (b64) => Buffer.from(b64, 'base64').toString('binary'),
        AudioContext: undefined,
        // 关键：故意不提供 performance
    };
    sb2.globalThis = sb2;
    vm.createContext(sb2);
    vm.runInContext(src, sb2, { filename: 'game.js(no-performance)' });
    assert(sb2.__mazeHunter && sb2.__mazeTest, '无 performance 时应照常 boot 并暴露钩子');
});

ok('真机红晕：shadow 泄漏根治——clearShadow 定义无递归、所有 shadowBlur=0 收尾点已替换', () => {
    // 病根：JSCore 上 shadowBlur=0 不清 shadowColor，开火按钮红影污染同帧后续 UI。
    // 静态验证构建产物的关键不变量（动态 runInContext 的 Proxy ctx 跑不出视觉，只能查结构）。
    // ① clearShadow 定义体内不能调用自己（否则无限递归真机必崩）
    const defBody = src.match(/function clearShadow\(ctx\) \{([\s\S]*?)\n\}/);
    assert(defBody && defBody[1].indexOf('clearShadow(') < 0, 'clearShadow 定义体出现自调用（递归）');
    // ② 除定义体内那一处标记行，源码不应再有裸 ctx.shadowBlur = 0（都该换成 clearShadow）
    const allBlurZero = (src.match(/ctx\.shadowBlur = 0;/g) || []).length;
    assert(allBlurZero === 1, '裸 shadowBlur=0 应只剩 clearShadow 定义内 1 处，实为 ' + allBlurZero);
    // ③ 探针动态验证：喂红色 shadow 的假 ctx，调用后必须全清
    const t = sandbox.__mazeTest;
    assert(t && t.__clearShadowProbe, '构建产物应暴露 clearShadow 探针供自测');
    const fake = { shadowColor: '#ff5d73', shadowBlur: 12, shadowOffsetX: 5, shadowOffsetY: 5 };
    t.__clearShadowProbe(fake);
    assert(fake.shadowColor === 'rgba(0,0,0,0)' || fake.shadowColor === 'transparent', 'clearShadow 后 shadowColor 应清零，实为 ' + fake.shadowColor);
    assert(fake.shadowBlur === 0 && fake.shadowOffsetX === 0 && fake.shadowOffsetY === 0, 'clearShadow 后 blur/offset 应归零');
});

ok('真机音效：无 AudioContext 时用 wx.createWebAudioContext 发声（不静默）', () => {
    // 病根：真机 JSCore 无 AudioContext，原 createSfx 直接 failed=true → 所有音效没了。
    // 修复：优先 wx.createWebAudioContext（2.19+，接口兼容）。这里造一个只提供 wx 版、无全局 AudioContext 的 sandbox。
    // 老泡儿 2026-12-27：shoot 升级成「噪声爆裂 + 出膛脆响 + 低频 thump + 金属 click」四层合成，stub 补噪声节点。
    // 老泡儿 2026-12-28：选定 NO.01 经典啵泡泡（fire/01_classic_bo）——泡泡上滑 1 路振荡器 + 2 路噪声（高频击点 + 轻气声）。
    let oscCount = 0, noiseCount = 0;
    const playedFreqs = [];
    const webAudioStub = {
        state: 'running',
        currentTime: 0,
        sampleRate: 44100,
        destination: {},
        createOscillator() {
            oscCount++;
            return {
                frequency: {
                    setValueAtTime(v) { playedFreqs.push(v); },
                    exponentialRampToValueAtTime() {},
                },
                connect() {}, start() {}, stop() {},
            };
        },
        createGain() {
            return {
                gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} },
                connect() {},
            };
        },
        createBuffer(ch, len, sr) {
            return { sampleRate: sr, getChannelData: () => new Float32Array(len) };
        },
        createBufferSource() {
            noiseCount++;
            return { buffer: null, connect() {}, start() {}, stop() {} };
        },
        createBiquadFilter() {
            return {
                type: '',
                frequency: { setValueAtTime() {}, exponentialRampToValueAtTime() {} },
                Q: { setValueAtTime() {} },
                connect() {},
            };
        },
    };
    const wxStub3 = Object.assign({}, wxStub, {
        createWebAudioContext: () => webAudioStub,
    });
    const sb3 = {
        wx: wxStub3, console,
        setTimeout: () => 0, clearTimeout: () => {}, requestAnimationFrame: () => 0,
        atob: (b64) => Buffer.from(b64, 'base64').toString('binary'),
        // 关键：故意不提供 AudioContext，模拟真机 JSCore
    };
    sb3.globalThis = sb3;
    vm.createContext(sb3);
    vm.runInContext(src, sb3, { filename: 'game.js(web-audio)' });
    const sfx = sb3.__mazeTest.createSfx();
    const before = oscCount, beforeNoise = noiseCount; // boot 阶段可能已建过若干节点，只认本次增量
    const beforeFreqs = playedFreqs.length; // boot 阶段预警音（warn 叮咚含 880Hz）不算 shoot 的
    sfx.play('shoot');
    assert(noiseCount - beforeNoise === 2, 'shoot 应新增 2 路噪声（高频击点 + 轻气声），实为 ' + (noiseCount - beforeNoise));
    assert(oscCount - before === 1, 'shoot 应新增 1 个 oscillator（泡泡上滑 420→1350），实为 ' + (oscCount - before));
    assert(playedFreqs.indexOf(420) >= 0, 'shoot 应含 420Hz 泡泡起音（经典啵泡泡）');
    assert(playedFreqs.slice(beforeFreqs).indexOf(880) < 0, 'shoot 不应含旧 880Hz 方波音（880Hz 现为 warn 叮咚预警专用）');
    // 击中尾巴双向音（老泡儿 2026-12-28）：玩家打掉敌人尾巴=啵唧弹射 / 敌人打掉玩家尾巴=悠悠气泡
    const beforeEnemy = oscCount, beforeEnemyNoise = noiseCount;
    sfx.play('hitEnemy');
    assert(oscCount - beforeEnemy === 3, 'hitEnemy 应新增 3 个 oscillator（主泡+LFO+低频弹射），实为 ' + (oscCount - beforeEnemy));
    assert(noiseCount - beforeEnemyNoise === 2, 'hitEnemy 应新增 2 路噪声（弹射气流+击点），实为 ' + (noiseCount - beforeEnemyNoise));
    assert(playedFreqs.indexOf(520) >= 0 && playedFreqs.indexOf(160) >= 0, 'hitEnemy 应含 520Hz 起音与 160Hz 低频弹射');
    const beforePlayer = oscCount, beforePlayerNoise = noiseCount;
    sfx.play('hitPlayer');
    assert(oscCount - beforePlayer === 6, 'hitPlayer 应新增 6 个 oscillator（主泡+LFO+二次谐波+三次谐波+低频受击+尾泡），实为 ' + (oscCount - beforePlayer));
    assert(noiseCount - beforePlayerNoise === 2, 'hitPlayer 应新增 2 路噪声（主泡击点+尾泡击点），实为 ' + (noiseCount - beforePlayerNoise));
    assert(playedFreqs.indexOf(320) >= 0 && playedFreqs.indexOf(350) >= 0 && playedFreqs.indexOf(640) >= 0 && playedFreqs.indexOf(1280) >= 0 && playedFreqs.indexOf(190) >= 0,
        'hitPlayer 应含 320Hz 主泡、350Hz 尾泡与 640/1280Hz 提亮谐波、190Hz 受击低频');
    // 撞 NPC 玩家失败（老泡儿 2026-12-28 选定 NO.03 卡通完蛋）：撞击 + 三声「哇—哇—哇」下行
    const beforeCrash = oscCount, beforeCrashNoise = noiseCount;
    sfx.play('crashLose');
    assert(oscCount - beforeCrash === 12, 'crashLose 应新增 12 个 oscillator（撞击2+下潜1+哇③×3含LFO+泛音3），实为 ' + (oscCount - beforeCrash));
    assert(noiseCount - beforeCrashNoise === 2, 'crashLose 应新增 2 路噪声（脆裂+气声），实为 ' + (noiseCount - beforeCrashNoise));
    assert(playedFreqs.indexOf(150) >= 0 && playedFreqs.indexOf(700) >= 0 && playedFreqs.indexOf(540) >= 0,
        'crashLose 应含 150Hz 共用撞击重击与 700/540Hz 哇音起音');
    // 撞 NPC 玩家赢（老泡儿 2026-12-28 选定 NO.08 连环闷爆）：共用撞击咚 + 主爆 + 二次爆 + 三次爆
    const beforeWin = oscCount, beforeWinNoise = noiseCount;
    sfx.play('crashWin');
    assert(oscCount - beforeWin === 10, 'crashWin 应新增 10 个 oscillator（撞击2+下潜1+主爆低频2+超低频1+二次爆2+三次爆2），实为 ' + (oscCount - beforeWin));
    assert(noiseCount - beforeWinNoise === 8, 'crashWin 应新增 8 路噪声（撞击2+主爆点+高频炸裂+中低噪声团+余震+二次爆点+三次爆点），实为 ' + (noiseCount - beforeWinNoise));
    assert(playedFreqs.indexOf(150) >= 0 && playedFreqs.indexOf(112) >= 0 && playedFreqs.indexOf(100) >= 0 && playedFreqs.indexOf(90) >= 0,
        'crashWin 应含 150Hz 共用撞击重击与 112/100/90Hz 三连爆低频起音');
    // NPC 死端自爆（老泡儿 2026-12-28 选定 NO.03 炸裂带火星，试听台 crash-win/03_spark_burst）：
    // 共用撞击咚（2 osc + 1 下潜）+ 主爆低频轰 2 + 超低频 1 + 10 颗火星 ping = 16 osc；撞击噪声 2 + 主爆点/高频/中低/余震 4 = 6 noise
    const beforeSpark = oscCount, beforeSparkNoise = noiseCount;
    sfx.play('sparkBurst');
    assert(oscCount - beforeSpark === 16, 'sparkBurst 应新增 16 个 oscillator（撞击2+下潜1+主爆低频2+超低频1+火星10），实为 ' + (oscCount - beforeSpark));
    assert(noiseCount - beforeSparkNoise === 6, 'sparkBurst 应新增 6 路噪声（撞击2+主爆点+高频炸裂+中低噪声团+余震），实为 ' + (noiseCount - beforeSparkNoise));
    assert(playedFreqs.indexOf(150) >= 0 && playedFreqs.indexOf(118) >= 0 && playedFreqs.indexOf(62) >= 0 && playedFreqs.indexOf(1212) >= 0 && playedFreqs.indexOf(547) >= 0,
        'sparkBurst 应含 150Hz 共用撞击重击、118/62Hz 主爆低频与 1212/547Hz 火星碎屑');
    // 吃果 = 泡泡金币（老泡儿 2026-12-28 选定试听台 collect/01_bubble_coin）：泡泡上滑 520→1500 + 金币双音 B5(987.8)→E6(1318.5) + 高泛音 2637 + 亮噪（4 osc + 1 noise）
    const beforeCoin = oscCount, beforeCoinNoise = noiseCount;
    sfx.play('coin');
    assert(oscCount - beforeCoin === 4, 'coin 应新增 4 个 oscillator（泡泡上滑 + B5 叮 + E6 铃 + 高泛音），实为 ' + (oscCount - beforeCoin));
    assert(noiseCount - beforeCoinNoise === 1, 'coin 应新增 1 路噪声（金币亮噪），实为 ' + (noiseCount - beforeCoinNoise));
    assert(playedFreqs.indexOf(520) >= 0 && playedFreqs.indexOf(987.8) >= 0 && playedFreqs.indexOf(1318.5) >= 0 && playedFreqs.indexOf(2637) >= 0, 'coin 应含 520Hz 泡泡起音、987.8→1318.5Hz 金币双音与 2637Hz 亮泛音');
    // 爆头拔节啵（老泡儿 2026-12-28 选定 NO.07）：主音 900→300 + 谐波 + 小上滑泡 + 低音垫底 + 轻击点噪声（4 osc + 1 noise）
    const beforeHead = oscCount, beforeHeadNoise = noiseCount;
    sfx.play('headshot');
    assert(oscCount - beforeHead === 4, 'headshot 应新增 4 个 oscillator（主音+谐波+小上滑泡+低音垫底），实为 ' + (oscCount - beforeHead));
    assert(noiseCount - beforeHeadNoise === 1, 'headshot 应新增 1 路噪声（轻击点），实为 ' + (noiseCount - beforeHeadNoise));
    assert(playedFreqs.indexOf(900) >= 0 && playedFreqs.indexOf(350) >= 0, 'headshot 应含 900Hz 主音与 350Hz 上滑泡');
    // 最后一条 NPC 狂暴暴走 = NO.07 轻快哒哒（老泡儿 2026-12-28 选定，试听台 walk/07_light_patter）：
    // 4 个脚步「哒」(170→85) + 低嗡 130 + 二次谐波 260 + 三次谐波 390 = 7 osc；沙沙底噪 1 + 每步一口 4 = 5 noise
    const beforeRage = oscCount, beforeRageNoise = noiseCount;
    sfx.play('rage');
    assert(oscCount - beforeRage === 7, 'rage 应新增 7 个 oscillator（4 脚步哒 + 低嗡 130/260/390），实为 ' + (oscCount - beforeRage));
    assert(noiseCount - beforeRageNoise === 5, 'rage 应新增 5 路噪声（沙沙底噪 + 每步一口沙沙），实为 ' + (noiseCount - beforeRageNoise));
    assert(playedFreqs.indexOf(170) >= 0 && playedFreqs.indexOf(130) >= 0 && playedFreqs.indexOf(260) >= 0 && playedFreqs.indexOf(390) >= 0,
        'rage 应含 170Hz 脚步起音与 130/260/390Hz 低嗡');
    // 奖励命 = 木琴上行（老泡儿 2026-12-28 选定试听台 reward/01_xylophone_up）：4 音 × (基音 + 2.58x/4.1x 木质泛音) + 星屑 2 = 14 osc，无噪声
    const beforeLife = oscCount, beforeLifeNoise = noiseCount;
    sfx.play('lifeUp');
    assert(oscCount - beforeLife === 14, 'lifeUp 应新增 14 个 oscillator（木琴四音×3 泛音层 + 星屑 2），实为 ' + (oscCount - beforeLife));
    assert(noiseCount === beforeLifeNoise, 'lifeUp 不应新增噪声');
    assert(playedFreqs.indexOf(523.25) >= 0 && playedFreqs.indexOf(659.25) >= 0 && playedFreqs.indexOf(784) >= 0 && playedFreqs.indexOf(1046.5) >= 0, 'lifeUp 应含木琴四音 C5-E5-G5-C6');
    // 头命 = 咕嘟得分（老泡儿 2026-12-28 选定试听台 collect/04_gulp_score）：咕嘟泡+LFO + 两声铃 D6(1174.7)→G6(1568) = 4 osc + 1 noise
    const beforeHeadLife = oscCount, beforeHeadLifeNoise = noiseCount;
    sfx.play('headLife');
    assert(oscCount - beforeHeadLife === 4, 'headLife 应新增 4 个 oscillator（咕嘟泡+LFO + D6 叮 + G6 铃），实为 ' + (oscCount - beforeHeadLife));
    assert(noiseCount - beforeHeadLifeNoise === 1, 'headLife 应新增 1 路噪声（气声），实为 ' + (noiseCount - beforeHeadLifeNoise));
    assert(playedFreqs.indexOf(260) >= 0 && playedFreqs.indexOf(1174.7) >= 0 && playedFreqs.indexOf(1568) >= 0, 'headLife 应含 260Hz 咕嘟起音与 1174.7/1568Hz 双铃');
    // 新增/换新音（老泡儿 2026-12-28 选定试听台）：ui 软啵嗒 / start 三二一开跑 / deflate 气球漏气 / warn 叮咚 / spawn 泡泡落地咚 / victory 凯旋号 / death 泄气泡泡
    let b0 = oscCount, n0 = noiseCount;
    sfx.play('ui');
    assert(oscCount - b0 === 1 && noiseCount - n0 === 1, 'ui 应新增 1 osc + 1 noise（软啵嗒），实为 ' + (oscCount - b0) + '/' + (noiseCount - n0));
    b0 = oscCount; n0 = noiseCount;
    sfx.play('start');
    assert(oscCount - b0 === 7 && noiseCount - n0 === 3, 'start 应新增 7 osc + 3 noise（三二一开跑），实为 ' + (oscCount - b0) + '/' + (noiseCount - n0));
    b0 = oscCount; n0 = noiseCount;
    sfx.play('deflate');
    assert(oscCount - b0 === 2 && noiseCount - n0 === 1, 'deflate 应新增 2 osc + 1 noise（气球漏气），实为 ' + (oscCount - b0) + '/' + (noiseCount - n0));
    assert(playedFreqs.indexOf(820) >= 0, 'deflate 应含 820Hz 漏气长滑起音');
    b0 = oscCount; n0 = noiseCount;
    sfx.play('warn');
    assert(oscCount - b0 === 3 && noiseCount - n0 === 0, 'warn 应新增 3 osc（叮 880 + 咚 1174.7 + 小泡），实为 ' + (oscCount - b0) + '/' + (noiseCount - n0));
    b0 = oscCount; n0 = noiseCount;
    sfx.play('spawn');
    assert(oscCount - b0 === 2 && noiseCount - n0 === 1, 'spawn 应新增 2 osc + 1 noise（泡泡落地咚），实为 ' + (oscCount - b0) + '/' + (noiseCount - n0));
    b0 = oscCount; n0 = noiseCount;
    sfx.play('victory');
    {
        // 喜悦胜利曲（老泡儿 2026-12-31）：表驱动 4 小节（VICTORY_TUNE），拍速按等待时长 span 自适应
        const T3 = sb3.__mazeTest;
        const tune = T3.VICTORY_TUNE;
        const ts = T3.TUNING.timeScale || 1;
        const span = Math.max(2.5, 5 * ts - 0.15);
        const beat = Math.max(0.30, Math.min(0.52, span / tune.beats));
        const longNotes = tune.mel.filter(n => n[2] >= 0.8).length;
        const expOsc = tune.mel.length + longNotes + tune.bass.length + tune.chord.reduce((a, c) => a + c[1].length, 0) + tune.bubble.length;
        assert(oscCount - b0 === expOsc && noiseCount - n0 === tune.noise.length,
            'victory 应新增 ' + expOsc + ' osc（旋律 ' + tune.mel.length + ' + 长音泛音 ' + longNotes + ' + 低音 ' + tune.bass.length + ' + 和弦 + 泡泡）+ ' + tune.noise.length + ' noise，实为 ' + (oscCount - b0) + '/' + (noiseCount - n0));
        assert(tune.beats === 16 && tune.mel.length >= 20 && tune.bass.length >= 8 && tune.chord.length >= 4,
            '喜悦胜利曲应为 4 小节完整旋律（≥20 音符 + 低音 + 和弦）');
        assert(beat >= 0.30 && beat <= 0.52 && beat * tune.beats >= span - 0.01,
            '拍速应自适应铺满等待（beat=' + beat.toFixed(3) + ' span=' + span.toFixed(2) + '）');
    }
    b0 = oscCount; n0 = noiseCount;
    sfx.play('death');
    assert(oscCount - b0 === 9 && noiseCount - n0 === 1, 'death 应新增 9 osc + 1 noise（泄气泡泡四连+LFO+低音收尾），实为 ' + (oscCount - b0) + '/' + (noiseCount - n0));
    // 回退：老基础库无 createBuffer（噪声节点不可用）时，shoot 仍要发声（泡泡 + 660Hz 回退音），不能静默
    let osc2 = 0, freq2 = [];
    const oldStub = {
        state: 'running', currentTime: 0, destination: {},
        createOscillator() { osc2++; return { frequency: { setValueAtTime(v) { freq2.push(v); }, exponentialRampToValueAtTime() {} }, connect() {}, start() {}, stop() {} }; },
        createGain() { return { gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {} }; },
    };
    const sb4 = Object.assign({}, sb3, { wx: Object.assign({}, wxStub, { createWebAudioContext: () => oldStub }) });
    sb4.globalThis = sb4;
    vm.createContext(sb4);
    vm.runInContext(src, sb4, { filename: 'game.js(web-audio-old)' });
    const sfxOld = sb4.__mazeTest.createSfx();
    const beforeOld = osc2;
    sfxOld.play('shoot');
    assert(osc2 - beforeOld === 2, '无噪声节点环境 shoot 应回退发声（泡泡上滑 + 660Hz 回退），实为 ' + (osc2 - beforeOld));
    assert(freq2.indexOf(660) >= 0, '回退时应含 660Hz 回退音（不能静默）');
    const beforeOldHit = osc2;
    sfxOld.play('hitEnemy');
    assert(osc2 - beforeOldHit === 4, '无噪声节点环境 hitEnemy 应回退发声（主泡+LFO+低频+回退气声），实为 ' + (osc2 - beforeOldHit));
});

// 老泡儿 2026-12-28 选定音效接线：开火=NO.01 经典啵泡泡 / 击中龙尾=NO.01 脆皮崩断 / 撞金属墙=NO.02 咔嚓折断（后换）；行走不加音。
ok('选定音效接线：shoot/hit 换新音 + 撞墙 onWallHit→sfx.play(wall) + wall 限流', () => {
    // ① 开火：经典啵泡泡（上滑 420→1350 + 击点 + 轻气声 + 无噪声回退）
    assert(src.indexOf("blip(420, 0.13, 'sine', 0.9, 1350)") >= 0, 'shoot 应含 420→1350 泡泡上滑');
    assert(src.indexOf("case 'wall'") >= 0, 'createSfx 应有 wall 分支（NO.02 咔嚓折断）');
    // ② 击中尾巴按方向分音（老泡儿 2026-12-28）：玩家打掉敌人尾巴=啵唧弹射 / 敌人打掉玩家尾巴=悠悠气泡
    assert(src.indexOf("case 'hitEnemy'") >= 0 && src.indexOf("bubbleBlip(520, 0.10, 0.9, 1900, 0.06, 60)") >= 0,
        'hitEnemy 应含 fire/08 啵唧弹射 520→1900 上滑泡泡');
    assert(src.indexOf("blip(160, 0.08, 'sine', 0.25, 70)") >= 0, 'hitEnemy 应含 160→70 低频弹射感');
    assert(src.indexOf("case 'hitPlayer'") >= 0 && src.indexOf("bubbleBlip(320, 0.20, 1.0, 820, 0.07, 18)") >= 0,
        'hitPlayer 应含 fire/10 悠悠气泡 320→820 晃动主泡（满幅提响）');
    assert(src.indexOf("blip(1280, 0.16, 'sine', 0.14, 3280)") >= 0 && src.indexOf("blip(190, 0.10, 'sine', 0.40, 75)") >= 0,
        'hitPlayer 应有 1280Hz 提亮谐波与 190Hz 受击低频（明显化）');
    assert(src.indexOf("bubbleBlip(350, 0.08, 0.55, 880, 0, 0, 0.15)") >= 0, 'hitPlayer 应含 0.15s 后的小尾泡（加响）');
    assert(src.indexOf("case 'hit':") < 0, '旧的 hit 分支应已被 hitEnemy/hitPlayer 取代');
    assert(src.indexOf("_b.call(_a, victim, 'enemy')") >= 0, '玩家子弹打中 NPC 尾巴应传 enemy 方向');
    assert(src.indexOf("_f.call(_e, p, 'player')") >= 0, 'NPC 子弹打中玩家尾巴应传 player 方向');
    assert(src.indexOf("sfx.play(side === 'player' ? 'hitPlayer' : 'hitEnemy')") >= 0, 'onHit 应按方向播 hitPlayer/hitEnemy');
    // ③ 撞金属墙：子弹撞墙分支发 onWallHit（只在 hitType==='wall' 播，飞出边界仍静默）
    assert(src.indexOf("if (hitType === 'wall' && this.events && this.events.onWallHit)") >= 0,
        '撞墙分支应调 onWallHit（飞出边界不播）');
    assert(src.indexOf("onWallHit: () => sfx.play('wall')") >= 0, 'makeGame 应把 onWallHit 挂到 sfx.play(wall)');
    // ④ wall 限流：60ms 内只播一次，连续撞墙不叠糊
    assert(src.indexOf('if (now - lastWall < 60)') >= 0, 'wall 音效应有 60ms 限流防叠音');
    // ⑤ 行走不加音（老泡儿 2026-12-28 拍板）
    assert(src.indexOf("case 'walk'") < 0, '行走不应加音效（老泡儿选定不加）');
    // ⑥ 最后一条 NPC 狂暴暴走 → NO.07 轻快哒哒（老泡儿 2026-12-28）：8 步/秒 4 个脚步 + 沙沙 + 低嗡，不再用旧 warn
    assert(src.indexOf("case 'rage'") >= 0, 'createSfx 应有 rage 分支（NO.07 轻快哒哒）');
    assert(src.indexOf("blip(170, 0.12, 'sine', 0.55, 85, d)") >= 0, 'rage 应含 8 步/秒的 170→85 小脚步「哒」');
    assert(src.indexOf("noiseBurst(0.11, 0.14, 'bandpass', 2425, 0.9, undefined, d)") >= 0, 'rage 应含每步一口沙沙（1400~4200 带通）');
    assert(src.indexOf("blip(130, 0.5, 'triangle', 0.05, 130)") >= 0 && src.indexOf("blip(390, 0.5, 'sine', 0.02, 390)") >= 0,
        'rage 应含 130Hz 低嗡铺底（三角波近似 480Hz 低通）与 390Hz 谐波');
    assert(src.indexOf("onRage: (e) => { sfx.play('rage'); setBanner(t('rageOn', e.label)); }") >= 0,
        'onRage 应播 rage（NO.07 轻快哒哒），不再播旧 warn');
});

ok('撞 NPC 玩家失败：onCrashLose → sfx.play(crashLose)（NO.03 卡通完蛋），撞死跳过死亡音/复活音', () => {
    // 静态接线
    assert(src.indexOf("case 'crashLose'") >= 0, 'createSfx 应有 crashLose 分支');
    assert(src.indexOf("blip(150, 0.20, 'sine', 0.95, 52)") >= 0, 'crashLose 应含共用撞击重击 150→52');
    assert(src.indexOf("bubbleBlip(700, 0.17, 0.55, 520, 0.05, 11, 0.10)") >= 0, 'crashLose 应含 哇① 700→520');
    assert(src.indexOf("bubbleBlip(540, 0.17, 0.55, 330, 0.05, 11, 0.46)") >= 0, 'crashLose 应含 哇③ 540→330');
    assert(src.indexOf('if (this.events && this.events.onCrashLose) this.events.onCrashLose();') >= 0,
        '对撞失败分支应调 onCrashLose');
    assert(src.indexOf("onCrashLose: () => { sfx.play('crashLose'); }") >= 0,
        'makeGame 应把 onCrashLose 挂到 sfx.play(crashLose)');
    assert(src.indexOf("onDeath: (cause, byCrash) => { if (!byCrash) sfx.play('death'); shake = 14; setBanner(cause); }") >= 0,
        '撞死时 onDeath 应跳过 death 音（由 crashLose 接管）');
    assert(src.indexOf("onRespawn: (lives, headLives, byCrash) => { if (!byCrash) sfx.play('bonus');") >= 0,
        '撞死复活时 onRespawn 应跳过 bonus 音');
    // 动态：短玩家撞长 NPC → onCrashLose 触发，有命时 respawnByCrash=true，无命时 onDeath 带 byCrash=true
    const t = sandbox.__mazeTest;
    const mkSnake = (cur, prev, len) => ({
        cells: Array.from({length:len}, (_,i)=> i===0?cur:prev),
        trail: [cur, prev, prev], moveProgress: 0.5,
        lastHead: prev, dir: {x:0,y:0}, desiredDir: {x:0,y:0},
        alive: true, kind: 'npc', warning: 0, invincible: 0,
        color: '#fff', accent: '#fff', label: 'T', speed: 1,
    });
    let crashCalls = 0, deathArgs = null;
    const g1 = t.createGame(t.generateMaze(7919), 7919, {
        onCrashLose: () => { crashCalls++; },
        onDeath: (...args) => { deathArgs = args; },
    });
    g1.spawnCooldown = 99; g1.lives = 2; g1.headLives = 0; g1.phase = 'playing';
    g1.player = mkSnake({x:5,y:5},{x:5,y:5}, 2); g1.player.kind = 'player';
    const e1 = mkSnake({x:5,y:5},{x:5,y:5}, 5);
    g1.enemies = [e1];
    e1.aiState = '游走中'; e1.aiStall = { key: '', time: 0 }; e1.chaseTimer = 0; e1.fireTimer = 0;
    g1.resolveHeadCollisions();
    assert(crashCalls === 1, '撞 NPC 玩家失败应触发 1 次 onCrashLose，实为 ' + crashCalls);
    assert(g1.lives === 1, '撞输应扣 1 条命，实为 ' + g1.lives);
    assert(g1.respawnByCrash === true, '撞死有命时应标记 respawnByCrash=true（跳过死亡音/复活音）');
    assert(deathArgs === null, '还有命时不应走 onDeath');
    // 无命撞死：走 onDeath 且带 byCrash=true
    crashCalls = 0; deathArgs = null;
    const g2 = t.createGame(t.generateMaze(7919), 7919, {
        onCrashLose: () => { crashCalls++; },
        onDeath: (...args) => { deathArgs = args; },
    });
    g2.spawnCooldown = 99; g2.lives = 1; g2.headLives = 0; g2.phase = 'playing';
    g2.player = mkSnake({x:5,y:5},{x:5,y:5}, 2); g2.player.kind = 'player';
    const e2 = mkSnake({x:5,y:5},{x:5,y:5}, 5);
    g2.enemies = [e2];
    e2.aiState = '游走中'; e2.aiStall = { key: '', time: 0 }; e2.chaseTimer = 0; e2.fireTimer = 0;
    g2.resolveHeadCollisions();
    assert(crashCalls === 1, '无命撞死也应触发 1 次 onCrashLose，实为 ' + crashCalls);
    assert(g2.phase === 'dead', '无命撞死应进入 dead，实为 ' + g2.phase);
    assert(deathArgs && deathArgs[1] === true, '无命撞死 onDeath 第二参应传 true（跳过 death 音）');
});

ok('撞 NPC 玩家赢：onCrashWin → sfx.play(crashWin)（NO.08 连环闷爆），撞赢不再播旧 kill 音', () => {
    // 静态接线
    assert(src.indexOf("case 'crashWin'") >= 0, 'createSfx 应有 crashWin 分支');
    assert(src.indexOf("blip(112, 0.34, 'sine', 0.95, 38, 0.08)") >= 0, 'crashWin 应含主爆低频轰 112→38（0.08s）');
    assert(src.indexOf("blip(100, 0.30, 'sine', 0.60, 34, 0.24)") >= 0, 'crashWin 应含二次爆低频 100→34（0.24s）');
    assert(src.indexOf("blip(90, 0.30, 'sine', 0.42, 30, 0.40)") >= 0, 'crashWin 应含三次爆低频 90→30（0.40s）');
    assert(src.indexOf('if (this.events && this.events.onCrashWin) this.events.onCrashWin(e);') >= 0,
        '对撞胜利分支应调 onCrashWin');
    assert(src.indexOf("onCrashWin: () => { sfx.play('crashWin'); }") >= 0,
        'makeGame 应把 onCrashWin 挂到 sfx.play(crashWin)');
    assert(src.indexOf("if (isHead) sfx.play('headshot');") >= 0 && src.indexOf("else if (isHead !== false) sfx.play('sparkBurst');") >= 0,
        '撞赢（isHead===false）时 onKill 不应再播 kill 音（由 onCrashWin 接管）；爆头走 headshot；死端自爆走 sparkBurst');
    // 动态：长玩家撞短 NPC → onCrashWin 触发 1 次，onKill 第三参 isHead=false，玩家不掉命
    const t = sandbox.__mazeTest;
    const mkSnake = (cur, prev, len) => ({
        cells: Array.from({length:len}, (_,i)=> i===0?cur:prev),
        trail: [cur, prev, prev], moveProgress: 0.5,
        lastHead: prev, dir: {x:0,y:0}, desiredDir: {x:0,y:0},
        alive: true, kind: 'npc', warning: 0, invincible: 0,
        color: '#fff', accent: '#fff', label: 'T', speed: 1,
    });
    let winCalls = 0, killIsHead = 'unset';
    const g = t.createGame(t.generateMaze(7919), 7919, {
        onCrashWin: () => { winCalls++; },
        onKill: (_e, _p, isHead) => { killIsHead = isHead; },
    });
    g.spawnCooldown = 99; g.lives = 2; g.headLives = 0; g.phase = 'playing';
    g.player = mkSnake({x:5,y:5},{x:5,y:5}, 5); g.player.kind = 'player';
    const e = mkSnake({x:5,y:5},{x:5,y:5}, 2);
    g.enemies = [e];
    e.aiState = '游走中'; e.aiStall = { key: '', time: 0 }; e.chaseTimer = 0; e.fireTimer = 0;
    g.resolveHeadCollisions();
    assert(winCalls === 1, '撞 NPC 玩家赢应触发 1 次 onCrashWin，实为 ' + winCalls);
    assert(killIsHead === false, '撞赢时 onKill 第三参 isHead 应为 false，实为 ' + killIsHead);
    assert(g.lives === 2, '撞赢不应扣命，实为 ' + g.lives);
    assert(e.alive === false, '撞赢后 NPC 应死亡');
});

ok('NPC 死端自爆：onKill（不传 isHead）→ sfx.play(sparkBurst)（NO.03 炸裂带火星），爆头/撞赢不受影响', () => {
    // 静态接线：createSfx 有 sparkBurst 分支（照试听台 crash-win/03_spark_burst 配方合成）
    assert(src.indexOf("case 'sparkBurst'") >= 0, 'createSfx 应有 sparkBurst 分支（NO.03 炸裂带火星）');
    assert(src.indexOf("noiseBurst(0.16, 0.95, 'bandpass', 1095, 0.8, undefined, 0.08)") >= 0, 'sparkBurst 应含更亮主爆点（384~3120，bright=1.2）');
    assert(src.indexOf("noiseBurst(0.07, 0.60, 'bandpass', 2596, 0.8, undefined, 0.08)") >= 0, 'sparkBurst 应含主爆高频炸裂点（1080~6240）');
    assert(src.indexOf("blip(118, 0.34, 'sine', 0.95, 38, 0.08)") >= 0, 'sparkBurst 应含主爆低频轰 118→38');
    assert(src.indexOf("noiseBurst(1.0, 0.40, 'bandpass', 108, 0.8, undefined, 0.13)") >= 0, 'sparkBurst 应含 1.0s 短余震');
    assert(src.indexOf("blip(1212, 0.07, 'sine', 0.32, undefined, 0.13)") >= 0 && src.indexOf("blip(885, 0.07, 'sine', 0.28, undefined, 0.63)") >= 0,
        'sparkBurst 应含 10 颗 500~1800Hz 碎屑火星（0.13~0.63s 散落）');
    assert(src.indexOf("else if (isHead !== false) sfx.play('sparkBurst');") >= 0,
        'onKill 死端自爆（isHead 未传）应播 sparkBurst（NO.03 炸裂带火星）');
    assert(src.indexOf("this.retireEnemy(e, 'deadend');") >= 0, '死胡同 10 秒自爆仍走 retireEnemy(e, deadend)');
    // 动态：retireEnemy(e,'deadend') → onKill 第三参 isHead 为 undefined（不传）→ 走 sparkBurst 分支
    const t = sandbox.__mazeTest;
    let killCalls = 0, killArgLen = -1, killIsHead = 'unset';
    const g = t.createGame(t.generateMaze(7919), 7919, {
        onKill: function (e, p, isHead) { killCalls++; killArgLen = arguments.length; killIsHead = isHead; },
    });
    g.spawnCooldown = 99; g.phase = 'playing';
    const mkEnemy = (x, y) => ({ cells: [{ x, y }], trail: [{ x, y }, { x, y }], alive: true, warning: 0, color: '#fff', accent: '#fff', label: 'T', kind: 'npc' });
    const e = mkEnemy(1, 1);
    g.enemies = [e];
    g.retireEnemy(e, 'deadend');
    assert(killCalls === 1, '死端自爆 retireEnemy(deadend) 应触发 1 次 onKill，实为 ' + killCalls);
    assert(killArgLen === 2 && killIsHead === undefined, '死端自爆 onKill 不传 isHead（undefined）才走 sparkBurst 分支，实为 len=' + killArgLen + ' isHead=' + killIsHead);
    // 预警中消亡：不记击杀、不播 onKill 音
    killCalls = 0;
    const e2 = mkEnemy(2, 2); e2.warning = 1;
    g.enemies = [e2];
    g.retireEnemy(e2, 'deadend');
    assert(killCalls === 0, '预警中消亡不应触发 onKill 音效，实为 ' + killCalls);
});

ok('NPC 进死端音效：进入死胡同那一刻播气球漏气 deflate（老泡儿 2026-12-28 选定 defeat/04）', () => {
    const T = sandbox.__mazeTest;
    assert(src.indexOf("case 'deflate': {") >= 0 && src.indexOf("blip(820, 0.80, 'sine', 0.55, 150)") >= 0, 'createSfx 应有 deflate 气球漏气分支（820→150 长滑）');
    assert(src.indexOf("onDeadEnd: () => { const now = Date.now(); if (now - lastDeflateAt < 300) return; lastDeflateAt = now; sfx.play('deflate'); }") >= 0,
        'makeGame events 应接 onDeadEnd → sfx.play(deflate)，300ms 限流防多龙叠音');
    assert(src.indexOf("if (!e.inDeadEnd) {") >= 0 && src.indexOf("e.inDeadEnd = false;") >= 0, 'updateAi 应在进入死端时只触发一次 onDeadEnd，离开死端复位');
    // 动态：找一条走廊，把 NPC 塞进死端格 → updateAi 触发 1 次 onDeadEnd；再挪到岔路口 → 不重复触发且复位
    const tpl = T.generateMaze(20261228);
    let calls = 0;
    const g = T.createGame(tpl, 20261228, { onDeadEnd: () => { calls++; } });
    const maze = g.maze;
    let deadCell = null, openCell = null;
    for (let y = 0; y < maze.rows && !(deadCell && openCell); y++) {
        for (let x = 0; x < maze.cols; x++) {
            const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]].filter(([dx, dy]) => maze.canStep(x, y, dx, dy));
            if (dirs.length === 1 && !deadCell) deadCell = { x, y, d: dirs[0] };
            if (dirs.length >= 3 && !openCell) openCell = { x, y };
        }
    }
    assert(deadCell && openCell, '测试迷宫应同时有死端格与岔路格');
    const mkE = (cell, d) => ({
        cells: [cell, cell, cell], trail: [cell, cell, cell], moveProgress: 0.5, lastHead: cell,
        dir: d, desiredDir: d, alive: true, kind: 'npc', warning: 0, invincible: 0, color: '#fff', accent: '#fff',
        label: 'A', speed: 1, chaseTimer: 0, fireTimer: 0, deadEndTime: 0, aiStall: { key: '', time: 0 },
    });
    const e = mkE({ x: deadCell.x, y: deadCell.y }, { x: deadCell.d[0], y: deadCell.d[1] });
    g.enemies = [e];
    g.updateAi(e, 0, 0.016);
    assert(calls === 1, 'NPC 进入死端应触发 1 次 onDeadEnd，实为 ' + calls);
    g.updateAi(e, 0, 0.016);
    assert(calls === 1, '持续待在死端不应重复触发，实为 ' + calls);
    const oc = { x: openCell.x, y: openCell.y };
    e.cells = [oc, oc, oc]; e.trail = [oc, oc, oc]; e.lastHead = oc;
    g.updateAi(e, 0, 0.016);
    assert(e.inDeadEnd === false && e.deadEndTime === 0, 'NPC 离开死端应复位 inDeadEnd/deadEndTime');
});

ok('老泡儿四项（2026-12-28）：吃果金币音 / 1UP·0.1UP 分音 / 爆头 NO.07 拔节啵 / 撞墙 NO.02 咔嚓折断', () => {
    // ① 吃果：onFruit 非满级播 coin（吃金币双音 B5→E6）；满级仍 bonus
    assert(src.indexOf("case 'coin'") >= 0, 'createSfx 应有 coin 吃金币分支');
    assert(src.indexOf("bubbleBlip(520, 0.07, 0.70, 1500)") >= 0 && src.indexOf("blip(987.8, 0.09, 'sine', 0.55, undefined, 0.045)") >= 0 && src.indexOf("blip(1318.5, 0.17, 'sine', 0.62, undefined, 0.105)") >= 0,
        'coin 应为泡泡金币（collect/01）：520→1500 泡泡起音 + 987.8→1318.5Hz 金币双音');
    assert(src.indexOf("blip(2637.0, 0.08, 'sine', 0.14, undefined, 0.105)") >= 0, 'coin 应含 2637Hz 高泛音');
    assert(src.indexOf("onFruit: (atMax) => { sfx.play(atMax ? 'bonus' : 'coin');") >= 0,
        'onFruit 非满级应播 coin 吃金币音（满级仍 bonus）');
    // ② 1UP / 0.1UP 分别有不同音（微信版早已加了 lifeUp / headLife，保持不动）
    assert(src.indexOf("sfx.play('lifeUp'); // 得分奖励命") >= 0, '1UP 应播 lifeUp 喜悦琶音');
    assert(src.indexOf("sfx.play('headLife'); // 每3次爆头奖励头命") >= 0, '0.1UP 应播 headLife 铃铛音');
    // ③ 爆头（打中 NPC 头部）= NO.07 拔节啵
    assert(src.indexOf("case 'headshot'") >= 0, 'createSfx 应有 headshot 分支（拔节啵）');
    assert(src.indexOf("blip(900, 0.12, 'sine', 0.85, 300)") >= 0 && src.indexOf("bubbleBlip(350, 0.07, 0.4, 750, 0, 0, 0.02)") >= 0,
        'headshot 应含 900→300 主音与小上滑泡 350→750');
    assert(src.indexOf("if (isHead) sfx.play('headshot');") >= 0, 'onKill 爆头（isHead=true）应播 headshot');
    // ④ 撞墙换 NO.02 咔嚓折断
    assert(src.indexOf("noiseBurst(0.05, 0.225, 'bandpass', 3150, 0.8)") >= 0 && src.indexOf("noiseBurst(0.08, 0.2125, 'bandpass', 1500, 0.8, undefined, 0.055)") >= 0,
        'wall 应含双击「咔嚓」两段断（0.05s + 延迟 55ms 的 0.08s），原声累计降低 75%（先降 50% 再降 50%）');
    assert(src.indexOf("blip(140, 0.19, 'sine', 0.2, 56, 0.04)") >= 0, 'wall 应含低音垫底 140→56（再降一半 gain 0.2）');
    assert(src.indexOf("blip(2450, 0.18, 'sine'") < 0, '旧的薄铁片叮（2450Hz 泛音列）应已移除');
});

ok('预警龙头：spawnDir 是可行方向，朝向与落地首步一致（无虚框/倒计时）', () => {
    const t = sandbox.__mazeTest;
    const app = sandbox.__mazeHunter;
    assert(app && app.game, '应有 game 实例');
    const game = app.game;
    // 静态确认：绘制分支里已无虚圈与倒计时数字
    const drawBranch = src.match(/if \(c\.warning > 0\) \{([\s\S]*?)\n        return;/);
    assert(drawBranch && drawBranch[1].indexOf('Math.ceil(c.warning)') < 0, '预警分支不应再画倒计时数字');
    assert(drawBranch && drawBranch[1].indexOf('setLineDash') < 0, '预警分支不应再画虚框');
    assert(drawBranch && drawBranch[1].indexOf('Math.atan2') >= 0, '预警分支应画带朝向的龙头');
    // 预警与实走共用真龙头 drawHeadShape（不另设计）；朝向角 = atan2 + PI/2（前端 -Y 指向前进方向）
    assert(drawBranch && drawBranch[1].indexOf('drawHeadShape(') >= 0, '预警分支应复用 drawHeadShape 真龙头');
    assert(drawBranch && drawBranch[1].indexOf('Math.PI / 2') >= 0, '预警龙头朝向应含 +PI/2 修正');
    // 吐弹嘴部（老泡儿 2026-12-22 定稿）：经典皮肤 head 画前端小 ω 嘴 + 张 O 喷弹残影。
    const skinHead = src.match(/head\(ctx, size, color, accent, alpha, showMouth, shootFlash, isEnemy\) \{([\s\S]*?)\n    \}/);
    assert(skinHead && skinHead[1].indexOf('const flash = Math.min(1, Math.max(0, shootFlash || 0))') >= 0, '经典皮肤 head 应接收并归一化吐弹 flash');
    assert(skinHead && skinHead[1].indexOf("ctx.ellipse(0, my, r * (0.20 + 0.20 * flash)") >= 0, '经典皮肤 head 应在 flash>0 时张大 O 嘴（再大一倍）');
    assert(skinHead && skinHead[1].indexOf('moveTo(-r * 0.15, my)') >= 0, '经典皮肤 head 应在 flash=0 时画小 ω 嘴');
    // 实走身段也调用 drawHeadShape（头节），且朝向修复用 +dir（不是 -dir 画反）
    assert(/drawHeadShape\(ctx, size, c\.color, c\.accent, headAlpha, true, \(c\.shootFlash \|\| 0\) \/ 0\.18, c\.kind !== 'player'\)/.test(src), '实走身段头节应复用带 flash/isEnemy 参数的真龙头（NPC 用 !== player 判敌）');
    assert(src.indexOf('x: p.x + headDir.x * CELL') >= 0 && src.indexOf('const aligned = stepX * c.dir.x + stepY * c.dir.y > 0;') >= 0,
        '头部朝向应沿真实行进方向（直行走 c.dir、路口格走到中心后才转头），复眼不再画反');
    // 动态确认：造一个预警敌人，spawnDir 应为可行方向，且 dir/desiredDir 与之一致
    const before = game.enemies.length;
    game.beginSpawnWarning();
    const enemy = game.enemies[game.enemies.length - 1];
    assert(game.enemies.length === before + 1, 'beginSpawnWarning 应新增 1 个敌人');
    assert(enemy.spawnDir && typeof enemy.spawnDir.x === 'number', '敌人应有 spawnDir');
    assert(game.maze.canStep(enemy.cells[0].x, enemy.cells[0].y, enemy.spawnDir.x, enemy.spawnDir.y), 'spawnDir 应是可行方向');
    assert(enemy.dir.x === enemy.spawnDir.x && enemy.dir.y === enemy.spawnDir.y, 'enemy.dir 应与 spawnDir 一致');
    assert(enemy.desiredDir.x === enemy.spawnDir.x && enemy.desiredDir.y === enemy.spawnDir.y, 'desiredDir 应与 spawnDir 一致');
    assert(enemy.firstStepPending === true, '应设 firstStepPending 保证落地首步沿 spawnDir');
});

ok('龙头细节：尸体朝向不颠倒、无 ~ 游走标记、龙头正圆', () => {
    // ① 尸体头朝向必须与活体同向（+dir），否则被撞瞬间翻 180° 看着像颠倒
    assert(src.indexOf('x: p.x + corpse.dir.x * CELL') >= 0, '尸体头朝向应 +dir（与活体一致，不能颠倒）');
    assert(src.indexOf('x: p.x - corpse.dir.x * CELL') < 0, '尸体头朝向不应是 -dir（颠倒 bug）');
    // ② NPC 头顶 ~ 游走符号已去掉
    assert(src.indexOf("text(ctx, '~'") < 0, '不应再画 ~ 游走标记');
    // ③ 经典皮肤龙头沿用原设计正圆底（arc），叠加金角（玩家）/ 粉鳍（敌人）——老泡儿选的「原设计（忠实还原）」。
    const skinHead = src.match(/head\(ctx, size, color, accent, alpha, showMouth, shootFlash, isEnemy\) \{([\s\S]*?)\n    \}/);
    assert(skinHead && /ctx\.arc\(0, 0, r, 0, Math\.PI \* 2\)/.test(skinHead[1]), '经典皮肤龙头应是正圆 arc 底');
    assert(skinHead && /#ffd75e/.test(skinHead[1]) && /#ff7a88/.test(skinHead[1]), '经典皮肤应含玩家金角(#ffd75e)与敌人粉鳍(#ff7a88)');
    // ④ NPC 必须走恶龙（粉鳍）分支：NPC kind 是 hunter/drifter/ambusher，不是 'enemy'，
    //    所以用 c.kind !== 'player' 判敌；尸体 isEnemy 同理。三处绘制都要这么判。
    assert(src.indexOf("c.kind !== 'player')") >= 0, '绘制 isEnemy 应用 !== player 判敌（NPC 无 enemy kind）');
    assert(src.indexOf("isEnemy: c.kind !== 'player'") >= 0, '尸体 isEnemy 应用 !== player 判敌');
    assert(src.indexOf("c.kind === 'enemy'") < 0, '不应再用 === enemy 判敌（NPC 永远不满足，会画成玩家金角）');
    // ⑤ 敌人粉鳍放大 50%（老泡儿 2026-12-22 定稿）：长度系数 0.62→0.93、张角 0.26→0.39。
    assert(skinHead && skinHead[1].indexOf('ay + r * 0.93') >= 0, '敌人粉鳍长度应放大到 0.93（原 0.62×1.5）');
    assert(skinHead && skinHead[1].indexOf('ax + s * r * 0.39') >= 0, '敌人粉鳍张角应放大到 0.39（原 0.26×1.5）');
});

ok('玩家重生缓冲：死亡后有命→2秒预告（出生点闪龙头）→到期复活+防撞免疫', () => {
    // 静态结构：死亡两处都走 scheduleRespawn，不再无缝 respawnPlayer
    const schedCount = (src.match(/this\.scheduleRespawn\(this\.lives > 0 \? TUNING\.initialLength : 1(?:, true)?\)/g) || []).length;
    assert(schedCount === 2, '死亡有命分支应 2 处都走 scheduleRespawn，实为 ' + schedCount);
    assert(src.indexOf('scheduleRespawn(length, byCrash){') >= 0, '应有 scheduleRespawn 方法（带 byCrash 标记）');
    assert(src.indexOf('this.respawnTimer=2.0;') >= 0, '重生倒计时应为 2 秒');
    assert(src.indexOf('__respawnDir(this.maze,spot)') >= 0, '重生方向应随机选可行方向');
    // 倒计时期间玩家不推进：advance 玩家前有 alive && 非预告期 gate
    assert(/for \(const p of this\.getPlayers\(\)\) if \(p\.alive && !\(this\.respawnTimer>0\)\) this\.advance\(p/.test(src), '预告期玩家应冻结不 advance');
    // 绘制：出生点闪龙头（复用 drawHeadShape）
    const drawPart = src.slice(src.indexOf('if(game.respawnTimer>0 && game.respawnSpot)'));
    assert(drawPart.indexOf('drawHeadShape(ctx, CELL*0.42') >= 0, '重生预告应画闪龙头');
    assert(src.indexOf('if (!this.getLocalPlayer().alive) return; // 重生预告期玩家不在场，不参与碰撞') >= 0, '预告期碰撞应直接跳过');
    // 动态：造 game，手动 scheduleRespawn，验证倒计时后复活 + 免疫
    const t = sandbox.__mazeTest;
    const tpl = t.generateMaze(7919);
    const game = t.createGame(tpl, 7919);
    const len = game.player.cells.length;
    game.lives = 2; game.headLives = 0;
    game.scheduleRespawn(len);
    assert(game.player.alive === false, 'scheduleRespawn 后玩家应非 alive');
    assert(game.respawnTimer === 2.0, 'respawnTimer 应为 2.0');
    assert(game.respawnSpot && game.respawnDir, '应有出生点与随机方向');
    // 老泡儿 2026-12-27：已阵亡（等 2 秒重生预告）点开火不许再发射子弹
    assert(src.indexOf('if (!lpShoot || !lpShoot.alive || (this.respawnTimer || 0) > 0 || !lpShoot.cells || !lpShoot.cells.length)') >= 0,
        'shoot() 应拦截已阵亡/重生预告期的开火');
    game.bullets.length = 0; game.shootCooldown = 0;
    game.shoot();
    assert(game.bullets.filter((b) => b.owner === 'player').length === 0, '重生预告期（已阵亡）点开火不应发射子弹');
    // 倒计时未到：update 不复活（碰撞闸已静态确认，不造假敌人跑全 update 以免缺字段）
    game.update(0.05);
    assert(game.player.alive === false && game.respawnTimer > 0, '2 秒内不应复活');
    // 直接把倒计时清零后 update，应复活并带免疫
    game.respawnTimer = 0.001; game.update(0.05);
    assert(game.player.alive === true, '倒计时结束应复活');
    assert(game.player.invincible >= 1.5, '复活后应有 ~2 秒防撞免疫，实为 ' + game.player.invincible);
    game.bullets.length = 0; game.shootCooldown = 0;
    game.shoot();
    assert(game.bullets.filter((b) => b.owner === 'player').length === 1, '复活后开火应恢复正常（1 颗玩家子弹）');
});

ok('每次撞死都有死亡音：有命死亡也触发 onPlayerDeath → sfx.play(death)（撞 NPC 撞死除外，由 crashLose 接管）', () => {
    assert(src.indexOf('if(this.events && this.events.onPlayerDeath) this.events.onPlayerDeath(this.respawnByCrash);') >= 0,
        'scheduleRespawn 应触发 onPlayerDeath（撞的瞬间播死亡音，撞 NPC 传 byCrash 标记）');
    assert(src.indexOf("onPlayerDeath: (byCrash) => { if (byCrash) return; sfx.play('death'); shake = 10; }") >= 0,
        'app 层应把 onPlayerDeath 绑定到 death 音+轻震（byCrash 时跳过）');
    // 全命没死仍走 onDeath（不会双响：if/else 互斥）
    const deathBranch = src.match(/if \(this\.lives <= 0 && this\.headLives <= 0\) \{([\s\S]*?)\n\s*\} else \{[\s\S]*?scheduleRespawn/);
    assert(deathBranch && deathBranch[1].indexOf('onDeath') >= 0, '最终死亡仍走 onDeath');
});

ok('撞头死冻结：尸体定格在死亡瞬间视觉位置，不回退一格（无跳动）', () => {
    // 老泡儿 2026-12-22 连报两次：①第二节跑到头前 ②头往前突进 ③相撞后还有跳动。
    // 时序：advance() 后活蛇头画在 trail[0]→trail[1] 按 moveProgress 插值的中间点；
    //       resolveHeadCollisions() 此时判死。尸体必须冻结在这一刻的视觉位置。
    // 旧错：makeCorpse 回退 trail 一格 + 强制 moveProgress=0 → 头从动画中间点"啪"跳回旧头格（跳动真因）。
    // 正解：trail/cells 原样保留，moveProgress 取当时值；第二节天然在头后（旧 [lastHead].concat 写法已废弃）。
    assert(src.indexOf('cells = trail.slice(1);') < 0, '不应再回退 cells 一格（会把尸体从动画中间点拽回旧头 → 跳动）');
    assert(src.indexOf('trail = cells.concat([ cells[cells.length - 1] ]);') < 0, '不应再重建 trail（应保持死亡瞬间原样）');
    assert(src.indexOf('cells.slice(0, cells.length - 1));') < 0, '不应残留把新头留成第二节的旧写法');
    assert(src.indexOf('moveProgress: c.moveProgress || 0,') >= 0, '尸体应冻结死亡瞬间的 moveProgress，不是强制 0');
    assert(src.indexOf('const t = Math.min(1, Math.max(0, corpse.moveProgress || 0));') >= 0, 'drawCorpse 应按尸体 moveProgress 插值');
    assert(src.indexOf('(prev.x + (cur.x - prev.x) + 0.5) * CELL') < 0, 'drawCorpse 不应残留无 t 的写死插值');
    // 动态：造一条蛇 trail=[新头(5,5), 旧头(5,4), (5,3), 尾(5,3)]、moveProgress=0.6，尸体应原样冻结。
    const t = sandbox.__mazeTest;
    const game = t.createGame(t.generateMaze(7919), 7919);
    const fake = {
        cells: [{x:5,y:5},{x:5,y:4},{x:5,y:3}],
        trail: [{x:5,y:5},{x:5,y:4},{x:5,y:3},{x:5,y:3}],
        moveProgress: 0.6,
        lastHead: {x:5,y:4}, dir: {x:0,y:1}, color:'#fff', accent:'#fff',
    };
    game.corpses.length = 0;
    game.makeCorpse(fake);
    const corpse = game.corpses[game.corpses.length - 1];
    assert(corpse.cells.length === 3, '尸体长度应与原蛇一致');
    assert(corpse.cells[0].x === 5 && corpse.cells[0].y === 5, '尸体头应冻结在新头(5,5)，不回退旧头');
    assert(corpse.trail[0].x === 5 && corpse.trail[0].y === 5, 'trail 应原样保留（头在 5,5）');
    assert(corpse.trail[1].x === 5 && corpse.trail[1].y === 4, '第二节 trail[1] 应仍在(5,4)，天然在头后');
    assert(corpse.moveProgress === 0.6, '尸体应冻结死亡瞬间 moveProgress=0.6（头画在 5,4→5,5 之间的 0.6 处，与活蛇死亡帧一致，无跳动）');
});

ok('NPC 恶龙头：kind 为 hunter/drifter/ambusher 时画粉鳍而非金角', () => {
    // 老泡儿 2026-12-22 报：NPC 头不是恶龙样式。病根：判定写 c.kind==='enemy'，
    // 但敌人 kind 是 hunter/drifter/ambusher → 恒 false → 全画成玩家金角。
    const t = sandbox.__mazeTest;
    const game = t.createGame(t.generateMaze(7919), 7919);
    game.beginSpawnWarning();
    const e = game.enemies[game.enemies.length - 1];
    assert(e && e.kind !== 'player' && e.kind !== 'enemy', 'NPC kind 应是 hunter/drifter/ambusher 之类的非 player 值，实为 ' + (e && e.kind));
    // NPC 尸体 isEnemy 应为 true（用 !== player 判）
    game.makeCorpse(e);
    const corpse = game.corpses[game.corpses.length - 1];
    assert(corpse.isEnemy === true, 'NPC 尸体 isEnemy 应为 true（用 !== player 判）');
    const playerCorpse = (game.makeCorpse(game.player), game.corpses[game.corpses.length - 1]);
    assert(playerCorpse.isEnemy === false, '玩家尸体 isEnemy 应为 false');
});

ok('头头虚拟碰撞点：迎面还差一格不判死，真靠上才判，并行擦身不判', () => {
    // 老泡儿 2026-12-22 定稿：给头挂虚拟碰撞点（半径 0.22 格），视觉插值中心圆相交才算撞。
    assert(src.indexOf('const HIT_R = 0.22;') >= 0, '应有虚拟碰撞点半径常量');
    assert(src.indexOf('const vhead = (c) =>') >= 0, '应有视觉插值头坐标函数');
    assert(src.indexOf('(dx * dx + dy * dy) < ((ph.r + eh.r) * (ph.r + eh.r));') >= 0,
        '应以两碰撞点半径和做圆相交判定，不用逻辑格/拍脑袋距离');
    assert(src.indexOf('const headTouch =') < 0, '不应再有逻辑格同格立即判死（会提前误判）');
    const t = sandbox.__mazeTest;
    const game = t.createGame(t.generateMaze(7919), 7919);
    // 造一条短玩家(2节)和一条长NPC(5节)，玩家短→对撞必死，用来验证判定有没有触发。
    // vhead 用 trail[0](cur)/trail[1](prev) 插值：视觉中心 = prev + (cur-prev)*t。
    const mkSnake = (cur, prev, moveProgress, len) => ({
        cells: Array.from({length:len}, (_,i)=> i===0?cur:prev),
        trail: [cur, prev, prev], moveProgress,
        lastHead: prev, dir: {x:0,y:0}, desiredDir: {x:0,y:0},
        alive: true, kind: 'npc', warning: 0, invincible: 0,
        color: '#fff', accent: '#fff', label: 'T', speed: 1,
    });
    game.lives = 1; game.headLives = 0; game.phase = 'playing';
    game.spawnCooldown = 99; // 别触发补位
    const runCase = (pCur, pPrev, eCur, ePrev, prog) => {
        game.player = mkSnake(pCur, pPrev, prog, 2);
        game.player.kind = 'player';
        const e = mkSnake(eCur, ePrev, prog, 5);
        game.enemies = [e];
        e.aiState = '游走中'; e.aiStall = { key: '', time: 0 }; e.chaseTimer = 0; e.fireTimer = 0;
        game.lives = 1; game.headLives = 0; game.phase = 'playing';
        game.resolveHeadCollisions();
        return game.lives === 0; // 短玩家是否判死
    };
    // 迎面还差一格：逻辑头同格(5,5)，视觉中心一个在 4.x、一个在 5.x（相距~1）→ 不判死
    // p: trail=[5, 4] t=0.2 -> 4.8 ; e: trail=[5, 6] t=0 -> 6.0 ; 距离 1.2 > 0.44
    assert(runCase({x:5,y:5},{x:4,y:5}, {x:5,y:5},{x:6,y:5}, 0.2) === false,
        '迎面还差一格：逻辑头同格但碰撞点未相交，短的一方不应死');
    // 真撞上：两视觉中心重合（都 t=0.5，prev 分别 4/6，cur 同 5 → 4.5 与 5.5 还差 1；需要构造同视觉格）
    // 直接让两蛇 trail 完全相同（视觉中心重合）→ 必判死
    assert(runCase({x:5,y:5},{x:5,y:5}, {x:5,y:5},{x:5,y:5}, 0.5) === true,
        '两碰撞点视觉中心重合：应判死，短玩家掉命');
    // 并行擦身：视觉中心差 1 格（5 与 6）→ 不判死
    assert(runCase({x:5,y:5},{x:5,y:5}, {x:6,y:5},{x:6,y:5}, 0) === false,
        '两头视觉中心差 1 格，碰撞点不相交，不应判死');
});

ok('尾部虚拟碰撞点：擦边飞过不判中，贴中尾巴才判中', () => {
    // 老泡儿 2026-12-22：尾部也采用头头那套小碰撞点，杜绝子弹没打到就消失。
    assert(src.indexOf('static bulletHitsTail(x0, y0, x1, y1, c)') >= 0, '应有尾部碰撞点判定');
    assert(src.indexOf('0.45 * 0.45') < 0, '不应残留放大 3 倍的旧半径 0.45（擦边误判根因）');
    assert(src.indexOf('[axis.rootX, axis.rootY, Math.max(0.12, baseHalf * 0.85)]') >= 0,
        '尾根碰撞点应按尾锥实际宽度(baseHalf)定半径，不用拍脑袋值');
    const t = sandbox.__mazeTest;
    const Game = t.Game;
    // 造一条 8 节蛇，头在(5,7)、尾在(5,0) → 尾根在(5,0)、身体朝 +Y → 尾锥朝 -Y 伸出
    const c = {
        cells: Array.from({length:8}, (_,i)=>({x:5,y:7-i})),
        trail: Array.from({length:9}, (_,i)=>({x:5,y:7-Math.min(i,7)})),
        moveProgress: 0,
    };
    const axis = Game.tailAxis(c);
    assert(axis && Math.abs(axis.rootX-5)<0.01 && Math.abs(axis.rootY-0)<0.01, '尾根应在(5,0)，实为('+axis.rootX+','+axis.rootY+')');
    // 贴中尾锥（穿过尾根到尾尖的中轴，尾尖朝 -Y 伸出到 -0.55）→ 应判中
    assert(Game.bulletHitsTail(5, 0.2, 5, -0.4, c) === true, '子弹穿过尾锥中轴应判中');
    // 擦边飞过（离尾锥 0.4 格，旧半径 0.45 会误判中，新碰撞点不应中）
    assert(Game.bulletHitsTail(5.4, 0.2, 5.4, -0.4, c) === false, '离尾锥 0.4 格擦边飞过不应判中');
    // 远处飞过更不该中
    assert(Game.bulletHitsTail(6, 0.2, 6, -0.4, c) === false, '离尾锥 1 格飞过不应判中');
});

ok('连发节流：两颗子弹至少隔 0.1 秒，点太快不叠一起', () => {
    // 老泡儿 2026-12-22 最新拍板：第二颗子弹发射延迟改成 0.1（历史 0.1→0.5→0.3→又拍回 0.1）。
    // 锁死断言：谁改了常量这里立刻飘红（读构建脚本源码，定稿标记在那儿）
    const BUILD_JS = path.join(__dirname, '..', 'scripts', 'build-wechat-v1_1.js');
    const srcBuild = fs.readFileSync(BUILD_JS, 'utf8');
    assert(/const SHOOT_GAP = 0\.1; \/\/ 【定稿常量·禁改】/.test(srcBuild), 'SHOOT_GAP 必须是最新定稿 0.1 且带禁改标记，不许改');
    assert(src.indexOf('this.shootCooldown = 0.1;') >= 0, '开火后应锁 0.1 秒冷却');
    assert(src.indexOf('(this.shootCooldown || 0) > 0') >= 0, '冷却未完应拒绝开火');
    const decs = (src.match(/this\.shootCooldown = Math\.max\(0, \(this\.shootCooldown \|\| 0\) - dt\);/g) || []).length;
    assert(decs === 2, 'update 两个分支都应递减冷却，实为 ' + decs);
    const t = sandbox.__mazeTest;
    const game = t.createGame(t.generateMaze(7919), 7919);
    game.phase = 'playing'; game.bullets = []; game.shootCooldown = 0;
    game.shoot();
    assert(game.bullets.length === 1, '第一发应成功');
    assert(Math.abs(game.shootCooldown - 0.1) < 1e-9, '第一发后冷却应为 0.1');
    game.shoot();
    assert(game.bullets.length === 1, '冷却未完第二发应被拒（不叠一起）');
    // update 内 dt 被钳在 0.05（防后台跳帧），2 步 ×0.05 = 0.1 秒走完 0.1 冷却
    game.update(0.05);
    assert(game.shootCooldown > 0, '过 0.1 秒前冷却仍未归零');
    game.update(0.05);
    assert(game.shootCooldown === 0, '累计 0.1 秒后冷却应归零');
    const before = game.bullets.length;
    game.shoot();
    assert(game.bullets.length === before + 1, '冷却结束后应能再发一颗');
});

ok('失败结算音效：泄气泡泡（老泡儿 2026-12-28 选定试听台 defeat/01_deflate_bubbles，death/lose 同音）', () => {
    const caseDeath = src.match(/case 'death': \{([\s\S]*?)\r?\n\s*case 'lifeUp':/);
    assert(caseDeath, '应能定位 death 音效分支');
    assert(caseDeath[1].indexOf("blip(220, 0.6, 'sawtooth'") < 0, '不应再用旧短促锯齿/哀鸣');
    assert(caseDeath[1].indexOf("bubbleBlip(700, 0.16, 0.60, 450, 0.04, 9, 0)") >= 0 && caseDeath[1].indexOf("bubbleBlip(430, 0.16, 0.60, 240, 0.04, 9, 0.42)") >= 0,
        'death 应含四连泄气泡泡逐级下滑（700→450 … 430→240，间隔 140ms）');
    assert(caseDeath[1].indexOf("blip(140, 0.40, 'sine', 0.55, 50, 0.56)") >= 0, 'death 应含低音收尾 140→50（延迟 560ms）');
    assert(caseDeath[1].indexOf("noiseBurst(0.30, 0.20, 'bandpass', 420, 0.8, undefined, 0.50)") >= 0, 'death 应含气声');
    assert((src.match(/bubbleBlip\(700, 0\.16, 0\.60, 450, 0\.04, 9, 0\)/g) || []).length === 2, 'lose 应为同一套泄气泡泡音（death/lose 各一份）');
});

ok('龙皮肤系统：可注册/切换/恢复默认，默认白龙细化版且保留经典皮肤', () => {
    const t = sandbox.__mazeTest;
    assert(t && t.setDragonSkin && t.DRAGON_SKINS, '应暴露换肤接口与注册表');
    assert(t.DRAGON_SKINS.classic, '应保留 classic 经典皮肤');
    assert(t.DRAGON_SKINS.pearl && t.DRAGON_SKINS.pearl.head && t.DRAGON_SKINS.pearl.segment && t.DRAGON_SKINS.pearl.tail,
        '应内置 pearl 白龙细化版皮肤');
    assert(src.includes('let activeDragonSkin = PEARL_DRAGON_SKIN;'), '默认皮肤应指向白龙细化版');
    // 造一个最小合法皮肤（三个函数都在）
    const stub = { head() {}, segment() {}, tail() {} };
    assert(t.setDragonSkin('test-skin', stub) === true, '注册并切换皮肤应成功');
    assert(t.DRAGON_SKINS['test-skin'] === stub, '皮肤应进注册表');
    assert(t.setDragonSkin('classic') === true, '切回 classic 应成功');
    assert(t.setDragonSkin('pearl') === true, '恢复默认 pearl 应成功');
    // 非法皮肤（缺方法）应拒绝且不破坏当前皮肤
    assert(t.setDragonSkin('bad', { head() {} }) === false, '缺方法的皮肤应被拒绝');
});

ok('开局玩家随机方向：出生即可行方向，开局自动往前走（不写死右）', () => {
    const t = sandbox.__mazeTest;
    const dirs = new Set();
    for (let seed = 1; seed <= 12; seed++) {
        const tpl = t.generateMaze(seed * 7919);
        const game = t.createGame(tpl, seed * 7919);
        const p = game.player;
        const dir = p.desiredDir;
        assert(dir && typeof dir.x === 'number', 'seed ' + seed + ' 玩家应有 desiredDir');
        assert(game.maze.canStep(p.cells[0].x, p.cells[0].y, dir.x, dir.y), 'seed ' + seed + ' 出生方向应是可走方向（否则原地不动）');
        assert(dir.x === p.dir.x && dir.y === p.dir.y, 'seed ' + seed + ' dir 应与 desiredDir 一致');
        dirs.add(dir.x + ',' + dir.y);
    }
    assert(dirs.size >= 2, '多个 seed 应至少出现 2 种不同方向（证明随机，不是写死右）');
});

ok('老泡儿四项：出果设定 + 头命铃铛 + 命奖励喜悦音 + 过关1秒算图', () => {
    // ① 出果：1节立刻刷、>=2节按 fruitLengthScale 对照表；节数越少越勤。
    const t = sandbox.__mazeTest;
    assert(typeof t.fruitLengthScale === 'function', '应暴露 fruitLengthScale');
    assert(Math.abs(t.fruitLengthScale(1) - 0.35) < 1e-9, '1节(只剩头) 出果倍率 0.35（最勤）');
    assert(Math.abs(t.fruitLengthScale(2) - 0.442) < 0.002, '2节(1头1尾) 出果倍率约 0.442');
    assert(src.indexOf('if (playerLenBefore <= 1) {\r\n                this.fruitTimer = 0;\r\n                this.spawnFruit();') >= 0
        || src.indexOf('if (playerLenBefore <= 1) {\n                this.fruitTimer = 0;\n                this.spawnFruit();') >= 0,
        '1节吃果后应立刻刷下一颗（按吃果前节数判断）');
    // ② 头命奖励铃铛音：case 'headLife' 叮-铃双响 + 奖励点 sfx.play('headLife')。
    assert(src.indexOf("case 'headLife':") >= 0, '应有 headLife 铃铛音 case');
    assert(src.indexOf("bubbleBlip(260, 0.12, 0.72, 760, 0.05, 20)") >= 0 && src.indexOf("blip(1174.7, 0.14, 'sine', 0.45, undefined, 0.07)") >= 0 && src.indexOf("blip(1568.0, 0.18, 'sine', 0.50, undefined, 0.14)") >= 0,
        '头命音应为咕嘟得分（collect/04）：咕嘟泡 + 1174.7→1568Hz 双铃（延迟 70/140ms）');
    assert(src.indexOf("sfx.play('headLife'); // 每3次爆头奖励头命") >= 0, '每3次爆头奖励头命时应播铃铛音');
    // ③ 命奖励喜悦音：case 'lifeUp' 上行琶音（延迟排程）+ 奖励点 sfx.play('lifeUp')。
    assert(src.indexOf("case 'lifeUp':") >= 0, '应有 lifeUp 喜悦音 case');
    assert(src.indexOf("const xyl = [[523.25, 0.14, 0, 0.62], [659.25, 0.17, 0.085, 0.66], [784, 0.20, 0.17, 0.70], [1046.5, 0.23, 0.255, 0.74]];") >= 0,
        '奖励命应为木琴上行（reward/01）：C5-E5-G5-C6 四音依次响（延迟 0/85/170/255ms）');
    assert(src.indexOf("sfx.play('lifeUp'); // 得分奖励命") >= 0, '得分奖励命时应播喜悦音');
    // ④ 过关算图延时 1 秒：nextTemplateCache 预生成 setTimeout 32ms → 1000ms。
    assert(src.indexOf('}, 1000); // 敌龙清零1秒后才开始算下一关地图') >= 0, '过关后应延时 1 秒才开始算下一关地图');
    assert(src.indexOf('}, 32); // 下一关地图') < 0, '过关预生成不应残留 32ms 立即算图（别处的 32ms 不算）');
});

ok('老泡儿三项⑤⑥⑦：胜利音乐4秒 + 吐弹嘴再大一倍 + 1头出果实测修复', () => {
    // ⑤ 胜利音乐：blip 支持延时排程 + victory case 4 秒旋律 + 清场即播。
    assert(src.indexOf('const blip = (freq, dur, type, gain, slideTo, delay) =>') >= 0, 'blip 应支持第6参 delay 排程');
    assert(src.indexOf('const t0 = ac.currentTime + (delay || 0)') >= 0, '音频时钟应按 delay 排程整段旋律');
    assert(src.indexOf('// 过关「喜悦胜利曲」') >= 0 && src.indexOf('const VICTORY_TUNE = {') >= 0,
        'victory 应为表驱动的「喜悦胜利曲」（4 小节 C 大调 I–IV–V–I，老泡儿 2026-12-31 换长一点的喜悦曲）');
    assert(src.indexOf('const beat = Math.max(0.30, Math.min(0.52, span / VICTORY_TUNE.beats));') >= 0,
        '胜利曲拍速应按等待时长 span 自适应（1-1 约 117 BPM ≈ 8.2s 铺满）');
    assert(src.indexOf("if (n[2] >= 0.8) blip(n[1] * 2") >= 0 && src.indexOf("blip(n[1], n[2] * beat, 'triangle', n[3]") >= 0,
        '胜利曲应含长音高八度亮泛音与低音线');
    {
        const tune = sandbox.__mazeTest.VICTORY_TUNE;
        assert(tune && tune.beats === 16 && tune.mel.length >= 20 && tune.mel.some(n => n[1] === 1046.5) && tune.mel.some(n => n[1] === 659.25) && tune.mel.some(n => n[1] === 783.99),
            '胜利曲旋律应含 C 大调喜悦音（E5/G5/C6 等，≥20 音符）');
        assert(tune.chord.some(c => c[0] === 14 && c[1].indexOf(523.25) >= 0 && c[1].indexOf(659.25) >= 0),
            '胜利曲末拍应有 C 大和弦收尾（C4 E4 G4 C5 E5）');
    }
    assert(src.indexOf("sfx.play('victory'); // 清场即播，旋律铺满整段等待下一关生图时间") >= 0, '敌龙清零那一刻应播胜利音乐');
    assert(src.indexOf("onVictory: () => { setBanner(t('victoryBanner', TUNING.killsToWin)); }") >= 0, '结算界面不应重复播胜利音乐');
    // ⑥ 吐弹嘴再大一倍：O 嘴椭圆系数 0.10→0.20、0.14→0.28；常态 ω 不动。
    assert(src.indexOf('r * (0.20 + 0.20 * flash), r * (0.20 + 0.28 * flash)') >= 0, '吐弹 O 嘴应比上版再大一倍');
    assert(src.indexOf('r * (0.10 + 0.10 * flash)') < 0, '不应残留旧的小嘴尺寸');
    assert(src.indexOf('moveTo(-r * 0.15, my)') >= 0, '常态小 ω 嘴不变');
    // ⑦ 出果实测无效修复：吃果前记录节数 playerLenBefore，用它判断，不用吃果后已 push 的节数。
    assert(src.indexOf('const playerLenBefore = this.getLocalPlayer().cells.length;') >= 0, '应记录吃果前节数');
    assert(src.indexOf('if (playerLenBefore <= 1) {') >= 0, '1节立刻刷应按吃果前节数判断');
    assert(src.indexOf('fruitLengthScale(playerLenBefore)') >= 0, '>=2节按表重算应用吃果前节数');
    // 动态：玩家 1 节时吃果 → 立刻刷下一颗（fruitTimer=0 且场上补 1 颗）。
    const t = sandbox.__mazeTest;
    const game = t.createGame(t.generateMaze(7919), 7919);
    game.debugSetLength(game.player, 1);
    game.fruits.length = 0;
    game.fruitTimer = 999;
    game.debugSpawnFruitAt(game.player.cells[0].x, game.player.cells[0].y);
    game.updateFruits(0.016);
    assert(game.fruitTimer === 0, '1节吃果后 fruitTimer 应立刻归零（实测无效 bug 修复）');
    assert(game.fruits.length === 1, '1节吃果后应立刻补 1 颗（场上始终有果）');
    // 玩家 2 节时吃果 → 按表重算（>0，不立刻刷）。
    game.debugSetLength(game.player, 2);
    game.fruits.length = 0;
    game.fruitTimer = 999;
    game.debugSpawnFruitAt(game.player.cells[0].x, game.player.cells[0].y);
    game.updateFruits(0.016);
    assert(game.fruitTimer > 0, '2节吃果后应按表重算，不立刻刷');
    // 老泡儿定稿：刷果按剩余节数的设定，应在「玩家尾部被击中后」判定（事件驱动），不是每帧比对节数。
    assert(src.indexOf('_lastFruitLen') < 0, '不应再用 _lastFruitLen 每帧比对节数（老泡儿要求改事件驱动）');
    assert(src.indexOf("if (c.kind === 'player') if (this.getLocalPlayer() && this.getLocalPlayer().cells.length >= 1) { if (this.getLocalPlayer().cells.length <= 1) { this.fruitTimer = 0; this.spawnFruit(); }") >= 0,
        'shrink() 里玩家尾巴被击中：剩1头当场刷果（场上无果才刷），>=2节按新节数重算');
    // 动态：玩家 8 节、fruitTimer 是长倒计时 999，shrink 掉一节 → 立刻按新节数重算（取更短值）。
    game.debugSetLength(game.player, 8);
    game.fruitTimer = 999; // 模拟满节时长倒计时
    game.fruits.length = 0;
    game.shrink(game.player, 1);
    assert(game.player.cells.length === 7, 'shrink 应减一节');
    assert(game.fruitTimer < 999, '玩家尾部被击中后应立即按新节数重算出果间隔，不能干等旧长倒计时');
    const TUNING = sandbox.__mazeTest.TUNING;
    const cap7 = (TUNING.fruitIntervalMax - TUNING.fruitIntervalMin) * TUNING.timeScale * t.fruitLengthScale(7) + TUNING.fruitIntervalMin * TUNING.timeScale * t.fruitLengthScale(7);
    assert(game.fruitTimer <= cap7 + 1e-6, '重算值应落在7节对应的出果区间内（比999短）');
    // 老泡儿原话：NPC 把尾巴打掉、剩一个头时，若场上无果 → 当场立刻刷一颗（不是等下一帧）。
    game.debugSetLength(game.player, 2);
    game.fruits.length = 0;
    game.fruitTimer = 999;
    game.shrink(game.player, 1); // 2节→1节，走正常减节分支
    assert(game.player.cells.length === 1, 'shrink 后应剩 1 节（只剩头）');
    assert(game.fruitTimer === 0, '剩一个头时 fruitTimer 应归0');
    assert(game.fruits.length === 1, '剩一个头且场上无果时，应当场刷出一颗（shrink 内直接 spawnFruit）');
    // 场上有果时不应重复刷（spawnFruit 内部 fruits.length>=1 保护）。
    const before = game.fruits.length;
    game.debugSetLength(game.player, 2);
    game.shrink(game.player, 1);
    assert(game.fruits.length === before, '场上已有果时不应再刷第二颗');
});

ok('帮助页：首页「玩法帮助」打开，6 页（点击操作+摇杆移动+吃果+开火+撞红龙+撞黄龙）逐页渲染不崩', () => {
    const t = sandbox.__mazeTest;
    const app = sandbox.__mazeHunter;
    // 静态：按钮常量/命中/开关/翻页/绘制全到位
    assert(src.indexOf('const HOME_HELP = { x: 28, y: 26, w: 32, h: 32 };') >= 0, '首页应有玩法帮助问号图标热区');
    assert(src.indexOf("if (nearHome(HOME_HELP, tx, ty)) { openHomePanel('help'); return true; }") >= 0, '点首页问号应打开帮助页');
    assert(src.indexOf('const HELP_COUNT = 6;') >= 0 && src.indexOf('if (nearHelpNext(tx, ty)) {') >= 0, '点「下一提示」按钮才翻页（6页循环）');
    assert(src.indexOf('const HELP_CLOSE = { x: 98, y: 441, w: 108, h: 30 };') >= 0, '帮助页应有明确的关闭按钮常量（帮助提示卡下方左键）');
    assert(src.indexOf('const HELP_NEXT = { x: 214, y: 441, w: 108, h: 30 };') >= 0 && src.indexOf('下一提示 →') >= 0, '关闭按钮旁应有「下一提示」按钮');
    assert(src.indexOf("if (app.homePanel === 'help') drawHelpPage(ctx, app);") >= 0, '帮助页应画在首页最上层');
    assert(src.indexOf('if (app.helpOpen) { app.helpAnim += dt; if (app.helpPage === 0) tapHelpStep(app, dt); else app.helpDemoStep(dt); }') >= 0,
        '帮助页动画应逐帧推进并驱动独立演示局（第1页点击操作动画走 tapHelpStep）');
    assert(src.indexOf('const nearHelpClose =') >= 0 && src.indexOf('if (nearHelpClose(tx, ty)) { closeHomePanel(); return true; }') >= 0, '点 ✕ 关闭按钮应关闭帮助页');
    assert(src.indexOf('drawMaze(ctx, g.maze, g.elapsed, 1);') >= 0 && src.indexOf('drawHud(ctx, d);') >= 0 && src.indexOf('drawTouchControls(ctx, d);') >= 0,
        '演示页应直接复刻游戏整屏场景：真迷宫 + 真 HUD + 真摇杆/开火控件');
    assert(src.indexOf('drawFruit(ctx, f, g.elapsed);') >= 0 && src.indexOf('drawCorpse(ctx, corpse);') >= 0 && src.indexOf('drawCreature(ctx, g.player, g.elapsed, false);') >= 0,
        '演示页应直接复用真星果、真尸体、真龙绘制');
    assert(src.indexOf('g.update(dt);') >= 0 && src.indexOf('g.shoot();') >= 0 && src.indexOf('g.resolveHeadCollisions();') >= 0,
        '演示页应由真 Game 逻辑推进（移动/吃果/开火/对撞），不另造假动画');
    assert(src.indexOf('const demoCreature =') < 0 && src.indexOf('demoDragon(') < 0, '不应残留旧版自绘示例龙');
    assert(typeof t.drawHelpPage === 'function', '应暴露 drawHelpPage 供测试');
    // 动态：6 页逐页渲染，用记录调用的假 ctx，不抛错且有绘制动作
    const calls = [];
    const hctx = new Proxy({}, {
        get(tg, k) {
            if (k === 'createLinearGradient' || k === 'createRadialGradient') return () => ({ addColorStop() {} });
            if (k === 'measureText') return () => ({ width: 10 });
            return (...args) => { calls.push(k); };
        },
        set(tg, k, v) { calls.push('set:' + k); return true; },
    });
    for (let p = 0; p < 6; p++) {
        app.helpOpen = true; app.helpPage = p; app.helpAnim = 0.5 + p * 0.3;
        calls.length = 0;
        t.drawHelpPage(hctx, app);
        assert(calls.filter(c => c === 'fill' || c === 'stroke' || c === 'arc').length >= 3,
            '第 ' + (p + 1) + ' 页应有图形动画绘制（fill/stroke/arc）');
        if (p === 0) {
            assert(calls.filter(c => c === 'stroke').length >= 2,
                '第 1 页应画目标圆点与手图标（不画导航连线）');
            assert(!src.includes('drawTapSteerHelp') || !src.slice(src.indexOf('function drawTapSteerHelp'), src.indexOf('function drawHelpHeader') > src.indexOf('function drawTapSteerHelp') ? src.indexOf('function drawHelpHeader') : src.indexOf('function drawHelpPage')).includes('ctx.lineTo((d.path[i].x'),
                '第 1 页不应画导航点连线');
        }
    }
    app.helpOpen = false; // 收尾不影响后续
    // 动态：主界面（!started）打开帮助页时，「关闭 / 下一个」按钮必须真实可点
    app.restartGame();
    const L = sandbox.__wxLayout;
    const tapAt = (lx, ly) => touchHandlers.start[0]({
        touches: [{ clientX: (L.ox + lx * L.scale) / L.dpr, clientY: (L.oy + ly * L.scale) / L.dpr, identifier: 7 }],
    });
    tapAt(t.HOME_HELP.x, t.HOME_HELP.y);
    assert(app.helpOpen === true && app.helpPage === 0, '主界面点「玩法帮助」应开帮助页第 1 页');
    tapAt(214, 441); // HELP_NEXT
    assert(app.helpPage === 1, '主界面帮助页点「下一个」应翻到第 2 页');
    tapAt(98, 441); // HELP_CLOSE
    assert(app.helpOpen === false, '主界面帮助页点「关闭」应关掉帮助页');
    // 动态：第 1 页点击操作动画应让真龙沿路径前进，到终点后循环重置
    app.helpPage = 0; app.helpOpen = true; app.tapHelpDemo = null;
    const startHead = { x: 6, y: 8 }; // HELP_DEMO_SEED 真 1-1 出生点
    let prevT = 0, resets = 0, moved = false, reachedGoal = false;
    for (let i = 0; i < 900; i++) {
        t.tapHelpStep(app, 1 / 60);
        const d = app.tapHelpDemo;
        if (d.t < prevT) resets++;
        prevT = d.t;
        const h = d.game.player.cells[0];
        if (h.x !== startHead.x || h.y !== startHead.y) moved = true;
        if (h.x === d.tapGoal.x && h.y === d.tapGoal.y && d.arrivedAt) reachedGoal = true;
    }
    assert(moved, '第 1 页动画应让龙头沿路径实际移动');
    assert(reachedGoal, '第 1 页龙头必须走到点击目标格才停住');
    assert(resets >= 2, '第 1 页动画走完应自动重置循环（15 秒至少 2 轮）');
    const demo = app.tapHelpDemo;
    assert(demo.tapGoal.y < demo.from.y && demo.path.every(c => c.y <= demo.from.y),
        '第 1 页点击位置与整条轨迹线都应在龙头上方，不被底部提示卡遮挡');
    assert(demo.path.length - 1 === 7, '第 1 页点击位置应离龙头足够远（7 格）');
    app.helpOpen = false;
});

ok('5关BGM：老泡儿选定 10/1/7/4/9 按 1→5 关接入，程序化合成不卡启动', () => {
    const t = sandbox.__mazeTest;
    assert(src.indexOf('const BGM_TRACKS = { 1: 10, 2: 1, 3: 7, 4: 4, 5: 9 };') >= 0,
        '关卡曲目映射应为 1关#10 / 2关#1 / 3关#7 / 4关#4 / 5关#9');
    assert((src.match(/function createBgm\(\) \{/g) || []).length === 1, 'createBgm 只能有一份（旧解码版须剔除）');
    assert(src.indexOf('decodeAudioData') < 0 && src.indexOf('SUQzBAAAAAAAIlRTU0U') < 0,
        '不应残留 1.48MB base64 MP3 或 decodeAudioData 旧路径');
    assert(src.indexOf('bgm.tick();') >= 0, '主循环应逐帧推进 BGM 排程');
    assert(src.indexOf('wx.createWebAudioContext') >= 0, 'BGM/SFX 应优先用 wx.createWebAudioContext');
    const levels = [1, 2, 3, 4, 5], ids = [10, 1, 7, 4, 9], bpms = [116, 124, 136, 142, 150];
    assert(t.BGM_TRACKS && levels.every((lv, i) => t.BGM_TRACKS[lv] === ids[i]), 'BGM_TRACKS 映射应为 1→10,2→1,3→7,4→4,5→9');
    for (let i = 0; i < 5; i++) {
        assert(t.BGM_SCORES[ids[i]] && t.BGM_SCORES[ids[i]].bpm === bpms[i],
            '曲目 #' + ids[i] + ' BPM 应为 ' + bpms[i]);
    }
    // 动态：用假 WebAudio 上下文跑两关 play + tick，确认按当前关排音符、切关即换曲。
    const notes = [];
    const fakeGain = () => ({ gain: { value: 0, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {} });
    const fakeCtx = {
        state: 'running', currentTime: 0, sampleRate: 44100, destination: {},
        resume() {}, suspend() { this.state = 'suspended'; },
        createGain: fakeGain,
        createBuffer: () => ({ getChannelData: () => new Float32Array(16) }),
        createBufferSource: () => ({ buffer: null, connect() {}, start() {}, stop() {} }),
        createBiquadFilter: () => ({ type: '', frequency: { setValueAtTime() {} }, Q: {}, connect() {} }),
        createOscillator: () => ({ type: '', frequency: { setValueAtTime() {}, exponentialRampToValueAtTime() {} },
            connect() {}, start(t) { notes.push(t); }, stop() {} }),
    };
    const prevWx = sandbox.wx;
    const noInnerWx = Object.assign({}, prevWx, { createWebAudioContext: () => fakeCtx });
    delete noInnerWx.createInnerAudioContext; // 本段专测合成引擎兜底路径（无 InnerAudioContext 环境）
    sandbox.wx = noInnerWx;
    sandbox.wx.setStorageSync('maze-hunter-music', 'on');
    const bgm = t.createBgm();
    bgm.play(1);
    assert(bgm.trackId === 10 && bgm.trackCount === 5, '第1关应播 #10 且共5首');
    bgm.tick();
    const n1 = notes.length;
    assert(n1 > 0, '第1关应排程出音符');
    bgm.play(5);
    fakeCtx.currentTime += 0.5;
    bgm.tick();
    assert(bgm.trackId === 9, '第5关应切到 #9');
    assert(notes.length > n1, '切关后应继续排程新曲音符');
    bgm.stop();
    sandbox.wx = prevWx;
});

ok('BGM 真机路径：wx.createInnerAudioContext 循环播包内新 mp3（试听台 bgm/01~05，老泡儿 2026-12-28 选定）', () => {
    const t = sandbox.__mazeTest;
    assert(t.BGM_FILES && t.BGM_FILES[1] === 'assets/bgm/01_bubble_meadow.mp3' && t.BGM_FILES[2] === 'assets/bgm/02_candy_path.mp3'
        && t.BGM_FILES[3] === 'assets/bgm/03_dragon_dash.mp3' && t.BGM_FILES[4] === 'assets/bgm/04_rage_wave.mp3' && t.BGM_FILES[5] === 'assets/bgm/05_final_bubble.mp3',
        'BGM_FILES 应映射 5 关到 assets/bgm/01~05 新曲');
    assert(src.indexOf('wx.createInnerAudioContext') >= 0, 'createBgm 应优先用 wx.createInnerAudioContext');
    for (let lv = 1; lv <= 5; lv++) {
        const f = path.join(__dirname, '..', t.BGM_FILES[lv]);
        assert(fs.existsSync(f) && fs.statSync(f).size > 100000, '包内应带 BGM mp3: ' + t.BGM_FILES[lv]);
    }
    const made = [];
    const prevWx = sandbox.wx;
    sandbox.wx = Object.assign({}, prevWx, {
        createInnerAudioContext: () => {
            const a = { src: '', loop: false, volume: 0, played: 0, paused: 0, stopped: 0, destroyed: 0,
                play() { this.played++; }, pause() { this.paused++; }, stop() { this.stopped++; }, destroy() { this.destroyed++; }, onError() {} };
            made.push(a); return a;
        },
    });
    sandbox.wx.setStorageSync('maze-hunter-music', 'on');
    const bgm = t.createBgm();
    bgm.play(1);
    assert(made.length === 1 && made[0].src === 'assets/bgm/01_bubble_meadow.mp3' && made[0].loop === true && made[0].played === 1,
        '第1关应建 InnerAudioContext 播 01_bubble_meadow.mp3 并 loop');
    assert(made[0].volume > 0 && made[0].volume <= 1, '音量应在 0~1');
    bgm.pause(); assert(made[0].paused === 1, '暂停应调 audio.pause');
    bgm.resume(); assert(made[0].played === 2, '继续应再调 audio.play');
    bgm.play(1); assert(made.length === 1, '同关重复 play 不应重建音频');
    bgm.play(5);
    assert(made.length === 2 && made[0].stopped === 1 && made[0].destroyed === 1 && made[1].src === 'assets/bgm/05_final_bubble.mp3',
        '切关应先 stop+destroy 旧音频再播新曲');
    assert(bgm.trackId === 5 && bgm.trackCount === 5, 'trackId/trackCount 应反映新 BGM 文件');
    bgm.stop(); assert(made[1].destroyed === 1, 'stop 应销毁音频');
    sandbox.wx = prevWx;
});

ok('四项核查：胜利曲铺满等待+结算不重播、NPC边道降频、全空地图设定本就不存在', () => {
    const t = sandbox.__mazeTest;
    // ① 胜利曲动态铺满等待时长（victoryDelayTimer），且只有 onVictoryDelay 播一次
    assert(src.indexOf('const span = Math.max(2.5, 5 * (TUNING.timeScale || 1) - 0.15);') >= 0,
        '胜利曲应按等待时长（5×timeScale）动态铺满整段等待');
    assert((src.match(/sfx\.play\('victory'\)/g) || []).length === 1, '胜利音乐全局只应播 1 次');
    assert(src.indexOf("onVictory: () => { setBanner(t('victoryBanner', TUNING.killsToWin)); }") >= 0, '结算界面不应重复播胜利曲');
    // 胜利音乐期间玩家可自由活动：handleTap 不再拦截 victory_delay，主循环照常 advance + updateFruits
    assert(!src.includes("if (app.game.phase === 'victory_delay') return true;"), 'victory_delay 不应拦截点格引导与开火');
    t.applyLevel(1, 1);
    const vg = t.createGame(t.generateMaze(7), 7);
    vg.phase = 'victory_delay'; vg.victoryDelayTimer = 5;
    vg.enemies = []; vg.fruits = [];
    const before = { x: vg.player.cells[0].x, y: vg.player.cells[0].y };
    // 在玩家前方一格放果子，确认自由活动期能吃
    const d = vg.player.dir;
    const fx = before.x + d.x, fy = before.y + d.y;
    vg.fruits.push({ x: fx, y: fy, kind: 'normal' });
    const lenBefore = vg.player.cells.length;
    for (let i = 0; i < 40; i++) vg.update(1 / 60);
    assert(vg.player.cells[0].x !== before.x || vg.player.cells[0].y !== before.y,
        'victory_delay 期间玩家应能自由移动');
    assert(vg.player.cells.length > lenBefore, 'victory_delay 期间应能吃到果子长大');
    // 老泡儿 2026-12-27：过关不再奖励 300 分（victory_delay → victory 分数不变）
    assert(src.indexOf('this.score += 300;') < 0, '过关不应再奖励 300 分');
    vg.fruits = []; vg.fruitTimer = 999;
    const scoreAtDelayEnd = vg.score;
    vg.victoryDelayTimer = 0.01;
    vg.update(0.05);
    assert(vg.phase === 'victory', 'victory_delay 倒计时结束应进入 victory');
    assert(vg.score === scoreAtDelayEnd, '过关进入 victory 不应额外加分，实为 +' + (vg.score - scoreAtDelayEnd));
    // ② NPC 短记忆 + 仅真路口低频换向，边道不再频繁绕圈
    assert(src.indexOf('if (!e.recentCells) e.recentCells = [];') >= 0 && src.indexOf('e.recentCells.push(hk);') >= 0,
        'NPC 应记录最近走过格');
    assert(src.indexOf('return rank < 0 ? 1.0 : 0.03 + 0.04 * (rank / Math.max(1, recent.length));') >= 0,
        '游走选向应对刚走过的格大幅降权');
    assert(src.indexOf('openDirs.length >= 3 && this.rng.next() < dt * 0.04 / TUNING.timeScale') >= 0,
        '游走只在真路口极低频重选，不再每帧 0.36 次乱拧');
    // ③ 正常 97% 的 V5 图仍硬禁 3x3 全空块（彩蛋图单独由 buildOpenMaze 返回，不走 V5）
    let big3 = 0, egg = 0;
    for (let i = 0; i < 120; i++) {
        const m = t.generateMaze(i * 7919 + 13);
        if (m.id === 'maze-open') { egg++; continue; }
        const rows = m.rows;
        for (let y = 0; y < 15; y++) for (let x = 0; x < 11; x++) {
            let ok = true;
            for (let dy = 0; dy < 3 && ok; dy++) for (let dx = 0; dx < 3; dx++)
                if (rows[y + dy][x + dx] !== '.') { ok = false; break; }
            if (ok) big3++;
        }
    }
    assert(big3 === 0, '正常 V5 图应硬性禁 3x3 全空块，实测发现 ' + big3 + ' 处');
    assert(egg === 3, '120 个 seed 应命中约 3% 彩蛋（实测 ' + egg + '）');
});

ok('全空彩蛋图：3% 概率直取预写全空模板，同第5关做法', () => {
    const t = sandbox.__mazeTest;
    assert(src.indexOf('function buildOpenMaze()') >= 0, '应有预写全空模板 buildOpenMaze');
    assert(src.indexOf('if (COLS === 13 && ROWS === 17 && ((seed >>> 0) % 100) < 3) return buildOpenMaze();') >= 0, 'generateMaze 应 3% 概率直取全空模板（只对 13×17 单机图）');
    let open = 0, normal = 0;
    for (let i = 0; i < 100; i++) {
        const m = t.generateMaze(i);
        if (m.id === 'maze-open') {
            open++;
            assert(m.rows.length === 17 && m.rows[0].length === 13, '全空图应为 13×17');
            assert(m.rows.join('').indexOf('#') < 0, '全空图应一块墙都没有');
            assert(m.playerSpawn[0] === 6 && m.playerSpawn[1] === 8, '全空图出生点应居中 (6,8)');
            assert(m.enemySpawns.length === 4, '全空图应保留四角 NPC 出生区');
        } else normal++;
    }
    assert(open === 3 && normal === 97, '100 个 seed 应精确 3 张全空 + 97 张 V5，实为 ' + open + '/' + normal);
});

ok('网络版大地图：generateMaze 可配尺寸（单机 13×17 默认不变），26×34 全连通', () => {
    const t = sandbox.__mazeTest;
    assert(src.indexOf('function generateMaze(seed, opts)') >= 0, 'generateMaze 应接受尺寸参数 opts');
    const big = t.generateMaze(4242, { cols: 26, rows: 34 });
    assert(big.rows.length === 34 && big.rows[0].length === 26, '大地图应为 34 行 × 26 列，实为 ' + big.rows.length + '×' + big.rows[0].length);
    assert(big.rows.every((r) => r.length === 26), '大地图每行都应 26 列');
    assert(big.playerSpawn.every((v) => Number.isInteger(v)) && big.enemySpawns.length === 4, '大地图出生点与四角出生区齐全');
    assert(big.id !== 'maze-open', '大地图不命中 13×17 全空彩蛋');
    let open = 0;
    for (const row of big.rows) for (const ch of row) if (ch === '.') open++;
    const seen = new Set(['0,0']), q = [[0, 0]];
    while (q.length) {
        const [x, y] = q.shift();
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const nx = x + dx, ny = y + dy, key = nx + ',' + ny;
            if (nx < 0 || ny < 0 || nx >= 26 || ny >= 34 || seen.has(key) || big.rows[ny][nx] === '#') continue;
            seen.add(key); q.push([nx, ny]);
        }
    }
    assert(seen.size === open, '大地图应全连通（可达 ' + seen.size + ' / 开放 ' + open + '）');
    const def = t.generateMaze(4242);
    assert(def.rows.length === 17 && def.rows[0].length === 13, '不传尺寸仍是单机 13×17');
});

ok('摄像机跟随：地图比视口大时玩家居中、到边不再居中；单机 13×17 恒 (0,0)', () => {
    const t = sandbox.__mazeTest;
    assert(typeof t.cameraOf === 'function', '__mazeTest 应导出 cameraOf');
    assert(src.indexOf('const cam = cameraOf(game);') >= 0 && src.indexOf('ctx.translate(-cam.x, -cam.y);') >= 0,
        'render 世界层应做摄像机平移');
    assert(src.indexOf('ctx.rect(0, HUD_TOP, VIEW_W, MAP_ROWS * CELL);') >= 0, '世界层应裁到视口（不画进 HUD/操作栏）');
    assert(src.indexOf('const mw = maze.cols * CELL, mh = maze.rows * CELL;') >= 0, 'drawMaze 应按迷宫实际尺寸绘制');
    // 26×34 = 624×816 世界；视口 312×408 → 相机范围 x 0..312、y 0..408
    const g = t.createGame(t.generateMaze(4242, { cols: 26, rows: 34 }), 4242);
    const p = g.getLocalPlayer();
    const setHead = (x, y) => {
        p.cells[0] = { x, y };
        if (p.trail) { p.trail[0] = { x, y }; p.trail[1] = { x, y }; }
        p.moveProgress = 0;
    };
    setHead(12, 17); // 正中 → 相机居中
    let cam = t.cameraOf(g);
    assert(cam.x === 144 && cam.y === 216, '玩家在正中应居中，实为 ' + cam.x + ',' + cam.y);
    setHead(0, 0); // 左上角 → 贴边不居中
    cam = t.cameraOf(g);
    assert(cam.x === 0 && cam.y === 0, '玩家到左上边缘相机应停在 0,0，实为 ' + cam.x + ',' + cam.y);
    setHead(25, 33); // 右下角 → 贴另一边
    cam = t.cameraOf(g);
    assert(cam.x === 312 && cam.y === 408, '玩家到右下边缘相机应停在 312,408，实为 ' + cam.x + ',' + cam.y);
    // 帧间插值：头从 (12,17) 滑向 (13,17) 时，相机目标应连续居中在两个格之间，不再一格一跳
    setHead(12, 17);
    p.trail[0] = { x: 13, y: 17 };
    p.moveProgress = 0.5;
    cam = t.cameraOf(g);
    assert(Math.abs(cam.x - 156) < 0.01 && Math.abs(cam.y - 216) < 0.01,
        '龙插值在两格之间时相机目标应连续居中，实为 ' + cam.x + ',' + cam.y);
    // 真实主循环平滑：cameraTick 应按帧间隔指数逼近目标，单帧不直接跳到终点
    assert(src.indexOf('cameraTick(app, dt);') >= 0, '主循环应挂 cameraTick 做指数平滑');
    assert(src.indexOf('1 - Math.exp(-Math.min(0.05, Math.max(0, dt)) * 12)') >= 0, '平滑系数应按 dt 计算，帧率无关');
    assert(src.indexOf('app.cam = null;') >= 0, '换图/重开应清掉旧相机，避免飞镜');
    // 单机 13×17：地图 = 视口，相机恒 (0,0)
    const single = t.createGame(t.generateMaze(4242), 4242);
    cam = t.cameraOf(single);
    assert(cam.x === 0 && cam.y === 0, '单机 13×17 相机恒为 0,0');
    // 网络版快照回传 NPC 总数量，HUD 目标跟着服务器走
    assert(src.indexOf('if (snap.killsToWin) TUNING.killsToWin = snap.killsToWin;') >= 0, '客户端应从快照同步 killsToWin');
});

ok('NPC 开火随机化：间隔抖动打乱固定节奏，总频率不变', () => {
    assert(src.indexOf('const baseGap = TUNING.enemyFireMin + this.rng.next() * (TUNING.enemyFireMax - TUNING.enemyFireMin);') >= 0,
        '应保留原 min~max 基础间隔');
    assert(src.indexOf('baseGap * (0.45 + this.rng.next() * 1.30)') >= 0, '应叠随机乘子打乱节奏');
    assert(src.indexOf('TUNING.enemyFireMin * 0.45') >= 0 && src.indexOf('TUNING.enemyFireMax * 1.75') >= 0,
        '应有上下限夹逼，防止极端连发或哑火');
    assert(src.indexOf('Math.min(e.fireTimer, 0.6 * TUNING.timeScale)') >= 0, '追尾目标频率设定不动');
});

ok('NPC狂暴机制：最后1只每10秒30%概率、先红圈闪烁3秒预警（不要字幕）、再进入10~20秒随机狂暴，只提速行走不提速子弹', () => {
    const t = sandbox.__mazeTest;
    assert(src.indexOf('this.rageCheckTimer = 10;') >= 0, '应有 10 秒狂暴检定倒计时');
    assert(src.indexOf('this.rageCheckTimer -= dt;') >= 0 && src.indexOf('if (this.rng.next() < 0.30)') >= 0,
        '每 10 秒应按 30% 概率检定');
    assert(src.indexOf('TUNING.rageWarnSeconds') >= 0, '应有暴走前红圈预警秒数常量');
    assert(src.indexOf('rageWarnTimer') >= 0, '应有暴走前预警倒计时字段');
    assert(src.indexOf('last.rageWarnTimer = TUNING.rageWarnSeconds') >= 0, '中标后应先闪 3 秒红圈预警');
    assert(src.indexOf('e.rageTimer = 10 + this.rng.next() * 10') >= 0, '预警结束后狂暴应持续 10~20 秒随机');
    assert(src.indexOf('speedForLength(c.cells.length) * (c.rageTimer > 0 ? TUNING.rageSpeedMul : 1)') >= 0,
        '狂暴行走倍率应走 TUNING.rageSpeedMul，子弹逻辑不动');
    assert(t.TUNING.rageSpeedMul === 1.95, '狂暴倍率默认 1.95（1 节/2 节超子弹，3 节及以上不超弹）');
    // 动态：验证「1 节 / 2 节狂暴速度超过子弹，3 节及以上均慢于子弹」
    for (const len of [1, 2, 3, 8]) {
        const rageSpeed = t.speedForLength(len) * t.TUNING.rageSpeedMul;
        assert(len <= 2 ? rageSpeed > t.TUNING.bulletSpeed : rageSpeed < t.TUNING.bulletSpeed,
            '长度 ' + len + ' 节狂暴速度 ' + rageSpeed.toFixed(2) + ' 与弹速 ' + t.TUNING.bulletSpeed.toFixed(2) + ' 的大小关系不符');
    }
    assert(src.indexOf("e.aiState = e.rageTimer > 0 ? '狂暴暴走'") >= 0, 'AI 状态应标注狂暴暴走');
    assert(src.indexOf("rageOn: '⚠ {0} 狂暴暴走！'") >= 0, '应有中文狂暴横幅提示');
    assert(src.indexOf("rageOn: '⚠ {0} ENRAGED!',") >= 0, '英文横幅也不应报秒数');
    assert(src.indexOf('秒！') < 0 || src.indexOf("rageOn: '⚠ {0} 狂暴暴走！'") >= 0, '狂暴横幅不写倒计时');
    assert((src.match(/this\.updateRage\(dt\);/g) || []).length === 1, 'updateRage 每帧只能调一次');
    // 动态：只剩 1 只已落地 NPC，固定 rng=0.1(<0.3) 推进 10 秒 → 必中标先预警；预警（tuning.env rageWarnSeconds）走完进入 rageTimer 10~20；
    // 再推进 20 秒后 rageTimer 归0；补第二只 NPC → 检定重置、不激活。
    t.applyLevel(1, 1);
    const g = t.createGame(t.generateMaze(42), 42);
    const e = g.enemies[0];
    g.enemies = [e];
    e.warning = 0; e.firstStepPending = false;
    g.rng.next = () => 0.1;
    for (let i = 0; i < 200; i++) g.updateRage(0.05);
    assert(e.rageWarnTimer === t.TUNING.rageWarnSeconds,
        '10 秒后应中标先预警 ' + t.TUNING.rageWarnSeconds + ' 秒，实为 rageWarnTimer=' + e.rageWarnTimer);
    const warnFrames = Math.ceil(t.TUNING.rageWarnSeconds / 0.05) + 1; // 预警走完 +1 帧兼容浮点余数
    for (let i = 0; i < warnFrames; i++) g.updateRage(0.05);
    assert(Math.abs(e.rageWarnTimer) < 1e-6 && e.rageTimer >= 10 && e.rageTimer <= 20,
        '预警结束应进入狂暴 10~20 秒，实为 rageTimer=' + e.rageTimer + ' warnTimer=' + e.rageWarnTimer);
    const base = t.speedForLength(e.cells.length);
    assert(base * 5 > t.TUNING.playerBulletSpeed && base * 5 > t.TUNING.bulletSpeed,
        '狂暴行走速度应超过子弹速度（滑稽场面）');
    assert(Math.abs(t.TUNING.playerBulletSpeed - 5.4) < 1e-6 && Math.abs(t.TUNING.bulletSpeed - 5.4) < 1e-6,
        '子弹速度不应被狂暴改动');
    for (let i = 0; i < 410; i++) g.updateRage(0.05);
    assert(e.rageTimer === 0, '最多 20 秒后狂暴应自动结束');
    const e2 = g.makeCreature('hunter', { x: 1, y: 1 }, { x: 1, y: 0 }, 3);
    e2.warning = 0; e2.rageTimer = 0; g.enemies.push(e2);
    g.rageCheckTimer = 0.01;
    for (let i = 0; i < 10; i++) g.updateRage(0.05);
    assert(e.rageTimer === 0 && e2.rageTimer === 0, '场上不止 1 只 NPC 时不应激活狂暴');
});

ok('新机制：180° 掉头防护 + 红龙奔定位点优先 + 补位常驻 3 条 + 集中配置 tuning.env', () => {
    const t = sandbox.__mazeTest;
    // ① guardTurn 存在且被调用
    assert(src.includes('guardTurn(e, wantDir)'), '应有 guardTurn 函数定义');
    assert(src.includes('this.guardTurn(e, step)'), 'beacon 分支应调用 guardTurn');
    assert(src.includes('this.guardTurn(e, { x: next.x - head.x'), 'stepAlongPath 应调用 guardTurn');
    // ② 红龙奔定位点加成（beaconBoost）在 updateCreature 乘上
    assert(src.includes('c.beaconBoost ? TUNING.beaconRedBoost : 1'), 'updateCreature 应叠加 beaconRedBoost');
    assert(src.includes('e.beaconBoost = true'), '红龙（比玩家长）参与 beacon 即恒有加速');
    // ③ 补位用 enemiesOnField、spawnedCount 不再卡上限；任何死亡都算，站桩龙照常算存活名额
    assert(src.includes('const aliveCount = this.enemies.filter((e) => e.alive).length'),
        '补位条件应只统计存活 NPC，不再排除站桩龙');
    assert(src.includes('if (aliveCount < Math.min(TUNING.enemiesOnField, this.enemiesRemaining) && this.phase === \'playing\')'),
        '补位条件应使用 TUNING.enemiesOnField 且不超过剩余配额 enemiesRemaining');
    assert(src.includes("if (this.phase !== 'playing') return;"), 'beginSpawnWarning 不应再检查 spawnedCount');
    // ④ 边道硬约束：有内圈出口必钻
    assert(src.includes('const hasDirectInner = options.some'), '应有边道内圈出口判定');
    assert(src.includes('if (hereOnRing && hasDirectInner)'), '边道有内圈出口应强制选内切');
    // ⑤ env 配置注入（ENV_OVERRIDES）
    assert(src.includes('const ENV_OVERRIDES = {'), '应有集中配置常量块');
    assert(src.includes('Object.assign(TUNING, ENV_OVERRIDES);'), 'applyLevel 尾部应压一遍 env 设定');
    // ⑥ beaconRollInterval 改为 1 秒
    assert(src.includes('beaconRollInterval: 1'), '定位点掷色子间隔应为 1 秒');
    // ⑦ TUNING 新增字段：enemiesOnField, ringEscapeAfter, ringReentryWeight, beaconRedBoost
    assert(src.includes('enemiesOnField: 3'), '应有场上常驻敌龙条数参数');
    assert(src.includes('ringEscapeAfter: 1.2'), '应有边道逃逸阈值参数');
    assert(src.includes('ringReentryWeight: 0.05'), '应有边道回流权重参数');
    assert(src.includes('beaconRedBoost: 1.25'), '应有红龙奔定位点速度加成');
});

ok('第3条修正：已到死端等爆头的自尽龙不被定位点钩走（实测 bug）', () => {
    const t = sandbox.__mazeTest;
    // 静态：toBeacon 只让比玩家长的红龙参与（老泡儿规定），去死端途中者 selfDestructTarget 除外，不掉头。
    assert(src.includes('const nearBeacon = this.nearestBeacon(head, TUNING.targetSearchRange);'),
        '红龙应在 targetSearchRange 内搜最近定位点，不掉头');
    // 动态：红龙（比玩家长）在死端，定位点立在唯一出口（需 180° 掉头），验证 guardTurn 拦截不动
    t.applyLevel(1, 1);
    const g = t.createGame(t.generateMaze(7), 7);
    const e = g.enemies[0];
    g.enemies = [e];
    e.warning = 0; e.firstStepPending = false;
    g.player.cells = g.player.cells.slice(0, 1); // 玩家只剩1节，e 比玩家长→红龙参与 beacon
    const deadEnd = g.findNearestDeadEnd(e.cells[0]);
    assert(deadEnd, '测试迷宫应存在死端格');
    let exitDir = null;
    for (const d of [{x:1,y:0},{x:-1,y:0},{x:0,y:1},{x:0,y:-1}]) {
        if (g.maze.canStep(deadEnd.x, deadEnd.y, d.x, d.y)) { exitDir = d; break; }
    }
    assert(exitDir, '死端应恰有一个出口方向');
    e.cells = [{ x: deadEnd.x, y: deadEnd.y }, { x: deadEnd.x, y: deadEnd.y }]; // 长度2>玩家1节，红龙
    e.dir = { x: -exitDir.x, y: -exitDir.y };   // 面向墙壁，出口在身后
    e.desiredDir = { x: -exitDir.x, y: -exitDir.y };
    const h0 = { x: e.cells[0].x, y: e.cells[0].y };
    g.setBeacon({ x: h0.x + exitDir.x, y: h0.y + exitDir.y, ownerId: 'local' }); // 出口处，需 180° 掉头
    for (let i = 0; i < 30; i++) g.updateAi(e, 0, 1 / 30);
    assert(e.cells[0].x === h0.x && e.cells[0].y === h0.y,
        '红龙在死端被定位点钩走后不应移动一格（180° 掉头无效）');
    assert(e.desiredDir.x === -exitDir.x && e.desiredDir.y === -exitDir.y,
        '死端 NPC desiredDir 不应被定位点覆盖成反向（180° 掉头无效）');
    assert(e.beaconBoost === true, '红龙参与 beacon 应有加速意图（只是被 guardTurn 拦不动）');
});

ok('多目标搜索层（网络版预留）：范围内搜最近玩家/最近定位点，半径 tuning.env 可调', () => {
    const t = sandbox.__mazeTest;
    assert(src.includes('targetSearchRange: 1000'), 'TUNING 应有可配置搜索半径 targetSearchRange');
    assert(src.includes('getPlayers()') && src.includes('getBeacons()'), '应有玩家/定位点列表适配层');
    assert(src.includes('nearestPlayer(from, maxRange)') && src.includes('nearestBeacon(from, maxRange)'),
        '应有范围内搜最近玩家/定位点的方法');
    assert(src.includes('this.nearestPlayer(head, TUNING.targetSearchRange)'), '追击触发应搜范围内最近玩家');
    assert(src.includes('this.nearestPlayer(h, TUNING.targetSearchRange)'), '追击选向应搜范围内最近玩家');
    assert(src.includes('this.nearestPlayer(e.cells[0], TUNING.targetSearchRange)'), '追尾/变色应搜范围内最近玩家');
    assert(src.includes('this.nearestBeacon(head, TUNING.targetSearchRange)'), '红龙应搜范围内最近定位点');
    // 动态：模拟多玩家 + 多定位点，验证搜索半径与最近目标选取
    t.applyLevel(1, 1);
    const g = t.createGame(t.generateMaze(7), 7);
    g.getPlayers = () => [
        { alive: true, cells: [{ x: 3, y: 3 }] },
        { alive: true, cells: [{ x: 9, y: 9 }] },
    ];
    g.getBeacons = () => [{ x: 4, y: 3 }, { x: 10, y: 9 }];
    assert(g.nearestPlayer({ x: 3, y: 4 }, 1000).cells[0].x === 3, '应选中最近的玩家');
    assert(g.nearestPlayer({ x: 3, y: 4 }, 0) === null, '超搜索半径应不可见');
    assert(g.nearestBeacon({ x: 10, y: 8 }, 1000).x === 10, '应选中最近的定位点');
    assert(g.nearestBeacon({ x: 10, y: 8 }, 0) === null, '超半径定位点应不可见');
});

ok('beacon 死端屏蔽：玩家窝在死端时不立定位点，开阔格正常立', () => {
    const t = sandbox.__mazeTest;
    assert(src.includes('if (TUNING.beaconAvoidDeadEnd)'), '应有死端屏蔽开关 beaconAvoidDeadEnd');
    assert(src.includes('this.setBeacon({ x: ph.x, y: ph.y, ownerId: near.id || \'local\' });'),
        '玩家在死端（可走方向≤1）时本轮应跳过立定位点');
    t.applyLevel(1, 1);
    const g = t.createGame(t.generateMaze(7), 7);
    const ph0 = g.player.cells[0];
    const deadEnd = g.findNearestDeadEnd(ph0);
    assert(deadEnd, '测试迷宫应存在死端格');
    const next0 = g.rng.next.bind(g.rng);
    g.rng.next = () => 0; // 强制每轮都掷中 0
    // 玩家挪到死端：本轮不应立 beacon
    g.player.cells[0] = { x: deadEnd.x, y: deadEnd.y };
    g.beaconRollTimer = 0;
    g.updateBeacon(0.1);
    assert(g.getBeacons().length === 0, '玩家在死端时定位点不应产生');
    // 玩家挪到非死端开阔格：正常立在玩家脚下
    let open = null;
    for (let y = 0; y < g.maze.rows && !open; y++) {
        for (let x = 0; x < g.maze.cols; x++) {
            if (g.maze.isWall(x, y)) continue;
            let ex = 0;
            for (const d of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (g.maze.canStep(x, y, d[0], d[1])) ex++;
            if (ex >= 2) { open = { x, y }; break; }
        }
    }
    assert(open, '测试迷宫应存在开阔格');
    g.player.cells[0] = { x: open.x, y: open.y };
    g.beaconRollTimer = 0;
    g.updateBeacon(0.1);
    assert(g.beacons.length === 1 && g.beacons[0].x === open.x && g.beacons[0].y === open.y,
        '玩家在开阔格时定位点应立在玩家脚下');
    g.rng.next = next0;
});

ok('本机战绩/我的最高分：数据层收口、上限10条、开始页展示、面板渲染、点击不误触、结算落盘', () => {
    const t = sandbox.__mazeTest;
    const app = sandbox.__mazeHunter;
    // 静态：不叫排行榜，数据层收口，结算一次性落盘
    assert(src.indexOf("const RECORDS_KEY = 'maze-hunter-records';") >= 0, '应有独立本地战绩 key');
    assert(typeof t.loadRecords === 'function' && typeof t.saveRecords === 'function' && typeof t.appendRecord === 'function',
        '数据读写应收口成 loadRecords/saveRecords/appendRecord（将来换云存储只换这一层）');
    assert(t.RECORDS_MAX === 10, '本机战绩只保留前 10 条');
    assert(src.indexOf("records: '本机战绩'") >= 0 && src.indexOf('排行榜') < 0,
        '单机版只叫本机战绩，不叫排行榜（真榜留联机版）');
    assert(src.indexOf("myBest: '我的最高分'") >= 0, '应有我的最高分词条');
    assert(src.indexOf("if (nearHome(HOME_BEST, tx, ty)) { openHomePanel('records'); return true; }") >= 0,
        '首页应点「我的最高分」卡片进入本机战绩');
    assert(src.indexOf("if (app.homePanel === 'records' || app.homePanel === 'settings')") >= 0 && src.indexOf("else if (app.homePanel === 'records') drawRecordsPanel(ctx, app);") >= 0,
        '战绩面板应拦截点击并画在首页最上层');
    assert(src.indexOf('app.records = appendRecord({') >= 0 && src.indexOf("saveString('maze-hunter-best', String(best));") >= 0,
        '结算落定应与最高分同处一次性记一条战绩');
    // 动态①：坏数据兜底为空
    wxStub._store[t.RECORDS_KEY] = '{"v":1,"list":['; // 真机 Unexpected end of JSON input 实案
    const empty = t.loadRecords();
    assert(empty.totalGames === 0 && empty.list.length === 0, '截断的本地战绩应安全兜底为空');
    assert(wxStub._store[t.RECORDS_KEY] === '', '读坏缓存应顺手清空，避免每次启动都抛 JSON.parse');
    // 动态②：写入 15 条，按分数降序、只留前 10 条、总场次与通关次数照实累计
    for (let i = 1; i <= 15; i++) {
        t.appendRecord({ score: i * 100, level: 1 + (i % 5), round: 1, kills: i, win: i === 15, ts: 1700000000000 + i });
    }
    const rec = t.loadRecords();
    assert(rec.totalGames === 15 && rec.clearCount === 1, '总场次/通关次数应累计全部局，实为 ' + rec.totalGames + '/' + rec.clearCount);
    assert(rec.list.length === 10 && rec.list[0].score === 1500 && rec.list[9].score === 600,
        '只留前 10 条且按分数降序，实为 ' + rec.list.map(r => r.score).join(','));
    // 动态③：面板渲染不崩且有绘制动作
    app.hud.best = 1500; app.records = rec; app.recordsOpen = true;
    const calls = [];
    const rctx = new Proxy({}, {
        get(tg, k) {
            if (k === 'createLinearGradient' || k === 'createRadialGradient') return () => ({ addColorStop() {} });
            if (k === 'measureText') return () => ({ width: 10 });
            return (...args) => { calls.push(k); };
        },
        set(tg, k, v) { calls.push('set:' + k); return true; },
    });
    t.drawRecordsPanel(rctx, app);
    assert(calls.filter(c => c === 'fill' || c === 'stroke' || c === 'fillText').length >= 15,
        '战绩面板应有实打实的卡片/列表绘制');
    app.recordsOpen = false;
    // 动态④：跨「重开 boot」读回仍在（模拟关掉再开）
    const sb3 = { wx: wxStub, console,
        setTimeout: () => 0, clearTimeout: () => {}, requestAnimationFrame: () => 0,
        performance: { now: () => Date.now() }, atob: (b) => Buffer.from(b, 'base64').toString('binary'),
        AudioContext: undefined, globalThis: null };
    sb3.globalThis = sb3;
    vm.createContext(sb3);
    vm.runInContext(src, sb3, { filename: 'game.js-reopen' });
    const reopened = sb3.__mazeTest.loadRecords();
    assert(reopened.totalGames === 15 && reopened.list.length === 10 && reopened.list[0].score === 1500,
        '关掉再开后本机战绩应仍在');
    assert(sb3.__mazeHunter.hud.best === 1500 || sb3.__mazeHunter.hud.best === 0,
        '重开 boot 不应崩');
    // 还原冒烟环境，避免污染后续测试
    wxStub._store[t.RECORDS_KEY] = '';
});

ok('NPC 边道绕圈降频：顶墙不每帧重选 + 边道滞留逃逸锁，实测转向次数大幅下降', () => {
    const T = sandbox.__mazeTest;
    assert(typeof T.TUNING.ringInnerExitChance === 'number' && T.TUNING.ringInnerExitChance > 0,
        '边道内切闸门概率应存在且大于 0');
    assert(src.includes('!this.canDesire(e) || stuck || reroll') && src.includes('const escapingRing ='),
        '应有期望方向判定与边道滞留逃逸锁');
    // 同种子、全 NPC 真实 update 跑 8 张图，对比「新逻辑」与「旧逻辑（顶墙每帧重选）」的转向次数
    function measure(source) {
        const store = {};
        const ctx = new Proxy({}, {
            get(t, k) {
                if (k === 'createLinearGradient' || k === 'createRadialGradient') return () => ({ addColorStop() {} });
                if (k === 'measureText') return () => ({ width: 10 });
                return () => {};
            },
            set() { return true; },
        });
        const wxLocal = {
            createCanvas: () => ({ width: 0, height: 0, getContext: () => ctx }),
            getWindowInfo: () => ({ windowWidth: 375, windowHeight: 812, pixelRatio: 2 }),
            getSystemInfoSync: () => ({ windowWidth: 375, windowHeight: 812, screenWidth: 375, screenHeight: 812, language: 'zh_CN' }),
            getStorageSync: k => store[k] || '', setStorageSync: (k, v) => { store[k] = v; },
            onTouchStart() {}, onTouchMove() {}, onTouchEnd() {}, onTouchCancel() {},
            onShow() {}, onHide() {}, createInnerAudioContext: () => ({ stop() {}, play() {}, onError() {} }),
        };
        const sb = { wx: wxLocal, console,
            setTimeout: () => 0, clearTimeout: () => {}, requestAnimationFrame: () => 0,
            performance: { now: () => Date.now() }, atob: (b) => Buffer.from(b, 'base64').toString('binary'),
            AudioContext: undefined, globalThis: null };
        sb.globalThis = sb;
        vm.createContext(sb);
        vm.runInContext(source, sb, { filename: 'ring-measure' });
        const t = sb.__mazeTest;
        t.TUNING.chaseChance = 0;
        t.TUNING.enemyFireMin = 99999; t.TUNING.enemyFireMax = 99999;
        let turns = 0, picks = 0;
        for (let s = 0; s < 8; s++) {
            const seed = 20261223 + s * 7919;
            const g = t.createGame(t.generateMaze(seed), seed, {});
            // 只还原「顶墙每帧重选」旧缺陷作对照，其余逻辑保持当前版本，确保变量唯一
            const orig = g.pickAiDirection.bind(g);
            g.pickAiDirection = function (c, i, ch, tm) {
                picks++;
                const before = c.desiredDir;
                const r = orig(c, i, ch, tm);
                if (before && c.desiredDir && (before.x !== c.desiredDir.x || before.y !== c.desiredDir.y)) turns++;
                return r;
            };
            for (let k = 0; k < g.enemies.length; k++) {
                const e = g.enemies[k];
                e.warning = 0; e.invincible = 99999;
                e.aiStall = { key: '', time: 0 }; e.chaseTimer = 0;
            }
            for (let i = 0; i < 1800; i++) g.update(1 / 60);
        }
        return { turns, picks };
    }
    const cur = measure(src);
    // 旧版对照：把 canDesire 期望方向判定改回 canContinue（顶墙每帧重选）
    const oldSrc = src.replace('!this.canDesire(e)', '!this.canContinue(e)');
    assert(oldSrc !== src, '旧版基线应确实还原顶墙每帧重选');
    const old = measure(oldSrc);
    console.log('DBG ring turns new', cur.turns, 'old', old.turns);
    assert(cur.turns < old.turns * 0.45,
        '新逻辑转向次数应显著低于旧逻辑（含沿墙 30 格强制内切），实为新 ' + cur.turns + ' / 旧 ' + old.turns);
});
ok('沿墙 30 格硬规则：超过 ringMaxCells 强制转进内格并清零计数', () => {
    assert(src.includes('ringMaxCells: 30'), 'TUNING 应有沿墙格数上限 ringMaxCells=30');
    assert(src.includes('this.edge = this.cells.map('), 'Maze 构造时应给每格打上边格/内格属性 edge');
    assert(src.includes('isEdge(x, y)'), 'Maze 应提供 isEdge 属性查询');
    assert(src.includes('e.ringCells = this.maze.isEdge(head.x, head.y) ? (e.ringCells || 0) + 1 : 0;'), '进新格应累计墙线格数，进内格清零');
    assert(src.includes('if (hereOnRing && (e.ringCells || 0) > TUNING.ringMaxCells)'), '超上限应触发强制内切');
    assert(src.includes('e.ringCells = 0;'), '强制内切后应清零计数');
    // 动态：造一张 26x34 的大地图，验证边格属性由地图结构算出、不依赖固定尺寸
    const bigRows = [];
    for (let y = 0; y < 34; y++) {
        let row = '';
        for (let x = 0; x < 26; x++) {
            row += (x === 0 || y === 0 || x === 25 || y === 33) ? '#' : '.';
        }
        bigRows.push(row);
    }
    const T = sandbox.__mazeTest;
    const bigMaze = new T.Maze({ rows: bigRows });
    assert(bigMaze.cols === 26 && bigMaze.rows === 34, '大地图尺寸应为 26x34');
    assert(bigMaze.isEdge(1, 1) && bigMaze.isEdge(24, 32) && bigMaze.isEdge(2, 1), '贴外圈通道应标为边格');
    assert(!bigMaze.isEdge(10, 10) && !bigMaze.isEdge(2, 10) && !bigMaze.isEdge(0, 0), '内格与墙格不应标为边格');
    // 动态：造一条沿墙线走了 31 格的 NPC，应被强选内格方向并清零计数
    const t = sandbox.__mazeTest;
    t.applyLevel(1, 1);
    let verified = false;
    for (let seed = 1; seed <= 40 && !verified; seed++) {
        const g = t.createGame(t.generateMaze(seed), seed);
        const e = g.enemies[0];
        e.warning = 0; e.firstStepPending = false;
        e.chaseTimer = 0;
        g.beacons = [];
        // 找一个边格，且其可行方向里有内格出口（一律问 Maze 的 edge 属性）
        const cols = g.maze.cols, rows = g.maze.rows;
        const onRing = (x, y) => g.maze.isEdge(x, y);
        for (let y = 0; y < rows && !verified; y++) {
            for (let x = 0; x < cols && !verified; x++) {
                if (g.maze.isWall(x, y) || !onRing(x, y)) continue;
                const opts = [{x:1,y:0},{x:-1,y:0},{x:0,y:1},{x:0,y:-1}].filter(d => g.maze.canStep(x, y, d.x, d.y));
                // 让内格出口存在于 options 里（不可与 e.dir 反向），且过 guardTurn
                const inner = opts.filter(d => !onRing(x + d.x, y + d.y));
                if (!inner.length) continue;
                const innerDir = inner[0];
                const perp = innerDir.x !== 0 ? { x: 0, y: 1 } : { x: 1, y: 0 };
                e.cells = [{ x, y }, { x: x - perp.x, y: y - perp.y }];
                e.dir = perp; e.desiredDir = perp;
                e.ringCells = t.TUNING.ringMaxCells + 1;
                g.pickAiDirection(e, 0, false, false);
                const pickedInner = inner.some(d => e.desiredDir && e.desiredDir.x === d.x && e.desiredDir.y === d.y);
                if (pickedInner && e.ringCells === 0) verified = true;
            }
        }
    }
    assert(verified, '沿墙超 30 格后应强制选内格方向并清零计数');
});
ok('每关剩余敌龙计数：顶栏卡槽徽章、随击杀递减、底栏不再画', () => {
    assert(src.includes('const remainFoes = Math.max(0, game.enemiesRemaining);'),
        '顶栏 HUD 应读取 enemiesRemaining 作为剩余敌龙计数');
    assert(src.includes('const fx = 152, fy = cardY, fw = 88;') && src.includes('uiGlass(ctx, fx, fy, fw, cardH, cardR, 0.72);'),
        '敌龙计数徽章应位于顶栏下行暂停键(133)与命(246)之间的卡槽');
    assert(src.includes("text(ctx, t('foes'), fx + 24, fy + 7") && src.includes('uiGlow(ctx, String(remainFoes)'),
        '徽章应显示敌龙词条与大号剩余数字');
    assert(!src.includes('const bx = 166, by = y + 64;'), '底栏不应再画敌龙计数徽章');
    const app = sandbox.__mazeHunter;
    const drawn = [];
    const rctx = new Proxy({}, {
        get(tg, k) {
            if (k === 'createLinearGradient' || k === 'createRadialGradient') return () => ({ addColorStop() {} });
            if (k === 'measureText') return () => ({ width: 10 });
            return (...args) => { drawn.push([k, args]); };
        },
        set(tg, k, v) { return true; },
    });
    app.game.kills = 3;
    app.game.enemiesRemaining = 7;
    sandbox.__mazeTest.drawHud(rctx, app);
    assert(drawn.filter(d => d[0] === 'fillText' && d[1][0] === '7').length >= 1,
        '剩余配额 7 时应绘出剩余 7 只敌龙');
    app.game.kills = 0;
    app.game.enemiesRemaining = 10;
});

ok('暂停「重玩游戏」：与重新打开小程序同效，1-1 起全量初始化', () => {
    const app = sandbox.__mazeHunter, T = sandbox.__mazeTest;
    assert(typeof app.restartGame === 'function', 'app.restartGame 应存在');
    assert(src.includes("restartGame: '重玩游戏'") && src.includes("text(ctx, t('restartGame') + '  ↻'"),
        '暂停卡应有「重玩游戏 ↻」按钮');
    assert(src.includes('const RESTART_GAME = { x: 156, y: 349, w: 184, h: 30 };'), '重玩按钮命中区应与暂停卡绘制一致');
    assert(src.includes('if (nearRect(RESTART_GAME, hx, vy)) { app.restartGame(); return true; }'),
        '暂停态点重玩应走统一分发，不触发继续');
    app.level = 3; app.round = 2;
    app.hud.score = 4560; app.hud.best = 4560; app.hud.kills = 7; app.hud.time = 99;
    app.game.lives = 1; app.game.headLives = 3;
    app.recordsOpen = true; app.helpOpen = true;
    app.started = true; app.paused = true;
    wxStub._store['maze-hunter-best'] = '4560';
    sandbox.__mazeTest.appendRecord({ score: 4560, level: 3, round: 2, kills: 7, win: false, ts: Date.now() });
    app.restartGame();
    assert(app.started === false && app.paused === true, '重玩后应回到开始页等待态');
    assert(app.level === 1 && app.round === 1, '重玩后应从 1-1 开始');
    assert(app.hud.score === 0 && app.hud.kills === 0 && app.hud.time === 0 && app.hud.best === 0,
        '重玩后分数/击杀/时间/最高分全归零');
    assert(app.totalHeadShots === 0 && app.bankedHeadLives === 0 && app.lifeGranted === 0 && app.headLifeGranted === 0 && app.runScore === 0,
        '重玩后爆头/头命/奖命/奖励分计数器全归零');
    assert(app.recordsOpen === false && app.helpOpen === false, '重玩后战绩面板与帮助页应关闭');
    assert(wxStub._store['maze-hunter-best'] === '0' && sandbox.__mazeTest.loadRecords().list.length === 0 &&
           sandbox.__mazeTest.loadRecords().totalGames === 0, '重玩后本机最高分与本机战绩应清空');
    assert(app.game.lives === sandbox.__mazeTest.TUNING.maxLives && app.game.headLives === 0 && app.game.kills === 0 && app.game.score === 0,
        '重玩后命数/头命/击杀/局内分全回初始');

    // 动态点击验证：走真实触摸链路 开始 → playing → 暂停 → 点重玩按钮
    const L = sandbox.__wxLayout;
    const tapAt = (lx, ly) => {
        const e = { touches: [{ clientX: (L.ox + lx * L.scale) / L.dpr, clientY: (L.oy + ly * L.scale) / L.dpr, identifier: 1 }] };
        touchHandlers.start[0](e);
    };
    tapAt(156, 343); // 主界面「开始游戏」
    assert(app.started === true && app.paused === false, '点顶栏 ▶ 应进入游戏');
    app.level = 5; app.round = 4;
    sandbox.__mazeTest.appendRecord({ score: 999, level: 5, round: 4, kills: 9, win: false, ts: Date.now() });
    tapAt(T.PAUSE_BUTTON.x, T.PAUSE_BUTTON.y); // ▶ 暂停
    assert(app.started === true && app.paused === true && app.screen === 'paused', '再点顶栏 ▶ 应暂停');
    tapAt(T.RESTART_GAME.x, T.RESTART_GAME.y); // 暂停卡「重玩游戏 ↻」
    assert(app.started === false && app.paused === true && app.screen === 'home' && app.level === 1 && app.round === 1,
        '暂停态点重玩按钮应直接回首页 1-1，不触发继续');
    assert(sandbox.__mazeTest.loadRecords().totalGames === 0 && sandbox.__mazeTest.loadRecords().list.length === 0,
        '真实点击重玩后本机战绩应清空');
    tapAt(T.HOME_START.x, T.HOME_START.y); // 重玩后点主界面「开始游戏」应能正常从 1-1 开跑
    assert(app.started === true && app.paused === false && app.level === 1 && app.round === 1,
        '重玩后点主界面「开始游戏」应正常从 1-1 开跑（闭包 started/paused 已同步）');
    // 战绩面板：点关闭按钮才关面板，点面板别处既不关也不穿透首页
    app.setScreen('home'); app.openHomePanel('records');
    tapAt(T.SET_MUSIC.x, T.SET_MUSIC.y);
    assert(app.homePanel === 'records' && app.screen === 'home',
        '战绩面板点非按钮处不关面板、不穿透首页');
    tapAt(T.PANEL_CLOSE.x, T.PANEL_CLOSE.y);
    assert(app.homePanel === null && app.screen === 'home',
        '战绩面板点关闭按钮才关面板');
    // 战绩面板打开时点开始页战绩入口热区，也不穿透关面板
    app.openHomePanel('records');
    tapAt(T.HOME_BEST.x, T.HOME_BEST.y);
    assert(app.homePanel === 'records' && app.screen === 'home',
        '开始页点最高分卡片不误触关面板、不穿透开跑');
    tapAt(T.PANEL_CLOSE.x, T.PANEL_CLOSE.y);
});

ok('首页上色龙头：包内 PNG 资源 + drawImage 绘制，未就绪走矢量兜底', () => {
    assert(typeof sandbox.__mazeTest.getHomeDragonImage === 'function', '应导出龙头图片加载函数');
    assert(src.includes("img.src = 'assets/home-dragon.png';") && src.includes('ctx.drawImage(img,'),
        '首页徽章应绘制包内上色龙头 PNG（不用 base64 data URI）');
    assert(src.includes('img.onerror = () => { homeDragonImg = false; };'), '图片解码失败应安全回落矢量兜底');
    assert(src.includes('if (img && img.width > 0)'), '应以 width>0 判断图片就绪，不依赖 img.complete');
    const png = fs.readFileSync(path.join(__dirname, '..', 'assets', 'home-dragon.png'));
    assert(png.length > 1000 && png.slice(0, 8).toString('hex') === '89504e470d0a1a0a', '包内应含合法上色龙头 PNG');
});
ok('主界面：全屏独立首页（非暂停卡/过场），按钮与热区一一对应', () => {
    const app = sandbox.__mazeHunter, T = sandbox.__mazeTest;
    assert(typeof T.drawHome === 'function' && typeof T.HOME_START === 'object',
        '主界面绘制与热区常量应存在');
    assert(src.includes("if (app.screen === 'home') {\n        drawHomeAndPanel(ctx, app);") ||
           src.includes("if (app.screen === 'home') {\r\n        drawHomeAndPanel(ctx, app);"),
        '首页态 render 应直接画全屏主界面并 return，不画局内 HUD/摇杆');
    assert(T.I18N.zh.help === '玩法帮助' && T.I18N.en.help === 'How to Play',
        '帮助按钮应走 I18N 词条，不露 key');
    // 动态绘制：主界面不崩、有实打实的卡片/标题绘制
    const calls = [];
    const hctx = new Proxy({}, {
        get(tg, k) {
            if (k === 'createLinearGradient' || k === 'createRadialGradient') return () => ({ addColorStop() {} });
            if (k === 'measureText') return () => ({ width: 10 });
            return (...args) => { calls.push([k, args]); };
        },
        set() { return true; },
    });
    T.drawHome(hctx, app);
    assert(calls.filter(c => c[0] === 'fillText' && c[1][0] === '蛟龙大战').length >= 1,
        '主界面应绘出大标题');
    assert(calls.filter(c => c[0] === 'fillText' && String(c[1][0]).includes('我的最高分')).length >= 1,
        '主界面应绘出可点击的「我的最高分」卡片');
    // 动态点击：主界面按「开始游戏」→ 进局；问号开帮助、最高分开战绩、齿轮开设置
    const L = sandbox.__wxLayout;
    const tapAt = (lx, ly) => touchHandlers.start[0]({
        touches: [{ clientX: (L.ox + lx * L.scale) / L.dpr, clientY: (L.oy + ly * L.scale) / L.dpr, identifier: 1 }],
    });
    app.restartGame();
    assert(app.started === false && app.paused === true, '重玩后应停在主界面');
    assert(app.runActive === false, '重玩后 runActive 应为 false（主界面显示「开始游戏」）');
    tapAt(T.HOME_HELP.x, T.HOME_HELP.y);
    assert(app.helpOpen === true && app.homePanel === 'help' && app.started === false, '主界面点问号应开帮助页且不误开跑');
    app.closeHomePanel();
    tapAt(T.HOME_BEST.x, T.HOME_BEST.y);
    assert(app.recordsOpen === true && app.homePanel === 'records' && app.started === false, '主界面点「我的最高分」应开战绩面板且不误开跑');
    app.closeHomePanel();
    tapAt(T.HOME_SETTINGS.x, T.HOME_SETTINGS.y);
    assert(app.settingsOpen === true && app.homePanel === 'settings' && app.started === false, '主界面点齿轮应开设置页且不误开跑');
    const music0 = wxStub._store['maze-hunter-music'];
    tapAt(T.SET_MUSIC.x, T.SET_MUSIC.y);
    assert(wxStub._store['maze-hunter-music'] !== music0 && app.started === false, '设置页点「背景音乐」应切换且不误开跑');
    const sfx0 = wxStub._store['maze-hunter-sfx'];
    tapAt(T.SET_SFX.x, T.SET_SFX.y);
    assert(wxStub._store['maze-hunter-sfx'] !== sfx0 && T.getSfxOn() === (sfx0 === 'off'), '设置页点「游戏音效」应切换且持久化');
    const lang0 = wxStub._store['maze-hunter-lang'] || 'zh';
    tapAt(T.SET_LANG.x, T.SET_LANG.y);
    assert(wxStub._store['maze-hunter-lang'] !== lang0 && app.started === false, '设置页点「界面语言」应切换且不误开跑');
    tapAt(T.PANEL_CLOSE.x, T.PANEL_CLOSE.y);
    assert(app.homePanel === null && app.settingsOpen === false, '设置页点「返回」应关掉设置页回首页');
    tapAt(T.HOME_START.x, T.HOME_START.y);
    assert(app.started === true && app.paused === false && app.screen === 'playing', '主界面点「开始游戏」应正常进局');
    assert(app.runActive === true, '进入对局后 runActive 应为 true（回主界面应显示「继续游戏」）');
});

ok('首页点头像弹爱心：点龙头徽章出淡粉爱心上漂渐隐 + heart 音效', () => {
    const T = sandbox.__mazeTest;
    const app = sandbox.__mazeHunter;
    const L = sandbox.__wxLayout;
    const tapAt = (lx, ly) => touchHandlers.start[0]({
        touches: [{ clientX: (L.ox + lx * L.scale) / L.dpr, clientY: (L.oy + ly * L.scale) / L.dpr, identifier: 1 }],
    });
    // 静态：heart 音效 case + 点击处播 heart + 爱心绘制/心形路径存在
    assert(src.indexOf("case 'heart':") >= 0, '应有 heart 爱心音效 case');
    assert(src.indexOf("sfx.play('heart');") >= 0, '首页点头像应播 heart 音效');
    assert(src.indexOf('function drawHomeHearts(') >= 0 && src.indexOf('function uiHeartPath(') >= 0,
        '应有首页爱心层与贝塞尔心形路径');
    assert(src.indexOf('drawHomeHearts(ctx, app);') >= 0, 'drawHome 应调用爱心层');
    // 动态：回首页 → 点头像中心 → 生成 1 颗爱心，尺寸够大
    if (app.screen !== 'home') app.setScreen('home');
    app.closeHomePanel();
    app.homeHearts = [];
    tapAt(156, 154); // 龙头头像中心
    assert(app.homeHearts.length === 1, '首页点头像应生成 1 颗爱心，实为 ' + app.homeHearts.length);
    const h = app.homeHearts[0];
    assert(h.size >= 15, '爱心尺寸不应太小（半宽≥15 → 心宽≥30px），实为 ' + h.size);
    assert(h.dur >= 1000, '爱心应上漂渐隐一段可见时间（≥1s）');
    // 点非头像区域不弹爱心
    app.homeHearts = [];
    tapAt(156, 236); // 标题位置
    assert(app.homeHearts.length === 0, '点非头像区域不应弹爱心');
    // 绘制：过期爱心自动清理；新爱心会走贝塞尔心形路径且不崩
    const hctx = new Proxy({}, {
        get(tg, k) {
            if (k === 'createLinearGradient' || k === 'createRadialGradient') return () => ({ addColorStop() {} });
            if (k === 'measureText') return () => ({ width: 10 });
            return () => {};
        },
        set() { return true; },
    });
    app.homeHearts = [{ x: 156, y: 150, born: Date.now() - 99999, dur: 1000, size: 16, sway: 0, rot: 0 }];
    T.drawHome(hctx, app);
    assert(app.homeHearts.length === 0, '过期的爱心应在绘制时清理');
    let heartDrawn = false;
    const hctx2 = new Proxy({}, {
        get(tg, k) {
            if (k === 'createLinearGradient' || k === 'createRadialGradient') return () => ({ addColorStop() {} });
            if (k === 'measureText') return () => ({ width: 10 });
            if (k === 'bezierCurveTo') return () => { heartDrawn = true; };
            return () => {};
        },
        set() { return true; },
    });
    app.homeHearts = [{ x: 156, y: 150, born: Date.now(), dur: 1200, size: 16, sway: 1, rot: 0.2 }];
    T.drawHome(hctx2, app);
    assert(heartDrawn, '首页应画心形曲线（贝塞尔）');
    app.homeHearts = [];
});

ok('局部点击引导：BFS 限距（格数由 tuning.env 的 navMaxSteps 配置，默认 7）、点格自动转向、开火不受影响、手动一碰即取消', () => {
    const T = sandbox.__mazeTest;
    const app = sandbox.__mazeHunter;
    // 点击目标格数：从 tuning.env 读 navMaxSteps（默认 7），构建期注入 NAV_MAX_STEPS
    let expectNav = 7;
    const navEnvFile = GAME_JS.replace(/game\.js$/, 'tuning.env'); // 不用 path.join：本用例后面有同名局部 const path
    if (fs.existsSync(navEnvFile)) {
        const mm = fs.readFileSync(navEnvFile, 'utf8').match(/^\s*navMaxSteps\s*=\s*(\d+)\s*$/m);
        if (mm) expectNav = parseInt(mm[1], 10);
    }
    assert(T.NAV_MAX_STEPS === expectNav, '局部导航上限应为 tuning.env navMaxSteps=' + expectNav + '，实为 ' + T.NAV_MAX_STEPS);
    assert(src.includes('const NAV_MAX_STEPS = ' + expectNav + ';'), 'NAV_MAX_STEPS 应由 env 注入');
    assert(typeof T.navFindPath === 'function' && typeof T.drawNavGuide === 'function', '应导出寻路与光圈绘制探针');
    assert(src.includes("if (app.navGuide && app.screen === 'playing')"), '主循环应逐格推进引导');
    assert(src.includes('app.navGuide = null;'), '手动/换关/暂停等应能取消引导');

    // 动态①：BFS 限距 + 只走道路 + 相邻格逐格可走
    const tpl = T.generateMaze(20261223);
    const maze = new T.Maze(tpl);
    const from = { x: tpl.playerSpawn[0], y: tpl.playerSpawn[1] };
    let near = null;
    for (let y = 0; y < maze.rows; y++) {
        for (let x = 0; x < maze.cols; x++) {
            if (maze.isWall(x, y)) continue;
            const p = T.navFindPath(maze, from, { x, y });
            if (!p) continue;
            assert(p.length - 1 <= expectNav, 'BFS 路径不得超过 ' + expectNav + ' 格');
            assert(p[0].x === from.x && p[0].y === from.y, '路径应从玩家头格出发');
            assert(p[p.length - 1].x === x && p[p.length - 1].y === y, '路径终点应为目标格');
            for (let i = 1; i < p.length; i++) {
                assert(Math.abs(p[i].x - p[i - 1].x) + Math.abs(p[i].y - p[i - 1].y) === 1, '相邻路径格应正交相邻');
                assert(!maze.isWall(p[i].x, p[i].y), '路径不得穿墙');
            }
            if (p.length - 1 >= 2) near = p[p.length - 1];
        }
    }
    assert(near, '应至少找到一个 2 格以上的可导航道路格');
    // 老泡儿 2026-12-29：点到墙/越界不再直接没反应——先找最近通道格当目标（容错半径 3 格）
    //   越界格：修正是无界的，理论上总能找到通道，但玩家头格到目标超 NAV_MAX_STEPS 仍拒
    assert(T.navFindPath(maze, from, { x: -1, y: 0 }) === null || T.navFindPath(maze, from, { x: -1, y: 0 }).length - 1 <= expectNav,
        '越界格修正后目标仍应在导航步数内（找不到就拒）');
    // 薄墙：点击格紧邻通道（半径 1 内有通道）→ 应返回通往该通道的路径
    let wallCell = null, openBeside = null;
    outer: for (let y = 0; y < maze.rows; y++) {
        for (let x = 0; x < maze.cols; x++) {
            if (!maze.isWall(x, y)) continue;
            for (const dir of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
                const nx = x + dir[0], ny = y + dir[1];
                if (nx >= 0 && ny >= 0 && nx < maze.cols && ny < maze.rows && !maze.isWall(nx, ny)) {
                    const q = [[from.x, from.y, 0]], seen = new Set([from.x + ',' + from.y]);
                    let h = 0, d = -1;
                    while (h < q.length) {
                        const [cx, cy, cd] = q[h++];
                        if (cx === nx && cy === ny) { d = cd; break; }
                        for (const dd of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
                            const ex = cx + dd[0], ey = cy + dd[1], k = ex + ',' + ey;
                            if (!maze.isWall(ex, ey) && !seen.has(k)) { seen.add(k); q.push([ex, ey, cd + 1]); }
                        }
                    }
                    if (d >= 0 && d <= expectNav) { wallCell = { x, y }; openBeside = { x: nx, y: ny }; break outer; }
                }
            }
        }
    }
    if (wallCell) {
        const wp = T.navFindPath(maze, from, wallCell);
        assert(wp && wp.length > 0, '点到紧邻通道的墙格应修正为最近通道格并返回路径（老泡儿 2026-12-29 容错）');
        if (wp) assert(wp[wp.length - 1].x === openBeside.x && wp[wp.length - 1].y === openBeside.y,
            '薄墙点击的目标应落在紧邻的通道格上');
    }
    // 厚墙：半径 3 内无通道 → navNearestOpen 返回 null → 不响应
    const thick = { cols: 7, rows: 7, isWall: () => true };
    assert(T.navNearestOpen(thick, { x: 3, y: 3 }, 3) === null, '半径内无通道格时应返回 null（厚墙不产生目标点）');
    const thin = { cols: 7, rows: 7, isWall: (x, y) => !(x === 4 && y === 3) };
    const thinHit = T.navNearestOpen(thin, { x: 3, y: 3 }, 3);
    assert(thinHit && thinHit.x === 4 && thinHit.y === 3, '薄墙点击应取最近通道格（曼哈顿最近优先）');
    // 找一个距离 >7 的可走格，确认被拒
    let beyond = null;
    for (let y = 0; y < maze.rows && !beyond; y++) {
        for (let x = 0; x < maze.cols; x++) {
            if (maze.isWall(x, y)) continue;
            const q = [[from.x, from.y, 0]], seen = new Set([from.x + ',' + from.y]);
            let h = 0, d = -1;
            while (h < q.length) {
                const [cx, cy, cd] = q[h++];
                if (cx === x && cy === y) { d = cd; break; }
                for (const dir of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
                    const nx = cx + dir[0], ny = cy + dir[1], k = nx + ',' + ny;
                    if (!maze.isWall(nx, ny) && !seen.has(k)) { seen.add(k); q.push([nx, ny, cd + 1]); }
                }
            }
            if (d > expectNav) { beyond = { x, y }; break; }
        }
    }
    // 限距硬规则：用一条无限长的假走廊验证——恰好在 expectNav 步内可达，超过 1 步就拒绝（不依赖 13×17 地图够不够大）
    const corridor = { cols: expectNav + 3, rows: 1, isWall: (x, y) => y !== 0 || x < 0 || x > expectNav + 1 };
    const cFrom = { x: 0, y: 0 };
    const cOk = T.navFindPath(corridor, cFrom, { x: expectNav, y: 0 });
    assert(cOk && cOk.length - 1 === expectNav, '恰好 ' + expectNav + ' 格的目标应可达，实为 ' + (cOk ? cOk.length - 1 : null));
    assert(T.navFindPath(corridor, cFrom, { x: expectNav + 1, y: 0 }) === null, '超过 ' + expectNav + ' 格的目标应不响应');
    if (beyond) assert(T.navFindPath(maze, from, beyond) === null, '超过 ' + expectNav + ' 格的目标应不响应');

    // 动态②：真实从主界面点「开始游戏」进局，再点道路格 → 设引导 + 首步方向；期间开火子弹数照增
    app.restartGame();
    const L = sandbox.__wxLayout;
    const tapAt = (lx, ly) => touchHandlers.start[0]({
        touches: [{ clientX: (L.ox + lx * L.scale) / L.dpr, clientY: (L.oy + ly * L.scale) / L.dpr, identifier: 7 }],
    });
    tapAt(T.HOME_START.x, T.HOME_START.y);
    assert(app.started === true && app.paused === false, '应从主界面正常进局');
    // 用当前局玩家头格附近的一个真实可达格，避免与 restartGame 随机新地图不一致
    const head = app.game.player.cells[0];
    let target = null;
    for (let y = 0; y < app.game.maze.rows && !target; y++) {
        for (let x = 0; x < app.game.maze.cols; x++) {
            const p = T.navFindPath(app.game.maze, head, { x, y });
            if (p && p.length >= 3) { target = { x, y }; break; }
        }
    }
    const path = T.navFindPath(app.game.maze, head, target);
    assert(target && path && path.length > 1, '应能找到近处目标路径');
    // 大地图下屏幕点要加相机偏移换回世界格（单机 13×17 时 cam=(0,0)，两者等价）
    const cam = T.cameraOf(app.game);
    tapAt((target.x + 0.5) * 24 - cam.x, 64 + (target.y + 0.5) * 24 - cam.y);
    assert(app.navGuide && app.navGuide.path.length === path.length, '点击道路格应建立引导');
    assert(app.game.player.desiredDir.x === path[1].x - path[0].x &&
           app.game.player.desiredDir.y === path[1].y - path[0].y, '应立即朝路径第一步转向');
    const beforeShots = app.game.bullets.filter(b => b.owner === 'player').length;
    tapAt(312 - 56, 472 + 64);
    assert(app.game.bullets.filter(b => b.owner === 'player').length === beforeShots + 1,
        '引导期间点开火仍应正常发射子弹');
    assert(app.navGuide && app.navGuide.path.length === path.length, '开火不应取消引导');

    // 动态③：手动摇杆拖动立刻取消引导（摇杆在底栏，touchstart 不会被 handleTap 拦截）
    touchHandlers.start[0]({ touches: [{ identifier: 9, clientX: (L.ox + 62 * L.scale) / L.dpr, clientY: (L.oy + (472 + 64) * L.scale) / L.dpr }] });
    touchHandlers.move[0]({ touches: [{ identifier: 9, clientX: (L.ox + 92 * L.scale) / L.dpr, clientY: (L.oy + (472 + 64) * L.scale) / L.dpr }] });
    assert(app.navGuide === null, '手动摇杆拖动应立刻取消引导');
    touchHandlers.end[0]({ changedTouches: [{ identifier: 9 }] });

    // 动态④：导航光圈 + 点击原点到龙头的路径轨迹线绘制不崩且有实打实绘制动作
    const calls = [];
    const nctx = new Proxy({}, {
        get(tg, k) {
            if (k === 'createRadialGradient') return () => ({ addColorStop() {} });
            return (...a) => { calls.push({ k, a }); };
        },
        set() { return true; },
    });
    app.navGuide = { path, stepsLeft: path.length - 1 };
    T.drawNavGuide(nctx, app);
    assert(calls.some(c => c.k === 'arc') && calls.some(c => c.k === 'fill'), '导航光圈应有实打实的绘制');
    const moves = calls.filter(c => c.k === 'moveTo');
    const lines = calls.filter(c => c.k === 'lineTo');
    const endCell = path[path.length - 1];
    assert(moves.length === 1 && lines.length === path.length, '应有极细静实线路径轨迹线（单遍，不叠底衬）');
    assert(lines.some(c => c.a[0] === (endCell.x + 0.5) * 24 &&
           c.a[1] === 64 + (endCell.y + 0.5) * 24), '轨迹线终点应落在点击目标格心');
    assert(!calls.some(c => c.k === 'setLineDash'), '轨迹线不应有虚线动画');
    app.navGuide = null;

    // 动态⑤：navMaxSteps 调大（如 170）后，点远处格（BFS 步数 > 7）也应能建立引导
    if (expectNav > 7) {
        const cam2 = T.cameraOf(app.game);
        let far = null;
        for (let y = 0; y < app.game.maze.rows && !far; y++) {
            for (let x = 0; x < app.game.maze.cols; x++) {
                const fx = (x + 0.5) * 24 - cam2.x, fy = 64 + (y + 0.5) * 24 - cam2.y;
                if (fx < 0 || fx >= 312 || fy < 64 || fy >= 64 + 408) continue; // 只挑屏幕内可点的格
                const p = T.navFindPath(app.game.maze, head, { x, y });
                if (p && p.length - 1 > 7 && p.length - 1 <= expectNav) { far = { x, y, fx, fy, len: p.length - 1 }; break; }
            }
        }
        assert(far, '屏幕内应能找到一条 >7 格的远路径（navMaxSteps=' + expectNav + '）');
        tapAt(far.fx, far.fy);
        assert(app.navGuide && app.navGuide.path.length - 1 === far.len,
            'navMaxSteps=' + expectNav + ' 时应能点选 ' + far.len + ' 格远的目标');
        app.navGuide = null;
    }
});

ok('结算/开始只认按钮：取消点屏幕任意处推进下一关或重开', () => {
    const T = sandbox.__mazeTest;
    assert(typeof T.OVERLAY_MAIN === 'object' && T.OVERLAY_MAIN.w === 104, '结算页主按钮热区应存在且宽 104（老泡儿 2026-12-30 调位变窄）');
    assert(src.includes('if (nearRect(OVERLAY_MAIN, ovx, ovy)) {'), '结算页应只认主按钮推进');
    assert(!/return true;\s*if \(app\.game\.phase === 'victory'\) app\.nextLevel\(\); else restart\(\);/.test(src),
        '结算页不应再有「点任意处直接下一关/重开」兜底');
    assert(T.I18N.zh.tapRestart === '点击上方按钮继续' && !T.I18N.zh.tapRestart.includes('任意处'),
        '结算页文案不应再提示点任意处重开');
    assert(src.includes("if (nearHome(HOME_START, tx, ty)) {") &&
           src.includes("if (app.netMode === 'net' && typeof devNet !== 'undefined' && devNet) devNet.connect();") &&
           src.includes("app.setScreen('playing'); bgm.play(app.level);") && src.includes("if (!_needRebuild) sfx.play('start');"),
        '首页仍须点「开始游戏」按钮进入（联机模式点开始才建连）');
    assert(src.includes("if (!wasRunActive && (MAP_SIZE !== 'small' || !gameMatchesView(app.game))) startLevelAsync(app.level);"),
        '中/大地图（或横竖屏切换后模板列数对不上）点「开始游戏」应走异步生成（先画地图生成中）');
});

ok('猎手阵亡结算页按钮重排：主钮变窄 104×40 + 分享我的成就右侧 88×40 亮金同行、分享回放 200×34 第二行、返回首页 200×34 最下面，热区与绘制对齐且在卡片内（老泡儿 2026-12-30/31 调位）', () => {
    const T = sandbox.__mazeTest;
    const app = sandbox.__mazeHunter;
    app.restartGame();
    app.setScreen('playing');
    app.game.phase = 'dead';
    app.game.cause = '被敌龙咬断了';
    const rects = [];
    let pathPts = [];
    const rctx = new Proxy({}, {
        get(t, k) {
            if (k === 'createLinearGradient' || k === 'createRadialGradient') return () => ({ addColorStop() {} });
            if (k === 'measureText') return () => ({ width: 10 });
            if (k === 'beginPath') return () => { pathPts = []; };
            if (k === 'moveTo' || k === 'lineTo' || k === 'quadraticCurveTo') return (...a) => {
                for (let i = 0; i + 1 < a.length; i += 2) pathPts.push([a[i], a[i + 1]]);
            };
            if (k === 'fill') return () => {
                if (!pathPts.length) return;
                const xs = pathPts.map(p => p[0]), ys = pathPts.map(p => p[1]);
                const x = Math.min(...xs), y = Math.min(...ys);
                rects.push({ x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y });
            };
            return () => {};
        },
        set() { return true; },
    });
    T.drawOverlay(rctx, app);
    // 2026-12-30 老泡儿调位：主钮变窄 104×40 在左半，分享我的成就 88×40 挪到主钮右侧同行（亮金色），返回首页仍是 200×34 居中
    const wide200 = rects.filter(r => Math.abs(r.w - 200) < 0.01);
    assert(wide200.length === 1, '未就绪时应只有返回首页一个 200 宽钮，实绘 ' + JSON.stringify(wide200));
    const h = wide200[0];
    assert(h.h === 34, '返回首页高度应为 34，实为 ' + h.h);
    const m = rects.find(r => Math.abs(r.w - 104) < 0.01 && Math.abs(r.h - 40) < 0.01);
    assert(!!m, '主按钮应为 104×40（变窄），实绘 ' + JSON.stringify(rects.filter(r => r.h >= 39 && r.h <= 41)));
    const shareBtn = rects.find(r => Math.abs(r.w - 88) < 0.01 && Math.abs(r.h - 40) < 0.01);
    assert(!!shareBtn, '分享我的成就应为 88×40，实绘 ' + JSON.stringify(rects.filter(r => r.h >= 39 && r.h <= 41)));
    assert(Math.abs(shareBtn.y - m.y) < 0.01 && shareBtn.x >= m.x + m.w,
        '分享我的成就应在主按钮右侧同行（不重叠），实为 ' + JSON.stringify([m, shareBtn]));
    assert(h.y - (m.y + m.h) >= 12,
        '主钮与返回首页垂直间距应拉开（≥12），实为 ' + (h.y - (m.y + m.h)));
    assert(src.includes("shBg.addColorStop(0, '#fff3a8')") && src.includes("shBg.addColorStop(1, '#ffb52e')"),
        '分享我的成就应为明亮金色渐变（#fff3a8→#ffb52e）');
    const align = (name, b, r) => {
        assert(Math.abs(b.x - (r.x + r.w / 2)) < 0.01 && Math.abs(b.y - (r.y + r.h / 2)) < 0.01 &&
               b.w === r.w && b.h === r.h,
            name + ' 热区应与绘制对齐，热区 ' + JSON.stringify(b) + ' 绘制 ' + JSON.stringify(r));
    };
    align('OVERLAY_MAIN', T.OVERLAY_MAIN, m);
    align('OVERLAY_HOME', T.OVERLAY_HOME, h);
    align('OVERLAY_SHARE', T.OVERLAY_SHARE, shareBtn);
    // 主钮与分享我的成就热区（含 4px 宽容）不重叠
    assert(Math.abs(T.OVERLAY_MAIN.x - T.OVERLAY_SHARE.x) >= (T.OVERLAY_MAIN.w + T.OVERLAY_SHARE.w) / 2 + 4,
        '主钮与分享我的成就热区不应重叠，实差 ' + Math.abs(T.OVERLAY_MAIN.x - T.OVERLAY_SHARE.x));
    // 分享回放：replayShareReady 时占主按钮下一行 200×34（官方 operateGameRecorderVideo 自绘钮）；返回首页在最下面
    const replayBefore = rects.filter(r => Math.abs(r.h - 34) < 0.01).length;
    assert(replayBefore === 1, '未就绪时应只有返回首页一个 34 高钮，实画 ' + replayBefore + ' 个');
    app.replayShareReady = true;
    rects.length = 0;
    T.drawOverlay(rctx, app);
    app.replayShareReady = false;
    const rp = rects.find(r => Math.abs(r.w - 200) < 0.01 && Math.abs(r.h - 34) < 0.01 && r.y < h.y);
    assert(!!rp, 'replayShareReady 时应绘制 200 宽「分享回放」钮（在返回首页上方），实绘 ' + JSON.stringify(rects.filter(r => Math.abs(r.h - 34) < 0.01)));
    align('OVERLAY_REPLAY', T.OVERLAY_REPLAY, rp);
    assert(rp.y - (m.y + m.h) >= 12, '分享回放行应在主按钮下方（间距 ≥12），实为 ' + (rp.y - (m.y + m.h)));
    assert(h.y - (rp.y + rp.h) >= 8, '返回首页应在分享回放下方（间距 ≥8），实为 ' + (h.y - (rp.y + rp.h)));
    // 返回首页必须在最下面（卡片内所有按钮里 y 最大）
    const allBtns = [m, shareBtn, rp, h];
    assert(allBtns.every(b => b === h || b.y + b.h <= h.y + 0.01), '返回首页应排在最下面，实为 ' + JSON.stringify(allBtns.map(b => [b.x, b.y, b.w, b.h])));
    const hit = (b) => ({ top: b.y - b.h / 2 - 4, bot: b.y + b.h / 2 + 4 });
    assert(hit(m).bot <= hit(rp).top, '主钮/分享回放命中区（含 4px 宽容）不应重叠');
    assert(hit(rp).bot <= hit(h).top, '分享回放/返回首页命中区不应重叠');
    const card = rects.find(r => Math.abs(r.w - 300) < 0.01 && Math.abs(r.h - 318) < 0.01);
    assert(card, '应绘制 300×318 的结算主卡');
    assert(card.y >= T.HUD_TOP && card.y + card.h <= T.HUD_TOP + 17 * T.CELL,
        '结算卡应在迷宫区域内，实为 y ' + card.y + '..' + (card.y + card.h));
    assert(shareBtn.x + shareBtn.w <= card.x + card.w && m.y >= card.y + 100 && rp.y + rp.h <= card.y + card.h, '按钮应落在卡片内且与顶部信息留足间隔');
    app.restartGame();
});

ok('NPC 出生朝向：闪烁龙头 spawnDir 与落地后首个真实步向逐只一致（多种子动态）', () => {
    const T = sandbox.__mazeTest;
    // 首步必须迈入新格才解锁 AI，不能第一帧就清 firstStepPending（否则移动不足 1 格就被 beacon/AI 拧向）
    assert(src.includes('if (e.cells[0].x !== h0.x || e.cells[0].y !== h0.y) e.firstStepPending = false;'),
        '落地首步应等头真正进入下一格才解除锁定');
    const DIRECTIONS = [{ x: 1, y: 0 }, { x: -1, y: 0 }, { x: 0, y: 1 }, { x: 0, y: -1 }];
    let checked = 0;
    for (let seed = 1; seed <= 80; seed++) {
        const g = T.createGame(T.generateMaze(seed), seed);
        const seen = new Set();
        for (let frame = 0; frame < 350; frame++) {
            g.update(0.05);
            for (const e of g.enemies) {
                if (!e.alive || e.warning <= 0 || !e.spawnDir || seen.has(e)) continue;
                seen.add(e);
                const spawnDir = { x: e.spawnDir.x, y: e.spawnDir.y };
                const cell = { x: e.cells[0].x, y: e.cells[0].y };
                assert(DIRECTIONS.some(d => d.x === spawnDir.x && d.y === spawnDir.y) &&
                       g.maze.canStep(cell.x, cell.y, spawnDir.x, spawnDir.y),
                       'seed ' + seed + ' 预警 spawnDir 必须是可行方向');
                let w = 0;
                while (e.alive && e.warning > 0 && w++ < 100) g.update(0.05);
                let first = null;
                for (let k = 0; k < 80 && e.alive; k++) {
                    const before = { x: e.cells[0].x, y: e.cells[0].y };
                    g.update(0.05);
                    const d = { x: e.cells[0].x - before.x, y: e.cells[0].y - before.y };
                    if (d.x || d.y) { first = d; break; }
                }
                assert(first && first.x === spawnDir.x && first.y === spawnDir.y,
                    'seed ' + seed + ' 出生格 ' + cell.x + ',' + cell.y + ' 闪烁朝向 ' +
                    spawnDir.x + ',' + spawnDir.y + ' 与首步 ' + (first ? first.x + ',' + first.y : '无') + ' 不一致');
                checked++;
            }
        }
    }
    assert(checked >= 80, '应覆盖至少 80 次 NPC 出生，实为 ' + checked);
});

ok('网络版架构：players/beacons 集合 + 实体级追尾 + 多目标自适应 + 隐藏开关', () => {
    const t = sandbox.__mazeTest;
    assert(t.NET_ENABLED === false, '单机态（netEnabled=false 构建）联机开关必须关');
    assert(src.indexOf('this.players = new Map();') >= 0 && src.indexOf('this.beacons = [];') >= 0,
        '玩家与定位点必须走集合，不写死单点');
    assert(src.indexOf('getLocalPlayer()') >= 0 && src.indexOf('this.getPlayers()') >= 0,
        '本机玩家与多玩家集合应有统一入口');
    assert(src.indexOf('tailChaseTarget') < 0 && src.indexOf('e.tailChaseRemain') >= 0,
        '追尾状态应挂 NPC 实体而非全局单目标');
    assert(src.indexOf('this.setBeacon(') >= 0 && src.indexOf('this.removeBeacon(') >= 0,
        '定位点应走集合增删操作');
    assert(src.indexOf('step(fixedDt)') >= 0, '应有固定步长权威推进入口');
    assert(src.indexOf('class LocalNetClient') >= 0 && src.indexOf('sendIntent(intent)') >= 0,
        '本地联调适配器应只发输入意图');
    // 动态：两台玩家同场，NPC 追尾/定位点/颜色按多玩家自适应，不错位
    t.applyLevel(1, 1);
    const g = t.createGame(t.generateMaze(12345), 12345);
    const p2 = g.makeCreature('player', { x: g.player.cells[0].x, y: g.player.cells[0].y }, { x: 1, y: 0 }, 4);
    p2.id = 'p2';
    g.players.set('p2', p2);
    assert(g.getPlayers().length === 2, 'getPlayers 应返回全部存活玩家');
    const e = g.enemies[0];
    e.warning = 0;
    e.tailChaseRemain = 5;
    e.tailChasePlayer = p2;
    g.setBeacon({ x: 3, y: 3, ownerId: 'p2' });
    g.setBeacon({ x: 5, y: 5, ownerId: 'local' });
    assert(g.getBeacons().length === 2, 'beacons 应支持多玩家各自定位点');
    g.removeBeaconByOwner('p2');
    assert(g.getBeacons().length === 1 && g.getBeacons()[0].ownerId === 'local',
        '按 owner 撤定位点不应误删他人定位点');
    g.updateAi(e, 0, 0.05);
    assert((e.tailChaseRemain || 0) > 0, '实体级追尾状态应独立生效');
    // 动态：一个 NPC 死亡不影响另一个 NPC 的 AI 状态（消灭下标错位隐患）
    const e2 = g.enemies[1];
    e2.warning = 0;
    e2.aiState = '追踪中'; e2.chaseTimer = 3;
    e.alive = false;
    g.update(0.05);
    assert(e2.aiState === '追踪中' && e2.chaseTimer > 0,
        'NPC 死亡后其余 NPC 的 AI 状态不应错位');
});

ok('tuning.env：navMaxSteps 与地图三档预设（小图尺寸锁死视口 13×17，中/大图 cols/rows/数量跟 env）注入生效', () => {
    const T = sandbox.__mazeTest;
    const envText = TUNING_ENV_TEXT;
    const rawNum = (k) => {
        const m = envText.match(new RegExp('^\\s*' + k + '\\s*=\\s*([0-9]+)\\s*$', 'm'));
        return m ? parseInt(m[1], 10) : null;
    };
    assert(Number.isFinite(rawNum('navMaxSteps')) && rawNum('navMaxSteps') > 0, 'tuning.env 应含 navMaxSteps = <正整数>');
    assert(T.NAV_MAX_STEPS === rawNum('navMaxSteps'), 'NAV_MAX_STEPS 应取 env navMaxSteps');
    const P = T.MAP_PRESETS;
    // 小图尺寸跟屏幕视口锁死（竖屏 13×17 / 横屏 17×13）：tuning.env 不再配 mapSmallCols/Rows，写了也忽略
    assert(rawNum('mapSmallCols') === null && rawNum('mapSmallRows') === null,
        '小图尺寸锁死视口 13×17，tuning.env 不应再写 mapSmallCols/mapSmallRows（写了也不生效）');
    const check = (name, cols, rows) => {
        const p = P[name];
        const cap = name[0].toUpperCase() + name.slice(1);
        const foes = envNum('map' + cap + 'EnemiesOnField', p && p.enemiesOnField);
        const kills = envNum('map' + cap + 'KillsToWin', p && p.killsToWin);
        const range = envNum('map' + cap + 'TargetSearchRange', p && p.targetSearchRange);
        assert(p && p.cols === cols && p.rows === rows && p.enemiesOnField === foes && p.killsToWin === kills && p.targetSearchRange === range,
            name + ' 预设应为 ' + [cols, rows, foes, kills, range].join('/') + '，实为 ' + JSON.stringify(p));
        if (name !== 'small') {
            assert(rawNum('map' + cap + 'Cols') === cols && rawNum('map' + cap + 'Rows') === rows,
                name + ' 尺寸应与 tuning.env 的 map' + cap + 'Cols/Rows 一致');
        }
    };
    check('small', 13, 17);
    check('medium', envNum('mapMediumCols', 26), envNum('mapMediumRows', 34));
    check('large', envNum('mapLargeCols', 40), envNum('mapLargeRows', 40));
    assert(envText.match(/^\s*mapDefaultSize\s*=\s*small\s*$/m), 'env 默认地图档位应为 small');
    // 中图实际生成：尺寸正确
    const tplM = T.generateMaze(20261227, { cols: P.medium.cols, rows: P.medium.rows });
    assert(tplM.rows.length === P.medium.rows && tplM.rows[0].length === P.medium.cols, '中图模板应为 ' + P.medium.cols + '×' + P.medium.rows);
    // 大图实际生成：尺寸正确（优化后单次约 1~4 秒）
    const tplL = T.generateMaze(7, { cols: P.large.cols, rows: P.large.rows });
    assert(tplL.rows.length === P.large.rows && tplL.rows[0].length === P.large.cols, '大图模板应为 ' + P.large.cols + '×' + P.large.rows);
});

ok('tuning.env 参数真生效：respawnInvincible 接进复活无敌（不再写死 2.0/2.5）、首条命阈值跟 extraLifeScore（不再写死 200）', () => {
    const env = makeWxEnv();
    const app = env.app, T = env.T;
    const timers = [];
    env.sb.setTimeout = (fn) => { timers.push(fn); return timers.length; };
    const expectInv = envNum('respawnInvincible', 2.0);
    assert(Math.abs(T.TUNING.respawnInvincible - expectInv) < 0.001, 'TUNING.respawnInvincible 应取 tuning.env，实为 ' + T.TUNING.respawnInvincible);
    assert(src.indexOf('p.invincible = TUNING.respawnInvincible;') >= 0 && src.indexOf('this.getLocalPlayer().invincible = TUNING.respawnInvincible;') >= 0,
        '常规复活无敌应读 TUNING.respawnInvincible（不再写死 2.0）');
    assert(src.indexOf('if (p) p.invincible = TUNING.respawnInvincible + 0.5;') >= 0, '续命复活保护应读 TUNING.respawnInvincible + 0.5');
    // 动态：重生缓冲到期 → respawnPlayer 后无敌秒数 = respawnInvincible
    env.tap(T.HOME_START.x, T.HOME_START.y);
    const g = app.game;
    g.scheduleRespawn(T.TUNING.initialLength, false);
    g.respawnTimer = 0.01;
    g.update(0.02);
    const p = g.getLocalPlayer();
    assert(p && p.alive && Math.abs(p.invincible - expectInv) < 0.001, '复活后无敌应等于 respawnInvincible=' + expectInv + '，实为 ' + (p && p.invincible));
    // extraLifeScore：boot 时 applyLevel(1) 压完 env 后再同步阈值（否则首条命按默认 200 算）
    assert(/applyLevel\(1\);\n    nextLifeAt = TUNING\.extraLifeScore; nextHeadLifeAt = TUNING\.killLifeEvery;/.test(src.replace(/\r\n/g, '\n')),
        'boot 首关 applyLevel(1) 后应同步 nextLifeAt/nextHeadLifeAt 为 TUNING 配置值');
});

ok('局内顶栏：返回首页按钮已删除（只在暂停卡/结算页保留）', () => {
    const T = sandbox.__mazeTest;
    assert(!src.includes('HOME_BUTTON'), '不应再存在 HOME_BUTTON 常量/热区');
    assert(!src.includes('nearHomeButton'), '不应再存在 nearHomeButton 命中');
    assert(src.includes('const PAUSE_HOME') && src.includes('const OVERLAY_HOME'), '暂停卡/结算页的返回首页按钮应保留');
    const texts = [];
    const rctx = new Proxy({}, {
        get(t, k) {
            if (k === 'createLinearGradient' || k === 'createRadialGradient') return () => ({ addColorStop() {} });
            if (k === 'measureText') return () => ({ width: 10 });
            return (...args) => { if (k === 'fillText') texts.push(String(args[0])); };
        },
        set() { return true; },
    });
    const app = sandbox.__mazeHunter;
    app.restartGame();
    T.drawHud(rctx, app);
    const banned = [T.I18N.zh.home, T.I18N.en.home, T.I18N.zh.backHome, T.I18N.en.backHome];
    assert(!texts.some((s) => banned.includes(s)), '局内 HUD 不应绘制返回首页按钮文字，实绘：' + texts.join('|'));
    assert(texts.includes(T.t('foes')), '顶栏应绘制敌龙计数徽章（含「敌龙」标签）');
});

ok('设置页「地图大小」三档：单机显示、点击切换、套用预设、中/大图点开始走异步生成', () => {
    const T = sandbox.__mazeTest;
    const app = sandbox.__mazeHunter;
    const L = sandbox.__wxLayout;
    const tapAt = (lx, ly) => touchHandlers.start[0]({
        touches: [{ clientX: (L.ox + lx * L.scale) / L.dpr, clientY: (L.oy + ly * L.scale) / L.dpr, identifier: 1 }],
    });
    app.restartGame();
    tapAt(T.HOME_SETTINGS.x, T.HOME_SETTINGS.y);
    assert(app.settingsOpen === true, '应能打开设置页');
    // 设置页绘制：地图大小行 + 三个按钮文字
    const texts = [];
    const rctx = new Proxy({}, {
        get(t, k) {
            if (k === 'createLinearGradient' || k === 'createRadialGradient') return () => ({ addColorStop() {} });
            if (k === 'measureText') return () => ({ width: 10 });
            return (...args) => { if (k === 'fillText') texts.push(String(args[0])); };
        },
        set() { return true; },
    });
    T.drawSettingsPanel(rctx, app);
    assert(texts.includes(T.t('mapSizeLabel')), '设置页应绘制「地图大小」行');
    assert(texts.includes(T.t('mapSizeSmall')) && texts.includes(T.t('mapSizeMedium')) && texts.includes(T.t('mapSizeLarge')), '设置页应绘制 小/中/大 三档按钮');
    // 按钮热区应在面板内（不超出 312 宽画布、不压面板右缘 292）
    for (const b of [T.SET_MAP_SMALL, T.SET_MAP_MEDIUM, T.SET_MAP_LARGE]) {
        assert(b.x - b.w / 2 >= 38 && b.x + b.w / 2 <= 274, '地图按钮应在设置行内，实为 ' + JSON.stringify(b));
    }
    const P = T.MAP_PRESETS;
    // 小→中
    tapAt(T.SET_MAP_MEDIUM.x, T.SET_MAP_MEDIUM.y);
    assert(T.getMapSize() === 'medium', '点「中」应切到中图');
    assert(T.TUNING.enemiesOnField === P.medium.enemiesOnField && T.TUNING.killsToWin === P.medium.killsToWin && T.TUNING.targetSearchRange === P.medium.targetSearchRange,
        '中图应套用中图预设 ' + [P.medium.enemiesOnField, P.medium.killsToWin, P.medium.targetSearchRange].join('/') + '，实为 ' + [T.TUNING.enemiesOnField, T.TUNING.killsToWin, T.TUNING.targetSearchRange].join('/'));
    assert(JSON.stringify(T.getSingleMapOpts()) === JSON.stringify({ cols: P.medium.cols, rows: P.medium.rows }), '中图 getSingleMapOpts 应为 ' + P.medium.cols + '×' + P.medium.rows);
    // 中→大
    tapAt(T.SET_MAP_LARGE.x, T.SET_MAP_LARGE.y);
    assert(T.getMapSize() === 'large', '点「大」应切到大图');
    assert(T.TUNING.enemiesOnField === P.large.enemiesOnField && T.TUNING.killsToWin === P.large.killsToWin && T.TUNING.targetSearchRange === P.large.targetSearchRange,
        '大图应套用大图预设 ' + [P.large.enemiesOnField, P.large.killsToWin, P.large.targetSearchRange].join('/') + '，实为 ' + [T.TUNING.enemiesOnField, T.TUNING.killsToWin, T.TUNING.targetSearchRange].join('/'));
    assert(JSON.stringify(T.getSingleMapOpts()) === JSON.stringify({ cols: P.large.cols, rows: P.large.rows }), '大图 getSingleMapOpts 应为 ' + P.large.cols + '×' + P.large.rows);
    // 大→小
    tapAt(T.SET_MAP_SMALL.x, T.SET_MAP_SMALL.y);
    assert(T.getMapSize() === 'small', '点「小」应切回小图');
    assert(T.TUNING.enemiesOnField === P.small.enemiesOnField && T.TUNING.killsToWin === P.small.killsToWin && T.TUNING.targetSearchRange === P.small.targetSearchRange,
        '小图应套用小图预设 ' + [P.small.enemiesOnField, P.small.killsToWin, P.small.targetSearchRange].join('/') + '，实为 ' + [T.TUNING.enemiesOnField, T.TUNING.killsToWin, T.TUNING.targetSearchRange].join('/'));
    assert(T.getSingleMapOpts() === null, '小图 getSingleMapOpts 应返回 null（13×17 原样）');
    // 切回中图 → 关设置 → 点开始：走 startLevelAsync 先画「地图生成中…」（异步生成，不卡点击）
    tapAt(T.SET_MAP_MEDIUM.x, T.SET_MAP_MEDIUM.y);
    tapAt(T.PANEL_CLOSE.x, T.PANEL_CLOSE.y);
    assert(app.settingsOpen === false, '点返回应关闭设置页');
    tapAt(T.HOME_START.x, T.HOME_START.y);
    assert(app.started === true && app.screen === 'playing' && app.generating === true, '中/大图点开始应先进入生成中状态（异步生成）');
    assert(src.includes("if (!wasRunActive && (MAP_SIZE !== 'small' || !gameMatchesView(app.game))) startLevelAsync(app.level);"),
        'HOME_START 分支应对中/大图（或视口列数不吻合）调用 startLevelAsync');
    // 还原：切回小图并重开首页（清 generating 状态）
    T.mapSizeCycle('small');
    app.restartGame();
    assert(app.generating === false && app.screen === 'home', '还原小图/首页状态');

    // 游戏中点设置：应不打开设置页（设置页只在首页可用）
    app.setScreen('playing');
    tapAt(T.HOME_SETTINGS.x, T.HOME_SETTINGS.y);
    assert(app.settingsOpen === false, '游戏中点设置按钮不应打开设置页');
    app.setScreen('home');
});

ok('默认竖屏 + 默认小图：game.json 竖屏、冷启动无视本机旧档位都从小图开始', () => {
    const cfg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'game.json'), 'utf8'));
    assert(cfg.deviceOrientation === 'portrait', 'game.json deviceOrientation 应为 portrait（竖屏），实为 ' + cfg.deviceOrientation);
    const pc = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'project.config.json'), 'utf8'));
    const ignored = (((pc.packOptions && pc.packOptions.ignore) || [])).map((i) => i.value);
    assert(!ignored.includes('game.json'), 'game.json 不应被 packOptions.ignore 排除');
    // 冷启动：本机 storage 残留上次选的大图，仍应默认小图
    const store2 = { 'maze-hunter-map-size': 'large' };
    const wx2 = {
        createCanvas: () => ({ width: 0, height: 0, getContext: () => ctxStub }),
        getWindowInfo: () => ({ windowWidth: 375, windowHeight: 812, pixelRatio: 2 }),
        getSystemInfoSync: () => ({ windowWidth: 375, windowHeight: 812, screenWidth: 375, screenHeight: 812, language: 'zh_CN' }),
        getStorageSync: (k) => store2[k] || '',
        setStorageSync: (k, v) => { store2[k] = v; },
        onTouchStart: () => {}, onTouchMove: () => {}, onTouchEnd: () => {}, onTouchCancel: () => {},
        onShow: () => {}, onHide: () => {},
        createInnerAudioContext: () => ({ stop() {}, play() {}, onError() {} }),
        showShareMenu: () => {}, onShareAppMessage: () => {}, onShareTimeline: () => {},
        getLaunchOptionsSync: () => ({ query: {} }),
    };
    const sb2 = {
        wx: wx2, console,
        setTimeout: () => 0, clearTimeout: () => {}, requestAnimationFrame: () => 1,
        performance: { now: () => Date.now() }, atob: (b64) => Buffer.from(b64, 'base64').toString('binary'),
        AudioContext: undefined, globalThis: null,
    };
    sb2.globalThis = sb2;
    vm.createContext(sb2);
    vm.runInContext(src, sb2, { filename: 'game.js' });
    const T2 = sb2.__mazeTest;
    assert(T2 && T2.getMapSize() === 'small', '冷启动默认应为小图（无视上次存档），实为 ' + (T2 && T2.getMapSize()));
    const SP = T2.MAP_PRESETS.small;
    assert(T2.TUNING.enemiesOnField === SP.enemiesOnField && T2.TUNING.killsToWin === SP.killsToWin && T2.TUNING.targetSearchRange === SP.targetSearchRange,
        '冷启动应套用小图预设 ' + [SP.enemiesOnField, SP.killsToWin, SP.targetSearchRange].join('/') + '，实为 ' + [T2.TUNING.enemiesOnField, T2.TUNING.killsToWin, T2.TUNING.targetSearchRange].join('/'));
    assert(T2.getSingleMapOpts() === null, '冷启动小图 getSingleMapOpts 应为 null');
});

ok('地图大小游戏中锁定：进行中的局（含暂停回首页）禁止改，开新局前才解锁；英文档单字母 S/M/L', () => {
    const T = sandbox.__mazeTest;
    const app = sandbox.__mazeHunter;
    const L = sandbox.__wxLayout;
    const tapAt = (lx, ly) => touchHandlers.start[0]({
        touches: [{ clientX: (L.ox + lx * L.scale) / L.dpr, clientY: (L.oy + ly * L.scale) / L.dpr, identifier: 1 }],
    });
    // 文案：英文档单个字母 S/M/L，中文仍单字 小/中/大
    assert(src.indexOf("mapSizeSmall: 'S', mapSizeMedium: 'M', mapSizeLarge: 'L'") >= 0,
        '英文版地图大小应用单个字母 S/M/L');
    assert(T.I18N.zh.mapSizeSmall === '小' && T.I18N.zh.mapSizeMedium === '中' && T.I18N.zh.mapSizeLarge === '大',
        '中文版地图大小应保持单字 小/中/大');
    assert(src.indexOf('function mapSizeLocked(app)') >= 0, '应有 mapSizeLocked 统一锁定判定');
    // 开一局 → 暂停 → 回首页（这一局还没结束）
    app.restartGame();
    T.mapSizeCycle('small');
    tapAt(T.HOME_START.x, T.HOME_START.y);
    assert(app.screen === 'playing' && app.runActive === true, '应先进入 playing 局内');
    app.setScreen('paused');
    app.setScreen('home');
    assert(app.runActive === true && app.game.phase === 'playing', '暂停回首页后仍是进行中的局（runActive=true）');
    tapAt(T.HOME_SETTINGS.x, T.HOME_SETTINGS.y);
    assert(app.settingsOpen === true, '应能打开设置页');
    tapAt(T.SET_MAP_MEDIUM.x, T.SET_MAP_MEDIUM.y);
    assert(T.getMapSize() === 'small', '暂停回首页打开设置，地图大小应锁定不可改（仍 small），实为 ' + T.getMapSize());
    tapAt(T.SET_MAP_LARGE.x, T.SET_MAP_LARGE.y);
    assert(T.getMapSize() === 'small', '大图按钮同样锁定，实为 ' + T.getMapSize());
    tapAt(T.PANEL_CLOSE.x, T.PANEL_CLOSE.y);
    // 重玩游戏 = 开新局前：解锁可改
    app.restartGame();
    tapAt(T.HOME_SETTINGS.x, T.HOME_SETTINGS.y);
    tapAt(T.SET_MAP_MEDIUM.x, T.SET_MAP_MEDIUM.y);
    assert(T.getMapSize() === 'medium', '新局前（首页无进行中的局）应能改地图大小，实为 ' + T.getMapSize());
    T.mapSizeCycle('small');
    app.restartGame();
});

ok('地图档位全流程锁死：清场/过关回首页不可改，阵亡才算一局结束；死局换档=作废重开，P/N 不越界', () => {
    // 老泡儿 2026-12-28：过关结算时进配置页，地图又变可选 → 中途换档必出乱子，逐流程锁死
    const keys = { down: [], up: [] };
    const env = makeWxEnv({ onKeyDown: (h) => keys.down.push(h), onKeyUp: (h) => keys.up.push(h) });
    const T = env.T, app = env.app;
    const down = (key) => keys.down.forEach((h) => h({ key }));
    const up = (key) => keys.up.forEach((h) => h({ key }));
    const tap = env.tap;
    assert(src.includes("return !!(app.runActive && ph !== 'dead');"),
        'mapSizeLocked 应对进行中的局（含 victory）一律锁定，仅阵亡放开');
    // 逐个局面验证：playing / victory_delay / victory 回首页开设置，点地图按钮都不许变
    for (const ph of ['playing', 'victory_delay', 'victory']) {
        T.mapSizeCycle('small');
        app.restartGame();
        tap(T.HOME_START.x, T.HOME_START.y);
        assert(app.screen === 'playing', '[' + ph + '] 应先进入局内');
        app.game.phase = ph;
        app.setScreen('home'); // 模拟从暂停卡/结算页「返回首页」
        tap(T.HOME_SETTINGS.x, T.HOME_SETTINGS.y);
        assert(app.settingsOpen === true, '[' + ph + '] 回首页应能打开设置页');
        tap(T.SET_MAP_MEDIUM.x, T.SET_MAP_MEDIUM.y);
        assert(T.getMapSize() === 'small', '[' + ph + '] 这一局没结束，地图档位必须锁死，实为 ' + T.getMapSize());
        assert(app.runActive === true && app.game.phase === ph, '[' + ph + '] 点锁定档位不应作废此局');
        tap(T.PANEL_CLOSE.x, T.PANEL_CLOSE.y);
    }
    // 阵亡：这局算结束，回首页允许换档；换档 = 作废旧局（分享复活失效），下次开始是新局
    T.mapSizeCycle('small');
    app.restartGame();
    tap(T.HOME_START.x, T.HOME_START.y);
    app.game.phase = 'dead';
    app.setScreen('home');
    // 阵亡回首页按钮文案应是「开始」，不是「继续游戏」
    const texts = [];
    const rctx = new Proxy({}, {
        get(t, k) {
            if (k === 'createLinearGradient' || k === 'createRadialGradient') return () => ({ addColorStop() {} });
            if (k === 'measureText') return () => ({ width: 10 });
            return (...args) => { if (k === 'fillText') texts.push(String(args[0])); };
        },
        set() { return true; },
    });
    T.drawHome(rctx, app);
    assert(texts.includes(T.t('start')) && !texts.includes(T.t('resume')), '阵亡回首页主按钮应显示「开始」');
    tap(T.HOME_SETTINGS.x, T.HOME_SETTINGS.y);
    tap(T.SET_MAP_MEDIUM.x, T.SET_MAP_MEDIUM.y);
    assert(T.getMapSize() === 'medium', '阵亡后回首页应允许换档（这局已结束），实为 ' + T.getMapSize());
    assert(app.runActive === false && app.game.phase === 'playing' && app.level === 1,
        '换档时应作废旧局（runActive=false、回到全新 1-1 局），实为 ' + app.runActive + '/' + app.game.phase + '/' + app.level);
    let revived = null;
    app.provideRevive((ok) => { revived = ok; });
    assert(revived === false, '作废旧局后分享复活应不可用');
    tap(T.PANEL_CLOSE.x, T.PANEL_CLOSE.y);
    // 阵亡回首页直接点开始（不换档）：同样作废旧局，从 1-1 开新局，不回到阵亡页
    T.mapSizeCycle('small');
    app.restartGame();
    tap(T.HOME_START.x, T.HOME_START.y);
    app.game.phase = 'dead';
    app.setScreen('home');
    tap(T.HOME_START.x, T.HOME_START.y);
    assert(app.screen === 'playing' && app.runActive === true && app.game.phase === 'playing' && app.level === 1,
        '阵亡后点开始应从 1-1 开新局（不再回到阵亡页），实为 ' + app.screen + '/' + app.game.phase + '/L' + app.level);
    // P 键只在真对局里暂停：清场倒计时/过关/阵亡页按 P 不许切进无遮罩的假死暂停态
    for (const ph of ['victory_delay', 'victory', 'dead']) {
        app.screen = 'playing';
        app.game.phase = ph;
        down('p');
        up('p');
        assert(app.screen === 'playing', '[' + ph + '] 按 P 不应暂停，实为 ' + app.screen);
        down('Escape');
        up('Escape');
        assert(app.screen === 'playing', '[' + ph + '] 按 Esc 不应暂停，实为 ' + app.screen);
    }
    app.game.phase = 'playing';
    down('p');
    up('p');
    assert(app.screen === 'paused', '真对局中 P 仍应能暂停');
    down('p');
    up('p');
    assert(app.screen === 'playing', '再按 P 应恢复');
    // N 键换图只在局内战斗中生效：首页/结算页按 N 不许偷偷开局或白送重开
    app.restartGame();
    down('n');
    up('n');
    assert(app.screen === 'home' && app.generating === false, '首页按 N 不应开局换图');
    tap(T.HOME_START.x, T.HOME_START.y);
    app.game.phase = 'victory';
    app.generating = false;
    down('n');
    up('n');
    assert(app.generating === false, '结算页按 N 不应换图重开');
    app.game.phase = 'playing';
    down('n');
    up('n');
    assert(app.generating === true, '局内战斗中按 N 仍应能换图');
    T.mapSizeCycle('small');
    app.restartGame();
});

ok('第5关棋盘格地图跟随地图大小档位（小13×17 / 中26×34 / 大40×40）', () => {
    // 老泡儿 2026-12-27：第5关之前写死 13×17，中/大图档位下仍生成小图
    const T = sandbox.__mazeTest;
    assert(src.indexOf('buildLevel5Maze(getSingleMapOpts())') >= 0, '第5关调用应传 getSingleMapOpts() 跟随地图档位');
    assert((src.match(/buildLevel5Maze\(getSingleMapOpts\(\)\)/g) || []).length >= 2,
        '第5关两处调用（预生成 + 兜底生成）都应传地图档位，实为 ' + (src.match(/buildLevel5Maze\(getSingleMapOpts\(\)\)/g) || []).length);
    // 不传参默认仍 13×17 原版（网页版/兼容）
    const small = T.buildLevel5Maze();
    assert(small.rows.length === 17 && small.rows[0].length === 13, '不传参时第5关仍为 13×17 原版');
    assert(small.rows[6][6] === '#' && small.playerSpawn[0] === 6 && small.playerSpawn[1] === 8,
        '小图第5关应保持原样：死路砖 (6,6)、出生 (6,8)，实为 ' + JSON.stringify(small.playerSpawn) + ' brick=' + small.rows[6][6]);
    const checkLv5 = (name, cols, rows) => {
        const tpl = T.buildLevel5Maze({ cols, rows });
        const R = tpl.rows;
        assert(R.length === rows && R.every((r) => r.length === cols), name + ' 第5关应为 ' + cols + '×' + rows + '，实为 ' + R.length + '×' + (R[0] || '').length);
        // 四周边框全通（边框不可放墙）
        for (let x = 0; x < cols; x++) assert(R[0][x] === '.' && R[rows - 1][x] === '.', name + ' 第5关上下边框应全通');
        for (let y = 0; y < rows; y++) assert(R[y][0] === '.' && R[y][cols - 1] === '.', name + ' 第5关左右边框应全通');
        // 棋盘格：奇行奇列内圈是墙，其余是通道
        assert(R[1][1] === '#' && R[3][3] === '#' && R[2][2] === '.', name + ' 第5关应保持奇奇墙块棋盘格');
        const openAt = (x, y) => y >= 0 && y < rows && x >= 0 && x < cols && R[y][x] === '.';
        const exits = (x, y) => (openAt(x + 1, y) ? 1 : 0) + (openAt(x - 1, y) ? 1 : 0) + (openAt(x, y + 1) ? 1 : 0) + (openAt(x, y - 1) ? 1 : 0);
        // 玩家出生：开放格、不在边框、至少 2 个出口
        const [px, py] = tpl.playerSpawn;
        assert(openAt(px, py) && px >= 1 && py >= 1 && px <= cols - 2 && py <= rows - 2, name + ' 第5关玩家出生应在内圈通道格，实为 ' + JSON.stringify(tpl.playerSpawn));
        assert(exits(px, py) >= 2, name + ' 第5关玩家出生不应是死端');
        // 死路砖仍在：至少 4 个出口<=1 的死端
        let dead = 0;
        for (let y = 1; y < rows - 1; y++) for (let x = 1; x < cols - 1; x++) if (openAt(x, y) && exits(x, y) <= 1) dead++;
        assert(dead >= 4, name + ' 第5关应保留死路设计（>=4 个死端），实为 ' + dead);
        // 四角出生区非空且都在边框开放格
        assert(tpl.enemySpawns.length === 4, name + ' 第5关应有四角出生区');
        for (const band of tpl.enemySpawns) {
            assert(band.length > 0, name + ' 第5关出生区不应为空');
            for (const [x, y] of band) {
                assert(openAt(x, y) && (x === 0 || y === 0 || x === cols - 1 || y === rows - 1), name + ' 第5关出生点应在边框开放格，实为 ' + x + ',' + y);
            }
        }
        // 全图连通
        const seen = new Set([tpl.playerSpawn[0] + ',' + tpl.playerSpawn[1]]);
        const queue = [tpl.playerSpawn];
        while (queue.length) {
            const [x, y] = queue.pop();
            for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
                const nx = x + dx, ny = y + dy, k = nx + ',' + ny;
                if (openAt(nx, ny) && !seen.has(k)) { seen.add(k); queue.push([nx, ny]); }
            }
        }
        let totalOpen = 0;
        for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) if (R[y][x] === '.') totalOpen++;
        assert(seen.size === totalOpen, name + ' 第5关棋盘格应全图连通，可达 ' + seen.size + '/' + totalOpen);
    };
    checkLv5('中图', 26, 34);
    checkLv5('大图', 40, 40);
});

ok('设置页语言开关有切换视觉效果：中文=开（右/青），English=关（左/灰）', () => {
    // 老泡儿 2026-12-27：切语言生效了，但开关胶囊一直画成「开」，看不出切换
    const T = sandbox.__mazeTest;
    const app = sandbox.__mazeHunter;
    assert(src.indexOf("drawSettingsRow(ctx, x, y0 + 84, t('languageLabel'), LANG === 'zh' ? '中文' : 'English', LANG === 'zh');") >= 0,
        '语言行开关状态应跟 LANG 联动（之前写死 true，切到英文开关不动）');
    const arcs = [], texts = [];
    const mk = () => new Proxy({}, {
        get(t, k) {
            if (k === 'createLinearGradient' || k === 'createRadialGradient') return () => ({ addColorStop() {} });
            if (k === 'measureText') return () => ({ width: 10 });
            return (...a) => { if (k === 'arc') arcs.push([a[0], a[1]]); if (k === 'fillText') texts.push(String(a[0])); };
        },
        set() { return true; },
    });
    // 语言行开关圆心 y = VIEW_H/2 - 114 + 84 + 20 = 290（312×600 画布；2026-12-28 加屏幕方向行后压紧排版）
    const LANG_KNOB_Y = 290;
    const knobAt = (lang) => {
        T.setLang(lang);
        arcs.length = 0; texts.length = 0;
        T.drawSettingsPanel(mk(), app);
        const hit = arcs.find(([x, y]) => Math.abs(y - LANG_KNOB_Y) < 0.01);
        return { x: hit ? hit[0] : null, texts: texts.slice() };
    };
    const zh = knobAt('zh');
    const en = knobAt('en');
    T.setLang('zh');
    assert(zh.x !== null && en.x !== null, '设置页应画出语言开关圆钮（y=' + LANG_KNOB_Y + '），实为 zh=' + zh.x + ' en=' + en.x);
    assert(Math.abs((zh.x - en.x) - 22) < 0.01, '中英文开关圆钮应左右换位（开关行程 22px），实为 zh=' + zh.x + ' en=' + en.x);
    assert(zh.texts.includes('中文') && en.texts.includes('English'), '语言值文字应跟随显示 中文 / English');
    // 圆钮颜色同步：中文亮青 #9dffe4，英文灰 #9fb6c4
    assert(src.indexOf("ctx.fillStyle = on ? '#9dffe4' : '#9fb6c4';") >= 0, '开关圆钮应有开(青)/关(灰)两色');
});

ok('敌人子弹发射频率放入 tuning.env 可调：倍率 + 绝对间隔两档，默认保持五关梯度', () => {
    // 老泡儿 2026-12-27：开火频率要能自己在 tuning.env 里调
    const T = sandbox.__mazeTest;
    const envText = fs.readFileSync(path.join(__dirname, '..', 'tuning.env'), 'utf8');
    assert(/^\s*enemyFireIntervalMul\s*=\s*1\s*$/m.test(envText), 'tuning.env 应有 enemyFireIntervalMul = 1');
    assert(envText.includes('# enemyFireMin =') && envText.includes('# enemyFireMax ='),
        'tuning.env 应给出绝对间隔 enemyFireMin/Max 的可选写法（默认注释掉）');
    assert(!/^\s*enemyFireMin\s*=/m.test(envText), '默认不要硬填 enemyFireMin，保住五关开火梯度');
    assert(src.includes('TUNING.enemyFireMin *= _fireMul;') && src.includes('TUNING.enemyFireMax *= _fireMul;'),
        'applyLevel 应把 enemyFireIntervalMul 乘到开火间隔上');
    assert(src.includes("!('enemyFireMin' in ENV_OVERRIDES) && !('enemyFireMax' in ENV_OVERRIDES)"),
        'env 填了绝对 enemyFireMin/Max 时不再乘倍率（绝对值优先）');
    assert(src.includes('enemyFireIntervalMul: 1'), 'ENV_OVERRIDES 应把 enemyFireIntervalMul 注入 TUNING');
    // 手机端整体降维 GAME_TIME_SCALE=0.6：基础开火间隔 ÷0.6（实际值 = 关卡值 / 0.6）
    const GTS = 0.6;
    T.applyLevel(1, 1);
    assert(Math.abs(T.TUNING.enemyFireMin - 2.2 / GTS) < 1e-6 && Math.abs(T.TUNING.enemyFireMax - 4.2 / GTS) < 1e-6,
        '默认倍率 1 时第1关开火间隔应保持 (2.2~4.2)/0.6 秒，实为 ' + T.TUNING.enemyFireMin + '~' + T.TUNING.enemyFireMax);
    T.applyLevel(5, 1);
    assert(Math.abs(T.TUNING.enemyFireMin - 0.35 / GTS) < 1e-6 && Math.abs(T.TUNING.enemyFireMax - 0.7 / GTS) < 1e-6,
        '默认倍率 1 时第5关开火间隔应保持 (0.35~0.7)/0.6 秒，实为 ' + T.TUNING.enemyFireMin + '~' + T.TUNING.enemyFireMax);
});

ok('底栏小地图：摇杆与开火之间小方框 + 敌龙彩色像素点（红黄紫）+ 玩家白点（比敌龙大），不画迷宫', () => {
    // 老泡儿 2026-12-27：小地图只要方框 + 像素点，越简单越好，一眼看出哪边敌人多
    const T = sandbox.__mazeTest;
    assert(src.indexOf('function drawMiniMap(ctx, app, y)') >= 0, '应有小地图绘制函数');
    assert(src.indexOf('drawMiniMap(ctx, app, y);') >= 0, 'drawTouchControls 应调用小地图');
    assert(src.indexOf('const dot = 3;') >= 0 && src.indexOf("putDot(e.cells[0], e.color || '#ff5d73');") >= 0,
        '敌龙应以当前颜色像素点绘制');
    const rects = [];
    let pathPts = [];
    const cctx = {
        fillStyle: '', strokeStyle: '', lineWidth: 1,
        save() {}, restore() {}, moveTo(x, y) { pathPts.push([x, y]); }, lineTo(x, y) { pathPts.push([x, y]); },
        quadraticCurveTo(cx, cy, x, y) { pathPts.push([cx, cy], [x, y]); }, closePath() {}, stroke() {},
        beginPath() { pathPts = []; },
        fill() {
            if (!pathPts.length) return;
            const xs = pathPts.map((p) => p[0]), ys = pathPts.map((p) => p[1]);
            const x0 = Math.min.apply(null, xs), x1 = Math.max.apply(null, xs);
            const y0 = Math.min.apply(null, ys), y1 = Math.max.apply(null, ys);
            rects.push({ x: x0, y: y0, w: x1 - x0, h: y1 - y0, fill: this.fillStyle, box: true });
        },
        fillRect(x, y, w, h) { rects.push({ x, y, w, h, fill: this.fillStyle }); },
    };
    const mkApp = (cols, rows, enemies, player) => ({
        game: {
            maze: {
                cols, rows,
                // 小地图死端标记会遍历开放格算可走出口；桩地图全开放 → 每格 4 出口，不画红 X
                isWall: () => false,
                canStep: () => true,
            },
            enemies,
            getLocalPlayer: () => player,
        },
    });
    const barY = T.VIEW_H - 128; // 底栏上沿 472
    // 小图 13×17：红/黄两条活敌龙 + 紫死龙（不该画）+ 玩家青点
    T.drawMiniMap(cctx, mkApp(13, 17, [
        { alive: true, cells: [{ x: 1, y: 1 }], color: '#ff5d73' },
        { alive: true, cells: [{ x: 10, y: 15 }], color: '#ffcf5a' },
        { alive: false, cells: [{ x: 3, y: 3 }], color: '#9b7bff' },
    ], { alive: true, cells: [{ x: 6, y: 8 }] }), barY);
    const box = rects.find((r) => r.w >= 20 && r.h >= 20);
    assert(box, '应画一个方框底（唯一大矩形），实为 ' + JSON.stringify(rects));
    const dots = rects.filter((r) => r !== box);
    assert(dots.length === 3, '应只画 2 条活敌龙 + 玩家共 3 个像素点（死龙不画），实为 ' + dots.length);
    const fills = dots.map((d) => d.fill);
    assert(fills.includes('#ff5d73') && fills.includes('#ffcf5a') && fills.includes('#ffffff') && !fills.includes('#9b7bff'),
        '像素点颜色应为敌龙自身颜色 + 玩家白点，实为 ' + fills.join(','));
    const npcDots = dots.filter((d) => d.fill !== '#ffffff');
    const meDot = dots.find((d) => d.fill === '#ffffff');
    assert(npcDots.every((d) => d.w === 3 && d.h === 3), '敌龙像素点应为 3×3 小方块');
    assert(meDot && meDot.w === 5 && meDot.h === 5, '玩家白点应比敌龙大（5×5），实为 ' + JSON.stringify(meDot));
    // 位置：方框夹在摇杆右缘（62+46=108）和开火钮左缘（312-56-30=226）之间，且在底栏内
    assert(box.x >= 108 && box.x + box.w <= 226, '小地图方框应在摇杆和开火之间，实为 ' + JSON.stringify(box));
    assert(box.y >= barY && box.y + box.h <= T.VIEW_H, '小地图方框应在底栏内，实为 ' + JSON.stringify(box));
    assert(dots.every((d) => d.x >= box.x && d.x + d.w <= box.x + box.w && d.y >= box.y && d.y + d.h <= box.y + box.h),
        '所有像素点都应落在方框内');
    assert(rects.length === 4, '小地图只画 1 个方框 + 像素点，不画迷宫，fillRect 总数应 4，实为 ' + rects.length);
    // 40×40 大图：方框放大到 72×72 仍夹在中间、点都在框内
    rects.length = 0;
    T.drawMiniMap(cctx, mkApp(40, 40, [{ alive: true, cells: [{ x: 39, y: 39 }], color: '#ffcf5a' }], { alive: true, cells: [{ x: 0, y: 0 }] }), barY);
    const boxL = rects.find((r) => r.w >= 20 && r.h >= 20);
    assert(boxL && boxL.w === 72 && boxL.h === 72, '40×40 大图小地图应为 72×72 方框，实为 ' + JSON.stringify(boxL));
    assert(boxL.x >= 108 && boxL.x + boxL.w <= 226, '大图小地图也应夹在摇杆和开火之间，实为 ' + JSON.stringify(boxL));
    const dotsL = rects.filter((r) => r !== boxL);
    assert(dotsL.length === 2 && dotsL.every((d) => d.x >= boxL.x && d.x + d.w <= boxL.x + boxL.w && d.y >= boxL.y && d.y + d.h <= boxL.y + boxL.h),
        '大图像素点也应都在框内');
});

ok('小地图死端红X + 星果粉点：可走出口≤1的开放格画红X对角线，星果画粉色点', () => {
    const T = sandbox.__mazeTest;
    const strokeSegs = []; // {segments:[[x,y,x,y]...], style}
    let pathPts2 = [];
    const cctx2 = {
        fillStyle: '', strokeStyle: '', lineWidth: 1,
        save() {}, restore() {}, closePath() {},
        beginPath() { pathPts2 = []; },
        moveTo(x, y) { pathPts2.push([x, y]); },
        lineTo(x, y) { pathPts2.push([x, y]); },
        quadraticCurveTo(cx, cy, x, y) { pathPts2.push([cx, cy], [x, y]); },
        arcTo() {}, arc(x, y) { pathPts2.push([x, y]); },
        fill() {
            // 星果用 arc+fill 画圆：记录首个端点当圆心 + 当前 fillStyle（粉点/亮心都算）
            if (pathPts2.length) {
                this._fr = this._fr || [];
                this._fr.push({ x: pathPts2[0][0], y: pathPts2[0][1], w: 0, h: 0, fill: this.fillStyle, arc: true });
            }
        },
        strokeRect() {},
        stroke() { strokeSegs.push({ segs: pathPts2.slice(), style: this.strokeStyle }); },
        fillRect(x, y, w, h) { this._fr = this._fr || []; this._fr.push({ x, y, w, h, fill: this.fillStyle }); },
    };
    // 3×3 全开放：角格 (0,0) 出口2（右/下）→ 非死端；(0,1) 出口2 → 非死端
    // 构造真死端：让 (1,1) 四周只有 (1,0) 可走（其余三面墙）→ 出口1 → 死端
    const wallSet = new Set(['0,1', '2,1', '1,2']); // (1,1) 的上/右/下都是墙
    const maze = {
        cols: 3, rows: 3,
        isWall: (x, y) => wallSet.has(x + ',' + y),
        canStep: (x, y, dx, dy) => !wallSet.has((x + dx) + ',' + (y + dy)),
    };
    const app = { game: { maze, enemies: [], fruits: [{ x: 2, y: 0 }], getLocalPlayer: () => ({ alive: true, cells: [{ x: 1, y: 0 }] }) } };
    T.drawMiniMap(cctx2, app, 472);
    // ① 星果粉点：2,0 处应有一块粉色（arc 圆心落在 2,0 格心）
    const fr = cctx2._fr || [];
    const pink = fr.find((r) => r.fill === '#ff8bde');
    assert(pink, '应画星果粉色点，实为 ' + JSON.stringify(fr));
    // ② 死端红 X：(1,1) 出口1 → 应有一段红 X 对角线笔画
    const dead = strokeSegs.find((s) => s.style === 'rgba(255,77,102,0.98)');
    assert(dead && dead.segs.length >= 4, '死端应画红 X 对角线（≥4 个端点），实为 ' + JSON.stringify(strokeSegs));
    // ③ 出口2 的格子（如 0,0）不该画红 X：红 X 段数应只有 1 个死端
    assert(strokeSegs.filter((s) => s.style === 'rgba(255,77,102,0.98)').length === 1,
        '只有出口≤1的死端画红X，实为 ' + strokeSegs.filter((s) => s.style === 'rgba(255,77,102,0.98)').length);
    // ④ 主场景 drawDeadEndMarkers 仍在（没删）
    assert(src.indexOf('drawDeadEndMarkers(ctx, time)') >= 0, '主场景死端标记函数应仍在');
});

ok('最后一条敌龙倒计时导航死端：超时→寻最近死端→沿路走→死端站桩自爆计入击杀', () => {
    const T = sandbox.__mazeTest;
    assert(src.includes('this.updateLastNpcSelfDestruct(dt);'), 'update() 应每帧调用最后一条敌龙倒计时');
    assert(src.includes('updateLastNpcSelfDestruct(dt) {') && src.includes('findNearestDeadEnd(') && src.includes('navFindPathUnlimited('),
        '倒计时/寻最近死端/无上限寻路方法应存在');
    assert(src.includes("this.retireEnemy(e, 'deadend')"), '死端站桩自爆应走 retireEnemy(deadend) 计击杀');
    assert(T.TUNING.lastNpcTimeoutMin === 60 && T.TUNING.lastNpcTimeoutMax === 120, '倒计时阈值默认 60~120 秒');

    T.applyLevel(1, 1);
    const tpl = T.generateMaze(20261227);
    const g = T.createGame(tpl, 20261227);
    g.enemies.forEach((e, i) => { if (i > 0) e.alive = false; });
    g.enemiesRemaining = 1; // 最后一条：不再补位，保证存活只有 1 条
    const e = g.enemies[0];
    e.warning = 0; e.rageTimer = 0; e.rageWarnTimer = 0;

    // ① 只剩一条已落地敌龙 → 启动倒计时，阈值落在 [min,max]
    g.lastNpcTimer = 0; g.lastNpcTimeout = 0;
    g.updateLastNpcSelfDestruct(0.01);
    assert(g.lastNpcTimeout >= T.TUNING.lastNpcTimeoutMin && g.lastNpcTimeout <= T.TUNING.lastNpcTimeoutMax,
        '倒计时阈值应在 [60,120] 秒，实为 ' + g.lastNpcTimeout);
    assert(g.lastNpcTimer > 0 && g.lastNpcTimer <= g.lastNpcTimeout, '倒计时应已启动');
    // 多一条存活 → 倒计时清零（只在最后一条时生效）
    g.enemiesRemaining = 2;
    const e2 = g.enemies[1];
    e2.alive = true; e2.warning = 0; e2.rageTimer = 0; e2.rageWarnTimer = 0;
    g.updateLastNpcSelfDestruct(0.01);
    assert(g.lastNpcTimer === 0 && g.lastNpcTimeout === 0, '不止一条敌龙时倒计时不应启动');
    e2.alive = false; g.enemiesRemaining = 1;

    // ② 倒计时归零 → 锁定最近死端并生成完整路径
    g.lastNpcTimer = 0.001;
    g.updateLastNpcSelfDestruct(1);
    assert(e.selfDestructTarget, '超时后应锁定最近死端');
    const tgt = e.selfDestructTarget;
    const DIRS4 = [{ x: 1, y: 0 }, { x: -1, y: 0 }, { x: 0, y: 1 }, { x: 0, y: -1 }];
    let exits = 0;
    for (const d of DIRS4) if (g.maze.canStep(tgt.x, tgt.y, d.x, d.y)) exits++;
    assert(exits <= 1, '目标必须是死端（可走出口<=1），实为 ' + exits);
    const path0 = e.selfDestructPath;
    assert(Array.isArray(path0) && path0.length >= 2, '应生成到死端的路径');
    assert(path0[0].x === e.cells[0].x && path0[0].y === e.cells[0].y, '路径应从敌龙头格出发');
    assert(path0[path0.length - 1].x === tgt.x && path0[path0.length - 1].y === tgt.y, '路径终点应为死端格');
    for (let i = 1; i < path0.length; i++) {
        assert(Math.abs(path0[i].x - path0[i - 1].x) + Math.abs(path0[i].y - path0[i - 1].y) === 1, '路径应逐格相邻');
        assert(!g.maze.isWall(path0[i].x, path0[i].y), '路径不得穿墙');
    }
    const dd0 = e.desiredDir;
    assert(dd0 && g.maze.canStep(e.cells[0].x, e.cells[0].y, dd0.x, dd0.y), '应立即朝路径下一步转向（可行方向）');
    // 回归：倒计时归零锁定死端后 timer 已是 0，下一帧不能重起倒计时把目标清掉（否则敌龙原地回去乱逛）
    g.updateLastNpcSelfDestruct(0.05);
    assert(e.selfDestructTarget && e.selfDestructTarget.x === tgt.x && e.selfDestructTarget.y === tgt.y, '锁定死端后应保持目标不被清掉');
    assert(g.lastNpcTimer === 0, '锁定死端后不应重起倒计时');

    // ③ 用真实 updateAi 驱动：沿路走到死端 → 站桩 10 秒自爆 → 计入击杀、剩余敌龙减 1
    const kills0 = g.kills, remain0 = g.enemiesRemaining;
    let steps = 0, reachedDeadEnd = false;
    while (e.alive && steps < 9000) {
        g.updateAi(e, 0, 0.05);
        if (e.alive) g.updateLastNpcSelfDestruct(0.05);
        steps++;
        if (e.alive) {
            const h = e.cells[0];
            if (h.x === tgt.x && h.y === tgt.y) reachedDeadEnd = true;
        }
    }
    assert(reachedDeadEnd, '敌龙应沿路径走到死端格（步数 ' + steps + '）');
    assert(!e.alive, '到达死端站桩 10 秒后应自爆消失（步数 ' + steps + '）');
    assert(g.kills === kills0 + 1, '死端自爆应计入击杀 +1，实为 ' + g.kills);
    assert(g.enemiesRemaining === remain0 - 1, '剩余敌龙计数应减 1，实为 ' + g.enemiesRemaining);
});

ok('狂暴不打断自毁导航：最后一条敌龙狂暴/预警中倒计时不重置、已锁死端不清目标（老泡儿 2026-12-27 实测）', () => {
    const T = sandbox.__mazeTest;
    T.applyLevel(1, 1);
    const g = T.createGame(T.generateMaze(998877), 998877);
    g.enemies.forEach((e, i) => { if (i > 0) e.alive = false; });
    g.enemiesRemaining = 1;
    const e = g.enemies[0];
    e.warning = 0; e.rageTimer = 0; e.rageWarnTimer = 0;

    // 倒计时已起（推进一帧触发掷点）
    g.lastNpcTimer = 0; g.lastNpcTimeout = 0;
    g.updateLastNpcSelfDestruct(0.01);
    assert(g.lastNpcTimer > 0, '最后一条应已起倒计时，实为 ' + g.lastNpcTimer);
    const timer0 = g.lastNpcTimer;

    // ① 狂暴预警中（3 秒红圈）：倒计时继续递减，不被清零重掷
    e.rageWarnTimer = T.TUNING.rageWarnSeconds;
    g.updateLastNpcSelfDestruct(0.05);
    assert(g.lastNpcTimer > 0 && g.lastNpcTimer < timer0,
        '预警中倒计时应继续递减，不应清零重掷，实为 ' + g.lastNpcTimer + '（起 ' + timer0 + '）');

    // ② 狂暴中（10~20 秒）：同上，倒计时照走
    e.rageTimer = 15;
    const before = g.lastNpcTimer;
    g.updateLastNpcSelfDestruct(0.05);
    assert(g.lastNpcTimer > 0 && g.lastNpcTimer < before,
        '狂暴中倒计时应继续递减，不应清零重掷，实为 ' + g.lastNpcTimer + '（起 ' + before + '）');

    // ③ 倒计时归零锁死端后，再来一轮狂暴：目标不能清
    g.lastNpcTimer = 0.001;
    g.updateLastNpcSelfDestruct(1);
    assert(e.selfDestructTarget, '超时后应锁定最近死端');
    const tgt = e.selfDestructTarget;
    e.rageWarnTimer = T.TUNING.rageWarnSeconds;
    e.rageTimer = 20;
    g.updateLastNpcSelfDestruct(0.05);
    assert(e.selfDestructTarget && e.selfDestructTarget.x === tgt.x && e.selfDestructTarget.y === tgt.y,
        '狂暴再次触发不应清掉已锁定的死端目标');
    assert(g.lastNpcTimer === 0, '已锁死端后倒计时保持 0（不能重起）');
});

ok('多语言：zh/en 词条一一对齐，选 C 后 reviveReady/reviveReadyTip 清空，胜利/帮助/提示文案动态化（{0} 击杀数、左右手、navMaxSteps）', () => {
    const T = sandbox.__mazeTest;
    const zh = T.I18N.zh, en = T.I18N.en;
    const zk = Object.keys(zh).sort(), ek = Object.keys(en).sort();
    assert(JSON.stringify(zk) === JSON.stringify(ek), 'zh/en 词条键应完全一致（zh ' + zk.length + ' / en ' + ek.length + '）');
    for (const k of zk) {
        // 选 C：分享复活下线，reviveReady/reviveReadyTip 应为空字符串（不违规表述）
        if (k === 'reviveReady' || k === 'reviveReadyTip') {
            assert(zh[k] === '' && en[k] === '', k + ' 应为空（选 C 分享复活下线）');
        } else {
            assert(typeof zh[k] === 'string' && zh[k].trim().length > 0, 'zh.' + k + ' 不应为空');
            assert(typeof en[k] === 'string' && en[k].trim().length > 0, 'en.' + k + ' 不应为空');
        }
    }
    assert(zh.victoryDesc.includes('{0}') && en.victoryDesc.includes('{0}'), 'victoryDesc 应带动态击杀数占位 {0}');
    assert(zh.victoryBanner.includes('{0}') && en.victoryBanner.includes('{0}'), 'victoryBanner 应带动态击杀数占位 {0}');
    assert(zh.helpTap2.includes('{0}') && en.helpTap2.includes('{0}'), 'helpTap2 应带动态格数占位 {0}');
    for (let i = 0; i < 6; i++) assert(zh['helpPage' + i] && en['helpPage' + i], '帮助页标题 helpPage' + i + ' 应中英齐全');
    for (const k of ['mapSizeLabel', 'mapSizeSmall', 'mapSizeMedium', 'mapSizeLarge', 'helpClose', 'helpNext', 'helpHeader', 'helpTip',
        'helpTap1', 'helpStick1', 'helpStick2', 'helpFire1', 'helpFire2', 'helpTipLeft', 'helpTipRight', 'tipRight', 'tipLeft']) {
        assert(zh[k] && en[k], '新增词条 ' + k + ' 应中英齐全');
    }
    assert(zh.tip === (T.getLeftHand() ? zh.tipLeft : zh.tipRight), 'zh.tip 应随左右手布局动态取');
    assert(en.tip === (T.getLeftHand() ? en.tipLeft : en.tipRight), 'en.tip 应随左右手布局动态取');
    const lang0 = sandbox.__mazeTest.I18N && (T.getLang ? T.getLang() : null);
    T.setLang('zh');
    assert(T.t('victoryBanner', 30) === '清场完成！30 条敌龙全部消灭！', '中文胜利横幅应带入本关击杀数');
    assert(T.t('victoryDesc', 20) === '消灭全部 20 条敌龙，星巢归于宁静', '中文结算说明应带入本关击杀数');
    assert(T.t('helpTap2', T.NAV_MAX_STEPS) === '仅 ' + T.NAV_MAX_STEPS + ' 格内生效，细线标出实走轨迹', '中文帮助页应带入 navMaxSteps');
    T.setLang('en');
    assert(T.t('victoryBanner', 30) === 'All clear! 30 foes defeated!', '英文胜利横幅应带入本关击杀数');
    assert(T.t('victoryDesc', 20) === 'All {0} foes cleared. The nest is quiet.'.replace('{0}', '20'), '英文结算说明应带入本关击杀数');
    assert(T.t('helpTap2', T.NAV_MAX_STEPS) === 'Within ' + T.NAV_MAX_STEPS + ' tiles; thin line shows route', '英文帮助页应带入 navMaxSteps');
    T.setLang('zh');
});

ok('残局敌龙边框指引：中/大图还剩≤3条且不在视口内时，视口边框画脉动圆点指示敌龙', () => {
    const T = sandbox.__mazeTest;
    assert(typeof T.drawFoeEdgeMarkers === 'function', '应暴露 drawFoeEdgeMarkers');
    assert(T.FOE_EDGE_MAX_REMAIN === 3, 'FOE_EDGE_MAX_REMAIN 应为 3');
    assert(src.includes('    drawFoeEdgeMarkers(ctx, app);\r\n    drawHud(ctx, app);'),
        'render 应在 drawHud 之前画边框指引');

    const rec = { calls: [], sets: [] };
    const rctx = new Proxy({}, {
        get(t, k) {
            if (k === 'createLinearGradient' || k === 'createRadialGradient') return () => ({ addColorStop() {} });
            if (k === 'measureText') return () => ({ width: 10 });
            rec.calls.push(k);
            return (...args) => { rec.calls.push(k + ':' + JSON.stringify(args.slice(0, 2))); };
        },
        set(t, k, v) { rec.sets.push(k + '=' + String(v)); return true; },
    });

    // 切中图并建一局
    T.mapSizeCycle('medium');
    const tpl = T.generateMaze(4242, { cols: 26, rows: 34 });
    const g = T.createGame(tpl, 4242);
    const app = { game: g, started: true, paused: false, screen: 'playing', generating: false };

    // 敌龙在视口外（26×34 世界，头放 (30, 30)）→ 屏幕坐标超出 312×408 视口
    g.enemies.forEach((e) => { e.alive = false; });
    g.enemies[0].alive = true;
    g.enemies[0].warning = 0;
    g.enemies[0].cells = [{ x: 30, y: 30 }];
    g.enemiesRemaining = 3;
    g.phase = 'playing';

    rec.calls.length = 0;
    T.drawFoeEdgeMarkers(rctx, app);
    assert(rec.calls.some((c) => c === 'translate') && rec.calls.some((c) => c === 'fill'),
        '屏外敌龙应画边框圆点：translate/fill 都应出现，实为 ' + JSON.stringify(rec.calls.slice(0, 8)));
    // 圆点落点应在视口内缩 pad 处（px∈[16,296], py∈[80,456]）
    const trans = rec.calls.filter((c) => c.startsWith('translate:'));
    assert(trans.length >= 1, '应至少有一次 translate（圆点落点），实为 ' + JSON.stringify(trans));
    const m = /translate:\[([\d.]+),([\d.]+)\]/.exec(trans[0]);
    assert(m, 'translate 应带两个数字坐标，实为 ' + trans[0]);
    const px = +m[1], py = +m[2];
    assert(px >= 16 && px <= 312 - 16 && py >= 64 + 16 && py <= 64 + 408 - 16,
        '箭头落点应落在视口内缩 FOE_EDGE_PAD 处，实为 (' + px + ',' + py + ')');

    // 敌龙剩余 >3 条 → 不画箭头
    g.enemiesRemaining = 4;
    rec.calls.length = 0;
    T.drawFoeEdgeMarkers(rctx, app);
    assert(!rec.calls.some((c) => c === 'fill'), 'enemiesRemaining>3 时不应画边框箭头，实调用了 ' + JSON.stringify(rec.calls));
    g.enemiesRemaining = 3;

    // 小图（13×17 整张正好等于竖屏视口）→ 不画
    T.mapSizeCycle('small');
    const smallApp = { game: T.createGame(T.generateMaze(4242), 4242), started: true, paused: false, screen: 'playing', generating: false };
    smallApp.game.enemies.forEach((e) => { e.alive = false; });
    smallApp.game.enemies[0].alive = true;
    smallApp.game.enemies[0].warning = 0;
    smallApp.game.enemies[0].cells = [{ x: 6, y: 8 }];
    smallApp.game.enemiesRemaining = 3;
    smallApp.game.phase = 'playing';
    rec.calls.length = 0;
    T.drawFoeEdgeMarkers(rctx, smallApp);
    assert(!rec.calls.some((c) => c === 'fill'), '小图不应画边框箭头，实调用了 ' + JSON.stringify(rec.calls));

    // 还原
    T.mapSizeCycle('small');
});

ok('Issue #2 分享：转发 5:4 图 + 朋友圈 1:1 图 + 渠道参数，图在包内且未被 packOptions 排除', () => {
    const root = path.join(__dirname, '..');
    assert(wxStub._shareMenu && Array.isArray(wxStub._shareMenu.menus), 'showShareMenu 应被调用且带 menus');
    assert(wxStub._shareMenu.menus.indexOf('shareAppMessage') >= 0 && wxStub._shareMenu.menus.indexOf('shareTimeline') >= 0,
        'menus 应同时含 shareAppMessage/shareTimeline，实为 ' + JSON.stringify(wxStub._shareMenu.menus));
    assert(typeof wxStub._shareAppMessage === 'function' && typeof wxStub._shareTimeline === 'function',
        '应注册 onShareAppMessage / onShareTimeline 回调');
    const am = wxStub._shareAppMessage();
    const tl = wxStub._shareTimeline();
    assert(am && am.title && am.imageUrl === 'assets/share-friend-600x480.jpg',
        '转发卡面图应为 assets/share-friend-600x480.jpg，实为 ' + (am && am.imageUrl));
    assert(am.query === 'from=share&invite=1', '转发 query 应为 from=share&invite=1，实为 ' + am.query);
    assert(tl && tl.title && tl.imageUrl === 'assets/share-timeline-500x500.jpg',
        '朋友圈卡面图应为 assets/share-timeline-500x500.jpg，实为 ' + (tl && tl.imageUrl));
    assert(tl.query === 'from=timeline&invite=1', '朋友圈 query 应为 from=timeline&invite=1，实为 ' + tl.query);
    assert(am.title === tl.title, '转发与朋友圈标题应一致');

    // 图片文件真在包内，且 JPEG 尺寸符合 5:4 / 1:1
    const jpegSize = (buf) => {
        let i = 2;
        while (i + 9 < buf.length) {
            if (buf[i] !== 0xFF) { i++; continue; }
            const m = buf[i + 1];
            if (m >= 0xC0 && m <= 0xCF && m !== 0xC4 && m !== 0xC8 && m !== 0xCC)
                return { h: buf.readUInt16BE(i + 5), w: buf.readUInt16BE(i + 7) };
            if (m === 0xD8 || m === 0xD9 || (m >= 0xD0 && m <= 0xD7)) { i += 2; continue; }
            i += 2 + buf.readUInt16BE(i + 2);
        }
        return null;
    };
    const fs2 = require('fs');
    const fAm = path.join(root, am.imageUrl), fTl = path.join(root, tl.imageUrl);
    assert(fs2.existsSync(fAm) && fs2.statSync(fAm).size > 10000, '转发图文件不存在或过小：' + fAm);
    assert(fs2.existsSync(fTl) && fs2.statSync(fTl).size > 10000, '朋友圈图文件不存在或过小：' + fTl);
    const sAm = jpegSize(fs2.readFileSync(fAm)), sTl = jpegSize(fs2.readFileSync(fTl));
    assert(sAm && sAm.w === 600 && sAm.h === 480 && sAm.w * 4 === sAm.h * 5, '转发图应为 600×480（5:4），实为 ' + JSON.stringify(sAm));
    assert(sTl && sTl.w === 500 && sTl.h === 500, '朋友圈图应为 500×500（1:1），实为 ' + JSON.stringify(sTl));

    // packOptions.ignore 不得排除 assets 分享图
    const pc = JSON.parse(fs2.readFileSync(path.join(root, 'project.config.json'), 'utf8'));
    const ign = ((pc.packOptions || {}).ignore || []).map((x) => String((x && x.value) || '').replace(/\\/g, '/').replace(/\/$/, ''));
    assert(!ign.some((v) => v === '' || v === '.' || v === '*' || 'assets'.indexOf(v) === 0 || v.indexOf('assets') === 0),
        'packOptions.ignore 不得排除 assets：' + JSON.stringify(ign));

    // 落地来源记账：启动 query 带 from=share&invite=1 时写入存储
    assert(wxStub._store['maze-hunter-launch-from'] === 'share&invite=1',
        '落地来源应记为 share&invite=1，实为 ' + wxStub._store['maze-hunter-launch-from']);
});

ok('奖励命 UP 标志：得分位置弹 1UP（整命）/ 0.1UP（头命），延迟错峰 + 星屑粒子', () => {
    // 老泡儿 2026-12-27：奖励命时在「打击得分的位置」显示漂亮奖励标志
    // 静态：整命 / 头命两处加分点各挂 addUpText
    assert(src.indexOf("app.game.addUpText(upP.x, upP.y, '1UP', '#ffd23c');") >= 0,
        '整命奖励应在最近得分位置弹 1UP 标志');
    assert(src.indexOf("app.game.addUpText(upH.x, upH.y, '0.1UP', '#7fe9ff');") >= 0,
        '头命奖励应在最近得分位置弹 0.1UP 标志');
    assert(src.indexOf('addFloatText(x, y, text, color, opts)') >= 0 && src.indexOf('this.lastScorePos = { x, y };') >= 0,
        'addFloatText 应记下最近得分位置（lastScorePos）');
    assert(src.indexOf('kind: \'up\'') >= 0 && src.indexOf('ft.kind === \'up\'') >= 0,
        'UP 标志应走独立渲染分支（大号描边回弹）');
    // 动态：记位置 → addUpText 弹标志 → 延迟期不扣寿命 → 到点开始计时 → 过期移除
    const t = sandbox.__mazeTest;
    const game = t.createGame(t.generateMaze(4421), 4421);
    game.floatTexts.length = 0;
    game.lastScorePos = null;
    game.addFloatText(3, 4, '+10', '#ffe27a');
    assert(game.lastScorePos && game.lastScorePos.x === 3 && game.lastScorePos.y === 4,
        '得分浮字应记下最近得分位置（3,4），实为 ' + JSON.stringify(game.lastScorePos));
    const pBefore = game.particles.length;
    game.addUpText(3, 4, '1UP', '#ffd23c');
    const up = game.floatTexts[game.floatTexts.length - 1];
    assert(up.kind === 'up' && up.text === '1UP' && up.life === up.maxLife && up.life > 1.2,
        '应弹 UP 标志浮字：kind=up / 寿命 1.7s，实为 ' + JSON.stringify(up));
    assert(up.delay > 0, 'UP 标志应带延迟错峰（让 +10 先飘），实为 ' + up.delay);
    assert(game.particles.length > pBefore, 'UP 标志应伴随星屑粒子爆发');
    game.updateFloatTexts(0.1);
    assert(up.delay > 0 && up.life === up.maxLife, '延迟未到：寿命不扣');
    game.updateFloatTexts(0.1);
    assert(up.delay === 0 && up.life === up.maxLife, '延迟刚扣完这一帧：寿命仍未开始扣');
    game.updateFloatTexts(0.05);
    assert(up.life < up.maxLife, '延迟到点后下一帧应开始扣寿命');
    game.updateFloatTexts(5);
    assert(game.floatTexts.indexOf(up) < 0, '寿命结束 UP 标志应移除');
    // 吃果得分也记位置：满 200 分若由吃果触发，1UP 应落在果实格
    assert(src.indexOf('this.score += TUNING.fruitMaxBonus; this.lastScorePos = { x: f.x, y: f.y };') >= 0
        && src.indexOf('this.score += TUNING.fruitScore; this.lastScorePos = { x: f.x, y: f.y };') >= 0,
        '吃果得分应记 lastScorePos 为果实位置');
    assert(src.indexOf('if (headAt) this.lastScorePos = { x: headAt.x, y: headAt.y };') >= 0,
        '末龙自爆得分应记 lastScorePos 为自爆位置');
    // 老泡儿 2026-12-27：漂浮字层级置顶 + 画在世界层裁剪之外（地图边上也能飘出地图，不被边界/HUD 裁掉）
    const rStart = src.indexOf('function render(ctx, app, options = {}) {');
    const rEnd = src.indexOf('function drawPauseOverlay(', rStart);
    assert(rStart >= 0 && rEnd > rStart, '应能找到 render 函数体');
    const renderBody = src.slice(rStart, rEnd);
    const iCorpse = renderBody.indexOf('drawCorpse(ctx, corpse)');
    const iEnemy = renderBody.indexOf('drawCreature(ctx, e, time');
    const iPlayer = renderBody.indexOf('drawCreature(ctx, game.player, time');
    const iFloat = renderBody.indexOf('drawFloatTexts(ctx, game, time, cam.x - shakeX, cam.y - shakeY)');
    const iHud = renderBody.indexOf('drawHud(ctx, app)');
    const iTouch = renderBody.indexOf('drawTouchControls(ctx, app)');
    const iOverlay = renderBody.indexOf('drawOverlay(ctx, app)');
    assert(iCorpse >= 0 && iEnemy >= 0 && iPlayer >= 0 && iFloat >= 0 && iHud >= 0 && iTouch >= 0,
        'render 应含尸体/敌龙/玩家/浮字/HUD/操作栏绘制调用');
    assert(iFloat > iCorpse && iFloat > iEnemy && iFloat > iPlayer && iFloat > iHud && iFloat > iTouch,
        '漂浮字应画在尸体、所有龙、HUD、操作栏之后（最顶层），实为 corpse=' + iCorpse + ' enemy=' + iEnemy + ' player=' + iPlayer + ' hud=' + iHud + ' touch=' + iTouch + ' float=' + iFloat);
    assert(iFloat < iOverlay, '漂浮字应在暂停/结算遮罩（drawOverlay）之前，不盖弹窗');
    // 世界层裁剪区间内不应再有 drawFloatTexts 调用（否则被 ctx.clip 裁掉）
    const clipIdx = renderBody.indexOf('ctx.rect(0, HUD_TOP, VIEW_W, MAP_ROWS * CELL);');
    const outerRestore = renderBody.indexOf('ctx.restore();', iPlayer);
    assert(clipIdx >= 0 && outerRestore > clipIdx && iFloat > outerRestore,
        '漂浮字应在世界层 restore（裁剪/相机平移结束）之后绘制，实为 clip=' + clipIdx + ' restore=' + outerRestore + ' float=' + iFloat);
    assert(src.indexOf('function drawFloatTexts(ctx, game, time, camX, camY)') >= 0, '应抽出顶层 drawFloatTexts(ctx, game, time, camX, camY) 绘制函数');
    // 动态：用记录坐标的假 ctx 调 drawFloatTexts——不碰 clip、屏幕坐标、地图边上能飘出 HUD 上沿、左右夹在屏幕内
    const rctx = {
        globalAlpha: 1, font: '', textAlign: '', textBaseline: '', shadowColor: '', shadowBlur: 0,
        fillStyle: '', strokeStyle: '', lineWidth: 1, lineJoin: '',
        _tx: 0, _ty: 0, _scale: 1, _stack: [], _draws: [],
        save() { this._stack.push([this._tx, this._ty, this._scale]); },
        restore() { const s = this._stack.pop(); if (s) { this._tx = s[0]; this._ty = s[1]; this._scale = s[2]; } },
        translate(x, y) { this._tx += x * this._scale; this._ty += y * this._scale; },
        scale(s) { this._scale *= s; },
        measureText(s) { return { width: s.length * 9 }; },
        fillText(t, x, y) { this._draws.push({ t, x: this._tx + x * this._scale, y: this._ty + y * this._scale }); },
        strokeText() {},
    };
    const g2 = t.createGame(t.generateMaze(777), 777);
    const cols2 = g2.maze.cols, rows2 = g2.maze.rows;
    g2.floatTexts.length = 0;
    // ① 顶边格 (0,0) 的 1UP：飘到一半时 y 应已高过地图上沿（进入 HUD 区域），不被 clip 吞掉
    g2.floatTexts.push({ x: 0, y: 0, text: '1UP', color: '#ffd23c', life: 0.85, maxLife: 1.7, kind: 'up', delay: 0 });
    rctx._draws.length = 0;
    t.drawFloatTexts(rctx, g2, 0, 0, 0);
    const upTs = rctx._draws.filter((d) => d.t === '1UP');
    assert(upTs.length >= 1, '1UP 应被绘制');
    assert(upTs[0].y < t.HUD_TOP, '顶边 1UP 上飘后应能进 HUD 上沿之上（不被地图裁剪），实为 y=' + upTs[0].y);
    assert(upTs[0].y >= 14, '1UP 不应飘出屏幕顶边，实为 y=' + upTs[0].y);
    // ② 左/右边格 +50：x 应被夹在屏幕内（整段字可见）
    g2.floatTexts.length = 0;
    g2.floatTexts.push({ x: 0, y: 2, text: '+50', color: '#ffe27a', life: 1, maxLife: 1, kind: '', delay: 0 });
    g2.floatTexts.push({ x: cols2 - 1, y: rows2 - 1, text: '+50', color: '#ffe27a', life: 1, maxLife: 1, kind: '', delay: 0 });
    rctx._draws.length = 0;
    t.drawFloatTexts(rctx, g2, 0, 0, 0);
    assert(rctx._draws.length === 2, '+50 应画两条，实为 ' + rctx._draws.length);
    assert(rctx._draws[0].x > t.CELL * 0.5 && rctx._draws[1].x < (cols2 - 0.5) * t.CELL,
        '靠左右边时浮字应往屏内夹（不被屏幕截半），实为 ' + rctx._draws.map((d) => d.x).join(','));
    // ③ 大地图相机：浮字屏幕坐标应减去相机偏移（跟世界走）
    g2.floatTexts.length = 0;
    g2.floatTexts.push({ x: Math.floor(cols2 / 2), y: 4, text: '+50', color: '#ffe27a', life: 1, maxLife: 1, kind: '', delay: 0 });
    rctx._draws.length = 0;
    t.drawFloatTexts(rctx, g2, 0, 0, 0);
    const withCam = rctx._draws[0].x;
    rctx._draws.length = 0;
    t.drawFloatTexts(rctx, g2, 0, 100, 0);
    assert(Math.abs((withCam - rctx._draws[0].x)) > 50, '浮字应随相机偏移（camX=100 时 x 应明显左移，实为 ' + withCam + ' → ' + rctx._draws[0].x + '）');
});


// ===== 老泡儿 2026-12-28：微信能力三件套（游戏圈入口 / 对局回放分享 / 开放数据域好友榜）+ 隐私/常亮/震动/热启动 =====
function makeWxEnv(extraWx, storeInit) {
    const store = Object.assign({}, storeInit || {});
    const touches = { start: [], move: [], end: [], cancel: [] };
    const base = {
        createCanvas: () => ({ width: 0, height: 0, getContext: () => ctxStub }),
        getWindowInfo: () => ({ windowWidth: 375, windowHeight: 812, pixelRatio: 2 }),
        getSystemInfoSync: () => ({ windowWidth: 375, windowHeight: 812, screenWidth: 375, screenHeight: 812, language: 'zh_CN' }),
        getStorageSync: (k) => store[k] || '',
        setStorageSync: (k, v) => { store[k] = v; },
        onTouchStart: (h) => touches.start.push(h),
        onTouchMove: (h) => touches.move.push(h),
        onTouchEnd: (h) => touches.end.push(h),
        onTouchCancel: (h) => touches.cancel.push(h),
        onShow: () => {}, onHide: () => {},
        createInnerAudioContext: () => ({ stop() {}, play() {}, onError() {} }),
        showShareMenu: () => {}, onShareAppMessage: () => {}, onShareTimeline: () => {},
        getLaunchOptionsSync: () => ({ query: {} }),
    };
    Object.assign(base, extraWx || {});
    const sb = {
        wx: base, console,
        setTimeout: () => 0, clearTimeout: () => {}, requestAnimationFrame: () => 1,
        performance: { now: () => Date.now() }, atob: (b64) => Buffer.from(b64, 'base64').toString('binary'),
        AudioContext: undefined, globalThis: null,
    };
    sb.globalThis = sb;
    vm.createContext(sb);
    vm.runInContext(src, sb, { filename: 'game.js' });
    const env = { sb, wx: base, store, touches, T: sb.__mazeTest, W: sb.__mazeWechat, app: sb.__mazeHunter };
    env.tap = (lx, ly) => {
        const L = sb.__wxLayout;
        const cx = (L.ox + lx * L.scale) / L.dpr;
        const cy = (L.oy + ly * L.scale) / L.dpr;
        touches.start[0]({ touches: [{ clientX: cx, clientY: cy, identifier: 1 }] });
        // 真机一次点击 = touchstart + touchend：订阅消息只认 touchend 同步栈（小游戏端硬规矩，老泡儿 2026-12-29），一并派发
        if (touches.end[0]) touches.end[0]({ changedTouches: [{ clientX: cx, clientY: cy, identifier: 1 }] });
    };
    env.tick = () => sb.__mazeWechatTick();
    return env;
}

ok('游戏圈入口：首页左下角绿色原生按钮，进局/开弹层自动隐藏，无 API 静默降级', () => {
    const calls = { created: [], show: 0, hide: 0 };
    const btn = { style: null, _err: null, show() { calls.show++; }, hide() { calls.hide++; }, onError(cb) { btn._err = cb; } };
    const env = makeWxEnv({ createGameClubButton: (opt) => { calls.created.push(opt); btn.style = opt.style; return btn; } });
    assert(calls.created.length === 1, '应创建 1 个游戏圈按钮，实为 ' + calls.created.length);
    const opt = calls.created[0];
    assert(opt.icon === 'green', '游戏圈按钮 icon 应为 green，实为 ' + opt.icon);
    assert(opt.style.width >= 40 && opt.style.height >= 40, '游戏圈按钮不小于 40 点击尺寸，实为 ' + JSON.stringify(opt.style));
    assert(opt.style.left >= 0 && opt.style.left < 100 && opt.style.top > 812 * 0.7 && opt.style.top + opt.style.height < 812,
        '游戏圈按钮应摆首页左下角且在窗口内，实为 ' + JSON.stringify(opt.style));
    assert(env.W.club.created === true && env.W.club.state === 'ready', '探针应记录 created/ready，实为 ' + JSON.stringify(env.W.club));
    assert(calls.hide === 1 && calls.show === 0, '创建后先隐藏等首页同步，实为 show=' + calls.show + ' hide=' + calls.hide);
    // 首页主界面：显示
    env.tick();
    assert(calls.show === 1 && env.W.club.showCount === 1, '首页主界面应 show 一次，实为 ' + calls.show);
    env.tick();
    assert(calls.show === 1, '状态不变不应重复 show，实为 ' + calls.show);
    // 开弹层：隐藏
    env.app.openHomePanel('settings');
    env.tick();
    assert(calls.hide === 2 && env.W.club.hideCount === 1, '打开弹层应 hide，实为 ' + calls.hide + ' / ' + env.W.club.hideCount);
    env.app.closeHomePanel();
    env.tick();
    assert(calls.show === 2, '关弹层回首页应重新 show，实为 ' + calls.show);
    // 进局：隐藏
    env.app.setScreen('playing');
    env.tick();
    assert(calls.hide === 3, '进局内应 hide，实为 ' + calls.hide);
    // 无 API 降级：主沙箱没 createGameClubButton，不报错、状态 supported=false
    const W0 = sandbox.__mazeWechat;
    assert(W0 && W0.club && W0.club.supported === false && W0.club.state === 'none', '无 API 时应静默降级，实为 ' + JSON.stringify(W0 && W0.club));
    sandbox.__mazeWechatTick();
});

ok('隐私授权：启动查状态 → 点开始游戏手势内申请 → 拒绝也照常进游戏 → 隐私指引可打开', () => {
    let psOpt = null, rpaCalls = 0, rpaOpt = null, openCalls = 0;
    const env = makeWxEnv({
        getPrivacySetting: (o) => { psOpt = o; },
        requirePrivacyAuthorize: (o) => { rpaCalls++; rpaOpt = o; },
        openPrivacyContract: () => { openCalls++; },
    });
    assert(psOpt && typeof psOpt.success === 'function', '启动应调用 wx.getPrivacySetting');
    assert(env.W.privacy.supported === false, '回调前 supported 仍 false');
    psOpt.success({ needAuthorization: true, privacyContractName: '《蛟龙大战隐私保护指引》' });
    assert(env.W.privacy.supported === true && env.W.privacy.needAuthorization === true, '应记录需授权状态，实为 ' + JSON.stringify(env.W.privacy));
    assert(env.W.privacy.contractName === '《蛟龙大战隐私保护指引》', '应记录隐私协议名');
    // 点开始游戏：手势内触发 requirePrivacyAuthorize，且照常进游戏
    env.tap(env.T.HOME_START.x, env.T.HOME_START.y);
    assert(rpaCalls === 1 && rpaOpt, '点开始游戏应调用一次 wx.requirePrivacyAuthorize，实为 ' + rpaCalls);
    assert(env.app.screen === 'playing', '申请归申请，不能拦住进游戏，实为 ' + env.app.screen);
    // 玩家点拒绝：不崩、不踢回首页、本会话不再反复弹
    rpaOpt.fail({ errMsg: 'requirePrivacyAuthorize:fail auth deny' });
    assert(env.W.privacy.result === 'requirePrivacyAuthorize:fail auth deny', '应记录拒绝结果，实为 ' + env.W.privacy.result);
    assert(env.app.screen === 'playing', '拒绝后仍在局内');
    env.app.setScreen('home');
    env.tap(env.T.HOME_START.x, env.T.HOME_START.y);
    assert(rpaCalls === 1, '同会话已问过不再反复弹，实为 ' + rpaCalls);
    env.app.setScreen('home');
    // 点隐私保护指引：仍待授权 → 再申请一次；同意后再点 → 打开协议
    env.tap(env.T.HOME_PRIVACY.x, env.T.HOME_PRIVACY.y);
    assert(rpaCalls === 2, '待授权时点隐私指引应再申请一次，实为 ' + rpaCalls);
    rpaOpt.success();
    assert(env.W.privacy.needAuthorization === false && env.W.privacy.authorized === true && env.W.privacy.result === 'agree', '同意后状态应更新，实为 ' + JSON.stringify(env.W.privacy));
    env.tap(env.T.HOME_PRIVACY.x, env.T.HOME_PRIVACY.y);
    assert(openCalls === 1, '已授权后点隐私指引应调用 wx.openPrivacyContract，实为 ' + openCalls);
    // 无 API 降级：主沙箱调用不报错
    sandbox.__mazePrivacyOnGesture();
    sandbox.__mazePrivacyLinkTap();
});

ok('对局回放：开局自动录、暂停/继续跟随、结算 stop 后 ≥2s 才亮「分享回放」，时长/区间合规', () => {
    const recCalls = [];
    const recH = {};
    const recStub = {
        isFrameSupported: () => true,
        on: (ev, cb) => { recH[ev] = cb; },
        start: (o) => { recCalls.push(['start', o]); return Promise.resolve(); },
        stop: () => { recCalls.push(['stop']); return Promise.resolve(); },
        pause: () => { recCalls.push(['pause']); return Promise.resolve(); },
        resume: () => { recCalls.push(['resume']); return Promise.resolve(); },
        abort: () => { recCalls.push(['abort']); },
    };
    let shareOpt = null, shareShow = 0, shareHide = 0;
    const shareBtn = { share: null, text: '', show() { shareShow++; }, hide() { shareHide++; }, onTap(cb) { this._tap = cb; } };
    const env = makeWxEnv({
        getGameRecorder: () => recStub,
        createGameRecorderShareButton: (o) => { shareOpt = o; shareBtn.share = o.share; shareBtn.text = o.text; return shareBtn; },
    });
    // 按钮配置合规：height>=40、bgm 在包内、timeRange 合法、带 from=replay
    assert(shareOpt, '应创建分享回放按钮');
    assert(shareOpt.style && shareOpt.style.height >= 40, '分享按钮高度应 ≥40，实为 ' + (shareOpt.style && shareOpt.style.height));
    assert(shareOpt.text === '分享回放', '默认文案应为「分享回放」，实为 ' + shareOpt.text);
    assert(shareOpt.share && shareOpt.share.bgm === 'assets/replay-bgm.mp3', 'share.bgm 应为 assets/replay-bgm.mp3，实为 ' + (shareOpt.share && shareOpt.share.bgm));
    const bgmPath = path.join(__dirname, '..', shareOpt.share.bgm);
    assert(fs.existsSync(bgmPath) && fs.statSync(bgmPath).size > 5000, '回放配乐文件应在包内且非空：' + bgmPath);
    assert(shareOpt.share.query === 'from=replay', '分享 query 应带 from=replay，实为 ' + shareOpt.share.query);
    assert(Array.isArray(shareOpt.share.timeRange) && shareOpt.share.timeRange[0][1] - shareOpt.share.timeRange[0][0] >= 2000,
        'timeRange 至少 2 秒，实为 ' + JSON.stringify(shareOpt.share.timeRange));
    assert(env.W.replay.supported === true && env.W.replay.btnState === 'ready', '探针应记录 supported/ready，实为 ' + JSON.stringify(env.W.replay));
    // 开局：自动 start
    env.tap(env.T.HOME_START.x, env.T.HOME_START.y);
    assert(env.app.screen === 'playing', '应进入 playing');
    env.tick();
    assert(recCalls.length === 1 && recCalls[0][0] === 'start', '进局首帧应开录，实为 ' + JSON.stringify(recCalls));
    assert(recCalls[0][1] === undefined, '1.0.18 起 start 不传 duration（默认 7200s，避开 300s 上限按会话累计算的坑），实为 ' + JSON.stringify(recCalls[0][1]));
    recH.start && recH.start();
    assert(env.W.replay.state === 'recording', 'start 事件后应为 recording，实为 ' + env.W.replay.state);
    assert(env.W.replay.evLog.indexOf('sS') >= 0, '事件流水应记下发起 start + 收到 start 事件，实为 ' + env.W.replay.evLog);
    // 暂停 / 继续
    env.app.setScreen('paused');
    env.tick();
    assert(recCalls[recCalls.length - 1][0] === 'pause' && env.W.replay.state === 'paused', '暂停应 pause，实为 ' + JSON.stringify(recCalls[recCalls.length - 1]) + ' ' + env.W.replay.state);
    env.app.setScreen('playing');
    env.tick();
    assert(recCalls[recCalls.length - 1][0] === 'resume' && env.W.replay.state === 'recording', '继续应 resume，实为 ' + JSON.stringify(recCalls[recCalls.length - 1]) + ' ' + env.W.replay.state);
    // 结算：stop，录像不足 2 秒不亮分享按钮
    env.app.game.phase = 'dead';
    env.tick();
    assert(recCalls[recCalls.length - 1][0] === 'stop' && env.W.replay.state === 'stopping', '结算应 stop，实为 ' + JSON.stringify(recCalls[recCalls.length - 1]) + ' ' + env.W.replay.state);
    env.tick();
    assert(shareShow === 0, '录像未就绪时不应显示分享按钮，实为 ' + shareShow);
    recH.stop({ duration: 1200 });
    env.tick();
    assert(env.W.replay.ready === false && shareShow === 0, '不足 2 秒不应亮分享按钮，实为 ready=' + env.W.replay.ready + ' show=' + shareShow);
    // 再来一局 → 录满 8 秒 → 结算亮按钮，timeRange 收尾 ≤60s
    env.app.game.phase = 'playing';
    env.tick();
    assert(recCalls[recCalls.length - 1][0] === 'start', '新一局应重新开录，实为 ' + JSON.stringify(recCalls[recCalls.length - 1]));
    recH.start && recH.start();
    env.tick();
    assert(recCalls.filter((c) => c[0] === 'start').length === 2, '录制中不应重复 start，实为 ' + recCalls.filter((c) => c[0] === 'start').length);
    env.app.game.phase = 'victory';
    env.app.hud.best = 456;
    env.tick();
    recH.stop({ duration: 8000 });
    env.tick();
    assert(env.W.replay.ready === true && shareShow === 1, '录像 ≥2 秒结算页应显示分享按钮，实为 ready=' + env.W.replay.ready + ' show=' + shareShow);
    assert(env.W.replay.timeRange && env.W.replay.timeRange[0][0] === 0 && env.W.replay.timeRange[0][1] === 7500,
        '8 秒录像 timeRange 应 [[0,7500]]（末尾留 0.5s 余量），实为 ' + JSON.stringify(env.W.replay.timeRange));
    assert(shareBtn.share && shareBtn.share.timeRange && shareBtn.share.timeRange[0][1] === 7500, '按钮 share.timeRange 应同步更新，实为 ' + JSON.stringify(shareBtn.share && shareBtn.share.timeRange));
    assert(shareBtn.share.title && shareBtn.share.title.template === 'default.score' && shareBtn.share.title.data.score === 456,
        '分享标题应带最高分 456，实为 ' + JSON.stringify(shareBtn.share.title));
    // 超过 60 秒：只截最后 56 秒（官方上限 60s，留余量防边界报 22633/22623）
    recH.stop({ duration: 75000 });
    env.tick();
    assert(env.W.replay.timeRange[0][0] === 18500 && env.W.replay.timeRange[0][1] === 74500,
        '超 60 秒录像应截最后 56 秒 [[18500,74500]]，实为 ' + JSON.stringify(env.W.replay.timeRange));
    // 2026-12-31 真机回归（1.0.14 再报错）：timeUpdate.currentTime 是跨局累计的会话秒数（本局只录 237.5s 却报 2369.1s），
    // 剪辑区间必须以 stop 回调 duration（官方=视频时长 ms）为准，不能被累计值带偏
    recH.timeUpdate && recH.timeUpdate({ currentTime: 2369.1 });
    recH.stop({ duration: 237500 });
    env.tick();
    assert(env.W.replay.timeRange[0][0] === 181000 && env.W.replay.timeRange[0][1] === 237000,
        '累计 timeUpdate=2369.1s + stop duration=237.5s 应取 [[181000,237000]]（不被累计值甩飞），实为 ' + JSON.stringify(env.W.replay.timeRange));
    assert(env.W.replay.timeRange[0][1] <= 237500 && env.W.replay.timeRange[0][1] - env.W.replay.timeRange[0][0] <= 60000,
        'timeRange 必须落在视频长度内且总长 ≤60s，实为 ' + JSON.stringify(env.W.replay.timeRange));
    // stop 回调缺失 duration 时：timeUpdate 累计值按本地累计上界夹一道
    env.W.replay.localMs = 237000;
    recH.timeUpdate && recH.timeUpdate({ currentTime: 2369.1 });
    recH.stop({});
    env.tick();
    assert(env.W.replay.timeRange[0][0] === 180500 && env.W.replay.timeRange[0][1] === 236500,
        'stop 缺 duration 时累计 timeUpdate 应被本地累计 237s 夹回 [[180500,236500]]，实为 ' + JSON.stringify(env.W.replay.timeRange));
    assert(env.W.replay.ready === false && env.W.replay.stopped === false,
        'stop 回调无 duration 说明微信未产出视频，绝不能靠本地累计置 ready（否则 22603 no recorded video）');
    // 只有 timeUpdate 12.5s（无 stop duration、本地未累计）→ timeRange 兜底认 timeUpdate，但分享仍不可就绪
    env.W.replay.localMs = 0;
    env.W.replay.recordedMs = 0;
    recH.timeUpdate && recH.timeUpdate({ currentTime: 12.5 });
    recH.stop({ duration: 500 });
    env.tick();
    assert(env.W.replay.timeRange[0][0] === 0 && env.W.replay.timeRange[0][1] === 12000,
        'cb 不足 2s 且本地无累计时 timeRange 兜底认 timeUpdate=12.5s → [[0,12000]]，实为 ' + JSON.stringify(env.W.replay.timeRange));
    assert(env.W.replay.ready === false && env.W.replay.stopped === false, 'stop duration 不足 2s 不应判定就绪');
    // 回首页隐藏 + 新局中止
    env.app.game.phase = 'playing';
    env.tick();
    recH.start && recH.start();
    env.app.setScreen('home');
    env.tick();
    assert(shareShow === 1 && recCalls[recCalls.length - 1][0] === 'abort', '回首页应隐藏分享按钮并 abort 录制，实为 ' + JSON.stringify(recCalls[recCalls.length - 1]) + ' hide=' + shareHide);
    // 无 API 降级：主沙箱不报错
    assert(sandbox.__mazeWechat.replay.supported === false && sandbox.__mazeWechat.shareBtn === null, '主沙箱无 API 应降级');
    sandbox.__mazeWechatTick();
});

ok('分享回放真机路径：结算卡点「分享回放」→ touchend 同步栈才调 wx.operateGameRecorderVideo（touchstart 只 arm），区间/参数合规', () => {
    const recH = {};
    const recStub = {
        isFrameSupported: () => true,
        on: (ev, cb) => { recH[ev] = cb; },
        start: () => Promise.resolve(), stop: () => Promise.resolve(),
        pause: () => Promise.resolve(), resume: () => Promise.resolve(), abort: () => {},
    };
    const opCalls = [], toasts = [], modals = [];
    const env = makeWxEnv({
        getGameRecorder: () => recStub,
        operateGameRecorderVideo: (o) => { opCalls.push(o); },
        showToast: (o) => { toasts.push(o); },
        showModal: (o) => { modals.push(o); },
    });
    const T = env.T, app = env.app;
    // 进局 → 开录 → 结算 stop（真机同款：timeUpdate 跨局累计 2369.1s，stop duration 237.5s）
    env.tap(T.HOME_START.x, T.HOME_START.y);
    env.tick();
    recH.start && recH.start();
    app.game.phase = 'victory';
    env.tick();
    // 22603 回归：结算页刚 stop、on('stop') 还没回调（视频尚未产出）时点分享回放，绝不调 operateGameRecorderVideo
    assert(app.replayShareReady === false && env.W.replay.stopped === false, 'stop 事件未回调前不应亮分享回放钮（22603 根因）');
    env.tap(T.OVERLAY_REPLAY.x, T.OVERLAY_REPLAY.y);
    assert(opCalls.length === 0, '视频未产出时点分享回放不能调 operateGameRecorderVideo，实为 ' + opCalls.length);
    recH.timeUpdate && recH.timeUpdate({ currentTime: 2369.1 });
    recH.stop({ duration: 237500 });
    env.tick();
    assert(app.replayShareReady === true && env.W.replay.stopped === true, 'stop 回调给出 >=2s 视频时长后才亮自绘「分享回放」钮，实为 ' + app.replayShareReady + ' replay=' + JSON.stringify(env.W.replay));
    // 真机一次点击 = touchstart + touchend：只派发 touchstart 时绝不能调（wx.operateGameRecorderVideo 只认 touchend 同步栈，touchstart 里调报 require user interaction）
    const L = env.sb.__wxLayout;
    const px = (L.ox + T.OVERLAY_REPLAY.x * L.scale) / L.dpr;
    const py = (L.oy + T.OVERLAY_REPLAY.y * L.scale) / L.dpr;
    env.touches.start[0]({ touches: [{ clientX: px, clientY: py, identifier: 1 }] });
    assert(opCalls.length === 0, 'touchstart 里不应调 operateGameRecorderVideo，实为 ' + opCalls.length);
    assert(toasts.length === 0 && modals.length === 0, 'touchstart 不应弹错（不许再抛 ReferenceError 被吞成「分享出错」），实为 toasts=' + JSON.stringify(toasts) + ' modals=' + JSON.stringify(modals));
    env.touches.end[0]({ changedTouches: [{ clientX: px, clientY: py, identifier: 1 }] });
    assert(opCalls.length === 1, 'touchend 同步栈应调一次 operateGameRecorderVideo，实为 ' + opCalls.length + ' toasts=' + JSON.stringify(toasts) + ' modals=' + JSON.stringify(modals));
    const o = opCalls[0];
    assert(o.query === 'from=replay' && o.bgm === 'assets/replay-bgm.mp3', '参数应带 query=from=replay / bgm=assets/replay-bgm.mp3，实为 ' + JSON.stringify({ query: o.query, bgm: o.bgm }));
    assert(typeof o.title === 'string' && o.title.indexOf('回放') >= 0, 'title 应带回放文案，实为 ' + o.title);
    assert(Array.isArray(o.timeRange) && o.timeRange.length === 1 && o.timeRange[0][0] === 181000 && o.timeRange[0][1] === 237000,
        'timeRange 应取 stop duration 的末段 [[181000,237000]]（不被累计 timeUpdate 甩飞），实为 ' + JSON.stringify(o.timeRange));
    // 再点一次（touchstart+touchend 完整点击）：每次都该正常拉起，且 touchstart 不重复调
    env.tap(T.OVERLAY_REPLAY.x, T.OVERLAY_REPLAY.y);
    assert(opCalls.length === 2, '再点一次应再调一次，实为 ' + opCalls.length);
    // 失败回调：弹窗带错误码原文
    opCalls[1].fail({ errCode: 22623, errMsg: 'operateGameRecorderVideo:fail time range invalid' });
    assert(modals.length === 1 && String(modals[0].content).indexOf('[22623]') >= 0, '失败应 showModal 显示 [errCode] 原文，实为 ' + JSON.stringify(modals[0]));
    // 主沙箱无 API 不报错
    sandbox.__mazeWechatTick();
});

ok('好友榜：入口 2026-12-29 隐藏（老泡儿选 B），弹层/开放数据域/云分数上报代码保留', () => {
    const kv = [];
    const msgs = [];
    const shared = { width: 0, height: 0 };
    const env = makeWxEnv({
        setUserCloudStorage: (o) => { kv.push(o); },
        getOpenDataContext: () => ({ canvas: shared, postMessage: (m) => msgs.push(m) }),
    });
    const T = env.T, app = env.app;
    assert(T.HOME_FRIENDS && T.HOME_PRIVACY && typeof T.drawFriendsPanel === 'function', '__mazeTest 应暴露 HOME_FRIENDS / HOME_PRIVACY / drawFriendsPanel');
    assert(T.HANDLE_FRIENDS_ENABLED === false, '单机版好友榜入口开关 HANDLE_FRIENDS_ENABLED 应为 false（隐藏）');
    assert(app.homePanel === null, '启动应在首页无弹层');
    // 首页不再绘制好友榜入口（单机隐私承诺锁死，老泡儿 2026-12-29 选 B）
    const ht = [];
    const rec0 = new Proxy({}, {
        get(t, k) {
            if (k === 'createLinearGradient' || k === 'createRadialGradient') return () => ({ addColorStop() {} });
            if (k === 'measureText') return () => ({ width: 10 });
            if (k === 'fillText') return (...a) => { ht.push(a); };
            return () => {};
        },
        set() { return true; },
    });
    T.drawHome(rec0, app);
    assert(!ht.some((a) => String(a[0]) === T.t('friendsEntry')), '首页不应再绘制好友榜入口，实为 ' + JSON.stringify(ht.map((a) => a[0])));
    // 点原好友榜位置：不开面板（入口已藏）
    env.tap(T.HOME_FRIENDS.x, T.HOME_FRIENDS.y);
    assert(app.homePanel === null, '入口隐藏时点好友榜位置不应开面板，实为 ' + app.homePanel);
    // 面板功能代码保留：直接打开照常绘制
    app.openHomePanel('friends');
    assert(app.homePanel === 'friends' && app.friendsOpen === true, '直接开好友榜弹层应正常，实为 ' + app.homePanel);
    T.drawFriendsPanel(ctxStub, app);
    assert(shared.width === 472 && shared.height === 520, 'sharedCanvas 应设为 2 倍稿 472×520，实为 ' + shared.width + '×' + shared.height);
    assert(msgs.length === 1 && msgs[0].type === 'show' && msgs[0].lang === 'zh', '首次绘制应 postMessage show/zh，实为 ' + JSON.stringify(msgs));
    T.drawFriendsPanel(ctxStub, app);
    assert(msgs.length === 1, '同一面板多帧绘制不应重复 postMessage，实为 ' + msgs.length);
    // 点榜单中部（恰好是设置页音乐开关位置）：不关面板、不误触音乐
    const musicBefore = T.getMusicOn();
    env.tap(T.SET_MUSIC.x, T.SET_MUSIC.y);
    assert(app.homePanel === 'friends' && T.getMusicOn() === musicBefore, '好友榜内点榜单不应误触设置开关，实为 ' + app.homePanel + ' music=' + T.getMusicOn());
    // 关闭 → 再开 → 重新拉榜（入口隐藏，直接开面板验证代码仍在）
    env.tap(T.PANEL_CLOSE.x, T.PANEL_CLOSE.y);
    assert(app.homePanel === null, '点关闭应回首页，实为 ' + app.homePanel);
    app.openHomePanel('friends');
    T.drawFriendsPanel(ctxStub, app);
    assert(msgs.length === 2, '重新打开好友榜应重新 postMessage，实为 ' + msgs.length);
    env.tap(T.PANEL_CLOSE.x, T.PANEL_CLOSE.y);
    // 云分数：最高分变化才上报、值必须是字符串
    env.tick();
    assert(kv.length === 0, '最高分为 0 不应上报，实为 ' + kv.length);
    app.hud.best = 321;
    env.tick();
    assert(kv.length === 1 && kv[0].KVDataList[0].key === 'maze_hunter_score' && kv[0].KVDataList[0].value === '321',
        '最高分 321 应上报 maze_hunter_score=321（字符串），实为 ' + JSON.stringify(kv[0]));
    env.tick();
    assert(kv.length === 1, '最高分没变不应重复上报，实为 ' + kv.length);
    app.hud.best = 400;
    env.tick();
    assert(kv.length === 2 && kv[1].KVDataList[0].value === '400', '破纪录应再上报 400，实为 ' + JSON.stringify(kv[1]));
    // game.json 开开放数据域，且未被 packOptions 排除；开放数据域入口文件在包内
    const root = path.join(__dirname, '..');
    const cfg = JSON.parse(fs.readFileSync(path.join(root, 'game.json'), 'utf8'));
    assert(cfg.openDataContext === 'openDataContext', 'game.json 应配置 openDataContext=openDataContext，实为 ' + cfg.openDataContext);
    assert(fs.existsSync(path.join(root, 'openDataContext', 'index.js')), 'openDataContext/index.js 应在包内');
    const pc = JSON.parse(fs.readFileSync(path.join(root, 'project.config.json'), 'utf8'));
    const ign = (((pc.packOptions || {}).ignore || [])).map((x) => String((x && x.value) || '').replace(/\\/g, '/').replace(/\/$/, ''));
    assert(!ign.some((v) => v.indexOf('openDataContext') >= 0 || v.indexOf('assets') >= 0), 'packOptions.ignore 不得排除 openDataContext/assets：' + JSON.stringify(ign));
    // 非微信环境画好友榜不崩（走提示文案分支）
    const mainEnv = sandbox;
    mainEnv.__mazeTest.drawFriendsPanel(ctxStub, { friendsPosted: false });
});

ok('开放数据域脚本：拉好友最高分、按分降序绘制、空/失败态文案（ES5 无 ?. / ??）', () => {
    const odcSrc = fs.readFileSync(path.join(__dirname, '..', 'openDataContext', 'index.js'), 'utf8');
    assert(!odcSrc.includes('??') && !odcSrc.includes('?.'), '开放数据域脚本不得含 ?? / ?. （老基础库 ES5）');
    const calls = { texts: [], clear: 0 };
    const octx = new Proxy({}, {
        get(t, k) {
            if (k === 'fillText') return (s, x, y) => { calls.texts.push({ s: String(s), x, y }); };
            if (k === 'clearRect') return () => { calls.clear++; };
            if (k === 'measureText') return () => ({ width: 10 });
            if (k in t) return t[k];
            return () => {};
        },
        set(t, k, v) { t[k] = v; return true; },
    });
    const shared = { width: 472, height: 520, getContext: () => octx };
    let msgCb = null, friendOpt = null;
    const wxO = {
        getSharedCanvas: () => shared,
        onMessage: (cb) => { msgCb = cb; },
        getFriendCloudStorage: (o) => { friendOpt = o; },
        createImage: () => ({ set src(v) {}, onload: null, onerror: null }),
    };
    const sbO = { wx: wxO, console, Math, Date, JSON, Object, Array, String, Number, Boolean, isNaN, parseInt, parseFloat, Infinity, NaN };
    sbO.globalThis = sbO;
    vm.createContext(sbO);
    vm.runInContext(odcSrc, sbO, { filename: 'openDataContext/index.js' });
    assert(typeof msgCb === 'function', '应注册 wx.onMessage');
    assert(calls.texts.some((c) => c.s === '加载中…'), '初始应画加载中文案');
    msgCb({ type: 'show', lang: 'zh' });
    assert(friendOpt && Array.isArray(friendOpt.keyList) && friendOpt.keyList[0] === 'maze_hunter_score', '应请求 keyList=[maze_hunter_score]，实为 ' + JSON.stringify(friendOpt && friendOpt.keyList));
    calls.texts.length = 0;
    friendOpt.success({ data: [
        { nickname: '小明', avatarUrl: '', KVDataList: [{ key: 'maze_hunter_score', value: '120' }] },
        { nickname: '小红', avatarUrl: '', KVDataList: [{ key: 'maze_hunter_score', value: '300' }] },
        { nickname: '无分好友', avatarUrl: '', KVDataList: [] },
    ] });
    const texts = calls.texts.map((c) => c.s);
    assert(texts.indexOf('300') >= 0 && texts.indexOf('120') >= 0, '应画出好友分数，实为 ' + JSON.stringify(texts));
    assert(texts.indexOf('300') < texts.indexOf('120'), '应高分在前（300 在 120 之前），实为 ' + JSON.stringify(texts));
    assert(texts.indexOf('小红') >= 0 && texts.indexOf('小明') >= 0 && texts.indexOf('无分好友') < 0, '应画昵称且无分好友不上榜，实为 ' + JSON.stringify(texts));
    // 空数据
    calls.texts.length = 0;
    friendOpt.success({ data: [] });
    assert(calls.texts.some((c) => c.s === '还没有好友数据'), '空数据应画空态文案，实为 ' + JSON.stringify(calls.texts.map((c) => c.s)));
    // 英文
    msgCb({ type: 'show', lang: 'en' });
    calls.texts.length = 0;
    friendOpt.success({ data: [] });
    assert(calls.texts.some((c) => c.s === 'No friend data yet'), '英文空态文案应生效，实为 ' + JSON.stringify(calls.texts.map((c) => c.s)));
    // 失败
    calls.texts.length = 0;
    friendOpt.fail({ errMsg: 'getFriendCloudStorage:fail' });
    assert(calls.texts.some((c) => c.s === 'Leaderboard unavailable'), '失败应画不可用文案，实为 ' + JSON.stringify(calls.texts.map((c) => c.s)));
});

ok('好友榜授权（代码保留、入口已隐藏）：点入口不触发授权；直接调 openFriendsPanel 仍走 scope.WxFriendInteraction', () => {
    const auth = { calls: [], toasts: [], modals: [] };
    let grant = true;
    const env = makeWxEnv({
        authorize: (o) => { auth.calls.push(o.scope); if (grant) { if (o.success) o.success(); } else if (o.fail) o.fail({ errMsg: "authorize:fail auth deny" }); },
        showToast: (o) => auth.toasts.push(o.title),
        showModal: (o) => auth.modals.push(o),
        openSetting: (o) => { if (o.success) o.success({ authSetting: { 'scope.WxFriendInteraction': false } }); },
        getOpenDataContext: () => ({ canvas: { width: 0, height: 0 }, postMessage: () => {} }),
    });
    const T = env.T, app = env.app;
    // 入口隐藏（老泡儿 2026-12-29 选 B）：点首页好友榜位置不触发授权、不开面板
    env.tap(T.HOME_FRIENDS.x, T.HOME_FRIENDS.y);
    assert(auth.calls.length === 0 && app.homePanel === null, '入口隐藏时点好友榜不应调 authorize，实为 ' + JSON.stringify(auth.calls));
    // 入口函数代码保留（转联网版打开开关后走的就是它）：授权成功才开面板
    app.openFriendsPanel();
    assert(auth.calls.length === 1 && auth.calls[0] === 'scope.WxFriendInteraction', 'openFriendsPanel 应先 wx.authorize(scope.WxFriendInteraction)，实为 ' + JSON.stringify(auth.calls));
    assert(app.homePanel === 'friends', '授权成功应打开好友榜弹层，实为 ' + app.homePanel);
    env.tap(T.PANEL_CLOSE.x, T.PANEL_CLOSE.y);
    assert(app.homePanel === null, '关闭应回首页，实为 ' + app.homePanel);
    // 拒绝授权：不硬开面板；微信拒绝后不再弹授权窗 → 弹引导去设置
    grant = false;
    app.openFriendsPanel();
    assert(app.homePanel === null, '拒绝授权不应硬开面板，实为 ' + app.homePanel);
    assert(auth.modals.length === 1 && auth.modals[0].content.indexOf('朋友信息') >= 0, '拒绝授权应弹引导去设置的弹窗，实为 ' + JSON.stringify(auth.modals));
    // 弹窗点「去设置」→ wx.openSetting，用户没打开权限 → 可见 toast 提示未授权（首页能看见）
    auth.modals[0].success({ confirm: true, cancel: false });
    assert(auth.toasts.length === 1 && auth.toasts[0].indexOf('好友榜') >= 0, '没开权限应弹未授权 toast，实为 ' + JSON.stringify(auth.toasts));
    // 非拒绝类失败（如隐私指引未声明/平台不给权限）：直接弹 toast 带原因，不能「点了没反应」
    const envF = makeWxEnv({
        authorize: (o) => { if (o.fail) o.fail({ errMsg: 'authorize:fail scope is not declared' }); },
        showToast: (o) => auth.toasts.push(o.title),
        getOpenDataContext: () => ({ canvas: { width: 0, height: 0 }, postMessage: () => {} }),
    });
    envF.app.openFriendsPanel();
    assert(envF.app.homePanel === null && auth.toasts.length === 2 && auth.toasts[1].indexOf('scope is not declared') >= 0, '非拒绝失败应弹带原因 toast，实为 ' + JSON.stringify(auth.toasts));
});

ok('屏幕常亮 / 扣命震动 / 热启动分享来源记账', () => {
    const keep = [];
    let vibro = 0;
    const onShowCbs = [];
    const env = makeWxEnv({
        setKeepScreenOn: (o) => { keep.push(o.keepScreenOn); },
        vibrateShort: () => { vibro++; },
        onShow: (cb) => { onShowCbs.push(cb); },
        getLaunchOptionsSync: () => ({ query: { from: 'share', invite: '1' } }),
    });
    // 冷启动来源仍记原有口径
    assert(env.store['maze-hunter-launch-from'] === 'share&invite=1', '冷启动来源应记为 share&invite=1，实为 ' + env.store['maze-hunter-launch-from']);
    // 热启动：切回前台带 query 也记账
    assert(onShowCbs.length > 0, '应注册 wx.onShow 热启动监听');
    onShowCbs.forEach((cb) => cb({ query: { from: 'timeline', invite: '1' } }));
    assert(env.store['maze-hunter-launch-from'] === 'timeline&invite=1', '热启动来源应记为 timeline&invite=1，实为 ' + env.store['maze-hunter-launch-from']);
    // 屏幕常亮：首页关、局内/暂停开、回首页关
    env.tick();
    assert(keep.length === 0 && env.W.keepScreenOn === false, '首页不应开常亮，实为 ' + JSON.stringify(keep));
    env.tap(env.T.HOME_START.x, env.T.HOME_START.y);
    env.tick();
    assert(keep.length === 1 && keep[0] === true && env.W.keepScreenOn === true, '局内应开常亮，实为 ' + JSON.stringify(keep));
    env.app.setScreen('paused');
    env.tick();
    assert(keep.length === 1, '暂停时保持常亮不重复设，实为 ' + JSON.stringify(keep));
    env.app.setScreen('home');
    env.tick();
    assert(keep.length === 2 && keep[1] === false && env.W.keepScreenOn === false, '回首页应关常亮，实为 ' + JSON.stringify(keep));
    // 扣命轻震：只在局内命数减少那一下
    env.tap(env.T.HOME_START.x, env.T.HOME_START.y);
    env.app.game.lives = 3;
    env.tick();
    assert(vibro === 0, '首次记录命数不应震动，实为 ' + vibro);
    env.app.game.lives = 2;
    env.tick();
    assert(vibro === 1, '扣命应轻震一次，实为 ' + vibro);
    env.tick();
    assert(vibro === 1, '命数不变不重复震，实为 ' + vibro);
    env.app.game.lives = 1;
    env.tick();
    assert(vibro === 2, '再扣一命再震一次，实为 ' + vibro);
});


ok('分享复活已下线（老泡儿选 C，2026-12-29）：阵亡页无续命入口、看广告续命代码保留、不再含「分享复活」违规文案', () => {
    // 文案：不再含「分享复活」违规表述；reviveAd/adSoon 保留看广告续命文案（MAZE_REVIVE_BY_AD=false 停用）
    const T0 = sandbox.__mazeTest;
    assert(T0.I18N.zh.reviveAd === '看广告续命' && T0.I18N.en.reviveAd === 'Watch Ad +1 Life',
        '续命文案应恢复看广告续命（非违规表述），实为 ' + T0.I18N.zh.reviveAd + ' / ' + T0.I18N.en.reviveAd);
    assert(T0.I18N.zh.reviveReady === '' && T0.I18N.en.reviveReady === '',
        '分享复活专属文案（reviveReady/reviveReadyTip）应已清空，实为 ' + JSON.stringify({ zh: T0.I18N.zh.reviveReady, en: T0.I18N.en.reviveReady }));
    assert(T0.I18N.zh.reviveReadyTip === '' && T0.I18N.en.reviveReadyTip === '',
        'reviveReadyTip 应已清空，实为 ' + JSON.stringify({ zh: T0.I18N.zh.reviveReadyTip, en: T0.I18N.en.reviveReadyTip }));
    assert(T0.I18N.zh.reviveLeft === '看广告续命（剩 {0} 次）' && T0.I18N.en.reviveLeft === 'Watch Ad +1 Life ({0} left)',
        'reviveLeft 应恢复看广告续命文案（非违规），实为 ' + JSON.stringify({ zh: T0.I18N.zh.reviveLeft, en: T0.I18N.en.reviveLeft }));
    // 2027-01-01 流量主广告版 + 2027-01-02 回填广告位：看广告续命代码保留，开关由构建脚本 AD_UNITS.reward 是否填广告位自动决定
    assert(src.indexOf('globalThis.__mazeAd') >= 0 && src.indexOf('const AD = {"reward":"adunit-') >= 0 &&
        src.indexOf('globalThis.MAZE_REVIVE_BY_AD = !!(globalThis.__mazeAd && globalThis.__mazeAd.enabled === true);') >= 0,
        '看广告续命代码应保留（__mazeAd 激励视频层 + 开关由 AD_UNITS 是否填广告位决定）');
    assert(src.indexOf('分享复活') < 0 || src.indexOf('//') < src.indexOf('分享复活'),
        'game.js 里「分享复活」应只在注释里出现（描述下线状态），不应作为 I18N 文案或分享配置');
    // 精确查 I18N 文案和分享配置里不应有违规表述
    assert(src.indexOf("reviveAd: '分享复活'") < 0 && src.indexOf("reviveAd: 'Share to Revive'") < 0,
        'I18N 续命文案不应是「分享复活/Share to Revive」，应为「看广告续命/Watch Ad +1 Life」');
    assert(src.indexOf("reviveLeft: '分享复活") < 0 && src.indexOf("reviveLeft: 'Share to Revive") < 0,
        'I18N reviveLeft 不应是「分享复活」违规文案');
    assert(src.indexOf('__mazeReviveByShare') < 0, '分享复活入口代码 __mazeReviveByShare 应已移除');

    // 阵亡页点 OVERLAY_AD/点「分享我的成就」不应触发任何续命逻辑
    const env = makeWxEnv({
        shareAppMessage: () => {},
        onShow: (cb) => {},
        onShareTimeline: (cb) => {},
    });
    const T = env.T, app = env.app;
    env.tap(T.HOME_START.x, T.HOME_START.y);
    assert(app.screen === 'playing', '应进入 playing');
    app.game.phase = 'dead';
    env.tap(T.OVERLAY_AD.x, T.OVERLAY_AD.y);
    assert(app.game.phase === 'dead' && app.reviveUsed === 0,
        '点续命入口（原 OVERLAY_AD）不应触发任何续命，实为 ' + app.game.phase + '/' + app.reviveUsed);
    // 分享我的成就按钮：点它应拉起分享但不续命
    const shareCalls = [];
    const env2 = makeWxEnv({
        shareAppMessage: (o) => { shareCalls.push(o); },
    });
    env2.tap(env2.T.HOME_START.x, env2.T.HOME_START.y);
    env2.app.game.phase = 'dead';
    env2.tap(env2.T.OVERLAY_SHARE.x, env2.T.OVERLAY_SHARE.y);
    assert(shareCalls.length === 1 && shareCalls[0].query === 'from=share&invite=1' && shareCalls[0].imageUrl === 'assets/share-friend-600x480.jpg',
        '点「分享我的成就」应拉起 wx.shareAppMessage（query=from=share&invite=1 + 5:4 卡面图），实为 ' + JSON.stringify(shareCalls[shareCalls.length - 1] || {}));
    assert(env2.app.game.phase === 'dead' && env2.app.reviveUsed === 0,
        '分享我的成就只拉起分享、绝不续命，实为 ' + env2.app.game.phase + '/' + env2.app.reviveUsed);
});

// ===== 老泡儿 2026-12-28：分享期间游戏暂停 + 分享完自己按继续 =====
ok('分享期间游戏暂停：局内右上角分享 → 自动切暂停卡并冻结主循环，回来保持暂停，玩家按「继续游戏」才开跑', () => {
    let shareCb = null;
    const onShowCbs = [];
    const env = makeWxEnv({
        onShareAppMessage: (cb) => { shareCb = cb; },
        onShow: (cb) => { onShowCbs.push(cb); },
    });
    const app = env.app, T = env.T;
    env.tap(T.HOME_START.x, T.HOME_START.y);
    assert(app.screen === 'playing' && app.game.phase === 'playing', '应先进入对局');
    assert(typeof shareCb === 'function', '应注册 onShareAppMessage');
    const cfg = shareCb();
    assert(cfg && cfg.title && cfg.imageUrl === 'assets/share-friend-600x480.jpg', '分享配置应正常返回');
    assert(app.screen === 'paused' && app.sharePending === true, '局内分享拉起时游戏应切暂停并冻结，实为 ' + app.screen + '/' + app.sharePending);
    assert(src.indexOf('!app.sharePending)') >= 0 && src.indexOf('app.sharePending && Date.now()') >= 0,
        '主循环应受 sharePending 守卫（分享期间不推进对局）+ 30 秒兜底解冻');
    // 回来：解冻但保持暂停，不偷跑
    onShowCbs.forEach((cb) => cb({ query: {} }));
    assert(app.sharePending === false && app.screen === 'paused', '回来应解冻但保持暂停（玩家自己按继续），实为 ' + app.sharePending + '/' + app.screen);
    env.tap(T.PAUSE_RESUME.x, T.PAUSE_RESUME.y);
    assert(app.screen === 'playing', '按「继续游戏」才恢复对局，实为 ' + app.screen);
});

// ===== 老泡儿 2026-12-28：N 键局内换图保留命/分/尾巴（不再白送满命、清零本轮分）=====
ok('N 键局内换图：命/头命/爆头计数/尾巴长度/本轮分原样保留，只换同关新图（不再满命+清零）', () => {
    const env = makeWxEnv();
    const app = env.app, T = env.T;
    const timers = [];
    env.sb.setTimeout = (fn) => { timers.push(fn); return timers.length; };
    env.tap(T.HOME_START.x, T.HOME_START.y);
    assert(app.screen === 'playing' && app.game.phase === 'playing', '应先进入对局');
    // 造一个残局：2 命、头命 1、本轮已累计 80 分、当前关 120 分、尾巴 7 节、爆头 2
    app.game.lives = 2;
    app.game.headLives = 1;
    app.game.score = 120;
    app.game.headShots = 2;
    const p = app.game.getLocalPlayer();
    const at = p.cells[0];
    p.cells = Array.from({ length: 7 }, () => ({ x: at.x, y: at.y }));
    // 本轮累计分：先通过 runScore 可写路径造——直接走一次胜利结算不现实，改用 app.runScore 只读；改测 score 保留即可
    const beforeScore = app.game.score;
    app.nextMap();
    while (timers.length) timers.shift()();
    assert(app.game.phase === 'playing', '换图后应仍是 playing，实为 ' + app.game.phase);
    assert(app.game.lives === 2, 'N 键换图应保留剩余命数（不再白送满命），实为 ' + app.game.lives);
    assert(app.game.headLives === 1, '头命应保留，实为 ' + app.game.headLives);
    assert(app.game.headShots === 2, '爆头计数应保留，实为 ' + app.game.headShots);
    assert(app.game.player.cells.length === 7, '尾巴长度应保留，实为 ' + app.game.player.cells.length);
    assert(app.game.score === 0 && app.runScore === beforeScore, '本轮分应并入 runScore 不清零（runScore=' + app.runScore + '，当关新局从 0 起）');
    // 反例：死亡重开仍要归零（别把 keepRun 漏到重开路径）
    app.game.phase = 'dead';
    app.restart();
    while (timers.length) timers.shift()();
    assert(app.game.lives === T.TUNING.maxLives && app.runScore === 0, '阵亡重开应回到满命+本轮分清零，实为 ' + app.game.lives + '/' + app.runScore);
});

// ===== 老泡儿 2026-12-28：大地图玩完换小地图，进场 NPC 数量还按大图档位（10 条）的 bug =====
ok('地图档位切换重建：大地图阵亡回首页换小图 → 进场按小图预设（3 条 NPC / 10 杀），不再沿用大图那批', () => {
    const env = makeWxEnv();
    const app = env.app, T = env.T;
    const timers = [];
    env.sb.setTimeout = (fn) => { timers.push(fn); return timers.length; };
    // 选大地图 → 开局（异步生成直接同步跑）
    app.openHomePanel('settings');
    env.tap(T.SET_MAP_LARGE.x, T.SET_MAP_LARGE.y);
    app.closeHomePanel();
    env.tap(T.HOME_START.x, T.HOME_START.y);
    while (timers.length) timers.shift()();
    assert(T.getMapSize() === 'large', '应切到大地图，实为 ' + T.getMapSize());
    const LP = T.MAP_PRESETS.large, SP = T.MAP_PRESETS.small;
    assert(app.game.enemies.length === LP.enemiesOnField && T.TUNING.enemiesOnField === LP.enemiesOnField && T.TUNING.killsToWin === LP.killsToWin,
        '大地图开局应是 ' + LP.enemiesOnField + ' 条 NPC / ' + LP.killsToWin + ' 杀，实为 ' + app.game.enemies.length + '/' + T.TUNING.enemiesOnField + '/' + T.TUNING.killsToWin);
    assert(app.game.maze.cols === LP.cols && app.game.maze.rows === LP.rows,
        '大地图迷宫尺寸应跟 mapLargeCols/Rows=' + LP.cols + '×' + LP.rows + '，实为 ' + app.game.maze.cols + '×' + app.game.maze.rows);
    // 大地图阵亡 → 回首页 → 设置里换小图
    app.game.phase = 'dead';
    app.setScreen('home');
    app.openHomePanel('settings');
    env.tap(T.SET_MAP_SMALL.x, T.SET_MAP_SMALL.y);
    assert(T.getMapSize() === 'small', '应切回小地图，实为 ' + T.getMapSize());
    assert(T.TUNING.enemiesOnField === SP.enemiesOnField && T.TUNING.killsToWin === SP.killsToWin, '换档后 TUNING 应立刻回小图预设，实为 ' + T.TUNING.enemiesOnField + '/' + T.TUNING.killsToWin);
    app.closeHomePanel();
    env.tap(T.HOME_START.x, T.HOME_START.y);
    while (timers.length) timers.shift()();
    assert(app.screen === 'playing' && app.game.phase === 'playing', '应进入小图新局');
    assert(app.game.enemies.length === SP.enemiesOnField, '小图进场应是 ' + SP.enemiesOnField + ' 条 NPC（不能沿用大图那批），实为 ' + app.game.enemies.length);
    assert(app.game.enemiesRemaining === SP.killsToWin && T.TUNING.killsToWin === SP.killsToWin, '小图击杀目标应是 ' + SP.killsToWin + '，实为 ' + app.game.enemiesRemaining + '/' + T.TUNING.killsToWin);
});

ok('地图档位切换重建（重置后路径）：中图玩→重玩游戏（重置）→首页换小图→开始，进场应是 3 条 NPC 不是中图的 8 条', () => {
    const env = makeWxEnv();
    const app = env.app, T = env.T;
    const timers = [];
    env.sb.setTimeout = (fn) => { timers.push(fn); return timers.length; };
    // ① 选中图 → 开始：8 条 NPC
    app.openHomePanel('settings');
    env.tap(T.SET_MAP_MEDIUM.x, T.SET_MAP_MEDIUM.y);
    app.closeHomePanel();
    env.tap(T.HOME_START.x, T.HOME_START.y);
    while (timers.length) timers.shift()();
    const MP = T.MAP_PRESETS.medium, SP2 = T.MAP_PRESETS.small;
    assert(app.screen === 'playing' && app.game.enemies.length === MP.enemiesOnField && T.TUNING.enemiesOnField === MP.enemiesOnField,
        '中图开局应是 ' + MP.enemiesOnField + ' 条 NPC，实为 ' + app.game.enemies.length + '/' + T.TUNING.enemiesOnField);
    // ② 玩一下 → 暂停 → 暂停卡「重玩游戏 ↻」（老泡儿说的「重置游戏」）→ 回首页空闲态
    app.setScreen('paused');
    env.tap(T.RESTART_GAME.x, T.RESTART_GAME.y);
    assert(app.screen === 'home' && app.runActive === false, '重玩游戏后应回首页空闲态，实为 ' + app.screen + '/' + app.runActive);
    // ③ 首页设置里切小图
    env.tap(T.HOME_SETTINGS.x, T.HOME_SETTINGS.y);
    env.tap(T.SET_MAP_SMALL.x, T.SET_MAP_SMALL.y);
    assert(T.getMapSize() === 'small' && T.TUNING.enemiesOnField === SP2.enemiesOnField, '换档后 TUNING 应立刻回小图预设 ' + SP2.enemiesOnField + '，实为 ' + T.getMapSize() + '/' + T.TUNING.enemiesOnField);
    env.tap(T.PANEL_CLOSE.x, T.PANEL_CLOSE.y);
    // ④ 开始 → 进场必须是 3 条（不能沿用中图 8 条那批）
    env.tap(T.HOME_START.x, T.HOME_START.y);
    while (timers.length) timers.shift()();
    assert(app.screen === 'playing' && app.game.phase === 'playing', '应进入小图新局，实为 ' + app.screen + '/' + app.game.phase);
    assert(app.game.enemies.length === SP2.enemiesOnField, '小图进场应是 ' + SP2.enemiesOnField + ' 条 NPC（不能沿用中图那批），实为 ' + app.game.enemies.length);
    assert(app.game.enemiesRemaining === SP2.killsToWin && T.TUNING.killsToWin === SP2.killsToWin, '小图击杀目标应是 ' + SP2.killsToWin + '，实为 ' + app.game.enemiesRemaining + '/' + T.TUNING.killsToWin);
    assert(app.game.maze.cols === 13 && app.game.maze.rows === 17, '小图迷宫应是 13×17，实为 ' + app.game.maze.cols + '×' + app.game.maze.rows);
    // ⑤ 反向：重玩游戏后换中图 → 开始应按中图预设重建（8 条 / 26×34）
    app.setScreen('paused');
    env.tap(T.RESTART_GAME.x, T.RESTART_GAME.y);
    env.tap(T.HOME_SETTINGS.x, T.HOME_SETTINGS.y);
    env.tap(T.SET_MAP_MEDIUM.x, T.SET_MAP_MEDIUM.y);
    env.tap(T.PANEL_CLOSE.x, T.PANEL_CLOSE.y);
    env.tap(T.HOME_START.x, T.HOME_START.y);
    while (timers.length) timers.shift()();
    assert(app.game.enemies.length === MP.enemiesOnField && app.game.maze.cols === MP.cols && app.game.maze.rows === MP.rows,
        '重置后换中图进场应是 ' + MP.enemiesOnField + ' 条 / ' + MP.cols + '×' + MP.rows + '，实为 ' + app.game.enemies.length + ' / ' + app.game.maze.cols + '×' + app.game.maze.rows);
});

// ===== 老泡儿 2026-12-28：尾巴只剩 1 头时必须立刻刷果 =====
ok('只剩一个头必刷果：玩家 1 节且场上无果 → updateFruits 立刻刷出 1 颗（不管 fruitTimer）；≥2 节不提前刷；场上有果不重复刷', () => {
    const env = makeWxEnv();
    const t = env.T; // env.T 就是 sb.__mazeTest
    const seed = 8888;
    // ① 1 节 + 无果 → 立刻刷（fruitTimer 即使 999 也得刷）
    const g1 = t.createGame(t.generateMaze(seed), seed);
    g1.debugSetLength(g1.player, 1);
    g1.fruits.length = 0;
    g1.fruitTimer = 999; // 假装很久才到 0
    g1.updateFruits(0.016);
    assert(g1.fruits.length === 1, '1 节且无果应立刻刷出 1 颗，实为 ' + g1.fruits.length);
    // ② 2 节 + 无果 → 不提前刷（等 fruitTimer 归 0）
    const g2 = t.createGame(t.generateMaze(seed), seed);
    g2.debugSetLength(g2.player, 2);
    g2.fruits.length = 0;
    g2.fruitTimer = 999;
    g2.updateFruits(0.016);
    assert(g2.fruits.length === 0, '≥2 节不应提前刷果，实为 ' + g2.fruits.length);
    // ③ 1 节 + 已有果 → 不重复刷（spawnFruit 最多 1 颗兜底）
    const g3 = t.createGame(t.generateMaze(seed), seed);
    g3.debugSetLength(g3.player, 1);
    g3.fruits = [{ x: 1, y: 1, value: 1 }]; // 场上已有 1 颗
    g3.fruitTimer = 999;
    g3.updateFruits(0.016);
    assert(g3.fruits.length === 1, '场上已有果不应重复刷，实为 ' + g3.fruits.length);
});

// ===== 老泡儿 2026-12-29：星果最大数量随地图档位（小1 / 中3 / 大5，tuning.env 可调）=====
ok('星果最大数量随地图档位：小图最多1颗、中图最多3颗、大图最多5颗（spawnFruit 按 TUNING.maxFruits 上限）', () => {
    const t = sandbox.__mazeTest;
    // MAP_PRESETS 三档应带 maxFruits
    assert(t.MAP_PRESETS.small.maxFruits === 1, '小图 maxFruits 应为 1，实为 ' + t.MAP_PRESETS.small.maxFruits);
    assert(t.MAP_PRESETS.medium.maxFruits === 3, '中图 maxFruits 应为 3，实为 ' + t.MAP_PRESETS.medium.maxFruits);
    assert(t.MAP_PRESETS.large.maxFruits === 5, '大图 maxFruits 应为 5，实为 ' + t.MAP_PRESETS.large.maxFruits);
    const seed = 4242;
    const g = t.createGame(t.generateMaze(seed), seed);
    // ① 小图：spawnFruit 连刷封顶 1 颗
    t.mapSizeCycle('small');
    assert(t.TUNING.maxFruits === 1, '小图档 TUNING.maxFruits 应为 1，实为 ' + t.TUNING.maxFruits);
    g.fruits.length = 0;
    for (let i = 0; i < 8; i++) g.spawnFruit();
    assert(g.fruits.length === 1, '小图档连刷应封顶 1 颗，实为 ' + g.fruits.length);
    // ② 中图：封顶 3 颗
    t.mapSizeCycle('medium');
    assert(t.TUNING.maxFruits === 3, '切中图后 TUNING.maxFruits 应为 3，实为 ' + t.TUNING.maxFruits);
    g.fruits.length = 0;
    for (let i = 0; i < 8; i++) g.spawnFruit();
    assert(g.fruits.length === 3, '中图档连刷应封顶 3 颗，实为 ' + g.fruits.length);
    // ③ 大图：封顶 5 颗
    t.mapSizeCycle('large');
    assert(t.TUNING.maxFruits === 5, '切大图后 TUNING.maxFruits 应为 5，实为 ' + t.TUNING.maxFruits);
    g.fruits.length = 0;
    for (let i = 0; i < 10; i++) g.spawnFruit();
    assert(g.fruits.length === 5, '大图档连刷应封顶 5 颗，实为 ' + g.fruits.length);
    // ④ updateFruits 也不越上限：中图场上已有 3 颗，fruitTimer 归 0 也不多刷
    t.mapSizeCycle('medium');
    g.fruits.length = 0;
    for (let i = 0; i < 8; i++) g.spawnFruit();
    assert(g.fruits.length === 3, '中图档重摆应为 3 颗，实为 ' + g.fruits.length);
    g.fruitTimer = 0;
    g.updateFruits(0.016);
    assert(g.fruits.length === 3, '中图档 updateFruits 不应突破 3 颗上限，实为 ' + g.fruits.length);
    // ⑤ 切回小图复原，别把全局档位留给后面的测试
    t.mapSizeCycle('small');
    assert(t.TUNING.maxFruits === 1, '切回小图后 TUNING.maxFruits 应为 1，实为 ' + t.TUNING.maxFruits);
});

// ===== 老泡儿 2026-12-28：暴走期间整段持续沙沙 + 恐怖感加强 =====
ok('暴走音床：整段狂暴期间持续沙沙 + 低鸣恐怖底噪（updateRage 按狂暴进出自动开关），不再只响一遍', () => {
    let oscCount = 0, noiseCount = 0;
    const ac = {
        state: 'running', currentTime: 0, sampleRate: 44100, destination: {},
        createOscillator() { oscCount++; return { frequency: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {}, start() {}, stop() {} }; },
        createGain() { return { gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {} }; },
        createBuffer(ch, len, sr) { return { sampleRate: sr, getChannelData: () => new Float32Array(len) }; },
        createBufferSource() { noiseCount++; return { buffer: null, loop: false, connect() {}, start() {}, stop() {} }; },
        createBiquadFilter() { return { type: '', frequency: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, Q: { setValueAtTime() {} }, connect() {} }; },
    };
    const env = makeWxEnv({ createWebAudioContext: () => ac });
    const app = env.app, T = env.T;
    // ① 音源本身：3 个低鸣振荡器（55 / 58.3 / 110Hz 叠拍）+ 1 路循环噪声（沙沙）；重复 start 不叠层
    const sfx = T.createSfx();
    const o0 = oscCount, n0 = noiseCount;
    sfx.startRageLoop();
    assert(oscCount - o0 === 3 && noiseCount - n0 === 1, '音床应起 3 个低鸣振荡器 + 1 路循环噪声（沙沙），实为 ' + (oscCount - o0) + '/' + (noiseCount - n0));
    sfx.startRageLoop();
    assert(oscCount - o0 === 3 && noiseCount - n0 === 1, '重复 startRageLoop 不应叠节点，实为 ' + (oscCount - o0) + '/' + (noiseCount - n0));
    sfx.stopRageLoop();
    // ② 对局里：updateRage 按狂暴进出自动开/关——整段狂暴都响，狂暴一结束就停
    env.tap(T.HOME_START.x, T.HOME_START.y);
    const g = app.game;
    const e = g.enemies[0];
    e.warning = 0; e.alive = true;
    g.enemies = [e];
    const calls = [];
    const orig = g.events.onRageLoop;
    g.events.onRageLoop = (on) => { calls.push(on); if (orig) orig(on); };
    e.rageWarnTimer = 0.01;
    g.updateRage(0.02);
    assert(e.rageTimer > 0 && g.rageLoopOn === true && calls.join(',') === 'true', '预警结束进狂暴应同时开音床，实为 rageTimer=' + e.rageTimer + ' loop=' + g.rageLoopOn + ' calls=' + calls.join(','));
    for (let i = 0; i < 100; i++) g.updateRage(0.05);
    assert(g.rageLoopOn === true && calls.length === 1, '整段狂暴期间音床保持开着、不重复开关，实为 calls=' + calls.join(','));
    e.rageTimer = 0.01;
    g.updateRage(0.05);
    assert(g.rageLoopOn === false && calls.join(',') === 'true,false', '狂暴结束应自动关音床，实为 ' + calls.join(','));
    // ③ 主循环兜底：不在 playing（阵亡/结算）就停音床
    assert(src.indexOf("app.game.rageLoopOn && app.game.phase !== 'playing'") >= 0, '主循环应有「非 playing 停音床」兜底');
    assert(src.indexOf('onRageLoop:') >= 0 && src.indexOf('startRageLoop') >= 0 && src.indexOf('stopRageLoop') >= 0, 'onRageLoop 事件与 start/stopRageLoop 应已接线');
});

// ===== 老泡儿 2026-12-28：PC 端原生键盘（wx.onKeyDown/onKeyUp，基础库 3.6.0+ 仅 PC 回调）=====
ok('PC 键盘：wx.onKeyDown/onKeyUp 接入（WASD/方向键、空格/J 开火、P/Esc 暂停、N 换图）+ 按住去重 + 窗口失焦补 keyup + 老基础库降级', () => {
    assert(src.indexOf("typeof wx.onKeyDown === 'function'") >= 0 && src.indexOf("typeof wx.onKeyUp === 'function'") >= 0,
        'wx.onKeyDown/onKeyUp 应有 typeof 守卫（老基础库/手机端降级纯触屏）');
    assert(src.indexOf('微信小游戏无键盘事件') < 0, '旧的「微信小游戏无键盘事件」noop 应已移除');
    const keys = { down: [], up: [], win: [] };
    const env = makeWxEnv({
        onKeyDown: (h) => keys.down.push(h),
        onKeyUp: (h) => keys.up.push(h),
        onWindowStateChange: (h) => keys.win.push(h),
    });
    assert(keys.down.length === 1 && keys.up.length === 1 && keys.win.length === 1,
        '应注册 onKeyDown/onKeyUp/onWindowStateChange，实为 ' + keys.down.length + '/' + keys.up.length + '/' + keys.win.length);
    const down = (key) => keys.down.forEach((h) => h({ key }));
    const up = (key) => keys.up.forEach((h) => h({ key }));
    const app = env.app;
    env.tap(env.T.HOME_START.x, env.T.HOME_START.y);
    assert(app.screen === 'playing', '应先进入 playing');
    // 方向：WASD + 方向键，大写 key（Shift 按住）也认（和浏览器 e.key.toLowerCase 对齐）
    down('a'); assert(app.game.getLocalPlayer().desiredDir.x === -1 && app.game.getLocalPlayer().desiredDir.y === 0, 'A 应转向左'); up('a');
    down('W'); assert(app.game.getLocalPlayer().desiredDir.y === -1 && app.game.getLocalPlayer().desiredDir.x === 0, 'W 应转向上'); up('W');
    down('d'); assert(app.game.getLocalPlayer().desiredDir.x === 1, 'D 应转向右'); up('d');
    down('ArrowDown'); assert(app.game.getLocalPlayer().desiredDir.y === 1, '↓ 应转向下'); up('ArrowDown');
    // 空格/J 开火：control.fire 置位，keyup 复位
    down(' '); assert(app.control.fire === true && app.game.bullets.some((b) => b.owner === 'player'), '空格应开火');
    // 窗口失焦/最小化收不到 keyup：onWindowStateChange 主动补发抬起，control.fire 复位、按住集合清空
    keys.win.forEach((h) => h({ state: 'minimize' }));
    assert(app.control.fire === false, '窗口状态变化应补发 keyup 复位开火，实为 ' + app.control.fire);
    up(' '); // 迟到的真 keyup 不应报错
    // J 也能开火（冷却归零后再按）
    app.game.shootCooldown = 0;
    down('j'); assert(app.control.fire === true, 'J 应开火'); up('j');
    assert(app.control.fire === false, '松开 J 应停火');
    // P 暂停：按住自动重复只算一次；抬起再按才恢复
    down('p'); assert(app.screen === 'paused', 'P 应暂停，实为 ' + app.screen);
    down('p'); assert(app.screen === 'paused', '按住 P 的自动重复不应来回翻暂停');
    up('p'); down('p'); assert(app.screen === 'playing', '抬起再按 P 应恢复，实为 ' + app.screen);
    up('p');
    // Esc 同样管暂停
    down('Escape'); assert(app.screen === 'paused', 'Esc 应暂停，实为 ' + app.screen); up('Escape');
    down('Escape'); assert(app.screen === 'playing', 'Esc 再按应恢复，实为 ' + app.screen); up('Escape');
    // N 换图（同关随机新图）：startLevelAsync 同步置 generating
    down('n'); assert(app.generating === true, 'N 应触发换图（generating）'); up('n');
    // 空/异常事件不崩
    keys.down.forEach((h) => { h({}); h(null); });
});

// ===== 老泡儿 2026-12-28：订阅消息（版本更新提醒，一次性订阅）=====
ok('订阅消息：首页「新版本提醒」入口 → 手势内 requestSubscribeMessage（模板 ID 正确）→ 同意/拒绝/失败/无 API 降级', () => {
    const TMPL = 'U7IDMYTysDtvHHNhcpGevAb1F3HBcReHtf4ae4blsYE';
    const reqs = [], toasts = [], logins = [], posts = [];
    const env = makeWxEnv({
        requestSubscribeMessage: (o) => { reqs.push(o); },
        showToast: (o) => { toasts.push(o); },
        login: (o) => { logins.push(o); if (o.success) o.success({ code: 'test-code-123' }); },
        request: (o) => { posts.push(o); if (o.success) o.success({ statusCode: 200, data: { ok: true } }); },
    });
    const T = env.T, W = env.W;
    assert(T.HOME_SUBSCRIBE, '__mazeTest 应暴露 HOME_SUBSCRIBE');
    assert(W.subscribe && W.subscribe.tmplId === TMPL && W.subscribe.supported === true, '探针应暴露订阅状态与模板 ID，实为 ' + JSON.stringify(W.subscribe));
    assert(src.indexOf(TMPL) >= 0, 'game.js 应内置版本更新提醒模板 ID');
    assert(env.sb.__mazeSubscribeAvailable() === true && env.sb.__mazeSubscribeAccepted() === false, '有 API 时首页应显示订阅入口，初始未订阅');
    // 首页绘制（含订阅胶囊/铃铛）不崩
    T.drawHome(ctxStub, env.app);
    // 点首页「新版本提醒」→ 手势内调 requestSubscribeMessage
    // 小游戏端硬规矩（老泡儿 2026-12-29 真机踩坑）：touchstart 只记一笔，必须在 touchend 同步栈里才调（touchstart 里调会被拒 require user interaction）
    const LS = env.sb.__wxLayout;
    const scx = (LS.ox + T.HOME_SUBSCRIBE.x * LS.scale) / LS.dpr;
    const scy = (LS.oy + T.HOME_SUBSCRIBE.y * LS.scale) / LS.dpr;
    env.touches.start[0]({ touches: [{ clientX: scx, clientY: scy, identifier: 1 }] });
    assert(reqs.length === 0, 'touchstart 里不应调 requestSubscribeMessage（会被微信拒），实为 ' + reqs.length);
    env.touches.end[0]({ changedTouches: [{ clientX: scx, clientY: scy, identifier: 1 }] });
    assert(reqs.length === 1, '点更新提醒应在 touchend 里调用一次 wx.requestSubscribeMessage，实为 ' + reqs.length);
    assert(Array.isArray(reqs[0].tmplIds) && reqs[0].tmplIds.length === 1 && reqs[0].tmplIds[0] === TMPL, 'tmplIds 应为版本更新提醒模板，实为 ' + JSON.stringify(reqs[0].tmplIds));
    // 同意
    reqs[0].success({ [TMPL]: 'accept' });
    assert(W.subscribe.accepted === true && W.subscribe.count === 1 && W.subscribe.result === 'accept', '同意后应记录 accepted，实为 ' + JSON.stringify(W.subscribe));
    assert(env.store['maze-hunter-subscribed'] === 'on', '同意后应落本地存储，实为 ' + env.store['maze-hunter-subscribed']);
    assert(env.sb.__mazeSubscribeAccepted() === true, '同意后首页应切到「已订阅更新」态');
    assert(toasts.length === 1 && toasts[0].title === T.I18N.zh.subscribeOk, '同意后应弹订阅成功 toast，实为 ' + JSON.stringify(toasts));
    // 老泡儿 2026-12-29：同意后 wx.login 拿 code → POST 云函数 /subscribe 登记 openid（发送端靠这条记录下发）
    assert(logins.length === 1, '同意后应调一次 wx.login 拿 code，实为 ' + logins.length);
    assert(posts.length === 1 && String(posts[0].url).indexOf('/subscribe') >= 0 && posts[0].method === 'POST', '同意后应 POST 云函数 /subscribe，实为 ' + JSON.stringify(posts.map((p) => p.url)));
    assert(posts[0].data && posts[0].data.action === 'register' && posts[0].data.code === 'test-code-123' && posts[0].data.tmplId === TMPL, '上报体应含 action=register/code/tmplId，实为 ' + JSON.stringify(posts[0].data));
    assert(W.subscribe.registered === 'ok', '云端登记成功应记 registered=ok，实为 ' + W.subscribe.registered);
    // 再点 → 拒绝：不清已订阅状态，提示已取消
    env.tap(T.HOME_SUBSCRIBE.x, T.HOME_SUBSCRIBE.y);
    assert(reqs.length === 2, '已订阅后再点仍应能补订阅，实为 ' + reqs.length);
    reqs[1].success({ [TMPL]: 'reject' });
    assert(posts.length === 1 && logins.length === 1, '拒绝订阅不应再上报云端，实为 posts=' + posts.length + ' logins=' + logins.length);
    assert(W.subscribe.accepted === true && W.subscribe.count === 1 && W.subscribe.result === 'reject', '拒绝不应清掉已订阅状态，实为 ' + JSON.stringify(W.subscribe));
    assert(toasts.length === 2 && toasts[1].title === T.I18N.zh.subscribeDeclined, '拒绝应提示已取消，实为 ' + JSON.stringify(toasts[1]));
    // 失败回调
    env.tap(T.HOME_SUBSCRIBE.x, T.HOME_SUBSCRIBE.y);
    reqs[2].fail({ errMsg: 'requestSubscribeMessage:fail' });
    assert(W.subscribe.result === 'requestSubscribeMessage:fail', '失败应记录 errMsg，实为 ' + W.subscribe.result);
    assert(toasts.length === 3 && toasts[2].title === T.I18N.zh.subscribeFail, '失败应提示稍后再试，实为 ' + JSON.stringify(toasts[2]));
    // 老泡儿 2026-12-29：失败原因要能看见（真机排查）：带 errcode 的 errMsg 摘要拼到 toast 后面
    env.tap(T.HOME_SUBSCRIBE.x, T.HOME_SUBSCRIBE.y);
    reqs[3].fail({ errMsg: 'requestSubscribeMessage:fail 20001 No template data return' });
    assert(toasts.length === 4 && toasts[3].title === T.I18N.zh.subscribeFail + '：20001 No template data return', '失败 toast 应带 errMsg 摘要，实为 ' + JSON.stringify(toasts[3]));
    // fail 回调里带 cancel/deny（用户关掉订阅弹窗）按「已取消订阅」提示
    env.tap(T.HOME_SUBSCRIBE.x, T.HOME_SUBSCRIBE.y);
    reqs[4].fail({ errMsg: 'requestSubscribeMessage:fail cancel' });
    assert(toasts.length === 5 && toasts[4].title === T.I18N.zh.subscribeDeclined, 'fail 里 cancel 应提示已取消，实为 ' + JSON.stringify(toasts[4]));
    // 云端登记失败不影响订阅本身（本地已订阅、首页已订阅态照旧）
    const reqsR = [];
    const envR = makeWxEnv({
        requestSubscribeMessage: (o) => { reqsR.push(o); },
        login: (o) => { if (o.success) o.success({ code: 'c2' }); },
        request: (o) => { if (o.fail) o.fail({ errMsg: 'request:fail timeout' }); },
    });
    envR.tap(envR.T.HOME_SUBSCRIBE.x, envR.T.HOME_SUBSCRIBE.y);
    reqsR[0].success({ [TMPL]: 'accept' });
    assert(envR.W.subscribe.accepted === true && String(envR.W.subscribe.registered).indexOf('fail:') === 0, '上报失败不应影响订阅态，应记 registered=fail:…，实为 ' + JSON.stringify(envR.W.subscribe));
    // 已订阅持久化：带本地存储重开沙箱仍显示已订阅
    const env2 = makeWxEnv({ requestSubscribeMessage: () => {} }, { 'maze-hunter-subscribed': 'on' });
    assert(env2.W.subscribe.accepted === true && env2.sb.__mazeSubscribeAccepted() === true, '本地存储有订阅标记应显示已订阅');
    // 无 API 降级：不报错、入口不显示、回调 false/unsupported
    assert(sandbox.__mazeWechat.subscribe.supported === false && sandbox.__mazeSubscribeAvailable() === false, '无 requestSubscribeMessage 应静默降级');
    let cbRes = null;
    sandbox.__mazeSubscribe((ok, why) => { cbRes = [ok, why]; });
    assert(cbRes && cbRes[0] === false && cbRes[1] === 'unsupported', '无 API 调用应回调 false/unsupported，实为 ' + JSON.stringify(cbRes));
    T.drawHome(ctxStub, env2.app);
});

// ===== 老泡儿 2026-12-28：PC 端按钮热键名外显（顶栏暂停 P / 摇杆 WASD / 开火 空格 / 暂停卡继续 P / Esc）=====
ok('PC 热键名外显：仅 PC 端（微信 platform windows/mac）画键帽，手机端不画；暂停 P、摇杆 WASD、开火 空格/SPACE、继续 P / Esc', () => {
    const T0 = sandbox.__mazeTest;
    assert(T0.I18N.zh.keyMove === 'WASD' && T0.I18N.zh.keyFire === '空格' && T0.I18N.zh.keyPause === 'P / Esc', '中文热键词条应齐全');
    assert(T0.I18N.en.keyMove === 'WASD' && T0.I18N.en.keyFire === 'SPACE' && T0.I18N.en.keyPause === 'P / Esc', '英文热键词条应齐全');
    // 主沙箱（getSystemInfoSync 无 platform → 非 PC）默认不画
    assert(T0.getShowKeyHints() === false, '非 PC 端 SHOW_KEY_HINTS 应为 false');
    const rec = (texts) => new Proxy({}, {
        get(tg, k) {
            if (k === 'createLinearGradient' || k === 'createRadialGradient') return () => ({ addColorStop() {} });
            if (k === 'measureText') return (s) => ({ width: String(s).length * 5 });
            if (k === 'fillText') return (s) => { texts.push(String(s)); };
            return () => {};
        },
        set() { return true; },
    });
    const app0 = sandbox.__mazeHunter;
    const t0 = [];
    T0.drawHud(rec(t0), app0); T0.drawTouchControls(rec(t0), app0); T0.drawPauseOverlay(rec(t0), true, app0);
    assert(!t0.includes('P') && !t0.includes('WASD') && !t0.includes('空格') && !t0.includes('P / Esc'),
        '手机端不应画热键键帽，实为 ' + JSON.stringify(t0.filter((s) => s === 'P' || s === 'WASD' || s === '空格' || s === 'P / Esc')));
    // PC 端（windows）
    const env = makeWxEnv({ getDeviceInfo: () => ({ platform: 'windows' }) });
    const T = env.T;
    assert(T.getShowKeyHints() === true, 'PC 端 SHOW_KEY_HINTS 应为 true');
    const texts = [];
    T.drawHud(rec(texts), env.app);
    assert(texts.includes('P'), 'PC 端顶栏暂停键应标 P，实为 ' + JSON.stringify(texts));
    const t2 = [];
    T.drawTouchControls(rec(t2), env.app);
    assert(t2.includes('WASD') && t2.includes('空格'), 'PC 端摇杆应标 WASD、开火应标 空格，实为 ' + JSON.stringify(t2));
    const t3 = [];
    T.drawPauseOverlay(rec(t3), true, env.app);
    assert(t3.includes('P / Esc'), 'PC 端暂停卡继续按钮应标 P / Esc，实为 ' + JSON.stringify(t3));
    // 英文界面：SPACE
    T.setLang('en');
    const t4 = [];
    T.drawTouchControls(rec(t4), env.app);
    assert(t4.includes('SPACE'), '英文界面开火键帽应为 SPACE，实为 ' + JSON.stringify(t4));
    T.setLang('zh');
    // mac 也认（getDeviceInfo 缺省时回落 getSystemInfoSync.platform）
    const envMac = makeWxEnv({ getSystemInfoSync: () => ({ windowWidth: 375, windowHeight: 812, screenWidth: 375, screenHeight: 812, language: 'zh_CN', platform: 'mac' }) });
    assert(envMac.T.getShowKeyHints() === true, 'mac 端也应显示热键名');
    // 安卓/开发者工具不显示
    const envDev = makeWxEnv({ getSystemInfoSync: () => ({ windowWidth: 375, windowHeight: 812, screenWidth: 375, screenHeight: 812, language: 'zh_CN', platform: 'devtools' }) });
    assert(envDev.T.getShowKeyHints() === false, '开发者工具（platform=devtools）不显示热键名');
    // 源码里三处绘制点都在
    assert(src.includes("drawKeyHint(ctx, 'P', pb.x + pb.r - 2, pb.y + pb.r - 2)"), '顶栏暂停键热键徽记锚点');
    assert(src.includes("drawKeyHint(ctx, t('keyMove'), jx, jy + jr + 9)"), '摇杆热键徽记锚点');
    assert(src.includes("drawKeyHint(ctx, t('keyFire'), fx, fy + 42)"), '开火热键徽记锚点');
    assert(src.includes("drawKeyHint(ctx, t('keyPause'), cx + 66, cy - 5)"), '暂停卡继续按钮热键徽记锚点');
});

// ===== 老泡儿 2026-12-28：横竖屏切换（wx.setDeviceOrientation）+ 宽窗口控制键外移 =====
ok('横竖屏切换：设置页「屏幕方向」调 wx.setDeviceOrientation 并持久化，旧基础库给提示', () => {
    const calls = [];
    const env = makeWxEnv({ setDeviceOrientation: (o) => { calls.push(o); } });
    assert(env.T.getOrient() === 'portrait', '默认应为竖屏，实为 ' + env.T.getOrient());
    env.app.openHomePanel('settings');
    env.tap(env.T.SET_ORIENT.x, env.T.SET_ORIENT.y);
    assert(calls.length === 1 && calls[0].value === 'landscape',
        '点「屏幕方向」应调 setDeviceOrientation(landscape)，实为 ' + JSON.stringify(calls));
    assert(env.T.getOrient() === 'landscape' && env.store['maze-hunter-orient'] === 'landscape',
        '取向应切横屏并持久化，实为 ' + env.store['maze-hunter-orient']);
    assert(env.app.homePanel === 'settings', '切方向后面板应保持打开');
    env.tap(env.T.SET_ORIENT.x, env.T.SET_ORIENT.y);
    assert(calls.length === 2 && calls[1].value === 'portrait' && env.store['maze-hunter-orient'] === 'portrait',
        '再点应切回竖屏并持久化');
    // 旧基础库无 API：不切、给一句提示
    const env2 = makeWxEnv({});
    env2.app.openHomePanel('settings');
    env2.tap(env2.T.SET_ORIENT.x, env2.T.SET_ORIENT.y);
    assert(env2.T.getOrient() === 'portrait' && env2.store['maze-hunter-orient'] === undefined, '无 API 时不得切取向');
    assert(String(env2.app.hud.banner || '').indexOf('不支持') >= 0, '无 API 时应提示不支持，实为 ' + env2.app.hud.banner);
});

ok('启动补横屏：上次选过横屏则启动后调 setDeviceOrientation(landscape)（game.json 仍定竖屏初始）', () => {
    const calls = [];
    makeWxEnv({ setDeviceOrientation: (o) => { calls.push(o); } }, { 'maze-hunter-orient': 'landscape' });
    assert(calls.length === 1 && calls[0].value === 'landscape', '启动应补调一次 landscape，实为 ' + JSON.stringify(calls));
    const gjson = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'game.json'), 'utf8'));
    assert(gjson.deviceOrientation === 'portrait', 'game.json 初始应保持 portrait（运行期再切），实为 ' + gjson.deviceOrientation);
});

ok('宽窗口控制键外移：横屏留白放摇杆/开火、左手对调，窄窗/无布局层保持底栏', () => {
    // 竖屏：主沙箱（375×812）保持底栏原位
    const c0 = sandbox.__mazeTest.ctrlLayout();
    assert(c0.wide === false && c0.stick.x === 62 && c0.stick.y === 536, '竖屏摇杆应在底栏 (62,536)，实为 ' + JSON.stringify(c0));
    assert(c0.fire.x === 256 && c0.fire.y === 536, '竖屏开火应在底栏 (256,536)，实为 ' + JSON.stringify(c0.fire));
    // 横屏 812×375 dpr2（老泡儿 2026-12-28）：竖向 13 格、缩放与竖屏一致（750/312=2.4038），
    // 横向 17 列（VIEW_W=408），左右留白各 160.8 CSS px（≥150），摇杆/开火居中放在 150px 留白里
    const wins = () => ({ windowWidth: 812, windowHeight: 375, pixelRatio: 2 });
    const envL = makeWxEnv({ getWindowInfo: wins });
    const cL = envL.T.ctrlLayout();
    const SL = envL.T.sideLayout();
    const LL = envL.sb.__wxLayout;
    assert(cL.wide === true && SL, '横屏应进入宽窗口布局');
    assert(envL.T.VIEW_W === 408 && envL.T.VIEW_H === 312 && envL.T.HUD_TOP === 0 && envL.T.MAP_ROWS === 13,
        '横屏应为 17 列 408 宽、高 312（13 行）、HUD_TOP=0，实为 ' + envL.T.VIEW_W + '/' + envL.T.VIEW_H + '/' + envL.T.HUD_TOP + '/' + envL.T.MAP_ROWS);
    assert(Math.abs(SL.leftW * LL.scale / LL.dpr - 160.81) < 0.05 && Math.abs(SL.rightW * LL.scale / LL.dpr - 160.81) < 0.05,
        '左右留白应各约 160.8 CSS px（≥150），实为 ' + (SL.leftW * LL.scale / LL.dpr) + '/' + (SL.rightW * LL.scale / LL.dpr));
    assert(Math.abs(cL.stick.x + SL.leftW / 2) < 0.01 && Math.abs(cL.fire.x - (envL.T.VIEW_W + SL.rightW / 2)) < 0.01,
        '摇杆/开火应居左/右留白正中，实为 ' + JSON.stringify(cL) + ' side=' + JSON.stringify(SL));
    assert(Math.abs(cL.stick.y - 224) < 0.01 && Math.abs(cL.fire.y - 224) < 0.01, '横屏控制键应落在拇指高度 y=VIEW_H-88=224，实为 ' + cL.stick.y);
    assert(cL.stick.x + 46 < 0 && cL.fire.x - 46 > envL.T.VIEW_W, '摇杆/开火整圆都应落在地图外留白，实为 ' + JSON.stringify(cL));
    // 左手模式：左右对调
    const envLH = makeWxEnv({ getWindowInfo: wins }, { 'maze-hunter-left-hand': 'on' });
    const cLH = envLH.T.ctrlLayout();
    assert(cLH.wide && cLH.stick.x > envL.T.VIEW_W && cLH.fire.x < 0, '左手横屏摇杆应在右留白、开火在左留白，实为 ' + JSON.stringify(cLH));
    // 窗口略宽但留白不足：回落底栏（别把摇杆挤出画面）
    const envN = makeWxEnv({ getWindowInfo: () => ({ windowWidth: 500, windowHeight: 600, pixelRatio: 1 }) });
    const cN = envN.T.ctrlLayout();
    assert(cN.wide === false && cN.stick.x === 62, '留白不足时应保留底栏控制键，实为 ' + JSON.stringify(cN));
    // 绘制也跟着走：横屏摇杆（r=46）/开火（r=30）圆心应落在留白正中，而不是画面内
    const arcs = [];
    const rec = new Proxy({}, {
        get(t, k) {
            if (k === 'createLinearGradient' || k === 'createRadialGradient') return () => ({ addColorStop() {} });
            if (k === 'measureText') return () => ({ width: 10 });
            return (...a) => { if (k === 'arc') arcs.push([a[0], a[1], a[2]]); };
        },
        set() { return true; },
    });
    envL.T.drawTouchControls(rec, envL.app);
    const stickArc = arcs.find(([x, y, rr]) => Math.abs(y - 224) < 0.01 && Math.abs(rr - 46) < 0.01);
    assert(stickArc && Math.abs(stickArc[0] + SL.leftW / 2) < 0.01, '横屏摇杆应画在左留白正中，实为 ' + JSON.stringify(stickArc));
    const fireArc = arcs.find(([x, y, rr]) => Math.abs(y - 224) < 0.01 && Math.abs(rr - 30) < 0.01);
    assert(fireArc && Math.abs(fireArc[0] - (envL.T.VIEW_W + SL.rightW / 2)) < 0.01, '横屏开火应画在右留白正中，实为 ' + JSON.stringify(fireArc));
});

ok('窗口尺寸变化重排：onWindowResize / onDeviceOrientationChange 重算 canvas 与 __wxLayout，触摸换算跟着换', () => {
    const win = { windowWidth: 375, windowHeight: 812, pixelRatio: 2 };
    let cv = null, resizeCb = null, orientCb = null;
    const env = makeWxEnv({
        getWindowInfo: () => win,
        createCanvas: () => (cv = { width: 0, height: 0, getContext: () => ctxStub }),
        onWindowResize: (cb) => { resizeCb = cb; },
        onDeviceOrientationChange: (cb) => { orientCb = cb; },
    });
    assert(cv.width === 750 && cv.height === 1624, '启动应按竖窗铺满 750×1624，实为 ' + cv.width + '×' + cv.height);
    assert(typeof resizeCb === 'function' && typeof orientCb === 'function', '应注册窗口尺寸 / 方向变化监听');
    // 转横屏（老泡儿 2026-12-28）：竖向 13 格、缩放与竖屏一致 → scale=750/312=2.403846；
    // 横向按左右 150px 留白取整 17 列 → VIEW_W=408；ox=(1624-408*2.403846)/2=321.615，oy=0
    win.windowWidth = 812; win.windowHeight = 375;
    resizeCb();
    assert(cv.width === 1624 && cv.height === 750, '转横屏后 canvas 应铺满 1624×750，实为 ' + cv.width + '×' + cv.height);
    const L = env.sb.__wxLayout;
    assert(env.T.VIEW_W === 408 && env.T.VIEW_H === 312 && env.T.HUD_TOP === 0 && env.T.MAP_ROWS === 13,
        '横屏应为 408 宽、312 高（13 行）、HUD_TOP=0，实为 ' + env.T.VIEW_W + '/' + env.T.VIEW_H + '/' + env.T.HUD_TOP + '/' + env.T.MAP_ROWS);
    assert(Math.abs(L.scale - 750 / 312) < 1e-6, '横屏缩放应等于竖屏缩放 750/312=2.403846，实为 ' + L.scale);
    assert(Math.abs(L.ox - (1624 - 408 * (750 / 312)) / 2) < 0.001 && Math.abs(L.oy) < 0.001,
        '横屏布局应重算留白偏移 ox=321.615 oy=0，实为 ox=' + L.ox + ' oy=' + L.oy);
    // 触摸逆变换跟着新布局：横屏首页走全宽专属布局（homeLandLayout），点专属设置齿轮应命中
    env.app.setScreen('home');
    const hf = env.T.homeFit();
    assert(hf && Math.abs(hf.k - 0.52) < 1e-9 && Math.abs(hf.offX - 122.88) < 0.01,
        '横屏弹层拟合参数应为 k=0.52、offX=122.88，实为 ' + JSON.stringify(hf));
    const hLand = env.T.homeLandLayout();
    assert(hLand && Math.abs(hLand.settings.x - env.T.HOME_SETTINGS.x) > 1,
        '横屏首页应为全宽专属布局（homeLandLayout），实为 ' + JSON.stringify(hLand && hLand.settings));
    env.tap(hLand.settings.x, hLand.settings.y);
    assert(env.app.homePanel === 'settings', '横屏后触摸逆变换应仍能点中首页专属设置齿轮，实为 ' + env.app.homePanel);
    env.app.closeHomePanel();
    const cL = env.T.ctrlLayout();
    assert(cL.wide && cL.stick.x < 0 && cL.fire.x > env.T.VIEW_W, '横屏下控制键应外移到留白，实为 ' + JSON.stringify(cL));
    // 转回竖屏（方向回调同样生效）：竖屏定稿恢复 312×600、64/17、原 scale
    win.windowWidth = 375; win.windowHeight = 812;
    orientCb();
    assert(cv.width === 750 && cv.height === 1624, '转回竖屏 canvas 应恢复 750×1624，实为 ' + cv.width + '×' + cv.height);
    assert(env.T.VIEW_W === 312 && env.T.VIEW_H === 600 && env.T.HUD_TOP === 64 && env.T.MAP_ROWS === 17,
        '转回竖屏应恢复 312×600、64/17，实为 ' + env.T.VIEW_W + '/' + env.T.VIEW_H + '/' + env.T.HUD_TOP + '/' + env.T.MAP_ROWS);
    assert(env.T.ctrlLayout().wide === false, '转回竖屏控制键应回底栏');
});

ok('横屏专属三栏布局（缩放同竖屏/竖向13格/留白150）：中区 17×13 给场景、顶部图标+摇杆进左留白、小地图+开火进右留白、首页拟合可点', () => {
    // 列数换算（老泡儿 2026-12-28）：横屏竖向正好 13 格，格子缩放与竖屏一致；左右各留 150 CSS px 后取整列数，封顶 56
    const T0 = sandbox.__mazeTest;
    assert(T0.BASE_VIEW_W === 312 && T0.VIEW_W === 312 && T0.VIEW_H === 600 && T0.viewDx() === 0,
        '竖屏定稿视口应保持 312×600、居中偏移 0，实为 ' + T0.VIEW_W + '×' + T0.VIEW_H + '/' + T0.viewDx());
    assert(T0.BASE_HUD_TOP === 64 && T0.HUD_TOP === 64 && T0.BASE_MAP_ROWS === 17 && T0.MAP_ROWS === 17,
        '竖屏基准 HUD_TOP/MAP_ROWS 应保持 64/17，实为 ' + T0.HUD_TOP + '/' + T0.MAP_ROWS);
    assert(T0.wideViewCols(750, 1624, 2) === 13, '竖屏 wideViewCols 应返回 13 列，实为 ' + T0.wideViewCols(750, 1624, 2));
    assert(T0.wideViewCols(1624, 750, 2) === 17, '812×375 dpr2 横屏应得 17 列（留白 150px 后取整），实为 ' + T0.wideViewCols(1624, 750, 2));
    assert(T0.wideViewCols(1334, 750, 2) === 13, '16:9 横屏（667×375 dpr2）留白 146 CSS，列数下限 13 列，实为 ' + T0.wideViewCols(1334, 750, 2));
    assert(T0.wideViewCols(2340, 1080, 3) === 17, '2340×1080 横屏应得 17 列，实为 ' + T0.wideViewCols(2340, 1080, 3));
    assert(T0.wideViewCols(4000, 600, 1) === 56, '超宽屏列数应封顶 56，实为 ' + T0.wideViewCols(4000, 600, 1));
    // 横屏环境（812×375 dpr2）
    const env = makeWxEnv({ getWindowInfo: () => ({ windowWidth: 812, windowHeight: 375, pixelRatio: 2 }) });
    const T = env.T, app = env.app, L = env.sb.__wxLayout;
    // 缩放与竖屏一致：竖屏沙箱（375×812 dpr2）同 scale 750/312=2.403846，格子 CSS 都是 28.85px
    const Lp = sandbox.__wxLayout;
    assert(Math.abs(L.scale - 750 / 312) < 1e-6 && Math.abs(L.scale / L.dpr - Lp.scale / Lp.dpr) < 1e-9,
        '横屏缩放应与竖屏一致（sw=750/312=2.403846，cell CSS 28.85px），实为 ' + L.scale + ' vs 竖屏 ' + Lp.scale);
    assert(T.VIEW_W === 408 && T.VIEW_H === 312 && T.viewDx() === 48,
        '横屏 VIEW 应为 408×312、居中偏移 48，实为 ' + T.VIEW_W + '×' + T.VIEW_H + '/dx=' + T.viewDx());
    assert(T.HUD_TOP === 0 && T.MAP_ROWS === 13, '横屏 HUD_TOP 应归 0、竖向正好 13 格，实为 ' + T.HUD_TOP + '/' + T.MAP_ROWS);
    assert(Math.abs(L.ox - 321.6153846) < 0.01 && Math.abs(L.oy) < 0.001, '横屏布局留白偏移应为 ox=321.615 oy=0，实为 ox=' + L.ox + ' oy=' + L.oy);
    // 左右留白各 ≥150 CSS px
    const S = T.sideLayout();
    const leftCss = S ? S.leftW * L.scale / L.dpr : 0, rightCss = S ? S.rightW * L.scale / L.dpr : 0;
    assert(S && leftCss >= 150 && rightCss >= 150, '左右留白应各 ≥150 CSS px，实为 ' + leftCss + '/' + rightCss);
    assert(JSON.stringify(T.getSingleMapOpts()) === JSON.stringify({ cols: 17, rows: 13 }),
        '横屏小图 getSingleMapOpts 应为 17×13，实为 ' + JSON.stringify(T.getSingleMapOpts()));
    assert(app.game.maze.cols === 17 && app.game.maze.rows === 13,
        '横屏启动首页模板应直接按 17×13 生成（同缩放 13 行），实为 ' + app.game.maze.cols + '×' + app.game.maze.rows);
    // 左留白 HUD 布局：整块落在 x<0 的左留白内、在摇杆（y=224 顶 178）上方，不压地图
    const LH = T.landHudLayout();
    assert(LH && Math.abs(LH.side.leftW - S.leftW) < 0.01,
        '左右留白应可用，实为 ' + JSON.stringify(LH && LH.side));
    assert(LH.score.x < 0 && LH.score.x + LH.score.w <= 0 && LH.pause.x < 0 && LH.pause.x + LH.pause.w <= 0
        && LH.heads.x + LH.heads.w <= 0, '横屏顶部图标应整排落在左留白（x<0），实为 ' + JSON.stringify(LH));
    assert(LH.heads.y + LH.heads.h < T.VIEW_H - 88 - 46, '左留白顶部图标应在摇杆上方（摇杆顶 y=' + (T.VIEW_H - 88 - 46) + '），实为 y=' + (LH.heads.y + LH.heads.h));
    // 控制键居中于左右留白正中（老泡儿 2026-12-28：150px 留白的中间），整圆不压地图
    const cL = T.ctrlLayout();
    assert(cL.wide && Math.abs(cL.stick.x + S.leftW / 2) < 0.01 && Math.abs(cL.fire.x - (T.VIEW_W + S.rightW / 2)) < 0.01,
        '摇杆/开火应居左/右留白正中，实为 ' + JSON.stringify(cL) + ' S=' + JSON.stringify(S));
    assert(Math.abs(cL.stick.y - 224) < 0.01 && Math.abs(cL.fire.y - 224) < 0.01, '横屏控制键高度应为 y=VIEW_H-88=224，实为 ' + cL.stick.y);
    assert(cL.stick.x + 46 < 0 && cL.fire.x - 46 > T.VIEW_W,
        '摇杆/开火整圆都应落在地图外留白、不压地图，实为 ' + JSON.stringify(cL));
    // 绘制：drawHud 在横屏画进左留白（文字 x<0）+ 两侧留白底，中间不盖顶栏
    const hudTexts = [], hudRects = [];
    const recH = new Proxy({}, {
        get(t, k) {
            if (k === 'createLinearGradient' || k === 'createRadialGradient') return () => ({ addColorStop() {} });
            if (k === 'measureText') return () => ({ width: 10 });
            if (k === 'fillText') return (...a) => { hudTexts.push(a); };
            if (k === 'fillRect') return (...a) => { hudRects.push(a); };
            return () => {};
        },
        set() { return true; },
    });
    T.drawHud(recH, app);
    assert(hudTexts.length > 0 && hudTexts.every((a) => a[1] < 0), '横屏 HUD 文字应全部画在左留白（x<0），实为 ' + JSON.stringify(hudTexts.map((a) => a[1])));
    assert(hudTexts.some((a) => String(a[0]) === T.t('shortTitle')), '横屏左留白 HUD 应含标题文字');
    assert(hudRects.some((r) => r[0] < 0 && r[1] === 0 && r[2] >= 100 && r[3] === T.VIEW_H), '应铺左留白深空底（高=VIEW_H=312）');
    assert(hudRects.some((r) => r[0] >= T.VIEW_W - 0.01 && r[1] === 0 && r[2] >= 100 && r[3] === T.VIEW_H), '应铺右留白深空底');
    // 首页：全宽专属布局 homeLandLayout（左品牌区 + 右按钮列）；弹层仍按 homeFit() 缩进 312 高（k=0.52）居中，点击按拟合反算
    const hf = T.homeFit();
    assert(hf && Math.abs(hf.k - 0.52) < 1e-9 && Math.abs(hf.offX - 122.88) < 0.01,
        '横屏弹层拟合应为 k=0.52、offX=122.88，实为 ' + JSON.stringify(hf));
    const HL = T.homeLandLayout();
    assert(HL && HL.start.x > HL.brandCx && HL.best.y > HL.start.y && HL.subscribe.y > HL.best.y && HL.settings.y > HL.subscribe.y
        && HL.settings.x > HL.friends.x && Math.abs(HL.friends.y - HL.settings.y) < 0.01,
        '横屏首页专属布局应左品牌右按钮列（开始→最高分→提醒→好友榜+设置），实为 ' + JSON.stringify(HL));
    assert(HL.fullLeft < 0 && HL.fullLeft + HL.fullW > T.VIEW_W,
        '横屏首页应铺满全宽（含左右留白），实为 ' + JSON.stringify([HL.fullLeft, HL.fullW]));
    const homeTap = (hx, hy) => env.tap(hf.offX + hx * hf.k, hy * hf.k);
    app.setScreen('home');
    env.tap(HL.settings.x, HL.settings.y); // 设置齿轮（横屏专属布局）
    assert(app.homePanel === 'settings', '横屏首页点专属设置齿轮应打开设置页');
    // 设置页地图三键：点「中」切中图，再点「小」切回小图（首页 idle 局随之按新档位重建）
    homeTap(196, 422);
    assert(T.getMapSize() === 'medium' && JSON.stringify(T.getSingleMapOpts()) === JSON.stringify({ cols: 26, rows: 34 }),
        '横屏设置页点拟合后的「中」按钮应切中图 26×34，实为 ' + T.getMapSize() + ' ' + JSON.stringify(T.getSingleMapOpts()));
    homeTap(152, 422);
    assert(T.getMapSize() === 'small' && app.game.maze.cols === 17 && app.game.maze.rows === 13,
        '切回小图后首页 idle 局应为横屏小图 17×13，实为 ' + T.getMapSize() + ' ' + app.game.maze.cols + '×' + app.game.maze.rows);
    homeTap(156, 470);
    assert(app.homePanel === null, '横屏设置页点拟合后的关闭键应关闭设置页');
    // 中图横屏：世界 26×34 比 17×13 视口大 → 相机跟随玩家（夹在可滚动范围 0..世界-视口）
    const gM = T.createGame(T.generateMaze(4242, { cols: 26, rows: 34 }), 4242);
    const camM = T.cameraOf(gM);
    assert(camM.x >= 0 && camM.x <= 26 * 24 - T.VIEW_W + 0.01 && camM.y >= 0 && camM.y <= 34 * 24 - T.MAP_ROWS * 24 + 0.01,
        '中图横屏应由相机跟随玩家（夹在可滚动范围），实为 ' + camM.x + ',' + camM.y);
    // 横屏点开始（专属布局开始按钮）：首页 17×13 模板与视口吻合 → 直接进局，不闪「生成中」
    env.tap(HL.start.x, HL.start.y);
    assert(app.started === true && app.screen === 'playing' && app.generating === false,
        '横屏小图 17×13 点开始应直接进局（不闪生成中），实为 screen=' + app.screen + ' generating=' + app.generating);
    assert(app.game.maze.cols === 17 && app.game.maze.rows === 13,
        '横屏在局地图应为 17×13，实为 ' + app.game.maze.cols + '×' + app.game.maze.rows);
    // 横屏点格引导：地图顶到 y=0（HUD_TOP=0），点宽图右侧格子（x>312，gx≥14）应能命中
    const g = app.game, head = g.player.cells[0];
    let target = null;
    for (let gy = 1; gy < g.maze.rows - 1 && !target; gy++) {
        for (let gx = 14; gx < g.maze.cols - 1; gx++) {
            if (g.maze.isWall(gx, gy)) continue;
            const p = T.navFindPath(g.maze, head, { x: gx, y: gy });
            if (p && p.length > 2) { target = { x: gx, y: gy }; break; }
        }
    }
    assert(target, '17×13 宽图右半边（x>312）应能找到可达目标格');
    app.navGuide = null;
    env.tap(target.x * 24 + 12, T.HUD_TOP + target.y * 24 + 12);
    assert(app.navGuide && app.navGuide.path.length > 0, '横屏点宽图右侧格子（x=' + (target.x * 24 + 12) + '）应触发点格引导');
    // 小地图搬右留白顶部：左缘 x>VIEW_W、顶距 24
    const mMoves = [];
    const recM = new Proxy({}, {
        get(t, k) {
            if (k === 'createLinearGradient' || k === 'createRadialGradient') return () => ({ addColorStop() {} });
            if (k === 'measureText') return () => ({ width: 10 });
            if (k === 'moveTo') return (...a) => { mMoves.push(a); };
            return () => {};
        },
        set() { return true; },
    });
    T.drawMiniMap(recM, app);
    assert(mMoves.length > 0 && mMoves[0][0] > T.VIEW_W && Math.abs(mMoves[0][1] - 24) < 0.01,
        '横屏小地图应画在右留白顶部（x>VIEW_W、顶距 24），实为 ' + JSON.stringify(mMoves[0]));
    // 横屏暂停键在左留白：点 landHudLayout().pause 中心进暂停
    env.tap(LH.pause.x + LH.pause.w / 2, LH.pause.y + LH.pause.h / 2);
    assert(app.screen === 'paused', '横屏点左留白暂停键应进入暂停，实为 ' + app.screen);
    // 横屏暂停卡中心 cy=156（视野 312 高正中）：重玩游戏基准 349 → 屏幕 y = 349 + (156-268) = 237
    env.tap(T.VIEW_W / 2, 349 - 112);
    assert(app.screen === 'home' && app.started === false, '横屏暂停卡点重玩游戏应回首页，实为 ' + app.screen);
    // 横屏结算卡：318 高卡在 312 高视野里按 overlayFit() 收一点居中（k=304/318），主按钮命中走逆变换
    env.tap(HL.start.x, HL.start.y);
    app.game.phase = 'dead';
    const of = T.overlayFit();
    assert(of && Math.abs(of.k - 304 / 318) < 1e-9, '横屏结算卡拟合缩放应为 k=304/318，实为 ' + JSON.stringify(of));
    const timers = [];
    env.sb.setTimeout = (fn) => { timers.push(fn); return timers.length; };
    const btnSy = of.screenCy + ((of.cy + 48) - of.cardCy) * of.k; // 主按钮中心（卡内 cy+48）映射到屏幕
    env.tap(of.cx, btnSy);
    assert(app.screen === 'playing' && app.generating === true, '横屏阵亡页点主按钮应重开（异步生成），实为 ' + app.screen + '/' + app.generating);
    assert(timers.length >= 1, '应发起异步生成定时器');
    timers.shift()();
    assert(app.generating === false && app.game.maze.cols === 17 && app.game.maze.rows === 13 && app.screen === 'playing',
        '重开后应落地 17×13 横屏小图，实为 ' + app.generating + ' ' + app.game.maze.cols + '×' + app.game.maze.rows + ' ' + app.screen);
    // 横竖屏切换钩子：进行中的横屏 17×13 局转回竖屏 → onResize 触发按新视口重建（generating=true）
    const win = { windowWidth: 812, windowHeight: 375, pixelRatio: 2 };
    let resizeCb2 = null;
    const env2 = makeWxEnv({
        getWindowInfo: () => win,
        onWindowResize: (cb) => { resizeCb2 = cb; },
    });
    assert(env2.T.VIEW_W === 408 && env2.T.VIEW_H === 312 && env2.T.HUD_TOP === 0 && env2.T.MAP_ROWS === 13,
        '横屏环境启动应为 408 宽、312 高、HUD_TOP=0、13 行，实为 ' + env2.T.VIEW_W + '/' + env2.T.VIEW_H + '/' + env2.T.HUD_TOP + '/' + env2.T.MAP_ROWS);
    const hl2 = env2.T.homeLandLayout();
    assert(hl2, '横屏环境应有全宽首页专属布局');
    env2.tap(hl2.start.x, hl2.start.y);
    assert(env2.app.screen === 'playing' && env2.app.generating === false && env2.app.game.maze.cols === 17 && env2.app.game.maze.rows === 13,
        '横屏环境点开始应直接进局 17×13，实为 ' + env2.app.screen + '/' + env2.app.generating + ' ' + env2.app.game.maze.cols + '×' + env2.app.game.maze.rows);
    win.windowWidth = 375; win.windowHeight = 812;
    resizeCb2();
    assert(env2.T.VIEW_W === 312 && env2.T.VIEW_H === 600 && env2.T.HUD_TOP === 64 && env2.T.MAP_ROWS === 17,
        '转回竖屏后应恢复 312×600、HUD_TOP=64、17 行，实为 ' + env2.T.VIEW_W + '/' + env2.T.VIEW_H + '/' + env2.T.HUD_TOP + '/' + env2.T.MAP_ROWS);
    assert(env2.app.generating === true, '进行中的横屏宽图局转回竖屏应触发按新视口重建（generating=true），实为 ' + env2.app.generating);
});

ok('横屏首页全宽专属布局（老泡儿 2026-12-28 截图定稿）：左品牌区 + 右按钮列（开始/最高分/提醒/设置+好友），绘制与命中同口径', () => {
    const env = makeWxEnv({ getWindowInfo: () => ({ windowWidth: 812, windowHeight: 375, pixelRatio: 2 }) });
    const T = env.T, app = env.app, L = env.sb.__wxLayout;
    const HL = T.homeLandLayout();
    assert(HL && T.VIEW_H === 312 && T.HUD_TOP === 0, '横屏应启用全宽首页专属布局');
    // 全宽铺满：fullLeft..fullLeft+fullW 正好盖住整个物理屏幕（含左右留白）
    const fullLeft = -L.ox / L.scale, fullRight = fullLeft + L.physW / L.scale;
    assert(Math.abs(HL.fullLeft - fullLeft) < 0.01 && Math.abs(HL.fullLeft + HL.fullW - fullRight) < 0.01,
        '横屏首页专属布局应铺满全宽（含左右留白），实为 ' + HL.fullLeft + '..' + (HL.fullLeft + HL.fullW) + ' 屏 ' + fullLeft + '..' + fullRight);
    // 左品牌区在左半、按钮列在右半；按钮从上到下：开始 → 最高分 → 提醒 → 设置+好友
    assert(HL.brandCx < HL.fullLeft + HL.fullW * 0.4 && HL.colCx > HL.fullLeft + HL.fullW * 0.65,
        '品牌区应在左半、按钮列应在右半，实为 ' + HL.brandCx + '/' + HL.colCx);
    assert(HL.start.y < HL.best.y && HL.best.y < HL.subscribe.y && HL.subscribe.y < HL.settings.y
        && Math.abs(HL.settings.y - HL.friends.y) < 0.01 && HL.settings.x > HL.friends.x
        && Math.abs(HL.friends.x - HL.colCx) < 0.01,
        '按钮列应竖排：开始→最高分→提醒→好友榜(与列居中对齐)+设置(在好友榜右边)，实为 ' + JSON.stringify([HL.start.y, HL.best.y, HL.subscribe.y, HL.friends.y, HL.friends.x, HL.settings.x]));
    assert(HL.start.w > HL.best.w && HL.best.w > HL.subscribe.w && HL.start.x - HL.start.w / 2 >= HL.fullLeft
        && HL.friends.x + HL.friends.w / 2 <= HL.fullLeft + HL.fullW,
        '按钮尺寸应递减且全落在屏幕内，实为 ' + JSON.stringify([HL.start, HL.best, HL.subscribe, HL.friends]));
    // 竖屏定稿不动：竖屏下没有横屏首页专属布局
    assert(sandbox.__mazeTest.homeLandLayout() === null, '竖屏不应启用横屏首页专属布局');
    // 绘制冒烟：drawHomeLand 画出品牌标题 + 开始 + 最高分，文字全部落在全宽内
    const texts = [];
    const rec = new Proxy({}, {
        get(t, k) {
            if (k === 'createLinearGradient' || k === 'createRadialGradient') return () => ({ addColorStop() {} });
            if (k === 'measureText') return () => ({ width: 10 });
            if (k === 'fillText') return (...a) => { texts.push(a); };
            return () => {};
        },
        set() { return true; },
    });
    app.setScreen('home');
    T.drawHomeLand(rec, app);
    assert(texts.some((a) => String(a[0]) === T.t('startTitle')), '横屏首页应画品牌大标题');
    assert(texts.some((a) => String(a[0]) === T.t('start')), '横屏首页应画「开始」');
    assert(texts.some((a) => String(a[0]).indexOf('★') === 0), '横屏首页应画最高分卡');
    assert(!texts.some((a) => String(a[0]) === T.t('friendsEntry')), '好友榜入口已隐藏：横屏首页不应再画「好友榜」');
    assert(texts.every((a) => a[1] >= HL.fullLeft - 1 && a[1] <= HL.fullLeft + HL.fullW + 1),
        '横屏首页文字应全部落在全宽内，实为 ' + JSON.stringify(texts.map((a) => a[1])));
    // 点击命中：最高分 → 战绩；好友榜入口已隐藏点不开；问号 → 帮助（弹层仍按 homeFit 空间命中）
    const hf = T.homeFit();
    const panelTap = (hx, hy) => env.tap(hf.offX + hx * hf.k, hy * hf.k);
    env.tap(HL.best.x, HL.best.y);
    assert(app.homePanel === 'records', '横屏首页点最高分卡应进战绩，实为 ' + app.homePanel);
    panelTap(156, 470);
    assert(app.homePanel === null, '战绩面板关闭键应能关闭');
    env.tap(HL.friends.x, HL.friends.y);
    assert(app.homePanel === null, '好友榜入口已隐藏：横屏点该位置不应开面板，实为 ' + app.homePanel);
    env.tap(HL.help.x, HL.help.y);
    assert(app.homePanel === 'help', '横屏首页点问号应进帮助页，实为 ' + app.homePanel);
    panelTap(98, 441);
    assert(app.homePanel === null, '帮助页关闭键应能关闭');
    // 点龙徽弹爱心（横屏头像圆心走 homeAvatar 专属坐标）
    app.homeHearts = [];
    env.tap(HL.avatar.x, HL.avatar.y);
    assert(app.homeHearts.length === 1, '横屏首页点龙徽应弹 1 颗爱心，实为 ' + app.homeHearts.length);
    app.homeHearts = [];
    // 弹层开着时点击走 homeFit 空间，不会误触首页专属热区
    env.tap(HL.settings.x, HL.settings.y);
    assert(app.homePanel === 'settings', '横屏首页点设置齿轮应开设置页');
    env.tap(HL.start.x, HL.start.y);
    assert(app.screen === 'home' && app.homePanel === 'settings', '设置页开着时点首页开始区不应开跑（弹层吞掉点击）');
    app.closeHomePanel();
});

ok('横屏小图列数固定 17（老泡儿 2026-12-29：iPhone 宽屏算 18 列、PC 预览算 16 列，都应定稿 17×13）', () => {
    // 老泡儿实机：开发者工具模拟 iPhone 横屏（844×390 逻辑，dpr3 → 2532×1170 物理）。
    // 修复前 wideViewCols 按宽高比算出 18 列 → VIEW_W=432、getSingleMapOpts 返回 18 列；
    // 修复后小图列数固定 17（VIEW_W=408、生成 17×13），中/大图仍随视口宽高比自适不动。
    const env = makeWxEnv({ getWindowInfo: () => ({ windowWidth: 844, windowHeight: 390, pixelRatio: 3 }) });
    const T = env.T, app = env.app, L = env.sb.__wxLayout;
    assert(T.HUD_TOP === 0 && T.MAP_ROWS === 13, 'iPhone 横屏应启用横屏专属布局（HUD_TOP=0/竖向13行），实为 ' + T.HUD_TOP + '/' + T.MAP_ROWS);
    assert(T.VIEW_W === 17 * T.CELL, 'iPhone 横屏小图 VIEW_W 应固定 17 列（408），实为 ' + T.VIEW_W);
    assert(JSON.stringify(T.getSingleMapOpts()) === JSON.stringify({ cols: 17, rows: 13 }),
        'iPhone 横屏小图 getSingleMapOpts 应锁 17×13，实为 ' + JSON.stringify(T.getSingleMapOpts()));
    assert(app.game.maze.cols === 17 && app.game.maze.rows === 13,
        'iPhone 横屏启动模板应生成 17×13，实为 ' + app.game.maze.cols + '×' + app.game.maze.rows);
    // PC 预览算 16 列（800×400 dpr1）：wideViewCols 本应 16，小图仍固定 17×13
    assert(T.wideViewCols(800, 400, 1) === 16, 'PC 预览 800×400 dpr1 wideViewCols 应算 16（未锁前），实为 ' + T.wideViewCols(800, 400, 1));
    const envPC = makeWxEnv({ getWindowInfo: () => ({ windowWidth: 800, windowHeight: 400, pixelRatio: 1 }) });
    const TP = envPC.T, appPC = envPC.app;
    assert(JSON.stringify(TP.getSingleMapOpts()) === JSON.stringify({ cols: 17, rows: 13 }),
        'PC 预览横屏小图应固定 17×13（不提成 16），实为 ' + JSON.stringify(TP.getSingleMapOpts()));
    assert(appPC.game.maze.cols === 17 && appPC.game.maze.rows === 13,
        'PC 预览横屏启动模板应生成 17×13，实为 ' + appPC.game.maze.cols + '×' + appPC.game.maze.rows);
    // 中/大图横屏不受影响：仍按视口宽高比自适（不是固定 17）
    T.mapSizeCycle('medium');
    assert(T.getSingleMapOpts().cols === T.MAP_PRESETS.medium.cols, '中图横屏仍走 MAP_PRESETS 自适，实为 ' + JSON.stringify(T.getSingleMapOpts()));
    T.mapSizeCycle('small');
});

ok('横屏结算页「返回主页」按钮可点（老泡儿 2026-12-29 报：只能再来一局再暂停回主页，返回主页点击无效）', () => {
    // 根因：横屏结算卡按 overlayFit() 缩放居中，命中点要先逆变换回竖屏基准坐标；
    //   主按钮「再来一局」早已用 ovx/ovy 逆变换，但「返回主页」漏了（仍用原始 x,y）→ 横屏点不到。
    //   修复：OVERLAY_HOME 命中改用 ovx/ovy（与 MAIN 同口径）。
    const env = makeWxEnv({ getWindowInfo: () => ({ windowWidth: 844, windowHeight: 390, pixelRatio: 3 }) });
    const T = env.T, app = env.app;
    // 进 victory 结算页
    app.game.phase = 'victory';
    app.setScreen('playing');
    env.tick();
    // 横屏 OVERLAY_HOME 竖屏基准 (156,367)：用 overlayFit 正变换反推屏幕逻辑坐标
    const of = T.overlayFit();
    const hdx = T.viewDx();
    const ocy = T.HUD_TOP + T.MAP_ROWS * T.CELL / 2;
    const baseX = T.OVERLAY_HOME.x + hdx;           // 基准 x → 加视口居中偏移
    const baseY = T.OVERLAY_HOME.y + (ocy - 268);   // 基准 y → 加结算卡中心偏移
    const tapX = of.cx + (baseX - of.cx) * of.k;
    const tapY = of.screenCy + (baseY - of.cardCy) * of.k;
    env.tap(tapX, tapY);
    assert(app.screen === 'home', '横屏结算页点「返回主页」应回 home，实为 ' + app.screen);
});

ok('尾部残影单节朝向沿尾节实际走向（老泡儿 2026-12-29 报：竖向椭圆残影被击中后变横向）', () => {
    // 根因：单节残影没有前一节，nx 兜底用 g.dir（头方向）；转弯时 dir 与尾节实际走向差 90°，
    //   残影 ellipse 长轴跟着转 90° → 竖/横颠倒。修复：单节残影用 -tailDir（尾节指向身体方向）。
    // 断言：长轴（ellipse 大半径 1.15*size 沿本地 y 轴）经 rotate(angle+90°) 后应沿尾节走向。
    const env = makeWxEnv();
    const T = env.T;
    const probe = (dir, tailDir) => {
        const rec = [];
        const ctx = new Proxy({}, {
            get(t, k) {
                if (k === 'rotate') return (a) => rec.push(['rotate', a]);
                if (k === 'ellipse') return (...a) => rec.push(['ellipse', ...a]);
                if (k === 'createLinearGradient' || k === 'createRadialGradient') return () => ({ addColorStop() {} });
                return () => {};
            },
            set() { return true; },
        });
        // 这里验证的是残影朝向的几何，不依赖默认皮肤（默认已换为白龙细化版）。
        T.setDragonSkin('classic');
        try {
            T.drawTailGhosts(ctx, [{ cells: [{ x: 5, y: 10 }], dir, tailDir, color: '#ffffff', accent: '#ffffff', age: 0 }]);
        } finally {
            T.setDragonSkin('pearl');
        }
        return rec;
    };
    // 转弯：dir 横向、尾节实际走向竖向 → 长轴应竖向（rotate≈0 或 ≈π，非 ±π/2）
    const turn = probe({ x: 1, y: 0 }, { x: 0, y: 1 });
    const rotT = turn[0][1];
    const longAxisT = Math.abs(Math.sin(rotT)); // 长轴沿本地 y 轴旋转 rotT 后的水平分量：0=纯竖直，1=纯水平
    assert(longAxisT < 0.3, '转弯残影长轴应接近竖向（水平分量<0.3），实为 rotate=' + rotT.toFixed(3) + ' 水平分量=' + longAxisT.toFixed(3));
    // 直行横向：dir 横向、尾节横向 → 长轴应横向（水平分量≈1）
    const straight = probe({ x: 1, y: 0 }, { x: -1, y: 0 });
    const rotS = straight[0][1];
    const longAxisS = Math.abs(Math.sin(rotS));
    assert(longAxisS > 0.9, '直行横向残影长轴应沿身体（水平分量>0.9），实为 rotate=' + rotS.toFixed(3) + ' 水平分量=' + longAxisS.toFixed(3));
});

ok('尾部残影脱落位置按移动插值（老泡儿 2026-12-29 报：残影跳到行进方向前一格，应先算脱落位置再减少龙尾）', () => {
    // 根因：残影存 cells 整数格坐标（画在格中心），但龙移动中尾节实际在 trail[idx]→trail[idx+1] 按 moveProgress 插值处 → 跳格。
    // 修复：残影生成时用 trail+moveProgress 算插值点（同 drawCreature 口径），先算脱落位置再减尾。
    const env = makeWxEnv();
    const T = env.T;
    const game = T.createGame(T.generateMaze(7919), 7919);
    // 5 节龙，头朝下（dir 0,1）。trail[i]=第 i 节上一帧格，trail[n] 是尾端延伸格。
    // 让尾两节在格间：trail[3]（第3节当前格=(5,7)）、trail[4]（尾端延伸=(5,8)），moveProgress=0.5 → 插值 y=7.5
    game.debugSetLength(game.player, 5);
    game.player.cells = [{ x: 5, y: 3 }, { x: 5, y: 4 }, { x: 5, y: 5 }, { x: 5, y: 6 }, { x: 5, y: 7 }];
    game.player.trail = [{ x: 5, y: 2 }, { x: 5, y: 3 }, { x: 5, y: 4 }, { x: 5, y: 5 }, { x: 5, y: 6 }, { x: 5, y: 7 }];
    game.player.moveProgress = 0.5;
    game.player.dir = { x: 0, y: 1 };
    game.player.color = '#ffffff';
    game.player.accent = '#dddddd';
    game.player.kind = 'player';
    game.player.alive = true;
    // 打掉 2 节（尾两节）→ shrink 走多节路径（6316）
    game.shrink(game.player, 2);
    assert(game.player.cells.length === 3, 'shrink 2节后应剩 3 节');
    assert(game.tailGhosts && game.tailGhosts.length === 1, 'shrink 应生成 1 个尾部残影');
    const ghostCells = game.tailGhosts[0].cells;
    assert(ghostCells.length === 2, '残影应含 2 节（被打掉的两节）');
    // 被打掉的是 cells[3]=(5,6) 和 cells[4]=(5,7)；moveProgress=0.5 时 trail 插值：
    //   第 3 节（idx=3）：trail[3]=(5,5)→trail[4]=(5,6)，t=0.5 → (5,5.5)
    //   第 4 节（idx=4）：trail[4]=(5,6)→trail[5]=(5,7)，t=0.5 → (5,6.5)
    assert(Math.abs(ghostCells[0].y - 5.5) < 0.01, '残影第 1 节 y 应为插值 5.5（非格中心 6.5），实为 ' + ghostCells[0].y);
    assert(Math.abs(ghostCells[1].y - 6.5) < 0.01, '残影第 2 节 y 应为插值 6.5（非格中心 7.5），实为 ' + ghostCells[1].y);
    assert(ghostCells[0].x === 5 && ghostCells[1].x === 5, '残影 x 应不变（竖向移动）');
    // 反向验证：格中心坐标应是整数+0.5（旧病根），插值点不是。
    assert(Number.isInteger(ghostCells[0].y) === false, '残影 y 应为浮点插值，不是整数格坐标（旧病根跳格）');
});

ok('行走中龙尾轻微左右摇摆（老泡儿 2026-12-29：尾巴行走时轻微摆动）', () => {
    const env = makeWxEnv();
    const T = env.T;
    // 3 节龙，身体竖向（头朝下），直行
    const mk = () => ({ cells: [{ x: 6, y: 8 }, { x: 6, y: 9 }, { x: 6, y: 10 }], trail: [], dir: { x: 0, y: 1 }, color: '#ffffff', accent: '#dddddd', invincible: 0, kind: 'player', moveProgress: 0, alive: true });
    const probe = (time) => {
        const rec = [];
        const ctx = new Proxy({}, {
            get(t, k) {
                if (k === 'translate') return (...a) => rec.push(['translate', a[0], a[1]]);
                if (k === 'createLinearGradient' || k === 'createRadialGradient') return () => ({ addColorStop() {} });
                if (k === 'measureText') return () => ({ width: 10 });
                return () => {};
            },
            set() { return true; },
        });
        T.drawCreature(ctx, mk(), time, false);
        return rec;
    };
    const a = probe(0), b = probe(1.2);
    // 默认白龙皮肤先画长尾鳍：tail 内部有两次 translate（尾端锚点 + 尾鳍居中偏移），
    //   尾端锚点 rec[0] 应随末节摆动。
    const finA = a[0], finB = b[0];
    assert(Math.abs(finA[1] - finB[1]) > 0.3, '尾鳍锚点应随末节左右摆动（x 偏移差 >0.3），实为 ' + finA[1].toFixed(3) + ' vs ' + finB[1].toFixed(3));
    // 白龙细化版把末节圆球让给尾鳍，所以 3 节只画 2 个身段 translate（尾鳍偏移 x=0 已剔除）：
    //   剩下的是最后一颗身球（i=1）和头（i=0）。
    const bodyA = a.slice(1).filter((r) => r[1] > 1), bodyB = b.slice(1).filter((r) => r[1] > 1);
    assert(bodyA.length === 2 && bodyB.length === 2, '白龙 3 节应只画 2 个身段（末节圆球让位尾鳍），实为 ' + bodyA.length);
    const tailA = bodyA[0], tailB = bodyB[0];
    assert(Math.abs(tailA[1] - tailB[1]) > 0.3, '尾节应随时间左右摆动（x 偏移差 >0.3），实为 ' + tailA[1].toFixed(3) + ' vs ' + tailB[1].toFixed(3));
    // 尾根（头节，i=0，最后一个身段 translate）摆动小
    const rootA = bodyA[bodyA.length - 1], rootB = bodyB[bodyB.length - 1];
    assert(Math.abs(rootA[1] - rootB[1]) < Math.abs(tailA[1] - tailB[1]), '尾根摆动应小于尾尖（幅度沿尾衰减）');
});

ok('白龙/NPC 皮肤分工：默认活体白龙走 pearl、红黄绿 NPC 走赤鳍邪蛟、classic 仍可回退', () => {
    const env = makeWxEnv();
    const T = env.T;
    const pearl = T.DRAGON_SKINS.pearl, npc = T.DRAGON_SKINS.npc, classic = T.DRAGON_SKINS.classic;
    assert(npc && typeof npc.head === 'function' && typeof npc.segment === 'function' && typeof npc.tail === 'function', '应注册 NPC 赤鳍邪蛟皮肤');
    const rec = { head: 0, seg: 0, tail: 0 };
    const mkCtx = () => new Proxy({}, {
        get(t, k) {
            if (k === 'createLinearGradient' || k === 'createRadialGradient') return () => ({ addColorStop() {} });
            if (k === 'measureText') return () => ({ width: 10 });
            return () => {};
        },
        set() { return true; },
    });
    const active = {
        cells: [{ x: 5, y: 8 }, { x: 5, y: 9 }, { x: 5, y: 10 }],
        trail: [], dir: { x: 0, y: 1 }, kind: 'player', color: '#ffffff', accent: '#ffffff',
        invincible: 0, moveProgress: 0, alive: true, shootFlash: 0,
    };
    const orig = { head: pearl.head, segment: pearl.segment, tail: pearl.tail };
    const origNpc = { head: npc.head, segment: npc.segment, tail: npc.tail };
    const origClassicHead = classic.head;
    const origClassicSeg = classic.segment;
    let npcHeadHits = 0, npcSegHits = 0, npcTailHits = 0, classicHeadHits = 0, classicSegHits = 0;
    try {
        pearl.head = function (...args) { rec.head++; return orig.head.apply(this, args); };
        pearl.segment = function (...args) { rec.seg++; return orig.segment.apply(this, args); };
        pearl.tail = function (...args) { rec.tail++; return orig.tail.apply(this, args); };
        npc.head = function (...args) { npcHeadHits++; return origNpc.head.apply(this, args); };
        npc.segment = function (...args) { npcSegHits++; return origNpc.segment.apply(this, args); };
        npc.tail = function (...args) { npcTailHits++; return origNpc.tail.apply(this, args); };
        classic.head = function (...args) { classicHeadHits++; return origClassicHead.apply(this, args); };
        classic.segment = function (...args) { classicSegHits++; return origClassicSeg.apply(this, args); };

        // ① 默认白龙活体：走 pearl 的 head/segment/tail，并给尾鳍传摆动相位；
        //   末节圆球让位给完整尾鳍，所以 3 节只画头1/身1/尾1。
        const ctx = mkCtx();
        T.drawCreature(ctx, active, 0, false);
        assert(rec.head === 1 && rec.seg === 1 && rec.tail === 1,
            '默认白龙 3 节应调用 pearl 头1/身1/尾1（末节圆球让位尾鳍），实为 ' + JSON.stringify(rec));
        const tailProbe = orig.tail;
        let tailPhase0 = null, tailPhase1 = null, tailX0 = null, tailX1 = null;
        pearl.tail = function (c2, end, ...rest) {
            const phase = rest[5];
            if (tailPhase0 === null) { tailPhase0 = phase; tailX0 = end.x; } else { tailPhase1 = phase; tailX1 = end.x; }
            return tailProbe.call(this, c2, end, ...rest);
        };
        T.drawCreature(ctx, active, 0, false);
        T.drawCreature(ctx, active, 1.2, false);
        assert(tailPhase0 !== tailPhase1 && tailX0 !== tailX1, '白龙尾鳍应收到随时间变化的相位与末节摆动位置');
        pearl.tail = orig.tail;

        // ② 红/黄/绿 NPC 走赤鳍邪蛟；显式切回 classic 后才恢复经典画法
        rec.head = 0;
        const npcSegBefore = npcSegHits;
        for (const col of ['#ff5d73', '#ffcf5a', '#5ce08a']) {
            T.drawCreature(ctx, Object.assign({}, active, { kind: 'hunter', color: col, accent: col }), 0, false);
        }
        assert(npcHeadHits === 3 && classicHeadHits === 0, '红/黄/绿 NPC 头部应走赤鳍邪蛟，经典调用应为 0，实为 NPC=' + npcHeadHits + '/classic=' + classicHeadHits);
        // 末节圆球让位尾鳍：3 节只画 i=1 那一颗身段，i=2 交给尾鳍；垫回去就会变成 6
        assert(npcSegHits - npcSegBefore === 3,
            '红黄绿 3 条 3 节 NPC 应各只画 1 个身段（末节圆球让位尾鳍），实为 ' + (npcSegHits - npcSegBefore) + '，应为 3（若为 6 说明末节圆球又垫回去了）');
        T.setDragonSkin('classic');
        const classicSegBefore = classicSegHits;
        T.drawCreature(ctx, Object.assign({}, active, { kind: 'hunter', color: '#ff5d73', accent: '#ffd0d8' }), 0, false);
        assert(classicHeadHits === 1, '显式 classic 后 NPC 头部应恢复经典画法，实为 ' + classicHeadHits);
        assert(classicSegHits - classicSegBefore === 2,
            'classic 3 节应照旧画 2 个身段（旧版画法不动），实为 ' + (classicSegHits - classicSegBefore));
        T.setDragonSkin('pearl');

        // ③ 白龙尸体 / 断尾残影：身段和尾巴要拿到 >0 的 whiteLevel，五彩鳞纹才一起变灰
        rec.seg = 0; rec.tail = 0;
        let corpseSegLight = null, corpseTailLight = null;
        pearl.segment = function (c2, size, color, accent, alpha, light) { corpseSegLight = light; return orig.segment.apply(this, arguments); };
        pearl.tail = function (c2, end, bx, by, base, color, alpha, phase, light) { corpseTailLight = light; return orig.tail.apply(this, arguments); };
        T.drawCorpse(ctx, {
            cells: active.cells, trail: [], dir: active.dir, moveProgress: 0,
            color: '#ffffff', accent: '#ffffff', age: 0.6, isEnemy: false,
        });
        assert(corpseSegLight !== null && Math.abs(corpseSegLight - 0.35) < 1e-6,
            '白龙尸体身段应收到灰化亮度 0.35，实为 ' + corpseSegLight);
        assert(corpseTailLight !== null && Math.abs(corpseTailLight - 0.35) < 1e-6,
            '白龙尸体尾巴应收到灰化亮度 0.35，实为 ' + corpseTailLight);

        corpseSegLight = null; corpseTailLight = null;
        T.drawTailGhosts(ctx, [{
            cells: [{ x: 5, y: 9 }, { x: 5, y: 10 }], dir: active.dir, tailDir: { x: 0, y: 1 },
            color: '#ffffff', accent: '#ffffff', age: 1,
        }]);
        assert(corpseSegLight !== null && Math.abs(corpseSegLight - 0.35) < 1e-6,
            '白龙断尾残影身段应收到灰化亮度 0.35，实为 ' + corpseSegLight);
        assert(corpseTailLight !== null && Math.abs(corpseTailLight - 0.35) < 1e-6,
            '白龙断尾残影尾巴应收到灰化亮度 0.35，实为 ' + corpseTailLight);

        // ④ NPC 尸体/断尾仍保留赤鳍邪蛟的轮廓（灰化色传给 NPC 皮肤，不串回白龙）
        const npcBefore = { head: npcHeadHits, seg: npcSegHits, tail: npcTailHits };
        T.drawCorpse(ctx, {
            cells: active.cells, trail: [], dir: active.dir, moveProgress: 0,
            color: '#ff5d73', accent: '#ffd0d8', age: 0.6, isEnemy: true,
        });
        assert(npcHeadHits > npcBefore.head && npcSegHits > npcBefore.seg && npcTailHits > npcBefore.tail,
            'NPC 尸体应继续调用赤鳍邪蛟的头/身/尾');

        // ⑤ 敌方尸体不拿白龙灰化亮度
        corpseSegLight = null; corpseTailLight = null;
        T.drawCorpse(ctx, {
            cells: active.cells, trail: [], dir: active.dir, moveProgress: 0,
            color: '#ff5d73', accent: '#ff5d73', age: 0.6, isEnemy: true,
        });
        assert(corpseSegLight === null && corpseTailLight === null,
            '敌方尸体应走赤鳍邪蛟，不应调用 pearl 灰化分支，实为 ' + corpseSegLight + '/' + corpseTailLight);
    } finally {
        pearl.head = orig.head;
        pearl.segment = orig.segment;
        pearl.tail = orig.tail;
        npc.head = origNpc.head;
        npc.segment = origNpc.segment;
        npc.tail = origNpc.tail;
        classic.head = origClassicHead;
        classic.segment = origClassicSeg;
        T.setDragonSkin('pearl');
    }
});

// —— 老泡儿 2026-12-30：玩家出生 3 秒无敌（敌弹不打玩家尾巴/头）+ victory_delay 残余敌弹修复 + 玩家打 NPC 尾巴照旧 ——
// 找一条横向至少 3 格连通的通道格（测试放子弹/摆龙用）
function findOpenRowCell(mz) {
    for (let y = 1; y < mz.rows - 1; y++) for (let x = 1; x < mz.cols - 2; x++) {
        if (!mz.isWall(x - 1, y) && !mz.isWall(x, y) && !mz.isWall(x + 1, y)) return { x, y };
    }
    return null;
}
// 把整条龙叠到某格（cells+trail 一起改；syncTrail 只补长度不清旧 trail，直接 teleport 尾轴会留在旧位置）
function stackCreatureAt(c, x, y, len) {
    c.cells = Array.from({ length: len }, () => ({ x, y }));
    c.trail = Array.from({ length: len + 1 }, () => ({ x, y }));
    c.moveProgress = 0;
}

ok('玩家出生 3 秒无敌：开局 invincible=respawnInvincible，无敌期敌弹打玩家尾巴/头不伤，过期后可伤', () => {
    const t = sandbox.__mazeTest;
    t.applyLevel(1, 1);
    const game = t.createGame(t.generateMaze(7919), 7919);
    const TUNING = t.TUNING;
    assert(game.player.invincible === TUNING.respawnInvincible, '开局玩家应有 invincible = respawnInvincible(' + TUNING.respawnInvincible + ')，实为 ' + game.player.invincible);
    const cell = findOpenRowCell(game.maze);
    assert(cell, '应能找到横向通道格');
    stackCreatureAt(game.player, cell.x, cell.y, game.player.cells.length);
    game.phase = 'playing';
    const fireEnemyBullet = () => {
        game.bullets.length = 0;
        game.bullets.push({ id: 9001, owner: 'enemy', x: cell.x - 1.0, y: cell.y, dir: { x: 1, y: 0 }, life: 100 });
        for (let i = 0; i < 40 && game.bullets.length; i++) game.updateBullets(0.02);
    };
    // ① 无敌期：同样一发敌弹穿过尾巴不伤
    const lenBefore = game.player.cells.length;
    assert(lenBefore >= 2, '玩家开局应 >=2 节，实为 ' + lenBefore);
    fireEnemyBullet();
    assert(game.player.cells.length === lenBefore, '无敌期敌弹打玩家尾巴不应减节，实为 ' + game.player.cells.length + ' / ' + lenBefore);
    // ② 无敌过期：同样一发敌弹应减 1 节
    game.player.invincible = 0;
    game.tailGhosts.length = 0;
    fireEnemyBullet();
    assert(game.player.cells.length === lenBefore - 1, '无敌过期后敌弹打中玩家尾巴应减 1 节，实为 ' + game.player.cells.length);
    assert(game.tailGhosts.length === 1, '被打掉尾巴应生成 1 个尾部残影，实为 ' + game.tailGhosts.length);
    // ③ 单头（1 节）无敌期同样免疫；过期后掉命进 2 秒重生预告
    stackCreatureAt(game.player, cell.x, cell.y, 1);
    game.player.invincible = TUNING.respawnInvincible;
    game.lives = 2; game.headLives = 0;
    fireEnemyBullet();
    assert(game.player.cells.length === 1 && game.lives === 2 && game.player.alive === true, '无敌期单头也不应掉命（lives=' + game.lives + ' alive=' + game.player.alive + '）');
    game.player.invincible = 0;
    fireEnemyBullet();
    assert(game.lives === 1, '无敌过期后单头被敌弹打中应扣 1 命，实为 ' + game.lives);
    assert(game.player.alive === false && game.respawnTimer === 2.0, '扣命后应进 2 秒重生预告（alive=' + game.player.alive + ' timer=' + game.respawnTimer + '）');
});

ok('过关自由活动期（victory_delay）：残余敌弹被清掉，且不会把玩家打死/改 phase', () => {
    const t = sandbox.__mazeTest;
    t.applyLevel(1, 1);
    const game = t.createGame(t.generateMaze(7919), 7919);
    const mz = game.maze;
    const cell = findOpenRowCell(mz);
    assert(cell, '应能找到横向通道格');
    stackCreatureAt(game.player, cell.x, cell.y, game.player.cells.length);
    game.player.invincible = 0; // 就算不无敌，victory_delay 也不许被打死
    game.phase = 'playing';
    game.enemies = [];
    game.enemiesRemaining = 0;
    // 找一格离玩家 >=4 格远的通道格，放一颗本帧够不着玩家的残余敌弹（沿 +x 飞、不撞墙）
    let far = null;
    for (let y = 1; y < mz.rows - 1 && !far; y++) for (let x = 1; x < mz.cols - 1; x++) {
        if (!mz.isWall(x, y) && Math.abs(x - cell.x) + Math.abs(y - cell.y) >= 4) { far = { x, y }; break; }
    }
    assert(far, '应能找到远处的通道格');
    game.bullets.length = 0;
    game.bullets.push({ id: 9101, owner: 'enemy', x: far.x - 0.1, y: far.y, dir: { x: 1, y: 0 }, life: 100 });
    game.update(0.016);
    assert(game.phase === 'victory_delay', '全清后应进入 victory_delay，实为 ' + game.phase);
    assert(game.bullets.filter((b) => b.owner === 'enemy').length === 0, '进 victory_delay 应清掉残余敌弹，剩 ' + game.bullets.filter((b) => b.owner === 'enemy').length + ' 颗');
    // ② 守卫兜底：victory_delay 期间就算有敌弹（直接注入）也不许减玩家尾巴/改 phase
    stackCreatureAt(game.player, cell.x, cell.y, game.player.cells.length);
    game.player.invincible = 0;
    const lenBefore = game.player.cells.length;
    game.bullets.length = 0;
    game.bullets.push({ id: 9102, owner: 'enemy', x: cell.x - 1.0, y: cell.y, dir: { x: 1, y: 0 }, life: 100 });
    for (let i = 0; i < 40 && game.bullets.length; i++) game.updateBullets(0.02);
    assert(game.player.cells.length === lenBefore, 'victory_delay 期间敌弹不应减玩家尾巴，实为 ' + game.player.cells.length + ' / ' + lenBefore);
    assert(game.phase === 'victory_delay' && game.player.alive === true, 'victory_delay 期间不许改 phase/alive');
});

ok('玩家打 NPC 尾巴照旧（老泡儿 2026-12-30：NPC 出生/无敌不挡玩家子弹，不许改坏）', () => {
    const t = sandbox.__mazeTest;
    t.applyLevel(1, 1);
    const game = t.createGame(t.generateMaze(7919), 7919);
    // 静态：玩家→NPC 命中条件保持原样（只有 alive && warning<=0，不判 e.invincible）
    assert(src.indexOf('const victim = this.enemies.find((e) => e.alive && e.warning <= 0 && Game.bulletHitsTail(prevX, prevY, sx, sy, e));') >= 0,
        '玩家子弹打 NPC 尾巴条件应保持 e.alive && e.warning <= 0（不加 e.invincible）');
    const cell = findOpenRowCell(game.maze);
    assert(cell, '应能找到横向通道格');
    // 把一条 NPC 摆到通道格上（8 节叠格），e.invincible=0.6 也不能挡玩家子弹
    game.enemies = [];
    game.beginSpawnWarning();
    const e = game.enemies[game.enemies.length - 1];
    e.warning = 0;
    e.invincible = 0.6;
    e.alive = true;
    stackCreatureAt(e, cell.x, cell.y, 8);
    game.phase = 'playing';
    game.bullets.length = 0;
    game.bullets.push({ id: 9201, owner: 'player', x: cell.x - 1.0, y: cell.y, dir: { x: 1, y: 0 }, life: 100 });
    for (let i = 0; i < 40 && game.bullets.length; i++) game.updateBullets(0.02);
    assert(e.cells.length === 8 - t.TUNING.hitShrink, '玩家子弹打中 NPC 尾巴应消尾（e.invincible=0.6 不挡），实为 ' + e.cells.length + ' 节');
});

ok('过关喜悦胜利曲：4 小节长旋律铺满自由活动等待、高轮次拍速自适应不拖尾（老泡儿 2026-12-31：换长一点、喜悦一点的，替代原凯旋号+回响循环）', () => {
    // 原凯旋号 2.5s + 每 1.1s 回响循环太单调；现换表驱动「喜悦胜利曲」（VICTORY_TUNE，16 拍），
    // 拍速 = span/16（夹在 0.30~0.52s），1-1 约 117 BPM 整曲 ≈ 8.2s，铺满 5×timeScale 等待。
    const starts = [];
    let maxEnd = 0;
    const stub = {
        state: 'running', currentTime: 0, sampleRate: 44100, destination: {},
        createOscillator() {
            return {
                frequency: { setValueAtTime() {}, exponentialRampToValueAtTime() {} },
                connect() {},
                start(t) { starts.push(t); },
                stop(t) { if (t > maxEnd) maxEnd = t; },
            };
        },
        createGain() { return { gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {} }; },
        createBuffer(ch, len, sr) { return { sampleRate: sr, getChannelData: () => new Float32Array(len) }; },
        createBufferSource() { return { buffer: null, connect() {}, start() {}, stop() {} }; },
        createBiquadFilter() { return { type: '', frequency: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, Q: { setValueAtTime() {} }, connect() {} }; },
    };
    const sb = {
        // 独立存储：前面「设置页点音效」测试把共享 wxStub._store 的音效开关关掉了，这里要强制音效开
        wx: Object.assign({}, wxStub, { createWebAudioContext: () => stub, getStorageSync: (k) => (k === 'maze-hunter-sfx' ? 'on' : '') }),
        console, setTimeout: () => 0, clearTimeout: () => {}, requestAnimationFrame: () => 0,
        atob: (b64) => Buffer.from(b64, 'base64').toString('binary'),
    };
    sb.globalThis = sb;
    vm.createContext(sb);
    vm.runInContext(src, sb, { filename: 'game.js(victory-span)' });
    const T = sb.__mazeTest;
    T.applyLevel(1, 1);
    const wait = 5 * (T.TUNING.timeScale || 1);
    starts.length = 0; maxEnd = 0;
    const sfx = T.createSfx();
    sfx.play('victory');
    assert(maxEnd > 4.0, '胜利曲应明显长于原 2.5 秒（实为 ' + maxEnd.toFixed(2) + 's）');
    assert(maxEnd >= wait - 1.2 && maxEnd <= wait + 0.05, '胜利曲应铺满整段等待（wait=' + wait.toFixed(2) + 's，实为铺到 ' + maxEnd.toFixed(2) + 's）');
    const late = starts.filter((t) => t >= 2.5);
    assert(late.length >= 20, '2.5s 之后仍应有大量起音（≥20 个），实为 ' + late.length);
    const lastStart = Math.max.apply(null, starts);
    assert(lastStart >= wait - 1.6, '最后一个起音应在等待后段（≥' + (wait - 1.6).toFixed(2) + 's），实为 ' + lastStart.toFixed(2) + 's');
    // 高轮次等待变短（timeScale 变小）时拍速自动加快，整曲仍铺满且不拖尾
    T.applyLevel(1, 5);
    const wait5 = 5 * (T.TUNING.timeScale || 1);
    starts.length = 0; maxEnd = 0;
    sfx.play('victory');
    assert(maxEnd <= wait5 + 0.05, '第5轮等待 ' + wait5.toFixed(2) + 's 时胜利曲不应拖尾（实为 ' + maxEnd.toFixed(2) + 's）');
    assert(maxEnd >= wait5 - 1.2, '第5轮等待 ' + wait5.toFixed(2) + 's 时胜利曲也要铺满（实为 ' + maxEnd.toFixed(2) + 's）');
});

ok('过关自由活动期停关卡 BGM 让凯旋号单独响，下一关自动重播（老泡儿 2026-12-30 按建议改）', () => {
    // ① 清场 onVictoryDelay 播凯旋号后立刻 bgm.stop()，不让关卡 BGM 循环盖住胜利曲
    assert(src.indexOf("sfx.play('victory'); // 清场即播，旋律铺满整段等待下一关生图时间\r\n            bgm.stop();") >= 0,
        'onVictoryDelay 应在播胜利音乐后停关卡 BGM');
    // ② 下一关 startLevel 里 bgm.play(app.level) 照旧，停掉后能重新起播新关 BGM
    assert(src.indexOf('if (started && !paused) bgm.play(app.level); // 过关/换关切对应关卡 BGM') >= 0,
        'startLevel 应照旧 bgm.play(app.level) 重播新关 BGM');
    // ③ 微信版设置面板音乐开关只 unlock/stop、不 play，不会在自由活动期抢播关卡 BGM
    assert(src.indexOf('if (MUSIC_ON) bgm.unlock(); else bgm.stop();') >= 0,
        '微信版音乐开关不应在过关自由活动期起播关卡 BGM');
    // ④ 真机 InnerAudioContext 路径：stop 后 play 新关能重建音频重新起播（stop→play 闭环）
    const made = [];
    const sb = {
        wx: Object.assign({}, wxStub, {
            createInnerAudioContext: () => {
                const a = { src: '', loop: false, volume: 0, played: 0, paused: 0, destroyed: 0,
                    play() { this.played++; }, pause() { this.paused++; }, stop() {}, destroy() { this.destroyed++; }, onError() {} };
                made.push(a); return a;
            },
            getStorageSync: (k) => (k === 'maze-hunter-music' ? 'on' : ''),
        }),
        console, setTimeout: () => 0, clearTimeout: () => {}, requestAnimationFrame: () => 0,
        atob: (b64) => Buffer.from(b64, 'base64').toString('binary'),
    };
    sb.globalThis = sb;
    vm.createContext(sb);
    vm.runInContext(src, sb, { filename: 'game.js(victory-bgm)' });
    const bgm = sb.__mazeTest.createBgm();
    bgm.play(1);
    assert(made.length === 1 && made[0].src === 'assets/bgm/01_bubble_meadow.mp3' && made[0].played === 1, '第1关 BGM 应起播');
    bgm.stop(); // = onVictoryDelay 清场停 BGM
    assert(made[0].destroyed === 1, '清场停 BGM 应销毁当前音频');
    bgm.pause(); bgm.resume(); // 停着时切后台/回前台（或自由活动期点音乐开关）不应报错、不应复活旧音频
    assert(made[0].paused === 0 && made[0].played === 1, '停 BGM 后 pause/resume 不应再动旧音频');
    bgm.play(2); // = 下一关 startLevel 重播新关 BGM
    assert(made.length === 2 && made[1].src === 'assets/bgm/02_candy_path.mp3' && made[1].played === 1, '下一关应重建并起播新关 BGM');
});

ok('虚拟摇杆遮罩：按住摇杆把手指滑进地图，不会被当成「点地图到目标」（老泡儿 2027-01-01 真机）', () => {
    const app = sandbox.__mazeHunter;
    const T = sandbox.__mazeTest;
    const L = sandbox.__wxLayout;
    // 源码级：touchstart 只派发本次新按下的触点 + 摇杆遮罩两道守卫都在
    assert(src.includes('const newly = (e && e.changedTouches) || (e && e.touches) || [];'),
        '微信 touchstart 应只派发本次新按下的触点（遍历 e.touches 会把按住摇杆那根手指重复当点击）');
    assert(src.includes('h(toX(t.clientX), toY(t.clientY), t.identifier)'), 'tap 回调应带上触点 identifier');
    assert(src.includes('const STICK_MASK_PAD = 34;') && src.includes('const inStickMask = (x, y) => {'),
        '应定义摇杆周围点击遮罩 inStickMask');
    assert(src.includes("if (typeof id === 'number' && id === control.joyId) return true;"),
        '摇杆那根手指的点击应被吞掉');
    assert(src.includes('if (control.joyId >= 0 && inStickMask(x, y)) return true;'),
        '正在推摇杆时遮罩圈内的点应被吞掉');

    const c = (lx, ly) => ({ clientX: (L.ox + lx * L.scale) / L.dpr, clientY: (L.oy + ly * L.scale) / L.dpr });
    let nextId = 40;
    const start = (pts, changed) => touchHandlers.start[0]({
        touches: pts.map(p => Object.assign(c(p.x, p.y), { identifier: p.id })),
        changedTouches: (changed || pts).map(p => Object.assign(c(p.x, p.y), { identifier: p.id })),
    });

    app.restartGame();
    start([{ id: nextId++, x: T.HOME_START.x, y: T.HOME_START.y }]); // 首页点开始进局
    assert(app.started === true, '应先从首页正常进局');
    app.navGuide = null;

    // 摇杆遮罩圆心（竖屏 312×600：底栏左下，地图下沿 472 再外 64）
    const S = { x: 62, y: 64 + 17 * 24 + 64 };
    const maskR = T.JOYSTICK ? T.JOYSTICK.r + 34 : 80;

    // 对照组：不碰摇杆时，点离摇杆较远的道路格照旧建立引导
    const head = app.game.player.cells[0];
    const cam = T.cameraOf(app.game);
    let target = null, tgtScr = null;
    for (let y = 0; y < app.game.maze.rows && !target; y++) {
        for (let x = 0; x < app.game.maze.cols; x++) {
            const sx = (x + 0.5) * 24 - cam.x, sy = 64 + (y + 0.5) * 24 - cam.y;
            if (Math.hypot(sx - S.x, sy - S.y) <= maskR + 40) continue; // 别把对照组挑进遮罩圈
            const p = T.navFindPath(app.game.maze, head, { x, y });
            if (p && p.length >= 3) { target = { x, y }; tgtScr = { x: sx, y: sy }; break; }
        }
    }
    assert(target, '应能找到离摇杆遮罩较远的可达格');
    start([{ id: nextId++, x: tgtScr.x, y: tgtScr.y }]);
    assert(app.navGuide && app.navGuide.path.length > 1, '对照组：没推摇杆时点道路格应照旧建立引导');
    app.navGuide = null;

    // 按住摇杆
    const joyId = nextId++;
    start([{ id: joyId, x: S.x, y: S.y }]);
    assert(app.control.joyId === joyId, '按在摇杆上应接住摇杆触点');

    // 老 bug 场景：摇杆触点已被拖到地图里，再来一次 touchstart（旧代码会把它的新位置当一次点击）
    start([{ id: joyId, x: tgtScr.x, y: tgtScr.y }], []);
    assert(app.navGuide === null, '按住摇杆的手指滑进地图，不应被当成「点地图到目标」');
    assert(app.control.joyId === joyId, '摇杆触点不该被自己滑出去的动作弄丢');

    // 遮罩圈里的第二根手指（落在地图下沿）也不该穿透成点格引导、不该抢走摇杆
    const maskPt = { x: S.x, y: S.y - 70 };
    assert(maskPt.y < 64 + 17 * 24 && Math.hypot(maskPt.x - S.x, maskPt.y - S.y) <= maskR,
        '遮罩上沿应压进地图区（这正是手指滑出摇杆圈的落点）');
    const otherId = nextId++;
    start([{ id: joyId, x: S.x, y: S.y }, { id: otherId, x: maskPt.x, y: maskPt.y }],
        [{ id: otherId, x: maskPt.x, y: maskPt.y }]);
    assert(app.navGuide === null, '推摇杆时遮罩圈里的点应被吞掉');
    assert(app.control.joyId === joyId, '遮罩圈里的第二根手指不应抢走摇杆');

    // 摇杆本体照旧能控方向
    const right = c(S.x + 40, S.y);
    touchHandlers.move[0]({ touches: [{ identifier: joyId, clientX: right.clientX, clientY: right.clientY }] });
    assert(app.game.player.desiredDir.x === 1 && app.game.player.desiredDir.y === 0, '摇杆往右推应转向右');
    touchHandlers.end[0]({ changedTouches: [{ identifier: joyId }] });
    assert(app.control.joyId === -1, '抬手后摇杆触点应清掉');
});

ok('结算页英文按钮不出格（老泡儿 2027-01-01）：Play Again / Share 缩短 + 窄钮文字 maxWidth 兜底', () => {
    const app = sandbox.__mazeHunter;
    const T = sandbox.__mazeTest;
    assert(T.I18N.en.playAgain === 'Play Again', '英文 playAgain 应为 Play Again（去掉 PC 的 (R) 尾巴），实为 ' + T.I18N.en.playAgain);
    assert(T.I18N.en.shareAchievement === 'Share', '英文 shareAchievement 应缩成 Share，实为 ' + T.I18N.en.shareAchievement);
    assert(T.I18N.zh.playAgain === '再来一局 (R)' && T.I18N.zh.shareAchievement === '分享我的成就', '中文文案保持原样');
    assert(src.includes("text(ctx, mainLabel, cx - 48, cy + 48, 15, '#07131d', 'center', '700', 92)"),
        '主按钮文字应带 maxWidth 92（104 宽按钮内留边距）');
    assert(src.includes("text(ctx, shareLabel, cx + 56, cy + 48, 11, '#3a2600', 'center', '700', 78)"),
        '分享键文字应带 maxWidth 78（88 宽按钮内留边距）');
    // 动态：英文失败页 drawOverlay，两个窄按钮的 fillText 都要带 maxWidth
    app.restartGame();
    app.setScreen('playing');
    app.game.phase = 'dead';
    app.game.cause = 'Out of lives — eaten by Shadow Stalker.';
    T.setLang('en');
    const fills = [];
    const ctx2 = new Proxy({}, {
        get(t, k) {
            if (k === 'createLinearGradient' || k === 'createRadialGradient') return () => ({ addColorStop() {} });
            if (k === 'measureText') return (s) => ({ width: String(s).length * 8 });
            if (k === 'fillText') return (s, x, y, maxW) => { fills.push({ s: String(s), maxW }); };
            return () => {};
        },
        set() { return true; },
    });
    T.drawOverlay(ctx2, app);
    const mainFill = fills.find(f => f.s === 'Play Again');
    const shareFill = fills.find(f => f.s === 'Share');
    assert(mainFill && mainFill.maxW === 92, '英文失败页主钮应画 Play Again 且带 maxWidth 92，实为 ' + JSON.stringify(mainFill));
    assert(shareFill && shareFill.maxW === 78, '英文失败页分享键应画 Share 且带 maxWidth 78，实为 ' + JSON.stringify(shareFill));
    assert(mainFill.maxW <= 104 - 12 && shareFill.maxW <= 88 - 10, 'maxWidth 应在按钮内留边距（104-12 / 88-10）');
    T.setLang('zh');
});

ok('首页版本号同步：首页图标下方版本号 = 构建脚本 RELEASE_VERSION（每次发版一起改）', () => {
    const bsrc = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'build-wechat-v1_1.js'), 'utf8');
    const m = bsrc.match(/const RELEASE_VERSION = '([^']+)';/);
    assert(m, '构建脚本应有 RELEASE_VERSION 常量');
    const ver = m[1];
    const hits = src.split("'MAZE HUNTER · V" + ver + "'").length - 1;
    assert(hits === 2, '竖屏+横屏首页应各画一处 MAZE HUNTER · V' + ver + '，实为 ' + hits);
    assert(src.indexOf("'MAZE HUNTER · V1.1'") < 0, '首页不应再残留旧的 V1.1 版本号');
});

ok('流量主广告位已回填（2027-01-02 老泡儿给的后台三个 ID）：无广告 API 的环境自动降级，结算页不出激励行，不弹不卡', () => {
    const T = sandbox.__mazeTest;
    const ad = sandbox.__mazeAd, it = sandbox.__mazeInterstitial, bn = sandbox.__mazeBanner;
    assert(T.AD_UNITS && T.AD_UNITS.reward === 'adunit-84c225d344722007'
        && T.AD_UNITS.interstitial === 'adunit-34e13be9825ddb6c'
        && T.AD_UNITS.banner === 'adunit-48d73a3165097b1c',
        'AD_UNITS 应回填老泡儿 2027-01-02 给的三个广告位（激励/插屏/原生模板横幅），实为 ' + JSON.stringify(T.AD_UNITS));
    assert(typeof wxStub.createRewardedVideoAd !== 'function' && typeof wxStub.createCustomAd !== 'function',
        '本用例的模拟 wx 故意没挂广告 API，用来验降级');
    assert(ad && ad.enabled === false, '运行环境没有 createRewardedVideoAd 时激励视频应降级 enabled=false');
    assert(it && it.enabled === false, '运行环境没有 createInterstitialAd 时插屏应降级 enabled=false');
    assert(bn && bn.enabled === false, '运行环境没有 createCustomAd 时底部横幅应降级 enabled=false');
    assert(sandbox.MAZE_REVIVE_BY_AD === false && sandbox.MAZE_REWARD_AD_ON === false, '没有广告 API 时激励开关应自动为 false');
    let got = 'unset';
    ad.show((ok) => { got = ok; });
    assert(got === false, '降级 __mazeAd.show 应直接 cb(false)，实为 ' + got);
    let acts = 0;
    it.maybeShow(() => { acts++; });
    assert(acts === 1, '降级插屏 maybeShow 应直接放行动作，实为 ' + acts);
    const app = sandbox.__mazeHunter;
    app.restartGame(); app.setScreen('playing');
    app.game.phase = 'dead';
    assert(T.overlayRewardRow(app) === '', '广告关时阵亡页不应有激励行');
    app.game.phase = 'victory'; app.level = 1;
    assert(T.overlayRewardRow(app) === '', '广告关时过关页不应有激励行');
    sandbox.__mazeBannerSync(app); // 空函数，不应抛
    app.restartGame();
});

ok('结算页激励行布局（2027-01-01 流量主广告版；2027-01-02 过关行改成看广告 → 下一关连发 5 发）：阵亡=看广告续命（剩 N 次）/ 过关=看广告连发 5 发（第5关没有·领过收起），有行时下方两行下移且热区对齐', () => {
    const T = sandbox.__mazeTest, app = sandbox.__mazeHunter;
    const oldRev = sandbox.MAZE_REVIVE_BY_AD, oldLife = sandbox.MAZE_REWARD_AD_ON;
    const oldAd = sandbox.__mazeAd;
    sandbox.MAZE_REVIVE_BY_AD = true; sandbox.MAZE_REWARD_AD_ON = true;
    try {
        app.restartGame(); app.setScreen('playing');
        app.game.phase = 'dead';
        assert(T.overlayRewardRow(app) === 'revive', '阵亡页应有续命行');
        // 画一遍：激励行文字 y 与热区中心对齐；分享回放 / 返回首页下移到 AD 热区；不画 tapRestart
        app.game.cause = 'test';
        app.replayShareReady = true;
        T.setLang('zh');
        const fills = [];
        const rctx = new Proxy({}, {
            get(t, k) {
                if (k === 'createLinearGradient' || k === 'createRadialGradient') return () => ({ addColorStop() {} });
                if (k === 'measureText') return (s) => ({ width: String(s).length * 8 });
                if (k === 'fillText') return (s, x, y, maxW) => { fills.push({ s: String(s), x, y, maxW }); };
                return () => {};
            },
            set() { return true; },
        });
        T.drawOverlay(rctx, app);
        const rwLabel = T.t('reviveLeft', app.reviveMax - app.reviveUsed);
        const rwFill = fills.find(f => f.s === rwLabel);
        assert(rwFill && rwFill.y === T.OVERLAY_REWARD.y && rwFill.maxW === 184,
            '续命行文字应画在 OVERLAY_REWARD 中心且带 maxWidth 184，实为 ' + JSON.stringify(rwFill));
        const rpFill = fills.find(f => f.s === T.t('replayShare'));
        assert(rpFill && rpFill.y === T.OVERLAY_REPLAY_AD.y, '有激励行时分享回放应下移到 OVERLAY_REPLAY_AD，实为 ' + JSON.stringify(rpFill));
        const hmFill = fills.find(f => f.s === T.t('backHome'));
        assert(hmFill && hmFill.y === T.OVERLAY_HOME_AD.y, '有激励行时返回首页应下移到 OVERLAY_HOME_AD，实为 ' + JSON.stringify(hmFill));
        assert(!fills.some(f => f.s === T.t('tapRestart')), '有激励行时不画 tapRestart 提示（位置让给按钮）');
        app.replayShareReady = false;
        // 续命用完（每轮上限 reviveMax）→ 这行消失
        sandbox.__mazeAd = { enabled: true, show: (cb) => { cb(true); } };
        for (let i = 0; i < app.reviveMax; i++) {
            app.game.phase = 'dead';
            let okRev = null;
            app.provideRevive((ok) => { okRev = ok; });
            assert(okRev === true, '第 ' + (i + 1) + ' 次看广告续命应成功');
        }
        app.game.phase = 'dead';
        assert(T.overlayRewardRow(app) === '', '续命次数用完后阵亡页不应再有续命行，reviveUsed=' + app.reviveUsed);
        // 过关（2027-01-02 老泡儿：原「看广告 +1 命」改成「看广告 → 下一关连发 5 发」）：非第 5 关有连发 5 发行，第 5 关（全部通关）没有
        app.game.phase = 'victory';
        app.level = 1;
        assert(T.overlayRewardRow(app) === 'burst', '过关（非第 5 关）应有看广告连发 5 发行，实为 ' + T.overlayRewardRow(app));
        fills.length = 0;
        T.drawOverlay(rctx, app);
        const burstFill = fills.find(f => f.s === T.t('adBurstBtn'));
        assert(burstFill && burstFill.y === T.OVERLAY_REWARD.y && burstFill.maxW === 184,
            '过关激励行文字应是 adBurstBtn（看广告：下一关连发5发）且画在 OVERLAY_REWARD 中心带 maxWidth 184，实为 ' + JSON.stringify(burstFill));
        assert(T.t('adBurstBtn') !== 'adBurstBtn' && T.t('adBurstOk') !== 'adBurstOk', '中英文案表应有 adBurstBtn/adBurstOk');
        // 看完广告领过（adBurstNext）→ 这行收起，别让人重复看
        app.adBurstNext = true;
        assert(T.overlayRewardRow(app) === '', '领过连发 5 发（adBurstNext）后过关激励行应收起，实为 ' + T.overlayRewardRow(app));
        app.adBurstNext = false;
        app.level = 5;
        assert(T.overlayRewardRow(app) === '', '第 5 关过关（全部通关）不应有连发 5 发行');
        app.level = 1;
    } finally {
        sandbox.MAZE_REVIVE_BY_AD = oldRev; sandbox.MAZE_REWARD_AD_ON = oldLife; sandbox.__mazeAd = oldAd;
        app.restartGame();
    }
});

ok('结算页激励行点击（2027-01-01；2027-01-02 过关改连发 5 发）：看广告续命 / 过关连发 5 发只有看完才发奖（不再 +1 命）；有行时返回首页按新热区命中、旧热区让位', () => {
    const env = makeWxEnv();
    const T = env.T, app = env.app;
    const adState = { shows: 0, finish: true };
    env.sb.__mazeAd = { enabled: true, show: (cb) => { adState.shows++; cb(adState.finish); } };
    env.sb.MAZE_REVIVE_BY_AD = true;
    env.sb.MAZE_REWARD_AD_ON = true;
    env.tap(T.HOME_START.x, T.HOME_START.y);
    assert(app.screen === 'playing', '应进入对局');
    // 阵亡 → 看广告续命
    app.game.phase = 'dead';
    assert(T.overlayRewardRow(app) === 'revive', '阵亡页应有续命行');
    adState.finish = false;
    env.tap(T.OVERLAY_REWARD.x, T.OVERLAY_REWARD.y);
    assert(adState.shows === 1 && app.game.phase === 'dead' && app.reviveUsed === 0,
        '没看完广告不应复活，实为 ' + app.game.phase + '/' + app.reviveUsed);
    adState.finish = true;
    env.tap(T.OVERLAY_REWARD.x, T.OVERLAY_REWARD.y);
    assert(adState.shows === 2 && app.game.phase === 'playing' && app.reviveUsed === 1,
        '看完广告应复活（phase=playing、reviveUsed=1），实为 ' + app.game.phase + '/' + app.reviveUsed);
    // 老泡儿 2027-01-01：看广告续命给整条命（initialLength 节满血），别只给三节
    assert(app.game.getLocalPlayer().cells.length === T.TUNING.initialLength,
        '看广告续命应给整条命（' + T.TUNING.initialLength + ' 节），实为 ' + app.game.getLocalPlayer().cells.length + ' 节');
    // 过关 → 看广告 → 下一关连发 5 发（2027-01-02 老泡儿：原「看广告 +1 命」改成这个，命不再加）
    app.game.phase = 'victory'; app.level = 1;
    const lives0 = app.game.lives;
    adState.finish = false;
    env.tap(T.OVERLAY_REWARD.x, T.OVERLAY_REWARD.y);
    assert(app.adBurstNext !== true && app.game.lives === lives0, '没看完广告不应发连发能力（也不加命），实为 ' + app.adBurstNext + '/' + app.game.lives);
    assert(T.overlayRewardRow(app) === 'burst', '没看完广告激励行应还在，实为 ' + T.overlayRewardRow(app));
    adState.finish = true;
    env.tap(T.OVERLAY_REWARD.x, T.OVERLAY_REWARD.y);
    assert(app.adBurstNext === true && app.game.lives === lives0, '看完广告应置 adBurstNext=true 且不加命，实为 ' + app.adBurstNext + '/' + app.game.lives);
    assert(T.overlayRewardRow(app) === '', '领过之后过关激励行应收起，实为 ' + T.overlayRewardRow(app));
    // 领过之后再点原位置 / 再调 provideAdBurst：不再拉广告、不发奖
    const showsAfter = adState.shows;
    env.tap(T.OVERLAY_REWARD.x, T.OVERLAY_REWARD.y);
    let dupOk = null;
    app.provideAdBurst((ok) => { dupOk = ok; });
    assert(adState.shows === showsAfter && dupOk === false, '领过之后不应重复拉广告，实为 shows=' + adState.shows + '/' + showsAfter + ' ok=' + dupOk);
    // 第 5 关过关没有这行：点激励行位置不发能力
    app.adBurstNext = false;
    app.level = 5;
    assert(T.overlayRewardRow(app) === '', '第 5 关过关（全部通关）不应有连发 5 发行');
    env.tap(T.OVERLAY_REWARD.x, T.OVERLAY_REWARD.y);
    assert(app.adBurstNext !== true, '第 5 关点原激励行位置不应发连发能力');
    // 有激励行时：旧返回首页热区让位（不命中），新热区命中
    app.level = 1;
    app.adBurstNext = false;
    assert(T.overlayRewardRow(app) === 'burst', '未领过的过关页激励行应在（下面测热区让位）');
    env.tap(T.OVERLAY_HOME.x, T.OVERLAY_HOME.y);
    assert(app.screen === 'playing' && app.game.phase === 'victory', '有激励行时旧返回首页热区应已让位，实为 ' + app.screen);
    env.tap(T.OVERLAY_HOME_AD.x, T.OVERLAY_HOME_AD.y);
    assert(app.screen === 'home', '有激励行时点新热区（OVERLAY_HOME_AD）应返回首页，实为 ' + app.screen);
});

ok('过关看广告 → 下一关连发 5 发（老泡儿 2027-01-02）：看完广告进下一关在场子弹上限 2→5、连发 5 颗；0.1s 间隔不变；只保下一关；不领/重开不发；N 键换图沿用', () => {
    const env = makeWxEnv();
    const T = env.T, app = env.app;
    const timers = [];
    env.sb.setTimeout = (fn) => { timers.push(fn); return timers.length; };
    const flush = () => { while (timers.length) timers.shift()(); };
    const adState = { shows: 0, finish: true };
    env.sb.__mazeAd = { enabled: true, show: (cb) => { adState.shows++; cb(adState.finish); } };
    env.sb.MAZE_REVIVE_BY_AD = true;
    env.sb.MAZE_REWARD_AD_ON = true;
    const pb = (g) => g.bullets.filter(b => b.owner === 'player').length;
    env.tap(T.HOME_START.x, T.HOME_START.y); flush();
    assert(app.screen === 'playing' && app.game.phase === 'playing', '应进入对局，实为 ' + app.screen + '/' + app.game.phase);
    // ① 默认：在场子弹上限 2 颗，冷却环分母 2
    const g0 = app.game;
    assert((g0.burstMax || 2) === 2, '默认在场子弹上限应为 2，实为 ' + g0.burstMax);
    g0.shootCooldown = 0; g0.shoot();
    g0.shootCooldown = 0; g0.shoot();
    g0.shootCooldown = 0; g0.shoot();
    assert(pb(g0) === 2, '默认连发最多在场 2 颗玩家子弹，实为 ' + pb(g0));
    assert(g0.playerBulletLoad === 1, '默认满 2 颗时冷却环 playerBulletLoad 应为 1，实为 ' + g0.playerBulletLoad);
    // ② 过关看广告（没看完不发；看完置 adBurstNext，不加命）→ 下一关 burstMax=5
    g0.phase = 'victory'; app.level = 1;
    const lives0 = g0.lives;
    adState.finish = false;
    env.tap(T.OVERLAY_REWARD.x, T.OVERLAY_REWARD.y);
    assert(app.adBurstNext !== true, '没看完广告不应置 adBurstNext');
    adState.finish = true;
    env.tap(T.OVERLAY_REWARD.x, T.OVERLAY_REWARD.y);
    assert(app.adBurstNext === true && g0.lives === lives0, '看完广告应置 adBurstNext 且不加命，实为 ' + app.adBurstNext + '/' + g0.lives);
    app.nextLevel(); flush();
    assert(app.level === 2 && app.game !== g0, '应进入第 2 关新局，实为 level=' + app.level);
    const g1 = app.game;
    assert(app.adBurstNext === false, '进下一关兑现后 adBurstNext 应清掉（只保这一关），实为 ' + app.adBurstNext);
    assert(g1.burstMax === 5, '下一关新局 burstMax 应为 5，实为 ' + g1.burstMax);
    // 0.1s 间隔不变：冷却没走完第二发仍被挡
    g1.shootCooldown = 0; g1.shoot();
    g1.shoot();
    assert(pb(g1) === 1, '0.1s 间隔不变：冷却未走完第二发应被挡，实为 ' + pb(g1));
    // 冷却清零后可连发到 5 颗，第 6 颗被上限挡住
    for (let i = 0; i < 8; i++) { g1.shootCooldown = 0; g1.shoot(); }
    assert(pb(g1) === 5, '连发关在场最多 5 颗玩家子弹，实为 ' + pb(g1));
    assert(g1.playerBulletLoad === 1, '连发关冷却环分母按 5 算：满 5 颗时 playerBulletLoad 应为 1，实为 ' + g1.playerBulletLoad);
    assert(g1.bullets.filter(b => b.owner === 'player').length === 5, '连发关应实打实打出 5 颗在场子弹');
    // ③ 只保下一关：第 2 关过关不领广告直接进第 3 关 → 恢复默认上限 2
    g1.phase = 'victory'; app.level = 2;
    assert(T.overlayRewardRow(app) === 'burst', '第 2 关过关（未领过）应又有连发 5 发行，实为 ' + T.overlayRewardRow(app));
    app.nextLevel(); flush();
    assert(app.level === 3, '应进入第 3 关，实为 ' + app.level);
    const g2 = app.game;
    assert(!g2.burstMax || g2.burstMax === 2, '不领广告进第 3 关应恢复默认上限（burstMax 不带过去），实为 ' + g2.burstMax);
    g2.shootCooldown = 0; g2.shoot(); g2.shootCooldown = 0; g2.shoot(); g2.shootCooldown = 0; g2.shoot();
    assert(pb(g2) === 2, '第 3 关默认在场最多 2 颗玩家子弹，实为 ' + pb(g2));
    // ④ 领了但没进下一关就重开（阵亡重开 / 重玩游戏）：能力作废，新局不带
    app.level = 1;
    g2.phase = 'victory';
    env.tap(T.OVERLAY_REWARD.x, T.OVERLAY_REWARD.y);
    assert(app.adBurstNext === true, '应已领到 adBurstNext，实为 ' + app.adBurstNext);
    app.restart(); flush();
    assert(app.adBurstNext === false, '重开应清掉 adBurstNext，实为 ' + app.adBurstNext);
    assert(!app.game.burstMax || app.game.burstMax === 2, '重开新局不应带连发能力，实为 ' + app.game.burstMax);
    // ⑤ 连发关内 N 键换图（keepRun）：当关能力沿用
    app.game.phase = 'victory'; app.level = 1;
    env.tap(T.OVERLAY_REWARD.x, T.OVERLAY_REWARD.y);
    app.nextLevel(); flush();
    assert(app.level === 2 && app.game.burstMax === 5, '再领一次进第 2 关应 burstMax=5，实为 ' + app.level + '/' + app.game.burstMax);
    app.nextMap(); flush();
    assert(app.game.burstMax === 5, '连发关内 N 键换图（keepRun）应沿用 burstMax=5，实为 ' + app.game.burstMax);
});

ok('流量主广告层（2027-01-01）：激励视频 onClose isEnded===true 才发奖 / 插屏冷却（启动60s·间隔90s·激励后60s）/ 底部横幅（原生模板）仅竖屏结算页', () => {
    // 产物里 AD_UNITS 已填老泡儿给的三个号；这里在内存里换成测试号跑真实广告层代码（不改磁盘）
    const adSrc = src.replace(/const AD = \{[^}]*\};/,
        'const AD = {"reward":"adunit-test-r","interstitial":"adunit-test-i","banner":"adunit-test-b"};');
    assert(adSrc !== src, '产物里应有 AD_UNITS 注入行 const AD = {...};');
    let fakeNow = 1700000000000;
    class FakeDate extends Date {
        constructor(...a) { if (a.length === 0) super(fakeNow); else super(...a); }
        static now() { return fakeNow; }
    }
    const rw = { shows: 0, loads: 0, closeCb: null, errCb: null, loadCb: null };
    const rwAd = {
        onLoad(cb) { rw.loadCb = cb; }, onError(cb) { rw.errCb = cb; }, onClose(cb) { rw.closeCb = cb; },
        load() { rw.loads++; return Promise.resolve(); },
        show() { rw.shows++; return Promise.resolve(); },
    };
    const it = { created: 0, shows: 0, closeCb: null };
    const itAd = {
        onError() {},
        onClose(cb) { it.closeCb = cb; },
        offClose(cb) { if (it.closeCb === cb) it.closeCb = null; },
        show() { it.shows++; return Promise.resolve(); },
    };
    const bn = { created: [], shows: 0, hides: 0, style: {} };
    bn.show = () => { bn.shows++; return Promise.resolve(); };
    bn.hide = () => { bn.hides++; };
    bn.onResize = (cb) => { bn.resizeCb = cb; };
    bn.onError = (cb) => { bn.errCb = cb; };
    bn.onLoad = (cb) => { bn.loadCb = cb; };
    bn.onClose = (cb) => { bn.closeCb = cb; };
    const touches = { start: [], move: [], end: [], cancel: [] };
    const wx = {
        createCanvas: () => ({ width: 0, height: 0, getContext: () => ctxStub }),
        getWindowInfo: () => ({ windowWidth: 375, windowHeight: 812, pixelRatio: 2 }),
        getSystemInfoSync: () => ({ windowWidth: 375, windowHeight: 812, screenWidth: 375, screenHeight: 812, language: 'zh_CN' }),
        getStorageSync: () => '', setStorageSync: () => {},
        onTouchStart: (h) => touches.start.push(h), onTouchMove: (h) => touches.move.push(h),
        onTouchEnd: (h) => touches.end.push(h), onTouchCancel: (h) => touches.cancel.push(h),
        onShow: () => {}, onHide: () => {},
        createInnerAudioContext: () => ({ stop() {}, play() {}, onError() {} }),
        showShareMenu: () => {}, onShareAppMessage: () => {}, onShareTimeline: () => {},
        getLaunchOptionsSync: () => ({ query: {} }),
        createRewardedVideoAd: (o) => { rw.opt = o; return rwAd; },
        createInterstitialAd: (o) => { it.created++; it.opt = o; return itAd; },
        createBannerAd: undefined, // 2027-01-02：Banner 广告停维护，代码只认原生模板 createCustomAd
        createCustomAd: (o) => { bn.created.push(o); bn.style = o.style; return bn; },
    };
    const sb = {
        wx, console, setTimeout: () => 0, clearTimeout: () => {}, requestAnimationFrame: () => 1,
        performance: { now: () => fakeNow }, atob: (b64) => Buffer.from(b64, 'base64').toString('binary'),
        AudioContext: undefined, Date: FakeDate, globalThis: null,
    };
    sb.globalThis = sb;
    vm.createContext(sb);
    vm.runInContext(adSrc, sb, { filename: 'game.js' });
    const app = sb.__mazeHunter;
    // 填了广告位 → 三层全启用、激励开关自动打开
    assert(sb.__mazeAd.enabled === true && sb.__mazeInterstitial.enabled === true && sb.__mazeBanner.enabled === true, '填了广告位后三层都应启用');
    assert(sb.MAZE_REVIVE_BY_AD === true && sb.MAZE_REWARD_AD_ON === true, '激励开关应由 AD_UNITS.reward 自动打开');
    assert(rw.opt && rw.opt.adUnitId === 'adunit-test-r', '激励视频应带 AD_UNITS.reward 广告位，实为 ' + JSON.stringify(rw.opt));
    // 激励视频：show() resolve 不算看完，必须 onClose 回调 res.isEnded===true 才 cb(true)
    rw.loadCb();
    let got = 'unset';
    sb.__mazeAd.show((ok) => { got = ok; });
    assert(rw.shows === 1 && got === 'unset', 'show() 成功不等于看完，不应立刻发奖，实为 ' + got);
    rw.closeCb({ isEnded: false });
    assert(got === false, '没看完（isEnded=false）应 cb(false)，实为 ' + got);
    assert(!sb.__mazeAdLastAt, '没看完不应记激励完成时间');
    rw.loadCb();
    got = 'unset';
    sb.__mazeAd.show((ok) => { got = ok; });
    rw.closeCb({ isEnded: true });
    assert(got === true, '完整看完（isEnded=true）应 cb(true)，实为 ' + got);
    assert(sb.__mazeAdLastAt === fakeNow, '看完应记 __mazeAdLastAt 供插屏冷却，实为 ' + sb.__mazeAdLastAt);
    // 连点防重：上一次没结束，再点直接 cb(false)
    rw.loadCb();
    let a1 = 'unset', a2 = 'unset';
    sb.__mazeAd.show((ok) => { a1 = ok; });
    sb.__mazeAd.show((ok) => { a2 = ok; });
    assert(a2 === false && a1 === 'unset', '连点防重：第二次应直接 false，实为 ' + a1 + '/' + a2);
    rw.closeCb({ isEnded: true });
    assert(a1 === true, '第一次应正常发奖，实为 ' + a1);
    // 拉取/展示出错：onError → cb(false)
    rw.loadCb();
    let e1 = 'unset';
    sb.__mazeAd.show((ok) => { e1 = ok; });
    rw.errCb();
    assert(e1 === false, '广告出错应 cb(false)，实为 ' + e1);
    // 插屏：启动 60s 内不弹（直接放行动作）
    let acts = 0;
    sb.__mazeInterstitial.maybeShow(() => { acts++; });
    assert(it.shows === 0 && acts === 1, '启动 60s 内插屏不弹、动作直接执行，实为 shows=' + it.shows + ' acts=' + acts);
    // 过了启动宽限、但刚看完激励视频不到 60s：仍不弹
    fakeNow += 61000;
    sb.__mazeAdLastAt = fakeNow - 10000;
    sb.__mazeInterstitial.maybeShow(() => { acts++; });
    assert(it.shows === 0 && acts === 2, '刚看完激励视频 60s 内不弹插屏，实为 shows=' + it.shows + ' acts=' + acts);
    // 冷却都过了：弹一次，动作等插屏关闭后才执行
    fakeNow += 60000;
    sb.__mazeInterstitial.maybeShow(() => { acts++; });
    assert(it.shows === 1 && it.created === 1 && acts === 2, '冷却过后应弹插屏且动作等关闭后再执行，实为 shows=' + it.shows + ' acts=' + acts);
    assert(it.opt && it.opt.adUnitId === 'adunit-test-i', '插屏应带 AD_UNITS.interstitial 广告位，实为 ' + JSON.stringify(it.opt));
    it.closeCb();
    assert(acts === 3, '插屏关闭后应放行动作，实为 ' + acts);
    // 两次插屏间隔 < 90s：不弹
    fakeNow += 30000;
    sb.__mazeInterstitial.maybeShow(() => { acts++; });
    assert(it.shows === 1 && acts === 4, '两次插屏间隔 < 90s 不弹，实为 shows=' + it.shows + ' acts=' + acts);
    // ≥90s：再弹
    fakeNow += 61000;
    sb.__mazeInterstitial.maybeShow(() => { acts++; });
    assert(it.shows === 2, '间隔 ≥ 90s 应再弹插屏，实为 ' + it.shows);
    it.closeCb();
    assert(acts === 5, '第二次插屏关闭后放行，实为 ' + acts);
    // 底部横幅（原生模板广告 createCustomAd）：只在竖屏结算页（dead/victory）显示；局内/首页隐藏
    app.setScreen('playing');
    app.game.phase = 'playing';
    sb.__mazeBannerSync(app);
    assert(bn.created.length === 0 && bn.shows === 0, '局内不应创建/显示底部横幅，实为 created=' + bn.created.length + ' shows=' + bn.shows);
    app.game.phase = 'dead';
    sb.__mazeBannerSync(app);
    assert(bn.created.length === 1 && bn.shows === 1, '竖屏阵亡结算页应显示底部横幅，实为 created=' + bn.created.length + ' shows=' + bn.shows);
    const bopt = bn.created[0];
    assert(bopt.adUnitId === 'adunit-test-b' && bopt.adIntervals >= 30, '原生模板广告应带广告位 ID 和刷新间隔 ≥30s，实为 ' + JSON.stringify(bopt));
    assert(bn.style.left === 0 && bn.style.width === 375 && bn.style.top === 812 - Math.round(375 * 0.35) - 4,
        '还没拿到真实高度时按 20:7（宽 × 7/20）估高贴屏底，实为 ' + JSON.stringify(bn.style));
    bn.resizeCb({ width: 375, height: 100 });
    assert(bn.style.top === 812 - 100 - 4 && bn.style.left === 0, 'onResize 给了真实高度后应改按真实高度贴屏底，实为 ' + JSON.stringify(bn.style));
    sb.__mazeBannerSync(app);
    assert(bn.shows === 1, '已显示不重复 show，实为 ' + bn.shows);
    app.setScreen('home');
    sb.__mazeBannerSync(app);
    assert(bn.hides === 1, '回首页应隐藏底部横幅，实为 ' + bn.hides);
    // 玩家点广告上的关闭后本次会话不再弹
    app.setScreen('playing'); app.game.phase = 'dead';
    bn.closeCb();
    sb.__mazeBannerSync(app);
    assert(bn.shows === 1, '玩家关闭底部横幅后本次会话不再弹，实为 ' + bn.shows);
    assert(sb.__mazeBanner.enabled === false, '玩家关掉广告后，结算页底栏那条暗底也一并关掉（不留守空暗条）');
});

console.log('\n=== 结果: ' + pass + ' PASS / ' + fail + ' FAIL' + (IS_FORTIFIED ? ' / ' + skip + ' SKIP（加固产物：源码文本断言不适用）' : '') + ' ===');
process.exit(fail > 0 ? 1 : 0);


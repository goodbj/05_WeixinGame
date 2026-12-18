/*
 * 兰顿蚂蚁 M0 — 微信小游戏构建产物（由 m0/scripts/build-wechat.js 生成，勿手改）
 * 演化规则一字未改：白右黑左、翻色、前进一格；纯白起步。
 */
(function () {
'use strict';

/* ===== engine.js ===== */
/*
 * 兰顿蚂蚁 M0 — 核心模拟引擎（多蚂蚁版）
 * 纯 JS ES 模块，浏览器 / Node 自测双端通用，无第三方依赖。
 *
 * 本质红线（玩法创新绝不碰演化规则）：
 *  - 每只蚂蚁都严格按经典规则：白格右转、黑格左转、翻色、前进一格；
 *  - 初始盘纯白；多蚂蚁只是「几只独立个体共用一张网格」，规则一字未改；
 *  - 多色规则就是 L/R 字符串，不掺私货。
 * 玩法层（不改本质）：多蚂蚁、预测幽灵线、点格干预、倒带、糖粒加分、加速。
 */

const DIRS = [
  { x: 1, y: 0 },   // 0 东
  { x: 0, y: 1 },   // 1 南
  { x: -1, y: 0 },  // 2 西
  { x: 0, y: -1 },  // 3 北
];

/** 蚂蚁显示色（不参与规则，纯区分用） */
const ANT_COLORS = ['#ffd166', '#4de0c0', '#ff6ba9', '#8ab4ff', '#c792ea'];

const keyOf = (x, y) => `${x},${y}`;

/** 千位分隔，给 HUD 用 */
function fmt(n) {
  return Math.floor(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** 无状态哈希 → [0,1)：糖粒补撒用，克隆跑再多步也不影响真实局（确定性命门）。 */
function hash01(a, b, c) {
  let h = (Math.imul(a, 374761393) + Math.imul(b, 668265263) + Math.imul(c, 2246822519)) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** 把糖粒补到目标数量；位置由 (step, collected, 序号) 哈希决定，无状态。返回本次新撒的糖。 */
function respawnCandies(g) {
  const target = g.level.candyCount;
  const spawned = [];
  let guard = 0;
  while (g.candies.length < target && guard++ < 300) {
    const s = g.step * 7919 + g.collected * 104729 + (g.candies.length + spawned.length) * 1543;
    const ang = hash01(s, 1, 7) * Math.PI * 2;
    const rad = 7 + hash01(s, 2, 11) * 24;
    const x = Math.round(Math.cos(ang) * rad);
    const y = Math.round(Math.sin(ang) * rad);
    if (g.candies.some((c) => c.x === x && c.y === y)) continue;
    if (spawned.some((c) => c.x === x && c.y === y)) continue;
    const candy = { x, y };
    g.candies.push(candy);
    spawned.push(candy);
  }
  return spawned;
}

/** 确定性伪随机（xorshift32），每日种子 / 固定糖粒布局用 */
function makeRng(seed) {
  let s = seed >>> 0 || 0x9e3779b9;
  return () => {
    s ^= s << 13; s ^= s >>> 17; s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
}

const LEVELS = [
  {
    name: '初遇混沌',
    rule: 'RL', antCount: 1,
    goal: '一只蚂蚁，看它走到 1,000 步',
    targetSteps: 1000, candyCount: 3, maxInterventions: 3, seed: 20261217,
    win: 'steps',
  },
  {
    name: '秩序涌现',
    rule: 'RL', antCount: 1,
    goal: '触发 104 步高速公路才算赢',
    targetSteps: 200, candyCount: 4, maxInterventions: 4, seed: 20261218,
    win: 'highway',
  },
  {
    name: '双蚁共舞',
    rule: 'RL', antCount: 2,
    goal: '两只蚂蚁共用一张网，看它们撞出什么',
    targetSteps: 3000, candyCount: 4, maxInterventions: 3, seed: 20261219,
    win: 'steps',
  },
  {
    name: '对称花园',
    rule: 'RLLR', antCount: 1,
    goal: '多色规则串，看对称花形长成（6,000 步）',
    targetSteps: 6000, candyCount: 4, maxInterventions: 3, seed: 20261220,
    win: 'steps',
  },
  {
    name: '三蚁乱舞',
    rule: 'RL', antCount: 3,
    goal: '三只蚂蚁各走各的，图案谁也料不到',
    targetSteps: 4000, candyCount: 5, maxInterventions: 4, seed: 20261221,
    win: 'steps',
  },
];

/**
 * 按 antCount 生成初始蚂蚁，位置/朝向错开，破掉多蚂蚁的对称死循环。
 * 单蚂蚁保留经典起点 (0,0) 朝北；多蚂蚁按螺旋错开摆位，朝向也打散。
 * 演化规则完全不变：每只都严格按白右黑左、翻色、前进一格。
 */
const ANT_STARTS = {
  1: [{ x: 0, y: 0, dir: 3 }],                                     // 1 蚁：经典起点
  2: [{ x: -4, y: 0, dir: 0 }, { x: 4, y: 0, dir: 2 }],            // 2 蚁：东西对置，朝向相反
  3: [{ x: -4, y: -3, dir: 0 }, { x: 5, y: -2, dir: 3 }, { x: 0, y: 4, dir: 1 }], // 3 蚁
  5: [{ x: -5, y: -4, dir: 0 }, { x: 5, y: -3, dir: 2 },
      { x: -3, y: 5, dir: 3 }, { x: 4, y: 4, dir: 1 },
      { x: 0, y: -1, dir: 2 }],                                    // 5 蚁：不对称摆位
};
function makeAnts(count) {
  const layout = ANT_STARTS[count] || ANT_STARTS[1];
  // interval：每 N 个全局拍子动一步（1=每拍都动，同步；>1=异步调度，规则本身不变）
  return layout.map((a, i) => ({ ...a, interval: 1, color: i }));
}

/**
 * 建局。
 * @param {number} levelIndex 关卡序号
 * @param {number} seed 覆盖默认种子（每日挑战用）
 * @param {number} antCount 覆盖蚂蚁数量（运行时切换用）
 */
function createGame(levelIndex = 0, seed, antCount, candyMode = true) {
  const level = LEVELS[levelIndex] || LEVELS[0];
  const rng = makeRng(typeof seed === 'number' ? seed : level.seed);
  const count = Math.max(1, Math.min(5, typeof antCount === 'number' ? antCount : (level.antCount || 1)));

  const game = {
    levelIndex, level,
    rule: [...level.rule],
    antCount: count,
    candyMode,                         // 糖粒收集玩法开关
    colors: new Map(),                 // 稀疏网格：key "x,y" -> 颜色索引(0=白)
    ants: makeAnts(count),             // 多蚂蚁：每只独立演化，共享网格
    step: 0, score: 0,
    candies: [], collected: 0, interventions: 0,
    history: [],                       // 倒带：每 tick 的完整逆操作
    paths: makeAnts(count).map((a) => [{ x: a.x, y: a.y }]), // 每只蚂蚁的轨迹
    phase: 'playing', lastEvent: '',
  };

  // 初始盘：纯白。经典兰顿蚂蚁从空盘起步，绝不偷改。
  const used = new Set();
  if (candyMode) {
    while (game.candies.length < level.candyCount) {
      const a = rng() * Math.PI * 2;
      const r = 7 + rng() * 20;
      const x = Math.round(Math.cos(a) * r);
      const y = Math.round(Math.sin(a) * r);
      const k = keyOf(x, y);
      if (used.has(k)) continue;
      used.add(k);
      game.candies.push({ x, y });
    }
  }
  return game;
}

function cloneGame(g) {
  return {
    levelIndex: g.levelIndex, level: g.level,
    rule: g.rule, antCount: g.antCount, candyMode: g.candyMode,
    colors: new Map(g.colors),
    ants: g.ants.map((a) => ({ ...a })),
    step: g.step, score: g.score,
    candies: g.candies.map((c) => ({ ...c })),
    collected: g.collected, interventions: g.interventions,
    history: [], paths: g.paths.map((p) => p.map((q) => ({ ...q }))),
    phase: g.phase, lastEvent: '',
  };
}

/**
 * 推进一个全局拍子。
 * 调度层：每只蚂蚁按自己的 interval 决定这一拍动不动步（interval=1 则每拍都动，与经典同步行为一致）。
 * 演化层：凡动步的蚂蚁，仍严格按经典规则——白右黑左、翻色、前进一格，一步不差。
 * 倒带记录整个 tick 的全部改动（每只动步蚂蚁的翻格 + 吃到的糖粒）。
 */
function stepGame(g) {
  if (g.phase !== 'playing') return null;
  const changes = [];   // 本 tick 每只动步蚂蚁的翻格记录
  let event = null;
  const scoreBefore = g.score;
  const collectedBefore = g.collected;
  const tick = g.step + 1;   // 本拍编号（从 1 起），用于 interval 调度判断

  for (let ai = 0; ai < g.ants.length; ai++) {
    const ant = g.ants[ai];
    // 调度：这一拍轮不到它，跳过（不翻色、不前进、不判糖）
    const interval = Math.max(1, Math.floor(ant.interval) || 1);
    if (tick % interval !== 0) continue;

    const { x, y, dir } = ant;
    const k = keyOf(x, y);
    const oldColor = g.colors.get(k) || 0;
    const turn = g.rule[oldColor % g.rule.length];
    const newDir = turn === 'L' ? (dir + 3) % 4 : (dir + 1) % 4;

    changes.push({ k, hadCell: g.colors.has(k), oldColor, ai, x, y, dir });

    const newColor = (oldColor + 1) % g.rule.length;
    if (newColor === 0) g.colors.delete(k);
    else g.colors.set(k, newColor);

    const d = DIRS[newDir];
    ant.x = x + d.x; ant.y = y + d.y; ant.dir = newDir;
    g.paths[ai].push({ x: ant.x, y: ant.y });

    // 糖粒判定（吃糖不影响规则）
    const ci = g.candies.findIndex((c) => c.x === ant.x && c.y === ant.y);
    if (ci >= 0 && g.candyMode) {
      changes[changes.length - 1].candyIndex = ci;
      changes[changes.length - 1].candy = { ...g.candies[ci] };
      g.candies.splice(ci, 1);
      g.collected += 1;
      g.score += 100 + g.collected * 25;
      event = 'candy';
      g.lastEvent = `蚂蚁${ai + 1} 吃到星糖 +${100 + g.collected * 25}`;
    }
  }

  g.step += 1;
  // 吃光自动补撒（无状态哈希，克隆不污染真实局）；记进 history 供倒带
  let spawned = [];
  if (g.candyMode && g.candies.length < g.level.candyCount) {
    spawned = respawnCandies(g);
  }
  // 本 tick 的逆操作：整包存，倒带一次全退回
  g.history.push({ changes, scoreBefore, collectedBefore, spawned });

  // 胜利：初稿「无限演化」，不强制停止。高速公路/步数里程碑只做文字提示，不中断。
  if (g.level.win === 'highway' && g.ants.length === 1 && detectHighway(g)) {
    g.lastEvent = '高速公路！秩序从混沌里长出来了';
    event = 'highway';
  } else if (g.level.win === 'steps' && g.step >= g.level.targetSteps) {
    g.lastEvent = '里程碑：' + fmt(g.step) + ' 步';
    event = 'milestone';
  }
  return event;
}

/** 倒带一个 tick：整包还原（颜色、蚂蚁、糖粒、得分全回退）。 */
function undoGame(g) {
  const h = g.history.pop();
  if (!h) return false;
  for (const ch of h.changes) {
    if (ch.hadCell) g.colors.set(ch.k, ch.oldColor);
    else g.colors.delete(ch.k);
    if (ch.candy) g.candies.splice(ch.candyIndex, 0, ch.candy);
    // 直接恢复翻格前的位置与朝向（多蚂蚁共用格也稳）
    const ant = g.ants[ch.ai];
    ant.x = ch.x; ant.y = ch.y; ant.dir = ch.dir;
    const path = g.paths[ch.ai];
    if (path.length > 1) path.pop();
  }
  // 撤回本 tick 补撒的糖（从其原位置删除）
  if (h.spawned && h.spawned.length) {
    for (const c of h.spawned) {
      const idx = g.candies.findIndex((x) => x.x === c.x && x.y === c.y);
      if (idx >= 0) g.candies.splice(idx, 1);
    }
  }
  g.score = h.scoreBefore;
  g.collected = h.collectedBefore;
  g.step -= 1;
  if (g.phase === 'won') g.phase = 'playing';
  g.lastEvent = '倒带一步';
  return true;
}

/** 玩家干预：点击世界坐标 (wx, wy)，翻转该格颜色。 */
function intervene(g, wx, wy) {
  if (g.phase !== 'playing') return false;
  if (g.interventions >= g.level.maxInterventions) {
    g.lastEvent = '干预次数用尽';
    return false;
  }
  const k = keyOf(wx, wy);
  const old = g.colors.get(k) || 0;
  const next = old + 1;
  if (next >= g.rule.length) g.colors.delete(k);
  else g.colors.set(k, next);
  g.interventions += 1;
  g.lastEvent = `干预 #${g.interventions}：混沌已改写`;
  return true;
}

/**
 * 设置某只蚂蚁的节奏（调度层）：interval=每 N 个全局拍子动一步（1/2/3/4）。
 * 只改调度，不改演化规则；动步时仍严格走经典白右黑左。
 * 返回实际生效的 interval（1~4，非法值回落到 1）。
 */
function setAntInterval(g, ai, interval) {
  const ant = g.ants[ai];
  if (!ant) return null;
  const n = Math.max(1, Math.min(4, Math.floor(interval) || 1));
  ant.interval = n;
  g.lastEvent = `蚂蚁${ai + 1} 节奏 ${n}×（每 ${n} 拍动一步）`;
  return n;
}

/** 预测未来 N 步的所有蚂蚁轨迹（克隆上跑，不动真实状态）。 */
function predictPaths(g, n = 160) {
  const ghost = cloneGame(g);
  const paths = ghost.ants.map((a) => [{ x: a.x, y: a.y }]);
  for (let i = 0; i < n && ghost.phase === 'playing'; i++) {
    stepGame(ghost);
    for (let ai = 0; ai < ghost.ants.length; ai++) {
      paths[ai].push({ x: ghost.ants[ai].x, y: ghost.ants[ai].y });
    }
  }
  return paths;
}

/** 真·高速公路检测：≥5000 步后，连续两个 104 步窗口位移都是纯对角 (±2,±2) 且一致。 */
function detectHighway(g) {
  const p = g.paths[0];
  if (g.step < 5000 || p.length < 210) return false;
  const n = p.length;
  const a = p[n - 209], b = p[n - 105], c = p[n - 1];
  if (!a || !b || !c) return false;
  const dx1 = b.x - a.x, dy1 = b.y - a.y;
  const dx2 = c.x - b.x, dy2 = c.y - b.y;
  const pureDiagonal = (dx, dy) => Math.abs(dx) === 2 && Math.abs(dy) === 2;
  return dx1 === dx2 && dy1 === dy2 && pureDiagonal(dx1, dy1);
}


/* ===== platform.js ===== */
/* 浏览器端 surface 适配器：鼠标（点击/拖拽/滚轮）+ 触摸 + 双指捏合
 * 关键：touch 与 mouse 的回调分开存，签名互不污染。
 *   - 鼠标回调：(x, y)
 *   - 触摸回调：(id, x, y)
 * 两套事件各走各的数组，绝不串味儿。
 */
/** 微信小游戏环境判定：wx.shareAppMessage 由微信运行时注入，浏览器里没有 */
function isWechat() {
  return typeof wx !== 'undefined' && typeof wx.shareAppMessage === 'function';
}

/** 复制文本到剪贴板：微信走 wx.setClipboardData，浏览器走 navigator.clipboard + execCommand 降级。
 *  返回 Promise<boolean>：是否成功。 */
async function copyText(text) {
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
function shareMessage(payload) {
  if (isWechat()) {
    wx.shareAppMessage(payload);
    return true;
  }
  return false;
}

/** 双端持久存储：微信走 wx.getStorageSync/setStorageSync，浏览器走 localStorage；失败一律静默。 */
function loadString(key) {
  try {
    if (typeof wx !== 'undefined' && typeof wx.getStorageSync === 'function') {
      const v = wx.getStorageSync(key);
      return String(v === undefined || v === null ? '' : v);
    }
    const v2 = localStorage.getItem(key);
    return v2 === undefined || v2 === null ? '' : v2;
  } catch (_) { return ''; }
}

function saveString(key, value) {
  try {
    if (typeof wx !== 'undefined' && typeof wx.setStorageSync === 'function') {
      wx.setStorageSync(key, value);
      return;
    }
    localStorage.setItem(key, value);
  } catch (_) { /* 存储失败不影响玩法 */ }
}

function createBrowserSurface() {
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
    }
  }, { passive: false });
  canvas.addEventListener('touchmove', (e) => {
    e.preventDefault();
    for (const t of Array.from(e.changedTouches)) {
      const p = toLocal(t.clientX, t.clientY);
      for (const cb of touchMoveCbs) cb(t.identifier, p.x, p.y);
    }
  }, { passive: false });
  const finishTouch = (e) => {
    e.preventDefault();
    for (const t of Array.from(e.changedTouches)) {
      const p = toLocal(t.clientX, t.clientY);
      for (const cb of touchEndCbs) cb(t.identifier, p.x, p.y);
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
function createWechatSurface() {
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
function createSurface() {
  return isWechatRuntime() ? createWechatSurface() : createBrowserSurface();
}


/* ===== levels.js ===== */
/*
 * 兰顿蚂蚁 — 关卡系统
 * 只做：目标判定 / 星级 / 进度存储。演化规则一律不碰。
 * 关卡模式是「可选模式」，默认自由模式仍无限演化。
 */



const STORE_KEY = 'langton-level-progress-v1';

/** 与 engine.LEVELS 一一对应（levelIndex 相同）。type: steps|highway|candy */
const LEVEL_GOALS = [
  { type: 'steps',   target: 1000, desc: '走到 1,000 步',         hint: '看混沌一点点铺开' },
  { type: 'highway', target: 1,    desc: '触发 104 步高速公路',   hint: '约 7,000 步后秩序自发涌现' },
  { type: 'steps',   target: 3000, desc: '双蚁走到 3,000 步',     hint: '两只蚂蚁共用一张网' },
  { type: 'steps',   target: 6000, desc: '多色规则走到 6,000 步', hint: 'RLLR 会长成对称花形' },
  { type: 'candy',   target: 5,    desc: '收集 5 颗星糖',         hint: '三只蚂蚁帮你找糖' },
];

const levelGoal = (idx) => LEVEL_GOALS[idx] || LEVEL_GOALS[0];

/** 判定当前关卡目标；返回 {done, progress, label, desc, hint} */
function checkGoal(game, idx) {
  const goal = levelGoal(idx);
  let done = false, progress = 0, label = '';
  if (goal.type === 'steps') {
    progress = Math.min(1, game.step / goal.target);
    done = game.step >= goal.target;
    label = `${Math.min(game.step, goal.target).toLocaleString()} / ${goal.target.toLocaleString()}`;
  } else if (goal.type === 'highway') {
    done = detectHighway(game);
    progress = done ? 1 : Math.min(0.95, game.step / 8000);
    label = done ? '已触发 ✓' : '等待涌现…';
  } else if (goal.type === 'candy') {
    progress = Math.min(1, game.collected / goal.target);
    done = game.collected >= goal.target;
    label = `⭐ ${Math.min(game.collected, goal.target)} / ${goal.target}`;
  }
  return { done, progress, label, desc: goal.desc, hint: goal.hint };
}

/** 星级：达成=1；无干预=2；无干预且收够3糖=3 */
function computeStars(game) {
  if (game.interventions === 0 && game.collected >= 3) return 3;
  if (game.interventions === 0) return 2;
  return 1;
}

const blankProgress = () => ({ unlocked: 0, stars: new Array(LEVEL_GOALS.length).fill(0) });

function loadProgress() {
  try {
    const raw = loadString(STORE_KEY);
    if (!raw) return blankProgress();
    const p = JSON.parse(raw);
    const stars = Array.isArray(p.stars) ? p.stars.slice(0, LEVEL_GOALS.length) : [];
    while (stars.length < LEVEL_GOALS.length) stars.push(0);
    return {
      unlocked: Math.max(0, Math.min(LEVEL_GOALS.length - 1, p.unlocked | 0)),
      stars,
    };
  } catch (_) { return blankProgress(); }
}

function saveProgress(p) {
  try { saveString(STORE_KEY, JSON.stringify(p)); } catch (_) {}
}

/** 记录通关：更新星级与解锁进度 */
function recordClear(progress, idx, stars) {
  progress.stars[idx] = Math.max(progress.stars[idx] || 0, stars);
  progress.unlocked = Math.max(progress.unlocked, Math.min(LEVEL_GOALS.length - 1, idx + 1));
  saveProgress(progress);
  return progress;
}


/* ===== challenge.js ===== */
/*
 * 兰顿蚂蚁 — 每日挑战 / 图案图鉴 / 分享卡
 * 全部挂在数据层和呈现层，engine.js 演化规则一字不改。
 * - 每日挑战：按日期生成确定性种子，全网同题，每日限提交一次成绩；
 * - 图案图鉴：按规则串+蚂蚁数收录跑出的图案，可重演；
 * - 分享卡：构造可复制/可保存的成绩卡片，微信打包时接 wx.shareAppMessage 钩子。
 */



const DAILY_KEY = 'langton-daily-v1';
const GALLERY_KEY = 'langton-gallery-v1';

/* 每日挑战模板：type 决定胜负判据，seed/antCount/rule 在 makeDailyChallenge 里确定化 */
const DAILY_TEMPLATES = [
  { type: 'steps',   targetSteps: 1000, antCount: 1, rule: 'RL',  candyCount: 3, maxInterventions: 3, desc: '走到 1,000 步' },
  { type: 'steps',   targetSteps: 3000, antCount: 2, rule: 'RL',  candyCount: 3, maxInterventions: 3, desc: '双蚁共舞，走到 3,000 步' },
  { type: 'candy',   targetCandy: 5,    antCount: 3, rule: 'RL',  candyCount: 5, maxInterventions: 4, desc: '收集 5 颗星糖' },
  { type: 'highway', antCount: 1, rule: 'RL', candyCount: 3, maxInterventions: 3, desc: '触发高速公路' },
  { type: 'steps',   targetSteps: 6000, antCount: 1, rule: 'RLLR',candyCount: 4, maxInterventions: 3, desc: '对称花园，走到 6,000 步' },
];

function getDailyDate() {
  return new Date().toISOString().slice(0, 10); // YYYY-MM-DD
}

/* 把日期字符串映射到 [0,1)，用于确定性抽模板和种子 */
function dateHash(date) {
  const [y, m, d] = date.split('-').map(Number);
  return hash01(y, m, d);
}

function makeDailyChallenge(date = getDailyDate()) {
  const r = dateHash(date);
  const tpl = DAILY_TEMPLATES[Math.floor(r * DAILY_TEMPLATES.length)];
  const seed = Math.floor(dateHash(date + 'seed') * 1e9);
  return {
    date,
    type: tpl.type,
    targetSteps: tpl.targetSteps,
    targetCandy: tpl.targetCandy,
    antCount: tpl.antCount,
    rule: tpl.rule,
    candyCount: tpl.candyCount,
    maxInterventions: tpl.maxInterventions,
    desc: tpl.desc,
    seed,
  };
}

/* 挑战结果星级：3星=无干预达成；2星=干预<=1 达成；1星=达成；0星=未达成 */
function challengeStars(result) {
  if (!result.won) return 0;
  if (result.interventions === 0) return 3;
  if (result.interventions <= 1) return 2;
  return 1;
}

/* ---------- 持久化 ---------- */

function loadDailyState() {
  try {
    const raw = loadString(DAILY_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch (_) { return {}; }
}

function saveDailyState(state) {
  try { saveString(DAILY_KEY, JSON.stringify(state)); } catch (_) {}
}

function isDailySubmitted(state, date) {
  return !!(state[date] && state[date].submitted);
}

function submitDaily(state, date, challenge, result) {
  const stars = challengeStars(result);
  state[date] = {
    ...challenge,
    submitted: true,
    submittedAt: Date.now(),
    steps: result.steps,
    collected: result.collected,
    score: result.score,
    interventions: result.interventions,
    won: result.won,
    star: stars,
  };
  saveDailyState(state);
  return state[date];
}

function loadGallery() {
  try {
    const raw = loadString(GALLERY_KEY);
    return raw ? JSON.parse(raw) : { unlocked: [], thumbnails: {} };
  } catch (_) { return { unlocked: [], thumbnails: {} }; }
}

function saveGallery(gallery) {
  try { saveString(GALLERY_KEY, JSON.stringify(gallery)); } catch (_) {}
}

function galleryKey(rule, antCount) {
  const r = Array.isArray(rule) ? rule.join('') : String(rule);
  return `${r}:${antCount}`;
}

function unlockGallery(gallery, rule, antCount, steps, thumbnail) {
  const k = galleryKey(rule, antCount);
  if (gallery.unlocked.some((e) => e.key === k)) return false;
  gallery.unlocked.push({ key: k, rule: Array.isArray(rule) ? [...rule] : String(rule).split(''), antCount, steps, unlockedAt: Date.now(), thumbnail });
  saveGallery(gallery);
  return true;
}

function isUnlocked(gallery, rule, antCount) {
  return gallery.unlocked.some((e) => e.key === galleryKey(rule, antCount));
}

/* ---------- 分享卡 ---------- */

function buildShareText(challenge, result) {
  const star = '★'.repeat(result.star || 0) + '☆'.repeat(3 - (result.star || 0));
  const won = result.won ? '达成' : '未达成';
  return [
    '【兰顿蚂蚁 每日挑战】' + challenge.date,
    challenge.desc,
    `结果：${won} ${star}`,
    `步数 ${fmt(result.steps)} · 收糖 ${result.collected} · 干预 ${result.interventions}`,
    '#兰顿蚂蚁 #LangtonsAnt',
  ].join('\n');
}


/* ===== main.js ===== */
/*
 * 兰顿蚂蚁 M0+ — 可玩原型（含玩法面板）
 * 演化本质一字不改：白格右转翻黑、黑格左转翻白、前进一格；纯白起步。
 * 玩法层（不改规则）：多蚂蚁 / 预测幽灵线 / 点格干预 / 倒带 / 加速减速 / 自由缩放 / 拖拽平移。
 */





const VIEW_W = 750;
const VIEW_H = 1334;
/** 版本号：更新玩法/布局时改这一处即可，标题旁与分享卡都会带上 */
const APP_VERSION = 'v0.2.0';

const HUD_H = 170;
const BTN_Y = 1210;
const BTN_H = 88;
const CELL_MIN = 2, CELL_MAX = 40;
const SPEEDS = [1, 4, 16, 64, 256, 1024, 4096, 16384];

const COL = {
  bg: '#080c16', hud: '#0d1424', grid: '#141c30',
  black: '#2b3a5e', text: '#e8eefc', dim: '#8ea0c4',
  green: '#4de0c0', pink: '#ff6ba9', purple: '#c792ea',
};

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function boot(surface) {
  const canvas = surface.canvas;
  canvas.width = VIEW_W;
  canvas.height = VIEW_H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D 不可用');

  // ================= 状态（集中定义一次） =================
  const opts = { showGhost: false, tapIntervene: false, candyMode: true };
  let antCount = 1;
  let game = createGame(0, undefined, antCount, opts.candyMode);
  let speedIdx = 0;
  let paused = false;
  let cell = 8;
  let camX = 0, camY = 0;
  let followAnt = true;
  let best = 0;
  try { best = Number(loadString('langton-best') || 0); } catch (_) {}

  let panelOpen = false;
  let ghostPaths = [];
  let ghostTick = 0;
  let flash = '白右黑左 · 纯白起步 · 规则始终不变';
  let flashTimer = 4;

  // 关卡模式状态（自由模式是默认，无限演化）
  let mode = 'free';                       // 'free' | 'level'
  let levelIdx = 0;
  let progress = loadProgress();
  let goalState = null;
  let cleared = false;                      // 本关是否刚达标（弹窗）
  let clearedStars = 0;
  let modePanel = false;                    // 关卡选择面板

  const setFlash = (msg, t = 2) => { flash = msg; flashTimer = t; };

// 蚂蚁追踪：null = 自由视角；非 null = 跟踪指定索引的蚂蚁
let trackAntIndex = null;

/** 跳转观察指定蚂蚁（索引从 0 开始），传 null 回到自由视角。 */
const trackAnt = (idx) => {
  trackAntIndex = idx === undefined ? null : Math.max(0, Math.min(game.ants.length - 1, idx));
  followAnt = false;
  if (trackAntIndex !== null && game.ants.length) {
    const a = game.ants[trackAntIndex];
    camX = a.x;
    camY = a.y;
  }
  setFlash(trackAntIndex === null ? '自由视角' : `锁定第 ${trackAntIndex + 1} 只蚂蚁`, 2);
};

// 每日挑战 / 图案图鉴 / 分享卡 状态（纯数据层，不碰演化规则）
let dailyState = loadDailyState();
let todayChallenge = makeDailyChallenge(getDailyDate());
let dailyMode = false;
let dailyResult = null;
let dailyStars = 0;
let gallery = loadGallery();
let galleryOpen = false;
let shareOpen = false;
let shareText = '';

  // ================= 核心操作 =================
  /** 重建当前模式的局。free：按 antCount；level：按关卡配置（规则/蚂蚁数/糖粒） */
  const rebuildGame = (n) => {
    if (n !== undefined) antCount = [1, 2, 3, 5].includes(n) ? n : 1;
    if (mode === 'level') {
      const lv = LEVELS[levelIdx] || LEVELS[0];
      game = createGame(levelIdx, undefined, lv.antCount, opts.candyMode);
      goalState = checkGoal(game, levelIdx);
      cleared = false; clearedStars = 0;
      setFlash(`第 ${levelIdx + 1} 关 · ${lv.name}`, 2.5);
    } else {
      game = createGame(0, undefined, antCount, opts.candyMode);
      goalState = null;
      setFlash(`${antCount} 只蚂蚁 · 自由模式 · 无限演化`, 2.5);
    }
    paused = false; speedIdx = 0;
    cell = 8; camX = 0; camY = 0; followAnt = true;
    trackAntIndex = null;
    dailyMode = false;
    dailyResult = null;
    dailyStars = 0;
    ghostPaths = [];
  };
  const restart = () => rebuildGame();
  const startLevel = (idx) => {
    if (idx > progress.unlocked) { setFlash('该关卡尚未解锁', 2); return; }
    mode = 'level';
    levelIdx = Math.max(0, Math.min(LEVEL_GOALS.length - 1, idx));
    rebuildGame();
    modePanel = false; panelOpen = false;
  };
  const backToFree = () => {
    mode = 'free';
    rebuildGame();
    modePanel = false; panelOpen = false;
    setFlash('自由模式 · 无限演化', 2.5);
  };
  const nextLevel = () => {
    if (levelIdx + 1 < LEVEL_GOALS.length) startLevel(levelIdx + 1);
    else { setFlash('全部关卡通关！恭喜', 3); backToFree(); }
  };
  const startDaily = () => {
    todayChallenge = makeDailyChallenge(getDailyDate());
    mode = 'daily';
    dailyMode = true;
    dailyResult = null;
    dailyStars = 0;
    galleryOpen = false; panelOpen = false;
    rebuildGame(todayChallenge.antCount);
    game = createGame(0, todayChallenge.seed, todayChallenge.antCount, true);
    game.level = todayChallenge;
    goalState = { desc: todayChallenge.desc, label: '', progress: 0 };
    setFlash('每日挑战 · 全网同题 · 每日限提交一次', 3);
  };
  const toggle = () => { paused = !paused; };
  const faster = () => { speedIdx = Math.min(speedIdx + 1, SPEEDS.length - 1); };
  const slower = () => { speedIdx = Math.max(speedIdx - 1, 0); };
  const doUndo = () => { if (undoGame(game)) { followAnt = false; setFlash('倒带一步 · 完整可逆'); } };

  function zoomAt(factor, sx, sy) {
    const cx = canvas.width / 2, cy = (HUD_H + BTN_Y) / 2;
    const beforeX = camX + (sx - cx) / cell;
    const beforeY = camY + (sy - cy) / cell;
    const next = Math.max(CELL_MIN, Math.min(CELL_MAX, cell * factor));
    if (next === cell) return;
    cell = next;
    camX = beforeX - (sx - cx) / cell;
    camY = beforeY - (sy - cy) / cell;
    followAnt = false;
  }
  const zoomIn = () => zoomAt(1.25, canvas.width / 2, (HUD_H + BTN_Y) / 2);
  const zoomOut = () => zoomAt(0.8, canvas.width / 2, (HUD_H + BTN_Y) / 2);

  const toWorld = (sx, sy) => ({
    x: camX + (sx - canvas.width / 2) / cell,
    y: camY + (sy - (HUD_H + BTN_Y) / 2) / cell,
  });
  const tryIntervene = (sx, sy) => {
    const w = toWorld(sx, sy);
    if (intervene(game, Math.round(w.x), Math.round(w.y))) {
      setFlash(`点格干预 #${game.interventions} · 蝴蝶效应已生效`, 2.5);
    } else {
      setFlash(game.lastEvent || '无法干预', 2);
    }
  };

  // ================= 按钮（均匀间距，互不重叠） =================
  // 6 个按钮横排：边距 24，间距 14，宽 105，总宽 24+6*105+5*14=724，右留 26
  const BTN_W = 105, BTN_GAP = 14, BTN_PAD = 24;
  const btnX = (i) => BTN_PAD + i * (BTN_W + BTN_GAP);
  const buttons = [
    { label: '−', x: btnX(0), y: BTN_Y, w: BTN_W, h: BTN_H, act: 'slower' },
    { label: '⏸', x: btnX(1), y: BTN_Y, w: BTN_W, h: BTN_H, act: 'toggle' },
    { label: '+', x: btnX(2), y: BTN_Y, w: BTN_W, h: BTN_H, act: 'faster' },
    { label: '↶', x: btnX(3), y: BTN_Y, w: BTN_W, h: BTN_H, act: 'undo' },
    { label: '↻', x: btnX(4), y: BTN_Y, w: BTN_W, h: BTN_H, act: 'restart' },
    { label: '⚙', x: btnX(5), y: BTN_Y, w: BTN_W, h: BTN_H, act: 'panel' },
  ];
  const zoomBtns = [
    { label: '−', x: 620, y: 340, w: 52, h: 52, act: 'zoomout' },
    { label: '+', x: 680, y: 340, w: 52, h: 52, act: 'zoomin' },
  ];
  // 关卡/跟随/每日挑战：横排在底部主按钮上方，彻底避开微信胶囊
  const TRI_Y = 1096, TRI_H = 60, TRI_W = 223, TRI_GAP = 20;
  const triX = (i) => 20 + i * (TRI_W + TRI_GAP);
  const levelBtn = { x: triX(0), y: TRI_Y, w: TRI_W, h: TRI_H, act: 'levels' };
  // 蚂蚁追踪按钮：点击循环跳转观察各只蚂蚁，再点回自由视角
  const antBtn = { x: triX(1), y: TRI_Y, w: TRI_W, h: TRI_H, act: 'trackants' };
  // 每日挑战按钮
  const dailyBtn = { x: triX(2), y: TRI_Y, w: TRI_W, h: TRI_H, act: 'daily' };
  // 通关弹窗按钮
  const clearBtns = [
    { label: '下一关', x: 175, y: 760, w: 190, h: 76, act: 'nextlevel' },
    { label: '留这关继续看', x: 385, y: 760, w: 190, h: 76, act: 'stay' },
    { label: '回自由模式', x: 245, y: 850, w: 260, h: 64, act: 'free' },
  ];
  // 关卡选择面板
  const levelPanel = { x: 90, y: 250, w: 570, h: 780 };
  const levelPanelBtns = LEVEL_GOALS.map((g, i) => ({
    label: `${i + 1}`,
    x: 130 + (i % 2) * 275, y: 370 + Math.floor(i / 2) * 120,
    w: 240, h: 96, act: 'lvl' + i,
  })).concat([
    { label: '🏁 自由模式（无限演化）', x: 130, y: 700, w: 490, h: 90, act: 'free' },
    { label: '关闭', x: 130, y: 820, w: 490, h: 80, act: 'closelevels' },
  ]);

  const panel = { x: 110, y: 300, w: 530, h: 560 };
  // 节奏按钮按当前蚂蚁数动态生成、居中排布，每只一个，循环切 1×/2×/3×/4×
  const rhythmBtns = () => {
    const n = game.ants.length, bw = 88, gap = 12;
    const total = n * bw + (n - 1) * gap;
    const start = 110 + (530 - total) / 2;
    return game.ants.map((a, i) => ({
      label: `${i + 1}蚁 ${a.interval}×`,
      x: start + i * (bw + gap), y: 536, w: bw, h: 60, act: 'rhythm' + i,
    }));
  };
  const panelBtns = [
    { label: '1 蚁', x: 155, y: 428, w: 92, h: 60, act: 'ants1' },
    { label: '2 蚁', x: 271, y: 428, w: 92, h: 60, act: 'ants2' },
    { label: '3 蚁', x: 387, y: 428, w: 92, h: 60, act: 'ants3' },
    { label: '5 蚁', x: 503, y: 428, w: 92, h: 60, act: 'ants5' },
    { label: '预测线', x: 145, y: 644, w: 220, h: 60, act: 'ghost' },
    { label: '点格干预', x: 385, y: 644, w: 220, h: 60, act: 'intervene' },
    { label: '糖粒收集', x: 145, y: 716, w: 220, h: 60, act: 'candy' },
    { label: '倒带一步', x: 385, y: 716, w: 220, h: 60, act: 'undo' },
    { label: '关闭面板', x: 265, y: 790, w: 220, h: 60, act: 'panel' },
  ];
  const allPanelBtns = () => panelBtns.concat(rhythmBtns());

  // 分享卡按钮（复制文本 / 关闭），坐标与渲染共用
  const shareBtns = [
    { label: '复制文本', x: 130, y: 660, w: 235, h: 56, act: 'copytext' },
    { label: '发微信好友', x: 385, y: 660, w: 235, h: 56, act: 'wxshare' },
    { label: '关闭', x: 260, y: 730, w: 230, h: 56, act: 'closeshare' },
  ];

  const hit = (x, y, list) => {
    const arr = Array.isArray(list) ? list : [list];
    return arr.find(b => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h);
  };
  const hitAny = (x, y) => {
    if (cleared && hit(x, y, clearBtns)) return hit(x, y, clearBtns);
    if (modePanel && hit(x, y, levelPanelBtns)) return hit(x, y, levelPanelBtns);
    if (shareOpen && hit(x, y, shareBtns)) return hit(x, y, shareBtns);
    if (galleryOpen && hit(x, y, { x: 130, y: 860, w: 490, h: 64, act: 'closegallery' })) return { act: 'closegallery' };
    if (panelOpen && hit(x, y, allPanelBtns())) return hit(x, y, allPanelBtns());
    return hit(x, y, buttons) || hit(x, y, zoomBtns) || hit(x, y, levelBtn) || hit(x, y, antBtn) || hit(x, y, dailyBtn);
  };
  const handleAction = (act) => {
    switch (act) {
      case 'toggle': toggle(); break;
      case 'faster': faster(); break;
      case 'slower': slower(); break;
      case 'restart': restart(); break;
      case 'zoomin': zoomIn(); break;
      case 'zoomout': zoomOut(); break;
      case 'undo': doUndo(); break;
      case 'panel': panelOpen = !panelOpen; break;
      case 'ants1': rebuildGame(1); break;
      case 'ants2': rebuildGame(2); break;
      case 'ants3': rebuildGame(3); break;
      case 'ants5': rebuildGame(5); break;
      case 'ghost': opts.showGhost = !opts.showGhost; ghostPaths = []; setFlash('预测线' + (opts.showGhost ? '开' : '关')); break;
      case 'intervene': opts.tapIntervene = !opts.tapIntervene; setFlash('点格干预' + (opts.tapIntervene ? '开：点棋盘翻色' : '关')); break;
      case 'candy': opts.candyMode = !opts.candyMode; rebuildGame(); setFlash('糖粒收集' + (opts.candyMode ? '开：吃到星糖加分' : '关')); break;
      case 'levels': modePanel = !modePanel; panelOpen = false; break;
      case 'trackants':
        if (trackAntIndex === null) trackAnt(0);
        else if (trackAntIndex + 1 < game.ants.length) trackAnt(trackAntIndex + 1);
        else trackAnt(null);
        break;
      case 'daily':
        if (isDailySubmitted(dailyState, getDailyDate())) {
          setFlash('今日挑战已提交，明天再来', 2);
        } else {
          startDaily();
        }
        break;
      case 'submitdaily':
        if (dailyResult) {
          submitDaily(dailyState, getDailyDate(), todayChallenge, dailyResult);
          setFlash('每日挑战成绩已记录', 3);
        } else {
          setFlash('先达成目标再提交', 2);
        }
        break;
      case 'gallery': galleryOpen = !galleryOpen; panelOpen = false; break;
      case 'share':
        shareText = (dailyResult
          ? buildShareText(todayChallenge, { ...dailyResult, star: dailyStars })
          : buildShareText(todayChallenge, { won: false, star: 0, steps: game.step, collected: game.collected, interventions: game.interventions }))
          + '\n' + APP_VERSION;
        shareOpen = !shareOpen; panelOpen = false;
        break;
      case 'closeshare': shareOpen = false; break;
      case 'closegallery': galleryOpen = false; break;
      case 'copytext':
        copyText(shareText).then((ok) => {
          if (ok) setFlash('已复制成绩文本，粘贴到微信发送', 3);
          else setFlash('复制失败，请手动截图分享', 3);
        });
        break;
      case 'wxshare':
        if (isWechat()) {
          shareMessage({
            title: `兰顿蚂蚁·${todayChallenge.desc}`,
            query: `daily=${todayChallenge.date}&star=${dailyStars}`,
          });
          setFlash('已拉起微信分享', 2);
        } else {
          copyText(shareText).then(() => setFlash('浏览器里请粘贴文本到微信', 3));
        }
        break;
      case 'closelevels': modePanel = false; break;
      case 'free': backToFree(); break;
      case 'nextlevel': nextLevel(); break;
      case 'stay': cleared = false; break;
      default:
        if (act.startsWith('lvl')) startLevel(Number(act.slice(3)));
        else if (act.startsWith('rhythm')) {
          const i = Number(act.slice(6));
          const ant = game.ants[i];
          if (ant) {
            const next = setAntInterval(game, i, ant.interval === 4 ? 1 : ant.interval + 1);
            setFlash(`蚂蚁${i + 1} 节奏 ${next}×（每 ${next} 拍动一步）`, 2.5);
          }
        }
        break;
    }
  };

  // ================= 输入 =================
  let dragging = false, dragged = false;
  let mouseDown = false, touchDown = false;
  let downPoint = null;
  let dragStart = { x: 0, y: 0, camX: 0, camY: 0 };

  surface.onKeyDown((key) => {
    if (key === ' ' || key === 'p') toggle();
    else if (key === 'r') restart();
    else if (key === '+' || key === '=' || key === 'f') faster();
    else if (key === '-') slower();
    else if (key === '[') zoomOut();
    else if (key === ']') zoomIn();
    else if (key === 'c') followAnt = true;
    else if (key === 'u') doUndo();
    else if (key === 'g') handleAction('ghost');
    else if (key === 'i') handleAction('intervene');
    else if (key === 's') handleAction('candy');
    else if (key === 'l') handleAction('levels');
    else if (key === '0') backToFree();
    else if (mode === 'free' && (key === '1' || key === '2' || key === '3' || key === '5')) rebuildGame(Number(key));
  });

  surface.onPointerDown((x, y) => {
    mouseDown = true;
    downPoint = { x, y };
    const b = hitAny(x, y);
    if (b) { handleAction(b.act); downPoint = null; mouseDown = false; return; }
    dragging = true; dragged = false;
    dragStart = { x, y, camX, camY };
  });
  surface.onPointerMove((x, y) => {
    if (!mouseDown || !dragging) return;
    const dx = x - dragStart.x, dy = y - dragStart.y;
    if (Math.abs(dx) + Math.abs(dy) > 4) {
      dragged = true;
      camX = dragStart.camX - dx / cell;
      camY = dragStart.camY - dy / cell;
      followAnt = false;
      trackAntIndex = null;
    }
  });
  surface.onPointerUp((x, y) => {
    if (mouseDown && !dragged && downPoint && opts.tapIntervene && !panelOpen && !modePanel && !cleared) {
      tryIntervene(downPoint.x, downPoint.y);
    }
    mouseDown = false;
    dragging = false;
    downPoint = null;
  });
  surface.onWheel((x, y, dir) => zoomAt(dir > 0 ? 1.12 : 0.89, x, y));

  // 触摸：单指拖拽/点格干预，双指捏合缩放
  const touches = new Map();
  let pinchStart = null;
  surface.onTouchStart((id, x, y) => {
    touches.set(id, { x, y });
    if (touches.size === 1) {
      touchDown = true;
      const b = hitAny(x, y);
      if (b) { handleAction(b.act); touches.delete(id); touchDown = false; return; }
      dragging = true; dragged = false;
      downPoint = { x, y };
      dragStart = { x, y, camX, camY };
    } else if (touches.size === 2) {
      dragging = false;
      const [a, b] = [...touches.values()];
      pinchStart = { dist: Math.hypot(a.x - b.x, a.y - b.y), cell, cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2, camX, camY };
    }
  });
  surface.onTouchMove((id, x, y) => {
    if (!touches.has(id)) return;
    touches.set(id, { x, y });
    if (touches.size === 1 && touchDown && dragging) {
      const dx = x - dragStart.x, dy = y - dragStart.y;
      if (Math.abs(dx) + Math.abs(dy) > 4) {
        dragged = true;
        camX = dragStart.camX - dx / cell;
        camY = dragStart.camY - dy / cell;
        followAnt = false;
        trackAntIndex = null;
      }
    } else if (touches.size === 2 && pinchStart && pinchStart.dist > 0) {
      const [a, b] = [...touches.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      const next = Math.max(CELL_MIN, Math.min(CELL_MAX, pinchStart.cell * (dist / pinchStart.dist)));
      const cx = canvas.width / 2, cy = (HUD_H + BTN_Y) / 2;
      const beforeX = pinchStart.camX + (pinchStart.cx - cx) / pinchStart.cell;
      const beforeY = pinchStart.camY + (pinchStart.cy - cy) / pinchStart.cell;
      cell = next;
      camX = beforeX - (pinchStart.cx - cx) / cell;
      camY = beforeY - (pinchStart.cy - cy) / cell;
      followAnt = false;
    }
  });
  surface.onTouchEnd((id, x, y) => {
    if (touchDown && touches.size === 1 && dragging && !dragged && downPoint && opts.tapIntervene && !panelOpen && !modePanel && !cleared) {
      tryIntervene(downPoint.x, downPoint.y);
    }
    if (touches.size === 1) { dragging = false; touchDown = false; downPoint = null; }
    touches.delete(id);
    if (touches.size < 2) pinchStart = null;
  });

  // 时间戳：浏览器有 performance.now（高精度），微信小游戏只有 Date.now，双端兼容
  const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

  // ================= 主循环 =================
  let last = now(), acc = 0;
  const loop = (now) => {
    const dt = Math.min((now - last) / 1000, 0.1);
    last = now;
    if (!paused && game.phase === 'playing') {
      acc += SPEEDS[speedIdx] * dt;
      const n = Math.floor(acc);
      acc -= n;
      for (let i = 0; i < n && game.phase === 'playing'; i++) stepGame(game);
    }
    if (followAnt && game.ants.length) {
      const a = game.ants[0];
      camX += (a.x - camX) * 0.25;
      camY += (a.y - camY) * 0.25;
    } else if (trackAntIndex !== null && game.ants.length) {
      const a = game.ants[trackAntIndex];
      camX = a.x;
      camY = a.y;
    }
    // 关卡进度 / 达标判定（不中断演化，只弹提示）
    if (mode === 'level' && !cleared) {
      goalState = checkGoal(game, levelIdx);
      if (goalState.done) {
        cleared = true;
        clearedStars = computeStars(game);
        recordClear(progress, levelIdx, clearedStars);
        setFlash(`第 ${levelIdx + 1} 关达成 · ${clearedStars} 星！`, 4);
      }
    }
    // 每日挑战达成判定（不中断演化，只弹提示并标记可提交）
    if (dailyMode && !dailyResult) {
      let done = false;
      const g = game;
      const ch = todayChallenge;
      if (ch.type === 'steps' && g.step >= ch.targetSteps) done = true;
      else if (ch.type === 'candy' && g.collected >= ch.targetCandy) done = true;
      else if (ch.type === 'highway' && g.ants.length === 1 && detectHighway(g)) done = true;
      if (done) {
        dailyResult = {
          won: true,
          steps: g.step,
          collected: g.collected,
          score: g.score,
          interventions: g.interventions,
        };
        dailyStars = challengeStars(dailyResult);
        unlockGallery(gallery, ch.rule, ch.antCount, g.step);
        setFlash(`每日挑战达成 · ${dailyStars} 星！`, 4);
      }
    }
    flashTimer = Math.max(0, flashTimer - dt);
    if (game.step > best) {
      best = game.step;
      try { saveString('langton-best', String(best)); } catch (_) {}
    }
    render(ctx);
    surface.requestFrame(loop);
  };

  function refreshGhost() {
    if (!opts.showGhost) { ghostPaths = []; return; }
    const tickNow = now();
    if (tickNow - ghostTick < 350 && ghostPaths.length) return;
    ghostPaths = predictPaths(game, 150);
    ghostTick = tickNow;
  }

  function render(ctx) {
    refreshGhost();
    const W = canvas.width, H = canvas.height;
    ctx.fillStyle = COL.bg;
    ctx.fillRect(0, 0, W, H);

    const cx = W / 2, cy = (HUD_H + BTN_Y) / 2;
    const toScreen = (wx, wy) => ({ x: cx + (wx - camX) * cell, y: cy + (wy - camY) * cell });

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, HUD_H, W, BTN_Y - HUD_H);
    ctx.clip();

    // 网格
    ctx.strokeStyle = COL.grid; ctx.lineWidth = 1;
    const halfC = Math.ceil(W / 2 / cell) + 1, halfR = Math.ceil((BTN_Y - HUD_H) / 2 / cell) + 1;
    ctx.beginPath();
    for (let gx = Math.floor(camX - halfC); gx <= Math.ceil(camX + halfC); gx++) {
      const sx = toScreen(gx - 0.5, 0).x;
      ctx.moveTo(sx, HUD_H); ctx.lineTo(sx, BTN_Y);
    }
    for (let gy = Math.floor(camY - halfR); gy <= Math.ceil(camY + halfR); gy++) {
      const sy = toScreen(0, gy - 0.5).y;
      ctx.moveTo(0, sy); ctx.lineTo(W, sy);
    }
    ctx.stroke();

    // 黑格
    ctx.fillStyle = COL.black;
    for (const [k, color] of game.colors) {
      if (color === 0) continue;
      const [wx, wy] = k.split(',').map(Number);
      const s = toScreen(wx, wy);
      if (s.x < -cell || s.x > W + cell || s.y < HUD_H - cell || s.y > BTN_Y + cell) continue;
      ctx.fillRect(s.x - cell / 2 + 0.5, s.y - cell / 2 + 0.5, cell - 1, cell - 1);
    }

    // 糖粒：发光金色菱形（旋转小动画靠闪烁透明度）
    if (opts.candyMode) {
      const pulse = 0.75 + 0.25 * Math.sin(now() / 300);
      for (const c of game.candies) {
        const s = toScreen(c.x, c.y);
        if (s.x < -20 || s.x > W + 20 || s.y < HUD_H - 20 || s.y > BTN_Y + 20) continue;
        const r = Math.max(4, cell * 0.42);
        ctx.save();
        ctx.globalAlpha = pulse;
        ctx.shadowColor = '#ffd166'; ctx.shadowBlur = 14;
        ctx.fillStyle = '#ffd166';
        ctx.beginPath();
        ctx.moveTo(s.x, s.y - r);
        ctx.lineTo(s.x + r, s.y);
        ctx.lineTo(s.x, s.y + r);
        ctx.lineTo(s.x - r, s.y);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
    }

    // 预测幽灵线（每只蚂蚁一条，同色虚线）
    if (opts.showGhost) {
      ghostPaths.forEach((path, ai) => {
        if (!path || path.length < 2) return;
        ctx.strokeStyle = ANT_COLORS[ai % ANT_COLORS.length];
        ctx.globalAlpha = 0.5;
        ctx.lineWidth = Math.max(1, cell * 0.15);
        ctx.setLineDash([4, 5]);
        ctx.beginPath();
        for (let i = 0; i < path.length; i++) {
          const s = toScreen(path[i].x, path[i].y);
          if (i === 0) ctx.moveTo(s.x, s.y); else ctx.lineTo(s.x, s.y);
        }
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.globalAlpha = 1;
      });
    }

    // 蚂蚁（每只不同色）
    game.ants.forEach((ant, ai) => {
      const as = toScreen(ant.x, ant.y);
      const color = ANT_COLORS[ai % ANT_COLORS.length];
      ctx.save();
      ctx.shadowColor = color; ctx.shadowBlur = 16;
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(as.x, as.y, Math.max(4, cell * 0.5), 0, Math.PI * 2);
      ctx.fill();
      const d = DIRS[ant.dir];
      ctx.strokeStyle = color; ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(as.x, as.y);
      ctx.lineTo(as.x + d.x * cell, as.y + d.y * cell);
      ctx.stroke();
      ctx.restore();
    });
    ctx.restore();

    // 高速提示（只在单蚂蚁时判据成立）
    if (game.ants.length === 1 && detectHighway(game)) {
      ctx.fillStyle = COL.green;
      ctx.font = 'bold 30px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('高速公路出现！秩序从混沌中长出', W / 2, HUD_H + 44);
      ctx.textAlign = 'left';
    }

    // HUD
    ctx.fillStyle = COL.hud; ctx.fillRect(0, 0, W, HUD_H);
    ctx.fillStyle = COL.text;
    ctx.font = 'bold 36px system-ui, sans-serif';
    const title = mode === 'level' ? `第${levelIdx + 1}关 · ${(LEVELS[levelIdx] && LEVELS[levelIdx].name) || ''}` : '兰顿蚂蚁';
    ctx.fillText(title, 22, 48);
    // 版本号贴在标题右侧，小字灰色；未来更新只改 APP_VERSION 一处
    const titleEnd = 22 + ctx.measureText(title).width;
    ctx.fillStyle = '#5a6b8c';
    ctx.font = '18px system-ui, sans-serif';
    ctx.fillText(APP_VERSION, titleEnd + 10, 48);
    ctx.fillStyle = COL.dim;
    ctx.font = '21px system-ui, sans-serif';
    ctx.fillText(`白右黑左 · 纯白起步 · ${game.ants.length} 蚁 · 规则 ${game.rule.join('')}`, 22, 82);
    ctx.fillStyle = COL.text;
    ctx.font = 'bold 30px system-ui, sans-serif';
    const candyInfo = opts.candyMode ? `  ⭐${game.collected}  分${fmt(game.score)}` : '';
    ctx.fillText(`步数 ${fmt(game.step)}${candyInfo}`, 22, 126);
    ctx.fillStyle = COL.dim;
    ctx.font = '20px system-ui, sans-serif';
    const modes = [mode === 'level' ? '关卡' : '自由', opts.showGhost ? '预测' : '', opts.tapIntervene ? '干预' : '', opts.candyMode ? '收集' : ''].filter(Boolean).join('·');
    ctx.textAlign = 'left';
    ctx.fillText(`${paused ? '暂停' : '运行'} 速度 ${speedIdx + 1}/${SPEEDS.length} 档 · ${SPEEDS[speedIdx]}× · ${modes}`, 22, 150);

    // 顶部「关卡」按钮
    ctx.fillStyle = mode === 'level' ? '#1d3a5c' : '#142038';
    roundRect(ctx, levelBtn.x, levelBtn.y, levelBtn.w, levelBtn.h, 10); ctx.fill();
    ctx.strokeStyle = '#2b3f66'; ctx.lineWidth = 2; ctx.stroke();
    ctx.fillStyle = COL.green;
    ctx.font = 'bold 24px system-ui, sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(mode === 'level' ? `🏁关卡 ${levelIdx + 1}/${LEVEL_GOALS.length}` : '🏁 关卡模式', levelBtn.x + levelBtn.w / 2, levelBtn.y + levelBtn.h / 2);
    ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left';

    // 蚂蚁追踪按钮：循环跳转观察各只蚂蚁
    ctx.fillStyle = trackAntIndex === null ? '#142038' : '#1d3a5c';
    roundRect(ctx, antBtn.x, antBtn.y, antBtn.w, antBtn.h, 10); ctx.fill();
    ctx.strokeStyle = '#2b3f66'; ctx.lineWidth = 2; ctx.stroke();
    const activeAnt = trackAntIndex !== null ? game.ants[trackAntIndex] : null;
    const antLabel = trackAntIndex === null ? '🐜 跟随' : `🐜 跟踪 ${trackAntIndex + 1}/${game.ants.length}`;
    ctx.fillStyle = COL.green;
    ctx.font = 'bold 24px system-ui, sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(antLabel, antBtn.x + antBtn.w / 2, antBtn.y + antBtn.h / 2);
    ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left';

    // 每日挑战按钮：全网同题，每日限提交一次
    const today = getDailyDate();
    const submitted = isDailySubmitted(dailyState, today);
    ctx.fillStyle = submitted ? '#10182a' : (mode === 'daily' ? '#1d3a5c' : '#142038');
    roundRect(ctx, dailyBtn.x, dailyBtn.y, dailyBtn.w, dailyBtn.h, 10); ctx.fill();
    ctx.strokeStyle = '#2b3f66'; ctx.lineWidth = 2; ctx.stroke();
    ctx.fillStyle = COL.green;
    ctx.font = 'bold 24px system-ui, sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(submitted ? '📅 已完成' : '📅 每日挑战', dailyBtn.x + dailyBtn.w / 2, dailyBtn.y + dailyBtn.h / 2);
    ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left';

    // 关卡目标进度条（棋盘顶部，贴近 HUD 下沿）
    if (mode === 'level' && goalState) {
      const gy = HUD_H + 16;
      ctx.fillStyle = 'rgba(13,20,36,0.9)';
      roundRect(ctx, 20, gy, W - 40, 62, 10); ctx.fill();
      ctx.fillStyle = COL.text;
      ctx.font = 'bold 22px system-ui, sans-serif';
      ctx.fillText(`目标：${goalState.desc}   ${goalState.label}`, 36, gy + 26);
      // 进度条
      ctx.fillStyle = '#1b2740';
      roundRect(ctx, 36, gy + 38, W - 72, 12, 6); ctx.fill();
      ctx.fillStyle = COL.green;
      roundRect(ctx, 36, gy + 38, Math.max(4, (W - 72) * goalState.progress), 12, 6); ctx.fill();
    }
    // 每日挑战进度条
    if (dailyMode && todayChallenge && game) {
      const gy = HUD_H + 16;
      const ch = todayChallenge;
      const g = game;
      let progress = 0, label = '';
      if (ch.type === 'steps') {
        progress = Math.min(1, g.step / ch.targetSteps);
        label = `${fmt(g.step)} / ${fmt(ch.targetSteps)} 步`;
      } else if (ch.type === 'candy') {
        progress = Math.min(1, g.collected / ch.targetCandy);
        label = `⭐${Math.min(g.collected, ch.targetCandy)} / ${ch.targetCandy}`;
      } else if (ch.type === 'highway') {
        progress = dailyResult ? 1 : Math.min(0.95, g.step / 8000);
        label = dailyResult ? '已触发高速 ✓' : '等待高速公路…';
      }
      ctx.fillStyle = 'rgba(13,20,36,0.9)';
      roundRect(ctx, 20, gy, W - 40, 62, 10); ctx.fill();
      ctx.fillStyle = COL.text;
      ctx.font = 'bold 22px system-ui, sans-serif';
      ctx.fillText(`每日：${ch.desc}   ${label}`, 36, gy + 26);
      ctx.fillStyle = '#1b2740';
      roundRect(ctx, 36, gy + 38, W - 72, 12, 6); ctx.fill();
      ctx.fillStyle = COL.pink;
      roundRect(ctx, 36, gy + 38, Math.max(4, (W - 72) * progress), 12, 6); ctx.fill();
      if (dailyResult) {
        ctx.fillStyle = COL.green;
        ctx.font = 'bold 20px system-ui, sans-serif';
        ctx.textAlign = 'right';
        ctx.fillText(`★ ${dailyStars} 星 · 可提交`, W - 36, gy + 26);
        ctx.textAlign = 'left';
      }
    }

    // 底部按钮
    for (const b of buttons) {
      const isSpeed = b.act === 'faster' || b.act === 'slower';
      const atLimit = (b.act === 'faster' && speedIdx === SPEEDS.length - 1) || (b.act === 'slower' && speedIdx === 0);
      ctx.fillStyle = atLimit ? '#101a2e' : '#142038';
      roundRect(ctx, b.x, b.y, b.w, b.h, 12); ctx.fill();
      ctx.strokeStyle = atLimit ? '#1f2c48' : '#26375c'; ctx.lineWidth = 2; ctx.stroke();
      ctx.fillStyle = atLimit ? '#5a6b8c' : (isSpeed ? COL.dim : COL.text);
      ctx.font = 'bold 36px system-ui, sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      const label = b.act === 'toggle' ? (paused ? '▶' : '⏸') : b.label;
      const labelY = isSpeed ? b.y + b.h / 2 - 10 : b.y + b.h / 2;
      ctx.fillText(label, b.x + b.w / 2, labelY);
      // 速度按钮底部标目标档位，用户一眼看到点了会跳到哪一档
      if (isSpeed) {
        const targetIdx = b.act === 'faster' ? Math.min(speedIdx + 1, SPEEDS.length - 1) : Math.max(speedIdx - 1, 0);
        ctx.fillStyle = atLimit ? '#3a4a6a' : '#8ea0c4';
        ctx.font = 'bold 16px system-ui, sans-serif';
        ctx.fillText(atLimit ? '到头了' : `${SPEEDS[targetIdx]}×`, b.x + b.w / 2, b.y + b.h - 16);
      }
    }

    // 右上缩放键
    for (const b of zoomBtns) {
      const atLimit = (b.act === 'zoomin' && cell >= CELL_MAX) || (b.act === 'zoomout' && cell <= CELL_MIN);
      ctx.fillStyle = atLimit ? '#101a2e' : 'rgba(20,32,56,0.85)';
      roundRect(ctx, b.x, b.y, b.w, b.h, 10); ctx.fill();
      ctx.strokeStyle = atLimit ? '#1f2c48' : '#2b3f66'; ctx.lineWidth = 2; ctx.stroke();
      ctx.fillStyle = atLimit ? '#5a6b8c' : COL.dim;
      ctx.font = 'bold 34px system-ui, sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(b.label, b.x + b.w / 2, b.y + b.h / 2);
    }
    ctx.fillStyle = COL.dim; ctx.font = '20px system-ui, sans-serif';
    ctx.fillText(`${(cell / 8).toFixed(1)}×`, 652, 412);

    // 玩法面板
    if (panelOpen) {
      ctx.fillStyle = 'rgba(8,12,22,0.94)';
      roundRect(ctx, panel.x, panel.y, panel.w, panel.h, 20); ctx.fill();
      ctx.strokeStyle = '#2b3f66'; ctx.lineWidth = 2; ctx.stroke();
      ctx.fillStyle = COL.text;
      ctx.font = 'bold 32px system-ui, sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
      ctx.fillText('玩法面板（演化规则始终不变）', W / 2, panel.y + 56);
      ctx.fillStyle = COL.dim;
      ctx.font = '22px system-ui, sans-serif';
      ctx.fillText('蚂蚁数量（从纯白盘重开）', W / 2, 412);
      ctx.fillStyle = COL.dim;
      ctx.font = '19px system-ui, sans-serif';
      ctx.fillText('每只节奏：每 N 拍动一步，规则不变', W / 2, 520);
      ctx.fillStyle = COL.dim;
      ctx.font = '22px system-ui, sans-serif';
      ctx.fillText('玩法开关', W / 2, 628);
      for (const b of allPanelBtns()) {
        let active = false;
        if (b.act.startsWith('ants')) active = antCount === Number(b.act.slice(4));
        else if (b.act.startsWith('rhythm')) { const _ant = game.ants[Number(b.act.slice(6))]; active = ((_ant && _ant.interval) || 1) > 1; }
        else if (b.act === 'ghost') active = opts.showGhost;
        else if (b.act === 'intervene') active = opts.tapIntervene;
        else if (b.act === 'candy') active = opts.candyMode;
        ctx.fillStyle = active ? '#1d3a5c' : '#142038';
        roundRect(ctx, b.x, b.y, b.w, b.h, 12); ctx.fill();
        ctx.strokeStyle = active ? COL.green : '#26375c'; ctx.lineWidth = 2; ctx.stroke();
        ctx.fillStyle = active ? COL.green : COL.text;
        ctx.font = 'bold 26px system-ui, sans-serif';
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        let _tmp = null;
        const label = b.act.startsWith('rhythm')
          ? `${Number(b.act.slice(6)) + 1}蚁 ${((_tmp = game.ants[Number(b.act.slice(6))]) && _tmp.interval) || 1}×`
          : b.label;
        ctx.fillText(label, b.x + b.w / 2, b.y + b.h / 2);
      }
    }

    // 关卡选择面板
    if (modePanel) {
      ctx.fillStyle = 'rgba(8,12,22,0.96)';
      roundRect(ctx, levelPanel.x, levelPanel.y, levelPanel.w, levelPanel.h, 20); ctx.fill();
      ctx.strokeStyle = '#2b3f66'; ctx.lineWidth = 2; ctx.stroke();
      ctx.fillStyle = COL.text;
      ctx.font = 'bold 34px system-ui, sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
      ctx.fillText('关卡选择', W / 2, levelPanel.y + 56);
      ctx.fillStyle = COL.dim;
      ctx.font = '20px system-ui, sans-serif';
      ctx.fillText('简单规则 → 复杂图案，逐关解锁', W / 2, levelPanel.y + 88);
      for (const b of levelPanelBtns) {
        if (b.act.startsWith('lvl')) {
          const i = Number(b.act.slice(3));
          const locked = i > progress.unlocked;
          const stars = progress.stars[i] || 0;
          ctx.fillStyle = locked ? '#10182a' : (mode === 'level' && levelIdx === i ? '#1d3a5c' : '#142038');
          roundRect(ctx, b.x, b.y, b.w, b.h, 12); ctx.fill();
          ctx.strokeStyle = locked ? '#1b2740' : (mode === 'level' && levelIdx === i ? COL.green : '#26375c');
          ctx.lineWidth = 2; ctx.stroke();
          ctx.fillStyle = locked ? '#4a5876' : COL.text;
          ctx.font = 'bold 24px system-ui, sans-serif';
          ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
          ctx.fillText(locked ? '🔒' : `${i + 1}`, b.x + 16, b.y + b.h / 2);
          ctx.font = '20px system-ui, sans-serif';
          ctx.fillText(locked ? '未解锁' : (LEVEL_GOALS[i].desc || '').slice(0, 12), b.x + 62, b.y + b.h / 2);
          ctx.textAlign = 'right';
          ctx.fillStyle = locked ? '#3a4763' : COL.accent || '#ffd166';
          ctx.fillText(locked ? '' : '★'.repeat(stars) + '☆'.repeat(3 - stars), b.x + b.w - 14, b.y + b.h / 2);
        } else {
          ctx.fillStyle = b.act === 'free' && mode === 'free' ? '#1d3a5c' : '#142038';
          roundRect(ctx, b.x, b.y, b.w, b.h, 12); ctx.fill();
          ctx.strokeStyle = '#26375c'; ctx.lineWidth = 2; ctx.stroke();
          ctx.fillStyle = COL.text;
          ctx.font = 'bold 24px system-ui, sans-serif';
          ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          ctx.fillText(b.label, b.x + b.w / 2, b.y + b.h / 2);
        }
      }
      ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    }

    // 图案图鉴面板（已解锁图案，点可重演）
    if (galleryOpen) {
      ctx.fillStyle = 'rgba(8,12,22,0.96)';
      roundRect(ctx, 90, 250, 570, 780, 20); ctx.fill();
      ctx.strokeStyle = '#2b3f66'; ctx.lineWidth = 2; ctx.stroke();
      ctx.fillStyle = COL.text;
      ctx.font = 'bold 32px system-ui, sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
      ctx.fillText('图案图鉴', W / 2, 320);
      ctx.fillStyle = COL.dim;
      ctx.font = '20px system-ui, sans-serif';
      ctx.fillText('点开图案可直接重演，规则始终不变', W / 2, 352);
      const rows = gallery.unlocked.slice(0, 6);
      if (rows.length === 0) {
        ctx.fillStyle = COL.dim;
        ctx.font = '22px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('暂无解锁图案，多跑几条规则', W / 2, 460);
      }
      for (let i = 0; i < rows.length; i++) {
        const r = rows[i];
        const y = 400 + i * 88;
        ctx.fillStyle = '#142038';
        roundRect(ctx, 130, y - 32, 490, 72, 10); ctx.fill();
        ctx.strokeStyle = '#26375c'; ctx.lineWidth = 2; ctx.stroke();
        ctx.fillStyle = COL.green;
        ctx.font = 'bold 26px system-ui, sans-serif';
        ctx.textAlign = 'left';
        ctx.fillText(`${r.rule.join('')} × ${r.antCount}蚁`, 150, y);
        ctx.fillStyle = COL.dim;
        ctx.font = '18px system-ui, sans-serif';
        ctx.fillText(`步数 ${fmt(r.steps)}`, 380, y);
        ctx.fillStyle = COL.text;
        ctx.fillText('点击重演', 430, y + 30);
      }
      ctx.fillStyle = '#142038';
      roundRect(ctx, 130, 860, 490, 64, 12); ctx.fill();
      ctx.strokeStyle = '#26375c'; ctx.lineWidth = 2; ctx.stroke();
      ctx.fillStyle = COL.text;
      ctx.font = 'bold 24px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('关闭', W / 2, 892);
      ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    }

    // 分享卡面板（可复制文本，微信打包时接 wx.shareAppMessage）
    if (shareOpen) {
      ctx.fillStyle = 'rgba(8,12,22,0.96)';
      roundRect(ctx, 90, 250, 570, 560, 20); ctx.fill();
      ctx.strokeStyle = COL.green; ctx.lineWidth = 3; ctx.stroke();
      ctx.fillStyle = COL.text;
      ctx.font = 'bold 32px system-ui, sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
      ctx.fillText('分享成绩', W / 2, 320);
      ctx.fillStyle = COL.dim;
      ctx.font = '20px system-ui, sans-serif';
      ctx.fillText('点击卡片复制文本，发朋友圈或好友', W / 2, 352);
      const card = dailyResult || { star: 0, steps: game.step, collected: game.collected, interventions: game.interventions };
      ctx.fillStyle = '#142038';
      roundRect(ctx, 130, 390, 490, 260, 16); ctx.fill();
      ctx.strokeStyle = '#2b3f66'; ctx.lineWidth = 2; ctx.stroke();
      ctx.fillStyle = COL.text;
      ctx.font = 'bold 26px system-ui, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText('【兰顿蚂蚁 每日挑战】' + todayChallenge.date, 160, 430);
      ctx.fillStyle = COL.green;
      ctx.font = 'bold 22px system-ui, sans-serif';
      ctx.fillText(todayChallenge.desc, 160, 462);
      ctx.fillStyle = COL.text;
      ctx.font = '20px system-ui, sans-serif';
      ctx.fillText(`结果：${card.won ? '达成' : '未达成'}  ${'★'.repeat(card.star || 0)}${'☆'.repeat(3 - (card.star || 0))}`, 160, 494);
      ctx.fillText(`步数 ${fmt(card.steps)} · 收糖 ${card.collected} · 干预 ${card.interventions}`, 160, 522);
      for (const b of shareBtns) {
        ctx.fillStyle = '#142038';
        roundRect(ctx, b.x, b.y, b.w, b.h, 12); ctx.fill();
        ctx.strokeStyle = b.act === 'wxshare' ? COL.green : '#26375c'; ctx.lineWidth = b.act === 'wxshare' ? 3 : 2; ctx.stroke();
        ctx.fillStyle = b.act === 'wxshare' ? COL.green : COL.text;
        ctx.font = 'bold 24px system-ui, sans-serif';
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        const label = b.act === 'wxshare' && !isWechat() ? '复制并发微信' : b.label;
        ctx.fillText(label, b.x + b.w / 2, b.y + b.h / 2);
      }
      ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    }

    // 通关弹窗（不中断演化，可选下一关/留这关/回自由）
    if (cleared) {
      ctx.fillStyle = 'rgba(8,12,22,0.9)';
      roundRect(ctx, 120, 600, 510, 360, 20); ctx.fill();
      ctx.strokeStyle = COL.green; ctx.lineWidth = 3; ctx.stroke();
      ctx.fillStyle = COL.green;
      ctx.font = 'bold 44px system-ui, sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
      ctx.fillText('★ '.repeat(clearedStars) + (clearedStars ? '' : '达成'), W / 2, 672);
      ctx.fillStyle = COL.text;
      ctx.font = 'bold 30px system-ui, sans-serif';
      ctx.fillText('关卡达成！', W / 2, 720);
      ctx.fillStyle = COL.dim;
      ctx.font = '22px system-ui, sans-serif';
      ctx.fillText(`步数 ${fmt(game.step)} · 收糖 ${game.collected} · ${clearedStars} 星`, W / 2, 754);
      for (const b of clearBtns) {
        ctx.fillStyle = '#142038';
        roundRect(ctx, b.x, b.y, b.w, b.h, 12); ctx.fill();
        ctx.strokeStyle = '#2b3f66'; ctx.lineWidth = 2; ctx.stroke();
        ctx.fillStyle = b.act === 'nextlevel' ? COL.green : COL.text;
        ctx.font = 'bold 26px system-ui, sans-serif';
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(b.label, b.x + b.w / 2, b.y + b.h / 2);
      }
      ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left';
    }

      // 飘字放棋盘顶部，避开 HUD 状态行和底部按钮区
      if (flashTimer > 0 && flash) {
        ctx.save();
        ctx.globalAlpha = Math.min(1, flashTimer);
        ctx.fillStyle = COL.purple;
        ctx.font = 'bold 27px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.shadowColor = '#000'; ctx.shadowBlur = 8;
        ctx.fillText(flash, W / 2, 260);
        ctx.restore();
      }

    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
  }

  surface.requestFrame(loop);
  const handle = {
    get version() { return APP_VERSION; },
    get game() { return game; },
    get speed() { return SPEEDS[speedIdx]; },
    get paused() { return paused; },
    get cell() { return cell; },
    get camX() { return camX; }, get camY() { return camY; },
    get followAnt() { return followAnt; },
    get opts() { return opts; },
    get antCount() { return antCount; },
    get panelOpen() { return panelOpen; },
    get mode() { return mode; },
    get levelIdx() { return levelIdx; },
    get goalState() { return goalState; },
    get cleared() { return cleared; },
    get clearedStars() { return clearedStars; },
    get progress() { return progress; },
    get trackAntIndex() { return trackAntIndex; },
    get shareText() { return shareText; },
    get isWechat() { return isWechat(); },
    copyText: () => handleAction('copytext'),
    wxShare: () => handleAction('wxshare'),
    toggle, faster, slower, restart, zoomIn, zoomOut,
    setAntCount: (n) => rebuildGame(n),
    undo: doUndo,
    toggleGhost: () => handleAction('ghost'),
    toggleIntervene: () => handleAction('intervene'),
    toggleCandy: () => handleAction('candy'),
    togglePanel: () => { panelOpen = !panelOpen; },
    startLevel, nextLevel, backToFree,
    openLevels: () => handleAction('levels'),
    startDaily: () => handleAction('daily'),
    submitDaily: () => handleAction('submitdaily'),
    openGallery: () => handleAction('gallery'),
    closeGallery: () => { galleryOpen = false; },
    openShare: () => handleAction('share'),
    closeShare: () => { shareOpen = false; },
    trackAnt,
    setRhythm: (i, n) => setAntInterval(game, i, n),
    setFollow: (v) => { followAnt = !!v; },
    pan: (dx, dy) => { camX += dx; camY += dy; followAnt = false; },
  };
  if (typeof window !== 'undefined') window.__langtonDebug = handle;
  return handle;
}

// 双端启动：浏览器走 DOM canvas，微信小游戏走 wx.createCanvas 主屏
if (typeof document !== 'undefined' || typeof wx !== 'undefined') {
  boot(createSurface());
}


})();

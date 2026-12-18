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

export const DIRS = [
  { x: 1, y: 0 },   // 0 东
  { x: 0, y: 1 },   // 1 南
  { x: -1, y: 0 },  // 2 西
  { x: 0, y: -1 },  // 3 北
];

/** 蚂蚁显示色（不参与规则，纯区分用） */
export const ANT_COLORS = ['#ffd166', '#4de0c0', '#ff6ba9', '#8ab4ff', '#c792ea'];

export const keyOf = (x, y) => `${x},${y}`;

/** 千位分隔，给 HUD 用 */
export function fmt(n) {
  return Math.floor(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** 无状态哈希 → [0,1)：糖粒补撒用，克隆跑再多步也不影响真实局（确定性命门）。 */
export function hash01(a, b, c) {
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
export function makeRng(seed) {
  let s = seed >>> 0 || 0x9e3779b9;
  return () => {
    s ^= s << 13; s ^= s >>> 17; s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
}

export const LEVELS = [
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
export function createGame(levelIndex = 0, seed, antCount, candyMode = true) {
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

export function cloneGame(g) {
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
export function stepGame(g) {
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
export function undoGame(g) {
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
export function intervene(g, wx, wy) {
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
export function setAntInterval(g, ai, interval) {
  const ant = g.ants[ai];
  if (!ant) return null;
  const n = Math.max(1, Math.min(4, Math.floor(interval) || 1));
  ant.interval = n;
  g.lastEvent = `蚂蚁${ai + 1} 节奏 ${n}×（每 ${n} 拍动一步）`;
  return n;
}

/** 预测未来 N 步的所有蚂蚁轨迹（克隆上跑，不动真实状态）。 */
export function predictPaths(g, n = 160) {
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
export function detectHighway(g) {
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

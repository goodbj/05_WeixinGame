/*
 * 兰顿蚂蚁 — 关卡系统
 * 只做：目标判定 / 星级 / 进度存储。演化规则一律不碰。
 * 关卡模式是「可选模式」，默认自由模式仍无限演化。
 */

import { detectHighway } from './engine.js';
import { loadString, saveString } from './platform.js';

const STORE_KEY = 'langton-level-progress-v1';

/** 与 engine.LEVELS 一一对应（levelIndex 相同）。type: steps|highway|candy */
export const LEVEL_GOALS = [
  { type: 'steps',   target: 1000, desc: '走到 1,000 步',         hint: '看混沌一点点铺开' },
  { type: 'highway', target: 1,    desc: '触发 104 步高速公路',   hint: '约 7,000 步后秩序自发涌现' },
  { type: 'steps',   target: 3000, desc: '双蚁走到 3,000 步',     hint: '两只蚂蚁共用一张网' },
  { type: 'steps',   target: 6000, desc: '多色规则走到 6,000 步', hint: 'RLLR 会长成对称花形' },
  { type: 'candy',   target: 5,    desc: '收集 5 颗星糖',         hint: '三只蚂蚁帮你找糖' },
];

export const levelGoal = (idx) => LEVEL_GOALS[idx] || LEVEL_GOALS[0];

/** 判定当前关卡目标；返回 {done, progress, label, desc, hint} */
export function checkGoal(game, idx) {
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
export function computeStars(game) {
  if (game.interventions === 0 && game.collected >= 3) return 3;
  if (game.interventions === 0) return 2;
  return 1;
}

const blankProgress = () => ({ unlocked: 0, stars: new Array(LEVEL_GOALS.length).fill(0) });

export function loadProgress() {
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

export function saveProgress(p) {
  try { saveString(STORE_KEY, JSON.stringify(p)); } catch (_) {}
}

/** 记录通关：更新星级与解锁进度 */
export function recordClear(progress, idx, stars) {
  progress.stars[idx] = Math.max(progress.stars[idx] || 0, stars);
  progress.unlocked = Math.max(progress.unlocked, Math.min(LEVEL_GOALS.length - 1, idx + 1));
  saveProgress(progress);
  return progress;
}

/*
 * 兰顿蚂蚁 — 每日挑战 / 图案图鉴 / 分享卡
 * 全部挂在数据层和呈现层，engine.js 演化规则一字不改。
 * - 每日挑战：按日期生成确定性种子，全网同题，每日限提交一次成绩；
 * - 图案图鉴：按规则串+蚂蚁数收录跑出的图案，可重演；
 * - 分享卡：构造可复制/可保存的成绩卡片，微信打包时接 wx.shareAppMessage 钩子。
 */

import { hash01, fmt } from './engine.js';
import { loadString, saveString } from './platform.js';

export const DAILY_KEY = 'langton-daily-v1';
export const GALLERY_KEY = 'langton-gallery-v1';

/* 每日挑战模板：type 决定胜负判据，seed/antCount/rule 在 makeDailyChallenge 里确定化 */
const DAILY_TEMPLATES = [
  { type: 'steps',   targetSteps: 1000, antCount: 1, rule: 'RL',  candyCount: 3, maxInterventions: 3, desc: '走到 1,000 步' },
  { type: 'steps',   targetSteps: 3000, antCount: 2, rule: 'RL',  candyCount: 3, maxInterventions: 3, desc: '双蚁共舞，走到 3,000 步' },
  { type: 'candy',   targetCandy: 5,    antCount: 3, rule: 'RL',  candyCount: 5, maxInterventions: 4, desc: '收集 5 颗星糖' },
  { type: 'highway', antCount: 1, rule: 'RL', candyCount: 3, maxInterventions: 3, desc: '触发高速公路' },
  { type: 'steps',   targetSteps: 6000, antCount: 1, rule: 'RLLR',candyCount: 4, maxInterventions: 3, desc: '对称花园，走到 6,000 步' },
];

export function getDailyDate() {
  return new Date().toISOString().slice(0, 10); // YYYY-MM-DD
}

/* 把日期字符串映射到 [0,1)，用于确定性抽模板和种子 */
function dateHash(date) {
  const [y, m, d] = date.split('-').map(Number);
  return hash01(y, m, d);
}

export function makeDailyChallenge(date = getDailyDate()) {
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
export function challengeStars(result) {
  if (!result.won) return 0;
  if (result.interventions === 0) return 3;
  if (result.interventions <= 1) return 2;
  return 1;
}

/* ---------- 持久化 ---------- */

export function loadDailyState() {
  try {
    const raw = loadString(DAILY_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch (_) { return {}; }
}

export function saveDailyState(state) {
  try { saveString(DAILY_KEY, JSON.stringify(state)); } catch (_) {}
}

export function isDailySubmitted(state, date) {
  return !!(state[date] && state[date].submitted);
}

export function submitDaily(state, date, challenge, result) {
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

export function loadGallery() {
  try {
    const raw = loadString(GALLERY_KEY);
    return raw ? JSON.parse(raw) : { unlocked: [], thumbnails: {} };
  } catch (_) { return { unlocked: [], thumbnails: {} }; }
}

export function saveGallery(gallery) {
  try { saveString(GALLERY_KEY, JSON.stringify(gallery)); } catch (_) {}
}

export function galleryKey(rule, antCount) {
  const r = Array.isArray(rule) ? rule.join('') : String(rule);
  return `${r}:${antCount}`;
}

export function unlockGallery(gallery, rule, antCount, steps, thumbnail) {
  const k = galleryKey(rule, antCount);
  if (gallery.unlocked.some((e) => e.key === k)) return false;
  gallery.unlocked.push({ key: k, rule: Array.isArray(rule) ? [...rule] : String(rule).split(''), antCount, steps, unlockedAt: Date.now(), thumbnail });
  saveGallery(gallery);
  return true;
}

export function isUnlocked(gallery, rule, antCount) {
  return gallery.unlocked.some((e) => e.key === galleryKey(rule, antCount));
}

/* ---------- 分享卡 ---------- */

export function buildShareText(challenge, result) {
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

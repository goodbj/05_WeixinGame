/*
 * 兰顿蚂蚁 M0+ — 可玩原型（含玩法面板）
 * 演化本质一字不改：白格右转翻黑、黑格左转翻白、前进一格；纯白起步。
 * 玩法层（不改规则）：多蚂蚁 / 预测幽灵线 / 点格干预 / 倒带 / 加速减速 / 自由缩放 / 拖拽平移。
 */

import {
  createGame, stepGame, undoGame, intervene, predictPaths, detectHighway,
  setAntInterval,
  fmt, DIRS, ANT_COLORS, LEVELS,
} from './engine.js';
import {
  LEVEL_GOALS, levelGoal, checkGoal, computeStars,
  loadProgress, saveProgress, recordClear,
} from './levels.js';
import {
  DAILY_KEY, GALLERY_KEY,
  getDailyDate, makeDailyChallenge, challengeStars,
  loadDailyState, saveDailyState, isDailySubmitted, submitDaily,
  loadGallery, saveGallery, galleryKey, unlockGallery, isUnlocked,
  buildShareText,
} from './challenge.js';
import { copyText, shareMessage, isWechat, loadString, saveString, createSurface } from './platform.js';

export const VIEW_W = 750;
export const VIEW_H = 1334;
/** 版本号：更新玩法/布局时改这一处即可，标题旁与分享卡都会带上 */
export const APP_VERSION = 'v0.2.0';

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

export function boot(surface) {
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

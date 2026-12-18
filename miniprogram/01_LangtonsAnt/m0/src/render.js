/*
 * 兰顿蚂蚁 M0 — 渲染层
 * 深色霓虹网格；海量格子只画活跃区；幽灵预测线、糖粒、HUD、按钮都在这一层。
 */

import { DIRS, keyOf, fmt } from './engine.js';

export const VIEW_W = 750;
export const VIEW_H = 1334;

export const LAYOUT = {
  hudH: 190,
  boardTop: 190,
  boardBottom: 1120,
  btnY: 1160,
  btnH: 130,
};

const C = {
  bg: '#080c16',
  grid: '#131a2e',
  hud: '#0d1424',
  line: '#24304d',
  text: '#e8eefc',
  dim: '#8ea0c4',
  accent: '#ffd166',   // 蚂蚁/糖粒金
  ghost: '#4de0c0',    // 预测线青
  cyan: '#4de0c0',
  pink: '#ff6ba9',
  white: '#e8eefc',
  black: '#1b2440',    // 翻黑格（深色蓝，保证看得见）
};

function rr(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** 世界坐标 → 屏幕像素（相机跟随蚂蚁，格子边长随缩放变化） */
export function makeCamera(game, viewW, viewH, zoom) {
  const cell = Math.max(3, Math.min(14, zoom));
  const cx = viewW / 2;
  const cy = (LAYOUT.boardTop + LAYOUT.boardBottom) / 2;
  return {
    cell,
    toScreen(wx, wy) {
      return {
        x: cx + (wx - game.ant.x) * cell,
        y: cy + (wy - game.ant.y) * cell,
      };
    },
    toWorld(sx, sy) {
      return {
        x: game.ant.x + (sx - cx) / cell,
        y: game.ant.y + (sy - cy) / cell,
      };
    },
  };
}

export function render(ctx, game, opts) {
  const {
    paused, speed, best, ghostPath, showGhost, flash, flashTimer,
    zoom, buttons = [], activeButton = -1,
  } = opts;
  const W = ctx.canvas.width, H = ctx.canvas.height;

  ctx.fillStyle = C.bg;
  ctx.fillRect(0, 0, W, H);

  const cam = makeCamera(game, W, H, zoom);
  const cell = cam.cell;
  const top = LAYOUT.boardTop, bottom = LAYOUT.boardBottom;

  // 棋盘裁剪区
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, top, W, bottom - top);
  ctx.clip();

  // 网格线（只画可见范围）
  ctx.strokeStyle = C.grid;
  ctx.lineWidth = 1;
  const halfCols = Math.ceil(W / 2 / cell) + 1;
  const halfRows = Math.ceil((bottom - top) / 2 / cell) + 1;
  ctx.beginPath();
  for (let gx = game.ant.x - halfCols; gx <= game.ant.x + halfCols; gx++) {
    const sx = cam.toScreen(gx - 0.5, 0).x;
    ctx.moveTo(sx, top); ctx.lineTo(sx, bottom);
  }
  for (let gy = game.ant.y - halfRows; gy <= game.ant.y + halfRows; gy++) {
    const sy = cam.toScreen(0, gy - 0.5).y;
    ctx.moveTo(0, sy); ctx.lineTo(W, sy);
  }
  ctx.stroke();

  // 翻黑格：只画活跃（非0色）格子，且必须在可见范围内
  ctx.fillStyle = C.black;
  for (const [k, color] of game.colors) {
    if (color === 0) continue;
    const [wx, wy] = k.split(',').map(Number);
    const s = cam.toScreen(wx, wy);
    if (s.x < -cell || s.x > W + cell || s.y < top - cell || s.y > bottom + cell) continue;
    ctx.fillRect(s.x - cell / 2 + 0.5, s.y - cell / 2 + 0.5, cell - 1, cell - 1);
  }

  // 幽灵预测线（未来 N 步），虚线+半透明，跟干预形成因果解谜
  if (showGhost && ghostPath && ghostPath.length > 1) {
    ctx.strokeStyle = C.ghost;
    ctx.globalAlpha = 0.55;
    ctx.lineWidth = Math.max(1, cell * 0.18);
    ctx.setLineDash([4, 5]);
    ctx.beginPath();
    for (let i = 0; i < ghostPath.length; i++) {
      const s = cam.toScreen(ghostPath[i].x, ghostPath[i].y);
      if (i === 0) ctx.moveTo(s.x, s.y); else ctx.lineTo(s.x, s.y);
    }
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;
  }

  // 糖粒：发光小菱形
  for (const c of game.candies) {
    const s = cam.toScreen(c.x, c.y);
    if (s.x < -20 || s.x > W + 20 || s.y < top - 20 || s.y > bottom + 20) continue;
    const r = Math.max(4, cell * 0.42);
    ctx.save();
    ctx.shadowColor = C.accent;
    ctx.shadowBlur = 12;
    ctx.fillStyle = C.accent;
    ctx.beginPath();
    ctx.moveTo(s.x, s.y - r);
    ctx.lineTo(s.x + r, s.y);
    ctx.lineTo(s.x, s.y + r);
    ctx.lineTo(s.x - r, s.y);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  // 蚂蚁：发光圆 + 朝向触角
  const as = cam.toScreen(game.ant.x, game.ant.y);
  ctx.save();
  ctx.shadowColor = C.accent;
  ctx.shadowBlur = 18;
  ctx.fillStyle = C.accent;
  ctx.beginPath();
  ctx.arc(as.x, as.y, Math.max(4, cell * 0.5), 0, Math.PI * 2);
  ctx.fill();
  const d = DIRS[game.ant.dir];
  ctx.strokeStyle = C.accent;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(as.x, as.y);
  ctx.lineTo(as.x + d.x * cell * 0.9, as.y + d.y * cell * 0.9);
  ctx.stroke();
  ctx.restore();

  ctx.restore(); // 棋盘裁剪结束

  drawHud(ctx, game, { paused, speed, best, W });
  drawButtons(ctx, buttons, activeButton);

  // 事件飘字（吃糖 / 干预 / 倒带 / 高速）
  if (flash && flashTimer > 0) {
    ctx.save();
    ctx.globalAlpha = Math.min(1, flashTimer);
    ctx.fillStyle = C.accent;
    ctx.font = 'bold 40px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.shadowColor = '#000';
    ctx.shadowBlur = 8;
    ctx.fillText(flash, W / 2, top + 80);
    ctx.restore();
  }

  // 胜利遮罩
  if (game.phase === 'won') {
    ctx.fillStyle = 'rgba(8,12,22,0.82)';
    ctx.fillRect(0, top, W, bottom - top);
    ctx.fillStyle = C.accent;
    ctx.font = 'bold 58px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('秩 序 涌 现', W / 2, H / 2 - 60);
    ctx.fillStyle = C.text;
    ctx.font = '32px system-ui, sans-serif';
    ctx.fillText(`步数 ${fmt(game.step)} · 得分 ${fmt(game.score)}`, W / 2, H / 2 + 10);
    ctx.fillStyle = C.dim;
    ctx.font = '26px system-ui, sans-serif';
    ctx.fillText('点「下一关」继续看别的图案', W / 2, H / 2 + 60);
  }
}

function drawHud(ctx, game, { paused, speed, best, W }) {
  ctx.fillStyle = C.hud;
  ctx.fillRect(0, 0, W, LAYOUT.hudH);
  ctx.strokeStyle = '#1c2740';
  ctx.beginPath();
  ctx.moveTo(0, LAYOUT.hudH - 1); ctx.lineTo(W, LAYOUT.hudH - 1);
  ctx.stroke();

  ctx.textAlign = 'left';
  ctx.fillStyle = C.text;
  ctx.font = 'bold 34px system-ui, sans-serif';
  ctx.fillText(`兰顿蚂蚁 · ${game.level.name}`, 24, 50);
  ctx.fillStyle = C.dim;
  ctx.font = '24px system-ui, sans-serif';
  ctx.fillText(`规则 ${game.level.rule}  ·  目标：${game.level.goal}`, 24, 88);

  ctx.fillStyle = C.accent;
  ctx.font = 'bold 30px system-ui, sans-serif';
  ctx.fillText(`步数 ${fmt(game.step)}`, 24, 140);
  ctx.fillStyle = C.cyan;
  ctx.font = '26px system-ui, sans-serif';
  ctx.fillText(`星糖 ${game.collected}   得分 ${fmt(game.score)}`, 230, 140);

  ctx.textAlign = 'right';
  ctx.fillStyle = paused ? C.pink : C.dim;
  ctx.font = '26px system-ui, sans-serif';
  ctx.fillText(paused ? '已暂停' : `${speed}×`, W - 24, 140);
  ctx.fillStyle = C.dim;
  ctx.font = '22px system-ui, sans-serif';
  ctx.fillText(`最高 ${fmt(best)}`, W - 24, 50);
  ctx.textAlign = 'left';
}

function drawButtons(ctx, buttons, active) {
  buttons.forEach((b, i) => {
    ctx.fillStyle = i === active ? '#1d3a5c' : '#142038';
    rr(ctx, b.x, b.y, b.w, b.h, 12);
    ctx.fill();
    ctx.strokeStyle = i === active ? C.accent : '#26375c';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = i === active ? C.accent : C.text;
    ctx.font = 'bold 27px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(b.label, b.x + b.w / 2, b.y + b.h / 2);
  });
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
}

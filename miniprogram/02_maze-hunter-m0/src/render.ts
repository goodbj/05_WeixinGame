import { CELL, MAP_COLS, MAP_ROWS, TUNING, VIEW_H, VIEW_W, speedForLength } from './constants';
import { MAP_TEMPLATES, Maze, type MapTemplate } from './map/maps';
import { Game, type Creature, type GameEvents } from './game/game';

export interface HudState {
  time: number;
  score: number;
  best: number;
  kills: number;
  length: number;
  speed: number;
  mapName: string;
  banner: string;
  bannerTimer: number;
}

export interface TouchControl {
  fire: boolean;
  restart: boolean;
}

export interface GameApp {
  game: Game;
  hud: HudState;
  control: TouchControl;
  surface: ReturnType<typeof import('./platform').createSurface>;
  paused: boolean;
  shake: number;
  restart(): void;
  nextMap(): void;
  togglePause(): void;
}

export interface RenderOptions {
  debug?: boolean;
}

const HUD_TOP = 64;

/** 底栏暂停按钮几何（main.ts 触屏命中判定共用）。 */
export const PAUSE_BUTTON = {
  x: VIEW_W - 118,
  y: HUD_TOP + MAP_ROWS * CELL + 32,
  r: 20,
};

/** 自定义圆形/弧线绘制（微信小游戏 Canvas 无 roundRect）。 */
function roundedRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function text(ctx: CanvasRenderingContext2D, str: string, x: number, y: number, size: number, color: string, align: CanvasTextAlign = 'left', weight = '600'): void {
  ctx.font = `${weight} ${size}px "Microsoft YaHei", "PingFang SC", sans-serif`;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillStyle = color;
  ctx.fillText(str, x, y);
}

/** 生物身体：每节带渐变高光的六边形甲片 + 头部复眼，星际虫巢原创造型。 */
function drawCreature(ctx: CanvasRenderingContext2D, c: Creature, time: number,debug: boolean): void {
  if (!c.alive || c.cells.length === 0) return;
  const n = c.cells.length;
  const t = Math.min(1, Math.max(0, c.moveProgress));
  for (let i = n - 1; i >= 0; i--) {
    const cell = c.cells[i];
    const next = c.cells[i + 1] ?? cell;
    // 每一节都在「上一帧位置 next → 当前逻辑格 cell」之间插值：
    // 整条蛇连续滑行，而不是只有头插值、身体每步跳一格。
    const px = (next.x + (cell.x - next.x) * t + 0.5) * CELL;
    const py = HUD_TOP + (next.y + (cell.y - next.y) * t + 0.5) * CELL;
    const size = CELL * (i === 0 ? 0.42 : 0.34) * (1 - i / (n * 6));
    const dx = cell.x - next.x;
    const dy = cell.y - next.y;
    const angle = (dx !== 0 || dy !== 0) ? Math.atan2(dy, dx) : Math.atan2(c.dir.y, c.dir.x);
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(angle + Math.PI / 2);
    ctx.shadowColor = c.color;
    ctx.shadowBlur = i === 0 ? 12 : 6;
    ctx.fillStyle = c.color;
    ctx.globalAlpha = c.invincible > 0 ? 0.45 + 0.4 * Math.sin(time * 22) : 1 - i / (n * 2.4);
    ctx.beginPath();
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * Math.PI * 2;
      const hx = Math.cos(a) * size;
      const hy = Math.sin(a) * size * 1.15;
      if (k === 0) ctx.moveTo(hx, hy); else ctx.lineTo(hx, hy);
    }
    ctx.closePath();
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.fillStyle = c.accent;
    ctx.globalAlpha *= 0.75;
    ctx.beginPath();
    ctx.ellipse(0, -size * 0.25, size * 0.34, size * 0.5, 0, 0, Math.PI * 2);
    ctx.fill();
    if (i === 0) {
      ctx.globalAlpha = 1;
      ctx.fillStyle = '#08131c';
      for (const sign of [-1, 1]) {
        ctx.beginPath();
        ctx.arc(sign * size * 0.36, -size * 0.38, size * 0.14, 0, Math.PI * 2);
        ctx.fill();
      }
      if (c.behavior) {
        text(ctx, c.behavior === 'chase' ? '!' : c.behavior === 'ambush' ? '?' : '~', 0, -size - 8, 12, c.accent, 'center', '700');
      }
    }
    ctx.restore();
  }
  if (debug && c.alive) {
    text(ctx, `${c.label} ${n}节`, (c.cells[0].x + 0.5) * CELL, HUD_TOP + (c.cells[0].y - 0.35) * CELL, 10, c.accent, 'center');
  }
}

function drawMaze(ctx: CanvasRenderingContext2D, maze: Maze, time: number): void {
  ctx.fillStyle = '#07131d';
  ctx.fillRect(0, HUD_TOP, VIEW_W, MAP_ROWS * CELL);
  // 背景星尘网格
  ctx.strokeStyle = 'rgba(72,229,194,0.06)';
  ctx.lineWidth = 1;
  for (let x = 0; x <= MAP_COLS; x++) {
    ctx.beginPath(); ctx.moveTo(x * CELL, HUD_TOP); ctx.lineTo(x * CELL, HUD_TOP + MAP_ROWS * CELL); ctx.stroke();
  }
  for (let y = 0; y <= MAP_ROWS; y++) {
    ctx.beginPath(); ctx.moveTo(0, HUD_TOP + y * CELL); ctx.lineTo(VIEW_W, HUD_TOP + y * CELL); ctx.stroke();
  }
  for (let y = 0; y < maze.rows; y++) {
    for (let x = 0; x < maze.cols; x++) {
      if (!maze.isWall(x, y)) continue;
      const px = x * CELL;
      const py = HUD_TOP + y * CELL;
      const pulse = 0.5 + 0.5 * Math.sin(time * 1.7 + x * 0.6 + y * 0.4);
      ctx.fillStyle = `rgb(${17 + Math.round(pulse * 8)},${38 + Math.round(pulse * 14)},${57 + Math.round(pulse * 20)})`;
      ctx.fillRect(px + 1, py + 1, CELL - 2, CELL - 2);
      ctx.fillStyle = `rgba(93,216,255,${0.12 + pulse * 0.12})`;
      ctx.fillRect(px + 3, py + 3, CELL - 6, 2);
      ctx.fillStyle = 'rgba(5,12,20,0.6)';
      ctx.fillRect(px + 3, py + CELL - 6, CELL - 6, 3);
    }
  }
}

function drawFruit(ctx: CanvasRenderingContext2D, f: { x: number; y: number; kind: number }, time: number): void {
  const cx = (f.x + 0.5) * CELL;
  const cy = HUD_TOP + (f.y + 0.5) * CELL + Math.sin(time * 4 + f.x) * 2;
  const colors = ['#ffdf66', '#ff8bde', '#8ef2ff'];
  ctx.save();
  ctx.shadowColor = colors[f.kind];
  ctx.shadowBlur = 12;
  ctx.fillStyle = colors[f.kind];
  ctx.beginPath();
  ctx.arc(cx, cy, CELL * 0.26, 0, Math.PI * 2);
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.fillStyle = '#fff8dc';
  ctx.beginPath();
  ctx.arc(cx - 3, cy - 3, 2.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#5fe6a8';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(cx, cy - CELL * 0.22);
  ctx.quadraticCurveTo(cx + 6, cy - CELL * 0.4, cx + 8, cy - CELL * 0.32);
  ctx.stroke();
  ctx.restore();
}

function drawHud(ctx: CanvasRenderingContext2D, app: GameApp): void {
  const { game, hud } = app;
  const grad = ctx.createLinearGradient(0, 0, VIEW_W, HUD_TOP);
  grad.addColorStop(0, '#0b1d2c');
  grad.addColorStop(1, '#0d2b36');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, VIEW_W, HUD_TOP);
  ctx.fillStyle = 'rgba(72,229,194,0.55)';
  ctx.fillRect(0, HUD_TOP - 2, VIEW_W, 2);
  text(ctx, '迷阵猎手', 16, 20, 19, '#e8fff8', 'left', '700');
  text(ctx, hud.mapName, 16, 44, 11, '#79b9ae');
  const remain = Math.max(0, TUNING.matchSeconds - hud.time);
  text(ctx, `剩余 ${remain.toFixed(1)}s`, VIEW_W / 2, 21, 16, remain < 10 ? '#ff7d8f' : '#b9f4e6', 'center', '700');
  text(ctx, `长度 ${hud.length}/${TUNING.maxLength} · 速度 ${hud.speed.toFixed(1)}格/秒`, VIEW_W / 2, 44, 11, '#8ad4c6', 'center');
  text(ctx, `得分 ${hud.score}`, VIEW_W - 16, 20, 15, '#ffe27a', 'right', '700');
  text(ctx, `击败 ${hud.kills} · 敌 ${game.enemies.filter((e) => e.alive).length}/${game.enemies.length} · 最佳 ${hud.best}`, VIEW_W - 16, 44, 11, '#9bc6d8', 'right');
  if (hud.bannerTimer > 0) {
    ctx.globalAlpha = Math.min(1, hud.bannerTimer / 0.4);
    ctx.fillStyle = 'rgba(7,19,29,0.82)';
    roundedRect(ctx, VIEW_W / 2 - 120, 74, 240, 32, 12);
    ctx.fill();
    text(ctx, hud.banner, VIEW_W / 2, 90, 13, '#ffe9a8', 'center', '700');
    ctx.globalAlpha = 1;
  }
}

function drawTouchControls(ctx: CanvasRenderingContext2D, app: GameApp): void {
  const y = HUD_TOP + MAP_ROWS * CELL;
  ctx.fillStyle = '#0a1924';
  ctx.fillRect(0, y, VIEW_W, 64);
  // 暂停按钮（冷却中/暂停态变色）
  const { x: px, y: py, r: pr } = PAUSE_BUTTON;
  ctx.fillStyle = app.paused ? '#48e5c2' : '#173a4d';
  ctx.beginPath();
  ctx.arc(px, py, pr, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = app.paused ? '#07131d' : '#9fd8e8';
  if (app.paused) {
    ctx.beginPath();
    ctx.moveTo(px - 5, py - 8);
    ctx.lineTo(px + 9, py);
    ctx.lineTo(px - 5, py + 8);
    ctx.closePath();
    ctx.fill();
  } else {
    ctx.fillRect(px - 7, py - 8, 5, 16);
    ctx.fillRect(px + 2, py - 8, 5, 16);
  }
  // 开火按钮 + 冷却环
  const fireX = VIEW_W - 56;
  const fireY = y + 32;
  const cooling = app.game.fireCooldownRatio;
  ctx.fillStyle = app.control.fire ? '#ff7d8f' : cooling > 0 ? '#8a4552' : '#ff5d73';
  ctx.shadowColor = '#ff5d73';
  ctx.shadowBlur = cooling > 0 ? 0 : 12;
  ctx.beginPath();
  ctx.arc(fireX, fireY, 24, 0, Math.PI * 2);
  ctx.fill();
  ctx.shadowBlur = 0;
  if (cooling > 0) {
    ctx.strokeStyle = '#ffd0d8';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(fireX, fireY, 28, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * (1 - cooling));
    ctx.stroke();
  }
  text(ctx, '开火', fireX, fireY, 13, '#fff', 'center', '700');
  text(ctx, 'WASD/方向键 移动 · 空格 开火 · P 暂停 · R 重开', 16, y + 21, 12, '#8fb9c6');
  text(ctx, '触屏：左半屏滑动转向 · 右下开火 · 暂停键在开火键左侧', 16, y + 44, 12, '#6f96a3');
}

function drawOverlay(ctx: CanvasRenderingContext2D, app: GameApp): void {
  const { game } = app;
  if (game.phase === 'playing') return;
  ctx.fillStyle = 'rgba(3,10,17,0.78)';
  ctx.fillRect(0, HUD_TOP, VIEW_W, MAP_ROWS * CELL);
  const cx = VIEW_W / 2;
  const cy = HUD_TOP + MAP_ROWS * CELL / 2;
  const win = game.phase === 'victory';
  ctx.fillStyle = 'rgba(9,28,39,0.94)';
  roundedRect(ctx, cx - 170, cy - 95, 340, 190, 18);
  ctx.fill();
  ctx.strokeStyle = win ? '#48e5c2' : '#ff5d73';
  ctx.lineWidth = 2;
  ctx.stroke();
  text(ctx, win ? '突围成功' : '猎手阵亡', cx, cy - 58, 30, win ? '#8affdc' : '#ff8fa0', 'center', '700');
  text(ctx, win ? '你熬过了这一轮星巢追猎' : game.cause, cx, cy - 20, 12, '#c5deea', 'center');
  text(ctx, `得分 ${game.score}  ·  击败 ${game.kills}  ·  存活 ${game.elapsed.toFixed(1)}s`, cx, cy + 12, 15, '#ffe27a', 'center', '700');
  if (game.score > 0 && game.score >= app.hud.best) {
    text(ctx, '★ 新纪录 ★', cx, cy + 34, 12, '#8affdc', 'center', '700');
  } else {
    text(ctx, `最佳 ${app.hud.best}`, cx, cy + 34, 11, '#7fa8b8', 'center');
  }
  ctx.fillStyle = win ? '#48e5c2' : '#ff5d73';
  roundedRect(ctx, cx - 84, cy + 46, 168, 38, 10);
  ctx.fill();
  text(ctx, '再来一局 (R)', cx, cy + 65, 15, '#07131d', 'center', '700');
}

/** 整帧绘制。纯函数式：不推进任何游戏状态。 */
export function render(ctx: CanvasRenderingContext2D, app: GameApp, options: RenderOptions = {}): void {
  const { game, hud } = app;
  const time = game.elapsed;
  ctx.clearRect(0, 0, VIEW_W, VIEW_H);
  // 屏幕震动只作用在世界层，HUD 保持稳定
  ctx.save();
  if (app.shake > 0.1) {
    ctx.translate((Math.random() - 0.5) * app.shake, (Math.random() - 0.5) * app.shake);
  }
  drawMaze(ctx, game.maze, time);
  for (const f of game.fruits) drawFruit(ctx, f, time);
  for (const b of game.bullets) {
    const enemyShot = b.owner === 'enemy';
    ctx.save();
    ctx.shadowColor = enemyShot ? '#ff8a5c' : '#9de8ff';
    ctx.shadowBlur = 10;
    ctx.fillStyle = enemyShot ? '#ffd9c4' : '#dff8ff';
    ctx.beginPath();
    ctx.arc((b.x + 0.5) * CELL, HUD_TOP + (b.y + 0.5) * CELL, 3.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  for (const p of game.particles) {
    ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
    ctx.fillStyle = p.color;
    ctx.fillRect((p.x + 0.5) * CELL - 1.5, HUD_TOP + (p.y + 0.5) * CELL - 1.5, 3, 3);
  }
  ctx.globalAlpha = 1;
  for (const e of game.enemies) drawCreature(ctx, e, time, options.debug ?? false);
  drawCreature(ctx, game.player, time, options.debug ?? false);
  ctx.restore();
  drawHud(ctx, app);
  drawTouchControls(ctx, app);
  if (app.paused && game.phase === 'playing') drawPauseOverlay(ctx);
  drawOverlay(ctx, app);
  void hud;
}

function drawPauseOverlay(ctx: CanvasRenderingContext2D): void {
  ctx.fillStyle = 'rgba(3,10,17,0.62)';
  ctx.fillRect(0, HUD_TOP, VIEW_W, MAP_ROWS * CELL);
  const cx = VIEW_W / 2;
  const cy = HUD_TOP + MAP_ROWS * CELL / 2;
  text(ctx, '已暂停', cx, cy - 14, 28, '#8affdc', 'center', '700');
  text(ctx, '按 P / Esc 或点按屏幕继续', cx, cy + 20, 13, '#9fc3d1', 'center');
}

/** 建局；供平台层和自测脚本共用。 */
export function createGame(template: MapTemplate, seed: number, events: GameEvents = {}): Game {
  const maze = new Maze(template);
  const player = { x: template.playerSpawn[0], y: template.playerSpawn[1] };
  const enemies = template.enemySpawns.map(([x, y]) => ({ x, y }));
  return new Game(maze, { player, enemies }, seed, events);
}

export { MAP_TEMPLATES, Maze, VIEW_H, VIEW_W, speedForLength };

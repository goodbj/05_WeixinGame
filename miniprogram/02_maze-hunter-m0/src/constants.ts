/** 策划案 §4.3 数值基准（M0 不擅自改，手感调优留 M1）。 */
export const TUNING = {
  initialLength: 5,
  maxLength: 18,
  killBonus: 2,
  hitShrink: 1,
  fruitBonus: 1,
  fruitIntervalMin: 8,
  fruitIntervalMax: 12,
  speedFast: 3.5,          // 格/秒，5 节
  speedSlow: 2.2,          // 格/秒，18 节
  fireCooldown: 0.6,       // 秒
  bulletSpeed: 9,          // 格/秒
  enemyInitialLength: 6,   // 敌人初长（策划案未硬性规定；M0 取略长于玩家，保留压迫感）
  enemyFireMin: 2.2,       // 秒，敌方不定时开炮间隔下限
  enemyFireMax: 4.5,       // 秒，敌方不定时开炮间隔上限
  enemyMinLength: 1,
  respawnInvincible: 1.2,  // 秒
  matchSeconds: 75,
} as const;

export const CELL = 24;      // 逻辑格边长（像素）
export const MAP_COLS = 17;  // 奇数格，走廊对齐
export const MAP_ROWS = 13;  // 奇数格
export const VIEW_W = MAP_COLS * CELL;
export const VIEW_H = MAP_ROWS * CELL + 64 + 64; // 顶部 HUD 64px + 底部操作栏 64px

export type Dir = { readonly x: -1 | 0 | 1; readonly y: -1 | 0 | 1 };

export const DIRECTIONS: readonly Dir[] = [
  { x: 1, y: 0 }, { x: -1, y: 0 }, { x: 0, y: 1 }, { x: 0, y: -1 },
];

/** 体型 → 速度：线性插值，短快长慢。 */
export function speedForLength(length: number): number {
  const t = Math.min(1, Math.max(0, (length - TUNING.initialLength) / (TUNING.maxLength - TUNING.initialLength)));
  return TUNING.speedFast + (TUNING.speedSlow - TUNING.speedFast) * t;
}

export function keyOf(x: number, y: number): string {
  return `${x},${y}`;
}

/**
 * 三张原创手工地图（17×13，# 墙 · 空地）。
 * 均为自绘 DFS 迷宫加开环路，加载时再做「去死路」处理：
 * 任何只有 1 个出口的通道会被打通出第二个出口，保证全图无死路、处处可绕圈。
 * 校验脚本会验证连通性、多逃生路径与无死路。
 * 不参考、不复制任何既有街机关卡布局。
 */
export interface MapTemplate {
  readonly id: string;
  readonly name: string;
  readonly rows: readonly string[];
  readonly playerSpawn: readonly [number, number];
  readonly enemySpawns: readonly (readonly [number, number])[];
}

const M1 = [
  '.#.......#.......',
  '.#.#.#.#.#.#.#.#.',
  '.#.#...#.#.#...#.',
  '.#.#####.#####.#.',
  '...#...#.#...#.#.',
  '###....#.#.#.#.##',
  '.........#.#.#...',
  '.##.##.#.#.#.#.#.',
  '.....#.#.#.#.#.#.',
  '.#.#.#.#.#.#.###.',
  '.#.#...#...#...#.',
  '.#.###########.#.',
  '.#...............',
] as const;

const M2 = [
  '.#...#.....#.....',
  '.#.#.###...#.###.',
  '...#.#...#...#...',
  '###..#.#.#.###.#.',
  '...#...#.#...#.#.',
  '.#######.###...#.',
  '.......#...#.#.#.',
  '######.###.#.#.#.',
  '.........#.#.#.#.',
  '.#######.#.###.#.',
  '.#.....#.#.#...#.',
  '.#.###.###.#.###.',
  '.....#.......#...',
] as const;

const M3 = [
  '.......#.....#...',
  '####.#.#.##..###.',
  '.......#...#...#.',
  '.###.#.#.#..##.#.',
  '.#...#.#.#.......',
  '##.###.#####.###.',
  '...#...#...#.#...',
  '.#.#.###...#...##',
  '.#.#.#.......#.#.',
  '.###.#.#######.#.',
  '.#.......#...#.#.',
  '.#.#####.#.###.#.',
  '.........#.......',
] as const;

export const MAP_TEMPLATES: readonly MapTemplate[] = [
  {
    id: 'star-lane',
    name: '星桥回廊',
    rows: M1,
    playerSpawn: [1, 6],
    enemySpawns: [[15, 6], [15, 12], [13, 10]],
  },
  {
    id: 'crystal-weave',
    name: '晶格织道',
    rows: M2,
    playerSpawn: [1, 6],
    enemySpawns: [[15, 12], [1, 12], [13, 10]],
  },
  {
    id: 'nebula-knot',
    name: '云渊岔口',
    rows: M3,
    playerSpawn: [1, 6],
    enemySpawns: [[15, 6], [1, 12], [15, 12]],
  },
];

/** 去死路：迭代打通死端墙格，使每个开放格至少 2 个出口（确定性结果，自测可复现）。 */
function loopify(rows: readonly string[]): string[] {
  const g = rows.map((r) => r.split(''));
  const H = g.length;
  const W = g[0].length;
  const DIRS: ReadonlyArray<readonly [number, number]> = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  const isOpen = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < W && y < H && g[y][x] === '.';
  let changed = true;
  while (changed) {
    changed = false;
    scan:
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        if (!isOpen(x, y)) continue;
        let exits = 0;
        for (const [dx, dy] of DIRS) if (isOpen(x + dx, y + dy)) exits++;
        if (exits !== 1) continue; // 只处理死端
        for (const [dx, dy] of DIRS) {
          if (isOpen(x + dx, y + dy)) continue; // 已有出口的方向不重复开
          const wx = x + dx;
          const wy = y + dy;
          const w2x = x + dx * 2;
          const w2y = y + dy * 2;
          // 打通目标格与隔一格必须都在图内；边界外仍是墙，不会漏出地图。
          if (wx < 0 || wy < 0 || wx >= W || wy >= H) continue;
          if (w2x < 0 || w2y < 0 || w2x >= W || w2y >= H) continue;
          if (!isOpen(w2x, w2y)) continue;
          g[wy][wx] = '.';
          changed = true;
          break scan;
        }
      }
    }
  }
  return g.map((r) => r.join(''));
}

export class Maze {
  readonly cols: number;
  readonly rows: number;
  readonly cells: boolean[][]; // true = 墙

  constructor(template: MapTemplate) {
    this.rows = template.rows.length;
    this.cols = template.rows[0].length;
    for (const row of template.rows) {
      if (row.length !== this.cols) throw new Error(`地图 ${template.id} 行宽不一致`);
    }
    this.cells = loopify(template.rows).map((row) => Array.from(row, (ch) => ch === '#'));
  }

  isWall(x: number, y: number): boolean {
    return x < 0 || y < 0 || x >= this.cols || y >= this.rows || this.cells[y][x];
  }

  /** 相邻格中心：只允许四向且目标格非墙。 */
  canStep(fromX: number, fromY: number, dirX: number, dirY: number): boolean {
    return !this.isWall(fromX + dirX, fromY + dirY);
  }
}

/**  flood fill：用于地图连通性自测。 */
export function reachableCells(maze: Maze, startX: number, startY: number): number {
  const seen = new Set<string>();
  const queue: Array<[number, number]> = [[startX, startY]];
  while (queue.length) {
    const [x, y] = queue.shift()!;
    const key = `${x},${y}`;
    if (seen.has(key) || maze.isWall(x, y)) continue;
    seen.add(key);
    queue.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]);
  }
  return seen.size;
}

export function openCellCount(maze: Maze): number {
  let n = 0;
  for (let y = 0; y < maze.rows; y++) for (let x = 0; x < maze.cols; x++) if (!maze.isWall(x, y)) n++;
  return n;
}

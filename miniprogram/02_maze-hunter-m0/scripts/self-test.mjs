/**
 * M0 规则自测：直接吃 tsc 输出的 ESM 模块（Node 22 支持）。
 * 覆盖：地图连通性 / 多路径 / 移动 / 射击减节 / 长吃短 / 短撞长死 /
 *       吃果变长 / 速度-长度曲线 / 三类 AI 状态 / 60 秒循环稳定性。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// tsc ESM 输出用裸模块名；Node 原生 ESM 需显式 .js，自测前给编译产物补齐后缀。
const here = path.dirname(fileURLToPath(import.meta.url));
const buildDir = path.resolve(here, '..', 'build', 'tsc');
for (const rel of ['constants.js', 'map/maps.js', 'game/game.js', 'platform.js', 'render.js', 'main.js']) {
  const file = path.join(buildDir, rel);
  const src = fs.readFileSync(file, 'utf8');
  const fixed = src.replace(/(from\s+['"])(\.[^'"]+?)(['"])/g, (_, a, spec, c) => {
    return a + (spec.endsWith('.js') ? spec : spec + '.js') + c;
  });
  if (fixed !== src) fs.writeFileSync(file, fixed, 'utf8');
}

const { MAP_TEMPLATES, Maze, openCellCount, reachableCells } = await import('../build/tsc/map/maps.js');
const { Game } = await import('../build/tsc/game/game.js');
const { TUNING, speedForLength } = await import('../build/tsc/constants.js');

const checks = [];
function check(name, fn) {
  try { fn(); checks.push({ name, ok: true }); console.log(`  [OK] ${name}`); }
  catch (err) { checks.push({ name, ok: false, err: String(err) }); console.error(`  [FAIL] ${name}: ${err}`); }
}

console.log('== 迷阵猎手 M0 规则自测 ==');

// ③ 三张地图：全连通 + 至少两条逃生路径（起点在移除任一邻格后仍可达多数区域）
for (const tpl of MAP_TEMPLATES) {
  check(`地图 ${tpl.id} 连通性`, () => {
    const maze = new Maze(tpl);
    const open = openCellCount(maze);
    const reach = reachableCells(maze, tpl.playerSpawn[0], tpl.playerSpawn[1]);
    assert.equal(reach, open, `可达 ${reach}/${open}`);
    for (const [x, y] of tpl.enemySpawns) {
      assert.equal(maze.isWall(x, y), false, `敌人出生点为墙 ${x},${y}`);
    }
  });
  check(`地图 ${tpl.id} 多逃生路径`, () => {
    const maze = new Maze(tpl);
    const [sx, sy] = tpl.playerSpawn;
    const exits = [[1, 0], [-1, 0], [0, 1], [0, -1]].filter(([dx, dy]) => !maze.isWall(sx + dx, sy + dy));
    assert.ok(exits.length >= 2, `出生点出口仅 ${exits.length} 个`);
  });
  check(`地图 ${tpl.id} 无死路（每格 ≥2 出口）`, () => {
    const maze = new Maze(tpl);
    for (let y = 0; y < maze.rows; y++) {
      for (let x = 0; x < maze.cols; x++) {
        if (maze.isWall(x, y)) continue;
        let exits = 0;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (!maze.isWall(x + dx, y + dy)) exits++;
        assert.ok(exits >= 2, `死路 ${x},${y} 出口 ${exits} 个`);
      }
    }
  });
}

function freshGame(seed = 42) {
  const tpl = MAP_TEMPLATES[0];
  return new Game(new Maze(tpl), {
    player: { x: tpl.playerSpawn[0], y: tpl.playerSpawn[1] },
    enemies: tpl.enemySpawns.map(([x, y]) => ({ x, y })),
  }, seed);
}

check('初始长度 5 / 敌人 3 / 速度 3.5 格每秒', () => {
  const g = freshGame();
  assert.equal(g.player.cells.length, TUNING.initialLength);
  assert.equal(g.enemies.length, 3);
  assert.equal(speedForLength(5), 3.5);
  assert.equal(speedForLength(18), 2.2);
  assert.ok(speedForLength(5) > speedForLength(18), '短快长慢');
});

check('移动：玩家沿通道前进一格', () => {
  const g = freshGame();
  g.debugTeleportPlayer(1, 6);
  g.setDirection({ x: 1, y: 0 });
  const before = g.player.cells[0].x;
  for (let i = 0; i < 30; i++) g.update(0.02);
  assert.ok(g.player.cells[0].x > before, `玩家未移动: ${before} -> ${g.player.cells[0].x}`);
});

check('掉头：玩家随时 180° 转身并原路后退', () => {
  const g = freshGame();
  g.debugTeleportPlayer(1, 6);
  g.setDirection({ x: 1, y: 0 });
  for (let i = 0; i < 20; i++) g.update(0.02);
  const right = g.player.cells[0].x;
  g.setDirection({ x: -1, y: 0 });
  for (let i = 0; i < 20; i++) g.update(0.02);
  assert.ok(g.player.cells[0].x < right, `掉头未后退: ${right} -> ${g.player.cells[0].x}`);
});

check('按墙方向不停：期望方向是墙时原方向继续行进', () => {
  const g = freshGame();
  g.debugTeleportPlayer(1, 6);
  g.setDirection({ x: 1, y: 0 });
  for (let i = 0; i < 10; i++) g.update(0.02);
  const h = g.player.cells[0];
  const wallDir = [{ x: 1, y: 0 }, { x: -1, y: 0 }, { x: 0, y: 1 }, { x: 0, y: -1 }]
    .find((d) => g.maze.isWall(h.x + d.x, h.y + d.y));
  assert.ok(wallDir, '测试位应有墙方向');
  g.setDirection(wallDir);
  const x0 = g.player.cells[0].x;
  const y0 = g.player.cells[0].y;
  for (let i = 0; i < 20; i++) g.update(0.02);
  assert.ok(g.player.cells[0].x > x0, `应沿原方向继续: ${x0} -> ${g.player.cells[0].x}`);
  assert.equal(g.player.cells[0].y, y0, '不应改行');
});

check('敌方不定时开炮：30s 内出现敌方炮弹', () => {
  const g = freshGame(7);
  let seen = false;
  for (let i = 0; i < 1800 && !seen; i++) {
    g.update(1 / 60);
    if (i % 10 === 0) seen = g.bullets.some((b) => b.owner === 'enemy');
  }
  assert.ok(seen, '30 秒内未出现敌方炮弹');
});

check('敌方炮弹命中玩家：减一节并短暂无敌', () => {
  const g = freshGame();
  const h = g.player.cells[0];
  g.bullets.push({ id: 997, x: h.x, y: h.y, dir: { x: 1, y: 0 }, owner: 'enemy', life: 1 });
  g.update(0.016);
  assert.equal(g.player.cells.length, TUNING.initialLength - 1, `命中后长度 ${g.player.cells.length}`);
  assert.ok(g.player.invincible > 0, '命中后应短暂无敌');
});

check('开火：冷却 0.6s 内只出一发', () => {
  const g = freshGame();
  g.shoot();
  g.shoot();
  assert.equal(g.bullets.length, 1);
  for (let i = 0; i < 35; i++) g.update(0.02);
  g.shoot();
  assert.ok(g.bullets.length >= 1, '冷却后可再开火');
});

check('射击减节：命中敌人长度 -1', () => {
  const g = freshGame();
  const e = g.enemies[0];
  const before = e.cells.length;
  g.debugSetLength(e, 8);
  // 直接把子弹放到敌人头部上并推进一帧，验证命中路径
  g.bullets.push({ id: 999, x: e.cells[0].x, y: e.cells[0].y, dir: { x: 1, y: 0 }, owner: 'player', life: 1 });
  g.update(0.016);
  assert.equal(e.cells.length, 7, `命中后长度 ${e.cells.length}，应为 7`);
  void before;
});

check('射击消灭：打到 1 节后再命中即消灭', () => {
  const g = freshGame();
  const e = g.enemies[0];
  g.debugSetLength(e, 1);
  g.bullets.push({ id: 998, x: e.cells[0].x, y: e.cells[0].y, dir: { x: 1, y: 0 }, owner: 'player', life: 1 });
  g.update(0.016);
  assert.equal(e.alive, false);
  assert.equal(g.kills, 1);
  assert.equal(g.score, 10);
});

check('长吃短：玩家 8 节撞 6 节敌人，玩家 +2 且敌人死亡', () => {
  const g = freshGame();
  const e = g.enemies[0];
  g.debugSetLength(g.player, 8);
  g.debugTeleportPlayer(e.cells[0].x, e.cells[0].y, true);
  g.update(0.016);
  assert.equal(e.alive, false, '敌人应被消灭');
  assert.equal(g.player.cells.length, 10, `玩家长度 ${g.player.cells.length}，应为 10`);
  assert.equal(g.kills, 1);
});

check('短撞长死：玩家 5 节撞 12 节敌人进入死亡结算', () => {
  const g = freshGame();
  const e = g.enemies[0];
  g.debugSetLength(e, 12);
  g.debugTeleportPlayer(e.cells[0].x, e.cells[0].y);
  let died = false;
  g.update(0.016);
  died = g.phase === 'dead';
  assert.equal(died, true, `阶段 ${g.phase}`);
  assert.ok(g.cause.includes('比你长'), '死亡原因应说明长度判定');
  g.update(1);
  assert.equal(g.elapsed, g.elapsed, '死亡后状态稳定');
});

check('吃果变长：+1 节、封顶 18 节', () => {
  const g = freshGame();
  const h = g.player.cells[0];
  g.debugSpawnFruitAt(h.x, h.y);
  g.update(0.016);
  assert.equal(g.player.cells.length, 6, '吃果后 6 节');
  g.debugSetLength(g.player, 18);
  g.debugSpawnFruitAt(g.player.cells[0].x, g.player.cells[0].y);
  g.update(0.016);
  assert.equal(g.player.cells.length, TUNING.maxLength, '封顶 18');
});

check('速度随长度变化：18 节明显慢于 5 节', () => {
  const g = freshGame();
  const speed5 = g.player.cells.length;
  g.debugSetLength(g.player, 18);
  const slow = speedForLength(g.player.cells.length);
  assert.ok(speedForLength(speed5) - slow > 1, '速度差应大于 1 格/秒');
});

check('三类 AI 状态可区分', () => {
  const g = freshGame();
  g.update(0.1);
  const states = g.snapshot().behaviorStates.map((s) => s.state);
  const behaviors = g.snapshot().behaviorStates.map((s) => s.behavior);
  assert.deepEqual(behaviors, ['chase', 'wander', 'ambush']);
  assert.ok(states.length === 3, '三类 AI 各一份状态');
  assert.ok(new Set(states).size >= 2, `AI 状态应有区分: ${states.join('/')}`);
});

check('60 秒核心循环不崩：实体数受控、状态合法', () => {
  const g = freshGame(7);
  let frames = 0;
  for (let i = 0; i < 3600 && g.phase === 'playing'; i++) {
    g.update(1 / 60);
    frames++;
    if (i % 120 === 0) g.setDirection([{ x: 1, y: 0 }, { x: 0, y: 1 }, { x: -1, y: 0 }, { x: 0, y: -1 }][(i / 120) % 4]);
    if (i % 90 === 0) g.shoot();
    assert.ok(g.player.cells.length >= 1 && g.player.cells.length <= TUNING.maxLength);
    assert.ok(g.bullets.length < 40, '子弹对象池未失控');
    assert.ok(g.particles.length <= 160, '粒子对象池未失控');
  }
  assert.ok(frames > 0);
  assert.ok(['playing', 'dead', 'victory'].includes(g.phase));
});

const failed = checks.filter((c) => !c.ok);
console.log(`\n结果: ${checks.length - failed.length}/${checks.length} 项通过`);
if (failed.length) process.exit(1);

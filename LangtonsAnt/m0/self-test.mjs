/*
 * 兰顿蚂蚁 M0 — 引擎自测（Node 直接跑，无依赖）
 * 用法：node self-test.mjs
 */

import assert from 'node:assert/strict';
import { createGame, stepGame, undoGame, predictPaths, detectHighway, setAntInterval, DIRS } from './src/engine.js';
import { checkGoal, computeStars, LEVEL_GOALS } from './src/levels.js';

let pass = 0;
function ok(name) { pass++; console.log('  ✅ ' + name); }

// 1. 经典规则手算：白格右转翻黑、前进；初始 (0,0) 朝北(dir=3)，第一步后到 (1,0) 朝东(dir=0)
{
  const g = createGame(0, undefined, 1);
  assert.equal(g.colors.size, 0, '初始盘必须纯白');
  assert.equal(g.ants.length, 1, '单蚂蚁');
  assert.deepEqual({ x: g.ants[0].x, y: g.ants[0].y, dir: g.ants[0].dir }, { x: 0, y: 0, dir: 3 });
  stepGame(g);
  assert.deepEqual({ x: g.ants[0].x, y: g.ants[0].y, dir: g.ants[0].dir }, { x: 1, y: 0, dir: 0 });
  assert.equal(g.colors.get('0,0'), 1, '起步格翻黑');
  stepGame(g); stepGame(g); stepGame(g);
  assert.deepEqual({ x: g.ants[0].x, y: g.ants[0].y, dir: g.ants[0].dir }, { x: 0, y: 0, dir: 3 });
  ok('经典规则手算前 4 步（纯白起步、白右黑左、翻色前进）');
}

// 2. 确定性：同种子跑 500 步结果一致
{
  const a = createGame(0), b = createGame(0);
  for (let i = 0; i < 500; i++) { stepGame(a); stepGame(b); }
  assert.deepEqual(a.ants, b.ants);
  assert.equal(a.colors.size, b.colors.size);
  assert.deepEqual([...a.colors.entries()].sort(), [...b.colors.entries()].sort());
  ok('确定性：同种子同规则，演化逐字节一致');
}

// 3. 倒带可逆：单蚂蚁 + 多蚂蚁都完整回退（含位置/朝向/颜色/糖粒/得分）
{
  const g = createGame(0);
  for (let i = 0; i < 500; i++) stepGame(g);
  const snap = () => JSON.stringify({
    ants: g.ants, colors: [...g.colors.entries()].sort(), step: g.step,
    score: g.score, collected: g.collected, candies: g.candies,
    paths: g.paths.map(p => p.length),
  });
  const before = snap();
  stepGame(g); undoGame(g);
  assert.equal(snap(), before, '单蚂蚁倒带必须完全可逆');
  ok('倒带：单蚂蚁完整可逆');

  const m = createGame(2, undefined, 5);
  for (let i = 0; i < 800; i++) stepGame(m);
  const msnap = () => JSON.stringify({ ants: m.ants, colors: [...m.colors.entries()].sort(), step: m.step, paths: m.paths.map(p => p.length) });
  const mb = msnap();
  stepGame(m); undoGame(m);
  assert.equal(msnap(), mb, '多蚂蚁倒带必须完全可逆');
  ok('倒带：多蚂蚁（5 只）完整可逆');
}

// 4. 预测不污染真实状态
{
  const g = createGame(0);
  for (let i = 0; i < 200; i++) stepGame(g);
  const before = JSON.stringify({ ants: g.ants, colors: [...g.colors.entries()].sort(), step: g.step });
  const paths = predictPaths(g, 160);
  assert.equal(paths.length, g.ants.length, '预测覆盖每只蚂蚁');
  assert.equal(paths[0].length > 1, true);
  assert.equal(JSON.stringify({ ants: g.ants, colors: [...g.colors.entries()].sort(), step: g.step }), before);
  ok('预测幽灵线不污染真实演化');
}

// 5. 高速公路：经典蚂蚁从纯白盘出发，会涌现 104 步周期高速
{
  const g = createGame(1); // win:'highway'
  let fired = -1;
  for (let i = 0; i < 20000; i++) {
    stepGame(g);
    if (g.lastEvent && g.lastEvent.includes('高速公路')) { fired = g.step; break; }
  }
  assert.ok(fired > 0, '必须能触发高速公路');
  assert.ok(fired >= 5000 && fired <= 15000, `高速触发步数应在 5000~15000，实际 ${fired}`);
  ok(`高速公路涌现：第 ${fired} 步触发（纯对角 104 步周期判据）`);

  // 高速公路检测后演化不应中断（蚂蚁沿高速无限延伸）
  stepGame(g);
  assert.equal(g.phase, 'playing', '检测到高速后不应停止演化');
  ok('高速公路触发后继续无限演化（不中断）');
}

// 6. 规则不变性：多蚂蚁仍严格用同一条经典规则（白右黑左）
{
  const g = createGame(0);
  const single = createGame(0);
  const multi = createGame(0, undefined, 2);
  for (let i = 0; i < 300; i++) { stepGame(single); stepGame(multi); }
  // 多蚂蚁第1只的前若干步，在没撞到另一只之前应和单蚂蚁一致（早期相距远）
  assert.equal(multi.rule.join(''), 'RL', '规则串必须保持 RL');
  assert.equal(g.rule.join(''), 'RL');
  ok('规则不变性：多蚂蚁共用同一套 RL 经典规则，无私货');

  // 多蚂蚁起点错开、朝向打散，破对称死循环（演化规则仍不变）
  for (const n of [2, 3, 5]) {
    const ants = createGame(0, undefined, n).ants;
    const positions = new Set(ants.map(a => `${a.x},${a.y}`));
    assert.equal(positions.size, n, `${n} 蚁起点必须互不相同`);
  }
  ok('多蚂蚁起点错开、朝向打散（破对称死循环）');
}

// 7. 糖粒收集：吃到加分、吃光自动补撒、补撒不污染预测克隆、倒带可退
{
  const g = createGame(0, undefined, 1, true);
  assert.ok(g.candies.length > 0, '开局应有糖粒');
  const target = g.level.candyCount;

  // 经典首步：在(0,0)朝北(3)，白格右转成东(0)，落到(1,0)。把糖放那，验证吃到
  g.candies = [{ x: 1, y: 0 }];
  const scoreBefore = g.score;
  stepGame(g);
  assert.equal(g.collected, 1, '踩到糖应 +1');
  assert.ok(g.score > scoreBefore, '吃到糖应加分');
  ok('糖粒收集：踩到即收、加分');

  // 吃光后自动补撒到目标数量
  assert.equal(g.candies.length, target, '吃光后自动补撒回目标数量');
  ok(`糖粒自动补撒：吃光后回到 ${target} 颗`);

  // 预测克隆不污染真实局（含补撒逻辑）
  const snapBefore = JSON.stringify({ step: g.step, collected: g.collected, candies: g.candies, score: g.score });
  predictPaths(g, 300);
  assert.equal(JSON.stringify({ step: g.step, collected: g.collected, candies: g.candies, score: g.score }), snapBefore,
    '预测克隆不得改动真实糖粒/得分');
  ok('糖粒补撒不污染预测克隆（无状态哈希）');

  // 倒带能退回补撒与吃货
  const g2 = createGame(0, undefined, 1, true);
  g2.candies = [{ x: 1, y: 0 }];
  const s2 = JSON.stringify({ step: g2.step, collected: g2.collected, score: g2.score, candies: g2.candies });
  stepGame(g2); undoGame(g2);
  assert.equal(JSON.stringify({ step: g2.step, collected: g2.collected, score: g2.score, candies: g2.candies }), s2,
    '倒带应完整退回糖粒与得分');
  ok('糖粒倒带：完整退回（含补撒）');
}

// 8. 关卡系统：目标判定 / 星级 / 定义完整（不改演化规则）
{
  assert.equal(LEVEL_GOALS.length, 5, '应有 5 关');
  // 步数关
  const g = createGame(0);
  let gs = checkGoal(g, 0);
  assert.equal(gs.done, false);
  for (let i = 0; i < 1000; i++) stepGame(g);
  gs = checkGoal(g, 0);
  assert.equal(gs.done, true, '步数达标应完成');
  ok('关卡目标：步数关达标判定');

  // 收集关
  const gc = createGame(4, undefined, 3, true);
  gc.collected = 5;
  assert.equal(checkGoal(gc, 4).done, true, '收糖达标应完成');
  ok('关卡目标：收集关达标判定');

  // 星级：无干预+3糖=3星，有干预降星
  const gsGame = createGame(0, undefined, 1, true);
  gsGame.collected = 3;
  assert.equal(computeStars(gsGame), 3);
  gsGame.interventions = 1;
  assert.equal(computeStars(gsGame), 1);
  ok('关卡星级：无干预+3糖=3星，干预降为1星');
}

// 9. 个体节奏：调度层改时机，不改演化规则（白右黑左照旧）
{
  const sync = createGame(0, undefined, 2, false);
  const async = createGame(0, undefined, 2, false);
  assert.equal(async.ants.every(a => a.interval === 1), true, '默认节奏全 1×（同步）');
  setAntInterval(async, 1, 2);  // 2 蚁改成每 2 拍动一步
  for (let i = 0; i < 400; i++) { stepGame(sync); stepGame(async); }
  assert.notDeepEqual(sync.ants, async.ants, '异步节奏应产生不同的蚂蚁位置');
  assert.equal(sync.step, async.step, '全局拍数一致（节奏只调度，不改总拍数）');
  assert.equal(async.rule.join(''), 'RL', '规则串仍是 RL，未掺私货');
  ok('个体节奏：异步调度产生不同图案，规则不变');

  // 异步下倒带完整可逆（含位置/朝向/颜色/糖粒/得分）
  const snap = () => JSON.stringify({
    ants: async.ants, colors: [...async.colors.entries()].sort(), step: async.step,
    score: async.score, collected: async.collected, paths: async.paths.map(p => p.length),
  });
  const before = snap();
  stepGame(async); undoGame(async);
  assert.equal(snap(), before, '异步节奏下倒带必须完全可逆');
  ok('个体节奏：异步下倒带完整可逆');

  // 预测克隆带上节奏配置，不污染真实局
  const beforePredict = snap();
  predictPaths(async, 200);
  assert.equal(snap(), beforePredict, '预测不得改动真实局');
  ok('个体节奏：预测克隆不污染真实局');
}

console.log(`\n全部通过：${pass} 项`);

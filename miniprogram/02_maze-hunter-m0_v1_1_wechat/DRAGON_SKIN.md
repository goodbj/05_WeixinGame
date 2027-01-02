# 龙皮肤系统 · 换肤指南

龙的绘制已抽成**可替换皮肤**，换肤不碰玩法（移动/碰撞/AI/关卡一律不动）。

## 一、皮肤接口

一个皮肤对象提供三个绘制函数：

```js
{
  head(ctx, size, color, accent, alpha, showMouth, shootFlash, isEnemy, whiteLevel),
  segment(ctx, size, color, accent, alpha, whiteLevel),
  tail(ctx, tailEnd, backX, backY, tailBase, color, alpha, phase, whiteLevel)
}
```

前 5/6 个参数是基础接口；`shootFlash`、`isEnemy`、`whiteLevel`、`phase` 是给细化皮肤的可选补充，旧皮肤忽略即可。
- `shootFlash`：吐弹张嘴进度 0~1（`head` 用）。
- `isEnemy`：是否敌龙（`head` 区分金角/粉鳍；白龙细化皮肤遇到敌龙会退回经典画法）。
- `whiteLevel`：白龙尸体/断尾残影的灰化亮度（0~1，活体为 1；白龙细化皮肤用它把整套配色一起压暗）。
- `phase`：尾部摆动相位（跟随末节 `time*4 + (n-1)*0.8`；`phase` 可直接驱动尾鳍尖左右轻摆）。

**坐标约定（关键）**：
- `head` / `segment`：调用前已 `translate` 到该节中心、`rotate` 使**局部 -Y 指向前进方向**。
  - 画头时，嘴/眼/高光都朝 **-Y** 方向摆（经典皮肤把龙嘴画在 `-size*0.92` 处）。
- `tail`：收世界坐标的尾端 `tailEnd{x,y}` 与背离方向 `backX/backY`、`tailBase` 长度；活体传入的 `tailEnd` 已带末节摆动偏移。
- 白龙细化版（`pearl`）的尾巴收紧到末节一格内：整枚三叉尾鳍以末节中心为圆心旋转，最宽/最长都不超过 `CELL`；
  白龙活体、白龙尸体和白龙断尾残影都会把末节圆球让给尾鳍（不再额外垫圆球）。
- `color` / `accent`：该龙的主题色/高光色；`alpha`：透明度（无敌闪烁/尸体渐隐已算好传入）。
- `showMouth`：是否画龙嘴（预警/实走/尸体都传 `true`；可忽略）。

**注意**：绘制完发光效果后，记得调 `clearShadow(ctx)` 清阴影，别把红晕漏给后续元素（真机 JSCore 坑）。

## 二、换肤调用

入口在游戏内部 IIFE 里，已暴露到测试钩子 `window.__mazeTest`：

```js
// 注册并切换到新皮肤
__mazeTest.setDragonSkin('mine', {
  head(ctx, size, color, accent, alpha, showMouth, shootFlash, isEnemy, whiteLevel) { /* 你的画法 */ },
  segment(ctx, size, color, accent, alpha, whiteLevel) { /* 你的画法 */ },
  tail(ctx, e, bx, by, base, color, alpha, phase, whiteLevel) { /* 你的画法 */ }
});

// 切回默认白龙细化版
__mazeTest.setDragonSkin('pearl');

// 切到旧版经典皮肤（切过去之后，玩家和红黄绿敌龙全都回到经典画法）
__mazeTest.setDragonSkin('classic');
```

`setDragonSkin(name, skin)` 返回 `true/false`；缺任一方法的皮肤会被拒绝（不破坏当前皮肤）。
注册表 `__mazeTest.DRAGON_SKINS` 可查所有已注册皮肤。

**默认 pearl 下的自动分工**（`dragonSkinFor(isEnemy)`，构建时内联）：

| 谁 | 走哪套皮肤 |
|---|---|
| 玩家（`kind === 'player'`） | `pearl` 白龙 |
| NPC（`hunter` / `drifter` / `ambusher`，即 `kind !== 'player'`） | `npc` 赤鳍邪蛟 |
| 显式 `setDragonSkin('classic')` 之后 | 全员 `classic` |
| 显式切到自定义皮肤之后 | 全员自定义皮肤 |

尸体（`drawCorpse`）和断尾残影（`drawTailGhosts`）记录 `isEnemy`，按同一张表分流，
所以敌方灰化后仍是赤鳍邪蛟的轮廓，不会串回白龙。

## 三、正式换肤怎么落地（二选一）

1. **临时验证**：开发者工具控制台调 `__mazeTest.setDragonSkin(...)`，立刻见效，刷新还原。
2. **永久换肤**：在 `scripts/build-wechat-v1_1.js` 的 4f 补丁里，仿照 `CLASSIC_DRAGON_SKIN` 加一个皮肤对象，
   然后在构建脚本里调 `setDragonSkin('新名字', 你的对象)`（或直接把 `activeDragonSkin` 默认指向它），
   跑 `node scripts/build-wechat-v1_1.js` 重建 `game.js`。

## 四、当前皮肤与模板

- **默认 `pearl`（白龙细化版）**：源码在 `scripts/pearl-dragon.js`，构建时内联为 `PEARL_DRAGON_SKIN`，
  `activeDragonSkin` 默认指向它。白龙活体用大眼、眉形眼线、鼻吻/虎牙、吐弹张嘴、青蓝弧纹金菱点和一格内的三叉尾鳍。
  它的 `head` 在 `isEnemy` 或非白色时内部退回 `CLASSIC_DRAGON_SKIN`（见 `pearl-dragon.js` 的 `if (isEnemy || !light)`）；
  但默认分工下敌方根本轮不到 pearl，走的是 `npc`。
- **`npc`（赤鳍邪蛟 · NPC 专用）**：源码在 `scripts/npc-dragon.js`，构建时内联为 `NPC_DRAGON_SKIN`。
  上挑怒眉、金色竖瞳、咧嘴长獠牙、后掠双粉鳍；龙身是圆润珠节加焰纹（不带黑甲和侧刺）；
  龙尾是一格内的三叉短尾刃加亮色尾芯，尾根自带半颗珠。
  按 `color` 查 `#ff5d73` / `#ffcf5a` / `#5ce08a` 三套配色，保持红更长、黄等长、绿更短的长度关系；
  尸体/残影传进来的 `rgb(...)` 灰化色走灰色兜底，整套纹样一起变灰。
  尾部 720 个相位实测最远偏移 11.00px ≤ 12px 半格。
- **`classic`（旧版经典皮肤）**：`game.js` 中 `CLASSIC_DRAGON_SKIN`（椭圆头+额头高光+复眼+龙嘴凹陷+椭圆身段+三叉尾），
  可作写新皮肤的模板。旧皮肤只读取原有 `color/alpha`，白龙会额外收到 `whiteLevel` 让多色鳞纹随灰化变暗。

## 五、末节圆球什么时候让位

`hideTailBeadFor(skin, white)`（构建时内联）决定末节那一格画不画身段圆球：

| 皮肤 | 画不画末节圆球 |
|---|---|
| `npc` 赤鳍邪蛟 | **不画**（尾根自带半颗珠，垫上去会把三叉尾压住） |
| `pearl` 白龙且颜色为白色 | **不画**（完整尾鳍居中压在本格上） |
| `pearl` 白龙但颜色非白 | 画（内部已退回经典画法，经典要那颗球） |
| `classic` / 自定义皮肤 | 画（旧版画法不动） |

活体（`drawCreature`）、尸体（`drawCorpse`）、断尾残影（`drawTailGhosts`）三处都走这个判定。
回归断言在 `tools/smoke-test.js` 的「白龙/NPC 皮肤分工」：3 节龙应只调 1 次 `segment`（垫回去会变 2 次）。

## 六、约束

- 皮肤绘制函数必须是**纯绘制**：不要改游戏状态、不要换坐标变换（translate/rotate/save/restore 由调用方管）。
- 只用 ES2020 语法（禁 `??` / `?.`），真机 JSCore 扛不住新语法。
- 单文件内联，别引外部资源。

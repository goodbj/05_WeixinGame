# 龙皮肤系统 · 换肤指南

龙的绘制已抽成**可替换皮肤**，换肤不碰玩法（移动/碰撞/AI/关卡一律不动）。

## 一、皮肤接口

一个皮肤对象提供三个绘制函数：

```js
{
  head(ctx, size, color, accent, alpha, showMouth),
  segment(ctx, size, color, accent, alpha),
  tail(ctx, tailEnd, backX, backY, tailBase, color, alpha)
}
```

**坐标约定（关键）**：
- `head` / `segment`：调用前已 `translate` 到该节中心、`rotate` 使**局部 -Y 指向前进方向**。
  - 画头时，嘴/眼/高光都朝 **-Y** 方向摆（当前经典皮肤就是把龙嘴画在 `-size*0.92` 处）。
- `tail`：收世界坐标的尾端 `tailEnd{x,y}` 与背离方向 `backX/backY`、`tailBase` 长度。
- `color` / `accent`：该龙的主题色/高光色；`alpha`：透明度（无敌闪烁/尸体渐隐已算好传入）。
- `showMouth`：是否画龙嘴（预警/实走/尸体都传 `true`；可忽略）。

**注意**：绘制完发光效果后，记得调 `clearShadow(ctx)` 清阴影，别把红晕漏给后续元素（真机 JSCore 坑）。

## 二、换肤调用

入口在游戏内部 IIFE 里，已暴露到测试钩子 `window.__mazeTest`：

```js
// 注册并切换到新皮肤
__mazeTest.setDragonSkin('mine', {
  head(ctx, size, color, accent, alpha, showMouth) { /* 你的画法 */ },
  segment(ctx, size, color, accent, alpha) { /* 你的画法 */ },
  tail(ctx, e, bx, by, base, color, alpha) { /* 你的画法 */ }
});

// 切回默认经典皮肤
__mazeTest.setDragonSkin('classic');
```

`setDragonSkin(name, skin)` 返回 `true/false`；缺任一方法的皮肤会被拒绝（不破坏当前皮肤）。
注册表 `__mazeTest.DRAGON_SKINS` 可查所有已注册皮肤。

## 三、正式换肤怎么落地（二选一）

1. **临时验证**：开发者工具控制台调 `__mazeTest.setDragonSkin(...)`，立刻见效，刷新还原。
2. **永久换肤**：在 `scripts/build-wechat-v1_1.js` 的 4f 补丁里，仿照 `CLASSIC_DRAGON_SKIN` 加一个皮肤对象，
   然后在构建脚本里调 `setDragonSkin('新名字', 你的对象)`（或直接把 `activeDragonSkin` 默认指向它），
   跑 `node scripts/build-wechat-v1_1.js` 重建 `game.js`。

## 四、经典皮肤位置

`game.js` 中 `CLASSIC_DRAGON_SKIN` 对象就是当前默认画法（椭圆头+额头高光+复眼+龙嘴凹陷+椭圆身段+三叉尾），
可作为写新皮肤的模板。尸体（`drawCorpse`）也走同一套皮肤，只把颜色换成灰化色，保证换肤后活死同款。

## 五、约束

- 皮肤绘制函数必须是**纯绘制**：不要改游戏状态、不要换坐标变换（translate/rotate/save/restore 由调用方管）。
- 只用 ES2020 语法（禁 `??` / `?.`），真机 JSCore 扛不住新语法。
- 单文件内联，别引外部资源。

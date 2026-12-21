# 迷阵猎手 V1.1 · 微信小游戏（网页版抽 JS 直改）

> **微信小游戏版本：v1.0**（2026-12-22 真机修复 + 内容打磨收口，提审基线）
> 05_01 工位 · 2026-12-21 移植 · 真源只读，产物落本目录。
> 磁盘绝对路径：`E:/AI/orca_workspaces/05_AI2Godot/05_WeixinGame/miniprogram/02_maze-hunter-m0_v1_1_wechat/`

## 一、这版是什么

从 `02_maze-hunter-m0_web/迷阵猎手-网页版V1.1.html`（CloudBase 上跑的那版，1.6M 单文件内联 HTML+Canvas）
**抽出 `<script>` 原样转换**而来。玩法/数值/手感/美术/规则与网页版 V1.1 **100% 一致**：

- 扣命顺序定稿、撤封顶（轮次/命数/头命无上限）、音乐默认关、消尾无免疫、对撞免疫不防子弹
- 龙外形 10 种头尾、虫巢衍生头尾、5 关难度梯度（speedScale 1.0→1.8）、头命库存跨关同步
- 逻辑分辨率固定 312×600，CELL=24，MAP 13×17

**不是** `02_maze-hunter-m0/` 那个老 M0 原型（那版是初始 5 节/75 秒一局/18 节封顶，跟 V1.1 不是一版）。

## 二、目录结构

```
02_maze-hunter-m0_v1_1_wechat/
├── game.js                       # 微信小游戏入口（单文件，1.6M，含 5 首 BGM base64）
├── game.json                     # 小游戏配置（workers 字段已删，用默认值）
├── project.config.json           # 微信开发者工具项目配置（测试号，不碰生产）
├── scripts/
│   └── build-wechat-v1_1.js      # 转换脚本：从网页版真源抽 JS + 微信端适配
└── tools/
    ├── smoke-test.js             # 模拟 wx 环境 boot + 规则自测（7 项）
    └── coord-test.js             # 触摸坐标换算行为测试（8 项）
```

## 三、微信端适配（相对网页版只改这几处）

1. **触摸坐标换算**：`createWechatSurface` 里注入 `toX/toY =
   clientX * canvas.width / windowWidth`（窗口尺寸走 `wx.getWindowInfo`，回退
   `getSystemInfoSync`），4 处触摸回调全部走换算。见 `坑 1`。
2. **存储**：音乐开关/语言原本裸写 `localStorage`，改用已有的 `loadString/saveString`
   （微信端走 `wx.getStorageSync/setStorageSync`，浏览器端走 localStorage）。
3. **音频降级 + BGM 剥离**：微信无 `AudioContext`，`createBgm/createSfx` 的 `ensure()` 返回
   null → 静默降级，不影响玩法。音乐默认关；**微信版产物已剥离 5 首 BGM base64**（真机
   JSCore 解析 1.48MB 单行 base64 会卡在启动，模拟器 V8 无碍），`game.js` 从 1.6MB 瘦到
   177KB。网页版真源仍保留 base64（双击 file:// 能听歌）。将来要换更好听的音乐，走
   `wx.createInnerAudioContext` + 外部音频文件，别再内联 base64。
4. **game.json**：删掉 `workers` 字段（2.32.3 对 `""` 和 `{}` 都挑刺），让微信用默认值。
5. **ES2020 合规**：`grep -nE '\?\?|\?\.' game.js`（排除 base64 行）为空。
6. **指针/触摸双发**：网页版 `createWechatSurface` 的 `wx.onTouchStart` 只调 tap/start
   两套回调，从不调 `pointerDownHandlers`，而 `main.js` 的 `onPointerDown(handleTap)`
   在微信端根本不触发 → 单指只走 `onTouchTap` 一套，**不会开→关/暂→恢复双发**。

## 四、真源与重建

- **真源**：`../02_maze-hunter-m0_web/迷阵猎手-网页版V1.1.html`（只读，禁止改）
- 改玩法 → 改网页版真源 → `node scripts/build-wechat-v1_1.js` 重新抽 JS → 跑 tools 两个测试。
- 本目录 `game.js` 是构建产物，勿手改。

## 五、运行

微信开发者工具 → 导入项目 → 项目目录选本目录 → AppID 选测试号（不碰生产）。
编译设置：关闭 ES6 转 ES5（产物已是 ES2019，基础库 2.32.3 直接跑）。
真机预览：扫码体验版，测摇杆移动、开火、暂停/继续、结算重开、5 关切换。

## 六、验收

```bash
node tools/smoke-test.js   # 8 PASS（含无 performance 真机兼容场景）
node tools/coord-test.js   # 8 PASS
grep -nE '\?\?|\?\.' game.js   # 排除 base64 行后为空
```

### 微信开发者工具真机/模拟器验证（2026-12-21 通过）

- 模拟器：iPhone 12/13（390×844，dpr=3），基础库 2.32.3。
- 画布铺满：主 canvas 物理 1170×2532 铺满窗口；逻辑 312×600 按 scale=3.75 等比居中（ox=0, oy=141），上下留白属正常比例信箱。
- 按钮命中：触摸逆变换实测 `client(287.09,610.52) → 逻辑(230,451)` 精准落入「开始」按钮；开始→游戏正常运行、暂停/开火按钮命中一致。
- **关键修复**：`boot()` 里游离的 `canvas.style.width/height='312px'/'600px'` 在微信端可写，会把主画布强行压成 312×600 CSS px，导致画面只占屏上部、按钮显示与命中错位。已把 style 赋值收进浏览器分支，微信端不再设置。

### 真机预览卡死/报错修复（2026-12-21）

- 现象 1：电脑模拟器正常，手机预览弹出页面卡住进不去。根因=顶层 `const BGM_TRACKS` 内嵌 1.48MB 单行 base64，真机 JSCore 解析超长单行卡死（模拟器 V8 无事）。已剥离 BGM 数据，`game.js` 1.6MB→177KB。
- 现象 2：真机报 `ReferenceError: performance is not defined`（`boot` 里 `performance.now()`）。微信真机 JSCore 无 `performance` 全局（模拟器/Node 有，掩盖了坑）。已加 `nowMs()` 兜底：`typeof performance !== 'undefined'` 时用 `performance.now()`，否则 `Date.now()`；2 处调用点全替换。smoke 测试新增"无 performance 环境 boot 不崩"专测此项。

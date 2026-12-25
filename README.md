# 微信小游戏项目（05_WeixinGame）

> 05 部门微信小游戏开发工位（老泡儿 2026-12-09 拍板剥壳新建，05_01 执行层负责）。
> 剥壳 = 从零独立 Git 仓、独立目录骨架，不嵌套进 `05_AI2Godot_Main` 容器仓。

## 产品定位（老泡儿 2026-12-09 拍板）

> **目标玩家：我妈 + 我儿子，老少皆宜。**
> 核心设计约束：**简单直接**——往后加任何功能都不许把这个"一眼懂、一点玩"的劲儿弄复杂。

## 项目坐标

| 项 | 值 |
|----|----|
| 磁盘路径 | `E:/AI/orca_workspaces/05_AI2Godot/05_WeixinGame` |
| Git 初始化 | `main` 分支（本地），远端待 05_00 / 老泡儿拍板是否推 GitHub |
| 技术选型 | **原生微信小游戏 JS** |
| 微信开发者工具 | 已装 E 盘：`E:/AI/WeChatDevTools/app` |

## 目录结构（2026-12-18 整理）

```
05_WeixinGame/
├── README.md              ← 本文件（项目总纲 / 路标）
├── miniprogram/           ← 微信小游戏（一个项目一个文件夹，命名「序号_项目名」）
│   ├── 01_LangtonsAnt/    ← 兰顿蚂蚁 M0（网页版 + 微信小游戏版）
│   │   └── m0/
│   │       ├── index.html   网页版入口
│   │       ├── src/         ESM 模块（双端适配 platform.js）
│   │       ├── wechat/      微信版构建产物（game.js / game.json / project.config.json）
│   │       └── scripts/build-wechat.js  微信单文件构建脚本
│   ├── 02_maze-hunter-m0/ ← 蛟龙大战 M0（原生 Canvas + TypeScript）
│   │   ├── src/           TS 源码
│   │   ├── browser/       浏览器演示
│   │   ├── game/          微信版（game.js / game.json）
│   │   └── scripts/       构建与自测
│   └── 03_multiplication-king/  ← 乘法格斗王·西部枪战 微信小游戏版
│       ├── game.js        纯 Canvas 微信小游戏主文件
│       ├── game.json      横屏配置
│       ├── project.config.json  测试号配置
│       └── verify.cjs     模拟运行时自测脚本
├── assets/                ← 全局共享资源（图片/音频/字体，压缩后入包）
├── docs/                  ← 立项、调研、开发日志、验收文档
└── tools/                 ← 公共构建/压缩/校验脚本
```

## 线上部署（腾讯云 CloudBase 静态托管）

环境 ID：`central-tarsier-d0f203jsb0a65553`（ap-shanghai，体验版，至 2027-06）
自定义域名：`http://cloudbase.youpick.top`（仅 HTTP）

| 项目 | 链接 |
|------|------|
| 兰顿蚂蚁网页版 | http://cloudbase.youpick.top/langtons-ant/ |
| 兰顿蚂蚁微信版 game.js | http://cloudbase.youpick.top/langtons-ant-wechat/game.js |
| 乘法格斗王微信版 | http://cloudbase.youpick.top/multiplication-king-wechat/ |

> 上传用 `E:/AI/tools/cloudbase-cli/node_modules/.bin/tcb.cmd`（CLI 3.10.1），`$env:XDG_CONFIG_HOME='E:/AI/tools/cloudbase-cli/config'` 绕开 C 盘；子路径隔离，根目录禁区多部门共用别覆盖。

## 开工路线（微信小游戏全流程）

1. **资质账号**：微信公众平台注册小游戏主体（建议企业主体），拿 AppID；软著 / 自审自查 / 版号（内购） / 备案同步筹备。
2. **工具环境**：微信开发者工具登录；VS Code + Git。
3. **开发调试**：核心玩法 + UI + 微信 API（登录/分享/排行榜/支付）；模拟器 + 真机调试，盯内存和发热。
4. **性能与包体**：资源压缩、代码混淆、加载速度优化。
5. **体验测试**：上传体验版，二维码邀请测试，收反馈迭代。
6. **提审发布**：完善游戏信息，提交审核（1~7 工作日），通过后发布。
7. **上线运维**：后台数据监控 + 版本迭代。

## 当前状态（2026-12-18）

- 2026-12-09：剥壳新建完成，原生小游戏 demo「颜色吸附」可跑（模拟器 + 真机预览），技术选型原生 JS。
- 2026-12-10：Issue #410 蛟龙大战 M0 原型从容器仓迁入本仓，自测 17/17 通过。
- 2026-12-18：Issue #439 兰顿蚂蚁 M0 完成每日挑战/分享卡/图鉴/个体节奏 + 微信双端版，self-test 19/19，双端上云。
- 2026-12-18：乘法格斗王变形为原生微信小游戏（`wx.createCanvas` 纯 Canvas），340 帧模拟运行 + 触摸命中验证通过，上云。
- 2026-12-18：目录整理——三个项目按「序号_项目名」归到 `miniprogram/` 下，一个项目一个文件夹，互不覆盖。
- 待办：微信真机预览、正式 AppID 与上架——报老泡儿/05_00 拍板再动。

## 维护纪律

- **一个项目一个文件夹**：新项目在 `miniprogram/` 下新建「序号_项目名」，不混放、不嵌套、不直接丢根目录。
- **一个项目一份配置**：每个项目自带 game.js / game.json / project.config.json；共用资源放 `assets/`，不塞进项目私有目录。
- **提交前**：`scan_secrets.py` 过一遍；提交带 Issue 号（A 级）；别碰 `miniprogram/` 以外其它项目的改动。
- **★ 铁律（老泡儿 2026-12-24 拍板）：只要是微信小游戏 / 微信小程序，必须加「分享给朋友」+「分享到朋友圈」**。初始化就写死，缺了转发按钮是灰的、堵死裂变拉新：
  ```javascript
  wx.showShareMenu({ withShareTicket: true, menus: ['shareAppMessage', 'shareTimeline'] });
  wx.onShareAppMessage(function () { return { title: '…', imageUrl: '本地分享图', query: '' }; });
  wx.onShareTimeline(function () { return { title: '…', imageUrl: '本地分享图', query: '' }; });
  ```
  `menus` 参数是关键（只传 `withShareTicket` 照样灰）；分享图放项目内且确认 `packOptions.ignore` 没排除；验收必查真机右上角转发按钮可点。教训出处：乘法格斗王 1.0.5 上线转发灰色（Issue #489）。
- **★ 横屏游戏发朋友圈，必须显式给 `imagePreviewUrl`（竖版 9:16）**。微信「小游戏预览模式」默认拿**当前游戏画面截图**当预览图，横屏 16:9 塞进竖屏预览容器会被拉成麻花（2026-12-26 老泡儿真机实撞，见 Issue #489）：
  ```javascript
  wx.onShareTimeline(function () {
    return {
      title: '…',
      imageUrl: 'promo_assets/share_1x1_600x600.jpg',        // 朋友圈卡片按 1:1 展示，别用 5:4
      imagePreviewUrl: 'promo_assets/vertical_1_720x1280.jpg', // 基础库 2.14.3+，盖掉默认截图
      query: ''
    };
  });
  ```
  验收：手机发一条朋友圈 → 点开进「预览模式」→ 顶部标题、底部「前往小游戏」之间应是竖版海报，**不得是拉伸变形的游戏截图**。

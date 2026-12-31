# 蛟龙大战 V1.1 · 微信小游戏（网页版抽 JS 直改）

> **微信小游戏版本：V1.2**（2026-12-24 定版：计数/补位/绕墙/格子属性/多目标搜索/胜利期自由活动/按钮化交互/狂暴速度/出生朝向全链路收口；下一阶段启动网络版开发）
> **V1.2 相对 v1.0 的变更**：拆掉站桩自尽龙旁路让所有死亡统一减 `enemiesRemaining`；补位上限挂 `min(enemiesOnField, enemiesRemaining)`、HUD 统一读计数器，场上常驻 `enemiesOnField=3`；追尾改每 NPC 独立倒计时（10/20/0.5）、红龙不参与；绕墙超 `ringMaxCells=30` 强制转内格并清零，边格/内格改由 `Maze.edge`/`isEdge` 固有属性判定，与地图尺寸脱钩；加多目标搜索层 `getPlayers()`/`getBeacons()`/`nearestPlayer()`/`nearestBeacon()`/`targetSearchRange`（网络版多玩家预留）；`victory_delay` 期间玩家自由活动；取消所有「点屏幕任意处推进」，全改按钮；狂暴倍率 `rageSpeedMul=1.95`（1/2 节超弹、3 节及以上慢于弹）；出生预警龙头与落地首步统一：首格真正迈入下一格才解锁 AI。
> 05_01 工位 · 2026-12-21 移植 · 真源只读，产物落本目录。
> **UI 改版（2026-12-22，待真机验收）**：「深空水晶舱」视觉体系——顶栏标题居中、得分最左加宽(容 20000 五位数)、声音/语言/开始暂停与命头重排、提示文字挪底栏摇杆上方、开始/暂停/过关/阵亡全改水晶框（矢量图标无 emoji）、星果水晶棱面体、墙块浮雕与路墙明暗对比。
> **迷宫规则重设计 V5（2026-12-22，待真机验收）**：取消 2 格宽双通路预留，先定死端骨架（每关随机 **1~2 个死端**；形态 60% 两砖通道 / 35% 三砖块 / 10% 一砖块，三档合计 105% 按归一化落地），再按老泡儿三段顺序补空场——**4xN 用 1x2 / 2x2 / 2xN 砖随机补 → 3xN 用 1x1 / 1x2 / 1xN 砖排列补 → 2xN 用 1x1 / 1x2 / 1xN 砖排列补**，双排格占比按每关随机线（10%~30%，由 seed 确定）收手，剩下的就是有意保留的双通道；每步都守住禁 3xN 空场（任意 3x3 全空块都不允许）、禁中字形、通道不过长（连续 1 格窄通道 ≤3、单线路宽通道 ≤4，防两面夹击）、全连通；四周边路纳入全图判定（屏幕外当墙），边路本身禁放砖。100 seed 0 违规，死端 1 个 60 关 / 2 个 40 关，双排格占比均值 19.8%（最高 30% 内）、墙量均 69、单局 ~85ms。另加图10「红框禁墙」后处理：2x2 里出现 3 空 1 墙的孤砖直接拆掉（守住 0 个 3x3 空场、死端 1~2、双排不超本关目标、全连通），减少死端入口前拐不进去的短墙。再加长窄走廊保险丝：两侧夹墙的 1 格窄走廊连续超过 7 格时，从中段拆一块内圈墙变通路，让分段都 <7（图11 那种竖 4 格算 4 格、不超不动；拆墙同步守住全连通/死端 1~2/0 个 3x3 空场/双排目标/禁中字形/窄通道≤3/单线路≤4）。另加相邻拐角连串 ≤2：拐角格（空且恰有两个垂直空邻）正交相邻的最长连通块最多 2 个，掐掉连 3/连 4 的连续拐角（100 seed 从 3 关超标降到 0）。死端只建 2 格/3 格（60% 两砖通道 / 40% 三砖块），补砖阶段同步禁"放完产生孤空死端"，从源头杜绝图12 那种孤零零 1 格死端（100 seed 孤空死端 0）；后处理 fixLoneOpen 留作保险丝。**死端入口岔口化修复（2026-12-22）**：老泡儿图15 指出光消孤空死端不够——死端尽头 S 的唯一空邻 A 若有 ≥3 出口，S 就孤零零挂在岔口上，玩家沿通道来时拐不进去打头。新增 `deadJunction(g)` 统计这类死端（入口出口数 ≥3），`fixDeadJunction(g)` 在 A 的多余出口补砖、让 A 只剩 S+来路两出口，补砖同步守住全连通/死端 1~2/0 个 3x3 空场/双排目标/禁中字形/窄通道≤3/单线路≤4/拐角≤2/无孤空死端；候选选择偏好 `dj` 最低，最终后处理补跑一轮（图10 拆孤砖、长窄走廊拆墙会造出新岔口）。100 seed 入口出口数分布从 `{2:21,3:86,4:28}`（岔口化 114/135，85%）改成 `{2:119,3:7,4:3}`（岔口化 10/129，约 8%），孤空死端仍 0。修复中发现候选筛选若只看 `dj` 会把双排超标图选上（seed 2 达 17.1%），加了 `dbl<=目标+0.005` 硬门槛 + 兜底选双排最低的候选；图10 拆孤砖漏校验拐角链（seed 10 连 3），补上 `maxCornerChain<=2` 后 smoke 20/20 全绿。**2 格死端做主力（2026-12-22 定稿）**：老泡儿实测指出 1 格死端 0% 但 2 格也才 13%、3 格 51% 偏高；根因是 `deadJunction` 把「2 格通道尽头挂岔口」误判成病灶（那恰恰是完美 2 格死端），`fixDeadJunction` 一直在补砖把 2 格拉长。改法：`deadJunction` 只统计孤空尽头挂岔口（真病灶），新增 `deadLen2` 统计 2 格通道尽头挂岔口（完美死端），候选池 16 张按 `d2` 多的优先挑、骨架抽形态权重 60/40→75/25 偏向两砖通道。100 seed 实测通路长度分布从 `{2:13,3:51,4:38,5+:18}` 变成 `{2:135,3:7}`（2 格占 95%、含 2 格死端 98/100 张图，3 格以上几乎绝迹），孤空死端仍 0/100，smoke 23/23 全绿。**老泡儿标准图校准（2026-12-22）**：老泡儿发标准2格死端图（红框墙、竖两格通道、尽头三面墙），指出之前按「通路长度」数的 95% 是假2格——尽头紧挨岔口（出口链 `[1,3]/[1,4]`）就是他说的「孤零零一格死角几乎100%」。真标准死端 = 出口链 `[1,2,2]`（尽头→中间格2出口→A格2出口）。重写 `deadJunction` 抓 `[1,3]/[1,4]`、`deadLen2` 只认 `[1,2,2]`，候选池 dj=0 优先再挑 d2 多；30 seed 实测出口链从 `{1-3:102,1-4:33,1-2-3:7}` 变成 `{1-2-2:22,1-2-3:9,1-3:3}`（标准死端 65%、孤零零死角 9%），smoke 23/23 全绿。**手机端整体降维 40%（2026-12-22，老泡儿真机认可定稿）**：构建脚本 4c 段设全局常量 `GAME_TIME_SCALE=0.6`（1.0=电脑原速，调快慢只改这一处），`applyLevel` 的 `mul = GAME_TIME_SCALE * (1 + (round-1)*0.125)`，让移动速度/子弹速度/追人视野概率时长/开火频率/追尾全部 ×0.6（1-1 速度 0.6、子弹 9→5.4 格/秒、开火 2.2~4.2s→3.7~7.0s），玩家与敌人同步放慢、相对难度不变、拐弯反应时间多 40%，轮次每轮 +12.5% 相对增幅保留不封顶。配套 `TUNING.timeScale = 1/mul`，只把难度相关的写死计时按 1/mul 拉长：死路自爆 10→16.7s、卡墙换方向 1.2→2.0s、敌人首次开火 3~5→5~8.3s、开火冷却下限 0.6→1.0s、过关自由活动 5→8.3s、星果基础 30~90s 不动、仍乘 timeScale 全局联动，另叠按玩家节数的间隔倍率 fruitLengthScale：满节 8 节 ×1.6 慢出（1-1 实际 80~240s，压住敌龙跟着吃满变黄龙、保住满屏红龙压迫感）、低于满节越短越勤（7 节 ×0.90、1 节 ×0.35，实际 17.5~52.5s），用于控难度而非换分；吃果后下一颗：玩家 1 节时吃完立刻刷（谁吃都刷），>=2 节严格按对照表 fruitLengthScale 重新计时（2 节 22~66 秒，不再高频），场上仍最多 1 颗；AI 随机换方向 0.6→0.36/秒。**与难度无关的玩家容错保持原样、一秒不加**：死后重生预告 2s、出生预警 3s、复活免疫 1.6s、尸体动画、视觉脉冲与横幅（免得玩家白等变煎熬）。**玩家重生缓冲（2026-12-22）**：死亡有命时不再无缝复活——先 2 秒预告，出生点闪现朝向落地首步的龙头，期间玩家冻结、不参与碰撞、不重复扣命；到期才真复活并给 2 秒防撞免疫，`onRespawn` 音效/横幅也挪到真复活时播。全命没了直接 dead 结算不变。**每次撞死都有死亡音（2026-12-22）**：原来只有最后一条命 death 才响，有命死亡走重生预告全程静音；新增 `onPlayerDeath` 事件——有命死亡在撞的瞬间也播悲凉长音+轻震，2 秒后复活仍播 bonus，最终死亡走 onDeath（if/else 互斥不双响）。**撞头死回退（2026-12-22）**：尸体回退到碰撞前位置时，第二节取碰撞前的第二节（`cells.slice(1)`），不再把探出去的当前头接成第二节弹到头前。**子弹寿命与 NPC 出生朝向（2026-12-22 真机修复）**：原来子弹写死 life=1.6s，1-1 弹速 5.4 格/秒只飞 8.64 格，从上往下打半截没碰墙就凭空消失；改为按地图对角线/当前弹速+0.5s 给足寿命，墙/命中照常拦截。原来 NPC 的 dir/desiredDir 是随机方向、spawnDir 只拷一份，落地后身子朝向有时跟预警头岔劈；出生时把 dir/desiredDir 一并锁成 spawnDir，预警头、落地首步、身体渲染三处完全一致。**死亡音效（2026-12-22）**：短促 0.6s 锯齿换成三段下行 sine 哀鸣（440→220 / 330→110 / 220→55，最长 1.6s），悲凉长音。玩法/数值/按钮热区/五关配色/第5关棋盘格一律未动。
> 磁盘绝对路径：`E:/AI/orca_workspaces/05_AI2Godot/05_WeixinGame/miniprogram/02_maze-hunter-m0_v1_1_wechat/`

## 一、这版是什么

从 `02_maze-hunter-m0_web/蛟龙大战-网页版V1.1.html`（CloudBase 上跑的那版，1.6M 单文件内联 HTML+Canvas）
**抽出 `<script>` 原样转换**而来。玩法/数值/手感/美术/规则与网页版 V1.1 **100% 一致**：

- 扣命顺序定稿、撤封顶（轮次/命数/头命无上限）、音乐默认关、消尾无免疫、对撞免疫不防子弹
- 龙外形 10 种头尾、虫巢衍生头尾、5 关难度梯度（speedScale 1.0→1.8）、头命库存跨关同步
- 逻辑分辨率固定 312×600，CELL=24，单机 MAP 13×17（网络版地图大小/NPC 数量读 `server/net-config.js`，地图大于视口时自动摄像机跟随）

**不是** `02_maze-hunter-m0/` 那个老 M0 原型（那版是初始 5 节/75 秒一局/18 节封顶，跟 V1.1 不是一版）。

## 二、目录结构

```
02_maze-hunter-m0_v1_1_wechat/
├── game.js                       # 微信小游戏入口（单文件构建产物，勿手改）
├── game.json                     # 小游戏配置（含 openDataContext: openDataContext）
├── openDataContext/
│   └── index.js                  # 开放数据域好友榜：拉好友分、排序、画 sharedCanvas（ES5）
├── assets/                       # 包内资源：分享卡面图、首页龙头图、回放配乐 replay-bgm.mp3
├── project.config.json           # 微信开发者工具项目配置（正式 AppID wx9e9af85fa1dd2884，操作前确认环境）
├── 金豆与随机事件-实施计划书.md  # 实施门禁：粉丝数达 1000 人后激活（2026-12-29 覆盖旧门禁，老泡儿已拍板）
├── scripts/
│   └── build-wechat-v1_1.js      # 转换脚本：从网页版真源抽 JS + 微信端适配 + 深空水晶舱 UI
└── tools/
    ├── smoke-test.js             # 模拟 wx 环境 boot + 规则自测（58 项，单机态）
    ├── coord-test.js             # 触摸坐标换算行为测试（13 项，含顶部声音/语言热区）
    ├── local-relay-test.js       # 本地联调服务器回归（34 项，联网态）
    └── dev-net-snapshot-test.js  # 服务端权威快照回归（14 项，联网态）
server/
├── local-relay.js                # 本地权威联调服务器（20Hz tick，零依赖）
└── net-config.js                 # 网络版房间配置：地图大小 / NPC 在场数量 / NPC 总数量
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
   ~180KB（含深空水晶舱 UI）。网页版真源仍保留 base64（双击 file:// 能听歌）。将来要换更好听的音乐，走
   `wx.createInnerAudioContext` + 外部音频文件，别再内联 base64。
4. **game.json**：删掉 `workers` 字段（2.32.3 对 `""` 和 `{}` 都挑刺），让微信用默认值。
5. **ES2020 合规**：`grep -nE '\?\?|\?\.' game.js`（排除 base64 行）为空。
6. **指针/触摸双发**：网页版 `createWechatSurface` 的 `wx.onTouchStart` 只调 tap/start
   两套回调，从不调 `pointerDownHandlers`，而 `main.js` 的 `onPointerDown(handleTap)`
   在微信端根本不触发 → 单指只走 `onTouchTap` 一套，**不会开→关/暂→恢复双发**。
7. **分享卡面图 + 渠道参数（Issue #2）**：`wx.onShareAppMessage` 给 5:4 转发图
   `assets/share-friend-600x480.jpg`，`wx.onShareTimeline` 给 1:1 朋友圈卡片图
   `assets/share-timeline-500x500.jpg`；query 分别带 `from=share&invite=1` /
   `from=timeline&invite=1`，落地时把来源记进存储 `maze-hunter-launch-from` 便于统计。
   两张图由 `python tools/make-share-images.py` 从 `图标_海报_宣传物料/` 现成素材生成，
   落在包内 `assets/`，`project.config.json` 的 `packOptions.ignore` 未排除 assets。
   改分享配置改构建脚本 4y3 段（`wxCommon`）后重跑构建，勿手改 `game.js`。
8. **流量/互动三件套（老泡儿 2026-12-28）**：都走构建脚本 4y3 段 `wxCommon` 注入，勿手改 `game.js`。
   - **游戏圈入口**：首页左下角原生绿色 `wx.createGameClubButton`（56 CSS px，按窗口居中比例摆位），
     进局 / 开弹层自动 `hide`、回首页 `show`；`__mazeWechatTick` 每帧同步显隐，无 API 静默降级。
   - **隐私授权**：启动 `wx.getPrivacySetting` 查状态；点「开始游戏」手势内 `wx.requirePrivacyAuthorize`
     （同意/拒绝都不拦着玩，同会话只问一次）；首页右下「隐私保护指引」小字：待授权时先申请，
     已授权后 `wx.openPrivacyContract` 打开协议。
   - **对局回放分享**：`wx.getGameRecorder`（开局自动 `start`、暂停 `pause`、继续 `resume`、回首页 `abort`、
     结算 `stop`），录像 ≥2 秒后在结算页显示原生 `wx.createGameRecorderShareButton`「分享回放」按钮：
     `bgm=assets/replay-bgm.mp3`（60s 循环配乐，包内文件）、`timeRange` 截最后 ≤60s、`query=from=replay`、
     `title.template=default.score` 带最高分；无 API / 未支持帧录制时静默降级。
   - **开放数据域好友榜**：`game.json` 配 `"openDataContext": "openDataContext"`，`openDataContext/index.js`
     用 `wx.getFriendCloudStorage` 拉好友 `maze_hunter_score` 按分降序画到 `sharedCanvas`；
     主域 `drawFriendsPanel` 定 2 倍稿 472×520、打开面板 `postMessage({type:'show',lang})` 每帧 `drawImage` 上屏；
     主域在最高分变化时 `wx.setUserCloudStorage` 上报（值必须是字符串）。
     微信文档：`wx.getFriendCloudStorage` 需要用户授权 `scope.WxFriendInteraction`（使用你的微信朋友信息）——
     点首页「好友榜」时在点击手势里先 `wx.authorize({ scope: 'scope.WxFriendInteraction' })`，允许才开面板，拒绝弹提示（`friendsNeedAuth`）；
     好友榜只列「玩过并上报过分数」的微信好友，没有好友数据时显示空态「还没有好友数据」，调用失败才显示「好友榜暂时不可用」。
   - **小体验**：局内 `wx.setKeepScreenOn(true)`（回首页关）、扣命 `wx.vibrateShort({type:'medium'})`、
     热启动 `wx.onShow(res)` 读 query 记分享来源 `maze-hunter-launch-from`。
9. **分享复活已下线（老泡儿 2026-12-29 选 C）**：微信小游戏运营规范 2.5.1 禁止「分享换奖励」，原「分享复活」入口违规，
   整条下线。阵亡页不再有续命入口，只保留「下一关/再来一局」+「返回首页」+ 新增合规「分享我的成就」：
   点它 `wx.shareAppMessage` 拉起转发（`title` 报关卡、`imageUrl` 用 5:4 卡面、`query=from=share&invite=1`），
   **不承诺任何奖励、不复活、不红点**，纯成就炫耀。看广告续命代码（`__mazeAd` + `MAZE_REVIVE_BY_AD=false` + 空 `AD_UNIT_ID`）
   原样保留在 wxCommon，流量主开通后回填 `AD_UNIT_ID` 并置 `MAZE_REVIVE_BY_AD = true` 即切回。
   `reviveReady`/`reviveReadyTip` 两个分享复活专属文案已清空。构建脚本 4y4 段做替换，勿手改 `game.js`。
10. **订阅消息（老泡儿 2026-12-28）**：MP 后台「功能 → 订阅消息」已添加一次性模板 **「版本更新提醒」**
    （`priTmplId = U7IDMYTysDtvHHNhcpGevAb1F3HBcReHtf4ae4blsYE`，原随手加的「排名下降提醒」已删）。
    模板字段：`character_string1` 版本号 / `thing7` 更新内容 / `date3` 更新日期 / `time4` 更新时间 / `thing5` 温馨提示。
    - 客户端：首页最高分卡片下方「新版本提醒」铃铛胶囊（仅微信且模板 ID 非空时显示；已订阅后变青色「已订阅更新」），
      点击在用户手势内调 `wx.requestSubscribeMessage({ tmplIds: [模板ID] })`，同意后本地记 `maze-hunter-subscribed=on`，
      并 `wx.showToast` 提示成功/取消/失败；`__mazeWechat.subscribe` 为冒烟探针，改模板改 wxCommon ⑪ 段后重跑构建。
    - **发送端已接（老泡儿 2026-12-29）**：同意后客户端 `wx.login` 拿 code → POST 到 CloudBase 云函数网关
      `https://central-tarsier-d0f203jsb0a65553-1315625949.ap-shanghai.app.tcloudbase.com/subscribe`（`{action:'register', code, tmplId, ver}`）
      → 云函数 `cloud/mazeSubscribe` 用 code 换 openid 写库 `public.maze_subscriptions`（anon 只有 INSERT，SELECT 已收回）；
      发新版本时跑 `node tools/subscribe-send-jiaolong.cjs --version <版本> --content <≤20字>` 批量下发并标记已消费
      （例：版本号 `1.0.2`、更新内容 `修好友榜授权`、更新日期 `2026年12月29日`、更新时间 `20:00`、
      温馨提示 `点开卡片即可更新游玩`，thing 类字段 ≤20 字）。
      部署/建表/发域名等步骤见 `docs/蛟龙大战-订阅消息发送端说明.md`。

## 四、真源与重建

- **真源**：`../02_maze-hunter-m0_web/蛟龙大战-网页版V1.1.html`（只读，禁止改）
- 改玩法 → 改网页版真源 → `node scripts/build-wechat-v1_1.js` 重新抽 JS → 单机态跑 smoke/coord，联网态跑 local-relay/dev-net-snapshot。
- 本目录 `game.js` 是构建产物，勿手改。
- **构建同步铁律（2026-12-31 增补）**：微信端专属补丁（回放/订阅/横屏/胜利曲等）统一落在 `scripts/build-wechat-v1_1.js` 的 `wxCommon` 模板与「9. 横屏回填」`BACKFILL` 段；**绝不允许只改 `game.js`**。脚本末尾「9b. 构建同步自检」会校验关键标记，缺标记直接 `die` 中止构建，防止重建静默回退已修 Bug。改完务必跑 `node tools/smoke-test.js` 验证回放/结算/胜负全链路。

## 五、运行

微信开发者工具 → 导入项目 → 项目目录选本目录（project.config.json 已填正式 AppID `wx9e9af85fa1dd2884`，本地联调/送审前请确认所用 AppID 与环境，勿误操作生产）。
编译设置：关闭 ES6 转 ES5（产物已是 ES2019，基础库 2.32.3 直接跑）。
真机预览：扫码体验版，测摇杆移动、开火、暂停/继续、结算重开、5 关切换。

## 六、验收

构建命令统一 `node scripts/build-wechat-v1_1.js`（不再有 MAZE_RELEASE 发布/开发二选一）。产物始终同一份逻辑（单机+联网两套能力都在），由 `dev-net.js` 的 `netEnabled` 一个字段拨开关。

**单机态（netEnabled:false，离线练习/送审默认）**：

```bash
node scripts/build-wechat-v1_1.js   # dev-net.js 里 netEnabled=false
node tools/smoke-test.js     # 58 PASS（含无 performance 真机兼容、触屏友好迷宫 V5/V6 规则、死端入口岔口化、2格死端主力、星果动态调频、子弹寿命/出生朝向、网络版大地图可配尺寸、摄像机跟随、分享卡面图/渠道参数）
node tools/coord-test.js     # 13 PASS（含顶栏声音/语言/开始暂停热区）
grep -nE '\?\?|\?\.' game.js   # 排除 base64 行后为空
grep -n 'netEnabled: false' game.js  # 单机态产物开关必须为 false
```

**联网态（netEnabled:true，联机验证）**：

```bash
# 先把 dev-net.js 里 netEnabled 改 true，host 填 ws://<本机局域网IP>:8787/ws
node scripts/build-wechat-v1_1.js
node tools/local-relay-test.js     # 本地权威服务器回归（34 PASS：握手/欢迎/快照/转向/子弹/NPC/leave/token 重连接管/房间上限/rooms/网络配置）
node tools/dev-net-reconnect-test.js # 客户端断线自动重连回归（8 PASS：退避重连+token 接管原龙+状态机）
node tools/dev-net-snapshot-test.js  # 服务端权威快照回归（14 PASS：双人房连接+意图→权威子弹闭环+网络配置下发的 26×34 迷宫/killsToWin）
# 验证完把 netEnabled 改回 false 重建，送审产物保持纯单机
```

**服务器健壮性（2026-12-26 完善）**：`server/local-relay.js` 除权威 20Hz tick 外，还带四件套——

| 能力 | 行为 |
|---|---|
| 重连接管 | 掉线时按 token 存档龙位 30 秒，同 token 回来直接接管原龙原位置，`welcome.resumed=true` |
| 心跳清扫 | 20 秒无消息判死连接主动断开；过期 token 存档与空房 5 秒一轮回收 |
| 房间上限 | 单房最多 4 条龙，第 5 个收到 `{t:'full'}` 并被拒，客户端提示换房 |
| 输入限流 | 单连接每秒最多 60 条消息，超了丢弃，防卡顿狂发拖垮 tick |

另有 `GET /rooms` 端点联调查房用；空房（`local` 锚点不在）直接跳过权威步进，避免内核空转抛错。

**网络版房间配置（2026-12-26）**：单机保持 13×17 / 3 在场 / 10 总数不变；网络版房间读 `server/net-config.js`（改完重启 `local-relay.js` 生效）：

| 字段 | 默认 | 说明 |
|---|---|---|
| `mapCols` / `mapRows` | 26 / 34 | 地图大小（含边框一圈）；服务端按此生成迷宫并随快照下发 `mazeRows` |
| `enemiesOnField` | 6 | 场上同时在场 NPC 数 |
| `npcTotal` | 30 | 本局 NPC 总数量 = 击杀胜利门槛（快照带 `killsToWin`，客户端 HUD 目标跟着服务器走） |

- **大地图摄像机跟随**：地图比视口（13×17）大时，世界层自动跟随本机玩家居中；走到地图边缘不再居中，可走到屏幕边缘；HUD/摇杆/开火/按钮/结算页固定在屏幕坐标。相机目标取龙头渲染插值坐标（与 `drawCreature` 同一套 `trail` + `moveProgress`），主循环 `cameraTick` 按帧间隔指数平滑逼近，不再一格一格跳；换图/重开/切局时自动对齐新相机，不飞镜。单机 13×17 时相机恒为 (0,0)，画面与原来完全一致。点格引导也按相机偏移换算回世界格。
- **服务端生成**：`generateMaze(seed, { cols, rows })` 参数化（不传仍是 13×17，单机随机序列逐字节不变）；大地图单候选带 2 秒时间闸，避免个别 seed 卡生成。`/health` 返回 `config` 方便联调核对。
- **单机大地图试玩**：走 `tuning.env` 的 `mapCols/mapRows`（当前 26×34）→ 重跑构建后单机也生成大地图、相机自动跟随；删掉这两行（或写 13 / 17）→ 单机回 13×17 标准图、相机静止。大地图下敌龙「看得见你」的半径 `targetSearchRange` 也在 `tuning.env` 调（标准图 1000 = 全图无死角；大地图别留 1000，当前 14 ≈ 屏幕可见范围，避免 10 条龙全图奔你围攻）。13×17 标准图相机恒 (0,0)。

**单机/联网开关（2026-12-25 拍板）**：`dev-net.js` 恒内联进 `game.js`（一个包不分叉），`netEnabled` 是唯一开关，控制的是「联机选项是否可见」：

- `false` → 纯单机：首页不出现任何联机选项/入口，不创建 devNet、不连任何服务器，离线练习/送审微信小游戏用这个；
- `true` → 首页出现「当前模式：单机/联网（点击切换）」，玩家自己选；选联机后点「开始」才建 WS 连接并走服务端权威；选单机或不开则纯本地推进，永不卡死；
- 切换后重跑 `node scripts/build-wechat-v1_1.js` 即生效，无第二套构建命令。
- **连接状态上屏**（2026-12-26）：首页模式行显示「联网·已连接 / 连接中 / 重连中」；局内掉线弹「掉线了，正在重连…」、重连成功弹「已重连，继续开战」。客户端 1/2/4/8 秒指数退避自动重连（最多 8 次），重连 hello 回带服务端下发的 token，服务端 30 秒存档窗口内接管原龙。
- **快照超时只提示不切换**：连上但 5 秒收不到快照只标 `stale` 让界面提示，绝不擅自切回单机（防双权威打架）。

### 微信开发者工具真机/模拟器验证（2026-12-21 通过）

- 模拟器：iPhone 12/13（390×844，dpr=3），基础库 2.32.3。
- 画布铺满：主 canvas 物理 1170×2532 铺满窗口；逻辑 312×600 按 scale=3.75 等比居中（ox=0, oy=141），上下留白属正常比例信箱。
- 按钮命中：触摸逆变换实测 `client(287.09,610.52) → 逻辑(230,451)` 精准落入「开始」按钮；开始→游戏正常运行、暂停/开火按钮命中一致。
- **关键修复**：`boot()` 里游离的 `canvas.style.width/height='312px'/'600px'` 在微信端可写，会把主画布强行压成 312×600 CSS px，导致画面只占屏上部、按钮显示与命中错位。已把 style 赋值收进浏览器分支，微信端不再设置。

### 真机预览卡死/报错修复（2026-12-21）

- 现象 1：电脑模拟器正常，手机预览弹出页面卡住进不去。根因=顶层 `const BGM_TRACKS` 内嵌 1.48MB 单行 base64，真机 JSCore 解析超长单行卡死（模拟器 V8 无事）。已剥离 BGM 数据，`game.js` 1.6MB→~180KB（后加深空水晶舱 UI 略增）。
- 现象 2：真机报 `ReferenceError: performance is not defined`（`boot` 里 `performance.now()`）。微信真机 JSCore 无 `performance` 全局（模拟器/Node 有，掩盖了坑）。已加 `nowMs()` 兜底：`typeof performance !== 'undefined'` 时用 `performance.now()`，否则 `Date.now()`；2 处调用点全替换。smoke 测试新增"无 performance 环境 boot 不崩"专测此项。

# 蛟龙大战 · 独立 Web 联机版部署策划（不走腾讯系）

> 编制：05_01 工位 · 2026-12-24
> 基线：微信小游戏 **V1.2**（`3392e4a` / tag `v1.2`）+ 网页版真源 `02_maze-hunter-m0_web/蛟龙大战-网页版V1.1.html`
> 姊妹文档：`docs/蛟龙大战-网络版开发计划书.md`（腾讯云托管口径）
> 口径：老泡儿是合伙人；文档里凡涉及部署/花钱/上线的动作均须老泡儿点头才执行。

---

## 0. 先把话说前头：「不走腾讯」有三层意思，别岔劈

微信小游戏**只能在微信里跑**，它的代码包必须传到微信后台；「不走腾讯」没法指「微信小游戏还照开、服务器全搬走」这么简单——那只是换了后端，分发渠道还在腾讯手里。所以先分三种口径：

| 口径 | 客户端 | 后端 | 微信生态能力（分享/好友榜/流量主） | 适用场景 |
|---|---|---|---|---|
| **A. 纯独立 Web 联机版**（本策划主线） | 浏览器 H5 / PWA，自有域名 | 自建 anywhere（阿里云/火山/AWS/Cloudflare） | **全没有**，得自己做账号、分享链接、广告变现 | 彻底脱开腾讯，任意渠道分发、可挂自己网站 |
| **B. 微信壳 + 自建后端** | 仍是微信小游戏 V1.2 | 自建 wss/https 服务器 | **保留**（好友榜、定向分享、流量主） | 想保留微信社交裂变，只是不买腾讯云 |
| **C. 双端并行** | Web + 微信共用 `common/` 权威核心 | 一套自建后端同时服务两边 | Web 走自建、微信走微信 API | 老泡儿最省事的长线方案，**推荐** |

> **关键事实**：A 和 B 都**必须自有已 ICP 备案域名 + 有效 SSL 证书**。B 是微信合法域名硬要求；A 是国内公网 Web 服务硬要求。所以「不走腾讯」**省不掉备案、省不掉域名、省不掉证书**，只省掉了云托管/CloudBase 的绑账和微信认证那笔钱（若走 A，连微信认证 300/年也省了）。

---

## 1. 部署架构（推荐：自建云主机 + Docker Compose + Nginx）

### 1.1 拓扑

```
玩家浏览器 (H5 / PWA)
   │  HTTPS 静态页（CDN / Nginx）  +  wss://game.<你的域名>/ws
   ▼
┌──────────────────────────── 云服务器 1 台起步 ────────────────────────────┐
│  Nginx（TLS 终止 / 静态站 / WS Upgrade 反代 / 限流）                       │
│     ├── /        → 静态前端 dist/（HTML+JS+CSS，可上 CDN）                 │
│     ├── /api/    → api:3001（HTTP 短连：登录/战绩/榜单/举报）              │
│     └── /ws      → game:3000（WebSocket 升级，proxy_read_timeout 3600s）   │
│                                                                           │
│  Docker Compose                                                           │
│     ├── game      Node.js 20 + ws，20Hz 权威房间循环（复用 common/Game）    │
│     ├── api       Node.js 20 + Express/Fastify，账号/JWT/战绩/榜单         │
│     ├── redis     房间状态、匹配队列、在线数、pub/sub 跨进程广播            │
│     ├── postgres  用户、对局、战绩、举报（比 MySQL 更适合 JSON 战绩摘要）   │
│     └── watchdog  certbot 自动续签 + 日志轮转 + 健康检查                   │
└───────────────────────────────────────────────────────────────────────────┘
                                    │
                             定时备份 (pg_dump + redis RDB → 对象存储)
```

### 1.2 为什么推荐这台「笨办法」

- **一套 `common/` 双端共用**：`generateMaze(seed)`、`Rng`、`Maze.isEdge()`、`Game.step()`、`TUNING` 原样跑在 Node.js 服务端，浏览器端只做输入与插值渲染。玩法数值改一处，Web 和微信都不岔劈。
- **20Hz 权威状态同步**（跟腾讯版策划同口径）：服务端一家判撞头/撞尾/子弹/吃果/计分；一人掉线不影响别人，重连带 `roomId + playerId + token` 接管原龙。
- **不绑任何云厂商私有 SDK**：全是标准 `ws` + Nginx + Postgres + Redis，哪天不伺候某家了，`docker compose up` 搬走就完事，不砸手里。

---

## 2. 部署平台选型对比（不看腾讯系）

| 方案 | 一股脑要干的事 | 国内玩家延迟 | 备案要求 | 月成本（内测→100 房同在线） | 建议 |
|---|---|---|---|---|---|
| **自建云主机 + Docker Compose**（阿里云/火山引擎/华为云轻量或 ECS） | 买机器、备域名、装 Docker、配 Nginx/certbot、自己盯监控 | **最优**（华东/华南节点 20~60ms） | 必须 ICP 备案 + 公安备案 | **¥60~80/月**（2C4G 内测）→ **¥400~900/月**（4C8G + RDS/Redis） | **首推，瓷实可控** |
| **Cloudflare Workers + Durable Objects** | 一个房间一个 DO，不用管服务器、自带全球 Anycast + WSS | 国内**不稳定**（CF 免费线路常绕路，200ms+ 甚至被墙） | 域名若解析到 CF 且面向国内，仍要备案 | $5/月起，按量（100 房×4 人 20Hz 约 $15~40/月） | 只做**海外版/技术验证**，国内别押宝 |
| **Colyseus Cloud / 自建 Colyseus** | 开源 MIT，房间/状态同步框架现成，Node+TS | 看落地区域 | 同自建 | 自建 ≈ 云主机价；托管按档 | 想少写同步骨架可选，但**和 V1.2 的 `Game.step()` 整合要改接口** |
| **Nakama（自建）** | Go 单二进制，自带账号/匹配/好友/排行榜/存储 | 看落地区域 | 同自建 | 起步至少 4C8G（CockroachDB 吃内存），¥300+/月 | 功能全但**对 4 人小游戏太重**，杀鸡用牛刀 |
| **普通 VPS（DigitalOcean / Hetzner / 搬瓦工）** | 最便宜，自己全包 | 海外 150~300ms，国内体验差 | 海外可免 ICP，但**面向国内用户合规上有风险** | $6~20/月 | 只适合海外小范围试玩 |

> **结论**：目标玩家是「我妈 + 我儿子」（见根 README 产品定位），谁在国内谁玩 → **阿里云/火山华东或华南节点 + 已备案域名 + Docker Compose**，别整花活儿。

---

## 3. 要准备的程序、资质与账号（清单）

### 3.1 账号与资质（A 口径 vs B 口径）

| 项 | A. 纯独立 Web | B. 微信壳 + 自建后端 |
|---|---|---|
| 云服务器（阿里云/火山/华为） | 要 | 要 |
| 域名 + ICP 备案 + 公安备案 | 要（国内访问硬门槛） | 要（微信合法域名硬门槛） |
| SSL 证书 | 要（Let's Encrypt 免费 DV，自动续签） | 要（同上，但**微信只认可信 CA**） |
| 微信公众平台正式 AppID + 微信认证 300/年 | **不要** | **要** |
| 软著 + 小程序备案 + 游戏自审自查 | 不要微信那套；但**商业运营游戏仍需软著、游戏备案/版号** | **要**（同上，且走微信提审） |
| 隐私政策 / 用户协议 | 要（收集账号信息就必须有） | 要 + 微信用户隐私保护指引 |
| 内购（虚拟支付） | 微信支付/支付宝商户号 + 版号 | 微信虚拟支付 + 企业主体 + **版号** |
| 广告变现 | 自己接广告联盟 / 广告主，或纯赞助 | 微信流量主（门槛低、现成） |

> 一句话：**脱开腾讯省的是「微信认证 + 提审 + 平台抽成/规则」，省不掉「备案 + 证书 + 服务器 + 合规」**。真要纯广告变现，微信流量主反而比自建广告省事，这也是 C 口径（双端并行）香的地方。

### 3.2 程序清单

| 程序 | 版本建议 | 用途 |
|---|---|---|
| 微信开发者工具 | 已有（`E:/AI/WeChatDevTools/app`） | 仅 B/C 口径用 |
| Docker + Docker Compose | Docker 26+ / Compose v2 | 一套命令起全栈 |
| Node.js | 20 LTS | 服务端 `game` / `api` |
| Nginx | 1.24+（容器或主机装） | HTTPS 终止、静态站、wss 反代、限流 |
| certbot（或 acme.sh） | 最新 | Let's Encrypt 证书自动申请/续签 |
| PostgreSQL 16 + Redis 7 | 容器或云托管 RDS | 持久化 + 房间/匹配 |
| Git + CI（GitHub Actions / Gitee Go） | 现成 | push 自动构建镜像、SSH 滚动发布 |
| 压测脚本 | Node `ws` 自写 | 模拟 100~1000 房同时在线 |
| 监控 | `netdata` / Prometheus+Grafana（轻量先 netdata） | CPU、内存、连接数、房间数、RTT |

### 3.3 凭据纪律（红线）

AppSecret（若走 B）、JWT 签名密钥、Postgres/Redis 密码、证书私钥、云服务器 SSH 私钥，一律放
`E:/AI/orca_workspaces/00_AI_Memory/AI_Memory_私有凭据/`，**严禁进 git 跟踪目录**；服务器上用 `.env` + `chmod 600`，`.env` 进 `.gitignore`。

---

## 4. 部署步骤（照着敲就能起）

### 4.1 域名与证书（第一周先跑通）

1. 买域名 → 阿里云/火山做 **ICP 备案**（7~20 工作日，需负责人人脸核验 + 工信部短信核验）→ 公安备案。
2. DNS 解析：`game.你的域名` → 服务器公网 IP；`ws.你的域名`（或同域 `/ws`）同上。
3. 申请证书：`certbot certonly --nginx -d game.你的域名`，配 cron 每 60 天续签 + `nginx -s reload`。
4. **验收硬指标**：`wscat -c wss://game.你的域名/ws` 返回 `101 Switching Protocols`；微信口径下还得在公众平台把该域名填进 socket 合法域名。

### 4.2 服务器最小配置

| 阶段 | 配置 | 带宽 | 承载 |
|---|---|---|---|
| 内测（老泡儿 + 几个朋友） | 2C4G，40G SSD | 3Mbps | 10~20 房 |
| 小范围公测 | 4C8G，80G SSD | 10Mbps | 100~200 房 |
| 放量 | 2×4C8G + 独立 Redis/DB + SLB | 50Mbps+ | 1000 房 |

> 单房 4 人 × 20Hz × ~600B ≈ 48KB/s；100 房 ≈ 4.8MB/s ≈ 38Mbps（峰值），10Mbps 能扛 ~25 房满载，涨量前先升带宽别硬撑。

### 4.3 `docker-compose.yml`（骨架）

```yaml
services:
  nginx:
    image: nginx:1.27-alpine
    ports: ["80:80", "443:443"]
    volumes:
      - ./nginx/conf.d:/etc/nginx/conf.d:ro
      - ./dist:/usr/share/nginx/html:ro
      - /etc/letsencrypt:/etc/letsencrypt:ro
    depends_on: [game, api]
    restart: unless-stopped

  game:
    build: ./server/game        # Node 20 + ws + common/Game
    env_file: .env.production   # 不进 git
    expose: ["3000"]
    depends_on: [redis]
    restart: unless-stopped

  api:
    build: ./server/api         # Express/Fastify + JWT + Postgres
    env_file: .env.production
    expose: ["3001"]
    depends_on: [postgres, redis]
    restart: unless-stopped

  redis:
    image: redis:7-alpine
    command: redis-server --appendonly yes --requirepass ${REDIS_PASS}
    volumes: ["redis_data:/data"]
    restart: unless-stopped

  postgres:
    image: postgres:16-alpine
    environment:
      POSTGRES_DB: jiaolong
      POSTGRES_USER: ${DB_USER}
      POSTGRES_PASSWORD: ${DB_PASS}
    volumes: ["pg_data:/var/lib/postgresql/data"]
    restart: unless-stopped

volumes:
  redis_data:
  pg_data:
```

### 4.4 Nginx WebSocket 反代关键配置（`nginx/conf.d/game.conf`）

```nginx
server {
    listen 443 ssl http2;
    server_name game.你的域名;
    ssl_certificate     /etc/letsencrypt/live/game.你的域名/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/game.你的域名/privkey.pem;

    root /usr/share/nginx/html;
    index index.html;

    location /api/ {
        proxy_pass http://api:3001;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Real-IP $remote_addr;
    }

    location /ws {
        proxy_pass http://game:3000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_read_timeout 3600s;      # 长连接别被 60s 掐断
        proxy_send_timeout 3600s;
    }
}
server {
    listen 80;
    server_name game.你的域名;
    return 301 https://$host$request_uri;
}
```

> **坑**：`proxy_set_header Connection "upgrade"` 和 `proxy_http_version 1.1` 少一个就是 400/502；`proxy_read_timeout` 不拉长，房间打到几分钟必断。防火墙只放 80/443/SSH，`3000/3001/6379/5432` **绝不对公网裸奔**。

### 4.5 发布流水线（push 即上线，不手工 scp）

```
git push main
  → GitHub Actions: npm test（跑 49+ 项冒烟 + 双玩家单测）
  → docker build -t jiaolong-game:$SHA ./server/game
  → ssh 服务器：docker compose pull && docker compose up -d（滚动）
  → 健康检查 /ws 与 /api/health，失败自动回滚上一镜像
```

前端 `dist/` 单独推 CDN（或 Nginx `./dist` 挂载），静态资源和房间服务解耦，发版不用断房。

---

## 5. 相对腾讯版策划，代码要额外改的地方

### 5.1 两边**完全共享**的部分（别重复干）

`docs/蛟龙大战-网络版开发计划书.md` 第 3 节的 M1 全部通用：
- `game.js` 里 **52 处 `this.player` 拆成 `players Map`**
- `aiStates / aiStalls / chaseTimers / enemyFireTimers` 四个平行数组并进实体
- `this.beacon` → `beacons[]` 多定位点、`tailChaseTarget` → 按玩家独立表
- `update(dt)` 剥成固定步长 `Game.step(fixedDt)`，抽 `common/` 双端共用
- 权威状态同步 20Hz + 客户端插值 + 30Hz 输入上报

### 5.2 A 口径（独立 Web）额外要换的

| 模块 | 微信端现状 | 独立 Web 换成 |
|---|---|---|
| 登录鉴权 | `wx.login` → `code2session` | 游客一键开局（服务端发 UUID + JWT）；想留存再加手机号/邮箱/昵称注册 |
| 分享邀请 | `wx.shareAppMessage({query:'roomId=xxx'})` | 复制链接 `https://game.你的域名/?room=xxx` + `navigator.clipboard.writeText()`；微信里打开会被拦，提示「右上角复制」 |
| 好友排行榜 | 开放数据域 `sharedCanvas` + `getFriendCloudStorage` | 自建**全服榜 / 房间榜**（Postgres 查）；好友关系得自建好友系统，没微信关系链可用 |
| 存储 | `wx.getStorageSync/setStorageSync` | `localStorage`（V1.2 网页版真源本来就有浏览器分支，直接复用） |
| 音频 | `wx.createWebAudioContext` | 浏览器 `AudioContext`，**首次点击后才能 resume**（自动播放限制），开始按钮里解锁 |
| 触屏/键鼠 | `wx.onTouchStart/Move/End` | 网页版真源已有 `pointerdown/move/up`，加键盘方向键/WASD 支持 |
| 全屏适配 | `wx.getWindowInfo` + `__wxLayout` | CSS `100dvh` + canvas 等比居中（网页版真源现成） |
| 崩溃/性能上报 | 微信后台 | 自建 `/api/report` 或接 Sentry |
| 广告变现 | `wx.createRewardedVideoAd` | 自接广告联盟 / 赞助；**这块没有腾讯流量主省事** |

### 5.3 B 口径（微信壳 + 自建后端）额外要换的

基本只有网络层：`NetClient.js` 里 `wx.connectSocket` 直连自建 `wss://ws.你的域名/ws`；微信后台配 socket 合法域名；`wx.login` 换 openid 仍在自建 `/api/auth` 做；好友榜、分享、流量主全保留微信原生。

---

## 6. 成本、风险与坑

### 6.1 月成本粗估（自建，不含人力）

| 规模 | 配置 | 月费 |
|---|---|---|
| 内测 | 阿里云/火山 2C4G 轻量 + 域名 + 免费证书 + 3Mbps | **¥70~120** |
| 100 房同在线 | 4C8G ECS + 10Mbps + 云盘 + 备份 | **¥400~800** |
| 1000 房同在线 | 2~4 台 4C8G + SLB + 独立 Redis/RDS + 50Mbps | **¥3,000~7,000** |

> 比腾讯云托管同规模约省 20%~40%，但**运维得自己扛**：打补丁、续证书、盯磁盘、防 DDoS、半夜报警爬起来修。

### 6.2 风险清单（按杀伤力）

1. **备案周期卡死**：ICP 7~20 工作日 + 公安备案，域名没下来之前只能内网/海外 IP 联调，**第一周就递材料**。
2. **单台机器单点故障**：一台 ECS 挂了全服停；放量前至少做个健康检查 + 快照自动备份，密钥/DB 密码丢了就真砸手里。
3. **国内跨运营商绕路**：电信→联通→移动延迟抖动，选 BGP 多线机房（阿里云/火山默认 BGP），别买单线便宜机器。
4. **SSL 续签忘 reload**：证书三个月一续，certbot 续了但 Nginx 没重载照样报证书过期；用 cron 带 `nginx -s reload`。
5. **移动端浏览器后台冻结 WS**：切到微信/后台 30s 后浏览器挂起连接，回前台必须自动重连 + 服务端 30s 托管接管，不然玩家一接电话回来龙就没了。
6. **DDoS / 刷房间**：Nginx 限流（单 IP 连接数、新建速率）、房间创建配额、服务端强制校验输入频率，别让人写脚本把内存打爆。
7. **玩家外挂**：独立 Web 的 JS 能被改，所以**更必须服务端权威**；客户端任何分数/命中/位置一律不信。
8. **流量入口没了**：A 口径没有微信「好友分享」裂变，拉新得靠自己（社群/短视频/挂自己站点），这是脱开腾讯最大的隐性成本。
9. **商业化合规**：独立 Web 游戏想内购一样要版号 + 支付资质；纯广告也得在隐私政策里写清第三方 SDK。

---

## 7. 里程碑与分工（与腾讯版共用 M1）

| 阶段 | 内容 | 验收 | 粗估 |
|---|---|---|---|
| **M0 基建并行** | 买域名 → ICP/公安备案 → ECS 开机 → Docker/Nginx/wss 握手通过 | `wscat -c wss://game.<域名>/ws` 得 `101` | 2~4 周（外部审批） |
| **M1 共用核心** | 去 `this.player` 单点、平行数组入实体、固定步长 `Game.step()`、抽 `common/` | 49 项冒烟 + 双玩家单测全绿；与腾讯版同一份代码 | 8~10 人日 |
| **M2 最小联机** | 服务端房间 + 游客登录 + 输入/快照 + 断线重连 | 两台浏览器同房间误差 < 0.3 格、掉线 30s 重连接管 | 5~7 人日 |
| **M3 完整玩法** | 4 人房、共享 NPC/果子/定位点、碰撞裁决、全服榜、托管 AI | 4 人混战 10 分钟无不同步 | 6~8 人日 |
| **M4 端与运维** | 键鼠/触屏、音频解锁、CI/CD、监控、备份、限流、压测 | 100 房压测 p95 < 120ms、CI 一键发版回滚 | 5~6 人日 |
| **M5 上线** | 隐私政策、灰度、正式开放 | 域名可访问、对局落库、报错可查 | 2~3 人日 |

> 开发量约 **26~34 人日**，M1 与腾讯版**只做一遍**。也就是说先做 M1 不锁死路线，等老泡儿拍板走 A / B / C，再接对应的后端与分发层，一点不浪费。

---

## 8. 老泡儿要拍板/准备的事

1. **先定口径 A / B / C**：纯独立 Web、微信壳+自建后端、还是双端并行（**我推荐 C**：微信那头保住好友分享和流量主，Web 这头自己掌控服务器，共用一套 `common/` 和后端）。
2. 域名一个 + 备案材料（主体、负责人人脸核验、工信部短信核验）。
3. 云服务器一台（内测 2C4G 起步即可，约 ¥70~120/月，动手前得您点头买）。
4. 若走 C 或 B：微信正式 AppID + 微信认证 300/年。
5. 凭据按铁律进 `E:/AI/orca_workspaces/00_AI_Memory/AI_Memory_私有凭据/`，不进 git。

---

## 9. 跟腾讯版一句话对照

| 维度 | 腾讯云托管版 | 独立 Web 自建版 |
|---|---|---|
| 分发 | 微信内，好友分享/流量主现成 | 自己拉新，无微信关系链 |
| 运维 | 腾讯管扩缩容、健康检查 | 自己管补丁/证书/备份/防攻击 |
| 省钱 | 云托管按量，规模大反而贵 | 同规模约省 20%~40%，内测 ¥70/月就能跑 |
| 自由度 | 绑微信规则与审核 | 代码/数据/付费全在自己手里 |
| 共同点 | **M1 核心改造、20Hz 权威同步、协议、数据表完全一样** | 同左 |

**结论**：想省事、要微信好友裂变 → 走腾讯版；想彻底自己攥着、不限平台 → 走本策划的 A；**最稳的是 C，先干共用的 M1，两边都不耽误**。老泡儿点个头，咱就从 M1 起手。

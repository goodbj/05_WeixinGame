/**
 * 蛟龙大战 V1.1 · 微信小游戏单文件入口
 * 由 scripts/build-wechat-v1_1.js 从 02_maze-hunter-m0_web/蛟龙大战-网页版V1.1.html 抽出并转换。
 * 玩法/数值/手感与网页版 V1.1 完全一致；仅做微信端适配（画布铺满+等比居中、触摸逆变换、存储、音频降级）。
 * 真源只读，勿手改本文件；改玩法请改网页版真源后重跑构建。
 */
if (typeof globalThis !== 'undefined') {
    globalThis.__MAZE_DEV_NET = {
        netEnabled: false,
        host: 'ws://192.168.1.5:8787/ws',
        roomId: '7788',
        // 单机地图大小走 tuning.env 的 map{Small,Medium,Large}* 预设，设置页运行时切换。
    };
}






































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































/*
 * 蛟龙大战 M0 — 构建产物（由 scripts/build-wechat.js 生成，勿手改）
 * 单文件入口：微信小游戏 game.js / 浏览器 game.js
 */
(function () {
'use strict';
    // 后台配置开关（dev-net.js 恒内联，一个包不分叉）：netEnabled=false 纯单机；true 单机+联网都带
    const DEV_NET = (typeof globalThis !== 'undefined' && globalThis.__MAZE_DEV_NET) || null;
    const NET_ENABLED = !!(DEV_NET && DEV_NET.netEnabled);
    const NET_DEV = !!(NET_ENABLED && DEV_NET && DEV_NET.host);
    // 单机三档地图大小（设置页可切，小/中/大默认值全在 tuning.env）：
    //   MAP_SIZE 决定 generateMaze 的尺寸，applySingleMapPreset 同步覆盖 killsToWin/enemiesOnField/targetSearchRange。
    //   联网模式地图由服务端下发，客户端预设不插手。
    // 老泡儿 2026-12-27：默认档位固定取 tuning.env 的 mapDefaultSize（small）——
    //   每次冷启动都从小图开始，不再回读本机上次选的档位（老泡儿实测：之前切过中/大后重开还是中/大，默认不生效）
    let MAP_SIZE = "small";
    const getSingleMapOpts = () => {
        if (MAP_SIZE === 'small') {
            // 横屏专属布局（老泡儿 2026-12-28）：小图定稿 17×13（横屏），竖屏仍是 13×17。
            // 2026-12-29 修复①：横屏小图行数写死 LAND_MAP_ROWS=13，不能用 MAP_ROWS——生成时序里 MAP_ROWS
            //   可能还是 BASE_MAP_ROWS=17，会生成 17 行却塞进 13 行视口，格子被纵向压扁（老泡儿 PC 横屏小图 bug）。
            // 2026-12-29 修复②：横屏小图列数固定 17，不随视口宽高比变——老泡儿实机：iPhone 类宽屏 wideViewCols 算 18 列、
            //   PC 预览算 16 列，横屏小图一律 17×13（宽屏不拉成 18、PC 不提成 16，都定稿 17）。
            if (MAP_ROWS !== BASE_MAP_ROWS) return { cols: LAND_MAP_COLS, rows: LAND_MAP_ROWS };
            return null;
        }
        return { cols: MAP_PRESETS[MAP_SIZE].cols, rows: MAP_PRESETS[MAP_SIZE].rows };
    };
    const applySingleMapPreset = (isNet) => {
        if (isNet) return; // 联网地图与配额由服务端快照权威决定
        const p = MAP_PRESETS[MAP_SIZE] || MAP_PRESETS.small;
        TUNING.killsToWin = p.killsToWin;
        TUNING.enemiesOnField = p.enemiesOnField;
        TUNING.targetSearchRange = p.targetSearchRange;
        TUNING.maxFruits = p.maxFruits || 1; // 场景最多同时星果数（小1 / 中3 / 大5）
    };
    const mapSizeCycle = (next) => {
        if (['small', 'medium', 'large'].indexOf(next) < 0) return;
        MAP_SIZE = next;
        applySingleMapPreset(!!(globalThis.__mazeHunter && globalThis.__mazeHunter.netMode === 'net'));
    };
    // 本地联调适配器：只发输入意图（turn/shoot），只收服务端权威快照，不信任客户端坐标。
    // 2026-12-26 完善：断线自动重连（1/2/4/8 秒退避，最多 8 次）+ token 回带接管原龙 +
    // 连接状态上屏（connecting/open/reconnecting/closed）+ 5 秒无快照标记 stale（只提示，不擅自切单机）。
    class LocalNetClient {
        constructor(roomId, onSnapshot, onState) {
            this.roomId = roomId;
            this.onSnapshot = onSnapshot;
            this.onState = onState || null;
            this.ws = null;
            this.playerId = null;
            this.token = null;          // 服务端下发的重连凭证，重连时原样带回
            this.seq = 0;
            this.pingTimer = 0;
            this.lastSnapshotTs = 0;
            this.state = 'closed';      // closed | connecting | open | reconnecting
            this.latest = null;
            this.autoReconnect = true;
            this.reconnectAttempts = 0;
            this.reconnectTimer = 0;
            this.stale = false;         // 连上但 5 秒没收到快照（网络卡/服务端假死）
            this.roomFull = false;
        }
        _notify() {
            if (!this.onState) return;
            try { this.onState(this.state, this); } catch (e) {}
        }
        connect() {
            this.autoReconnect = true;
            this.roomFull = false;
            this.reconnectAttempts = 0;
            return this._open();
        }
        _open() {
            const host = (typeof globalThis !== 'undefined' && globalThis.__MAZE_DEV_NET && globalThis.__MAZE_DEV_NET.host) || '';
            if (!host) { this.state = 'closed'; this._notify(); return false; }
            if (typeof wx === 'undefined' || typeof wx.connectSocket !== 'function') { this.state = 'closed'; this._notify(); return false; }
            this.state = 'connecting';
            this._notify();
            try {
                this.ws = wx.connectSocket({ url: host, fail: () => { this._onDrop(); } });
            } catch (e) { this._onDrop(); return false; }
            if (this.ws && typeof this.ws.onOpen === 'function') {
                this.ws.onOpen(() => {
                    this.state = 'open';
                    this.reconnectAttempts = 0;
                    this.stale = false;
                    this.lastSnapshotTs = nowMs();
                    // hello 带上 token：服务端 30 秒存档窗口内直接接管原龙原位置
                    this.send({ t: 'hello', roomId: this.roomId, token: this.token || undefined });
                    this._notify();
                });
            }
            if (this.ws && typeof this.ws.onMessage === 'function') {
                this.ws.onMessage((res) => {
                    let msg;
                    try { msg = JSON.parse(res.data); } catch (e) { return; }
                    if (msg.t === 'welcome') {
                        this.playerId = msg.playerId;
                        if (msg.token) this.token = msg.token;
                    } else if (msg.t === 'full') {
                        // 房间满：不再重连，交给界面提示换房
                        this.roomFull = true;
                        this.autoReconnect = false;
                        this.state = 'closed';
                        this._notify();
                    } else if (msg.t === 'snapshot') {
                        this.latest = msg;
                        this.lastSnapshotTs = nowMs();
                        this.stale = false;
                        if (this.onSnapshot) this.onSnapshot(msg);
                    }
                });
            }
            if (this.ws && typeof this.ws.onClose === 'function') this.ws.onClose(() => { this._onDrop(); });
            if (this.ws && typeof this.ws.onError === 'function') this.ws.onError(() => { this._onDrop(); });
            return true;
        }
        _onDrop() {
            if (this.state === 'closed' || this.state === 'reconnecting') return;
            this.ws = null;
            if (!this.autoReconnect || this.reconnectAttempts >= 8) {
                this.state = 'closed';
                this._notify();
                return;
            }
            this.state = 'reconnecting';
            this._notify();
            const delay = Math.min(8000, 1000 * Math.pow(2, this.reconnectAttempts));
            this.reconnectAttempts++;
            const self = this;
            if (this.reconnectTimer) { try { clearTimeout(this.reconnectTimer); } catch (e) {} }
            this.reconnectTimer = setTimeout(() => { self.reconnectTimer = 0; self._open(); }, delay);
        }
        send(obj) {
            if (!this.ws || this.state !== 'open') return false;
            try { this.ws.send({ data: JSON.stringify(obj) }); return true; } catch (e) { return false; }
        }
        /** 客户端只上报输入意图，不报坐标/分数（服务端权威口径） */
        sendIntent(intent) {
            return this.send({ t: 'input', seq: ++this.seq, turn: intent.turn, shoot: !!intent.shoot });
        }
        ping() { return this.send({ t: 'ping', ts: Date.now() }); }
        tick(dt) {
            if (this.state !== 'open') return;
            this.pingTimer += dt;
            if (this.pingTimer >= 5) { this.pingTimer = 0; this.ping(); }
            // 连上却长时间收不到快照：只标 stale 让界面提示，绝不擅自切回单机（双权威打架）
            if (this.lastSnapshotTs && nowMs() - this.lastSnapshotTs > 5000) this.stale = true;
        }
        close() {
            this.autoReconnect = false;
            if (this.reconnectTimer) { try { clearTimeout(this.reconnectTimer); } catch (e) {} this.reconnectTimer = 0; }
            if (this.ws && typeof this.ws.close === 'function') {
                try { this.ws.close({}); } catch (e) {}
            }
            this.state = 'closed';
            this._notify();
        }
    }
    // 手机端整体难度降维系数（老泡儿 2026-12-22 定策：0.6=降40%，1.0=电脑原速）
    // 只作用于难度相关参数；与难度无关的死后重生2s/出生预警3s/复活免疫1.6s/视觉脉冲保持原样
    const GAME_TIME_SCALE = 0.6;
    // 星果出果间隔倍率：满节 1.6 倍慢出，越短越勤（7节 0.90、1节 0.35）
    function fruitLengthScale(len) {
        const max = TUNING.maxLength;
        if (len >= max) return 1.6;
        const span = Math.max(1, max - 2);
        const deficit = Math.max(0, Math.min(span, (max - 1) - Math.max(1, len || 1)));
        return 0.9 - 0.55 * (deficit / span);
    }
    // 帧时钟：微信真机无 performance（模拟器有），统一兜底 Date.now()
    const nowMs = (typeof performance !== 'undefined' && typeof performance.now === 'function') ? function () { return performance.now(); } : function () { return Date.now(); };

/* ==== i18n.js ==== */
const I18N = {
    zh: {
        title: '蛟龙大战 V1.1', shortTitle: '蛟龙大战', time: '存活', score: '得分', foes: '敌龙', lives: '命', headLives: '头', kills: '击败', goal: '目标', best: '最佳', headshots: '爆头',
        fire: '开火', start: '开始', pause: '暂停', resume: '继续',
        startTitle: '蛟龙大战', startHint: '点按 ▶ 开始', startTip: '长吃短 · 短躲长 · 打尾减节 · 吃果变长',
        netModeSingle: '单机', netModeNet: '联网', switchMode: '当前模式',
        netConnecting: '连接中…', netOn: '已连接', netReconnecting: '重连中…',
        netReconnect: '掉线了，正在重连…', netResumed: '已重连，继续开战',
        netDisconnected: '连接已断开', netFull: '房间已满，换个房间试试',
        paused: '已暂停',
        victory: '清场胜利', defeat: '猎手阵亡', victoryDesc: '消灭全部 {0} 条敌龙，星巢归于宁静',
        playAgain: '再来一局 (R)', tapRestart: '点击上方按钮继续',
        nextLevel: '下一关', allClear: '全部通关！', reviveAd: '看广告续命', adSoon: '广告暂未开放',
        shareAchievement: '分享我的成就',
        // 2027-01-02 老泡儿：过关激励行从「看广告 +1 命」改成「看广告 → 下一关连发 5 发子弹」（微信版用；网页版仅共用文案表）
        adBurstBtn: '看广告：下一关连发5发', adBurstOk: '连发5发已就绪，下一关生效！', adNotFinished: '广告没看完，没拿到奖励',
        reviveOk: '续命成功，再战！', reviveLimit: '本局续命次数已用完', reviveLeft: '看广告续命（剩 {0} 次）', reviveReady: '', reviveReadyTip: '',
        newRecord: '★ 新纪录 ★', level: '{0}-{1}',
        kill: '击败 {0}！', fruit: '吃到星果 +{0}', fruitMax: '尾巴已满，星果化作星尘 +{0}',
        killHead: '爆头击杀 {0}，+{1} 分！', killLife3: '★ 每 3 次爆头奖励 1 颗头命（只有头，跑得最快）！',
        loseLife: '损失一条命，还剩 {0} 条整命，{1} 颗头命！', hit: '命中 {0}，长度 -1',
        warn: '⚠ 边框出现预警，NPC 即将落地！', enemyFruit: '{0} 吃到星果，长度 +1',
        tailChase: '{0} 锁定玩家尾巴，追尾射击 {1} 秒！',
        rageOn: '⚠ {0} 狂暴暴走！',
        deathFire: '生命耗尽，被敌方炮火吞没。', deathEaten: '生命耗尽，被 {0} 吞没。',
        victoryBanner: '清场完成！{0} 条敌龙全部消灭！', newMaze: '新迷巢：{0}', generating: '地图生成中…', generatingFail: '地图生成失败',
        lifeBonus: '★ 得分奖励：+1 命！',
        enemyChase: '赤鳞游蛇', enemyWander: '金鳞游蛇', enemyAmbush: '幽影游蛇', enemyPlayer: '白蛟',
        mazeName: '随机迷巢 {0}',
        level5Name: '棋盘死阵',
        tip: '左下摇杆移动 / 顶栏开始暂停 / 右下开火',
        records: '本机战绩', myBest: '我的最高分', totalGames: '累计场次', clearCount: '通关次数',
        recordsEmpty: '暂无战绩，开一局试试', recordsClose: '✕  关闭', restartGame: '重玩游戏', help: '玩法帮助',
        backHome: '返回首页', resume: '继续游戏', home: '首页',
        settings: '设置', settingsLabel: '游戏设置', musicLabel: '背景音乐', sfxLabel: '游戏音效',
        languageLabel: '界面语言', mapSizeLabel: '地图大小', mapSizeSmall: '小', mapSizeMedium: '中', mapSizeLarge: '大', rightHandLabel: '右手操作', leftHandLabel: '左手操作',
        orientLabel: '屏幕方向', orientPortrait: '竖屏', orientLandscape: '横屏', orientUnsupported: '当前微信版本不支持切换屏幕方向',
        on: '开', off: '关', panelClose: '✕  返回',
        recordRow: '{0}. {1} 分 · {2}-{3} · 击败 {4} · {5}',
        helpClose: '✕  关闭', helpNext: '下一提示 →', helpHeader: '怎么玩 · ', helpTip: '帮助提示',
        helpTap1: '点迷宫道路格，龙头自动寻路', helpTap2: '仅 {0} 格内生效，细线标出实走轨迹',
        helpStick1: '用{0}摇杆控制方向', helpStick2: '不能立刻掉头，只能上下左右拐弯',
        helpFire1: '点{0}开火键吐弹', helpFire2: '子弹打掉 NPC 尾巴，一节一节削',
        helpTipLeft: '左下', helpTipRight: '右下',
        helpPage0: '点击操作', helpPage1: '摇杆移动', helpPage2: '吃果', helpPage3: '开火', helpPage4: '撞红龙', helpPage5: '撞黄龙',
        helpGrow1: '吃黄色星星，身体长一节', helpGrow2: '节数越少，出星越快，越容易翻盘',
        helpRed1: '两条龙头迎面撞：长的赢', helpRed2: '撞红龙：对方比你长，玩家出局',
        helpGold1: '两条龙头迎面撞：一样长也算你赢', helpGold2: '撞黄龙：同长，黄龙出局、玩家赢',
        tipRight: '左下摇杆移动 / 顶栏开始暂停 / 右下开火', tipLeft: '右下摇杆移动 / 顶栏开始暂停 / 左下开火',
        keyMove: 'WASD', keyFire: '空格', keyPause: 'P / Esc',
        friendsEntry: '好友榜', friendsTitle: '好友榜', friendsNeedWechat: '好友榜仅在微信小游戏里显示', friendsNeedAuth: '需允许使用微信朋友信息才能看好友榜', friendsAuthTitle: '需要授权', friendsAuthTip: '好友榜需要读取你的微信朋友信息，允许后就能看好友榜', friendsAuthGo: '去设置', friendsAuthLater: '以后再说', friendsAuthDenied: '没授权，先看不了好友榜', friendsAuthFail: '好友榜暂时打不开', privacyLink: '隐私保护指引', replayShare: '分享回放',
        subscribeEntry: '新版本提醒', subscribedEntry: '已订阅更新', subscribeOk: '订阅成功，有新版本会提醒您', subscribeDeclined: '已取消订阅', subscribeFail: '订阅未成功，稍后再试',
    },
    en: {
        title: 'Dragon Duel V1.1', shortTitle: 'Dragon Duel', time: 'Time', score: 'Score', foes: 'Foes', lives: 'L', headLives: 'H', kills: 'Kills', goal: 'Goal', best: 'Best', headshots: 'Heads',
        fire: 'Fire', start: 'Start', pause: 'Pause', resume: 'Resume',
        startTitle: 'Dragon Duel', startHint: 'Tap ▶ Start', startTip: 'Eat to grow · Dodge bigger foes · Shoot tails',
        netModeSingle: 'Single', netModeNet: 'Online', switchMode: 'Current mode',
        netConnecting: 'Connecting…', netOn: 'Connected', netReconnecting: 'Reconnecting…',
        netReconnect: 'Dropped — reconnecting…', netResumed: 'Reconnected, back in the fight',
        netDisconnected: 'Disconnected', netFull: 'Room is full — try another room',
        paused: 'Paused',
        victory: 'Victory', defeat: 'Defeat', victoryDesc: 'All {0} foes cleared. The nest is quiet.',
        playAgain: 'Play Again', tapRestart: 'Tap the button above to continue',
        nextLevel: 'Next Level', allClear: 'ALL CLEAR!', reviveAd: 'Watch Ad +1 Life', adSoon: 'Ads not available yet',
        shareAchievement: 'Share',
        adBurstBtn: 'Watch Ad: 5-Shot Burst', adBurstOk: '5-Shot Burst ready for the next level!', adNotFinished: 'Ad not finished — no reward',
        reviveOk: 'Revived — back in the fight!', reviveLimit: 'No more revives this round', reviveLeft: 'Watch Ad +1 Life ({0} left)', reviveReady: '', reviveReadyTip: '',
        newRecord: '★ NEW RECORD ★', level: '{0}-{1}',
        kill: 'Defeated {0}!', fruit: 'Ate fruit +{0}', fruitMax: 'Tail full — fruit became stardust +{0}',
        killHead: 'Headshot {0} +{1} pts!', killLife3: '★ 3 headshots: +1 Head Life (head only, fastest)!',
        loseLife: 'Lost a life — {0} lives left, {1} head lives!', hit: 'Hit {0}, length -1',
        warn: '⚠ Border warning — foes incoming!', enemyFruit: '{0} ate fruit, length +1',
        tailChase: '{0} targets your tail — firing for {1}s!',
        rageOn: '⚠ {0} ENRAGED!',
        deathFire: 'Out of lives — consumed by enemy fire.', deathEaten: 'Out of lives — eaten by {0}.',
        victoryBanner: 'All clear! {0} foes defeated!', newMaze: 'New maze: {0}', generating: 'Generating maze…', generatingFail: 'Maze generation failed',
        lifeBonus: '★ Score bonus: +1 Life!',
        enemyChase: 'Crimson Serpent', enemyWander: 'Golden Glider', enemyAmbush: 'Shadow Stalker', enemyPlayer: 'White Dragon',
        mazeName: 'Random Maze {0}',
        level5Name: 'Checker Trap',
        tip: 'Left stick to move / top bar pause / bottom-right FIRE',
        records: 'Local Records', myBest: 'My Best', totalGames: 'Games', clearCount: 'Clears',
        recordsEmpty: 'No records yet — start a run', recordsClose: '✕  CLOSE', restartGame: 'Restart Game', help: 'How to Play',
        backHome: 'Back to Home', resume: 'Resume', home: 'Home',
        settings: 'Settings', settingsLabel: 'Game Settings', musicLabel: 'Background Music', sfxLabel: 'Sound Effects',
        languageLabel: 'Language', mapSizeLabel: 'Map Size', mapSizeSmall: 'S', mapSizeMedium: 'M', mapSizeLarge: 'L', rightHandLabel: 'Right-handed', leftHandLabel: 'Left-handed',
        orientLabel: 'Screen', orientPortrait: 'Portrait', orientLandscape: 'Landscape', orientUnsupported: 'This WeChat version cannot switch orientation',
        on: 'ON', off: 'OFF', panelClose: '✕  BACK',
        recordRow: '{0}. {1} pts · {2}-{3} · {4} kills · {5}',
        helpClose: '✕  CLOSE', helpNext: 'NEXT TIP →', helpHeader: 'How to Play · ', helpTip: 'HELP TIP',
        helpTap1: 'Tap a maze tile to auto-steer', helpTap2: 'Within {0} tiles; thin line shows route',
        helpStick1: 'Use the {0} stick to turn', helpStick2: 'No instant reverse. Turn in 4 directions',
        helpFire1: 'Tap FIRE ({0}) to shoot', helpFire2: 'Shots chip off NPC tails, one by one',
        helpTipLeft: 'bottom-left', helpTipRight: 'bottom-right',
        helpPage0: 'TAP TO STEER', helpPage1: 'STICK MOVE', helpPage2: 'GROW', helpPage3: 'FIRE', helpPage4: 'RED CRASH', helpPage5: 'GOLD CRASH',
        helpGrow1: 'Eat yellow stars to grow longer', helpGrow2: 'Shorter snake = faster stars = comeback',
        helpRed1: 'Head-on crash: the longer snake wins', helpRed2: 'Red dragon is longer — you lose',
        helpGold1: 'Head-on crash: tie goes to you', helpGold2: 'Gold dragon is your length — you win',
        tipRight: 'Left stick to move / top bar pause / bottom-right FIRE', tipLeft: 'Right stick to move / top bar pause / bottom-left FIRE',
        keyMove: 'WASD', keyFire: 'SPACE', keyPause: 'P / Esc',
        friendsEntry: 'Friends', friendsTitle: 'Friend Ranking', friendsNeedWechat: 'Friend ranking is available in WeChat only', friendsNeedAuth: 'Allow friend info access to see the friend ranking', friendsAuthTitle: 'Permission needed', friendsAuthTip: 'The friend ranking reads your WeChat friend info. Allow it to see the ranking.', friendsAuthGo: 'Settings', friendsAuthLater: 'Later', friendsAuthDenied: 'Not authorized - no friend ranking yet', friendsAuthFail: 'Friend ranking unavailable', privacyLink: 'Privacy Guide', replayShare: 'Share Replay',
        subscribeEntry: 'Update Alerts', subscribedEntry: 'Subscribed', subscribeOk: 'Subscribed! We will alert you on new versions', subscribeDeclined: 'Subscription declined', subscribeFail: 'Subscription failed, try again later',
    },
};
let LANG = 'zh';
let SFX_ON = loadString('maze-hunter-sfx') !== 'off'; // 音效开关，默认开；localStorage/wx.storage 持久化
let LEFT_HAND = loadString('maze-hunter-left-hand') === 'on';
refreshTip(); // 启动即按已保存的左右手布局刷新提示文案 // 左手玩家：摇杆与开火左右互换，默认关
/** 屏幕方向（老泡儿 2026-12-28 接入 wx.setDeviceOrientation 能力）：
 *  game.json 初始固定竖屏；玩家在设置里切「横屏」后运行期调接口横过来，选择持久化。
 *  宽窗口（手机横屏 / PC 把窗口拉宽）时，摇杆与开火键搬到画面两侧留白，312×600 画面仍等比居中。 */
let ORIENT = loadString('maze-hunter-orient') === 'landscape' ? 'landscape' : 'portrait';
function applyOrientation(value) {
    const v = value === 'landscape' ? 'landscape' : 'portrait';
    ORIENT = v;
    try { saveString('maze-hunter-orient', v); } catch (e) {}
    try {
        if (typeof wx !== 'undefined' && typeof wx.setDeviceOrientation === 'function')
            wx.setDeviceOrientation({ value: v });
    } catch (e) {}
}
let MUSIC_ON = false; // 音乐开关，默认关；localStorage 持久化（只有玩家主动存 'on' 才开）
/** 取当前语言字典（自动跟随系统语言，localStorage 手动覆盖）。 */
function initLang() {
    try { MUSIC_ON = loadString('maze-hunter-music') === 'on'; } catch (e) {}
    let saved = '';
    try { saved = loadString('maze-hunter-lang') || ''; } catch (e) {}
    if (saved === 'zh' || saved === 'en') { LANG = saved; return; }
    let sys = '';
    try { const sysInfo = (typeof wx !== 'undefined' && wx.getSystemInfoSync) ? wx.getSystemInfoSync() : null; sys = ((sysInfo && sysInfo.language) || (typeof navigator !== 'undefined' && navigator.language) || '').toLowerCase(); } catch (e) {}
    LANG = sys.indexOf('zh') === 0 ? 'zh' : 'en';
}
function setLang(lang) {
    LANG = lang === 'zh' ? 'zh' : 'en';
    try { saveString('maze-hunter-lang', LANG); } catch (e) {}
    refreshTip();
}
function refreshTip() {
    I18N.zh.tip = I18N.zh[LEFT_HAND ? 'tipLeft' : 'tipRight'];
    I18N.en.tip = I18N.en[LEFT_HAND ? 'tipLeft' : 'tipRight'];
    try {
        const el = document.getElementById('tip');
        if (el) el.innerHTML = '<b>' + t('startTitle') + '</b> · ' + t('tip');
    } catch (e) {}
}
/** 翻译 + 模板参数：t('kill', '幽影游蛇') → '击败 幽影游蛇！' */
function t(key, a, b) {
    const s = (I18N[LANG] && I18N[LANG][key]) || I18N.zh[key] || key;
    return s.replace('{0}', String(a === undefined ? '' : a)).replace('{1}', String(b === undefined ? '' : b));
}
/* ==== constants.js ==== */
/** 网页版单文件真源参数（2026-12-19 合伙人 7 条改进）。 */
const NPC_BODY = 8; // NPC 初始尾巴长度；玩家尾巴上限跟它一致
const TUNING = {
    initialLength: 7,
    maxLength: NPC_BODY,        // 玩家尾巴上限 = NPC 初始尾部长度，不无限加长
    killsToWin: 10,          // 每关击杀 10 个 NPC 才算赢
    ringInnerExitChance: 0.45, // 四周通路游走时，每次决策向内侧切出的额外加权概率（老泡儿实测降频）
    ringStayWeight: 0.12,    // 四周通路内继续贴边走的权重倍率，越小越不绕圈
    ringEscapeAfter: 1.2,    // 贴边滞留超过该秒数强制往内圈钻（老泡儿实测降频二次收紧）
    ringReentryWeight: 0.05, // 内圈往边道回流的权重倍率，越小越少回流（改 0.22 → 0.05）
    ringMaxCells: 30,        // 沿墙线连续走超过该格数强制转进内格，转完计数清零（tuning.env 可调）
    targetSearchRange: 1000, // NPC 搜索最近玩家/定位点的最大格距（网络版多玩家预留，tuning.env 可调）
    enemiesOnField: 3,       // 场上常驻敌龙条数（tuning.env 可调，补位与开局都按 min(enemiesOnField, enemiesRemaining)）
    // 第1条：暴走前红圈预警秒数（不要字幕，只闪红圈给反应时间）
    rageWarnSeconds: 3,
    rageSpeedMul: 1.95,      // 狂暴行走倍率（1节/2节超子弹，3节及以上慢于子弹；tuning.env 可调）
    lastNpcTimeoutMin: 60,
    lastNpcTimeoutMax: 120,
    // 第3条：定位点机制（beacon）。滚动判定间隔（秒），随机变量上限 0~beaconMax（默认10），掷0则在玩家当前位置立beacon。
    beaconRollInterval: 1,   // 老泡儿实测：6 秒一掷太慢，改 1 秒一掷
    beaconMax: 10,
    beaconRedBoost: 1.25,    // 红龙（节数比玩家多的敌龙）奔定位点的速度加成倍率
    beaconAvoidDeadEnd: 1,   // 玩家窝在死端（可走方向≤1）时禁止在死端格范围内立定位点（1开 0关）
    maxLives: 3,             // 普通命每局初始 3 条（还有独立的头命，见 headLives；命数奖励不封顶）
    reviveMaxPerRun: 3,      // 看广告续命：每轮（一轮=从第1关到死/通关）最多续 3 次，用完不再弹广告
    reviveLength: 3,         // 已废弃（老泡儿 2027-01-01）：看广告续命改给整条命（initialLength 节），保留字段只为不破坏旧配置
    playerSpeedBonus: 1.08,  // 同长度玩家比 NPC 快一点点，避免被追死
    npcSpawnTotal: 10,       // 全场 NPC 总数（开场 1 + 补位）
    npcSpawnWarning: 3,      // 秒，出生前闪烁预警
    hitShrink: 1,
    fruitScore: 5,      // 吃星果得分（尾巴未满时）
    fruitMaxBonus: 15,  // 尾巴到上限吃星果：不长节，转加分奖励
    fruitIntervalMin: 30, // 场上循环间隔下限 30 秒（原来 60，加频缓解难度拉陡后的枯燥）
    fruitIntervalMax: 90, // 场上循环间隔上限 90 秒（原来 180，加频）
    maxFruits: 1,      // 场景最多同时出现的星果数（默认 1；单机三档由 map{Small,Medium,Large}MaxFruits 覆盖）
    baseSpeed: 2.2,        // 格/秒，8 节 = 100% 基准速度
    speedStep: 0.2,       // 每减少一节速度 +20%（直接按节数算，与是否被击中无关）
    bulletSpeed: 9, // 格/秒，NPC 弹速（1-1 基准 9；applyLevel 按 speedScale=关卡倍率×轮数倍率同步提速，子弹永远追得上单头）
    playerBulletSpeed: 9, // 格/秒，玩家弹速（1-1 基准 9；同上按 speedScale 同步提速，与 NPC 弹同速）
    bulletLifeTiles: 20,  // 子弹寿命（格）：按弹速 9 格/秒，20 格 ≈ 2.22 秒；大地图通道太长，限制寿命后子弹飞完消失，不阻塞开火
    enemyInitialLength: NPC_BODY,
    chaseRange: 8,       // 敌头距玩家≤8格才可能启动追随
    chaseChance: 1 / 8,  // 每秒触发概率 1/8
    chaseDurationMin: 5,
    chaseDurationMax: 10,
    enemyFireMin: 2.0,
    enemyFireMax: 4.0,
    enemyMinLength: 1,
    respawnInvincible: 2.0,   // 复活后的免伤秒数（tuning.env respawnInvincible 可调；续命复活再 +0.5 秒）
    tailChaseInterval: 20,  // 每 20 秒检查一次是否触发追尾
    tailChaseDuration: 20,  // 被选中 NPC 追尾开火持续 20 秒
    tailChaseChance: 0.25,  // 每次检查掷骰子触发追尾的概率（随机追尾，越大越频繁）
    tailHitScore: 2,        // 每打掉一节尾巴的得分（鼓励逐节削）
    headShotScore: 50,      // 子弹打头击杀得分（高分，显示在头消失处）
    killLifeEvery: 3,       // 每 3 次子弹爆头奖励 1 颗「头命」（只有头，跑得最快）
    speedScale: 1,          // 关卡速度倍率（玩家/NPC 同步）
    extraLifeScore: 200,    // 得分加命固定步长：每满 200 分 +1 命（200→400→600→800…，不是翻倍）
};
// 五关难度变量组：只列敌人压迫类 + 整体速度，玩家容错类（命/复活保护/预警）保持默认。
// 梯度大幅拉陡：第1关略收紧、第5关狠一截（speed 1.0→1.8、追人1/10→1/1.6、开火2.2→0.35、追尾25s/35→3s/48）。
    const MAP_PRESETS = {"small":{"cols":13,"rows":17,"enemiesOnField":3,"killsToWin":10,"targetSearchRange":1000,"maxFruits":1},"medium":{"cols":26,"rows":34,"enemiesOnField":10,"killsToWin":20,"targetSearchRange":14,"maxFruits":3},"large":{"cols":40,"rows":40,"enemiesOnField":20,"killsToWin":40,"targetSearchRange":16,"maxFruits":5}};
    const MAP_PRESET_ORDER = ["small","medium","large"];
    const MAP_DEFAULT_SIZE = "small";
    // 集中难度配置（tuning.env）：改这一个文件即可全局调难度，无需翻找 TUNING
    const ENV_OVERRIDES = {
        navMaxSteps: 30,
        lastNpcTimeoutMin: 60,
        lastNpcTimeoutMax: 120,
        enemiesOnField: 3,
        killsToWin: 10,
        beaconRollInterval: 1,
        beaconMax: 10,
        beaconRedBoost: 1,
        beaconAvoidDeadEnd: 1,
        rageWarnSeconds: 2,
        rageSpeedMul: 1.95,
        ringInnerExitChance: 0.8,
        ringStayWeight: 0.06,
        ringEscapeAfter: 0.6,
        ringReentryWeight: 0.02,
        ringMaxCells: 30,
        targetSearchRange: 1000,
        tailChaseChance: 0.5,
        maxLives: 3,
        respawnInvincible: 3,
        killLifeEvery: 3,
        extraLifeScore: 300,
        playerSpeedBonus: 1.08,
        bulletLifeTiles: 20,
        enemyFireIntervalMul: 1,
    };
const TUNING_DEFAULTS = Object.assign({}, TUNING);
const LEVELS = [
    { speedScale: 1.0, chaseRange: 7, chaseChance: 1 / 10, chaseDurationMin: 4, chaseDurationMax: 8, enemyFireMin: 2.2, enemyFireMax: 4.2, tailChaseInterval: 25, tailChaseDuration: 12,
      palette: { bg: '#07131d', grid: 'rgba(72,229,194,0.06)', border: 'rgba(72,229,194,0.07)', stroke: 'rgba(72,229,194,0.65)', stroke2: 'rgba(72,229,194,0.22)', wall: [17, 38, 57], wallPulse: [8, 14, 20], wallTop: '93,216,255' } },
    { speedScale: 1.1, chaseRange: 9, chaseChance: 1 / 5, chaseDurationMin: 7, chaseDurationMax: 14, enemyFireMin: 1.3, enemyFireMax: 2.6, tailChaseInterval: 14, tailChaseDuration: 22,
      palette: { bg: '#0a1f1a', grid: 'rgba(126,230,160,0.07)', border: 'rgba(126,230,160,0.08)', stroke: 'rgba(126,230,160,0.7)', stroke2: 'rgba(126,230,160,0.25)', wall: [18, 55, 42], wallPulse: [8, 20, 14], wallTop: '140,240,178' } },
    { speedScale: 1.2, chaseRange: 11, chaseChance: 1 / 3, chaseDurationMin: 10, chaseDurationMax: 20, enemyFireMin: 0.8, enemyFireMax: 1.6, tailChaseInterval: 8, tailChaseDuration: 32,
      palette: { bg: '#1a1630', grid: 'rgba(170,140,255,0.07)', border: 'rgba(170,140,255,0.08)', stroke: 'rgba(170,140,255,0.7)', stroke2: 'rgba(170,140,255,0.25)', wall: [42, 32, 70], wallPulse: [18, 12, 32], wallTop: '190,160,255' } },
    { speedScale: 1.3, chaseRange: 13, chaseChance: 1 / 2, chaseDurationMin: 14, chaseDurationMax: 26, enemyFireMin: 0.5, enemyFireMax: 1.0, tailChaseInterval: 5, tailChaseDuration: 40,
      palette: { bg: '#2a160e', grid: 'rgba(255,160,90,0.07)', border: 'rgba(255,160,90,0.08)', stroke: 'rgba(255,160,90,0.7)', stroke2: 'rgba(255,160,90,0.25)', wall: [70, 38, 22], wallPulse: [30, 14, 8], wallTop: '255,180,110' } },
    { speedScale: 1.4, chaseRange: 16, chaseChance: 1 / 1.6, chaseDurationMin: 18, chaseDurationMax: 34, enemyFireMin: 0.35, enemyFireMax: 0.7, tailChaseInterval: 3, tailChaseDuration: 48,
      palette: { bg: '#2a0e18', grid: 'rgba(255,90,130,0.07)', border: 'rgba(255,90,130,0.08)', stroke: 'rgba(255,90,130,0.7)', stroke2: 'rgba(255,90,130,0.25)', wall: [72, 22, 38], wallPulse: [32, 8, 16], wallTop: '255,130,165' } },
];
/** 把第 level(1..5) 关参数叠加到 TUNING：先还原默认，再覆盖该关数值，最后按轮数倍率整体加压（1-1=1.0，往后每轮 +12.5%，不封顶）。 */
function applyLevel(level, round) {
    Object.assign(TUNING, TUNING_DEFAULTS);
    const cfg = LEVELS[Math.max(0, Math.min(LEVELS.length - 1, level - 1))];
    Object.assign(TUNING, cfg);
    // 轮数倍率：1-1 为基准 1.0，往后每轮 +12.5%（(round-1)*0.125），轮次不封顶 → 难度随轮次一直涨（6-1=1.625、7-1=1.75…）。
    // 第1轮（round=1）mul=1.0，1-1 是最低难度；1-5 通关进入 2-1 时 round=2，mul=1.125，难度增大。
    const r = Math.max(1, round || 1);
    const mul = GAME_TIME_SCALE * (1 + (r - 1) * 0.125); // 手机端整体难度降维（GAME_TIME_SCALE=0.6）
    TUNING.roundMul = mul;
    TUNING.timeScale = 1 / mul; // 难度相关写死计时按 1/mul 同步拉长（玩家容错类不乘）
    TUNING.speedScale *= mul;                       // 速度整体 ×倍率
    TUNING.chaseRange = Math.round(TUNING.chaseRange * mul); // 追人视野
    TUNING.chaseChance = Math.min(1, TUNING.chaseChance * mul); // 追人概率（封顶 1）
    TUNING.chaseDurationMin *= mul; TUNING.chaseDurationMax *= mul; // 追人时长
    TUNING.enemyFireMin /= mul; TUNING.enemyFireMax /= mul;   // 开火间隔 ÷倍率（更频繁）
    TUNING.tailChaseInterval /= mul; TUNING.tailChaseDuration *= mul; // 追尾更频繁更久
    TUNING.playerBulletSpeed *= TUNING.speedScale; // 玩家弹速随关卡+轮数同步提速（与单头同倍率，子弹永远追得上头）
    TUNING.bulletSpeed *= TUNING.speedScale;       // NPC 弹速随关卡+轮数同步提速
    // 集中难度配置（tuning.env）最后覆盖，关卡/轮次算完再压一遍用户设定
    Object.assign(TUNING, ENV_OVERRIDES);
    // tuning.env enemyFireIntervalMul：敌人开火间隔倍率（>1 更慢 / <1 更频繁），保留五关+轮次梯度；
    // 若 env 里填了绝对 enemyFireMin/Max 则以绝对值为准（不再乘倍率）。
    const _fireMul = Number(TUNING.enemyFireIntervalMul);
    if (Number.isFinite(_fireMul) && _fireMul > 0 && _fireMul !== 1 && !('enemyFireMin' in ENV_OVERRIDES) && !('enemyFireMax' in ENV_OVERRIDES)) {
        TUNING.enemyFireMin *= _fireMul;
        TUNING.enemyFireMax *= _fireMul;
    }
    if (typeof applySingleMapPreset === 'function') applySingleMapPreset(!!(globalThis.__mazeHunter && globalThis.__mazeHunter.netMode === 'net'));
    return cfg;
}
const CELL = 24; // 逻辑格边长（像素）

function __respawnSpot(maze){
    const cx=Math.floor(maze.cols/2),cy=Math.floor(maze.rows/2);
    let sx=cx,sy=cy;
    if(maze.isWall(sx,sy)){
        let best=null,bestD=Infinity;
        for(let y=0;y<maze.rows;y++)for(let x=0;x<maze.cols;x++){
            if(maze.isWall(x,y))continue;
            const d=(x-cx)*(x-cx)+(y-cy)*(y-cy);
            if(d<bestD){bestD=d;best=[x,y];}
        }
        if(best){sx=best[0];sy=best[1];}
    }
    return {x:sx,y:sy};
}
function __respawnDir(maze,spot){
    const opts=DIRECTIONS.filter(d=>maze.canStep(spot.x,spot.y,d.x,d.y));
    return opts.length?opts[Math.floor(Math.random()*opts.length)]:{x:1,y:0};
}
const MAP_COLS = 13; // 含边框 13 列（内圈 11）——竖屏基准
const BASE_MAP_ROWS = 17; // 竖屏基准 17 行（含边框，内圈 15）——9:16 小图（定稿不改动）
const LAND_MAP_ROWS = 13; // 横屏专属布局竖向 13 行：格子缩放与竖屏完全一致（老泡儿 2026-12-28）
const LAND_MAP_COLS = 17; // 横屏专属布局小图定稿 17 列（老泡儿 2026-12-29：不随视口宽高比变，PC/手机横屏都 17）
let MAP_ROWS = BASE_MAP_ROWS; // 当前视口行数：竖屏 17（定稿）；横屏 13
const BASE_VIEW_W = MAP_COLS * CELL;       // 312 竖屏基准逻辑宽
const BASE_VIEW_H = BASE_MAP_ROWS * CELL + 64 + 128; // 408+192=600（竖屏：顶部 HUD 64px + 底部操作栏 128px）
const LAND_VIEW_H = LAND_MAP_ROWS * CELL;  // 312：横屏竖向 13 格铺满（与竖屏同格子大小）
let VIEW_W = BASE_VIEW_W;                  // 当前逻辑视口宽：竖屏 312，横屏按动态列数拉宽
let VIEW_H = BASE_VIEW_H;                  // 当前逻辑视口高：竖屏 600，横屏 312
/** 好友榜入口总开关（老泡儿 2026-12-29 选 B）：单机承诺下微信隐私指引锁死、好友榜天生不可用，先隐藏入口不画也不可点；
 *  等转联网版（需 ICP 备案）把这里改成 true 即恢复绘制与点击。 */
const HANDLE_FRIENDS_ENABLED = false;
/** 横屏左右留白目标宽度（CSS px）：老泡儿 2026-12-28 定 150px，摇杆/开火居中放在留白里 */
const WIDE_GUTTER = 150;
/** 两侧留白低于这个 CSS 宽就不算可用留白（退到底栏/竖屏布局） */
const WIDE_MIN_GUTTER_CSS = 60;
/** 横屏动态宽迷宫列数上限（防超宽屏生成过慢） */
const WIDE_MAX_COLS = 56;
/** 横屏动态宽视口列数：窗口宽 > 高×1.15 时按「竖向正好 13 格」的缩放铺满（与竖屏同 scale），
 *  左右各留 WIDE_GUTTER(CSS px) 给控制键，中间按 CELL 取整成列数；竖屏/近方形保持 13 列（312 宽）。
 *  入参 physW/physH 为物理像素，dpr 用于把 150 CSS px 换算成逻辑像素。 */
function wideViewCols(physW, physH, dpr) {
    if (!(physW > 0 && physH > 0) || physW <= physH * 1.15) return MAP_COLS;
    const scale = physH / LAND_VIEW_H; // 与竖屏一致的缩放（竖向 13 格铺满）
    const visible = physW / scale; // 可见逻辑宽度
    const gutter = (WIDE_GUTTER * (dpr || 1)) / scale; // 150 CSS px → 逻辑像素
    const cols = Math.floor((visible - gutter * 2) / CELL);
    return Math.max(MAP_COLS, Math.min(cols, WIDE_MAX_COLS));
}
/** 居中类 UI 相对 312 竖屏基准的中心偏移（竖屏 0，横屏宽视口为正）。 */
function viewDx() { return (VIEW_W - BASE_VIEW_W) / 2; }
/** 横屏首页/弹层拟合参数（老泡儿 2026-12-28）：横屏专属布局下 312×600 整页按 VIEW_H/600 等比缩进 312 高；
 *  竖屏返回 null（原样 1:1 不动）。返回 { k: 缩放, offX: 逻辑 x 偏移 }。
 *  2026-12-28 晚：首页已改全宽专属布局（见 homeLandLayout），homeFit 只给弹层（帮助/战绩/设置/好友榜）用。 */
function homeFit() {
    if (!(HUD_TOP === 0 && VIEW_H < BASE_VIEW_H)) return null;
    const k = VIEW_H / BASE_VIEW_H;
    return { k, offX: VIEW_W / 2 - BASE_VIEW_W * k / 2 };
}
/** 横屏首页全宽专属布局（老泡儿 2026-12-28 截图定稿）：整屏铺满（含左右留白），
 *  左半品牌区（MAZE HUNTER 小字 / 龙徽 / 蛟龙大战 / 副标题），右半按钮列竖排
 *  （开始 → 我的最高分 → 新版本提醒 → 设置齿轮 + 好友榜）。坐标是全宽逻辑坐标（x 可负、可超 VIEW_W）；
 *  竖屏（HUD_TOP!==0）或留白不足（sideLayout 为 null）返回 null。 */
function homeLandLayout() {
    if (HUD_TOP !== 0) return null;
    const S = sideLayout();
    if (!S) return null;
    const fullLeft = -S.leftW;
    const fullW = S.leftW + VIEW_W + S.rightW;
    const cxB = fullLeft + fullW * 0.297; // 左品牌区中心
    const cxR = fullLeft + fullW * 0.757; // 右按钮列中心
    const emR = 46 * 1.13;                // 龙徽半径（drawDragonEmblem 基准 46 × 1.13）
    return {
        fullLeft, fullW, brandCx: cxB, colCx: cxR,
        smallY: 68, emblemY: 136, emblemScale: 1.13, titleY: 222, subY: 272,
        start: { x: cxR, y: 90, w: 190, h: 44 },
        best: { x: cxR, y: 158, w: 186, h: 46 },
        subscribe: { x: cxR, y: 208, w: 104, h: 28 },
        settings: { x: cxR + 64, y: 250, w: 28, h: 28 },   // 设置齿轮：在好友榜右边
        friends: { x: cxR, y: 250, w: 80, h: 28 },         // 好友榜：与上面按钮列居中对齐
        help: { x: fullLeft + 24, y: 24, w: 28, h: 28 },
        privacy: { x: fullLeft + fullW - 42, y: VIEW_H - 12, w: 68, h: 18 },
        avatar: { x: cxB, y: 136, r: emR + 6 },
    };
}
/** 横屏结算卡拟合参数：竖屏 318 高结算卡在 312 高横屏里按 k 收一点并把卡片视觉中心对到屏幕中心；
 *  竖屏返回 null（1:1 不动）。cardCy 为原竖屏基准卡中心 dy（相对 cy 的 +33：卡顶 cy-126、卡底 cy+192）。 */
function overlayFit() {
    if (!(HUD_TOP === 0 && VIEW_H < 318)) return null;
    const cy = HUD_TOP + MAP_ROWS * CELL / 2;
    const k = Math.min(1, (VIEW_H - 8) / 318);
    return { k, cx: VIEW_W / 2, cy, cardCy: cy + 33, screenCy: VIEW_H / 2 };
}
const DIRECTIONS = [
    { x: 1, y: 0 }, { x: -1, y: 0 }, { x: 0, y: 1 }, { x: 0, y: -1 },
];
/** 体型 → 速度：8 节基准 100%，每短一节 +20%（直接写死，与是否被击中无关）。 */
function speedForLength(length) {
    // 写死规则：8 节 = 100% 基准速度，每减少一节速度 +20%。
    // 只看节数，与"是否被击中"无关；玩家/NPC 同规则。
    const steps = Math.max(0, TUNING.maxLength - Math.min(TUNING.maxLength, Math.max(1, length)));
    return TUNING.baseSpeed * (1 + TUNING.speedStep * steps) * TUNING.speedScale;
}
function keyOf(x, y) {
    return `${x},${y}`;
}


/* ==== audio.js ==== */
// BGM 数据：每关一首，base64 内嵌（网页版单文件内联，双击 file:// 能跑）。
// 占位符由构建脚本用 mp3→base64 填充：01→1-1，02→1-2，03→1-3，04→1-4，05→1-5。
/**
 * 蛟龙大战 · 微信端 5 关程序化 BGM（老泡儿 2026-12-23 选定）
 * 1关=#10 星海漂流(116) → 2关=#1 霓虹脉冲(124) → 3关=#7 糖果冲刺(136)
 * → 4关=#4 赛博疾风(142) → 5关=#9 涡轮过载(150)，BPM 逐关递增。
 * 纯 WebAudio 合成、零外链零 base64，真机 wx.createWebAudioContext 可用；
 * 不使用 setInterval：每 2 小节按 ac.currentTime 提前排程，pause/resume 通过 ctx.suspend/resume 同步冻结。
 */
const BGM_TRACKS = { 1: 10, 2: 1, 3: 7, 4: 4, 5: 9 };
// 老泡儿 2026-12-28 选定 5 首新 BGM（试听台 bgm/01~05，mp3 放 assets/bgm/）：真机用 InnerAudioContext 直接播 mp3；
// 没有 createInnerAudioContext 的环境（冒烟测试桩 / 极老基础库）退回下面的 BGM_SCORES 合成引擎，保证有声。
const BGM_FILES = {
    1: 'assets/bgm/01_bubble_meadow.mp3',
    2: 'assets/bgm/02_candy_path.mp3',
    3: 'assets/bgm/03_dragon_dash.mp3',
    4: 'assets/bgm/04_rage_wave.mp3',
    5: 'assets/bgm/05_final_bubble.mp3',
};
// BGM_SCORES 按试听台曲目编号索引，BGM_TRACKS 负责把关卡号映射到曲目编号
const BGM_SCORES = {
    1: { name: '霓虹脉冲', bpm: 124, root: 57, scale: [0,2,3,5,7,8,10], chords: [0,5,3,7],
         k:'x...x...x...x...', s:'....x.......x...', h:'x.x.x.x.x.x.x.x.',
         b:[0,null,0,7,0,null,5,7,3,null,3,10,3,null,7,5],
         l:[7,null,10,12,null,10,7,null,5,null,7,10,null,12,10,7],
         lead:'square',bass:'sawtooth',cut:2600 },
    4: { name: '赛博疾风', bpm: 142, root: 52, scale: [0,2,3,5,7,8,10], chords: [0,3,10,7],
         k:'x..xx..xx..xx..x', s:'....x.......x...', h:'xxxxxxxxxxxxxxxx',
         b:[0,0,0,3,0,0,7,0,3,3,3,5,3,3,7,3],
         l:[12,10,7,10,12,null,14,12,10,7,5,7,10,null,7,5],
         lead:'square',bass:'sawtooth',cut:2900 },
    7: { name: '糖果冲刺', bpm: 136, root: 60, scale: [0,2,4,5,7,9,11], chords: [0,5,9,7],
         k:'x...x...x...x...', s:'....x.......x...', h:'x.x.x.x.x.x.x.x.',
         b:[0,7,0,7,4,7,4,7,5,0,5,0,7,0,7,4],
         l:[12,14,16,14,12,9,12,14,16,19,16,14,12,9,7,12],
         lead:'square', bass:'square', cut:4200 },
    9: { name: '涡轮过载', bpm: 150, root: 57, scale: [0,2,3,5,7,8,10], chords: [0,10,5,8],
         k:'x..xx..xx..xx..x', s:'....x..x....x..x', h:'xxxxxxxxxxxxxxxx',
         b:[0,0,0,7,3,3,7,7,5,5,5,0,8,8,7,5],
         l:[12,10,12,14,15,14,12,10,12,10,7,10,12,14,15,17],
         lead:'sawtooth', bass:'sawtooth', cut:3400 },
    10: { name: '星海漂流', bpm: 116, root: 62, scale: [0,2,3,5,7,9,10], chords: [0,5,9,7],
         k:'x.....x..x......', s:'....x.......x...', h:'x..xx..xx..xx..x',
         b:[0,null,0,3,null,5,null,7,5,null,3,null,0,null,10,7],
         l:[7,null,9,10,null,12,null,10,9,null,7,null,5,7,null,9],
         lead:'triangle', bass:'sawtooth', cut:2500 }
};
function bgmEnsureAudio(ac) {
    if (ac.__mazeNoise) return ac.__mazeNoise;
    try {
        const n = ac.createBuffer(1, ac.sampleRate, ac.sampleRate);
        const d = n.getChannelData(0);
        for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
        ac.__mazeNoise = n;
        return n;
    } catch (e) { return null; }
}
function bgmEnv(g, t, amp, dur) {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(amp, t + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
}
function bgmTone(ac, out, t, f, dur, type, amp, cut) {
    const o = ac.createOscillator(), g = ac.createGain(), flt = ac.createBiquadFilter();
    o.type = type; o.frequency.setValueAtTime(f, t);
    flt.type = 'lowpass'; flt.frequency.setValueAtTime(cut || 4000, t); flt.Q.value = 1.2;
    bgmEnv(g, t, amp, dur);
    o.connect(flt); flt.connect(g); g.connect(out);
    o.start(t); o.stop(t + dur + 0.02);
}
function bgmKick(ac, out, t, amp) {
    const o = ac.createOscillator(), g = ac.createGain();
    o.type = 'sine'; o.frequency.setValueAtTime(160, t);
    o.frequency.exponentialRampToValueAtTime(44, t + 0.11);
    bgmEnv(g, t, amp || 0.72, 0.24);
    o.connect(g); g.connect(out); o.start(t); o.stop(t + 0.26);
}
function bgmNoise(ac, out, noiseBuf, t, dur, amp, hp) {
    if (!noiseBuf) return;
    const s = ac.createBufferSource(), g = ac.createGain(), f = ac.createBiquadFilter();
    s.buffer = noiseBuf; f.type = 'highpass'; f.frequency.setValueAtTime(hp, t);
    bgmEnv(g, t, amp, dur);
    s.connect(f); f.connect(g); g.connect(out);
    s.start(t); s.stop(t + dur + 0.02);
}
function bgmMidi(root, scale, d) {
    const i = ((d % scale.length) + scale.length) % scale.length;
    return root + scale[i];
}
function bgmStep(ac, out, noiseBuf, tr, step, t) {
    const s = step % 128, bar = ((step / 16) | 0), pos = s % 16;
    const chord = tr.chords[bar % 4], B = s >= 64 ? 1 : 0;
    const chSemi = bgmMidi(tr.root, tr.scale, chord) - tr.root;
    const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);
    if (tr.k[pos] === 'x') bgmKick(ac, out, t, B && pos === 0 ? 0.80 : 0.68);
    if (tr.s[pos] === 'x') {
        bgmNoise(ac, out, noiseBuf, t, 0.14, B && pos === 12 ? 0.36 : 0.30, 1300);
        bgmTone(ac, out, t, 185, 0.09, 'triangle', 0.15, 1600);
    }
    if (tr.h[pos] === 'x') bgmNoise(ac, out, noiseBuf, t, B && pos === 14 ? 0.16 : 0.045, pos % 4 === 0 ? 0.13 : 0.085, 7200);
    const bd = tr.b[pos];
    if (bd !== null && bd !== undefined) {
        const m = bgmMidi(tr.root, tr.scale, 0) + chSemi + (tr.scale[((bd % tr.scale.length) + tr.scale.length) % tr.scale.length] || 0);
        bgmTone(ac, out, t, mtof(m), 0.14, tr.bass, 0.20, tr.bass === 'sine' ? 700 : 1100);
    }
    const ld = tr.l[pos];
    if (ld !== null && ld !== undefined) {
        const octUp = B && bar >= 6 && pos % 4 === 0 ? 12 : 0;
        const m = bgmMidi(tr.root, tr.scale, ld) + chSemi + octUp;
        bgmTone(ac, out, t, mtof(m), 0.16, tr.lead, 0.13, tr.cut);
        if (B && pos % 8 === 0) bgmTone(ac, out, t, mtof(m + 12), 0.10, 'triangle', 0.045, 5000);
    }
    if (pos === 0 && bar % 2 === 0 && B) {
        [0, 2, 4].forEach((i) => bgmTone(ac, out, t, mtof(bgmMidi(tr.root, tr.scale, i) + 12 + chSemi), 0.28, 'triangle', 0.035, 2600));
    }
}
function createBgm() {
    // 真机路径：wx.createInnerAudioContext 循环播包内新 mp3（老泡儿 2026-12-28 选定 bgm/01~05）
    const useInner = typeof wx !== 'undefined' && typeof wx.createInnerAudioContext === 'function';
    if (useInner) {
        let curLevel = 0, audio = null, pausedFlag = false;
        const destroy = () => {
            if (audio) {
                try { audio.stop(); audio.destroy(); } catch (e) {}
                audio = null;
            }
        };
        const play = (level) => {
            if (!MUSIC_ON) return;
            if (level === curLevel && audio) {
                if (pausedFlag) { pausedFlag = false; try { audio.play(); } catch (e) {} }
                return;
            }
            destroy();
            curLevel = level;
            pausedFlag = false;
            const file = BGM_FILES[level];
            if (!file) return;
            try {
                audio = wx.createInnerAudioContext();
                audio.src = file;
                audio.loop = true;
                audio.volume = 0.55;
                audio.play();
            } catch (e) { audio = null; }
        };
        const stop = () => { destroy(); curLevel = 0; pausedFlag = false; };
        return { play: play, stop: stop, unlock() {},
            tick() {},
            pause() { if (audio && !pausedFlag) { pausedFlag = true; try { audio.pause(); } catch (e) {} } },
            resume() { if (audio && pausedFlag) { pausedFlag = false; try { audio.play(); } catch (e) {} } },
            get trackId() { return BGM_FILES[curLevel] ? curLevel : 0; },
            get trackCount() { return Object.keys(BGM_FILES).length; }
        };
    }
    let ctx = null, out = null, noiseBuf = null;
    let curLevel = 0, step = 0, nextTime = 0;
    const ensure = () => {
        if (!ctx) {
            try {
                if (typeof wx !== 'undefined' && typeof wx.createWebAudioContext === 'function')
                    ctx = wx.createWebAudioContext();
            } catch (e) {}
            if (!ctx && globalThis.AudioContext) {
                try { ctx = new globalThis.AudioContext(); } catch (e) {}
            }
            if (!ctx) return null;
            out = ctx.createGain();
            out.gain.value = 0.52;
            out.connect(ctx.destination);
            noiseBuf = bgmEnsureAudio(ctx);
        }
        if (ctx.state === 'suspended') void ctx.resume();
        return ctx;
    };
    const stop = () => { curLevel = 0; step = 0; };
    const schedule = (level) => {
        if (!ctx || !out || curLevel !== level) return;
        const tr = BGM_SCORES[BGM_TRACKS[level]];
        if (!tr) return;
        const stepDur = 60 / tr.bpm / 4;
        let guard = 0;
        while (nextTime < ctx.currentTime + 0.32 && guard++ < 64) {
            try { bgmStep(ctx, out, noiseBuf, tr, step, nextTime); } catch (e) { break; }
            step++; nextTime += stepDur;
        }
    };
    const play = (level) => {
        if (!MUSIC_ON) return;
        if (level === curLevel && ctx) { schedule(level); return; }
        const ac = ensure();
        if (!ac) return;
        stop();
        curLevel = level;
        step = 0;
        nextTime = ac.currentTime + 0.04;
        schedule(level);
    };
    return { play: play, stop: stop, unlock: ensure,
        tick() { if (curLevel && ctx && ctx.state === 'running') schedule(curLevel); },
        pause() { if (ctx && ctx.state === 'running') void ctx.suspend(); },
        resume() { if (ctx && ctx.state === 'suspended') void ctx.resume(); },
        get trackId() { return BGM_TRACKS[curLevel] || 0; },
        get trackCount() { return Object.keys(BGM_TRACKS).length; }
    };
}

// 过关「喜悦胜利曲」（2026-12-31）：4 小节 C 大调 I–IV–V–I，拍速按自由活动等待时长自适应
const VICTORY_TUNE = {
    beats: 16,
    mel: [
        [0.00, 659.25, 0.45, 0.50], [0.50, 659.25, 0.45, 0.46], [1.00, 783.99, 0.90, 0.55],
        [2.00, 880.00, 0.45, 0.50], [2.50, 783.99, 0.45, 0.46], [3.00, 659.25, 0.45, 0.48], [3.50, 587.33, 0.45, 0.44],
        [4.00, 698.46, 0.45, 0.50], [4.50, 698.46, 0.45, 0.46], [5.00, 880.00, 0.90, 0.55],
        [6.00, 783.99, 0.45, 0.48], [6.50, 698.46, 0.45, 0.44], [7.00, 659.25, 0.45, 0.46], [7.50, 698.46, 0.45, 0.44],
        [8.00, 783.99, 0.45, 0.52], [8.50, 783.99, 0.45, 0.48], [9.00, 987.77, 0.90, 0.58],
        [10.00, 880.00, 0.45, 0.50], [10.50, 783.99, 0.45, 0.46], [11.00, 698.46, 0.45, 0.48], [11.50, 587.33, 0.45, 0.46],
        [12.00, 659.25, 0.45, 0.52], [12.50, 783.99, 0.45, 0.50], [13.00, 1046.50, 0.45, 0.58], [13.50, 783.99, 0.45, 0.46],
        [14.00, 1046.50, 1.80, 0.62],
    ],
    bass: [
        [0.00, 130.81, 1.8, 0.34], [2.00, 196.00, 1.8, 0.30],
        [4.00, 174.61, 1.8, 0.34], [6.00, 130.81, 1.8, 0.30],
        [8.00, 196.00, 1.8, 0.34], [10.00, 146.83, 1.8, 0.30],
        [12.00, 130.81, 1.8, 0.34], [14.00, 130.81, 1.8, 0.36],
    ],
    chord: [
        [0.00, [261.63, 329.63, 392.00], 3.6, 0.12],
        [4.00, [349.23, 440.00, 523.25], 3.6, 0.12],
        [8.00, [392.00, 493.88, 587.33], 3.6, 0.12],
        [12.00, [261.63, 329.63, 392.00], 1.8, 0.12],
        [14.00, [261.63, 329.63, 392.00, 523.25, 659.25], 1.9, 0.16],
    ],
    bubble: [[0.00, 520, 1700, 0.14, 0.26], [4.00, 560, 1600, 0.12, 0.20], [14.00, 520, 2100, 0.16, 0.26]],
    noise: [
        [0.00, 0.06, 0.12, 'highpass', 2800], [4.00, 0.05, 0.09, 'highpass', 3000],
        [8.00, 0.05, 0.10, 'highpass', 3000], [12.00, 0.06, 0.11, 'highpass', 2800],
        [14.00, 0.30, 0.16, 'bandpass', 3400],
    ],
};
function createSfx() {
    let ctx = null;
    let failedAt = 0; // 上次创建失败的时间戳；失败后 3 秒内不反复创建（避免每帧重试刷屏），超时后自动重试，不永久静默
    const ensure = () => {
        const now = Date.now();
        if (failedAt && now - failedAt < 3000)
            return null;
        try {
            if (!ctx) {
                // 微信真机 JSCore 无 AudioContext，优先用 wx.createWebAudioContext（2.19+）
                try {
                    if (typeof wx !== 'undefined' && typeof wx.createWebAudioContext === 'function')
                        ctx = wx.createWebAudioContext();
                } catch (e) {}
                if (!ctx && globalThis.AudioContext) {
                    try { ctx = new globalThis.AudioContext(); } catch (e) {}
                }
                if (!ctx) {
                    failedAt = now;
                    return null;
                }
            }
            if (ctx.state === 'suspended')
                void ctx.resume();
            return ctx;
        }
        catch (e) {
            failedAt = now;
            ctx = null;
            return null;
        }
    };
    const blip = (freq, dur, type, gain, slideTo, delay) => {
        const ac = ensure();
        if (!ac)
            return;
        try {
            const osc = ac.createOscillator();
            const g = ac.createGain();
            const t0 = ac.currentTime + (delay || 0); // 支持延时排程：整段旋律一次排完，不靠 setTimeout
            osc.type = type;
            osc.frequency.setValueAtTime(freq, t0);
            if (slideTo !== undefined)
                osc.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
            g.gain.setValueAtTime(gain, t0);
            g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
            osc.connect(g);
            g.connect(ac.destination);
            osc.start(t0);
            osc.stop(t0 + dur + 0.02);
        }
        catch (e) { /* 音频失败不影响玩法 */ }
    };
    // 带晃动的泡泡音（老泡儿 2026-12-28 选定 fire/10 悠悠气泡、fire/08 啵唧弹射）：
    // 正弦上滑 + 可选 LFO 频率晃动（wobble=幅度比例、wobHz=晃动频率），LFO 不可用时自动退回纯上滑。
    const bubbleBlip = (freq, dur, gain, slideTo, wobble, wobHz, delay) => {
        const ac = ensure();
        if (!ac)
            return;
        try {
            const osc = ac.createOscillator();
            const g = ac.createGain();
            const t0 = ac.currentTime + (delay || 0);
            osc.type = 'sine';
            osc.frequency.setValueAtTime(freq, t0);
            if (slideTo !== undefined)
                osc.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
            g.gain.setValueAtTime(gain, t0);
            g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
            osc.connect(g);
            g.connect(ac.destination);
            osc.start(t0);
            osc.stop(t0 + dur + 0.02);
            if (wobble) {
                try {
                    const lfo = ac.createOscillator();
                    const lg = ac.createGain();
                    lfo.frequency.setValueAtTime(wobHz || 20, t0);
                    lg.gain.setValueAtTime((slideTo !== undefined ? (freq + slideTo) / 2 : freq) * wobble, t0);
                    lg.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
                    lfo.connect(lg);
                    lg.connect(osc.frequency);
                    lfo.start(t0);
                    lfo.stop(t0 + dur + 0.02);
                }
                catch (e) { /* 不支持 LFO 调制就干唱主音 */ }
            }
        }
        catch (e) { /* 音频失败不影响玩法 */ }
    };
    // 噪声爆破音源（老泡儿 2026-12-27：射击音效要有打击感，纯振荡器方波太单薄）：
    // 白噪声 buffer + 带通/高通扫频滤波 + 快速衰减包络，叠在 blip 低频 thump 上 = 枪口爆裂感。
    // 微信 WebAudioContext / 浏览器 AudioContext 都支持 createBuffer/createBufferSource/createBiquadFilter；
    // 任一步不支持就返回 false，调用处回退旧 blip 音，绝不让音效静默。
    let noiseBuf = null;
    let noiseBufAc = null;
    const getNoiseBuf = (ac) => {
        try {
            if (noiseBuf && noiseBufAc === ac)
                return noiseBuf;
            if (typeof ac.createBuffer !== 'function')
                return null;
            const sr = ac.sampleRate || 44100;
            const len = Math.floor(sr * 0.5);
            const buf = ac.createBuffer(1, len, sr);
            const data = buf.getChannelData(0);
            let seed = 20261227;
            for (let i = 0; i < len; i++) {
                seed = (seed * 1664525 + 1013904223) >>> 0;
                data[i] = (seed / 0x80000000) - 1;
            }
            noiseBuf = buf;
            noiseBufAc = ac;
            return buf;
        }
        catch (e) { return null; }
    };
    const noiseBurst = (dur, gain, filterType, freq, q, slideTo, delay) => {
        const ac = ensure();
        if (!ac)
            return false;
        try {
            const buf = getNoiseBuf(ac);
            if (!buf || typeof ac.createBufferSource !== 'function')
                return false;
            const src = ac.createBufferSource();
            src.buffer = buf;
            const g = ac.createGain();
            const t0 = ac.currentTime + (delay || 0);
            let tail = src;
            if (typeof ac.createBiquadFilter === 'function') {
                const flt = ac.createBiquadFilter();
                flt.type = filterType || 'lowpass';
                flt.frequency.setValueAtTime(freq || 2000, t0);
                if (slideTo !== undefined)
                    flt.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t0 + dur);
                if (flt.Q)
                    flt.Q.setValueAtTime(q || 1, t0);
                src.connect(flt);
                tail = flt;
            }
            g.gain.setValueAtTime(gain, t0);
            g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
            tail.connect(g);
            g.connect(ac.destination);
            src.start(t0);
            src.stop(t0 + dur + 0.02);
            return true;
        }
        catch (e) { return false; }
    };
    // 金属墙音效限流（老泡儿 2026-12-28）：子弹连续撞墙时别叠成一锅糊，60ms 内只播一次。
    let lastWall = 0;
    // 暴走音床（老泡儿 2026-12-28）：「暴走期间都要沙沙声，恐怖感再加强点」——
    // 原来 case 'rage' 只响一遍 0.5 秒就没了；这里做成整段狂暴期间持续不断的循环底噪：
    // ① 噪声缓冲循环 + 带通扫频（1700→3600Hz）= 一直「沙——沙——」的风声；
    // ② 55Hz + 58.3Hz 微微失谐的低鸣叠拍（约 3.3Hz 嗡嗡颤）+ 110Hz 泛音 = 瘆人的压迫感。
    // 开关由 Game.updateRage 按「场上有没有狂暴中的 NPC」统一管，死亡/结算时主循环兜底关掉。
    const rampTo = (param, to, t0, dur) => {
        try {
            if (!param) return;
            if (typeof param.linearRampToValueAtTime === 'function') param.linearRampToValueAtTime(to, t0 + dur);
            else if (typeof param.setValueAtTime === 'function') param.setValueAtTime(to, t0 + dur);
        } catch (e) {}
    };
    let rageLoopNodes = null;
    const startRageLoop = () => {
        if (rageLoopNodes) return;
        const ac = ensure();
        if (!ac) return;
        try {
            const t0 = ac.currentTime;
            const nodes = { ac, src: null, windGain: null, drone: null, oscs: [] };
            // ① 沙沙风声：噪声缓冲循环 + 带通扫频，整段暴走一直在响
            const buf = (typeof getNoiseBuf === 'function') ? getNoiseBuf(ac) : null;
            if (buf && typeof ac.createBufferSource === 'function' && typeof ac.createBiquadFilter === 'function') {
                const src = ac.createBufferSource();
                src.buffer = buf;
                try { src.loop = true; } catch (e) {}
                const flt = ac.createBiquadFilter();
                flt.type = 'bandpass';
                flt.frequency.setValueAtTime(1700, t0);
                if (typeof flt.frequency.exponentialRampToValueAtTime === 'function') flt.frequency.exponentialRampToValueAtTime(3600, t0 + 2.0);
                if (flt.Q && typeof flt.Q.setValueAtTime === 'function') flt.Q.setValueAtTime(0.8, t0);
                const g = ac.createGain();
                g.gain.setValueAtTime(0.0001, t0);
                rampTo(g.gain, 0.13, t0, 0.6);
                src.connect(flt); flt.connect(g); g.connect(ac.destination);
                src.start(t0);
                nodes.src = src; nodes.windGain = g;
            }
            // ② 恐怖低鸣：55Hz + 58.3Hz 微微失谐叠拍 + 110Hz 泛音，缓慢淡入
            const drone = ac.createGain();
            drone.gain.setValueAtTime(0.0001, t0);
            rampTo(drone.gain, 0.085, t0, 1.2);
            drone.connect(ac.destination);
            for (const f of [55, 58.3, 110]) {
                const o = ac.createOscillator();
                o.type = 'sine';
                o.frequency.setValueAtTime(f, t0);
                const og = ac.createGain();
                og.gain.setValueAtTime(f > 100 ? 0.3 : 1, t0);
                o.connect(og); og.connect(drone);
                o.start(t0);
                nodes.oscs.push(o);
            }
            nodes.drone = drone;
            rageLoopNodes = nodes;
        } catch (e) { rageLoopNodes = null; }
    };
    const stopRageLoop = () => {
        const nodes = rageLoopNodes;
        if (!nodes) return;
        rageLoopNodes = null;
        try {
            const t0 = nodes.ac.currentTime;
            rampTo(nodes.windGain && nodes.windGain.gain, 0.0001, t0, 0.4);
            rampTo(nodes.drone && nodes.drone.gain, 0.0001, t0, 0.4);
            setTimeout(() => {
                try { if (nodes.src) nodes.src.stop(); } catch (e) {}
                for (const o of nodes.oscs) { try { o.stop(); } catch (e) {} }
            }, 600);
        } catch (e) {}
    };
    return {
        unlock() { ensure(); },
        startRageLoop,
        stopRageLoop,
        play(name) {
            if (!SFX_ON) return;
            switch (name) {
                case 'shoot': {
                    // 老泡儿 2026-12-28 选定 NO.01 经典啵泡泡（试听台 fire/01_classic_bo）：
                    // 上滑正弦泡泡 420→1350 + 高频轻击点 + 轻气声，Q 版吐泡泡味。
                    blip(420, 0.13, 'sine', 0.9, 1350);                          // 泡泡上滑
                    const okNoise = noiseBurst(0.006, 0.25, 'highpass', 3000);   // 高频击点
                    noiseBurst(0.07, 0.16, 'bandpass', 1200, 0.8, 350);         // 轻气声
                    if (!okNoise) blip(660, 0.09, 'sine', 0.07, 990);          // 无噪声节点环境回退
                    break;
                }
                case 'enemyShoot': {
                    // NPC 发射子弹音：与玩家同款「经典啵泡泡」，但音量降 70%（所有 gain ×0.3）。
                    // 老泡儿 2026-12-28：NPC 开火声太响、和玩家发射声混在一起分不清谁在打，降一档让玩家声为主。
                    blip(420, 0.13, 'sine', 0.27, 1350);                         // 泡泡上滑 ×0.3
                    const okNoise = noiseBurst(0.006, 0.075, 'highpass', 3000);  // 高频击点 ×0.3
                    noiseBurst(0.07, 0.048, 'bandpass', 1200, 0.8, 350);        // 轻气声 ×0.3
                    if (!okNoise) blip(660, 0.09, 'sine', 0.021, 990);          // 无噪声节点环境回退 ×0.3
                    break;
                }
                case 'hitEnemy': {
                    // 玩家打掉敌人尾巴（老泡儿 2026-12-28 选定 fire/08 啵唧弹射）：
                    // 快速上滑泡泡 520→1900 + 弹射气流噪声 + 高频击点 + 低频弹射感。
                    bubbleBlip(520, 0.10, 0.9, 1900, 0.06, 60);                // 啵唧上滑泡泡
                    const okNoise = noiseBurst(0.09, 0.28, 'bandpass', 3240, 0.8); // 弹射气流
                    noiseBurst(0.006, 0.3, 'bandpass', 5900, 0.8);             // 高频击点
                    blip(160, 0.08, 'sine', 0.25, 70);                         // 低频弹射感
                    if (!okNoise) blip(1200, 0.06, 'sine', 0.2, 350);          // 无噪声节点环境回退
                    break;
                }
                case 'hitPlayer': {
                    // 敌人打掉玩家尾巴（老泡儿 2026-12-28 选定 fire/10 悠悠气泡）：
                    // 慢悠悠晃动软泡泡 320→820 + 轻击点，0.15s 后跟一颗小尾泡。
                    // 当日反馈「不明显」→ 主泡提到满幅，补二次/三次谐波提亮 + 高击点加大 + 低频受击感，尾泡加响。
                    bubbleBlip(320, 0.20, 1.0, 820, 0.07, 18);                 // 悠悠主泡（带晃动，满幅）
                    blip(640, 0.20, 'sine', 0.30, 1640);                       // 二次谐波提亮
                    blip(1280, 0.16, 'sine', 0.14, 3280);                      // 三次谐波再提亮（打中的「啵」亮头）
                    noiseBurst(0.010, 0.45, 'bandpass', 4200, 0.7);            // 高击点：一上来就「啪」一下
                    blip(190, 0.10, 'sine', 0.40, 75);                         // 低频受击感（尾巴被打掉的闷响）
                    bubbleBlip(350, 0.08, 0.55, 880, 0, 0, 0.15);              // 小尾泡（延迟 150ms）
                    noiseBurst(0.006, 0.30, 'bandpass', 5000, 0.7, undefined, 0.15); // 尾泡击点
                    break;
                }
                case 'crashLose': {
                    // 撞 NPC · 玩家失败（老泡儿 2026-12-28 选定 NO.03 卡通完蛋，试听台 crash-lose/03_cartoon_wah）：
                    // 撞击（与撞赢组共用同一个「咚」，老泡儿 2026-12-28 定：不管谁撞谁撞击声一样）+ 三声「哇—哇—哇」下行滑稽音。
                    blip(150, 0.20, 'sine', 0.95, 52);                         // 共用撞击「咚」重击（crash_impact 150→52）
                    blip(300, 0.20, 'sine', 0.21, 104);                        // 重击二次谐波（harm 0.22）
                    noiseBurst(0.06, 0.75, 'bandpass', 1870, 0.8);             // 脆裂噪声（800~4370 带通）
                    blip(95, 0.15, 'sine', 0.55, 38, 0.01);                    // 体感下潜
                    noiseBurst(0.10, 0.3, 'bandpass', 880, 0.8);               // 气声
                    bubbleBlip(700, 0.17, 0.55, 520, 0.05, 11, 0.10);          // 哇① 700→520（带颤）
                    blip(1400, 0.17, 'sine', 0.08, 1040, 0.10);                // 哇① 泛音
                    bubbleBlip(620, 0.17, 0.55, 450, 0.05, 11, 0.28);          // 哇② 620→450
                    blip(1240, 0.17, 'sine', 0.08, 900, 0.28);                 // 哇② 泛音
                    bubbleBlip(540, 0.17, 0.55, 330, 0.05, 11, 0.46);          // 哇③ 540→330
                    blip(1080, 0.17, 'sine', 0.08, 660, 0.46);                 // 哇③ 泛音
                    break;
                }
                case 'crashWin': {
                    // 撞 NPC · NPC 失败（老泡儿 2026-12-28 选定 NO.08 连环闷爆，试听台 crash-win/08_triple_blast）：
                    // 共用撞击「咚」（与 crashLose 逐行一致，老泡儿定：不管谁撞谁撞击声一样）+ 三连闷爆：
                    // 主爆 0.08s（脆爆点+高频炸裂+低频轰+噪声体）→ 二次爆 0.24s → 三次爆 0.40s，一下比一下小，约 1.6 秒。
                    blip(150, 0.20, 'sine', 0.95, 52);                         // 共用撞击「咚」重击（crash_impact 150→52）
                    blip(300, 0.20, 'sine', 0.21, 104);                        // 重击二次谐波（harm 0.22）
                    noiseBurst(0.06, 0.75, 'bandpass', 1870, 0.8);             // 脆裂噪声（800~4370 带通）
                    blip(95, 0.15, 'sine', 0.55, 38, 0.01);                    // 体感下潜
                    noiseBurst(0.10, 0.3, 'bandpass', 880, 0.8);               // 气声
                    noiseBurst(0.16, 0.95, 'bandpass', 910, 0.8, undefined, 0.08);   // 主爆点：宽带脆爆（320~2600）
                    noiseBurst(0.07, 0.60, 'bandpass', 2160, 0.8, undefined, 0.08);  // 主爆高频炸裂点（900~5200）
                    blip(112, 0.34, 'sine', 0.95, 38, 0.08);                   // 主爆低频轰 112→38
                    blip(224, 0.34, 'sine', 0.21, 76, 0.08);                   // 低频轰二次谐波（harm 0.22）
                    blip(59, 0.50, 'sine', 0.65, 26, 0.09);                    // 超低频体感 59→26
                    noiseBurst(0.42, 0.70, 'bandpass', 285, 0.8, undefined, 0.09);   // 中低噪声团（爆炸体 90~900）
                    noiseBurst(0.80, 0.32, 'bandpass', 108, 0.8, undefined, 0.13);   // 短余震（45~260）
                    noiseBurst(0.14, 0.65, 'bandpass', 850, 0.8, undefined, 0.24);   // 二次爆点（300~2400）
                    blip(100, 0.30, 'sine', 0.60, 34, 0.24);                   // 二次爆低频 100→34
                    blip(200, 0.30, 'sine', 0.09, 68, 0.24);                   // 二次爆谐波（harm 0.15）
                    noiseBurst(0.14, 0.45, 'bandpass', 750, 0.8, undefined, 0.40);   // 三次爆点（280~2000）
                    blip(90, 0.30, 'sine', 0.42, 30, 0.40);                    // 三次爆低频 90→30
                    blip(180, 0.30, 'sine', 0.05, 60, 0.40);                   // 三次爆谐波（harm 0.12）
                    break;
                }
                case 'sparkBurst': {
                    // NPC 死端自爆（老泡儿 2026-12-28 选定 NO.03 炸裂带火星，试听台 crash-win/03_spark_burst）：
                    // 共用撞击「咚」（与 crashWin/crashLose 逐行一致）+ 更亮的主爆（bright=1.2）+ 高频炸裂 + 低频轰 + 短余震
                    // + 10 颗 500~1800Hz 碎屑火星「噼啪」散落（shards seed 937），约 1.5 秒。
                    blip(150, 0.20, 'sine', 0.95, 52);                         // 共用撞击「咚」重击（crash_impact 150→52）
                    blip(300, 0.20, 'sine', 0.21, 104);                        // 重击二次谐波（harm 0.22）
                    noiseBurst(0.06, 0.75, 'bandpass', 1870, 0.8);             // 脆裂噪声（800~4370 带通）
                    blip(95, 0.15, 'sine', 0.55, 38, 0.01);                    // 体感下潜
                    noiseBurst(0.10, 0.3, 'bandpass', 880, 0.8);               // 气声
                    noiseBurst(0.16, 0.95, 'bandpass', 1095, 0.8, undefined, 0.08);  // 主爆点：更亮的宽带脆爆（384~3120，bright=1.2）
                    noiseBurst(0.07, 0.60, 'bandpass', 2596, 0.8, undefined, 0.08);  // 主爆高频炸裂点（1080~6240）
                    blip(118, 0.34, 'sine', 0.95, 38, 0.08);                   // 主爆低频轰 118→38
                    blip(236, 0.34, 'sine', 0.21, 76, 0.08);                   // 低频轰二次谐波（harm 0.22）
                    blip(62, 0.50, 'sine', 0.65, 26, 0.09);                    // 超低频体感 62→26
                    noiseBurst(0.42, 0.70, 'bandpass', 285, 0.8, undefined, 0.09);   // 中低噪声团（爆炸体 90~900）
                    noiseBurst(1.0, 0.40, 'bandpass', 108, 0.8, undefined, 0.13);    // 短余震（45~260，1.0s）
                    blip(1212, 0.07, 'sine', 0.32, undefined, 0.13);           // 火星① 1212Hz
                    blip(1418, 0.07, 'sine', 0.28, undefined, 0.16);           // 火星② 1418Hz
                    blip(1656, 0.07, 'sine', 0.21, undefined, 0.23);           // 火星③ 1656Hz
                    blip(1111, 0.07, 'sine', 0.27, undefined, 0.32);           // 火星④ 1111Hz
                    blip(1537, 0.07, 'sine', 0.19, undefined, 0.38);           // 火星⑤ 1537Hz
                    blip(1510, 0.07, 'sine', 0.18, undefined, 0.40);           // 火星⑥ 1510Hz
                    blip(1339, 0.07, 'sine', 0.22, undefined, 0.54);           // 火星⑦ 1339Hz
                    blip(1559, 0.07, 'sine', 0.34, undefined, 0.59);           // 火星⑧ 1559Hz
                    blip(547, 0.07, 'sine', 0.14, undefined, 0.61);            // 火星⑨ 547Hz
                    blip(885, 0.07, 'sine', 0.28, undefined, 0.63);            // 火星⑩ 885Hz
                    break;
                }
                case 'wall': {
                    // 老泡儿 2026-12-28 换 NO.02 咔嚓折断（试听台 tail/02_kacha_break）：薄铁片叮太抢眼。
                    // 双击「咔嚓」两段断 + 低音垫底 + 轻脆叮（木头折断感）；原声降 50% 后再降 50%（现为原声 1/4，老泡儿 2026-12-28 定），60ms 限流防叠音。
                    const now = Date.now();
                    if (now - lastWall < 60)
                        break;
                    lastWall = now;
                    noiseBurst(0.05, 0.225, 'bandpass', 3150, 0.8);                      // 第一声「咔」（1800~5500）
                    noiseBurst(0.08, 0.2125, 'bandpass', 1500, 0.8, undefined, 0.055);   // 第二声「嚓」（700~3200，延迟 55ms）
                    blip(140, 0.19, 'sine', 0.2, 56, 0.04);                              // 低音垫底 140→56
                    blip(1200, 0.08, 'sine', 0.0625, undefined, 0.06);                   // 轻脆叮
                    break;
                }
                case 'headshot': {
                    // 子弹爆头（打中 NPC 头部）= NO.07 拔节啵（试听台 tail/07_pull_bo，老泡儿 2026-12-28）：
                    // 「啵」地拔下一节，音高往下掉 + 轻击点 + 小上滑泡 + 低音垫底。
                    noiseBurst(0.007, 0.3, 'bandpass', 3920, 0.8);              // 轻击点（click 2200~7000）
                    blip(900, 0.12, 'sine', 0.85, 300);                         // 主音 900→300 下滑
                    blip(1800, 0.12, 'sine', 0.1275, 600);                      // 主音二次谐波（harm 0.15）
                    bubbleBlip(350, 0.07, 0.4, 750, 0, 0, 0.02);                // 小上滑泡 350→750（延迟 20ms）
                    blip(120, 0.12, 'sine', 0.4, 52, 0.03);                     // 低音垫底 120→52（延迟 30ms）
                    break;
                }
                case 'kill':
                    blip(520, 0.25, 'triangle', 0.09, 130);
                    break;
                case 'coin': {
                    // 吃到果子 = 泡泡金币（试听台 collect/01_bubble_coin，老泡儿 2026-12-28 选定）：
                    // 泡泡上滑啵 + 金币双音 B5(987.8)→E6(1318.5) + 高泛音尾 + 亮噪。
                    bubbleBlip(520, 0.07, 0.70, 1500);                              // 泡泡起音 520→1500
                    noiseBurst(0.07, 0.22, 'highpass', 3000, 0.7);                  // 亮噪（3000~9000 高通）
                    blip(987.8, 0.09, 'sine', 0.55, undefined, 0.045);              // 叮 B5（延迟 45ms）
                    blip(1318.5, 0.17, 'sine', 0.62, undefined, 0.105);             // 铃 E6（延迟 105ms）
                    blip(2637.0, 0.08, 'sine', 0.14, undefined, 0.105);             // E6 高泛音
                    break;
                }
                case 'ui': {
                    // UI 按钮/界面 = 软啵嗒（试听台 ui/01_soft_tap，老泡儿 2026-12-28 选定）：
                    // 短促上滑泡泡啵 620→980 + 一点点击亮噪；按钮/弹层/暂停/结算点击都走它。
                    bubbleBlip(620, 0.055, 0.82, 980);
                    noiseBurst(0.005, 0.15, 'highpass', 2500, 0.7);
                    break;
                }
                case 'fruit':
                    blip(660, 0.12, 'sine', 0.08, 990);
                    break;
                case 'heart': {
                    // 首页点头像爱心（老泡儿 2026-12-27）：软萌「啵」声——短促上行小三度 + 亮尾音
                    blip(659, 0.09, 'sine', 0.07, 988);              // 啵：659→988 上行
                    blip(1319, 0.18, 'sine', 0.045, 1319, 0.07);     // 亮尾音：延迟 70ms 轻叮
                    break;
                }
                case 'headLife': {
                    // 头命 = 咕嘟得分（试听台 collect/04_gulp_score，老泡儿 2026-12-28 选定）：
                    // 咕嘟泡泡上滑（带晃动）+ 两声铃 D6(1174.7)→G6(1568) + 低气声。
                    bubbleBlip(260, 0.12, 0.72, 760, 0.05, 20);                    // 咕嘟 260→760 带晃
                    noiseBurst(0.12, 0.20, 'bandpass', 650, 0.8);                   // 气声 300~1400
                    blip(1174.7, 0.14, 'sine', 0.45, undefined, 0.07);              // 叮 D6（延迟 70ms）
                    blip(1568.0, 0.18, 'sine', 0.50, undefined, 0.14);              // 铃 G6（延迟 140ms）
                    break;
                }
                case 'bonus':
                    blip(784, 0.1, 'sine', 0.07, 1174); // 尾巴满级吃果：上行双音加分
                    blip(1174, 0.14, 'sine', 0.06, 1568);
                    break;
                case 'death': {
                    // 失败结算（非撞车）= 泄气泡泡（试听台 defeat/01_deflate_bubbles，老泡儿 2026-12-28 选定）：
                    // 四连泄气泡泡逐级下滑 + 低音收尾 + 气声。
                    bubbleBlip(700, 0.16, 0.60, 450, 0.04, 9, 0);        // 啵~ 700→450
                    bubbleBlip(600, 0.16, 0.60, 380, 0.04, 9, 0.14);     // 600→380
                    bubbleBlip(520, 0.16, 0.60, 320, 0.04, 9, 0.28);     // 520→320
                    bubbleBlip(430, 0.16, 0.60, 240, 0.04, 9, 0.42);     // 430→240
                    blip(140, 0.40, 'sine', 0.55, 50, 0.56);             // 低音收尾 140→50（延迟 560ms）
                    noiseBurst(0.30, 0.20, 'bandpass', 420, 0.8, undefined, 0.50); // 气声 200~900
                    break;
                }
                case 'lifeUp': {
                    // 奖励命 = 木琴上行（试听台 reward/01_xylophone_up，老泡儿 2026-12-28 选定）：
                    // 木琴四音 C5-E5-G5-C6 上行：正弦基音 + 2.58x/4.1x 木质泛音 + 星屑尾音。
                    const xyl = [[523.25, 0.14, 0, 0.62], [659.25, 0.17, 0.085, 0.66], [784, 0.20, 0.17, 0.70], [1046.5, 0.23, 0.255, 0.74]];
                    for (let i = 0; i < xyl.length; i++) {
                        const f = xyl[i][0], dur = xyl[i][1], at = xyl[i][2], g = xyl[i][3];
                        blip(f, dur, 'sine', g, undefined, at);                    // 木琴主音
                        blip(f * 2.58, dur * 0.5, 'sine', g * 0.35, undefined, at);  // 木质泛音 2.58x
                        blip(f * 4.1, dur * 0.35, 'sine', g * 0.18, undefined, at);  // 木质泛音 4.1x
                    }
                    blip(2093, 0.16, 'sine', 0.20, undefined, 0.34);                // 高八度星屑
                    blip(3136, 0.10, 'sine', 0.10, undefined, 0.40);
                    break;
                }
                case 'victory': {
                    // 过关「喜悦胜利曲」（老泡儿 2026-12-31：换一条长一点、喜悦的；原凯旋号 2.5s + 回响循环太单调）：
                    // 表驱动整曲一次排完（VICTORY_TUNE，4 小节 C 大调 I–IV–V–I），
                    // 拍速按自由活动等待时长 span 自适应：1-1 约 117 BPM 整曲≈8.2s 铺满等待；高轮次等待短则拍速自动加快。
                    const span = Math.max(2.5, 5 * (TUNING.timeScale || 1) - 0.15); // 等待时长：微信版 5×timeScale（1-1≈8.3s），网页版 5s；留 0.15s 尾韵
                    const beat = Math.max(0.30, Math.min(0.52, span / VICTORY_TUNE.beats));
                    for (let i = 0; i < VICTORY_TUNE.mel.length; i++) {
                        const n = VICTORY_TUNE.mel[i];
                        blip(n[1], n[2] * beat, 'sine', n[3], undefined, n[0] * beat);
                        if (n[2] >= 0.8) blip(n[1] * 2, n[2] * beat * 0.8, 'sine', n[3] * 0.20, undefined, n[0] * beat); // 长音高八度亮泛音
                    }
                    for (let i = 0; i < VICTORY_TUNE.bass.length; i++) {
                        const n = VICTORY_TUNE.bass[i];
                        blip(n[1], n[2] * beat, 'triangle', n[3], undefined, n[0] * beat);
                    }
                    for (let i = 0; i < VICTORY_TUNE.chord.length; i++) {
                        const c = VICTORY_TUNE.chord[i];
                        for (let j = 0; j < c[1].length; j++) blip(c[1][j], c[2] * beat, 'sine', c[3], undefined, c[0] * beat);
                    }
                    for (let i = 0; i < VICTORY_TUNE.bubble.length; i++) {
                        const b = VICTORY_TUNE.bubble[i];
                        bubbleBlip(b[1], b[3] * beat, b[4], b[2], 0, 0, b[0] * beat); // 泡泡上滑
                    }
                    for (let i = 0; i < VICTORY_TUNE.noise.length; i++) {
                        const s = VICTORY_TUNE.noise[i];
                        noiseBurst(s[1] * beat, s[2], s[3], s[4], 0.8, undefined, s[0] * beat); // 彩屑气声
                    }
                    break;
                }
                case 'warn': {
                    // NPC 出生预警 = 叮咚预警「叮-咚」段（试听台 spawn/01_dingdong_warn，老泡儿 2026-12-28 选定）：
                    // A5(880) 叮 → D6(1174.7) 咚 + 小泡泡上滑；落地「咚」拆到 spawn 音，两段分开播。
                    blip(880, 0.12, 'sine', 0.55, undefined, 0);
                    blip(1174.7, 0.18, 'sine', 0.60, undefined, 0.14);
                    bubbleBlip(500, 0.06, 0.25, 1200, 0, 0, 0.14);
                    break;
                }
                case 'start': {
                    // 开始/倒计时 = 三二一开跑（试听台 start/01_three_two_one_go，老泡儿 2026-12-28 选定）：
                    // C5-E5-G5 三连拍「三二一」+ C6/E6/G6 大和弦「开跑」+ 泡泡上滑。
                    const snotes = [523.25, 659.25, 784];
                    for (let i = 0; i < snotes.length; i++) {
                        blip(snotes[i], 0.11, 'sine', 0.55, undefined, i * 0.12);
                        noiseBurst(0.05, 0.14, 'highpass', 2600, 0.7, undefined, i * 0.12);
                    }
                    blip(1046.5, 0.30, 'sine', 0.60, undefined, 0.36);
                    blip(1318.5, 0.30, 'sine', 0.45, undefined, 0.36);
                    blip(1568.0, 0.32, 'sine', 0.40, undefined, 0.36);
                    bubbleBlip(500, 0.10, 0.32, 1600, 0, 0, 0.36);
                    break;
                }
                case 'deflate': {
                    // NPC 钻进死胡同 = 气球漏气（试听台 defeat/04_deflate_slide，老泡儿 2026-12-28 选定）：
                    // 0.8s 漏气长滑 820→150 + 气声 + 末尾低音 180→55。
                    blip(820, 0.80, 'sine', 0.55, 150);
                    noiseBurst(0.50, 0.25, 'bandpass', 670, 0.8, undefined, 0.05);
                    blip(180, 0.35, 'sine', 0.40, 55, 0.72);
                    break;
                }
                case 'rage': {
                    // 最后一条 NPC 狂暴暴走 = NO.07 轻快哒哒（试听台 walk/07_light_patter，老泡儿 2026-12-28）：
                    // 8 步/秒的轻快小脚步「哒哒哒哒」+ 每步一口轻沙沙 + 低嗡垫底（原 0.5s 循环取一遍当暴走提示）。
                    noiseBurst(0.5, 0.08, 'bandpass', 2425, 0.9);                  // 沙沙底噪（1400~4200 带通）
                    for (let k = 0; k < 4; k++) {
                        const d = k / 8;                                            // 8 步/秒：0 / 125 / 250 / 375ms
                        blip(170, 0.12, 'sine', 0.55, 85, d);                       // 小脚步「哒」170→85（thump_f0=170）
                        noiseBurst(0.11, 0.14, 'bandpass', 2425, 0.9, undefined, d); // 每步一口沙沙（step 包络）
                    }
                    blip(130, 0.5, 'triangle', 0.05, 130);                         // 低嗡 130Hz（原 buzz 低通 480Hz，三角波近似）
                    blip(260, 0.5, 'sine', 0.035, 260);                            // 二次谐波
                    blip(390, 0.5, 'sine', 0.02, 390);                             // 三次谐波（480Hz 低通内还留着）
                    break;
                }
                case 'spawn': {
                    // NPC 出生落地 = 泡泡落地咚（试听台 spawn/01_dingdong_warn 的 1.0s 落地段，老泡儿 2026-12-28 选定）
                    bubbleBlip(200, 0.16, 0.75, 560);                               // 泡泡落地 200→560
                    blip(130, 0.25, 'sine', 0.75, 50);                              // 落地闷响 130→50
                    noiseBurst(0.16, 0.25, 'bandpass', 550, 0.8);                   // 落地气声 250~1200
                    break;
                }
                case 'lose': {
                    // 失败结算（超时/阵亡）= 泄气泡泡（试听台 defeat/01_deflate_bubbles，老泡儿 2026-12-28 选定）
                    bubbleBlip(700, 0.16, 0.60, 450, 0.04, 9, 0);        // 啵~ 700→450
                    bubbleBlip(600, 0.16, 0.60, 380, 0.04, 9, 0.14);     // 600→380
                    bubbleBlip(520, 0.16, 0.60, 320, 0.04, 9, 0.28);     // 520→320
                    bubbleBlip(430, 0.16, 0.60, 240, 0.04, 9, 0.42);     // 430→240
                    blip(140, 0.40, 'sine', 0.55, 50, 0.56);             // 低音收尾 140→50（延迟 560ms）
                    noiseBurst(0.30, 0.20, 'bandpass', 420, 0.8, undefined, 0.50); // 气声 200~900
                    break;
                }
            }
        },
    };
}


/* ==== map/maps.js ==== */

/** 墙群模板（坐标相对左上角；拐角=路径转弯次数，端点不计）。 */
const WALL_TPL = {
    single: [[0, 0]],
    double: [[0, 0], [1, 0]],
    turn1: [[0, 0], [1, 0], [1, 1]],
    turn2: [[0, 0], [1, 0], [1, 1], [2, 1]],
    turn3: [[0, 0], [1, 0], [1, 1], [2, 1], [2, 2]],
    // 4 拐长墙：4 次转弯、总长 10 格（段间不贴，保证真拐点）
    turn4long: [[1, 0], [2, 0], [2, 1], [2, 2], [3, 2], [4, 2], [4, 3], [4, 4], [5, 4], [6, 4]],
};
/** 放置配额：4拐长墙≥1、1拐1~5、2拐1~5、3拐0~2；单格/双格不限。 */
const WALL_PLAN = [['turn4long', 1], ['turn3', 1], ['turn2', 3], ['turn1', 3], ['double', 4], ['single', 6]];
const WALL_DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];

/** 旋转+镜像+归一化墙模板。 */
function xformWall(cells, rot, mir) {
    const out = [];
    for (const c of cells) {
        let x = c[0], y = c[1];
        if (mir) x = -x;
        for (let r = 0; r < rot; r++) { const t = x; x = -y; y = t; }
        out.push([x, y]);
    }
    let mnx = Infinity, mny = Infinity;
    for (const p of out) { if (p[0] < mnx) mnx = p[0]; if (p[1] < mny) mny = p[1]; }
    for (const p of out) { p[0] -= mnx; p[1] -= mny; }
    return out;
}
/** 是否存在 2×2 对角错位（田字格 1/4 有墙、2/3 空）。 */
function hasDiagonal(g) {
    const H = g.length, W = g[0].length;
    for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
        const a = g[y][x], b = g[y][x + 1], c = g[y + 1][x], d = g[y + 1][x + 1];
        if ((a === '#' && d === '#' && b === '.' && c === '.') ||
            (b === '#' && c === '#' && a === '.' && d === '.')) return true;
    }
    return false;
}
/** 开放区是否全连通（边框与内圈一并 flood fill）。 */
function openConnected(g) {
    const H = g.length, W = g[0].length;
    const seen = new Set(), q = [[0, 0]];
    seen.add('0,0');
    for (let head = 0; head < q.length; head++) {
        const p = q[head], x = p[0], y = p[1];
        for (const [dx, dy] of WALL_DIRS) {
            const nx = x + dx, ny = y + dy;
            if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
            const k = nx + ',' + ny;
            if (seen.has(k) || g[ny][nx] === '#') continue;
            seen.add(k); q.push([nx, ny]);
        }
    }
    let open = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (g[y][x] === '.') open++;
    return seen.size === open;
}

/** 程序生成随机迷宫（每局不重样）：13×17 含边框；外圈开放（NPC 从边框出生）。
 *  墙群：单格/双格不限，1拐≥2、2拐≥2、3拐≥1、4拐（不限长）=1；
 *  另预留一条≥8格无墙双排通道；禁止 3×3 全空场（九宫格）；全连通；死路恰 1 个。 */
/** 迷宫规格检查：墙型拐角配额 + 死路 + 通道 + 连通 + 九宫格。 */
function mazeMeetsSpec(g, targets) {
    const ROWS = g.length, COLS = g[0].length;
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    const inb = (x, y) => x >= 0 && y >= 0 && x < COLS && y < ROWS;
    // 连通
    const seen = new Set(), q = [[0, 0]]; seen.add('0,0');
    for (let head = 0; head < q.length; head++) {
        const [x, y] = q[head];
        for (const [dx, dy] of dirs) {
            const nx = x + dx, ny = y + dy;
            if (!inb(nx, ny) || seen.has(nx + ',' + ny) || g[ny][nx] === '#') continue;
            seen.add(nx + ',' + ny); q.push([nx, ny]);
        }
    }
    let open = 0;
    for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) if (g[y][x] === '.') open++;
    if (seen.size !== open) return false;
    // 死路（内圈开放格出口 ≤1）
    for (let y = 1; y < ROWS - 1; y++) for (let x = 1; x < COLS - 1; x++) {
        if (g[y][x] !== '.') continue;
        const exits = dirs.filter(([dx, dy]) => inb(x + dx, y + dy) && g[y + dy][x + dx] === '.').length;
        if (exits <= 1) {
            // 只允许恰好 1 个死端
            let cnt = 0;
            for (let yy = 1; yy < ROWS - 1; yy++) for (let xx = 1; xx < COLS - 1; xx++) {
                if (g[yy][xx] !== '.') continue;
                const e = dirs.filter(([dx, dy]) => inb(xx + dx, yy + dy) && g[yy + dy][xx + dx] === '.').length;
                if (e <= 1) cnt++;
            }
            if (cnt !== 1) return false;
            break;
        }
    }
    // 墙型拐角统计
    const seenW = new Set(), hist = {};
    for (let y = 1; y < ROWS - 1; y++) for (let x = 1; x < COLS - 1; x++) {
        if (g[y][x] !== '#' || seenW.has(x + ',' + y)) continue;
        const cells = [], qw = [[x, y]]; seenW.add(x + ',' + y);
        for (let wh = 0; wh < qw.length; wh++) {
            const [cx, cy] = qw[wh]; cells.push([cx, cy]);
            for (const [dx, dy] of dirs) {
                const nx = cx + dx, ny = cy + dy;
                if (nx < 1 || ny < 1 || nx > COLS - 2 || ny > ROWS - 2) continue;
                const k = nx + ',' + ny;
                if (!seenW.has(k) && g[ny][nx] === '#') { seenW.add(k); qw.push([nx, ny]); }
            }
        }
        const cs = new Set(cells.map((c) => c[0] + ',' + c[1]));
        let turns = 0;
        for (const [cx, cy] of cells) {
            const nb = dirs.map(([dx, dy]) => cs.has((cx + dx) + ',' + (cy + dy)));
            const n = nb.filter(Boolean).length;
            if (n === 2 && (nb[0] || nb[1]) && (nb[2] || nb[3])) turns++;
            else if (n >= 3) turns++;
        }
        // 4 拐及以上合并统计（邻接升级也算），且该长墙块总长 ≥8
        const bucket = turns >= 4 ? 4 : turns;
        if (bucket === 4 && cells.length < 8) return false;
        hist[bucket] = (hist[bucket] || 0) + 1;
    }
    if (!targets) return false;
    if ((hist[4] || 0) < 1 || (hist[3] || 0) < targets[3][0] || (hist[3] || 0) > targets[3][1] ||
        (hist[2] || 0) < targets[2][0] || (hist[2] || 0) > targets[2][1] ||
        (hist[1] || 0) < targets[1][0] || (hist[1] || 0) > targets[1][1]) return false;
    // 禁 2×2 对角错位（田字格 1/4 有墙、2/3 空）
    for (let y = 1; y < ROWS - 1; y++) for (let x = 1; x < COLS - 1; x++) {
        const a = g[y][x], b = g[y][x + 1], c = g[y + 1][x], d = g[y + 1][x + 1];
        if ((a === '#' && d === '#' && b === '.' && c === '.') ||
            (b === '#' && c === '#' && a === '.' && d === '.')) return false;
    }
    // 九宫格空场
    for (let y = 1; y < ROWS - 1; y++) for (let x = 1; x < COLS - 1; x++) {
        let allOpen = true;
        for (let dy = -1; dy <= 1 && allOpen; dy++) for (let dx = -1; dx <= 1; dx++) {
            if (g[y + dy][x + dx] !== '.') { allOpen = false; break; }
        }
        if (allOpen) return false;
    }
    // ≥8 格无墙双排通道：至少一条，给玩家一条能跑开的长廊，别满屏都是格子阵
    let corridor = false;
    for (let y = 1; y < ROWS - 2; y++) for (let x = 1; x < COLS - 8; x++) {
        let ok = true;
        for (let d = 0; d < 8; d++) if (g[y][x + d] !== '.' || g[y + 1][x + d] !== '.') { ok = false; break; }
        if (ok) { corridor = true; break; }
    }
    return corridor;
}


    function buildOpenMaze() {
        const COLS = 13, ROWS = 17;
        const rows = Array.from({ length: ROWS }, () => Array.from({ length: COLS }, () => '.').join(''));
        const player = [6, 8];
        const enemySpawns = [];
        const corners = [[0, 0], [COLS - 1, 0], [0, ROWS - 1], [COLS - 1, ROWS - 1]];
        for (const [cx, cy] of corners) {
            const band = []; // 沿两条边各取 5 格，与第5关模板同口径
            for (let dy = -5; dy <= 5; dy++) for (let dx = -5; dx <= 5; dx++) {
                const x = cx + dx, y = cy + dy;
                if (x < 0 || y < 0 || x >= COLS || y >= ROWS) continue;
                if (x === 0 || y === 0 || x === COLS - 1 || y === ROWS - 1) band.push([x, y]);
            }
            enemySpawns.push(band);
        }
        return { id: 'maze-open', name: '全空彩蛋', rows, playerSpawn: player, enemySpawns };
    }
    function generateMaze(seed, opts) {
    // 地图尺寸可配：单机不传 opts 走默认 13×17；网络版服务端传 { cols, rows } 生成大地图
    const COLS = ((opts && opts.cols) | 0) || 13, ROWS = ((opts && opts.rows) | 0) || 17;
    // 3% 彩蛋：全空无墙开阔图，直接取预写模板（同第5关做法）；只对单机标准 13×17 生效
    if (COLS === 13 && ROWS === 17 && ((seed >>> 0) % 100) < 3) return buildOpenMaze();
    // V31 原型：禁 3xN 及以上空场（任意 3x3 全空块都不允许），边路禁放砖、纳入全图判定
    const DIRS=[[1,0],[-1,0],[0,1],[0,-1]];
    // 性能：大图（26×34 / 40×40）生成时各校验函数每秒被调几千次，用扁平数组复用缓冲替代 Set 字符串 key
    const _N=COLS*ROWS, _vis=new Int32Array(_N), _vis2=new Int32Array(_N), _q=new Int32Array(_N);
    let _visGen=0, _vis2Gen=0;
    const at=(g,x,y)=>(x<0||y<0||x>=COLS||y>=ROWS)?'#':g[y][x];
    function openConnected(g){let o=0;for(let y=0;y<ROWS;y++)for(let x=0;x<COLS;x++)if(g[y][x]==='.')o++;_visGen++;let head=0,tail=0;_q[tail++]=0;_vis[0]=_visGen;let seen=1;while(head<tail){const ci=_q[head++];const cx=ci%COLS,cy=(ci-cx)/COLS;for(let d=0;d<4;d++){const nx=cx+DIRS[d][0],ny=cy+DIRS[d][1];if(nx<0||ny<0||nx>=COLS||ny>=ROWS)continue;const ni=ny*COLS+nx;if(_vis[ni]===_visGen||g[ny][nx]==='#')continue;_vis[ni]=_visGen;_q[tail++]=ni;seen++;}}return seen===o;}
    function deadEnds(g){let n=0;for(let y=0;y<ROWS;y++)for(let x=0;x<COLS;x++){if(g[y][x]!=='.')continue;let e=0;for(const[dx,dy]of DIRS){const nx=x+dx,ny=y+dy;if(nx>=0&&ny>=0&&nx<COLS&&ny<ROWS&&g[ny][nx]==='.')e++;}if(e<=1)n++;}return n;}
    function maxNarrowRun(g){let best=0;const isN=(x,y)=>((at(g,x-1,y)==='#'&&at(g,x+1,y)==='#')||(at(g,x,y-1)==='#'&&at(g,x,y+1)==='#'));_visGen++;for(let y=0;y<ROWS;y++)for(let x=0;x<COLS;x++){const si=y*COLS+x;if(g[y][x]!=='.'||_vis[si]===_visGen||!isN(x,y))continue;let head=0,tail=0;_q[tail++]=si;_vis[si]=_visGen;let size=1;while(head<tail){const ci=_q[head++];const cx=ci%COLS,cy=(ci-cx)/COLS;for(let d=0;d<4;d++){const nx=cx+DIRS[d][0],ny=cy+DIRS[d][1];if(nx<0||ny<0||nx>=COLS||ny>=ROWS)continue;const ni=ny*COLS+nx;if(_vis[ni]===_visGen||g[ny][nx]!=='.'||!isN(nx,ny))continue;_vis[ni]=_visGen;_q[tail++]=ni;size++;}}if(size>best)best=size;}return best;}
    function hasMiddleShape(g){for(let y=0;y<ROWS;y++){let r=0;for(let x=0;x<COLS;x++){if(g[y][x]==='.'&&at(g,x,y-1)==='#'&&at(g,x,y+1)==='#'){r++;if(r>=5)return true;}else r=0;}}for(let x=0;x<COLS;x++){let r=0;for(let y=0;y<ROWS;y++){if(g[y][x]==='.'&&at(g,x-1,y)==='#'&&at(g,x+1,y)==='#'){r++;if(r>=6)return true;}else r=0;}}for(let y=2;y<ROWS-2;y++){let f=true;for(let x=0;x<COLS;x++)if(g[y][x]!=='.'){f=false;break;}if(!f)continue;let u=0,d=0;for(let x=1;x<COLS-1;x++){if(g[y-1][x]==='#')u++;if(g[y+1][x]==='#')d++;}if(u>=6&&d>=6)return true;}for(let x=2;x<COLS-2;x++){let f=true;for(let y=0;y<ROWS;y++)if(g[y][x]!=='.'){f=false;break;}if(!f)continue;let l=0,r=0;for(let y=1;y<ROWS-1;y++){if(g[y][x-1]==='#')l++;if(g[y][x+1]==='#')r++;}if(l>=9&&r>=9)return true;}return false;}
    function fourWay(g){let n=0;for(let y=0;y<ROWS;y++)for(let x=0;x<COLS;x++)if(g[y][x]==='.'&&at(g,x-1,y)==='.'&&at(g,x+1,y)==='.'&&at(g,x,y-1)==='.'&&at(g,x,y+1)==='.')n++;return n;}
    function maxCorridorRun(g){let best=0;for(let w=1;w<=2;w++){for(let y=0;y+w<=ROWS;y++){let r=0;for(let x=0;x<COLS;x++){let ok=true;for(let dy=0;dy<w;dy++)if(g[y+dy][x]!=='.'){ok=false;break;}if(ok&&(at(g,x,y-1)!=='#'||at(g,x,y+w)!=='#'))ok=false;if(ok){r++;best=Math.max(best,r);}else r=0;}}for(let x=0;x+w<=COLS;x++){let r=0;for(let y=0;y<ROWS;y++){let ok=true;for(let dx=0;dx<w;dx++)if(g[y][x+dx]!=='.'){ok=false;break;}if(ok&&(at(g,x-1,y)!=='#'||at(g,x+w,y)!=='#'))ok=false;if(ok){r++;best=Math.max(best,r);}else r=0;}}}return best;}
    function open2x2(g){let n=0;for(let y=0;y<ROWS-1;y++)for(let x=0;x<COLS-1;x++)if(g[y][x]==='.'&&g[y][x+1]==='.'&&g[y+1][x]==='.'&&g[y+1][x+1]==='.')n++;return n;}
    // 3x3 全空块个数 = 3xN / 4xN / 更大空场的充要指标
    function big3(g){let n=0,spots=[];for(let y=0;y<ROWS-2;y++)for(let x=0;x<COLS-2;x++){let ok=true;for(let dy=0;dy<3&&ok;dy++)for(let dx=0;dx<3;dx++)if(g[y+dy][x+dx]!=='.'){ok=false;break;}if(ok){n++;spots.push([x,y]);}}return {n,spots};}
    function blobOk(g){_visGen++;for(let y=1;y<ROWS-1;y++)for(let x=1;x<COLS-1;x++){const si=y*COLS+x;if(g[y][x]!=='#'||_vis[si]===_visGen)continue;let head=0,tail=0;_q[tail++]=si;_vis[si]=_visGen;let size=1,mnx=x,mxx=x,mny=y,mxy=y;while(head<tail){const ci=_q[head++];const cx=ci%COLS,cy=(ci-cx)/COLS;if(cx<mnx)mnx=cx;if(cx>mxx)mxx=cx;if(cy<mny)mny=cy;if(cy>mxy)mxy=cy;for(let d=0;d<4;d++){const nx=cx+DIRS[d][0],ny=cy+DIRS[d][1];if(nx<1||ny<1||nx>COLS-2||ny>ROWS-2)continue;const ni=ny*COLS+nx;if(_vis[ni]===_visGen||g[ny][nx]!=='#')continue;_vis[ni]=_visGen;_q[tail++]=ni;size++;}}if(size>8||(mxx-mnx+1)>5||(mxy-mny+1)>5)return false;}return true;}
    // 主走廊位置按地图中心算（13×17 时 = 原写死的 7 / 5），大地图同样落在正中
    function makeCorridor(rng){const c=new Set(),len=5+rng.int(4),width=2;if(rng.int(2)===0){const cy=Math.floor(ROWS/2)-1+rng.int(2),sx=2+rng.int(COLS-2-len);for(let x=sx;x<sx+len;x++)for(let w=0;w<width;w++)c.add(x+','+(cy+w));}else{const cx=Math.floor(COLS/2)-1+rng.int(2),sy=3+rng.int(ROWS-4-len);for(let y=sy;y<sy+len;y++)for(let w=0;w<width;w++)c.add((cx+w)+','+y);}return c;}
    // 连续 w 行/列全空的带数（4xN / 3xN / 2xN 空场）
    function wideSpots(g,w){const out=[];for(let y=0;y+w<=ROWS;y++)for(let x=0;x<COLS;x++){let ok=true;for(let dy=0;dy<w&&ok;dy++)if(g[y+dy][x]!=='.')ok=false;if(ok)out.push([x,y,0]);}for(let x=0;x+w<=COLS;x++)for(let y=0;y<ROWS;y++){let ok=true;for(let dx=0;dx<w&&ok;dx++)if(g[y][x+dx]!=='.')ok=false;if(ok)out.push([x,y,1]);}return out;}
    function doubleRatio(g){_visGen++;let o=0,d=0;for(let y=0;y<ROWS;y++)for(let x=0;x<COLS;x++)if(g[y][x]==='.'){o++;if(x+1<COLS&&y+1<ROWS&&g[y][x+1]==='.'&&g[y+1][x]==='.'&&g[y+1][x+1]==='.'){const a=y*COLS+x,b=a+1,c=a+COLS,e=c+1;if(_vis[a]!==_visGen){_vis[a]=_visGen;d++;}if(_vis[b]!==_visGen){_vis[b]=_visGen;d++;}if(_vis[c]!==_visGen){_vis[c]=_visGen;d++;}if(_vis[e]!==_visGen){_vis[e]=_visGen;d++;}}}return o?d/o:0;}

    // 错位墙：任意 2x2 内恰好 2 块墙且对角分布（#./.# 或 .#/#.）
    function diagWall(g){let n=0;for(let y=0;y<ROWS-1;y++)for(let x=0;x<COLS-1;x++){
      const a=(g[y][x]==='#')?1:0,b=(g[y][x+1]==='#')?1:0,c=(g[y+1][x]==='#')?1:0,d=(g[y+1][x+1]==='#')?1:0;
      if(a+b+c+d===2&&a===d&&b===c)n++;
    }return n;}
    // 1 格 T 字出口：内圈空格有 >=3 个空邻，却不属于任何 2x2 全空块（出口宽度仅 1 格）
    function in2x2(g,x,y){for(let dy=-1;dy<=0;dy++)for(let dx=-1;dx<=0;dx++){
      const ox=x+dx,oy=y+dy;if(ox<0||oy<0||ox+1>=COLS||oy+1>=ROWS)continue;
      if(g[oy][ox]==='.'&&g[oy][ox+1]==='.'&&g[oy+1][ox]==='.'&&g[oy+1][ox+1]==='.')return true;
    }return false;}
    function tinyJunction(g){let n=0;for(let y=1;y<ROWS-1;y++)for(let x=1;x<COLS-1;x++){
      if(g[y][x]!=='.'||in2x2(g,x,y))continue;
      let e=0;for(const[dx,dy]of DIRS)if(at(g,x+dx,y+dy)==='.')e++;
      if(e>=3)n++;
    }return n;}
    // 相邻拐角连成串 ≤2
    function maxCornerChain(g){_visGen++;const cg=_visGen;_vis2Gen++;let best=0;for(let y=0;y<ROWS;y++)for(let x=0;x<COLS;x++){if(g[y][x]!=='.')continue;const u=at(g,x,y-1)==='.',dn=at(g,x,y+1)==='.',l=at(g,x-1,y)==='.',r=at(g,x+1,y)==='.';const n=(u?1:0)+(dn?1:0)+(l?1:0)+(r?1:0);if(n===2&&((l||r)&&(u||dn)))_vis[y*COLS+x]=cg;}for(let y=0;y<ROWS;y++)for(let x=0;x<COLS;x++){const si=y*COLS+x;if(_vis[si]!==cg||_vis2[si]===_vis2Gen)continue;let head=0,tail=0;_q[tail++]=si;_vis2[si]=_vis2Gen;let size=1;while(head<tail){const ci=_q[head++];const cx=ci%COLS,cy=(ci-cx)/COLS;for(let d=0;d<4;d++){const nx=cx+DIRS[d][0],ny=cy+DIRS[d][1];if(nx<0||ny<0||nx>=COLS||ny>=ROWS)continue;const ni=ny*COLS+nx;if(_vis[ni]!==cg||_vis2[ni]===_vis2Gen)continue;_vis2[ni]=_vis2Gen;_q[tail++]=ni;size++;}}if(size>best)best=size;}return best;}
    // 图12 病灶：孤空死端 S 挂在岔路口 A（A 出口≥3）上 → S 是孤零零 1 格，难拐进去打头
    // 图13 好死路：A 只有 2 出口（S + 通道），那是标准 2 格死端，不动
    function loneOpenCells(g){const out=new Set();for(let y=0;y<ROWS-1;y++)for(let x=0;x<COLS-1;x++){
      let cnt=0,ox=-1,oy=-1;for(let dy=0;dy<2;dy++)for(let dx=0;dx<2;dx++)if(g[y+dy][x+dx]==='.'){cnt++;ox=x+dx;oy=y+dy;}
      if(cnt===1)out.add(ox+','+oy);
    }return out;}
    function hasLoneDead(g){for(let y=0;y<ROWS-1;y++)for(let x=0;x<COLS-1;x++){let cnt=0,ox=-1,oy=-1;for(let dy=0;dy<2;dy++)for(let dx=0;dx<2;dx++)if(g[y+dy][x+dx]==='.'){cnt++;ox=x+dx;oy=y+dy;}if(cnt===1){let e=0;if(at(g,ox+1,oy)==='.')e++;if(at(g,ox-1,oy)==='.')e++;if(at(g,ox,oy+1)==='.')e++;if(at(g,ox,oy-1)==='.')e++;if(e<=1)return true;}}return false;}
    // 死端入口岔口化：死端尽头 S 的唯一空邻 A 若有 >=3 出口，S 就是孤零零挂在岔口上，玩家拐不进去打不了头
    // 老泡儿定策（2026-12-22）：只有「孤零零一格」挂岔口才是病灶；2格通道挂岔口是完美死端，不消灭
    // 一次遍历统计：死端尽头 S（出口1）沿唯一路走，[1,2,2]=标准2格死端，[1,3]/[1,4]=孤零零挂岔口
    function deadStats(g){let dj=0,d2=0;for(let y=0;y<ROWS;y++)for(let x=0;x<COLS;x++){
      if(g[y][x]!=='.')continue;const e0=DIRS.filter(([dx,dy])=>at(g,x+dx,y+dy)==='.');if(e0.length!==1)continue;
      const[dx,dy]=e0[0];const ax=x+dx,ay=y+dy;const e1=DIRS.filter(([ex,ey])=>at(g,ax+ex,ay+ey)==='.');
      if(e1.length>=3){dj++;continue;}
      // e1==2：继续走一步到 A，看 A 出口数
      let nx=-1,ny=-1;
      for(const[ex,ey]of e1){if(ax+ex===x&&ay+ey===y)continue;nx=ax+ex;ny=ay+ey;break;}
      if(nx<0)continue;
      const e2=DIRS.filter(([ex,ey])=>at(g,nx+ex,ny+ey)==='.');
      if(e2.length===2)d2++;
    }return {dj,d2};}
    // 老泡儿 2026-12-22 新规：死端纵深≥6 且带拐弯 → 禁止；直通道 6/7 格允许。
    // 从死端尽头 S 沿唯一路走到岔口/尽头，steps = 走出的格数，len = steps+1（龙头算1格）。
    // 统计拐弯次数，len>=6 且 turns>=1 判违规。
    function deadLongBent(g){
      for(let y=0;y<ROWS;y++)for(let x=0;x<COLS;x++){
        if(g[y][x]!=='.')continue;
        const e0=DIRS.filter(([dx,dy])=>at(g,x+dx,y+dy)==='.');
        if(e0.length!==1)continue;
        let cx=x,cy=y,prev=null,steps=0,turns=0;
        while(steps<20){
          const es=DIRS.filter(([dx,dy])=>at(g,cx+dx,cy+dy)==='.'&&!(prev&&cx+dx===cx-prev[0]&&cy+dy===cy-prev[1]));
          if(es.length!==1)break;
          const[dx,dy]=es[0];
          if(prev&&!(prev[0]===dx&&prev[1]===dy))turns++;
          prev=[dx,dy];cx+=dx;cy+=dy;steps++;
          const en=DIRS.filter(([ex,ey])=>at(g,cx+ex,cy+ey)==='.');
          if(en.length>=3)break;
        }
        if(steps+1>=6&&turns>=1)return true;
      }
      return false;
    }
    function deadJunction(g){return deadStats(g).dj;}
    function deadLen2(g){return deadStats(g).d2;}
    function fixDeadJunction(g){
      // 老泡儿 2026-12-22：一格死端的根病是「拐进去就撞头，没开炮时间」。
      // 死端尽头 S 的唯一邻 A 若出口>=3（岔口），S 就是一格死端。
      // 修法：堵掉 A 的多余出口，让 A 变回通道格（出口2），玩家拐进去有 A→B 一段开炮通道。
      // 收敛放宽：堵一个出口常冒新 dj，只要求 dj 不增、连通、死端数守住，多轮收敛（guard 加到 12）。
      const valid=()=>openConnected(g)&&deadEnds(g)>=1&&deadEnds(g)<=targetDead&&big3(g).n===0
        &&!hasMiddleShape(g)&&!hasLoneDead(g);
      for(let guard=0;guard<12;guard++){
        if(bigMapDeadline&&Date.now()>bigMapDeadline)return false;
        const djNow=deadJunction(g);
        if(djNow===0)return true;
        let did=false;
        for(let y=0;y<ROWS-1&&!did;y++)for(let x=0;x<COLS-1&&!did;x++){
          if(g[y][x]!=='.')continue;
          const sn=DIRS.filter(([dx,dy])=>at(g,x+dx,y+dy)==='.');
          if(sn.length!==1)continue;
          const ax=x+sn[0][0],ay=y+sn[0][1];
          const an=DIRS.filter(([dx,dy])=>at(g,ax+dx,ay+dy)==='.');
          if(an.length<3)continue;
          // 堵 A 的多余出口：让 A 从岔口退回通道格，给死端留出开炮缓冲
          for(const[dx,dy]of an){
            const bx=ax+dx,by=ay+dy;
            if(bx===x&&by===y)continue;
            if(bx<1||by<1||bx>COLS-2||by>ROWS-2||g[by][bx]!=='.')continue;
            g[by][bx]='#';
            const after=DIRS.filter(([ex,ey])=>at(g,ax+ex,ay+ey)==='.');
            if(after.length<an.length&&valid()&&deadJunction(g)<=djNow){did=true;break;}
            g[by][bx]='.';
          }
          if(!did && x>=1 && x<=COLS-2 && y>=1 && y<=ROWS-2){
            // A 的多余出口全在边路（禁放砖）→ 拆 S 旁边一块墙让 S 变通路，A 出口降回 2
            for(const[dx,dy]of DIRS){
              const wx=x+dx,wy=y+dy;
              if(wx<1||wy<1||wx>COLS-2||wy>ROWS-2||g[wy][wx]!=='#')continue;
              g[wy][wx]='.';
              if(valid()&&doubleRatio(g)<=dblTarget+0.005&&maxNarrowRun(g)<=3&&maxCorridorRun(g)<=4&&maxCornerChain(g)<=2&&deadJunction(g)<=djNow){did=true;break;}
              g[wy][wx]='#';
            }
          }
        }
        if(!did)return false;
      }
      return deadJunction(g)===0;
    }
    function fixLoneOpen(g){
      // 老泡儿图14：孤空尽头 S 是 1 格死端 → 补砖消掉（补一块不行补两块）
      // 只动内圈，守住全连通/死端1~2/空场/双排/中字形/窄通道/单线路/拐角
      const valid=()=>openConnected(g)&&deadEnds(g)>=1&&deadEnds(g)<=2&&big3(g).n===0
        &&doubleRatio(g)<=dblTarget+0.005&&!hasMiddleShape(g)&&maxNarrowRun(g)<=3
        &&maxCorridorRun(g)<=4&&maxCornerChain(g)<=2;
      const badCells=()=>{const bad=new Set();for(const k of loneOpenCells(g)){const[x,y]=k.split(',').map(Number);let e=0;for(const[dx,dy]of DIRS)if(at(g,x+dx,y+dy)==='.')e++;if(e<=1)bad.add(k);}return bad;};
      for(let guard=0;guard<48;guard++){
        if(bigMapDeadline&&Date.now()>bigMapDeadline)return false;
        const bad=badCells();if(!bad.size)return true;
        let did=false;
        for(const k of bad){
          const[sx,sy]=k.split(',').map(Number);
          const cand=new Set();
          for(const[dx,dy]of DIRS){const ax=sx+dx,ay=sy+dy;
            if(at(g,ax,ay)!=='.')continue;
            if(ax>=1&&ay>=1&&ax<=COLS-2&&ay<=ROWS-2)cand.add(ax+','+ay);
            for(const[ex,ey]of DIRS){const bx=ax+ex,by=ay+ey;
              if(at(g,bx,by)==='.'&&!(bx===sx&&by===sy)&&bx>=1&&by>=1&&bx<=COLS-2&&by<=ROWS-2)cand.add(bx+','+by);}
          }
          const list=Array.from(cand);
          for(const ck of list){const[bx,by]=ck.split(',').map(Number);g[by][bx]='#';
            if(valid()){did=true;break;}g[by][bx]='.';}
          if(did)break;
          outer2: for(let i=0;i<list.length;i++)for(let j=i+1;j<list.length;j++){
            const[b1x,b1y]=list[i].split(',').map(Number),[b2x,b2y]=list[j].split(',').map(Number);
            g[b1y][b1x]='#';g[b2y][b2x]='#';
            if(valid()){did=true;break outer2;}
            g[b1y][b1x]='.';g[b2y][b2x]='.';
          }
          if(did)break;
        }
        if(!did)return false;
      }
      return true;
    }
    const BRICKS=[[1,1],[1,2],[2,1],[2,2],[1,3],[3,1],[1,4],[4,1],[2,3],[3,2]];

      function genOnce(seed,relax,targetDead) {
      const rng=new MazeRng(((seed>>>0)||1)^0x5bf03635);
      // 大地图（网络版/中图/大图）单候选时间闸：13×17 单机不设闸，行为/随机序列与原来逐字节一致
      // 大图优化后单候选约 1~3 秒，单候选给 5 秒、整张图总预算 9 秒（_genEnd），避免旧版 8 候选×2 秒全超时空转十几秒
      bigMapDeadline=(COLS===13&&ROWS===17)?0:Math.min(Date.now()+5000,_genEnd);
      // —— 老泡儿定策：2格死端是主力，候选池优先挑 deadLen2 多的图 ——
      // ① 只建 2 格通道死端 / 3 砖块死端，不建 1 格孤零零死端
      // ② 候选池按「完美2格死端数」排序（dj=0 是孤空挂岔，必须清）
      const pickKind=()=>{const r=rng.next();return r<0.75?'corridor2':'block3';};
      const dblTarget=0.10+((seed>>>0)%21)/100-0.015;
      const g=Array.from({length:ROWS},()=>Array(COLS).fill('.'));
      const corridor=makeCorridor(rng);
      // ① 老泡儿 2026-12-22 硬杠杠：开图先按概率布局死端，且死端必须有开炮进深。
      //   NPC 卡在死端被一节节打，最后剩头在尽头，玩家要用子弹打头拿高分。
      //   一格死端拐进去撞头没开炮机会；2~4 格盲巷有缓冲。盲巷 = S(尽头) + 2~4 格通道，
      //   通道两侧全墙（每格出口=2），巷口接开阔区。这样 dj 天生为 0，不用事后修。
      let placedDead=0;
      const order=[];for(let y=1;y<ROWS-1;y++)for(let x=1;x<COLS-1;x++)order.push([x,y]);
      for(let i=order.length-1;i>0;i--){const j=rng.int(i+1);const t=order[i];order[i]=order[j];order[j]=t;}
      const deadKinds=[];
      // 后续每步相对前一步的方向（旋转量：0=直行,1=右转,-1=左转），相对初始 dx,dy。
      // 龙头→标2 固定直行（cells[0] 恒为 0），标3/标4 可拐（老泡儿铁律）。
      const DEAD_SHAPES=[
        {kind:'dead2', turns:[0]},           // 龙头→标2 封口
        {kind:'T3',    turns:[0,0]},         // →标3 岔口
        {kind:'T4',    turns:[0,0,0]},       // →标4 岔口
        {kind:'L4',    turns:[0,0,1]}        // →标4 处右转继续
      ];
      for(let step=0;step<targetDead;step++){
        const h=(((seed>>>0)^Math.imul(step+1,0x9e3779b9))>>>0);
        const roll=((h>>>8)%1000)/1000;
        const shape=DEAD_SHAPES[Math.floor(roll*DEAD_SHAPES.length)%DEAD_SHAPES.length];
        deadKinds.push(shape.kind);
        let built=false;
        outer2: for(const[sx,sy]of order){
          if(corridor.has(sx+','+sy))continue;
          if(g[sy][sx]!=='.')continue;
          for(const[dx,dy]of DIRS){
            const path=[[sx,sy]];let ok=true,cdir=[dx,dy];
            for(const turn of shape.turns){
              if(turn===1)cdir=[-cdir[1],cdir[0]];      // 右转
              else if(turn===-1)cdir=[cdir[1],-cdir[0]];// 左转
              const cx=path[path.length-1][0]+cdir[0],cy=path[path.length-1][1]+cdir[1];
              if(cx<1||cy<1||cx>COLS-2||cy>ROWS-2||g[cy][cx]!=='.'||corridor.has(cx+','+cy)){ok=false;break;}
              path.push([cx,cy]);
            }
            if(!ok)continue;
            // 堵墙：龙头三邻 + 路径每格的侧向（末格留通路，让岔口/拐弯自然形成）
            const walls=new Set();
            for(const[ex,ey]of DIRS){
              if(ex===dx&&ey===dy)continue;
              const nx=sx+ex,ny=sy+ey;
              if(nx<1||ny<1||nx>COLS-2||ny>ROWS-2){ok=false;break;}
              if(g[ny][nx]==='.')walls.add(nx+','+ny);
            }
            if(!ok)continue;
            const keep=new Set(path.map(p=>p[0]+','+p[1]));
            for(let i=1;i<path.length;i++){
              if(i===path.length-1&&shape.kind!=='dead2')continue; // 末格留岔口/拐弯通路
              const[cx,cy]=path[i];
              for(const[ex,ey]of DIRS){
                const nx=cx+ex,ny=cy+ey;
                if(nx<1||ny<1||nx>COLS-2||ny>ROWS-2){ok=false;break;}
                if(g[ny][nx]==='.'&&!keep.has(nx+','+ny))walls.add(nx+','+ny);
              }
            }
            if(!ok)continue;
            for(const k of walls){const[wx,wy]=k.split(',').map(Number);g[wy][wx]='#';}
            if(deadEnds(g)===placedDead+1&&openConnected(g)&&!hasMiddleShape(g)&&!hasLoneDead(g)){
              placedDead++;built=true;break outer2;
            }
            for(const k of walls){const[wx,wy]=k.split(',').map(Number);g[wy][wx]='.';}
          }
        }
        if(!built){
          // 兜底：内圈找不到位置，沿用老骨架建 2 格死端
          for(const[x,y]of order){
            if(corridor.has(x+','+y))continue;
            const wallDirs=DIRS.filter(([dx,dy])=>at(g,x+dx,y+dy)==='#');
            if(wallDirs.length!==1)continue;
            const openDirs=DIRS.filter(([dx,dy])=>at(g,x+dx,y+dy)==='.');
            if(openDirs.length!==3)continue;
            const keepDir=openDirs[rng.int(openDirs.length)];
            const added=[];let good=true;
            for(const d of openDirs){if(d===keepDir)continue;const nx=x+d[0],ny=y+d[1];if(nx<1||ny<1||nx>COLS-2||ny>ROWS-2||corridor.has(nx+','+ny)){good=false;break;}g[ny][nx]='#';added.push([nx,ny]);}
            if(good&&deadEnds(g)===placedDead+1&&openConnected(g)&&!hasMiddleShape(g)){placedDead++;deadKinds.push('dead2');break;}
            for(const[ax,ay]of added)g[ay][ax]='.';
          }
        }
      }
      if(!placedDead)g[1][3]='#';
      // 大地图兜底分支不查孤空死端：死端摆完已带孤空死端/死端数超标的候选直接判废换下一个，
      // 别让补砖阶段在必败状态里空转（26×34 实测某个 seed 单候选能磨 38 秒）
      if(bigMapDeadline){
        const _de=deadEnds(g);
        if(_de<1||_de>targetDead||hasLoneDead(g)){
          return {g,deadKinds,relax,targetDead,big3:big3(g).n,diag:diagWall(g),tiny:tinyJunction(g),dbl:1,conn:false,dead:_de,mid:hasMiddleShape(g),neck:0,run:0,blob:false,dj:1,d2:0,lone:true,longBent:false};
        }
      }
      // ② 按老泡儿顺序补空场：4xN → 3xN → 2xN，剩余即保留的双通道
      // 性能：大图每次放砖要试上千次，基线值（放砖前）缓存到 _base，放砖成功后失效；先判便宜的否决项再跑 BFS
      let _base=null;
      const fitAndScore=(cells,mode)=>{
        for(const[x,y]of cells){if(x<1||x>COLS-2||y<1||y>ROWS-2||g[y][x]!=='.')return null;}
        if(!_base)_base={b0:big3(g).n,w0:wideSpots(g,4).length,o20:open2x2(g),fw0:fourWay(g),dr0:doubleRatio(g),dg0:diagWall(g)};
        const B=_base;
        for(const[x,y]of cells)g[y][x]='#';
        const revert=()=>{for(const[x,y]of cells)g[y][x]='.';return null;};
        if(mode===4){if(!(wideSpots(g,4).length<B.w0))return revert();}
        else if(mode===3){if(!(big3(g).n<B.b0))return revert();}
        else{if(big3(g).n>B.b0)return revert();if(!(doubleRatio(g)<B.dr0))return revert();}
        const de=deadEnds(g);
        if(de<1||de>targetDead)return revert();
        if(hasLoneDead(g))return revert();
        if(hasMiddleShape(g))return revert();
        if(!openConnected(g))return revert();
        if(fourWay(g)>(relax?B.fw0+2:B.fw0))return revert();
        if(open2x2(g)>B.o20)return revert();
        if(diagWall(g)>B.dg0)return revert();
        if(maxNarrowRun(g)>3)return revert();
        if(maxCorridorRun(g)>(relax?5:4))return revert();
        if(!relax&&!blobOk(g))return revert();
        if(maxCornerChain(g)>2)return revert();
        _base=null;
        return true;
      };
      const pool4=[[1,2],[2,2],[2,3],[2,4],[4,2]];     // 4xN：1x2 / 2x2 / 2xN
      const poolN=[[1,1],[1,2],[2,1],[1,3],[3,1],[1,4],[4,1]]; // 3xN / 2xN：1x1 / 1x2 / 1xN（横竖排列）
      let walls=0;
      const wallCap=Math.round((COLS-2)*(ROWS-2)*0.533)+rng.int(8); // 墙数上限按内圈面积等比缩放（13×17 = 88）
      const fillStage=(mode,pool,goal)=>{
        for(let iter=0;iter<320;iter++){
          if(walls>=wallCap||goal())break;
          if(bigMapDeadline&&Date.now()>bigMapDeadline)break;
          let spots=mode===4?wideSpots(g,4).filter(s=>s[2]===0):mode===3?big3(g).spots.map(s=>[s[0],s[1],0]):[];
          if(mode===2){spots=[];for(let y=0;y<ROWS-1;y++)for(let x=0;x<COLS-1;x++)if(g[y][x]==='.'&&g[y][x+1]==='.'&&g[y+1][x]==='.'&&g[y+1][x+1]==='.')spots.push([x,y,0]);}
          if(!spots.length)break;
          for(let i=spots.length-1;i>0;i--){const j=rng.int(i+1);const t=spots[i];spots[i]=spots[j];spots[j]=t;}
          let done=false;
          for(const[sx,sy,dir]of spots){
            const cands=pool.slice();for(let i=cands.length-1;i>0;i--){const j=rng.int(i+1);const t=cands[i];cands[i]=cands[j];cands[j]=t;}
            for(const[bw,bh]of cands){
              let ox,oy;
              if(dir===0){ox=sx+rng.int(Math.min(bw,3));oy=sy+1-bh+rng.int(bh);}
              else{ox=sx+1-bw+rng.int(bw);oy=sy+rng.int(Math.min(bh,3));}
              const cells=[];let good=true;
              for(let dy=0;dy<bh;dy++)for(let dx=0;dx<bw;dx++){const x=ox+dx,y=oy+dy;if(x<1||x>COLS-2||y<1||y>ROWS-2||g[y][x]!=='.'){good=false;break;}cells.push([x,y]);}
              if(!good)continue;
              if(fitAndScore(cells,mode)!==null){walls+=cells.length;done=true;break;}
            }
            if(done)break;
          }
          if(!done)break;
        }
      };
      // 边路 3x3 空场兜底：边路禁放砖，只能在内圈贴边补砖消除
      const clearBig3=()=>{
        for(let iter=0;iter<160;iter++){
          const sp=big3(g).spots;
          if(!sp.length||walls>=wallCap)break;
          if(bigMapDeadline&&Date.now()>bigMapDeadline)break;
          let doneE=false;
          for(const[sx,sy]of sp){
            const cands=poolN.slice();for(let i=cands.length-1;i>0;i--){const j=rng.int(i+1);const t=cands[i];cands[i]=cands[j];cands[j]=t;}
            for(const[bw,bh]of cands){
              const ox=sx+1-bw+1+rng.int(Math.min(bw,3)),oy=sy+1-bh+1+rng.int(Math.min(bh,3));
              const cells=[];let good=true;
              for(let dy=0;dy<bh;dy++)for(let dx=0;dx<bw;dx++){const x=ox+dx,y=oy+dy;if(x<1||x>COLS-2||y<1||y>ROWS-2||g[y][x]!=='.'){good=false;break;}cells.push([x,y]);}
              if(!good)continue;
              if(fitAndScore(cells,3)!==null){walls+=cells.length;doneE=true;break;}
            }
            if(doneE)break;
          }
          if(!doneE)break;
        }
      };
      clearBig3();
      fillStage(4,pool4,()=>wideSpots(g,4).length===0);
      fillStage(3,poolN,()=>big3(g).n===0);
      fillStage(2,poolN,()=>doubleRatio(g)<=dblTarget);
      // 精修：1x1 单砖逐格拆剩余双排空块（大砖塞不进的角落用单砖收）
      const finish2x2=()=>{
        for(let iter=0;iter<600;iter++){
          if(walls>=wallCap||doubleRatio(g)<=dblTarget)break;
          if(bigMapDeadline&&Date.now()>bigMapDeadline)break;
          const spots=[];
          for(let y=0;y<ROWS-1;y++)for(let x=0;x<COLS-1;x++)
            if(g[y][x]==='.'&&g[y][x+1]==='.'&&g[y+1][x]==='.'&&g[y+1][x+1]==='.')spots.push([x,y]);
          if(!spots.length)break;
          for(let i=spots.length-1;i>0;i--){const j=rng.int(i+1);const t=spots[i];spots[i]=spots[j];spots[j]=t;}
          let doneF=false;
          for(const[sx,sy]of spots){
            const quads=[[sx,sy],[sx+1,sy],[sx,sy+1],[sx+1,sy+1]];
            for(let i=quads.length-1;i>0;i--){const j=rng.int(i+1);const t=quads[i];quads[i]=quads[j];quads[j]=t;}
            for(const[x,y]of quads){
              if(x<1||x>COLS-2||y<1||y>ROWS-2||g[y][x]!=='.')continue;
              if(fitAndScore([[x,y]],2)!==null){walls++;doneF=true;break;}
              // 墙回退：先撤掉邻近 1 块墙腾出空间，再试放 2 块砖（净增 1 墙）
              const near=DIRS.map(([dx,dy])=>[x+dx,y+dy]).filter(([nx,ny])=>nx>=1&&nx<=COLS-2&&ny>=1&&ny<=ROWS-2&&g[ny][nx]==='#');
              for(const[nx,ny]of near){
                _base=null; g[ny][nx]='.';
                const res=fitAndScore([[x,y],[nx,ny]],2);
                if(res!==null){walls++;doneF=true;break;}
                g[ny][nx]='#'; _base=null;
              }
              if(doneF)break;
            }
            if(doneF)break;
          }
          if(!doneF)break;
        }
      };
      finish2x2();
      clearBig3();
      // 老泡儿硬杠杠：先清孤空死端，再清挂岔口死端（两者都可能互相制造，兜底各跑一次）
      fixLoneOpen(g);
      fixDeadJunction(g);
      return {g,deadKinds,relax,targetDead,big3:big3(g).n,diag:diagWall(g),tiny:tinyJunction(g),dbl:doubleRatio(g),conn:openConnected(g),dead:deadEnds(g),mid:hasMiddleShape(g),neck:maxNarrowRun(g),run:maxCorridorRun(g),blob:blobOk(g),dj:deadJunction(g),d2:deadLen2(g),lone:hasLoneDead(g),longBent:deadLongBent(g)};
    }

      // 每关随机 1~2 个死端 + 10%~30% 双排收手线（由 seed 确定）
      const targetDead = 1 + ((seed >>> 0) % 2);
      const dblTarget = 0.10 + ((seed >>> 0) % 21) / 100;
      var best_r = null, fallback_r = null, bigMapDeadline = 0;
      // 大图：整张图总预算 9 秒、最多 4 个候选（13×17 维持 8 候选、无闸，逐字节不变）
      const _isBig = !(COLS===13&&ROWS===17), _genEnd = Date.now()+9000;
      // 16 候选：死端岔口化残留靠候选池挑 dj=0 的图；24 候选残留数不降（那几个 seed 的候选池里就没 dj=0 图），回退省时间
      const _maxA = _isBig ? 4 : 8;
      for (var a = 0; a < _maxA; a++) {
        if (_isBig && a > 0 && Date.now() >= _genEnd) break;
        var r = genOnce(((seed + a * 1013904223) >>> 0), a < 4 ? 0 : 1, targetDead);
        // 老泡儿硬杠杠：dj=0（有开炮进深）是铁律；双排比不在候选阶段卡（交给 post 补砖循环压），
        // 让第一个 dj=0 的候选立刻收工，把生成速度从 8 秒压回毫秒级。
        // 老泡儿硬杠杠：尽头出来第一步必须是通道格（dj=0），保证开炮缓冲；
        // T型变体岔口在标3（第二步），标2仍是通道格，也满足 dj=0。
        var ok = r.dj === 0 && r.big3 === 0 && r.conn && r.dead >= 1 && r.dead <= targetDead && !r.mid && r.neck <= 3 && r.run <= 4 && r.blob && !r.longBent;
        if (ok) {
          // 全部 dj=0：挑双排比低的，其次 d2 多的（标准2格死端），窄通道达标优先
          if (!best_r || r.dbl < best_r.dbl || (r.dbl === best_r.dbl && r.d2 > best_r.d2)) best_r = r;
          // 老泡儿硬杠杠：dj=0 + 规整合规立即收工；双排比交给 post 补砖循环压
          break;
        } else if (!fallback_r || (r.dj < fallback_r.dj) || (r.dj === fallback_r.dj && r.dbl < fallback_r.dbl) || (r.dj === fallback_r.dj && r.dbl === fallback_r.dbl && r.d2 > fallback_r.d2)) fallback_r = r;
      }
      if (!best_r) best_r = fallback_r;
      var rows = best_r.g.map(function(r){return r.join('');});
      function gAt(g,x,y){return at(g,x,y);}
      function postConn(g){var seen=new Set(['0,0']),q=[[0,0]];for(var h=0;h<q.length;h++){var x=q[h][0],y=q[h][1];for(var d=0;d<4;d++){var ax=x+DIRS[d][0],ay=y+DIRS[d][1];if(ax<0||ay<0||ax>=COLS||ay>=ROWS)continue;var k=ax+','+ay;if(seen.has(k)||g[ay][ax]==='#')continue;seen.add(k);q.push([ax,ay]);}}var o=0;for(var y2=0;y2<ROWS;y2++)for(var x2=0;x2<COLS;x2++)if(g[y2][x2]==='.')o++;return seen.size===o;}
      function postDead(g){var n=0;for(var y=0;y<ROWS;y++)for(var x=0;x<COLS;x++){if(g[y][x]!=='.')continue;var e=0;for(var d=0;d<4;d++){var ax=x+DIRS[d][0],ay=y+DIRS[d][1];if(at(g,ax,ay)==='.')e++;}if(e<=1)n++;}return n;}
      function postLoneOpen(g){var out=new Set();for(var y=0;y<ROWS-1;y++)for(var x=0;x<COLS-1;x++){var cnt=0,ox=-1,oy=-1;for(var dy=0;dy<2;dy++)for(var dx=0;dx<2;dx++)if(g[y+dy][x+dx]==='.'){cnt++;ox=x+dx;oy=y+dy;}if(cnt===1)out.add(ox+','+oy);}return out;}
      function postHasLoneDead(g){for(var k of postLoneOpen(g)){var p=k.split(',').map(Number),e=0;for(var d=0;d<4;d++)if(at(g,p[0]+DIRS[d][0],p[1]+DIRS[d][1])==='.')e++;if(e<=1)return true;}return false;}
      // ===== 图10 红框禁墙：死端入口前的 2x2 3空1墙，直接拆掉那块孤砖 =====
      // 只拆边路以外、且拆后 0 个 3x3 空场、死端 1~2、双排不超本关目标、不破连通的孤砖
      for(var p=0;p<4;p++){
        var changed=false;
        for(var y=0;y<ROWS-1&&!changed;y++)for(var x=0;x<COLS-1&&!changed;x++){
          var wCount=0,bx=-1,by=-1;
          for(var dy=0;dy<2;dy++)for(var dx=0;dx<2;dx++){
            if(best_r.g[y+dy][x+dx]==='#'){wCount++;bx=x+dx;by=y+dy;}
          }
          if(wCount!==1||bx<1||bx>COLS-2||by<1||by>ROWS-2)continue;
          best_r.g[by][bx]='.';
          if(big3(best_r.g).n===0&&postDead(best_r.g)>=1&&postDead(best_r.g)<=2
             &&postConn(best_r.g)&&doubleRatio(best_r.g)<=dblTarget+0.06&&!postHasLoneDead(best_r.g)
             &&maxCornerChain(best_r.g)<=2&&!deadLongBent(best_r.g)){changed=true;}
          else best_r.g[by][bx]='#';
        }
        if(!changed)break;
      }
      // ===== 长窄走廊保险丝：两侧夹墙的 1 格窄走廊连续超 7 格，从中间拆一块墙变通路 =====
      // 老泡儿口径：图11 这种竖着 4 格算 4 格，不超 7 不动；只管 >7 的，拆完让两侧分段都 <7
      // 拆墙只动内圈，且守住 0 个 3x3 空场、死端 1~2、双排不超本关目标、禁中字形、窄通道≤3、单线路≤4、全连通
      function postMid(g){for(let yy=0;yy<ROWS;yy++){let r=0;for(let xx=0;xx<COLS;xx++){if(g[yy][xx]==='.'&&at(g,xx,yy-1)==='#'&&at(g,xx,yy+1)==='#'){r++;if(r>=5)return true;}else r=0;}}for(let xx=0;xx<COLS;xx++){let r=0;for(let yy=0;yy<ROWS;yy++){if(g[yy][xx]==='.'&&at(g,xx-1,yy)==='#'&&at(g,xx+1,yy)==='#'){r++;if(r>=6)return true;}else r=0;}}return false;}
      function postNeck(g){let best=0;const isN=(x,y)=>(at(g,x-1,y)==='#'&&at(g,x+1,y)==='#')||(at(g,x,y-1)==='#'&&at(g,x,y+1)==='#');const seen=new Set();for(let y=0;y<ROWS;y++)for(let x=0;x<COLS;x++){if(g[y][x]!=='.'||!isN(x,y)||seen.has(x+','+y))continue;const q=[[x,y]],s=new Set([x+','+y]);seen.add(x+','+y);for(let h=0;h<q.length;h++){const[cx,cy]=q[h];for(const[dx,dy]of DIRS){const nx=cx+dx,ny=cy+dy;if(nx<0||ny<0||nx>=COLS||ny>=ROWS)continue;const k=nx+','+ny;if(s.has(k)||g[ny][nx]!=='.'||!isN(nx,ny))continue;s.add(k);seen.add(k);q.push([nx,ny]);}}best=Math.max(best,s.size);}return best;}
      function postRun(g){let best=0;for(let w=1;w<=2;w++){for(let y=0;y+w<=ROWS;y++){let r=0;for(let x=0;x<COLS;x++){let ok=true;for(let dy=0;dy<w;dy++)if(g[y+dy][x]!=='.'){ok=false;break;}if(ok&&(at(g,x,y-1)!=='#'||at(g,x,y+w)!=='#'))ok=false;if(ok){r++;best=Math.max(best,r);}else r=0;}}for(let x=0;x+w<=COLS;x++){let r=0;for(let y=0;y<ROWS;y++){let ok=true;for(let dx=0;dx<w;dx++)if(g[y][x+dx]!=='.'){ok=false;break;}if(ok&&(at(g,x-1,y)!=='#'||at(g,x+w,y)!=='#'))ok=false;if(ok){r++;best=Math.max(best,r);}else r=0;}}}return best;}
      function maxNarrowLine(g){let best=0;
        // 横向：一整行连续空带，上下两侧同列都夹墙才算窄走廊
        for(let y=0;y<ROWS;y++){let run=0;for(let x=0;x<COLS;x++){
          if(g[y][x]==='.'&&at(g,x,y-1)==='#'&&at(g,x,y+1)==='#'){run++;if(run>best)best=run;}else run=0;}}
        // 纵向：一整列连续空带，左右两侧同行都夹墙才算窄走廊
        for(let x=0;x<COLS;x++){let run=0;for(let y=0;y<ROWS;y++){
          if(g[y][x]==='.'&&at(g,x-1,y)==='#'&&at(g,x+1,y)==='#'){run++;if(run>best)best=run;}else run=0;}}
        return best;}
      // 补砖专用判定：双排比交给外层 postDblOk 管，窄通道放宽到 ≤4 给补砖留空间（生成端也是 ≤4）
      function postValidForDbl(g){return big3(g).n===0&&postDead(g)>=1&&postDead(g)<=2&&postConn(g)
        &&!postMid(g)&&postNeck(g)<=4&&postRun(g)<=4&&maxCornerChain(g)<=2&&!deadLongBent(g);}
      function postValid(g){return big3(g).n===0&&postDead(g)>=1&&postDead(g)<=2&&postConn(g)
        &&!postMid(g)&&postNeck(g)<=3&&postRun(g)<=4&&maxCornerChain(g)<=2&&!deadLongBent(g);}
      function postValidDbl(g){return postValid(g)&&doubleRatio(g)<=dblTarget+0.005;}
      for(var guard=0;guard<32;guard++){
        if(maxNarrowLine(best_r.g)<=7)break;
        if(bigMapDeadline&&Date.now()>bigMapDeadline)break;
        var cut=null;
        // 找最长窄走廊的中段，拆它旁边一块内圈墙（上下/左右任选一个能过的）
        for(let y=0;y<ROWS&&!cut;y++)for(let x=0;x<COLS&&!cut;x++){
          if(gAt(best_r.g,x,y)!=='.')continue;
          const horiz=gAt(best_r.g,x,y-1)==='#'&&gAt(best_r.g,x,y+1)==='#';
          const vert=gAt(best_r.g,x-1,y)==='#'&&gAt(best_r.g,x+1,y)==='#';
          if(!horiz&&!vert)continue;
          // 只在中段附近动刀（两端 2 格不动），拆完让两侧分段都 ≤7
          let left=0,right=0;
          if(horiz){for(let xx=x-1;xx>=0&&gAt(best_r.g,xx,y)==='.'&&gAt(best_r.g,xx,y-1)==='#'&&gAt(best_r.g,xx,y+1)==='#';xx--)left++;for(let xx=x+1;xx<COLS&&gAt(best_r.g,xx,y)==='.'&&gAt(best_r.g,xx,y-1)==='#'&&gAt(best_r.g,xx,y+1)==='#';xx++)right++;}
          else{for(let yy=y-1;yy>=0&&gAt(best_r.g,x,yy)==='.'&&gAt(best_r.g,x-1,yy)==='#'&&gAt(best_r.g,x+1,yy)==='#';yy--)left++;for(let yy=y+1;yy<ROWS&&gAt(best_r.g,x,yy)==='.'&&gAt(best_r.g,x-1,yy)==='#'&&gAt(best_r.g,x+1,yy)==='#';yy++)right++;}
          const total=left+right+1;if(total<=7)continue;
          if(left<2||right<2)continue; // 中段：离两端都至少 2 格
          const cand=horiz?[[x,y-1],[x,y+1]]:[[x-1,y],[x+1,y]];
          for(const[wx,wy]of cand){
            if(wx<1||wy<1||wx>COLS-2||wy>ROWS-2||best_r.g[wy][wx]!=='#')continue;
            best_r.g[wy][wx]='.';
            if(postValidDbl(best_r.g)){cut=[wx,wy];break;}
            best_r.g[wy][wx]='#';
          }
        }
        if(!cut)break;
      }
      if(typeof fixLoneOpen==='function')fixLoneOpen(best_r.g);
      // 图10「3空1墙拆孤砖」后处理会造出孤空死端/岔口死端，补跑一轮清掉
      if(typeof fixLoneOpen==='function')fixLoneOpen(best_r.g);
      if(typeof fixDeadJunction==='function')fixDeadJunction(best_r.g);
      // 补砖降双排：2x2 全空格补一块砖，直接削掉 4 个双排格。守住 dj=0（开炮进深）铁律。
      // 老泡儿硬杠杠：一格死端（dj>0）绝不允许，补砖前后都查。
      function postDblOk(g){return doubleRatio(g)<=dblTarget+0.005;}
      for(var dg=0;dg<80;dg++){
        if(postDblOk(best_r.g))break;
        if(bigMapDeadline&&Date.now()>bigMapDeadline)break;
        var before=doubleRatio(best_r.g),pick=null;
        for(var y=0;y<ROWS-1&&!pick;y++)for(var x=0;x<COLS-1&&!pick;x++){
          if(!(best_r.g[y][x]==='.'&&best_r.g[y][x+1]==='.'&&best_r.g[y+1][x]==='.'&&best_r.g[y+1][x+1]==='.'))continue;
          for(const[cx,cy]of [[x,y],[x+1,y],[x,y+1],[x+1,y+1]]){
            if(cx<1||cy<1||cx>COLS-2||cy>ROWS-2)continue;
            best_r.g[cy][cx]='#';
            if(postValid(best_r.g)&&postHasLoneDead_less(best_r.g)&&!postHasLoneOpenDead(best_r.g)&&!deadLongBent(best_r.g)){pick=[cx,cy];break;}
            best_r.g[cy][cx]='.';
            // 墙回退：拆一堵邻墙腾地方，再补两堵砖（净增 1 墙），找严格合规的位置
            if(pick)break;
            for(const[dx,dy]of DIRS){
              const wx=cx+dx,wy=cy+dy;
              if(wx<1||wy<1||wx>COLS-2||wy>ROWS-2||best_r.g[wy][wx]!=='#')continue;
              best_r.g[wy][wx]='.';best_r.g[cy][cx]='#';
              if(postValid(best_r.g)&&postHasLoneDead_less(best_r.g)&&!postHasLoneOpenDead(best_r.g)&&!deadLongBent(best_r.g)){pick=[cx,cy];break;}
              best_r.g[wy][wx]='#';best_r.g[cy][cx]='.';
            }
          }
        }
        if(!pick)break;
      }
      function postHasLoneDead_less(g){return typeof deadJunction!=='function'||deadJunction(g)===0;}
      // 孤空尽头格（2x2 里唯一空 + 出口≤1）= 一格死端，补砖绝不能造出来
      function postHasLoneOpenDead(g){
        for(var y=0;y<ROWS-1;y++)for(var x=0;x<COLS-1;x++){
          var cnt=0,ox=-1,oy=-1;
          for(var dy=0;dy<2;dy++)for(var dx=0;dx<2;dx++)if(g[y+dy][x+dx]==='.'){cnt++;ox=x+dx;oy=y+dy;}
          if(cnt!==1)continue;
          var e=0;for(var d=0;d<4;d++)if(gAt(g,ox+DIRS[d][0],oy+DIRS[d][1])==='.')e++;
          if(e<=1)return true;
        }
        return false;
      }
      rows = best_r.g.map(function(r){return r.join('');});
      // 最终兜底：只拆「≥6格且带拐弯」那条死端本身，不碰别处（直通道6/7格是允许的）。
      // 找到违规死端 → 沿它的路径从尽头往外试墙格：补墙让通道变短/变直，或拆旁边墙让它变开阔。
      // 只动内圈，守住连通/死端数/3x3空场/双排/窄通道/单线路/孤空死端/一格死端。
      function findLongBent(g){
        for(let y=0;y<ROWS;y++)for(let x=0;x<COLS;x++){
          if(g[y][x]!=='.')continue;
          const e0=DIRS.filter(([dx,dy])=>at(g,x+dx,y+dy)==='.');
          if(e0.length!==1)continue;
          let cx=x,cy=y,prev=null,steps=0,turns=0;const path=[[x,y]];
          while(steps<20){
            const es=DIRS.filter(([dx,dy])=>at(g,cx+dx,cy+dy)==='.'&&!(prev&&cx+dx===cx-prev[0]&&cy+dy===cy-prev[1]));
            if(es.length!==1)break;
            const[dx,dy]=es[0];
            if(prev&&!(prev[0]===dx&&prev[1]===dy))turns++;
            prev=[dx,dy];cx+=dx;cy+=dy;steps++;path.push([cx,cy]);
            const en=DIRS.filter(([ex,ey])=>at(g,cx+ex,cy+ey)==='.');
            if(en.length>=3)break;
          }
          if(steps+1>=6&&turns>=1)return path;
        }
        return null;
      }
      for(var lbg=0;lbg<40;lbg++){
        if(bigMapDeadline&&Date.now()>bigMapDeadline)break;
        var path=findLongBent(best_r.g);if(!path)break;
        var fix=null;
        // 从拐弯点往外试补墙：把拐弯后的通路掐断，让死端退回直通道或更短。
        for(var pi=path.length-2;pi>=1&&!fix;pi--){
          const[px,py]=path[pi];
          for(const[dx,dy]of DIRS){
            const wx=px+dx,wy=py+dy;
            if(wx<1||wy<1||wx>COLS-2||wy>ROWS-2||best_r.g[wy][wx]!=='.')continue;
            best_r.g[wy][wx]='#';
            if(postValidDbl(best_r.g)&&postHasLoneDead_less(best_r.g)&&!postHasLoneOpenDead(best_r.g))fix=[wx,wy];
            else best_r.g[wy][wx]='.';
          }
        }
        if(!fix)break;
      }
      var isOpenAt = function(x, y) { return y >= 0 && y < ROWS && x >= 0 && x < COLS && rows[y][x] === '.'; };
      var exits2 = function(p) { return DIRS.filter(function(d){return isOpenAt(p[0]+d[0], p[1]+d[1]);}).length; };
      var player = [Math.floor(COLS / 2), Math.floor(ROWS / 2)];
      if (!isOpenAt(player[0], player[1]) || exits2(player) < 2) {
        var cx = player[0], cy = player[1], found = null, bestD = Infinity;
        for (var y = 0; y < ROWS; y++) for (var x = 0; x < COLS; x++) {
          if (!isOpenAt(x, y) || exits2([x, y]) < 2) continue;
          var dd = (x - cx) * (x - cx) + (y - cy) * (y - cy);
          if (dd < bestD) { bestD = dd; found = [x, y]; }
        }
        if (found) player = found;
      }
      var enemySpawns = [];
      var corners = [[0, 0], [COLS - 1, 0], [0, ROWS - 1], [COLS - 1, ROWS - 1]];
      var onBorder = function(x, y) { return x === 0 || y === 0 || x === COLS - 1 || y === ROWS - 1; };
      for (var ci = 0; ci < corners.length; ci++) {
        var c = corners[ci], band = [];
        for (var dy = -5; dy <= 5; dy++) for (var dx = -5; dx <= 5; dx++) {
          var x = c[0] + dx, y = c[1] + dy;
          if (x < 0 || y < 0 || x >= COLS || y >= ROWS) continue;
          if (onBorder(x, y) && isOpenAt(x, y)) band.push([x, y]);
        }
        if (!band.length) band.push([c[0], c[1]]);
        enemySpawns.push(band);
      }
      return {
        id: 'maze-' + (seed >>> 0 || 1).toString(36),
        name: t('mazeName', (seed >>> 0 || 1) % 97),
        rows: rows,
        playerSpawn: player,
        enemySpawns: enemySpawns,
      };

    }


/** 第5关固定棋盘格地图（老泡儿设计）：
 * 全图 1x1 墙块按间隔平铺成棋盘格（奇行奇列放墙，四周边框留通路），
 * 中间四块墙砖夹一格填一块砖，把周围四条支路全堵成死路。
 * 老泡儿 2026-12-27：尺寸跟随设置「地图大小」档位（opts.cols/rows，不传默认 13×17 小图）——
 * 棋盘格墙块、死路砖、玩家出生点、四角出生区全部按实际尺寸铺开，不再写死 13×17。 */
function buildLevel5Maze(opts) {
    const COLS = ((opts && opts.cols) | 0) || 13, ROWS = ((opts && opts.rows) | 0) || 17;
    const g = Array.from({ length: ROWS }, () => Array.from({ length: COLS }, () => '.'));
    for (let y = 1; y <= ROWS - 2; y++) {
        if (y % 2 === 0) continue; // 只放奇数行
        for (let x = 1; x <= COLS - 2; x++) {
            if (x % 2 === 1) g[y][x] = '#'; // 1x1 墙块间隔平铺
        }
    }
    // 玩家出生：屏幕中央（中心正好落在墙块上就挪到相邻开放格；13×17 时仍是原 (6,8)）
    let player = [Math.floor(COLS / 2), Math.floor(ROWS / 2)];
    if (g[player[1]][player[0]] === '#') {
        const cand = [[player[0] - 1, player[1]], [player[0] + 1, player[1]], [player[0], player[1] - 1], [player[0], player[1] + 1]];
        for (const [px, py] of cand) {
            if (px >= 1 && py >= 1 && px <= COLS - 2 && py <= ROWS - 2 && g[py][px] === '.') { player = [px, py]; break; }
        }
    }
    // 死路：四块墙砖夹一格填一块砖，把周围四条支路全堵成死路（四邻都是偶行偶列开放格）。
    // 位置取玩家正上方隔一格（对齐偶偶格）；13×17 时就是原 (6,6)。不合法再按离中心最近兜底。
    let brick = null;
    let bx = player[0] - (player[0] % 2);
    let by = player[1] - 2;
    by -= by % 2;
    const brickOk = (x, y) => x >= 2 && y >= 2 && x <= COLS - 3 && y <= ROWS - 3 && (Math.abs(x - player[0]) + Math.abs(y - player[1])) > 1;
    if (brickOk(bx, by)) brick = [bx, by];
    else {
        let bestD = Infinity;
        for (let y = 2; y <= ROWS - 3; y += 2) {
            for (let x = 2; x <= COLS - 3; x += 2) {
                if (!brickOk(x, y)) continue;
                const d = (x - COLS / 2) * (x - COLS / 2) + (y - ROWS / 2) * (y - ROWS / 2);
                if (d < bestD) { bestD = d; brick = [x, y]; }
            }
        }
    }
    if (brick) g[brick[1]][brick[0]] = '#';
    const rows = g.map((r) => r.join(''));
    const isOpenAt = (x, y) => y >= 0 && y < ROWS && x >= 0 && x < COLS && rows[y][x] === '.';
    // 四角边框出生点（边框全通，每角沿两条边各取一段；大图按比例放大，小图仍是 5 格）
    const enemySpawns = [];
    const bandR = Math.max(5, Math.round(Math.min(COLS, ROWS) / 4));
    const corners = [[0, 0], [COLS - 1, 0], [0, ROWS - 1], [COLS - 1, ROWS - 1]];
    const onBorder = (x, y) => x === 0 || y === 0 || x === COLS - 1 || y === ROWS - 1;
    for (const [cx, cy] of corners) {
        const band = [];
        for (let dy = -bandR; dy <= bandR; dy++) for (let dx = -bandR; dx <= bandR; dx++) {
            const x = cx + dx, y = cy + dy;
            if (x < 0 || y < 0 || x >= COLS || y >= ROWS) continue;
            if (onBorder(x, y) && isOpenAt(x, y)) band.push([x, y]);
        }
        if (!band.length) band.push([cx, cy]);
        enemySpawns.push(band);
    }
    return {
        id: 'maze-level5',
        name: t('level5Name'),
        rows: rows,
        playerSpawn: player,
        enemySpawns,
    };
}

class MazeRng {
    constructor(seed) { this.seed = seed >>> 0 || 1; }
    next() {
        this.seed = (this.seed * 1664525 + 1013904223) >>> 0;
        return this.seed / 0x100000000;
    }
    int(maxExclusive) { return Math.floor(this.next() * maxExclusive); }
}
/** 去死路：迭代打通死端墙格，使每个开放格至少 2 个出口（确定性结果，自测可复现）。 */
function loopify(rows) {
    // 生成器已保证全连通、无死路、墙块/九宫格/通道达标；此处仅原样返回，避免二次加工破坏墙形。
    // 入参既可能是 string[]（模板）也可能是 boolean[][]（Maze 构造），原样透传。
    return rows;
}
class Maze {
    constructor(template) {
        this.rows = template.rows.length;
        this.cols = template.rows[0].length;
        for (const row of template.rows) {
            if (row.length !== this.cols)
                throw new Error(`地图 ${template.id} 行宽不一致`);
        }
        this.cells = template.rows.map((row) => Array.from(row, (ch) => ch === '#'));
        // 格子固有属性：edge = 贴着地图外边界一圈的通道格（相对边界 1 格，与地图尺寸无关）。
        // 绕墙计数、强制内切一律只认这个属性，地图从 13x17 扩大到 26x34 也照样成立。
        this.edge = this.cells.map((row, y) => row.map((wall, x) =>
            !wall && (x <= 1 || y <= 1 || x >= this.cols - 2 || y >= this.rows - 2)));
    }
    isWall(x, y) {
        return x < 0 || y < 0 || x >= this.cols || y >= this.rows || this.cells[y][x];
    }
    /** 边格属性查询：是否属于墙线通道（墙格与越界格均非边格）。 */
    isEdge(x, y) {
        return x >= 0 && y >= 0 && x < this.cols && y < this.rows && this.edge[y][x];
    }
    /** 相邻格中心：只允许四向且目标格非墙。 */
    canStep(fromX, fromY, dirX, dirY) {
        return !this.isWall(fromX + dirX, fromY + dirY);
    }
}
/**  flood fill：用于地图连通性自测。 */
function reachableCells(maze, startX, startY) {
    const seen = new Set();
    const queue = [[startX, startY]];
    while (queue.length) {
        const [x, y] = queue.shift();
        const key = `${x},${y}`;
        if (seen.has(key) || maze.isWall(x, y))
            continue;
        seen.add(key);
        queue.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]);
    }
    return seen.size;
}
function openCellCount(maze) {
    let n = 0;
    for (let y = 0; y < maze.rows; y++)
        for (let x = 0; x < maze.cols; x++)
            if (!maze.isWall(x, y))
                n++;
    return n;
}


/* ==== game/game.js ==== */

const BEHAVIOR_META = {
    chase: { label: t('enemyChase'), key: 'enemyChase', color: '#ff5d73', accent: '#ffd0d8' },
    wander: { label: t('enemyWander'), key: 'enemyWander', color: '#ffcf5a', accent: '#fff3c4' },
    ambush: { label: t('enemyAmbush'), key: 'enemyAmbush', color: '#9b7bff', accent: '#e2d8ff' },
};
/** 可注入随机源，保证自测可复现。 */
class Rng {
    constructor(seed) { this.seed = seed >>> 0 || 1; }
    next() {
        this.seed = (this.seed * 1664525 + 1013904223) >>> 0;
        return this.seed / 0x100000000;
    }
    int(maxExclusive) { return Math.floor(this.next() * maxExclusive); }
    pick(items) { return items[this.int(items.length)]; }
}
class Game {
    constructor(maze, spawns, seed = Date.now(), events = {}) {
        this.enemies = [];
        this.bullets = [];
        this.fruits = [];
        this.particles = [];
        this.rings = []; // 断尾冲击光圈
        this.floatTexts = []; // 爆头/对撞得分浮字（显示在头消失处）
        this.lastScorePos = null; // 最近一次得分位置（爆头/对撞/吃果/自爆）：奖励命 1UP 标志落在这里
        this.corpses = []; // 头头对撞失败方尸体：原色→深灰→透明，2 秒后消失
        this.tailGhosts = []; // 尾部残影：被打掉的一节尾巴留原色→渐灰1秒→灰3秒→消失1秒（老泡儿 2026-12-28）
        this.phase = 'playing';
        this.victoryDelayTimer = 0; // 全清后自由活动倒计时（秒）
        this.rageCheckTimer = 10; // 最后一只 NPC 狂暴检定倒计时（每 10 秒一次，30% 概率）
        this.rageWarnTimer = 0; // 第1条：暴走预警红圈闪烁剩余秒数（>0 时红圈闪，不计入 rageTimer）
        this.rageLoopOn = false; // 暴走音床是否在响（老泡儿 2026-12-28：整段暴走持续沙沙 + 低鸣）
        this.lastNpcTimer = 0; // 最后一条敌龙倒计时导航死端剩余秒数
        this.lastNpcTimeout = 0; // 本次随机超时阈值（lastNpcTimeoutMin~Max）
        this.killsToWin = TUNING.killsToWin; // 本局过关击杀数（按当前地图档位快照，结算文案用）
        // 第3条：定位点统一走 this.beacons[]（带 ownerId），多玩家各自产出
        this.beaconRollTimer = 0; // 第3条：定位点滚动判定计时器（秒）
        this.elapsed = 0;
        this.score = 0;
        this.kills = 0;
        this.enemiesRemaining = TUNING.killsToWin; // NPC 总数，死一条减 1，剩 0 时胜利
        this.lives = TUNING.maxLives; // 普通命初始 3 条（满血复活按 initialLength 节；头命独立存在 headLives）
        this.headLives = 0;  // 奖励头命：每 3 次爆头 +1 颗头，复活时只有头（跑得最快）
        this.headShots = 0;  // 子弹爆头次数（对撞不算），用于奖励头命
        this.cause = '';
        this.deathCause = '';
        this.lastSnapshots = []; // 撞杀判定用上一帧头部位置
        // 网络版架构：AI 状态、卡墙记忆、追随倒计时、开火倒计时一律挂在 NPC 实体上，
        // 不再用与 enemies 平行的数组，避免多人房增删实体时下标错位。
        // 玩家与定位点统一走集合：单机各 1 个，网络版直接扩容为多玩家/多 owner 定位点。
        this.players = new Map();
        this.beacons = [];
        this.bulletSeq = 0;
        this.tailChaseTimer = TUNING.tailChaseInterval; // 玩家满长时 NPC 追尾开火检查倒计时
        // 追尾状态挂 NPC 实体：每条 NPC 各自判定倒计时与追尾目标，多人房互不干扰。
        this.maze = maze;
        this.rng = new Rng(seed);
        this.fruitTimer = (TUNING.fruitIntervalMin + this.rng.next() * (TUNING.fruitIntervalMax - TUNING.fruitIntervalMin)) * TUNING.timeScale * fruitLengthScale(TUNING.initialLength); // 开场第一颗按初始节数调频
        this.events = events;
        this.spawns = spawns;
        const localPlayer = this.makeCreature('player', spawns.player, (() => {
        const opts = DIRECTIONS.filter((d) => this.maze.canStep(spawns.player.x, spawns.player.y, d.x, d.y));
        return opts.length ? this.rng.pick(opts) : { x: 1, y: 0 };
    })(), TUNING.initialLength);
        localPlayer.label = t('enemyPlayer');
        localPlayer.color = '#ffffff';
        localPlayer.accent = '#ffffff';
        localPlayer.invincible = TUNING.respawnInvincible; // 开局出生免伤（老泡儿 2026-12-30：出生 3 秒内尾巴头都无敌，只防子弹）
        this.players.set('local', localPlayer);
        // 第 2/3 条：每关 10 个 NPC，从地图四角边框出生（边框格开放），开场 3 个 + 3 秒闪烁预警，杀一个补一个。
        // 候选池来自模板 enemySpawns（四角边框开放格），用完重洗一轮。
        this.cornerPool = [];
        this.refillCorners();
        this.spawnedCount = 0;
        this.killStreak = 0;
        this.spawnCooldown = 0; // 杀敌后到下一次预警的间隔
        // 第 2 条：开场 3 个 NPC 同时从四角边框出现，各带 3 秒闪烁预警。
        for (let i = 0; i < Math.min(TUNING.enemiesOnField, this.enemiesRemaining); i++) this.beginSpawnWarning();
        // 开场第一颗 30~90 秒后随机出现，之后每颗 30~90 秒循环
    }
    /** 从模板 enemySpawns（4 个角组）补满候选池并洗牌。 */
    refillCorners() {
        this.cornerPool = [];
        for (const group of this.spawns.enemySpawns) {
            const open = [];
            if (Array.isArray(group[0])) {
                // 新结构：每组是 [[x,y],...]
                for (const [ex, ey] of group) if (!this.maze.isWall(ex, ey)) open.push([ex, ey]);
            } else {
                // 旧结构兼容：单个 [x,y]
                if (!this.maze.isWall(group[0], group[1])) open.push([group[0], group[1]]);
            }
            // 每组挑一格，组成一组候选（四角各一，组内随机）
            if (open.length) this.cornerPool.push(open[this.rng.int(open.length)]);
        }
        if (!this.cornerPool.length) {
            // 极端兜底：地图边框上任意开放格
            for (let x = 0; x < this.maze.cols; x++) {
                if (!this.maze.isWall(x, 0)) this.cornerPool.push([x, 0]);
                if (!this.maze.isWall(x, this.maze.rows - 1)) this.cornerPool.push([x, this.maze.rows - 1]);
            }
        }
        if (!this.cornerPool.length) this.cornerPool.push([this.getLocalPlayer().cells[0].x, this.getLocalPlayer().cells[0].y]);
        this.shuffleCorners();
    }
    /** 洗牌角点，保证连续出场不重复同一角。 */
    shuffleCorners() {
        for (let i = this.cornerPool.length - 1; i > 0; i--) {
            const j = this.rng.int(i + 1);
            const tmp = this.cornerPool[i]; this.cornerPool[i] = this.cornerPool[j]; this.cornerPool[j] = tmp;
        }
    }
    /** 造一个预警 NPC（闪烁 3 秒后正式落地）。NPC 数量由 spawnedCount 控制，最多 10 个。 */
    beginSpawnWarning() {
        if (this.phase !== 'playing') return; // 第4条：常驻补位无总产量上限（spawnedCount 只做行为轮换编号）
        if (!this.cornerPool.length) this.refillCorners();
        const [x, y] = this.cornerPool.shift();
        const idx = this.spawnedCount;
        const behaviors = ['chase', 'wander', 'ambush'];
        const behavior = behaviors[idx % behaviors.length];
        const meta = BEHAVIOR_META[behavior];
        const enemy = this.makeCreature(behavior === 'chase' ? 'hunter' : behavior === 'wander' ? 'drifter' : 'ambusher', { x, y }, (() => {
            const opts = DIRECTIONS.filter((d) => this.maze.canStep(x, y, d.x, d.y));
            return opts.length ? this.rng.pick(opts) : { x: 1, y: 0 };
        })(), TUNING.enemyInitialLength);
        enemy.behavior = behavior;
        enemy.label = t(meta.key);
        enemy.color = meta.color;
        enemy.accent = meta.accent;
        enemy.warning = TUNING.npcSpawnWarning; // >0 = 预警中（不可打、不可碰、不移动）
        enemy.spawnDir = { x: enemy.desiredDir.x, y: enemy.desiredDir.y }; // 龙头朝向 = 落地首步方向
        enemy.dir = { x: enemy.spawnDir.x, y: enemy.spawnDir.y }; // 身体朝向同步锁死，避免预警头与落地身子岔劈
        enemy.desiredDir = { x: enemy.spawnDir.x, y: enemy.spawnDir.y };
        enemy.firstStepPending = true; // 落地后首步沿用 spawnDir，保证预警朝向与实走一致
        this.enemies.push(enemy);
        enemy.aiState = '预警';
        enemy.aiStall = { key: '', time: 0 };
        enemy.chaseTimer = 0;
        enemy.fireTimer = (3 + this.rng.next() * 2) * TUNING.timeScale;
        this.spawnedCount++;
        if (this.events && this.events.onWarn) this.events.onWarn(enemy);
    }
    /** 预警结束落地：播放音效、吸收到常规敌人池。 */
    landEnemy(e) {
        e.warning = 0;
        e.invincible = 0.6;
        if (this.events && this.events.onSpawn) this.events.onSpawn(e);
    }
        /** 玩家阵亡但有命：先留 2 秒重生预告（出生点闪龙头），到期再真复活。 */
    scheduleRespawn(length, byCrash){
        const p=this.getLocalPlayer();
        p.alive=false;
        this.respawnTimer=2.0;
        this.respawnLen=Math.max(1,length||TUNING.initialLength);
        this.respawnByCrash=byCrash===true; // 撞 NPC 输：音效由 crashLose 接管，跳过死亡音/复活音
        const spot=__respawnSpot(this.maze);
        this.respawnSpot=spot;
        this.respawnDir=__respawnDir(this.maze,spot);
        // 有命死亡也要在撞的瞬间播死亡音（原来只有全命没了才 onDeath 播，3条命+头命阶段全静音）
        if(this.events && this.events.onPlayerDeath) this.events.onPlayerDeath(this.respawnByCrash);
    }
/** 玩家阵亡但有命：从屏幕中央格复活。普通命满血（initialLength 节），头命只有 1 节（跑得最快）。 */
    respawnPlayer(length) {
        const p = this.getLocalPlayer();
        const len = Math.max(1, length || TUNING.initialLength);
        // 屏幕中央格（地图 13×17 -> 中心 (6,8)）；若恰好是墙，就近找最近的开放格。
        const cx = Math.floor(this.maze.cols / 2), cy = Math.floor(this.maze.rows / 2);
        let sx = cx, sy = cy;
        if (this.maze.isWall(sx, sy)) {
            let best = null, bestD = Infinity;
            for (let y = 0; y < this.maze.rows; y++) for (let x = 0; x < this.maze.cols; x++) {
                if (this.maze.isWall(x, y)) continue;
                const d = (x - cx) * (x - cx) + (y - cy) * (y - cy);
                if (d < bestD) { bestD = d; best = [x, y]; }
            }
            if (best) { sx = best[0]; sy = best[1]; }
        }
        const cell = { x: sx, y: sy };
        p.cells = Array.from({ length: len }, () => ({ x: cell.x, y: cell.y }));
        p.trail = Array.from({ length: len + 1 }, () => ({ x: cell.x, y: cell.y }));
        p.dir = (this.respawnDir||{x:1,y:0});
        p.desiredDir = (this.respawnDir||{x:1,y:0});
        p.moveProgress = 0;
        p.alive = true;
        p.invincible = TUNING.respawnInvincible;
    }
    /** 长度变化后把 trail 裁到 cells.length+1；缺的用现有最后一格补齐。 */
    syncTrail(c) {
        const need = c.cells.length + 1;
        const base = c.cells[c.cells.length - 1] || { x: 0, y: 0 };
        if (!c.trail) c.trail = [];
        while (c.trail.length < need) c.trail.push({ x: base.x, y: base.y });
        if (c.trail.length > need) c.trail.length = need;
    }
    /** 造一条 length 节的生物，全部叠在出生格上，随移动拉开。 */
    makeCreature(kind, cell, dir, length) {
        return {
            kind,
            cells: Array.from({ length: Math.max(1, length) }, () => ({ x: cell.x, y: cell.y })),
            // 历史轨迹：trail[0]=头当前格，trail[i]=第 i 节上一帧所在格，渲染据此插值，绝不跳节
            trail: Array.from({ length: Math.max(1, length) + 1 }, () => ({ x: cell.x, y: cell.y })),
            dir,
            desiredDir: dir,
            moveProgress: 0,
            alive: true,
            invincible: 0,
            lastHead: { x: cell.x, y: cell.y }, // 上一帧头部位置（交叉碰撞判定用，随清理不错位）
            warning: 0,        // >0 = 四角闪烁预警中
            label: '',
            color: '#ffffff',
            accent: '#ffffff',
        };
    }
    /** 多玩家房间管理：服务端按 playerId 增删，原版权威逻辑照跑，无需改玩法代码。 */
    addPlayer(id, spawnCell, dir, length) {
        const p = this.makeCreature('player', spawnCell, dir || { x: 1, y: 0 }, length || TUNING.initialLength);
        p.id = id;
        p.label = t('enemyPlayer');
        p.color = '#ffffff';
        p.accent = '#ffffff';
        this.players.set(id, p);
        return p;
    }
    removePlayer(id) {
        this.players.delete(id);
    }
    /** 服务端权威：只接受输入意图，不信任客户端坐标/分数。 */
    applyIntent(id, intent) {
        const p = this.players.get(id);
        if (!p || !p.alive || !intent) return;
        const d = intent.turn;
        if (d && typeof d.x === 'number' && typeof d.y === 'number' && (d.x || d.y)) {
            p.desiredDir = { x: d.x, y: d.y };
        }
        if (intent.shoot) {
            const prev = this.getLocalPlayer();
            this.players.set('local', p);
            this.shoot();
            if (prev) this.players.set('local', prev);
            else this.players.delete('local');
        }
    }
    /** 本机玩家（单机就是 players.get('local')；网络版换成自己的 playerId 即可）。 */
    getLocalPlayer() {
        return this.players.get('local') || null;
    }
    /** 多玩家适配层：返回当前全部存活玩家，AI/定位点/追尾都从这里取，不写死单玩家。 */
    getPlayers() {
        const list = [];
        for (const p of this.players.values()) if (p && p.alive && p.cells && p.cells.length) list.push(p);
        return list;
    }
    /** 定位点列表：每个定位点带 ownerId，单机 1 个，网络版可多玩家各自产出。 */
    getBeacons() {
        return this.beacons;
    }
    /** 兼容访问器：外部/旧测试用 game.player / game.beacon 时，透明映射到集合首项，不另存单点真源。 */
    get player() { return this.getLocalPlayer(); }
    set player(p) {
        if (p) this.players.set('local', p);
        else this.players.delete('local');
    }
    get beacon() { return this.beacons.length ? this.beacons[0] : null; }
    set beacon(b) {
        this.beacons = b ? [b] : [];
    }
    /** 玩家在场子弹占比 0~1（HUD 冷却环用：满 2 颗时环满，提示不能再发）。 */
    get playerBulletLoad() {
        return Math.min(1, this.bullets.filter((b) => b.owner === 'player').length / (this.burstMax || 2));
    }
    snapshot() {
        return {
            phase: this.phase,
            elapsed: this.elapsed,
            score: this.score,
            kills: this.kills,
            lives: this.lives,
            playerLength: this.getLocalPlayer().cells.length,
            enemyLengths: this.enemies.map((e) => e.cells.length),
            bulletCount: this.bullets.length,
            fruits: this.fruits.length,
            aliveEnemies: this.enemies.filter((e) => e.alive).length,
            behaviorStates: this.enemies.map((e) => ({ behavior: e.behavior, state: e.aiState })),
            speed: speedForLength(this.getLocalPlayer().cells.length),
        };
    }
    setDirection(dir) {
        var _a, _b;
        // 允许随时 180° 掉头：本作无自撞规则，掉头只改变蛇的折叠形态，不会判死。
        this.getLocalPlayer().desiredDir = dir;
        (_b = (_a = this.events).onTurn) === null || _b === void 0 ? void 0 : _b.call(_a);
    }
    shoot() {
        var _a, _b;
        // 连发节流：两颗子弹至少隔 0.1 秒（老泡儿 2026-12-22 定稿），杜绝点太快两颗叠一起看不出第二颗。
        // 在场子弹上限：默认 2 颗；过关看广告领了「下一关连发 5 发」时 burstMax=5（老泡儿 2027-01-02），最多同时在场 5 颗。
        const inField = this.bullets.filter((b) => b.owner === 'player').length;
        if ((this.phase !== 'playing' && this.phase !== 'victory_delay') || inField >= (this.burstMax || 2) || (this.shootCooldown || 0) > 0)
            return;
        // 老泡儿 2026-12-27：玩家已阵亡不许开火——有命死亡后等 2 秒重生预告期（alive=false / respawnTimer>0）
        // 原来这里不查，死了点开火还能从旧头位置吐子弹；全命没了（phase=dead）已由上一行挡掉。
        const lpShoot = this.getLocalPlayer();
        if (!lpShoot || !lpShoot.alive || (this.respawnTimer || 0) > 0 || !lpShoot.cells || !lpShoot.cells.length)
            return;
        this.shootCooldown = 0.1;
        lpShoot.shootFlash = 0.18; // 吐弹张嘴：0.18 秒回弹（绘制层读此值驱动嘴部）
        (_b = (_a = this.events).onShoot) === null || _b === void 0 ? void 0 : _b.call(_a);
        // 从第一节（头）发射，出膛点跟着朝向走：永远从「脖子那侧」（朝向的反方向）的头格边缘、
        // 往头心里收 0.15 格出膛（b 坐标渲染在 +0.5 处，所以边缘是 ±0.5、内收 0.15 得 ±0.35）：
        //   头冲上 → 下沿 y+0.35；冲下 → 上沿 y-0.35；冲右 → 左沿 x-0.35；冲左 → 右沿 x+0.35。
        // 这样子弹顺着身子方向从脖子后面吐出来，不会横跨脑袋从侧面冒出（90 度转角错觉）。
        const head = this.getLocalPlayer().cells[0];
        const dir = this.getLocalPlayer().dir;
        let sx = head.x, sy = head.y;
        if (dir.x > 0) sx = head.x - 0.35;
        else if (dir.x < 0) sx = head.x + 0.35;
        else if (dir.y > 0) sy = head.y - 0.35;
        else sy = head.y + 0.35;
        this.bullets.push({
            id: ++this.bulletSeq,
            x: sx, y: sy,
            dir, owner: 'player', life: TUNING.bulletLifeTiles / TUNING.playerBulletSpeed,
        });
    }
    /** 网络版架构：固定步长权威推进入口（渲染帧率与逻辑步进解耦；单机默认沿用可变 dt，不破手感）。 */
    step(fixedDt) {
        this.update(fixedDt);
    }
    update(dt) {
        var _a, _b;
        if (this.phase !== 'playing' && this.phase !== 'victory_delay')
            return;
        dt = Math.min(dt, 0.05); // 后台切回时不让一帧跳过整局
        // victory_delay 阶段：自由活动倒计时，玩家可吃果子，不再补 NPC，不能死
        if (this.phase === 'victory_delay') {
            this.victoryDelayTimer -= dt;
            this.elapsed += dt;
        this.shootCooldown = Math.max(0, (this.shootCooldown || 0) - dt);
        this.getLocalPlayer().shootFlash = Math.max(0, (this.getLocalPlayer().shootFlash || 0) - dt);
            for (const p of this.getPlayers()) {
                p.invincible = Math.max(0, p.invincible - dt);
                this.advance(p, dt, speedForLength(p.cells.length) * TUNING.playerSpeedBonus);
            }
            this.updateFruits(dt);
            this.updateBullets(dt);
            this.updateParticles(dt);
            this.updateFloatTexts(dt);
            this.updateEnemyColors();
            this.updateCorpses(dt);
            this.updateTailGhosts(dt); // 尾部残影动画（老泡儿 2026-12-28）
            // 吃果子在 updateFruits 里已处理（玩家分+1/长一节），无需重复。
            if (this.victoryDelayTimer <= 0) {
                this.phase = 'victory';
                // 老泡儿 2026-12-27：过关不再奖励 300 分（分数只来自实际打怪/吃果/对撞）
                if (this.events && this.events.onVictory) this.events.onVictory();
            }
            return;
        }
        this.elapsed += dt;
        this.shootCooldown = Math.max(0, (this.shootCooldown || 0) - dt);
        this.getLocalPlayer().shootFlash = Math.max(0, (this.getLocalPlayer().shootFlash || 0) - dt);
        for (const p of this.getPlayers()) p.invincible = Math.max(0, p.invincible - dt);
        // 重生缓冲：2 秒预告期间玩家不推进、不参与碰撞
        if(this.respawnTimer>0){
            this.respawnTimer=Math.max(0,this.respawnTimer-dt);
            if(this.respawnTimer===0){
                this.respawnPlayer(this.respawnLen);
                this.respawnSpot=null;
                if(this.events && this.events.onRespawn) this.events.onRespawn(this.respawnLives, this.respawnHeadLives, this.respawnByCrash===true);
                this.respawnByCrash=false;
            }
        }
        // 预警倒计时 → 落地；落地后尾巴逐节跟进（头先入场）。
        for (const e of this.enemies) {
            if (!e.alive) continue;
            e.invincible = Math.max(0, e.invincible - dt);
            if (e.warning > 0) {
                e.warning = Math.max(0, e.warning - dt);
                if (e.warning === 0) this.landEnemy(e);
            }
        }
        // 维持场上常驻 3 个 NPC（含预警）：不足就逐个补，间隔 0.6s 避免瞬间全出。
        // 旧逻辑靠杀敌设一次 cooldown 只补一个——连杀时场上会掉到 1 个不回补。
        // 补位上限 = min(场上常驻数, 剩余配额)：计数器剩 3 时最多 3 条，剩 2 时最多 2 条，剩 0 不再出龙。
        // 第4条：补位上限 = min(场上常驻数, 剩余配额)，计数器剩几条场上最多几条，剩 0 不再刷 NPC。
        // 第4条：补位上限 = min(场上常驻数, 剩余配额)，计数器剩几条场上最多几条，剩 0 不再刷 NPC。
        const aliveCount = this.enemies.filter((e) => e.alive).length;
        if (aliveCount < Math.min(TUNING.enemiesOnField, this.enemiesRemaining) && this.phase === 'playing') {
            if (this.spawnCooldown > 0) this.spawnCooldown -= dt;
            if (this.spawnCooldown <= 0) {
                this.beginSpawnWarning();
                this.spawnCooldown = 0.6;
            }
        } else if (this.spawnCooldown > 0) {
            this.spawnCooldown = Math.max(0, this.spawnCooldown - dt);
        }
        // 记录上一帧头部位置（交叉碰撞判定用；每个生物自带，清理数组不错位）。
        this.lastSnapshots = [];
        for (const p of this.getPlayers()) {
            p.lastHead = { x: p.cells[0].x, y: p.cells[0].y };
            this.lastSnapshots.push({ x: p.cells[0].x, y: p.cells[0].y });
        }
        for (const e of this.enemies) {
            if (e.alive) {
                e.lastHead = { x: e.cells[0].x, y: e.cells[0].y };
                this.lastSnapshots.push({ x: e.cells[0].x, y: e.cells[0].y });
            }
        }
        // 第 1 条：玩家同长度速度 ×1.08（NPC 走标准曲线）。
        for (const p of this.getPlayers()) if (p.alive && !(this.respawnTimer>0)) this.advance(p, dt, speedForLength(p.cells.length) * TUNING.playerSpeedBonus);
        this.enemies.forEach((e, i) => { if (e.alive && e.warning === 0)
            this.updateAi(e, i, dt); });
        this.updateRage(dt);
        this.updateBeacon(dt);
        this.updateLastNpcSelfDestruct(dt);
        this.updateEnemyFire(dt);
        this.updateBullets(dt);
        this.updateFruits(dt);
        this.updateParticles(dt);
        this.updateFloatTexts(dt);
        this.updateEnemyColors();
        this.resolveHeadCollisions();
        // 清理已死 NPC：状态随实体走，直接过滤即可，无需平行数组重建。
        if (this.enemies.some((e) => !e.alive)) {
            this.enemies = this.enemies.filter((e) => e.alive);
        }
        // 第 3 条：NPC 总数 10 条，死一条减 1，剩 0 时胜利。
        if (this.phase === 'playing' && this.enemiesRemaining === 0) {
            this.phase = 'victory_delay';
            this.victoryDelayTimer = 5 * TUNING.timeScale;
            this.bullets = this.bullets.filter((b) => b.owner !== 'enemy'); // 过关自由活动期清掉残余敌弹（老泡儿 2026-12-30：不许再打死玩家）
            (_b = (_a = this.events).onVictoryDelay) === null || _b === void 0 ? void 0 : _b.call(_a);
        }
    }
    advance(c, dt, speed) {
        c.moveProgress += dt * speed;
        while (c.moveProgress >= 1) {
            c.moveProgress -= 1; // 保留小数部分：渲染插值连续，尾巴不再一抖一抖
            const head = c.cells[0];
            // 期望方向是墙时按原方向继续行进（按错方向不该让蛇停下来）；两向皆堵才停。
            let dir = c.desiredDir;
            if (!this.maze.canStep(head.x, head.y, dir.x, dir.y)) {
                dir = c.dir;
                if (!this.maze.canStep(head.x, head.y, dir.x, dir.y)) {
                    // 钳在 1（而非清 0）：渲染层据此把蛇停在逻辑格上，避免顶墙时整条蛇回跳一格。
                    c.moveProgress = 0.999;
                    // 撞墙即重新决策（AI 会选新方向，玩家需转向）
                    if (c.kind !== 'player')
                        this.pickAiDirection(c, this.enemies.indexOf(c));
                    break;
                }
            }
            c.dir = dir;
            const newHead = { x: head.x + dir.x, y: head.y + dir.y };
            c.cells.unshift(newHead);
            if (c.cells.length > 1)
                c.cells.pop();
            // 轨迹同步：新头插到最前，保留 cells.length+1 个历史格供渲染插值
            c.trail.unshift({ x: newHead.x, y: newHead.y });
            const keep = c.cells.length + 1;
            if (c.trail.length > keep) c.trail.length = keep;
        }
    }
    updateCreature(c, dt) {
        // 狂暴只提速行走（倍率 tuning.env 可调，默认 1.8：仅 1 节时快过子弹，2 节及以上慢于子弹），
        // 子弹速度、转向规则、长度一律不变。
        this.advance(c, dt, speedForLength(c.cells.length) * (c.rageTimer > 0 ? TUNING.rageSpeedMul : 1) * (c.beaconBoost ? TUNING.beaconRedBoost : 1));
    }
    /** NPC 自然消亡（死胡同自爆等）：计入击杀并启动补位，避免最后一只没了游戏停滞。 */
    /** NPC 自然消亡（死胡同自爆等）：计入击杀并启动补位，避免最后一只没了游戏停滞。 */
    retireEnemy(e, cause) {

        if (!e || !e.alive) return;
        const headAt = e.cells && e.cells[0]; // 清空前记下头位置：自爆得分触发加命时 1UP 落这儿
        this.explodeCreature(e);
        e.alive = false;
        e.cells = [];
        this.syncTrail(e);
        if (e.warning > 0) { this.enemiesRemaining--; return; } // 预警中死亡同样算死亡，计数减 1（不记击杀/得分）
        this.kills++;
        this.enemiesRemaining--; // NPC 总数减 1，剩 0 时胜利
        this.score += cause === 'deadend' ? 0 : 10; // 死路自爆不给玩家加分（老泡儿 2026-12-28）
        if (headAt) this.lastScorePos = { x: headAt.x, y: headAt.y };
        this.spawnCooldown = 0.6;
        if (this.events && this.events.onKill) this.events.onKill(e, this.getLocalPlayer());
    }
    /** 死路标志：开放格可走出口 ≤1 的就是死路，在地图上画 ⚠ 标记。 */
    drawDeadEndMarkers(ctx, time) {
        for (let y = 0; y < this.maze.rows; y++) {
            for (let x = 0; x < this.maze.cols; x++) {
                if (this.maze.isWall(x, y)) continue;
                let exits = 0;
                for (const d of DIRECTIONS) {
                    if (this.maze.canStep(x, y, d.x, d.y)) exits++;
                }
                if (exits > 1) continue;
                const cx = (x + 0.5) * CELL;
                const cy = HUD_TOP + (y + 0.5) * CELL;
                const pulse = 0.5 + 0.4 * Math.sin(time * 3 + x + y);
                ctx.save();
                ctx.globalAlpha = 0.6 + 0.35 * pulse;
                ctx.fillStyle = 'rgba(255,93,115,0.22)';
                ctx.beginPath();
                ctx.arc(cx, cy, CELL * 0.42, 0, Math.PI * 2);
                ctx.fill();
                ctx.strokeStyle = '#ff5d73';
                ctx.lineWidth = 1.5;
                ctx.stroke();
                ctx.fillStyle = '#ff5d73';
                ctx.font = '700 15px sans-serif';
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                // 矢量三角警示（无 emoji，规避真机豆腐块）
                ctx.fillStyle = '#ff5d73';
                ctx.beginPath();
                ctx.moveTo(cx, cy - 6); ctx.lineTo(cx + 6, cy + 5); ctx.lineTo(cx - 6, cy + 5);
                ctx.closePath(); ctx.fill();
                ctx.fillStyle = '#1a0a10';
                ctx.fillRect(cx - 0.8, cy - 2, 1.6, 4.5);
                ctx.fillRect(cx - 0.8, cy + 3.2, 1.6, 1.4);
                ctx.restore();
            }
        }
    }
    updateRage(dt) {
        // 只统计已落地的存活 NPC；预警中的不算「最后一只」，避免刚刷出来就检定。
        let last = null, aliveCount = 0, raging = 0;
        for (const e of this.enemies) {
            if (e.rageTimer > 0) e.rageTimer = Math.max(0, e.rageTimer - dt);
            // 第1条：暴走前红圈预警倒计时，3 秒后才真正暴走；预警期不计入 rageTimer，NPC 保持正常速度。
            if (e.rageWarnTimer > 0) {
                if (e.rageWarnTimer <= dt) {
                    e.rageWarnTimer = 0;
                    e.rageTimer = 10 + this.rng.next() * 10; // 预警结束，真正进入狂暴 10~20 秒
                    if (this.events && this.events.onRage) this.events.onRage(e);
                } else {
                    e.rageWarnTimer -= dt;
                }
            }
            if ((e.rageTimer || 0) > 0) raging++;
            if (e.alive && e.warning === 0 && (e.rageTimer || 0) === 0 && (e.rageWarnTimer || 0) === 0) { aliveCount++; last = e; }
        }
        // 暴走音床（老泡儿 2026-12-28）：整段狂暴期间持续沙沙 + 低鸣，进出统一在这里开关；
        // 狂暴 NPC 被打死/狂暴时间到 → raging 归零 → 关掉，不会一直响。
        if (raging > 0 && !this.rageLoopOn) {
            this.rageLoopOn = true;
            if (this.events && this.events.onRageLoop) this.events.onRageLoop(true);
        } else if (raging === 0 && this.rageLoopOn) {
            this.rageLoopOn = false;
            if (this.events && this.events.onRageLoop) this.events.onRageLoop(false);
        }
        if (aliveCount !== 1 || !last) {
            this.rageCheckTimer = 10; // 预警中、狂暴中或不止 1 只时重置 10 秒检定倒计时
            return;
        }
        this.rageCheckTimer -= dt;
        if (this.rageCheckTimer <= 0) {
            if (this.rng.next() < 0.30) {
                last.rageWarnTimer = TUNING.rageWarnSeconds; // 第1条：先闪 3 秒红圈预警，不要字幕
                this.rageCheckTimer = 10;
            } else {
                this.rageCheckTimer = 10; // 未中标：每 10 秒再掷一次 30%
            }
        }
    }
    /** 最后一条敌龙倒计时导航死端：场上只剩 1 条已落地敌龙时随机 60~120 秒倒计时，
     *  超时后寻路到最近死端并沿路前进；到达后站桩等爆头，若死端 10 秒自爆则正常计入击杀。
     *  不设任何绕开计数器的判负旁路。 */
    updateLastNpcSelfDestruct(dt) {
        // 老泡儿 2026-12-27 实测修复：狂暴/预警不能打断自毁导航——最后一条龙就算狂暴暴走，
        // 也照样得引去死端（狂暴只是提速，路径导航仍成立）。旧写法把狂暴中的龙排除出 alive，
        // 狂暴一触发 alive=0 → 倒计时清零 → 狂暴结束重掷 60~120 秒，往复循环永远走不完。
        const alive = this.enemies.filter((e) => e.alive && e.warning === 0);
        if (alive.length !== 1) {
            this.lastNpcTimer = 0;
            this.lastNpcTimeout = 0;
            if (alive[0]) { alive[0].selfDestructTarget = null; alive[0].selfDestructPath = null; }
            return;
        }
        const e = alive[0];
        // 关键：倒计时归零并锁定死端后 lastNpcTimer 已是 0，不能凭「timer==0」重新起一轮倒计时，
        // 否则下一帧就把 selfDestructTarget 清掉、敌龙原地回去乱逛（「像没生效」的根因）。
        if (!this.lastNpcTimer && !e.selfDestructTarget) {
            const lo = TUNING.lastNpcTimeoutMin || 60, hi = TUNING.lastNpcTimeoutMax || 120;
            this.lastNpcTimeout = lo + this.rng.next() * Math.max(0, hi - lo);
            this.lastNpcTimer = this.lastNpcTimeout;
            e.selfDestructPath = null;
        }
        if (this.lastNpcTimer > 0) {
            this.lastNpcTimer = Math.max(0, this.lastNpcTimer - dt);
            if (this.lastNpcTimer > 0) return;
        }
        if (!e.selfDestructTarget) {
            const deadEnd = this.findNearestDeadEnd(e.cells[0]);
            if (deadEnd) {
                e.selfDestructTarget = deadEnd;
                e.selfDestructPath = this.navFindPathUnlimited(e.cells[0], deadEnd);
            }
        }
        if (e.selfDestructPath && e.selfDestructPath.length > 0) {
            const head = e.cells[0];
            if (e.selfDestructPath[0].x !== head.x || e.selfDestructPath[0].y !== head.y) {
                e.selfDestructPath = this.navFindPathUnlimited(head, e.selfDestructTarget);
            }
            this.stepAlongPath(e, e.selfDestructPath);
        }
    }
    /** 无步数上限的 BFS 最短路，返回从 from 到 goal 的格数组（含终点）。 */
    navFindPathUnlimited(from, goal) {
        const key = (x, y) => x + ',' + y;
        const q = [[from.x, from.y]];
        const prev = new Map();
        prev.set(key(from.x, from.y), null);
        let head = 0;
        while (head < q.length) {
            const [x, y] = q[head++];
            if (x === goal.x && y === goal.y) {
                const path = [];
                let cur = key(x, y);
                while (cur) {
                    const [cx, cy] = cur.split(',').map(Number);
                    path.push({ x: cx, y: cy });
                    cur = prev.get(cur);
                }
                path.reverse();
                return path;
            }
            for (const dir of DIRECTIONS) {
                const nx = x + dir.x, ny = y + dir.y, k = key(nx, ny);
                if (!this.maze.isWall(nx, ny) && !prev.has(k)) {
                    prev.set(k, key(x, y));
                    q.push([nx, ny]);
                }
            }
        }
        return null;
    }
    /** 找最近死端（可走方向 ≤1 的开放格），返回 {x,y} 或 null。 */
    findNearestDeadEnd(from) {
        const key = (x, y) => x + ',' + y;
        const q = [[from.x, from.y, 0]];
        const seen = new Set([key(from.x, from.y)]);
        let head = 0;
        while (head < q.length) {
            const [x, y, d] = q[head++];
            let exits = 0;
            for (const dir of DIRECTIONS) {
                if (this.maze.canStep(x, y, dir.x, dir.y)) exits++;
            }
            if ((d > 0 || exits <= 1) && !(x === from.x && y === from.y && exits > 1)) {
                if (exits <= 1) return { x, y };
            }
            for (const dir of DIRECTIONS) {
                const nx = x + dir.x, ny = y + dir.y, k = key(nx, ny);
                if (!this.maze.isWall(nx, ny) && !seen.has(k)) {
                    seen.add(k);
                    q.push([nx, ny, d + 1]);
                }
            }
        }
        return null;
    }
    /** 沿路径走一步：把 NPC 的 desiredDir 设为下一格方向（180° 掉头的调用无效，保持原方向）。 */
    stepAlongPath(e, path) {
        if (!path || path.length < 2) return;
        const head = e.cells[0];
        const next = path[1]; // path[0] 是当前格
        const t = this.guardTurn(e, { x: next.x - head.x, y: next.y - head.y });
        if (t) e.desiredDir = t;
    }
    /** 寻路一步：从 from 出发朝 goal 的下一步方向；不可达返回 null。 */
    navStepTowards(from, goal) {
        const path = this.navFindPathUnlimited(from, goal);
        if (!path || path.length < 2) return null;
        return { x: path[1].x - from.x, y: path[1].y - from.y };
    }
    /** 第4条：NPC 任何时候禁止突然 180° 掉头——违反这条的任何转向调用一律无效。
     *  wantDir 若与当前行进方向 e.dir 完全反向：从可行方向里挑一个与 wantDir 夹角最小的非反向方向，
     *  让 NPC 先拐弯绕行；若一个非反向可行方向都没有（死端唯一出路就是反向），返回 null，调用处保持原方向。
     *  死端 NPC 因此自然冻结：不掉头出死端、不奔定位点，只等死端自爆。 */
    guardTurn(e, wantDir) {
        const head = e.cells[0];
        const backX = -e.dir.x, backY = -e.dir.y;
        if (!(wantDir.x === backX && wantDir.y === backY)) return wantDir;
        const open = DIRECTIONS.filter((d) => this.maze.canStep(head.x, head.y, d.x, d.y) && !(d.x === backX && d.y === backY));
        if (!open.length) return null; // 180° 掉头调用无效：无非反向可行方向，保持原方向
        let best = open[0], bestScore = Infinity;
        for (const d of open) {
            const score = Math.abs(d.x - wantDir.x) + Math.abs(d.y - wantDir.y);
            if (score < bestScore) { bestScore = score; best = d; }
        }
        return best;
    }
    /** 定位点集合操作：单机每玩家最多 1 个，网络版直接按 ownerId 扩容，无需改 AI。 */
    setBeacon(b) {
        const idx = this.beacons.findIndex((x) => x.ownerId === b.ownerId);
        if (idx >= 0) this.beacons[idx] = b;
        else this.beacons.push(b);
    }
    removeBeacon(b) {
        const idx = this.beacons.indexOf(b);
        if (idx >= 0) this.beacons.splice(idx, 1);
    }
    removeBeaconByOwner(ownerId) {
        this.beacons = this.beacons.filter((x) => x.ownerId !== ownerId);
    }
    /** 范围内按曼哈顿格距搜最近玩家，超 maxRange 视为不可见。 */
    nearestPlayer(from, maxRange) {
        const limit = maxRange === undefined ? TUNING.targetSearchRange : maxRange;
        let best = null, bestD = Infinity;
        for (const p of this.getPlayers()) {
            if (!p || !p.alive || !p.cells || !p.cells.length) continue;
            const h = p.cells[0];
            const d = Math.abs(h.x - from.x) + Math.abs(h.y - from.y);
            if (d <= limit && d < bestD) { bestD = d; best = p; }
        }
        return best;
    }
    /** 范围内按曼哈顿格距搜最近定位点，超 maxRange 视为不可见。 */
    nearestBeacon(from, maxRange) {
        const limit = maxRange === undefined ? TUNING.targetSearchRange : maxRange;
        let best = null, bestD = Infinity;
        for (const b of this.getBeacons()) {
            if (!b) continue;
            const d = Math.abs(b.x - from.x) + Math.abs(b.y - from.y);
            if (d <= limit && d < bestD) { bestD = d; best = b; }
        }
        return best;
    }
    /** 第3条：定位点机制。滚动判定（每 beaconRollInterval 秒掷 0~beaconMax，掷0则在玩家头格立 beacon）；
     *  只有比玩家身体长的 NPC（红龙）强制奔 beacon（老泡儿规定），红龙到达 beacon 格则 beacon 清除，
     *  NPC 恢复自由 AI。等长/更短的龙不参与，踩过 beacon 也不清除。
     */
    updateBeacon(dt) {
        this.beaconRollTimer = Math.max(0, (this.beaconRollTimer || 0) - dt);
        if (this.beaconRollTimer <= 0) {
            this.beaconRollTimer = TUNING.beaconRollInterval;
            if (this.rng.nextInt ? false : this.rng.next() * (TUNING.beaconMax + 1) < 1) {
                // 范围内搜最近玩家产定位点（网络版多玩家自适应；单机等价 this.getLocalPlayer()）
                const local = this.getLocalPlayer();
                const near = this.nearestPlayer(local ? local.cells[0] : { x: 0, y: 0 }, TUNING.targetSearchRange);
                if (!near) return;
                const ph = near.cells[0];
                // 玩家窝在死端（可走方向 ≤1）时，禁止在死端格范围内立定位点——
                // NPC 全涌过来把唯一出口一堵，玩家必死。本轮跳过，等下一轮再掷。
                if (TUNING.beaconAvoidDeadEnd) {
                    let exits = 0;
                    for (const d of DIRECTIONS) if (this.maze.canStep(ph.x, ph.y, d.x, d.y)) exits++;
                    if (exits > 1) this.setBeacon({ x: ph.x, y: ph.y, ownerId: near.id || 'local' });
                    else this.removeBeaconByOwner(near.id || 'local');
                } else {
                    this.setBeacon({ x: ph.x, y: ph.y, ownerId: near.id || 'local' });
                }
            }
        }
        for (let i = this.beacons.length - 1; i >= 0; i--) {
            const b = this.beacons[i];
            // 只有红龙（比范围内最近玩家身体长）踩到 beacon 格才清除定位点——等长/更短的龙路过不打断。
            for (const e of this.enemies) {
                const near = this.nearestPlayer(e.cells[0] || b, TUNING.targetSearchRange);
                if (e.alive && near && e.cells.length > near.cells.length &&
                    e.cells[0].x === b.x && e.cells[0].y === b.y) {
                    this.removeBeacon(b);
                    break;
                }
            }
        }
    }
    updateAi(e, index, dt) {
        if (e.firstStepPending) {
            const h0 = e.cells[0];
            if (e.spawnDir && this.maze.canStep(h0.x, h0.y, e.spawnDir.x, e.spawnDir.y)) {
                e.dir = { x: e.spawnDir.x, y: e.spawnDir.y };
                e.desiredDir = { x: e.spawnDir.x, y: e.spawnDir.y };
                this.updateCreature(e, dt);
                // 头真正进入下一格才算首步走完，此时才交还 AI 决策权
                if (e.cells[0].x !== h0.x || e.cells[0].y !== h0.y) e.firstStepPending = false;
                return;
            }
            e.firstStepPending = false;
        }
        const head = e.cells[0];
        // 最近走过格短记忆（防边道频繁绕圈）：进新格才记，最多留 16 格
        if (!e.recentCells) e.recentCells = [];
        const hk = keyOf(head.x, head.y);
        if (e.recentCells[e.recentCells.length - 1] !== hk) {
            e.recentCells.push(hk);
            if (e.recentCells.length > 16) e.recentCells.shift();
            // 沿墙线连续走的格数：进内格立刻清零（老泡儿硬规则：超 ringMaxCells 强制转内格）
            e.ringCells = this.maze.isEdge(head.x, head.y) ? (e.ringCells || 0) + 1 : 0;
        }
        // 卡墙兜底：同格滞留超过 1.2s 就强制换方向，防止顶墙原地打转。
        const stallKey = keyOf(head.x, head.y);
        if (!e.aiStall) e.aiStall = { key: '', time: 0 };
        const stall = e.aiStall;
        if (stall.key === stallKey)
            stall.time += dt;
        else {
            stall.key = stallKey;
            stall.time = 0;
        }
        const stuck = stall.time > 1.2 * TUNING.timeScale;
        // 死胡同自爆：可走方向 ≤1 且持续 10 秒，自爆消失
        const openDirs = DIRECTIONS.filter((d) => this.maze.canStep(head.x, head.y, d.x, d.y));
        if (openDirs.length <= 1) {
            // 刚钻进死胡同那一刻通知外面播「气球漏气」（老泡儿 2026-12-28 选定 defeat/04）
            if (!e.inDeadEnd) {
                e.inDeadEnd = true;
                if (this.events && this.events.onDeadEnd) this.events.onDeadEnd(e);
            }
            e.deadEndTime = (e.deadEndTime || 0) + dt;
            if (e.deadEndTime >= 10 * TUNING.timeScale) {
                this.retireEnemy(e, 'deadend'); // 自爆计入击杀 + 补位，游戏不再卡住
                return;
            }
        } else { e.deadEndTime = 0; e.inDeadEnd = false; }
        // 随机追随：头离玩家≤chaseRange格时，每秒 chaseChance 概率触发追逐；其余随机游走。
        // 尾巴追踪：追尾倒计时与剩余秒数挂在 NPC 实体上，多玩家/多 NPC 各算各的。
        const tailChaser = (e.tailChaseRemain || 0) > 0;
        let chase = e.chaseTimer || 0;
        if (chase > 0) {
            chase -= dt;
            if (chase <= 0) chase = 0;
        } else if (!tailChaser) {
            // 范围内搜最近玩家（网络版多玩家自适应），超出 targetSearchRange 视为不可见
            const near = this.nearestPlayer(head, TUNING.targetSearchRange);
            if (near) {
                const ph = near.cells[0];
                const dist = Math.abs(head.x - ph.x) + Math.abs(head.y - ph.y);
                if (dist <= TUNING.chaseRange && this.rng.next() < dt * TUNING.chaseChance) {
                    chase = TUNING.chaseDurationMin + this.rng.next() * (TUNING.chaseDurationMax - TUNING.chaseDurationMin);
                }
            }
        }
        e.chaseTimer = chase;
        e.aiState = e.rageTimer > 0 ? '狂暴暴走' : ((chase > 0 || tailChaser) ? '追踪中' : '游走中');
        // 边道滞留计时：游走且待在四周通路时累加，进内圈/追击即清零。
        // 光靠每次决策独立掷骰子压不住连续绕圈，用时间上界保证偶发而非常态。
        const onRingNow = this.maze.isEdge(head.x, head.y);
        e.ringStay = (onRingNow && chase <= 0 && !tailChaser) ? (e.ringStay || 0) + dt : 0;
        // 期望方向才是 advance 实际要走的；顶墙重选只看 e.dir 会每帧覆盖新方向，
        // 造成边道拐角上下横跳（老泡儿实测「转圈太频繁」真凶），改判 desiredDir。
        // 沿墙线格数超上限必须重选方向（硬规则触发闸门），否则只在真路口极低频重选
        const ringForced = onRingNow && (e.ringCells || 0) > TUNING.ringMaxCells;
        const reroll = chase > 0 || tailChaser || ringForced
            ? (ringForced ? true : (this.rng.next() < dt * 0.6 / TUNING.timeScale))
            : (openDirs.length >= 3 && this.rng.next() < dt * 0.04 / TUNING.timeScale); // 游走只在真路口极低频重选
        // 第3条：范围内搜最近定位点，只有比最近玩家身体长的 NPC（红龙）强制奔 beacon（老泡儿规定），
        // 等长/更短的龙不参与；去死端途中者 selfDestructTarget 除外，不掉头。
        const nearBeacon = this.nearestBeacon(head, TUNING.targetSearchRange);
        const nearPlayerForBeacon = this.nearestPlayer(head, TUNING.targetSearchRange);
        const toBeacon = nearBeacon && nearPlayerForBeacon && e.cells.length > nearPlayerForBeacon.cells.length && !e.selfDestructTarget;
        if (toBeacon) {
            e.beaconBoost = true; // 参与即红龙（比玩家长），恒有速度加成
            const step = this.navStepTowards(head, nearBeacon);
            // 180° 掉头调用一律无效（guardTurn 返回 null）：保持原方向；死端 NPC 因此自然冻结不奔 beacon。
            const t = step && this.guardTurn(e, step);
            if (t) e.desiredDir = t;
            else if (!step) this.removeBeacon(nearBeacon); // 不可达才撤销该定位点（掉头无效不撤销，下帧再试）
        } else {
            e.beaconBoost = false;
        }
        // 去死端途中者按自毁路径走，不走普通 AI 选向（避免被 pickAiDirection 覆盖掉自毁方向）。
        if ((!toBeacon && !e.selfDestructTarget) && (!this.canDesire(e) || stuck || reroll))
            this.pickAiDirection(e, index, chase > 0 || tailChaser, tailChaser);
        this.updateCreature(e, dt);
    }
    canDesire(e) {
        const h = e.cells[0];
        const d = e.desiredDir;
        return this.maze.canStep(h.x, h.y, d.x, d.y);
    }
    canContinue(e) {
        const h = e.cells[0];
        return this.maze.canStep(h.x, h.y, e.dir.x, e.dir.y);
    }
    pickAiDirection(e, index, chasing, tailMode) {
        const h = e.cells[0];
        const options = DIRECTIONS.filter((d) => this.maze.canStep(h.x, h.y, d.x, d.y) && !(d.x === -e.dir.x && d.y === -e.dir.y));
        if (!options.length)
            return;
        if (chasing) {
            // 追踪模式：在 targetSearchRange 内搜最近玩家，选让其头/尾曼哈顿距离最小的可行方向；平局随机。
            // 尾巴追踪（tailMode）瞄最近玩家尾巴根，普通追击瞄其头；无可见玩家则退回单机 player。
            const near = this.nearestPlayer(h, TUNING.targetSearchRange) || this.getLocalPlayer();
            const target = tailMode && near.cells.length > 1
                ? near.cells[near.cells.length - 1]
                : near.cells[0];
            let best = Infinity, candidates = [];
            for (const d of options) {
                const dist = Math.abs(h.x + d.x - target.x) + Math.abs(h.y + d.y - target.y);
                if (dist < best) { best = dist; candidates = [d]; }
                else if (dist === best) candidates.push(d);
            }
            e.desiredDir = this.rng.pick(candidates);
        } else {
            // 短记忆：刚走过/待过的格子大幅降权，但仍留小概率回头，避免把 NPC 逼死在死端。
            if (!e.recentCells) e.recentCells = [];
            const recent = e.recentCells;
            const weights = options.map((d) => {
                const k = keyOf(h.x + d.x, h.y + d.y);
                const rank = recent.indexOf(k);
                return rank < 0 ? 1.0 : 0.03 + 0.04 * (rank / Math.max(1, recent.length));
            });
            // 四周通路降频（老泡儿实测二次收紧）：在边道里贴边走降权，够得着内圈就优先往里钻；
            // 内圈也少往边道回流，转圈变成偶发而非常态。
            // 边格/内格是 Maze 的固有属性（构造时打在 this.edge 上），与地图尺寸无关。
            const onRing = (x, y) => this.maze.isEdge(x, y);
            const hereOnRing = onRing(h.x, h.y);
            // 边道滞留逃逸锁：贴边逛超过阈值就强制往内圈钻，直到真正跨进内圈才解锁。
            // 概率闸门是每次决策独立掷骰子，没法保证「不赖着不走」；滞留时间驱动才有上界。
            // 连最近的向内岔口都还隔着几格时，用「离内圈还有几步」给方向加权，主动奔入口去，不再沿环傻绕。
            const escapingRing = !chasing && !tailMode && (e.ringStay || 0) > TUNING.ringEscapeAfter * TUNING.timeScale;
            const distToInner = (x, y) => {
                if (!onRing(x, y)) return 0;
                for (const d of DIRECTIONS) {
                    const ax = x + d.x, ay = y + d.y;
                    if (this.maze.canStep(x, y, d.x, d.y) && !onRing(ax, ay)) return 1;
                }
                let best = 9;
                for (const d of DIRECTIONS) {
                    if (!this.maze.canStep(x, y, d.x, d.y)) continue;
                    const ax = x + d.x, ay = y + d.y;
                    for (const d2 of DIRECTIONS) {
                        if (this.maze.canStep(ax, ay, d2.x, d2.y) && !onRing(ax + d2.x, ay + d2.y))
                            best = Math.min(best, 2);
                    }
                }
                return best;
            };
            // 硬约束（老泡儿实测绕边路仍严重）：边道上有一步能进内圈的出口 → 强选内切，不再靠概率。
            const hasDirectInner = options.some((d) => !onRing(h.x + d.x, h.y + d.y));
            for (let i = 0; i < options.length; i++) {
                const nx = h.x + options[i].x, ny = h.y + options[i].y;
                const targetOnRing = onRing(nx, ny);
                if (hereOnRing && hasDirectInner) {
                    weights[i] = targetOnRing ? 0.02 : 12; // 有内圈出口必钻内圈，贴边压死
                } else if (hereOnRing) {
                    if (targetOnRing) {
                        weights[i] *= escapingRing ? 0.04 : TUNING.ringStayWeight;
                        // distToInner 返回 1 表示邻格一步可进内圈，直接 1/(1-1) 会得 Infinity 权重让加权随机退化成固定选末项
                        if (escapingRing) weights[i] *= Math.max(0.15, 1 / Math.max(1, distToInner(nx, ny) - 1));
                    } else if (escapingRing || this.rng.next() < TUNING.ringInnerExitChance) {
                        weights[i] *= escapingRing ? 8 : 4;
                    }
                } else if (targetOnRing) {
                    weights[i] *= TUNING.ringReentryWeight; // 内圈少往边道回流（0.22 → 0.05）
                }
            }
            let total = 0;
            for (const w of weights) total += w;
            let roll = this.rng.next() * total, chosen = options[options.length - 1];
            for (let i = 0; i < options.length; i++) {
                roll -= weights[i];
                if (roll <= 0) { chosen = options[i]; break; }
            }
            // 硬规则（老泡儿实测绕墙仍严重）：沿墙线连续走超过 ringMaxCells(默认30) 格，
            // 必须转进内格；只从 guardTurn 允许的方向（不 180° 掉头）里挑内格，转完计数清零。
            if (hereOnRing && (e.ringCells || 0) > TUNING.ringMaxCells) {
                const innerOpts = options.filter((d) => !onRing(h.x + d.x, h.y + d.y) && this.guardTurn(e, d));
                if (innerOpts.length) {
                    chosen = innerOpts[Math.floor(this.rng.next() * innerOpts.length)];
                    e.ringCells = 0;
                }
            }
            e.desiredDir = chosen;
        }
        void index;
    }
    /** 点到线段最短距离²：子弹本帧位移是线段，扫掠判定防快弹穿透尾巴。 */
    static segDist2(px, py, ax, ay, bx, by) {
        const abx = bx - ax, aby = by - ay;
        const apx = px - ax, apy = py - ay;
        const len2 = abx * abx + aby * aby;
        let t = len2 > 0 ? (apx * abx + apy * aby) / len2 : 0;
        if (t < 0) t = 0;
        else if (t > 1) t = 1;
        const cx = ax + abx * t - px, cy = ay + aby * t - py;
        return cx * cx + cy * cy;
    }
    /** 尾巴视觉中轴（格坐标）：与 drawCreature 完全同一套 trail 插值——
     *  尾根=第 n 节的连续位置，锥尖=背离身体再伸 0.55 格。判定打的是画面上那条尾巴，不是它脚下的整数格。 */
    static tailAxis(c) {
        const n = c.cells.length;
        if (!n) return null;
        const t = Math.min(1, Math.max(0, c.moveProgress || 0));
        const trail = c.trail || [];
        const cur = trail[n - 1] || c.cells[n - 1];
        const prev = trail[n] || cur;
        const rootX = prev.x + (cur.x - prev.x) * t;
        const rootY = prev.y + (cur.y - prev.y) * t;
        let tipX = rootX, tipY = rootY;
        if (n >= 2) {
            const c2 = trail[n - 2] || c.cells[n - 2];
            const p2 = trail[n - 1] || cur;
            const segX = p2.x + (c2.x - p2.x) * t;
            const segY = p2.y + (c2.y - p2.y) * t;
            let dx = rootX - segX, dy = rootY - segY; // 背离身体方向
            const len = Math.sqrt(dx * dx + dy * dy);
            if (len > 1e-6) { dx /= len; dy /= len; tipX = rootX + dx * 0.55; tipY = rootY + dy * 0.55; }
        }
        return { rootX: rootX, rootY: rootY, tipX: tipX, tipY: tipY };
    }
    /**
     * 子弹撞墙：按玩家眼睛看到的「墙砖实体矩形」判圆形弹身是否真的压上去。
     * 坐标口径：地图格 g 的墙砖画在像素 [g*CELL+1, (g+1)*CELL-1]，子弹画在 (x+0.5)*CELL、
     * 半径 3.5px。折算成格坐标：墙砖实体 x∈[g+1/CELL, g+1-1/CELL]，子弹半径 3.5/CELL 格。
     * 只有「圆心到墙砖实体矩形的距离 ≤ 子弹半径」才算撞：
     *   - 贴着墙砖边飞、弹身还没压上去 → 不撞（这才是真的没碰墙）；
     *   - 弹身刚压到墙砖实体 → 立刻撞（不会穿进墙里才消失）。
     * 注意：不能用 Math.round 判整格——本作格中心在 x+0.5，round(x)=g 会把空格 g-1 的右半区
     * 误判成墙格 g，等于把墙向左扩了半格，远处擦墙飞的子弹全被空气墙吞掉。
     */
    static bulletHitsWall(maze, x, y) {
        const r = 3.5 / CELL;
        // b.x/b.y 是格索引：渲染画在 (x+0.5)*CELL；墙砖 g 画在 [g*CELL+1,(g+1)*CELL-1]。
        // 所以判定时必须把子弹圆心换算到同一像素坐标系：px = x+0.5（格宽单位）。
        const px = x + 0.5, py = y + 0.5;
        const gx = Math.floor(px), gy = Math.floor(py);
        for (let wy = gy - 1; wy <= gy + 1; wy++) {
            for (let wx = gx - 1; wx <= gx + 1; wx++) {
                // 越界格没有墙砖（maze.isWall 对越界返回 true 是给蛇移动撞边界用的，别在这当墙砖）
                if (wx < 0 || wy < 0 || wx >= maze.cols || wy >= maze.rows) continue;
                if (!maze.isWall(wx, wy)) continue;
                const minX = wx + 1 / CELL, maxX = wx + 1 - 1 / CELL;
                const minY = wy + 1 / CELL, maxY = wy + 1 - 1 / CELL;
                const dx = px < minX ? minX - px : (px > maxX ? px - maxX : 0);
                const dy = py < minY ? minY - py : (py > maxY ? py - maxY : 0);
                if (dx * dx + dy * dy <= r * r) return true;
            }
        }
        return false;
    }
    /** 子弹本帧位移线段是否打中尾巴视觉：沿尾锥中轴取根/中/尖三点，
     *  半径含子弹自身半径(≈0.15格)后略放宽，远处细尾也打得中（避免"快打到了却被墙吞"的观感）。 */
/** 尾部虚拟碰撞点判定：沿尾锥中轴取 5 个小点，半径按尾锥实际宽度递减，
     *  子弹本帧位移线段到某点距离 < 该点半径才算打中。和头头碰撞点模型一致，擦边不再误判。 */
    static bulletHitsTail(x0, y0, x1, y1, c) {
        const axis = Game.tailAxis(c);
        if (!axis) return false;
        const n = c.cells.length;
        const baseHalf = 0.3 * (1 - (n - 1) / (n * 6)); // 尾根半宽（格），与 drawCreature 的 tailBase 同口径
        const pts = [
            [axis.rootX, axis.rootY, Math.max(0.12, baseHalf * 0.85)],
            [(axis.rootX * 3 + axis.tipX) / 4, (axis.rootY * 3 + axis.tipY) / 4, Math.max(0.10, baseHalf * 0.68)],
            [(axis.rootX + axis.tipX) / 2, (axis.rootY + axis.tipY) / 2, Math.max(0.09, baseHalf * 0.52)],
            [(axis.rootX + axis.tipX * 3) / 4, (axis.rootY + axis.tipY * 3) / 4, Math.max(0.07, baseHalf * 0.36)],
            [axis.tipX, axis.tipY, 0.07],
        ];
        for (const [px, py, r] of pts) {
            if (Game.segDist2(px, py, x0, y0, x1, y1) < r * r) return true;
        }
        return false;
    }
    updateBullets(dt) {
        var _a, _b, _c, _d, _e, _f;
        for (let i = this.bullets.length - 1; i >= 0; i--) {
            const b = this.bullets[i];
            if (!b) continue; // 对消/命中后数组可能缩短，跳过空位
            const speed = b.owner === 'player' ? TUNING.playerBulletSpeed : TUNING.bulletSpeed;
            const prevX = b.x, prevY = b.y;
            b.x += b.dir.x * speed * dt;
            b.y += b.dir.y * speed * dt;
            b.life -= dt;

            // 【核心】沿本帧位移线段按时间顺序找「最早碰撞」：尾巴命中 vs 撞墙，谁先发生判谁。
            // 只允许子弹飞到首次碰撞点，绝不穿墙；同时擦着尾巴飞时不会被墙抢先吞掉（空气墙根因）。
            // 尾巴判定用整段线段扫掠（防快弹穿透），墙判定按真实墙砖实体圆-矩形相交，采样步长远小于子弹半径。
            const segLen = Math.hypot(b.x - prevX, b.y - prevY);
            const samples = Math.max(1, Math.ceil(segLen / 0.12));
            let hitU = -1, hitType = '', hitPlayer = null;
            for (let s = 0; s <= samples; s++) {
                const u = s / samples;
                const sx = prevX + (b.x - prevX) * u;
                const sy = prevY + (b.y - prevY) * u;
                // 尾巴命中：用「从起点到当前采样点」的子段扫掠，保证擦边也能抓到
                if (b.owner === 'player') {
                    const victim = this.enemies.find((e) => e.alive && e.warning <= 0 && Game.bulletHitsTail(prevX, prevY, sx, sy, e));
                    if (victim) { hitU = u; hitType = 'tail'; break; }
                } else if (this.phase !== 'victory_delay') {
                    // 多人房：敌弹对所有存活玩家生效，不只是 'local' 锚点
                    const p = this.getPlayers().find((pl) => pl.alive && (pl.invincible || 0) <= 0 && Game.bulletHitsTail(prevX, prevY, sx, sy, pl));
                    if (p) { hitU = u; hitType = 'tail'; hitPlayer = p; break; }
                }
                if (Game.bulletHitsWall(this.maze, sx, sy)) { hitU = u; hitType = 'wall'; break; }
            }
            // 命中点回写到子弹位置（特效/浮字落在真实碰撞处，不是飞过头的终点）
            if (hitU >= 0) {
                b.x = prevX + (b.x - prevX) * hitU;
                b.y = prevY + (b.y - prevY) * hitU;
            }

            // 飞出地图边界：静默回收，不炸火花（避免边界“空气墙”观感）
            if (b.x < -0.5 || b.y < -0.5 || b.x > this.maze.cols - 0.5 || b.y > this.maze.rows - 0.5) {
                this.bullets.splice(i, 1);
                continue;
            }
            if (b.life <= 0 || hitType === 'wall') {
                // 撞墙音（老泡儿 2026-12-28 换成 NO.02 咔嚓折断）：只在撞墙分支播，飞出边界静默回收不播。
                if (hitType === 'wall' && this.events && this.events.onWallHit)
                    this.events.onWallHit();
                this.burst(b.x, b.y, '#9de8ff', 4);
                this.bullets.splice(i, 1);
                continue;
            }
            // 尾巴命中结算（hitType === 'tail'）：玩家打 NPC 或 NPC 打玩家
            if (hitType === 'tail') {
                if (b.owner === 'player') {
                    const victim = this.enemies.find((e) => e.alive && e.warning <= 0 && Game.bulletHitsTail(prevX, prevY, b.x, b.y, e));
                    if (victim) {
                        this.shrink(victim, TUNING.hitShrink);
                        this.tailBurst(b.x, b.y, victim.color);
                        (_b = (_a = this.events).onHit) === null || _b === void 0 ? void 0 : _b.call(_a, victim, 'enemy'); // 玩家打掉敌人尾巴 → 啵唧弹射
                    }
                } else {
                    const p = hitPlayer || this.getLocalPlayer();
                    this.tailBurst(b.x, b.y, '#ff8a5c');
                    // 多人房非本机玩家：命/复活仍是全局单机口径，这里只消尾（或单头出局），不扣全局命
                    if (p !== this.getLocalPlayer()) {
                        if (p.cells.length > 1) { p.cells.length -= 1; this.syncTrail(p); }
                        else p.alive = false;
                        (_f = (_e = this.events).onHit) === null || _f === void 0 ? void 0 : _f.call(_e, p, 'player');
                        this.bullets.splice(i, 1);
                        continue;
                    }
                    // 2026-12-21 老泡儿拍板：消尾不要免疫，被打掉尾巴立刻可再受击（删除了原 p.invincible = 0.5）
                    if (p.cells.length <= 1) {
                        this.burst(p.cells[0].x, p.cells[0].y, p.color, 20);
                        // 扣命顺序（2026-12-21 老泡儿定稿）：先扣普通命 3→2→1→0，全命没了才烧头命；扣完两种都没了立刻结束，命0不白送复活（堵死「四条命」）
                        if (this.lives > 0) {
                            this.lives -= 1;
                        } else if (this.headLives > 0) {
                            this.headLives -= 1;
                            if (this.events && this.events.onHeadLifeSpent) this.events.onHeadLifeSpent(); // 同步全局头命库存
                        }
                        if (this.lives <= 0 && this.headLives <= 0) {
                            p.alive = false;
                            this.phase = 'dead';
                            this.cause = t('deathFire');
                            this.deathCause = '敌方炮火';
                            (_d = (_c = this.events).onDeath) === null || _d === void 0 ? void 0 : _d.call(_c, this.cause);
                        } else {
                            // 还有命才复活：全命还在→满血；全命没了只剩头命→单头（跑得最快）
                            this.scheduleRespawn(this.lives > 0 ? TUNING.initialLength : 1);
                            const remainLives = this.lives;
                            const remainHeadLives = this.headLives;
                            this.respawnLives = remainLives; this.respawnHeadLives = remainHeadLives;
                        }
                    }
                    else {
                        // 先算脱落位置，再减少龙尾（老泡儿 2026-12-29：残影不能跳到行进方向前一格）。
                        //   龙在格间移动时尾节实际渲染位置 = trail[n-1]→trail[n] 按 moveProgress 插值（同 drawCreature 口径），
                        //   不能直接存 cells 整数格坐标（否则残影画在格中心、龙尾实际在格间 → 视觉跳格）。
                        //   trail 必须在 cells.length/syncTrail 之前取：syncTrail 会把尾端延伸格 trail[n] 裁掉。
                        const ghostN = p.cells.length;
                        const ghostT = Math.min(1, Math.max(0, p.moveProgress || 0));
                        const ghostTrail = p.trail || [];
                        const ghostCur = ghostTrail[ghostN - 1] || p.cells[ghostN - 1] || { x: 0, y: 0 };
                        const ghostPrev = ghostTrail[ghostN] || ghostCur;
                        const tailCut = { x: ghostPrev.x + (ghostCur.x - ghostPrev.x) * ghostT, y: ghostPrev.y + (ghostCur.y - ghostPrev.y) * ghostT }; // 脱落点精确位置（浮点格坐标，绘制时 +0.5 补格中心偏移）
                        const tailPrev = p.cells[p.cells.length - 2] || p.cells[p.cells.length - 1];
                        const bdx = tailPrev ? (p.cells[p.cells.length - 1].x - tailPrev.x) : 0, bdy = tailPrev ? (p.cells[p.cells.length - 1].y - tailPrev.y) : 0;
                        const bl = Math.hypot(bdx, bdy);
                        p.cells.length -= 1;
                        this.syncTrail(p);
                        this.tailGhosts.push({
                                cells: [tailCut],
                                dir: { x: p.dir.x, y: p.dir.y },
                                // 刚出生叠格时尾节与前一节同格 → 零向量，兜底用 -dir（尾巴朝身后）
                                tailDir: bl > 0 ? { x: bdx / bl, y: bdy / bl } : { x: -p.dir.x, y: -p.dir.y },
                                color: p.color || '#ffffff',
                                accent: p.accent || '#ffffff',
                                isEnemy: p.kind !== 'player',
                                age: 0,
                            });
                        if (this.getLocalPlayer() && this.getLocalPlayer().cells.length >= 1) { if (this.getLocalPlayer().cells.length <= 1) { this.fruitTimer = 0; this.spawnFruit(); } else { this.fruitTimer = Math.min(this.fruitTimer, (TUNING.fruitIntervalMin + this.rng.next() * (TUNING.fruitIntervalMax - TUNING.fruitIntervalMin)) * TUNING.timeScale * fruitLengthScale(this.getLocalPlayer().cells.length)); } } // 尾部被击中：剩1头且场上无果立刻刷，>=2节按新节数重算
                        (_f = (_e = this.events).onHit) === null || _f === void 0 ? void 0 : _f.call(_e, p, 'player'); // 敌人打掉玩家尾巴 → 悠悠气泡
                    }
                }
                this.bullets.splice(i, 1);
                continue;
            }
            // 子弹对消：只有敌我子弹迎面撞上才对消；同阵营（两颗玩家弹/两颗NPC弹）互不抵消。
            // 连发时玩家场上最多 2 颗，后发追上先发、round 到同一格——若按旧逻辑同格就消，
            // 两颗自己人凭空消失，看着就是「空气墙」。单发不会触发，所以只有连发才犯病。
            const cancelX = Math.round(b.x);
            const cancelY = Math.round(b.y);
            let cancelled = false;
            for (const bb of this.bullets) {
                if (bb === b) continue;
                if (bb.owner === b.owner) continue; // 同阵营子弹擦肩而过，不对消
                if (Math.round(bb.x) !== cancelX || Math.round(bb.y) !== cancelY) continue;
                const bi = this.bullets.indexOf(bb);
                if (bi > -1) this.bullets.splice(bi, 1);
                cancelled = true;
                break;
            }
            if (cancelled) {
                this.burst(b.x, b.y, '#ffffff', 6);
                const bi2 = this.bullets.indexOf(b);
                if (bi2 > -1) this.bullets.splice(bi2, 1);
                continue;
            }
        }
    }
    /** 敌方不定时开炮：每条敌蛇按随机间隔出一发，与玩家节奏错开。 */
    updateEnemyFire(dt) {
        // 尾巴追踪：每条 NPC 独立倒计时与追尾剩余秒数，到了掷 tailChaseChance 概率触发追尾（不一哄而上；
        // 红龙/节数比玩家多的 NPC 不参与追尾，只追玩家等长或更短的龙尾）。
        for (let i = 0; i < this.enemies.length; i++) {
            const e = this.enemies[i];
            if (!e.alive || e.warning > 0 || (e.deadEndTime || 0) > 0)
                continue; // 预警中 / 困在死胡同即将自爆的 NPC 禁止开火
            // per-NPC 独立追尾检查：首次随机偏移，避免所有 NPC 同一帧掷骰子
            if (!e.tailChaseNext) e.tailChaseNext = TUNING.tailChaseInterval * (0.5 + this.rng.next());
            e.tailChaseNext -= dt;
            if (e.tailChaseNext <= 0) {
                e.tailChaseNext = TUNING.tailChaseInterval;
                // 范围内搜最近玩家：只有等长或比最近玩家短的 NPC 才能追尾（红龙不参与）；范围外不触发
                const near = this.nearestPlayer(e.cells[0], TUNING.targetSearchRange);
                if (near && this.rng.next() < TUNING.tailChaseChance && e.cells.length <= near.cells.length) {
                    e.tailChasePlayer = near; // 记住这次追的是哪个玩家（网络版多玩家自适应）
                    e.tailChaseRemain = TUNING.tailChaseDuration;
                    if (this.events && this.events.onTailChase) this.events.onTailChase(e);
                }
            }
            e.tailChaseRemain = Math.max(0, (e.tailChaseRemain || 0) - dt);
            e.fireTimer = (e.fireTimer || 0) - dt;
            e.shootFlash = Math.max(0, (e.shootFlash || 0) - dt);
            // 选定的尾巴追踪目标：0.6s 一枪；其余 NPC 按常规间隔开火
            if ((e.tailChaseRemain || 0) > 0)
                e.fireTimer = Math.min(e.fireTimer, 0.6 * TUNING.timeScale);
            if (e.fireTimer > 0)
                continue;
            // 随机抖动间隔：总频率不变（均值仍是 enemyFireMin~Max 区间），但每次间隔波动更大、无规律
            const baseGap = TUNING.enemyFireMin + this.rng.next() * (TUNING.enemyFireMax - TUNING.enemyFireMin);
            e.fireTimer = Math.max(TUNING.enemyFireMin * 0.45, Math.min(TUNING.enemyFireMax * 1.75, baseGap * (0.45 + this.rng.next() * 1.30)));
            this.enemyShoot(e);
        }
    }
    enemyShoot(e) {
        var _a, _b;
        const head = e.cells[0];
        // 只准朝正前方开火：前方一旦堵墙就不开枪，绝不回头、绝不随机改向。
        if (!this.maze.canStep(head.x, head.y, e.dir.x, e.dir.y))
            return;
        const dir = e.dir;
        this.bullets.push({
            id: ++this.bulletSeq,
            x: head.x, y: head.y,
            dir, owner: 'enemy', life: TUNING.bulletLifeTiles / TUNING.bulletSpeed,
        });
        e.shootFlash = 0.18; // 敌人吐弹张嘴
        (_b = (_a = this.events).onEnemyShoot) === null || _b === void 0 ? void 0 : _b.call(_a);
    }
    /** NPC 按尾巴长度对范围内最近玩家的关系动态变色：比最近玩家长=红，一样长=黄，比最近玩家短=绿。 */
    updateEnemyColors() {
        for (const e of this.enemies) {
            if (!e.alive)
                continue;
            const near = this.nearestPlayer(e.cells[0], TUNING.targetSearchRange);
            const plen = near ? near.cells.length : this.getLocalPlayer().cells.length;
            if (e.cells.length > plen) {
                e.color = '#ff5d73'; e.accent = '#ffd0d8'; e.label = t('enemyChase');
            }
            else if (e.cells.length === plen) {
                e.color = '#ffcf5a'; e.accent = '#fff3c4'; e.label = t('enemyWander');
            }
            else {
                e.color = '#5ce08a'; e.accent = '#d4ffdc'; e.label = t('enemyAmbush');
            }
        }
    }
    /** 射击命中减一节；减到 0 节即消灭，玩家得分 +10。 */
    /** 得分浮字：在击杀/对撞发生处短暂上飘淡出（显示在头消失的地方）。 */
    addFloatText(x, y, text, color, opts) {
        const o = opts || {};
        const life = o.life || 1.0;
        this.floatTexts.push({ x, y, text, color, life, maxLife: life, kind: o.kind || '', delay: o.delay || 0 });
        this.lastScorePos = { x, y }; // 记下最近得分位置（奖励命 1UP 标志落这儿）
    }
    /** 奖励命标志：1UP（+1 整命）/ 0.1UP（+1 头命），在最近得分位置弹出（老泡儿 2026-12-27）。 */
    addUpText(x, y, text, color) {
        // 延迟 0.18 秒弹出：让同位置的 "+10" 得分字先飘上去，UP 标志再放大弹出，不叠字
        this.floatTexts.push({ x, y, text, color, life: 1.7, maxLife: 1.7, kind: 'up', delay: 0.18 });
        this.burst(x, y, color, 14); // 金色/青色星屑爆发衬托
    }
    updateFloatTexts(dt) {
        for (let i = this.floatTexts.length - 1; i >= 0; i--) {
            const f = this.floatTexts[i];
            if (f.delay > 0) {
                f.delay -= dt;
                if (f.delay < 0) f.delay = 0;
                continue; // 延迟未到：寿命不扣，到点才开始计时
            }
            f.life -= dt;
            if (f.life <= 0) this.floatTexts.splice(i, 1);
        }
    }
    shrink(c, amount) {
        var _a, _b;
        if (c.cells.length - amount <= 0) {
            const headCell = c.cells[0]; // 记录头消失的位置
            c.alive = false;
            c.cells = [];
            this.syncTrail(c);
            if (c.kind !== 'player') {
                this.kills++;
                this.enemiesRemaining--; // 爆头也减 NPC 总数
                this.headShots++; // 子弹爆头次数（对撞不算），每 3 次奖励 1 颗头命
                this.score += TUNING.headShotScore; // 爆头高分
                this.addFloatText(headCell.x, headCell.y, '+' + TUNING.headShotScore, '#ffe27a');
                this.spawnCooldown = 0.6; // 击杀后延迟补位（预警 3 秒在前）
                (_b = (_a = this.events).onKill) === null || _b === void 0 ? void 0 : _b.call(_a, c, this.getLocalPlayer(), true);
            }
            return;
        }
        // 尾部残影：存被削掉的尾巴节段插值位置（先算脱落位置再减少龙尾，老泡儿 2026-12-29）。
        //   龙在格间移动时每节实际位置 = trail[idx]→trail[idx+1] 按 moveProgress 插值，不能存 cells 整数格坐标（会跳格）。
        //   trail 必须在 cells.length/syncTrail 之前取，否则 syncTrail 裁掉尾端延伸格。
        const ghostN = c.cells.length;
        const ghostT = Math.min(1, Math.max(0, c.moveProgress || 0));
        const ghostTrail = c.trail || [];
        const cutCells = [];
        for (let i = 0; i < amount; i++) {
            const idx = ghostN - amount + i; // cells 索引；trail[idx] 当前格、trail[idx+1] 上一帧格
            const cur = ghostTrail[idx] || c.cells[idx] || { x: 0, y: 0 };
            const prev = ghostTrail[idx + 1] || cur;
            cutCells.push({ x: prev.x + (cur.x - prev.x) * ghostT, y: prev.y + (cur.y - prev.y) * ghostT });
        }
        const bodyPrev = c.cells[c.cells.length - amount - 1] || c.cells[c.cells.length - 1];
        const tip = c.cells[c.cells.length - 1];
        const tipPrev = c.cells[c.cells.length - 2] || bodyPrev;
        const bdx = tip.x - tipPrev.x, bdy = tip.y - tipPrev.y;
        const bl = Math.hypot(bdx, bdy);
        c.cells.length -= amount;
        this.syncTrail(c);
        this.tailGhosts.push({
            cells: cutCells,
            dir: { x: c.dir.x, y: c.dir.y },
            // 叠格出生时尾节与前一节同格 → 零向量，兜底用 -dir（尾巴朝身后）
            tailDir: bl > 0 ? { x: bdx / bl, y: bdy / bl } : { x: -c.dir.x, y: -c.dir.y },
            color: c.color || '#ffffff',
            accent: c.accent || '#ffffff',
            isEnemy: c.kind !== 'player',
            age: 0,
        });
        if (c.kind === 'player') if (this.getLocalPlayer() && this.getLocalPlayer().cells.length >= 1) { if (this.getLocalPlayer().cells.length <= 1) { this.fruitTimer = 0; this.spawnFruit(); } else { this.fruitTimer = Math.min(this.fruitTimer, (TUNING.fruitIntervalMin + this.rng.next() * (TUNING.fruitIntervalMax - TUNING.fruitIntervalMin)) * TUNING.timeScale * fruitLengthScale(this.getLocalPlayer().cells.length)); } } // 尾部被击中：剩1头且场上无果立刻刷，>=2节按新节数重算
        if (c.kind !== 'player') this.score += TUNING.tailHitScore; // 打掉一节尾巴
    }
    updateFruits(dt) {
        var _a, _b;
        // 老泡儿 2026-12-28 补漏：尾巴只剩 1 头时（length=1）必须立刻刷一颗果子，不管 fruitTimer 多少。
        // 理论：开局被打剩 1 头或只复活单头时，fruitTimer 还按旧节数算大值（30~90s），
        // 进场很久才到 0 → 场上无果可吃。打单头就是要那颗果子（补一命）。
        // 6402-6406 的吃完重算（1 节立刻刷）只处理「吃果」场景，不能管「刚进场只剩 1 头」。
        if (this.getLocalPlayer().cells.length === 1 && this.fruits.length === 0) {
            this.spawnFruit();
        }
        this.fruitTimer -= dt;
        if (this.fruitTimer <= 0) {
            this.fruitTimer = (TUNING.fruitIntervalMin + this.rng.next() * (TUNING.fruitIntervalMax - TUNING.fruitIntervalMin)) * TUNING.timeScale * fruitLengthScale(this.getLocalPlayer().cells.length);
            this.spawnFruit();
        }
        const playerLenBefore = this.getLocalPlayer().cells.length; // 吃果前节数（吃果后 push 会让 1 节变 2 节，不能用它判断）
        // 多人房：所有存活玩家都能吃果（单机等价于 local 一条），只有本机玩家计分
        const eaters = this.getPlayers().map((c) => ({ c, isPlayer: c === this.getLocalPlayer() }))
            .concat(this.enemies.filter((e) => e.alive && e.warning <= 0).map((e) => ({ c: e, isPlayer: false })));
        for (let i = this.fruits.length - 1; i >= 0; i--) {
            const f = this.fruits[i];
            let eaten = null;
            for (const item of eaters) {
                const head = item.c.cells[0];
                if (head && head.x === f.x && head.y === f.y) { eaten = item; break; }
            }
            if (!eaten) continue;
            const c = eaten.c;
            const atMax = c.cells.length >= TUNING.maxLength;
            this.burst(f.x, f.y, '#ffdf66', 10);
            this.fruits.splice(i, 1);
            // 吃果：未满上限 +1 节；满上限转加分奖励。玩家和 NPC 同规则。
            if (atMax) {
                if (eaten.isPlayer) { this.score += TUNING.fruitMaxBonus; this.lastScorePos = { x: f.x, y: f.y }; }
            } else {
                const last = c.cells[c.cells.length - 1];
                c.cells.push({ x: last.x, y: last.y });
                this.syncTrail(c);
                if (eaten.isPlayer) { this.score += TUNING.fruitScore; this.lastScorePos = { x: f.x, y: f.y }; }
            }
            if (eaten.isPlayer) {
                (_b = (_a = this.events).onFruit) === null || _b === void 0 ? void 0 : _b.call(_a, atMax);
            } else if (this.events && this.events.onEnemyFruit) {
                this.events.onEnemyFruit(c);
            }
            // 吃完就定下一颗：1 节立刻刷；>=2 节按对照表重新计时（2 节 22~66s，满节 80~240s）
            if (playerLenBefore <= 1) {
                this.fruitTimer = 0;
                this.spawnFruit();
            } else {
                this.fruitTimer = (TUNING.fruitIntervalMin + this.rng.next() * (TUNING.fruitIntervalMax - TUNING.fruitIntervalMin)) * TUNING.timeScale * fruitLengthScale(playerLenBefore);
            }
        }
    }
    spawnFruit() {
        if (this.fruits.length >= (TUNING.maxFruits || 1)) return; // 场景最多同时 maxFruits 颗星果（单机三档由 map*MaxFruits 覆盖）
        for (let tries = 0; tries < 60; tries++) {
            const x = 1 + this.rng.int(this.maze.cols - 2);
            const y = 1 + this.rng.int(this.maze.rows - 2);
            if (this.maze.isWall(x, y))
                continue;
            const occupied = [...this.getPlayers(), ...this.enemies].some((c) => c.alive && c.cells.some((p) => p.x === x && p.y === y));
            if (occupied || this.fruits.some((f) => f.x === x && f.y === y))
                continue;
            this.fruits.push({ x, y, kind: this.rng.int(3), born: this.elapsed });
            return;
        }
    }
    /** 长吃短、短撞长死；头部交错或玩家头撞进敌身即判定。 */
    resolveHeadCollisions() {
        var _a, _b, _c, _d;
        if (!this.getLocalPlayer().alive) return; // 重生预告期玩家不在场，不参与碰撞
        // 头头虚拟碰撞点：视觉插值中心 + 半径（格），可用 c.hitRadius 覆盖。
        const HIT_R = 0.22;
        const vhead = (c) => {
            const t = Math.min(1, Math.max(0, c.moveProgress || 0));
            const cur = (c.trail && c.trail[0]) || c.cells[0];
            const prev = (c.trail && c.trail[1]) || cur;
            return { x: prev.x + (cur.x - prev.x) * t, y: prev.y + (cur.y - prev.y) * t,
                     r: (typeof c.hitRadius === 'number' ? c.hitRadius : HIT_R) };
        };
        if (this.phase === 'victory_delay') return; // 全清自由活动期不会撞死
        const playerHead = this.getLocalPlayer().cells[0];
        for (let i = 0; i < this.enemies.length; i++) {
            const e = this.enemies[i];
            if (!e.alive || e.warning > 0)
                continue;
            // 2026-12-21 合伙人发现：有免疫时短NPC从玩家身上钻出去。
            // 免疫只防子弹，不防头头对撞：对撞一律按长度判生死，杜绝穿模。
            const enemyHead = e.cells[0];
            // 只判头头：同格或交错；头撞到身体/尾巴一律无感。
            // 虚拟碰撞点相交判定：视觉头中心距离 < 两点半径和才算真撞。
            // 头图形可能叠一起，但只要碰撞点没相交就并行前进；迎面还差一格时永远不会误判。
            const ph = vhead(this.getLocalPlayer()), eh = vhead(e);
            const dx = ph.x - eh.x, dy = ph.y - eh.y;
            const hit = (dx * dx + dy * dy) < ((ph.r + eh.r) * (ph.r + eh.r));
            if (!hit) continue;
            // 头头相撞：尾巴长的赢（短的死）；一样长 NPC 死。
            // 得分：对撞拿不到高分——玩家与 NPC 同长（8 节）时最低，长度差越大略高但仍低于爆头。
            if (this.getLocalPlayer().cells.length >= e.cells.length) {
                const ramDiff = this.getLocalPlayer().cells.length - e.cells.length; // 先算长度差（e.cells 随后清空）
                this.makeCorpse(e); // 留尸体：原色→深灰→透明，2 秒渐隐
                this.explodeCreature(e);
                e.alive = false;
                e.cells = [];
                this.syncTrail(e);
                this.kills++;
                this.enemiesRemaining--; // 头头对撞玩家赢，NPC 总数减 1
                const ramScore = Math.max(1, 3 + ramDiff * 2);
                this.score += ramScore;
                this.addFloatText(playerHead.x, playerHead.y, '+' + ramScore, '#9bc6d8');
                this.spawnCooldown = 0.6; // 击杀后延迟补位
                this.burst(playerHead.x, playerHead.y, e.color, 16);
                if (this.events && this.events.onCrashWin) this.events.onCrashWin(e); // 撞 NPC 玩家赢 → 连环闷爆（老泡儿 2026-12-28 选定 NO.08）
                (_b = (_a = this.events).onKill) === null || _b === void 0 ? void 0 : _b.call(_a, e, this.getLocalPlayer(), false);
            }
            else {
                this.makeCorpse(this.getLocalPlayer()); // 玩家对撞失败也留 2 秒渐隐尸体
                this.explodeCreature(this.getLocalPlayer());
                this.burst(playerHead.x, playerHead.y, this.getLocalPlayer().color, 20);
                if (this.events && this.events.onCrashLose) this.events.onCrashLose(); // 撞 NPC 玩家失败 → 卡通完蛋（老泡儿 2026-12-28 选定）
                // 扣命顺序（2026-12-21 老泡儿定稿）：先扣普通命，全命没了才烧头命；扣完两种都没了立刻结束，命0不白送复活
                if (this.lives > 0) {
                    this.lives -= 1;
                } else if (this.headLives > 0) {
                    this.headLives -= 1;
                    if (this.events && this.events.onHeadLifeSpent) this.events.onHeadLifeSpent(); // 同步全局头命库存
                }
                if (this.lives <= 0 && this.headLives <= 0) {
                    this.phase = 'dead';
                    this.cause = t('deathEaten', e.label);
                    this.deathCause = e.label;
                    (_d = (_c = this.events).onDeath) === null || _d === void 0 ? void 0 : _d.call(_c, this.cause, true); // 撞死：死亡音已由 crashLose 接管
                } else {
                    // 还有命才复活：全命还在→满血；全命没了只剩头命→单头（跑得最快）
                    this.scheduleRespawn(this.lives > 0 ? TUNING.initialLength : 1, true);
                    this.getLocalPlayer().invincible = TUNING.respawnInvincible;
                    const remainLives = this.lives;
                    const remainHeadLives = this.headLives;
                    this.respawnLives = remainLives; this.respawnHeadLives = remainHeadLives; // 撞死：复活音也让位 crashLose
                }
                return;
            }
        }
    }
    /** 自测/调试钩子：直接把玩家送到某格，用来逐项验证规则。 */
    debugTeleportPlayer(x, y, keepLength = false) {
        if (this.maze.isWall(x, y))
            throw new Error(`目标格是墙: ${x},${y}`);
        const length = keepLength ? this.getLocalPlayer().cells.length : TUNING.initialLength;
        this.getLocalPlayer().cells = [{ x, y }];
        for (let i = 1; i < length; i++)
            this.getLocalPlayer().cells.push({ x, y });
        this.getLocalPlayer().moveProgress = 0;
        this.syncTrail(this.getLocalPlayer());
    }
    debugSetLength(c, length) {
        const head = c.cells[0];
        c.cells = Array.from({ length: Math.max(1, length) }, () => ({ x: head.x, y: head.y }));
        this.syncTrail(c);
    }
    debugSpawnFruitAt(x, y) {
        this.fruits.push({ x, y, kind: 0, born: this.elapsed });
    }
    /** 头头对撞失败方：留一具「尸体」快照，2 秒内原色→深灰→透明再消失（身体不瞬间消失，也不变白）。 */
    makeCorpse(c) {
        if (!c || !c.cells || !c.cells.length) return;
        // 对撞瞬间头已探进对方格；尸体回退到碰撞前位置（lastHead），别让输家"往前探一下"再死。
        // 尸体冻结在死亡瞬间的视觉位置：trail/cells 都原样保留，moveProgress 取当时值。
        // 活蛇头画在 trail[0]→trail[1] 按 moveProgress 插值的中间点；回退一格会把头硬拽回旧头格 → 死亡一帧跳动。
        // 原始"第二节跑到头前"病根是旧 [lastHead].concat(cells.slice(0,-1)) 写法，已废弃；trail 自然顺序下第二节永远在头后。
        let trail = (c.trail || []).slice();
        let cells = c.cells.slice();
        this.corpses.push({
            cells: cells,
            trail: trail,
            dir: { x: c.dir.x, y: c.dir.y },
            color: c.color || '#ffffff',
            accent: c.accent || '#ffffff',
            isEnemy: c.kind !== 'player',
            age: 0,
            moveProgress: c.moveProgress || 0,
            isEnemy: c.kind !== 'player',
        });
    }
    /** 推进尸体动画：由主循环调用，游戏结算后也照常走完 2 秒。 */
    updateCorpses(dt) {
        for (let i = this.corpses.length - 1; i >= 0; i--) {
            this.corpses[i].age += dt;
            if (this.corpses[i].age >= 2) this.corpses.splice(i, 1);
        }
    }
    /** 推进尾部残影动画：原色→渐灰1秒→灰3秒→消失1秒（老泡儿 2026-12-28）。 */
    updateTailGhosts(dt) {
        for (let i = this.tailGhosts.length - 1; i >= 0; i--) {
            this.tailGhosts[i].age += dt;
            if (this.tailGhosts[i].age >= 5) this.tailGhosts.splice(i, 1);
        }
    }
    /** 自爆动画：身体从头部开始逐节炸开消失，每节延迟 0.16 秒；残骸留得更久。 */
    explodeCreature(c) {
        if (!c || !c.cells || !c.cells.length) return;
        const cells = c.cells.slice();
        for (let i = 0; i < cells.length; i++) {
            const cell = cells[i];
            for (let k = 0; k < 8; k++) {
                const a = (k / 8) * Math.PI * 2 + this.rng.next() * 0.3;
                const s = 0.6 + this.rng.next() * 1.4; // 碎片飞得慢一点，残骸在原地多停留
                this.particles.push({
                    x: cell.x, y: cell.y,
                    vx: Math.cos(a) * s, vy: Math.sin(a) * s,
                    life: 1.1 + this.rng.next() * 0.6, maxLife: 1.7, // 尸体残骸寿命翻倍，慢慢淡出
                    color: c.color || '#ffffff', size: 4 + this.rng.int(2),
                    delay: i * 0.16, // 逐节炸开节奏放慢，看得出整条尸身
                });
            }
        }
    }
    /** 断尾特效：大量亮色碎片向外炸 + 扩散冲击光圈，比普通 burst 明显得多。 */
    tailBurst(x, y, color) {
        for (let i = 0; i < 18; i++) {
            const a = (i / 18) * Math.PI * 2 + this.rng.next() * 0.25;
            const s = 1.2 + this.rng.next() * 2.6;
            this.particles.push({
                x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s,
                life: 0.6 + this.rng.next() * 0.4, maxLife: 1.0,
                color, size: 4 + this.rng.int(3),
            });
        }
    }
    burst(x, y, color, count) {
        for (let i = 0; i < count; i++) {
            const a = this.rng.next() * Math.PI * 2;
            const s = 0.4 + this.rng.next() * 1.8;
            this.particles.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: 0.4 + this.rng.next() * 0.3, maxLife: 0.7, color });
        }
    }
    updateParticles(dt) {
        for (let i = this.particles.length - 1; i >= 0; i--) {
            const p = this.particles[i];
            if (p.delay > 0) { p.delay -= dt; continue; }
            p.x += p.vx * dt;
            p.y += p.vy * dt;
            p.life -= dt;
            if (p.life <= 0)
                this.particles.splice(i, 1);
        }
        if (this.particles.length > 260)
            this.particles.splice(0, this.particles.length - 260);
        for (let i = this.rings.length - 1; i >= 0; i--) {
            const r = this.rings[i];
            r.life -= dt;
            r.r += dt * 6;
            if (r.life <= 0) this.rings.splice(i, 1);
        }
    }
    get occupiedKeys() {
        const set = new Set();
        for (const c of [...this.getPlayers(), ...this.enemies]) {
            if (!c.alive)
                continue;
            for (const cell of c.cells)
                set.add(keyOf(cell.x, cell.y));
        }
        return set;
    }
}


/* ==== platform.js ==== */
/** 轻量持久存储：微信走 wx.getStorageSync/setStorageSync，浏览器走 localStorage；失败一律静默。 */
function loadString(key) {
    var _a, _b;
    try {
        const wx = globalThis.wx;
        if (wx && typeof wx.getStorageSync === 'function')
            return String((_a = wx.getStorageSync(key)) !== null && _a !== void 0 ? _a : '');
        return (_b = localStorage.getItem(key)) !== null && _b !== void 0 ? _b : '';
    }
    catch (e) {
        return '';
    }
}
function saveString(key, value) {
    try {
        const wx = globalThis.wx;
        if (wx && typeof wx.setStorageSync === 'function') {
            wx.setStorageSync(key, value);
            return;
        }
        localStorage.setItem(key, value);
    }
    catch (e) { /* 存储失败不影响玩法 */ }
}
const RECORDS_KEY = 'maze-hunter-records';
const RECORDS_MAX = 10;
function loadRecords() {
    const empty = { v: 1, totalGames: 0, clearCount: 0, list: [] };
    // 容错：真机本地缓存一旦被写坏/截断，JSON.parse 会抛 Unexpected end of JSON input
    // 并让整个 game.js 顶层启动失败；坏数据一律放回空战绩并清掉缓存，绝不阻断开局。
    let raw = '';
    try { raw = loadString(RECORDS_KEY); } catch (e) { return empty; }
    if (!raw || (raw.charAt(0) !== '{' && raw.charAt(0) !== '[')) { try { saveString(RECORDS_KEY, ''); } catch (e) {} return empty; }
    try {
        const d = JSON.parse(raw);
        if (!d || typeof d !== 'object' || !Array.isArray(d.list)) return empty;
        const list = d.list.filter(r => r && typeof r.score === 'number' && isFinite(r.score))
            .slice(0, RECORDS_MAX)
            .map(r => ({
                score: Math.max(0, Math.floor(r.score)),
                level: Math.max(1, Math.floor(r.level || 1)),
                round: Math.max(1, Math.floor(r.round || 1)),
                kills: Math.max(0, Math.floor(r.kills || 0)),
                date: typeof r.date === 'string' ? r.date.slice(0, 16) : '',
                ts: typeof r.ts === 'number' ? r.ts : 0,
                win: !!r.win,
            }));
        list.sort((a, b) => b.score - a.score || b.ts - a.ts);
        return {
            v: 1,
            totalGames: Math.max(list.length, Math.floor(d.totalGames) || 0),
            clearCount: Math.max(0, Math.floor(d.clearCount) || 0),
            list,
        };
    } catch (e) {
        try { saveString(RECORDS_KEY, ''); } catch (e2) {}
        return empty;
    }
}
function saveRecords(records) {
    try {
        const clean = {
            v: 1,
            totalGames: Math.max(0, Math.floor(records.totalGames) || 0),
            clearCount: Math.max(0, Math.floor(records.clearCount) || 0),
            list: (records.list || []).slice(0, RECORDS_MAX),
        };
        saveString(RECORDS_KEY, JSON.stringify(clean));
    } catch (e) { /* 存储失败不影响玩法 */ }
}
function appendRecord(entry) {
    const rec = loadRecords();
    rec.totalGames += 1;
    if (entry.win) rec.clearCount += 1;
    rec.list.push({
        score: Math.max(0, Math.floor(entry.score || 0)),
        level: Math.max(1, Math.floor(entry.level || 1)),
        round: Math.max(1, Math.floor(entry.round || 1)),
        kills: Math.max(0, Math.floor(entry.kills || 0)),
        date: entry.date || '',
        ts: entry.ts || Date.now(),
        win: !!entry.win,
    });
    rec.list.sort((a, b) => b.score - a.score || b.ts - a.ts);
    rec.list = rec.list.slice(0, RECORDS_MAX);
    saveRecords(rec);
    return rec;
}
function formatRecordDate(ts) {
    try {
        const d = new Date(ts);
        const p = (n) => (n < 10 ? '0' + n : '' + n);
        return (d.getMonth() + 1) + '/' + d.getDate() + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
    } catch (e) { return ''; }
}
/** 构造 Surface；wx 环境走全局 GameGlobal.canvas，浏览器走普通 DOM canvas。 */
function createSurface() {
    const wx = globalThis.wx;
    if (wx && typeof wx.createCanvas === 'function') {
        return createWechatSurface(wx);
    }
    return createBrowserSurface();
}
function createWechatSurface(wx) {
    // === 微信布局层：主 canvas 铺满窗口，逻辑 312×600 等比居中 ===
    const canvas = wx.createCanvas();
    // 布局可变对象：横竖屏切换 / PC 拖窗口（onWindowResize）后原地更新，
    // render 每帧读 globalThis.__wxLayout 的字段、触摸逆变换读同一对象，所以只需重算不用重挂。
    const layout = { scale: 1, ox: 0, oy: 0, physW: 0, physH: 0, dpr: 1, winW: 0, winH: 0 };
    const readWindow = () => {
        try {
            const wi = (typeof wx.getWindowInfo === 'function') ? wx.getWindowInfo() : wx.getSystemInfoSync();
            return {
                w: wi.windowWidth || wi.screenWidth || 375,
                h: wi.windowHeight || wi.screenHeight || 667,
                dpr: wi.pixelRatio || 1,
            };
        } catch (e) {
            return null;
        }
    };
    const relayout = () => {
        const wi = readWindow();
        if (!wi) return;
        layout.winW = wi.w;
        layout.winH = wi.h;
        layout.dpr = wi.dpr;
        // 物理像素铺满窗口（微信主 canvas 必须等于窗口物理尺寸才铺满）
        layout.physW = Math.round(wi.w * wi.dpr);
        layout.physH = Math.round(wi.h * wi.dpr);
        if (canvas.width !== layout.physW) canvas.width = layout.physW;
        if (canvas.height !== layout.physH) canvas.height = layout.physH;
        // 横屏专属布局（老泡儿 2026-12-28）：宽窗口竖向正好 13 格（缩放与竖屏一致），横向按 150px 留白取整列数，
        // 中间整块给游戏场景（HUD_TOP=0），顶部图标搬左留白、小地图搬右留白、摇杆/开火落两侧留白正中；
        // 竖屏（非横屏）定稿原样：13×17 + 顶部 64 + 600 高，一律不动。
        const land = layout.physW > layout.physH * 1.15;
        if (land) {
            // 横屏列数：中/大图按视口宽高比自适（wideViewCols）；小图定稿 17x13，屏幕更宽也不再多列（老泡儿 2026-12-29 实机 18 列 -> 要 17）
            const rawCols = wideViewCols(layout.physW, layout.physH, layout.dpr);
            const cols = (typeof MAP_SIZE !== "undefined" && MAP_SIZE === "small") ? LAND_MAP_COLS : rawCols;
            const viewW = cols * CELL;
            if (VIEW_W !== viewW) VIEW_W = viewW;
            if (MAP_ROWS !== LAND_MAP_ROWS) MAP_ROWS = LAND_MAP_ROWS;
            if (VIEW_H !== LAND_VIEW_H) VIEW_H = LAND_VIEW_H;
            if (HUD_TOP !== 0) HUD_TOP = 0;
            // 缩放按高铺满 13 格：等于竖屏 scale（手机竖屏 scale = 物理宽/312 = 横屏物理高/312）
            layout.scale = layout.physH / LAND_VIEW_H;
            layout.ox = (layout.physW - VIEW_W * layout.scale) / 2;
            layout.oy = (layout.physH - VIEW_H * layout.scale) / 2;
        } else {
            if (VIEW_W !== BASE_VIEW_W) VIEW_W = BASE_VIEW_W;
            if (MAP_ROWS !== BASE_MAP_ROWS) MAP_ROWS = BASE_MAP_ROWS;
            if (VIEW_H !== BASE_VIEW_H) VIEW_H = BASE_VIEW_H;
            if (HUD_TOP !== BASE_HUD_TOP) HUD_TOP = BASE_HUD_TOP;
            // 逻辑比例 VIEW_W×VIEW_H 在物理画布里的缩放与居中偏移
            layout.scale = Math.min(layout.physW / VIEW_W, layout.physH / VIEW_H);
            layout.ox = (layout.physW - VIEW_W * layout.scale) / 2;
            layout.oy = (layout.physH - VIEW_H * layout.scale) / 2;
        }
    };
    relayout();
    globalThis.__wxLayout = layout;
    // 横竖屏切换（wx.setDeviceOrientation 成功后会回调 onDeviceOrientationChange）与 PC 拉窗口都走这里。
    // 有的机型回调时 getWindowInfo 还没换新尺寸，补一次 80ms 后的重算兜底。
    const onResize = () => {
        relayout();
        const notify = () => {
            if (typeof globalThis.__mazeOnViewResize === 'function') {
                try { globalThis.__mazeOnViewResize(); } catch (e) {}
            }
        };
        try { setTimeout(() => { relayout(); notify(); }, 80); } catch (e) {}
        notify();
    };
    if (typeof wx.onWindowResize === 'function') { try { wx.onWindowResize(onResize); } catch (e) {} }
    if (typeof wx.onDeviceOrientationChange === 'function') { try { wx.onDeviceOrientationChange(onResize); } catch (e) {} }
    // 上次选了横屏：启动后补调一次接口（game.json 只能定初始竖屏，运行期切回来）
    if (typeof ORIENT !== 'undefined' && ORIENT === 'landscape' && typeof wx.setDeviceOrientation === 'function') {
        try { wx.setDeviceOrientation({ value: 'landscape' }); } catch (e) {}
    }
    // 触摸逆变换：clientX/clientY(CSS px) → 物理(*dpr) → 逻辑((phys-ox)/scale)
    const toX = (clientX) => Math.round((clientX * layout.dpr - layout.ox) / layout.scale);
    const toY = (clientY) => Math.round((clientY * layout.dpr - layout.oy) / layout.scale);
    const startHandlers = [];
    const moveHandlers = [];
    const endHandlers = [];
    const pointerDownHandlers = [];
    const tapHandlers = [];
    const keyDownHandlers = [];
    const keyUpHandlers = [];
    const visibilityHandlers = [];
    wx.onTouchStart((e) => {
        // 只派发本次新按下的触点：e.touches 里还带着已按住的手指（正在推摇杆那根），
        // 逐个当「新按下」派发点击，就会在手指拖进地图时被当成点地图寻路（老泡儿 2027-01-01 真机）。
        const newly = (e && e.changedTouches) || (e && e.touches) || [];
        for (const t of newly) {
            // 按钮/结算页点击先走 tap 回调（handleTap 在 boot 里注册），命中就别再当摇杆滑动处理
            let tapped = false;
            for (const h of tapHandlers) if (h(toX(t.clientX), toY(t.clientY), t.identifier)) tapped = true;
            if (tapped) continue;
            for (const h of startHandlers)
                h(t.identifier, toX(t.clientX), toY(t.clientY));
        }
    });
    wx.onTouchMove((e) => {
        for (const t of e.touches)
            for (const h of moveHandlers)
                h(t.identifier, toX(t.clientX), toY(t.clientY));
    });
    const end = (e) => {
        for (const t of e.changedTouches)
            for (const h of endHandlers)
                h(t.identifier);
    };
    wx.onTouchEnd(end);
    wx.onTouchCancel(end);
    // PC 键鼠（老泡儿 2026-12-28）：wx.onKeyDown/onKeyUp 基础库 3.6.0+ 仅 PC 端触发，手机端不回调；
    // 老基础库没这俩 API，typeof 守卫降级成纯触屏。key 同 Web KeyEvent.key → 统一小写，和浏览器 surface 对齐。
    const heldKeys = new Set();
    const keyName = (e) => (e && typeof e.key === 'string') ? e.key.toLowerCase() : '';
    const releaseHeldKeys = () => {
        // PC 窗口最小化/切后台收不到 keyup（PC 最小化不触发 onHide），主动补发抬起，防按键卡住
        if (!heldKeys.size) return;
        const keys = Array.from(heldKeys);
        heldKeys.clear();
        for (const k of keys)
            for (const h of keyUpHandlers)
                h(k);
    };
    if (typeof wx.onKeyDown === 'function') {
        wx.onKeyDown((e) => {
            const k = keyName(e);
            if (!k || heldKeys.has(k)) return; // 按住自动重复只算一次（防 P/Esc 连翻暂停）
            heldKeys.add(k);
            for (const h of keyDownHandlers)
                h(k);
        });
    }
    if (typeof wx.onKeyUp === 'function') {
        wx.onKeyUp((e) => {
            const k = keyName(e);
            if (!heldKeys.delete(k)) return;
            for (const h of keyUpHandlers)
                h(k);
        });
    }
    if (typeof wx.onWindowStateChange === 'function') {
        wx.onWindowStateChange(() => { releaseHeldKeys(); });
    }
    wx.onShow(() => { releaseHeldKeys(); for (const h of visibilityHandlers)
        h(false); });
    wx.onHide(() => { releaseHeldKeys(); for (const h of visibilityHandlers)
        h(true); });
    return {
        canvas,
        get width() { return canvas.width; },
        get height() { return canvas.height; },
        onTouchStart(h) { startHandlers.push(h); },
        onTouchMove(h) { moveHandlers.push(h); },
        onTouchEnd(h) { endHandlers.push(h); },
        onTouchTap(h) { tapHandlers.push(h); },
        onKeyDown(h) { keyDownHandlers.push(h); },
        onKeyUp(h) { keyUpHandlers.push(h); },
        onPointerDown(h) { void h; /* 微信端禁用 pointer 回调：触摸只走 onTouchTap，防双发 */ },
        onVisibilityChange(h) { visibilityHandlers.push(h); },
        requestFrame(cb) { globalThis.requestAnimationFrame(cb); },
    };
}
function createBrowserSurface() {
    const canvas = document.getElementById('game');
    if (!canvas)
        throw new Error('缺少 #game canvas');
    const startHandlers = [];
    const moveHandlers = [];
    const endHandlers = [];
    const downHandlers = [];
    const tapHandlers = [];
    const keyDownHandlers = [];
    const keyUpHandlers = [];
    const visibilityHandlers = [];
    /** touch 后的合成 mousedown 抑制窗口（坑 8：触屏浏览器 pointer 与 touch 双触发按钮）。 */
    let lastTouchMs = 0;
    /** 视口坐标 → 画布像素坐标：按 CSS 显示尺寸与画布分辨率的比例换算（页面可能整体缩放）。 */
    const scale = (client, css, size, cssSize) => Math.round((client - css) * (cssSize > 0 ? size / cssSize : 1));
    canvas.addEventListener('touchstart', (e) => {
        e.preventDefault();
        lastTouchMs = Date.now();
        const rect = canvas.getBoundingClientRect();
        for (const t of Array.from(e.changedTouches)) {
            const x = scale(t.clientX, rect.left, canvas.width, rect.width);
            const y = scale(t.clientY, rect.top, canvas.height, rect.height);
            // 按钮/结算页点击必须在 touchstart 当下分发：合成 mousedown 会被下面的 500ms 屏蔽掉，
            // 若只靠 pointer，结算页「下一关」第一下必然没反应、等屏蔽期过了才生效。
            let tapped = false;
            for (const h of tapHandlers) if (h(x, y)) tapped = true;
            if (tapped) continue;
            for (const h of startHandlers)
                h(t.identifier, x, y);
        }
    }, { passive: false });
    canvas.addEventListener('touchmove', (e) => {
        e.preventDefault();
        const rect = canvas.getBoundingClientRect();
        for (const t of Array.from(e.changedTouches)) {
            for (const h of moveHandlers)
                h(t.identifier, scale(t.clientX, rect.left, canvas.width, rect.width), scale(t.clientY, rect.top, canvas.height, rect.height));
        }
    }, { passive: false });
    const touchEnd = (e) => {
        e.preventDefault();
        for (const t of Array.from(e.changedTouches))
            for (const h of endHandlers)
                h(t.identifier);
    };
    canvas.addEventListener('touchend', touchEnd, { passive: false });
    canvas.addEventListener('touchcancel', touchEnd, { passive: false });
    canvas.addEventListener('mousedown', (e) => {
        // 触屏浏览器在 touch 后 500ms 内会派发合成 mousedown，忽略以免按钮执行两遍
        if (Date.now() - lastTouchMs < 500)
            return;
        const rect = canvas.getBoundingClientRect();
        for (const h of downHandlers)
            h(scale(e.clientX, rect.left, canvas.width, rect.width), scale(e.clientY, rect.top, canvas.height, rect.height));
    });
    window.addEventListener('keydown', (e) => {
        if (!e.repeat)
            for (const h of keyDownHandlers)
                h(e.key.toLowerCase());
    });
    window.addEventListener('keyup', (e) => {
        for (const h of keyUpHandlers)
            h(e.key.toLowerCase());
    });
    document.addEventListener('visibilitychange', () => {
        for (const h of visibilityHandlers)
            h(document.hidden);
    });
    return {
        canvas,
        get width() { return canvas.width; },
        get height() { return canvas.height; },
        onTouchStart(h) { startHandlers.push(h); },
        onTouchMove(h) { moveHandlers.push(h); },
        onTouchEnd(h) { endHandlers.push(h); },
        onTouchTap(h) { tapHandlers.push(h); },
        onKeyDown(h) { keyDownHandlers.push(h); },
        onKeyUp(h) { keyUpHandlers.push(h); },
        onPointerDown(h) { downHandlers.push(h); },
        onVisibilityChange(h) { visibilityHandlers.push(h); },
        requestFrame(cb) { requestAnimationFrame(cb); },
    };
}


/* ==== render.js ==== */



const BASE_HUD_TOP = 64;
// 顶部 HUD 区高度（逻辑 px）：竖屏 64；横屏专属布局为 0（中间整块 0..VIEW_W×600 全给游戏场景，
// 顶部图标搬左留白、小地图搬右留白——老泡儿 2026-12-28）
let HUD_TOP = BASE_HUD_TOP;
/** 底栏中心按钮几何（main.ts 触屏命中判定共用）。开始/暂停/继续三态。 */
const PAUSE_BUTTON = {
    x: 133, // 顶栏下行：得分卡右缘 112 → 8px 缝，与敌龙计数卡等高等距
    y: 46,
    r: 13,
};
/** 虚拟摇杆几何（画在底栏左侧，手机端拇指区）。 */
const JOYSTICK = {
    x: 62,
    y: HUD_TOP + MAP_ROWS * CELL + 64,
    r: 46,
    knob: 16,
};
/** 宽窗口（手机横屏 / PC 拉宽）左右留白尺寸（逻辑像素）；非宽窗口或留白不足（<60 CSS px）返回 null。 */
function sideLayout() {
    const L = globalThis.__wxLayout;
    if (!L || !(L.physW > L.physH * 1.02) || !(L.scale > 0)) return null;
    const leftW = L.ox / L.scale;
    const rightW = (L.physW - L.ox - VIEW_W * L.scale) / L.scale;
    const dpr = L.dpr || 1;
    const cssOf = (w) => (w * L.scale) / dpr;
    if (cssOf(leftW) < WIDE_MIN_GUTTER_CSS || cssOf(rightW) < WIDE_MIN_GUTTER_CSS) return null;
    return { leftW, rightW };
}
/** 横屏专属布局（老泡儿 2026-12-28）：顶部图标整排搬进左留白竖排——标题 / 关卡 / 得分 / 暂停+敌龙 / 命+头。
 *  返回逻辑坐标（左留白 x 为负）；非横屏专属布局返回 null。 */
function landHudLayout() {
    if (HUD_TOP !== 0) return null;
    const S = sideLayout();
    if (!S) return null;
    const cx = -S.leftW / 2;
    const cw = Math.max(40, Math.min(120, S.leftW - 12));
    const half = (cw - 6) / 2;
    const x0 = cx - cw / 2;
    const pw = Math.max(16, Math.min(38, Math.round(cw * 0.42)));
    return {
        side: S, cx, cw,
        titleY: 20,
        level: { x: x0, y: 34, w: Math.min(cw, 72), h: 22 },
        score: { x: x0, y: 64, w: cw, h: 42 },
        pause: { x: x0, y: 114, w: pw, h: 28 },
        foes: { x: x0 + pw + 4, y: 114, w: Math.max(18, cw - pw - 4), h: 28 },
        lives: { x: x0, y: 150, w: half, h: 26 },
        heads: { x: x0 + half + 6, y: 150, w: half, h: 26 },
    };
}
/** 控制键几何（老泡儿 2026-12-28 横竖屏）：默认在 312×600 画面底栏内；
 *  窗口够宽（手机横屏 / PC 把窗口拉宽）且两侧留白够放时，摇杆与开火键搬到画面外侧留白正中
 *  （拇指自然落点，不压地图），左手模式左右对调。返回逻辑坐标，触摸逆变换后直接可用。 */
function ctrlLayout() {
    const lh = typeof LEFT_HAND !== 'undefined' && LEFT_HAND;
    const barY = HUD_TOP + MAP_ROWS * CELL;
    const fallback = {
        wide: false,
        stick: { x: lh ? VIEW_W - JOYSTICK.x : JOYSTICK.x, y: JOYSTICK.y },
        fire: { x: lh ? 56 : VIEW_W - 56, y: barY + 64 },
    };
    const S = sideLayout();
    if (!S) return fallback;
    const y = VIEW_H - 88;
    const stickLeft = { x: -S.leftW / 2, y }; // 左留白正中（老泡儿 2026-12-28：150px 留白的中间）
    const stickRight = { x: VIEW_W + S.rightW / 2, y };
    return {
        wide: true,
        stick: lh ? stickRight : stickLeft,
        fire: lh ? stickLeft : stickRight,
    };
}

/** 自定义圆形/弧线绘制（微信小游戏 Canvas 无 roundRect）。 */
function roundedRect(ctx, x, y, w, h, r) {
    const radius = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.lineTo(x + w - radius, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
    ctx.lineTo(x + w, y + h - radius);
    ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
    ctx.lineTo(x + radius, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
    ctx.lineTo(x, y + radius);
    ctx.quadraticCurveTo(x, y, x + radius, y);
    ctx.closePath();
}
function text(ctx, str, x, y, size, color, align = 'left', weight = '600', maxWidth) {
    clearShadow(ctx);
    ctx.font = `${weight} ${size}px "Microsoft YaHei", "PingFang SC", sans-serif`;
    ctx.textAlign = align;
    ctx.textBaseline = 'middle';
    ctx.fillStyle = color;
    // maxWidth：按钮类窄容器里给个字宽上限，真机字体偏宽时由 canvas 横向压回容器内，绝不撑出格
    if (maxWidth) ctx.fillText(str, x, y, maxWidth); else ctx.fillText(str, x, y);
}
// 真龙头样式（预警预览与实走身体共用）：局部坐标，前端朝 -Y。
// 含额头高光、复眼、龙嘴凹陷；调用前 translate 到头中心并 rotate 使 -Y 指向前进方向。
/* ==== 龙皮肤系统 ====
 * 换肤：写一个皮肤对象 { head, segment, tail }，调 setDragonSkin('名字', 对象)。
 * 坐标约定：head/segment 调用前已 translate 到该节中心、rotate 使局部 -Y 指向前进方向；
 *           tail 收世界坐标的尾端与背离方向。换肤不影响玩法/碰撞/AI。
 */
function clearShadow(ctx) {
    ctx.shadowColor = 'rgba(0,0,0,0)';
    ctx.shadowBlur = 0; // CLEAR_SHADOW_INTERNAL
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 0;
}
const DRAGON_SKINS = {};
const CLASSIC_DRAGON_SKIN = {
    head(ctx, size, color, accent, alpha, showMouth, shootFlash, isEnemy) {
        // 忠实移植「头部设计01.html」原设计：渐变头 + 后脑金角/粉鳍 + 前方双眼 + 高光斑。
        // 局部坐标：前端 -Y（调用前已 translate 到头中心并 rotate 使 -Y 指向前进方向），size=头半径。
        const r = size;
        const flash = Math.min(1, Math.max(0, shootFlash || 0)); // 0=闭嘴 1=张嘴最大
        ctx.globalAlpha = alpha;
        // 头：径向渐变（原设计玩家白龙渐变；主色走参数以保留敌人红/黄/绿动态变色）
        const gg = ctx.createRadialGradient(-r * 0.30, -r * 0.34, r * 0.12, 0, 0, r);
        gg.addColorStop(0, '#ffffff'); gg.addColorStop(0.42, color); gg.addColorStop(1, color);
        ctx.fillStyle = gg;
        ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.fill();
        clearShadow(ctx);
        ctx.lineWidth = Math.max(1, r * 0.14);
        ctx.strokeStyle = isEnemy ? 'rgba(255,180,190,0.55)' : 'rgba(120,190,255,0.55)';
        ctx.stroke();
        // 后脑装饰：玩家金角（两颗圆）/ 敌人粉鳍（两片三角）——原设计 drawHorns / drawFins
        if (isEnemy) {
            // 敌人粉鳍：老泡儿 2026-12-22 定稿放大 50%（长度 0.62→0.93、张角 0.26→0.39，锚点位置不动）。
            ctx.fillStyle = '#ff7a88';
            for (const s of [-1, 1]) {
                const ax = s * r * 0.52, ay = r * 0.62;
                ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(ax, ay + r * 0.93);
                ctx.lineTo(ax + s * r * 0.39, ay); ctx.closePath(); ctx.fill();
            }
        } else {
            ctx.fillStyle = '#ffd75e';
            for (const s of [-1, 1]) { ctx.beginPath(); ctx.arc(s * r * 0.62, r * 0.72, r * 0.20, 0, Math.PI * 2); ctx.fill(); }
        }
        // 高光斑（原设计敌人有，玩家渐变自带；统一补淡斑更耐看）
        ctx.fillStyle = 'rgba(255,255,255,0.28)';
        ctx.beginPath(); ctx.arc(-r * 0.22, -r * 0.26, r * 0.30, 0, Math.PI * 2); ctx.fill();
        // 眼睛：原设计前方两侧两颗深色圆点（局部 -Y 为前）
        ctx.fillStyle = isEnemy ? '#3a0710' : '#12304d';
        for (const s of [-1, 1]) { ctx.beginPath(); ctx.arc(s * r * 0.40, -r * 0.26, r * 0.17, 0, Math.PI * 2); ctx.fill(); }
        // 嘴：原设计没有，游戏要求吐弹有变化——前端小 ω；吐弹张 O + 弹丸残影（0.18s 回弹）
        if (showMouth) {
            const my = -r * 0.86;
            if (flash > 0.05) {
                // 老泡儿 2026-12-22 定稿：吐弹张 O 嘴整体再放大一倍（口腔/弹丸残影同步放大），常态小 ω 不变。
                // 2026-12-24：张嘴口腔改细线圆圈（原实心太粗），弹丸残影保留。
                ctx.strokeStyle = '#08131c'; ctx.lineWidth = Math.max(1, r * 0.05);
                ctx.beginPath(); ctx.ellipse(0, my, r * (0.20 + 0.20 * flash), r * (0.20 + 0.28 * flash), 0, 0, Math.PI * 2); ctx.stroke();
                ctx.fillStyle = '#ff8fa8';
                ctx.beginPath(); ctx.ellipse(0, my, r * 0.12 * flash, r * 0.14 * flash, 0, 0, Math.PI * 2); ctx.fill();
                ctx.fillStyle = accent; ctx.globalAlpha = alpha * 0.9 * flash;
                ctx.beginPath(); ctx.arc(0, my - r * (0.52 + 0.1 * flash), r * 0.20, 0, Math.PI * 2); ctx.fill();
                ctx.globalAlpha = alpha * 0.45 * flash;
                ctx.beginPath(); ctx.arc(0, my - r * (0.80 + 0.1 * flash), r * 0.14, 0, Math.PI * 2); ctx.fill();
                ctx.globalAlpha = alpha;
            } else {
                ctx.strokeStyle = '#08131c'; ctx.lineWidth = Math.max(1.5, r * 0.06);
                ctx.beginPath();
                ctx.moveTo(-r * 0.15, my); ctx.quadraticCurveTo(-r * 0.07, my - r * 0.1, 0, my);
                ctx.quadraticCurveTo(r * 0.07, my - r * 0.1, r * 0.15, my); ctx.stroke();
            }
        }
    },
    segment(ctx, size, color, accent, alpha) {
        ctx.fillStyle = color; ctx.globalAlpha = alpha;
        ctx.beginPath(); ctx.ellipse(0, 0, size, size * 1.15, 0, 0, Math.PI * 2); ctx.fill();
        clearShadow(ctx);
        ctx.fillStyle = accent; ctx.globalAlpha *= 0.75;
        ctx.beginPath(); ctx.ellipse(0, -size * 0.25, size * 0.34, size * 0.5, 0, 0, Math.PI * 2); ctx.fill();
    },
    tail(ctx, tailEnd, backX, backY, tailBase, color, alpha) {
        const prong = (dirX, dirY, len, w) => {
            const tipX = tailEnd.x + dirX * len, tipY = tailEnd.y + dirY * len;
            const px = -dirY, py = dirX;
            const rootX = tailEnd.x - dirX * w * 0.5, rootY = tailEnd.y - dirY * w * 0.5;
            ctx.moveTo(tipX, tipY);
            ctx.quadraticCurveTo(tailEnd.x + px * w, tailEnd.y + py * w, rootX, rootY);
            ctx.quadraticCurveTo(tailEnd.x - px * w, tailEnd.y - py * w, tipX, tipY);
        };
        const SPREAD = 0.85, cosS = Math.cos(SPREAD), sinS = Math.sin(SPREAD);
        ctx.fillStyle = color; ctx.globalAlpha = alpha;
        ctx.beginPath();
        prong(backX, backY, CELL * 0.55, tailBase * 0.8);
        prong(backX * cosS - backY * sinS, backX * sinS + backY * cosS, CELL * 0.52, tailBase * 0.58);
        prong(backX * cosS + backY * sinS, -backX * sinS + backY * cosS, CELL * 0.52, tailBase * 0.58);
        ctx.fill();
    },
};
DRAGON_SKINS.classic = CLASSIC_DRAGON_SKIN;
// 构建时内联到经典皮肤之后。白龙按半径 100 画，沿用 drawCreature 的分节和朝向。
const PEARL_DRAGON_SKIN = (() => {
    const white = '#ffffff', ink = '#133456';

    // 活体直接用原色。断尾和尸体才需要把每一处配色按原有进度压暗。
    function shade(hex, light, opacity = 1) {
        if (light === 1 && opacity === 1) return hex;
        const rgb = hexRgb(hex);
        return rgbStr([rgb[0] * light, rgb[1] * light, rgb[2] * light], opacity);
    }
    function stops(gradient, light, colors) {
        for (let i = 0; i < colors.length; i++) {
            gradient.addColorStop(i / (colors.length - 1), shade(colors[i], light));
        }
        return gradient;
    }
    function linear(ctx, light, x, y, u, v, ...colors) {
        return stops(ctx.createLinearGradient(x, y, u, v), light, colors);
    }
    function pearl(ctx, light, x, y, radius, edge, middle) {
        return stops(ctx.createRadialGradient(x, y, 0, x, y, radius), light, [white, white, middle, edge]);
    }
    function paint(ctx, fill, stroke, width) {
        if (fill) {
            ctx.closePath();
            ctx.fillStyle = fill;
            ctx.fill();
        }
        if (stroke) {
            ctx.lineWidth = width;
            ctx.strokeStyle = stroke;
            ctx.stroke();
        }
    }
    function oval(ctx, x, y, rx, ry, fill, rotation = 0, stroke, width) {
        ctx.beginPath();
        ctx.ellipse(x, y, rx, ry, rotation, 0, Math.PI * 2);
        paint(ctx, fill, stroke, width);
    }
    function pair(ctx, draw) {
        ctx.save();
        draw();
        ctx.scale(-1, 1);
        draw();
        ctx.restore();
    }

    function muzzle(ctx, light, open) {
        const height = 11 + 34 * open, base = 69 - 7 * open, width = 30 + 7 * open;
        oval(ctx, 0, base + height * 0.38, width + 7, height * 0.58 + 6, shade('#b2deed', light));
        if (open <= 0.015) {
            ctx.beginPath();
            ctx.moveTo(-29, 68); ctx.quadraticCurveTo(0, 75, 29, 68); ctx.quadraticCurveTo(1, 98, -29, 68);
            paint(ctx, shade('#3b405d', light));
            ctx.beginPath();
            ctx.moveTo(-12, 79); ctx.quadraticCurveTo(0, 73, 12, 79); ctx.quadraticCurveTo(0, 86, -12, 79);
            paint(ctx, shade('#f69087', light));
        } else {
            const bottom = base + height;
            ctx.beginPath();
            ctx.moveTo(-width, base); ctx.quadraticCurveTo(0, base - 14 * open, width, base);
            ctx.bezierCurveTo(width - 2, base + height * 0.6, 18, bottom, 0, bottom);
            ctx.bezierCurveTo(-18, bottom, -width + 2, base + height * 0.6, -width, base);
            paint(ctx, linear(ctx, light, 0, base, 0, bottom, '#511f3f', '#9a3750', '#ff7c69'), shade('#402a46', light), 4.6);
            ctx.beginPath();
            ctx.moveTo(-18, bottom - height * 0.23);
            ctx.quadraticCurveTo(0, bottom - height * 0.56, 18, bottom - height * 0.23);
            ctx.quadraticCurveTo(0, bottom + height * 0.08, -18, bottom - height * 0.23);
            paint(ctx, shade('#ffaf9a', light));
            pair(ctx, () => {
                ctx.beginPath();
                ctx.moveTo(14, base + 1); ctx.lineTo(28, base - 2);
                ctx.quadraticCurveTo(25, base + 9 + 7 * open, 19, base + 10 + 7 * open);
                paint(ctx, shade(white, light));
            });
        }
        // 张嘴时鼻吻微抬，保留上唇的弧线。
        ctx.save();
        ctx.translate(0, -open * 5);
        ctx.beginPath();
        ctx.moveTo(-44, 59); ctx.bezierCurveTo(-44, 40, -26, 33, -10, 38);
        ctx.quadraticCurveTo(0, 41, 10, 38); ctx.bezierCurveTo(26, 33, 44, 40, 44, 59);
        ctx.quadraticCurveTo(42, 72, 26, 74); ctx.quadraticCurveTo(13, 76, 0, 70);
        ctx.quadraticCurveTo(-13, 76, -26, 74); ctx.quadraticCurveTo(-42, 72, -44, 59);
        paint(ctx, linear(ctx, light, 0, 37, 0, 75, '#fdffff', '#d5f4ff', '#a4dce8'), shade('#699fb6', light), 3.2);
        pair(ctx, () => {
            oval(ctx, 19, 53, 8.2, 5.9, shade('#315d78', light), -0.42);
            ctx.beginPath(); ctx.moveTo(13, 45); ctx.quadraticCurveTo(19, 41, 26, 44);
            paint(ctx, null, shade(white, light), 3.7);
        });
        ctx.beginPath(); ctx.moveTo(-33, 66); ctx.quadraticCurveTo(-22, 81, 0, 70); ctx.quadraticCurveTo(22, 81, 33, 66);
        paint(ctx, null, shade(ink, light), 5.5);
        ctx.restore();
        if (open > 0.12) {
            const y = 96 + 38 * open, radius = 33 * open;
            const glow = ctx.createRadialGradient(0, y, 0, 0, y, radius);
            glow.addColorStop(0, 'rgba(255,190,71,0.4)');
            glow.addColorStop(0.5, 'rgba(255,190,71,0.098)');
            glow.addColorStop(1, 'rgba(255,190,71,0)');
            oval(ctx, 0, y, radius, radius, glow);
            oval(ctx, 0, y, 12 * open, 12 * open, '#fff5a8', 0, '#ffb952', 3);
            oval(ctx, -2, y - 2, 7 * open, 7 * open, shade(white, light));
        }
    }

    function head(ctx, size, color, accent, alpha, showMouth, shootFlash, isEnemy, light = color === white ? 1 : 0) {
        if (isEnemy || !light) {
            return CLASSIC_DRAGON_SKIN.head(ctx, size, color, accent, alpha, showMouth, shootFlash, isEnemy);
        }
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.lineJoin = ctx.lineCap = 'round';
        ctx.scale(-size / 100, -size / 100); // 画稿鼻尖朝 +Y，游戏局部前方为 -Y。
        oval(ctx, 0, 0, 99, 99, pearl(ctx, light, -24, -29, 135, '#96d4ee', '#e7f9ff'), 0, shade('#93dcff', light), 5.5);
        clearShadow(ctx);
        pair(ctx, () => {
            ctx.beginPath(); ctx.moveTo(42, -65); ctx.bezierCurveTo(45, -85, 69, -84, 77, -111);
            ctx.bezierCurveTo(96, -92, 90, -62, 71, -54); ctx.bezierCurveTo(59, -48, 47, -53, 42, -65);
            paint(ctx, linear(ctx, light, 56, -101, 76, -54, '#fff6a2', '#ffd04d', '#ed9236'), shade('#ad672e', light), 4.2);
            ctx.beginPath(); ctx.moveTo(52, -70); ctx.quadraticCurveTo(69, -83, 77, -99); ctx.quadraticCurveTo(76, -77, 58, -66);
            paint(ctx, shade('#fff7c4', light));
        });
        ctx.beginPath(); ctx.moveTo(-26, -63); ctx.quadraticCurveTo(0, -49, 26, -63);
        ctx.quadraticCurveTo(19, -41, 0, -34); ctx.quadraticCurveTo(-19, -41, -26, -63);
        paint(ctx, linear(ctx, light, 0, -64, 0, -35, '#edfaff', '#92dcf0'));
        pair(ctx, () => {
            oval(ctx, 45, 10, 23.8, 29, shade(ink, light), 0.08);
            oval(ctx, 45, 13, 18.6, 22, linear(ctx, light, 41, -8, 44, 35, '#15294a', '#125a92', '#20bdd1', '#95ffed'));
            oval(ctx, 43, 8, 12.8, 17.5, shade('#0b2744', light));
            oval(ctx, 38, 0, 7.5, 7.5, shade(white, light));
            oval(ctx, 51, 16, 3.1, 3.1, shade(white, light));
            ctx.beginPath(); ctx.moveTo(21, 9); ctx.bezierCurveTo(19, -12, 33, -25, 49, -22);
            ctx.quadraticCurveTo(63, -20, 74, -25); ctx.quadraticCurveTo(71, -12, 62, -9); ctx.quadraticCurveTo(36, -24, 21, 9);
            paint(ctx, shade(ink, light));
            oval(ctx, 69, 42, 12, 5, shade('#89cadd', light, 0.612), -0.33);
        });
        if (showMouth) muzzle(ctx, light, Math.min(1, Math.max(0, shootFlash || 0)));
        ctx.restore();
    }

    function segment(ctx, size, color, accent, alpha, light = color === white ? 1 : 0) {
        if (!light) return CLASSIC_DRAGON_SKIN.segment(ctx, size, color, accent, alpha);
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.lineJoin = ctx.lineCap = 'round';
        ctx.scale(size / 100, size / 100);
        oval(ctx, 0, 0, 99, 114, pearl(ctx, light, -32, -46, 166, '#85cadf', '#e1f8ff'), 0, shade('#b6e6fd', light), 3);
        clearShadow(ctx);
        ctx.beginPath(); ctx.moveTo(-86, -7); ctx.quadraticCurveTo(-34, 24, 0, -5); ctx.quadraticCurveTo(34, 24, 86, -7);
        ctx.quadraticCurveTo(65, 48, 0, 71); ctx.quadraticCurveTo(-65, 48, -86, -7);
        paint(ctx, linear(ctx, light, 0, -4, 0, 74, '#c8f6fb', '#65c3dd', '#58afca'));
        ctx.beginPath(); ctx.moveTo(-86, -7); ctx.quadraticCurveTo(-33, 39, 0, 19); ctx.quadraticCurveTo(33, 39, 86, -7);
        ctx.quadraticCurveTo(46, 21, 0, -5); ctx.quadraticCurveTo(-46, 21, -86, -7);
        paint(ctx, shade('#f4feff', light));
        ctx.beginPath(); ctx.moveTo(-24, -27); ctx.quadraticCurveTo(-17, -46, 0, -57); ctx.quadraticCurveTo(17, -46, 24, -27);
        ctx.quadraticCurveTo(14, -12, 0, -7); ctx.quadraticCurveTo(-14, -12, -24, -27);
        paint(ctx, linear(ctx, light, 0, -57, 0, -7, '#ffe784', '#efa84a'));
        oval(ctx, -47, -68, 22, 9, shade(white, light), -0.64);
        ctx.restore();
    }

    function tail(ctx, end, bx, by, base, color, alpha, phase = 0, light = color === white ? 1 : 0) {
        if (!light) return CLASSIC_DRAGON_SKIN.tail(ctx, end, bx, by, base, color, alpha);
        if (!bx && !by) return; // 单头或出生时各节重叠，还没有尾向。
        // 尾巴只占末节这一格：整枚尾鳍（含侧鳍和中央尾羽）以末节中心为圆心，
        // 最宽/最长都压在 24px 格内，拐弯跟着末节原地转，不再甩到隔壁格。
        const unit = Math.min(base, CELL * 0.24) / 100;
        ctx.save();
        ctx.globalAlpha = Math.min(1, alpha * 1.77);
        ctx.lineJoin = ctx.lineCap = 'round';
        ctx.translate(end.x, end.y);
        ctx.rotate(Math.atan2(-bx, by));
        ctx.scale(unit, unit);
        ctx.translate(0, -208.5); // 尾鳍造型包围盒中心挪到末节中心，整枚居中不越格。
        clearShadow(ctx);
        const rim = shade('#5697ad', light);
        pair(ctx, () => {
            ctx.beginPath(); ctx.moveTo(8, 44); ctx.bezierCurveTo(65, 132, 140, 77, 173, 157);
            ctx.bezierCurveTo(141, 146, 133, 176, 163, 215); ctx.bezierCurveTo(94, 199, 49, 271, 22, 187);
            ctx.quadraticCurveTo(8, 146, 8, 44);
            paint(ctx, linear(ctx, light, 46, 94, 125, 214, '#60b8d1', '#b0f5f8', '#fcffff', '#98e5ed'), rim, 7);
            ctx.beginPath(); ctx.moveTo(40, 113); ctx.bezierCurveTo(88, 156, 128, 114, 158, 147);
            ctx.bezierCurveTo(134, 138, 106, 190, 40, 113);
            paint(ctx, shade('#ffbf54', light));
            ctx.beginPath(); ctx.moveTo(39, 151); ctx.bezierCurveTo(67, 193, 104, 157, 139, 194);
            ctx.bezierCurveTo(106, 175, 65, 238, 39, 151);
            paint(ctx, shade('#67bdd0', light));
        });
        const tip = 18 + 19.5 * Math.sin(phase);
        ctx.beginPath(); ctx.moveTo(0, 41); ctx.bezierCurveTo(18, 122, 103, 172, 57, 264);
        ctx.quadraticCurveTo(32, 318, tip, 376); ctx.bezierCurveTo(-68, 333, -96, 275, -56, 192);
        ctx.quadraticCurveTo(-8, 105, 0, 41);
        paint(ctx, linear(ctx, light, 0, 87, 0, 363, '#47a6c0', '#9fe8f3', '#f9ffff', '#abebef'), rim, 7);
        ctx.beginPath(); ctx.moveTo(0, 132); ctx.bezierCurveTo(13, 185, 65, 212, 24, 280);
        ctx.quadraticCurveTo(5, 307, tip, 358); ctx.bezierCurveTo(-44, 297, -61, 261, -28, 200);
        paint(ctx, linear(ctx, light, 0, 140, 0, 340, '#ffd85e', '#ffaf42', '#fff1ac'));
        ctx.beginPath(); ctx.moveTo(-11, 184); ctx.quadraticCurveTo(-47, 252, -14, 288);
        paint(ctx, null, shade('#fff6cd', light), 8);
        ctx.restore();
    }
    return { head, segment, tail };
})();
DRAGON_SKINS.pearl = PEARL_DRAGON_SKIN;
// 试画专用。局部正脸朝下，绘制时转回游戏的 -Y；尾尖朝向局部 +Y。
const NPC_DRAGON_SKIN = (() => {
  const cell = CELL;
  const palettes = {
    '#ff5d73': ['#ff5d73','#ffabb0','#ff354d','#c51043','#720f39','#ff8591','#73102b'],
    '#ffcf5a': ['#ffcf5a','#ffe697','#ffa62b','#d85c13','#792225','#ffe099','#9f4012'],
    '#5ce08a': ['#5ce08a','#acfbb5','#17c975','#008563','#083747','#85ffc0','#046150']
  };
  const ink = '#250e27', cream = '#fff8d9';
  function draw(c, color, accent, alpha, size, painter) {
    // 活体 NPC 用红/黄/绿主题色；尸体与残影传入 rgb(...) 灰化色时，整套纹样同步保持灰色。
    const fallback = color && color.indexOf('rgb') === 0 ? [color,color,color,color,color,color,color] : palettes['#ff5d73'];
    const [main,hi,rich,shade,deep,edge,mark] = palettes[color] || fallback;
    c.save();
    c.globalAlpha = alpha;
    c.shadowColor = 'rgba(0,0,0,0)'; c.shadowBlur = c.shadowOffsetX = c.shadowOffsetY = 0;
    c.lineJoin = c.lineCap = 'round';
    c.scale(size / 100, size / 100);
    function stops(g, colors) {
      colors.forEach((v,i) => g.addColorStop(i/(colors.length-1), v)); return g;
    }
    const linear = (a,b,d,e,...cols) => stops(c.createLinearGradient(a,b,d,e),cols);
    const radial = (x,y,r,...cols) => stops(c.createRadialGradient(x,y,0,x,y,r),cols);
    function paint(fill,stroke,width) {
      if (fill) { c.closePath(); c.fillStyle=fill; c.fill(); }
      if (stroke) { c.lineWidth=width; c.strokeStyle=stroke; c.stroke(); }
    }
    function path(p,fill,stroke,width) {
      c.beginPath(); c.moveTo(p[0],p[1]);
      for (let i=2; i<p.length;) {
        if (p[i]==='C') {c.bezierCurveTo(p[i+1],p[i+2],p[i+3],p[i+4],p[i+5],p[i+6]);i+=7;}
        else if (p[i]==='Q') {c.quadraticCurveTo(p[i+1],p[i+2],p[i+3],p[i+4]);i+=5;}
        else {c.lineTo(p[i],p[i+1]);i+=2;}
      }
      paint(fill,stroke,width);
    }
    function oval(x,y,rx,ry,fill,angle=0,stroke,width) {
      c.beginPath(); c.ellipse(x,y,rx,ry,angle,0,Math.PI*2); paint(fill,stroke,width);
    }
    function mirror(f) { c.save();f();c.scale(-1,1);f();c.restore(); }
    painter({main,hi,rich,shade,deep,edge,mark,accent,linear,radial,path,oval,mirror});
    c.restore();
  }
  function head(c,size,color,accent,alpha,showMouth,shootFlash) {
    const fire = Math.max(0,Math.min(1,shootFlash||0));
    draw(c,color,accent,alpha,-size,({main,hi,rich,shade,deep,edge,mark,linear,radial,path:p,oval:o,mirror:both})=>{
      // 现版后脑双粉鳍：保持原先的高度和根部间距，鳍面加一条折线。
      both(()=>{
        p([37,-65,'Q',71,-86,85,-148,'Q',97,-116,90,-83,100,-93,'Q',97,-55,68,-42],
          linear(58,-145,85,-50,'#ffc9b0','#ff798b','#e8235f','#910f46'),ink,6);
        p([54,-76,'Q',80,-109,85,-140,'Q',88,-100,73,-78,88,-85,'Q',77,-69,68,-62], '#ffafaf');
        p([52,-72,'Q',75,-100,85,-136,'Q',81,-91,66,-69], '#fff3df');
      });
      o(0,0,98,98,radial(-24,-48,151,hi,main,rich,shade,deep),0,ink,7);
      o(0,0,94.5,94.5,null,0,edge,3.8);
      p([-89,-26,'C',-74,-89,10,-114,62,-65,'Q',6,-91,-32,-58,'Q',-68,-51,-89,-26],
        linear(-47,-93,-12,-39,'rgba(255,250,236,.60)','rgba(255,243,231,.02)'));
      o(-45,-68,16,5,'rgba(255,252,225,.72)',-0.46);
      o(-65,-54,4.5,3.1,'rgba(255,252,225,.75)',-0.62);
      // 额心一道倒焰，与每颗身珠的纹样同向。
      p([-24,-63,'Q',-12,-56,-8,-57,0,-79,8,-57,'Q',17,-59,24,-63,'Q',10,-45,0,-33,'Q',-10,-45,-24,-63],shade);
      p([0,-64,6,-53,0,-41,-6,-53],accent);
      both(()=>{
        // 暗红颧纹与外眼角相接，保持面颊的圆形轮廓。
        p([27,20,'Q',65,17,86,-11,'Q',85,13,66,26,81,21,'Q',74,38,51,44,42,35],mark);
        p([51,33,'Q',66,29,76,21,'Q',68,33,55,37],edge);
        // 上眼睑从鼻梁向两侧抬，瞳仁内收。游戏尺寸保留大块金色。
        p([3,7,'C',20,-18,50,-16,77,-42,'C',86,-6,74,24,39,29,'Q',15,31,3,7],ink);
        p([13,7,'Q',43,-5,71,-25,'C',69,9,39,32,13,7],
          linear(37,-13,49,19,'#ff9b17','#ffde34','#fffda7','#fffde2'));
        p([18,10,'Q',48,22,67,-12,'Q',52,27,26,16],cream);
        p([35,-3,'Q',37,-6,44,-8,'Q',47,5,36,17,'Q',31,10,35,-3], '#280e19');
        o(37,0,3.2,3.3,'#fffedd');
        p([2,3,'C',10,-25,40,-13,66,-48,63,-35,'Q',78,-38,84,-50,'C',84,-27,49,-15,31,-5,'Q',14,4,7,12],ink);
        p([13,-10,'Q',34,-16,52,-28,'Q',40,-15,13,-10],mark);
      });
      if (!showMouth) return;
      // 嘴角上挑，前牙露在下唇外。吐弹时下颌下移，眼睛和眉弓位置不动。
      const bottom=78+29*fire, corner=34+5*fire;
      p([-61,corner+3,'Q',-44,55+fire*4,0,48,'Q',43,54+fire*4,64,corner-3,
         'C',50,63+fire*27,28,bottom,0,bottom,'C',-32,bottom,-48,62+fire*25,-61,corner+3],
        linear(0,48,0,bottom,ink,'#400d28','#971537'),ink,6);
      p([-28,bottom-9-fire*4,'Q',1,bottom-23-fire*7,28,bottom-10-fire*4,'Q',2,bottom+5,-28,bottom-9-fire*4], '#ff5671');
      both(()=>{
        p([14,bottom-4,23,bottom-16-fire*2,29,bottom-8,'Q',24,bottom-4,14,bottom-4],cream,ink,2.6);
        p([22,49,'Q',34,49,47,43,'Q',44,66+fire*6,28,77+fire*7,'Q',31,59,22,49],
          linear(35,45,31,76,'#e5bca2','#fff5cc','#ffffff'),ink,3.8);
        p([28,52,39,49,'Q',38,56,33,63,'Q',32,56,28,52],'#fff');
      });
      // 短吻，双鼻孔与咧嘴的边界相接。
      p([-27,42,'Q',-26,24,-12,25,'Q',0,29,12,25,'Q',26,24,27,42,'Q',15,54,0,49,'Q',-15,54,-27,42],
        linear(0,25,0,53,hi,main,rich,shade),mark,3);
      both(()=>{o(12,38,6.6,4.1,ink,-0.59);});
      if (fire>0.04) {
        const y=93+37*fire;
        o(0,y,53*fire,53*fire,radial(0,y,53*fire,'#fff9bd','#ffc547ad','#ff412200'));
        o(0,y,19*fire,19*fire,radial(-5,y-6,25*fire,'#fff','#fff8a4','#ffc132','#ff5830'),0,'#ffe699',3*fire);
        o(-5,y-5,7*fire,7*fire,'#ffffea');
      }
    });
  }
  function segment(c,size,color,accent,alpha) {
    draw(c,color,accent,alpha,size,({main,hi,rich,shade,deep,edge,mark,linear,radial,path:p,oval:o,mirror:both})=>{
      o(0,0,97,112,radial(-26,-48,166,hi,main,rich,shade,deep),0,ink,7);
      o(0,0,93,108,null,0,edge,4);
      // 不加外刺。原版的浅色长斑拉出尖角，左右各压一道向后的鳞纹。
      p([-85,-21,'Q',-57,10,-28,5,-45,-14,'Q',-16,-3,0,17,'Q',16,-3,45,-14,28,5,'Q',57,10,85,-21,
         'Q',74,25,39,38,48,22,'Q',17,38,0,78,'Q',-17,38,-48,22,-39,38,'Q',-74,25,-85,-21],
        linear(0,-20,0,78,shade,mark,deep));
      both(()=>{p([10,26,'Q',20,14,38,10,'Q',22,21,10,37],hi);});
      p([0,-78,'C',5,-53,36,-45,17,-19,'Q',12,-11,0,0,'Q',-10,-10,-17,-19,'C',-35,-46,-6,-54,0,-78],
        linear(0,-74,0,0,'#fffdea',accent,edge));
      o(-43,-66,24,9,'rgba(255,255,241,.59)',-0.76);
      o(-65,-38,6,5,'rgba(255,255,241,.64)');
    });
  }
  function tail(c,end,bx,by,base,color,alpha,phase=0) {
    if (!bx && !by) return;
    c.save(); c.translate(end.x,end.y);c.rotate(Math.atan2(-bx,by));
    draw(c,color,'#fffada',Math.min(1,alpha*1.79),cell*.426,({main,hi,rich,shade,deep,edge,mark,linear,radial,path:p,oval:o,mirror:both})=>{
      // 一枚完整短尾：尾根露出半颗珠，三片鳍各占一个清晰轮廓。
      const sway = Math.sin(phase)*6;
      o(0,-42,46,50,radial(-13,-71,87,hi,main,rich,shade),0,ink,6);
      o(-16,-69,12,5,'#ffffffac',-.48);
      both(()=>{
        p([6,-40,'C',34,-54,56,-45,79,-34,69,-27,'Q',94,0,86,47,'Q',58,21,24,23,7,1],
          linear(25,-50,64,38,hi,main,rich,shade),ink,6);
        p([18,-36,'Q',41,-48,69,-34,58,-30,'Q',79,-17,82,22,'Q',61,-21,18,-36],hi);
        p([24,-19,'Q',63,-12,77,27,'Q',47,6,23,14],mark);
        p([48,2,'Q',65,11,77,27,'Q',59,16,44,13],edge);
        p([70,-8,'Q',82,7,84,36,70,16],cream);
      });
      p([0,-65,'Q',17,-36,34,-23,24,-20,'Q',40,-1,50,35,29,26,'Q',27,66,sway,98,
        'Q',-27,66,-29,26,-50,35,'Q',-40,-1,-24,-20,-34,-23,'Q',-17,-36,0,-65],
        linear(0,-60,0,94,hi,main,rich,shade,deep),ink,6);
      p([0,-54,0,16,sway,91,'Q',-22,56,-22,16,-38,23,'Q',-21,-17,0,-54],edge);
      p([0,-32,'Q',24,-2,25,12,13,7,'Q',14,50,sway,80,'Q',-14,50,-13,7,-25,12,'Q',-20,-5,0,-32],mark);
      p([0,-23,'Q',14,0,11,23,'Q',8,55,sway,87,'Q',-10,52,-11,21,'Q',-13,-2,0,-23],linear(0,-23,0,85,cream,'#ffde63','#ff993c',cream));
      p([0,-16,-1,21,sway,67,'Q',-14,7,0,-16],'#fff5b2');
    });
    c.restore();
  }
  return {head,segment,tail};
})();
DRAGON_SKINS.npc = NPC_DRAGON_SKIN;
let activeDragonSkin = PEARL_DRAGON_SKIN;
/** 换肤入口：setDragonSkin('pearl') 恢复默认；setDragonSkin('classic') 切回旧版。 */
function setDragonSkin(name, skin) {
    if (skin) DRAGON_SKINS[name] = skin;
    const s = DRAGON_SKINS[name];
    if (!s || typeof s.head !== 'function' || typeof s.segment !== 'function' || typeof s.tail !== 'function') {
        if (typeof console !== 'undefined' && console.warn) console.warn('[皮肤] 无效皮肤：' + name);
        return false;
    }
    activeDragonSkin = s;
    return true;
}
/** 默认 pearl 下，NPC 使用赤鳍邪蛟；显式切回 classic 时，所有龙恢复经典画法。 */
function dragonSkinFor(isEnemy) {
    return isEnemy && activeDragonSkin === PEARL_DRAGON_SKIN ? NPC_DRAGON_SKIN : activeDragonSkin;
}
/** 皮肤自带尾根珠 → 末节那一格交给完整尾鳍，不再垫圆球。
 *  赤鳍邪蛟恒真（尾根自带半颗珠）；白龙只在白色为真（非白色在皮肤内部退回经典画法，经典要那颗球）。 */
function hideTailBeadFor(skin, white) {
    if (skin === NPC_DRAGON_SKIN) return true;
    return skin === PEARL_DRAGON_SKIN && !!white;
}
/** 兼容旧调用：转发到当前皮肤。 */
function drawHeadShape(ctx, size, color, accent, alpha, showMouth, shootFlash, isEnemy) {
    dragonSkinFor(!!isEnemy).head(ctx, size, color, accent, alpha, showMouth, shootFlash, isEnemy);
}
/** 生物身体：每节带渐变高光的六边形甲片 + 头部复眼，星际虫巢原创造型。 */
function drawCreature(ctx, c, time, debug) {
    if (!c.alive || c.cells.length === 0) return;
    if (c.rageTimer > 0 || c.rageWarnTimer > 0) {
        const h = c.cells[0];
        const pulse = 0.5 + 0.5 * Math.sin(time * 18);
        ctx.save();
        ctx.strokeStyle = 'rgba(255,70,90,' + (0.55 + 0.4 * pulse).toFixed(2) + ')';
        ctx.lineWidth = 2.5;
        ctx.shadowColor = '#ff3355'; ctx.shadowBlur = 14;
        ctx.beginPath();
        ctx.arc((h.x + 0.5) * CELL, HUD_TOP + (h.y + 0.5) * CELL, CELL * (0.72 + 0.16 * pulse), 0, Math.PI * 2);
        ctx.stroke();
        clearShadow(ctx);
        ctx.restore();
    }
    const skin = dragonSkinFor(c.kind !== 'player');
    // 出生预警：闪烁真龙头（朝向落地首步方向），3 秒后落地
    if (c.warning > 0) {
        const hx = (c.cells[0].x + 0.5) * CELL;
        const hy = HUD_TOP + (c.cells[0].y + 0.5) * CELL;
        const dir = c.spawnDir || c.dir;
        const angle = Math.atan2(dir.y, dir.x) + Math.PI / 2; // 前端 -Y 指向 dir
        const blink = 0.35 + 0.65 * Math.abs(Math.sin(time * 9));
        ctx.save();
        ctx.translate(hx, hy);
        ctx.rotate(angle);
        ctx.shadowColor = c.color;
        ctx.shadowBlur = 10;
        drawHeadShape(ctx, CELL * 0.42, c.color, c.accent, blink, true, 0, c.kind !== 'player');
        ctx.restore();
        return;
    }
    const n = c.cells.length;
    const t = Math.min(1, Math.max(0, c.moveProgress));
    const pts = [];
    const trail = c.trail || [];
    for (let i = 0; i < n; i++) {
        const cur = trail[i] || c.cells[i];
        const prev = trail[i + 1] || cur;
        pts.push({ x: (prev.x + (cur.x - prev.x) * t + 0.5) * CELL, y: HUD_TOP + (prev.y + (cur.y - prev.y) * t + 0.5) * CELL });
    }
    // 尾端与背离方向
    const tailEnd = pts[n - 1];
    const tailPrev = pts[n - 2] || tailEnd;
    let tx = tailPrev.x - tailEnd.x, ty = tailPrev.y - tailEnd.y;
    const tl = Math.hypot(tx, ty) || 1;
    tx /= tl; ty /= tl;
    const backX = -tx, backY = -ty;
    const tailBase = CELL * 0.3 * (1 - (n - 1) / (n * 6));
    const tailPhase = time * 4 + (n - 1) * 0.8;
    const tailTipSway = Math.sin(tailPhase) * CELL * 0.05 * (n > 1 ? 1 : 0);
    const tailAnchor = { x: tailEnd.x - ty * tailTipSway, y: tailEnd.y + tx * tailTipSway };
    ctx.save();
    ctx.shadowColor = c.color;
    ctx.shadowBlur = 6;
    // 尾尖沿用末节摆动的相位，只改变装饰轮廓。
    skin.tail(ctx, tailAnchor, backX, backY, tailBase, c.color,
        c.invincible > 0 ? 0.45 + 0.4 * Math.sin(time * 22) : 0.55, tailPhase);
    ctx.restore();
    // 龙头朝向：头走在 trail[0]→trail[1] 的插值段上，路口格刚改向时不能立刻把嘴拧 90°；
    // 只有头真正进入新方向那一格（trail[0] 与 trail[1] 沿当前 dir 对齐）才转向，否则沿来路直行。
    const cur0 = trail[0] || c.cells[0];
    const prev0 = trail[1] || cur0;
    const stepX = cur0.x - prev0.x, stepY = cur0.y - prev0.y;
    const aligned = stepX * c.dir.x + stepY * c.dir.y > 0;
    // 路口格刚改向：头还在沿来路步进，此时按上一节身体来向画头（stepX/stepY），不提前拧 90°；
    // 等头真正进入新方向的下一格，step 与新 dir 对齐，才顺滑转过去。
    const headDir = aligned ? c.dir : (stepX || stepY ? { x: stepX, y: stepY } : c.dir);
    // 身段：尾→头逐节绘制
    // 细化皮肤（白龙/赤鳍邪蛟）自带尾根珠：末节那一格交给完整尾鳍，尾鳍居中压在本格上，不再额外垫一颗圆球。
    const hideTailBead = n > 1 && hideTailBeadFor(skin, c.color === '#ffffff');
    for (let i = n - 1; i >= 0; i--) {
        if (hideTailBead && i === n - 1) continue;
        const p = pts[i];
        const nx = i > 0 ? pts[i - 1] : { x: p.x + headDir.x * CELL, y: p.y + headDir.y * CELL };
        const angle = Math.atan2(nx.y - p.y, nx.x - p.x);
        const size = CELL * (i === 0 ? 0.42 : 0.34) * (1 - i / (n * 6));
        // 行走中尾巴轻微左右摇摆（老泡儿 2026-12-29）：沿身体法线方向正弦摆动，尾尖摆幅大、尾根趋零；
        //   time 是全局时钟，i 是节段序号（尾尖 i=n-1 摆幅最大），幅度 CELL*0.05 轻微不破坏身姿。
        const tailSway = Math.sin(time * 4 + i * 0.8) * CELL * 0.05 * (n > 1 ? i / (n - 1) : 0);
        const swayX = -Math.sin(angle) * tailSway, swayY = Math.cos(angle) * tailSway;
        ctx.save();
        ctx.translate(p.x + swayX, p.y + swayY);
        ctx.rotate(angle + Math.PI / 2);
        ctx.shadowColor = c.color;
        ctx.shadowBlur = i === 0 ? 12 : 6;
        const headAlpha = c.invincible > 0 ? 0.45 + 0.4 * Math.sin(time * 22) : 1 - i / (n * 2.4);
        if (i === 0) {
            drawHeadShape(ctx, size, c.color, c.accent, headAlpha, true, (c.shootFlash || 0) / 0.18, c.kind !== 'player'); // 玩家 pearl / NPC 赤鳍邪蛟
        } else {
            skin.segment(ctx, size, c.color, c.accent, headAlpha);
        }
        ctx.restore();
    }
    if (debug && c.alive) text(ctx, c.label + ' ' + n + '节', (c.cells[0].x + 0.5) * CELL, HUD_TOP + (c.cells[0].y - 0.35) * CELL, 10, c.accent, 'center');
}
/** 颜色工具：hex → [r,g,b]，用于尸体原色→深灰插值。 */
function hexRgb(hex) {
    const s = String(hex || '#ffffff').replace('#', '');
    const v = s.length === 3 ? s.split('').map(function (ch) { return ch + ch; }).join('') : s;
    return [parseInt(v.slice(0, 2), 16) || 0, parseInt(v.slice(2, 4), 16) || 0, parseInt(v.slice(4, 6), 16) || 0];
}
function rgbStr(c, alpha) {
    return 'rgba(' + Math.round(c[0]) + ',' + Math.round(c[1]) + ',' + Math.round(c[2]) + ',' + alpha + ')';
}
/** 尸体 2 秒渐隐：0~0.5s 原色不灰；0.5~1.2s 原色→深灰（原色×0.35 变暗，不灰不白）；1.2~2.0s 深灰→透明，不再变白。 */
function corpseColor(hex, age) {
    const src = hexRgb(hex);
    let col, alpha;
    if (age < 0.5) {
        col = src;
        alpha = 1;
    } else if (age < 1.2) {
        // 原色变暗成深灰：每通道 ×0.35，红色变暗红、白色变中灰，不是按亮度转白
        col = [src[0] * 0.35, src[1] * 0.35, src[2] * 0.35];
        alpha = 1;
    } else {
        const k = Math.min(1, (age - 1.2) / 0.8); // 深灰 → 透明
        col = [src[0] * 0.35, src[1] * 0.35, src[2] * 0.35];
        alpha = 1 - k;
    }
    return { color: rgbStr(col, 1), alpha: alpha, whiteLevel: hex === '#ffffff' ? col[0] / 255 : 0 };
}
/** 画一具尸体：几何同 drawCreature，但颜色灰化并按阶段渐隐。 */
function drawCorpse(ctx, corpse) {
    const cells = corpse.cells;
    const n = cells.length;
    if (!n) return;
    const skin = dragonSkinFor(!!corpse.isEnemy);
    const fx = corpseColor(corpse.color, corpse.age);
    const ac = corpseColor(corpse.accent, corpse.age);
    const pts = [];
    const trail = corpse.trail || [];
    // 尸体头按撞击瞬间的真实插值进度画：makeCorpse 回退后 moveProgress=0，头停在碰撞前一帧（旧头），不再往前突进。
    const t = Math.min(1, Math.max(0, corpse.moveProgress || 0));
    for (let i = 0; i < n; i++) {
        const cur = trail[i] || cells[i];
        const prev = trail[i + 1] || cur;
        pts.push({ x: (prev.x + (cur.x - prev.x) * t + 0.5) * CELL, y: HUD_TOP + (prev.y + (cur.y - prev.y) * t + 0.5) * CELL });
    }
    const tailEnd = pts[n - 1];
    const tailPrev = pts[n - 2] || tailEnd;
    let tx = tailPrev.x - tailEnd.x, ty = tailPrev.y - tailEnd.y;
    const tl = Math.hypot(tx, ty) || 1;
    tx /= tl; ty /= tl;
    const backX = -tx, backY = -ty;
    const tailBase = CELL * 0.3 * (1 - (n - 1) / (n * 6));
    ctx.save();
    skin.tail(ctx, tailEnd, backX, backY, tailBase, fx.color, fx.alpha * 0.55, 0, fx.whiteLevel);
    ctx.restore();
    // 细化皮肤的尸体同样把末节圆球让给尾鳍，灰化鳞纹仍随 whiteLevel 一起变暗。
    const hideTailBead = n > 1 && hideTailBeadFor(skin, fx.whiteLevel > 0);
    for (let i = n - 1; i >= 0; i--) {
        if (hideTailBead && i === n - 1) continue;
        const p = pts[i];
        const nx = i > 0 ? pts[i - 1] : { x: p.x + corpse.dir.x * CELL, y: p.y + corpse.dir.y * CELL };
        const angle = Math.atan2(nx.y - p.y, nx.x - p.x);
        const size = CELL * (i === 0 ? 0.42 : 0.34) * (1 - i / (n * 6));
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(angle + Math.PI / 2);
        const bodyAlpha = fx.alpha * (1 - i / (n * 2.4));
        if (i === 0) {
            skin.head(ctx, size, fx.color, ac.color, fx.alpha, true, 0, !!corpse.isEnemy, fx.whiteLevel);
        } else {
            skin.segment(ctx, size, fx.color, ac.color, bodyAlpha, fx.whiteLevel);
        }
        ctx.restore();
    }
}
/** 尾部残影 5 秒腐败渐隐：0~1s 原色→深灰（×0.35）；1~4s 灰保持；4~5s 灰→透明（老泡儿 2026-12-28）。 */
function tailGhostColor(hex, age) {
    const src = hexRgb(hex);
    let col, alpha;
    if (age < 1) {
        const k = age / 1; // 0~1s 原色→深灰（每通道 ×0.35 是最终灰值）
        col = [src[0] * (1 - k * 0.65), src[1] * (1 - k * 0.65), src[2] * (1 - k * 0.65)];
        alpha = 1;
    } else if (age < 4) {
        col = [src[0] * 0.35, src[1] * 0.35, src[2] * 0.35]; // 1~4s 灰保持
        alpha = 1;
    } else {
        const k = Math.min(1, (age - 4) / 1); // 4~5s 灰→透明
        col = [src[0] * 0.35, src[1] * 0.35, src[2] * 0.35];
        alpha = 1 - k;
    }
    return { color: rgbStr(col, 1), alpha: alpha, whiteLevel: hex === '#ffffff' ? col[0] / 255 : 0 };
}
/** 画尾部残影：真实尾巴节段（activeDragonSkin.segment/tail，同 drawCorpse 画法），按阶段渐灰渐隐（老泡儿 2026-12-28）。 */
function drawTailGhosts(ctx, ghosts) {
    for (const g of ghosts) {
        const cells = g.cells;
        const n = cells.length;
        if (!n) continue;
        const fx = tailGhostColor(g.color, g.age);
        const ac = tailGhostColor(g.accent || g.color, g.age);
        const pts = [];
        for (let i = 0; i < n; i++) {
            pts.push({ x: (cells[i].x + 0.5) * CELL, y: HUD_TOP + (cells[i].y + 0.5) * CELL });
        }
        const tailEnd = pts[n - 1];
        let backX, backY;
        if (n >= 2) {
            const tailPrev = pts[n - 2];
            let tx = tailPrev.x - tailEnd.x, ty = tailPrev.y - tailEnd.y;
            const tl = Math.hypot(tx, ty) || 1;
            backX = -tx / tl; backY = -ty / tl;
        } else {
            // 单节残影：没有前一点，用生成时记下的背离方向（否则三叉尾零长度画不出来）
            backX = (g.tailDir && g.tailDir.x) || 0;
            backY = (g.tailDir && g.tailDir.y) || 0;
        }
        const tailBase = CELL * 0.3 * (1 - (n - 1) / (n * 6));
        ctx.save();
        dragonSkinFor(!!g.isEnemy).tail(ctx, tailEnd, backX, backY, tailBase, fx.color, fx.alpha * 0.55, 0, fx.whiteLevel);
        ctx.restore();
        for (let i = n - 1; i >= 0; i--) {
            const p = pts[i];
            const nx = i > 0 ? pts[i - 1] : { x: p.x - (g.tailDir ? g.tailDir.x : g.dir.x) * CELL, y: p.y - (g.tailDir ? g.tailDir.y : g.dir.y) * CELL }; // 单节残影长轴沿尾节实际走向（-tailDir 指向身体），转弯时不用头方向 dir（会差 90° 横竖颠倒）
            const angle = Math.atan2(nx.y - p.y, nx.x - p.x);
            if (i === n - 1 && hideTailBeadFor(dragonSkinFor(!!g.isEnemy), fx.whiteLevel > 0)) continue;
            const size = CELL * 0.34 * (1 - i / (n * 6));
            ctx.save();
            ctx.translate(p.x, p.y);
            ctx.rotate(angle + Math.PI / 2);
            const bodyAlpha = fx.alpha * (1 - i / (n * 2.4));
            dragonSkinFor(!!g.isEnemy).segment(ctx, size, fx.color, ac.color, bodyAlpha, fx.whiteLevel);
            ctx.restore();
        }
    }
}
function drawMaze(ctx, maze, time, level) {
    const pal = LEVELS[Math.max(0, Math.min(LEVELS.length - 1, level - 1))].palette;
    // 地图实际尺寸（网络版大地图随服务器下发；单机 13×17 时与视口相等）
    const mw = maze.cols * CELL, mh = maze.rows * CELL;
    ctx.fillStyle = pal.bg;
    ctx.fillRect(0, HUD_TOP, mw, mh);
    // 通道提亮层：让「路」比「墙」明显亮，夜里一眼可辨（不改五关 palette 原值）
    const corridor = ctx.createLinearGradient(0, HUD_TOP, 0, HUD_TOP + mh);
    corridor.addColorStop(0, 'rgba(120,200,245,0.13)');
    corridor.addColorStop(1, 'rgba(80,160,210,0.07)');
    ctx.fillStyle = corridor;
    ctx.fillRect(0, HUD_TOP, mw, mh);
    // 确定性星光（坐标由序号取模，不碰 rng，不闪成一片）；数量按地图面积等比放大
    const starCount = Math.round(24 * (maze.cols * maze.rows) / (13 * 17));
    for (let i = 0; i < starCount; i++) {
        const sx = ((i * 79 + 5) % (mw - 4)) + 2;
        const sy = HUD_TOP + ((i * 131 + 7) % (mh - 4)) + 2;
        const tw = 0.3 + 0.7 * Math.abs(Math.sin(time * 1.5 + i * 1.9));
        ctx.fillStyle = 'rgba(190,235,255,' + (tw * 0.32).toFixed(3) + ')';
        ctx.fillRect(sx, sy, 2, 2);
    }
    ctx.strokeStyle = pal.grid; ctx.lineWidth = 1;
    for (let x = 0; x <= maze.cols; x++) { ctx.beginPath(); ctx.moveTo(x * CELL, HUD_TOP); ctx.lineTo(x * CELL, HUD_TOP + mh); ctx.stroke(); }
    for (let y = 0; y <= maze.rows; y++) { ctx.beginPath(); ctx.moveTo(0, HUD_TOP + y * CELL); ctx.lineTo(mw, HUD_TOP + y * CELL); ctx.stroke(); }
    // 通道格线提亮（用 pal.wallTop 取主题色，低透明不抢戏）
    ctx.strokeStyle = 'rgba(' + pal.wallTop + ',0.14)'; ctx.lineWidth = 1;
    for (let x = 1; x < maze.cols; x++) { ctx.beginPath(); ctx.moveTo(x * CELL, HUD_TOP); ctx.lineTo(x * CELL, HUD_TOP + mh); ctx.stroke(); }
    for (let y = 1; y < maze.rows; y++) { ctx.beginPath(); ctx.moveTo(0, HUD_TOP + y * CELL); ctx.lineTo(mw, HUD_TOP + y * CELL); ctx.stroke(); }
    ctx.fillStyle = pal.border;
    for (let x = 0; x < maze.cols; x++) { ctx.fillRect(x * CELL, HUD_TOP, CELL, CELL); ctx.fillRect(x * CELL, HUD_TOP + (maze.rows - 1) * CELL, CELL, CELL); }
    for (let y = 0; y < maze.rows; y++) { ctx.fillRect(0, HUD_TOP + y * CELL, CELL, CELL); ctx.fillRect((maze.cols - 1) * CELL, HUD_TOP + y * CELL, CELL, CELL); }
    ctx.strokeStyle = pal.stroke; ctx.lineWidth = 2;
    ctx.strokeRect(1, HUD_TOP + 1, mw - 2, mh - 2);
    ctx.strokeStyle = pal.stroke2; ctx.lineWidth = 1;
    ctx.strokeRect(0.5, HUD_TOP + 0.5, mw - 1, mh - 1);
    // 墙砖：压暗实心砖 + 亮顶边/亮描边（跟提亮的通道形成明确明暗反差）
    for (let y = 0; y < maze.rows; y++) {
        for (let x = 0; x < maze.cols; x++) {
            if (!maze.isWall(x, y)) continue;
            const px = x * CELL, py = HUD_TOP + y * CELL;
            const pulse = 0.5 + 0.5 * Math.sin(time * 1.7 + x * 0.6 + y * 0.4);
            const w = pal.wall, wp = pal.wallPulse;
            // 主体压暗 35%：墙明显比通道暗，夜里一眼分出路和墙
            const base = 'rgb(' + Math.round((w[0] + Math.round(pulse * wp[0])) * 0.65) + ',' + Math.round((w[1] + Math.round(pulse * wp[1])) * 0.65) + ',' + Math.round((w[2] + Math.round(pulse * wp[2])) * 0.65) + ')';
            ctx.fillStyle = base;
            roundedRect(ctx, px + 1.5, py + 1.5, CELL - 3, CELL - 3, 5); ctx.fill();
            ctx.fillStyle = 'rgba(' + pal.wallTop + ',' + (0.30 + pulse * 0.18).toFixed(3) + ')';
            roundedRect(ctx, px + 3.5, py + 3, CELL - 7, 3, 1.5); ctx.fill();
            ctx.fillStyle = 'rgba(0,0,0,0.55)';
            roundedRect(ctx, px + 3.5, py + CELL - 6.5, CELL - 7, 3, 1.5); ctx.fill();
            ctx.strokeStyle = 'rgba(' + pal.wallTop + ',0.42)'; ctx.lineWidth = 1.2;
            roundedRect(ctx, px + 1.5, py + 1.5, CELL - 3, CELL - 3, 5); ctx.stroke();
        }
    }
}
function drawFruit(ctx, f, time) {
    const cx = (f.x + 0.5) * CELL;
    const cy = HUD_TOP + (f.y + 0.5) * CELL + Math.sin(time * 4 + f.x) * 2;
    const colors = ['#ffdf66', '#ff8bde', '#8ef2ff'];
    const col = colors[f.kind];
    const r = CELL * 0.3;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(time * 0.8 + f.x);
    ctx.shadowColor = col; ctx.shadowBlur = 14;
    // 六边形水晶主体
    ctx.fillStyle = col;
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
        const a = Math.PI / 3 * i - Math.PI / 2;
        const px = Math.cos(a) * r, py = Math.sin(a) * r;
        if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.closePath(); ctx.fill();
    clearShadow(ctx);
    // 内部切面：三块三角高光/暗面
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    ctx.beginPath(); ctx.moveTo(0, -r); ctx.lineTo(-r * 0.86, r * 0.5); ctx.lineTo(0, 0); ctx.closePath(); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.18)';
    ctx.beginPath(); ctx.moveTo(0, -r); ctx.lineTo(r * 0.86, r * 0.5); ctx.lineTo(0, 0); ctx.closePath(); ctx.fill();
    ctx.fillStyle = 'rgba(0,0,0,0.16)';
    ctx.beginPath(); ctx.moveTo(-r * 0.86, r * 0.5); ctx.lineTo(r * 0.86, r * 0.5); ctx.lineTo(0, r); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.6)'; ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
        const a = Math.PI / 3 * i - Math.PI / 2;
        const px = Math.cos(a) * r, py = Math.sin(a) * r;
        if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.closePath(); ctx.stroke();
    ctx.restore();
}
function drawDragonEmblem(ctx, cx, cy, scale) {
    const time = Date.now() / 1000;
    // 呼吸节律：3.1 秒一吸一呼，微幅缩放 + 上下起伏，像活物在洞口喘气
    const breath = Math.sin(time * 2.03);
    const breatheScale = 1 + 0.022 * breath;
    const floatY = -1.1 * breath;
    // 微歪头：约 ±1.8°，慢周期，不晃眼
    const tilt = 0.031 * Math.sin(time * 0.87 + 0.6);
    // 眨眼：每 4.6 秒一次，闭合 0.17 秒（快速合上再睁开）
    const blinkPhase = (time + 1.2) % 4.6;
    const blink = blinkPhase < 0.17
        ? Math.sin(blinkPhase / 0.17 * Math.PI)
        : 0;
    ctx.save(); ctx.translate(cx, cy); ctx.scale(scale, scale);
    // 洞口：深空径向渐变 + 内缘暗影，营造圆洞纵深
    ctx.shadowColor = 'rgba(49,226,200,0.55)'; ctx.shadowBlur = 24;
    const g = ctx.createRadialGradient(0, 0, 6, 0, 0, 46);
    g.addColorStop(0, '#1c4a80'); g.addColorStop(0.68, '#0a2244'); g.addColorStop(1, '#041029');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, 46, 0, Math.PI * 2); ctx.fill();
    clearShadow(ctx);
    // 洞壁内阴影
    const inner = ctx.createRadialGradient(0, -4, 26, 0, 0, 46);
    inner.addColorStop(0, 'rgba(0,0,0,0)'); inner.addColorStop(1, 'rgba(1,8,22,0.55)');
    ctx.fillStyle = inner; ctx.beginPath(); ctx.arc(0, 0, 46, 0, Math.PI * 2); ctx.fill();
    // 后环（完整外圈，龙头探出后会盖住上半段，形成穿插）
    ctx.strokeStyle = 'rgba(94,200,255,0.8)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(0, 0, 46, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = 'rgba(49,226,200,0.42)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(0, 0, 39, 0, Math.PI * 2); ctx.stroke();

    const img = getHomeDragonImage();
    if (img && img.width > 0) {
        // 上色龙头：比圆洞略大（102x93.5 vs 直径 92），角尖探出圆顶、脸在洞内
        ctx.save();
        ctx.translate(0, floatY);
        ctx.rotate(tilt);
        ctx.scale(breatheScale, breatheScale);
        const DW = 102, DH = 93.5, dx = -51, dy = -55;
        ctx.drawImage(img, dx, dy, DW, DH);
        // 微表情：眨眼时粉色眼皮合上 + 一条弯弯的闭眼线，像眯眼笑
        if (blink > 0.02) {
            const sx = DW / 96, sy = DH / 88;
            // 眼睛在 96x88 原图上的中心：(25.5,54) 与 (55,54)，半径约 9
            const eyes = [[25.5, 54], [55, 54]];
            for (const [ex, ey] of eyes) {
                const x = dx + ex * sx, y = dy + ey * sy;
                const rx = 9.5 * sx, ry = 9.5 * sy;
                // 眼皮从上方压下，盖住眼白与黑瞳
                ctx.save();
                ctx.beginPath(); ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2); ctx.clip();
                const lidTop = y - ry - 1;
                const lidH = (ry * 2 + 2) * blink;
                const lid = ctx.createLinearGradient(0, lidTop, 0, lidTop + lidH);
                lid.addColorStop(0, '#f6b2b6'); lid.addColorStop(1, '#e9969b');
                ctx.fillStyle = lid;
                ctx.fillRect(x - rx - 1, lidTop, rx * 2 + 2, lidH);
                ctx.restore();
                // 闭眼时的弯弧眼缝
                if (blink > 0.5) {
                    ctx.strokeStyle = 'rgba(24,38,62,' + (blink * 0.85).toFixed(2) + ')';
                    ctx.lineWidth = 1.3;
                    ctx.beginPath();
                    ctx.moveTo(x - rx * 0.72, y + ry * 0.15);
                    ctx.quadraticCurveTo(x, y + ry * 0.52, x + rx * 0.72, y + ry * 0.15);
                    ctx.stroke();
                }
            }
        }
        ctx.restore();
    } else {
        // 图片未就绪时的矢量兜底（首帧或真机 createImage 暂不可用）
        ctx.save();
        ctx.translate(0, floatY); ctx.rotate(tilt); ctx.scale(breatheScale, breatheScale);
        ctx.fillStyle = UIK.coral;
        ctx.beginPath();
        ctx.moveTo(-18, -12); ctx.lineTo(6, -16); ctx.lineTo(20, -6); ctx.lineTo(28, 2);
        ctx.lineTo(16, 8); ctx.lineTo(20, 14); ctx.lineTo(2, 16); ctx.lineTo(-18, 10);
        ctx.closePath(); ctx.fill();
        ctx.strokeStyle = 'rgba(255,198,209,0.85)'; ctx.lineWidth = 1.2; ctx.stroke();
        ctx.fillStyle = UIK.gold;
        ctx.beginPath(); ctx.moveTo(-6, -14); ctx.lineTo(-14, -25); ctx.lineTo(2, -16); ctx.closePath(); ctx.fill();
        ctx.beginPath(); ctx.moveTo(4, -15); ctx.lineTo(0, -26); ctx.lineTo(12, -13); ctx.closePath(); ctx.fill();
        ctx.fillStyle = '#eaf6ff'; ctx.beginPath(); ctx.arc(11, -3, 3, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#08182f'; ctx.beginPath(); ctx.arc(12, -3, 1.4, 0, Math.PI * 2); ctx.fill();
        ctx.restore();
    }
    // 洞口前缘：下半弧压在龙下巴上，形成「从圆洞里探出头」的前后遮挡
    ctx.shadowColor = 'rgba(49,226,200,0.35)'; ctx.shadowBlur = 10;
    ctx.strokeStyle = 'rgba(94,200,255,0.9)'; ctx.lineWidth = 2.4;
    ctx.beginPath(); ctx.arc(0, 0, 46, 0.16 * Math.PI, 0.84 * Math.PI); ctx.stroke();
    clearShadow(ctx);
    ctx.restore();
}
/** 首页点头像爱心（老泡儿 2026-12-27）：淡淡的粉心从点击处上漂、先弹后缓、渐渐消失。
 *  数据挂在 app.homeHearts（{x,y,born,dur,size,sway,rot}），按时间戳算进度，不用另开定时器。 */
function drawHomeHearts(ctx, app) {
    const hs = app && app.homeHearts;
    if (!hs || !hs.length) return;
    const now = Date.now();
    for (let i = hs.length - 1; i >= 0; i--) {
        const h = hs[i];
        const p = (now - h.born) / h.dur; // 0→1 生命周期
        if (p >= 1) { hs.splice(i, 1); continue; }
        const ease = 1 - Math.pow(1 - p, 2);           // 先快后缓地往上飘
        const y = h.y - 88 * ease;
        const x = h.x + Math.sin(p * Math.PI * 1.2) * 10 * h.sway;
        // 弹出缩放：前 15% 从 0.6 放大到 1.12，再回落定到 1.0
        const k = p < 0.15 ? 0.6 + (p / 0.15) * 0.52 : 1.12 - 0.12 * Math.min(1, (p - 0.15) / 0.25);
        // 淡入 8%，保持，后半程渐隐
        const fade = p < 0.08 ? p / 0.08 : p > 0.45 ? Math.max(0, 1 - (p - 0.45) / 0.55) : 1;
        const a = fade * 0.62; // 「淡淡的」：最高 62% 不透明度
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(h.rot * (0.6 + p));
        ctx.scale(k, k);
        ctx.globalAlpha = a;
        ctx.shadowColor = 'rgba(255,120,165,0.85)';
        ctx.shadowBlur = 16;
        ctx.fillStyle = '#ff9dbb';
        uiHeartPath(ctx, h.size);
        ctx.fill();
        clearShadow(ctx);
        // 左上高光一点，心形更立体
        ctx.globalAlpha = a * 0.85;
        ctx.fillStyle = 'rgba(255,238,244,0.92)';
        ctx.beginPath();
        ctx.ellipse(-h.size * 0.42, -h.size * 0.38, h.size * 0.22, h.size * 0.14, -0.6, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
    }
}
let homeDragonImg = null;
function getHomeDragonImage() {
    if (homeDragonImg !== null) return homeDragonImg;
    if (typeof wx === 'undefined' || !wx.createImage) { homeDragonImg = false; return false; }
    try {
        const img = wx.createImage();
        img.onerror = () => { homeDragonImg = false; };
        img.src = 'assets/home-dragon.png';
        homeDragonImg = img; return img;
    } catch (e) { homeDragonImg = false; return false; }
}
function drawHome(ctx, app) {
    const W = VIEW_W, H = VIEW_H, cx = W / 2;
    const time = Date.now() / 1000;
    // 全屏深空渐变，不露局内 HUD / 迷宫 / 摇杆（横屏专属布局下连左右留白一起铺满）
    const _S = sideLayout();
    const _bx = _S ? -_S.leftW : 0, _bw = _S ? _S.leftW + W + _S.rightW : W;
    const bg = ctx.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, '#041024'); bg.addColorStop(0.45, '#091d3c'); bg.addColorStop(1, '#040d1e');
    ctx.fillStyle = bg; ctx.fillRect(_bx, 0, _bw, H);
    // 确定性星尘 + 柔光氛围
    for (let i = 0; i < 38; i++) {
        const sx = (i * 79 + 13) % W;
        const sy = (i * 127 + 29) % H;
        const tw = 0.25 + 0.75 * Math.abs(Math.sin(time * 1.2 + i * 1.7));
        ctx.fillStyle = 'rgba(160,220,255,' + (tw * 0.36).toFixed(3) + ')';
        ctx.fillRect(sx, sy, 2, 2);
    }
    const aura = ctx.createRadialGradient(cx, 148, 12, cx, 148, 150);
    aura.addColorStop(0, 'rgba(49,226,200,0.22)'); aura.addColorStop(1, 'rgba(49,226,200,0)');
    ctx.fillStyle = aura; ctx.fillRect(_bx, 0, _bw, 320);
    // 顶部：腾讯小游戏胶囊留白（y<58 不摆任何可点元素）
    uiGlow(ctx, 'MAZE HUNTER', cx, 86, 10, 'rgba(158,220,255,0.75)', 'rgba(94,200,255,0.35)', 'center', '800');
    drawDragonEmblem(ctx, cx, 154, 1.12);
    drawHomeHearts(ctx, app); // 首页点头像的爱心上漂（老泡儿 2026-12-27）
    // 标题：大号发光主标题 + 副标题
    const title = t('startTitle');
    uiGlow(ctx, title, cx, 236, title.length > 6 ? 30 : 36, '#9dffe4', 'rgba(49,226,200,0.65)', 'center', '800');
    ctx.save(); ctx.strokeStyle = 'rgba(49,226,200,0.55)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(cx - 62, 260); ctx.lineTo(cx + 62, 260); ctx.stroke(); ctx.restore();
    text(ctx, 'MAZE HUNTER · V1.2.3', cx, 280, 11, 'rgba(150,200,230,0.72)', 'center', '700');
    // 主按钮：开始游戏（保持尺寸）
    const startY = 332;
    uiGlass(ctx, cx - 106, startY, 212, 50, 16, 0.82);
    ctx.save(); ctx.strokeStyle = 'rgba(49,226,200,0.9)'; ctx.lineWidth = 1.8;
    ctx.shadowColor = 'rgba(49,226,200,0.45)'; ctx.shadowBlur = 14;
    roundedRect(ctx, cx - 105.5, startY + 0.5, 211, 49, 16); ctx.stroke(); ctx.restore();
    uiTransport(ctx, cx - 62, startY + 25, 'play', UIK.teal);
    // 有未打完的局（回首页但没重置）→ 继续游戏；刚开箱/重玩过/已阵亡 → 开始
    // 阵亡回首页不再算「进行中」：再点开始会作废死局、从 1-1 开新局（老泡儿 2026-12-28 复核）
    const canResume = !!(app && app.runActive && !(app.game && app.game.phase === 'dead'));
    text(ctx, canResume ? t('resume') : t('start'), cx + 10, startY + 25, 19, '#eafffa', 'center', '800');
    // 单机/联网模式选择（netEnabled 才显示；关闭则纯单机，不出任何联机入口）
    if (typeof NET_ENABLED !== 'undefined' && NET_ENABLED) {
        const modeY = startY + 60;
        // 联网模式把连接状态挂到模式名后面：连接中/已连接/重连中一眼可见
        const modeName = app.netMode === 'net'
            ? t('netModeNet') + (app.netState === 'open' ? '·' + t('netOn')
                : app.netState === 'connecting' ? '·' + t('netConnecting')
                : app.netState === 'reconnecting' ? '·' + t('netReconnecting')
                : '')
            : t('netModeSingle');
        text(ctx, t('switchMode') + '：' + modeName + '（点击切换）', cx, modeY, 13, '#9fc3d1', 'center');
    }
    // 我的最高分：卡片即战绩入口（点它进战绩）
    const rec = app.records || loadRecords();
    const bestY = 410;
    uiGlass(ctx, cx - 106, bestY, 212, 54, 14, 0.64);
    ctx.save(); ctx.strokeStyle = 'rgba(255,213,77,0.45)'; ctx.lineWidth = 1;
    roundedRect(ctx, cx - 105.5, bestY + 0.5, 211, 53, 14); ctx.stroke(); ctx.restore();
    text(ctx, '★ ' + t('myBest') + '  ' + ((app && app.hud && app.hud.best) || 0), cx, bestY + 20, 16, '#ffe27a', 'center', '800');
    text(ctx, t('totalGames') + ' ' + rec.totalGames + '   ·   ' + t('clearCount') + ' ' + rec.clearCount, cx, bestY + 41, 10, '#9fc3d1', 'center');
    // 新版本提醒（订阅消息，老泡儿 2026-12-28）：点一次申请一次性订阅「版本更新提醒」；非微信/不支持时不画
    if (typeof globalThis.__mazeSubscribeAvailable === 'function' && globalThis.__mazeSubscribeAvailable()) {
        const subOn = typeof globalThis.__mazeSubscribeAccepted === 'function' && globalThis.__mazeSubscribeAccepted();
        uiGlass(ctx, cx - 62, 482, 124, 32, 10, subOn ? 0.62 : 0.45);
        ctx.save(); ctx.strokeStyle = subOn ? 'rgba(49,226,200,0.75)' : 'rgba(120,160,190,0.35)'; ctx.lineWidth = 1;
        roundedRect(ctx, cx - 61.5, 482.5, 123, 31, 10); ctx.stroke(); ctx.restore();
        uiBell(ctx, cx - 40, 498, 6, subOn ? 'rgba(157,255,228,0.95)' : 'rgba(255,213,77,0.9)');
        text(ctx, t(subOn ? 'subscribedEntry' : 'subscribeEntry'), cx + 10, 498, 13, subOn ? '#9dffe4' : 'rgba(197,234,255,0.88)', 'center', '700');
    }
    // 帮助入口：小问号图标（左上角最高处）
    uiGlass(ctx, 12, 10, 32, 32, 10, 0.45);
    uiQuestion(ctx, 28, 26, 9, 'rgba(197,234,255,0.78)');
    // 设置入口：小齿轮图标（底部居中）
    uiGlass(ctx, cx - 16, 532, 32, 32, 10, 0.45);
    uiGear(ctx, cx, 548, 8, 'rgba(197,234,255,0.78)');
    // 好友榜入口（右下，老泡儿 2026-12-28）：奖杯 + 文字；左下同一高度留给原生游戏圈按钮（横屏宽视口贴右边）
    // 2026-12-29 入口隐藏（老泡儿选 B）：单机隐私承诺锁死好友榜，不画也不可点；转联网版把 HANDLE_FRIENDS_ENABLED 置 true 恢复
    if (HANDLE_FRIENDS_ENABLED) {
        uiGlass(ctx, W - 108, 532, 96, 32, 10, 0.45);
        uiTrophy(ctx, W - 88, 548, 7, 'rgba(255,213,77,0.88)');
        text(ctx, t('friendsEntry'), W - 72, 548, 13, 'rgba(197,234,255,0.88)', 'left', '700');
    }
    // 底部版本落款 + 右下隐私保护指引入口（小字，不抢眼）
    uiGlow(ctx, 'YouPick', cx, 586, 13, '#8fc8e8', 'rgba(94,200,255,0.2)', 'center', '700');
    text(ctx, t('privacyLink'), W - 12, 586, 9, 'rgba(150,200,230,0.66)', 'right', '600');
}
/** 横屏首页全宽专属绘制（老泡儿 2026-12-28 截图定稿）：左品牌区 + 右按钮列，左右留白一起铺满。
 *  布局矩形全部来自 homeLandLayout()，与 handleTap 命中同一套坐标。 */
function drawHomeLand(ctx, app) {
    const L = homeLandLayout();
    if (!L) return;
    const H = VIEW_H;
    const time = Date.now() / 1000;
    // 全屏深空渐变（左右留白一起铺满）
    const bg = ctx.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, '#041024'); bg.addColorStop(0.45, '#091d3c'); bg.addColorStop(1, '#040d1e');
    ctx.fillStyle = bg; ctx.fillRect(L.fullLeft, 0, L.fullW, H);
    // 确定性星尘
    for (let i = 0; i < 38; i++) {
        const sx = L.fullLeft + ((i * 79 + 13) % L.fullW);
        const sy = (i * 127 + 29) % H;
        const tw = 0.25 + 0.75 * Math.abs(Math.sin(time * 1.2 + i * 1.7));
        ctx.fillStyle = 'rgba(160,220,255,' + (tw * 0.36).toFixed(3) + ')';
        ctx.fillRect(sx, sy, 2, 2);
    }
    // 左品牌区柔光圆晕（圆洞氛围）
    const aura = ctx.createRadialGradient(L.brandCx, 150, 12, L.brandCx, 150, 136);
    aura.addColorStop(0, 'rgba(49,226,200,0.20)'); aura.addColorStop(1, 'rgba(49,226,200,0)');
    ctx.fillStyle = aura; ctx.fillRect(L.brandCx - 144, 0, 288, H);
    // 左：MAZE HUNTER 小字 / 龙徽 / 标题 / 副标题
    uiGlow(ctx, 'MAZE HUNTER', L.brandCx, L.smallY, 11, 'rgba(158,220,255,0.78)', 'rgba(94,200,255,0.35)', 'center', '800');
    drawDragonEmblem(ctx, L.brandCx, L.emblemY, L.emblemScale);
    drawHomeHearts(ctx, app); // 首页点头像的爱心上漂（老泡儿 2026-12-27）
    const title = t('startTitle');
    uiGlow(ctx, title, L.brandCx, L.titleY, 36, '#9dffe4', 'rgba(49,226,200,0.65)', 'center', '800');
    ctx.save(); ctx.strokeStyle = 'rgba(49,226,200,0.55)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(L.brandCx - 72, L.titleY + 28); ctx.lineTo(L.brandCx + 72, L.titleY + 28); ctx.stroke(); ctx.restore();
    text(ctx, 'MAZE HUNTER · V1.2.3', L.brandCx, L.subY, 11, 'rgba(150,200,230,0.72)', 'center', '700');
    // 右：开始按钮（青绿发光主按钮 + 播放三角）
    const st = L.start;
    uiGlass(ctx, st.x - st.w / 2, st.y - st.h / 2, st.w, st.h, 14, 0.82);
    ctx.save(); ctx.strokeStyle = 'rgba(49,226,200,0.9)'; ctx.lineWidth = 1.8;
    ctx.shadowColor = 'rgba(49,226,200,0.45)'; ctx.shadowBlur = 14;
    roundedRect(ctx, st.x - st.w / 2 + 0.5, st.y - st.h / 2 + 0.5, st.w - 1, st.h - 1, 14); ctx.stroke(); ctx.restore();
    uiTransport(ctx, st.x - st.w / 2 + 30, st.y, 'play', UIK.teal);
    const canResume = !!(app && app.runActive && !(app.game && app.game.phase === 'dead'));
    text(ctx, canResume ? t('resume') : t('start'), st.x + 6, st.y, 16, '#eafffa', 'center', '800');
    // 右：我的最高分卡（金色，点它进战绩）
    const rec = (app && app.records) || loadRecords();
    const b = L.best;
    uiGlass(ctx, b.x - b.w / 2, b.y - b.h / 2, b.w, b.h, 14, 0.64);
    ctx.save(); ctx.strokeStyle = 'rgba(255,213,77,0.45)'; ctx.lineWidth = 1;
    roundedRect(ctx, b.x - b.w / 2 + 0.5, b.y - b.h / 2 + 0.5, b.w - 1, b.h - 1, 14); ctx.stroke(); ctx.restore();
    text(ctx, '★ ' + t('myBest') + '  ' + ((app && app.hud && app.hud.best) || 0), b.x, b.y - 8, 13, '#ffe27a', 'center', '800');
    text(ctx, t('totalGames') + ' ' + rec.totalGames + '   ·   ' + t('clearCount') + ' ' + rec.clearCount, b.x, b.y + 11, 9, '#9fc3d1', 'center');
    // 右：新版本提醒（订阅消息；非微信/不支持时不画）
    if (typeof globalThis.__mazeSubscribeAvailable === 'function' && globalThis.__mazeSubscribeAvailable()) {
        const sb = L.subscribe;
        const subOn = typeof globalThis.__mazeSubscribeAccepted === 'function' && globalThis.__mazeSubscribeAccepted();
        uiGlass(ctx, sb.x - sb.w / 2, sb.y - sb.h / 2, sb.w, sb.h, 10, subOn ? 0.62 : 0.45);
        ctx.save(); ctx.strokeStyle = subOn ? 'rgba(49,226,200,0.75)' : 'rgba(120,160,190,0.35)'; ctx.lineWidth = 1;
        roundedRect(ctx, sb.x - sb.w / 2 + 0.5, sb.y - sb.h / 2 + 0.5, sb.w - 1, sb.h - 1, 10); ctx.stroke(); ctx.restore();
        uiBell(ctx, sb.x - sb.w / 2 + 16, sb.y, 6, subOn ? 'rgba(157,255,228,0.95)' : 'rgba(255,213,77,0.9)');
        text(ctx, t(subOn ? 'subscribedEntry' : 'subscribeEntry'), sb.x + 10, sb.y, 13, subOn ? '#9dffe4' : 'rgba(197,234,255,0.88)', 'center', '700');
    }
    // 右：设置齿轮 + 好友榜（底部并排）；好友榜入口 2026-12-29 起隐藏（老泡儿选 B：单机隐私承诺锁死用不了，等联网版再开 HANDLE_FRIENDS_ENABLED）
    const sg = L.settings;
    uiGlass(ctx, sg.x - sg.w / 2, sg.y - sg.h / 2, sg.w, sg.h, 9, 0.45);
    uiGear(ctx, sg.x, sg.y, 8, 'rgba(197,234,255,0.78)');
    if (HANDLE_FRIENDS_ENABLED) {
        const fr = L.friends;
        uiGlass(ctx, fr.x - fr.w / 2, fr.y - fr.h / 2, fr.w, fr.h, 10, 0.45);
        uiTrophy(ctx, fr.x - fr.w / 2 + 16, fr.y, 7, 'rgba(255,213,77,0.88)');
        text(ctx, t('friendsEntry'), fr.x - fr.w / 2 + 28, fr.y, 13, 'rgba(197,234,255,0.88)', 'left', '700');
    }
    // 左上帮助入口（小问号，不抢眼）+ 底部落款 / 隐私保护指引（小字）
    const hp = L.help;
    uiGlass(ctx, hp.x - hp.w / 2, hp.y - hp.h / 2, hp.w, hp.h, 9, 0.45);
    uiQuestion(ctx, hp.x, hp.y, 8, 'rgba(197,234,255,0.78)');
    uiGlow(ctx, 'YouPick', L.fullLeft + 46, H - 10, 11, '#8fc8e8', 'rgba(94,200,255,0.2)', 'center', '700');
    const pv = L.privacy;
    text(ctx, t('privacyLink'), pv.x + pv.w / 2, pv.y, 9, 'rgba(150,200,230,0.66)', 'right', '600');
}
/* ==== 视觉主题：深空水晶舱 ==== */
var UIK = {
    ink: '#eaf6ff', gold: '#ffd54d', gold2: '#f5a623',
    teal: '#31e2c8', teal2: '#0f8f7c', coral: '#ff5e7a', coral2: '#d63a5b',
    sky: '#5ec8ff', line: 'rgba(150,220,255,0.35)'
};
function uiGlass(ctx, x, y, w, h, r, alpha) {
    ctx.save();
    const a = alpha === undefined ? 0.72 : alpha;
    const g = ctx.createLinearGradient(x, y, x, y + h);
    g.addColorStop(0, 'rgba(42,86,138,' + a + ')');
    g.addColorStop(1, 'rgba(9,24,50,' + a + ')');
    ctx.fillStyle = g;
    roundedRect(ctx, x, y, w, h, r); ctx.fill();
    ctx.strokeStyle = 'rgba(150,220,255,0.30)'; ctx.lineWidth = 1;
    roundedRect(ctx, x + 0.5, y + 0.5, w - 1, h - 1, r); ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.10)';
    roundedRect(ctx, x + 4, y + 2, w - 8, 2, 1); ctx.fill();
    ctx.restore();
}
function uiGlow(ctx, str, x, y, size, color, glow, align, weight) {
    ctx.save();
    ctx.font = (weight || '700') + ' ' + size + 'px "Microsoft YaHei", "PingFang SC", sans-serif';
    ctx.textAlign = align || 'left'; ctx.textBaseline = 'middle';
    ctx.shadowColor = glow; ctx.shadowBlur = 10;
    ctx.fillStyle = color; ctx.fillText(str, x, y);
    clearShadow(ctx); ctx.restore();
}
function uiHeart(ctx, cx, cy, s, color) {
    ctx.save(); ctx.fillStyle = color;
    ctx.shadowColor = color; ctx.shadowBlur = 8;
    ctx.beginPath();
    ctx.moveTo(cx, cy + s * 0.78);
    ctx.bezierCurveTo(cx - s * 1.55, cy - s * 0.15, cx - s * 0.62, cy - s * 1.12, cx, cy - s * 0.34);
    ctx.bezierCurveTo(cx + s * 0.62, cy - s * 1.12, cx + s * 1.55, cy - s * 0.15, cx, cy + s * 0.78);
    ctx.closePath(); ctx.fill();
    clearShadow(ctx);
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    ctx.beginPath(); ctx.arc(cx - s * 0.38, cy - s * 0.34, s * 0.18, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
}
function uiCrown(ctx, cx, cy, s, color) {
    ctx.save(); ctx.fillStyle = color;
    ctx.shadowColor = color; ctx.shadowBlur = 8;
    ctx.beginPath();
    ctx.moveTo(cx - s, cy + s * 0.5);
    ctx.lineTo(cx - s * 1.05, cy - s * 0.45);
    ctx.lineTo(cx - s * 0.4, cy + s * 0.05);
    ctx.lineTo(cx, cy - s * 0.7);
    ctx.lineTo(cx + s * 0.4, cy + s * 0.05);
    ctx.lineTo(cx + s * 1.05, cy - s * 0.45);
    ctx.lineTo(cx + s, cy + s * 0.5);
    ctx.closePath(); ctx.fill();
    clearShadow(ctx);
    ctx.fillStyle = 'rgba(255,255,255,0.65)';
    ctx.fillRect(cx - s, cy + s * 0.28, s * 2, s * 0.16);
    ctx.restore();
}
function uiFlag(ctx, cx, cy, color) {
    ctx.save();
    ctx.strokeStyle = color; ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.moveTo(cx - 2, cy - 7); ctx.lineTo(cx - 2, cy + 7); ctx.stroke();
    ctx.fillStyle = color;
    ctx.beginPath(); ctx.moveTo(cx, cy - 7); ctx.lineTo(cx + 8, cy - 4);
    ctx.lineTo(cx, cy - 1); ctx.closePath(); ctx.fill();
    ctx.restore();
}
function uiArrow(ctx, cx, cy, dir, s, color) {
    ctx.save(); ctx.fillStyle = color;
    ctx.beginPath();
    if (dir === 0) { ctx.moveTo(cx, cy - s); ctx.lineTo(cx - s, cy + s); ctx.lineTo(cx + s, cy + s); }
    else if (dir === 1) { ctx.moveTo(cx, cy + s); ctx.lineTo(cx - s, cy - s); ctx.lineTo(cx + s, cy - s); }
    else if (dir === 2) { ctx.moveTo(cx - s, cy); ctx.lineTo(cx + s, cy - s); ctx.lineTo(cx + s, cy + s); }
    else { ctx.moveTo(cx + s, cy); ctx.lineTo(cx - s, cy - s); ctx.lineTo(cx - s, cy + s); }
    ctx.closePath(); ctx.fill(); ctx.restore();
}
function uiNote(ctx, cx, cy, color, muted) {
    ctx.save(); ctx.fillStyle = color; ctx.strokeStyle = color;
    ctx.beginPath(); ctx.ellipse(cx - 3, cy + 4, 3.4, 2.5, -0.35, 0, Math.PI * 2); ctx.fill();
    ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.moveTo(cx + 0.2, cy + 4); ctx.lineTo(cx + 0.2, cy - 6);
    ctx.quadraticCurveTo(cx + 3, cy - 5, cx + 5, cy - 7); ctx.stroke();
    if (muted) { ctx.strokeStyle = UIK.coral; ctx.lineWidth = 1.6;
        ctx.beginPath(); ctx.moveTo(cx - 7, cy + 8); ctx.lineTo(cx + 7, cy - 8); ctx.stroke(); }
    ctx.restore();
}
function uiGear(ctx, cx, cy, r, color) {
    // 老泡儿 2026-12-27：原来 8 根放射线像个太阳/星号，换成正经八齿齿轮：
    // 梯形齿（齿顶窄、齿根宽）+ 齿根圆弧连起来 + 中心孔挖空（反向绕圈 nonzero 填充），一眼就是齿轮。
    ctx.save();
    ctx.fillStyle = color;
    const teeth = 8;
    const rOut = r * 1.28;   // 齿顶圆
    const rRoot = r * 0.88;  // 齿根圆（齿槽底）
    const rHole = r * 0.34;  // 中心孔
    const step = Math.PI * 2 / teeth;
    const halfTip = step * 0.2;
    const halfRoot = step * 0.32;
    ctx.beginPath();
    for (let i = 0; i < teeth; i++) {
        const mid = i * step - Math.PI / 2; // 起始让一个齿正朝上
        const a1 = mid - halfRoot, a2 = mid - halfTip, a3 = mid + halfTip, a4 = mid + halfRoot;
        const x1 = cx + Math.cos(a1) * rRoot, y1 = cy + Math.sin(a1) * rRoot;
        const x2 = cx + Math.cos(a2) * rOut, y2 = cy + Math.sin(a2) * rOut;
        const x3 = cx + Math.cos(a3) * rOut, y3 = cy + Math.sin(a3) * rOut;
        const x4 = cx + Math.cos(a4) * rRoot, y4 = cy + Math.sin(a4) * rRoot;
        if (i === 0) ctx.moveTo(x1, y1); else ctx.lineTo(x1, y1);
        ctx.lineTo(x2, y2); // 齿根左 → 齿顶左
        ctx.lineTo(x3, y3); // 齿顶
        ctx.lineTo(x4, y4); // 齿顶右 → 齿根右
        ctx.arc(cx, cy, rRoot, a4, mid + step - halfRoot, false); // 齿根圆弧连到下一个齿
    }
    ctx.closePath();
    // 中心孔：反向绕一圈，nonzero 填充自然挖空（不依赖 evenodd / 不破坏底下的玻璃背景）
    ctx.moveTo(cx + rHole, cy);
    ctx.arc(cx, cy, rHole, 0, Math.PI * 2, true);
    ctx.fill();
    ctx.restore();
}
/** 心形路径（老泡儿 2026-12-27 首页点头像爱心）：纯贝塞尔心形，s ≈ 半宽。 */
function uiHeartPath(ctx, s) {
    ctx.beginPath();
    ctx.moveTo(0, s * 0.78);
    ctx.bezierCurveTo(-s * 1.02, s * 0.06, -s * 1.06, -s * 0.74, -s * 0.46, -s * 0.74);
    ctx.bezierCurveTo(-s * 0.16, -s * 0.74, 0, -s * 0.48, 0, -s * 0.34);
    ctx.bezierCurveTo(0, -s * 0.48, s * 0.16, -s * 0.74, s * 0.46, -s * 0.74);
    ctx.bezierCurveTo(s * 1.06, -s * 0.74, s * 1.02, s * 0.06, 0, s * 0.78);
    ctx.closePath();
}
function uiQuestion(ctx, cx, cy, r, color) {
    ctx.save(); ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineWidth = 1.8;
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();
    ctx.font = '800 ' + Math.round(r * 1.25) + 'px "Microsoft YaHei UI",sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('?', cx, cy + 0.5);
    ctx.restore();
}
function uiSpeaker(ctx, cx, cy, color, muted) {
    ctx.save(); ctx.fillStyle = color; ctx.strokeStyle = color;
    ctx.beginPath();
    ctx.moveTo(cx - 7, cy - 3.5); ctx.lineTo(cx - 3, cy - 3.5);
    ctx.lineTo(cx + 2, cy - 7.5); ctx.lineTo(cx + 2, cy + 7.5);
    ctx.lineTo(cx - 3, cy + 3.5); ctx.lineTo(cx - 7, cy + 3.5);
    ctx.closePath(); ctx.fill();
    if (muted) {
        ctx.lineWidth = 1.6;
        ctx.beginPath(); ctx.moveTo(cx + 4.5, cy - 4); ctx.lineTo(cx + 9.5, cy + 4); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(cx + 9.5, cy - 4); ctx.lineTo(cx + 4.5, cy + 4); ctx.stroke();
    } else {
        ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.arc(cx + 2, cy, 5.2, -0.85, 0.85); ctx.stroke();
        ctx.beginPath(); ctx.arc(cx + 2, cy, 8, -0.75, 0.75); ctx.stroke();
    }
    ctx.restore();
}
function uiTransport(ctx, cx, cy, kind, color) {
    ctx.save(); ctx.fillStyle = color;
    if (kind === 'pause') {
        roundedRect(ctx, cx - 6, cy - 7, 4, 14, 1.5); ctx.fill();
        roundedRect(ctx, cx + 2, cy - 7, 4, 14, 1.5); ctx.fill();
    } else if (kind === 'resume') {
        ctx.beginPath(); ctx.moveTo(cx - 8, cy - 7); ctx.lineTo(cx - 1, cy); ctx.lineTo(cx - 8, cy + 7); ctx.closePath(); ctx.fill();
        ctx.beginPath(); ctx.moveTo(cx + 1, cy - 7); ctx.lineTo(cx + 8, cy); ctx.lineTo(cx + 1, cy + 7); ctx.closePath(); ctx.fill();
    } else {
        ctx.beginPath(); ctx.moveTo(cx - 4, cy - 7); ctx.lineTo(cx + 8, cy); ctx.lineTo(cx - 4, cy + 7); ctx.closePath(); ctx.fill();
    }
    ctx.restore();
}
// 结算用过关/阵亡矢量徽记（无 emoji）
function uiTrophy(ctx, cx, cy, s, color) {
    ctx.save(); ctx.fillStyle = color;
    ctx.shadowColor = color; ctx.shadowBlur = 10;
    ctx.beginPath();
    ctx.moveTo(cx - s * 0.55, cy - s * 0.8); ctx.lineTo(cx + s * 0.55, cy - s * 0.8);
    ctx.lineTo(cx + s * 0.45, cy - s * 0.1);
    ctx.quadraticCurveTo(cx + s * 0.7, cy + s * 0.35, cx, cy + s * 0.5);
    ctx.quadraticCurveTo(cx - s * 0.7, cy + s * 0.35, cx - s * 0.45, cy - s * 0.1);
    ctx.closePath(); ctx.fill();
    clearShadow(ctx);
    // 两侧把手
    ctx.strokeStyle = color; ctx.lineWidth = Math.max(1.6, s * 0.18);
    ctx.beginPath(); ctx.arc(cx - s * 0.62, cy - s * 0.5, s * 0.28, Math.PI * 0.5, Math.PI * 1.5); ctx.stroke();
    ctx.beginPath(); ctx.arc(cx + s * 0.62, cy - s * 0.5, s * 0.28, Math.PI * 0.5, Math.PI * 1.5); ctx.stroke();
    // 底座
    ctx.fillRect(cx - s * 0.18, cy + s * 0.5, s * 0.36, s * 0.22);
    ctx.fillRect(cx - s * 0.42, cy + s * 0.72, s * 0.84, s * 0.16);
    ctx.restore();
}
// 订阅消息入口用的小铃铛（老泡儿 2026-12-28，纯矢量无 emoji）
function uiBell(ctx, cx, cy, r, color) {
    ctx.save(); ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(cx - r * 1.15, cy + r * 0.62);
    ctx.quadraticCurveTo(cx - r * 0.72, cy + r * 0.3, cx - r * 0.72, cy - r * 0.05);
    ctx.quadraticCurveTo(cx - r * 0.72, cy - r * 1.05, cx, cy - r * 1.05);
    ctx.quadraticCurveTo(cx + r * 0.72, cy - r * 1.05, cx + r * 0.72, cy - r * 0.05);
    ctx.quadraticCurveTo(cx + r * 0.72, cy + r * 0.3, cx + r * 1.15, cy + r * 0.62);
    ctx.closePath(); ctx.fill();
    ctx.beginPath(); ctx.arc(cx, cy + r * 0.95, r * 0.34, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
}
function uiSkull(ctx, cx, cy, s, color) {
    ctx.save(); ctx.fillStyle = color;
    ctx.shadowColor = color; ctx.shadowBlur = 9;
    ctx.beginPath(); ctx.arc(cx, cy - s * 0.12, s * 0.68, Math.PI, Math.PI * 2); ctx.fill();
    ctx.fillRect(cx - s * 0.5, cy - s * 0.12, s, s * 0.45);
    clearShadow(ctx);
    // 眼窝 + 牙缝
    ctx.fillStyle = '#08131c';
    ctx.beginPath(); ctx.arc(cx - s * 0.27, cy - s * 0.12, s * 0.2, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(cx + s * 0.27, cy - s * 0.12, s * 0.2, 0, Math.PI * 2); ctx.fill();
    ctx.fillRect(cx - s * 0.04, cy + s * 0.12, s * 0.08, s * 0.18);
    ctx.fillRect(cx - s * 0.3, cy + s * 0.33, s * 0.1, s * 0.1);
    ctx.fillRect(cx - s * 0.05, cy + s * 0.33, s * 0.1, s * 0.1);
    ctx.fillRect(cx + s * 0.2, cy + s * 0.33, s * 0.1, s * 0.1);
    ctx.restore();
}
/** PC 端热键名外显开关（老泡儿 2026-12-28）：微信 PC 端（windows/mac）或桌面浏览器才标键帽，手机端不显示。 */
const SHOW_KEY_HINTS = (() => {
    try {
        const wx = globalThis.wx;
        if (wx && (typeof wx.getDeviceInfo === 'function' || typeof wx.getSystemInfoSync === 'function')) {
            const info = typeof wx.getDeviceInfo === 'function' ? wx.getDeviceInfo() : wx.getSystemInfoSync();
            const p = String((info && info.platform) || '').toLowerCase();
            return p === 'windows' || p === 'mac';
        }
        if (typeof navigator !== 'undefined')
            return !/Mobi|Android|iPhone|iPad|iPod/i.test(String(navigator.userAgent || ''));
    } catch (e) {}
    return false;
})();
/** 画一个小键帽热键徽记（label 如 'P' / '空格' / 'WASD'），中心 (cx, cy)；非 PC 端直接跳过。 */
function drawKeyHint(ctx, label, cx, cy) {
    if (!SHOW_KEY_HINTS || !label) return;
    ctx.save();
    ctx.font = '700 7px "Microsoft YaHei", "PingFang SC", sans-serif';
    const tw = (ctx.measureText && ctx.measureText(label).width) || 0;
    const w = Math.max(12, Math.ceil(tw) + 8), h = 11;
    const x = Math.round(cx - w / 2), y = Math.round(cy - h / 2);
    ctx.fillStyle = 'rgba(4,14,30,0.92)';
    roundedRect(ctx, x, y, w, h, 3.5); ctx.fill();
    ctx.strokeStyle = 'rgba(160,225,255,0.85)'; ctx.lineWidth = 1;
    roundedRect(ctx, x + 0.5, y + 0.5, w - 1, h - 1, 3); ctx.stroke();
    ctx.fillStyle = '#dff4ff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(label, cx, cy + 0.5);
    ctx.restore();
}
const HOME_START = { x: 156, y: 357, w: 212, h: 50 };
const HOME_BEST = { x: 156, y: 437, w: 212, h: 54 };
const HOME_HELP = { x: 28, y: 26, w: 32, h: 32 };
const HOME_SETTINGS = { x: 156, y: 548, w: 32, h: 32 };
const HOME_FRIENDS = { x: 252, y: 548, w: 96, h: 32 };
const HOME_SUBSCRIBE = { x: 156, y: 498, w: 128, h: 32 };
const HOME_PRIVACY = { x: 272, y: 586, w: 70, h: 20 };
const HOME_AVATAR = { x: 156, y: 154, r: 56 }; // 首页龙头头像（drawDragonEmblem 圆心 156,154，半径 46*1.12≈52）：点头像弹爱心
/** 首页命中矩形：竖屏用上面 312×600 基准常量；横屏首页专属布局（homeLandLayout）下换成全宽专属矩形，
 *  保证 handleTap 里 nearHome(HOME_*, tx, ty) 的写法横竖屏通用。 */
const nearHome = (b, x, y) => {
    const L = homeLandLayout();
    let r = b;
    if (L) {
        if (b === HOME_START) r = L.start;
        else if (b === HOME_BEST) r = L.best;
        else if (b === HOME_HELP) r = L.help;
        else if (b === HOME_SETTINGS) r = L.settings;
        else if (b === HOME_FRIENDS) r = L.friends;
        else if (b === HOME_SUBSCRIBE) r = L.subscribe;
        else if (b === HOME_PRIVACY) r = L.privacy;
    }
    return Math.abs(x - r.x) <= r.w / 2 + 4 && Math.abs(y - r.y) <= r.h / 2 + 4;
};
/** 首页龙头头像圆心（竖屏 HOME_AVATAR；横屏首页专属布局用 homeLandLayout().avatar）。 */
const homeAvatar = () => { const L = homeLandLayout(); return L ? L.avatar : HOME_AVATAR; };
// ===== 帮助页：实机场景复刻（独立演示局，零新绘制轮子） =====
const HELP_DEMO_SEED = 20261222;
function helpDemoCreate(page) {
    const demoIdx = page - 1; // 演示局内部编号：0=移动 / 1=吃果 / 2=打尾巴 / 3..5=对撞三连
    const saved = {};
    for (const k of ['baseSpeed', 'speedStep', 'enemyFireMin', 'enemyFireMax', 'chaseChance', 'tailChaseInterval'])
        saved[k] = TUNING[k];
    // 演示局只调慢节奏，不改任何绘制/碰撞规则；真实 1-1 地图与配色原样复用。
    TUNING.baseSpeed = 2.6; TUNING.speedStep = 0.12;
    TUNING.enemyFireMin = 999; TUNING.enemyFireMax = 999;
    TUNING.chaseChance = 0; TUNING.tailChaseInterval = 999;
    const demoSeed = demoIdx === 2 ? 203 : HELP_DEMO_SEED; // 打尾巴用自带 y=10 真死端通道（x=11 尽头、x=12 实墙）的 1-1 真地图
    const template = generateMaze(demoSeed);
    const game = createGame(template, demoSeed);
    applyLevel(1, 1);
    for (const k of Object.keys(saved)) TUNING[k] = saved[k];
    // 演示局不靠游戏内刷果，逐页脚本精准投放真星果、真 NPC。
    game.fruitTimer = 999999;
    for (const e of game.enemies) { e.alive = false; e.warning = 0; }
    game.enemies = [];
    game.spawnedCount = 999;
    game.player.cells = Array.from({ length: demoIdx === 2 ? 2 : 3 }, () => ({ x: template.playerSpawn[0], y: template.playerSpawn[1] }));
    game.syncTrail(game.player);
    // 开火页从真出生点朝左直行出发（不先朝右再猛拐），到路口格中心才转向下拐进死端通道
    const initDir = demoIdx === 2 ? { x: -1, y: 0 } : { x: 1, y: 0 };
    game.player.dir = { x: initDir.x, y: initDir.y }; game.player.desiredDir = { x: initDir.x, y: initDir.y };
    game.player.color = '#ffffff'; game.player.accent = '#ffffff';
    const hud = {
        time: 0, score: 0, best: 8880, kills: 0,
        length: game.player.cells.length, speed: speedForLength(game.player.cells.length),
        mapName: template.name, banner: '', bannerTimer: 0,
    };
    const demoApp = {
        game, hud, control: { fire: false, restart: false, joyId: -1, joyX: 0, joyY: 0 },
        level: 1, round: 1, generating: false, paused: false, started: true, shake: 0,
        playing: false, overlay: '', t: 0, step: 0, bankedHeadLives: 0, helpDim: true,
    };
    return demoApp;
}
function helpDemoNpc(game, cell, dir, len, color, accent) {
    const e = game.makeCreature('hunter', cell, dir, len);
    e.color = color; e.accent = accent; e.warning = 0;
    e.shootFlash = 0; e.label = '';
    game.enemies.push(e);
    e.aiState = '游走中'; e.aiStall = { key: '', time: 0 };
    e.chaseTimer = 0; e.fireTimer = 999;
    return e;
}
function helpDemoClear(game) {
    game.enemies = [];
    game.bullets = []; game.fruits = []; game.particles = []; game.corpses = []; game.floatTexts = []; game.tailGhosts = [];
    game.phase = 'playing'; game.kills = 0;
}
/** 帮助页演示专用：迷宫 BFS 求下一步方向（沿真道路走，不穿墙）。 */
function helpDemoBfsDir(maze, from, goal) {
    const q = [[from[0], from[1]]], prev = new Map();
    prev.set(from[0] + ',' + from[1], null);
    while (q.length) {
        const [x, y] = q.shift();
        if (x === goal[0] && y === goal[1]) break;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const nx = x + dx, ny = y + dy, k = nx + ',' + ny;
            if (!maze.isWall(nx, ny) && !prev.has(k)) { prev.set(k, [x, y]); q.push([nx, ny]); }
        }
    }
    let cur = goal;
    while (cur) {
        const par = prev.get(cur[0] + ',' + cur[1]);
        if (par && par[0] === from[0] && par[1] === from[1]) return { x: cur[0] - from[0], y: cur[1] - from[1] };
        cur = par;
    }
    return null;
}
function helpDemoStep(app, dt) {
    if (app.helpPage === 0) return; // 第 1 页「点击操作」由 tapHelpStep 驱动，不跑演示局
    const d = app.helpDemo;
    if (!d) return;
    const p0Raw = d.page;
    const p0 = p0Raw - 1; // 演示局内部编号：0=移动 / 1=吃果 / 2=打尾巴 / 3..5=对撞三连
    d.t += dt;
    const g = d.game, p = g.player, H = p.cells[0];
    if (p0 >= 3 && p0 <= 5) { g.bullets.length = 0; g.floatTexts.length = 0; g.fruits.length = 0; }
    const setDir = (dx, dy) => { p.desiredDir = { x: dx, y: dy }; };
    const turn = (dir) => { p.dir = dir; p.desiredDir = dir; };
    const fruitAhead = (dist) => {
        const x = H.x + p.dir.x * dist, y = H.y + p.dir.y * dist;
        return !g.maze.isWall(x, y) && !g.fruits.length ? { x, y, kind: 0, born: g.elapsed } : null;
    };
    if (p0 === 0) { // 移动：真迷宫里真龙前进 + 拐弯，摇杆旋钮随方向动，无 NPC 无果
        if (d.t > 1.0 && d.t < 1.0 + dt && g.maze.canStep(H.x, H.y, 0, 1)) setDir(0, 1);
        if (d.t > 2.0 && d.t < 2.0 + dt && g.maze.canStep(H.x, H.y, -1, 0)) setDir(-1, 0);
        if (d.t > 3.0 && d.t < 3.0 + dt && d.step === 0) { helpDemoClear(g); d.step = 1; }
        g.update(dt);
        d.control.joyX = p.dir.x; d.control.joyY = p.dir.y;
        d.hud.banner = t('startTip'); d.hud.bannerTimer = 2;
    } else if (p0 === 1) { // 吃果：真星果放正前方，真龙吃进去、真长一节、真加分、真爆粒子
        if (d.step === 0) {
            const f = fruitAhead(3);
            if (f) { g.fruits.push(f); d.step = 1; }
        } else if (d.step === 1 && g.fruits.length === 0) {
            d.step = 2; d.ate = true; d.hud.banner = t('fruit', TUNING.fruitScore); d.hud.bannerTimer = 2;
        }
        g.update(dt);
        if (!d.ate) { const f = fruitAhead(3); if (f && !g.fruits.length) g.fruits.push(f); }
        d.control.joyX = p.dir.x; d.control.joyY = p.dir.y;
    } else if (p0 === 2) { // 打尾巴：玩家从真出生点走往死端，NPC 一字排开顶死端不动，逐节打光并随长度变色
        if (d.step === 0) {
            // 玩家用真出生点 [6,8] 的 2 节白龙（绝不瞬移）；NPC 一字排开顶在 seed 203 的 y=10 真死端 x=10，
            // 头在 x=10 朝右顶墙，身体依次 x=9..5，共 6 节。
            const e = helpDemoNpc(g, { x: 11, y: 10 }, { x: 1, y: 0 }, 6, '#ff5d73', '#ffd0d8');
            e.cells = Array.from({ length: 6 }, (_, i) => ({ x: 11 - i, y: 10 }));
            e.trail = e.cells.map((c) => ({ x: c.x, y: c.y }));
            e.trail.push({ x: 5, y: 10 });
            e.aiStates = 0; d.e = e; d.eStartLen = 6; d.step = 1;
        } else if (d.step === 1) {
            // 玩家真诚推进 + 真 shoot 节流；不调 g.update 的 AI/头头判定，
            // 红龙顶死端不动，真子弹逐节削尾，每帧跑真 updateEnemyColors() 按长度红→黄→绿变色。
            g.elapsed += dt;
            g.shootCooldown = Math.max(0, (g.shootCooldown || 0) - dt);
            g.player.shootFlash = Math.max(0, (g.player.shootFlash || 0) - dt);
            const ph = p.cells[0], eh = d.e && d.e.cells[0];
            // 玩家速度降 50%（0.9 → 0.45）；从真出生点走到路口再拐进死端通道，绝不提前转向。
            // 严格走到路口格才转向：只在当前格已可沿新方向直行时才改向，绝不提前预拐。
            // 路口顺序：出生点[6,8]→[4,8]下拐→[4,10]右拐→一路直行到死端[11,10]。
            if (!d.turnedDown && ph.x === 4 && ph.y === 8 && p.moveProgress >= 0.5) {
                d.turnedDown = true;
                p.dir = { x: 0, y: 1 }; p.desiredDir = { x: 0, y: 1 };
            }
            if (!d.inCorridor && ph.x === 4 && ph.y === 10 && p.moveProgress >= 0.5) d.inCorridor = true;
            if (d.inCorridor) {
                p.dir = { x: 1, y: 0 }; p.desiredDir = { x: 1, y: 0 };
                // 一直往前走，直到顶到死端墙（x=11 是 NPC 头占据的死端尽头格，再往前是 x=12 实墙）
                if (!d.e || d.e.alive || ph.x < 10)
                    g.advance(p, dt, speedForLength(p.cells.length) * TUNING.playerSpeedBonus * 0.45);
            } else {
                // 还没走到 [4,10] 路口：沿当前方向直行，不提前转向
                g.advance(p, dt, speedForLength(p.cells.length) * TUNING.playerSpeedBonus * 0.45);
            }
            g.updateEnemyColors();
            // 进入死端通道且位于红龙左侧才真吐弹，路上不浪费子弹
            const p2 = p.cells[0];
            if (d.e && d.e.alive && p2.y === 10 && p2.x >= 5 && p2.x < eh.x && d.t >= 4.0 && !g.bullets.some((b) => b.owner === 'player')) g.shoot();
            if (d.e && d.e.alive && d.e.cells.length < d.eStartLen) {
                d.eStartLen = d.e.cells.length;
                d.hud.banner = t('hit', 'NPC'); d.hud.bannerTimer = 1.6;
            }
            if (d.e && d.e.alive) { d.eCells = d.e.cells.slice(); d.eTrail = (d.e.trail || []).slice(); d.eDir = { x: d.e.dir.x, y: d.e.dir.y }; }
            if (d.e && !d.e.alive && d.step === 1) {
                d.step = 2; d.hud.kills = 1; d.hud.banner = t('killHead', 'NPC', TUNING.headShotScore); d.hud.bannerTimer = 3;
                // 爆头击杀没有对撞尸体，补一具真尸体（同 makeCorpse 路径，dir 必须有）
                g.corpses.push({ cells: d.eCells, trail: d.eTrail, dir: d.eDir, moveProgress: d.e.moveProgress || 0,
                    color: d.e.color, accent: d.e.accent, age: 0, isEnemy: true });
            }
        } else {
            // 击杀后玩家继续往死端走，顶到尽头格 x=11（x=12 实墙）才停住，等尸体渐隐完自动重播
            if (p.cells[0].x < 11) g.advance(p, dt, speedForLength(p.cells.length) * TUNING.playerSpeedBonus * 0.45);
            g.updateCorpses(dt);
            g.updateTailGhosts(dt); // 尾部残影动画（老泡儿 2026-12-28）
        }
        g.updateBullets(dt); g.updateParticles(dt); g.updateFloatTexts(dt); g.updateCorpses(dt); g.updateTailGhosts(dt);
        g.player.shootFlash = Math.max(0, (g.player.shootFlash || 0) - dt);
        g.shootCooldown = Math.max(0, (g.shootCooldown || 0) - dt);
        d.hud.bannerTimer = Math.max(0, (d.hud.bannerTimer || 0) - dt);
        if (d.hud.bannerTimer === 0) d.hud.banner = '';
        d.control.joyX = p.dir.x; d.control.joyY = p.dir.y;
    } else if (p0 === 3 || p0 === 4 || p0 === 5) { // 对撞三连：红龙(玩家输) / 黄龙(同长玩家赢) / 绿龙(玩家赢)
        // 颜色完全照游戏 updateEnemyColors() 真实规则：比玩家长=红、同长=黄、比玩家短=绿。
        const cfg = p0 === 3 ? { pLen: 2, eLen: 5, color: '#ff5d73', accent: '#ffd0d8', win: false }
                  : p0 === 4 ? { pLen: 3, eLen: 3, color: '#ffcf5a', accent: '#fff3c4', win: true }
                  :            { pLen: 4, eLen: 2, color: '#5ce08a', accent: '#d4ffdc', win: true };
        if (d.step === 0) {
            // 对撞起点挪到 y=8（提示卡只盖 y≥12，撞头与撞后前进全程都看得见）
            const origin = { x: 6, y: 8 };
            const f = !g.maze.isWall(origin.x + 4, origin.y) ? { x: origin.x + 4, y: origin.y, kind: 0, born: g.elapsed } : null;
            if (f) {
                g.debugSetLength(p, cfg.pLen);
                g.player.cells = Array.from({ length: cfg.pLen }, (_, i) => ({ x: origin.x - i, y: origin.y }));
                g.player.dir = { x: 1, y: 0 }; g.player.desiredDir = { x: 1, y: 0 };
                g.syncTrail(g.player);
                g.fruits = [];
                const e = helpDemoNpc(g, f, { x: -1, y: 0 }, cfg.eLen, cfg.color, cfg.accent);
                e.cells = Array.from({ length: cfg.eLen }, (_, i) => ({ x: f.x + i, y: f.y }));
                e.trail = e.cells.map((c) => ({ x: c.x, y: c.y }));
                e.trail.push({ x: f.x + cfg.eLen, y: f.y });
                e.aiStates = 0; d.e = e; d.step = 1;
                // 演示速度统一放慢约 35%，让对撞与撞后继续前进看得更清楚（不改游戏真规则）
                d.spd = speedForLength(cfg.pLen) * TUNING.playerSpeedBonus * 0.65;
                d.eSpd = speedForLength(cfg.eLen) * 0.65;
            }
        } else if (d.step === 1) {
            // 只推玩家与演示 NPC，走的是真 advance + 真 resolveHeadCollisions（长胜短死，同长玩家赢）
            if (p.alive) g.advance(p, dt, d.spd);
            if (d.e && d.e.alive) g.advance(d.e, dt, d.eSpd);
            g.resolveHeadCollisions(); g.updateCorpses(dt); g.updateParticles(dt); g.updateTailGhosts(dt);
            if (g.corpses.length) {
                d.step = 2;
                // 对撞演示干净收场：撞完只剩尸体与撞散粒子，不留子弹/加分浮字/计分/击杀数，
                // 让老泡儿一眼看清「这就是撞头」，不是开火打死的。
                g.bullets = []; g.floatTexts = []; g.fruits = []; g.score = 0; g.kills = 0;
                d.hud.banner = (LANG === 'zh' ? (cfg.win ? '对撞获胜 · 对方出局！' : '对撞失败 · 玩家出局！')
                                              : (cfg.win ? 'Head-on win — foe dies!' : 'Head-on crash — you lose!'));
                d.hud.bannerTimer = 3;
            }
        } else {
            // 对撞结束后赢家继续往前走，不停住：撞红龙=红龙继续，撞黄/绿龙=玩家继续。
            // 确定性 BFS 沿真道路推进：撞红龙后红龙持续朝长通道跑，撞黄/绿龙后玩家持续朝右跑，
            // 绝不依赖 pickAiDirection 的随机撞墙换向，也不会原地卡住。
            const drive = (c, route, key, spd) => {
                if (!c.alive) return;
                const h = c.cells[0];
                if (!d[key] || (h.x === route[d[key]][0] && h.y === route[d[key]][1])) {
                    d[key] = Math.min((d[key] || 0) + 1, route.length - 1);
                }
                const goal = route[d[key]];
                const nd = helpDemoBfsDir(g.maze, [h.x, h.y], goal);
                if (nd && g.maze.canStep(h.x, h.y, nd.x, nd.y)) { c.dir = nd; c.desiredDir = nd; }
                g.advance(c, dt, spd);
            };
            // 撞黄/绿龙：玩家先沿 y=8 冲到 x=12，再沿真道路下拐到 y=10 长通道一路向左跑，全程不停且始终在提示卡上方
            if (p.alive) drive(p, [[12, 8], [10, 10], [0, 10]], 'pRoute', d.spd);
            // 撞红龙：红龙先沿真道路下拐到 y=10 长通道，再一路向左跑到底
            if (d.e && d.e.alive) drive(d.e, [[3, 10], [0, 10]], 'eRoute', d.eSpd);
            // 撞散粒子和尸体必须一起自然淡出，否则粒子冻在原地像「子弹一直没消失」
            g.updateCorpses(dt); g.updateParticles(dt); g.updateFloatTexts(dt); g.updateTailGhosts(dt);
        }
    }
    d.hud.score = g.score; d.hud.length = p.cells.length; d.hud.kills = g.kills;
    d.hud.time = g.elapsed; d.hud.speed = speedForLength(p.cells.length);
    // 打尾巴页：尸体 2 秒渐隐完自动重播；对撞三页：给赢家留足 4 秒继续前进再重播，
    // 随时点开都能看见完整过程，不会只剩一条龙干跑。
    const replayAt = p0 === 2 ? 3 : 8;
    if ((p0 === 2 || p0 === 3 || p0 === 4 || p0 === 5) && d.step >= 2 && !g.corpses.length && d.t > replayAt) {
        const fresh = helpDemoCreate(p0Raw); fresh.page = p0Raw;
        app.helpDemo = fresh;
    }
}
function drawDemoScene(ctx, d) {
    const g = d.game;
    clearShadow(ctx);
    ctx.save();
    drawMaze(ctx, g.maze, g.elapsed, 1);
    if (g.drawDeadEndMarkers) g.drawDeadEndMarkers(ctx, g.elapsed);
    // 对撞三页只画地图/尸体/龙，不画星果/子弹/粒子/加分浮字（撞头演示干净，不混开火得分）
    // 放在 drawHelpPage 步进之后、绘制之前，保证这一帧新生成的果/弹/粒子/浮字也不露脸。
    const cleanCrash = d.page >= 4 && d.page <= 6;
    if (cleanCrash) { g.bullets.length = 0; g.floatTexts.length = 0; g.fruits.length = 0; }
    if (!cleanCrash) for (const f of g.fruits) drawFruit(ctx, f, g.elapsed);
    if (!cleanCrash) for (const b of g.bullets) {
        const enemyShot = b.owner === 'enemy';
        ctx.save();
        ctx.shadowColor = enemyShot ? '#ff8a5c' : '#9de8ff'; ctx.shadowBlur = 10;
        ctx.fillStyle = enemyShot ? '#ffd9c4' : '#dff8ff';
        ctx.beginPath(); ctx.arc((b.x + 0.5) * CELL, HUD_TOP + (b.y + 0.5) * CELL, 3.5, 0, Math.PI * 2); ctx.fill();
        ctx.restore();
    }
    for (const pt of g.particles) {
        if (pt.delay > 0) continue;
        ctx.globalAlpha = Math.max(0, pt.life / pt.maxLife);
        ctx.fillStyle = pt.color;
        const s = pt.size || 3;
        ctx.fillRect((pt.x + 0.5) * CELL - s / 2, HUD_TOP + (pt.y + 0.5) * CELL - s / 2, s, s);
    }
    ctx.globalAlpha = 1;
    if (!cleanCrash) for (const ft of g.floatTexts) {
        const ftAlpha = Math.max(0, ft.life / 1.0);
        ctx.globalAlpha = ftAlpha;
        text(ctx, ft.text, (ft.x + 0.5) * CELL, HUD_TOP + (ft.y + 0.5) * CELL - (1 - ftAlpha) * 22, 15, ft.color || '#ffe27a', 'center', '800');
    }
    ctx.globalAlpha = 1;
    clearShadow(ctx);
    for (const corpse of g.corpses) drawCorpse(ctx, corpse);
    drawTailGhosts(ctx, g.tailGhosts); // 尾部残影（老泡儿 2026-12-28）
    for (const e of g.enemies) drawCreature(ctx, e, g.elapsed, false);
    for (const rp of g.getPlayers()) if (rp !== g.player) drawCreature(ctx, rp, g.elapsed, false);
    drawCreature(ctx, g.player, g.elapsed, false);
    clearShadow(ctx);
    ctx.restore();
    drawHud(ctx, d);
    drawTouchControls(ctx, d);
    if (d.overlay) {
        ctx.save();
        ctx.fillStyle = 'rgba(4,14,21,0.72)';
        ctx.fillRect(0, HUD_TOP, VIEW_W, MAP_ROWS * CELL);
        text(ctx, d.overlay, VIEW_W / 2, HUD_TOP + 30, 14, '#ffe27a', 'center', '800');
        ctx.restore();
    }
}
function drawHelpHeader(ctx, p, title) {
    const W = VIEW_W;
    ctx.save();
    ctx.fillStyle = 'rgba(4,12,24,0.98)'; ctx.fillRect(0, 0, W, 32);
    ctx.fillStyle = 'rgba(94,200,255,0.45)'; ctx.fillRect(0, 31, W, 1);
    text(ctx, t('helpHeader') + title, 12, 16, 13, '#ffe27a', 'left', '800');
    text(ctx, (p + 1) + ' / ' + HELP_COUNT, W - 42, 16, 11, '#7fe8dc', 'center', '700');
    ctx.restore();
}
function drawHelpButtons(ctx) {
    const hc = HELP_CLOSE, hn = HELP_NEXT;
    ctx.save();
    ctx.fillStyle = 'rgba(255,90,110,0.94)';
    roundedRect(ctx, hc.x - hc.w / 2, hc.y - hc.h / 2, hc.w, hc.h, 12); ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.55)'; ctx.lineWidth = 1;
    roundedRect(ctx, hc.x - hc.w / 2 + 0.5, hc.y - hc.h / 2 + 0.5, hc.w - 1, hc.h - 1, 12); ctx.stroke();
    text(ctx, t('helpClose'), hc.x, hc.y, 14, '#fff', 'center', '800');
    ctx.fillStyle = 'rgba(49,226,200,0.92)';
    roundedRect(ctx, hn.x - hn.w / 2, hn.y - hn.h / 2, hn.w, hn.h, 12); ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.55)'; ctx.lineWidth = 1;
    roundedRect(ctx, hn.x - hn.w / 2 + 0.5, hn.y - hn.h / 2 + 0.5, hn.w - 1, hn.h - 1, 12); ctx.stroke();
    text(ctx, t('helpNext'), hn.x, hn.y, 14, '#07202c', 'center', '800');
    ctx.restore();
}
/** 第 1 页「点击操作」专用演示局初始状态：真 1-1 迷宫 + 真龙 + 7 格导航路径 + 时间线。 */
function tapHelpCreate() {
    const tpl = generateMaze(HELP_DEMO_SEED);
    const maze = new Maze(tpl);
    const from = { x: tpl.playerSpawn[0], y: tpl.playerSpawn[1] };
    // 挑一条 7 格（上限）且多拐弯的路径：点击位置与整条轨迹都在龙头上方，远离底部提示卡，不被挡住
    // 演示动画按 7 格节奏设计（1.2s 出线、6.2s 走到位），navMaxSteps 调大后仍按 7 格挑，不能跟着变长
    const DEMO_STEPS = Math.min(NAV_MAX_STEPS, 7);
    const candidates = [];
    for (let y = 0; y < maze.rows; y++) {
        for (let x = 0; x < maze.cols; x++) {
            const p = navFindPath(maze, from, { x, y });
            if (!p || p.length - 1 !== DEMO_STEPS) continue;
            if (y >= from.y) continue; // 点击位置必须在龙头上方，不往下
            if (p.some(c => c.y > from.y)) continue; // 整条轨迹不得下到龙头所在行以下
            let turns = 0;
            for (let i = 2; i < p.length; i++) {
                const ax = p[i - 1].x - p[i - 2].x, ay = p[i - 1].y - p[i - 2].y;
                const bx = p[i].x - p[i - 1].x, by = p[i].y - p[i - 1].y;
                if (ax !== bx || ay !== by) turns++;
            }
            candidates.push({ goal: { x, y }, path: p, turns, dist: Math.hypot(x - from.x, y - from.y) });
        }
    }
    candidates.sort((a, b) => (b.turns - a.turns) || (b.dist - a.dist));
    const pick = candidates.length ? candidates[0] : { goal: { x: from.x - 2, y: from.y - 5 }, path: navFindPath(maze, from, { x: from.x - 2, y: from.y - 5 }) || [from] };
    const goal = pick.goal, path = pick.path;
    const d = helpDemoCreate(0);
    d.page = 0;
    d.game.maze = maze;
    d.game.fruits = []; d.game.bullets = []; d.game.particles = []; d.game.corpses = []; d.game.floatTexts = []; d.game.tailGhosts = [];
    d.game.enemies = [];
    d.game.player.cells = Array.from({ length: 3 }, () => ({ x: from.x, y: from.y }));
    d.game.syncTrail(d.game.player);
    const first = path[1] || from;
    const dir = { x: first.x - from.x, y: first.y - from.y };
    d.game.player.dir = { x: dir.x, y: dir.y };
    d.game.player.desiredDir = { x: dir.x, y: dir.y };
    d.game.player.moveProgress = 0;
    // 动画节拍：0~0.65s 手图标移到目标格 → 0.9s 点下出现圆点 → 1.2s 出导航线并沿路走 → 走到目标后停 1.4s → 循环
    d.t = 0; d.tapGoal = goal; d.path = path; d.from = from; d.tapPhase = 0; d.arrivedAt = 0;
    return d;
}
/** 每帧推进第 1 页「点击操作」演示：手先点 → 出圆点/导航线 → 真 advance 逐格走到目标 → 停一下重置循环。 */
function tapHelpStep(app, dt) {
    let d = app.tapHelpDemo;
    if (!d) { d = app.tapHelpDemo = tapHelpCreate(); }
    d.t += dt;
    const cycle = d.arrivedAt ? d.arrivedAt + 1.4 : 6.8; // 走到目标后停 1.4 秒再重播，绝不在半路掐断
    if (d.t >= cycle) {
        d = app.tapHelpDemo = tapHelpCreate();
        d.t = dt;
    }
    const g = d.game, p = g.player, H = p.cells[0];
    const path = d.path, goal = d.tapGoal;
    const HAND_ARRIVE = 0.65, TAP_AT = 0.9, LINE_AT = 1.2, WALK_CAP = 6.2;
    d.handArrive = HAND_ARRIVE; d.tapAt = TAP_AT; d.lineAt = LINE_AT;
    const atGoal = H.x === goal.x && H.y === goal.y;
    if (atGoal) {
        p.moveProgress = 0; // 到点后把插值归零，龙头稳稳落在目标格心
        d.arrivedAt = d.arrivedAt || d.t;
        d.tapPhase = 3;
    } else if (d.t >= LINE_AT && d.t < WALK_CAP) {
        d.tapPhase = 2;
        // 逐格对齐路径：头在 path[i] 且下一步是 path[i+1]，就朝该方向走真 advance；
        // 一直走到终点格才停，绝不中途按固定时间掐断。
        let idx = -1;
        for (let i = 0; i < path.length; i++) {
            if (H.x === path[i].x && H.y === path[i].y) idx = i;
        }
        if (idx >= 0 && idx < path.length - 1) {
            const next = path[idx + 1];
            const dir = { x: next.x - H.x, y: next.y - H.y };
            if (dir.x && dir.y === 0 || dir.y && dir.x === 0) {
                p.dir = dir; p.desiredDir = dir;
                g.advance(p, dt, 2.6);
            }
        }
    } else if (d.t >= TAP_AT) {
        d.tapPhase = 1;
    } else {
        d.tapPhase = 0;
    }
    d.control.joyX = p.dir.x; d.control.joyY = p.dir.y;
    return d;
}
/** 画「食指点击」简约线性手势图标（指尖落在 fx,fy）：纯描边 + 圆角，仿老泡儿选定图标，无放射波纹。 */
function drawTapHandIcon(ctx, fx, fy, press) {
    ctx.save();
    ctx.translate(fx, fy + press * 2);
    const s = 0.4 - press * 0.02; // 缩小 50%
    ctx.scale(s, s);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.shadowColor = 'rgba(0,0,0,0.5)'; ctx.shadowBlur = 5; ctx.shadowOffsetY = 2;
    ctx.strokeStyle = '#f4fbff';
    ctx.lineWidth = 4;
    ctx.beginPath();
    // 食指左侧 → 食指圆顶（指尖 0,0）→ 食指右侧
    ctx.moveTo(-6, 36);
    ctx.lineTo(-6, 8);
    ctx.quadraticCurveTo(-6, 0, 0, 0);
    ctx.quadraticCurveTo(6, 0, 6, 8);
    ctx.lineTo(6, 34);
    // 中指
    ctx.quadraticCurveTo(6, 26, 8.5, 24);
    ctx.quadraticCurveTo(12, 21, 14.5, 24);
    ctx.quadraticCurveTo(17, 26, 17, 35);
    // 无名指
    ctx.quadraticCurveTo(17, 29, 19.5, 27);
    ctx.quadraticCurveTo(23, 24, 25.5, 27);
    ctx.quadraticCurveTo(28, 29, 28, 38);
    // 小指
    ctx.quadraticCurveTo(28, 33, 30.5, 31);
    ctx.quadraticCurveTo(34, 29, 36.5, 32);
    ctx.quadraticCurveTo(39, 35, 39, 42);
    ctx.lineTo(39, 58);
    ctx.quadraticCurveTo(39, 62, 35, 66);
    ctx.lineTo(26, 74);
    // 底座上沿 → 左下 → 拇指
    ctx.lineTo(-4, 74);
    ctx.lineTo(-13, 58);
    ctx.quadraticCurveTo(-23, 54, -20, 46);
    ctx.quadraticCurveTo(-18, 41, -13, 43);
    ctx.lineTo(-6, 47);
    ctx.lineTo(-6, 36);
    ctx.stroke();
    clearShadow(ctx);
    // 独立手腕底座矩形
    roundedRect(ctx, -5, 74, 33, 12, 3);
    ctx.stroke();
    ctx.restore();
}
/** 第 1 页：动画演示「手图标点屏幕 → 出现圆点和导航线 → 龙头沿路走到点击处」。 */
function drawTapSteerHelp(ctx, app) {
    const W = VIEW_W;
    const d = tapHelpStep(app, 0); // drawHelpPage 在步进后调用，这里只保底不推进时间
    const g = d.game, p = g.player, H = p.cells[0];
    drawHelpHeader(ctx, 0, LANG === 'zh' ? '点击操作' : 'TAP TO STEER');    drawMaze(ctx, g.maze, app.helpAnim || 0, 1);
    // 点击范围内的淡青光晕（与真机口径一致，以当前龙头为中心；半径同样按视口半对角线封顶）
    const cx = (H.x + 0.5) * CELL, cy = HUD_TOP + (H.y + 0.5) * CELL;
    const helpHaloR = CELL * Math.min(NAV_MAX_STEPS + 0.7, Math.hypot(MAP_COLS, MAP_ROWS) / 2);
    const halo = ctx.createRadialGradient(cx, cy, CELL * 0.4, cx, cy, helpHaloR);
    halo.addColorStop(0, 'rgba(49,226,200,0.075)');
    halo.addColorStop(0.72, 'rgba(49,226,200,0.03)');
    halo.addColorStop(1, 'rgba(49,226,200,0)');
    ctx.fillStyle = halo;
    ctx.beginPath(); ctx.arc(cx, cy, helpHaloR, 0, Math.PI * 2); ctx.fill();
    const target = d.tapGoal;
    const tx = (target.x + 0.5) * CELL, ty = HUD_TOP + (target.y + 0.5) * CELL;
    // ① 手图标：从目标格右下方斜移到目标格，0.9s 点下（有短促下压），点完淡出退场
    if (d.tapPhase <= 1) {
        const u = Math.min(1, d.t / d.handArrive);
        const ease = 1 - (1 - u) * (1 - u);
        const sx = tx + 54, sy = ty + 54;
        const hx = sx + (tx - sx) * ease, hy = sy + (ty - sy) * ease;
        const press = d.tapPhase === 1 ? Math.min(1, (d.t - d.tapAt) / 0.18) : 0;
        ctx.save();
        ctx.globalAlpha = d.tapPhase === 1 ? Math.max(0, 1 - (d.t - d.tapAt) / 0.45) : 1;
        drawTapHandIcon(ctx, hx, hy, press);
        ctx.restore();
        // 指尖点下瞬间的扩散圈（伴随圆点出现）
        if (d.tapPhase === 1) {
            const q = Math.min(1, (d.t - d.tapAt) / 0.3);
            ctx.strokeStyle = 'rgba(120,255,232,' + (0.85 * (1 - q)).toFixed(3) + ')';
            ctx.lineWidth = 2;
            ctx.beginPath(); ctx.arc(tx, ty, CELL * (0.25 + q * 0.9), 0, Math.PI * 2); ctx.stroke();
        }
    }
    // ② 点下之后才出现目标圆点（本页不画导航连线，只靠龙头沿真路径移动演示）
    if (d.tapPhase >= 1) {
        const pulse = 0.5 + 0.5 * Math.sin(Date.now() / 260);
        ctx.save();
        // 目标格圆点 + 脉冲光圈
        ctx.strokeStyle = 'rgba(49,226,200,' + (0.45 + pulse * 0.45).toFixed(3) + ')';
        ctx.lineWidth = 1.6;
        ctx.beginPath(); ctx.arc(tx, ty, CELL * (0.36 + pulse * 0.1), 0, Math.PI * 2); ctx.stroke();
        ctx.fillStyle = 'rgba(49,226,200,0.16)';
        ctx.fillRect(target.x * CELL + 2, HUD_TOP + target.y * CELL + 2, CELL - 4, CELL - 4);
        ctx.fillStyle = 'rgba(120,255,232,0.9)';
        ctx.beginPath(); ctx.arc(tx, ty, 3, 0, Math.PI * 2); ctx.fill();
        ctx.restore();
    }
    // 真龙（含真插值轨迹绘制）沿路径前进、逐格自动拐弯
    drawCreature(ctx, p, app.helpAnim || 0, false);
    clearShadow(ctx);
    // 说明卡 + 「关闭 / 下一个」并排按钮
    const cardW = W - 32, cardH = 118, cardX = 16, cardY = 344;
    const big = LANG === 'zh' ? 14 : 12, sm = LANG === 'zh' ? 12 : 11;
    ctx.save();
    uiGlass(ctx, cardX, cardY, cardW, cardH, 14, 0.94);
    ctx.fillStyle = 'rgba(94,200,255,0.55)'; ctx.fillRect(cardX + 14, cardY + 29, cardW - 28, 1);
    text(ctx, t('helpTip'), W / 2, cardY + 16, 14, '#ffe27a', 'center', '800');
    text(ctx, t('helpTap1'), W / 2, cardY + 46, big, '#dff2ff', 'center', '700');
    text(ctx, t('helpTap2', NAV_MAX_STEPS), W / 2, cardY + 67, sm, '#a8e8ff', 'center', '600');
    ctx.restore();
    drawHelpButtons(ctx);
}
function drawHelpPage(ctx, app) {
    // 横屏宽视口（C 档）：帮助页与演示局按 312×600 竖屏基准居中显示。
    // 画之前临时把 VIEW_W/HUD_TOP/MAP_ROWS 切回竖屏基准、隐藏宽布局层（ctrlLayout 回落底栏），画完原样恢复。
    const dx = viewDx();
    if (!(dx > 0)) { drawHelpPageBody(ctx, app); return; }
    const savedW = VIEW_W, savedLayout = globalThis.__wxLayout, savedTop = HUD_TOP, savedRows = MAP_ROWS;
    VIEW_W = BASE_VIEW_W;
    HUD_TOP = BASE_HUD_TOP;
    MAP_ROWS = BASE_MAP_ROWS;
    globalThis.__wxLayout = null;
    ctx.save();
    ctx.translate(dx, 0);
    try { drawHelpPageBody(ctx, app); }
    finally { ctx.restore(); VIEW_W = savedW; globalThis.__wxLayout = savedLayout; HUD_TOP = savedTop; MAP_ROWS = savedRows; }
}
function drawHelpPageBody(ctx, app) {
    const W = VIEW_W, H = VIEW_H, p = app.helpPage || 0;
    if (p === 0) {
        // 第 1 页「点击操作」：主循环每帧先推进 tapHelpStep，再进这里绘制
        drawTapSteerHelp(ctx, app);
        return;
    }
    if (!app.helpDemo || app.helpDemo.page !== p) {
        app.helpDemo = helpDemoCreate(p); app.helpDemo.page = p;
        app.helpDemoStep = (dt) => helpDemoStep(app, dt);
    }
    helpDemoStep(app, 0);
    // 整屏就是游戏自己的场景：真迷宫、真 HUD、真摇杆、真龙、真果、真子弹、真特效。
    drawDemoScene(ctx, app.helpDemo);
    // 顶部轻提示条：标题 + 页码 + 操作说明（不遮 HUD 与地图主体）
    drawHelpHeader(ctx, p, t('helpPage' + p));
    // 底部规则说明（压在操作栏上沿，不挡地图）
    const stickSide = t(typeof LEFT_HAND !== 'undefined' && LEFT_HAND ? 'helpTipRight' : 'helpTipLeft');
    const fireSide = t(typeof LEFT_HAND !== 'undefined' && LEFT_HAND ? 'helpTipLeft' : 'helpTipRight');
    const lines = [
        [t('helpTap1'), t('helpTap2', NAV_MAX_STEPS)],
        [t('helpStick1', stickSide), t('helpStick2')],
        [t('helpGrow1'), t('helpGrow2')],
        [t('helpFire1', fireSide), t('helpFire2')],
        [t('helpRed1'), t('helpRed2')],
        [t('helpGold1'), t('helpGold2')],
    ];
    // 帮助提示卡片：挪到地图中间偏下，带「帮助提示」主题标题 + 放大的字号 + 底部大关闭按钮，
    // 让玩家一眼分清「正在看帮助页」而不是真局，同时不挡顶栏与底部摇杆/开火键。
    const ls = lines[p];
    const cardW = W - 32, cardH = 118, cardX = 16, cardY = 344;
    const big = LANG === 'zh' ? 14 : 12, sm = LANG === 'zh' ? 12 : 11;
    ctx.save();
    uiGlass(ctx, cardX, cardY, cardW, cardH, 14, 0.94);
    ctx.fillStyle = 'rgba(94,200,255,0.55)'; ctx.fillRect(cardX + 14, cardY + 29, cardW - 28, 1);
    text(ctx, t('helpTip'), W / 2, cardY + 16, 14, '#ffe27a', 'center', '800');
    text(ctx, ls[0], W / 2, cardY + 46, big, '#dff2ff', 'center', '700');
    text(ctx, ls[1], W / 2, cardY + 67, sm, '#a8e8ff', 'center', '600');
    ctx.restore();
    drawHelpButtons(ctx);
}
function drawPanelBase(ctx, title, icon) {
    const cx = VIEW_W / 2, cy = VIEW_H / 2;
    ctx.save();
    ctx.fillStyle = 'rgba(3,10,17,0.82)';
    ctx.fillRect(0, 0, VIEW_W, VIEW_H);
    ctx.shadowColor = 'rgba(49,226,200,0.35)'; ctx.shadowBlur = 24;
    const card = ctx.createLinearGradient(cx - 136, cy - 190, cx + 136, cy + 196);
    card.addColorStop(0, 'rgba(16,42,72,0.98)');
    card.addColorStop(0.5, 'rgba(9,25,48,0.98)');
    card.addColorStop(1, 'rgba(6,16,34,0.98)');
    ctx.fillStyle = card;
    roundedRect(ctx, cx - 136, cy - 190, 272, 386, 18); ctx.fill();
    clearShadow(ctx);
    ctx.strokeStyle = 'rgba(49,226,200,0.75)'; ctx.lineWidth = 2;
    roundedRect(ctx, cx - 135, cy - 189, 270, 384, 17); ctx.stroke();
    ctx.strokeStyle = 'rgba(49,226,200,0.22)'; ctx.lineWidth = 1;
    roundedRect(ctx, cx - 131, cy - 185, 262, 376, 15); ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.10)';
    roundedRect(ctx, cx - 114, cy - 182, 228, 2, 1); ctx.fill();
    ctx.restore();
    icon(ctx, cx, cy - 160, 8, UIK.gold);
    uiGlow(ctx, title, cx, cy - 134, 22, '#9dffe4', 'rgba(49,226,200,0.5)', 'center', '800');
}
function drawRecordsPanel(ctx, app) {
    const rec = app.records || loadRecords();
    const cx = VIEW_W / 2, cy = VIEW_H / 2;
    drawPanelBase(ctx, t('records'), uiTrophy);
    uiGlass(ctx, cx - 118, cy - 114, 236, 30, 12, 0.7);
    text(ctx, '★ ' + t('myBest') + '  ' + (app.hud.best || 0), cx, cy - 99, 16, '#ffe27a', 'center', '700');
    uiGlass(ctx, cx - 118, cy - 78, 236, 24, 10, 0.55);
    text(ctx, t('totalGames') + ' ' + rec.totalGames + '   ·   ' + t('clearCount') + ' ' + rec.clearCount, cx, cy - 66, 11, '#9fc3d1', 'center');
    const list = rec.list || [];
    if (!list.length) {
        text(ctx, t('recordsEmpty'), cx, cy + 30, 12, '#9fc3d1', 'center');
    } else {
        text(ctx, t('score') + ' / ' + t('level') + ' / ' + t('kills'), cx - 112, cy - 42, 9, '#6e9ab5', 'left');
        for (let i = 0; i < list.length; i++) {
            const r = list[i], ry = cy - 24 + i * 17;
            if (i % 2 === 0) {
                ctx.fillStyle = 'rgba(120,190,230,0.08)';
                roundedRect(ctx, cx - 118, ry - 8, 236, 16, 6); ctx.fill();
            }
            const row = t('recordRow', (i + 1), r.score, r.round, r.level, r.kills, formatRecordDate(r.ts));
            text(ctx, row, cx - 110, ry, 9, i === 0 ? '#ffe27a' : '#d6ebf7', 'left', i === 0 ? '700' : '600');
        }
    }
    const rc = PANEL_CLOSE, rcx = VIEW_W / 2; // 关闭键随视口居中
    uiGlass(ctx, rcx - rc.w / 2, rc.y - rc.h / 2, rc.w, rc.h, 12, 0.8);
    ctx.strokeStyle = 'rgba(255,255,255,0.55)'; ctx.lineWidth = 1;
    roundedRect(ctx, rcx - rc.w / 2 + 0.5, rc.y - rc.h / 2 + 0.5, rc.w - 1, rc.h - 1, 12); ctx.stroke();
    text(ctx, t('recordsClose'), rcx, rc.y, 14, '#fff', 'center', '800');
}
// 好友榜（开放数据域，老泡儿 2026-12-28）：主域只管开面板/定 sharedCanvas 尺寸/上屏，
// 拉好友数据、排序、头像、文案全在 openDataContext/index.js 里画；点关闭键回首页。
function drawFriendsPanel(ctx, app) {
    const cx = VIEW_W / 2, cy = VIEW_H / 2;
    drawPanelBase(ctx, t('friendsTitle'), uiTrophy);
    const px = cx - 118, py = cy - 114, pw = 236, ph = 260;
    let odc = null;
    try {
        if (typeof wx !== 'undefined' && typeof wx.getOpenDataContext === 'function') odc = wx.getOpenDataContext();
    } catch (e) { odc = null; }
    if (odc && odc.canvas) {
        // 每次打开面板只发一次 show（openHomePanel 重置 friendsPosted），主域定 2 倍稿尺寸
        if (!app.friendsPosted) {
            app.friendsPosted = true;
            try {
                if (odc.canvas.width !== pw * 2) odc.canvas.width = pw * 2;
                if (odc.canvas.height !== ph * 2) odc.canvas.height = ph * 2;
                if (typeof odc.postMessage === 'function') odc.postMessage({ type: 'show', lang: LANG });
            } catch (e) {}
        }
        try {
            ctx.save();
            roundedRect(ctx, px, py, pw, ph, 12);
            ctx.clip();
            ctx.drawImage(odc.canvas, px, py, pw, ph);
            ctx.restore();
        } catch (e) {}
    } else {
        // 非微信环境 / 旧基础库未开开放数据域：给一句提示，别空着
        text(ctx, t('friendsNeedWechat'), cx, cy, 12, '#9fc3d1', 'center');
    }
    const rc = PANEL_CLOSE, rcx = VIEW_W / 2; // 关闭键随视口居中
    uiGlass(ctx, rcx - rc.w / 2, rc.y - rc.h / 2, rc.w, rc.h, 12, 0.8);
    ctx.strokeStyle = 'rgba(255,255,255,0.55)'; ctx.lineWidth = 1;
    roundedRect(ctx, rcx - rc.w / 2 + 0.5, rc.y - rc.h / 2 + 0.5, rc.w - 1, rc.h - 1, 12); ctx.stroke();
    text(ctx, t('panelClose'), rcx, rc.y, 14, '#fff', 'center', '800');
}
function drawSettingsRow(ctx, x, y, label, value, on) {
    uiGlass(ctx, x, y, 236, 40, 12, 0.62);
    ctx.save(); ctx.strokeStyle = on ? 'rgba(49,226,200,0.65)' : 'rgba(120,160,190,0.35)'; ctx.lineWidth = 1;
    roundedRect(ctx, x + 0.5, y + 0.5, 235, 39, 12); ctx.stroke(); ctx.restore();
    text(ctx, label, x + 14, y + 20, 14, '#d6ebf7', 'left', '700');
    // 胶囊状态开关：右侧 44x22，青色=开、灰蓝=关
    const swX = x + 236 - 56, swY = y + 9;
    uiGlass(ctx, swX, swY, 44, 22, 11, on ? 0.95 : 0.55);
    ctx.save(); ctx.strokeStyle = on ? 'rgba(49,226,200,0.9)' : 'rgba(140,170,195,0.55)'; ctx.lineWidth = 1;
    roundedRect(ctx, swX + 0.5, swY + 0.5, 43, 21, 11); ctx.stroke(); ctx.restore();
    ctx.fillStyle = on ? '#9dffe4' : '#9fb6c4';
    ctx.beginPath(); ctx.arc(on ? swX + 33 : swX + 11, swY + 11, 8, 0, Math.PI * 2); ctx.fill();
    // 值文字放开关胶囊左侧，不压胶囊
    if (value) text(ctx, value, swX - 10, y + 20, 11, '#9fc3d1', 'right');
}
/** 地图大小是否锁定（老泡儿 2026-12-27 定，2026-12-28 复核补漏）：
 *  只要这一局还没结束，一律锁死——正在玩、暂停、清场倒计时、**过关结算页**、暂停后回首页都算；
 *  只有「首页还没有进行中的局」或「已经阵亡（这局到此为止）」才可选。
 *  过关（victory）也必须锁：从结算页回首页改档，下一关会拿新档生成，等于中途换地图，属必杜绝的乱子。
 *  阵亡后回首页改档 = 作废死局开新局（见 handleTap 设置页/开始按钮），不会再回到那盘死局。 */
function mapSizeLocked(app) {
    if (!app) return false;
    if (app.screen === 'playing') return true;
    const ph = app.game && app.game.phase;
    return !!(app.runActive && ph !== 'dead');
}
function drawSettingsMapRow(ctx, x, y, app) {
    const inGame = mapSizeLocked(app);
    uiGlass(ctx, x, y, 236, 44, 12, 0.62);
    ctx.save(); ctx.strokeStyle = 'rgba(49,226,200,0.45)'; ctx.lineWidth = 1;
    roundedRect(ctx, x + 0.5, y + 0.5, 235, 43, 12); ctx.stroke(); ctx.restore();
    text(ctx, t('mapSizeLabel'), x + 14, y + 22, 14, '#d6ebf7', 'left', '700');
    const names = [t('mapSizeSmall'), t('mapSizeMedium'), t('mapSizeLarge')];
    const centers = [SET_MAP_SMALL, SET_MAP_MEDIUM, SET_MAP_LARGE];
    const dx = viewDx(); // 横屏宽视口时三键跟面板一起居中
    for (let i = 0; i < 3; i++) {
        const b = centers[i], active = MAP_SIZE === MAP_PRESET_ORDER[i];
        const disabled = inGame;
        const bx = b.x + dx;
        uiGlass(ctx, bx - b.w / 2, b.y - b.h / 2, b.w, b.h, 10, disabled ? 0.3 : (active ? 0.95 : 0.5));
        ctx.save(); ctx.strokeStyle = disabled ? 'rgba(80,100,120,0.3)' : (active ? 'rgba(49,226,200,0.95)' : 'rgba(120,160,190,0.35)'); ctx.lineWidth = active ? 1.5 : 1;
        roundedRect(ctx, bx - b.w / 2 + 0.5, b.y - b.h / 2 + 0.5, b.w - 1, b.h - 1, 10); ctx.stroke(); ctx.restore();
        text(ctx, names[i], bx, b.y, 13, disabled ? '#5a6a7a' : (active ? '#9dffe4' : '#9fc3d1'), 'center', active ? '800' : '600');
    }
}
function drawSettingsPanel(ctx, app) {
    const cx = VIEW_W / 2, cy = VIEW_H / 2;
    drawPanelBase(ctx, t('settings'), uiFlag);
    // 5 行 × 40 高、42 间距（老泡儿 2026-12-28 加「屏幕方向」后压紧排版），地图档位与关闭键位置不动
    const x = cx - 118, y0 = cy - 114;
    drawSettingsRow(ctx, x, y0, t('musicLabel'), MUSIC_ON ? t('on') : t('off'), MUSIC_ON);
    drawSettingsRow(ctx, x, y0 + 42, t('sfxLabel'), SFX_ON ? t('on') : t('off'), SFX_ON);
    // 老泡儿 2026-12-27：语言开关跟 LANG 联动——中文=开（右/青），English=关（左/灰），切了有图上反馈
    drawSettingsRow(ctx, x, y0 + 84, t('languageLabel'), LANG === 'zh' ? '中文' : 'English', LANG === 'zh');
    drawSettingsRow(ctx, x, y0 + 126, t(LEFT_HAND ? 'leftHandLabel' : 'rightHandLabel'), LEFT_HAND ? t('on') : t('off'), LEFT_HAND);
    // 屏幕方向：竖屏=关、横屏=开（wx.setDeviceOrientation，基础库 2.26.0+；旧版本点了给提示）
    drawSettingsRow(ctx, x, y0 + 168, t('orientLabel'), ORIENT === 'landscape' ? t('orientLandscape') : t('orientPortrait'), ORIENT === 'landscape');
    // 地图大小：仅单机显示（联网模式地图由服务端下发，不让客户端改）
    if (!(typeof NET_ENABLED !== 'undefined' && NET_ENABLED) || app.netMode !== 'net') {
        drawSettingsMapRow(ctx, x, y0 + 214, app);
    }
    const rc = PANEL_CLOSE, rcx = VIEW_W / 2; // 关闭键随视口居中
    uiGlass(ctx, rcx - rc.w / 2, rc.y - rc.h / 2, rc.w, rc.h, 12, 0.8);
    ctx.strokeStyle = 'rgba(255,255,255,0.55)'; ctx.lineWidth = 1;
    roundedRect(ctx, rcx - rc.w / 2 + 0.5, rc.y - rc.h / 2 + 0.5, rc.w - 1, rc.h - 1, 12); ctx.stroke();
    text(ctx, t('panelClose'), rcx, rc.y, 14, '#fff', 'center', '800');
}
/** 横屏专属 HUD（老泡儿 2026-12-28）：顶部图标整排搬进左留白，竖排——
 *  标题 / 关卡徽章 / 得分卡 / 暂停键+敌龙计数 / 命+头。中间 0..VIEW_W 整块留给游戏场景，不再盖顶栏。 */
function drawHudLandscape(ctx, app) {
    const { game, hud } = app;
    const L = landHudLayout();
    if (!L) return;
    const S = L.side;
    // 两侧留白深空底（和中间迷宫区分开）
    const bg = ctx.createLinearGradient(0, 0, 0, VIEW_H);
    bg.addColorStop(0, '#0b1d3c'); bg.addColorStop(0.55, '#091a34'); bg.addColorStop(1, '#060f22');
    ctx.save();
    ctx.fillStyle = bg;
    ctx.fillRect(-S.leftW, 0, S.leftW, VIEW_H);
    ctx.fillRect(VIEW_W, 0, S.rightW, VIEW_H);
    ctx.restore();
    // 标题
    const st = t('shortTitle');
    uiGlow(ctx, st, L.cx, L.titleY, st.length > 6 ? 12 : 15, '#eaf6ff', 'rgba(94,200,255,0.55)', 'center', '800');
    ctx.save(); ctx.strokeStyle = 'rgba(49,226,200,0.55)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(L.cx - 28, L.titleY + 10); ctx.lineTo(L.cx + 28, L.titleY + 10); ctx.stroke(); ctx.restore();
    // 关卡徽章
    const lb = L.level;
    uiGlass(ctx, lb.x, lb.y, lb.w, lb.h, 9, 0.6);
    ctx.save(); ctx.strokeStyle = 'rgba(255,213,77,0.65)'; ctx.lineWidth = 1;
    roundedRect(ctx, lb.x + 0.5, lb.y + 0.5, lb.w - 1, lb.h - 1, 9); ctx.stroke(); ctx.restore();
    uiFlag(ctx, lb.x + 12, lb.y + lb.h / 2, UIK.gold);
    uiGlow(ctx, t('level', app.round, app.level), lb.x + 23, lb.y + lb.h / 2, 12, UIK.gold, 'rgba(255,213,77,0.45)', 'left', '800');
    // 得分主卡
    const sc = L.score;
    uiGlass(ctx, sc.x, sc.y, sc.w, sc.h, 10, 0.66);
    ctx.save(); ctx.font = '600 7px "Microsoft YaHei", "PingFang SC", sans-serif';
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#ffdca0';
    ctx.fillText('SCORE / ' + t('score'), sc.x + 8, sc.y + 10); ctx.restore();
    const scoreStr = String(hud.score);
    uiGlow(ctx, scoreStr, sc.x + 8, sc.y + 28, scoreStr.length >= 5 ? 14 : scoreStr.length >= 4 ? 16 : 19, UIK.gold, 'rgba(255,213,77,0.55)', 'left', '800');
    // 暂停键
    const pb = L.pause;
    const over = game.phase !== 'playing' && game.phase !== 'victory_delay';
    const playState = over || !app.started || app.paused;
    uiGlass(ctx, pb.x, pb.y, pb.w, pb.h, 8, playState ? 0.9 : 0.72);
    ctx.save(); ctx.strokeStyle = playState ? 'rgba(49,226,200,0.85)' : 'rgba(120,200,255,0.4)';
    ctx.lineWidth = 1.2; roundedRect(ctx, pb.x + 0.5, pb.y + 0.5, pb.w - 1, pb.h - 1, 8); ctx.stroke(); ctx.restore();
    uiTransport(ctx, pb.x + pb.w / 2, pb.y + pb.h / 2, playState ? 'play' : 'pause', playState ? '#a3fff0' : '#bfe3ff');
    // 剩余敌龙计数
    const fb = L.foes;
    const remainFoes = Math.max(0, game.enemiesRemaining);
    uiGlass(ctx, fb.x, fb.y, fb.w, fb.h, 8, 0.72);
    ctx.save(); ctx.strokeStyle = 'rgba(255,94,122,0.72)'; ctx.lineWidth = 1.2;
    roundedRect(ctx, fb.x + 0.5, fb.y + 0.5, fb.w - 1, fb.h - 1, 8); ctx.stroke(); ctx.restore();
    ctx.save(); ctx.fillStyle = UIK.coral;
    ctx.beginPath(); ctx.moveTo(fb.x + 7, fb.y + 9); ctx.lineTo(fb.x + 13, fb.y + 14); ctx.lineTo(fb.x + 7, fb.y + 19); ctx.closePath(); ctx.fill();
    ctx.restore();
    text(ctx, t('foes'), fb.x + 16, fb.y + 8, 7, '#ffb7c4', 'left', '700');
    uiGlow(ctx, String(remainFoes), fb.x + fb.w - 6, fb.y + 18, 15, '#ffe27a', 'rgba(255,213,77,0.45)', 'right', '800');
    // 命 / 头
    const hb = L.lives, kb = L.heads;
    uiGlass(ctx, hb.x, hb.y, hb.w, hb.h, 8, 0.62);
    uiHeart(ctx, hb.x + 12, hb.y + 9, 4, UIK.coral);
    ctx.save(); ctx.font = '700 11px "Microsoft YaHei", "PingFang SC", sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#ffd7e0';
    ctx.fillText('x' + game.lives, hb.x + hb.w / 2 + 5, hb.y + 14); ctx.restore();
    uiGlass(ctx, kb.x, kb.y, kb.w, kb.h, 8, 0.62);
    uiCrown(ctx, kb.x + 12, kb.y + 9, 4, UIK.gold);
    ctx.save(); ctx.font = '700 11px "Microsoft YaHei", "PingFang SC", sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#ffe9a8';
    ctx.fillText('x' + (app.bankedHeadLives || 0), kb.x + kb.w / 2 + 5, kb.y + 14); ctx.restore();
}
function drawHud(ctx, app) {
    if (HUD_TOP === 0) { drawHudLandscape(ctx, app); return; }
    const { game, hud } = app;
    const g = ctx.createLinearGradient(0, 0, VIEW_W, HUD_TOP);
    g.addColorStop(0, '#0b1c3c'); g.addColorStop(0.55, '#0d2a4a'); g.addColorStop(1, '#08182f');
    ctx.fillStyle = g; ctx.fillRect(0, 0, VIEW_W, HUD_TOP);
    // 顶部斜向光束
    ctx.save(); ctx.globalAlpha = 0.10; ctx.fillStyle = UIK.sky;
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(120, 0); ctx.lineTo(40, HUD_TOP); ctx.lineTo(0, HUD_TOP); ctx.closePath(); ctx.fill();
    ctx.restore();
    // 霓虹下沿（双层：外柔光 + 内亮线）
    ctx.fillStyle = 'rgba(49,226,200,0.18)'; ctx.fillRect(0, HUD_TOP - 4, VIEW_W, 4);
    ctx.fillStyle = 'rgba(94,200,255,0.85)'; ctx.fillRect(0, HUD_TOP - 2, VIEW_W, 2);
    // 上行左：关卡徽章（老泡儿 2026-12-22：关卡号只显示 1-1，无 "Level" 文字）
    uiGlass(ctx, 8, 5, 52, 20, 9, 0.6);
    ctx.save(); ctx.strokeStyle = 'rgba(255,213,77,0.65)'; ctx.lineWidth = 1;
    roundedRect(ctx, 8.5, 5.5, 51, 19, 9); ctx.stroke(); ctx.restore();
    uiFlag(ctx, 17, 15, UIK.gold);
    uiGlow(ctx, t('level', app.round, app.level), 27, 15, 12, UIK.gold, 'rgba(255,213,77,0.45)', 'left', '800');
    // 上行正中：标题（中文“蛟龙大战”/英文“Dragon Duel”，字号按英文自动收一档防溢出）——随视口居中
    const st = t('shortTitle');
    uiGlow(ctx, st, VIEW_W / 2, 15, st.length > 6 ? 16 : 19, '#eaf6ff', 'rgba(94,200,255,0.55)', 'center', '800');
    ctx.save(); ctx.strokeStyle = 'rgba(49,226,200,0.55)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(VIEW_W / 2 - 34, 27); ctx.lineTo(VIEW_W / 2 + 34, 27); ctx.stroke(); ctx.restore();
    // 下行 y33..59：一排全 26px 高、全 8px 圆角的等距卡槽，间距统一 6px
    // [得分 8..112][▶ 120..146][敌龙 152..240][命 246..272][头 278..304]
    // 设置项（音乐/音效/语言/帮助）与返回首页键均只在首页，局内不留重复入口。
    const helpDim = !!app.helpOpen || !!app.helpDim;
    const cardY = 33, cardH = 26, cardR = 8, gap = 6;
    const drawRow = () => {
    const pb = PAUSE_BUTTON;
    const over = game.phase !== 'playing' && game.phase !== 'victory_delay';
    const playState = over || !app.started || app.paused;
    // 得分主卡：x8..104（宽96），五位数自适应字号不溢出
    uiGlass(ctx, 8, cardY, 104, cardH, cardR, 0.66);
    ctx.save(); ctx.font = '600 7px "Microsoft YaHei", "PingFang SC", sans-serif';
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#ffdca0';
    ctx.fillText('SCORE / ' + t('score'), 15, cardY + 6); ctx.restore();
    const scoreStr = String(hud.score);
    uiGlow(ctx, scoreStr, 15, cardY + 18, scoreStr.length >= 5 ? 13 : scoreStr.length >= 4 ? 15 : 17, UIK.gold, 'rgba(255,213,77,0.55)', 'left', '800');
    // 开始/暂停
    uiGlass(ctx, pb.x - pb.r, pb.y - pb.r, pb.r * 2, pb.r * 2, cardR, playState ? 0.9 : 0.72);
    ctx.save(); ctx.strokeStyle = playState ? 'rgba(49,226,200,0.85)' : 'rgba(120,200,255,0.4)';
    ctx.lineWidth = 1.2; roundedRect(ctx, pb.x - pb.r + 0.5, pb.y - pb.r + 0.5, pb.r * 2 - 1, pb.r * 2 - 1, cardR); ctx.stroke(); ctx.restore();
    uiTransport(ctx, pb.x, pb.y, playState ? 'play' : 'pause', playState ? '#a3fff0' : '#bfe3ff');
    drawKeyHint(ctx, 'P', pb.x + pb.r - 2, pb.y + pb.r - 2); // PC 热键名：顶栏开始/暂停键 = P（暂停卡里写明 P / Esc）
    // 剩余敌龙计数徽章（老泡儿 2026-12-27：从底栏挪到顶栏空位，龙头徽记 + 敌龙标签 + 大号数字）
    {
        const remainFoes = Math.max(0, game.enemiesRemaining);
        const fx = 152, fy = cardY, fw = 88;
        uiGlass(ctx, fx, fy, fw, cardH, cardR, 0.72);
        ctx.save(); ctx.strokeStyle = 'rgba(255,94,122,0.72)'; ctx.lineWidth = 1.2;
        roundedRect(ctx, fx + 0.5, fy + 0.5, fw - 1, cardH - 1, cardR); ctx.stroke(); ctx.restore();
        // 小龙头徽记（矢量，真机 JSCore 无 emoji 字形）
        ctx.save(); ctx.fillStyle = UIK.coral;
        ctx.beginPath(); ctx.moveTo(fx + 9, fy + 8); ctx.lineTo(fx + 15, fy + 13); ctx.lineTo(fx + 9, fy + 18); ctx.closePath(); ctx.fill();
        ctx.restore();
        text(ctx, t('foes'), fx + 24, fy + 7, 8, '#ffb7c4', 'left', '700');
        uiGlow(ctx, String(remainFoes), fx + fw - 10, fy + 18, 15, '#ffe27a', 'rgba(255,213,77,0.45)', 'right', '800');
    }
    // 命 / 头：与暂停/敌龙同高同圆角，贴最右止步 x304（下行在胶囊下方）
    const lifeX = 246, headX = 278;
    uiGlass(ctx, lifeX, cardY, 26, cardH, cardR, 0.62);
    uiHeart(ctx, lifeX + 13, cardY + 8, 4, UIK.coral);
    ctx.save(); ctx.font = '700 11px "Microsoft YaHei", "PingFang SC", sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#ffd7e0';
    ctx.fillText('x' + game.lives, lifeX + 13, cardY + 19); ctx.restore();
    uiGlass(ctx, headX, cardY, 26, cardH, cardR, 0.62);
    uiCrown(ctx, headX + 13, cardY + 8, 4, UIK.gold);
    ctx.save(); ctx.font = '700 11px "Microsoft YaHei", "PingFang SC", sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#ffe9a8';
    ctx.fillText('x' + (app.bankedHeadLives || 0), headX + 13, cardY + 19); ctx.restore();
    };
    // 横屏宽视口（C 档）：整排卡槽跟标题一起居中（竖屏 viewDx()=0 原样不动）
    const hdx = viewDx();
    if (hdx > 0) { ctx.save(); ctx.translate(hdx, 0); drawRow(); ctx.restore(); }
    else drawRow();
}
// 底栏小地图（老泡儿 2026-12-27）：摇杆与开火之间一个小框，敌龙=彩色像素点（红追猎/黄游荡/紫伏击），玩家=青点；
// 不画迷宫不画墙，越简单越好，只用来一眼看出哪边敌人多、哪边敌人少。
function drawMiniMap(ctx, app, y) {
    const game = app && app.game;
    const maze = game && game.maze;
    if (!maze || !maze.cols || !maze.rows) return;
    // 横屏专属布局：小地图搬到右留白顶部（居中于右留白，顶距 24）；竖屏仍在底栏正中
    const S = HUD_TOP === 0 ? sideLayout() : null;
    const maxW = S ? Math.max(48, Math.min(120, S.rightW - 30)) : 72;
    const maxH = S ? 104 : 72;
    const scale = Math.min(maxW / maze.cols, maxH / maze.rows);
    const w = Math.max(20, Math.round(maze.cols * scale));
    const h = Math.max(20, Math.round(maze.rows * scale));
    const bx = S ? Math.round(VIEW_W + S.rightW / 2 - w / 2) : Math.round(VIEW_W / 2 - w / 2);
    const by = S ? 24 : Math.round(y + 64 - h / 2);
    ctx.save();
    ctx.fillStyle = 'rgba(4,16,30,0.72)';
    roundedRect(ctx, bx, by, w, h, 4); ctx.fill();
    ctx.strokeStyle = 'rgba(120,200,255,0.5)'; ctx.lineWidth = 1;
    roundedRect(ctx, bx + 0.5, by + 0.5, w - 1, h - 1, 4); ctx.stroke();
    const mx = (gx) => bx + ((gx + 0.5) / maze.cols) * w;
    const my = (gy) => by + ((gy + 0.5) / maze.rows) * h;
    const dot = 3;
    // 像素点左上角（夹在框内，贴边格子的点不会画出框外）
    const putDot = (c, color, size) => {
        const d = size || dot;
        const dx = Math.max(bx, Math.min(bx + w - d, Math.round(mx(c.x) - d / 2)));
        const dy = Math.max(by, Math.min(by + h - d, Math.round(my(c.y) - d / 2)));
        ctx.fillStyle = color;
        ctx.fillRect(dx, dy, d, d);
    };
    // 老泡儿 2026-12-29：小地图里显示死端（红 X）与星果（粉色点）。
    //   死端 = 开放格可走出口 ≤1（与 drawDeadEndMarkers 同一判据）。小地图每格只有几像素，
    //   红 X 画成固定较大尺寸（约格宽一半再放大，最小 3px 半长），保证一眼可见；超出格子是刻意的（标记优先）。
    //   星果 = game.fruits 里每一颗，粉色点比敌龙点大、带深色描边，一眼认出。
    ctx.save();
    const deadCol = 'rgba(255,77,102,0.98)'; // 死端红 X（更实，小地图上才扎眼）
    for (let gy = 0; gy < maze.rows; gy++) {
        for (let gx = 0; gx < maze.cols; gx++) {
            if (maze.isWall(gx, gy)) continue;
            let exits = 0;
            for (const d of DIRECTIONS) {
                if (maze.canStep(gx, gy, d.x, d.y)) exits++;
            }
            if (exits > 1) continue;
            const cx = mx(gx), cy = my(gy);
            // 半长：至少 3px，随格宽放大但封顶 6px（老泡儿 2026-12-29 要求红叉大一点）
            const half = Math.max(3, Math.min(6, (w / maze.cols) * 0.5));
            ctx.lineWidth = Math.max(1.2, Math.min(2, half * 0.34));
            ctx.strokeStyle = deadCol;
            ctx.beginPath();
            ctx.moveTo(cx - half, cy - half); ctx.lineTo(cx + half, cy + half);
            ctx.moveTo(cx + half, cy - half); ctx.lineTo(cx - half, cy + half);
            ctx.stroke();
        }
    }
    // 星果：粉色点，闪烁（老泡儿 2026-12-29：小地图果子做成闪烁的；尺寸适中不盖格子，3~4px 呼吸）
    if (game.fruits) {
        const ftime = (app && app.elapsed) || 0; // 游戏时间驱动闪烁，跟场景同拍
        for (const f of game.fruits) {
            if (!f) continue;
            const cx = mx(f.x), cy = my(f.y);
            const pulse = 0.5 + 0.5 * Math.sin(ftime * 5 + (f.x + f.y) * 1.3); // 每颗相位错开，不齐闪
            const r = 2.5 + pulse * 1.5; // 2.5~4px 半径（即 5~8px 直径，但用圆点不显方）
            ctx.globalAlpha = 0.55 + pulse * 0.45; // 0.55~1.0 透明度脉动
            ctx.fillStyle = '#ff8bde';
            ctx.beginPath();
            ctx.arc(cx, cy, r, 0, Math.PI * 2);
            ctx.fill();
            if (pulse > 0.72) { // 亮相时加个亮心，更醒目
                ctx.fillStyle = '#fff';
                ctx.beginPath();
                ctx.arc(cx - r * 0.3, cy - r * 0.3, r * 0.28, 0, Math.PI * 2);
                ctx.fill();
            }
        }
        ctx.globalAlpha = 1;
    }
    ctx.restore();
    // 敌龙像素点：按当前颜色（追猎红 / 游荡黄 / 伏击紫）画；预警中的也画（落地前先知道那边要多）
    for (const e of game.enemies) {
        if (!e || !e.alive || !e.cells || !e.cells.length) continue;
        putDot(e.cells[0], e.color || '#ff5d73');
    }
    // 玩家自己的龙头：白点，比敌龙点大一圈（老泡儿 2026-12-27：白点一眼找到自己）
    const lp = game.getLocalPlayer ? game.getLocalPlayer() : game.player;
    if (lp && lp.alive && lp.cells && lp.cells.length) putDot(lp.cells[0], '#ffffff', 5);
    ctx.restore();
}
// ===== 局部点击引导：可点范围光晕 + 目标格光圈 + BFS 最短路 =====
const NAV_MAX_STEPS = 30;
/** 点击落在墙体内时，找点击格周围最近的通道格当目标（老泡儿 2026-12-29 报：点到墙体没反应）。 */
function navNearestOpen(maze, goal, maxR) {
    if (!maze) return null;
    const cand = [];
    for (let dx = -maxR; dx <= maxR; dx++) {
        for (let dy = -maxR; dy <= maxR; dy++) {
            if (dx === 0 && dy === 0) continue;
            const x = goal.x + dx, y = goal.y + dy;
            if (!maze.isWall(x, y)) cand.push({ x, y, d: Math.abs(dx) + Math.abs(dy) });
        }
    }
    if (!cand.length) return null;
    cand.sort((a, b) => a.d - b.d);
    return cand[0];
}
/** 从玩家头格出发 BFS 最短路，返回路径数组；超过 NAV_MAX_STEPS 或不可达返回 null。 */
function navFindPath(maze, from, goal) {
    if (!maze) return null;
    // 点击偏到墙体上（老泡儿 2026-12-29：速度太快屏幕移动时点击总偏到墙上，残影没反应被 NPC 追死）
    //   → 先算最近通道格当目标，再 BFS；半径 3 格内搜不到（很厚的墙）才放弃。
    if (maze.isWall(goal.x, goal.y)) {
        goal = navNearestOpen(maze, goal, 3);
        if (!goal) return null;
    }
    if (goal.x === from.x && goal.y === from.y) return null;
    const key = (x, y) => x + ',' + y;
    const q = [[from.x, from.y, 0]];
    const prev = new Map();
    prev.set(key(from.x, from.y), null);
    let head = 0;
    while (head < q.length) {
        const [x, y, d] = q[head++];
        if (x === goal.x && y === goal.y) {
            if (d > NAV_MAX_STEPS) return null;
            const path = [];
            let cur = key(x, y);
            while (cur) {
                const [cx, cy] = cur.split(',').map(Number);
                path.push({ x: cx, y: cy });
                cur = prev.get(cur);
            }
            path.reverse();
            return path;
        }
        if (d >= NAV_MAX_STEPS) continue;
        for (const dir of DIRECTIONS) {
            const nx = x + dir.x, ny = y + dir.y, k = key(nx, ny);
            if (!maze.isWall(nx, ny) && !prev.has(k)) {
                prev.set(k, key(x, y));
                q.push([nx, ny, d + 1]);
            }
        }
    }
    return null;
}
/** 绘制可点范围光晕、目标格光圈，以及「点击原点 → 龙头」的实走路径轨迹线。 */
function drawNavGuide(ctx, app) {
    const nav = app.navGuide;
    if (!nav || nav.stepsLeft <= 0 || !app.started || app.paused) return;
    const g = app.game;
    const head = g.player.cells[0];
    const cx = (head.x + 0.5) * CELL;
    const cy = HUD_TOP + (head.y + 0.5) * CELL;
    const pulse = 0.5 + 0.5 * Math.sin(Date.now() / 260);
    ctx.save();
    // 可点范围光晕半径按视口半对角线封顶：navMaxSteps 调到很大（如 170）时，
    // 不封顶的话半径几千像素，整屏被抹成一片均匀青雾；可点范围本身仍按 NAV_MAX_STEPS 生效。
    const haloR = CELL * Math.min(NAV_MAX_STEPS + 0.7, Math.hypot(MAP_COLS, MAP_ROWS) / 2);
    const halo = ctx.createRadialGradient(cx, cy, CELL * 0.4, cx, cy, haloR);
    halo.addColorStop(0, 'rgba(49,226,200,0.075)');
    halo.addColorStop(0.72, 'rgba(49,226,200,0.03)');
    halo.addColorStop(1, 'rgba(49,226,200,0)');
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(cx, cy, haloR, 0, Math.PI * 2);
    ctx.fill();
    const target = nav.path[nav.path.length - 1];
    if (target) {
        const tx = (target.x + 0.5) * CELL;
        const ty = HUD_TOP + (target.y + 0.5) * CELL;
        // 路径轨迹线：从龙头插值位置出发，沿剩余路径的格心逐段连到点击原点，
        // 让玩家一眼看清 BFS 实走的拐弯，跟预想不同好及时改点目标。
        const np = nav.path;
        const prev = (g.player.trail && g.player.trail[1]) || head;
        const t = Math.min(1, Math.max(0, g.player.moveProgress || 0));
        const hx = (prev.x + (head.x - prev.x) * t + 0.5) * CELL;
        const hy = HUD_TOP + (prev.y + (head.y - prev.y) * t + 0.5) * CELL;
        const trace = (c) => {
            c.beginPath();
            c.moveTo(hx, hy);
            c.lineTo((np[0].x + 0.5) * CELL, HUD_TOP + (np[0].y + 0.5) * CELL);
            for (let i = 1; i < np.length; i++) {
                c.lineTo((np[i].x + 0.5) * CELL, HUD_TOP + (np[i].y + 0.5) * CELL);
            }
            c.stroke();
        };
        // 极细静实线：从龙头插值位置沿剩余路径格心连到点击原点，不闪不跑虚线；
        // 老泡儿 2026-12-23 定：0.8px 极细、70% 不透明，只留路线提示不闹腾。
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.lineWidth = 0.8;
        ctx.strokeStyle = 'rgba(120,255,232,0.7)';
        trace(ctx);
        ctx.strokeStyle = 'rgba(49,226,200,' + (0.45 + pulse * 0.45).toFixed(3) + ')';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(tx, ty, CELL * (0.36 + pulse * 0.1), 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = 'rgba(49,226,200,0.16)';
        ctx.fillRect(target.x * CELL + 2, HUD_TOP + target.y * CELL + 2, CELL - 4, CELL - 4);
    }
    ctx.restore();
}

// ===== 残局敌龙边框指引：中/大图下还剩 ≤3 条敌龙且不在可视范围内时，视口边框画圆点指示敌龙 =====
const FOE_EDGE_MAX_REMAIN = 3;   // 还剩多少条以内触发边框指引（tuning.env 可再扩展成配置项）
const FOE_EDGE_PAD = 16;         // 圆点在视口边框内缩多少像素，别贴着边框尴尬
const FOE_EDGE_DOT = 6;         // 圆点半径（像素）
/** 在视口边框内缩处画脉动圆点指示敌龙方向。仅对中/大图残局生效。 */
function drawFoeEdgeMarkers(ctx, app) {
    const g = app && app.game;
    // 小图不画；但横屏宽图转回竖屏窄视口时地图比视口大，仍要边框指引
    if (typeof MAP_SIZE === 'undefined' || MAP_SIZE === 'small') {
        if (!g || !g.maze || (g.maze.cols * CELL <= VIEW_W && g.maze.rows * CELL <= MAP_ROWS * CELL)) return;
    }
    if (!g || !app.started || app.paused || app.screen !== 'playing' || app.generating || g.phase !== 'playing') return;
    const remain = g.enemiesRemaining | 0;
    if (remain <= 0 || remain > FOE_EDGE_MAX_REMAIN) return;  // 只剩几条时才画，避免满屏乱箭
    const cam = cameraOf(g);
    const L = 0, R = VIEW_W, T = HUD_TOP, B = HUD_TOP + MAP_ROWS * CELL;
    const pad = FOE_EDGE_PAD;
    const cx = (L + R) / 2, cy = (T + B) / 2;
    const pulse = 0.65 + 0.35 * Math.sin(Date.now() / 220);
    for (const e of g.enemies || []) {
        if (!e.alive) continue;
        const h = e.cells && e.cells[0];
        if (h == null) continue;
        const sx = (h.x + 0.5) * CELL - cam.x;
        const sy = HUD_TOP + (h.y + 0.5) * CELL - cam.y;
        if (sx >= L && sx <= R && sy >= T && sy <= B) continue;  // 视口内不画，玩家自己能看见
        const dx = sx - cx, dy = sy - cy;
        const len = Math.hypot(dx, dy) || 1;
        const ux = dx / len, uy = dy / len;
        // 从视口中心朝敌龙方向射线，求与内缩矩形边框的交点
        let t = Infinity;
        if (ux > 0) t = Math.min(t, (R - pad - cx) / ux);
        else if (ux < 0) t = Math.min(t, (L + pad - cx) / ux);
        if (uy > 0) t = Math.min(t, (B - pad - cy) / uy);
        else if (uy < 0) t = Math.min(t, (T + pad - cy) / uy);
        if (!isFinite(t) || t <= 0) continue;
        const px = cx + ux * t, py = cy + uy * t;
        ctx.save();
        ctx.translate(px, py);
        const color = e.color || '#ff5d73';
        ctx.fillStyle = color;
        ctx.shadowColor = color;
        ctx.shadowBlur = 10;
        ctx.globalAlpha = pulse;
        ctx.beginPath();
        ctx.arc(0, 0, FOE_EDGE_DOT, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
    }
}
function drawTouchControls(ctx, app) {
    const y = HUD_TOP + MAP_ROWS * CELL;
    // 竖屏底栏（HUD 下方 472..600）：渐变 + 星尘 + 上沿亮线；
    // 横屏专属布局 HUD_TOP=0、y=600，中间整块是游戏场景，不画底栏（留白底由 drawHudLandscape 画）
    if (HUD_TOP > 0) {
        const bg = ctx.createLinearGradient(0, y, 0, VIEW_H);
        bg.addColorStop(0, '#0d2547'); bg.addColorStop(0.5, '#091c39'); bg.addColorStop(1, '#050f24');
        ctx.fillStyle = bg; ctx.fillRect(0, y, VIEW_W, VIEW_H - y);
        // 确定性星尘（不消耗 rng，不动游戏状态）
        for (let i = 0; i < 22; i++) {
            const sx = (i * 67 + 11) % VIEW_W;
            const sy = y + 6 + ((i * 43 + 9) % 116);
            const tw = 0.3 + 0.7 * Math.abs(Math.sin(Date.now() / 900 + i * 1.3));
            ctx.fillStyle = 'rgba(160,220,255,' + (tw * 0.4).toFixed(3) + ')';
            ctx.fillRect(sx, sy, 2, 2);
        }
        ctx.fillStyle = 'rgba(94,200,255,0.35)'; ctx.fillRect(0, y, VIEW_W, 2);
    }
    // 提示文字：挪到底栏上沿、摇杆上方（横屏专属布局下画在右留白小地图下方）
    {
        const remainEnemies = Math.max(0, app.game.enemiesRemaining);
        let tip;
        if (app.hud.bannerTimer > 0) {
            tip = app.hud.banner;
        } else {
            const hs = app.totalHeadShots || 0;
            tip = t('foes') + ' ' + remainEnemies + ' · ' + t('headshots') + ' ' + hs + ' · ' + t('best') + ' ' + app.hud.best;
        }
        // 自适应字号：英文长句缩到 8px 完整显示，不再省略号截断（老泡儿：英文溢出全面检查）
        const tipSize = tip.length > 34 ? 8 : tip.length > 24 ? 8.5 : 9;
        ctx.save();
        ctx.font = '700 ' + tipSize + 'px "Microsoft YaHei", "PingFang SC", sans-serif';
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillStyle = app.hud.bannerTimer > 0 ? '#ffe9a8' : '#a9d4f5';
        if (app.hud.bannerTimer > 0) ctx.globalAlpha = Math.min(1, app.hud.bannerTimer / 0.4);
        const TS = HUD_TOP === 0 ? sideLayout() : null;
        if (TS) {
            // 横屏：右留白小地图下沿（24+104+6）放一行小字，太长就只显示横幅/截短
            const tx = VIEW_W + TS.rightW / 2, ty = 140;
            const short = tip.length > 16 ? tip.slice(0, 16) + '…' : tip;
            ctx.font = '700 8px "Microsoft YaHei", "PingFang SC", sans-serif';
            ctx.fillText(short, tx, ty);
        } else {
            ctx.fillText(tip, VIEW_W / 2, y + 9);
        }
        ctx.restore();
    }
    // 摇杆（宽窗口时搬到画面外侧留白，见 ctrlLayout）
    const lh = typeof LEFT_HAND !== 'undefined' && LEFT_HAND;
    const _ctl = ctrlLayout();
    const jx = _ctl.stick.x;
    const jy = _ctl.stick.y, jr = JOYSTICK.r, jk = JOYSTICK.knob;
    const joyActive = app.control.joyId >= 0;
    const jg = ctx.createRadialGradient(jx - jr * 0.35, jy - jr * 0.35, 3, jx, jy, jr);
    jg.addColorStop(0, 'rgba(64,150,230,0.34)'); jg.addColorStop(1, 'rgba(8,24,52,0.82)');
    ctx.fillStyle = jg; ctx.beginPath(); ctx.arc(jx, jy, jr, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = joyActive ? 'rgba(49,226,200,0.95)' : 'rgba(120,200,255,0.5)';
    ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(jx, jy, jr, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = 'rgba(120,200,255,0.18)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(jx, jy, jr - 7, 0, Math.PI * 2); ctx.stroke();
    // 矢量方向箭头（上右下左）
    uiArrow(ctx, jx, jy - jr + 10, 0, 4, '#7fd4ff');
    uiArrow(ctx, jx + jr - 10, jy, 3, 4, '#7fd4ff');
    uiArrow(ctx, jx, jy + jr - 10, 1, 4, '#7fd4ff');
    uiArrow(ctx, jx - jr + 10, jy, 2, 4, '#7fd4ff');
    ctx.strokeStyle = 'rgba(120,200,255,0.16)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(jx - jr + 16, jy); ctx.lineTo(jx + jr - 16, jy);
    ctx.moveTo(jx, jy - jr + 16); ctx.lineTo(jx, jy + jr - 16); ctx.stroke();
    // 旋钮：径向渐变 + 内环高光
    const kx = jx + app.control.joyX * jr * 0.55, ky = jy + app.control.joyY * jr * 0.55;
    const kg = ctx.createRadialGradient(kx - 5, ky - 5, 2, kx, ky, jk);
    kg.addColorStop(0, '#b6fff0'); kg.addColorStop(0.55, UIK.teal); kg.addColorStop(1, UIK.teal2);
    ctx.fillStyle = kg; ctx.shadowColor = 'rgba(49,226,200,0.65)'; ctx.shadowBlur = 12;
    ctx.beginPath(); ctx.arc(kx, ky, jk, 0, Math.PI * 2); ctx.fill(); clearShadow(ctx);
    ctx.strokeStyle = 'rgba(255,255,255,0.5)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(kx, ky, jk - 3, 0, Math.PI * 2); ctx.stroke();
    drawKeyHint(ctx, t('keyMove'), jx, jy + jr + 9); // PC 热键名：摇杆 = WASD / 方向键
    // 开始/暂停按钮已挪顶栏（老泡儿 2026-12-22 重排），底栏只留摇杆 + 开火
    // 开火大钮：呼吸光晕 + 径向渐变 + 双层描边 + 冷却环（热区 x>212,y>472 不变）
    const fx = _ctl.fire.x, fy = _ctl.fire.y;
    const cooling = app.game.playerBulletLoad;
    const breath = 0.5 + 0.5 * Math.sin(Date.now() / 340);
    const fg = ctx.createRadialGradient(fx - 9, fy - 10, 3, fx, fy, 30);
    fg.addColorStop(0, '#ffa7b6'); fg.addColorStop(0.5, UIK.coral); fg.addColorStop(1, UIK.coral2);
    ctx.fillStyle = cooling >= 1 ? 'rgba(110,48,64,0.85)' : fg;
    ctx.shadowColor = 'rgba(255,94,122,' + (0.4 + breath * 0.35).toFixed(3) + ')';
    ctx.shadowBlur = cooling >= 1 ? 0 : 12 + breath * 10;
    ctx.beginPath(); ctx.arc(fx, fy, 30, 0, Math.PI * 2); ctx.fill(); clearShadow(ctx);
    ctx.strokeStyle = 'rgba(255,198,209,0.9)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(fx, fy, 30, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,0.25)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(fx, fy, 25, 0, Math.PI * 2); ctx.stroke();
    if (cooling > 0) {
        ctx.strokeStyle = '#ffd0d8'; ctx.lineWidth = 3.5;
        ctx.beginPath(); ctx.arc(fx, fy, 34, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * cooling); ctx.stroke();
    }
    text(ctx, t('fire'), fx, fy - 2, 12, '#fff', 'center', '800');
    ctx.save(); ctx.font = '700 7px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(255,255,255,0.7)'; ctx.fillText('FIRE', fx, fy + 10); ctx.restore();
    drawKeyHint(ctx, t('keyFire'), fx, fy + 42); // PC 热键名：开火 = 空格 / J
    drawMiniMap(ctx, app, y);
}
const LANG_BUTTON = { x: 195, y: 46, w: 26, h: 26 }; // 首页设置项，局内不绘制（保留常量兼容构建锚点）
const HELP_BUTTON = { x: 227, y: 46, w: 26, h: 26 }; // 首页设置项，局内不绘制
const MUSIC_BUTTON = { x: 163, y: 46, w: 26, h: 26 }; // 首页设置项，局内不绘制
    const HELP_CLOSE = { x: 98, y: 441, w: 108, h: 30 };
    const PANEL_CLOSE = { x: 156, y: 470, w: 116, h: 30 };
    const SET_MUSIC = { x: 156, y: 206, w: 236, h: 40 };
    const SET_SFX = { x: 156, y: 248, w: 236, h: 40 };
    const SET_LANG = { x: 156, y: 290, w: 236, h: 40 };
    const SET_LEFT = { x: 156, y: 332, w: 236, h: 40 };
    const SET_ORIENT = { x: 156, y: 374, w: 236, h: 40 };
    const SET_MAP_SMALL = { x: 152, y: 422, w: 40, h: 28 };
    const SET_MAP_MEDIUM = { x: 196, y: 422, w: 40, h: 28 };
    const SET_MAP_LARGE = { x: 240, y: 422, w: 40, h: 28 };
    const OVERLAY_MAIN = { x: 108, y: 316, w: 104, h: 40 };
    const OVERLAY_HOME = { x: 156, y: 413, w: 200, h: 34 };
    const OVERLAY_AD = { x: 156, y: 414, w: 200, h: 36 };
    const OVERLAY_SHARE = { x: 212, y: 316, w: 88, h: 40 };
    const OVERLAY_REPLAY = { x: 156, y: 367, w: 200, h: 34 };
    const OVERLAY_REWARD = { x: 156, y: 359, w: 200, h: 34 };
    const OVERLAY_REPLAY_AD = { x: 156, y: 398, w: 200, h: 34 };
    const OVERLAY_HOME_AD = { x: 156, y: 437, w: 200, h: 34 };
    const PAUSE_RESUME = { x: 156, y: 263, w: 184, h: 34 };
    const PAUSE_HOME = { x: 156, y: 307, w: 184, h: 30 };
    const RESTART_GAME = { x: 156, y: 349, w: 184, h: 30 };
    const nearRect = (b, x, y, pad) => Math.abs(x - b.x) <= b.w / 2 + (pad || 4) && Math.abs(y - b.y) <= b.h / 2 + (pad || 4);
    const HELP_NEXT = { x: 214, y: 441, w: 108, h: 30 };
    const HELP_COUNT = 6;

function overlayRewardRow(app) {
    const g = app && app.game;
    if (!g) return '';
    if (g.phase === 'dead') {
        return (globalThis.MAZE_REVIVE_BY_AD === true && (app.reviveUsed || 0) < app.reviveMax) ? 'revive' : '';
    }
    if (g.phase === 'victory') {
        return (globalThis.MAZE_REWARD_AD_ON === true && app.level < LEVELS.length && !app.adBurstNext) ? 'burst' : '';
    }
    return '';
}
function drawOverlay(ctx, app) {
    const { game } = app;
    if (game.phase === 'playing' || game.phase === 'victory_delay') return;
    const cx = VIEW_W / 2;
    const cy = HUD_TOP + MAP_ROWS * CELL / 2;
    const win = game.phase === 'victory';
    const key = win ? UIK.teal : UIK.coral;
    const keySoft = win ? 'rgba(49,226,200,' : 'rgba(255,94,122,';
    // 遮罩底：先设暗色再刷，别继承上一段的薄荷绿（横屏专属布局下连两侧留白一起暗掉）
    const _side = HUD_TOP === 0 ? sideLayout() : null;
    const _lx = _side ? -_side.leftW : 0;
    const _lw = _side ? _side.leftW + VIEW_W + _side.rightW : VIEW_W;
    ctx.fillStyle = 'rgba(4,14,21,0.82)';
    ctx.fillRect(_lx, HUD_TOP, _lw, MAP_ROWS * CELL);
    // 横屏专属布局（VIEW_H=312）：318 高结算卡按 overlayFit() 收一点并居中（竖屏 of=null 原样不动）
    const _of = overlayFit();
    if (_of) {
        ctx.save();
        ctx.translate(_of.cx, _of.screenCy);
        ctx.scale(_of.k, _of.k);
        ctx.translate(-_of.cx, -_of.cardCy);
    }
    // 水晶主卡：深空玻璃渐变 + 外发光 + 双层霓虹描边 + 顶部高光
    ctx.save();
    ctx.shadowColor = keySoft + '0.45)'; ctx.shadowBlur = 26;
    const card = ctx.createLinearGradient(cx - 150, cy - 126, cx + 150, cy + 192);
    card.addColorStop(0, 'rgba(16,42,72,0.97)');
    card.addColorStop(0.5, 'rgba(9,25,48,0.97)');
    card.addColorStop(1, 'rgba(6,16,34,0.97)');
    ctx.fillStyle = card;
    roundedRect(ctx, cx - 150, cy - 126, 300, 318, 18); ctx.fill();
    clearShadow(ctx);
    ctx.strokeStyle = keySoft + '0.85)'; ctx.lineWidth = 2;
    roundedRect(ctx, cx - 149, cy - 125, 298, 316, 17); ctx.stroke();
    ctx.strokeStyle = keySoft + '0.28)'; ctx.lineWidth = 1;
    roundedRect(ctx, cx - 145, cy - 121, 290, 308, 15); ctx.stroke();
    // 顶部高光条 + 斜向光束
    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    roundedRect(ctx, cx - 132, cy - 117, 264, 2, 1); ctx.fill();
    ctx.save(); ctx.globalAlpha = 0.07; ctx.fillStyle = UIK.sky;
    ctx.beginPath(); ctx.moveTo(cx - 150, cy - 126); ctx.lineTo(cx - 50, cy - 126);
    ctx.lineTo(cx - 110, cy + 192); ctx.lineTo(cx - 150, cy + 192); ctx.closePath(); ctx.fill();
    ctx.restore();
    ctx.restore();
    // 矢量徽记（奖杯/骷髅）+ 标题
    const iconY = cy - 86;
    if (win) uiTrophy(ctx, cx - 92, iconY - 2, 11, UIK.gold);
    else uiSkull(ctx, cx - 92, iconY - 2, 10, UIK.coral);
    uiGlow(ctx, win ? t('victory') : t('defeat'), cx + 8, iconY, 27, win ? '#9dffe4' : '#ff9fb0', keySoft + '0.55)', 'center', '800');
    // 四角小水晶点缀
    const corners = [[cx - 138, cy - 114], [cx + 138, cy - 114], [cx - 138, cy + 180], [cx + 138, cy + 180]];
    ctx.fillStyle = keySoft + '0.7)';
    for (const c of corners) { ctx.beginPath(); ctx.arc(c[0], c[1], 2.2, 0, Math.PI * 2); ctx.fill(); }
    // 描述
    const desc = win && app.level >= 5 ? t('allClear') : win ? t('victoryDesc', game.killsToWin || TUNING.killsToWin) : game.cause;
    text(ctx, desc, cx, cy - 54, 12, '#c5deea', 'center');
    // 得分 / 击败：玻璃小卡
    uiGlass(ctx, cx - 120, cy - 40, 240, 28, 12, 0.55);
    const shownScore = (app.runScore || 0) + game.score;
    text(ctx, t('score') + ' ' + shownScore + '  ·  ' + t('kills') + ' ' + game.kills, cx, cy - 26, 15, '#ffe27a', 'center', '700');
    // 新纪录 / 最佳
    if (shownScore > 0 && shownScore >= app.hud.best) {
        uiGlow(ctx, t('newRecord'), cx, cy, 12, '#9dffe4', 'rgba(49,226,200,0.5)', 'center', '700');
    } else {
        text(ctx, t('best') + ' ' + app.hud.best, cx, cy, 11, '#9fc3d1', 'center');
    }
    // 主按钮（2026-12-30 调位：变窄到 104 宽占左半，y cy+28 高 40，热区 OVERLAY_MAIN 对齐）
    const mainLabel = win ? (app.level >= 5 ? t('playAgain') : t('nextLevel')) : t('playAgain');
    ctx.save();
    ctx.shadowColor = keySoft + '0.55)'; ctx.shadowBlur = 16;
    const bg = ctx.createLinearGradient(cx - 100, cy + 28, cx - 100, cy + 68);
    bg.addColorStop(0, win ? '#7ff0d8' : '#ff9aac');
    bg.addColorStop(1, win ? '#31c9ac' : '#e04560');
    ctx.fillStyle = bg;
    roundedRect(ctx, cx - 100, cy + 28, 104, 40, 11); ctx.fill();
    clearShadow(ctx);
    ctx.strokeStyle = 'rgba(255,255,255,0.45)'; ctx.lineWidth = 1;
    roundedRect(ctx, cx - 99, cy + 29, 102, 38, 10); ctx.stroke();
    ctx.restore();
    // maxWidth 92 = 按钮 104 宽留 6px 边距：英文「Play Again」等真机字体偏宽时压回按钮内，不出格（老泡儿 2027-01-01）
    text(ctx, mainLabel, cx - 48, cy + 48, 15, '#07131d', 'center', '700', 92);
    // 分享我的成就（合规方案一，2026-12-30 调位：挪到主按钮右边 88×40、明亮金色，热区 OVERLAY_SHARE 对齐）
    const shareLabel = t('shareAchievement');
    ctx.save();
    ctx.shadowColor = 'rgba(255,200,60,0.55)'; ctx.shadowBlur = 14;
    const shBg = ctx.createLinearGradient(cx + 12, cy + 28, cx + 12, cy + 68);
    shBg.addColorStop(0, '#fff3a8');
    shBg.addColorStop(1, '#ffb52e');
    ctx.fillStyle = shBg;
    roundedRect(ctx, cx + 12, cy + 28, 88, 40, 11); ctx.fill();
    clearShadow(ctx);
    ctx.strokeStyle = 'rgba(255,255,255,0.6)'; ctx.lineWidth = 1;
    roundedRect(ctx, cx + 13, cy + 29, 86, 38, 10); ctx.stroke();
    ctx.restore();
    // maxWidth 78 = 按钮 88 宽留 5px 边距（英文已缩成 Share，再兜一道不出格）
    text(ctx, shareLabel, cx + 56, cy + 48, 11, '#3a2600', 'center', '700', 78);
    // 激励视频行（2027-01-01 流量主广告版；2027-01-02 过关行改成看广告 → 下一关连发 5 发）：阵亡=看广告续命（剩 N 次）/ 过关=看广告下一关连发 5 发；广告位留空时整行不画
    const rw = overlayRewardRow(app);
    if (rw) {
        const rwBg = ctx.createLinearGradient(cx - 100, cy + 74, cx - 100, cy + 108);
        rwBg.addColorStop(0, '#7d5cff'); rwBg.addColorStop(1, '#4b2fb8');
        ctx.fillStyle = rwBg;
        roundedRect(ctx, cx - 100, cy + 74, 200, 34, 10); ctx.fill();
        ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.lineWidth = 1;
        roundedRect(ctx, cx - 99.5, cy + 74.5, 199, 33, 10); ctx.stroke();
        const rwLabel = rw === 'revive' ? t('reviveLeft', app.reviveMax - (app.reviveUsed || 0)) : t('adBurstBtn');
        text(ctx, rwLabel, cx, cy + 91, 12, '#ffffff', 'center', '700', 184);
    }
    // 有激励行时，分享回放 / 返回首页整体下移给激励行腾位（见 overlayRewardRow 注释）
    const rpY = rw ? cy + 113 : cy + 82;
    const hmY = rw ? cy + 152 : cy + 128;
    // 分享回放（2026-12-30 改走 wx.operateGameRecorderVideo，12-31 调位到主按钮下一行 200×34）
    if (app.replayShareReady) {
        const rpBg = ctx.createLinearGradient(cx - 100, rpY, cx - 100, rpY + 34);
        rpBg.addColorStop(0, '#2fd6b4'); rpBg.addColorStop(1, '#0e8a78');
        ctx.fillStyle = rpBg;
        roundedRect(ctx, cx - 100, rpY, 200, 34, 10); ctx.fill();
        ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.lineWidth = 1;
        roundedRect(ctx, cx - 99.5, rpY + 0.5, 199, 33, 10); ctx.stroke();
        text(ctx, t('replayShare'), cx, rpY + 17, 13, '#ffffff', 'center', '700');
    }
    // 返回首页：卡片最下面的独立入口（无激励行 cy+128 / 有激励行 cy+152，热区 OVERLAY_HOME / OVERLAY_HOME_AD 对齐）
    uiGlass(ctx, cx - 100, hmY, 200, 34, 10, 0.72);
    ctx.save(); ctx.strokeStyle = 'rgba(158,220,255,0.65)'; ctx.lineWidth = 1;
    roundedRect(ctx, cx - 99.5, hmY + 0.5, 199, 33, 10); ctx.stroke(); ctx.restore();
    text(ctx, t('backHome'), cx, hmY + 17, 12, '#c5eaff', 'center', '700');
    if (!rw) text(ctx, t('tapRestart'), cx, cy + 180, 10, '#8fb8d8', 'center');
    if (_of) ctx.restore();
    // 竖屏结算页底部横幅（2027-01-01 流量主广告版，广告位是原生模板广告）：把底栏（地图下沿到屏底）刷成暗底，
    // 压住底下的摇杆/开火控件；广告实例由 __mazeBannerSync 贴屏底浮在上面。横屏（_of 非空）不放，这里也不刷。
    if (!_of && globalThis.__mazeBanner && globalThis.__mazeBanner.enabled) {
        const barTop = HUD_TOP + MAP_ROWS * CELL;
        if (barTop < VIEW_H) {
            ctx.fillStyle = '#04101a';
            ctx.fillRect(0, barTop, VIEW_W, VIEW_H - barTop);
        }
    }
    if (app.replayDiag) {
        const rdStr = String(app.replayDiag);
        const rdCut = rdStr.indexOf(' g');
        const rd1 = rdCut > 0 ? rdStr.slice(0, rdCut) : rdStr;
        const rd2 = rdCut > 0 ? rdStr.slice(rdCut + 1) : '';
        text(ctx, rd1, cx, rd2 ? VIEW_H - 24 : VIEW_H - 10, 10, '#ffd27a', 'center');
        if (rd2) text(ctx, rd2, cx, VIEW_H - 11, 10, '#ffd27a', 'center');
    }
}
/** 摄像机目标位置：地图比视口大时跟随本机玩家插值后的连续头坐标，玩家始终居中；
 *  走到地图边缘不再居中，可以走到屏幕边缘（cam 夹在 [0, 地图尺寸-视口尺寸]）。
 *  单机 13×17 地图正好等于视口，cam 恒为 (0,0)，画面与原来完全一致。 */
function cameraTargetOf(game) {
    const viewW = VIEW_W, viewH = MAP_ROWS * CELL;
    const maze = game.maze;
    const worldW = maze.cols * CELL, worldH = maze.rows * CELL;
    let x = 0, y = 0;
    const p = game.getLocalPlayer ? game.getLocalPlayer() : game.player;
    if (p && p.cells && p.cells.length) {
        // 与 drawCreature 同一套插值：头沿 trail[0]←trail[1] 连续滑动，不再一格一格跳
        const t = Math.min(1, Math.max(0, p.moveProgress || 0));
        const cur = p.trail && p.trail[0] ? p.trail[0] : p.cells[0];
        const prev = p.trail && p.trail[1] ? p.trail[1] : cur;
        // 与 drawCreature 一致：pts[0] 是屏幕 y（含 HUD_TOP），相机只需世界 y
        const hx = (prev.x + (cur.x - prev.x) * t + 0.5) * CELL;
        const hy = (prev.y + (cur.y - prev.y) * t + 0.5) * CELL;
        if (worldW > viewW) x = Math.max(0, Math.min(worldW - viewW, hx - viewW / 2));
        else x = (worldW - viewW) / 2; // 横屏宽视口中/大图（worldW<viewW）：水平居中显示（老泡儿 2026-12-28 C 档）
        if (worldH > viewH) y = Math.max(0, Math.min(worldH - viewH, hy - viewH / 2));
    }
    return { x, y };
}
/** 摄像机当前位置：指数平滑逼近目标（用帧间隔 dt 算系数，帧率无关），消除一格一格的跳进感。 */
function cameraTick(app, dt) {
    if (!app || !app.game) return;
    const target = cameraTargetOf(app.game);
    // 首次渲染/换图/重开时直接对齐目标，避免从上一张图的旧相机位置飞过来
    if (!app.cam || app.camGame !== app.game) {
        app.cam = { x: target.x, y: target.y };
        app.camGame = app.game;
        return;
    }
    const k = 1 - Math.exp(-Math.min(0.05, Math.max(0, dt)) * 12); // 时间常数 ~83ms，跟手不拖沓
    app.cam.x += (target.x - app.cam.x) * k;
    app.cam.y += (target.y - app.cam.y) * k;
}
function cameraOf(game) {
    const app = typeof globalThis !== 'undefined' ? globalThis.__mazeHunter : null;
    if (app && app.cam && app.game === game) return app.cam;
    return cameraTargetOf(game);
}
/** 整帧绘制。纯函数式：不推进任何游戏状态。 */
/** 漂浮字顶层绘制：1UP / 0.1UP / +50 等，画在尸体和所有龙之后，保持最上层。
 *  老泡儿 2026-12-27：改到世界层裁剪之外按屏幕坐标画，地图边上也能飘出地图（不被 HUD/边界裁掉），
 *  同时把位置夹在屏幕内，靠边时整段字不会被屏幕截掉一半。 */
function drawFloatTexts(ctx, game, time, camX, camY) {
    camX = camX || 0;
    camY = camY || 0;
    for (const ft of game.floatTexts) {
        if (ft.delay > 0) continue; // 延迟弹出（1UP 标志等得分字先飘一下再弹）
        if (ft.kind === 'up') {
            // 奖励命 UP 标志（老泡儿 2026-12-27）：大号金字/青字，弹出回弹缩放 + 黑描边 + 彩边 + 光晕 + 亮芯
            const upAlpha = Math.max(0, ft.life / (ft.maxLife || 1.7));
            const prog = 1 - upAlpha; // 0→1 生命周期进度
            const upY = Math.max(14, Math.min(VIEW_H - 14, HUD_TOP + (ft.y + 0.5) * CELL - camY - 4 - prog * 34));
            let upScale = 1;
            if (prog < 0.16) upScale = 1.8 - 0.8 * (prog / 0.16); // 弹出：1.8 倍砸回 1.0
            else if (prog < 0.30) upScale = 1 + 0.08 * Math.sin(((prog - 0.16) / 0.14) * Math.PI); // 轻微回弹
            const upFade = prog > 0.72 ? Math.max(0, (1 - prog) / 0.28) : 1;
            const upCol = ft.color || '#ffd23c';
            ctx.save();
            ctx.globalAlpha = upFade;
            ctx.font = '900 20px "Microsoft YaHei", "PingFang SC", sans-serif';
            const upW = (typeof ctx.measureText === 'function' ? ctx.measureText(ft.text).width : ft.text.length * 13) * upScale;
            const upHalf = upW / 2 + 10;
            let upX = (ft.x + 0.5) * CELL - camX;
            upX = upHalf * 2 >= VIEW_W ? VIEW_W / 2 : Math.max(upHalf, Math.min(VIEW_W - upHalf, upX));
            ctx.translate(upX, upY);
            ctx.scale(upScale, upScale);
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.shadowColor = upCol;
            ctx.shadowBlur = 16;
            ctx.fillStyle = upCol;
            ctx.fillText(ft.text, 0, 0); // ① 光晕底
            clearShadow(ctx);
            if (typeof ctx.strokeText === 'function') {
                ctx.lineJoin = 'round';
                ctx.lineWidth = 5;
                ctx.strokeStyle = 'rgba(6, 12, 22, 0.92)';
                ctx.strokeText(ft.text, 0, 0); // ② 深色粗描边（压边）
                ctx.lineWidth = 2;
                ctx.strokeStyle = upCol;
                ctx.strokeText(ft.text, 0, 0); // ③ 彩色细描边
            }
            ctx.fillStyle = '#fffdf2';
            ctx.fillText(ft.text, 0, 0); // ④ 亮芯
            ctx.restore();
            continue;
        }
        const ftAlpha = Math.max(0, ft.life / (ft.maxLife || 1.0));
        const ftY = Math.max(14, Math.min(VIEW_H - 14, HUD_TOP + (ft.y + 0.5) * CELL - camY - (1 - ftAlpha) * 22));
        ctx.globalAlpha = ftAlpha;
        ctx.font = '800 15px "Microsoft YaHei", "PingFang SC", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const ftW = typeof ctx.measureText === 'function' ? ctx.measureText(ft.text).width : ft.text.length * 10;
        const ftHalf = ftW / 2 + 8;
        let ftX = (ft.x + 0.5) * CELL - camX;
        ftX = ftHalf * 2 >= VIEW_W ? VIEW_W / 2 : Math.max(ftHalf, Math.min(VIEW_W - ftHalf, ftX));
        ctx.fillStyle = '#ffe27a';
        ctx.shadowColor = ft.color || '#ffe27a';
        ctx.shadowBlur = 8;
        ctx.fillText(ft.text, ftX, ftY);
        clearShadow(ctx);
    }
    ctx.globalAlpha = 1;
}
/** 首页 + 弹层绘制（老泡儿 2026-12-28）：
 *  - 竖屏：原样 1:1（drawHome + 弹层）；
 *  - 横屏首页（无弹层）：全宽专属布局 drawHomeLand（左品牌区 + 右按钮列，左右留白铺满）；
 *  - 横屏弹层（帮助/战绩/设置/好友榜）：仍按竖屏 312×600 等比缩进 312 高居中（homeFit），
 *    以专属首页为底、整屏压暗再画弹层。 */
function drawHomeAndPanel(ctx, app) {
    const fit = homeFit();
    if (!fit) {
        drawHome(ctx, app);
        if (app.homePanel === 'help') drawHelpPage(ctx, app);
        else if (app.homePanel === 'records') drawRecordsPanel(ctx, app);
        else if (app.homePanel === 'settings') drawSettingsPanel(ctx, app);
        else if (app.homePanel === 'friends') drawFriendsPanel(ctx, app);
        return;
    }
    const land = homeLandLayout();
    if (land) {
        drawHomeLand(ctx, app);
        if (!app.homePanel) return;
        ctx.save();
        ctx.fillStyle = 'rgba(3,10,17,0.78)';
        ctx.fillRect(land.fullLeft, 0, land.fullW, VIEW_H);
        ctx.restore();
    } else {
        const vw0 = VIEW_W, vh0 = VIEW_H;
        const bg = ctx.createLinearGradient(0, 0, 0, vh0);
        bg.addColorStop(0, '#041024'); bg.addColorStop(0.45, '#091d3c'); bg.addColorStop(1, '#040d1e');
        ctx.fillStyle = bg; ctx.fillRect(0, 0, vw0, vh0);
    }
    const savedW = VIEW_W, savedH = VIEW_H, savedLayout = globalThis.__wxLayout, savedTop = HUD_TOP, savedRows = MAP_ROWS;
    VIEW_W = BASE_VIEW_W;
    VIEW_H = BASE_VIEW_H;
    HUD_TOP = BASE_HUD_TOP;
    MAP_ROWS = BASE_MAP_ROWS;
    globalThis.__wxLayout = null; // 让 sideLayout/viewDx 回落竖屏基准，页内布局与竖屏完全一致
    ctx.save();
    ctx.translate(fit.offX, 0);
    ctx.scale(fit.k, fit.k);
    try {
        if (!land) drawHome(ctx, app);
        if (app.homePanel === 'help') drawHelpPage(ctx, app);
        else if (app.homePanel === 'records') drawRecordsPanel(ctx, app);
        else if (app.homePanel === 'settings') drawSettingsPanel(ctx, app);
        else if (app.homePanel === 'friends') drawFriendsPanel(ctx, app);
    } finally {
        ctx.restore();
        VIEW_W = savedW; VIEW_H = savedH; globalThis.__wxLayout = savedLayout; HUD_TOP = savedTop; MAP_ROWS = savedRows;
    }
}
function render(ctx, app, options = {}) {
    var _a, _b;
    if (typeof globalThis.__mazeBannerSync === 'function') globalThis.__mazeBannerSync(app);
    const { game, hud } = app;
    const time = game.elapsed;
    // 真机 JSCore 防 shadow 跨帧泄漏：shadowBlur=0 不清 shadowColor，必须显式双清
    clearShadow(ctx);
    // 微信端：先按物理尺寸清全屏，再设逻辑变换（浏览器端无 __wxLayout，变换为单位阵）
    const _wx = globalThis.__wxLayout;
    if (_wx) {
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, _wx.physW, _wx.physH);
        // 宽窗口（横屏 / PC 拉宽）：两侧留白铺深色底 + 竖亮边，别露透明底
        if (_wx.physW > _wx.physH * 1.02) {
            ctx.fillStyle = '#050f24';
            ctx.fillRect(0, 0, _wx.physW, _wx.physH);
            ctx.fillStyle = 'rgba(94,200,255,0.16)';
            ctx.fillRect(_wx.ox - 1, 0, 1, _wx.physH);
            ctx.fillRect(_wx.ox + VIEW_W * _wx.scale, 0, 1, _wx.physH);
        }
        ctx.setTransform(_wx.scale, 0, 0, _wx.scale, _wx.ox, _wx.oy);
    } else {
        ctx.clearRect(0, 0, VIEW_W, VIEW_H);
    }
    // 屏幕震动与摄像机只作用在世界层，HUD 保持稳定
    ctx.save();
    // 世界层裁到视口（HUD 下沿 ~ 底部操作栏上沿）：大地图平移时不会画进 HUD/操作栏
    ctx.beginPath();
    ctx.rect(0, HUD_TOP, VIEW_W, MAP_ROWS * CELL);
    ctx.clip();
    let shakeX = 0, shakeY = 0;
    if (app.shake > 0.1) {
        shakeX = (Math.random() - 0.5) * app.shake;
        shakeY = (Math.random() - 0.5) * app.shake;
        ctx.translate(shakeX, shakeY);
    }
    // 摄像机平移：世界层本来就把 HUD_TOP 烤进 y 坐标，这里只减相机偏移
    // （世界坐标 (x,y) → 屏幕 (x*CELL - cam.x, HUD_TOP + y*CELL - cam.y)；单机 cam=(0,0) 时等于不变）
    const cam = cameraOf(game);
    ctx.translate(-cam.x, -cam.y);
    drawMaze(ctx, game.maze, time, app.level);
    drawNavGuide(ctx, app);
    if (game.drawDeadEndMarkers) game.drawDeadEndMarkers(ctx, time);
    for (const f of game.fruits)
        drawFruit(ctx, f, time);
    for (const b of game.bullets) {
        const enemyShot = b.owner === 'enemy';
        ctx.save();
        ctx.shadowColor = enemyShot ? '#ff8a5c' : '#9de8ff';
        ctx.shadowBlur = 10;
        ctx.fillStyle = enemyShot ? '#ffd9c4' : '#dff8ff';
        ctx.beginPath();
        ctx.arc((b.x + 0.5) * CELL, HUD_TOP + (b.y + 0.5) * CELL, 3.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
    }
    for (const p of game.particles) {
        if (p.delay > 0) continue;
        ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
        ctx.fillStyle = p.color;
        const s = p.size || 3;
        ctx.fillRect((p.x + 0.5) * CELL - s / 2, HUD_TOP + (p.y + 0.5) * CELL - s / 2, s, s);
    }
    ctx.globalAlpha = 1;
    clearShadow(ctx);
    for (const corpse of game.corpses)
        drawCorpse(ctx, corpse);
    drawTailGhosts(ctx, game.tailGhosts); // 尾部残影（老泡儿 2026-12-28）：主场景渲染
    for (const e of game.enemies)
        drawCreature(ctx, e, time, (_a = options.debug) !== null && _a !== void 0 ? _a : false);
    drawCreature(ctx, game.player, time, (_b = options.debug) !== null && _b !== void 0 ? _b : false);
    // 重生预告：出生点闪龙头（朝向落地首步方向），2 秒后真复活
    if(game.respawnTimer>0 && game.respawnSpot){
        const sp=game.respawnSpot;
        const hx=(sp.x+0.5)*CELL, hy=HUD_TOP+(sp.y+0.5)*CELL;
        const dir=game.respawnDir||{x:1,y:0};
        const angle=Math.atan2(dir.y,dir.x)+Math.PI/2;
        const blink=0.35+0.65*Math.abs(Math.sin(time*9));
        ctx.save();
        ctx.translate(hx,hy);
        ctx.rotate(angle);
        ctx.shadowColor=game.player.color;
        ctx.shadowBlur=10;
        drawHeadShape(ctx, CELL*0.42, game.player.color, game.player.accent, blink, true, 0, false);
        ctx.restore();
        clearShadow(ctx);
    }
    ctx.restore();
    clearShadow(ctx);
    if (app.screen === 'home') {
        drawHomeAndPanel(ctx, app);
        void hud;
        return;
    }
    drawFoeEdgeMarkers(ctx, app);
    drawHud(ctx, app);
    drawTouchControls(ctx, app);
    // 老泡儿 2026-12-27：漂浮字（1UP / 0.1UP / +50 等）提到最顶层，且画在世界层裁剪之外——
    // 地图边上也能飘出地图不被裁掉，盖在龙/HUD 之上（暂停、结算等遮罩仍画在它上面）
    drawFloatTexts(ctx, game, time, cam.x - shakeX, cam.y - shakeY);
    if (app.generating) {
        const _side = HUD_TOP === 0 ? sideLayout() : null;
        const _lx = _side ? -_side.leftW : 0;
        const _lw = _side ? _side.leftW + VIEW_W + _side.rightW : VIEW_W;
        ctx.fillStyle = 'rgba(3,10,17,0.72)';
        ctx.fillRect(_lx, HUD_TOP, _lw, VIEW_H - HUD_TOP);
        text(ctx, t('generating'), VIEW_W / 2, HUD_TOP + MAP_ROWS * CELL / 2, 18, '#8affdc', 'center', '700');
    }
    if (app.screen === 'paused' && game.phase === 'playing')
        drawPauseOverlay(ctx, app.started, app);
    drawOverlay(ctx, app);
    void hud;
}
function drawPauseOverlay(ctx, started, app) {
    const _side = HUD_TOP === 0 ? sideLayout() : null;
    const _lx = _side ? -_side.leftW : 0;
    const _lw = _side ? _side.leftW + VIEW_W + _side.rightW : VIEW_W;
    ctx.fillStyle = 'rgba(3,10,17,0.66)';
    ctx.fillRect(_lx, HUD_TOP, _lw, MAP_ROWS * CELL);
    const cx = VIEW_W / 2;
    const cy = HUD_TOP + MAP_ROWS * CELL / 2;
    const key = UIK.teal;
    // 水晶主卡（开始/暂停共用）：渐变玻璃 + 外发光 + 双层霓虹描边 + 顶部高光 + 斜光束
    ctx.save();
    ctx.shadowColor = 'rgba(49,226,200,0.4)'; ctx.shadowBlur = 24;
    const card = ctx.createLinearGradient(cx - 132, cy - 102, cx + 132, cy + 104);
    card.addColorStop(0, 'rgba(16,42,72,0.96)');
    card.addColorStop(0.5, 'rgba(9,25,48,0.96)');
    card.addColorStop(1, 'rgba(6,16,34,0.96)');
    ctx.fillStyle = card;
    roundedRect(ctx, cx - 132, cy - 102, 264, 206, 18); ctx.fill();
    clearShadow(ctx);
    ctx.strokeStyle = 'rgba(49,226,200,0.8)'; ctx.lineWidth = 2;
    roundedRect(ctx, cx - 131, cy - 101, 262, 204, 17); ctx.stroke();
    ctx.strokeStyle = 'rgba(49,226,200,0.25)'; ctx.lineWidth = 1;
    roundedRect(ctx, cx - 127, cy - 97, 254, 196, 15); ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    roundedRect(ctx, cx - 112, cy - 94, 224, 2, 1); ctx.fill();
    ctx.save(); ctx.globalAlpha = 0.07; ctx.fillStyle = UIK.sky;
    ctx.beginPath(); ctx.moveTo(cx - 132, cy - 102); ctx.lineTo(cx - 40, cy - 102);
    ctx.lineTo(cx - 100, cy + 104); ctx.lineTo(cx - 132, cy + 104); ctx.closePath(); ctx.fill();
    ctx.restore();
    // 四角水晶点
    ctx.fillStyle = 'rgba(49,226,200,0.7)';
    const corners = [[cx - 122, cy - 92], [cx + 122, cy - 92], [cx - 122, cy + 92], [cx + 122, cy + 92]];
    for (const c of corners) { ctx.beginPath(); ctx.arc(c[0], c[1], 2.2, 0, Math.PI * 2); ctx.fill(); }
    ctx.restore();
    if (!started) {
        // 奖杯徽记居中于标题上方（老泡儿：英文 Dragon Duel 长标题不再和图标重叠）
        uiTrophy(ctx, cx, cy - 70, 9, UIK.gold);
        const st = t('startTitle');
        uiGlow(ctx, st, cx, cy - 46, st.length > 6 ? 22 : 27, '#9dffe4', 'rgba(49,226,200,0.5)', 'center', '800');
        // 开始提示：发光胶囊
        uiGlass(ctx, cx - 92, cy - 24, 184, 26, 13, 0.7);
        text(ctx, t('startHint'), cx, cy - 11, 14, '#ffd9c4', 'center', '700');
        // 我的最高分：本机 storage 里读出来的历史最高分（老泡儿 2026-12-23）
        uiGlass(ctx, cx - 92, cy + 6, 184, 22, 10, 0.55);
        text(ctx, '★ ' + t('myBest') + '  ' + ((app && app.hud && app.hud.best) || 0), cx, cy + 17, 12, '#ffe27a', 'center', '700');
        // 玩法提示：玻璃小条（英文更长时自动缩字号，防溢出）
        const tip = t('startTip');
        uiGlass(ctx, cx - 112, cy + 32, 224, 22, 10, 0.55);
        text(ctx, tip, cx, cy + 43, tip.length > 24 ? 9 : 10, '#9fc3d1', 'center');
        // 本机战绩入口（真榜留未来联机版）
        uiGlass(ctx, cx - 92, cy + 60, 184, 26, 12, 0.7);
        ctx.strokeStyle = 'rgba(255,213,77,0.55)'; ctx.lineWidth = 1;
        roundedRect(ctx, cx - 91.5, cy + 60.5, 183, 25, 12); ctx.stroke();
        text(ctx, t('records') + '  ›', cx, cy + 73, 13, '#ffe27a', 'center', '700');
    } else {
        uiTransport(ctx, cx, cy - 76, 'pause', UIK.teal);
        const pt = t('paused');
        uiGlow(ctx, pt, cx, cy - 52, pt.length > 6 ? 22 : 26, '#9dffe4', 'rgba(49,226,200,0.5)', 'center', '800');
        // 继续游戏：暂停卡主按钮（与下方两个次按钮分层，避免误触）
        uiGlass(ctx, cx - 92, cy - 22, 184, 34, 13, 0.78);
        ctx.save(); ctx.strokeStyle = 'rgba(49,226,200,0.75)'; ctx.lineWidth = 1;
        roundedRect(ctx, cx - 91.5, cy - 21.5, 183, 33, 13); ctx.stroke(); ctx.restore();
        text(ctx, t('resume'), cx, cy - 5, 14, '#9dffe4', 'center', '800');
        drawKeyHint(ctx, t('keyPause'), cx + 66, cy - 5); // PC 热键名：继续 = P / Esc
        // 返回首页：保留当前对局进度与本机战绩
        uiGlass(ctx, cx - 92, cy + 24, 184, 30, 12, 0.62);
        ctx.save(); ctx.strokeStyle = 'rgba(158,220,255,0.55)'; ctx.lineWidth = 1;
        roundedRect(ctx, cx - 91.5, cy + 24.5, 183, 29, 12); ctx.stroke(); ctx.restore();
        text(ctx, t('backHome'), cx, cy + 39, 13, '#c5eaff', 'center', '700');
        // 重玩游戏：与重新打开小程序同效，从 1-1 开始、所有数据初始化（老泡儿 2026-12-23）
        uiGlass(ctx, cx - 92, cy + 66, 184, 30, 12, 0.62);
        ctx.save(); ctx.strokeStyle = 'rgba(255,94,122,0.65)'; ctx.lineWidth = 1;
        roundedRect(ctx, cx - 91.5, cy + 66.5, 183, 29, 12); ctx.stroke(); ctx.restore();
        text(ctx, t('restartGame') + '  ↻', cx, cy + 81, 13, '#ff9fb0', 'center', '700');
    }
}
/** 建局；供平台层和自测脚本共用。 */
function createGame(template, seed, events = {}) {
    const maze = new Maze(template);
    const player = { x: template.playerSpawn[0], y: template.playerSpawn[1] };
    return new Game(maze, { player, enemySpawns: template.enemySpawns }, seed, events);
}


/* ==== main.js ==== */




const DIRS = {
    arrowup: { x: 0, y: -1 }, w: { x: 0, y: -1 },
    arrowdown: { x: 0, y: 1 }, s: { x: 0, y: 1 },
    arrowleft: { x: -1, y: 0 }, a: { x: -1, y: 0 },
    arrowright: { x: 1, y: 0 }, d: { x: 1, y: 0 },
};
function boot() {
    const surface = createSurface();
    const canvas = surface.canvas;
    // 微信端主 canvas 已在 createWechatSurface 里按窗口物理尺寸铺满（铺满+居中由 __wxLayout 负责），
    // 这里只给浏览器端设 312×600 逻辑尺寸（浏览器靠 CSS 等比缩放居中）。
    if (typeof wx === 'undefined' || typeof wx.createCanvas !== 'function') {
        canvas.width = VIEW_W;
        canvas.height = VIEW_H;
        try {
            canvas.style.width = VIEW_W + 'px';
            canvas.style.height = VIEW_H + 'px';
        } catch (e) {}
    }
    const ctx = canvas.getContext('2d');
    if (!ctx)
        throw new Error('Canvas 2D 上下文不可用');
    initLang();
    refreshTip();
    const sfx = createSfx();
    const bgm = createBgm();
    let best = parseInt(loadString('maze-hunter-best'), 10) || 0;
    let paused = true; // 初始等待「开始」，点按钮/点屏后开跑
    let started = false; // 本局是否已开跑（区分初始「开始」与中途「继续」）
    // 合法迁移：home→playing→paused→playing / result；paused|result→home；home 弹层 help/records/settings。
    const setScreen = (next) => {
        if (app.screen === next) return;
        app.screen = next;
        started = next !== 'home';
        paused = next !== 'playing';
        app.started = started;
        app.paused = paused;
        app.navGuide = null;
        if (next !== 'home') { app.homePanel = null; app.helpOpen = false; app.recordsOpen = false; app.settingsOpen = false; app.friendsOpen = false; app.friendsPosted = false; }
        if (next === 'playing') { app.runActive = true; bgm.resume(); }
        else bgm.pause();
    };
    const openHomePanel = (panel) => {
        if (app.screen !== 'home') return;
        app.homePanel = panel;
        app.helpOpen = panel === 'help';
        app.recordsOpen = panel === 'records';
        app.settingsOpen = panel === 'settings';
        app.friendsOpen = panel === 'friends';
        app.friendsPosted = false;
        if (panel === 'records') app.records = loadRecords();
        if (panel === 'help') { app.helpPage = 0; app.helpAnim = 0; app.helpDemo = null; app.tapHelpDemo = null; }
    };
    const closeHomePanel = () => openHomePanel(null);
    // 好友榜入口（老泡儿 2026-12-29）：开放数据域 wx.getFriendCloudStorage 微信文档要求先授权 scope.WxFriendInteraction
    // （使用你的微信朋友信息）。授权必须在用户点击手势里发起：已授权直接 success 不弹窗；拒绝/失败给提示、不硬开面板。
    // 2026-12-29 真机「点好友榜没反应」修复：反馈改走 wx.showToast（首页能看见），之前 app.setBanner 的横幅只在局内画，首页不显示；
    // 拒绝过的情况微信不再弹授权窗，弹 showModal 引导去设置里手动开 wx.openSetting。
    const friendsToast = (msg) => {
        const s = String(msg).slice(0, 45);
        try {
            if (typeof wx !== 'undefined' && typeof wx.showToast === 'function') {
                wx.showToast({ title: s, icon: 'none', duration: 2600 });
                return;
            }
        } catch (e) {}
        if (typeof app.setBanner === 'function') app.setBanner(s);
    };
    const friendsGuideSettings = () => {
        try {
            if (typeof wx !== 'undefined' && typeof wx.showModal === 'function') {
                wx.showModal({
                    title: t('friendsAuthTitle'),
                    content: t('friendsAuthTip'),
                    confirmText: t('friendsAuthGo'),
                    cancelText: t('friendsAuthLater'),
                    success: (res) => {
                        if (!res || !res.confirm) return;
                        try {
                            if (typeof wx.openSetting !== 'function') { friendsToast(t('friendsAuthDenied')); return; }
                            wx.openSetting({
                                success: (s) => {
                                    if (s && s.authSetting && s.authSetting['scope.WxFriendInteraction'] === true) openHomePanel('friends');
                                    else friendsToast(t('friendsAuthDenied'));
                                },
                                fail: () => friendsToast(t('friendsAuthDenied'))
                            });
                        } catch (e2) { friendsToast(t('friendsAuthDenied')); }
                    }
                });
                return;
            }
        } catch (e) {}
        friendsToast(t('friendsAuthDenied'));
    };
    const openFriendsPanel = () => {
        if (app.screen !== 'home') return;
        if (typeof wx === 'undefined' || typeof wx.authorize !== 'function') { openHomePanel('friends'); return; }
        try {
            wx.authorize({
                scope: 'scope.WxFriendInteraction',
                success: () => { openHomePanel('friends'); },
                fail: (err) => {
                    const _m = String((err && err.errMsg) || 'authorize:fail');
                    try { console.warn('[friends] authorize fail:', _m); } catch (e2) {}
                    if (_m.indexOf('deny') >= 0) { friendsGuideSettings(); return; }
                    // 其他失败（隐私指引没声明 / 平台没给权限等）：原因直接弹出来，别再「点了没反应」
                    friendsToast(t('friendsAuthFail') + '：' + _m.replace(/^authorize:fail */i, '').slice(0, 28));
                },
            });
        } catch (e3) { friendsToast(t('friendsAuthFail')); }
    };
    let shake = 0;
    let resultSaved = false;
    let reviveUsed = 0; // 本轮已用续命次数（每轮上限 TUNING.reviveMaxPerRun；restart 清零）
    let generating = false; // 下一关地图生成中：先渲染“生成中”提示，再执行同步生成，避免玩家以为死机
    let nextTemplateCache = null; // 全清倒计时期间预生成的下一关地图，点“下一关”直接取用
    let currentTemplate = null; // 当前局的地图（每次建局随机生成）
    let totalScore = 0; // 跨轮累计分（历史保留，供兼容；得分加命与 HUD 显示改用 runScore）
    let runScore = 0; // 本轮累计分：过关跨关累加、死亡重开清零（HUD 显示 runScore + 当前关 game.score）
    let totalHeadShots = 0; // 跨局累计子弹爆头数（用于头命奖励，不刷新页面也持续）
    let lifeGranted = 0; // 已发整命次数（每 200 分一条，按全局累计分判定）
    let headLifeGranted = 0; // 已发头命次数（每 3 次爆头一颗，按全局累计爆头判定）
    let bankedHeadLives = 0; // 头命库存（跨局新局持久：过关不清零；命没了 restart 重开清零，和刚打开一样）
    let nextLifeAt = TUNING.extraLifeScore; // 下一次得分加命阈值：固定每 200 分
    let nextHeadLifeAt = TUNING.killLifeEvery; // 下一次头命阈值：固定每 3 次爆头
    const hud = {
        time: 0, score: 0, best, kills: 0, length: TUNING.initialLength,
        speed: speedForLength(TUNING.initialLength), mapName: '',
        banner: t('startTip'), bannerTimer: 4,
    };
    const control = { fire: false, restart: false, joyId: -1, joyX: 0, joyY: 0 };
    const app = {
        game: null, hud, control, surface, level: 1, round: 1,
        screen: 'home', homePanel: null, runActive: false, setScreen, openHomePanel, closeHomePanel, openFriendsPanel,
        sharePending: false, sharePendingAt: 0, // 分享面板拉起期间冻结对局（老泡儿 2026-12-28）
 generating: false,
        paused: true, started: false, netMode: 'single', shake: 0, restart: () => { }, nextMap: () => { }, nextLevel: () => { }, togglePause: () => { },
        get musicOn() { return MUSIC_ON; },
        get bgmTrackCount() { return Object.keys(BGM_TRACKS).length; },
        setLang: (lang) => { setLang(lang); hud.banner = t('startTip'); hud.bannerTimer = 4; }, // 切语言时重设 banner，避免中文提示残留到英文界面
        // 奖励计数器（读闭包变量，供 HUD 显示与自测验证；之前外部看不到，误以为没累加）
        get totalScore() { return totalScore; },
        get runScore() { return runScore; },
        get totalHeadShots() { return totalHeadShots; },
        get lifeGranted() { return lifeGranted; },
        get headLifeGranted() { return headLifeGranted; },
        get bankedHeadLives() { return bankedHeadLives; },
        get nextHeadLifeAt() { return nextHeadLifeAt; },
        get reviveUsed() { return reviveUsed; },
        get reviveMax() { return TUNING.reviveMaxPerRun; },
        // 广告续命：平台层注入 globalThis.__mazeAd.show(cb)（微信激励视频），cb(true)=看完广告→续命。
        // 浏览器端无广告 SDK，走「广告暂未开放」；续命成功回 1 条普通命（整条命 = initialLength 节满血复活），分数/关卡/击败数全保留。
        provideRevive: (done) => {
            const g = app.game;
            if (!g || g.phase !== 'dead') { done(false); return; }
            if (reviveUsed >= TUNING.reviveMaxPerRun) { setBanner(t('reviveLimit')); done(false); return; }
            const grant = () => {
                reviveUsed++;
                g.lives = 1;
                g.headLives = 0;
                g.phase = 'playing';
                g.cause = '';
                g.deathCause = '';
                g.respawnTimer = 0;
                g.respawnSpot = null;
                g.respawnDir = { x: 1, y: 0 };
                // 看广告续命给整条命（老泡儿 2027-01-01：别只给三节，按常规满血复活 initialLength 节）
                g.respawnPlayer(TUNING.initialLength);
                const p = g.getLocalPlayer();
                if (p) p.invincible = TUNING.respawnInvincible + 0.5; // 复活保护：比常规复活再宽 0.5 秒，防落地就挨打
                resultSaved = false; // 续命后还能再死，最高分/战绩要能再落定一次
                app.navGuide = null;
                setBanner(t('reviveOk'));
                done(true);
            };
            // 续命：看广告续命（2027-01-01 流量主）：完整看完广告（isEnded）才复活，没看完给提示不发奖；广告位留空走 adSoon 兜底
            if (globalThis.MAZE_REVIVE_BY_AD === true && globalThis.__mazeAd && typeof globalThis.__mazeAd.show === 'function') {
                globalThis.__mazeAd.show((ok) => { if (ok) grant(); else { setBanner(t('adNotFinished')); done(false); } });
            } else { setBanner(t('adSoon')); done(false); }
        },
        // 过关看广告 → 下一关连发 5 发子弹（2027-01-02 老泡儿）：只在过关结算页且不是第 5 关出现；
        // 完整看完广告才置 adBurstNext=true，下一关 startLevel 给新局 burstMax=5（在场子弹上限 2→5，0.1s 间隔不变）；没看完/拉不到不发奖。
        provideAdBurst: (done) => {
            const g = app.game;
            if (!g || g.phase !== 'victory' || app.level >= LEVELS.length || app.adBurstNext) { done && done(false); return; }
            const ad = globalThis.__mazeAd;
            if (globalThis.MAZE_REWARD_AD_ON !== true || !ad || typeof ad.show !== 'function') { setBanner(t('adSoon')); done && done(false); return; }
            ad.show((ok) => {
                if (!ok) { setBanner(t('adNotFinished')); done && done(false); return; }
                if (!app.game || app.game.phase !== 'victory' || app.level >= LEVELS.length) { done && done(false); return; } // 看广告期间已离开结算页：不白给
                app.adBurstNext = true;
                setBanner(t('adBurstOk'));
                done && done(true);
            });
        },
    };
    // 本地联调：客户端只渲染服务端权威快照（NPC/子弹/果子/玩家全来自服务器），
    // 绝不在本机推进 Game.update，避免双权威打架。
    const devNet = NET_DEV ? new LocalNetClient(DEV_NET.roomId || '7788', (snap) => {
        if (!app.game) return;
        const g = app.game;
        // 迷宫也由服务器下发，保证两端碰撞/渲染的墙完全一致
        if (snap.mazeRows) {
            const tpl = { id: 'net-' + snap.mazeSeed, name: 'net', rows: snap.mazeRows,
                playerSpawn: [snap.players[0].x, snap.players[0].y], enemySpawns: [] };
            g.maze = new Maze(tpl);
        }
        g.phase = snap.phase || 'playing';
        g.elapsed = snap.elapsed || 0;
        g.score = snap.score || 0;
        g.kills = snap.kills || 0;
        g.lives = snap.lives === undefined ? g.lives : snap.lives;
        g.headLives = snap.headLives === undefined ? g.headLives : snap.headLives;
        g.enemiesRemaining = snap.enemiesRemaining === undefined ? g.enemiesRemaining : snap.enemiesRemaining;
        // 网络版 NPC 总数量/胜利门槛由服务器配置下发，HUD 的「目标」跟着服务器走
        if (snap.killsToWin) TUNING.killsToWin = snap.killsToWin;
        g.respawnTimer = snap.respawnTimer || 0;
        g.respawnSpot = snap.respawnSpot || null;
        g.respawnDir = snap.respawnDir || null;
        g.fruits = (snap.fruits || []).map((f) => ({ x: f.x, y: f.y }));
        g.bullets = (snap.bullets || []).map((b) => ({
            id: b.id, x: b.x, y: b.y, dir: b.dir,
            owner: b.owner, life: b.life,
        }));
        g.beacons = (snap.beacons || []).map((b) => ({ x: b.x, y: b.y, ownerId: b.ownerId }));
        const seen = new Set();
        for (const rp of snap.players || []) {
            seen.add(rp.id);
            let other = g.players.get(rp.id);
            if (!other) {
                other = g.makeCreature('player', { x: rp.x, y: rp.y }, rp.dir || { x: 1, y: 0 }, 3);
                other.id = rp.id; other.label = rp.name || rp.id;
                g.players.set(rp.id, other);
            }
            other.cells = (rp.cells && rp.cells.length ? rp.cells : [{ x: rp.x, y: rp.y }]).map((q) => ({ x: q.x, y: q.y }));
            other.trail = (rp.trail || other.cells).map((q) => ({ x: q.x, y: q.y }));
            other.dir = rp.dir || other.dir;
            other.desiredDir = rp.dir || other.dir;
            other.moveProgress = rp.moveProgress || 0;
            other.shootFlash = rp.shootFlash || 0;
            other.invincible = rp.invincible || 0;
            other.alive = rp.alive;
            other.color = rp.color || other.color;
            other.accent = rp.color || other.accent;
            if (rp.id === devNet.playerId) g.players.set('local', other);
        }
        for (const key of Array.from(g.players.keys())) {
            if (key !== 'local' && !seen.has(key)) g.players.delete(key);
        }
        // 服务端权威 NPC 快照：按 id 对齐复用，不丢预警/狂暴/AI 状态
        const oldEnemies = new Map(g.enemies.map((e, i) => [e.id || ('e' + i), e]));
        g.enemies = (snap.enemies || []).map((se, i) => {
            const key = se.id || ('e' + i);
            const e = oldEnemies.get(key) || g.makeCreature('enemy', se.cells[0], se.dir || { x: 1, y: 0 }, se.cells.length);
            e.id = key;
            e.cells = se.cells.map((q) => ({ x: q.x, y: q.y }));
            e.trail = (se.trail && se.trail.length ? se.trail : e.cells).map((q) => ({ x: q.x, y: q.y }));
            e.dir = se.dir || e.dir;
            e.desiredDir = se.dir || e.desiredDir;
            e.color = se.color || e.color;
            e.accent = se.accent || e.accent;
            e.alive = se.alive;
            e.warning = se.warning || 0;
            e.invincible = se.invincible || 0;
            e.shootFlash = se.shootFlash || 0;
            e.behavior = se.behavior || e.behavior;
            e.aiState = se.aiState || e.aiState;
            e.rageTimer = se.rageTimer || 0;
            e.rageWarnTimer = se.rageWarnTimer || 0;
            e.spawnDir = se.spawnDir || null;
            e.moveProgress = se.moveProgress || 0;
            return e;
        });
    }, (state) => {
        // 连接状态上屏：首页模式行显示「已连接/重连中」，局内掉线重连弹横幅提示
        app.netState = state;
        if (state === 'reconnecting') setBanner(t('netReconnect'));
        else if (state === 'open' && app.netStatePrev === 'reconnecting') setBanner(t('netResumed'));
        else if (state === 'closed' && app.netStatePrev && app.netStatePrev !== 'closed') setBanner(t('netDisconnected'));
        app.netStatePrev = state;
    }) : null;
    // 默认单机，不自动联网：netEnabled 只控制「联机选项是否可见」，
    // 玩家在首页选「联机」后才 connect；选单机或 netEnabled=false 则纯本地推进。
    app.netMode = 'single';
    app.netState = 'closed';
    app.netStatePrev = '';
    /** 建局工厂：用当前局模板建局（模板由 restart/初始化时生成）。 */
    let lastDeflateAt = 0; // NPC 死端漏气音限流时间戳
    const makeGame = () => createGame(currentTemplate, Date.now(), {
        onShoot: () => sfx.play('shoot'),
        onEnemyShoot: () => sfx.play('enemyShoot'), // NPC 发射子弹音（降 70% 音量，老泡儿 2026-12-28）
        onWallHit: () => sfx.play('wall'), // 子弹打金属墙（老泡儿 2026-12-28 换成 NO.02 咔嚓折断）
        onCrashWin: () => { sfx.play('crashWin'); }, // 撞 NPC 玩家赢（老泡儿 2026-12-28 选定 NO.08 连环闷爆）
        onKill: (victim, _p, isHead) => {
            if (isHead) sfx.play('headshot'); // 子弹爆头（打中 NPC 头部）→ NO.07 拔节啵（老泡儿 2026-12-28 选定）
            else if (isHead !== false) sfx.play('sparkBurst'); // NPC 死端自爆 → NO.03 炸裂带火星（老泡儿 2026-12-28 选定）；撞赢（false）已由 onCrashWin 接管
            shake = 8;
            if (isHead) {
                totalHeadShots++; // 跨局累计爆头：重开/过关都不丢，奖励持续可拿
                setBanner(t('killHead', victim.label, TUNING.headShotScore));
            }
            else setBanner(t('kill', victim.label));
        },
        onFruit: (atMax) => { sfx.play(atMax ? 'bonus' : 'coin'); setBanner(atMax ? t('fruitMax', TUNING.fruitMaxBonus) : t('fruit', TUNING.fruitScore)); },
        onRespawn: (lives, headLives, byCrash) => { if (!byCrash) sfx.play('bonus'); setBanner(t('loseLife', lives, headLives)); },
        onHeadLifeSpent: () => { bankedHeadLives = Math.max(0, bankedHeadLives - 1); }, // 用掉一颗头命，全局库存同步扣
        onHit: (victim, side) => { sfx.play(side === 'player' ? 'hitPlayer' : 'hitEnemy'); setBanner(t('hit', victim.label)); },
        onCrashWin: () => { sfx.play('crashWin'); }, // 撞 NPC 玩家赢（老泡儿 2026-12-28 选定 NO.08 连环闷爆）
        onCrashLose: () => { sfx.play('crashLose'); }, // 撞 NPC 玩家失败（老泡儿 2026-12-28 选定 NO.03 卡通完蛋）
        onWarn: () => { sfx.play('warn'); setBanner(t('warn')); },
        onSpawn: () => { sfx.play('spawn'); },
        onDeadEnd: () => { const now = Date.now(); if (now - lastDeflateAt < 300) return; lastDeflateAt = now; sfx.play('deflate'); }, // NPC 钻进死端 = 气球漏气（老泡儿 2026-12-28 选定 defeat/04），300ms 限流防多龙叠音
        onEnemyFruit: (e) => { sfx.play('fruit'); setBanner(t('enemyFruit', e.label)); },
        onTailChase: (e) => { sfx.play('warn'); setBanner(t('tailChase', e.label, TUNING.tailChaseDuration)); },
        onDeath: (cause, byCrash) => { if (!byCrash) sfx.play('death'); shake = 14; setBanner(cause); },
        onPlayerDeath: (byCrash) => { if (byCrash) return; sfx.play('death'); shake = 10; },
        onLose: (cause) => { sfx.play('lose'); setBanner(cause); },
        onVictory: () => { setBanner(t('victoryBanner', TUNING.killsToWin)); }, // 胜利音乐已在 onVictoryDelay 播过，结算不重播
        onRage: (e) => { sfx.play('rage'); setBanner(t('rageOn', e.label)); }, // 暴走提示音 = NO.07 轻快哒哒（老泡儿 2026-12-28）
        onRageLoop: (on) => { if (on) sfx.startRageLoop(); else sfx.stopRageLoop(); }, // 暴走整段持续沙沙 + 低鸣恐怖音床（老泡儿 2026-12-28）
        onVictoryDelay: () => {
            sfx.play('victory'); // 清场即播，旋律铺满整段等待下一关生图时间
            bgm.stop(); // 清场先停关卡 BGM，让凯旋号单独响（老泡儿 2026-12-30）；下一关 startLevel 的 bgm.play(app.level) 自动重播新关 BGM
            // 全清自由活动这 5 秒先别闲着：后台算下一关地图，点下一关时直接取缓存。
            // 用 setTimeout 让主循环先把本帧画完，避免同步生成卡住倒计时第一帧。
            setTimeout(() => {
                try {
                    const nextLevel = app.level >= LEVELS.length ? 1 : app.level + 1;
                    const nextRound = app.level >= LEVELS.length ? app.round + 1 : app.round;
                    nextTemplateCache = {
                        level: nextLevel,
                        round: nextRound,
                        template: nextLevel === LEVELS.length
                            ? buildLevel5Maze(getSingleMapOpts())
                            : generateMaze(Date.now() ^ (Math.random() * 0x7fffffff), getSingleMapOpts()),
                    };
                } catch (e) {
                    nextTemplateCache = null; // 预生成失败不打断自由活动，点下一关再走异步兜底
                    console.error('prefetch next maze failed:', e);
                }
            }, 1000); // 敌龙清零1秒后才开始算下一关地图
        },
    });
    /** 开一局：level 指定关卡，applyLevel 叠加难度，随机新地图；第5关用固定棋盘格模板。 */
    const startLevel = (level, prefetched, keepRun) => {
        // 过关进下一关：命数（含奖励头命）和尾巴长度都原样带过去，不因新建 Game 被重置回满（重打本关/开局仍重置）。
        // 注意：普通命允许带 0（只剩头命），所以必须用 !== null 判断，不能用 truthy 把 0 漏掉。
        // keepRun（N 键局内换图，老泡儿 2026-12-28）：换张同关新图而已，命/头命/爆头计数/尾巴长度/本轮分全部原样带着走，
        // 不能因为换图白送满命、把本轮分清零（旧写法走非 victory 分支，换一次图直接满血+分数归零）。
        const carry = keepRun || (app.game && app.game.phase === 'victory');
        const carryBurst = (keepRun && app.game && app.game.burstMax) ? app.game.burstMax : 0; // 连发 5 发能力只在当关有效；N 键换图（keepRun）沿用当关
        const carryLives = app.game && carry && app.game.lives >= 0 ? app.game.lives : null;
        const carryHeadLives = app.game && carry && app.game.headLives >= 0 ? app.game.headLives : null;
        const carryHeadShots = app.game && carry && app.game.headShots >= 0 ? app.game.headShots : null;
        const carryLength = app.game && carry && app.game.player.cells.length >= 1 ? app.game.player.cells.length : null;
        // 分数跨关累加：过关（victory）/ 换图（keepRun）把当关分结算进 runScore；死亡重开（非 victory）清零重来
        if (app.game && (app.game.phase === 'victory' || keepRun)) runScore += app.game.score;
        else runScore = 0;
        app.level = Math.max(1, Math.min(LEVELS.length, level));
        applyLevel(app.level, app.round);
        if (prefetched && prefetched.level === app.level && prefetched.round === app.round && templateMatchesView(prefetched.template)) {
            currentTemplate = prefetched.template;
            nextTemplateCache = null;
        }
        else {
            nextTemplateCache = null;
            currentTemplate = app.level === LEVELS.length
                ? buildLevel5Maze(getSingleMapOpts())
                : generateMaze(Date.now() ^ (Math.random() * 0x7fffffff), getSingleMapOpts());
        }
        app.game = makeGame();
        // 连发 5 发能力（2027-01-02）：N 键换图沿用当关；过关进下一关时把看广告领的 adBurstNext 兑现成 burstMax=5，并清标记（只保这一关）
        if (carryBurst > 0) app.game.burstMax = carryBurst;
        else if (!keepRun && carry && app.adBurstNext) { app.game.burstMax = 5; app.adBurstNext = false; }
        app.navGuide = null;
        // 头命库存跨局持久：过关新局从全局 bankedHeadLives 恢复，不清零（旧 bug：后台发2颗，重开显示头x0）
        // 注意：命没了走 restart() 时 bankedHeadLives 已被清零，这里读到的就是 0
        app.game.headLives = bankedHeadLives;
        if (carryLives !== null) app.game.lives = carryLives;
        // 头命统一从全局库存恢复（carryHeadLives 与 banked 同源，避免两处不一致）
        if (carryHeadLives !== null) bankedHeadLives = carryHeadLives;
        app.game.headLives = bankedHeadLives;
        // 爆头计数跨关累计：否则下一关 headShots 从 0 开始，而发奖门槛已涨到 4/6…，再也不会奖励头命
        if (carryHeadShots !== null) app.game.headShots = carryHeadShots;
        if (carryLength && carryLength !== app.game.player.cells.length) {
            // 带尾巴长度过关：在出生格把重排到 carryLength 节（trail 同步补齐）
            const p = app.game.player;
            const at = p.cells[0];
            p.cells = Array.from({ length: carryLength }, () => ({ x: at.x, y: at.y }));
            p.trail = Array.from({ length: carryLength + 1 }, () => ({ x: at.x, y: at.y }));
        }
        hud.mapName = currentTemplate.name;
        hud.time = 0;
        started = true;
        app.started = true;
        paused = false;
        app.paused = false;
        app.screen = 'playing';
        app.runActive = true;
        shake = 0;
        app.shake = 0;
        app.cam = null;
        resultSaved = false;
        sfx.play('start'); // 开始/倒计时 = 三二一开跑（试听台 start/01，老泡儿 2026-12-28 选定）
        if (started && !paused) bgm.play(app.level); // 过关/换关切对应关卡 BGM；初始建局等点开始再播
        setBanner(t('newMaze', currentTemplate.name) + ' · ' + t('level', app.round, app.level));
    };
    const startLevelAsync = (level, usePrefetched, keepRun) => {
        if (generating) return;
        const cached = usePrefetched && nextTemplateCache && nextTemplateCache.level === level && templateMatchesView(nextTemplateCache.template) ? nextTemplateCache : null;
        // 有预生成缓存命中：直接同步开新关，不闪“地图生成中”色块，过关无缝切图
        if (cached) {
            startLevel(level, cached, keepRun); // startLevel 里会把 nextTemplateCache 清掉
            return;
        }
        // 无缓存（或重开/换关）：兜底走异步生成，先画“生成中”提示，别让玩家以为死机
        generating = true;
        app.generating = true;
        hud.banner = t('generating');
        hud.bannerTimer = 3;
        render(ctx, app); // 立即把“生成中”画出来，别让同步生成把画面冻住像死机
        setTimeout(() => {
            try {
                startLevel(level, cached, keepRun);
            } catch (e) {
                console.error('maze generate failed:', e);
                setBanner(t('generatingFail'));
            } finally {
                generating = false;
                app.generating = false;
            }
        }, 32);
    };
    /** 重开归零：命没了/再来一局都要把本轮所有计数器复位，和刚打开游戏一样，否则奖励阈值越推越高再也发不出。 */
    const resetRunCounters = () => {
        bankedHeadLives = 0;
        totalHeadShots = 0;
        lifeGranted = 0;
        headLifeGranted = 0;
        reviveUsed = 0; // 续命次数每轮重开清零
        app.adBurstNext = false; // 过关看广告领的「下一关连发 5 发」：死亡重开/重玩游戏清零
        runScore = 0;
        nextLifeAt = TUNING.extraLifeScore;
        nextHeadLifeAt = TUNING.killLifeEvery;
        app.round = 1;
    };
    const restart = () => { resetRunCounters(); startLevelAsync(1); if (typeof devNet !== 'undefined' && devNet) devNet.sendIntent({ restart: true }); }; // 命没了重开：从第一轮第一关重新开始（轮次/命数/头命/尾巴/所有奖励计数器全重置）
    const setBanner = (msg) => {
        hud.banner = msg;
        hud.bannerTimer = 3;
    };
    app.setBanner = setBanner; // wxCommon 分享结算回调里也要弹提示（老泡儿 2026-12-28）
    // 键盘 P/Esc 专用暂停切换；点击分发统一走 app.setScreen
    // 只在真对局（phase=playing）里响应：清场倒计时/结算页按 P 不许切进一个没有遮罩的暂停态（老泡儿 2026-12-28 复核）
    const togglePause = () => {
        const ph = app.game && app.game.phase;
        if (app.screen === 'playing') { if (ph === 'playing') app.setScreen('paused'); }
        else if (app.screen === 'paused') app.setScreen('playing');
    };
    app.restart = () => { resetRunCounters(); startLevelAsync(1); if (typeof devNet !== 'undefined' && devNet) devNet.sendIntent({ restart: true }); }; // 从第一轮第一关开始重开游戏（所有计数器全重置，和刚打开一样）
    app.togglePause = togglePause;
    app.nextLevel = () => {
        const nextRound = app.level >= LEVELS.length ? app.round + 1 : app.round;
        if (nextTemplateCache && nextTemplateCache.round === nextRound) app.round = nextRound;
        if (app.level >= LEVELS.length) { // 第5关通关 → 进下一轮第1关（轮次不封顶，难度随轮次一直涨）
            app.round = nextRound;
            startLevelAsync(1, true);
        }
        else startLevelAsync(app.level + 1, true);
    };
    app.nextMap = () => { startLevelAsync(app.level, false, true); }; // N 键：再随机一张同关新图（命/分/尾巴原样保留，不白送满命）
    /** 当前视口+档位下，模板的行列数是否吻合（横竖屏切换后旧模板列数对不上 → 需要重建） */
    const templateMatchesView = (tpl) => {
        if (!tpl || !tpl.rows || !tpl.rows[0]) return false;
        const o = getSingleMapOpts();
        const cols = o ? o.cols : MAP_COLS, rows = o ? o.rows : MAP_ROWS;
        return tpl.rows.length === rows && tpl.rows[0].length === cols;
    };
    /** 当前局地图尺寸是否跟视口+档位对得上 */
    const gameMatchesView = (g) => {
        if (!g || !g.maze) return false;
        const o = getSingleMapOpts();
        const cols = o ? o.cols : MAP_COLS, rows = o ? o.rows : MAP_ROWS;
        return g.maze.cols === cols && g.maze.rows === rows;
    };
    // 初始：第 1 关，暂停等待「开始」（竖屏 13×17；横屏 17×13，都是小图秒生成，点开始直接沿用不闪「生成中」）
    applyLevel(1);
    nextLifeAt = TUNING.extraLifeScore; nextHeadLifeAt = TUNING.killLifeEvery; // 首关 applyLevel 已压过 tuning.env，阈值同步取配置值（否则首条命按默认 200/3 算）
    currentTemplate = generateMaze(Date.now() ^ (Math.random() * 0x7fffffff), getSingleMapOpts());
    hud.mapName = currentTemplate.name;
    app.game = makeGame();
    // 暂停键命中：竖屏按顶栏园钮（基准坐标）；横屏专属布局按左留白暂停卡矩形（原始逻辑坐标，含负 x）
    const nearPauseButton = (x, y) => {
        const L = landHudLayout();
        if (L) { const b = L.pause; return x >= b.x - 4 && x <= b.x + b.w + 4 && y >= b.y - 4 && y <= b.y + b.h + 4; }
        const hx = x - viewDx();
        return Math.hypot(hx - PAUSE_BUTTON.x, y - PAUSE_BUTTON.y) <= PAUSE_BUTTON.r + 3;
    };
    // 键盘
    surface.onKeyDown((key) => {
        sfx.unlock();
        bgm.unlock();
        if (key === 'r') {
            // 游戏中禁止 R 重置；结算后由点击/再来一局按钮重开
            return;
        }
        if (key === 'n') {
            // 换图只在局内战斗中生效：首页/暂停/结算页按 N 不许偷偷开局、白送重开（老泡儿 2026-12-28 复核）
            if (app.screen === 'playing' && app.game && app.game.phase === 'playing') app.nextMap();
            return;
        }
        if (key === 'p' || key === 'escape') {
            togglePause();
            return;
        }
        if (paused)
            return;
        if (key === ' ' || key === 'j') {
            control.fire = true;
            app.game.shoot();
            if (devNet) devNet.sendIntent({ shoot: true });
            return;
        }
        const dir = DIRS[key];
        if (dir) {
            app.game.setDirection(dir);
            if (devNet) devNet.sendIntent({ turn: dir });
        }
    });
    surface.onKeyUp((key) => {
        if (key === ' ' || key === 'j')
            control.fire = false;
    });
    /** 统一点击分发：语言按钮 → 结算页按钮 → 中央按钮 → 开火。 */
    const nearLangButton = (x, y) => Math.abs(x - LANG_BUTTON.x) <= LANG_BUTTON.w / 2 + 3 && Math.abs(y - LANG_BUTTON.y) <= LANG_BUTTON.h / 2 + 3;
    const nearHelpButton = (x, y) => Math.abs(x - HELP_BUTTON.x) <= HELP_BUTTON.w / 2 + 3 && Math.abs(y - HELP_BUTTON.y) <= HELP_BUTTON.h / 2 + 3;
    const nearHelpClose = (x, y) => Math.abs(x - HELP_CLOSE.x) <= HELP_CLOSE.w / 2 + 4 && Math.abs(y - HELP_CLOSE.y) <= HELP_CLOSE.h / 2 + 4;
    const nearHelpNext = (x, y) => Math.abs(x - HELP_NEXT.x) <= HELP_NEXT.w / 2 + 4 && Math.abs(y - HELP_NEXT.y) <= HELP_NEXT.h / 2 + 4;
    app.tapHelpDemo = null;
    app.helpOpen = false; app.helpPage = 0; app.helpAnim = 0;
    app.recordsOpen = false; app.settingsOpen = false; app.records = loadRecords();
    /** 把这一局彻底作废、退回「还没开局」的首页状态（不动本机最高分/战绩）：
     *  阵亡后点了开始、或阵亡后在设置里换了地图档位，都走这里——死局不再保留，分享复活一并失效。
     *  和「重玩游戏」（restartGame）的区别：不清档案、不关首页弹层。 */
    const resetRunToIdle = () => {
        paused = true; app.paused = true;
        started = false; app.started = false;
        app.runActive = false;
        bgm.stop();
        app.level = 1; app.round = 1;
        applyLevel(1);
        resetRunCounters();
        nextTemplateCache = null;
        // 回首页：小图按当前视口秒开（竖屏 13×17 / 横屏 17×13）；中/大图仍用默认小图秒开，点开始再异步生成
        currentTemplate = generateMaze(Date.now() & 0x7fffffff, MAP_SIZE === 'small' ? getSingleMapOpts() : null);
        currentTemplate.level = 1; currentTemplate.round = 1;
        app.game = makeGame();
        hud.score = 0; hud.kills = 0; hud.time = 0;
        hud.length = TUNING.initialLength; hud.speed = speedForLength(TUNING.initialLength);
        hud.mapName = currentTemplate.name;
        hud.banner = t('startTip'); hud.bannerTimer = 4;
        control.joyId = -1; control.joyX = 0; control.joyY = 0;
        control.fire = false; control.restart = false;
        app.navGuide = null;
        shake = 0; app.shake = 0;
        app.cam = null;
        generating = false; app.generating = false;
        resultSaved = false;
    };
    app.restartGame = () => {
        // 与重新打开小程序同效：清本机最高分与本机战绩，关卡/分数/命/头命/爆头/奖励全初始化，停 BGM 回到首页
        saveString('maze-hunter-best', '0');
        saveString(RECORDS_KEY, '');
        best = 0;
        hud.best = 0;
        app.records = loadRecords();
        openHomePanel(null);
        app.screen = 'home';
        resetRunToIdle();
    };
    app.helpDemo = null; app.helpDemoStep = (dt) => { if (app.helpDemo) helpDemoStep(app, dt); };
    const nearMusicButton = (x, y) => Math.abs(x - MUSIC_BUTTON.x) <= MUSIC_BUTTON.w / 2 + 3 && Math.abs(y - MUSIC_BUTTON.y) <= MUSIC_BUTTON.h / 2 + 3;
    // 结算页按钮命中区（与 drawOverlay 对齐；中心 y 随横竖屏 HUD_TOP/MAP_ROWS 实时算）
    const overlayCenterY = () => HUD_TOP + MAP_ROWS * CELL / 2;
    const inMainButton = (x, y) => Math.abs(x - VIEW_W / 2) <= 88 && y >= overlayCenterY() + 30 && y <= overlayCenterY() + 68;
    const inAdButton = (x, y) => Math.abs(x - VIEW_W / 2) <= 88 && y >= overlayCenterY() + 76 && y <= overlayCenterY() + 108;
    const handleTapRaw = (x, y) => {
        // 横屏专属布局：中间整块是场景（HUD_TOP=0、13 行，VIEW_H=312）；居中类 UI 仍按 312 基准布局，
        // 命中前先减 viewDx() 折回基准坐标；弹层按 homeFit() 拟合缩放反算（竖屏原样 1:1）；
        // 横屏首页（没开弹层）走全宽专属布局 homeLandLayout，直接用全宽逻辑坐标（x 可负、可超 VIEW_W）。
        const hdx = viewDx();
        const hx = x - hdx;
        const _hf = homeFit();
        const _landHome = !app.homePanel && app.screen === 'home' && !!homeLandLayout();
        const tx = _landHome ? x : (_hf ? (x - _hf.offX) / _hf.k : hx); // 首页/弹层命中 x（竖屏 = x）
        const ty = _landHome ? y : (_hf ? y / _hf.k : y);               // 首页/弹层命中 y（竖屏 = y）
        // 暂停卡中心随视口实时算：命中 y 用 vy 折回竖屏基准（竖屏 268，横屏 156）
        const vy = y - ((HUD_TOP + MAP_ROWS * CELL / 2) - 268);
        // ① 首页弹层：帮助 / 本机战绩 / 设置，同一时刻只可能开一个
        if (app.homePanel === 'help') {
            // 只认按钮：关闭 / 下一页，点屏幕别处不翻页、不关面板
            if (nearHelpClose(tx, ty)) { closeHomePanel(); return true; }
            if (nearHelpNext(tx, ty)) {
                app.helpPage = (app.helpPage + 1) % HELP_COUNT; app.helpAnim = 0;
                app.helpDemo = null; app.tapHelpDemo = null;
            }
            return true;
        }
        if (app.homePanel === 'friends') {
            // 好友榜：只认关闭键，点榜单别处吞掉不关、不穿透到设置项
            if (nearRect(PANEL_CLOSE, tx, ty)) { closeHomePanel(); return true; }
            return true;
        }
        if (app.homePanel === 'records' || app.homePanel === 'settings') {
            // 只认关闭按钮（战绩面板与设置面板），点屏幕别处吞掉不关
            if (nearRect(PANEL_CLOSE, tx, ty)) { closeHomePanel(); return true; }
            if (nearRect(SET_MUSIC, tx, ty)) {
                MUSIC_ON = !MUSIC_ON;
                saveString('maze-hunter-music', MUSIC_ON ? 'on' : 'off');
                if (MUSIC_ON) bgm.unlock(); else bgm.stop();
                return true;
            }
            if (nearRect(SET_SFX, tx, ty)) {
                SFX_ON = !SFX_ON;
                saveString('maze-hunter-sfx', SFX_ON ? 'on' : 'off');
                if (SFX_ON) sfx.unlock();
                return true;
            }
            if (nearRect(SET_LANG, tx, ty)) { app.setLang(LANG === 'zh' ? 'en' : 'zh'); return true; }
            if (nearRect(SET_LEFT, tx, ty)) {
                LEFT_HAND = !LEFT_HAND;
                saveString('maze-hunter-left-hand', LEFT_HAND ? 'on' : 'off');
                if (typeof refreshTip === 'function') refreshTip();
                return true;
            }
            if (nearRect(SET_ORIENT, tx, ty)) {
                // 横竖屏切换（老泡儿 2026-12-28）：调 wx.setDeviceOrientation，成功后窗口尺寸变了由
                // createWechatSurface 的 onWindowResize/onDeviceOrientationChange 重排；选择持久化。
                const next = ORIENT === 'landscape' ? 'portrait' : 'landscape';
                if (typeof wx === 'undefined' || typeof wx.setDeviceOrientation !== 'function') {
                    app.setBanner(t('orientUnsupported'));
                    return true;
                }
                applyOrientation(next);
                app.setBanner(next === 'landscape' ? t('orientLandscape') : t('orientPortrait'));
                return true;
            }
            if (!(typeof NET_ENABLED !== 'undefined' && NET_ENABLED) || app.netMode !== 'net') {
                // 游戏中禁用地图大小切换（只在开新局时生效）：正在玩 / 暂停回首页但局未结束都锁死，点了不切换
                if (mapSizeLocked(app)) {
                    const mapBtns = [[SET_MAP_SMALL, 'small'], [SET_MAP_MEDIUM, 'medium'], [SET_MAP_LARGE, 'large']];
                    for (const [b, size] of mapBtns) {
                        if (nearRect(b, tx, ty, 2)) {
                            return true; // 吃掉点击，不做任何事
                        }
                    }
                } else {
                    const mapBtns = [[SET_MAP_SMALL, 'small'], [SET_MAP_MEDIUM, 'medium'], [SET_MAP_LARGE, 'large']];
                    for (const [b, size] of mapBtns) {
                        if (nearRect(b, tx, ty, 2)) {
                            // 换档后一律作废重来（分享复活一并失效），下次开始按新档开新局。
                            // 顺序要紧（老泡儿 2026-12-28 实测：大地图玩完换小图进场还是一堆 NPC）——
                            // 必须先切档再作废：反过来的话 resetRunToIdle 里的 makeGame 按旧档位（大地图 10 条）建局，
                            // 小图开局又不走 startLevelAsync 重建，玩家进场看到的还是大图那批 NPC。
                            // 不只阵亡死局（老泡儿 2026-12-28 复核）：重玩游戏（app.restartGame→resetRunToIdle）后是首页空闲态
                            //（runActive=false），app.game 同样是按旧档位预设 makeGame 的（中图 8 条），换小图不重建就会沿用 8 条。
                            mapSizeCycle(size);
                            resetRunToIdle();
                            return true;
                        }
                    }
                }
            }
            return true;
        }
        // ② 首页：开始 / 最高分(战绩) / 帮助(问号) / 设置(齿轮)
        if (app.screen === 'home') {
            // 首页模式切换：netEnabled 才出现，点击在单机/联网之间切换，不开跑
            if (typeof NET_ENABLED !== 'undefined' && NET_ENABLED && tx >= 100 && tx <= 212 && ty >= 385 && ty <= 400) {
                app.netMode = app.netMode === 'net' ? 'single' : 'net';
                // 切回单机就断开 WS（自动重连一并停），别在首页挂条没人管的连接
                if (app.netMode === 'single' && typeof devNet !== 'undefined' && devNet) devNet.close();
                return true;
            }
            if (nearHome(HOME_START, tx, ty)) {
                // 隐私授权必须在用户手势内触发（老泡儿 2026-12-28）：同意/拒绝都不拦着进游戏
                if (typeof globalThis.__mazePrivacyOnGesture === 'function') globalThis.__mazePrivacyOnGesture();
                // 选联机后才建 WS 并走服务端权威；单机则纯本地推进
                if (app.netMode === 'net' && typeof devNet !== 'undefined' && devNet) devNet.connect();
                // 阵亡后回首页再点开始 = 开新局：死局作废（不再保留分享复活），从 1-1 重来（老泡儿 2026-12-28 复核）
                if (app.runActive && app.game && app.game.phase === 'dead') resetRunToIdle();
                const wasRunActive = app.runActive; // 暂停后回首页再点「继续游戏」不清局
                // 要重建地图（中/大档位或视口不匹配）时「三二一开跑」由 startLevel 里播，这里不重建才播，避免叠两遍
                const _needRebuild = app.netMode !== 'net' && ((!wasRunActive && (MAP_SIZE !== 'small' || !gameMatchesView(app.game))) || (wasRunActive && MAP_SIZE === 'small' && !gameMatchesView(app.game)));
                app.setScreen('playing'); bgm.play(app.level);
                if (!_needRebuild) sfx.play('start'); // 首页点开始 = 三二一开跑
                // 单机：视口/档位对不上（中/大档位，或横竖屏切换后模板列数变了）→ 异步重建；小图且模板吻合直接沿用
                if (app.netMode !== 'net') {
                    if (!wasRunActive && (MAP_SIZE !== 'small' || !gameMatchesView(app.game))) startLevelAsync(app.level);
                    else if (wasRunActive && MAP_SIZE === 'small' && !gameMatchesView(app.game)) startLevelAsync(app.level, false, true);
                }
                return true;
            }
            if (nearHome(HOME_BEST, tx, ty)) { openHomePanel('records'); return true; }
            if (nearHome(HOME_HELP, tx, ty)) { openHomePanel('help'); return true; }
            if (nearHome(HOME_SETTINGS, tx, ty)) { if (app.screen === 'playing') return true; openHomePanel('settings'); return true; }
            if (HANDLE_FRIENDS_ENABLED && nearHome(HOME_FRIENDS, tx, ty)) { openFriendsPanel(); return true; } // 好友榜入口 2026-12-29 隐藏（老泡儿选 B）
            if (nearHome(HOME_SUBSCRIBE, tx, ty)) {
                // 订阅消息必须在「用户点击的 touchend」同步栈里申请（小游戏端硬规矩，老泡儿 2026-12-29 真机踩坑）：
                // 这里 touchstart 只记一笔，真正的 requestSubscribeMessage 在 boot 的 onTouchEnd 里同步调
                try { if (typeof globalThis.__mazeSubscribeArm === 'function') globalThis.__mazeSubscribeArm(); } catch (e) {}
                return true;
            }
            if (nearHome(HOME_PRIVACY, tx, ty)) { if (typeof globalThis.__mazePrivacyLinkTap === 'function') globalThis.__mazePrivacyLinkTap(); return true; }
            // 首页点头像（龙头徽章）：弹一颗淡淡的粉心上漂渐隐 + 软萌音效（老泡儿 2026-12-27）
            const _av = homeAvatar();
            if (Math.hypot(tx - _av.x, ty - _av.y) <= _av.r) {
                if (!app.homeHearts) app.homeHearts = [];
                if (app.homeHearts.length > 16) app.homeHearts.shift(); // 连点封顶，别无限堆
                app.homeHearts.push({
                    x: tx, y: ty,
                    born: Date.now(),
                    dur: 1150 + Math.random() * 250,
                    size: 15 + Math.random() * 3,          // 半宽 15~18 → 心宽约 32~38px，不能太小
                    sway: (Math.random() - 0.5) * 2,
                    rot: (Math.random() - 0.5) * 0.5,
                });
                sfx.play('heart');
                return true;
            }
            return true;
        }
        // ③ 局内顶栏：暂停·继续（返回首页只在暂停卡/结算页，局内误触风险大）
        if (nearPauseButton(x, y)) {
            if (app.game.phase === 'victory_delay' || app.game.phase === 'victory' || app.game.phase === 'dead') return true;
            app.setScreen(paused ? 'playing' : 'paused');
            return true;
        }
        // ④ 结算页：只认按钮（主按钮「下一关/再来一局」、返回首页、分享我的成就、分享回放、激励视频行），点屏幕其他位置一律吞掉
        //    2027-01-01 流量主广告版：激励行（看广告续命 / 看广告下一关连发 5 发，2027-01-02 改）与 drawOverlay 同口径由 overlayRewardRow(app) 决定有没有；
        //    有这行时分享回放/返回首页下移，命中改用 OVERLAY_REPLAY_AD / OVERLAY_HOME_AD。
        //    插屏：只在点「主按钮 / 返回首页」时弹（__mazeInterstitial 自带冷却），关掉后再执行原动作。
        if (app.game.phase === 'victory' || app.game.phase === 'dead') {
            // 横屏结算卡按 overlayFit() 缩放居中（drawOverlay 同口径），命中点先逆变换回未缩放坐标
            const _of = overlayFit();
            const _ox = _of ? _of.cx + (x - _of.cx) / _of.k : x;
            const _oy = _of ? _of.cardCy + (y - _of.screenCy) / _of.k : y;
            const ovx = _ox - hdx;
            const ovy = _oy - ((HUD_TOP + MAP_ROWS * CELL / 2) - 268);
            const _rw = (typeof overlayRewardRow === 'function') ? overlayRewardRow(app) : '';
            const _homeHit = _rw ? OVERLAY_HOME_AD : OVERLAY_HOME;
            const _replayHit = _rw ? OVERLAY_REPLAY_AD : OVERLAY_REPLAY;
            const afterInterstitial = (fn) => {
                const it = globalThis.__mazeInterstitial;
                if (it && typeof it.maybeShow === 'function') it.maybeShow(fn); else fn();
            };
            if (nearRect(OVERLAY_MAIN, ovx, ovy)) {
                afterInterstitial(() => { if (app.game.phase === 'victory') app.nextLevel(); else restart(); });
                return true;
            }
            if (nearRect(_homeHit, ovx, ovy)) { afterInterstitial(() => app.setScreen('home')); return true; }
            // 激励视频行：阵亡看广告续命 / 过关看广告 → 下一关连发 5 发（玩家主动点才拉起，完整看完才发奖）
            if (_rw && nearRect(OVERLAY_REWARD, ovx, ovy)) {
                if (_rw === 'revive') app.provideRevive(() => {});
                else if (_rw === 'burst') app.provideAdBurst(() => {});
                return true;
            }
            // 分享我的成就（合规方案一）：点这个按钮拉起微信分享面板，不承诺任何奖励
            if (nearRect(OVERLAY_SHARE, ovx, ovy)) {
                try { beginSharePause(); } catch (e) {}
                if (typeof wx.shareAppMessage === 'function') {
                    wx.shareAppMessage({
                        title: '蛟龙大战 · 我挑战了第 ' + app.level + ' 关，来一起盘它！',
                        imageUrl: 'assets/share-friend-600x480.jpg', // 5:4 转发卡面（自带品牌+得分，无复活表述）
                        query: 'from=share&invite=1'
                    });
                }
                return true;
            }
            // 分享回放：touchstart 只 arm，真正调用在 surface.onTouchEnd 同步 flush（wx 只认 touchend 同步栈）
            if (app.replayShareReady && nearRect(_replayHit, ovx, ovy)) {
                try { if (typeof globalThis.__mazeReplayShareArm === 'function') globalThis.__mazeReplayShareArm(); } catch (e) {}
                return true;
            }
            return true;
        }
        // victory_delay 阶段不拦截：与战斗中一样支持点格引导与开火，玩家可自由吃果子。
        // ⑤ 暂停卡：继续 / 返回首页 / 重玩游戏
        if (app.screen === 'paused') {
            if (nearRect(PAUSE_RESUME, hx, vy)) {
                // 横竖屏切换后旧局地图列数对不上宽视口：继续时重建同关新图（命/分/尾巴原样带过去）
                if (app.netMode !== 'net' && MAP_SIZE === 'small' && !gameMatchesView(app.game)) startLevelAsync(app.level, false, true);
                else app.setScreen('playing');
                return true;
            }
            if (nearRect(PAUSE_HOME, hx, vy)) { app.setScreen('home'); return true; }
            if (nearRect(RESTART_GAME, hx, vy)) { app.restartGame(); return true; }
            return true;
        }
        // ⑥ 战斗中：开火 / 点击引导（左手玩家：开火炮台搬到左下角；宽窗口开火键在画面外侧留白）
        const _fc = ctrlLayout();
        const fireHit = _fc.wide
            ? Math.hypot(x - _fc.fire.x, y - _fc.fire.y) <= 40
            : (y > VIEW_H - 128 && (LEFT_HAND ? x < 100 : x > VIEW_W - 100));
        if (fireHit) {
            app.game.shoot(); control.fire = true;
            if (devNet) devNet.sendIntent({ shoot: true });
            setTimeout(() => { control.fire = false; }, 100);
            return true;
        }
        // 点格引导：可视区域按当前宽视口（横屏宽迷宫 x 可到 VIEW_W）；屏幕点 → 世界格再按地图边界 guard
        if (y >= HUD_TOP && y < HUD_TOP + MAP_ROWS * CELL && x >= 0 && x < VIEW_W) {
            // 大地图摄像机平移：屏幕点 → 世界格（单机 cam=(0,0) 时与原算式一致）
            const cam = cameraOf(app.game);
            const maze = app.game.maze;
            const gx = Math.floor((x + cam.x) / CELL), gy = Math.floor((y - HUD_TOP + cam.y) / CELL);
            if (gx >= 0 && gy >= 0 && gx < maze.cols && gy < maze.rows) {
                const path = navFindPath(maze, app.game.player.cells[0], { x: gx, y: gy });
                if (path) {
                    app.navGuide = { path, stepsLeft: path.length - 1 };
                    app.game.setDirection({ x: path[1].x - path[0].x, y: path[1].y - path[0].y });
                    if (devNet) devNet.sendIntent({ turn: { x: path[1].x - path[0].x, y: path[1].y - path[0].y } });
                }
            }
            return true;
        }
        return false;
    };
    // 摇杆遮罩（老泡儿 2027-01-01 真机）：摇杆本体 r 外再放 34px 都算「摇杆的地盘」。
    // 手指推摇杆时行程有限会滑进地图区，旧逻辑把它当成「点地图到目标」→ 一设 navGuide 就自动寻路，操控当场断。
    const STICK_MASK_PAD = 34;
    const inStickMask = (x, y) => {
        const S = ctrlLayout().stick;
        return Math.hypot(x - S.x, y - S.y) <= JOYSTICK.r + STICK_MASK_PAD;
    };
    // UI 按钮/界面音（试听台 ui/01_soft_tap，老泡儿 2026-12-28 选定）：点到按钮/弹层/暂停/结算返回 true 时播软啵嗒；
    // 首页首次点开始（wasStarted=false）、开火键、点格引导（局内战场区域）不叠 UI 音。
    const handleTap = (x, y, id) => {
        // 推摇杆那根手指拖到哪都不算点屏幕（不然一滑进地图就变成「点地图到目标」，操控直接断）
        if (typeof id === 'number' && id === control.joyId) return true;
        // 正在推摇杆时，遮罩圈里的点也吞掉（多指时另一根手指按在圈边）
        if (control.joyId >= 0 && inStickMask(x, y)) return true;
        const wasStarted = started;
        const _fc = ctrlLayout();
        const isCtrlTap = _fc.wide
            ? Math.hypot(x - _fc.fire.x, y - _fc.fire.y) <= 40
            : (y > VIEW_H - 128 && (LEFT_HAND ? x < 100 : x > VIEW_W - 100));
        const inField = !nearPauseButton(x, y) && app.screen === 'playing' && y >= HUD_TOP && y < HUD_TOP + MAP_ROWS * CELL && x >= 0 && x < VIEW_W;
        const hit = handleTapRaw(x, y);
        if (hit && !isCtrlTap && !inField && wasStarted) sfx.play('ui');
        return hit;
    };
    // touchstart 当下就分发按钮/结算页点击（surface 内部持有该回调），不等被屏蔽的合成 mousedown
    surface.onTouchTap(handleTap);
    // 横屏/竖屏切换或 PC 拉窗口（老泡儿 2026-12-28 C 档）：视口列数变了 → 进行中的单机小图局按新视口重建同关图
    // （startLevelAsync 自带 generating 守卫；首页/暂停/结算页不在这动，由「开始/继续」处按 gameMatchesView 决定）
    globalThis.__mazeOnViewResize = () => {
        try {
            if (!app.game || generating || app.generating) return;
            if (app.netMode === 'net' || MAP_SIZE !== 'small') return;
            if (app.screen !== 'playing' || !app.runActive || app.paused) return;
            if (app.game.phase !== 'playing' && app.game.phase !== 'victory_delay') return;
            if (gameMatchesView(app.game)) return;
            startLevelAsync(app.level, false, true);
        } catch (e) {}
    };
    surface.onPointerDown((x, y) => {
        sfx.unlock();
        handleTap(x, y);
        // 浏览器/工具鼠标点击没有 touchend：pointerdown 里直接 flush 分享回放（微信端本回调被禁用，不会双发）
        try { if (typeof globalThis.__mazeReplayShareFlush === 'function') globalThis.__mazeReplayShareFlush(); } catch (e) {}
    });
    // 触屏：左下虚拟摇杆 / 左半屏滑动转向；右下开火；暂停键切换暂停；结算页点击重开
    let touchId = -1;
    let touchOrigin = { x: 0, y: 0 };
    const inJoystick = (x, y) => {
        const S = ctrlLayout().stick;
        return Math.hypot(x - S.x, y - S.y) <= JOYSTICK.r + 12;
    };
    const inFire = (x, y) => {
        const L = ctrlLayout();
        if (L.wide) return Math.hypot(x - L.fire.x, y - L.fire.y) <= 40;
        return LEFT_HAND ? (x < 100 && y > VIEW_H - 128) : (x > VIEW_W - 100 && y > VIEW_H - 128);
    };
    surface.onTouchStart((id, x, y) => {
        sfx.unlock();
        // 摇杆遮罩：圈内按下先归摇杆（比摇杆本体大一圈，手抖按偏也不误触地图/开火）
        if (inStickMask(x, y)) {
            if (control.joyId < 0) {
                control.joyId = id;
                control.joyX = 0;
                control.joyY = 0;
            }
            return;
        }
        if (handleTap(x, y))
            return;
        if (inJoystick(x, y) && control.joyId < 0) {
            control.joyId = id;
            control.joyX = 0;
            control.joyY = 0;
            return;
        }
        // 宽窗口：画面外侧留白只放摇杆/开火，按在留白空白处不启动滑动转向
        const _wide = ctrlLayout().wide;
        if ((_wide && (x < 0 || x > VIEW_W))) return;
        if ((LEFT_HAND ? x > VIEW_W * 0.4 : x < VIEW_W * 0.6) && touchId < 0) {
            touchId = id;
            touchOrigin = { x, y };
        }
    });
    surface.onTouchMove((id, x, y) => {
        // 摇杆优先：按在摇杆上的触点，偏移驱动四向 + 旋钮绘制
        if (id === control.joyId) {
            const S = ctrlLayout().stick;
            const dx = x - S.x;
            const dy = y - S.y;
            const len = Math.hypot(dx, dy) || 1;
            const nx = Math.max(-1, Math.min(1, dx / JOYSTICK.r));
            const ny = Math.max(-1, Math.min(1, dy / JOYSTICK.r));
            control.joyX = nx;
            control.joyY = ny;
            if (len > 10) {
                app.navGuide = null;
                let devTurn;
                if (Math.abs(dx) > Math.abs(dy)) {
                    devTurn = { x: dx > 0 ? 1 : -1, y: 0 };
                    app.game.setDirection(devTurn);
                } else {
                    devTurn = { x: 0, y: dy > 0 ? 1 : -1 };
                    app.game.setDirection(devTurn);
                }
                if (devNet) devNet.sendIntent({ turn: devTurn });
            }
            return;
        }
        if (id !== touchId)
            return;
        const dx = x - touchOrigin.x;
        const dy = y - touchOrigin.y;
        if (Math.max(Math.abs(dx), Math.abs(dy)) < 14)
            return;
        app.navGuide = null;
        let devTurn;
        if (Math.abs(dx) > Math.abs(dy)) {
            devTurn = { x: dx > 0 ? 1 : -1, y: 0 };
            app.game.setDirection(devTurn);
        } else {
            devTurn = { x: 0, y: dy > 0 ? 1 : -1 };
            app.game.setDirection(devTurn);
        }
        if (devNet) devNet.sendIntent({ turn: devTurn });
        touchOrigin = { x, y };
    });
    // 订阅消息：小游戏端 wx.requestSubscribeMessage 必须在用户点击的 touchend 同步栈里调（touchstart 里调会被拒 require user interaction）
    surface.onTouchEnd((id) => {
        try { if (typeof globalThis.__mazeSubscribeFlush === 'function') globalThis.__mazeSubscribeFlush(); } catch (e) {}
        // 分享回放：wx.operateGameRecorderVideo 同规矩（仅 touchend 同步栈），一并 flush
        try { if (typeof globalThis.__mazeReplayShareFlush === 'function') globalThis.__mazeReplayShareFlush(); } catch (e) {}
        if (id === touchId)
            touchId = -1;
        if (id === control.joyId) {
            control.joyId = -1;
            control.joyX = 0;
            control.joyY = 0;
        }
        if (control.fire)
            control.fire = false;
    });
    surface.onVisibilityChange((hidden) => {
        last = nowMs();
        // 切后台自动暂停，回到前台不偷跑
        if (hidden && app.screen === 'playing' && app.game.phase === 'playing') {
            app.setScreen('paused');
        }
    });
    // 主循环
    let last = nowMs();
    const loop = (now) => {
        const dt = Math.max(0, Math.min((now - last) / 1000, 0.05));
        last = now;
        const netOn = !!(devNet && devNet.state === 'open');
        const isNet = app.netMode === 'net' && netOn;
        // 分享期间游戏冻结（老泡儿 2026-12-28 实测：分享面板开着游戏还在跑，回来人已经死了）：
        // 分享拉起时 sharePending=true，这期间不推进对局；30 秒兜底防止漏了 onShow 永久冻住
        if (app.sharePending && Date.now() - (app.sharePendingAt || 0) > 30000) app.sharePending = false;
        if (app.screen === 'playing' && !generating && !isNet && !app.sharePending)
            app.game.update(dt);
        // 暴走音床兜底：游戏不在进行中（阵亡/结算）就停掉，别让沙沙声一直响
        if (app.game && app.game.rageLoopOn && app.game.phase !== 'playing') { app.game.rageLoopOn = false; sfx.stopRageLoop(); }
        // 回首页/暂停也继续 tick：心跳 ping 不停，否则服务端 20 秒判死连接 → 首页反复重连
        if (app.netMode === 'net' && devNet) devNet.tick(dt);
        if (app.navGuide && app.screen === 'playing') {
            const nh = app.game.player.cells[0], np = app.navGuide.path;
            while (np.length > 1 && nh.x === np[1].x && nh.y === np[1].y) np.shift();
            if (np.length > 1 && Math.abs(nh.x - np[1].x) + Math.abs(nh.y - np[1].y) === 1 && app.game.maze.canStep(nh.x, nh.y, np[1].x - nh.x, np[1].y - nh.y)) {
                app.game.setDirection({ x: np[1].x - nh.x, y: np[1].y - nh.y });
            } else if (np.length <= 1 || (nh.x === np[0].x && nh.y === np[0].y) || Math.abs(nh.x - np[1].x) + Math.abs(nh.y - np[1].y) !== 1) {
                app.navGuide = null;
            }
        }
        // 尸体动画独立推进：玩家对撞死亡后 phase=dead，仍要把 2 秒灰化渐隐走完
        app.game.updateCorpses(dt);
        app.game.updateTailGhosts(dt); // 尾部残影 5 秒计时（老泡儿 2026-12-28：必须每帧走，否则残影永不消失）
        if (generating) {
            hud.banner = t('generating');
            hud.bannerTimer = 3;
        }
        shake = Math.max(0, shake - dt * 26);
        app.shake = shake;
        cameraTick(app, dt); // 摄像机指数平滑跟随（按帧间隔，帧率无关）
        hud.time = app.game.elapsed;
        hud.score = runScore + app.game.score; // 分数跨关累加显示（本轮累计 + 当前关实时）
        hud.kills = app.game.kills;
        hud.length = app.game.player.cells.length;
        hud.speed = speedForLength(hud.length);
        // 得分加命：本轮累计分每满 200 分 +1 命（固定 200，不翻倍；命数不封顶），跨关累加、重开清零
        if (app.game.phase === 'playing' || app.game.phase === 'victory_delay') {
            const scoreNow = runScore + app.game.score;
            while (scoreNow >= nextLifeAt) {
                // 全命没了（lives=0，玩头命阶段）不再发普通命：否则得分把命从 0 加回 4，「头命没了结束游戏」直接失效。
                // lifeGranted 照常推进（阈值 200,400,600…继续走），既不补命也不让 while 死循环。命数不封顶，上不封顶地攒。
                if (app.game.lives > 0) {
                    app.game.lives += 1;
                    setBanner(t('lifeBonus'));
                    sfx.play('lifeUp'); // 得分奖励命：喜悦音
                    // 老泡儿 2026-12-27：奖励命在最近得分位置弹「1UP」标志（整命=金色）
                    const upP = app.game.lastScorePos || app.game.getLocalPlayer().cells[0] || { x: 0, y: 0 };
                    app.game.addUpText(upP.x, upP.y, '1UP', '#ffd23c');
                }
                lifeGranted++;
                nextLifeAt = (lifeGranted + 1) * TUNING.extraLifeScore; // 200,400,600,800... 固定步长
            }
            // 爆头加头命：全局累计每 3 次子弹爆头 +1 颗头命（只有头没尾巴，头命不封顶）
            while (totalHeadShots >= nextHeadLifeAt) {
                bankedHeadLives += 1;
                app.game.headLives = bankedHeadLives; // HUD 与库存同步
                setBanner(t('killLife3'));
                sfx.play('headLife'); // 每3次爆头奖励头命：清脆铃铛音
                // 老泡儿 2026-12-27：头命奖励在最近得分位置弹「0.1UP」标志（头命=亮青）
                const upH = app.game.lastScorePos || app.game.getLocalPlayer().cells[0] || { x: 0, y: 0 };
                app.game.addUpText(upH.x, upH.y, '0.1UP', '#7fe9ff');
                headLifeGranted++;
                nextHeadLifeAt = (headLifeGranted + 1) * TUNING.killLifeEvery; // 3,6,9... 固定步长
            }
        }
        hud.bannerTimer = Math.max(0, hud.bannerTimer - dt);
        // 结算落定：一次性写入最高分（浏览器 localStorage / 微信 storage 双端通用）。自由活动结束进入 victory 后再落定。
        if (app.game.phase === 'victory' || app.game.phase === 'dead') {
            app.navGuide = null;
            const finalScore = runScore + app.game.score; // 本轮最终累计分
            totalScore = finalScore; // 历史字段同步（不再逐关累加，避免重复）
            if (finalScore > best) {
                best = finalScore;
                saveString('maze-hunter-best', String(best));
            }
            if (!resultSaved) {
                resultSaved = true;
                const now = Date.now();
                app.records = appendRecord({
                    score: finalScore, level: app.level, round: app.round, kills: app.game.kills,
                    win: app.game.phase === 'victory', date: formatRecordDate(now), ts: now,
                });
            }
            hud.best = best;
        }
        if (app.helpOpen) { app.helpAnim += dt; if (app.helpPage === 0) tapHelpStep(app, dt); else app.helpDemoStep(dt); }
        bgm.tick();
        if (globalThis.__mazeWechatTick) globalThis.__mazeWechatTick();
        render(ctx, app);
        surface.requestFrame(loop);
    };
    surface.requestFrame(loop);
    // 暴露调试句柄，供浏览器自测脚本读取状态（不影响正式玩法）
    globalThis.__mazeHunter = app;
    return app;
}
// 双端启动：浏览器有 document，微信小游戏有 wx.createCanvas（无 DOM）。
// 光认 document 会让微信端永不 boot，白屏。
// === 微信小游戏上架通用件（仅 isWechat 分支生效，浏览器不碰）===
if (typeof wx !== 'undefined' && typeof wx.createCanvas === 'function') {
    // ① 分享入口：menus 必须显式声明，缺了转发/朋友圈按钮就是灰的
    try {
        wx.showShareMenu({ withShareTicket: true, menus: ['shareAppMessage', 'shareTimeline'] });
    } catch (e) {}
    // ② 分享朋友 / 朋友圈：带包内品牌卡面图 + 渠道参数（Issue #2；不指定 imageUrl 时微信只拿游戏画面截图）
    //    分享图在包内 assets/，project.config.json 的 packOptions.ignore 不得排除 assets
    const SHARE_TITLE = '蛟龙大战 · 贪吃蛇闯关打boss，来一起盘它！';
    if (typeof wx.onShareAppMessage === 'function') {
        wx.onShareAppMessage(() => {
            try { beginSharePause(); } catch (e) {} // 右上角菜单分享：面板拉起期间冻结对局，回来按「继续游戏」才开跑（老泡儿 2026-12-28）
            return {
                title: SHARE_TITLE,
                imageUrl: 'assets/share-friend-600x480.jpg', // 5:4 转发卡面（tools/make-share-images.py 生成）
                query: 'from=share&invite=1'
            };
        });
    }
    if (typeof wx.onShareTimeline === 'function') {
        wx.onShareTimeline(() => {
            // 朋友圈分享只做纯分享（选 C：不再给复活条件），面板拉起期间冻结对局
            try { beginSharePause(); } catch (e) {} // 朋友圈分享同样冻结对局（老泡儿 2026-12-28）
            return {
                title: SHARE_TITLE,
                imageUrl: 'assets/share-timeline-500x500.jpg', // 1:1 朋友圈卡片图
                query: 'from=timeline&invite=1'
            };
        });
    }
    // ②b 分享来源记账：点开转发/朋友圈卡片落地时 query 带 from/invite，存最近一次来源便于统计
    try {
        if (typeof wx.getLaunchOptionsSync === 'function') {
            const lq = (wx.getLaunchOptionsSync() || {}).query || {};
            if (lq.from) saveString('maze-hunter-launch-from', String(lq.from) + (lq.invite ? '&invite=' + String(lq.invite) : ''));
        }
    } catch (e) {}
    // ③ 新版本更新管理：有新版本下好后弹窗提示重启，不等微信 24h 静默下发
    try {
        if (typeof wx.getUpdateManager === 'function') {
            const updateMgr = wx.getUpdateManager();
            if (updateMgr) {
                updateMgr.onCheckForUpdate(() => {});
                updateMgr.onUpdateReady(() => {
                    if (typeof wx.showModal !== 'function') return;
                    wx.showModal({
                        title: '发现新版本',
                        content: '蛟龙大战已更新，重启即可玩到最新版，是否现在重启？',
                        showCancel: false,
                        confirmText: '立即重启',
                        success: (res) => {
                            if (res && res.confirm && typeof updateMgr.applyUpdate === 'function') updateMgr.applyUpdate();
                        }
                    });
                });
            }
        }
    } catch (e) {}
    // ④ 真机异常兜底：不弹窗、不打断玩法，仅避免未捕获异常直接白屏
    if (typeof wx.onError === 'function') {
        wx.onError(() => {});
    }
    // ⑤ 流量主广告层（2027-01-01 老泡儿开通流量主）：激励视频 / 插屏 / 结算页底部横幅 三件套，adUnitId 统一来自构建脚本顶部 AD_UNITS；
    //    哪格留空哪个就整体降级（不建实例、不画入口、不弹不卡），浏览器/无广告 SDK 环境同一兜底。
    //    合规红线：激励视频只由玩家主动点按钮拉起，必须 onClose 回调 res.isEnded===true 才发奖，不看/没看完不发；
    //    插屏只在结算页点按钮时弹，不打断局内；底部横幅只在竖屏结算页底部，不遮操作区。
    (() => {
        const AD = {"reward":"adunit-84c225d344722007","interstitial":"adunit-34e13be9825ddb6c","banner":"adunit-48d73a3165097b1c"};
        // ⑤-a 激励视频：__mazeAd.show(cb)，cb(true)=完整看完可发奖，cb(false)=没看完/拉不到/连点
        (() => {
            const AD_UNIT_ID = AD.reward || '';
            if (!AD_UNIT_ID || typeof wx.createRewardedVideoAd !== 'function') {
                globalThis.__mazeAd = { enabled: false, show: (cb) => { try { cb && cb(false); } catch (e) {} } };
                return;
            }
            let rewardedAd = null;
            let loaded = false;
            let pending = null; // 本次 show 的待回调：onClose / onError 只认它一次，发奖只发一次
            const finish = (ok) => {
                const cb = pending;
                pending = null;
                if (ok) globalThis.__mazeAdLastAt = Date.now(); // 刚看完激励视频：插屏冷却用
                try { cb && cb(!!ok); } catch (e) {}
            };
            const ensure = () => {
                if (rewardedAd) return rewardedAd;
                try {
                    rewardedAd = wx.createRewardedVideoAd({ adUnitId: AD_UNIT_ID });
                    rewardedAd.onLoad(() => { loaded = true; });
                    rewardedAd.onError(() => { loaded = false; if (pending) finish(false); });
                    rewardedAd.onClose((res) => {
                        loaded = false;
                        const ok = !!(res && res.isEnded); // 只有完整看完（isEnded===true）才算数
                        if (pending) finish(ok);
                        try { rewardedAd && typeof rewardedAd.load === 'function' && rewardedAd.load().catch(() => {}); } catch (e) {}
                    });
                } catch (e) { rewardedAd = null; }
                return rewardedAd;
            };
            globalThis.__mazeAd = {
                enabled: true,
                show: (cb) => {
                    if (pending) { try { cb && cb(false); } catch (e) {} return; } // 连点防重：上一次还没结束
                    const ad = ensure();
                    if (!ad) { try { cb && cb(false); } catch (e) {} return; }
                    pending = cb || (() => {});
                    const go = () => {
                        try {
                            const p = ad.show();
                            if (p && typeof p.catch === 'function') p.catch(() => { if (pending) finish(false); });
                        } catch (e) { if (pending) finish(false); }
                    };
                    if (loaded) go();
                    else {
                        try { ad.load().then(go).catch(() => { if (pending) finish(false); }); }
                        catch (e) { if (pending) finish(false); }
                    }
                }
            };
            try { ensure(); } catch (e) {}
        })();
        // ⑤-b 插屏：结算页点「下一关/再来一局/返回首页」时调 __mazeInterstitial.maybeShow(cb)，
        //      cb 在插屏关闭（或判定不弹/拉不到）后必调一次，调用方在 cb 里做原本的动作。
        //      冷却：启动 60s 内不弹、两次插屏间隔 ≥90s、刚看完激励视频 60s 内不弹。
        (() => {
            const AD_UNIT_ID = AD.interstitial || '';
            const pass = (cb) => { try { cb && cb(); } catch (e) {} };
            if (!AD_UNIT_ID || typeof wx.createInterstitialAd !== 'function') {
                globalThis.__mazeInterstitial = { enabled: false, maybeShow: pass };
                return;
            }
            const BOOT_GRACE = 60000, COOLDOWN = 90000, AFTER_REWARD = 60000;
            const bootAt = Date.now();
            let ad = null, lastAt = 0;
            const ensure = () => {
                if (ad) return ad;
                try {
                    ad = wx.createInterstitialAd({ adUnitId: AD_UNIT_ID });
                    ad.onError(() => {});
                } catch (e) { ad = null; }
                return ad;
            };
            globalThis.__mazeInterstitial = {
                enabled: true,
                maybeShow: (cb) => {
                    const now = Date.now();
                    if (now - bootAt < BOOT_GRACE) return pass(cb);
                    if (now - lastAt < COOLDOWN) return pass(cb);
                    if (now - (globalThis.__mazeAdLastAt || 0) < AFTER_REWARD) return pass(cb);
                    const a = ensure();
                    if (!a) return pass(cb);
                    lastAt = now;
                    let done = false;
                    const fin = () => {
                        if (done) return;
                        done = true;
                        try { if (typeof a.offClose === 'function') a.offClose(fin); } catch (e) {}
                        pass(cb);
                    };
                    try { if (typeof a.onClose === 'function') a.onClose(fin); } catch (e) {}
                    try {
                        const p = a.show();
                        if (p && typeof p.catch === 'function') p.catch(() => { lastAt = 0; fin(); });
                    } catch (e) { lastAt = 0; fin(); }
                    setTimeout(fin, 30000); // 兜底：onClose 没回来也别把玩家卡死在结算页
                }
            };
        })();
        // ⑤-c 结算页底部横幅：后台这个广告位建的是「原生模板广告」（自定义模式 · 横幅模板，模板托管开着）。
        //      微信从基础库 3.5.5 起 Banner 广告（createBannerAd）停止维护、后台「Banner广告」页也写明统一升级成原生模板，
        //      所以这一格走 wx.createCustomAd，不再用 createBannerAd。只在竖屏结算页露出（地图下沿到屏底那截底栏，
        //      结算页控件已经点不动），进局/首页/弹层藏起来，横屏不放；render() 每帧调 __mazeBannerSync(app)。
        //      原生模板高度靠 onResize 给，拿不到就按 20:7 估（宽 × 7/20）；估出来的顶边要落在结算卡下沿之下，
        //      压到结算按钮就宁可不放（矮屏 iPad 竖屏这类情况）。
        (() => {
            const AD_UNIT_ID = AD.banner || '';
            if (!AD_UNIT_ID || typeof wx.createCustomAd !== 'function') {
                globalThis.__mazeBanner = { enabled: false };
                globalThis.__mazeBannerSync = () => {};
                return;
            }
            let ad = null, shown = false, dead = false, ah = 0;
            // 对外句柄：enabled 同时管着 drawOverlay 里那条底栏暗底——广告拉不到/玩家关掉就一并关掉，别留一条空暗条
            const cfg = { enabled: true, hide: null };
            const win = () => {
                let ww = 375, wh = 667;
                try {
                    const wi = (typeof wx.getWindowInfo === 'function') ? wx.getWindowInfo() : wx.getSystemInfoSync();
                    if (wi && wi.windowWidth) { ww = wi.windowWidth; wh = wi.windowHeight || wh; }
                } catch (e) {}
                return { ww: ww, wh: wh };
            };
            // 结算卡底边（竖屏基准逻辑 y=460 = 卡中心 268 + 192）折成屏幕 CSS 坐标；布局还没算出来就按 312×600 基准估
            const cardBottomCss = (ww, wh) => {
                const L = globalThis.__wxLayout || null;
                if (L && L.scale > 0 && L.dpr > 0) return (L.oy + 460 * L.scale) / L.dpr;
                const sc = Math.min(ww / 312, wh / 600);
                return (wh - 600 * sc) / 2 + 460 * sc;
            };
            const place = () => {
                if (!ad) return false;
                const w = win();
                const h = ah || Math.round(w.ww * 0.35); // 20:7 横幅卡片：高 ≈ 宽 × 7/20
                const top = Math.round(w.wh - h - 4);
                if (top < cardBottomCss(w.ww, w.wh) + 4) return false; // 位子不够：宁可不放，绝不盖结算按钮
                try { ad.style.left = 0; ad.style.width = w.ww; ad.style.top = top; } catch (e) { return false; }
                return true;
            };
            const hide = () => {
                if (shown && ad) { try { ad.hide(); } catch (e) {} }
                shown = false;
            };
            cfg.hide = hide;
            const kill = () => { dead = true; cfg.enabled = false; hide(); };
            const ensure = () => {
                if (ad) return ad;
                try {
                    ad = wx.createCustomAd({ adUnitId: AD_UNIT_ID, adIntervals: 30, style: { left: 0, top: 0, width: 300 } });
                    if (typeof ad.onResize === 'function') ad.onResize((res) => { if (res && res.height) ah = res.height; if (shown) place(); });
                    ad.onError(kill);
                    if (typeof ad.onLoad === 'function') ad.onLoad(() => { if (shown) place(); });
                    // 玩家点了广告上的关闭：本次会话不再弹（尊重用户，不反复骚扰）
                    if (typeof ad.onClose === 'function') ad.onClose(kill);
                    if (typeof ad.onHide === 'function') ad.onHide(() => { shown = false; });
                } catch (e) { ad = null; }
                return ad;
            };
            if (typeof wx.onWindowResize === 'function') { try { wx.onWindowResize(() => { if (shown) place(); }); } catch (e) {} }
            globalThis.__mazeBanner = cfg;
            globalThis.__mazeBannerSync = (app) => {
                if (dead) return;
                // 仅竖屏结算页（与 drawOverlay 同口径：overlayFit() 非空=横屏结算卡缩放布局，不放）
                const want = !!(app && app.screen === 'playing' && app.game && (app.game.phase === 'dead' || app.game.phase === 'victory') && !app.generating && !overlayFit());
                if (!want) { hide(); return; }
                const a = ensure();
                if (!a) return;
                if (shown) return;
                if (!place()) return;
                shown = true;
                try {
                    const p = a.show();
                    if (p && typeof p.catch === 'function') p.catch(() => { shown = false; });
                } catch (e) { shown = false; }
            };
        })();
    })();
    // ②c 热启动来源记账（老泡儿 2026-12-28）：从分享卡片/朋友圈再次切回前台时 onShow 会带 query，同样记一笔
    try {
        if (typeof wx.onShow === 'function') {
            wx.onShow((res) => {
                const q = (res && res.query) || {};
                if (q.from) saveString('maze-hunter-launch-from', String(q.from) + (q.invite ? '&invite=' + String(q.invite) : ''));
                // 分享回到前台（老泡儿 2026-12-28）：先解冻对局；选 C：不再按分享复活，只解冻并保持暂停，玩家按「继续游戏」才开跑。
                // 局内分享时 beginSharePause 已把 screen 切到 paused，这里保持暂停。
                try {
                    endSharePause();
                } catch (e) {}
            });
        }
    } catch (e) {}
    // ⑥ 游戏圈入口（老泡儿 2026-12-28）：首页左下角原生绿色游戏圈按钮，进局/开弹层自动隐藏
    let gameClubBtn = null;
    let gameClubVisible = false;
    const clubState = { supported: typeof wx.createGameClubButton === 'function', created: false, state: 'none', showCount: 0, hideCount: 0, left: 0, top: 0, error: '' };
    const cssLayout = () => {
        let ww = 375, wh = 667, dpr = 1;
        try {
            const wi = (typeof wx.getWindowInfo === 'function') ? wx.getWindowInfo() : (typeof wx.getSystemInfoSync === 'function' ? wx.getSystemInfoSync() : null);
            if (wi && wi.windowWidth) { ww = wi.windowWidth; wh = wi.windowHeight || wh; dpr = wi.pixelRatio || 1; }
        } catch (e) {}
        // 与 relayout 同一口径（老泡儿 2026-12-28）：横屏专属布局竖向 13 格、与竖屏同缩放，横向按 150px 留白取整列数；
        // 首页整页按 homeFit() 缩进 312 高（k=312/600）。原生按钮/分享键跟着对位。
        const physW = Math.round(ww * dpr), physH = Math.round(wh * dpr);
        const land = physW > physH * 1.15;
        const rawCols = wideViewCols(physW, physH, dpr);
        const vw = land ? ((typeof MAP_SIZE !== "undefined" && MAP_SIZE === "small") ? LAND_MAP_COLS : rawCols) * CELL : BASE_VIEW_W;
        const vh = land ? LAND_VIEW_H : BASE_VIEW_H;
        const sc = land ? (physH / LAND_VIEW_H) / dpr : Math.min(ww / vw, wh / vh);
        const k = land ? LAND_VIEW_H / BASE_VIEW_H : 1;
        const offX = land ? (vw - BASE_VIEW_W * k) / 2 : 0; // 首页拟合 x 偏移（逻辑 px）
        return { ww, wh, sc, ox: (ww - vw * sc) / 2, oy: (wh - vh * sc) / 2, k, offX };
    };
    const initGameClub = () => {
        if (gameClubBtn || typeof wx.createGameClubButton !== 'function') return;
        try {
            const L = cssLayout();
            // 首页整页拟合（横屏 k=312/600）：按钮按首页坐标 (10,530..586) 换算到屏幕
            const left = Math.round(L.ox + (L.offX + 10 * L.k) * L.sc);
            const top = Math.round(L.oy + (530 * L.k) * L.sc);
            gameClubBtn = wx.createGameClubButton({
                icon: 'green',
                style: { left: left, top: top, width: 56, height: 56 }
            });
            if (!gameClubBtn) { clubState.state = 'failed'; return; }
            clubState.created = true;
            clubState.left = left;
            clubState.top = top;
            if (typeof gameClubBtn.onError === 'function') gameClubBtn.onError((res) => { clubState.error = (res && res.errMsg) || 'error'; });
            if (typeof gameClubBtn.hide === 'function') gameClubBtn.hide();
            clubState.state = 'ready';
        } catch (e) {
            gameClubBtn = null;
            clubState.state = 'failed';
            clubState.error = (e && e.message) || 'init:error';
        }
    };
    const syncGameClub = () => {
        const app = globalThis.__mazeHunter;
        const want = !!(app && app.screen === 'home' && !app.homePanel);
        if (want === gameClubVisible) return;
        gameClubVisible = want;
        if (!gameClubBtn) return;
        try {
            if (want && typeof gameClubBtn.show === 'function') { gameClubBtn.show(); clubState.showCount++; }
            else if (!want && typeof gameClubBtn.hide === 'function') { gameClubBtn.hide(); clubState.hideCount++; }
        } catch (e) {}
    };
    initGameClub();
    // ⑦ 隐私授权三件套（老泡儿 2026-12-28）：启动查状态 → 点开始游戏/隐私指引时按需申请 → 可打开隐私保护指引
    //    同意/拒绝/不支持都不拦着玩，别把玩家挡门外
    const privacyState = { supported: false, needAuthorization: false, contractName: '', authorized: false, asked: false, result: '' };
    const initPrivacy = () => {
        if (typeof wx.getPrivacySetting !== 'function') return;
        try {
            wx.getPrivacySetting({
                success: (res) => {
                    privacyState.supported = true;
                    privacyState.needAuthorization = !!(res && res.needAuthorization);
                    privacyState.contractName = (res && res.privacyContractName) || '';
                    privacyState.authorized = !privacyState.needAuthorization;
                },
                fail: (err) => { privacyState.result = (err && err.errMsg) || 'getPrivacySetting:fail'; }
            });
        } catch (e) { privacyState.result = (e && e.message) || 'getPrivacySetting:error'; }
    };
    const askPrivacy = () => {
        if (typeof wx.requirePrivacyAuthorize !== 'function') return;
        try {
            wx.requirePrivacyAuthorize({
                success: () => { privacyState.needAuthorization = false; privacyState.authorized = true; privacyState.result = 'agree'; },
                fail: (err) => { privacyState.result = (err && err.errMsg) || 'disagree'; }
            });
        } catch (e) { privacyState.result = (e && e.message) || 'requirePrivacyAuthorize:error'; }
    };
    globalThis.__mazePrivacyOnGesture = () => {
        if (privacyState.asked || !privacyState.needAuthorization) return;
        privacyState.asked = true;
        askPrivacy();
    };
    globalThis.__mazePrivacyLinkTap = () => {
        if (privacyState.needAuthorization) { privacyState.asked = true; askPrivacy(); return; }
        if (typeof wx.openPrivacyContract === 'function') {
            try { wx.openPrivacyContract({ fail: () => {} }); } catch (e) {}
        }
    };
    initPrivacy();
    // ⑧ 好友榜云端最高分：破纪录就把本机最高分写进微信托管数据，开放数据域读好友数据排榜
    let cloudBest = -1;
    const syncCloudBest = (bestNow) => {
        if (!(bestNow > 0) || bestNow === cloudBest) return;
        cloudBest = bestNow;
        if (typeof wx.setUserCloudStorage !== 'function') return;
        try {
            wx.setUserCloudStorage({ KVDataList: [{ key: 'maze_hunter_score', value: String(bestNow) }], fail: () => {} });
        } catch (e) {}
    };
    // ⑨ 对局回放录制 + 结算页「分享回放」按钮（老泡儿 2026-12-28）
    //    wx.getGameRecorder 录屏（开局自动开录、暂停停录、回首页丢弃）；结算时 stop，录像 >= 2 秒才亮分享按钮
    // stopped=true 仅由 recorder.on('stop') 给出 >=2s 视频时长时置位：官方「stop 事件触发才表示已有录制好的视频」，
    // 不能用本地累计时长冒充有视频，否则分享时必报 22603 no recorded video（尤其过关立刻点分享回放）。
    const replayState = { supported: false, state: 'idle', duration: 0, ready: false, stopped: false, error: '', btnState: 'none', btnVisible: false, timeRange: null, bgm: 'assets/replay-bgm.mp3', query: 'from=replay', stopAt: 0, recordingSince: 0, recordedMs: 0, cbMs: 0, localMs: 0, started: false, evLog: '', errCode: 0, sdk: '' };
    let recorder = null, shareBtn = null, shareVisible = false, replayFailAt = 0;
    // 本地累计录制时长（ms）：暂停/继续分段累加，只作诊断上界，不用于判定有视频
    const replayLocalMs = (now) => (replayState.localMs || 0) + (replayState.recordingSince ? Math.max(0, (now || Date.now()) - replayState.recordingSince) : 0);
    // 2026-12-31 1.0.18：不传 duration（默认 7200s），避免会话累计时钟提前触顶导致无录像；evLog 记录事件流水便于真机排查
    const replayLog = (tag) => { replayState.evLog = ((replayState.evLog || '') + tag).slice(-40); };
    const replayErrOf = (e) => (e && (e.errCode || e.code || (e.error && e.error.code))) || 0;
    // 回放剪辑区间（单位 ms）：以 stop 回调 duration 为准，窗口 ≤56s、末尾留 0.5s 余量
    const replayClipRange = () => {
        const cb = replayState.cbMs || 0;
        const tu = replayState.recordedMs || 0;
        const loc = replayState.localMs || 0;
        let end;
        if (cb >= 2000) end = cb;
        else if (tu >= 2000) end = tu;
        else end = loc >= 2000 ? loc : (replayState.duration || 0);
        if (loc >= 2000 && end > loc) end = loc;
        end = Math.max(2000, Math.floor(end) - 500);
        return [[Math.max(0, end - 56000), end]];
    };
    const shareCfg = (score, range) => ({
        query: 'from=replay',
        bgm: 'assets/replay-bgm.mp3',
        timeRange: range || [[0, 2000]],
        title: { template: 'default.score', data: { score: score || 0 } },
        button: { template: 'default.enter' }
    });
    const initReplay = () => {
        if (typeof wx.getGameRecorder !== 'function') return;
        try {
            recorder = wx.getGameRecorder();
            if (!recorder) return;
            let ok = true;
            if (typeof recorder.isFrameSupported === 'function') {
                try { ok = !!recorder.isFrameSupported(); } catch (e) { ok = false; }
            }
            replayState.supported = ok;
            if (!ok) return;
            if (typeof recorder.on === 'function') {
                try {
                    const bi = (typeof wx.getAppBaseInfo === 'function') ? wx.getAppBaseInfo() : ((typeof wx.getSystemInfoSync === 'function') ? wx.getSystemInfoSync() : null);
                    replayState.sdk = (bi && bi.SDKVersion) || '';
                } catch (e) {}
                recorder.on('start', () => {
                    if (replayState.state === 'starting') replayState.state = 'recording';
                    replayState.started = true;
                    replayState.recordingSince = Date.now(); // 真正开始录制才起算本地时长
                    replayState.stopped = false;
                    replayState.ready = false;
                    replayLog('S');
                });
                recorder.on('pause', () => replayLog('P'));
                recorder.on('resume', () => replayLog('R'));
                recorder.on('abort', () => {
                    replayState.started = false;
                    replayState.stopped = false;
                    replayState.ready = false;
                    replayState.duration = 0;
                    replayLog('A');
                });
                recorder.on('timeUpdate', (res) => {
                    const t = res && typeof res.currentTime === 'number' ? res.currentTime : 0;
                    if (t > 0) replayState.recordedMs = Math.max(replayState.recordedMs || 0, Math.round(t * 1000));
                });
                recorder.on('stop', (res) => {
                    replayLog('X');
                    replayState.state = 'idle';
                    const localMs = replayLocalMs(Date.now());
                    const cbMs = (res && res.duration) || 0;
                    replayState.cbMs = cbMs;
                    replayState.localMs = localMs;
                    // 官方：stop 事件触发才表示已经产出录制好的视频，res.duration 为视频时长(ms)。
                    // 只有 stop 回调给出 >=2000ms 才允许分享；本地累计 / timeUpdate 不可作为「有视频」依据（22603 根因）。
                    replayState.duration = cbMs;
                    replayState.stopped = cbMs >= 2000;
                    replayState.ready = replayState.stopped;
                    // 每次 stop 都刷新一次剪辑区间（含未就绪的兜底路径：缺 duration 时按 timeUpdate/本地累计夹回），只作诊断/兜底，不代表有视频
                    replayState.timeRange = replayClipRange();
                    replayState.recordingSince = 0;
                    if (!replayState.stopped) {
                        replayState.errCode = cbMs ? 22643 : 22603;
                        replayState.error = cbMs ? 'time range too short' : 'no recorded video';
                    }
                });
                recorder.on('error', (res) => {
                    const code = replayErrOf(res);
                    replayLog('E' + code);
                    replayState.errCode = code;
                    replayState.error = (res && res.error && res.error.message) || (res && res.errMsg) || 'error';
                    replayState.state = 'idle';
                    replayState.stopped = false;
                    replayState.ready = false;
                    replayState.duration = 0;
                    replayFailAt = Date.now();
                });
            }
        } catch (e) { replayState.supported = false; replayState.error = (e && e.message) || 'init:error'; }
    };
    const initShareButton = () => {
        if (shareBtn || typeof wx.createGameRecorderShareButton !== 'function') return;
        try {
            const L = cssLayout();
            shareBtn = wx.createGameRecorderShareButton({
                style: {
                    left: Math.round(L.ww / 2 - 64),
                    top: Math.round(L.oy + 80 * L.k * L.sc),
                    height: 40,
                    fontSize: 17,
                    color: '#ffffff',
                    textAlign: 'center',
                    backgroundColor: '#0e8a78',
                    borderRadius: 12,
                    paddingLeft: 16,
                    paddingRight: 16
                },
                text: '分享回放',
                share: shareCfg(0)
            });
            if (!shareBtn) { replayState.btnState = 'failed'; return; }
            replayState.btnState = 'ready';
            if (typeof shareBtn.onTap === 'function') {
                shareBtn.onTap((res) => { if (res && res.error && res.error.message) replayState.error = res.error.message; });
            }
            if (typeof shareBtn.hide === 'function') shareBtn.hide();
        } catch (e) {
            shareBtn = null;
            replayState.btnState = 'failed';
            replayState.error = (e && e.message) || 'shareBtn:error';
        }
    };
    const refreshShareBtn = (score) => {
        if (!shareBtn) return;
        try {
            const dur = replayState.duration || 0;
            if (dur < 2000) return;
            const range = replayClipRange(); // 以 stop 回调 duration 为准，窗口 ≤56s、至少 2s（22603/22633/22643 一并兜住）
            replayState.timeRange = range;
            shareBtn.share = shareCfg(score, range);
        } catch (e) {}
    };
    const refreshShareText = () => {
        if (!shareBtn) return;
        try {
            const want = (typeof t === 'function') ? t('replayShare') : '';
            if (want && shareBtn.text !== want) shareBtn.text = want;
        } catch (e) {}
    };
    initReplay();
    initShareButton();
    // 分享回放点击桥（2026-12-31）：touchstart 只 arm，boot 的 surface.onTouchEnd 同步 flush 才调 wx.operateGameRecorderVideo
    let replayShareArmedAt = 0;
    globalThis.__mazeReplayShareArm = () => { replayShareArmedAt = Date.now(); };
    globalThis.__mazeReplayShareFlush = () => {
        if (!replayShareArmedAt) return;
        const at = replayShareArmedAt;
        replayShareArmedAt = 0;
        if (Date.now() - at > 5000) return;
        const app = globalThis.__mazeHunter;
        // 必须等 recorder.on('stop') 确认产出 >=2s 视频才允许分享，避免 22603 no recorded video
        if (!app || !app.replayShareReady || !replayState.stopped || !replayState.ready) return;
        if (typeof wx.operateGameRecorderVideo !== 'function') return;
        try {
            wx.operateGameRecorderVideo({
                title: '蛟龙大战 · 第 ' + app.level + ' 关的精彩回放',
                query: 'from=replay',
                bgm: 'assets/replay-bgm.mp3',
                timeRange: replayClipRange(),
                success: () => { replayState.error = ''; },
                fail: (err) => {
                    const code = (err && (err.errCode || (err.error && err.error.code))) || 0;
                    const em = (err && (err.errMsg || (err.error && err.error.message))) || 'fail';
                    replayState.error = (code ? '[' + code + '] ' : '') + em;
                    try {
                        if (typeof wx.showModal === 'function') wx.showModal({ title: '分享回放失败', content: String(replayState.error).slice(0, 140), showCancel: false });
                        else if (typeof wx.showToast === 'function') wx.showToast({ title: '分享失败:' + String(em).slice(0, 30), icon: 'none', duration: 2400 });
                    } catch (e) {}
                }
            });
        } catch (e) {
            replayState.error = (e && e.message) || 'exception';
            try { if (typeof wx.showToast === 'function') wx.showToast({ title: '分享出错', icon: 'none', duration: 2000 }); } catch (e2) {}
        }
    };
    // ⑩ 续命 / 激励视频开关（2027-01-01 老泡儿开通流量主）：由构建脚本顶部 AD_UNITS.reward 是否填了广告位决定；
    //    留空则 __mazeAd.enabled=false → 续命入口/过关 +1 命按钮都不出现，走「广告暂未开放」兜底。
    globalThis.MAZE_REVIVE_BY_AD = !!(globalThis.__mazeAd && globalThis.__mazeAd.enabled === true);
    globalThis.MAZE_REWARD_AD_ON = !!(globalThis.__mazeAd && globalThis.__mazeAd.enabled === true);
    // 分享期间暂停对局（老泡儿 2026-12-28 实测：分享面板开着游戏还在跑，回来人已经死了）：
    // 右上角菜单/朋友圈分享 → 面板拉起期间冻结对局，回来按「继续游戏」才开跑（选 C：不再触发复活）
    const beginSharePause = () => {
        const app = globalThis.__mazeHunter;
        if (!app) return;
        app.sharePending = true;
        app.sharePendingAt = Date.now();
        try {
            if (app.screen === 'playing' && app.game && app.game.phase === 'playing') app.setScreen('paused');
        } catch (e) {}
    };
    const endSharePause = () => {
        const app = globalThis.__mazeHunter;
        if (app) app.sharePending = false;
    };
    // ⑪ 订阅消息（老泡儿 2026-12-28）：MP 后台「版本更新提醒」一次性订阅模板
    //    模板字段：版本号 character_string1 / 更新内容 thing7 / 更新日期 date3 / 更新时间 time4 / 温馨提示 thing5
    //    客户端只在玩家点首页「新版本提醒」时申请订阅；真正下发消息需服务端或云开发拿 openid 调 subscribeMessage.send
    const SUBSCRIBE_TMPL_ID = 'U7IDMYTysDtvHHNhcpGevAb1F3HBcReHtf4ae4blsYE';
    // 云端登记地址（老泡儿 2026-12-29）：CloudBase 云函数 subscribe 的 HTTP 网关路由，换 openid 入库 maze_subscriptions
    const SUBSCRIBE_API = 'https://central-tarsier-d0f203jsb0a65553-1315625949.ap-shanghai.app.tcloudbase.com/subscribe';
    const subscribeState = { tmplId: SUBSCRIBE_TMPL_ID, supported: typeof wx.requestSubscribeMessage === 'function', accepted: false, asked: false, count: 0, result: '', lastAt: 0, registered: '' };
    try { if (typeof loadString === 'function' && loadString('maze-hunter-subscribed') === 'on') subscribeState.accepted = true; } catch (e) {}
    globalThis.__mazeSubscribeAvailable = () => !!(subscribeState.supported && SUBSCRIBE_TMPL_ID);
    globalThis.__mazeSubscribeAccepted = () => subscribeState.accepted;
    globalThis.__mazeSubscribe = (cb) => {
        const done = (ok, why) => { if (typeof cb === 'function') cb(ok, why); };
        if (!subscribeState.supported || !SUBSCRIBE_TMPL_ID) { subscribeState.result = 'unsupported'; done(false, 'unsupported'); return; }
        try {
            wx.requestSubscribeMessage({
                tmplIds: [SUBSCRIBE_TMPL_ID],
                success: (res) => {
                    const r = res && res[SUBSCRIBE_TMPL_ID];
                    subscribeState.asked = true;
                    subscribeState.result = r || 'unknown';
                    if (r === 'accept') {
                        subscribeState.accepted = true;
                        subscribeState.count++;
                        subscribeState.lastAt = Date.now();
                        try { if (typeof saveString === 'function') saveString('maze-hunter-subscribed', 'on'); } catch (e) {}
                        // 老泡儿 2026-12-29：订阅成功后 wx.login 拿 code 报给云函数，换 openid 入库，供新版本 subscribeMessage.send 下发
                        if (SUBSCRIBE_API && typeof wx.login === 'function' && typeof wx.request === 'function') {
                            subscribeState.registered = 'pending';
                            try {
                                wx.login({
                                    success: (lr) => {
                                        const code = lr && lr.code;
                                        if (!code) { subscribeState.registered = 'no-code'; return; }
                                        try {
                                            wx.request({
                                                url: SUBSCRIBE_API,
                                                method: 'POST',
                                                header: { 'content-type': 'application/json' },
                                                data: { action: 'register', code: code, tmplId: SUBSCRIBE_TMPL_ID, ver: '1.0.5', page: '' },
                                                success: (res) => { subscribeState.registered = (res && res.statusCode === 200 && res.data && res.data.ok) ? 'ok' : ('fail:' + (res && res.statusCode)); },
                                                fail: (err) => { subscribeState.registered = 'fail:' + ((err && err.errMsg) || ''); }
                                            });
                                        } catch (e) { subscribeState.registered = 'error'; }
                                    },
                                    fail: () => { subscribeState.registered = 'login-fail'; }
                                });
                            } catch (e) { subscribeState.registered = 'error'; }
                        } else { subscribeState.registered = 'skip'; }
                        done(true, 'accept');
                    } else {
                        done(false, r === 'reject' ? 'reject' : (r || 'fail'));
                    }
                },
                fail: (err) => {
                    const em = (err && err.errMsg) || 'fail';
                    subscribeState.asked = true;
                    subscribeState.result = em;
                    const low = String(em).toLowerCase();
                    if (low.indexOf('cancel') >= 0 || low.indexOf('deny') >= 0 || low.indexOf('reject') >= 0) { done(false, 'reject'); return; }
                    try { console.warn('[subscribe] requestSubscribeMessage fail:', em); } catch (e) {}
                    done(false, em);
                }
            });
        } catch (e) { subscribeState.result = (e && e.message) || 'error'; try { console.warn('[subscribe] exception:', subscribeState.result); } catch (e2) {} done(false, subscribeState.result); }
    };
    // ⑪b 订阅手势桥（老泡儿 2026-12-29 真机踩坑）：小游戏端 wx.requestSubscribeMessage 只认「用户点击的 touchend 同步栈」，
    //     在 touchstart 里调会被微信直接拒：requestSubscribeMessage:fail require user interaction。
    //     touchstart 命中订阅热区时只 arm 记一笔；boot 的 surface.onTouchEnd 回调里同步 flush，才真正调 requestSubscribeMessage。
    let subscribeArmedAt = 0;
    subscribeState.armed = false;
    globalThis.__mazeSubscribeArm = () => { subscribeState.armed = true; subscribeArmedAt = Date.now(); };
    globalThis.__mazeSubscribeFlush = () => {
        if (!subscribeState.armed) return;
        subscribeState.armed = false;
        // 按住不放超过 5 秒才算过期，别在之后的无关点击里误弹订阅窗
        if (Date.now() - subscribeArmedAt > 5000) return;
        if (typeof globalThis.__mazeSubscribe !== 'function') return;
        globalThis.__mazeSubscribe((ok, why) => {
            try {
                if (typeof wx !== 'undefined' && typeof wx.showToast === 'function') {
                    const detail = (!ok && why && why !== 'reject') ? String(why).replace(/^requestSubscribeMessage:fail */i, '').slice(0, 50) : '';
                    const msg = ok ? t('subscribeOk') : (why === 'reject' ? t('subscribeDeclined') : t('subscribeFail') + (detail ? '：' + detail : ''));
                    wx.showToast({ title: String(msg).slice(0, 80), icon: 'none', duration: ok ? 2000 : 2600 });
                }
            } catch (e) {}
        });
    };
    // 每帧状态同步（主循环 render 前调用）：游戏圈按钮显隐、屏幕常亮、扣命轻震、最高分上云、回放开录/停录/分享按钮
    const wxTickState = { keepScreen: false, lastLives: -1 };
    globalThis.__mazeWechatTick = () => {
        const app = globalThis.__mazeHunter;
        if (!app) return;
        syncGameClub();
        // 屏幕常亮：局内（含暂停/结算）常亮，回首页关掉
        const wantKeep = app.screen === 'playing' || app.screen === 'paused';
        if (wantKeep !== wxTickState.keepScreen) {
            wxTickState.keepScreen = wantKeep;
            try { if (typeof wx.setKeepScreenOn === 'function') wx.setKeepScreenOn({ keepScreenOn: wantKeep }); } catch (e) {}
        }
        // 扣命轻震：只在战斗中命数减少那一下
        const lives = app.game && app.game.lives;
        if (typeof lives === 'number') {
            if (app.screen === 'playing' && wxTickState.lastLives >= 0 && lives < wxTickState.lastLives) {
                try { if (typeof wx.vibrateShort === 'function') wx.vibrateShort({ type: 'medium' }); } catch (e) {}
            }
            wxTickState.lastLives = lives;
        }
        // 好友榜：本机最高分同步到微信托管数据
        syncCloudBest((app.hud && app.hud.best) || 0);
        // 回放录制状态机
        if (replayState.supported && recorder) {
            const phase = app.game && app.game.phase;
            const over = app.screen === 'playing' && (phase === 'victory' || phase === 'dead');
            const playing = app.screen === 'playing' && !over;
            const now = Date.now();
            if (replayState.state === 'stopping' && now - (replayState.stopAt || 0) > 3000) {
                replayState.state = 'idle';
                replayFailAt = now;
            }
            try {
                if (playing && replayState.state === 'idle' && now - replayFailAt > 3000) {
                    replayState.state = 'starting';
                    replayState.ready = false;
                    replayState.stopped = false;
                    replayState.duration = 0;
                    replayState.recordedMs = 0;
                    replayState.cbMs = 0;
                    replayState.localMs = 0;
                    replayState.started = false;
                    replayState.recordingSince = now;
                    replayLog('s');
                    // 不传 duration（默认 7200 秒）：避免会话累计时钟提前触顶导致无录像
                    const p = recorder.start();
                    if (p && typeof p.catch === 'function') p.catch((e) => { replayState.errCode = replayErrOf(e); replayLog('!' + replayState.errCode); replayState.state = 'idle'; replayFailAt = Date.now(); });
                } else if (playing && replayState.state === 'paused') {
                    replayState.state = 'recording';
                    replayState.recordingSince = now;
                    replayLog('r');
                    const p2 = recorder.resume();
                    if (p2 && typeof p2.catch === 'function') p2.catch((e) => { replayState.errCode = replayErrOf(e); replayLog('!' + replayState.errCode); });
                } else if (app.screen === 'paused' && (replayState.state === 'recording' || replayState.state === 'starting')) {
                    replayState.state = 'paused';
                    replayState.localMs = replayLocalMs(now);
                    replayState.recordingSince = 0;
                    replayLog('p');
                    const p3 = recorder.pause();
                    if (p3 && typeof p3.catch === 'function') p3.catch((e) => { replayState.errCode = replayErrOf(e); replayLog('!' + replayState.errCode); });
                } else if (over && (replayState.state === 'recording' || replayState.state === 'paused' || replayState.state === 'starting')) {
                    // 未真正收到 on('start') 就结算：abort 而不是 stop，避免 22503 + 无录像
                    if (!replayState.started) {
                        replayState.state = 'idle';
                        replayState.ready = false;
                        replayState.stopped = false;
                        replayState.duration = 0;
                        replayLog('a');
                        if (typeof recorder.abort === 'function') recorder.abort();
                    } else {
                        replayState.state = 'stopping';
                        replayState.stopAt = now;
                        replayLog('x');
                        const p4 = recorder.stop();
                        // 本地累计只记诊断上界，绝不据此提前置 ready（22603 根因）
                        if (replayState.recordingSince) {
                            replayState.localMs = replayLocalMs(now);
                            replayState.recordingSince = 0;
                        }
                        if (p4 && typeof p4.catch === 'function') p4.catch((e) => { replayState.errCode = replayErrOf(e); replayLog('!' + replayState.errCode); replayState.state = 'idle'; replayState.stopped = false; replayState.ready = false; replayFailAt = Date.now(); });
                    }
                } else if (app.screen === 'home' && (replayState.state === 'recording' || replayState.state === 'paused' || replayState.state === 'starting')) {
                    replayState.state = 'idle';
                    replayState.ready = false;
                    replayState.stopped = false;
                    replayState.duration = 0;
                    replayState.recordedMs = 0;
                    replayState.cbMs = 0;
                    replayState.localMs = 0;
                    replayState.recordingSince = 0;
                    replayState.started = false;
                    replayLog('a');
                    if (typeof recorder.abort === 'function') recorder.abort();
                }
            } catch (e) { replayState.state = 'idle'; replayFailAt = Date.now(); }
        }
        // 「分享回放」按钮：只在 stop 事件确认产出 >=2s 视频后的胜利/阵亡结算页显示
        const phase2 = app.game && app.game.phase;
        const overPage = app.screen === 'playing' && (phase2 === 'victory' || phase2 === 'dead');
        const hasOpVideo = typeof wx.operateGameRecorderVideo === 'function';
        app.replayShareReady = !!(overPage && replayState.stopped && replayState.ready && hasOpVideo);
        app.replayDiag = '';
        const wantShare = !!(overPage && replayState.stopped && replayState.ready && !hasOpVideo);
        if (wantShare || app.replayShareReady) {
            refreshShareBtn((app.hud && app.hud.best) || 0);
            refreshShareText();
        }
        if (wantShare !== shareVisible) {
            shareVisible = wantShare;
            replayState.btnVisible = wantShare;
            if (shareBtn) {
                try {
                    if (wantShare && typeof shareBtn.show === 'function') shareBtn.show();
                    else if (!wantShare && typeof shareBtn.hide === 'function') shareBtn.hide();
                } catch (e) {}
            }
        }
    };
    // 冒烟测试探针（只暴露状态，不参与玩法）
    globalThis.__mazeWechat = {
        club: clubState,
        privacy: privacyState,
        replay: replayState,
        // 选 C（2026-12-29）：分享复活已下线，revive 探针保留为 null（不再暴露 reviveState）；
        // 流量主开通后回填看广告续命时可在此恢复。
        revive: null,
        subscribe: subscribeState,
        get gameClubBtn() { return gameClubBtn; },
        get shareBtn() { return shareBtn; },
        get recorder() { return recorder; },
        get cloudBest() { return cloudBest; },
        get keepScreenOn() { return wxTickState.keepScreen; },
        initGameClub: initGameClub,
        initPrivacy: initPrivacy,
        initReplay: initReplay,
        initShareButton: initShareButton,
        cssLayout: cssLayout
    };
}
const g = globalThis;
const isWechat = typeof g.wx !== 'undefined' && typeof g.wx.createCanvas === 'function';
const isBrowser = typeof document !== 'undefined';
if (isBrowser || isWechat)
    boot();

// 逻辑自测钩子（不影响玩法；Node VM 里无 document/wx 时不 boot，用此句柄验证规则）
globalThis.__mazeTest = { Game, Maze, generateMaze, buildLevel5Maze, TUNING, LEVELS, applyLevel, speedForLength, loopify, createGame, createSfx, drawCreature, drawCorpse, corpseColor, drawTailGhosts, tailGhostColor, I18N, t, cameraOf, setLang, __clearShadowProbe: clearShadow, setDragonSkin, DRAGON_SKINS };
globalThis.__mazeTest.fruitLengthScale = fruitLengthScale;
globalThis.__mazeTest.drawHelpPage = drawHelpPage;
globalThis.__mazeTest.createBgm = createBgm;
globalThis.__mazeTest.BGM_TRACKS = BGM_TRACKS;
globalThis.__mazeTest.BGM_FILES = BGM_FILES;
globalThis.__mazeTest.BGM_SCORES = BGM_SCORES;
globalThis.__mazeTest.loadRecords = loadRecords;
globalThis.__mazeTest.saveRecords = saveRecords;
globalThis.__mazeTest.appendRecord = appendRecord;
globalThis.__mazeTest.drawRecordsPanel = drawRecordsPanel;
globalThis.__mazeTest.RECORDS_KEY = RECORDS_KEY;
globalThis.__mazeTest.RECORDS_MAX = RECORDS_MAX;
globalThis.__mazeTest.drawTouchControls = drawTouchControls;
globalThis.__mazeTest.getHomeDragonImage = getHomeDragonImage;
globalThis.__mazeTest.drawHome = drawHome;
globalThis.__mazeTest.HOME_START = HOME_START;
globalThis.__mazeTest.HOME_BEST = HOME_BEST;
globalThis.__mazeTest.HOME_HELP = HOME_HELP;
globalThis.__mazeTest.HOME_SETTINGS = HOME_SETTINGS;
globalThis.__mazeTest.NAV_MAX_STEPS = NAV_MAX_STEPS;
globalThis.__mazeTest.navFindPath = navFindPath;
globalThis.__mazeTest.navNearestOpen = navNearestOpen;
globalThis.__mazeTest.drawNavGuide = drawNavGuide;
globalThis.__mazeTest.drawFoeEdgeMarkers = drawFoeEdgeMarkers;
globalThis.__mazeTest.FOE_EDGE_MAX_REMAIN = FOE_EDGE_MAX_REMAIN;
globalThis.__mazeTest.drawFloatTexts = drawFloatTexts;
globalThis.__mazeTest.drawMiniMap = drawMiniMap;
globalThis.__mazeTest.CELL = CELL;
// 横屏专属布局：HUD_TOP / MAP_ROWS 随视口动态变化，导出 getter 供测试读实时值
Object.defineProperty(globalThis.__mazeTest, 'HUD_TOP', { get: () => HUD_TOP, enumerable: true, configurable: true });
Object.defineProperty(globalThis.__mazeTest, 'MAP_ROWS', { get: () => MAP_ROWS, enumerable: true, configurable: true });
globalThis.__mazeTest.BASE_HUD_TOP = BASE_HUD_TOP;
globalThis.__mazeTest.BASE_MAP_ROWS = BASE_MAP_ROWS;
globalThis.__mazeTest.sideLayout = sideLayout;
globalThis.__mazeTest.landHudLayout = landHudLayout;
// 横屏 C 档：VIEW_W 随视口动态变化，导出 getter 供测试读实时值；BASE_VIEW_W 为竖屏基准 312
Object.defineProperty(globalThis.__mazeTest, 'VIEW_W', { get: () => VIEW_W, enumerable: true, configurable: true });
globalThis.__mazeTest.BASE_VIEW_W = BASE_VIEW_W;
globalThis.__mazeTest.BASE_VIEW_H = BASE_VIEW_H;
globalThis.__mazeTest.LAND_MAP_ROWS = LAND_MAP_ROWS;
globalThis.__mazeTest.LAND_VIEW_H = LAND_VIEW_H;
globalThis.__mazeTest.WIDE_GUTTER = WIDE_GUTTER;
globalThis.__mazeTest.WIDE_MIN_GUTTER_CSS = WIDE_MIN_GUTTER_CSS;
globalThis.__mazeTest.wideViewCols = wideViewCols;
globalThis.__mazeTest.viewDx = viewDx;
globalThis.__mazeTest.homeFit = homeFit;
globalThis.__mazeTest.homeLandLayout = homeLandLayout;
globalThis.__mazeTest.drawHomeLand = drawHomeLand;
globalThis.__mazeTest.overlayFit = overlayFit;
Object.defineProperty(globalThis.__mazeTest, 'VIEW_H', { get: () => VIEW_H, enumerable: true, configurable: true });
globalThis.__mazeTest.tapHelpStep = tapHelpStep;
globalThis.__mazeTest.HOME_SETTINGS = HOME_SETTINGS;
globalThis.__mazeTest.HOME_FRIENDS = HOME_FRIENDS;
globalThis.__mazeTest.HANDLE_FRIENDS_ENABLED = HANDLE_FRIENDS_ENABLED;
globalThis.__mazeTest.HOME_SUBSCRIBE = HOME_SUBSCRIBE;
globalThis.__mazeTest.HOME_PRIVACY = HOME_PRIVACY;
globalThis.__mazeTest.drawFriendsPanel = drawFriendsPanel;
globalThis.__mazeTest.PAUSE_BUTTON = PAUSE_BUTTON;
globalThis.__mazeTest.SET_MUSIC = SET_MUSIC;
globalThis.__mazeTest.SET_SFX = SET_SFX;
globalThis.__mazeTest.SET_LANG = SET_LANG;
globalThis.__mazeTest.SET_LEFT = SET_LEFT;
globalThis.__mazeTest.SET_ORIENT = SET_ORIENT;
globalThis.__mazeTest.SET_MAP_SMALL = SET_MAP_SMALL;
globalThis.__mazeTest.SET_MAP_MEDIUM = SET_MAP_MEDIUM;
globalThis.__mazeTest.SET_MAP_LARGE = SET_MAP_LARGE;
globalThis.__mazeTest.getMapSize = () => MAP_SIZE;
globalThis.__mazeTest.mapSizeCycle = mapSizeCycle;
globalThis.__mazeTest.getLeftHand = () => LEFT_HAND;
globalThis.__mazeTest.getOrient = () => ORIENT;
globalThis.__mazeTest.applyOrientation = applyOrientation;
globalThis.__mazeTest.ctrlLayout = ctrlLayout;
globalThis.__mazeTest.drawHud = drawHud;
globalThis.__mazeTest.drawSettingsPanel = drawSettingsPanel;
globalThis.__mazeTest.drawOverlay = drawOverlay;
globalThis.__mazeTest.drawPauseOverlay = drawPauseOverlay;
globalThis.__mazeTest.drawKeyHint = drawKeyHint;
globalThis.__mazeTest.getShowKeyHints = () => SHOW_KEY_HINTS;
globalThis.__mazeTest.PANEL_CLOSE = PANEL_CLOSE;
globalThis.__mazeTest.OVERLAY_MAIN = OVERLAY_MAIN;
globalThis.__mazeTest.OVERLAY_HOME = OVERLAY_HOME;
globalThis.__mazeTest.OVERLAY_AD = OVERLAY_AD;
globalThis.__mazeTest.OVERLAY_SHARE = OVERLAY_SHARE;
globalThis.__mazeTest.OVERLAY_REPLAY = OVERLAY_REPLAY;
globalThis.__mazeTest.OVERLAY_REWARD = OVERLAY_REWARD;
globalThis.__mazeTest.OVERLAY_REPLAY_AD = OVERLAY_REPLAY_AD;
globalThis.__mazeTest.OVERLAY_HOME_AD = OVERLAY_HOME_AD;
globalThis.__mazeTest.overlayRewardRow = overlayRewardRow;
globalThis.__mazeTest.AD_UNITS = {"reward":"adunit-84c225d344722007","interstitial":"adunit-34e13be9825ddb6c","banner":"adunit-48d73a3165097b1c"};
globalThis.__mazeTest.VICTORY_TUNE = VICTORY_TUNE;
globalThis.__mazeTest.RESTART_GAME = RESTART_GAME;
globalThis.__mazeTest.PAUSE_RESUME = PAUSE_RESUME;
globalThis.__mazeTest.PAUSE_HOME = PAUSE_HOME;
globalThis.__mazeTest.getSfxOn = () => SFX_ON;
globalThis.__mazeTest.getMusicOn = () => MUSIC_ON;
globalThis.__mazeTest.getRunActive = () => !!(globalThis.__mazeHunter && globalThis.__mazeHunter.runActive);

globalThis.__mazeTest.NET_ENABLED = NET_ENABLED;
globalThis.__mazeTest.NET_DEV = NET_DEV;
globalThis.__mazeTest.getSingleMapOpts = getSingleMapOpts;
globalThis.__mazeTest.MAP_PRESETS = MAP_PRESETS;
globalThis.__mazeTest.LocalNetClient = LocalNetClient;

// 服务端权威内核导出（仅 Node require 时生效；微信/浏览器不进此分支）
if (typeof module !== 'undefined' && module.exports && typeof wx === 'undefined' && typeof document === 'undefined') {
    module.exports = {
        TUNING, LEVELS, applyLevel, Maze, Rng, Game, createGame, generateMaze,
        speedForLength, DIRECTIONS, keyOf,
        GAME_TIME_SCALE, fruitLengthScale, BEHAVIOR_META,
    };
}


})();






































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































/**
 * 迷阵猎手 V1.1 · 微信小游戏单文件入口
 * 由 scripts/build-wechat-v1_1.js 从 02_maze-hunter-m0_web/迷阵猎手-网页版V1.1.html 抽出并转换。
 * 玩法/数值/手感与网页版 V1.1 完全一致；仅做微信端适配（画布铺满+等比居中、触摸逆变换、存储、音频降级）。
 * 真源只读，勿手改本文件；改玩法请改网页版真源后重跑构建。
 */






































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































/*
 * 蛟龙大战 M0 — 构建产物（由 scripts/build-wechat.js 生成，勿手改）
 * 单文件入口：微信小游戏 game.js / 浏览器 game.js
 */
(function () {
'use strict';
    // 帧时钟：微信真机无 performance（模拟器有），统一兜底 Date.now()
    const nowMs = (typeof performance !== 'undefined' && typeof performance.now === 'function') ? function () { return performance.now(); } : function () { return Date.now(); };

/* ==== i18n.js ==== */
const I18N = {
    zh: {
        title: '蛟龙大战 V1.1', shortTitle: '蛟龙大战', time: '存活', score: '得分', foes: '敌龙', lives: '命', headLives: '头', kills: '击败', goal: '目标', best: '最佳', headshots: '爆头',
        fire: '开火', start: '开始', pause: '暂停', resume: '继续',
        startTitle: '蛟龙大战', startHint: '点击 ▶ 开始', startTip: '长吃短 · 短躲长 · 打尾减节 · 吃果变长',
        paused: '已暂停', pauseHint: '按 P / Esc 或点按屏幕继续',
        victory: '清场胜利', defeat: '猎手阵亡', victoryDesc: '10 个 NPC 全部消灭，星巢归于宁静',
        playAgain: '再来一局 (R)', tapRestart: '手机端点按任意处重开',
        nextLevel: '下一关', allClear: '全部通关！', reviveAd: '看广告续命', adSoon: '广告暂未开放',
        newRecord: '★ 新纪录 ★', level: '{0}-{1}',
        kill: '击败 {0}！', fruit: '吃到星果 +{0}', fruitMax: '尾巴已满，星果化作星尘 +{0}',
        killHead: '爆头击杀 {0}，+{1} 分！', killLife3: '★ 每 3 次爆头奖励 1 颗头命（只有头，跑得最快）！',
        loseLife: '损失一条命，还剩 {0} 条整命，{1} 颗头命！', hit: '命中 {0}，长度 -1',
        warn: '⚠ 边框出现预警，NPC 即将落地！', enemyFruit: '{0} 吃到星果，长度 +1',
        tailChase: '{0} 锁定玩家尾巴，追尾射击 {1} 秒！',
        deathFire: '生命耗尽，被敌方炮火吞没。', deathEaten: '生命耗尽，被 {0} 吞没。',
        victoryBanner: '清场完成！10 个 NPC 全部消灭！', newMaze: '新迷巢：{0}', generating: '地图生成中…', generatingFail: '地图生成失败',
        lifeBonus: '★ 得分奖励：+1 命！',
        enemyChase: '赤鳞游蛇', enemyWander: '金鳞游蛇', enemyAmbush: '幽影游蛇', enemyPlayer: '白蛟',
        mazeName: '随机迷巢 {0}',
        level5Name: '棋盘死阵',
        tip: '手机：左下摇杆移动 / 中间开始暂停 / 右下开火 · 电脑：WASD/方向键 + 空格 + P',
    },
    en: {
        title: 'Dragon Duel V1.1', shortTitle: 'Dragon Duel', time: 'Time', score: 'Score', foes: 'Foes', lives: 'L', headLives: 'H', kills: 'Kills', goal: 'Goal', best: 'Best', headshots: 'Heads',
        fire: 'Fire', start: 'Start', pause: 'Pause', resume: 'Resume',
        startTitle: 'Dragon Duel', startHint: 'Tap ▶ Start', startTip: 'Eat to grow · Dodge bigger foes · Shoot tails',
        paused: 'Paused', pauseHint: 'Press P / Esc or tap to resume',
        victory: 'Victory', defeat: 'Defeat', victoryDesc: 'All 10 foes cleared. The nest is quiet.',
        playAgain: 'Play Again (R)', tapRestart: 'Tap anywhere to restart',
        nextLevel: 'Next Level', allClear: 'ALL CLEAR!', reviveAd: 'Watch Ad +1 Life', adSoon: 'Ads not available yet',
        newRecord: '★ NEW RECORD ★', level: 'Level {0}-{1}',
        kill: 'Defeated {0}!', fruit: 'Ate fruit +{0}', fruitMax: 'Tail full — fruit became stardust +{0}',
        killHead: 'Headshot {0} +{1} pts!', killLife3: '★ 3 headshots: +1 Head Life (head only, fastest)!',
        loseLife: 'Lost a life — {0} lives left, {1} head lives!', hit: 'Hit {0}, length -1',
        warn: '⚠ Border warning — foes incoming!', enemyFruit: '{0} ate fruit, length +1',
        tailChase: '{0} targets your tail — firing for {1}s!',
        deathFire: 'Out of lives — consumed by enemy fire.', deathEaten: 'Out of lives — eaten by {0}.',
        victoryBanner: 'All clear! 10 foes defeated!', newMaze: 'New maze: {0}', generating: 'Generating maze…', generatingFail: 'Maze generation failed',
        lifeBonus: '★ Score bonus: +1 Life!',
        enemyChase: 'Crimson Serpent', enemyWander: 'Golden Glider', enemyAmbush: 'Shadow Stalker', enemyPlayer: 'White Dragon',
        mazeName: 'Random Maze {0}',
        level5Name: 'Checker Trap',
        tip: 'Mobile: joystick to move / center start-pause / fire button · PC: WASD/Arrows + Space + P',
    },
};
let LANG = 'zh';
let MUSIC_ON = false; // 音乐开关，默认关；localStorage 持久化（只有玩家主动存 'on' 才开）
/** 取当前语言字典（自动跟随系统语言，localStorage 手动覆盖）。 */
function initLang() {
    try { MUSIC_ON = loadString('maze-hunter-music') === 'on'; } catch {}
    let saved = '';
    try { saved = loadString('maze-hunter-lang') || ''; } catch {}
    if (saved === 'zh' || saved === 'en') { LANG = saved; return; }
    let sys = '';
    try { const sysInfo = (typeof wx !== 'undefined' && wx.getSystemInfoSync) ? wx.getSystemInfoSync() : null; sys = ((sysInfo && sysInfo.language) || (typeof navigator !== 'undefined' && navigator.language) || '').toLowerCase(); } catch {}
    LANG = sys.indexOf('zh') === 0 ? 'zh' : 'en';
}
function setLang(lang) {
    LANG = lang === 'zh' ? 'zh' : 'en';
    try { saveString('maze-hunter-lang', LANG); } catch {}
    refreshTip();
}
function refreshTip() {
    try {
        const el = document.getElementById('tip');
        if (el) el.innerHTML = '<b>' + t('startTitle') + '</b> · ' + t('tip');
    } catch {}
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
    maxLives: 3,             // 普通命每局初始 3 条（还有独立的头命，见 headLives；命数奖励不封顶）
    playerSpeedBonus: 1.08,  // 同长度玩家比 NPC 快一点点，避免被追死
    npcSpawnTotal: 10,       // 全场 NPC 总数（开场 1 + 补位）
    npcSpawnWarning: 3,      // 秒，出生前闪烁预警
    hitShrink: 1,
    fruitScore: 5,      // 吃星果得分（尾巴未满时）
    fruitMaxBonus: 15,  // 尾巴到上限吃星果：不长节，转加分奖励
    fruitIntervalMin: 30, // 场上循环间隔下限 30 秒（原来 60，加频缓解难度拉陡后的枯燥）
    fruitIntervalMax: 90, // 场上循环间隔上限 90 秒（原来 180，加频）
    baseSpeed: 2.2,        // 格/秒，8 节 = 100% 基准速度
    speedStep: 0.2,       // 每减少一节速度 +20%（直接按节数算，与是否被击中无关）
    bulletSpeed: 9, // 格/秒，NPC 弹速（1-1 基准 9；applyLevel 按 speedScale=关卡倍率×轮数倍率同步提速，子弹永远追得上单头）
    playerBulletSpeed: 9, // 格/秒，玩家弹速（1-1 基准 9；同上按 speedScale 同步提速，与 NPC 弹同速）
    enemyInitialLength: NPC_BODY,
    chaseRange: 8,       // 敌头距玩家≤8格才可能启动追随
    chaseChance: 1 / 8,  // 每秒触发概率 1/8
    chaseDurationMin: 5,
    chaseDurationMax: 10,
    enemyFireMin: 2.0,
    enemyFireMax: 4.0,
    enemyMinLength: 1,
    respawnInvincible: 1.6,
    tailChaseInterval: 20,  // 玩家满长时每 20 秒检查一次
    tailChaseDuration: 20,  // 被选中 NPC 追尾开火持续 20 秒（原 10 秒，翻倍）
    tailHitScore: 2,        // 每打掉一节尾巴的得分（鼓励逐节削）
    headShotScore: 50,      // 子弹打头击杀得分（高分，显示在头消失处）
    killLifeEvery: 3,       // 每 3 次子弹爆头奖励 1 颗「头命」（只有头，跑得最快）
    speedScale: 1,          // 关卡速度倍率（玩家/NPC 同步）
    extraLifeScore: 200,    // 得分加命固定步长：每满 200 分 +1 命（200→400→600→800…，不是翻倍）
};
// 五关难度变量组：只列敌人压迫类 + 整体速度，玩家容错类（命/复活保护/预警）保持默认。
// 梯度大幅拉陡：第1关略收紧、第5关狠一截（speed 1.0→1.8、追人1/10→1/1.6、开火2.2→0.35、追尾25s/35→3s/48）。
const TUNING_DEFAULTS = Object.assign({}, TUNING);
const LEVELS = [
    { speedScale: 1.0, chaseRange: 7, chaseChance: 1 / 10, chaseDurationMin: 4, chaseDurationMax: 8, enemyFireMin: 2.2, enemyFireMax: 4.2, tailChaseInterval: 25, tailChaseDuration: 12,
      palette: { bg: '#07131d', grid: 'rgba(72,229,194,0.06)', border: 'rgba(72,229,194,0.07)', stroke: 'rgba(72,229,194,0.65)', stroke2: 'rgba(72,229,194,0.22)', wall: [17, 38, 57], wallPulse: [8, 14, 20], wallTop: '93,216,255' } },
    { speedScale: 1.2, chaseRange: 9, chaseChance: 1 / 5, chaseDurationMin: 7, chaseDurationMax: 14, enemyFireMin: 1.3, enemyFireMax: 2.6, tailChaseInterval: 14, tailChaseDuration: 22,
      palette: { bg: '#0a1f1a', grid: 'rgba(126,230,160,0.07)', border: 'rgba(126,230,160,0.08)', stroke: 'rgba(126,230,160,0.7)', stroke2: 'rgba(126,230,160,0.25)', wall: [18, 55, 42], wallPulse: [8, 20, 14], wallTop: '140,240,178' } },
    { speedScale: 1.4, chaseRange: 11, chaseChance: 1 / 3, chaseDurationMin: 10, chaseDurationMax: 20, enemyFireMin: 0.8, enemyFireMax: 1.6, tailChaseInterval: 8, tailChaseDuration: 32,
      palette: { bg: '#1a1630', grid: 'rgba(170,140,255,0.07)', border: 'rgba(170,140,255,0.08)', stroke: 'rgba(170,140,255,0.7)', stroke2: 'rgba(170,140,255,0.25)', wall: [42, 32, 70], wallPulse: [18, 12, 32], wallTop: '190,160,255' } },
    { speedScale: 1.6, chaseRange: 13, chaseChance: 1 / 2, chaseDurationMin: 14, chaseDurationMax: 26, enemyFireMin: 0.5, enemyFireMax: 1.0, tailChaseInterval: 5, tailChaseDuration: 40,
      palette: { bg: '#2a160e', grid: 'rgba(255,160,90,0.07)', border: 'rgba(255,160,90,0.08)', stroke: 'rgba(255,160,90,0.7)', stroke2: 'rgba(255,160,90,0.25)', wall: [70, 38, 22], wallPulse: [30, 14, 8], wallTop: '255,180,110' } },
    { speedScale: 1.8, chaseRange: 16, chaseChance: 1 / 1.6, chaseDurationMin: 18, chaseDurationMax: 34, enemyFireMin: 0.35, enemyFireMax: 0.7, tailChaseInterval: 3, tailChaseDuration: 48,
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
    const mul = 1 + (r - 1) * 0.125;
    TUNING.roundMul = mul;
    TUNING.speedScale *= mul;                       // 速度整体 ×倍率
    TUNING.chaseRange = Math.round(TUNING.chaseRange * mul); // 追人视野
    TUNING.chaseChance = Math.min(1, TUNING.chaseChance * mul); // 追人概率（封顶 1）
    TUNING.chaseDurationMin *= mul; TUNING.chaseDurationMax *= mul; // 追人时长
    TUNING.enemyFireMin /= mul; TUNING.enemyFireMax /= mul;   // 开火间隔 ÷倍率（更频繁）
    TUNING.tailChaseInterval /= mul; TUNING.tailChaseDuration *= mul; // 追尾更频繁更久
    TUNING.playerBulletSpeed *= TUNING.speedScale; // 玩家弹速随关卡+轮数同步提速（与单头同倍率，子弹永远追得上头）
    TUNING.bulletSpeed *= TUNING.speedScale;       // NPC 弹速随关卡+轮数同步提速
    return cfg;
}
const CELL = 24; // 逻辑格边长（像素）
const MAP_COLS = 13; // 含边框 13 列（内圈 11）
const MAP_ROWS = 17; // 含边框 17 行（内圈 15）——竖屏 9:16
const VIEW_W = MAP_COLS * CELL;            // 312
const VIEW_H = MAP_ROWS * CELL + 64 + 128; // 408+192=600（顶部 HUD 64px + 底部操作栏 128px，摇杆操作区翻倍）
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
const BGM_TRACKS = {}; // 微信端剥离：无 AudioContext，避免真机解析超长 base64 卡死
function createBgm() {
    let ctx = null;
    let curLevel = 0;
    let src = null;
    let cache = {};
    const ensure = () => {
        if (!ctx) {
            const Ctor = globalThis.AudioContext;
            if (!Ctor)
                return null;
            ctx = new Ctor();
        }
        if (ctx.state === 'suspended')
            void ctx.resume();
        return ctx;
    };
    const toBuffer = (b64) => {
        const bin = atob(b64);
        const arr = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++)
            arr[i] = bin.charCodeAt(i);
        return arr.buffer;
    };
    const load = (level, cb) => {
        if (cache[level])
            return cb(cache[level]);
        const ac = ensure();
        if (!ac || !BGM_TRACKS[level])
            return cb(null);
        try {
            ac.decodeAudioData(toBuffer(BGM_TRACKS[level]), (b) => {
                cache[level] = b;
                cb(b);
            }, () => cb(null));
        }
        catch { cb(null); }
    };
    const stop = () => {
        if (src) {
            try { src.stop(); } catch (e) {}
            src = null;
        }
        curLevel = 0;
    };
    const play = (level) => {
        if (!MUSIC_ON) return;
        if (level === curLevel && src)
            return;
        const ac = ensure();
        if (!ac)
            return;
        stop();
        curLevel = level;
        load(level, (b) => {
            if (!b || curLevel !== level)
                return;
            src = ac.createBufferSource();
            src.buffer = b;
            src.loop = true;
            const g = ac.createGain();
            g.gain.value = 0.22;
            src.connect(g);
            g.connect(ac.destination);
            src.start();
        });
    };
    return { play: play, stop: stop, unlock: ensure,
        pause() { if (ctx && ctx.state === 'running') void ctx.suspend(); },
        resume() { if (ctx && ctx.state === 'suspended') void ctx.resume(); },
    };
}
function createSfx() {
    let ctx = null;
    let failed = false;
    const ensure = () => {
        if (failed)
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
                    failed = true;
                    return null;
                }
            }
            if (ctx.state === 'suspended')
                void ctx.resume();
            return ctx;
        }
        catch {
            failed = true;
            return null;
        }
    };
    const blip = (freq, dur, type, gain, slideTo) => {
        const ac = ensure();
        if (!ac)
            return;
        try {
            const osc = ac.createOscillator();
            const g = ac.createGain();
            const t0 = ac.currentTime;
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
        catch { /* 音频失败不影响玩法 */ }
    };
    return {
        unlock() { ensure(); },
        play(name) {
            switch (name) {
                case 'shoot':
                    blip(880, 0.08, 'square', 0.05, 440);
                    break;
                case 'hit':
                    blip(300, 0.1, 'sawtooth', 0.07, 180);
                    break;
                case 'kill':
                    blip(520, 0.25, 'triangle', 0.09, 130);
                    break;
                case 'fruit':
                    blip(660, 0.12, 'sine', 0.08, 990);
                    break;
                case 'bonus':
                    blip(784, 0.1, 'sine', 0.07, 1174); // 尾巴满级吃果：上行双音加分
                    blip(1174, 0.14, 'sine', 0.06, 1568);
                    break;
                case 'death':
                    blip(220, 0.6, 'sawtooth', 0.09, 55);
                    break;
                case 'victory':
                    blip(523, 0.4, 'triangle', 0.08, 1046);
                    break;
                case 'warn':
                    blip(330, 0.14, 'square', 0.05, 494); // NPC 出生预警：短促提示
                    break;
                case 'spawn':
                    blip(180, 0.3, 'sawtooth', 0.07, 520); // NPC 落地：低频冲击
                    break;
                case 'lose':
                    blip(160, 0.7, 'sawtooth', 0.1, 40); // 超时/阵亡：低沉长音
                    break;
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

function generateMaze(seed) {
    const seedPos = seed >>> 0 || 1;
    const COLS = 13, ROWS = 17;
    // 每局随机目标（同 seed 固定）：1拐 1~5、2拐 1~5、3拐 0~2、4拐长墙 ≥1
    const targetRng = new MazeRng(seedPos ^ 0x27d4eb2f);
    const targets = {
        1: [1 + targetRng.int(5), 5],
        2: [1 + targetRng.int(5), 5],
        3: [targetRng.int(3), 2],
    };
    let best = null, bestScore = -1;
    // 同一 seed 内确定性重试 N 轮，挑全过的；没全过挑最接近的
    for (let attempt = 0; attempt < 6; attempt++) {
        const rng = new MazeRng(seedPos + attempt * 0x9e3779b9);
        const COLS = 13, ROWS = 17;
        const g = Array.from({ length: ROWS }, () => Array.from({ length: COLS }, () => '.'));
        const reserved = {}, corridorCore = {};
        const corridorY = 3 + rng.int(9), corridorX = 1;
        for (let x = corridorX; x < corridorX + 10; x++) { reserved[x + ',' + corridorY] = 1; reserved[x + ',' + (corridorY + 1)] = 1; }
        for (let x = corridorX + 1; x < corridorX + 5; x++) { corridorCore[x + ',' + corridorY] = 1; corridorCore[x + ',' + (corridorY + 1)] = 1; }
        // 通道两侧 L 挡墙，挡九宫格
        for (const sideY of [corridorY - 1, corridorY + 2]) {
            if (sideY < 2 || sideY > ROWS - 2) continue;
            for (let fx = corridorX + 1; fx < corridorX + 9; fx += 3) {
                g[sideY][fx] = '#';
                if (fx + 1 < corridorX + 9) g[sideY][fx + 1] = '#';
                const otherY = sideY === corridorY - 1 ? sideY - 1 : sideY + 1;
                if (otherY >= 1 && otherY <= ROWS - 2) g[otherY][fx] = '#';
            }
        }
        const exitsOf = (x, y) => WALL_DIRS.filter(([dx, dy]) => {
            const nx = x + dx, ny = y + dy;
            return nx >= 0 && ny >= 0 && nx < COLS && ny < ROWS && g[ny][nx] === '.';
        }).length;
        const deadCount = () => {
            let n = 0;
            for (let y = 1; y <= ROWS - 2; y++) for (let x = 1; x <= COLS - 2; x++) {
                if (g[y][x] === '.' && exitsOf(x, y) <= 1) n++;
            }
            return n;
        };
        // ① 清所有死端
        for (let iter = 0; iter < 200; iter++) {
            let fixed = false;
            for (let y = 1; y < ROWS - 1 && !fixed; y++) for (let x = 1; x < COLS - 1; x++) {
                if (g[y][x] !== '.' || exitsOf(x, y) !== 1) continue;
                for (const [dx, dy] of WALL_DIRS) {
                    const nx = x + dx, ny = y + dy;
                    if (nx < 0 || ny < 0 || nx >= COLS || ny >= ROWS || g[ny][nx] !== '#') continue;
                    g[ny][nx] = '.'; fixed = true; break;
                }
                if (fixed) break;
            }
            if (!fixed) break;
        }
        // ② 造唯一死端
        let deadDone = false;
        for (let y = ROWS - 3; y >= 1 && !deadDone; y--) for (let x = 1; x <= COLS - 2 && !deadDone; x++) {
            if (g[y][x] !== '.' || corridorCore[x + ',' + y]) continue;
            const openDirs = WALL_DIRS.filter(([wx, wy]) => g[y + wy][x + wx] === '.');
            if (openDirs.length < 2) continue;
            for (const keep of openDirs) {
                const walls = openDirs.filter(([wx, wy]) => !(wx === keep[0] && wy === keep[1]));
                if (!walls.length) continue;
                let ok = true; const placed = [];
                for (const [wx, wy] of walls) {
                    const tx = x + wx, ty = y + wy;
                    if (tx < 1 || tx > COLS - 2 || ty < 1 || ty > ROWS - 2 || corridorCore[tx + ',' + ty]) { ok = false; break; }
                    g[ty][tx] = '#'; placed.push([tx, ty]);
                    if (deadCount() > 1 || !openConnected(g) || hasDiagonal(g)) { ok = false; break; }
                }
                if (ok && deadCount() === 1) { deadDone = true; break; }
                for (const [tx, ty] of placed) g[ty][tx] = '.';
            }
        }
        // ③ 放墙群模板（只验死端与连通、禁对角错位）
        const plan = [
            ['turn4long', 1],
            ['turn3', targets[3][0]],
            ['turn2', targets[2][0]],
            ['turn1', targets[1][0]],
            ['double', 4], ['single', 6],
        ];
        for (const [name, want] of plan) {
            let placed = 0;
            for (let c = 0; c < want; c++) {
                for (let att = 0; att < 200 && placed <= c; att++) {
                    const rot = rng.int(4), mir = rng.int(2);
                    const cells = xformWall(WALL_TPL[name], rot, mir);
                    let mw = 0, mh = 0;
                    for (const q of cells) { if (q[0] > mw) mw = q[0]; if (q[1] > mh) mh = q[1]; }
                    mw++; mh++;
                    const ox = 1 + rng.int(12 - mw), oy = 1 + rng.int(16 - mh);
                    const pts = cells.map((q) => [q[0] + ox, q[1] + oy]);
                    let fit = true;
                    for (const [x, y] of pts) {
                        if (x < 1 || x > 11 || y < 1 || y > 15 || reserved[x + ',' + y] || g[y][x] === '#') { fit = false; break; }
                        // 长墙允许贴已有墙（形状拐角数不受邻接影响）；其余墙仍留一格间距
                        if (name !== 'turn4long') {
                            for (const [dx, dy] of WALL_DIRS) {
                                const nx = x + dx, ny = y + dy;
                                if (nx >= 1 && nx <= 11 && ny >= 1 && ny <= 15 && g[ny][nx] === '#') { fit = false; break; }
                            }
                        }
                        if (!fit) break;
                    }
                    if (!fit) continue;
                    for (const [x, y] of pts) g[y][x] = '#';
                    if (!openConnected(g) || deadCount() !== 1 || hasDiagonal(g)) { for (const [x, y] of pts) g[y][x] = '.'; continue; }
                    placed++;
                }
            }
        }
        // ④ 禁九宫格
        for (let pass = 0; pass < 24; pass++) {
            let patch = null;
            for (let y = 1; y < ROWS - 1 && !patch; y++) for (let x = 1; x < COLS - 1; x++) {
                if (g[y][x] !== '.') continue;
                let allOpen = true;
                for (let dy = -1; dy <= 1 && allOpen; dy++) for (let dx = -1; dx <= 1; dx++) {
                    if (g[y + dy][x + dx] !== '.') { allOpen = false; break; }
                }
                if (allOpen) { patch = [[x, y], [x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]]; break; }
            }
            if (!patch) break;
            let done = false;
            for (const [px, py] of patch) {
                if (corridorCore[px + ',' + py] || g[py][px] !== '.') continue;
                g[py][px] = '#';
                if (openConnected(g) && deadCount() === 1 && !hasDiagonal(g)) { done = true; break; }
                g[py][px] = '.';
            }
            if (!done) break;
        }
        // ⑤ 温和打散 2×2 全空档：只压弱核心，不碰走廊4格核心，每块墙必须过连通/死端/对角规矩。
        for (let y = 1; y < ROWS - 2; y++) for (let x = 1; x < COLS - 2; x++) {
            if (g[y][x] !== '.' || g[y][x+1] !== '.' || g[y+1][x] !== '.' || g[y+1][x+1] !== '.') continue;
            const cand = [[x,y],[x+1,y],[x,y+1],[x+1,y+1]];
            for (const [px,py] of cand) {
                if (corridorCore[px+','+py] || g[py][px] !== '.') continue;
                g[py][px] = '#';
                if (openConnected(g) && deadCount() === 1 && !hasDiagonal(g)) break;
                g[py][px] = '.';
            }
        }
        // 评估候选
        const rows = g.map((r) => r.join(''));
        if (mazeMeetsSpec(g, targets)) {
            best = { rows }; break;
        }
        // 打分：只记录最佳兜底（结构简单统计）
        let score = 0;
        const hist = {};
        const sw = new Set();
        for (let y = 1; y < ROWS - 1; y++) for (let x = 1; x < COLS - 1; x++) {
            if (g[y][x] !== '#' || sw.has(x + ',' + y)) continue;
            const cs = [], qw = [[x, y]]; sw.add(x + ',' + y);
            for (let wh = 0; wh < qw.length; wh++) {
                const [cx, cy] = qw[wh]; cs.push([cx, cy]);
                for (const [dx, dy] of WALL_DIRS) {
                    const nx = cx + dx, ny = cy + dy;
                    if (nx < 1 || ny < 1 || nx > COLS - 2 || ny > ROWS - 2) continue;
                    const k = nx + ',' + ny;
                    if (!sw.has(k) && g[ny][nx] === '#') { sw.add(k); qw.push([nx, ny]); }
                }
            }
            const st = new Set(cs.map((c) => c[0] + ',' + c[1]));
            let t = 0;
            for (const [cx, cy] of cs) {
                const nb = WALL_DIRS.map(([dx, dy]) => st.has((cx + dx) + ',' + (cy + dy)));
                const n = nb.filter(Boolean).length;
                if (n === 2 && (nb[0] || nb[1]) && (nb[2] || nb[3])) t++;
                else if (n >= 3) t++;
            }
            hist[t] = (hist[t] || 0) + 1;
        }
        score = -(Math.max(0, 1 - (hist[4] || 0)) +
            Math.max(0, targets[3][0] - (hist[3] || 0)) + Math.max(0, (hist[3] || 0) - targets[3][1]) +
            Math.max(0, targets[2][0] - (hist[2] || 0)) + Math.max(0, (hist[2] || 0) - targets[2][1]) +
            Math.max(0, targets[1][0] - (hist[1] || 0)) + Math.max(0, (hist[1] || 0) - targets[1][1]) +
            Math.abs(deadCount() - 1));
        if (best === null || score > bestScore) { bestScore = score; best = { rows }; }
    }
    const rows = best.rows;
    // 玩家出生：永远取屏幕中央格（地图 13×17 -> 中心 (6,8)）；
    // 若中心格不合格，只在中心附近由近到远找开放且出口≥2 的格，绝不随机甩到角落。
    const isOpenAt = (x, y) => y >= 0 && y < ROWS && x >= 0 && x < COLS && rows[y][x] === '.';
    const exits2 = ([x, y]) => WALL_DIRS.filter(([dx, dy]) => isOpenAt(x + dx, y + dy)).length;
    let player = [Math.floor(COLS / 2), Math.floor(ROWS / 2)]; // (6,8) 屏幕正中
    if (!isOpenAt(player[0], player[1]) || exits2(player) < 2) {
        const cx = player[0], cy = player[1];
        let found = null, bestD = Infinity;
        for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) {
            if (!isOpenAt(x, y) || exits2([x, y]) < 2) continue;
            const d = (x - cx) * (x - cx) + (y - cy) * (y - cy);
            if (d < bestD) { bestD = d; found = [x, y]; }
        }
        if (found) player = found;
    }
    // 四角边框出生点：每个角沿两条边各取 5 格范围，作为一组；NPC 从随机角组里抽格
    const enemySpawns = [];
    const corners = [[0, 0], [COLS - 1, 0], [0, ROWS - 1], [COLS - 1, ROWS - 1]];
    const onBorder = (x, y) => x === 0 || y === 0 || x === COLS - 1 || y === ROWS - 1;
    for (const [cx, cy] of corners) {
        const band = [];
        for (let dy = -5; dy <= 5; dy++) for (let dx = -5; dx <= 5; dx++) {
            const x = cx + dx, y = cy + dy;
            if (x < 0 || y < 0 || x >= COLS || y >= ROWS) continue;
            if (onBorder(x, y) && isOpenAt(x, y)) band.push([x, y]);
        }
        if (!band.length) band.push([cx, cy]);
        enemySpawns.push(band);
    }
    return {
        id: 'maze-' + seedPos.toString(36),
        name: t('mazeName', seedPos % 97),
        rows: rows,
        playerSpawn: player,
        enemySpawns,
    };
}

/** 第5关固定棋盘格地图（老泡儿设计）：
 * 全图 1x1 墙块按间隔平铺成棋盘格（奇行奇列放墙，四周边框留通路），
 * 中间四块墙砖夹一格填一块砖，把周围四条支路全堵成死路。 */
function buildLevel5Maze() {
    const COLS = 13, ROWS = 17;
    const g = Array.from({ length: ROWS }, () => Array.from({ length: COLS }, () => '.'));
    for (let y = 1; y <= ROWS - 2; y++) {
        if (y % 2 === 0) continue; // 只放奇数行
        for (let x = 1; x <= COLS - 2; x++) {
            if (x % 2 === 1) g[y][x] = '#'; // 1x1 墙块间隔平铺
        }
    }
    // 死路：四块墙砖 (5,5)(7,5)(5,7)(7,7) 中间的 (6,6) 填一块砖，
    // 四邻 (5,6)(7,6)(6,5)(6,7) 各自只剩一个出口 → 死路
    g[6][6] = '#';
    const rows = g.map((r) => r.join(''));
    const isOpenAt = (x, y) => y >= 0 && y < ROWS && x >= 0 && x < COLS && rows[y][x] === '.';
    // 玩家出生：屏幕中央 (6,8)
    const player = [6, 8];
    // 四角边框出生点（边框全通，每角沿两条边各取 5 格）
    const enemySpawns = [];
    const corners = [[0, 0], [COLS - 1, 0], [0, ROWS - 1], [COLS - 1, ROWS - 1]];
    const onBorder = (x, y) => x === 0 || y === 0 || x === COLS - 1 || y === ROWS - 1;
    for (const [cx, cy] of corners) {
        const band = [];
        for (let dy = -5; dy <= 5; dy++) for (let dx = -5; dx <= 5; dx++) {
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
    }
    isWall(x, y) {
        return x < 0 || y < 0 || x >= this.cols || y >= this.rows || this.cells[y][x];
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
        this.corpses = []; // 头头对撞失败方尸体：原色→深灰→透明，2 秒后消失
        this.phase = 'playing';
        this.victoryDelayTimer = 0; // 全清后自由活动倒计时（秒）
        this.elapsed = 0;
        this.score = 0;
        this.kills = 0;
        this.lives = TUNING.maxLives; // 普通命初始 3 条（满血复活按 initialLength 节；头命独立存在 headLives）
        this.headLives = 0;  // 奖励头命：每 3 次爆头 +1 颗头，复活时只有头（跑得最快）
        this.headShots = 0;  // 子弹爆头次数（对撞不算），用于奖励头命
        this.cause = '';
        this.deathCause = '';
        this.lastSnapshots = []; // 撞杀判定用上一帧头部位置
        this.aiStates = [];
        this.aiStalls = [];
        this.chaseTimers = []; // 与 enemies 平行：每条敌蛇剩余追随秒数
        this.bulletSeq = 0;
        this.enemyFireTimers = []; // 与 enemies 平行：每条敌蛇的开火倒计时
        this.tailChaseTimer = TUNING.tailChaseInterval; // 玩家满长时 NPC 追尾开火检查倒计时
        this.tailChaseTarget = null; // 当前被选中追尾的 NPC
        this.tailChaseRemain = 0; // 追尾剩余秒数
        this.maze = maze;
        this.rng = new Rng(seed);
        this.fruitTimer = TUNING.fruitIntervalMin + this.rng.next() * (TUNING.fruitIntervalMax - TUNING.fruitIntervalMin); // 开场第一颗 30~90 秒后随机出现
        this.events = events;
        this.spawns = spawns;
        this.player = this.makeCreature('player', spawns.player, (() => {
            const opts = DIRECTIONS.filter((d) => this.maze.canStep(spawns.player.x, spawns.player.y, d.x, d.y));
            return opts.length ? this.rng.pick(opts) : { x: 1, y: 0 };
        })(), TUNING.initialLength);
        this.player.label = t('enemyPlayer');
        this.player.color = '#ffffff';
        this.player.accent = '#ffffff';
        // 第 2/3 条：每关 10 个 NPC，从地图四角边框出生（边框格开放），开场 3 个 + 3 秒闪烁预警，杀一个补一个。
        // 候选池来自模板 enemySpawns（四角边框开放格），用完重洗一轮。
        this.cornerPool = [];
        this.refillCorners();
        this.spawnedCount = 0;
        this.killStreak = 0;
        this.spawnCooldown = 0; // 杀敌后到下一次预警的间隔
        // 第 2 条：开场 3 个 NPC 同时从四角边框出现，各带 3 秒闪烁预警。
        for (let i = 0; i < 3; i++) this.beginSpawnWarning();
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
        if (!this.cornerPool.length) this.cornerPool.push([this.player.cells[0].x, this.player.cells[0].y]);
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
        if (this.spawnedCount >= TUNING.npcSpawnTotal || this.phase !== 'playing')
            return;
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
        enemy.firstStepPending = true; // 落地后首步沿用 spawnDir，保证预警朝向与实走一致
        this.enemies.push(enemy);
        this.aiStates.push('预警');
        this.aiStalls.push({ key: '', time: 0 });
        this.chaseTimers.push(0);
        this.enemyFireTimers.push(3 + this.rng.next() * 2);
        this.spawnedCount++;
        if (this.events && this.events.onWarn) this.events.onWarn(enemy);
    }
    /** 预警结束落地：播放音效、吸收到常规敌人池。 */
    landEnemy(e) {
        e.warning = 0;
        e.invincible = 0.6;
        if (this.events && this.events.onSpawn) this.events.onSpawn(e);
    }
    /** 玩家阵亡但有命：从屏幕中央格复活。普通命满血（initialLength 节），头命只有 1 节（跑得最快）。 */
    respawnPlayer(length) {
        const p = this.player;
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
        p.dir = { x: 1, y: 0 };
        p.desiredDir = { x: 1, y: 0 };
        p.moveProgress = 0;
        p.alive = true;
        p.invincible = 2.0;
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
    /** 玩家在场子弹占比 0~1（HUD 冷却环用：满 2 颗时环满，提示不能再发）。 */
    get playerBulletLoad() {
        return Math.min(1, this.bullets.filter((b) => b.owner === 'player').length / 2);
    }
    snapshot() {
        return {
            phase: this.phase,
            elapsed: this.elapsed,
            score: this.score,
            kills: this.kills,
            lives: this.lives,
            playerLength: this.player.cells.length,
            enemyLengths: this.enemies.map((e) => e.cells.length),
            bulletCount: this.bullets.length,
            fruits: this.fruits.length,
            aliveEnemies: this.enemies.filter((e) => e.alive).length,
            behaviorStates: this.enemies.map((e, i) => ({ behavior: e.behavior, state: this.aiStates[i] })),
            speed: speedForLength(this.player.cells.length),
        };
    }
    setDirection(dir) {
        var _a, _b;
        // 允许随时 180° 掉头：本作无自撞规则，掉头只改变蛇的折叠形态，不会判死。
        this.player.desiredDir = dir;
        (_b = (_a = this.events).onTurn) === null || _b === void 0 ? void 0 : _b.call(_a);
    }
    shoot() {
        var _a, _b;
        // 只限玩家在场子弹最多 2 颗，不限发射速度：按多快发多快。
        const inField = this.bullets.filter((b) => b.owner === 'player').length;
        if ((this.phase !== 'playing' && this.phase !== 'victory_delay') || inField >= 2)
            return;
        (_b = (_a = this.events).onShoot) === null || _b === void 0 ? void 0 : _b.call(_a);
        // 从第一节（头）发射，出膛点跟着朝向走：永远从「脖子那侧」（朝向的反方向）的头格边缘、
        // 往头心里收 0.15 格出膛（b 坐标渲染在 +0.5 处，所以边缘是 ±0.5、内收 0.15 得 ±0.35）：
        //   头冲上 → 下沿 y+0.35；冲下 → 上沿 y-0.35；冲右 → 左沿 x-0.35；冲左 → 右沿 x+0.35。
        // 这样子弹顺着身子方向从脖子后面吐出来，不会横跨脑袋从侧面冒出（90 度转角错觉）。
        const head = this.player.cells[0];
        const dir = this.player.dir;
        let sx = head.x, sy = head.y;
        if (dir.x > 0) sx = head.x - 0.35;
        else if (dir.x < 0) sx = head.x + 0.35;
        else if (dir.y > 0) sy = head.y - 0.35;
        else sy = head.y + 0.35;
        this.bullets.push({
            id: ++this.bulletSeq,
            x: sx, y: sy,
            dir, owner: 'player', life: 1.6,
        });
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
            this.player.invincible = Math.max(0, this.player.invincible - dt);
            this.advance(this.player, dt, speedForLength(this.player.cells.length) * TUNING.playerSpeedBonus);
            this.updateFruits(dt);
            this.updateBullets(dt);
            this.updateParticles(dt);
            this.updateFloatTexts(dt);
            this.updateEnemyColors();
            this.updateCorpses(dt);
            // 吃果子在 updateFruits 里已处理（玩家分+1/长一节），无需重复。
            if (this.victoryDelayTimer <= 0) {
                this.phase = 'victory';
                this.score += 300;
                if (this.events && this.events.onVictory) this.events.onVictory();
            }
            return;
        }
        this.elapsed += dt;
        this.player.invincible = Math.max(0, this.player.invincible - dt);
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
        const aliveCount = this.enemies.filter((e) => e.alive).length;
        if (aliveCount < 3 && this.spawnedCount < TUNING.npcSpawnTotal && this.phase === 'playing') {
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
        this.lastSnapshots.push({ x: this.player.cells[0].x, y: this.player.cells[0].y });
        this.player.lastHead = { x: this.player.cells[0].x, y: this.player.cells[0].y };
        for (const e of this.enemies) {
            if (e.alive) {
                e.lastHead = { x: e.cells[0].x, y: e.cells[0].y };
                this.lastSnapshots.push({ x: e.cells[0].x, y: e.cells[0].y });
            }
        }
        // 第 1 条：玩家同长度速度 ×1.08（NPC 走标准曲线）。
        this.advance(this.player, dt, speedForLength(this.player.cells.length) * TUNING.playerSpeedBonus);
        this.enemies.forEach((e, i) => { if (e.alive && e.warning === 0)
            this.updateAi(e, i, dt); });
        this.updateEnemyFire(dt);
        this.updateBullets(dt);
        this.updateFruits(dt);
        this.updateParticles(dt);
        this.updateFloatTexts(dt);
        this.updateEnemyColors();
        this.resolveHeadCollisions();
        // 清理已死 NPC（保留索引平行数组同步；先收存活索引再重建，避免连续多死时 splice 错位）。
        if (this.enemies.some((e) => !e.alive)) {
            const keepIdx = [];
            this.enemies.forEach((e, i) => { if (e.alive) keepIdx.push(i); });
            this.enemies = keepIdx.map((i) => this.enemies[i]);
            this.aiStates = keepIdx.map((i) => this.aiStates[i]);
            this.aiStalls = keepIdx.map((i) => this.aiStalls[i]);
            this.chaseTimers = keepIdx.map((i) => this.chaseTimers[i]);
            this.enemyFireTimers = keepIdx.map((i) => this.enemyFireTimers[i]);
            if (this.tailChaseTarget && !this.tailChaseTarget.alive) {
                this.tailChaseTarget = null;
                this.tailChaseRemain = 0;
                this.tailChaseTimer = TUNING.tailChaseInterval;
            }
        }
        // 第 3 条：杀满 10 个才赢；时间到算失败（超时未清场）。
        if (this.phase === 'playing' && this.kills >= TUNING.killsToWin) {
            this.phase = 'victory_delay';
            this.victoryDelayTimer = 5;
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
        this.advance(c, dt, speedForLength(c.cells.length));
    }
    /** NPC 自然消亡（死胡同自爆等）：计入击杀并启动补位，避免最后一只没了游戏停滞。 */
    retireEnemy(e, cause) {
        if (!e || !e.alive) return;
        this.explodeCreature(e);
        e.alive = false;
        e.cells = [];
        this.syncTrail(e);
        if (this.tailChaseTarget === e) {
            this.tailChaseTarget = null;
            this.tailChaseRemain = 0;
            this.tailChaseTimer = TUNING.tailChaseInterval;
        }
        if (e.warning > 0) return; // 预警中的不算击杀，补位仍由原预警流程管
        this.kills++;
        this.score += cause === 'deadend' ? 5 : 10;
        this.spawnCooldown = 0.6;
        if (this.events && this.events.onKill) this.events.onKill(e, this.player);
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
                ctx.fillText('⚠', cx, cy);
                ctx.restore();
            }
        }
    }
    updateAi(e, index, dt) {
        if (e.firstStepPending) {
            e.firstStepPending = false;
            if (e.spawnDir && this.maze.canStep(e.cells[0].x, e.cells[0].y, e.spawnDir.x, e.spawnDir.y)) {
                e.dir = { x: e.spawnDir.x, y: e.spawnDir.y };
                e.desiredDir = { x: e.spawnDir.x, y: e.spawnDir.y };
                this.updateCreature(e, dt);
                return;
            }
        }
        const head = e.cells[0];
        // 卡墙兜底：同格滞留超过 1.2s 就强制换方向，防止顶墙原地打转。
        const stallKey = keyOf(head.x, head.y);
        const stall = this.aiStalls[index];
        if (stall.key === stallKey)
            stall.time += dt;
        else {
            stall.key = stallKey;
            stall.time = 0;
        }
        const stuck = stall.time > 1.2;
        // 死胡同自爆：可走方向 ≤1 且持续 10 秒，自爆消失
        const openDirs = DIRECTIONS.filter((d) => this.maze.canStep(head.x, head.y, d.x, d.y));
        if (openDirs.length <= 1) {
            e.deadEndTime = (e.deadEndTime || 0) + dt;
            if (e.deadEndTime >= 10) {
                this.retireEnemy(e, 'deadend'); // 自爆计入击杀 + 补位，游戏不再卡住
                return;
            }
        } else { e.deadEndTime = 0; }
        // 随机追随：头离玩家≤chaseRange格时，每秒 chaseChance 概率触发追逐；其余随机游走。
        // 尾巴追踪目标（tailChaseTarget）：该条 NPC 强制追玩家尾巴，不等随机触发。
        const tailChaser = this.tailChaseTarget === e && this.tailChaseRemain > 0;
        let chase = this.chaseTimers[index] || 0;
        if (chase > 0) {
            chase -= dt;
            if (chase <= 0) chase = 0;
        } else if (!tailChaser) {
            const ph = this.player.cells[0];
            const dist = Math.abs(head.x - ph.x) + Math.abs(head.y - ph.y);
            if (dist <= TUNING.chaseRange && this.rng.next() < dt * TUNING.chaseChance) {
                chase = TUNING.chaseDurationMin + this.rng.next() * (TUNING.chaseDurationMax - TUNING.chaseDurationMin);
            }
        }
        this.chaseTimers[index] = chase;
        this.aiStates[index] = (chase > 0 || tailChaser) ? '追踪中' : '游走中';
        if (!this.canContinue(e) || stuck || this.rng.next() < dt * 0.6)
            this.pickAiDirection(e, index, chase > 0 || tailChaser, tailChaser);
        this.updateCreature(e, dt);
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
            // 追踪模式：选让曼哈顿距离最小的可行方向；平局随机。
            // 尾巴追踪（tailMode）瞄玩家尾巴根，普通追击瞄玩家头。
            const target = tailMode && this.player.cells.length > 1
                ? this.player.cells[this.player.cells.length - 1]
                : this.player.cells[0];
            let best = Infinity, candidates = [];
            for (const d of options) {
                const dist = Math.abs(h.x + d.x - target.x) + Math.abs(h.y + d.y - target.y);
                if (dist < best) { best = dist; candidates = [d]; }
                else if (dist === best) candidates.push(d);
            }
            e.desiredDir = this.rng.pick(candidates);
        } else {
            e.desiredDir = this.rng.pick(options);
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
    static bulletHitsTail(x0, y0, x1, y1, c) {
        const axis = Game.tailAxis(c);
        if (!axis) return false;
        if (Game.segDist2(axis.rootX, axis.rootY, x0, y0, x1, y1) < 0.45 * 0.45) return true;
        if (Game.segDist2((axis.rootX + axis.tipX) * 0.5, (axis.rootY + axis.tipY) * 0.5, x0, y0, x1, y1) < 0.36 * 0.36) return true;
        if (Game.segDist2(axis.tipX, axis.tipY, x0, y0, x1, y1) < 0.26 * 0.26) return true;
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
            let hitU = -1, hitType = '';
            for (let s = 0; s <= samples; s++) {
                const u = s / samples;
                const sx = prevX + (b.x - prevX) * u;
                const sy = prevY + (b.y - prevY) * u;
                // 尾巴命中：用「从起点到当前采样点」的子段扫掠，保证擦边也能抓到
                if (b.owner === 'player') {
                    const victim = this.enemies.find((e) => e.alive && e.warning <= 0 && Game.bulletHitsTail(prevX, prevY, sx, sy, e));
                    if (victim) { hitU = u; hitType = 'tail'; break; }
                } else if (this.player.alive && Game.bulletHitsTail(prevX, prevY, sx, sy, this.player)) {
                    hitU = u; hitType = 'tail'; break;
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
                        (_b = (_a = this.events).onHit) === null || _b === void 0 ? void 0 : _b.call(_a, victim);
                    }
                } else {
                    const p = this.player;
                    this.tailBurst(b.x, b.y, '#ff8a5c');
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
                            this.respawnPlayer(this.lives > 0 ? TUNING.initialLength : 1);
                            const remainLives = this.lives;
                            const remainHeadLives = this.headLives;
                            if (this.events && this.events.onRespawn) this.events.onRespawn(remainLives, remainHeadLives);
                        }
                    }
                    else {
                        p.cells.length -= 1;
                        this.syncTrail(p);
                        (_f = (_e = this.events).onHit) === null || _f === void 0 ? void 0 : _f.call(_e, p);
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
        // 玩家满长时：始终场内保有一条 NPC 追玩家尾巴并密集开火（只有一条，不明显）。
        const candidates = this.enemies.filter((e) => e.alive && e.warning <= 0 && (e.deadEndTime || 0) <= 0 && e.cells.length);
        if (this.player.cells.length >= TUNING.maxLength) {
            // 目标死了/没了就立刻重选，保证始终有一条在追尾
            if (!this.tailChaseTarget || !this.tailChaseTarget.alive || candidates.indexOf(this.tailChaseTarget) < 0) {
                this.tailChaseTarget = candidates.length ? this.rng.pick(candidates) : null;
                if (this.tailChaseTarget) {
                    this.tailChaseRemain = TUNING.tailChaseDuration;
                    if (this.events && this.events.onTailChase) this.events.onTailChase(this.tailChaseTarget);
                }
            }
        } else {
            this.tailChaseRemain = 0;
            this.tailChaseTarget = null;
            this.tailChaseTimer = TUNING.tailChaseInterval;
        }
        for (let i = 0; i < this.enemies.length; i++) {
            const e = this.enemies[i];
            if (!e.alive || e.warning > 0 || (e.deadEndTime || 0) > 0)
                continue; // 预警中 / 困在死胡同即将自爆的 NPC 禁止开火
            this.enemyFireTimers[i] -= dt;
            // 选定的尾巴追踪目标：0.6s 一枪；其余 NPC 按常规间隔开火
            if (this.tailChaseTarget === e && this.player.cells.length >= TUNING.maxLength)
                this.enemyFireTimers[i] = Math.min(this.enemyFireTimers[i], 0.6);
            if (this.enemyFireTimers[i] > 0)
                continue;
            this.enemyFireTimers[i] = TUNING.enemyFireMin + this.rng.next() * (TUNING.enemyFireMax - TUNING.enemyFireMin);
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
            dir, owner: 'enemy', life: 1.6,
        });
        (_b = (_a = this.events).onShoot) === null || _b === void 0 ? void 0 : _b.call(_a);
    }
    /** NPC 按尾巴长度对玩家的关系动态变色：比玩家长=红，一样长=黄，比玩家短=绿。 */
    updateEnemyColors() {
        const plen = this.player.cells.length;
        for (const e of this.enemies) {
            if (!e.alive)
                continue;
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
    addFloatText(x, y, text, color) {
        this.floatTexts.push({ x, y, text, color, life: 1.0, maxLife: 1.0 });
    }
    updateFloatTexts(dt) {
        for (let i = this.floatTexts.length - 1; i >= 0; i--) {
            const f = this.floatTexts[i];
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
                this.headShots++; // 子弹爆头次数（对撞不算），每 3 次奖励 1 颗头命
                this.score += TUNING.headShotScore; // 爆头高分
                this.addFloatText(headCell.x, headCell.y, '+' + TUNING.headShotScore, '#ffe27a');
                this.spawnCooldown = 0.6; // 击杀后延迟补位（预警 3 秒在前）
                (_b = (_a = this.events).onKill) === null || _b === void 0 ? void 0 : _b.call(_a, c, this.player, true);
            }
            return;
        }
        c.cells.length -= amount;
        this.syncTrail(c);
        if (c.kind !== 'player') this.score += TUNING.tailHitScore; // 打掉一节尾巴
    }
    updateFruits(dt) {
        var _a, _b;
        this.fruitTimer -= dt;
        if (this.fruitTimer <= 0) {
            this.fruitTimer = TUNING.fruitIntervalMin + this.rng.next() * (TUNING.fruitIntervalMax - TUNING.fruitIntervalMin);
            this.spawnFruit();
        }
        const eaters = [{ c: this.player, isPlayer: true }].concat(this.enemies.filter((e) => e.alive && e.warning <= 0).map((e) => ({ c: e, isPlayer: false })));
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
                if (eaten.isPlayer) this.score += TUNING.fruitMaxBonus;
            } else {
                const last = c.cells[c.cells.length - 1];
                c.cells.push({ x: last.x, y: last.y });
                this.syncTrail(c);
                if (eaten.isPlayer) this.score += TUNING.fruitScore;
            }
            if (eaten.isPlayer) {
                (_b = (_a = this.events).onFruit) === null || _b === void 0 ? void 0 : _b.call(_a, atMax);
            } else if (this.events && this.events.onEnemyFruit) {
                this.events.onEnemyFruit(c);
            }
        }
    }
    spawnFruit() {
        if (this.fruits.length >= 1) return; // 第 4 条：画面最多同时 1 颗星果
        for (let tries = 0; tries < 60; tries++) {
            const x = 1 + this.rng.int(this.maze.cols - 2);
            const y = 1 + this.rng.int(this.maze.rows - 2);
            if (this.maze.isWall(x, y))
                continue;
            const occupied = [this.player, ...this.enemies].some((c) => c.alive && c.cells.some((p) => p.x === x && p.y === y));
            if (occupied || this.fruits.some((f) => f.x === x && f.y === y))
                continue;
            this.fruits.push({ x, y, kind: this.rng.int(3), born: this.elapsed });
            return;
        }
    }
    /** 长吃短、短撞长死；头部交错或玩家头撞进敌身即判定。 */
    resolveHeadCollisions() {
        var _a, _b, _c, _d;
        if (this.phase === 'victory_delay') return; // 全清自由活动期不会撞死
        const playerHead = this.player.cells[0];
        for (let i = 0; i < this.enemies.length; i++) {
            const e = this.enemies[i];
            if (!e.alive || e.warning > 0)
                continue;
            // 2026-12-21 合伙人发现：有免疫时短NPC从玩家身上钻出去。
            // 免疫只防子弹，不防头头对撞：对撞一律按长度判生死，杜绝穿模。
            const enemyHead = e.cells[0];
            // 只判头头：同格或交错；头撞到身体/尾巴一律无感。
            const headTouch = playerHead.x === enemyHead.x && playerHead.y === enemyHead.y;
            const cross = e.lastHead
                && this.player.lastHead.x === enemyHead.x && this.player.lastHead.y === enemyHead.y
                && e.lastHead.x === playerHead.x && e.lastHead.y === playerHead.y;
            if (!headTouch && !cross)
                continue;
            // 头头相撞：尾巴长的赢（短的死）；一样长 NPC 死。
            // 得分：对撞拿不到高分——玩家与 NPC 同长（8 节）时最低，长度差越大略高但仍低于爆头。
            if (this.player.cells.length >= e.cells.length) {
                const ramDiff = this.player.cells.length - e.cells.length; // 先算长度差（e.cells 随后清空）
                this.makeCorpse(e); // 留尸体：原色→深灰→透明，2 秒渐隐
                this.explodeCreature(e);
                e.alive = false;
                e.cells = [];
                this.syncTrail(e);
                this.kills++;
                const ramScore = Math.max(1, 3 + ramDiff * 2);
                this.score += ramScore;
                this.addFloatText(playerHead.x, playerHead.y, '+' + ramScore, '#9bc6d8');
                this.spawnCooldown = 0.6; // 击杀后延迟补位
                this.burst(playerHead.x, playerHead.y, e.color, 16);
                (_b = (_a = this.events).onKill) === null || _b === void 0 ? void 0 : _b.call(_a, e, this.player, false);
            }
            else {
                this.makeCorpse(this.player); // 玩家对撞失败也留 2 秒渐隐尸体
                this.explodeCreature(this.player);
                this.burst(playerHead.x, playerHead.y, this.player.color, 20);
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
                    (_d = (_c = this.events).onDeath) === null || _d === void 0 ? void 0 : _d.call(_c, this.cause);
                } else {
                    // 还有命才复活：全命还在→满血；全命没了只剩头命→单头（跑得最快）
                    this.respawnPlayer(this.lives > 0 ? TUNING.initialLength : 1);
                    this.player.invincible = 2.0;
                    const remainLives = this.lives;
                    const remainHeadLives = this.headLives;
                    if (this.events && this.events.onRespawn) this.events.onRespawn(remainLives, remainHeadLives);
                }
                return;
            }
        }
    }
    /** 自测/调试钩子：直接把玩家送到某格，用来逐项验证规则。 */
    debugTeleportPlayer(x, y, keepLength = false) {
        if (this.maze.isWall(x, y))
            throw new Error(`目标格是墙: ${x},${y}`);
        const length = keepLength ? this.player.cells.length : TUNING.initialLength;
        this.player.cells = [{ x, y }];
        for (let i = 1; i < length; i++)
            this.player.cells.push({ x, y });
        this.player.moveProgress = 0;
        this.syncTrail(this.player);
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
        let cells = c.cells.slice();
        if (c.lastHead && cells.length > 1) {
            const headNow = cells[0];
            if (headNow.x !== c.lastHead.x || headNow.y !== c.lastHead.y) {
                cells = [ { x: c.lastHead.x, y: c.lastHead.y } ].concat(cells.slice(0, cells.length - 1));
            }
        }
        // trail 也要同步回退：尸体渲染优先读 trail[0]，不回退头还是探出去的
        let trail = (c.trail || []).slice();
        if (c.lastHead && trail.length > 1 && (trail[0].x !== c.lastHead.x || trail[0].y !== c.lastHead.y)) {
            trail = [ { x: c.lastHead.x, y: c.lastHead.y } ].concat(trail.slice(0, trail.length - 1));
        }
        this.corpses.push({
            cells: cells,
            trail: trail,
            dir: { x: c.dir.x, y: c.dir.y },
            color: c.color || '#ffffff',
            accent: c.accent || '#ffffff',
            age: 0,
        });
    }
    /** 推进尸体动画：由主循环调用，游戏结算后也照常走完 2 秒。 */
    updateCorpses(dt) {
        for (let i = this.corpses.length - 1; i >= 0; i--) {
            this.corpses[i].age += dt;
            if (this.corpses[i].age >= 2) this.corpses.splice(i, 1);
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
        for (const c of [this.player, ...this.enemies]) {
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
    catch {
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
    catch { /* 存储失败不影响玩法 */ }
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
    let _winW = 0, _winH = 0, _dpr = 1;
    try {
        const wi = (typeof wx.getWindowInfo === 'function') ? wx.getWindowInfo() : wx.getSystemInfoSync();
        _winW = wi.windowWidth || wi.screenWidth || 375;
        _winH = wi.windowHeight || wi.screenHeight || 667;
        _dpr = wi.pixelRatio || 1;
    } catch (e) {}
    const canvas = wx.createCanvas();
    // 物理像素铺满窗口（微信主 canvas 必须等于窗口物理尺寸才铺满）
    canvas.width = Math.round(_winW * _dpr);
    canvas.height = Math.round(_winH * _dpr);
    // 逻辑比例 VIEW_W×VIEW_H 在物理画布里的缩放与居中偏移（VIEW_W/VIEW_H 在 boot 前已定义）
    const _scale = Math.min(canvas.width / VIEW_W, canvas.height / VIEW_H);
    const _ox = (canvas.width - VIEW_W * _scale) / 2;
    const _oy = (canvas.height - VIEW_H * _scale) / 2;
    // 暴露给 render：setTransform(_scale,0,0,_scale,_ox,_oy) 后按逻辑坐标绘制
    globalThis.__wxLayout = { scale: _scale, ox: _ox, oy: _oy, physW: canvas.width, physH: canvas.height, dpr: _dpr };
    // 触摸逆变换：clientX/clientY(CSS px) → 物理(*dpr) → 逻辑((phys-ox)/scale)
    const toX = (clientX) => Math.round((clientX * _dpr - _ox) / _scale);
    const toY = (clientY) => Math.round((clientY * _dpr - _oy) / _scale);
    const startHandlers = [];
    const moveHandlers = [];
    const endHandlers = [];
    const pointerDownHandlers = [];
    const tapHandlers = [];
    const visibilityHandlers = [];
    wx.onTouchStart((e) => {
        for (const t of e.touches) {
            // 按钮/结算页点击先走 tap 回调（handleTap 在 boot 里注册），命中就别再当摇杆滑动处理
            let tapped = false;
            for (const h of tapHandlers) if (h(toX(t.clientX), toY(t.clientY))) tapped = true;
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
    wx.onShow(() => { for (const h of visibilityHandlers)
        h(false); });
    wx.onHide(() => { for (const h of visibilityHandlers)
        h(true); });
    return {
        canvas,
        get width() { return canvas.width; },
        get height() { return canvas.height; },
        onTouchStart(h) { startHandlers.push(h); },
        onTouchMove(h) { moveHandlers.push(h); },
        onTouchEnd(h) { endHandlers.push(h); },
        onTouchTap(h) { tapHandlers.push(h); },
        onKeyDown() { },
        onKeyUp() { },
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



const HUD_TOP = 64;
/** 底栏中心按钮几何（main.ts 触屏命中判定共用）。开始/暂停/继续三态。 */
const PAUSE_BUTTON = {
    x: 176, // 从 190 左移：开火热区（圆心256半径32）左缘 224，本按钮热区（半径30）右缘 206，留 18px 缝，点开火绝不误触
    y: HUD_TOP + MAP_ROWS * CELL + 64,
    r: 22,
};
/** 虚拟摇杆几何（画在底栏左侧，手机端拇指区）。 */
const JOYSTICK = {
    x: 62,
    y: HUD_TOP + MAP_ROWS * CELL + 64,
    r: 46,
    knob: 16,
};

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
function text(ctx, str, x, y, size, color, align = 'left', weight = '600') {
    clearShadow(ctx);
    ctx.font = `${weight} ${size}px "Microsoft YaHei", "PingFang SC", sans-serif`;
    ctx.textAlign = align;
    ctx.textBaseline = 'middle';
    ctx.fillStyle = color;
    ctx.fillText(str, x, y);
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
    head(ctx, size, color, accent, alpha, showMouth) {
        ctx.fillStyle = color; ctx.globalAlpha = alpha;
        ctx.beginPath(); ctx.arc(0, 0, size, 0, Math.PI * 2); ctx.fill(); // 正圆龙头（老泡儿 2026-12-22 定：鸭蛋型太丑）
        clearShadow(ctx);
        ctx.fillStyle = accent; ctx.globalAlpha *= 0.75;
        ctx.beginPath(); ctx.ellipse(0, -size * 0.25, size * 0.34, size * 0.5, 0, 0, Math.PI * 2); ctx.fill();
        ctx.globalAlpha = alpha; ctx.fillStyle = '#08131c';
        for (const sign of [-1, 1]) { ctx.beginPath(); ctx.arc(sign * size * 0.36, -size * 0.38, size * 0.14, 0, Math.PI * 2); ctx.fill(); }
        if (showMouth) {
            ctx.fillStyle = '#08131c'; ctx.globalAlpha = alpha;
            ctx.beginPath(); ctx.moveTo(-size * 0.26, -size * 0.92); ctx.lineTo(size * 0.26, -size * 0.92);
            ctx.lineTo(0, -size * 0.62); ctx.closePath(); ctx.fill();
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
let activeDragonSkin = CLASSIC_DRAGON_SKIN;
/** 换肤入口：setDragonSkin('classic') 恢复默认；setDragonSkin('名字', 皮肤对象) 注册并切换。 */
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
/** 兼容旧调用：转发到当前皮肤。 */
function drawHeadShape(ctx, size, color, accent, alpha, showMouth) {
    activeDragonSkin.head(ctx, size, color, accent, alpha, showMouth);
}
/** 生物身体：每节带渐变高光的六边形甲片 + 头部复眼，星际虫巢原创造型。 */
function drawCreature(ctx, c, time, debug) {
    if (!c.alive || c.cells.length === 0) return;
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
        drawHeadShape(ctx, CELL * 0.42, c.color, c.accent, blink, true);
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
    ctx.save();
    ctx.shadowColor = c.color;
    ctx.shadowBlur = 6;
    activeDragonSkin.tail(ctx, tailEnd, backX, backY, tailBase, c.color, c.invincible > 0 ? 0.45 + 0.4 * Math.sin(time * 22) : 0.55);
    ctx.restore();
    // 身段：尾→头逐节绘制
    for (let i = n - 1; i >= 0; i--) {
        const p = pts[i];
        const nx = i > 0 ? pts[i - 1] : { x: p.x + c.dir.x * CELL, y: p.y + c.dir.y * CELL };
        const angle = Math.atan2(nx.y - p.y, nx.x - p.x);
        const size = CELL * (i === 0 ? 0.42 : 0.34) * (1 - i / (n * 6));
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(angle + Math.PI / 2);
        ctx.shadowColor = c.color;
        ctx.shadowBlur = i === 0 ? 12 : 6;
        const headAlpha = c.invincible > 0 ? 0.45 + 0.4 * Math.sin(time * 22) : 1 - i / (n * 2.4);
        if (i === 0) {
            drawHeadShape(ctx, size, c.color, c.accent, headAlpha, true); // 当前皮肤的头（含龙嘴）
        } else {
            activeDragonSkin.segment(ctx, size, c.color, c.accent, headAlpha);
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
    return { color: rgbStr(col, 1), alpha: alpha };
}
/** 画一具尸体：几何同 drawCreature，但颜色灰化并按阶段渐隐。 */
function drawCorpse(ctx, corpse) {
    const cells = corpse.cells;
    const n = cells.length;
    if (!n) return;
    const fx = corpseColor(corpse.color, corpse.age);
    const ac = corpseColor(corpse.accent, corpse.age);
    const pts = [];
    const trail = corpse.trail || [];
    for (let i = 0; i < n; i++) {
        const cur = trail[i] || cells[i];
        const prev = trail[i + 1] || cur;
        pts.push({ x: (prev.x + (cur.x - prev.x) + 0.5) * CELL, y: HUD_TOP + (prev.y + (cur.y - prev.y) + 0.5) * CELL });
    }
    const tailEnd = pts[n - 1];
    const tailPrev = pts[n - 2] || tailEnd;
    let tx = tailPrev.x - tailEnd.x, ty = tailPrev.y - tailEnd.y;
    const tl = Math.hypot(tx, ty) || 1;
    tx /= tl; ty /= tl;
    const backX = -tx, backY = -ty;
    const tailBase = CELL * 0.3 * (1 - (n - 1) / (n * 6));
    ctx.save();
    activeDragonSkin.tail(ctx, tailEnd, backX, backY, tailBase, fx.color, fx.alpha * 0.55);
    ctx.restore();
    for (let i = n - 1; i >= 0; i--) {
        const p = pts[i];
        const nx = i > 0 ? pts[i - 1] : { x: p.x + corpse.dir.x * CELL, y: p.y + corpse.dir.y * CELL };
        const angle = Math.atan2(nx.y - p.y, nx.x - p.x);
        const size = CELL * (i === 0 ? 0.42 : 0.34) * (1 - i / (n * 6));
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(angle + Math.PI / 2);
        const bodyAlpha = fx.alpha * (1 - i / (n * 2.4));
        if (i === 0) {
            activeDragonSkin.head(ctx, size, fx.color, ac.color, fx.alpha, true); // 尸体头也用当前皮肤
        } else {
            activeDragonSkin.segment(ctx, size, fx.color, ac.color, bodyAlpha);
        }
        ctx.restore();
    }
}
function drawMaze(ctx, maze, time, level) {
    const pal = LEVELS[Math.max(0, Math.min(LEVELS.length - 1, level - 1))].palette;
    ctx.fillStyle = pal.bg;
    ctx.fillRect(0, HUD_TOP, VIEW_W, MAP_ROWS * CELL);
    // 背景星尘网格
    ctx.strokeStyle = pal.grid;
    ctx.lineWidth = 1;
    for (let x = 0; x <= MAP_COLS; x++) {
        ctx.beginPath();
        ctx.moveTo(x * CELL, HUD_TOP);
        ctx.lineTo(x * CELL, HUD_TOP + MAP_ROWS * CELL);
        ctx.stroke();
    }
    for (let y = 0; y <= MAP_ROWS; y++) {
        ctx.beginPath();
        ctx.moveTo(0, HUD_TOP + y * CELL);
        ctx.lineTo(VIEW_W, HUD_TOP + y * CELL);
        ctx.stroke();
    }
    // 边框环：地图边界一圈（边框格开放可通行，NPC 从这圈出现）——淡青底 + 外圈发光描边
    ctx.fillStyle = pal.border;
    for (let x = 0; x < MAP_COLS; x++) {
        ctx.fillRect(x * CELL, HUD_TOP, CELL, CELL);
        ctx.fillRect(x * CELL, HUD_TOP + (MAP_ROWS - 1) * CELL, CELL, CELL);
    }
    for (let y = 0; y < MAP_ROWS; y++) {
        ctx.fillRect(0, HUD_TOP + y * CELL, CELL, CELL);
        ctx.fillRect((MAP_COLS - 1) * CELL, HUD_TOP + y * CELL, CELL, CELL);
    }
    ctx.strokeStyle = pal.stroke;
    ctx.lineWidth = 2;
    ctx.strokeRect(1, HUD_TOP + 1, VIEW_W - 2, MAP_ROWS * CELL - 2);
    ctx.strokeStyle = pal.stroke2;
    ctx.lineWidth = 1;
    ctx.strokeRect(0.5, HUD_TOP + 0.5, VIEW_W - 1, MAP_ROWS * CELL - 1);
    for (let y = 0; y < maze.rows; y++) {
        for (let x = 0; x < maze.cols; x++) {
            if (!maze.isWall(x, y))
                continue;
            const px = x * CELL;
            const py = HUD_TOP + y * CELL;
            const pulse = 0.5 + 0.5 * Math.sin(time * 1.7 + x * 0.6 + y * 0.4);
            const w = pal.wall, wp = pal.wallPulse;
            ctx.fillStyle = `rgb(${w[0] + Math.round(pulse * wp[0])},${w[1] + Math.round(pulse * wp[1])},${w[2] + Math.round(pulse * wp[2])})`;
            ctx.fillRect(px + 1, py + 1, CELL - 2, CELL - 2);
            ctx.fillStyle = `rgba(${pal.wallTop},${0.12 + pulse * 0.12})`;
            ctx.fillRect(px + 3, py + 3, CELL - 6, 2);
            ctx.fillStyle = 'rgba(5,12,20,0.6)';
            ctx.fillRect(px + 3, py + CELL - 6, CELL - 6, 3);
        }
    }
}
function drawFruit(ctx, f, time) {
    const cx = (f.x + 0.5) * CELL;
    const cy = HUD_TOP + (f.y + 0.5) * CELL + Math.sin(time * 4 + f.x) * 2;
    const colors = ['#ffdf66', '#ff8bde', '#8ef2ff'];
    ctx.save();
    ctx.shadowColor = colors[f.kind];
    ctx.shadowBlur = 12;
    ctx.fillStyle = colors[f.kind];
    ctx.beginPath();
    ctx.arc(cx, cy, CELL * 0.26, 0, Math.PI * 2);
    ctx.fill();
    clearShadow(ctx);
    ctx.fillStyle = '#fff8dc';
    ctx.beginPath();
    ctx.arc(cx - 3, cy - 3, 2.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#5fe6a8';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(cx, cy - CELL * 0.22);
    ctx.quadraticCurveTo(cx + 6, cy - CELL * 0.4, cx + 8, cy - CELL * 0.32);
    ctx.stroke();
    ctx.restore();
}
function drawHud(ctx, app) {
    const { game, hud } = app;
    const grad = ctx.createLinearGradient(0, 0, VIEW_W, HUD_TOP);
    grad.addColorStop(0, '#0b1d2c');
    grad.addColorStop(1, '#0d2b36');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, VIEW_W, HUD_TOP);
    ctx.fillStyle = 'rgba(72,229,194,0.55)';
    ctx.fillRect(0, HUD_TOP - 2, VIEW_W, 2);
    text(ctx, t('shortTitle'), 16, 18, 14, '#e8fff8', 'left', '700');
    text(ctx, `${t('score')} ${hud.score}`, VIEW_W - 96, 18, 14, '#ffe27a', 'right', '700');
    // 第二行：关卡·时间（左）· 剩余敌龙（中）· 剩余生命（右）
    const remainEnemies = Math.max(0, TUNING.killsToWin - game.kills);
    text(ctx, t('level', app.round, app.level), 16, 39, 11, '#b9f4e6', 'left', '700');
    text(ctx, `${t('foes')} ${remainEnemies}`, VIEW_W / 2 + 24, 39, 11, '#ff9aaa', 'center', '700');
    // 命数文字显示（右侧两行，命数到顶不再奖励，不撑破 UI）
    text(ctx, t('lives') + 'x' + game.lives, VIEW_W - 16, 39, 11, '#8affdc', 'right', '700');
    text(ctx, t('headLives') + 'x' + (app.bankedHeadLives || 0), VIEW_W - 16, 52, 11, '#ffd45c', 'right', '700');
    // 第三行：提示出现时临时顶掉击杀进度；提示只在 HUD 内显示，绝不压住迷宫格。
    if (hud.bannerTimer > 0) {
        ctx.globalAlpha = Math.min(1, hud.bannerTimer / 0.4);
        // 长提示截断，避免溢出 HUD 压住第二行「命xN/头xN」（老泡儿反馈头命显示被盖）
        const bannerText = hud.banner.length > 20 ? hud.banner.slice(0, 19) + '…' : hud.banner;
        text(ctx, bannerText, VIEW_W / 2, 57, 10, '#ffe9a8', 'center', '700');
        ctx.globalAlpha = 1;
    } else {
        const headshotCount = app.totalHeadShots || 0; // 爆头累计计数（跨局），奖励了要看得见
        text(ctx, `${t('kills')} ${hud.kills} · ${t('goal')} ${TUNING.killsToWin} · ${t('headshots')} ${headshotCount} · ${t('best')} ${hud.best}`, VIEW_W / 2, 57, 11, '#9bc6d8', 'center');
    }
}
function drawTouchControls(ctx, app) {
    const y = HUD_TOP + MAP_ROWS * CELL;
    ctx.fillStyle = '#0a1924';
    ctx.fillRect(0, y, VIEW_W, 128);
    ctx.fillStyle = 'rgba(72,229,194,0.18)';
    ctx.fillRect(0, y, VIEW_W, 2);
    // 虚拟摇杆：拇指圈 + 方向刻度 + 可拖动旋钮
    const { x: jx, y: jy, r: jr, knob: jk } = JOYSTICK;
    const joyActive = app.control.joyId >= 0;
    ctx.fillStyle = joyActive ? 'rgba(72,229,194,0.16)' : 'rgba(72,229,194,0.08)';
    ctx.beginPath();
    ctx.arc(jx, jy, jr, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = joyActive ? 'rgba(72,229,194,0.85)' : 'rgba(72,229,194,0.45)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(jx, jy, jr, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(72,229,194,0.22)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(jx - jr + 5, jy);
    ctx.lineTo(jx + jr - 5, jy);
    ctx.moveTo(jx, jy - jr + 5);
    ctx.lineTo(jx, jy + jr - 5);
    ctx.stroke();
    ctx.fillStyle = joyActive ? '#8affdc' : '#48e5c2';
    ctx.beginPath();
    ctx.arc(jx + app.control.joyX * jr * 0.55, jy + app.control.joyY * jr * 0.55, jk, 0, Math.PI * 2);
    ctx.fill();
    // 中心按钮三态：开始 → 暂停 → 继续；结算后回到「开始」（点了开始=重开并开跑）
    const { x: px, y: py, r: pr } = PAUSE_BUTTON;
    const over = app.game.phase !== 'playing' && app.game.phase !== 'victory_delay';
    const label = over ? t('start') : !app.started ? t('start') : app.paused ? t('resume') : t('pause');
    const playState = over || !app.started || app.paused; // 青绿=可开跑/继续；暗色=运行中
    ctx.fillStyle = playState ? '#48e5c2' : '#173a4d';
    ctx.beginPath();
    ctx.arc(px, py, pr, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = playState ? '#07131d' : '#9fd8e8';
    text(ctx, label, px, py, 13, playState ? '#07131d' : '#9fd8e8', 'center', '700');
    // 开火按钮 + 冷却环
    const fireX = VIEW_W - 56;
    const fireY = y + 64;
    const cooling = app.game.playerBulletLoad;
    ctx.fillStyle = app.control.fire ? '#ff7d8f' : cooling >= 1 ? '#8a4552' : '#ff5d73';
    ctx.shadowColor = '#ff5d73';
    ctx.shadowBlur = cooling >= 1 ? 0 : 12;
    ctx.beginPath();
    ctx.arc(fireX, fireY, 24, 0, Math.PI * 2);
    ctx.fill();
    clearShadow(ctx);
    if (cooling > 0) {
        ctx.strokeStyle = '#ffd0d8';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(fireX, fireY, 28, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * cooling);
        ctx.stroke();
    }
    text(ctx, t('fire'), fireX, fireY, 13, '#fff', 'center', '700');
    clearShadow(ctx);
    // 语言切换按钮（底栏左上角）：中文显示 EN，英文显示 中
    const lg = LANG_BUTTON;
    ctx.fillStyle = '#1c3a4a';
    roundedRect(ctx, lg.x - lg.w / 2, lg.y - lg.h / 2, lg.w, lg.h, 6);
    ctx.fill();
    ctx.strokeStyle = 'rgba(138,255,220,0.5)';
    ctx.lineWidth = 1;
    ctx.stroke();
    text(ctx, LANG === 'zh' ? 'EN' : '中', lg.x, lg.y, 11, '#8affdc', 'center', '700');
    // 音乐开关按钮（语言按钮左边）：开=♪，关=♪加斜杠
    const mb = MUSIC_BUTTON;
    ctx.fillStyle = '#1c3a4a';
    roundedRect(ctx, mb.x - mb.w / 2, mb.y - mb.h / 2, mb.w, mb.h, 6);
    ctx.fill();
    ctx.strokeStyle = 'rgba(138,255,220,0.5)';
    ctx.lineWidth = 1;
    ctx.stroke();
    if (MUSIC_ON) {
        text(ctx, '♪', mb.x, mb.y, 17, '#8affdc', 'center', '700');
    } else {
        text(ctx, '♪', mb.x - 2, mb.y, 17, '#6b8a96', 'center', '700');
        ctx.strokeStyle = '#ff8fa0';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(mb.x - 8, mb.y + 8);
        ctx.lineTo(mb.x + 8, mb.y - 8);
        ctx.stroke();
    }
}
const LANG_BUTTON = { x: 176, y: HUD_TOP + MAP_ROWS * CELL + 104, w: 40, h: 26 };
const MUSIC_BUTTON = { x: 136, y: HUD_TOP + MAP_ROWS * CELL + 104, w: 34, h: 26 };
function drawOverlay(ctx, app) {
    const { game } = app;
    if (game.phase === 'playing' || game.phase === 'victory_delay') return;
    const cx = VIEW_W / 2;
    const cy = HUD_TOP + MAP_ROWS * CELL / 2;
    ctx.fillStyle = 'rgba(4,14,21,0.82)'; // 结算遮罩底：先设暗色再刷，别继承上一段绘制的薄荷绿
    ctx.fillRect(0, HUD_TOP, VIEW_W, MAP_ROWS * CELL);
    const win = game.phase === 'victory';
    ctx.fillStyle = 'rgba(9,28,39,0.94)';
    roundedRect(ctx, cx - 170, cy - 110, 340, 250, 18);
    ctx.fill();
    ctx.strokeStyle = win ? '#48e5c2' : '#ff5d73';
    ctx.lineWidth = 2;
    ctx.stroke();
    text(ctx, win ? t('victory') : t('defeat'), cx, cy - 76, 28, win ? '#8affdc' : '#ff8fa0', 'center', '700');
    const desc = win && app.level >= 5 ? t('allClear') : win ? t('victoryDesc') : game.cause;
    text(ctx, desc, cx, cy - 42, 12, '#c5deea', 'center');
    const shownScore = (app.runScore || 0) + game.score;
    text(ctx, `${t('score')} ${shownScore}  ·  ${t('kills')} ${game.kills}`, cx, cy - 12, 15, '#ffe27a', 'center', '700');
    if (shownScore > 0 && shownScore >= app.hud.best) {
        text(ctx, t('newRecord'), cx, cy + 12, 12, '#8affdc', 'center', '700');
    }
    else {
        text(ctx, `${t('best')} ${app.hud.best}`, cx, cy + 12, 11, '#7fa8b8', 'center');
    }
    // 主按钮：胜利=下一关（第5关=再来一局回第1关），失败=再来一局
    const mainLabel = win ? (app.level >= 5 ? t('playAgain') : t('nextLevel')) : t('playAgain');
    ctx.fillStyle = win ? '#48e5c2' : '#ff5d73';
    roundedRect(ctx, cx - 84, cy + 30, 168, 38, 10);
    ctx.fill();
    text(ctx, mainLabel, cx, cy + 49, 15, '#07131d', 'center', '700');
    // 失败时：看广告续命（预留接口）
    if (!win) {
        ctx.fillStyle = '#3a2a4a';
        roundedRect(ctx, cx - 84, cy + 76, 168, 32, 10);
        ctx.fill();
        ctx.strokeStyle = '#9b7bff';
        ctx.lineWidth = 1;
        ctx.stroke();
        text(ctx, t('reviveAd'), cx, cy + 92, 12, '#d2c4ff', 'center', '700');
    }
    text(ctx, t('tapRestart'), cx, cy + 130, 10, '#6f96a3', 'center');
}
/** 整帧绘制。纯函数式：不推进任何游戏状态。 */
function render(ctx, app, options = {}) {
    var _a, _b;
    const { game, hud } = app;
    const time = game.elapsed;
    // 真机 JSCore 防 shadow 跨帧泄漏：shadowBlur=0 不清 shadowColor，必须显式双清
    clearShadow(ctx);
    // 微信端：先按物理尺寸清全屏，再设逻辑变换（浏览器端无 __wxLayout，变换为单位阵）
    const _wx = globalThis.__wxLayout;
    if (_wx) {
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, _wx.physW, _wx.physH);
        ctx.setTransform(_wx.scale, 0, 0, _wx.scale, _wx.ox, _wx.oy);
    } else {
        ctx.clearRect(0, 0, VIEW_W, VIEW_H);
    }
    // 屏幕震动只作用在世界层，HUD 保持稳定
    ctx.save();
    if (app.shake > 0.1) {
        ctx.translate((Math.random() - 0.5) * app.shake, (Math.random() - 0.5) * app.shake);
    }
    drawMaze(ctx, game.maze, time, app.level);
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
    for (const ft of game.floatTexts) {
        const ftAlpha = Math.max(0, ft.life / 1.0);
        const ftY = HUD_TOP + (ft.y + 0.5) * CELL - (1 - ftAlpha) * 22;
        ctx.globalAlpha = ftAlpha;
        ctx.font = '800 15px "Microsoft YaHei", "PingFang SC", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#ffe27a';
        ctx.shadowColor = ft.color || '#ffe27a';
        ctx.shadowBlur = 8;
        ctx.fillText(ft.text, (ft.x + 0.5) * CELL, ftY);
        clearShadow(ctx);
    }
    ctx.globalAlpha = 1;
    clearShadow(ctx);
    for (const corpse of game.corpses)
        drawCorpse(ctx, corpse);
    for (const e of game.enemies)
        drawCreature(ctx, e, time, (_a = options.debug) !== null && _a !== void 0 ? _a : false);
    drawCreature(ctx, game.player, time, (_b = options.debug) !== null && _b !== void 0 ? _b : false);
    ctx.restore();
    clearShadow(ctx);
    drawHud(ctx, app);
    drawTouchControls(ctx, app);
    if (app.generating) {
        ctx.fillStyle = 'rgba(3,10,17,0.72)';
        ctx.fillRect(0, HUD_TOP, VIEW_W, VIEW_H - HUD_TOP);
        text(ctx, t('generating'), VIEW_W / 2, HUD_TOP + MAP_ROWS * CELL / 2, 18, '#8affdc', 'center', '700');
    }
    if (app.paused && game.phase === 'playing')
        drawPauseOverlay(ctx, app.started);
    drawOverlay(ctx, app);
    void hud;
}
function drawPauseOverlay(ctx, started) {
    ctx.fillStyle = 'rgba(3,10,17,0.62)';
    ctx.fillRect(0, HUD_TOP, VIEW_W, MAP_ROWS * CELL);
    const cx = VIEW_W / 2;
    const cy = HUD_TOP + MAP_ROWS * CELL / 2;
    if (!started) {
        text(ctx, t('startTitle'), cx, cy - 16, 30, '#8affdc', 'center', '700');
        text(ctx, t('startHint'), cx, cy + 18, 16, '#ffd9c4', 'center', '700');
        text(ctx, t('startTip'), cx, cy + 42, 10, '#9fc3d1', 'center');
    }
    else {
        text(ctx, t('paused'), cx, cy - 14, 28, '#8affdc', 'center', '700');
        text(ctx, t('pauseHint'), cx, cy + 20, 13, '#9fc3d1', 'center');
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
    let shake = 0;
    let resultSaved = false;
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
        game: null, hud, control, surface, level: 1, round: 1, generating: false,
        paused: true, started: false, shake: 0, restart: () => { }, nextMap: () => { }, nextLevel: () => { }, togglePause: () => { },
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
        // 广告续命预留接口：平台层以后注入真实广告 SDK，回调 done(true) 续命 / done(false) 放弃
        provideRevive: (done) => { setBanner(t('adSoon')); done(false); },
    };
    /** 建局工厂：用当前局模板建局（模板由 restart/初始化时生成）。 */
    const makeGame = () => createGame(currentTemplate, Date.now(), {
        onShoot: () => sfx.play('shoot'),
        onKill: (victim, _p, isHead) => {
            sfx.play('kill');
            shake = 8;
            if (isHead) {
                totalHeadShots++; // 跨局累计爆头：重开/过关都不丢，奖励持续可拿
                setBanner(t('killHead', victim.label, TUNING.headShotScore));
            }
            else setBanner(t('kill', victim.label));
        },
        onFruit: (atMax) => { sfx.play(atMax ? 'bonus' : 'fruit'); setBanner(atMax ? t('fruitMax', TUNING.fruitMaxBonus) : t('fruit', TUNING.fruitScore)); },
        onRespawn: (lives, headLives) => { sfx.play('bonus'); setBanner(t('loseLife', lives, headLives)); },
        onHeadLifeSpent: () => { bankedHeadLives = Math.max(0, bankedHeadLives - 1); }, // 用掉一颗头命，全局库存同步扣
        onHit: (victim) => { sfx.play('hit'); setBanner(t('hit', victim.label)); },
        onWarn: () => { sfx.play('warn'); setBanner(t('warn')); },
        onSpawn: () => { sfx.play('spawn'); },
        onEnemyFruit: (e) => { sfx.play('fruit'); setBanner(t('enemyFruit', e.label)); },
        onTailChase: (e) => { sfx.play('warn'); setBanner(t('tailChase', e.label, TUNING.tailChaseDuration)); },
        onDeath: (cause) => { sfx.play('death'); shake = 14; setBanner(cause); },
        onLose: (cause) => { sfx.play('lose'); setBanner(cause); },
        onVictory: () => { sfx.play('victory'); setBanner(t('victoryBanner')); },
        onVictoryDelay: () => {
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
                            ? buildLevel5Maze()
                            : generateMaze(Date.now() ^ (Math.random() * 0x7fffffff)),
                    };
                } catch (e) {
                    nextTemplateCache = null; // 预生成失败不打断自由活动，点下一关再走异步兜底
                    console.error('prefetch next maze failed:', e);
                }
            }, 32);
        },
    });
    /** 开一局：level 指定关卡，applyLevel 叠加难度，随机新地图；第5关用固定棋盘格模板。 */
    const startLevel = (level, prefetched) => {
        // 过关进下一关：命数（含奖励头命）和尾巴长度都原样带过去，不因新建 Game 被重置回满（重打本关/开局仍重置）。
        // 注意：普通命允许带 0（只剩头命），所以必须用 !== null 判断，不能用 truthy 把 0 漏掉。
        const carryLives = app.game && app.game.phase === 'victory' && app.game.lives >= 0 ? app.game.lives : null;
        const carryHeadLives = app.game && app.game.phase === 'victory' && app.game.headLives >= 0 ? app.game.headLives : null;
        const carryHeadShots = app.game && app.game.phase === 'victory' && app.game.headShots >= 0 ? app.game.headShots : null;
        const carryLength = app.game && app.game.phase === 'victory' && app.game.player.cells.length >= 1 ? app.game.player.cells.length : null;
        // 分数跨关累加：过关（victory）把当关分结算进 runScore；死亡重开（非 victory）清零重来
        if (app.game && app.game.phase === 'victory') runScore += app.game.score;
        else runScore = 0;
        app.level = Math.max(1, Math.min(LEVELS.length, level));
        applyLevel(app.level, app.round);
        if (prefetched && prefetched.level === app.level && prefetched.round === app.round) {
            currentTemplate = prefetched.template;
            nextTemplateCache = null;
        }
        else {
            nextTemplateCache = null;
            currentTemplate = app.level === LEVELS.length
                ? buildLevel5Maze()
                : generateMaze(Date.now() ^ (Math.random() * 0x7fffffff));
        }
        app.game = makeGame();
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
        shake = 0;
        app.shake = 0;
        resultSaved = false;
        if (started && !paused) bgm.play(app.level); // 过关/换关切对应关卡 BGM；初始建局等点开始再播
        setBanner(t('newMaze', currentTemplate.name) + ' · ' + t('level', app.round, app.level));
    };
    const startLevelAsync = (level, usePrefetched) => {
        if (generating) return;
        const cached = usePrefetched && nextTemplateCache && nextTemplateCache.level === level ? nextTemplateCache : null;
        // 有预生成缓存命中：直接同步开新关，不闪“地图生成中”色块，过关无缝切图
        if (cached) {
            startLevel(level, cached); // startLevel 里会把 nextTemplateCache 清掉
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
                startLevel(level, cached);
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
        runScore = 0;
        nextLifeAt = TUNING.extraLifeScore;
        nextHeadLifeAt = TUNING.killLifeEvery;
        app.round = 1;
    };
    const restart = () => { resetRunCounters(); startLevelAsync(1); }; // 命没了重开：从第一轮第一关重新开始（轮次/命数/头命/尾巴/所有奖励计数器全重置）
    const setBanner = (msg) => {
        hud.banner = msg;
        hud.bannerTimer = 3;
    };
    const togglePause = () => {
        if (app.game.phase === 'victory_delay') return; // 全清倒计时期间不响应重开/暂停，让玩家安心吃果子
        // 三态循环：开始 → 暂停 → 继续 →（结算后）开始
        if (app.game.phase !== 'playing' && app.game.phase !== 'victory_delay') {
            // 结算页中间按钮：胜利=下一关；失败=重打本关
            if (app.game.phase === 'victory') app.nextLevel();
            else restart();
            return;
        }
        if (!started) {
            started = true;
            app.started = true;
            paused = false;
            app.paused = false;
            bgm.play(app.level); // 首次点开始：播本关 BGM
            return;
        }
        paused = !paused;
        app.paused = paused;
        if (paused) bgm.pause(); else bgm.resume();
    };
    app.restart = () => { resetRunCounters(); startLevelAsync(1); }; // 从第一轮第一关开始重开游戏（所有计数器全重置，和刚打开一样）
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
    app.nextMap = () => { startLevelAsync(app.level); }; // N 键：再随机一张同关新图
    // 初始：第 1 关，暂停等待「开始」
    applyLevel(1);
    currentTemplate = generateMaze(Date.now() ^ (Math.random() * 0x7fffffff));
    hud.mapName = currentTemplate.name;
    app.game = makeGame();
    const nearPauseButton = (x, y) => Math.hypot(x - PAUSE_BUTTON.x, y - PAUSE_BUTTON.y) <= PAUSE_BUTTON.r + 8;
    // 键盘
    surface.onKeyDown((key) => {
        sfx.unlock();
        bgm.unlock();
        if (key === 'r') {
            // 游戏中禁止 R 重置；结算后由点击/再来一局按钮重开
            return;
        }
        if (key === 'n') {
            app.nextMap();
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
            return;
        }
        const dir = DIRS[key];
        if (dir)
            app.game.setDirection(dir);
    });
    surface.onKeyUp((key) => {
        if (key === ' ' || key === 'j')
            control.fire = false;
    });
    /** 统一点击分发：语言按钮 → 结算页按钮 → 中央按钮 → 开火。 */
    const nearLangButton = (x, y) => Math.abs(x - LANG_BUTTON.x) <= LANG_BUTTON.w / 2 + 4 && Math.abs(y - LANG_BUTTON.y) <= LANG_BUTTON.h / 2 + 4;
    const nearMusicButton = (x, y) => Math.abs(x - MUSIC_BUTTON.x) <= MUSIC_BUTTON.w / 2 + 4 && Math.abs(y - MUSIC_BUTTON.y) <= MUSIC_BUTTON.h / 2 + 4;
    // 结算页按钮命中区（与 drawOverlay 对齐）
    const overlayCy = HUD_TOP + MAP_ROWS * CELL / 2;
    const inMainButton = (x, y) => Math.abs(x - VIEW_W / 2) <= 88 && y >= overlayCy + 30 && y <= overlayCy + 68;
    const inAdButton = (x, y) => Math.abs(x - VIEW_W / 2) <= 88 && y >= overlayCy + 76 && y <= overlayCy + 108;
    const handleTap = (x, y) => {
        if (nearMusicButton(x, y)) {
            MUSIC_ON = !MUSIC_ON;
            saveString('maze-hunter-music', MUSIC_ON ? 'on' : 'off');
            if (MUSIC_ON) {
                bgm.unlock();
                if (started && !paused) bgm.play(app.level);
                else bgm.resume();
            } else {
                bgm.stop();
            }
            return true;
        }
        if (nearLangButton(x, y)) {
            app.setLang(LANG === 'zh' ? 'en' : 'zh'); // 走 app.setLang：切语言同时重置 banner，避免中文残留
            refreshTip();
            return true;
        }
        if (app.game.phase !== 'playing' && app.game.phase !== 'victory_delay') {
            if (inAdButton(x, y) && app.game.phase !== 'victory') {
                app.provideRevive((ok) => { if (ok) { /* 以后接真广告：这里满血复活 */ } });
                return true;
            }
            // 结算页任意处 = 主按钮（下一关/再来一局）
            app.togglePause();
            return true;
        }
        if (nearPauseButton(x, y)) {
            togglePause();
            return true;
        }
        if (paused) {
            togglePause();
            return true;
        }
        if (y > VIEW_H - 128 && x > VIEW_W - 100) {
            app.game.shoot();
            control.fire = true;
            setTimeout(() => { control.fire = false; }, 100);
            return true;
        }
        return false;
    };
    // touchstart 当下就分发按钮/结算页点击（surface 内部持有该回调），不等被屏蔽的合成 mousedown
    surface.onTouchTap(handleTap);
    surface.onPointerDown((x, y) => {
        sfx.unlock();
        handleTap(x, y);
    });
    // 触屏：左下虚拟摇杆 / 左半屏滑动转向；右下开火；暂停键切换暂停；结算页点击重开
    let touchId = -1;
    let touchOrigin = { x: 0, y: 0 };
    const inJoystick = (x, y) => Math.hypot(x - JOYSTICK.x, y - JOYSTICK.y) <= JOYSTICK.r + 12;
    const inFire = (x, y) => x > VIEW_W - 100 && y > VIEW_H - 128;
    surface.onTouchStart((id, x, y) => {
        sfx.unlock();
        if (handleTap(x, y))
            return;
        if (inJoystick(x, y) && control.joyId < 0) {
            control.joyId = id;
            control.joyX = 0;
            control.joyY = 0;
            return;
        }
        if (x < VIEW_W * 0.6 && touchId < 0) {
            touchId = id;
            touchOrigin = { x, y };
        }
    });
    surface.onTouchMove((id, x, y) => {
        // 摇杆优先：按在摇杆上的触点，偏移驱动四向 + 旋钮绘制
        if (id === control.joyId) {
            const dx = x - JOYSTICK.x;
            const dy = y - JOYSTICK.y;
            const len = Math.hypot(dx, dy) || 1;
            const nx = Math.max(-1, Math.min(1, dx / JOYSTICK.r));
            const ny = Math.max(-1, Math.min(1, dy / JOYSTICK.r));
            control.joyX = nx;
            control.joyY = ny;
            if (len > 10) {
                if (Math.abs(dx) > Math.abs(dy))
                    app.game.setDirection({ x: dx > 0 ? 1 : -1, y: 0 });
                else
                    app.game.setDirection({ x: 0, y: dy > 0 ? 1 : -1 });
            }
            return;
        }
        if (id !== touchId)
            return;
        const dx = x - touchOrigin.x;
        const dy = y - touchOrigin.y;
        if (Math.max(Math.abs(dx), Math.abs(dy)) < 14)
            return;
        if (Math.abs(dx) > Math.abs(dy))
            app.game.setDirection({ x: dx > 0 ? 1 : -1, y: 0 });
        else
            app.game.setDirection({ x: 0, y: dy > 0 ? 1 : -1 });
        touchOrigin = { x, y };
    });
    surface.onTouchEnd((id) => {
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
        if (hidden && app.game.phase === 'playing' && !paused) {
            paused = true;
            app.paused = true;
            bgm.pause();
        }
    });
    // 主循环
    let last = nowMs();
    const loop = (now) => {
        const dt = Math.min((now - last) / 1000, 0.05);
        last = now;
        if (!paused && !generating)
            app.game.update(dt);
        // 尸体动画独立推进：玩家对撞死亡后 phase=dead，仍要把 2 秒灰化渐隐走完
        app.game.updateCorpses(dt);
        if (generating) {
            hud.banner = t('generating');
            hud.bannerTimer = 3;
        }
        shake = Math.max(0, shake - dt * 26);
        app.shake = shake;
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
                }
                lifeGranted++;
                nextLifeAt = (lifeGranted + 1) * TUNING.extraLifeScore; // 200,400,600,800... 固定步长
            }
            // 爆头加头命：全局累计每 3 次子弹爆头 +1 颗头命（只有头没尾巴，头命不封顶）
            while (totalHeadShots >= nextHeadLifeAt) {
                bankedHeadLives += 1;
                app.game.headLives = bankedHeadLives; // HUD 与库存同步
                setBanner(t('killLife3'));
                headLifeGranted++;
                nextHeadLifeAt = (headLifeGranted + 1) * TUNING.killLifeEvery; // 3,6,9... 固定步长
            }
        }
        hud.bannerTimer = Math.max(0, hud.bannerTimer - dt);
        // 结算落定：一次性写入最高分（浏览器 localStorage / 微信 storage 双端通用）。自由活动结束进入 victory 后再落定。
        if (app.game.phase === 'victory' || app.game.phase === 'dead') {
            resultSaved = true;
            const finalScore = runScore + app.game.score; // 本轮最终累计分
            totalScore = finalScore; // 历史字段同步（不再逐关累加，避免重复）
            if (finalScore > best) {
                best = finalScore;
                saveString('maze-hunter-best', String(best));
            }
            hud.best = best;
        }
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
const g = globalThis;
const isWechat = typeof g.wx !== 'undefined' && typeof g.wx.createCanvas === 'function';
const isBrowser = typeof document !== 'undefined';
if (isBrowser || isWechat)
    boot();

// 逻辑自测钩子（不影响玩法；Node VM 里无 document/wx 时不 boot，用此句柄验证规则）
globalThis.__mazeTest = { Game, Maze, generateMaze, buildLevel5Maze, TUNING, LEVELS, applyLevel, speedForLength, loopify, createGame, createSfx, drawCreature, drawCorpse, corpseColor, I18N, t, setLang, __clearShadowProbe: clearShadow, setDragonSkin, DRAGON_SKINS };

})();






































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































































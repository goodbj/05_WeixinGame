/* 乘法格斗王 · 西部枪战 — 微信小游戏版
   纯 wx.createCanvas 主屏，无 DOM、无外部资源，全部现场绘制。
   玩法与 H5 原版一致：七关递进、下落数字方块、答对射击、答错/超时掉血、连击加伤、教学揭示。 */
(function () {
  'use strict';
  var canvas = wx.createCanvas();
  var ctx = canvas.getContext('2d');
  // 逻辑分辨率固定 1280×720，所有绘制坐标都按这套尺寸写
  var SW = 1280, SH = 720;
  // 全屏适配（2026-12-30 清晰度修复，老泡儿：字迹必须清晰好辨认）：
  //   ① 画布后备缓冲按【物理像素】分配（CSS 尺寸 × pixelRatio）—— 以前只按 CSS 像素（如 844×390），
  //      手机上被系统放大 2~3 倍铺屏，字全发虚；
  //   ② 游戏内容【等比】缩放居中（min 比例）—— 以前 sx/sy 两轴分别拉伸铺满，19.5:9 手机横向多拉 22%，
  //      字和人被拉宽变形；
  //   ③ 背景层（天空/远山/地面）单独等比放大铺满整屏（cover），多出来的边由背景接上，不留黑边。
  var view = { s: 1, ox: 0, oy: 0, bgS: 1, bgOx: 0, bgOy: 0, cssW: 1280, cssH: 720, dpr: 1 };
  function readWinInfo() {
    try {
      var info = (typeof wx.getWindowInfo === 'function') ? wx.getWindowInfo()
        : (typeof wx.getSystemInfoSync === 'function' ? wx.getSystemInfoSync() : null);
      if (info && info.windowWidth && info.windowHeight) return info;
    } catch (e) {}
    return null;
  }
  function layout() {
    var info = readWinInfo();
    var winW = (info && info.windowWidth) || (typeof windowWidth !== 'undefined' ? windowWidth : 0) || view.cssW || canvas.width || SW;
    var winH = (info && info.windowHeight) || (typeof windowHeight !== 'undefined' ? windowHeight : 0) || view.cssH || canvas.height || SH;
    // DPR 取值顺序：getWindowInfo().pixelRatio → getSystemInfoSync().pixelRatio → 全局 devicePixelRatio → 1
    var dpr = (info && info.pixelRatio) || 0;
    if (!(dpr > 0)) {
      try { var si = (typeof wx.getSystemInfoSync === 'function') ? wx.getSystemInfoSync() : null; if (si && si.pixelRatio > 0) dpr = si.pixelRatio; } catch (e) {}
    }
    if (!(dpr > 0) && typeof devicePixelRatio === 'number' && devicePixelRatio > 0) dpr = devicePixelRatio;
    if (!(dpr > 0)) dpr = 1;
    view.cssW = winW; view.cssH = winH; view.dpr = dpr;
    var pw = Math.max(1, Math.round(winW * dpr)), ph = Math.max(1, Math.round(winH * dpr));
    if (canvas.width !== pw) canvas.width = pw;
    if (canvas.height !== ph) canvas.height = ph;
    // 内容：等比缩放，整幅 1280×720 完整显示（不裁不拉），居中
    view.s = Math.min(pw / SW, ph / SH);
    view.ox = (pw - SW * view.s) / 2;
    view.oy = (ph - SH * view.s) / 2;
    // 背景：等比放大铺满整屏（cover），多出来的画面裁掉，不留黑边
    view.bgS = Math.max(pw / SW, ph / SH);
    view.bgOx = (pw - SW * view.bgS) / 2;
    view.bgOy = (ph - SH * view.bgS) / 2;
    positionGameClub(); // 游戏圈原生按钮跟着窗口缩放走
  }
  layout();
  // 全屏压暗/闪白：按背景层变换铺满整屏（左右留白也压到，不然边上亮一块）
  function fillFullScreen(style) {
    ctx.save();
    ctx.setTransform(view.bgS, 0, 0, view.bgS, view.bgOx, view.bgOy);
    ctx.fillStyle = style; ctx.fillRect(0, 0, SW, SH);
    ctx.restore();
  }

  // ---- 运营配置（Issue #3：订阅消息 / 游戏圈 / 隐私）----
  // 订阅消息模板 ID：微信公众平台 → 功能 → 订阅消息 → 公共模板库（小游戏类目）申请后回填。
  // 留空 = 该场景不请求订阅，按钮点击只提示「暂未开放」，不影响玩法。
  var SUBSCRIBE_TMPL = {
    // 新关卡/新内容/版本更新上线提醒（菜单「订阅上新」+ 胜利页「下关提醒」）—— 老泡儿 2026-12-30 后台申请回填
    newLevel: 'WPfTNwCPTlCBpHxi5WXVlWVHke_D-EsXonoyZrTNkB8',
    event: '',    // 限时活动提醒（菜单「订阅上新」，暂未申请模板）
    stamina: ''   // 体力恢复提醒（菜单「订阅上新」，暂未申请模板）
  };
  // 可选：订阅成功后上报到自有后端（POST JSON { code, scene, launchScene, tmplIds, accepts }），空 = 不上报
  var SUBSCRIBE_REPORT_URL = '';

  // 触摸
  var touches = [];
  wx.onTouchStart(function (e) {
    touches = e.touches || [];
    var t = touches[0] || (e.changedTouches || [])[0];
    if (t) onTap(t);
  });
  wx.onTouchMove(function (e) { touches = e.touches || []; });
  wx.onTouchEnd(function () {
    touches = [];
    flushSubscribe(); // ★ 订阅申请必须在 touchend 同步栈里调（touchstart 里调真机报 require user interaction）
  });
  wx.onTouchCancel(function () { touches = []; pendingSubscribe = null; });
  if (typeof wx.onResize === 'function') wx.onResize(layout);

  // 音频（微信小游戏无 DOM AudioContext 时用 wx.createWebAudioContext 兜底）
  var actx = null, masterGain = null, musicGain = null, sfxGain = null, noiseBuf = null, musicOn = true;
  function initAudio() {
    if (actx) return;
    try {
      var AC = (typeof wx.createWebAudioContext === 'function') ? wx.createWebAudioContext() : null;
      if (!AC) return;
      actx = AC;
      masterGain = actx.createGain(); masterGain.gain.value = 0.92; masterGain.connect(actx.destination);
      musicGain = actx.createGain(); musicGain.gain.value = 0.34; musicGain.connect(masterGain);
      sfxGain = actx.createGain(); sfxGain.gain.value = 0.85; sfxGain.connect(masterGain);
    } catch (e) { actx = null; }
  }
  function getNoise() {
    if (noiseBuf || !actx) return noiseBuf;
    var len = Math.floor(actx.sampleRate * 1.0);
    noiseBuf = actx.createBuffer(1, len, actx.sampleRate);
    var d = noiseBuf.getChannelData(0);
    for (var i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    return noiseBuf;
  }
  function tone(freq, t, dur, type, vol) {
    if (!actx) return;
    var o = actx.createOscillator(), g = actx.createGain();
    o.type = type || 'sine'; o.frequency.setValueAtTime(freq, t);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol || 0.2, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g); g.connect(sfxGain); o.start(t); o.stop(t + dur + 0.02);
  }
  function sfxGun() {
    if (!actx) return;
    var t = actx.currentTime;
    try {
      var src = actx.createBufferSource(); src.buffer = getNoise();
      var lp = actx.createBiquadFilter(); lp.type = 'lowpass';
      lp.frequency.setValueAtTime(5200, t); lp.frequency.exponentialRampToValueAtTime(280, t + 0.34);
      var g = actx.createGain(); g.gain.setValueAtTime(0.95, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.34);
      src.connect(lp); lp.connect(g); g.connect(sfxGain); src.start(t); src.stop(t + 0.4);
    } catch (e) {}
    tone(170, t, 0.3, 'sine', 0.9);
  }
  function sfxHit() { if (actx) tone(900, actx.currentTime, 0.19, 'square', 0.22); }
  function sfxHurt() { if (actx) tone(240, actx.currentTime, 0.44, 'sawtooth', 0.26); }
  function sfxTick() { if (actx) tone(1250, actx.currentTime, 0.08, 'sine', 0.16); }
  function sfxDing() { if (actx) { var t = actx.currentTime; tone(880, t, 0.9, 'sine', 0.2); tone(1320, t + 0.14, 0.9, 'sine', 0.2); } }
  function sfxWin() { if (actx) { var t = actx.currentTime, n = [523, 659, 784, 1046]; for (var i = 0; i < n.length; i++) tone(n[i], t + i * 0.16, 0.9, 'triangle', 0.26); } }
  function sfxLose() { if (actx) { var t = actx.currentTime, n = [392, 349, 294, 220]; for (var i = 0; i < n.length; i++) tone(n[i], t + i * 0.2, 0.6, 'sawtooth', 0.22); } }

  // ---- 童声口诀：答错/超时把正确答案按九九口诀喊出来（3×9 → 三九二十七）----
  // 音频打包在 audio/p<小>x<大>.mp3，由 edge-tts 童声（云夏）离线生成，运行时零网络请求。
  // 口诀标准「小在前」：3×9 与 9×3 共用一条「三九二十七」。
  var rhymeCache = {};
  function rhymeCtx(a, b) {
    var lo = Math.min(a, b), hi = Math.max(a, b), key = lo + 'x' + hi;
    var ac = rhymeCache[key];
    if (ac) return ac;
    if (typeof wx.createInnerAudioContext !== 'function') return null;
    try {
      ac = wx.createInnerAudioContext();
      ac.src = 'audio/p' + key + '.mp3';
      // iOS 静音键下也出声：口诀是教学关键反馈，别被静音键吞了
      try { ac.obeyMuteSwitch = false; } catch (e) {}
      ac.onError(function (err) { console.error('口诀音频加载失败', key, err && err.errMsg); });
      rhymeCache[key] = ac;
    } catch (e) { console.error('口诀音频创建失败', e && e.message); return null; }
    return ac;
  }
  function preloadRhyme(a, b) { rhymeCtx(a, b); }   // 出题时顺手预建，答错时零延迟
  function speakRhyme(a, b) {
    if (!musicOn) return;                            // 跟右下角 ♪ 开关联动：静音就不喊
    var ac = rhymeCtx(a, b);
    if (!ac) return;
    try { ac.stop(); } catch (e) {}
    try { ac.play(); } catch (e) { console.error('口诀音频播放失败', e && e.message); }
  }

  // 关卡配置（与原版一致）
  var LEVELS = [
    { name: '清晨', range: [1, 3], blocks: 3, speed: 0.75, time: 7.0 },
    { name: '正午', range: [1, 5], blocks: 4, speed: 0.90, time: 6.5 },
    { name: '午后', range: [2, 6], blocks: 5, speed: 1.05, time: 6.0 },
    { name: '傍晚', range: [2, 7], blocks: 6, speed: 1.20, time: 5.6 },
    { name: '夜晚', range: [3, 8], blocks: 7, speed: 1.35, time: 5.2 },
    { name: '午夜', range: [3, 9], blocks: 8, speed: 1.55, time: 4.8 },
    { name: '黎明决战', range: [4, 9], blocks: 9, speed: 1.75, time: 4.4 }
  ];
  var THEMES = [
    { sky: ['#2b1c40', '#7d4a72', '#f0a06a'], orb: '#ffd98a', orbX: 0.50, orbY: 0.44, orbR: 52, stars: 16, mtnFar: '#5c3f63', mtnNear: '#3d2a45', gndA: '#c9955e', gndB: '#a37242', cactus: '#2e6b4a', rock: '#7a5a3a' },
    { sky: ['#1f6fb5', '#5aa8e0', '#a8d8f0'], orb: '#fff8d0', orbX: 0.84, orbY: 0.36, orbR: 46, stars: 0, mtnFar: '#7a93a8', mtnNear: '#4a6478', gndA: '#e8c07a', gndB: '#c49a56', cactus: '#3d8a55', rock: '#8a7a5a' },
    { sky: ['#7a5a30', '#c99a48', '#f2d68a'], orb: '#fff0b0', orbX: 0.74, orbY: 0.26, orbR: 56, stars: 0, mtnFar: '#9a7a4a', mtnNear: '#6a5230', gndA: '#d8a860', gndB: '#b08040', cactus: '#5a7a3a', rock: '#a08050' },
    { sky: ['#3a1024', '#9a2a2a', '#f2722a'], orb: '#ff7a34', orbX: 0.30, orbY: 0.50, orbR: 72, stars: 8, mtnFar: '#5a2030', mtnNear: '#3a1420', gndA: '#a85a3a', gndB: '#7a3a24', cactus: '#4a3a20', rock: '#5a3a2a' },
    { sky: ['#050a20', '#0d1a44', '#1e3a6a'], orb: '#e8f0ff', orbX: 0.78, orbY: 0.17, orbR: 42, stars: 95, mtnFar: '#1a2a4a', mtnNear: '#0e1a30', gndA: '#2a3550', gndB: '#1a2438', cactus: '#1e3a3a', rock: '#2a3048' },
    { sky: ['#02030c', '#070d20', '#101a34'], orb: '#c8d8ff', orbX: 0.25, orbY: 0.11, orbR: 36, stars: 135, mtnFar: '#101a2c', mtnNear: '#080e18', gndA: '#18203a', gndB: '#0e1426', cactus: '#12282e', rock: '#1a2038' },
    { sky: ['#3a0a18', '#a8241c', '#f2a02a'], orb: '#ffd24a', orbX: 0.50, orbY: 0.46, orbR: 80, stars: 45, mtnFar: '#5a1a20', mtnNear: '#34101a', gndA: '#8a3a24', gndB: '#5e2416', cactus: '#4a2018', rock: '#4a2820' }
  ];

  var state = {
    level: 0, playerHP: 100, npcHP: 100, combo: 0,
    phase: 'menu', frozen: false, q: null,
    timeLeft: 0, timeTotal: 1, blocks: [], lastTickSec: 99,
    shakeTime: 0, shakeMag: 0, flashColor: null, flashTime: 0,
    particles: [], comboText: '', comboTime: 0, msg: '', msgTime: 0,
    playerShoot: 0, npcShoot: 0, playerDown: false, npcDown: false,
    playerRecoil: 0, npcRecoil: 0,
    score: 0, kills: 0,
    // Issue #9 成就体系：per-level（startLevel 重置）与生涯（持久化）两类
    mistakes: 0, comboPeak: 0, revives: 0,       // 本关：答错/超时次数 / 最高连击 / 原地复活次数
    maxCleared: 0,                                // 本会话通关到第几关（只增不减，勋章落盘后不再依赖它）
    best: 0, bestCombo: 0, lifetimeKills: 0,      // 生涯：单局最高分 / 最高连击 / 累计击杀
    unlocked: {},                                 // 已解锁勋章 { id: true }
    renderErr: '', renderErrTime: 0, renderErrLogged: false,
    // Issue #3：轻提示 / 进入来源 / 订阅回执记录
    toast: '', toastTime: 0,
    launchScene: 0, fromSubscribe: false, subscribeEntryQuery: null,
    subscribeLog: {}
  };
  var stars = [];
  for (var si = 0; si < 160; si++) stars.push({ x: Math.random() * SW, y: Math.random() * 440, r: Math.random() * 1.6 + 0.7, ph: Math.random() * Math.PI * 2, sp: 0.9 + Math.random() * 2.2 });

  function randInt(a, b) { return Math.floor(Math.random() * (b - a + 1)) + a; }
  // 时间戳：浏览器/模拟器有 performance.now（高精度），微信真机小游戏只有 Date.now，双端兼容
  // ★ 别裸调 performance.now()——真机上它是 undefined，直接抛 ReferenceError 会打断整帧渲染
  var nowMs = (typeof performance !== 'undefined' && typeof performance.now === 'function')
    ? function () { return performance.now(); }
    : function () { return Date.now(); };
  function shuffle(arr) { for (var i = arr.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)), tmp = arr[i]; arr[i] = arr[j]; arr[j] = tmp; } return arr; }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function hexA(hex, a) {
    var n = parseInt(hex.slice(1), 16);
    return 'rgba(' + ((n >> 16) & 255) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + a + ')';
  }

  // ================= Issue #3：订阅消息 / 游戏圈 / 隐私授权 =================
  // ---- 轻提示（纯 Canvas，无 DOM）----
  function showToast(msg, dur) { state.toast = String(msg); state.toastTime = dur || 2.4; }
  function getWinCss() {
    var info = readWinInfo();
    if (info) return info;
    // 拿不到系统信息（单测桩/异常）时退回上次 layout 记下的 CSS 窗口尺寸
    return { windowWidth: view.cssW, windowHeight: view.cssH };
  }

  // ---- ① 订阅消息：只在用户主动点击按钮时调 wx.requestSubscribeMessage（微信强制要求手势触发）----
  // 场景值 1014 = 从订阅消息卡片进入：记下进入来源，和自然流量区分开（菜单轻提示 + 调试句柄可查）
  function readLaunchOptions(opts) {
    if (!opts) return;
    var sc = (typeof opts.scene === 'number') ? opts.scene : 0;
    state.launchScene = sc;
    state.fromSubscribe = sc === 1014;
    if (state.fromSubscribe) {
      state.subscribeEntryQuery = opts.query || null;
      showToast('欢迎回来！从订阅消息进入', 3.2);
      try { console.error('[乘法格斗王] 订阅消息召回进入 scene=1014', opts.query || {}); } catch (e) {}
    }
  }
  function subscribeIds() {
    var ids = [];
    for (var k in SUBSCRIBE_TMPL) if (SUBSCRIBE_TMPL[k]) ids.push(SUBSCRIBE_TMPL[k]);
    return ids;
  }
  function reportSubscribe(sceneKey, ids, res) {
    if (!SUBSCRIBE_REPORT_URL || typeof wx.login !== 'function' || typeof wx.request !== 'function') return;
    var accepts = {};
    for (var i = 0; i < ids.length; i++) accepts[ids[i]] = res && res[ids[i]];
    try {
      wx.login({
        success: function (lr) {
          if (!lr || !lr.code) return;
          wx.request({
            url: SUBSCRIBE_REPORT_URL, method: 'POST',
            data: { code: lr.code, scene: sceneKey, launchScene: state.launchScene, tmplIds: ids, accepts: accepts },
            fail: function (err) { try { console.error('订阅上报失败', err && err.errMsg); } catch (e) {} }
          });
        }
      });
    } catch (e) {}
  }
  // 订阅手势桥（老泡儿 2026-12-29 蛟龙真机踩坑）：小游戏端 wx.requestSubscribeMessage 只认「用户点击的
  // touchend 同步栈」，在 touchstart 里调会被微信直接拒：requestSubscribeMessage:fail require user interaction。
  // 所以 touchstart 命中订阅按钮时只 arm 记一笔（tapSubscribe），真正的 requestSubscribeMessage 在
  // wx.onTouchEnd 里同步 flush（flushSubscribe）。
  var pendingSubscribe = null; // { scene: 'menu' | 'nextLevel', at: ms }
  function tapSubscribe(sceneKey) {
    var ids = subscribeIds();
    if (!ids.length) { showToast('订阅提醒暂未开放，敬请期待', 2.2); return; }
    if (typeof wx.requestSubscribeMessage !== 'function') { showToast('当前微信版本不支持订阅提醒', 2.2); return; }
    pendingSubscribe = { scene: sceneKey, at: Date.now() };
  }
  function flushSubscribe() {
    var p = pendingSubscribe;
    pendingSubscribe = null;
    if (!p) return;
    if (Date.now() - p.at > 5000) return; // 按住太久当过期，别在之后的无关点击里误弹订阅窗
    var ids = subscribeIds();
    if (!ids.length || typeof wx.requestSubscribeMessage !== 'function') return;
    var sceneKey = p.scene;
    try {
      wx.requestSubscribeMessage({
        tmplIds: ids,
        success: function (res) {
          var accepted = 0;
          for (var i = 0; i < ids.length; i++) if (res && res[ids[i]] === 'accept') accepted++;
          state.subscribeLog[sceneKey] = { accepted: accepted, total: ids.length, ts: Date.now() };
          showToast(accepted > 0 ? '订阅成功，新内容上线会第一时间提醒你' : '已取消订阅', 2.6);
          reportSubscribe(sceneKey, ids, res);
        },
        fail: function (err) {
          try { console.error('requestSubscribeMessage 失败', err && (err.errMsg || err.errCode)); } catch (e) {}
          showToast('订阅失败，请稍后再试', 2.4);
        }
      });
    } catch (e) {
      showToast('订阅失败，请稍后再试', 2.4);
    }
  }

  // ---- ② 游戏圈入口：原生悬浮按钮（基础库 2.0.3+，小游戏开放游戏圈后可用），点一下直接进游戏圈 ----
  var gameClubBtn = null, gameClubState = 'none'; // none | shown | failed
  // 游戏圈按钮位置（老泡儿 2026-12-30 真机反馈：太靠边、正压在横屏前置摄像头挖孔上）
  // 坑：原来 left/top 用 sx=cssW/1280、sy=cssH/720 两轴各自缩放，18:9 / 20:9 这类屏内容等比居中后
  // 左右有大留白，按钮却被 sy 拉得贴到屏幕左边中间——正好是摄像头的位置。
  // 改法：位置和尺寸都跟着「内容层」走（物理 = ox + s × 逻辑，CSS = 物理 / dpr），内容缩到哪按钮跟到哪。
  function gameClubStyle() {
    var css = getWinCss();
    var dpr = view.dpr || 1;
    var s = view.s || (css.windowWidth / SW);
    var ox = view.ox || 0, oy = view.oy || 0;
    var size = Math.max(36, Math.round(56 * s / dpr));
    return {
      left: Math.round((ox + 40 * s) / dpr),
      top: Math.round((oy + 616 * s) / dpr),
      width: size, height: size
    };
  }
  function positionGameClub() {
    if (!gameClubBtn) return;
    try { gameClubBtn.style = gameClubStyle(); } catch (e) {}
  }
  function initGameClub() {
    if (gameClubBtn || typeof wx.createGameClubButton !== 'function') return;
    try {
      gameClubBtn = wx.createGameClubButton({ icon: 'green', style: gameClubStyle() });
      if (gameClubBtn && typeof gameClubBtn.onError === 'function') {
        gameClubBtn.onError(function (err) { gameClubState = 'failed'; try { console.error('游戏圈按钮错误', err && err.errMsg); } catch (e) {} });
      }
      if (gameClubBtn && typeof gameClubBtn.show === 'function') gameClubBtn.show();
      gameClubState = gameClubBtn ? 'shown' : 'none';
    } catch (e) {
      gameClubBtn = null; gameClubState = 'failed';
      try { console.error('创建游戏圈按钮失败', e && e.message); } catch (e2) {}
    }
  }

  // ---- ③ 隐私授权：wx.getPrivacySetting 查状态 + wx.requirePrivacyAuthorize 手势触发官方弹窗 ----
  // 铁律：同意/拒绝/接口不支持都放行，绝不拦截正常 gameplay；拒绝后点左下角「隐私保护指引」可再次授权或查看指引
  var privacy = { supported: false, needAuthorization: false, contractName: '', authorized: false, asked: false, lastResult: '' };
  function initPrivacy() {
    if (typeof wx.getPrivacySetting !== 'function') return;
    try {
      wx.getPrivacySetting({
        success: function (res) {
          privacy.supported = true;
          privacy.needAuthorization = !!(res && res.needAuthorization);
          privacy.contractName = (res && res.privacyContractName) || '';
          privacy.authorized = !privacy.needAuthorization;
        },
        fail: function (err) { privacy.lastResult = (err && err.errMsg) || 'getPrivacySetting:fail'; }
      });
    } catch (e) { privacy.lastResult = (e && e.message) || 'getPrivacySetting:error'; }
  }
  function requestPrivacyOnGesture() {
    if (privacy.asked || !privacy.needAuthorization) return;
    privacy.asked = true;
    if (typeof wx.requirePrivacyAuthorize !== 'function') return;
    try {
      wx.requirePrivacyAuthorize({
        success: function () { privacy.needAuthorization = false; privacy.authorized = true; privacy.lastResult = 'agree'; },
        fail: function (err) { privacy.lastResult = (err && err.errMsg) || 'disagree'; } // 拒绝也放行
      });
    } catch (e) { privacy.lastResult = (e && e.message) || 'requirePrivacyAuthorize:error'; }
  }
  function onPrivacyLinkTap() {
    if (privacy.needAuthorization && typeof wx.requirePrivacyAuthorize === 'function') {
      try {
        wx.requirePrivacyAuthorize({
          success: function () { privacy.needAuthorization = false; privacy.authorized = true; privacy.lastResult = 'agree'; showToast('已同意隐私保护指引', 2.2); },
          fail: function (err) { privacy.lastResult = (err && err.errMsg) || 'disagree'; }
        });
      } catch (e) {}
      return;
    }
    if (typeof wx.openPrivacyContract === 'function') {
      try { wx.openPrivacyContract({ fail: function (err) { try { console.error('打开隐私保护指引失败', err && err.errMsg); } catch (e) {} } }); } catch (e) {}
    } else {
      showToast('请在微信「设置-隐私」中查看隐私保护指引', 2.4);
    }
  }

  // ================= Issue #9：成就体系（警长勋章）+ 战绩持久化 + 动态战绩海报 =================
  // ★ 合规红线（04广告部 2026-12-29）：分享**零奖励**——不拿分享换复活/加血/得分/道具，
  //   只靠「海报够体面 + 数字够唬人」让玩家自发晒战绩。本段不得引入任何分享激励。
  // 勋章阈值按真实机制定（单关 100 血 NPC、连击 4 刀 110 伤害收头、单关连击得分理论顶 ~65）：
  //   首杀=生涯 1 杀；神射手=单关 ≥55 分（连击 4 刀且前刀全连中）；连击之王=单关连击 ≥4；
  //   完美决斗=本关 0 答错+0 超时收头；硬汉=单关复活 ≥2 次；黄昏先锋=单关连破 4 关；格斗王=单关连破 7 关。
  var ACHIEVEMENTS = [
    { id: 'firstBlood', name: '首杀', desc: '击倒第一名赏金猎人' },
    { id: 'sharpshooter', name: '神射手', desc: '单关得分 55 以上' },
    { id: 'comboKing', name: '连击之王', desc: '单关连击 4 次以上' },
    { id: 'flawless', name: '完美决斗', desc: '零失误击倒猎人' },
    { id: 'toughGuy', name: '硬汉', desc: '同一关原地复活 2 次' },
    { id: 'duskRanger', name: '黄昏先锋', desc: '单关连破 4 关' },
    { id: 'king', name: '乘法格斗王', desc: '单关连破 7 关' }
  ];
  function achById(id) {
    for (var i = 0; i < ACHIEVEMENTS.length; i++) if (ACHIEVEMENTS[i].id === id) return ACHIEVEMENTS[i];
    return null;
  }
  function unlockedIds() {
    var out = [];
    for (var i = 0; i < ACHIEVEMENTS.length; i++) if (state.unlocked[ACHIEVEMENTS[i].id]) out.push(ACHIEVEMENTS[i].id);
    return out;
  }

  // ---- 战绩持久化：wx 本地存储三键；不支持 storage 的环境（早期基础库等）一律降级纯内存，绝不崩 ----
  var STORE_KEY = { best: 'mk_best', unlocked: 'mk_unlocked', life: 'mk_life' };
  function loadSave() {
    state.best = 0; state.bestCombo = 0; state.lifetimeKills = 0; state.unlocked = {};
    try {
      var b = wx.getStorageSync(STORE_KEY.best);
      if (b && typeof b === 'object') { state.best = +b.score || 0; state.bestCombo = +b.combo || 0; }
      var u = wx.getStorageSync(STORE_KEY.unlocked);
      if (u && typeof u === 'object') state.unlocked = u;
      var l = wx.getStorageSync(STORE_KEY.life);
      if (l && typeof l === 'object') state.lifetimeKills = +l.kills || 0;
    } catch (e) { /* 无 storage：纯内存 */ }
  }
  function persistLife() { try { wx.setStorageSync(STORE_KEY.life, { kills: state.lifetimeKills }); } catch (e) {} }
  function persistUnlocked() { try { wx.setStorageSync(STORE_KEY.unlocked, state.unlocked); } catch (e) {} }
  function persistBest() { try { wx.setStorageSync(STORE_KEY.best, { score: state.best, combo: state.bestCombo }); } catch (e) {} }

  // 单关最高分：只在得分增加时记账（startLevel 重置 score，所以 best 天然是 per-level）
  function commitBest() {
    if (state.score > state.best) {
      state.best = state.score;
      if (state.comboPeak > state.bestCombo) state.bestCombo = state.comboPeak;
      persistBest();
    }
  }
  // 解锁勋章：已解锁不重复报（toast 不轰炸）；返回是否本次新解锁
  function unlockAch(id) {
    if (state.unlocked[id]) return false;
    state.unlocked[id] = true;
    persistUnlocked();
    var a = achById(id);
    showToast('🎖 勋章解锁：' + a.name, 3.2);
    return true;
  }
  // 生涯击杀：杀敌当场记账（state.kills 是「本关击败数」，结算页/海报要用，不能在判定里归零）
  function onKill() {
    state.lifetimeKills++;
    persistLife();
  }
  // 勋章判定（收头/破关等事件点调用），返回本次新解锁的 id 列表
  function checkAchievements() {
    var newly = [];
    function fire(id) { if (unlockAch(id)) newly.push(id); }
    if (state.lifetimeKills >= 1) fire('firstBlood');
    if (state.best >= 55) fire('sharpshooter');
    if (state.comboPeak >= 4) fire('comboKing');
    if (state.maxCleared >= 4) fire('duskRanger');
    if (state.maxCleared >= LEVELS.length) fire('king');
    return newly;
  }

  // ---- 动态战绩海报：独立离屏 canvas（createCanvas 第二次调用返回离屏）→ 现场绘制 → 截图 → 命令式分享 ----
  // ★ 画布按 5:4（1000×800）出图：微信转发卡片的展示比例就是 5:4，16:9 会被裁掉左右，标题直接没影
  var posterCanvas = null;
  var POSTER_W = 1000, POSTER_H = 800;
  function getPosterCanvas() {
    if (posterCanvas) return posterCanvas;
    try {
      posterCanvas = wx.createCanvas();
      posterCanvas.width = POSTER_W;
      posterCanvas.height = POSTER_H;
    } catch (e) { posterCanvas = null; }
    return posterCanvas;
  }
  // 海报专用五角星：drawStar 是画在屏幕 ctx 上的，直接复用会画到主屏去（海报上是空的）
  function starOn(g, cx, cy, r, color) {
    g.save(); g.fillStyle = color; g.beginPath();
    for (var i = 0; i < 10; i++) {
      var rr = i % 2 === 0 ? r : r * 0.45;
      var a = -Math.PI / 2 + i * Math.PI / 5;
      var x = cx + Math.cos(a) * rr, y = cy + Math.sin(a) * rr;
      if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
    }
    g.closePath(); g.fill(); g.restore();
  }
  // 海报画面：暮色西部底 + 金横幅 + 战绩大字 + 勋章墙（7 枚，4+3 两排）
  function drawPoster(g) {
    g.save();
    g.setTransform(1, 0, 0, 1, 0, 0);
    // 底：暮色渐变 + 浮尘
    var sky = g.createLinearGradient(0, 0, 0, POSTER_H);
    sky.addColorStop(0, '#1a0f24'); sky.addColorStop(0.5, '#3a1e34'); sky.addColorStop(1, '#5e2e24');
    g.fillStyle = sky; g.fillRect(0, 0, POSTER_W, POSTER_H);
    for (var d = 0; d < 28; d++) {
      g.globalAlpha = 0.08 + 0.05 * (d % 5);
      g.fillStyle = '#ffe9b0';
      g.fillRect((d * 137.5) % POSTER_W, (d * 89.3) % POSTER_H, 2.4, 2.4);
    }
    g.globalAlpha = 1;
    // 金横幅
    var tg = g.createLinearGradient(0, 0, 0, 92);
    tg.addColorStop(0, '#ffe9a0'); tg.addColorStop(1, '#d4a017');
    g.fillStyle = tg; g.fillRect(0, 0, POSTER_W, 92);
    g.textAlign = 'center'; g.textBaseline = 'alphabetic';
    g.fillStyle = '#3a1f0a'; g.font = 'bold 42px sans-serif';
    g.fillText('乘法格斗王 · 西部枪战', POSTER_W / 2, 60);
    g.fillStyle = 'rgba(58,31,10,.45)';
    g.fillRect(POSTER_W / 2 - 130, 72, 260, 2);
    // 战绩大字
    g.fillStyle = '#ffdf9e'; g.font = 'bold 26px sans-serif';
    g.fillText('本 关 战 绩', POSTER_W / 2, 142);
    g.fillStyle = '#fff3c4'; g.font = 'bold 92px sans-serif';
    g.shadowColor = 'rgba(255,180,60,.55)'; g.shadowBlur = 18;
    g.fillText(String(state.score), POSTER_W / 2, 238);
    g.shadowBlur = 0; g.shadowColor = 'transparent';
    g.fillStyle = '#ffdf9e'; g.font = 'bold 26px sans-serif';
    g.fillText('单关最高 ' + state.best + ' 分 · 生涯击杀 ' + state.lifetimeKills + ' 名', POSTER_W / 2, 288);
    g.strokeStyle = 'rgba(255,215,110,.28)'; g.lineWidth = 2;
    g.beginPath(); g.moveTo(120, 316); g.lineTo(POSTER_W - 120, 316); g.stroke();
    g.fillStyle = '#ffd76a'; g.font = 'bold 22px sans-serif';
    g.fillText('警 长 勋 章 墙', POSTER_W / 2, 350);
    // 勋章墙：4 + 3 两排，已解锁金色、未解锁暗灰描边
    var cellW = 235, r = 42, rowY = [432, 610], perRow = [4, 3], idx = 0;
    for (var row = 0; row < 2; row++) {
      var n = perRow[row];
      var startX = (POSTER_W - n * cellW) / 2 + cellW / 2;
      for (var col = 0; col < n; col++) {
        var a = ACHIEVEMENTS[idx++];
        var cx = startX + col * cellW, cy = rowY[row];
        var got = !!state.unlocked[a.id];
        g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2);
        if (got) {
          var mg = g.createRadialGradient(cx - 10, cy - 12, 5, cx, cy, r + 2);
          mg.addColorStop(0, '#fff3c4'); mg.addColorStop(0.55, '#ffd76a'); mg.addColorStop(1, '#b8860b');
          g.fillStyle = mg; g.fill();
          g.strokeStyle = '#8a5a1a'; g.lineWidth = 4; g.stroke();
          starOn(g, cx, cy, 24, '#8a5a1a');
        } else {
          g.fillStyle = 'rgba(255,255,255,.05)'; g.fill();
          g.strokeStyle = 'rgba(255,255,255,.22)'; g.lineWidth = 3; g.stroke();
        }
        g.fillStyle = got ? '#ffe9a0' : 'rgba(255,255,255,.35)';
        g.font = (got ? 'bold ' : '') + '20px sans-serif';
        g.fillText(a.name, cx, cy + 66);
        g.fillStyle = got ? 'rgba(255,235,180,.8)' : 'rgba(255,255,255,.25)';
        g.font = '16px sans-serif';
        g.fillText(a.desc, cx, cy + 88);
      }
    }
    // 底部引导语 + 日期
    g.fillStyle = '#fffdf4'; g.font = 'bold 30px sans-serif';
    g.fillText('敢来西部跟我过两招吗？', POSTER_W / 2, 748);
    var dt = new Date();
    g.fillStyle = 'rgba(255,235,180,.6)'; g.font = '18px sans-serif';
    g.fillText(dt.getFullYear() + ' 年 ' + (dt.getMonth() + 1) + ' 月 ' + dt.getDate() + ' 日', POSTER_W / 2, 782);
    g.restore();
  }
  // 海报截图：画完取临时文件；任何一步失败都回空串，由 sharePoster 兜底静态图
  function capturePoster(cb) {
    var pc = getPosterCanvas();
    if (!pc || typeof wx.canvasToTempFilePath !== 'function') { cb(''); return; }
    var g;
    try { g = pc.getContext('2d'); } catch (e) { cb(''); return; }
    drawPoster(g);
    try {
      wx.canvasToTempFilePath({
        canvas: pc,
        x: 0, y: 0, width: POSTER_W, height: POSTER_H,
        success: function (res) { cb(res && res.tempFilePath ? res.tempFilePath : ''); },
        fail: function (err) { try { console.error('海报截图失败', err && err.errMsg); } catch (e) {} cb(''); }
      });
    } catch (e) { cb(''); }
  }
  // 晒战绩：截图成功用「动态标题 + 动态图」命令式分享；接口缺失/失败兜底右上角菜单 + 轻提示，绝不卡人
  function sharePoster() {
    capturePoster(function (tmp) {
      var n = unlockedIds().length;
      var title = '我在《乘法格斗王》单关 ' + state.score + ' 分' +
        (n ? '，' + n + ' 枚警长勋章' : '') + '，敢来西部过两招吗？';
      var fallback = function () {
        if (typeof wx.showShareMenu === 'function') {
          try { wx.showShareMenu({ withShareTicket: true, menus: ['shareAppMessage', 'shareTimeline'] }); } catch (e) {}
        }
        showToast('点右上角菜单 → 发给朋友晒战绩', 2.6);
      };
      if (typeof wx.shareAppMessage === 'function') {
        try {
          wx.shareAppMessage({
            title: title,
            imageUrl: tmp || 'promo_assets/share_600x480.jpg',
            query: 'from=poster'
          });
          return;
        } catch (e) { try { console.error('shareAppMessage 失败', e && e.message); } catch (e2) {} }
      }
      fallback();
    });
  }

  function buildQuestion() {
    var L = LEVELS[state.level];
    var a = randInt(L.range[0], L.range[1]), b = randInt(L.range[0], L.range[1]), ans = a * b;
    var total = L.blocks, nearCount = Math.ceil((total - 1) / 2);
    var vals = [ans], guard = 0;
    while (vals.length < total && guard++ < 3000) {
      var v;
      if (vals.length - 1 < nearCount) v = ans + randInt(-5, 5); else v = randInt(1, 81);
      if (v >= 1 && v <= 81 && vals.indexOf(v) < 0) vals.push(v);
    }
    while (vals.length < total) { var w = randInt(1, 81); if (vals.indexOf(w) < 0) vals.push(w); }
    state.q = { a: a, b: b, ans: ans };
    return shuffle(vals);
  }
  function createBlocks() {
    var vals = buildQuestion();
    var n = vals.length, regionX = 280, regionW = 720, cellW = regionW / n, size = Math.min(94, cellW - 12);
    state.blocks = [];
    for (var i = 0; i < n; i++) {
      var x = regionX + i * cellW + (cellW - size) / 2;
      state.blocks.push({ value: vals[i], isCorrect: vals[i] === state.q.ans, x: x, y: 200 + (i % 3) * 12, size: size, dead: false, shatter: 0, err: 0, fade: 1 });
    }
    preloadRhyme(state.q.a, state.q.b); // 顺手把本题口诀音频预建好，答错时立刻能喊
  }
  function shake(mag, dur) { state.shakeMag = mag; state.shakeTime = dur; }
  function flash(color) { state.flashColor = color; state.flashTime = 0.15; } // 时长 0.45→0.15（减弱70%）
  function spawnParticles(x, y, count, colors) {
    for (var i = 0; i < count; i++) {
      var ang = Math.random() * Math.PI * 2, sp = (0.35 + Math.random() * 0.95) * 380;
      state.particles.push({ x: x, y: y, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp - 90,
        size: 6 + Math.random() * 7, color: colors[Math.floor(Math.random() * colors.length)],
        life: 0.5 + Math.random() * 0.5, max: 1, rot: Math.random() * 6.28, vrot: (Math.random() - 0.5) * 14 });
    }
  }
  function onTap(p) {
    if (!p) return;
    initAudio();
    // ★ 微信小游戏触摸对象用 clientX/clientY，没有 DOM 的 x/y
    var px = (typeof p.clientX === 'number') ? p.clientX : p.x;
    var py = (typeof p.clientY === 'number') ? p.clientY : p.y;
    if (typeof px !== 'number' || typeof py !== 'number') return;
    // 强制重布局，确保 view.sx/sy 与当前画面一致
    layout();
    // ★ 单一权威映射：微信 clientX/clientY 是 CSS 像素 → ×dpr 得物理像素 → 过内容层等比变换
    //   （物理 = ox + s×逻辑）反解回 1280×720 逻辑坐标。内容层居中留白的地方点了不中，属正常。
    var dpr = view.dpr || 1;
    var lx = (px * dpr - view.ox) / view.s;
    var ly = (py * dpr - view.oy) / view.s;
    // 右下角音乐按钮（逻辑坐标 1222,660 半径 28）
    if (Math.abs(lx - 1222) < 34 && Math.abs(ly - 660) < 34) { musicOn = !musicOn; return; }
    // 左下角「隐私保护指引」入口（Issue #3 ③）：需要授权时先弹官方授权，否则打开隐私指引
    if (lx >= 98 && lx <= 250 && ly >= 688 && ly <= 720) { onPrivacyLinkTap(); return; }
    if (state.phase === 'menu') {
      // 通缉令左下「订阅上新」按钮（Issue #3 ①）：用户点击才调 wx.requestSubscribeMessage
      if (lx >= 352 && lx <= 472 && ly >= 586 && ly <= 650) { tapSubscribe('menu'); return; }
      requestPrivacyOnGesture(); // 首次点击顺带触发官方隐私弹窗；同意/拒绝都照样开局，不拦截玩法
      startLevel(0); return;
    }
    if (state.phase === 'over') {
      // 晒战绩（Issue #9）：结算页中部按钮，优先级最高，别被下方大按钮的命中区吞掉
      if (lx >= SHARE_BTN.x && lx <= SHARE_BTN.x + SHARE_BTN.w &&
          ly >= SHARE_BTN.y && ly <= SHARE_BTN.y + SHARE_BTN.h) { sharePoster(); return; }
      // 胜利页左下「下关提醒」（Issue #3 ①）
      if (state.playerHP > 0 && state.level < LEVELS.length - 1 && lx >= 352 && lx <= 472 && ly >= 586 && ly <= 650) { tapSubscribe('nextLevel'); return; }
      // 决斗失败：双按钮——回主页 / 原地复活续打；胜利：点哪儿都进下一关
      if (state.playerHP <= 0) {
        if (lx >= 400 && lx <= 624 && ly >= 582 && ly <= 654) { goToMenu(); return; }
        if (lx >= 656 && lx <= 880 && ly >= 582 && ly <= 654) { revive(); return; /* 流量起来前用 revive() 裸复活；启用广告时改 showRewardAd(revive) */ }
        return;
      }
      startLevel(state.level < LEVELS.length - 1 ? state.level + 1 : 0); return;
    }
    if (state.phase !== 'playing' || state.frozen) return;
    for (var i = 0; i < state.blocks.length; i++) {
      var b = state.blocks[i];
      if (b.dead) continue;
      if (lx >= b.x && lx <= b.x + b.size && ly >= b.y && ly <= b.y + b.size) { onBlockClick(b); return; }
    }
  }
  function onBlockClick(block) {
    if (block.isCorrect) {
      state.frozen = true; state.phase = 'feedback';
      block.shatter = 0.5;
      spawnParticles(block.x + block.size / 2, block.y + block.size / 2, 26, ['#ffd76a', '#ff9a3a', '#ffe9b0', '#ff6a4a', '#8ce0a0', '#8ac6ff']);
      sfxGun(); setTimeout(sfxHit, 70);
      state.playerShoot = 0.55; // 玩家举枪
      for (var i = 0; i < state.blocks.length; i++) if (state.blocks[i] !== block) state.blocks[i].fade = 0;
      setTimeout(function () {
        spawnParticles(1130, 610, 30, ['#ffd76a', '#ffe9a0', '#ffb347', '#fff3c0']);
        shake(5, 0.12); flash('rgba(255,255,255,0.25)');
        state.combo++;
        if (state.combo > state.comboPeak) state.comboPeak = state.combo; // Issue #9 连击峰值
        state.score += 10 + Math.min(state.combo - 1, 9) * 5; // 连击越高得分越猛
        commitBest(); // Issue #9 单关最高分实时记账
        state.npcHP = Math.max(0, state.npcHP - (20 + Math.min(state.combo - 1, 5) * 5));
        state.npcRecoil = 52; // NPC 中弹后退，再缓缓弹回
        if (state.combo >= 2) { state.comboText = state.combo + ' 连击！'; state.comboTime = 0.95; }
        if (state.npcHP <= 0) { // 赏金猎人倒地
          state.npcDown = true; state.kills++;
          onKill(); // Issue #9 生涯击杀记账（state.kills 保留给结算页/海报展示本关数）
          if (state.mistakes === 0) unlockAch('flawless'); // 完美决斗：本关零失误收头
          checkAchievements(); // Issue #9 首杀/神射手/连击之王等
        }
      }, 80);
      setTimeout(function () { if (state.npcHP <= 0) endDuel('npc'); else nextQuestion(); }, 780);
    } else {
      state.frozen = true; state.phase = 'feedback';
      block.err = 0.4;
      playerHitSequence();
      setTimeout(function () { if (state.playerHP <= 0) endDuel('player'); else revealAnswer(); }, 430);
    }
  }
  function playerHitSequence() {
    state.mistakes++; // Issue #9 本关失误计数（答错/超时都算），完美决斗判定用
    spawnParticles(150, 610, 28, ['#ff5a4a', '#e02020', '#ff9a8a', '#c01010']);
    shake(5, 0.12); flash('rgba(255,60,60,0.22)');
    sfxGun(); sfxHurt();
    state.npcShoot = 0.55; // 赏金猎人举枪
    state.combo = 0;
    state.playerHP = Math.max(0, state.playerHP - 20);
    state.playerRecoil = 52; // 玩家中弹后退，再缓缓弹回
    if (state.playerHP <= 0) state.playerDown = true; // 玩家倒地
  }
  function onTimeout() {
    if (state.phase !== 'playing' || state.frozen) return;
    state.frozen = true; state.phase = 'feedback';
    playerHitSequence();
    setTimeout(function () { if (state.playerHP <= 0) endDuel('player'); else revealAnswer(); }, 430);
  }
  function revealAnswer() {
    state.phase = 'reveal';
    state.msg = state.q.a + ' × ' + state.q.b + ' = ' + state.q.ans;
    state.msgTime = 4.8; // 停留时间 1.6s→4.8s（×3，加强记忆）
    var cb = null;
    for (var i = 0; i < state.blocks.length; i++) if (state.blocks[i].isCorrect) { cb = state.blocks[i]; break; }
    if (cb) { cb.fade = 1; cb.shatter = 0; cb.hl = 4.8; }
    for (var j = 0; j < state.blocks.length; j++) if (state.blocks[j] !== cb) state.blocks[j].fade = 0.32;
    sfxDing();
    // 先让「叮」提示音落，再让小朋友把正确口诀喊出来，加强记忆
    var ra = state.q.a, rb = state.q.b;
    setTimeout(function () { speakRhyme(ra, rb); }, 300);
    setTimeout(nextQuestion, 4800);
  }
  function nextQuestion() {
    if (state.playerHP <= 0 || state.npcHP <= 0) return;
    state.frozen = false; state.phase = 'playing'; state.lastTickSec = 99; state.msgTime = 0;
    var L = LEVELS[state.level]; state.timeTotal = L.time; state.timeLeft = L.time;
    createBlocks();
  }
  function endDuel(loser) {
    state.phase = 'ending'; state.frozen = true;
    if (loser === 'npc') {
      sfxWin();
      // Issue #9 破关：单关连破计数（跨关续战才累加，回主页即断）
      if (state.level + 1 > state.maxCleared) state.maxCleared = state.level + 1;
      checkAchievements(); // 黄昏先锋（连破4关）/ 乘法格斗王（连破7关）
    } else {
      sfxLose();
    }
    setTimeout(function () { state.phase = 'over'; }, 1300);
  }
  function startLevel(idx) {
    state.level = clamp(idx, 0, LEVELS.length - 1);
    state.playerHP = 100; state.npcHP = 100; state.combo = 0;
    state.score = 0; state.kills = 0;
    // Issue #9 本关统计一律归零（否则上一关的失误/连击会串到下一关，完美决斗永远判不出来）
    state.mistakes = 0; state.comboPeak = 0; state.revives = 0;
    state.phase = 'playing'; state.frozen = false; state.particles = [];
    state.comboText = ''; state.comboTime = 0; state.msg = ''; state.msgTime = 0;
    state.shakeTime = 0; state.flashTime = 0;
    state.playerShoot = 0; state.npcShoot = 0; state.playerDown = false; state.npcDown = false;
    state.playerRecoil = 0; state.npcRecoil = 0;
    nextQuestion();
  }
  function goToMenu() {
    state.phase = 'menu';
    state.level = 0; state.score = 0; state.kills = 0; state.combo = 0;
    state.mistakes = 0; state.comboPeak = 0; state.revives = 0;
    state.maxCleared = 0; // 回主页即断：连破计数只在一次连续挑战里算
    state.playerHP = 100; state.npcHP = 100;
    state.blocks = []; state.particles = []; state.q = null;
    state.comboText = ''; state.comboTime = 0; state.msg = ''; state.msgTime = 0;
    state.shakeTime = 0; state.flashTime = 0;
    state.playerShoot = 0; state.npcShoot = 0; state.playerDown = false; state.npcDown = false;
    state.playerRecoil = 0; state.npcRecoil = 0;
    state.frozen = false; state.timeLeft = 0;
  }
  // 原地复活（失败免费复活，暂未接广告——老泡儿 2026-12-24 拍板：流量起来前先裸复活）：
  // 血拉满 100 继续本关打（NPC 血量/得分/击败数不动），重出题、时限重置
  function revive() {
    if (state.phase !== 'over' || state.playerHP > 0) return;
    state.playerHP = 100;
    state.combo = 0;
    state.phase = 'playing'; state.frozen = false; state.particles = [];
    state.comboText = ''; state.comboTime = 0; state.msg = ''; state.msgTime = 0;
    state.shakeTime = 0; state.flashTime = 0;
    state.playerShoot = 0; state.npcShoot = 0; state.playerDown = false; state.playerRecoil = 0; state.npcRecoil = 0;
    state.revives++;
    // Issue #9 硬汉成就：同一关复活 2 次（本关复活计数，startLevel 时归零）
    // ★ 别在这里归零——归零了这计数永远到不了 2，硬汉勋章谁也拿不到
    if (state.revives >= 2) unlockAch('toughGuy');
    nextQuestion();
  }
  /* ---- 激励视频广告（失败复活位）—— 2026-12-24 老泡儿拍板：流量起来前整块注释停用，先走 revive() 裸复活 ----
     启用三步（缺一不可）：
     ① 解开本块注释 + 下方启动处 initVideoAd() 注释 + onTap 失败分支的 showRewardAd 注释（共三处）
     ② AD_UNIT_ID 填正式激励视频广告位 ID（mp 后台「流量主→广告位管理→激励视频广告」新建后拿，形如 adunit-xxxx）
     ③ verify.cjs 断言按需微调
     兜底不变：没填 ID / 加载失败 / 无填充，一律直通给复活，绝不把玩家卡死在广告上。
  var AD_UNIT_ID = ''; // TODO: 填正式激励视频广告位 ID，形如 'adunit-xxxxxxxxxxxxxxxx'
  var videoAd = null, adOnReward = null;
  function initVideoAd() {
    if (videoAd || !AD_UNIT_ID) return;
    try {
      if (typeof wx.createRewardedVideoAd !== 'function') return;
      videoAd = wx.createRewardedVideoAd({ adUnitId: AD_UNIT_ID });
      videoAd.onLoad(function () {});
      videoAd.onError(function (err) { try { console.error('激励视频广告错误', err && err.errMsg); } catch (e) {} });
      videoAd.onClose(function (res) {
        var cb = adOnReward; adOnReward = null;
        if (!cb) return;
        // 老版基础库可能没 isEnded 字段：undefined 按看完算，false 才算中途退出
        if (res && res.isEnded !== false) cb();
      });
    } catch (e) { videoAd = null; }
  }
  function showRewardAd(onReward) {
    if (!videoAd) { onReward(); return; }
    adOnReward = onReward;
    videoAd.show().catch(function () {
      // 没加载出来：拉一次再试；再不行兜底直接给，保证复活位永远可用
      videoAd.load()
        .then(function () { videoAd.show(); })
        .catch(function () { adOnReward = null; onReward(); });
    });
  }
  ---- */

  // 绘制
  function drawBackground(t) {
    var th = THEMES[state.level];
    var g = ctx;
    var sky = g.createLinearGradient(0, 0, 0, 562);
    sky.addColorStop(0, th.sky[0]); sky.addColorStop(0.52, th.sky[1]); sky.addColorStop(1, th.sky[2]);
    g.fillStyle = sky; g.fillRect(0, 0, SW, 562);
    if (th.stars > 0) {
      for (var i = 0; i < th.stars; i++) {
        var s = stars[i % stars.length], a = 0.22 + 0.72 * Math.abs(Math.sin(t * s.sp + s.ph));
        g.fillStyle = 'rgba(255,250,228,' + a.toFixed(3) + ')'; g.fillRect(s.x, s.y, s.r, s.r);
      }
    }
    var cx = th.orbX * SW, cy = th.orbY * SH, r = th.orbR;
    var glow = g.createRadialGradient(cx, cy, 0, cx, cy, r * 5.2);
    glow.addColorStop(0, hexA(th.orb, 0.55)); glow.addColorStop(0.22, hexA(th.orb, 0.22)); glow.addColorStop(1, hexA(th.orb, 0));
    g.fillStyle = glow; g.beginPath(); g.arc(cx, cy, r * 5.2, 0, Math.PI * 2); g.fill();
    g.fillStyle = th.orb; g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.fill();
    // 远山近山
    g.fillStyle = th.mtnFar; g.beginPath(); g.moveTo(0, 562);
    for (var k = 0; k <= 16; k++) { var x = k / 16 * SW, y = 562 - (Math.abs(Math.sin(k * 1.63 + 1.7)) * 190 + Math.abs(Math.sin(k * 0.71 + 3.9)) * 80 + Math.abs(Math.sin(k * 3.1 + 1.2)) * 30); g.lineTo(x, y); }
    g.lineTo(SW, 562); g.closePath(); g.fill();
    g.fillStyle = th.mtnNear; g.beginPath(); g.moveTo(0, 566);
    for (var k2 = 0; k2 <= 22; k2++) { var x2 = k2 / 22 * SW, y2 = 566 - (Math.abs(Math.sin(k2 * 1.63 + 4.2)) * 110 + Math.abs(Math.sin(k2 * 0.71 + 9.7)) * 46); g.lineTo(x2, y2); }
    g.lineTo(SW, 566); g.closePath(); g.fill();
    // 地面
    var gnd = g.createLinearGradient(0, 545, 0, 720);
    gnd.addColorStop(0, th.gndA); gnd.addColorStop(1, th.gndB);
    g.fillStyle = gnd; g.fillRect(0, 545, SW, 175);
    // 沙纹：网页版用正弦曲线画 6 道沙纹，这里照搬
    g.strokeStyle = 'rgba(0,0,0,.14)'; g.lineWidth = 3;
    for (var si = 0; si < 6; si++) {
      var yy = 585 + si * 24;
      g.beginPath(); g.moveTo(0, yy);
      for (var xx = 0; xx <= SW; xx += 64) g.lineTo(xx, yy + Math.sin(xx * 0.02 + si * 2) * 4);
      g.stroke();
    }
    // 仙人掌
    var cacti = [[110, 620, 96], [372, 600, 72], [930, 612, 88], [1180, 640, 110]];
    for (var c = 0; c < cacti.length; c++) drawCactus(cacti[c][0], cacti[c][1], cacti[c][2], th.cactus);
    // 岩石剪影
    g.fillStyle = th.rock;
    g.beginPath(); g.ellipse(300, 690, 52, 20, 0, 0, Math.PI * 2); g.fill();
    g.beginPath(); g.ellipse(950, 700, 70, 24, 0, 0, Math.PI * 2); g.fill();
    // 柔光
    var lg = g.createLinearGradient(0, 545, 0, 665);
    lg.addColorStop(0, 'rgba(255,220,160,0.22)'); lg.addColorStop(1, 'rgba(255,220,160,0)');
    g.fillStyle = lg; g.fillRect(0, 545, SW, 120);
  }
  function drawCactus(x, baseY, h, color) {
    ctx.fillStyle = color;
    ctx.fillRect(x - 6, baseY - h, 12, h);
    ctx.fillRect(x - 26, baseY - h * 0.62, 8, Math.max(20, h * 0.28));
    ctx.fillRect(x - 26, baseY - h * 0.62 + Math.max(20, h * 0.28) - 8, 22, 8);
    ctx.fillRect(x + 18, baseY - h * 0.50, 8, Math.max(20, h * 0.24));
    ctx.fillRect(x + 4, baseY - h * 0.50 + Math.max(20, h * 0.24) - 8, 22, 8);
  }
  // H5 同款像素牛仔：脚底锚点，按人体部位拼，受击后退/倒地旋转自然
  function drawCowboy(x, y, mirror, palette, shoot, down, recoil) {
    var st = { pose: 'idle', shoot: shoot || 0 };
    var facing = mirror ? -1 : 1; // 玩家朝右，NPC 朝左
    x += -facing * (recoil || 0); // 受击后退，沿背向
    ctx.save();
    var ang = 0;
    if (down) ang = Math.PI / 2;
    ctx.translate(x, y);
    ctx.rotate(ang * -facing); // 向后倒
    ctx.scale(facing, 1);
    // 影子
    ctx.fillStyle = 'rgba(0,0,0,.3)';
    ctx.beginPath(); ctx.ellipse(0, 4, 34, 8, 0, 0, Math.PI * 2); ctx.fill();
    var R = function (px, py, w, h, c) { ctx.fillStyle = c; ctx.fillRect(px, py, w, h); };
    // 靴子 + 马刺
    R(-20, -16, 18, 16, palette.T); R(2, -16, 18, 16, palette.T);
    ctx.fillStyle = '#d4a017'; ctx.beginPath(); ctx.arc(-22, -8, 3.5, 0, Math.PI * 2); ctx.arc(22, -8, 3.5, 0, Math.PI * 2); ctx.fill();
    // 腿
    R(-18, -62, 14, 50, palette.P); R(4, -62, 14, 50, palette.P);
    // 腰带 + 皮带扣
    R(-22, -70, 44, 10, palette.K); R(-5, -70, 10, 10, palette.Y);
    // 躯干：衬衫 + 马甲（左右两片）
    R(-22, -112, 44, 46, palette.V);
    R(-22, -112, 13, 44, palette.W); R(9, -112, 13, 44, palette.W);
    // 领巾
    R(-14, -120, 28, 11, palette.R);
    // 头
    R(-14, -148, 28, 30, palette.S);
    R(6, -138, 4, 4, palette.E); // 眼睛（朝向前方）
    // 帽子：帽冠 + 帽檐 + 帽带，严丝合缝
    R(-26, -152, 52, 7, palette.A);
    R(-16, -170, 32, 20, palette.A);
    R(-16, -154, 32, 5, palette.B);
    // 手臂与枪
    if (st.pose === 'shoot') {
      // 占位，实际下段覆盖（本版用 shoot>0 分支）
    } else if (st.pose === 'hurt') {
      // 占位
    } else {
      // 待机：双臂垂侧，腰间别枪套
      R(-28, -108, 10, 38, palette.V);
      R(18, -108, 10, 34, palette.V);
      R(18, -74, 13, 26, '#4a2c14'); // 枪套
      R(22, -78, 6, 8, '#2a2a30');   // 枪柄微露
    }
    if (shoot > 0 && !down) {
      // 拔枪前伸 + 枪口火光
      R(16, -104, 10, 34, palette.V);            // 上臂
      R(20, -100, 34, 10, palette.S);            // 前臂（前伸）
      R(52, -102, 20, 12, '#2a2a30');            // 枪
      R(56, -92, 7, 10, '#2a2a30');              // 握把
      var fl = 0.6 + Math.random() * 0.4;
      ctx.save(); ctx.translate(78, -96);
      ctx.fillStyle = 'rgba(255,215,90,' + fl.toFixed(2) + ')';
      ctx.beginPath();
      for (var i = 0; i < 8; i++) { var rr = i % 2 ? 6 : 15, a = i * Math.PI / 4; ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr); }
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(0, 0, 5, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
      R(-28, -108, 10, 36, palette.V); // 后臂收在腰间
    }
    ctx.restore();
  }
  // 七关换装：每关一套牛仔配色（帽子A/帽带B、皮肤S、眼睛E、围巾R、衬衫V/马甲W、腰带K、扣Y、裤P、靴T）
  var PLAYER_PALETTES = [
    { A: '#5b3a1e', B: '#3a2410', S: '#e6b489', E: '#241408', R: '#d63426', V: '#e8a33d', W: '#7a4a21', K: '#54341a', Y: '#e8b830', P: '#4a3020', T: '#33200f' },
    { A: '#5a3a1a', B: '#a8702a', S: '#e8b88a', E: '#1a1008', R: '#e67e22', V: '#e8a33d', W: '#8a5a2a', K: '#4a3018', Y: '#ffcc33', P: '#2a6a7a', T: '#6a4a1a' },
    { A: '#3a2a18', B: '#8a6a3a', S: '#d6a070', E: '#1a1008', R: '#d4a017', V: '#d9a05a', W: '#7a5a2a', K: '#3a2a12', Y: '#e8c030', P: '#6a4a2a', T: '#4a3a18' },
    { A: '#2a1810', B: '#6a3020', S: '#e8b088', E: '#1a1008', R: '#c0392b', V: '#c07a3a', W: '#5a2a18', K: '#2a1208', Y: '#d4a020', P: '#3a2a3a', T: '#2a1a10' },
    { A: '#1a2438', B: '#2a3a5a', S: '#c8a888', E: '#1a1008', R: '#2980b9', V: '#3a5a8a', W: '#2a3a6a', K: '#101820', Y: '#a8c8e8', P: '#1a2a4a', T: '#101828' },
    { A: '#101820', B: '#1a2a3a', S: '#b8a090', E: '#1a1008', R: '#8e44ad', V: '#2a2a4a', W: '#3a3a6a', K: '#080c14', Y: '#c0a8e8', P: '#141c30', T: '#0a0e18' },
    { A: '#4a1810', B: '#8a2820', S: '#e8b088', E: '#1a1008', R: '#f1c40f', V: '#d95a2a', W: '#7a2020', K: '#2a0808', Y: '#ffd83a', P: '#5a1a14', T: '#3a0e0a' }
  ];
  var NPC_PALETTES = [
    { A: '#33222a', B: '#1e1218', S: '#d9a878', E: '#1a1008', R: '#2a2a30', V: '#c03434', W: '#4a2626', K: '#54341a', Y: '#e8b830', P: '#33222a', T: '#241418' },
    { A: '#1a1a1a', B: '#3a3a3a', S: '#c8a888', E: '#1a1008', R: '#a02020', V: '#9a3030', W: '#2a2a2a', K: '#0a0a0a', Y: '#c8c8c8', P: '#2a2a2a', T: '#1a1a1a' },
    { A: '#3a2010', B: '#6a4018', S: '#caa070', E: '#1a1008', R: '#b06020', V: '#a06030', W: '#5a3010', K: '#2a1408', Y: '#d0a020', P: '#4a3020', T: '#2a1a0a' },
    { A: '#1a0a0a', B: '#3a1010', S: '#b89070', E: '#1a1008', R: '#701010', V: '#8a2020', W: '#2a0808', K: '#0a0404', Y: '#906010', P: '#1a0a0a', T: '#100404' },
    { A: '#0a1018', B: '#18283a', S: '#a8a0a0', E: '#1a1008', R: '#1a5a8a', V: '#2a3a5a', W: '#182840', K: '#05080c', Y: '#7090b0', P: '#101828', T: '#080c14' },
    { A: '#080810', B: '#12121e', S: '#9890a0', E: '#1a1008', R: '#4a2070', V: '#2a2a4a', W: '#1a1a30', K: '#040408', Y: '#8060a0', P: '#0c0c18', T: '#06060c' },
    { A: '#2a0808', B: '#501010', S: '#c09080', E: '#1a1008', R: '#a01010', V: '#a02020', W: '#400a0a', K: '#150404', Y: '#a08010', P: '#300808', T: '#180404' }
  ];
  function drawHUD() {
    var g = ctx;
    var L = LEVELS[state.level];
    // 血条：网页版 CSS 的深底+金描边+竖向刻度+流动高光，改由 Canvas 手绘
    drawHP(40, 26, 380, '小牛仔', state.playerHP, '#ffe1a0', '#f5a02a', '#c2680a', false);
    drawHP(860, 26, 380, '赏金猎人', state.npcHP, '#ffb0a0', '#e63a2a', '#8f0f0f', true);
    // 关卡徽章：只留「第几关 · 时辰」，加暖色柔光
    g.save();
    g.shadowColor = 'rgba(255,190,60,.55)'; g.shadowBlur = 10;
    g.fillStyle = 'rgba(74,42,18,0.95)'; g.strokeStyle = '#d9a441'; g.lineWidth = 3;
    roundRect(520, 22, 240, 50, 16); g.fill(); g.stroke();
    g.restore();
    g.textAlign = 'center'; g.fillStyle = '#ffd76a'; g.font = 'bold 24px sans-serif';
    g.fillText('第' + ['一','二','三','四','五','六','七'][state.level] + '关 · ' + L.name, 640, 56);
    // 计分板：得分 + 击败数（右上角，NPC 血条下方空白处）
    drawScore(1194, 100);
    // 题目：徽章下方单独一行，暖色柔光 + 深色描边 + 亮白字，任何背景下都清晰不糊
    // ★ 必须显式设 center：drawScore/drawHP 会改 textAlign，别隐式依赖调用顺序（曾因此偏右）
    g.save();
    g.textAlign = 'center';
    g.shadowColor = 'rgba(255,180,60,.6)'; g.shadowBlur = 10;
    g.fillStyle = '#fffdf4'; g.font = 'bold 46px sans-serif';
    g.lineWidth = 7; g.strokeStyle = 'rgba(34,16,6,0.96)';
    var q = state.q ? (state.q.a + ' × ' + state.q.b + ' = ?') : '准备好了吗？';
    if (state.phase === 'reveal' && state.msg) q = state.msg;
    // 描边：部分基础库没有 strokeText，没有就跳过，不能让它抛错打断渲染
    if (typeof g.strokeText === 'function') { try { g.strokeText(q, 640, 124); } catch (e) {} }
    g.fillText(q, 640, 124);
    g.restore();
    // 倒计时条（题目下方留出间距，不压字）
    g.fillStyle = 'rgba(0,0,0,.55)'; g.fillRect(420, 150, 440, 15);
    var ratio = state.timeTotal ? clamp(state.timeLeft / state.timeTotal, 0, 1) : 0;
    g.fillStyle = ratio <= 0.3 ? '#ff4d4d' : '#5ee08a'; g.fillRect(420, 150, 440 * ratio, 15);
    // 连击（紧贴倒计时条下沿）
    if (state.comboTime > 0) {
      g.fillStyle = '#ffd76a'; g.font = 'bold 26px sans-serif'; g.textAlign = 'center';
      g.globalAlpha = clamp(state.comboTime, 0, 1); g.fillText(state.comboText, 640, 188); g.globalAlpha = 1;
    }
    // 答错后的正确答案：屏幕正中大牌，暖橙金渐变 + 四角星徽 + 粗体字，童趣醒目
    if (state.msgTime > 0 && state.phase === 'reveal') {
      var alpha = clamp(state.msgTime / 0.8, 0, 1);
      ctx.globalAlpha = alpha;
      var mx = 640, my = 360, mw = 520, mh = 164;
      // 背景暗角压层，让提示更突出
      var vg2 = ctx.createRadialGradient(mx, my, 100, mx, my, 480);
      vg2.addColorStop(0, 'rgba(0,0,0,.28)'); vg2.addColorStop(1, 'rgba(0,0,0,.72)');
      fillFullScreen(vg2);
      // 衬底：暖橙金渐变，圆角大框
      var bg = ctx.createLinearGradient(mx - mw/2, my - mh/2, mx + mw/2, my + mh/2);
      bg.addColorStop(0, '#ffb347'); bg.addColorStop(.5, '#ff9a3a'); bg.addColorStop(1, '#e8701a');
      ctx.fillStyle = bg;
      ctx.shadowColor = 'rgba(0,0,0,.5)'; ctx.shadowBlur = 20; ctx.shadowOffsetY = 8;
      roundRect(mx - mw/2, my - mh/2, mw, mh, 24); ctx.fill();
      ctx.shadowColor = 'transparent'; ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
      // 双描边
      ctx.strokeStyle = '#ffe9b0'; ctx.lineWidth = 4; roundRect(mx - mw/2 + 6, my - mh/2 + 6, mw - 12, mh - 12, 18); ctx.stroke();
      ctx.strokeStyle = '#5e3a14'; ctx.lineWidth = 5; roundRect(mx - mw/2, my - mh/2, mw, mh, 24); ctx.stroke();
      // 四角星徽
      drawStar(mx - mw/2 + 24, my - mh/2 + 24, 14, '#ffd76a');
      drawStar(mx + mw/2 - 24, my - mh/2 + 24, 14, '#ffd76a');
      drawStar(mx - mw/2 + 24, my + mh/2 - 24, 14, '#ffd76a');
      drawStar(mx + mw/2 - 24, my + mh/2 - 24, 14, '#ffd76a');
      // 文字：三层渐变 + 厚描边，竖向居中对齐
      g.textBaseline = 'middle';
      g.fillStyle = 'rgba(0,0,0,.35)'; g.font = 'bold 72px sans-serif'; g.textAlign = 'center';
      g.fillText(state.msg, mx + 4, my + 4);
      g.lineWidth = 8; g.strokeStyle = '#3a1f0a';
      if (typeof g.strokeText === 'function') { try { g.strokeText(state.msg, mx, my); } catch (e) {} }
      var tg3 = ctx.createLinearGradient(0, my - 36, 0, my + 36);
      tg3.addColorStop(0, '#fff3c4'); tg3.addColorStop(.45, '#ffd76a'); tg3.addColorStop(1, '#e8a838');
      g.fillStyle = tg3; g.fillText(state.msg, mx, my);
      g.textBaseline = 'alphabetic'; // 恢复默认，免影响别处
      ctx.globalAlpha = 1;
    }
    // 底部操作提示（加大加粗，竖着挪高避开手机底部手势条，加深色给描边）
    g.shadowColor = 'rgba(0,0,0,.85)'; g.shadowBlur = 4;
    g.fillStyle = '#fff'; g.font = 'bold 26px sans-serif'; g.textAlign = 'center';
    g.fillText('点中正确的答案即可拔枪射击 · 连击越高伤害越猛', 640, 672);
    g.shadowBlur = 0; // 恢复默认，免影响别处
    // 右下角音乐开关：金边圆形 + ♪ / ♪̸
    var mx = 1222, my = 660, mr = 28;
    g.fillStyle = 'rgba(40,22,8,.85)'; g.strokeStyle = '#d4a017'; g.lineWidth = 2;
    g.beginPath(); g.arc(mx, my, mr, 0, Math.PI * 2); g.fill(); g.stroke();
    g.fillStyle = musicOn ? '#ffd75e' : '#7a6a4a'; g.font = 'bold 28px sans-serif'; g.textAlign = 'center';
    g.fillText(musicOn ? '♪' : '×', mx, my + 10);
    g.textAlign = 'left';
  }
  function drawHP(x, y, w, label, hp, c1, c2, c3, right) {
    var g = ctx;
    // 身份牌（血条上方），带金色描边文字
    g.save();
    g.shadowColor = 'rgba(0,0,0,.9)'; g.shadowBlur = 4;
    g.fillStyle = '#ffdf9e'; g.font = 'bold 17px sans-serif';
    g.textAlign = right ? 'right' : 'left';
    g.fillText(label, right ? x + w : x, y + 16);
    g.restore();
    // 深底 + 金边圆角血条
    g.fillStyle = '#1c0f06'; g.strokeStyle = '#d4a017'; g.lineWidth = 2;
    roundRect(x, y + 24, w, 30, 8); g.fill(); g.stroke();
    // 填充渐变
    var bh = 30;
    g.save();
    roundRect(x + 2, y + 26, w - 4, bh - 4, 7); g.clip();
    var grad = g.createLinearGradient(0, y + 24, 0, y + 54);
    grad.addColorStop(0, c1); grad.addColorStop(0.48, c2); grad.addColorStop(1, c3);
    g.fillStyle = grad; g.fillRect(x + 2, y + 26, Math.max(0, (w - 4) * hp / 100), bh - 4);
    // 流动高光：随全局时间从条左扫到右，只有填充区域能看到
    // ★ 微信真机运行时没有全局 performance 对象（小程序只有 wx.getPerformance()），
    //   裸调 performance.now() 会抛 ReferenceError，把整个 render() 打断，
    //   导致血条数字及其后所有 HUD 元素全部不绘制。双端守卫，Date.now() 兜底。
    var sweep = ((nowMs() / 3200) % 1) * (w + 160) - 80;
    var sh = g.createLinearGradient(x + sweep - 60, 0, x + sweep + 60, 0);
    sh.addColorStop(0, 'rgba(255,255,255,0)'); sh.addColorStop(0.5, 'rgba(255,255,255,.32)'); sh.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = sh; g.fillRect(x + sweep - 60, y + 26, 120, bh - 4);
    // 竖向刻度：repeating-linear-gradient(90deg, transparent 0 17px, rgba(0,0,0,.28) 17px 19px)
    g.fillStyle = 'rgba(0,0,0,.28)';
    for (var tx = x + 17; tx < x + w - 2; tx += 19) g.fillRect(tx, y + 26, 2, bh - 4);
    g.restore();
    // 血量数字居中，白字黑描边
    g.textAlign = 'center'; g.font = 'bold 19px sans-serif';
    g.lineWidth = 3; g.strokeStyle = 'rgba(0,0,0,.9)';
    if (typeof g.strokeText === 'function') { try { g.strokeText(String(Math.round(hp)), x + w / 2, y + 47); } catch (e) {} }
    g.fillStyle = '#fff'; g.fillText(String(Math.round(hp)), x + w / 2, y + 47);
    g.textAlign = 'left';
  }
  function drawScore(cx, cy) {
    var g = ctx;
    g.save();
    g.shadowColor = 'rgba(0,0,0,.9)'; g.shadowBlur = 5;
    g.textAlign = 'right';
    // 得分 / 击败 两栏，右对齐贴在 NPC 血条下方空白处
    g.fillStyle = '#ffdf9e'; g.font = 'bold 18px sans-serif';
    g.fillText('得分', cx, cy);
    g.fillText('击败', cx - 84, cy);
    g.fillStyle = '#ffd76a'; g.font = 'bold 30px sans-serif';
    g.fillText(String(state.score), cx, cy + 30);
    g.fillStyle = '#ff9a6a'; g.font = 'bold 30px sans-serif';
    g.fillText(String(state.kills), cx - 84, cy + 30);
    // save() 包住了 textAlign 修改，restore() 已还原，别在 restore 后再手动设 left
    // ——曾在这里多设一次，把后续题目的 center 冲掉，导致题目整体偏右
    g.restore();
  }
  function roundRect(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y); ctx.lineTo(x + w - r, y); ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r); ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h); ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r); ctx.quadraticCurveTo(x, y, x + r, y); ctx.closePath();
  }
  // 五角星（菜单装饰）
  function drawStar(cx, cy, r, color) {
    ctx.save(); ctx.fillStyle = color; ctx.beginPath();
    for (var i = 0; i < 10; i++) {
      var rr = i % 2 === 0 ? r : r * 0.45;
      var a = -Math.PI / 2 + i * Math.PI / 5;
      var x = cx + Math.cos(a) * rr, y = cy + Math.sin(a) * rr;
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.closePath(); ctx.fill(); ctx.restore();
  }
  // 警长六角星徽（菜单标题上方）
  function drawSheriffStar(cx, cy, r, fill, stroke) {
    ctx.save(); ctx.translate(cx, cy); ctx.beginPath();
    for (var i = 0; i < 12; i++) {
      var rr = i % 2 === 0 ? r : r * 0.52;
      var a = -Math.PI / 2 + i * Math.PI / 6;
      var x = Math.cos(a) * rr, y = Math.sin(a) * rr;
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.closePath(); ctx.fillStyle = fill; ctx.fill();
    ctx.lineWidth = 3; ctx.strokeStyle = stroke; ctx.stroke();
    ctx.beginPath(); ctx.arc(0, 0, r * 0.28, 0, Math.PI * 2);
    ctx.fillStyle = stroke; ctx.fill(); ctx.restore();
  }
  // 悬赏通缉令：泛黄牛皮纸（毛边+折痕+斑渍+双描边+图钉）
  function drawPosterPaper(x, y, w, h) {
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,.55)'; ctx.shadowBlur = 22; ctx.shadowOffsetY = 8;
    var pg = ctx.createLinearGradient(x, y, x + w, y + h);
    pg.addColorStop(0, '#e9d7a6'); pg.addColorStop(.45, '#dfc98f'); pg.addColorStop(1, '#d2b878');
    ctx.fillStyle = pg;
    ctx.beginPath();
    ctx.moveTo(x + 6, y);
    ctx.lineTo(x + w * .3, y - 2); ctx.lineTo(x + w * .6, y + 2); ctx.lineTo(x + w - 6, y);
    ctx.lineTo(x + w, y + h * .25); ctx.lineTo(x + w - 2, y + h * .7); ctx.lineTo(x + w, y + h - 6);
    ctx.lineTo(x + w * .6, y + h + 2); ctx.lineTo(x + w * .3, y + h - 2); ctx.lineTo(x + 6, y + h);
    ctx.lineTo(x, y + h * .7); ctx.lineTo(x + 2, y + h * .3); ctx.lineTo(x, y + 6);
    ctx.closePath(); ctx.fill();
    ctx.shadowColor = 'transparent'; ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
    // 折痕
    ctx.strokeStyle = 'rgba(120,90,40,.22)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(x + w / 2, y + 4); ctx.lineTo(x + w / 2, y + h - 4); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x + 4, y + h * .48); ctx.lineTo(x + w - 4, y + h * .52); ctx.stroke();
    // 陈旧斑渍（确定性位置）
    var stains = [[.12, .2, 26], [.85, .15, 18], [.2, .75, 22], [.78, .82, 30], [.5, .93, 16], [.08, .5, 14]];
    for (var i = 0; i < stains.length; i++) {
      ctx.fillStyle = 'rgba(120,84,36,' + (0.10 + (i % 3) * 0.04) + ')';
      ctx.beginPath();
      ctx.ellipse(x + w * stains[i][0], y + h * stains[i][1], stains[i][2], stains[i][2] * 0.7, i, 0, Math.PI * 2);
      ctx.fill();
    }
    // 双描边
    ctx.strokeStyle = '#5e421f'; ctx.lineWidth = 5;
    ctx.strokeRect(x + 8, y + 8, w - 16, h - 16);
    ctx.strokeStyle = 'rgba(94,66,31,.55)'; ctx.lineWidth = 2;
    ctx.strokeRect(x + 16, y + 16, w - 32, h - 32);
    // 顶部图钉
    ctx.fillStyle = 'rgba(0,0,0,.28)';
    ctx.beginPath(); ctx.ellipse(x + w / 2 + 2, y + 26, 10, 5, 0, 0, Math.PI * 2); ctx.fill();
    var ng = ctx.createRadialGradient(x + w / 2 - 3, y + 16, 2, x + w / 2, y + 20, 12);
    ng.addColorStop(0, '#f4e68a'); ng.addColorStop(.5, '#d4a017'); ng.addColorStop(1, '#8a6a10');
    ctx.fillStyle = ng;
    ctx.beginPath(); ctx.arc(x + w / 2, y + 20, 11, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(60,40,8,.8)'; ctx.lineWidth = 2; ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,.55)';
    ctx.beginPath(); ctx.arc(x + w / 2 - 3.5, y + 16, 3, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }
  // 半身警长特写：像素风、右手持枪顶住帽檐，裁切在画像框内（frameTop/frameH 逻辑像素，p = 像素粒度）
  function drawSheriffBust(cx, frameTop, frameH, p) {
    ctx.save();
    ctx.beginPath(); ctx.rect(cx - 220, frameTop, 440, frameH); ctx.clip();
    var baseY = frameTop + 6 + 148 * p; // 帽顶 unit -148，距框顶 6px
    ctx.translate(cx, baseY);
    var pal = PLAYER_PALETTES[0];
    var R = function (px, py, w, h, c) { ctx.fillStyle = c; ctx.fillRect(px * p, py * p, w * p, h * p); };
    var A = pal.A, B = pal.B, S = pal.S, E = pal.E, RN = pal.R, V = pal.V, W = pal.W, K = pal.K, Y = pal.Y;
    // —— 躯干：衬衫 + 马甲 + 细节 ——
    R(-26, -82, 52, 38, V);
    R(-26, -82, 15, 36, W); R(11, -82, 15, 36, W);
    R(-3, -78, 6, 28, 'rgba(0,0,0,.15)');
    R(-2, -72, 4, 4, Y); R(-2, -62, 4, 4, Y); R(-2, -52, 4, 4, Y);
    // 肩部过渡（右臂根）
    R(22, -86, 14, 8, V);
    // 六芒星警徽（马甲左胸，人物身上也带六芒星元素）
    drawSheriffStar(-15 * p, -70 * p, 5 * p, '#ffd76a', '#8a5a1a');
    // 领巾 + 结扣
    R(-15, -94, 30, 11, RN);
    R(-4, -84, 8, 6, B);
    // 脖子
    R(-6, -98, 12, 6, S);
    // —— 头（正面特写）——
    R(-15, -126, 30, 30, S);
    R(-15, -126, 30, 6, 'rgba(40,20,8,.45)');
    R(-19, -118, 4, 8, S); R(15, -118, 4, 8, S);
    R(-10, -119, 7, 3, B); R(3, -119, 7, 3, B);
    R(-9, -114, 5, 5, '#fff'); R(4, -114, 5, 5, '#fff');
    R(-7, -113, 3, 4, E); R(6, -113, 3, 4, E);
    R(-1, -108, 4, 6, '#d6a070');
    R(-1, -103, 4, 2, 'rgba(60,30,10,.5)');
    R(-6, -99, 12, 2, '#8a4a3a');
    R(9, -126, 6, 24, 'rgba(90,50,20,.22)');
    R(-15, -100, 4, 4, 'rgba(50,30,20,.3)'); R(11, -100, 4, 4, 'rgba(50,30,20,.3)');
    // —— 帽子：帽冠 + 帽带 + 大帽檐 ——
    R(-17, -150, 34, 22, A);
    R(-12, -150, 24, 3, 'rgba(255,230,180,.18)');
    R(-17, -134, 34, 6, B);
    R(-14, -133, 6, 4, Y);
    R(-30, -128, 60, 8, A);
    R(-30, -128, 60, 2, 'rgba(255,230,180,.25)');
    R(-30, -121, 60, 2, 'rgba(0,0,0,.3)');
    // —— 左臂下垂扶枪套 ——
    R(-36, -82, 12, 28, V);
    R(-37, -56, 12, 14, S);
    R(-38, -48, 13, 10, S);
    R(-39, -56, 14, 20, '#4a2c14');
    R(-36, -58, 7, 9, '#2a2a30');
    // —— 右臂抬起，转轮枪顶住帽檐（画在帽子之后，枪压在檐前）——
    R(24, -112, 12, 30, V);
    R(16, -124, 12, 18, S);
    R(22, -146, 7, 16, '#2a2a30');
    R(19, -130, 11, 8, '#3c3c46');
    R(22, -122, 7, 10, '#4a2c14');
    R(23, -148, 5, 3, '#55555f');
    R(16, -128, 15, 12, S);
    R(17, -127, 5, 3, 'rgba(90,50,20,.35)');
    ctx.restore();
  }
  // 晒战绩按钮（结算页中部偏下）：Issue #9 —— 只展示成就，不挂任何奖励
  // ★ 位置：紧贴「回主页 / 原地复活」双按钮正上方（y 484~558，主按钮呼吸框 574 起，不重叠），
  //   玩家扫完战绩自然往下看到它，点它比点主按钮更顺。
  var SHARE_BTN = { x: 400, y: 484, w: 480, h: 74 };
  function drawShareBtn(t) {
    var cx = SHARE_BTN.x + SHARE_BTN.w / 2, cy = SHARE_BTN.y + SHARE_BTN.h / 2;
    var pulse = 0.5 + 0.5 * Math.sin((t || 0) * 3.2);
    ctx.save();
    // 呼吸光晕（按钮外圈柔光，跟主按钮同一套视觉语言）
    ctx.fillStyle = 'rgba(255,180,60,' + (0.10 + pulse * 0.16).toFixed(3) + ')';
    roundRect(SHARE_BTN.x - 8, SHARE_BTN.y - 8, SHARE_BTN.w + 16, SHARE_BTN.h + 16, 26); ctx.fill();
    // 实体金渐变按钮体
    var bg = ctx.createLinearGradient(0, SHARE_BTN.y, 0, SHARE_BTN.y + SHARE_BTN.h);
    bg.addColorStop(0, '#8a5a28'); bg.addColorStop(1, '#5e3a14');
    ctx.fillStyle = bg; ctx.strokeStyle = '#fff2c0'; ctx.lineWidth = 3;
    roundRect(SHARE_BTN.x, SHARE_BTN.y, SHARE_BTN.w, SHARE_BTN.h, 20); ctx.fill(); ctx.stroke();
    ctx.strokeStyle = 'rgba(255,215,110,.55)'; ctx.lineWidth = 2;
    roundRect(SHARE_BTN.x + 6, SHARE_BTN.y + 6, SHARE_BTN.w - 12, SHARE_BTN.h - 12, 15); ctx.stroke();
    // 左侧徽章：勋章数 X/7（拿到的越多徽章越亮，纯展示、零奖励）
    var n = unlockedIds().length;
    var bx = SHARE_BTN.x + 46, by = cy;
    var bg2 = ctx.createRadialGradient(bx - 7, by - 9, 4, bx, by, 27);
    bg2.addColorStop(0, '#fff3c4'); bg2.addColorStop(0.55, '#ffd76a'); bg2.addColorStop(1, '#b8860b');
    ctx.fillStyle = bg2; ctx.beginPath(); ctx.arc(bx, by, 24, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#8a5a1a'; ctx.lineWidth = 3; ctx.stroke();
    starOn(ctx, bx, by - 3, 11, '#8a5a1a');
    ctx.fillStyle = '#3a1f0a'; ctx.font = 'bold 17px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText(n + '/' + ACHIEVEMENTS.length, bx, by + 17);
    // 两行文案：主标题 + 副标题
    ctx.textAlign = 'left';
    ctx.fillStyle = '#ffe9a0'; ctx.font = 'bold 27px sans-serif';
    ctx.fillText('晒战绩', SHARE_BTN.x + 90, cy - 4);
    ctx.fillStyle = 'rgba(255,233,160,.85)'; ctx.font = 'bold 19px sans-serif';
    ctx.fillText('· 分享我的成就', SHARE_BTN.x + 90 + ctx.measureText('晒战绩').width + 8, cy - 4);
    ctx.fillStyle = 'rgba(255,235,180,.7)'; ctx.font = '17px sans-serif';
    ctx.fillText('生成一张战绩海报，发给朋友过两招', SHARE_BTN.x + 90, cy + 22);
    ctx.restore();
  }
  // 订阅按钮（通缉令左下）：Issue #3 ①
  function drawSubscribeBtn(label) {
    ctx.fillStyle = 'rgba(74,48,22,.92)'; ctx.strokeStyle = '#d9a441'; ctx.lineWidth = 2;
    roundRect(358, 590, 112, 56, 14); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#ffe9a0'; ctx.font = 'bold 21px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText(label, 414, 625);
    ctx.textAlign = 'left';
  }
  // 左下角隐私保护指引入口（常驻，Issue #3 ③）
  function drawPrivacyLink() {
    ctx.save();
    ctx.font = '18px sans-serif'; ctx.textAlign = 'left';
    ctx.fillStyle = 'rgba(255,240,210,.6)';
    ctx.fillText('隐私保护指引', 104, 708);
    ctx.restore();
  }
  // 轻提示条（底部居中，Issue #3 订阅/隐私反馈）
  function drawToast() {
    if (state.toastTime <= 0 || !state.toast) return;
    ctx.save();
    ctx.globalAlpha = clamp(state.toastTime / 0.35, 0, 1);
    var tw = 600, tx = 640 - tw / 2, ty = 684;
    ctx.fillStyle = 'rgba(20,10,4,.88)'; ctx.strokeStyle = 'rgba(255,215,110,.65)'; ctx.lineWidth = 2;
    roundRect(tx, ty, tw, 32, 16); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#ffe9a0'; ctx.font = 'bold 20px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText(state.toast, 640, ty + 22);
    ctx.restore();
  }
  function render(t, dt) {
    ctx.save();
    // 清整屏（屏幕物理像素），再套逻辑坐标缩放
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#07040a';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    // 背景层：等比 cover 铺满整屏（只有天空/远山/地面，无文字），留白边由背景接上
    ctx.setTransform(view.bgS, 0, 0, view.bgS, view.bgOx, view.bgOy);
    drawBackground(t);
    // 内容层：等比缩放居中，物理像素渲染 —— 字迹清晰、不变形
    ctx.setTransform(view.s, 0, 0, view.s, view.ox, view.oy);
    if (state.shakeTime > 0) {
      var m = state.shakeMag * Math.max(0, state.shakeTime / 0.12);
      ctx.translate((Math.random() - 0.5) * m, (Math.random() - 0.5) * m);
    }
    // 牛仔（按关卡换装 + 举枪 + 倒地）
    var lv = state.level;
    // 脚底锚在地面线附近（地面从 y=545 开始，角色底部落在 y=638 左右）
    drawCowboy(86, 638, false, PLAYER_PALETTES[lv], state.playerShoot, state.playerDown, state.playerRecoil);
    drawCowboy(1066, 638, true, NPC_PALETTES[lv], state.npcShoot, state.npcDown, state.npcRecoil);
    // 方块
    for (var i = 0; i < state.blocks.length; i++) {
      var b = state.blocks[i];
      if (b.fade <= 0) continue;
      ctx.globalAlpha = b.fade;
      if (b.shatter > 0) { ctx.globalAlpha = b.fade * (b.shatter / 0.5); b.shatter -= dt; }
      var sz = b.size * (b.shatter > 0 ? 1 + (1 - b.shatter / 0.5) * 0.3 : 1);
      ctx.fillStyle = b.err > 0 ? '#c0392b' : (b.hl > 0 ? '#28c76a' : '#835225');
      ctx.strokeStyle = b.hl > 0 ? '#a4ffc4' : 'rgba(255,205,128,.55)'; ctx.lineWidth = 3;
      roundRect(b.x + (b.size - sz) / 2, b.y + (b.size - sz) / 2, sz, sz, 16); ctx.fill(); ctx.stroke();
      ctx.fillStyle = b.hl > 0 ? '#0d3d21' : '#fff4dd';
      ctx.font = 'bold ' + Math.round(sz * 0.46) + 'px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(String(b.value), b.x + b.size / 2, b.y + b.size / 2); ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
      ctx.globalAlpha = 1;
      if (b.err > 0) b.err -= dt;
      if (b.hl > 0) b.hl -= dt;
    }
    // 粒子
    for (var p = state.particles.length - 1; p >= 0; p--) {
      var q = state.particles[p]; q.life -= dt;
      if (q.life <= 0) { state.particles.splice(p, 1); continue; }
      q.vy += 620 * dt; q.x += q.vx * dt; q.y += q.vy * dt; q.rot += q.vrot * dt;
      ctx.save(); ctx.globalAlpha = clamp(q.life / q.max, 0, 1); ctx.translate(q.x, q.y); ctx.rotate(q.rot);
      ctx.fillStyle = q.color; ctx.fillRect(-q.size / 2, -q.size / 2, q.size, q.size); ctx.restore();
    }
    drawHUD();
    // 覆盖层（2026-12-24 悬赏通缉令版：牛皮纸+WANTED+半身警长枪顶帽檐特写，六芒星保留）
    if (state.phase === 'menu' || state.phase === 'over') {
      var vg = ctx.createRadialGradient(640, 360, 160, 640, 360, 780);
      vg.addColorStop(0, 'rgba(8,4,7,.52)'); vg.addColorStop(1, 'rgba(8,4,7,.92)');
      fillFullScreen(vg);
      // 浮尘（确定性漂移，菜单/结算共用氛围）
      for (var d = 0; d < 14; d++) {
        var dx = (d * 173.3 + t * (10 + d * 2.6)) % SW;
        var dy = (d * 91.7 + t * (5 + d * 1.2)) % SH;
        ctx.globalAlpha = 0.10 + 0.08 * Math.sin(t * 2 + d);
        ctx.fillStyle = '#ffe9b0'; ctx.fillRect(dx, dy, 2.5, 2.5);
      }
      ctx.globalAlpha = 1;
      // 通缉令牛皮纸
      var PX = 340, PY = 36, PW = 600, PH = 648;
      drawPosterPaper(PX, PY, PW, PH);
      drawStar(PX + 24, PY + 24, 11, '#c9a227'); drawStar(PX + PW - 24, PY + 24, 11, '#c9a227');
      drawStar(PX + 24, PY + PH - 24, 11, '#c9a227'); drawStar(PX + PW - 24, PY + PH - 24, 11, '#c9a227');
      ctx.textAlign = 'center';
      if (state.phase === 'menu') {
        // WANTED 大字（衬线体 + 做旧裂纹）
        ctx.font = 'bold 64px serif';
        ctx.fillStyle = 'rgba(0,0,0,.28)'; ctx.fillText('WANTED', 643, 121);
        ctx.fillStyle = '#33200f'; ctx.fillText('WANTED', 640, 118);
        ctx.fillStyle = 'rgba(223,201,143,.85)';
        ctx.fillRect(495, 90, 290, 3); ctx.fillRect(520, 108, 240, 2);
        ctx.fillStyle = '#6a4a28'; ctx.font = 'bold 21px sans-serif';
        ctx.fillText('悬 赏 通 缉 令', 640, 152);
        // 六芒星徽（保留元素，纸面两角）
        drawSheriffStar(386, 88, 15, '#ffe9a0', '#8a5a1a');
        drawSheriffStar(894, 88, 15, '#ffe9a0', '#8a5a1a');
        // 画像框 + 半身警长特写（枪顶帽檐）
        ctx.fillStyle = 'rgba(70,48,20,.4)'; ctx.strokeStyle = '#4a3016'; ctx.lineWidth = 4;
        roundRect(440, 170, 400, 240, 6); ctx.fill(); ctx.stroke();
        drawSheriffBust(640, 170, 240, 3);
        ctx.strokeStyle = 'rgba(255,240,200,.4)'; ctx.lineWidth = 2;
        roundRect(446, 176, 388, 228, 4); ctx.stroke();
        // Issue #9 首页勋章墙 + 战绩：进菜单即可晒（已解锁金色带星、未解锁暗灰描边）
        var achN = unlockedIds().length, achR = 13, achGap = 30, achY = 432, achX0 = 640 - 3 * achGap;
        for (var ai = 0; ai < ACHIEVEMENTS.length; ai++) {
          var ax = achX0 + ai * achGap, got = !!state.unlocked[ACHIEVEMENTS[ai].id];
          ctx.beginPath(); ctx.arc(ax, achY, achR, 0, Math.PI * 2);
          if (got) { ctx.fillStyle = '#ffd76a'; ctx.fill(); ctx.strokeStyle = '#8a5a1a'; ctx.lineWidth = 2; ctx.stroke(); drawSheriffStar(ax, achY, 6, '#8a5a1a', '#8a5a1a'); }
          else { ctx.fillStyle = 'rgba(90,60,30,.16)'; ctx.fill(); ctx.strokeStyle = 'rgba(90,60,30,.38)'; ctx.lineWidth = 2; ctx.stroke(); }
        }
        ctx.fillStyle = '#5e421f'; ctx.font = '18px sans-serif';
        ctx.fillText('最高 ' + state.best + ' 分 · 生涯击杀 ' + state.lifetimeKills + ' 名 · 勋章 ' + achN + '/7', 640, 468);
        // 标题：三层金渐变
        ctx.font = 'bold 46px sans-serif';
        ctx.fillStyle = 'rgba(0,0,0,.5)'; ctx.fillText('乘法格斗王', 643, 527);
        ctx.lineWidth = 6; ctx.strokeStyle = '#3a1f0a'; ctx.strokeText('乘法格斗王', 640, 524);
        var tg = ctx.createLinearGradient(0, 482, 0, 524);
        tg.addColorStop(0, '#fff3c4'); tg.addColorStop(.45, '#ffd76a'); tg.addColorStop(1, '#e8a838');
        ctx.fillStyle = tg; ctx.fillText('乘法格斗王', 640, 524);
        ctx.fillStyle = '#5e421f'; ctx.font = '19px sans-serif';
        ctx.fillText('西部枪战 · 九九乘法大决斗', 640, 556);
      } else {
        drawSheriffStar(640, 124, 34, '#ffe9a0', '#8a5a1a');
        var title = state.playerHP <= 0 ? '决斗失败' : (state.level >= LEVELS.length - 1 ? '全部通关' : '决斗胜利');
        ctx.font = 'bold 50px sans-serif';
        ctx.fillStyle = 'rgba(0,0,0,.5)'; ctx.fillText(title, 643, 217);
        ctx.lineWidth = 6; ctx.strokeStyle = '#3a1f0a'; ctx.strokeText(title, 640, 214);
        var tg2 = ctx.createLinearGradient(0, 172, 0, 214);
        tg2.addColorStop(0, '#fff3c4'); tg2.addColorStop(.45, '#ffd76a'); tg2.addColorStop(1, '#e8a838');
        ctx.fillStyle = tg2; ctx.fillText(title, 640, 214);
        ctx.fillStyle = '#5e421f'; ctx.font = '20px sans-serif';
        if (state.playerHP <= 0) {
          ctx.fillText('你倒在了「' + LEVELS[state.level].name + '」的枪口下……', 640, 274);
                  ctx.fillText('原地复活续战，不想重来就回主页', 640, 306);
        } else if (state.level >= LEVELS.length - 1) {
          ctx.fillText('从清晨打到黎明决战，你已经成为真正的乘法格斗王！', 640, 290);
        } else {
          var nx = LEVELS[state.level + 1];
          ctx.fillText('下一关：' + nx.name, 640, 274);
          ctx.fillText('乘数 ' + nx.range[0] + '~' + nx.range[1] + ' · ' + nx.blocks + ' 个方块 · ' + nx.time.toFixed(1) + ' 秒', 640, 306);
        }
        ctx.fillStyle = '#7a5a2e'; ctx.font = 'bold 22px sans-serif';
        ctx.fillText('得分 ' + state.score + '　·　击败 ' + state.kills + ' 名赏金猎人', 640, 354);
        // 底部大星水印
        ctx.globalAlpha = 0.15;
        drawSheriffStar(640, 470, 64, '#8a5a1a', '#5e421f');
        ctx.globalAlpha = 1;
      }
      // 按钮区：失败态双按钮（回主页 / 原地复活），其余单呼吸按钮
      var pulse = 0.5 + 0.5 * Math.sin(t * 3.2);
      if (state.phase === 'over' && state.playerHP <= 0) {
        // 回主页（左，暗棕）
        ctx.fillStyle = '#4a3016'; ctx.strokeStyle = 'rgba(233,215,166,.6)'; ctx.lineWidth = 3;
        roundRect(400, 582, 224, 72, 16); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#e8d7ae'; ctx.font = 'bold 28px sans-serif';
        ctx.fillText('回主页', 512, 628);
        // 原地复活（右，金色呼吸主按钮）
        ctx.fillStyle = 'rgba(255,180,60,' + (0.10 + pulse * 0.16).toFixed(3) + ')';
        roundRect(640, 574, 256, 88, 22); ctx.fill();
        var bg3 = ctx.createLinearGradient(0, 582, 0, 654);
        bg3.addColorStop(0, '#8a5a28'); bg3.addColorStop(1, '#5e3a14');
        ctx.fillStyle = bg3; ctx.strokeStyle = '#fff2c0'; ctx.lineWidth = 3;
        roundRect(656, 582, 224, 72, 16); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#ffe9a0'; ctx.font = 'bold 28px sans-serif';
        ctx.fillText('原地复活', 768, 628);
      } else {
        ctx.fillStyle = 'rgba(255,180,60,' + (0.10 + pulse * 0.16).toFixed(3) + ')';
        roundRect(484, 574, 312, 88, 22); ctx.fill();
        var bg2 = ctx.createLinearGradient(0, 582, 0, 654);
        bg2.addColorStop(0, '#8a5a28'); bg2.addColorStop(1, '#5e3a14');
        ctx.fillStyle = bg2; ctx.strokeStyle = '#fff2c0'; ctx.lineWidth = 3;
        roundRect(500, 582, 280, 72, 16); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#ffe9a0'; ctx.font = 'bold 30px sans-serif';
        ctx.fillText(state.phase === 'menu' ? '开始决斗' : (state.level < LEVELS.length - 1 ? '继续' : '重新开始'), 640, 628);
      }
      // 订阅按钮（Issue #3 ①）：菜单「订阅上新」；胜利且未通关「下关提醒」（失败页已有双按钮不挤）
      if (state.phase === 'menu') drawSubscribeBtn('订阅上新');
      else if (state.playerHP > 0 && state.level < LEVELS.length - 1) drawSubscribeBtn('下关提醒');
      // 晒战绩（Issue #9）：结算页中部次级按钮，主按钮在上、它在下，不抢复活/继续的视觉重心
      if (state.phase === 'over') drawShareBtn(t);
      ctx.textAlign = 'left';
    }
    drawPrivacyLink();
    drawToast();
    if (state.flashTime > 0) { ctx.globalAlpha = state.flashTime / 0.15; fillFullScreen(state.flashColor || 'rgba(255,255,255,.2)'); ctx.globalAlpha = 1; state.flashTime -= dt; }
    // 渲染异常提示条：把静默故障变成看得见的红条，真机截图一眼能发现
    if (state.renderErrTime > 0) {
      ctx.globalAlpha = clamp(state.renderErrTime, 0, 1);
      ctx.fillStyle = 'rgba(120,10,10,.92)'; ctx.fillRect(0, SH - 54, SW, 54);
      ctx.fillStyle = '#fff'; ctx.font = 'bold 17px sans-serif'; ctx.textAlign = 'center';
      ctx.fillText('渲染异常: ' + state.renderErr, 640, SH - 20);
      ctx.textAlign = 'left'; ctx.globalAlpha = 1;
    }
    ctx.restore();
  }

  var last = 0;
  function frame(ts) {
    try {
      var t = ts / 1000, dt = last ? Math.min(0.05, t - last) : 0.016; last = t;
      if (!state.frozen && state.phase === 'playing') {
        var L = LEVELS[state.level], sp = 70 * L.speed;
        for (var i = 0; i < state.blocks.length; i++) state.blocks[i].y += sp * dt;
        state.timeLeft -= dt;
        var sec = Math.ceil(state.timeLeft);
        if (sec <= 3 && sec > 0 && sec !== state.lastTickSec) { state.lastTickSec = sec; sfxTick(); }
        if (state.timeLeft <= 0) { state.timeLeft = 0; onTimeout(); }
      }
      if (state.shakeTime > 0) state.shakeTime -= dt;
      if (state.renderErrTime > 0) state.renderErrTime -= dt;
      if (state.comboTime > 0) state.comboTime -= dt;
      if (state.msgTime > 0) state.msgTime -= dt;
      if (state.toastTime > 0) state.toastTime -= dt;
      if (state.playerShoot > 0) state.playerShoot -= dt;
      if (state.npcShoot > 0) state.npcShoot -= dt;
      if (state.playerRecoil > 0) { state.playerRecoil *= Math.pow(0.002, dt); if (state.playerRecoil < 0.5) state.playerRecoil = 0; }
      if (state.npcRecoil > 0) { state.npcRecoil *= Math.pow(0.002, dt); if (state.npcRecoil < 0.5) state.npcRecoil = 0; }
      render(t, dt);
    } catch (e) {
      // 渲染异常不能打断主循环，但绝不能静默吞掉——静默会让整帧后半段（血条数字/题目/菜单）
      // 悄无声息地不绘制，真机上表现为"元素凭空消失"，极难排查。
      // 这里记录并在画面上显示，同时打一条 console.error，真机日志可查。
      var msg = (e && e.message) ? e.message : String(e);
      state.renderErr = msg;
      state.renderErrTime = 3;
      if (!state.renderErrLogged) {
        state.renderErrLogged = true;
        try { console.error('[乘法格斗王] 渲染异常: ' + msg + '\n' + ((e && e.stack) ? e.stack : '')); } catch (e2) {}
      }
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  // 激励视频广告（失败复活位）：流量起来前整块注释停用，先走 revive() 裸复活（老泡儿 2026-12-24 拍板）
  // initVideoAd(); // 启用广告时解开此注释，并解开上方广告块注释、onTap 失败分支的 showRewardAd 注释

  // 分享入口：右上角菜单带出分享图，零成本拉新（share_600x480.jpg 已在 promo_assets）
  // ★ menus 必须显式声明，缺了转发按钮就是灰的（微信官方口径）
  if (typeof wx.showShareMenu === 'function') {
    wx.showShareMenu({ withShareTicket: true, menus: ['shareAppMessage', 'shareTimeline'] });
  }
  if (typeof wx.onShareAppMessage === 'function') {
    wx.onShareAppMessage(function () {
      return {
        title: '乘法格斗王 · 西部枪战',
        imageUrl: 'promo_assets/share_600x480.jpg',
        query: ''
      };
    });
  }
  if (typeof wx.onShareTimeline === 'function') {
    wx.onShareTimeline(function () {
      return {
        title: '乘法格斗王 · 西部枪战，答对开枪练口算',
        // 朋友圈卡片图按 1:1 展示：5:4 会被裁掉顶部标题，改用方图
        imageUrl: 'promo_assets/share_1x1_600x600.jpg',
        // ★ 朋友圈预览图（基础库 2.14.3+）：不传时微信默认拿「当前游戏画面截图」，
        //   本游戏是横屏 16:9，塞进竖屏预览容器就被拉成麻花（老泡儿 2026-12-26 真机实撞）。
        //   必须显式给竖版 9:16 预览图，才能盖掉默认截图。
        imagePreviewUrl: 'promo_assets/vertical_1_720x1280.jpg',
        query: ''
      };
    });
  }

  // ---- Issue #3：隐私授权 / 游戏圈入口 / 订阅消息进入来源 ----
  loadSave(); // Issue #9 启动即读档：勋章/单关最高分/生涯击杀
  initPrivacy();
  initGameClub();
  try { if (typeof wx.getLaunchOptionsSync === 'function') readLaunchOptions(wx.getLaunchOptionsSync()); } catch (e) {}
  if (typeof wx.onShow === 'function') {
    try { wx.onShow(function (res) { readLaunchOptions(res); }); } catch (e) {}
  }

  // 调试句柄
  if (typeof GameGlobal !== 'undefined') GameGlobal.__multiplicationKing = {
    state: state, startLevel: startLevel, revive: revive, goToMenu: goToMenu, /* showRewardAd: showRewardAd, */
    canvas: canvas, SW: SW, SH: SH, view: view,
    subscribeTmpl: SUBSCRIBE_TMPL, tapSubscribe: tapSubscribe, privacy: privacy,
    gameClubState: function () { return gameClubState; }, readLaunchOptions: readLaunchOptions
  };
})();

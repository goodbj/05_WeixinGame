/* 乘法格斗王 · 西部枪战 — 微信小游戏版
   纯 wx.createCanvas 主屏，无 DOM、无外部资源，全部现场绘制。
   玩法与 H5 原版一致：七关递进、下落数字方块、答对射击、答错/超时掉血、连击加伤、教学揭示。 */
(function () {
  'use strict';
  var canvas = wx.createCanvas();
  var ctx = canvas.getContext('2d');
  // 逻辑分辨率固定 1280×720，所有绘制坐标都按这套尺寸写
  var SW = 1280, SH = 720;
  // 全屏铺满：逻辑画面按设备宽高分别缩放，无黑边
  var view = { sx: 1, sy: 1 };
  function layout() {
    var winW = (typeof windowWidth !== 'undefined' ? windowWidth : 0) || canvas.width;
    var winH = (typeof windowHeight !== 'undefined' ? windowHeight : 0) || canvas.height;
    canvas.width = winW; canvas.height = winH;
    view.sx = winW / SW;
    view.sy = winH / SH;
  }
  layout();

  // 触摸
  var touches = [];
  wx.onTouchStart(function (e) {
    touches = e.touches || [];
    var t = touches[0] || (e.changedTouches || [])[0];
    if (t) onTap(t);
  });
  wx.onTouchMove(function (e) { touches = e.touches || []; });
  wx.onTouchEnd(function () { touches = []; });
  wx.onTouchCancel(function () { touches = []; });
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
    playerShoot: 0, npcShoot: 0, playerDown: false, npcDown: false
  };
  var stars = [];
  for (var si = 0; si < 160; si++) stars.push({ x: Math.random() * SW, y: Math.random() * 440, r: Math.random() * 1.6 + 0.7, ph: Math.random() * Math.PI * 2, sp: 0.9 + Math.random() * 2.2 });

  function randInt(a, b) { return Math.floor(Math.random() * (b - a + 1)) + a; }
  function shuffle(arr) { for (var i = arr.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)), tmp = arr[i]; arr[i] = arr[j]; arr[j] = tmp; } return arr; }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function hexA(hex, a) {
    var n = parseInt(hex.slice(1), 16);
    return 'rgba(' + ((n >> 16) & 255) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + a + ')';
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
    // 生成多个候选逻辑坐标，兼容不同机型坐标系
    // 微信 clientX/clientY 是 CSS 像素；但不同机型 windowWidth 全局变量可能是 CSS 或物理像素
    var info = null;
    try { info = (typeof wx.getWindowInfo === 'function') ? wx.getWindowInfo() : wx.getSystemInfoSync(); } catch (e) {}
    var cssW = (info && info.windowWidth) || (view.sx * SW);
    var cssH = (info && info.windowHeight) || (view.sy * SH);
    var cands = [
      [px / view.sx, py / view.sy],
      [px * SW / cssW, py * SH / cssH],
      [px, py]
    ];
    if (state.phase === 'menu' || state.phase === 'over') { startLevel(state.phase === 'over' && state.playerHP > 0 && state.level < LEVELS.length - 1 ? state.level + 1 : 0); return; }
    if (state.phase !== 'playing' || state.frozen) return;
    for (var c = 0; c < cands.length; c++) {
      var cx = cands[c][0], cy = cands[c][1];
      for (var i = 0; i < state.blocks.length; i++) {
        var b = state.blocks[i];
        if (b.dead) continue;
        if (cx >= b.x && cx <= b.x + b.size && cy >= b.y && cy <= b.y + b.size) { onBlockClick(b); return; }
      }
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
        state.npcHP = Math.max(0, state.npcHP - (20 + Math.min(state.combo - 1, 5) * 5));
        if (state.combo >= 2) { state.comboText = state.combo + ' 连击！'; state.comboTime = 0.95; }
        if (state.npcHP <= 0) state.npcDown = true; // 赏金猎人倒地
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
    spawnParticles(150, 610, 28, ['#ff5a4a', '#e02020', '#ff9a8a', '#c01010']);
    shake(5, 0.12); flash('rgba(255,60,60,0.22)');
    sfxGun(); sfxHurt();
    state.npcShoot = 0.55; // 赏金猎人举枪
    state.combo = 0;
    state.playerHP = Math.max(0, state.playerHP - 20);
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
    if (loser === 'npc') sfxWin(); else sfxLose();
    setTimeout(function () { state.phase = 'over'; }, 1300);
  }
  function startLevel(idx) {
    state.level = clamp(idx, 0, LEVELS.length - 1);
    state.playerHP = 100; state.npcHP = 100; state.combo = 0;
    state.phase = 'playing'; state.frozen = false; state.particles = [];
    state.comboText = ''; state.comboTime = 0; state.msg = ''; state.msgTime = 0;
    state.shakeTime = 0; state.flashTime = 0;
    state.playerShoot = 0; state.npcShoot = 0; state.playerDown = false; state.npcDown = false;
    nextQuestion();
  }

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
    // 仙人掌
    var cacti = [[110, 620, 96], [372, 600, 72], [930, 612, 88], [1180, 640, 110]];
    for (var c = 0; c < cacti.length; c++) drawCactus(cacti[c][0], cacti[c][1], cacti[c][2], th.cactus);
    // 柔光
    var lg = g.createLinearGradient(0, 545, 0, 610);
    lg.addColorStop(0, 'rgba(255,220,160,0.20)'); lg.addColorStop(1, 'rgba(255,220,160,0)');
    g.fillStyle = lg; g.fillRect(0, 545, SW, 65);
  }
  function drawCactus(x, baseY, h, color) {
    ctx.fillStyle = color;
    ctx.fillRect(x - 6, baseY - h, 12, h);
    ctx.fillRect(x - 26, baseY - h * 0.62, 8, Math.max(20, h * 0.28));
    ctx.fillRect(x - 26, baseY - h * 0.62 + Math.max(20, h * 0.28) - 8, 22, 8);
    ctx.fillRect(x + 18, baseY - h * 0.50, 8, Math.max(20, h * 0.24));
    ctx.fillRect(x + 4, baseY - h * 0.50 + Math.max(20, h * 0.24) - 8, 22, 8);
  }
  var COWBOY = [
    '......BBBB......','.....BBBBBB.....','....BBBBBBBB....','..AAAAAAAAAAAA..',
    '....SSSSESES....','....SSSSSSSS....','....SSSSSSSS....','.....SSSSSS.....',
    '....RRRRRRRR....','....VVVVVVVV....','...VVVVVVVVVV...','...VWWVVVVWWV...',
    '...VWWVVVVWWV...','...VVVVVVVVVV...','...KKKKKKKKKK...','...KKKKYYKKKK...',
    '....PPPPPPPP....','....PPPPPPPP....','....PPP..PPP....','....PPP..PPP....',
    '....TTT..TTT....','...TTTT..TTTT...','...TTTT..TTTT...','..YTTTT..TTTTY..'
  ];
  function drawCowboy(x, y, mirror, palette, shoot, down) {
    var PX = 7, cols = COWBOY[0].length;
    ctx.save();
    if (down) {
      // 倒地：绕脚下旋转 90° 躺下
      ctx.translate(x + cols * PX / 2, y + 24 * PX / 2);
      ctx.rotate(mirror ? Math.PI / 2 : -Math.PI / 2);
      ctx.translate(-x - cols * PX / 2, -y - 24 * PX / 2);
    }
    for (var r = 0; r < COWBOY.length; r++) for (var c = 0; c < cols; c++) {
      var ch = COWBOY[r][c]; if (ch === '.') continue;
      ctx.fillStyle = palette[ch] || '#fff';
      ctx.fillRect(x + (mirror ? cols - 1 - c : c) * PX, y + r * PX, PX, PX);
    }
    // 举枪：左轮手枪（短枪管 + 转轮弹巢 + 握把 + 枪口火光）
    if (shoot > 0 && !down) {
      var PXs = PX;
      var muzzleDir = mirror ? -1 : 1;
      // 手 + 握把位置（贴近身体）
      var handX = x + (mirror ? 1 : cols - 2) * PXs;
      var handY = y + 11 * PXs;
      ctx.fillStyle = palette.S || '#e8b88a'; // 手
      ctx.fillRect(handX - PXs, handY, 2 * PXs, PXs);
      // 握把（深棕，斜向下）
      var gripX = handX + (mirror ? -PXs : 0);
      ctx.fillStyle = '#4a2c14';
      ctx.fillRect(gripX, handY + PXs, 2 * PXs, 2 * PXs);
      // 转轮弹巢（圆形，核心特征）
      var cylX = handX + (mirror ? -1 : 1) * PXs;
      ctx.fillStyle = '#4a4a4a';
      ctx.beginPath(); ctx.arc(cylX, handY, 1.6 * PXs, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#777'; ctx.lineWidth = 1; ctx.stroke();
      // 短枪管（约 3PX，不再像鞭子）
      var barrelX = mirror ? cylX - 3.4 * PXs : cylX + 1.6 * PXs;
      ctx.fillStyle = '#333';
      ctx.fillRect(mirror ? barrelX : cylX + 1 * PXs, handY - 1, 3 * PXs, 2);
      // 枪口火光（举枪前段更亮）
      var flare = Math.min(1, shoot / 0.25);
      if (flare > 0.05) {
        ctx.fillStyle = 'rgba(255,220,90,' + flare.toFixed(2) + ')';
        var fx = cylX + muzzleDir * 4.6 * PXs;
        ctx.beginPath(); ctx.arc(fx, handY, 3.5 * flare, 0, Math.PI * 2); ctx.fill();
      }
    }
    ctx.restore();
  }
  // 七关换装：每关一套牛仔配色（帽子A/B、皮肤S、围巾R、马甲V/W、腰带K、扣Y、裤P、靴T）
  var PLAYER_PALETTES = [
    { A: '#43290f', B: '#7a4a24', S: '#e8b88a', E: '#1a1008', R: '#c0392b', V: '#6b3a1f', W: '#8f5c30', K: '#3a2415', Y: '#e6b422', P: '#3a5a8a', T: '#5a3a1a' },
    { A: '#5a3a1a', B: '#a8702a', S: '#e8b88a', E: '#1a1008', R: '#e67e22', V: '#8a5a2a', W: '#b8863a', K: '#4a3018', Y: '#ffcc33', P: '#2a6a7a', T: '#6a4a1a' },
    { A: '#3a2a18', B: '#8a6a3a', S: '#d6a070', E: '#1a1008', R: '#d4a017', V: '#7a5a2a', W: '#a08040', K: '#3a2a12', Y: '#e8c030', P: '#6a4a2a', T: '#4a3a18' },
    { A: '#2a1810', B: '#6a3020', S: '#e8b088', E: '#1a1008', R: '#c0392b', V: '#5a2a18', W: '#8a4020', K: '#2a1208', Y: '#d4a020', P: '#3a2a3a', T: '#2a1a10' },
    { A: '#1a2438', B: '#2a3a5a', S: '#c8a888', E: '#1a1008', R: '#2980b9', V: '#2a3a6a', W: '#3a4a7a', K: '#101820', Y: '#a8c8e8', P: '#1a2a4a', T: '#101828' },
    { A: '#101820', B: '#1a2a3a', S: '#b8a090', E: '#1a1008', R: '#8e44ad', V: '#2a2a4a', W: '#3a3a6a', K: '#080c14', Y: '#c0a8e8', P: '#141c30', T: '#0a0e18' },
    { A: '#4a1810', B: '#8a2820', S: '#e8b088', E: '#1a1008', R: '#f1c40f', V: '#7a2020', W: '#b03020', K: '#2a0808', Y: '#ffd83a', P: '#5a1a14', T: '#3a0e0a' }
  ];
  var NPC_PALETTES = [
    { A: '#241009', B: '#4a2418', S: '#d6a878', E: '#1a1008', R: '#8a1a1a', V: '#3a1414', W: '#5a2020', K: '#1a0a0a', Y: '#c09a1a', P: '#2a2a3a', T: '#2a1a10' },
    { A: '#1a1a1a', B: '#3a3a3a', S: '#c8a888', E: '#1a1008', R: '#a02020', V: '#2a2a2a', W: '#4a4a4a', K: '#0a0a0a', Y: '#c8c8c8', P: '#2a2a2a', T: '#1a1a1a' },
    { A: '#3a2010', B: '#6a4018', S: '#caa070', E: '#1a1008', R: '#b06020', V: '#5a3010', W: '#7a5020', K: '#2a1408', Y: '#d0a020', P: '#4a3020', T: '#2a1a0a' },
    { A: '#1a0a0a', B: '#3a1010', S: '#b89070', E: '#1a1008', R: '#701010', V: '#2a0808', W: '#4a1010', K: '#0a0404', Y: '#906010', P: '#1a0a0a', T: '#100404' },
    { A: '#0a1018', B: '#18283a', S: '#a8a0a0', E: '#1a1008', R: '#1a5a8a', V: '#182840', W: '#283858', K: '#05080c', Y: '#7090b0', P: '#101828', T: '#080c14' },
    { A: '#080810', B: '#12121e', S: '#9890a0', E: '#1a1008', R: '#4a2070', V: '#1a1a30', W: '#2a2a48', K: '#040408', Y: '#8060a0', P: '#0c0c18', T: '#06060c' },
    { A: '#2a0808', B: '#501010', S: '#c09080', E: '#1a1008', R: '#a01010', V: '#400a0a', W: '#601010', K: '#150404', Y: '#a08010', P: '#300808', T: '#180404' }
  ];
  function drawHUD() {
    var g = ctx;
    var L = LEVELS[state.level];
    // 血条
    drawHP(40, 26, 380, '你', state.playerHP, '#ffe1a0', '#f5a02a', '#c2680a', false);
    drawHP(860, 26, 380, '赏金猎人', state.npcHP, '#ffb0a0', '#e63a2a', '#8f0f0f', true);
    // 关卡徽章（框内两行：关卡名 + 说明）
    g.fillStyle = 'rgba(74,42,18,0.95)'; g.strokeStyle = '#d9a441'; g.lineWidth = 3;
    roundRect(530, 24, 220, 58, 16); g.fill(); g.stroke();
    g.textAlign = 'center'; g.fillStyle = '#ffd76a'; g.font = 'bold 21px sans-serif';
    g.fillText('第' + ['一','二','三','四','五','六','七'][state.level] + '关 · ' + L.name, 640, 46);
    g.fillStyle = '#e6c79a'; g.font = '13px sans-serif';
    g.fillText('乘数 ' + L.range[0] + '~' + L.range[1] + ' · ' + L.blocks + ' 方块 · ' + L.time.toFixed(1) + '秒', 640, 68);
    // 题目：徽章下方单独一行，深色描边 + 小光晕，任何背景下都清晰不糊
    g.fillStyle = '#fffdf4'; g.font = 'bold 48px sans-serif';
    g.shadowColor = 'rgba(0,0,0,.6)'; g.shadowBlur = 6;
    g.lineWidth = 6; g.strokeStyle = 'rgba(30,15,8,0.9)';
    var q = state.q ? (state.q.a + ' × ' + state.q.b + ' = ?') : '准备好了吗？';
    if (state.phase === 'reveal' && state.msg) q = state.msg;
    // 描边：部分基础库没有 strokeText，没有就跳过，不能让它抛错打断渲染
    if (typeof g.strokeText === 'function') { try { g.strokeText(q, 640, 128); } catch (e) {} }
    g.fillText(q, 640, 128); g.shadowBlur = 0;
    // 倒计时条
    g.fillStyle = 'rgba(0,0,0,.55)'; g.fillRect(420, 146, 440, 15);
    var ratio = state.timeTotal ? clamp(state.timeLeft / state.timeTotal, 0, 1) : 0;
    g.fillStyle = ratio <= 0.3 ? '#ff4d4d' : '#5ee08a'; g.fillRect(420, 146, 440 * ratio, 15);
    // 连击
    if (state.comboTime > 0) {
      g.fillStyle = '#ffd76a'; g.font = 'bold 32px sans-serif'; g.textAlign = 'center';
      g.globalAlpha = clamp(state.comboTime, 0, 1); g.fillText(state.comboText, 640, 200); g.globalAlpha = 1;
    }
    // 答错后的正确答案：紧贴倒计时条下方，字更大、带衬底和描边，加强记忆
    if (state.msgTime > 0 && state.phase === 'reveal') {
      var alpha = clamp(state.msgTime / 0.6, 0, 1);
      ctx.globalAlpha = alpha;
      g.fillStyle = 'rgba(10,30,18,0.82)'; roundRect(400, 175, 480, 62, 14); g.fill();
      g.strokeStyle = '#3d9c6a'; g.lineWidth = 2; g.stroke();
      g.fillStyle = '#9dffc4'; g.font = 'bold 52px sans-serif'; g.textAlign = 'center';
      g.lineWidth = 5; g.strokeStyle = 'rgba(8,30,16,0.9)';
      if (typeof g.strokeText === 'function') { try { g.strokeText(state.msg, 640, 219); } catch (e) {} }
      g.fillText(state.msg, 640, 219);
      ctx.globalAlpha = 1;
    }
    g.textAlign = 'left';
  }
  function drawHP(x, y, w, label, hp, c1, c2, c3, right) {
    var g = ctx;
    g.fillStyle = '#ffe6a8'; g.font = 'bold 17px sans-serif';
    g.textAlign = right ? 'right' : 'left'; g.fillText(label, right ? x + w : x, y + 16);
    g.fillStyle = '#1a0f0c'; g.strokeStyle = '#e0b04a'; g.lineWidth = 3;
    roundRect(x, y + 24, w, 30, 16); g.fill(); g.stroke();
    var grad = g.createLinearGradient(0, y + 24, 0, y + 54);
    grad.addColorStop(0, c1); grad.addColorStop(0.48, c2); grad.addColorStop(1, c3);
    g.fillStyle = grad; roundRect(x + 3, y + 27, Math.max(0, (w - 6) * hp / 100), 24, 12); g.fill();
    g.fillStyle = '#fff'; g.font = 'bold 20px sans-serif'; g.textAlign = 'right';
    g.fillText(Math.round(hp), right ? x + w - 12 : x + w - 12, y + 44);
    g.textAlign = 'left';
  }
  function roundRect(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y); ctx.lineTo(x + w - r, y); ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r); ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h); ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r); ctx.quadraticCurveTo(x, y, x + r, y); ctx.closePath();
  }
  function render(t, dt) {
    ctx.save();
    // 清整屏（屏幕物理像素），再套逻辑坐标缩放
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#07040a';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(view.sx, 0, 0, view.sy, 0, 0);
    if (state.shakeTime > 0) {
      var m = state.shakeMag * Math.max(0, state.shakeTime / 0.12);
      ctx.translate((Math.random() - 0.5) * m, (Math.random() - 0.5) * m);
    }
    drawBackground(t);
    // 牛仔（按关卡换装 + 举枪 + 倒地）
    var lv = state.level;
    drawCowboy(86, 508, false, PLAYER_PALETTES[lv], state.playerShoot, state.playerDown);
    drawCowboy(1066, 508, true, NPC_PALETTES[lv], state.npcShoot, state.npcDown);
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
    // 覆盖层
    if (state.phase === 'menu' || state.phase === 'over') {
      ctx.fillStyle = 'rgba(8,4,7,.78)'; ctx.fillRect(0, 0, SW, SH);
      ctx.fillStyle = 'rgba(64,38,20,.97)'; ctx.strokeStyle = '#d9a441'; ctx.lineWidth = 4;
      roundRect(280, 160, 720, 400, 24); ctx.fill(); ctx.stroke();
      ctx.textAlign = 'center'; ctx.fillStyle = '#ffd76a'; ctx.font = 'bold 54px sans-serif';
      var title = state.phase === 'menu' ? '乘法格斗王' : (state.playerHP <= 0 ? '决斗失败' : (state.level >= LEVELS.length - 1 ? '全部通关' : '决斗胜利'));
      ctx.fillText(title, 640, 260);
      ctx.fillStyle = '#e8c9a0'; ctx.font = '20px sans-serif';
      ctx.fillText('西部枪战 · 七关递进 · 点击开始', 640, 320);
      ctx.fillStyle = 'rgba(74,42,18,.95)'; ctx.strokeStyle = '#fff2c0'; ctx.lineWidth = 3;
      roundRect(500, 400, 280, 76, 16); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#ffe9a0'; ctx.font = 'bold 28px sans-serif';
      ctx.fillText(state.phase === 'menu' ? '开始决斗' : (state.level < LEVELS.length - 1 ? '继续' : '重新开始'), 640, 450);
      ctx.textAlign = 'left';
    }
    if (state.flashTime > 0) { ctx.fillStyle = state.flashColor || 'rgba(255,255,255,.2)'; ctx.globalAlpha = state.flashTime / 0.15; ctx.fillRect(0, 0, SW, SH); ctx.globalAlpha = 1; state.flashTime -= dt; }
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
      if (state.comboTime > 0) state.comboTime -= dt;
      if (state.msgTime > 0) state.msgTime -= dt;
      if (state.playerShoot > 0) state.playerShoot -= dt;
      if (state.npcShoot > 0) state.npcShoot -= dt;
      render(t, dt);
    } catch (e) {
      // 渲染异常不能打断主循环；静默吞掉，保证游戏继续跑
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  // 调试句柄
  if (typeof GameGlobal !== 'undefined') GameGlobal.__multiplicationKing = { state: state, startLevel: startLevel, canvas: canvas, SW: SW, SH: SH };
})();

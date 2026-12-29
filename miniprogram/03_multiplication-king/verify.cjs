const fs = require('fs');
const path = require('path');
const file = path.join(__dirname, 'game.js');
let raf = null;
const canvas = { width: 1280, height: 720, getContext: () => ctx };
global.windowWidth = Number(process.env.WW || 1280);
global.windowHeight = Number(process.env.WH || 720);
// 清晰度修复（2026-12-30）：模拟手机屏 DPR（默认 3，如 iPhone 390×844@3x）；DPR=1 可复现旧行为
const DPR = Number(process.env.DPR || 3);
const noop = () => {};

// ★ 真机仿真模式（默认开）：微信小游戏真机没有全局 performance，只有 Date.now。
//   历史上 game.js 裸调 performance.now() 抛 ReferenceError，被渲染循环的 catch 静默吞掉，
//   导致血条数字之后的全部 HUD 元素（关卡徽章/题目/倒计时/菜单）在真机上凭空消失，
//   而本脚本在 Node 下有全局 performance，一直测不出来 —— 必须默认按真机环境跑。
const REAL_DEVICE = process.env.REAL_DEVICE !== '0';
if (REAL_DEVICE) {
  delete global.performance;
}

// 记录绘制出来的文字及其对齐方式，用于断言 HUD 元素真的画上了、且没偏位
const TEXTS = [];
const DRAWN = []; // { text, align, x, y }
const noop2 = () => {};
function makeCtx(sink) {
  const back = { textAlign: 'left' };
  return new Proxy(back, {
    get(t, k) {
      if (k === 'createLinearGradient' || k === 'createRadialGradient') return () => ({ addColorStop: noop });
      if (k === 'measureText') return () => ({ width: 10 });
      if (k === 'fillText') return (str, x, y) => {
        TEXTS.push(String(str));
        if (sink) sink.push(String(str));
        DRAWN.push({ text: String(str), align: t.textAlign, x, y });
      };
      if (k === 'strokeText') return (str) => { TEXTS.push('S:' + String(str)); };
      if (k === 'save') return () => { t._alignStack = t._alignStack || []; t._alignStack.push(t.textAlign); };
      if (k === 'restore') return () => { if (t._alignStack && t._alignStack.length) t.textAlign = t._alignStack.pop(); };
      if (typeof k === 'string' && /^(stroke|begin|move|line|quadratic|close|arc|translate|rotate|clear|rect|round)/i.test(k)) return noop2;
      return t[k] !== undefined ? t[k] : noop2;
    },
    set(t, k, v) { t[k] = v; return true; }
  });
}
const ctx = makeCtx(null);
// 战绩海报画在离屏 canvas 上（wx.createCanvas 第二次调用），单独录一份文字用于断言
const POSTER_TEXTS = [];
const POSTER_CTX = makeCtx(POSTER_TEXTS);
// 录下童声口诀用的 InnerAudioContext：src 设成什么、play() 真调没调
const AUDIO = [];   // 所有被设置过的 src
const PLAYED = [];  // 真正 play() 过的 src
const makeAudio = () => {
  const o = { _src: '', play() { PLAYED.push(o._src); }, stop() {}, pause() {}, destroy() {},
    onError() {}, onCanplay() {}, onEnded() {}, onPlay() {} };
  Object.defineProperty(o, 'src', {
    get() { return o._src; },
    set(v) { o._src = v; AUDIO.push(v); }
  });
  return o;
};
global.GameGlobal = {};
// ---- Issue #3 仿真桩：订阅消息 / 游戏圈 / 隐私授权 / 启动参数 ----
const SUBSCRIBE_CALLS = [];
const PRIVACY = { getCalls: 0, requireCalls: 0, openCalls: 0, mode: 'fail' };
const GAMECLUB = { calls: [], shown: false, hidden: false };
let onShowCb = null;
// ---- Issue #9 仿真桩：本地存储 / 海报截图 / 命令式分享 ----
const STORAGE = {};
const TEMPFILE_CALLS = [];
const SHARE_APP_CALLS = [];
let canvasCalls = 0;
global.wx = {
  // 真机行为：第一次 createCanvas 返回主屏，之后每次返回一块新的离屏画布
  createCanvas: () => {
    canvasCalls++;
    if (canvasCalls === 1) return canvas;
    return { width: 300, height: 150, getContext: () => POSTER_CTX };
  },
  getStorageSync: (k) => (Object.prototype.hasOwnProperty.call(STORAGE, k) ? STORAGE[k] : ''),
  setStorageSync: (k, v) => { STORAGE[k] = JSON.parse(JSON.stringify(v)); },
  canvasToTempFilePath: (opts) => {
    TEMPFILE_CALLS.push(opts);
    if (opts && opts.success) opts.success({ tempFilePath: 'wxfile://tmp/mk_poster.png' });
  },
  shareAppMessage: (opts) => { SHARE_APP_CALLS.push(opts); },
  onTouchStart: (cb) => { global.__touchStart = cb; },
  // 真机 getWindowInfo：windowWidth/Height 是 CSS 像素，pixelRatio 是屏幕 DPR
  getWindowInfo: () => ({ windowWidth: global.windowWidth, windowHeight: global.windowHeight, pixelRatio: DPR }),
  // 订阅申请只能在 touchend 同步栈里调，桩要真派发 touchend 才测得到
  onTouchEnd: (cb) => { global.__touchEnd = cb; },
  onTouchCancel: (cb) => { global.__touchCancel = cb; },
  onTouchMove: noop,
  createWebAudioContext: undefined,
  createInnerAudioContext: makeAudio,
  showShareMenu: noop,
  onShareAppMessage: (cb) => { global.__shareAppMessage = cb; },
  onShareTimeline: (cb) => { global.__shareTimeline = cb; },
  // ① 订阅消息：记录调用并回 accept（第一条模板同意，其余拒绝）
  requestSubscribeMessage: (opts) => {
    SUBSCRIBE_CALLS.push(opts);
    const res = { errMsg: 'requestSubscribeMessage:ok' };
    (opts.tmplIds || []).forEach((id, i) => { res[id] = i === 0 ? 'accept' : 'reject'; });
    if (opts.success) opts.success(res);
  },
  // ③ 隐私：默认需要授权；requirePrivacyAuthorize 默认按「拒绝」走，验证不拦截玩法
  getPrivacySetting: (opts) => {
    PRIVACY.getCalls++;
    if (opts.success) opts.success({ needAuthorization: true, privacyContractName: '《乘法格斗王隐私保护指引》' });
  },
  requirePrivacyAuthorize: (opts) => {
    PRIVACY.requireCalls++;
    if (PRIVACY.mode === 'agree') { if (opts.success) opts.success({}); }
    else if (opts.fail) opts.fail({ errMsg: 'requirePrivacyAuthorize:fail privacy permission is not authorized' });
  },
  openPrivacyContract: (opts) => { PRIVACY.openCalls++; if (opts.success) opts.success({}); },
  // ② 游戏圈：原生悬浮按钮
  createGameClubButton: (opts) => {
    GAMECLUB.calls.push(opts);
    return { show() { GAMECLUB.shown = true; }, hide() { GAMECLUB.hidden = true; }, destroy() {},
      onError(cb) { GAMECLUB.onError = cb; }, onTap(cb) { GAMECLUB.onTap = cb; }, offTap() {} };
  },
  // 启动参数：初始从订阅消息（scene 1014）进入
  getLaunchOptionsSync: () => ({ scene: 1014, query: { from: 'subscribe' } }),
  onShow: (cb) => { onShowCb = cb; }
};
global.requestAnimationFrame = (cb) => { raf = cb; return 1; };
global.setTimeout = (fn) => { fn(); return 0; };
try {
  // 用 vm.runInThisContext 按脚本作用域执行 game.js（不用直接 eval）：加固版 game.js 会在顶层声明
  // 混淆器注入的 var a,b,c... 辅助变量，直接 eval 会漏进本模块作用域，和下面的 const b 撞名报
  // 「Identifier 'b' has already been declared」；独立脚本作用域与微信运行时一致，明文/加固版通吃。
  require('vm').runInThisContext(fs.readFileSync(file, 'utf8'), { filename: file });
  let t = 0;
  const dbg = global.GameGlobal.__multiplicationKing;
  // ---- Issue #3 启动断言：scene 1014 进入来源 / 隐私设置 / 游戏圈按钮（都在 eval 时同步完成）----
  const launchFromSub = dbg.state.launchScene === 1014 && dbg.state.fromSubscribe === true && /订阅消息/.test(dbg.state.toast || '');
  const privacyInitOK = PRIVACY.getCalls === 1 && dbg.privacy.supported === true && dbg.privacy.needAuthorization === true &&
    /隐私保护指引/.test(dbg.privacy.contractName);
  const gc0 = GAMECLUB.calls[0];
  // 游戏圈按钮跟内容层走（2026-12-30 修：原来两轴各自缩放，18:9/20:9 屏会把按钮甩到屏幕左边中间压摄像头）
  const gcPw = Math.round(global.windowWidth * DPR), gcPh = Math.round(global.windowHeight * DPR);
  const gcS = Math.min(gcPw / 1280, gcPh / 720), gcOx = (gcPw - 1280 * gcS) / 2, gcOy = (gcPh - 720 * gcS) / 2;
  const gcSize = Math.max(36, Math.round(56 * gcS / DPR));
  const gcExp = { left: Math.round((gcOx + 40 * gcS) / DPR), top: Math.round((gcOy + 616 * gcS) / DPR),
    width: gcSize, height: gcSize };
  const gameClubOK = GAMECLUB.calls.length === 1 && !!gc0 && gc0.icon === 'green' && GAMECLUB.shown === true &&
    !!gc0.style && gc0.style.left === gcExp.left && gc0.style.top === gcExp.top &&
    gc0.style.width === gcExp.width && gc0.style.height === gcExp.height;
  for (let i = 0; i < 300; i++) { t += 16; const cb = raf; raf = null; if (cb) cb(t); }
  const st = global.GameGlobal.__multiplicationKing.state;
  const afterStartPhase = st.phase; // 后面会一路打到结算页，这里先快照，免得报告里 afterStart 变成 playing
  var vw = global.windowWidth, vh = global.windowHeight;
  // 清晰度修复（2026-12-30）：画布按物理像素分配（CSS × DPR），内容等比缩放居中：
  //   物理 = ox + s × 逻辑  →  触摸 clientX/Y（CSS 像素）= (ox + s × 逻辑) / DPR
  var pw = Math.round(vw * DPR), ph = Math.round(vh * DPR);
  var cs = Math.min(pw / 1280, ph / 720), cox = (pw - 1280 * cs) / 2, coy = (ph - 720 * cs) / 2;
  var cbg = Math.max(pw / 1280, ph / 720);
  function toClient(lx, ly) { return [(cox + lx * cs) / DPR, (coy + ly * cs) / DPR]; }
  function fireTouch(clientX, clientY) {
    if (global.__touchStart) global.__touchStart({ touches: [{ clientX: clientX, clientY: clientY }] });
    // 真机点一下 = touchstart + touchend；game.js 的订阅申请挂在 touchend 同步栈里
    if (global.__touchEnd) global.__touchEnd({});
  }
  function tapAt(lx, ly) { var c = toClient(lx, ly); fireTouch(c[0], c[1]); }
  // 断言：画布后备缓冲 = CSS × DPR（不再糊）；内容等比居中（不再拉伸）；背景 cover 铺满
  const v = dbg.view;
  const dprOK = canvas.width === pw && canvas.height === ph && v.dpr === DPR;
  const uniformOK = Math.abs(v.s - cs) < 1e-9 && Math.abs(v.ox - cox) < 1e-9 && Math.abs(v.oy - coy) < 1e-9 &&
    Math.abs(v.bgS - cbg) < 1e-9 && Math.abs(v.bgOx - (pw - 1280 * cbg) / 2) < 1e-9 && Math.abs(v.bgOy - (ph - 720 * cbg) / 2) < 1e-9;
  // 场景值 1014 只在订阅消息进入时为真：普通回前台清掉，再次从订阅消息进入又亮起
  onShowCb({ scene: 1001, query: {} });
  const sceneNormal = st.fromSubscribe === false && st.launchScene === 1001;
  onShowCb({ scene: 1014, query: { from: 'subscribe' } });
  const sceneBack = st.fromSubscribe === true && st.launchScene === 1014 && !!st.subscribeEntryQuery;
  // ① 订阅消息：模板没配 → 只提示不调接口；配好 → touchstart 只 arm，touchend 同步栈才发 requestSubscribeMessage
  var realTmpl = dbg.subscribeTmpl.newLevel;
  dbg.subscribeTmpl.newLevel = ''; dbg.subscribeTmpl.event = ''; dbg.subscribeTmpl.stamina = '';
  tapAt(414, 618); // 菜单「订阅上新」按钮
  const subEmptyToast = /暂未开放/.test(st.toast || '') && SUBSCRIBE_CALLS.length === 0;
  // 回填真模板 + 两个占位模板，验证 arm/flush 分栈
  dbg.subscribeTmpl.newLevel = realTmpl;
  dbg.subscribeTmpl.event = 'tmpl_event_demo';
  dbg.subscribeTmpl.stamina = 'tmpl_stamina_demo';
  var subC = toClient(414, 618);
  global.__touchStart({ touches: [{ clientX: subC[0], clientY: subC[1] }] });
  const subNotOnStart = SUBSCRIBE_CALLS.length === 0;
  global.__touchEnd({});
  const subCall = SUBSCRIBE_CALLS[0];
  const subOnEndOK = subNotOnStart && SUBSCRIBE_CALLS.length === 1 && !!subCall && subCall.tmplIds.length === 3 &&
    subCall.tmplIds.indexOf(realTmpl) >= 0;
  const subOK = subOnEndOK && !!st.subscribeLog.menu && st.subscribeLog.menu.accepted === 1 &&
    /订阅成功/.test(st.toast || '');
  // 模板 ID 真回填（不是空串/占位符）：真模板形如 30+ 位 [A-Za-z0-9_-]
  const tmplConfiguredOK = /^[A-Za-z0-9_-]{30,}$/.test(realTmpl);
  dbg.subscribeTmpl.event = ''; dbg.subscribeTmpl.stamina = ''; // 复位，别让后面无关点击顺手弹订阅窗
  var mc = toClient(640, 450), menuX = mc[0], menuY = mc[1];
  // 微信小游戏触摸对象用 clientX/clientY（不是 DOM 的 x/y），这里模拟真机行为
  fireTouch(menuX, menuY);
  for (let i = 0; i < 20; i++) { t += 16; const cb = raf; raf = null; if (cb) cb(t); }
  const st2 = global.GameGlobal.__multiplicationKing.state;
  // ③ 隐私：开局点击触发官方授权弹窗；上面桩按「拒绝」返回，玩法必须照常开始（不拦截）
  const privacyNonBlock = PRIVACY.requireCalls === 1 && st2.phase === 'playing' &&
    /requirePrivacyAuthorize:fail/.test(dbg.privacy.lastResult || '');
  // 拒绝后点左下角「隐私保护指引」可再授权；同意后再点 → 打开隐私指引
  tapAt(150, 706);
  const privacyReask = PRIVACY.requireCalls === 2 && dbg.privacy.needAuthorization === true;
  PRIVACY.mode = 'agree';
  tapAt(150, 706);
  const privacyAgree = PRIVACY.requireCalls === 3 && dbg.privacy.needAuthorization === false && dbg.privacy.authorized === true && /已同意/.test(st2.toast || '');
  tapAt(150, 706);
  const privacyOpen = PRIVACY.openCalls === 1;
  const privacyOK = privacyInitOK && privacyNonBlock && privacyReask && privacyAgree && privacyOpen;
  const b = st2.blocks.find(b => b.isCorrect);
  // 触摸坐标 = 内容层等比映射（物理 = ox + s×逻辑，再 /DPR 回 CSS 像素）
  const hitC = b ? toClient(b.x + b.size/2, b.y + b.size/2) : [0, 0];
  const hitX = hitC[0], hitY = hitC[1];
  if (b) fireTouch(hitX, hitY);
  for (let i = 0; i < 20; i++) { t += 16; const cb = raf; raf = null; if (cb) cb(t); }

  // ---- 答错：必须触发童声口诀，把本题正确答案按九九口诀喊出来 ----
  // （上面答对后 nextQuestion 已换新题，这里挑一个错误方块点下去，走 revealAnswer 分支）
  const qWrong = st2.q ? { a: st2.q.a, b: st2.q.b } : null; // 点错前先记下本题，点错后 q 会被 nextQuestion 换掉
  const wb = st2.blocks.find(bb => !bb.isCorrect && !bb.dead);
  if (wb) { var wc = toClient(wb.x + wb.size / 2, wb.y + wb.size / 2); fireTouch(wc[0], wc[1]); }
  for (let i = 0; i < 6; i++) { t += 16; const cb = raf; raf = null; if (cb) cb(t); }
  const expectKey = qWrong ? (Math.min(qWrong.a, qWrong.b) + 'x' + Math.max(qWrong.a, qWrong.b)) : null;
  const expectVoice = expectKey ? ('audio/p' + expectKey + '.mp3') : null;
  const voicePlayed = !!expectVoice && PLAYED.indexOf(expectVoice) >= 0;

  // 先把正常对局的关键值快照下来（后面失败路径测试会改 state，别污染这里的断言）
  const playPhase = st2.phase, playNPC = st2.npcHP, playScore = st2.score, playBlocks = st2.blocks.length;

  // ---- 决斗失败 → 看广告复活（无广告位兜底直通）→ 再败 → 回主页 ----
  // 微信触摸是 clientX/clientY 的 CSS 像素，走 tapAt 的内容层等比映射
  function failUntilOver() {
    for (let i = 0; i < 5 && st2.phase !== 'over'; i++) {
      const wb2 = st2.blocks.find(bb => !bb.isCorrect && !bb.dead);
      if (!wb2) break;
      tapAt(wb2.x + wb2.size / 2, wb2.y + wb2.size / 2);
    }
  }
  failUntilOver();
  for (let i = 0; i < 10; i++) { t += 16; const cb = raf; raf = null; if (cb) cb(t); } // 让结算界面真正渲染出帧
  const overPhase = st2.phase;
  const failUI = TEXTS.some(x => /原地复活/.test(x)) && TEXTS.some(x => /回主页/.test(x)) && TEXTS.some(x => /决斗失败/.test(x));
  const hpBeforeRevive = st2.playerHP, npcBefore = st2.npcHP, scoreBefore = st2.score;
  tapAt(768, 618); // 「原地复活」按钮（当前裸复活，流量起来后改 showRewardAd）
  const revived = st2.phase === 'playing' && st2.playerHP === 100 && st2.npcHP === npcBefore &&
    st2.score === scoreBefore && !st2.playerDown && hpBeforeRevive === 0;
  failUntilOver();
  for (let i = 0; i < 10; i++) { t += 16; const cb = raf; raf = null; if (cb) cb(t); }
  const overAgain = st2.phase === 'over';
  tapAt(512, 618); // 「回主页」按钮
  const backMenu = st2.phase === 'menu' && st2.level === 0 && st2.playerHP === 100;
  const reviveOK = overPhase === 'over' && failUI && revived && overAgain && backMenu;

  // ---- HUD 完整性断言：关键元素必须真的画出来 ----
  const HUD = [
    ['玩家血量数字', /^100$/],
    ['NPC血量数字', /^100$/],
    ['关卡徽章', /第.关/],
    ['得分', /得分/],
    ['击败', /击败/],
    ['底部操作提示', /点中正确的答案即可拔枪射击/],
    ['音乐开关', /♪/],
    ['开始菜单标题', /乘法格斗王/],
    ['菜单副标题', /九九乘法大决斗/],
    ['开始按钮', /开始决斗/],
  ];
  const missing = HUD.filter(([, re]) => !TEXTS.some(x => re.test(x))).map(([n]) => n);

  // ★ 题目必须真正居中（x=640 且 align='center'）。
  //   曾因 drawScore() 在 restore() 后多设一次 textAlign='left'，把题目冲成左对齐，
  //   截图表现为题目整体偏右；补这条断言防止再犯。
  const qDraw = DRAWN.filter(d => /^\d+ × \d+ = \?$/.test(d.text)).pop();
  const qCentered = !!qDraw && qDraw.align === 'center' && Math.abs(qDraw.x - 640) < 1;
  // 关卡徽章只显示「第几关 · 时辰」，不得再带乘数/方块数的副标题小字
  const noSubtitle = !TEXTS.some(x => /^乘数 \d+~\d+ · \d+ 个方块/.test(x));

  // ---- 分享配置：朋友圈预览图必须显式指定竖版图 ----
  // 微信不传 imagePreviewUrl 时默认拿「当前游戏画面截图」当朋友圈预览图；
  // 本游戏横屏 16:9，塞进竖屏预览容器会被拉成麻花（2026-12-26 老泡儿真机实撞）。
  // 必须显式给竖版 9:16 图盖掉默认截图；朋友圈卡片图也要 1:1（5:4 会被裁掉顶部标题）。
  const tl = (typeof global.__shareTimeline === 'function') ? global.__shareTimeline() : null;
  const am = (typeof global.__shareAppMessage === 'function') ? global.__shareAppMessage() : null;
  const timelineOK = !!tl && /vertical_\d+_720x1280\.jpg$/.test(tl.imagePreviewUrl || '') &&
    /share_1x1_600x600\.jpg$/.test(tl.imageUrl || '') && !!tl.title;
  const appMsgOK = !!am && /share_600x480\.jpg$/.test(am.imageUrl || '') && !!am.title;

  // ---- Issue #9：成就勋章 + 战绩持久化 + 晒战绩动态海报 ----
  // 从主页开局 → 连击收头（首杀勋章 + 生涯击杀落盘）→ 结算页点「晒战绩」→ 出海报 + 命令式分享
  tapAt(640, 620); // 菜单主按钮「开始决斗」
  for (let i = 0; i < 10; i++) { t += 16; const cb = raf; raf = null; if (cb) cb(t); }
  let guard9 = 0;
  while (st.phase !== 'over' && guard9++ < 30) {
    if (st.phase === 'playing') {
      const cbk = st.blocks.find(x => x.isCorrect && !x.dead);
      if (!cbk) break;
      tapAt(cbk.x + cbk.size / 2, cbk.y + cbk.size / 2);
    }
    for (let i = 0; i < 4; i++) { t += 16; const cb = raf; raf = null; if (cb) cb(t); }
  }
  const winPhase = st.phase;
  const firstBlood = !!st.unlocked.firstBlood;
  const killPersisted = !!(STORAGE.mk_life && STORAGE.mk_life.kills >= 1);
  const unlockedPersisted = !!(STORAGE.mk_unlocked && STORAGE.mk_unlocked.firstBlood);
  const bestPersisted = !!(STORAGE.mk_best && STORAGE.mk_best.score >= 10);
  // 晒战绩：命中结算页中部偏下按钮（紧贴主按钮上方）→ 离屏海报 → canvasToTempFilePath → wx.shareAppMessage
  tapAt(640, 521);
  const shareCall = SHARE_APP_CALLS[0];
  const tempCall = TEMPFILE_CALLS[0];
  const posterSizeOK = !!tempCall && tempCall.width === 1000 && tempCall.height === 800;
  const posterTextOK = POSTER_TEXTS.indexOf('警 长 勋 章 墙') >= 0 &&
    POSTER_TEXTS.indexOf('敢来西部跟我过两招吗？') >= 0 &&
    POSTER_TEXTS.some(x => /^单关最高 \d+ 分 · 生涯击杀 \d+ 名$/.test(x));
  const posterShareOK = !!shareCall && /单关 \d+ 分/.test(shareCall.title || '') &&
    /勋章/.test(shareCall.title || '') && shareCall.imageUrl === 'wxfile://tmp/mk_poster.png';
  const posterOK = winPhase === 'over' && firstBlood && killPersisted && unlockedPersisted && bestPersisted &&
    posterSizeOK && posterTextOK && posterShareOK;
  // 晒战绩按钮本身得画出来（主标题 + 副标题 + 勋章徽章 X/7），不然玩家看不出这儿能点
  const shareBtnOK = TEXTS.some(x => x === '晒战绩') && TEXTS.some(x => x === '· 分享我的成就') &&
    TEXTS.some(x => /^\d+\/7$/.test(x));
  // 继续下一关：本关统计必须归零（失误/连击峰值/复活次数不跨关串）
  tapAt(640, 618);
  const perLevelResetOK = st.phase === 'playing' && st.mistakes === 0 && st.comboPeak === 0 && st.revives === 0;
  // Issue #9 首页展示（验收项④第4点）：回主页渲染，通缉令上必须画出勋章墙 + 战绩行，解锁数 > 0
  dbg.goToMenu();
  for (let i = 0; i < 3; i++) { t += 16; const cb = raf; raf = null; if (cb) cb(t); }
  const homeStatsOK = TEXTS.some(x => /^最高 \d+ 分 · 生涯击杀 \d+ 名 · 勋章 [1-7]\/7$/.test(x));

  const renderErr = st.renderErr || '';
  const ok = missing.length === 0 && qCentered && noSubtitle && !renderErr && playNPC < 100 && playScore > 0 && voicePlayed && reviveOK && timelineOK && appMsgOK &&
    launchFromSub && sceneNormal && sceneBack && subEmptyToast && subOnEndOK && subOK && tmplConfiguredOK && gameClubOK && privacyOK &&
    posterOK && perLevelResetOK && homeStatsOK && shareBtnOK && dprOK && uniformOK;
  console.log(JSON.stringify({
    ok,
    realDevice: REAL_DEVICE,
    frames: 340,
    afterStart: afterStartPhase,
    afterTap: playPhase,
    blocks: playBlocks,
    npcHP: playNPC,
    score: playScore,
    renderErr: renderErr || null,
    missingHud: missing,
    questionCentered: qCentered,
    questionDraw: qDraw || null,
    noSubtitle,
    voicePlayed,
    expectVoice,
    played: PLAYED,
    audioSrcs: AUDIO.length,
    hitX, hitY,
    display: { dpr: DPR, css: [vw, vh], canvas: [canvas.width, canvas.height], s: v.s, ox: v.ox, oy: v.oy, bgS: v.bgS, dprOK, uniformOK },
    reviveFlow: {
      overPhase, failUI, hpBeforeRevive, revived, overAgain, backMenu, reviveOK
    },
    share: {
      timeline: tl, appMessage: am, timelineOK, appMsgOK
    },
    issue9: {
      winPhase, firstBlood, killPersisted, unlockedPersisted, bestPersisted,
      posterSizeOK, posterTextOK, posterShareOK, posterOK, perLevelResetOK, homeStatsOK, shareBtnOK,
      posterTexts: POSTER_TEXTS, shareCall: shareCall || null, storage: STORAGE
    },
    issue3: {
      launchFromSub, sceneNormal, sceneBack,
      subscribe: { subEmptyToast, subOnEndOK, subOK, tmplConfiguredOK, tmplNewLevel: realTmpl, calls: SUBSCRIBE_CALLS.length, tmplIds: subCall ? subCall.tmplIds : null, log: st.subscribeLog },
      gameClub: { gameClubOK, calls: GAMECLUB.calls.length, shown: GAMECLUB.shown, opts: gc0 || null },
      privacy: { privacyInitOK, privacyNonBlock, privacyReask, privacyAgree, privacyOpen, privacyOK,
        state: dbg.privacy, getCalls: PRIVACY.getCalls, requireCalls: PRIVACY.requireCalls, openCalls: PRIVACY.openCalls }
    }
  }));
  if (!ok) process.exit(1);
} catch (e) {
  console.log(JSON.stringify({ ok: false, error: e.message, stack: e.stack }));
  process.exit(1);
}

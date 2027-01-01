/**
 * 乘法格斗王 · 网页版 verify（Issue #10 / M5 验收）
 * 跑法：node verify.cjs
 * 验收点：6 语种 i18n + 缺词回落英文 + ?lang=xx 切换 + speechSynthesis utterance.lang 与静默降级
 *        + 扁平卡通牛仔（色板/部位与微信版 game.js 对齐、旧像素牛仔退役）
 *        + portal 包（无 game-visits、zip = index.html + 英文 description + 512 icon）
 *        + 零外部资源 + 玩法冒烟不抛错
 * 输出：JSON { ok:true, ... }；不过 → exit 1
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const zlib = require('zlib');

const DIR = __dirname;
const SRC_PATH = path.join(DIR, '乘法格斗王-西部枪战_deepseek_v4.1.html');
const html = fs.readFileSync(SRC_PATH, 'utf8');
const SCRIPT_MATCH = html.match(/<script>([\s\S]*?)<\/script>/);
if (!SCRIPT_MATCH) { console.log(JSON.stringify({ ok: false, error: '源码里找不到 <script>' })); process.exit(1); }

const LANGS = ['zh', 'en', 'es', 'pt', 'de', 'fr'];
const SPEECH_EXPECT = { zh: 'zh-CN', en: 'en-US', es: 'es-ES', pt: 'pt-BR', de: 'de-DE', fr: 'fr-FR' };
const STR_KEYS = ['appTitle', 'playerLabel', 'npcLabel', 'ready', 'hint', 'musicTitle', 'gameTitle', 'subTitle',
  'startBtn', 'failTitle', 'failBtn', 'clearTitle', 'clearSub', 'clearBtn', 'winTitle', 'winBtn'];
const FN_KEYS = { combo: [3], failSub: ['X'], winSub: ['N', 1, 3, 3, '7.0'], lvSub: [1, 3, 3, '7.0'], lvBadge: [1, 'X'], rhyme: [3, 4] };
const LEVEL_KEYS = ['清晨', '正午', '午后', '傍晚', '夜晚', '午夜', '黎明决战'];

const results = {};
const fails = [];
function check(name, cond, detail) {
  results[name] = cond ? true : (detail === undefined ? false : detail);
  if (!cond) fails.push(name + (detail === undefined ? '' : ' :: ' + JSON.stringify(detail)));
}

/* ---------- 无头 DOM / Canvas / 语音 桩 ---------- */
function makeClassList() {
  const s = new Set();
  return {
    add(...c) { c.forEach(x => s.add(x)); },
    remove(...c) { c.forEach(x => s.delete(x)); },
    toggle(c, f) { if (f === undefined) { s.has(c) ? s.delete(c) : s.add(c); } else if (f) s.add(c); else s.delete(c); },
    contains(c) { return s.has(c); },
  };
}
function makeCtxStub(rec) {
  let cur = { sx: 1, sy: 1, tx: 0, ty: 0 };
  const stack = [];
  const ctx = {
    fillStyle: '#000', strokeStyle: '#000', lineWidth: 1, globalAlpha: 1, font: '',
    textAlign: 'left', textBaseline: 'alphabetic', shadowColor: '', shadowBlur: 0, shadowOffsetY: 0,
    save() { stack.push({ ...cur }); },
    restore() { if (stack.length) cur = stack.pop(); },
    setTransform(a, b, c, d, e, f) { cur = { sx: a, sy: d, tx: e, ty: f }; },
    translate(x, y) { cur.tx += x * cur.sx; cur.ty += y * cur.sy; },
    scale(x, y) { cur.sx *= x; cur.sy *= y; },
    rotate() {},
    clearRect() {},
    fillRect(x, y, w, h) {
      if (rec) rec.push({ x: cur.tx + x * cur.sx, y: cur.ty + y * cur.sy, w: Math.abs(w * cur.sx), h: Math.abs(h * cur.sy), fill: ctx.fillStyle });
    },
    fillText() {}, strokeText() {}, stroke() {}, fill() {}, beginPath() {}, closePath() {},
    moveTo() {}, lineTo() {}, arc() {}, ellipse() {}, clip() {}, quadraticCurveTo() {}, rect() {},
    createLinearGradient() { return { addColorStop() {} }; },
    createRadialGradient() { return { addColorStop() {} }; },
    measureText() { return { width: 10 }; },
  };
  return ctx;
}
function makeEl(id, tag) {
  return {
    id: id || '', tagName: (tag || 'div').toUpperCase(), className: '', _text: '', _html: '',
    style: {}, children: [], classList: makeClassList(), parentNode: null,
    appendChild(c) { this.children.push(c); if (c) c.parentNode = this; return c; },
    remove() { if (this.parentNode) { const i = this.parentNode.children.indexOf(this); if (i >= 0) this.parentNode.children.splice(i, 1); this.parentNode = null; } },
    addEventListener() {}, removeEventListener() {},
    querySelector() { return null; },
    get offsetWidth() { return 100; },
    get textContent() { return this._text; }, set textContent(v) { this._text = String(v); },
    get innerHTML() { return this._html; }, set innerHTML(v) { this._html = String(v); this._text = String(v).replace(/<[^>]+>/g, ''); },
  };
}
function fakeParam() { return { value: 0, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} }; }
function fakeNode() { return { connect() {}, start() {}, stop() {}, gain: fakeParam(), frequency: fakeParam(), Q: { value: 0 }, type: '', buffer: null }; }
class FakeAudioContext {
  constructor() { this.currentTime = 0; this.sampleRate = 8000; this.destination = {}; this.state = 'running'; }
  createGain() { return fakeNode(); }
  createBuffer(ch, len) { return { getChannelData() { return new Float32Array(Math.min(len || 8, 64)); } }; }
  createBufferSource() { return fakeNode(); }
  createBiquadFilter() { return fakeNode(); }
  createOscillator() { return fakeNode(); }
  resume() {}
}

const ALL_VOICES = [{ lang: 'zh-CN' }, { lang: 'en-US' }, { lang: 'es-ES' }, { lang: 'pt-BR' }, { lang: 'de-DE' }, { lang: 'fr-FR' }];

function createEnv(opts) {
  opts = opts || {};
  const srcHtml = opts.html || html;
  const scriptMatch = srcHtml.match(/<script>([\s\S]*?)<\/script>/);
  const speechCfg = Object.assign({
    hasSpeech: true, voices: ALL_VOICES.slice(), spoken: [], cancelCount: 0, throwSpeak: false, throwVoices: false,
  }, opts.speech || {});

  const ids = {};
  ['stage', 'world', 'blocks', 'question', 'timerFill', 'combo', 'flash', 'pHpFill', 'nHpFill', 'pHpNum', 'nHpNum',
    'lvName', 'lvSub', 'overlay', 'ovTitle', 'ovSub', 'ovBtn', 'musicBtn', 'pLabel', 'nLabel', 'hint', 'appTitle']
    .forEach(id => { ids[id] = makeEl(id); });
  ids.bg = { width: 1280, height: 720, style: {}, getContext: () => makeCtxStub(null) };
  ids.fx = { width: 1280, height: 720, style: {}, getContext: () => makeCtxStub(null) };
  const playerCanvas = { width: 0, height: 0, style: {}, getContext: () => makeCtxStub(null) };
  const npcCanvas = { width: 0, height: 0, style: {}, getContext: () => makeCtxStub(null) };
  const playerMuzzle = makeEl('');
  const npcMuzzle = makeEl('');
  const playerEl = makeEl('playerCowboy');
  playerEl.querySelector = (sel) => (sel === '.muzzle' ? playerMuzzle : null);
  const npcEl = makeEl('npcCowboy');
  npcEl.querySelector = (sel) => (sel === '.muzzle' ? npcMuzzle : null);
  ids.playerCowboy = playerEl;
  ids.npcCowboy = npcEl;

  const docEl = makeEl('html', 'html');
  const document = {
    documentElement: docEl,
    getElementById: (id) => ids[id] || null,
    querySelector: (sel) => {
      if (sel === '#playerCowboy canvas') return playerCanvas;
      if (sel === '#npcCowboy canvas') return npcCanvas;
      return null;
    },
    createElement: (tag) => makeEl('', tag),
    addEventListener() {}, removeEventListener() {},
  };

  const timers = [];
  const rafQueue = [];
  const sandbox = {
    console,
    document,
    location: { search: opts.search || '' },
    navigator: { language: opts.navigatorLanguage || 'zh-CN' },
    innerWidth: opts.innerWidth || 1280,
    innerHeight: opts.innerHeight || 720,
    devicePixelRatio: opts.devicePixelRatio || 1,
    setTimeout: (fn, ms) => { timers.push({ fn, ms: ms || 0 }); return timers.length; },
    clearTimeout: () => {},
    setInterval: () => 1,
    clearInterval: () => {},
    requestAnimationFrame: (fn) => { rafQueue.push(fn); return rafQueue.length; },
    cancelAnimationFrame: () => {},
    addEventListener() {}, removeEventListener() {},
    AudioContext: FakeAudioContext,
  };
  sandbox.window = sandbox;
  sandbox.webkitAudioContext = FakeAudioContext;
  if (speechCfg.hasSpeech) {
    sandbox.SpeechSynthesisUtterance = function (text) { this.text = text; this.lang = ''; this.rate = 1; };
    sandbox.speechSynthesis = {
      getVoices() { if (speechCfg.throwVoices) throw new Error('getVoices boom'); return speechCfg.voices; },
      cancel() { speechCfg.cancelCount++; },
      speak(u) { if (speechCfg.throwSpeak) throw new Error('speak boom'); speechCfg.spoken.push({ text: u.text, lang: u.lang, rate: u.rate }); },
    };
  }
  vm.createContext(sandbox);
  const script = scriptMatch[1] + `
;globalThis.__mk = {
  GAME_VERSION, SUPPORTED_LANGS, SPEECH_LANG, DEFAULT_LANG,
  get currentLang(){ return currentLang; }, set currentLang(v){ currentLang = v; },
  LANG, t, levelName, speak, speakRhyme, resolveVoiceLang,
  LEVELS, COWBOY_W, COWBOY_H, COWBOY_ANCHOR_X, COWBOY_ANCHOR_X_MIRROR, COWBOY_ANCHOR_Y,
  PLAYER_PALETTES, NPC_PALETTES, drawCowboy, refreshCowboys,
  state, startLevel, showResult, updateHUD, updateLevelBadge, onBlockClick, nextQuestion,
  loop, layoutStage,
  overlayEl, ovTitleEl, ovSubEl, ovBtnEl, lvNameEl, lvSubEl, questionEl, pLabelEl, nLabelEl,
  hintEl, appTitleEl, musicBtn, playerCanvas, npcCanvas, playerEl, npcEl, playerMuzzle, npcMuzzle
};`;
  vm.runInContext(script, sandbox, { filename: opts.filename || 'mk-web.html' });
  return { sandbox, api: sandbox.__mk, ids, docEl, timers, rafQueue, speechCfg, playerCanvas, npcCanvas, playerEl, npcEl, playerMuzzle, npcMuzzle };
}

function flushTimers(env, maxSteps) {
  let n = 0;
  while (env.timers.length && n++ < (maxSteps || 5000)) env.timers.shift().fn();
}
function stepFrames(env, frames) {
  let ts = 0;
  for (let f = 0; f < (frames || 2); f++) {
    const q = env.rafQueue.splice(0, env.rafQueue.length);
    ts += 16;
    for (const fn of q) fn(ts);
  }
}
function callAllStrings(api) {
  const out = [];
  for (const k of STR_KEYS) out.push([k, api.t(k)]);
  for (const k of Object.keys(FN_KEYS)) out.push([k, api.t(k, ...FN_KEYS[k])]);
  for (const name of LEVEL_KEYS) out.push(['levelName:' + name, api.levelName(name)]);
  return out;
}

/* ================= 1. 源码静态检查 ================= */
check('src_version_1_1_0', /const GAME_VERSION = '1\.1\.0'/.test(html));
check('src_old_pixel_retired', !html.includes('COWBOY_GRID') && !html.includes("'image-rendering:pixelated'"));
check('src_flat_cowboy_present', html.includes('function drawCowboy') && html.includes('PLAYER_PALETTES') && html.includes('NPC_PALETTES') && html.includes('扁平卡通'));
check('src_zero_external_resources',
  !/(?:src|href)\s*=\s*["']\s*(?:https?:)?\/\//i.test(html) &&
  !/@import/i.test(html) && !/<script[^>]+src=/i.test(html) && !/<link[^>]+href=/i.test(html));
check('src_single_inline_script', (html.match(/<script/g) || []).length === 1 && (html.match(/<\/script>/g) || []).length === 1);
check('src_no_game_visits', !html.includes('game-visits'));
check('src_speech_lang_map', /zh:\s*'zh-CN'/.test(html) && /en:\s*'en-US'/.test(html) && /es:\s*'es-ES'/.test(html) &&
  /pt:\s*'pt-BR'/.test(html) && /de:\s*'de-DE'/.test(html) && /fr:\s*'fr-FR'/.test(html));
// 英文版长文案（Multiplication Duel King / Retry This Level）窄屏、矮屏不溢出面板与按钮
check('src_panel_responsive_css',
  /\.panel\{[^}]*width:min\(720px,\s*100%\)/.test(html) &&
  /\.panel h1\{[^}]*font-size:clamp\(/.test(html) &&
  /\.panel button\{[^}]*max-width:100%;white-space:nowrap/.test(html));

/* ================= 2. 六语种 i18n 上下文 ================= */
const SEARCH = { zh: '?lang=zh', en: '?lang=en', es: '?lang=es', pt: '?lang=pt', de: '?lang=de', fr: '?lang=fr' };
const contexts = {};
for (const lang of LANGS) contexts[lang] = createEnv({ search: SEARCH[lang] });

check('default_lang_zh', createEnv({ search: '' }).api.currentLang === 'zh');
check('lang_param_multi', createEnv({ search: '?foo=1&lang=ES' }).api.currentLang === 'es' &&
  createEnv({ search: '?lang=de-DE' }).api.currentLang === 'de');
check('lang_unknown_falls_back_en', createEnv({ search: '?lang=xx' }).api.currentLang === 'en' &&
  createEnv({ search: '?lang=jp' }).api.currentLang === 'en');

for (const lang of LANGS) {
  const api = contexts[lang].api;
  check('lang_' + lang + '_selected', api.currentLang === lang, api.currentLang);
  check('lang_' + lang + '_speech_map', api.SPEECH_LANG[lang] === SPEECH_EXPECT[lang], api.SPEECH_LANG[lang]);
  const d = api.LANG[lang];
  const missing = [];
  for (const k of STR_KEYS) if (typeof d[k] !== 'string' || !d[k].trim()) missing.push(k);
  for (const k of Object.keys(FN_KEYS)) {
    if (typeof d[k] !== 'function') { missing.push(k); continue; }
    const v = d[k](...FN_KEYS[k]);
    if (typeof v !== 'string' || !v.trim() || /undefined|\[object Object\]/.test(v)) missing.push(k);
  }
  for (const name of LEVEL_KEYS) {
    if (!d.levels || typeof d.levels[name] !== 'string' || !d.levels[name].trim()) missing.push('levels.' + name);
  }
  check('lang_' + lang + '_complete', missing.length === 0, missing);
  // t() 全量输出不得有 undefined / [object Object] / 未替换占位符
  const badOut = callAllStrings(api).filter(([, v]) => typeof v !== 'string' || !v.trim() || /undefined|\[object Object\]|\{\d+\}/.test(v));
  check('lang_' + lang + '_t_outputs_clean', badOut.length === 0, badOut);
  if (lang !== 'zh') {
    // 非中文语种不得夹带中文（避免漏翻回落成中文）
    const cjk = callAllStrings(api).filter(([, v]) => /[\u4e00-\u9fff]/.test(v));
    check('lang_' + lang + '_no_cjk', cjk.length === 0, cjk);
  }
  if (lang !== 'zh' && lang !== 'en') {
    check('lang_' + lang + '_translated_not_en_copy',
      api.t('startBtn') !== contexts.en.api.t('startBtn') && api.t('gameTitle') !== contexts.en.api.t('gameTitle') &&
      api.t('appTitle') !== contexts.en.api.t('appTitle'));
  }
}

// 缺词回落英文：删掉 es 的 hint → 回英文；删掉 fr 的关卡名 → 回英文
{
  const es = contexts.es.api;
  const savedHint = es.LANG.es.hint;
  delete es.LANG.es.hint;
  const v = es.t('hint');
  es.LANG.es.hint = savedHint;
  check('fallback_missing_key_to_en', v === es.LANG.en.hint, v);
  const fr = contexts.fr.api;
  const savedLv = fr.LANG.fr.levels['清晨'];
  delete fr.LANG.fr.levels['清晨'];
  const lv = fr.levelName('清晨');
  fr.LANG.fr.levels['清晨'] = savedLv;
  check('fallback_missing_level_to_en', lv === fr.LANG.en.levels['清晨'], lv);
  check('unknown_key_returns_key', es.t('__no_such_key__') === '__no_such_key__' && fr.t('__nope__') === '__nope__');
}

/* ================= 3. speechSynthesis 语言与降级 ================= */
for (const lang of LANGS) {
  const env = contexts[lang];
  env.speechCfg.spoken.length = 0;
  env.speechCfg.voices = ALL_VOICES.slice();
  const ret = env.api.speakRhyme(3, 4);
  const last = env.speechCfg.spoken[env.speechCfg.spoken.length - 1];
  check('speech_' + lang + '_lang_and_text',
    ret === true && !!last && last.lang === SPEECH_EXPECT[lang] && last.text.indexOf('12') >= 0,
    last);
}
{
  const env = contexts.es;
  const cfg = env.speechCfg;
  const api = env.api;
  // 西语无语音、有英语语音 → 降级英文
  cfg.spoken.length = 0; cfg.voices = [{ lang: 'en-US' }, { lang: 'ja-JP' }];
  const r1 = api.speakRhyme(2, 3);
  check('speech_degrade_en', r1 === true && cfg.spoken.length === 1 && cfg.spoken[0].lang === 'en-US', cfg.spoken);
  // 既无本语种也无英文语音 → 静默不出声、不报错
  cfg.spoken.length = 0; cfg.voices = [{ lang: 'ja-JP' }];
  let threw = false, r2;
  try { r2 = api.speakRhyme(2, 3); } catch (e) { threw = true; }
  check('speech_degrade_silent', !threw && r2 === false && cfg.spoken.length === 0);
  // speak 抛异常 → 吃掉不往外抛
  cfg.voices = ALL_VOICES.slice(); cfg.throwSpeak = true;
  threw = false; let r3;
  try { r3 = api.speakRhyme(2, 3); } catch (e) { threw = true; }
  cfg.throwSpeak = false;
  check('speech_speak_error_safe', !threw && r3 === false);
  // getVoices 抛异常 → 退回按 utterance.lang 正常朗读
  cfg.spoken.length = 0; cfg.throwVoices = true;
  threw = false; let r4;
  try { r4 = api.speakRhyme(2, 3); } catch (e) { threw = true; }
  cfg.throwVoices = false;
  check('speech_voices_error_safe', !threw && r4 === true && cfg.spoken.length === 1 && cfg.spoken[0].lang === 'es-ES', cfg.spoken);
  // 空语音列表（语音未加载完）→ 仍按当前语种设 utterance.lang
  cfg.spoken.length = 0; cfg.voices = [];
  const r5 = api.speakRhyme(2, 3);
  check('speech_empty_voices_keeps_lang', r5 === true && cfg.spoken[0].lang === 'es-ES', cfg.spoken);
  cfg.voices = ALL_VOICES.slice();
}
{
  // 完全无 speechSynthesis 的浏览器 → 静默不出错
  const env = createEnv({ search: '?lang=es', speech: { hasSpeech: false } });
  let threw = false, r;
  try { r = env.api.speakRhyme(2, 3); } catch (e) { threw = true; }
  check('speech_unsupported_browser_silent', !threw && r === false);
}

/* ================= 4. 扁平卡通牛仔同步 ================= */
{
  const wechatPath = path.join(DIR, '..', '03_multiplication-king', 'game.js');
  const wechat = fs.readFileSync(wechatPath, 'utf8');
  const extractArr = (src, name) => {
    const m = src.match(new RegExp('var\\s+' + name + '\\s*=\\s*(\\[[\\s\\S]*?\\]);'));
    return m ? vm.runInNewContext('(' + m[1] + ')') : null;
  };
  const wPlayer = extractArr(wechat, 'PLAYER_PALETTES');
  const wNpc = extractArr(wechat, 'NPC_PALETTES');
  const zhApi = contexts.zh.api;
  check('cowboy_palettes_match_wechat',
    !!wPlayer && !!wNpc && wPlayer.length === 7 && wNpc.length === 7 &&
    JSON.stringify(zhApi.PLAYER_PALETTES) === JSON.stringify(wPlayer) &&
    JSON.stringify(zhApi.NPC_PALETTES) === JSON.stringify(wNpc));
  // 画法关键部位（微信版 drawCowboy 的矩形/枪/火光/马刺）都在
  const fragments = ["R(-16, -170, 32, 20, palette.A)", "R(-16, -154, 32, 5, palette.B)", "R(6, -138, 4, 4, palette.E)",
    "R(56, -92, 7, 10, '#2a2a30')", "ctx.arc(-22, -8, 3.5", "palette.T", "palette.P", "palette.W", "palette.R"];
  check('cowboy_wechat_fragments', fragments.every(f => html.indexOf(f) >= 0), fragments.filter(f => html.indexOf(f) < 0));

  function render(api, palette, mirror, shoot) {
    const rec = [];
    const canvas = { width: 0, height: 0, style: {}, getContext: () => makeCtxStub(rec) };
    api.drawCowboy(canvas, palette, mirror, shoot);
    return { rec, canvas };
  }
  const pal = zhApi.PLAYER_PALETTES[0];
  const idle = render(zhApi, pal, false, false);
  const shoot = render(zhApi, pal, false, true);
  const mirrored = render(zhApi, pal, true, false);
  const fills = (r) => r.rec.map(x => x.fill);
  check('cowboy_idle_rects',
    idle.rec.length >= 18 && fills(idle).includes(pal.A) && fills(idle).includes(pal.T) && fills(idle).includes(pal.V) &&
    fills(idle).includes(pal.R) && fills(idle).includes('#4a2c14'), idle.rec.length);
  check('cowboy_shoot_rects',
    shoot.rec.length > idle.rec.length && fills(shoot).includes('#2a2a30') && !fills(shoot).includes('#4a2c14'), shoot.rec.length);
  const hatBrim = (r) => r.rec.find(x => x.fill === pal.A && Math.abs(x.w - 52) < 0.01 && Math.abs(x.h - 7) < 0.01);
  const hbP = hatBrim(idle), hbM = hatBrim(mirrored);
  check('cowboy_mirror_flips', !!hbP && !!hbM && Math.abs(hbP.x - 14) < 0.01 && Math.abs(hbM.x - 126) < 0.01, { hbP, hbM });
  // 七关换装：每关色板都能画出对应帽子色
  const perLevelOK = zhApi.PLAYER_PALETTES.every((p, i) => {
    const r = render(zhApi, p, false, false);
    return r.rec.length > 0 && fills(r).includes(p.A) && fills(r).includes(p.V);
  });
  check('cowboy_per_level_palettes', perLevelOK);
  // DPR：画布按物理像素分配（2x → 280x400）
  const env2 = createEnv({ search: '', devicePixelRatio: 2 });
  const rec2 = [];
  const cv2 = { width: 0, height: 0, style: {}, getContext: () => makeCtxStub(rec2) };
  env2.api.drawCowboy(cv2, env2.api.PLAYER_PALETTES[0], false, false);
  check('cowboy_dpr_canvas', cv2.width === 280 && cv2.height === 400, [cv2.width, cv2.height]);
}

/* ================= 5. 玩法冒烟（zh，file:// 同款离线单文件） ================= */
{
  const env = createEnv({ search: '' });
  const api = env.api;
  stepFrames(env, 3);
  check('smoke_menu_ok', api.state.phase === 'menu' && api.ovTitleEl.textContent.length > 0);
  api.ovBtnEl.onclick(); // 开始决斗（含 WebAudio 初始化）
  check('smoke_start', api.state.phase === 'playing' && api.state.blocks.length === 3, { phase: api.state.phase, blocks: api.state.blocks.length });
  check('smoke_badge_zh', api.lvNameEl.textContent === '第一关 · 清晨' && /乘数 1~3 · 3 个方块 · 7\.0 秒/.test(api.lvSubEl.textContent),
    [api.lvNameEl.textContent, api.lvSubEl.textContent]);
  check('smoke_question', /\d+ × \d+ = \?/.test(api.questionEl.textContent), api.questionEl.textContent);
  stepFrames(env, 2);
  const correct = api.state.blocks.find(b => b.isCorrect);
  const hp0 = api.state.npcHP;
  api.onBlockClick(correct);   // 答对 → 拔枪（playerShoot 会走 refreshCowboys 加 shoot 姿态）
  flushTimers(env);
  check('smoke_correct_hit', api.state.npcHP === hp0 - 20 && api.state.phase === 'playing', { npcHP: api.state.npcHP, phase: api.state.phase });
  stepFrames(env, 2);
  const wrong = api.state.blocks.find(b => !b.isCorrect);
  const pHP0 = api.state.playerHP;
  api.onBlockClick(wrong);     // 答错 → NPC 开枪 + 揭示答案 + 下一题
  flushTimers(env);
  check('smoke_wrong_hit', api.state.playerHP === pHP0 - 20 && api.state.phase === 'playing', { playerHP: api.state.playerHP, phase: api.state.phase });
  // 换关：第七关色板/徽章/方块数不抛错
  api.startLevel(6);
  check('smoke_level7', api.state.phase === 'playing' && api.state.blocks.length === 9 && api.lvNameEl.textContent === '第七关 · 黎明决战',
    [api.state.blocks.length, api.lvNameEl.textContent]);
  stepFrames(env, 2);
}

/* ================= 6. 各语种 UI 文案（结算/徽章/t() 渲染不出现 undefined） ================= */
for (const lang of LANGS) {
  const env = contexts[lang];
  const api = env.api;
  api.startLevel(0);
  api.state.playerHP = 0;
  api.showResult();
  const fail = { title: api.ovTitleEl.textContent, sub: api.ovSubEl.innerHTML, btn: api.ovBtnEl.textContent };
  api.state.playerHP = 100; api.state.level = 0;
  api.showResult();
  const win = { title: api.ovTitleEl.textContent, sub: api.ovSubEl.innerHTML, btn: api.ovBtnEl.textContent };
  api.state.level = api.LEVELS.length - 1;
  api.showResult();
  const clear = { title: api.ovTitleEl.textContent, sub: api.ovSubEl.innerHTML, btn: api.ovBtnEl.textContent };
  const all = [fail.title, fail.sub, fail.btn, win.title, win.sub, win.btn, clear.title, clear.sub, clear.btn];
  const bad = all.filter(s => !s || /undefined|\[object Object\]|\{\d+\}/.test(s));
  const expectD = api.LANG[lang];
  check('ui_result_' + lang,
    bad.length === 0 && fail.title === expectD.failTitle && win.title === expectD.winTitle &&
    clear.title === expectD.clearTitle && win.sub.indexOf(api.levelName(api.LEVELS[1].name)) >= 0,
    bad);
  api.startLevel(3);
  const lvName = api.lvNameEl.textContent;
  const lvSub = api.lvSubEl.textContent;
  check('ui_badge_' + lang,
    lvName.indexOf(api.levelName(api.LEVELS[3].name)) >= 0 && !/undefined|\[object Object\]/.test(lvName + lvSub),
    [lvName, lvSub]);
  check('ui_hud_' + lang,
    api.pLabelEl.textContent === expectD.playerLabel && api.nLabelEl.textContent === expectD.npcLabel &&
    api.hintEl.textContent === expectD.hint && api.appTitleEl.textContent === expectD.appTitle);
}

/* ================= 7. portal-ready 包 ================= */
{
  const PORTAL_INDEX = path.join(DIR, 'portal', 'index.html');
  const DESC_PATH = path.join(DIR, 'portal', 'description.txt');
  const ICON_PATH = path.join(DIR, 'portal', 'icon.png');
  const ZIP_PATH = path.join(DIR, 'multiplication-king-web-v1.1.0-6langs.zip');
  check('portal_index_exists', fs.existsSync(PORTAL_INDEX));
  check('portal_desc_exists', fs.existsSync(DESC_PATH));
  check('portal_icon_exists', fs.existsSync(ICON_PATH));
  check('portal_zip_exists', fs.existsSync(ZIP_PATH), ZIP_PATH);
  const portalHtml = fs.existsSync(PORTAL_INDEX) ? fs.readFileSync(PORTAL_INDEX, 'utf8') : '';
  check('portal_auto_lang', portalHtml.includes("const DEFAULT_LANG = 'auto';") && !portalHtml.includes("const DEFAULT_LANG = 'zh';"));
  check('portal_no_game_visits', !portalHtml.includes('game-visits') && portalHtml.includes('speechSynthesis') && portalHtml.includes('const LANG'));
  check('portal_single_source', portalHtml === html.replace("const DEFAULT_LANG = 'zh';", "const DEFAULT_LANG = 'auto';"));
  // portal 自动语种：fr-FR → fr；ja-JP → en；zh-CN → zh
  const pFr = createEnv({ html: portalHtml, navigatorLanguage: 'fr-FR' });
  const pJa = createEnv({ html: portalHtml, navigatorLanguage: 'ja-JP' });
  const pZh = createEnv({ html: portalHtml, navigatorLanguage: 'zh-CN' });
  check('portal_auto_lang_behavior', pFr.api.currentLang === 'fr' && pJa.api.currentLang === 'en' && pZh.api.currentLang === 'zh',
    [pFr.api.currentLang, pJa.api.currentLang, pZh.api.currentLang]);

  if (fs.existsSync(DESC_PATH)) {
    const desc = fs.readFileSync(DESC_PATH, 'utf8');
    check('portal_desc_english_coppa',
      /Multiplication Duel King/i.test(desc) && /personal information/i.test(desc) &&
      /in-app purchases/i.test(desc) && /advertisements/i.test(desc) && /COPPA/i.test(desc) &&
      /offline/i.test(desc) && !/[\u4e00-\u9fff]/.test(desc));
  }
  if (fs.existsSync(ICON_PATH)) {
    const png = fs.readFileSync(ICON_PATH);
    const sigOK = png.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]));
    const w = sigOK ? png.readUInt32BE(16) : 0, h = sigOK ? png.readUInt32BE(20) : 0;
    check('portal_icon_512_png', sigOK && w === 512 && h === 512, [w, h]);
  }
  if (fs.existsSync(ZIP_PATH)) {
    const buf = fs.readFileSync(ZIP_PATH);
    const entries = {};
    let p = 0;
    while (p + 30 <= buf.length && buf.readUInt32LE(p) === 0x04034b50) {
      const method = buf.readUInt16LE(p + 8);
      const csize = buf.readUInt32LE(p + 18);
      const nlen = buf.readUInt16LE(p + 26);
      const elen = buf.readUInt16LE(p + 28);
      const name = buf.slice(p + 30, p + 30 + nlen).toString('utf8');
      const start = p + 30 + nlen + elen;
      const raw = buf.slice(start, start + csize);
      let data;
      try { data = method === 8 ? zlib.inflateRawSync(raw) : raw; } catch (e) { data = null; }
      entries[name] = data;
      p = start + csize;
    }
    const names = Object.keys(entries);
    check('zip_entries', names.length === 3 && names.includes('index.html') && names.includes('description.txt') && names.includes('icon.png'), names);
    check('zip_index_matches_portal', !!entries['index.html'] && entries['index.html'].toString('utf8') === portalHtml);
    check('zip_no_game_visits', !!entries['index.html'] && !entries['index.html'].toString('utf8').includes('game-visits'));
    check('zip_desc_matches', !!entries['description.txt'] && fs.existsSync(DESC_PATH) &&
      entries['description.txt'].equals(fs.readFileSync(DESC_PATH)));
    check('zip_icon_matches', !!entries['icon.png'] && fs.existsSync(ICON_PATH) &&
      entries['icon.png'].equals(fs.readFileSync(ICON_PATH)));
  }
}

/* ================= 汇总 ================= */
const ok = fails.length === 0;
console.log(JSON.stringify({
  ok,
  file: 'miniprogram/03_multiplication-king_web/乘法格斗王-西部枪战_deepseek_v4.1.html',
  version: contexts.zh.api.GAME_VERSION,
  languages: LANGS,
  speechLang: contexts.zh.api.SPEECH_LANG,
  checks: Object.keys(results).length,
  failed: fails,
}, null, 2));
if (!ok) process.exit(1);

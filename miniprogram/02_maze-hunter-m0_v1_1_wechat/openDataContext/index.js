// 蛟龙大战 · 开放数据域好友榜（老泡儿 2026-12-28）
// 真源：本文件只跑在微信「开放数据域」，主域通过 wx.getOpenDataContext().postMessage({ type:'show', lang }) 通知，
// 本域用 wx.getFriendCloudStorage 拉好友的 maze_hunter_score（主域在 wxCommon 里 setUserCloudStorage 上报），
// 排序后画到 wx.getSharedCanvas()；主域每帧 drawImage 上屏。ES5 写法，老基础库也不炸。
var sharedCanvas = wx.getSharedCanvas();
var ctx = sharedCanvas.getContext('2d');
var SCORE_KEY = 'maze_hunter_score';
var LANG = 'zh';
var state = 'loading'; // loading | ready | empty | error
var failMsg = ''; // 老泡儿 2026-12-29：真机排查用，失败时把 errMsg 摘要画在副标题
var friends = [];
var avatarCache = {};
var TEXT = {
    zh: {
        loading: '加载中…',
        empty: '还没有好友数据',
        emptySub: '邀请好友一起玩，比比谁分高',
        error: '好友榜暂时不可用',
        anon: '微信好友'
    },
    en: {
        loading: 'Loading...',
        empty: 'No friend data yet',
        emptySub: 'Invite friends and compete',
        error: 'Leaderboard unavailable',
        anon: 'Friend'
    }
};
function T(k) {
    var t = TEXT[LANG] || TEXT.zh;
    return t[k] || (TEXT.zh[k] || '');
}
function roundRect(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
}
function clipName(name) {
    if (!name) return T('anon');
    if (name.length > 9) return name.slice(0, 8) + '…';
    return name;
}
function drawMsg(main, sub) {
    var w = sharedCanvas.width || 472, h = sharedCanvas.height || 520;
    var k = w / 472;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#cfe6f2';
    ctx.font = Math.round(24 * k) + 'px sans-serif';
    ctx.fillText(main, w / 2, h / 2 - (sub ? 16 * k : 0));
    if (sub) {
        ctx.fillStyle = 'rgba(159,195,209,0.9)';
        ctx.font = Math.round(18 * k) + 'px sans-serif';
        ctx.fillText(sub, w / 2, h / 2 + 20 * k);
    }
}
function getAvatar(url) {
    if (!url) return null;
    var c = avatarCache[url];
    if (c) return c;
    c = { ok: false, el: null };
    avatarCache[url] = c;
    try {
        var img = wx.createImage();
        img.onload = function () { c.ok = true; draw(); };
        img.onerror = function () { c.ok = false; };
        img.src = url;
        c.el = img;
    } catch (e) {}
    return c;
}
function drawAvatar(item, cx, cy, r) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.closePath();
    ctx.clip();
    var av = getAvatar(item.avatarUrl);
    if (av && av.ok && av.el) {
        try { ctx.drawImage(av.el, cx - r, cy - r, r * 2, r * 2); } catch (e) {}
    } else {
        // 头像没加载完/加载失败：画个占位小人，等 onload 再重绘
        ctx.fillStyle = 'rgba(120,190,230,0.35)';
        ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
        ctx.fillStyle = 'rgba(232,244,255,0.75)';
        ctx.beginPath();
        ctx.arc(cx, cy - r * 0.22, r * 0.34, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.arc(cx, cy + r * 0.78, r * 0.62, Math.PI, 0);
        ctx.fill();
    }
    ctx.restore();
    ctx.strokeStyle = 'rgba(255,255,255,0.35)';
    ctx.lineWidth = 2 * (r / 24);
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();
}
function draw() {
    var w = sharedCanvas.width || 472;
    var h = sharedCanvas.height || 520;
    ctx.clearRect(0, 0, w, h);
    if (state === 'loading') { drawMsg(T('loading')); return; }
    if (state === 'error') { drawMsg(T('error'), failMsg); return; }
    if (state === 'empty' || !friends.length) { drawMsg(T('empty'), T('emptySub')); return; }
    var k = w / 472; // 设计稿 472 宽（主域 236 逻辑 px × 2）
    var rowH = 62 * k;
    var maxRows = Math.min(friends.length, Math.floor((h - 10 * k) / rowH));
    var rankColors = ['#ffd54d', '#e6eef5', '#ffb066'];
    ctx.textBaseline = 'middle';
    for (var i = 0; i < maxRows; i++) {
        var it = friends[i];
        var y = 4 * k + i * rowH;
        ctx.fillStyle = (i % 2 === 0) ? 'rgba(120,190,230,0.12)' : 'rgba(120,190,230,0.05)';
        roundRect(6 * k, y, w - 12 * k, 56 * k, 12 * k);
        ctx.fill();
        // 名次
        ctx.textAlign = 'center';
        ctx.fillStyle = i < 3 ? rankColors[i] : '#9fc3d1';
        ctx.font = 'bold ' + Math.round(28 * k) + 'px sans-serif';
        ctx.fillText(String(i + 1), 40 * k, y + 28 * k);
        // 头像
        drawAvatar(it, 82 * k, y + 28 * k, 24 * k);
        // 昵称
        ctx.textAlign = 'left';
        ctx.fillStyle = '#e8f4ff';
        ctx.font = Math.round(24 * k) + 'px sans-serif';
        ctx.fillText(clipName(it.nickname), 118 * k, y + 28 * k);
        // 分数（右对齐）
        ctx.textAlign = 'right';
        ctx.fillStyle = '#ffe27a';
        ctx.font = 'bold ' + Math.round(26 * k) + 'px sans-serif';
        ctx.fillText(String(it.score), w - 20 * k, y + 28 * k);
    }
}
function load() {
    state = 'loading';
    draw();
    if (typeof wx.getFriendCloudStorage !== 'function') { state = 'error'; draw(); return; }
    try {
        wx.getFriendCloudStorage({
            keyList: [SCORE_KEY],
            success: function (res) {
                var list = (res && res.data) || [];
                var arr = [];
                for (var i = 0; i < list.length; i++) {
                    var it = list[i];
                    if (!it) continue;
                    var kv = it.KVDataList || [];
                    var score = -1;
                    for (var j = 0; j < kv.length; j++) {
                        if (kv[j] && kv[j].key === SCORE_KEY) {
                            var v = Number(kv[j].value);
                            if (!isNaN(v)) score = v;
                        }
                    }
                    if (score >= 0) {
                        arr.push({
                            nickname: it.nickname || '',
                            avatarUrl: it.avatarUrl || '',
                            score: score
                        });
                    }
                }
                arr.sort(function (a, b) { return b.score - a.score; });
                friends = arr;
                state = arr.length ? 'ready' : 'empty';
                draw();
            },
            fail: function (err) {
                state = 'error';
                failMsg = String((err && err.errMsg) || '').replace(/^getFriendCloudStorage:fail */i, '').slice(0, 40);
                try { console.warn('[friends] getFriendCloudStorage fail:', (err && err.errMsg) || ''); } catch (e) {}
                draw();
            }
        });
    } catch (e) { state = 'error'; failMsg = String((e && e.message) || e).slice(0, 40); draw(); }
}
if (typeof wx.onMessage === 'function') {
    wx.onMessage(function (msg) {
        if (!msg || typeof msg !== 'object') return;
        if (msg.lang) LANG = msg.lang === 'en' ? 'en' : 'zh';
        if (msg.type === 'show') load();
    });
}
draw();

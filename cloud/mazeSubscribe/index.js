'use strict';
/**
 * 蛟龙大战 · 订阅消息登记云函数（CloudBase 云函数，HTTP 网关 /subscribe 触发）
 *
 * 入参（POST JSON）：{ action: 'register', code: wx.login 的 code, tmplId, ver, page }
 * 出参：{ ok: true } / { ok: false, err, ... }
 *
 * 流程：code → 微信 jscode2session 换 openid → INSERT public.maze_subscriptions
 *      （anon 角色只有 INSERT 权限；SELECT/UPDATE/DELETE 归 service_role / CLI 管理员）
 * 环境变量（部署时注入，不进 git）：MAZE_APP_ID（默认正式号）/ MAZE_APP_SECRET / MAZE_PG_KEY；可选 MAZE_PG_REST
 * 安全：AppSecret 只在服务端用；session_key 不落库、不返回、不打印。
 */
const https = require('https');

const APPID = process.env.MAZE_APP_ID || 'wx9e9af85fa1dd2884';
const SECRET = process.env.MAZE_APP_SECRET || '';
const PG_REST = process.env.MAZE_PG_REST || 'https://central-tarsier-d0f203jsb0a65553.api.tcloudbasegateway.com/v1/rdb/rest/maze_subscriptions';
const PG_KEY = process.env.MAZE_PG_KEY || '';

function httpsJson(method, url, body, headers) {
    return new Promise((resolve) => {
        let u;
        try { u = new URL(url); } catch (e) { resolve({ status: 0, json: null, text: '' }); return; }
        const payload = body ? JSON.stringify(body) : '';
        const h = Object.assign({}, headers || {});
        if (payload) { h['Content-Type'] = 'application/json'; h['Content-Length'] = Buffer.byteLength(payload); }
        const req = https.request({ hostname: u.hostname, path: u.pathname + u.search, method, headers: h }, (res) => {
            let s = '';
            res.on('data', (d) => { s += d; });
            res.on('end', () => {
                let j = null;
                try { j = JSON.parse(s); } catch (e) {}
                resolve({ status: res.statusCode, json: j, text: s });
            });
        });
        req.on('error', () => resolve({ status: 0, json: null, text: '' }));
        req.setTimeout(8000, () => { try { req.destroy(); } catch (e) {} });
        if (payload) req.write(payload);
        req.end();
    });
}

exports.main = async (event) => {
    const e = event && typeof event === 'object' ? event : {};
    if (e.action !== 'register') return { ok: false, err: 'unknown_action' };
    const code = typeof e.code === 'string' ? e.code.trim() : '';
    if (!code || code.length < 6 || code.length > 128) return { ok: false, err: 'bad_code' };
    if (!SECRET) return { ok: false, err: 'no_secret' };
    if (!PG_KEY) return { ok: false, err: 'no_pg_key' };

    const ss = await httpsJson('GET', 'https://api.weixin.qq.com/sns/jscode2session?appid=' + encodeURIComponent(APPID) + '&secret=' + encodeURIComponent(SECRET) + '&js_code=' + encodeURIComponent(code) + '&grant_type=authorization_code');
    const j = ss.json || {};
    if (!j.openid) return { ok: false, err: 'jscode2session', errcode: j.errcode || 0, errmsg: String(j.errmsg || '').slice(0, 120) };

    const row = {
        openid: String(j.openid).slice(0, 128),
        tmpl_id: typeof e.tmplId === 'string' ? e.tmplId.slice(0, 64) : '',
        ver: typeof e.ver === 'string' ? e.ver.slice(0, 32) : '',
        page: typeof e.page === 'string' ? e.page.slice(0, 128) : ''
    };
    const ins = await httpsJson('POST', PG_REST, row, { Authorization: 'Bearer ' + PG_KEY, Prefer: 'return=minimal' });
    if (ins.status < 200 || ins.status >= 300) return { ok: false, err: 'db', status: ins.status };
    return { ok: true };
};

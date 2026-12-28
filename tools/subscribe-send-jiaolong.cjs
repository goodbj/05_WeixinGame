#!/usr/bin/env node
/* 蛟龙大战 · 订阅消息「版本更新提醒」后台下发脚本（老泡儿 2026-12-29）
 *
 * 作用：读 CloudBase PostgreSQL 表 public.maze_subscriptions 里未消费的订阅记录（玩家点「新版本提醒」同意后，
 *      客户端 wx.login 拿 code 报给云函数 /subscribe 换 openid 入库），逐个调微信 subscribeMessage.send 下发，
 *      发完把记录标记 consumed_at / send_result。
 *
 * 用法：
 *   set WX_APPSECRET=xxx   （Windows PowerShell: $env:WX_APPSECRET='xxx'；或不设则从私有凭据 md 读）
 *   node tools/subscribe-send-jiaolong.cjs --version 1.0.2 --content "修了好友榜授权" --dry
 *   node tools/subscribe-send-jiaolong.cjs --version 1.0.2 --content "修了好友榜授权" --state trial --limit 3
 *   node tools/subscribe-send-jiaolong.cjs --to <openid> --version 1.0.2 --content "..." --dry   # 只发给一个人
 *
 * 参数：
 *   --version <ver>    版本号（模板 character_string1，≤32 字）
 *   --content <text>   更新内容（模板 thing7，≤20 字）
 *   --date <text>      更新日期（模板 date3，默认今天，如 2026年12月29日）
 *   --time <text>      更新时间（模板 time4，默认当前，如 10:30）
 *   --tip <text>       温馨提示（模板 thing5，≤20 字，默认「点开卡片即可更新游玩」）
 *   --template <id>    模板 ID（默认版本更新提醒模板）
 *   --state <state>    developer | trial | formal（默认 formal；体验版测试用 trial）
 *   --to <openid>      只发给指定 openid（不走数据库）
 *   --limit <n>        最多发多少条（默认 50）
 *   --dry              只打印请求体，不真发、不动数据库
 *
 * 环境变量：WX_APPSECRET（蛟龙大战正式号 AppSecret）、TCB_CLI_BIN（CloudBase CLI 3.11+ 路径）、
 *           XDG_CONFIG_HOME（CloudBase CLI 配置目录，默认 E:/AI/tools/cloudbase-cli/config）
 */
'use strict';
const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const https = require('https');

const APPID = 'wx9e9af85fa1dd2884';
const ENV_ID = 'central-tarsier-d0f203jsb0a65553';
const TMPL_ID = 'U7IDMYTysDtvHHNhcpGevAb1F3HBcReHtf4ae4blsYE';
const DEFAULT_SECRET_FILE = 'E:/AI/orca_workspaces/00_AI_Memory/AI_Memory_私有凭据/05_游戏/05_蛟龙大战-微信小程序AppID密钥.md';
const DEFAULT_TCB_BIN = 'E:/AI/tools/cloudbase-cli311/node_modules/@cloudbase/cli/bin/tcb';
const DEFAULT_XDG = 'E:/AI/tools/cloudbase-cli/config';

function parseArgs(argv) {
    const out = { state: 'formal', dry: false, limit: 50, template: TMPL_ID, to: '', date: '', time: '', tip: '点开卡片即可更新游玩' };
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        if (a === '--dry') { out.dry = true; continue; }
        if (a.startsWith('--')) {
            const k = a.slice(2), v = argv[i + 1];
            if (v === undefined || v.startsWith('--')) { out[k] = true; }
            else { out[k] = v; i++; }
        }
    }
    return out;
}

function readSecret() {
    if (process.env.WX_APPSECRET) return process.env.WX_APPSECRET.trim();
    try {
        const md = fs.readFileSync(DEFAULT_SECRET_FILE, 'utf8');
        const m = md.match(/AppSecret[^\n:：]*[:：]\s*([A-Za-z0-9]+)/);
        if (m && m[1]) return m[1];
    } catch (e) {}
    return '';
}

function shanghaiNow() {
    const parts = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date());
    const g = {};
    for (const p of parts) g[p.type] = p.value;
    return { date: g.year + '年' + g.month + '月' + g.day + '日', time: g.hour + ':' + g.minute };
}

function runTcbDb(sql) {
    const tcbBin = process.env.TCB_CLI_BIN || DEFAULT_TCB_BIN;
    if (!fs.existsSync(tcbBin)) throw new Error('找不到 CloudBase CLI：' + tcbBin);
    const env = Object.assign({}, process.env, { XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME || DEFAULT_XDG });
    const r = cp.spawnSync(process.execPath, [tcbBin, 'db', 'execute', '-e', ENV_ID, '--sql', sql, '--json'], { env, encoding: 'utf8', timeout: 120000 });
    const txt = ((r.stdout || '') + (r.stderr || '')).trim();
    const m = txt.match(/\{[\s\S]*"data"[\s\S]*\}/);
    if (!m) throw new Error('tcb db execute 无 JSON 输出：' + txt.slice(0, 300));
    const obj = JSON.parse(m[0]);
    const rows = (obj.data && obj.data.Rows) || [];
    return rows.map((s) => JSON.parse(s));
}

function getJson(url) {
    return new Promise((resolve, reject) => {
        https.get(url, (res) => {
            let s = '';
            res.on('data', (d) => { s += d; });
            res.on('end', () => { try { resolve(JSON.parse(s)); } catch (e) { reject(new Error('响应非 JSON: ' + s.slice(0, 200))); } });
        }).on('error', reject);
    });
}

function postJson(url, body) {
    return new Promise((resolve, reject) => {
        const payload = JSON.stringify(body);
        const req = https.request(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } }, (res) => {
            let s = '';
            res.on('data', (d) => { s += d; });
            res.on('end', () => { try { resolve(JSON.parse(s)); } catch (e) { reject(new Error('响应非 JSON: ' + s.slice(0, 200))); } });
        });
        req.on('error', reject);
        req.write(payload);
        req.end();
    });
}

async function main() {
    const args = parseArgs(process.argv.slice(2));
    const ver = String(args.version || '');
    const content = String(args.content || '');
    if (!ver) { console.error('缺少 --version <版本号>'); process.exit(2); }
    if (!content) { console.error('缺少 --content <更新内容>'); process.exit(2); }
    if (ver.length > 32) { console.error('--version 超过 32 字（character_string1 上限）'); process.exit(2); }
    if (content.length > 20) { console.error('--content 超过 20 字（thing7 上限）：' + content); process.exit(2); }
    if (args.tip && args.tip.length > 20) { console.error('--tip 超过 20 字（thing5 上限）：' + args.tip); process.exit(2); }
    const now = shanghaiNow();
    const data = {
        character_string1: { value: ver },
        thing7: { value: content },
        date3: { value: args.date || now.date },
        time4: { value: args.time || now.time },
        thing5: { value: args.tip || '点开卡片即可更新游玩' }
    };
    const tmpl = String(args.template);
    const state = String(args.state || 'formal');

    let targets = [];
    if (args.to) {
        targets = [{ id: 0, openid: String(args.to) }];
    } else {
        if (args.dry) {
            console.log(JSON.stringify({ dry: true, query: 'select id, openid from public.maze_subscriptions where consumed_at is null order by id limit ' + args.limit }, null, 2));
            return;
        }
        targets = runTcbDb('select id, openid from public.maze_subscriptions where consumed_at is null order by id limit ' + Math.max(1, Math.min(500, parseInt(args.limit, 10) || 50)));
    }
    if (!targets.length) { console.log('没有待下发的订阅记录（玩家还没点过「新版本提醒」同意，或都已发过）'); return; }

    console.log('待下发 ' + targets.length + ' 条；模板 ' + tmpl + '；state=' + state);
    if (args.dry) {
        console.log(JSON.stringify({ dry: true, api: 'POST /cgi-bin/message/subscribe/send', sample: { touser: targets[0].openid, template_id: tmpl, page: '', data, miniprogram_state: state, lang: 'zh_CN' } }, null, 2));
        return;
    }
    const secret = readSecret();
    if (!secret) { console.error('缺 WX_APPSECRET（环境变量或私有凭据 md）'); process.exit(2); }
    const tk = await getJson('https://api.weixin.qq.com/cgi-bin/token?grant_type=client_credential&appid=' + encodeURIComponent(APPID) + '&secret=' + encodeURIComponent(secret));
    if (!tk.access_token) { console.error('取 access_token 失败: ' + JSON.stringify(tk)); process.exit(1); }

    let ok = 0, consumed = 0, failed = 0;
    for (const t of targets) {
        const body = { touser: t.openid, template_id: tmpl, page: '', data, miniprogram_state: state, lang: 'zh_CN' };
        let res;
        try { res = await postJson('https://api.weixin.qq.com/cgi-bin/message/subscribe/send?access_token=' + encodeURIComponent(tk.access_token), body); }
        catch (e) { res = { errcode: -1, errmsg: e.message }; }
        const code = (res && res.errcode) || -1;
        const msg = ((res && res.errmsg) || '').slice(0, 120);
        console.log('openid=' + t.openid + ' id=' + t.id + ' → errcode=' + code + (msg ? ' ' + msg : ''));
        if (code === 0) ok++; else failed++;
        if (t.id) {
            const esc = (String(code) + ' ' + msg).replace(/'/g, "''").slice(0, 160);
            try {
                runTcbDb("update public.maze_subscriptions set consumed_at=now(), send_result='" + esc + "' where id=" + Number(t.id));
                if (code === 0 || code === 43101) consumed++; // 43101=用户未订阅/次数已用完，记录也该收口
            } catch (e) { console.error('标记消费失败 id=' + t.id + '：' + e.message); }
        }
    }
    console.log('完成：成功 ' + ok + '，失败 ' + failed + '，已标记 ' + consumed);
}

main().catch((e) => { console.error('下发异常: ' + (e && e.message || e)); process.exit(1); });

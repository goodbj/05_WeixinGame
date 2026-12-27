#!/usr/bin/env node
/* 乘法格斗王 · 订阅消息后台下发脚本（Issue #3 ①）
 *
 * 作用：调微信后台 subscribeMessage.send 给已订阅用户下发订阅消息（小游戏订阅消息一次性）。
 * 用法（凭据只走环境变量，禁止写进仓库）：
 *   set WX_APPSECRET=xxxx   （Windows cmd；PowerShell 用 $env:WX_APPSECRET='xxxx'）
 *   node tools/subscribe-send.cjs --to <openid> --template <模板ID> --data "{\"thing1\":{\"value\":\"新关卡\"}}"
 *   node tools/subscribe-send.cjs --code <wx.login 拿到的 code> --template <模板ID> --data "..."   // 自动换 openid
 *   node tools/subscribe-send.cjs --to <openid> --template <模板ID> --data "..." --dry              // 只打印请求体，不发
 *
 * 参数：
 *   --to <openid>         接收者 openid（与 --code 二选一）
 *   --code <js_code>      小游戏 wx.login() 返回的 code，自动走 jscode2session 换 openid
 *   --template <tmplId>   订阅消息模板 ID（MP 后台「订阅消息 → 我的模板」里拿）
 *   --data <json>         模板数据，键名按 MP 后台模板详情里的字段（thing1 / time2 / ...）
 *   --page <path>         可选：点卡片跳转页面（小游戏一般留空）
 *   --state <值>          developer | trial | formal（默认 formal；体验版测试用 trial）
 *   --dry                 只打印请求体，不真正下发（不消耗订阅次数）
 *
 * 环境变量：
 *   WX_APPID      小游戏 AppID，默认 wx128dc934d998db17（乘法格斗王正式号）
 *   WX_APPSECRET  小游戏 AppSecret（只放本机环境变量 / 私有凭据库，严禁入库）
 */
'use strict';
const https = require('https');

function parseArgs(argv) {
  const out = { state: 'formal', dry: false };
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
  const appid = process.env.WX_APPID || 'wx128dc934d998db17';
  const secret = process.env.WX_APPSECRET || '';
  if (!args.template || typeof args.template !== 'string') { console.error('缺少 --template <模板ID>'); process.exit(2); }
  if (!args.to && !args.code) { console.error('缺少 --to <openid> 或 --code <js_code>'); process.exit(2); }
  let data = {};
  if (args.data) {
    try { data = typeof args.data === 'string' ? JSON.parse(args.data) : args.data; }
    catch (e) { console.error('--data 不是合法 JSON: ' + e.message); process.exit(2); }
  }
  if (!Object.keys(data).length) { console.error('缺少 --data <模板数据 JSON>（键名照 MP 后台模板详情填）'); process.exit(2); }

  const body = {
    touser: args.to || '<openid>',
    template_id: args.template,
    data,
    miniprogram_state: args.state,
    lang: 'zh_CN'
  };
  if (args.page) body.page = args.page;

  if (args.dry) {
    console.log(JSON.stringify({ dry: true, api: 'POST /cgi-bin/message/subscribe/send', body }, null, 2));
    return;
  }
  if (!secret && !args['access-token']) { console.error('缺少环境变量 WX_APPSECRET（或 --access-token）'); process.exit(2); }

  let accessToken = args['access-token'];
  if (!accessToken) {
    const tk = await getJson('https://api.weixin.qq.com/cgi-bin/token?grant_type=client_credential&appid=' + encodeURIComponent(appid) + '&secret=' + encodeURIComponent(secret));
    if (!tk.access_token) { console.error('取 access_token 失败: ' + JSON.stringify(tk)); process.exit(1); }
    accessToken = tk.access_token;
  }

  if (!args.to && args.code) {
    const ss = await getJson('https://api.weixin.qq.com/sns/jscode2session?appid=' + encodeURIComponent(appid) + '&secret=' + encodeURIComponent(secret) + '&js_code=' + encodeURIComponent(args.code) + '&grant_type=authorization_code');
    if (!ss.openid) { console.error('code 换 openid 失败: ' + JSON.stringify(ss)); process.exit(1); }
    body.touser = ss.openid;
  }

  const res = await postJson('https://api.weixin.qq.com/cgi-bin/message/subscribe/send?access_token=' + encodeURIComponent(accessToken), body);
  console.log(JSON.stringify({ api: 'message/subscribe/send', touser: body.touser, template_id: body.template_id, result: res }, null, 2));
  // 0 = 成功；43101 = 用户拒绝/未订阅（一次性订阅已被消费或未点允许）；40003 = openid 非法；47003 = 模板参数不匹配
  if (res.errcode !== 0) process.exit(1);
}

main().catch((e) => { console.error('下发异常: ' + (e && e.message || e)); process.exit(1); });

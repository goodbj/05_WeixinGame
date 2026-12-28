#!/usr/bin/env node
/* 蛟龙大战 · 订阅消息登记云函数部署脚本（老泡儿 2026-12-29）
 *
 * 作用：把 cloud/mazeSubscribe 部署到 CloudBase 环境并挂 HTTP 网关路由 /subscribe，
 *      供小游戏客户端 wx.login 拿 code 后 POST { action:'register', code, tmplId, ver } 登记 openid。
 *
 * 用法：
 *   node tools/deploy-maze-subscribe.cjs                       # AppSecret 从默认私有凭据 md 读
 *   set WX_APPSECRET=xxx && node tools/deploy-maze-subscribe.cjs   # 或走环境变量（Windows PowerShell: $env:WX_APPSECRET='xxx'）
 *   node tools/deploy-maze-subscribe.cjs --secret-file <路径>  # 指定私有凭据 md
 *   node tools/deploy-maze-subscribe.cjs --skip-route          # 只部署函数，不动网关路由
 *
 * 说明：
 *   - 需要 CloudBase CLI 3.11.0+（3.10.1 的 fn deploy 有 bug：error.relatedDocs is not iterable）；
 *     默认用 E:/AI/tools/cloudbase-cli311，可用环境变量 TCB_CLI_BIN 覆盖。
 *   - 凭据只走环境变量 / 私有凭据库，cloudbaserc.json 写在临时目录，不进 git。
 *   - 表 public.maze_subscriptions 建表/授权 SQL 见 docs/蛟龙大战-订阅消息发送端说明.md。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const cp = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const ENV_ID = 'central-tarsier-d0f203jsb0a65553';
const FN_NAME = 'mazeSubscribe';
const ROUTE_PATH = '/subscribe';
const APPID = 'wx9e9af85fa1dd2884';
const DEFAULT_SECRET_FILE = 'E:/AI/orca_workspaces/00_AI_Memory/AI_Memory_私有凭据/05_游戏/05_蛟龙大战-微信小程序AppID密钥.md';
const DEFAULT_TCB_BIN = 'E:/AI/tools/cloudbase-cli311/node_modules/@cloudbase/cli/bin/tcb';
const DEFAULT_XDG = 'E:/AI/tools/cloudbase-cli/config';

function parseArgs(argv) {
    const out = { skipRoute: false, secretFile: '' };
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        if (a === '--skip-route') out.skipRoute = true;
        else if (a === '--secret-file') { out.secretFile = argv[++i] || ''; }
    }
    return out;
}

function readSecret(args) {
    if (process.env.WX_APPSECRET) return process.env.WX_APPSECRET.trim();
    const file = args.secretFile || DEFAULT_SECRET_FILE;
    try {
        const md = fs.readFileSync(file, 'utf8');
        const m = md.match(/AppSecret[^\n:：]*[:：]\s*([A-Za-z0-9]+)/);
        if (m && m[1]) return m[1];
    } catch (e) {}
    return '';
}

function readPgAnonKey() {
    try {
        const js = fs.readFileSync(path.join(ROOT, 'tools', 'game-visits.js'), 'utf8');
        const m = js.match(/var KEY = '([^']+)'/);
        if (m && m[1]) return m[1];
    } catch (e) {}
    return '';
}

function runTcb(tcbBin, argv, cwd) {
    const env = Object.assign({}, process.env, { XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME || DEFAULT_XDG });
    const r = cp.spawnSync(process.execPath, [tcbBin].concat(argv), { cwd, env, encoding: 'utf8', timeout: 180000 });
    return { code: r.status, out: ((r.stdout || '') + (r.stderr || '')).trim() };
}

function main() {
    const args = parseArgs(process.argv.slice(2));
    const secret = readSecret(args);
    const pgKey = readPgAnonKey();
    if (!secret) { console.error('缺 WX_APPSECRET（环境变量或 --secret-file）'); process.exit(2); }
    if (!pgKey) { console.error('没从 tools/game-visits.js 读到 PG anon publish_key'); process.exit(2); }
    const tcbBin = process.env.TCB_CLI_BIN || DEFAULT_TCB_BIN;
    if (!fs.existsSync(tcbBin)) { console.error('找不到 CloudBase CLI：' + tcbBin + '（需要 3.11.0+）'); process.exit(2); }

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'maze-sub-'));
    const fnDir = path.join(tmp, FN_NAME);
    fs.mkdirSync(fnDir, { recursive: true });
    for (const f of ['index.js', 'package.json']) {
        fs.copyFileSync(path.join(ROOT, 'cloud', FN_NAME, f), path.join(fnDir, f));
    }
    // 注意：cloudbaserc.json 只用来推配置（tcb config update fn），不参与 fn deploy ——
    // 3.11.0 带配置文件部署会报 error.relatedDocs is not iterable；无配置部署正常。
    // 所以顺序必须是：先部署代码（tmp 里没有 cloudbaserc.json）→ 再写配置文件推环境变量。
    const rc = {
        envId: ENV_ID,
        functionRoot: './',
        functions: [{
            name: FN_NAME,
            handler: 'index.main',
            timeout: 10,
            memorySize: 1024,
            envVariables: { MAZE_APP_ID: APPID, MAZE_APP_SECRET: secret, MAZE_PG_KEY: pgKey }
        }]
    };

    try {
        const d = runTcb(tcbBin, ['fn', 'deploy', FN_NAME, '--force', '--cwd', tmp], tmp);
        console.log(d.out.split('\n').slice(-6).join('\n'));
        if (d.code !== 0) { console.error('云函数部署失败'); process.exit(1); }
        fs.writeFileSync(path.join(tmp, 'cloudbaserc.json'), JSON.stringify(rc, null, 2));
        const c = runTcb(tcbBin, ['config', 'update', 'fn', FN_NAME, '--cwd', tmp, '--json'], tmp);
        if (c.code !== 0) { console.error('云函数配置（环境变量）推送失败：\n' + c.out); process.exit(1); }
        console.log('环境变量已推送（MAZE_APP_ID / MAZE_APP_SECRET / MAZE_PG_KEY）');
        if (!args.skipRoute) {
            const r = runTcb(tcbBin, ['gateway', 'route', 'add', '-e', ENV_ID, '--path', ROUTE_PATH, '--target', 'function:' + FN_NAME, '--yes', '--cwd', tmp], tmp);
            console.log(r.out.split('\n').slice(-6).join('\n'));
            if (r.code !== 0 && !/已存在|exist/i.test(r.out)) { console.error('网关路由创建失败（若已存在可忽略）'); }
        }
        console.log('完成：https://' + ENV_ID + '-1315625949.ap-shanghai.app.tcloudbase.com' + ROUTE_PATH);
    } finally {
        try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {}
    }
}

main();

/* 临时预览静态服务：只给 tools/preview-wx.html 截图用 */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const root = path.resolve(__dirname, '..');
const ENV_FILE = path.join(root, 'tuning.env');
const GAME_JS = path.join(root, 'game.js');
const BUILD_SCRIPT = path.join(root, 'scripts', 'build-wechat-v1_1.js');

const types = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.mp3': 'audio/mpeg',
};

// 启动时检查：如果 tuning.env 比 game.js 新，先构建一次
function maybeRebuild(reason) {
    try {
        const envStat = fs.statSync(ENV_FILE);
        const gameStat = fs.statSync(GAME_JS);
        if (envStat.mtimeMs > gameStat.mtimeMs) {
            console.log(`[rebuild] ${reason} → 重新构建 game.js`);
            const out = execFileSync(process.execPath, [BUILD_SCRIPT], { cwd: root, encoding: 'utf8' });
            console.log('[rebuild] 构建完成:', out.trim().split('\n').pop());
        }
    } catch (e) {
        console.error('[rebuild] 构建失败:', e.message);
    }
}

// 启动时先检查一次
maybeRebuild('启动时 tuning.env 比 game.js 新');

// 盯 tuning.env 变化，改动后自动重建（防抖 200ms）
let rebuildTimer = null;
fs.watchFile(ENV_FILE, { interval: 500 }, (cur, prev) => {
    if (cur.mtimeMs === prev.mtimeMs) return;
    if (rebuildTimer) clearTimeout(rebuildTimer);
    rebuildTimer = setTimeout(() => {
        maybeRebuild('tuning.env 已改动');
        rebuildTimer = null;
    }, 200);
});

http.createServer((req, res) => {
    let p = decodeURIComponent((req.url || '/').split('?')[0]);
    if (p === '/') p = '/tools/preview-wx.html';
    const f = path.join(root, p);
    if (!f.startsWith(root)) { res.writeHead(403); res.end('forbidden'); return; }
    fs.readFile(f, (err, buf) => {
        if (err) { res.writeHead(404); res.end('not found'); return; }
        res.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' });
        res.end(buf);
    });
}).listen(4180, '127.0.0.1', () => console.log('preview on http://127.0.0.1:4180/tools/preview-wx.html'));

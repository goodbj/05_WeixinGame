/* 临时预览静态服务：只给 tools/preview-wx.html 截图用 */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const root = path.resolve(__dirname, '..');
const types = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.mp3': 'audio/mpeg',
};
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

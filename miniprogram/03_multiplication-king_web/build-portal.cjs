/**
 * Portal 出包脚本：index.html + 英文 description + icon → 带版本号/语种数的 zip
 * 用法：node build-portal.cjs
 * 产物：portal/index.html、multiplication-king-web-v<版本>-<语种数>langs.zip（放 03_multiplication-king_web/）
 *
 * 单一真源：portal/index.html 由 乘法格斗王-西部枪战_deepseek_v4.1.html 生成，
 * 唯一差异是 DEFAULT_LANG 'zh' → 'auto'（门户版按浏览器语言自动选语种，不认识回落英文）。
 * zip 用纯 Node（zlib.deflateRawSync）写的标准 ZIP，零外部依赖。
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const DIR = __dirname;
const SRC = path.join(DIR, '乘法格斗王-西部枪战_deepseek_v4.1.html');
const PORTAL = path.join(DIR, 'portal');

function crc32(buf) {
  let crc = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) {
    let c = (crc ^ buf[i]) & 0xFF;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (c >>> 1) ^ 0xEDB88320 : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xFFFFFFFF) >>> 0;
}

function makeZip(entries) {
  const chunks = [];
  const central = [];
  let offset = 0;
  const DOS_TIME = 0;
  const DOS_DATE = ((2027 - 1980) << 9) | (1 << 5) | 1; // 2027-01-01，固定时间戳保证可复现
  for (const e of entries) {
    const name = Buffer.from(e.name, 'utf8');
    const data = Buffer.isBuffer(e.data) ? e.data : Buffer.from(e.data);
    const comp = zlib.deflateRawSync(data, { level: 9 });
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // UTF-8 文件名
    local.writeUInt16LE(8, 8);      // deflate
    local.writeUInt16LE(DOS_TIME, 10);
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(comp.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    chunks.push(local, name, comp);
    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0);
    cen.writeUInt16LE(20, 4);
    cen.writeUInt16LE(20, 6);
    cen.writeUInt16LE(0x0800, 8);
    cen.writeUInt16LE(8, 10);
    cen.writeUInt16LE(DOS_TIME, 12);
    cen.writeUInt16LE(DOS_DATE, 14);
    cen.writeUInt32LE(crc, 16);
    cen.writeUInt32LE(comp.length, 20);
    cen.writeUInt32LE(data.length, 24);
    cen.writeUInt16LE(name.length, 28);
    cen.writeUInt16LE(0, 30);
    cen.writeUInt16LE(0, 32);
    cen.writeUInt16LE(0, 34);
    cen.writeUInt16LE(0, 36);
    cen.writeUInt32LE(0, 38);
    cen.writeUInt32LE(offset, 42);
    central.push(cen, name);
    offset += local.length + name.length + comp.length;
  }
  const centralBuf = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);
  return Buffer.concat([...chunks, centralBuf, eocd]);
}

function main() {
  const src = fs.readFileSync(SRC, 'utf8');
  const verM = src.match(/const GAME_VERSION = '([^']+)'/);
  if (!verM) throw new Error('源码缺 GAME_VERSION');
  const version = verM[1];
  const langM = src.match(/const SUPPORTED_LANGS = \[([^\]]+)\]/);
  if (!langM) throw new Error('源码缺 SUPPORTED_LANGS');
  const langs = langM[1].split(',').map(s => s.trim().replace(/^['"]|['"]$/g, '')).filter(Boolean);
  const marker = "const DEFAULT_LANG = 'zh';";
  if (src.split(marker).length - 1 !== 1) throw new Error('DEFAULT_LANG 标记不是恰好一处，拒绝构建');
  const portalHtml = src.replace(marker, "const DEFAULT_LANG = 'auto';");
  if (portalHtml.includes('game-visits')) throw new Error('portal 包不得含 game-visits');

  fs.mkdirSync(PORTAL, { recursive: true });
  fs.writeFileSync(path.join(PORTAL, 'index.html'), portalHtml, 'utf8');

  const descPath = path.join(PORTAL, 'description.txt');
  const iconPath = path.join(PORTAL, 'icon.png');
  if (!fs.existsSync(descPath)) throw new Error('缺 portal/description.txt');
  if (!fs.existsSync(iconPath)) throw new Error('缺 portal/icon.png（先跑 python make_portal_icon.py）');

  const entries = [
    { name: 'index.html', data: Buffer.from(portalHtml, 'utf8') },
    { name: 'description.txt', data: fs.readFileSync(descPath) },
    { name: 'icon.png', data: fs.readFileSync(iconPath) },
  ];
  const zipName = `multiplication-king-web-v${version}-${langs.length}langs.zip`;
  const zipPath = path.join(DIR, zipName);
  fs.writeFileSync(zipPath, makeZip(entries));

  console.log(JSON.stringify({
    ok: true,
    version,
    languages: langs,
    portalIndex: path.join(PORTAL, 'index.html'),
    zip: zipPath,
    zipBytes: fs.statSync(zipPath).size,
    entries: entries.map(e => ({ name: e.name, bytes: e.data.length })),
  }, null, 2));
}

main();

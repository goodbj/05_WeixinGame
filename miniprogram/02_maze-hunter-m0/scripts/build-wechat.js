/**
 * 把 tsc 输出的 ESM 模块拼成单个 game.js（微信小游戏不原生支持 ESM import）。
 * 做法：按依赖顺序剥离 import/export 关键字后拼接，命名冲突由 src 的模块边界保证。
 * 产物仅用于 M0 原型；M1 可换正式打包器。
 */
const fs = require('fs');
const path = require('path');

const root = process.cwd();
const outDir = path.join(root, 'build', 'tsc');
const gameDir = path.join(root, 'game');

if (!fs.existsSync(outDir)) {
  console.error('未找到 tsc 输出，请先运行 tsc');
  process.exit(1);
}

const order = [
  'constants.js',
  'audio.js',
  'map/maps.js',
  'game/game.js',
  'platform.js',
  'render.js',
  'main.js',
];

const header = `/*
 * 蛟龙大战 M0 — 构建产物（由 scripts/build-wechat.js 生成，勿手改）
 * 单文件入口：微信小游戏 game.js / 浏览器 game.js
 */
(function () {
'use strict';
`;

const footer = `\n})();\n`;

const parts = [header];
for (const rel of order) {
  const file = path.join(outDir, rel);
  if (!fs.existsSync(file)) {
    console.error(`缺少模块: ${rel}`);
    process.exit(1);
  }
  let src = fs.readFileSync(file, 'utf8');
  // ESM -> 单作用域：去掉 import/export 声明；双端产物无循环依赖。
  src = src.replace(/^import\s+.*?;\s*$/gm, '');
  src = src.replace(/^export\s+(?=(const|let|var|function|class|interface|type)\b)/gm, '');
  src = src.replace(/^export\s*\{[^}]*\};?\s*$/gm, '');
  src = src.replace(/\bimport\('\.\/platform'\)\['createSurface'\]/g, 'createSurface');
  // 类型别名/接口已在 tsc 输出中消除，无需处理。
  parts.push(`\n/* ==== ${rel} ==== */\n${src}\n`);
}
parts.push(footer);
const bundle = parts.join('');

fs.mkdirSync(gameDir, { recursive: true });
const target = path.join(gameDir, 'game.js');
fs.writeFileSync(target, bundle, 'utf8');
// 微信小游戏入口固定为根目录 game.js：生成一行转发，把逻辑指到打包产物。
const entryTarget = path.join(root, 'game.js');
const entry = `// 微信小游戏入口（构建产物，由 scripts/build-wechat.js 生成，勿手改）\n// 微信要求入口文件在项目根目录，逻辑本体重在 game/game.js。\nrequire('./game/game.js');\n`;
fs.writeFileSync(entryTarget, entry, 'utf8');
// browser/index.html 也引用同一份，保证双端跑的是同一构建产物。
const browserDir = path.join(root, 'browser');
fs.mkdirSync(browserDir, { recursive: true });
fs.writeFileSync(path.join(browserDir, 'game.js'), bundle, 'utf8');
console.log(`构建完成: ${target} (${(bundle.length / 1024).toFixed(1)} KB)`);

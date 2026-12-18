/**
 * 兰顿蚂蚁 — 微信小游戏构建（把 src/ 的 ESM 模块拼成单文件 game.js）
 * 微信小游戏运行时不支持原生 ES module import/export，需先拼成单作用域。
 * 做法：按依赖顺序剥离 import/export 关键字后拼接；模块边界保证无命名冲突。
 * 产物只用于微信小游戏原型；M1 可换正式打包器。
 *
 * 用法：node m0/scripts/build-wechat.js（从 01_LangtonsAnt/ 根目录执行）
 * 输出：../game.js（微信开发者工具导入 01_LangtonsAnt/ 根目录即可）
 */
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const srcDir = path.join(root, 'src');
const outDir = path.join(root, '..');

const order = [
  'engine.js',     // 纯规则引擎，无依赖
  'platform.js',   // 双端适配（微信/浏览器 surface + 双端存储）
  'levels.js',     // 关卡系统，依赖 engine + platform
  'challenge.js',  // 每日挑战/图鉴/分享卡，依赖 engine + platform
  'main.js',       // 主循环 + UI，依赖以上全部
];

const header = `/*
 * 兰顿蚂蚁 M0 — 微信小游戏构建产物（由 m0/scripts/build-wechat.js 生成，勿手改）
 * 演化规则一字未改：白右黑左、翻色、前进一格；纯白起步。
 */
(function () {
'use strict';
`;

const footer = `\n})();\n`;

const parts = [header];
for (const rel of order) {
  const file = path.join(srcDir, rel);
  if (!fs.existsSync(file)) {
    console.error(`缺少模块: ${rel}`);
    process.exit(1);
  }
  let src = fs.readFileSync(file, 'utf8');
  // ESM -> 单作用域：去掉 import/export 声明（源码无循环依赖，剥离后顺序即依赖序）
  // 多行 import（{...\n} from '...';）也一并剥掉；export 直接剥行首关键字（含 export async function 等）
  src = src.replace(/^import\s+[\s\S]*?;\s*$/gm, '');
  src = src.replace(/^export\s+/gm, '');
  parts.push(`\n/* ===== ${rel} ===== */\n${src}\n`);
}
parts.push(footer);

const bundle = parts.join('');
fs.mkdirSync(outDir, { recursive: true });
const target = path.join(outDir, 'game.js');
fs.writeFileSync(target, bundle, 'utf8');
console.log(`构建完成: ${target} (${(bundle.length / 1024).toFixed(1)} KB)`);

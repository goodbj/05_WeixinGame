#!/usr/bin/env node
/**
 * 蛟龙大战微信版 · 游戏深度保护（代码加固）流水线最后一步
 *
 * 流程：改源码 → 重建（node scripts/build-wechat-v1_1.js）→ 本脚本加固
 *   加固走微信官方 CLI（minigame-code-fortify-cli，服务端混淆 + 文件水印），
 *   配置见同目录 ../code.fortify.config.json（代码混淆等级 3 高 + 文件水印，目标 game.js）。
 *
 * 产物输出到 workDir 之外：<05_WeixinGame>/fortify_output/02_maze-hunter-m0_v1_1_wechat/
 *   game.js + game.js.map（sourcemap 敏感，不入 git；提审时两个一起传，map 放同目录）。
 *   原 game.js 不动（= 加固前备份）；已加固代码带 WXAG_OBF_PLUGIN_BY_ 标记，不可再改。
 *
 * 密钥：id_rsa.conf（appid + RSA 私钥）放小游戏工程之外，真源在
 *   E:/AI/orca_workspaces/00_AI_Memory/AI_Memory_私有凭据/05_游戏/05_蛟龙大战-id_rsa.conf
 *   可用环境变量 MAZE_FORTIFY_SECRET 覆盖路径。
 *   对应公钥需先在 MP 后台「开发支持 → 研发工具箱 → 密钥管理 → 代码加固」配置（管理员扫码）。
 *
 * 用法：node scripts/fortify-wechat.js [--work-dir <小游戏目录>] [--out-dir <输出目录>]
 *       （默认 workDir = 本脚本上一级目录）
 */
'use strict';
const fs = require('fs');
const path = require('path');

const GAME_DIR = path.resolve(__dirname, '..');
const REPO_ROOT = path.resolve(GAME_DIR, '..', '..');
const DEFAULT_OUT_DIR = path.join(REPO_ROOT, 'fortify_output', '02_maze-hunter-m0_v1_1_wechat');
const DEFAULT_SECRET = 'E:/AI/orca_workspaces/00_AI_Memory/AI_Memory_私有凭据/05_游戏/05_蛟龙大战-id_rsa.conf';
const FORTIFIED_MARK = 'WXAG_OBF_PLUGIN_BY_';

function arg(name, fallback) {
    const i = process.argv.indexOf(name);
    return i >= 0 && process.argv[i + 1] ? path.resolve(process.argv[i + 1]) : fallback;
}

(async () => {
    const workDir = arg('--work-dir', GAME_DIR);
    const outDir = arg('--out-dir', DEFAULT_OUT_DIR);
    const secretConfigPath = process.env.MAZE_FORTIFY_SECRET || DEFAULT_SECRET;
    const gameJs = path.join(workDir, 'game.js');

    if (!fs.existsSync(gameJs)) {
        console.error('[fortify] 找不到 ' + gameJs + '，先跑构建：node scripts/build-wechat-v1_1.js');
        process.exit(1);
    }
    const src = fs.readFileSync(gameJs, 'utf8');
    if (src.indexOf(FORTIFIED_MARK) !== -1) {
        console.error('[fortify] game.js 已是加固产物（含 ' + FORTIFIED_MARK + ' 标记），不可重复加固/改动；请重新构建明文 game.js 后再加固。');
        process.exit(1);
    }
    if (/\beval\s*\(|\bwith\s*\(/.test(src)) {
        console.error('[fortify] game.js 含 eval/with，加固会被拒；先清掉这些语法。');
        process.exit(1);
    }
    if (!fs.existsSync(secretConfigPath)) {
        console.error('[fortify] 找不到密钥配置 ' + secretConfigPath + '（可用 MAZE_FORTIFY_SECRET 指定）。');
        process.exit(1);
    }
    if (path.resolve(outDir) === path.resolve(workDir)) {
        console.error('[fortify] outputDir 不能等于 workDir（会覆盖原码）。');
        process.exit(1);
    }

    let protect;
    try {
        ({ protect } = require('minigame-code-fortify-cli'));
    } catch (e) {
        console.error('[fortify] 未安装 minigame-code-fortify-cli：在 ' + REPO_ROOT + ' 下跑 npm i minigame-code-fortify-cli');
        process.exit(1);
    }

    console.log('[fortify] workDir =', workDir);
    console.log('[fortify] outputDir =', outDir);
    console.log('[fortify] secretConfig =', secretConfigPath);
    console.log('[fortify] 配置：代码混淆 level 3（高）+ 文件水印，目标 game.js');

    const ok = await protect(workDir, outDir, {
        secretConfigPath,
        protectConfigPath: path.join(workDir, 'code.fortify.config.json'),
        networkOptions: { timeout_minute: Number(process.env.MAZE_FORTIFY_TIMEOUT || 30) },
    });
    if (!ok) {
        console.error('[fortify] 加固失败（见上方 [ERROR]）');
        process.exit(1);
    }
    const outJs = path.join(outDir, 'game.js');
    const outMap = path.join(outDir, 'game.js.map');
    for (const f of [outJs, outMap]) {
        if (!fs.existsSync(f)) {
            console.error('[fortify] 缺少产物 ' + f);
            process.exit(1);
        }
    }
    console.log('[fortify] 加固完成：');
    console.log('  ' + outJs + ' (' + fs.statSync(outJs).size + ' 字节)');
    console.log('  ' + outMap + ' (' + fs.statSync(outMap).size + ' 字节)');
    console.log('[fortify] 下一步：把输出目录的 game.js + game.js.map 一起上传提审；冒烟：node tools/smoke-test.js（MAZE_GAME_JS 指到加固产物）');
})().catch((e) => {
    console.error('[fortify] 未预期错误：', e && e.stack || e);
    process.exit(1);
});

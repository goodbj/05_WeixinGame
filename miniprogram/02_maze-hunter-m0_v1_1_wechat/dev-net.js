/**
 * 蛟龙大战 · 单机/联网后台配置开关（构建恒内联进 game.js，一个包不分叉）
 *
 * netEnabled 是唯一开关：
 *   false → 纯单机（离线练习 / 送审微信小游戏用这个：不创建 devNet、不连任何服务器）
 *   true  → 单机+联网都带：进游戏尝试连常开地图，连不上/断线自动回退单机，不卡死
 *
 * 联网联调步骤：
 *   1) netEnabled 改 true
 *   2) 把 host 改成电脑上跑 local-relay.js 的局域网 IP（ipconfig 查 IPv4 Address）
 *   3) roomId 填一样才进同一房间（默认 7788 = 常开地图）
 *   4) 重跑构建：node scripts/build-wechat-v1_1.js
 *   5) 微信开发者工具 → 详情 → 本地设置 → 勾「不校验合法域名...」→ 预览/真机调试
 */
if (typeof globalThis !== 'undefined') {
    globalThis.__MAZE_DEV_NET = {
        netEnabled: false,
        host: 'ws://192.168.1.5:8787/ws',
        roomId: '7788',
        // 单机大地图试玩开关：true → 单机也按 mapCols/mapRows 生成地图，相机自动跟随；
        // 13×17 标准地图时相机保持静止。送审前改回 false 重建。
        singleMapTest: false,
        mapCols: 26,
        mapRows: 34,
    };
}

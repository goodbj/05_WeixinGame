/**
 * 蛟龙大战 · 本地联调配置（仅开发用，发布包忽略本文件）
 *
 * 两台手机连同一个 WiFi 时，把 host 改成电脑上跑 local-relay.js 的局域网 IP。
 * 查本机局域网 IP：Windows 命令行执行 ipconfig，找「IPv4 Address」如 192.168.1.5。
 * 两边 roomId 填一样才会进同一房间，各自会拿到不同 playerId。
 *
 * 用法：微信开发者工具打开本项目 → 详情 → 本地设置 → 勾「不校验合法域名...」
 *      → 预览/真机调试，两台手机扫码即可。
 */
if (typeof globalThis !== 'undefined') {
    globalThis.__MAZE_DEV_NET = {
        host: 'ws://192.168.1.5:8787/ws',
        roomId: '7788',
    };
}

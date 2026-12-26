/**
 * 蛟龙大战 · 网络版房间配置（服务端权威读取；单机不走这里，单机永远是 13×17 / 3 在场 / 10 总数量）
 *
 * 改完这个文件要重启 local-relay.js 才生效（房间在创建时按当时配置生成地图）。
 * 客户端不用改：地图尺寸跟着服务器下发的 mazeRows 走，地图比屏幕大时客户端自动开摄像机跟随。
 *
 * 字段说明：
 *   mapCols         地图列数（含边框一圈；单机尺寸 = 13）
 *   mapRows         地图行数（含边框一圈；单机尺寸 = 17）
 *   enemiesOnField  场上同时在场 NPC 数（单机 = 3）
 *   npcTotal        本局 NPC 总数量 = 击杀胜利门槛（单机 = 10）
 *
 * 例：地图扩一倍（13×17 → 26×34）时，按面积 4 倍把在场/总数往上抬，人多也不挤。
 */
'use strict';

const NET_CONFIG = {
    mapCols: 26,
    mapRows: 34,
    enemiesOnField: 6,
    npcTotal: 30,
};

/** 兜底夹紧：配置写错/写离谱也不让服务端起不来 */
function sanitizeNetConfig(cfg) {
    const c = Object.assign({}, NET_CONFIG, cfg || {});
    const int = (v, d, min, max) => {
        const n = Math.floor(Number(v));
        return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : d;
    };
    return {
        mapCols: int(c.mapCols, NET_CONFIG.mapCols, 9, 51),
        mapRows: int(c.mapRows, NET_CONFIG.mapRows, 11, 61),
        enemiesOnField: int(c.enemiesOnField, NET_CONFIG.enemiesOnField, 1, 20),
        npcTotal: int(c.npcTotal, NET_CONFIG.npcTotal, 1, 200),
    };
}

module.exports = { NET_CONFIG, sanitizeNetConfig };

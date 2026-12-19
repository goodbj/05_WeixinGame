/*
 * 迷阵猎手 M0 — 构建产物（由 scripts/build-wechat.js 生成，勿手改）
 * 单文件入口：微信小游戏 game.js / 浏览器 game.js
 */
(function () {
'use strict';

/* ==== constants.js ==== */
/** 策划案 §4.3 数值基准（M0 不擅自改，手感调优留 M1）。 */
const TUNING = {
    initialLength: 5,
    maxLength: 18,
    killBonus: 2,
    hitShrink: 1,
    fruitBonus: 1,
    fruitIntervalMin: 8,
    fruitIntervalMax: 12,
    speedFast: 3.5, // 格/秒，5 节
    speedSlow: 2.2, // 格/秒，18 节
    fireCooldown: 0.6, // 秒
    bulletSpeed: 9, // 格/秒
    enemyInitialLength: 6, // 敌人初长（策划案未硬性规定；M0 取略长于玩家，保留压迫感）
    enemyFireMin: 2.2, // 秒，敌方不定时开炮间隔下限
    enemyFireMax: 4.5, // 秒，敌方不定时开炮间隔上限
    enemyMinLength: 1,
    respawnInvincible: 1.2, // 秒
    matchSeconds: 75,
};
const CELL = 24; // 逻辑格边长（像素）
const MAP_COLS = 17; // 奇数格，走廊对齐
const MAP_ROWS = 13; // 奇数格
const VIEW_W = MAP_COLS * CELL;
const VIEW_H = MAP_ROWS * CELL + 64 + 64; // 顶部 HUD 64px + 底部操作栏 64px
const DIRECTIONS = [
    { x: 1, y: 0 }, { x: -1, y: 0 }, { x: 0, y: 1 }, { x: 0, y: -1 },
];
/** 体型 → 速度：线性插值，短快长慢。 */
function speedForLength(length) {
    const t = Math.min(1, Math.max(0, (length - TUNING.initialLength) / (TUNING.maxLength - TUNING.initialLength)));
    return TUNING.speedFast + (TUNING.speedSlow - TUNING.speedFast) * t;
}
function keyOf(x, y) {
    return `${x},${y}`;
}


/* ==== audio.js ==== */
function createSfx() {
    let ctx = null;
    let failed = false;
    const ensure = () => {
        if (failed)
            return null;
        try {
            if (!ctx) {
                const Ctor = globalThis.AudioContext;
                if (!Ctor) {
                    failed = true;
                    return null;
                }
                ctx = new Ctor();
            }
            if (ctx.state === 'suspended')
                void ctx.resume();
            return ctx;
        }
        catch {
            failed = true;
            return null;
        }
    };
    const blip = (freq, dur, type, gain, slideTo) => {
        const ac = ensure();
        if (!ac)
            return;
        try {
            const osc = ac.createOscillator();
            const g = ac.createGain();
            const t0 = ac.currentTime;
            osc.type = type;
            osc.frequency.setValueAtTime(freq, t0);
            if (slideTo !== undefined)
                osc.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
            g.gain.setValueAtTime(gain, t0);
            g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
            osc.connect(g);
            g.connect(ac.destination);
            osc.start(t0);
            osc.stop(t0 + dur + 0.02);
        }
        catch { /* 音频失败不影响玩法 */ }
    };
    return {
        unlock() { ensure(); },
        play(name) {
            switch (name) {
                case 'shoot':
                    blip(880, 0.08, 'square', 0.05, 440);
                    break;
                case 'hit':
                    blip(300, 0.1, 'sawtooth', 0.07, 180);
                    break;
                case 'kill':
                    blip(520, 0.25, 'triangle', 0.09, 130);
                    break;
                case 'fruit':
                    blip(660, 0.12, 'sine', 0.08, 990);
                    break;
                case 'death':
                    blip(220, 0.6, 'sawtooth', 0.09, 55);
                    break;
                case 'victory':
                    blip(523, 0.4, 'triangle', 0.08, 1046);
                    break;
            }
        },
    };
}


/* ==== map/maps.js ==== */
const M1 = [
    '.#.......#.......',
    '.#.#.#.#.#.#.#.#.',
    '.#.#...#.#.#...#.',
    '.#.#####.#####.#.',
    '...#...#.#...#.#.',
    '###....#.#.#.#.##',
    '.........#.#.#...',
    '.##.##.#.#.#.#.#.',
    '.....#.#.#.#.#.#.',
    '.#.#.#.#.#.#.###.',
    '.#.#...#...#...#.',
    '.#.###########.#.',
    '.#...............',
];
const M2 = [
    '.#...#.....#.....',
    '.#.#.###...#.###.',
    '...#.#...#...#...',
    '###..#.#.#.###.#.',
    '...#...#.#...#.#.',
    '.#######.###...#.',
    '.......#...#.#.#.',
    '######.###.#.#.#.',
    '.........#.#.#.#.',
    '.#######.#.###.#.',
    '.#.....#.#.#...#.',
    '.#.###.###.#.###.',
    '.....#.......#...',
];
const M3 = [
    '.......#.....#...',
    '####.#.#.##..###.',
    '.......#...#...#.',
    '.###.#.#.#..##.#.',
    '.#...#.#.#.......',
    '##.###.#####.###.',
    '...#...#...#.#...',
    '.#.#.###...#...##',
    '.#.#.#.......#.#.',
    '.###.#.#######.#.',
    '.#.......#...#.#.',
    '.#.#####.#.###.#.',
    '.........#.......',
];
const MAP_TEMPLATES = [
    {
        id: 'star-lane',
        name: '星桥回廊',
        rows: M1,
        playerSpawn: [1, 6],
        enemySpawns: [[15, 6], [15, 12], [13, 10]],
    },
    {
        id: 'crystal-weave',
        name: '晶格织道',
        rows: M2,
        playerSpawn: [1, 6],
        enemySpawns: [[15, 12], [1, 12], [13, 10]],
    },
    {
        id: 'nebula-knot',
        name: '云渊岔口',
        rows: M3,
        playerSpawn: [1, 6],
        enemySpawns: [[15, 6], [1, 12], [15, 12]],
    },
];
/** 去死路：迭代打通死端墙格，使每个开放格至少 2 个出口（确定性结果，自测可复现）。 */
function loopify(rows) {
    const g = rows.map((r) => r.split(''));
    const H = g.length;
    const W = g[0].length;
    const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    const isOpen = (x, y) => x >= 0 && y >= 0 && x < W && y < H && g[y][x] === '.';
    let changed = true;
    while (changed) {
        changed = false;
        scan: for (let y = 0; y < H; y++) {
            for (let x = 0; x < W; x++) {
                if (!isOpen(x, y))
                    continue;
                let exits = 0;
                for (const [dx, dy] of DIRS)
                    if (isOpen(x + dx, y + dy))
                        exits++;
                if (exits !== 1)
                    continue; // 只处理死端
                for (const [dx, dy] of DIRS) {
                    if (isOpen(x + dx, y + dy))
                        continue; // 已有出口的方向不重复开
                    const wx = x + dx;
                    const wy = y + dy;
                    const w2x = x + dx * 2;
                    const w2y = y + dy * 2;
                    // 打通目标格与隔一格必须都在图内；边界外仍是墙，不会漏出地图。
                    if (wx < 0 || wy < 0 || wx >= W || wy >= H)
                        continue;
                    if (w2x < 0 || w2y < 0 || w2x >= W || w2y >= H)
                        continue;
                    if (!isOpen(w2x, w2y))
                        continue;
                    g[wy][wx] = '.';
                    changed = true;
                    break scan;
                }
            }
        }
    }
    return g.map((r) => r.join(''));
}
class Maze {
    constructor(template) {
        this.rows = template.rows.length;
        this.cols = template.rows[0].length;
        for (const row of template.rows) {
            if (row.length !== this.cols)
                throw new Error(`地图 ${template.id} 行宽不一致`);
        }
        this.cells = loopify(template.rows).map((row) => Array.from(row, (ch) => ch === '#'));
    }
    isWall(x, y) {
        return x < 0 || y < 0 || x >= this.cols || y >= this.rows || this.cells[y][x];
    }
    /** 相邻格中心：只允许四向且目标格非墙。 */
    canStep(fromX, fromY, dirX, dirY) {
        return !this.isWall(fromX + dirX, fromY + dirY);
    }
}
/**  flood fill：用于地图连通性自测。 */
function reachableCells(maze, startX, startY) {
    const seen = new Set();
    const queue = [[startX, startY]];
    while (queue.length) {
        const [x, y] = queue.shift();
        const key = `${x},${y}`;
        if (seen.has(key) || maze.isWall(x, y))
            continue;
        seen.add(key);
        queue.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]);
    }
    return seen.size;
}
function openCellCount(maze) {
    let n = 0;
    for (let y = 0; y < maze.rows; y++)
        for (let x = 0; x < maze.cols; x++)
            if (!maze.isWall(x, y))
                n++;
    return n;
}


/* ==== game/game.js ==== */

/** 数值 → -1|0|1（Dir 分量专用）。 */
function sgn(v) {
    return v > 0 ? 1 : v < 0 ? -1 : 0;
}
const BEHAVIOR_META = {
    chase: { label: '追猎者', color: '#ff5d73', accent: '#ffd0d8' },
    wander: { label: '游荡者', color: '#ffcf5a', accent: '#fff3c4' },
    ambush: { label: '伏击者', color: '#9b7bff', accent: '#e2d8ff' },
};
/** 可注入随机源，保证自测可复现。 */
class Rng {
    constructor(seed) { this.seed = seed >>> 0 || 1; }
    next() {
        this.seed = (this.seed * 1664525 + 1013904223) >>> 0;
        return this.seed / 0x100000000;
    }
    int(maxExclusive) { return Math.floor(this.next() * maxExclusive); }
    pick(items) { return items[this.int(items.length)]; }
}
class Game {
    constructor(maze, spawns, seed = Date.now(), events = {}) {
        this.enemies = [];
        this.bullets = [];
        this.fruits = [];
        this.particles = [];
        this.phase = 'playing';
        this.elapsed = 0;
        this.score = 0;
        this.kills = 0;
        this.cause = '';
        this.deathCause = '';
        this.lastSnapshots = []; // 撞杀判定用上一帧头部位置
        this.aiStates = [];
        this.aiStalls = [];
        this.bulletSeq = 0;
        this.fruitTimer = TUNING.fruitIntervalMin;
        this.shootCooldown = 0;
        this.enemyFireTimers = []; // 与 enemies 平行：每条敌蛇的开火倒计时
        this.maze = maze;
        this.rng = new Rng(seed);
        this.events = events;
        this.player = this.makeCreature('player', spawns.player, { x: 1, y: 0 }, 5);
        this.player.label = '星巢猎手';
        this.player.color = '#48e5c2';
        this.player.accent = '#d4fff4';
        const spawnBehaviors = ['chase', 'wander', 'ambush'];
        spawns.enemies.slice(0, 3).forEach((cell, i) => {
            const behavior = spawnBehaviors[i];
            const meta = BEHAVIOR_META[behavior];
            const enemy = this.makeCreature(behavior === 'chase' ? 'hunter' : behavior === 'wander' ? 'drifter' : 'ambusher', cell, { x: -1, y: 0 }, TUNING.enemyInitialLength);
            enemy.behavior = behavior;
            enemy.label = meta.label;
            enemy.color = meta.color;
            enemy.accent = meta.accent;
            this.enemies.push(enemy);
            this.aiStates.push('patrol');
            this.aiStalls.push({ key: '', time: 0 });
            this.enemyFireTimers.push(1.5 + this.rng.next() * 3); // 首炮错开 1.5~4.5s，避免开局齐射
        });
        this.spawnFruit();
    }
    /** 造一条 length 节的生物，全部叠在出生格上，随移动拉开。 */
    makeCreature(kind, cell, dir, length) {
        return {
            kind,
            cells: Array.from({ length: Math.max(1, length) }, () => ({ x: cell.x, y: cell.y })),
            dir,
            desiredDir: dir,
            moveProgress: 0,
            alive: true,
            invincible: 0,
            label: '',
            color: '#ffffff',
            accent: '#ffffff',
        };
    }
    /** 开火冷却剩余比例 0~1（HUD/冷却环用）。 */
    get fireCooldownRatio() {
        return Math.min(1, Math.max(0, this.shootCooldown / TUNING.fireCooldown));
    }
    snapshot() {
        return {
            phase: this.phase,
            elapsed: this.elapsed,
            score: this.score,
            kills: this.kills,
            playerLength: this.player.cells.length,
            enemyLengths: this.enemies.map((e) => e.cells.length),
            bulletCount: this.bullets.length,
            fruits: this.fruits.length,
            aliveEnemies: this.enemies.filter((e) => e.alive).length,
            behaviorStates: this.enemies.map((e, i) => ({ behavior: e.behavior, state: this.aiStates[i] })),
            speed: speedForLength(this.player.cells.length),
        };
    }
    setDirection(dir) {
        var _a, _b;
        // 允许随时 180° 掉头：本作无自撞规则，掉头只改变蛇的折叠形态，不会判死。
        this.player.desiredDir = dir;
        (_b = (_a = this.events).onTurn) === null || _b === void 0 ? void 0 : _b.call(_a);
    }
    shoot() {
        var _a, _b;
        if (this.phase !== 'playing' || this.bullets.length >= 2 || this.shootCooldown > 0)
            return;
        this.shootCooldown = TUNING.fireCooldown;
        (_b = (_a = this.events).onShoot) === null || _b === void 0 ? void 0 : _b.call(_a);
        const head = this.player.cells[0];
        const dir = this.player.dir;
        this.bullets.push({
            id: ++this.bulletSeq,
            x: head.x + dir.x * 0.6, y: head.y + dir.y * 0.6,
            dir, owner: 'player', life: 1.6,
        });
    }
    update(dt) {
        var _a, _b, _c, _d;
        if (this.phase !== 'playing')
            return;
        dt = Math.min(dt, 0.05); // 后台切回时不让一帧跳过整局
        this.elapsed += dt;
        this.shootCooldown = Math.max(0, this.shootCooldown - dt);
        this.player.invincible = Math.max(0, this.player.invincible - dt);
        for (const e of this.enemies)
            e.invincible = Math.max(0, e.invincible - dt);
        this.lastSnapshots = [this.player.cells[0], ...this.enemies.map((e) => e.cells[0])].map((c) => ({ x: c.x, y: c.y }));
        this.updateCreature(this.player, dt);
        this.enemies.forEach((e, i) => { if (e.alive)
            this.updateAi(e, i, dt); });
        this.updateEnemyFire(dt);
        this.updateBullets(dt);
        this.updateFruits(dt);
        this.updateParticles(dt);
        this.resolveHeadCollisions();
        if (this.phase === 'playing' && this.elapsed >= TUNING.matchSeconds) {
            this.phase = 'victory';
            this.score += 100;
            (_b = (_a = this.events).onVictory) === null || _b === void 0 ? void 0 : _b.call(_a);
        }
        if (this.phase === 'playing' && this.enemies.every((e) => !e.alive)) {
            this.phase = 'victory';
            this.score += 200;
            (_d = (_c = this.events).onVictory) === null || _d === void 0 ? void 0 : _d.call(_c);
        }
    }
    advance(c, dt, speed) {
        c.moveProgress += dt * speed;
        while (c.moveProgress >= 1) {
            c.moveProgress -= 1;
            const head = c.cells[0];
            // 期望方向是墙时按原方向继续行进（按错方向不该让蛇停下来）；两向皆堵才停。
            let dir = c.desiredDir;
            if (!this.maze.canStep(head.x, head.y, dir.x, dir.y)) {
                dir = c.dir;
                if (!this.maze.canStep(head.x, head.y, dir.x, dir.y)) {
                    // 钳在 1（而非清 0）：渲染层据此把蛇停在逻辑格上，避免顶墙时整条蛇回跳一格。
                    c.moveProgress = 1;
                    // 撞墙即重新决策（AI 会选新方向，玩家需转向）
                    if (c.kind !== 'player')
                        this.pickAiDirection(c, this.enemies.indexOf(c));
                    break;
                }
            }
            c.dir = dir;
            c.cells.unshift({ x: head.x + dir.x, y: head.y + dir.y });
            if (c.cells.length > 1)
                c.cells.pop();
        }
    }
    updateCreature(c, dt) {
        this.advance(c, dt, speedForLength(c.cells.length));
    }
    isJunction(x, y) {
        let open = 0;
        for (const d of DIRECTIONS)
            if (!this.maze.isWall(x + d.x, y + d.y))
                open++;
        return open >= 3;
    }
    updateAi(e, index, dt) {
        const head = e.cells[0];
        const player = this.player.cells[0];
        const dist = Math.abs(head.x - player.x) + Math.abs(head.y - player.y);
        // 卡墙兜底：同格滞留超过 1.2s 就强制换方向，防止 AI 顶墙原地打转。
        const stallKey = keyOf(head.x, head.y);
        const stall = this.aiStalls[index];
        if (stall.key === stallKey)
            stall.time += dt;
        else {
            stall.key = stallKey;
            stall.time = 0;
        }
        const stuck = stall.time > 1.2;
        switch (e.behavior) {
            case 'chase': {
                // 追猎型：15 格内持续逼近，岔路口重算方向。
                this.aiStates[index] = dist <= 15 ? '追猎中' : '搜索中';
                if (dist <= 15 && (this.isJunction(head.x, head.y) || !this.canContinue(e) || stuck)) {
                    this.pickToward(e, player);
                }
                break;
            }
            case 'wander': {
                // 游荡型：沿路巡逻，5 格视距内短暂追击，脱离后继续巡逻。
                if (dist <= 5) {
                    this.aiStates[index] = '发现目标';
                    if (this.isJunction(head.x, head.y) || !this.canContinue(e) || stuck)
                        this.pickToward(e, player);
                }
                else {
                    this.aiStates[index] = '巡逻中';
                    if (!this.canContinue(e) || stuck || this.rng.next() < dt * 0.6)
                        this.pickAiDirection(e, index);
                }
                break;
            }
            case 'ambush': {
                // 伏击型：岔路口停顿，玩家 6 格内突袭，否则缓慢换防守位。
                const atJunction = this.isJunction(head.x, head.y);
                if (dist <= 6) {
                    this.aiStates[index] = '突袭!';
                    if (this.isJunction(head.x, head.y) || !this.canContinue(e) || stuck)
                        this.pickToward(e, player);
                    this.advance(e, dt, speedForLength(e.cells.length) * 1.35);
                    return;
                }
                if (atJunction && this.rng.next() < dt * 2) {
                    this.aiStates[index] = '蹲守';
                    if (!this.canContinue(e) || stuck)
                        this.pickAiDirection(e, index);
                    return; // 停顿不推进
                }
                this.aiStates[index] = '游走';
                if (!this.canContinue(e) || stuck || this.rng.next() < dt * 0.4)
                    this.pickAiDirection(e, index);
                break;
            }
        }
        this.updateCreature(e, dt);
    }
    canContinue(e) {
        const h = e.cells[0];
        return this.maze.canStep(h.x, h.y, e.dir.x, e.dir.y);
    }
    pickAiDirection(e, index) {
        const h = e.cells[0];
        const options = DIRECTIONS.filter((d) => this.maze.canStep(h.x, h.y, d.x, d.y) && !(d.x === -e.dir.x && d.y === -e.dir.y));
        if (!options.length)
            return;
        if (e.behavior === 'wander') {
            e.desiredDir = this.rng.pick(options);
            return;
        }
        // 追猎/伏击优先选择缩短距离的方向，其余随机（避免卡死）
        const player = this.player.cells[0];
        const scored = options.map((d) => ({ d, dist: Math.abs(h.x + d.x - player.x) + Math.abs(h.y + d.y - player.y) }));
        const best = Math.min(...scored.map((s) => s.dist));
        e.desiredDir = this.rng.pick(scored.filter((s) => s.dist === best).map((s) => s.d));
        void index;
    }
    pickToward(e, target) {
        this.pickAiDirection(e, this.enemies.indexOf(e));
        const h = e.cells[0];
        const options = DIRECTIONS.filter((d) => this.maze.canStep(h.x, h.y, d.x, d.y) && !(d.x === -e.dir.x && d.y === -e.dir.y));
        if (!options.length)
            return;
        const scored = options.map((d) => ({ d, dist: Math.abs(h.x + d.x - target.x) + Math.abs(h.y + d.y - target.y) }));
        const best = Math.min(...scored.map((s) => s.dist));
        e.desiredDir = this.rng.pick(scored.filter((s) => s.dist === best).map((s) => s.d));
    }
    updateBullets(dt) {
        var _a, _b, _c, _d, _e, _f;
        for (let i = this.bullets.length - 1; i >= 0; i--) {
            const b = this.bullets[i];
            b.x += b.dir.x * TUNING.bulletSpeed * dt;
            b.y += b.dir.y * TUNING.bulletSpeed * dt;
            b.life -= dt;
            const gx = Math.round(b.x);
            const gy = Math.round(b.y);
            if (b.life <= 0 || this.maze.isWall(gx, gy)) {
                this.burst(b.x, b.y, '#9de8ff', 4);
                this.bullets.splice(i, 1);
                continue;
            }
            if (b.owner === 'player') {
                const victim = this.enemies.find((e) => e.alive && e.cells.some((c) => c.x === gx && c.y === gy));
                if (victim) {
                    this.shrink(victim, TUNING.hitShrink);
                    this.burst(b.x, b.y, victim.color, 8);
                    (_b = (_a = this.events).onHit) === null || _b === void 0 ? void 0 : _b.call(_a, victim);
                    this.bullets.splice(i, 1);
                }
            }
            else {
                // 敌方炮弹打玩家：减一节 + 短暂无敌；只剩 1 节时被命中即终局。
                const p = this.player;
                if (p.alive && p.invincible <= 0 && p.cells.some((c) => c.x === gx && c.y === gy)) {
                    this.burst(b.x, b.y, '#ff8a5c', 6);
                    this.bullets.splice(i, 1);
                    p.invincible = 0.5;
                    if (p.cells.length <= 1) {
                        p.alive = false;
                        this.phase = 'dead';
                        this.cause = '敌方炮火命中最后一节，被炮火吞没。';
                        this.deathCause = '敌方炮火';
                        this.burst(p.cells[0].x, p.cells[0].y, p.color, 20);
                        (_d = (_c = this.events).onDeath) === null || _d === void 0 ? void 0 : _d.call(_c, this.cause);
                    }
                    else {
                        p.cells.length -= 1;
                        (_f = (_e = this.events).onHit) === null || _f === void 0 ? void 0 : _f.call(_e, p);
                    }
                }
            }
        }
    }
    /** 敌方不定时开炮：每条敌蛇按随机间隔出一发，与玩家节奏错开。 */
    updateEnemyFire(dt) {
        for (let i = 0; i < this.enemies.length; i++) {
            const e = this.enemies[i];
            if (!e.alive)
                continue;
            this.enemyFireTimers[i] -= dt;
            if (this.enemyFireTimers[i] > 0)
                continue;
            this.enemyFireTimers[i] = TUNING.enemyFireMin + this.rng.next() * (TUNING.enemyFireMax - TUNING.enemyFireMin);
            this.enemyShoot(e);
        }
    }
    enemyShoot(e) {
        var _a, _b;
        const head = e.cells[0];
        const player = this.player.cells[0];
        let dir = null;
        // 与玩家同行/同列且中间无墙、距离 ≤10 格 → 直瞄；否则朝当前方向开一炮。
        if (player.y === head.y) {
            const steps = Math.abs(player.x - head.x);
            if (steps > 0 && steps <= 10 && this.pathClear(head, { x: sgn(player.x - head.x), y: 0 }, steps)) {
                dir = { x: sgn(player.x - head.x), y: 0 };
            }
        }
        else if (player.x === head.x) {
            const steps = Math.abs(player.y - head.y);
            if (steps > 0 && steps <= 10 && this.pathClear(head, { x: 0, y: sgn(player.y - head.y) }, steps)) {
                dir = { x: 0, y: sgn(player.y - head.y) };
            }
        }
        if (!dir && this.maze.canStep(head.x, head.y, e.dir.x, e.dir.y))
            dir = e.dir;
        if (!dir) {
            const open = DIRECTIONS.filter((d) => this.maze.canStep(head.x, head.y, d.x, d.y));
            if (!open.length)
                return;
            dir = this.rng.pick(open);
        }
        this.bullets.push({
            id: ++this.bulletSeq,
            x: head.x + dir.x * 0.6, y: head.y + dir.y * 0.6,
            dir, owner: 'enemy', life: 1.6,
        });
        (_b = (_a = this.events).onShoot) === null || _b === void 0 ? void 0 : _b.call(_a);
    }
    pathClear(from, dir, steps) {
        for (let s = 1; s <= steps; s++) {
            if (this.maze.isWall(from.x + dir.x * s, from.y + dir.y * s))
                return false;
        }
        return true;
    }
    /** 射击命中减一节；减到 0 节即消灭，玩家得分 +10。 */
    shrink(c, amount) {
        var _a, _b;
        if (c.cells.length - amount <= 0) {
            c.alive = false;
            c.cells = [];
            if (c.kind !== 'player') {
                this.kills++;
                this.score += 10;
                (_b = (_a = this.events).onKill) === null || _b === void 0 ? void 0 : _b.call(_a, c, this.player);
            }
            return;
        }
        c.cells.length -= amount;
    }
    updateFruits(dt) {
        var _a, _b;
        this.fruitTimer -= dt;
        if (this.fruitTimer <= 0) {
            this.fruitTimer = TUNING.fruitIntervalMin + this.rng.next() * (TUNING.fruitIntervalMax - TUNING.fruitIntervalMin);
            this.spawnFruit();
        }
        const head = this.player.cells[0];
        for (let i = this.fruits.length - 1; i >= 0; i--) {
            const f = this.fruits[i];
            if (f.x === head.x && f.y === head.y) {
                this.grow(this.player, TUNING.fruitBonus);
                this.burst(f.x, f.y, '#ffdf66', 10);
                this.fruits.splice(i, 1);
                this.score += 5;
                (_b = (_a = this.events).onFruit) === null || _b === void 0 ? void 0 : _b.call(_a);
            }
        }
    }
    spawnFruit() {
        for (let tries = 0; tries < 60; tries++) {
            const x = 1 + this.rng.int(this.maze.cols - 2);
            const y = 1 + this.rng.int(this.maze.rows - 2);
            if (this.maze.isWall(x, y))
                continue;
            const occupied = [this.player, ...this.enemies].some((c) => c.alive && c.cells.some((p) => p.x === x && p.y === y));
            if (occupied || this.fruits.some((f) => f.x === x && f.y === y))
                continue;
            this.fruits.push({ x, y, kind: this.rng.int(3), born: this.elapsed });
            return;
        }
    }
    grow(c, amount) {
        var _a;
        const tail = (_a = c.cells[c.cells.length - 1]) !== null && _a !== void 0 ? _a : c.cells[0];
        for (let i = 0; i < amount && c.cells.length < TUNING.maxLength; i++) {
            c.cells.push({ x: tail.x, y: tail.y });
        }
    }
    /** 长吃短、短撞长死；头部交错或玩家头撞进敌身即判定。 */
    resolveHeadCollisions() {
        var _a, _b, _c, _d;
        const playerHead = this.player.cells[0];
        for (let i = 0; i < this.enemies.length; i++) {
            const e = this.enemies[i];
            if (!e.alive || e.invincible > 0 || this.player.invincible > 0)
                continue;
            const enemyHead = e.cells[0];
            const headTouch = playerHead.x === enemyHead.x && playerHead.y === enemyHead.y;
            const bodyTouch = e.cells.some((c) => c.x === playerHead.x && c.y === playerHead.y);
            const cross = this.lastSnapshots.length > i + 1
                && this.lastSnapshots[0].x === enemyHead.x && this.lastSnapshots[0].y === enemyHead.y
                && this.lastSnapshots[i + 1].x === playerHead.x && this.lastSnapshots[i + 1].y === playerHead.y;
            if (!headTouch && !bodyTouch && !cross)
                continue;
            const youLonger = this.player.cells.length > e.cells.length;
            if (youLonger) {
                e.alive = false;
                e.cells = [];
                this.grow(this.player, TUNING.killBonus);
                this.kills++;
                this.score += 25;
                this.burst(playerHead.x, playerHead.y, e.color, 16);
                (_b = (_a = this.events).onKill) === null || _b === void 0 ? void 0 : _b.call(_a, e, this.player);
            }
            else if (!youLonger && this.player.cells.length < e.cells.length) {
                this.phase = 'dead';
                this.cause = `${e.label} 比你长（${e.cells.length} : ${this.player.cells.length}），撞头即被吞。`;
                this.deathCause = e.label;
                this.burst(playerHead.x, playerHead.y, this.player.color, 20);
                (_d = (_c = this.events).onDeath) === null || _d === void 0 ? void 0 : _d.call(_c, this.cause);
                return;
            }
            else {
                // 等长互不吃：双方弹开半格并短暂无敌，避免连续扣血。
                this.player.invincible = 0.4;
                e.invincible = 0.4;
            }
        }
    }
    /** 自测/调试钩子：直接把玩家送到某格，用来逐项验证规则。 */
    debugTeleportPlayer(x, y, keepLength = false) {
        if (this.maze.isWall(x, y))
            throw new Error(`目标格是墙: ${x},${y}`);
        const length = keepLength ? this.player.cells.length : TUNING.initialLength;
        this.player.cells = [{ x, y }];
        for (let i = 1; i < length; i++)
            this.player.cells.push({ x, y });
        this.player.moveProgress = 0;
    }
    debugSetLength(c, length) {
        const head = c.cells[0];
        c.cells = Array.from({ length: Math.max(1, length) }, () => ({ x: head.x, y: head.y }));
    }
    debugSpawnFruitAt(x, y) {
        this.fruits.push({ x, y, kind: 0, born: this.elapsed });
    }
    burst(x, y, color, count) {
        for (let i = 0; i < count; i++) {
            const a = this.rng.next() * Math.PI * 2;
            const s = 0.4 + this.rng.next() * 1.8;
            this.particles.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: 0.4 + this.rng.next() * 0.3, maxLife: 0.7, color });
        }
    }
    updateParticles(dt) {
        for (let i = this.particles.length - 1; i >= 0; i--) {
            const p = this.particles[i];
            p.x += p.vx * dt;
            p.y += p.vy * dt;
            p.life -= dt;
            if (p.life <= 0)
                this.particles.splice(i, 1);
        }
        if (this.particles.length > 160)
            this.particles.splice(0, this.particles.length - 160);
    }
    get occupiedKeys() {
        const set = new Set();
        for (const c of [this.player, ...this.enemies]) {
            if (!c.alive)
                continue;
            for (const cell of c.cells)
                set.add(keyOf(cell.x, cell.y));
        }
        return set;
    }
}


/* ==== platform.js ==== */
/** 轻量持久存储：微信走 wx.getStorageSync/setStorageSync，浏览器走 localStorage；失败一律静默。 */
function loadString(key) {
    var _a, _b;
    try {
        const wx = globalThis.wx;
        if (wx && typeof wx.getStorageSync === 'function')
            return String((_a = wx.getStorageSync(key)) !== null && _a !== void 0 ? _a : '');
        return (_b = localStorage.getItem(key)) !== null && _b !== void 0 ? _b : '';
    }
    catch {
        return '';
    }
}
function saveString(key, value) {
    try {
        const wx = globalThis.wx;
        if (wx && typeof wx.setStorageSync === 'function') {
            wx.setStorageSync(key, value);
            return;
        }
        localStorage.setItem(key, value);
    }
    catch { /* 存储失败不影响玩法 */ }
}
/** 构造 Surface；wx 环境走全局 GameGlobal.canvas，浏览器走普通 DOM canvas。 */
function createSurface() {
    const wx = globalThis.wx;
    if (wx && typeof wx.createCanvas === 'function') {
        return createWechatSurface(wx);
    }
    return createBrowserSurface();
}
function createWechatSurface(wx) {
    const canvas = wx.createCanvas();
    const startHandlers = [];
    const moveHandlers = [];
    const endHandlers = [];
    const visibilityHandlers = [];
    wx.onTouchStart((e) => {
        for (const t of e.touches)
            for (const h of startHandlers)
                h(t.identifier, t.clientX, t.clientY);
    });
    wx.onTouchMove((e) => {
        for (const t of e.touches)
            for (const h of moveHandlers)
                h(t.identifier, t.clientX, t.clientY);
    });
    const end = (e) => {
        for (const t of e.changedTouches)
            for (const h of endHandlers)
                h(t.identifier);
    };
    wx.onTouchEnd(end);
    wx.onTouchCancel(end);
    wx.onShow(() => { for (const h of visibilityHandlers)
        h(false); });
    wx.onHide(() => { for (const h of visibilityHandlers)
        h(true); });
    return {
        canvas,
        get width() { return canvas.width; },
        get height() { return canvas.height; },
        onTouchStart(h) { startHandlers.push(h); },
        onTouchMove(h) { moveHandlers.push(h); },
        onTouchEnd(h) { endHandlers.push(h); },
        onKeyDown() { },
        onKeyUp() { },
        onPointerDown() { },
        onVisibilityChange(h) { visibilityHandlers.push(h); },
        requestFrame(cb) { globalThis.requestAnimationFrame(cb); },
    };
}
function createBrowserSurface() {
    const canvas = document.getElementById('game');
    if (!canvas)
        throw new Error('缺少 #game canvas');
    const startHandlers = [];
    const moveHandlers = [];
    const endHandlers = [];
    const downHandlers = [];
    const keyDownHandlers = [];
    const keyUpHandlers = [];
    const visibilityHandlers = [];
    /** 视口坐标 → 画布像素坐标：按 CSS 显示尺寸与画布分辨率的比例换算（页面可能整体缩放）。 */
    const scale = (client, css, size, cssSize) => Math.round((client - css) * (cssSize > 0 ? size / cssSize : 1));
    canvas.addEventListener('touchstart', (e) => {
        e.preventDefault();
        const rect = canvas.getBoundingClientRect();
        for (const t of Array.from(e.changedTouches)) {
            for (const h of startHandlers)
                h(t.identifier, scale(t.clientX, rect.left, canvas.width, rect.width), scale(t.clientY, rect.top, canvas.height, rect.height));
        }
    }, { passive: false });
    canvas.addEventListener('touchmove', (e) => {
        e.preventDefault();
        const rect = canvas.getBoundingClientRect();
        for (const t of Array.from(e.changedTouches)) {
            for (const h of moveHandlers)
                h(t.identifier, scale(t.clientX, rect.left, canvas.width, rect.width), scale(t.clientY, rect.top, canvas.height, rect.height));
        }
    }, { passive: false });
    const touchEnd = (e) => {
        e.preventDefault();
        for (const t of Array.from(e.changedTouches))
            for (const h of endHandlers)
                h(t.identifier);
    };
    canvas.addEventListener('touchend', touchEnd, { passive: false });
    canvas.addEventListener('touchcancel', touchEnd, { passive: false });
    canvas.addEventListener('mousedown', (e) => {
        const rect = canvas.getBoundingClientRect();
        for (const h of downHandlers)
            h(scale(e.clientX, rect.left, canvas.width, rect.width), scale(e.clientY, rect.top, canvas.height, rect.height));
    });
    window.addEventListener('keydown', (e) => {
        if (!e.repeat)
            for (const h of keyDownHandlers)
                h(e.key.toLowerCase());
    });
    window.addEventListener('keyup', (e) => {
        for (const h of keyUpHandlers)
            h(e.key.toLowerCase());
    });
    document.addEventListener('visibilitychange', () => {
        for (const h of visibilityHandlers)
            h(document.hidden);
    });
    return {
        canvas,
        get width() { return canvas.width; },
        get height() { return canvas.height; },
        onTouchStart(h) { startHandlers.push(h); },
        onTouchMove(h) { moveHandlers.push(h); },
        onTouchEnd(h) { endHandlers.push(h); },
        onKeyDown(h) { keyDownHandlers.push(h); },
        onKeyUp(h) { keyUpHandlers.push(h); },
        onPointerDown(h) { downHandlers.push(h); },
        onVisibilityChange(h) { visibilityHandlers.push(h); },
        requestFrame(cb) { requestAnimationFrame(cb); },
    };
}


/* ==== render.js ==== */



const HUD_TOP = 64;
/** 底栏暂停按钮几何（main.ts 触屏命中判定共用）。 */
const PAUSE_BUTTON = {
    x: VIEW_W - 118,
    y: HUD_TOP + MAP_ROWS * CELL + 32,
    r: 20,
};
/** 自定义圆形/弧线绘制（微信小游戏 Canvas 无 roundRect）。 */
function roundedRect(ctx, x, y, w, h, r) {
    const radius = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.lineTo(x + w - radius, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
    ctx.lineTo(x + w, y + h - radius);
    ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
    ctx.lineTo(x + radius, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
    ctx.lineTo(x, y + radius);
    ctx.quadraticCurveTo(x, y, x + radius, y);
    ctx.closePath();
}
function text(ctx, str, x, y, size, color, align = 'left', weight = '600') {
    ctx.font = `${weight} ${size}px "Microsoft YaHei", "PingFang SC", sans-serif`;
    ctx.textAlign = align;
    ctx.textBaseline = 'middle';
    ctx.fillStyle = color;
    ctx.fillText(str, x, y);
}
/** 生物身体：每节带渐变高光的六边形甲片 + 头部复眼，星际虫巢原创造型。 */
function drawCreature(ctx, c, time, debug) {
    var _a;
    if (!c.alive || c.cells.length === 0)
        return;
    const n = c.cells.length;
    const t = Math.min(1, Math.max(0, c.moveProgress));
    for (let i = n - 1; i >= 0; i--) {
        const cell = c.cells[i];
        const next = (_a = c.cells[i + 1]) !== null && _a !== void 0 ? _a : cell;
        // 每一节都在「上一帧位置 next → 当前逻辑格 cell」之间插值：
        // 整条蛇连续滑行，而不是只有头插值、身体每步跳一格。
        const px = (next.x + (cell.x - next.x) * t + 0.5) * CELL;
        const py = HUD_TOP + (next.y + (cell.y - next.y) * t + 0.5) * CELL;
        const size = CELL * (i === 0 ? 0.42 : 0.34) * (1 - i / (n * 6));
        const dx = cell.x - next.x;
        const dy = cell.y - next.y;
        const angle = (dx !== 0 || dy !== 0) ? Math.atan2(dy, dx) : Math.atan2(c.dir.y, c.dir.x);
        ctx.save();
        ctx.translate(px, py);
        ctx.rotate(angle + Math.PI / 2);
        ctx.shadowColor = c.color;
        ctx.shadowBlur = i === 0 ? 12 : 6;
        ctx.fillStyle = c.color;
        ctx.globalAlpha = c.invincible > 0 ? 0.45 + 0.4 * Math.sin(time * 22) : 1 - i / (n * 2.4);
        ctx.beginPath();
        for (let k = 0; k < 6; k++) {
            const a = (k / 6) * Math.PI * 2;
            const hx = Math.cos(a) * size;
            const hy = Math.sin(a) * size * 1.15;
            if (k === 0)
                ctx.moveTo(hx, hy);
            else
                ctx.lineTo(hx, hy);
        }
        ctx.closePath();
        ctx.fill();
        ctx.shadowBlur = 0;
        ctx.fillStyle = c.accent;
        ctx.globalAlpha *= 0.75;
        ctx.beginPath();
        ctx.ellipse(0, -size * 0.25, size * 0.34, size * 0.5, 0, 0, Math.PI * 2);
        ctx.fill();
        if (i === 0) {
            ctx.globalAlpha = 1;
            ctx.fillStyle = '#08131c';
            for (const sign of [-1, 1]) {
                ctx.beginPath();
                ctx.arc(sign * size * 0.36, -size * 0.38, size * 0.14, 0, Math.PI * 2);
                ctx.fill();
            }
            if (c.behavior) {
                text(ctx, c.behavior === 'chase' ? '!' : c.behavior === 'ambush' ? '?' : '~', 0, -size - 8, 12, c.accent, 'center', '700');
            }
        }
        ctx.restore();
    }
    if (debug && c.alive) {
        text(ctx, `${c.label} ${n}节`, (c.cells[0].x + 0.5) * CELL, HUD_TOP + (c.cells[0].y - 0.35) * CELL, 10, c.accent, 'center');
    }
}
function drawMaze(ctx, maze, time) {
    ctx.fillStyle = '#07131d';
    ctx.fillRect(0, HUD_TOP, VIEW_W, MAP_ROWS * CELL);
    // 背景星尘网格
    ctx.strokeStyle = 'rgba(72,229,194,0.06)';
    ctx.lineWidth = 1;
    for (let x = 0; x <= MAP_COLS; x++) {
        ctx.beginPath();
        ctx.moveTo(x * CELL, HUD_TOP);
        ctx.lineTo(x * CELL, HUD_TOP + MAP_ROWS * CELL);
        ctx.stroke();
    }
    for (let y = 0; y <= MAP_ROWS; y++) {
        ctx.beginPath();
        ctx.moveTo(0, HUD_TOP + y * CELL);
        ctx.lineTo(VIEW_W, HUD_TOP + y * CELL);
        ctx.stroke();
    }
    for (let y = 0; y < maze.rows; y++) {
        for (let x = 0; x < maze.cols; x++) {
            if (!maze.isWall(x, y))
                continue;
            const px = x * CELL;
            const py = HUD_TOP + y * CELL;
            const pulse = 0.5 + 0.5 * Math.sin(time * 1.7 + x * 0.6 + y * 0.4);
            ctx.fillStyle = `rgb(${17 + Math.round(pulse * 8)},${38 + Math.round(pulse * 14)},${57 + Math.round(pulse * 20)})`;
            ctx.fillRect(px + 1, py + 1, CELL - 2, CELL - 2);
            ctx.fillStyle = `rgba(93,216,255,${0.12 + pulse * 0.12})`;
            ctx.fillRect(px + 3, py + 3, CELL - 6, 2);
            ctx.fillStyle = 'rgba(5,12,20,0.6)';
            ctx.fillRect(px + 3, py + CELL - 6, CELL - 6, 3);
        }
    }
}
function drawFruit(ctx, f, time) {
    const cx = (f.x + 0.5) * CELL;
    const cy = HUD_TOP + (f.y + 0.5) * CELL + Math.sin(time * 4 + f.x) * 2;
    const colors = ['#ffdf66', '#ff8bde', '#8ef2ff'];
    ctx.save();
    ctx.shadowColor = colors[f.kind];
    ctx.shadowBlur = 12;
    ctx.fillStyle = colors[f.kind];
    ctx.beginPath();
    ctx.arc(cx, cy, CELL * 0.26, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.fillStyle = '#fff8dc';
    ctx.beginPath();
    ctx.arc(cx - 3, cy - 3, 2.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#5fe6a8';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(cx, cy - CELL * 0.22);
    ctx.quadraticCurveTo(cx + 6, cy - CELL * 0.4, cx + 8, cy - CELL * 0.32);
    ctx.stroke();
    ctx.restore();
}
function drawHud(ctx, app) {
    const { game, hud } = app;
    const grad = ctx.createLinearGradient(0, 0, VIEW_W, HUD_TOP);
    grad.addColorStop(0, '#0b1d2c');
    grad.addColorStop(1, '#0d2b36');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, VIEW_W, HUD_TOP);
    ctx.fillStyle = 'rgba(72,229,194,0.55)';
    ctx.fillRect(0, HUD_TOP - 2, VIEW_W, 2);
    text(ctx, '迷阵猎手', 16, 20, 19, '#e8fff8', 'left', '700');
    text(ctx, hud.mapName, 16, 44, 11, '#79b9ae');
    const remain = Math.max(0, TUNING.matchSeconds - hud.time);
    text(ctx, `剩余 ${remain.toFixed(1)}s`, VIEW_W / 2, 21, 16, remain < 10 ? '#ff7d8f' : '#b9f4e6', 'center', '700');
    text(ctx, `长度 ${hud.length}/${TUNING.maxLength} · 速度 ${hud.speed.toFixed(1)}格/秒`, VIEW_W / 2, 44, 11, '#8ad4c6', 'center');
    text(ctx, `得分 ${hud.score}`, VIEW_W - 16, 20, 15, '#ffe27a', 'right', '700');
    text(ctx, `击败 ${hud.kills} · 敌 ${game.enemies.filter((e) => e.alive).length}/${game.enemies.length} · 最佳 ${hud.best}`, VIEW_W - 16, 44, 11, '#9bc6d8', 'right');
    if (hud.bannerTimer > 0) {
        ctx.globalAlpha = Math.min(1, hud.bannerTimer / 0.4);
        ctx.fillStyle = 'rgba(7,19,29,0.82)';
        roundedRect(ctx, VIEW_W / 2 - 120, 74, 240, 32, 12);
        ctx.fill();
        text(ctx, hud.banner, VIEW_W / 2, 90, 13, '#ffe9a8', 'center', '700');
        ctx.globalAlpha = 1;
    }
}
function drawTouchControls(ctx, app) {
    const y = HUD_TOP + MAP_ROWS * CELL;
    ctx.fillStyle = '#0a1924';
    ctx.fillRect(0, y, VIEW_W, 64);
    // 暂停按钮（冷却中/暂停态变色）
    const { x: px, y: py, r: pr } = PAUSE_BUTTON;
    ctx.fillStyle = app.paused ? '#48e5c2' : '#173a4d';
    ctx.beginPath();
    ctx.arc(px, py, pr, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = app.paused ? '#07131d' : '#9fd8e8';
    if (app.paused) {
        ctx.beginPath();
        ctx.moveTo(px - 5, py - 8);
        ctx.lineTo(px + 9, py);
        ctx.lineTo(px - 5, py + 8);
        ctx.closePath();
        ctx.fill();
    }
    else {
        ctx.fillRect(px - 7, py - 8, 5, 16);
        ctx.fillRect(px + 2, py - 8, 5, 16);
    }
    // 开火按钮 + 冷却环
    const fireX = VIEW_W - 56;
    const fireY = y + 32;
    const cooling = app.game.fireCooldownRatio;
    ctx.fillStyle = app.control.fire ? '#ff7d8f' : cooling > 0 ? '#8a4552' : '#ff5d73';
    ctx.shadowColor = '#ff5d73';
    ctx.shadowBlur = cooling > 0 ? 0 : 12;
    ctx.beginPath();
    ctx.arc(fireX, fireY, 24, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;
    if (cooling > 0) {
        ctx.strokeStyle = '#ffd0d8';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(fireX, fireY, 28, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * (1 - cooling));
        ctx.stroke();
    }
    text(ctx, '开火', fireX, fireY, 13, '#fff', 'center', '700');
    text(ctx, 'WASD/方向键 移动 · 空格 开火 · P 暂停 · R 重开', 16, y + 21, 12, '#8fb9c6');
    text(ctx, '触屏：左半屏滑动转向 · 右下开火 · 暂停键在开火键左侧', 16, y + 44, 12, '#6f96a3');
}
function drawOverlay(ctx, app) {
    const { game } = app;
    if (game.phase === 'playing')
        return;
    ctx.fillStyle = 'rgba(3,10,17,0.78)';
    ctx.fillRect(0, HUD_TOP, VIEW_W, MAP_ROWS * CELL);
    const cx = VIEW_W / 2;
    const cy = HUD_TOP + MAP_ROWS * CELL / 2;
    const win = game.phase === 'victory';
    ctx.fillStyle = 'rgba(9,28,39,0.94)';
    roundedRect(ctx, cx - 170, cy - 95, 340, 190, 18);
    ctx.fill();
    ctx.strokeStyle = win ? '#48e5c2' : '#ff5d73';
    ctx.lineWidth = 2;
    ctx.stroke();
    text(ctx, win ? '突围成功' : '猎手阵亡', cx, cy - 58, 30, win ? '#8affdc' : '#ff8fa0', 'center', '700');
    text(ctx, win ? '你熬过了这一轮星巢追猎' : game.cause, cx, cy - 20, 12, '#c5deea', 'center');
    text(ctx, `得分 ${game.score}  ·  击败 ${game.kills}  ·  存活 ${game.elapsed.toFixed(1)}s`, cx, cy + 12, 15, '#ffe27a', 'center', '700');
    if (game.score > 0 && game.score >= app.hud.best) {
        text(ctx, '★ 新纪录 ★', cx, cy + 34, 12, '#8affdc', 'center', '700');
    }
    else {
        text(ctx, `最佳 ${app.hud.best}`, cx, cy + 34, 11, '#7fa8b8', 'center');
    }
    ctx.fillStyle = win ? '#48e5c2' : '#ff5d73';
    roundedRect(ctx, cx - 84, cy + 46, 168, 38, 10);
    ctx.fill();
    text(ctx, '再来一局 (R)', cx, cy + 65, 15, '#07131d', 'center', '700');
}
/** 整帧绘制。纯函数式：不推进任何游戏状态。 */
function render(ctx, app, options = {}) {
    var _a, _b;
    const { game, hud } = app;
    const time = game.elapsed;
    ctx.clearRect(0, 0, VIEW_W, VIEW_H);
    // 屏幕震动只作用在世界层，HUD 保持稳定
    ctx.save();
    if (app.shake > 0.1) {
        ctx.translate((Math.random() - 0.5) * app.shake, (Math.random() - 0.5) * app.shake);
    }
    drawMaze(ctx, game.maze, time);
    for (const f of game.fruits)
        drawFruit(ctx, f, time);
    for (const b of game.bullets) {
        const enemyShot = b.owner === 'enemy';
        ctx.save();
        ctx.shadowColor = enemyShot ? '#ff8a5c' : '#9de8ff';
        ctx.shadowBlur = 10;
        ctx.fillStyle = enemyShot ? '#ffd9c4' : '#dff8ff';
        ctx.beginPath();
        ctx.arc((b.x + 0.5) * CELL, HUD_TOP + (b.y + 0.5) * CELL, 3.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
    }
    for (const p of game.particles) {
        ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
        ctx.fillStyle = p.color;
        ctx.fillRect((p.x + 0.5) * CELL - 1.5, HUD_TOP + (p.y + 0.5) * CELL - 1.5, 3, 3);
    }
    ctx.globalAlpha = 1;
    for (const e of game.enemies)
        drawCreature(ctx, e, time, (_a = options.debug) !== null && _a !== void 0 ? _a : false);
    drawCreature(ctx, game.player, time, (_b = options.debug) !== null && _b !== void 0 ? _b : false);
    ctx.restore();
    drawHud(ctx, app);
    drawTouchControls(ctx, app);
    if (app.paused && game.phase === 'playing')
        drawPauseOverlay(ctx);
    drawOverlay(ctx, app);
    void hud;
}
function drawPauseOverlay(ctx) {
    ctx.fillStyle = 'rgba(3,10,17,0.62)';
    ctx.fillRect(0, HUD_TOP, VIEW_W, MAP_ROWS * CELL);
    const cx = VIEW_W / 2;
    const cy = HUD_TOP + MAP_ROWS * CELL / 2;
    text(ctx, '已暂停', cx, cy - 14, 28, '#8affdc', 'center', '700');
    text(ctx, '按 P / Esc 或点按屏幕继续', cx, cy + 20, 13, '#9fc3d1', 'center');
}
/** 建局；供平台层和自测脚本共用。 */
function createGame(template, seed, events = {}) {
    const maze = new Maze(template);
    const player = { x: template.playerSpawn[0], y: template.playerSpawn[1] };
    const enemies = template.enemySpawns.map(([x, y]) => ({ x, y }));
    return new Game(maze, { player, enemies }, seed, events);
}


/* ==== main.js ==== */




const DIRS = {
    arrowup: { x: 0, y: -1 }, w: { x: 0, y: -1 },
    arrowdown: { x: 0, y: 1 }, s: { x: 0, y: 1 },
    arrowleft: { x: -1, y: 0 }, a: { x: -1, y: 0 },
    arrowright: { x: 1, y: 0 }, d: { x: 1, y: 0 },
};
function boot() {
    const surface = createSurface();
    const canvas = surface.canvas;
    canvas.width = VIEW_W;
    canvas.height = VIEW_H;
    try {
        // 浏览器需要 CSS 尺寸；微信小游戏主屏 canvas 尺寸由 width/height 决定，style 可能不存在
        canvas.style.width = `${VIEW_W}px`;
        canvas.style.height = `${VIEW_H}px`;
    }
    catch { /* 微信端无 style 时忽略 */ }
    const ctx = canvas.getContext('2d');
    if (!ctx)
        throw new Error('Canvas 2D 上下文不可用');
    let mapIndex = 0;
    const sfx = createSfx();
    let best = parseInt(loadString('maze-hunter-best'), 10) || 0;
    let paused = false;
    let shake = 0;
    let resultSaved = false;
    const hud = {
        time: 0, score: 0, best, kills: 0, length: TUNING.initialLength,
        speed: speedForLength(TUNING.initialLength), mapName: MAP_TEMPLATES[0].name,
        banner: '长吃短 · 短躲长 · 打尾减节 · 吃果变长', bannerTimer: 4,
    };
    const control = { fire: false, restart: false };
    const app = {
        game: null, hud, control, surface,
        paused: false, shake: 0, restart: () => { }, nextMap: () => { }, togglePause: () => { },
    };
    /** 建局工厂：初始局与重开共用同一套事件（横幅 + 音效 + 震动）。 */
    const makeGame = () => createGame(MAP_TEMPLATES[mapIndex], Date.now(), {
        onShoot: () => sfx.play('shoot'),
        onKill: (victim) => {
            sfx.play('kill');
            shake = 8;
            setBanner(`击败 ${victim.label}！长度 +${TUNING.killBonus}`);
        },
        onFruit: () => { sfx.play('fruit'); setBanner('吃到星果，长度 +1'); },
        onHit: (victim) => { sfx.play('hit'); setBanner(`命中 ${victim.label}，敌长度 -1`); },
        onDeath: (cause) => { sfx.play('death'); shake = 14; setBanner(cause); },
        onVictory: () => { sfx.play('victory'); setBanner('突围成功！'); },
    });
    const restart = () => {
        const template = MAP_TEMPLATES[mapIndex];
        app.game = makeGame();
        hud.time = 0;
        paused = false;
        app.paused = false;
        shake = 0;
        app.shake = 0;
        resultSaved = false;
        setBanner(`第 ${mapIndex + 1} 张地图：${template.name}`);
    };
    const setBanner = (msg) => {
        hud.banner = msg;
        hud.bannerTimer = 3;
    };
    const togglePause = () => {
        if (app.game.phase !== 'playing')
            return;
        paused = !paused;
        app.paused = paused;
    };
    app.restart = restart;
    app.togglePause = togglePause;
    app.nextMap = () => { mapIndex = (mapIndex + 1) % MAP_TEMPLATES.length; restart(); };
    app.game = makeGame();
    const nearPauseButton = (x, y) => Math.hypot(x - PAUSE_BUTTON.x, y - PAUSE_BUTTON.y) <= PAUSE_BUTTON.r + 8;
    // 键盘
    surface.onKeyDown((key) => {
        sfx.unlock();
        if (key === 'r') {
            restart();
            return;
        }
        if (key === 'n') {
            app.nextMap();
            return;
        }
        if (key === 'p' || key === 'escape') {
            togglePause();
            return;
        }
        if (paused)
            return;
        if (key === ' ' || key === 'j') {
            control.fire = true;
            app.game.shoot();
            return;
        }
        const dir = DIRS[key];
        if (dir)
            app.game.setDirection(dir);
    });
    surface.onKeyUp((key) => {
        if (key === ' ' || key === 'j')
            control.fire = false;
    });
    surface.onPointerDown((x, y) => {
        sfx.unlock();
        if (nearPauseButton(x, y)) {
            togglePause();
            return;
        }
        if (paused) {
            togglePause();
            return;
        }
        if (y > VIEW_H - 64 && x > VIEW_W - 100) {
            app.game.shoot();
            control.fire = true;
            setTimeout(() => { control.fire = false; }, 100);
            return;
        }
        if (app.game.phase !== 'playing') {
            restart();
            return;
        }
    });
    // 触屏：左半屏滑动定四向；右下开火；暂停键切换暂停；结算页点击重开
    let touchId = -1;
    let touchOrigin = { x: 0, y: 0 };
    surface.onTouchStart((id, x, y) => {
        sfx.unlock();
        if (nearPauseButton(x, y)) {
            togglePause();
            return;
        }
        if (paused) {
            togglePause();
            return;
        }
        if (x > VIEW_W - 100 && y > VIEW_H - 64) {
            app.game.shoot();
            control.fire = true;
            return;
        }
        if (app.game.phase !== 'playing') {
            restart();
            return;
        }
        if (x < VIEW_W * 0.6 && touchId < 0) {
            touchId = id;
            touchOrigin = { x, y };
        }
    });
    surface.onTouchMove((id, x, y) => {
        if (id !== touchId)
            return;
        const dx = x - touchOrigin.x;
        const dy = y - touchOrigin.y;
        if (Math.max(Math.abs(dx), Math.abs(dy)) < 14)
            return;
        if (Math.abs(dx) > Math.abs(dy))
            app.game.setDirection({ x: dx > 0 ? 1 : -1, y: 0 });
        else
            app.game.setDirection({ x: 0, y: dy > 0 ? 1 : -1 });
        touchOrigin = { x, y };
    });
    surface.onTouchEnd((id) => {
        if (id === touchId)
            touchId = -1;
        if (control.fire)
            control.fire = false;
    });
    surface.onVisibilityChange((hidden) => {
        last = performance.now();
        // 切后台自动暂停，回到前台不偷跑
        if (hidden && app.game.phase === 'playing' && !paused) {
            paused = true;
            app.paused = true;
        }
    });
    // 主循环
    let last = performance.now();
    const loop = (now) => {
        const dt = Math.min((now - last) / 1000, 0.05);
        last = now;
        if (!paused)
            app.game.update(dt);
        shake = Math.max(0, shake - dt * 26);
        app.shake = shake;
        hud.time = app.game.elapsed;
        hud.score = app.game.score;
        hud.kills = app.game.kills;
        hud.length = app.game.player.cells.length;
        hud.speed = speedForLength(hud.length);
        hud.bannerTimer = Math.max(0, hud.bannerTimer - dt);
        // 结算落定：一次性写入最高分（浏览器 localStorage / 微信 storage 双端通用）
        if (app.game.phase !== 'playing' && !resultSaved) {
            resultSaved = true;
            if (app.game.score > best) {
                best = app.game.score;
                saveString('maze-hunter-best', String(best));
            }
            hud.best = best;
        }
        render(ctx, app);
        surface.requestFrame(loop);
    };
    surface.requestFrame(loop);
    // 暴露调试句柄，供浏览器自测脚本读取状态（不影响正式玩法）
    globalThis.__mazeHunter = app;
    return app;
}
// 双端启动：浏览器有 document，微信小游戏有 wx.createCanvas（无 DOM）。
// 光认 document 会让微信端永不 boot，白屏。
const g = globalThis;
const isWechat = typeof g.wx !== 'undefined' && typeof g.wx.createCanvas === 'function';
const isBrowser = typeof document !== 'undefined';
if (isBrowser || isWechat)
    boot();


})();

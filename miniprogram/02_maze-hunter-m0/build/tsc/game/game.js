import { DIRECTIONS, TUNING, keyOf, speedForLength } from '../constants.js';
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
export class Rng {
    constructor(seed) { this.seed = seed >>> 0 || 1; }
    next() {
        this.seed = (this.seed * 1664525 + 1013904223) >>> 0;
        return this.seed / 0x100000000;
    }
    int(maxExclusive) { return Math.floor(this.next() * maxExclusive); }
    pick(items) { return items[this.int(items.length)]; }
}
export class Game {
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

/**
 * 蛟龙大战 · 微信端 5 关程序化 BGM（老泡儿 2026-12-23 选定）
 * 1关=#10 星海漂流(116) → 2关=#1 霓虹脉冲(124) → 3关=#7 糖果冲刺(136)
 * → 4关=#4 赛博疾风(142) → 5关=#9 涡轮过载(150)，BPM 逐关递增。
 * 纯 WebAudio 合成、零外链零 base64，真机 wx.createWebAudioContext 可用；
 * 不使用 setInterval：每 2 小节按 ac.currentTime 提前排程，pause/resume 通过 ctx.suspend/resume 同步冻结。
 */
const BGM_TRACKS = { 1: 10, 2: 1, 3: 7, 4: 4, 5: 9 };
// 老泡儿 2026-12-28 选定 5 首新 BGM（试听台 bgm/01~05，mp3 放 assets/bgm/）：真机用 InnerAudioContext 直接播 mp3；
// 没有 createInnerAudioContext 的环境（冒烟测试桩 / 极老基础库）退回下面的 BGM_SCORES 合成引擎，保证有声。
const BGM_FILES = {
    1: 'assets/bgm/01_bubble_meadow.mp3',
    2: 'assets/bgm/02_candy_path.mp3',
    3: 'assets/bgm/03_dragon_dash.mp3',
    4: 'assets/bgm/04_rage_wave.mp3',
    5: 'assets/bgm/05_final_bubble.mp3',
};
// BGM_SCORES 按试听台曲目编号索引，BGM_TRACKS 负责把关卡号映射到曲目编号
const BGM_SCORES = {
    1: { name: '霓虹脉冲', bpm: 124, root: 57, scale: [0,2,3,5,7,8,10], chords: [0,5,3,7],
         k:'x...x...x...x...', s:'....x.......x...', h:'x.x.x.x.x.x.x.x.',
         b:[0,null,0,7,0,null,5,7,3,null,3,10,3,null,7,5],
         l:[7,null,10,12,null,10,7,null,5,null,7,10,null,12,10,7],
         lead:'square',bass:'sawtooth',cut:2600 },
    4: { name: '赛博疾风', bpm: 142, root: 52, scale: [0,2,3,5,7,8,10], chords: [0,3,10,7],
         k:'x..xx..xx..xx..x', s:'....x.......x...', h:'xxxxxxxxxxxxxxxx',
         b:[0,0,0,3,0,0,7,0,3,3,3,5,3,3,7,3],
         l:[12,10,7,10,12,null,14,12,10,7,5,7,10,null,7,5],
         lead:'square',bass:'sawtooth',cut:2900 },
    7: { name: '糖果冲刺', bpm: 136, root: 60, scale: [0,2,4,5,7,9,11], chords: [0,5,9,7],
         k:'x...x...x...x...', s:'....x.......x...', h:'x.x.x.x.x.x.x.x.',
         b:[0,7,0,7,4,7,4,7,5,0,5,0,7,0,7,4],
         l:[12,14,16,14,12,9,12,14,16,19,16,14,12,9,7,12],
         lead:'square', bass:'square', cut:4200 },
    9: { name: '涡轮过载', bpm: 150, root: 57, scale: [0,2,3,5,7,8,10], chords: [0,10,5,8],
         k:'x..xx..xx..xx..x', s:'....x..x....x..x', h:'xxxxxxxxxxxxxxxx',
         b:[0,0,0,7,3,3,7,7,5,5,5,0,8,8,7,5],
         l:[12,10,12,14,15,14,12,10,12,10,7,10,12,14,15,17],
         lead:'sawtooth', bass:'sawtooth', cut:3400 },
    10: { name: '星海漂流', bpm: 116, root: 62, scale: [0,2,3,5,7,9,10], chords: [0,5,9,7],
         k:'x.....x..x......', s:'....x.......x...', h:'x..xx..xx..xx..x',
         b:[0,null,0,3,null,5,null,7,5,null,3,null,0,null,10,7],
         l:[7,null,9,10,null,12,null,10,9,null,7,null,5,7,null,9],
         lead:'triangle', bass:'sawtooth', cut:2500 }
};
function bgmEnsureAudio(ac) {
    if (ac.__mazeNoise) return ac.__mazeNoise;
    try {
        const n = ac.createBuffer(1, ac.sampleRate, ac.sampleRate);
        const d = n.getChannelData(0);
        for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
        ac.__mazeNoise = n;
        return n;
    } catch (e) { return null; }
}
function bgmEnv(g, t, amp, dur) {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(amp, t + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
}
function bgmTone(ac, out, t, f, dur, type, amp, cut) {
    const o = ac.createOscillator(), g = ac.createGain(), flt = ac.createBiquadFilter();
    o.type = type; o.frequency.setValueAtTime(f, t);
    flt.type = 'lowpass'; flt.frequency.setValueAtTime(cut || 4000, t); flt.Q.value = 1.2;
    bgmEnv(g, t, amp, dur);
    o.connect(flt); flt.connect(g); g.connect(out);
    o.start(t); o.stop(t + dur + 0.02);
}
function bgmKick(ac, out, t, amp) {
    const o = ac.createOscillator(), g = ac.createGain();
    o.type = 'sine'; o.frequency.setValueAtTime(160, t);
    o.frequency.exponentialRampToValueAtTime(44, t + 0.11);
    bgmEnv(g, t, amp || 0.72, 0.24);
    o.connect(g); g.connect(out); o.start(t); o.stop(t + 0.26);
}
function bgmNoise(ac, out, noiseBuf, t, dur, amp, hp) {
    if (!noiseBuf) return;
    const s = ac.createBufferSource(), g = ac.createGain(), f = ac.createBiquadFilter();
    s.buffer = noiseBuf; f.type = 'highpass'; f.frequency.setValueAtTime(hp, t);
    bgmEnv(g, t, amp, dur);
    s.connect(f); f.connect(g); g.connect(out);
    s.start(t); s.stop(t + dur + 0.02);
}
function bgmMidi(root, scale, d) {
    const i = ((d % scale.length) + scale.length) % scale.length;
    return root + scale[i];
}
function bgmStep(ac, out, noiseBuf, tr, step, t) {
    const s = step % 128, bar = ((step / 16) | 0), pos = s % 16;
    const chord = tr.chords[bar % 4], B = s >= 64 ? 1 : 0;
    const chSemi = bgmMidi(tr.root, tr.scale, chord) - tr.root;
    const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);
    if (tr.k[pos] === 'x') bgmKick(ac, out, t, B && pos === 0 ? 0.80 : 0.68);
    if (tr.s[pos] === 'x') {
        bgmNoise(ac, out, noiseBuf, t, 0.14, B && pos === 12 ? 0.36 : 0.30, 1300);
        bgmTone(ac, out, t, 185, 0.09, 'triangle', 0.15, 1600);
    }
    if (tr.h[pos] === 'x') bgmNoise(ac, out, noiseBuf, t, B && pos === 14 ? 0.16 : 0.045, pos % 4 === 0 ? 0.13 : 0.085, 7200);
    const bd = tr.b[pos];
    if (bd !== null && bd !== undefined) {
        const m = bgmMidi(tr.root, tr.scale, 0) + chSemi + (tr.scale[((bd % tr.scale.length) + tr.scale.length) % tr.scale.length] || 0);
        bgmTone(ac, out, t, mtof(m), 0.14, tr.bass, 0.20, tr.bass === 'sine' ? 700 : 1100);
    }
    const ld = tr.l[pos];
    if (ld !== null && ld !== undefined) {
        const octUp = B && bar >= 6 && pos % 4 === 0 ? 12 : 0;
        const m = bgmMidi(tr.root, tr.scale, ld) + chSemi + octUp;
        bgmTone(ac, out, t, mtof(m), 0.16, tr.lead, 0.13, tr.cut);
        if (B && pos % 8 === 0) bgmTone(ac, out, t, mtof(m + 12), 0.10, 'triangle', 0.045, 5000);
    }
    if (pos === 0 && bar % 2 === 0 && B) {
        [0, 2, 4].forEach((i) => bgmTone(ac, out, t, mtof(bgmMidi(tr.root, tr.scale, i) + 12 + chSemi), 0.28, 'triangle', 0.035, 2600));
    }
}
function createBgm() {
    // 真机路径：wx.createInnerAudioContext 循环播包内新 mp3（老泡儿 2026-12-28 选定 bgm/01~05）
    const useInner = typeof wx !== 'undefined' && typeof wx.createInnerAudioContext === 'function';
    if (useInner) {
        let curLevel = 0, audio = null, pausedFlag = false;
        const destroy = () => {
            if (audio) {
                try { audio.stop(); audio.destroy(); } catch (e) {}
                audio = null;
            }
        };
        const play = (level) => {
            if (!MUSIC_ON) return;
            if (level === curLevel && audio) {
                if (pausedFlag) { pausedFlag = false; try { audio.play(); } catch (e) {} }
                return;
            }
            destroy();
            curLevel = level;
            pausedFlag = false;
            const file = BGM_FILES[level];
            if (!file) return;
            try {
                audio = wx.createInnerAudioContext();
                audio.src = file;
                audio.loop = true;
                audio.volume = 0.55;
                audio.play();
            } catch (e) { audio = null; }
        };
        const stop = () => { destroy(); curLevel = 0; pausedFlag = false; };
        return { play: play, stop: stop, unlock() {},
            tick() {},
            pause() { if (audio && !pausedFlag) { pausedFlag = true; try { audio.pause(); } catch (e) {} } },
            resume() { if (audio && pausedFlag) { pausedFlag = false; try { audio.play(); } catch (e) {} } },
            get trackId() { return BGM_FILES[curLevel] ? curLevel : 0; },
            get trackCount() { return Object.keys(BGM_FILES).length; }
        };
    }
    let ctx = null, out = null, noiseBuf = null;
    let curLevel = 0, step = 0, nextTime = 0;
    const ensure = () => {
        if (!ctx) {
            try {
                if (typeof wx !== 'undefined' && typeof wx.createWebAudioContext === 'function')
                    ctx = wx.createWebAudioContext();
            } catch (e) {}
            if (!ctx && globalThis.AudioContext) {
                try { ctx = new globalThis.AudioContext(); } catch (e) {}
            }
            if (!ctx) return null;
            out = ctx.createGain();
            out.gain.value = 0.52;
            out.connect(ctx.destination);
            noiseBuf = bgmEnsureAudio(ctx);
        }
        if (ctx.state === 'suspended') void ctx.resume();
        return ctx;
    };
    const stop = () => { curLevel = 0; step = 0; };
    const schedule = (level) => {
        if (!ctx || !out || curLevel !== level) return;
        const tr = BGM_SCORES[BGM_TRACKS[level]];
        if (!tr) return;
        const stepDur = 60 / tr.bpm / 4;
        let guard = 0;
        while (nextTime < ctx.currentTime + 0.32 && guard++ < 64) {
            try { bgmStep(ctx, out, noiseBuf, tr, step, nextTime); } catch (e) { break; }
            step++; nextTime += stepDur;
        }
    };
    const play = (level) => {
        if (!MUSIC_ON) return;
        if (level === curLevel && ctx) { schedule(level); return; }
        const ac = ensure();
        if (!ac) return;
        stop();
        curLevel = level;
        step = 0;
        nextTime = ac.currentTime + 0.04;
        schedule(level);
    };
    return { play: play, stop: stop, unlock: ensure,
        tick() { if (curLevel && ctx && ctx.state === 'running') schedule(curLevel); },
        pause() { if (ctx && ctx.state === 'running') void ctx.suspend(); },
        resume() { if (ctx && ctx.state === 'suspended') void ctx.resume(); },
        get trackId() { return BGM_TRACKS[curLevel] || 0; },
        get trackCount() { return Object.keys(BGM_TRACKS).length; }
    };
}

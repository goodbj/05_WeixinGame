export function createSfx() {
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

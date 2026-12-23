#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""10 首节奏感强的程序化循环 BGM 试听版（每首 16 秒，无缝循环）。
纯合成：kick/snare/hat + bass + arp + pad，无外部素材。
"""
import numpy as np, wave, os, math

SR = 44100
OUT = os.path.dirname(os.path.abspath(__file__))

# 音符名 -> 频率
def hz(n):  # midi
    return 440.0 * (2.0 ** ((n - 69) / 12.0))

def env(n, a, d, s, r):
    """ADSR 包络长度 n"""
    L = n
    out = np.zeros(L, dtype=np.float32)
    ai, di, ri = int(a*SR), int(d*SR), int(r*SR)
    si = max(0, L - ai - di - ri)
    if ai > 0: out[:ai] = np.linspace(0, 1, ai)
    if di > 0: out[ai:ai+di] = np.linspace(1, s, di)
    if si > 0: out[ai+di:ai+di+si] = s
    if ri > 0: out[L-ri:] = np.linspace(s, 0, ri)
    return out

def add(buf, sig, t):
    i = int(t*SR)
    if i < 0: sig = sig[-i:]; i = 0
    j = min(len(buf), i+len(sig))
    if j > i: buf[i:j] += sig[:j-i]

def osc(freq, dur, wave='sine', detune=0.0):
    n = int(dur*SR)
    t = np.arange(n)/SR
    if wave == 'sine': s = np.sin(2*np.pi*freq*t)
    elif wave == 'square': s = np.sign(np.sin(2*np.pi*freq*t))*0.7
    elif wave == 'saw': s = 2*((freq*t)%1.0)-1
    elif wave == 'tri': s = 2*np.abs(2*((freq*t)%1.0)-1)-1
    else: s = np.sin(2*np.pi*freq*t)
    if detune: s += 0.5*np.sin(2*np.pi*(freq*(1+detune))*t)
    return s.astype(np.float32)

def kick(dur=0.28):
    n=int(dur*SR); t=np.arange(n)/SR
    f = 150*np.exp(-t*22)+48
    s = np.sin(2*np.pi*np.cumsum(f)/SR)*np.exp(-t*12)
    return (s*0.9).astype(np.float32)

def snare(dur=0.2):
    n=int(dur*SR); rng=np.random.default_rng(7)
    noise=rng.normal(0,1,n).astype(np.float32)
    tone=np.sin(2*np.pi*180*np.arange(n)/SR).astype(np.float32)
    s=noise*np.exp(-np.arange(n)/SR*20)+tone*0.3*np.exp(-np.arange(n)/SR*30)
    return (s*0.45).astype(np.float32)

def hat(dur=0.07, open_=False):
    n=int((dur if not open_ else dur*4)*SR); rng=np.random.default_rng(11)
    noise=rng.normal(0,1,n).astype(np.float32)
    return (noise*np.exp(-np.arange(n)/SR*(30 if not open_ else 8))*0.18).astype(np.float32)

def clap(dur=0.18):
    n=int(dur*SR); rng=np.random.default_rng(13)
    noise=rng.normal(0,1,n).astype(np.float32)
    e=np.exp(-np.arange(n)/SR*18)
    return (noise*e*0.3).astype(np.float32)

def write_wav(name, buf, dur=16.0):
    # 循环填充到 dur 秒（尾部淡入淡出做无缝）
    need = int(dur*SR)
    if len(buf) < need:
        rep = int(math.ceil(need/len(buf)))
        buf = np.tile(buf, rep)[:need]
    else:
        buf = buf[:need]
    # 首尾 5ms 交叉淡化，避免爆音
    fade = int(0.005*SR)
    buf[:fade] *= np.linspace(0,1,fade)
    buf[-fade:] *= np.linspace(1,0,fade)
    buf = buf/max(1e-6, np.max(np.abs(buf)))
    buf = np.tanh(buf*1.1)*0.85
    pcm=(buf*32767).astype(np.int16)
    path=os.path.join(OUT,name)
    with wave.open(path,'wb') as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR)
        w.writeframes(pcm.tobytes())
    print(name, round(len(buf)/SR,1),'s')

def beat(pattern, bpm, bars=4):
    """pattern: dict beat_index -> ('k'|'s'|'h'|'o'|'c')"""
    beatd=60.0/bpm; total=beatd*4*bars
    buf=np.zeros(int(total*SR)+SR, dtype=np.float32)
    for bar in range(bars):
        for b in range(4):
            t=bar*4*beatd+b*beatd
            kk=pattern.get(b, '')
            for ch in kk:
                if ch=='k': add(buf,kick(),t)
                elif ch=='s': add(buf,snare(),t)
                elif ch=='h': add(buf,hat(),t)
                elif ch=='o': add(buf,hat(open_=True),t)
                elif ch=='c': add(buf,clap(),t)
            # offbeat hat
            if 'x' in kk: add(buf,hat(),t+beatd/2)
    return buf, total

def bassline(buf, notes, bpm, bars=4, wave='saw', gate=0.8):
    beatd=60.0/bpm
    for bar in range(bars):
        for i,n in enumerate(notes):
            t=bar*4*beatd+i*(4*beatd/len(notes))
            d=(4*beatd/len(notes))*gate
            s=osc(hz(n),d,wave)*env(int(d*SR),0.01,0.08,0.6,0.12)
            add(buf,s*0.30,t)

def arp(buf, notes, bpm, bars=4, step=0.25, wave='square', gain=0.12):
    beatd=60.0/bpm
    for bar in range(bars):
        for i in range(int(4*beatd/step)):
            n=notes[i%len(notes)]
            t=bar*4*beatd+i*step
            d=step*0.9
            s=osc(hz(n),d,wave)*env(int(d*SR),0.005,0.05,0.4,0.1)
            add(buf,s*gain,t)

def pad(buf, notes, bpm, bars=4, gain=0.06):
    beatd=60.0/bpm
    for bar in range(bars):
        for n in notes:
            t=bar*4*beatd; d=4*beatd
            s=osc(hz(n),d,'sine',detune=0.004)*env(int(d*SR),0.3,0.5,0.7,0.6)
            add(buf,s*gain,t)

# ---------- 10 首 ----------
# 1 霓虹疾驰 synthwave 128
b,t=beat({'0':'kx','1':'h','2':'sx','3':'h'},128); bassline(b,[36,36,43,36],128); arp(b,[60,64,67,72,67,64],128,step=0.1875); pad(b,[48,55,60],128); write_wav('01_neon_drive.wav',b[:int(t*SR)])
# 2 深空脉冲 techno 132
b,t=beat({'0':'k','1':'h','2':'ks','3':'h'},132); bassline(b,[33,33,33,40],132,wave='square'); arp(b,[57,57,64,57,60,57],132,step=0.227,wave='saw',gain=0.09); write_wav('02_deep_pulse.wav',b[:int(t*SR)])
# 3 像素冲锋 chiptune 140
b,t=beat({'0':'kx','1':'s','2':'kx','3':'s'},140); bassline(b,[40,47,40,45],140,wave='square'); arp(b,[64,71,76,71,67,64],140,step=0.214,wave='square',gain=0.10); write_wav('03_pixel_rush.wav',b[:int(t*SR)])
# 4  tribal 鼓点 120
b,t=beat({'0':'k','1':'c','2':'kh','3':'c'},120); bassline(b,[38,38,45,43],120,wave='sine'); pad(b,[50,57,62],120,gain=0.08); write_wav('04_tribal_beat.wav',b[:int(t*SR)])
# 5 暗巷追踪 breakbeat 145
b,t=beat({'0':'k','0.5':'s','1':'h','2':'ks','2.5':'s','3':'h'},145); bassline(b,[34,34,41,34],145,wave='saw'); arp(b,[58,61,65,70,65,61],145,step=0.207,wave='tri',gain=0.10); write_wav('05_shadow_chase.wav',b[:int(t*SR)])
# 6 星际舞池 house 126
b,t=beat({'0':'k','1':'h','2':'ks','3':'h'},126); bassline(b,[35,35,42,35],126,wave='sine'); arp(b,[59,63,66,71,66,63],126,step=0.238,wave='square',gain=0.09); pad(b,[47,54,59],126); write_wav('06_cosmic_house.wav',b[:int(t*SR)])
# 7 电弧 frenzy dnb 160
b,t=beat({'0':'k','0.75':'s','1.5':'h','2':'k','2.5':'s','3.5':'h'},160); bassline(b,[29,29,36,29],160,wave='saw'); arp(b,[53,60,65,72,65,60],160,step=0.187,wave='saw',gain=0.09); write_wav('07_voltage_frenzy.wav',b[:int(t*SR)])
# 8 熔岩核心 industrial 134
b,t=beat({'0':'k','1':'c','2':'k','3':'s'},134); bassline(b,[31,31,38,31],134,wave='saw'); arp(b,[55,55,62,58],134,step=0.224,wave='square',gain=0.08); write_wav('08_lava_core.wav',b[:int(t*SR)])
# 9 幽灵潜行 trip-hop 96
b,t=beat({'0':'k','1.5':'s','2':'k','3.5':'h'},96); bassline(b,[33,33,40,36],96,wave='sine'); pad(b,[45,52,57,60],96,gain=0.09); write_wav('09_ghost_shuffle.wav',b[:int(t*SR)])
# 10 终局冲刺 150
b,t=beat({'0':'kx','1':'s','2':'kx','3':'s'},150); bassline(b,[36,43,36,39],150,wave='saw'); arp(b,[60,67,72,75,72,67],150,step=0.2,wave='square',gain=0.10); pad(b,[48,55,60],150); write_wav('10_final_sprint.wav',b[:int(t*SR)])

print('ALL DONE')

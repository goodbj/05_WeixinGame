#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""蛟龙大战 · 音效候选试听台（程序化合成，无外部素材）

六组共 55 个候选：
  fire/       开火音效 10 个（Q 版吐泡泡）
  tail/       击中龙尾 / 击破 10 个
  wall/       子弹击中金属墙 5 个（清脆铛铛）
  walk/       玩家行走 10 个（嗡嗡沙沙，可循环）
  crash-win/  玩家撞 NPC · NPC 失败 10 个（撞击声 + 喜悦胜利拖尾）
  crash-lose/ 玩家撞 NPC · 玩家失败 10 个（撞击声 + 沮丧失败拖尾）

输出每个音效的 .wav + .mp3，并生成 index.html 试听页。
用法：python gen_sfx.py
"""
import os
import json
import subprocess
import wave
import numpy as np
from scipy import signal

SR = 44100
BASE = os.path.dirname(os.path.abspath(__file__))


# ---------------------------------------------------------------- 基础工具

def norm(x):
    m = float(np.max(np.abs(x))) if len(x) else 0.0
    return x / m if m > 1e-9 else x


def noise(n, seed):
    return np.random.default_rng(seed).standard_normal(n)


def bp(x, lo, hi, order=2):
    lo = max(20.0, float(lo))
    hi = min(SR / 2 - 200.0, float(hi))
    sos = signal.butter(order, [lo / (SR / 2), hi / (SR / 2)], btype='bandpass', output='sos')
    return signal.sosfilt(sos, x)


def hp(x, f, order=2):
    sos = signal.butter(order, f / (SR / 2), btype='highpass', output='sos')
    return signal.sosfilt(sos, x)


def lp(x, f, order=2):
    sos = signal.butter(order, f / (SR / 2), btype='lowpass', output='sos')
    return signal.sosfilt(sos, x)


def place(buf, sig, t=0.0, gain=1.0):
    i = int(round(t * SR))
    if i >= len(buf):
        return
    if i < 0:
        sig = sig[-i:]
        i = 0
    j = min(len(buf), i + len(sig))
    buf[i:j] += sig[:j - i] * gain


def finish(buf, peak=0.85, fade_out=0.012):
    x = np.asarray(buf, dtype=np.float64).copy()
    x -= np.mean(x)
    ni = min(len(x), int(0.0015 * SR))
    no = min(len(x), int(fade_out * SR))
    if ni > 0:
        x[:ni] *= np.linspace(0.0, 1.0, ni)
    if no > 0:
        x[-no:] *= np.linspace(1.0, 0.0, no)
    x = norm(x) * peak
    return x


# ---------------------------------------------------------------- 合成基元

def bubble(f0, f1, dur, decay=0.05, attack=0.004, harm=0.12, wobble=0.0, wob_hz=26.0, glide_tau=None):
    """吐泡泡：频率由 f0 快速上滑到 f1 的圆润正弦 + 快速衰减。"""
    n = int(dur * SR)
    t = np.arange(n) / SR
    tau = glide_tau if glide_tau is not None else dur * 0.32
    f = f1 - (f1 - f0) * np.exp(-t / tau)
    if wobble:
        f = f * (1.0 + wobble * np.exp(-t / (dur * 0.6)) * np.sin(2 * np.pi * wob_hz * t))
    ph = 2 * np.pi * np.cumsum(f) / SR
    env = np.clip(t / attack, 0.0, 1.0) * np.exp(-t / decay)
    env *= np.clip((dur - t) / (dur * 0.18 + 1e-6), 0.0, 1.0)
    return (np.sin(ph) + harm * np.sin(2 * ph)) * env


def click(seed, dur=0.006, lo=3000.0, hi=10000.0):
    n = int(dur * SR)
    t = np.arange(n) / SR
    x = norm(bp(noise(n, seed), lo, hi))
    env = np.clip(t / 0.0005, 0.0, 1.0) * np.exp(-t / (dur * 0.35))
    return x * env


def puff(seed, dur, lo, hi, decay):
    n = int(dur * SR)
    t = np.arange(n) / SR
    x = norm(bp(noise(n, seed), lo, hi))
    env = np.clip(t / 0.002, 0.0, 1.0) * np.exp(-t / decay)
    env *= np.clip((dur - t) / (dur * 0.25 + 1e-6), 0.0, 1.0)
    return x * env


def tone(f0, f1, dur, decay, harm=0.0, attack=0.002, tau_frac=0.35,
         vib=0.0, vib_hz=12.0, vib_decay_frac=1.0):
    """下滑/上滑单音：f0 起音，指数滑向 f1。"""
    n = int(dur * SR)
    t = np.arange(n) / SR
    f = f1 + (f0 - f1) * np.exp(-t / (dur * tau_frac))
    if vib:
        f = f * (1.0 + vib * np.exp(-t / (dur * vib_decay_frac)) * np.sin(2 * np.pi * vib_hz * t))
    ph = 2 * np.pi * np.cumsum(f) / SR
    env = np.clip(t / attack, 0.0, 1.0) * np.exp(-t / decay)
    env *= np.clip((dur - t) / (dur * 0.12 + 1e-6), 0.0, 1.0)
    return (np.sin(ph) + harm * np.sin(2 * ph)) * env


def ping(f, dur, decay, harm=0.0, attack=0.001):
    n = int(dur * SR)
    t = np.arange(n) / SR
    env = np.clip(t / attack, 0.0, 1.0) * np.exp(-t / decay)
    env *= np.clip((dur - t) / (dur * 0.2 + 1e-6), 0.0, 1.0)
    x = np.sin(2 * np.pi * f * t)
    if harm:
        x += harm * np.sin(2 * np.pi * f * 2.02 * t)
    return x * env


def crack(seed, dur, lo, hi, decay, order=2):
    n = int(dur * SR)
    t = np.arange(n) / SR
    x = norm(bp(noise(n, seed), lo, hi, order))
    env = np.clip(t / 0.0006, 0.0, 1.0) * np.exp(-t / decay)
    env *= np.clip((dur - t) / (dur * 0.2 + 1e-6), 0.0, 1.0)
    return x * env


def wood(f, dur=0.12, decay=0.03):
    n = int(dur * SR)
    t = np.arange(n) / SR
    env = np.clip(t / 0.0008, 0.0, 1.0) * np.exp(-t / decay)
    env *= np.clip((dur - t) / (dur * 0.12 + 1e-6), 0.0, 1.0)
    return (np.sin(2 * np.pi * f * t)
            + 0.35 * np.sin(2 * np.pi * f * 2.58 * t)
            + 0.18 * np.sin(2 * np.pi * f * 4.1 * t)) * env


def shards(seed, dur, count, f_lo, f_hi, t0=0.02, decay=0.02):
    buf = np.zeros(int(dur * SR))
    rng = np.random.default_rng(seed)
    for _ in range(count):
        tt = t0 + rng.uniform(0.0, max(0.001, dur * 0.6))
        f = rng.uniform(f_lo, f_hi)
        d = rng.uniform(decay * 0.5, decay * 1.7)
        g = rng.uniform(0.35, 1.0)
        place(buf, ping(f, 0.07, d), tt, g)
    return buf


def metal(f0, dur, seed=0, ratios=None, decay=0.12, shine=0.5, body=0.3,
          detune=0.004, spring=0.0):
    """金属碰撞：非谐泛音列 + 高频瞬态击点 + 低频体感 + 可选弹簧余震。"""
    n = int(dur * SR)
    t = np.arange(n) / SR
    if ratios is None:
        ratios = [1.0, 1.59, 2.14, 2.66, 3.16, 4.05, 5.2]
    x = np.zeros(n)
    for i, r in enumerate(ratios):
        f = f0 * r
        if f > SR * 0.45:
            continue
        a = 1.0 / (1.0 + 0.55 * i)
        d = decay / (r ** 0.7)
        s = (np.sin(2 * np.pi * f * t)
             + 0.5 * np.sin(2 * np.pi * f * (1.0 + detune * (1 if i % 2 == 0 else -1)) * t + 0.6 * i))
        x += a * s * np.exp(-t / d)
    x = norm(x)
    tick = norm(bp(noise(n, seed), 3500, 12000)) * np.exp(-t / 0.0028) * shine
    x += tick
    x += body * np.sin(2 * np.pi * f0 * 0.24 * t) * np.exp(-t / 0.03)
    if spring > 0:
        fm = 1.0 + 0.012 * np.sin(2 * np.pi * 26 * t) * np.exp(-t / 0.10)
        ph = 2 * np.pi * np.cumsum(f0 * 0.82 * fm) / SR
        x += spring * np.sin(ph) * np.exp(-t / (decay * 1.1))
    x *= np.clip(t / 0.0008, 0.0, 1.0)
    x *= np.clip((dur - t) / (dur * 0.15 + 1e-6), 0.0, 1.0)
    return x


def walk_sound(seed, dur, step_hz, buzz_f, buzz_gain, sand_gain, sand_lo, sand_hi,
               thump_gain=0.35, rough=0.25, flutter_mul=2.0, buzz_lp=520.0,
               sand_step_depth=0.55, thump_f0=105.0, am_hz=0.0):
    """行走：嗡嗡（谐波堆叠 + 颤音）+ 沙沙（带通噪声 + 步伐包络）+ 轻脚步。"""
    n = int(dur * SR)
    t = np.arange(n) / SR
    # 沙沙
    nz = norm(bp(noise(n, seed + 1), sand_lo, sand_hi))
    step = np.abs(np.sin(np.pi * step_hz * t)) ** 1.4
    grain = norm(bp(noise(n, seed + 2), 3.0, 40.0, order=1))
    grain = 0.55 + 0.45 * np.clip(grain, 0, None)
    sand = nz * (1.0 - sand_step_depth + sand_step_depth * step) * grain
    # 嗡嗡
    ph = 2 * np.pi * buzz_f * t
    buzz = np.zeros(n)
    for k in range(1, 7):
        buzz += np.sin(k * ph) / k
    buzz = lp(buzz, buzz_lp, order=2)
    fl = 0.6 + 0.4 * np.sin(2 * np.pi * step_hz * flutter_mul * t + 0.7) ** 2
    if am_hz > 0:
        fl = fl * (0.7 + 0.3 * np.sin(2 * np.pi * am_hz * t))
    buzz = buzz * fl
    # 轻脚步
    th = np.zeros(n)
    k = 0
    while k / step_hz < dur - 0.02:
        place(th, tone(thump_f0, thump_f0 * 0.5, 0.09, decay=0.028, attack=0.003), k / step_hz, 1.0)
        k += 1
    buf = norm(sand) * sand_gain + norm(buzz) * buzz_gain + norm(th) * thump_gain
    if rough > 0:
        cr = norm(bp(noise(n, seed + 3), 1200, 5000)) * np.abs(bp(noise(n, seed + 4), 6.0, 30.0, order=1))
        buf += norm(cr) * rough * 0.35
    return buf


# ---------------------------------------------------------------- 四组候选

def build_fire():
    items = []

    def new(slug, name, desc, dur):
        return dict(slug=slug, name=name, desc=desc, buf=np.zeros(int(dur * SR)), peak=0.82, loop=False)

    # 01 经典啵泡泡
    it = new('01_classic_bo', '经典啵泡泡', '圆润“啵”一声，上升滑音，最经典的 Q 版吐泡泡', 0.16)
    place(it['buf'], bubble(420, 1350, 0.13, decay=0.05), 0, 0.9)
    place(it['buf'], click(11, 0.006, 3000, 9000), 0, 0.25)
    place(it['buf'], puff(12, 0.07, 500, 2500, 0.016), 0, 0.16)
    items.append(it)

    # 02 双连啵啵
    it = new('02_double_bo', '双连啵啵', '「啵、啵」两连发，间隔 70ms，节奏感强', 0.24)
    place(it['buf'], bubble(400, 1250, 0.105, decay=0.045), 0, 0.85)
    place(it['buf'], click(21, 0.006, 3000, 9000), 0, 0.22)
    place(it['buf'], bubble(500, 1550, 0.105, decay=0.045), 0.07, 0.85)
    place(it['buf'], click(22, 0.006, 3400, 9500), 0.07, 0.22)
    items.append(it)

    # 03 弹跳泡泡
    it = new('03_boing_bubble', '弹跳泡泡', '带点“boing”回弹感的弹力泡泡，圆滚滚', 0.20)
    place(it['buf'], bubble(260, 760, 0.17, decay=0.10, wobble=0.16, wob_hz=32, harm=0.18), 0, 1.0)
    place(it['buf'], click(31, 0.006, 2500, 8000), 0, 0.2)
    items.append(it)

    # 04 啵噜噜三连
    it = new('04_triple_bulu', '啵噜噜三连', '三颗小泡连吐：嘟噜噜往上走，俏皮', 0.23)
    for i, (tt, f0, f1) in enumerate([(0.0, 450, 1250), (0.045, 560, 1500), (0.09, 680, 1750)]):
        place(it['buf'], bubble(f0, f1, 0.075, decay=0.03), tt, 0.8)
        place(it['buf'], click(40 + i, 0.005, 3200, 9000), tt, 0.18)
    items.append(it)

    # 05 水泡咕嘟
    it = new('05_gudu_bubble', '水泡咕嘟', '偏低沉的咕嘟水泡，湿润软乎', 0.26)
    place(it['buf'], bubble(210, 620, 0.19, decay=0.09, harm=0.22), 0, 0.9)
    place(it['buf'], bubble(170, 480, 0.12, decay=0.05), 0.07, 0.45)
    place(it['buf'], puff(51, 0.10, 200, 900, 0.03), 0, 0.2)
    items.append(it)

    # 06 清脆小泡
    it = new('06_crisp_bubble', '清脆小泡', '高频亮脆的「啵叮」，最轻快', 0.13)
    place(it['buf'], bubble(760, 2200, 0.085, decay=0.03, harm=0.08), 0, 0.9)
    place(it['buf'], click(61, 0.006, 4000, 12000), 0, 0.4)
    place(it['buf'], ping(3400, 0.06, 0.015), 0.01, 0.1)
    items.append(it)

    # 07 胖嘟嘟大泡
    it = new('07_chubby_bubble', '胖嘟嘟大泡', '低沉饱满的大泡泡，憨憨的', 0.26)
    place(it['buf'], bubble(170, 500, 0.22, decay=0.10, harm=0.25), 0, 1.0)
    place(it['buf'], puff(71, 0.10, 300, 1200, 0.03), 0, 0.22)
    place(it['buf'], click(72, 0.007, 1500, 4000), 0, 0.16)
    items.append(it)

    # 08 啵唧弹射
    it = new('08_zhiji_launch', '啵唧弹射', '快速上滑带点弹射气流感，出膛利索', 0.16)
    place(it['buf'], bubble(520, 1900, 0.10, decay=0.04, wobble=0.06, wob_hz=60), 0, 0.9)
    place(it['buf'], puff(81, 0.09, 1500, 7000, 0.03), 0, 0.28)
    place(it['buf'], click(82, 0.006, 3500, 10000), 0, 0.3)
    place(it['buf'], tone(160, 70, 0.08, decay=0.03), 0, 0.25)
    items.append(it)

    # 09 糖果泡泡
    it = new('09_candy_bubble', '糖果泡泡', '泡泡炸开再带一颗亮晶晶的小高音，甜甜的', 0.20)
    place(it['buf'], bubble(480, 1400, 0.11, decay=0.05), 0, 0.85)
    place(it['buf'], click(91, 0.006, 3000, 9000), 0, 0.25)
    place(it['buf'], ping(2640, 0.09, 0.03), 0.055, 0.28)
    place(it['buf'], ping(3960, 0.07, 0.02), 0.07, 0.12)
    items.append(it)

    # 10 悠悠气泡
    it = new('10_lazy_bubble', '悠悠气泡', '慢悠悠带点晃动的软泡泡，后面跟一颗小尾泡', 0.28)
    place(it['buf'], bubble(320, 820, 0.20, decay=0.11, wobble=0.07, wob_hz=18, harm=0.15), 0, 0.85)
    place(it['buf'], click(101, 0.006, 2500, 8000), 0, 0.15)
    place(it['buf'], bubble(350, 880, 0.08, decay=0.03), 0.15, 0.4)
    place(it['buf'], click(102, 0.005, 3000, 8000), 0.15, 0.12)
    items.append(it)

    return items


def build_tail():
    items = []

    def new(slug, name, desc, dur):
        return dict(slug=slug, name=name, desc=desc, buf=np.zeros(int(dur * SR)), peak=0.88, loop=False)

    # 01 脆皮崩断
    it = new('01_crisp_snap', '脆皮崩断', '啪一声脆断 + 低音垫底，干净利落', 0.28)
    place(it['buf'], crack(201, 0.07, 1200, 5000, 0.016), 0, 0.9)
    place(it['buf'], ping(1850, 0.09, 0.02, harm=0.3), 0, 0.45)
    place(it['buf'], tone(160, 62, 0.17, decay=0.05), 0, 0.75)
    place(it['buf'], bubble(420, 1100, 0.05, decay=0.02), 0.035, 0.25)
    items.append(it)

    # 02 咔嚓折断
    it = new('02_kacha_break', '咔嚓折断', '双击「咔嚓」两段断，木头折断感', 0.28)
    place(it['buf'], crack(202, 0.05, 1800, 5500, 0.010), 0, 0.9)
    place(it['buf'], crack(203, 0.08, 700, 3200, 0.02), 0.055, 0.85)
    place(it['buf'], tone(140, 56, 0.19, decay=0.06), 0.04, 0.8)
    place(it['buf'], ping(1200, 0.08, 0.015), 0.06, 0.25)
    items.append(it)

    # 03 泡泡炸裂
    it = new('03_bubble_burst', '泡泡炸裂', '啵爆 + 噗通，Q 版软萌击破', 0.30)
    place(it['buf'], bubble(700, 1900, 0.06, decay=0.018, harm=0.05), 0, 0.9)
    place(it['buf'], crack(204, 0.05, 600, 3000, 0.014), 0, 0.5)
    place(it['buf'], tone(190, 70, 0.20, decay=0.055), 0.015, 0.7)
    place(it['buf'], puff(205, 0.12, 250, 1400, 0.03), 0, 0.3)
    place(it['buf'], ping(1500, 0.10, 0.025, harm=0.2), 0.05, 0.2)
    items.append(it)

    # 04 木头咔吧
    it = new('04_wood_kaba', '木头咔吧', '木鱼质感的咔吧，敲木头感强', 0.28)
    place(it['buf'], wood(620, 0.13, 0.03), 0, 0.8)
    place(it['buf'], wood(430, 0.12, 0.028), 0.045, 0.75)
    place(it['buf'], crack(206, 0.05, 600, 3200, 0.012), 0.02, 0.5)
    place(it['buf'], tone(150, 60, 0.15, decay=0.045), 0, 0.55)
    items.append(it)

    # 05 金属脆断
    it = new('05_metal_snap', '金属脆断', '金属片崩断带余响，硬核一点', 0.35)
    place(it['buf'], crack(207, 0.05, 2500, 8000, 0.010), 0, 0.8)
    place(it['buf'], ping(1450, 0.22, 0.055, harm=0.25), 0, 0.45)
    place(it['buf'], ping(2360, 0.16, 0.035, harm=0.2), 0.01, 0.35)
    place(it['buf'], tone(220, 74, 0.19, decay=0.055), 0, 0.7)
    items.append(it)

    # 06 胖拳重击
    it = new('06_heavy_punch', '胖拳重击', '低音「咚」的重拳 + 碎裂，打击感最重', 0.36)
    place(it['buf'], tone(130, 42, 0.30, decay=0.085, harm=0.18), 0, 1.0)
    place(it['buf'], crack(208, 0.06, 120, 2200, 0.016), 0, 0.7)
    place(it['buf'], tone(180, 60, 0.16, decay=0.04), 0.02, 0.4)
    place(it['buf'], ping(1800, 0.09, 0.02), 0.015, 0.18)
    items.append(it)

    # 07 拔节啵
    it = new('07_pull_bo', '拔节啵', '「啵」地拔下一节，音高往下掉，轻巧省事', 0.26)
    place(it['buf'], click(209, 0.007, 2200, 7000), 0, 0.3)
    place(it['buf'], tone(900, 300, 0.12, decay=0.045, harm=0.15), 0, 0.85)
    place(it['buf'], bubble(350, 750, 0.07, decay=0.025), 0.02, 0.4)
    place(it['buf'], tone(120, 52, 0.12, decay=0.04), 0.03, 0.4)
    items.append(it)

    # 08 碎裂哗啦
    it = new('08_shatter_crash', '碎裂哗啦', '先断后碎，哗啦啦掉渣，碎片感足', 0.34)
    place(it['buf'], crack(210, 0.06, 1400, 5200, 0.014), 0, 0.9)
    place(it['buf'], shards(211, 0.30, 16, 1800, 5600, t0=0.025, decay=0.022), 0, 0.7)
    place(it['buf'], tone(150, 58, 0.16, decay=0.05), 0, 0.6)
    place(it['buf'], puff(212, 0.10, 500, 3000, 0.03), 0.02, 0.2)
    items.append(it)

    # 09 弹弓崩断
    it = new('09_slingshot_snap', '弹弓崩断', '皮筋崩开的「崩」声 + 弹颤尾音', 0.30)
    place(it['buf'], crack(213, 0.05, 1600, 6000, 0.012), 0, 0.85)
    place(it['buf'], tone(300, 130, 0.20, decay=0.07, harm=0.35, vib=0.06, vib_hz=26), 0.005, 0.85)
    place(it['buf'], tone(130, 55, 0.15, decay=0.045), 0, 0.55)
    items.append(it)

    # 10 嗷呜断尾
    it = new('10_aowu_tail', '嗷呜断尾', '卡通小惨叫 + 断尾，「嗷呜——」最 Q 最可爱', 0.32)
    place(it['buf'], tone(950, 1400, 0.06, decay=0.03, attack=0.005), 0, 0.5)
    place(it['buf'], tone(1250, 480, 0.20, decay=0.07, harm=0.18, vib=0.05, vib_hz=14), 0.05, 0.8)
    place(it['buf'], crack(214, 0.04, 1200, 4500, 0.010), 0.04, 0.45)
    place(it['buf'], tone(130, 55, 0.12, decay=0.04), 0.05, 0.35)
    items.append(it)

    return items


def build_wall():
    items = []

    def new(slug, name, desc, dur):
        return dict(slug=slug, name=name, desc=desc, buf=np.zeros(int(dur * SR)), peak=0.85, loop=False)

    # 01 清脆小铛
    it = new('01_crisp_dang', '清脆小铛', '高频清亮的一声「铛」，余音短、最百搭', 0.30)
    it['buf'] += metal(1850, 0.30, 301, [1.0, 1.59, 2.14, 2.66, 3.16, 4.05], decay=0.085, shine=0.55, body=0.22)
    items.append(it)

    # 02 厚壁钢铛
    it = new('02_thick_steel_dang', '厚壁钢铛', '厚金属墙的浑厚「铛——」，余音长一点、有分量', 0.50)
    it['buf'] += metal(1180, 0.50, 302, [1.0, 2.0, 2.76, 3.5, 4.5, 5.4, 6.8], decay=0.17, shine=0.35, body=0.5)
    items.append(it)

    # 03 叮铛双响
    it = new('03_ding_dang_double', '叮铛双响', '「铛 + 回弹小叮」，二次弹跳感', 0.34)
    it['buf'] += metal(1560, 0.34, 303, [1.0, 1.59, 2.14, 2.66, 3.16], decay=0.075, shine=0.5, body=0.25)
    place(it['buf'], metal(1650, 0.24, 304, [1.0, 1.59, 2.14, 2.66], decay=0.06, shine=0.4, body=0.15), 0.06, 0.45)
    items.append(it)

    # 04 薄铁片叮
    it = new('04_thin_tin_ding', '薄铁片叮', '薄铁皮那种尖亮「叮」，最清脆短促', 0.20)
    it['buf'] += metal(2450, 0.20, 305, [1.0, 1.6, 2.4, 3.3, 4.4], decay=0.05, shine=0.8, body=0.12, detune=0.006)
    items.append(it)

    # 05 钢簧余震
    it = new('05_spring_ring', '钢簧余震', '带弹簧余震的「铛嘤～」，金属震感拉满', 0.55)
    it['buf'] += metal(1080, 0.55, 306, [1.0, 1.59, 2.14, 2.66, 3.16, 4.05], decay=0.15, shine=0.4, body=0.35, spring=0.32)
    items.append(it)

    return items


def build_walk():
    items = []

    def new(slug, name, desc, dur):
        return dict(slug=slug, name=name, desc=desc, buf=np.zeros(int(dur * SR)), peak=0.68, loop=True)

    specs = [
        ('01_fine_rustle', '细沙沙', '细碎沙沙声 + 轻脚步，最自然的走路', 0.5,
         dict(seed=401, step_hz=6, buzz_f=110, buzz_gain=0.25, sand_gain=0.9, sand_lo=1800, sand_hi=5200,
              thump_gain=0.26, rough=0.2, buzz_lp=420)),
        ('02_low_buzz_step', '低嗡步', '低频嗡嗡底噪 + 沙沙，沉稳', 0.5,
         dict(seed=402, step_hz=6, buzz_f=72, buzz_gain=0.75, sand_gain=0.45, sand_lo=1200, sand_hi=3800,
              thump_gain=0.32, rough=0.15, buzz_lp=300)),
        ('03_bug_buzz', '小虫嗡嗡', '嗡嗡颤音 + 沙沙，虫感足', 0.5,
         dict(seed=403, step_hz=6, buzz_f=150, buzz_gain=0.7, sand_gain=0.5, sand_lo=1600, sand_hi=4800,
              thump_gain=0.15, rough=0.2, flutter_mul=3.0, buzz_lp=650)),
        ('04_soft_pad_rustle', '软垫沙沙', '闷一点的沙沙脚步，软绵绵', 0.5,
         dict(seed=404, step_hz=6, buzz_f=95, buzz_gain=0.3, sand_gain=0.85, sand_lo=600, sand_hi=2200,
              thump_gain=0.3, rough=0.1, buzz_lp=350)),
        ('05_grass_swish', '草叶擦擦', '高频擦擦声带颗粒感，像踩草叶', 0.5,
         dict(seed=405, step_hz=6, buzz_f=120, buzz_gain=0.2, sand_gain=0.9, sand_lo=2400, sand_hi=7000,
              thump_gain=0.2, rough=0.55, buzz_lp=420)),
        ('06_balanced_buzz_rustle', '嗡嗡沙沙（均衡）', '嗡嗡与沙沙五五开，标准版', 0.5,
         dict(seed=406, step_hz=6, buzz_f=105, buzz_gain=0.55, sand_gain=0.7, sand_lo=1500, sand_hi=4500,
              thump_gain=0.3, rough=0.2, buzz_lp=480)),
        ('07_light_patter', '轻快哒哒', '轻快小脚步「哒哒」+ 沙沙，Q 版轻巧', 0.5,
         dict(seed=407, step_hz=8, buzz_f=130, buzz_gain=0.25, sand_gain=0.55, sand_lo=1400, sand_hi=4200,
              thump_gain=0.5, rough=0.15, buzz_lp=480, thump_f0=170.0)),
        ('08_dragon_scale_rub', '龙鳞摩擦', '带鳞片唰唰感的沙沙，贴合龙角色', 0.5,
         dict(seed=408, step_hz=6, buzz_f=88, buzz_gain=0.35, sand_gain=0.8, sand_lo=1800, sand_hi=6000,
              thump_gain=0.22, rough=0.5, buzz_lp=420)),
        ('09_electric_gadfly', '电虻嗡沙', '嗡嗡带电感颤音 + 沙沙，最「嗡」', 0.5,
         dict(seed=409, step_hz=6, buzz_f=125, buzz_gain=0.8, sand_gain=0.5, sand_lo=1500, sand_hi=5000,
              thump_gain=0.12, rough=0.25, flutter_mul=3.0, buzz_lp=800, am_hz=46.0)),
        ('10_lazy_shuffle', '懒洋洋拖步', '慢吞吞拖地的沙沙声，悠哉', 0.8,
         dict(seed=410, step_hz=5, buzz_f=66, buzz_gain=0.45, sand_gain=0.75, sand_lo=500, sand_hi=2400,
              thump_gain=0.22, rough=0.1, buzz_lp=260, sand_step_depth=0.35)),
    ]
    for slug, name, desc, dur, kw in specs:
        it = new(slug, name, desc, dur)
        it['buf'] += walk_sound(dur=dur, **kw)
        items.append(it)

    return items


def crash_impact(buf, seed, t0=0.0, weight=1.0, bright=1.0):
    """撞 NPC 共用撞击基底：低频重击 + 碎裂噪声 + 体感下潜。"""
    place(buf, tone(150 * weight, 52, 0.20, decay=0.055, harm=0.22), t0, 0.95 * weight)
    place(buf, crack(seed, 0.06, 800, 4600 * bright, 0.014), t0, 0.75)
    place(buf, tone(95, 38, 0.15, decay=0.04), t0 + 0.01, 0.55 * weight)
    place(buf, puff(seed + 1, 0.10, 350, 2200, 0.03), t0, 0.3)


def shared_crash_impact(buf, t0=0.0):
    """撞 NPC 共用撞击「咚」（老泡儿 2026-12-28：不管谁撞谁，撞击声必须一模一样）。"""
    crash_impact(buf, 900, t0, 1.0, 0.95)


def punch_blast(buf, seed, t0=0.08, weight=1.0, bright=1.0, body=1.0,
                tail_dur=1.1, tail_decay=0.32, tail_gain=0.42):
    """沉闷爆炸（有爆炸感版）：宽带爆点 + 高频炸裂 + 低频轰 + 中低噪声团 + 短余震。
    老泡儿 2026-12-28：原来 3 秒太长、尾音太闷没爆炸感——现在爆点更脆、余震收到 ~1.5 秒。"""
    place(buf, crack(seed, 0.16, 320 * bright, 2600 * bright, 0.045), t0, 0.95)       # 主爆点（宽带脆爆）
    place(buf, crack(seed + 1, 0.07, 900 * bright, 5200 * bright, 0.016), t0, 0.60)   # 高频炸裂点
    place(buf, tone(118 * weight, 38, 0.34, decay=0.085, harm=0.22), t0, 0.95 * body)  # 低频轰
    place(buf, tone(62 * weight, 26, 0.50, decay=0.15), t0 + 0.01, 0.65 * body)        # 超低频体感
    place(buf, crack(seed + 2, 0.42, 90, 900, 0.12), t0 + 0.01, 0.70)                  # 中低噪声团（爆炸体）
    place(buf, crack(seed + 3, tail_dur, 45, 260, tail_decay), t0 + 0.05, tail_gain)   # 短余震


def build_crash_win():
    """玩家撞 NPC · NPC 失败：共用撞击「咚」+ 沉闷爆炸（约 1.5 秒，要炸得出来；老泡儿 2026-12-28）。"""
    items = []

    def new(slug, name, desc, dur):
        return dict(slug=slug, name=name, desc=desc, buf=np.zeros(int(dur * SR)), peak=0.88, loop=False)

    # 01 轰隆闷爆
    it = new('01_muffled_boom', '轰隆闷爆', '共用撞击「咚」+ 爆点脆、低频轰的闷爆，余震收到 1.5 秒', 1.5)
    shared_crash_impact(it['buf'])
    punch_blast(it['buf'], 931, 0.08, 1.0, 1.0, 1.0, 1.2, 0.34, 0.45)
    place(it['buf'], tone(45, 22, 0.9, decay=0.32), 0.12, 0.30)
    items.append(it)

    # 02 爆裂双响
    it = new('02_double_blast', '爆裂双响', '「轰—轰」两连爆，第二下更沉，炸裂感最足', 1.55)
    shared_crash_impact(it['buf'])
    punch_blast(it['buf'], 933, 0.08, 0.95, 1.0, 1.0, 0.9, 0.28, 0.38)
    place(it['buf'], crack(934, 0.14, 300, 2400, 0.04), 0.26, 0.80)
    place(it['buf'], tone(105, 36, 0.32, decay=0.08, harm=0.18), 0.26, 0.75)
    place(it['buf'], crack(935, 1.0, 45, 260, 0.32), 0.30, 0.45)
    items.append(it)

    # 03 炸裂带火星
    it = new('03_spark_burst', '炸裂带火星', '爆点更亮还带碎屑火星，炸完剩一点噼啪', 1.5)
    shared_crash_impact(it['buf'])
    punch_blast(it['buf'], 936, 0.08, 1.0, 1.2, 1.0, 1.0, 0.30, 0.40)
    place(it['buf'], shards(937, 0.9, 10, 500, 1800, t0=0.10, decay=0.05), 0, 0.35)
    items.append(it)

    # 04 厚闷炮仗
    it = new('04_thick_firecracker', '厚闷炮仗', '炸点厚实一点、偏闷，像大号炮仗在厚墙里炸', 1.55)
    shared_crash_impact(it['buf'])
    punch_blast(it['buf'], 938, 0.08, 1.1, 0.85, 1.15, 1.2, 0.36, 0.45)
    place(it['buf'], puff(939, 0.22, 150, 1200, 0.05), 0.07, 0.60)
    items.append(it)

    # 05 闷雷一响
    it = new('05_thunder_boom', '闷雷一响', '爆完半拍又来一声低闷回响，像雷声滚了一下', 1.6)
    shared_crash_impact(it['buf'])
    punch_blast(it['buf'], 940, 0.08, 1.0, 1.0, 1.0, 1.1, 0.30, 0.40)
    place(it['buf'], tone(75, 30, 0.6, decay=0.22, harm=0.10), 0.48, 0.40)
    place(it['buf'], crack(941, 0.7, 60, 380, 0.24), 0.48, 0.32)
    items.append(it)

    # 06 爆后塌方
    it = new('06_cave_in', '爆后塌方', '爆完低频碎石哗啦塌下来，塌方既视感', 1.6)
    shared_crash_impact(it['buf'])
    punch_blast(it['buf'], 942, 0.08, 1.0, 1.05, 1.0, 1.1, 0.32, 0.42)
    place(it['buf'], shards(943, 1.1, 9, 120, 480, t0=0.12, decay=0.09), 0, 0.40)
    items.append(it)

    # 07 低沉爆裂
    it = new('07_low_crack_boom', '低沉爆裂', '爆点带木质脆裂体感，低沉里带一记「咔嚓」', 1.45)
    shared_crash_impact(it['buf'])
    punch_blast(it['buf'], 944, 0.08, 0.95, 1.05, 1.0, 1.0, 0.28, 0.38)
    place(it['buf'], wood(80, 0.16, 0.045), 0.08, 0.50)
    items.append(it)

    # 08 连环闷爆
    it = new('08_triple_blast', '连环闷爆', '「轰-轰-轰」三连爆，一下比一下小，节奏感强', 1.6)
    shared_crash_impact(it['buf'])
    punch_blast(it['buf'], 945, 0.08, 0.95, 1.0, 1.0, 0.8, 0.24, 0.32)
    place(it['buf'], crack(946, 0.14, 300, 2400, 0.04), 0.24, 0.65)
    place(it['buf'], tone(100, 34, 0.30, decay=0.08, harm=0.15), 0.24, 0.60)
    place(it['buf'], crack(947, 0.14, 280, 2000, 0.04), 0.40, 0.45)
    place(it['buf'], tone(90, 30, 0.30, decay=0.09, harm=0.12), 0.40, 0.42)
    place(it['buf'], crack(948, 1.1, 45, 260, 0.32), 0.44, 0.40)
    items.append(it)

    # 09 轰隆远去
    it = new('09_rumble_away', '轰隆远去', '爆炸后低频轰隆往下沉、远去，尾音 1.6 秒收干净', 1.6)
    shared_crash_impact(it['buf'])
    punch_blast(it['buf'], 949, 0.08, 1.0, 1.0, 1.0, 1.2, 0.36, 0.42)
    place(it['buf'], tone(85, 26, 1.3, decay=0.55), 0.12, 0.40)
    place(it['buf'], crack(950, 1.3, 40, 220, 0.55), 0.10, 0.35)
    items.append(it)

    # 10 炸开余震
    it = new('10_aftershock', '炸开余震', '爆完停半拍来一下小余震，收尾利索', 1.5)
    shared_crash_impact(it['buf'])
    punch_blast(it['buf'], 951, 0.08, 1.0, 1.0, 1.0, 0.9, 0.26, 0.36)
    place(it['buf'], tone(70, 28, 0.7, decay=0.28), 0.72, 0.35)
    place(it['buf'], crack(952, 0.8, 45, 260, 0.34), 0.72, 0.35)
    items.append(it)

    return items


def build_crash_lose():
    """玩家撞 NPC · 玩家失败：撞击声 + 沮丧失败感拖尾（下行/泄气/完蛋了）。"""
    items = []

    def new(slug, name, desc, dur):
        return dict(slug=slug, name=name, desc=desc, buf=np.zeros(int(dur * SR)), peak=0.88, loop=False)

    def arp(buf, t0, freqs, step, dur, gain, harm=0.12):
        for i, f in enumerate(freqs):
            place(buf, ping(f, dur, dur * 0.4, harm=harm), t0 + i * step, gain)

    # 01 咚——栽了
    it = new('01_thump_down', '咚——栽了', '重撞 + 小调下行四连，最经典的完蛋', 0.65)
    shared_crash_impact(it['buf'])
    arp(it['buf'], 0.12, [523, 466, 415, 349], 0.10, 0.34, 0.5)
    place(it['buf'], ping(262, 0.45, 0.20), 0.46, 0.42)
    items.append(it)

    # 02 泄气坠落
    it = new('02_deflate_fall', '泄气坠落', '撞击 + 泄气式下滑音，像被戳破的气球', 0.70)
    shared_crash_impact(it['buf'])
    place(it['buf'], tone(900, 180, 0.45, decay=0.16, harm=0.12, vib=0.05, vib_hz=9), 0.10, 0.55)
    place(it['buf'], tone(200, 70, 0.30, decay=0.10), 0.42, 0.4)
    items.append(it)

    # 03 卡通完蛋
    it = new('03_cartoon_wah', '卡通完蛋', '卡通「哇—哇—哇—」下行滑稽音，沮丧中带点欠揍', 0.75)
    shared_crash_impact(it['buf'])
    for i, (tt, f0, f1) in enumerate([(0.10, 700, 520), (0.28, 620, 450), (0.46, 540, 330)]):
        place(it['buf'], tone(f0, f1, 0.17, decay=0.07, harm=0.15, vib=0.05, vib_hz=11), tt, 0.55)
    items.append(it)

    # 04 石头落地
    it = new('04_stone_drop', '石头落地', '沉闷撞击 + 低沉下行小调，摔得结实', 0.70)
    shared_crash_impact(it['buf'])
    arp(it['buf'], 0.12, [392, 349, 311, 262], 0.11, 0.40, 0.45)
    place(it['buf'], tone(130, 55, 0.40, decay=0.12), 0.50, 0.5)
    items.append(it)

    # 05 乌鸦飞过
    it = new('05_crow_wawa', '乌鸦飞过', '「哇、哇、哇」三声越来越低，社死现场', 0.75)
    shared_crash_impact(it['buf'])
    for i, (tt, f0, f1) in enumerate([(0.12, 880, 700), (0.30, 700, 550), (0.48, 550, 390)]):
        place(it['buf'], tone(f0, f1, 0.14, decay=0.055, harm=0.2, vib=0.06, vib_hz=13), tt, 0.5)
    items.append(it)

    # 06 瘪了气球
    it = new('06_flaccid_drop', '瘪了气球', '软塌塌的撞击 + 晃晃悠悠下行，泄劲儿', 0.72)
    shared_crash_impact(it['buf'])
    place(it['buf'], tone(650, 240, 0.42, decay=0.14, harm=0.1, vib=0.08, vib_hz=7), 0.10, 0.5)
    place(it['buf'], puff(707, 0.16, 300, 1400, 0.05), 0.08, 0.3)
    place(it['buf'], tone(220, 85, 0.26, decay=0.09), 0.44, 0.38)
    items.append(it)

    # 07 关机断电
    it = new('07_power_down', '关机断电', '撞击 + 断电式频率坠落，「系统崩溃」既视感', 0.70)
    shared_crash_impact(it['buf'])
    place(it['buf'], tone(1200, 90, 0.50, decay=0.15, harm=0.25), 0.10, 0.5)
    place(it['buf'], tone(300, 60, 0.35, decay=0.11), 0.40, 0.42)
    items.append(it)

    # 08 沉重栽倒
    it = new('08_heavy_collapse', '沉重栽倒', '巨大撞击 + 低音 doom 下行，败得沉重', 0.80)
    shared_crash_impact(it['buf'])
    arp(it['buf'], 0.14, [349, 311, 262, 220], 0.13, 0.50, 0.5)
    place(it['buf'], tone(110, 48, 0.55, decay=0.15, harm=0.2), 0.55, 0.55)
    items.append(it)

    # 09 心碎下行
    it = new('09_heartbreak_sigh', '心碎下行', '撞击 + 叹气式小二度下滑，委屈巴巴', 0.72)
    shared_crash_impact(it['buf'])
    place(it['buf'], tone(587, 554, 0.22, decay=0.09, harm=0.1), 0.10, 0.45)
    place(it['buf'], tone(554, 370, 0.40, decay=0.14, harm=0.12, vib=0.04, vib_hz=8), 0.30, 0.5)
    place(it['buf'], ping(262, 0.35, 0.16), 0.55, 0.35)
    items.append(it)

    # 10 哗啦散架
    it = new('10_scatter_collapse', '哗啦散架', '碎裂撞击 + 碎片稀里哗啦散落下行，散架感最足', 0.78)
    shared_crash_impact(it['buf'])
    place(it['buf'], shards(712, 0.55, 14, 900, 3600, t0=0.06, decay=0.03), 0, 0.55)
    arp(it['buf'], 0.16, [494, 440, 392, 330, 262], 0.10, 0.30, 0.35)
    place(it['buf'], tone(140, 52, 0.35, decay=0.10), 0.58, 0.45)
    items.append(it)

    return items


# ---------------------------------------------------------------- 输出

def write_wav(path, x):
    pcm = (np.clip(x, -1.0, 1.0) * 32767.0).astype(np.int16)
    with wave.open(path, 'wb') as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(pcm.tobytes())


def to_mp3(wav_path, mp3_path):
    subprocess.run([
        'ffmpeg', '-y', '-loglevel', 'error', '-i', wav_path,
        '-codec:a', 'libmp3lame', '-b:a', '128k', '-ar', str(SR), mp3_path
    ], check=True)


GROUPS = [
    dict(id='fire', folder='fire', title='① 开火音效', sub='10 个候选 · Q 版吐泡泡',
         hint='点 ▶ 试听，觉得对味就点「选它」。想要更亮/更闷/更短都可以说编号。'),
    dict(id='tail', folder='tail', title='② 击中龙尾 · 击破音效', sub='10 个候选 · 尾节被打断/击破',
         hint='注意区分「打中一下」和「一节尾巴断掉」的感觉，挑一个打起来最解压的。'),
    dict(id='wall', folder='wall', title='③ 子弹击中金属墙', sub='5 个候选 · 清脆金属铛铛声',
         hint='墙是金属的，偏向清脆「铛铛」；喜欢更闷更沉也可以说编号。'),
    dict(id='walk', folder='walk', title='④ 玩家行走音效', sub='10 个候选 · 嗡嗡沙沙（可循环播放）',
         hint='这组是循环步态音，已勾选循环；点一下会一直循环，再点暂停。'),
    dict(id='crashwin', folder='crash-win', title='⑤ 撞 NPC · NPC 失败', sub='10 个候选 · 共用撞击咚 + 沉闷爆炸（约 1.5 秒）',
         hint='开头撞击「咚」和玩家失败那组一模一样；爆炸要闷但要炸得出来：爆点脆、余震收到约 1.5 秒（2026-12-28 老泡儿改版）。'),
    dict(id='crashlose', folder='crash-lose', title='⑥ 撞 NPC · 玩家失败', sub='10 个候选 · 撞击声 + 沮丧失败拖尾',
         hint='玩家撞上 NPC 阵亡：前半同样是撞击，后半要泄气、完蛋了的沮丧下行拖尾。'),
]


def main():
    builders = {'fire': build_fire, 'tail': build_tail, 'wall': build_wall, 'walk': build_walk,
                'crashwin': build_crash_win, 'crashlose': build_crash_lose}
    meta_groups = []
    for g in GROUPS:
        folder = os.path.join(BASE, g['folder'])
        os.makedirs(folder, exist_ok=True)
        items_meta = []
        for it in builders[g['id']]():
            x = finish(it['buf'], peak=it['peak'], fade_out=0.012)
            wav_rel = f"{g['folder']}/{it['slug']}.wav"
            mp3_rel = f"{g['folder']}/{it['slug']}.mp3"
            wav_path = os.path.join(BASE, wav_rel)
            mp3_path = os.path.join(BASE, mp3_rel)
            write_wav(wav_path, x)
            to_mp3(wav_path, mp3_path)
            dur = len(x) / SR
            rms = float(np.sqrt(np.mean(x ** 2)))
            peak = float(np.max(np.abs(x)))
            print(f"{g['folder']}/{it['slug']:<26} {dur:5.2f}s  peak={peak:.2f} rms={rms:.3f}  {it['name']}")
            items_meta.append(dict(slug=it['slug'], name=it['name'], desc=it['desc'],
                                   src=mp3_rel, dur=round(dur, 2), loop=it['loop']))
        meta_groups.append(dict(id=g['id'], title=g['title'], sub=g['sub'],
                                hint=g['hint'], items=items_meta))

    html = render_html(meta_groups)
    with open(os.path.join(BASE, 'index.html'), 'w', encoding='utf-8') as f:
        f.write(html)
    print('WROTE index.html')


def render_html(groups):
    data = json.dumps(groups, ensure_ascii=False)
    return """<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>蛟龙大战 · 音效候选试听台</title>
<style>
  * { box-sizing: border-box; }
  body { margin:0; padding:24px 24px 80px; background:#07131d; color:#cbe9e2;
         font-family:"Microsoft YaHei","PingFang SC",sans-serif; }
  h1 { font-size:22px; color:#8affdc; margin:0 0 6px; }
  .sub { font-size:13px; color:#7fa8b8; margin-bottom:16px; }
  .picks { position:sticky; top:0; z-index:9; background:rgba(7,19,29,.94); backdrop-filter:blur(6px);
           border:1px solid #1d4a55; border-radius:12px; padding:10px 14px; margin-bottom:18px;
           display:flex; flex-wrap:wrap; gap:8px 18px; align-items:center; font-size:13px; }
  .picks b { color:#ffd45c; font-weight:600; }
  .picks .val { color:#8affdc; }
  .picks button { margin-left:auto; background:#124055; color:#cbe9e2; border:1px solid #2a7a8a;
                  border-radius:8px; padding:5px 12px; font-size:12px; cursor:pointer; }
  .picks button:hover { background:#17536d; }
  h2 { font-size:17px; color:#fff; margin:26px 0 2px; }
  h2 span { font-size:12px; color:#7fa8b8; font-weight:400; margin-left:8px; }
  .hint { font-size:12px; color:#6f97a5; margin-bottom:12px; }
  .grid { display:grid; grid-template-columns:repeat(auto-fill,minmax(300px,1fr)); gap:12px; }
  .card { background:#0d2230; border:1px solid #1d4a55; border-radius:12px; padding:12px 14px;
          transition:border-color .15s, box-shadow .15s; }
  .card.playing { border-color:#8affdc; box-shadow:0 0 16px rgba(138,255,220,.22); }
  .card.picked { border-color:#ffd45c; box-shadow:0 0 14px rgba(255,212,92,.18); }
  .top { display:flex; align-items:baseline; gap:8px; }
  .no { font-size:11px; color:#ffd45c; letter-spacing:1px; min-width:24px; }
  .name { font-size:16px; font-weight:700; color:#fff; }
  .dur { margin-left:auto; font-size:11px; color:#5e8794; }
  .desc { font-size:12px; color:#8fb3bf; margin:4px 0 8px; line-height:1.55; min-height:2.6em; }
  .row { display:flex; gap:8px; align-items:center; }
  audio { flex:1; height:34px; min-width:0; }
  .pick { flex:none; background:#102c3b; color:#9fd8cf; border:1px solid #25596b; border-radius:8px;
          padding:6px 10px; font-size:12px; cursor:pointer; white-space:nowrap; }
  .pick:hover { background:#163b4e; }
  .card.picked .pick { background:#ffd45c; color:#1a2b12; border-color:#ffd45c; font-weight:700; }
  .playall { background:#102c3b; color:#8affdc; border:1px solid #2a7a8a; border-radius:8px;
             padding:4px 10px; font-size:12px; cursor:pointer; margin-left:10px; }
  .playall:hover { background:#163b4e; }
  .footer { margin-top:28px; font-size:12px; color:#557982; line-height:1.9; }
  .toast { position:fixed; left:50%; bottom:26px; transform:translateX(-50%); background:#124055;
           color:#8affdc; border:1px solid #2a7a8a; border-radius:8px; padding:8px 16px; font-size:13px;
           opacity:0; pointer-events:none; transition:opacity .2s; }
  .toast.show { opacity:1; }
</style>
</head>
<body>
  <h1>蛟龙大战 · 音效候选试听台</h1>
  <div class="sub">六组共 55 个程序化合成音效。点 ▶ 试听，满意的点「选它」，选完把顶栏里的编号回给老泡儿（或直接说编号）即可。</div>
  <div class="picks" id="picks"></div>
  <div id="groups"></div>
  <div class="footer">
    说明：全部音效由 <code>gen_sfx.py</code> 程序化合成（numpy + scipy），无外部素材，可无限重生成、可自由调频/时长/衰减。<br>
    您选中的编号我会按同样参数精修后接进游戏（网页版 + 微信版），也可按需改更短/更响/更 Q。
  </div>
  <div class="toast" id="toast"></div>
<script>
const GROUPS = __DATA__;
const KEY = 'jl-sfx-picks-v1';
let picks = {};
try { picks = JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch (e) { picks = {}; }
const groupsEl = document.getElementById('groups');
const picksEl = document.getElementById('picks');
const toastEl = document.getElementById('toast');
let curAudio = null, curCard = null, playQueue = [];
let toastTimer = 0;
function toast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), 1600);
}
function savePicks() { try { localStorage.setItem(KEY, JSON.stringify(picks)); } catch (e) {} }
function renderPicks() {
  const parts = GROUPS.map(g => {
    const picked = g.items.filter(it => picks[g.id] === it.slug);
    const v = picked.length ? (picked[0].slug.slice(0, 2) + ' ' + picked[0].name) : '—';
    return `<span><b>${g.title.replace(/^[①②③④]\\s*/, '')}：</b><span class="val">${v}</span></span>`;
  });
  picksEl.innerHTML = parts.join('') + `<button id="copyBtn">复制我的选择</button>`;
  document.getElementById('copyBtn').onclick = () => {
    const txt = GROUPS.map(g => {
      const picked = g.items.filter(it => picks[g.id] === it.slug);
      return `${g.title.replace(/^[①②③④]\\s*/, '')}：${picked.length ? picked[0].slug.slice(0, 2) + ' ' + picked[0].name : '未选'}`;
    }).join('；');
    const done = () => toast('已复制：' + txt);
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(txt).then(done, () => toast('复制失败，请手动抄一下顶栏编号'));
    } else { toast('复制失败，请手动抄一下顶栏编号'); }
  };
}
GROUPS.forEach(g => {
  const sec = document.createElement('section');
  sec.innerHTML = `<h2>${g.title}<span>${g.sub}</span></h2><div class="hint">${g.hint}</div><div class="grid"></div>`;
  const grid = sec.querySelector('.grid');
  const cards = [];
  g.items.forEach((it, idx) => {
    const c = document.createElement('div');
    c.className = 'card';
    const num = it.slug.slice(0, 2);
    c.innerHTML = `<div class="top"><span class="no">NO.${num}</span><span class="name">${it.name}</span><span class="dur">${it.dur.toFixed(2)}s</span></div>` +
      `<div class="desc">${it.desc}</div>` +
      `<div class="row"><audio controls preload="metadata" src="${it.src}"${it.loop ? ' loop' : ''}></audio>` +
      `<button class="pick">选它</button></div>`;
    const a = c.querySelector('audio');
    const btn = c.querySelector('.pick');
    a.addEventListener('play', () => {
      if (curAudio && curAudio !== a) { curAudio.pause(); }
      curAudio = a; curCard = c;
      document.querySelectorAll('.card.playing').forEach(x => x.classList.remove('playing'));
      c.classList.add('playing');
    });
    a.addEventListener('pause', () => c.classList.remove('playing'));
    a.addEventListener('ended', () => c.classList.remove('playing'));
    btn.addEventListener('click', () => {
      if (picks[g.id] === it.slug) { delete picks[g.id]; }
      else { picks[g.id] = it.slug; toast('已选：' + g.title.replace(/^[①②③④]\\s*/, '') + ' → ' + num + ' ' + it.name); }
      savePicks(); syncCards(); renderPicks();
    });
    c._pickBtn = btn; c._slug = it.slug; c._group = g.id;
    grid.appendChild(c); cards.push(c);
  });
  sec.querySelector('h2').insertAdjacentHTML('beforeend', '<button class="playall">▶ 本组连播</button>');
  sec.querySelector('.playall').addEventListener('click', () => {
    playQueue = cards.map(c => c.querySelector('audio'));
    playNext();
  });
  groupsEl.appendChild(sec);
});
function playNext() {
  if (!playQueue.length) return;
  const a = playQueue.shift();
  const wasLoop = a.loop;   // 连播时临时关循环，播完恢复
  const onEnded = () => {
    a.loop = wasLoop;
    a.removeEventListener('ended', onEnded);
    a.removeEventListener('pause', onPause);
    setTimeout(playNext, 60);
  };
  const onPause = () => {
    if (a.ended) return;
    a.loop = wasLoop;
    a.removeEventListener('ended', onEnded);
    a.removeEventListener('pause', onPause);
    playQueue = [];
  };
  a.addEventListener('ended', onEnded);
  a.addEventListener('pause', onPause);
  a.loop = false;
  a.currentTime = 0;
  a.play().catch(() => {});
}
function syncCards() {
  document.querySelectorAll('.card').forEach(c => {
    c.classList.toggle('picked', picks[c._group] === c._slug);
    c._pickBtn.textContent = picks[c._group] === c._slug ? '✓ 已选' : '选它';
  });
}
syncCards(); renderPicks();
</script>
</body>
</html>
""".replace('__DATA__', data)


if __name__ == '__main__':
    main()

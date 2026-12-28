#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""蛟龙大战 · 音效候选试听台（程序化合成，无外部素材）

老 6 组 55 个战斗音（已选/历史候选）：
  fire/       开火音效 10 个（Q 版吐泡泡）
  tail/       击中龙尾 / 击破 10 个
  wall/       子弹击中金属墙 5 个（清脆铛铛）
  walk/       玩家行走 10 个（嗡嗡沙沙，可循环）
  crash-win/  玩家撞 NPC · NPC 失败 10 个（撞击声 + 喜悦胜利拖尾）
  crash-lose/ 玩家撞 NPC · 玩家失败 10 个（撞击声 + 沮丧失败拖尾）

2026-12-28 老泡儿「现在声音乱、不统一」→ 推荐补全包 8 组 40 个（每组 5 选 1，BGM 可多选）：
  collect/    ⑦ 吃果 / 收集得分
  ui/         ⑧ UI 按钮 / 界面
  spawn/      ⑨ 敌人预警 · 出生落地
  start/      ⑩ 开始 · 倒计时
  reward/     ⑪ 奖励命 / 头命 / 爆头奖
  victory/    ⑫ 胜利结算
  defeat/     ⑬ 失败结算（非撞车）
  bgm/        ⑭ 背景音乐 BGM（16 秒左右无缝循环，5 关一套）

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


# ---------------------------------------------------------------- 推荐补全包（2026-12-28，老泡儿：声音乱、不统一）
# 统一音色：泡泡正弦 + 木琴/铃铛 ping + 柔和三角波低音；不用尖方波 / 锯齿硬音。
# 旧 6 组只覆盖战斗瞬间，这里补齐整局声音地图，每组 5 选 1（BGM 可多选）。

def _new_sfx(slug, name, desc, dur, peak=0.84, rec=False):
    return dict(slug=slug, name=name, desc=desc, rec=rec,
                buf=np.zeros(int(dur * SR)), peak=peak, loop=False)


def _tone_arp(buf, t0, freqs, step, dur, decay, gain=0.55, harm=0.15, kind='ping'):
    """一串同音色音符（ping 或 wood）。"""
    for i, f in enumerate(freqs):
        if kind == 'wood':
            place(buf, wood(f, dur, decay), t0 + i * step, gain)
        else:
            place(buf, ping(f, dur, decay, harm), t0 + i * step, gain)


def build_collect():
    """⑦ 吃果 / 收集得分（添加位置：onFruit → sfx.play('coin')；满级 bonus；敌人吃果 fruit）。"""
    items = []

    it = _new_sfx('01_bubble_coin', '泡泡金币', '「啵」吐个小泡接金币双音 B5→E6「叮铃」，泡泡世界里最自然的获得音', 0.30, rec=True)
    place(it['buf'], bubble(520, 1500, 0.07, decay=0.03, harm=0.10), 0, 0.70)
    place(it['buf'], click(1201, 0.006, 3000, 9000), 0, 0.22)
    place(it['buf'], ping(987.8, 0.09, 0.03, harm=0.25), 0.045, 0.55)
    place(it['buf'], ping(1318.5, 0.17, 0.055, harm=0.2), 0.105, 0.62)
    place(it['buf'], ping(2637.0, 0.08, 0.02), 0.105, 0.14)
    items.append(it)

    it = _new_sfx('02_marimba_ding', '木琴叮咚', '木琴 C6→E6 两连「叮咚」，暖木头味、最不刺耳', 0.32)
    place(it['buf'], wood(1046.5, 0.14, 0.05), 0, 0.72)
    place(it['buf'], wood(1318.5, 0.20, 0.06), 0.075, 0.78)
    place(it['buf'], ping(2637.0, 0.10, 0.025), 0.075, 0.16)
    place(it['buf'], bubble(600, 1400, 0.05, decay=0.02), 0, 0.28)
    items.append(it)

    it = _new_sfx('03_sparkle_double', '亮晶晶双叮', '两颗亮晶「叮—叮」E6→G6 上行，尾巴拖一点星光', 0.30)
    place(it['buf'], ping(1318.5, 0.12, 0.04, harm=0.25), 0, 0.60)
    place(it['buf'], ping(1568.0, 0.17, 0.05, harm=0.2), 0.075, 0.65)
    place(it['buf'], ping(2637.0, 0.10, 0.025), 0.075, 0.16)
    place(it['buf'], ping(3136.0, 0.12, 0.03), 0.14, 0.12)
    place(it['buf'], click(1213, 0.006, 4000, 11000), 0, 0.18)
    items.append(it)

    it = _new_sfx('04_gudu_score', '咕嘟得分', '偏低沉的咕嘟泡泡 + 柔和上行双音，软乎憨憨的获得音', 0.34)
    place(it['buf'], bubble(260, 760, 0.12, decay=0.05, harm=0.18, wobble=0.05, wob_hz=20), 0, 0.72)
    place(it['buf'], ping(1174.7, 0.14, 0.045, harm=0.15), 0.07, 0.45)
    place(it['buf'], ping(1568.0, 0.18, 0.055, harm=0.12), 0.14, 0.50)
    place(it['buf'], puff(1204, 0.10, 300, 1400, 0.03), 0, 0.20)
    items.append(it)

    it = _new_sfx('05_candy_collect', '糖果收集', '脆亮「啵」+ 糖果高音「叮」，最甜最亮的一颗', 0.26)
    place(it['buf'], bubble(700, 1900, 0.065, decay=0.022, harm=0.08), 0, 0.72)
    place(it['buf'], click(1205, 0.006, 4000, 12000), 0, 0.28)
    place(it['buf'], ping(1760.0, 0.12, 0.04, harm=0.2), 0.05, 0.55)
    place(it['buf'], ping(2093.0, 0.12, 0.035, harm=0.12), 0.10, 0.40)
    place(it['buf'], ping(3520.0, 0.08, 0.02), 0.10, 0.10)
    items.append(it)

    return items


def build_ui():
    """⑧ UI 按钮 / 界面（添加位置：boot() handleTap 各按钮命中分支；当前完全没声音）。"""
    items = []

    it = _new_sfx('01_soft_pop', '软啵嗒', '软乎乎的「啵嗒」短音，按下按钮最不吵的默认款', 0.12, peak=0.78, rec=True)
    place(it['buf'], bubble(620, 980, 0.055, decay=0.018, harm=0.08), 0, 0.82)
    place(it['buf'], click(1301, 0.005, 2500, 8000), 0, 0.15)
    items.append(it)

    it = _new_sfx('02_crisp_tick', '清脆哒', '清脆短「哒」+ 小叮，最干脆利落的点击反馈', 0.10, peak=0.78)
    place(it['buf'], click(1302, 0.010, 3500, 11000), 0, 0.62)
    place(it['buf'], ping(2200.0, 0.05, 0.012), 0.004, 0.32)
    items.append(it)

    it = _new_sfx('03_boing_press', '弹力钮', '带点回弹「boing」的按钮，Q 版弹弹的', 0.16, peak=0.80)
    place(it['buf'], bubble(300, 640, 0.12, decay=0.05, harm=0.14, wobble=0.12, wob_hz=30), 0, 0.85)
    place(it['buf'], click(1303, 0.005, 2500, 8000), 0, 0.12)
    items.append(it)

    it = _new_sfx('04_double_confirm', '双响确认', '「叮—叮」两连轻响，确认 / 开始 / 切换时用', 0.16, peak=0.80)
    place(it['buf'], ping(987.8, 0.07, 0.025, harm=0.15), 0, 0.55)
    place(it['buf'], ping(1318.5, 0.10, 0.03, harm=0.15), 0.05, 0.60)
    items.append(it)

    it = _new_sfx('05_gudu_toggle', '咕嘟开关', '咕嘟一下的小开关声，适合设置 / 开关 / 暂停切换', 0.14, peak=0.80)
    place(it['buf'], bubble(420, 980, 0.08, decay=0.03, harm=0.16), 0, 0.82)
    place(it['buf'], puff(1305, 0.06, 300, 1200, 0.02), 0, 0.18)
    items.append(it)

    return items


def build_spawn():
    """⑨ 敌人预警 · 出生落地（onWarn/onTailChase → warn；onSpawn → spawn）。
    每个候选是一整个「预警 → 落地」组合：前 1 秒是预警音，1.0 秒处是落地音；接入时拆两段分别触发。"""
    items = []

    def new(slug, name, desc, rec=False):
        return _new_sfx(slug, name, desc, 1.55, peak=0.86, rec=rec)

    it = new('01_dingdong_land', '叮咚预警·泡泡落地', '⚠0s「叮—咚」两声亮铃预警 → 🔻1.0s 泡泡咕嘟落地咚，最贴合泡泡世界', rec=True)
    place(it['buf'], ping(880.0, 0.12, 0.05, harm=0.2), 0.0, 0.55)
    place(it['buf'], ping(1174.7, 0.18, 0.06, harm=0.2), 0.14, 0.60)
    place(it['buf'], bubble(500, 1200, 0.06, decay=0.025), 0.14, 0.25)
    place(it['buf'], bubble(200, 560, 0.16, decay=0.07, harm=0.2), 1.0, 0.75)
    place(it['buf'], tone(130, 50, 0.25, decay=0.08, harm=0.18), 1.0, 0.75)
    place(it['buf'], puff(1411, 0.12, 250, 1200, 0.035), 1.0, 0.25)
    items.append(it)

    it = new('02_double_ding_land', '双叮预警·软咚落地', '⚠0s 两声急促高「叮叮」 → 🔻1.0s 软乎乎闷「咚」落地，更干脆', False)
    place(it['buf'], ping(1318.5, 0.08, 0.03, harm=0.15), 0.0, 0.50)
    place(it['buf'], ping(1318.5, 0.10, 0.035, harm=0.15), 0.11, 0.52)
    place(it['buf'], click(1402, 0.005, 3000, 9000), 0.0, 0.20)
    place(it['buf'], tone(150, 56, 0.24, decay=0.07, harm=0.15), 1.0, 0.80)
    place(it['buf'], bubble(260, 520, 0.10, decay=0.04), 1.0, 0.45)
    place(it['buf'], puff(1403, 0.10, 200, 900, 0.03), 1.0, 0.22)
    items.append(it)

    it = new('03_bubble_whistle_land', '泡泡哨预警·咕嘟落地', '⚠0s 两声上滑「啾啾」泡泡哨 → 🔻1.0s 低沉咕嘟大泡落地', False)
    place(it['buf'], bubble(650, 1500, 0.10, decay=0.04), 0.0, 0.65)
    place(it['buf'], bubble(700, 1600, 0.10, decay=0.04), 0.13, 0.65)
    place(it['buf'], bubble(160, 430, 0.20, decay=0.08, harm=0.22), 1.0, 0.80)
    place(it['buf'], tone(110, 44, 0.22, decay=0.07), 1.0, 0.65)
    place(it['buf'], puff(1414, 0.12, 200, 800, 0.035), 1.0, 0.22)
    items.append(it)

    it = new('04_marimba_land', '木琴预警·胖咚落地', '⚠0s 木琴「叮咚」两声 → 🔻1.0s 低沉胖「咚」+ 一点木头味', False)
    place(it['buf'], wood(880.0, 0.12, 0.04), 0.0, 0.62)
    place(it['buf'], wood(1174.7, 0.16, 0.05), 0.13, 0.66)
    place(it['buf'], tone(120, 46, 0.30, decay=0.09, harm=0.22), 1.0, 0.80)
    place(it['buf'], wood(180.0, 0.14, 0.05), 1.0, 0.40)
    place(it['buf'], puff(1415, 0.14, 200, 900, 0.04), 1.0, 0.25)
    items.append(it)

    it = new('05_alarm_bubble_land', '警报泡泡·弹跳落地', '⚠0s 三声急「嘟嘟嘟」警报泡泡（上滑） → 🔻1.0s 带点弹跳的落地泡', False)
    for i, f in enumerate([600, 720, 860]):
        place(it['buf'], bubble(f, f * 1.9, 0.065, decay=0.028, harm=0.08), i * 0.085, 0.60)
        place(it['buf'], click(1420 + i, 0.005, 3000, 9000), i * 0.085, 0.18)
    place(it['buf'], bubble(220, 600, 0.14, decay=0.05, wobble=0.05, wob_hz=26, harm=0.18), 1.0, 0.80)
    place(it['buf'], tone(140, 52, 0.22, decay=0.07), 1.0, 0.65)
    place(it['buf'], puff(1426, 0.10, 250, 1000, 0.03), 1.0, 0.22)
    items.append(it)

    return items


def build_start():
    """⑩ 开始 · 倒计时（添加位置：togglePause() 首次 started=true 开跑瞬间；或 3-2-1-GO 倒计时）。"""
    items = []

    it = _new_sfx('01_three_two_one_go', '三二一开跑', '三声上行「嘟—嘟—嘟」C5-E5-G5 → 亮堂 C 和弦 GO！最经典倒计时', 0.95, rec=True)
    for i, f in enumerate([523.25, 659.25, 784.0]):
        place(it['buf'], ping(f, 0.11, 0.05, harm=0.2), i * 0.12, 0.55)
        place(it['buf'], click(1501 + i, 0.005, 2500, 8000), i * 0.12, 0.14)
    place(it['buf'], ping(1046.5, 0.30, 0.09, harm=0.2), 0.36, 0.60)
    place(it['buf'], ping(1318.5, 0.30, 0.09, harm=0.15), 0.36, 0.45)
    place(it['buf'], ping(1568.0, 0.32, 0.09, harm=0.12), 0.36, 0.40)
    place(it['buf'], bubble(500, 1600, 0.10, decay=0.04), 0.36, 0.32)
    items.append(it)

    it = _new_sfx('02_marimba_go', '木琴出发', '三记木琴 C5-E5-G5 → 清脆木琴 C6 收尾，暖呼呼的开跑', 0.9)
    for i, f in enumerate([523.25, 659.25, 784.0]):
        place(it['buf'], wood(f, 0.12, 0.04), i * 0.13, 0.65)
    place(it['buf'], wood(1046.5, 0.28, 0.08), 0.39, 0.72)
    place(it['buf'], ping(2093.0, 0.14, 0.04), 0.39, 0.18)
    items.append(it)

    it = _new_sfx('03_bubble_rise', '泡泡起飞', '六连上滑泡泡「啵啵啵啵啵啵」一路起飞 + 尾爆，俏皮利索', 0.85)
    for i in range(6):
        f = 300 + i * 150
        place(it['buf'], bubble(f, f * 3.0, 0.08, decay=0.035, harm=0.08), i * 0.06, 0.55)
    place(it['buf'], bubble(500, 1800, 0.14, decay=0.06, harm=0.1), 0.40, 0.65)
    place(it['buf'], puff(1511, 0.14, 600, 3000, 0.04), 0.40, 0.28)
    items.append(it)

    it = _new_sfx('04_ready_set_go', '预备·走', '两声柔和预备「叮—叮」E5→G5 → 半拍后亮「叮」开跑，不吵大人', 0.92)
    place(it['buf'], ping(659.25, 0.14, 0.05, harm=0.15), 0.0, 0.50)
    place(it['buf'], ping(784.0, 0.16, 0.055, harm=0.15), 0.15, 0.52)
    place(it['buf'], ping(1046.5, 0.28, 0.085, harm=0.2), 0.42, 0.58)
    place(it['buf'], ping(1568.0, 0.26, 0.08, harm=0.12), 0.42, 0.36)
    place(it['buf'], bubble(520, 1500, 0.09, decay=0.035), 0.42, 0.30)
    items.append(it)

    it = _new_sfx('05_arcade_start', '街机开局', '快节奏琶音 C5-E5-G5-C6-E6-G6 冲上去 + 一记「啵」，街机味最足', 0.8)
    for i, f in enumerate([523.25, 659.25, 784.0, 1046.5, 1318.5, 1568.0]):
        place(it['buf'], ping(f, 0.10, 0.035, harm=0.25), i * 0.055, 0.50)
    place(it['buf'], bubble(600, 1800, 0.12, decay=0.05), 0.36, 0.55)
    place(it['buf'], ping(1046.5, 0.25, 0.07, harm=0.2), 0.36, 0.45)
    place(it['buf'], ping(1568.0, 0.27, 0.08, harm=0.15), 0.36, 0.40)
    items.append(it)

    return items


def build_reward():
    """⑪ 奖励命 / 头命 / 爆头奖（lifeUp / headLife / bonus / 复活成功）。"""
    items = []

    it = _new_sfx('01_marimba_up', '木琴上行', 'C5-E5-G5-C6 木琴四连上行，暖木头味的奖励音', 0.62, rec=True)
    for i, f in enumerate([523.25, 659.25, 784.0, 1046.5]):
        place(it['buf'], wood(f, 0.14 + i * 0.03, 0.045 + i * 0.012), i * 0.085, 0.62 + i * 0.04)
    place(it['buf'], ping(2093.0, 0.16, 0.04), 0.34, 0.20)
    place(it['buf'], ping(3136.0, 0.10, 0.025), 0.40, 0.10)
    items.append(it)

    it = _new_sfx('02_bubble_jump', '泡泡跳跳', '四颗泡泡一颗比一颗高「啵啵啵啵」跳上去，Q 味最足', 0.62)
    for i, (f0, f1) in enumerate([(360, 900), (430, 1060), (510, 1260), (610, 1500)]):
        place(it['buf'], bubble(f0, f1, 0.10, decay=0.045, harm=0.1), i * 0.085, 0.62)
    place(it['buf'], ping(1568.0, 0.16, 0.05, harm=0.15), 0.36, 0.45)
    place(it['buf'], ping(2093.0, 0.12, 0.03), 0.36, 0.18)
    items.append(it)

    it = _new_sfx('03_sparkle_chord', '星光齐亮', '一串快琶音后「亮」地铺开和弦 + 星光尾，最闪的奖励', 0.75)
    for i, f in enumerate([523.25, 659.25, 784.0, 1046.5, 1318.5, 1568.0]):
        place(it['buf'], ping(f, 0.11, 0.035, harm=0.2), i * 0.05, 0.45)
    for f in [1046.5, 1318.5, 1568.0, 2093.0]:
        place(it['buf'], ping(f, 0.30, 0.085, harm=0.15), 0.30, 0.35)
    place(it['buf'], ping(3136.0, 0.16, 0.04), 0.32, 0.12)
    place(it['buf'], puff(1613, 0.12, 2000, 7000, 0.04), 0.30, 0.16)
    items.append(it)

    it = _new_sfx('04_1up_classic', '经典 1UP', 'E5-G5-C6-E6-G6 三角波快琶音，经典「加命」味但更圆润', 0.78)
    for i, f in enumerate([659.25, 784.0, 1046.5, 1318.5, 1568.0]):
        place(it['buf'], tone(f, f, 0.14, 0.10, harm=0.12, attack=0.002), i * 0.07, 0.55)
    place(it['buf'], ping(1568.0, 0.28, 0.08, harm=0.15), 0.35, 0.45)
    place(it['buf'], ping(2093.0, 0.20, 0.05), 0.35, 0.20)
    items.append(it)

    it = _new_sfx('05_golden_bell', '金铃奖励', '「叮—铃」清亮铜铃双响 + 泛音尾巴，最贵气的奖励', 0.80)
    place(it['buf'], ping(1046.5, 0.24, 0.09, harm=0.25), 0.0, 0.55)
    place(it['buf'], ping(2093.0, 0.18, 0.05), 0.0, 0.20)
    place(it['buf'], ping(1568.0, 0.30, 0.10, harm=0.25), 0.12, 0.50)
    place(it['buf'], ping(3136.0, 0.16, 0.04), 0.12, 0.15)
    place(it['buf'], ping(1046.5, 0.10, 0.03), 0.0, 0.30)
    items.append(it)

    return items


def build_victory():
    """⑫ 胜利结算（添加位置：onVictory → sfx.play('victory')，替代现 523→1046 单音）。"""
    items = []

    it = _new_sfx('01_bubble_fanfare', '泡泡凯旋号', 'C-E-G-C 上行号角 + 明亮 C 和弦长音 + 泡泡尾，最标准的胜利乐句', 1.7, peak=0.86, rec=True)
    for i, f in enumerate([523.25, 659.25, 784.0, 1046.5]):
        place(it['buf'], ping(f, 0.16, 0.055, harm=0.2), i * 0.105, 0.52)
        place(it['buf'], click(1701 + i, 0.005, 2500, 8000), i * 0.105, 0.12)
        place(it['buf'], ping(f * 2, 0.12, 0.04), i * 0.105, 0.16)
    for f in [1046.5, 1318.5, 1568.0, 2093.0]:
        place(it['buf'], ping(f, 0.60, 0.20, harm=0.18), 0.48, 0.42)
    place(it['buf'], tone(523.25, 523.25, 0.66, 0.26), 0.48, 0.30)
    place(it['buf'], bubble(520, 1700, 0.12, decay=0.045), 0.48, 0.32)
    place(it['buf'], puff(1711, 0.18, 1800, 6500, 0.06), 0.50, 0.18)
    items.append(it)

    it = _new_sfx('02_marimba_victory', '木琴凯旋', 'G4-C5-E5-G5-C6 木琴上行 + 木琴和弦收尾，暖呼呼的胜利', 1.6, peak=0.86)
    for i, f in enumerate([392.0, 523.25, 659.25, 784.0, 1046.5]):
        place(it['buf'], wood(f, 0.16, 0.05), i * 0.10, 0.60)
    for f in [523.25, 659.25, 784.0, 1046.5]:
        place(it['buf'], wood(f, 0.50, 0.15), 0.52, 0.45)
    place(it['buf'], ping(2093.0, 0.20, 0.05), 0.52, 0.16)
    items.append(it)

    it = _new_sfx('03_sparkle_win', '星光胜利', '快跑上行的星光琶音 C5-D5-E5-G5-A5-C6-E6 铺到 G6 和弦，最闪亮', 1.6, peak=0.86)
    for i, f in enumerate([523.25, 587.33, 659.25, 784.0, 880.0, 1046.5, 1318.5, 1568.0]):
        place(it['buf'], ping(f, 0.12, 0.04, harm=0.2), i * 0.06, 0.45)
    for f in [1046.5, 1318.5, 1568.0, 2093.0, 2637.0]:
        place(it['buf'], ping(f, 0.55, 0.18, harm=0.12), 0.52, 0.32)
    place(it['buf'], ping(3136.0, 0.16, 0.04), 0.56, 0.12)
    place(it['buf'], puff(1721, 0.20, 2000, 7500, 0.07), 0.54, 0.16)
    items.append(it)

    it = _new_sfx('04_bouncy_win', '弹跳胜利', '五颗上滑泡泡一路蹦高 + 泡泡和弦，最 Q 最跳脱', 1.5, peak=0.85)
    for i, (f0, f1) in enumerate([(380, 950), (450, 1120), (530, 1320), (630, 1580), (750, 1880)]):
        place(it['buf'], bubble(f0, f1, 0.11, decay=0.05, harm=0.1), i * 0.09, 0.58)
    for f in [1046.5, 1318.5, 1568.0]:
        place(it['buf'], ping(f, 0.50, 0.17, harm=0.15), 0.50, 0.42)
    place(it['buf'], ping(2093.0, 0.30, 0.08), 0.50, 0.18)
    items.append(it)

    it = _new_sfx('05_big_finish', '大结局', '更长更隆重：号角两段 + 大和弦 + 低音铺底，留给第 5 关全清', 2.2, peak=0.88)
    for i, f in enumerate([523.25, 659.25, 784.0, 1046.5]):
        place(it['buf'], ping(f, 0.16, 0.055, harm=0.2), i * 0.105, 0.50)
    for i, f in enumerate([784.0, 1046.5, 1318.5, 1568.0]):
        place(it['buf'], ping(f, 0.16, 0.055, harm=0.2), 0.50 + i * 0.09, 0.50)
    for f in [523.25, 659.25, 784.0, 1046.5, 1318.5, 1568.0, 2093.0]:
        place(it['buf'], ping(f, 0.90, 0.30, harm=0.15), 0.95, 0.36)
    place(it['buf'], tone(261.63, 261.63, 1.10, 0.38), 0.95, 0.32)
    place(it['buf'], bubble(420, 1500, 0.16, decay=0.06), 0.95, 0.30)
    place(it['buf'], puff(1731, 0.30, 1500, 6000, 0.10), 0.96, 0.16)
    items.append(it)

    return items


def build_defeat():
    """⑬ 失败结算 · 非撞车（onDeath 非撞车 → death；onLose → lose；撞 NPC 瞬间仍走 crashLose）。"""
    items = []

    it = _new_sfx('01_sad_bubble', '泄气泡泡', '四颗下行泡泡越掉越低 + 低音垫底，委屈但不吓人', 1.0, rec=True)
    for i, (f0, f1) in enumerate([(700, 450), (600, 380), (520, 320), (430, 240)]):
        place(it['buf'], bubble(f0, f1, 0.16, decay=0.07, harm=0.14, wobble=0.04, wob_hz=9), i * 0.14, 0.60)
    place(it['buf'], tone(140, 50, 0.40, decay=0.14, harm=0.15), 0.56, 0.55)
    place(it['buf'], puff(1801, 0.20, 200, 900, 0.07), 0.50, 0.20)
    items.append(it)

    it = _new_sfx('02_marimba_down', '木琴下行', '木琴 A4-G4-F4-D4 慢慢往下走，安静丧气的小调', 1.1)
    for i, f in enumerate([440.0, 392.0, 349.23, 293.66]):
        place(it['buf'], wood(f, 0.20, 0.06), i * 0.17, 0.62)
    place(it['buf'], tone(146.83, 146.83, 0.50, 0.18), 0.55, 0.28)
    place(it['buf'], ping(220.0, 0.50, 0.16), 0.62, 0.22)
    items.append(it)

    it = _new_sfx('03_wah_wah', '哇哇泄气', '三声软乎下行「哇—哇—哇」，卡通沮丧但不刺', 1.1)
    for i, (tt, f0, f1) in enumerate([(0.0, 640, 480), (0.2, 560, 400), (0.4, 480, 320)]):
        place(it['buf'], tone(f0, f1, 0.19, decay=0.075, harm=0.15, vib=0.05, vib_hz=10), tt, 0.55)
    place(it['buf'], tone(150, 50, 0.35, decay=0.13), 0.62, 0.45)
    items.append(it)

    it = _new_sfx('04_deflate_slide', '气球漏气', '长滑音从高到底一路泄气「呜——」+ 一点点气声', 1.2)
    place(it['buf'], tone(820, 150, 0.80, decay=0.28, harm=0.12, vib=0.06, vib_hz=8), 0.0, 0.55)
    place(it['buf'], puff(1814, 0.50, 300, 1500, 0.20), 0.05, 0.25)
    place(it['buf'], tone(180, 55, 0.35, decay=0.12), 0.72, 0.40)
    items.append(it)

    it = _new_sfx('05_soft_gameover', '温柔结束', 'C5-G4-E4-C4 四音下行 + 柔低音铺底，最温柔不打击人', 1.25)
    for i, f in enumerate([523.25, 392.0, 329.63, 261.63]):
        place(it['buf'], ping(f, 0.24, 0.08, harm=0.15), i * 0.16, 0.50)
    place(it['buf'], tone(130.81, 130.81, 0.60, 0.20), 0.48, 0.30)
    place(it['buf'], ping(261.63, 0.55, 0.18), 0.48, 0.32)
    place(it['buf'], ping(392.0, 0.50, 0.16), 0.56, 0.18)
    items.append(it)

    return items


# ---------------------------------------------------------------- BGM 小乐器（纯合成循环）

def mhz(midi):
    return 440.0 * (2.0 ** ((midi - 69) / 12.0))


def m_env(n, a=0.008, d=0.06, s=0.55, r=0.12):
    out = np.zeros(n)
    ai, di, ri = int(a * SR), int(d * SR), int(r * SR)
    ai = min(ai, n)
    di = min(di, n - ai)
    ri = min(ri, n - ai - di)
    si = n - ai - di - ri
    if ai:
        out[:ai] = np.linspace(0.0, 1.0, ai)
    if di:
        out[ai:ai + di] = np.linspace(1.0, s, di)
    if si > 0:
        out[ai + di:ai + di + si] = s
    if ri:
        out[n - ri:] = np.linspace(s, 0.0, ri)
    return out


def m_osc(freq, dur, wave='sine'):
    n = int(dur * SR)
    t = np.arange(n) / SR
    if wave == 'square':
        return np.sign(np.sin(2 * np.pi * freq * t)) * 0.7
    if wave == 'saw':
        return 2.0 * ((freq * t) % 1.0) - 1.0
    if wave == 'tri':
        return 2.0 * np.abs(2.0 * ((freq * t) % 1.0) - 1.0) - 1.0
    return np.sin(2 * np.pi * freq * t)


def m_note(buf, midi, t, dur, wave='sine', gain=0.2, a=0.008, d=0.06, s=0.55, r=0.12, detune=0.0):
    f = mhz(midi)
    n = max(8, int(dur * SR))
    x = m_osc(f, dur, wave)
    if detune:
        x = 0.6 * x + 0.4 * m_osc(f * (1.0 + detune), dur, wave)
    place(buf, x * m_env(n, a, d, s, r), t, gain)


def m_kick(dur=0.22, f0=140.0, f1=48.0, decay=12.0):
    n = int(dur * SR)
    t = np.arange(n) / SR
    f = f1 + (f0 - f1) * np.exp(-t * 24.0)
    return np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t * decay)


def m_hat(dur=0.045, decay=42.0, seed=7, lo=6500.0):
    n = int(dur * SR)
    t = np.arange(n) / SR
    return norm(hp(noise(n, seed), lo)) * np.exp(-t * decay)


def m_snare(dur=0.15, seed=8):
    n = int(dur * SR)
    t = np.arange(n) / SR
    x = norm(bp(noise(n, seed), 1200, 7000)) * np.exp(-t * 22.0)
    x += 0.3 * np.sin(2 * np.pi * 190 * t) * np.exp(-t * 30.0)
    return x


def m_clap(dur=0.15, seed=9):
    n = int(dur * SR)
    t = np.arange(n) / SR
    return norm(bp(noise(n, seed), 900, 4200)) * np.exp(-t * 20.0)


_DRUMS = {}


def drum_hit(kind):
    if not _DRUMS:
        _DRUMS['k'] = (m_kick(), 0.55)
        _DRUMS['s'] = (m_snare(), 0.40)
        _DRUMS['h'] = (m_hat(), 0.45)
        _DRUMS['o'] = (m_hat(0.12, 14.0), 0.42)
        _DRUMS['c'] = (m_clap(), 0.42)
    return _DRUMS[kind]


def drum_bar(buf, t0, bar_d, grid, gain_scale=1.0):
    step = bar_d / len(grid)
    for i, ch in enumerate(grid):
        if ch in 'kshoc':
            sig, g = drum_hit(ch)
            place(buf, sig, t0 + i * step, g * gain_scale)


def bass_bar(buf, t0, bar_d, root, wave='sine', gain=0.30):
    """每小节铺 8 分音符「根-根-五-根-根-高八-五-根」的圆润脉冲。"""
    seq = [root, root, root + 7, root, root, root + 12, root + 7, root]
    step = bar_d / len(seq)
    for i, m in enumerate(seq):
        m_note(buf, m, t0 + i * step, step * 0.86, wave, gain,
               a=0.006, d=0.05, s=0.45, r=step * 0.25)


def arp_bar(buf, t0, bar_d, notes, div=16, wave='tri', gain=0.10, dur_frac=0.9):
    step = bar_d / div
    for i in range(div):
        m = notes[i % len(notes)]
        m_note(buf, m, t0 + i * step, step * dur_frac, wave, gain,
               a=0.004, d=0.03, s=0.35, r=step * 0.3)


def pad_bar(buf, t0, bar_d, chord, gain=0.055):
    for m in chord:
        m_note(buf, m, t0, bar_d, 'sine', gain, a=0.3, d=0.45, s=0.75, r=0.5, detune=0.004)


def finish_loop(buf, peak=0.82, fade=0.006):
    x = np.asarray(buf, dtype=np.float64).copy()
    x -= np.mean(x)
    f = min(len(x), int(fade * SR))
    if f > 0:
        x[:f] *= np.linspace(0.0, 1.0, f)
        x[-f:] *= np.linspace(1.0, 0.0, f)
    x = norm(x)
    return np.tanh(x * 1.05) * peak


def build_bgm():
    """⑭ 背景音乐 BGM：5 首 14~18 秒无缝循环（5 关一套统一「泡泡电子」风格，能量按关序递增）。"""
    items = []

    def make(slug, name, desc, bpm, bars, chords, roots, arps, drum_grid,
             arp_wave='tri', arp_gain=0.16, bass_wave='sine', bass_gain=0.18,
             pad_gain=0.075, arp_div=16, melody=None, rec=False):
        beatd = 60.0 / bpm
        bar_d = 4.0 * beatd
        total = bars * bar_d
        buf = np.zeros(int(total * SR) + 1)
        for bar in range(bars):
            t0 = bar * bar_d
            ci = bar % len(chords)
            pad_bar(buf, t0, bar_d, chords[ci], pad_gain)
            bass_bar(buf, t0, bar_d, roots[ci] + 12, bass_wave, bass_gain)
            arp_bar(buf, t0, bar_d, arps[ci], arp_div, arp_wave, arp_gain)
            drum_bar(buf, t0, bar_d, drum_grid)
            if melody:
                for i, m in enumerate(melody[ci]):
                    if m is not None:
                        m_note(buf, m, t0 + i * beatd, beatd * 0.9, 'tri', 0.17,
                               a=0.01, d=0.08, s=0.6, r=0.14)
        return dict(slug=slug, name=name, desc=desc, rec=rec,
                    buf=buf[:int(total * SR)], peak=0.86, loop=True, music=True)

    # 01 泡泡乐园：C 大调 108 BPM，蹦蹦跳跳的关卡 1 主题
    items.append(make(
        '01_bubble_meadow', '泡泡乐园', 'C 大调 · 108 BPM · 蹦蹦跳跳的泡泡琶音 + 轻鼓，最适合第 1 关的轻松开场',
        108, 8,
        [[60, 64, 67], [57, 60, 64], [53, 57, 60], [55, 59, 62]],
        [36, 33, 41, 43],
        [[72, 76, 79, 84, 79, 76], [69, 72, 76, 81, 76, 72], [65, 69, 72, 77, 72, 69], [67, 71, 74, 79, 74, 71]],
        'khshkhsh', arp_wave='square', arp_gain=0.11, arp_div=8,
        melody=[[76, 79, 84, 79], [72, 76, 81, 76], [69, 72, 77, 72], [71, 74, 79, 74]],
        rec=True))

    # 02 糖果小径：G 大调 118 BPM，俏皮方波琶音 + 拍手
    items.append(make(
        '02_candy_path', '糖果小径', 'G 大调 · 118 BPM · 俏皮方波琶音 + 拍手，甜丝丝的糖果迷宫感',
        118, 8,
        [[67, 71, 74], [64, 67, 71], [60, 64, 67], [62, 66, 69]],
        [43, 40, 36, 38],
        [[79, 83, 86, 91, 86, 83], [76, 79, 83, 88, 83, 79], [72, 76, 79, 84, 79, 76], [74, 78, 81, 86, 81, 78]],
        'khshkhsc', arp_wave='square', arp_gain=0.15, bass_wave='tri', arp_div=8,
        rec=True))

    # 03 小龙快跑：A 小调 126 BPM，16 分快琶音 + 四拍推进
    items.append(make(
        '03_dragon_dash', '小龙快跑', 'A 小调 · 126 BPM · 16 分快琶音 + 稳健推进，追逃感上来了',
        126, 8,
        [[57, 60, 64], [53, 57, 60], [60, 64, 67], [55, 59, 62]],
        [33, 41, 36, 43],
        [[69, 72, 76, 81, 76, 72], [65, 69, 72, 77, 72, 69], [72, 76, 79, 84, 79, 76], [67, 71, 74, 79, 74, 71]],
        'khshkhsh', arp_wave='square', arp_gain=0.14, bass_wave='tri', bass_gain=0.20, arp_div=16,
        rec=True))

    # 04 暗涌狂潮：D 小调 134 BPM，紧张小调 + 锯齿贝斯（最「抓人」的一首）
    items.append(make(
        '04_rage_wave', '暗涌狂潮', 'D 小调 · 134 BPM · 紧张小调 + 锯齿贝斯 + 开镲，压迫感最足的一首',
        134, 8,
        [[62, 65, 69], [58, 62, 65], [60, 64, 67], [57, 60, 64]],
        [38, 34, 36, 33],
        [[74, 77, 81, 86, 81, 77], [70, 74, 77, 82, 77, 74], [72, 76, 79, 84, 79, 76], [69, 72, 76, 81, 76, 72]],
        'khshkosh', arp_wave='square', arp_gain=0.14, bass_wave='saw', bass_gain=0.13, pad_gain=0.08, arp_div=16,
        rec=True))

    # 05 终局泡泡：C 大调 144 BPM，最亮最满的决战曲
    items.append(make(
        '05_final_bubble', '终局泡泡', 'C 大调 · 144 BPM · 最亮最满的决战曲：快琶音 + 旋律 + 厚鼓，留给第 5 关',
        144, 8,
        [[60, 64, 67], [55, 59, 62], [57, 60, 64], [53, 57, 60]],
        [36, 43, 33, 41],
        [[72, 76, 79, 84, 88, 84, 79, 76], [67, 71, 74, 79, 83, 79, 74, 71],
         [69, 72, 76, 81, 84, 81, 76, 72], [65, 69, 72, 77, 81, 77, 72, 69]],
        'khshkhsc', arp_wave='square', arp_gain=0.15, bass_wave='saw', bass_gain=0.13, arp_div=16,
        melody=[[76, 79, 84, 79], [74, 79, 83, 79], [76, 72, 81, 76], [72, 77, 81, 77]],
        rec=True))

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
    # ---- 2026-12-28 推荐补全包（老泡儿：现在声音有些乱、不统一 → 给一整套推荐素材，每组 5 个，小范围挑）
    dict(id='collect', folder='collect', title='⑦ 🍓 吃果 / 收集得分', sub='5 个候选 · 每关都会响好多次的获得音',
         pos="onFruit → sfx.play('coin')（现为方波金币双音 B5→E6）；满级吃果走 bonus；onEnemyFruit 走 fruit；规划中的金豆收集也用这族",
         hint='这组替现在的「金币双音」：要脆、要有获得感，但不能盖过开火声。挑一个整局听着顺耳的。'),
    dict(id='ui', folder='ui', title='⑧ 🎛 UI 按钮 / 界面', sub='5 个候选 · 按钮 / 开关 / 暂停 / 面板',
         pos="boot() handleTap 各按钮分支（音乐开关、语言、单机/联网、开始/暂停/继续、结算页按钮、地图档位、设置/帮助面板）——当前完全没声音",
         hint='短、轻、不吵：一局要点很多次，挑一个按久了不烦的。'),
    dict(id='spawn', folder='spawn', title='⑨ ⚠ 敌人预警 · 出生落地', sub='5 个候选 · 预警 → 落地 两段合成一句试听',
         pos="onWarn / onTailChase → sfx.play('warn')（现 330→494 方波）；onSpawn → sfx.play('spawn')（现 180→520 锯齿）——两个老占位音，建议整套换掉",
         hint='每个候选：0 秒起是预警音（onWarn 播），1.0 秒处是落地音（onSpawn 播）。试听是「预警→落地」整句，接入时拆两段分别触发。'),
    dict(id='start', folder='start', title='⑩ ▶ 开始 · 倒计时', sub='5 个候选 · 点开始 / 3-2-1-GO 开跑',
         pos="togglePause() 首次 started=true 开跑那一下（bgm.play(app.level) 旁边）；要做开场倒计时：前三拍 3-2-1、最后一拍 GO",
         hint='开跑那一下的仪式感：要提气、要短，别拖过 1 秒。'),
    dict(id='reward', folder='reward', title='⑪ 🏅 奖励命 / 头命 / 爆头奖', sub='5 个候选 · 1UP / 头命 / 满级吃果',
         pos="lifeUp（得分奖励命）、headLife（每 3 次爆头奖头命）、bonus（满级吃果）、复活成功提示——现为三角波 blip，统一换成一族上行奖励音",
         hint='一听就知道「赚到了」：全用上行；挑最顺耳的，三种奖励可共用同一条。'),
    dict(id='victory', folder='victory', title='⑫ 🏆 胜利结算', sub='5 个候选 · 过关 / 全清结算',
         pos="onVictory → sfx.play('victory')（现仅 523→1046 三角波单音，太单薄）；结算页「下一关 / 全部通关」",
         hint='胜利乐句 1.5~2 秒：要比奖励音更隆重、有收尾感；第 5 关全清可用 05 大结局。'),
    dict(id='defeat', folder='defeat', title='⑬ 💤 失败结算（非撞车）', sub='5 个候选 · 超时 / 阵亡 / 结算页',
         pos="onDeath 非撞车死因 → sfx.play('death')（现 220→55 锯齿）；onLose → sfx.play('lose')（现 160→40 锯齿）；撞 NPC 瞬间仍走 crashLose 卡通完蛋不动",
         hint='旧 death/lose 是锯齿占位音，跟泡泡世界不搭；这组走「软萌丧气」，沮丧但不刺耳。'),
    dict(id='bgm', folder='bgm', title='⑭ 🎵 背景音乐 BGM', sub='5 个候选 · 14~18 秒循环 · 可多选，按 1→5 关顺序配',
         pos="局内循环 BGM：BGM_TRACKS 5 关各一首（现用旧 10 首里的 10/1/7/4/9）；可整套换这套统一「泡泡电子」音色，第 1 关→第 5 关能量递增",
         hint='每首 14~18 秒无缝循环，统一「泡泡电子」：圆润贝斯 + 木琴/泡泡琶音 + 轻鼓。本组可多选：推荐 01→05 整套按关序配，也可只挑 1 首全关用。',
         multi=True),
]


def main():
    builders = {'fire': build_fire, 'tail': build_tail, 'wall': build_wall, 'walk': build_walk,
                'crashwin': build_crash_win, 'crashlose': build_crash_lose,
                'collect': build_collect, 'ui': build_ui, 'spawn': build_spawn, 'start': build_start,
                'reward': build_reward, 'victory': build_victory, 'defeat': build_defeat, 'bgm': build_bgm}
    meta_groups = []
    for g in GROUPS:
        folder = os.path.join(BASE, g['folder'])
        os.makedirs(folder, exist_ok=True)
        items_meta = []
        for it in builders[g['id']]():
            if it.get('music'):
                x = finish_loop(it['buf'], peak=it['peak'])
            else:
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
                                   src=mp3_rel, dur=round(dur, 2), loop=it['loop'],
                                   rec=bool(it.get('rec'))))
        meta_groups.append(dict(id=g['id'], title=g['title'], sub=g['sub'],
                                hint=g['hint'], pos=g.get('pos', ''), multi=bool(g.get('multi', False)),
                                items=items_meta))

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
  .pos { font-size:12px; color:#ffd45c; background:rgba(255,212,92,.07); border-left:3px solid #ffd45c;
         padding:6px 10px; border-radius:0 6px 6px 0; margin:4px 0 10px; line-height:1.6; }
  .pos b { color:#ffe89a; }
  .plan { background:#0b2433; border:1px solid #1d4a55; border-radius:12px; padding:12px 16px; margin-bottom:18px; font-size:12.5px; }
  .plan h3 { margin:0 0 6px; font-size:14px; color:#ffd45c; }
  .plan .line { color:#8fb3bf; line-height:1.8; }
  .plan .line b { color:#8affdc; }
  .plan .recs { margin:6px 0 8px; line-height:1.95; color:#cbe9e2; }
  .plan .recs span { margin-right:12px; }
  .plan .recs b { color:#8affdc; font-weight:600; }
  .plan button { background:#124055; color:#ffd45c; border:1px solid #ffd45c; border-radius:8px;
                 padding:5px 12px; font-size:12px; cursor:pointer; }
  .plan button:hover { background:#17536d; }
  .rec { font-size:11px; color:#1a2b12; background:#ffd45c; border-radius:6px; padding:1px 6px;
         margin-left:6px; vertical-align:2px; font-weight:600; }
  .card.recCard { border-color:#7a6a34; }
</style>
</head>
<body>
  <h1>蛟龙大战 · 音效候选试听台</h1>
  <div class="sub">老 6 组 55 个战斗音 + 新 8 组 40 个推荐补全包（含 5 首循环 BGM）= 14 组 95 个程序化合成音效/音乐。点 ▶ 试听，满意的点「选它」，选完点「复制我的选择」或直接把顶栏编号发咱。</div>
  <div class="plan" id="plan"></div>
  <div class="picks" id="picks"></div>
  <div id="groups"></div>
  <div class="footer">
    说明：全部音效由 <code>gen_sfx.py</code> 程序化合成（numpy + scipy），无外部素材，可无限重生成、可自由调频/时长/衰减；BGM 为 14~18 秒无缝循环。<br>
    ⑦~⑭ 是 2026-12-28 加的「推荐补全包」：统一音色 = 泡泡正弦 + 木琴/铃铛 ping + 柔和三角波低音（不用尖方波 / 锯齿硬音），每组 5 选 1（BGM 可多选）。<br>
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
const planEl = document.getElementById('plan');
const toastEl = document.getElementById('toast');
let curAudio = null, curCard = null, playQueue = [];
let toastTimer = 0;
const shortTitle = (g) => g.title.replace(/^[\\u2460-\\u2473]\\s*/, '');
const pickedList = (g) => g.multi
  ? g.items.filter(it => Array.isArray(picks[g.id]) && picks[g.id].includes(it.slug))
  : g.items.filter(it => picks[g.id] === it.slug);
const isPicked = (g, slug) => g.multi
  ? (Array.isArray(picks[g.id]) && picks[g.id].includes(slug))
  : picks[g.id] === slug;
function toast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), 1600);
}
function savePicks() { try { localStorage.setItem(KEY, JSON.stringify(picks)); } catch (e) {} }
function renderPicks() {
  const parts = GROUPS.map(g => {
    const picked = pickedList(g);
    const v = picked.length ? picked.map(it => it.slug.slice(0, 2) + ' ' + it.name).join('、') : '—';
    return `<span><b>${shortTitle(g)}：</b><span class="val">${v}</span></span>`;
  });
  picksEl.innerHTML = parts.join('') + `<button id="copyBtn">复制我的选择</button>`;
  document.getElementById('copyBtn').onclick = () => {
    const txt = GROUPS.map(g => {
      const picked = pickedList(g);
      return `${shortTitle(g)}：${picked.length ? picked.map(it => it.slug.slice(0, 2) + ' ' + it.name).join('、') : '未选'}`;
    }).join('；');
    const done = () => toast('已复制：' + txt);
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(txt).then(done, () => toast('复制失败，请手动抄一下顶栏编号'));
    } else { toast('复制失败，请手动抄一下顶栏编号'); }
  };
}
function renderPlan() {
  const recs = GROUPS.filter(g => g.items.some(it => it.rec));
  const lines = recs.map(g => {
    const its = g.items.filter(it => it.rec);
    return `<span><b>${shortTitle(g)}</b>：${its.map(it => it.slug.slice(0, 2) + ' ' + it.name).join(' / ')}</span>`;
  }).join('');
  planEl.innerHTML = `<h3>⭐ 推荐整套方案（老泡儿没空挨个挑就照这个来）</h3>` +
    `<div class="line">统一音色：<b>泡泡正弦</b> + <b>木琴 / 铃铛 ping</b> + <b>柔和三角波低音</b>，不用尖方波 / 锯齿硬音；把旧占位音（death / lose 锯齿、warn 方波、spawn 锯齿、UI 没声）全归到这一族。</div>` +
    `<div class="recs">${lines}</div>` +
    `<button id="takeRecBtn">⭐ 一键采用推荐（只补没选的组，不动已选的）</button>`;
  document.getElementById('takeRecBtn').onclick = () => {
    let n = 0;
    recs.forEach(g => {
      if (pickedList(g).length) return;
      const slugs = g.items.filter(it => it.rec).map(it => it.slug);
      picks[g.id] = g.multi ? slugs : slugs[0];
      n++;
    });
    savePicks(); syncCards(); renderPicks();
    toast(n ? '已补 ' + n + ' 组推荐' : '每组都已有选择，没动');
  };
}
GROUPS.forEach(g => {
  const sec = document.createElement('section');
  const posHtml = g.pos ? `<div class="pos"><b>📍 添加位置：</b>${g.pos}</div>` : '';
  sec.innerHTML = `<h2>${g.title}<span>${g.sub}</span></h2><div class="hint">${g.hint}</div>${posHtml}<div class="grid"></div>`;
  const grid = sec.querySelector('.grid');
  const cards = [];
  g.items.forEach((it, idx) => {
    const c = document.createElement('div');
    c.className = 'card' + (it.rec ? ' recCard' : '');
    const num = it.slug.slice(0, 2);
    const recHtml = it.rec ? '<span class="rec">⭐ 推荐</span>' : '';
    c.innerHTML = `<div class="top"><span class="no">NO.${num}</span><span class="name">${it.name}${recHtml}</span><span class="dur">${it.dur.toFixed(2)}s</span></div>` +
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
      if (g.multi) {
        const arr = Array.isArray(picks[g.id]) ? picks[g.id].slice() : [];
        const at = arr.indexOf(it.slug);
        if (at >= 0) arr.splice(at, 1); else arr.push(it.slug);
        if (arr.length) picks[g.id] = arr; else delete picks[g.id];
        toast((at >= 0 ? '取消：' : '已选：') + shortTitle(g) + ' → ' + num + ' ' + it.name);
      } else if (picks[g.id] === it.slug) { delete picks[g.id]; }
      else { picks[g.id] = it.slug; toast('已选：' + shortTitle(g) + ' → ' + num + ' ' + it.name); }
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
  const byId = {};
  GROUPS.forEach(g => { byId[g.id] = g; });
  document.querySelectorAll('.card').forEach(c => {
    const g = byId[c._group];
    const on = g ? isPicked(g, c._slug) : false;
    c.classList.toggle('picked', on);
    c._pickBtn.textContent = on ? '✓ 已选' : '选它';
  });
}
syncCards(); renderPlan(); renderPicks();
</script>
</body>
</html>
""".replace('__DATA__', data)


if __name__ == '__main__':
    main()

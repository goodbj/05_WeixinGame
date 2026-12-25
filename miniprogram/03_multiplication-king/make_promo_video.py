# -*- coding: utf-8 -*-
"""乘法格斗王 · 推广视频生成器（Issue goodbj/05_AI2Godot_Main#1，原 #507 线）

产出（微信后台「推广视频/游戏宣传视频」位）：
  03_乘法格斗王_物料/宣传物料/推广视频/promo_video_横版_1280x720.mp4   1280x720  16:9
  03_乘法格斗王_物料/宣传物料/推广视频/promo_video_竖版_750x1334.mp4    750x1334  竖版（后台规格框准绳）

规格：20.4s（微信后台要求 15~30s）、H.264/AAC、≤30MB、faststart（可直接拖进后台）。
音轨：游戏内合成音效（枪声/命中/口诀叮/胜败旋律）+ 童声口诀 mp3（audio/p7x8.mp3）。
画面全部复用 make_promo_assets.py 的新版扁平卡通西部风绘制函数，风格与推广图一致。

用法：
  python make_promo_video.py            # 横竖两版都出
  python make_promo_video.py h          # 只出横版
  python make_promo_video.py v          # 只出竖版
"""
import os
import sys
import math
import random
import struct
import array
import subprocess
import tempfile
import shutil

from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)
import make_promo_assets as M  # noqa: E402

GAME = HERE
MAT = os.path.join(GAME, "03_乘法格斗王_物料", "宣传物料")
OUT_V = os.path.join(MAT, "推广视频")
AUDIO_DIR = os.path.join(GAME, "audio")
KOU_JUE = os.path.join(AUDIO_DIR, "p7x8.mp3")   # 「七八五十六」

FPS = 30
SR = 44100

# 分镜表（秒）：首页通缉令 → 答对开枪 → 连击击败 → 答错背口诀 → 失败复活 → 通关分享
SCENES = [
    ("s1_home",   0.0,  2.2),
    ("s2_shoot",  2.2,  7.2),
    ("s3_combo",  7.2,  9.8),
    ("s4_wrong",  9.8, 13.8),
    ("s5_revive", 13.8, 16.4),
    ("s6_win",    16.4, 20.4),
]
TOTAL = SCENES[-1][2]
KOU_AT = 11.1   # 绝对秒：答错场景里口诀起播

# 音效绝对落点（秒）→ 类型
SFX_CUES = [
    (0.55, "ding"), (1.00, "ding"),
    (3.65, "gun"), (5.95, "gun"),
    (7.45, "gun"), (8.05, "gun"), (8.65, "gun"), (8.95, "win"),
    (10.30, "hurt"),
    (13.90, "lose"),
    (15.30, "ding"),
    (16.70, "ding"), (17.30, "win"), (19.50, "ding"),
]

BROWN = M.BROWN_BLK
GOLD = M.GOLD
GOLD_DK = M.GOLD_DK
CREAM = M.CREAM
RED = M.RED
GREEN = M.GREEN


# --------------------------------------------------------------------------
# 小工具
# --------------------------------------------------------------------------
def clamp01(x):
    return 0.0 if x < 0 else (1.0 if x > 1 else x)


def ease_out(x):
    x = clamp01(x)
    return 1 - (1 - x) ** 3


def ease_out_back(x):
    x = clamp01(x)
    c1, c3 = 1.70158, 2.70158
    return 1 + c3 * (x - 1) ** 3 + c1 * (x - 1) ** 2


def pop_scale(t, t0, dur=0.40):
    """0 起跳、带回弹地涨到 1；t < t0 返回 0（不画）"""
    if t < t0:
        return 0.0
    return ease_out_back((t - t0) / dur)


def fade_alpha(t, t0, dur=0.35):
    return clamp01((t - t0) / dur)


def scene_at(t):
    for name, a, b in SCENES:
        if a <= t < b:
            return name, t - a, b - a
    return SCENES[-1][0], t - SCENES[-1][1], SCENES[-1][2] - SCENES[-1][1]


def layout(kind):
    if kind == "h":
        return dict(
            kind="h", W=1280, H=720, horizon=0.62,
            big_title_sz=66, big_sub_sz=26,
            title_y=16, sub_y=100,
            cap_h=76, cap_sz=30,
        )
    return dict(
        kind="v", W=750, H=1334, horizon=0.55,
        big_title_sz=88, big_sub_sz=32,
        title_y=100, sub_y=218,
        cap_h=156, cap_sz=33,
    )


def stage(L):
    """玩法区（HUD/题目/人物所在矩形）"""
    W, H = L["W"], L["H"]
    if L["kind"] == "h":
        return 0, int(H * 0.15), W, int(H * 0.87)
    return 0, int(H * 0.24), W, int(H * 0.78)


def gp(L):
    """玩法区几何参数"""
    sx0, sy0, sx1, sy1 = stage(L)
    sw, sh = sx1 - sx0, sy1 - sy0
    cx, cy = (sx0 + sx1) // 2, (sy0 + sy1) // 2
    bsz = max(64, min(110, int(sw * 0.085)))
    gap = bsz * 1.8
    cs = sh / 518.0 * 1.05          # 人物缩放
    return dict(
        sx0=sx0, sy0=sy0, sx1=sx1, sy1=sy1, sw=sw, sh=sh, cx=cx, cy=cy,
        bsz=bsz, gap=gap, cs=cs,
        qy=int(sy0 + sh * 0.20),
        by=int(sy0 + sh * 0.46),
        fy=int(sy1 - sh * 0.12),
        bx=[cx + (i - 1) * gap for i in range(3)],
        px=cx - int(sw * 0.32),
        nx=cx + int(sw * 0.32),
        bar_w=int(sw * 0.19),
        bar_y=int(sy0 + sh * 0.045),
    )


# --------------------------------------------------------------------------
# 顶层版式：品牌牌 + 底部字幕
# --------------------------------------------------------------------------
def draw_brand_chip(im, L):
    W = L["W"]
    d = ImageDraw.Draw(im)
    if L["kind"] == "h":
        x0, y0, x1, y1 = W // 2 - 190, 14, W // 2 + 190, 96
        d.rounded_rectangle([x0, y0, x1, y1], radius=18,
                            fill=(48, 30, 50), outline=GOLD_DK, width=3)
        M.title_text(im, W // 2, y0 + 8, "乘法格斗王", 38, GOLD, stroke=1)
        M.subtitle_text(im, W // 2, y0 + 54, "西部枪战 · 九九乘法大决斗", 21, CREAM)
    else:
        x0, y0, x1, y1 = W // 2 - 255, 70, W // 2 + 255, 240
        d.rounded_rectangle([x0, y0, x1, y1], radius=26,
                            fill=(48, 30, 50), outline=GOLD_DK, width=4)
        M.title_text(im, W // 2, y0 + 24, "乘法格斗王", 68, GOLD, stroke=2)
        M.subtitle_text(im, W // 2, y0 + 112, "西部枪战 · 九九乘法大决斗", 30, CREAM)


def caption_panel(im, L, line1, line2=None):
    W, H = L["W"], L["H"]
    d = ImageDraw.Draw(im)
    h = L["cap_h"]
    y1 = H - 18
    y0 = y1 - h
    if L["kind"] == "h":
        x0, x1 = W // 2 - 360, W // 2 + 360
        d.rounded_rectangle([x0, y0, x1, y1], radius=20,
                            fill=(48, 30, 50), outline=GOLD_DK, width=3)
        M.subtitle_text(im, W // 2, y0 + (22 if line2 else 30), line1,
                        L["cap_sz"], GOLD)
        if line2:
            M.subtitle_text(im, W // 2, y0 + 48, line2, 24, CREAM)
    else:
        x0, x1 = W // 2 - 300, W // 2 + 300
        d.rounded_rectangle([x0, y0, x1, y1], radius=24,
                            fill=(48, 30, 50), outline=GOLD_DK, width=3)
        M.subtitle_text(im, W // 2, y0 + 26, line1, L["cap_sz"], GOLD)
        if line2:
            M.subtitle_text(im, W // 2, y0 + 80, line2, 26, CREAM)


def fade_in(im, fn, alpha):
    """把 fn 画到透明层上，按 alpha 合成回来（顺带把 _t_now 传给图层）"""
    if alpha <= 0.01:
        return
    lay = Image.new("RGBA", im.size, (0, 0, 0, 0))
    if hasattr(im, "_t_now"):
        lay._t_now = im._t_now
    fn(lay)
    if alpha < 0.999:
        a = lay.getchannel("A").point(lambda v: int(v * alpha))
        lay.putalpha(a)
    im.paste(lay, (0, 0), lay)


def paste_scaled(im, layer, cx, cy, scale):
    if scale <= 0.02:
        return
    if abs(scale - 1.0) > 0.004:
        nw = max(1, int(layer.width * scale))
        nh = max(1, int(layer.height * scale))
        layer = layer.resize((nw, nh), Image.LANCZOS)
    im.paste(layer, (int(cx - layer.width / 2), int(cy - layer.height / 2)), layer)


def cowboy_sprite(s, pal, mirror=False, shoot=False):
    w, h = int(150 * s) + 16, int(195 * s) + 16
    lay = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    M.draw_cowboy(lay, w // 2, h - 8, s, pal, mirror=mirror, shoot=shoot)
    return lay


# --------------------------------------------------------------------------
# 玩法画面
# --------------------------------------------------------------------------
def draw_gameplay(im, L, g, q, blocks, hi=-1, err=-1,
                  npc_hp=1.0, shoot_t=-99, dmg=None,
                  npc_down=0.0, npc_shake=0.0):
    d = ImageDraw.Draw(im)

    # 血条
    bw, bh = g["bar_w"], 16
    M.draw_hp_bar(im, g["sx0"] + 24, g["bar_y"], bw, bh, "小牛仔", 1.0, s=1.0)
    M.draw_hp_bar(im, g["sx1"] - 24 - bw, g["bar_y"], bw, bh,
                  "赏金猎人", max(0.0, npc_hp), right=True, s=1.0)

    # 题目
    M.title_text(im, g["cx"], g["qy"], q, int(g["bsz"] * 0.66), GOLD, stroke=2)

    # 答案块
    for i, txt in enumerate(blocks):
        M.draw_block(im, g["bx"][i], g["by"], g["bsz"], txt,
                     highlight=(i == hi), err=(i == err), s=1.0)

    # 玩家（开枪火光）
    shooting = -0.15 <= (im._t_now - shoot_t) <= 0.28 if hasattr(im, "_t_now") else False
    M.draw_cowboy(im, g["px"], g["fy"], g["cs"], M.P, shoot=shooting)

    # 猎人（受击抖动 / 击倒）
    nx = g["nx"]
    if npc_down > 0.001:
        spr = cowboy_sprite(g["cs"], M.N, mirror=True)
        ang = -78 * ease_out(npc_down)
        spr = spr.rotate(ang, expand=True, resample=Image.BICUBIC)
        if npc_down > 0.94:          # 倒地后留一会儿再淡出，别凭空消失
            a = int(255 * (1 - (npc_down - 0.94) / 0.06))
            spr.putalpha(spr.getchannel("A").point(lambda v: int(v * a / 255)))
        im.paste(spr, (int(nx - spr.width / 2), int(g["fy"] + 6 * npc_down - spr.height + 8)), spr)
    else:
        shake = 0.0
        if npc_shake > 0:
            shake = math.sin(npc_shake * 55) * 7 * max(0.0, 1 - npc_shake / 0.35)
        M.draw_cowboy(im, nx + shake, g["fy"], g["cs"], M.N, mirror=True)

    # 飘字伤害
    if dmg:
        txt, dt = dmg
        p = clamp01(dt / 0.9)
        if 0 <= p < 1:
            y = g["fy"] - 200 * g["cs"] - p * 60
            f = int(46 * (1 + 0.25 * (1 - p)))
            lay = Image.new("RGBA", im.size, (0, 0, 0, 0))
            M.title_text(lay, nx, int(y), txt, f, RED, stroke=2)
            a = lay.getchannel("A").point(lambda v: int(v * (1 - p) ** 1.4))
            lay.putalpha(a)
            im.paste(lay, (0, 0), lay)


# --------------------------------------------------------------------------
# 分镜
# --------------------------------------------------------------------------
def scene_home_fixed(im, L, t, dur):
    """首页通缉令：标题 → 卡片 → 按钮"""
    W, H = L["W"], L["H"]
    M.draw_scene(im, horizon=L["horizon"],
                 scale=1.2 if L["kind"] == "h" else 1.5, seed=7)

    sc = pop_scale(t, 0.30, 0.45)
    if sc > 0:
        def _ti(lay):
            M.title_text(lay, W // 2, L["title_y"], "乘法格斗王",
                         max(12, int(L["big_title_sz"] * sc)), GOLD, stroke=3)
        fade_in(im, _ti, fade_alpha(t, 0.30, 0.18))
    a = fade_alpha(t, 0.65, 0.30)
    if a > 0:
        def _su(lay):
            M.subtitle_text(lay, W // 2, L["sub_y"], "西部枪战 · 九九乘法大决斗",
                            L["big_sub_sz"], CREAM)
        fade_in(im, _su, a)

    sc = pop_scale(t, 0.0, 0.45)
    if sc > 0:
        cw, chh = (430, 440) if L["kind"] == "h" else (470, 740)
        card = Image.new("RGBA", (cw, chh), (0, 0, 0, 0))
        cd = ImageDraw.Draw(card)
        cd.rounded_rectangle([4, 4, cw - 4, chh - 4], radius=24,
                             fill=(255, 244, 221), outline=(131, 82, 37), width=6)
        band_h = int(chh * 0.155)
        cd.rounded_rectangle([4, 4, cw - 4, band_h + 20], radius=24, fill=(166, 40, 30))
        cd.rectangle([4, band_h - 10, cw - 4, band_h + 20], fill=(166, 40, 30))
        M.title_text(card, cw // 2, int(band_h * 0.14), "通缉令",
                     int(band_h * 0.55), CREAM, shadow=False)
        M.subtitle_text(card, cw // 2, int(band_h * 0.72), "WANTED",
                        int(band_h * 0.28), (255, 214, 170))
        s = chh * 0.34 / 171.0
        M.draw_cowboy(card, cw // 2, int(chh * 0.695), s, M.N, mirror=True)
        M.title_text(card, cw // 2, int(chh * 0.755), "赏金猎人",
                     int(chh * 0.060), (131, 82, 37), shadow=False)
        M.subtitle_text(card, cw // 2, int(chh * 0.845),
                        "答对开枪 · 答错背口诀", int(chh * 0.046), (120, 74, 36))
        M.subtitle_text(card, cw // 2, int(chh * 0.915),
                        "赏金：九九乘法表全套", int(chh * 0.046), (120, 74, 36))
        top = L["sub_y"] + 50
        bot = (H - 150) if L["kind"] == "h" else (H - 240)
        paste_scaled(im, card, W // 2, (top + bot) // 2, sc)

    # 按钮（尺寸随弹跳/脉冲变化）
    sc = pop_scale(t, 1.00, 0.35)
    if sc > 0:
        pulse = 1.0 + 0.055 * math.sin((t - 1.35) * 7.5) if t > 1.35 else 1.0
        bw = int((300 if L["kind"] == "h" else 400) * sc * pulse)
        bh = int((74 if L["kind"] == "h" else 96) * sc * pulse)
        by = (H - 66 - bh // 2) if L["kind"] == "h" else (H - 140 - bh // 2)
        lay = Image.new("RGBA", im.size, (0, 0, 0, 0))
        ld = ImageDraw.Draw(lay)
        ld.rounded_rectangle([W // 2 - bw // 2, by - bh // 2,
                              W // 2 + bw // 2, by + bh // 2],
                             radius=int(bh * 0.42), fill=(230, 58, 42),
                             outline=GOLD, width=max(2, int(4 * sc)))
        M.title_text(lay, W // 2, int(by - bh * 0.34), "立即开战",
                     max(12, int(bh * 0.50)), CREAM, shadow=False)
        im.paste(lay, (0, 0), lay)


def scene_shoot(im, L, t, dur):
    W = L["W"]
    M.draw_scene(im, horizon=L["horizon"],
                 scale=1.0 if L["kind"] == "h" else 1.3, seed=21)
    draw_brand_chip(im, L)
    g = gp(L)

    if t < 2.5:
        q, blocks = "3 × 3 = ?", ["45", "9", "12"]
        hi = 1 if t >= 1.00 else -1
        shoot_t = 1.45
        npc_hp = 0.80 if t >= 1.52 else 1.0
        dmg = ("-20", t - 1.52)
        shake = t - 1.52
    else:
        q, blocks = "7 × 8 = ?", ["54", "56", "64"]
        hi = 1 if t >= 3.35 else -1
        shoot_t = 3.80
        npc_hp = 0.60 if t >= 3.87 else 0.80
        dmg = ("-20", t - 3.87)
        shake = t - 3.87

    a = fade_alpha(t, 0.0, 0.30)
    def _body(lay):
        draw_gameplay(lay, L, g, q, blocks, hi=hi,
                      npc_hp=npc_hp, shoot_t=shoot_t,
                      dmg=dmg if 0 <= (t - shoot_t - 0.07) < 1.0 else None,
                      npc_shake=shake if 0 <= shake < 0.35 else 0.0)
    fade_in(im, _body, a)

    if t >= 4.35:
        sc = pop_scale(t, 4.35, 0.30)
        lay = Image.new("RGBA", im.size, (0, 0, 0, 0))
        M.title_text(lay, W // 2, int(g["sy0"] + g["sh"] * 0.03),
                     "连对 ×2！", int(40 * sc), GREEN, stroke=2)
        im.paste(lay, (0, 0), lay)

    if t < 2.5:
        caption_panel(im, L, "点击正确答案 · 立刻开枪")
    else:
        caption_panel(im, L, "答对就开枪 · 答错童声背口诀")


def scene_combo(im, L, t, dur):
    W = L["W"]
    M.draw_scene(im, horizon=L["horizon"],
                 scale=1.0 if L["kind"] == "h" else 1.3, seed=33)
    draw_brand_chip(im, L)
    g = gp(L)

    shots = [0.25, 0.85, 1.45]
    idx = sum(1 for s in shots if t >= s + 0.07)
    hp_steps = [0.60, 0.40, 0.20, 0.00]
    npc_hp = hp_steps[min(idx, 3)]
    last = max([s for s in shots if t >= s], default=-99)
    shoot_t = last
    down = clamp01((t - 1.75) / 0.45)

    a = fade_alpha(t, 0.0, 0.25)
    def _body(lay):
        draw_gameplay(lay, L, g, "6 × 9 = ?", ["48", "54", "63"], hi=1,
                      npc_hp=npc_hp, shoot_t=shoot_t,
                      dmg=("-20", t - last - 0.07) if 0 <= (t - last - 0.07) < 1.0 else None,
                      npc_shake=(t - last - 0.07) if 0 <= (t - last - 0.07) < 0.35 else 0.0,
                      npc_down=down)
    fade_in(im, _body, a)

    # 连击计数（右对齐，别出界）
    n = max(1, idx)
    lay = Image.new("RGBA", im.size, (0, 0, 0, 0))
    bx = g["sx1"] - 120
    M.title_text(lay, bx, int(g["sy0"] + g["sh"] * 0.24),
                 "连击 ×%d" % n, int(g["bsz"] * 0.52), GOLD, stroke=2)
    im.paste(lay, (0, 0), lay)

    # 击倒大字
    if t >= 1.95:
        sc = pop_scale(t, 1.95, 0.35)
        lay = Image.new("RGBA", im.size, (0, 0, 0, 0))
        M.title_text(lay, W // 2, int(g["sy0"] + g["sh"] * 0.06),
                     "击倒赏金猎人！", int(g["bsz"] * 0.72 * sc), GOLD, stroke=3)
        im.paste(lay, (0, 0), lay)

    caption_panel(im, L, "连击带走猎人 · 七关递进")


def scene_wrong(im, L, t, dur):
    W = L["W"]
    M.draw_scene(im, horizon=L["horizon"],
                 scale=1.0 if L["kind"] == "h" else 1.3, seed=44)
    draw_brand_chip(im, L)
    g = gp(L)

    err = 1 if (t < 1.6 and int(t * 5) % 2 == 0) or t >= 1.6 else -1
    hi = 2
    a = fade_alpha(t, 0.0, 0.25)
    def _body(lay):
        draw_gameplay(lay, L, g, "7 × 8 = ?", ["54", "63", "56"],
                      hi=hi, err=err if t >= 0.35 else -1, npc_hp=0.60)
    fade_in(im, _body, a)

    # 「答错啦！」大字砸下来（贴在题目上方，别压题）
    if t >= 0.50:
        sc = 1.0 + 0.75 * (1 - ease_out((t - 0.50) / 0.35)) if t < 0.85 else 1.0
        fs = int(g["bsz"] * 0.80 * sc)
        y = g["qy"] - fs - 14
        lay = Image.new("RGBA", im.size, (0, 0, 0, 0))
        M.title_text(lay, W // 2, max(g["sy0"] + 4, y), "答错啦！", fs, RED, stroke=3)
        im.paste(lay, (0, 0), lay)

    # 口诀卡片（口诀音频 11.1s 起播 → 场景内 1.3s）
    if t >= 1.30:
        p = ease_out((t - 1.30) / 0.40)
        cw = int(g["sw"] * (0.74 if L["kind"] == "h" else 0.88))
        chh = 150 if L["kind"] == "h" else 190
        cy = int(g["sy1"] - chh * 0.86 + (1 - p) * 150)
        lay = Image.new("RGBA", im.size, (0, 0, 0, 0))
        ld = ImageDraw.Draw(lay)
        x0, x1 = W // 2 - cw // 2, W // 2 + cw // 2
        ld.rounded_rectangle([x0, cy - chh // 2, x1, cy + chh // 2],
                             radius=26, fill=(74, 42, 18), outline=GOLD, width=4)
        # 三行：声波条 / 口诀大字 / 说明，互不重叠
        bar_cy = int(cy - chh * 0.34)
        nb, bw2, gapb = 7, int(chh * 0.085), 8
        span = nb * bw2 + (nb - 1) * gapb
        sx = W // 2 - span // 2
        for i in range(nb):
            hh = int(chh * 0.11 * (0.45 + 0.55 * abs(math.sin(t * 9 + i * 1.1))))
            bx0 = sx + i * (bw2 + gapb)
            ld.rounded_rectangle([bx0, bar_cy - hh, bx0 + bw2, bar_cy + hh],
                                 radius=4, fill=(255, 215, 106))
        M.title_text(lay, W // 2, int(cy - chh * 0.16), "七 八 五 十 六",
                     int(chh * 0.36), GOLD, stroke=2)
        M.subtitle_text(lay, W // 2, int(cy + chh * 0.26),
                        "答错别急 · 童声背口诀", int(chh * 0.17), CREAM)
        im.paste(lay, (0, 0), lay)

    caption_panel(im, L, "答错自动背口诀 · 记得更牢",
                  "三九二十七 · 七八五十六" if L["kind"] == "v" else None)


def scene_revive(im, L, t, dur):
    W, H = L["W"], L["H"]
    M.draw_scene(im, horizon=L["horizon"],
                 scale=1.0 if L["kind"] == "h" else 1.3, seed=55)
    # 压暗
    dim = Image.new("RGBA", im.size, (10, 6, 16, 150))
    im.paste(dim, (0, 0), dim)

    cw, chh = (560, 400) if L["kind"] == "h" else (600, 560)
    cx, cy = W // 2, H // 2 - (10 if L["kind"] == "h" else 0)
    lay = Image.new("RGBA", im.size, (0, 0, 0, 0))
    ld = ImageDraw.Draw(lay)
    ld.rounded_rectangle([cx - cw // 2, cy - chh // 2, cx + cw // 2, cy + chh // 2],
                         radius=30, fill=(48, 30, 50), outline=GOLD_DK, width=5)
    M.title_text(lay, cx, int(cy - chh * 0.42), "本局结算",
                 int(chh * 0.13), CREAM, shadow=False)
    # 文字按卡片宽自适应缩字号（竖版原字号会把「口诀答对…」顶出卡片边框）
    hit_txt = "击倒赏金猎人 ×5"
    hit_sz = int(chh * 0.135)
    _bb = ld.textbbox((0, 0), hit_txt, font=M.font(hit_sz, True))
    if _bb[2] - _bb[0] > cw - 60:
        hit_sz = int(hit_sz * (cw - 60) / (_bb[2] - _bb[0]))
    M.title_text(lay, cx, int(cy - chh * 0.22), hit_txt, hit_sz, GOLD, stroke=1)
    sub_txt = "口诀答对 12 题 · 连击最高 ×7"
    sub_sz = int(chh * 0.085)
    _bb = ld.textbbox((0, 0), sub_txt, font=M.font(sub_sz, False))
    if _bb[2] - _bb[0] > cw - 60:
        sub_sz = int(sub_sz * (cw - 60) / (_bb[2] - _bb[0]))
    M.subtitle_text(lay, cx, int(cy + chh * 0.01), sub_txt, sub_sz, CREAM)
    im.paste(lay, (0, 0), lay)

    # 复活按钮（脉冲）：上移一档，给「回主页」按钮在卡片内留位（原来两钮重叠 7px）
    bh0 = 78 if L["kind"] == "h" else 100
    by_rev = int(cy + chh * 0.22)
    sc = pop_scale(t, 0.55, 0.35)
    if sc > 0:
        pulse = 1.0 + 0.07 * math.sin((t - 0.9) * 7.5) if t > 0.9 else 1.0
        bw = int((250 if L["kind"] == "h" else 330) * sc * pulse)
        bh = int(bh0 * sc * pulse)
        by = by_rev
        lay = Image.new("RGBA", im.size, (0, 0, 0, 0))
        ld = ImageDraw.Draw(lay)
        ld.rounded_rectangle([cx - bw // 2, by - bh // 2, cx + bw // 2, by + bh // 2],
                             radius=int(bh * 0.45), fill=GOLD, outline=(255, 255, 255),
                             width=4)
        M.title_text(lay, cx, int(by - bh * 0.34), "复 活",
                     max(12, int(bh * 0.50)), (90, 50, 16), shadow=False)
        im.paste(lay, (0, 0), lay)

    # 回主页幽灵按钮：挂在复活按钮下方，留 10px 缝，不压卡片底
    if t >= 0.85:
        bw = 210 if L["kind"] == "h" else 280
        bh = 56 if L["kind"] == "h" else 72
        by = by_rev + bh0 // 2 + 10 + bh // 2
        lay = Image.new("RGBA", im.size, (0, 0, 0, 0))
        ld = ImageDraw.Draw(lay)
        ld.rounded_rectangle([cx - bw // 2, by - bh // 2, cx + bw // 2, by + bh // 2],
                             radius=int(bh * 0.45), fill=None,
                             outline=(180, 150, 110), width=3)
        M.subtitle_text(lay, cx, int(by - bh * 0.34), "回主页",
                        int(bh * 0.46), (220, 200, 170))
        im.paste(lay, (0, 0), lay)

    caption_panel(im, L, "失败也能复活 · 接着打")


def scene_win(im, L, t, dur):
    W, H = L["W"], L["H"]
    M.draw_scene(im, horizon=L["horizon"],
                 scale=1.1 if L["kind"] == "h" else 1.4, seed=66)
    # 注意：这里不能再画 draw_brand_chip —— 下面的大标题就占了牌面位置，
    # 两个叠一起会糊成一团（Issue #507 首版成片翻过车）。

    # 彩带
    rnd = random.Random(20261225)
    cols = [(255, 215, 106), (230, 58, 42), (40, 199, 106),
            (255, 244, 221), (245, 166, 35)]
    lay = Image.new("RGBA", im.size, (0, 0, 0, 0))
    ld = ImageDraw.Draw(lay)
    for i in range(70):
        x0 = rnd.randint(0, W)
        y0 = rnd.randint(-H, H)
        spd = rnd.randint(90, 230)
        sz = rnd.randint(5, 11)
        rot = rnd.randint(0, 3)
        yy = (y0 + t * spd) % (H + 40) - 20
        xx = x0 + math.sin(t * 1.6 + i) * 26
        c = cols[i % len(cols)]
        if rot % 2 == 0:
            ld.rectangle([xx, yy, xx + sz, yy + int(sz * 1.7)], fill=c + (230,))
        else:
            ld.ellipse([xx, yy, xx + sz, yy + sz], fill=c + (230,))
    a = fade_alpha(t, 0.10, 0.5)
    if a < 0.999:
        la = lay.getchannel("A").point(lambda v: int(v * a))
        lay.putalpha(la)
    im.paste(lay, (0, 0), lay)

    # 版式按横/竖显式给死，别再用 L["title_y"]/L["sub_y"] 推 —— 那俩是
    # 品牌牌的坐标，拿来摆大标题必然跟副标题咬在一起（首版成片翻过车）。
    if L["kind"] == "h":
        ti_y, ti_sz = 24, 78
        s1_y, s1_sz = 114, 28
        s2_y, s2_sz = 158, 24
        card_cy, card_h, card_w = int(H * 0.60), 150, 520
        bt_y, bt_sz = H - 172, 26
    else:
        ti_y, ti_sz = 104, 92
        s1_y, s1_sz = 216, 32
        s2_y, s2_sz = 264, 28
        card_cy, card_h, card_w = int(H * 0.62), 200, 600
        bt_y, bt_sz = H - 360, 30

    sc = pop_scale(t, 0.30, 0.45)
    if sc > 0:
        def _ti(lay2):
            M.title_text(lay2, W // 2, ti_y, "恭喜通关！",
                         max(12, int(ti_sz * sc)), GOLD, stroke=3)
        fade_in(im, _ti, fade_alpha(t, 0.30, 0.18))

    if t >= 0.85:
        a = fade_alpha(t, 0.85, 0.30)

        def _su(lay2):
            M.subtitle_text(lay2, W // 2, s1_y, "第 7 关 · 黎明决战 · 全数击倒",
                            s1_sz, CREAM)
            M.subtitle_text(lay2, W // 2, s2_y, "★★★  通关评价：神枪手",
                            s2_sz, GOLD)
        fade_in(im, _su, a)

    # 分享卡（pop_scale 在 t==t0 整帧上恰为 0，须过门槛再算字号）
    sc = pop_scale(t, 1.60, 0.40)
    if sc > 0.02:
        cw = int(card_w * sc)
        chh = int(card_h * sc)
        cy = card_cy
        lay = Image.new("RGBA", im.size, (0, 0, 0, 0))
        ld = ImageDraw.Draw(lay)
        ld.rounded_rectangle([W // 2 - cw // 2, cy - chh // 2,
                              W // 2 + cw // 2, cy + chh // 2],
                             radius=int(chh * 0.20), fill=(48, 30, 50),
                             outline=GOLD, width=max(2, int(4 * sc)))
        # 分享图标（三圆点）
        r = int(chh * 0.11)
        ix = W // 2 - int(cw * 0.36)
        for k, dx in enumerate((-int(r * 1.7), 0, int(r * 1.7))):
            ld.ellipse([ix + dx - r, cy - r, ix + dx + r, cy + r],
                       fill=(255, 244, 221))
        M.title_text(lay, W // 2 + int(cw * 0.06), int(cy - chh * 0.32),
                     "分享给小伙伴", int(chh * 0.26), GOLD, stroke=1)
        M.subtitle_text(lay, W // 2 + int(cw * 0.06), int(cy + chh * 0.08),
                        "一起背口诀 · 一起当神枪手", int(chh * 0.16), CREAM)
        im.paste(lay, (0, 0), lay)

    if t >= 2.60:
        a = fade_alpha(t, 2.60, 0.40)
        bt_text = "微信搜一搜「乘法格斗王」· 免下载即点即玩"

        def _bt(lay2):
            # 半透明深色底条：金字直接压在仙人掌/木地板上会糊成一团
            ld2 = ImageDraw.Draw(lay2)
            bb = ld2.textbbox((0, 0), bt_text, font=M.font(bt_sz, False))
            tw = bb[2] - bb[0]
            ld2.rounded_rectangle([W // 2 - tw // 2 - 26, bt_y - 12,
                                   W // 2 + tw // 2 + 26, bt_y + bt_sz + 14],
                                  radius=16, fill=(48, 30, 50, 215),
                                  outline=GOLD_DK, width=2)
            M.subtitle_text(lay2, W // 2, bt_y, bt_text, bt_sz, GOLD)
        fade_in(im, _bt, a)

    caption_panel(im, L, "通关就分享 · 一起背口诀")


SCENE_FN = {
    "s1_home": scene_home_fixed,
    "s2_shoot": scene_shoot,
    "s3_combo": scene_combo,
    "s4_wrong": scene_wrong,
    "s5_revive": scene_revive,
    "s6_win": scene_win,
}


# --------------------------------------------------------------------------
# 音轨
# --------------------------------------------------------------------------
def _tone(freq, dur, kind="sine", decay=6.0, gain=0.5, slide=0.0):
    n = int(dur * SR)
    out = array.array("f", bytes(4 * n))
    ph = 0.0
    for i in range(n):
        t = i / SR
        f = freq + slide * t
        ph += 2 * math.pi * f / SR
        if kind == "sine":
            v = math.sin(ph)
        elif kind == "square":
            v = 1.0 if math.sin(ph) >= 0 else -1.0
        elif kind == "saw":
            v = 2.0 * ((ph / (2 * math.pi)) % 1.0) - 1.0
        else:  # triangle
            v = 2.0 * abs(2.0 * ((ph / (2 * math.pi)) % 1.0) - 1.0) - 1.0
        out[i] = v * math.exp(-t * decay) * gain
    return out


def sfx_gun(dur=0.38):
    n = int(dur * SR)
    out = array.array("f", bytes(4 * n))
    rnd = random.Random(7)
    lp = 0.0
    for i in range(n):
        t = i / SR
        x = rnd.uniform(-1.0, 1.0)
        lp += 0.35 * (x - lp)
        v = lp * math.exp(-t * 16)
        v += 0.65 * math.sin(2 * math.pi * 72 * t) * math.exp(-t * 24)
        v += 0.35 * math.sin(2 * math.pi * 180 * t) * math.exp(-t * 30)
        out[i] = v * 0.85
    return out


def sfx_ding():
    a = _tone(880, 0.95, "sine", 5.0, 0.30)
    b = _tone(1320, 0.95, "sine", 5.0, 0.22)
    n = min(len(a), len(b))
    for i in range(n):
        a[i] += b[i]
    return a


def sfx_win():
    out = array.array("f", bytes(4 * int(1.15 * SR)))
    for k, f in enumerate((523, 659, 784, 1046)):
        seg = _tone(f, 0.85, "triangle", 4.5, 0.34)
        i0 = int(k * 0.16 * SR)
        for i, v in enumerate(seg):
            j = i0 + i
            if j < len(out):
                out[j] += v
    return out


def sfx_lose():
    out = array.array("f", bytes(4 * int(1.20 * SR)))
    for k, f in enumerate((392, 349, 294, 220)):
        seg = _tone(f, 0.75, "saw", 5.0, 0.24)
        i0 = int(k * 0.20 * SR)
        for i, v in enumerate(seg):
            j = i0 + i
            if j < len(out):
                out[j] += v
    return out


def sfx_hurt():
    return _tone(240, 0.48, "saw", 7.0, 0.34, slide=-90.0)


SFX_BANK = {
    "gun": sfx_gun,
    "ding": sfx_ding,
    "win": sfx_win,
    "lose": sfx_lose,
    "hurt": sfx_hurt,
}


def build_sfx_wav(path):
    n = int(TOTAL * SR)
    buf = array.array("f", bytes(4 * n))
    for at, kind in SFX_CUES:
        seg = SFX_BANK[kind]()
        i0 = int(at * SR)
        for i, v in enumerate(seg):
            j = i0 + i
            if 0 <= j < n:
                buf[j] += v
    # 软限幅
    for i in range(n):
        v = buf[i]
        if v > 0.95:
            v = 0.95
        elif v < -0.95:
            v = -0.95
        buf[i] = v
    pcm = array.array("h", bytes(4 * n))
    for i in range(n):
        s = int(buf[i] * 32000)
        pcm[i * 2] = s
        pcm[i * 2 + 1] = s
    with open(path, "wb") as f:
        import wave
        w = wave.open(f, "wb")
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(pcm.tobytes())
        w.close()


# --------------------------------------------------------------------------
# 渲染
# --------------------------------------------------------------------------
def render(kind):
    L = layout(kind)
    W, H = L["W"], L["H"]
    out_path = os.path.join(OUT_V, "promo_video_%s.mp4" % (
        "横版_1280x720" if kind == "h" else "竖版_750x1334"))
    os.makedirs(OUT_V, exist_ok=True)

    tmp = tempfile.mkdtemp(prefix="promo507_")
    try:
        sfx_wav = os.path.join(tmp, "sfx.wav")
        build_sfx_wav(sfx_wav)

        log_path = os.path.join(tmp, "ffmpeg.log")
        cmd = [
            "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
            "-f", "rawvideo", "-pix_fmt", "rgb24",
            "-s", "%dx%d" % (W, H), "-r", str(FPS), "-i", "-",
            "-i", sfx_wav,
            "-i", KOU_JUE,
            "-filter_complex",
            "[1:a]aformat=sample_rates=44100:channel_layouts=stereo,volume=1.0[s];"
            "[2:a]aformat=sample_rates=44100:channel_layouts=stereo,"
            "adelay=delays=%d:all=1[k];"
            "[s][k]amix=inputs=2:duration=first:normalize=0[a]" % int(KOU_AT * 1000),
            "-map", "0:v", "-map", "[a]",
            "-c:v", "libx264", "-preset", "medium", "-crf", "21",
            "-pix_fmt", "yuv420p", "-profile:v", "high",
            "-c:a", "aac", "-b:a", "128k",
            "-movflags", "+faststart",
            "-shortest",
            out_path,
        ]
        with open(log_path, "w", encoding="utf-8", errors="replace") as logf:
            proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stderr=logf)
            n_frames = int(round(TOTAL * FPS))
            for i in range(n_frames):
                t = i / FPS
                name, ts, _ = scene_at(t)
                im = Image.new("RGB", (W, H), (0, 0, 0))
                im._t_now = ts
                SCENE_FN[name](im, L, ts, TOTAL)
                proc.stdin.write(im.tobytes())
                if i % 100 == 0:
                    print("  [%s] %d/%d" % (kind, i, n_frames), flush=True)
            proc.stdin.close()
            rc = proc.wait()
        if rc != 0:
            with open(log_path, encoding="utf-8", errors="replace") as f:
                print(f.read())
            raise RuntimeError("ffmpeg failed rc=%d" % rc)
        print("OK %s -> %s (%.1f MB)" % (kind, out_path,
                                         os.path.getsize(out_path) / 1048576.0))
        return out_path
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def main():
    which = sys.argv[1] if len(sys.argv) > 1 else "both"
    paths = []
    if which in ("h", "both", "横", "横版"):
        paths.append(render("h"))
    if which in ("v", "both", "竖", "竖版"):
        paths.append(render("v"))
    print("ALL DONE")
    for p in paths:
        print("  " + p)


if __name__ == "__main__":
    main()

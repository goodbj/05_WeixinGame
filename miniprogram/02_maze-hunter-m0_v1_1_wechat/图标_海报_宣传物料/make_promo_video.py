# -*- coding: utf-8 -*-
"""蛟龙大战 · 推广视频生成器（05_01 工位，微信后台「推广视频/游戏宣传视频」位）

产出（22.4s，H.264 + AAC，faststart，≤30MB）：
  图标_海报_宣传物料/推广视频/蛟龙大战-推广视频-横版-1280x720.mp4
  图标_海报_宣传物料/推广视频/蛟龙大战-推广视频-竖版-750x1334.mp4

画面：霓虹深海风（色板复用 make-promo-assets.py：TEAL/GOLD/CREAM/DARK），
纯 PIL 逐帧绘制 + ffmpeg rawvideo 管道编码；音效与轻量 BGM 纯 Python 合成 WAV。

分镜（秒）：
  0.0- 2.6  s1_title  片头：图标 + 「蛟龙大战」+ 副标
  2.6- 7.2  s2_eat    实机感：点哪走哪，吃星果越长越壮
  7.2-10.6  s3_hit    敌人来撞 → 掉一命（三命 x3 → x2）
 10.6-15.0  s4_fight  绕后打尾 → 爆头收命（奖一命 x2 → x3）
 15.0-18.6  s5_level  过关：第 1 关 → 第 2 关，迷宫变大
 18.6-22.4  s6_end    尾页：最高分/好友榜 + 三行卖点 + 微信搜「蛟龙大战」

用法：
  python make_promo_video.py            # 横竖两版都出
  python make_promo_video.py h          # 只出横版
  python make_promo_video.py v          # 只出竖版
"""
import os
import sys
import math
import random
import array
import subprocess
import tempfile
import shutil
import wave

from PIL import Image, ImageDraw, ImageFont, ImageFilter

HERE = os.path.dirname(os.path.abspath(__file__))
OUT_V = os.path.join(HERE, "推广视频")
ICON_PATH = os.path.join(HERE, "蛟龙大战图标.png")

FONT_BD = r"C:\Windows\Fonts\msyhbd.ttc"
FONT_RG = r"C:\Windows\Fonts\msyh.ttc"

TEAL = (49, 226, 200)
GOLD = (255, 213, 77)
CREAM = (226, 244, 255)
DARK = (7, 16, 28)
WHITE = (255, 255, 255)
RED = (255, 86, 106)
PINK = (255, 112, 136)
PINK_LT = (255, 196, 206)
CARD = (8, 26, 40)

FPS = 30
SR = 44100

# 分镜表（秒）
SCENES = [
    ("s1_title",  0.0,  2.6),
    ("s2_eat",    2.6,  7.2),
    ("s3_hit",    7.2, 10.6),
    ("s4_fight", 10.6, 15.0),
    ("s5_level", 15.0, 18.6),
    ("s6_end",   18.6, 22.4),
]
TOTAL = SCENES[-1][2]

# 音效落点（绝对秒）→ 类型
SFX_CUES = [
    (0.28, "ding"), (0.85, "ding"), (1.35, "ding"),
    (3.37, "eat"), (4.34, "eat"), (5.25, "eat"), (6.21, "eat"),
    (8.75, "hurt"),
    (11.45, "shot"), (11.85, "shot"), (12.25, "shot"),
    (13.25, "boom"), (13.40, "win"),
    (15.12, "ding"), (16.25, "ding"), (16.80, "ding"),
    (18.70, "ding"), (19.00, "ding"), (19.80, "ding"), (20.05, "ding"),
]

# 玩法盘面尺寸（横版 / 竖版）
PLAY = {"h": (12, 6), "v": (7, 9)}
SPACING = 0.80            # 蛇段间距（格）
SEG_SP = 0.80

# 吃星果场景：路径 / 起点距离 / 速度 / 星果所在路径距离 / 初始节数
PATH_EAT = {
    "h": [(1, 1), (7, 1), (7, 3), (3, 3), (3, 5), (10, 5)],
    "v": [(1, 1), (5, 1), (5, 4), (1, 4), (1, 7), (5, 7)],
}
EAT = {
    "h": dict(d0=2.2, speed=3.1, fruits=[4.6, 7.6, 10.4, 13.4], segs0=4),
    "v": dict(d0=2.0, speed=3.0, fruits=[4.2, 6.8, 9.6, 11.8], segs0=4),
}

# 被撞场景：玩家路径 / 敌人路径 / 碰撞时刻 / 碰撞点索引 / 速度
PATH_HIT_P = {
    "h": [(1, 3), (10, 3)],
    "v": [(1, 2), (1, 5), (4, 5)],
}
PATH_HIT_E = {
    "h": [(6, 0), (6, 3)],
    "v": [(4, 0), (4, 5)],
}
HIT = {
    "h": dict(ts_hit=1.55, p_idx=5, p_speed=1.0, e_idx=3, e_speed=1.05),
    "v": dict(ts_hit=1.55, p_idx=6, p_speed=1.4, e_idx=5, e_speed=1.30),
}

# 反击场景：闭环路径
CYCLE_FIGHT = {
    "h": [(2, 1), (9, 1), (9, 4), (2, 4), (2, 1)],
    "v": [(1, 2), (5, 2), (5, 6), (1, 6), (1, 2)],
}
FIGHT = {
    "h": dict(e0=7.5, speed=1.5, gap0=5.8, close=0.35,
              cuts=[0.85, 1.25, 1.65], headshot=2.65),
    "v": dict(e0=9.0, speed=1.5, gap0=5.8, close=0.35,
              cuts=[0.85, 1.25, 1.65], headshot=2.65),
}

# 过关场景：第 1 关小盘 / 第 2 关大盘（cols, rows, seed）
LEVEL_BOARD = {
    "h": [(5, 3, 511), (10, 6, 522)],
    "v": [(4, 4, 511), (6, 9, 522)],
}


# --------------------------------------------------------------------------
# 字体与文字
# --------------------------------------------------------------------------
_FONT_CACHE = {}
_FALLBACK = None


def font(size, bold=True):
    """msyhbd/msyh；文件缺失或加载失败回退默认字体，不崩。"""
    size = max(6, int(round(size)))
    key = (size, bool(bold))
    if key in _FONT_CACHE:
        return _FONT_CACHE[key]
    f = None
    path = FONT_BD if bold else FONT_RG
    if os.path.exists(path):
        try:
            f = ImageFont.truetype(path, size)
        except Exception:
            f = None
    if f is None:
        try:
            f = ImageFont.load_default(size)
        except Exception:
            global _FALLBACK
            if _FALLBACK is None:
                _FALLBACK = ImageFont.load_default()
            f = _FALLBACK
    _FONT_CACHE[key] = f
    return f


def _d(im):
    return ImageDraw.Draw(im, "RGBA") if im.mode == "RGB" else ImageDraw.Draw(im)


def _text(im, s, size, fill, bold, x, cy, align, stroke, stroke_fill, shadow):
    d = _d(im)
    f = font(size, bold)
    bb = d.textbbox((0, 0), s, font=f, stroke_width=stroke)
    w, h = bb[2] - bb[0], bb[3] - bb[1]
    if align == "center":
        px = x - w / 2.0 - bb[0]
    elif align == "left":
        px = x - bb[0]
    else:
        px = x - w - bb[0]
    py = cy - h / 2.0 - bb[1]
    if shadow:
        ox = max(2, int(size * 0.06))
        oy = max(3, int(size * 0.08))
        d.text((px + ox, py + oy), s, font=f, fill=(0, 0, 0, 190),
               stroke_width=stroke, stroke_fill=(0, 0, 0, 190))
    d.text((px, py), s, font=f, fill=fill, stroke_width=stroke, stroke_fill=stroke_fill)
    return w, h


def text_c(im, cx, cy, s, size, fill=GOLD, bold=True, stroke=0,
           stroke_fill=(4, 10, 22), shadow=True):
    return _text(im, s, size, fill, bold, cx, cy, "center", stroke, stroke_fill, shadow)


def text_l(im, x, cy, s, size, fill=GOLD, bold=True, stroke=0,
           stroke_fill=(4, 10, 22), shadow=True):
    return _text(im, s, size, fill, bold, x, cy, "left", stroke, stroke_fill, shadow)


def text_r(im, x, cy, s, size, fill=GOLD, bold=True, stroke=0,
           stroke_fill=(4, 10, 22), shadow=True):
    return _text(im, s, size, fill, bold, x, cy, "right", stroke, stroke_fill, shadow)


def fade_in(im, fn, alpha):
    """把 fn 画到透明层上，按 alpha 合成回来。"""
    if alpha <= 0.01:
        return
    lay = Image.new("RGBA", im.size, (0, 0, 0, 0))
    fn(lay)
    if alpha < 0.999:
        a = lay.getchannel("A").point(lambda v: int(v * alpha))
        lay.putalpha(a)
    im.paste(lay, (0, 0), lay)


def chip(im, cx, cy, s, size=26, fg=TEAL, bg=(10, 34, 48), border=TEAL,
         pad_x=24, pad_y=12):
    d = _d(im)
    f = font(size, True)
    bb = d.textbbox((0, 0), s, font=f)
    tw, th = bb[2] - bb[0], bb[3] - bb[1]
    x0, y0 = cx - tw / 2 - pad_x, cy - th / 2 - pad_y
    x1, y1 = cx + tw / 2 + pad_x, cy + th / 2 + pad_y
    d.rounded_rectangle([x0, y0, x1, y1], radius=max(6, int((y1 - y0) // 2)),
                        fill=bg, outline=border, width=2)
    text_c(im, cx, cy, s, size, fg, stroke=0, shadow=False)


# --------------------------------------------------------------------------
# 缓动 / 时间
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


# --------------------------------------------------------------------------
# 版式
# --------------------------------------------------------------------------
def layout(kind):
    if kind == "h":
        return dict(kind="h", W=1280, H=720,
                    hud=(40, 14, 1240, 86),
                    play_y0=98, play_y1=622,
                    cap_y0=638, cap_y1=706, cap_sz=30, cap_w=900)
    return dict(kind="v", W=750, H=1334,
                hud=(28, 78, 722, 166),
                play_y0=178, play_y1=1128,
                cap_y0=1160, cap_y1=1272, cap_sz=34, cap_w=660)


_BG_CACHE = {}


def backdrop(W, H, variant=0):
    """霓虹深海风底图：深蓝渐变 + 青绿/金 光晕 + 淡迷宫格纹（缓存）。"""
    key = (W, H, variant % 3)
    if key in _BG_CACHE:
        return _BG_CACHE[key].copy()
    v = variant % 3
    strip = Image.new("RGB", (1, H))
    px = strip.load()
    top, bot = (6, 14, 26), (13, 38, 56)
    for y in range(H):
        t = y / max(1, H - 1)
        px[0, y] = (int(top[0] * (1 - t) + bot[0] * t),
                    int(top[1] * (1 - t) + bot[1] * t),
                    int(top[2] * (1 - t) + bot[2] * t))
    im = strip.resize((W, H), Image.BILINEAR)
    glow = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    gd.ellipse([-int(W * .35), -int(H * .25), int(W * .55), int(H * .45)],
               fill=(30, 190, 170, 60))
    gd.ellipse([int(W * .50) + v * 16, int(H * .55), int(W * 1.35), int(H * 1.3)],
               fill=(255, 170, 60, 34))
    glow = glow.filter(ImageFilter.GaussianBlur(radius=int(W * 0.06)))
    im = Image.alpha_composite(im.convert("RGBA"), glow).convert("RGB")
    d = ImageDraw.Draw(im)
    cell = max(28, int(W / 18))
    for gx in range(0, W, cell):
        d.line([(gx, 0), (gx, H)], fill=(26, 62, 82), width=1)
    for gy in range(0, H, cell):
        d.line([(0, gy), (W, gy)], fill=(26, 62, 82), width=1)
    _BG_CACHE[key] = im
    return im.copy()


def board_geo(L, cols, rows):
    W = L["W"]
    margin = 64 if L["kind"] == "h" else 26
    ay0, ay1 = L["play_y0"], L["play_y1"]
    aw = W - margin * 2
    ah = ay1 - ay0
    cell = min(aw / cols, ah / rows)
    gw, gh = cols * cell, rows * cell
    ox = (W - gw) / 2.0
    oy = ay0 + (ah - gh) / 2.0
    return dict(ox=ox, oy=oy, cell=cell, cols=cols, rows=rows,
                gw=gw, gh=gh, cx=ox + gw / 2.0, cy=oy + gh / 2.0)


def gpos(geo, gx, gy):
    return (geo["ox"] + (gx + 0.5) * geo["cell"],
            geo["oy"] + (gy + 0.5) * geo["cell"])


def expand(points):
    """把折线路径按格展开为逐格列表（每步只能横或竖走一格）。"""
    cells = [tuple(points[0])]
    for a, b in zip(points, points[1:]):
        x, y = a
        nx, ny = b
        dx = (nx > x) - (nx < x)
        dy = (ny > y) - (ny < y)
        if dx != 0 and dy != 0:
            raise ValueError("path segment not axis-aligned: %r -> %r" % (a, b))
        while (x, y) != (nx, ny):
            x += dx
            y += dy
            cells.append((x, y))
    return cells


def pos_on(path, d):
    if d <= 0:
        return (float(path[0][0]), float(path[0][1]))
    n = len(path)
    if d >= n - 1:
        dx = path[-1][0] - path[-2][0]
        dy = path[-1][1] - path[-2][1]
        ex = d - (n - 1)
        return (path[-1][0] + dx * ex, path[-1][1] + dy * ex)
    i = int(d)
    f = d - i
    a, b = path[i], path[i + 1]
    return (a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f)


def pos_on_cycle(path, d):
    n = len(path) - 1
    dd = d % n
    i = int(dd)
    f = dd - i
    a, b = path[i], path[i + 1]
    return (a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f)


def dir_at(path, d, cycle=False):
    f = pos_on_cycle if cycle else pos_on
    a = f(path, d - 0.4)
    b = f(path, d)
    dx, dy = b[0] - a[0], b[1] - a[1]
    ln = math.hypot(dx, dy) or 1.0
    return dx / ln, dy / ln


# --------------------------------------------------------------------------
# 棋盘 / 蛇 / 星果 / 特效
# --------------------------------------------------------------------------
def gen_walls(cols, rows, path_cells, seed, density=0.25):
    rnd = random.Random(seed)
    reserved = set(tuple(c) for c in path_cells)
    walls = set()
    for gy in range(rows):
        for gx in range(cols):
            if (gx, gy) in reserved:
                continue
            if rnd.random() < density:
                walls.add((gx, gy))
    return walls


def render_board_layer(geo, walls):
    cell, cols, rows = geo["cell"], geo["cols"], geo["rows"]
    gw, gh = cols * cell, rows * cell
    pad = int(cell * 0.18) + 8
    W = int(round(gw + pad * 2))
    H = int(round(gh + pad * 2))
    lay = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(lay)
    rad = max(8, int(cell * 0.22))
    d.rounded_rectangle([pad - 4, pad - 4, pad + gw + 4, pad + gh + 4], radius=rad,
                        fill=(8, 22, 38, 238), outline=(26, 104, 126, 255),
                        width=max(2, int(cell * 0.05)))
    lc = (24, 58, 80, 255)
    for i in range(1, cols):
        x = pad + i * cell
        d.line([(x, pad + 1), (x, pad + gh - 1)], fill=lc, width=1)
    for j in range(1, rows):
        y = pad + j * cell
        d.line([(pad + 1, y), (pad + gw - 1, y)], fill=lc, width=1)
    wpad = cell * 0.11
    wr = max(4, int(cell * 0.16))
    ww = max(1, int(cell * 0.05))
    for (gx, gy) in walls:
        x0 = pad + gx * cell + wpad
        y0 = pad + gy * cell + wpad
        x1 = pad + (gx + 1) * cell - wpad
        y1 = pad + (gy + 1) * cell - wpad
        d.rounded_rectangle([x0, y0, x1, y1], radius=wr,
                            fill=(13, 32, 52, 255), outline=(40, 126, 152, 255),
                            width=ww)
        hl = max(2.0, cell * 0.09)
        d.rounded_rectangle([x0 + cell * 0.15, y0 + cell * 0.10,
                             x1 - cell * 0.15, y0 + cell * 0.10 + hl],
                            radius=max(1, int(hl * 0.5)), fill=(60, 154, 178, 140))
    return lay, pad


_BOARD_CACHE = {}


def get_board(L, cols, rows, seed, path_cells=(), density=0.25):
    geo = board_geo(L, cols, rows)
    key = (L["kind"], cols, rows, seed, len(tuple(path_cells)))
    if key in _BOARD_CACHE:
        return _BOARD_CACHE[key]
    walls = gen_walls(cols, rows, path_cells, seed, density)
    layer, pad = render_board_layer(geo, walls)
    _BOARD_CACHE[key] = (geo, layer, pad)
    return geo, layer, pad


def paste_layer_center(im, layer, cx, cy, scale=1.0, alpha=1.0):
    if alpha <= 0.01 or scale <= 0.02:
        return
    lay = layer
    if abs(scale - 1.0) > 0.004:
        nw = max(2, int(layer.width * scale))
        nh = max(2, int(layer.height * scale))
        lay = layer.resize((nw, nh), Image.LANCZOS)
    if alpha < 0.999:
        a = lay.getchannel("A").point(lambda v: int(v * alpha))
        lay = lay.copy()
        lay.putalpha(a)
    im.paste(lay, (int(cx - lay.width / 2), int(cy - lay.height / 2)), lay)


def draw_eyes(d, cx, cy, r, ux, uy, angry=False):
    px, py = -uy, ux
    for side in (-1, 1):
        ex = cx + ux * r * 0.26 + px * side * r * 0.42
        ey = cy + uy * r * 0.26 + py * side * r * 0.42
        er = r * 0.32
        d.ellipse([ex - er, ey - er, ex + er, ey + er], fill=(255, 255, 255))
        pr = er * 0.50
        pex = ex + ux * er * 0.30
        pey = ey + uy * er * 0.30
        d.ellipse([pex - pr, pey - pr, pex + pr, pey + pr], fill=(12, 20, 34))
    if angry:
        for side in (-1, 1):
            x0 = cx + ux * r * 0.08 + px * side * r * 0.82
            y0 = cy + uy * r * 0.08 + py * side * r * 0.82
            x1 = cx + ux * r * 0.72 + px * side * r * 0.08
            y1 = cy + uy * r * 0.72 + py * side * r * 0.08
            d.line([(x0, y0), (x1, y1)], fill=(120, 20, 40), width=max(2, int(r * 0.18)))
            # 小角
            hx = cx - ux * r * 0.05 + px * side * r * 0.66
            hy = cy - uy * r * 0.05 + py * side * r * 0.66
            d.polygon([(hx - px * side * r * 0.10, hy - py * side * r * 0.10),
                       (hx - ux * r * 0.55 + px * side * r * 0.14, hy - uy * r * 0.55 + py * side * r * 0.14),
                       (hx + px * side * r * 0.22, hy + py * side * r * 0.22)],
                      fill=(255, 228, 170))


def _draw_snake(im, geo, path, head_d, n_seg, cycle=False, spacing=SPACING,
                body=CREAM, edge=TEAL, head_body=None, head_edge=None,
                r_head=0.44, r_body=0.36, angry=False, flash_t=-1.0):
    d = _d(im)
    cell = geo["cell"]
    head_body = head_body or body
    head_edge = head_edge or edge
    f_pos = pos_on_cycle if cycle else pos_on
    flick = (0 <= flash_t < 0.55) and (int(flash_t * 18) % 2 == 0)
    for i in range(n_seg - 1, -1, -1):
        dd = head_d - i * spacing
        if not cycle and dd < -0.05:
            continue
        p = f_pos(path, dd)
        cx, cy = gpos(geo, p[0], p[1])
        if i == 0:
            r = cell * r_head
            fill = (255, 255, 255) if flick else head_body
            outl = RED if flick else head_edge
        else:
            k = i / max(1, n_seg - 1)
            r = cell * (r_body - 0.08 * k)
            fill = (255, 255, 255) if flick else body
            outl = RED if flick else edge
        w = max(2.0, cell * 0.055)
        d.ellipse([cx - r - w, cy - r - w, cx + r + w, cy + r + w], fill=outl)
        d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=fill)
        hr = r * 0.28
        d.ellipse([cx - r * 0.42 - hr, cy - r * 0.48 - hr,
                   cx - r * 0.42 + hr, cy - r * 0.48 + hr],
                  fill=(255, 255, 255, 120))
        if i == 0:
            ux, uy = dir_at(path, dd, cycle)
            draw_eyes(d, cx, cy, r, ux, uy, angry=angry)


def draw_snake(im, geo, path, head_d, n_seg, cycle=False, spacing=SPACING,
               body=CREAM, edge=TEAL, head_body=None, head_edge=None,
               r_head=0.44, r_body=0.36, angry=False, flash_t=-1.0, alpha=1.0):
    if alpha <= 0.02:
        return
    if alpha < 0.999:
        lay = Image.new("RGBA", im.size, (0, 0, 0, 0))
        _draw_snake(lay, geo, path, head_d, n_seg, cycle=cycle, spacing=spacing,
                    body=body, edge=edge, head_body=head_body, head_edge=head_edge,
                    r_head=r_head, r_body=r_body, angry=angry, flash_t=flash_t)
        a = lay.getchannel("A").point(lambda v: int(v * alpha))
        lay.putalpha(a)
        im.paste(lay, (0, 0), lay)
    else:
        _draw_snake(im, geo, path, head_d, n_seg, cycle=cycle, spacing=spacing,
                    body=body, edge=edge, head_body=head_body, head_edge=head_edge,
                    r_head=r_head, r_body=r_body, angry=angry, flash_t=flash_t)


def star_pts(cx, cy, ro, ri, n=5, rot=-math.pi / 2):
    pts = []
    for k in range(n * 2):
        ang = rot + k * math.pi / n
        rr = ro if k % 2 == 0 else ri
        pts.append((cx + math.cos(ang) * rr, cy + math.sin(ang) * rr))
    return pts


def draw_fruit(im, cx, cy, r, pulse=0.0):
    d = _d(im)
    rr = r * (1.0 + 0.07 * pulse)
    d.ellipse([cx - rr * 2.1, cy - rr * 2.1, cx + rr * 2.1, cy + rr * 2.1],
              fill=(255, 213, 77, 24))
    d.ellipse([cx - rr * 1.5, cy - rr * 1.5, cx + rr * 1.5, cy + rr * 1.5],
              fill=(255, 213, 77, 52))
    pts = star_pts(cx, cy, rr, rr * 0.46, 5, -math.pi / 2 + pulse * 0.14)
    d.polygon(pts, fill=GOLD, outline=(255, 250, 214), width=max(2, int(rr * 0.14)))
    d.ellipse([cx - rr * 0.20, cy - rr * 0.36, cx + rr * 0.10, cy - rr * 0.06],
              fill=(255, 255, 244))


def draw_burst(im, cx, cy, t, n=12, seed=1, colors=None, speed=260.0,
               life=0.45, size=6.0, gravity=0.0):
    if t < 0 or t > life:
        return
    rnd = random.Random(seed)
    d = _d(im)
    p = t / life
    colors = colors or [GOLD, (255, 246, 200), TEAL]
    for i in range(n):
        ang = rnd.uniform(0, math.tau)
        sp = rnd.uniform(0.35, 1.0) * speed
        sz = rnd.uniform(0.5, 1.0) * size
        c = rnd.choice(colors)
        dist = sp * ease_out(p) * life
        x = cx + math.cos(ang) * dist
        y = cy + math.sin(ang) * dist + gravity * p * p
        a = int(255 * (1 - p) ** 0.9)
        d.ellipse([x - sz, y - sz, x + sz, y + sz], fill=tuple(c) + (a,))


def draw_ring(im, cx, cy, t, life=0.45, r0=10.0, r1=220.0,
              col=(255, 232, 150), w=7.0):
    if t < 0 or t > life:
        return
    p = t / life
    r = r0 + (r1 - r0) * ease_out(p)
    a = int(255 * (1 - p) ** 1.2)
    d = _d(im)
    d.ellipse([cx - r, cy - r, cx + r, cy + r], outline=tuple(col) + (a,),
              width=max(2, int(w * (1 - p) + 2)))


def draw_heart(d, cx, cy, r, fill, outline=(255, 205, 214), ow=3):
    def shapes(rr, col):
        d.ellipse([cx - rr * 1.03, cy - rr * 0.83, cx + rr * 0.07, cy + rr * 0.27], fill=col)
        d.ellipse([cx - rr * 0.07, cy - rr * 0.83, cx + rr * 1.03, cy + rr * 0.27], fill=col)
        d.polygon([(cx - rr * 0.98, cy - rr * 0.05),
                   (cx + rr * 0.98, cy - rr * 0.05),
                   (cx, cy + rr * 0.95)], fill=col)
    if ow > 0:
        shapes(r + ow, outline)
    shapes(r, fill)


def banner(im, cx, cy, s, size, fill=GOLD, stroke=4,
           stroke_fill=(6, 14, 26), scale=1.0, alpha=1.0, sub=None, sub_fill=CREAM):
    "大字 + 半透明深色底牌（避免压在棋盘/蛇上糊成一团）"
    if alpha <= 0.01 or scale <= 0.04:
        return
    lay = Image.new("RGBA", im.size, (0, 0, 0, 0))
    fs = max(10, int(size * scale))
    d = ImageDraw.Draw(lay)
    f = font(fs, True)
    bb = d.textbbox((0, 0), s, font=f, stroke_width=stroke)
    tw = bb[2] - bb[0]
    th = bb[3] - bb[1]
    sub_sz = max(10, int(size * 0.34 * scale))
    sub_th = 0
    if sub:
        fsub = font(sub_sz, True)
        sbb = d.textbbox((0, 0), sub, font=fsub)
        sub_th = sbb[3] - sbb[1]
    pad_x = int(fs * 0.48)
    pad_y = int(fs * 0.24)
    gap_s = int(fs * 0.10) if sub else 0
    total_h = pad_y * 2 + th + (gap_s + sub_th if sub else 0)
    x0 = cx - tw / 2 - pad_x
    x1 = cx + tw / 2 + pad_x
    y0 = cy - total_h / 2
    y1 = cy + total_h / 2
    d.rounded_rectangle([x0, y0, x1, y1], radius=int(min(total_h, 999) * 0.30),
                        fill=(6, 18, 32, 214), outline=(255, 213, 77, 230),
                        width=max(2, int(fs * 0.045)))
    main_cy = y0 + pad_y + th / 2.0
    text_c(lay, cx, main_cy, s, fs, fill, stroke=stroke, stroke_fill=stroke_fill)
    if sub:
        sub_cy = y0 + pad_y + th + gap_s + sub_th / 2.0
        text_c(lay, cx, sub_cy, sub, sub_sz, sub_fill, bold=True, shadow=False)
    if alpha < 0.999:
        a = lay.getchannel("A").point(lambda v: int(v * alpha))
        lay.putalpha(a)
    im.paste(lay, (0, 0), lay)


def banner_y(L):
    """横幅中心 y：贴 HUD 下沿但别咬住 HUD，也别盖住盘面中部的打斗。"""
    return L["play_y0"] + (100 if L["kind"] == "h" else 110)


def caption_panel(im, L, line1, line2=None):
    W = L["W"]
    d = _d(im)
    x0 = W // 2 - L["cap_w"] // 2
    x1 = W // 2 + L["cap_w"] // 2
    y0, y1 = L["cap_y0"], L["cap_y1"]
    d.rounded_rectangle([x0, y0, x1, y1], radius=int((y1 - y0) * 0.36),
                        fill=(8, 26, 40, 234), outline=TEAL, width=3)
    if line2:
        text_c(im, W // 2, y0 + (y1 - y0) * 0.33, line1, L["cap_sz"], GOLD, stroke=1)
        text_c(im, W // 2, y0 + (y1 - y0) * 0.73, line2,
               int(L["cap_sz"] * 0.72), CREAM, bold=False, shadow=False)
    else:
        text_c(im, W // 2, (y0 + y1) / 2.0, line1, L["cap_sz"], GOLD, stroke=1)


def draw_hud(im, L, level, lives, score, t=0.0, lost_t=-9.0, gain_t=-9.0):
    x0, y0, x1, y1 = L["hud"]
    d = _d(im)
    d.rounded_rectangle([x0, y0, x1, y1], radius=int((y1 - y0) * 0.34),
                        fill=(8, 26, 40, 238), outline=(30, 120, 142, 255), width=3)
    cy = (y0 + y1) / 2.0
    hh = y1 - y0
    if L["kind"] == "h":
        text_l(im, x0 + 34, cy, "第 %d 关" % level, 30, GOLD, stroke=1)
        text_l(im, x0 + 214, cy, "得分 %d" % score, 30, CREAM, shadow=False)
        lsz = 24
    else:
        text_l(im, x0 + 26, cy, "第 %d 关" % level, 32, GOLD, stroke=1)
        text_l(im, x0 + 194, cy, "得分 %d" % score, 32, CREAM, shadow=False)
        lsz = 26
    hr = hh * 0.23
    gap = hr * 2.05
    hx_r = x1 - 34 - hr
    text_r(im, hx_r - 2 * gap - hr * 1.75, cy, "命", lsz, TEAL, shadow=False)
    ow = max(2, hr * 0.15)
    for i in range(3):
        cx = hx_r - i * gap
        if i < lives:
            sc = 1.0
            if i == lives - 1 and 0 <= (t - gain_t) < 0.45:
                p = (t - gain_t) / 0.45
                sc = 1.0 + 0.55 * math.sin(math.pi * p)
            draw_heart(d, cx, cy, hr * sc, (255, 96, 118), outline=(255, 208, 216), ow=ow)
        elif i == lives and 0 <= (t - lost_t) < 0.55:
            p = (t - lost_t) / 0.55
            sc = 1.0 + 0.75 * p
            a = int(255 * (1 - p) ** 1.1)
            draw_heart(d, cx, cy, hr * sc, (255, 96, 118, a),
                       outline=(255, 208, 216, a), ow=ow)
        else:
            draw_heart(d, cx, cy, hr, (26, 22, 36), outline=(92, 56, 72), ow=ow)


_ICON = None


def get_icon():
    global _ICON
    if _ICON is not None:
        return _ICON
    if os.path.exists(ICON_PATH):
        try:
            _ICON = Image.open(ICON_PATH).convert("RGB")
        except Exception:
            _ICON = False
    else:
        _ICON = False
    return _ICON


def paste_icon(im, cx, cy, size, scale=1.0, alpha=1.0):
    src = get_icon()
    if not src or scale <= 0.02 or alpha <= 0.01:
        return
    s = int(size * scale)
    if s < 10:
        return
    r = min(s / src.width, s / src.height)
    nw, nh = max(1, int(src.width * r)), max(1, int(src.height * r))
    sq = Image.new("RGB", (s, s), (8, 24, 40))
    sq.paste(src.resize((nw, nh), Image.LANCZOS), ((s - nw) // 2, (s - nh) // 2))
    mask = Image.new("L", (s, s), 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, s - 1, s - 1],
                                           radius=int(s * 0.24), fill=255)
    if alpha < 0.999:
        mask = mask.point(lambda v: int(v * alpha))
    ox, oy = int(cx - s / 2), int(cy - s / 2)
    im.paste(sq, (ox, oy), mask)
    lay = Image.new("RGBA", im.size, (0, 0, 0, 0))
    ld = ImageDraw.Draw(lay)
    ld.rounded_rectangle([ox, oy, ox + s - 1, oy + s - 1], radius=int(s * 0.24),
                         outline=TEAL + (int(255 * alpha),), width=max(2, int(s * 0.035)))
    im.paste(lay, (0, 0), lay)


def draw_bullet(im, geo, path, d, r=6.0, col=GOLD, trail=4, cycle=True):
    d_ = _d(im)
    f_pos = pos_on_cycle if cycle else pos_on
    cell = geo["cell"]
    for k in range(trail, -1, -1):
        p = f_pos(path, d - k * 0.20)
        cx, cy = gpos(geo, p[0], p[1])
        rr = r * (1.0 - 0.13 * k)
        a = 255 if k == 0 else int(170 * (1.0 - k / (trail + 1.0)))
        d_.ellipse([cx - rr * 1.9, cy - rr * 1.9, cx + rr * 1.9, cy + rr * 1.9],
                   fill=tuple(col) + (int(a * 0.26),))
        d_.ellipse([cx - rr, cy - rr, cx + rr, cy + rr], fill=tuple(col) + (a,))


# --------------------------------------------------------------------------
# 分镜 1：片头
# --------------------------------------------------------------------------
def scene_s1_title(im, L, t, dur):
    W, H = L["W"], L["H"]
    kind = L["kind"]
    im.paste(backdrop(W, H, 1))

    # 背景里游过一条淡色蛟龙剪影（横版走底排，竖版走下面空场）
    cols, rows = (12, 6) if kind == "h" else (7, 9)
    deco_path = expand([(0, 5), (cols - 1, 5)] if kind == "h" else [(0, 7), (6, 7)])
    geo = board_geo(L, cols, rows)
    if kind == "h":
        deco_head = 8.0 + 0.65 * t
    else:
        deco_head = 4.2 + 0.60 * t
    draw_snake(im, geo, deco_path, deco_head, 7,
               body=(120, 230, 220), edge=(40, 150, 150),
               head_body=(140, 240, 228), head_edge=(49, 226, 200), alpha=0.26)

    if kind == "h":
        ic_cy, ic_sz = 176, 148
        ti_y, ti_sz = 318, 120
        su_y, su_sz = 428, 38
        ch_y, ch_sz = 514, 27
        bt_y, bt_sz = 640, 24
    else:
        ic_cy, ic_sz = 400, 256
        ti_y, ti_sz = 628, 132
        su_y, su_sz = 756, 42
        ch_y, ch_sz = 852, 29
        bt_y, bt_sz = 1140, 28

    sc = pop_scale(t, 0.02, 0.40)
    if sc > 0:
        paste_icon(im, W // 2, ic_cy, ic_sz, sc, alpha=fade_alpha(t, 0.02, 0.18))

    sc = pop_scale(t, 0.22, 0.42)
    if sc > 0:
        def _ti(lay):
            text_c(lay, W // 2, ti_y, "蛟龙大战", max(12, int(ti_sz * sc)),
                   GOLD, stroke=max(3, ti_sz // 28), stroke_fill=(60, 34, 6))
        fade_in(im, _ti, fade_alpha(t, 0.22, 0.16))

    a = fade_alpha(t, 0.62, 0.32)
    if a > 0:
        def _su(lay):
            text_c(lay, W // 2, su_y, "一碰就懂的贪吃蛇进化版", su_sz, CREAM, stroke=1)
        fade_in(im, _su, a)

    a = fade_alpha(t, 0.95, 0.32)
    if a > 0:
        def _ch(lay):
            chip(lay, W // 2, ch_y, "吃星果 · 绕后打尾 · 爆头收命", ch_sz,
                 fg=TEAL, bg=(10, 34, 48), border=TEAL,
                 pad_x=int(ch_sz * 0.9), pad_y=int(ch_sz * 0.5))
        fade_in(im, _ch, a)

    a = fade_alpha(t, 1.30, 0.32)
    if a > 0:
        def _bt(lay):
            text_c(lay, W // 2, bt_y, "微信小游戏 · 免下载即点即玩", bt_sz, (150, 205, 228),
                   bold=False, shadow=False)
        fade_in(im, _bt, a)


# --------------------------------------------------------------------------
# 分镜 2：吃星果越长越壮
# --------------------------------------------------------------------------
def scene_s2_eat(im, L, t, dur):
    W, H = L["W"], L["H"]
    kind = L["kind"]
    im.paste(backdrop(W, H, 2))
    cols, rows = PLAY[kind]
    path = expand(PATH_EAT[kind])
    cfg = EAT[kind]
    geo, layer, pad = get_board(L, cols, rows, 101, path)
    im.paste(layer, (int(geo["ox"] - pad), int(geo["oy"] - pad)), layer)

    speed, d0 = cfg["speed"], cfg["d0"]
    fruits = cfg["fruits"]
    head_d = d0 + speed * t
    eaten = sum(1 for fd in fruits if head_d >= fd)
    n_seg = cfg["segs0"] + eaten
    cell = geo["cell"]

    draw_snake(im, geo, path, head_d, n_seg, body=CREAM, edge=TEAL,
               head_body=(255, 255, 255), head_edge=TEAL)

    # 吃掉后的爆星与 +1（+1 压在蛇上面，别被蛇身挡住）
    for i, fd in enumerate(fruits):
        fx, fy = pos_on(path, fd)
        cx, cy = gpos(geo, fx, fy)
        te = (fd - d0) / speed
        if t < te:
            draw_fruit(im, cx, cy, cell * 0.33, math.sin(t * 5.0 + i * 1.7))
        else:
            dt = t - te
            draw_burst(im, cx, cy, dt, n=14, seed=7 + i,
                       colors=[GOLD, (255, 248, 204), TEAL],
                       speed=cell * 2.3, life=0.40, size=cell * 0.07)
            if dt < 0.75:
                p = dt / 0.75
                lay = Image.new("RGBA", im.size, (0, 0, 0, 0))
                text_c(lay, cx, cy - cell * (0.55 + 0.85 * ease_out(p)), "+1",
                       int(cell * (0.50 + 0.10 * (1 - p))), GOLD, stroke=2, shadow=False)
                a = lay.getchannel("A").point(lambda v: int(v * (1 - p) ** 1.3))
                lay.putalpha(a)
                im.paste(lay, (0, 0), lay)

    draw_hud(im, L, 1, 3, eaten * 10, t)
    caption_panel(im, L, "点哪走哪 · 吃星果越长越壮")


# --------------------------------------------------------------------------
# 分镜 3：被撞掉命
# --------------------------------------------------------------------------
def scene_s3_hit(im, L, t, dur):
    W, H = L["W"], L["H"]
    kind = L["kind"]
    im.paste(backdrop(W, H, 3))
    cols, rows = PLAY[kind]
    p_path = expand(PATH_HIT_P[kind])
    e_path = expand(PATH_HIT_E[kind])
    cfg = HIT[kind]
    ts_hit = cfg["ts_hit"]
    geo, layer, pad = get_board(L, cols, rows, 303, list(p_path) + list(e_path))
    cell = geo["cell"]

    since = t - ts_hit
    dx = dy = 0.0
    if 0 <= since < 0.45:
        amp = 9.0 * (1.0 - since / 0.45)
        dx = math.sin(since * 78.0) * amp
        dy = math.cos(since * 63.0) * amp
    im.paste(layer, (int(geo["ox"] - pad + dx), int(geo["oy"] - pad + dy)), layer)

    if t < ts_hit:
        p_d = cfg["p_idx"] + (t - ts_hit) * cfg["p_speed"]
        e_d = cfg["e_idx"] + (t - ts_hit) * cfg["e_speed"]
    else:
        p_d = cfg["p_idx"] - min(0.35, since * 0.5)      # 被撞得往回弹一点
        e_d = max(0.0, cfg["e_idx"] - since * 0.9)       # 得手后退回去
        if e_d < 0.0:
            e_d = 0.0

    # 敌人先画，玩家压上面
    draw_snake(im, geo, e_path, e_d, 6, body=PINK, edge=(255, 190, 204),
               head_body=(255, 132, 152), head_edge=(255, 214, 222), angry=True)
    draw_snake(im, geo, p_path, p_d, 5, body=CREAM, edge=TEAL,
               head_body=(255, 255, 255), head_edge=TEAL,
               flash_t=since if since >= 0 else -1.0)

    # 碰撞点
    hit_pt = pos_on(p_path, cfg["p_idx"])
    hx, hy = gpos(geo, hit_pt[0], hit_pt[1])
    if since >= 0:
        draw_ring(im, hx, hy, since, life=0.42, r0=cell * 0.25, r1=cell * 1.8,
                  col=(255, 120, 140), w=cell * 0.09)
        draw_burst(im, hx, hy, since, n=16, seed=33,
                   colors=[RED, (255, 200, 200), (255, 255, 255)],
                   speed=cell * 2.4, life=0.42, size=cell * 0.075)

    # 全屏红闪
    if 0 <= since < 0.5:
        a = int(120 * (1.0 - since / 0.5) ** 1.5)
        if a > 0:
            lay = Image.new("RGBA", im.size, (255, 40, 60, a))
            im.paste(lay, (0, 0), lay)

    # 撞上了 横幅
    if since >= 0:
        sc = pop_scale(since, 0.0, 0.32)
        yb = banner_y(L)
        banner(im, W // 2, yb, "撞上了！", 64 if kind == "h" else 82,
               fill=RED, stroke=4, scale=sc,
               alpha=1.0 if since < 1.15 else max(0.0, 1.0 - (since - 1.15) / 0.3),
               sub="命 -1 · 三条命还能接着闯")

    draw_hud(im, L, 1, 3 if t < ts_hit else 2, 40, t,
             lost_t=ts_hit if since >= 0 else -9.0)
    caption_panel(im, L, "三命护体 · 撞一次掉一命")


# --------------------------------------------------------------------------
# 分镜 4：绕后打尾 → 爆头收命
# --------------------------------------------------------------------------
def scene_s4_fight(im, L, t, dur):
    W, H = L["W"], L["H"]
    kind = L["kind"]
    im.paste(backdrop(W, H, 4))
    cols, rows = PLAY[kind]
    cyc = expand(CYCLE_FIGHT[kind])
    cfg = FIGHT[kind]
    geo, layer, pad = get_board(L, cols, rows, 404, cyc)
    im.paste(layer, (int(geo["ox"] - pad), int(geo["oy"] - pad)), layer)
    cell = geo["cell"]
    SP = SEG_SP
    cuts = cfg["cuts"]
    ts_hs = cfg["headshot"]

    def e_head(tt):
        return cfg["e0"] + cfg["speed"] * tt

    def p_head(tt):
        return e_head(tt) - (cfg["gap0"] - cfg["close"] * tt)

    p_d = p_head(t)
    e_d = e_head(t)
    n_en = 7
    for c in cuts:
        if t >= c:
            n_en -= 1
    dead = t >= ts_hs

    # 子弹：打尾 3 发 + 爆头 1 发
    shots = []
    for k, c in enumerate(cuts):
        n_before = 7 - k
        d_to = e_head(c) - (n_before - 1) * SP
        d_from = p_head(c - 0.34)
        shots.append((c - 0.34, c, d_from, d_to, cell * 0.085, GOLD))
    d_hs_from = p_head(ts_hs - 0.42)
    shots.append((ts_hs - 0.42, ts_hs, d_hs_from, e_head(ts_hs), cell * 0.115, (255, 246, 190)))

    for (tf, tt, d_from, d_to, rr, col) in shots:
        if tf <= t <= tt:
            p = (t - tf) / max(1e-3, (tt - tf))
            d_now = d_from + (d_to - d_from) * p
            draw_bullet(im, geo, cyc, d_now, r=rr, col=col, trail=4, cycle=True)

    # 敌人龙
    if not dead:
        draw_snake(im, geo, cyc, e_d, n_en, cycle=True, spacing=SP,
                   body=PINK, edge=(255, 190, 204),
                   head_body=(255, 132, 152), head_edge=(255, 214, 222), angry=True)
    # 玩家小蛟龙
    draw_snake(im, geo, cyc, p_d, 5, cycle=True, spacing=SP,
               body=CREAM, edge=TEAL, head_body=(255, 255, 255), head_edge=TEAL)

    # 打尾爆点
    for k, c in enumerate(cuts):
        dt = t - c
        if 0 <= dt <= 0.42:
            n_before = 7 - k
            d_tail = e_head(c) - (n_before - 1) * SP
            tx, ty = pos_on_cycle(cyc, d_tail)
            qx, qy = gpos(geo, tx, ty)
            draw_burst(im, qx, qy, dt, n=12, seed=60 + k,
                       colors=[PINK, PINK_LT, GOLD, (255, 255, 255)],
                       speed=cell * 2.2, life=0.40, size=cell * 0.07)
            draw_ring(im, qx, qy, dt, life=0.32, r0=cell * 0.18, r1=cell * 1.0,
                      col=(255, 220, 150), w=cell * 0.06)

    # 爆头
    if t >= ts_hs:
        dt = t - ts_hs
        hx_g, hy_g = pos_on_cycle(cyc, e_head(ts_hs))
        hx, hy = gpos(geo, hx_g, hy_g)
        draw_ring(im, hx, hy, dt, life=0.5, r0=cell * 0.3, r1=cell * 3.2,
                  col=(255, 240, 170), w=cell * 0.14)
        draw_ring(im, hx, hy, dt - 0.06, life=0.5, r0=cell * 0.2, r1=cell * 2.3,
                  col=(255, 160, 170), w=cell * 0.10)
        draw_burst(im, hx, hy, dt, n=22, seed=99,
                   colors=[GOLD, (255, 250, 210), (255, 255, 255), TEAL],
                   speed=cell * 3.4, life=0.55, size=cell * 0.09)
        # 敌人各节炸开
        for i in range(n_en):
            dseg = e_head(ts_hs) - i * SP
            sx, sy = pos_on_cycle(cyc, dseg)
            px, py = gpos(geo, sx, sy)
            draw_burst(im, px, py, dt - i * 0.025, n=10, seed=110 + i,
                       colors=[PINK, (255, 200, 205), (255, 255, 255)],
                       speed=cell * 2.6, life=0.50, size=cell * 0.08)

        sc = pop_scale(dt, 0.0, 0.32)
        yb = banner_y(L)
        banner(im, W // 2, yb, "爆头！", 66 if kind == "h" else 86,
               fill=GOLD, stroke=4, scale=sc,
               alpha=1.0 if dt < 1.35 else max(0.0, 1.0 - (dt - 1.35) / 0.3),
               sub="+1 命 · 绕后打尾就是门道")

    lives = 3 if t >= ts_hs + 0.10 else 2
    score = 90 if t >= ts_hs else 40
    draw_hud(im, L, 1, lives, score, t, gain_t=ts_hs + 0.10)
    caption_panel(im, L, "绕后打尾 · 爆头收命",
                  "削尾巴 · 打龙头 · 奖一命" if kind == "v" else None)


# --------------------------------------------------------------------------
# 分镜 5：过关，迷宫变大
# --------------------------------------------------------------------------
def scene_s5_level(im, L, t, dur):
    W, H = L["W"], L["H"]
    kind = L["kind"]
    im.paste(backdrop(W, H, 5))
    cx = W / 2.0
    cy = (L["play_y0"] + L["play_y1"]) / 2.0

    c1, r1, s1 = LEVEL_BOARD[kind][0]
    c2, r2, s2 = LEVEL_BOARD[kind][1]
    g1, l1, _ = get_board(L, c1, r1, s1)
    g2, l2, _ = get_board(L, c2, r2, s2)

    T_A = 1.15      # 第 1 关盘开始退场
    T_B = 1.65      # 第 2 关盘完全进场

    if t < T_A:
        paste_layer_center(im, l1, g1["cx"], g1["cy"], 1.0, 1.0)
    elif t < T_B:
        p = (t - T_A) / (T_B - T_A)
        pe = ease_out(p)
        paste_layer_center(im, l1, cx, cy, 1.0 - 0.42 * pe, 1.0 - pe)
        paste_layer_center(im, l2, cx, cy, 0.58 + 0.42 * pe, pe)
    else:
        paste_layer_center(im, l2, g2["cx"], g2["cy"], 1.0, 1.0)

    # 第 1 关：过关横幅
    yb = banner_y(L)
    if 0.12 <= t < 1.55:
        sc = pop_scale(t, 0.12, 0.34)
        al = 1.0 if t < 1.25 else max(0.0, 1.0 - (t - 1.25) / 0.30)
        banner(im, cx, yb, "过关！", 70 if kind == "h" else 88,
               fill=GOLD, stroke=4, scale=sc, alpha=al,
               sub="第 1 关 清空 · 下一关更大")

    # 第 2 关：大盘提示
    if t >= T_B + 0.15:
        dt = t - (T_B + 0.15)
        sc = pop_scale(dt, 0.0, 0.34)
        banner(im, cx, yb, "第 2 关", 66 if kind == "h" else 84,
               fill=TEAL, stroke=4, scale=sc, sub="迷宫更大 · 更有挑战")

    level = 1 if t < 1.42 else 2
    lives = 3
    score = 90
    draw_hud(im, L, level, lives, score, t)
    caption_panel(im, L, "一关更比一关大 · 越闯越上头")


# --------------------------------------------------------------------------
# 分镜 6：尾页
# --------------------------------------------------------------------------
def scene_s6_end(im, L, t, dur):
    W, H = L["W"], L["H"]
    kind = L["kind"]
    im.paste(backdrop(W, H, 6))

    if kind == "h":
        ti_y, ti_sz = 64, 84
        su_y, su_sz = 134, 28
        card = (70, 182, 590, 512)
        feat_x, feat_y0, feat_dy, feat_sz = 650, 232, 88, 30
        sm_y, sm_sz = 566, 26
        cta_y, cta_sz = 650, 36
    else:
        ti_y, ti_sz = 148, 100
        su_y, su_sz = 244, 34
        card = (60, 316, 690, 636)
        feat_x, feat_y0, feat_dy, feat_sz = 120, 742, 98, 34
        sm_y, sm_sz = 1030, 28
        cta_y, cta_sz = 1150, 38

    # 标题
    sc = pop_scale(t, 0.05, 0.42)
    if sc > 0:
        def _ti(lay):
            text_c(lay, W // 2, ti_y, "蛟龙大战", max(12, int(ti_sz * sc)),
                   GOLD, stroke=max(3, ti_sz // 26), stroke_fill=(60, 34, 6))
        fade_in(im, _ti, fade_alpha(t, 0.05, 0.16))

    a = fade_alpha(t, 0.28, 0.30)
    if a > 0:
        def _su(lay):
            text_c(lay, W // 2, su_y, "一碰就懂的贪吃蛇进化版", su_sz, CREAM, stroke=1)
        fade_in(im, _su, a)

    # 最高分卡片
    sc = pop_scale(t, 0.35, 0.40)
    if sc > 0.02:
        x0, y0, x1, y1 = card
        cw, chh = x1 - x0, y1 - y0
        ccx, ccy = (x0 + x1) / 2.0, (y0 + y1) / 2.0
        lay = Image.new("RGBA", (cw, chh), (0, 0, 0, 0))
        ld = ImageDraw.Draw(lay)
        ld.rounded_rectangle([2, 2, cw - 3, chh - 3], radius=int(chh * 0.09),
                             fill=(8, 26, 40, 240), outline=TEAL, width=3)
        text_c(lay, cw / 2, chh * 0.14, "本机最高分", int(chh * 0.10), CREAM, bold=False)
        text_c(lay, cw / 2, chh * 0.42, "507", int(chh * 0.34), GOLD, stroke=3)
        text_c(lay, cw / 2, chh * 0.68, "好友榜 · 和好友比一比", int(chh * 0.092), TEAL)
        text_c(lay, cw / 2, chh * 0.86, "★ ★ ★", int(chh * 0.085), GOLD, shadow=False)
        if sc < 0.999:
            nw, nh = max(2, int(cw * sc)), max(2, int(chh * sc))
            lay = lay.resize((nw, nh), Image.LANCZOS)
        im.paste(lay, (int(ccx - lay.width / 2), int(ccy - lay.height / 2)), lay)

    # 三行卖点
    feats = [("三命制 · 撞了还能接着闯", GOLD),
             ("绕后打尾 · 爆头收命", CREAM),
             ("手机点哪走哪 · PC 键盘也能玩", CREAM)]
    for i, (txt, col) in enumerate(feats):
        a = fade_alpha(t, 0.78 + i * 0.16, 0.30)
        if a <= 0:
            continue
        fy = feat_y0 + i * feat_dy
        dx0 = -24 * (1 - ease_out(a))

        def _ft(lay, i=i, txt=txt, col=col, fy=fy, dx0=dx0):
            d = ImageDraw.Draw(lay)
            bx = feat_x + dx0
            d.ellipse([bx - 9, fy - 9, bx + 9, fy + 9], fill=(GOLD if i == 0 else TEAL))
            text_l(lay, bx + 30, fy, txt, feat_sz, col, stroke=1)
        fade_in(im, _ft, a)

    # 小字
    a = fade_alpha(t, 1.30, 0.30)
    if a > 0:
        def _sm(lay):
            text_c(lay, W // 2, sm_y, "免下载 · 好友榜 · 对局回放", sm_sz, TEAL,
                   bold=False, shadow=False)
        fade_in(im, _sm, a)

    # 行动号召按钮
    sc = pop_scale(t, 1.45, 0.38)
    if sc > 0.02:
        pulse = 1.0 + 0.045 * math.sin((t - 1.83) * 7.5) if t > 1.83 else 1.0
        cta = "微信搜「蛟龙大战」立即玩"
        fs = max(10, int(cta_sz * sc * pulse))
        f = font(fs, True)
        d0 = ImageDraw.Draw(im)
        bb = d0.textbbox((0, 0), cta, font=f)
        tw = bb[2] - bb[0]
        ph = int(fs * 2.05)
        pw = tw + int(fs * 1.5)
        lay = Image.new("RGBA", im.size, (0, 0, 0, 0))
        ld = ImageDraw.Draw(lay)
        ld.rounded_rectangle([W // 2 - pw // 2, cta_y - ph // 2,
                              W // 2 + pw // 2, cta_y + ph // 2],
                             radius=int(ph * 0.44), fill=(232, 72, 92),
                             outline=GOLD, width=max(2, int(4 * sc)))
        text_c(lay, W // 2, cta_y, cta, fs, WHITE, stroke=0, shadow=False)
        im.paste(lay, (0, 0), lay)


SCENE_FN = {
    "s1_title": scene_s1_title,
    "s2_eat": scene_s2_eat,
    "s3_hit": scene_s3_hit,
    "s4_fight": scene_s4_fight,
    "s5_level": scene_s5_level,
    "s6_end": scene_s6_end,
}


# --------------------------------------------------------------------------
# 音轨：纯 Python 合成
# --------------------------------------------------------------------------
def _tone(freq, dur, kind="sine", decay=6.0, gain=0.5, slide=0.0):
    n = int(dur * SR)
    out = array.array("f", bytes(4 * n))
    ph = 0.0
    for i in range(n):
        t = i / SR
        f = freq + slide * t
        if f < 20.0:
            f = 20.0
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


def sfx_ding():
    a = _tone(880, 0.85, "sine", 5.5, 0.26)
    b = _tone(1320, 0.85, "sine", 5.5, 0.18)
    n = min(len(a), len(b))
    for i in range(n):
        a[i] += b[i]
    return a


def sfx_eat():
    out = array.array("f", bytes(4 * int(0.30 * SR)))
    for k, f in enumerate((740.0, 1108.7)):
        seg = _tone(f, 0.18, "triangle", 11.0, 0.42)
        i0 = int(k * 0.07 * SR)
        for i, v in enumerate(seg):
            j = i0 + i
            if j < len(out):
                out[j] += v
    return out


def sfx_shot():
    a = _tone(1250.0, 0.16, "square", 20.0, 0.22, slide=-5200.0)
    b = _tone(620.0, 0.14, "sine", 16.0, 0.22, slide=-1800.0)
    n = min(len(a), len(b))
    for i in range(n):
        a[i] += b[i]
    return a


def sfx_hurt():
    n = int(0.50 * SR)
    out = array.array("f", bytes(4 * n))
    rnd = random.Random(11)
    lp = 0.0
    for i in range(n):
        t = i / SR
        x = rnd.uniform(-1.0, 1.0)
        lp += 0.25 * (x - lp)
        v = lp * math.exp(-t * 14.0) * 0.6
        v += 0.55 * math.sin(2 * math.pi * (220.0 - 260.0 * t) * t) * math.exp(-t * 4.5)
        out[i] = v * 0.75
    return out


def sfx_boom():
    n = int(0.60 * SR)
    out = array.array("f", bytes(4 * n))
    rnd = random.Random(23)
    lp = 0.0
    for i in range(n):
        t = i / SR
        x = rnd.uniform(-1.0, 1.0)
        lp += 0.18 * (x - lp)
        v = lp * math.exp(-t * 9.0) * 0.95
        v += 0.70 * math.sin(2 * math.pi * 62.0 * t) * math.exp(-t * 7.0)
        v += 0.30 * math.sin(2 * math.pi * 150.0 * t) * math.exp(-t * 14.0)
        out[i] = v * 0.9
    return out


def sfx_win():
    out = array.array("f", bytes(4 * int(1.10 * SR)))
    for k, f in enumerate((523.25, 659.25, 783.99, 1046.5)):
        seg = _tone(f, 0.80, "triangle", 4.5, 0.30)
        i0 = int(k * 0.15 * SR)
        for i, v in enumerate(seg):
            j = i0 + i
            if j < len(out):
                out[j] += v
    return out


SFX_BANK = {
    "ding": sfx_ding,
    "eat": sfx_eat,
    "shot": sfx_shot,
    "hurt": sfx_hurt,
    "boom": sfx_boom,
    "win": sfx_win,
}


def build_pad(n):
    """轻量电子 BGM 床：A 小调五声音阶分解和弦 + 低音，音量压很低。"""
    out = array.array("f", bytes(4 * n))
    scale = [220.0, 261.63, 293.66, 329.63, 392.0, 440.0, 523.25]
    pattern = [0, 2, 4, 2, 5, 4, 2, 0, 1, 3, 5, 3, 4, 2, 0, 2]
    step = 0.28
    k = 0
    t0 = 0.0
    while t0 < TOTAL - 0.05:
        f = scale[pattern[k % len(pattern)]]
        seg = _tone(f, 0.50, "triangle", 6.0, 0.075)
        i0 = int(t0 * SR)
        for i, v in enumerate(seg):
            j = i0 + i
            if j < n:
                out[j] += v
        # 每 4 步补一个低音
        if k % 4 == 0:
            bass = _tone(110.0 if (k // 4) % 2 == 0 else 98.0, 0.70, "sine", 3.2, 0.10)
            for i, v in enumerate(bass):
                j = i0 + i
                if j < n:
                    out[j] += v
        t0 += step
        k += 1
    # 首尾淡入淡出
    fi = int(0.30 * SR)
    fo = int(0.60 * SR)
    for i in range(min(fi, n)):
        out[i] *= i / fi
    for i in range(min(fo, n)):
        out[n - 1 - i] *= i / fo
    return out


def build_sfx_wav(path):
    n = int(TOTAL * SR)
    buf = build_pad(n)
    for at, kind in SFX_CUES:
        seg = SFX_BANK[kind]()
        i0 = int(at * SR)
        for i, v in enumerate(seg):
            j = i0 + i
            if 0 <= j < n:
                buf[j] += v
    for i in range(n):
        v = buf[i]
        if v > 0.94:
            v = 0.94
        elif v < -0.94:
            v = -0.94
        buf[i] = v
    pcm = array.array("h", bytes(4 * n))
    for i in range(n):
        s = int(buf[i] * 32000)
        pcm[i * 2] = s
        pcm[i * 2 + 1] = s
    with open(path, "wb") as f:
        w = wave.open(f, "wb")
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(pcm.tobytes())
        w.close()


# --------------------------------------------------------------------------
# 渲染
# --------------------------------------------------------------------------
def out_path_for(kind):
    name = ("蛟龙大战-推广视频-横版-1280x720.mp4" if kind == "h"
            else "蛟龙大战-推广视频-竖版-750x1334.mp4")
    return os.path.join(OUT_V, name)


def render(kind):
    L = layout(kind)
    W, H = L["W"], L["H"]
    os.makedirs(OUT_V, exist_ok=True)
    out_path = out_path_for(kind)

    tmp = tempfile.mkdtemp(prefix="promo_jl_")
    try:
        sfx_wav = os.path.join(tmp, "sfx.wav")
        build_sfx_wav(sfx_wav)

        log_path = os.path.join(tmp, "ffmpeg.log")
        cmd = [
            "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
            "-f", "rawvideo", "-pix_fmt", "rgb24",
            "-s", "%dx%d" % (W, H), "-r", str(FPS), "-i", "-",
            "-i", sfx_wav,
            "-map", "0:v", "-map", "1:a",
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
                SCENE_FN[name](im, L, ts, TOTAL)
                proc.stdin.write(im.tobytes())
                if i % 120 == 0:
                    print("  [%s] %d/%d" % (kind, i, n_frames), flush=True)
            proc.stdin.close()
            rc = proc.wait()
        if rc != 0:
            with open(log_path, encoding="utf-8", errors="replace") as f:
                print(f.read())
            raise RuntimeError("ffmpeg failed rc=%d" % rc)
        print("OK %s -> %s (%.2f MB)" % (kind, out_path,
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

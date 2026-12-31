# -*- coding: utf-8 -*-
"""Portal 图标生成：512x512 icon.png（扁平卡通牛仔半身 + 警长六芒星 + 暖色西部底）。
用法：python make_portal_icon.py
产物：portal/icon.png（与游戏 drawCowboy 同一套矩形部位画法，零外部素材）
"""
import os
from PIL import Image, ImageDraw

S = 512
HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, 'portal', 'icon.png')

# 与网页版 PLAYER_PALETTES[0] 一致的配色
P = { 'A': '#5b3a1e', 'B': '#3a2410', 'S': '#e6b489', 'E': '#241408', 'R': '#d63426',
      'V': '#e8a33d', 'W': '#7a4a21', 'K': '#54341a', 'Y': '#e8b830', 'P': '#4a3020', 'T': '#33200f' }

img = Image.new('RGBA', (S, S), (0, 0, 0, 0))
d = ImageDraw.Draw(img)

# 背景渐变（深棕 -> 暖橙）
stops = [(0.0, (36, 18, 10)), (0.48, (122, 61, 18)), (1.0, (232, 140, 36))]
for y in range(S):
    t = y / (S - 1)
    for i in range(len(stops) - 1):
        a, ca = stops[i]
        b, cb = stops[i + 1]
        if a <= t <= b:
            k = (t - a) / (b - a)
            c = tuple(int(ca[j] + (cb[j] - ca[j]) * k) for j in range(3))
            break
    d.line([(0, y), (S, y)], fill=c + (255,))

# 暖色光晕
glow = Image.new('RGBA', (S, S), (0, 0, 0, 0))
gd = ImageDraw.Draw(glow)
for r in range(240, 0, -8):
    a = int(70 * (1 - r / 240.0))
    gd.ellipse([256 - r, 210 - r, 256 + r, 210 + r], fill=(255, 210, 120, a))
img = Image.alpha_composite(img, glow)
d = ImageDraw.Draw(img)


def star(cx, cy, r, fill, outline=None):
    pts = []
    import math
    for i in range(12):
        rr = r if i % 2 == 0 else r * 0.52
        ang = -math.pi / 2 + i * math.pi / 6
        pts.append((cx + math.cos(ang) * rr, cy + math.sin(ang) * rr))
    d.polygon(pts, fill=fill)
    if outline:
        d.line(pts + [pts[0]], fill=outline, width=4)
    d.ellipse([cx - r * 0.28, cy - r * 0.28, cx + r * 0.28, cy + r * 0.28], fill=outline or fill)


# 背后两枚六芒星徽
star(92, 96, 56, (255, 226, 150, 150), (138, 90, 26, 220))
star(420, 96, 56, (255, 226, 150, 150), (138, 90, 26, 220))
star(256, 76, 30, '#ffe9a0', '#8a5a1a')

# 扁平卡通牛仔半身（同 drawCowboy 部位矩形，k 放大，脚底锚点画到画面外）
k = 4.2
tx, ty = 256, 784


def R(px, py, w, h, c):
    x0 = tx + px * k
    y0 = ty + py * k
    d.rectangle([x0, y0, x0 + w * k - 1, y0 + h * k - 1], fill=c)


# 躯干：衬衫 + 马甲两片
R(-22, -112, 44, 46, P['V'])
R(-22, -112, 13, 44, P['W'])
R(9, -112, 13, 44, P['W'])
# 腰带
R(-22, -70, 44, 10, P['K'])
R(-5, -70, 10, 10, P['Y'])
# 领巾
R(-14, -120, 28, 11, P['R'])
# 头
R(-14, -148, 28, 30, P['S'])
R(6, -138, 4, 4, P['E'])
# 帽子：帽檐 + 帽冠 + 帽带
R(-26, -152, 52, 7, P['A'])
R(-16, -170, 32, 20, P['A'])
R(-16, -154, 32, 5, P['B'])

# 圆角蒙版（iOS/门户通用圆角方图标）
mask = Image.new('L', (S, S), 0)
md = ImageDraw.Draw(mask)
md.rounded_rectangle([0, 0, S - 1, S - 1], radius=72, fill=255)
img.putalpha(mask)

# 细金边
d = ImageDraw.Draw(img)
d.rounded_rectangle([4, 4, S - 5, S - 5], radius=68, outline=(255, 233, 176, 230), width=6)

os.makedirs(os.path.dirname(OUT), exist_ok=True)
img.save(OUT, 'PNG', optimize=True)
print('wrote', OUT, os.path.getsize(OUT), 'bytes')

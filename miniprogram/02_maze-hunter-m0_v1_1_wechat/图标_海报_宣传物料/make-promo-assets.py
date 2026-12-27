# -*- coding: utf-8 -*-
"""蛟龙大战 · 微信运营素材生成器（650x250 通用封面 / 720x1280 竖版推广图 x3 / 1280x720 横版推广图 x3）
素材取本目录 蛟龙大战备案用图/ 真实游戏截图 + 龙头头像；输出严格按微信规格（尺寸/JPEG/大小限制）。
"""
import os
from PIL import Image, ImageDraw, ImageFont, ImageFilter

HERE = os.path.dirname(os.path.abspath(__file__))
SHOT_DIR = os.path.join(HERE, "蛟龙大战备案用图")
OUT = HERE

FONT_BD = r"C:\Windows\Fonts\msyhbd.ttc"
FONT_RG = r"C:\Windows\Fonts\msyh.ttc"

TEAL = (49, 226, 200)
GOLD = (255, 213, 77)
CREAM = (226, 244, 255)
DARK = (7, 16, 28)
WHITE = (255, 255, 255)


def font(size, bold=True):
    return ImageFont.truetype(FONT_BD if bold else FONT_RG, size)


def make_bg(w, h, seed=0):
    """深空水晶舱风：深蓝竖渐变 + 青绿光晕 + 淡迷宫格纹"""
    im = Image.new("RGB", (w, h))
    px = im.load()
    top = (6, 14, 26)
    bot = (13, 38, 56)
    for y in range(h):
        t = y / max(1, h - 1)
        c = tuple(int(top[k] * (1 - t) + bot[k] * t) for k in range(3))
        for x in range(w):
            px[x, y] = c
    # 光晕（左上青绿、右下金）
    glow = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    gd.ellipse([-int(w * .35), -int(h * .25), int(w * .55), int(h * .45)], fill=(30, 190, 170, 60))
    gd.ellipse([int(w * .5), int(h * .55), int(w * 1.35), int(h * 1.3)], fill=(255, 170, 60, 34))
    glow = glow.filter(ImageFilter.GaussianBlur(radius=int(w * .08)))
    im = Image.alpha_composite(im.convert("RGBA"), glow).convert("RGB")
    d = ImageDraw.Draw(im)
    # 淡迷宫格纹
    cell = max(28, int(w / 18))
    col = (255, 255, 255, 14) if False else (26, 62, 82)
    for gx in range(0, w, cell):
        d.line([(gx, 0), (gx, h)], fill=col, width=1)
    for gy in range(0, h, cell):
        d.line([(0, gy), (w, gy)], fill=col, width=1)
    return im


def round_mask(size, radius):
    m = Image.new("L", size, 0)
    ImageDraw.Draw(m).rounded_rectangle([0, 0, size[0] - 1, size[1] - 1], radius=radius, fill=255)
    return m


def paste_phone(im, path, box, border=TEAL, bw=4, radius=30, shadow=True):
    """把截图裁成圆角手机框贴进去，box=(x,y,w,h) 为外框，保持比例 contain"""
    x, y, w, h = box
    src = Image.open(path).convert("RGB")
    r = min(w / src.width, h / src.height)
    nw, nh = int(src.width * r), int(src.height * r)
    src = src.resize((nw, nh), Image.LANCZOS)
    ox, oy = x + (w - nw) // 2, y + (h - nh) // 2
    if shadow:
        sh = Image.new("RGBA", im.size, (0, 0, 0, 0))
        ImageDraw.Draw(sh).rounded_rectangle([ox + 6, oy + 10, ox + nw + 6, oy + nh + 10], radius=radius, fill=(0, 0, 0, 150))
        sh = sh.filter(ImageFilter.GaussianBlur(14))
        im.paste(Image.alpha_composite(im.convert("RGBA"), sh).convert("RGB"))
    im.paste(src, (ox, oy), round_mask((nw, nh), radius))
    d = ImageDraw.Draw(im)
    d.rounded_rectangle([ox, oy, ox + nw - 1, oy + nh - 1], radius=radius, outline=border, width=bw)
    return ox, oy, nw, nh


def text_c(im, cx, y, s, size, fill=GOLD, stroke=0, stroke_fill=(30, 20, 10), bold=True, shadow=True):
    d = ImageDraw.Draw(im)
    f = font(size, bold)
    bb = d.textbbox((0, 0), s, font=f)
    x = cx - (bb[2] - bb[0]) / 2 - bb[0]
    if shadow:
        d.text((x + 3, y + 4), s, font=f, fill=(0, 0, 0), stroke_width=stroke, stroke_fill=(0, 0, 0))
    d.text((x, y), s, font=f, fill=fill, stroke_width=stroke, stroke_fill=stroke_fill)


def chip(im, cx, cy, s, size=26, fg=TEAL, bg=(10, 34, 48), border=TEAL, pad=18):
    d = ImageDraw.Draw(im)
    f = font(size, True)
    bb = d.textbbox((0, 0), s, font=f)
    tw, th = bb[2] - bb[0], bb[3] - bb[1]
    x0, y0 = int(cx - tw / 2 - pad), int(cy - th / 2 - pad * 0.55)
    x1, y1 = int(cx + tw / 2 + pad), int(cy + th / 2 + pad * 0.55)
    d.rounded_rectangle([x0, y0, x1, y1], radius=(y1 - y0) // 2, fill=bg, outline=border, width=2)
    d.text((cx - tw / 2 - bb[0], cy - th / 2 - bb[1]), s, font=f, fill=fg)


def save(im, name, max_kb=200, quality=88):
    path = os.path.join(OUT, name)
    q = quality
    while q >= 35:
        im.save(path, "JPEG", quality=q, optimize=True, progressive=True)
        kb = os.path.getsize(path) / 1024
        if kb <= max_kb:
            print("OK  %-38s %4dx%-4d %6.1fKB q=%d" % (name, im.width, im.height, kb, q))
            return path
        q -= 4
    raise RuntimeError("too big: " + name)


def shot(n):
    return os.path.join(SHOT_DIR, n)


def title_block(im, cx, y, title, sub, title_size, sub_size):
    text_c(im, cx, y, title, title_size, GOLD, stroke=max(2, title_size // 24))
    text_c(im, cx, y + int(title_size * 1.25), sub, sub_size, CREAM, bold=False, shadow=False)


# ---------------- 竖版 3 张 720x1280 ----------------
def make_vertical(idx):
    W, H = 720, 1280
    if idx == 0:
        im = make_bg(W, H, 1)
        title_block(im, W // 2, 54, "蛟龙大战", "贪吃蛇进化版 · 一碰就懂", 86, 32)
        paste_phone(im, shot("战斗系统4.png"), (96, 250, 528, 900), border=TEAL, bw=4, radius=34)
        chip(im, 148, 315, "吃星果 越长越壮", 24, fg=GOLD, bg=(40, 32, 8), border=GOLD)
        chip(im, 566, 520, "绕后打尾", 24)
        chip(im, 140, 760, "爆头收命", 24, fg=(255, 150, 160), bg=(44, 14, 22), border=(255, 130, 150))
        chip(im, 575, 905, "十道迷巢", 24)
        text_c(im, W // 2, 1168, "免下载 · 微信即点即玩", 36, GOLD, stroke=1)
        text_c(im, W // 2, 1222, "好友榜 · 对局回放 · 分享复活", 22, CREAM, bold=False, shadow=False)
    elif idx == 1:
        im = make_bg(W, H, 2)
        title_block(im, W // 2, 54, "一碰就懂", "点哪走哪，不用背规则", 86, 32)
        paste_phone(im, shot("玩法01.png"), (28, 250, 320, 650), border=TEAL, bw=4, radius=28)
        paste_phone(im, shot("玩法02.png"), (372, 250, 320, 650), border=TEAL, bw=4, radius=28)
        chip(im, 188, 965, "点路线 龙头自动寻路", 24)
        chip(im, 532, 965, "吃星果 身体长一节", 24, fg=GOLD, bg=(40, 32, 8), border=GOLD)
        text_c(im, W // 2, 1058, "屏幕点一下 · 龙头自己走", 34, GOLD, stroke=1)
        text_c(im, W // 2, 1120, "支持左手 / 右手操作", 28, CREAM, bold=False, shadow=False)
        text_c(im, W // 2, 1180, "电脑端还能用键盘 WASD + 空格开火", 24, CREAM, bold=False, shadow=False)
    else:
        im = make_bg(W, H, 3)
        title_block(im, W // 2, 54, "越玩越上头", "三命护体 · 冲击最高分", 86, 32)
        paste_phone(im, shot("战斗系统4.png"), (118, 250, 484, 620), border=TEAL, bw=4, radius=32)
        paste_phone(im, shot("排行榜系统.png"), (436, 750, 250, 320), border=GOLD, bw=4, radius=24)
        chip(im, 158, 830, "本机战绩", 24, fg=GOLD, bg=(40, 32, 8), border=GOLD)
        chip(im, 158, 890, "最高分 507", 22)
        text_c(im, W // 2, 1120, "对局回放分享 · 好友榜比拼", 34, GOLD, stroke=1)
        text_c(im, W // 2, 1178, "阵亡还能分享复活，再来一局！", 26, CREAM, bold=False, shadow=False)
    save(im, "蛟龙大战-竖版推广图%d-720x1280.jpg" % (idx + 1), 200)


# ---------------- 横版 3 张 1280x720 ----------------
def left_panel(im, title, sub, bullets, btn):
    d = ImageDraw.Draw(im)
    d.rounded_rectangle((40, 56, 600, 664), radius=30, fill=(8, 26, 40), outline=TEAL, width=3)
    text_c(im, 320, 96, title, 74, GOLD, stroke=3)
    text_c(im, 320, 200, sub, 28, CREAM, bold=False, shadow=False)
    y = 280
    for i, b in enumerate(bullets):
        d.ellipse([110, y + 14, 126, y + 30], fill=GOLD if i == 0 else TEAL)
        d.text((146, y), b, font=font(28, True), fill=GOLD if i == 0 else CREAM)
        y += 62
    d.rounded_rectangle((150, 560, 490, 632), radius=20, fill=(230, 70, 90), outline=GOLD, width=3)
    text_c(im, 320, 574, btn, 34, WHITE, stroke=1, shadow=False)


def make_horizontal(idx):
    W, H = 1280, 720
    im = make_bg(W, H, 10 + idx)
    pairs = [
        ("战斗系统4.png", "玩法01.png", TEAL, TEAL),
        ("玩法01.png", "玩法02.png", TEAL, TEAL),
        ("战斗系统4.png", "游戏截图03.png", TEAL, GOLD),
    ]
    p1, p2, c1, c2 = pairs[idx]
    paste_phone(im, shot(p1), (640, 46, 300, 628), border=c1, bw=4, radius=28)
    paste_phone(im, shot(p2), (920, 86, 300, 548), border=c2, bw=4, radius=28)
    if idx == 0:
        left_panel(im, "蛟龙大战", "贪吃蛇进化版 · 一碰就懂",
                   ["吃星果越长越壮", "绕后打尾 · 爆头收命", "十道迷巢越闯越上头", "免下载 · 微信即点即玩"], "立即开玩")
    elif idx == 1:
        left_panel(im, "一碰就懂", "点哪走哪，不用背规则",
                   ["点迷宫道路格，龙头自动寻路", "吃黄色星星，身体长一节", "支持左手 / 右手操作", "电脑端键盘 WASD 也能玩"], "立即开玩")
    else:
        left_panel(im, "越玩越上头", "三命护体 · 冲击最高分",
                   ["本机战绩记录最高分", "对局回放一键分享", "好友榜比拼分数", "阵亡分享复活再来一局"], "立即开玩")
    save(im, "蛟龙大战-横版推广图%d-1280x720.jpg" % (idx + 1), 200)


if __name__ == "__main__":
    for i in range(3):
        make_vertical(i)
        make_horizontal(i)
    print("DONE ->", OUT)

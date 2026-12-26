# -*- coding: utf-8 -*-
"""乘法格斗王 宣传海报生成器（仿「愚石奇谭」布局）
- 封面横板 1280x720
- 封面竖版 720x1280
- 首页横版 1920x720（宽横幅，首页/传播位）
布局：左竖排文案（NEW 徽章 + 大标题 + 4 条绿色对勾卖点 + 角色卡），
右侧斜置实机画面。复用 make_promo_assets 的西部场景绘制函数。
"""
import os, math, random, sys
from PIL import Image, ImageDraw, ImageFont, ImageFilter

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import make_promo_assets as M

OUT_DIR = r"E:\AI\orca_workspaces\05_AI2Godot\05_WeixinGame\miniprogram\03_multiplication-king\03_乘法格斗王_物料\宣传物料"

BG_TOP = (26, 16, 30)
BG_BOT = (8, 5, 9)
GLOW = (255, 150, 60)
GOLD = M.GOLD
CREAM = M.CREAM
CHECK_BG = (34, 120, 66)
CHECK_FG = (255, 255, 255)
PARCH = (216, 188, 142)
PARCH_DK = (110, 76, 40)

# 警长配色（第三张角色卡专用，跟小牛仔区分开）
SHERIFF = dict(hat=(60, 44, 24), hatband=(40, 28, 14), skin=(242, 201, 164),
               eye=(36, 20, 8), scarf=(70, 110, 180), shirt=(90, 140, 200),
               vest=(58, 86, 130), pants=(60, 70, 90), boot=(40, 34, 30),
               belt=(84, 52, 26), buckle=(255, 204, 48), holster=(74, 44, 20))


def bg_canvas(w, h, glow_cx=0.74, glow_cy=0.5, glow_r=0.30):
    im = Image.new("RGB", (w, h), BG_BOT)
    d = ImageDraw.Draw(im)
    for y in range(h):
        t = y / (h - 1)
        c = tuple(int(BG_TOP[k] * (1 - t) + BG_BOT[k] * t) for k in range(3))
        d.line([(0, y), (w, y)], fill=c)
    glow = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    cx, cy, r = int(w * glow_cx), int(h * glow_cy), int(w * glow_r)
    for k in range(12, 0, -1):
        rr = int(r * k / 12)
        a = int(10 * (13 - k))
        gd.ellipse([cx - rr, cy - rr, cx + rr, cy + rr], fill=GLOW + (a,))
    glow = glow.filter(ImageFilter.GaussianBlur(radius=max(30, int(w * 0.05))))
    im = Image.alpha_composite(im.convert("RGBA"), glow).convert("RGB")
    d = ImageDraw.Draw(im)
    rnd = random.Random(11)
    for _ in range(int(w * h / 10000)):
        x = rnd.randint(0, w); y = rnd.randint(0, h // 2)
        s = rnd.choice([1, 1, 2])
        d.ellipse([x - s, y - s, x + s, y + s], fill=(255, 235, 200))
    vig = Image.new("L", (w, h), 0)
    vd = ImageDraw.Draw(vig)
    vd.ellipse([-w * 0.25, -h * 0.35, w * 1.25, h * 1.35], fill=255)
    vig = vig.filter(ImageFilter.GaussianBlur(radius=max(60, int(w * 0.1))))
    dark = Image.new("RGB", (w, h), (0, 0, 0))
    im = Image.composite(im, dark, vig)
    return im


def check_icon(d, x, y, size):
    d.rounded_rectangle([x, y, x + size, y + size], radius=int(size * 0.26),
                        fill=CHECK_BG, outline=(120, 220, 160), width=2)
    cx, cy = x + size / 2, y + size / 2
    p1 = (cx - size * 0.22, cy + size * 0.02)
    p2 = (cx - size * 0.05, cy + size * 0.20)
    p3 = (cx + size * 0.24, cy - size * 0.18)
    d.line([p1, p2, p3], fill=CHECK_FG, width=max(3, int(size * 0.12)), joint="curve")


def star6(d, cx, cy, r, fill, outline=None):
    pts = []
    for k in range(6):
        a = -math.pi / 2 + k * math.pi / 3
        pts.append((cx + math.cos(a) * r, cy + math.sin(a) * r))
    d.polygon([pts[0], pts[2], pts[4]], fill=fill, outline=outline)
    d.polygon([pts[1], pts[3], pts[5]], fill=fill, outline=outline)


def render_phone_screen(w, h):
    """竖版实机画面：血条 + 题目 + 三块答案 + 双牛仔对枪"""
    im = Image.new("RGB", (w, h))
    M.draw_scene(im, horizon=0.60, scale=0.72, seed=42)
    d = ImageDraw.Draw(im)
    M.draw_hp_bar(im, 8, 30, int(w * 0.40), 12, "小牛仔", 1.0, s=0.5)
    M.draw_hp_bar(im, int(w * 0.52), 30, int(w * 0.40), 12, "赏金猎人", 0.72, right=True, s=0.5)
    M.title_text(im, w // 2, 58, "7 × 8 = ?", 30, GOLD, stroke=1)
    M.draw_block(im, int(w * 0.22), 196, 60, "54", s=0.68)
    M.draw_block(im, int(w * 0.50), 184, 68, "56", highlight=True, s=0.68)
    M.draw_block(im, int(w * 0.78), 196, 60, "64", s=0.68)
    M.draw_cowboy(im, int(w * 0.22), int(h * 0.97), 0.82, M.P, shoot=True)
    M.draw_cowboy(im, int(w * 0.78), int(h * 0.97), 0.82, M.N, mirror=True)
    d.text((w // 2, 300), "点中正确答案即可拔枪射击", font=M.font(14, True),
           fill=CREAM, anchor="mm", stroke_width=2, stroke_fill=(40, 24, 16))
    return im


def make_phone_layer(sw, sh, bezel):
    pw, ph = sw + bezel * 2, sh + bezel * 2
    layer = Image.new("RGBA", (pw, ph), (0, 0, 0, 0))
    ld = ImageDraw.Draw(layer)
    ld.rounded_rectangle([0, 0, pw - 1, ph - 1], radius=34, fill=(18, 14, 22, 255),
                         outline=(212, 160, 60, 255), width=3)
    screen = render_phone_screen(sw, sh).convert("RGBA")
    mask = Image.new("L", (sw, sh), 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, sw - 1, sh - 1], radius=22, fill=255)
    layer.paste(screen, (bezel, bezel), mask)
    ld.rounded_rectangle([pw // 2 - 26, 8, pw // 2 + 26, 13], radius=3, fill=(60, 50, 60, 255))
    return layer


def draw_wanted_home(w, h):
    """游戏首页：牛皮纸通缉令 + 赏金猎人 + 六芒星"""
    im = Image.new("RGB", (w, h))
    M.draw_scene(im, horizon=0.58, scale=1.0, seed=77)
    d = ImageDraw.Draw(im)
    pw, ph = int(w * 0.74), int(h * 0.92)
    px, py = (w - pw) // 2, int(h * 0.04)
    d.rounded_rectangle([px, py, px + pw, py + ph], radius=14, fill=PARCH,
                        outline=PARCH_DK, width=7)
    d.rectangle([px + 14, py + 14, px + pw - 14, py + ph - 14], outline=(150, 110, 60), width=2)
    d.text((px + pw // 2, py + int(ph * 0.11)), "WANTED", font=M.font(int(ph * 0.13), True),
           fill=(70, 44, 20), anchor="mm")
    d.text((px + pw // 2, py + int(ph * 0.23)), "通缉 · 赏金猎人", font=M.font(int(ph * 0.052), True),
           fill=(96, 62, 30), anchor="mm")
    M.draw_cowboy(im, px + pw // 2, py + int(ph * 0.94), ph * 0.0036, M.N)
    star6(d, px + pw - int(pw * 0.12), py + ph - int(ph * 0.10), int(pw * 0.06), (200, 60, 40))
    return im


def paste_card(im, src, x, y, radius, angle=0):
    """把 src 以圆角卡片形式贴到 im 上（可旋转）"""
    w, h = src.size
    card = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    mask = Image.new("L", (w, h), 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, w - 1, h - 1], radius=radius, fill=255)
    card.paste(src.convert("RGBA"), (0, 0), mask)
    if angle:
        card = card.rotate(angle, expand=True, resample=Image.BICUBIC)
    im.alpha_composite(card, (x, y))


def make_cover_landscape():
    W, H = 1280, 720
    im = bg_canvas(W, H)
    d = ImageDraw.Draw(im)
    LX = 60
    bx, by, bw, bh = LX, 46, 74, 34
    d.rounded_rectangle([bx, by, bx + bw, by + bh], radius=8, fill=(226, 78, 30))
    d.text((bx + bw / 2, by + bh / 2), "NEW", font=M.font(20, True), fill=(255, 255, 255), anchor="mm")
    d.text((bx + bw + 12, by + bh / 2), "微信小游戏 · 免下载即点即玩", font=M.font(19, True),
           fill=(255, 214, 150), anchor="lm")
    d.text((LX - 4, 88), "乘法格斗王", font=M.font(88, True), fill=GOLD,
           stroke_width=4, stroke_fill=(48, 26, 12))
    d.text((LX + 2, 192), "M U L T I P L I C A T I O N   K I N G", font=M.font(22, True),
           fill=(214, 176, 120))
    d.line([(LX, 232), (LX + 470, 232)], fill=(150, 110, 60), width=2)
    bullets = ["答对立刻开枪，答错童声背口诀", "七关递进，从清晨打到黎明决战",
               "三分钟一局，碎片时间随时开打", "免下载免安装，微信里即点即玩"]
    for i, t in enumerate(bullets):
        y = 258 + i * 58
        check_icon(d, LX, y, 30)
        d.text((LX + 44, y + 15), t, font=M.font(25, True), fill=(255, 246, 228), anchor="lm")
    cards = [("小牛仔 · 你", M.P, False), ("赏金猎人", M.N, True), ("神枪警长", SHERIFF, False)]
    cw, ch, gap = 150, 112, 16
    cy0 = 528
    for i, (name, pal, mirror) in enumerate(cards):
        cx = LX + i * (cw + gap)
        d.rounded_rectangle([cx, cy0, cx + cw, cy0 + ch], radius=12,
                            fill=(38, 24, 20), outline=(150, 110, 60), width=2)
        d.rounded_rectangle([cx + 2, cy0 + ch - 26, cx + cw - 2, cy0 + ch - 2], radius=8,
                            fill=(150, 108, 66))
        M.draw_cowboy(im, cx + cw // 2, cy0 + ch - 22, 0.52, pal, mirror=mirror, shoot=(i == 0))
        d.rounded_rectangle([cx, cy0 + ch + 4, cx + cw, cy0 + ch + 30], radius=8,
                            fill=(24, 15, 12), outline=(120, 88, 48), width=1)
        d.text((cx + cw / 2, cy0 + ch + 17), name, font=M.font(17, True),
               fill=(255, 224, 170), anchor="mm")
    sw, sh, bezel = 300, 540, 15
    phone = make_phone_layer(sw, sh, bezel).rotate(-10, expand=True, resample=Image.BICUBIC)
    px = int(W * 0.735 - phone.width / 2)
    py = int(H * 0.50 - phone.height / 2)
    im = im.convert("RGBA")
    im.alpha_composite(phone, (px, py))
    im = im.convert("RGB")
    d = ImageDraw.Draw(im)
    for (sx, sy, r) in [(int(W * 0.60), 120, 10), (int(W * 0.90), 150, 7), (int(W * 0.62), 610, 8)]:
        pts = []
        for k in range(8):
            rr = r if k % 2 == 0 else r * 0.38
            a = k * math.pi / 4
            pts.append((sx + math.cos(a) * rr, sy + math.sin(a) * rr))
        d.polygon(pts, fill=(255, 220, 140))
    im.save(os.path.join(OUT_DIR, "封面横板.png"), "PNG")
    print("OK 封面横板.png", im.size)


def make_cover_vertical():
    W, H = 720, 1280
    im = bg_canvas(W, H, glow_cx=0.5, glow_cy=0.46, glow_r=0.42)
    d = ImageDraw.Draw(im)
    LX = 50
    bx, by, bw, bh = LX, 44, 74, 36
    d.rounded_rectangle([bx, by, bx + bw, by + bh], radius=8, fill=(226, 78, 30))
    d.text((bx + bw / 2, by + bh / 2), "NEW", font=M.font(21, True), fill=(255, 255, 255), anchor="mm")
    d.text((bx + bw + 12, by + bh / 2), "微信小游戏 · 免下载即点即玩", font=M.font(19, True),
           fill=(255, 214, 150), anchor="lm")
    d.text((LX - 4, 96), "乘法格斗王", font=M.font(92, True), fill=GOLD,
           stroke_width=4, stroke_fill=(48, 26, 12))
    d.text((LX + 2, 208), "M U L T I P L I C A T I O N   K I N G", font=M.font(21, True),
           fill=(214, 176, 120))
    d.line([(LX, 248), (W - LX, 248)], fill=(150, 110, 60), width=2)
    bullets = ["答对立刻开枪，答错童声背口诀", "七关递进，从清晨打到黎明决战",
               "三分钟一局，碎片时间随时开打", "免下载免安装，微信里即点即玩"]
    for i, t in enumerate(bullets):
        y = 276 + i * 62
        check_icon(d, LX, y, 32)
        d.text((LX + 46, y + 16), t, font=M.font(26, True), fill=(255, 246, 228), anchor="lm")
    # 手机实机画面（居中）
    sw, sh, bezel = 260, 468, 13
    phone = make_phone_layer(sw, sh, bezel).rotate(-8, expand=True, resample=Image.BICUBIC)
    px = int(W / 2 - phone.width / 2)
    py = 540
    im = im.convert("RGBA")
    im.alpha_composite(phone, (px, py))
    im = im.convert("RGB")
    d = ImageDraw.Draw(im)
    # 底部 3 张角色卡
    cards = [("小牛仔 · 你", M.P, False), ("赏金猎人", M.N, True), ("神枪警长", SHERIFF, False)]
    cw, ch, gap = 200, 108, 20
    cy0 = 1080
    x0 = (W - (3 * cw + 2 * gap)) // 2
    for i, (name, pal, mirror) in enumerate(cards):
        cx = x0 + i * (cw + gap)
        d.rounded_rectangle([cx, cy0, cx + cw, cy0 + ch], radius=12,
                            fill=(38, 24, 20), outline=(150, 110, 60), width=2)
        d.rounded_rectangle([cx + 2, cy0 + ch - 26, cx + cw - 2, cy0 + ch - 2], radius=8,
                            fill=(150, 108, 66))
        M.draw_cowboy(im, cx + cw // 2, cy0 + ch - 22, 0.5, pal, mirror=mirror, shoot=(i == 0))
        d.rounded_rectangle([cx, cy0 + ch + 4, cx + cw, cy0 + ch + 30], radius=8,
                            fill=(24, 15, 12), outline=(120, 88, 48), width=1)
        d.text((cx + cw / 2, cy0 + ch + 17), name, font=M.font(18, True),
               fill=(255, 224, 170), anchor="mm")
    im.save(os.path.join(OUT_DIR, "封面竖版.png"), "PNG")
    print("OK 封面竖版.png", im.size)


def make_home_banner():
    W, H = 1920, 720
    im = bg_canvas(W, H, glow_cx=0.72, glow_cy=0.5, glow_r=0.26)
    d = ImageDraw.Draw(im)
    LX = 80
    bx, by, bw, bh = LX, 62, 78, 38
    d.rounded_rectangle([bx, by, bx + bw, by + bh], radius=8, fill=(226, 78, 30))
    d.text((bx + bw / 2, by + bh / 2), "NEW", font=M.font(22, True), fill=(255, 255, 255), anchor="mm")
    d.text((bx + bw + 14, by + bh / 2), "微信小游戏 · 免下载即点即玩", font=M.font(21, True),
           fill=(255, 214, 150), anchor="lm")
    d.text((LX - 4, 116), "乘法格斗王", font=M.font(104, True), fill=GOLD,
           stroke_width=5, stroke_fill=(48, 26, 12))
    d.text((LX + 2, 240), "M U L T I P L I C A T I O N   K I N G", font=M.font(24, True),
           fill=(214, 176, 120))
    d.line([(LX, 288), (LX + 560, 288)], fill=(150, 110, 60), width=2)
    bullets = ["答对立刻开枪，答错童声背口诀", "七关递进，从清晨打到黎明决战",
               "三分钟一局，碎片时间随时开打", "免下载免安装，微信里即点即玩"]
    for i, t in enumerate(bullets):
        y = 318 + i * 66
        check_icon(d, LX, y, 34)
        d.text((LX + 50, y + 17), t, font=M.font(28, True), fill=(255, 246, 228), anchor="lm")
    # CTA 按钮
    cw2, ch2 = 300, 78
    cx2, cy2 = LX, 600
    d.rounded_rectangle([cx2, cy2, cx2 + cw2, cy2 + ch2], radius=int(ch2 * 0.4),
                        fill=(230, 58, 42), outline=GOLD, width=3)
    d.text((cx2 + cw2 / 2, cy2 + ch2 / 2), "立即开战", font=M.font(38, True),
           fill=(255, 255, 255), anchor="mm")
    # 右侧首页实机画面卡片
    home = draw_wanted_home(1040, 600)
    im = im.convert("RGBA")
    paste_card(im, home, 800, 60, radius=26, angle=-3)
    im = im.convert("RGB")
    im.save(os.path.join(OUT_DIR, "首页横版.png"), "PNG")
    print("OK 首页横版.png", im.size)


if __name__ == "__main__":
    make_cover_landscape()
    make_cover_vertical()
    make_home_banner()

# -*- coding: utf-8 -*-
"""蛟龙大战 · 微信分享图生成器（Issue #2）

产出（落包内 assets/，project.config.json 未排除 assets）：
  assets/share-friend-600x480.jpg    转发给朋友 5:4 卡面（wx.onShareAppMessage.imageUrl）
  assets/share-timeline-500x500.jpg  朋友圈 1:1 卡面（wx.onShareTimeline.imageUrl）

素材来源（只读）：图标_海报_宣传物料/ 下现成头像与真机截图。
跑法：python tools/make-share-images.py
"""
import os
import random
from PIL import Image, ImageDraw, ImageFont, ImageFilter

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MAT = os.path.join(ROOT, '图标_海报_宣传物料')
OUT = os.path.join(ROOT, 'assets')
AVATAR = os.path.join(MAT, '蛟龙大战-小程序头像-512.png')
SHOT_PLAY = os.path.join(MAT, '蛟龙大战备案用图', '游戏截图04.png')
SHOT_BOARD = os.path.join(MAT, '蛟龙大战备案用图', '战斗系统4.png')

FONT_BD = r'C:\Windows\Fonts\msyhbd.ttc'
FONT_RG = r'C:\Windows\Fonts\msyh.ttc'

# 品牌色（取自游戏截图采样）
BG_TOP = (4, 17, 37)
BG_BOT = (11, 45, 70)
CYAN = (152, 248, 224)      # 标题青
TEAL = (48, 208, 192)       # 强调青绿
GOLD = (254, 204, 116)      # 得分金
CORAL = (254, 182, 185)     # 小龙粉
TEXT = (216, 236, 245)
MUTED = (150, 190, 210)
DARK = (3, 12, 26)


def font(size, bold=True):
    return ImageFont.truetype(FONT_BD if bold else FONT_RG, size)


def bg_gradient(w, h):
    """深空蓝渐变 + 淡迷宫砖纹 + 星点。"""
    im = Image.new('RGB', (w, h), BG_TOP)
    px = im.load()
    for y in range(h):
        t = y / max(1, h - 1)
        c = tuple(int(BG_TOP[i] + (BG_BOT[i] - BG_TOP[i]) * t) for i in range(3))
        for x in range(w):
            # 左上偏亮一点，做一层柔光
            d = ((x - w * 0.25) ** 2 + (y - h * 0.1) ** 2) ** 0.5 / max(w, h)
            k = max(0.0, 1 - d * 1.6) * 0.35
            px[x, y] = tuple(min(255, int(c[i] + (30, 90, 120)[i] * k)) for i in range(3))
    # 淡迷宫砖纹（右下角，低对比）
    ov = Image.new('RGBA', (w, h), (0, 0, 0, 0))
    od = ImageDraw.Draw(ov)
    cell = 34
    for gy in range(h // cell + 1):
        for gx in range(w // cell + 1):
            if (gx * 7 + gy * 13) % 5 in (0, 1):
                x0, y0 = gx * cell + 6, gy * cell + 6
                od.rounded_rectangle([x0, y0, x0 + cell - 12, y0 + cell - 12], radius=5,
                                     fill=(70, 160, 190, 14), outline=(90, 200, 220, 20), width=1)
    # 星点
    rnd = random.Random(20261227)
    for _ in range(int(w * h / 2600)):
        sx, sy = rnd.randint(0, w - 1), rnd.randint(0, h - 1)
        r = rnd.choice([1, 1, 1, 2])
        a = rnd.randint(50, 150)
        od.ellipse([sx, sy, sx + r, sy + r], fill=(200, 235, 255, a))
    im = Image.alpha_composite(im.convert('RGBA'), ov)
    return im


def circle_avatar(size, ring=5):
    """头像裁圆 + 青绿发光圆环。"""
    a = Image.open(AVATAR).convert('RGBA').resize((size, size), Image.LANCZOS)
    mask = Image.new('L', (size * 4, size * 4), 0)
    ImageDraw.Draw(mask).ellipse([0, 0, size * 4 - 1, size * 4 - 1], fill=255)
    mask = mask.resize((size, size), Image.LANCZOS)
    out = Image.new('RGBA', (size + ring * 2, size + ring * 2), (0, 0, 0, 0))
    glow = Image.new('RGBA', out.size, (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    gd.ellipse([0, 0, out.size[0] - 1, out.size[1] - 1], outline=TEAL + (220,), width=ring + 4)
    glow = glow.filter(ImageFilter.GaussianBlur(6))
    out = Image.alpha_composite(out, glow)
    d = ImageDraw.Draw(out)
    d.ellipse([0, 0, out.size[0] - 1, out.size[1] - 1], fill=(11, 45, 63, 255), outline=TEAL + (255,), width=ring)
    out.paste(a, (ring, ring), mask)
    return out


def rounded_image(path, target_w=None, target_h=None, radius=20, border=3):
    """截图缩放到目标尺寸 → 圆角 + 描边 + 外发光。"""
    im = Image.open(path).convert('RGBA')
    if target_w and target_h:
        # cover 裁切，不变形
        sc = max(target_w / im.width, target_h / im.height)
        nw, nh = int(round(im.width * sc)), int(round(im.height * sc))
        im = im.resize((nw, nh), Image.LANCZOS)
        l, t = (nw - target_w) // 2, (nh - target_h) // 2
        im = im.crop((l, t, l + target_w, t + target_h))
    elif target_h:
        sc = target_h / im.height
        im = im.resize((int(round(im.width * sc)), target_h), Image.LANCZOS)
    elif target_w:
        sc = target_w / im.width
        im = im.resize((target_w, int(round(im.height * sc))), Image.LANCZOS)
    w, h = im.size
    pad = 14
    out = Image.new('RGBA', (w + pad * 2, h + pad * 2), (0, 0, 0, 0))
    # 外发光
    glow = Image.new('RGBA', out.size, (0, 0, 0, 0))
    ImageDraw.Draw(glow).rounded_rectangle([pad, pad, pad + w - 1, pad + h - 1], radius=radius,
                                           outline=TEAL + (190,), width=border + 4)
    out = Image.alpha_composite(out, glow.filter(ImageFilter.GaussianBlur(7)))
    # 圆角遮罩贴图
    mask = Image.new('L', (w * 2, h * 2), 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, w * 2 - 1, h * 2 - 1], radius=radius * 2, fill=255)
    mask = mask.resize((w, h), Image.LANCZOS)
    out.paste(im, (pad, pad), mask)
    d = ImageDraw.Draw(out)
    d.rounded_rectangle([pad, pad, pad + w - 1, pad + h - 1], radius=radius, outline=TEAL + (255,), width=border)
    return out


def glow_text(im, xy, text, fnt, fill, glow_color=None, glow_radius=10, stroke=0, stroke_fill=DARK, anchor=None):
    """带柔光的文字。"""
    glow_color = glow_color or fill
    layer = Image.new('RGBA', im.size, (0, 0, 0, 0))
    ImageDraw.Draw(layer).text(xy, text, font=fnt, fill=glow_color + (170,), anchor=anchor,
                               stroke_width=max(0, stroke), stroke_fill=glow_color + (170,))
    im.alpha_composite(layer.filter(ImageFilter.GaussianBlur(glow_radius)))
    ImageDraw.Draw(im).text(xy, text, font=fnt, fill=fill + (255,), anchor=anchor,
                            stroke_width=stroke, stroke_fill=stroke_fill + (255,))


def pill(im, xy, text, fnt, fg=GOLD, bg=(8, 30, 52, 235), border=GOLD):
    d = ImageDraw.Draw(im)
    bb = d.textbbox((0, 0), text, font=fnt)
    tw, th = bb[2] - bb[0], bb[3] - bb[1]
    x, y = xy
    w, h = tw + 30, th + 16
    d.rounded_rectangle([x, y, x + w, y + h], radius=h // 2, fill=bg, outline=border + (255,), width=2)
    d.text((x + 15 - bb[0], y + (h - th) // 2 - bb[1]), text, font=fnt, fill=fg + (255,))
    return w, h


def make_friend():
    """转发给朋友：5:4，600×480。"""
    W, H = 600, 480
    im = bg_gradient(W, H)

    # 右侧：真机截图（竖屏，高度铺满留边）
    shot = rounded_image(SHOT_PLAY, target_h=396, radius=20, border=3)
    im.alpha_composite(shot, (W - shot.width - 26, (H - shot.height) // 2))

    # 左侧：头像 + 品牌字
    av = circle_avatar(148, ring=5)
    im.alpha_composite(av, (30, 34))

    glow_text(im, (34, 208), '蛟龙大战', font(78), CYAN, glow_color=TEAL, glow_radius=12, stroke=3, stroke_fill=(5, 26, 44))
    ImageDraw.Draw(im).text((38, 300), 'MAZE HUNTER', font=font(20), fill=GOLD + (255,))
    ImageDraw.Draw(im).text((38, 332), '贪吃蛇闯关打 Boss', font=font(27), fill=TEXT + (255,))

    d = ImageDraw.Draw(im)
    lines = ['点格自动寻路，龙头自己拐弯', '爆头打 Boss，越吃越长', '老少皆宜，一点就会']
    y = 378
    for s in lines:
        d.ellipse([40, y + 8, 50, y + 18], fill=TEAL + (255,))
        d.text((60, y), s, font=font(19, False), fill=MUTED + (255,))
        y += 29

    out = os.path.join(OUT, 'share-friend-600x480.jpg')
    im.convert('RGB').save(out, quality=92, subsampling=0, optimize=True)
    print('saved', out, os.path.getsize(out) // 1024, 'KB', im.size)


def make_timeline():
    """朋友圈卡片：1:1，500×500。"""
    W, H = 500, 500
    im = bg_gradient(W, H)

    av = circle_avatar(126, ring=5)
    im.alpha_composite(av, (26, 26))

    glow_text(im, (172, 34), '蛟龙大战', font(70), CYAN, glow_color=TEAL, glow_radius=11, stroke=3, stroke_fill=(5, 26, 44))
    ImageDraw.Draw(im).text((176, 122), 'MAZE HUNTER', font=font(18), fill=GOLD + (255,))
    ImageDraw.Draw(im).text((176, 150), '贪吃蛇闯关打 Boss', font=font(22), fill=TEXT + (255,))

    d = ImageDraw.Draw(im)
    d.text((30, 190), '点格自动寻路 · 爆头打 Boss · 越吃越长', font=font(19, False), fill=MUTED + (255,))

    # 底部：纯迷宫对局截屏横裁（保留红龙/白龙/星果）
    board = Image.open(SHOT_BOARD).convert('RGBA')
    bw, bh = board.size
    crop_h = int(bw * 0.62)
    top = max(0, (bh - crop_h) // 2 + 12)
    board = board.crop((0, top, bw, min(bh, top + crop_h)))
    tmp = os.path.join(OUT, '_board_tmp.png')
    board.save(tmp)
    try:
        shot = rounded_image(tmp, target_w=440, target_h=240, radius=18, border=3)
    finally:
        os.remove(tmp)
    im.alpha_composite(shot, ((W - shot.width) // 2, 226))

    out = os.path.join(OUT, 'share-timeline-500x500.jpg')
    im.convert('RGB').save(out, quality=92, subsampling=0, optimize=True)
    print('saved', out, os.path.getsize(out) // 1024, 'KB', im.size)


if __name__ == '__main__':
    os.makedirs(OUT, exist_ok=True)
    make_friend()
    make_timeline()

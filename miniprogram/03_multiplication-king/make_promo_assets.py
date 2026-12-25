# -*- coding: utf-8 -*-
"""乘法格斗王 · 新版运营素材生成器
按微信真机截图的新版扁平卡通西部风绘制：
紫罗兰夜空 + 层叠山峰 + 木板沙地 + 青绿仙人掌 + 橙黄马甲小牛仔 / 红衣赏金猎人
输出严格符合微信运营素材规格（尺寸/格式/大小）
"""
import os, math, random
from PIL import Image, ImageDraw, ImageFont, ImageFilter

OUT = r"E:\AI\orca_workspaces\05_AI2Godot\05_WeixinGame\miniprogram\03_multiplication-king\promo_assets"
os.makedirs(OUT, exist_ok=True)

FONT_BD = r"C:\Windows\Fonts\msyhbd.ttc"
FONT_RG = r"C:\Windows\Fonts\msyh.ttc"

def font(size, bold=True):
    return ImageFont.truetype(FONT_BD if bold else FONT_RG, size)

# ---------- 新版配色（取自真机截图采样） ----------
SKY = [(48, 31, 67), (61, 38, 75), (73, 45, 82), (86, 52, 90), (98, 59, 97), (110, 66, 105)]
MTN = [(98, 59, 97), (110, 66, 105), (123, 73, 113), (141, 86, 113)]
GROUND = [(211, 163, 107), (198, 150, 95), (183, 134, 83), (163, 115, 69)]
CACTUS = (72, 121, 85)
CACTUS_HI = (89, 130, 92)
SAND_SHADOW = (150, 106, 66)
GOLD = (255, 215, 106)
GOLD_DK = (217, 164, 65)
CREAM = (255, 244, 221)
BROWN_BLK = (131, 82, 37)
BROWN_STROKE = (217, 164, 65)
GREEN = (40, 199, 106)
RED = (230, 58, 42)

# 玩家（小牛仔）
P = dict(hat=(91, 58, 30), hatband=(58, 36, 16), skin=(242, 201, 164),
         eye=(36, 20, 8), scarf=(230, 58, 42), shirt=(245, 166, 35),
         vest=(139, 90, 43), pants=(90, 58, 36), boot=(51, 32, 21),
         belt=(84, 52, 26), buckle=(255, 204, 48), holster=(74, 44, 20))
# NPC（赏金猎人）
N = dict(hat=(42, 30, 38), hatband=(26, 18, 24), skin=(242, 201, 164),
         eye=(36, 20, 8), scarf=(40, 30, 46), shirt=(230, 58, 42),
         vest=(74, 38, 38), pants=(51, 38, 56), boot=(30, 20, 26),
         belt=(84, 52, 26), buckle=(255, 204, 48), holster=(74, 44, 20))


def gradient(im, box, colors, vertical=True):
    x0, y0, x1, y1 = box
    d = ImageDraw.Draw(im)
    n = len(colors) - 1
    span = (y1 - y0) if vertical else (x1 - x0)
    for i in range(int(span)):
        t = i / max(1, span - 1) * n
        j = min(n - 1, int(t))
        f = t - j
        c = tuple(int(colors[j][k] * (1 - f) + colors[j + 1][k] * f) for k in range(3))
        if vertical:
            d.line([(x0, y0 + i), (x1, y0 + i)], fill=c)
        else:
            d.line([(x0 + i, y0), (x0 + i, y1)], fill=c)


def polygon(d, pts, fill):
    d.polygon(pts, fill=fill)


def draw_scene(im, horizon, scale=1.0, seed=7, mountains=True, ground=True, cacti=True, stars=True):
    """画新版西部场景：紫罗兰渐变夜空 + 层叠山峰 + 木板沙地 + 仙人掌"""
    W, H = im.size
    d = ImageDraw.Draw(im)
    grad_h = int(horizon * H)
    gradient(im, (0, 0, W, grad_h), SKY)

    # 顶部微光（落日余晖）
    glow = Image.new("RGBA", im.size, (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    cx, cy = int(W * 0.5), int(horizon * H * 0.78)
    r = int(W * 0.32)
    for k in range(10, 0, -1):
        rr = int(r * k / 10)
        a = int(9 * (11 - k))
        gd.ellipse([cx - rr, cy - rr, cx + rr, cy + rr], fill=(255, 175, 90, a))
    glow = glow.filter(ImageFilter.GaussianBlur(radius=max(4, int(W * 0.02))))
    im.paste(Image.alpha_composite(im.convert("RGBA"), glow).convert("RGB"))
    d = ImageDraw.Draw(im)

    if stars:
        rnd = random.Random(seed)
        for _ in range(int(W * H / 22000)):
            x = rnd.randint(int(W * 0.03), int(W * 0.97))
            y = rnd.randint(int(H * 0.04), int(horizon * H * 0.55))
            s = max(1, int(1.2 * scale))
            d.ellipse([x - s, y - s, x + s, y + s], fill=(255, 235, 200, 160))

    if mountains:
        # 三层锯齿山峰剪影，跟真机截图一致的尖峰造型
        for layer, col in enumerate(MTN):
            base_y = horizon * H + (2 - layer) * H * 0.012
            peaks = 7 + layer * 2
            pts = [(0, base_y)]
            rnd = random.Random(seed + layer * 31)
            step = W / peaks
            for i in range(peaks + 1):
                px = i * step
                ph = (0.10 + 0.055 * (1 - layer / 3)) * H * (0.65 + 0.5 * rnd.random())
                pts.append((px - step * 0.5, base_y - ph * 0.12))
                pts.append((px, base_y - ph))
            pts.append((W, base_y))
            pts.append((W, horizon * H + H * 0.02))
            pts.append((0, horizon * H + H * 0.02))
            polygon(d, pts, col)

    if ground:
        gy = int(horizon * H)
        gradient(im, (0, gy, W, H), GROUND)
        d = ImageDraw.Draw(im)
        # 木板横向纹理
        plank = max(10, int(H * 0.022))
        for y in range(gy, H, plank):
            t = (y - gy) / max(1, H - gy)
            c = tuple(int(GROUND[0][k] * (1 - t) + GROUND[-1][k] * t) for k in range(3))
            d.line([(0, y), (W, y)], fill=tuple(max(0, v - 22) for v in c), width=max(1, int(scale)))
        # 木板竖向接缝
        rnd = random.Random(seed + 99)
        for row, y in enumerate(range(gy, H, plank)):
            off = rnd.randint(0, int(W * 0.2))
            for x in range(off, W, max(60, int(W * 0.28))):
                d.line([(x, y), (x, y + plank)], fill=(140, 98, 58), width=max(1, int(scale)))

    if cacti:
        def cactus(x, by, h, col=CACTUS):
            w = max(4, int(h * 0.16))
            d.rectangle([x - w // 2, by - h, x + w // 2, by], fill=col)
            arm = max(3, int(w * 0.72))
            ah = int(h * 0.32)
            ay = by - int(h * 0.62)
            d.rectangle([x - w // 2 - int(h * 0.26), ay, x - w // 2, ay + arm], fill=col)
            d.rectangle([x - w // 2 - int(h * 0.26), ay + ah, x - w // 2 + arm, ay + ah + arm], fill=col)
            ay2 = by - int(h * 0.50)
            d.rectangle([x + w // 2, ay2, x + w // 2 + int(h * 0.26), ay2 + arm], fill=col)
            d.rectangle([x + w // 2 - arm, ay2 + int(h * 0.22), x + w // 2 + int(h * 0.26), ay2 + int(h * 0.22) + arm], fill=col)
        gy = int(horizon * H)
        for frac, hs in [(0.13, 0.11), (0.30, 0.08), (0.68, 0.10), (0.86, 0.09), (0.94, 0.07)]:
            cactus(int(W * frac), int(gy + (H - gy) * 0.62), int(H * hs))


def draw_cowboy(im, x, foot_y, s, pal=P, mirror=False, shoot=False, down=False):
    """按新版截图重绘的扁平几何牛仔：宽檐帽、方块脸、红领巾、马甲、双靴金马刺"""
    d = ImageDraw.Draw(im)
    def R(x0, y0, w, h, c):
        d.rectangle([int(x + x0 * s), int(foot_y + y0 * s),
                     int(x + (x0 + w) * s), int(foot_y + (y0 + h) * s)], fill=c)
    # 影子
    d.ellipse([int(x - 34 * s), int(foot_y - 4 * s), int(x + 34 * s), int(foot_y + 9 * s)],
              fill=(SAND_SHADOW[0], SAND_SHADOW[1], SAND_SHADOW[2]))
    # 靴子 + 金马刺
    R(-21, -16, 18, 16, pal['boot']); R(3, -16, 18, 16, pal['boot'])
    d.ellipse([int(x - 24 * s), int(foot_y - 11 * s), int(x - 17 * s), int(foot_y - 4 * s)], fill=GOLD)
    d.ellipse([int(x + 17 * s), int(foot_y - 11 * s), int(x + 24 * s), int(foot_y - 4 * s)], fill=GOLD)
    # 裤子
    R(-18, -62, 14, 48, pal['pants']); R(4, -62, 14, 48, pal['pants'])
    # 腰带 + 金扣
    R(-22, -70, 44, 10, pal['belt']); R(-5, -70, 10, 10, pal['buckle'])
    # 衬衫 + 马甲两片
    R(-22, -112, 44, 46, pal['shirt'])
    R(-22, -112, 12, 44, pal['vest']); R(10, -112, 12, 44, pal['vest'])
    # 领巾
    R(-14, -120, 28, 11, pal['scarf'])
    # 头 + 眼
    R(-14, -148, 28, 30, pal['skin'])
    ex = 6 if not mirror else -10
    R(ex, -138, 5, 5, pal['eye'])
    # 宽檐帽
    R(-27, -151, 54, 7, pal['hat'])
    R(-16, -171, 32, 20, pal['hat'])
    R(-16, -154, 32, 5, pal['hatband'])
    # 手臂
    R(-28, -108, 10, 38, pal['vest'])
    R(18, -108, 10, 34, pal['vest'])
    R(18, -74, 13, 25, pal['holster'])
    if shoot:
        R(20, -100, 34, 10, pal['skin'])
        R(52, -102, 20, 12, (42, 42, 48))
        # 枪口火光
        cx, cy = x + 78 * s, foot_y - 96 * s
        r = 15 * s
        pts = []
        for i in range(8):
            rr = r if i % 2 == 0 else r * 0.42
            a = i * math.pi / 4
            pts.append((cx + math.cos(a) * rr, cy + math.sin(a) * rr))
        polygon(d, pts, (255, 215, 90))
        d.ellipse([cx - 5 * s, cy - 5 * s, cx + 5 * s, cy + 5 * s], fill=(255, 255, 255))


def draw_block(im, cx, cy, size, text, highlight=False, err=False, s=1.0):
    """新版圆角方块 + 大号数字"""
    d = ImageDraw.Draw(im)
    half = size / 2
    col = GREEN if highlight else ((192, 57, 43) if err else BROWN_BLK)
    stroke = (164, 255, 196) if highlight else BROWN_STROKE
    d.rounded_rectangle([cx - half, cy - half, cx + half, cy + half],
                        radius=int(size * 0.16), fill=col, outline=stroke, width=max(2, int(3 * s)))
    f = font(int(size * 0.46), True)
    bb = d.textbbox((0, 0), text, font=f)
    tw, th = bb[2] - bb[0], bb[3] - bb[1]
    d.text((cx - tw / 2, cy - th / 2 - bb[1]), text,
           font=f, fill=(13, 61, 33) if highlight else CREAM)


def draw_hp_bar(im, x, y, w, h, label, pct, right=False, s=1.0):
    d = ImageDraw.Draw(im)
    d.rounded_rectangle([x, y, x + w, y + h], radius=int(h * 0.45), fill=(48, 30, 22), outline=GOLD_DK, width=max(1, int(2 * s)))
    inner = w * pct
    bx = x + w - inner if right else x
    c1, c2 = ((230, 58, 42), (150, 20, 20)) if right else ((245, 166, 35), (217, 122, 20))
    gradient(im, (int(bx + 3), int(y + 3), int(bx + inner - 3), int(y + h - 3)), [c1, c2], vertical=False)
    d.rounded_rectangle([x, y, x + w, y + h], radius=int(h * 0.45), outline=GOLD_DK, width=max(1, int(2 * s)))
    d.text((x + 8 * s, y - 22 * s), label, font=font(int(13 * s), True), fill=CREAM)


def title_text(im, cx, y, text, size, fill=GOLD, shadow=True, stroke=0):
    d = ImageDraw.Draw(im)
    f = font(size, True)
    bb = d.textbbox((0, 0), text, font=f)
    tw = bb[2] - bb[0]
    x = cx - tw / 2
    if shadow:
        d.text((x + 3, y + 4), text, font=f, fill=(30, 16, 26))
    if stroke:
        d.text((x, y), text, font=f, fill=fill, stroke_width=stroke, stroke_fill=(48, 28, 18))
    else:
        d.text((x, y), text, font=f, fill=fill)


def subtitle_text(im, cx, y, text, size, fill=CREAM):
    d = ImageDraw.Draw(im)
    f = font(size, False)
    bb = d.textbbox((0, 0), text, font=f)
    d.text((cx - (bb[2] - bb[0]) / 2, y), text, font=f, fill=fill)


def save(im, name, max_kb, quality=92):
    """压到指定 KB 内，优先 JPEG"""
    path = os.path.join(OUT, name)
    q = quality
    while q >= 40:
        im.save(path, "JPEG", quality=q, optimize=True, subsampling=0 if q > 85 else 2)
        kb = os.path.getsize(path) / 1024
        if kb <= max_kb:
            print("OK  %-30s %4dx%-4d %6.1fKB  q=%d" % (name, im.width, im.height, kb, q))
            return path
        q -= 4
    raise RuntimeError("too big: " + name)


def make_cover():
    """通用素材封面 650x250 ≤80KB：不放图标和游戏名，突出玩法与概念"""
    W, H = 650, 250
    im = Image.new("RGB", (W, H))
    draw_scene(im, horizon=0.58, scale=0.65, seed=3)
    # 中央：题目 + 三块答案 + 对枪
    draw_hp_bar(im, 24, 22, 165, 14, "小牛仔", 1.0, s=0.65)
    draw_hp_bar(im, 461, 22, 165, 14, "赏金猎人", 0.72, right=True, s=0.65)
    title_text(im, W // 2, 16, "3 × 3 = ?", 32, GOLD, stroke=1)
    draw_cowboy(im, 88, 226, 0.62, P, shoot=True)
    draw_cowboy(im, 562, 226, 0.62, N, mirror=True)
    draw_block(im, 258, 152, 56, "45", s=0.65)
    draw_block(im, 325, 138, 62, "9", highlight=True, s=0.65)
    draw_block(im, 392, 152, 56, "12", s=0.65)
    # 答案高亮光晕
    d = ImageDraw.Draw(im)
    d.text((325, 202), "答对开枪 · 答错童声背口诀", font=font(15, True), fill=GOLD, anchor="mm",
           stroke_width=2, stroke_fill=(48, 28, 18))
    save(im, "cover_650x250.jpg", 80, 88)


def make_vertical(idx):
    """详细推广图竖版 720x1280 ≤200KB，3张"""
    W, H = 720, 1280
    im = Image.new("RGB", (W, H))
    draw_scene(im, horizon=0.68, scale=1.5, seed=10 + idx, cacti=False)
    d = ImageDraw.Draw(im)
    # 顶部大标题区
    title_text(im, W // 2, 90, "乘法格斗王", 78, GOLD, stroke=3)
    subtitle_text(im, W // 2, 195, "西部枪战 · 九九乘法大决斗", 30, CREAM)
    # 中央玩法展示卡
    card = (56, 275, W - 56, 880)
    d.rounded_rectangle(card, radius=28, fill=(48, 30, 50), outline=GOLD_DK, width=4)
    # 卡内小场景
    inner = Image.new("RGB", (card[2] - card[0] - 24, 250))
    draw_scene(inner, horizon=0.62, scale=0.8, seed=20 + idx)
    im.paste(inner, (card[0] + 12, card[1] + 12))
    d = ImageDraw.Draw(im)
    qs = [("3 × 3 = ?", "45", "9", "12"), ("7 × 8 = ?", "54", "56", "64"), ("6 × 9 = ?", "48", "54", "63")]
    q, a1, a2, a3 = qs[idx]
    title_text(im, W // 2, card[1] + 280, q, 54, GOLD, stroke=2)
    draw_block(im, 258, card[1] + 405, 86, a1)
    draw_block(im, 360, card[1] + 392, 94, a2, highlight=(idx == 1))
    draw_block(im, 462, card[1] + 405, 86, a3)
    draw_cowboy(im, 120, card[3] - 18, 0.95, P, shoot=True)
    draw_cowboy(im, 600, card[3] - 18, 0.95, N, mirror=True)
    # 卖点文案
    lines = [
        ["七关递进 · 从清晨打到黎明决战", "答对立刻开枪，答错童声背口诀"],
        ["点击正确答案即可击倒赏金猎人", "口诀童声：一五得五、三九二十七"],
        ["3分钟一局 · 边玩边背九九乘法表", "寓教于乐，让孩子练口算上瘾"],
    ][idx]
    d.rounded_rectangle((56, 930, W - 56, 1110), radius=22, fill=(74, 42, 18), outline=GOLD_DK, width=3)
    subtitle_text(im, W // 2, 970, lines[0], 28, GOLD)
    subtitle_text(im, W // 2, 1030, lines[1], 24, CREAM)
    title_text(im, W // 2, 1160, "免下载 · 立即开战", 34, GOLD, stroke=1)
    save(im, "vertical_%d_720x1280.jpg" % (idx + 1), 200, 88)


def make_horizontal(idx):
    """详细推广图横版 1280x720 ≤200KB，3张"""
    W, H = 1280, 720
    im = Image.new("RGB", (W, H))
    draw_scene(im, horizon=0.66, scale=1.2, seed=30 + idx)
    d = ImageDraw.Draw(im)
    # 左侧文案区
    d.rounded_rectangle((40, 70, 590, 650), radius=28, fill=(48, 30, 50), outline=GOLD_DK, width=4)
    title_text(im, 315, 120, "乘法格斗王", 62, GOLD, stroke=2)
    subtitle_text(im, 315, 215, "西部枪战 · 九九乘法大决斗", 25, CREAM)
    lines = [
        ["答对开枪，答错童声背口诀", "七关递进 · 从清晨打到黎明", "寓教于乐，练口算不枯燥"],
        ["点击正确答案击倒赏金猎人", "一五得五、三九二十七", "小朋友的声音带娃记牢口诀"],
        ["3分钟一局，随时来一把", "免下载 · 微信即点即玩", "边玩边背，乘法表记得瓷实"],
    ][idx]
    for i, ln in enumerate(lines):
        subtitle_text(im, 315, 300 + i * 58, ln, 24, GOLD if i == 0 else CREAM)
    d.rounded_rectangle((130, 520, 500, 600), radius=18, fill=(230, 58, 42), outline=GOLD, width=3)
    title_text(im, 315, 538, "立即开战", 34, CREAM, stroke=1)
    # 右侧实机画面区
    draw_hp_bar(im, 630, 40, 200, 16, "小牛仔", 1.0, s=0.8)
    draw_hp_bar(im, 1030, 40, 200, 16, "赏金猎人", 0.72, right=True, s=0.8)
    qs = [("3 × 3 = ?", "45", "9", "12"), ("7 × 8 = ?", "54", "56", "64"), ("6 × 9 = ?", "48", "54", "63")]
    q, a1, a2, a3 = qs[idx]
    title_text(im, 930, 76, q, 46, GOLD, stroke=2)
    draw_block(im, 760, 230, 78, a1, s=0.9)
    draw_block(im, 930, 215, 86, a2, highlight=True, s=0.9)
    draw_block(im, 1100, 230, 78, a3, s=0.9)
    draw_cowboy(im, 700, 620, 1.15, P, shoot=True)
    draw_cowboy(im, 1160, 620, 1.15, N, mirror=True)
    save(im, "horizontal_%d_1280x720.jpg" % (idx + 1), 200, 88)


def make_share():
    """分享图片（会话分享卡片 5:4，按微信常规 500x400 输出）"""
    W, H = 600, 480
    im = Image.new("RGB", (W, H))
    draw_scene(im, horizon=0.62, scale=1.0, seed=55)
    title_text(im, W // 2, 36, "乘法格斗王", 52, GOLD, stroke=2)
    subtitle_text(im, W // 2, 108, "答对开枪，答错童声背口诀！", 22, CREAM)
    title_text(im, W // 2, 150, "5 × 9 = ?", 38, GOLD, stroke=1)
    draw_block(im, 190, 250, 66, "27")
    draw_block(im, 300, 236, 74, "45", highlight=True)
    draw_block(im, 410, 250, 66, "54")
    draw_cowboy(im, 90, 440, 0.9, P, shoot=True)
    draw_cowboy(im, 510, 440, 0.9, N, mirror=True)
    save(im, "share_600x480.jpg", 200, 88)


def make_share_square():
    """朋友圈分享卡片 1:1（微信按 1:1 展示，5:4 会被裁掉顶部标题）"""
    W = H = 600
    im = Image.new("RGB", (W, H))
    draw_scene(im, horizon=0.60, scale=1.0, seed=56)
    title_text(im, W // 2, 40, "乘法格斗王", 56, GOLD, stroke=2)
    subtitle_text(im, W // 2, 120, "答对开枪，答错童声背口诀！", 24, CREAM)
    title_text(im, W // 2, 168, "5 × 9 = ?", 42, GOLD, stroke=1)
    draw_block(im, 185, 290, 72, "27")
    draw_block(im, 300, 274, 80, "45", highlight=True)
    draw_block(im, 415, 290, 72, "54")
    draw_cowboy(im, 92, 560, 0.95, P, shoot=True)
    draw_cowboy(im, 508, 560, 0.95, N, mirror=True)
    save(im, "share_1x1_600x600.jpg", 200, 88)


if __name__ == "__main__":
    make_cover()
    for i in range(3):
        make_vertical(i)
        make_horizontal(i)
    make_share()
    make_share_square()
    print("ALL DONE ->", OUT)

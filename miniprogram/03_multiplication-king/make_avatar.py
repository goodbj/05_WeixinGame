"""生成乘法格斗王小程序头像 144x144：像素牛仔举左轮 + 乘法算式背景。"""
from PIL import Image, ImageDraw

S = 144
img = Image.new('RGB', (S, S), '#1a1024')
d = ImageDraw.Draw(img)

# 背景：西部黄昏渐变（上紫下橙沙）
for y in range(S):
    if y < 80:
        t = y / 80
        r = int(0x2b + (0x7d - 0x2b) * t)
        g = int(0x1c + (0x4a - 0x1c) * t)
        b = int(0x40 + (0x72 - 0x40) * t)
    else:
        t = (y - 80) / (S - 80)
        r = int(0xc9 + (0xa3 - 0xc9) * t)
        g = int(0x99 + (0x72 - 0x99) * t)
        b = int(0x5e + (0x42 - 0x5e) * t)
    d.line([(0, y), (S, y)], fill=(r, g, b))

# 太阳圆盘（右上）
d.ellipse([92, 16, 130, 54], fill='#ffd98a')

# 乘法算式背景元素 "×" 淡色大字（用粗线画叉）
d.line([(14, 14), (40, 40)], fill='#ffd76a', width=5)
d.line([(40, 14), (14, 40)], fill='#ffd76a', width=5)

# 地面
d.rectangle([0, 118, S, S], fill='#a37242')

PX = 7  # 像素块，跟游戏一致
# 牛仔图案（仿游戏 COWBOY，16x24），画在中部
COWBOY = [
    '......BBBB......','.....BBBBBB.....','....BBBBBBBB....','..AAAAAAAAAAAA..',
    '....SSSSESES....','....SSSSSSSS....','....SSSSSSSS....','.....SSSSSS.....',
    '....RRRRRRRR....','....VVVVVVVV....','...VVVVVVVVVV...','...VWWVVVVWWV...',
    '...VWWVVVVWWV...','...VVVVVVVVVV...','...KKKKKKKKKK...','...KKKKYYKKKK...',
    '....PPPPPPPP....','....PPPPPPPP....','....PPP..PPP....','....PPP..PPP....',
    '....TTT..TTT....','...TTTT..TTTT...','...TTTT..TTTT...','..YTTTT..TTTTY..'
]
PAL = { 'A':'#43290f','B':'#7a4a24','S':'#e8b88a','E':'#1a1008','R':'#c0392b',
        'V':'#6b3a1f','W':'#8f5c30','K':'#3a2415','Y':'#e6b422','P':'#3a5a8a','T':'#5a3a1a' }
# 把 24 行缩到约 108px：PX=4.5 取整用 4，起点居中
px = 4
cx = (S - 16 * px) // 2
cy = 26
for r, row in enumerate(COWBOY):
    for c, ch in enumerate(row):
        if ch == '.':
            continue
        d.rectangle([cx + c * px, cy + r * px, cx + c * px + px - 1, cy + r * px + px - 1],
                    fill=PAL.get(ch, '#fff'))

# 举起的左轮（牛仔右手外侧，短枪管+转轮+星芒火光）
gx = cx + 12 * px          # 枪身起点（靠近手）
gy = cy + 12 * px
d.rectangle([gx, gy, gx + 14, gy + 3], fill='#3a3a3a')    # 短枪管
d.ellipse([gx - 3, gy - 3, gx + 3, gy + 3], fill='#4a4a4a')  # 转轮
d.rectangle([gx - 2, gy + 2, gx + 2, gy + 7], fill='#4a2c14')  # 握把
# 枪口星芒火光
mx, my = gx + 16, gy + 1
for dx, dy in [(0,-10),(0,10),(-10,0),(10,0),(-7,-7),(7,-7),(-7,7),(7,7)]:
    d.line([(mx, my), (mx + dx, my + dy)], fill='#ffd76a', width=3)
d.ellipse([mx - 5, my - 5, mx + 5, my + 5], fill='#fff3c0')

out = r'E:\AI\orca_workspaces\05_AI2Godot\05_WeixinGame\miniprogram\03_multiplication-king\avatar.png'
img.save(out)
print('saved', out, img.size)

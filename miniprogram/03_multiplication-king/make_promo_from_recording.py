# -*- coding: utf-8 -*-
"""乘法格斗王 · 实机录屏推广视频（老泡儿真机录屏剪辑版）

输入：03_乘法格斗王_物料/宣传物料/推广视频/实际录屏.mp4（157.5s, 960x544, 24fps）
     有效画面区 960x448（上下各 48px 黑边），游戏内部分辨率 1280x720。

输出（铁律三：推广物料文件名必标「有码 / 无码」；铁律四：按微信后台槽位出精确分辨率）：
  默认按「实机画面槽位」（20~30s、MP4、<50MB、分辨率精确 1920×1080 / 1080×1920）：
  有码版（微信生态内发：视频号 / 朋友圈 / 公众号 / 微信群）
    实际录屏_推广视频_横版_1920x1080_有码.mp4
    实际录屏_推广视频_竖版_1080x1920_有码.mp4
  无码版（站外发：抖音 / 快手 / B站 / 小红书 / 微博）
    实际录屏_推广视频_横版_1920x1080_无码.mp4
    实际录屏_推广视频_竖版_1080x1920_无码.mp4
  旧「通用槽位」1280 版：加 --res 720，出 横版_1280x720 / 竖版_720x1280（仅留档复现用）。

两版同一脚本、同源素材、同节奏（24s），只有微信相关文案和收尾口播不同，防版次漂移：
  - 片头副标题：有码「微信小游戏 · 免下载即点即玩」 / 无码「手机小游戏 · 免下载即点即玩」
  - 竖版底部 CTA：有码「微信搜一搜「乘法格斗王」」 / 无码「快来当数学小英雄！」
  - 第 8 段旁白：有码「微信搜一搜乘法格斗王，快来开战！」 / 无码「快来当数学小英雄！」
  无码版画面全程无二维码 / 小程序码，文案、字幕、口播不含「微信 / 扫码 / 搜一搜 / 小程序」及谐音变体。

用法：
  python make_promo_from_recording.py                 # 默认两版都出（_有码 + _无码，1920×1080 / 1080×1920）
  python make_promo_from_recording.py --variant both  # 同上
  python make_promo_from_recording.py --variant qr    # 只出有码版（微信生态内发）
  python make_promo_from_recording.py --variant noqr  # 只出无码版（站外发）
  python make_promo_from_recording.py --no-qr         # 等价 --variant noqr
  python make_promo_from_recording.py --res 720       # 旧通用槽位 1280×720 / 720×1280（留档复现）

流程：
  1. 按 7 个高光片段剪接（开场对枪 / 3×1=3 答案牌 / 正午关 / 4×2=8 / 午夜 4×4=16 /
     7×6=42 决战 / 全部通关）
  2. 片头 1.6s 品牌卡（乘法格斗王）
  3. 童声旁白 edge-tts 云夏，逐段压在对应画面上
  4. 原录屏音效静音（BG_VOL=0），只留云夏童声旁白，loudnorm -16 LUFS
  5. 横版直接出片；竖版用模糊背景 + 居中画面 + 上下文案贴片
"""
import argparse
import asyncio
import os
import subprocess
import sys

import edge_tts
from PIL import Image, ImageDraw, ImageFont, ImageFilter

GAME = os.path.dirname(os.path.abspath(__file__))
VID = os.path.join(GAME, "03_乘法格斗王_物料", "宣传物料", "推广视频")
WORK_ROOT = os.path.join(GAME, "promo_narration", "_rec_work")

SRC = os.path.join(VID, "实际录屏.mp4")

FONT_BD = "C:/Windows/Fonts/msyhbd.ttc"
FONT_RG = "C:/Windows/Fonts/msyh.ttc"

# 有效画面裁切（去上下黑边）
CROP = "crop=960:448:0:48"

# 输出分辨率档位（铁律四）：
#   1080 = 实机画面槽位（默认）：横 1920×1080 / 竖 1080×1920（20~30s、MP4、<50MB）
#   720  = 旧通用槽位（留档复现）：横 1280×720 / 竖 720×1280
RES = {
    "1080": {"h": (1920, 1080), "v": (1080, 1920)},
    "720": {"h": (1280, 720), "v": (720, 1280)},
}

# 7 个高光片段（秒）
CLIPS = [
    (1.0, 4.4),    # 第一关 清晨：题目 + 点答案 + 开枪
    (7.8, 11.2),   # 3×1=3 答案大牌
    (28.0, 31.4),  # 第二关 正午
    (55.4, 58.8),  # 4×2=8
    (96.4, 99.8),  # 午夜 4×4=16
    (120.4, 123.8),# 第七关 黎明决战 7×6=42
    (149.2, 151.2),# 全部通关
]

INTRO_DUR = 1.6
FADE_IN = 0.3
FADE_OUT = 0.4

# 童声旁白（云夏），逐段对应画面；n1~n7 两版共用，n8 收尾按版本区分
VOICE = "zh-CN-YunxiaNeural"
NARR_BASE = [
    ("n1", "嘿！我是西部小枪神！"),
    ("n2", "答对算术题，就能一枪打倒坏蛋！"),
    ("n3", "三乘一等于三，砰——命中！"),
    ("n4", "从清晨打到正午，越战越勇！"),
    ("n5", "四乘二等于八，太阳落山也不停手！"),
    ("n6", "半夜还在练口算，四乘四等于十六！"),
    ("n7", "七关全部打完，你就是数学小英雄！"),
]

# 版本配置：suffix=文件名后缀（铁律三）；intro_sub=片头副标题；cta=竖版底部按钮文案；narr8=第 8 段收尾口播
VARIANTS = {
    "qr": {
        "suffix": "_有码",
        "intro_sub": "微信小游戏 · 免下载即点即玩",
        "cta": "微信搜一搜「乘法格斗王」",
        "narr8": "微信搜一搜乘法格斗王，快来开战！",
    },
    "noqr": {
        "suffix": "_无码",
        "intro_sub": "手机小游戏 · 免下载即点即玩",
        "cta": "快来当数学小英雄！",
        "narr8": "快来当数学小英雄！",
    },
}

NARR_GAP = 0.12
BG_VOL = 0.0   # 原录屏音声静音，只留云夏童声旁白，避免两个声音叠在一起乱


def run(cmd):
    subprocess.run(cmd, check=True)


def dur(path):
    return float(subprocess.check_output(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", path]
    ).decode().strip())


def narr_of(cfg):
    return NARR_BASE + [("n8", cfg["narr8"])]


# ---------- 片头品牌卡 ----------
def make_intro_card(work, intro_sub, W, H):
    # 以 1280×720 为基准按 W 等比放大（1280→1920 即 1.5 倍）
    s = W / 1280.0
    px = lambda v: int(round(v * s))
    im = Image.new("RGB", (W, H), (10, 6, 12))
    d = ImageDraw.Draw(im)
    # 深色渐变 + 暖光
    for y in range(H):
        t = y / (H - 1)
        c = (int(30 - 22 * t), int(18 - 14 * t), int(34 - 26 * t))
        d.line([(0, y), (W, y)], fill=c)
    glow = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    for k in range(12, 0, -1):
        r = int(420 * s * k / 12)
        gd.ellipse([W // 2 - r, H // 2 - r, W // 2 + r, H // 2 + r],
                   fill=(255, 150, 60, int(9 * (13 - k))))
    glow = glow.filter(ImageFilter.GaussianBlur(60 * s))
    im = Image.alpha_composite(im.convert("RGBA"), glow).convert("RGB")
    d = ImageDraw.Draw(im)
    # 标题
    d.text((W // 2, px(250)), "乘法格斗王", font=ImageFont.truetype(FONT_BD, px(132)),
           fill=(255, 215, 106), anchor="mm", stroke_width=px(6), stroke_fill=(48, 26, 12))
    d.text((W // 2, px(360)), "西 部 枪 战 · 九 九 乘 法 大 决 斗",
           font=ImageFont.truetype(FONT_BD, px(40)), fill=(255, 244, 221), anchor="mm")
    d.text((W // 2, px(470)), intro_sub,
           font=ImageFont.truetype(FONT_BD, px(34)), fill=(255, 200, 130), anchor="mm")
    # 六芒星点缀
    import math
    for (sx, sy, r) in [(px(220), px(180), px(12)), (px(1060), px(190), px(9)),
                        (px(200), px(560), px(8)), (px(1080), px(550), px(11))]:
        pts = []
        for k in range(6):
            a = -math.pi / 2 + k * math.pi / 3
            pts.append((sx + math.cos(a) * r, sy + math.sin(a) * r))
        d.polygon([pts[0], pts[2], pts[4]], fill=(255, 220, 140))
        d.polygon([pts[1], pts[3], pts[5]], fill=(255, 220, 140))
    p = os.path.join(work, "intro.png")
    im.save(p)
    return p


# ---------- 1. 剪接 + 片头 ----------
def build_base(work, intro_sub, W, H):
    intro = make_intro_card(work, intro_sub, W, H)
    n = len(CLIPS)
    total = INTRO_DUR + sum(e - s for s, e in CLIPS)
    scale_h = f"scale={W}:{H}:flags=lanczos"

    vf, af, vcat, acat = [], [], "", ""
    for i, (s, e) in enumerate(CLIPS):
        vf.append(f"[0:v]trim=start={s}:end={e},setpts=PTS-STARTPTS,{CROP},{scale_h},setsar=1[v{i}]")
        af.append(f"[0:a]atrim=start={s}:end={e},asetpts=PTS-STARTPTS[a{i}]")
        vcat += f"[v{i}]"
        acat += f"[a{i}]"
    vcat += f"concat=n={n}:v=1:a=0[vcat]"
    acat += f"concat=n={n}:v=0:a=1[acat]"
    vf.append(vcat)
    vf.append(acat)

    # 片头图转 1.6s 视频
    vf.append(f"[1:v]scale={W}:{H},setsar=1,format=yuv420p,trim=end={INTRO_DUR},setpts=PTS-STARTPTS[intro]")
    vf.append("[intro][vcat]concat=n=2:v=1:a=0[vall]")
    # 片头静音
    vf.append(f"anullsrc=r=44100:cl=stereo:d={INTRO_DUR}[aintro]")
    vf.append("[aintro][acat]concat=n=2:v=0:a=1[aall]")
    vf.append(f"[vall]fade=t=in:st=0:d={FADE_IN},fade=t=out:st={total - FADE_OUT}:d={FADE_OUT}[vout]")
    vf.append("[aall]atrim=end=%f,asetpts=PTS-STARTPTS[aout]" % total)

    out = os.path.join(work, "base_h.mp4")
    run(["ffmpeg", "-y", "-v", "error",
         "-i", SRC, "-loop", "1", "-i", intro,
         "-filter_complex", ";".join(vf),
         "-map", "[vout]", "-map", "[aout]",
         "-c:v", "libx264", "-preset", "medium", "-crf", "18", "-pix_fmt", "yuv420p",
         "-c:a", "aac", "-b:a", "192k", "-ar", "44100",
         "-t", str(total), out])
    print("base:", out, round(dur(out), 2), "s")
    return out, total


# ---------- 2. 旁白 ----------
async def synth_narr(work, narr):
    for name, text in narr:
        c = edge_tts.Communicate(text, VOICE)
        await c.save(os.path.join(work, name + ".mp3"))


def trim_silence(work, name):
    src = os.path.join(work, name + ".mp3")
    dst = os.path.join(work, name + "_t.mp3")
    af = ("silenceremove=start_periods=1:start_silence=0.02:start_threshold=-45dB,"
          "areverse,silenceremove=start_periods=1:start_silence=0.02:start_threshold=-45dB,areverse")
    run(["ffmpeg", "-y", "-v", "error", "-i", src, "-af", af, dst])
    return dst, dur(dst)


def build_narr_track(work, narr, total):
    """按画面时间点铺旁白：片头 0.15s，之后每段接上一段尾部 + 0.12s"""
    starts = []
    t = 0.15
    for i, (name, _) in enumerate(narr):
        if i == 0:
            t = 0.15
        elif i == 1:
            t = INTRO_DUR + 0.15
        else:
            # 第 i 段落在第 i-1 个片段起点附近（i>=2 对应 CLIPS[i-2]）
            clip_start = INTRO_DUR + sum(e - s for s, e in CLIPS[:i - 1])
            t = max(t + NARR_GAP, clip_start + 0.12)
        starts.append(t)
        # 占位，稍后用真实时长推进
        _, d = trim_silence(work, name)
        t = t + d
    # 重新精确铺排
    starts = []
    t = 0.15
    for i, (name, _) in enumerate(narr):
        if i == 0:
            t = 0.15
        elif i == 1:
            t = INTRO_DUR + 0.15
        else:
            clip_start = INTRO_DUR + sum(e - s for s, e in CLIPS[:i - 1])
            t = max(t + NARR_GAP, clip_start + 0.12)
        starts.append(round(t, 3))
        _, d = trim_silence(work, name)
        t = round(t + d, 3)

    filt, inputs, labels = [], [], []
    for i, (name, _) in enumerate(narr):
        p = os.path.join(work, name + "_t.mp3")
        inputs += ["-i", p]
        filt.append(f"[{i}:a]adelay={int(starts[i] * 1000)}|{int(starts[i] * 1000)},apad[a{i}]")
        labels.append(f"[a{i}]")
    filt.append("".join(labels) + f"amix=inputs={len(narr)}:duration=longest:dropout_transition=0,"
                f"atrim=end={total},asetpts=PTS-STARTPTS[narr]")
    out = os.path.join(work, "narr.wav")
    run(["ffmpeg", "-y", "-v", "error"] + inputs +
        ["-filter_complex", ";".join(filt), "-map", "[narr]", "-ar", "44100", "-ac", "2", out])
    print("narr:", out, round(dur(out), 2), "s  starts=", starts)
    return out


# ---------- 3. 混音出横版 ----------
def mix_landscape(base, narr, total, out):
    run(["ffmpeg", "-y", "-v", "error",
         "-i", base, "-i", narr,
         "-filter_complex",
         f"[0:a]volume={BG_VOL}[bg];[1:a]volume=1.0[vo];"
         "[bg][vo]amix=inputs=2:duration=first:dropout_transition=0,"
         "loudnorm=I=-16:TP=-1.5:LRA=11[aout]",
         "-map", "0:v", "-map", "[aout]",
         "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-ar", "44100",
         "-t", str(total), "-movflags", "+faststart", out])
    print("H:", out, round(dur(out), 2), "s", round(os.path.getsize(out) / 1048576, 2), "MB")


# ---------- 4. 竖版 ----------
def make_v_overlay(work, cta, W, H):
    # 以 720×1280 为基准按 W 等比放大（720→1080 即 1.5 倍）
    s = W / 720.0
    px = lambda v: int(round(v * s))
    im = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    # 顶部标题
    d.text((W // 2, px(96)), "乘法格斗王", font=ImageFont.truetype(FONT_BD, px(76)),
           fill=(255, 215, 106), anchor="mm", stroke_width=px(4), stroke_fill=(40, 22, 10))
    d.text((W // 2, px(168)), "西 部 枪 战 · 九 九 乘 法 大 决 斗",
           font=ImageFont.truetype(FONT_BD, px(26)), fill=(255, 244, 221), anchor="mm")
    # 底部 CTA
    d.rounded_rectangle([W // 2 - px(210), px(1096), W // 2 + px(210), px(1168)], radius=px(36),
                        fill=(226, 78, 30, 255), outline=(255, 215, 106, 255), width=px(3))
    d.text((W // 2, px(1132)), cta,
           font=ImageFont.truetype(FONT_BD, px(30)), fill=(255, 255, 255), anchor="mm")
    d.text((W // 2, px(1206)), "免下载 · 即点即玩 · 答对开枪",
           font=ImageFont.truetype(FONT_BD, px(24)), fill=(255, 220, 160), anchor="mm")
    p = os.path.join(work, "v_overlay.png")
    im.save(p)
    return p


def build_portrait(out_h, work, cta, total, out_v, W, H):
    overlay = make_v_overlay(work, cta, W, H)
    fg_h = int(round(W * 9 / 16))
    fc = (
        "[0:v]split=2[bg][fg];"
        f"[bg]scale={W}:{H}:force_original_aspect_ratio=increase,crop={W}:{H},"
        "boxblur=28:4,eq=brightness=-0.22:saturation=1.1[bg2];"
        f"[fg]scale={W}:{fg_h}:flags=lanczos,setsar=1[fg2];"
        "[bg2][fg2]overlay=0:(H-h)/2:shortest=1[ov];"
        f"[ov][1:v]overlay=0:0:shortest=1,format=yuv420p[vout]"
    )
    run(["ffmpeg", "-y", "-v", "error",
         "-i", out_h, "-loop", "1", "-i", overlay,
         "-filter_complex", fc,
         "-map", "[vout]", "-map", "0:a",
         "-c:v", "libx264", "-preset", "medium", "-crf", "19", "-pix_fmt", "yuv420p",
         "-c:a", "copy", "-t", str(total), "-movflags", "+faststart", out_v])
    print("V:", out_v, round(dur(out_v), 2), "s", round(os.path.getsize(out_v) / 1048576, 2), "MB")


def make_variant(variant, res="1080"):
    cfg = VARIANTS[variant]
    W, H = RES[res]["h"]
    VW, VH = RES[res]["v"]
    work = os.path.join(WORK_ROOT, f"{variant}_{res}")
    os.makedirs(work, exist_ok=True)
    narr = narr_of(cfg)
    out_h = os.path.join(VID, f"实际录屏_推广视频_横版_{W}x{H}" + cfg["suffix"] + ".mp4")
    out_v = os.path.join(VID, f"实际录屏_推广视频_竖版_{VW}x{VH}" + cfg["suffix"] + ".mp4")
    print("==== 版本 %s（%s，%dx%d / %dx%d）====" % (variant, cfg["suffix"], W, H, VW, VH))
    base, total = build_base(work, cfg["intro_sub"], W, H)
    asyncio.run(synth_narr(work, narr))
    narr_wav = build_narr_track(work, narr, total)
    mix_landscape(base, narr_wav, total, out_h)
    build_portrait(out_h, work, cfg["cta"], total, out_v, VW, VH)
    print("DONE %s -> %s | %s" % (variant, out_h, out_v))


def parse_args(argv=None):
    ap = argparse.ArgumentParser(
        description="乘法格斗王实机录屏推广视频：同一脚本出有码（微信生态内发）/ 无码（站外发）两版；"
                    "默认实机画面槽位 1920×1080 / 1080×1920（铁律四）")
    ap.add_argument("--variant", choices=["both", "qr", "noqr"], default="both",
                    help="both=两版都出（默认）；qr=只出有码版；noqr=只出无码版")
    ap.add_argument("--no-qr", dest="no_qr", action="store_true",
                    help="等价 --variant noqr：只出无码版（站外发）")
    ap.add_argument("--res", choices=["1080", "720"], default="1080",
                    help="输出分辨率档位：1080=实机画面槽位 1920×1080/1080×1920（默认）；720=旧通用槽位 1280×720/720×1280")
    return ap.parse_args(argv)


def main(argv=None):
    args = parse_args(argv)
    if args.no_qr:
        variants = ["noqr"]
    elif args.variant == "both":
        variants = ["qr", "noqr"]
    else:
        variants = [args.variant]
    for v in variants:
        make_variant(v, args.res)


if __name__ == "__main__":
    main()

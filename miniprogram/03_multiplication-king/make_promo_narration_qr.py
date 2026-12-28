# -*- coding: utf-8 -*-
"""乘法格斗王推广视频 · 童声旁白 + 小程序码 一键合成（Issue goodbj/05_AI2Godot_Main#1 / #4）

铁律三（2026-12-29 老泡儿拍板，主库《微信小游戏开发铁律》）：推广物料按平台分版，文件名必标「有码 / 无码」。
  - 有码版（默认）：画面叠小程序码 + seg6「…微信扫码，马上开战！」，只发微信生态内（视频号/朋友圈/公众号/微信群）。
  - 无码版（--no-qr）：画面不抠码不叠码（一个码都没有），seg6 改「快来当数学小英雄！打开就能玩！」，
    口播/贴片不含「微信 / 扫码 / 搜一搜 / 小程序」及谐音变体，只发站外（抖音/快手/B站/小红书/微博）。

用法（同一脚本、同源素材出两版，防版次漂移）：
  python make_promo_narration_qr.py            # 有码版：叠码 → * _旁白终版_有码.mp4
  python make_promo_narration_qr.py --no-qr    # 无码版：不叠码 → * _旁白终版_无码.mp4

输入（已有成片；注：该 20.4s 旧管线输入 promo_video_* 已于 733aa9c 删除留档，
现役 24s 实机录屏版请用 make_promo_from_recording.py --variant both|qr|noqr）：
  03_乘法格斗王_物料/宣传物料/推广视频/promo_video_横版_1280x720.mp4
  03_乘法格斗王_物料/宣传物料/推广视频/promo_video_竖版_750x1334.mp4
  03_乘法格斗王_物料/宣传物料/微信小程序推广物料图片-png/（微信后台下载的视觉规范图，实际是 BMP）

输出：
  有码：promo_video_横版_1280x720_旁白终版_有码.mp4
        promo_video_竖版_750x1334_旁白终版_有码.mp4
  无码：promo_video_横版_1280x720_旁白终版_无码.mp4
        promo_video_竖版_750x1334_旁白终版_无码.mp4

流程：
  1. edge-tts 云夏 zh-CN-YunxiaNeural 合成 6 段小朋友口吻旁白（与游戏 45 条口诀同源）
  2. 掐头去尾静音，按 80ms 间隔连续排 → 总长约 20.1s 卡进 20.4s 成片
  3. 混音：原音轨（BGM/音效/口诀）压到 0.30，旁白满音量叠上，loudnorm -16 LUFS
  4. 有码版：从官方「扫码_手机上展示的视觉规范」图里抠出圆形小程序码（圆心 400,400 半径 345）
  5. 有码版：做「码 + 微信扫码 马上开战」贴片：横版码 200 贴右上角(998,20)，竖版码 240 贴中部(210,400)
  6. 有码版：16.4s（通关场景起点）起 0.35s 淡入叠码，重编视频流，音频直拷；
     无码版：跳过 4~6，混音成片直接落盘（视频流原样直拷）
"""
import argparse
import asyncio
import os
import shutil
import subprocess
import sys

import edge_tts
from PIL import Image, ImageDraw, ImageFont

GAME = os.path.dirname(os.path.abspath(__file__))
MAT = os.path.join(GAME, "03_乘法格斗王_物料", "宣传物料")
VID_DIR = os.path.join(MAT, "推广视频")
WORK = os.path.join(GAME, "promo_narration", "_work")

VOICE = "zh-CN-YunxiaNeural"  # 云夏（童声少年音），与游戏 45 条口诀同源
SEGS = [
    ("seg1", "嘿！我是西部小枪神！"),
    ("seg2", "这些坏蛋呀，全变成算术题啦！"),
    ("seg3", "三乘四？十二！砰——一枪一个！"),
    ("seg4", "好多魔法口诀，边打枪边背九九乘法表！"),
    ("seg5", "打输了也不怕，原地复活接着冲！"),
]
# 收尾段 seg6：有码版带微信扫码引导；无码版（--no-qr）不含任何微信字眼（站外发用）
SEG6_QR = ("seg6", "快来当数学小英雄！微信扫码，马上开战！")
SEG6_NOQR = ("seg6", "快来当数学小英雄！打开就能玩！")
GAP_MS = 80
BG_VOLUME = 0.30
TOTAL = 20.4
QR_AT = 16.4          # 通关场景起点，码从这淡入
QR_FADE = 0.35
FONT = "C:/Windows/Fonts/msyhbd.ttc"
QR_TEXT = "微信扫码 马上开战"
GOLD = (255, 215, 106, 255)
STROKE = (30, 20, 30, 255)

# 贴片位置（overlay x,y）
POS_H = (998, 20)    # 横版 1280x720 右上角
POS_V = (210, 400)   # 竖版 750x1334 中部空区（分享卡上方）


def run(cmd):
    subprocess.run(cmd, check=True)


# ---------- 1. 旁白合成 ----------
async def synth(segs):
    for name, text in segs:
        c = edge_tts.Communicate(text, VOICE)
        await c.save(os.path.join(WORK, name + ".mp3"))


def trim_and_measure(name):
    src = os.path.join(WORK, name + ".mp3")
    dst = os.path.join(WORK, name + "_trim.mp3")
    af = ("silenceremove=start_periods=1:start_silence=0.03:start_threshold=-45dB,"
          "areverse,silenceremove=start_periods=1:start_silence=0.03:start_threshold=-45dB,areverse")
    run(["ffmpeg", "-y", "-v", "error", "-i", src, "-af", af, dst])
    d = subprocess.check_output(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", dst]
    ).decode().strip()
    return dst, float(d)


# ---------- 2. 混音 ----------
def mix(video_in, video_out, seg_files, starts_ms):
    parts = [f"[0:a]aformat=sample_rates=44100:channel_layouts=stereo,volume={BG_VOLUME}[bg]"]
    labels = ["[bg]"]
    for i, start in enumerate(starts_ms):
        idx = i + 1
        parts.append(
            f"[{idx}:a]aformat=sample_rates=44100:channel_layouts=stereo,"
            f"adelay=delays={start}:all=1[a{idx}]"
        )
        labels.append(f"[a{idx}]")
    parts.append(
        "".join(labels) + f"amix=inputs={len(labels)}:normalize=0:duration=first,"
        f"loudnorm=I=-16:TP=-1.5:LRA=11[aout]"
    )
    cmd = ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-i", video_in]
    for s in seg_files:
        cmd += ["-i", s]
    cmd += ["-filter_complex", ";".join(parts),
            "-map", "0:v", "-map", "[aout]",
            "-c:v", "copy", "-c:a", "aac", "-b:a", "128k", "-ar", "44100",
            "-t", str(TOTAL), "-movflags", "+faststart", video_out]
    run(cmd)


# ---------- 3. 抠小程序码 ----------
def find_spec_image():
    """在 宣传物料 下找「扫码_手机上展示」的官方视觉规范图（实际是 BMP，名字可能乱码）。"""
    for d in os.listdir(MAT):
        full = os.path.join(MAT, d)
        if not os.path.isdir(full):
            continue
        for f in os.listdir(full):
            if f.lower().endswith(".png"):
                p = os.path.join(full, f)
                with open(p, "rb") as fh:
                    if fh.read(2) == b"BM":
                        return p
    raise FileNotFoundError("找不到微信小程序推广物料 BMP 视觉规范图")


def cut_code():
    """优先用微信后台正式下载的 小程序码_12cm.jpg；没有就回退抠视觉规范图。"""
    official = os.path.join(MAT, "小程序码_12cm.jpg")
    if os.path.exists(official):
        im = Image.open(official).convert("RGBA")
        W, H = im.size
        cx, cy, R = W / 2, H / 2, min(W, H) / 2
    else:
        im = Image.open(find_spec_image()).convert("RGBA")
        cx, cy, R = 400, 400, 345
    cx, cy, R = int(cx), int(cy), int(R)
    crop = im.crop((cx - R, cy - R, cx + R, cy + R)).copy()
    mask = Image.new("L", (2 * R, 2 * R), 0)
    ImageDraw.Draw(mask).ellipse((0, 0, 2 * R - 1, 2 * R - 1), fill=255)
    crop.putalpha(mask)
    out = os.path.join(WORK, "code_round.png")
    crop.save(out)
    return out


def make_overlay(code_path, code_size, font_size, out_path):
    code = Image.open(code_path).convert("RGBA").resize((code_size, code_size), Image.LANCZOS)
    font = ImageFont.truetype(FONT, font_size)
    probe = ImageDraw.Draw(Image.new("RGBA", (10, 10)))
    bb = probe.textbbox((0, 0), QR_TEXT, font=font, stroke_width=3)
    tw, th = bb[2] - bb[0], bb[3] - bb[1]
    pad, gap = 12, 10
    W = max(code_size, tw) + pad * 2
    H = code_size + gap + th + 6
    out = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    out.alpha_composite(code, ((W - code_size) // 2, 0))
    ImageDraw.Draw(out).text(((W - tw) // 2 - bb[0], code_size + gap - bb[1]), QR_TEXT,
                             font=font, fill=GOLD, stroke_width=3, stroke_fill=STROKE)
    out.save(out_path)
    return out_path


# ---------- 4. 叠码 ----------
def overlay_qr(video_in, overlay_png, pos, video_out):
    x, y = pos
    fc = (f"[1:v]format=rgba,fade=t=in:st={QR_AT}:d={QR_FADE}:alpha=1[ov];"
          f"[0:v][ov]overlay=x={x}:y={y}:enable='gte(t,{QR_AT})':format=auto[vout]")
    run(["ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
         "-i", video_in, "-loop", "1", "-framerate", "30", "-t", str(TOTAL), "-i", overlay_png,
         "-filter_complex", fc,
         "-map", "[vout]", "-map", "0:a",
         "-c:v", "libx264", "-crf", "18", "-preset", "medium", "-pix_fmt", "yuv420p",
         "-c:a", "copy", "-movflags", "+faststart", "-t", str(TOTAL), video_out])


def parse_args(argv=None):
    ap = argparse.ArgumentParser(description="乘法格斗王推广视频：童声旁白 +（可选）小程序码贴片")
    ap.add_argument("--no-qr", dest="no_qr", action="store_true",
                    help="无码版（站外发）：不抠码不叠码，seg6 改无微信字眼收尾，输出文件名带 _无码")
    return ap.parse_args(argv)


def main(argv=None):
    args = parse_args(argv)
    no_qr = args.no_qr
    segs = SEGS + [SEG6_NOQR if no_qr else SEG6_QR]
    suffix = "_无码" if no_qr else "_有码"
    os.makedirs(WORK, exist_ok=True)
    print("[1/4] 合成童声旁白（%s）..." % ("无码版" if no_qr else "有码版"))
    asyncio.run(synth(segs))
    seg_files, starts_ms, t = [], [], 0.0
    for name, _ in segs:
        f, d = trim_and_measure(name)
        seg_files.append(f)
        starts_ms.append(int(round(t * 1000)))
        t += d + GAP_MS / 1000.0
    print("    旁白总长 %.2fs，起点ms=%s" % (t, starts_ms))

    if no_qr:
        ov_h = ov_v = None
        print("[2/4] 无码版：跳过抠码 / 做贴片 / 叠码")
    else:
        print("[2/4] 抠小程序码 + 做贴片 ...")
        code = cut_code()
        ov_h = make_overlay(code, 200, 28, os.path.join(WORK, "overlay_h.png"))
        ov_v = make_overlay(code, 240, 36, os.path.join(WORK, "overlay_v.png"))

    pairs = [
        ("promo_video_横版_1280x720", ov_h, POS_H),
        ("promo_video_竖版_750x1334", ov_v, POS_V),
    ]
    for base, ov, pos in pairs:
        src = os.path.join(VID_DIR, base + ".mp4")
        narrated = os.path.join(WORK, base + "_旁白版.mp4")
        final = os.path.join(VID_DIR, base + "_旁白终版" + suffix + ".mp4")
        print("[3/4] 混音", base)
        mix(src, narrated, seg_files, starts_ms)
        if no_qr:
            print("[4/4] 无码版：不叠码，直出", base)
            shutil.copyfile(narrated, final)
        else:
            print("[4/4] 叠码", base)
            overlay_qr(narrated, ov, pos, final)
        print("     ->", final, os.path.getsize(final), "bytes")


if __name__ == "__main__":
    main()

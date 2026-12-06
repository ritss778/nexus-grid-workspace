#!/usr/bin/env python3
"""Draws the four demo CCTV scenes (simple illustrations, clearly labelled DEMO) -> demo/data/cam1..4.png
Needs Pillow. NEXUS-GRID WORKSPACE · Property of NEXUS-GRIDS · Author: Ritesh Vyas"""
import os
from PIL import Image, ImageDraw, ImageFont

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "data")
W, H = 960, 540
SCENES = [("Reception", (46, 64, 92), (122, 108, 96)), ("Warehouse", (58, 62, 70), (96, 90, 78)),
          ("Car park", (92, 120, 150), (70, 72, 76)), ("Server room", (20, 28, 40), (44, 50, 60))]


def font(size):
    for f in ("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"):
        if os.path.exists(f):
            return ImageFont.truetype(f, size)
    return ImageFont.load_default()


def scene(i, name, top, floor):
    im = Image.new("RGB", (W, H))
    d = ImageDraw.Draw(im)
    horizon = int(H * 0.55)
    for y in range(H):                                   # wall / sky, then floor, as soft gradients
        a, b = (top, tuple(min(255, c + 40) for c in top)) if y < horizon else (floor, tuple(max(0, c - 30) for c in floor))
        t = (y if y < horizon else y - horizon) / (horizon if y < horizon else H - horizon)
        d.line([(0, y), (W, y)], fill=tuple(int(a[k] + (b[k] - a[k]) * t) for k in range(3)))
    if name == "Reception":
        d.rectangle([300, 300, 660, 380], fill=(150, 120, 90)); d.rectangle([280, 280, 680, 305], fill=(180, 150, 115))
        d.rectangle([80, 120, 260, 300], fill=(70, 90, 120)); d.rectangle([700, 140, 880, 300], fill=(200, 200, 210))
    elif name == "Warehouse":
        for x in range(60, W, 180):
            d.rectangle([x, 160, x + 130, horizon], outline=(200, 150, 60), width=6)
            for y in range(200, horizon, 60):
                d.rectangle([x + 10, y, x + 120, y + 45], fill=(150, 110, 70))
    elif name == "Car park":
        for x in range(40, W, 160):
            d.line([(x, horizon + 20), (x - 60, H)], fill=(230, 230, 230), width=5)
        d.rounded_rectangle([200, 360, 420, 450], 18, fill=(40, 80, 160)); d.rounded_rectangle([560, 380, 780, 470], 18, fill=(170, 40, 50))
    else:
        for x in range(80, W - 80, 200):
            d.rectangle([x, 90, x + 150, horizon + 120], fill=(30, 34, 42), outline=(70, 80, 95), width=3)
            for y in range(110, horizon + 100, 26):
                d.line([(x + 15, y), (x + 135, y)], fill=(60, 66, 78), width=12)
                d.ellipse([x + 120, y - 4, x + 128, y + 4], fill=(60, 220, 120) if (x + y) % 3 else (60, 160, 255))
    bar = Image.new("RGBA", (W, 44), (0, 0, 0, 150))
    im.paste(bar, (0, 0), bar)
    d = ImageDraw.Draw(im)
    d.text((16, 9), f"CAM {i + 1:02d} · {name}", font=font(22), fill=(255, 255, 255))
    d.text((W - 360, 9), "DEMO · Aurora Trading Group", font=font(18), fill=(255, 210, 90))
    d.ellipse([W - 34, 14, W - 18, 30], fill=(255, 59, 48))
    return im


if __name__ == "__main__":
    os.makedirs(OUT, exist_ok=True)
    for i, (n, top, floor) in enumerate(SCENES):
        scene(i, n, top, floor).save(os.path.join(OUT, f"cam{i + 1}.png"), optimize=True)
    print("4 camera scenes in", OUT)

"""
Generate 3 macOS / Apple Music-style 1024x1024 icon variants for SheltBee.
Uses 2048x2048 supersampling + LANCZOS downsampling for crisp edges and smooth gradients.
"""

import math
import os
import sys
from PIL import Image, ImageChops, ImageDraw, ImageFilter

OUT_DIR = sys.argv[1] if len(sys.argv) > 1 else "."
SIZE = 1024
SS = 2048  # 2x supersample


def make_squircle_mask(size: int, margin: int = 84, power: float = 4.6) -> Image.Image:
    """Superellipse (macOS squircle) alpha mask."""
    mask = Image.new("L", (size, size), 0)
    px = mask.load()
    half = (size - 2 * margin) / 2.0
    cx = cy = (size - 1) / 2.0
    for y in range(size):
        dy = abs((y - cy) / half)
        if dy > 1.05:
            continue
        dy_p = dy ** power
        for x in range(size):
            dx = abs((x - cx) / half)
            if dx > 1.05:
                continue
            d = (dx ** power + dy_p) ** (1.0 / power)
            if d <= 0.992:
                px[x, y] = 255
            elif d < 1.008:
                alpha = int(255 * max(0.0, min(1.0, (1.008 - d) / 0.016)))
                px[x, y] = alpha
    return mask


def radial_glow(size: int, center: tuple[float, float], radius: float, color: tuple[int, int, int, int]) -> Image.Image:
    layer = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    px = layer.load()
    cx, cy = center
    r0, g0, b0, a0 = color
    r2 = radius * radius
    y0 = max(0, int(cy - radius))
    y1 = min(size, int(cy + radius) + 1)
    x0 = max(0, int(cx - radius))
    x1 = min(size, int(cx + radius) + 1)
    for y in range(y0, y1):
        dy2 = (y - cy) ** 2
        for x in range(x0, x1):
            d2 = (x - cx) ** 2 + dy2
            if d2 >= r2:
                continue
            t = 1.0 - math.sqrt(d2) / radius
            t = t * t * (3.0 - 2.0 * t)
            px[x, y] = (r0, g0, b0, int(a0 * t))
    return layer


def hex_points(cx: float, cy: float, radius: float, rotation_deg: float = -90.0) -> list[tuple[float, float]]:
    pts = []
    for i in range(6):
        ang = math.radians(rotation_deg + i * 60.0)
        pts.append((cx + radius * math.cos(ang), cy + radius * math.sin(ang)))
    return pts


def draw_rounded_poly(draw: ImageDraw.ImageDraw, pts: list[tuple[float, float]], width: int, fill=None, outline=None):
    if fill is not None:
        draw.polygon(pts, fill=fill)
    if outline is not None:
        closed = pts + [pts[0]]
        draw.line(closed, fill=outline, width=width, joint="curve")
        for x, y in pts:
            r = width / 2.0
            draw.ellipse((x - r, y - r, x + r, y + r), fill=outline)


def add_glass_sheen(base: Image.Image, mask: Image.Image) -> Image.Image:
    sheen = Image.new("RGBA", base.size, (0, 0, 0, 0))
    d = ImageDraw.Draw(sheen)
    w, h = base.size
    d.ellipse((-w * 0.15, -h * 0.45, w * 1.15, h * 0.48), fill=(255, 255, 255, 34))
    sheen = sheen.filter(ImageFilter.GaussianBlur(radius=w * 0.04))

    # Subtle top inner rim highlight
    rim = Image.new("RGBA", base.size, (0, 0, 0, 0))
    rd = ImageDraw.Draw(rim)
    rd.arc((88, 88, w - 88, h - 88), start=205, end=335, fill=(255, 255, 255, 68), width=6)
    rim = rim.filter(ImageFilter.GaussianBlur(radius=3))

    out = Image.alpha_composite(base, sheen)
    out = Image.alpha_composite(out, rim)
    out.putalpha(ImageChops.multiply(out.getchannel("A"), mask))
    return out


def make_linear_gradient(size: int, c1: tuple[int, int, int], c2: tuple[int, int, int], vertical: bool = False) -> Image.Image:
    img = Image.new("RGBA", (size, size))
    px = img.load()
    for y in range(size):
        ty = y / (size - 1)
        for x in range(size):
            tx = x / (size - 1)
            t = ty if vertical else (tx * 0.65 + ty * 0.35)
            r = int(c1[0] + (c2[0] - c1[0]) * t)
            g = int(c1[1] + (c2[1] - c1[1]) * t)
            b = int(c1[2] + (c2[2] - c1[2]) * t)
            px[x, y] = (r, g, b, 255)
    return img


def build_variant_1(mask: Image.Image) -> Image.Image:
    """Variant 1: Amber Honey — deep obsidian-indigo squircle, glowing amber-violet hexagon + dual wave."""
    bg = make_linear_gradient(SS, (17, 14, 28), (9, 9, 15))
    bg = Image.alpha_composite(bg, radial_glow(SS, (SS * 0.32, SS * 0.28), SS * 0.56, (168, 85, 247, 130)))
    bg = Image.alpha_composite(bg, radial_glow(SS, (SS * 0.68, SS * 0.72), SS * 0.58, (245, 158, 11, 145)))

    # Glowing hexagon outline
    hex_glow = Image.new("RGBA", (SS, SS), (0, 0, 0, 0))
    gd = ImageDraw.Draw(hex_glow)
    pts = hex_points(SS / 2, SS / 2, SS * 0.31)
    draw_rounded_poly(gd, pts, width=54, outline=(251, 191, 36, 150))
    hex_glow = hex_glow.filter(ImageFilter.GaussianBlur(radius=42))
    bg = Image.alpha_composite(bg, hex_glow)

    # Frosted dark hexagon fill + crisp amber-gold border
    hex_fill = Image.new("RGBA", (SS, SS), (0, 0, 0, 0))
    fd = ImageDraw.Draw(hex_fill)
    draw_rounded_poly(fd, pts, width=30, fill=(22, 18, 34, 210), outline=(255, 214, 102, 245))
    bg = Image.alpha_composite(bg, hex_fill)

    # Inner sound wave (5 sculpted pill bars in golden-amber)
    wave = Image.new("RGBA", (SS, SS), (0, 0, 0, 0))
    wd = ImageDraw.Draw(wave)
    heights = [190, 350, 480, 320, 210]
    bar_w = 56
    gap = 46
    total_w = len(heights) * bar_w + (len(heights) - 1) * gap
    start_x = (SS - total_w) / 2
    for i, bh in enumerate(heights):
        x0 = start_x + i * (bar_w + gap)
        y0 = (SS - bh) / 2
        color = (255, 224, 130, 255) if i == 2 else (245, 178, 42, 245)
        wd.rounded_rectangle((x0, y0, x0 + bar_w, y0 + bh), radius=bar_w // 2, fill=color)

    wave_glow = wave.filter(ImageFilter.GaussianBlur(radius=28))
    bg = Image.alpha_composite(bg, wave_glow)
    bg = Image.alpha_composite(bg, wave)

    return add_glass_sheen(bg, mask).resize((SIZE, SIZE), Image.Resampling.LANCZOS)


def build_variant_2(mask: Image.Image) -> Image.Image:
    """Variant 2: Violet Pulse — rich Apple Music violet-to-amber gradient, crisp white-gold honeycomb + note."""
    bg = make_linear_gradient(SS, (34, 16, 62), (14, 11, 22))
    bg = Image.alpha_composite(bg, radial_glow(SS, (SS * 0.5, SS * 0.42), SS * 0.62, (192, 132, 252, 145)))
    bg = Image.alpha_composite(bg, radial_glow(SS, (SS * 0.5, SS * 0.78), SS * 0.48, (251, 146, 60, 120)))

    # Double concentric honeycomb rings
    rings = Image.new("RGBA", (SS, SS), (0, 0, 0, 0))
    rd = ImageDraw.Draw(rings)
    outer = hex_points(SS / 2, SS / 2, SS * 0.34, rotation_deg=0.0)
    inner = hex_points(SS / 2, SS / 2, SS * 0.275, rotation_deg=0.0)
    draw_rounded_poly(rd, outer, width=22, outline=(255, 255, 255, 95))
    draw_rounded_poly(rd, inner, width=32, fill=(28, 16, 46, 175), outline=(255, 200, 87, 240))
    bg = Image.alpha_composite(bg, rings)

    # Stylized eighth note inside
    note = Image.new("RGBA", (SS, SS), (0, 0, 0, 0))
    nd = ImageDraw.Draw(note)
    cx, cy = SS / 2, SS / 2
    # Note head
    nd.ellipse((cx - 175, cy + 40, cx + 10, cy + 200), fill=(255, 255, 255, 250))
    # Stem
    nd.rounded_rectangle((cx - 42, cy - 230, cx + 14, cy + 125), radius=24, fill=(255, 255, 255, 250))
    # Flag
    nd.polygon(
        [
            (cx - 10, cy - 230),
            (cx + 165, cy - 135),
            (cx + 145, cy - 45),
            (cx - 10, cy - 130),
        ],
        fill=(255, 210, 95, 250),
    )
    note_glow = note.filter(ImageFilter.GaussianBlur(radius=26))
    bg = Image.alpha_composite(bg, note_glow)
    bg = Image.alpha_composite(bg, note)

    return add_glass_sheen(bg, mask).resize((SIZE, SIZE), Image.Resampling.LANCZOS)


def build_variant_3(mask: Image.Image) -> Image.Image:
    """Variant 3: Obsidian Note — sleek dark-chrome squircle with neon amber-gold honeycomb & wave-beamed note."""
    bg = make_linear_gradient(SS, (18, 18, 22), (8, 8, 10), vertical=True)
    bg = Image.alpha_composite(bg, radial_glow(SS, (SS * 0.25, SS * 0.22), SS * 0.45, (251, 191, 36, 95)))
    bg = Image.alpha_composite(bg, radial_glow(SS, (SS * 0.76, SS * 0.76), SS * 0.50, (139, 92, 246, 110)))

    # Gradient honeycomb tile
    hex_mask = Image.new("L", (SS, SS), 0)
    hd = ImageDraw.Draw(hex_mask)
    pts = hex_points(SS / 2, SS / 2, SS * 0.32)
    draw_rounded_poly(hd, pts, width=44, outline=255)
    hex_grad = make_linear_gradient(SS, (255, 214, 70), (168, 85, 247))
    hex_grad.putalpha(hex_mask)

    hex_glow = hex_grad.filter(ImageFilter.GaussianBlur(radius=34))
    bg = Image.alpha_composite(bg, hex_glow)
    bg = Image.alpha_composite(bg, hex_grad)

    # Beamed double-note inside
    note = Image.new("RGBA", (SS, SS), (0, 0, 0, 0))
    nd = ImageDraw.Draw(note)
    cx, cy = SS / 2, SS / 2
    # Two note heads
    nd.ellipse((cx - 210, cy + 75, cx - 50, cy + 215), fill=(255, 255, 255, 250))
    nd.ellipse((cx + 35, cy + 35, cx + 195, cy + 175), fill=(255, 255, 255, 250))
    # Two stems
    nd.rounded_rectangle((cx - 98, cy - 175, cx - 50, cy + 150), radius=20, fill=(255, 255, 255, 250))
    nd.rounded_rectangle((cx + 147, cy - 220, cx + 195, cy + 110), radius=20, fill=(255, 255, 255, 250))
    # Slanted beam
    nd.polygon(
        [
            (cx - 98, cy - 185),
            (cx + 195, cy - 235),
            (cx + 195, cy - 155),
            (cx - 98, cy - 105),
        ],
        fill=(255, 212, 85, 255),
    )

    bg = Image.alpha_composite(bg, note)
    return add_glass_sheen(bg, mask).resize((SIZE, SIZE), Image.Resampling.LANCZOS)


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    mask = make_squircle_mask(SS)
    variants = [
        ("sheltbee-icon-v1.png", build_variant_1),
        ("sheltbee-icon-v2.png", build_variant_2),
        ("sheltbee-icon-v3.png", build_variant_3),
    ]
    for name, fn in variants:
        out_path = os.path.join(OUT_DIR, name)
        fn(mask).save(out_path, "PNG")
        print(f"Generated {out_path}")


if __name__ == "__main__":
    main()

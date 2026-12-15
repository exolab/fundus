"""Draw the app icon (document + magnifier) and write packaging/icons/icon.{png,icns,ico}."""

from pathlib import Path

from PIL import Image, ImageDraw

OUT = Path(__file__).resolve().parent.parent / "packaging" / "icons"
S = 2048  # drawn at 2× and downscaled for smooth edges


def gradient(size, top, bottom):
    img = Image.new("RGB", (1, size))
    for y in range(size):
        t = y / (size - 1)
        img.putpixel((0, y), tuple(round(a + (b - a) * t) for a, b in zip(top, bottom, strict=True)))
    return img.resize((size, size))


def draw() -> Image.Image:
    canvas = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    # macOS icon grid: 824/1024 body with ~22 % corner radius.
    margin, radius = int(S * 100 / 1024), int(S * 185 / 1024)
    mask = Image.new("L", (S, S), 0)
    ImageDraw.Draw(mask).rounded_rectangle((margin, margin, S - margin, S - margin), radius, fill=255)
    canvas.paste(gradient(S, (17, 94, 89), (12, 60, 74)), (0, 0), mask)

    d = ImageDraw.Draw(canvas)
    # Page with folded corner.
    left, top, right, bottom, fold = 0.30 * S, 0.24 * S, 0.66 * S, 0.74 * S, 0.10 * S
    d.polygon(
        [(left, top), (right - fold, top), (right, top + fold), (right, bottom), (left, bottom)],
        fill=(250, 248, 242),
    )
    d.polygon([(right - fold, top), (right - fold, top + fold), (right, top + fold)], fill=(214, 208, 196))
    for i in range(6):
        y = top + 0.17 * S + i * 0.055 * S
        width = (right - left - 0.12 * S) * (0.62 if i == 5 else 1.0)
        d.rounded_rectangle(
            (left + 0.06 * S, y, left + 0.06 * S + width, y + 0.018 * S), 0.009 * S, fill=(176, 186, 190)
        )
    # Magnifier.
    cx, cy, r, ring = 0.62 * S, 0.60 * S, 0.13 * S, 0.035 * S
    d.line((cx + r * 0.62, cy + r * 0.62, 0.80 * S, 0.78 * S), fill=(242, 169, 59), width=int(0.06 * S))
    d.ellipse((cx - r, cy - r, cx + r, cy + r), fill=(222, 238, 235), outline=(242, 169, 59), width=int(ring))
    return canvas.resize((1024, 1024), Image.LANCZOS)


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    icon = draw()
    icon.save(OUT / "icon.png")
    icon.save(OUT / "icon.icns")
    icon.save(
        OUT / "icon.ico", sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)]
    )
    print(f"wrote {OUT}/icon.png, icon.icns, icon.ico")


if __name__ == "__main__":
    main()

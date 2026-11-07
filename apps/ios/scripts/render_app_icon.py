"""Renders the placeholder MyBrain app icon (1024x1024, opaque, no alpha as App Store requires).

The motif mirrors the product: a central theme node with branches growing into typed nodes,
in the design-token palette (primary #2563EB, success, purple, warning). Replace with a final
brand icon before release.

    python3 apps/ios/scripts/render_app_icon.py
"""
from pathlib import Path

from PIL import Image, ImageDraw

SIZE = 1024
OUT = Path(__file__).resolve().parents[1] / "MyBrain/Resources/Assets.xcassets/AppIcon.appiconset/AppIcon-1024.png"


def lerp(a, b, t):
    return tuple(int(a[i] + (b[i] - a[i]) * t) for i in range(3))


def main():
    image = Image.new("RGB", (SIZE, SIZE))
    top, bottom = (37, 99, 235), (30, 41, 99)
    for y in range(SIZE):
        ImageDraw.Draw(image).line([(0, y), (SIZE, y)], fill=lerp(top, bottom, y / SIZE))
    draw = ImageDraw.Draw(image)
    center = (512, 512)
    branches = [((250, 300), (16, 185, 129)), ((790, 290), (139, 92, 246)), ((240, 740), (245, 158, 11)), ((800, 730), (239, 68, 68))]
    for point, _ in branches:
        draw.line([center, point], fill=(219, 234, 254), width=28)
    for (x, y), color in branches:
        draw.ellipse([x - 92, y - 92, x + 92, y + 92], fill=(255, 255, 255))
        draw.ellipse([x - 58, y - 58, x + 58, y + 58], fill=color)
    draw.ellipse([center[0] - 150, center[1] - 150, center[0] + 150, center[1] + 150], fill=(255, 255, 255))
    draw.ellipse([center[0] - 104, center[1] - 104, center[0] + 104, center[1] + 104], fill=(37, 99, 235))
    draw.ellipse([center[0] - 44, center[1] - 44, center[0] + 44, center[1] + 44], fill=(255, 255, 255))
    OUT.parent.mkdir(parents=True, exist_ok=True)
    image.save(OUT, "PNG")
    print(OUT)


if __name__ == "__main__":
    main()

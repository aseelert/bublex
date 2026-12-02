#!/usr/bin/env python3
"""Generate favicon.ico and favicon.png from newlogo.png."""
import sys
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
LOGO_PATH = ROOT / "frontend" / "public" / "newlogo.png"
PUBLIC = ROOT / "frontend" / "public"

FAVICON_SIZES = [(16, 16), (32, 32)]


def main():
    if not LOGO_PATH.exists():
        print(f"Logo not found: {LOGO_PATH}", file=sys.stderr)
        sys.exit(1)

    img = Image.open(LOGO_PATH)
    img = img.convert("RGBA")

    # ICO with multiple sizes for broad browser support (image must be largest size)
    ico_path = PUBLIC / "favicon.ico"
    icon_32 = img.resize((32, 32), Image.Resampling.LANCZOS)
    icon_32.save(ico_path, format="ICO", sizes=[(32, 32), (16, 16)])
    print(f"Saved: {ico_path}")

    # Single 32x32 PNG for modern browsers
    png32 = img.resize((32, 32), Image.Resampling.LANCZOS)
    png_path = PUBLIC / "favicon.png"
    png32.save(png_path, "PNG")
    print(f"Saved: {png_path}")


if __name__ == "__main__":
    main()

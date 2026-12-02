#!/usr/bin/env python3
"""Replace only outer white (background/padding) with transparency.
   Only pixels in the border margin are changed; text and logo details stay unchanged."""
import sys
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
LOGO_PATH = ROOT / "frontend" / "public" / "newlogo.png"

# Pixels with R,G,B all >= this in the outer margin become transparent
WHITE_THRESHOLD = 250
# Only change pixels within this many pixels of the image edge (never touch center/text)
MARGIN_PX = 80


def main():
    if not LOGO_PATH.exists():
        print(f"Logo not found: {LOGO_PATH}", file=sys.stderr)
        sys.exit(1)

    img = Image.open(LOGO_PATH)
    img = img.convert("RGBA")
    w, h = img.size
    pixels = img.load()

    # Only touch pixels in the outer margin; center (text, logo details) is never changed
    for y in range(h):
        for x in range(w):
            dist_from_edge = min(x, w - 1 - x, y, h - 1 - y)
            if dist_from_edge > MARGIN_PX:
                continue
            r, g, b, a = pixels[x, y]
            if r >= WHITE_THRESHOLD and g >= WHITE_THRESHOLD and b >= WHITE_THRESHOLD:
                pixels[x, y] = (r, g, b, 0)

    img.save(LOGO_PATH, "PNG")
    print(f"Outer margin white → transparent (text/logo unchanged). Saved: {LOGO_PATH}")


if __name__ == "__main__":
    main()

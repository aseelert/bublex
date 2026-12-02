#!/usr/bin/env python3
"""Crop white padding from logo so the logo fills 100% of the image with no white surroundings."""
import sys
from pathlib import Path

from PIL import Image

# Project root; source = synaptic.png, output = newlogo.png for app
ROOT = Path(__file__).resolve().parent.parent
SOURCE_PATH = ROOT / "frontend" / "public" / "synaptic.png"
OUTPUT_PATH = ROOT / "frontend" / "public" / "newlogo.png"

# Pixels with R,G,B all >= this are treated as "white" border
WHITE_THRESHOLD = 250


def main():
    if not SOURCE_PATH.exists():
        print(f"Source not found: {SOURCE_PATH}", file=sys.stderr)
        sys.exit(1)

    img = Image.open(SOURCE_PATH)
    img = img.convert("RGB")
    w, h = img.size
    pixels = img.load()

    # Bounding box of non-white pixels
    x_min, y_min = w, h
    x_max, y_max = 0, 0

    for y in range(h):
        for x in range(w):
            r, g, b = pixels[x, y]
            if r < WHITE_THRESHOLD or g < WHITE_THRESHOLD or b < WHITE_THRESHOLD:
                x_min = min(x_min, x)
                y_min = min(y_min, y)
                x_max = max(x_max, x)
                y_max = max(y_max, y)

    if x_max < x_min or y_max < y_min:
        print("No non-white content found.", file=sys.stderr)
        sys.exit(1)

    # Crop to content (add 0 margin so logo is edge-to-edge)
    cropped = img.crop((x_min, y_min, x_max + 1, y_max + 1))
    cropped.save(OUTPUT_PATH, "PNG")
    print(f"Cropped to {cropped.size[0]}x{cropped.size[1]} (removed white surroundings). Saved: {OUTPUT_PATH}")


if __name__ == "__main__":
    main()

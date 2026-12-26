#!/usr/bin/env python3
"""Bake the Origin reveal texture using rsvg-convert and Pillow with WebP support."""

from array import array
from io import BytesIO
from pathlib import Path
import subprocess

from PIL import Image, ImageFilter


ASSETS = Path(__file__).resolve().parents[1] / "web" / "assets"
WIDTH, HEIGHT = 1536, 652


def pad_stroke_labels(labels, width, height):
    # Give antialiased samples beyond a stroke's solid mask the same timing.
    frontier = [index for index, label in enumerate(labels) if label]
    for _ in range(8):
        expanded = []
        for index in frontier:
            y, x = divmod(index, width)
            for ny in range(max(0, y - 1), min(height, y + 2)):
                for nx in range(max(0, x - 1), min(width, x + 2)):
                    neighbor = ny * width + nx
                    if not labels[neighbor]:
                        labels[neighbor] = labels[index]
                        expanded.append(neighbor)
        frontier = expanded


def stroke_order(mask):
    width, height = mask.size
    pixels = mask.tobytes()
    labels = array("I", [0]) * len(pixels)
    components = []

    for start, alpha in enumerate(pixels):
        if alpha < 24 or labels[start]:
            continue
        label = len(components) + 1
        labels[start] = label
        stack = [start]
        count = sum_x = sum_y = 0
        while stack:
            y, x = divmod(stack.pop(), width)
            count += 1
            sum_x += x
            sum_y += y
            for ny in range(max(0, y - 1), min(height, y + 2)):
                for nx in range(max(0, x - 1), min(width, x + 2)):
                    neighbor = ny * width + nx
                    if pixels[neighbor] >= 24 and not labels[neighbor]:
                        labels[neighbor] = label
                        stack.append(neighbor)

        x, y = sum_x / count, sum_y / count
        # The orbital mark grows first, followed by the wordmark and caption.
        group = 0 if x < width * 0.38 else 2 if y > height * 0.78 else 1
        components.append((group, x, y, label))

    pad_stroke_labels(labels, width, height)
    levels = bytearray(len(components) + 1)
    levels[0] = 255
    for index, (_, _, _, label) in enumerate(sorted(components)):
        levels[label] = round(255 * index / max(1, len(components) - 1))
    return Image.frombytes("L", mask.size, bytes(levels[label] for label in labels))


def main():
    png = subprocess.run(
        ["rsvg-convert", "-w", str(WIDTH), "-h", str(HEIGHT), str(ASSETS / "origin-logo.svg")],
        check=True,
        stdout=subprocess.PIPE,
    ).stdout
    mask = Image.open(BytesIO(png)).convert("RGBA").getchannel("A")
    # A broad rounded shoulder supports a tighter bevel along the stroke edge.
    shoulder = mask.filter(ImageFilter.GaussianBlur(6.5))
    bevel = mask.filter(ImageFilter.GaussianBlur(2.2))
    height = Image.blend(shoulder, bevel, 0.42)
    texture = Image.merge("RGB", (mask, height, stroke_order(mask)))
    texture.save(ASSETS / "origin-reveal-logo.webp", lossless=True, method=6)


if __name__ == "__main__":
    main()

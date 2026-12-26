#!/usr/bin/env python3
"""Bake the Origin reveal texture using rsvg-convert and Pillow with WebP support."""

from array import array
from heapq import heappop, heappush
from io import BytesIO
from math import sqrt
from pathlib import Path
import subprocess

from PIL import Image, ImageFilter


ASSETS = Path(__file__).resolve().parents[1] / "web" / "assets"
WIDTH, HEIGHT = 1536, 652
# Leave a beat between the orbital mark, wordmark, and caption.
STROKE_WINDOWS = ((0.0, 0.15), (0.22, 0.59), (0.71, 0.85))


def neighbors(index, width, height):
    y, x = divmod(index, width)
    for ny in range(max(0, y - 1), min(height, y + 2)):
        for nx in range(max(0, x - 1), min(width, x + 2)):
            if nx != x or ny != y:
                yield ny * width + nx, 14 if nx != x and ny != y else 10


def stroke_distances(labels, label, seed, width, height):
    # Measure the route inside the stroke so the glass flows around counters.
    distances = {seed: 0}
    frontier = [(0, seed)]
    while frontier:
        distance, index = heappop(frontier)
        if distance != distances[index]:
            continue
        for neighbor, step in neighbors(index, width, height):
            if labels[neighbor] != label:
                continue
            arrival = distance + step
            if neighbor not in distances or arrival < distances[neighbor]:
                distances[neighbor] = arrival
                heappush(frontier, (arrival, neighbor))
    return distances


def pad_stroke_times(times, width, height):
    # Give antialiased samples beyond a stroke's solid mask the same timing.
    frontier = [index for index, time in enumerate(times) if time != 255]
    for _ in range(8):
        expanded = []
        for index in frontier:
            for neighbor, _ in neighbors(index, width, height):
                if times[neighbor] == 255:
                    times[neighbor] = times[index]
                    expanded.append(neighbor)
        frontier = expanded


def stroke_arrival(mask):
    width, height = mask.size
    pixels = mask.tobytes()
    labels = array("I", [0]) * len(pixels)
    groups = [[], [], []]
    label = 0

    for start, alpha in enumerate(pixels):
        if alpha < 24 or labels[start]:
            continue
        label += 1
        labels[start] = label
        stack = [start]
        seed = start
        seed_score = float("inf")
        count = sum_x = sum_y = 0
        while stack:
            index = stack.pop()
            y, x = divmod(index, width)
            # Prefer an inlet toward the upper-left of each connected piece.
            score = x + 0.32 * y
            if score < seed_score:
                seed = index
                seed_score = score
            count += 1
            sum_x += x
            sum_y += y
            for neighbor, _ in neighbors(index, width, height):
                if pixels[neighbor] >= 24 and not labels[neighbor]:
                    labels[neighbor] = label
                    stack.append(neighbor)

        x, y = sum_x / count, sum_y / count
        # The upper arcs extend over the wordmark but belong to the orbital mark.
        if y > height * 0.86:
            group = 2
        elif x < width * 0.38 or y < height * 0.48:
            group = 0
        else:
            group = 1
        groups[group].append((x, y, label, seed))

    times = bytearray([255]) * len(pixels)
    for strokes, (start, end) in zip(groups, STROKE_WINDOWS):
        step = (end - start) / max(1, len(strokes) - 1)
        for index, (_, _, label, seed) in enumerate(sorted(strokes)):
            distances = stroke_distances(labels, label, seed, width, height)
            length = max(distances.values())
            # Short accents complete faster without squeezing all arrivals into one frame.
            travel = 0.235 * min(1.0, sqrt(length / (width * 4)))
            begin = start + index * step
            for pixel, distance in distances.items():
                times[pixel] = round(255 * (begin + travel * distance / max(1, length)))
    pad_stroke_times(times, width, height)
    return Image.frombytes("L", mask.size, bytes(times))


def main():
    png = subprocess.run(
        ["rsvg-convert", "-w", str(WIDTH), "-h", str(HEIGHT), str(ASSETS / "origin-logo.svg")],
        check=True,
        stdout=subprocess.PIPE,
    ).stdout
    mask = Image.open(BytesIO(png)).convert("RGBA").getchannel("A")
    # A broad rounded shoulder supports a tighter bevel along the stroke edge.
    shoulder = mask.filter(ImageFilter.GaussianBlur(4.0))
    bevel = mask.filter(ImageFilter.GaussianBlur(2.2))
    height = Image.blend(shoulder, bevel, 0.64)
    texture = Image.merge("RGB", (mask, height, stroke_arrival(mask)))
    texture.save(ASSETS / "origin-reveal-logo.webp", lossless=True, method=6)


if __name__ == "__main__":
    main()

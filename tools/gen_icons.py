#!/usr/bin/env python3
"""
gen_icons.py - procedural pixel-art icons and UI pieces for POPIÓŁ / BadFactions.

Run from the repo root:   python3 tools/gen_icons.py
Requires only Pillow + the standard library. Output is deterministic (seeded).

Layout of this file (top to bottom):
  1. Paths, palette and small math helpers
  2. Sprite: a tiny drawing layer on a 32x32 (or 16x16) canvas, plus `finish()`
     which applies the shared house style (grit, top-left light, 1px outline,
     NEAREST upscale). Icons only draw flat shapes; style comes from finish().
  3. Icon registry + one small function per icon (items, actions, emblems)
  4. Pixel font (5x7, with Polish diacritics) used by the title and preview
  5. UI pieces (panel, buttons, markers, cursor, noise, title)
  6. Atlas, preview sheet, main()

Emblems are drawn in a single light colour (EMBLEM) on transparency so game
code can tint them per faction (multiply). Cut-outs are drawn with `None`.
"""
from __future__ import annotations

import json
import math
import os
import random
import zlib
from typing import Callable

from PIL import Image, ImageDraw, ImageFilter, ImageChops

# --------------------------------------------------------------------------
# 1. Paths, palette, helpers
# --------------------------------------------------------------------------
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ICON_DIR = os.path.join(ROOT, "public", "assets", "icons")
UI_DIR = os.path.join(ROOT, "public", "assets", "ui")

ICON_SIZE = 64          # final icon size in px
ART_SIZE = 32           # icons are drawn at this resolution, then upscaled
SEED = 1944             # global seed; per-asset seeds derive from it + the id

# Muted post-apocalyptic palette.
OUTLINE = (24, 20, 18)
DARK = (50, 46, 42)
RUST, RUST_D, RUST_L = (150, 74, 40), (104, 50, 30), (188, 108, 62)
OLIVE, OLIVE_D, OLIVE_L = (98, 104, 58), (66, 72, 40), (136, 142, 84)
BONE, BONE_D, BONE_L = (212, 200, 168), (168, 154, 122), (232, 224, 198)
STEEL, STEEL_D, STEEL_L = (126, 132, 136), (84, 90, 96), (176, 182, 184)
RED, RED_D, RED_L = (156, 52, 42), (106, 34, 30), (194, 86, 66)
BROWN, BROWN_D, BROWN_L = (112, 80, 52), (76, 54, 36), (150, 112, 74)
WOOD, WOOD_D, WOOD_L = (134, 96, 58), (96, 66, 40), (176, 136, 88)
BRASS, BRASS_D, BRASS_L = (182, 148, 70), (128, 98, 44), (220, 192, 110)
COPPER = (172, 102, 62)
GLASS, GLASS_L = (138, 166, 162), (196, 214, 208)
GLASS_GREEN = (92, 116, 78)
WATER, WATER_L = (78, 118, 150), (130, 168, 190)
MURK = (104, 98, 56)
FLAME, FLAME_L = (226, 132, 44), (250, 206, 104)
GREEN, GREEN_D, GREEN_L = (92, 124, 60), (60, 86, 42), (130, 160, 84)
PCB = (64, 96, 62)
MEAT_RAW, MEAT_RAW_D = (176, 108, 100), (128, 72, 68)
ROAST, ROAST_L = (126, 68, 36), (170, 102, 54)
PAPER, PAPER_D = (204, 190, 150), (160, 144, 106)
EMBLEM = (244, 240, 230)  # single light colour for tintable emblems
CLEAR = None              # "colour" that erases (cut-outs)


def seed_for(name: str) -> int:
    """Stable per-asset seed (Python's hash() is salted, crc32 is not)."""
    return zlib.crc32(name.encode("utf-8")) ^ SEED


def rgba(c) -> tuple:
    if c is None:
        return (0, 0, 0, 0)
    return c if len(c) == 4 else (c[0], c[1], c[2], 255)


def shade(c, amount: int) -> tuple:
    """Lighten (+) or darken (-) an RGB(A) colour."""
    out = tuple(max(0, min(255, v + amount)) for v in c[:3])
    return out + tuple(c[3:])


def polar(cx, cy, r, deg):
    a = math.radians(deg)
    return (cx + r * math.cos(a), cy + r * math.sin(a))


def star_points(cx, cy, r_out, r_in, n, rot=-90):
    pts = []
    for i in range(n * 2):
        r = r_out if i % 2 == 0 else r_in
        pts.append(polar(cx, cy, r, rot + i * 180 / n))
    return pts


def gear_points(cx, cy, r_out, r_in, teeth):
    pts = []
    step = 360 / teeth
    for i in range(teeth):
        a = i * step
        pts += [polar(cx, cy, r_in, a - step * 0.32), polar(cx, cy, r_out, a - step * 0.2),
                polar(cx, cy, r_out, a + step * 0.2), polar(cx, cy, r_in, a + step * 0.32)]
    return pts


# --------------------------------------------------------------------------
# 2. Sprite drawing layer + house style
# --------------------------------------------------------------------------
class Sprite:
    """Flat-colour drawing surface. Coordinates are inclusive pixel coords."""

    def __init__(self, size: int = ART_SIZE):
        self.size = size
        self.img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
        self.d = ImageDraw.Draw(self.img)

    # basic shapes -------------------------------------------------------
    def rect(self, x0, y0, x1, y1, c):
        self.d.rectangle([x0, y0, x1, y1], fill=rgba(c))

    def rrect(self, x0, y0, x1, y1, r, c):
        self.d.rounded_rectangle([x0, y0, x1, y1], radius=r, fill=rgba(c))

    def ell(self, x0, y0, x1, y1, c):
        self.d.ellipse([x0, y0, x1, y1], fill=rgba(c))

    def ring(self, x0, y0, x1, y1, c, w=1):
        self.d.ellipse([x0, y0, x1, y1], outline=rgba(c), width=w)

    def chord(self, x0, y0, x1, y1, start, end, c):
        self.d.chord([x0, y0, x1, y1], start, end, fill=rgba(c))

    def pie(self, x0, y0, x1, y1, start, end, c):
        self.d.pieslice([x0, y0, x1, y1], start, end, fill=rgba(c))

    def arc(self, x0, y0, x1, y1, start, end, c, w=1):
        self.d.arc([x0, y0, x1, y1], start, end, fill=rgba(c), width=w)

    def poly(self, pts, c):
        self.d.polygon([(round(x), round(y)) for x, y in pts], fill=rgba(c))

    def line(self, pts, c, w=1):
        self.d.line([(round(x), round(y)) for x, y in pts], fill=rgba(c), width=w,
                    joint="curve" if w > 2 else None)

    def px(self, pts, c):
        for x, y in pts:
            if 0 <= x < self.size and 0 <= y < self.size:
                self.img.putpixel((x, y), rgba(c))

    # composite helpers --------------------------------------------------
    def bar(self, p0, p1, w, c):
        """Thick segment with square ends (good for handles, blades, pipes)."""
        (x0, y0), (x1, y1) = p0, p1
        L = math.hypot(x1 - x0, y1 - y0) or 1
        nx, ny = -(y1 - y0) / L * w / 2, (x1 - x0) / L * w / 2
        self.poly([(x0 + nx, y0 + ny), (x1 + nx, y1 + ny),
                   (x1 - nx, y1 - ny), (x0 - nx, y0 - ny)], c)

    def boxed(self, x0, y0, x1, y1, c, r=0, border=OUTLINE):
        """Rect with its own 1px dark border - separates overlapping parts."""
        self.rrect(x0 - 1, y0 - 1, x1 + 1, y1 + 1, r + 1 if r else 0, border)
        self.rrect(x0, y0, x1, y1, r, c)


def finish(sp: Sprite, name: str, scale: int, *, outline=True, grit=True) -> Image.Image:
    """Apply the shared house style and upscale with NEAREST."""
    img = sp.img.copy()
    n = sp.size
    src = sp.img.load()
    out = img.load()
    rng = random.Random(seed_for(name))

    def solid(x, y):
        return 0 <= x < n and 0 <= y < n and src[x, y][3] > 0

    for y in range(n):
        for x in range(n):
            r, g, b, a = src[x, y]
            if a == 0:
                continue
            c = (r, g, b)
            if grit:
                c = shade(c, rng.randint(-6, 6))
                if rng.random() < 0.05:
                    c = shade(c, -16)          # dirt speck
            # gentle diagonal light: brighter top-left, darker bottom-right
            c = shade(c, int(10 - 20 * (x + y) / (2 * n)))
            # silhouette bevel: light on top/left edges, shadow bottom/right
            if not solid(x, y - 1) or not solid(x - 1, y):
                c = shade(c, 30)
            elif not solid(x, y + 1) or not solid(x + 1, y):
                c = shade(c, -26)
            out[x, y] = c + (a,)

    if outline:
        for y in range(n):
            for x in range(n):
                if src[x, y][3] == 0 and (solid(x - 1, y) or solid(x + 1, y)
                                          or solid(x, y - 1) or solid(x, y + 1)):
                    out[x, y] = OUTLINE + (255,)
    return img.resize((n * scale, n * scale), Image.NEAREST)


def finish_emblem(sp: Sprite) -> Image.Image:
    """Emblems: force every visible pixel to the single EMBLEM colour."""
    alpha = sp.img.getchannel("A").point(lambda a: 255 if a > 0 else 0)
    img = Image.new("RGBA", sp.img.size, EMBLEM + (0,))
    img.putalpha(alpha)
    return img.resize((ICON_SIZE, ICON_SIZE), Image.NEAREST)


# --------------------------------------------------------------------------
# 3. Icon registry and icon drawings (32x32 art space, keep within 1..30)
# --------------------------------------------------------------------------
ICONS: list[tuple[str, str, Callable[[Sprite], None]]] = []   # (id, kind, fn)


def icon(name: str, kind: str = "item"):
    def wrap(fn):
        ICONS.append((name, kind, fn))
        return fn
    return wrap


# ---------- shared sub-drawings ----------
def bottle_highlight(s, x, y0, y1):
    s.rect(x, y0, x, y1, GLASS_L)


def blade(s, handle_end, tip, steel=STEEL_L, grip=BROWN):
    """A knife from handle_end to tip: grip 35%, small guard, tapered blade."""
    (x0, y0), (x1, y1) = handle_end, tip
    gx, gy = x0 + (x1 - x0) * 0.35, y0 + (y1 - y0) * 0.35
    L = math.hypot(x1 - x0, y1 - y0)
    ux, uy = (x1 - x0) / L, (y1 - y0) / L
    nx, ny = -uy, ux
    s.bar((x0, y0), (gx, gy), 4, grip)
    s.poly([(gx + nx * 2.5, gy + ny * 2.5), (x1, y1), (gx - nx * 1.5, gy - ny * 1.5)], steel)
    s.line([(gx + nx * 1.5, gy + ny * 1.5), (x1 - ux, y1 - uy)], STEEL)
    s.bar((gx - nx * 4, gy - ny * 4), (gx + nx * 4, gy + ny * 4), 2, STEEL_D)


# ---------- items ----------
@icon("canned_food")
def _(s):
    s.ell(7, 22, 24, 28, STEEL_D)
    s.rect(7, 9, 24, 25, STEEL)
    s.rect(7, 13, 24, 22, RED)
    s.rect(7, 13, 24, 13, RED_D); s.rect(7, 22, 24, 22, RED_D)
    s.rect(11, 15, 20, 20, BONE)
    s.rect(12, 16, 19, 16, RED_D); s.rect(12, 18, 17, 18, RED_D)
    s.ell(7, 5, 24, 12, STEEL_L)
    s.ell(9, 7, 22, 11, STEEL)
    s.ring(11, 8, 20, 10, STEEL_D)
    s.px([(8, 24), (9, 25), (23, 11), (22, 23), (23, 24)], RUST)


@icon("water_bottle")
def _(s):
    s.rect(13, 2, 18, 6, (64, 98, 124))
    s.rect(13, 4, 18, 4, (44, 70, 92))
    s.rect(12, 7, 19, 9, GLASS)
    s.rrect(9, 9, 22, 29, 4, GLASS)
    s.rrect(10, 15, 21, 28, 3, WATER)
    s.rect(9, 18, 22, 22, BONE)
    s.rect(11, 19, 20, 19, WATER); s.rect(11, 21, 17, 21, BONE_D)
    bottle_highlight(s, 11, 11, 16)
    s.px([(12, 25), (13, 24), (12, 26)], WATER_L)


@icon("dirty_water")
def _(s):
    s.rect(9, 5, 22, 8, RUST)
    s.rect(9, 7, 22, 7, RUST_D)
    s.rrect(8, 9, 23, 29, 3, GLASS)
    s.rrect(9, 14, 22, 28, 2, MURK)
    s.rect(9, 14, 22, 15, (128, 124, 70))
    s.px([(12, 18), (17, 20), (14, 23), (19, 25), (11, 26), (20, 17), (15, 16)], BROWN_D)
    s.px([(16, 22), (13, 20), (18, 26)], GREEN_D)
    bottle_highlight(s, 10, 10, 13)
    s.px([(24, 4), (26, 2), (5, 6)], DARK)   # flies


@icon("bandage")
def _(s):
    s.poly([(14, 17), (29, 22), (27, 28), (12, 23)], BONE_D)
    s.px([(20, 22), (21, 23), (22, 22), (23, 24), (21, 24)], RED)
    s.line([(16, 20), (26, 24)], BONE)
    s.ell(4, 5, 22, 23, BONE)
    s.ring(6, 7, 20, 21, BONE_D)
    s.ring(8, 9, 18, 19, BONE_D)
    s.ell(10, 11, 16, 17, DARK)
    s.px([(6, 10), (7, 9)], BONE_L)


@icon("medkit")
def _(s):
    s.rect(11, 5, 20, 9, STEEL_D)
    s.rect(13, 7, 18, 9, None)
    s.rrect(3, 9, 28, 27, 2, RED)
    s.rect(3, 13, 28, 13, RED_D)
    s.rect(13, 14, 18, 25, BONE)
    s.rect(9, 17, 22, 22, BONE)
    s.rect(5, 11, 6, 12, STEEL_L); s.rect(25, 11, 26, 12, STEEL_L)
    s.px([(4, 24), (5, 25), (27, 20), (26, 26)], RED_D)


@icon("antibiotics")
def _(s):
    s.rrect(6, 10, 19, 28, 2, (176, 112, 50))
    s.rect(5, 5, 20, 9, BONE)
    s.rect(5, 7, 20, 7, BONE_D)
    s.rect(6, 14, 19, 22, BONE)
    s.rect(8, 16, 17, 16, DARK); s.rect(8, 18, 14, 18, STEEL_D); s.rect(8, 20, 16, 20, STEEL_D)
    s.rect(8, 11, 8, 13, (210, 150, 80))
    # loose pills
    s.ell(21, 13, 27, 19, BONE)
    s.line([(22, 18), (26, 14)], BONE_D)
    s.rrect(20, 22, 29, 26, 2, RED)
    s.rrect(25, 22, 29, 26, 2, BONE)
    s.rect(25, 22, 25, 26, BONE)


@icon("scrap_metal")
def _(s):
    s.poly([(3, 10), (18, 4), (24, 13), (15, 21), (5, 20)], STEEL)
    for i in range(3):
        s.line([(6 + i * 4, 18 - i), (11 + i * 4, 7 - i)], STEEL_D)
    s.px([(16, 7), (18, 8), (19, 9)], RUST)
    s.boxed(12, 16, 26, 26, RUST)
    s.poly([(26, 16), (29, 14), (29, 24), (26, 26)], RUST_D)
    s.px([(14, 18), (24, 18), (14, 24), (24, 24)], DARK)
    s.px([(17, 20), (18, 21), (20, 19), (21, 23)], RUST_L)
    s.ell(5, 23, 10, 28, STEEL_L)
    s.ell(7, 25, 8, 26, DARK)


@icon("cloth")
def _(s):
    s.boxed(4, 21, 27, 27, OLIVE, r=2)
    s.boxed(5, 15, 26, 20, BONE_D, r=2)
    s.boxed(4, 8, 27, 14, RED, r=2)
    s.px([(x, 11) for x in range(7, 25, 3)], RED_L)
    s.rect(5, 23, 26, 23, OLIVE_L)
    s.rect(6, 17, 25, 17, BONE)
    s.poly([(24, 14), (28, 14), (29, 19), (26, 18)], RED_D)


@icon("wood")
def _(s):
    # log pile seen end-on: bark ring, pale heartwood, growth rings, a split
    def log(x, y):
        s.ell(x - 1, y - 1, x + 12, y + 12, OUTLINE)
        s.ell(x, y, x + 11, y + 11, BROWN_D)
        s.ell(x + 2, y + 2, x + 9, y + 9, WOOD_L)
        s.ring(x + 3, y + 3, x + 8, y + 8, WOOD)
        s.px([(x + 5, y + 5), (x + 6, y + 6)], WOOD_D)
        s.line([(x + 6, y + 2), (x + 5, y + 5)], WOOD_D)
    log(3, 17)
    log(17, 17)
    log(10, 5)


@icon("nails")
def _(s):
    def nail(x, y, length):
        s.rect(x - 2, y, x + 3, y + 1, STEEL_L)
        s.rect(x, y + 2, x + 1, y + length, STEEL)
        s.px([(x, y + length + 1)], STEEL_D)
    nail(6, 5, 20)
    nail(14, 8, 17)
    # a bent one
    s.rect(20, 4, 25, 5, STEEL_L)
    s.rect(22, 6, 23, 15, STEEL)
    s.line([(23, 15), (27, 21)], STEEL, 2)
    s.px([(27, 22)], STEEL_D)
    s.px([(7, 14), (15, 20), (22, 9)], RUST)


@icon("duct_tape")
def _(s):
    s.ell(3, 10, 28, 30, STEEL_D)
    s.rect(3, 15, 28, 20, STEEL_D)
    s.ell(3, 5, 28, 25, STEEL_L)
    s.ell(9, 10, 22, 20, BROWN_L)
    s.ell(11, 12, 20, 18, None)
    s.ring(5, 7, 26, 23, STEEL)
    s.poly([(23, 22), (28, 20), (30, 28), (26, 29)], STEEL)
    s.px([(27, 29), (29, 29)], None)


@icon("gunpowder")
def _(s):
    s.ell(6, 23, 20, 28, (52, 58, 44))
    s.rect(6, 9, 20, 26, (62, 68, 50))
    s.rect(6, 14, 20, 22, RED)
    s.poly(star_points(13, 18, 4, 1.6, 6), BONE)
    s.ell(6, 6, 20, 12, STEEL)
    s.ell(8, 8, 18, 11, STEEL_D)
    s.chord(15, 20, 30, 38, 180, 360, (46, 44, 42))     # spilled powder mound
    rng = random.Random(7)
    s.px([(rng.randint(18, 27), rng.randint(25, 28)) for _ in range(10)], STEEL_D)
    s.px([(21, 22), (22, 20), (23, 19)], (46, 44, 42))      # trickle from the tin


@icon("ammo_pistol")
def _(s):
    for x in (4, 13, 22):
        s.ell(x, 9, x + 6, 20, COPPER)
        s.rect(x, 15, x + 6, 27, BRASS)
        s.rect(x, 25, x + 6, 25, BRASS_D)
        s.rect(x + 1, 16, x + 1, 24, BRASS_L)
        s.px([(x + 2, 11)], (210, 150, 100))


@icon("ammo_rifle")
def _(s):
    for x in (5, 12, 19):
        s.poly([(x + 1, 9), (x + 2, 2), (x + 3, 9)], COPPER)
        s.rect(x + 1, 9, x + 3, 11, BRASS)
        s.poly([(x, 14), (x + 1, 11), (x + 3, 11), (x + 4, 14)], BRASS)
        s.rect(x, 14, x + 4, 27, BRASS)
        s.rect(x + 1, 14, x + 1, 22, BRASS_L)
    s.rect(3, 23, 26, 27, STEEL_D)
    s.rect(3, 23, 26, 23, STEEL)


@icon("ammo_shells")
def _(s):
    for x in (3, 12, 21):
        s.rect(x, 5, x + 6, 21, RED)
        s.rect(x, 5, x + 6, 6, RED_D)
        s.px([(x + 3, 5), (x + 1, 6), (x + 5, 6)], OUTLINE)
        s.rect(x + 1, 8, x + 1, 19, RED_L)
        s.rect(x, 21, x + 6, 28, BRASS)
        s.rect(x, 27, x + 6, 27, BRASS_D)
        s.rect(x + 1, 22, x + 1, 26, BRASS_L)


@icon("pistol")
def _(s):
    s.poly([(9, 14), (17, 14), (15, 28), (6, 28)], BROWN)
    s.px([(10, 18), (12, 20), (9, 22), (11, 24), (13, 22), (10, 26)], BROWN_D)
    s.rect(9, 14, 25, 16, STEEL_D)
    s.line([(16, 17), (16, 20), (22, 20), (22, 17)], STEEL_D)
    s.rect(18, 17, 18, 18, DARK)
    s.rect(5, 9, 28, 13, STEEL)
    s.rect(5, 9, 28, 9, STEEL_L)
    for x in (7, 9, 11):
        s.rect(x, 10, x, 12, STEEL_D)
    s.px([(6, 8), (27, 8)], STEEL_D)
    s.rect(28, 10, 28, 11, OUTLINE)


@icon("rifle")
def _(s):
    s.poly([(1, 13), (9, 12), (11, 14), (11, 19), (9, 20), (2, 23), (1, 22)], WOOD)
    s.line([(2, 21), (9, 18)], WOOD_D)
    s.rect(10, 12, 20, 17, STEEL_D)
    s.rect(10, 12, 19, 12, STEEL)
    s.poly([(13, 17), (16, 17), (15, 23), (12, 23)], WOOD_D)
    s.poly([(17, 17), (21, 17), (24, 25), (20, 26)], STEEL_D)
    s.line([(18, 18), (21, 24)], STEEL)
    s.rect(20, 13, 25, 16, WOOD)
    s.rect(20, 11, 27, 12, STEEL)
    s.rect(25, 14, 30, 15, STEEL_D)
    s.rect(28, 12, 28, 13, STEEL_D)
    s.px([(5, 15), (7, 14)], WOOD_L)


@icon("shotgun")
def _(s):
    s.poly([(1, 15), (10, 14), (12, 16), (12, 19), (4, 24), (1, 23)], WOOD_L)
    s.line([(2, 22), (10, 18)], WOOD)
    s.rect(11, 13, 16, 19, STEEL)
    s.line([(13, 20), (13, 22), (17, 22), (17, 20)], STEEL_D)
    s.rect(15, 11, 30, 12, STEEL_D)
    s.rect(15, 13, 30, 14, STEEL)
    s.rect(15, 12, 30, 12, OUTLINE)
    s.rect(17, 15, 25, 17, WOOD)
    s.rect(17, 15, 25, 15, WOOD_L)
    s.px([(30, 11), (30, 13)], OUTLINE)


@icon("knife")
def _(s):
    blade(s, (4, 28), (28, 3))
    s.px([(6, 25), (8, 23)], BRASS)


@icon("crowbar")
def _(s):
    s.line([(5, 29), (8, 27), (23, 8), (25, 5), (23, 2), (20, 3)], RED, 3)
    s.px([(11, 23), (16, 17), (19, 13)], STEEL)
    s.px([(4, 29), (20, 2)], STEEL_L)
    s.line([(9, 25), (21, 10)], RED_L)


@icon("pipe_club")
def _(s):
    s.bar((5, 28), (21, 11), 5, STEEL)
    s.bar((5, 28), (11, 21.6), 6, DARK)
    s.line([(6, 25), (10, 21)], STEEL_D)
    for p0, p1 in [((22, 5), (26, 1)), ((27, 10), (31, 11)), ((17, 6), (14, 3)), ((26, 15), (28, 18))]:
        s.line([p0, p1], STEEL_L)
    s.bar((18, 14), (26, 6), 9, RUST)
    s.bar((18, 14), (19.5, 12.5), 9, RUST_D)
    s.px([(21, 7), (24, 10), (22, 11)], DARK)
    s.line([(8, 20), (18, 10)], STEEL_L)


@icon("molotov")
def _(s):
    s.rrect(9, 16, 22, 30, 3, GLASS_GREEN)
    s.poly([(9, 18), (13, 11), (18, 11), (22, 18)], GLASS_GREEN)
    s.rect(13, 8, 18, 12, GLASS_GREEN)
    s.rrect(10, 21, 21, 29, 2, (164, 110, 44))
    s.rect(10, 21, 21, 21, (196, 146, 64))
    bottle_highlight(s, 11, 17, 26)
    s.poly([(12, 9), (19, 9), (20, 5), (16, 6), (12, 4)], BONE_D)
    s.poly([(10, 7), (9, 3), (12, 1), (14, 3), (16, 0), (19, 2), (21, 6)], FLAME)
    s.poly([(12, 6), (13, 3), (15, 5), (17, 2), (19, 6)], FLAME_L)


@icon("fuel_can")
def _(s):
    s.rect(7, 3, 19, 7, RED_D)
    s.rect(9, 4, 17, 6, None)
    s.rect(20, 2, 25, 8, STEEL_D)
    s.rect(20, 2, 25, 3, STEEL)
    s.rrect(5, 8, 26, 29, 2, RED)
    s.line([(8, 11), (23, 26)], RED_D); s.line([(23, 11), (8, 26)], RED_D)
    s.line([(9, 11), (23, 25)], RED_L); s.line([(22, 11), (8, 25)], RED_L)
    s.rect(5, 18, 26, 18, RED_D)
    s.px([(6, 27), (7, 28), (25, 10), (24, 27)], RUST)


@icon("battery")
def _(s):
    s.ell(8, 24, 23, 30, DARK)
    s.rect(8, 9, 23, 27, DARK)
    s.rect(8, 9, 23, 14, COPPER)
    s.rect(8, 14, 23, 14, BRASS_D)
    s.ell(8, 6, 23, 12, BRASS_L)
    s.rect(13, 2, 18, 8, STEEL_L)
    s.rect(13, 2, 18, 3, BONE_L)
    s.rect(13, 19, 18, 20, BONE)
    s.rect(15, 17, 16, 22, BONE)
    s.rect(9, 15, 9, 26, (80, 76, 70))


@icon("electronics")
def _(s):
    s.poly([(3, 6), (29, 6), (29, 26), (11, 26), (8, 29), (3, 29)], PCB)
    s.rect(3, 6, 29, 6, GREEN_L)
    for pts in ([(5, 9), (5, 20), (9, 24)], [(18, 18), (26, 18), (26, 24)],
                [(13, 20), (13, 24), (20, 24)], [(18, 9), (26, 9)]):
        s.line(pts, BRASS_D)
    s.rect(8, 10, 15, 16, DARK)
    s.px([(x, 9) for x in range(9, 15, 2)] + [(x, 17) for x in range(9, 15, 2)], STEEL_L)
    s.ell(19, 10, 25, 16, STEEL)
    s.line([(20, 13), (24, 13)], STEEL_D)
    s.rect(17, 20, 23, 21, BONE_D)
    s.px([(19, 20), (19, 21), (21, 20), (21, 21)], RED)
    s.px([(5, 27), (27, 8), (27, 24)], OUTLINE)


@icon("radio")
def _(s):
    s.line([(23, 11), (28, 1)], STEEL_L)
    s.px([(28, 1)], BONE)
    s.rect(9, 7, 20, 10, DARK)
    s.rect(11, 8, 18, 10, None)
    s.rect(3, 11, 28, 28, OLIVE_D)
    s.rect(5, 13, 26, 26, OLIVE)
    for y in range(15, 26, 2):
        for x in range(7, 15, 2):
            s.px([(x, y)], OLIVE_D)
    s.ell(17, 14, 24, 21, BONE)
    s.line([(20, 18), (22, 15)], RED_D)
    s.ell(17, 22, 19, 24, DARK); s.ell(22, 22, 24, 24, DARK)
    s.rect(3, 11, 28, 11, OLIVE_L)


@icon("gas_mask")
def _(s):
    s.rect(1, 10, 6, 12, DARK); s.rect(25, 10, 30, 12, DARK)
    s.ell(5, 3, 26, 26, (70, 74, 58))
    s.ell(8, 5, 23, 14, (84, 88, 70))
    for x in (7, 17):
        s.ell(x, 8, x + 7, 15, STEEL_D)
        s.ell(x + 1, 9, x + 6, 14, GLASS)
        s.px([(x + 2, 10), (x + 3, 10)], GLASS_L)
    s.ell(10, 17, 21, 28, STEEL)
    s.ring(12, 19, 19, 26, STEEL_D)
    s.ell(14, 21, 17, 24, DARK)


@icon("filter")
def _(s):
    s.rect(12, 3, 19, 9, STEEL)
    for y in (4, 6, 8):
        s.rect(12, y, 19, y, STEEL_D)
    s.ell(7, 24, 24, 30, OLIVE_D)
    s.rect(7, 10, 24, 27, OLIVE)
    s.ell(7, 7, 24, 13, OLIVE_L)
    s.ell(11, 8, 20, 12, STEEL_D)
    s.ell(13, 9, 18, 11, DARK)
    s.rect(7, 17, 24, 20, BRASS)
    s.rect(7, 18, 24, 18, OUTLINE)
    s.rect(8, 11, 8, 26, OLIVE_L)


@icon("armor_vest")
def _(s):
    s.poly([(8, 3), (13, 3), (16, 8), (19, 3), (24, 3), (26, 9), (27, 28), (5, 28), (6, 9)], OLIVE_D)
    s.ell(1, 9, 8, 19, None); s.ell(24, 9, 31, 19, None)
    s.rect(9, 3, 11, 9, BROWN); s.rect(21, 3, 23, 9, BROWN)
    s.rect(8, 13, 24, 26, OLIVE)
    s.rect(12, 13, 20, 15, DARK)
    for x in (9, 17):
        s.rect(x, 18, x + 6, 25, OLIVE_D)
        s.rect(x, 18, x + 6, 19, OLIVE_L)
        s.px([(x + 3, 20)], BRASS)
    s.rect(6, 26, 26, 27, OLIVE_D)
    s.rect(19, 7, 24, 9, STEEL_L)   # duct tape patch


@icon("backpack")
def _(s):
    s.rect(13, 3, 18, 7, BROWN_D)
    s.rect(15, 4, 16, 7, None)
    s.rrect(5, 8, 26, 29, 4, OLIVE)
    s.rrect(5, 7, 26, 16, 4, OLIVE_D)
    s.rect(5, 16, 26, 16, OUTLINE)
    s.rect(10, 12, 11, 21, BROWN); s.rect(20, 12, 21, 21, BROWN)
    s.rect(10, 19, 11, 20, BRASS); s.rect(20, 19, 21, 20, BRASS)
    s.boxed(9, 22, 22, 27, OLIVE_L, r=1)
    s.rect(9, 22, 22, 23, OLIVE)
    s.px([(7, 25), (24, 11)], OLIVE_L)


@icon("rat_meat")
def _(s):
    s.line([(8, 21), (4, 22), (2, 19), (3, 15), (7, 14)], MEAT_RAW_D)
    s.ell(6, 13, 22, 25, MEAT_RAW)
    s.poly([(19, 14), (28, 18), (29, 20), (19, 24)], MEAT_RAW)
    s.ell(17, 10, 22, 15, MEAT_RAW_D)
    s.ell(18, 11, 21, 14, (200, 140, 130))
    s.px([(24, 17)], OUTLINE)
    s.px([(29, 19)], RED_D)
    s.rect(9, 25, 10, 27, MEAT_RAW_D); s.rect(17, 25, 18, 27, MEAT_RAW_D)
    s.line([(10, 17), (16, 16)], (200, 140, 130))
    s.px([(12, 20), (15, 21), (14, 22)], RED_D)


@icon("cooked_meat")
def _(s):
    s.bar((7, 25), (16, 16), 4, BONE)
    s.ell(2, 21, 8, 27, BONE); s.ell(5, 24, 11, 30, BONE)
    s.ell(11, 3, 28, 20, ROAST)
    s.poly([(11, 13), (19, 19), (15, 22), (12, 18)], ROAST)
    s.ell(14, 5, 22, 11, ROAST_L)
    s.px([(22, 15), (24, 12), (18, 16), (25, 8)], (78, 40, 22))
    s.px([(3, 22), (6, 25)], BONE_L)


@icon("mushrooms")
def _(s):
    s.rect(4, 27, 28, 29, BROWN_D)
    s.rrect(10, 13, 15, 28, 1, BONE)
    s.chord(3, 3, 22, 23, 180, 360, RUST)
    s.rect(4, 12, 21, 13, BONE_D)
    for b in [(7, 7, 9, 9), (13, 5, 15, 7), (17, 9, 18, 10)]:
        s.ell(*b, BONE)
    s.rect(22, 21, 25, 28, BONE)
    s.chord(17, 14, 30, 28, 180, 360, BROWN_L)
    s.rect(18, 21, 29, 21, BONE_D)
    s.rect(11, 15, 11, 26, BONE_L)


@icon("herbs")
def _(s):
    def leaf(cx, cy, deg, ln=5, w=2.2):
        tip = polar(cx, cy, ln, deg)
        mid = polar(cx, cy, ln / 2, deg)
        side1 = polar(mid[0], mid[1], w, deg + 90)
        side2 = polar(mid[0], mid[1], w, deg - 90)
        s.poly([(cx, cy), side1, tip, side2], GREEN)
    s.line([(16, 29), (15, 20), (9, 5)], GREEN_D)
    s.line([(16, 29), (16, 4)], GREEN_D)
    s.line([(16, 29), (17, 20), (24, 6)], GREEN_D)
    for (cx, cy, deg) in [(13, 14, 200), (11, 9, 300), (14, 15, 260),
                          (16, 8, 230), (16, 13, 320), (16, 6, 280),
                          (20, 14, 330), (22, 9, 240), (19, 16, 280)]:
        leaf(cx, cy, deg)
    s.px([(9, 6), (15, 4), (23, 7)], GREEN_L)
    s.rect(13, 21, 19, 23, BROWN_L)
    s.rect(13, 22, 19, 22, BROWN)


@icon("vodka")
def _(s):
    s.rect(13, 2, 18, 5, RED)
    s.rect(13, 5, 18, 10, GLASS)
    s.poly([(10, 16), (13, 10), (18, 10), (21, 16)], GLASS)
    s.rrect(10, 14, 21, 29, 2, GLASS)
    s.rect(10, 18, 21, 25, BONE)
    s.rect(10, 20, 21, 21, RED)
    s.rect(12, 23, 19, 23, STEEL_D)
    s.rect(10, 16, 21, 16, GLASS_L)
    bottle_highlight(s, 12, 11, 15)
    bottle_highlight(s, 12, 26, 28)


@icon("cigarettes")
def _(s):
    for x, top in ((9, 4), (13, 7), (17, 3)):
        s.rect(x, top, x + 2, top + 14, BONE_L)
        s.rect(x, top, x + 2, top + 3, (190, 128, 70))
    s.px([(17, 2)], (120, 120, 120))
    s.rect(6, 12, 24, 29, BONE_D)
    s.rect(6, 12, 24, 13, BONE)
    s.rect(6, 17, 24, 23, RED)
    s.ell(12, 18, 18, 22, BONE)
    s.rect(14, 19, 16, 21, RED_D)


@icon("coins")
def _(s):
    for y in (24, 21, 18, 15):
        s.ell(2, y + 1, 16, y + 6, BRASS_D)
        s.ell(2, y, 16, y + 5, BRASS)
    s.ring(4, 16, 14, 19, BRASS_D)
    s.ell(15, 3, 29, 17, BRASS_L)
    s.ring(17, 5, 27, 15, BRASS_D)
    s.rect(22, 7, 22, 13, BRASS_D); s.px([(21, 8), (21, 13), (23, 13)], BRASS_D)
    s.poly(star_points(23, 24, 6.5, 5.2, 14), RED)
    s.ell(19, 20, 27, 28, BONE_D)
    s.ell(21, 22, 25, 26, BONE)


@icon("map_scrap")
def _(s):
    s.poly([(4, 5), (9, 4), (12, 6), (17, 3), (22, 5), (27, 4), (28, 10), (26, 15), (28, 21),
            (27, 27), (21, 28), (16, 26), (11, 28), (5, 27), (3, 21), (5, 15), (3, 10)], PAPER)
    s.line([(12, 5), (12, 27)], PAPER_D); s.line([(20, 4), (20, 27)], PAPER_D)
    s.line([(4, 15), (27, 15)], PAPER_D)
    s.line([(4, 11), (9, 13), (14, 9), (26, 12)], WATER)
    s.line([(6, 25), (10, 20), (15, 21), (18, 17), (22, 18)], BROWN_D)
    s.px([(7, 7), (8, 7), (16, 24), (17, 24), (24, 25)], BROWN_D)
    s.line([(21, 19), (25, 23)], RED, 2); s.line([(25, 19), (21, 23)], RED, 2)


@icon("lockpick")
def _(s):
    s.arc(15, 4, 27, 20, 180, 360, STEEL, 3)
    s.rect(15, 12, 17, 15, STEEL); s.rect(25, 12, 27, 15, STEEL)
    s.rrect(13, 14, 29, 29, 2, BRASS)
    s.rect(13, 14, 29, 15, BRASS_L)
    s.ell(19, 18, 23, 22, OUTLINE)
    s.rect(20, 21, 22, 25, OUTLINE)
    s.line([(7, 20), (20, 20)], STEEL_L)
    s.bar((1, 23), (8, 20), 3, DARK)
    s.line([(4, 26), (4, 24), (19, 24)], STEEL_D)


@icon("rope")
def _(s):
    rope, rope_d = (170, 140, 96), (112, 88, 56)
    s.line([(22, 23), (27, 27), (25, 30)], rope, 3)
    s.ell(3, 5, 28, 27, rope)
    s.ell(11, 12, 20, 20, None)
    s.ring(7, 9, 24, 23, rope_d)
    for a in range(0, 360, 24):
        p0 = polar(15.5, 16, 10.5, a)
        p1 = polar(15.5, 16, 7, a + 25)
        s.line([p0, p1], rope_d)
    s.px([(24, 30), (26, 31)], rope_d)


@icon("pot")
def _(s):
    s.arc(5, 2, 26, 24, 180, 360, STEEL_D, 1)
    s.rect(2, 15, 4, 17, STEEL_D); s.rect(27, 15, 29, 17, STEEL_D)
    s.rrect(5, 12, 26, 28, 4, STEEL)
    s.rrect(5, 22, 26, 28, 4, DARK)
    s.rect(5, 22, 26, 23, (70, 66, 62))
    s.ell(4, 9, 27, 15, STEEL_L)
    s.ell(6, 10, 25, 14, (124, 84, 50))
    s.px([(10, 12), (16, 11), (20, 13)], (164, 116, 70))
    s.rect(7, 16, 7, 21, STEEL_L)


@icon("matches")
def _(s):
    s.bar((9, 22), (16, 5), 2, WOOD_L)
    s.ell(14, 2, 18, 6, RED)
    s.bar((13, 22), (24, 8), 2, WOOD_L)
    s.ell(22, 5, 26, 9, RED)
    s.rect(3, 17, 12, 28, BROWN_L)
    s.rect(4, 18, 11, 18, BROWN)
    s.boxed(12, 17, 28, 28, BONE_D)
    s.rect(14, 19, 26, 25, RED)
    s.poly([(18, 24), (20, 20), (22, 24)], FLAME)
    s.rect(12, 27, 28, 28, DARK)


# ---------- actions / UI ----------
@icon("act_scavenge", "action")
def _(s):
    s.rect(3, 13, 22, 29, WOOD)
    for y in (18, 23):
        s.rect(3, y, 22, y, WOOD_D)
    s.line([(4, 28), (21, 14)], WOOD_D)
    s.rect(3, 13, 22, 13, WOOD_L)
    s.px([(5, 15), (20, 15), (5, 27), (20, 27)], STEEL_L)
    s.bar((17, 16), (11, 22), 3, BROWN_D)
    s.ell(14, 2, 29, 17, STEEL_D)
    s.ell(16, 4, 27, 15, GLASS)
    s.px([(18, 7), (19, 6), (18, 8)], GLASS_L)


@icon("act_rest", "action")
def _(s):
    s.rrect(3, 20, 26, 28, 3, OLIVE)
    s.rect(4, 18, 10, 23, BONE_D)
    s.ell(20, 18, 29, 28, OLIVE_D)
    s.ring(22, 20, 27, 26, OLIVE)
    s.rect(3, 20, 20, 20, OLIVE_L)
    s.line([(14, 3), (22, 3), (14, 11), (22, 11)], BONE, 2)
    s.line([(6, 10), (10, 10), (6, 14), (10, 14)], BONE)


@icon("act_craft", "action")
def _(s):
    # wrench: bottom-left ring end, open jaw top-right
    s.bar((7, 25), (22, 10), 4, STEEL)
    s.ell(2, 21, 11, 30, STEEL)
    s.ell(5, 24, 8, 27, None)
    s.ell(18, 2, 29, 13, STEEL)
    s.poly([(23, 7), (27, 1), (31, 5), (25, 9)], None)
    s.line([(9, 22), (20, 11)], STEEL_L)
    # hammer: handle bottom-right, head top-left
    s.bar((26, 27), (11, 12), 3, WOOD)
    s.bar((4, 14), (14, 4), 6, STEEL_D)
    s.bar((4, 14), (6, 12), 6, DARK)


@icon("act_trade", "action")
def _(s):
    s.rect(3, 8, 19, 11, BRASS)
    s.poly([(18, 3), (28, 9.5), (18, 16)], BRASS)
    s.rect(3, 8, 19, 8, BRASS_L)
    s.rect(12, 20, 28, 23, OLIVE_L)
    s.poly([(13, 15), (3, 21.5), (13, 28)], OLIVE_L)
    s.rect(12, 20, 28, 20, (170, 176, 110))


@icon("act_travel", "action")
def _(s):
    s.rect(14, 4, 17, 29, WOOD_D)
    s.rect(14, 4, 17, 4, WOOD)
    s.poly([(6, 6), (23, 6), (28, 9), (23, 12), (6, 12)], WOOD_L)
    s.poly([(25, 15), (8, 15), (3, 18), (8, 21), (25, 21)], WOOD)
    s.px([(15, 9), (16, 18)], STEEL_L)
    s.line([(9, 9), (20, 9)], WOOD)
    s.line([(10, 18), (21, 18)], WOOD_D)
    s.rect(9, 28, 22, 29, OLIVE_D)
    s.px([(10, 27), (12, 26), (20, 27), (21, 26)], OLIVE)


@icon("act_talk", "action")
def _(s):
    s.rrect(2, 3, 20, 16, 4, BONE)
    s.poly([(5, 15), (10, 15), (4, 21)], BONE)
    for x in (6, 10, 14):
        s.rect(x, 9, x + 1, 10, DARK)
    s.rrect(11, 12, 30, 26, 5, OUTLINE)
    s.rrect(12, 13, 29, 25, 4, STEEL_L)
    s.poly([(23, 24), (27, 24), (28, 30)], STEEL_L)
    s.rect(16, 18, 24, 19, STEEL_D)


@icon("act_attack", "action")
def _(s):
    blade(s, (4, 28), (28, 4))
    blade(s, (28, 28), (4, 4), grip=BROWN_D)
    s.px([(16, 16)], STEEL_L)


@icon("act_move", "action")
def _(s):
    # two boot prints, left one lower: wide sole, gap, heel, tread bars
    for (x, y) in ((3, 12), (17, 1)):
        s.ell(x, y, x + 10, y + 12, BONE_D)
        s.rrect(x + 2, y + 14, x + 8, y + 18, 2, BONE_D)
        for ty in (y + 3, y + 6, y + 9):
            s.rect(x + 2, ty, x + 8, ty, BROWN_L)
        s.rect(x + 3, y + 16, x + 7, y + 16, BROWN_L)


@icon("act_overwatch", "action")
def _(s):
    s.ring(3, 3, 28, 28, BONE_D, 2)
    s.rect(15, 1, 16, 11, STEEL_L); s.rect(15, 20, 16, 30, STEEL_L)
    s.rect(1, 15, 11, 16, STEEL_L); s.rect(20, 15, 30, 16, STEEL_L)
    s.rect(14, 14, 17, 17, RED)


@icon("act_reload", "action")
def _(s):
    # circular arrow (clockwise) around a single cartridge
    s.arc(3, 3, 28, 28, 200, 500, BRASS, 4)
    s.poly([(1, 13), (9, 13), (5, 20)], BRASS)       # arrow head at the 200deg end
    s.poly([(15, 7), (16, 7), (18, 12), (13, 12)], COPPER)
    s.rect(13, 12, 18, 24, BRASS_L)
    s.rect(13, 22, 18, 22, BRASS_D)
    s.rect(14, 13, 14, 20, (240, 220, 150))


@icon("act_heal", "action")
def _(s):
    s.line([(23, 8), (29, 2)], STEEL_L)
    s.bar((9, 22), (22, 9), 6, GLASS)
    s.bar((9, 22), (16, 15), 4, RED)
    s.bar((21, 10), (24, 7), 3, STEEL)
    s.bar((5, 26), (9, 22), 2, STEEL)
    s.bar((2, 23), (8, 29), 2, STEEL_D)
    s.bar((7, 18), (13, 24), 2, STEEL_D)
    s.line([(13, 14), (18, 9)], GLASS_L)


@icon("act_wait", "action")
def _(s):
    s.poly([(10, 6), (21, 6), (17, 15), (17, 16), (21, 25), (10, 25), (14, 16), (14, 15)], GLASS)
    s.poly([(11, 9), (20, 9), (16, 14), (15, 14)], BRASS_L)
    s.poly([(10, 25), (21, 25), (16, 19), (15, 19)], BRASS_L)
    s.rect(15, 15, 16, 20, BRASS)
    s.rect(8, 6, 9, 25, WOOD_D); s.rect(22, 6, 23, 25, WOOD_D)
    s.rect(6, 3, 25, 5, WOOD); s.rect(6, 26, 25, 28, WOOD)


@icon("stat_health", "action")
def _(s):
    s.ell(3, 5, 16, 18, RED)
    s.ell(15, 5, 28, 18, RED)
    s.poly([(4, 14), (27, 14), (16, 27), (15, 27)], RED)
    s.px([(7, 8), (6, 9), (8, 8)], RED_L)
    s.line([(18, 8), (15, 13), (18, 16), (15, 21)], RED_D)


@icon("stat_hunger", "action")
def _(s):
    s.line([(18, 14), (27, 3)], STEEL, 2)
    s.ell(24, 1, 29, 6, STEEL)
    s.chord(3, 6, 28, 28, 0, 180, WOOD)
    s.ell(3, 13, 28, 19, WOOD_L)
    s.ell(5, 14, 26, 18, WOOD_D)
    s.rect(11, 26, 20, 28, WOOD_D)


@icon("stat_thirst", "action")
def _(s):
    s.poly([(15.5, 2), (23, 17), (8, 17)], WATER)
    s.ell(8, 12, 23, 28, WATER)
    s.px([(11, 18), (11, 19), (12, 21), (11, 20)], WATER_L)


@icon("stat_fatigue", "action")
def _(s):
    s.ell(4, 4, 27, 27, BONE)
    s.ell(10, 1, 31, 22, None)
    s.px([(24, 22), (22, 26)], BONE)
    s.rect(26, 25, 27, 26, BONE)


@icon("stat_radiation", "action")
def _(s):
    s.ell(2, 2, 29, 29, BRASS)
    blk = (44, 40, 34)
    for a in (240, 0, 120):
        s.pie(5, 5, 26, 26, a, a + 60, blk)
    s.ell(11, 11, 20, 20, BRASS)
    s.ell(13, 13, 18, 18, blk)


@icon("stat_time", "action")
def _(s):
    s.ring(13, 0, 18, 5, BRASS, 2)
    s.rect(14, 3, 17, 5, BRASS)
    s.ell(4, 5, 27, 28, BRASS)
    s.ell(7, 8, 24, 25, BONE)
    for a in range(0, 360, 90):
        x, y = polar(15.5, 16.5, 7, a)
        s.px([(round(x), round(y))], DARK)
    s.line([(16, 17), (16, 11)], OUTLINE)
    s.line([(16, 17), (20, 19)], RED_D)


@icon("rep_up", "action")
def _(s):
    s.poly([(16, 3), (28, 15), (21, 15), (21, 28), (11, 28), (11, 15), (4, 15)], (116, 146, 76))
    s.rect(12, 16, 13, 26, (150, 176, 102))


@icon("rep_down", "action")
def _(s):
    s.poly([(16, 28), (28, 16), (21, 16), (21, 3), (11, 3), (11, 16), (4, 16)], RED)
    s.rect(12, 5, 13, 15, RED_L)


# ---------- faction emblems (single colour; None = cut-out) ----------
E = EMBLEM


@icon("emb_skull", "emblem")
def _(s):
    s.ell(5, 2, 26, 22, E)
    s.rrect(9, 17, 22, 28, 2, E)
    s.ell(8, 10, 14, 16, None); s.ell(17, 10, 23, 16, None)
    s.poly([(15, 17), (16, 17), (18, 21), (13, 21)], None)
    for x in (12, 15, 18):
        s.rect(x, 24, x, 28, None)
    s.rect(9, 23, 22, 23, None)
    s.px([(9, 19), (22, 19)], None)


@icon("emb_gear", "emblem")
def _(s):
    s.poly(gear_points(16, 16, 15, 11, 8), E)
    s.ell(8, 8, 23, 23, E)
    s.ell(11, 11, 20, 20, None)


@icon("emb_cross", "emblem")
def _(s):
    c = 15.5
    s.rect(12, 12, 19, 19, E)
    s.poly([(13, 13), (18, 13), (23, 2), (8, 2)], E)
    s.poly([(13, 18), (18, 18), (23, 29), (8, 29)], E)
    s.poly([(13, 13), (13, 18), (2, 23), (2, 8)], E)
    s.poly([(18, 13), (18, 18), (29, 23), (29, 8)], E)
    s.ell(c - 2, c - 2, c + 2, c + 2, None)


@icon("emb_crown", "emblem")
def _(s):
    s.poly([(4, 21), (4, 9), (10, 15), (16, 6), (22, 15), (28, 9), (28, 21)], E)
    s.ell(2, 5, 6, 9, E); s.ell(14, 2, 18, 6, E); s.ell(26, 5, 30, 9, E)
    s.rect(4, 22, 28, 27, E)
    s.rect(4, 21, 28, 21, None)
    for x in (9, 15, 21):
        s.rect(x, 23, x + 2, 25, None)


@icon("emb_star", "emblem")
def _(s):
    s.poly(star_points(16, 17, 15, 6, 5), E)


@icon("emb_wolf", "emblem")
def _(s):
    # front-facing wolf head: tall ears, cheek tufts, long muzzle
    s.poly([(5, 1), (12, 9), (19, 9), (26, 1), (27, 10), (30, 15), (25, 18), (21, 24),
            (18, 30), (13, 30), (10, 24), (6, 18), (1, 15), (4, 10)], E)
    s.poly([(7, 5), (11, 10), (7, 11)], None)             # inner ears
    s.poly([(24, 5), (20, 10), (24, 11)], None)
    s.poly([(8, 13), (13, 15), (12, 16), (9, 15)], None)  # slanted eyes
    s.poly([(23, 13), (18, 15), (19, 16), (22, 15)], None)
    s.line([(13, 17), (14, 25)], None)                    # muzzle sides
    s.line([(18, 17), (17, 25)], None)
    s.rect(14, 27, 17, 27, None)                          # mouth


@icon("emb_eagle", "emblem")
def _(s):
    s.poly([(13, 10), (3, 4), (2, 8), (5, 9), (2, 12), (6, 13), (3, 16), (7, 17), (5, 20), (13, 18)], E)
    s.poly([(19, 10), (29, 4), (30, 8), (27, 9), (30, 12), (26, 13), (29, 16), (25, 17), (27, 20), (19, 18)], E)
    s.ell(12, 8, 20, 22, E)
    s.ell(12, 3, 18, 9, E)
    s.poly([(17, 4), (22, 6), (18, 8)], E)
    s.poly([(12, 21), (20, 21), (22, 29), (16, 26), (10, 29)], E)
    s.px([(15, 5)], None)
    s.line([(12, 22), (10, 25)], E, 2); s.line([(20, 22), (22, 25)], E, 2)
    s.line([(13, 13), (16, 16), (19, 13)], None)


@icon("emb_tower", "emblem")
def _(s):
    s.rect(9, 9, 22, 27, E)
    s.rect(7, 4, 24, 9, E)
    for x in (10, 15, 20):
        s.rect(x, 4, x + 1, 6, None)
    s.rect(6, 26, 25, 29, E)
    s.rect(14, 22, 17, 29, None); s.ell(14, 20, 17, 24, None)
    s.rect(15, 13, 16, 16, None)
    s.rect(9, 10, 22, 10, None)


@icon("emb_flame", "emblem")
def _(s):
    s.poly([(16, 1), (20, 7), (25, 11), (26, 18), (23, 25), (18, 29), (13, 29), (8, 25), (6, 19),
            (8, 12), (11, 16), (12, 8)], E)
    s.poly([(16, 14), (19, 19), (20, 24), (16, 27), (12, 24), (13, 19)], None)


@icon("emb_hammer", "emblem")
def _(s):
    # war hammer, diagonal: handle bottom-left, head (perpendicular) top-right
    s.bar((3, 29), (20, 12), 4, E)
    s.ell(1, 26, 6, 31, E)                               # pommel
    s.bar((12, 5), (27, 20), 9, E)                       # head block
    s.bar((14, 3), (11, 6), 9, E)                        # flared striking faces
    s.bar((29, 18), (26, 21), 9, E)
    s.px([(17, 9), (18, 10), (21, 13), (22, 14)], None)  # rivets through the head


@icon("emb_eye", "emblem")
def _(s):
    top = [(x, 16 - 10 * math.sin(math.pi * (x - 1) / 29)) for x in range(1, 31)]
    bot = [(x, 16 + 10 * math.sin(math.pi * (x - 1) / 29)) for x in range(30, 0, -1)]
    s.poly(top + bot, E)
    s.ell(9, 9, 22, 22, None)
    s.ell(11, 11, 20, 20, E)
    s.ell(13, 13, 18, 18, None)
    s.rect(14, 14, 15, 15, E)


@icon("emb_leaf", "emblem")
def _(s):
    pts_l, pts_r = [], []
    for i in range(0, 25):
        t = i / 24
        w = 10 * math.sin(math.pi * t) * (1 - 0.25 * t)
        cx, cy = 16 + (t - 0.5) * 6, 26 - t * 24
        pts_l.append((cx - w, cy)); pts_r.append((cx + w, cy))
    s.poly(pts_l + pts_r[::-1], E)
    s.line([(14, 27), (17, 5)], None)
    for y in (10, 15, 20):
        s.line([(16 - (y - 15) * 0.12, y), (10, y - 4)], None)
        s.line([(16 - (y - 15) * 0.12, y), (22, y - 4)], None)
    s.bar((13, 31), (15, 26), 2, E)


@icon("emb_shield", "emblem")
def _(s):
    s.poly([(4, 3), (27, 3), (27, 14), (24, 22), (16, 29), (15, 29), (7, 22), (4, 14)], E)
    s.poly([(6, 5), (25, 5), (25, 14), (22, 21), (16, 27), (15, 27), (9, 21), (6, 14)], None)
    s.poly([(8, 7), (23, 7), (23, 14), (20, 20), (16, 24), (15, 24), (11, 20), (8, 14)], E)
    s.line([(8, 7), (23, 22)], None, 2)


@icon("emb_sword", "emblem")
def _(s):
    s.poly([(14, 4), (16, 1), (17, 1), (19, 4), (19, 20), (14, 20)], E)
    s.line([(16, 5), (16, 18)], None)
    s.rect(8, 20, 25, 22, E)
    s.rect(15, 23, 18, 27, E)
    s.ell(14, 27, 19, 31, E)


@icon("emb_radiation", "emblem")
def _(s):
    for a in (240, 0, 120):
        s.pie(2, 2, 29, 29, a, a + 60, E)
    s.ell(10, 10, 21, 21, None)
    s.ell(13, 13, 18, 18, E)


@icon("emb_wheel", "emblem")
def _(s):
    s.ell(2, 2, 29, 29, E)
    s.ell(6, 6, 25, 25, None)
    for a in range(0, 360, 45):
        s.line([(15.5, 15.5), polar(15.5, 15.5, 12, a)], E)
    s.ell(12, 12, 19, 19, E)
    s.ell(14, 14, 17, 17, None)


# --------------------------------------------------------------------------
# 4. Pixel font: 5x7 glyphs, rows 0..6 cap height, rows 7..8 descenders,
#    rows -3..-2 (uppercase) / -1..0 (lowercase) for accents.
# --------------------------------------------------------------------------
_FONT_SRC = """
A .###. #...# #...# ##### #...# #...# #...#
B ####. #...# #...# ####. #...# #...# ####.
C .###. #...# #.... #.... #.... #...# .###.
D ####. #...# #...# #...# #...# #...# ####.
E ##### #.... #.... ####. #.... #.... #####
F ##### #.... #.... ####. #.... #.... #....
G .###. #...# #.... #.### #...# #...# .####
H #...# #...# #...# ##### #...# #...# #...#
I .###. ..#.. ..#.. ..#.. ..#.. ..#.. .###.
J ..### ...#. ...#. ...#. #..#. #..#. .##..
K #...# #..#. #.#.. ##... #.#.. #..#. #...#
L #.... #.... #.... #.... #.... #.... #####
M #...# ##.## #.#.# #.#.# #...# #...# #...#
N #...# #...# ##..# #.#.# #..## #...# #...#
O .###. #...# #...# #...# #...# #...# .###.
P ####. #...# #...# ####. #.... #.... #....
Q .###. #...# #...# #...# #.#.# #..#. .##.#
R ####. #...# #...# ####. #.#.. #..#. #...#
S .#### #.... #.... .###. ....# ....# ####.
T ##### ..#.. ..#.. ..#.. ..#.. ..#.. ..#..
U #...# #...# #...# #...# #...# #...# .###.
V #...# #...# #...# #...# #...# .#.#. ..#..
W #...# #...# #...# #.#.# #.#.# #.#.# .#.#.
X #...# #...# .#.#. ..#.. .#.#. #...# #...#
Y #...# #...# .#.#. ..#.. ..#.. ..#.. ..#..
Z ##### ....# ...#. ..#.. .#... #.... #####
Ł .#... .#... .#.#. .##.. ##... .#... .####
0 .###. #...# #..## #.#.# ##..# #...# .###.
1 ..#.. .##.. ..#.. ..#.. ..#.. ..#.. .###.
2 .###. #...# ....# ...#. ..#.. .#... #####
3 ####. ....# ....# .###. ....# ....# ####.
4 ...#. ..##. .#.#. #..#. ##### ...#. ...#.
5 ##### #.... ####. ....# ....# #...# .###.
6 ..##. .#... #.... ####. #...# #...# .###.
7 ##### ....# ...#. ..#.. .#... .#... .#...
8 .###. #...# #...# .###. #...# #...# .###.
9 .###. #...# #...# .#### ....# ...#. .##..
a ..... ..... .###. ....# .#### #...# .####
b #.... #.... ####. #...# #...# #...# ####.
c ..... ..... .###. #.... #.... #.... .###.
d ....# ....# .#### #...# #...# #...# .####
e ..... ..... .###. #...# ##### #.... .###.
f ..##. .#... .#... ###.. .#... .#... .#...
g ..... ..... .#### #...# #...# #...# .#### ....# .###.
h #.... #.... ####. #...# #...# #...# #...#
i ..#.. ..... .##.. ..#.. ..#.. ..#.. .###.
j ...#. ..... ..##. ...#. ...#. ...#. ...#. #..#. .##..
k #.... #.... #..#. #.#.. ##... #.#.. #..#.
l .##.. ..#.. ..#.. ..#.. ..#.. ..#.. .###.
ł .##.. ..#.. ..##. .##.. ..#.. ..#.. .###.
m ..... ..... ##.#. #.#.# #.#.# #.#.# #...#
n ..... ..... ####. #...# #...# #...# #...#
o ..... ..... .###. #...# #...# #...# .###.
p ..... ..... ####. #...# #...# #...# ####. #.... #....
q ..... ..... .#### #...# #...# #...# .#### ....# ....#
r ..... ..... #.##. ##..# #.... #.... #....
s ..... ..... .#### #.... .###. ....# ####.
t .#... .#... ###.. .#... .#... .#..# ..##.
u ..... ..... #...# #...# #...# #..## .##.#
v ..... ..... #...# #...# #...# .#.#. ..#..
w ..... ..... #...# #...# #.#.# #.#.# .#.#.
x ..... ..... #...# .#.#. ..#.. .#.#. #...#
y ..... ..... #...# #...# #...# #...# .#### ....# .###.
z ..... ..... ##### ...#. ..#.. .#... #####
_ ..... ..... ..... ..... ..... ..... ..... #####
. ..... ..... ..... ..... ..... ..... ..#..
, ..... ..... ..... ..... ..... ..#.. ..#.. .#...
· ..... ..... ..... ..#.. ..... ..... .....
- ..... ..... ..... .###. ..... ..... .....
: ..... ..... ..#.. ..... ..... ..#.. .....
! ..#.. ..#.. ..#.. ..#.. ..#.. ..... ..#..
? .###. #...# ....# ...#. ..#.. ..... ..#..
/ ....# ....# ...#. ..#.. .#... #.... #....
' ..#.. ..#.. ..... ..... ..... ..... .....
"""

# Polish letters built from a base glyph + a mark: (base, mark)
_COMPOSITES = {
    "Ą": ("A", "ogonek"), "Ć": ("C", "acute"), "Ę": ("E", "ogonek"), "Ń": ("N", "acute"),
    "Ó": ("O", "acute"), "Ś": ("S", "acute"), "Ź": ("Z", "acute"), "Ż": ("Z", "dot"),
    "ą": ("a", "ogonek"), "ć": ("c", "acute"), "ę": ("e", "ogonek"), "ń": ("n", "acute"),
    "ó": ("o", "acute"), "ś": ("s", "acute"), "ź": ("z", "acute"), "ż": ("z", "dot"),
}
_MARKS = {  # (col, row) cells, rows relative to the glyph top
    "acute": [(3, 0), (2, 1)],
    "dot": [(2, 0)],
    "ogonek": [(3, 7), (4, 8)],
}
# How far each mark is lifted so a one-row gap separates it from the letter
# (upper case starts at row 0, lower case x-height at row 2).
_MARK_LIFT = {  # mark: (upper, lower)
    "acute": (-3, -1),
    "dot": (-2, 0),
    "ogonek": (0, 0),
}


def _parse_font():
    glyphs = {}
    for line in _FONT_SRC.strip().splitlines():
        ch, *rows = line.split(" ")
        cells = [(x, y) for y, row in enumerate(rows) for x, v in enumerate(row) if v == "#"]
        glyphs[ch] = cells
    glyphs[" "] = []
    for ch, (base, mark) in _COMPOSITES.items():
        lift = _MARK_LIFT[mark][0 if base.isupper() else 1]
        glyphs[ch] = glyphs[base] + [(x, y + lift) for x, y in _MARKS[mark]]
    return glyphs


FONT = _parse_font()
GLYPH_W, ADVANCE = 5, 6


def text_cells(text: str):
    """Yield (glyph_index, col, row, x_cell) for every lit cell of `text`."""
    x = 0
    for i, ch in enumerate(text):
        cells = FONT.get(ch, FONT["?"])
        for cx, cy in cells:
            yield i, cx, cy, x + cx
        x += 4 if ch == " " else ADVANCE


def text_width(text: str, scale: int = 1) -> int:
    w = sum(4 if ch == " " else ADVANCE for ch in text) - 1
    return max(0, w) * scale


def draw_text(img, text, x, y, scale, color):
    """Draw `text` with its cap-top at (x, y). Accents need 3*scale px above."""
    d = ImageDraw.Draw(img)
    for _, _, cy, xc in text_cells(text):
        d.rectangle([x + xc * scale, y + cy * scale,
                     x + xc * scale + scale - 1, y + cy * scale + scale - 1], fill=color)


# --------------------------------------------------------------------------
# 5. UI pieces
# --------------------------------------------------------------------------
def build_panel() -> Image.Image:
    """96x96 9-slice: riveted weathered-metal frame, 24px borders.
    Edges vary only perpendicular to their length so they stretch cleanly;
    rivets, rust and scratches live in the 24x24 corners."""
    S, B = 96, 24
    FRAME = 16                       # visible metal width; 16..23 is inner lip/fill
    INNER = (18, 18, 20, 218)
    img = Image.new("RGBA", (S, S))
    px = img.load()
    base = (72, 74, 74)
    for y in range(S):
        for x in range(S):
            d = min(x, y, S - 1 - x, S - 1 - y)
            top_left = (d == x or d == y) and not (d == S - 1 - x or d == S - 1 - y)
            if d == 0:
                c = OUTLINE + (255,)
            elif d <= 2:
                c = shade(base, 34 if top_left else -26) + (255,)
            elif d < FRAME - 3:
                band = (d * 7) % 5 - 2              # brushed bands across the edge
                c = shade(base, band * 2 + (4 if d < 6 else 0)) + (255,)
            elif d < FRAME - 1:
                c = shade(base, -28 if top_left else 24) + (255,)   # recessed inner bevel
            elif d < FRAME:
                c = OUTLINE + (255,)
            elif d < FRAME + 2:
                c = (10, 10, 12, 235)                               # inner shadow lip
            else:
                c = INNER
            px[x, y] = c

    rng = random.Random(seed_for("panel"))
    d = ImageDraw.Draw(img)
    for cx, cy in ((0, 0), (S - B, 0), (0, S - B), (S - B, S - B)):
        # corner plate, slightly lighter, with bevel
        x0, y0 = cx + (3 if cx == 0 else 5), cy + (3 if cy == 0 else 5)
        d.rectangle([x0, y0, x0 + 15, y0 + 15], fill=shade(base, 12) + (255,))
        d.line([(x0, y0), (x0 + 15, y0)], fill=shade(base, 40) + (255,))
        d.line([(x0, y0), (x0, y0 + 15)], fill=shade(base, 40) + (255,))
        d.line([(x0, y0 + 15), (x0 + 15, y0 + 15)], fill=shade(base, -30) + (255,))
        d.line([(x0 + 15, y0), (x0 + 15, y0 + 15)], fill=shade(base, -30) + (255,))
        # rivet
        rx, ry = x0 + 7, y0 + 7
        d.ellipse([rx - 3, ry - 3, rx + 3, ry + 3], fill=OUTLINE + (255,))
        d.ellipse([rx - 2, ry - 2, rx + 2, ry + 2], fill=(132, 132, 126, 255))
        d.point([(rx - 1, ry - 1)], fill=(200, 198, 186, 255))
        # rust bloom + scratches
        for _ in range(26):
            x = x0 + rng.randint(0, 15); y = y0 + rng.randint(0, 15)
            r, g, b, a = px[x, y]
            px[x, y] = (min(255, r + 40), g + 2, max(0, b - 20), a)
        for _ in range(2):
            x = x0 + rng.randint(1, 10); y = y0 + rng.randint(1, 12)
            d.line([(x, y), (x + rng.randint(3, 5), y + rng.randint(-2, 2))],
                   fill=shade(base, 46) + (255,))
    return img


def build_button(hover: bool) -> Image.Image:
    """96x32 9-slice button, 8px borders. Colour depends only on y (and the
    1-3px rim), so every slice stretches without seams."""
    W, H = 96, 32
    base = (104, 86, 56) if hover else (70, 72, 62)
    rim_hi = 44 if hover else 30
    img = Image.new("RGBA", (W, H))
    px = img.load()
    for y in range(H):
        for x in range(W):
            d = min(x, y, W - 1 - x, H - 1 - y)
            top_left = d in (x, y) and d not in (W - 1 - x, H - 1 - y)
            grad = int(14 - 28 * y / H)
            if d == 0:
                c = OUTLINE
            elif d == 1:
                c = shade(base, rim_hi if top_left else -30)
            elif d == 2:
                c = shade(base, grad - 16)
            else:
                c = shade(base, grad)
            px[x, y] = c + (255,)
    for cx, cy in ((4, 4), (W - 5, 4), (4, H - 5), (W - 5, H - 5)):
        px[cx, cy] = OUTLINE + (255,)
        px[cx - 1, cy - 1] = shade(base, 50) + (255,)
    if hover:
        for x in range(3, W - 3):  # warm glowing top edge
            px[x, 2] = (212, 150, 80, 255)
    return img


def build_marker(kind: str) -> Image.Image:
    s = Sprite(16)
    if kind == "player":
        s.poly([(8, 1), (14, 14), (8, 10), (2, 14)], BRASS_L)
        s.poly([(8, 1), (8, 10), (2, 14)], (240, 216, 140))
    elif kind == "settlement":
        s.rect(2, 9, 2, 14, WOOD); s.rect(13, 9, 13, 14, WOOD)
        s.poly([(2, 7), (8, 1), (14, 7)], RUST)
        s.rect(3, 7, 12, 14, BONE_D)
        s.rect(7, 10, 8, 14, OUTLINE)
        s.rect(4, 9, 5, 10, (226, 176, 80))
    elif kind == "poi":
        s.ell(3, 1, 13, 11, STEEL_L)
        s.poly([(4, 8), (12, 8), (8, 15)], STEEL_L)
        s.ell(6, 4, 10, 8, DARK)
    elif kind == "danger":
        s.poly([(8, 1), (15, 14), (1, 14)], RED)
        s.rect(7, 5, 8, 10, BONE_L)
        s.rect(7, 12, 8, 13, BONE_L)
    return finish(s, "marker_" + kind, 2, grit=False)


def build_cursor() -> Image.Image:
    """32x32 arrow cursor; hotspot at (2, 2)."""
    s = Sprite(16)
    s.poly([(1, 1), (1, 12), (4, 9), (6, 14), (8, 13), (6, 8), (10, 8)], BONE_L)
    s.line([(2, 3), (2, 9)], (255, 250, 236))
    return finish(s, "cursor", 2, grit=False)


def build_noise() -> Image.Image:
    """256x256 tileable grime: per-pixel grain + wrapped blotches + scratches."""
    S = 256
    rng = random.Random(seed_for("noise"))
    # low-frequency blotches: tile a small random grid 3x3, blur, take the centre
    small = Image.new("L", (16, 16))
    small.putdata([rng.randint(0, 255) for _ in range(256)])
    big = Image.new("L", (48, 48))
    for i in range(3):
        for j in range(3):
            big.paste(small, (i * 16, j * 16))
    blot = big.resize((S * 3, S * 3), Image.BICUBIC).crop((S, S, 2 * S, 2 * S))
    blot_px = blot.load()

    img = Image.new("RGBA", (S, S))
    px = img.load()
    for y in range(S):
        for x in range(S):
            grain = rng.random()
            b = blot_px[x, y] / 255
            if grain > 0.985:
                px[x, y] = (214, 204, 178, 26)                 # light dust speck
            else:
                a = int(6 + 22 * b * b + grain * 14)
                px[x, y] = (14, 12, 10, a)
    d = ImageDraw.Draw(img)
    for _ in range(14):                                         # wrapped scratches
        x, y = rng.randint(0, S), rng.randint(0, S)
        dx, dy = rng.randint(-40, 40), rng.randint(-12, 12)
        col = (200, 190, 166, 18) if rng.random() < 0.5 else (8, 6, 4, 40)
        for ox in (-S, 0, S):
            for oy in (-S, 0, S):
                d.line([(x + ox, y + oy), (x + dx + ox, y + dy + oy)], fill=col)
    return img


def build_title() -> Image.Image:
    """1024x256 logo: 'POPIÓŁ' in cracked rusty stencil blocks + subtitle."""
    W, H, CELL = 1024, 256, 20
    word = "POPIÓŁ"
    rng = random.Random(seed_for("title"))
    tw = text_width(word, CELL)
    x0, y0 = (W - tw) // 2, 66          # 3 cells of headroom for the Ó accent

    # 1) letter mask from cells
    mask = Image.new("L", (W, H), 0)
    md = ImageDraw.Draw(mask)
    lit = {}
    for gi, cx, cy, xc in text_cells(word):
        lit[(gi, cx, cy)] = xc
        md.rectangle([x0 + xc * CELL, y0 + cy * CELL,
                      x0 + xc * CELL + CELL - 1, y0 + cy * CELL + CELL - 1], fill=255)

    # 2) stencil bridges: cut long vertical runs at mid-height and long
    #    horizontal runs at their middle, like a spray-paint stencil
    GAP = 5
    for (gi, cx, cy), xc in lit.items():
        up, down = (gi, cx, cy - 1) in lit, (gi, cx, cy + 1) in lit
        left, right = (gi, cx - 1, cy) in lit, (gi, cx + 1, cy) in lit
        px0, py0 = x0 + xc * CELL, y0 + cy * CELL
        if cy == 3 and up and down and not (left and right):
            md.rectangle([px0, py0 + CELL // 2 - GAP // 2, px0 + CELL - 1, py0 + CELL // 2 + GAP // 2], fill=0)
        if cx == 2 and left and right and not (up or down) and cy in (0, 6):
            md.rectangle([px0 + CELL // 2 - GAP // 2, py0, px0 + CELL // 2 + GAP // 2, py0 + CELL - 1], fill=0)

    # 3) cracks (jagged random walks) and chipped edges
    for _ in range(16):
        x = x0 + rng.randint(0, tw); y = y0 + rng.randint(0, 7 * CELL)
        ang = rng.uniform(0, math.tau)
        pts = [(x, y)]
        for _ in range(rng.randint(4, 9)):
            ang += rng.uniform(-0.9, 0.9)
            x += math.cos(ang) * rng.randint(5, 11); y += math.sin(ang) * rng.randint(5, 11)
            pts.append((x, y))
        md.line(pts, fill=0, width=rng.choice((1, 2, 2, 3)))
    for _ in range(140):
        x = x0 + rng.randint(-4, tw + 4); y = y0 + rng.randint(-2 * CELL, 7 * CELL)
        r = rng.randint(2, 6)
        if mask.getpixel((min(W - 1, max(0, x)), min(H - 1, max(0, y)))) == 255:
            md.polygon([(x + rng.randint(-r, r), y + rng.randint(-r, r)) for _ in range(4)], fill=0)

    # 4) paint: bone at the top fading to rust, noisy, with rust drips
    paint = Image.new("RGBA", (W, H))
    pp = paint.load()
    top_c, bot_c = (222, 206, 166), (150, 74, 38)
    drip = [rng.random() < 0.08 for _ in range(W)]
    for y in range(H):
        t = min(1.0, max(0.0, (y - y0) / (7 * CELL)))
        t = t * t
        base = tuple(int(top_c[i] + (bot_c[i] - top_c[i]) * t) for i in range(3))
        for x in range(W):
            c = shade(base, rng.randint(-14, 10))
            if drip[x] and y > y0 + CELL:
                c = shade((126, 58, 30), rng.randint(-10, 10))
            pp[x, y] = c + (255,)
    paint.putalpha(mask)

    # bevel: light where the pixel above-left is empty, dark below-right
    shift_dn = ImageChops.offset(mask, 2, 2)
    shift_up = ImageChops.offset(mask, -2, -2)
    hi = ImageChops.subtract(mask, shift_dn)
    lo = ImageChops.subtract(mask, shift_up)
    light = Image.new("RGBA", (W, H), (248, 238, 210, 0)); light.putalpha(hi.point(lambda v: v * 0.55))
    darkl = Image.new("RGBA", (W, H), (40, 20, 10, 0)); darkl.putalpha(lo.point(lambda v: v * 0.6))

    # 5) compose: outline, drop shadow, paint, bevel, ash
    out = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    outline = mask.filter(ImageFilter.MaxFilter(5))
    shadow = ImageChops.offset(outline, 7, 8).point(lambda v: v * 0.6)
    out.paste(Image.new("RGBA", (W, H), (0, 0, 0, 255)), (0, 0), shadow)
    out.paste(Image.new("RGBA", (W, H), OUTLINE + (255,)), (0, 0), outline)
    out.alpha_composite(paint)
    out.alpha_composite(light)
    out.alpha_composite(darkl)

    ash = Image.new("RGBA", (W, H))
    ad = ImageDraw.Draw(ash)
    for _ in range(170):
        x, y = rng.randint(20, W - 20), rng.randint(4, H - 50)
        r = rng.choice((1, 1, 2, 2, 3))
        g = rng.randint(120, 190)
        ad.rectangle([x, y, x + r, y + r], fill=(g, g - 6, g - 14, rng.randint(60, 150)))
    out.alpha_composite(ash)

    # 6) subtitle in the pixel font
    sub = "WARSZAWA · po końcu"
    sc = 3
    sx = (W - text_width(sub, sc)) // 2
    sy = y0 + 7 * CELL + 14
    draw_text(out, sub, sx + 2, sy + 2, sc, (0, 0, 0, 200))
    draw_text(out, sub, sx, sy, sc, (200, 188, 156, 255))
    # thin rust rules either side of the subtitle
    d = ImageDraw.Draw(out)
    ry = sy + 3 * sc
    d.rectangle([x0, ry, sx - 18, ry + 2], fill=RUST + (220,))
    d.rectangle([sx + text_width(sub, sc) + 18, ry, x0 + tw, ry + 2], fill=RUST + (220,))
    return out


# --------------------------------------------------------------------------
# 6. Atlas, preview, main
# --------------------------------------------------------------------------
def render_icons() -> dict[str, Image.Image]:
    out = {}
    for name, kind, fn in ICONS:
        sp = Sprite(ART_SIZE)
        fn(sp)
        if kind == "emblem":
            out[name] = finish_emblem(sp)
        else:
            out[name] = finish(sp, name, ICON_SIZE // ART_SIZE)
    return out


def build_atlas(icons: dict[str, Image.Image], cols: int = 10):
    rows = math.ceil(len(icons) / cols)
    atlas = Image.new("RGBA", (cols * ICON_SIZE, rows * ICON_SIZE), (0, 0, 0, 0))
    frames = {}
    for i, (name, im) in enumerate(icons.items()):
        x, y = (i % cols) * ICON_SIZE, (i // cols) * ICON_SIZE
        atlas.paste(im, (x, y))
        frames[name] = {"x": x, "y": y, "w": ICON_SIZE, "h": ICON_SIZE}
    return atlas, frames


def build_preview(icons: dict[str, Image.Image], cols: int = 10) -> Image.Image:
    CW, CH = 104, 92
    rows = math.ceil(len(icons) / cols)
    sheet = Image.new("RGBA", (cols * CW, rows * CH), (36, 34, 32, 255))
    d = ImageDraw.Draw(sheet)
    for i, (name, im) in enumerate(icons.items()):
        cx, cy = (i % cols) * CW, (i // cols) * CH
        ix, iy = cx + (CW - ICON_SIZE) // 2, cy + 6
        for ty in range(0, ICON_SIZE, 8):          # checker shows transparency
            for tx in range(0, ICON_SIZE, 8):
                if (tx + ty) // 8 % 2:
                    d.rectangle([ix + tx, iy + ty, ix + tx + 7, iy + ty + 7], fill=(46, 44, 42, 255))
        sheet.alpha_composite(im, (ix, iy))
        draw_text(sheet, name, cx + (CW - text_width(name)) // 2, cy + 76, 1, (210, 200, 170, 255))
    return sheet


def main():
    os.makedirs(ICON_DIR, exist_ok=True)
    os.makedirs(UI_DIR, exist_ok=True)

    icons = render_icons()
    for name, im in icons.items():
        im.save(os.path.join(ICON_DIR, f"{name}.png"))
    atlas, frames = build_atlas(icons)
    atlas.save(os.path.join(ICON_DIR, "atlas.png"))
    with open(os.path.join(ICON_DIR, "atlas.json"), "w", encoding="utf-8") as f:
        json.dump(frames, f, indent=1)
    build_preview(icons).save(os.path.join(ICON_DIR, "preview.png"))

    ui = {
        "panel.png": build_panel(),
        "button.png": build_button(False),
        "button_hover.png": build_button(True),
        "map_marker_player.png": build_marker("player"),
        "map_marker_settlement.png": build_marker("settlement"),
        "map_marker_poi.png": build_marker("poi"),
        "map_marker_danger.png": build_marker("danger"),
        "cursor.png": build_cursor(),
        "noise.png": build_noise(),
        "title.png": build_title(),
    }
    for fname, im in ui.items():
        im.save(os.path.join(UI_DIR, fname))

    kinds = {}
    for _, kind, _ in ICONS:
        kinds[kind] = kinds.get(kind, 0) + 1
    print(f"icons: {len(icons)} ({', '.join(f'{v} {k}s' for k, v in kinds.items())}) -> "
          f"{os.path.relpath(ICON_DIR, ROOT)}")
    print(f"atlas: {atlas.size[0]}x{atlas.size[1]} + atlas.json, preview.png")
    print(f"ui:    {len(ui)} files -> {os.path.relpath(UI_DIR, ROOT)} ({', '.join(ui)})")


if __name__ == "__main__":
    main()

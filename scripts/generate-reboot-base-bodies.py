#!/usr/bin/env python3
"""
Unified 3-Body Reboot Generator (Masculine + Feminine: Magro, Forte, Gordo).

Slices 6 completely independent figures 1:1 (uniform pixel pitch, zero cross-build
morphing or stretching) from:
  - art-sources/avatar-models/base-hd/male bodies.jpg   (left=heavy-m/Gordo, center=snatched/Magro, right=bulky/Forte)
  - art-sources/avatar-models/base-hd/female bodies.jpg (left=heavy-f/Gordo, center=slim-f/Magro, right=fit-f/Forte)

Faces are bare (Slice 2A): baked brows/eyes/mouth are repainted as skin (FACE_STRIP) so the
expression overlays from scripts/generate-reboot-face-hair.py never leave ghost features.

Emits 48 verified RGBA PNGs with strict binary alpha (0 or 255):
  - 24 native 96x176 HD sprites under public/avatars/sprites-hd/base-body/<bodyType>/{light,medium,tan,deep}.png
  - 24 companion 48x88 SD sprites under public/avatars/sprites/base-body/<bodyType>/{light,medium,tan,deep}.png
  - Gitignored contact sheet: art-sources/avatar-models/base-hd/preview-reboot-bodies.png

Usage:
  python scripts/generate-reboot-base-bodies.py
"""

from __future__ import annotations

import argparse
from collections import Counter, deque
from pathlib import Path
from statistics import median
import sys

from PIL import Image, ImageDraw

SD_W, SD_H = 48, 88
HD_W, HD_H = 96, 176
TARGET_FIG_H = 156  # y = 6..161 inclusive (feet locked squarely on pedestal baseline y=161)
FOOT_BOTTOM_Y = 161
INK = (20, 17, 26)  # #14111A canonical crisp outline ink

SKIN_TONES: tuple[str, ...] = ("light", "medium", "tan", "deep")

# Canonical 6-step skin ramps (highlight -> deep shadow)
SKIN_RAMPS: dict[str, tuple[tuple[int, int, int], ...]] = {
    "light": (
        (246, 200, 165),  # 0 highlight
        (233, 176, 140),  # 1 mid
        (217, 154, 120),  # 2 shade1
        (196, 132, 104),  # 3 shade2
        (168, 109, 82),   # 4 shadow
        (126, 74, 54),    # 5 deep shadow
    ),
    "medium": (
        (228, 179, 140),
        (211, 155, 116),
        (192, 133, 96),
        (169, 108, 76),
        (146, 90, 63),
        (110, 63, 44),
    ),
    "tan": (
        (199, 146, 109),
        (176, 122, 87),
        (155, 101, 69),
        (132, 82, 54),
        (109, 65, 41),
        (82, 48, 31),
    ),
    "deep": (
        (154, 100, 72),
        (130, 81, 58),
        (112, 67, 46),
        (95, 56, 38),
        (78, 44, 30),
        (59, 33, 23),
    ),
}

# Exact left -> center -> right mapping to independent bodyType directories (zero morphing)
SHEET_SPECS: tuple[tuple[str, tuple[str, str, str]], ...] = (
    ("male bodies.jpg", ("heavy-m", "snatched", "bulky")),
    ("female bodies.jpg", ("heavy-f", "slim-f", "fit-f")),
)


def luminance(rgb: tuple[int, int, int]) -> float:
    return 0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]


def is_cool_bg(rgb: tuple[int, int, int], bg: tuple[int, int, int]) -> bool:
    r, g, b = rgb
    dist = abs(r - bg[0]) + abs(g - bg[1]) + abs(b - bg[2])
    if dist <= 52:
        return True
    lum = luminance(rgb)
    return b >= r + 14 and g >= r + 4 and lum >= 188


def is_bg_fringe(rgb: tuple[int, int, int], bg: tuple[int, int, int]) -> bool:
    r, g, b = rgb
    lum = luminance(rgb)
    dist = abs(r - bg[0]) + abs(g - bg[1]) + abs(b - bg[2])
    return dist <= 115 or (b > r + 6 and lum >= 155)


def is_magenta(r: int, g: int, b: int) -> bool:
    return r >= 165 and b >= 165 and g <= 125 and (r - g) >= 75 and (b - g) >= 75


def detect_three_figures(im: Image.Image) -> tuple[tuple[int, int, int], list[tuple[int, int, int, int]]]:
    """Locate the 3 independent figures (left, center, right) via cool-blue background projection."""
    rgb_im = im.convert("RGB")
    w, h = rgb_im.size
    px = rgb_im.load()
    assert px is not None
    bg = px[5, 5]

    col_counts = [
        sum(1 for y in range(0, h, 2) if not is_cool_bg(px[x, y], bg))
        for x in range(w)
    ]
    spans: list[tuple[int, int]] = []
    in_s = False
    s0 = 0
    for x, c in enumerate(col_counts):
        if c > 15 and not in_s:
            in_s = True
            s0 = x
        elif c <= 15 and in_s:
            in_s = False
            if x - s0 > 60:
                spans.append((s0, x - 1))
    if in_s and w - s0 > 60:
        spans.append((s0, w - 1))

    assert len(spans) == 3, f"Expected 3 figures, found {len(spans)}: {spans}"

    bboxes: list[tuple[int, int, int, int]] = []
    for sx0, sx1 in spans:
        xs: list[int] = []
        ys: list[int] = []
        for y in range(h):
            for x in range(sx0, sx1 + 1):
                if not is_cool_bg(px[x, y], bg):
                    xs.append(x)
                    ys.append(y)
        bboxes.append((min(xs), min(ys), max(xs), max(ys)))
    return bg, bboxes


def extract_figure_hd(
    im: Image.Image,
    bg: tuple[int, int, int],
    bbox: tuple[int, int, int, int],
    pitch: float,
) -> tuple[Image.Image, float]:
    """
    Slice one independent figure at uniform 1:1 art-pixel pitch (zero X/Y distortion),
    key out the cool light-blue JPEG background + edge halo, and place cleanly onto 96x176
    with feet anchored at y=161 and head centered on cx=47.
    """
    pad = 16
    w, h = im.size
    cx0 = max(0, bbox[0] - pad)
    cy0 = max(0, bbox[1] - pad)
    cx1 = min(w - 1, bbox[2] + pad)
    cy1 = min(h - 1, bbox[3] + pad)
    crop = im.crop((cx0, cy0, cx1 + 1, cy1 + 1)).convert("RGB")
    cw, ch = crop.size
    cpx = crop.load()
    assert cpx is not None

    # Flood-fill cool light-blue background from crop borders.
    is_bg = [[False] * cw for _ in range(ch)]
    q: deque[tuple[int, int]] = deque()
    for x in range(cw):
        for y in (0, ch - 1):
            if not is_bg[y][x] and is_cool_bg(cpx[x, y], bg):
                is_bg[y][x] = True
                q.append((x, y))
    for y in range(ch):
        for x in (0, cw - 1):
            if not is_bg[y][x] and is_cool_bg(cpx[x, y], bg):
                is_bg[y][x] = True
                q.append((x, y))

    while q:
        x, y = q.popleft()
        for nx, ny in ((x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1)):
            if 0 <= nx < cw and 0 <= ny < ch and not is_bg[ny][nx]:
                if is_cool_bg(cpx[nx, ny], bg):
                    is_bg[ny][nx] = True
                    q.append((nx, ny))

    # Also key out enclosed cool light-blue background pockets below the head (e.g., trapped
    # between arm and waist where hand touches hip/trunks; eye whites sit above head_y_cut).
    head_y_cut = int(0.24 * ch)
    for y in range(head_y_cut, ch):
        for x in range(cw):
            if not is_bg[y][x] and is_cool_bg(cpx[x, y], bg):
                is_bg[y][x] = True

    # Strip up to 3 JPEG px of light-blue edge halo strictly adjacent to flood-filled bg.
    frontier: list[tuple[int, int]] = []
    for y in range(ch):
        row = is_bg[y]
        for x in range(cw):
            if row[x]:
                continue
            if (
                (x > 0 and row[x - 1])
                or (x + 1 < cw and row[x + 1])
                or (y > 0 and is_bg[y - 1][x])
                or (y + 1 < ch and is_bg[y + 1][x])
            ):
                if is_bg_fringe(cpx[x, y], bg):
                    frontier.append((x, y))

    for _ in range(3):
        if not frontier:
            break
        nxt: list[tuple[int, int]] = []
        for x, y in frontier:
            if is_bg[y][x]:
                continue
            is_bg[y][x] = True
            for nx, ny in ((x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1)):
                if 0 <= nx < cw and 0 <= ny < ch and not is_bg[ny][nx]:
                    if is_bg_fringe(cpx[nx, ny], bg):
                        nxt.append((nx, ny))
        frontier = nxt

    # Recompute exact tight foreground bbox inside crop.
    fxs = [x for y in range(ch) for x in range(cw) if not is_bg[y][x]]
    fys = [y for y in range(ch) for x in range(cw) if not is_bg[y][x]]
    fx0, fx1 = min(fxs), max(fxs)
    fy0, fy1 = min(fys), max(fys)
    fw = fx1 - fx0 + 1
    fh = fy1 - fy0 + 1

    # Measure head horizontal center (top 20% of figure) so all 6 builds align cleanly on cx=47.
    head_y_end = fy0 + int(0.20 * fh)
    head_xs = [x for y in range(fy0, head_y_end) for x in range(fx0, fx1 + 1) if not is_bg[y][x]]
    head_cx_rel = ((min(head_xs) + max(head_xs)) / 2.0) - fx0

    out_w = max(1, int(round(fw / pitch)))
    out_h = max(1, int(round(fh / pitch)))
    start_x = int(round(47.0 - (head_cx_rel / pitch)))
    start_y = FOOT_BOTTOM_Y - out_h + 1

    canvas = Image.new("RGBA", (HD_W, HD_H), (0, 0, 0, 0))
    opx = canvas.load()
    assert opx is not None

    for ty in range(out_h):
        hy = start_y + ty
        if not (0 <= hy < HD_H):
            continue
        sy0 = fy0 + int(ty * fh / out_h)
        sy1 = min(fy1 + 1, fy0 + max(sy0 - fy0 + 1, int((ty + 1) * fh / out_h)))
        for tx in range(out_w):
            hx = start_x + tx
            if not (0 <= hx < HD_W):
                continue
            sx0 = fx0 + int(tx * fw / out_w)
            sx1 = min(fx1 + 1, fx0 + max(sx0 - fx0 + 1, int((tx + 1) * fw / out_w)))

            total = 0
            fg_rgb: list[tuple[int, int, int]] = []
            for sy in range(sy0, sy1):
                row_bg = is_bg[sy]
                for sx in range(sx0, sx1):
                    total += 1
                    if not row_bg[sx]:
                        fg_rgb.append(cpx[sx, sy])

            if total == 0 or (len(fg_rgb) / total) < 0.36:
                continue

            buckets: dict[tuple[int, int, int], list[tuple[int, int, int]]] = {}
            counts: Counter[tuple[int, int, int]] = Counter()
            dark: list[tuple[int, int, int]] = []
            for r, g, b in fg_rgb:
                if luminance((r, g, b)) < 58:
                    dark.append((r, g, b))
                key = (r // 12, g // 12, b // 12)
                counts[key] += 1
                buckets.setdefault(key, []).append((r, g, b))

            if len(dark) / len(fg_rgb) >= 0.34:
                chosen = dark
            else:
                chosen = buckets[counts.most_common(1)[0][0]]

            mr = int(round(median(c[0] for c in chosen)))
            mg = int(round(median(c[1] for c in chosen)))
            mb = int(round(median(c[2] for c in chosen)))
            opx[hx, hy] = (mr, mg, mb, 255)

    return canvas, start_y


def is_navy_basewear(rgb: tuple[int, int, int], hy: int) -> bool:
    """Detect dark navy swim trunks / sports top / base shorts (never recolored as skin)."""
    if hy < 38:
        return False
    r, g, b = rgb
    lum = luminance(rgb)
    # Dark navy / slate-blue garment pixels have blue >= red + 6 or cool dark-blue shadows.
    return (b >= r + 6 and lum < 155) or (lum < 105 and (r - b) <= 12)


def is_eye_feature(rgb: tuple[int, int, int], hx: int, hy: int, head_top_y: int) -> bool:
    """Protect eye sclera whites and dark irises/brows inside the face band."""
    if not (head_top_y + 10 <= hy <= head_top_y + 24 and 36 <= hx <= 60):
        return False
    r, g, b = rgb
    lum = luminance(rgb)
    # Bright cool/neutral eye sclera whites or dark eye/eyebrow pixels
    if lum >= 200 and (r - b) <= 22:
        return True
    if lum < 92 and (r - b) <= 28:
        return True
    return False


# Slice 2A bare-face strip (HD rows, measured on the Phase 1 sprites): the baked brows/eyes and
# mouth are repainted as plain skin so expression overlays never sit on "ghost eyes".
# (eye_y0, eye_y1, mouth_y0, mouth_y1) per build; the nose (structural shading) is kept.
FACE_STRIP: dict[str, tuple[int, int, int, int]] = {
    "snatched": (18, 24, 29, 32),
    "bulky": (18, 24, 29, 32),
    "heavy-m": (19, 25, 30, 33),
    "slim-f": (17, 24, 29, 32),
    "fit-f": (17, 24, 29, 32),
    "heavy-f": (18, 25, 30, 33),
}
FACE_STRIP_EYE_X0 = 42
FACE_STRIP_MOUTH_X0 = 44
NOSE_KEEP = (51, 25, 56, 29)  # x0, y0, x1, y1 inclusive


def strip_face_roles(
    roles: dict[tuple[int, int], tuple[str, int | tuple[int, int, int]]],
    body_id: str,
) -> None:
    """Repaint baked brows/eyes/mouth as skin (shade 1; shade 3 next to the far-side outline)."""
    ey0, ey1, my0, my1 = FACE_STRIP[body_id]
    nx0, ny0, nx1, ny1 = NOSE_KEEP
    for y, x0 in [(y, FACE_STRIP_EYE_X0) for y in range(ey0, ey1 + 1)] + [
        (y, FACE_STRIP_MOUTH_X0) for y in range(my0, my1 + 1)
    ]:
        right = max(x for (x, yy) in roles if yy == y)
        for x in range(x0, right):
            # The nose is kept only below the eye zone (heavy builds' lower lids share row 25).
            if (x, y) not in roles or (nx0 <= x <= nx1 and ny0 <= y <= ny1 and y > ey1):
                continue
            roles[(x, y)] = ("skin", 3 if x == right - 1 else 1)


def map_skin_shade(rgb: tuple[int, int, int]) -> int:
    lum = luminance(rgb)
    if lum >= 202:
        return 0
    if lum >= 178:
        return 1
    if lum >= 156:
        return 2
    if lum >= 132:
        return 3
    if lum >= 104:
        return 4
    return 5


def recolor_all_tones(
    base_hd: Image.Image,
    head_top_y: int,
    body_id: str,
) -> dict[str, Image.Image]:
    """Transfer warm skin pixels across all 4 canonical skin tones (bare face: no baked expression)."""
    bpx = base_hd.load()
    assert bpx is not None

    roles: dict[tuple[int, int], tuple[str, int | tuple[int, int, int]]] = {}
    for y in range(HD_H):
        for x in range(HD_W):
            r, g, b, a = bpx[x, y]
            if a != 255:
                continue
            rgb = (r, g, b)
            lum = luminance(rgb)
            if lum < 54:
                roles[(x, y)] = ("fixed", INK)
            elif is_eye_feature(rgb, x, y, head_top_y):
                roles[(x, y)] = ("fixed", rgb)
            elif is_navy_basewear(rgb, y):
                roles[(x, y)] = ("fixed", rgb)
            else:
                roles[(x, y)] = ("skin", map_skin_shade(rgb))

    strip_face_roles(roles, body_id)

    out: dict[str, Image.Image] = {}
    for tone in SKIN_TONES:
        img = Image.new("RGBA", (HD_W, HD_H), (0, 0, 0, 0))
        px = img.load()
        assert px is not None
        ramp = SKIN_RAMPS[tone]
        for (x, y), (kind, val) in roles.items():
            if kind == "fixed":
                col = val  # type: ignore[assignment]
            else:
                col = ramp[val]  # type: ignore[index]
            px[x, y] = (*col, 255)
        out[tone] = img
    return out


def downsample_hd_to_sd(hd_img: Image.Image) -> Image.Image:
    """Crisp 2x2 mode downsample from 96x176 HD to 48x88 SD with binary alpha."""
    px = hd_img.load()
    assert px is not None
    sd = Image.new("RGBA", (SD_W, SD_H), (0, 0, 0, 0))
    spx = sd.load()
    assert spx is not None

    for sy in range(SD_H):
        for sx in range(SD_W):
            pts = [
                px[2 * sx + dx, 2 * sy + dy][:3]
                for dy in (0, 1)
                for dx in (0, 1)
                if px[2 * sx + dx, 2 * sy + dy][3] == 255
            ]
            if len(pts) < 2:
                continue
            dark = [c for c in pts if luminance(c) < 58]
            chosen = dark if len(dark) >= 2 else pts
            mr = int(round(median(c[0] for c in chosen)))
            mg = int(round(median(c[1] for c in chosen)))
            mb = int(round(median(c[2] for c in chosen)))
            spx[sx, sy] = (mr, mg, mb, 255)
    return sd


def verify_sprite(path: Path, expected_size: tuple[int, int]) -> dict[str, int]:
    im = Image.open(path)
    if im.mode != "RGBA":
        raise AssertionError(f"{path}: expected RGBA, got {im.mode}")
    if im.size != expected_size:
        raise AssertionError(f"{path}: expected {expected_size}, got {im.size}")
    px = im.load()
    assert px is not None
    w, h = expected_size
    opaque = semi = magenta = 0
    for y in range(h):
        for x in range(w):
            r, g, b, a = px[x, y]
            if a == 255:
                opaque += 1
                if is_magenta(r, g, b):
                    magenta += 1
            elif a > 0:
                semi += 1
    if opaque == 0:
        raise AssertionError(f"{path}: zero opaque pixels")
    if semi != 0:
        raise AssertionError(f"{path}: {semi} semi-transparent pixels")
    if magenta != 0:
        raise AssertionError(f"{path}: {magenta} residual magenta pixels")
    return {"opaque": opaque, "semi": semi, "magenta": magenta}


def build_contact_sheet(
    hd_root: Path,
    out_path: Path,
    zoom: int = 3,
) -> None:
    """Render 6 builds x 4 skin tones contact sheet (24 native 96x176 sprites)."""
    builds = (
        ("snatched", "M Magro"),
        ("bulky", "M Forte"),
        ("heavy-m", "M Gordo"),
        ("slim-f", "F Magro"),
        ("fit-f", "F Forte"),
        ("heavy-f", "F Gordo"),
    )
    cw, ch = HD_W * zoom, HD_H * zoom
    pad, lh, hh = 12, 24, 38
    sheet = Image.new("RGBA", (pad + len(builds) * (cw + pad), hh + pad + len(SKIN_TONES) * (ch + lh + pad)), (20, 36, 66, 255))
    draw = ImageDraw.Draw(sheet)
    draw.text((pad, 12), f"Reboot 3-Body Contact Sheet (6 independent builds x 4 skin tones @ 96x176, {zoom}x zoom)", fill=(235, 244, 255, 255))

    for r_i, tone in enumerate(SKIN_TONES):
        for c_i, (bid, label) in enumerate(builds):
            x = pad + c_i * (cw + pad)
            y = hh + pad + r_i * (ch + lh + pad)
            draw.rectangle([x - 2, y - 2, x + cw + 1, y + ch + lh + 1], fill=(30, 52, 92, 255), outline=(77, 136, 228, 255), width=2)
            draw.rectangle([x, y, x + cw - 1, y + ch - 1], fill=(230, 238, 249, 255))
            im = Image.open(hd_root / "base-body" / bid / f"{tone}.png").convert("RGBA")
            sheet.alpha_composite(im.resize((cw, ch), Image.Resampling.NEAREST), (x, y))
            draw.text((x + 6, y + ch + 5), f"{label} ({tone})", fill=(255, 255, 255, 255))

    out_path.parent.mkdir(parents=True, exist_ok=True)
    sheet.save(out_path, format="PNG")


def main() -> int:
    parser = argparse.ArgumentParser(description="Generate 6 independent rebooted base-body sprite sets (HD + SD).")
    parser.add_argument("--models-dir", type=Path, default=Path("art-sources/avatar-models/base-hd"))
    parser.add_argument("--hd-root", type=Path, default=Path("public/avatars/sprites-hd"))
    parser.add_argument("--sd-root", type=Path, default=Path("public/avatars/sprites"))
    parser.add_argument("--zoom", type=int, default=3)
    args = parser.parse_args()

    # Load both sheets and compute one shared uniform art-pixel pitch across all 6 figures.
    loaded: list[tuple[Image.Image, tuple[int, int, int], list[tuple[int, int, int, int]], tuple[str, str, str]]] = []
    max_h = 0
    for fname, body_ids in SHEET_SPECS:
        src_path = args.models_dir / fname
        if not src_path.is_file():
            print(f"ERROR: Missing source sheet: {src_path}", file=sys.stderr)
            return 1
        im = Image.open(src_path)
        bg, bboxes = detect_three_figures(im)
        for bx0, by0, bx1, by1 in bboxes:
            max_h = max(max_h, by1 - by0 + 1)
        loaded.append((im, bg, bboxes, body_ids))

    uniform_pitch = max_h / float(TARGET_FIG_H)
    print(f"UNIFORM_PITCH={uniform_pitch:.4f} JPEG_px/art_px (max_h={max_h} -> {TARGET_FIG_H}px)")

    verified = 0
    for im, bg, bboxes, body_ids in loaded:
        for body_id, bbox in zip(body_ids, bboxes):
            hd_base, head_top_y = extract_figure_hd(im, bg, bbox, uniform_pitch)
            toned_hd = recolor_all_tones(hd_base, int(head_top_y), body_id)
            for tone in SKIN_TONES:
                hd_img = toned_hd[tone]
                hd_dst = args.hd_root / "base-body" / body_id / f"{tone}.png"
                hd_dst.parent.mkdir(parents=True, exist_ok=True)
                hd_img.save(hd_dst, format="PNG")
                hstats = verify_sprite(hd_dst, (HD_W, HD_H))

                sd_img = downsample_hd_to_sd(hd_img)
                sd_dst = args.sd_root / "base-body" / body_id / f"{tone}.png"
                sd_dst.parent.mkdir(parents=True, exist_ok=True)
                sd_img.save(sd_dst, format="PNG")
                sstats = verify_sprite(sd_dst, (SD_W, SD_H))
                verified += 2
                print(
                    f"OK  {body_id:8s}/{tone:6s}  "
                    f"HD(96x176 opaque={hstats['opaque']} semi={hstats['semi']} mag={hstats['magenta']})  "
                    f"SD(48x88 opaque={sstats['opaque']} semi={sstats['semi']} mag={sstats['magenta']})"
                )

    preview = args.models_dir / "preview-reboot-bodies.png"
    build_contact_sheet(args.hd_root, preview, zoom=args.zoom)
    print(f"OK  {preview.as_posix()}  contact sheet generated ({verified} PNGs verified)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

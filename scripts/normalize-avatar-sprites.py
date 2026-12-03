#!/usr/bin/env python3
"""
Local Avatar Sprite-Factory Normalizer & Fit Contact-Sheet Generator.

Converts raw flat-magenta (#FF00FF) source sheets (e.g. 768x1408) into crisp,
hard-edged RGBA PNG sprites in BOTH:
  - Native 96x176 HD (2x density) for full-body stages (size >= 176px)
  - Companion 48x88 SD for small UI slots (< 176px headshots & compact thumbs)
  - Dedicated 1:1 outfit card thumbnail (92x84) matching public/ui/pixel/thumbs/

Usage:
  python scripts/normalize-avatar-sprites.py
  python scripts/normalize-avatar-sprites.py --publish
"""

from __future__ import annotations

import argparse
from collections import Counter, deque
from pathlib import Path
import shutil
from statistics import median
import sys

from PIL import Image, ImageDraw

CANVAS_W = 48
CANVAS_H = 88
HD_SCALE = 2
HD_CANVAS_W = CANVAS_W * HD_SCALE  # 96
HD_CANVAS_H = CANVAS_H * HD_SCALE  # 176

# Mirrors UNDER_HAT_HAIR_HIDE in src/content/avatars/catalog.ts (48x88 coordinates).
UNDER_HAT_HAIR_HIDE: tuple[tuple[int, int, int, int], ...] = (
    (0, 0, 48, 9),
    (12, 9, 27, 4),
)

BODY_TYPES: tuple[str, ...] = (
    "medium-m",
    "snatched",
    "bulky",
    "heavy-m",
    "medium-f",
    "slim-f",
    "fit-f",
    "heavy-f",
)

# Canonical 48x88 placement specs derived directly from repository sprites.
# HD 96x176 placement multiplies every coordinate by HD_SCALE (2) for pixel-exact parity.
PIECE_SPECS: dict[str, dict[str, int]] = {
    "bandana": {"x": 12, "y": 9, "w": 25, "h": 9},
    "hair": {"x": 8, "y": 0, "w": 34, "h": 26},
    "outfit": {"x": 6, "y": 30, "w": 35, "h": 46},
    "shoes": {"x": 10, "y": 68, "w": 28, "h": 14},
}

# Per-body two-zone outfit specs (48x88 space: upper y=30..53, lower y=54..75).
OUTFIT_BODY_SPECS: dict[str, dict[str, int]] = {
    "medium-m": {"ux": 6, "uw": 35, "lx": 6, "lw": 35},
    "snatched": {"ux": 8, "uw": 31, "lx": 7, "lw": 33},
    "bulky": {"ux": 4, "uw": 38, "lx": 5, "lw": 36},
    "heavy-m": {"ux": 3, "uw": 40, "lx": 5, "lw": 37},
    "medium-f": {"ux": 7, "uw": 33, "lx": 6, "lw": 35},
    "slim-f": {"ux": 8, "uw": 31, "lx": 7, "lw": 33},
    "fit-f": {"ux": 6, "uw": 35, "lx": 6, "lw": 35},
    "heavy-f": {"ux": 3, "uw": 40, "lx": 5, "lw": 37},
}

REQUIRED_PIECES = ("bandana", "hair", "outfit", "shoes")
THUMB_W = 92
THUMB_H = 84


def is_magenta_bg(r: int, g: int, b: int) -> bool:
    """Detect flat or mildly compressed #FF00FF chroma-key background pixels."""
    return r >= 165 and b >= 165 and g <= 125 and (r - g) >= 75 and (b - g) >= 75


def is_magenta_fringe(r: int, g: int, b: int) -> bool:
    """Detect pinkish/magenta anti-aliased edge halo adjacent to transparent bg."""
    return (r - g) >= 35 and (b - g) >= 35 and min(r, b) >= 95


def key_out_magenta(img: Image.Image) -> tuple[Image.Image, list[list[bool]]]:
    """
    Remove flat/near-magenta background and edge halo from a raw source image.
    Returns an RGBA image (cleaned foreground pixels) and a 2D foreground mask.
    """
    rgba = img.convert("RGBA")
    w, h = rgba.size
    px = rgba.load()
    assert px is not None

    bg = [[False] * w for _ in range(h)]
    queue: deque[tuple[int, int]] = deque()

    for x in range(w):
        for y in (0, h - 1):
            r, g, b, _ = px[x, y]
            if not bg[y][x] and is_magenta_bg(r, g, b):
                bg[y][x] = True
                queue.append((x, y))
    for y in range(h):
        for x in (0, w - 1):
            r, g, b, _ = px[x, y]
            if not bg[y][x] and is_magenta_bg(r, g, b):
                bg[y][x] = True
                queue.append((x, y))

    while queue:
        x, y = queue.popleft()
        for nx, ny in ((x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1)):
            if 0 <= nx < w and 0 <= ny < h and not bg[ny][nx]:
                r, g, b, _ = px[nx, ny]
                if is_magenta_bg(r, g, b):
                    bg[ny][nx] = True
                    queue.append((nx, ny))

    for y in range(h):
        for x in range(w):
            if not bg[y][x]:
                r, g, b, _ = px[x, y]
                if is_magenta_bg(r, g, b):
                    bg[y][x] = True

    for _ in range(2):
        to_clear: list[tuple[int, int]] = []
        for y in range(h):
            for x in range(w):
                if bg[y][x]:
                    continue
                touches_bg = False
                for nx, ny in ((x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1)):
                    if nx < 0 or nx >= w or ny < 0 or ny >= h or bg[ny][nx]:
                        touches_bg = True
                        break
                if touches_bg:
                    r, g, b, _ = px[x, y]
                    if is_magenta_fringe(r, g, b):
                        to_clear.append((x, y))
        for x, y in to_clear:
            bg[y][x] = True

    fg = [[not bg[y][x] for x in range(w)] for y in range(h)]
    return rgba, fg


def foreground_bbox(fg: list[list[bool]]) -> tuple[int, int, int, int]:
    """Return inclusive (x0, y0, x1, y1) bounding box of foreground pixels."""
    h = len(fg)
    w = len(fg[0])
    min_x, min_y, max_x, max_y = w, h, -1, -1
    for y in range(h):
        row = fg[y]
        for x in range(w):
            if row[x]:
                if x < min_x:
                    min_x = x
                if y < min_y:
                    min_y = y
                if x > max_x:
                    max_x = x
                if y > max_y:
                    max_y = y
    if max_x < min_x or max_y < min_y:
        raise ValueError("No opaque foreground pixels found after keying background.")
    return min_x, min_y, max_x, max_y


def block_mode_downsample(
    rgba: Image.Image,
    fg: list[list[bool]],
    bbox: tuple[int, int, int, int],
    target_w: int,
    target_h: int,
) -> Image.Image:
    """
    Downsample cropped foreground region into (target_w, target_h) using pure
    block-mode color voting (zero bilinear/bicubic blur, strict binary alpha).
    """
    px = rgba.load()
    assert px is not None
    x0, y0, x1, y1 = bbox
    src_w = x1 - x0 + 1
    src_h = y1 - y0 + 1

    out = Image.new("RGBA", (target_w, target_h), (0, 0, 0, 0))
    out_px = out.load()
    assert out_px is not None

    for ty in range(target_h):
        sy0 = y0 + int(ty * src_h / target_h)
        sy1 = y0 + max(sy0 - y0 + 1, int((ty + 1) * src_h / target_h))
        sy1 = min(sy1, y1 + 1)
        for tx in range(target_w):
            sx0 = x0 + int(tx * src_w / target_w)
            sx1 = x0 + max(sx0 - x0 + 1, int((tx + 1) * src_w / target_w))
            sx1 = min(sx1, x1 + 1)

            total = 0
            opaque_rgb: list[tuple[int, int, int]] = []
            for sy in range(sy0, sy1):
                row_fg = fg[sy]
                for sx in range(sx0, sx1):
                    total += 1
                    if row_fg[sx]:
                        r, g, b, _ = px[sx, sy]
                        if is_magenta_fringe(r, g, b):
                            continue
                        opaque_rgb.append((r, g, b))

            if total == 0 or (len(opaque_rgb) / total) < 0.35:
                continue

            buckets: dict[tuple[int, int, int], list[tuple[int, int, int]]] = {}
            counts: Counter[tuple[int, int, int]] = Counter()
            dark_pixels: list[tuple[int, int, int]] = []
            for r, g, b in opaque_rgb:
                if r <= 55 and g <= 55 and b <= 75:
                    dark_pixels.append((r, g, b))
                key = (r // 16, g // 16, b // 16)
                counts[key] += 1
                buckets.setdefault(key, []).append((r, g, b))

            if len(dark_pixels) / len(opaque_rgb) >= 0.42:
                chosen_group = dark_pixels
            else:
                winning_key = counts.most_common(1)[0][0]
                chosen_group = buckets[winning_key]

            mr = int(round(median(c[0] for c in chosen_group)))
            mg = int(round(median(c[1] for c in chosen_group)))
            mb = int(round(median(c[2] for c in chosen_group)))
            out_px[tx, ty] = (mr, mg, mb, 255)

    return out


def normalize_piece(
    rgba: Image.Image,
    fg: list[list[bool]],
    bbox: tuple[int, int, int, int],
    dst_path: Path,
    spec: dict[str, int],
    scale: int,
) -> Image.Image:
    """Convert one keyed source image into an aligned (48*scale)x(88*scale) RGBA sprite."""
    cw = CANVAS_W * scale
    ch = CANVAS_H * scale
    scaled = block_mode_downsample(rgba, fg, bbox, spec["w"] * scale, spec["h"] * scale)

    canvas = Image.new("RGBA", (cw, ch), (0, 0, 0, 0))
    canvas.paste(scaled, (spec["x"] * scale, spec["y"] * scale))
    dst_path.parent.mkdir(parents=True, exist_ok=True)
    canvas.save(dst_path, format="PNG")
    return canvas


def generate_under_hat_hair(hair_img: Image.Image, dst_path: Path, scale: int) -> Image.Image:
    """
    Create the pre-cut --under-hat hair variant matching UNDER_HAT_HAIR_HIDE * scale,
    re-contouring newly exposed top edges with crisp pixel ink.
    """
    cw = CANVAS_W * scale
    ch = CANVAS_H * scale
    cut = hair_img.copy().convert("RGBA")
    px = cut.load()
    assert px is not None

    hidden = [[False] * cw for _ in range(ch)]
    for rx, ry, rw, rh in UNDER_HAT_HAIR_HIDE:
        sx, sy, sw, sh = rx * scale, ry * scale, rw * scale, rh * scale
        for y in range(max(0, sy), min(ch, sy + sh)):
            for x in range(max(0, sx), min(cw, sx + sw)):
                hidden[y][x] = True
                px[x, y] = (0, 0, 0, 0)

    ink = (20, 36, 66, 255)
    to_ink: list[tuple[int, int]] = []
    for y in range(ch):
        for x in range(cw):
            if px[x, y][3] == 0:
                continue
            for nx, ny in ((x, y - 1), (x - 1, y), (x + 1, y)):
                if 0 <= nx < cw and 0 <= ny < ch and hidden[ny][nx]:
                    if hair_img.getpixel((nx, ny))[3] == 255:
                        to_ink.append((x, y))
                        break
    for x, y in to_ink:
        px[x, y] = ink

    dst_path.parent.mkdir(parents=True, exist_ok=True)
    cut.save(dst_path, format="PNG")
    return cut


def normalize_outfit_variants(
    rgba: Image.Image,
    fg: list[list[bool]],
    bbox: tuple[int, int, int, int],
    out_dir: Path,
    scale: int,
) -> dict[str, Image.Image]:
    """
    Generate fitted (48*scale)x(88*scale) outfit PNGs for all 8 canonical bodyType
    variants using two-zone (jacket+sleeves / belt+pants) block-mode downsampling.
    """
    cw = CANVAS_W * scale
    ch = CANVAS_H * scale
    x0, y0, x1, y1 = bbox
    src_h = y1 - y0 + 1
    split_src_y = y0 + int(round(src_h * 0.52))

    upper_bbox = (x0, y0, x1, split_src_y - 1)
    lower_bbox = (x0, split_src_y, x1, y1)

    variants: dict[str, Image.Image] = {}
    for body_type in BODY_TYPES:
        spec = OUTFIT_BODY_SPECS[body_type]
        upper = block_mode_downsample(rgba, fg, upper_bbox, spec["uw"] * scale, 24 * scale)
        lower = block_mode_downsample(rgba, fg, lower_bbox, spec["lw"] * scale, 22 * scale)

        canvas = Image.new("RGBA", (cw, ch), (0, 0, 0, 0))
        canvas.paste(upper, (spec["ux"] * scale, 30 * scale))
        canvas.paste(lower, (spec["lx"] * scale, 54 * scale))

        dst = out_dir / "outfits" / body_type / "outfit.png"
        dst.parent.mkdir(parents=True, exist_ok=True)
        canvas.save(dst, format="PNG")
        variants[body_type] = canvas

    variants["medium-m"].save(out_dir / "outfit.png", format="PNG")
    return variants


def generate_outfit_thumb(
    rgba: Image.Image,
    fg: list[list[bool]],
    bbox: tuple[int, int, int, int],
    dst_path: Path,
) -> Image.Image:
    """
    Generate a dedicated 1:1 card thumbnail (92x84) cropped to the upper jacket
    (collar through navy belt) on a 46x42 pixel grid upscaled 2x nearest-neighbor,
    matching the visual weight and crisp 2px pixel scale of existing Roupas thumbs.
    """
    x0, y0, x1, y1 = bbox
    src_h = y1 - y0 + 1
    jacket_y1 = y0 + int(round(src_h * 0.56))
    jacket_bbox = (x0, y0, x1, min(y1, jacket_y1))

    grid = block_mode_downsample(rgba, fg, jacket_bbox, THUMB_W // 2, THUMB_H // 2)
    thumb = grid.resize((THUMB_W, THUMB_H), Image.Resampling.NEAREST)
    dst_path.parent.mkdir(parents=True, exist_ok=True)
    thumb.save(dst_path, format="PNG")
    return thumb


def verify_sprite(path: Path, expected_size: tuple[int, int]) -> dict[str, int]:
    """Verify exact size, RGBA mode, opaque content, zero magenta, and zero semi-alpha fringe."""
    im = Image.open(path)
    if im.mode != "RGBA":
        raise AssertionError(f"{path.name}: expected RGBA, got {im.mode}")
    if im.size != expected_size:
        raise AssertionError(f"{path.name}: expected {expected_size[0]}x{expected_size[1]}, got {im.size}")

    px = im.load()
    assert px is not None
    w, h = expected_size
    opaque = 0
    semi_alpha = 0
    magenta_left = 0
    for y in range(h):
        for x in range(w):
            r, g, b, a = px[x, y]
            if a == 255:
                opaque += 1
                if is_magenta_bg(r, g, b) or is_magenta_fringe(r, g, b):
                    magenta_left += 1
            elif a > 0:
                semi_alpha += 1

    if opaque == 0:
        raise AssertionError(f"{path.name}: sprite has zero opaque pixels")
    if semi_alpha != 0:
        raise AssertionError(f"{path.name}: found {semi_alpha} semi-transparent fringe pixels")
    if magenta_left != 0:
        raise AssertionError(f"{path.name}: found {magenta_left} residual magenta/fringe pixels")

    return {"opaque": opaque, "semi_alpha": semi_alpha, "magenta": magenta_left}


def make_checkerboard(w: int, h: int, tile: int = 12) -> Image.Image:
    """Subtle light checkerboard backdrop so transparent edges read clearly."""
    bg = Image.new("RGBA", (w, h), (235, 241, 249, 255))
    draw = ImageDraw.Draw(bg)
    alt = (220, 229, 242, 255)
    for y in range(0, h, tile):
        for x in range(0, w, tile):
            if ((x // tile) + (y // tile)) % 2 == 1:
                draw.rectangle([x, y, x + tile - 1, y + tile - 1], fill=alt)
    return bg


def compose_avatar_hd(
    sprites_root: Path,
    body_type: str,
    hd_pieces: dict[str, Image.Image],
    hd_outfit_variants: dict[str, Image.Image],
    *,
    show_hair: bool = False,
    show_bandana: bool = False,
    show_outfit: bool = False,
    show_shoes: bool = False,
    skin_tone: str = "light",
    eye_style: str = "hero",
) -> Image.Image:
    """Composite native 96x176 pieces over 2x nearest-neighbor base sprites in PixelAvatar order."""
    is_fem = body_type in {"medium-f", "slim-f", "fit-f", "heavy-f"}
    head_dir = "base-head-f" if is_fem else "base-head"
    eyes_dir = "eyes-f" if is_fem else "eyes"

    def load_base_2x(rel: Path) -> Image.Image:
        img = Image.open(sprites_root / rel).convert("RGBA")
        return img.resize((HD_CANVAS_W, HD_CANVAS_H), Image.Resampling.NEAREST)

    base_body = load_base_2x(Path("base-body") / body_type / f"{skin_tone}.png")
    base_head = load_base_2x(Path(head_dir) / f"{skin_tone}.png")
    eyes = load_base_2x(Path(eyes_dir) / f"{eye_style}.png")

    canvas = Image.new("RGBA", (HD_CANVAS_W, HD_CANVAS_H), (0, 0, 0, 0))
    canvas.alpha_composite(base_body)
    if show_shoes:
        canvas.alpha_composite(hd_pieces["shoes"])
    if show_outfit:
        canvas.alpha_composite(hd_outfit_variants[body_type])
    canvas.alpha_composite(base_head)
    canvas.alpha_composite(eyes)
    if show_hair:
        canvas.alpha_composite(hd_pieces["hair"])
    if show_bandana:
        canvas.alpha_composite(hd_pieces["bandana"])

    return canvas


def build_contact_sheet(
    sprites_root: Path,
    hd_pieces: dict[str, Image.Image],
    hd_outfit_variants: dict[str, Image.Image],
    out_path: Path,
    zoom: int = 3,
) -> None:
    """Render an integer-zoomed (3x of 96x176 = 288x528) contact sheet across all 8 bodies."""
    cell_w = HD_CANVAS_W * zoom
    cell_h = HD_CANVAS_H * zoom
    pad = 16
    label_h = 28

    rows: list[list[tuple[str, Image.Image]]] = [
        [
            ("Base 2x (medium-m)", compose_avatar_hd(sprites_root, "medium-m", hd_pieces, hd_outfit_variants)),
            ("+ Hair (96x176)", compose_avatar_hd(sprites_root, "medium-m", hd_pieces, hd_outfit_variants, show_hair=True)),
            ("+ Bandana (96x176)", compose_avatar_hd(sprites_root, "medium-m", hd_pieces, hd_outfit_variants, show_bandana=True)),
            ("+ Outfit (96x176)", compose_avatar_hd(sprites_root, "medium-m", hd_pieces, hd_outfit_variants, show_outfit=True)),
            ("+ Shoes (96x176)", compose_avatar_hd(sprites_root, "medium-m", hd_pieces, hd_outfit_variants, show_shoes=True)),
            (
                "Full HD (medium-m)",
                compose_avatar_hd(
                    sprites_root,
                    "medium-m",
                    hd_pieces,
                    hd_outfit_variants,
                    show_hair=True,
                    show_bandana=True,
                    show_outfit=True,
                    show_shoes=True,
                ),
            ),
        ],
        [
            (
                f"Full HD: {body}",
                compose_avatar_hd(
                    sprites_root,
                    body,
                    hd_pieces,
                    hd_outfit_variants,
                    show_hair=True,
                    show_bandana=True,
                    show_outfit=True,
                    show_shoes=True,
                ),
            )
            for body in BODY_TYPES[:4]
        ],
        [
            (
                f"Full HD: {body}",
                compose_avatar_hd(
                    sprites_root,
                    body,
                    hd_pieces,
                    hd_outfit_variants,
                    show_hair=True,
                    show_bandana=True,
                    show_outfit=True,
                    show_shoes=True,
                ),
            )
            for body in BODY_TYPES[4:]
        ],
    ]

    cols = max(len(r) for r in rows)
    header_h = 40
    sheet_w = pad + cols * (cell_w + pad)
    sheet_h = header_h + pad + len(rows) * (cell_h + label_h + pad)

    sheet = Image.new("RGBA", (sheet_w, sheet_h), (20, 36, 66, 255))
    draw = ImageDraw.Draw(sheet)
    draw.text(
        (pad, 13),
        f"Sprite-Factory HD Fit Preview (96x176 native pieces @ {zoom}x integer zoom over 2x bases, all 8 body variants)",
        fill=(235, 244, 255, 255),
    )

    checker = make_checkerboard(cell_w, cell_h, tile=zoom * 4)

    for r_idx, row in enumerate(rows):
        for c_idx, (label, sprite) in enumerate(row):
            x = pad + c_idx * (cell_w + pad)
            y = header_h + pad + r_idx * (cell_h + label_h + pad)

            draw.rectangle(
                [x - 2, y - 2, x + cell_w + 1, y + cell_h + label_h + 1],
                fill=(30, 52, 92, 255),
                outline=(77, 136, 228, 255),
                width=2,
            )
            sheet.paste(checker, (x, y))
            zoomed = sprite.resize((cell_w, cell_h), Image.Resampling.NEAREST)
            sheet.alpha_composite(zoomed, (x, y))
            draw.text((x + 8, y + cell_h + 7), label, fill=(255, 255, 255, 255))

    out_path.parent.mkdir(parents=True, exist_ok=True)
    sheet.save(out_path, format="PNG")


def publish_set(
    out_sd: Path,
    out_hd: Path,
    sprites_root: Path,
    sprites_hd_root: Path,
    thumbs_root: Path,
    slug: str,
    bandana_id: str,
) -> None:
    """Copy verified 48x88 SD, 96x176 HD, and 92x84 thumb PNGs into live public/ directories."""
    jobs: list[tuple[Path, Path, tuple[int, int]]] = []
    for src_dir, dst_root, dims in (
        (out_sd, sprites_root, (CANVAS_W, CANVAS_H)),
        (out_hd, sprites_hd_root, (HD_CANVAS_W, HD_CANVAS_H)),
    ):
        jobs.extend(
            [
                (src_dir / "hair.png", dst_root / "hair" / f"hair-{slug}.png", dims),
                (
                    src_dir / "hair--under-hat.png",
                    dst_root / "hair" / f"hair-{slug}--under-hat.png",
                    dims,
                ),
                (src_dir / "bandana.png", dst_root / "accessories" / f"{bandana_id}.png", dims),
                (src_dir / "shoes.png", dst_root / "shoes" / f"shoes-{slug}.png", dims),
            ]
        )
        for body_type in BODY_TYPES:
            jobs.append(
                (
                    src_dir / "outfits" / body_type / "outfit.png",
                    dst_root / "outfits" / body_type / f"outfit-{slug}.png",
                    dims,
                )
            )

    jobs.append(
        (
            out_sd / "thumb-outfit.png",
            thumbs_root / f"outfit-{slug}.png",
            (THUMB_W, THUMB_H),
        )
    )

    for src, dst, dims in jobs:
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(src, dst)
        stats = verify_sprite(dst, dims)
        print(
            f"PUBLISHED  {dst.as_posix()}  {dims[0]}x{dims[1]} RGBA  "
            f"opaque={stats['opaque']}  semiAlpha={stats['semi_alpha']}  magenta={stats['magenta']}"
        )


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Normalize flat-magenta avatar sprites to dual 96x176 HD + 48x88 SD RGBA PNGs."
    )
    parser.add_argument(
        "--model-dir",
        type=Path,
        default=Path("art-sources/avatar-models/ninja-vento"),
        help="Directory containing raw bandana.png, hair.png, outfit.png, shoes.png.",
    )
    parser.add_argument(
        "--sprites-root",
        type=Path,
        default=Path("public/avatars/sprites"),
        help="Root directory of canonical 48x88 repository sprites.",
    )
    parser.add_argument(
        "--sprites-hd-root",
        type=Path,
        default=Path("public/avatars/sprites-hd"),
        help="Root directory of native 96x176 HD repository sprites.",
    )
    parser.add_argument(
        "--thumbs-root",
        type=Path,
        default=Path("public/ui/pixel/thumbs"),
        help="Root directory of 1:1 shop card thumbnails.",
    )
    parser.add_argument(
        "--zoom",
        type=int,
        default=3,
        help="Integer zoom factor for 96x176 preview-fit.png (default: 3).",
    )
    parser.add_argument(
        "--publish",
        action="store_true",
        help="Copy verified 96x176 HD, 48x88 SD, and thumb PNGs into live public/ directories.",
    )
    parser.add_argument(
        "--slug",
        default="ninja-vento",
        help="Item slug used for --publish filenames (default: ninja-vento).",
    )
    parser.add_argument(
        "--bandana-id",
        default="acc-bandana-ninja",
        help="Accessory ID used for --publish bandana filename (default: acc-bandana-ninja).",
    )
    args = parser.parse_args()

    model_dir: Path = args.model_dir
    out_sd = model_dir / "out"
    out_hd = model_dir / "out-hd"

    missing = [name for name in REQUIRED_PIECES if not (model_dir / f"{name}.png").is_file()]
    if missing:
        print(f"ERROR: Missing required source file(s) in {model_dir}: {', '.join(missing)}", file=sys.stderr)
        return 1

    # Key each raw source once, then emit both 48x88 SD and 96x176 HD cleanly.
    keyed: dict[str, tuple[Image.Image, list[list[bool]], tuple[int, int, int, int]]] = {}
    for name in REQUIRED_PIECES:
        raw = Image.open(model_dir / f"{name}.png")
        rgba, fg = key_out_magenta(raw)
        keyed[name] = (rgba, fg, foreground_bbox(fg))

    hd_pieces: dict[str, Image.Image] = {}
    hd_outfit_variants: dict[str, Image.Image] = {}

    for scale, out_dir in ((1, out_sd), (HD_SCALE, out_hd)):
        dims = (CANVAS_W * scale, CANVAS_H * scale)
        pieces: dict[str, Image.Image] = {}
        for name in ("bandana", "hair", "shoes"):
            rgba, fg, bbox = keyed[name]
            dst = out_dir / f"{name}.png"
            pieces[name] = normalize_piece(rgba, fg, bbox, dst, PIECE_SPECS[name], scale)
            stats = verify_sprite(dst, dims)
            print(
                f"OK  {dst.as_posix()}  {dims[0]}x{dims[1]} RGBA  "
                f"opaque={stats['opaque']}  semiAlpha={stats['semi_alpha']}  magenta={stats['magenta']}"
            )

        under_hat_dst = out_dir / "hair--under-hat.png"
        generate_under_hat_hair(pieces["hair"], under_hat_dst, scale)
        under_stats = verify_sprite(under_hat_dst, dims)
        print(
            f"OK  {under_hat_dst.as_posix()}  {dims[0]}x{dims[1]} RGBA  "
            f"opaque={under_stats['opaque']}  semiAlpha={under_stats['semi_alpha']}  magenta={under_stats['magenta']}"
        )

        rgba, fg, bbox = keyed["outfit"]
        outfit_variants = normalize_outfit_variants(rgba, fg, bbox, out_dir, scale)
        pieces["outfit"] = outfit_variants["medium-m"]
        for body_type in BODY_TYPES:
            vpath = out_dir / "outfits" / body_type / "outfit.png"
            vstats = verify_sprite(vpath, dims)
            print(
                f"OK  {vpath.as_posix()}  {dims[0]}x{dims[1]} RGBA  "
                f"opaque={vstats['opaque']}  semiAlpha={vstats['semi_alpha']}  magenta={vstats['magenta']}"
            )

        if scale == HD_SCALE:
            hd_pieces = pieces
            hd_outfit_variants = outfit_variants

    # Generate dedicated 1:1 outfit card thumbnail (92x84).
    rgba, fg, bbox = keyed["outfit"]
    thumb_path = out_sd / "thumb-outfit.png"
    generate_outfit_thumb(rgba, fg, bbox, thumb_path)
    tstats = verify_sprite(thumb_path, (THUMB_W, THUMB_H))
    print(
        f"OK  {thumb_path.as_posix()}  {THUMB_W}x{THUMB_H} RGBA  "
        f"opaque={tstats['opaque']}  semiAlpha={tstats['semi_alpha']}  magenta={tstats['magenta']}"
    )

    preview_path = model_dir / "preview-fit.png"
    build_contact_sheet(args.sprites_root, hd_pieces, hd_outfit_variants, preview_path, zoom=args.zoom)
    print(f"OK  {preview_path.as_posix()}  HD contact sheet generated ({args.zoom}x zoom)")

    if args.publish:
        publish_set(
            out_sd,
            out_hd,
            args.sprites_root,
            args.sprites_hd_root,
            args.thumbs_root,
            args.slug,
            args.bandana_id,
        )

    return 0


if __name__ == "__main__":
    raise SystemExit(main())

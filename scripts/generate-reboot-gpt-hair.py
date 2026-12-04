"""Generate the Phase 2 hair sprites from the user's GPT reference sheets, as faithfully (1:1) as the grid allows.

Sources (gitignored): art-sources/avatar-models/gpt-hair/sheet-male.png and sheet-female.png, two 1672x941 sheets with
the 10 hairstyles on a 3/4-right head. They are anti-aliased "pixel look" art (no integer grid), drawn at roughly twice
the HD sprite scale, so each style is downsampled onto the HD grid with ONE uniform similarity transform (no per-axis or
piecewise stretch, no reshaping): the source skull outline (back .. face edge) maps onto ours (x35..x60) and the source
skull top onto our crown (y6). Shape, contour, hairline and shading are therefore the reference's own.

Only source artefacts are removed: background (flood fill + light halo), skin/face features (nearest-palette test;
outline ink kept where it borders hair), body/clothing (per-style exclusion boxes) and stray specks. Each HD pixel is
opaque when at least half of its source block is hair and takes the per-channel median colour of those hair pixels, so
the reference colours and shading are kept (no palette remap). SD = 2x2 reduction of the HD sprite (outline-preferring).

Colours: each style's own reference colour (NATIVE_COLOUR) is written exactly as extracted; the other five catalog
colours are recoloured by luminance rank: the style's pixels are binned by brightness (RAMP_STEPS quantile bins of the
style itself) and each bin takes the matching step of the target colour's ramp, sampled from a sheet style drawn in that
colour (RAMP_SOURCES). Silhouette and shading structure are identical across the six colours.

Hair canvases carry headroom above the body grid: HD 96x200 (row r = body y r-24), SD 48x100 (row r = body y r-12).
Outputs: public/avatars/sprites{-hd,}/hair{,-back}/<styleId>/<colour>.png and a contact sheet in art-sources.
"""

from __future__ import annotations

import sys
from pathlib import Path
from statistics import median

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
ART = ROOT / "art-sources" / "avatar-models" / "gpt-hair"
HD_ROOT = ROOT / "public" / "avatars" / "sprites-hd"
SD_ROOT = ROOT / "public" / "avatars" / "sprites"

HD_W, HD_H, HEADROOM_HD = 96, 200, 24
SD_W, SD_H = 48, 100
BG = (226, 236, 250)
SKULL_X0, SKULL_W, CROWN_Y = 35, 25, 6  # our skull outline x35..x59 (edges 35.0..60.0), crown row y6
FACE_KEEP = (44, 17, 57, 36)  # x0, y0, x1, y1 (body grid): expressions live here, hair never covers it
BACK_FROM_Y, BACK_MAX_X = 34, 49  # long hair below the jaw on the far side goes behind the body
INK_LUM = 48
MIN_SPECK = 6  # disconnected HD islands smaller than this are source noise

# Sheet geometry. Skull outline width and top were measured on each sheet's tomahawk cell (shaved sides); every other
# cell's skull position comes from template-matching its face (brows..chin) against that tomahawk face. Rows are offset
# 471 px (male) / 480 px (female); columns about 313 px.
SHEETS = {
    "M": {"sheet": "sheet-male.png", "skull_w": 51, "cheek": (19, 34, 45, 52)},  # k = 51/25 = 2.04
    "F": {"sheet": "sheet-female.png", "skull_w": 47, "cheek": (13, 33, 38, 51)},  # k = 47/25 = 1.88
}


def _cell(sheet: str, skull_x0: int, crown: int, depth: int, back: bool, rise: int = 50, exclude=(), not_blue=False) -> dict:
    """Style spec for one figure: source box from `rise` px above the skull top to `depth` px below it."""
    geo = SHEETS[sheet]
    cx0, cy0, cx1, cy1 = geo["cheek"]
    return {
        "sheet": geo["sheet"], "skull_w": geo["skull_w"], "skull_x0": skull_x0, "crown": crown, "back": back,
        "box": (skull_x0 - 60, max(0, crown - rise), skull_x0 + 95, crown + depth),
        "cheek": (skull_x0 + cx0, crown + cy0, skull_x0 + cx1, crown + cy1),
        "exclude": tuple((skull_x0 + x0, crown + y0, skull_x0 + x1, crown + y1) for x0, y0, x1, y1 in exclude),
        "not_blue": not_blue,
    }


STYLES = {
    # Clássico para o lado: male sheet, row 0 col 0. Skull outline x1435..1486 (51 px) / top y32 on the tomahawk cell,
    # this cell sits 1254 px to its left -> k = 51 / 25.
    "hair-free-sidepart": {
        "sheet": "sheet-male.png", "box": (140, 0, 262, 74), "cheek": (200, 66, 226, 84),
        "skull_x0": 181, "skull_w": 51, "crown": 32, "back": False,
        # Face outline below the right temple (the hair stops at the temple in the reference).
        "exclude": ((222, 52, 262, 80),),
        # Black hair: its blue-grey body sits below the generic outline luminance, so only near-black counts as outline
        # ink; the rest is classified by colour (otherwise it is cut away next to the face/ear as "outline").
        "ink_lum": 22,
        # Crisp shading: snap to 6 colours taken from this style's own reference pixels (removes sampling speckle).
        "palette_size": 6,
        # Front hairline over the forehead/temples (body grid, brows start at y17).
        "hairline": ((38, 15), (41, 14), (44, 12), (48, 11), (52, 11), (56, 12), (59, 13)),
    },
    # Longo liso sem franja: female sheet, row 0 col 3. Skull outline x1445..1492 (47 px) / top y41 on the tomahawk
    # cell, this cell sits 313 px to its left -> k = 47 / 25.
    "hair-free-long": {
        "sheet": "sheet-female.png", "box": (1060, 0, 1252, 215), "cheek": (1145, 74, 1170, 92),
        "skull_x0": 1132, "skull_w": 47, "crown": 41, "back": True,
        # Sports top/torso below the chin is not hair; the front strand right of the neck is kept down to the shoulder.
        "exclude": ((1128, 100, 1172, 215), (1172, 113, 1252, 215)),
        # Front hairline over the forehead/temples (centre part ~y11-12, temples lower; brows start at y17).
        "hairline": ((39, 17), (42, 15), (45, 13), (48, 12), (51, 12), (54, 13), (57, 15), (60, 16)),
    },
    # Partido no meio (Trunks): male row 0 col 1, brown curtains to the jaw.
    "hair-free-center-part": _cell("M", 493, 32, 60, False),
    # Comprimento nos ombros com franja: female row 0 col 2, pink, down to the shoulders.
    "hair-free-shoulder-bangs": _cell("F", 815, 41, 95, True, exclude=((0, 58, 46, 95),), not_blue=True),
    # Tomahawk / punk: male row 0 col 4, silver crest (the female crest is taller than the headroom allows).
    "hair-free-tomahawk": _cell("M", 1435, 32, 46, False),
    # Espetado: male row 1 col 0, sky-blue spikes (~14 rows above the crown; the female version needs ~28).
    "hair-free-spiky": _cell("M", 180, 503, 46, False),
    # Estilo Elvis: male row 1 col 1, black pompadour with sideburns.
    "hair-free-elvis": _cell("M", 493, 503, 50, False),
    # Black Power curto: male row 1 col 2, brown.
    "hair-free-afro-short": _cell("M", 807, 503, 50, False),
    # Black Power grande: male row 1 col 3, silver (~20 rows above the crown; the female one needs ~27 > headroom).
    "hair-free-afro-big": _cell("M", 1122, 503, 62, False),
    # Cacheado longo sem franja: female row 1 col 4, pink curls to the chest.
    # Pink hair is never blue: the navy sports top is dropped by hue, its centre column below the chin by box.
    "hair-free-curly-long": _cell("F", 1445, 521, 174, True, exclude=((2, 56, 44, 174),), not_blue=True),
}

COLOURS = ("preto", "castanho", "loiro", "rosa", "prateado", "azul-celeste")
# Each style's reference colour on the sheets (its file is the faithful extraction, unrecoloured).
NATIVE_COLOUR = {
    "hair-free-sidepart": "preto", "hair-free-long": "prateado", "hair-free-center-part": "castanho",
    "hair-free-shoulder-bangs": "rosa", "hair-free-tomahawk": "prateado", "hair-free-spiky": "azul-celeste",
    "hair-free-elvis": "preto", "hair-free-afro-short": "castanho", "hair-free-afro-big": "prateado",
    "hair-free-curly-long": "rosa",
}
# Colour ramps: a sheet style drawn in that colour (blond has no active style: male row 1 col 5, curly blond).
RAMP_SOURCES = {
    "preto": "hair-free-elvis", "castanho": "hair-free-center-part", "loiro": "_curly-blond",
    "rosa": "hair-free-shoulder-bangs", "prateado": "hair-free-long", "azul-celeste": "hair-free-spiky",
}
RAMP_STEPS = 8

Rgb = tuple[int, int, int]
Px = tuple[int, int]


def lum(c: Rgb) -> float:
    return 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]


def dist(a: Rgb, b: Rgb) -> int:
    return abs(a[0] - b[0]) + abs(a[1] - b[1]) + abs(a[2] - b[2])


def _sheet(name: str) -> Image.Image:
    path = ART / name
    if not path.is_file():
        raise SystemExit(f"ERROR: missing reference sheet {path}")
    return Image.open(path).convert("RGB")


def _components(cells: set[Px]) -> list[set[Px]]:
    left, out = set(cells), []
    while left:
        stack, comp = [left.pop()], set()
        while stack:
            p = stack.pop()
            comp.add(p)
            for dx in (-1, 0, 1):
                for dy in (-1, 0, 1):
                    q = (p[0] + dx, p[1] + dy)
                    if q in left:
                        left.remove(q)
                        stack.append(q)
        out.append(comp)
    return out


def background(img: Image.Image, box: tuple[int, int, int, int]) -> set[Px]:
    """Flood the sheet background from the box border, then absorb the light halo around the outlines."""
    x0, y0, x1, y1 = box
    px = img.load()
    seen: set[Px] = set()
    stack = [(x, y) for x in range(x0, x1) for y in (y0, y1 - 1)] + [(x, y) for y in range(y0, y1) for x in (x0, x1 - 1)]
    while stack:
        x, y = stack.pop()
        if (x, y) in seen or not (x0 <= x < x1 and y0 <= y < y1) or dist(px[x, y], BG) >= 48:
            continue
        seen.add((x, y))
        stack.extend(((x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)))
    for _ in range(2):
        halo = {
            (x, y)
            for y in range(y0, y1)
            for x in range(x0, x1)
            if (x, y) not in seen and lum(px[x, y]) > 222 and max(px[x, y]) - min(px[x, y]) < 40
            and any((x + dx, y + dy) in seen for dx in (-1, 0, 1) for dy in (-1, 0, 1))
        }
        seen |= halo
    return seen


def hair_mask(spec: dict) -> tuple[Image.Image, set[Px]]:
    """Source pixels that belong to the hair (background, halo, skin, face features and body removed)."""
    img = _sheet(spec["sheet"])
    px = img.load()
    x0, y0, x1, y1 = spec["box"]
    bg = background(img, spec["box"])
    crown = spec["crown"]
    ink_lum = spec.get("ink_lum", INK_LUM)
    hair_samples = sorted({px[x, y] for y in range(y0, crown - 1) for x in range(x0, x1) if (x, y) not in bg and lum(px[x, y]) >= ink_lum})
    cx0, cy0, cx1, cy1 = spec["cheek"]
    skin_samples = sorted({px[x, y] for y in range(cy0, cy1) for x in range(cx0, cx1) if lum(px[x, y]) >= 90})
    hair_samples = hair_samples[:: max(1, len(hair_samples) // 400)]
    skin_samples = skin_samples[:: max(1, len(skin_samples) // 200)]

    def nearest(c: Rgb, pool: list[Rgb]) -> int:
        return min(dist(c, p) for p in pool)

    hair: set[Px] = set()
    skin: set[Px] = set()
    ink: set[Px] = set()
    px_box = {(x, y) for y in range(y0, y1) for x in range(x0, x1)}
    excluded = lambda x, y: any(ex0 <= x < ex1 and ey0 <= y < ey1 for ex0, ey0, ex1, ey1 in spec.get("exclude", ()))
    for y in range(y0, y1):
        for x in range(x0, x1):
            if (x, y) in bg or excluded(x, y):
                continue
            c = px[x, y]
            if lum(c) < ink_lum:
                ink.add((x, y))
                continue
            if spec.get("not_blue") and c[2] > c[0] + 10 and c[2] > c[1] + 10:
                continue  # clothing (navy) next to non-blue hair
            dh, ds = nearest(c, hair_samples), nearest(c, skin_samples)
            if dh < ds and dh < 70:
                hair.add((x, y))
            elif ds <= dh:
                skin.add((x, y))
    # Outline ink belongs to the hair where its neighbourhood is mostly hair (hair edges), not skin (face/brows).
    blueish = lambda q: q in px_box and px[q][2] > px[q][0] + 10 and px[q][2] > px[q][1] + 10
    for x, y in ink:
        # Clothing outline (ink touching navy) is not hair for non-blue styles.
        if spec.get("not_blue") and any(blueish((x + dx, y + dy)) for dx in range(-2, 3) for dy in range(-2, 3)):
            continue
        nh = sum((x + dx, y + dy) in hair for dx in range(-2, 3) for dy in range(-2, 3))
        ns = sum((x + dx, y + dy) in skin for dx in range(-2, 3) for dy in range(-2, 3))
        if nh and nh >= ns:
            hair.add((x, y))
    # Anti-aliased rim: light pixels blending the dark outline into the background are background, not hair
    # (peeled up to 2 px deep from the background side; the dark outline itself is kept).
    for _ in range(2):
        rim = {p for p in hair if lum(px[p]) > 110 and any((p[0] + dx, p[1] + dy) in bg for dx in (-1, 0, 1) for dy in (-1, 0, 1))}
        hair -= rim
        bg |= rim
    # Keep the connected hair mass (drops stray pixels from brows, ear shading or clothing).
    comps = _components(hair)
    big = max(comps, key=len)
    return img, set().union(*[c for c in comps if len(c) >= 40 or c is big])


def extract(spec: dict) -> dict[Px, Rgb]:
    """HD body-grid pixels (y may be negative, down to -HEADROOM_HD) -> colour, by one uniform similarity transform."""
    img, hair = hair_mask(spec)
    px = img.load()
    k = spec["skull_w"] / SKULL_W
    out: dict[Px, Rgb] = {}
    for y in range(-HEADROOM_HD, HD_H - HEADROOM_HD):
        gy0 = spec["crown"] + (y - CROWN_Y) * k
        for x in range(HD_W):
            gx0 = spec["skull_x0"] + (x - SKULL_X0) * k
            cells = [(sx, sy) for sy in range(round(gy0), round(gy0 + k)) for sx in range(round(gx0), round(gx0 + k))]
            hits = [px[p] for p in cells if p in hair]
            if not cells or len(hits) * 2 < len(cells):
                continue
            out[(x, y)] = tuple(int(median(c[i] for c in hits)) for i in range(3))  # type: ignore[assignment]
    # Guards, not reshaping: the expression window stays clear and disconnected specks are dropped.
    fx0, fy0, fx1, fy1 = FACE_KEEP
    for p in [p for p in out if fx0 <= p[0] <= fx1 and fy0 <= p[1] <= fy1]:
        del out[p]
    for comp in _components(set(out)):
        if len(comp) < MIN_SPECK:
            for p in comp:
                del out[p]
    if spec.get("palette_size"):
        quantise(out, spec["palette_size"])
    if spec.get("hairline"):
        lower_hairline(out, spec["hairline"])
    return out


def quantise(out: dict[Px, Rgb], n: int) -> None:
    """Snap colours to n centres found in the style's own pixels (deterministic k-means, luminance-quantile seeds)."""
    cols = sorted(out.values(), key=lum)
    centres = [cols[min(len(cols) - 1, int(len(cols) * (i + 0.5) / n))] for i in range(n)]
    for _ in range(12):
        groups: list[list[Rgb]] = [[] for _ in centres]
        for c in cols:
            groups[min(range(n), key=lambda i: dist(c, centres[i]))].append(c)
        centres = [tuple(int(median(c[ch] for c in g)) for ch in range(3)) if g else centres[i] for i, g in enumerate(groups)]  # type: ignore[misc]
    for p, c in out.items():
        out[p] = centres[min(range(n), key=lambda i: dist(c, centres[i]))]


def lower_hairline(out: dict[Px, Rgb], points: tuple[tuple[int, int], ...]) -> None:
    """Front hairline fit: each forehead/temple column's top hair run is stretched (with its own source pixels) down to
    the target row; columns whose hair already reaches it, the crown contour and everything below the brows are left
    as extracted."""
    for (xa, ya), (xb, yb) in zip(points, points[1:]):
        for x in range(xa, xb + (1 if (xb, yb) == points[-1] else 0)):
            target = min(16 if FACE_KEEP[0] <= x <= FACE_KEEP[2] else 19, round(ya + (yb - ya) * (x - xa) / (xb - xa)))
            col = sorted(y for (cx, y) in out if cx == x and y < 17)
            if not col:
                continue
            top = bottom = col[0]
            while (x, bottom + 1) in out:
                bottom += 1
            if bottom >= target:
                continue
            # Only the part below the crown is stretched (the crown contour stays as extracted) and the hairline's
            # outline pixel stays one pixel thick.
            start = max(top, CROWN_Y)
            body = [out[(x, y)] for y in range(start, bottom)]
            edge = out[(x, bottom)]
            n_new = target - start
            for i in range(n_new):
                out[(x, start + i)] = body[min(len(body) - 1, i * len(body) // n_new)] if body else edge
            out[(x, target)] = edge


def split(hd: dict[Px, Rgb], has_back: bool) -> tuple[dict[Px, Rgb], dict[Px, Rgb]]:
    if not has_back:
        return hd, {}
    back = {p: c for p, c in hd.items() if p[1] >= BACK_FROM_Y and p[0] <= BACK_MAX_X}
    return {p: c for p, c in hd.items() if p not in back}, back


def to_sd(hd: dict[Px, Rgb]) -> dict[Px, Rgb]:
    """2x2 reduction: opaque when >= 2 of 4 are opaque; dark outline pixels win when they fill half the block."""
    out: dict[Px, Rgb] = {}
    for sy in range(-HEADROOM_HD // 2, SD_H - HEADROOM_HD // 2):
        for sx in range(SD_W):
            pts = [hd[(2 * sx + dx, 2 * sy + dy)] for dy in (0, 1) for dx in (0, 1) if (2 * sx + dx, 2 * sy + dy) in hd]
            if len(pts) < 2:
                continue
            dark = [c for c in pts if lum(c) < INK_LUM]
            chosen = dark if len(dark) >= 2 else pts
            out[(sx, sy)] = tuple(int(median(c[i] for c in chosen)) for i in range(3))  # type: ignore[assignment]
    return out


def render(m: dict[Px, Rgb], size: tuple[int, int], headroom: int) -> Image.Image:
    im = Image.new("RGBA", size, (0, 0, 0, 0))
    for (x, y), c in m.items():
        im.putpixel((x, y + headroom), (*c, 255))
    return im


def _verify(path: Path, size: tuple[int, int]) -> None:
    im = Image.open(path)
    assert im.mode == "RGBA" and im.size == size, f"{path}: {im.mode} {im.size}"
    data = im.get_flattened_data() if hasattr(im, "get_flattened_data") else im.getdata()
    for r, g, b, a in data:
        assert a in (0, 255), f"{path}: semi-transparent pixel"
        assert not (a and r >= 200 and b >= 200 and g <= 80), f"{path}: magenta pixel"


def contact_sheet(maps: dict[str, tuple[dict, dict]]) -> None:
    """Each style on all 6 builds (light + deep), after its reference cell at the same scale."""
    z, cw, ch = 3, 60, 120
    builds = ("snatched", "bulky", "heavy-m", "slim-f", "fit-f", "heavy-f")
    tones = ("light", "deep")
    cols = 1 + len(builds) * len(tones)
    sheet = Image.new("RGBA", (cols * cw * z, len(maps) * ch * z), (20, 36, 66, 255))
    for si, (style, (front, back)) in enumerate(maps.items()):
        spec = STYLES[style]
        k = spec["skull_w"] / SKULL_W
        rx0 = spec["skull_x0"] + (18 - SKULL_X0) * k
        ry0 = spec["crown"] + (-HEADROOM_HD - CROWN_Y) * k
        ref = _sheet(spec["sheet"]).crop((round(rx0), round(ry0), round(rx0 + cw * k), round(ry0 + ch * k)))
        sheet.paste(ref.resize((cw * z, ch * z), Image.LANCZOS), (0, si * ch * z))
        for bi, body in enumerate(builds):
            for ti, tone in enumerate(tones):
                comp = Image.new("RGBA", (HD_W, HD_H), (0, 0, 0, 0))
                comp.alpha_composite(render(back, (HD_W, HD_H), HEADROOM_HD))
                base = Image.open(HD_ROOT / "base-body" / body / f"{tone}.png").convert("RGBA")
                expr = Image.open(HD_ROOT / "expressions" / body / tone / "hero.png").convert("RGBA")
                comp.alpha_composite(base, (0, HEADROOM_HD))
                comp.alpha_composite(expr, (0, HEADROOM_HD))
                comp.alpha_composite(render(front, (HD_W, HD_H), HEADROOM_HD))
                crop = comp.crop((18, 0, 18 + cw, ch)).resize((cw * z, ch * z), Image.NEAREST)
                sheet.alpha_composite(crop, ((1 + bi * len(tones) + ti) * cw * z, si * ch * z))
    sheet.save(ART / "preview-gpt-hair.png")


def _bin_cuts(values: list[float]) -> list[float]:
    s = sorted(values)
    return [s[min(len(s) - 1, len(s) * i // RAMP_STEPS)] for i in range(1, RAMP_STEPS)]


def _bin(v: float, cuts: list[float]) -> int:
    return sum(v > c for c in cuts)


def colour_ramp(pixels: list[Rgb]) -> list[Rgb]:
    """RAMP_STEPS colours from dark to light: per-channel median of each brightness bin of a reference style."""
    cuts = _bin_cuts([lum(c) for c in pixels])
    bins: list[list[Rgb]] = [[] for _ in range(RAMP_STEPS)]
    for c in pixels:
        bins[_bin(lum(c), cuts)].append(c)
    ramp: list[Rgb] = []
    for i, b in enumerate(bins):
        b = b or bins[i - 1] if i else b
        ramp.append(tuple(int(median(c[ch] for c in b)) for ch in range(3)) if b else ramp[-1])  # type: ignore[arg-type]
    return ramp


def recolour(m: dict[Px, Rgb], cuts: list[float], ramp: list[Rgb]) -> dict[Px, Rgb]:
    return {p: ramp[_bin(lum(c), cuts)] for p, c in m.items()}


def main() -> int:
    maps: dict[str, tuple[dict, dict]] = {}
    written = 0
    for style, spec in STYLES.items():
        maps[style] = split(extract(spec), spec["back"])
    blond = extract(_cell("M", 1435, 503, 120, False))
    ramps = {
        colour: colour_ramp(list(blond.values()) if src.startswith("_") else [*maps[src][0].values(), *maps[src][1].values()])
        for colour, src in RAMP_SOURCES.items()
    }
    for style, spec in STYLES.items():
        front, back = maps[style]
        cuts = _bin_cuts([lum(c) for c in [*front.values(), *back.values()]])  # one binning for both layers
        layers = [("hair", front)] + ([("hair-back", back)] if spec["back"] else [])
        for folder, hd_native in layers:
            out_dirs = [root / folder / style for root in (HD_ROOT, SD_ROOT)]
            for out_dir in out_dirs:
                out_dir.mkdir(parents=True, exist_ok=True)
                # The style folder is generator-owned: drop stale files (e.g. the former single base.png).
                for stale in out_dir.glob("*.png"):
                    if stale.stem not in COLOURS:
                        stale.unlink()
            for colour in COLOURS:
                hd = hd_native if colour == NATIVE_COLOUR[style] else recolour(hd_native, cuts, ramps[colour])
                for root, m, size, hr in ((HD_ROOT, hd, (HD_W, HD_H), HEADROOM_HD), (SD_ROOT, to_sd(hd), (SD_W, SD_H), HEADROOM_HD // 2)):
                    dst = root / folder / style / f"{colour}.png"
                    render(m, size, hr).save(dst, format="PNG")
                    _verify(dst, size)
                    written += 1
    contact_sheet(maps)
    colour_sheet(maps, ramps)
    print(f"OK  hair: {len(STYLES)} styles x {len(COLOURS)} colours -> {written} PNGs (HD 96x200 + SD 48x100)")
    print(f"OK  contact sheet: {ART / 'preview-gpt-hair.png'}")
    return 0


def colour_sheet(maps: dict[str, tuple[dict, dict]], ramps: dict[str, list[Rgb]]) -> None:
    """Every style in the six colours on one body (art-sources/avatar-models/gpt-hair/preview-gpt-hair-colours.png)."""
    z, cw, ch = 2, 44, 60
    sheet = Image.new("RGBA", (len(COLOURS) * cw * z, len(maps) * ch * z), (20, 36, 66, 255))
    base = Image.open(HD_ROOT / "base-body" / "snatched" / "medium.png").convert("RGBA")
    expr = Image.open(HD_ROOT / "expressions" / "snatched" / "medium" / "hero.png").convert("RGBA")
    for si, style in enumerate(maps):
        for ci, colour in enumerate(COLOURS):
            comp = Image.new("RGBA", (HD_W, HD_H), (0, 0, 0, 0))
            for folder in ("hair-back", "hair"):
                f = HD_ROOT / folder / style / f"{colour}.png"
                if folder == "hair":
                    comp.alpha_composite(base, (0, HEADROOM_HD))
                    comp.alpha_composite(expr, (0, HEADROOM_HD))
                if f.is_file():
                    comp.alpha_composite(Image.open(f).convert("RGBA"))
            crop = comp.crop((25, 8, 25 + cw, 8 + ch)).resize((cw * z, ch * z), Image.NEAREST)
            sheet.alpha_composite(crop, (ci * cw * z, si * ch * z))
    sheet.save(ART / "preview-gpt-hair-colours.png")


if __name__ == "__main__":
    sys.exit(main())

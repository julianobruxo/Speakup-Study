"""Mold-driven refined avatar parts (master 192-grid), imported by scripts/generate-avatar-refined.py.

Every function here is generic: it reads geometry from scripts/avatar-art/molds.json, facial templates from
faces.json and wearable recipes from items.json. Nothing here knows a particular build, tone, colour or item.

  expression_layer   approved expression designs re-authored at master density (faces.json templates), coloured
                     against the actual skin underneath, so one template serves every tone.
  sheet_hair         a GPT-sheet hairstyle registered by its skull anchors (uniform similarity transform, premultiplied
                     Lanczos), the sheet's own anti-aliased rim restored, the legacy hairline fit applied at master,
                     face window cleared, front/back split, colours by a continuous rank-preserving recolour.
  hairline_shadow    relative darkening of forehead skin next to the hair (no per-style tuning).
  tee_jeans, sneaker, cap
                     wearables cut from the mold's regions, shaded from the body's own large-scale form, with recipe
                     details (seams, hems, laces, panels) and a hair mask for headwear.
"""

from __future__ import annotations

import json
from pathlib import Path
from statistics import median

from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
ART_SPEC = ROOT / "scripts" / "avatar-art"
T = (0, 0, 0, 0)
INK = (20, 17, 26)
HEAD = 48  # hair canvases: 48 master rows of headroom above body row 0 (HD 24, SD 12)
W, H = 192, 352
HAIR_H = H + HEAD
Px = tuple[int, int, int, int]
Layer = tuple[int, int, list[Px]]


def spec(name: str) -> dict:
    return json.loads((ART_SPEC / f"{name}.json").read_text(encoding="utf-8"))


def lum(p) -> float:
    return 0.299 * p[0] + 0.587 * p[1] + 0.114 * p[2]


def dist(a, b) -> int:
    return abs(a[0] - b[0]) + abs(a[1] - b[1]) + abs(a[2] - b[2])


def at_y(poly, y: float) -> float:
    """x of a polyline (points ordered by y) at row y; clamped at both ends."""
    if y <= poly[0][1]:
        return poly[0][0]
    for (x0, y0), (x1, y1) in zip(poly, poly[1:]):
        if y0 <= y <= y1:
            return x0 + (x1 - x0) * (y - y0) / max(1, y1 - y0)
    return poly[-1][0]


def at_x(poly, x: float) -> float:
    """y of a polyline (points ordered by x) at column x; clamped at both ends."""
    if x <= poly[0][0]:
        return poly[0][1]
    for (x0, y0), (x1, y1) in zip(poly, poly[1:]):
        if x0 <= x <= x1:
            return y0 + (y1 - y0) * (x - x0) / max(1, x1 - x0)
    return poly[-1][1]


def to_layer(im: Image.Image) -> Layer:
    data = im.get_flattened_data() if hasattr(im, "get_flattened_data") else im.getdata()
    return im.size[0], im.size[1], [p if p[3] else T for p in data]


def from_dict(pixels: dict, w: int = W, h: int = H) -> Layer:
    out = [T] * (w * h)
    for (x, y), c in pixels.items():
        if 0 <= x < w and 0 <= y < h:
            out[y * w + x] = c
    return w, h, out


def components(cells: set) -> list[set]:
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


# ── faces ─────────────────────────────────────────────────────────────────────────────────────
def expression_layer(mold: dict, expression: str, ground: Layer) -> Layer:
    """One approved expression drawn from its master template onto this mold, coloured against `ground`."""
    faces = spec("faces")
    head = mold["head"]
    absolute, relative = faces["roles"]["absolute"], faces["roles"]["relative"]
    dx, dy = head["features"]
    gw, _, gpx = ground
    out: dict[tuple[int, int], Px] = {}
    for part in faces["heads"][head["headType"]]["expressions"][expression]:
        x0, y0 = part["at"]
        for j, row in enumerate(part["rows"]):
            for i, ch in enumerate(row):
                if ch == ".":
                    continue
                x, y = x0 + i + dx, y0 + j + dy
                g = gpx[y * gw + x]
                if g[3] != 255:
                    raise SystemExit(f"{expression}: template pixel {(x, y)} is off the skin")
                if ch in absolute:
                    rgb, a = absolute[ch]
                    out[(x, y)] = (*rgb, a)
                else:
                    k = relative[ch]
                    out[(x, y)] = (*(min(255, round(g[n] * k[n])) for n in range(3)), 255)  # type: ignore[misc]
    return from_dict(out)


def face_detail(mold: dict, body: Layer, art_root: Path) -> Layer:
    """Master-density facial modelling for a refined body: the body's own pixels (its cel lighting, untouched) times the
    detail ratio of a GPT-sheet face of the same head type (sheet / its skin-only low-pass), registered by the skull
    anchors. The ratio carries the sheet's nose, cheek and jaw modelling; it is kept inside the sheet's face (away
    from its own contours), clamped, and faded to 1 at the forehead, the temple and the body outline."""
    src = spec("faces")["heads"][mold["head"]["headType"]]["source"]
    dx, dy = mold["head"]["features"]
    sheet = Image.open(art_root / src["sheet"]).convert("RGB")
    sx, cr = src["skull_x0"], src["crown"]
    face = Image.new("RGB", (W, H))
    face.paste(sheet.crop((sx - 70 - dx, cr - 12 - dy, sx - 70 - dx + W, cr - 12 - dy + H)), (0, 0))
    fpx = face.load()
    for x0, y0, x1, y1 in src["inpaint"]:  # the sheet's own brows, eyes and mouth: the expression supplies those
        x0, y0, x1, y1 = x0 + dx, y0 + dy, x1 + dx, y1 + dy
        for x in range(x0, x1 + 1):
            t, b = fpx[x, y0 - 1], fpx[x, y1 + 1]
            for y in range(y0, y1 + 1):
                f = (y - y0 + 1) / (y1 - y0 + 2)
                fpx[x, y] = tuple(round(t[k] * (1 - f) + b[k] * f) for k in range(3))
    rx0, ry0, rx1, ry1 = (v + (dx if i % 2 == 0 else dy) for i, v in enumerate(src["region"]))
    skin = Image.new("L", (W, H))
    kpx = skin.load()
    for y in range(ry0, ry1):
        for x in range(rx0, rx1):
            c = fpx[x, y]
            if c[0] - c[2] > 40 and lum(c) > 110:
                kpx[x, y] = 255
    weight = skin.filter(ImageFilter.MinFilter(9)).filter(ImageFilter.GaussianBlur(2)).load()
    num = Image.composite(face, Image.new("RGB", (W, H)), skin).filter(ImageFilter.GaussianBlur(src["radius"])).load()
    den = skin.filter(ImageFilter.GaussianBlur(src["radius"])).load()
    bw, _, bpx = body
    lo, hi = src["clamp"]
    gain = src.get("gain", 1.0)  # strength of the sheet's modelling relative to its own contrast
    fade_top, fade_back = src["fade"]
    out: dict[tuple[int, int], Px] = {}
    soft = list(bpx)
    if src.get("bandSoften"):
        # Selective anti-aliasing of the body's internal shading bands inside the face: a band pixel bordering a
        # lighter skin band takes the intermediate tone, so the doubled HD band edges stop reading as 2-px stairs.
        skin_px = lambda q: q[3] == 255 and lum(q) >= 60 and q[0] > q[2] + 20
        for y in range(ry0, ry1):
            for x in range(rx0, rx1):
                b = bpx[y * bw + x]
                if not skin_px(b) or not kpx[x, y]:
                    continue
                ring = [bpx[(y + j) * bw + x + i] for i, j in ((1, 0), (-1, 0), (0, 1), (0, -1))]
                lighter = [q for q in ring if skin_px(q) and lum(q) > lum(b) + 4]
                if lighter:
                    q = max(lighter, key=lum)
                    soft[y * bw + x] = (*(round((b[k] + q[k]) / 2) for k in range(3)), 255)  # type: ignore[assignment]
    for y in range(ry0, ry1):
        for x in range(rx0, rx1):
            b = soft[y * bw + x]
            if b[3] != 255 or lum(b) < 60 or not kpx[x, y] or den[x, y] < 77:
                continue
            if any(bpx[(y + j) * bw + x + i][3] != 255 or lum(bpx[(y + j) * bw + x + i]) < 50
                   for i in range(-3, 4) for j in range(-3, 4)):
                continue  # stay inside the body's own outline
            d = den[x, y] / 255
            fade = min(1.0, (y - ry0) / fade_top, (x - rx0) / fade_back) * weight[x, y] / 255
            c = fpx[x, y]
            ratio = [max(lo, min(hi, 1 + (c[k] / max(1.0, num[x, y][k] / d) - 1) * gain)) for k in range(3)]
            rgb = tuple(min(255, round(b[k] * (1 + (ratio[k] - 1) * fade))) for k in range(3))
            if rgb != tuple(b[:3]):
                out[(x, y)] = (*rgb, 255)  # type: ignore[assignment]
    return from_dict(out, bw, H)


def composite(*layers: Layer) -> Layer:
    im = Image.new("RGBA", (layers[0][0], layers[0][1]))
    for layer in layers:
        lw, lh, lpx = layer
        part = Image.new("RGBA", (lw, lh))
        part.putdata(lpx)
        im.alpha_composite(part)
    return to_layer(im)


# ── hair ──────────────────────────────────────────────────────────────────────────────────────
def sheet_hair(gh, style: str, sheet_bg) -> Image.Image:
    """Master hair canvas (192x400, row r = body row r - 48) for a GPT-sheet style, before colouring."""
    cell = gh.STYLES[style]
    img, mask = gh.hair_mask(cell)
    px = img.load()
    x0, y0, x1, y1 = cell["box"]
    hair: dict[tuple[int, int], Px] = {p: (*px[p], 255) for p in mask}
    for x, y in list(mask):
        for ddx in (-1, 0, 1):
            for ddy in (-1, 0, 1):
                q = (x + ddx, y + ddy)
                if q in hair or not (x0 <= q[0] < x1 and y0 <= q[1] < y1):
                    continue
                c = px[q]
                dq = dist(c, sheet_bg)
                if dq < 18:
                    continue
                inner = [px[(q[0] + i, q[1] + j)] for i in (-1, 0, 1) for j in (-1, 0, 1) if (q[0] + i, q[1] + j) in mask]
                ci = min(inner, key=lum)
                a = max(0.0, min(1.0, dq / max(1, dist(ci, sheet_bg))))
                if a < 0.08:
                    continue
                un = tuple(max(0, min(255, round((c[k] - (1 - a) * sheet_bg[k]) / a))) for k in range(3))
                if dist(un, ci) > 90:
                    continue  # not a hair/background blend (the skin side of the hairline, an ear)
                hair[q] = (*un, round(255 * a))  # type: ignore[assignment]
    # Skin seen between strands (ears, temples) is not hair: repaint it from the surrounding strands.
    hue = median(c[0] - c[2] for c in hair.values() if c[3] == 255)
    warm = {p for p, c in hair.items() if c[0] - c[2] - hue > 16 and lum(c) > 70}
    for _ in range(6):
        for p in sorted(warm):
            ring = [hair[(p[0] + i, p[1] + j)] for i in (-2, -1, 0, 1, 2) for j in (-2, -1, 0, 1, 2)
                    if (p[0] + i, p[1] + j) in hair and (p[0] + i, p[1] + j) not in warm]
            body_tones = [c for c in ring if lum(c) >= 100]  # strand body, not the dark outline strokes
            ring = body_tones if len(body_tones) >= 4 else ring
            if len(ring) >= 4:
                hair[p] = (*(int(median(c[k] for c in ring)) for k in range(3)), 255)  # type: ignore[misc]
                warm.discard(p)
    for p in warm:
        del hair[p]
    src = Image.new("RGBA", img.size)
    for p, c in hair.items():
        src.putpixel(p, c)
    # Uniform similarity transform: sheet skull (skull_x0, crown, width skull_w) -> master skull x70, crown y12, width 50.
    k = cell["skull_w"] / 50
    pad = 200
    big = Image.new("RGBA", (src.size[0] + 2 * pad, src.size[1] + 2 * pad))
    big.paste(src, (pad, pad))
    sx, sy = cell["skull_x0"] - 70 * k + pad, cell["crown"] - (HEAD + 12) * k + pad
    out = big.convert("RGBa").resize((W, HAIR_H), Image.Resampling.LANCZOS, box=(sx, sy, sx + W * k, sy + HAIR_H * k))
    out = out.convert("RGBA")
    opx = out.load()
    for y in range(HAIR_H):
        for x in range(W):
            r, g, b, a = opx[x, y]
            opx[x, y] = (0, 0, 0, 0) if a < 24 else ((r, g, b, 255) if a > 232 else (r, g, b, a))
    return out


def lower_hairline(im: Image.Image, points) -> None:
    """The legacy hairline fit at master: stretch each forehead column's top hair run down to its target row."""
    px = im.load()
    for (xa, ya), (xb, yb) in zip(points, points[1:]):
        for x in range(xa, xb + (1 if (xb, yb) == points[-1] else 0)):
            target = round(ya + (yb - ya) * (x - xa) / (xb - xa)) + HEAD
            col = [y for y in range(HEAD + 10, HEAD + 40) if px[x, y][3]]
            if not col:
                continue
            top = bottom = col[0]
            while bottom + 1 < HAIR_H and px[x, bottom + 1][3]:
                bottom += 1
            if bottom >= target:
                continue
            start = max(top, HEAD + 12)
            run = [px[x, y] for y in range(start, bottom - 1)]
            edge = [px[x, bottom - 1], px[x, bottom]]
            n = target - 1 - start
            for i in range(n):
                px[x, start + i] = run[min(len(run) - 1, i * len(run) // n)] if run else edge[0]
            px[x, target - 1], px[x, target] = edge


def hair_layers(gh, style: str, sheet_bg, face_keep, back_from: int, back_max_x: int) -> tuple[Image.Image, Image.Image | None]:
    cell = gh.STYLES[style]
    im = sheet_hair(gh, style, sheet_bg)
    if cell.get("hairline"):
        lower_hairline(im, tuple((2 * x, 2 * y) for x, y in cell["hairline"]))
    px = im.load()
    fx0, fy0, fx1, fy1 = face_keep
    for y in range(fy0 + HEAD, fy1 + HEAD + 1):
        for x in range(fx0, fx1 + 1):
            px[x, y] = (0, 0, 0, 0)
    solid = {(x, y) for y in range(HAIR_H) for x in range(W) if px[x, y][3]}
    for comp in components(solid):
        if len(comp) < 24:
            for p in comp:
                px[p] = (0, 0, 0, 0)
    if not cell["back"]:
        return im, None
    back = Image.new("RGBA", im.size)
    bpx = back.load()
    for y in range(back_from + HEAD, HAIR_H):
        for x in range(0, back_max_x + 1):
            if px[x, y][3]:
                bpx[x, y], px[x, y] = px[x, y], (0, 0, 0, 0)
    return im, back


def recolour(images: list[Image.Image], ramp: list) -> list[Image.Image]:
    """Continuous rank-preserving recolour: each pixel's brightness rank (over all layers of the style) picks its
    position on the target colour ramp, interpolated between steps. Alpha and silhouette are untouched."""
    lums = sorted(lum(p) for im in images for p in im.get_flattened_data() if p[3] >= 128)
    n, steps = len(lums), len(ramp) - 1
    import bisect

    out = []
    for im in images:
        res = im.copy()
        rpx = res.load()
        for y in range(im.size[1]):
            for x in range(im.size[0]):
                p = rpx[x, y]
                if not p[3]:
                    continue
                q = bisect.bisect_left(lums, lum(p)) / max(1, n - 1)
                f = min(steps, max(0.0, q * steps))
                i = min(steps - 1, int(f))
                t = f - i
                c = tuple(round(ramp[i][k] * (1 - t) + ramp[i + 1][k] * t) for k in range(3))
                rpx[x, y] = (*c, p[3])
        out.append(res)
    return out


def clean_hair_rim(im: Image.Image, background=(226, 236, 250)) -> Image.Image:
    """Unmix a background-like partial rim from its own adjacent opaque strands, retaining coverage and detail."""
    src = im.load()
    result = im.copy()
    dst = result.load()
    for y in range(im.height):
        for x in range(im.width):
            p = src[x, y]
            if not (0 < p[3] < 255 and dist(p, background) <= 30):
                continue
            ring = [src[x+i, y+j] for i in (-1, 0, 1) for j in (-1, 0, 1)
                    if (i or j) and 0 <= x+i < im.width and 0 <= y+j < im.height and src[x+i, y+j][3] == 255]
            if ring and not any(lum(q) >= lum(p)-4 for q in ring):
                dst[x, y] = (*max(ring, key=lum)[:3], p[3])
    return result


def hairline_shadow(front: Image.Image, body: Layer, mold: dict) -> Layer:
    """Skin next to the hair above the brows, darkened relative to itself (0.84 touching, 0.92 one pixel away)."""
    bw, bh, bpx = body
    fpx = front.load()
    brow = mold["head"]["brow"]
    covered = lambda x, y: 0 <= x < W and 0 <= y + HEAD < HAIR_H and fpx[x, y + HEAD][3] >= 160
    out: dict[tuple[int, int], Px] = {}
    for y in range(mold["head"]["crown"], brow - 1):
        for x in range(bw):
            b = bpx[y * bw + x]
            if b[3] != 255 or lum(b) < 50 or covered(x, y):
                continue
            d = min((max(abs(i), abs(j)) for i in range(-2, 3) for j in range(-2, 3) if covered(x + i, y + j)), default=0)
            if d:
                k = 0.84 if d == 1 else 0.92
                out[(x, y)] = (round(b[0] * k), round(b[1] * k), round(b[2] * k), 255)
    keep = {p for p in out if sum((p[0] + i, p[1] + j) in out for i in (-1, 0, 1) for j in (-1, 0, 1)) >= 3}
    return from_dict({p: out[p] for p in keep}, bw, bh)


# ── wearables ─────────────────────────────────────────────────────────────────────────────────
def regions(mold: dict, body: Layer) -> dict[tuple[int, int], str]:
    """Label every opaque body pixel: head, torso, armN/armF, pelvis, legN/legF, footN/footF."""
    w, h, px = body
    neck = mold["neckline"]
    lab: dict[tuple[int, int], str] = {}
    for y in range(h):
        for x in range(w):
            if not px[y * w + x][3]:
                continue
            top = at_x(neck, x) if neck[0][0] <= x <= neck[-1][0] else neck[0][1]
            arms = y <= mold["armNear"][-1][1]
            if y < top:
                lab[(x, y)] = "head"
            elif arms and x < at_y(mold["armNear"], y):
                lab[(x, y)] = "armN"
            elif arms and x > at_y(mold["armFar"], y):
                lab[(x, y)] = "armF"
            elif y < mold["waist"]:
                lab[(x, y)] = "torso"
            elif y < mold["crotch"]:
                lab[(x, y)] = "pelvis"
            elif x < mold["legSplit"]:
                lab[(x, y)] = "footN" if y >= mold["ankle"]["near"] else "legN"
            else:
                lab[(x, y)] = "footF" if y >= mold["ankle"]["far"] else "legF"
    return lab


def form(body: Layer, cells: set, radius: float) -> dict[tuple[int, int], float]:
    """Large-scale light on the body: brightness / the median of its own material (skin, base clothing), with ink and
    small muscle lines smoothed away by a wide blur. 1.0 = the material's mid tone."""
    w, h, px = body
    skin = lambda c: c[0] > c[2] + 20
    groups: dict[bool, list[float]] = {True: [], False: []}
    vals: dict[tuple[int, int], tuple[float, bool]] = {}
    for p in cells:
        c = px[p[1] * w + p[0]]
        if c[3] == 255 and lum(c) >= 60 or (c[3] == 255 and not skin(c) and lum(c) >= 30):
            vals[p] = (lum(c), skin(c))
            groups[skin(c)].append(lum(c))
    refs = {k: median(v) for k, v in groups.items() if v}
    im = Image.new("L", (w, h), 128)
    for p in cells:
        if p in vals:
            v = vals[p][0] / refs[vals[p][1]]
        else:
            ring = [vals[q][0] / refs[vals[q][1]] for q in ((p[0] + i, p[1] + j) for i in range(-3, 4) for j in range(-3, 4)) if q in vals]
            v = median(ring) if ring else 1.0
        im.putpixel(p, max(0, min(255, round(v * 128))))
    blurred = im.filter(ImageFilter.GaussianBlur(radius))
    return {p: blurred.getpixel(p) / 128 for p in cells}


def shade_index(v: float, step: float = 0.11, lo: int = 1, hi: int = 4) -> int:
    return max(lo, min(hi, 2 + round((1 - v) / step)))


def outline(cells: set) -> set:
    return {p for p in cells if any((p[0] + i, p[1] + j) not in cells for i, j in ((1, 0), (-1, 0), (0, 1), (0, -1)))}


def soften_corners(pixels: dict, cells: set) -> None:
    """Selective anti-aliasing: outline spurs and convex corners (<= 3 of 8 neighbours) become partly transparent."""
    for p in outline(cells):
        n = sum((p[0] + i, p[1] + j) in cells for i in (-1, 0, 1) for j in (-1, 0, 1) if i or j)
        if n <= 3 and p in pixels:
            c = pixels[p]
            pixels[p] = (c[0], c[1], c[2], 150)


def stroke(points, width: int = 1) -> set:
    im = Image.new("L", (W, H))
    ImageDraw.Draw(im).line([tuple(p) for p in points], fill=255, width=width)
    return {(x, y) for y in range(H) for x in range(W) if im.getpixel((x, y))}


def poly_cells(points) -> set:
    im = Image.new("L", (W, H))
    ImageDraw.Draw(im).polygon([tuple(p) for p in points], fill=255)
    return {(x, y) for y in range(H) for x in range(W) if im.getpixel((x, y))}


def cylinder(cells: set, part, formv: dict) -> dict[tuple[int, int], int]:
    """Classic pixel-art cloth light: per part and row, lit band on the left (light from the upper left), base,
    then shade and core shadow on the right; strong body forms (pecs, knees) nudge it one step."""
    runs: dict[tuple[str, int], list[int]] = {}
    for p in cells:
        runs.setdefault((part(p), p[1]), []).append(p[0])
    out: dict[tuple[int, int], int] = {}
    for (_, y), xs in runs.items():
        xs.sort()
        start = 0
        for i in range(1, len(xs) + 1):
            if i == len(xs) or xs[i] != xs[i - 1] + 1:
                a, b = xs[start], xs[i - 1]
                for x in xs[start:i]:
                    u = (x - a) / max(1, b - a)
                    base = 1 if u < 0.14 else (2 if u < 0.70 else (3 if u < 0.88 else 4))
                    f = formv.get((x, y), 1.0)
                    out[(x, y)] = max(1, min(4, base + (-1 if f > 1.10 else (1 if f < 0.86 else 0))))
                start = i
    return out


def tee_jeans(mold: dict, item: dict, cut: dict, body: Layer) -> Layer:
    w, h, px = body
    lab = regions(mold, body)
    top, bottom = item["top"], item["bottom"]
    tramp, jramp = top["ramp"], bottom["ramp"]
    leg_end = mold[bottom.get("legEnd", "ankle")]  # trousers to the ankles, shorts to the knees
    sleeves = cut.get("sleeve") or {"near": -1, "far": -1}  # no sleeve rows: sleeveless top
    neck_drop = top.get("neckDrop", 0)
    # ── bottom: pelvis + legs down to leg_end, straight-cut (outer edges eased over 9 rows, +flare px)
    jeans: set = set()
    for side, leg in (("near", "legN"), ("far", "legF")):
        rows: dict[int, tuple[int, int]] = {}
        for (x, y), r in lab.items():
            if r == leg or (r == "pelvis" and (x < mold["legSplit"]) == (side == "near")):
                lo, hi = rows.get(y, (x, x))
                rows[y] = (min(lo, x), max(hi, x))
        for y in range(mold["waist"] - 2, leg_end[side] + 2):
            near = [rows[yy] for yy in range(y - 4, y + 5) if yy in rows]
            if y not in rows or not near:
                continue
            lo = min(r[0] for r in near) - bottom["flare"]
            hi = max(r[1] for r in near) + bottom["flare"]
            if y >= mold["crotch"]:  # keep the gap between the legs
                if side == "near":
                    hi = min(hi, rows[y][1] + 1)
                else:
                    lo = max(lo, rows[y][0] - 1)
            jeans |= {(x, y) for x in range(lo, hi + 1)}
    jform = form(body, jeans & set(lab), 4.0)
    split = mold["legSplit"]
    jshade = cylinder(jeans, lambda p: "N" if p[0] < split else "F", jform)
    pix: dict[tuple[int, int], Px] = {}
    for p in jeans:
        pix[p] = (*jramp[jshade[p]], 255)
    seam_c = tuple(bottom["seam"])
    for p in jeans:  # waistband
        if p[1] <= mold["waist"] + 2:
            pix[p] = (*jramp[min(5, jshade[p] + 1)], 255)
    for x in cut["loops"]:
        for y in range(mold["waist"] - 2, mold["waist"] + 3):
            if (x, y) in jeans:
                pix[(x, y)] = (*jramp[0], 255)
    for y in range(mold["waist"] + 3, mold["crotch"] - 4):  # fly
        if (split, y) in jeans:
            pix[(split, y)] = (*jramp[5], 255)
            pix[(split + 2, y)] = (*seam_c, 255)
    for line in cut["pockets"]:
        for p in stroke(line) & jeans:
            pix[p] = (*jramp[5], 255)
    for side in ("near", "far"):  # knee light band and the rolled hem cuff
        k = mold["knee"][side]
        for p in jeans:
            if (p[0] < split) == (side == "near") and k - 1 <= p[1] <= k + 1:
                c = pix[p]
                pix[p] = (*jramp[max(0, jramp.index(list(c[:3])) - 1)], 255) if list(c[:3]) in jramp else c
            a = leg_end[side] + 1
            if (p[0] < split) == (side == "near") and a - bottom["cuff"] < p[1] <= a:
                pix[p] = (*jramp[1 if p[1] > a - bottom["cuff"] + 1 else 3], 255)
    for line in cut["jeansFolds"]:
        for p in stroke(line) & jeans:
            pix[p] = (*jramp[4], 255)
    inner = {p for p in jeans if px[p[1] * w + p[0]][3] and lum(px[p[1] * w + p[0]]) < 50
             and {lab.get((p[0] + i, p[1] + j)) for i in (-3, 0, 3) for j in (-2, 0, 2)} >= {"legN", "legF"}}
    for p in outline(jeans) | inner:
        pix[p] = (*INK, 255)
    # ── tee: torso + upper arms down to the sleeve line, to the hem; 1 px of cloth thickness
    tee: set = set()
    for (x, y), r in lab.items():
        if y > cut["hem"]:
            continue
        if r in ("torso", "pelvis") or (r == "armN" and y <= sleeves["near"]) or (r == "armF" and y <= sleeves["far"]):
            tee.add((x, y))
    neck = [[x, y + neck_drop] for x, y in mold["neckline"]]
    tee -= {p for p in tee if neck[0][0] <= p[0] <= neck[-1][0] and p[1] < at_x(neck, p[0])}
    ring = {(x + i, y + j) for (x, y) in tee for i in (-1, 0, 1) for j in (-1, 0, 1)} - tee
    tee |= {p for p in ring if lab.get(p) not in ("head",) and p[1] <= cut["hem"]
            and not (neck[0][0] <= p[0] <= neck[-1][0] and p[1] < at_x(neck, p[0]))}
    for side, arm in (("near", "armN"), ("far", "armF")):  # sleeve opening one pixel wider than the arm
        y = sleeves[side]
        xs = [x for (x, yy), r in lab.items() if yy == y and r == arm]
        if xs:
            tee |= {(x, yy) for x in range(min(xs) - 1, max(xs) + 2) for yy in (y - 1, y)}
    tform = form(body, tee & set(lab), 4.0)
    sleeve = lambda p: lab.get(p, "torso") if lab.get(p) in ("armN", "armF") else (
        "armN" if p[0] < at_y(mold["armNear"], p[1]) else ("armF" if p[0] > at_y(mold["armFar"], p[1]) else "torso"))
    tshade = cylinder(tee, sleeve, tform)
    for p in tee:
        pix[p] = (*tramp[tshade[p]], 255)
    for p in tee:  # collar rib, sleeve hems and bottom hem one step darker
        x, y = p
        idx = tshade[p]
        nl = at_x(neck, x) if neck[0][0] <= x <= neck[-1][0] else -99
        r = lab.get(p, "")
        band = (0 <= y - nl < top["collar"] + 1) or (y > cut["hem"] - top["band"]) or (
            r == "armN" and y > sleeves["near"] - top["band"]) or (r == "armF" and y > sleeves["far"] - top["band"])
        if band:
            pix[p] = (*tramp[min(5, idx + 1)], 255)
    for line in cut["teeFolds"]:
        for p in stroke(line) & tee:
            pix[p] = (*tramp[4], 255)
    arm_contour = {p for p in tee if px[p[1] * w + p[0]][3] and lum(px[p[1] * w + p[0]]) < 50 and len(
        {lab.get((p[0] + i, p[1] + j), "") for i in (-2, 0, 2) for j in (-2, 0, 2)} & {"torso", "armN", "armF"}) >= 2}
    for p in arm_contour:
        pix[p] = (*tramp[5], 255)
    for p in outline(tee):
        pix[p] = (*INK, 255)
    soften_corners(pix, jeans | tee)
    return from_dict(pix, w, h)


def sneaker(mold: dict, item: dict, cut: dict, body: Layer) -> Layer:
    w, h, px = body
    lab = regions(mold, body)
    up, sole = item["upper"], item["sole"]
    pix: dict[tuple[int, int], Px] = {}
    for side, foot in (("near", "footN"), ("far", "footF")):
        cells = {p for p, r in lab.items() if r == foot or (r == ("legN" if side == "near" else "legF") and p[1] >= mold["ankle"][side] - item.get("rise", 3))}
        cells |= {(x + i, y + j) for (x, y) in cells for i in (-1, 0, 1) for j in (0, 1)
                  if y + j <= mold["sole"][side] and lab.get((x + i, y + j), foot) == foot}
        f = form(body, cells & set(lab), 2.0)
        low = {x: max(y for (xx, y) in cells if xx == x) for (x, _) in cells}
        for p in cells:
            pix[p] = (*up[shade_index(f.get(p, 1.0), 0.13)], 255)
        xs = sorted(low)
        for p in cells:  # rubber sole (white, a grey tread line at the bottom)
            d = low[p[0]] - p[1]
            if d < item["soleRows"]:
                pix[p] = (*sole[2 if d == 0 else (1 if d == 1 else 0)], 255)
        toe = cut["toe"][side]
        for p in cells:  # toe cap
            d = low[p[0]] - p[1]
            inset = 4 + 2 * max(0, d - item["soleRows"])  # front view: a rounded cap, narrower towards its top
            if d < item["soleRows"] + 3 and ((toe == "right" and p[0] >= xs[-1] - 7) or (
                    toe == "front" and xs[0] + inset <= p[0] <= xs[-1] - inset and d >= item["soleRows"])):
                pix[p] = (*sole[0 if d > item["soleRows"] else 1], 255)
        for x, y in cut["laces"][side]:
            for q in ((x, y), (x + 1, y), (x - 1, y)):
                if q in cells:
                    pix[q] = (*item["laces"], 255)
        top = min(y for (_, y) in cells)
        for p in outline(cells) | {q for q in cells if q[1] == top}:
            pix[p] = (*INK, 255)
        for p in cells:  # sole/upper boundary line
            if low[p[0]] - p[1] == item["soleRows"] and p not in outline(cells):
                pix[p] = (*sole[2], 255)
        soften_corners(pix, cells)
    return from_dict(pix, w, h)


def cap_hair_cut(cut: dict) -> set:
    """Hair-canvas pixels a cap hides: everything above its band line; behind the cap the line keeps falling gently,
    so hair that comes out from under the back of the cap starts just below the cap's edge."""
    band, (x0, x1) = cut["band"], cut["dome"]
    def line(x: int) -> int:
        if x < x0:
            return round(at_x(band, x0)) - 1 + (x0 - x) // 3
        return round(at_x(band, min(x, x1))) - 1
    return {(x, y + HEAD) for x in range(W) for y in range(-HEAD, line(x))}


def under_headwear(layers: list[Image.Image | None], cut: set) -> list[Image.Image | None]:
    """Hair worn under headwear: the cut region removed and every new edge re-outlined in the style's own darkest
    tone, so hair emerging from under the headwear has a finished contour (no cut edges in mid-air)."""
    solid = [p for im in layers if im for p in im.get_flattened_data() if p[3] == 255]
    ink = sorted(solid, key=lum)[max(0, len(solid) // 50)] if solid else INK
    out: list[Image.Image | None] = []
    for im in layers:
        if im is None:
            out.append(None)
            continue
        res = im.copy()
        px, opx = res.load(), im.load()
        for x, y in cut:
            px[x, y] = (0, 0, 0, 0)
        edge = [(x, y) for (x, y) in cut if opx[x, y][3] >= 128]
        for x, y in edge:
            for q in ((x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)):
                if 0 <= q[0] < W and 0 <= q[1] < HAIR_H and q not in cut and px[q][3] >= 128:
                    px[q] = (ink[0], ink[1], ink[2], 255)
        out.append(res)
    return out


def cap(mold: dict, item: dict, cut: dict, body: Layer) -> tuple[Layer, Layer]:
    """Headwear layer (body grid) and its hair mask (hair canvas: opaque = hair hidden)."""
    ramp = item["ramp"]
    band = cut["band"]
    x0, x1 = cut["dome"]
    skull = mold["head"]["skull"]
    cx = (skull[0] + skull[1]) / 2
    rx = (x1 - x0) / 2
    dome = set()
    for x in range(x0, x1 + 1):
        bottom = round(at_x(band, x))
        t = (x - cx) / rx
        topy = cut["top"] + round((bottom - cut["top"]) * (1 - (1 - min(1.0, t * t)) ** 0.5))
        if bottom - topy >= 3:  # no one-pixel slivers at the dome ends
            dome |= {(x, y) for y in range(topy, bottom + 1)}
    brim = poly_cells(cut["brim"])
    lx, ly = cut["light"]
    pix: dict[tuple[int, int], Px] = {}
    for p in dome:
        d = ((p[0] - lx) ** 2 + (p[1] - ly) ** 2) ** 0.5
        idx = 1 if d < 10 else (2 if d < 26 else (3 if d < 38 else 4))
        if round(at_x(band, p[0])) - p[1] < 3:
            idx = min(5, idx + 1)
        pix[p] = (*ramp[idx], 255)
    for line in cut["seams"]:
        for p in stroke(line) & dome:
            pix[p] = (*ramp[min(5, ramp.index(list(pix[p][:3])) + 1)], 255)
    for p in brim:
        under = p[1] >= max(y for (x, y) in brim if x == p[0]) - 1
        pix[p] = (*ramp[4 if under else (1 if p[1] <= min(y for (x, y) in brim if x == p[0]) + 1 else 2)], 255)
    if cut.get("button"):
        bx, by = cut["button"]
        for q in ((bx, by), (bx + 1, by), (bx, by + 1), (bx + 1, by + 1)):
            pix[q] = (*item["button"], 255)
    cells = dome | brim
    for p in outline(cells) | (outline(brim) & dome):
        pix[p] = (*INK, 255)
    soften_corners(pix, cells)
    for x in range(x0 + 2, x1 + 3):  # the cap's own shadow on the forehead, under the band and brim
        for dy in (1, 2):
            p = (x, round(at_x(band, x)) + dy)
            if p not in cells and body[2][p[1] * body[0] + p[0]][3] == 255:
                pix[p] = (0, 0, 0, item["shadowAlpha"] if dy == 1 else item["shadowAlpha"] // 2)
    mask = cap_hair_cut(cut)

    return from_dict(pix), from_dict({p: (0, 0, 0, 255) for p in mask}, W, HAIR_H)


def tailored_outfit(mold: dict, item: dict, cut: dict, body: Layer) -> Layer:
    """Existing garment families on the shared mold: structured shirts, knitwear, jackets, coats and skirts.

    All style choices are recipe data. The underlying fitted panels, light direction and part boundaries are the
    same as the approved tee/jeans recipe; details are drawn at master density, never scaled from a card image.
    """
    layer = tee_jeans(mold, item, cut, body)
    w, h, data = layer
    pix = {(x,y): data[y*w+x] for y in range(h) for x in range(w) if data[y*w+x][3]}
    ramp = item["top"]["ramp"]
    lab = regions(mold, body)
    detail = item["detail"]
    cx = round((mold["neckline"][0][0] + mold["neckline"][-1][0])/2)
    hem = cut["hem"]
    top_cells = {p for p,c in pix.items() if p[1] <= hem and list(c[:3]) in ramp}

    def ink_line(points, colour, cells=top_cells):
        for p in stroke(points) & cells:
            pix[p] = (*colour,255)

    if detail.get("sleeveRamp"):
        for p in top_cells:
            if lab.get(p) in ("armN","armF"):
                pix[p] = (*detail["sleeveRamp"][ramp.index(list(pix[p][:3]))],255)
    if detail.get("open"):
        inner = detail["innerRamp"]
        for p in top_cells:
            opening = 7 if p[1] < mold["waist"] else 9
            if abs(p[0]-cx) <= opening:
                pix[p] = (*inner[ramp.index(list(pix[p][:3]))],255)
        for side in (-1,1):
            ink_line([[cx+side*8,91],[cx+side*8,hem]],ramp[5])
            ink_line([[cx+side*10,98],[cx+side*10,hem-3]],ramp[0])
    if detail.get("collar"):
        for side in (-1,1):
            tri=poly_cells([[cx+side*3,84],[cx+side*17,77],[cx+side*11,99]]) & top_cells
            for p in tri:pix[p]=(*ramp[1 if p[0]<cx else 3],255)
            for p in outline(tri):pix[p]=(*ramp[5],255)
    if detail.get("buttons"):
        ink_line([[cx,91],[cx,hem-3]],ramp[4])
        ink_line([[cx+2,94],[cx+2,hem-4]],ramp[1])
        for y in range(99,min(hem-4,detail.get("buttonEnd",hem)),13):
            for p in ((cx,y),(cx+1,y),(cx,y+1)):
                if p in top_cells:pix[p]=(*detail.get("buttonColour",[224,228,234]),255)
    if detail.get("hood"):
        for side in (-1,1):
            ink_line([[cx+side*18,78],[cx+side*12,95],[cx+side*4,105]],ramp[4])
            ink_line([[cx+side*8,93],[cx+side*7,119]],ramp[0])
        ink_line([[cx-21,hem-24],[cx-15,hem-9],[cx+16,hem-9],[cx+23,hem-25]],ramp[4])
        ink_line([[cx-14,hem-9],[cx+15,hem-9]],ramp[1])
    if detail.get("pockets"):
        for side in (-1,1):
            ink_line([[cx+side*15,hem-26],[cx+side*25,hem-31]],ramp[5])
            ink_line([[cx+side*15,hem-24],[cx+side*25,hem-29]],ramp[1])
    if detail.get("texture"):
        for p in top_cells:
            if (p[0]*3+p[1])%23==0 and abs(p[0]-cx)>12:
                c=pix[p]
                if list(c[:3]) in ramp:pix[p]=(*ramp[max(0,ramp.index(list(c[:3]))-1)],255)
    if detail.get("letter"):
        for y,row in enumerate(detail["letter"]):
            for x,v in enumerate(row):
                if v=='#':
                    p=(cx+15+x,105+y)
                    if p in top_cells:pix[p]=(239,242,249,255)
    if detail.get("coatHem"):
        bottom=detail["coatHem"]
        left=round(at_y(mold["armNear"],mold["waist"]))
        right=round(at_y(mold["armFar"],mold["waist"]))
        panels=set()
        for side in (-1,1):
            edge=left if side==-1 else right
            cells=poly_cells([[edge,mold["waist"]-1],[cx+side*9,mold["waist"]-1],
                              [cx+side*12,bottom],[edge+side*17,bottom]])
            cells={p for p in cells if lab.get(p) not in ("armN","armF")}
            panels|=cells
            shading=cylinder(cells,lambda p: str(side),form(body,cells & set(lab),5.0))
            for p in cells:pix[p]=(*ramp[shading[p]],255)
            for p in outline(cells):pix[p]=(*INK,255)
            ink_line([[edge+side*2,mold["waist"]+10],[edge+side*5,bottom-5]],ramp[4],cells)
            ink_line([[cx+side*18,mold["waist"]+18],[cx+side*24,bottom-12]],ramp[1],cells)
            ink_line([[cx+side*19,mold["waist"]+19],[cx+side*25,bottom-11]],ramp[4],cells)
        if detail.get("trim"):
            trim=detail["trim"]
            for side in (-1,1):
                ink_line([[cx+side*10,96],[cx+side*10,mold["waist"]],[cx+side*12,bottom-1]],trim,top_cells|panels)
                edge=left if side==-1 else right
                ink_line([[edge,mold["waist"]+8],[edge+side*15,bottom-2]],trim,panels)
            ink_line([[cx-14,88],[cx,96],[cx+14,88]],trim)
            trim_edges=outline(panels)
            for p in panels:
                if bottom-3<=p[1]<bottom and p not in trim_edges:pix[p]=(*trim,255)
    if detail.get("skirtHem"):
        bottom=cut.get("skirtHem",detail["skirtHem"])
        for p in list(pix):
            if p[1]>=mold["waist"]-2 and p not in top_cells:del pix[p]
        left=round(at_y(mold["armNear"],mold["waist"]))
        right=round(at_y(mold["armFar"],mold["waist"]))
        cells=poly_cells([[left,mold["waist"]-2],[right,mold["waist"]-2],[right+10,bottom],[left-10,bottom]])
        cells={p for p in cells if lab.get(p) not in ("armN","armF")}
        br=item["bottom"]["ramp"]
        for x,y in cells:pix[(x,y)]=(*br[2 if (x-left)%9<5 else 4],255)
        for p in outline(cells):pix[p]=(*INK,255)
        soften_corners(pix,cells)
    return from_dict(pix,w,h)


def eyewear(mold: dict, item: dict, cut: dict, body: Layer) -> Layer:
    """Lens outlines, bridge and temple on the expression anchors; transparent optical lenses preserve the eyes."""
    dx,dy=mold["head"]["features"]
    pix={}
    for box in item["lenses"]:
        x0,y0,x1,y1=box;x0+=dx;x1+=dx;y0+=dy;y1+=dy
        mask=Image.new('L',(W,H));draw=ImageDraw.Draw(mask)
        if item.get("round"):draw.ellipse((x0,y0,x1,y1),fill=255)
        else:draw.rounded_rectangle((x0,y0,x1,y1),radius=2,fill=255)
        cells={(x,y) for y in range(y0,y1+1) for x in range(x0,x1+1) if mask.getpixel((x,y))}
        for p in cells:
            if p in outline(cells):pix[p]=(*item["frame"],255)
            elif item.get("lens"):pix[p]=(*item["lens"],255)
        for p in cells:
            if p[0]==x0+2 and y0+2<=p[1]<=y0+4:pix[p]=(*item["glint"],255)
    for line in item["bridge"]:
        for x,y in stroke(line):pix[(x+dx,y+dy)]=(*item["frame"],255)
    return from_dict(pix)


def headband(mold: dict, item: dict, cut: dict, body: Layer) -> Layer:
    pixels={};band=item["band"]
    for x in range(band[0][0],band[-1][0]+1):
        top=round(at_x(band,x))
        for y in range(top,top+item["width"]):
            idx=0 if y==top+1 else 2 if y==top+2 else 4
            pixels[(x,y)]=(*item["ramp"][idx],255)
    for p in outline(set(pixels)):pixels[p]=(*INK,255)
    soften_corners(pixels,set(pixels))
    return from_dict(pixels)

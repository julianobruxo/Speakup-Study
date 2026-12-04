"""Refined avatar sprites (C2): one 192-grid master per layer, deterministic HD/SD derivatives, generated manifest.

Vertical slice (user-approved direction, 2026-12-03): the refined reference's exact configuration
  fit-f body / deep tone / Relaxado (eyes "hero") / spiky hair in silver (prateado).

Layers produced (paths mirror the production sprite tree under public/avatars/refined/{master,hd,sd}/):
  base-body/<build>/<tone>.png              C2 edge refinement of the existing body art (no redesign):
      selective Scale2x (EPX) chain from the native 96x176 pixels, acting only on silhouette edges, dark inner contours
      and skin shading-band boundaries; coverage from a contour-smoothed silhouette (x8 mask, 9x9 majority) -> partial
      alpha on the outer edge. Interior pixels away from edges keep their exact colours.
  hair/<style>/<colour>.png                 full-density hair taken 1:1 from the GPT reference sheet (translation only),
      the sheet's own anti-aliased rim restored by un-mixing rim pixels against the sheet background (no invented
      coverage), hair cleared from the expression window and the sheet face's own outline excluded per style (no
      strands over the eyes or down the cheek; fringe above the brows is kept), recoloured with the continuous
      rank-preserving transform to the refined reference's medium silver-grey.
  hair-shadow/<style>/<build>/<tone>.png    the reference's own hairline shadow (skin darker than the cheek next to the
      hair), as relative darkening of this build/tone's skin; drawn between the body and the expression.

Derivatives: HD = exact 2x2, SD = exact 4x4 premultiplied reductions of the master (colour of a partial pixel = mean of
the opaque sub-pixels only, so no background-coloured halo is possible).
Face: original deep-tone reference anatomy and lighting, female GPT forehead and sheet 3 Relaxado half-smile.
The approved bundle is listed whole (REFINED_BUNDLES); the renderer uses it only as a complete unit.

Mold-driven production (scripts/avatar-art/production.json, parts in scripts/avatar-refined-parts.py): bases (C2 body +
master expressions from faces.json), GPT-sheet hair with front/back layers and six colours, hairline shadows and
wearables (items.json recipes on molds.json geometry). Their paths form REFINED_ASSETS, a component pool the renderer
combines by rule; the approved bundle above stays a held baseline that is only used as a complete unit.

usage: python scripts/generate-avatar-refined.py [--out DIR] [--art DIR] [--manifest PATH]
  default: public/avatars/refined + src/content/avatars/refinedSprites.ts from scripts/avatar-art/
  --out DIR        write the PNG tree elsewhere (no manifest unless --manifest is given)
  --art DIR        read molds/faces/items/production JSON from another folder (e.g. to trial a new item)
  --manifest PATH  write the manifest to PATH
"""

from __future__ import annotations

import importlib.util
import hashlib
import json
import shutil
import sys
import tempfile
from pathlib import Path, PurePosixPath
from statistics import median

from PIL import Image, ImageDraw, ImageFilter

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parent.parent
_spec = importlib.util.spec_from_file_location("gpt_hair", ROOT / "scripts" / "generate-reboot-gpt-hair.py")
assert _spec and _spec.loader
gh = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(gh)  # type: ignore[union-attr]
_parts = importlib.util.spec_from_file_location("avatar_parts", ROOT / "scripts" / "avatar-refined-parts.py")
assert _parts and _parts.loader
ap = importlib.util.module_from_spec(_parts)
_parts.loader.exec_module(ap)  # type: ignore[union-attr]

HD_SRC = ROOT / "public" / "avatars" / "sprites-hd"
REFERENCE = ROOT / "art-sources" / "avatar-models" / "refined" / "reference-fit-f-deep-spiky.png"
MANIFEST = ROOT / "src" / "content" / "avatars" / "refinedSprites.ts"
T = (0, 0, 0, 0)
Px = tuple[int, int, int, int]
SHEET_BG = (226, 236, 250)

SLICE = [("fit-f", "deep", "hair-free-spiky", "prateado")]
# Sheet cells (skull back x, skull top y) per style: master placement is pure translation onto skull x70 / crown y12.
HAIR_CELLS = {"hair-free-spiky": ("M", 180, 503, 46)}
# Per-style source exclusions (sheet px relative to the skull origin): the sheet face's own outline that the hair mask's
# outline rule absorbs. Spiky: the right cheek contour below the temple.
HAIR_EXCLUDE = {"hair-free-spiky": ((42, 32, 60, 50),)}
SHADOW_MAX_Y = 33  # body grid: hairline shadow only above the brows (below that the sheet's darker skin is eye/brow shading)
FACE_KEEP_MASTER = (88, 34, 115, 73)  # x0, y0, x1, y1 on the body grid: brows/eyes/mouth window (HD 44..57 x 17..36)
REF_HAIR_BOX = (530, 120, 780, 300)  # refined reference: hair region used for the silver ramp


ART = ROOT / "art-sources/avatar-models"
FEMALE = ART / "gpt-hair/sheet-female.png"
RELAXADO = ART / "expressions/expressions 3.jpeg"
# Restore ignored originals at these paths before running with Python 3.14 / Pillow 13.0.
# The only imported extraction helper is scripts/generate-reboot-gpt-hair.py (hair_mask and _cell).
SOURCE_HASHES = {
    REFERENCE: "070a85331ac420e3fc77488c877964a24f9e61e0127c5da0fd0807ef8fbe1a66",
    FEMALE: "66f884e31710470a7cc210db11dbb7cb93de40ad5608eb8c9ca4b208708e950d",
    ART / "gpt-hair/sheet-male.png": "8fc9eca570d275ac41a2ff3b83172863e3848dee7b6517f67851c80d0260384e",
    RELAXADO: "75017fd519b8fc54c1efa1ef090bd15e5a4cc1d3447e062283cf3bb17e26c296",
    HD_SRC / "base-body/fit-f/deep.png": "4447495139dc52b2f7773ecc874ceead5f83d7a67736752710a250d51fa29249",
}


def check_sources():
    for path, digest in SOURCE_HASHES.items():
        if not path.is_file() or hashlib.sha256(path.read_bytes()).hexdigest() != digest:
            raise SystemExit(f"Restore {path.relative_to(ROOT)} (SHA-256 {digest})")


def refine_face(body):
    """Register the reference by its temple and chin. Keep the torso and hair as separate immutable art."""
    width, height, skin = body
    ref = Image.open(REFERENCE).convert("RGB")
    # Trace the exposed skin, ear and jaw in the original screenshot. Stay inside the hair/background
    # boundary so its matte and its particular fringe cannot be baked into the canonical face.
    mask = Image.new("L", ref.size)
    ImageDraw.Draw(mask).polygon([
        (601,272),(609,271),(618,275),(630,285),(635,269),(640,267),
        (643,258),(660,259),(662,235),(673,227),(688,232),(691,258),
        (713,258),(715,263),(717,269),(716,287),(716,311),(712,321),
        (696,346),(687,355),(677,355),(661,349),(641,340),(626,330),
        (620,321),(616,307),(603,301),(599,293),(598,281),
    ], fill=255)
    mask = mask.filter(ImageFilter.GaussianBlur(1))
    # Crop at original density, then area-filter once into the 192-grid. No legacy expression input.
    box = (594, 226, 722, 354)
    size = (50, 50)
    reference = ref.resize(size, Image.Resampling.LANCZOS, box)
    coverage = mask.resize(size, Image.Resampling.LANCZOS, box)
    base = Image.new("RGBA", (width, height))
    features = Image.new("RGBA", base.size)
    # The reference fringe hides the bald forehead. As in the fidelity extraction, use clean
    # native forehead skin from the corresponding female cell and preserve its local lighting.
    female = Image.open(FEMALE).convert("RGB")
    forehead = female.crop((1149, 50, 1170, 61))
    anchor = forehead.getpixel((10, 6))
    deep = reference.getpixel((31, 14))
    for y in range(24, 37):
        for x in range(86, 115):
            source = forehead.getpixel((min(20, (x - 86) * 21 // 29), min(10, (y - 24) * 11 // 13)))
            rgb = tuple(min(255, round(deep[k] * source[k] / anchor[k])) for k in range(3))
            edge = min(x - 86, 114 - x, y - 24, 36 - y)
            base.putpixel((x, y), (*rgb, min(skin[y * width + x][3], edge * 42)))

    # The source contains expression ink in the canonical skin area. Interpolate only
    # across the eye sockets and lips, between their own unmarked upper and lower margins.
    for y in range(50):
        for x in range(50):
            X, Y = x + 69, y + 21
            alpha = min(coverage.getpixel((x, y)), skin[Y * width + X][3])
            if alpha < 8:
                continue
            rgb = reference.getpixel((x, y))
            socket = (16 <= x <= 36 or 38 <= x <= 47) and 15 <= y <= 28
            lips = 28 <= x <= 40 and 38 <= y <= 45
            if socket or lips:
                lo, hi = (14, 29) if socket else (37, 46)
                # Sample clean skin away from the hair, bridge of the nose and jaw outline.
                sample_x = min(41, max(22, x)) if socket else min(36, max(28, x))
                top = reference.getpixel((sample_x, lo))
                bottom = reference.getpixel((sample_x, hi))
                if socket:
                    top = reference.getpixel((29, 13))
                    bottom = reference.getpixel((min(sample_x, 34), hi))
                rgb = tuple(round((top[k] * (hi-y) + bottom[k] * (y-lo)) / (hi-lo)) for k in range(3))
            if y < 17:
                # The photographed fringe antialiases into the forehead. Only clean
                # warm skin belongs here; blend its transition into the uncovered dome.
                alpha = round(alpha * max(0, min(1, (lum(rgb)-67)/18, (rgb[0]-rgb[2]-26)/18)))
            base.putpixel((X, Y), (*rgb, alpha))

    # The original deep-tone eyes supply lashes, sclera, pupils and curved brows. Slightly
    # compress the vertical opening and lift the medial brow to match sheet 3's relaxed lids.
    sockets = [
        ((639, 266, 683, 302), (88, 36), (16, 13),
         [(0, 5), (10, 1), (21, 1), (43, 13), (43, 21), (34, 31), (20, 34), (6, 27), (0, 17)]),
        ((694, 266, 718, 302), (107, 36), (9, 13),
         [(1, 15), (13, 4), (23, 2), (23, 12), (20, 15), (20, 28), (13, 32), (3, 32), (0, 26)]),
    ]
    for src, dst, dims, contour in sockets:
        eye = ref.crop(src).convert("RGBA")
        ink = Image.new("L", eye.size)
        ImageDraw.Draw(ink).polygon(contour, fill=255)
        eye.putalpha(ink.filter(ImageFilter.GaussianBlur(1)))
        # Lift the medial brow progressively through the upper socket, leaving the
        # pupil and lower lid fixed. Sample the original painting before reduction.
        w, h = eye.size
        left_lift, right_lift = (0, 3) if dst[0] == 88 else (3, 0)
        upper = eye.transform((w, 17), Image.Transform.QUAD,
                              (0, left_lift, 0, 17, w, 17, w, right_lift),
                              Image.Resampling.BICUBIC)
        eye.paste(upper, (0, 0))
        features.alpha_composite(eye.resize(dims, Image.Resampling.LANCZOS), dst)

    # The chosen lower-left GPT panel has an asymmetric upturned corner. Transfer its
    # pigment relative to adjacent clean skin onto the deep cheek, including the lower lip.
    sheet = Image.open(RELAXADO).convert("RGB")
    lip = sheet.resize((14,8), Image.Resampling.LANCZOS, (228,706,263,726))
    clean = sheet.getpixel((238,704))
    for y in range(8):
        for x in range(14):
            c = lip.getpixel((x,y))
            if lum(clean) - lum(c) < 9:
                continue
            point = (97+x, 57+y)
            ground = base.getpixel(point)[:3]
            pigment = tuple(min(255, round(ground[k]*c[k]/clean[k])) for k in range(3))
            features.putpixel(point, (*pigment,255))
    return [(width, height, list(im.get_flattened_data())) for im in (base, features)]


def lum(p) -> float:
    return 0.299 * p[0] + 0.587 * p[1] + 0.114 * p[2]


def load(path: Path) -> tuple[int, int, list[Px]]:
    im = Image.open(path).convert("RGBA")
    data = im.get_flattened_data() if hasattr(im, "get_flattened_data") else im.getdata()
    return im.size[0], im.size[1], [p if p[3] else T for p in data]


def to_image(w: int, h: int, px: list[Px]) -> Image.Image:
    im = Image.new("RGBA", (w, h))
    im.putdata(px)
    return im


# ── selective Scale2x (EPX) and premultiplied reduction ────────────────────────────────────────
def epx(w: int, h: int, px: list[Px], allow) -> tuple[int, int, list[Px]]:
    out = [T] * (4 * w * h)
    w2 = 2 * w
    g = lambda x, y: px[y * w + x] if 0 <= x < w and 0 <= y < h else T
    for y in range(h):
        for x in range(w):
            p = px[y * w + x]
            a, b, c, d = g(x, y - 1), g(x + 1, y), g(x - 1, y), g(x, y + 1)
            e0 = e1 = e2 = e3 = p
            if c == a and c != d and a != b and allow(p, a):
                e0 = a
            if a == b and a != c and b != d and allow(p, b):
                e1 = b
            if d == c and d != b and c != a and allow(p, c):
                e2 = c
            if b == d and b != a and d != c and allow(p, d):
                e3 = d
            i = 2 * y * w2 + 2 * x
            out[i], out[i + 1], out[i + w2], out[i + w2 + 1] = e0, e1, e2, e3
    return w2, 2 * h, out


def reduce(w: int, h: int, px: list[Px], f: int) -> tuple[int, int, list[Px]]:
    out: list[Px] = []
    for y in range(h // f):
        for x in range(w // f):
            sub = [px[(y * f + j) * w + x * f + i] for j in range(f) for i in range(f)]
            wsum = sum(p[3] for p in sub)
            if not wsum:
                out.append(T)
                continue
            col = tuple(round(sum(p[k] * p[3] for p in sub) / wsum) for k in range(3))
            out.append((*col, round(wsum / (f * f))))  # type: ignore[arg-type]
    return w // f, h // f, out


def silhouette(p: Px, n: Px) -> bool:
    return (p[3] == 0) != (n[3] == 0)


def body_edges(p: Px, n: Px) -> bool:
    """Silhouette, dark inner contours, and boundaries between skin shading bands (selective AA on the body)."""
    if silhouette(p, n):
        return True
    if not (p[3] and n[3]):
        return False
    ink_p, ink_n = lum(p) < 50, lum(n) < 50
    if ink_p != ink_n:
        return True
    skin = lambda q: q[0] > q[2] + 20 and q[0] >= q[1]
    return skin(p) and skin(n)  # two different skin shades


# ── body: C2 ───────────────────────────────────────────────────────────────────────────────────
def refine_body(build: str, tone: str) -> tuple[int, int, list[Px]]:
    w, h, hd = load(HD_SRC / "base-body" / build / f"{tone}.png")
    a = epx(w, h, hd, body_edges)
    b = epx(*a, body_edges)
    c = epx(*b, body_edges)
    cw, ch, colours = reduce(*c, 4)  # 192 x 352 colours with EPX-smoothed edges
    # coverage from a contour-smoothed silhouette: HD mask x8, 9x9 majority, 4x4 per master pixel
    F, r = 8, 4
    W8, H8 = w * F, h * F
    integ = [[0] * (W8 + 1) for _ in range(H8 + 1)]
    for y in range(H8):
        run = 0
        row_src = y // F
        for x in range(W8):
            run += 1 if hd[row_src * w + x // F][3] else 0
            integ[y + 1][x + 1] = integ[y][x + 1] + run

    def majority(x: int, y: int) -> bool:
        x0, y0, x1, y1 = max(0, x - r), max(0, y - r), min(W8, x + r + 1), min(H8, y + r + 1)
        s = integ[y1][x1] - integ[y0][x1] - integ[y1][x0] + integ[y0][x0]
        return s * 2 > (x1 - x0) * (y1 - y0)

    out: list[Px] = []
    for y in range(ch):
        for x in range(cw):
            cov = sum(1 for j in range(4) for i in range(4) if majority(x * 4 + i, y * 4 + j))
            al = round(255 * cov / 16)
            col = colours[y * cw + x]
            if al == 0:
                out.append(T)
                continue
            if col[3] == 0:  # gained coverage: darkest opaque neighbour (the outline)
                nb = [colours[(y + j) * cw + x + i] for i in (-1, 0, 1) for j in (-1, 0, 1)
                      if 0 <= x + i < cw and 0 <= y + j < ch and colours[(y + j) * cw + x + i][3]]
                if not nb:
                    out.append(T)
                    continue
                col = min(nb, key=lum)
            out.append((col[0], col[1], col[2], min(al, col[3]) if col[3] < 255 else al))
    return cw, ch, out


# ── hair: 1:1 from the sheet, restored AA rim, face window cleared, silver ramp ─────────────────
def silver_ramp() -> list[tuple[int, int, int]]:
    im = Image.open(REFERENCE).convert("RGB")
    x0, y0, x1, y1 = REF_HAIR_BOX
    bg = im.getpixel((300, 300))
    pts = []
    for y in range(y0, y1):
        for x in range(x0, x1):
            c = im.getpixel((x, y))
            if sum(abs(c[k] - bg[k]) for k in range(3)) > 40 and max(c) - min(c) < 30 and 25 < lum(c) < 215:
                pts.append(c)
    if len(pts) < 200:
        raise SystemExit("ERROR: refined reference hair ramp not found (check REF_HAIR_BOX)")
    return sorted(pts, key=lum)


def refine_hair(style: str) -> tuple[int, int, list[Px]]:
    sheet, sx, cr, depth = HAIR_CELLS[style]
    spec = gh._cell(sheet, sx, cr, depth, False, exclude=HAIR_EXCLUDE.get(style, ()))
    img, mask = gh.hair_mask(spec)
    px = img.load()
    hair: dict[tuple[int, int], Px] = {p: (*px[p], 255) for p in mask}
    for (x, y) in list(mask):
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                q = (x + dx, y + dy)
                if q in hair:
                    continue
                c = px[q]
                dq = sum(abs(c[k] - SHEET_BG[k]) for k in range(3))
                if dq < 18:
                    continue
                inner = [px[(q[0] + i, q[1] + j)] for i in (-1, 0, 1) for j in (-1, 0, 1) if (q[0] + i, q[1] + j) in mask]
                ci = min(inner, key=lum)
                a = max(0.0, min(1.0, dq / max(1, sum(abs(ci[k] - SHEET_BG[k]) for k in range(3)))))
                if a < 0.08:
                    continue
                un = tuple(max(0, min(255, round((c[k] - (1 - a) * SHEET_BG[k]) / a))) for k in range(3))
                hair[q] = (*un, round(255 * a))  # type: ignore[assignment]
    ramp = silver_ramp()
    order = sorted(hair, key=lambda p: (lum(hair[p]), p))
    n = len(order)
    W, H = 192, 400
    out = [T] * (W * H)
    fx0, fy0, fx1, fy1 = FACE_KEEP_MASTER
    i = 0
    while i < n:
        j = i
        while j + 1 < n and lum(hair[order[j + 1]]) == lum(hair[order[i]]):
            j += 1
        col = ramp[min(len(ramp) - 1, round((i + j) / 2 / max(1, n - 1) * (len(ramp) - 1)))]
        for k in range(i, j + 1):
            x, y = order[k]
            X, Y = x - sx + 70, y - cr + 60
            if not (0 <= X < W and 0 <= Y < H):
                continue
            if fx0 <= X <= fx1 and fy0 <= Y - 48 <= fy1:
                continue  # no strands over the brows/eyes/mouth (accidental intersection)
            out[Y * W + X] = (*col, hair[order[k]][3])
        i = j + 1
    return W, H, out


# ── hairline shadow: the reference's own darkening next to the hair, applied to this body ──────
def hair_shadow(style: str, body: tuple[int, int, list[Px]]) -> tuple[int, int, list[Px]]:
    sheet, sx, cr, depth = HAIR_CELLS[style]
    spec = gh._cell(sheet, sx, cr, depth, False)
    img, mask = gh.hair_mask(spec)
    px = img.load()
    cheek = median(lum(px[x, y]) for y in range(cr + 36, cr + 46) for x in range(sx + 38, sx + 46))
    near = {(x + i, y + j) for (x, y) in mask for i in range(-3, 4) for j in range(-3, 4)} - mask
    bw, bh, bpx = body
    out = [T] * (bw * bh)
    for (x, y) in near:
        if not (cr + 4 <= y <= cr + 40 and sx <= x <= sx + 55):
            continue
        c = px[x, y]
        if not (c[0] > c[1] > c[2] and c[0] - c[2] > 40 and lum(c) > 80) or lum(c) >= cheek - 18:
            continue
        X, Y = x - sx + 70, y - cr + 12
        if not (0 <= X < bw and 0 <= Y <= SHADOW_MAX_Y):
            continue
        b = bpx[Y * bw + X]
        if b[3] != 255 or lum(b) < 50:  # skin only, never the outline
            continue
        k = lum(c) / cheek
        out[Y * bw + X] = (round(b[0] * k), round(b[1] * k), round(b[2] * k), 255)
    # isolated shadow pixels read as dots: keep only pixels with at least two shadow neighbours
    keep = {i for i, q in enumerate(out) if q[3] and sum(
        1 for dx in (-1, 0, 1) for dy in (-1, 0, 1) if (dx or dy) and 0 <= i % bw + dx < bw and 0 <= i // bw + dy < bh
        and out[i + dy * bw + dx][3]) >= 2}
    return bw, bh, [out[i] if i in keep else T for i in range(len(out))]


# ── write ──────────────────────────────────────────────────────────────────────────────────────
def background_rim(layer):
    w, h, px = layer
    for i, p in enumerate(px):
        if 0 < p[3] < 255 and sum(abs(p[k] - SHEET_BG[k]) for k in range(3)) <= 30:
            ring = [px[i + dy*w + dx] for dx in (-1, 0, 1) for dy in (-1, 0, 1)
                    if (dx or dy) and 0 <= i%w+dx < w and 0 <= i//w+dy < h and px[i+dy*w+dx][3] == 255]
            if not any(lum(q) >= lum(p)-4 for q in ring):
                yield i, max(ring, key=lum) if ring else None


def refine_hair_rim(im):
    """Repair only contour colour samples that would leave a background halo in an exact derivative.

    Corrections are authored back into the responsible master block. Alpha, dark strand ink and all other pixels
    stay intact; HD/SD remain exact reductions, with no derivative edits or blur.
    """
    w, h, px = ap.to_layer(ap.clean_hair_rim(im))
    for _ in range(3):
        corrected = False
        for factor in (1, 2, 4):
            layer = (w, h, px) if factor == 1 else reduce(w, h, px, factor)
            for i, colour in background_rim(layer):
                if colour is None:
                    lw, lh, lp = layer
                    cx, cy = i % lw, i // lw
                    nearby = [lp[yy*lw+xx] for yy in range(max(0,cy-3),min(lh,cy+4))
                              for xx in range(max(0,cx-3),min(lw,cx+4))
                              if lp[yy*lw+xx][3] and lum(lp[yy*lw+xx]) < lum(lp[i])
                              and sum(abs(lp[yy*lw+xx][k]-SHEET_BG[k]) for k in range(3)) > 40]
                    if not nearby:
                        raise SystemExit("Isolated background-like hair rim; source extraction needs correction")
                    colour = max(nearby, key=lambda p: (p[3], lum(p)))
                x, y = i % layer[0] * factor, i // layer[0] * factor
                for dy in range(factor):
                    for dx in range(factor):
                        j = (y+dy)*w+x+dx
                        if px[j][3] and lum(px[j]) > lum(colour):
                            px[j] = (*colour[:3], px[j][3])
                corrected = True
        if not corrected:
            break
    return to_image(w, h, px)


def write_tiers(root: Path, rel: str, master: tuple[int, int, list[Px]], written: set[Path]) -> None:
    for tier, f in (("master", 1), ("hd", 2), ("sd", 4)):
        w, h, px = master if f == 1 else reduce(*master, f)
        assert next(background_rim((w, h, px)), None) is None, f"{rel} ({tier}): background-like partial pixel"
        dst = root / tier / rel
        dst.parent.mkdir(parents=True, exist_ok=True)
        to_image(w, h, px).save(dst, format="PNG")
        written.add(dst)


def held_bundles() -> list[dict[str, str]]:
    return [{
        "body": f"base-body/{build}/{tone}.png",
        "face": f"face/{build}/{tone}.png",
        "expression": f"expressions/{build}/{tone}/hero.png",
        "front": f"hair/{style}/{colour}.png",
        "shadow": f"hair-shadow/{style}/{build}/{tone}.png",
    } for build, tone, style, colour in SLICE]


def production_paths(prod: dict, items: dict, bundles: list[dict[str, str]]) -> set[str]:
    """Plan every output without rendering or writing. Held paths can only be referenced via `reuse`."""
    held = {rel for bundle in bundles for rel in bundle.values()}
    protected = {rel.casefold() for rel in held}
    paths: set[str] = set()
    folded: set[str] = set()

    def add(rel: str) -> None:
        path = PurePosixPath(rel)
        if (path.is_absolute() or ".." in path.parts or str(path) != rel or any(c in rel for c in "\\:")
                or any(part.rstrip(" .") != part for part in path.parts)):
            raise SystemExit(f"Invalid asset path: {rel}")
        key = rel.casefold()  # Windows output paths are case insensitive.
        if key in protected:
            raise SystemExit(f"pool overlaps the held bundle: {rel}; use production.reuse instead")
        if key in folded:
            raise SystemExit(f"Duplicate asset path: {rel}")
        paths.add(rel)
        folded.add(key)

    for base in prod["bases"]:
        for tone in base["tones"]:
            body_path, face_path = f"base-body/{base['build']}/{tone}.png", f"face/{base['build']}/{tone}.png"
            if base.get("reuseBase"):
                if not {body_path, face_path} <= held & set(prod.get("reuse", [])):
                    raise SystemExit("reuseBase requires explicit held body and face references")
            else:
                add(body_path)
                add(face_path)
            for art in base["expressions"]:
                add(f"expressions/{base['build']}/{tone}/{art}.png")
    classes = {items[e["id"]]["hairUnder"] for e in prod["items"] if items[e["id"]].get("hairUnder")}
    for hair in prod["hair"]:
        style = hair["style"]
        back = gh.STYLES[style]["back"]
        reference = hair.get("reference")
        if reference and (reference not in {bundle["front"] for bundle in bundles}
                          or not reference.startswith(f"hair/{style}/")
                          or reference not in prod.get("reuse", []) or back):
            raise SystemExit("Hair reference must be an explicitly reused held front layer without a back")
        for colour in hair["colours"]:
            front_path = f"hair/{style}/{colour}.png"
            if front_path != reference:
                add(front_path)
            if back:
                add(f"hair-back/{style}/{colour}.png")
            for cls in sorted(classes):
                add(f"hair-under/{cls}/{style}/{colour}.png")
                if back:
                    add(f"hair-under-back/{cls}/{style}/{colour}.png")
        for build, tone in hair["on"]:
            shadow_path = f"hair-shadow/{style}/{build}/{tone}.png"
            if not (reference and shadow_path in held and shadow_path in prod.get("reuse", [])):
                add(shadow_path)
    folders = {"outfit": "outfits", "shoes": "shoes", "accessory": "accessories"}
    for entry in prod["items"]:
        item = items[entry["id"]]
        for build in entry["builds"]:
            add(f"{folders[item['slot']]}/{build}/{entry['id']}.png")
            if item["recipe"] == "cap":
                add(f"accessory-masks/{build}/{entry['id']}.png")
    for entry in prod.get("sets", []):
        for build in entry["builds"]:
            for piece, item_id in entry["pieces"].items():
                add(f"sets/{entry['id']}/{build}/{piece}.png")
                if items[item_id]["recipe"] == "cap":
                    add(f"sets/{entry['id']}/{build}/mask.png")
    reuse = prod.get("reuse", [])
    if not isinstance(reuse, list) or any(not isinstance(rel, str) or rel not in held for rel in reuse):
        raise SystemExit("production.reuse must list exact held C2 paths")
    return paths | set(reuse)


def publish_output(staged: Path, output: Path, manifest: Path | None, held: set[str]) -> None:
    """Prepare replacement files beside their targets; keep originals until assets AND manifest publish.

    Generation/validation errors never reach here. A publication error rolls back completed renames, including
    stale PNG removal. This is a single-writer transaction for ordinary failures, not a power-loss recovery journal.
    """
    desired = {output / p.relative_to(staged / "assets"): p.read_bytes()
               for p in (staged / "assets").rglob("*.png")}
    for rel in held:
        for tier in ("master", "hd", "sd"):
            dst = output / tier / rel
            if dst.exists() and dst.read_bytes() != desired[dst]:
                raise SystemExit(f"Existing held C2 asset differs; refusing to overwrite {dst}")
    stale = set(output.rglob("*.png")) - desired.keys()
    if manifest:
        if manifest in desired or manifest in stale:
            raise SystemExit("Manifest path conflicts with the PNG output tree")
        desired[manifest] = (staged / "manifest.ts").read_bytes()
    # Read every existing target before any mutation (e.g. an invalid manifest destination fails safely).
    changes = [(dst, data) for dst, data in sorted(desired.items())
               if not dst.exists() or dst.read_bytes() != data]
    changes += [(dst, None) for dst in sorted(stale)]
    workspaces: dict[Path, Path] = {}
    prepared: list[tuple[Path, Path | None, Path]] = []
    published: list[tuple[Path, Path]] = []
    rollback_failed = False
    try:
        for i, (dst, data) in enumerate(changes):
            dst.parent.mkdir(parents=True, exist_ok=True)
            if dst.parent not in workspaces:
                workspaces[dst.parent] = Path(tempfile.mkdtemp(prefix=".avatar-publish-", dir=dst.parent))
            workspace = workspaces[dst.parent]
            ready = workspace / f"new-{i}" if data is not None else None
            if ready is not None:
                ready.write_bytes(data)
            prepared.append((dst, ready, workspace / f"old-{i}"))
        try:
            for dst, ready, backup in prepared:
                if dst.exists():
                    dst.replace(backup)
                published.append((dst, backup))
                if ready is not None:
                    ready.replace(dst)
        except BaseException:
            for dst, backup in reversed(published):
                try:
                    if backup.exists():
                        backup.replace(dst)
                    else:
                        dst.unlink(missing_ok=True)
                except OSError:
                    rollback_failed = True
            if rollback_failed:
                raise RuntimeError(f"Rollback failed; original backups retained in {list(workspaces.values())}")
            raise
    finally:
        if not rollback_failed:
            for workspace in workspaces.values():
                shutil.rmtree(workspace, ignore_errors=True)


def hair_ramps() -> dict[str, list]:
    """Each catalog colour's ramp (dark -> light), sampled from a sheet style drawn in that colour (legacy RAMP_SOURCES)."""
    blond = gh.extract(gh._cell("M", 1435, 503, 120, False))
    ramps = {}
    for colour, src in gh.RAMP_SOURCES.items():
        pixels = list(blond.values()) if src.startswith("_") else list(gh.extract(gh.STYLES[src]).values())
        ramps[colour] = gh.colour_ramp(pixels)
    return ramps


def produce(out_root: Path, written: set[Path], production: dict | None = None) -> tuple[list[str], dict[str, str]]:
    """Mold-driven components listed in scripts/avatar-art/production.json; returns their relative paths and the
    headwear -> hair-class map (hair worn under that headwear uses the re-outlined hair-under/<class>/ variant)."""
    prod = production if production is not None else ap.spec("production")
    molds, items = ap.spec("molds"), ap.spec("items")
    for rel, digest in prod.get("sources", {}).items():  # pilot inputs beyond the C2 sources
        path = ROOT / rel
        if not path.is_file() or hashlib.sha256(path.read_bytes()).hexdigest() != digest:
            raise SystemExit(f"Restore {rel} (SHA-256 {digest})")
    assets: list[str] = []
    bodies: dict[tuple[str, str], tuple[int, int, list[Px]]] = {}

    def body_of(build: str, tone: str):
        if (build, tone) not in bodies:
            bodies[(build, tone)] = refine_body(build, tone)
        return bodies[(build, tone)]

    def add(rel: str, layer) -> None:
        write_tiers(out_root, rel, layer, written)
        assets.append(rel)

    for base in prod["bases"]:
        build, mold = base["build"], molds[base["build"]]
        for tone in base["tones"]:
            if base.get("reuseBase"):
                body = load(out_root / f"master/base-body/{build}/{tone}.png")
                face = load(out_root / f"master/face/{build}/{tone}.png")
            else:
                body = body_of(build, tone)
                add(f"base-body/{build}/{tone}.png", body)
                face = ap.face_detail(mold, body, ART)
                add(f"face/{build}/{tone}.png", face)
            ground = ap.composite(body, face)
            for expression in base["expressions"]:
                add(f"expressions/{build}/{tone}/{expression}.png", ap.expression_layer(mold, expression, ground))
    # Hair classes of the produced headwear: one re-outlined under-headwear variant per style, colour and class.
    hair_under: dict[str, str] = {}
    class_cut: dict[str, set] = {}
    for entry in prod["items"]:
        item = items[entry["id"]]
        if item.get("hairUnder"):
            hair_under[entry["id"]] = item["hairUnder"]
            # Hair is universal across builds, so one hair class has one cut: every headwear of the class, on every
            # build it ships for, must sit on that same band line.
            for build in entry["builds"]:
                cut = ap.cap_hair_cut(item["builds"][build])
                if class_cut.setdefault(item["hairUnder"], cut) != cut:
                    raise SystemExit(f"{entry['id']} on {build}: band line differs from hair class {item['hairUnder']}")
    ramps = None
    for entry in prod["hair"]:
        style = entry["style"]
        reference = entry.get("reference")
        if reference:
            front, back = to_image(*load(out_root / "master" / reference)), None
        else:
            front, back = ap.hair_layers(gh, style, SHEET_BG, FACE_KEEP_MASTER, 2 * gh.BACK_FROM_Y, 2 * gh.BACK_MAX_X + 1)
        for colour in entry["colours"]:
            front_path = f"hair/{style}/{colour}.png"
            if (front_path == reference) or (not reference and colour == gh.NATIVE_COLOUR[style]):
                f, b = front, back
            else:
                ramps = ramps or hair_ramps()
                f, *rest = ap.recolour([front] + ([back] if back else []), ramps[colour])
                b = rest[0] if rest else None
            f = refine_hair_rim(f)
            b = refine_hair_rim(b) if b is not None else None
            if front_path != reference:
                add(front_path, ap.to_layer(f))
            if b is not None:
                add(f"hair-back/{style}/{colour}.png", ap.to_layer(b))
            for cls, cut in class_cut.items():
                uf, ub = ap.under_headwear([f, b], cut)
                add(f"hair-under/{cls}/{style}/{colour}.png", ap.to_layer(uf))
                if ub is not None:
                    add(f"hair-under-back/{cls}/{style}/{colour}.png", ap.to_layer(ub))
        for build, tone in entry["on"]:
            shadow_path = f"hair-shadow/{style}/{build}/{tone}.png"
            if not (reference and shadow_path in prod.get("reuse", [])):
                add(shadow_path, ap.hairline_shadow(front, body_of(build, tone), molds[build]))
    def wearable(item_id: str, build: str):
        """(layer, headwear mask or None) of one items.json recipe on one mold."""
        item = items[item_id]
        mold, cut = molds[build], item["builds"][build]
        form_body = body_of(build, "light")  # wearables are tone independent: the light body only supplies form
        if item["recipe"] == "tee-jeans":
            return ap.tee_jeans(mold, item, cut, form_body), None
        if item["recipe"] == "tailored":
            return ap.tailored_outfit(mold, item, cut, form_body), None
        if item["recipe"] == "sneaker":
            return ap.sneaker(mold, item, cut, form_body), None
        if item["recipe"] == "cap":
            return ap.cap(mold, item, cut, form_body)
        if item["recipe"] == "eyewear":
            return ap.eyewear(mold, item, cut, form_body), None
        if item["recipe"] == "headband":
            return ap.headband(mold, item, cut, form_body), None
        raise SystemExit(f"{item_id}: unknown recipe {item['recipe']}")

    folders = {"outfit": "outfits", "shoes": "shoes", "accessory": "accessories"}
    for entry in prod["items"]:
        item_id = entry["id"]
        for build in entry["builds"]:
            layer, mask = wearable(item_id, build)
            add(f"{folders[items[item_id]['slot']]}/{build}/{item_id}.png", layer)
            if mask is not None:
                add(f"accessory-masks/{build}/{item_id}.png", mask)
    # Special sets: complete packages rendered from items.json recipes into sets/<id>/<build>/<piece>.png.
    for entry in prod.get("sets", []):
        for build in entry["builds"]:
            for piece, item_id in entry["pieces"].items():
                layer, mask = wearable(item_id, build)
                add(f"sets/{entry['id']}/{build}/{piece}.png", layer)
                if mask is not None:
                    add(f"sets/{entry['id']}/{build}/mask.png", mask)
    # References expose the canonical held assets in the pool; no second producer writes these paths.
    return sorted(set(assets) | set(prod.get("reuse", []))), dict(sorted(hair_under.items()))


def main() -> int:
    out_root = ROOT / "public" / "avatars" / "refined"
    manifest: Path | None = MANIFEST
    arg = lambda name: sys.argv[sys.argv.index(name) + 1] if name in sys.argv else None
    if arg("--out"):
        out_root, manifest = Path(arg("--out")), None
    if arg("--manifest"):
        manifest = Path(arg("--manifest"))
    if arg("--art"):
        ap.ART_SPEC = Path(arg("--art"))
    out_root = out_root.resolve()
    manifest = manifest.resolve() if manifest is not None else None
    prod = ap.spec("production")
    bundles = held_bundles()
    held = {rel for bundle in bundles for rel in bundle.values()}
    planned = production_paths(prod, ap.spec("items"), bundles)
    check_sources()
    written: set[Path] = set()
    with tempfile.TemporaryDirectory(prefix="avatar-refined-", ignore_cleanup_errors=True) as scratch:
        staged = Path(scratch)
        assets_root = staged / "assets"
        for (build, tone, style, _), bundle in zip(SLICE, bundles):
            body = refine_body(build, tone)
            face, expression = refine_face(body)
            layers = {"body": body, "face": face, "expression": expression,
                      "front": refine_hair(style), "shadow": hair_shadow(style, body)}
            for key, artwork in layers.items():
                write_tiers(assets_root, bundle[key], artwork, written)
        assets, hair_under = produce(assets_root, written, prod)
        expected = {Path(tier) / rel for tier in ("master", "hd", "sd") for rel in held | planned}
        if set(assets) != planned or {p.relative_to(assets_root) for p in written} != expected:
            raise SystemExit("Generated paths differ from preflight plan; nothing published")
        (staged / "manifest.ts").write_text(
            "// Generated by scripts/generate-avatar-refined.py. Every path exists at master, HD and SD.\n"
            + "// REFINED_BUNDLES: approved held baseline, used only as a complete unit.\n"
            + "export const REFINED_BUNDLES = " + json.dumps(bundles, indent=2) + " as const;\n"
            + "// REFINED_ASSETS: mold-driven components, combined by rule in resolveAvatarLayers.\n"
            + "export const REFINED_ASSETS: ReadonlySet<string> = new Set(" + json.dumps(assets, indent=2) + ");\n"
            + "// REFINED_HAIR_UNDER: headwear item -> hair class; hair under it uses hair-under/<class>/ when present.\n"
            + "export const REFINED_HAIR_UNDER: Readonly<Record<string, string>> = " + json.dumps(hair_under, indent=2) + ";\n",
            encoding="utf-8",
        )
        publish_output(staged, out_root, manifest, held)
    print(f"OK  refined: {len(written)} PNGs -> {out_root}")
    return 0


if __name__ == "__main__":
    sys.exit(main())

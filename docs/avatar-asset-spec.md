# Avatar asset specification

Applies to every refined avatar asset: bodies, faces, expressions, hair, clothing, shoes, accessories and special
sets. The approved C2 slice (Feminino · Forte · Negro · Relaxado · Espetado · Prateado) and the mold-driven pilot
(Masculino · Forte · Claro) are the visual benchmark.

## 1. Grids and tiers

| Tier | Body canvas | Hair canvas (headroom above body row 0) | Drawn where |
| --- | --- | --- | --- |
| master | 192 × 352 | 192 × 400 (48 rows) | Shop stage at 352 px (1:1 screen pixels) |
| HD | 96 × 176 | 96 × 200 (24 rows) | Shop stage ≤ 900 px wide, catalog cards |
| SD | 48 × 88 | 48 × 100 (12 rows) | Header, Profile, Home, small cards |

- Art is authored on the master grid only. HD and SD are exact premultiplied 2×2 and 4×4 reductions made by the
  generator (`write_tiers`). Never hand-edit a derivative.
- All tiers share one coordinate system: master = 2 × HD = 4 × SD. A layer that fits the master grid fits every tier.
- PNG, RGBA. Partial alpha is allowed only for selective anti-aliasing at contours (soft corners, the hair's own
  rim, generated derivatives). No background-coloured halos: the generator rejects a partial pixel within 30 (sum of
  RGB differences) of the GPT sheet background that is brighter than all of its opaque neighbours.
- Optical lens interiors are fully transparent; mirrored lenses and reflection details are opaque.

## 2. Molds and anchors

`scripts/avatar-art/molds.json` holds one entry per body build (mold) on the master grid:

- `head`: skull columns, crown, brow, eye and mouth rows, chin; `headType` picks the facial template family and
  `features` offsets the templates for this head.
- `neckline`, `armNear`, `armFar`: polylines that split the body into head, torso and arms.
- `shoulder`, `elbow`, `waist`, `crotch`, `legSplit`, `knee`, `ankle`, `sole`: rows and columns that place
  sleeves, hems, waistbands, cuffs and shoes.

Every recipe and template is positioned from these anchors. A new build needs its mold entry once; every item then
needs only its per-build cut numbers (or none).

## 3. Layer order

`resolveAvatarLayers` (src/content/avatars/catalog.ts) returns the draw order, which no item may change:

1. set back piece, hair back (behind the body)
2. base body, face, hairline shadow, expression
3. shoes, outfit (the trouser hem covers the shoe collar)
4. face accessory (glasses)
5. hair front, set front piece
6. headwear (caps, hats, set headwear)

Under headwear, hair uses the style's generated `hair-under` variant for the headwear's hair class (cut and
re-outlined, so hair coming out from under a cap has a finished contour). Styles without that variant fall back to
the headwear's hair mask, which also masks the hairline shadow.

## 4. Files and manifest

All refined files live under `public/avatars/refined/<tier>/` and are written only by
`scripts/generate-avatar-refined.py`, which also writes `src/content/avatars/refinedSprites.ts`.

| Component | Path (relative to the tier) | Keyed by |
| --- | --- | --- |
| Body | `base-body/<build>/<tone>.png` | build, tone |
| Face modelling | `face/<build>/<tone>.png` (body pixels × the head type's GPT-sheet detail ratio) | build, tone |
| Expression | `expressions/<build>/<tone>/<art>.png` | `AVATAR_EXPRESSION_ART` name |
| Hair | `hair/<style>/<colour>.png`, `hair-back/<style>/<colour>.png` | style, colour (universal across builds) |
| Hair under headwear | `hair-under/<class>/<style>/<colour>.png`, `hair-under-back/<class>/...` | hair class (`hairUnder` in items.json), style, colour. Hair is universal across builds, so every headwear of a class must use the class's band line on every build (the generator enforces it). |
| Hairline shadow | `hair-shadow/<style>/<build>/<tone>.png` | style, build, tone |
| Outfit | `outfits/<build>/<spriteId or id>.png` | build |
| Shoes | `shoes/<build>/<id>.png` | build |
| Accessory | `accessories/<build>/<id>.png` + headwear mask `accessory-masks/<build>/<id>.png` (hair canvas, opaque = hidden) | build |
| Special set | `sets/<setId>/<build>/{back,outfit,shoes,front,headwear,mask}.png` (any subset; pieces on the body canvas, mask on the hair canvas), produced by the generator from `production.json` `sets` | build |

Selection rule (data only):

- The base and hair are refined when the manifest has every visible piece: body, expression, hair front, hair back
  (if the style has one) and the hairline shadow. Otherwise the whole base and hair come from the legacy sprites.
  There is never a mixed face.
- Wearables are drawn only on a refined base, from the same tier, when their build has refined art. Otherwise they
  are not drawn, as before (refined clothing never appears next to legacy art).
- A worn special set applies only when it has pieces for the build and the body and expression are refined. It then
  replaces every individual hair, outfit, shoes and accessory layer (exclusive, complete package). Body, tone and
  expression stay. The individual slots are never modified, so removing the set restores them.
- The approved C2 bundle is held as an exact-match unit (`REFINED_BUNDLES`) and keeps its byte-identical files.
- Everything under `public/avatars/refined/` is generator-owned: files the generator did not write are deleted on
  the next run, so never place hand-made PNGs there; add them as generator inputs instead.

Generation safety:

- The generator plans every production path and rejects protected C2 collisions before rendering or writing.
  A production entry must never regenerate a held path, including a case-only spelling of that path.
- To reuse approved C2 components, add their exact tier-relative paths to the optional `production.json` `reuse`
  list, for example `"reuse": ["base-body/fit-f/deep.png", "face/fit-f/deep.png"]`. These are references to the
  canonical held assets in `REFINED_ASSETS`, not alternate producers. `reuse` does not grant permission to
  overwrite them. A `bases` entry with `reuseBase: true` reads the explicitly reused body and face as the ground
  for its new expression layers; omit the held expression from its `expressions` list. A hair entry may use a
  `reference` to its own held front sprite: that colour and any explicitly reused shadow are references only,
  while other colours and under-headwear companions are derived from it. These options extend combinations
  without regenerating protected paths. They are enabled for the user-authorised refinement of the existing
  catalog; they do not add or unlock catalog items.
- Art and the manifest are generated and checked in a temporary directory first. Publication keeps rollback
  backups until the PNGs, stale-file removal and manifest all succeed. Ordinary generation or publication errors
  preserve existing file bytes. Unchanged files are not replaced; an existing held file with different bytes
  causes a refusal. Use one writer per output/manifest destination (independent scratch destinations are safe);
  this is not a power-loss recovery mechanism.
- Run the focused regression checks with `py -B checks/test-avatar-generation.py`. They use scratch destinations;
  full determinism/reuse checks require the hash-verified local source artwork.

Source recovery:

- Keep the ignored `art-sources/avatar-models/` originals in a recoverable archive outside `public/` and `dist/`,
  with their repository-relative paths, SHA-256 checksums and the Python/Pillow versions used for generation.
  Verify archive entries before relying on the backup; source hashes alone cannot recover a missing image.
- Restore originals to those paths before running generation. The real-generation regression must run rather
  than skip before claiming reproducibility. Normal app builds use the committed PNGs and manifest.
- `generate-reboot-face-hair.py` retains only the fallback expression job; current colored hair comes from
  `generate-reboot-gpt-hair.py`. Archived uncolored hair extraction must not overwrite legacy previews.
- Run `py -B checks/test-avatar-fallback-generation.py` to verify expression bytes and output boundaries,
  and `node checks/validate-release-artifacts.mjs` after a production build to detect authoring/PoC leaks.

Current coverage: all six molds and four tones, all four universal approved expressions, ten current hairstyles
in six colours plus bald, fourteen wearable outfit IDs (one shared jeans art alias), four footwear styles and four
accessories. Removed catalog IDs are retained only for historical wallet ownership, without artwork or equip options.
The two existing varsity IDs have their
own C/R lettering through catalog `spriteId` data. No stored ID or renderer exception is needed for that distinction.
The expression drawings remain universal across sexes, as in the existing reboot; male/female head families select
their existing facial-modelling source cell. Hair contour corrections are made on the master only, retaining alpha
and strand ink; every derivative still comes from the exact premultiplied reduction.

## 5. Colour rules

- Skin: the four tone ramps of `scripts/generate-reboot-base-bodies.py`. Facial templates use absolute colours for
  ink, brows, sclera, iris and teeth and relative factors for skin shading, so one template serves every tone.
  Face modelling multiplies the body's own pixels by a detail ratio, so it also follows every tone.
- Hair: one extraction per style. The native colour is exact; the other five catalog colours come from a
  continuous rank-preserving recolour to ramps sampled from sheet styles drawn in that colour.
- Clothing and accessories: ramps of six steps (light → dark, index 2 = base colour) taken from the item's existing
  catalog art, so the worn item matches its card. Light comes from the upper left, as on the bodies.

## 6. Quality checklist (every new asset)

- Authored at master density: real detail (eyes with lash line, iris, highlight; hair strands; cloth folds and
  seams), never an enlarged or blurred lower tier. No global blur.
- One-pixel dark outline (`#14111A`) on outer silhouettes and part boundaries; selective anti-aliasing only on
  contours.
- Hairline sits at the approved height (no excessive forehead exposure); no hair, brim or lens over the eyes,
  brows or mouth unless the item intends it.
- No gaps between garment and skin, no clipping through the outline, soles on the sole row, collars and sleeves
  on their anchors, transparent margins clean.
- Check light and dark backgrounds and all three tiers in the app (Shop desktop and mobile, Profile, header,
  catalog).

## 7. Adding content

| To add | Do | Renderer change |
| --- | --- | --- |
| A colour of an existing style | add it to `AVATAR_HAIR_COLORS`, `RAMP_SOURCES` and the style's `colours` | none |
| A hairstyle | catalog entry (`hairHeadroom`, `defaultHairColor`, `backImageUrl` if long) + GPT-sheet cell in `STYLES` + `production.json` hair entry | none |
| An expression | template in `faces.json` per head type + `AVATAR_EYE_STYLES` / `AVATAR_EXPRESSION_ART` (and the firestore.rules allowlist, which is a schema decision) | none |
| A garment, shoe or accessory of an existing recipe | `items.json` entry (ramp from its card art, per-build cut numbers) + `production.json` + catalog entry. Give a new outfit a `thumbUrl` (dedicated card art): without it, builds that have no refined art for it have no card image. | none |
| A new kind of garment | a new recipe function in `scripts/avatar-refined-parts.py` (generator only) | none |
| A special set | catalog entry (`slot: "specialSet"`, `replacesSlots` listing all four slots) + a `production.json` `sets` entry mapping its pieces to items.json recipes | none |
| A build | mold entry in `molds.json` + its bodies | none |

Then run `py scripts/generate-avatar-refined.py`, check that the approved hashes are unchanged, and verify in the
app. To trial an item without touching the repository, copy `scripts/avatar-art/` to a scratch folder, add the
entry, and run the generator with `--art <folder> --out <dir> --manifest <file>`.

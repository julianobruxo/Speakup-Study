import { REFINED_ASSETS, REFINED_BUNDLES, REFINED_HAIR_UNDER } from "./refinedSprites";

export type AvatarSlot = "hair" | "outfit" | "shoes" | "accessory" | "specialSet";
export type AvatarBaseField = "bodyType" | "skinTone" | "eyes";

export type AvatarSex = "m" | "f";
export type AvatarBuild = "magro" | "forte" | "gordo";

export type AvatarBodyType =
  | "snatched"
  | "bulky"
  | "heavy-m"
  | "slim-f"
  | "fit-f"
  | "heavy-f";
export type AvatarSkinTone = "light" | "medium" | "tan" | "deep";
export type AvatarEyeStyle = "hero" | "curious" | "lashes-big" | "cautious";

export interface AvatarBaseOption<T extends string> {
  id: T;
  label: string;
  swatch?: string;
}

export const AVATAR_SEX_OPTIONS: readonly AvatarBaseOption<AvatarSex>[] = [
  { id: "m", label: "Masculino" },
  { id: "f", label: "Feminino" },
];

export const AVATAR_BUILD_OPTIONS: readonly AvatarBaseOption<AvatarBuild>[] = [
  { id: "magro", label: "Magro" },
  { id: "forte", label: "Forte" },
  { id: "gordo", label: "Gordo" },
];

export const AVATAR_BODY_TYPES: readonly AvatarBaseOption<AvatarBodyType>[] = [
  { id: "snatched", label: "Masculino · Magro" },
  { id: "bulky", label: "Masculino · Forte" },
  { id: "heavy-m", label: "Masculino · Gordo" },
  { id: "slim-f", label: "Feminino · Magro" },
  { id: "fit-f", label: "Feminino · Forte" },
  { id: "heavy-f", label: "Feminino · Gordo" },
];

const BODY_TYPE_TO_SEX_BUILD: Record<
  AvatarBodyType,
  { sex: AvatarSex; build: AvatarBuild }
> = {
  snatched: { sex: "m", build: "magro" },
  bulky: { sex: "m", build: "forte" },
  "heavy-m": { sex: "m", build: "gordo" },
  "slim-f": { sex: "f", build: "magro" },
  "fit-f": { sex: "f", build: "forte" },
  "heavy-f": { sex: "f", build: "gordo" },
};

const SEX_BUILD_TO_BODY_TYPE: Record<
  AvatarSex,
  Record<AvatarBuild, AvatarBodyType>
> = {
  m: {
    magro: "snatched",
    forte: "bulky",
    gordo: "heavy-m",
  },
  f: {
    magro: "slim-f",
    forte: "fit-f",
    gordo: "heavy-f",
  },
};

export function getBodyTypeSex(bodyType: AvatarBodyType): AvatarSex {
  return BODY_TYPE_TO_SEX_BUILD[bodyType].sex;
}

export function getBodyTypeBuild(bodyType: AvatarBodyType): AvatarBuild {
  return BODY_TYPE_TO_SEX_BUILD[bodyType].build;
}

export function resolveAvatarBodyType(
  sex: AvatarSex,
  build: AvatarBuild,
): AvatarBodyType {
  return SEX_BUILD_TO_BODY_TYPE[sex][build];
}

export const AVATAR_SKIN_TONES: readonly AvatarBaseOption<AvatarSkinTone>[] = [
  { id: "light", label: "Claro", swatch: "#F0C5A0" },
  { id: "medium", label: "Bronzeado", swatch: "#D49E72" },
  { id: "tan", label: "Pardo", swatch: "#9E6C4B" },
  { id: "deep", label: "Negro", swatch: "#6B4534" },
];

export const AVATAR_EYE_STYLES: readonly AvatarBaseOption<AvatarEyeStyle>[] = [
  { id: "hero", label: "Relaxado" }, // stored ID stays "hero" (firestore.rules allowlist)
  { id: "curious", label: "Curioso" },
  { id: "lashes-big", label: "Rindo" },
  { id: "cautious", label: "Focado" },
];

/**
 * Expression art per stored `eyes` ID. The stored IDs are allowlisted in firestore.rules
 * (`equipped.eyes`), so the laughing expression keeps the legacy ID "lashes-big".
 */
export const AVATAR_EXPRESSION_ART: Record<AvatarEyeStyle, string> = {
  hero: "hero",
  curious: "curious",
  "lashes-big": "laughing",
  cautious: "cautious",
};

export type AvatarHairColor =
  | "preto"
  | "castanho"
  | "loiro"
  | "rosa"
  | "prateado"
  | "azul-celeste";

/** Hair colours: free for every owned style, worn as "<styleId>:<colour>" in equipped.hair. */
export const AVATAR_HAIR_COLORS: readonly AvatarBaseOption<AvatarHairColor>[] = [
  { id: "preto", label: "Preto", swatch: "#2B2636" },
  { id: "castanho", label: "Castanho", swatch: "#6A3B2B" },
  { id: "loiro", label: "Loiro", swatch: "#C88F4B" },
  { id: "rosa", label: "Rosa", swatch: "#E982A0" },
  { id: "prateado", label: "Prateado", swatch: "#BCBDD8" },
  { id: "azul-celeste", label: "Azul celeste", swatch: "#579CC9" },
];

const VALID_HAIR_COLORS = new Set<string>(AVATAR_HAIR_COLORS.map((o) => o.id));

export function isValidAvatarHairColor(value: unknown): value is AvatarHairColor {
  return typeof value === "string" && VALID_HAIR_COLORS.has(value);
}

const VALID_BODY_TYPES = new Set<string>(AVATAR_BODY_TYPES.map((o) => o.id));
const VALID_SKIN_TONES = new Set<string>(AVATAR_SKIN_TONES.map((o) => o.id));
const VALID_EYE_STYLES = new Set<string>(AVATAR_EYE_STYLES.map((o) => o.id));

export function isValidAvatarBodyType(value: unknown): value is AvatarBodyType {
  return typeof value === "string" && VALID_BODY_TYPES.has(value);
}

/**
 * Normalizes saved/legacy bodyType IDs into the 6 active independent body builds
 * (Magro / Forte / Gordo for Masculino and Feminino) without breaking Firestore allowlists.
 */
export function normalizeAvatarBodyType(value: unknown): AvatarBodyType {
  if (isValidAvatarBodyType(value)) return value;
  if (value === "medium-m") return "snatched";
  if (value === "medium-f") return "slim-f";
  return DEFAULT_AVATAR_LOADOUT.bodyType;
}

export function isValidAvatarSkinTone(value: unknown): value is AvatarSkinTone {
  return typeof value === "string" && VALID_SKIN_TONES.has(value);
}

export function isValidAvatarEyeStyle(value: unknown): value is AvatarEyeStyle {
  return typeof value === "string" && VALID_EYE_STYLES.has(value);
}

export interface AvatarLoadout {
  bodyType: AvatarBodyType;
  skinTone: AvatarSkinTone;
  eyes: AvatarEyeStyle;
  hair: string | null;
  outfit: string | null;
  shoes: string | null;
  accessory: string | null;
  specialSet: string | null;
}

export const DEFAULT_AVATAR_LOADOUT: AvatarLoadout = {
  bodyType: "snatched",
  skinTone: "light",
  eyes: "hero",
  hair: "hair-free-sidepart",
  outfit: "outfit-free-masc",
  shoes: null,
  accessory: null,
  specialSet: null,
};

export const EMPTY_AVATAR_LOADOUT: AvatarLoadout = DEFAULT_AVATAR_LOADOUT;

export interface AvatarCatalogItem {
  id: string;
  slot: AvatarSlot;
  name: string;
  description: string;
  price: number;
  tier: 1 | 2 | 3;
  assetType: "svg" | "image";
  imageUrl?: string;
  backImageUrl?: string;
  isBodyVariant?: boolean;
  accessoryLayer?: "face" | "headwear";
  /**
   * Headwear only: hair pixels inside these [x, y, width, height] rects (48x88 sprite grid) are clipped so the hat
   * sits on the head without hair poking through. Hair outside them (ties, sides, long hair) stays visible.
   */
  hairHideRects?: ReadonlyArray<readonly [number, number, number, number]>;
  replacesSlots?: AvatarSlot[];
  comingSoon?: boolean;
  /** Explicit rarity; when absent it is derived from price (getAvatarItemRarity). */
  rarity?: AvatarRarity;
  /** Dedicated catalog-card art; when absent the card crops the wearable sprite. */
  thumbUrl?: string;
  /** Reuse another outfit's per-body sprites (outfits/<body>/<spriteId>.png). */
  spriteId?: string;
  /** Superseded item: hidden from shop grids unless purchased or equipped (ownership kept). */
  legacy?: boolean;
  /** Free base item listed only in the Base tab. */
  baseOnly?: boolean;
  /** Status label shown instead of "Em breve" for comingSoon items (e.g. "Conquista"). */
  lockLabel?: string;
  /** Modular bundle: component item IDs unlocked & equipped together (zero extra Firestore fields). */
  bundleItemIds?: readonly string[];
  /** Percentage discount (0..100) applied exclusively to unowned pieces of a bundle. */
  bundleDiscountPercent?: number;
  /** Retired item: hidden from every grid and not wearable; kept so owned IDs survive wallet sanitizing. */
  retired?: boolean;
  /** Phase 2 hair: sprites on the taller headroom canvas (48x100 SD / 96x200 HD, from body row -HAIR_HEADROOM). */
  hairHeadroom?: boolean;
  /** Recolourable hair: the style's reference colour, used when equipped.hair carries no colour. Sprites per colour at
   *  hair{,-back}/<id>/<colour>.png. */
  defaultHairColor?: AvatarHairColor;
}

export const AVATAR_SLOT_LABELS: Record<AvatarSlot, string> = {
  hair: "Cabelo",
  outfit: "Roupas",
  shoes: "Sapatos",
  accessory: "Acessórios",
  specialSet: "Especiais",
};

export function getBaseBodySpriteUrl(
  bodyType: AvatarBodyType,
  skinTone: AvatarSkinTone,
): string {
  return `/avatars/sprites/base-body/${bodyType}/${skinTone}.png`;
}

/** Expression overlay (brows/eyes/mouth) drawn over the bare face of a build, per skin tone. */
export function getExpressionSpriteUrl(
  eyes: AvatarEyeStyle,
  bodyType: AvatarBodyType,
  skinTone: AvatarSkinTone,
): string {
  return `/avatars/sprites/expressions/${bodyType}/${skinTone}/${AVATAR_EXPRESSION_ART[eyes]}.png`;
}

export function getOutfitSpriteUrl(
  outfitId: string,
  bodyType: AvatarBodyType,
): string {
  return `/avatars/sprites/outfits/${bodyType}/${outfitId}.png`;
}

/** Map a canonical 48x88 sprite path (/avatars/sprites/...) to its native 96x176 HD twin. */
export function toHdSpriteUrl(url: string): string {
  return url.replace(/^\/avatars\/sprites\//, "/avatars/sprites-hd/");
}

export type AvatarSpriteTier = "sd" | "hd" | "master";

/** What a composition wears; items are catalog entries (hair colour separately). */
export interface AvatarLayerInput {
  bodyType: AvatarBodyType;
  skinTone: AvatarSkinTone;
  eyes: AvatarEyeStyle;
  hair?: AvatarCatalogItem | null;
  hairColor?: AvatarHairColor | null;
  outfit?: AvatarCatalogItem | null;
  shoes?: AvatarCatalogItem | null;
  accessory?: AvatarCatalogItem | null;
  specialSet?: AvatarCatalogItem | null;
}

/** One drawn sprite: `box` is the body canvas (48x88 units at SD) or the taller hair canvas (headroom above it). */
export interface AvatarLayer {
  name: string;
  href: string;
  box: "body" | "hair";
  /** Hidden where the headwear's hair mask is opaque. */
  masked?: boolean;
}

export interface ResolvedAvatarLayers {
  layers: AvatarLayer[];
  /** Hair-canvas mask of the worn headwear (opaque = hair hidden). */
  hairMask?: string;
  /** True when the base, face and hair come from the refined art family at the requested tier. */
  refined: boolean;
}

/** An item that can be drawn (not retired, not a "coming soon" teaser). */
export function isWearableItem(item: AvatarCatalogItem | null | undefined): item is AvatarCatalogItem {
  return Boolean(item && !item.comingSoon && !item.retired);
}

const REFINED_ROOT = "/avatars/refined/";

/** Refined art of a wearable for one build, as manifest paths (layer, plus the headwear hair mask). */
function refinedWearablePaths(item: AvatarCatalogItem, bodyType: AvatarBodyType) {
  const id = item.spriteId ?? item.id;
  if (item.slot === "outfit") return { layer: `outfits/${bodyType}/${id}.png` };
  if (item.slot === "shoes") return { layer: `shoes/${bodyType}/${id}.png` };
  if (item.slot === "accessory") {
    return { layer: `accessories/${bodyType}/${id}.png`, mask: `accessory-masks/${bodyType}/${id}.png` };
  }
  return null;
}

/** The item has refined art for this build (so it can be drawn and previewed worn). */
export function hasRefinedWearable(item: AvatarCatalogItem | null | undefined, bodyType: AvatarBodyType): boolean {
  const paths = item && refinedWearablePaths(item, bodyType);
  return Boolean(paths && REFINED_ASSETS.has(paths.layer));
}

/**
 * Every layer of an avatar, in draw order, from the generated manifests only (no per-configuration code).
 *
 * - The approved C2 bundle is a held baseline: used only when its exact body, expression and hair are worn.
 * - Otherwise the base and hair are refined when every visible piece exists in REFINED_ASSETS (body, expression,
 *   hair front, hair back if the style has one, hairline shadow); else all of them come from the legacy family.
 * - Hair worn under headwear uses the generated re-outlined hair-under/<class>/ variant of the style when it exists
 *   (REFINED_HAIR_UNDER maps headwear to its hair class), otherwise the headwear's hair mask.
 * - Wearables and set pieces are drawn only on a refined base, from the same tier, when the build has their art;
 *   otherwise they are not drawn, as before (no refined clothing next to legacy art).
 * - A worn special set is an exclusive, complete package: when it ships pieces for this build
 *   (sets/<id>/<build>/...), it replaces every individual hair, outfit, shoes and accessory layer. Body, skin tone and
 *   expression stay, and the individual items come back when the set is removed (they are never changed). A set
 *   without pieces for the build is ignored.
 */
const SET_PIECES = ["back", "outfit", "shoes", "front", "headwear", "mask"] as const;

export function resolveAvatarLayers(input: AvatarLayerInput, tier: AvatarSpriteTier): ResolvedAvatarLayers {
  const { bodyType, skinTone, eyes } = input;
  const has = (path: string) => REFINED_ASSETS.has(path);
  const art = AVATAR_EXPRESSION_ART[eyes];
  // A set needs its pieces for this build and a refined body + expression to stand on.
  const setItem = isWearableItem(input.specialSet) && input.specialSet.slot === "specialSet" ? input.specialSet : null;
  const set = setItem && has(`base-body/${bodyType}/${skinTone}.png`) && has(`expressions/${bodyType}/${skinTone}/${art}.png`) &&
    SET_PIECES.some((name) => has(`sets/${setItem.id}/${bodyType}/${name}.png`)) ? setItem : null;
  const worn = (slot: AvatarSlot, item: AvatarCatalogItem | null | undefined) =>
    !set && isWearableItem(item) && item.slot === slot ? item : null;
  const hair = worn("hair", input.hair);
  const body = getBaseBodySpriteUrl(bodyType, skinTone);
  const expression = getExpressionSpriteUrl(eyes, bodyType, skinTone);
  const front = hair ? getHairSpriteUrl(hair, input.hairColor ?? null, "front") : undefined;
  const back = hair ? getHairSpriteUrl(hair, input.hairColor ?? null, "back") : undefined;

  let base: { body: string; face?: string; shadow?: string; expression: string; front?: string; back?: string };
  let refined: boolean;
  const bundle = !back && REFINED_BUNDLES.find((asset) =>
    body === `/avatars/sprites/${asset.body}` &&
    expression === `/avatars/sprites/${asset.expression}` &&
    front === `/avatars/sprites/${asset.front}`);
  const colour = hair ? input.hairColor ?? hair.defaultHairColor ?? null : null;
  const pool = {
    body: `base-body/${bodyType}/${skinTone}.png`,
    face: `face/${bodyType}/${skinTone}.png`,
    expression: `expressions/${bodyType}/${skinTone}/${art}.png`,
    front: hair && colour ? `hair/${hair.id}/${colour}.png` : undefined,
    back: hair && colour && hair.backImageUrl ? `hair-back/${hair.id}/${colour}.png` : undefined,
    shadow: hair ? `hair-shadow/${hair.id}/${bodyType}/${skinTone}.png` : undefined,
  };
  const root = `${REFINED_ROOT}${tier}/`;
  if (bundle) {
    refined = true;
    base = { body: root + bundle.body, face: root + bundle.face, expression: root + bundle.expression,
      front: root + bundle.front, shadow: root + bundle.shadow };
  } else if (has(pool.body) && has(pool.expression) && (!hair ||
    (pool.front && has(pool.front) && (!hair.backImageUrl || (pool.back && has(pool.back))) && pool.shadow && has(pool.shadow)))) {
    refined = true;
    base = {
      body: root + pool.body,
      face: has(pool.face) ? root + pool.face : undefined,
      expression: root + pool.expression,
      front: pool.front && root + pool.front,
      back: pool.back && root + pool.back,
      shadow: pool.shadow && root + pool.shadow,
    };
  } else {
    refined = false;
    const legacy = (url: string) => tier === "sd" ? url : toHdSpriteUrl(url);
    base = { body: legacy(body), expression: legacy(expression), front: front && legacy(front), back: back && legacy(back) };
  }

  // Wearables and set pieces: only on a refined base, from the same tier.
  const piece = (path: string | undefined) => (refined && path && has(path) ? root + path : undefined);
  const wear = (slot: AvatarSlot, item: AvatarCatalogItem | null | undefined) => {
    const it = worn(slot, item);
    const paths = it && refinedWearablePaths(it, bodyType);
    return { item: it, layer: piece(paths?.layer), mask: piece(paths?.mask) };
  };
  const setPiece = (name: string) => (set ? piece(`sets/${set.id}/${bodyType}/${name}.png`) : undefined);
  const outfit = wear("outfit", input.outfit);
  const shoes = wear("shoes", input.shoes);
  const accessory = wear("accessory", input.accessory);
  const faceAccessory = accessory.item?.accessoryLayer === "face" ? accessory.layer : undefined;
  const headwear = accessory.item?.accessoryLayer === "face" ? undefined : accessory.layer;

  // Hair under headwear: the style's re-outlined variant for the headwear's hair class, when generated; otherwise the
  // headwear's hair mask hides what the headwear covers.
  const hairClass = headwear && accessory.item ? REFINED_HAIR_UNDER[accessory.item.id] : undefined;
  const under = hairClass && pool.front && {
    front: `hair-under/${hairClass}/${pool.front.slice("hair/".length)}`,
    back: pool.back && `hair-under-back/${hairClass}/${pool.back.slice("hair-back/".length)}`,
  };
  const useUnder = Boolean(refined && under && has(under.front) && (!pool.back || (under.back && has(under.back))));
  if (useUnder && under) {
    base = { ...base, front: root + under.front, back: under.back && root + under.back };
  }

  const layers: AvatarLayer[] = [];
  const push = (name: string, href: string | undefined, box: AvatarLayer["box"] = "body", masked = false) => {
    if (href) layers.push({ name, href, box, masked });
  };
  push("set-back", setPiece("back"));
  push("hair-back", base.back, "hair", !useUnder);
  push("base-body", base.body);
  push("face", base.face);
  push("hair-shadow", base.shadow, "body", true);
  push("expression", base.expression);
  push("shoes", shoes.layer ?? setPiece("shoes"));
  push("outfit", outfit.layer ?? setPiece("outfit"));
  push("accessory-face", faceAccessory);
  push("hair-front", base.front, "hair", !useUnder);
  push("set-front", setPiece("front"));
  push("headwear", headwear ?? setPiece("headwear"));
  return { layers, hairMask: (headwear && accessory.mask) || setPiece("mask"), refined };
}

/**
 * Hair canvases carry headroom above the body grid so tall styles are not clipped:
 * SD 48x100 drawn from body row -12 (HD 96x200 from row -24).
 */
export const HAIR_HEADROOM = 12;

/** equipped.hair value "<styleId>:<colour>" (bare "<styleId>" = the style's reference colour). */
export function parseHairValue(value: string | null | undefined): {
  styleId: string | null;
  color: AvatarHairColor | null;
} {
  if (!value) return { styleId: null, color: null };
  const [styleId, color] = value.split(":", 2);
  return { styleId, color: isValidAvatarHairColor(color) ? color : null };
}

export function formatHairValue(styleId: string, color: AvatarHairColor | null): string {
  return color ? `${styleId}:${color}` : styleId;
}

/** Colour a hair value renders in: its own valid colour, else the style's reference colour. */
export function getHairColor(value: string | null | undefined): AvatarHairColor | null {
  const { styleId, color } = parseHairValue(value);
  const item = getAvatarItem(styleId);
  if (!item?.defaultHairColor) return null;
  return color ?? item.defaultHairColor;
}

/** Front/back hair sprite (SD path) of a style in a colour. */
export function getHairSpriteUrl(
  item: AvatarCatalogItem,
  color: AvatarHairColor | null,
  layer: "front" | "back",
): string | undefined {
  const url = layer === "front" ? item.imageUrl : item.backImageUrl;
  if (!url || !item.defaultHairColor) return url;
  return url.replace(/\/[a-z-]+\.png$/, `/${color ?? item.defaultHairColor}.png`);
}

/** Catalog item ID worn in a slot (hair values carry a colour suffix). */
export function getEquippedItemId(
  loadout: Partial<AvatarLoadout> | null | undefined,
  slot: AvatarSlot,
): string | null {
  const value = loadout?.[slot] ?? null;
  return slot === "hair" ? parseHairValue(value).styleId : value;
}


export const AVATAR_CATALOG: AvatarCatalogItem[] = [
  // ── Hair (Phase 2): styles extracted 1:1 from the GPT reference sheets, in their own colours ─
  {
    id: "hair-free-sidepart",
    slot: "hair",
    name: "Clássico para o lado",
    description: "Corte clássico repartido de lado.",
    price: 0,
    tier: 1,
    assetType: "image",
    imageUrl: "/avatars/sprites/hair/hair-free-sidepart/preto.png",
    hairHeadroom: true,
    defaultHairColor: "preto",
  },
  {
    id: "hair-free-long",
    slot: "hair",
    name: "Longo sem franja",
    description: "Cabelo longo e liso, sem franja.",
    price: 0,
    tier: 1,
    assetType: "image",
    imageUrl: "/avatars/sprites/hair/hair-free-long/prateado.png",
    backImageUrl: "/avatars/sprites/hair-back/hair-free-long/prateado.png",
    hairHeadroom: true,
    defaultHairColor: "prateado",
  },
  {
    id: "hair-free-center-part",
    slot: "hair",
    name: "Partido no meio",
    description: "Repartido no meio com cortinas até o maxilar.",
    price: 0,
    tier: 1,
    assetType: "image",
    imageUrl: "/avatars/sprites/hair/hair-free-center-part/castanho.png",
    hairHeadroom: true,
    defaultHairColor: "castanho",
  },
  {
    id: "hair-free-shoulder-bangs",
    slot: "hair",
    name: "Ombros com franja",
    description: "Comprimento nos ombros com franja reta.",
    price: 0,
    tier: 1,
    assetType: "image",
    imageUrl: "/avatars/sprites/hair/hair-free-shoulder-bangs/rosa.png",
    backImageUrl: "/avatars/sprites/hair-back/hair-free-shoulder-bangs/rosa.png",
    hairHeadroom: true,
    defaultHairColor: "rosa",
  },
  {
    id: "hair-free-tomahawk",
    slot: "hair",
    name: "Tomahawk",
    description: "Crista punk com as laterais raspadas.",
    price: 0,
    tier: 1,
    assetType: "image",
    imageUrl: "/avatars/sprites/hair/hair-free-tomahawk/prateado.png",
    hairHeadroom: true,
    defaultHairColor: "prateado",
  },
  {
    id: "hair-free-spiky",
    slot: "hair",
    name: "Espetado",
    description: "Fios espetados cheios de energia.",
    price: 0,
    tier: 1,
    assetType: "image",
    imageUrl: "/avatars/sprites/hair/hair-free-spiky/azul-celeste.png",
    hairHeadroom: true,
    defaultHairColor: "azul-celeste",
  },
  {
    id: "hair-free-elvis",
    slot: "hair",
    name: "Estilo Elvis",
    description: "Topete clássico com costeletas.",
    price: 0,
    tier: 1,
    assetType: "image",
    imageUrl: "/avatars/sprites/hair/hair-free-elvis/preto.png",
    hairHeadroom: true,
    defaultHairColor: "preto",
  },
  {
    id: "hair-free-afro-short",
    slot: "hair",
    name: "Black Power curto",
    description: "Black power curto e definido.",
    price: 0,
    tier: 1,
    assetType: "image",
    imageUrl: "/avatars/sprites/hair/hair-free-afro-short/castanho.png",
    hairHeadroom: true,
    defaultHairColor: "castanho",
  },
  {
    id: "hair-free-afro-big",
    slot: "hair",
    name: "Black Power grande",
    description: "Black power volumoso.",
    price: 0,
    tier: 1,
    assetType: "image",
    imageUrl: "/avatars/sprites/hair/hair-free-afro-big/prateado.png",
    hairHeadroom: true,
    defaultHairColor: "prateado",
  },
  {
    id: "hair-free-curly-long",
    slot: "hair",
    name: "Cacheado longo",
    description: "Cachos longos sem franja.",
    price: 0,
    tier: 1,
    assetType: "image",
    imageUrl: "/avatars/sprites/hair/hair-free-curly-long/rosa.png",
    backImageUrl: "/avatars/sprites/hair-back/hair-free-curly-long/rosa.png",
    hairHeadroom: true,
    defaultHairColor: "rosa",
  },

  // ── Retired hair (pre-reboot art): ownership kept, hidden and not wearable ───────────────────
  {
    id: "hair-free-bangs",
    slot: "hair",
    retired: true,
    name: "Longo com Franja",
    description: "Cabelo longo com franja suave em castanho quente. Grátis para começar!",
    price: 0,
    tier: 1,
    assetType: "image",
    imageUrl: "/avatars/sprites/hair/hair-free-bangs.png",
    backImageUrl: "/avatars/sprites/hair-back/hair-free-bangs.png",
  },
  {
    id: "hair-free-tousled",
    slot: "hair",
    retired: true,
    name: "Despojado Preto",
    description: "Fios modernos e leves em preto carvão. Grátis para começar!",
    price: 0,
    tier: 1,
    assetType: "image",
    imageUrl: "/avatars/sprites/hair/hair-free-tousled.png",
  },
  {
    id: "hair-free-afro",
    slot: "hair",
    retired: true,
    name: "Black Power",
    description: "Volume marcante e definido em estilo 16-bit. Grátis para começar!",
    price: 0,
    tier: 1,
    assetType: "image",
    imageUrl: "/avatars/sprites/hair/hair-free-afro.png",
  },
  {
    id: "hair-spiky-gold",
    slot: "hair",
    retired: true,
    name: "Franja Dourada",
    description: "Corte estiloso com franja lateral em loiro dourado.",
    price: 35,
    tier: 1,
    assetType: "image",
    imageUrl: "/avatars/sprites/hair/hair-spiky-gold.png",
  },
  {
    id: "hair-pigtails-coral",
    slot: "hair",
    retired: true,
    name: "Maria-Chiquinha Coral",
    description: "Penteado alto duplo em coral vibrante cheio de energia.",
    price: 40,
    tier: 1,
    assetType: "image",
    imageUrl: "/avatars/sprites/hair/hair-pigtails-coral.png",
    backImageUrl: "/avatars/sprites/hair-back/hair-pigtails-coral.png",
  },
  {
    id: "hair-puffs-violet",
    slot: "hair",
    retired: true,
    name: "Coques Duplos Violeta",
    description: "Tranças com coques duplos em violeta estilo indie.",
    price: 45,
    tier: 1,
    assetType: "image",
    imageUrl: "/avatars/sprites/hair/hair-puffs-violet.png",
  },
  {
    id: "hair-slicked-silver",
    slot: "hair",
    retired: true,
    name: "Penteado Prata",
    description: "Cabelo alinhado para trás em tom prateado elegante.",
    price: 45,
    tier: 1,
    assetType: "image",
    imageUrl: "/avatars/sprites/hair/hair-slicked-silver.png",
  },
  {
    id: "hair-long-sky",
    slot: "hair",
    retired: true,
    name: "Longo Celeste",
    description: "Fios longos em azul celeste que caem sobre os ombros.",
    price: 50,
    tier: 1,
    assetType: "image",
    imageUrl: "/avatars/sprites/hair/hair-long-sky.png",
    backImageUrl: "/avatars/sprites/hair-back/hair-long-sky.png",
  },
  {
    id: "hair-ninja-vento",
    slot: "hair",
    retired: true,
    name: "Espetado Dourado",
    description: "Cabelo espetado dourado cheio de energia ninja 16-bit.",
    price: 60,
    tier: 2,
    assetType: "image",
    imageUrl: "/avatars/sprites/hair/hair-ninja-vento.png",
    rarity: "rare",
  },

  // ── Outfit: Roupas grid (SoT order) ─────────────────────────────────────
  // outfit-free-masc keeps its ID (free starter: no ownership to remap) and takes the SoT name.
  {
    id: "outfit-free-masc",
    slot: "outfit",
    name: "Camiseta Básica",
    description: "Camiseta azul e calça jeans escura. Visual base gratuito!",
    price: 0,
    tier: 1,
    assetType: "image",
    imageUrl: "/avatars/sprites/outfits/medium-m/outfit-free-masc.png",
    isBodyVariant: true,
    rarity: "common",
    thumbUrl: "/ui/pixel/thumbs/outfit-camiseta-basica.png",
  },
  {
    id: "outfit-moletom-urbano",
    slot: "outfit",
    name: "Moletom Urbano",
    description: "Moletom verde confortável para estudar com estilo.",
    price: 50,
    tier: 1,
    assetType: "image",
    imageUrl: "/avatars/sprites/outfits/medium-m/outfit-moletom-urbano.png",
    isBodyVariant: true,
    rarity: "uncommon",
    thumbUrl: "/ui/pixel/thumbs/outfit-moletom-urbano.png",
  },
  {
    id: "outfit-camisa-casual",
    slot: "outfit",
    name: "Camisa Casual",
    description: "Camisa de botões verde-menta com jeans escuro.",
    price: 80,
    tier: 1,
    assetType: "image",
    imageUrl: "/avatars/sprites/outfits/medium-m/outfit-camisa-casual.png",
    isBodyVariant: true,
    rarity: "uncommon",
    thumbUrl: "/ui/pixel/thumbs/outfit-camisa-casual.png",
  },
  {
    id: "outfit-jaqueta-college",
    slot: "outfit",
    name: "Jaqueta College",
    description: "Jaqueta colegial azul-marinho com mangas brancas.",
    price: 120,
    tier: 2,
    assetType: "image",
    imageUrl: "/avatars/sprites/outfits/medium-m/outfit-varsity-royal.png",
    isBodyVariant: true,
    spriteId: "outfit-jaqueta-college",
    rarity: "rare",
    thumbUrl: "/ui/pixel/thumbs/outfit-jaqueta-college.png",
  },
  {
    id: "outfit-jaqueta-jeans",
    slot: "outfit",
    name: "Jaqueta Jeans",
    description: "Jaqueta jeans aberta sobre camiseta branca.",
    price: 150,
    tier: 2,
    assetType: "image",
    imageUrl: "/avatars/sprites/outfits/medium-m/outfit-denim-jacket.png",
    isBodyVariant: true,
    spriteId: "outfit-denim-jacket",
    rarity: "rare",
    thumbUrl: "/ui/pixel/thumbs/outfit-jaqueta-jeans.png",
  },
  {
    id: "outfit-casaco-noturno",
    slot: "outfit",
    name: "Casaco Noturno",
    description: "Sobretudo escuro com detalhes violeta para a noite.",
    price: 220,
    tier: 2,
    assetType: "image",
    imageUrl: "/avatars/sprites/outfits/medium-m/outfit-casaco-noturno.png",
    isBodyVariant: true,
    rarity: "epic",
    thumbUrl: "/ui/pixel/thumbs/outfit-casaco-noturno.png",
  },
  {
    id: "outfit-manto-arcano",
    slot: "outfit",
    name: "Manto Arcano",
    description: "Manto violeta com bordas douradas de um mestre arcano.",
    price: 350,
    tier: 3,
    assetType: "image",
    imageUrl: "/avatars/sprites/outfits/medium-m/outfit-manto-arcano.png",
    isBodyVariant: true,
    rarity: "legendary",
    thumbUrl: "/ui/pixel/thumbs/outfit-manto-arcano.png",
  },
  {
    id: "outfit-ninja-vento",
    slot: "outfit",
    retired: true,
    name: "Traje Ninja do Vento",
    description: "Jaqueta laranja e azul-marinho com bolsa tática de shinobi.",
    price: 140,
    tier: 2,
    assetType: "image",
    imageUrl: "/avatars/sprites/outfits/medium-m/outfit-ninja-vento.png",
    isBodyVariant: true,
    rarity: "rare",
    thumbUrl: "/ui/pixel/thumbs/outfit-ninja-vento.png",
  },

  // ── Outfit: base-only and legacy (ownership preserved; hidden from Roupas unless owned/equipped)
  {
    id: "outfit-free-fem",
    slot: "outfit",
    name: "Casual Rosa & Saia",
    description: "Camiseta rosa vibrante com saia azul-marinho. Visual base gratuito!",
    price: 0,
    tier: 1,
    assetType: "image",
    imageUrl: "/avatars/sprites/outfits/medium-f/outfit-free-fem.png",
    isBodyVariant: true,
    baseOnly: true,
  },
  {
    id: "outfit-tee-emerald",
    slot: "outfit",
    name: "Esportivo Esmeralda",
    description: "Camiseta verde-esmeralda com bermuda escura super leve.",
    price: 35,
    tier: 1,
    assetType: "image",
    imageUrl: "/avatars/sprites/outfits/medium-m/outfit-tee-emerald.png",
    isBodyVariant: true,
    legacy: true,
  },
  {
    id: "outfit-crop-coral",
    slot: "outfit",
    name: "Cropped Coral & Jeans",
    description: "Top cropped coral combinado com jeans claro despojado.",
    price: 45,
    tier: 1,
    assetType: "image",
    imageUrl: "/avatars/sprites/outfits/medium-f/outfit-crop-coral.png",
    isBodyVariant: true,
    legacy: true,
  },
  {
    id: "outfit-henley-sky",
    slot: "outfit",
    name: "Henley Branco & Baggy",
    description: "Camisa henley branca com calça jeans larga estilo urbano.",
    price: 55,
    tier: 1,
    assetType: "image",
    imageUrl: "/avatars/sprites/outfits/medium-m/outfit-henley-sky.png",
    isBodyVariant: true,
    legacy: true,
  },
  {
    id: "outfit-cardigan-emerald",
    slot: "outfit",
    name: "Cardigã Esmeralda",
    description: "Cardigã verde-esmeralda sobre camiseta branca e calça social.",
    price: 85,
    tier: 2,
    assetType: "image",
    imageUrl: "/avatars/sprites/outfits/medium-f/outfit-cardigan-emerald.png",
    isBodyVariant: true,
    legacy: true,
  },
  {
    id: "outfit-denim-jacket",
    slot: "outfit",
    name: "Jaqueta Jeans Clássica",
    description: "Jaqueta jeans clássica aberta sobre camiseta branca básica.",
    price: 95,
    tier: 2,
    assetType: "image",
    imageUrl: "/avatars/sprites/outfits/medium-m/outfit-denim-jacket.png",
    isBodyVariant: true,
    legacy: true,
  },
  {
    id: "outfit-varsity-royal",
    slot: "outfit",
    name: "Jaqueta Varsity Royal",
    description: "Jaqueta colegial azul-marinho com mangas brancas e jeans escuro.",
    price: 120,
    tier: 2,
    assetType: "image",
    imageUrl: "/avatars/sprites/outfits/medium-m/outfit-varsity-royal.png",
    isBodyVariant: true,
    legacy: true,
  },

  // ── Shoes: 4 Paid Footwear Styles ────────────────────────────────────────
  {
    id: "shoes-sneakers-blue",
    slot: "shoes",
    name: "Tênis Royal",
    description: "Tênis azul royal com cadarços brancos para o dia a dia.",
    price: 30,
    tier: 1,
    assetType: "image",
    imageUrl: "/avatars/sprites/shoes/shoes-sneakers-blue.png",
  },
  {
    id: "shoes-sneakers-emerald",
    slot: "shoes",
    name: "Tênis Esmeralda",
    description: "Tênis verde-esmeralda confortáveis para maratonar lições.",
    price: 40,
    tier: 1,
    assetType: "image",
    imageUrl: "/avatars/sprites/shoes/shoes-sneakers-emerald.png",
  },
  {
    id: "shoes-boots-navy",
    slot: "shoes",
    name: "Botas Marinho",
    description: "Botas resistentes em azul-marinho com solado reforçado.",
    price: 75,
    tier: 2,
    assetType: "image",
    imageUrl: "/avatars/sprites/shoes/shoes-boots-navy.png",
  },
  {
    id: "shoes-loafers-classic",
    slot: "shoes",
    name: "Mocassim Clássico",
    description: "Mocassim social escuro com fivela dourada brilhante.",
    price: 90,
    tier: 2,
    assetType: "image",
    imageUrl: "/avatars/sprites/shoes/shoes-loafers-classic.png",
  },
  {
    id: "shoes-ninja-vento",
    slot: "shoes",
    retired: true,
    name: "Sandália Ninja",
    description: "Sandálias ninjas azul-marinho leves para corridas rápidas.",
    price: 70,
    tier: 2,
    assetType: "image",
    imageUrl: "/avatars/sprites/shoes/shoes-ninja-vento.png",
    rarity: "rare",
  },

  // ── Accessories: 6 Paid Face & Headwear Styles ───────────────────────────
  {
    id: "acc-glasses-navy",
    slot: "accessory",
    name: "Óculos Retrô",
    description: "Armação azul-índigo clássica para foco total nos estudos.",
    price: 60,
    tier: 2,
    assetType: "image",
    imageUrl: "/avatars/sprites/accessories/acc-glasses-navy.png",
    accessoryLayer: "face",
  },
  {
    id: "acc-headband-emerald",
    slot: "accessory",
    name: "Faixa Esmeralda",
    description: "Faixa esportiva verde-esmeralda para treinos intensos.",
    price: 65,
    tier: 2,
    assetType: "image",
    imageUrl: "/avatars/sprites/accessories/acc-headband-emerald.png",
    accessoryLayer: "headwear", // drawn over the hair (the band crosses the fringe)
  },
  {
    id: "acc-spectacles-gold",
    slot: "accessory",
    name: "Óculos Redondos Ouro",
    description: "Armação redonda dourada estilo acadêmico 16-bit.",
    price: 75,
    tier: 2,
    assetType: "image",
    imageUrl: "/avatars/sprites/accessories/acc-spectacles-gold.png",
    accessoryLayer: "face",
  },
  {
    id: "acc-shades-cool",
    slot: "accessory",
    name: "Óculos Escuros Azul",
    description: "Lentes azuis espelhadas sem aro cheias de estilo.",
    price: 85,
    tier: 2,
    assetType: "image",
    imageUrl: "/avatars/sprites/accessories/acc-shades-cool.png",
    accessoryLayer: "face",
  },
  {
    id: "acc-bandana-ninja",
    slot: "accessory",
    retired: true,
    name: "Bandana Ninja",
    description: "Bandana azul-marinho com placa metálica espiral sobre a testa.",
    price: 80,
    tier: 2,
    assetType: "image",
    imageUrl: "/avatars/sprites/accessories/acc-bandana-ninja.png",
    accessoryLayer: "headwear",
    rarity: "rare",
  },

  // ── Special Sets (Modular Bundles) ───────────────────────
  {
    id: "special-ninja-vento",
    slot: "specialSet",
    retired: true,
    name: "Set Ninja do Vento",
    description:
      "Conjunto completo com cabelo espetado, bandana, traje e sandálias ninjas (20% OFF nas peças que faltam).",
    price: 280,
    tier: 3,
    assetType: "image",
    rarity: "epic",
    bundleItemIds: [
      "hair-ninja-vento",
      "acc-bandana-ninja",
      "outfit-ninja-vento",
      "shoes-ninja-vento",
    ],
    bundleDiscountPercent: 20,
  },
];

const AVATAR_CATALOG_BY_ID = new Map<string, AvatarCatalogItem>(
  AVATAR_CATALOG.map((item) => [item.id, item]),
);

export function getAvatarItem(
  id: string | null | undefined,
): AvatarCatalogItem | undefined {
  if (!id) return undefined;
  return AVATAR_CATALOG_BY_ID.get(id);
}

// Historical ownership only: removed items have no catalog entry, price, preview or equip option.
// Keep these IDs so loading and syncing an older wallet never erases purchases or issues refunds.
const REMOVED_AVATAR_ITEM_IDS: ReadonlySet<string> = new Set([
  "acc-cap-red",
  "acc-flatcap-navy",
  "special-wizard",
  "special-astronaut",
  "outfit-armadura-real",
]);

export function isRemovedAvatarItemId(id: string): boolean {
  return REMOVED_AVATAR_ITEM_IDS.has(id);
}

export function isValidAvatarCatalogId(id: string): boolean {
  return AVATAR_CATALOG_BY_ID.has(id);
}

export function isFreeStarterCatalogItem(
  item: AvatarCatalogItem | undefined,
): boolean {
  return Boolean(item && item.price === 0 && !item.comingSoon && !item.retired);
}

export function isBundleCatalogItem(
  item: AvatarCatalogItem | undefined | null,
): boolean {
  return Boolean(item && item.bundleItemIds && item.bundleItemIds.length > 0);
}

export interface AvatarBundlePricing {
  itemIds: string[];
  ownedIds: string[];
  missingIds: string[];
  fullSubtotal: number;
  missingSubtotal: number;
  discountPercent: number;
  effectivePrice: number;
  isFullyOwned: boolean;
}

/**
 * Computes modular bundle ownership and discounted price applied exclusively
 * to pieces not yet owned by the player.
 */
export function getBundlePricing(
  bundle: AvatarCatalogItem | undefined | null,
  ownedItemIds: readonly string[],
): AvatarBundlePricing | null {
  if (!bundle || !bundle.bundleItemIds || bundle.bundleItemIds.length === 0) {
    return null;
  }
  const ownedSet = new Set(ownedItemIds);
  const itemIds: string[] = [];
  const ownedIds: string[] = [];
  const missingIds: string[] = [];
  let fullSubtotal = 0;
  let missingSubtotal = 0;

  for (const id of bundle.bundleItemIds) {
    const piece = getAvatarItem(id);
    if (!piece || piece.comingSoon) continue;
    itemIds.push(piece.id);
    fullSubtotal += piece.price;
    if (isFreeStarterCatalogItem(piece) || ownedSet.has(piece.id)) {
      ownedIds.push(piece.id);
    } else {
      missingIds.push(piece.id);
      missingSubtotal += piece.price;
    }
  }

  const rawDiscount = bundle.bundleDiscountPercent ?? 0;
  const discountPercent = Math.max(0, Math.min(100, rawDiscount));
  const effectivePrice =
    missingIds.length === 0
      ? 0
      : Math.max(0, Math.round(missingSubtotal * (1 - discountPercent / 100)));

  return {
    itemIds,
    ownedIds,
    missingIds,
    fullSubtotal,
    missingSubtotal,
    discountPercent,
    effectivePrice,
    isFullyOwned: itemIds.length > 0 && missingIds.length === 0,
  };
}

export type AvatarRarity =
  | "common"
  | "uncommon"
  | "rare"
  | "epic"
  | "legendary";

export const AVATAR_RARITY_LABELS: Record<AvatarRarity, string> = {
  common: "Comum",
  uncommon: "Incomum",
  rare: "Raro",
  epic: "Épico",
  legendary: "Lendário",
};

export function getAvatarItemRarity(
  item: AvatarCatalogItem | undefined,
): AvatarRarity {
  if (!item) return "common";
  if (item.rarity) return item.rarity;
  if (item.comingSoon || item.slot === "specialSet" || item.price >= 300) {
    return "legendary";
  }
  if (item.price >= 101) return "epic";
  if (item.price >= 56) return "rare";
  if (item.price >= 1) return "uncommon";
  return "common";
}

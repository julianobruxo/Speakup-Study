import {
  AVATAR_CATALOG,
  AVATAR_EXPRESSION_ART,
  AVATAR_EYE_STYLES,
  AVATAR_SKIN_TONES,
  DEFAULT_AVATAR_LOADOUT,
  formatHairValue,
  getAvatarItem,
  hasRefinedWearable,
  isValidAvatarBodyType,
  isValidAvatarEyeStyle,
  isValidAvatarSkinTone,
  normalizeAvatarBodyType,
  parseHairValue,
  type AvatarBodyType,
  type AvatarCatalogItem,
  type AvatarHairColor,
  type AvatarLoadout,
  type AvatarSlot,
} from "../../content/avatars/catalog";
import { REFINED_ASSETS } from "../../content/avatars/refinedSprites";
import { loadoutsEqual, type AvatarWalletRecord } from "./avatarWallet";

const WEARABLE_SLOTS: readonly AvatarSlot[] = [
  "hair",
  "outfit",
  "shoes",
  "accessory",
  "specialSet",
];

const SET_PIECES = [
  "back",
  "outfit",
  "shoes",
  "front",
  "headwear",
  "mask",
] as const;

const MASC_BODY_TYPES: readonly AvatarBodyType[] = [
  "snatched",
  "bulky",
  "heavy-m",
];

const FEM_BODY_TYPES: readonly AvatarBodyType[] = [
  "slim-f",
  "fit-f",
  "heavy-f",
];

const MASC_HAIR_IDS: readonly string[] = [
  "hair-free-sidepart",
  "hair-free-center-part",
  "hair-free-spiky",
  "hair-free-elvis",
  "hair-free-afro-short",
  "hair-free-tomahawk",
  "hair-free-afro-big",
];

const FEM_HAIR_IDS: readonly string[] = [
  "hair-free-long",
  "hair-free-shoulder-bangs",
  "hair-free-curly-long",
  "hair-free-center-part",
  "hair-free-afro-short",
  "hair-free-afro-big",
];

const WEIGHTED_HAIR_COLORS: readonly AvatarHairColor[] = [
  "preto",
  "preto",
  "castanho",
  "castanho",
  "loiro",
  "loiro",
  "prateado",
  "rosa",
  "azul-celeste",
];

const PASTEL_AVATAR_BACKDROPS: readonly string[] = [
  "#DCE8FF",
  "#FFEBD4",
  "#EBE0FF",
  "#DFF5E4",
  "#FFF2D8",
];

const KNOWN_FEMININE_FIRST_NAMES = new Set<string>([
  "gabi",
  "bia",
  "lari",
  "ju",
  "carol",
  "rafaela",
  "manu",
  "nanda",
  "letícia",
  "leticia",
  "isa",
  "yasmin",
  "mari",
  "tati",
  "dani",
  "luana",
  "clara",
  "lorena",
  "bella",
  "sophia",
  "alana",
  "milena",
  "marina",
  "ana",
  "camila",
  "sofia",
  "helena",
]);

const KNOWN_MASCULINE_FIRST_NAMES = new Set<string>([
  "thiago",
  "mateus",
  "pedro",
  "vini",
  "dudu",
  "gui",
  "léo",
  "leo",
  "cauã",
  "caua",
  "kauan",
  "enzo",
  "breno",
  "caio",
  "felipe",
  "arthur",
  "igor",
  "heitor",
  "murilo",
  "otávio",
  "otavio",
  "ruan",
  "lucas",
  "rafael",
  "bruno",
  "diego",
]);

const VERIFIED_OUTFITS: readonly AvatarCatalogItem[] = AVATAR_CATALOG.filter(
  (item) =>
    item.slot === "outfit" &&
    !item.retired &&
    !item.comingSoon &&
    hasRefinedWearable(item, "snatched"),
);

const VERIFIED_ACCESSORIES: readonly AvatarCatalogItem[] = AVATAR_CATALOG.filter(
  (item) =>
    item.slot === "accessory" &&
    !item.retired &&
    !item.comingSoon &&
    hasRefinedWearable(item, "snatched"),
);

function fnv1a32(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function nextHash(seed: number, salt: number): number {
  let x = (seed ^ Math.imul(salt, 0x9e3779b1)) >>> 0;
  x ^= x >>> 16;
  x = Math.imul(x, 0x85ebca6b) >>> 0;
  x ^= x >>> 13;
  x = Math.imul(x, 0xc2b2ae35) >>> 0;
  return (x ^ (x >>> 16)) >>> 0;
}

function pickFrom<T>(list: readonly T[], hash: number): T {
  return list[hash % list.length];
}

function hasVerifiedRefinedHair(
  item: AvatarCatalogItem,
  color: AvatarHairColor | null,
  bodyType: AvatarBodyType,
  skinTone: AvatarLoadout["skinTone"],
): boolean {
  const effectiveColor = color ?? item.defaultHairColor ?? null;
  if (!effectiveColor) return false;
  if (!REFINED_ASSETS.has(`hair/${item.id}/${effectiveColor}.png`)) return false;
  if (
    item.backImageUrl &&
    !REFINED_ASSETS.has(`hair-back/${item.id}/${effectiveColor}.png`)
  ) {
    return false;
  }
  return REFINED_ASSETS.has(
    `hair-shadow/${item.id}/${bodyType}/${skinTone}.png`,
  );
}

function hasVerifiedRefinedSet(
  item: AvatarCatalogItem,
  bodyType: AvatarBodyType,
): boolean {
  return SET_PIECES.some((piece) =>
    REFINED_ASSETS.has(`sets/${item.id}/${bodyType}/${piece}.png`),
  );
}

/**
 * Returns true when the local student has actively customized their avatar
 * (either diverged from DEFAULT_AVATAR_LOADOUT or completed the first-avatar
 * customization mission). Uncustomized new students return false so their
 * public leaderboard entries omit `avatarLoadout` and use seeded fallbacks.
 */
export function isAvatarCustomized(
  wallet: AvatarWalletRecord | null | undefined,
): boolean {
  if (!wallet) return false;
  if (!loadoutsEqual(wallet.equipped, DEFAULT_AVATAR_LOADOUT)) {
    return true;
  }
  return Boolean(wallet.processedCoinEvents?.["starter:mission-first-avatar"]);
}

/**
 * Stable signature string for deduplicating leaderboard avatar sync writes.
 */
export function getLoadoutSignature(
  loadout: AvatarLoadout | null | undefined,
): string {
  if (!loadout) return "";
  return [
    loadout.bodyType,
    loadout.skinTone,
    loadout.eyes,
    loadout.hair ?? "",
    loadout.outfit ?? "",
    loadout.shoes ?? "",
    loadout.accessory ?? "",
    loadout.specialSet ?? "",
  ].join("|");
}

/**
 * Sanitizes an untrusted public `avatarLoadout` read from Firestore (or before
 * write) without requiring ownership checks. Validates base enums and active,
 * non-retired `REFINED_ASSETS`-backed catalog items so rendering never 404s.
 * Returns `null` when missing or structurally invalid so callers fall back to
 * the deterministic seeded avatar.
 */
export function sanitizePublicAvatarLoadout(
  raw: unknown,
): AvatarLoadout | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }
  const obj = raw as Record<string, unknown>;

  const rawBody = obj.bodyType;
  if (
    !isValidAvatarBodyType(rawBody) &&
    rawBody !== "medium-m" &&
    rawBody !== "medium-f"
  ) {
    return null;
  }
  if (!isValidAvatarSkinTone(obj.skinTone) || !isValidAvatarEyeStyle(obj.eyes)) {
    return null;
  }

  const bodyType = normalizeAvatarBodyType(rawBody);
  const skinTone = obj.skinTone;
  const eyes = obj.eyes;

  if (
    !REFINED_ASSETS.has(`base-body/${bodyType}/${skinTone}.png`) ||
    !REFINED_ASSETS.has(
      `expressions/${bodyType}/${skinTone}/${AVATAR_EXPRESSION_ART[eyes]}.png`,
    )
  ) {
    return null;
  }

  const clean: AvatarLoadout = {
    bodyType,
    skinTone,
    eyes,
    hair: null,
    outfit: null,
    shoes: null,
    accessory: null,
    specialSet: null,
  };

  for (const slot of WEARABLE_SLOTS) {
    const candidate = obj[slot];
    if (candidate === null || candidate === undefined) {
      clean[slot] = null;
      continue;
    }
    if (typeof candidate !== "string") continue;
    const trimmed = candidate.trim();
    if (!trimmed || trimmed.length > 64) continue;

    if (slot === "hair") {
      const { styleId, color } = parseHairValue(trimmed);
      const item = getAvatarItem(styleId);
      if (
        !item ||
        item.comingSoon ||
        item.retired ||
        item.slot !== "hair" ||
        !hasVerifiedRefinedHair(item, color, bodyType, skinTone)
      ) {
        continue;
      }
      clean.hair = item.defaultHairColor
        ? formatHairValue(item.id, color)
        : item.id;
      continue;
    }

    const item = getAvatarItem(trimmed);
    if (!item || item.comingSoon || item.retired || item.slot !== slot) {
      continue;
    }

    if (slot === "specialSet") {
      if (hasVerifiedRefinedSet(item, bodyType)) {
        clean.specialSet = item.id;
      }
      continue;
    }

    if (hasRefinedWearable(item, bodyType)) {
      clean[slot] = item.id;
    }
  }

  return clean;
}

/**
 * Generates a deterministic, FNV-1a seeded `AvatarLoadout` drawn strictly from
 * active `REFINED_ASSETS`-verified SD sprites (zero HTTP 404 risk).
 */
export function createSeededLeagueAvatar(
  seedKey: string,
  displayName?: string,
): AvatarLoadout {
  const baseHash = fnv1a32(seedKey || displayName || "estudante");
  const firstName = (displayName ?? "")
    .trim()
    .split(/\s+/)[0]
    ?.toLocaleLowerCase("pt-BR");

  const isFem =
    firstName && KNOWN_FEMININE_FIRST_NAMES.has(firstName)
      ? true
      : firstName && KNOWN_MASCULINE_FIRST_NAMES.has(firstName)
        ? false
        : (nextHash(baseHash, 1) & 1) === 1;

  const bodyType = pickFrom(
    isFem ? FEM_BODY_TYPES : MASC_BODY_TYPES,
    nextHash(baseHash, 2),
  );
  const skinTone = pickFrom(AVATAR_SKIN_TONES, nextHash(baseHash, 3)).id;
  const eyes = pickFrom(AVATAR_EYE_STYLES, nextHash(baseHash, 4)).id;

  const hairPool = (isFem ? FEM_HAIR_IDS : MASC_HAIR_IDS)
    .map((id) => getAvatarItem(id))
    .filter(
      (item): item is AvatarCatalogItem =>
        Boolean(item) && !item!.retired && !item!.comingSoon,
    );
  const hairItem =
    hairPool.length > 0
      ? pickFrom(hairPool, nextHash(baseHash, 5))
      : getAvatarItem(DEFAULT_AVATAR_LOADOUT.hair);
  const hairColor = pickFrom(WEIGHTED_HAIR_COLORS, nextHash(baseHash, 6));
  const hairValue =
    hairItem && hasVerifiedRefinedHair(hairItem, hairColor, bodyType, skinTone)
      ? formatHairValue(hairItem.id, hairColor)
      : DEFAULT_AVATAR_LOADOUT.hair;

  const outfitPool = VERIFIED_OUTFITS.filter((item) =>
    hasRefinedWearable(item, bodyType),
  );
  const outfitId =
    outfitPool.length > 0
      ? pickFrom(outfitPool, nextHash(baseHash, 7)).id
      : DEFAULT_AVATAR_LOADOUT.outfit;

  const accessoryPool = VERIFIED_ACCESSORIES.filter((item) =>
    hasRefinedWearable(item, bodyType),
  );
  const includeAccessory = nextHash(baseHash, 8) % 10 < 3;
  const accessoryId =
    includeAccessory && accessoryPool.length > 0
      ? pickFrom(accessoryPool, nextHash(baseHash, 9)).id
      : null;

  return {
    bodyType,
    skinTone,
    eyes,
    hair: hairValue,
    outfit: outfitId,
    shoes: null,
    accessory: accessoryId,
    specialSet: null,
  };
}

/**
 * Resolves the circular headshot `AvatarLoadout` to display for a `/liga` row:
 * 1. Local player (`isPlayer`): always uses `playerEquipped` (matching the topbar chip).
 * 2. Remote player with valid persisted `avatarLoadout`: uses sanitized remote loadout.
 * 3. Bots, legacy entries, and uncustomized new students: deterministic seeded loadout.
 */
export function resolveLeagueParticipantAvatar(
  entry: {
    id: string;
    name: string;
    isPlayer: boolean;
    isBot?: boolean;
    avatarLoadout?: AvatarLoadout | null;
  },
  playerEquipped?: AvatarLoadout | null,
): AvatarLoadout {
  if (entry.isPlayer) {
    return sanitizePublicAvatarLoadout(playerEquipped) ?? { ...DEFAULT_AVATAR_LOADOUT };
  }
  const persisted = sanitizePublicAvatarLoadout(entry.avatarLoadout);
  if (persisted) {
    return persisted;
  }
  const seedKey = entry.isBot ? `bot:${entry.name}` : `user:${entry.id}`;
  return createSeededLeagueAvatar(seedKey, entry.name);
}

/**
 * Deterministic pastel circle background matching the topbar chip (`#DCE8FF`
 * for the active local player, soft pastel palette for other participants).
 */
export function getLeagueAvatarBackdrop(
  entry: { id: string; name: string; isPlayer: boolean; isBot?: boolean },
): string {
  if (entry.isPlayer) return "#DCE8FF";
  const seedKey = entry.isBot ? `bot:${entry.name}` : `user:${entry.id}`;
  return pickFrom(PASTEL_AVATAR_BACKDROPS, fnv1a32(`bg:${seedKey}`));
}

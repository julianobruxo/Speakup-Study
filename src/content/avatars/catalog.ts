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

export function isFeminineBodyType(bodyType: AvatarBodyType): boolean {
  return BODY_TYPE_TO_SEX_BUILD[bodyType].sex === "f";
}

export const AVATAR_SKIN_TONES: readonly AvatarBaseOption<AvatarSkinTone>[] = [
  { id: "light", label: "Claro", swatch: "#F0C5A0" },
  { id: "medium", label: "Bronzeado", swatch: "#D49E72" },
  { id: "tan", label: "Pardo", swatch: "#9E6C4B" },
  { id: "deep", label: "Negro", swatch: "#6B4534" },
];

export const AVATAR_EYE_STYLES: readonly AvatarBaseOption<AvatarEyeStyle>[] = [
  { id: "hero", label: "Herói" },
  { id: "curious", label: "Curioso" },
  { id: "lashes-big", label: "Expressivo" },
  { id: "cautious", label: "Focado" },
];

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

export function getBaseHeadSpriteUrl(
  skinTone: AvatarSkinTone,
  bodyType: AvatarBodyType = "snatched",
): string {
  const folder = isFeminineBodyType(bodyType) ? "base-head-f" : "base-head";
  return `/avatars/sprites/${folder}/${skinTone}.png`;
}

export function getEyesSpriteUrl(
  eyes: AvatarEyeStyle,
  bodyType: AvatarBodyType = "snatched",
): string {
  const folder = isFeminineBodyType(bodyType) ? "eyes-f" : "eyes";
  return `/avatars/sprites/${folder}/${eyes}.png`;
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

/* Caps / berets: hide all hair above row 9 (spikes, buns, afro top) and, down to the band (row 12), the columns the
   hat covers. Mirrors HAIR_HIDE in the sprite generator (tools/avatar_hd/authored.py), which draws the hats to fit. */
const UNDER_HAT_HAIR_HIDE = [
  [0, 0, 48, 9],
  [12, 9, 27, 4],
] as const;

export const AVATAR_CATALOG: AvatarCatalogItem[] = [
  // ── Hair: 4 Free Starter Styles (price: 0) + 5 Paid Styles ───────────────
  {
    id: "hair-free-sidepart",
    slot: "hair",
    name: "Lateral Clássico",
    description: "Corte repartido de lado em castanho escuro. Grátis para começar!",
    price: 0,
    tier: 1,
    assetType: "image",
    imageUrl: "/avatars/sprites/hair/hair-free-sidepart.png",
  },
  {
    id: "hair-free-bangs",
    slot: "hair",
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
    spriteId: "outfit-varsity-royal",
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
    id: "outfit-armadura-real",
    slot: "outfit",
    name: "Armadura Real",
    description: "Armadura cerimonial desbloqueada por conquistas.",
    price: 0,
    tier: 3,
    assetType: "image",
    rarity: "legendary",
    thumbUrl: "/ui/pixel/thumbs/outfit-armadura-real.png",
    comingSoon: true,
    lockLabel: "Conquista",
  },
  {
    id: "outfit-ninja-vento",
    slot: "outfit",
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
    id: "acc-cap-red",
    slot: "accessory",
    name: "Boné Vermelho",
    description: "Boné clássico vermelho com aba frontal estilo arcade.",
    price: 90,
    tier: 2,
    assetType: "image",
    imageUrl: "/avatars/sprites/accessories/acc-cap-red.png",
    accessoryLayer: "headwear",
    hairHideRects: UNDER_HAT_HAIR_HIDE,
  },
  {
    id: "acc-flatcap-navy",
    slot: "accessory",
    name: "Boina Marinho",
    description: "Boina elegante em azul-marinho para looks sofisticados.",
    price: 100,
    tier: 2,
    assetType: "image",
    imageUrl: "/avatars/sprites/accessories/acc-flatcap-navy.png",
    accessoryLayer: "headwear",
    hairHideRects: UNDER_HAT_HAIR_HIDE,
  },
  {
    id: "acc-bandana-ninja",
    slot: "accessory",
    name: "Bandana Ninja",
    description: "Bandana azul-marinho com placa metálica espiral sobre a testa.",
    price: 80,
    tier: 2,
    assetType: "image",
    imageUrl: "/avatars/sprites/accessories/acc-bandana-ninja.png",
    accessoryLayer: "headwear",
    rarity: "rare",
  },

  // ── Special Sets (Modular Bundles + future teasers) ───────────────────────
  {
    id: "special-ninja-vento",
    slot: "specialSet",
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
  {
    id: "special-wizard",
    slot: "specialSet",
    name: "Set Mago",
    description: "Conjunto completo de mago com chapéu estrelado e manto arcano.",
    price: 350,
    tier: 3,
    assetType: "svg",
    replacesSlots: ["hair", "outfit", "shoes", "accessory"],
    comingSoon: true,
  },
  {
    id: "special-astronaut",
    slot: "specialSet",
    name: "Set Astronauta",
    description: "Traje espacial completo com capacete espelhado de exploração.",
    price: 400,
    tier: 3,
    assetType: "svg",
    replacesSlots: ["hair", "outfit", "shoes", "accessory"],
    comingSoon: true,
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

export function isValidAvatarCatalogId(id: string): boolean {
  return AVATAR_CATALOG_BY_ID.has(id);
}

export function isFreeStarterCatalogItem(
  item: AvatarCatalogItem | undefined,
): boolean {
  return Boolean(item && item.price === 0 && !item.comingSoon);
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

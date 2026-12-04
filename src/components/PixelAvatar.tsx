import { useId } from "react";
import {
  DEFAULT_AVATAR_LOADOUT,
  getAvatarItem,
  getBaseBodySpriteUrl,
  getExpressionSpriteUrl,
  getOutfitSpriteUrl,
  HAIR_HEADROOM,
  isValidAvatarEyeStyle,
  isValidAvatarSkinTone,
  normalizeAvatarBodyType,
  getHairColor,
  hasRefinedWearable,
  isWearableItem,
  parseHairValue,
  resolveAvatarLayers,
  type AvatarBodyType,
  type AvatarCatalogItem,
  type AvatarHairColor,
  type AvatarLayerInput,
  type AvatarLoadout,
  type ResolvedAvatarLayers,
} from "../content/avatars/catalog";

const INK = "#142442";

export interface PixelAvatarProps {
  loadout?: Partial<AvatarLoadout> | null;
  size?: number;
  showStage?: boolean;
  headshot?: boolean;
  /** Full-body stage: extend the box upwards by the hair headroom (tall hair is never clipped). */
  hairHeadroom?: boolean;
  className?: string;
}

export interface AvatarItemPreviewProps {
  itemId: string;
  bodyType?: AvatarBodyType;
  size?: number;
  className?: string;
  /** Prefer the item's dedicated catalog art (thumbUrl) at its natural size. */
  useThumb?: boolean;
  /** Small boxes (~54px): tighter 27-unit crops so the sprite renders at 2x instead of falling back to 1x. */
  compact?: boolean;
  /** Hair colour to preview (defaults to the style's reference colour). */
  hairColor?: AvatarHairColor | null;
}

/* ==========================================================================
   Stage Pedestal (in 48x48 space: y 38..46) — Cool Silver-Blue Pixel Disc
   ========================================================================== */
function StagePedestal48() {
  return (
    <g data-layer="stage">
      {/* Soft ambient ground shadow */}
      <rect x={11} y={44} width={26} height={2} fill="#C6D6EC" opacity={0.7} />
      <rect x={14} y={46} width={20} height={1} fill="#C6D6EC" opacity={0.45} />

      {/* Pedestal outer bevel */}
      <rect x={13} y={38} width={22} height={1} fill="#6E89B2" />
      <rect x={10} y={39} width={28} height={4} fill="#506C96" />
      <rect x={12} y={43} width={24} height={2} fill="#3C547A" />
      <rect x={15} y={45} width={18} height={1} fill={INK} opacity={0.45} />

      {/* Top flat pixel disc surface */}
      <rect x={13} y={39} width={22} height={1} fill="#DCE9FA" />
      <rect x={11} y={40} width={26} height={2} fill="#D1E2F7" />
      <rect x={14} y={40} width={20} height={2} fill="#EAF3FF" />
      <rect x={17} y={40} width={14} height={1} fill="#FFFFFF" />

      {/* Front 3D rim */}
      <rect x={12} y={42} width={24} height={1} fill="#9DB6D9" />
      <rect x={14} y={43} width={20} height={1} fill="#7E9AC2" />
    </g>
  );
}

/* S4 layer grid: canonical SD sprites are 48x88; hybrid HD stages (size >= 176) run at 96x176 (2x). */
export const AVATAR_CANVAS_W = 48;
export const AVATAR_CANVAS_H = 88;
export const AVATAR_HD_SCALE = 2;
export const AVATAR_HD_CANVAS_W = AVATAR_CANVAS_W * AVATAR_HD_SCALE;
export const AVATAR_HD_CANVAS_H = AVATAR_CANVAS_H * AVATAR_HD_SCALE;
const DEFAULT_HAIR_HREF = "/avatars/sprites/hair/hair-free-sidepart.png";
/* Feet rest on logical row ~81; the 48-unit Profile pedestal is shifted down to meet them. */
const PEDESTAL_OFFSET_Y = 40;
/* Face centre used for headshot crops on the 5-head heroic reboot grid (48x88 space). */
const FACE_CX = 24;
const FACE_CY = 12;

/**
 * Square viewBox of `size` px that shows `crop` at the largest whole-pixel scale that fits,
 * centred — so sprites always render at integer scale inside any box size.
 */
function fitViewBox(crop: readonly [number, number, number, number], size: number, minScale = 1) {
  const [x, y, w, h] = crop;
  const scale = Math.max(minScale, Math.floor(size / Math.max(w, h)));
  const units = size / scale;
  return `${x - (units - w) / 2} ${y - (units - h) / 2} ${units} ${units}`;
}

/* Every accessory card shows the same head window (3x in an 84px card): face, ear, hair and the full hat brim. */
const ACCESSORY_PREVIEW_CROP: [number, number, number, number] = [12, 0, 28, 28];

type Crop = [number, number, number, number];
/* Compact previews (e.g. the 54px mobile selected-item thumb): 27-unit windows so every slot renders at 2x. */
const COMPACT_PREVIEW_CROPS: Record<"hair" | "outfit" | "shoes" | "accessory", Crop> = {
  hair: [10, 0, 27, 27], // crown + face
  outfit: [10, 32, 27, 27], // garment front
  shoes: [11, 67, 27, 17], // every shoe sprite spans x11-37, rows 67-83
  accessory: [13, 1, 27, 27], // hat incl. brim tip, glasses, band
};

type HairHideRects = NonNullable<AvatarCatalogItem["hairHideRects"]>;

/** Element id that is valid inside url(#...) — useId() may contain characters such as ":" or "«»". */
function useSvgId(prefix: string) {
  return `${prefix}-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
}

/** Clip that keeps the whole canvas except the headwear's hair-hide rects (even-odd holes). */
function HairHideClip({
  id,
  rects,
  scale = 1,
}: {
  id: string;
  rects: HairHideRects;
  scale?: number;
}) {
  const cw = AVATAR_CANVAS_W * scale;
  const ch = AVATAR_CANVAS_H * scale;
  const holes = rects
    .map(
      ([x, y, w, h]) =>
        `M${x * scale} ${y * scale}h${w * scale}v${h * scale}h${-w * scale}Z`,
    )
    .join("");
  return (
    <defs>
      <clipPath id={id}>
        <path clipRule="evenodd" d={`M0 0H${cw}V${ch}H0Z${holes}`} />
      </clipPath>
    </defs>
  );
}

function SpriteLayer({
  href,
  layerName,
  y = 0,
  width = AVATAR_CANVAS_W,
  height = AVATAR_CANVAS_H,
}: {
  href: string;
  layerName: string;
  y?: number;
  width?: number;
  height?: number;
}) {
  return (
    <image
      data-layer={layerName}
      href={href}
      x={0}
      y={y}
      width={width}
      height={height}
      preserveAspectRatio="xMidYMid meet"
      style={{ imageRendering: "pixelated" }}
    />
  );
}

/**
 * The resolved layers in draw order. Body-canvas layers fill `canvas`; hair-canvas layers (and the headwear hair mask)
 * fill the taller hair box. Masked layers (hair, hairline shadow) are hidden where the headwear mask is opaque.
 */
function LayerStack({
  resolved,
  scale,
  prefix = "",
}: {
  resolved: ResolvedAvatarLayers;
  scale: number;
  prefix?: string;
}) {
  const maskId = useSvgId("hair-mask");
  const body = { y: 0, width: AVATAR_CANVAS_W * scale, height: AVATAR_CANVAS_H * scale };
  const hair = {
    y: -HAIR_HEADROOM * scale,
    width: AVATAR_CANVAS_W * scale,
    height: (AVATAR_CANVAS_H + HAIR_HEADROOM) * scale,
  };
  const mask = resolved.hairMask;
  return (
    <>
      {mask && (
        <defs>
          <mask id={maskId} maskUnits="userSpaceOnUse" x={0} {...hair}>
            <rect fill="white" x={0} {...hair} />
            <image
              data-layer={`${prefix}hair-mask`}
              href={mask}
              preserveAspectRatio="none"
              style={{ imageRendering: "pixelated" }}
              x={0}
              {...hair}
            />
          </mask>
        </defs>
      )}
      {resolved.layers.map((layer) => {
        const image = (
          <SpriteLayer
            href={layer.href}
            key={layer.name}
            layerName={prefix + layer.name}
            {...(layer.box === "hair" ? hair : body)}
          />
        );
        return mask && layer.masked ? (
          <g key={layer.name} mask={`url(#${maskId})`}>
            {image}
          </g>
        ) : (
          image
        );
      })}
    </>
  );
}

/** Catalog items a loadout wears (hair colour separately), for resolveAvatarLayers. */
function loadoutLayerInput(
  loadout: Partial<AvatarLoadout> | null | undefined,
  bodyType: AvatarBodyType,
  skinTone: AvatarLayerInput["skinTone"],
  eyes: AvatarLayerInput["eyes"],
): AvatarLayerInput {
  return {
    bodyType,
    skinTone,
    eyes,
    hair: getAvatarItem(parseHairValue(loadout?.hair).styleId),
    hairColor: getHairColor(loadout?.hair),
    outfit: getAvatarItem(loadout?.outfit),
    shoes: getAvatarItem(loadout?.shoes),
    accessory: getAvatarItem(loadout?.accessory),
    specialSet: getAvatarItem(loadout?.specialSet),
  };
}

export default function PixelAvatar({
  loadout,
  size = 64,
  showStage = false,
  headshot = false,
  hairHeadroom = false,
  className,
}: PixelAvatarProps) {
  const bodyType = normalizeAvatarBodyType(loadout?.bodyType);
  const skinTone = isValidAvatarSkinTone(loadout?.skinTone)
    ? loadout.skinTone
    : DEFAULT_AVATAR_LOADOUT.skinTone;
  const eyes = isValidAvatarEyeStyle(loadout?.eyes)
    ? loadout.eyes
    : DEFAULT_AVATAR_LOADOUT.eyes;
  // Full-body renders at size >= 176 (e.g. /loja 352px desktop @ 2x, 176px mobile @ 1x)
  // run on a 96x176 canvas loading each build's dedicated native HD base-body asset.
  // Slots < 176px and headshots stay strictly on 48x88 SD companions.
  const useHd = !headshot && size >= AVATAR_HD_CANVAS_H;
  const canvasScale = useHd ? AVATAR_HD_SCALE : 1;
  const canvasW = AVATAR_CANVAS_W * canvasScale;
  const canvasH = AVATAR_CANVAS_H * canvasScale;
  const tier = !useHd ? "sd" : size >= AVATAR_HD_CANVAS_H * 2 ? "master" : "hd";
  const resolved = resolveAvatarLayers(loadoutLayerInput(loadout, bodyType, skinTone, eyes), tier);

  // Headshot: head + shoulders like the SoT profile pill — 1x for boxes up to 87px (44 units at 44px),
  // centred on the heroic 5-head bust; full body: whole canvas (96x176 for size >= 176, 48x88 for smaller boxes).
  let viewBox: string;
  if (headshot) {
    const scale = Math.max(1, Math.floor(size / 44));
    const units = size / scale;
    // Top row -1 at least: hair crowns reach one row above the body grid.
    const top = Math.min(FACE_CY + 5 - units / 2, -1);
    viewBox = `${FACE_CX - units / 2} ${top} ${units} ${units}`;
  } else {
    viewBox = fitViewBox([0, 0, canvasW, canvasH], size);
  }
  // Stage: same integer scale and width, box grown upwards by the hair headroom.
  let boxHeight = size;
  if (hairHeadroom && !headshot) {
    const scale = Math.max(1, Math.floor(size / canvasH));
    const units = size / scale;
    const extra = HAIR_HEADROOM * canvasScale;
    viewBox = `${(canvasW - units) / 2} ${-extra} ${units} ${units + extra}`;
    boxHeight = size + extra * scale;
  }

  return (
    <svg
      aria-hidden="true"
      className={className}
      height={boxHeight}
      shapeRendering="crispEdges"
      style={{
        display: "block",
        flexShrink: 0,
        imageRendering: "pixelated",
      }}
      viewBox={viewBox}
      width={size}
    >
      {!headshot && showStage && (
        <g
          transform={`translate(0 ${PEDESTAL_OFFSET_Y * canvasScale}) scale(${canvasScale})`}
        >
          <StagePedestal48 />
        </g>
      )}

      {/* Layer order, masks and art family come from resolveAvatarLayers (generated manifests). */}
      <LayerStack resolved={resolved} scale={canvasScale} />
    </svg>
  );
}

/**
 * Catalog "worn" preview: the build's default base (skin + expression) wearing `wear`, cropped to an SD window and
 * drawn through the same resolver and layer stack as the stage, so previews share the stage's geometry and art.
 * When the crop would render at 2x or more, the HD tier is shown at the next integer scale down instead.
 */
function AvatarWornPreview({
  wear,
  sdCrop,
  bodyType,
  size,
  className,
}: {
  wear: Partial<AvatarLayerInput>;
  sdCrop: Crop;
  bodyType: AvatarBodyType;
  size: number;
  className?: string;
}) {
  // Densest tier whose crop still fits the box at 1x or more: master (4 px per SD unit), HD (2) or SD (1).
  const fit = Math.floor(size / Math.max(sdCrop[2], sdCrop[3]));
  const tier = fit >= 4 ? "master" : fit >= 2 ? "hd" : "sd";
  const k = tier === "master" ? 2 * AVATAR_HD_SCALE : tier === "hd" ? AVATAR_HD_SCALE : 1;
  const crop = sdCrop.map((v) => v * k) as Crop;
  const scale = Math.max(1, Math.floor(size / Math.max(crop[2], crop[3])));
  const resolved = resolveAvatarLayers(
    { bodyType, skinTone: DEFAULT_AVATAR_LOADOUT.skinTone, eyes: DEFAULT_AVATAR_LOADOUT.eyes, ...wear },
    tier,
  );
  return (
    <svg
      aria-hidden="true"
      className={className}
      height={crop[3] * scale}
      shapeRendering="crispEdges"
      style={{ display: "block", flexShrink: 0, imageRendering: "pixelated" }}
      viewBox={crop.join(" ")}
      width={crop[2] * scale}
    >
      <LayerStack prefix="preview-" resolved={resolved} scale={k} />
    </svg>
  );
}

/* Worn-preview windows (SD units). Head windows start 7 rows above the body grid so the tallest crests/afros
   (HD row -14) are not cut. */
const HEAD_PREVIEW_CROP: Crop = [8, -7, 32, 32];
const HEAD_PREVIEW_CROP_COMPACT: Crop = [10, -7, 27, 27];
/* Headwear cards: cap, brim tip and face in 21 units, so an 84 px card shows the master art 1:1. */
const HEADWEAR_PREVIEW_CROP: Crop = [16, 0, 21, 21];
const WORN_PREVIEW_CROPS: Record<"outfit" | "shoes", Crop> = {
  outfit: [4, 17, 40, 42],
  shoes: [9, 68, 31, 16],
};
const WORN_PREVIEW_CROPS_COMPACT: Record<"outfit" | "shoes", Crop> = {
  outfit: [10, 18, 27, 27],
  shoes: [11, 66, 27, 17],
};

/** A build's bare head (default skin + expression) wearing a hair style, or none (bald). */
export function AvatarHeadPreview({
  item,
  bodyType = "snatched",
  size = 56,
  className,
  compact = false,
  hairColor = null,
}: {
  item: AvatarCatalogItem | null;
  bodyType?: AvatarBodyType;
  size?: number;
  className?: string;
  compact?: boolean;
  hairColor?: AvatarHairColor | null;
}) {
  return (
    <AvatarWornPreview
      bodyType={bodyType}
      className={className}
      sdCrop={compact ? HEAD_PREVIEW_CROP_COMPACT : HEAD_PREVIEW_CROP}
      size={size}
      wear={{ hair: item, hairColor }}
    />
  );
}

export function AvatarItemPreview({
  itemId,
  bodyType = "snatched",
  size = 56,
  className,
  useThumb = false,
  compact = false,
  hairColor = null,
}: AvatarItemPreviewProps) {
  const hairClipId = useSvgId("preview-hair-hide");
  const item = getAvatarItem(itemId);
  if (!item) return null;

  if (item.hairHeadroom) {
    return (
      <AvatarHeadPreview
        bodyType={bodyType}
        className={className}
        compact={compact}
        hairColor={hairColor}
        item={item}
        size={size}
      />
    );
  }

  // Wearables with refined art for this build are previewed worn, through the stage's resolver.
  if (isWearableItem(item) && hasRefinedWearable(item, bodyType) && !(useThumb && item.thumbUrl)) {
    const crop =
      item.slot === "accessory"
        ? compact ? HEAD_PREVIEW_CROP_COMPACT : HEADWEAR_PREVIEW_CROP
        : (compact ? WORN_PREVIEW_CROPS_COMPACT : WORN_PREVIEW_CROPS)[item.slot as "outfit" | "shoes"];
    return (
      <AvatarWornPreview
        bodyType={bodyType}
        className={className}
        sdCrop={crop}
        size={size}
        wear={{ [item.slot]: item }}
      />
    );
  }

  // Dedicated card art is authored at its display size: render 1:1 (natural size).
  if (useThumb && item.thumbUrl) {
    return (
      <img
        alt=""
        aria-hidden="true"
        className={className}
        draggable={false}
        src={item.thumbUrl}
        style={{ display: "block", flexShrink: 0, imageRendering: "pixelated" }}
      />
    );
  }

  // Modular bundles render a crisp integer-scaled full-body avatar wearing all bundle pieces.
  if (item.bundleItemIds && item.bundleItemIds.length > 0) {
    const bundleLoadout: AvatarLoadout = {
      ...DEFAULT_AVATAR_LOADOUT,
      bodyType,
    };
    for (const pieceId of item.bundleItemIds) {
      const piece = getAvatarItem(pieceId);
      if (piece && !piece.comingSoon) {
        bundleLoadout[piece.slot] = piece.id;
      }
    }
    return (
      <PixelAvatar
        className={className}
        loadout={bundleLoadout}
        showStage={false}
        size={compact ? 54 : Math.max(88, size)}
      />
    );
  }

  // Tight crop viewBoxes per slot so each catalog card showcases the item clearly
  // (48x88 logical grid); compact boxes use 27-unit windows so the art stays at 2x.
  let crop: Crop = [0, 0, AVATAR_CANVAS_W, AVATAR_CANVAS_H];
  if (compact && item.slot !== "specialSet") {
    crop = COMPACT_PREVIEW_CROPS[item.slot];
  } else if (item.slot === "hair") {
    crop = [8, 0, 32, 32]; // head crop: style read on the face, 2x in cards
  } else if (item.slot === "outfit") {
    crop = [3, 30, 42, 46];
  } else if (item.slot === "shoes") {
    crop = [10, 70, 29, 12];
  } else if (item.slot === "accessory") {
    crop = ACCESSORY_PREVIEW_CROP;
  }
  // Largest whole-pixel scale that fits `size`, so sprite pixels stay square and even.
  const scale = Math.max(1, Math.floor(size / Math.max(crop[2], crop[3])));

  const primaryHref =
    item.slot === "outfit" && item.isBodyVariant
      ? getOutfitSpriteUrl(item.spriteId ?? item.id, bodyType)
      : item.imageUrl;

  // Accessories are previewed worn on the default head + hair, in the stage draw order:
  // glasses under the hair, headwear over it (with the same hair clip as on the stage).
  const isAccessory = item.slot === "accessory";
  const isFaceAccessory = isAccessory && item.accessoryLayer === "face";
  const hairHideRects =
    isAccessory && !isFaceAccessory ? item.hairHideRects : undefined;
  const mainLayer = primaryHref && (
    <SpriteLayer href={primaryHref} layerName="preview-main" />
  );

  return (
    <svg
      aria-hidden="true"
      className={className}
      height={crop[3] * scale}
      shapeRendering="crispEdges"
      style={{ display: "block", flexShrink: 0, imageRendering: "pixelated" }}
      viewBox={crop.join(" ")}
      width={crop[2] * scale}
    >
      {item.backImageUrl && (
        <SpriteLayer href={item.backImageUrl} layerName="preview-back" />
      )}
      {/* Hair and accessories read better on a head: the active build's bare base + default skin/expression. */}
      {(item.slot === "hair" || item.slot === "accessory") && (
        <>
          <SpriteLayer
            href={getBaseBodySpriteUrl(bodyType, DEFAULT_AVATAR_LOADOUT.skinTone)}
            layerName="preview-head"
          />
          <SpriteLayer
            href={getExpressionSpriteUrl(
              DEFAULT_AVATAR_LOADOUT.eyes,
              bodyType,
              DEFAULT_AVATAR_LOADOUT.skinTone,
            )}
            layerName="preview-expression"
          />
        </>
      )}
      {isFaceAccessory && mainLayer}
      {hairHideRects?.length ? (
        <HairHideClip id={hairClipId} rects={hairHideRects} />
      ) : null}
      {isAccessory && (
        <g clipPath={hairHideRects?.length ? `url(#${hairClipId})` : undefined}>
          <SpriteLayer
            href={DEFAULT_HAIR_HREF}
            layerName="preview-hair"
          />
        </g>
      )}
      {!isFaceAccessory && mainLayer}
    </svg>
  );
}

import { useId, type ReactNode } from "react";
import {
  DEFAULT_AVATAR_LOADOUT,
  getAvatarItem,
  getBaseBodySpriteUrl,
  getBaseHeadSpriteUrl,
  getEyesSpriteUrl,
  getOutfitSpriteUrl,
  isValidAvatarBodyType,
  isValidAvatarEyeStyle,
  isValidAvatarSkinTone,
  type AvatarBodyType,
  type AvatarCatalogItem,
  type AvatarLoadout,
} from "../content/avatars/catalog";

const INK = "#142442";

export interface PixelAvatarProps {
  loadout?: Partial<AvatarLoadout> | null;
  size?: number;
  showStage?: boolean;
  headshot?: boolean;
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

/* ==========================================================================
   Coming-Soon Teaser Icons for Special Sets (Wizard & Astronaut)
   ========================================================================== */
function SpecialSetTeaserSvg({ itemId }: { itemId: string }): ReactNode {
  if (itemId === "special-wizard") {
    return (
      <g>
        <rect x={20} y={7} width={8} height={4} fill={INK} />
        <rect x={17} y={11} width={14} height={6} fill={INK} />
        <rect x={14} y={17} width={20} height={6} fill={INK} />
        <rect x={9} y={23} width={30} height={5} fill={INK} />
        <rect x={21} y={9} width={6} height={4} fill="#1D63ED" />
        <rect x={19} y={13} width={10} height={6} fill="#1D63ED" />
        <rect x={16} y={19} width={16} height={4} fill="#2F74FF" />
        <rect x={11} y={24} width={26} height={3} fill="#1D63ED" />
        <rect x={16} y={21} width={16} height={2} fill="#FFD43B" />
        <rect x={23} y={14} width={2} height={2} fill="#FFD43B" />
        <rect x={19} y={18} width={2} height={2} fill="#FFF5B8" />
        {/* Cloak */}
        <rect x={13} y={29} width={22} height={13} fill={INK} />
        <rect x={15} y={30} width={18} height={11} fill="#123F9E" />
        <rect x={18} y={31} width={12} height={9} fill="#1D63ED" />
        <rect x={22} y={31} width={4} height={2} fill="#FFD43B" />
      </g>
    );
  }
  return (
    <g>
      {/* Astronaut helmet + suit teaser */}
      <rect x={13} y={8} width={22} height={19} fill={INK} />
      <rect x={15} y={10} width={18} height={15} fill="#FFFFFF" />
      <rect x={17} y={13} width={14} height={9} fill={INK} />
      <rect x={18} y={14} width={12} height={7} fill="#14B8E6" />
      <rect x={19} y={15} width={4} height={2} fill="#E6F3FF" />
      <rect x={14} y={28} width={20} height={14} fill={INK} />
      <rect x={16} y={29} width={16} height={12} fill="#FFFFFF" />
      <rect x={20} y={32} width={8} height={5} fill="#1D63ED" />
      <rect x={21} y={33} width={2} height={2} fill="#FFD43B" />
      <rect x={25} y={33} width={2} height={2} fill="#16B97A" />
    </g>
  );
}

/* S4 layer grid: every sprite is a 48x88 logical canvas (the SoT avatar at 1/4). */
export const AVATAR_CANVAS_W = 48;
export const AVATAR_CANVAS_H = 88;
const DEFAULT_HAIR_HREF = "/avatars/sprites/hair/hair-free-sidepart.png";
/* Feet rest on logical row ~81; the 48-unit Profile pedestal is shifted down to meet them. */
const PEDESTAL_OFFSET_Y = 40;
/* Face centre used for headshot crops. */
const FACE_CX = 24;
const FACE_CY = 17;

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

/** Hair sprite pre-cut and re-contoured for wear under a crown-covering hat (hair/<id>--under-hat.png). */
function underHatHref(href: string) {
  return href.replace(/\.png$/, "--under-hat.png");
}

type HairHideRects = NonNullable<AvatarCatalogItem["hairHideRects"]>;

/** Element id that is valid inside url(#...) — useId() may contain characters such as ":" or "«»". */
function useSvgId(prefix: string) {
  return `${prefix}-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
}

/** Clip that keeps the whole canvas except the headwear's hair-hide rects (even-odd holes). */
function HairHideClip({ id, rects }: { id: string; rects: HairHideRects }) {
  const holes = rects.map(([x, y, w, h]) => `M${x} ${y}h${w}v${h}h${-w}Z`).join("");
  return (
    <defs>
      <clipPath id={id}>
        <path
          clipRule="evenodd"
          d={`M0 0H${AVATAR_CANVAS_W}V${AVATAR_CANVAS_H}H0Z${holes}`}
        />
      </clipPath>
    </defs>
  );
}

function SpriteLayer({
  href,
  layerName,
}: {
  href: string;
  layerName: string;
}) {
  return (
    <image
      data-layer={layerName}
      href={href}
      x={0}
      y={0}
      width={AVATAR_CANVAS_W}
      height={AVATAR_CANVAS_H}
      preserveAspectRatio="xMidYMid meet"
      style={{ imageRendering: "pixelated" }}
    />
  );
}

export default function PixelAvatar({
  loadout,
  size = 64,
  showStage = false,
  headshot = false,
  className,
}: PixelAvatarProps) {
  const bodyType = isValidAvatarBodyType(loadout?.bodyType)
    ? loadout.bodyType
    : DEFAULT_AVATAR_LOADOUT.bodyType;
  const skinTone = isValidAvatarSkinTone(loadout?.skinTone)
    ? loadout.skinTone
    : DEFAULT_AVATAR_LOADOUT.skinTone;
  const eyes = isValidAvatarEyeStyle(loadout?.eyes)
    ? loadout.eyes
    : DEFAULT_AVATAR_LOADOUT.eyes;

  const hairItem = getAvatarItem(loadout?.hair);
  const outfitItem = getAvatarItem(loadout?.outfit);
  const shoesItem = getAvatarItem(loadout?.shoes);
  const accessoryItem = getAvatarItem(loadout?.accessory);

  const isFaceAccessory = accessoryItem?.accessoryLayer === "face";
  const isHeadwearAccessory =
    accessoryItem && accessoryItem.accessoryLayer !== "face";

  // Headwear that covers the crown clips the hair under it (both hair layers).
  const hairClipId = useSvgId("hair-hide");
  const hairHideRects = isHeadwearAccessory
    ? accessoryItem?.hairHideRects
    : undefined;
  const hairClip = hairHideRects?.length ? `url(#${hairClipId})` : undefined;
  const clipHair = (node: ReactNode) =>
    hairClip ? <g clipPath={hairClip}>{node}</g> : node;
  // Under such a hat the hair uses its pre-cut, re-contoured sprite (no outline-less cut edges).
  const hairHref = (href: string) => (hairClip ? underHatHref(href) : href);

  const outfitHref =
    outfitItem && outfitItem.assetType === "image"
      ? outfitItem.isBodyVariant
        ? getOutfitSpriteUrl(outfitItem.spriteId ?? outfitItem.id, bodyType)
        : outfitItem.imageUrl
      : undefined;

  // Headshot: head + shoulders like the SoT profile pill — 1x for boxes up to 87px (44 units at 44px),
  // centred slightly below the face but never starting below row 0, so hats and spikes stay in frame;
  // full body: whole canvas.
  let viewBox: string;
  if (headshot) {
    const scale = Math.max(1, Math.floor(size / 44));
    const units = size / scale;
    const top = Math.min(FACE_CY + 5 - units / 2, 0);
    viewBox = `${FACE_CX - units / 2} ${top} ${units} ${units}`;
  } else {
    viewBox = fitViewBox([0, 0, AVATAR_CANVAS_W, AVATAR_CANVAS_H], size);
  }

  return (
    <svg
      aria-hidden="true"
      className={className}
      height={size}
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
        <g transform={`translate(0 ${PEDESTAL_OFFSET_Y})`}>
          <StagePedestal48 />
        </g>
      )}

      {hairClip && hairHideRects && (
        <HairHideClip id={hairClipId} rects={hairHideRects} />
      )}

      {/* 1. Back hair behind body & shoulders */}
      {hairItem?.backImageUrl &&
        clipHair(
          <SpriteLayer
            href={hairHref(hairItem.backImageUrl)}
            layerName="hair-back"
          />,
        )}

      {/* 2. Base body (legs + torso + arms) */}
      <SpriteLayer
        href={getBaseBodySpriteUrl(bodyType, skinTone)}
        layerName="base-body"
      />

      {/* 3. Footwear */}
      {shoesItem?.imageUrl && (
        <SpriteLayer href={shoesItem.imageUrl} layerName="shoes" />
      )}

      {/* 4. Outfit (matched to active bodyType) */}
      {outfitHref && <SpriteLayer href={outfitHref} layerName="outfit" />}

      {/* 5. Head + nose (drawn over collar/outerwear; feminine facial proportions for feminine body types) */}
      <SpriteLayer
        href={getBaseHeadSpriteUrl(skinTone, bodyType)}
        layerName="base-head"
      />

      {/* 6. Eyes (feminine arches & lashes for feminine body types) */}
      <SpriteLayer
        href={getEyesSpriteUrl(eyes, bodyType)}
        layerName="eyes"
      />

      {/* 7. Face accessories (glasses, sunglasses, headband) */}
      {isFaceAccessory && accessoryItem?.imageUrl && (
        <SpriteLayer
          href={accessoryItem.imageUrl}
          layerName="face-accessory"
        />
      )}

      {/* 8. Front hair (clipped under crown-covering headwear) */}
      {hairItem?.imageUrl &&
        clipHair(
          <SpriteLayer
            href={hairHref(hairItem.imageUrl)}
            layerName="hair-front"
          />,
        )}

      {/* 9. Headwear accessories (caps, flat-caps) */}
      {isHeadwearAccessory && accessoryItem?.imageUrl && (
        <SpriteLayer href={accessoryItem.imageUrl} layerName="headwear" />
      )}
    </svg>
  );
}

export function AvatarItemPreview({
  itemId,
  bodyType = "medium-m",
  size = 56,
  className,
  useThumb = false,
  compact = false,
}: AvatarItemPreviewProps) {
  const hairClipId = useSvgId("preview-hair-hide");
  const item = getAvatarItem(itemId);
  if (!item) return null;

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

  if (item.assetType === "svg") {
    // 48-unit pixel teaser: snap to a whole multiple of 48.
    const svgSize = 48 * Math.max(1, Math.floor(size / 48));
    return (
      <svg
        aria-hidden="true"
        className={className}
        height={svgSize}
        shapeRendering="crispEdges"
        style={{ display: "block", flexShrink: 0, imageRendering: "pixelated" }}
        viewBox="0 0 48 48"
        width={svgSize}
      >
        <SpecialSetTeaserSvg itemId={item.id} />
      </svg>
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
      {/* Hair and accessories read better on a head: match active body sex + default skin/eyes underneath. */}
      {(item.slot === "hair" || item.slot === "accessory") && (
        <>
          <SpriteLayer
            href={getBaseHeadSpriteUrl(DEFAULT_AVATAR_LOADOUT.skinTone, bodyType)}
            layerName="preview-head"
          />
          <SpriteLayer
            href={getEyesSpriteUrl(DEFAULT_AVATAR_LOADOUT.eyes, bodyType)}
            layerName="preview-eyes"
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
            href={hairHideRects?.length ? underHatHref(DEFAULT_HAIR_HREF) : DEFAULT_HAIR_HREF}
            layerName="preview-hair"
          />
        </g>
      )}
      {!isFaceAccessory && mainLayer}
    </svg>
  );
}

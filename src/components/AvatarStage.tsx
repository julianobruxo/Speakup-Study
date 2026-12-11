import { useSyncExternalStore } from "react";
import {
  AVATAR_RARITY_LABELS,
  getAvatarItemRarity,
  getHairColor,
  type AvatarCatalogItem,
  type AvatarLoadout,
} from "../content/avatars/catalog";
import PixelAvatar, { AvatarItemPreview } from "./PixelAvatar";
import SpinningCoin from "./SpinningCoin";

export interface AvatarStageProps {
  loadout: AvatarLoadout;
  selectedItem: AvatarCatalogItem | null;
  effectivePrice?: number;
  isOwned: boolean;
  isEquipped: boolean;
  isFree: boolean;
  canAfford: boolean;
  busy?: boolean;
  onPrimaryAction: (item: AvatarCatalogItem) => void;
  onEmptyAction?: () => void;
  onClearPreview: () => void;
  /** The wallet is still on its first read: keep the stage box, hide the placeholder avatar. */
  pending?: boolean;
}

/* SoT stage sparkles, positioned in the 345x445 arena (SoT px, rendered 1:1). */
const SPARKLES = [
  { src: "/ui/shop/sparkle-a.png", left: 261, top: 228 },
  { src: "/ui/shop/sparkle-b.png", left: 71, top: 224 },
  { src: "/ui/shop/sparkle-c.png", left: 28, top: 266 },
  { src: "/ui/shop/sparkle-d.png", left: 299, top: 275 },
] as const;

/* S4 sprites are 48x88 logical px (the SoT avatar at 1/4); the stage box is 88*4 = 352px, so the
   art renders at an integer 4x with its origin on the SoT avatar position. */
const AVATAR_STAGE_BOX = 88 * 4;
/* shop.css compact breakpoint: the stage box shrinks to 176px (HD x1). The avatar gets its real box size so the
   sprite tier matches the screen pixels (the refined 192px master is only drawn 1:1 on the 352px stage). */
const COMPACT_STAGE_QUERY = "(max-width: 900px)";

function subscribeCompactStage(onChange: () => void): () => void {
  const query = window.matchMedia?.(COMPACT_STAGE_QUERY);
  query?.addEventListener("change", onChange);
  return () => query?.removeEventListener("change", onChange);
}

function isCompactStage(): boolean {
  return window.matchMedia?.(COMPACT_STAGE_QUERY).matches ?? false;
}

export default function AvatarStage({
  loadout,
  selectedItem,
  effectivePrice,
  isOwned,
  isEquipped,
  isFree,
  canAfford,
  busy = false,
  onPrimaryAction,
  onEmptyAction,
  onClearPreview,
  pending = false,
}: AvatarStageProps) {
  const compactStage = useSyncExternalStore(subscribeCompactStage, isCompactStage, () => false);
  const displayPrice = effectivePrice ?? selectedItem?.price ?? 0;
  const rarity = selectedItem ? getAvatarItemRarity(selectedItem) : "common";
  const isComingSoon = Boolean(selectedItem?.comingSoon);
  // Locked items never change the stage, so they show info but are not a "preview".
  const showInfoCard = Boolean(selectedItem) && !isEquipped;
  const isPreviewing = showInfoCard && !isComingSoon;
  const hasWearableArt = Boolean(
    selectedItem &&
      (selectedItem.assetType === "svg" ||
        selectedItem.imageUrl ||
        selectedItem.spriteId ||
        (selectedItem.bundleItemIds && selectedItem.bundleItemIds.length > 0)),
  );

  let statusClass = "shop-stage__item-status--price";
  if (isComingSoon) statusClass = "shop-stage__item-status--soon";
  else if (isEquipped) statusClass = "shop-stage__item-status--equipped";
  else if (isFree) statusClass = "shop-stage__item-status--free";
  else if (isOwned) statusClass = "shop-stage__item-status--owned";

  const ctaClassNames = [
    "shop-stage__cta-btn",
    isEquipped ? "is-equipped" : "",
    isComingSoon ? "is-coming-soon" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <aside aria-label="Palco de pré-visualização" className="shop-stage">
      <header className="shop-stage__header">
        <span className="shop-stage__kicker">Loja</span>
        <h1 className="shop-stage__title">Loja de Avatares</h1>
        <p className="shop-stage__subtitle">
          Personalize seu avatar com novos itens!
        </p>
      </header>

      {selectedItem && showInfoCard && (
        <div className="shop-stage__selected-card">
          {hasWearableArt && (
            <div className="shop-stage__thumb">
              <AvatarItemPreview
                bodyType={loadout.bodyType}
                compact
                hairColor={selectedItem.slot === "hair" ? getHairColor(loadout.hair) : null}
                itemId={selectedItem.id}
                size={54}
              />
            </div>
          )}

          <div className="shop-stage__meta">
            <strong className="shop-stage__item-name">
              {selectedItem.name}
            </strong>
            <div className="shop-stage__item-row">
              <span className={`rarity-badge rarity-badge--${rarity}`}>
                {AVATAR_RARITY_LABELS[rarity]}
              </span>

              <span className={`shop-stage__item-status ${statusClass}`}>
                {isComingSoon ? (
                  <span>{selectedItem.lockLabel ?? "Em breve"}</span>
                ) : isFree ? (
                  <span>Grátis</span>
                ) : isOwned ? (
                  <span>Adquirido</span>
                ) : (
                  <>
                    <SpinningCoin animated={false} size={16} />
                    <span>{displayPrice} Moedas</span>
                  </>
                )}
              </span>
            </div>
          </div>
        </div>
      )}

      <div className="shop-stage__arena">
        <img
          alt=""
          aria-hidden="true"
          className="shop-stage__pedestal shop-stage__pedestal--sot pixel-ui-icon"
          draggable={false}
          src="/ui/shop/pedestal.png"
        />
        {/* Compact layouts (<=900px): existing 112x52 pedestal at 2x. */}
        <img
          alt=""
          aria-hidden="true"
          className="shop-stage__pedestal shop-stage__pedestal--compact pixel-ui-icon"
          draggable={false}
          height={104}
          src="/ui/pixel/pedestal.png"
          width={224}
        />
        <div className="shop-stage__avatar-clip">
          <PixelAvatar
            className={`shop-stage__avatar${pending ? " pixel-avatar--pending" : ""}`}
            hairHeadroom
            loadout={loadout}
            showStage={false}
            size={compactStage ? AVATAR_STAGE_BOX / 2 : AVATAR_STAGE_BOX}
          />
        </div>
        {SPARKLES.map((sparkle, index) => (
          <img
            alt=""
            aria-hidden="true"
            className="shop-stage__sparkle pixel-ui-icon"
            draggable={false}
            key={sparkle.src}
            src={sparkle.src}
            style={{
              left: sparkle.left,
              top: sparkle.top,
              animationDelay: `${index * 0.65}s`,
            }}
          />
        ))}
      </div>

      <div className="shop-stage__ribbon">
        <span className="shop-stage__ribbon-label">SEU AVATAR</span>
      </div>

      <div className="shop-stage__actions">
        {selectedItem ? (
          <button
            className={ctaClassNames}
            data-affordable={canAfford ? "true" : "false"}
            disabled={busy || isComingSoon}
            onClick={() => onPrimaryAction(selectedItem)}
            type="button"
          >
            {isComingSoon ? (
              <span>{selectedItem.lockLabel ?? "Em breve"}</span>
            ) : isEquipped ? (
              <span>Remover</span>
            ) : isOwned || isFree ? (
              <span>Equipar</span>
            ) : (
              <>
                <SpinningCoin animated={false} size={16} />
                <span>Comprar · {displayPrice}</span>
              </>
            )}
          </button>
        ) : (
          <button
            aria-describedby="shop-stage-cta-hint"
            className="shop-stage__cta-btn"
            disabled={busy}
            onClick={onEmptyAction}
            type="button"
          >
            <span>Equipar</span>
          </button>
        )}
        <span className="shop-stage__sr-hint" id="shop-stage-cta-hint">
          Selecione um item do catálogo para pré-visualizar e equipar.
        </span>

        {isPreviewing && (
          <button
            className="shop-stage__reset-btn"
            disabled={busy}
            onClick={onClearPreview}
            type="button"
          >
            Voltar ao equipado
          </button>
        )}
      </div>
    </aside>
  );
}

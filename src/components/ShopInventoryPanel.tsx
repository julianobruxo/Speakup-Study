import {
  AVATAR_BUILD_OPTIONS,
  AVATAR_CATALOG,
  AVATAR_EYE_STYLES,
  AVATAR_HAIR_COLORS,
  AVATAR_RARITY_LABELS,
  AVATAR_SEX_OPTIONS,
  AVATAR_SKIN_TONES,
  AVATAR_SLOT_LABELS,
  getAvatarItem,
  getAvatarItemRarity,
  getBodyTypeBuild,
  getBodyTypeSex,
  getBundlePricing,
  getEquippedItemId,
  getHairColor,
  formatHairValue,
  isFreeStarterCatalogItem,
  parseHairValue,
  resolveAvatarBodyType,
  type AvatarBaseField,
  type AvatarBodyType,
  type AvatarCatalogItem,
  type AvatarEyeStyle,
  type AvatarSkinTone,
  type AvatarSlot,
} from "../content/avatars/catalog";
import {
  STARTER_MISSIONS,
  type AvatarWalletRecord,
} from "../services/progress/avatarWallet";
import { AvatarHeadPreview, AvatarItemPreview } from "./PixelAvatar";
import SpinningCoin from "./SpinningCoin";

export type ShopTab = "base" | AvatarSlot;
export type ShopFilter = "all" | "available" | "owned" | "equipped";

export interface ShopInventoryPanelProps {
  activeTab: ShopTab;
  activeFilter: ShopFilter;
  wallet: AvatarWalletRecord;
  selectedItemId: string | null;
  busy?: boolean;
  remainingMissionCoins: number;
  missionsOpen?: boolean;
  onTabChange: (tab: ShopTab) => void;
  onFilterChange: (filter: ShopFilter) => void;
  onSelectItem: (itemId: string) => void;
  onQuickEquipStarter: (item: AvatarCatalogItem) => void;
  onBaseUpdate: (
    field: AvatarBaseField,
    value: AvatarBodyType | AvatarSkinTone | AvatarEyeStyle,
  ) => void;
  /** Remove the hair (bald base). */
  /** Wear a hair value ("<styleId>:<colour>") or go bald (null). */
  onHairChange: (value: string | null) => void;
  onOpenMissions: () => void;
  onCloseMissions?: () => void;
  onNavigateProfile?: () => void;
}

const SHOP_TABS: readonly { id: ShopTab; label: string; iconSrc: string }[] = [
  { id: "base", label: "Base", iconSrc: "/ui/shop/tab-base.png" },
  {
    id: "hair",
    label: AVATAR_SLOT_LABELS.hair,
    iconSrc: "/ui/shop/tab-hair.png",
  },
  {
    id: "outfit",
    label: AVATAR_SLOT_LABELS.outfit,
    iconSrc: "/ui/shop/tab-outfit.png",
  },
  {
    id: "shoes",
    label: AVATAR_SLOT_LABELS.shoes,
    iconSrc: "/ui/shop/tab-shoes.png",
  },
  {
    id: "accessory",
    label: AVATAR_SLOT_LABELS.accessory,
    iconSrc: "/ui/shop/tab-accessory.png",
  },
  {
    id: "specialSet",
    label: AVATAR_SLOT_LABELS.specialSet,
    iconSrc: "/ui/shop/tab-special.png",
  },
];

const SHOP_FILTERS: readonly { id: ShopFilter; label: string }[] = [
  { id: "all", label: "Todos" },
  { id: "available", label: "Disponíveis" },
  { id: "owned", label: "Adquiridos" },
  { id: "equipped", label: "Equipados" },
];

const FREE_STARTER_HAIRS = AVATAR_CATALOG.filter(
  (item) => item.slot === "hair" && isFreeStarterCatalogItem(item),
);

const FREE_STARTER_OUTFITS = AVATAR_CATALOG.filter(
  (item) =>
    item.slot === "outfit" && isFreeStarterCatalogItem(item) && !item.legacy,
);

/** Superseded (legacy) items stay listed only for players who bought or wear them;
 *  base-only free items live in the Base tab. Ownership itself is never touched. */
function isListedInGrid(
  item: AvatarCatalogItem,
  wallet: AvatarWalletRecord,
): boolean {
  if (item.retired) return false;
  const worn = getEquippedItemId(wallet.equipped, item.slot) === item.id;
  if (item.baseOnly) return worn;
  if (!item.legacy) return true;
  return wallet.ownedItemIds.includes(item.id) || worn;
}

/** Six free colour swatches for the worn hair style (disabled while bald). */
function HairColorPicker({
  wallet,
  busy,
  onHairChange,
}: {
  wallet: AvatarWalletRecord;
  busy: boolean;
  onHairChange: (value: string | null) => void;
}) {
  const styleId = parseHairValue(wallet.equipped.hair).styleId;
  const current = getHairColor(wallet.equipped.hair);
  return (
    <div className="shop-base-group shop-base-group--row shop-hair-colors">
      <div className="shop-base-group__head">
        <h3>Cor do cabelo</h3>
      </div>
      <div className="shop-base-options">
        {AVATAR_HAIR_COLORS.map((opt) => {
          const active = Boolean(styleId) && current === opt.id;
          return (
            <button
              aria-pressed={active}
              className={`shop-base-pill ${active ? "is-active" : ""}`}
              disabled={busy || !styleId}
              key={opt.id}
              onClick={() => styleId && onHairChange(formatHairValue(styleId, opt.id))}
              type="button"
            >
              <span
                aria-hidden="true"
                className="shop-skin-swatch"
                style={{ backgroundColor: opt.swatch }}
              />
              <span>{opt.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function getItemOwnershipState(
  item: AvatarCatalogItem,
  wallet: AvatarWalletRecord,
) {
  const bundlePricing = getBundlePricing(item, wallet.ownedItemIds);
  if (bundlePricing) {
    const isEquipped =
      bundlePricing.itemIds.length > 0 &&
      bundlePricing.itemIds.every((pieceId) => {
        const piece = getAvatarItem(pieceId);
        return Boolean(piece && getEquippedItemId(wallet.equipped, piece.slot) === piece.id);
      });
    return {
      isFree: false,
      isOwned: bundlePricing.isFullyOwned,
      isEquipped,
      displayPrice: bundlePricing.effectivePrice,
    };
  }
  const isFree = isFreeStarterCatalogItem(item);
  const isOwned = isFree || wallet.ownedItemIds.includes(item.id);
  const isEquipped = getEquippedItemId(wallet.equipped, item.slot) === item.id;
  return {
    isFree,
    isOwned,
    isEquipped,
    displayPrice: item.price,
  };
}

function matchesFilter(
  item: AvatarCatalogItem,
  filter: ShopFilter,
  wallet: AvatarWalletRecord,
): boolean {
  const { isFree, isOwned, isEquipped } = getItemOwnershipState(item, wallet);

  if (filter === "available") {
    return !isFree && !isOwned && !item.comingSoon;
  }
  if (filter === "owned") {
    return isOwned;
  }
  if (filter === "equipped") {
    return isEquipped;
  }
  return true;
}

export function ShopInventoryPanel({
  activeTab,
  activeFilter,
  wallet,
  selectedItemId,
  busy = false,
  remainingMissionCoins,
  missionsOpen = false,
  onTabChange,
  onFilterChange,
  onSelectItem,
  onQuickEquipStarter,
  onBaseUpdate,
  onHairChange,
  onOpenMissions,
  onCloseMissions,
  onNavigateProfile,
}: ShopInventoryPanelProps) {
  const tabItems =
    activeTab === "base"
      ? []
      : AVATAR_CATALOG.filter(
          (item) => item.slot === activeTab && isListedInGrid(item, wallet),
        );

  const visibleItems = tabItems.filter((item) =>
    matchesFilter(item, activeFilter, wallet),
  );

  return (
    <section
      aria-label="Catálogo e inventário da loja"
      className="shop-console"
    >
      <div
        aria-label="Categorias do catálogo"
        className="shop-tabs"
        role="tablist"
      >
        {SHOP_TABS.map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              aria-selected={active}
              className={`shop-tab ${active ? "is-active" : ""}`}
              key={tab.id}
              onClick={() => onTabChange(tab.id)}
              role="tab"
              type="button"
            >
              <img
                alt=""
                aria-hidden="true"
                className="shop-tab__icon pixel-ui-icon"
                draggable={false}
                src={tab.iconSrc}
              />
              <span className="shop-tab__label">{tab.label}</span>
            </button>
          );
        })}
      </div>

      <div className="shop-console__well">
        <div className="shop-toolbar">
          {activeTab === "base" ? (
            <div className="shop-base-banner">
              <span className="shop-base-banner__pill">Grátis</span>
              <span>Personalização gratuita do avatar</span>
            </div>
          ) : (
            <div
              aria-label="Filtrar itens da categoria"
              className="shop-filters"
              role="group"
            >
              {SHOP_FILTERS.map((filter) => {
                const active = activeFilter === filter.id;
                return (
                  <button
                    aria-pressed={active}
                    className={`shop-filter-pill ${active ? "is-active" : ""}`}
                    key={filter.id}
                    onClick={() => onFilterChange(filter.id)}
                    type="button"
                  >
                    {filter.label}
                  </button>
                );
              })}
            </div>
          )}

          <button
            aria-expanded={missionsOpen}
            className={`shop-missions-btn ${missionsOpen ? "is-open" : ""} ${
              remainingMissionCoins === 0 ? "is-complete" : ""
            }`}
            onClick={
              missionsOpen && onCloseMissions
                ? onCloseMissions
                : onOpenMissions
            }
            type="button"
          >
            {remainingMissionCoins > 0 ? (
              <span>Missões (+{remainingMissionCoins})</span>
            ) : (
              <span>Missões ✓</span>
            )}
          </button>
        </div>

        <div className="shop-console__body">
          {missionsOpen ? (
            <div
              aria-label="Missões iniciais para ganhar moedas"
              className="shop-missions-drawer"
            >
              <div className="shop-missions-drawer__head">
                <div>
                  <h2 className="shop-missions-drawer__title">
                    Missões Iniciais
                  </h2>
                  <p className="shop-missions-drawer__subtitle">
                    Ganhe moedas extras personalizando seu perfil e avatar.
                  </p>
                </div>
                {onCloseMissions && (
                  <button
                    className="shop-missions-drawer__close"
                    onClick={onCloseMissions}
                    type="button"
                  >
                    Voltar à loja
                  </button>
                )}
              </div>

              <div className="shop-missions-list">
                {STARTER_MISSIONS.map((mission) => {
                  const done = Boolean(
                    wallet.processedCoinEvents[`starter:${mission.id}`],
                  );
                  const goesToProfile =
                    !done &&
                    (mission.id === "mission-profile-complete" ||
                      mission.id === "mission-google-signin");

                  const inner = (
                    <>
                      <div className="shop-mission-row__copy">
                        <strong>{mission.title}</strong>
                        <span>{mission.description}</span>
                      </div>
                      <div className="shop-mission-row__meta">
                        {done ? (
                          <span className="shop-mission-row__badge is-done">
                            <img
                              alt=""
                              aria-hidden="true"
                              className="pixel-ui-icon"
                              height={14}
                              src="/ui/pixel/icon-check.png"
                              width={14}
                            />
                            <span>Feito</span>
                          </span>
                        ) : (
                          <>
                            <span className="shop-mission-row__badge is-reward">
                              <SpinningCoin animated={false} size={16} />
                              <span>+{mission.rewardCoins}</span>
                            </span>
                            {goesToProfile && (
                              <span className="shop-mission-row__cta">
                                Ir ao Perfil →
                              </span>
                            )}
                          </>
                        )}
                      </div>
                    </>
                  );

                  if (goesToProfile && onNavigateProfile) {
                    return (
                      <button
                        className="shop-mission-row is-clickable"
                        key={mission.id}
                        onClick={onNavigateProfile}
                        type="button"
                      >
                        {inner}
                      </button>
                    );
                  }

                  return (
                    <div
                      className={`shop-mission-row ${done ? "is-done" : ""}`}
                      key={mission.id}
                    >
                      {inner}
                    </div>
                  );
                })}
              </div>
            </div>
          ) : activeTab === "base" ? (
            <div className="shop-base-panel">
              <div className="shop-base-controls-grid">
                <div className="shop-base-group shop-base-group--row">
                  <div className="shop-base-group__head">
                    <h3>Corpo</h3>
                  </div>
                  <div className="shop-base-options">
                    {AVATAR_SEX_OPTIONS.map((opt) => {
                      const currentSex = getBodyTypeSex(wallet.equipped.bodyType);
                      const currentBuild = getBodyTypeBuild(wallet.equipped.bodyType);
                      const active = currentSex === opt.id;
                      return (
                        <button
                          aria-pressed={active}
                          className={`shop-base-pill ${active ? "is-active" : ""}`}
                          disabled={busy}
                          key={opt.id}
                          onClick={() =>
                            onBaseUpdate(
                              "bodyType",
                              resolveAvatarBodyType(opt.id, currentBuild),
                            )
                          }
                          type="button"
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="shop-base-group shop-base-group--row">
                  <div className="shop-base-group__head">
                    <h3>Porte</h3>
                  </div>
                  <div className="shop-base-options">
                    {AVATAR_BUILD_OPTIONS.map((opt) => {
                      const currentSex = getBodyTypeSex(wallet.equipped.bodyType);
                      const currentBuild = getBodyTypeBuild(wallet.equipped.bodyType);
                      const active = currentBuild === opt.id;
                      return (
                        <button
                          aria-pressed={active}
                          className={`shop-base-pill ${active ? "is-active" : ""}`}
                          disabled={busy}
                          key={opt.id}
                          onClick={() =>
                            onBaseUpdate(
                              "bodyType",
                              resolveAvatarBodyType(currentSex, opt.id),
                            )
                          }
                          type="button"
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="shop-base-group shop-base-group--row">
                  <div className="shop-base-group__head">
                    <h3>Tom de pele</h3>
                  </div>
                  <div className="shop-base-options">
                    {AVATAR_SKIN_TONES.map((opt) => {
                      const active = wallet.equipped.skinTone === opt.id;
                      return (
                        <button
                          aria-pressed={active}
                          className={`shop-base-pill ${active ? "is-active" : ""}`}
                          disabled={busy}
                          key={opt.id}
                          onClick={() => onBaseUpdate("skinTone", opt.id)}
                          type="button"
                        >
                          <span
                            aria-hidden="true"
                            className="shop-skin-swatch"
                            style={{ backgroundColor: opt.swatch }}
                          />
                          <span>{opt.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="shop-base-group shop-base-group--row">
                  <div className="shop-base-group__head">
                    <h3>Olhos</h3>
                  </div>
                  <div className="shop-base-options">
                    {AVATAR_EYE_STYLES.map((opt) => {
                      const active = wallet.equipped.eyes === opt.id;
                      return (
                        <button
                          aria-pressed={active}
                          className={`shop-base-pill ${active ? "is-active" : ""}`}
                          disabled={busy}
                          key={opt.id}
                          onClick={() => onBaseUpdate("eyes", opt.id)}
                          type="button"
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
                {/* Hair colour sits with the other base rows so it is visible without scrolling. */}
                <HairColorPicker busy={busy} onHairChange={onHairChange} wallet={wallet} />
              </div>

              <div className="shop-base-group">
                <div className="shop-base-group__head">
                  <h3>Cabelo</h3>
                  <span className="shop-base-tag">Grátis</span>
                </div>
                <div className="shop-grid shop-grid--base">
                  {FREE_STARTER_HAIRS.map((item) => {
                    const isEquipped = getEquippedItemId(wallet.equipped, "hair") === item.id;
                    const isSelected = selectedItemId === item.id;
                    return (
                      <button
                        aria-pressed={isEquipped}
                        className={`shop-card shop-card--compact ${
                          isEquipped ? "is-equipped" : ""
                        } ${isSelected ? "is-selected" : ""}`}
                        data-rarity="common"
                        disabled={busy}
                        key={item.id}
                        onClick={() => onQuickEquipStarter(item)}
                        type="button"
                      >
                        <div className="shop-card__stage">
                          <div className="shop-card__preview">
                            <AvatarItemPreview
                              bodyType={wallet.equipped.bodyType}
                              hairColor={item.slot === "hair" ? getHairColor(wallet.equipped.hair) : null}
                              itemId={item.id}
                              size={64}
                            />
                          </div>
                        </div>
                        <div className="shop-card__body">
                          <span className="shop-card__name">{item.name}</span>
                          <span className="shop-card__rarity shop-card__rarity--common">
                            {AVATAR_RARITY_LABELS.common}
                          </span>
                          <span
                            className={`shop-card__status ${
                              isEquipped ? "is-equipped" : "is-free"
                            }`}
                          >
                            <img
                              alt=""
                              aria-hidden="true"
                              className="pixel-ui-icon"
                              height={14}
                              src="/ui/pixel/icon-check.png"
                              width={14}
                            />
                            <span>{isEquipped ? "Equipado" : "Grátis"}</span>
                          </span>
                        </div>
                      </button>
                    );
                  })}
                  <button
                    aria-pressed={wallet.equipped.hair === null}
                    className={`shop-card shop-card--compact ${
                      wallet.equipped.hair === null ? "is-equipped" : ""
                    }`}
                    data-rarity="common"
                    disabled={busy}
                    onClick={() => onHairChange(null)}
                    type="button"
                  >
                    <div className="shop-card__stage">
                      <div className="shop-card__preview">
                        <AvatarHeadPreview
                          bodyType={wallet.equipped.bodyType}
                          item={null}
                          size={64}
                        />
                      </div>
                    </div>
                    <div className="shop-card__body">
                      <span className="shop-card__name">Careca</span>
                      <span className="shop-card__rarity shop-card__rarity--common">
                        {AVATAR_RARITY_LABELS.common}
                      </span>
                      <span
                        className={`shop-card__status ${
                          wallet.equipped.hair === null ? "is-equipped" : "is-free"
                        }`}
                      >
                        <img
                          alt=""
                          aria-hidden="true"
                          className="pixel-ui-icon"
                          height={14}
                          src="/ui/pixel/icon-check.png"
                          width={14}
                        />
                        <span>{wallet.equipped.hair === null ? "Equipado" : "Grátis"}</span>
                      </span>
                    </div>
                  </button>
                </div>
              </div>

              <div className="shop-base-group">
                <div className="shop-base-group__head">
                  <h3>Roupa base</h3>
                  <span className="shop-base-tag">Grátis</span>
                </div>
                <div className="shop-grid shop-grid--base-two">
                  {FREE_STARTER_OUTFITS.map((item) => {
                    const isEquipped = wallet.equipped.outfit === item.id;
                    const isSelected = selectedItemId === item.id;
                    return (
                      <button
                        aria-pressed={isEquipped}
                        className={`shop-card shop-card--compact ${
                          isEquipped ? "is-equipped" : ""
                        } ${isSelected ? "is-selected" : ""}`}
                        data-rarity="common"
                        disabled={busy}
                        key={item.id}
                        onClick={() => onQuickEquipStarter(item)}
                        type="button"
                      >
                        <div className="shop-card__stage">
                          <div className="shop-card__preview">
                            <AvatarItemPreview
                              bodyType={wallet.equipped.bodyType}
                              hairColor={item.slot === "hair" ? getHairColor(wallet.equipped.hair) : null}
                              itemId={item.id}
                              size={64}
                            />
                          </div>
                        </div>
                        <div className="shop-card__body">
                          <span className="shop-card__name">{item.name}</span>
                          <span className="shop-card__rarity shop-card__rarity--common">
                            {AVATAR_RARITY_LABELS.common}
                          </span>
                          <span
                            className={`shop-card__status ${
                              isEquipped ? "is-equipped" : "is-free"
                            }`}
                          >
                            <img
                              alt=""
                              aria-hidden="true"
                              className="pixel-ui-icon"
                              height={14}
                              src="/ui/pixel/icon-check.png"
                              width={14}
                            />
                            <span>{isEquipped ? "Equipado" : "Grátis"}</span>
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          ) : visibleItems.length === 0 ? (
            <div className="shop-empty-filter">
              <p>Nenhum item encontrado neste filtro.</p>
              <button
                className="shop-filter-pill is-active"
                onClick={() => onFilterChange("all")}
                type="button"
              >
                Mostrar todos
              </button>
            </div>
          ) : (
            <>
              {activeTab === "hair" && (
                <HairColorPicker busy={busy} onHairChange={onHairChange} wallet={wallet} />
              )}
              <div className="shop-grid">
              {visibleItems.map((item) => {
                const rarity = getAvatarItemRarity(item);
                const { isFree, isOwned, isEquipped, displayPrice } =
                  getItemOwnershipState(item, wallet);
                const isSelected = selectedItemId === item.id;
                const isLocked = Boolean(item.comingSoon);

                const cardClasses = [
                  "shop-card",
                  isSelected ? "is-selected" : "",
                  isOwned ? "is-owned" : "",
                  isEquipped ? "is-equipped" : "",
                  isLocked ? "is-locked" : "",
                ]
                  .filter(Boolean)
                  .join(" ");

                const statusClass = isLocked
                  ? "is-soon"
                  : isEquipped
                    ? "is-equipped"
                    : isFree
                      ? "is-free"
                      : isOwned
                        ? "is-owned"
                        : "is-price";

                return (
                  <button
                    aria-pressed={isSelected}
                    className={cardClasses}
                    data-rarity={rarity}
                    key={item.id}
                    onClick={() => onSelectItem(item.id)}
                    type="button"
                  >
                    <div className="shop-card__stage">
                      <div className="shop-card__preview">
                        <AvatarItemPreview
                          bodyType={wallet.equipped.bodyType}
                          hairColor={
                            item.slot === "hair" ? getHairColor(wallet.equipped.hair) : null
                          }
                          itemId={item.id}
                          size={item.assetType === "svg" ? 96 : 84}
                          useThumb
                        />
                      </div>
                      {isSelected && !isLocked && !isEquipped && (
                        <span className="shop-preview-badge">
                          <img
                            alt=""
                            aria-hidden="true"
                            className="pixel-ui-icon"
                            height={14}
                            src="/ui/pixel/icon-eye.png"
                            width={14}
                          />
                          <span>Pré-visualizando</span>
                        </span>
                      )}
                    </div>

                    <div className="shop-card__body">
                      <span className="shop-card__name">{item.name}</span>
                      <span
                        className={`shop-card__rarity shop-card__rarity--${rarity}`}
                      >
                        {AVATAR_RARITY_LABELS[rarity]}
                      </span>
                      <span className={`shop-card__status ${statusClass}`}>
                        {isLocked ? (
                          item.lockLabel ? (
                            <span>{item.lockLabel}</span>
                          ) : (
                            <>
                              <img
                                alt=""
                                aria-hidden="true"
                                className="pixel-ui-icon"
                                height={14}
                                src="/ui/pixel/icon-trophy.png"
                                width={14}
                              />
                              <span>Em breve</span>
                            </>
                          )
                        ) : isEquipped ? (
                          <span>Equipado</span>
                        ) : isFree ? (
                          <>
                            <img
                              alt=""
                              aria-hidden="true"
                              className="pixel-ui-icon"
                              height={14}
                              src="/ui/pixel/icon-check.png"
                              width={14}
                            />
                            <span>Grátis</span>
                          </>
                        ) : isOwned ? (
                          <span>Adquirido</span>
                        ) : (
                          <>
                            <img
                              alt=""
                              aria-hidden="true"
                              className="pixel-ui-icon shop-card__coin"
                              draggable={false}
                              src="/ui/shop/coin-sm.png"
                            />
                            <span>{displayPrice} Moedas</span>
                          </>
                        )}
                      </span>
                    </div>
                  </button>
                );
              })}
              </div>
            </>
          )}
        </div>

        <div className="shop-tip-bar">
          <span
            aria-hidden="true"
            className="shop-tip-bar__diamond shop-tip-bar__diamond--left"
          />
          <p className="shop-tip-bar__text">
            Experimente qualquer item no palco antes de comprar!
          </p>
          <span
            aria-hidden="true"
            className="shop-tip-bar__diamond shop-tip-bar__diamond--right"
          />
        </div>
      </div>
    </section>
  );
}

export default ShopInventoryPanel;

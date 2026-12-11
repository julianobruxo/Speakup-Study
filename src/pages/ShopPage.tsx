import { accountAction, runAccountAction, accountContextForRender } from "../services/progress/accountSession";
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { AppShell } from "../components/AppShell";
import AvatarStage from "../components/AvatarStage";
import ShopInventoryPanel, {
  type ShopFilter,
  type ShopTab,
} from "../components/ShopInventoryPanel";
import Toast from "../components/Toast";
import {
  formatHairValue,
  getAvatarItem,
  getBundlePricing,
  getEquippedItemId,
  isBundleCatalogItem,
  isFreeStarterCatalogItem,
  parseHairValue,
  type AvatarBaseField,
  type AvatarBodyType,
  type AvatarCatalogItem,
  type AvatarEyeStyle,
  type AvatarLoadout,
  type AvatarSkinTone,
} from "../content/avatars/catalog";
import { playSfx } from "../services/audio/sfx";
import {
  equipAvatarBundle,
  equipAvatarItem,
  purchaseAvatarBundle,
  purchaseAvatarItem,
  STARTER_MISSIONS,
  updateAvatarBase,
} from "../services/progress/avatarWallet";
import { useAvatarWallet } from "../services/progress/useAvatarWallet";
import "../styles/shop.css";

export default function ShopPage() {
  const accountContext = accountContextForRender();
  const navigate = useNavigate();
  const { wallet, loading: walletLoading } = useAvatarWallet();
  const [activeTab, setActiveTab] = useState<ShopTab>("outfit");
  const [activeFilter, setActiveFilter] = useState<ShopFilter>("all");
  // Resting state (SoT): the stage shows the equipped look; nothing is previewed.
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [missionsOpen, setMissionsOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState("");
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        clearTimeout(toastTimerRef.current);
        toastTimerRef.current = null;
      }
    };
  }, []);

  function showToast(message: string) {
    if (toastTimerRef.current !== null) {
      clearTimeout(toastTimerRef.current);
    }
    setToast(message);
    toastTimerRef.current = setTimeout(() => {
      toastTimerRef.current = null;
      setToast("");
    }, 3200);
  }

  const selectedItem = getAvatarItem(selectedItemId) ?? null;
  const selectedBundlePricing = getBundlePricing(
    selectedItem,
    wallet.ownedItemIds,
  );

  // Locked (comingSoon) items have no wearable sprite: keep the equipped look on stage.
  const previewLoadout: AvatarLoadout = (() => {
    if (!selectedItem || selectedItem.comingSoon) return wallet.equipped;
    if (selectedBundlePricing) {
      const next: AvatarLoadout = { ...wallet.equipped };
      for (const pieceId of selectedBundlePricing.itemIds) {
        const piece = getAvatarItem(pieceId);
        if (piece && !piece.comingSoon) {
          next[piece.slot] = piece.id;
        }
      }
      return next;
    }
    // Hair styles are previewed in the colour currently worn.
    const value = selectedItem.defaultHairColor
      ? formatHairValue(selectedItem.id, parseHairValue(wallet.equipped.hair).color)
      : selectedItem.id;
    return { ...wallet.equipped, [selectedItem.slot]: value };
  })();

  const selectedEffectivePrice = selectedBundlePricing
    ? selectedBundlePricing.effectivePrice
    : (selectedItem?.price ?? 0);
  const isSelectedFree =
    !selectedBundlePricing &&
    isFreeStarterCatalogItem(selectedItem ?? undefined);
  const isSelectedOwned = selectedItem
    ? selectedBundlePricing
      ? selectedBundlePricing.isFullyOwned
      : isSelectedFree || wallet.ownedItemIds.includes(selectedItem.id)
    : false;
  const isSelectedEquipped = selectedItem
    ? selectedBundlePricing
      ? selectedBundlePricing.itemIds.length > 0 &&
        selectedBundlePricing.itemIds.every((pieceId) => {
          const piece = getAvatarItem(pieceId);
          return Boolean(piece && getEquippedItemId(wallet.equipped, piece.slot) === piece.id);
        })
      : getEquippedItemId(wallet.equipped, selectedItem.slot) === selectedItem.id
    : false;
  const canAffordSelected = selectedItem
    ? isSelectedFree ||
      isSelectedOwned ||
      wallet.coins >= selectedEffectivePrice
    : false;

  const remainingMissionCoins = STARTER_MISSIONS.reduce(
    (sum, mission) =>
      wallet.processedCoinEvents[`starter:${mission.id}`]
        ? sum
        : sum + mission.rewardCoins,
    0,
  );

  async function handleBaseUpdate(
    field: AvatarBaseField,
    value: AvatarBodyType | AvatarSkinTone | AvatarEyeStyle,
  ) {
    return runAccountAction(accountContext, async (accountContext) => {
      if (busy || wallet.equipped[field] === value) return;
      setBusy(true);
      try {
        const hadFirstMission = Boolean(
          wallet.processedCoinEvents["starter:mission-first-avatar"],
        );
        const nextWallet = await accountAction(accountContext, () => updateAvatarBase(field, value));
        playSfx("flip");
        if (
          !hadFirstMission &&
          nextWallet.processedCoinEvents["starter:mission-first-avatar"]
        ) {
          showToast("Avatar personalizado! +25 moedas pela missão!");
        }
      } finally {
        setBusy(false);
      }
    });
  }

  async function handlePrimaryAction(item: AvatarCatalogItem) {
    return runAccountAction(accountContext, async (accountContext) => {
      if (busy || item.comingSoon) return;
      setBusy(true);
      try {
        if (isBundleCatalogItem(item)) {
          const pricing = getBundlePricing(item, wallet.ownedItemIds);
          if (!pricing) return;
          const allEquipped =
            pricing.itemIds.length > 0 &&
            pricing.itemIds.every((pieceId) => {
              const piece = getAvatarItem(pieceId);
              return Boolean(piece && getEquippedItemId(wallet.equipped, piece.slot) === piece.id);
            });

          if (allEquipped) {
            await accountAction(accountContext, () => equipAvatarBundle(item.id, false));
            playSfx("flip");
            showToast("Conjunto removido do avatar.");
            return;
          }

          if (pricing.isFullyOwned) {
            const hadFirstMission = Boolean(
              wallet.processedCoinEvents["starter:mission-first-avatar"],
            );
            const nextWallet = await accountAction(accountContext, () => equipAvatarBundle(item.id, true));
            playSfx("flip");
            if (
              !hadFirstMission &&
              nextWallet.processedCoinEvents["starter:mission-first-avatar"]
            ) {
              showToast("Conjunto equipado! +25 moedas pela missão!");
            } else {
              showToast("Conjunto equipado!");
            }
            return;
          }

          const hadFirstMission = Boolean(
            wallet.processedCoinEvents["starter:mission-first-avatar"],
          );
          const res = await accountAction(accountContext, () => purchaseAvatarBundle(item.id));
          if (res.ok) {
            playSfx("correct");
            if (
              !hadFirstMission &&
              res.wallet.processedCoinEvents["starter:mission-first-avatar"]
            ) {
              showToast("Conjunto comprado e equipado! +25 moedas pela missão!");
            } else {
              showToast("Conjunto comprado e equipado!");
            }
            return;
          }

          if (res.reason === "insufficient_coins") {
            playSfx("wrong");
            showToast("Moedas insuficientes! Pratique ou conclua missões.");
            return;
          }

          if (res.reason === "already_owned") {
            await accountAction(accountContext, () => equipAvatarBundle(item.id, true));
            playSfx("flip");
            showToast("Conjunto equipado!");
          }
          return;
        }

        const isFree = isFreeStarterCatalogItem(item);
        const owned = isFree || wallet.ownedItemIds.includes(item.id);
        const equipped = getEquippedItemId(wallet.equipped, item.slot) === item.id;

        if (equipped) {
          await accountAction(accountContext, () => equipAvatarItem(item.slot, null));
          playSfx("flip");
          showToast("Item removido do avatar.");
          return;
        }

        if (owned) {
          const hadFirstMission = Boolean(
            wallet.processedCoinEvents["starter:mission-first-avatar"],
          );
          const nextWallet = await accountAction(accountContext, () => equipAvatarItem(item.slot, item.id));
          playSfx("flip");
          if (
            !hadFirstMission &&
            nextWallet.processedCoinEvents["starter:mission-first-avatar"]
          ) {
            showToast("Item equipado! +25 moedas pela missão!");
          } else {
            showToast("Item equipado!");
          }
          return;
        }

        const res = await accountAction(accountContext, () => purchaseAvatarItem(item.id));
        if (res.ok) {
          const hadFirstMission = Boolean(
            wallet.processedCoinEvents["starter:mission-first-avatar"],
          );
          const nextWallet = await accountAction(accountContext, () => equipAvatarItem(item.slot, item.id));
          playSfx("correct");
          if (
            !hadFirstMission &&
            nextWallet.processedCoinEvents["starter:mission-first-avatar"]
          ) {
            showToast("Item comprado e equipado! +25 moedas pela missão!");
          } else {
            showToast("Item comprado e equipado!");
          }
          return;
        }

        if (res.reason === "insufficient_coins") {
          playSfx("wrong");
          showToast("Moedas insuficientes! Pratique ou conclua missões.");
          return;
        }

        if (res.reason === "already_owned") {
          await accountAction(accountContext, () => equipAvatarItem(item.slot, item.id));
          playSfx("flip");
          showToast("Item equipado!");
        }
      } finally {
        setBusy(false);
      }
    });
  }

  /** Hair colour swatches and the bald card: a hair value ("<styleId>:<colour>") or null. */
  async function handleHairChange(value: string | null) {
    return runAccountAction(accountContext, async (accountContext) => {
      if (busy || wallet.equipped.hair === value) return;
      setBusy(true);
      try {
        setSelectedItemId(null);
        await accountAction(accountContext, () => equipAvatarItem("hair", value));
        playSfx("flip");
      } finally {
        setBusy(false);
      }
    });
  }

  function handleTabChange(nextTab: ShopTab) {
    setActiveTab(nextTab);
    setSelectedItemId(null);
    setMissionsOpen(false);
  }

  function handleFilterChange(nextFilter: ShopFilter) {
    setActiveFilter(nextFilter);
    setMissionsOpen(false);
  }

  function handleSelectItem(itemId: string) {
    setSelectedItemId(itemId);
    setMissionsOpen(false);
  }

  function handleQuickEquipStarter(item: AvatarCatalogItem) {
    setSelectedItemId(null);
    void handlePrimaryAction(item);
  }

  return (
    <AppShell activeNav="shop" className="shop-page">
      <div className="shop-workspace">
        <AvatarStage
          busy={busy}
          canAfford={canAffordSelected}
          effectivePrice={selectedEffectivePrice}
          isEquipped={isSelectedEquipped}
          isFree={isSelectedFree}
          isOwned={isSelectedOwned}
          loadout={previewLoadout}
          onClearPreview={() => setSelectedItemId(null)}
          onEmptyAction={() =>
            showToast("Selecione um item do catálogo para equipar.")
          }
          onPrimaryAction={(item) => void handlePrimaryAction(item)}
          pending={walletLoading}
          selectedItem={selectedItem}
        />

        <ShopInventoryPanel
          activeFilter={activeFilter}
          activeTab={activeTab}
          busy={busy}
          missionsOpen={missionsOpen}
          onBaseUpdate={(field, value) => void handleBaseUpdate(field, value)}
          onCloseMissions={() => setMissionsOpen(false)}
          onFilterChange={handleFilterChange}
          onHairChange={(value) => void handleHairChange(value)}
          onNavigateProfile={() => navigate("/perfil")}
          onOpenMissions={() => setMissionsOpen(true)}
          onQuickEquipStarter={handleQuickEquipStarter}
          onSelectItem={handleSelectItem}
          onTabChange={handleTabChange}
          remainingMissionCoins={remainingMissionCoins}
          selectedItemId={selectedItemId}
          wallet={wallet}
        />
      </div>

      <Toast message={toast} />
    </AppShell>
  );
}

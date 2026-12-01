import { doc, runTransaction, serverTimestamp } from "firebase/firestore";
import { ensureAnonymousSession } from "./auth";
import { getFirebaseServices, isFirebaseConfigured } from "./config";
import {
  clearLocalAvatarWallet,
  loadoutsEqual,
  mergeRemoteWalletIntoLocal,
  mergeWalletStates,
  readAvatarWallet,
  sanitizeAvatarLoadout,
  sanitizeOwnedItemIds,
  WALLET_SCHEMA_VERSION,
  type AvatarWalletRecord,
  type RemoteAvatarWalletState,
} from "../progress/avatarWallet";
import { DEFAULT_AVATAR_LOADOUT } from "../../content/avatars/catalog";

const WALLET_DOC_ID = "avatar";
const MAX_DELTA_EARNED_PER_SYNC = 500;
const MAX_DELTA_SPENT_PER_SYNC = 2000;
const MAX_INITIAL_EARNED_COINS = 10000;
const MAX_COIN_AMOUNT = 1000000;
const MAX_CATCHUP_CHUNKS = 5;
const MAX_OWNED_ITEMS = 100;
const MAX_PROCESSED_EVENT_IDS = 500;
const MAX_EVENT_ID_LENGTH = 160;
const DEBOUNCE_MS = 800;

let walletSyncChain: Promise<void> = Promise.resolve();
let debounceTimer: ReturnType<typeof setTimeout> | null = null;

function safeNonNegInt(value: unknown, fallback = 0): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.max(0, Math.trunc(value));
}

function extractTimestampMs(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
    return Math.trunc(value);
  }
  if (
    value &&
    typeof value === "object" &&
    "toMillis" in value &&
    typeof (value as { toMillis?: unknown }).toMillis === "function"
  ) {
    const ms = (value as { toMillis: () => number }).toMillis();
    if (Number.isFinite(ms) && ms >= 0) return Math.trunc(ms);
  }
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed) && parsed >= 0) return Math.trunc(parsed);
  }
  return 0;
}

function sanitizeEventIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const entry of raw) {
    if (typeof entry !== "string") continue;
    const clean = entry.trim().slice(0, MAX_EVENT_ID_LENGTH);
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      unique.push(clean);
    }
  }
  return unique.slice(-MAX_PROCESSED_EVENT_IDS);
}

function sanitizeRemoteWallet(raw: unknown): RemoteAvatarWalletState {
  const obj = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const lifetimeCoinsEarned = safeNonNegInt(obj.lifetimeCoinsEarned, 0);
  const lifetimeCoinsSpent = Math.min(
    lifetimeCoinsEarned,
    safeNonNegInt(obj.lifetimeCoinsSpent, 0),
  );
  const coins = lifetimeCoinsEarned - lifetimeCoinsSpent;
  const ownedItemIds = sanitizeOwnedItemIds(obj.ownedItemIds).slice(
    0,
    MAX_OWNED_ITEMS,
  );
  const equipped = sanitizeAvatarLoadout(obj.equipped, new Set(ownedItemIds));
  const processedCoinEventIds = sanitizeEventIds(obj.processedCoinEventIds);
  const updatedAt = extractTimestampMs(obj.updatedAt);

  return {
    schemaVersion: WALLET_SCHEMA_VERSION,
    coins,
    lifetimeCoinsEarned,
    lifetimeCoinsSpent,
    ownedItemIds,
    equipped,
    processedCoinEventIds,
    updatedAt,
  };
}

function hasAnyWalletState(wallet: AvatarWalletRecord): boolean {
  return (
    wallet.coins > 0 ||
    wallet.lifetimeCoinsEarned > 0 ||
    wallet.lifetimeCoinsSpent > 0 ||
    wallet.ownedItemIds.length > 0 ||
    Object.keys(wallet.processedCoinEvents).length > 0 ||
    !loadoutsEqual(wallet.equipped, DEFAULT_AVATAR_LOADOUT)
  );
}

/**
 * Atomically merges local IndexedDB avatar wallet with `users/{uid}/wallet/avatar`
 * via `runTransaction`. Reconciles positive `lifetimeCoinsEarned` gaps in bounded
 * `<= 500` coin steps (up to 5 catch-up chunks) while maintaining the exact
 * invariant `coins === lifetimeCoinsEarned - lifetimeCoinsSpent`. Strictly zero PII.
 */
export function syncWalletWithCloud(explicitUid?: string): Promise<void> {
  if (!isFirebaseConfigured()) return Promise.resolve();

  const op = walletSyncChain.then(async () => {
    const services = getFirebaseServices();
    if (!services) return;

    const uid =
      explicitUid ??
      services.auth.currentUser?.uid ??
      (await ensureAnonymousSession())?.uid ??
      null;
    if (!uid) return;

    const localWallet = await readAvatarWallet();
    const walletRef = doc(services.db, "users", uid, "wallet", WALLET_DOC_ID);

    let latestRemoteForLocal: RemoteAvatarWalletState | null = null;

    for (let chunk = 0; chunk < MAX_CATCHUP_CHUNKS; chunk += 1) {
      let attemptMergedForLocal: RemoteAvatarWalletState | null = null;

      const needsMoreChunks = await runTransaction(services.db, async (tx) => {
        // Reset per-attempt state so Firestore retries never carry stale data.
        attemptMergedForLocal = null;

        const snap = await tx.get(walletRef);
        const exists = snap.exists();
        const remoteState = exists
          ? sanitizeRemoteWallet(snap.data())
          : sanitizeRemoteWallet(null);

        if (!exists && !hasAnyWalletState(localWallet)) {
          return false;
        }

        const { merged, changedLocal, changedRemote } = mergeWalletStates(
          localWallet,
          remoteState,
        );

        if (changedLocal) {
          attemptMergedForLocal = {
            schemaVersion: WALLET_SCHEMA_VERSION,
            coins: merged.coins,
            lifetimeCoinsEarned: merged.lifetimeCoinsEarned,
            lifetimeCoinsSpent: merged.lifetimeCoinsSpent,
            ownedItemIds: merged.ownedItemIds,
            equipped: merged.equipped,
            processedCoinEventIds: Object.keys(merged.processedCoinEvents).slice(
              -MAX_PROCESSED_EVENT_IDS,
            ),
            updatedAt: merged.updatedAt,
          };
        }

        if (!exists || changedRemote) {
          let nextEarned: number;
          let nextSpent: number;

          if (!exists) {
            nextEarned = Math.min(
              merged.lifetimeCoinsEarned,
              MAX_INITIAL_EARNED_COINS,
            );
            nextSpent = Math.min(merged.lifetimeCoinsSpent, nextEarned);
          } else {
            const targetEarned = Math.min(
              merged.lifetimeCoinsEarned,
              MAX_COIN_AMOUNT,
            );
            const earnedGap = Math.max(
              0,
              targetEarned - remoteState.lifetimeCoinsEarned,
            );
            const appliedEarnedDelta = Math.min(
              earnedGap,
              MAX_DELTA_EARNED_PER_SYNC,
            );
            nextEarned = Math.min(
              MAX_COIN_AMOUNT,
              remoteState.lifetimeCoinsEarned + appliedEarnedDelta,
            );
            const spentCap = Math.min(
              nextEarned,
              remoteState.lifetimeCoinsSpent + MAX_DELTA_SPENT_PER_SYNC,
            );
            nextSpent = Math.max(
              remoteState.lifetimeCoinsSpent,
              Math.min(merged.lifetimeCoinsSpent, spentCap),
            );
          }

          const nextCoins = Math.max(0, nextEarned - nextSpent);
          const nextOwned = merged.ownedItemIds.slice(0, MAX_OWNED_ITEMS);
          const nextEquipped = sanitizeAvatarLoadout(
            merged.equipped,
            new Set(nextOwned),
          );
          const nextEventIds = sanitizeEventIds(
            Object.keys(merged.processedCoinEvents),
          );

          tx.set(walletRef, {
            schemaVersion: WALLET_SCHEMA_VERSION,
            coins: nextCoins,
            lifetimeCoinsEarned: nextEarned,
            lifetimeCoinsSpent: nextSpent,
            ownedItemIds: nextOwned,
            equipped: {
              bodyType: nextEquipped.bodyType,
              skinTone: nextEquipped.skinTone,
              eyes: nextEquipped.eyes,
              hair: nextEquipped.hair,
              outfit: nextEquipped.outfit,
              shoes: nextEquipped.shoes,
              accessory: nextEquipped.accessory,
              specialSet: nextEquipped.specialSet,
            },
            processedCoinEventIds: nextEventIds,
            updatedAt: serverTimestamp(),
          });

          const madeProgress =
            !exists ||
            nextEarned > remoteState.lifetimeCoinsEarned ||
            nextSpent > remoteState.lifetimeCoinsSpent;
          const hasRemainingGap =
            merged.lifetimeCoinsEarned > nextEarned ||
            merged.lifetimeCoinsSpent > nextSpent;
          return madeProgress && hasRemainingGap;
        }

        return false;
      });

      if (attemptMergedForLocal) {
        latestRemoteForLocal = attemptMergedForLocal;
      }

      if (!needsMoreChunks) break;
    }

    if (latestRemoteForLocal) {
      await mergeRemoteWalletIntoLocal(latestRemoteForLocal);
    }
  });

  walletSyncChain = op.catch(() => undefined);
  return walletSyncChain;
}

/**
 * Debounces frequent local coin grants or shop edits into a single Firestore transaction.
 */
export function scheduleWalletCloudSync(): void {
  if (!isFirebaseConfigured()) return;
  if (debounceTimer !== null) {
    clearTimeout(debounceTimer);
  }
  debounceTimer = setTimeout(() => {
    debounceTimer = null;
    void syncWalletWithCloud();
  }, DEBOUNCE_MS);
}

/**
 * Immediately flushes any debounced wallet sync (used on sign-out or page hide).
 */
export function flushPendingWalletCloudSync(explicitUid?: string): Promise<void> {
  if (debounceTimer !== null) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }
  return syncWalletWithCloud(explicitUid);
}

/**
 * Flushes the current account's wallet state to Firestore, then clears local
 * IndexedDB wallet records before signing out to a fresh anonymous session so
 * another user on a shared device never inherits this account's coins or items.
 */
export async function isolateLocalWalletOnSignOut(): Promise<void> {
  try {
    await flushPendingWalletCloudSync();
  } catch {
    // Offline or unconfigured: still clear local wallet for account isolation.
  }
  await clearLocalAvatarWallet();
}

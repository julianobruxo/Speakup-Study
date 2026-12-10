import { assertAccount, captureAccount, trackAccountWork, type AccountContext } from "./accountSession";
import { progressTransaction, recordFieldIntents, recordWalletDelta, type WalletOperation } from "./syncMetadata";
import {
  DEFAULT_AVATAR_LOADOUT,
  formatHairValue,
  getAvatarItem,
  getBundlePricing,
  isBundleCatalogItem,
  isFreeStarterCatalogItem,
  isValidAvatarBodyType,
  isValidAvatarCatalogId,
  isRemovedAvatarItemId,
  isValidAvatarEyeStyle,
  isValidAvatarSkinTone,
  normalizeAvatarBodyType,
  parseHairValue,
  type AvatarBaseField,
  type AvatarBodyType,
  type AvatarEyeStyle,
  type AvatarLoadout,
  type AvatarSkinTone,
  type AvatarSlot,
} from "../../content/avatars/catalog";
import { getProgressDatabase, WALLET_STORE } from "./localProgress";
import { INTRO_GRAMMAR_TOPICS } from "../../content/books/intro/grammar";
import { GRAMMAR_COURSE_IDS } from "../../content/data/grammarCourses";

export const WALLET_SCHEMA_VERSION = 1;
export const WALLET_UPDATED_EVENT = "speakup-wallet-updated";
export const WALLET_LOCAL_MUTATED_EVENT = "speakup-wallet-local-mutated";

const WALLET_KEY = "local-player" as const;
const MAX_PROCESSED_COIN_EVENTS = 500;
const MAX_EVENT_ID_LENGTH = 160;
export const PERMANENT_COIN_EVENT_IDS = [
  "starter:mission-profile-complete", "starter:mission-google-signin", "starter:mission-first-avatar",
  ...["first-step", "sharp-aim", "full-week", "explorer", "visual-vocabulary", "no-stumble"].map(id => `coin:ach:${id}`),
  ...INTRO_GRAMMAR_TOPICS.flatMap(topic => ["fill_in_gaps", "multiple_choice", "word_scramble"].map(mode => `coin:grammar:${topic.id}:${mode}`)),
  ...GRAMMAR_COURSE_IDS.flatMap(id => ["level-1", "level-2", "level-3", "level-4", "level-5", "review"].map(mode => `coin:grammar:${id}:${mode}`)),
  ...["easy", "medium", "hard"].map(mode => `coin:grammar:present_tobe:${mode}`),
];
export function retainCoinEventIds(ids: readonly string[]): string[] {
  const unique = [...new Set(ids)];
  const permanent = unique.filter(id => PERMANENT_COIN_EVENT_IDS.includes(id));
  return [...permanent, ...unique.filter(id => !PERMANENT_COIN_EVENT_IDS.includes(id)).slice(-(MAX_PROCESSED_COIN_EVENTS - permanent.length))];
}
export const WALLET_RECEIPT_CHUNK = MAX_PROCESSED_COIN_EVENTS - PERMANENT_COIN_EVENT_IDS.length;

export function reconcileWalletOperations(base: { lifetimeCoinsEarned: number; lifetimeCoinsSpent: number; ownedItemIds: string[]; processedCoinEventIds: string[] }, operations: Record<string, WalletOperation>) {
  let earned = base.lifetimeCoinsEarned, spent = base.lifetimeCoinsSpent;
  const owned = new Set(base.ownedItemIds);
  const debits: Record<string, number> = {};
  for (const [id, operation] of Object.entries(operations)) {
    if (base.processedCoinEventIds.includes(id)) { debits[id] = 0; continue; }
    earned += operation.earned;
    let debit = 0;
    if (operation.spent) {
      if (!operation.purchase) throw new Error("Compra antiga sem identificação suficiente. O registro foi preservado para revisão.");
      const item = getAvatarItem(operation.purchase.itemId);
      if (!item) throw new Error("A compra pendente precisa de revisão. Seus dados foram preservados.");
      if (isBundleCatalogItem(item)) {
        const initiallyOwned = item.bundleItemIds!.filter(piece => !operation.purchase!.componentIds.includes(piece));
        debit = getBundlePricing(item, [...owned, ...initiallyOwned])!.effectivePrice;
      } else debit = owned.has(item.id) ? 0 : item.price;
      if (debit > operation.spent) throw new Error("O preço da compra pendente precisa de revisão.");
      operation.purchase.componentIds.forEach(piece => owned.add(piece));
    }
    spent += debit;
    debits[id] = debit;
  }
  if (spent > earned) throw new Error("O saldo mudou em outro aparelho. Suas compras pendentes foram preservadas para revisão.");
  return { earned, spent, owned: [...owned], debits };
}

const AVATAR_SLOTS: readonly AvatarSlot[] = [
  "hair",
  "outfit",
  "shoes",
  "accessory",
  "specialSet",
];

export type StarterMissionId =
  | "mission-profile-complete"
  | "mission-google-signin"
  | "mission-first-avatar";

export interface StarterMissionMeta {
  id: StarterMissionId;
  title: string;
  description: string;
  rewardCoins: number;
}

export const STARTER_MISSIONS: readonly StarterMissionMeta[] = [
  {
    id: "mission-profile-complete",
    title: "Personalize seu perfil",
    description: "Escolha seu nome ou apelido",
    rewardCoins: 30,
  },
  {
    id: "mission-google-signin",
    title: "Conecte o Google",
    description: "Salve seu progresso na nuvem",
    rewardCoins: 50,
  },
  {
    id: "mission-first-avatar",
    title: "Vista seu avatar",
    description: "Personalize ou equipe um item na loja",
    rewardCoins: 25,
  },
];

export interface AvatarWalletRecord {
  key: "local-player";
  schemaVersion: number;
  coins: number;
  lifetimeCoinsEarned: number;
  lifetimeCoinsSpent: number;
  ownedItemIds: string[];
  equipped: AvatarLoadout;
  processedCoinEvents: Record<string, true>;
  updatedAt: number;
}

export interface RemoteAvatarWalletState {
  schemaVersion: number;
  coins: number;
  lifetimeCoinsEarned: number;
  lifetimeCoinsSpent: number;
  ownedItemIds: string[];
  equipped: AvatarLoadout;
  processedCoinEventIds: string[];
  updatedAt: number;
}

export type PurchaseAvatarFailureReason =
  | "not_found"
  | "coming_soon"
  | "already_owned"
  | "insufficient_coins";

export interface PurchaseAvatarResult {
  ok: boolean;
  reason?: PurchaseAvatarFailureReason;
  wallet: AvatarWalletRecord;
}

let walletMutationQueue: Promise<void> = Promise.resolve();

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error("Falha ao acessar a carteira local."));
  });
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () =>
      reject(transaction.error ?? new Error("Falha ao salvar a carteira local."));
    transaction.onabort = transaction.onerror;
  });
}
async function canGrantOneTime(transaction: IDBTransaction, id: string): Promise<boolean> {
  const metadata = await requestResult(transaction.objectStore("accountSync").get("active"));
  return !metadata?.historicalRewardIds?.includes(id);
}

function safeNonNegInt(value: unknown, fallback = 0): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.max(0, Math.trunc(value));
}

function cleanEventId(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim().slice(0, MAX_EVENT_ID_LENGTH);
  return trimmed.length > 0 ? trimmed : null;
}

function capProcessedCoinEvents(
  raw: unknown,
): Record<string, true> {
  const keys: string[] = [];
  const seen = new Set<string>();

  if (Array.isArray(raw)) {
    for (const entry of raw) {
      const id = cleanEventId(entry);
      if (id && !seen.has(id)) {
        seen.add(id);
        keys.push(id);
      }
    }
  } else if (raw && typeof raw === "object") {
    for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
      if (!val) continue;
      const id = cleanEventId(key);
      if (id && !seen.has(id)) {
        seen.add(id);
        keys.push(id);
      }
    }
  }

  const trimmedKeys = retainCoinEventIds(keys);
  const result: Record<string, true> = {};
  for (const id of trimmedKeys) {
    result[id] = true;
  }
  return result;
}

export function sanitizeOwnedItemIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const valid: string[] = [];
  for (const entry of raw) {
    if (typeof entry !== "string") continue;
    const id = entry.trim();
    if (!id || seen.has(id) || (!isValidAvatarCatalogId(id) && !isRemovedAvatarItemId(id))) continue;
    const item = getAvatarItem(id);
    if (item && isBundleCatalogItem(item)) continue;
    seen.add(id);
    valid.push(id);
  }
  return valid;
}

export function sanitizeAvatarLoadout(
  raw: unknown,
  ownedSet: ReadonlySet<string>,
): AvatarLoadout {
  if (!raw || typeof raw !== "object") {
    return { ...DEFAULT_AVATAR_LOADOUT };
  }
  const obj = raw as Record<string, unknown>;

  const next: AvatarLoadout = {
    bodyType: normalizeAvatarBodyType(obj.bodyType),
    skinTone: isValidAvatarSkinTone(obj.skinTone)
      ? obj.skinTone
      : DEFAULT_AVATAR_LOADOUT.skinTone,
    eyes: isValidAvatarEyeStyle(obj.eyes)
      ? obj.eyes
      : DEFAULT_AVATAR_LOADOUT.eyes,
    hair: null,
    outfit: null,
    shoes: null,
    accessory: null,
    specialSet: null,
  };

  for (const slot of AVATAR_SLOTS) {
    if (!(slot in obj)) {
      next[slot] = DEFAULT_AVATAR_LOADOUT[slot];
      continue;
    }
    const candidate = obj[slot];
    if (candidate === null) {
      next[slot] = null;
      continue;
    }
    if (typeof candidate !== "string") continue;
    const raw = candidate.trim();
    if (!raw) continue;
    // Hair values carry a colour ("<styleId>:<colour>"); every other slot stores the bare item ID.
    const { styleId: id, color } =
      slot === "hair" ? parseHairValue(raw) : { styleId: raw, color: null };
    const item = getAvatarItem(id);
    if (!item || item.comingSoon || item.slot !== slot) continue;
    // Retired items (pre-reboot hairs, Ninja set) stay owned but are no longer worn.
    if (item.retired) {
      next[slot] = DEFAULT_AVATAR_LOADOUT[slot];
      continue;
    }
    if (!isFreeStarterCatalogItem(item) && !ownedSet.has(item.id)) continue;
    next[slot] = item.defaultHairColor ? formatHairValue(item.id, color) : item.id;
  }

  return next;
}

export function createDefaultAvatarWallet(): AvatarWalletRecord {
  return {
    key: WALLET_KEY,
    schemaVersion: WALLET_SCHEMA_VERSION,
    coins: 0,
    lifetimeCoinsEarned: 0,
    lifetimeCoinsSpent: 0,
    ownedItemIds: [],
    equipped: { ...DEFAULT_AVATAR_LOADOUT },
    processedCoinEvents: {},
    updatedAt: 0,
  };
}

export function normalizeWalletRecord(
  raw: Partial<AvatarWalletRecord> | undefined | null,
): AvatarWalletRecord {
  if (!raw || typeof raw !== "object") {
    return createDefaultAvatarWallet();
  }

  const lifetimeCoinsEarned = safeNonNegInt(raw.lifetimeCoinsEarned, 0);
  const lifetimeCoinsSpent = Math.min(
    lifetimeCoinsEarned,
    safeNonNegInt(raw.lifetimeCoinsSpent, 0),
  );
  const coins = lifetimeCoinsEarned - lifetimeCoinsSpent;
  const ownedItemIds = sanitizeOwnedItemIds(raw.ownedItemIds);
  const equipped = sanitizeAvatarLoadout(raw.equipped, new Set(ownedItemIds));
  const processedCoinEvents = capProcessedCoinEvents(raw.processedCoinEvents);
  const updatedAt = safeNonNegInt(raw.updatedAt, 0);

  return {
    key: WALLET_KEY,
    schemaVersion: WALLET_SCHEMA_VERSION,
    coins,
    lifetimeCoinsEarned,
    lifetimeCoinsSpent,
    ownedItemIds,
    equipped,
    processedCoinEvents,
    updatedAt,
  };
}

function announceWalletUpdated(localMutation: boolean) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(WALLET_UPDATED_EVENT));
  if (localMutation) {
    window.dispatchEvent(new CustomEvent(WALLET_LOCAL_MUTATED_EVENT));
  }
}

function arraysEqual(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

export function loadoutsEqual(a: AvatarLoadout, b: AvatarLoadout): boolean {
  if (
    a.bodyType !== b.bodyType ||
    a.skinTone !== b.skinTone ||
    a.eyes !== b.eyes
  ) {
    return false;
  }
  for (const slot of AVATAR_SLOTS) {
    if (a[slot] !== b[slot]) return false;
  }
  return true;
}

function eventMapsEqual(
  a: Readonly<Record<string, true>>,
  b: Readonly<Record<string, true>>,
): boolean {
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  for (const key of keysA) {
    if (!b[key]) return false;
  }
  return true;
}

/**
 * Deterministically merges local and remote wallet states while preserving
 * monotonic lifetime counters, the exact invariant
 * `coins === lifetimeCoinsEarned - lifetimeCoinsSpent`, unioned ownership,
 * LWW equipped loadout by `updatedAt`, and bounded processed event IDs.
 */
export function mergeWalletStates(
  local: AvatarWalletRecord,
  remote: RemoteAvatarWalletState,
): {
  merged: AvatarWalletRecord;
  changedLocal: boolean;
  changedRemote: boolean;
} {
  const normLocal = normalizeWalletRecord(local);
  const remoteEarned = safeNonNegInt(remote.lifetimeCoinsEarned, 0);
  const remoteSpent = Math.min(
    remoteEarned,
    safeNonNegInt(remote.lifetimeCoinsSpent, 0),
  );
  const remoteOwned = sanitizeOwnedItemIds(remote.ownedItemIds);
  const remoteOwnedSet = new Set(remoteOwned);
  const remoteEquipped = sanitizeAvatarLoadout(remote.equipped, remoteOwnedSet);
  const remoteEvents = capProcessedCoinEvents(remote.processedCoinEventIds);
  const remoteUpdatedAt = safeNonNegInt(remote.updatedAt, 0);

  const lifetimeCoinsEarned = Math.max(
    normLocal.lifetimeCoinsEarned,
    remoteEarned,
  );
  const lifetimeCoinsSpent = Math.min(
    lifetimeCoinsEarned,
    Math.max(normLocal.lifetimeCoinsSpent, remoteSpent),
  );
  const coins = Math.max(0, lifetimeCoinsEarned - lifetimeCoinsSpent);

  const mergedOwned = sanitizeOwnedItemIds([
    ...normLocal.ownedItemIds,
    ...remoteOwned,
  ]);
  const mergedOwnedSet = new Set(mergedOwned);

  const localIsDefault = loadoutsEqual(
    normLocal.equipped,
    DEFAULT_AVATAR_LOADOUT,
  );
  const pickRemoteEquipped =
    remoteUpdatedAt > normLocal.updatedAt ||
    (normLocal.updatedAt === 0 && localIsDefault);
  const mergedEquipped = sanitizeAvatarLoadout(
    pickRemoteEquipped ? remoteEquipped : normLocal.equipped,
    mergedOwnedSet,
  );

  const mergedEvents = capProcessedCoinEvents([
    ...Object.keys(remoteEvents),
    ...Object.keys(normLocal.processedCoinEvents),
  ]);

  const mergedUpdatedAt = Math.max(normLocal.updatedAt, remoteUpdatedAt);

  const merged: AvatarWalletRecord = {
    key: WALLET_KEY,
    schemaVersion: WALLET_SCHEMA_VERSION,
    coins,
    lifetimeCoinsEarned,
    lifetimeCoinsSpent,
    ownedItemIds: mergedOwned,
    equipped: mergedEquipped,
    processedCoinEvents: mergedEvents,
    updatedAt: mergedUpdatedAt,
  };

  const changedLocal =
    merged.coins !== normLocal.coins ||
    merged.lifetimeCoinsEarned !== normLocal.lifetimeCoinsEarned ||
    merged.lifetimeCoinsSpent !== normLocal.lifetimeCoinsSpent ||
    !arraysEqual(merged.ownedItemIds, normLocal.ownedItemIds) ||
    !loadoutsEqual(merged.equipped, normLocal.equipped) ||
    !eventMapsEqual(merged.processedCoinEvents, normLocal.processedCoinEvents);

  const changedRemote =
    merged.coins !== remoteEarned - remoteSpent ||
    merged.lifetimeCoinsEarned !== remoteEarned ||
    merged.lifetimeCoinsSpent !== remoteSpent ||
    !arraysEqual(merged.ownedItemIds, remoteOwned) ||
    !loadoutsEqual(merged.equipped, remoteEquipped) ||
    !eventMapsEqual(merged.processedCoinEvents, remoteEvents);

  return { merged, changedLocal, changedRemote };
}

export async function readAvatarWallet(): Promise<AvatarWalletRecord> {
  const database = await getProgressDatabase();
  const transaction = progressTransaction(database, WALLET_STORE, "readonly");
  const existing = (await requestResult(
    transaction.objectStore(WALLET_STORE).get(WALLET_KEY),
  )) as Partial<AvatarWalletRecord> | undefined;
  await transactionDone(transaction);
  return normalizeWalletRecord(existing);
}

export async function grantCoins(
  eventId: string,
  amount: number,
  context: AccountContext = captureAccount(),
): Promise<AvatarWalletRecord> {
  assertAccount(context);
  const cleanId = cleanEventId(eventId);
  const safeAmount =
    typeof amount === "number" && Number.isFinite(amount)
      ? Math.trunc(amount)
      : 0;
  if (!cleanId || safeAmount <= 0) {
    return readAvatarWallet();
  }

  const op = trackAccountWork(walletMutationQueue.then(async () => {
    const database = await getProgressDatabase(context);
    const transaction = progressTransaction(database, WALLET_STORE, "readwrite");
    const store = transaction.objectStore(WALLET_STORE);
    const existing = (await requestResult(store.get(WALLET_KEY))) as
      | Partial<AvatarWalletRecord>
      | undefined;
    const current = normalizeWalletRecord(existing);

    const metadata = await requestResult(transaction.objectStore("accountSync").get("active"));
    if (current.processedCoinEvents[cleanId] || metadata?.walletOps?.[cleanId]) {
      await transactionDone(transaction);
      return current;
    }
    if (PERMANENT_COIN_EVENT_IDS.includes(cleanId) && metadata?.historicalRewardIds?.includes(cleanId)) {
      transaction.abort();
      throw new Error("O pagamento anterior desta recompensa não pôde ser confirmado. Seus dados foram preservados.");
    }

    const nextEarned = current.lifetimeCoinsEarned + safeAmount;
    const nextSpent = Math.min(current.lifetimeCoinsSpent, nextEarned);
    const nextCoins = nextEarned - nextSpent;
    const nextEvents = capProcessedCoinEvents([
      ...Object.keys(current.processedCoinEvents),
      cleanId,
    ]);

    const next: AvatarWalletRecord = {
      ...current,
      schemaVersion: WALLET_SCHEMA_VERSION,
      coins: nextCoins,
      lifetimeCoinsEarned: nextEarned,
      lifetimeCoinsSpent: nextSpent,
      processedCoinEvents: nextEvents,
      updatedAt: Math.max(Date.now(), current.updatedAt + 1),
    };

    recordWalletDelta(transaction, current, next);
    recordFieldIntents(transaction, { ...current.equipped }, { ...next.equipped }, "equipped");
    store.put(next);
    await transactionDone(transaction);
    announceWalletUpdated(true);
    return next;
  }));

  walletMutationQueue = op.then(
    () => undefined,
    () => undefined,
  );
  return op;
}

export async function completeStarterMission(
  missionId: StarterMissionId,
  context: AccountContext = captureAccount(),
): Promise<AvatarWalletRecord> {
  const mission = STARTER_MISSIONS.find((item) => item.id === missionId);
  if (!mission) {
    return readAvatarWallet();
  }
  return grantCoins(`starter:${mission.id}`, mission.rewardCoins, context);
}

export async function purchaseAvatarItem(
  itemId: string,
): Promise<PurchaseAvatarResult> {
  const maybeBundle = getAvatarItem(itemId);
  if (maybeBundle && isBundleCatalogItem(maybeBundle)) {
    return purchaseAvatarBundle(maybeBundle.id);
  }
  const context = captureAccount();
  const op = trackAccountWork(walletMutationQueue.then(async () => {
    const database = await getProgressDatabase(context);
    const transaction = progressTransaction(database, WALLET_STORE, "readwrite");
    const store = transaction.objectStore(WALLET_STORE);
    const existing = (await requestResult(store.get(WALLET_KEY))) as
      | Partial<AvatarWalletRecord>
      | undefined;
    const current = normalizeWalletRecord(existing);

    const item = getAvatarItem(itemId);
    if (!item) {
      await transactionDone(transaction);
      return { ok: false, reason: "not_found" as const, wallet: current };
    }
    if (item.comingSoon || item.retired) {
      await transactionDone(transaction);
      return { ok: false, reason: "coming_soon" as const, wallet: current };
    }
    if (isFreeStarterCatalogItem(item) || current.ownedItemIds.includes(item.id)) {
      await transactionDone(transaction);
      return { ok: false, reason: "already_owned" as const, wallet: current };
    }
    if (current.coins < item.price) {
      await transactionDone(transaction);
      return {
        ok: false,
        reason: "insufficient_coins" as const,
        wallet: current,
      };
    }

    const nextSpent = current.lifetimeCoinsSpent + item.price;
    const nextCoins = current.lifetimeCoinsEarned - nextSpent;
    const nextOwned = sanitizeOwnedItemIds([...current.ownedItemIds, item.id]);

    const next: AvatarWalletRecord = {
      ...current,
      schemaVersion: WALLET_SCHEMA_VERSION,
      coins: nextCoins,
      lifetimeCoinsSpent: nextSpent,
      ownedItemIds: nextOwned,
      updatedAt: Math.max(Date.now(), current.updatedAt + 1),
    };

    recordWalletDelta(transaction, current, next, { itemId: item.id, componentIds: [item.id] });
    recordFieldIntents(transaction, { ...current.equipped }, { ...next.equipped }, "equipped");
    store.put(next);
    await transactionDone(transaction);
    announceWalletUpdated(true);
    return { ok: true, wallet: next };
  }));

  walletMutationQueue = op.then(
    () => undefined,
    () => undefined,
  );
  return op;
}

/**
 * Atomically purchases all unowned pieces of a modular bundle at the discounted
 * missing-items price, appends only missing piece IDs to `ownedItemIds`, and
 * equips all bundle pieces into their real slots (zero Firestore schema changes).
 */
export async function purchaseAvatarBundle(
  bundleId: string,
): Promise<PurchaseAvatarResult> {
  const context = captureAccount();
  const op = trackAccountWork(walletMutationQueue.then(async () => {
    const database = await getProgressDatabase(context);
    const transaction = progressTransaction(database, WALLET_STORE, "readwrite");
    const store = transaction.objectStore(WALLET_STORE);
    const existing = (await requestResult(store.get(WALLET_KEY))) as
      | Partial<AvatarWalletRecord>
      | undefined;
    const current = normalizeWalletRecord(existing);

    const bundle = getAvatarItem(bundleId);
    const pricing = getBundlePricing(bundle, current.ownedItemIds);
    if (!bundle || !pricing) {
      await transactionDone(transaction);
      return { ok: false, reason: "not_found" as const, wallet: current };
    }
    if (bundle.comingSoon || bundle.retired) {
      await transactionDone(transaction);
      return { ok: false, reason: "coming_soon" as const, wallet: current };
    }
    if (pricing.isFullyOwned) {
      await transactionDone(transaction);
      return { ok: false, reason: "already_owned" as const, wallet: current };
    }
    if (current.coins < pricing.effectivePrice) {
      await transactionDone(transaction);
      return {
        ok: false,
        reason: "insufficient_coins" as const,
        wallet: current,
      };
    }

    const firstAvatarEventId = "starter:mission-first-avatar";
    const firstAvatarReward =
      STARTER_MISSIONS.find((m) => m.id === "mission-first-avatar")
        ?.rewardCoins ?? 25;
    const shouldAwardFirstAvatar =
      !current.processedCoinEvents[firstAvatarEventId] && await canGrantOneTime(transaction, firstAvatarEventId);

    const nextEarned =
      current.lifetimeCoinsEarned +
      (shouldAwardFirstAvatar ? firstAvatarReward : 0);
    const nextSpent = current.lifetimeCoinsSpent + pricing.effectivePrice;
    const nextCoins = Math.max(0, nextEarned - nextSpent);
    const nextOwned = sanitizeOwnedItemIds([
      ...current.ownedItemIds,
      ...pricing.missingIds,
    ]);
    const nextEquipped: AvatarLoadout = { ...current.equipped };
    for (const pieceId of pricing.itemIds) {
      const piece = getAvatarItem(pieceId);
      if (piece && !piece.comingSoon) {
        nextEquipped[piece.slot] = piece.id;
      }
    }
    const nextEvents = shouldAwardFirstAvatar
      ? capProcessedCoinEvents([
          ...Object.keys(current.processedCoinEvents),
          firstAvatarEventId,
        ])
      : current.processedCoinEvents;

    const next: AvatarWalletRecord = {
      ...current,
      schemaVersion: WALLET_SCHEMA_VERSION,
      coins: nextCoins,
      lifetimeCoinsEarned: nextEarned,
      lifetimeCoinsSpent: nextSpent,
      ownedItemIds: nextOwned,
      equipped: sanitizeAvatarLoadout(nextEquipped, new Set(nextOwned)),
      processedCoinEvents: nextEvents,
      updatedAt: Math.max(Date.now(), current.updatedAt + 1),
    };

    recordWalletDelta(transaction, current, next, { itemId: bundle.id, componentIds: pricing.missingIds });
    recordFieldIntents(transaction, { ...current.equipped }, { ...next.equipped }, "equipped");
    store.put(next);
    await transactionDone(transaction);
    announceWalletUpdated(true);
    return { ok: true, wallet: next };
  }));

  walletMutationQueue = op.then(
    () => undefined,
    () => undefined,
  );
  return op;
}

/**
 * Equips or unequips all component pieces of an owned modular bundle into their
 * real slots (`hair`, `accessory`, `outfit`, `shoes`).
 */
export async function equipAvatarBundle(
  bundleId: string,
  equip: boolean,
): Promise<AvatarWalletRecord> {
  const context = captureAccount();
  const op = trackAccountWork(walletMutationQueue.then(async () => {
    const database = await getProgressDatabase(context);
    const transaction = progressTransaction(database, WALLET_STORE, "readwrite");
    const store = transaction.objectStore(WALLET_STORE);
    const existing = (await requestResult(store.get(WALLET_KEY))) as
      | Partial<AvatarWalletRecord>
      | undefined;
    const current = normalizeWalletRecord(existing);

    const bundle = getAvatarItem(bundleId);
    const pricing = getBundlePricing(bundle, current.ownedItemIds);
    if (!bundle || !pricing || bundle.comingSoon || bundle.retired) {
      await transactionDone(transaction);
      return current;
    }
    if (equip && !pricing.isFullyOwned) {
      await transactionDone(transaction);
      return current;
    }

    const nextEquipped: AvatarLoadout = { ...current.equipped };
    for (const pieceId of pricing.itemIds) {
      const piece = getAvatarItem(pieceId);
      if (!piece || piece.comingSoon) continue;
      if (equip) {
        nextEquipped[piece.slot] = piece.id;
      } else if (nextEquipped[piece.slot] === piece.id) {
        nextEquipped[piece.slot] = null;
      }
    }

    const firstAvatarEventId = "starter:mission-first-avatar";
    const firstAvatarReward =
      STARTER_MISSIONS.find((m) => m.id === "mission-first-avatar")
        ?.rewardCoins ?? 25;
    const shouldAwardFirstAvatar =
      equip && !current.processedCoinEvents[firstAvatarEventId] && await canGrantOneTime(transaction, firstAvatarEventId);

    if (
      loadoutsEqual(current.equipped, nextEquipped) &&
      !shouldAwardFirstAvatar
    ) {
      await transactionDone(transaction);
      return current;
    }

    const nextEarned =
      current.lifetimeCoinsEarned +
      (shouldAwardFirstAvatar ? firstAvatarReward : 0);
    const nextSpent = Math.min(current.lifetimeCoinsSpent, nextEarned);
    const nextCoins = nextEarned - nextSpent;
    const nextEvents = shouldAwardFirstAvatar
      ? capProcessedCoinEvents([
          ...Object.keys(current.processedCoinEvents),
          firstAvatarEventId,
        ])
      : current.processedCoinEvents;

    const next: AvatarWalletRecord = {
      ...current,
      schemaVersion: WALLET_SCHEMA_VERSION,
      coins: nextCoins,
      lifetimeCoinsEarned: nextEarned,
      lifetimeCoinsSpent: nextSpent,
      equipped: sanitizeAvatarLoadout(
        nextEquipped,
        new Set(current.ownedItemIds),
      ),
      processedCoinEvents: nextEvents,
      updatedAt: Math.max(Date.now(), current.updatedAt + 1),
    };

    recordWalletDelta(transaction, current, next);
    recordFieldIntents(transaction, { ...current.equipped }, { ...next.equipped }, "equipped");
    store.put(next);
    await transactionDone(transaction);
    announceWalletUpdated(true);
    return next;
  }));

  walletMutationQueue = op.then(
    () => undefined,
    () => undefined,
  );
  return op;
}

export async function updateAvatarBase(
  field: AvatarBaseField,
  value: AvatarBodyType | AvatarSkinTone | AvatarEyeStyle,
): Promise<AvatarWalletRecord> {
  const context = captureAccount();
  const op = trackAccountWork(walletMutationQueue.then(async () => {
    const database = await getProgressDatabase(context);
    const transaction = progressTransaction(database, WALLET_STORE, "readwrite");
    const store = transaction.objectStore(WALLET_STORE);
    const existing = (await requestResult(store.get(WALLET_KEY))) as
      | Partial<AvatarWalletRecord>
      | undefined;
    const current = normalizeWalletRecord(existing);

    const valid =
      (field === "bodyType" && isValidAvatarBodyType(value)) ||
      (field === "skinTone" && isValidAvatarSkinTone(value)) ||
      (field === "eyes" && isValidAvatarEyeStyle(value));
    if (!valid) {
      await transactionDone(transaction);
      return current;
    }

    const firstAvatarEventId = "starter:mission-first-avatar";
    const firstAvatarReward =
      STARTER_MISSIONS.find((m) => m.id === "mission-first-avatar")
        ?.rewardCoins ?? 25;
    const shouldAwardFirstAvatar =
      !current.processedCoinEvents[firstAvatarEventId] && await canGrantOneTime(transaction, firstAvatarEventId);

    if (current.equipped[field] === value && !shouldAwardFirstAvatar) {
      await transactionDone(transaction);
      return current;
    }

    const nextEarned =
      current.lifetimeCoinsEarned +
      (shouldAwardFirstAvatar ? firstAvatarReward : 0);
    const nextSpent = Math.min(current.lifetimeCoinsSpent, nextEarned);
    const nextCoins = nextEarned - nextSpent;
    const nextEquipped: AvatarLoadout = {
      ...current.equipped,
      [field]: value,
    };
    const nextEvents = shouldAwardFirstAvatar
      ? capProcessedCoinEvents([
          ...Object.keys(current.processedCoinEvents),
          firstAvatarEventId,
        ])
      : current.processedCoinEvents;

    const next: AvatarWalletRecord = {
      ...current,
      schemaVersion: WALLET_SCHEMA_VERSION,
      coins: nextCoins,
      lifetimeCoinsEarned: nextEarned,
      lifetimeCoinsSpent: nextSpent,
      equipped: nextEquipped,
      processedCoinEvents: nextEvents,
      updatedAt: Math.max(Date.now(), current.updatedAt + 1),
    };

    recordWalletDelta(transaction, current, next);
    recordFieldIntents(transaction, { ...current.equipped }, { ...next.equipped }, "equipped");
    store.put(next);
    await transactionDone(transaction);
    announceWalletUpdated(true);
    return next;
  }));

  walletMutationQueue = op.then(
    () => undefined,
    () => undefined,
  );
  return op;
}

export async function equipAvatarItem(
  slot: AvatarSlot,
  itemId: string | null,
): Promise<AvatarWalletRecord> {
  const context = captureAccount();
  const op = trackAccountWork(walletMutationQueue.then(async () => {
    const database = await getProgressDatabase(context);
    const transaction = progressTransaction(database, WALLET_STORE, "readwrite");
    const store = transaction.objectStore(WALLET_STORE);
    const existing = (await requestResult(store.get(WALLET_KEY))) as
      | Partial<AvatarWalletRecord>
      | undefined;
    const current = normalizeWalletRecord(existing);

    // Stored value: hair styles carry a colour suffix; a style picked without one keeps the colour worn now.
    let value: string | null = null;
    if (itemId !== null) {
      const { styleId, color } =
        slot === "hair" ? parseHairValue(itemId) : { styleId: itemId, color: null };
      const item = getAvatarItem(styleId);
      if (
        !item ||
        item.comingSoon ||
        item.retired ||
        item.slot !== slot ||
        isBundleCatalogItem(item)
      ) {
        await transactionDone(transaction);
        return current;
      }
      if (
        !isFreeStarterCatalogItem(item) &&
        !current.ownedItemIds.includes(item.id)
      ) {
        await transactionDone(transaction);
        return current;
      }
      value = item.defaultHairColor
        ? formatHairValue(item.id, color ?? parseHairValue(current.equipped.hair).color)
        : item.id;
    }

    const firstAvatarEventId = "starter:mission-first-avatar";
    const firstAvatarReward =
      STARTER_MISSIONS.find((m) => m.id === "mission-first-avatar")
        ?.rewardCoins ?? 25;
    const shouldAwardFirstAvatar =
      itemId !== null && !current.processedCoinEvents[firstAvatarEventId] && await canGrantOneTime(transaction, firstAvatarEventId);

    if (current.equipped[slot] === value && !shouldAwardFirstAvatar) {
      await transactionDone(transaction);
      return current;
    }

    const nextEarned =
      current.lifetimeCoinsEarned +
      (shouldAwardFirstAvatar ? firstAvatarReward : 0);
    const nextSpent = Math.min(current.lifetimeCoinsSpent, nextEarned);
    const nextCoins = nextEarned - nextSpent;
    const nextEquipped: AvatarLoadout = {
      ...current.equipped,
      [slot]: value,
    };
    const nextEvents = shouldAwardFirstAvatar
      ? capProcessedCoinEvents([
          ...Object.keys(current.processedCoinEvents),
          firstAvatarEventId,
        ])
      : current.processedCoinEvents;

    const next: AvatarWalletRecord = {
      ...current,
      schemaVersion: WALLET_SCHEMA_VERSION,
      coins: nextCoins,
      lifetimeCoinsEarned: nextEarned,
      lifetimeCoinsSpent: nextSpent,
      equipped: nextEquipped,
      processedCoinEvents: nextEvents,
      updatedAt: Math.max(Date.now(), current.updatedAt + 1),
    };

    recordWalletDelta(transaction, current, next);
    recordFieldIntents(transaction, { ...current.equipped }, { ...next.equipped }, "equipped");
    store.put(next);
    await transactionDone(transaction);
    announceWalletUpdated(true);
    return next;
  }));

  walletMutationQueue = op.then(
    () => undefined,
    () => undefined,
  );
  return op;
}

/**
 * Atomically merges incoming remote wallet state into IndexedDB inside the
 * serialized `walletMutationQueue` using read-merge-write (no `store.clear()`),
 * so concurrent local coin grants or purchases during network RTT are never lost.
 */
export async function mergeRemoteWalletIntoLocal(
  remote: RemoteAvatarWalletState,
): Promise<AvatarWalletRecord> {
  const context = captureAccount();
  const op = trackAccountWork(walletMutationQueue.then(async () => {
    const database = await getProgressDatabase(context);
    const transaction = progressTransaction(database, WALLET_STORE, "readwrite");
    const store = transaction.objectStore(WALLET_STORE);
    const existing = (await requestResult(store.get(WALLET_KEY))) as
      | Partial<AvatarWalletRecord>
      | undefined;
    const current = normalizeWalletRecord(existing);

    const { merged, changedLocal } = mergeWalletStates(current, remote);

    if (changedLocal) {
      store.put(merged);
    }

    await transactionDone(transaction);
    if (changedLocal) {
      announceWalletUpdated(false);
    }
    return merged;
  }));

  walletMutationQueue = op.then(
    () => undefined,
    () => undefined,
  );
  return op;
}

export async function clearLocalAvatarWallet(): Promise<void> {
  const context = captureAccount();
  const op = trackAccountWork(walletMutationQueue.then(async () => {
    const database = await getProgressDatabase(context);
    const transaction = progressTransaction(database, WALLET_STORE, "readwrite");
    transaction.objectStore(WALLET_STORE).clear();
    await transactionDone(transaction);
    announceWalletUpdated(false);
  }));

  walletMutationQueue = op.then(
    () => undefined,
    () => undefined,
  );
  return op;
}

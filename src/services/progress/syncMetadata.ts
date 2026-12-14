export const SYNC_STORE = "accountSync";
export type SyncFamily = "engagement" | "wallet" | "srs" | "progress";
export interface FieldIntent { revision: string; expectedRemoteValue: unknown; desiredValue: unknown }
export interface XpEvent { amount: number; weekKey: string; monthKey: string; recorded?: true }
export interface WalletOperation {
  earned: number; spent: number; owned: string[]; recorded?: true;
  purchase?: { itemId: string; componentIds: string[] };
}
export interface ProjectionTarget { totalXp: number; periodXp: number }
export type QuarantineReason = "ambiguous_commit" | "permanent_rejection";
export interface QuarantinedOperation {
  id: string;
  kind: "xp" | "wallet";
  reason: QuarantineReason;
  quarantinedAt: number;
  payload: XpEvent | WalletOperation;
  errorCode?: string;
}
export interface SyncMetadata {
  key: "active";
  revision: string;
  hydrated: boolean;
  pending: Partial<Record<SyncFamily, string>>;
  intents: Record<string, FieldIntent>;
  xpEvents?: Record<string, XpEvent>;
  walletOps?: Record<string, WalletOperation>;
  attempted?: { xp: Record<string, string>; wallet: Record<string, string> };
  quarantined?: QuarantinedOperation[];
  quarantineNotice?: boolean;
  projections?: Record<string, ProjectionTarget>;
  oneTimePolicy?: 1;
  historicalRewardIds?: string[];
  deferredPeriods?: Record<string, unknown>;
}
const metadataUpdates = new WeakMap<IDBTransaction, { current?: SyncMetadata; updates: ((metadata: SyncMetadata) => void)[] }>();
function updateMetadata(transaction: IDBTransaction, update: (metadata: SyncMetadata) => void) {
  const store = transaction.objectStore(SYNC_STORE);
  const existing = metadataUpdates.get(transaction);
  if (existing?.current) { update(existing.current); store.put(existing.current); return; }
  if (existing) { existing.updates.push(update); return; }
  const entry: { current?: SyncMetadata; updates: ((metadata: SyncMetadata) => void)[] } = { updates: [update] };
  metadataUpdates.set(transaction, entry);
  const request = store.get("active");
  request.onsuccess = () => {
    const metadata: SyncMetadata = request.result ?? emptySyncMetadata();
    entry.current = metadata;
    entry.updates.forEach(operation => operation(metadata));
    store.put(metadata);
  };
}
export function recordXpDelta(transaction: IDBTransaction, before: { totalXp: number; processedEvents: Record<string, true> }, after: { totalXp: number; processedEvents: Record<string, true>; league: { weekKey: string }; monthKey?: string }) {
  const amount = Math.max(0, after.totalXp - before.totalXp);
  const ids = Object.keys(after.processedEvents).filter(id => !before.processedEvents[id]);
  if (!amount || !ids.length) return;
  updateMetadata(transaction, metadata => {
    metadata.xpEvents ??= {};
    // Each production engagement mutation has one deduplicated activity identifier.
    metadata.xpEvents[ids[0]] = { amount, weekKey: after.league.weekKey, monthKey: after.monthKey ?? "", recorded: true };
  });
}
export function recordWalletDelta(transaction: IDBTransaction,
  before: { lifetimeCoinsEarned: number; lifetimeCoinsSpent: number; ownedItemIds: string[]; processedCoinEvents: Record<string, true> },
  after: typeof before, purchase?: WalletOperation["purchase"]) {
  const earned = Math.max(0, after.lifetimeCoinsEarned - before.lifetimeCoinsEarned);
  const spent = Math.max(0, after.lifetimeCoinsSpent - before.lifetimeCoinsSpent);
  if (!earned && !spent) return;
  const ids = Object.keys(after.processedCoinEvents).filter(id => !before.processedCoinEvents[id]);
  updateMetadata(transaction, metadata => {
    metadata.walletOps ??= {};
    if (earned) {
      if (ids.length !== 1) throw new Error("Cada recompensa precisa de seu próprio identificador.");
      metadata.walletOps[ids[0]] = { earned, spent: 0, owned: [], recorded: true };
    }
    let remaining = spent;
    while (remaining > 0) {
      const amount = Math.min(remaining, 2000);
      remaining -= amount;
      metadata.walletOps[`purchase:${crypto.randomUUID()}`] = { earned: 0, spent: amount,
        owned: remaining === 0 ? after.ownedItemIds.filter(id => !before.ownedItemIds.includes(id)) : [],
        recorded: true, ...(purchase && spent <= 2000 ? { purchase } : {}) };
    }
  });
}
export const emptySyncMetadata = (): SyncMetadata => ({
  key: "active", revision: "fresh", hydrated: false, pending: {}, intents: {},
});
export function progressTransaction(database: IDBDatabase, names: string | string[], mode: IDBTransactionMode): IDBTransaction {
  const stores = typeof names === "string" ? [names] : names;
  if (mode === "readonly") return database.transaction(stores, mode);
  const transaction = database.transaction([...new Set([...stores, SYNC_STORE])], mode);
  updateMetadata(transaction, metadata => {
    metadata.revision = crypto.randomUUID();
    for (const name of stores) {
      const family: SyncFamily = name === "engagement" ? "engagement"
        : name === "avatarWallet" ? "wallet" : name === "srsItems" ? "srs" : "progress";
      metadata.pending[family] = metadata.revision;
    }
  });
  return transaction;
}
export function recordFieldIntents(transaction: IDBTransaction, before: Record<string, unknown>, after: Record<string, unknown>, prefix: string) {
  const changed = Object.keys(after).filter(key => JSON.stringify(before[key]) !== JSON.stringify(after[key]));
  if (!changed.length) return;
  updateMetadata(transaction, metadata => {
    for (const key of changed) {
      const name = `${prefix}.${key}`;
      metadata.intents[name] = {
        revision: crypto.randomUUID(),
        expectedRemoteValue: name in metadata.intents ? metadata.intents[name].expectedRemoteValue : before[key],
        desiredValue: after[key],
      };
    }
  });
}

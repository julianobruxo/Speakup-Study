import { doc, runTransaction, serverTimestamp, type DocumentData } from "firebase/firestore";
import { getFirebaseServices } from "./config";
import { assertAccount, captureAccount, getAccountStatus, onAccountInvalidated, setAccountPhase, type AccountContext } from "../progress/accountSession";
import { ENGAGEMENT_STORE, getProgressDatabase, SRS_STORE, WALLET_STORE } from "../progress/localProgress";
import { DEFAULT_PROFILE, getMonthKey, getWeekKey, newState, ALLOWED_AVATAR_IDS, ALLOWED_AVATAR_TONES, type EngagementRecord } from "../progress/engagement";
import { createDefaultAvatarWallet, sanitizeAvatarLoadout, reconcileWalletOperations, retainCoinEventIds, PERMANENT_COIN_EVENT_IDS, WALLET_RECEIPT_CHUNK, type AvatarWalletRecord } from "../progress/avatarWallet";
import { mergeSrsMaps, sanitizeSrsRecord, type SrsItemRecord } from "../progress/spacedRepetition";
import { emptySyncMetadata, SYNC_STORE, type SyncMetadata, type ProjectionTarget, type QuarantinedOperation, type XpEvent } from "../progress/syncMetadata";
import { refreshGrammarCourseCache } from "../progress/grammarCourseProgress";

export type ServerRead = { status: "found"; value: DocumentData } | { status: "missing" } | { status: "error"; cause: unknown };
export type SyncResult = { status: "synced" | "partial_pending" | "failed"; message?: string };
type RemoteState = { user: DocumentData | null; wallet: DocumentData | null; srs: DocumentData | null; monthly: DocumentData | null; weekly: DocumentData | null };
class VisualConflictError extends Error {}
class CapacityError extends Error {}
class AmbiguousOperationError extends Error {}
const MAX_QUARANTINED_OPERATIONS = 50;
const QUARANTINE_NOTICE = "Algumas alterações pendentes não puderam ser confirmadas na nuvem e foram isoladas com segurança neste aparelho para evitar duplicidade.";
const NON_COMMITTED_RETRYABLE_CODES = new Set(["aborted", "failed-precondition", "unauthenticated"]);
const PERMANENT_REJECTION_CODES = new Set(["permission-denied", "invalid-argument", "out-of-range"]);
function firestoreErrorCode(error: unknown): string {
  const raw = typeof (error as { code?: unknown })?.code === "string" ? (error as { code: string }).code : "";
  return raw.replace(/^firestore\//, "");
}
function classifyTransactionFailure(error: unknown, wroteInCallback: boolean): "non_committed_retryable" | "permanent_rejection" | "ambiguous" {
  if (error instanceof AmbiguousOperationError) return "ambiguous";
  if (!wroteInCallback) return "non_committed_retryable";
  const code = firestoreErrorCode(error);
  if (NON_COMMITTED_RETRYABLE_CODES.has(code)) return "non_committed_retryable";
  if (PERMANENT_REJECTION_CODES.has(code)) return "permanent_rejection";
  return "ambiguous";
}
function appendQuarantined(metadata: SyncMetadata, entry: QuarantinedOperation) {
  const existing = metadata.quarantined ?? [];
  const next = existing.filter(item => !(item.kind === entry.kind && item.id === entry.id));
  next.push(entry);
  metadata.quarantined = next.slice(-MAX_QUARANTINED_OPERATIONS);
  metadata.quarantineNotice = true;
}
function dispatchSyncUiEvents() {
  window.dispatchEvent(new Event("practice-progress-updated"));
  window.dispatchEvent(new Event("ingles-em-jogo-engagement-updated"));
  window.dispatchEvent(new Event("speakup-wallet-updated"));
}
function hasUnsettledAttemptedOps(local: LocalAccountState): boolean {
  for (const [id, event] of Object.entries(local.metadata.xpEvents ?? {})) {
    if (!event.recorded || local.metadata.attempted?.xp[id]) return true;
  }
  for (const [id, operation] of Object.entries(local.metadata.walletOps ?? {})) {
    if (!operation.recorded || local.metadata.attempted?.wallet[id]) return true;
  }
  return false;
}
export interface LocalAccountState {
  engagement: EngagementRecord;
  wallet: AvatarWalletRecord;
  srs: Record<string, SrsItemRecord>;
  metadata: SyncMetadata;
}
function stable(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => [key, stable(item)]));
  return value;
}
const same = (left: unknown, right: unknown): boolean => JSON.stringify(stable(left)) === JSON.stringify(stable(right));
const integer = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const timestamp = (value: unknown) => object(value) && typeof value.toMillis === "function";
const receiptIds = (value: unknown) => Array.isArray(value) && value.length <= 500 && value.every(id => typeof id === "string" && id.length > 0 && id.length <= 160);
const validVisual = (data: DocumentData) => typeof data.displayName === "string" && data.displayName.length > 0 && data.displayName.length <= 28 && ALLOWED_AVATAR_IDS.has(data.avatarId) && ALLOWED_AVATAR_TONES.has(data.avatarTone);
function validate(kind: keyof RemoteState, data: DocumentData) {
  if (!timestamp(data.updatedAt) && !(typeof data.updatedAt === "string" && data.updatedAt.length > 0 && data.updatedAt.length <= 64)) return false;
  if (kind === "user") return validVisual(data) && integer(data.totalXp) && data.totalXp <= 10000000 && integer(data.weeklyXp) && data.weeklyXp <= 100000 &&
    data.weeklyXp <= data.totalXp && /^\d{4}-\d{2}-\d{2}$/.test(data.weekKey) && receiptIds(data.processedEventIds);
  if (kind === "wallet") return data.schemaVersion === 1 && integer(data.coins) && integer(data.lifetimeCoinsEarned) && integer(data.lifetimeCoinsSpent) &&
    data.coins === data.lifetimeCoinsEarned - data.lifetimeCoinsSpent && Array.isArray(data.ownedItemIds) && data.ownedItemIds.length <= 100 &&
    data.ownedItemIds.every((id: unknown) => typeof id === "string") && object(data.equipped) &&
    data.coins <= 1000000 && data.lifetimeCoinsEarned <= 1000000 && data.lifetimeCoinsSpent <= 1000000 &&
    same(sanitizeAvatarLoadout(data.equipped, new Set(data.ownedItemIds)), data.equipped) && receiptIds(data.processedCoinEventIds);
  if (kind === "srs") return data.schemaVersion === 1 && object(data.items) && Object.keys(data.items).length <= 700 &&
    Object.entries(data.items).every(([id, value]) => !!sanitizeSrsRecord(id, value));
  if (!validVisual(data) || !integer(data.totalXp) || data.totalXp > 10000000) return false;
  if (kind === "weekly") return integer(data.weeklyXp) && data.weeklyXp <= 100000 && data.weeklyXp <= data.totalXp && /^\d{4}-\d{2}-\d{2}$/.test(data.weekKey);
  return integer(data.monthlyXp) && data.monthlyXp <= 500000 && data.monthlyXp <= data.totalXp && /^\d{4}-\d{2}$/.test(data.monthKey) && timestamp(data.xpUpdatedAt);
}
function references(context: AccountContext) {
  const services = getFirebaseServices();
  if (!services || services.auth.currentUser?.uid !== context.uid || (services.auth.currentUser.isAnonymous || !services.auth.currentUser.providerData.some(info => info.providerId === "google.com" || info.providerId === "password"))) throw new Error("Entre com Google ou e-mail e senha para continuar.");
  const weekKey = getWeekKey(), monthKey = getMonthKey();
  return { services, weekKey, monthKey, refs: {
    user: doc(services.db, "users", context.uid), wallet: doc(services.db, "users", context.uid, "wallet", "avatar"),
    srs: doc(services.db, "users", context.uid, "srs", "intro"), monthly: doc(services.db, "leaderboard_monthly", monthKey, "entries", context.uid),
    weekly: doc(services.db, "leaderboard_weekly", weekKey, "entries", context.uid),
  } };
}
export async function readCloudAccount(context: AccountContext): Promise<RemoteState> {
  const { refs, services, weekKey, monthKey } = references(context);
  const kinds = ["user", "wallet", "srs", "monthly", "weekly"] as const;
  const remote = await runTransaction(services.db, async tx => {
    const reads: ServerRead[] = await Promise.all(kinds.map(async kind => {
      const snapshot = await tx.get(refs[kind]);
      if (!snapshot.exists()) return { status: "missing" };
      const value = snapshot.data();
      return validate(kind, value) ? { status: "found", value } : { status: "error", cause: new Error(`Dados inválidos: ${kind}`) };
    }));
    const result: RemoteState = { user: null, wallet: null, srs: null, monthly: null, weekly: null };
    reads.forEach((read, index) => {
      if (read.status === "error") throw read.cause;
      result[kinds[index]] = read.status === "found" ? read.value : null;
    });
    if (!result.user && kinds.some(kind => kind !== "user" && result[kind])) throw new Error("A conta tem dados parciais na nuvem. Seus dados foram preservados; tente novamente ou procure a escola.");
    assertAccount(context);
    if (getWeekKey() !== weekKey || getMonthKey() !== monthKey || services.auth.currentUser?.uid !== context.uid) throw new Error("A sessão ou o período mudou durante o carregamento. Tente novamente.");
    return result;
  });
  assertAccount(context);
  if (services.auth.currentUser?.uid !== context.uid || getWeekKey() !== weekKey || getMonthKey() !== monthKey) throw new Error("A sessão ou o período mudou durante o carregamento. Tente novamente.");
  return remote;
}
export function idbResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
}
export function idbDone(transaction: IDBTransaction): Promise<void> {
  const done = new Promise<void>((resolve, reject) => { transaction.oncomplete = () => resolve(); transaction.onabort = transaction.onerror = () => reject(transaction.error ?? new Error("Falha no armazenamento local.")); });
  // A request can throw synchronously before its caller reaches await done.
  // Keep the original rejecting promise available to that caller.
  void done.catch(() => undefined);
  return done;
}
export async function readLocalAccount(context: AccountContext): Promise<LocalAccountState> {
  const database = await getProgressDatabase(context);
  const tx = database.transaction([ENGAGEMENT_STORE, WALLET_STORE, SRS_STORE, SYNC_STORE], "readonly");
  const done = idbDone(tx);
  const [engagement, wallet, items, metadata] = await Promise.all([
    idbResult<EngagementRecord | undefined>(tx.objectStore(ENGAGEMENT_STORE).get("local-player")),
    idbResult<AvatarWalletRecord | undefined>(tx.objectStore(WALLET_STORE).get("local-player")),
    idbResult<SrsItemRecord[]>(tx.objectStore(SRS_STORE).getAll()),
    idbResult<SyncMetadata | undefined>(tx.objectStore(SYNC_STORE).get("active")),
  ]);
  await done;
  assertAccount(context);
  return { engagement: engagement ?? { key: "local-player", profile: { ...DEFAULT_PROFILE }, state: { ...newState(), migrationVersion: 1 } },
    wallet: wallet ?? createDefaultAvatarWallet(), srs: Object.fromEntries(items.map(item => [item.itemId, item])), metadata: metadata ?? emptySyncMetadata() };
}
type PreparedProjectionDelta = { existed: boolean; deltaTotal: number; deltaPeriod: number; target: ProjectionTarget };
const emptyRemoteWallet = () => ({
  lifetimeCoinsEarned: 0,
  lifetimeCoinsSpent: 0,
  ownedItemIds: [] as string[],
  processedCoinEventIds: [] as string[],
  equipped: createDefaultAvatarWallet().equipped,
});
function revertPreparedProjections(
  current: SyncMetadata,
  preparedRevision: string,
  previousProjections: Record<string, ProjectionTarget> | undefined,
  addedProjections: Record<string, PreparedProjectionDelta>,
) {
  if (current.revision === preparedRevision) {
    if (previousProjections) current.projections = structuredClone(previousProjections);
    else delete current.projections;
    return;
  }
  if (!current.projections) return;
  for (const [period, info] of Object.entries(addedProjections)) {
    const existing = current.projections[period];
    if (!existing) continue;
    if (!info.existed && same(existing, info.target)) {
      delete current.projections[period];
      continue;
    }
    const nextTotal = Math.max(0, existing.totalXp - info.deltaTotal);
    const nextPeriod = Math.min(nextTotal, Math.max(0, existing.periodXp - info.deltaPeriod));
    current.projections[period] = { totalXp: nextTotal, periodXp: nextPeriod };
  }
}
function cascadeQuarantineUnaffordableWalletOps(
  metadata: SyncMetadata,
  remoteWallet: RemoteState["wallet"],
  reason: "ambiguous_commit" | "permanent_rejection",
  errorCode?: string,
) {
  const baseline = remoteWallet ?? emptyRemoteWallet();
  let walletState = {
    lifetimeCoinsEarned: baseline.lifetimeCoinsEarned,
    lifetimeCoinsSpent: baseline.lifetimeCoinsSpent,
    ownedItemIds: [...baseline.ownedItemIds],
    processedCoinEventIds: [...baseline.processedCoinEventIds],
  };
  const quarantinedOwned = new Set<string>();
  let cascaded = false;
  for (const [id, operation] of Object.entries(metadata.walletOps ?? {})) {
    try {
      const next = reconcileWalletOperations(walletState, { [id]: operation });
      walletState = {
        lifetimeCoinsEarned: next.earned,
        lifetimeCoinsSpent: next.spent,
        ownedItemIds: next.owned,
        processedCoinEventIds: walletState.processedCoinEventIds,
      };
    } catch {
      appendQuarantined(metadata, { id, kind: "wallet", reason, quarantinedAt: Date.now(), payload: operation, ...(errorCode ? { errorCode } : {}) });
      operation.owned.forEach(itemId => quarantinedOwned.add(itemId));
      delete metadata.walletOps![id];
      if (metadata.attempted?.wallet) delete metadata.attempted.wallet[id];
      cascaded = true;
    }
  }
  return { cascaded, quarantinedOwned };
}
function reconcileJournaledOperations(result: LocalAccountState, remote: RemoteState, weekKey: string, monthKey: string) {
  const quarantinedXp: XpEvent[] = [];
  const attemptedQuarantinedXp: XpEvent[] = [];
  let clearedAnyXp = false;
  for (const [id, event] of Object.entries(result.metadata.xpEvents ?? {})) {
    const confirmed = !!remote.user?.processedEventIds.includes(id);
    const wasAttempted = !!result.metadata.attempted?.xp[id];
    const attemptedOrUnrecorded = !event.recorded || wasAttempted;
    if (!attemptedOrUnrecorded) continue;
    if (confirmed) {
      if (event.monthKey !== monthKey || event.weekKey !== weekKey) {
        result.metadata.deferredPeriods ??= {};
        result.metadata.deferredPeriods[id] = event;
      }
      delete result.metadata.xpEvents![id];
      if (result.metadata.attempted?.xp) delete result.metadata.attempted.xp[id];
      clearedAnyXp = true;
      continue;
    }
    appendQuarantined(result.metadata, { id, kind: "xp", reason: "ambiguous_commit", quarantinedAt: Date.now(), payload: event });
    quarantinedXp.push(event);
    if (wasAttempted) attemptedQuarantinedXp.push(event);
    delete result.metadata.xpEvents![id];
    if (result.metadata.attempted?.xp) delete result.metadata.attempted.xp[id];
    clearedAnyXp = true;
  }
  if (result.metadata.attempted?.xp) {
    for (const id of Object.keys(result.metadata.attempted.xp)) {
      if (!result.metadata.xpEvents?.[id]) delete result.metadata.attempted.xp[id];
    }
  }
  if (clearedAnyXp && !Object.keys(result.metadata.xpEvents ?? {}).length) delete result.metadata.pending.engagement;
  if (quarantinedXp.length) {
    const quarantinedTotal = quarantinedXp.reduce((sum, event) => sum + event.amount, 0);
    const state = result.engagement.state;
    state.totalXp = Math.max(0, state.totalXp - quarantinedTotal);
    if (state.league.weekKey === weekKey) {
      const quarantinedWeek = quarantinedXp.filter(event => event.weekKey === weekKey).reduce((sum, event) => sum + event.amount, 0);
      state.weeklyXp = Math.max(0, state.weeklyXp - quarantinedWeek);
    }
    if (state.monthKey === monthKey) {
      const quarantinedMonth = quarantinedXp.filter(event => event.monthKey === monthKey).reduce((sum, event) => sum + event.amount, 0);
      state.monthlyXp = Math.max(0, (state.monthlyXp ?? 0) - quarantinedMonth);
    }
    if (attemptedQuarantinedXp.length && result.metadata.projections) {
      const attemptedTotal = attemptedQuarantinedXp.reduce((sum, event) => sum + event.amount, 0);
      const remoteTotal = remote.user?.totalXp ?? 0;
      for (const [period, target] of Object.entries(result.metadata.projections)) {
        const [kind, key] = period.split(":");
        const attemptedPeriod = attemptedQuarantinedXp.filter(event => (kind === "weekly" ? event.weekKey : event.monthKey) === key).reduce((sum, event) => sum + event.amount, 0);
        const remotePeriod = kind === "weekly"
          ? (remote.user?.weekKey === key ? remote.user.weeklyXp : 0)
          : (remote.monthly?.monthKey === key ? remote.monthly.monthlyXp : 0);
        const adjustedTotal = Math.max(remoteTotal, target.totalXp - attemptedTotal);
        const adjustedPeriod = Math.min(adjustedTotal, Math.max(remotePeriod, target.periodXp - attemptedPeriod));
        result.metadata.projections[period] = { totalXp: adjustedTotal, periodXp: adjustedPeriod };
      }
    }
  }
  let quarantinedWallet = false;
  let clearedAnyWallet = false;
  for (const [id, operation] of Object.entries(result.metadata.walletOps ?? {})) {
    const owned = !!operation.purchase?.componentIds.every(piece => remote.wallet?.ownedItemIds.includes(piece));
    const confirmed = !!remote.wallet?.processedCoinEventIds.includes(id) || owned;
    const attemptedOrUnrecorded = !operation.recorded || !!result.metadata.attempted?.wallet[id];
    if (!attemptedOrUnrecorded) continue;
    if (!confirmed) {
      appendQuarantined(result.metadata, { id, kind: "wallet", reason: "ambiguous_commit", quarantinedAt: Date.now(), payload: operation });
      quarantinedWallet = true;
    }
    delete result.metadata.walletOps![id];
    if (result.metadata.attempted?.wallet) delete result.metadata.attempted.wallet[id];
    clearedAnyWallet = true;
  }
  if (quarantinedWallet && Object.keys(result.metadata.walletOps ?? {}).length) {
    const { cascaded } = cascadeQuarantineUnaffordableWalletOps(result.metadata, remote.wallet, "ambiguous_commit");
    if (cascaded) clearedAnyWallet = true;
  }
  if (result.metadata.attempted?.wallet) {
    for (const id of Object.keys(result.metadata.attempted.wallet)) {
      if (!result.metadata.walletOps?.[id]) delete result.metadata.attempted.wallet[id];
    }
  }
  if (clearedAnyWallet && !Object.keys(result.metadata.walletOps ?? {}).length) delete result.metadata.pending.wallet;
  return { quarantinedXp, quarantinedWallet };
}
function reconcile(local: LocalAccountState, remote: RemoteState): LocalAccountState {
  const result = structuredClone(local);
  const state = result.engagement.state;
  const weekKey = getWeekKey(), monthKey = getMonthKey();
  assertLegacyUnambiguous(local, remote);
  const { quarantinedXp, quarantinedWallet } = reconcileJournaledOperations(result, remote, weekKey, monthKey);
  const { effectiveWeek, weeklyTarget, monthlyTarget } = projectionTargets(result, remote, {}, weekKey, monthKey);
  if (state.league.weekKey !== weekKey) { state.league.weekKey = weekKey; state.weeklyXp = 0; }
  if (state.monthKey !== monthKey) { state.monthKey = monthKey; state.monthlyXp = 0; }
  state.migrationVersion = 1;
  if (remote.user) {
    const pending = !!result.metadata.pending.engagement;
    const events = Object.entries(result.metadata.xpEvents ?? {}).filter(([id]) => !remote.user!.processedEventIds.includes(id)).map(([, event]) => event);
    state.totalXp = pending && result.metadata.xpEvents ? remote.user.totalXp + events.reduce((sum, event) => sum + event.amount, 0) : pending ? Math.max(state.totalXp, remote.user.totalXp) : remote.user.totalXp;
    const weekly = remote.user.weekKey === weekKey ? remote.user.weeklyXp : 0;
    state.weeklyXp = pending && result.metadata.xpEvents ? weekly + events.filter(event => event.weekKey === weekKey).reduce((sum, event) => sum + event.amount, 0) : pending ? Math.max(state.weeklyXp, weekly) : weekly;
    const monthly = monthlyTarget.periodXp;
    state.monthlyXp = pending && result.metadata.xpEvents ? monthly + events.filter(event => event.monthKey === monthKey).reduce((sum, event) => sum + event.amount, 0) : pending ? Math.max(state.monthlyXp ?? 0, monthly) : monthly;
    for (const key of ["displayName", "avatarId", "avatarTone"] as const) {
      if (!result.metadata.intents[`profile.${key}`]) Object.assign(result.engagement.profile, { [key]: remote.user[key] });
    }
    result.engagement.profile.avatarInitial = result.engagement.profile.displayName.charAt(0).toLocaleUpperCase("pt-BR");
    state.processedEvents = { ...state.processedEvents, ...Object.fromEntries(remote.user.processedEventIds.map((id: string) => [id, true])) };
  }
  if (remote.wallet || quarantinedWallet) {
    const incoming = remote.wallet ?? emptyRemoteWallet();
    const wallet = result.wallet;
    const reconciled = reconcileWalletOperations(incoming as Parameters<typeof reconcileWalletOperations>[0], result.metadata.walletOps ?? {});
    wallet.lifetimeCoinsEarned = reconciled.earned;
    wallet.lifetimeCoinsSpent = reconciled.spent;
    wallet.coins = wallet.lifetimeCoinsEarned - wallet.lifetimeCoinsSpent;
    wallet.ownedItemIds = reconciled.owned;
    wallet.processedCoinEvents = Object.fromEntries(retainCoinEventIds([...Object.keys(wallet.processedCoinEvents), ...incoming.processedCoinEventIds]).map(id => [id, true]));
    for (const key of Object.keys(incoming.equipped)) if (!result.metadata.intents[`equipped.${key}`]) Object.assign(wallet.equipped, { [key]: incoming.equipped[key] });
    if (quarantinedWallet) {
      const validOwned = new Set(wallet.ownedItemIds);
      for (const [field, intent] of Object.entries(result.metadata.intents)) {
        if (!field.startsWith("equipped.")) continue;
        const slot = field.slice("equipped.".length) as keyof AvatarWalletRecord["equipped"];
        const checked = sanitizeAvatarLoadout({ ...wallet.equipped, [slot]: intent.desiredValue }, validOwned);
        if (!same(checked[slot], intent.desiredValue)) {
          delete result.metadata.intents[field];
          Object.assign(wallet.equipped, { [slot]: incoming.equipped[slot] });
        }
      }
      wallet.equipped = sanitizeAvatarLoadout(wallet.equipped, validOwned);
    }
  }
  if (remote.srs) result.srs = mergeSrsMaps(local.srs, remote.srs.items).merged;
  if (remote.user) {
    const incomplete: Record<string, ProjectionTarget> = {};
    if (effectiveWeek === weekKey && (!remote.weekly || remote.weekly.weekKey !== weekKey || remote.weekly.totalXp < weeklyTarget.totalXp || remote.weekly.weeklyXp < weeklyTarget.periodXp)) incomplete[`weekly:${weekKey}`] = weeklyTarget;
    if (!remote.monthly || remote.monthly.monthKey !== monthKey || remote.monthly.totalXp < monthlyTarget.totalXp || remote.monthly.monthlyXp < monthlyTarget.periodXp) incomplete[`monthly:${monthKey}`] = monthlyTarget;
    if (quarantinedXp.length && result.metadata.projections) {
      if (!(`weekly:${weekKey}` in incomplete)) delete result.metadata.projections[`weekly:${weekKey}`];
      if (!(`monthly:${monthKey}` in incomplete)) delete result.metadata.projections[`monthly:${monthKey}`];
    }
    retainProjectionTargets(result.metadata, incomplete);
  }
  if (!result.metadata.oneTimePolicy) {
    result.metadata.historicalRewardIds = remote.wallet ? PERMANENT_COIN_EVENT_IDS.filter(id => !remote.wallet!.processedCoinEventIds.includes(id) && !local.wallet.processedCoinEvents[id]) : [];
    result.metadata.oneTimePolicy = 1;
  }
  result.metadata.hydrated = true;
  return result;
}
async function installRemote(context: AccountContext, remote: RemoteState, expectedRevision: string) {
  if (!navigator.locks) throw new Error("Este navegador não permite coordenar abas com segurança. Use Chrome ou Safari atualizado.");
  await navigator.locks.request(`speakup-account:${context.uid}`, async () => {
    const database = await getProgressDatabase(context);
    // Read and install in one transaction: other tabs cannot slip a mutation between these operations.
    const tx = database.transaction([ENGAGEMENT_STORE, WALLET_STORE, SRS_STORE, SYNC_STORE], "readwrite");
    const done = idbDone(tx);
    const [engagement, wallet, items, metadata] = await Promise.all([
      idbResult<EngagementRecord | undefined>(tx.objectStore(ENGAGEMENT_STORE).get("local-player")),
      idbResult<AvatarWalletRecord | undefined>(tx.objectStore(WALLET_STORE).get("local-player")),
      idbResult<SrsItemRecord[]>(tx.objectStore(SRS_STORE).getAll()),
      idbResult<SyncMetadata | undefined>(tx.objectStore(SYNC_STORE).get("active")),
    ]);
    const local: LocalAccountState = { engagement: engagement ?? { key: "local-player", profile: { ...DEFAULT_PROFILE }, state: newState() },
      wallet: wallet ?? createDefaultAvatarWallet(), srs: Object.fromEntries(items.map(item => [item.itemId, item])), metadata: metadata ?? emptySyncMetadata() };
    if (local.metadata.revision !== expectedRevision) {
      tx.abort(); await done.catch(() => undefined);
      throw new Error("LOCAL_REVISION_CHANGED");
    }
    const next = reconcile(local, remote);
    assertAccount(context);
    tx.objectStore(ENGAGEMENT_STORE).put(next.engagement);
    tx.objectStore(WALLET_STORE).put(next.wallet);
    Object.values(next.srs).forEach(item => tx.objectStore(SRS_STORE).put(item));
    tx.objectStore(SYNC_STORE).put(next.metadata);
    await done;
  });
}
const hydrations = new Map<string, Promise<void>>();
export function hydrateAccount(context: AccountContext): Promise<void> {
  const key = `${context.uid}:${context.generation}`;
  const previous = hydrations.get(key);
  if (previous) return previous;
  setAccountPhase(context, "loading_cloud");
  const work = refreshAccount(context).then(() => refreshGrammarCourseCache(context)).then(() => readLocalAccount(context)).then(local => {
    assertAccount(context);
    if (local.metadata.quarantineNotice) setAccountPhase(context, "ready", QUARANTINE_NOTICE, "quarantine");
    else setAccountPhase(context, "ready");
  }).catch(error => {
    hydrations.delete(key);
    if (getAccountStatus().context === context) setAccountPhase(context, "error", error instanceof Error ? error.message : "Não foi possível carregar a conta. Tente novamente.");
    throw error;
  });
  hydrations.set(key, work);
  return work;
}
async function refreshAccount(context: AccountContext) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const local = await readLocalAccount(context);
    const remote = await readCloudAccount(context);
    try { await installRemote(context, remote, local.metadata.revision); return; }
    catch (error) { if (!(error instanceof Error) || error.message !== "LOCAL_REVISION_CHANGED") throw error; }
  }
  throw new Error("A conta mudou em outra aba durante o carregamento. Tente novamente.");
}
function resolveVisual(local: LocalAccountState, prefix: string, remote: Record<string, unknown>, fallback: Record<string, unknown>, exists = true) {
  const value = { ...remote };
  for (const key of Object.keys(fallback)) {
    const intent = local.metadata.intents[`${prefix}.${key}`];
    if (!intent) { if (!(key in value)) value[key] = fallback[key]; continue; }
    if (exists && !same(remote[key], intent.expectedRemoteValue) && !same(remote[key], intent.desiredValue)) throw new VisualConflictError("Seu perfil foi alterado em outro aparelho. Suas alterações continuam salvas aqui. Escolha como continuar.");
    value[key] = intent.desiredValue;
  }
  return value;
}
const DEFAULT_COALESCE_MS = 2000;
let scheduledFlush: { key: string; timer: ReturnType<typeof setTimeout> } | null = null;
function cancelScheduledFlush(expectedKey?: string): boolean {
  if (scheduledFlush === null) return false;
  const matched = expectedKey === undefined || scheduledFlush.key === expectedKey;
  clearTimeout(scheduledFlush.timer);
  scheduledFlush = null;
  return matched;
}
const syncs = new Map<string, Promise<SyncResult>>();
const followUpSyncs = new Map<string, Promise<SyncResult>>();
onAccountInvalidated(() => {
  cancelScheduledFlush();
  followUpSyncs.clear();
});
export function scheduleAccountFlush(context?: AccountContext, delayMs = DEFAULT_COALESCE_MS): void {
  let target: AccountContext;
  try {
    if (!context && getAccountStatus().phase !== "ready") return;
    target = context ?? captureAccount();
    assertAccount(target);
  } catch {
    return;
  }
  const key = `${target.uid}:${target.generation}`;
  cancelScheduledFlush();
  scheduledFlush = {
    key,
    timer: setTimeout(() => {
      if (scheduledFlush?.key === key) scheduledFlush = null;
      try {
        assertAccount(target);
        void flushAccount(target);
      } catch { /* Invalidated session. */ }
    }, delayMs),
  };
}
export function flushAccount(context: AccountContext = captureAccount()): Promise<SyncResult> {
  const key = `${context.uid}:${context.generation}`;
  const hadScheduled = cancelScheduledFlush(key);
  const previous = syncs.get(key);
  if (previous) {
    const existingFollowUp = followUpSyncs.get(key);
    if (existingFollowUp) return existingFollowUp;
    if (!hadScheduled) return previous;
    const followUp = previous.catch(() => undefined).then(() => {
      if (syncs.get(key) === previous) syncs.delete(key);
      if (followUpSyncs.get(key) === followUp) followUpSyncs.delete(key);
      try { assertAccount(context); }
      catch { return { status: "failed" as const, message: "Esta ação pertence a uma sessão encerrada." }; }
      return flushAccount(context);
    });
    followUpSyncs.set(key, followUp);
    return followUp;
  }
  const operation = syncAccount(context).catch(error => {
    const message = error instanceof Error ? error.message : "Sincronização pendente.";
    if (getAccountStatus().context === context && getAccountStatus().phase === "ready") {
      setAccountPhase(context, "ready", message, error instanceof VisualConflictError ? "visual_conflict" : "sync");
    }
    return { status: error instanceof CapacityError ? "partial_pending" as const : "failed" as const, message };
  }).then(async result => {
    if (getAccountStatus().context === context && getAccountStatus().phase === "ready") {
      if (result.status === "synced") {
        const notice = await readLocalAccount(context).then(local => !!local.metadata.quarantineNotice, () => false);
        if (getAccountStatus().context === context && getAccountStatus().phase === "ready") {
          if (notice) setAccountPhase(context, "ready", QUARANTINE_NOTICE, "quarantine");
          else if (getAccountStatus().issue) setAccountPhase(context, "ready");
        }
      }
      if (result.status === "partial_pending" && !followUpSyncs.has(key)) setAccountPhase(context, "ready", result.message ?? "Parte do seu progresso ainda não foi confirmada na nuvem e continua salva neste aparelho.", "sync");
    }
    return result;
  });
  syncs.set(key, operation);
  void operation.finally(() => { if (syncs.get(key) === operation) syncs.delete(key); });
  return operation;
}
export async function resolveAccountConflict(context: AccountContext, choice: "cloud" | "local"): Promise<SyncResult> {
  const before = await readLocalAccount(context);
  const remote = await readCloudAccount(context);
  const database = await getProgressDatabase(context);
  const tx = database.transaction(SYNC_STORE, "readwrite");
  const done = idbDone(tx);
  const current = await idbResult<SyncMetadata>(tx.objectStore(SYNC_STORE).get("active"));
  if (current.revision !== before.metadata.revision) {
    tx.abort(); await done.catch(() => undefined);
    throw new Error("Suas alterações mudaram em outra aba. Revise novamente.");
  }
  for (const [field, intent] of Object.entries(current.intents)) {
    if (choice === "cloud") delete current.intents[field];
    else {
      const [prefix, key] = field.split(".");
      const canonical = prefix === "profile" ? remote.user : remote.wallet?.equipped;
      current.intents[field] = { ...intent, revision: crypto.randomUUID(), expectedRemoteValue: canonical?.[key] };
    }
  }
  current.revision = crypto.randomUUID();
  for (const family of Object.keys(current.pending) as (keyof typeof current.pending)[]) current.pending[family] = current.revision;
  tx.objectStore(SYNC_STORE).put(current);
  await done;
  await refreshAccount(context);
  setAccountPhase(context, "ready");
  return flushAccount(context);
}
export async function dismissQuarantineNotice(context: AccountContext = captureAccount()): Promise<void> {
  if (!navigator.locks) throw new Error("Este navegador não permite coordenar abas com segurança.");
  await navigator.locks.request(`speakup-account:${context.uid}`, async () => {
    const database = await getProgressDatabase(context);
    const tx = database.transaction(SYNC_STORE, "readwrite");
    const done = idbDone(tx);
    const current = (await idbResult<SyncMetadata | undefined>(tx.objectStore(SYNC_STORE).get("active"))) ?? emptySyncMetadata();
    delete current.quarantineNotice;
    assertAccount(context);
    tx.objectStore(SYNC_STORE).put(current);
    await done;
  });
  if (getAccountStatus().context === context && getAccountStatus().phase === "ready" && getAccountStatus().issue === "quarantine") {
    setAccountPhase(context, "ready");
  }
}
const AMBIGUOUS = "Uma operação anterior pode ter sido confirmada, mas seu recibo não está disponível. O registro foi preservado para revisão; nenhum valor foi reaplicado.";
const SRS_CAPACITY = "O limite de 700 itens SRS na nuvem foi atingido. Todos os itens continuam salvos neste aparelho; os demais dados foram sincronizados.";
function assertLegacyUnambiguous(local: LocalAccountState, remote: RemoteState) {
  const state = local.engagement.state;
  if (local.metadata.pending.engagement && local.metadata.xpEvents === undefined &&
    (state.totalXp > (remote.user?.totalXp ?? 0) || state.league.weekKey === remote.user?.weekKey && state.weeklyXp > remote.user.weeklyXp)) throw new Error(AMBIGUOUS);
  if (local.metadata.pending.wallet && local.metadata.walletOps === undefined &&
    (local.wallet.lifetimeCoinsEarned > (remote.wallet?.lifetimeCoinsEarned ?? 0) || local.wallet.lifetimeCoinsSpent > (remote.wallet?.lifetimeCoinsSpent ?? 0) ||
      local.wallet.ownedItemIds.length <= 100 && local.wallet.ownedItemIds.some(id => !remote.wallet?.ownedItemIds.includes(id)))) throw new Error(AMBIGUOUS);
}
function selectChunk(local: LocalAccountState, remote: RemoteState) {
  let xpBudget = 500, coinBudget = 500, spentBudget = 2000;
  const xp: NonNullable<SyncMetadata["xpEvents"]> = {};
  const wallet: NonNullable<SyncMetadata["walletOps"]> = {};
  for (const [id, event] of Object.entries(local.metadata.xpEvents ?? {})) {
    if (Object.keys(xp).length >= 500) break;
    const cost = remote.user?.processedEventIds.includes(id) ? 0 : event.amount;
    if (cost > xpBudget) continue;
    xp[id] = event; xpBudget -= cost;
  }
  let walletState = remote.wallet as Parameters<typeof reconcileWalletOperations>[0] | null;
  walletState ??= { lifetimeCoinsEarned: 0, lifetimeCoinsSpent: 0, ownedItemIds: [], processedCoinEventIds: [] };
  // Validate the complete pending sequence first. A globally affordable purchase
  // may still need the next chunk's coin grants before it can commit.
  reconcileWalletOperations(walletState, local.metadata.walletOps ?? {});
  for (const [id, operation] of Object.entries(local.metadata.walletOps ?? {})) {
    if (Object.keys(wallet).length >= WALLET_RECEIPT_CHUNK) break;
    const confirmed = walletState.processedCoinEventIds.includes(id);
    const earned = confirmed ? 0 : operation.earned;
    if (earned > coinBudget) continue;
    let next: ReturnType<typeof reconcileWalletOperations>;
    try { next = reconcileWalletOperations(walletState, { [id]: operation }); }
    catch (error) {
      // The full sequence above is affordable. This chunk needs to commit its
      // earnings before the remaining purchase can be admitted to a later chunk.
      if (operation.spent) break;
      throw error;
    }
    const spent = next.spent - walletState.lifetimeCoinsSpent;
    if (spent > spentBudget) break;
    wallet[id] = operation; coinBudget -= earned; spentBudget -= spent;
    walletState = { lifetimeCoinsEarned: next.earned, lifetimeCoinsSpent: next.spent,
      ownedItemIds: next.owned, processedCoinEventIds: walletState.processedCoinEventIds };
  }
  return { xp, wallet };
}
function projectionTargets(local: LocalAccountState, remote: RemoteState, xp: NonNullable<SyncMetadata["xpEvents"]>, weekKey: string, monthKey: string) {
  const user = remote.user ?? {};
  const fresh = Object.entries(xp).filter(([id]) => !user.processedEventIds?.includes(id));
  const totalXp = (user.totalXp ?? 0) + fresh.reduce((sum, [, event]) => sum + event.amount, 0);
  const effectiveWeek = user.weekKey && user.weekKey > weekKey ? user.weekKey : weekKey;
  const weeklyXp = (user.weekKey === effectiveWeek ? user.weeklyXp : 0) + fresh.filter(([, event]) => event.weekKey === effectiveWeek).reduce((sum, [, event]) => sum + event.amount, 0);
  const newMonthly = fresh.filter(([, event]) => event.monthKey === monthKey).reduce((sum, [, event]) => sum + event.amount, 0);
  const remainingMonthly = Object.entries(local.metadata.xpEvents ?? {}).filter(([id, event]) => event.monthKey === monthKey && !user.processedEventIds?.includes(id)).reduce((sum, [, event]) => sum + event.amount, 0);
  const remoteMonthly = remote.monthly?.monthKey === monthKey ? remote.monthly.monthlyXp : 0;
  // Local period XP includes uncommitted events. Only the confirmed portion is
  // projection knowledge; the current chunk adds its own events exactly once.
  const monthlyTarget = { totalXp, periodXp: Math.max(remoteMonthly + newMonthly,
    local.metadata.projections?.[`monthly:${monthKey}`]?.periodXp ?? 0,
    local.engagement.state.monthKey === monthKey ? (local.engagement.state.monthlyXp ?? 0) - remainingMonthly + newMonthly : 0) };
  return { totalXp, effectiveWeek, weeklyXp, weeklyTarget: { totalXp, periodXp: weeklyXp }, monthlyTarget };
}
function retainProjectionTargets(metadata: SyncMetadata, targets: Record<string, ProjectionTarget>) {
  for (const [period, target] of Object.entries(targets)) {
    metadata.projections ??= {};
    const known = metadata.projections[period];
    metadata.projections[period] = { totalXp: Math.max(known?.totalXp ?? 0, target.totalXp), periodXp: Math.max(known?.periodXp ?? 0, target.periodXp) };
  }
}
async function prepareChunk(context: AccountContext, local: LocalAccountState, chunk: ReturnType<typeof selectChunk>, remote: RemoteState, weekKey: string, monthKey: string) {
  const { effectiveWeek, weeklyTarget, monthlyTarget } = projectionTargets(local, remote, chunk.xp, weekKey, monthKey);
  const database = await getProgressDatabase(context);
  const tx = database.transaction(SYNC_STORE, "readwrite"), done = idbDone(tx);
  const current = await idbResult<SyncMetadata>(tx.objectStore(SYNC_STORE).get("active"));
  if (current.revision !== local.metadata.revision) {
    tx.abort(); await done.catch(() => undefined); throw new Error("LOCAL_REVISION_CHANGED");
  }
  const previousProjections = current.projections ? structuredClone(current.projections) : undefined;
  current.attempted ??= { xp: {}, wallet: {} };
  for (const [id, event] of Object.entries(chunk.xp)) current.attempted.xp[id] = JSON.stringify(event);
  for (const [id, operation] of Object.entries(chunk.wallet)) current.attempted.wallet[id] = JSON.stringify(operation);
  const nextTargets: Record<string, ProjectionTarget> = {
    [`monthly:${monthKey}`]: monthlyTarget,
    ...(effectiveWeek === weekKey ? { [`weekly:${weekKey}`]: weeklyTarget } : {}),
  };
  // Persist the complete known target before the remote chunk can commit. An
  // interrupted ACK must not turn a 1000-XP target into the 500-XP chunk result.
  retainProjectionTargets(current, nextTargets);
  const addedProjections: Record<string, PreparedProjectionDelta> = {};
  for (const period of Object.keys(nextTargets)) {
    const before = previousProjections?.[period];
    const after = current.projections![period];
    addedProjections[period] = {
      existed: !!before,
      deltaTotal: Math.max(0, after.totalXp - (before?.totalXp ?? 0)),
      deltaPeriod: Math.max(0, after.periodXp - (before?.periodXp ?? 0)),
      target: structuredClone(after),
    };
  }
  assertAccount(context);
  current.revision = crypto.randomUUID();
  const preparedRevision = current.revision;
  tx.objectStore(SYNC_STORE).put(current);
  await done;
  return { preparedRevision, previousProjections, addedProjections };
}
async function rollbackUncommittedAttempt(
  context: AccountContext,
  batch: ReturnType<typeof selectChunk>,
  preparedRevision: string,
  previousProjections: Record<string, ProjectionTarget> | undefined,
  addedProjections: Record<string, PreparedProjectionDelta>,
) {
  if (!navigator.locks) return;
  await navigator.locks.request(`speakup-account:${context.uid}`, async () => {
    const database = await getProgressDatabase(context);
    const tx = database.transaction(SYNC_STORE, "readwrite"), done = idbDone(tx);
    const current = await idbResult<SyncMetadata | undefined>(tx.objectStore(SYNC_STORE).get("active"));
    if (!current) { tx.abort(); await done.catch(() => undefined); return; }
    for (const [id, event] of Object.entries(batch.xp)) {
      if (current.attempted?.xp[id] === JSON.stringify(event)) delete current.attempted.xp[id];
    }
    for (const [id, operation] of Object.entries(batch.wallet)) {
      if (current.attempted?.wallet[id] === JSON.stringify(operation)) delete current.attempted.wallet[id];
    }
    revertPreparedProjections(current, preparedRevision, previousProjections, addedProjections);
    try { assertAccount(context); }
    catch (error) { tx.abort(); await done.catch(() => undefined); throw error; }
    current.revision = crypto.randomUUID();
    tx.objectStore(SYNC_STORE).put(current);
    await done;
  });
}
async function quarantinePermanentRejection(
  context: AccountContext,
  batch: ReturnType<typeof selectChunk>,
  remoteWallet: RemoteState["wallet"],
  preparedRevision: string,
  previousProjections: Record<string, ProjectionTarget> | undefined,
  addedProjections: Record<string, PreparedProjectionDelta>,
  errorCode?: string,
): Promise<boolean> {
  if (!navigator.locks) return false;
  return navigator.locks.request(`speakup-account:${context.uid}`, async () => {
    const database = await getProgressDatabase(context);
    const tx = database.transaction([ENGAGEMENT_STORE, SYNC_STORE], "readwrite"), done = idbDone(tx);
    const [engagement, current] = await Promise.all([
      idbResult<EngagementRecord | undefined>(tx.objectStore(ENGAGEMENT_STORE).get("local-player")),
      idbResult<SyncMetadata | undefined>(tx.objectStore(SYNC_STORE).get("active")),
    ]);
    if (!current) { tx.abort(); await done.catch(() => undefined); return false; }
    let quarantinedAny = false;
    let quarantinedWallet = false;
    const quarantinedXp: XpEvent[] = [];
    const quarantinedOwned = new Set<string>();
    for (const [id, event] of Object.entries(batch.xp)) {
      if (!same(current.xpEvents?.[id], event)) continue;
      appendQuarantined(current, { id, kind: "xp", reason: "permanent_rejection", quarantinedAt: Date.now(), payload: event, ...(errorCode ? { errorCode } : {}) });
      quarantinedXp.push(event);
      delete current.xpEvents![id];
      if (current.attempted?.xp) delete current.attempted.xp[id];
      quarantinedAny = true;
    }
    for (const [id, operation] of Object.entries(batch.wallet)) {
      if (!same(current.walletOps?.[id], operation)) continue;
      appendQuarantined(current, { id, kind: "wallet", reason: "permanent_rejection", quarantinedAt: Date.now(), payload: operation, ...(errorCode ? { errorCode } : {}) });
      operation.owned.forEach(itemId => quarantinedOwned.add(itemId));
      delete current.walletOps![id];
      if (current.attempted?.wallet) delete current.attempted.wallet[id];
      quarantinedWallet = true;
      quarantinedAny = true;
    }
    if (!quarantinedAny) {
      tx.abort(); await done.catch(() => undefined);
      return false;
    }
    if (quarantinedWallet && Object.keys(current.walletOps ?? {}).length) {
      const { quarantinedOwned: cascadedOwned } = cascadeQuarantineUnaffordableWalletOps(current, remoteWallet, "permanent_rejection", errorCode);
      cascadedOwned.forEach(itemId => quarantinedOwned.add(itemId));
    }
    if (quarantinedOwned.size) {
      for (const [field, intent] of Object.entries(current.intents)) {
        if (!field.startsWith("equipped.")) continue;
        if (typeof intent.desiredValue === "string" && quarantinedOwned.has(intent.desiredValue.split(":")[0])) {
          delete current.intents[field];
        }
      }
    }
    if (!Object.keys(current.xpEvents ?? {}).length) delete current.pending.engagement;
    if (!Object.keys(current.walletOps ?? {}).length) delete current.pending.wallet;
    revertPreparedProjections(current, preparedRevision, previousProjections, addedProjections);
    try { assertAccount(context); }
    catch (error) { tx.abort(); await done.catch(() => undefined); throw error; }
    if (quarantinedXp.length && engagement) {
      const quarantinedTotal = quarantinedXp.reduce((sum, event) => sum + event.amount, 0);
      engagement.state.totalXp = Math.max(0, engagement.state.totalXp - quarantinedTotal);
      const quarantinedWeek = quarantinedXp.filter(event => event.weekKey === engagement.state.league.weekKey).reduce((sum, event) => sum + event.amount, 0);
      engagement.state.weeklyXp = Math.max(0, engagement.state.weeklyXp - quarantinedWeek);
      const quarantinedMonth = quarantinedXp.filter(event => event.monthKey === engagement.state.monthKey).reduce((sum, event) => sum + event.amount, 0);
      engagement.state.monthlyXp = Math.max(0, (engagement.state.monthlyXp ?? 0) - quarantinedMonth);
      tx.objectStore(ENGAGEMENT_STORE).put(engagement);
    }
    current.revision = crypto.randomUUID();
    tx.objectStore(SYNC_STORE).put(current);
    await done;
    return true;
  });
}
async function syncAccount(context: AccountContext): Promise<SyncResult> {
  if (!navigator.locks) throw new Error("Este navegador não permite coordenar abas com segurança.");
  return navigator.locks.request(`speakup-sync:${context.uid}`, () => syncChunks(context));
}
async function syncChunks(context: AccountContext): Promise<SyncResult> {
  let capacity = false;
  let revisionRetries = 0;
  let unsettledRetries = 0;
  for (let chunk = 0; chunk < 5; chunk++) {
    assertAccount(context);
    const local = await readLocalAccount(context);
    if (!local.metadata.hydrated) throw new Error("A conta ainda não foi recuperada.");
    const metadata = local.metadata;
    if (!Object.keys(metadata.pending).length && !Object.keys(metadata.intents).length && !Object.keys(metadata.xpEvents ?? {}).length && !Object.keys(metadata.walletOps ?? {}).length && !Object.keys(metadata.projections ?? {}).length) {
      return { status: Object.keys(metadata.deferredPeriods ?? {}).length ? "partial_pending" : "synced" };
    }
    const remote = await readCloudAccount(context);
    assertLegacyUnambiguous(local, remote);
    if (hasUnsettledAttemptedOps(local)) {
      await refreshAccount(context);
      dispatchSyncUiEvents();
      if (unsettledRetries++ < 3) { chunk--; continue; }
      continue;
    }
    const batch = selectChunk(local, remote);
    if (remote.user) resolveVisual(local, "profile", remote.user, { displayName: local.engagement.profile.displayName, avatarId: local.engagement.profile.avatarId, avatarTone: local.engagement.profile.avatarTone });
    if (remote.wallet) {
      resolveVisual(local, "equipped", remote.wallet.equipped, { ...local.wallet.equipped });
      reconcileWalletOperations(remote.wallet as Parameters<typeof reconcileWalletOperations>[0], batch.wallet);
    }
    const { services, refs, weekKey, monthKey } = references(context);
    let prepared: { preparedRevision: string; previousProjections: Record<string, ProjectionTarget> | undefined; addedProjections: Record<string, PreparedProjectionDelta> };
    try { prepared = await prepareChunk(context, local, batch, remote, weekKey, monthKey); }
    catch (error) {
      if (error instanceof Error && error.message === "LOCAL_REVISION_CHANGED" && revisionRetries++ < 3) { chunk--; continue; }
      throw error;
    }
    let wroteThisAttempt = false;
    let callbackRuns = 0;
    let everWroteInRun = false;
    let receipt!: {
      weekKey: string;
      monthKey: string;
      srsFits: boolean;
      profile: Record<string, unknown>;
      equipped: Record<string, unknown>;
      committedRemote: RemoteState;
      projections: Record<string, { target: ProjectionTarget; complete: boolean }>;
    };
    try {
      for (let txAttempt = 0; txAttempt < 5; txAttempt++) {
        wroteThisAttempt = false;
        callbackRuns = 0;
        everWroteInRun = false;
        try {
          receipt = await runTransaction(services.db, async tx => {
            callbackRuns++;
            const kinds = ["user", "wallet", "srs", "monthly", "weekly"] as const;
            const snaps = await Promise.all(kinds.map(kind => tx.get(refs[kind])));
            const cloud = Object.fromEntries(kinds.map((kind, index) => {
              const snap = snaps[index];
              if (snap.exists() && !validate(kind, snap.data())) throw new Error(`Dados inválidos: ${kind}`);
              return [kind, snap.exists() ? snap.data() : null];
            })) as RemoteState;
            if (!cloud.user && kinds.some(kind => kind !== "user" && cloud[kind])) throw new Error("Conta parcial na nuvem; gravação bloqueada.");
            // Prior attempts may only be acknowledged from proof, never inferred from totals.
            for (const [id] of Object.entries(batch.xp)) if (metadata.attempted?.xp[id] && !cloud.user?.processedEventIds.includes(id)) throw new AmbiguousOperationError(AMBIGUOUS);
            for (const [id, operation] of Object.entries(batch.wallet)) if (metadata.attempted?.wallet[id] && !cloud.wallet?.processedCoinEventIds.includes(id) && !operation.purchase?.componentIds.every(piece => cloud.wallet?.ownedItemIds.includes(piece))) throw new AmbiguousOperationError(AMBIGUOUS);
            const user = cloud.user ?? {}, wallet = cloud.wallet ?? { lifetimeCoinsEarned: 0, lifetimeCoinsSpent: 0, ownedItemIds: [], processedCoinEventIds: [] };
            const { totalXp, effectiveWeek, weeklyXp, weeklyTarget, monthlyTarget } = projectionTargets(local, cloud, batch.xp, weekKey, monthKey);
            const reconciled = reconcileWalletOperations(wallet as Parameters<typeof reconcileWalletOperations>[0], batch.wallet);
            if (reconciled.owned.length > 100 || local.wallet.ownedItemIds.length > 100) throw new CapacityError("O inventário excede 100 itens. Todos os itens foram preservados neste aparelho.");
            const profile = resolveVisual(local, "profile", user, { displayName: local.engagement.profile.displayName, avatarId: local.engagement.profile.avatarId, avatarTone: local.engagement.profile.avatarTone }, !!cloud.user);
            const equipped = resolveVisual(local, "equipped", wallet.equipped ?? { ...createDefaultAvatarWallet().equipped }, { ...local.wallet.equipped }, !!cloud.wallet);
            const unpaid = new Set(Object.entries(metadata.walletOps ?? {}).filter(([id]) => !wallet.processedCoinEventIds.includes(id) && !(id in batch.wallet)).flatMap(([, operation]) => operation.owned));
            for (const [slot, item] of Object.entries(equipped)) if (typeof item === "string" && unpaid.has(item.split(":")[0])) equipped[slot] = wallet.equipped?.[slot] ?? createDefaultAvatarWallet().equipped[slot as keyof AvatarWalletRecord["equipped"]];
            const srsMerge = mergeSrsMaps(local.srs, cloud.srs?.items ?? {});
            const srs = srsMerge.merged;
            const srsFits = Object.keys(srs).length <= 700;
            const visuals = { displayName: profile.displayName, avatarId: profile.avatarId, avatarTone: profile.avatarTone };
            const advance = (target: number, previous = 0, limit = 500) => Math.max(previous, Math.min(target, previous + limit));
            const weeklyTotal = advance(totalXp, cloud.weekly?.totalXp, cloud.weekly ? 500 : 50000);
            const weeklyPeriod = Math.min(weeklyTotal, advance(weeklyXp, cloud.weekly?.weeklyXp, cloud.weekly ? 500 : 5000));
            const monthlyTotal = advance(totalXp, cloud.monthly?.totalXp, cloud.monthly ? 500 : 50000);
            const monthlyPeriod = Math.min(monthlyTotal, advance(monthlyTarget.periodXp, cloud.monthly?.monthlyXp, cloud.monthly ? 500 : 15000));
            assertAccount(context);
            if (getMonthKey() !== monthKey || getWeekKey() !== weekKey || services.auth.currentUser?.uid !== context.uid) throw new Error("O período ou a sessão mudou durante a sincronização. Tente novamente.");
            const nextProcessedEventIds = [...new Set([...(user.processedEventIds ?? []), ...Object.keys(batch.xp)])].slice(-500);
            const nextProcessedCoinEventIds = retainCoinEventIds([...wallet.processedCoinEventIds, ...Object.keys(batch.wallet)]);
            const nextUser = { ...visuals, totalXp, weeklyXp, weekKey: effectiveWeek, processedEventIds: nextProcessedEventIds };
            const nextWallet = { schemaVersion: 1, coins: reconciled.earned - reconciled.spent, lifetimeCoinsEarned: reconciled.earned, lifetimeCoinsSpent: reconciled.spent,
              ownedItemIds: reconciled.owned, equipped, processedCoinEventIds: nextProcessedCoinEventIds };
            const nextWeekly = { ...visuals, avatarLoadout: equipped, weekKey, totalXp: weeklyTotal, weeklyXp: weeklyPeriod };
            const nextMonthly = { ...visuals, avatarLoadout: equipped, monthKey, monthlyXp: monthlyPeriod, totalXp: monthlyTotal };
            const monthlyXpIncreased = !cloud.monthly || monthlyPeriod > cloud.monthly.monthlyXp;
            const writeUser = !cloud.user || cloud.user.displayName !== nextUser.displayName || cloud.user.avatarId !== nextUser.avatarId || cloud.user.avatarTone !== nextUser.avatarTone ||
              cloud.user.totalXp !== nextUser.totalXp || cloud.user.weeklyXp !== nextUser.weeklyXp || cloud.user.weekKey !== nextUser.weekKey ||
              !same(cloud.user.processedEventIds, nextUser.processedEventIds);
            const writeWallet = !cloud.wallet || Object.keys(batch.wallet).length > 0 || cloud.wallet.coins !== nextWallet.coins ||
              cloud.wallet.lifetimeCoinsEarned !== nextWallet.lifetimeCoinsEarned || cloud.wallet.lifetimeCoinsSpent !== nextWallet.lifetimeCoinsSpent ||
              !same(cloud.wallet.ownedItemIds, nextWallet.ownedItemIds) || !same(cloud.wallet.equipped, nextWallet.equipped) ||
              !same(cloud.wallet.processedCoinEventIds, nextWallet.processedCoinEventIds);
            const writeSrs = srsFits && (!cloud.srs || srsMerge.changedRemote);
            const writeWeekly = effectiveWeek === weekKey && (!cloud.weekly || cloud.weekly.weekKey !== nextWeekly.weekKey || cloud.weekly.totalXp !== nextWeekly.totalXp ||
              cloud.weekly.weeklyXp !== nextWeekly.weeklyXp || cloud.weekly.displayName !== nextWeekly.displayName || cloud.weekly.avatarId !== nextWeekly.avatarId ||
              cloud.weekly.avatarTone !== nextWeekly.avatarTone || !same(cloud.weekly.avatarLoadout, nextWeekly.avatarLoadout));
            const writeMonthly = !cloud.monthly || cloud.monthly.monthKey !== nextMonthly.monthKey || cloud.monthly.totalXp !== nextMonthly.totalXp ||
              cloud.monthly.monthlyXp !== nextMonthly.monthlyXp || cloud.monthly.displayName !== nextMonthly.displayName || cloud.monthly.avatarId !== nextMonthly.avatarId ||
              cloud.monthly.avatarTone !== nextMonthly.avatarTone || !same(cloud.monthly.avatarLoadout, nextMonthly.avatarLoadout);
            if (writeUser || writeWallet || writeSrs || writeWeekly || writeMonthly) {
              wroteThisAttempt = true;
              everWroteInRun = true;
            }
            if (writeUser) tx.set(refs.user, { ...nextUser, updatedAt: serverTimestamp() });
            if (writeWallet) tx.set(refs.wallet, { ...nextWallet, updatedAt: serverTimestamp() });
            if (writeSrs) tx.set(refs.srs, { schemaVersion: 1, items: srs, updatedAt: serverTimestamp() });
            if (writeWeekly) tx.set(refs.weekly, { ...nextWeekly, updatedAt: serverTimestamp() });
            if (writeMonthly) tx.set(refs.monthly, { ...nextMonthly, updatedAt: serverTimestamp(),
              xpUpdatedAt: monthlyXpIncreased ? serverTimestamp() : cloud.monthly!.xpUpdatedAt });
            const committedAt = new Date().toISOString();
            const committedRemote: RemoteState = {
              user: writeUser ? { ...nextUser, updatedAt: committedAt } : cloud.user,
              wallet: writeWallet ? { ...nextWallet, updatedAt: committedAt } : cloud.wallet,
              srs: writeSrs ? { schemaVersion: 1, items: srs, updatedAt: committedAt } : cloud.srs,
              weekly: writeWeekly ? { ...nextWeekly, updatedAt: committedAt } : cloud.weekly,
              monthly: writeMonthly ? { ...nextMonthly, updatedAt: committedAt, xpUpdatedAt: monthlyXpIncreased ? committedAt : cloud.monthly!.xpUpdatedAt } : cloud.monthly,
            };
            return { weekKey, monthKey, srsFits, profile, equipped, committedRemote,
              projections: { [`weekly:${weekKey}`]: { target: weeklyTarget, complete: effectiveWeek === weekKey && weeklyTotal >= totalXp && weeklyPeriod >= weeklyXp },
                [`monthly:${monthKey}`]: { target: monthlyTarget, complete: monthlyTotal >= totalXp && monthlyPeriod >= monthlyTarget.periodXp } } };
          }, { maxAttempts: 1 });
          break;
        } catch (txError) {
          const txCode = firestoreErrorCode(txError);
          const ambiguousRetry = everWroteInRun && callbackRuns > 1;
          const canRetryContention = txAttempt < 4 && !ambiguousRetry && (txCode === "aborted" || !everWroteInRun && txCode === "failed-precondition");
          if (canRetryContention) continue;
          throw txError;
        }
      }
    } catch (error) {
      const ambiguousRetry = everWroteInRun && callbackRuns > 1;
      const failureKind = ambiguousRetry ? "ambiguous" : classifyTransactionFailure(error, wroteThisAttempt);
      if (failureKind === "non_committed_retryable") {
        try { await rollbackUncommittedAttempt(context, batch, prepared.preparedRevision, prepared.previousProjections, prepared.addedProjections); }
        catch { /* best-effort rollback; preserve original failure */ }
        throw error;
      }
      if (failureKind === "permanent_rejection") {
        const quarantined = await quarantinePermanentRejection(context, batch, remote.wallet, prepared.preparedRevision, prepared.previousProjections, prepared.addedProjections, firestoreErrorCode(error) || undefined);
        if (quarantined) {
          await refreshAccount(context);
          dispatchSyncUiEvents();
          if (unsettledRetries++ < 3) { chunk--; continue; }
          continue;
        }
        throw error;
      }
      throw error;
    }
    // This transaction is strictly after the winning remote commit. Failure stops the loop.
    const database = await getProgressDatabase(context), tx = database.transaction(SYNC_STORE, "readwrite"), done = idbDone(tx);
    const current = await idbResult<SyncMetadata>(tx.objectStore(SYNC_STORE).get("active"));
    for (const [id, event] of Object.entries(batch.xp)) {
      if (!same(current.xpEvents?.[id], event)) continue;
      if (event.monthKey !== receipt.monthKey || event.weekKey !== receipt.weekKey) { current.deferredPeriods ??= {}; current.deferredPeriods[id] = event; }
      delete current.xpEvents![id]; delete current.attempted?.xp[id];
    }
    for (const [id, operation] of Object.entries(batch.wallet)) if (same(current.walletOps?.[id], operation)) { delete current.walletOps![id]; delete current.attempted?.wallet[id]; }
    for (const [field, intent] of Object.entries(metadata.intents)) {
      const [prefix, key] = field.split(".");
      const applied = prefix === "profile" ? receipt.profile[key] : receipt.equipped[key];
      if (!same(applied, intent.desiredValue)) continue;
      if (current.intents[field]?.revision === intent.revision) delete current.intents[field];
      else if (current.intents[field] && same(current.intents[field].expectedRemoteValue, intent.expectedRemoteValue)) current.intents[field].expectedRemoteValue = intent.desiredValue;
    }
    for (const [family, revision] of Object.entries(metadata.pending)) {
      if (current.pending[family as keyof typeof current.pending] !== revision) continue;
      if (family === "srs" && !receipt.srsFits || family === "engagement" && Object.keys(current.xpEvents ?? {}).length || family === "wallet" && Object.keys(current.walletOps ?? {}).length) continue;
      delete current.pending[family as keyof typeof current.pending];
    }
    if (!receipt.srsFits) current.pending.srs ??= crypto.randomUUID();
    current.projections ??= {};
    for (const [period, target] of Object.entries(current.projections)) {
      if (period !== `weekly:${receipt.weekKey}` && period !== `monthly:${receipt.monthKey}`) { current.deferredPeriods ??= {}; current.deferredPeriods[period] = target; delete current.projections[period]; }
    }
    for (const [period, projection] of Object.entries(receipt.projections)) {
      const known = current.projections[period];
      if (projection.complete && (!known || known.totalXp <= projection.target.totalXp && known.periodXp <= projection.target.periodXp)) delete current.projections[period];
      else retainProjectionTargets(current, { [period]: projection.target });
    }
    const newerWork = Object.entries(current.pending).some(([family, revision]) => revision !== metadata.pending[family as keyof typeof metadata.pending] && family !== "srs");
    const ackRevision = crypto.randomUUID();
    current.revision = ackRevision; tx.objectStore(SYNC_STORE).put(current); await done;
    capacity = !receipt.srsFits;
    try { await installRemote(context, receipt.committedRemote, ackRevision); }
    catch (error) {
      if (error instanceof Error && error.message === "LOCAL_REVISION_CHANGED") await refreshAccount(context);
      else throw error;
    }
    dispatchSyncUiEvents();
    const queued = Object.keys(current.xpEvents ?? {}).length || Object.keys(current.walletOps ?? {}).length || Object.keys(current.intents).length || Object.keys(current.projections).length;
    if (newerWork) return { status: "partial_pending", message: `${capacity ? `${SRS_CAPACITY} ` : ""}Há alterações mais recentes salvas para a próxima sincronização.` };
    if (!queued) return { status: capacity || Object.keys(current.pending).length || Object.keys(current.deferredPeriods ?? {}).length ? "partial_pending" : "synced", ...(capacity ? { message: SRS_CAPACITY } : {}) };
  }
  return { status: "partial_pending", message: capacity ? SRS_CAPACITY : "Ainda há alterações salvas neste aparelho para sincronizar." };
}

import { doc, runTransaction, serverTimestamp, type DocumentData } from "firebase/firestore";
import { getFirebaseServices } from "./config";
import { assertAccount, captureAccount, getAccountStatus, setAccountPhase, type AccountContext } from "../progress/accountSession";
import { ENGAGEMENT_STORE, getProgressDatabase, SRS_STORE, WALLET_STORE } from "../progress/localProgress";
import { DEFAULT_PROFILE, getMonthKey, getWeekKey, newState, ALLOWED_AVATAR_IDS, ALLOWED_AVATAR_TONES, type EngagementRecord } from "../progress/engagement";
import { createDefaultAvatarWallet, sanitizeAvatarLoadout, reconcileWalletOperations, retainCoinEventIds, PERMANENT_COIN_EVENT_IDS, WALLET_RECEIPT_CHUNK, type AvatarWalletRecord } from "../progress/avatarWallet";
import { mergeSrsMaps, sanitizeSrsRecord, type SrsItemRecord } from "../progress/spacedRepetition";
import { emptySyncMetadata, SYNC_STORE, type SyncMetadata, type ProjectionTarget } from "../progress/syncMetadata";
import { refreshGrammarCourseCache } from "../progress/grammarCourseProgress";

export type ServerRead = { status: "found"; value: DocumentData } | { status: "missing" } | { status: "error"; cause: unknown };
export type SyncResult = { status: "synced" | "partial_pending" | "failed"; message?: string };
type RemoteState = { user: DocumentData | null; wallet: DocumentData | null; srs: DocumentData | null; monthly: DocumentData | null; weekly: DocumentData | null };
class VisualConflictError extends Error {}
class CapacityError extends Error {}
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
function reconcile(local: LocalAccountState, remote: RemoteState): LocalAccountState {
  const result = structuredClone(local);
  const state = result.engagement.state;
  const weekKey = getWeekKey(), monthKey = getMonthKey();
  assertUnambiguous(local, remote);
  const { effectiveWeek, weeklyTarget, monthlyTarget } = projectionTargets(local, remote, {}, weekKey, monthKey);
  if (state.league.weekKey !== weekKey) { state.league.weekKey = weekKey; state.weeklyXp = 0; }
  if (state.monthKey !== monthKey) { state.monthKey = monthKey; state.monthlyXp = 0; }
  state.migrationVersion = 1;
  if (remote.user) {
    const pending = !!local.metadata.pending.engagement;
    const events = Object.entries(local.metadata.xpEvents ?? {}).filter(([id]) => !remote.user!.processedEventIds.includes(id)).map(([, event]) => event);
    state.totalXp = pending && local.metadata.xpEvents ? remote.user.totalXp + events.reduce((sum, event) => sum + event.amount, 0) : pending ? Math.max(state.totalXp, remote.user.totalXp) : remote.user.totalXp;
    const weekly = remote.user.weekKey === weekKey ? remote.user.weeklyXp : 0;
    state.weeklyXp = pending && local.metadata.xpEvents ? weekly + events.filter(event => event.weekKey === weekKey).reduce((sum, event) => sum + event.amount, 0) : pending ? Math.max(state.weeklyXp, weekly) : weekly;
    const monthly = monthlyTarget.periodXp;
    state.monthlyXp = pending && local.metadata.xpEvents ? monthly + events.filter(event => event.monthKey === monthKey).reduce((sum, event) => sum + event.amount, 0) : pending ? Math.max(state.monthlyXp ?? 0, monthly) : monthly;
    for (const key of ["displayName", "avatarId", "avatarTone"] as const) {
      if (!local.metadata.intents[`profile.${key}`]) Object.assign(result.engagement.profile, { [key]: remote.user[key] });
    }
    result.engagement.profile.avatarInitial = result.engagement.profile.displayName.charAt(0).toLocaleUpperCase("pt-BR");
    state.processedEvents = { ...state.processedEvents, ...Object.fromEntries(remote.user.processedEventIds.map((id: string) => [id, true])) };
  }
  if (remote.wallet) {
    const incoming = remote.wallet;
    const wallet = result.wallet;
    const reconciled = reconcileWalletOperations(incoming as Parameters<typeof reconcileWalletOperations>[0], local.metadata.walletOps ?? {});
    wallet.lifetimeCoinsEarned = reconciled.earned;
    wallet.lifetimeCoinsSpent = reconciled.spent;
    wallet.coins = wallet.lifetimeCoinsEarned - wallet.lifetimeCoinsSpent;
    wallet.ownedItemIds = reconciled.owned;
    wallet.processedCoinEvents = Object.fromEntries(retainCoinEventIds([...Object.keys(wallet.processedCoinEvents), ...incoming.processedCoinEventIds]).map(id => [id, true]));
    for (const key of Object.keys(incoming.equipped)) if (!local.metadata.intents[`equipped.${key}`]) Object.assign(wallet.equipped, { [key]: incoming.equipped[key] });
  }
  if (remote.srs) result.srs = mergeSrsMaps(local.srs, remote.srs.items).merged;
  if (remote.user) {
    const incomplete: Record<string, ProjectionTarget> = {};
    if (effectiveWeek === weekKey && (!remote.weekly || remote.weekly.weekKey !== weekKey || remote.weekly.totalXp < weeklyTarget.totalXp || remote.weekly.weeklyXp < weeklyTarget.periodXp)) incomplete[`weekly:${weekKey}`] = weeklyTarget;
    if (!remote.monthly || remote.monthly.monthKey !== monthKey || remote.monthly.totalXp < monthlyTarget.totalXp || remote.monthly.monthlyXp < monthlyTarget.periodXp) incomplete[`monthly:${monthKey}`] = monthlyTarget;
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
  const work = refreshAccount(context).then(() => refreshGrammarCourseCache(context)).then(() => {
    assertAccount(context); setAccountPhase(context, "ready");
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
const syncs = new Map<string, Promise<SyncResult>>();
export function flushAccount(context: AccountContext = captureAccount()): Promise<SyncResult> {
  const key = `${context.uid}:${context.generation}`;
  const previous = syncs.get(key);
  if (previous) return previous;
  const operation = syncAccount(context).catch(error => {
    const message = error instanceof Error ? error.message : "Sincronização pendente.";
    if (getAccountStatus().context === context && getAccountStatus().phase === "ready") {
      setAccountPhase(context, "ready", message, error instanceof VisualConflictError ? "visual_conflict" : "sync");
    }
    return { status: error instanceof CapacityError ? "partial_pending" as const : "failed" as const, message };
  }).then(result => {
    if (getAccountStatus().context === context && getAccountStatus().phase === "ready") {
      if (result.status === "synced" && getAccountStatus().issue) setAccountPhase(context, "ready");
      if (result.status === "partial_pending") setAccountPhase(context, "ready", result.message ?? "Parte do seu progresso ainda não foi confirmada na nuvem e continua salva neste aparelho.", "sync");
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
const AMBIGUOUS = "Uma operação anterior pode ter sido confirmada, mas seu recibo não está disponível. O registro foi preservado para revisão; nenhum valor foi reaplicado.";
const SRS_CAPACITY = "O limite de 700 itens SRS na nuvem foi atingido. Todos os itens continuam salvos neste aparelho; os demais dados foram sincronizados.";
function assertUnambiguous(local: LocalAccountState, remote: RemoteState) {
  const state = local.engagement.state;
  if (local.metadata.pending.engagement && local.metadata.xpEvents === undefined &&
    (state.totalXp > (remote.user?.totalXp ?? 0) || state.league.weekKey === remote.user?.weekKey && state.weeklyXp > remote.user.weeklyXp)) throw new Error(AMBIGUOUS);
  if (local.metadata.pending.wallet && local.metadata.walletOps === undefined &&
    (local.wallet.lifetimeCoinsEarned > (remote.wallet?.lifetimeCoinsEarned ?? 0) || local.wallet.lifetimeCoinsSpent > (remote.wallet?.lifetimeCoinsSpent ?? 0) ||
      local.wallet.ownedItemIds.length <= 100 && local.wallet.ownedItemIds.some(id => !remote.wallet?.ownedItemIds.includes(id)))) throw new Error(AMBIGUOUS);
  for (const [id, event] of Object.entries(local.metadata.xpEvents ?? {})) {
    if (!remote.user?.processedEventIds.includes(id) && (!event.recorded || local.metadata.attempted?.xp[id])) throw new Error(AMBIGUOUS);
  }
  for (const [id, operation] of Object.entries(local.metadata.walletOps ?? {})) {
    const owned = operation.purchase?.componentIds.every(piece => remote.wallet?.ownedItemIds.includes(piece));
    if (!remote.wallet?.processedCoinEventIds.includes(id) && !owned && (!operation.recorded || local.metadata.attempted?.wallet[id])) throw new Error(AMBIGUOUS);
  }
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
  current.attempted ??= { xp: {}, wallet: {} };
  for (const [id, event] of Object.entries(chunk.xp)) current.attempted.xp[id] = JSON.stringify(event);
  for (const [id, operation] of Object.entries(chunk.wallet)) current.attempted.wallet[id] = JSON.stringify(operation);
  // Persist the complete known target before the remote chunk can commit. An
  // interrupted ACK must not turn a 1000-XP target into the 500-XP chunk result.
  retainProjectionTargets(current, { [`monthly:${monthKey}`]: monthlyTarget,
    ...(effectiveWeek === weekKey ? { [`weekly:${weekKey}`]: weeklyTarget } : {}) });
  assertAccount(context);
  current.revision = crypto.randomUUID();
  tx.objectStore(SYNC_STORE).put(current);
  await done;
}
async function syncAccount(context: AccountContext): Promise<SyncResult> {
  if (!navigator.locks) throw new Error("Este navegador não permite coordenar abas com segurança.");
  return navigator.locks.request(`speakup-sync:${context.uid}`, () => syncChunks(context));
}
async function syncChunks(context: AccountContext): Promise<SyncResult> {
  let capacity = false;
  let revisionRetries = 0;
  for (let chunk = 0; chunk < 5; chunk++) {
    assertAccount(context);
    const local = await readLocalAccount(context);
    if (!local.metadata.hydrated) throw new Error("A conta ainda não foi recuperada.");
    const metadata = local.metadata;
    if (!Object.keys(metadata.pending).length && !Object.keys(metadata.intents).length && !Object.keys(metadata.xpEvents ?? {}).length && !Object.keys(metadata.walletOps ?? {}).length && !Object.keys(metadata.projections ?? {}).length) {
      return { status: Object.keys(metadata.deferredPeriods ?? {}).length ? "partial_pending" : "synced" };
    }
    const remote = await readCloudAccount(context);
    assertUnambiguous(local, remote);
    const batch = selectChunk(local, remote);
    if (remote.user) resolveVisual(local, "profile", remote.user, { displayName: local.engagement.profile.displayName, avatarId: local.engagement.profile.avatarId, avatarTone: local.engagement.profile.avatarTone });
    if (remote.wallet) {
      resolveVisual(local, "equipped", remote.wallet.equipped, { ...local.wallet.equipped });
      reconcileWalletOperations(remote.wallet as Parameters<typeof reconcileWalletOperations>[0], batch.wallet);
    }
    const { services, refs, weekKey, monthKey } = references(context);
    try { await prepareChunk(context, local, batch, remote, weekKey, monthKey); }
    catch (error) {
      if (error instanceof Error && error.message === "LOCAL_REVISION_CHANGED" && revisionRetries++ < 3) { chunk--; continue; }
      throw error;
    }
    const receipt = await runTransaction(services.db, async tx => {
      const kinds = ["user", "wallet", "srs", "monthly", "weekly"] as const;
      const snaps = await Promise.all(kinds.map(kind => tx.get(refs[kind])));
      const cloud = Object.fromEntries(kinds.map((kind, index) => {
        const snap = snaps[index];
        if (snap.exists() && !validate(kind, snap.data())) throw new Error(`Dados inválidos: ${kind}`);
        return [kind, snap.exists() ? snap.data() : null];
      })) as RemoteState;
      if (!cloud.user && kinds.some(kind => kind !== "user" && cloud[kind])) throw new Error("Conta parcial na nuvem; gravação bloqueada.");
      // Prior attempts may only be acknowledged from proof, never inferred from totals.
      for (const [id] of Object.entries(batch.xp)) if (metadata.attempted?.xp[id] && !cloud.user?.processedEventIds.includes(id)) throw new Error(AMBIGUOUS);
      for (const [id, operation] of Object.entries(batch.wallet)) if (metadata.attempted?.wallet[id] && !cloud.wallet?.processedCoinEventIds.includes(id) && !operation.purchase?.componentIds.every(piece => cloud.wallet?.ownedItemIds.includes(piece))) throw new Error(AMBIGUOUS);
      const user = cloud.user ?? {}, wallet = cloud.wallet ?? { lifetimeCoinsEarned: 0, lifetimeCoinsSpent: 0, ownedItemIds: [], processedCoinEventIds: [] };
      const { totalXp, effectiveWeek, weeklyXp, weeklyTarget, monthlyTarget } = projectionTargets(local, cloud, batch.xp, weekKey, monthKey);
      const reconciled = reconcileWalletOperations(wallet as Parameters<typeof reconcileWalletOperations>[0], batch.wallet);
      if (reconciled.owned.length > 100 || local.wallet.ownedItemIds.length > 100) throw new CapacityError("O inventário excede 100 itens. Todos os itens foram preservados neste aparelho.");
      const profile = resolveVisual(local, "profile", user, { displayName: local.engagement.profile.displayName, avatarId: local.engagement.profile.avatarId, avatarTone: local.engagement.profile.avatarTone }, !!cloud.user);
      const equipped = resolveVisual(local, "equipped", wallet.equipped ?? { ...createDefaultAvatarWallet().equipped }, { ...local.wallet.equipped }, !!cloud.wallet);
      const unpaid = new Set(Object.entries(metadata.walletOps ?? {}).filter(([id]) => !wallet.processedCoinEventIds.includes(id) && !(id in batch.wallet)).flatMap(([, operation]) => operation.owned));
      for (const [slot, item] of Object.entries(equipped)) if (typeof item === "string" && unpaid.has(item.split(":")[0])) equipped[slot] = wallet.equipped?.[slot] ?? createDefaultAvatarWallet().equipped[slot as keyof AvatarWalletRecord["equipped"]];
      const srs = mergeSrsMaps(local.srs, cloud.srs?.items ?? {}).merged;
      const srsFits = Object.keys(srs).length <= 700;
      const visuals = { displayName: profile.displayName, avatarId: profile.avatarId, avatarTone: profile.avatarTone };
      const advance = (target: number, previous = 0, limit = 500) => Math.max(previous, Math.min(target, previous + limit));
      const weeklyTotal = advance(totalXp, cloud.weekly?.totalXp, cloud.weekly ? 500 : 50000);
      const weeklyPeriod = Math.min(weeklyTotal, advance(weeklyXp, cloud.weekly?.weeklyXp, cloud.weekly ? 500 : 5000));
      const monthlyTotal = advance(totalXp, cloud.monthly?.totalXp, cloud.monthly ? 500 : 50000);
      const monthlyPeriod = Math.min(monthlyTotal, advance(monthlyTarget.periodXp, cloud.monthly?.monthlyXp, cloud.monthly ? 500 : 15000));
      assertAccount(context);
      if (getMonthKey() !== monthKey || getWeekKey() !== weekKey || services.auth.currentUser?.uid !== context.uid) throw new Error("O período ou a sessão mudou durante a sincronização. Tente novamente.");
      tx.set(refs.user, { ...visuals, totalXp, weeklyXp, weekKey: effectiveWeek, processedEventIds: [...new Set([...(user.processedEventIds ?? []), ...Object.keys(batch.xp)])].slice(-500), updatedAt: serverTimestamp() });
      tx.set(refs.wallet, { schemaVersion: 1, coins: reconciled.earned - reconciled.spent, lifetimeCoinsEarned: reconciled.earned, lifetimeCoinsSpent: reconciled.spent,
        ownedItemIds: reconciled.owned, equipped, processedCoinEventIds: retainCoinEventIds([...wallet.processedCoinEventIds, ...Object.keys(batch.wallet)]), updatedAt: serverTimestamp() });
      if (srsFits) tx.set(refs.srs, { schemaVersion: 1, items: srs, updatedAt: serverTimestamp() });
      const projection = { ...visuals, avatarLoadout: equipped, updatedAt: serverTimestamp() };
      if (effectiveWeek === weekKey) tx.set(refs.weekly, { ...projection, weekKey, totalXp: weeklyTotal, weeklyXp: weeklyPeriod });
      tx.set(refs.monthly, { ...projection, monthKey, monthlyXp: monthlyPeriod, totalXp: monthlyTotal,
        xpUpdatedAt: !cloud.monthly || monthlyPeriod > cloud.monthly.monthlyXp ? serverTimestamp() : cloud.monthly.xpUpdatedAt });
      return { weekKey, monthKey, srsFits, profile, equipped,
        projections: { [`weekly:${weekKey}`]: { target: weeklyTarget, complete: effectiveWeek === weekKey && weeklyTotal >= totalXp && weeklyPeriod >= weeklyXp },
          [`monthly:${monthKey}`]: { target: monthlyTarget, complete: monthlyTotal >= totalXp && monthlyPeriod >= monthlyTarget.periodXp } } };
    });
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
    current.revision = crypto.randomUUID(); tx.objectStore(SYNC_STORE).put(current); await done;
    capacity = !receipt.srsFits;
    await refreshAccount(context);
    window.dispatchEvent(new Event("practice-progress-updated"));
    window.dispatchEvent(new Event("ingles-em-jogo-engagement-updated"));
    window.dispatchEvent(new Event("speakup-wallet-updated"));
    const queued = Object.keys(current.xpEvents ?? {}).length || Object.keys(current.walletOps ?? {}).length || Object.keys(current.intents).length || Object.keys(current.projections).length;
    if (newerWork) return { status: "partial_pending", message: `${capacity ? `${SRS_CAPACITY} ` : ""}Há alterações mais recentes salvas para a próxima sincronização.` };
    if (!queued) return { status: capacity || Object.keys(current.pending).length || Object.keys(current.deferredPeriods ?? {}).length ? "partial_pending" : "synced", ...(capacity ? { message: SRS_CAPACITY } : {}) };
  }
  return { status: "partial_pending", message: capacity ? SRS_CAPACITY : "Ainda há alterações salvas neste aparelho para sincronizar." };
}

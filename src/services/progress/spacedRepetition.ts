import { captureAccount, trackAccountWork, type AccountContext } from "./accountSession";
import { progressTransaction } from "./syncMetadata";
import { getProgressDatabase, SRS_STORE } from "./localProgress";

export const SRS_SCHEMA_VERSION = 1;
export const SRS_INTERVAL_DAYS = [0, 1, 3, 7, 14, 30] as const;
export const SRS_MAX_BOX = SRS_INTERVAL_DAYS.length - 1;
export const SRS_UPDATED_EVENT = "speakup-srs-updated";
export const SRS_LOCAL_MUTATED_EVENT = "speakup-srs-local-mutated";

const DAY_MS = 86_400_000;

export type SrsItemKind = "grammar" | "vocabulary";

export interface SrsItemRecord {
  itemId: string;
  kind: SrsItemKind;
  topicOrSetId: string;
  box: number;
  intervalDays: number;
  dueAt: number;
  attempts: number;
  correctCount: number;
  wrongCount: number;
  streak: number;
  lastResult: boolean;
  lastReviewedAt: number;
  updatedAt: number;
}

export interface RecordSrsReviewInput {
  itemId: string;
  kind: SrsItemKind;
  topicOrSetId: string;
  correct: boolean;
  reviewedAt?: number;
}

let srsMutationQueue: Promise<void> = Promise.resolve();

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error("Falha ao acessar a revisão espaçada local."));
  });
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () =>
      reject(transaction.error ?? new Error("Falha ao salvar a revisão espaçada local."));
    transaction.onabort = transaction.onerror;
  });
}

function clampBox(box: number): number {
  if (!Number.isFinite(box)) return 0;
  return Math.max(0, Math.min(SRS_MAX_BOX, Math.trunc(box)));
}

function safeNonNegInt(value: unknown, fallback = 0): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.max(0, Math.trunc(value));
}

function safeEpochMs(value: unknown, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    return fallback;
  }
  return Math.trunc(value);
}

/**
 * Computes the next deterministic 6-box Leitner/SM-2-lite SRS state.
 * Intervals: [0, 1, 3, 7, 14, 30] days. Lapse resets to box 0 (due immediately).
 */
export function computeNextSrsRecord(
  existing: SrsItemRecord | undefined,
  input: RecordSrsReviewInput,
): SrsItemRecord {
  const nowMs = safeEpochMs(input.reviewedAt, Date.now());
  const nextBox = input.correct
    ? existing
      ? clampBox(existing.box + 1)
      : 1
    : 0;
  const intervalDays = SRS_INTERVAL_DAYS[nextBox];
  const dueAt = intervalDays === 0 ? nowMs : nowMs + intervalDays * DAY_MS;

  const correctCount = (existing?.correctCount ?? 0) + (input.correct ? 1 : 0);
  const wrongCount = (existing?.wrongCount ?? 0) + (input.correct ? 0 : 1);
  const attempts = Math.max((existing?.attempts ?? 0) + 1, correctCount + wrongCount);

  return {
    itemId: input.itemId,
    kind: input.kind,
    topicOrSetId: input.topicOrSetId,
    box: nextBox,
    intervalDays,
    dueAt,
    attempts,
    correctCount,
    wrongCount,
    streak: input.correct ? (existing?.streak ?? 0) + 1 : 0,
    lastResult: input.correct,
    lastReviewedAt: nowMs,
    updatedAt: Math.max(nowMs, (existing?.updatedAt ?? 0) + 1),
  };
}

/**
 * Sanitizes an untrusted remote/stored SRS record. Returns null if malformed.
 */
export function sanitizeSrsRecord(
  itemId: string,
  raw: unknown,
): SrsItemRecord | null {
  if (!itemId || itemId.length > 120 || !raw || typeof raw !== "object") {
    return null;
  }
  const obj = raw as Record<string, unknown>;
  const kind: SrsItemKind | null =
    obj.kind === "grammar" || obj.kind === "vocabulary" ? obj.kind : null;
  const topicOrSetId =
    typeof obj.topicOrSetId === "string" &&
    obj.topicOrSetId.trim().length > 0 &&
    obj.topicOrSetId.length <= 80
      ? obj.topicOrSetId.trim()
      : null;
  if (!kind || !topicOrSetId) return null;

  const box = clampBox(typeof obj.box === "number" ? obj.box : 0);
  const intervalDays = SRS_INTERVAL_DAYS[box];
  const nowFallback = Date.now();
  const updatedAt = safeEpochMs(obj.updatedAt, nowFallback);
  const lastReviewedAt = safeEpochMs(obj.lastReviewedAt, updatedAt);
  const dueAt = safeEpochMs(obj.dueAt, lastReviewedAt + intervalDays * DAY_MS);
  const correctCount = safeNonNegInt(obj.correctCount, 0);
  const wrongCount = safeNonNegInt(obj.wrongCount, 0);
  const attempts = Math.max(safeNonNegInt(obj.attempts, 0), correctCount + wrongCount);
  const streak = safeNonNegInt(obj.streak, 0);
  const lastResult = typeof obj.lastResult === "boolean" ? obj.lastResult : box > 0;

  return {
    itemId,
    kind,
    topicOrSetId,
    box,
    intervalDays,
    dueAt,
    attempts,
    correctCount,
    wrongCount,
    streak,
    lastResult,
    lastReviewedAt,
    updatedAt,
  };
}

/**
 * Deterministically merges local and remote SRS records for the same item.
 * Scheduling fields follow LWW (`updatedAt`, tie-break on higher `attempts`),
 * while cumulative counts remain monotonic.
 */
export function mergeSrsRecord(
  local: SrsItemRecord,
  remote: SrsItemRecord,
): SrsItemRecord {
  const pickRemote =
    remote.updatedAt > local.updatedAt ||
    (remote.updatedAt === local.updatedAt && remote.attempts > local.attempts);
  const winner = pickRemote ? remote : local;
  const correctCount = Math.max(local.correctCount, remote.correctCount);
  const wrongCount = Math.max(local.wrongCount, remote.wrongCount);
  const attempts = Math.max(local.attempts, remote.attempts, correctCount + wrongCount);

  return {
    ...winner,
    attempts,
    correctCount,
    wrongCount,
    lastReviewedAt: Math.max(local.lastReviewedAt, remote.lastReviewedAt),
    updatedAt: Math.max(local.updatedAt, remote.updatedAt),
  };
}

function srsRecordsDiffer(a: SrsItemRecord, b: SrsItemRecord): boolean {
  return (
    a.updatedAt !== b.updatedAt ||
    a.box !== b.box ||
    a.intervalDays !== b.intervalDays ||
    a.dueAt !== b.dueAt ||
    a.correctCount !== b.correctCount ||
    a.wrongCount !== b.wrongCount ||
    a.attempts !== b.attempts ||
    a.lastResult !== b.lastResult ||
    a.streak !== b.streak ||
    a.lastReviewedAt !== b.lastReviewedAt
  );
}

export function mergeSrsMaps(
  localMap: Record<string, SrsItemRecord>,
  remoteMap: Record<string, SrsItemRecord>,
): { merged: Record<string, SrsItemRecord>; changedLocal: boolean; changedRemote: boolean } {
  const merged: Record<string, SrsItemRecord> = {};
  const allKeys = new Set([...Object.keys(localMap), ...Object.keys(remoteMap)]);
  let changedLocal = false;
  let changedRemote = false;

  for (const key of allKeys) {
    const local = localMap[key];
    const remote = remoteMap[key];
    if (local && !remote) {
      merged[key] = local;
      changedRemote = true;
    } else if (!local && remote) {
      merged[key] = remote;
      changedLocal = true;
    } else if (local && remote) {
      const next = mergeSrsRecord(local, remote);
      merged[key] = next;
      if (srsRecordsDiffer(next, local)) {
        changedLocal = true;
      }
      if (srsRecordsDiffer(next, remote)) {
        changedRemote = true;
      }
    }
  }

  return { merged, changedLocal, changedRemote };
}

export function getDueSrsItems(
  items: readonly SrsItemRecord[],
  nowMs = Date.now(),
): SrsItemRecord[] {
  return items
    .filter((item) => item.dueAt <= nowMs)
    .sort((left, right) => {
      // Missed/lapsed items (box 0 / lastResult false) first, then oldest dueAt.
      if (left.lastResult !== right.lastResult) {
        return left.lastResult ? 1 : -1;
      }
      if (left.box !== right.box) return left.box - right.box;
      return left.dueAt - right.dueAt || left.itemId.localeCompare(right.itemId);
    });
}

/**
 * Computes a persistent [0, 1] mastery ratio for a topic or vocabulary set.
 * Box >= 2 counts as mastered (1.0), box 1 as developing (0.6), attempted box 0 as 0.25.
 */
export function getCollectionMasteryRatio(
  itemsById: Readonly<Record<string, SrsItemRecord>>,
  itemIds: readonly string[],
): number {
  if (itemIds.length === 0) return 0;
  let score = 0;
  for (const id of itemIds) {
    const rec = itemsById[id];
    if (!rec || rec.attempts === 0) continue;
    if (rec.box >= 2) score += 1;
    else if (rec.box === 1) score += 0.6;
    else score += 0.25;
  }
  return Math.max(0, Math.min(1, score / itemIds.length));
}

export type CollectionMasteryStatus = "not_started" | "in_review" | "mastered";

export interface CollectionMasterySummary {
  status: CollectionMasteryStatus;
  ratio: number;
  totalCount: number;
  attemptedCount: number;
  masteredCount: number;
  dueCount: number;
  lapsedCount: number;
  accuracy: number | null;
}

export interface CollectionMasteryOptions {
  kind?: SrsItemKind;
}

/**
 * Computes honest mastery (Domínio != Conclusão) from persisted SRS records.
 * - `not_started`: no items attempted yet.
 * - `mastered`: spaced recall proven (`box >= 2` on >= 10 grammar items or >= 60% / >= 6 vocab items),
 *   accuracy >= 80%, and 0 overdue items (`dueCount === 0`).
 * - `in_review`: attempted, or previously mastered with overdue items needing review.
 */
export function getCollectionMasterySummary(
  itemsById: Readonly<Record<string, SrsItemRecord>>,
  itemIds: readonly string[],
  nowMs = Date.now(),
  options?: CollectionMasteryOptions,
): CollectionMasterySummary {
  const totalCount = itemIds.length;
  let attemptedCount = 0;
  let masteredCount = 0;
  let dueCount = 0;
  let lapsedCount = 0;
  let totalCorrect = 0;
  let totalAttempts = 0;

  for (const id of itemIds) {
    const rec = itemsById[id];
    if (!rec || rec.attempts === 0) continue;
    attemptedCount += 1;
    if (rec.box >= 2) masteredCount += 1;
    if (rec.dueAt <= nowMs) dueCount += 1;
    if (rec.box === 0 || !rec.lastResult) lapsedCount += 1;
    totalCorrect += rec.correctCount;
    totalAttempts += Math.max(rec.attempts, rec.correctCount + rec.wrongCount);
  }

  const ratio = getCollectionMasteryRatio(itemsById, itemIds);
  const accuracy =
    totalAttempts > 0 ? Math.round((totalCorrect / totalAttempts) * 100) : null;

  if (attemptedCount === 0) {
    return {
      status: "not_started",
      ratio,
      totalCount,
      attemptedCount,
      masteredCount,
      dueCount,
      lapsedCount,
      accuracy,
    };
  }

  const requiredMastered =
    options?.kind === "vocabulary"
      ? Math.min(totalCount, Math.max(6, Math.ceil(totalCount * 0.6)))
      : Math.min(totalCount, 10);

  const isMastered =
    totalCount > 0 &&
    masteredCount >= requiredMastered &&
    (accuracy ?? 0) >= 80 &&
    dueCount === 0;

  return {
    status: isMastered ? "mastered" : "in_review",
    ratio,
    totalCount,
    attemptedCount,
    masteredCount,
    dueCount,
    lapsedCount,
    accuracy,
  };
}

function announceSrsUpdated(localMutation: boolean) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(SRS_UPDATED_EVENT));
  if (localMutation) {
    window.dispatchEvent(new CustomEvent(SRS_LOCAL_MUTATED_EVENT));
  }
}

export async function readAllSrsItems(context: AccountContext = captureAccount()): Promise<SrsItemRecord[]> {
  const database = await getProgressDatabase(context);
  const transaction = progressTransaction(database, SRS_STORE, "readonly");
  const raw = (await requestResult(
    transaction.objectStore(SRS_STORE).getAll(),
  )) as SrsItemRecord[];
  await transactionDone(transaction);
  return raw;
}

export async function readAllSrsMap(context: AccountContext = captureAccount()): Promise<Record<string, SrsItemRecord>> {
  const items = await readAllSrsItems(context);
  const map: Record<string, SrsItemRecord> = {};
  for (const item of items) {
    if (item?.itemId) {
      map[item.itemId] = item;
    }
  }
  return map;
}

export async function recordSrsReview(
  input: RecordSrsReviewInput,
): Promise<SrsItemRecord> {
  const context = captureAccount();
  const op = trackAccountWork(srsMutationQueue.then(async () => {
    const database = await getProgressDatabase(context);
    const transaction = progressTransaction(database, SRS_STORE, "readwrite");
    const store = transaction.objectStore(SRS_STORE);
    const existing = (await requestResult(store.get(input.itemId))) as
      | SrsItemRecord
      | undefined;
    const next = computeNextSrsRecord(existing, input);
    store.put(next);
    await transactionDone(transaction);
    announceSrsUpdated(true);
    return next;
  }));
  srsMutationQueue = op.then(
    () => undefined,
    () => undefined,
  );
  return op;
}

/**
 * Atomically merges incoming remote SRS records into IndexedDB inside the
 * serialized `srsMutationQueue` using read-merge-write (no `store.clear()`),
 * so concurrent local `recordSrsReview` mutations during network RTT are never lost.
 */
export async function mergeRemoteSrsIntoLocal(
  remoteMap: Record<string, SrsItemRecord>,
): Promise<boolean> {
  const context = captureAccount();
  const op = trackAccountWork(srsMutationQueue.then(async () => {
    const database = await getProgressDatabase(context);
    const transaction = progressTransaction(database, SRS_STORE, "readwrite");
    const store = transaction.objectStore(SRS_STORE);
    const currentRows = (await requestResult(store.getAll())) as SrsItemRecord[];

    const liveLocalMap: Record<string, SrsItemRecord> = {};
    for (const row of currentRows) {
      if (row?.itemId) {
        liveLocalMap[row.itemId] = row;
      }
    }

    let wroteAny = false;
    for (const [itemId, remote] of Object.entries(remoteMap)) {
      const existing = liveLocalMap[itemId];
      if (!existing) {
        store.put(remote);
        wroteAny = true;
      } else {
        const merged = mergeSrsRecord(existing, remote);
        if (srsRecordsDiffer(merged, existing)) {
          store.put(merged);
          wroteAny = true;
        }
      }
    }

    await transactionDone(transaction);
    if (wroteAny) {
      announceSrsUpdated(false);
    }
    return wroteAny;
  }));
  srsMutationQueue = op.then(
    () => undefined,
    () => undefined,
  );
  return op;
}

export async function clearLocalSrsItems(): Promise<void> {
  const context = captureAccount();
  const op = trackAccountWork(srsMutationQueue.then(async () => {
    const database = await getProgressDatabase(context);
    const transaction = progressTransaction(database, SRS_STORE, "readwrite");
    transaction.objectStore(SRS_STORE).clear();
    await transactionDone(transaction);
    announceSrsUpdated(false);
  }));
  srsMutationQueue = op.then(
    () => undefined,
    () => undefined,
  );
  return op;
}

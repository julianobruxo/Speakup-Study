import { doc, runTransaction, serverTimestamp } from "firebase/firestore";
import { ensureAnonymousSession } from "./auth";
import { getFirebaseServices, isFirebaseConfigured } from "./config";
import {
  clearLocalSrsItems,
  mergeRemoteSrsIntoLocal,
  mergeSrsMaps,
  readAllSrsMap,
  sanitizeSrsRecord,
  SRS_SCHEMA_VERSION,
  type SrsItemRecord,
} from "../progress/spacedRepetition";

const BOOK_ID = "intro";
const MAX_SRS_ITEMS = 700;
const DEBOUNCE_MS = 800;

let srsSyncChain: Promise<void> = Promise.resolve();
let debounceTimer: ReturnType<typeof setTimeout> | null = null;

function sanitizeRemoteItems(raw: unknown): Record<string, SrsItemRecord> {
  if (!raw || typeof raw !== "object") return {};
  const entries = Object.entries(raw as Record<string, unknown>).slice(
    0,
    MAX_SRS_ITEMS,
  );
  const sanitized: Record<string, SrsItemRecord> = {};
  for (const [key, value] of entries) {
    const item = sanitizeSrsRecord(key, value);
    if (item) {
      sanitized[item.itemId] = item;
    }
  }
  return sanitized;
}

function capItemsForFirestore(
  items: Record<string, SrsItemRecord>,
): Record<string, SrsItemRecord> {
  const keys = Object.keys(items);
  if (keys.length <= MAX_SRS_ITEMS) return items;
  const sorted = Object.values(items)
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, MAX_SRS_ITEMS);
  const capped: Record<string, SrsItemRecord> = {};
  for (const item of sorted) {
    capped[item.itemId] = item;
  }
  return capped;
}

/**
 * Atomically merges local IndexedDB SRS items with `users/{uid}/srs/intro` via
 * `runTransaction`. Pulls newer remote items into IndexedDB and pushes newer
 * local items to Firestore in a single bounded transaction. Never stores PII.
 */
export function syncSrsWithCloud(explicitUid?: string): Promise<void> {
  if (!isFirebaseConfigured()) return Promise.resolve();

  const op = srsSyncChain.then(async () => {
    const services = getFirebaseServices();
    if (!services) return;

    const uid =
      explicitUid ??
      services.auth.currentUser?.uid ??
      (await ensureAnonymousSession())?.uid ??
      null;
    if (!uid) return;

    const localMap = await readAllSrsMap();
    const srsRef = doc(services.db, "users", uid, "srs", BOOK_ID);

    let mergedForLocal: Record<string, SrsItemRecord> | null = null;

    await runTransaction(services.db, async (tx) => {
      // Reset per-attempt state so Firestore retries never carry stale data.
      mergedForLocal = null;

      const snap = await tx.get(srsRef);
      const remoteData = snap.exists()
        ? (snap.data() as { items?: unknown })
        : null;
      const remoteMap = sanitizeRemoteItems(remoteData?.items);

      const { merged, changedLocal, changedRemote } = mergeSrsMaps(
        localMap,
        remoteMap,
      );

      if (changedLocal) {
        mergedForLocal = merged;
      }

      if (changedRemote || (!snap.exists() && Object.keys(merged).length > 0)) {
        tx.set(srsRef, {
          schemaVersion: SRS_SCHEMA_VERSION,
          items: capItemsForFirestore(merged),
          updatedAt: serverTimestamp(),
        });
      }
    });

    if (mergedForLocal) {
      await mergeRemoteSrsIntoLocal(mergedForLocal);
    }
  });

  srsSyncChain = op.catch(() => undefined);
  return srsSyncChain;
}

/**
 * Debounces frequent local SRS writes (e.g. rapid quiz/grammar answers) into
 * a single Firestore transaction.
 */
export function scheduleSrsCloudSync(): void {
  if (!isFirebaseConfigured()) return;
  if (debounceTimer !== null) {
    clearTimeout(debounceTimer);
  }
  debounceTimer = setTimeout(() => {
    debounceTimer = null;
    void syncSrsWithCloud();
  }, DEBOUNCE_MS);
}

/**
 * Immediately flushes any debounced SRS sync (used on sign-out or page hide).
 */
export function flushPendingSrsCloudSync(explicitUid?: string): Promise<void> {
  if (debounceTimer !== null) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }
  return syncSrsWithCloud(explicitUid);
}

/**
 * Flushes the current account's SRS state to Firestore, then clears local
 * IndexedDB SRS records before signing out to a fresh anonymous session so
 * another user on a shared device never inherits this account's review queue.
 */
export async function isolateLocalSrsOnSignOut(): Promise<void> {
  try {
    await flushPendingSrsCloudSync();
  } catch {
    // Offline or unconfigured: still clear local SRS for account isolation.
  }
  await clearLocalSrsItems();
}

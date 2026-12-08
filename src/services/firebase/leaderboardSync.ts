import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
} from "firebase/firestore";
import { ensureAnonymousSession } from "./auth";
import { getFirebaseServices, isFirebaseConfigured } from "./config";
import {
  ALLOWED_AVATAR_IDS,
  DEFAULT_DISPLAY_NAME,
  getMonthKey,
  getPreferredDisplayName,
  isDefaultDisplayName,
  sanitizeAvatarTone,
  type AvatarId,
  type EngagementSnapshot,
  type LeagueStanding,
} from "../progress/engagement";
import { readAvatarWallet } from "../progress/avatarWallet";
import {
  getLoadoutSignature,
  isAvatarCustomized,
  sanitizePublicAvatarLoadout,
} from "../progress/leagueAvatars";
import type { AvatarLoadout } from "../../content/avatars/catalog";

const MAX_PROCESSED_EVENT_IDS = 500;
const MAX_DELTA_PER_SYNC = 500;
const MAX_INITIAL_WEEKLY_XP = 5000;
const MAX_INITIAL_MONTHLY_XP = 15000;
const MAX_INITIAL_TOTAL_XP = 50000;
const MAX_CATCHUP_CHUNKS = 5;
const MIN_LEAGUE_SIZE = 10;
const TOP_QUERY_LIMIT = 25;

export interface RemoteUserState {
  displayName: string;
  avatarId: AvatarId;
  avatarTone: string;
  totalXp: number;
  weeklyXp: number;
  weekKey: string;
  processedEventIds: string[];
  monthlyXp?: number;
  monthKey?: string;
  monthlyXpUpdatedAt?: number;
}

export interface GlobalStandingsResult {
  standings: LeagueStanding[];
  mode: "live" | "local";
  realPlayerCount: number;
  outsideTopLimit: boolean;
}

export interface MonthlyLeagueStanding extends LeagueStanding {
  xpUpdatedAtMs: number;
}

export interface MonthlyStandingsResult {
  standings: MonthlyLeagueStanding[];
  mode: "live" | "local";
  monthKey: string;
  realPlayerCount: number;
  outsideTopLimit: boolean;
}

export interface MonthlyHallOfFameResult {
  entries: MonthlyLeagueStanding[];
  mode: "live" | "local";
  monthKey: string;
}

export function sortMonthlyStandings<
  T extends { xp: number; xpUpdatedAtMs: number; name: string },
>(entries: readonly T[]): T[] {
  return [...entries].sort(
    (left, right) =>
      right.xp - left.xp ||
      right.xpUpdatedAtMs - left.xpUpdatedAtMs ||
      left.name.localeCompare(right.name),
  );
}

export interface MonthlyTransitionInput {
  existing: { monthlyXp?: number; totalXp?: number } | null;
  localMonthlyXp: number;
  syncedTotalXp: number;
  eventDelta: number;
}

export interface MonthlyTransitionOutput {
  shouldWrite: boolean;
  monthlyXp: number;
  totalXp: number;
  monthlyXpIncreased: boolean;
  madeProgress: boolean;
  hasRemainingGap: boolean;
}

export function computeMonthlyEntryTransition(
  input: MonthlyTransitionInput,
): MonthlyTransitionOutput {
  const { existing, localMonthlyXp, syncedTotalXp, eventDelta } = input;
  if (!existing) {
    const monthlyXp = Math.min(
      Math.max(localMonthlyXp, eventDelta),
      MAX_INITIAL_MONTHLY_XP,
      syncedTotalXp,
    );
    if (monthlyXp <= 0) {
      return {
        shouldWrite: false,
        monthlyXp: 0,
        totalXp: syncedTotalXp,
        monthlyXpIncreased: false,
        madeProgress: false,
        hasRemainingGap: false,
      };
    }
    const totalXp = Math.max(
      monthlyXp,
      Math.min(syncedTotalXp, MAX_INITIAL_TOTAL_XP),
    );
    const safeMonthlyXp = Math.min(monthlyXp, totalXp);
    return {
      shouldWrite: true,
      monthlyXp: safeMonthlyXp,
      totalXp,
      monthlyXpIncreased: true,
      madeProgress: true,
      hasRemainingGap: localMonthlyXp > safeMonthlyXp,
    };
  }

  const prevMonthlyXp = Math.max(0, Math.trunc(existing.monthlyXp ?? 0));
  const prevMonthlyTotal = Math.max(0, Math.trunc(existing.totalXp ?? 0));
  const monthlyGap = Math.max(0, localMonthlyXp - prevMonthlyXp);
  const appliedMonthlyDelta = Math.min(
    Math.max(eventDelta, monthlyGap),
    MAX_DELTA_PER_SYNC,
  );
  const targetMonthlyXp = prevMonthlyXp + appliedMonthlyDelta;
  const totalXp = Math.min(
    Math.max(prevMonthlyTotal, syncedTotalXp, targetMonthlyXp),
    prevMonthlyTotal + MAX_DELTA_PER_SYNC,
  );
  const safeMonthlyXp = Math.min(targetMonthlyXp, totalXp);
  const monthlyXpIncreased = safeMonthlyXp > prevMonthlyXp;
  return {
    shouldWrite: true,
    monthlyXp: safeMonthlyXp,
    totalXp,
    monthlyXpIncreased,
    madeProgress: monthlyXpIncreased || totalXp > prevMonthlyTotal,
    hasRemainingGap: localMonthlyXp > safeMonthlyXp,
  };
}

function toTimestampMs(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  if (
    value &&
    typeof value === "object" &&
    "toMillis" in value &&
    typeof (value as { toMillis?: unknown }).toMillis === "function"
  ) {
    return (value as { toMillis: () => number }).toMillis();
  }
  return 0;
}

let syncChain: Promise<void> = Promise.resolve();
const AVATAR_SYNC_DEBOUNCE_MS = 2000;
let avatarSyncTimer: ReturnType<typeof setTimeout> | null = null;
let lastSyncedAvatarKey: string | null = null;
let pendingAvatarSnapshotProvider: (() => EngagementSnapshot | null) | null = null;

async function readCustomizedLeaderboardLoadout(): Promise<AvatarLoadout | null> {
  try {
    const wallet = await readAvatarWallet();
    if (!isAvatarCustomized(wallet)) return null;
    return sanitizePublicAvatarLoadout(wallet.equipped);
  } catch {
    return null;
  }
}

function sanitizeEventIds(ids: readonly string[]): string[] {
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const id of ids) {
    if (id && !seen.has(id)) {
      seen.add(id);
      unique.push(id);
    }
  }
  return unique.slice(-MAX_PROCESSED_EVENT_IDS);
}

/**
 * Atomically and idempotently syncs the current user's profile and XP to Firestore
 * (`users/{uid}` and `leaderboard_weekly/{effectiveWeekKey}/entries/{uid}`) via
 * `runTransaction`. Reconciles offline and post-merge positive XP gaps in bounded
 * `<= 500 XP` steps (up to 5 chunks per flush). Never writes email, fullName, or photoURL.
 */
export function enqueueLeaderboardSync(
  snapshot: EngagementSnapshot,
  event?: { eventId: string; deltaXp: number },
): Promise<void> {
  if (!isFirebaseConfigured()) return Promise.resolve();

  const op = syncChain.then(async () => {
    const services = getFirebaseServices();
    if (!services) return;
    const user = await ensureAnonymousSession();
    if (!user) return;

    const uid = user.uid;
    const localWeekKey = snapshot.state.league.weekKey;
    const currentSpMonthKey = getMonthKey();
    const localMonthKey = snapshot.state.monthKey || currentSpMonthKey;
    const canSyncMonthly = localMonthKey === currentSpMonthKey;
    const localTotalXp = Math.max(0, Math.trunc(snapshot.state.totalXp));
    const localWeeklyXp = Math.max(0, Math.trunc(snapshot.state.weeklyXp));
    const localMonthlyXp = Math.max(0, Math.trunc(snapshot.state.monthlyXp ?? 0));
    const safeDisplayName = isDefaultDisplayName(snapshot.profile.displayName)
      ? DEFAULT_DISPLAY_NAME
      : snapshot.profile.displayName.trim().slice(0, 28);
    const safeAvatarId: AvatarId = ALLOWED_AVATAR_IDS.has(
      snapshot.profile.avatarId,
    )
      ? snapshot.profile.avatarId
      : "fox";
    const safeAvatarTone = sanitizeAvatarTone(snapshot.profile.avatarTone);
    const avatarLoadoutPayload = await readCustomizedLeaderboardLoadout();
    const userRef = doc(services.db, "users", uid);

    let syncedTotalXp = localTotalXp;
    let eventAlreadyProcessed = false;

    for (let chunk = 0; chunk < MAX_CATCHUP_CHUNKS; chunk += 1) {
      const activeEvent = chunk === 0 ? event : undefined;

      const needsMoreChunks = await runTransaction(services.db, async (tx) => {
        const userSnap = await tx.get(userRef);
        const existingUser = userSnap.exists()
          ? (userSnap.data() as Partial<RemoteUserState>)
          : null;

        const remoteWeekKey =
          typeof existingUser?.weekKey === "string" ? existingUser.weekKey : "";
        const effectiveWeekKey =
          remoteWeekKey && remoteWeekKey > localWeekKey
            ? remoteWeekKey
            : localWeekKey;

        const entryRef = doc(
          services.db,
          "leaderboard_weekly",
          effectiveWeekKey,
          "entries",
          uid,
        );
        const entrySnap = await tx.get(entryRef);
        const existingEntry = entrySnap.exists()
          ? (entrySnap.data() as { weeklyXp?: number; totalXp?: number })
          : null;

        const remoteEvents = Array.isArray(existingUser?.processedEventIds)
          ? existingUser.processedEventIds.filter(
              (id): id is string => typeof id === "string",
            )
          : [];

        const alreadyProcessed = Boolean(
          activeEvent && remoteEvents.includes(activeEvent.eventId),
        );
        if (chunk === 0) {
          eventAlreadyProcessed = alreadyProcessed;
        }
        const eventDelta =
          activeEvent && !alreadyProcessed
            ? Math.max(
                0,
                Math.min(Math.trunc(activeEvent.deltaXp), MAX_DELTA_PER_SYNC),
              )
            : 0;

        const targetWeeklyXp =
          effectiveWeekKey === localWeekKey ? localWeeklyXp : 0;

        let nextTotalXp: number;
        let nextWeeklyXp: number;
        let baseTotal = 0;
        let baseWeekly = 0;
        let sameWeek = false;

        if (!existingUser) {
          nextWeeklyXp = Math.min(targetWeeklyXp, MAX_INITIAL_WEEKLY_XP);
          nextTotalXp = Math.max(
            nextWeeklyXp,
            Math.min(localTotalXp, MAX_INITIAL_TOTAL_XP),
          );
        } else {
          baseTotal = Math.max(0, Math.trunc(existingUser.totalXp ?? 0));
          sameWeek = remoteWeekKey === effectiveWeekKey;
          baseWeekly = sameWeek
            ? Math.max(0, Math.trunc(existingUser.weeklyXp ?? 0))
            : 0;

          const totalGap = Math.max(0, localTotalXp - baseTotal);
          const weeklyGap = Math.max(0, targetWeeklyXp - baseWeekly);
          const appliedWeeklyDelta = Math.min(
            Math.max(eventDelta, weeklyGap),
            MAX_DELTA_PER_SYNC,
          );
          const appliedTotalDelta = Math.min(
            Math.max(eventDelta, totalGap),
            MAX_DELTA_PER_SYNC,
          );

          nextWeeklyXp = baseWeekly + appliedWeeklyDelta;
          nextTotalXp = Math.min(
            baseTotal + MAX_DELTA_PER_SYNC,
            Math.max(baseTotal + appliedTotalDelta, nextWeeklyXp),
          );
          nextWeeklyXp = Math.min(nextWeeklyXp, nextTotalXp);
        }

        let entryWeeklyXp: number;
        let entryTotalXp: number;
        if (!existingEntry) {
          entryWeeklyXp = Math.min(nextWeeklyXp, MAX_INITIAL_WEEKLY_XP);
          entryTotalXp = Math.max(
            entryWeeklyXp,
            Math.min(nextTotalXp, MAX_INITIAL_TOTAL_XP),
          );
        } else {
          const prevEntryWeekly = Math.max(
            0,
            Math.trunc(existingEntry.weeklyXp ?? 0),
          );
          const prevEntryTotal = Math.max(
            0,
            Math.trunc(existingEntry.totalXp ?? 0),
          );
          entryWeeklyXp = Math.min(
            Math.max(prevEntryWeekly, nextWeeklyXp),
            prevEntryWeekly + MAX_DELTA_PER_SYNC,
          );
          entryTotalXp = Math.min(
            Math.max(prevEntryTotal, nextTotalXp, entryWeeklyXp),
            prevEntryTotal + MAX_DELTA_PER_SYNC,
          );
          entryWeeklyXp = Math.min(entryWeeklyXp, entryTotalXp);
        }

        // Seed processedEventIds only on initial user doc creation; on updates,
        // append only the explicitly credited eventId so uncredited local events
        // are never falsely marked as synced.
        const nextEventIds = sanitizeEventIds(
          !existingUser
            ? [
                ...Object.keys(snapshot.state.processedEvents),
                ...(activeEvent ? [activeEvent.eventId] : []),
              ]
            : activeEvent && !alreadyProcessed
              ? [...remoteEvents, activeEvent.eventId]
              : remoteEvents,
        );

        tx.set(userRef, {
          displayName: safeDisplayName,
          avatarId: safeAvatarId,
          avatarTone: safeAvatarTone,
          totalXp: nextTotalXp,
          weeklyXp: nextWeeklyXp,
          weekKey: effectiveWeekKey,
          processedEventIds: nextEventIds,
          updatedAt: serverTimestamp(),
        });

        tx.set(entryRef, {
          displayName: safeDisplayName,
          avatarId: safeAvatarId,
          avatarTone: safeAvatarTone,
          ...(avatarLoadoutPayload ? { avatarLoadout: avatarLoadoutPayload } : {}),
          weeklyXp: entryWeeklyXp,
          totalXp: entryTotalXp,
          weekKey: effectiveWeekKey,
          updatedAt: serverTimestamp(),
        });

        syncedTotalXp = Math.max(syncedTotalXp, nextTotalXp);

        const madeProgress =
          !existingUser ||
          nextTotalXp > baseTotal ||
          (sameWeek && nextWeeklyXp > baseWeekly);
        const hasRemainingGap =
          localTotalXp > nextTotalXp || targetWeeklyXp > nextWeeklyXp;
        return madeProgress && hasRemainingGap;
      });

      if (!needsMoreChunks) break;
    }

    // Decoupled best-effort monthly sync: any failure here (e.g., clock skew
    // near SP midnight or undeployed monthly rules) never aborts users/{uid}
    // or leaderboard_weekly writes above.
    if (canSyncMonthly) {
      const monthlyEventDelta =
        event && !eventAlreadyProcessed
          ? Math.max(0, Math.min(Math.trunc(event.deltaXp), MAX_DELTA_PER_SYNC))
          : 0;
      const monthlyEntryRef = doc(
        services.db,
        "leaderboard_monthly",
        localMonthKey,
        "entries",
        uid,
      );
      try {
        for (let chunk = 0; chunk < MAX_CATCHUP_CHUNKS; chunk += 1) {
          const chunkEventDelta = chunk === 0 ? monthlyEventDelta : 0;
          const needsMoreMonthly = await runTransaction(
            services.db,
            async (tx) => {
              const monthlySnap = await tx.get(monthlyEntryRef);
              const existingMonthly = monthlySnap.exists()
                ? (monthlySnap.data() as {
                    monthlyXp?: number;
                    totalXp?: number;
                    xpUpdatedAt?: unknown;
                  })
                : null;

              const transition = computeMonthlyEntryTransition({
                existing: existingMonthly,
                localMonthlyXp,
                syncedTotalXp,
                eventDelta: chunkEventDelta,
              });

              if (!transition.shouldWrite) return false;

              const nextXpUpdatedAt =
                !existingMonthly || transition.monthlyXpIncreased
                  ? serverTimestamp()
                  : existingMonthly.xpUpdatedAt;

              if (!nextXpUpdatedAt) return false;

              tx.set(monthlyEntryRef, {
                displayName: safeDisplayName,
                avatarId: safeAvatarId,
                avatarTone: safeAvatarTone,
                ...(avatarLoadoutPayload
                  ? { avatarLoadout: avatarLoadoutPayload }
                  : {}),
                monthlyXp: transition.monthlyXp,
                totalXp: transition.totalXp,
                monthKey: localMonthKey,
                xpUpdatedAt: nextXpUpdatedAt,
                updatedAt: serverTimestamp(),
              });

              return transition.madeProgress && transition.hasRemainingGap;
            },
          );
          if (!needsMoreMonthly) break;
        }
      } catch {
        // Best-effort monthly sync: keep weekly & user sync unaffected.
      }
    }

    if (avatarLoadoutPayload) {
      lastSyncedAvatarKey = `${uid}:${getLoadoutSignature(avatarLoadoutPayload)}`;
    }
  });

  syncChain = op.catch(() => undefined);
  return syncChain;
}

/**
 * Debounced (2000ms) leaderboard sync triggered by local avatar wallet
 * mutations. Deduplicates against the last synced loadout signature so
 * coin-only wallet mutations never issue redundant leaderboard writes.
 */
export function scheduleLeaderboardAvatarSync(
  getSnapshot: () => EngagementSnapshot | null,
): void {
  if (!isFirebaseConfigured()) return;
  pendingAvatarSnapshotProvider = getSnapshot;
  if (avatarSyncTimer !== null) {
    clearTimeout(avatarSyncTimer);
  }
  avatarSyncTimer = setTimeout(() => {
    avatarSyncTimer = null;
    void flushPendingLeaderboardAvatarSync(getSnapshot);
  }, AVATAR_SYNC_DEBOUNCE_MS);
}

/**
 * Flushes any pending debounced avatar leaderboard sync (e.g. when the tab
 * hides) only if the student has customized their avatar and the equipped
 * loadout signature differs from the last synced value for the active UID.
 */
export async function flushPendingLeaderboardAvatarSync(
  getSnapshot?: () => EngagementSnapshot | null,
): Promise<void> {
  if (avatarSyncTimer !== null) {
    clearTimeout(avatarSyncTimer);
    avatarSyncTimer = null;
  }
  if (!isFirebaseConfigured()) return;
  const snapshot =
    getSnapshot?.() ?? pendingAvatarSnapshotProvider?.() ?? null;
  if (!snapshot) return;

  const avatarLoadoutPayload = await readCustomizedLeaderboardLoadout();
  if (!avatarLoadoutPayload) return;

  const services = getFirebaseServices();
  const uid = services?.auth.currentUser?.uid ?? "";
  const signature = getLoadoutSignature(avatarLoadoutPayload);
  if (!signature) return;
  if (uid && lastSyncedAvatarKey === `${uid}:${signature}`) return;

  await enqueueLeaderboardSync(snapshot);
}

/**
 * Pulls remote user progress after signing into an existing Google account on another device.
 */
export async function pullRemoteUserState(
  uid: string,
): Promise<RemoteUserState | null> {
  const services = getFirebaseServices();
  if (!services) return null;
  try {
    const snap = await getDoc(doc(services.db, "users", uid));
    if (!snap.exists()) return null;
    const data = snap.data() as Partial<RemoteUserState>;
    const currentSpMonthKey = getMonthKey();
    let remoteMonthlyXp: number | undefined;
    let remoteMonthKey: string | undefined;
    let remoteMonthlyXpUpdatedAt: number | undefined;
    try {
      const monthlySnap = await getDoc(
        doc(
          services.db,
          "leaderboard_monthly",
          currentSpMonthKey,
          "entries",
          uid,
        ),
      );
      if (monthlySnap.exists()) {
        const mData = monthlySnap.data() as {
          monthlyXp?: number;
          monthKey?: string;
          xpUpdatedAt?: unknown;
        };
        remoteMonthlyXp = Math.max(0, Math.trunc(mData.monthlyXp ?? 0));
        remoteMonthKey =
          typeof mData.monthKey === "string"
            ? mData.monthKey
            : currentSpMonthKey;
        const tsMs = toTimestampMs(mData.xpUpdatedAt);
        if (tsMs > 0) remoteMonthlyXpUpdatedAt = tsMs;
      }
    } catch {
      // Best-effort monthly hydration.
    }
    return {
      displayName:
        typeof data.displayName === "string" && data.displayName.trim()
          ? data.displayName.trim().slice(0, 28)
          : "Estudante",
      avatarId:
        typeof data.avatarId === "string" && ALLOWED_AVATAR_IDS.has(data.avatarId)
          ? (data.avatarId as AvatarId)
          : "fox",
      avatarTone: sanitizeAvatarTone(
        typeof data.avatarTone === "string" ? data.avatarTone : undefined,
      ),
      totalXp: Math.max(0, Math.trunc(data.totalXp ?? 0)),
      weeklyXp: Math.max(0, Math.trunc(data.weeklyXp ?? 0)),
      weekKey: typeof data.weekKey === "string" ? data.weekKey : "",
      processedEventIds: Array.isArray(data.processedEventIds)
        ? data.processedEventIds.filter(
            (id): id is string => typeof id === "string",
          )
        : [],
      ...(remoteMonthlyXp !== undefined ? { monthlyXp: remoteMonthlyXp } : {}),
      ...(remoteMonthKey ? { monthKey: remoteMonthKey } : {}),
      ...(remoteMonthlyXpUpdatedAt !== undefined
        ? { monthlyXpUpdatedAt: remoteMonthlyXpUpdatedAt }
        : {}),
    };
  } catch {
    return null;
  }
}

/**
 * Fetches live global weekly standings from Firestore and merges simulated bot
 * backfill only when fewer than 10 real active players exist for `weekKey`.
 */
export async function fetchGlobalWeeklyStandings(
  snapshot: EngagementSnapshot,
  localFallbackStandings: LeagueStanding[],
): Promise<GlobalStandingsResult> {
  if (!isFirebaseConfigured()) {
    return {
      standings: localFallbackStandings,
      mode: "local",
      realPlayerCount: 0,
      outsideTopLimit: false,
    };
  }

  try {
    const services = getFirebaseServices();
    if (!services) {
      return {
        standings: localFallbackStandings,
        mode: "local",
        realPlayerCount: 0,
        outsideTopLimit: false,
      };
    }

    const user = await ensureAnonymousSession();
    if (!user) {
      return {
        standings: localFallbackStandings,
        mode: "local",
        realPlayerCount: 0,
        outsideTopLimit: false,
      };
    }

    const weekKey = snapshot.state.league.weekKey;
    const entriesRef = collection(
      services.db,
      "leaderboard_weekly",
      weekKey,
      "entries",
    );
    const topQuery = query(
      entriesRef,
      orderBy("weeklyXp", "desc"),
      limit(TOP_QUERY_LIMIT),
    );
    const querySnap = await getDocs(topQuery);

    const realEntries: LeagueStanding[] = [];
    let currentUserFound = false;

    querySnap.forEach((docSnap) => {
      const data = docSnap.data() as {
        displayName?: string;
        avatarId?: AvatarId;
        avatarTone?: string;
        avatarLoadout?: unknown;
        weeklyXp?: number;
      };
      const isMe = docSnap.id === user.uid;
      if (isMe) currentUserFound = true;
      const name = (data.displayName ?? "Estudante").trim() || "Estudante";
      const avatarLoadout = sanitizePublicAvatarLoadout(data.avatarLoadout);
      realEntries.push({
        id: docSnap.id,
        name,
        initial: name.charAt(0).toLocaleUpperCase("pt-BR"),
        avatarId:
          typeof data.avatarId === "string" &&
          ALLOWED_AVATAR_IDS.has(data.avatarId)
            ? data.avatarId
            : "fox",
        tone: sanitizeAvatarTone(data.avatarTone),
        xp: Math.max(0, Math.trunc(data.weeklyXp ?? 0)),
        isPlayer: isMe,
        isBot: false,
        ...(avatarLoadout ? { avatarLoadout } : {}),
      });
    });

    const outsideTopLimit = !currentUserFound && querySnap.size >= TOP_QUERY_LIMIT;

    if (!currentUserFound) {
      const playerName = getPreferredDisplayName(snapshot.profile);
      realEntries.push({
        id: user.uid,
        name: playerName,
        initial: playerName.charAt(0).toLocaleUpperCase("pt-BR") || "E",
        avatarId: snapshot.profile.avatarId,
        tone: sanitizeAvatarTone(snapshot.profile.avatarTone),
        xp: snapshot.state.weeklyXp,
        isPlayer: true,
        isBot: false,
      });
    }

    const realPlayerCount = realEntries.length;
    const combined: LeagueStanding[] = [...realEntries];

    if (realPlayerCount < MIN_LEAGUE_SIZE) {
      const botsNeeded = MIN_LEAGUE_SIZE - realPlayerCount;
      const bots = localFallbackStandings
        .filter((item) => !item.isPlayer)
        .slice(0, botsNeeded)
        .map((bot) => ({ ...bot, isBot: true }));
      combined.push(...bots);
    }

    combined.sort(
      (left, right) =>
        right.xp - left.xp || left.name.localeCompare(right.name),
    );

    return {
      standings: combined,
      mode: "live",
      realPlayerCount,
      outsideTopLimit,
    };
  } catch {
    return {
      standings: localFallbackStandings,
      mode: "local",
      realPlayerCount: 0,
      outsideTopLimit: false,
    };
  }
}

async function queryMonthlyEntries(
  monthKey: string,
  maxCount: number,
  currentUid?: string,
): Promise<{ entries: MonthlyLeagueStanding[]; rawSize: number; currentUserFound: boolean } | null> {
  const services = getFirebaseServices();
  if (!services) return null;
  const entriesRef = collection(
    services.db,
    "leaderboard_monthly",
    monthKey,
    "entries",
  );

  let querySnap;
  try {
    const orderedQuery = query(
      entriesRef,
      orderBy("monthlyXp", "desc"),
      orderBy("xpUpdatedAt", "desc"),
      limit(maxCount),
    );
    querySnap = await getDocs(orderedQuery);
  } catch {
    // Graceful fallback when composite index is still building or undeployed.
    const fallbackQuery = query(
      entriesRef,
      orderBy("monthlyXp", "desc"),
      limit(maxCount),
    );
    querySnap = await getDocs(fallbackQuery);
  }

  const entries: MonthlyLeagueStanding[] = [];
  let currentUserFound = false;

  querySnap.forEach((docSnap) => {
    const data = docSnap.data() as {
      displayName?: string;
      avatarId?: AvatarId;
      avatarTone?: string;
      avatarLoadout?: unknown;
      monthlyXp?: number;
      xpUpdatedAt?: unknown;
      updatedAt?: unknown;
    };
    const xp = Math.max(0, Math.trunc(data.monthlyXp ?? 0));
    if (xp <= 0) return;
    const isMe = Boolean(currentUid && docSnap.id === currentUid);
    if (isMe) currentUserFound = true;
    const name = (data.displayName ?? "Estudante").trim() || "Estudante";
    const avatarLoadout = sanitizePublicAvatarLoadout(data.avatarLoadout);
    entries.push({
      id: docSnap.id,
      name,
      initial: name.charAt(0).toLocaleUpperCase("pt-BR") || "E",
      avatarId:
        typeof data.avatarId === "string" &&
        ALLOWED_AVATAR_IDS.has(data.avatarId)
          ? data.avatarId
          : "fox",
      tone: sanitizeAvatarTone(data.avatarTone),
      xp,
      xpUpdatedAtMs: toTimestampMs(data.xpUpdatedAt ?? data.updatedAt),
      isPlayer: isMe,
      isBot: false,
      ...(avatarLoadout ? { avatarLoadout } : {}),
    });
  });

  return {
    entries: sortMonthlyStandings(entries),
    rawSize: querySnap.size,
    currentUserFound,
  };
}

/**
 * Fetches live human-only monthly standings from `leaderboard_monthly/{monthKey}/entries`.
 * Never injects simulated bots. Tie-breaks equal `monthlyXp` by most recent `xpUpdatedAt`.
 */
export async function fetchGlobalMonthlyStandings(
  snapshot: EngagementSnapshot,
  monthKey?: string,
  topLimit = TOP_QUERY_LIMIT,
): Promise<MonthlyStandingsResult> {
  const targetMonthKey = monthKey || snapshot.state.monthKey || getMonthKey();
  const playerName = getPreferredDisplayName(snapshot.profile);
  const localOnlyEntry: MonthlyLeagueStanding = {
    id: "local-player",
    name: playerName,
    initial: playerName.charAt(0).toLocaleUpperCase("pt-BR") || "E",
    avatarId: snapshot.profile.avatarId,
    tone: sanitizeAvatarTone(snapshot.profile.avatarTone),
    xp:
      targetMonthKey === (snapshot.state.monthKey || getMonthKey())
        ? Math.max(0, Math.trunc(snapshot.state.monthlyXp ?? 0))
        : 0,
    xpUpdatedAtMs: snapshot.state.monthlyXpUpdatedAt ?? 0,
    isPlayer: true,
    isBot: false,
  };

  const localFallbackList = localOnlyEntry.xp > 0 ? [localOnlyEntry] : [];

  if (!isFirebaseConfigured()) {
    return {
      standings: localFallbackList,
      mode: "local",
      monthKey: targetMonthKey,
      realPlayerCount: localFallbackList.length,
      outsideTopLimit: false,
    };
  }

  try {
    const user = await ensureAnonymousSession();
    if (!user) {
      return {
        standings: localFallbackList,
        mode: "local",
        monthKey: targetMonthKey,
        realPlayerCount: localFallbackList.length,
        outsideTopLimit: false,
      };
    }

    const queried = await queryMonthlyEntries(targetMonthKey, topLimit, user.uid);
    if (!queried) {
      return {
        standings: localFallbackList,
        mode: "local",
        monthKey: targetMonthKey,
        realPlayerCount: localFallbackList.length,
        outsideTopLimit: false,
      };
    }

    const entries = [...queried.entries];
    const outsideTopLimit =
      localOnlyEntry.xp > 0 &&
      !queried.currentUserFound &&
      queried.rawSize >= topLimit;

    if (!queried.currentUserFound && localOnlyEntry.xp > 0) {
      entries.push({
        ...localOnlyEntry,
        id: user.uid,
      });
    }

    const sorted = sortMonthlyStandings(entries);
    return {
      standings: sorted,
      mode: "live",
      monthKey: targetMonthKey,
      realPlayerCount: sorted.length,
      outsideTopLimit,
    };
  } catch {
    return {
      standings: localFallbackList,
      mode: "local",
      monthKey: targetMonthKey,
      realPlayerCount: localFallbackList.length,
      outsideTopLimit: false,
    };
  }
}

/**
 * Fetches the frozen Top 5 human learners for a closed calendar month (`YYYY-MM`).
 * Read-only, zero bots, graceful fallback when offline/unconfigured/empty.
 */
export async function fetchFrozenMonthlyTop5(
  monthKey: string,
): Promise<MonthlyHallOfFameResult> {
  if (!isFirebaseConfigured()) {
    return { entries: [], mode: "local", monthKey };
  }
  try {
    const user = await ensureAnonymousSession();
    if (!user) {
      return { entries: [], mode: "local", monthKey };
    }
    const queried = await queryMonthlyEntries(monthKey, 5, user.uid);
    if (!queried) {
      return { entries: [], mode: "local", monthKey };
    }
    return {
      entries: queried.entries.slice(0, 5),
      mode: "live",
      monthKey,
    };
  } catch {
    return { entries: [], mode: "local", monthKey };
  }
}

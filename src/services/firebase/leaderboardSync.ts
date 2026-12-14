import {
  collection,
  getDocs,
  limit,
  orderBy,
  query,
} from "firebase/firestore";
import { getAccountUser } from "./auth";
import { flushAccount, readCloudAccount, scheduleAccountFlush, type SyncResult } from "./accountSync";
import { captureAccount, getAccountStatus, onAccountInvalidated } from "../progress/accountSession";
import { getFirebaseServices, isFirebaseConfigured } from "./config";
import {
  ALLOWED_AVATAR_IDS,
  getMonthKey,
  getPreferredDisplayName,
  sanitizeAvatarTone,
  type AvatarId,
  type EngagementSnapshot,
  type LeagueStanding,
} from "../progress/engagement";
import {
  sanitizePublicAvatarLoadout,
} from "../progress/leagueAvatars";

const MAX_DELTA_PER_SYNC = 500;
const MAX_INITIAL_MONTHLY_XP = 15000;
const MAX_INITIAL_TOTAL_XP = 50000;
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

const STANDINGS_CACHE_TTL_MS = 60_000;
type WeeklyCacheEntry = {
  fetchedAt: number;
  rawSize: number;
  realEntries: LeagueStanding[];
};
type MonthlyCacheEntry = {
  fetchedAt: number;
  rawSize: number;
  entries: MonthlyLeagueStanding[];
};
const weeklyStandingsCache = new Map<string, WeeklyCacheEntry>();
const monthlyStandingsCache = new Map<string, MonthlyCacheEntry>();
const frozenMonthlyTop5Cache = new Map<string, MonthlyHallOfFameResult>();
function clearLeaderboardCaches() {
  weeklyStandingsCache.clear();
  monthlyStandingsCache.clear();
  frozenMonthlyTop5Cache.clear();
}
onAccountInvalidated(clearLeaderboardCaches);

export function enqueueLeaderboardSync(_snapshot?: EngagementSnapshot, _event?: { eventId: string; deltaXp: number }): Promise<SyncResult> {
  try { return flushAccount(captureAccount()); } catch (error) { return Promise.resolve({ status: "failed", message: String(error) }); }
}
export function scheduleLeaderboardSync(): void {
  if (getAccountStatus().phase !== "ready") return;
  scheduleAccountFlush();
}
export function scheduleLeaderboardAvatarSync(_getSnapshot: () => EngagementSnapshot | null): void {
  if (getAccountStatus().phase !== "ready") return;
  scheduleAccountFlush();
}
export function flushPendingLeaderboardAvatarSync(_getSnapshot?: () => EngagementSnapshot | null): Promise<SyncResult> {
  return enqueueLeaderboardSync();
}
export async function pullRemoteUserState(uid: string): Promise<RemoteUserState | null> {
  const context = captureAccount();
  if (context.uid !== uid) throw new Error("Sess?o alterada.");
  const remote = await readCloudAccount(context);
  return remote.user as RemoteUserState | null;
}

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

    const user = getAccountUser();
    if (!user) {
      return {
        standings: localFallbackStandings,
        mode: "local",
        realPlayerCount: 0,
        outsideTopLimit: false,
      };
    }

    const weekKey = snapshot.state.league.weekKey;
    const cacheKey = `${user.uid}:${weekKey}`;
    const cached = weeklyStandingsCache.get(cacheKey);
    let cachedRealEntries: LeagueStanding[];
    let rawSize: number;

    if (cached && Date.now() - cached.fetchedAt < STANDINGS_CACHE_TTL_MS) {
      cachedRealEntries = cached.realEntries;
      rawSize = cached.rawSize;
    } else {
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

      const queriedEntries: LeagueStanding[] = [];
      querySnap.forEach((docSnap) => {
        const data = docSnap.data() as {
          displayName?: string;
          avatarId?: AvatarId;
          avatarTone?: string;
          avatarLoadout?: unknown;
          weeklyXp?: number;
        };
        const isMe = docSnap.id === user.uid;
        const name = (data.displayName ?? "Estudante").trim() || "Estudante";
        const avatarLoadout = sanitizePublicAvatarLoadout(data.avatarLoadout);
        queriedEntries.push({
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

      rawSize = querySnap.size;
      cachedRealEntries = queriedEntries;
      if (getAccountUser()?.uid === user.uid) {
        weeklyStandingsCache.set(cacheKey, {
          fetchedAt: Date.now(),
          rawSize,
          realEntries: queriedEntries,
        });
      }
    }

    const playerName = getPreferredDisplayName(snapshot.profile);
    let currentUserFound = false;
    const realEntries: LeagueStanding[] = cachedRealEntries.map((entry) => {
      if (entry.id !== user.uid) return { ...entry, isPlayer: false };
      currentUserFound = true;
      return {
        ...entry,
        name: playerName,
        initial: playerName.charAt(0).toLocaleUpperCase("pt-BR") || "E",
        avatarId: snapshot.profile.avatarId,
        tone: sanitizeAvatarTone(snapshot.profile.avatarTone),
        xp: Math.max(0, Math.trunc(snapshot.state.weeklyXp)),
        isPlayer: true,
        isBot: false,
      };
    });

    const outsideTopLimit = !currentUserFound && rawSize >= TOP_QUERY_LIMIT;

    if (!currentUserFound) {
      realEntries.push({
        id: user.uid,
        name: playerName,
        initial: playerName.charAt(0).toLocaleUpperCase("pt-BR") || "E",
        avatarId: snapshot.profile.avatarId,
        tone: sanitizeAvatarTone(snapshot.profile.avatarTone),
        xp: Math.max(0, Math.trunc(snapshot.state.weeklyXp)),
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
    const user = getAccountUser();
    if (!user) {
      return {
        standings: localFallbackList,
        mode: "local",
        monthKey: targetMonthKey,
        realPlayerCount: localFallbackList.length,
        outsideTopLimit: false,
      };
    }

    const cacheKey = `${user.uid}:${targetMonthKey}:${topLimit}`;
    const cached = monthlyStandingsCache.get(cacheKey);
    let rawSize: number;
    let baseEntries: MonthlyLeagueStanding[];

    if (cached && Date.now() - cached.fetchedAt < STANDINGS_CACHE_TTL_MS) {
      rawSize = cached.rawSize;
      baseEntries = cached.entries;
    } else {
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
      rawSize = queried.rawSize;
      baseEntries = queried.entries;
      if (getAccountUser()?.uid === user.uid) {
        monthlyStandingsCache.set(cacheKey, {
          fetchedAt: Date.now(),
          rawSize,
          entries: queried.entries,
        });
      }
    }

    const isCurrentMonth = targetMonthKey === (snapshot.state.monthKey || getMonthKey());
    let currentUserFound = false;
    const entries: MonthlyLeagueStanding[] = baseEntries.map((entry) => {
      if (entry.id !== user.uid) return { ...entry, isPlayer: false };
      currentUserFound = true;
      return {
        ...entry,
        name: localOnlyEntry.name,
        initial: localOnlyEntry.initial,
        avatarId: localOnlyEntry.avatarId,
        tone: localOnlyEntry.tone,
        xp: isCurrentMonth ? Math.max(entry.xp, localOnlyEntry.xp) : entry.xp,
        xpUpdatedAtMs: isCurrentMonth ? Math.max(entry.xpUpdatedAtMs, localOnlyEntry.xpUpdatedAtMs) : entry.xpUpdatedAtMs,
        isPlayer: true,
        isBot: false,
      };
    });

    const outsideTopLimit =
      localOnlyEntry.xp > 0 &&
      !currentUserFound &&
      rawSize >= topLimit;

    if (!currentUserFound && localOnlyEntry.xp > 0) {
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
    const user = getAccountUser();
    if (!user) {
      return { entries: [], mode: "local", monthKey };
    }
    const cacheKey = `${user.uid}:${monthKey}`;
    const cached = frozenMonthlyTop5Cache.get(cacheKey);
    if (cached) {
      return {
        ...cached,
        entries: cached.entries.map((entry) => ({ ...entry })),
      };
    }
    const queried = await queryMonthlyEntries(monthKey, 5, user.uid);
    if (!queried) {
      return { entries: [], mode: "local", monthKey };
    }
    const result: MonthlyHallOfFameResult = {
      entries: queried.entries.slice(0, 5),
      mode: "live",
      monthKey,
    };
    if (getAccountUser()?.uid === user.uid) {
      frozenMonthlyTop5Cache.set(cacheKey, result);
    }
    return {
      ...result,
      entries: result.entries.map((entry) => ({ ...entry })),
    };
  } catch {
    return { entries: [], mode: "local", monthKey };
  }
}

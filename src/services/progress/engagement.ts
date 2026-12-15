import { assertAccount, captureAccount, trackAccountWork, accountStorageKey, type AccountContext } from "./accountSession";
import { progressTransaction, recordFieldIntents, recordXpDelta, recordWalletDelta, SYNC_STORE, type SyncMetadata } from "./syncMetadata";
import {
  ENGAGEMENT_STORE,
  GAME_SESSION_STORE,
  getProgressDatabase,
  getProgressSnapshot,
  PROGRESS_UPDATED_EVENT,
  SRS_STORE,
  WALLET_STORE,
} from "./localProgress";
import { normalizeWalletRecord, retainCoinEventIds, WALLET_UPDATED_EVENT, type AvatarWalletRecord } from "./avatarWallet";
import type { AvatarLoadout } from "../../content/avatars/catalog";
import { summarizeGrammarCourseProgress } from "./grammarCourseProgress";
import { getLeagueTierForWeeklyXp } from "./leagues";
import { generateNaturalLeagueBots } from "./leagueBots";
import {
  enqueueLeaderboardSync,
  scheduleLeaderboardSync,
  type RemoteUserState,
} from "../firebase/leaderboardSync";

const ENGAGEMENT_KEY = "local-player";
interface CoinReward { eventId: string; amount: number }
let mutationQueue: Promise<void> = Promise.resolve();
export const ENGAGEMENT_UPDATED_EVENT = "ingles-em-jogo-engagement-updated";
export const ENGAGEMENT_SCHEMA_VERSION = 1;

export type AvatarId =
  | "fox"
  | "owl"
  | "lion"
  | "panda"
  | "koala"
  | "tiger"
  | "dolphin"
  | "eagle"
  | "cat"
  | "dog"
  | "rocket"
  | "star";

export const PRESET_AVATARS: { id: AvatarId; emoji: string; label: string }[] = [
  { id: "fox", emoji: "🦊", label: "Raposa" },
  { id: "owl", emoji: "🦉", label: "Coruja" },
  { id: "lion", emoji: "🦁", label: "Leão" },
  { id: "panda", emoji: "🐼", label: "Panda" },
  { id: "koala", emoji: "🐨", label: "Coala" },
  { id: "tiger", emoji: "🐯", label: "Tigre" },
  { id: "dolphin", emoji: "🐬", label: "Golfinho" },
  { id: "eagle", emoji: "🦅", label: "Águia" },
  { id: "cat", emoji: "🐱", label: "Gato" },
  { id: "dog", emoji: "🐶", label: "Cachorro" },
  { id: "rocket", emoji: "🚀", label: "Foguete" },
  { id: "star", emoji: "⭐", label: "Estrela" },
];

export const ALLOWED_AVATAR_IDS = new Set<string>(
  PRESET_AVATARS.map((item) => item.id),
);

export const ALLOWED_AVATAR_TONES = new Set<string>([
  "cyan",
  "wine",
  "violet",
  "green",
  "orange",
]);

export function sanitizeAvatarTone(avatarTone?: string): string {
  return avatarTone && ALLOWED_AVATAR_TONES.has(avatarTone)
    ? avatarTone
    : "cyan";
}

export function getAvatarEmoji(avatarId?: string): string {
  return (
    PRESET_AVATARS.find((item) => item.id === avatarId)?.emoji ??
    PRESET_AVATARS[0].emoji
  );
}

export interface LocalPlayerProfile {
  displayName: string;
  learnerName?: string;
  avatarInitial: string;
  avatarId: AvatarId;
  avatarTone: string;
}

export const DEFAULT_DISPLAY_NAME = "Estudante";
const LEGACY_DEFAULT_DISPLAY_NAME = "Jogador";

export function isDefaultDisplayName(name?: string | null): boolean {
  const clean = (name ?? "").trim();
  return (
    !clean ||
    clean === DEFAULT_DISPLAY_NAME ||
    clean === LEGACY_DEFAULT_DISPLAY_NAME
  );
}

export function getPreferredDisplayName(
  profile?: Partial<LocalPlayerProfile> | null,
): string {
  const alias = profile?.displayName?.trim() ?? "";
  if (alias && alias !== LEGACY_DEFAULT_DISPLAY_NAME) {
    return alias;
  }
  return DEFAULT_DISPLAY_NAME;
}

export interface DailyMission {
  date: string;
  grammarAnswers: number;
  grammarSessionCompleted: boolean;
  reviewCompleted?: boolean;
  vocabularyCardsRevealed: string[];
  gameGrammarCompleted: boolean;
  gameVocabularyCompleted: boolean;
  gameValidChallengesResolved: number;
  reviewMissionDone?: boolean;
  learningMissionDone?: boolean;
  applicationMissionDone?: boolean;
  completedActivityKeys?: string[];
  tier2CoinGranted?: boolean;
  tier3CoinGranted?: boolean;
  completed: boolean;
  bonusGranted: boolean;
}

export interface DailyMissionStatusSummary {
  reviewDone: boolean;
  learningDone: boolean;
  applicationDone: boolean;
  completedCount: number;
  dailyGoalComplete: boolean;
  allThreeComplete: boolean;
}

export function getDailyMissionStatus(
  mission: DailyMission | undefined,
): DailyMissionStatusSummary {
  const reviewDone = Boolean(
    mission?.reviewMissionDone ||
      mission?.reviewCompleted ||
      (mission?.vocabularyCardsRevealed.length ?? 0) >= 5,
  );
  const learningDone = Boolean(
    mission?.learningMissionDone ||
      (mission?.completed && mission?.grammarSessionCompleted),
  );
  const applicationDone = Boolean(
    mission?.applicationMissionDone ||
      (mission?.completed &&
        (mission?.gameGrammarCompleted || mission?.gameVocabularyCompleted)),
  );
  const completedCount =
    Number(reviewDone) + Number(learningDone) + Number(applicationDone);
  return {
    reviewDone,
    learningDone,
    applicationDone,
    completedCount,
    dailyGoalComplete: Boolean(mission?.completed) || completedCount >= 2,
    allThreeComplete: completedCount >= 3,
  };
}

export interface AchievementState {
  unlocked: boolean;
  unlockedAt?: string;
  progress: number;
}

export type AchievementId =
  | "first-step"
  | "sharp-aim"
  | "full-week"
  | "explorer"
  | "visual-vocabulary"
  | "no-stumble";

export interface LeagueParticipant {
  id: string;
  name: string;
  initial: string;
  avatarId: AvatarId;
  tone: string;
  baseXp: number;
}

export interface MonthlyActivityCompletions {
  monthKey: string;
  counts: Record<string, number>;
}

export interface ActivityXpYield {
  completions: number;
  multiplier: number;
  percent: 100 | 50 | 25 | 10 | 0;
}

export interface EngagementState {
  schemaVersion: number;
  migrationVersion: number;
  totalXp: number;
  weeklyXp: number;
  monthlyXp?: number;
  monthKey?: string;
  monthlyXpUpdatedAt?: number;
  currentStreak: number;
  longestStreak: number;
  lastActiveDate?: string;
  activeDates: string[];
  weeklyActivity: Record<string, number>;
  dailyMission: DailyMission;
  achievements: Record<AchievementId, AchievementState>;
  league: {
    weekKey: string;
    simulatedParticipants: LeagueParticipant[];
  };
  processedEvents: Record<string, true>;
  claimedGrammarRewards?: Record<string, true>;
  monthlyActivityCompletions?: MonthlyActivityCompletions;
}

export interface GrammarSessionRewardMeta {
  kind: "grammar_practice" | "game" | "review";
  topicId?: string;
  mode?: string;
  activityKey?: string;
}

export interface EngagementRecord {
  key: typeof ENGAGEMENT_KEY;
  profile: LocalPlayerProfile;
  state: EngagementState;
}

export interface EngagementSnapshot {
  profile: LocalPlayerProfile;
  state: EngagementState;
}

export interface LeagueStanding {
  id: string;
  name: string;
  initial: string;
  avatarId: AvatarId;
  tone: string;
  xp: number;
  isPlayer: boolean;
  isBot?: boolean;
  avatarLoadout?: AvatarLoadout | null;
}

export interface LevelSummary {
  level: number;
  title: string;
  xpIntoLevel: number;
  xpForNextLevel: number;
  progress: number;
}

const PARTICIPANTS: LeagueParticipant[] = [
  { id: "lucas", name: "Lucas", initial: "L", avatarId: "lion", tone: "gold", baseXp: 460 },
  { id: "marina", name: "Marina", initial: "M", avatarId: "owl", tone: "cyan", baseXp: 420 },
  { id: "ana", name: "Ana", initial: "A", avatarId: "cat", tone: "blue", baseXp: 390 },
  { id: "rafael", name: "Rafael", initial: "R", avatarId: "eagle", tone: "violet", baseXp: 350 },
  { id: "camila", name: "Camila", initial: "C", avatarId: "panda", tone: "wine", baseXp: 320 },
  { id: "bruno", name: "Bruno", initial: "B", avatarId: "tiger", tone: "orange", baseXp: 285 },
  { id: "sofia", name: "Sofia", initial: "S", avatarId: "dolphin", tone: "green", baseXp: 250 },
  { id: "diego", name: "Diego", initial: "D", avatarId: "dog", tone: "blue", baseXp: 215 },
  { id: "helena", name: "Helena", initial: "H", avatarId: "koala", tone: "cyan", baseXp: 180 },
  { id: "caio", name: "Caio", initial: "C", avatarId: "rocket", tone: "orange", baseXp: 145 },
];

export const DEFAULT_PROFILE: LocalPlayerProfile = {
  displayName: DEFAULT_DISPLAY_NAME,
  avatarInitial: "E",
  avatarId: "fox",
  avatarTone: "cyan",
};

export const SAO_PAULO_TIME_ZONE = "America/Sao_Paulo";

export interface SaoPauloDateParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  isoWeekday: number; // 1 = Monday .. 7 = Sunday
  dateKey: string; // YYYY-MM-DD in America/Sao_Paulo
  weekKey: string; // Monday YYYY-MM-DD in America/Sao_Paulo
  monthKey: string; // YYYY-MM in America/Sao_Paulo
  elapsedMinutesInWeek: number; // 0 at Mon 00:00 SP .. 10079 at Sun 23:59 SP
}

const SP_PARTS_FORMATTER = new Intl.DateTimeFormat("en-US", {
  timeZone: SAO_PAULO_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

function formatUtcDateKey(utcDate: Date): string {
  const year = utcDate.getUTCFullYear();
  const month = String(utcDate.getUTCMonth() + 1).padStart(2, "0");
  const day = String(utcDate.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function getWeekKeyForDateKey(dateKey: string): string {
  const [year, month, day] = dateKey.split("-").map(Number);
  if (!year || !month || !day) return dateKey;
  const utc = new Date(Date.UTC(year, month - 1, day));
  const isoWeekday = utc.getUTCDay() || 7;
  utc.setUTCDate(utc.getUTCDate() - isoWeekday + 1);
  return formatUtcDateKey(utc);
}

export function getSaoPauloDateParts(value = new Date()): SaoPauloDateParts {
  const rawParts = SP_PARTS_FORMATTER.formatToParts(value);
  const map: Record<string, string> = {};
  for (const part of rawParts) {
    if (part.type !== "literal") map[part.type] = part.value;
  }
  const year = Number(map.year);
  const month = Number(map.month);
  const day = Number(map.day);
  const hour = Number(map.hour) % 24;
  const minute = Number(map.minute);
  const second = Number(map.second);
  const dateKey = `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  const monthKey = `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}`;
  const utc = new Date(Date.UTC(year, month - 1, day));
  const isoWeekday = utc.getUTCDay() || 7;
  const weekKey = getWeekKeyForDateKey(dateKey);
  const elapsedMinutesInWeek = (isoWeekday - 1) * 1440 + hour * 60 + minute;
  return {
    year,
    month,
    day,
    hour,
    minute,
    second,
    isoWeekday,
    dateKey,
    weekKey,
    monthKey,
    elapsedMinutesInWeek,
  };
}

function localDate(value = new Date()): string {
  return getSaoPauloDateParts(value).dateKey;
}

export function getWeekKey(value = new Date()): string {
  return getSaoPauloDateParts(value).weekKey;
}

export function getMonthKey(value = new Date()): string {
  return getSaoPauloDateParts(value).monthKey;
}

export function getMonthKeyForDateKey(dateKey: string): string {
  return dateKey.slice(0, 7);
}

export function getPreviousMonthKey(monthKey: string): string {
  const [year, month] = monthKey.split("-").map(Number);
  if (!year || !month) return monthKey;
  const prev = new Date(Date.UTC(year, month - 2, 1));
  return `${String(prev.getUTCFullYear()).padStart(4, "0")}-${String(prev.getUTCMonth() + 1).padStart(2, "0")}`;
}

export function formatMonthLabelPtBr(monthKey: string): string {
  const [year, month] = monthKey.split("-").map(Number);
  if (!year || !month) return monthKey;
  const months = [
    "Janeiro",
    "Fevereiro",
    "Março",
    "Abril",
    "Maio",
    "Junho",
    "Julho",
    "Agosto",
    "Setembro",
    "Outubro",
    "Novembro",
    "Dezembro",
  ];
  return `${months[(month - 1) % 12] ?? monthKey} ${year}`;
}

const MONTHLY_XP_DECAY_TIERS: readonly {
  multiplier: number;
  percent: 100 | 50 | 25 | 10 | 0;
}[] = [
  { multiplier: 1, percent: 100 },
  { multiplier: 0.5, percent: 50 },
  { multiplier: 0.25, percent: 25 },
  { multiplier: 0.1, percent: 10 },
  { multiplier: 0, percent: 0 },
];

export function getXpYieldForCount(completions: number): ActivityXpYield {
  const safeCount = Math.max(0, Math.trunc(completions));
  const tier =
    MONTHLY_XP_DECAY_TIERS[
      Math.min(safeCount, MONTHLY_XP_DECAY_TIERS.length - 1)
    ];
  return {
    completions: safeCount,
    multiplier: tier.multiplier,
    percent: tier.percent,
  };
}

export function applyMonthlyXpDecay(baseXp: number, multiplier: number): number {
  if (baseXp <= 0 || multiplier <= 0) return 0;
  return Math.round(baseXp * multiplier);
}

export function getActivityXpYield(
  snapshot: EngagementSnapshot | null | undefined,
  activityKey: string,
  now = new Date(),
): ActivityXpYield {
  const currentMonth = getMonthKey(now);
  const tracker = snapshot?.state.monthlyActivityCompletions;
  if (!tracker || tracker.monthKey !== currentMonth) {
    return getXpYieldForCount(0);
  }
  return getXpYieldForCount(tracker.counts[activityKey] ?? 0);
}

function getStateActivityYield(
  state: EngagementState,
  activityKey: string | undefined,
  monthKey: string,
): ActivityXpYield {
  if (!activityKey) return getXpYieldForCount(0);
  const tracker = state.monthlyActivityCompletions;
  if (!tracker || tracker.monthKey !== monthKey) {
    return getXpYieldForCount(0);
  }
  return getXpYieldForCount(tracker.counts[activityKey] ?? 0);
}

function incrementActivityCompletion(
  state: EngagementState,
  activityKey: string | undefined,
  monthKey: string,
) {
  if (!activityKey) return;
  if (
    !state.monthlyActivityCompletions ||
    state.monthlyActivityCompletions.monthKey !== monthKey
  ) {
    state.monthlyActivityCompletions = { monthKey, counts: {} };
  }
  state.monthlyActivityCompletions.counts[activityKey] =
    (state.monthlyActivityCompletions.counts[activityKey] ?? 0) + 1;
}

export function computeActiveDayCoinReward(weeklyActiveDayCount: number): number {
  if (weeklyActiveDayCount <= 0) return 0;
  return weeklyActiveDayCount === 1 ? 5 : 1;
}

function emptyAchievements(): Record<AchievementId, AchievementState> {
  return {
    "first-step": { unlocked: false, progress: 0 },
    "sharp-aim": { unlocked: false, progress: 0 },
    "full-week": { unlocked: false, progress: 0 },
    explorer: { unlocked: false, progress: 0 },
    "visual-vocabulary": { unlocked: false, progress: 0 },
    "no-stumble": { unlocked: false, progress: 0 },
  };
}

function newMission(date = localDate()): DailyMission {
  return {
    date,
    grammarAnswers: 0,
    grammarSessionCompleted: false,
    reviewCompleted: false,
    vocabularyCardsRevealed: [],
    gameGrammarCompleted: false,
    gameVocabularyCompleted: false,
    gameValidChallengesResolved: 0,
    reviewMissionDone: false,
    learningMissionDone: false,
    applicationMissionDone: false,
    completedActivityKeys: [],
    tier2CoinGranted: false,
    tier3CoinGranted: false,
    completed: false,
    bonusGranted: false,
  };
}

export function newState(now = new Date()): EngagementState {
  const monthKey = getMonthKey(now);
  return {
    schemaVersion: ENGAGEMENT_SCHEMA_VERSION,
    migrationVersion: 0,
    totalXp: 0,
    weeklyXp: 0,
    monthlyXp: 0,
    monthKey,
    currentStreak: 0,
    longestStreak: 0,
    activeDates: [],
    weeklyActivity: {},
    dailyMission: newMission(localDate(now)),
    achievements: emptyAchievements(),
    league: {
      weekKey: getWeekKey(now),
      simulatedParticipants: PARTICIPANTS,
    },
    processedEvents: {},
    claimedGrammarRewards: {},
    monthlyActivityCompletions: {
      monthKey,
      counts: {},
    },
  };
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error("Falha ao acessar o engajamento local."));
  });
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () =>
      reject(transaction.error ?? new Error("Falha ao salvar o engajamento local."));
    transaction.onabort = transaction.onerror;
  });
}

function normalizeRecord(record: EngagementRecord, now = new Date()): EngagementRecord {
  const sp = getSaoPauloDateParts(now);
  const today = sp.dateKey;
  const weekKey = sp.weekKey;
  const monthKey = sp.monthKey;
  const safeAvatarId: AvatarId = ALLOWED_AVATAR_IDS.has(record.profile?.avatarId)
    ? record.profile.avatarId
    : "fox";
  const safeAvatarTone = sanitizeAvatarTone(record.profile?.avatarTone);
  if (
    !record.profile ||
    record.profile.avatarId !== safeAvatarId ||
    record.profile.avatarTone !== safeAvatarTone
  ) {
    record.profile = {
      ...DEFAULT_PROFILE,
      ...record.profile,
      avatarId: safeAvatarId,
      avatarTone: safeAvatarTone,
    };
  }
  const state = record.state;
  if (state.dailyMission.date !== today) state.dailyMission = newMission(today);
  state.dailyMission.reviewCompleted ??= false;
  state.dailyMission.gameGrammarCompleted ??= false;
  state.dailyMission.gameVocabularyCompleted ??= false;
  state.dailyMission.gameValidChallengesResolved ??= 0;
  state.dailyMission.reviewMissionDone ??= Boolean(
    state.dailyMission.reviewCompleted ||
      state.dailyMission.vocabularyCardsRevealed.length >= 5,
  );
  state.dailyMission.learningMissionDone ??= false;
  state.dailyMission.applicationMissionDone ??= false;
  state.dailyMission.completedActivityKeys ??= [];
  state.dailyMission.tier2CoinGranted ??= false;
  state.dailyMission.tier3CoinGranted ??= false;
  if (state.league.weekKey !== weekKey) {
    state.weeklyXp = 0;
    state.league = { weekKey, simulatedParticipants: PARTICIPANTS };
  }
  if (state.monthKey !== monthKey) {
    state.monthKey = monthKey;
    state.monthlyXp = 0;
    state.monthlyXpUpdatedAt = undefined;
  } else {
    state.monthlyXp = Math.max(0, Math.trunc(state.monthlyXp ?? 0));
  }
  if (
    !state.monthlyActivityCompletions ||
    state.monthlyActivityCompletions.monthKey !== monthKey
  ) {
    state.monthlyActivityCompletions = { monthKey, counts: {} };
  } else {
    state.monthlyActivityCompletions.counts ??= {};
  }
  state.league.simulatedParticipants = state.league.simulatedParticipants.map(
    (participant, idx) => ({
      ...participant,
      avatarId: ALLOWED_AVATAR_IDS.has(participant.avatarId)
        ? participant.avatarId
        : PARTICIPANTS[idx % PARTICIPANTS.length].avatarId,
    }),
  );
  state.schemaVersion = ENGAGEMENT_SCHEMA_VERSION;
  state.processedEvents ??= {};
  state.claimedGrammarRewards ??= {};
  state.weeklyActivity ??= {};
  state.activeDates ??= [];
  state.achievements = { ...emptyAchievements(), ...state.achievements };
  return record;
}

function unlock(
  state: EngagementState,
  id: AchievementId,
  progress: number,
  target: number,
  at: string,
  rewards: CoinReward[],
) {
  const achievement = state.achievements[id];
  achievement.progress = Math.max(
    achievement.progress,
    Math.min(progress, target),
  );
  if (!achievement.unlocked && progress >= target) {
    achievement.unlocked = true;
    achievement.unlockedAt = at;
    rewards.push({ eventId: `coin:ach:${id}`, amount: 50 });
  }
}

function updateDerivedAchievements(
  state: EngagementState,
  at: string,
  values: {
    sessions?: number;
    accuracy?: number;
    uniqueQuestions?: number;
    bestAnswerStreak?: number;
    vocabularyCompleted?: boolean;
  },
  rewards: CoinReward[],
) {
  if (values.sessions !== undefined) unlock(state, "first-step", values.sessions, 1, at, rewards);
  if (values.accuracy !== undefined) unlock(state, "sharp-aim", values.accuracy, 80, at, rewards);
  unlock(state, "full-week", state.longestStreak, 7, at, rewards);
  if (values.uniqueQuestions !== undefined) {
    unlock(state, "explorer", values.uniqueQuestions, 50, at, rewards);
  }
  if (values.bestAnswerStreak !== undefined) {
    unlock(state, "no-stumble", values.bestAnswerStreak, 10, at, rewards);
  }
  if (values.vocabularyCompleted) unlock(state, "visual-vocabulary", 24, 24, at, rewards);
}

function grantXp(
  state: EngagementState,
  amount: number,
  date: string,
  atMs = Date.now(),
) {
  if (amount <= 0) return;
  state.totalXp += amount;
  if (getWeekKeyForDateKey(date) === state.league.weekKey) {
    state.weeklyXp += amount;
  }
  if (getMonthKeyForDateKey(date) === state.monthKey) {
    state.monthlyXp = (state.monthlyXp ?? 0) + amount;
    state.monthlyXpUpdatedAt = atMs;
  }
  state.weeklyActivity[date] = (state.weeklyActivity[date] ?? 0) + amount;
}

function recordMissionActivityKey(state: EngagementState, activityKey?: string) {
  if (!activityKey) return;
  state.dailyMission.completedActivityKeys ??= [];
  if (!state.dailyMission.completedActivityKeys.includes(activityKey)) {
    state.dailyMission.completedActivityKeys.push(activityKey);
  }
}

function completeMissionIfReady(
  state: EngagementState,
  date: string,
  atMs = Date.now(),
  rewards?: CoinReward[],
) {
  const mission = state.dailyMission;
  const status = getDailyMissionStatus(mission);
  mission.completed = status.completedCount >= 2;
  if (mission.completed && !mission.bonusGranted) {
    mission.bonusGranted = true;
    grantXp(state, 80, date, atMs);
  }
  if (mission.completed && !mission.tier2CoinGranted) {
    mission.tier2CoinGranted = true;
    rewards?.push({ eventId: `coin:mission:${date}:t2`, amount: 5 });
  }
  if (status.allThreeComplete && !mission.tier3CoinGranted) {
    mission.tier3CoinGranted = true;
    rewards?.push({ eventId: `coin:mission:${date}:t3`, amount: 3 });
  }
}

function dayDifference(previous: string, current: string): number {
  const [py, pm, pd] = previous.split("-").map(Number);
  const [cy, cm, cd] = current.split("-").map(Number);
  const left = Date.UTC(py, pm - 1, pd);
  const right = Date.UTC(cy, cm - 1, cd);
  return Math.round((right - left) / 86_400_000);
}

interface ActiveDayResult {
  isNewActiveDay: boolean;
  weeklyActiveDayCount: number;
  weekKey: string;
}

function recordActiveDay(state: EngagementState, date: string): ActiveDayResult {
  const weekKey = getWeekKeyForDateKey(date);
  if (state.activeDates.includes(date)) {
    const weeklyActiveDayCount = state.activeDates.filter(
      (d) => getWeekKeyForDateKey(d) === weekKey,
    ).length;
    return { isNewActiveDay: false, weeklyActiveDayCount, weekKey };
  }
  state.activeDates.push(date);
  state.activeDates.sort();
  if (!state.lastActiveDate) {
    state.currentStreak = 1;
    state.lastActiveDate = date;
  } else {
    const difference = dayDifference(state.lastActiveDate, date);
    if (difference === 1) {
      state.currentStreak += 1;
      state.lastActiveDate = date;
    } else if (difference > 1) {
      state.currentStreak = 1;
      state.lastActiveDate = date;
    }
  }
  state.longestStreak = Math.max(state.longestStreak, state.currentStreak);
  const weeklyActiveDayCount = state.activeDates.filter(
    (d) => getWeekKeyForDateKey(d) === weekKey,
  ).length;
  return { isNewActiveDay: true, weeklyActiveDayCount, weekKey };
}

function grantActiveDayCoinsIfNew(result: ActiveDayResult | null, date: string, rewards: CoinReward[]) {
  if (!result || !result.isNewActiveDay) return;
  const reward = computeActiveDayCoinReward(result.weeklyActiveDayCount);
  if (reward > 0) {
    rewards.push({ eventId: `coin:wkday:${result.weekKey}:${date}`, amount: reward });
  }
}

async function migrate(record: EngagementRecord, context: AccountContext, rewards: CoinReward[]): Promise<EngagementRecord> {
  if (record.state.migrationVersion >= ENGAGEMENT_SCHEMA_VERSION) return record;
  const snapshot = await getProgressSnapshot(context);
  const at = new Date().toISOString();
  const totalCorrect = snapshot.questions.reduce((sum, item) => sum + item.correctCount, 0);
  const totalWrong = snapshot.questions.reduce((sum, item) => sum + item.wrongCount, 0);
  record.state.totalXp = totalCorrect * 10 + totalWrong * 2 + snapshot.sessions.length * 20;

  const dates = snapshot.sessions
    .map((session) => localDate(new Date(session.completedAt)))
    .filter((date, index, values) => values.indexOf(date) === index)
    .sort();
  dates.forEach((date) => recordActiveDay(record.state, date));

  const currentWeek = record.state.league.weekKey;
  record.state.weeklyXp = snapshot.sessions
    .filter((session) => getWeekKey(new Date(session.completedAt)) === currentWeek)
    .length * 20;
  for (const question of snapshot.questions) {
    if (getWeekKey(new Date(question.lastSeenAt)) === currentWeek) {
      record.state.weeklyXp += question.correctCount * 10 + question.wrongCount * 2;
    }
  }
  updateDerivedAchievements(record.state, at, {
    sessions: snapshot.sessions.length,
    accuracy: snapshot.sessions.reduce(
      (best, session) => Math.max(best, session.percentage),
      0,
    ),
    uniqueQuestions: snapshot.questions.length,
    bestAnswerStreak: snapshot.sessions.reduce(
      (best, session) => Math.max(best, session.bestStreak),
      0,
    ),
  }, rewards);
  record.state.migrationVersion = ENGAGEMENT_SCHEMA_VERSION;
  return record;
}

async function readRecord(now = new Date(), context = captureAccount()): Promise<EngagementRecord> {
  const database = await getProgressDatabase(context);
  const transaction = progressTransaction(database, ENGAGEMENT_STORE, "readonly");
  const existing = (await requestResult(
    transaction.objectStore(ENGAGEMENT_STORE).get(ENGAGEMENT_KEY),
  )) as EngagementRecord | undefined;
  await transactionDone(transaction);
  let record = normalizeRecord(
    existing ?? { key: ENGAGEMENT_KEY, profile: DEFAULT_PROFILE, state: newState(now) },
    now,
  );
  if (record.state.migrationVersion < ENGAGEMENT_SCHEMA_VERSION) {
    const rewards: CoinReward[] = [];
    record = await migrate(record, context, rewards);
    await writeRecord(record, false, context, undefined, undefined, rewards);
  }
  return record;
}

async function writeRecord(record: EngagementRecord, announce = true, context = captureAccount(), beforeProfile?: LocalPlayerProfile, beforeState?: EngagementState, rewards: CoinReward[] = []): Promise<void> {
  const database = await getProgressDatabase(context);
  const transaction = progressTransaction(database, rewards.length ? [ENGAGEMENT_STORE, WALLET_STORE] : ENGAGEMENT_STORE, "readwrite");
  const done = transactionDone(transaction);
  try {
    if (rewards.length) {
      const [raw, metadata] = await Promise.all([
        requestResult(transaction.objectStore(WALLET_STORE).get("local-player")) as Promise<AvatarWalletRecord | undefined>,
        requestResult(transaction.objectStore(SYNC_STORE).get("active")) as Promise<SyncMetadata | undefined>,
      ]);
      let wallet = normalizeWalletRecord(raw);
      for (const reward of rewards) {
        if (wallet.processedCoinEvents[reward.eventId] || metadata?.walletOps?.[reward.eventId] || metadata?.historicalRewardIds?.includes(reward.eventId)) continue;
        const next = { ...wallet, lifetimeCoinsEarned: wallet.lifetimeCoinsEarned + reward.amount,
          coins: wallet.coins + reward.amount, updatedAt: Math.max(Date.now(), wallet.updatedAt + 1),
          processedCoinEvents: Object.fromEntries(retainCoinEventIds([...Object.keys(wallet.processedCoinEvents), reward.eventId]).map(id => [id, true as const])) };
        recordWalletDelta(transaction, wallet, next);
        wallet = next;
      }
      transaction.objectStore(WALLET_STORE).put(wallet);
    }
    assertAccount(context);
    if (beforeState) recordXpDelta(transaction, beforeState, record.state);
    if (beforeProfile) recordFieldIntents(transaction, { displayName: beforeProfile.displayName, avatarId: beforeProfile.avatarId, avatarTone: beforeProfile.avatarTone }, { displayName: record.profile.displayName, avatarId: record.profile.avatarId, avatarTone: record.profile.avatarTone }, "profile");
    transaction.objectStore(ENGAGEMENT_STORE).put(record);
    await done;
  } catch (error) {
    try { transaction.abort(); } catch { /* Already completed/aborted. */ }
    await done.catch(() => undefined);
    throw error;
  }
  if (rewards.length) window.dispatchEvent(new CustomEvent(WALLET_UPDATED_EVENT));
  if (announce) {
    window.dispatchEvent(new CustomEvent(ENGAGEMENT_UPDATED_EVENT));
    window.dispatchEvent(new CustomEvent(PROGRESS_UPDATED_EVENT));
  }
}

function mutate(
  mutation: (record: EngagementRecord, rewards: CoinReward[]) => void | Promise<void>,
  now = new Date(),
  visualIntent = false,
): Promise<EngagementSnapshot> {
  const context = captureAccount();
  const operation = trackAccountWork(mutationQueue.then(async () => {
    if (!navigator.locks) throw new Error("Este navegador n?o permite coordenar abas com seguran?a.");
    return navigator.locks.request('speakup-account:' + context.uid, async () => {
      assertAccount(context);
      const record = await readRecord(now, context);
      const beforeProfile = { ...record.profile };
      const beforeState = structuredClone(record.state);
      const rewards: CoinReward[] = [];
      await mutation(record, rewards);
      assertAccount(context);
      await writeRecord(record, true, context, visualIntent ? beforeProfile : undefined, beforeState, rewards);
      return { profile: record.profile, state: record.state };
    });
  }));
  mutationQueue = operation.then(
    () => undefined,
    () => undefined,
  );
  return operation;
}

export async function getEngagementSnapshot(): Promise<EngagementSnapshot> {
  const record = await readRecord();
  return { profile: record.profile, state: record.state };
}

export async function updateLocalProfile(
  displayName: string | undefined,
  avatarTone: string,
  avatarId?: AvatarId,
  learnerName?: string,
): Promise<EngagementSnapshot> {
  const snapshot = await mutate((record) => {
    const cleanLearner =
      learnerName !== undefined
        ? learnerName.trim().slice(0, 40)
        : (record.profile.learnerName ?? "");
    const cleanName =
      (displayName === undefined ? getPreferredDisplayName(record.profile) : displayName.trim().slice(0, 28)) ||
      DEFAULT_DISPLAY_NAME;
    const nextAvatarId =
      avatarId && ALLOWED_AVATAR_IDS.has(avatarId)
        ? avatarId
        : record.profile.avatarId;
    record.profile = {
      displayName: cleanName,
      ...(cleanLearner ? { learnerName: cleanLearner } : {}),
      avatarInitial: cleanName.charAt(0).toLocaleUpperCase("pt-BR"),
      avatarId: nextAvatarId,
      avatarTone: sanitizeAvatarTone(avatarTone),
    };
  }, new Date(), true);
  void enqueueLeaderboardSync(snapshot);
  return snapshot;
}

export async function mergeRemoteUserState(
  remote: RemoteUserState,
): Promise<EngagementSnapshot> {
  return mutate((record) => {
    const currentWeek = record.state.league.weekKey;
    const hasDefaultLocalName = isDefaultDisplayName(record.profile.displayName);
    if (hasDefaultLocalName && remote.displayName && !isDefaultDisplayName(remote.displayName)) {
      record.profile = {
        ...record.profile,
        displayName: remote.displayName.slice(0, 28),
        avatarInitial: remote.displayName.charAt(0).toLocaleUpperCase("pt-BR"),
        avatarId: ALLOWED_AVATAR_IDS.has(remote.avatarId)
          ? remote.avatarId
          : record.profile.avatarId,
        avatarTone: sanitizeAvatarTone(remote.avatarTone || record.profile.avatarTone),
      };
    }
    record.state.totalXp = Math.max(record.state.totalXp, remote.totalXp);
    if (remote.weekKey === currentWeek) {
      record.state.weeklyXp = Math.max(record.state.weeklyXp, remote.weeklyXp);
    }
    if (
      remote.monthKey &&
      remote.monthKey === record.state.monthKey &&
      typeof remote.monthlyXp === "number"
    ) {
      const nextMonthly = Math.max(
        record.state.monthlyXp ?? 0,
        Math.max(0, Math.trunc(remote.monthlyXp)),
      );
      record.state.monthlyXp = nextMonthly;
      if (
        typeof remote.monthlyXpUpdatedAt === "number" &&
        remote.monthlyXpUpdatedAt > (record.state.monthlyXpUpdatedAt ?? 0)
      ) {
        record.state.monthlyXpUpdatedAt = remote.monthlyXpUpdatedAt;
      }
    }
    for (const eventId of remote.processedEventIds) {
      record.state.processedEvents[eventId] = true;
    }
  });
}

export async function recordGrammarAnswerEngagement(
  eventId: string,
  correct: boolean,
  answeredAt = new Date(),
  activityKey?: string,
): Promise<EngagementSnapshot> {
  let deltaXp = 0;
  const snapshot = await mutate((record) => {
    const state = record.state;
    if (state.processedEvents[eventId]) return;
    const beforeXp = state.totalXp;
    state.processedEvents[eventId] = true;
    const sp = getSaoPauloDateParts(answeredAt);
    const date = sp.dateKey;
    if (state.dailyMission.date !== date) state.dailyMission = newMission(date);
    const yieldInfo = getStateActivityYield(state, activityKey, sp.monthKey);
    const awardedXp = applyMonthlyXpDecay(correct ? 10 : 2, yieldInfo.multiplier);
    grantXp(state, awardedXp, date, answeredAt.getTime());
    state.dailyMission.grammarAnswers += 1;
    completeMissionIfReady(state, date, answeredAt.getTime());
    deltaXp = state.totalXp - beforeXp;
  }, answeredAt);
  if (deltaXp > 0) {
    scheduleLeaderboardSync();
  }
  return snapshot;
}

export async function recordGrammarSessionEngagement(
  sessionId: string,
  percentage: number,
  bestAnswerStreak: number,
  completedAt = new Date(),
  meta?: GrammarSessionRewardMeta,
): Promise<EngagementSnapshot> {
  const actionContext = captureAccount();
  const eventId = `grammar-session:${sessionId}`;
  let deltaXp = 0;
  let activeDayResult: ActiveDayResult | null = null;
  let sessionDate = "";
  let pendingCoinReward: { eventId: string; amount: number } | null = null;
  const snapshot = await mutate(async (record, rewards) => {
    const state = record.state;
    if (state.processedEvents[eventId]) return;
    const beforeXp = state.totalXp;
    const legacyProgress = await getProgressSnapshot(actionContext);
    assertAccount(actionContext);
    const uniqueQuestions = legacyProgress.questions.length
      + summarizeGrammarCourseProgress().uniqueQuestions;
    state.processedEvents[eventId] = true;
    const sp = getSaoPauloDateParts(completedAt);
    const date = sp.dateKey;
    sessionDate = date;
    if (state.dailyMission.date !== date) state.dailyMission = newMission(date);
    const resolvedActivityKey =
      meta?.activityKey ??
      (meta?.kind === "review"
        ? "review:intro"
        : meta?.kind === "grammar_practice" && meta.topicId && meta.mode
          ? `grammar:${meta.topicId}:${meta.mode}`
          : meta?.kind === "game" && meta.topicId && meta.mode
            ? `vocab:${meta.topicId}:${meta.mode}`
            : undefined);
    const yieldInfo = getStateActivityYield(state, resolvedActivityKey, sp.monthKey);
    const awardedXp = applyMonthlyXpDecay(20, yieldInfo.multiplier);
    grantXp(state, awardedXp, date, completedAt.getTime());
    incrementActivityCompletion(state, resolvedActivityKey, sp.monthKey);
    recordMissionActivityKey(state, resolvedActivityKey);
    if (meta?.kind === "review") {
      state.dailyMission.reviewCompleted = true;
      state.dailyMission.reviewMissionDone = true;
    } else if (meta?.kind === "game") {
      state.dailyMission.gameVocabularyCompleted = true;
      if (percentage >= 70) {
        state.dailyMission.applicationMissionDone = true;
      }
    } else {
      state.dailyMission.grammarSessionCompleted = true;
      if (meta?.mode === "word_scramble") {
        if (percentage >= 70) {
          state.dailyMission.applicationMissionDone = true;
        }
      } else if (percentage >= 70) {
        state.dailyMission.learningMissionDone = true;
      }
    }
    activeDayResult = recordActiveDay(state, date);
    completeMissionIfReady(state, date, completedAt.getTime(), rewards);
    updateDerivedAchievements(state, completedAt.toISOString(), {
      sessions: 1,
      accuracy: percentage,
      uniqueQuestions,
      bestAnswerStreak,
    }, rewards);
    if (
      meta?.kind === "grammar_practice" &&
      percentage >= 80 &&
      meta.topicId &&
      meta.mode
    ) {
      const claimKey = `${meta.topicId}:${meta.mode}`;
      state.claimedGrammarRewards ??= {};
      if (!state.claimedGrammarRewards[claimKey]) {
        state.claimedGrammarRewards[claimKey] = true;
        pendingCoinReward = {
          eventId: `coin:grammar:${meta.topicId}:${meta.mode}`,
          amount: 2,
        };
      }
    } else if (meta?.kind === "game" && percentage >= 80) {
      const coinEventId = resolvedActivityKey
        ? `coin:daily-act:${date}:${resolvedActivityKey}`
        : `coin:game80:${sessionId}`;
      pendingCoinReward = {
        eventId: coinEventId,
        amount: 2,
      };
    }
    deltaXp = state.totalXp - beforeXp;
    grantActiveDayCoinsIfNew(activeDayResult, sessionDate, rewards);
    if (pendingCoinReward) rewards.push(pendingCoinReward);
  }, completedAt);
  if (deltaXp > 0) {
    void enqueueLeaderboardSync(snapshot, { eventId, deltaXp });
  }
  return snapshot;
}

export async function recordFlashcardReveal(
  cardId: string,
  revealedAt = new Date(),
  activityKey?: string,
): Promise<EngagementSnapshot> {
  const sp = getSaoPauloDateParts(revealedAt);
  const date = sp.dateKey;
  const eventId = `flashcard:${date}:${cardId}`;
  let deltaXp = 0;
  let activeDayResult: ActiveDayResult | null = null;
  const snapshot = await mutate((record, rewards) => {
    const state = record.state;
    if (state.processedEvents[eventId]) return;
    const beforeXp = state.totalXp;
    state.processedEvents[eventId] = true;
    if (state.dailyMission.date !== date) state.dailyMission = newMission(date);
    const yieldInfo = getStateActivityYield(state, activityKey, sp.monthKey);
    const awardedXp = applyMonthlyXpDecay(3, yieldInfo.multiplier);
    grantXp(state, awardedXp, date, revealedAt.getTime());
    if (!state.dailyMission.vocabularyCardsRevealed.includes(cardId)) {
      state.dailyMission.vocabularyCardsRevealed.push(cardId);
    }
    if (state.dailyMission.vocabularyCardsRevealed.length >= 5) {
      state.dailyMission.reviewMissionDone = true;
      activeDayResult = recordActiveDay(state, date);
    }
    completeMissionIfReady(state, date, revealedAt.getTime(), rewards);
    deltaXp = state.totalXp - beforeXp;
    grantActiveDayCoinsIfNew(activeDayResult, date, rewards);
  }, revealedAt);
  if (deltaXp > 0) {
    scheduleLeaderboardSync();
  }
  return snapshot;
}

export async function recordFlashcardDeckCompletion(
  sessionId: string,
  activityKey: string,
  completedAt = new Date(),
): Promise<EngagementSnapshot> {
  const eventId = `flashcard-deck:${sessionId}`;
  return mutate((record) => {
    const state = record.state;
    if (state.processedEvents[eventId]) return;
    state.processedEvents[eventId] = true;
    const sp = getSaoPauloDateParts(completedAt);
    incrementActivityCompletion(state, activityKey, sp.monthKey);
  }, completedAt);
}

export async function recordFlashcardCompletion(
  completionId: string,
  revealedCount: number,
  completedAt = new Date(),
  activityKey?: string,
): Promise<EngagementSnapshot> {
  const eventId = `flashcard-completion:${completionId}`;
  let deltaXp = 0;
  const snapshot = await mutate((record, rewards) => {
    const state = record.state;
    if (state.processedEvents[eventId] || revealedCount < 24) return;
    const beforeXp = state.totalXp;
    state.processedEvents[eventId] = true;
    const sp = getSaoPauloDateParts(completedAt);
    const yieldInfo = getStateActivityYield(state, activityKey, sp.monthKey);
    const awardedXp = applyMonthlyXpDecay(25, yieldInfo.multiplier);
    grantXp(state, awardedXp, sp.dateKey, completedAt.getTime());
    incrementActivityCompletion(state, activityKey, sp.monthKey);
    updateDerivedAchievements(state, completedAt.toISOString(), {
      vocabularyCompleted: true,
    }, rewards);
    deltaXp = state.totalXp - beforeXp;
  }, completedAt);
  if (deltaXp > 0) {
    void enqueueLeaderboardSync(snapshot, { eventId, deltaXp });
  }
  return snapshot;
}

/**
 * Grants game XP and updates the daily mission/streak only when the round
 * is finalized. Idempotent via `sessionId`: replay, refresh, or repeated
 * persistence of the same completed round never grants XP twice.
 */
export async function recordGameRoundEngagement(
  sessionId: string,
  contentDomain: "grammar" | "vocabulary",
  xpEarned: number,
  totalChallenges: number,
  completedAt = new Date(),
  activityKey?: string,
): Promise<EngagementSnapshot> {
  const eventId = `game-round:${sessionId}`;
  let deltaXp = 0;
  let activeDayResult: ActiveDayResult | null = null;
  let sessionDate = "";
  const snapshot = await mutate((record, rewards) => {
    const state = record.state;
    if (state.processedEvents[eventId]) return;
    const beforeXp = state.totalXp;
    state.processedEvents[eventId] = true;
    const sp = getSaoPauloDateParts(completedAt);
    const date = sp.dateKey;
    sessionDate = date;
    if (state.dailyMission.date !== date) state.dailyMission = newMission(date);
    const yieldInfo = getStateActivityYield(state, activityKey, sp.monthKey);
    const awardedXp = applyMonthlyXpDecay(xpEarned, yieldInfo.multiplier);
    grantXp(state, awardedXp, date, completedAt.getTime());
    incrementActivityCompletion(state, activityKey, sp.monthKey);
    recordMissionActivityKey(state, activityKey);
    state.dailyMission.gameValidChallengesResolved += totalChallenges;
    if (contentDomain === "grammar") state.dailyMission.gameGrammarCompleted = true;
    if (contentDomain === "vocabulary") state.dailyMission.gameVocabularyCompleted = true;
    if (totalChallenges >= 1) {
      state.dailyMission.applicationMissionDone = true;
      activeDayResult = recordActiveDay(state, date);
    }
    completeMissionIfReady(state, date, completedAt.getTime(), rewards);
    deltaXp = state.totalXp - beforeXp;
    grantActiveDayCoinsIfNew(activeDayResult, sessionDate, rewards);
    if (totalChallenges >= 1) {
      const coinEventId = activityKey
        ? `coin:daily-act:${date}:${activityKey}`
        : `coin:memory:${sessionId}`;
      rewards.push({ eventId: coinEventId, amount: 1 });
    }
  }, completedAt);
  if (deltaXp > 0) {
    void enqueueLeaderboardSync(snapshot, { eventId, deltaXp });
  }
  return snapshot;
}

export function getLevelSummary(totalXp: number): LevelSummary {
  const level = Math.floor(totalXp / 250) + 1;
  const title =
    level <= 3
      ? "Iniciante"
      : level <= 7
        ? "Explorador"
        : level <= 12
          ? "Desbravador"
          : level <= 19
            ? "Estrategista"
            : "Mestre de Jogo";
  const xpIntoLevel = totalXp % 250;
  return {
    level,
    title,
    xpIntoLevel,
    xpForNextLevel: 250,
    progress: Math.round((xpIntoLevel / 250) * 100),
  };
}

export function getLeagueStandings(
  snapshot: EngagementSnapshot,
  now = new Date(),
): LeagueStanding[] {
  const sp = getSaoPauloDateParts(now);
  const weekKey = snapshot.state.league.weekKey || sp.weekKey;
  const elapsedMinutes =
    weekKey === sp.weekKey ? sp.elapsedMinutesInWeek : 0;
  const playerTier = getLeagueTierForWeeklyXp(snapshot.state.weeklyXp);
  const simulated: LeagueStanding[] = generateNaturalLeagueBots(
    weekKey,
    elapsedMinutes,
    playerTier.id,
    10,
  );
  const playerName = getPreferredDisplayName(snapshot.profile);
  simulated.push({
    id: "local-player",
    name: playerName,
    initial: playerName.charAt(0).toLocaleUpperCase("pt-BR") || "E",
    avatarId: snapshot.profile.avatarId,
    tone: snapshot.profile.avatarTone,
    xp: snapshot.state.weeklyXp,
    isPlayer: true,
    isBot: false,
  });
  return simulated.sort((left, right) => right.xp - left.xp || left.name.localeCompare(right.name));
}

export function getWeeklyGoal(
  snapshot: EngagementSnapshot,
  now = new Date(),
): {
  activeDays: number;
  percentage: number;
  percentageOfSeven: number;
} {
  const weekKey = snapshot.state.league.weekKey || getWeekKey(now);
  const activeDays = snapshot.state.activeDates.filter(
    (date) => getWeekKeyForDateKey(date) === weekKey,
  ).length;
  return {
    activeDays,
    percentage: Math.min(100, Math.round((activeDays / 5) * 100)),
    percentageOfSeven: Math.min(100, Math.round((Math.min(7, activeDays) / 7) * 100)),
  };
}

export function getWeekRemaining(now = new Date()): string {
  const sp = getSaoPauloDateParts(now);
  const elapsedSeconds =
    (sp.isoWeekday - 1) * 86_400 + sp.hour * 3_600 + sp.minute * 60 + sp.second;
  const remainingSeconds = Math.max(0, 7 * 86_400 - elapsedSeconds);
  const days = Math.floor(remainingSeconds / 86_400);
  const hours = Math.floor((remainingSeconds % 86_400) / 3_600);
  return `${days}d ${hours}h restantes`;
}

export function getMonthRemaining(now = new Date()): string {
  const sp = getSaoPauloDateParts(now);
  const daysInMonth = new Date(Date.UTC(sp.year, sp.month, 0)).getUTCDate();
  const elapsedSeconds =
    (sp.day - 1) * 86_400 + sp.hour * 3_600 + sp.minute * 60 + sp.second;
  const totalSecondsInMonth = daysInMonth * 86_400;
  const remainingSeconds = Math.max(0, totalSecondsInMonth - elapsedSeconds);
  const days = Math.floor(remainingSeconds / 86_400);
  const hours = Math.floor((remainingSeconds % 86_400) / 3_600);
  return `${days}d ${hours}h restantes`;
}

export async function resetAllLocalData(): Promise<void> {
  const database = await getProgressDatabase();
  const transaction = progressTransaction(database,
    [
      "questions",
      "sessions",
      ENGAGEMENT_STORE,
      GAME_SESSION_STORE,
      SRS_STORE,
      WALLET_STORE,
    ],
    "readwrite",
  );
  transaction.objectStore("questions").clear();
  transaction.objectStore("sessions").clear();
  transaction.objectStore(ENGAGEMENT_STORE).clear();
  transaction.objectStore(GAME_SESSION_STORE).clear();
  transaction.objectStore(SRS_STORE).clear();
  transaction.objectStore(WALLET_STORE).clear();
  await transactionDone(transaction);
  try {
    localStorage.removeItem(accountStorageKey("speakup-past-v1"));
    localStorage.removeItem(accountStorageKey("speakup-onboarding-v1-done"));
  } catch { /* Storage can be disabled independently of IndexedDB. */ }
  window.dispatchEvent(new CustomEvent("past-progress"));
  window.dispatchEvent(new CustomEvent("speakup-srs-updated"));
  window.dispatchEvent(new CustomEvent(WALLET_UPDATED_EVENT));
  window.dispatchEvent(new CustomEvent(ENGAGEMENT_UPDATED_EVENT));
  window.dispatchEvent(new CustomEvent(PROGRESS_UPDATED_EVENT));
}


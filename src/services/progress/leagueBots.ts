import type { LeagueTierId } from "./leagues";

export interface BotRosterEntry {
  id: string;
  name: string;
  initial: string;
  avatarId:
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
  tone: "cyan" | "wine" | "violet" | "green" | "orange";
  xp: number;
  isPlayer: false;
  isBot: true;
}

const BOT_NAME_POOL: readonly string[] = [
  "Gabi M.",
  "Thiago",
  "Bia",
  "Mateus R.",
  "Lari",
  "Pedro H.",
  "Ju Costa",
  "Vini",
  "Carol",
  "Rafaela",
  "Dudu",
  "Manu",
  "Gui",
  "Nanda",
  "Léo",
  "Letícia",
  "Cauã",
  "Isa",
  "Kauan",
  "Yasmin",
  "Enzo P.",
  "Mari",
  "Breno",
  "Tati",
  "Dani",
  "Caio V.",
  "Luana",
  "Felipe",
  "Clara",
  "Arthur",
  "Lorena",
  "Igor",
  "Bella",
  "Heitor",
  "Sophia",
  "Murilo",
  "Alana",
  "Otávio",
  "Milena",
  "Ruan",
];

const BOT_AVATAR_IDS: readonly BotRosterEntry["avatarId"][] = [
  "fox",
  "owl",
  "lion",
  "panda",
  "koala",
  "tiger",
  "dolphin",
  "eagle",
  "cat",
  "dog",
  "rocket",
  "star",
];

const BOT_TONES: readonly BotRosterEntry["tone"][] = [
  "cyan",
  "wine",
  "violet",
  "green",
  "orange",
];

type StudyPersona =
  | "early_bird"
  | "lunch_learner"
  | "night_owl"
  | "weekend_sprinter"
  | "steady"
  | "casual";

const PERSONAS: readonly StudyPersona[] = [
  "early_bird",
  "lunch_learner",
  "night_owl",
  "weekend_sprinter",
  "steady",
  "casual",
];

/** Target end-of-week (Sunday 23:59 SP) XP bounds per tier. */
const TIER_WEEKLY_XP_RANGE: Record<LeagueTierId, readonly [number, number]> = {
  bronze: [48, 178],
  prata: [152, 378],
  ouro: [324, 686],
  platina: [592, 1148],
  diamante: [964, 1672],
};

/** Realistic Speak UP study session XP deltas (combinations of +10/+2/+20/+3/+80). */
const SESSION_XP_ATOMS: readonly number[] = [
  24, 33, 42, 47, 56, 63, 74, 83, 91, 108, 117, 129, 143,
];

function fnv1a(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function createPrng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pickHourForPersona(persona: StudyPersona, rand: () => number): number {
  switch (persona) {
    case "early_bird":
      return 7 + Math.floor(rand() * 4); // 07:00–10:59
    case "lunch_learner":
      return 12 + Math.floor(rand() * 3); // 12:00–14:59
    case "night_owl":
      return 19 + Math.floor(rand() * 5); // 19:00–23:59
    case "weekend_sprinter":
      return 10 + Math.floor(rand() * 11); // 10:00–20:59
    case "steady":
      return rand() < 0.5
        ? 8 + Math.floor(rand() * 3)
        : 18 + Math.floor(rand() * 4);
    case "casual":
      return 14 + Math.floor(rand() * 8); // 14:00–21:59
  }
}

function pickActiveDaysForPersona(
  persona: StudyPersona,
  rand: () => number,
): number[] {
  // Day indices 0..6 correspond to Mon..Sun in America/Sao_Paulo.
  if (persona === "weekend_sprinter") {
    const days = [4, 5, 6]; // Fri, Sat, Sun heavy
    if (rand() < 0.6) days.push(Math.floor(rand() * 4));
    return [...new Set(days)].sort((a, b) => a - b);
  }

  const targetCount =
    persona === "casual"
      ? 2 + Math.floor(rand() * 2) // 2–3 days
      : persona === "steady"
        ? 5 + Math.floor(rand() * 2) // 5–6 days
        : 3 + Math.floor(rand() * 3); // 3–5 days

  const pool = [0, 1, 2, 3, 4, 5, 6];
  for (let i = pool.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, targetCount).sort((a, b) => a - b);
}

/** Avoid suspicious exact multiples of 50 or 100 while staying deterministic. */
function denormalizeRoundXp(raw: number, salt: number): number {
  if (raw <= 0) return 0;
  if (raw % 50 === 0) {
    const nudge = (salt % 7) + 2; // +2..+8
    return raw + (salt % 2 === 0 ? nudge : -Math.min(nudge, raw - 1));
  }
  if (raw % 10 === 0) {
    const nudge = (salt % 4) + 1; // +1..+4
    return raw + (salt % 2 === 0 ? nudge : -Math.min(nudge, raw - 1));
  }
  return raw;
}

/**
 * Generates deterministic, realistic weekly bots for a given `America/Sao_Paulo`
 * week and league tier. Every bot starts at `0 XP` on Monday 00:00 SP and earns
 * XP across discrete intraday study sessions with natural rest days and non-round
 * totals.
 */
export function generateNaturalLeagueBots(
  weekKey: string,
  elapsedMinutesInWeek: number,
  tierId: LeagueTierId,
  count = 10,
): BotRosterEntry[] {
  const safeElapsed = Math.max(0, Math.min(7 * 1440, Math.trunc(elapsedMinutesInWeek)));
  const cohortRand = createPrng(fnv1a(`speakup:bots:v1:${weekKey}:${tierId}`));

  // Deterministically shuffle the 40-name pool so each week/tier has a fresh roster.
  const indices = BOT_NAME_POOL.map((_, idx) => idx);
  for (let i = indices.length - 1; i > 0; i -= 1) {
    const j = Math.floor(cohortRand() * (i + 1));
    [indices[i], indices[j]] = [indices[j], indices[i]];
  }

  const [tierMin, tierMax] = TIER_WEEKLY_XP_RANGE[tierId];
  const botCount = Math.max(1, Math.min(count, BOT_NAME_POOL.length));
  const bots: BotRosterEntry[] = [];

  for (let rankSlot = 0; rankSlot < botCount; rankSlot += 1) {
    const nameIdx = indices[rankSlot];
    const name = BOT_NAME_POOL[nameIdx];
    const botSeed = fnv1a(`bot:${weekKey}:${tierId}:${name}:${rankSlot}`);
    const rand = createPrng(botSeed);

    const persona = PERSONAS[Math.floor(rand() * PERSONAS.length)];
    const activeDays = pickActiveDaysForPersona(persona, rand);

    // Skewed cohort distribution: 1–2 frontrunners, clustered middle, 2–3 casuals.
    const slotRatio = botCount > 1 ? 1 - rankSlot / (botCount - 1) : 0.5;
    const skewed = Math.pow(slotRatio, 1.35);
    const jitter = (rand() - 0.5) * 0.18;
    const normalizedTarget = Math.max(0.05, Math.min(1, skewed + jitter));
    const weeklyBudget = Math.round(
      tierMin + normalizedTarget * (tierMax - tierMin),
    );

    // Build discrete study sessions across activeDays (never at minute 0).
    const sessions: { minuteOfWeek: number; weight: number; atomXp: number }[] = [];
    for (const dayIdx of activeDays) {
      const sessionsToday =
        persona === "weekend_sprinter" && dayIdx >= 5
          ? 2
          : rand() < 0.28
            ? 2
            : 1;
      for (let s = 0; s < sessionsToday; s += 1) {
        const hour = Math.min(
          23,
          pickHourForPersona(persona, rand) + (s === 1 ? 2 : 0),
        );
        const minute = 7 + Math.floor(rand() * 50); // :07..:56, never :00 sharp
        const minuteOfWeek = dayIdx * 1440 + hour * 60 + minute;
        const atomXp =
          SESSION_XP_ATOMS[Math.floor(rand() * SESSION_XP_ATOMS.length)];
        const weight = 0.65 + rand() * 0.9;
        sessions.push({ minuteOfWeek, weight, atomXp });
      }
    }

    const totalWeight = sessions.reduce((sum, item) => sum + item.weight, 0) || 1;
    let earnedXp = 0;

    if (safeElapsed > 0) {
      for (let i = 0; i < sessions.length; i += 1) {
        const session = sessions[i];
        if (session.minuteOfWeek <= safeElapsed) {
          const scaled = Math.round((session.weight / totalWeight) * weeklyBudget);
          const blended = Math.max(12, Math.round(scaled * 0.72 + session.atomXp * 0.28));
          earnedXp += blended;
        }
      }
      earnedXp = denormalizeRoundXp(earnedXp, botSeed);
    }

    bots.push({
      id: `bot-${tierId}-${weekKey}-${rankSlot}`,
      name,
      initial: name.trim().charAt(0).toLocaleUpperCase("pt-BR") || "E",
      avatarId: BOT_AVATAR_IDS[botSeed % BOT_AVATAR_IDS.length],
      tone: BOT_TONES[(botSeed >>> 4) % BOT_TONES.length],
      xp: earnedXp,
      isPlayer: false,
      isBot: true,
    });
  }

  return bots;
}

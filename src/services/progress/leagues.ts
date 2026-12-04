export type LeagueTierId =
  | "bronze"
  | "prata"
  | "ouro"
  | "platina"
  | "diamante";

export interface LeagueTierInfo {
  id: LeagueTierId;
  name: string;
  shortName: string;
  minXp: number;
  nextTierXp: number | null;
  accentColor: string;
  surfaceBg: string;
  borderColor: string;
}

export const LEAGUE_TIERS: readonly LeagueTierInfo[] = [
  {
    id: "bronze",
    name: "Liga Bronze",
    shortName: "Bronze",
    minXp: 0,
    nextTierXp: 150,
    accentColor: "#B86B27",
    surfaceBg: "#FFF4E8",
    borderColor: "#D98A3C",
  },
  {
    id: "prata",
    name: "Liga Prata",
    shortName: "Prata",
    minXp: 150,
    nextTierXp: 350,
    accentColor: "#546A8A",
    surfaceBg: "#F1F5FB",
    borderColor: "#8FA4C2",
  },
  {
    id: "ouro",
    name: "Liga Ouro",
    shortName: "Ouro",
    minXp: 350,
    nextTierXp: 650,
    accentColor: "#B7790A",
    surfaceBg: "#FFF8DC",
    borderColor: "#E5B23A",
  },
  {
    id: "platina",
    name: "Liga Platina",
    shortName: "Platina",
    minXp: 650,
    nextTierXp: 1100,
    accentColor: "#0E7490",
    surfaceBg: "#E6F8FD",
    borderColor: "#38BDF8",
  },
  {
    id: "diamante",
    name: "Liga Diamante",
    shortName: "Diamante",
    minXp: 1100,
    nextTierXp: null,
    accentColor: "#6D28D9",
    surfaceBg: "#F3ECFF",
    borderColor: "#9D7AF6",
  },
];

export function getLeagueTierForWeeklyXp(weeklyXp: number): LeagueTierInfo {
  const safeXp = Math.max(0, Math.trunc(Number.isFinite(weeklyXp) ? weeklyXp : 0));
  for (let i = LEAGUE_TIERS.length - 1; i >= 0; i -= 1) {
    if (safeXp >= LEAGUE_TIERS[i].minXp) {
      return LEAGUE_TIERS[i];
    }
  }
  return LEAGUE_TIERS[0];
}

export interface LeagueTierProgress {
  tier: LeagueTierInfo;
  nextTier: LeagueTierInfo | null;
  xpIntoTier: number;
  xpNeededForNext: number | null;
  percentage: number;
}

export function getLeagueTierProgress(weeklyXp: number): LeagueTierProgress {
  const safeXp = Math.max(0, Math.trunc(Number.isFinite(weeklyXp) ? weeklyXp : 0));
  const tier = getLeagueTierForWeeklyXp(safeXp);
  const tierIndex = LEAGUE_TIERS.findIndex((item) => item.id === tier.id);
  const nextTier =
    tierIndex >= 0 && tierIndex + 1 < LEAGUE_TIERS.length
      ? LEAGUE_TIERS[tierIndex + 1]
      : null;

  if (!nextTier || tier.nextTierXp === null) {
    return {
      tier,
      nextTier: null,
      xpIntoTier: safeXp - tier.minXp,
      xpNeededForNext: null,
      percentage: 100,
    };
  }

  const span = Math.max(1, tier.nextTierXp - tier.minXp);
  const xpIntoTier = Math.max(0, safeXp - tier.minXp);
  const xpNeededForNext = Math.max(0, tier.nextTierXp - safeXp);
  const percentage = Math.min(100, Math.round((xpIntoTier / span) * 100));

  return {
    tier,
    nextTier,
    xpIntoTier,
    xpNeededForNext,
    percentage,
  };
}

import { getSaoPauloDateParts } from "../../services/progress/engagement";

export type HeroSeasonId =
  | "default"
  | "natal"
  | "verao"
  | "inverno"
  | "outono"
  | "halloween";

export type HeroParticleKind =
  | "clouds"
  | "snow"
  | "sun"
  | "leaves"
  | "bats";

export interface HeroThemeConfig {
  id: HeroSeasonId;
  label: string;
  badge?: string;
  headline: string;
  subtitle: string;
  ctaLabel: string;
  backgroundUrl: string;
  particleKind: HeroParticleKind;
  darkText: boolean;
}

export const HERO_THEMES: Record<HeroSeasonId, HeroThemeConfig> = {
  default: {
    id: "default",
    label: "Aventura Clássica",
    headline: "Sua aventura",
    subtitle: "Evolua no inglês com prática, consistência e novos desafios.",
    ctaLabel: "Continuar estudando",
    backgroundUrl: "/ui/home/hero-bg-default.png",
    particleKind: "clouds",
    darkText: true,
  },
  natal: {
    id: "natal",
    label: "Natal",
    badge: "Especial de Natal",
    headline: "Sua aventura",
    subtitle: "Feche o ano evoluindo no inglês com desafios festivos e consistência.",
    ctaLabel: "Continuar estudando",
    backgroundUrl: "/ui/home/hero-bg-default.png",
    particleKind: "snow",
    darkText: false,
  },
  verao: {
    id: "verao",
    label: "Verão",
    badge: "Temporada de Verão",
    headline: "Sua aventura",
    subtitle: "Mantenha o ritmo no inglês com prática leve, ritmo diário e novos desafios.",
    ctaLabel: "Continuar estudando",
    backgroundUrl: "/ui/home/hero-bg-default.png",
    particleKind: "sun",
    darkText: true,
  },
  outono: {
    id: "outono",
    label: "Outono",
    badge: "Temporada de Outono",
    headline: "Sua aventura",
    subtitle: "Colha os resultados da sua prática diária com novos tópicos e revisão.",
    ctaLabel: "Continuar estudando",
    backgroundUrl: "/ui/home/hero-bg-default.png",
    particleKind: "leaves",
    darkText: true,
  },
  inverno: {
    id: "inverno",
    label: "Inverno",
    badge: "Temporada de Inverno",
    headline: "Sua aventura",
    subtitle: "Aqueça seu inglês com sessões curtas, foco e novos desafios todo dia.",
    ctaLabel: "Continuar estudando",
    backgroundUrl: "/ui/home/hero-bg-default.png",
    particleKind: "snow",
    darkText: false,
  },
  halloween: {
    id: "halloween",
    label: "Halloween",
    badge: "Especial de Halloween",
    headline: "Sua aventura",
    subtitle: "Encare novos desafios no inglês sem medo e conquiste mais XP na semana.",
    ctaLabel: "Continuar estudando",
    backgroundUrl: "/ui/home/hero-bg-default.png",
    particleKind: "bats",
    darkText: false,
  },
};

const VALID_SEASON_IDS = new Set<string>(Object.keys(HERO_THEMES));

export function isValidHeroSeasonId(value: string | null | undefined): value is HeroSeasonId {
  return Boolean(value && VALID_SEASON_IDS.has(value));
}

function resolveCalendarSeason(month: number, day: number): HeroSeasonId {
  // Highlighted Brazil / Southern Hemisphere seasonal windows; default banner
  // renders across the rest of the year.
  if (month === 12 && day >= 10) return "natal";
  if ((month === 10 && day >= 20) || (month === 11 && day <= 2)) return "halloween";
  if (month === 1 || month === 2) return "verao";
  if ((month === 4 && day >= 15) || (month === 5 && day <= 15)) return "outono";
  if (month === 7) return "inverno";
  return "default";
}

function readStoredSeasonOverride(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem("speakup-hero-season");
  } catch {
    return null;
  }
}

export function resolveActiveHeroTheme(
  now = new Date(),
  queryOverride?: string | null,
): HeroThemeConfig {
  const normalizedQuery = queryOverride?.trim().toLowerCase() ?? null;
  if (isValidHeroSeasonId(normalizedQuery)) {
    return HERO_THEMES[normalizedQuery];
  }

  const envOverride =
    typeof import.meta !== "undefined" && import.meta.env
      ? (import.meta.env.VITE_HOME_HERO_SEASON as string | undefined)?.trim().toLowerCase()
      : undefined;
  if (isValidHeroSeasonId(envOverride)) {
    return HERO_THEMES[envOverride];
  }

  const storedOverride = readStoredSeasonOverride()?.trim().toLowerCase() ?? null;
  if (isValidHeroSeasonId(storedOverride)) {
    return HERO_THEMES[storedOverride];
  }

  const sp = getSaoPauloDateParts(now);
  return HERO_THEMES[resolveCalendarSeason(sp.month, sp.day)];
}

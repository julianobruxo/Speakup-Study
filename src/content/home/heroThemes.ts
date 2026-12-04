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

export type HeroSlideSlot = "initial" | "seasonal" | "promo";

export interface HeroSlide {
  id: string;
  slot: HeroSlideSlot;
  theme: HeroThemeConfig;
  ctaTo: string;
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
    headline: "Vocabulário de Natal",
    subtitle: "Aprenda 20 palavras e expressões natalinas com flashcards ilustrados.",
    ctaLabel: "Explorar especial",
    backgroundUrl: "/ui/home/hero-bg-natal.png",
    particleKind: "snow",
    darkText: true,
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
  // Highlighted Brazil / Southern Hemisphere seasonal windows; Christmas runs
  // across the entire month of December in America/Sao_Paulo.
  if (month === 12) return "natal";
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

/**
 * Resolves up to 3 active Home hero carousel slides (`initial`, `seasonal`, `promo`).
 * Slide 1 is always the 1:1 SoT default adventure banner; inactive slots are omitted.
 */
export function resolveHeroSlides(
  now = new Date(),
  queryOverride?: string | null,
  promoSlide?: Omit<HeroSlide, "slot"> | null,
): HeroSlide[] {
  const slides: HeroSlide[] = [
    {
      id: "initial-default",
      slot: "initial",
      theme: HERO_THEMES.default,
      ctaTo: "/estudar",
    },
  ];

  const activeTheme = resolveActiveHeroTheme(now, queryOverride);
  if (activeTheme.id !== "default") {
    slides.push({
      id: `seasonal-${activeTheme.id}`,
      slot: "seasonal",
      theme: activeTheme,
      ctaTo:
        activeTheme.id === "natal"
          ? "/especial/natal/flashcards"
          : "/estudar",
    });
  }

  if (promoSlide) {
    slides.push({
      ...promoSlide,
      slot: "promo",
    });
  }

  return slides.slice(0, 3);
}

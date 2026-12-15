import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import AppDialog from "../components/AppDialog";
import AppIcon from "../components/AppIcon";
import { AppShell } from "../components/AppShell";
import PixelAvatar from "../components/PixelAvatar";
import { LIVRO_INTRO } from "../content/books/intro";
import {
  resolveHeroSlides,
  type HeroParticleKind,
} from "../content/home/heroThemes";
import { fetchGlobalWeeklyStandings } from "../services/firebase/leaderboardSync";
import {
  computeActiveDayCoinReward,
  getDailyMissionStatus,
  getEngagementSnapshot,
  getLeagueStandings,
  getLevelSummary,
  getPreferredDisplayName,
  getSaoPauloDateParts,
  getWeeklyGoal,
  type EngagementSnapshot,
  type DailyMission,
  type LeagueStanding,
} from "../services/progress/engagement";
import { computeNextBestActivity } from "../services/progress/nextBestActivity";
import {
  getLeagueTierForWeeklyXp,
  type LeagueTierInfo,
} from "../services/progress/leagues";
import { useAvatarWallet } from "../services/progress/useAvatarWallet";
import { useEngagement } from "../services/progress/useEngagement";
import { useSpacedRepetition } from "../services/progress/useSpacedRepetition";
import "../styles/dashboard.css";

/* ==========================================================================
   16-Bit PNG Sprites (Extracted SoT Pixel Art — rendered with pixelated crispness)
   ========================================================================== */

function HomePixelSprite({
  alt = "",
  className = "",
  height,
  src,
  width,
}: {
  alt?: string;
  className?: string;
  height: number;
  src: string;
  width: number;
}) {
  return (
    <img
      alt={alt}
      aria-hidden={alt === "" ? true : undefined}
      className={`pixel-ui-icon ${className}`.trim()}
      draggable={false}
      height={height}
      src={src}
      width={width}
    />
  );
}

function HeroAmbientParticles({ kind }: { kind: HeroParticleKind }) {
  if (kind === "clouds") return null;
  return (
    <div aria-hidden="true" className={`home-hero__particles home-hero__particles--${kind}`}>
      <span className="home-hero__particle home-hero__particle--1" />
      <span className="home-hero__particle home-hero__particle--2" />
      <span className="home-hero__particle home-hero__particle--3" />
      <span className="home-hero__particle home-hero__particle--4" />
      <span className="home-hero__particle home-hero__particle--5" />
    </div>
  );
}

export default function HomePage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { snapshot, reload: reloadEngagement } = useEngagement();
  const { wallet, loading: walletLoading } = useAvatarWallet();
  const { itemsById: srsItemsById, dueItems, dueCount, reload: reloadReviews } = useSpacedRepetition();
  const [missionDate, setMissionDate] = useState(() => getSaoPauloDateParts().dateKey);
  const [refreshedMission, setRefreshedMission] = useState<DailyMission | null>(null);
  useEffect(() => {
    let live = true;
    let date = getSaoPauloDateParts().dateKey;
    let request = 0;
    let timer: ReturnType<typeof setTimeout>;
    const checkDay = async (refresh = false) => {
      const nextDate = getSaoPauloDateParts().dateKey;
      if (nextDate !== date) {
        date = nextDate;
        setMissionDate(nextDate);
        setRefreshedMission(null);
        refresh = true;
      }
      if (!refresh) return;
      const version = ++request;
      try {
        const [fresh] = await Promise.all([
          getEngagementSnapshot(), reloadEngagement(), reloadReviews(),
        ]);
        if (live && version === request && fresh.state.dailyMission.date === getSaoPauloDateParts().dateKey) {
          setRefreshedMission(fresh.state.dailyMission);
        }
      } catch { /* A failed refresh must not turn yesterday's mission into today's success. */ }
    };
    const tick = () => {
      void checkDay();
      timer = setTimeout(tick, 60_000 - Date.now() % 60_000 + 25);
    };
    const visible = () => { if (!document.hidden) void checkDay(true); };
    timer = setTimeout(tick, 60_000 - Date.now() % 60_000 + 25);
    document.addEventListener("visibilitychange", visible);
    return () => {
      live = false;
      request++;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [reloadEngagement, reloadReviews]);
  const [memoryPickerOpen, setMemoryPickerOpen] = useState(false);

  const seasonQuery = searchParams.get("season");
  const nextBest = useMemo(
    () => computeNextBestActivity({ srsItemsById, dueItems }),
    [srsItemsById, dueItems],
  );
  const heroSlides = useMemo(
    () =>
      resolveHeroSlides(new Date(), seasonQuery).map((slide) =>
        slide.id === "initial-default"
          ? {
              ...slide,
              theme: {
                ...slide.theme,
                badge: nextBest.badge,
                headline: nextBest.headline,
                subtitle: nextBest.subtitle,
                ctaLabel: nextBest.ctaLabel,
              },
              ctaTo: nextBest.ctaTo,
            }
          : slide,
      ),
    [seasonQuery, nextBest],
  );
  const [slideIndex, setSlideIndex] = useState(0);
  const [carouselPaused, setCarouselPaused] = useState(false);
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(() =>
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function"
      ? window.matchMedia("(prefers-reduced-motion: reduce)").matches
      : false,
  );
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const carouselRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setSlideIndex(0);
  }, [heroSlides.length, seasonQuery]);

  useEffect(() => {
    if (
      typeof window === "undefined" ||
      typeof window.matchMedia !== "function"
    ) {
      return;
    }
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const onChange = () => setPrefersReducedMotion(mq.matches);
    onChange();
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  useEffect(() => {
    if (heroSlides.length <= 1 || carouselPaused || prefersReducedMotion) {
      return;
    }
    if (
      typeof document !== "undefined" &&
      document.documentElement.dataset.animations === "off"
    ) {
      return;
    }
    const timer = window.setInterval(() => {
      setSlideIndex((current) => (current + 1) % heroSlides.length);
    }, 5500);
    return () => window.clearInterval(timer);
  }, [heroSlides.length, carouselPaused, prefersReducedMotion]);

  const safeSlideIndex = slideIndex < heroSlides.length ? slideIndex : 0;
  const activeSlide = heroSlides[safeSlideIndex] ?? heroSlides[0];
  const heroTheme = activeSlide.theme;

  function stepSlide(delta: number) {
    if (heroSlides.length <= 1) return;
    setSlideIndex(
      (current) => (current + delta + heroSlides.length) % heroSlides.length,
    );
  }

  const coins = wallet?.coins ?? 0;
  const preferredName = getPreferredDisplayName(snapshot?.profile);
  const persistedMission = snapshot?.state.dailyMission;
  const currentMissionDate = getSaoPauloDateParts().dateKey;
  const mission = persistedMission?.date === currentMissionDate
    ? persistedMission
    : refreshedMission?.date === currentMissionDate ? refreshedMission : undefined;
  const missionComplete = missionDate === currentMissionDate && Boolean(mission?.completed);
  const weeklyGoal = snapshot
    ? getWeeklyGoal(snapshot)
    : { activeDays: 0, percentage: 0, percentageOfSeven: 0 };
  const activeDaysClamped = Math.min(7, weeklyGoal.activeDays);
  const streak = snapshot?.state.currentStreak ?? 0;
  const level = getLevelSummary(snapshot?.state.totalXp ?? 0);
  const weeklyXp = snapshot?.state.weeklyXp ?? 0;
  const tier = getLeagueTierForWeeklyXp(weeklyXp);

  // Daily mission real completion flags (2-of-3 choice model aligned with engagement.ts)
  const missionStatus = getDailyMissionStatus(mission);
  const reviewMissionDone = missionDate === currentMissionDate && missionStatus.reviewDone;
  const learningMissionDone = missionDate === currentMissionDate && missionStatus.learningDone;
  const applicationMissionDone = missionDate === currentMissionDate && missionStatus.applicationDone;
  const completedMissionCount = missionDate === currentMissionDate ? missionStatus.completedCount : 0;

  const todayKey = getSaoPauloDateParts().dateKey;
  const todayActiveClaimed = Boolean(
    snapshot?.state.activeDates.includes(todayKey),
  );
  const tier2Claimed = Boolean(
    wallet?.processedCoinEvents?.[`coin:mission:${currentMissionDate}:t2`],
  );
  const tier3Claimed = Boolean(
    wallet?.processedCoinEvents?.[`coin:mission:${currentMissionDate}:t3`],
  );
  const nextActiveDayCoin = computeActiveDayCoinReward(weeklyGoal.activeDays + 1);
  const learningTargetRoute =
    nextBest.reason === "reinforce" || nextBest.reason === "next_topic"
      ? nextBest.ctaTo
      : "/livro/intro/gramatica";

  return (
    <AppShell
      activeNav="home"
      className="dash-page dash-home"
      dialogOpen={memoryPickerOpen}
    >
      {/* 0. Integrated SoT Top Header inside Home Canvas */}
      <header className="home-top-header">
        <div className="home-top-header__left">
          <h1 className="home-top-header__title">
            <span>Bora estudar?</span>
            <HomePixelSprite height={32} src="/ui/home/sparkle.png" width={20} />
          </h1>
          <p className="home-top-header__subtitle">
            Continue sua jornada no inglês!
          </p>
        </div>

        <div className="home-top-header__right">
          <button
            aria-label={`Abrir loja de avatares · ${coins} moedas`}
            className="home-coin-pill"
            onClick={() => navigate("/loja")}
            type="button"
          >
            <HomePixelSprite height={28} src="/ui/home/coin.png" width={28} />
            <span className="home-coin-pill__value tabular-nums">{coins}</span>
          </button>

          <span aria-hidden="true" className="home-header-divider" />

          <button
            aria-label="Abrir perfil"
            className="home-user-block"
            onClick={() => navigate("/perfil")}
            type="button"
          >
            <span aria-hidden="true" className="home-user-block__avatar">
              <PixelAvatar
                className={`pixel-avatar-frame${walletLoading ? " pixel-avatar--pending" : ""}`}
                headshot
                loadout={wallet?.equipped}
                size={48}
              />
            </span>
            <span className="home-user-block__copy">
              <strong>{preferredName}</strong>
              <span>Nível {level.level}</span>
            </span>
            <span aria-hidden="true" className="home-user-block__chevron">
              <AppIcon name="chevron-down" size={18} />
            </span>
          </button>
        </div>
      </header>

      {/* 1. Full-Width 16-Bit Adventure Hero Carousel (Max 3 Active Slides; Slide 1 = 1:1 SoT) */}
      <div
        aria-label="Destaques da sua aventura no inglês"
        aria-roledescription="carousel"
        className="home-hero-carousel"
        data-slide-count={heroSlides.length}
        data-slide-index={safeSlideIndex}
        onBlurCapture={(event) => {
          if (
            carouselRef.current &&
            !carouselRef.current.contains(event.relatedTarget as Node | null)
          ) {
            setCarouselPaused(false);
          }
        }}
        onFocusCapture={() => setCarouselPaused(true)}
        onMouseEnter={() => setCarouselPaused(true)}
        onMouseLeave={() => setCarouselPaused(false)}
        onTouchCancel={() => {
          touchStartRef.current = null;
          setCarouselPaused(false);
        }}
        onTouchEnd={(event) => {
          const start = touchStartRef.current;
          touchStartRef.current = null;
          if (start !== null && event.changedTouches.length > 0) {
            const dx = event.changedTouches[0].clientX - start.x;
            const dy = event.changedTouches[0].clientY - start.y;
            if (Math.abs(dx) >= 40 && Math.abs(dx) > Math.abs(dy)) {
              stepSlide(dx < 0 ? 1 : -1);
            }
          }
          setCarouselPaused(false);
        }}
        onTouchStart={(event) => {
          setCarouselPaused(true);
          if (event.touches.length > 0) {
            touchStartRef.current = {
              x: event.touches[0].clientX,
              y: event.touches[0].clientY,
            };
          }
        }}
        ref={carouselRef}
        role="region"
      >
        <section
          aria-label={heroTheme.headline}
          className={`home-hero-banner home-hero-banner--${heroTheme.id} ${
            heroTheme.darkText ? "is-light-scrim" : "is-dark-scrim"
          }`}
          data-season={heroTheme.id}
          data-slot={activeSlide.slot}
        >
          <div aria-hidden="true" className="home-hero__media">
            <img
              alt=""
              className="home-hero__bg"
              draggable={false}
              src={heroTheme.backgroundUrl}
            />
            <div className="home-hero__scrim" />
            <HeroAmbientParticles kind={heroTheme.particleKind} />
          </div>

          <div className="home-hero__content">
            {heroTheme.badge && (
              <span className="home-hero__season-badge">{heroTheme.badge}</span>
            )}
            <h2 className="home-hero__title">{heroTheme.headline}</h2>
            <p className="home-hero__subtitle">{heroTheme.subtitle}</p>
            <button
              className="home-hero__cta"
              onClick={() => navigate(activeSlide.ctaTo)}
              type="button"
            >
              <span aria-hidden="true" className="home-hero__cta-play">
                ▶
              </span>
              <span>{heroTheme.ctaLabel}</span>
            </button>
          </div>

          {heroSlides.length > 1 && (
            <>
              <button
                aria-label="Banner anterior"
                className="home-hero-carousel__arrow home-hero-carousel__arrow--prev"
                onClick={() => stepSlide(-1)}
                type="button"
              >
                <AppIcon name="chevron-left" size={18} strokeWidth={2.6} />
              </button>
              <button
                aria-label="Próximo banner"
                className="home-hero-carousel__arrow home-hero-carousel__arrow--next"
                onClick={() => stepSlide(1)}
                type="button"
              >
                <AppIcon name="chevron-right" size={18} strokeWidth={2.6} />
              </button>
            </>
          )}
        </section>

        {heroSlides.length > 1 && (
          <div
            aria-label="Selecionar banner"
            className="home-hero-carousel__dots"
            role="tablist"
          >
            {heroSlides.map((slide, idx) => (
              <button
                aria-label={`Ir para banner ${idx + 1}: ${slide.theme.label}`}
                aria-selected={idx === safeSlideIndex}
                className={`home-hero-carousel__dot ${
                  idx === safeSlideIndex ? "is-active" : ""
                }`}
                key={slide.id}
                onClick={() => setSlideIndex(idx)}
                role="tab"
                type="button"
              />
            ))}
          </div>
        )}
      </div>

      {/* 2. Main 2-Column Grid: Missão de hoje + Right Stacked Status Cards */}
      <div className="home-main-grid">
        <article className="surface-card home-mission-card">
          <div aria-hidden="true" className="home-window-bar home-window-bar--indigo">
            <span />
            <span />
            <span />
          </div>
          <div className="home-mission-card__head">
            <span aria-hidden="true" className="home-mission-card__lead-icon">
              <HomePixelSprite height={50} src="/ui/home/icon-target.png" width={48} />
            </span>
            <div className="home-mission-card__title-wrap">
              <h2 className="home-card-title">Missão de hoje</h2>
              <p className="home-card-subtitle">
                {missionComplete
                  ? completedMissionCount >= 3
                    ? "3 de 3 concluídas! Bônus extra garantido."
                    : "Missão concluída (2 de 3). Faça a 3ª para +3 moedas!"
                  : tier2Claimed
                    ? "Recompensa de hoje já garantida em outro aparelho."
                    : <>Escolha <strong>2 de 3</strong> atividades e ganhe <strong>moedas</strong>!</>}
              </p>
            </div>
          </div>

          <div className="home-mission-list" role="list">
            <HomeMissionRow
              done={reviewMissionDone}
              icon={<HomePixelSprite height={42} src="/ui/home/icon-coffee.png" width={42} />}
              onClick={() =>
                navigate(
                  dueCount > 0 ? "/livro/intro/revisao" : "/livro/intro/vocabulario",
                )
              }
              rewardText={todayActiveClaimed ? null : `+${nextActiveDayCoin}`}
              subtitle={
                dueCount > 0
                  ? `${dueCount} ${dueCount === 1 ? "item" : "itens"} para revisar hoje.`
                  : "Revele 5 flashcards ou faça a revisão."
              }
              title="Revisão"
            />
            <HomeMissionRow
              done={learningMissionDone}
              icon={<HomePixelSprite height={34} src="/ui/home/icon-book.png" width={46} />}
              onClick={() => navigate(learningTargetRoute)}
              rewardText={tier2Claimed ? null : "+5"}
              subtitle="Conclua um tópico de gramática (70%+)."
              title="Aprendizado"
            />
            <HomeMissionRow
              done={applicationMissionDone}
              icon={<HomePixelSprite height={34} src="/ui/home/icon-gamepad.png" width={46} />}
              onClick={() => navigate("/livro/intro/gramatica")}
              rewardText={tier3Claimed ? null : "+3"}
              subtitle="Desembaralhar palavras, Quiz (70%+) ou Memória."
              title="Aplicação"
            />
          </div>
          {tier2Claimed && !missionComplete && (
            <div className="home-mission-synced-note" role="status">
              <AppIcon name="check" size={16} />{" "}
              <span>Recompensa de hoje já garantida</span>
            </div>
          )}
          {missionComplete && (
            <div className="home-mission-complete">
              <p role="status"><AppIcon name="check" size={20} /> <strong>Tudo certo por hoje</strong></p>
              <p>Seu próximo passo pode ser uma revisão ou um novo conteúdo.</p>
              <div className="home-mission-complete__actions">
                <button className="btn-pill-outline" type="button" onClick={() => navigate(dueCount > 0 ? "/livro/intro/revisao" : "/livro/intro/vocabulario")}>
                  {dueCount > 0 ? `Revisar ${dueCount} ${dueCount === 1 ? "item" : "itens"}` : "Explorar vocabulário"}
                </button>
                <button className="btn-pill-outline" type="button" onClick={() => navigate("/livro/intro/gramatica")}>Explorar gramática</button>
              </div>
            </div>
          )}
        </article>

        <div className="home-side-stack">
          {/* Seu progresso (Esta semana · X de 7 dias) */}
          <button
            className="surface-card surface-card--interactive home-progress-card"
            onClick={() => navigate("/progresso")}
            type="button"
          >
            <div aria-hidden="true" className="home-window-bar home-window-bar--teal">
              <span />
              <span />
              <span />
            </div>
            <div className="home-progress-card__head">
              <span className="home-progress-card__title-group">
                <HomePixelSprite height={32} src="/ui/home/icon-chart.png" width={38} />
                <strong className="home-card-title home-card-title--sm">
                  Seu progresso
                </strong>
              </span>
              <span className="home-progress-card__period">Esta semana</span>
            </div>

            <div className="home-progress-card__bar-row">
              <div
                aria-label={`${activeDaysClamped} de 7 dias ativos esta semana`}
                aria-valuemax={7}
                aria-valuemin={0}
                aria-valuenow={activeDaysClamped}
                className="home-progress-track"
                role="progressbar"
              >
                <div
                  className="home-progress-fill"
                  style={{ width: `${weeklyGoal.percentageOfSeven}%` }}
                />
              </div>
              <span className="home-progress-card__days tabular-nums">
                {activeDaysClamped} de 7 dias
              </span>
            </div>
          </button>

          {/* Compact Sua liga entry card -> /liga */}
          <HomeLeagueEntryCard
            onOpenLeague={() => navigate("/liga")}
            snapshot={snapshot}
            tier={tier}
          />

          {/* Streak + Level 2-up card */}
          <div className="surface-card home-stats-card">
            <div className="home-stats-card__cell">
              <HomePixelSprite height={50} src="/ui/home/icon-flame.png" width={40} />
              <div className="home-stats-card__copy">
                <strong className="tabular-nums">
                  {streak} {streak === 1 ? "DIA" : "DIAS"}
                </strong>
                <span>{streak === 1 ? "seguido" : "seguidos"}</span>
              </div>
            </div>

            <div aria-hidden="true" className="home-stats-card__divider" />

            <button
              className="home-stats-card__cell home-stats-card__cell--btn"
              onClick={() => navigate("/progresso")}
              type="button"
            >
              <HomePixelSprite height={48} src="/ui/home/icon-medal.png" width={42} />
              <div className="home-stats-card__copy">
                <strong className="tabular-nums">Nível {level.level}</strong>
                <span>{level.title}</span>
              </div>
            </button>
          </div>
        </div>
      </div>

      {/* 3. Bottom Section: Explorar atividades (3 Cards) */}
      <section aria-label="Explorar atividades" className="home-explore-section">
        <div className="home-explore-section__head">
          <h2 className="home-explore-section__title">Explorar atividades</h2>
          <HomePixelSprite height={26} src="/ui/home/sparkle.png" width={16} />
        </div>

        <div className="home-explore-grid">
          <ExploreActivityCard
            icon={<HomePixelSprite height={56} src="/ui/home/icon-flashcards.png" width={54} />}
            onClick={() => navigate("/livro/intro/vocabulario")}
            subtitle="Revise palavras e expressões."
            title="Flashcards"
            tone="sky"
          />
          <ExploreActivityCard
            icon={<HomePixelSprite height={42} src="/ui/home/icon-gamepad.png" width={58} />}
            onClick={() => setMemoryPickerOpen(true)}
            subtitle="Associe palavras e significados."
            title="Jogo da memória"
            tone="purple"
          />
          <ExploreActivityCard
            icon={<HomePixelSprite height={56} src="/ui/home/icon-flask.png" width={44} />}
            onClick={() => navigate("/livro/intro/gramatica")}
            subtitle="Monte frases e pratique a gramática."
            title="Laboratório de frases"
            tone="amber"
          />
        </div>
      </section>

      <AppDialog
        description="Escolha um conjunto de vocabulário para iniciar o Jogo da Memória (até 1 moeda por rodada concluída)."
        onClose={() => setMemoryPickerOpen(false)}
        open={memoryPickerOpen}
        title="Jogo da memória"
      >
        <div className="home-memory-picker">
          {LIVRO_INTRO.vocabularySets.map((set) => (
            <button
              className="home-memory-picker__item"
              key={set.id}
              onClick={() => {
                setMemoryPickerOpen(false);
                navigate(`/livro/intro/vocabulario/${set.id}/memoria`);
              }}
              type="button"
            >
              <strong>{set.title}</strong>
              <span>{set.items.length} palavras</span>
            </button>
          ))}
        </div>
      </AppDialog>
    </AppShell>
  );
}

function HomeMissionRow({
  done,
  icon,
  onClick,
  rewardText,
  subtitle,
  title,
}: {
  done: boolean;
  icon: ReactNode;
  onClick: () => void;
  rewardText?: string | null;
  subtitle: string;
  title: string;
}) {
  return (
    <button
      className={`home-mission-row ${done ? "is-done" : ""}`}
      onClick={onClick}
      role="listitem"
      type="button"
    >
      <span
        aria-hidden="true"
        className={`home-mission-row__check ${done ? "is-done" : ""}`}
      >
        {done && <AppIcon name="check" size={14} strokeWidth={2.8} />}
      </span>

      <span aria-hidden="true" className="home-mission-row__icon">
        {icon}
      </span>

      <span className="home-mission-row__copy">
        <strong>{title}</strong>
        <span>{subtitle}</span>
      </span>

      <span className="home-mission-row__trailing">
        {rewardText && (
          <span className="home-mission-row__reward tabular-nums">
            <img
              alt=""
              aria-hidden="true"
              className="pixel-ui-icon"
              height={22}
              src="/ui/home/coin.png"
              width={22}
            />
            <span>{rewardText}</span>
          </span>
        )}
        {done ? (
          <span aria-label="Concluído" className="home-mission-row__done-pill">
            <AppIcon name="check" size={13} strokeWidth={2.8} />
          </span>
        ) : (
          <span aria-hidden="true" className="home-mission-row__chevron">
            <AppIcon name="chevron-right" size={18} />
          </span>
        )}
      </span>
    </button>
  );
}

function HomeLeagueEntryCard({
  onOpenLeague,
  snapshot,
  tier,
}: {
  onOpenLeague: () => void;
  snapshot: EngagementSnapshot | null;
  tier: LeagueTierInfo;
}) {
  const localStandings = snapshot ? getLeagueStandings(snapshot) : [];
  const [liveState, setLiveState] = useState<{
    standings: LeagueStanding[];
    mode: "live" | "local";
    realPlayerCount: number;
    outsideTopLimit: boolean;
  } | null>(null);

  const weeklyXp = snapshot?.state.weeklyXp ?? 0;
  const weekKey = snapshot?.state.league.weekKey ?? "";
  const displayName = snapshot?.profile.displayName ?? "";
  const avatarId = snapshot?.profile.avatarId ?? "fox";
  const avatarTone = snapshot?.profile.avatarTone ?? "cyan";
  const snapshotRef = useRef(snapshot);
  snapshotRef.current = snapshot;

  useEffect(() => {
    const currentSnapshot = snapshotRef.current;
    if (!weekKey || !currentSnapshot) return;
    let active = true;
    const fallback = getLeagueStandings(currentSnapshot);
    void fetchGlobalWeeklyStandings(currentSnapshot, fallback).then((result) => {
      if (!active) return;
      setLiveState(result);
    });
    return () => {
      active = false;
    };
  }, [weeklyXp, weekKey, displayName, avatarId, avatarTone]);

  const standings = liveState?.standings ?? localStandings;
  const outsideTopLimit = liveState?.outsideTopLimit ?? false;
  const playerIndex = standings.findIndex((item) => item.isPlayer);
  const rankBadge = outsideTopLimit
    ? "25+"
    : playerIndex >= 0
      ? `#${playerIndex + 1}`
      : "—";

  return (
    <button
      aria-label={`Sua liga: ${tier.name}, posição ${rankBadge}. Abrir ranking semanal`}
      className="surface-card surface-card--interactive home-league-card"
      onClick={onOpenLeague}
      style={{
        background: tier.id === "bronze" ? "var(--league-bronze-bg)" : tier.surfaceBg,
      }}
      type="button"
    >
      <span aria-hidden="true" className="home-league-card__crest">
        <img
          alt=""
          className={`pixel-ui-icon home-league-card__crest-img home-league-card__crest-img--${tier.id}`}
          draggable={false}
          height={64}
          src="/ui/home/icon-league-crest.png"
          width={90}
        />
      </span>

      <span aria-hidden="true" className="home-league-card__divider" />

      <span className="home-league-card__copy">
        <span className="home-league-card__kicker">Sua liga</span>
        <strong className="home-league-card__name">{tier.name}</strong>
        <span className="home-league-card__meta tabular-nums">
          Posição {rankBadge}
        </span>
      </span>

      <span aria-hidden="true" className="home-league-card__chevron">
        <AppIcon name="chevron-right" size={20} />
      </span>
    </button>
  );
}

function ExploreActivityCard({
  icon,
  onClick,
  subtitle,
  title,
  tone,
}: {
  icon: ReactNode;
  onClick: () => void;
  subtitle: string;
  title: string;
  tone: "sky" | "purple" | "amber";
}) {
  return (
    <button
      className={`home-explore-card home-explore-card--${tone}`}
      onClick={onClick}
      type="button"
    >
      <span aria-hidden="true" className="home-explore-card__icon">
        {icon}
      </span>
      <span className="home-explore-card__copy">
        <strong>{title}</strong>
        <span>{subtitle}</span>
      </span>
      <span aria-hidden="true" className="home-explore-card__chevron">
        <AppIcon name="chevron-right" size={18} />
      </span>
    </button>
  );
}

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import AppDialog from "../components/AppDialog";
import AppIcon from "../components/AppIcon";
import { AppShell } from "../components/AppShell";
import PixelAvatar from "../components/PixelAvatar";
import { LIVRO_INTRO } from "../content/books/intro";
import {
  resolveActiveHeroTheme,
  type HeroParticleKind,
} from "../content/home/heroThemes";
import { fetchGlobalWeeklyStandings } from "../services/firebase/leaderboardSync";
import {
  computeActiveDayCoinReward,
  getLeagueStandings,
  getLevelSummary,
  getPreferredDisplayName,
  getSaoPauloDateParts,
  getWeeklyGoal,
  type EngagementSnapshot,
  type LeagueStanding,
} from "../services/progress/engagement";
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
  const { snapshot } = useEngagement();
  const { wallet } = useAvatarWallet();
  const { dueCount } = useSpacedRepetition();
  const [memoryPickerOpen, setMemoryPickerOpen] = useState(false);

  const seasonQuery = searchParams.get("season");
  const heroTheme = useMemo(
    () => resolveActiveHeroTheme(new Date(), seasonQuery),
    [seasonQuery],
  );

  const coins = wallet?.coins ?? 0;
  const preferredName = getPreferredDisplayName(snapshot?.profile);
  const mission = snapshot?.state.dailyMission;
  const weeklyGoal = snapshot
    ? getWeeklyGoal(snapshot)
    : { activeDays: 0, percentage: 0, percentageOfSeven: 0 };
  const activeDaysClamped = Math.min(7, weeklyGoal.activeDays);
  const streak = snapshot?.state.currentStreak ?? 0;
  const level = getLevelSummary(snapshot?.state.totalXp ?? 0);
  const weeklyXp = snapshot?.state.weeklyXp ?? 0;
  const tier = getLeagueTierForWeeklyXp(weeklyXp);

  // Daily mission real completion flags (aligned with engagement.ts)
  const warmupDone =
    (mission?.vocabularyCardsRevealed.length ?? 0) >= 5 ||
    (mission?.gameVocabularyCompleted ?? false) ||
    (mission?.reviewCompleted ?? false);
  const tobeDone =
    (mission?.grammarSessionCompleted ?? false) ||
    (mission?.gameGrammarCompleted ?? false);
  const guidedDone =
    (mission?.grammarAnswers ?? 0) >= 5 ||
    (mission?.gameGrammarCompleted ?? false);

  const todayKey = getSaoPauloDateParts().dateKey;
  const todayActiveClaimed = Boolean(
    snapshot?.state.activeDates.includes(todayKey),
  );
  const nextActiveDayCoin = computeActiveDayCoinReward(weeklyGoal.activeDays + 1);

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
                className="pixel-avatar-frame"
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

      {/* 1. Full-Width 16-Bit Adventure Hero Banner (Seasonal-Ready 1:1 SoT Artwork) */}
      <section
        aria-label="Sua aventura no inglês"
        className={`home-hero-banner home-hero-banner--${heroTheme.id} ${
          heroTheme.darkText ? "is-light-scrim" : "is-dark-scrim"
        }`}
        data-season={heroTheme.id}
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
            onClick={() => navigate("/estudar")}
            type="button"
          >
            <span aria-hidden="true" className="home-hero__cta-play">
              ▶
            </span>
            <span>{heroTheme.ctaLabel}</span>
          </button>
        </div>
      </section>

      {/* 2. Main 2-Column Grid: Missão de hoje + Right Stacked Status Cards */}
      <div className="home-main-grid">
        <article className="surface-card home-mission-card">
          <div className="home-mission-card__head">
            <span aria-hidden="true" className="home-mission-card__lead-icon">
              <HomePixelSprite height={50} src="/ui/home/icon-target.png" width={48} />
            </span>
            <div className="home-mission-card__title-wrap">
              <h2 className="home-card-title">Missão de hoje</h2>
              <p className="home-card-subtitle">
                Conclua as atividades e ganhe <strong>moedas</strong>!
              </p>
            </div>
          </div>

          <div className="home-mission-list" role="list">
            <HomeMissionRow
              done={warmupDone}
              icon={<HomePixelSprite height={42} src="/ui/home/icon-coffee.png" width={42} />}
              onClick={() =>
                navigate(
                  dueCount > 0 ? "/livro/intro/revisao" : "/livro/intro/vocabulario",
                )
              }
              rewardText={todayActiveClaimed ? null : `+${nextActiveDayCoin}`}
              subtitle={
                dueCount > 0
                  ? `${dueCount} ${dueCount === 1 ? "item" : "itens"} para revisar no seu ritmo.`
                  : "Revise o conteúdo no seu ritmo."
              }
              title="Aquecimento"
            />
            <HomeMissionRow
              done={tobeDone}
              icon={<HomePixelSprite height={34} src="/ui/home/icon-book.png" width={46} />}
              onClick={() => navigate("/gramatica/present_tobe")}
              rewardText="+2"
              subtitle="Aprenda e pratique o verbo to be."
              title="Present: TO BE"
            />
            <HomeMissionRow
              done={guidedDone}
              icon={<HomePixelSprite height={34} src="/ui/home/icon-gamepad.png" width={46} />}
              onClick={() => navigate("/livro/intro/gramatica")}
              rewardText="+2"
              subtitle="Fixe o conteúdo com exercícios."
              title="Prática guiada"
            />
          </div>
        </article>

        <div className="home-side-stack">
          {/* Seu progresso (Esta semana · X de 7 dias) */}
          <button
            className="surface-card surface-card--interactive home-progress-card"
            onClick={() => navigate("/progresso")}
            type="button"
          >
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

  useEffect(() => {
    if (!snapshot) return;
    let active = true;
    const fallback = getLeagueStandings(snapshot);
    void fetchGlobalWeeklyStandings(snapshot, fallback).then((result) => {
      if (!active) return;
      setLiveState(result);
    });
    return () => {
      active = false;
    };
  }, [snapshot, weeklyXp, weekKey, displayName, avatarId, avatarTone]);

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
        background: tier.surfaceBg,
        borderColor: tier.borderColor,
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

import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import AppIcon from "../components/AppIcon";
import { AppShell } from "../components/AppShell";
import { CategoryBadgeIcon } from "../components/BookVisual";
import PracticePickerModal, {
  type PracticePickerOption,
} from "../components/PracticePickerModal";
import XpYieldBadge from "../components/XpYieldBadge";
import { LIVRO_INTRO } from "../content/books/intro";
import {
  getActivityXpYield,
  getLeagueStandings,
  getWeekRemaining,
  type EngagementSnapshot,
  type LeagueStanding,
} from "../services/progress/engagement";
import { useEngagement } from "../services/progress/useEngagement";
import {
  getCollectionMasterySummary,
  type CollectionMasteryStatus,
} from "../services/progress/spacedRepetition";
import { useSpacedRepetition } from "../services/progress/useSpacedRepetition";
import { getLeagueTierProgress } from "../services/progress/leagues";
import { fetchGlobalWeeklyStandings } from "../services/firebase/leaderboardSync";
import { subscribeAuthStatus, type AuthStatus } from "../services/firebase/auth";
import "../styles/estudar.css";

const BADGE_TONES = ["orange", "green", "cyan", "purple"] as const;

const BOOKS = [
  {
    id: "intro",
    label: LIVRO_INTRO.title,
    bookSubtitle: "Livro Intro",
    active: true,
    route: "/livro/intro/vocabulario",
  },
] as const;

const COMING_SOON_TRACKS = [
  { id: "book-1", label: "Básico (A2)", bookSubtitle: "Livro 1" },
  { id: "book-2", label: "Intermediário (B1)", bookSubtitle: "Livro 2" },
  { id: "book-3", label: "Avançado (B2)", bookSubtitle: "Livro 3" },
] as const;

function masteryBadgeCopy(status: CollectionMasteryStatus, dueCount: number): string {
  if (status === "mastered") return "Dominado";
  if (status === "in_review") {
    return dueCount > 0
      ? `Em revisão · ${dueCount} para revisar`
      : "Estudado · Em revisão";
  }
  return "Não iniciado";
}

type PickerTarget = {
  kind: "vocabulary";
  setId: string;
  title: string;
  subtitle: string;
} | null;

function ProgressBar({ ratio }: { ratio: number }) {
  const clamped = Math.max(0, Math.min(1, ratio));
  const pct = Math.round(clamped * 100);

  return (
    <div
      aria-label={`Progresso: ${pct}%`}
      aria-valuemax={100}
      aria-valuemin={0}
      aria-valuenow={pct}
      className="progress-track category-card__progress"
      role="progressbar"
    >
      <div
        className="progress-fill"
        style={{ width: pct > 0 ? `${Math.max(8, pct)}%` : "0%" }}
      />
    </div>
  );
}

export default function BookIntroPage({
  section = "vocabulario",
}: {
  section?: "gramatica" | "vocabulario";
}) {
  const navigate = useNavigate();
  const { snapshot } = useEngagement();
  const { itemsById: srsItemsById, dueCount, items: srsItems } = useSpacedRepetition();
  const [authStatus, setAuthStatus] = useState<AuthStatus>({
    configured: false,
    ready: false,
    uid: null,
    isAnonymous: false,
    isAccountConnected: false,
  });
  const [pickerTarget, setPickerTarget] = useState<PickerTarget>(null);
  const [bookMenuOpen, setBookMenuOpen] = useState(false);
  const selectorRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => subscribeAuthStatus(setAuthStatus), []);

  useEffect(() => {
    if (!bookMenuOpen) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (
        selectorRef.current &&
        !selectorRef.current.contains(event.target as Node)
      ) {
        setBookMenuOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setBookMenuOpen(false);
      }
    };
    window.addEventListener("mousedown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("mousedown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [bookMenuOpen]);

  const revealedSet = new Set(
    snapshot?.state.dailyMission.vocabularyCardsRevealed ?? [],
  );

  const bestYieldPercent = (keys: string[]): 100 | 50 | 25 | 10 | 0 =>
    keys.reduce<100 | 50 | 25 | 10 | 0>((best, key) => {
      const pct = getActivityXpYield(snapshot, key).percent;
      return pct > best ? pct : best;
    }, 0);

  const pickerOptions: PracticePickerOption[] = pickerTarget
    ? [
        {
          id: "flashcards",
          icon: (
            <img
              alt=""
              aria-hidden="true"
              className="pixel-ui-icon"
              draggable={false}
              height={34}
              src="/ui/home/icon-flashcards.png"
              width={34}
            />
          ),
          title: "Flashcards",
          description: "Veja a imagem, ouça em inglês e vire para conferir.",
          badge: (
            <XpYieldBadge
              percent={
                getActivityXpYield(
                  snapshot,
                  `vocab:${pickerTarget.setId}:flashcards`,
                ).percent
              }
            />
          ),
          onSelect: () => {
            const id = pickerTarget.setId;
            setPickerTarget(null);
            navigate(`/livro/intro/vocabulario/${id}/flashcards`);
          },
        },
        {
          id: "memory",
          icon: (
            <img
              alt=""
              aria-hidden="true"
              className="pixel-ui-icon"
              draggable={false}
              height={34}
              src="/ui/home/icon-gamepad.png"
              width={34}
            />
          ),
          title: "Jogo da Memória",
          description: "Encontre os pares entre inglês, imagem e português.",
          badge: (
            <XpYieldBadge
              percent={
                getActivityXpYield(
                  snapshot,
                  `vocab:${pickerTarget.setId}:memory`,
                ).percent
              }
            />
          ),
          onSelect: () => {
            const id = pickerTarget.setId;
            setPickerTarget(null);
            navigate(`/livro/intro/vocabulario/${id}/memoria`);
          },
        },
        {
          id: "quiz",
          icon: (
            <img
              alt=""
              aria-hidden="true"
              className="pixel-ui-icon"
              draggable={false}
              height={34}
              src="/ui/home/icon-target.png"
              width={34}
            />
          ),
          title: "Quiz Rápido",
          description: "Veja a imagem e escolha a palavra em inglês antes do tempo acabar.",
          badge: (
            <XpYieldBadge
              percent={
                getActivityXpYield(
                  snapshot,
                  `vocab:${pickerTarget.setId}:quiz`,
                ).percent
              }
            />
          ),
          onSelect: () => {
            const id = pickerTarget.setId;
            setPickerTarget(null);
            navigate(`/livro/intro/vocabulario/${id}/quiz`);
          },
        },
      ]
    : [];

  return (
    <AppShell
      activeNav="study"
      className="estudar-shell-content"
      dialogOpen={pickerTarget !== null}
    >
      <div className="estudar-page">
        {/* Top Controls Row: Book Selector + 16-Bit Golden Segmented Tabs */}
        <div className="estudar-controls-row">
          <div
            className="book-selector-wrap"
            ref={selectorRef}
            role="navigation"
            aria-label="Seletor de trilha"
          >
            <button
              aria-expanded={bookMenuOpen}
              aria-haspopup="listbox"
              className="book-selector"
              onClick={() => setBookMenuOpen((open) => !open)}
              type="button"
            >
              <span className="book-selector__left">
                <img
                  alt=""
                  aria-hidden="true"
                  className="pixel-ui-icon"
                  draggable={false}
                  height={26}
                  src="/ui/home/icon-book.png"
                  width={26}
                />
                <span className="book-selector__label-group">
                  <span className="book-selector__label">{LIVRO_INTRO.title}</span>
                  <span className="book-selector__sublabel">Livro Intro</span>
                </span>
              </span>
              <span className="book-selector__chevron" aria-hidden="true">
                <svg
                  fill="none"
                  height="18"
                  stroke="currentColor"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth="2.2"
                  viewBox="0 0 24 24"
                  width="18"
                >
                  <path d="M6 9l6 6 6-6" />
                </svg>
              </span>
            </button>

            {bookMenuOpen && (
              <div className="book-selector-menu" role="listbox">
                {BOOKS.map((book) => (
                  <button
                    aria-selected={book.active}
                    className={`book-selector-option ${book.active ? "is-active" : ""}`}
                    key={book.id}
                    onClick={() => {
                      setBookMenuOpen(false);
                      navigate(
                        section === "gramatica"
                          ? "/livro/intro/gramatica"
                          : "/livro/intro/vocabulario",
                      );
                    }}
                    role="option"
                    type="button"
                  >
                    <span className="book-selector-option__text">
                      <span>{book.label}</span>
                      <small>{book.bookSubtitle}</small>
                    </span>
                    <span className="pill-tag pill-tag--blue">Ativo</span>
                  </button>
                ))}
                {COMING_SOON_TRACKS.map((track) => (
                  <button
                    className="book-selector-option"
                    disabled
                    key={track.id}
                    role="option"
                    type="button"
                  >
                    <span className="book-selector-option__text">
                      <span>{track.label}</span>
                      <small>{track.bookSubtitle}</small>
                    </span>
                    <span className="pill-tag">Em breve</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div
            aria-label={`Áreas da trilha ${LIVRO_INTRO.title}`}
            className="su-segmented-tabs estudar-segmented-tabs"
            role="tablist"
          >
            <button
              aria-selected={section === "gramatica"}
              className={`su-segmented-tab ${section === "gramatica" ? "is-active" : ""}`}
              onClick={() => navigate("/livro/intro/gramatica")}
              role="tab"
              type="button"
            >
              Gramática
            </button>
            <button
              aria-selected={section === "vocabulario"}
              className={`su-segmented-tab ${section === "vocabulario" ? "is-active" : ""}`}
              onClick={() => navigate("/livro/intro/vocabulario")}
              role="tab"
              type="button"
            >
              Vocabulário
            </button>
          </div>
        </div>

        {/* 2-Column Category Grid + Right-Rail Leaderboard */}
        <div className="estudar-layout">
          <div className="estudar-main-col">
            <section
              aria-label="Revisão espaçada do dia"
              className="srs-review-banner"
            >
              <div className="srs-review-banner__lead">
                <img
                  alt=""
                  aria-hidden="true"
                  className="pixel-ui-icon srs-review-banner__icon"
                  draggable={false}
                  height={40}
                  src="/ui/home/icon-target.png"
                  width={40}
                />
                <div className="srs-review-banner__copy">
                  <div className="srs-review-banner__kicker-row">
                    <span className="pill-tag pill-tag--amber">
                      Revisão Espaçada
                    </span>
                    <XpYieldBadge
                      percent={
                        getActivityXpYield(snapshot, "review:intro").percent
                      }
                    />
                    <span className="srs-review-banner__sync">
                      {authStatus.isAccountConnected
                        ? "Sincronizado na nuvem"
                        : authStatus.configured
                          ? "Entre na sua conta para sincronizar"
                          : "Salvo neste aparelho"}
                    </span>
                  </div>
                  <h2 className="srs-review-banner__title">
                    {dueCount > 0
                      ? `${dueCount} ${dueCount === 1 ? "item pronto" : "itens prontos"} para revisar hoje`
                      : srsItems.length > 0
                        ? "Revisão do dia em dia!"
                        : "Revisão do dia"}
                  </h2>
                  <p className="srs-review-banner__desc">
                    {dueCount > 0
                      ? "Itens que você errou voltam primeiro para fixar na memória."
                      : srsItems.length > 0
                        ? `${srsItems.length} itens acompanhados. Volte quando novos itens vencerem.`
                        : "Pratique Gramática ou Vocabulário para criar sua fila personalizada."}
                  </p>
                </div>
              </div>
              <button
                className="btn-3d-primary btn-3d-primary--sm btn-tactile"
                onClick={() => navigate("/livro/intro/revisao")}
                type="button"
              >
                {dueCount > 0 ? "Revisar agora" : "Ver revisão"}
              </button>
            </section>

            {section === "vocabulario" ? (() => {
              const vocabSummaries = LIVRO_INTRO.vocabularySets.map((set) => ({
                set,
                mastery: getCollectionMasterySummary(
                  srsItemsById,
                  set.items.map((it) => it.id),
                  undefined,
                  { kind: "vocabulary" },
                ),
              }));
              const masteredSets = vocabSummaries.filter(
                (entry) => entry.mastery.status === "mastered",
              ).length;
              const inReviewSets = vocabSummaries.filter(
                (entry) => entry.mastery.status === "in_review",
              ).length;

              return (
                <>
                  <div
                    className="track-mastery-bar"
                    data-testid="track-mastery-summary"
                  >
                    <strong className="track-mastery-bar__title">
                      {LIVRO_INTRO.title} · Vocabulário
                    </strong>
                    <span className="track-mastery-bar__counts tabular-nums">
                      {masteredSets}/{LIVRO_INTRO.vocabularySets.length} conjuntos dominados · {inReviewSets} em revisão
                    </span>
                  </div>
                  <div
                    aria-label={`Conjuntos de vocabulário de ${LIVRO_INTRO.title}`}
                    className="category-grid"
                    role="region"
                  >
                    {vocabSummaries.map(({ set, mastery }, idx) => {
                      const tone = BADGE_TONES[idx % 4];
                      const variant = set.items[0]?.svgVariant ?? "school";
                      const studiedCount = set.items.filter((it) =>
                        revealedSet.has(it.id),
                      ).length;
                      const dailyRatio =
                        set.items.length > 0 ? studiedCount / set.items.length : 0;
                      const ratio = Math.max(mastery.ratio, dailyRatio);

                      return (
                        <button
                          className="category-card"
                          data-mastery-status={mastery.status}
                          key={set.id}
                          onClick={() =>
                            setPickerTarget({
                              kind: "vocabulary",
                              setId: set.id,
                              title: set.title,
                              subtitle: `${set.items.length} palavras · escolha como praticar`,
                            })
                          }
                          type="button"
                        >
                          <div className="category-card__top">
                            <div className={`category-badge category-badge--${tone}`}>
                              <CategoryBadgeIcon size={36} variant={variant} />
                            </div>
                            <XpYieldBadge
                              percent={bestYieldPercent([
                                `vocab:${set.id}:flashcards`,
                                `vocab:${set.id}:memory`,
                                `vocab:${set.id}:quiz`,
                              ])}
                            />
                          </div>
                          <h3 className="category-card__title">{set.title}</h3>
                          <p className="category-card__meta">
                            {set.items.length} palavras
                          </p>
                          <div className="category-card__footer category-card__footer--stacked">
                            <span
                              className={`mastery-pill mastery-pill--${mastery.status}`}
                            >
                              {masteryBadgeCopy(mastery.status, mastery.dueCount)}
                            </span>
                            <ProgressBar ratio={ratio} />
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </>
              );
            })() : (() => {
              const grammarSummaries = LIVRO_INTRO.grammarTopics.map((topic) => {
                const exerciseIds = [
                  ...topic.fill_in_gaps.map((item) => item.id),
                  ...topic.multiple_choice.map((item) => item.id),
                  ...topic.word_scramble.map((item) => item.id),
                ];
                return {
                  topic,
                  exerciseCount: exerciseIds.length,
                  mastery: getCollectionMasterySummary(
                    srsItemsById,
                    exerciseIds,
                    undefined,
                    { kind: "grammar" },
                  ),
                };
              });
              const masteredTopics = grammarSummaries.filter(
                (entry) => entry.mastery.status === "mastered",
              ).length;
              const inReviewTopics = grammarSummaries.filter(
                (entry) => entry.mastery.status === "in_review",
              ).length;

              return (
                <>
                  <div
                    className="track-mastery-bar"
                    data-testid="track-mastery-summary"
                  >
                    <strong className="track-mastery-bar__title">
                      {LIVRO_INTRO.title} · Gramática
                    </strong>
                    <span className="track-mastery-bar__counts tabular-nums">
                      {masteredTopics}/{LIVRO_INTRO.grammarTopics.length} tópicos dominados · {inReviewTopics} em revisão
                    </span>
                  </div>
                  <div
                    aria-label={`Tópicos de gramática de ${LIVRO_INTRO.title}`}
                    className="category-grid"
                    role="region"
                  >
                    {grammarSummaries.map(({ topic, exerciseCount, mastery }, idx) => {
                      const tone = BADGE_TONES[idx % 4];

                      return (
                        <button
                          className="category-card"
                          data-mastery-status={mastery.status}
                          key={topic.id}
                          onClick={() =>
                            navigate(`/livro/intro/gramatica/${topic.id}`)
                          }
                          type="button"
                        >
                          <div className="category-card__top">
                            <div className={`category-badge category-badge--${tone}`}>
                              <span className="category-badge__order">
                                {String(topic.order).padStart(2, "0")}
                              </span>
                            </div>
                            <XpYieldBadge
                              percent={bestYieldPercent([
                                `grammar:${topic.id}:fill_in_gaps`,
                                `grammar:${topic.id}:multiple_choice`,
                                `grammar:${topic.id}:word_scramble`,
                              ])}
                            />
                          </div>
                          <h3 className="category-card__title">{topic.title}</h3>
                          <p className="category-card__meta">
                            {exerciseCount} exercícios
                          </p>
                          <p className="category-card__summary">{topic.summary}</p>
                          <div className="category-card__footer category-card__footer--stacked">
                            <span
                              className={`mastery-pill mastery-pill--${mastery.status}`}
                            >
                              {masteryBadgeCopy(mastery.status, mastery.dueCount)}
                            </span>
                            <ProgressBar ratio={mastery.ratio} />
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </>
              );
            })()}
          </div>

          <EstudarLeaderboardRail snapshot={snapshot} />
        </div>
      </div>

      <PracticePickerModal
        onClose={() => setPickerTarget(null)}
        open={pickerTarget !== null}
        options={pickerOptions}
        subtitle={pickerTarget?.subtitle}
        title={pickerTarget?.title ?? ""}
      />
    </AppShell>
  );
}

function EstudarLeaderboardRail({
  snapshot,
}: {
  snapshot: EngagementSnapshot | null;
}) {
  const navigate = useNavigate();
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
  const tierProgress = getLeagueTierProgress(weeklyXp);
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
  const mode = liveState?.mode ?? "local";
  const realPlayerCount = liveState?.realPlayerCount ?? 0;
  const outsideTopLimit = liveState?.outsideTopLimit ?? false;
  const topRows = standings.slice(0, 7);
  const playerIndex = standings.findIndex((item) => item.isPlayer);
  const playerRow = playerIndex >= 7 ? standings[playerIndex] : null;
  const rows = playerRow ? [...topRows, playerRow] : topRows;

  return (
    <aside aria-label="Ranking semanal" className="leaderboard-card">
      <button
        aria-label={`Abrir ${tierProgress.tier.name}`}
        className="leaderboard-card__crest-banner"
        onClick={() => navigate("/liga")}
        type="button"
      >
        <img
          alt=""
          aria-hidden="true"
          className="pixel-ui-icon leaderboard-card__crest-img"
          draggable={false}
          height={40}
          src="/ui/home/icon-league-crest.png"
          width={40}
        />
        <div className="leaderboard-card__crest-copy">
          <h2 className="leaderboard-card__title">{tierProgress.tier.name}</h2>
          <p className="leaderboard-card__subtitle">Ranking semanal</p>
        </div>
        <span className="leaderboard-card__chevron" aria-hidden="true">
          <AppIcon name="chevron-right" size={18} />
        </span>
      </button>

      <div className="leaderboard-card__timer-row">
        <span className="leaderboard-card__timer">{getWeekRemaining()}</span>
      </div>

      <div className="leaderboard-cols">
        <span>Semanal</span>
        <span>Pontos</span>
      </div>

      <div className="leaderboard-list">
        {rows.map((item) => {
          const rankIndex = standings.indexOf(item) + 1;
          const isOutside = item.isPlayer && outsideTopLimit;
          const rankText = isOutside ? "25+" : String(rankIndex);
          const medalClass =
            isOutside
              ? "medal-badge--plain"
              : rankIndex === 1
                ? "medal-badge--gold"
                : rankIndex === 2
                  ? "medal-badge--silver"
                  : rankIndex === 3
                    ? "medal-badge--bronze"
                    : "medal-badge--plain";

          const isHighlighted = item.isPlayer || (!outsideTopLimit && rankIndex === 1);

          return (
            <div
              className={`leaderboard-row ${isHighlighted ? "is-highlighted" : ""}`}
              key={item.id}
            >
              <span className={`medal-badge ${medalClass}`}>{rankText}</span>
              <span
                aria-hidden="true"
                className={`leaderboard-row__avatar tone-${item.tone}`}
              >
                {(item.initial || item.name.trim().charAt(0) || "?").toUpperCase()}
              </span>
              <span className="leaderboard-row__name">
                {item.name}
                {item.isPlayer && (
                  <span className="leaderboard-row__you"> · Você</span>
                )}
              </span>
              <span className="leaderboard-row__points">
                {item.xp.toLocaleString("pt-BR")}
              </span>
            </div>
          );
        })}
      </div>

      <p className="leaderboard-card__footnote">
        {mode === "live"
          ? `Ranking global ativo · ${realPlayerCount} aluno${realPlayerCount === 1 ? "" : "s"} na semana.`
          : "Ranking local — sincroniza automaticamente ao conectar."}
      </p>
    </aside>
  );
}

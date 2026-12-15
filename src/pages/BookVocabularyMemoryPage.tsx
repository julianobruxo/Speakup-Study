import { accountAction, runAccountAction, accountContextForRender, reportPersistenceError } from "../services/progress/accountSession";
import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import AppIcon from "../components/AppIcon";
import { AppShell, PageHeader } from "../components/AppShell";
import { BookVisual } from "../components/BookVisual";
import {
  AnimatedScoreValue,
  ConfettiBurst,
  type CelebrationTier,
} from "../components/ConfettiBurst";
import {
  getIntroVocabularySet,
  type BookVocabularyItem,
} from "../content/books/intro";
import { playSfx } from "../services/audio/sfx";
import { recordGameRoundEngagement } from "../services/progress/engagement";
import "../styles/activities.css";

export interface MemoryCard {
  uid: string;
  pairId: string;
  side: "en" | "pt";
  item: BookVocabularyItem;
}

export interface MemoryRoundDeal {
  cards: MemoryCard[];
  nextUsedIds: Set<string>;
  remainingUnusedCount: number;
  cycled: boolean;
}

interface RoundState {
  setId: string | undefined;
  cards: MemoryCard[];
  usedIds: Set<string>;
  remainingUnusedCount: number;
  cycled: boolean;
  roundNumber: number;
  cycleNumber: number;
}

const PAIRS_PER_ROUND = 6;
const MISMATCH_DELAY_MS = 850;
const ROUND_XP = 30;

function shuffleCards<T>(source: readonly T[]): T[] {
  const result = [...source];
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

function buildDeckFromItems(
  chosen: readonly BookVocabularyItem[],
): MemoryCard[] {
  const cards: MemoryCard[] = chosen.flatMap((item) => [
    { uid: `${item.id}:en`, pairId: item.id, side: "en", item },
    { uid: `${item.id}:pt`, pairId: item.id, side: "pt", item },
  ]);
  return shuffleCards(cards);
}

export function dealNextRound(
  items: readonly BookVocabularyItem[],
  usedIds: ReadonlySet<string>,
  pairsPerRound: number = PAIRS_PER_ROUND,
): MemoryRoundDeal {
  const targetPairs = Math.min(Math.max(0, pairsPerRound), items.length);
  if (targetPairs === 0) {
    return {
      cards: [],
      nextUsedIds: new Set<string>(),
      remainingUnusedCount: 0,
      cycled: false,
    };
  }

  const validItemIds = new Set(items.map((item) => item.id));
  const sanitizedUsedIds = new Set<string>();
  usedIds.forEach((id) => {
    if (validItemIds.has(id)) {
      sanitizedUsedIds.add(id);
    }
  });

  const unused = items.filter((item) => !sanitizedUsedIds.has(item.id));

  let chosen: BookVocabularyItem[];
  let nextUsedIds: Set<string>;
  let cycled: boolean;

  if (unused.length >= targetPairs) {
    chosen = shuffleCards(unused).slice(0, targetPairs);
    nextUsedIds = new Set(sanitizedUsedIds);
    chosen.forEach((item) => nextUsedIds.add(item.id));
    cycled = false;
  } else if (unused.length > 0) {
    const remainingIdSet = new Set(unused.map((item) => item.id));
    const backfillCandidates = items.filter(
      (item) => !remainingIdSet.has(item.id),
    );
    const backfill = shuffleCards(backfillCandidates).slice(
      0,
      targetPairs - unused.length,
    );
    chosen = [...unused, ...backfill];
    nextUsedIds = new Set(chosen.map((item) => item.id));
    cycled = true;
  } else {
    chosen = shuffleCards(items).slice(0, targetPairs);
    nextUsedIds = new Set(chosen.map((item) => item.id));
    cycled = true;
  }

  const remainingUnusedCount = items.filter(
    (item) => !nextUsedIds.has(item.id),
  ).length;

  return {
    cards: buildDeckFromItems(chosen),
    nextUsedIds,
    remainingUnusedCount,
    cycled,
  };
}

function createInitialRoundState(
  setId: string | undefined,
  items: readonly BookVocabularyItem[] | undefined,
): RoundState {
  if (!items || items.length === 0) {
    return {
      setId,
      cards: [],
      usedIds: new Set<string>(),
      remainingUnusedCount: 0,
      cycled: false,
      roundNumber: 1,
      cycleNumber: 1,
    };
  }

  const initialDeal = dealNextRound(items, new Set<string>(), PAIRS_PER_ROUND);
  return {
    setId,
    cards: initialDeal.cards,
    usedIds: initialDeal.nextUsedIds,
    remainingUnusedCount: initialDeal.remainingUnusedCount,
    cycled: initialDeal.cycled,
    roundNumber: 1,
    cycleNumber: 1,
  };
}

export default function BookVocabularyMemoryPage() {
  const accountContext = accountContextForRender();
  const navigate = useNavigate();
  const { setId } = useParams();
  const vocabSet = getIntroVocabularySet(setId);

  const [round, setRound] = useState<RoundState>(() =>
    createInitialRoundState(vocabSet?.id, vocabSet?.items),
  );
  const [openIndices, setOpenIndices] = useState<number[]>([]);
  const [matchedIds, setMatchedIds] = useState<string[]>([]);
  const [moves, setMoves] = useState(0);
  const [combo, setCombo] = useState(0);
  const [locked, setLocked] = useState(false);
  const [feedbackFx, setFeedbackFx] = useState<{
    id: number;
    kind: "match" | "mismatch";
  } | null>(null);

  const activeSetIdRef = useRef<string | undefined>(vocabSet?.id);
  const lockedRef = useRef(false);
  const mismatchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sessionIdRef = useRef(crypto.randomUUID());
  const completionRecordedRef = useRef(false);

  const clearPendingTimer = useCallback(() => {
    if (mismatchTimerRef.current !== null) {
      clearTimeout(mismatchTimerRef.current);
      mismatchTimerRef.current = null;
    }
  }, []);

  const resetBoardControls = useCallback(() => {
    clearPendingTimer();
    lockedRef.current = false;
    completionRecordedRef.current = false;
    sessionIdRef.current = crypto.randomUUID();
    setLocked(false);
    setOpenIndices([]);
    setMatchedIds([]);
    setMoves(0);
    setCombo(0);
    setFeedbackFx(null);
  }, [clearPendingTimer]);

  const startNextRound = useCallback(
    (targetSetId: string, items: readonly BookVocabularyItem[]) => {
      resetBoardControls();
      setRound((prev) => {
        const isSameSet = prev.setId === targetSetId;
        const baseUsedIds = isSameSet ? prev.usedIds : new Set<string>();
        const nextDeal = dealNextRound(items, baseUsedIds, PAIRS_PER_ROUND);
        return {
          setId: targetSetId,
          cards: nextDeal.cards,
          usedIds: nextDeal.nextUsedIds,
          remainingUnusedCount: nextDeal.remainingUnusedCount,
          cycled: nextDeal.cycled,
          roundNumber: isSameSet ? prev.roundNumber + 1 : 1,
          cycleNumber: isSameSet
            ? nextDeal.cycled
              ? prev.cycleNumber + 1
              : prev.cycleNumber
            : 1,
        };
      });
    },
    [resetBoardControls],
  );

  useEffect(() => {
    if (activeSetIdRef.current === vocabSet?.id) {
      return;
    }
    activeSetIdRef.current = vocabSet?.id;
    resetBoardControls();
    setRound(createInitialRoundState(vocabSet?.id, vocabSet?.items));
  }, [resetBoardControls, vocabSet]);

  useEffect(() => {
    return () => {
      clearPendingTimer();
    };
  }, [clearPendingTimer]);

  if (!vocabSet) {
    return (
      <AppShell activeNav="study" className="standard-page">
        <PageHeader backTo="/livro/intro/vocabulario" title="Jogo da Memória" />
        <div className="activity-page-container">
          <section className="empty-state">
            <h2 className="empty-state__title">Conjunto não encontrado</h2>
            <p className="empty-state__body">
              Volte ao vocabulário da trilha Iniciante (A1) para escolher um conjunto.
            </p>
            <button
              className="btn-3d-primary"
              onClick={() => navigate("/livro/intro/vocabulario")}
              type="button"
            >
              Voltar ao vocabulário
            </button>
          </section>
        </div>
      </AppShell>
    );
  }

  const isSetSynced = round.setId === vocabSet.id;
  const cards = isSetSynced ? round.cards : [];
  const totalItems = vocabSet.items.length;
  const seenInCycle = isSetSynced ? round.usedIds.size : 0;
  const remainingUnusedCount = isSetSynced
    ? round.remainingUnusedCount
    : totalItems;
  const roundNumber = isSetSynced ? round.roundNumber : 1;
  const cycleNumber = isSetSynced ? round.cycleNumber : 1;
  const cycled = isSetSynced ? round.cycled : false;

  const totalPairs = Math.floor(cards.length / 2);
  const done = totalPairs > 0 && matchedIds.length === totalPairs;
  const progress =
    totalPairs > 0 ? Math.round((matchedIds.length / totalPairs) * 100) : 0;
  const celebrationTier: CelebrationTier =
    moves <= totalPairs + 3
      ? "high"
      : moves <= totalPairs * 2 + 2
        ? "standard"
        : "none";

  const remainingWordsLabel =
    remainingUnusedCount === 1
      ? "palavra nova restante"
      : "palavras novas restantes";
  const nextRoundLabel =
    remainingUnusedCount > 0
      ? "Nova rodada (palavras novas)"
      : "Novo ciclo (novas palavras)";
  const completionSummary =
    remainingUnusedCount === 0
      ? `Todas as ${totalItems} palavras deste grupo já apareceram! Comece um novo ciclo ou escolha outro grupo.`
      : cycled
        ? `Você completou todas as ${totalItems} palavras deste grupo! Novo ciclo iniciado: ${remainingUnusedCount} ${remainingWordsLabel} neste grupo.`
        : `${remainingUnusedCount} ${remainingWordsLabel} neste grupo (${seenInCycle}/${totalItems} vistas).`;

  function handleCardClick(index: number) {
    return runAccountAction(accountContext, (accountContext) => {
      if (lockedRef.current || done) return;
      const card = cards[index];
      if (!card) return;
      if (matchedIds.includes(card.pairId) || openIndices.includes(index)) return;

      const nextOpen = [...openIndices, index];
      setOpenIndices(nextOpen);

      if (nextOpen.length < 2) {
        playSfx("flip");
        return;
      }

      lockedRef.current = true;
      setLocked(true);
      setMoves((prev) => prev + 1);

      const [firstIdx, secondIdx] = nextOpen;
      const first = cards[firstIdx];
      const second = cards[secondIdx];

      if (
        first &&
        second &&
        first.pairId === second.pairId &&
        first.side !== second.side
      ) {
        const nextMatched = [...matchedIds, first.pairId];
        setMatchedIds(nextMatched);
        setOpenIndices([]);
        setCombo((prev) => prev + 1);
        setFeedbackFx({ id: Date.now(), kind: "match" });
        lockedRef.current = false;
        setLocked(false);

        if (nextMatched.length === totalPairs) {
          playSfx("complete");
          if (!completionRecordedRef.current) {
            completionRecordedRef.current = true;
            void accountAction(accountContext, () => recordGameRoundEngagement(
              sessionIdRef.current,
              "vocabulary",
              ROUND_XP,
              totalPairs,
              new Date(),
              `vocab:${setId ?? "unknown"}:memory`,
            )).catch(reportPersistenceError);
          }
        } else {
          playSfx("correct");
        }
        return;
      }

      playSfx("wrong");
      setCombo(0);
      setFeedbackFx({ id: Date.now(), kind: "mismatch" });
      clearPendingTimer();
      mismatchTimerRef.current = setTimeout(() => {
        mismatchTimerRef.current = null;
        setOpenIndices([]);
        setFeedbackFx(null);
        lockedRef.current = false;
        setLocked(false);
      }, MISMATCH_DELAY_MS);
    });
  }

  return (
    <AppShell className="memory-session-page" hideNavigation>
      <header className="fc-topbar">
        <button
          aria-label="Voltar para Vocabulário"
          className="icon-btn-minimal"
          onClick={() => navigate("/livro/intro/vocabulario")}
          type="button"
        >
          <AppIcon name="close" size={20} strokeWidth={1.8} />
        </button>

        <div
          aria-label={`Pares encontrados: ${matchedIds.length} de ${totalPairs}`}
          aria-valuemax={totalPairs}
          aria-valuemin={0}
          aria-valuenow={matchedIds.length}
          className="fc-topbar__progress"
          role="progressbar"
        >
          <span
            className="fc-topbar__fill progress-shimmer"
            style={{ width: `${progress}%` }}
          />
        </div>

        <span className="fc-counter-pill">
          {matchedIds.length}/{totalPairs}
        </span>
      </header>

      <div className="memory-body">
        <div className="memory-stats">
          <span className="memory-stats__lead">
            <img
              alt=""
              aria-hidden="true"
              className="pixel-ui-icon"
              draggable={false}
              height={26}
              src="/ui/home/icon-gamepad.png"
              width={26}
            />
            <span>
              <strong className="memory-stats__title">{vocabSet.title}</strong> ·
              Rodada {roundNumber}
              {cycleNumber > 1 ? ` (Ciclo ${cycleNumber})` : ""}
            </span>
          </span>
          <span className="memory-stats__progress">
            Vistas:{" "}
            <strong>
              {seenInCycle}/{totalItems}
            </strong>{" "}
            · Restantes: <strong>{remainingUnusedCount}</strong>
          </span>
          {combo >= 2 && (
            <span
              className="combo-pill combo-pop"
              key={combo}
              aria-live="polite"
            >
              {combo} pares seguidos!
            </span>
          )}
          <span>
            Tentativas: <strong>{moves}</strong>
          </span>
        </div>

        {done && (
          <section className="activity-completion" role="status">
            <ConfettiBurst tier={celebrationTier} />
            <span
              className="activity-completion__icon completion-hero-bounce"
              aria-hidden="true"
            >
              <AppIcon name="check" size={30} />
            </span>
            <span className="activity-completion__kicker">
              Rodada {roundNumber} concluída · +{ROUND_XP} XP
            </span>
            <h3>
              Todos os pares encontrados em{" "}
              <AnimatedScoreValue value={moves} />{" "}
              {moves === 1 ? "tentativa" : "tentativas"}!
            </h3>
            <p className="memory-completion__meta">{completionSummary}</p>
            <div className="activity-completion__actions">
              <button
                className="btn-3d-primary btn-tactile"
                onClick={() => startNextRound(vocabSet.id, vocabSet.items)}
                type="button"
              >
                <AppIcon name="refresh" size={18} />
                <span>{nextRoundLabel}</span>
              </button>
              <button
                className="btn-pill-outline btn-tactile"
                onClick={() => navigate("/livro/intro/vocabulario")}
                type="button"
              >
                <AppIcon name="book" size={18} />
                <span>Escolher outro grupo</span>
              </button>
              <div className="memory-completion__game-row">
                <button
                  className="btn-soft btn-tactile"
                  onClick={() =>
                    navigate(`/livro/intro/vocabulario/${vocabSet.id}/flashcards`)
                  }
                  type="button"
                >
                  <AppIcon name="sparkles" size={16} />
                  <span>Flashcards</span>
                </button>
                <button
                  className="btn-soft btn-tactile"
                  onClick={() =>
                    navigate(`/livro/intro/vocabulario/${vocabSet.id}/quiz`)
                  }
                  type="button"
                >
                  <AppIcon name="game" size={16} />
                  <span>Quiz Rápido</span>
                </button>
              </div>
            </div>
          </section>
        )}

        <div className="memory-grid">
          {cards.map((card, index) => {
            const isMatched = matchedIds.includes(card.pairId);
            const isOpen = openIndices.includes(index);
            const isRevealed = isMatched || isOpen;
            const isMismatching =
              isOpen && locked && feedbackFx?.kind === "mismatch";
            return (
              <button
                aria-label={
                  isRevealed
                    ? `${card.side === "en" ? card.item.en : card.item.pt}`
                    : `Virar carta ${index + 1}`
                }
                aria-pressed={isRevealed}
                className={`memory-tile${isRevealed ? " is-revealed" : ""}${
                  isMatched ? " is-matched tile-match-pop" : ""
                }${isMismatching ? " is-mismatching" : ""}`}
                disabled={isMatched || locked || openIndices.includes(index)}
                key={`${vocabSet.id}:${roundNumber}:${card.uid}`}
                onClick={() => handleCardClick(index)}
                type="button"
              >
                <span className="memory-tile__inner">
                  <span
                    className="memory-tile__face memory-tile__face--back"
                    aria-hidden={isRevealed}
                  >
                    <span
                      className="memory-tile__back-emblem"
                      aria-hidden="true"
                    >
                      <img
                        alt=""
                        className="pixel-ui-icon"
                        draggable={false}
                        height={24}
                        src="/ui/home/sparkle.png"
                        width={24}
                      />
                    </span>
                  </span>
                  <span
                    className="memory-tile__face memory-tile__face--front"
                    aria-hidden={!isRevealed}
                  >
                    {card.side === "en" ? (
                      <>
                        <BookVisual item={card.item} size={46} />
                        <strong className="memory-tile__text">
                          {card.item.en}
                        </strong>
                        <small className="memory-tile__lang">EN-US</small>
                      </>
                    ) : (
                      <>
                        <span className="memory-tile__lang">PT-BR</span>
                        <strong className="memory-tile__text">
                          {card.item.pt}
                        </strong>
                      </>
                    )}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </AppShell>
  );
}

import { accountAction, runAccountAction, accountContextForRender, getAccountStatus, reportPersistenceError, type AccountContext } from "../services/progress/accountSession";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import AppIcon from "../components/AppIcon";
import { AppShell } from "../components/AppShell";
import { BookVisual } from "../components/BookVisual";
import {
  AnimatedScoreValue,
  ConfettiBurst,
  getCelebrationTier,
} from "../components/ConfettiBurst";
import {
  getIntroVocabularySet,
  type BookVocabularyItem,
} from "../content/books/intro";
import { formatXpToast } from "../components/XpYieldBadge";
import { playSfx } from "../services/audio/sfx";
import {
  getActivityXpYield,
  recordGrammarAnswerEngagement,
  recordGrammarSessionEngagement,
} from "../services/progress/engagement";
import { useEngagement } from "../services/progress/useEngagement";
import { recordSrsReview } from "../services/progress/spacedRepetition";
import "../styles/activities.css";

const MAX_QUESTIONS = 8;
const QUESTION_TIME_MS = 5000;
const FEEDBACK_DELAY_MS = 1000;
const TIMER_TICK_MS = 50;

interface QuizQuestion {
  item: BookVocabularyItem;
  options: string[];
}

type QuizFeedback =
  | {
      kind: "wrong";
      itemId: string;
      selectedOption: string;
    }
  | {
      kind: "timeout";
      itemId: string;
      selectedOption: null;
    };

function shuffleArray<T>(list: readonly T[]): T[] {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function buildQuizQuestions(items: readonly BookVocabularyItem[]): QuizQuestion[] {
  const selected = shuffleArray(items).slice(0, Math.min(MAX_QUESTIONS, items.length));
  return selected.map((item) => {
    const distractors = shuffleArray(
      items
        .filter((candidate) => candidate.id !== item.id && candidate.en !== item.en)
        .map((candidate) => candidate.en),
    )
      .filter((en, idx, arr) => arr.indexOf(en) === idx)
      .slice(0, 3);
    const options = shuffleArray([item.en, ...distractors]);
    return { item, options };
  });
}

export default function BookVocabularyQuizPage() {
  const accountContext = accountContextForRender();
  const navigate = useNavigate();
  const { setId } = useParams();
  const vocabSet = getIntroVocabularySet(setId);
  const { snapshot } = useEngagement();
  const activityKey = `vocab:${setId ?? "unknown"}:quiz`;
  const xpYield = getActivityXpYield(snapshot, activityKey);

  const [roundSeed, setRoundSeed] = useState(0);
  const questions = useMemo(
    () => (vocabSet ? buildQuizQuestions(vocabSet.items) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [vocabSet, roundSeed],
  );

  const [syncedSetId, setSyncedSetId] = useState(setId);
  const [index, setIndex] = useState(0);
  const [feedback, setFeedback] = useState<QuizFeedback | null>(null);
  const [remainingMs, setRemainingMs] = useState(QUESTION_TIME_MS);
  const [correctCount, setCorrectCount] = useState(0);
  const [streak, setStreak] = useState(0);
  const [bestStreak, setBestStreak] = useState(0);
  const [finished, setFinished] = useState(false);
  const [xpFloat, setXpFloat] = useState<{ key: number; label: string } | null>(null);

  const sessionIdRef = useRef(crypto.randomUUID());
  const engagementQueueRef = useRef<Promise<void>>(Promise.resolve());
  const completedRef = useRef(false);
  const answeredRef = useRef(false);
  const correctCountRef = useRef(0);
  const streakRef = useRef(0);
  const bestStreakRef = useRef(0);
  const xpFloatSeqRef = useRef(0);
  const prevSetIdRef = useRef(setId);

  const countdownIntervalRef = useRef<number | null>(null);
  const questionTimeoutRef = useRef<number | null>(null);
  const advanceTimeoutRef = useRef<number | null>(null);

  const clearQuestionTimers = useCallback(() => {
    if (countdownIntervalRef.current !== null) {
      window.clearInterval(countdownIntervalRef.current);
      countdownIntervalRef.current = null;
    }
    if (questionTimeoutRef.current !== null) {
      window.clearTimeout(questionTimeoutRef.current);
      questionTimeoutRef.current = null;
    }
  }, []);

  const clearAllTimers = useCallback(() => {
    clearQuestionTimers();
    if (advanceTimeoutRef.current !== null) {
      window.clearTimeout(advanceTimeoutRef.current);
      advanceTimeoutRef.current = null;
    }
  }, [clearQuestionTimers]);

  const persistCompletion = useCallback((totalQuestions: number, finalCorrectCount: number, finalBestStreak: number, admitted: AccountContext) => {
    if (!completedRef.current && totalQuestions > 0) {
      completedRef.current = true;
      const percentage = Math.round((finalCorrectCount / totalQuestions) * 100);
      const sid = sessionIdRef.current;
      engagementQueueRef.current = engagementQueueRef.current.then(() =>
        accountAction(admitted, () => recordGrammarSessionEngagement(sid, percentage, finalBestStreak, new Date(), {
          kind: "game", topicId: setId, mode: "quiz", activityKey,
        }))).then(() => undefined).catch(reportPersistenceError);
    }
    return engagementQueueRef.current;
  }, [setId, activityKey]);
  const finishSession = useCallback(() => {
    clearAllTimers(); setFeedback(null); setFinished(true); playSfx("complete");
  }, [clearAllTimers]);

  const advanceFromQuestion = useCallback(
    (
      questionIndex: number,
      totalQuestions: number,
    ) => {
      if (questionIndex >= totalQuestions - 1) {
        finishSession();
        return;
      }
      setFeedback(null);
      setRemainingMs(QUESTION_TIME_MS);
      setIndex(questionIndex + 1);
    },
    [finishSession],
  );

  const resetRoundState = useCallback(() => {
    clearAllTimers();
    sessionIdRef.current = crypto.randomUUID();
    engagementQueueRef.current = Promise.resolve();
    completedRef.current = false;
    answeredRef.current = false;
    correctCountRef.current = 0;
    streakRef.current = 0;
    bestStreakRef.current = 0;
    setIndex(0);
    setFeedback(null);
    setRemainingMs(QUESTION_TIME_MS);
    setCorrectCount(0);
    setStreak(0);
    setBestStreak(0);
    setFinished(false);
    setXpFloat(null);
  }, [clearAllTimers]);

  useEffect(() => {
    if (prevSetIdRef.current === setId) return;
    prevSetIdRef.current = setId;
    setSyncedSetId(setId);
    resetRoundState();
  }, [setId, resetRoundState]);

  useEffect(() => {
    return () => {
      clearAllTimers();
    };
  }, [clearAllTimers]);

  const isSetSynced = syncedSetId === setId;
  const effectiveIndex = isSetSynced ? index : 0;
  const effectiveFinished = isSetSynced ? finished : false;
  const effectiveRemainingMs = isSetSynced ? remainingMs : QUESTION_TIME_MS;
  const effectiveStreak = isSetSynced ? streak : 0;
  const effectiveCorrectCount = isSetSynced ? correctCount : 0;
  const effectiveBestStreak = isSetSynced ? bestStreak : 0;
  const effectiveXpFloat = isSetSynced ? xpFloat : null;

  const total = questions.length;
  const current = questions[effectiveIndex];
  const activeFeedback =
    isSetSynced && feedback && current && feedback.itemId === current.item.id
      ? feedback
      : null;

  useEffect(() => {
    if (!vocabSet || !isSetSynced || effectiveFinished || !current) {
      clearQuestionTimers();
      return;
    }

    clearQuestionTimers();
    answeredRef.current = false;
    setRemainingMs(QUESTION_TIME_MS);

    const questionSessionId = sessionIdRef.current;
    const questionIndex = effectiveIndex;
    const questionItem = current.item;
    const deadline = Date.now() + QUESTION_TIME_MS;

    const triggerTimeout = () => {
      if (answeredRef.current || sessionIdRef.current !== questionSessionId) {
        return;
      }
      if (getAccountStatus().phase !== "ready") return;
      return runAccountAction(accountContext, (accountContext) => {
      answeredRef.current = true;
      clearQuestionTimers();
      setRemainingMs(0);

      const nextCorrectCount = correctCountRef.current;
      const nextBestStreak = bestStreakRef.current;
      streakRef.current = 0;
      setStreak(0);
      setXpFloat(null);
      playSfx("wrong");
      setFeedback({
        kind: "timeout",
        itemId: questionItem.id,
        selectedOption: null,
      });

      const eventId = `book-vocab-quiz:${questionSessionId}:${questionItem.id}`;
      engagementQueueRef.current = engagementQueueRef.current
        .then(() =>
          accountAction(accountContext, () => recordGrammarAnswerEngagement(eventId, false, new Date(), activityKey)),
        )
        .then(() => undefined)
        .catch(reportPersistenceError);

      if (vocabSet) {
        const srsWrite = accountAction(accountContext, () => recordSrsReview({
          itemId: questionItem.id,
          kind: "vocabulary",
          topicOrSetId: vocabSet.id,
          correct: false,
        })).catch(reportPersistenceError);
        engagementQueueRef.current = Promise.all([engagementQueueRef.current, srsWrite]).then(() => undefined);
      }

      if (advanceTimeoutRef.current !== null) {
        window.clearTimeout(advanceTimeoutRef.current);
      }
      advanceTimeoutRef.current = window.setTimeout(() => {
        advanceTimeoutRef.current = null;
        if (sessionIdRef.current !== questionSessionId) return;
        advanceFromQuestion(questionIndex, total);
      }, FEEDBACK_DELAY_MS);
      if (questionIndex >= total - 1) persistCompletion(total, nextCorrectCount, nextBestStreak, accountContext);
      return engagementQueueRef.current;
      });
    };

    countdownIntervalRef.current = window.setInterval(() => {
      const left = Math.max(0, deadline - Date.now());
      setRemainingMs(left);
      if (left <= 0) {
        triggerTimeout();
      }
    }, TIMER_TICK_MS);

    questionTimeoutRef.current = window.setTimeout(() => {
      triggerTimeout();
    }, QUESTION_TIME_MS);

    return () => {
      clearQuestionTimers();
    };
  }, [
    vocabSet,
    setId,
    isSetSynced,
    roundSeed,
    effectiveIndex,
    effectiveFinished,
    current,
    total,
    clearQuestionTimers,
    advanceFromQuestion,
    persistCompletion,
    accountContext,
  ]);

  if (!vocabSet || total === 0) {
    return (
      <AppShell className="quiz-session-page" hideNavigation>
        <div className="quiz-body">
          <section className="empty-state">
            <h2 className="empty-state__title">Conjunto não encontrado</h2>
            <p className="empty-state__body">
              Volte para o catálogo de vocabulário e selecione outro conjunto.
            </p>
            <button
              className="btn-3d-primary"
              onClick={() => navigate("/livro/intro/vocabulario")}
              type="button"
            >
              Voltar para Vocabulário
            </button>
          </section>
        </div>
      </AppShell>
    );
  }

  const isLocked = activeFeedback !== null;
  const progressPercent = effectiveFinished
    ? 100
    : Math.round(((effectiveIndex + (isLocked ? 1 : 0)) / total) * 100);
  const timerPercent = Math.max(
    0,
    Math.min(100, (effectiveRemainingMs / QUESTION_TIME_MS) * 100),
  );
  const timerLabel = `${(effectiveRemainingMs / 1000).toFixed(1)}s`;
  const isUrgent = !isLocked && effectiveRemainingMs <= 1000;
  const hasVisualAsset = Boolean(current?.item.clipartUrl || current?.item.imageUrl);
  const accuracy = Math.round((effectiveCorrectCount / total) * 100);
  const celebrationTier = getCelebrationTier(accuracy);

  function handleSelect(option: string) {
    return runAccountAction(accountContext, (accountContext) => {
      if (answeredRef.current || !isSetSynced || effectiveFinished || !current) return;

      answeredRef.current = true;
      clearQuestionTimers();

      const questionSessionId = sessionIdRef.current;
      const questionIndex = effectiveIndex;
      const questionItem = current.item;
      const right = option === questionItem.en;

      const nextCorrectCount = right
        ? correctCountRef.current + 1
        : correctCountRef.current;
      const nextStreak = right ? streakRef.current + 1 : 0;
      const nextBestStreak = Math.max(bestStreakRef.current, nextStreak);

      correctCountRef.current = nextCorrectCount;
      streakRef.current = nextStreak;
      bestStreakRef.current = nextBestStreak;

      setCorrectCount(nextCorrectCount);
      setStreak(nextStreak);
      setBestStreak(nextBestStreak);

      const eventId = `book-vocab-quiz:${questionSessionId}:${questionItem.id}`;
      engagementQueueRef.current = engagementQueueRef.current
        .then(() =>
          accountAction(accountContext, () => recordGrammarAnswerEngagement(eventId, right, new Date(), activityKey)),
        )
        .then(() => undefined)
        .catch(reportPersistenceError);

      if (vocabSet) {
        const srsWrite = accountAction(accountContext, () => recordSrsReview({
          itemId: questionItem.id,
          kind: "vocabulary",
          topicOrSetId: vocabSet.id,
          correct: right,
        })).catch(reportPersistenceError);
        engagementQueueRef.current = Promise.all([engagementQueueRef.current, srsWrite]).then(() => undefined);
      }

      if (right) {
        if (questionIndex < total - 1) {
          playSfx("correct");
        }
        xpFloatSeqRef.current += 1;
        setXpFloat({
          key: xpFloatSeqRef.current,
          label: formatXpToast(10, xpYield.multiplier),
        });
        if (questionIndex >= total - 1) persistCompletion(total, nextCorrectCount, nextBestStreak, accountContext);
        advanceFromQuestion(questionIndex, total);
        return engagementQueueRef.current;
      }

      playSfx("wrong");
      setXpFloat(null);
      setFeedback({
        kind: "wrong",
        itemId: questionItem.id,
        selectedOption: option,
      });

      if (advanceTimeoutRef.current !== null) {
        window.clearTimeout(advanceTimeoutRef.current);
      }
      advanceTimeoutRef.current = window.setTimeout(() => {
        advanceTimeoutRef.current = null;
        if (sessionIdRef.current !== questionSessionId) return;
        advanceFromQuestion(questionIndex, total);
      }, FEEDBACK_DELAY_MS);
      if (questionIndex >= total - 1) persistCompletion(total, nextCorrectCount, nextBestStreak, accountContext);
      return engagementQueueRef.current;
    });
  }

  function handleRestart() {
    resetRoundState();
    setRoundSeed((prev) => prev + 1);
  }

  return (
    <AppShell className="quiz-session-page" hideNavigation>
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
          aria-label="Progresso do quiz"
          aria-valuemax={total}
          aria-valuemin={1}
          aria-valuenow={Math.min(effectiveIndex + 1, total)}
          className="fc-topbar__progress"
          role="progressbar"
        >
          <span
            className="fc-topbar__fill progress-shimmer"
            style={{ width: `${progressPercent}%` }}
          />
        </div>

        <span className="fc-counter-pill">
          {effectiveFinished ? `${total}/${total}` : `${effectiveIndex + 1}/${total}`}
        </span>
      </header>

      <div className="quiz-body">
        {effectiveFinished ? (
          <section className="activity-completion" role="status">
            <ConfettiBurst tier={celebrationTier} />
            <span
              className="activity-completion__icon completion-hero-bounce"
              aria-hidden="true"
            >
              <AppIcon name="trophy" size={30} />
            </span>
            <span className="activity-completion__kicker">Quiz concluído</span>
            <h2>{vocabSet.title}</h2>
            <p>
              Você acertou{" "}
              <strong>
                <AnimatedScoreValue value={effectiveCorrectCount} />
              </strong>{" "}
              de <strong>{total}</strong> (
              <AnimatedScoreValue value={accuracy} suffix="%" />).
            </p>
            {celebrationTier === "none" && (
              <p className="activity-completion__encourage">
                Continue praticando — cada rodada fixa mais palavras!
              </p>
            )}
            {effectiveBestStreak >= 2 && (
              <span className="combo-pill">
                Melhor sequência: {effectiveBestStreak} seguidas!
              </span>
            )}
            <div className="activity-completion__actions">
              <button
                className="btn-3d-primary btn-tactile"
                onClick={handleRestart}
                type="button"
              >
                <AppIcon name="refresh" size={18} />
                <span>Jogar novamente</span>
              </button>
              <button
                className="btn-pill-outline btn-tactile"
                onClick={() =>
                  navigate(`/livro/intro/vocabulario/${vocabSet.id}/flashcards`)
                }
                type="button"
              >
                Flashcards
              </button>
              <button
                className="btn-pill-outline btn-tactile"
                onClick={() =>
                  navigate(`/livro/intro/vocabulario/${vocabSet.id}/memoria`)
                }
                type="button"
              >
                Jogo da Memória
              </button>
              <button
                className="btn-soft btn-tactile"
                onClick={() => navigate("/livro/intro/vocabulario")}
                type="button"
              >
                Voltar ao vocabulário
              </button>
            </div>
          </section>
        ) : (
          current && (
            <section className="quiz-card">
              <div className="quiz-card__top">
                <span className="pill-tag pill-tag--blue">Quiz Rápido</span>
                <div className="quiz-card__meta">
                  {effectiveStreak >= 2 && (
                    <span
                      aria-label={`Sequência de ${effectiveStreak} acertos`}
                      aria-live="polite"
                      className="combo-pill combo-pop"
                      key={effectiveStreak}
                    >
                      {effectiveStreak}x
                    </span>
                  )}
                  <span
                    aria-label={`Tempo restante: ${timerLabel}`}
                    className={`quiz-timer-pill${isUrgent ? " is-urgent" : ""}${
                      isLocked ? " is-paused" : ""
                    }`}
                  >
                    <AppIcon name="clock" size={14} strokeWidth={2} />
                    <span>{timerLabel}</span>
                  </span>
                </div>
              </div>

              <div
                aria-label="Tempo restante"
                aria-valuemax={QUESTION_TIME_MS}
                aria-valuemin={0}
                aria-valuenow={effectiveRemainingMs}
                className="quiz-timer-bar"
                role="progressbar"
              >
                <span
                  className={`quiz-timer-bar__fill${isUrgent ? " is-urgent" : ""}`}
                  key={`${setId}-${roundSeed}-${effectiveIndex}`}
                  style={{ width: `${timerPercent}%` }}
                />
              </div>

              {effectiveXpFloat && !isLocked && (
                <span
                  aria-hidden="true"
                  className="fc-xp-float quiz-xp-float"
                  key={effectiveXpFloat.key}
                >
                  {effectiveXpFloat.label}
                </span>
              )}

              <div className="quiz-visual-wrap">
                {hasVisualAsset ? (
                  <BookVisual decorative item={current.item} size={120} />
                ) : (
                  <span
                    aria-hidden="true"
                    className="quiz-emoji-fallback"
                  >
                    {current.item.emoji}
                  </span>
                )}
              </div>

              <div
                aria-label="Opções em inglês"
                className="quiz-options"
                role="group"
              >
                {current.options.map((option) => {
                  const isOptionCorrect =
                    isLocked && option === current.item.en;
                  const isOptionWrong =
                    activeFeedback?.kind === "wrong" &&
                    option === activeFeedback.selectedOption &&
                    option !== current.item.en;
                  const stateClass = isOptionCorrect
                    ? "correct"
                    : isOptionWrong
                      ? "wrong option-wrong-shake"
                      : isLocked
                        ? "dimmed"
                        : "";
                  return (
                    <button
                      className={
                        stateClass
                          ? `quiz-option btn-tactile ${stateClass}`
                          : "quiz-option btn-tactile"
                      }
                      disabled={isLocked}
                      key={option}
                      onClick={() => handleSelect(option)}
                      type="button"
                    >
                      <span>{option}</span>
                      {isOptionCorrect && <AppIcon name="check" size={18} />}
                      {isOptionWrong && <AppIcon name="close" size={18} />}
                    </button>
                  );
                })}
              </div>

              <div
                aria-live="assertive"
                className="quiz-feedback-slot"
                role="status"
              >
                {activeFeedback && (
                  <div className="status-banner status-banner--error quiz-feedback-reveal">
                    <AppIcon
                      name={activeFeedback.kind === "timeout" ? "clock" : "close"}
                      size={18}
                    />
                    <span>
                      {activeFeedback.kind === "timeout"
                        ? `Tempo esgotado! ${current.item.en} = ${current.item.pt}`
                        : `${current.item.en} = ${current.item.pt}`}
                    </span>
                  </div>
                )}
              </div>
            </section>
          )
        )}
      </div>
    </AppShell>
  );
}

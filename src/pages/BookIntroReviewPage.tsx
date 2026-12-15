import { accountAction, runAccountAction, accountContextForRender, reportPersistenceError } from "../services/progress/accountSession";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import AppIcon from "../components/AppIcon";
import { AppShell, PageHeader } from "../components/AppShell";
import { BookVisual } from "../components/BookVisual";
import {
  AnimatedScoreValue,
  ConfettiBurst,
  getCelebrationTier,
} from "../components/ConfettiBurst";
import {
  LIVRO_INTRO,
  type BookFillInGapItem,
  type BookMultipleChoiceItem,
  type BookVocabularyItem,
  type BookWordScrambleItem,
} from "../content/books/intro";
import {
  subscribeAuthStatus,
  type AuthStatus,
} from "../services/firebase/auth";
import { formatXpToast } from "../components/XpYieldBadge";
import { playSfx } from "../services/audio/sfx";
import {
  getActivityXpYield,
  recordGrammarAnswerEngagement,
  recordGrammarSessionEngagement,
} from "../services/progress/engagement";
import { useEngagement } from "../services/progress/useEngagement";
import {
  getDueSrsItems,
  readAllSrsItems,
  recordSrsReview,
  type SrsItemRecord,
} from "../services/progress/spacedRepetition";
import { useSpacedRepetition } from "../services/progress/useSpacedRepetition";
import { orderQuestionOptions } from "../services/sessions/selectPracticeQuestions";
import "../styles/activities.css";

const MAX_REVIEW_BATCH = 15;

interface IndexedToken {
  idx: number;
  word: string;
}

type ReviewEntry =
  | {
      kind: "fill_in_gaps";
      srs: SrsItemRecord;
      topicId: string;
      topicTitle: string;
      item: BookFillInGapItem;
    }
  | {
      kind: "multiple_choice";
      srs: SrsItemRecord;
      topicId: string;
      topicTitle: string;
      item: BookMultipleChoiceItem;
    }
  | {
      kind: "word_scramble";
      srs: SrsItemRecord;
      topicId: string;
      topicTitle: string;
      item: BookWordScrambleItem;
    }
  | {
      kind: "vocabulary";
      srs: SrsItemRecord;
      setId: string;
      setTitle: string;
      item: BookVocabularyItem;
      options: string[];
    };

function deterministicShuffleTokens(
  words: readonly string[],
  seedKey: string,
): IndexedToken[] {
  const base: IndexedToken[] = words.map((word, idx) => ({ idx, word }));
  if (words.length <= 1 || new Set(words).size <= 1) {
    return base;
  }

  let hash = 2166136261;
  for (let i = 0; i < seedKey.length; i += 1) {
    hash = Math.imul(hash ^ seedKey.charCodeAt(i), 16777619);
  }
  let state = hash >>> 0;
  const nextRand = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  const countFixed = (arr: readonly IndexedToken[]) =>
    arr.filter((t, i) => t.word === words[i]).length;
  const isIdentical = (arr: readonly IndexedToken[]) =>
    arr.every((t, i) => t.word === words[i]);

  const shuffleOnce = (): IndexedToken[] => {
    const arr: IndexedToken[] = words.map((word, idx) => ({ idx, word }));
    for (let i = arr.length - 1; i > 0; i -= 1) {
      const j = Math.floor(nextRand() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  };

  let best: IndexedToken[] | null = null;
  let bestFixed = Number.POSITIVE_INFINITY;

  const consider = (candidate: IndexedToken[]) => {
    if (isIdentical(candidate)) return false;
    const fixed = countFixed(candidate);
    if (best === null || fixed < bestFixed) {
      best = candidate;
      bestFixed = fixed;
    }
    return words.length < 4 || fixed <= 1;
  };

  for (let attempt = 0; attempt < 32; attempt += 1) {
    if (consider(shuffleOnce())) {
      break;
    }
  }

  if (best === null || (words.length >= 4 && bestFixed > 1)) {
    const reversedBase = [...base].reverse();
    for (let shift = 1; shift < words.length; shift += 1) {
      const rotated = [...base.slice(shift), ...base.slice(0, shift)];
      if (consider(rotated) && bestFixed === 0) break;
      const revRotated = [
        ...reversedBase.slice(shift),
        ...reversedBase.slice(0, shift),
      ];
      if (consider(revRotated) && bestFixed === 0) break;
    }
  }

  return best ?? [...base.slice(1), base[0]];
}

function buildVocabDistractors(
  target: BookVocabularyItem,
  setItems: readonly BookVocabularyItem[],
  seedKey: string,
): string[] {
  const pool = setItems
    .filter((candidate) => candidate.id !== target.id && candidate.en !== target.en)
    .map((candidate) => candidate.en);
  const uniquePool = Array.from(new Set(pool));
  const orderedDistractors = orderQuestionOptions(uniquePool, `${seedKey}:dist`).slice(0, 3);
  return orderQuestionOptions([target.en, ...orderedDistractors], `${seedKey}:opts`);
}

function resolveReviewQueue(
  dueItems: readonly SrsItemRecord[],
  seedKey: string,
): ReviewEntry[] {
  const grammarIndex = new Map<
    string,
    | { kind: "fill_in_gaps"; topicId: string; topicTitle: string; item: BookFillInGapItem }
    | { kind: "multiple_choice"; topicId: string; topicTitle: string; item: BookMultipleChoiceItem }
    | { kind: "word_scramble"; topicId: string; topicTitle: string; item: BookWordScrambleItem }
  >();

  for (const topic of LIVRO_INTRO.grammarTopics) {
    for (const item of topic.fill_in_gaps) {
      grammarIndex.set(item.id, {
        kind: "fill_in_gaps",
        topicId: topic.id,
        topicTitle: topic.title,
        item,
      });
    }
    for (const item of topic.multiple_choice) {
      grammarIndex.set(item.id, {
        kind: "multiple_choice",
        topicId: topic.id,
        topicTitle: topic.title,
        item,
      });
    }
    for (const item of topic.word_scramble) {
      grammarIndex.set(item.id, {
        kind: "word_scramble",
        topicId: topic.id,
        topicTitle: topic.title,
        item,
      });
    }
  }

  const vocabIndex = new Map<
    string,
    { setId: string; setTitle: string; item: BookVocabularyItem; setItems: readonly BookVocabularyItem[] }
  >();
  for (const set of LIVRO_INTRO.vocabularySets) {
    for (const item of set.items) {
      vocabIndex.set(item.id, {
        setId: set.id,
        setTitle: set.title,
        item,
        setItems: set.items,
      });
    }
  }

  const resolved: ReviewEntry[] = [];
  for (const srs of dueItems) {
    if (resolved.length >= MAX_REVIEW_BATCH) break;
    if (srs.kind === "grammar") {
      const match = grammarIndex.get(srs.itemId);
      if (!match) continue;
      if (match.kind === "fill_in_gaps") {
        resolved.push({
          kind: "fill_in_gaps",
          srs,
          topicId: match.topicId,
          topicTitle: match.topicTitle,
          item: match.item,
        });
      } else if (match.kind === "multiple_choice") {
        resolved.push({
          kind: "multiple_choice",
          srs,
          topicId: match.topicId,
          topicTitle: match.topicTitle,
          item: match.item,
        });
      } else {
        resolved.push({
          kind: "word_scramble",
          srs,
          topicId: match.topicId,
          topicTitle: match.topicTitle,
          item: match.item,
        });
      }
    } else {
      const match = vocabIndex.get(srs.itemId);
      if (!match) continue;
      resolved.push({
        kind: "vocabulary",
        srs,
        setId: match.setId,
        setTitle: match.setTitle,
        item: match.item,
        options: buildVocabDistractors(
          match.item,
          match.setItems,
          `${seedKey}:${match.item.id}`,
        ),
      });
    }
  }

  return resolved;
}

function formatNextDueLabel(allItems: readonly SrsItemRecord[]): string | null {
  const now = Date.now();
  const future = allItems
    .filter((item) => item.dueAt > now)
    .sort((a, b) => a.dueAt - b.dueAt);
  if (future.length === 0) return null;
  const diffMs = Math.max(0, future[0].dueAt - now);
  const hours = Math.ceil(diffMs / 3_600_000);
  if (hours < 24) {
    return hours <= 1 ? "em cerca de 1 hora" : `em ${hours} horas`;
  }
  const days = Math.ceil(diffMs / 86_400_000);
  return days === 1 ? "amanhã" : `em ${days} dias`;
}

export default function BookIntroReviewPage() {
  const accountContext = accountContextForRender();
  const navigate = useNavigate();
  const { snapshot } = useEngagement();
  const xpYield = getActivityXpYield(snapshot, "review:intro");
  const { dueCount: liveDueCount } = useSpacedRepetition();
  const [loading, setLoading] = useState(true);
  const [allTrackedCount, setAllTrackedCount] = useState(0);
  const [nextDueText, setNextDueText] = useState<string | null>(null);
  const [queue, setQueue] = useState<ReviewEntry[]>([]);
  const [sessionId, setSessionId] = useState(() => crypto.randomUUID());

  const [index, setIndex] = useState(0);
  const [submitted, setSubmitted] = useState(false);
  const [isCorrect, setIsCorrect] = useState(false);
  const [correctCount, setCorrectCount] = useState(0);
  const [streak, setStreak] = useState(0);
  const [bestStreak, setBestStreak] = useState(0);
  const [finished, setFinished] = useState(false);
  const [xpFloat, setXpFloat] = useState<{ id: number; text: string } | null>(null);

  const [selectedGapOption, setSelectedGapOption] = useState<string | null>(null);
  const [selectedMcIndex, setSelectedMcIndex] = useState<number | null>(null);
  const [selectedVocabOption, setSelectedVocabOption] = useState<string | null>(null);
  const [placedTokens, setPlacedTokens] = useState<IndexedToken[]>([]);

  const [authStatus, setAuthStatus] = useState<AuthStatus>({
    configured: false,
    ready: false,
    uid: null,
    isAnonymous: false,
    isAccountConnected: false,
  });

  const engagementWriteRef = useRef<Promise<void>>(Promise.resolve());
  const completedRef = useRef(false);

  async function loadFreshBatch() {
    setLoading(true);
    try {
      const allItems = await readAllSrsItems();
      const due = getDueSrsItems(allItems);
      const nextSid = crypto.randomUUID();
      const resolved = resolveReviewQueue(due, nextSid);

      setAllTrackedCount(allItems.length);
      setNextDueText(formatNextDueLabel(allItems));
      setQueue(resolved);
      setSessionId(nextSid);
      setIndex(0);
      setSubmitted(false);
      setIsCorrect(false);
      setCorrectCount(0);
      setStreak(0);
      setBestStreak(0);
      setFinished(false);
      setXpFloat(null);
      setSelectedGapOption(null);
      setSelectedMcIndex(null);
      setSelectedVocabOption(null);
      setPlacedTokens([]);
      completedRef.current = false;
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadFreshBatch();
  }, []);

  useEffect(() => subscribeAuthStatus(setAuthStatus), []);

  const current = queue[index];
  const total = queue.length;

  const orderedGapOptions = useMemo(() => {
    if (!current || current.kind !== "fill_in_gaps") return [];
    return orderQuestionOptions(
      current.item.options,
      `${sessionId}:${current.item.id}`,
    );
  }, [current, sessionId]);

  const orderedMcOptions = useMemo(() => {
    if (!current || current.kind !== "multiple_choice") return [];
    const orderedTexts = orderQuestionOptions(
      current.item.options,
      `${sessionId}:${current.item.id}`,
    );
    return orderedTexts.map((text) => ({
      text,
      optIdx: current.item.options.indexOf(text),
    }));
  }, [current, sessionId]);

  const scrambledBank = useMemo(() => {
    if (!current || current.kind !== "word_scramble") return [];
    return deterministicShuffleTokens(
      current.item.tokens,
      `${sessionId}:${current.item.id}`,
    );
  }, [current, sessionId]);

  const placedIds = new Set(placedTokens.map((t) => t.idx));

  function canSubmit(): boolean {
    if (!current || submitted) return false;
    if (current.kind === "fill_in_gaps") return selectedGapOption !== null;
    if (current.kind === "multiple_choice") return selectedMcIndex !== null;
    if (current.kind === "vocabulary") return selectedVocabOption !== null;
    return placedTokens.length === current.item.tokens.length;
  }

  function handleSubmit() {
    return runAccountAction(accountContext, (accountContext) => {
      if (!current || !canSubmit()) return;
      let right = false;
      if (current.kind === "fill_in_gaps") {
        right = selectedGapOption === current.item.answer;
      } else if (current.kind === "multiple_choice") {
        right = selectedMcIndex === current.item.correctIndex;
      } else if (current.kind === "vocabulary") {
        right = selectedVocabOption === current.item.en;
      } else {
        right = placedTokens.map((t) => t.word).join(" ") === current.item.target;
      }

      const nextStreak = right ? streak + 1 : 0;
      playSfx(right ? "correct" : "wrong");
      setIsCorrect(right);
      setSubmitted(true);
      if (right) {
        setCorrectCount((prev) => prev + 1);
      }
      setXpFloat({
        id: Date.now(),
        text: formatXpToast(right ? 10 : 2, xpYield.multiplier),
      });
      setStreak(nextStreak);
      setBestStreak((prev) => Math.max(prev, nextStreak));

      const itemId = current.srs.itemId;
      const eventId = `book-intro-review:${sessionId}:${itemId}`;
      engagementWriteRef.current = engagementWriteRef.current
        .then(() =>
          accountAction(accountContext, () => recordGrammarAnswerEngagement(
            eventId,
            right,
            new Date(),
            "review:intro",
          )),
        )
        .then(() => undefined)
        .catch(reportPersistenceError);

      const srsWrite = accountAction(accountContext, () => recordSrsReview({
        itemId,
        kind: current.srs.kind,
        topicOrSetId: current.srs.topicOrSetId,
        correct: right,
      })).catch(reportPersistenceError);
      return Promise.all([engagementWriteRef.current, srsWrite]);
    });
  }

  function handleNext() {
    return runAccountAction(accountContext, (accountContext) => {
      if (index >= total - 1) {
        setFinished(true);
        if (!completedRef.current) {
          completedRef.current = true;
          playSfx("complete");
          const percentage = total > 0 ? Math.round((correctCount / total) * 100) : 0;
          const finalBestStreak = bestStreak;
          const sid = sessionId;
          engagementWriteRef.current = engagementWriteRef.current
            .then(() =>
              accountAction(accountContext, () => recordGrammarSessionEngagement(
                sid,
                percentage,
                finalBestStreak,
                new Date(),
                { kind: "review", activityKey: "review:intro" },
              )),
            )
            .then(() => undefined)
            .catch(reportPersistenceError);
        }
        return engagementWriteRef.current;
      }
      setIndex((prev) => prev + 1);
      setSubmitted(false);
      setIsCorrect(false);
      setXpFloat(null);
      setSelectedGapOption(null);
      setSelectedMcIndex(null);
      setSelectedVocabOption(null);
      setPlacedTokens([]);
    });
  }

  const syncPill = authStatus.isAccountConnected ? (
    <span className="srs-sync-pill srs-sync-pill--cloud">
      Sincronizado na nuvem
    </span>
  ) : authStatus.configured ? (
    <button
      className="srs-sync-pill srs-sync-pill--local"
      onClick={() => navigate("/perfil")}
      type="button"
    >
      Salvo neste aparelho · Conectar Google
    </button>
  ) : (
    <span className="srs-sync-pill srs-sync-pill--local">
      Salvo localmente neste aparelho
    </span>
  );

  const progress = total > 0 ? Math.round(((index + 1) / total) * 100) : 0;

  return (
    <AppShell activeNav="study" className="standard-page">
      <div className="activity-page-container">
        <PageHeader
          action={syncPill}
          backTo="/livro/intro/gramatica"
          title="Revisão do dia"
        />

        {loading ? (
          <div className="surface-card srs-empty-card">
            <p>Carregando sua fila de revisão...</p>
          </div>
        ) : total === 0 ? (
          <div className="surface-card srs-empty-card" role="status">
            <span className="activity-completion__icon" aria-hidden="true">
              <AppIcon name="check" size={28} />
            </span>
            <h2>
              {allTrackedCount > 0
                ? "Tudo em dia por aqui!"
                : "Sua fila de revisão começa quando você pratica"}
            </h2>
            <p>
              {allTrackedCount > 0
                ? nextDueText
                  ? `Você já acompanhou ${allTrackedCount} itens. Próxima revisão programada ${nextDueText}.`
                  : `Você já acompanhou ${allTrackedCount} itens e não tem pendências agora.`
                : "Pratique qualquer tópico de Gramática ou conjunto de Vocabulário da trilha Iniciante (A1) para montar sua revisão inteligente."}
            </p>
            <div className="activity-completion__actions">
              <button
                className="btn-3d-primary btn-tactile"
                onClick={() => navigate("/livro/intro/gramatica")}
                type="button"
              >
                Praticar Gramática
              </button>
              <button
                className="btn-pill-outline btn-tactile"
                onClick={() => navigate("/livro/intro/vocabulario")}
                type="button"
              >
                Praticar Vocabulário
              </button>
            </div>
          </div>
        ) : finished ? (
          <div className="activity-completion" role="status">
            <ConfettiBurst
              tier={getCelebrationTier(
                total > 0 ? Math.round((correctCount / total) * 100) : 0,
              )}
            />
            <span
              className="activity-completion__icon completion-hero-bounce"
              aria-hidden="true"
            >
              <AppIcon name="check" size={30} />
            </span>
            <span className="activity-completion__kicker">Revisão concluída</span>
            <h3>Rodada de Revisão Espaçada</h3>
            <p>
              Você acertou{" "}
              <strong>
                <AnimatedScoreValue value={correctCount} />
              </strong>{" "}
              de <strong>{total}</strong> (
              <AnimatedScoreValue
                value={total > 0 ? Math.round((correctCount / total) * 100) : 0}
                suffix="%"
              />
              ).
            </p>
            {liveDueCount > 0 && (
              <p className="activity-completion__encourage">
                Ainda restam {liveDueCount}{" "}
                {liveDueCount === 1 ? "item pendente" : "itens pendentes"} para hoje.
              </p>
            )}
            <div className="activity-completion__actions">
              <button
                className="btn-3d-primary btn-tactile"
                onClick={() => void loadFreshBatch()}
                type="button"
              >
                {liveDueCount > 0
                  ? "Revisar próximos"
                  : "Verificar fila novamente"}
              </button>
              <button
                className="btn-pill-outline btn-tactile"
                onClick={() => navigate("/livro/intro/gramatica")}
                type="button"
              >
                Voltar para Estudar
              </button>
              <button
                className="btn-pill-outline btn-tactile"
                onClick={() => navigate("/")}
                type="button"
              >
                Voltar para Início
              </button>
            </div>
          </div>
        ) : current ? (
          <div className="grammar-runner">
            <div className="grammar-runner__meta">
              <span className="srs-item-origin">
                {current.kind === "vocabulary"
                  ? `Vocabulário · ${current.setTitle}`
                  : `Gramática · ${current.topicTitle}`}
                {!current.srs.lastResult && (
                  <span className="srs-lapse-tag">Reforço</span>
                )}
              </span>
              {streak >= 2 && (
                <span
                  className="combo-pill combo-pop"
                  key={streak}
                  aria-live="polite"
                >
                  {streak} seguidas!
                </span>
              )}
              <span>
                {index + 1} de {total}
              </span>
            </div>

            {xpFloat && (
              <span className="fc-xp-float" key={xpFloat.id} aria-hidden="true">
                {xpFloat.text}
              </span>
            )}

            <div
              aria-label={`Progresso da revisão: ${index + 1} de ${total}`}
              aria-valuemax={total}
              aria-valuemin={1}
              aria-valuenow={index + 1}
              className="progress-track"
              role="progressbar"
            >
              <div
                className="progress-fill progress-shimmer"
                style={{ width: `${progress}%` }}
              />
            </div>

            {current.kind === "fill_in_gaps" && (
              <>
                <h4 className="grammar-question-prompt">
                  {current.item.sentence.split("___").map((part, partIdx, parts) => (
                    <Fragment key={partIdx}>
                      {part}
                      {partIdx < parts.length - 1 && (
                        <span
                          className={`grammar-gap-blank${
                            submitted
                              ? isCorrect
                                ? " is-correct"
                                : " is-wrong"
                              : selectedGapOption
                                ? " is-filled"
                                : ""
                          }`}
                        >
                          {submitted
                            ? current.item.answer
                            : (selectedGapOption ?? "___")}
                        </span>
                      )}
                    </Fragment>
                  ))}
                </h4>
                <div className="grammar-options-list">
                  {orderedGapOptions.map((option) => {
                    const state = submitted
                      ? option === current.item.answer
                        ? "correct option-correct-pop"
                        : option === selectedGapOption
                          ? "wrong option-wrong-shake"
                          : "dimmed"
                      : selectedGapOption === option
                        ? "selected"
                        : "";
                    return (
                      <button
                        className={
                          state
                            ? `quiz-option btn-tactile ${state}`
                            : "quiz-option btn-tactile"
                        }
                        disabled={submitted}
                        key={option}
                        onClick={() => setSelectedGapOption(option)}
                        type="button"
                      >
                        {option}
                      </button>
                    );
                  })}
                </div>
              </>
            )}

            {current.kind === "multiple_choice" && (
              <>
                <h4 className="grammar-question-prompt">{current.item.prompt}</h4>
                <div className="grammar-options-list">
                  {orderedMcOptions.map(({ text: option, optIdx }) => {
                    const state = submitted
                      ? optIdx === current.item.correctIndex
                        ? "correct option-correct-pop"
                        : optIdx === selectedMcIndex
                          ? "wrong option-wrong-shake"
                          : "dimmed"
                      : selectedMcIndex === optIdx
                        ? "selected"
                        : "";
                    return (
                      <button
                        className={
                          state
                            ? `quiz-option btn-tactile ${state}`
                            : "quiz-option btn-tactile"
                        }
                        disabled={submitted}
                        key={optIdx}
                        onClick={() => setSelectedMcIndex(optIdx)}
                        type="button"
                      >
                        {option}
                      </button>
                    );
                  })}
                </div>
              </>
            )}

            {current.kind === "word_scramble" && (
              <>
                <p className="grammar-scramble-cue">
                  <strong>Dica (PT-BR):</strong> {current.item.ptCue}
                </p>
                <div
                  aria-label="Frase montada"
                  className="grammar-scramble-tray"
                >
                  {placedTokens.length === 0 ? (
                    <small className="grammar-scramble-placeholder">
                      Toque nas palavras abaixo na ordem correta...
                    </small>
                  ) : (
                    placedTokens.map((token) => (
                      <button
                        className="grammar-scramble-chip btn-tactile is-placed chip-pop"
                        disabled={submitted}
                        key={`placed-${token.idx}`}
                        onClick={() =>
                          setPlacedTokens((prev) =>
                            prev.filter((t) => t.idx !== token.idx),
                          )
                        }
                        type="button"
                      >
                        {token.word}
                      </button>
                    ))
                  )}
                </div>
                <div aria-label="Banco de palavras" className="grammar-scramble-bank">
                  {scrambledBank.map((token) => {
                    const used = placedIds.has(token.idx);
                    return (
                      <button
                        className={`grammar-scramble-chip btn-tactile${used ? " is-used" : ""}`}
                        disabled={submitted || used}
                        key={`bank-${token.idx}`}
                        onClick={() =>
                          setPlacedTokens((prev) => [...prev, token])
                        }
                        type="button"
                      >
                        {token.word}
                      </button>
                    );
                  })}
                </div>
                {!submitted && placedTokens.length > 0 && (
                  <button
                    className="grammar-clear-link"
                    onClick={() => setPlacedTokens([])}
                    type="button"
                  >
                    Limpar ordem
                  </button>
                )}
              </>
            )}

            {current.kind === "vocabulary" && (
              <>
                <div className="srs-vocab-prompt">
                  <BookVisual decorative item={current.item} size={112} />
                  <h4 className="grammar-question-prompt">
                    Qual palavra em inglês representa esta imagem?
                  </h4>
                </div>
                <div className="grammar-options-list">
                  {current.options.map((option) => {
                    const state = submitted
                      ? option === current.item.en
                        ? "correct option-correct-pop"
                        : option === selectedVocabOption
                          ? "wrong option-wrong-shake"
                          : "dimmed"
                      : selectedVocabOption === option
                        ? "selected"
                        : "";
                    return (
                      <button
                        className={
                          state
                            ? `quiz-option btn-tactile ${state}`
                            : "quiz-option btn-tactile"
                        }
                        disabled={submitted}
                        key={option}
                        onClick={() => setSelectedVocabOption(option)}
                        type="button"
                      >
                        {option}
                      </button>
                    );
                  })}
                </div>
              </>
            )}

            {submitted && (
              <div
                className={`status-banner ${
                  isCorrect ? "status-banner--success" : "status-banner--error"
                }`}
                role="status"
              >
                <div>
                  <strong>
                    {isCorrect
                      ? "Correto! Intervalo aumentado."
                      : "Quase! Volta para revisão."}
                  </strong>
                  <p>
                    {current.kind === "vocabulary"
                      ? `${current.item.en} = ${current.item.pt}`
                      : current.item.explanation}
                  </p>
                </div>
              </div>
            )}

            <div className="grammar-runner__actions">
              {!submitted ? (
                <button
                  className="btn-3d-primary btn-tactile"
                  disabled={!canSubmit()}
                  onClick={handleSubmit}
                  type="button"
                >
                  Confirmar resposta
                </button>
              ) : (
                <button
                  className="btn-3d-primary btn-tactile"
                  onClick={handleNext}
                  type="button"
                >
                  {index >= total - 1 ? "Ver resultado" : "Próximo item"}
                </button>
              )}
            </div>
          </div>
        ) : null}
      </div>
    </AppShell>
  );
}

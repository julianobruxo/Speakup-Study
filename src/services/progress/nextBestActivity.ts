import { LIVRO_INTRO, type BookGrammarTopic } from "../../content/books/intro";
import {
  getCollectionMasterySummary,
  type SrsItemRecord,
} from "./spacedRepetition";

export type NextBestReason =
  | "srs_due"
  | "reinforce"
  | "next_topic"
  | "vocab_fallback"
  | "review_fallback";

export interface NextBestActivity {
  reason: NextBestReason;
  badge: string;
  headline: string;
  subtitle: string;
  ctaLabel: string;
  ctaTo: string;
  topicOrSetId?: string;
}

export interface NextBestInput {
  srsItemsById: Readonly<Record<string, SrsItemRecord>>;
  dueItems: readonly SrsItemRecord[];
  nowMs?: number;
}

function grammarExerciseIds(topic: BookGrammarTopic): string[] {
  return [
    ...topic.fill_in_gaps.map((item) => item.id),
    ...topic.multiple_choice.map((item) => item.id),
    ...topic.word_scramble.map((item) => item.id),
  ];
}

/**
 * Pure deterministic Next Best Activity recommendation (zero network reads).
 * Priority:
 *   1. Due SRS reviews (`dueItems.length > 0`) -> /livro/intro/revisao
 *   2. Studied grammar topic needing reinforcement (`in_review`, lapsed first then lowest ratio)
 *   3. Next unstarted grammar topic in active track order
 *   4. First unstarted vocabulary set -> flashcards, else spaced review fallback
 */
export function computeNextBestActivity({
  srsItemsById,
  dueItems,
  nowMs = Date.now(),
}: NextBestInput): NextBestActivity {
  if (dueItems.length > 0) {
    const count = dueItems.length;
    return {
      reason: "srs_due",
      badge: "Revisão inteligente",
      headline: "Revisão do dia",
      subtitle: `${count} ${count === 1 ? "item vencido" : "itens vencidos"} para fixar hoje.`,
      ctaLabel: "Revisar agora",
      ctaTo: "/livro/intro/revisao",
    };
  }

  const grammarTopics = [...LIVRO_INTRO.grammarTopics].sort(
    (left, right) => left.order - right.order,
  );

  const inReviewTopics: {
    topic: BookGrammarTopic;
    lapsedCount: number;
    ratio: number;
  }[] = [];
  let firstUnstartedTopic: BookGrammarTopic | null = null;

  for (const topic of grammarTopics) {
    const summary = getCollectionMasterySummary(
      srsItemsById,
      grammarExerciseIds(topic),
      nowMs,
      { kind: "grammar" },
    );
    if (summary.status === "in_review") {
      inReviewTopics.push({
        topic,
        lapsedCount: summary.lapsedCount,
        ratio: summary.ratio,
      });
    } else if (summary.status === "not_started" && !firstUnstartedTopic) {
      firstUnstartedTopic = topic;
    }
  }

  if (inReviewTopics.length > 0) {
    inReviewTopics.sort((left, right) => {
      const leftHasLapsed = left.lapsedCount > 0 ? 1 : 0;
      const rightHasLapsed = right.lapsedCount > 0 ? 1 : 0;
      if (leftHasLapsed !== rightHasLapsed) {
        return rightHasLapsed - leftHasLapsed;
      }
      if (left.ratio !== right.ratio) {
        return left.ratio - right.ratio;
      }
      return left.topic.order - right.topic.order;
    });
    const best = inReviewTopics[0].topic;
    return {
      reason: "reinforce",
      badge: "Reforçar para dominar",
      headline: "Hora de reforçar",
      subtitle: `${best.title} · consolide em ${LIVRO_INTRO.title}.`,
      ctaLabel: "Continuar tópico",
      ctaTo: `/livro/intro/gramatica/${best.id}`,
      topicOrSetId: best.id,
    };
  }

  if (firstUnstartedTopic) {
    return {
      reason: "next_topic",
      badge: "Próximo tópico da trilha",
      headline: "Próximo passo",
      subtitle: `${firstUnstartedTopic.title} · ${LIVRO_INTRO.title}.`,
      ctaLabel: "Começar tópico",
      ctaTo: `/livro/intro/gramatica/${firstUnstartedTopic.id}`,
      topicOrSetId: firstUnstartedTopic.id,
    };
  }

  for (const vocabSet of LIVRO_INTRO.vocabularySets) {
    const summary = getCollectionMasterySummary(
      srsItemsById,
      vocabSet.items.map((item) => item.id),
      nowMs,
      { kind: "vocabulary" },
    );
    if (summary.status === "not_started") {
      return {
        reason: "vocab_fallback",
        badge: "Vocabulário em foco",
        headline: "Novo vocabulário",
        subtitle: `${vocabSet.title} · ${LIVRO_INTRO.title}.`,
        ctaLabel: "Abrir flashcards",
        ctaTo: `/livro/intro/vocabulario/${vocabSet.id}/flashcards`,
        topicOrSetId: vocabSet.id,
      };
    }
  }

  return {
    reason: "review_fallback",
    badge: "Trilha dominada",
    headline: "Revisão inteligente",
    subtitle: `Mantenha seu domínio em ${LIVRO_INTRO.title} sempre afiado.`,
    ctaLabel: "Ver revisão",
    ctaTo: "/livro/intro/revisao",
  };
}

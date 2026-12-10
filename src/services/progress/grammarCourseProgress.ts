import { accountContextForRender, accountStorageKey, assertAccount, captureAccount, trackAccountWork, type AccountContext } from "./accountSession";
import { COURSE_STORE, getProgressDatabase } from "./localProgress";
import { progressTransaction } from "./syncMetadata";
import type { GrammarCourseId } from "../../content/data/grammarCourses";

const STORAGE_KEY = "speakup-grammar-courses-v1";
export const GRAMMAR_COURSE_PROGRESS_EVENT = "grammar-course-progress";

export interface GrammarCourseProgressRecord {
  answerCount: number;
  correctCount: number;
  practicedQuestionIds: string[];
  completedLevels: Record<string, number>;
  reviewAttempts: number;
  bestReview: number;
}

export type GrammarCourseProgress = Partial<
  Record<GrammarCourseId, GrammarCourseProgressRecord>
>;

export function readGrammarCourseProgress(context = accountContextForRender()): GrammarCourseProgress {
  try {
    const parsed = JSON.parse(localStorage.getItem(accountStorageKey(STORAGE_KEY, context)) ?? "{}");
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export function recordCourseAnswer(
  courseId: GrammarCourseId,
  questionId: string,
  correct: boolean,
) {
  return mutateCourseProgress(progress => {
    const record = ensureRecord(progress, courseId);
    record.answerCount += 1;
    record.correctCount += correct ? 1 : 0;
    if (!record.practicedQuestionIds.includes(questionId)) {
      record.practicedQuestionIds.push(questionId);
    }
  });
}

export function recordCourseCompletion(
  courseId: GrammarCourseId,
  scope: `level-${number}` | "review",
  percentage: number,
) {
  return mutateCourseProgress(progress => {
    const record = ensureRecord(progress, courseId);
    if (scope === "review") {
      record.reviewAttempts += 1;
      record.bestReview = Math.max(record.bestReview, percentage);
    } else {
      record.completedLevels[scope] = Math.max(
        record.completedLevels[scope] ?? 0,
        percentage,
      );
    }
  });
}

export function summarizeGrammarCourseProgress(progress = readGrammarCourseProgress()) {
  const records = Object.values(progress).filter(
    (record): record is GrammarCourseProgressRecord => Boolean(record),
  );
  const answerCount = records.reduce((total, record) => total + record.answerCount, 0);
  const correctCount = records.reduce((total, record) => total + record.correctCount, 0);
  return {
    answerCount,
    correctCount,
    accuracy: answerCount ? Math.round((correctCount / answerCount) * 100) : null,
    uniqueQuestions: new Set(records.flatMap((record) => record.practicedQuestionIds)).size,
    completedLevels: records.reduce(
      (total, record) => total + Object.keys(record.completedLevels).length,
      0,
    ),
    reviewAttempts: records.reduce((total, record) => total + record.reviewAttempts, 0),
  };
}

function ensureRecord(
  progress: GrammarCourseProgress,
  courseId: GrammarCourseId,
): GrammarCourseProgressRecord {
  const existing = progress[courseId];
  if (existing) return existing;
  const created: GrammarCourseProgressRecord = {
    answerCount: 0,
    correctCount: 0,
    practicedQuestionIds: [],
    completedLevels: {},
    reviewAttempts: 0,
    bestReview: 0,
  };
  progress[courseId] = created;
  return created;
}

function saveCache(progress: GrammarCourseProgress, context: AccountContext) {
  assertAccount(context);
  try {
    localStorage.setItem(accountStorageKey(STORAGE_KEY, context), JSON.stringify(progress));
    window.dispatchEvent(new CustomEvent(GRAMMAR_COURSE_PROGRESS_EVENT));
  } catch {
    // IndexedDB remains authoritative if the synchronous display cache is unavailable.
  }
}
function requestValue<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
}
function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => { transaction.oncomplete = () => resolve(); transaction.onabort = transaction.onerror = () => reject(transaction.error); });
}
function mutateCourseProgress(mutation: (progress: GrammarCourseProgress) => void): Promise<void> {
  const context = captureAccount();
  const operation = (async () => {
    if (!navigator.locks) throw new Error("Este navegador não permite coordenar abas com segurança.");
    await navigator.locks.request(`speakup-account:${context.uid}`, async () => {
      const database = await getProgressDatabase(context);
      const transaction = progressTransaction(database, COURSE_STORE, "readwrite");
      const done = transactionDone(transaction);
      const existing = await requestValue<{ key: string; value: GrammarCourseProgress } | undefined>(transaction.objectStore(COURSE_STORE).get("courses"));
      const progress = existing?.value ?? readGrammarCourseProgress(context);
      mutation(progress);
      transaction.objectStore(COURSE_STORE).put({ key: "courses", value: progress });
      await done;
      saveCache(progress, context);
    });
  })();
  return trackAccountWork(operation, context);
}
export async function refreshGrammarCourseCache(context: AccountContext) {
  if (!navigator.locks) throw new Error("Este navegador não permite coordenar abas com segurança.");
  await navigator.locks.request(`speakup-account:${context.uid}`, async () => {
    const database = await getProgressDatabase(context);
    const transaction = database.transaction(COURSE_STORE, "readonly");
    const done = transactionDone(transaction);
    const existing = await requestValue<{ key: string; value: GrammarCourseProgress } | undefined>(transaction.objectStore(COURSE_STORE).get("courses"));
    await done;
    if (existing) saveCache(existing.value, context);
  });
}

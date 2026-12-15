import { assertAccount, captureAccount, onAccountInvalidated, type AccountContext } from "./accountSession";
import { progressTransaction, SYNC_STORE } from "./syncMetadata";
import type {
  AnswerProgressRecord,
  CompletedSessionProgress,
  ProgressSnapshot,
  ProgressSummary,
  QuestionProgress,
} from "./progress";

const databaseHandles = new Map<string, { promise: Promise<IDBDatabase>; database?: IDBDatabase; abandoned: boolean; reject?: (error: Error) => void }>();
onAccountInvalidated(() => {
  for (const handle of databaseHandles.values()) {
    handle.abandoned = true; handle.database?.close();
    handle.reject?.(new Error("A abertura pertence a uma sessão encerrada."));
  }
  databaseHandles.clear();
});
const DATABASE_VERSION = 6;
const QUESTION_STORE = "questions";
const SESSION_STORE = "sessions";
export const ENGAGEMENT_STORE = "engagement";
export const GAME_SESSION_STORE = "gameSessions";
export const SRS_STORE = "srsItems";
export const WALLET_STORE = "avatarWallet";
export const COURSE_STORE = "grammarCourses";

export const PROGRESS_UPDATED_EVENT = "practice-progress-updated";



function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Falha ao acessar o progresso local."));
  });
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () =>
      reject(transaction.error ?? new Error("Falha ao salvar o progresso local."));
    transaction.onabort = () =>
      reject(transaction.error ?? new Error("A gravação do progresso local foi interrompida."));
  });
}

export function getProgressDatabase(context: AccountContext = captureAccount()): Promise<IDBDatabase> {
  assertAccount(context);
  const cached = databaseHandles.get(context.uid);
  if (cached) return cached.promise.then(database => { assertAccount(context); return database; });
  const handle: { promise: Promise<IDBDatabase>; database?: IDBDatabase; abandoned: boolean; reject?: (error: Error) => void } = {
    promise: Promise.resolve(null as unknown as IDBDatabase), abandoned: false,
  };
  handle.promise = new Promise<IDBDatabase>((resolve, reject) => {
    handle.reject = reject;
    const request = indexedDB.open('practice-progress:uid:' + context.uid, DATABASE_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      for (const [name, keyPath] of [[QUESTION_STORE, "questionId"], [SESSION_STORE, "sessionId"],
        [ENGAGEMENT_STORE, "key"], [GAME_SESSION_STORE, "sessionId"], [SRS_STORE, "itemId"],
        [WALLET_STORE, "key"], [SYNC_STORE, "key"], [COURSE_STORE, "key"]]) {
        if (!database.objectStoreNames.contains(name)) database.createObjectStore(name, { keyPath });
      }
    };
    request.onsuccess = () => {
      const database = request.result;
      if (handle.abandoned || databaseHandles.get(context.uid) !== handle) {
        database.close(); reject(new Error("A abertura pertence a uma sess?o encerrada.")); return;
      }
      try { assertAccount(context); } catch (error) { database.close(); reject(error); return; }
      handle.database = database;
      database.onversionchange = () => {
        handle.abandoned = true; database.close();
        if (databaseHandles.get(context.uid) === handle) databaseHandles.delete(context.uid);
      };
      resolve(database);
    };
    const fail = (error: Error) => {
      handle.abandoned = true;
      if (databaseHandles.get(context.uid) === handle) databaseHandles.delete(context.uid);
      reject(error);
    };
    request.onerror = () => fail(request.error ?? new Error("N?o foi poss?vel abrir o progresso local."));
    request.onblocked = () => fail(new Error("O progresso local est? bloqueado por outra aba. Feche as outras abas e tente novamente."));
  });
  databaseHandles.set(context.uid, handle);
  return handle.promise;
}

async function openDatabase() { return getProgressDatabase(); }

function announceProgressUpdate() {
  window.dispatchEvent(new CustomEvent(PROGRESS_UPDATED_EVENT));
}

export async function recordQuestionAnswer(record: AnswerProgressRecord): Promise<void> {
  const database = await openDatabase();
  const transaction = progressTransaction(database, QUESTION_STORE, "readwrite");
  const store = transaction.objectStore(QUESTION_STORE);
  const existing = (await requestResult(
    store.get(record.questionId),
  )) as QuestionProgress | undefined;

  const next: QuestionProgress = {
    questionId: record.questionId,
    topicId: record.topicId,
    difficulty: record.difficulty,
    timesSeen: (existing?.timesSeen ?? 0) + 1,
    correctCount: (existing?.correctCount ?? 0) + (record.correct ? 1 : 0),
    wrongCount: (existing?.wrongCount ?? 0) + (record.correct ? 0 : 1),
    lastSeenAt: record.answeredAt,
    lastResult: record.correct,
  };

  store.put(next);
  await transactionDone(transaction);
  announceProgressUpdate();
}

export async function saveCompletedSession(
  session: CompletedSessionProgress,
): Promise<void> {
  const database = await openDatabase();
  const transaction = progressTransaction(database, SESSION_STORE, "readwrite");
  transaction.objectStore(SESSION_STORE).put(session);
  await transactionDone(transaction);
  announceProgressUpdate();
}

export interface GameSessionRecord {
  sessionId: string;
  gameId: string;
  contentDomain: "grammar" | "vocabulary";
  totalChallenges: number;
  correctCount: number;
  xpEarned: number;
  score: number;
  completedAt: string;
}

export async function saveGameSession(session: GameSessionRecord): Promise<void> {
  const database = await openDatabase();
  const transaction = progressTransaction(database, GAME_SESSION_STORE, "readwrite");
  transaction.objectStore(GAME_SESSION_STORE).put(session);
  await transactionDone(transaction);
  announceProgressUpdate();
}

export async function getGameSessions(): Promise<GameSessionRecord[]> {
  const database = await openDatabase();
  const transaction = progressTransaction(database, GAME_SESSION_STORE, "readonly");
  const result = (await requestResult(
    transaction.objectStore(GAME_SESSION_STORE).getAll(),
  )) as GameSessionRecord[];
  await transactionDone(transaction);
  return result;
}

export async function getProgressSnapshot(context = captureAccount()): Promise<ProgressSnapshot> {
  const database = await getProgressDatabase(context);
  const transaction = progressTransaction(database, [QUESTION_STORE, SESSION_STORE], "readonly");
  const questionsRequest = transaction.objectStore(QUESTION_STORE).getAll();
  const sessionsRequest = transaction.objectStore(SESSION_STORE).getAll();
  const [questions, sessions] = await Promise.all([
    requestResult(questionsRequest) as Promise<QuestionProgress[]>,
    requestResult(sessionsRequest) as Promise<CompletedSessionProgress[]>,
    transactionDone(transaction),
  ]);

  return { questions, sessions };
}

export function summarizeProgress(snapshot: ProgressSnapshot): ProgressSummary {
  const totalAnswers = snapshot.questions.reduce((sum, item) => sum + item.timesSeen, 0);
  const correctAnswers = snapshot.questions.reduce((sum, item) => sum + item.correctCount, 0);
  const completedSessions = snapshot.sessions.length;
  const lastSessionActivity = snapshot.sessions.reduce<string | null>(
    (latest, item) => (!latest || item.completedAt > latest ? item.completedAt : latest),
    null,
  );

  return {
    uniqueQuestions: snapshot.questions.length,
    totalQuestions: 130,
    totalAnswers,
    correctAnswers,
    accuracy: totalAnswers ? Math.round((correctAnswers / totalAnswers) * 100) : null,
    completedSessions,
    bestStreak: snapshot.sessions.reduce(
      (best, session) => Math.max(best, session.bestStreak),
      0,
    ),
    bestResult: completedSessions
      ? snapshot.sessions.reduce(
          (best, session) => Math.max(best, session.percentage),
          0,
        )
      : null,
    lastActivity: lastSessionActivity,
    reviewCount: snapshot.questions.filter((item) => !item.lastResult).length,
    easyPracticed: snapshot.questions.filter((item) => item.difficulty === "easy").length,
    mediumPracticed: snapshot.questions.filter((item) => item.difficulty === "medium").length,
    easyReviewCount: snapshot.questions.filter(
      (item) => item.difficulty === "easy" && !item.lastResult,
    ).length,
    mediumReviewCount: snapshot.questions.filter(
      (item) => item.difficulty === "medium" && !item.lastResult,
    ).length,
  };
}

export async function getProgressSummary(context = captureAccount()): Promise<ProgressSummary> {
  return summarizeProgress(await getProgressSnapshot(context));
}

export async function clearLocalProgress(): Promise<void> {
  const database = await openDatabase();
  const transaction = progressTransaction(database,
    [QUESTION_STORE, SESSION_STORE, GAME_SESSION_STORE],
    "readwrite",
  );
  transaction.objectStore(QUESTION_STORE).clear();
  transaction.objectStore(SESSION_STORE).clear();
  transaction.objectStore(GAME_SESSION_STORE).clear();
  await transactionDone(transaction);
  announceProgressUpdate();
}


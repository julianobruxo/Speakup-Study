import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { getAccountStatus, reportPersistenceError, subscribeAccountStatus, type AccountContext } from "../services/progress/accountSession";

export const CORRECT_TRANSITION_MS = 3000;

interface QuestionAdvanceOptions {
  account: AccountContext;
  sessionId: string;
  activityId: string;
  routeKey?: string;
  questionId: string;
  confirmed: boolean;
  correct: boolean;
  finished: boolean;
  paused?: boolean;
  onAdvance: (isCurrent: () => boolean) => void | Promise<unknown>;
}

/** Coordinates UI transitions only; admitted answer/session writes stay with the runner. */
export function useQuestionAdvance(options: QuestionAdvanceOptions) {
  const status = useSyncExternalStore(subscribeAccountStatus, getAccountStatus);
  const [visibility, setVisibility] = useState(() => ({ visible: !document.hidden, version: 0 }));
  const key = JSON.stringify([options.account.uid, options.account.generation, options.sessionId, options.activityId, options.questionId, options.routeKey]);
  const latest = useRef({ ...options, key });
  const mounted = useRef(false);
  const epoch = useRef(0);
  const claimed = useRef<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancel = useCallback(() => {
    epoch.current++;
    claimed.current = null;
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  }, []);

  useLayoutEffect(() => { latest.current = { ...options, key }; });
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; cancel(); };
  }, [cancel]);
  useLayoutEffect(() => {
    cancel();
    return cancel;
  }, [key, options.confirmed, options.finished, options.paused, status.phase, visibility.version, cancel]);

  useEffect(() => {
    const changed = () => {
      cancel();
      setVisibility(current => ({ visible: !document.hidden, version: current.version + 1 }));
    };
    document.addEventListener("visibilitychange", changed);
    return () => document.removeEventListener("visibilitychange", changed);
  }, [cancel]);

  const advance = useCallback(() => {
    const current = latest.current;
    const account = getAccountStatus();
    if (!mounted.current || !current.confirmed || current.finished || current.paused || document.hidden ||
        account.phase !== "ready" || account.context?.uid !== current.account.uid ||
        account.context.generation !== current.account.generation || claimed.current === current.key) return;
    cancel();
    claimed.current = current.key;
    const attempt = epoch.current;
    const isCurrent = () => {
      const active = latest.current;
      const session = getAccountStatus();
      return mounted.current && epoch.current === attempt && active.key === current.key &&
        active.confirmed && !active.finished && !active.paused && !document.hidden &&
        session.phase === "ready" && session.context?.uid === current.account.uid &&
        session.context.generation === current.account.generation;
    };
    const failed = (error: unknown) => {
      if (!mounted.current || epoch.current !== attempt) return;
      claimed.current = null;
      reportPersistenceError(error);
    };
    try { void Promise.resolve(current.onAdvance(isCurrent)).catch(failed); }
    catch (error) { failed(error); }
  }, [cancel]);

  useEffect(() => {
    if (!options.confirmed || !options.correct || options.finished || options.paused ||
        !visibility.visible || status.phase !== "ready") return;
    const attempt = epoch.current;
    timer.current = setTimeout(() => {
      if (epoch.current === attempt && latest.current.key === key) advance();
    }, CORRECT_TRANSITION_MS);
    return () => {
      if (timer.current !== null) clearTimeout(timer.current);
      timer.current = null;
    };
  }, [key, options.confirmed, options.correct, options.finished, options.paused, visibility, status.phase, advance]);

  return { advance, cancel, animationKey: `${key}:${visibility.version}` };
}

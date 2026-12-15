import { useCallback, useEffect, useRef, useState } from "react";
import { accountContextForRender, assertAccount, getAccountStatus } from "./accountSession";
import { getProgressSummary, PROGRESS_UPDATED_EVENT } from "./localProgress";
import type { ProgressSummary } from "./progress";

interface ProgressSummaryState {
  summary: ProgressSummary | null;
  loading: boolean;
  error: boolean;
  reload: () => Promise<void>;
}

export function useProgressSummary(): ProgressSummaryState {
  const context = accountContextForRender();
  const [summary, setSummary] = useState<ProgressSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const request = useRef(0);

  const reload = useCallback(async () => {
    const version = ++request.current;
    try {
      assertAccount(context);
      const next = await getProgressSummary(context);
      assertAccount(context);
      if (version !== request.current) return;
      setSummary(next);
      setError(false);
    } catch {
      if (version === request.current && getAccountStatus().context === context) {
        setError(true);
      }
    } finally {
      if (version === request.current && getAccountStatus().context === context) {
        setLoading(false);
      }
    }
  }, [context]);

  useEffect(() => {
    void reload();
    const handleUpdate = () => void reload();
    window.addEventListener(PROGRESS_UPDATED_EVENT, handleUpdate);
    window.addEventListener("focus", handleUpdate);

    return () => {
      request.current++;
      window.removeEventListener(PROGRESS_UPDATED_EVENT, handleUpdate);
      window.removeEventListener("focus", handleUpdate);
    };
  }, [reload]);

  return { summary, loading, error, reload };
}

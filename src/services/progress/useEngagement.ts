import { useCallback, useEffect, useState } from "react";
import { accountContextForRender, assertAccount, getAccountStatus } from "./accountSession";
import {
  ENGAGEMENT_UPDATED_EVENT,
  getEngagementSnapshot,
  type EngagementSnapshot,
} from "./engagement";

export function useEngagement() {
  const context = accountContextForRender();
  const [snapshot, setSnapshot] = useState<EngagementSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  const reload = useCallback(async () => {
    try {
      assertAccount(context);
      const next = await getEngagementSnapshot();
      assertAccount(context);
      setSnapshot(next);
      setError(false);
    } catch {
      if (getAccountStatus().context === context) setError(true);
    } finally {
      if (getAccountStatus().context === context) setLoading(false);
    }
  }, [context]);

  useEffect(() => {
    void reload();
    const handleUpdate = () => void reload();
    window.addEventListener(ENGAGEMENT_UPDATED_EVENT, handleUpdate);
    window.addEventListener("focus", handleUpdate);
    return () => {
      window.removeEventListener(ENGAGEMENT_UPDATED_EVENT, handleUpdate);
      window.removeEventListener("focus", handleUpdate);
    };
  }, [reload]);

  return { snapshot, loading, error, reload };
}


import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { accountContextForRender, assertAccount, getAccountStatus } from "./accountSession";
import {
  getDueSrsItems,
  readAllSrsMap,
  SRS_UPDATED_EVENT,
  type SrsItemRecord,
} from "./spacedRepetition";

export function useSpacedRepetition() {
  const context = accountContextForRender();
  const [itemsById, setItemsById] = useState<Record<string, SrsItemRecord>>({});
  const [loading, setLoading] = useState(true);
  const request = useRef(0);

  const reload = useCallback(async () => {
    const version = ++request.current;
    try {
      assertAccount(context);
      const map = await readAllSrsMap(context);
      assertAccount(context);
      if (version !== request.current) return;
      setItemsById(map);
    } catch {
      // Keep previous state if IndexedDB is temporarily unavailable or session changed.
    } finally {
      if (version === request.current && getAccountStatus().context === context) {
        setLoading(false);
      }
    }
  }, [context]);

  useEffect(() => {
    void reload();
    const handleUpdate = () => void reload();
    window.addEventListener(SRS_UPDATED_EVENT, handleUpdate);
    window.addEventListener("focus", handleUpdate);
    return () => {
      request.current++;
      window.removeEventListener(SRS_UPDATED_EVENT, handleUpdate);
      window.removeEventListener("focus", handleUpdate);
    };
  }, [reload]);

  const items = useMemo(() => Object.values(itemsById), [itemsById]);
  const dueItems = useMemo(() => getDueSrsItems(items), [items]);

  return {
    itemsById,
    items,
    dueItems,
    dueCount: dueItems.length,
    loading,
    reload,
  };
}

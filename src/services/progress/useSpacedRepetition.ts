import { useCallback, useEffect, useMemo, useState } from "react";
import {
  getDueSrsItems,
  readAllSrsMap,
  SRS_UPDATED_EVENT,
  type SrsItemRecord,
} from "./spacedRepetition";

export function useSpacedRepetition() {
  const [itemsById, setItemsById] = useState<Record<string, SrsItemRecord>>({});
  const [loading, setLoading] = useState(true);

  const reload = useCallback(async () => {
    try {
      const map = await readAllSrsMap();
      setItemsById(map);
    } catch {
      // Keep previous state if IndexedDB is temporarily unavailable.
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
    const handleUpdate = () => void reload();
    window.addEventListener(SRS_UPDATED_EVENT, handleUpdate);
    window.addEventListener("focus", handleUpdate);
    return () => {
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

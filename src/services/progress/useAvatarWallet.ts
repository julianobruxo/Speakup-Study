import { useCallback, useEffect, useState } from "react";
import {
  createDefaultAvatarWallet,
  readAvatarWallet,
  WALLET_UPDATED_EVENT,
  type AvatarWalletRecord,
} from "./avatarWallet";

export function useAvatarWallet() {
  const [wallet, setWallet] = useState<AvatarWalletRecord>(() =>
    createDefaultAvatarWallet(),
  );
  const [loading, setLoading] = useState(true);

  const reload = useCallback(async () => {
    try {
      const next = await readAvatarWallet();
      setWallet(next);
    } catch {
      // Keep previous state if IndexedDB is temporarily unavailable.
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
    const handleUpdate = () => void reload();
    window.addEventListener(WALLET_UPDATED_EVENT, handleUpdate);
    window.addEventListener("focus", handleUpdate);
    return () => {
      window.removeEventListener(WALLET_UPDATED_EVENT, handleUpdate);
      window.removeEventListener("focus", handleUpdate);
    };
  }, [reload]);

  return { wallet, loading, reload };
}

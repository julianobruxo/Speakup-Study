import { useCallback, useEffect, useState } from "react";
import { accountContextForRender, assertAccount, getAccountStatus } from "./accountSession";
import {
  createDefaultAvatarWallet,
  readAvatarWallet,
  WALLET_UPDATED_EVENT,
  type AvatarWalletRecord,
} from "./avatarWallet";

export function useAvatarWallet() {
  const context = accountContextForRender();
  const [wallet, setWallet] = useState<AvatarWalletRecord>(() =>
    createDefaultAvatarWallet(),
  );
  const [loading, setLoading] = useState(true);

  const reload = useCallback(async () => {
    try {
      assertAccount(context);
      const next = await readAvatarWallet();
      assertAccount(context);
      setWallet(next);
    } catch {
      // Keep previous state if IndexedDB is temporarily unavailable.
    } finally {
      if (getAccountStatus().context === context) setLoading(false);
    }
  }, [context]);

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

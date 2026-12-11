import { useCallback, useEffect, useRef, useState } from "react";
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
  const [error, setError] = useState(false);
  const request = useRef(0);

  const reload = useCallback(async () => {
    const version = ++request.current;
    try {
      assertAccount(context);
      const next = await readAvatarWallet();
      assertAccount(context);
      if (version !== request.current) return;
      setWallet(next);
      setError(false);
    } catch {
      if (version === request.current && getAccountStatus().context === context) setError(true);
    } finally {
      if (version === request.current && getAccountStatus().context === context) setLoading(false);
    }
  }, [context]);

  useEffect(() => {
    void reload();
    const handleUpdate = () => void reload();
    window.addEventListener(WALLET_UPDATED_EVENT, handleUpdate);
    window.addEventListener("focus", handleUpdate);
    return () => {
      request.current++;
      window.removeEventListener(WALLET_UPDATED_EVENT, handleUpdate);
      window.removeEventListener("focus", handleUpdate);
    };
  }, [reload]);

  return { wallet, loading, error, reload };
}

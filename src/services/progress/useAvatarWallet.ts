import { useCallback, useEffect, useRef, useState } from "react";
import { accountContextForRender, assertAccount, getAccountStatus, type AccountContext } from "./accountSession";
import {
  createDefaultAvatarWallet,
  readAvatarWallet,
  WALLET_UPDATED_EVENT,
  type AvatarWalletRecord,
} from "./avatarWallet";

// Every page mounts its own AppShell, so this hook remounts on each navigation. Starting from the
// account session's last read (never another session's) keeps the default avatar from flashing.
let lastRead: { context: AccountContext; wallet: AvatarWalletRecord } | null = null;
const lastReadFor = (context: AccountContext) =>
  lastRead?.context === context ? lastRead.wallet : null;

/**
 * `loading` stays true only until the session's first local read: while it is true `wallet` is a
 * placeholder default, so consumers must not paint its avatar (see `.pixel-avatar--pending`).
 */
export function useAvatarWallet() {
  const context = accountContextForRender();
  const [wallet, setWallet] = useState<AvatarWalletRecord>(() =>
    lastReadFor(context) ?? createDefaultAvatarWallet(),
  );
  const [loading, setLoading] = useState(() => !lastReadFor(context));
  const [error, setError] = useState(false);
  const request = useRef(0);

  const reload = useCallback(async () => {
    const version = ++request.current;
    try {
      assertAccount(context);
      const next = await readAvatarWallet();
      assertAccount(context);
      if (version !== request.current) return;
      lastRead = { context, wallet: next };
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

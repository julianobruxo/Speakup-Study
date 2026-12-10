import { flushAccount, type SyncResult } from "./accountSync";
import { captureAccount, getAccountStatus, onAccountInvalidated, assertAccount } from "../progress/accountSession";
let debounceTimer: ReturnType<typeof setTimeout> | null = null;
function cancel() { if (debounceTimer !== null) clearTimeout(debounceTimer); debounceTimer = null; }
onAccountInvalidated(cancel);
export function syncWalletWithCloud(explicitUid?: string): Promise<SyncResult> {
  try {
    const context = captureAccount();
    if (explicitUid && explicitUid !== context.uid) throw new Error("Sess?o alterada.");
    return flushAccount(context);
  } catch (error) { return Promise.resolve({ status: "failed", message: String(error) }); }
}
export function scheduleWalletCloudSync(): void {
  if (getAccountStatus().phase !== "ready") return;
  const context = captureAccount();
  cancel();
  debounceTimer = setTimeout(() => {
    debounceTimer = null;
    try { assertAccount(context); void flushAccount(context); } catch { /* Invalidated session. */ }
  }, 800);
}
export function flushPendingWalletCloudSync(explicitUid?: string): Promise<SyncResult> {
  cancel(); return syncWalletWithCloud(explicitUid);
}

import { flushAccount, scheduleAccountFlush, type SyncResult } from "./accountSync";
import { captureAccount, getAccountStatus } from "../progress/accountSession";
export function syncWalletWithCloud(explicitUid?: string): Promise<SyncResult> {
  try {
    const context = captureAccount();
    if (explicitUid && explicitUid !== context.uid) throw new Error("Sess?o alterada.");
    return flushAccount(context);
  } catch (error) { return Promise.resolve({ status: "failed", message: String(error) }); }
}
export function scheduleWalletCloudSync(): void {
  if (getAccountStatus().phase !== "ready") return;
  scheduleAccountFlush();
}
export function flushPendingWalletCloudSync(explicitUid?: string): Promise<SyncResult> {
  return syncWalletWithCloud(explicitUid);
}

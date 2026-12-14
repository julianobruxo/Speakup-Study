import { flushAccount, scheduleAccountFlush, type SyncResult } from "./accountSync";
import { captureAccount, getAccountStatus } from "../progress/accountSession";
export function syncSrsWithCloud(explicitUid?: string): Promise<SyncResult> {
  try {
    const context = captureAccount();
    if (explicitUid && explicitUid !== context.uid) throw new Error("Sess?o alterada.");
    return flushAccount(context);
  } catch (error) { return Promise.resolve({ status: "failed", message: String(error) }); }
}
export function scheduleSrsCloudSync(): void {
  if (getAccountStatus().phase !== "ready") return;
  scheduleAccountFlush();
}
export function flushPendingSrsCloudSync(explicitUid?: string): Promise<SyncResult> {
  return syncSrsWithCloud(explicitUid);
}

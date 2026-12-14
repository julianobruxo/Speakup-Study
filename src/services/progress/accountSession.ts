export interface AccountContext { readonly uid: string; readonly generation: number; readonly admissionId?: string }
export type AccountPhase = "signed_out" | "loading_cloud" | "ready" | "draining" | "error";
export interface AccountStatus { context: AccountContext | null; phase: AccountPhase; message?: string; issue?: "sync" | "visual_conflict" | "quarantine" }
let status: AccountStatus = { context: null, phase: "signed_out" };
let generation = 0;
const listeners = new Set<() => void>();
const invalidators = new Set<() => void>();
const admitted = new Map<string, Set<Promise<unknown>>>();
const admissions = new Map<string, { count: number; finish: () => void }>();
let synchronousAdmission: AccountContext | null = null;
export const getAccountStatus = () => status;
export function subscribeAccountStatus(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
function publish(next: AccountStatus) { status = next; listeners.forEach(listener => listener()); }
export function onAccountInvalidated(listener: () => void) { invalidators.add(listener); }
export function beginAccount(uid: string): AccountContext {
  if (status.context?.uid === uid && status.phase !== "signed_out") return status.context;
  invalidators.forEach(listener => listener());
  const context = Object.freeze({ uid, generation: ++generation });
  publish({ context, phase: "loading_cloud" });
  return context;
}
export function assertAccount(context: AccountContext) {
  if (status.context?.uid !== context.uid || status.context.generation !== context.generation) {
    throw new Error("Esta ação pertence a uma sessão encerrada.");
  }
}
export function captureAccount(): AccountContext {
  if (synchronousAdmission?.admissionId && admissions.has(synchronousAdmission.admissionId)) {
    assertAccount(synchronousAdmission); return synchronousAdmission;
  }
  if (!status.context || status.phase !== "ready") throw new Error("Aguarde o carregamento da conta.");
  return status.context;
}
export function accountContextForRender(): AccountContext {
  if (!status.context || (status.phase !== "ready" && status.phase !== "draining")) throw new Error("A conta ainda não está pronta.");
  return status.context;
}
export function setAccountPhase(context: AccountContext, phase: AccountPhase, message?: string, issue?: AccountStatus["issue"]) {
  assertAccount(context);
  publish({ context, phase, message, issue });
}
export function endAccount() {
  invalidators.forEach(listener => listener());
  ++generation;
  publish({ context: null, phase: "signed_out" });
}
export function cancelAccountHydration(context: AccountContext): AccountContext {
  assertAccount(context);
  invalidators.forEach(listener => listener());
  const next = Object.freeze({ uid: context.uid, generation: ++generation });
  publish({ context: next, phase: "error", message: "Carregamento cancelado. Tente novamente ou troque de conta." });
  return next;
}
export function reportPersistenceError(error: unknown) {
  const message = error instanceof Error ? error.message : "Não foi possível salvar o progresso neste aparelho.";
  window.dispatchEvent(new CustomEvent("speakup-persistence-error", { detail: message }));
}
export function accountStorageKey(key: string, context = captureAccount()) {
  assertAccount(context);
  return `${key}:uid:${context.uid}`;
}
export function trackAccountWork<T>(work: Promise<T>, context = status.context): Promise<T> {
  if (!context) return work;
  const key = `${context.uid}:${context.generation}`;
  const pending = admitted.get(key) ?? new Set<Promise<unknown>>();
  admitted.set(key, pending); pending.add(work);
  void work.finally(() => { pending.delete(work); if (!pending.size) admitted.delete(key); }).catch(() => undefined);
  return work;
}
export async function drainAccountWork(context: AccountContext) {
  const key = `${context.uid}:${context.generation}`;
  while (admitted.get(key)?.size) await Promise.allSettled(admitted.get(key)!);
}
export function accountAction<T>(context: AccountContext, action: () => T): T {
  assertAccount(context);
  const admission = context.admissionId ? admissions.get(context.admissionId) : undefined;
  if (status.phase !== "ready" && !admission) throw new Error("A conta está encerrando esta sessão.");
  const previous = synchronousAdmission;
  synchronousAdmission = admission ? context : null;
  try {
    const result = action();
    if (admission && result instanceof Promise) retainAdmission(context.admissionId!, result);
    return result;
  } finally { synchronousAdmission = previous; }
}
function releaseAdmission(id: string) {
  // Promise continuations may register the next step before this task boundary.
  setTimeout(() => {
    const admission = admissions.get(id);
    if (!admission) return;
    if (--admission.count === 0) { admissions.delete(id); admission.finish(); }
  }, 0);
}
function retainAdmission(id: string, work: Promise<unknown>) {
  const admission = admissions.get(id);
  if (!admission) return;
  admission.count++;
  void work.then(() => releaseAdmission(id), () => releaseAdmission(id));
}
export function runAccountAction<T>(context: AccountContext, action: (admittedContext: AccountContext) => T): T {
  assertAccount(context);
  if (context.admissionId && admissions.has(context.admissionId)) return accountAction(context, () => action(context));
  if (status.phase !== "ready") throw new Error("A conta está encerrando esta sessão.");
  const id = crypto.randomUUID();
  const admittedContext = Object.freeze({ ...context, admissionId: id });
  let finish!: () => void;
  trackAccountWork(new Promise<void>(resolve => { finish = resolve; }), admittedContext);
  admissions.set(id, { count: 1, finish });
  try { return accountAction(admittedContext, () => action(admittedContext)); }
  finally { releaseAdmission(id); }
}

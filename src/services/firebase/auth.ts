import { GoogleAuthProvider, createUserWithEmailAndPassword, sendPasswordResetEmail, signInWithEmailAndPassword, getRedirectResult, onAuthStateChanged, signInWithPopup, signInWithRedirect, signOut, type User } from "firebase/auth";
import { getFirebaseServices, isFirebaseConfigured } from "./config";
import { browserLoginPolicy } from "./browserGuard";
import { assertAccount, beginAccount, cancelAccountHydration, drainAccountWork, endAccount, getAccountStatus, setAccountPhase, type AccountContext } from "../progress/accountSession";
import { flushAccount, hydrateAccount, readLocalAccount, type SyncResult } from "./accountSync";
import { completeStarterMission } from "../progress/avatarWallet";
export interface AuthStatus { configured: boolean; ready: boolean; uid: string | null; isAnonymous: boolean; isAccountConnected: boolean }
export interface GoogleConnectResult { status: "signed_in_existing" | "cancelled" | "unconfigured" | "error"; uid?: string; message: string }
export interface EmailAuthResult { status: "signed_in" | "reset_sent" | "unconfigured" | "error"; message: string }
let boot: Promise<void> | null = null;
let logoutInProgress = false;
export const googleSignIn = { popup: signInWithPopup, redirect: signInWithRedirect };
export function getAccountUser(): User | null {
  const user = getFirebaseServices()?.auth.currentUser;
  return user && !user.isAnonymous && user.providerData.some(info => (info.providerId === "google.com" || info.providerId === "password")) ? user : null;
}
function activate(user: User | null) {
  if (logoutInProgress) return;
  if (!user || user !== getAccountUser()) { endAccount(); return; }
  const context = beginAccount(user.uid);
  void hydrateAccount(context).then(async () => {
    assertAccount(context);
    if (getAccountStatus().phase !== "ready") return;
    if (user.providerData.some(info => info.providerId === "google.com")) {
      try { await completeStarterMission("mission-google-signin", context); }
      catch (error) {
        assertAccount(context);
        if (getAccountStatus().phase === "ready") setAccountPhase(context, "ready", error instanceof Error ? error.message : "A recompensa anterior precisa de revisão.", "sync");
      }
    }
    await flushAccount(context);
  }).catch(() => undefined);
}
export function startAccountAuth(): Promise<void> {
  if (boot) return boot;
  boot = (async () => {
    const services = getFirebaseServices();
    if (!services) return;
    let redirectError: unknown;
    try { await getRedirectResult(services.auth); } catch (error) { redirectError = error; }
    await services.auth.authStateReady();
    if (redirectError) {
      const user = getAccountUser();
      if (user) setAccountPhase(beginAccount(user.uid), "error", "Não foi possível concluir o login. Tente novamente.");
      else window.dispatchEvent(new CustomEvent("speakup-auth-error", { detail: "Não foi possível concluir o login. Tente novamente." }));
    }
    onAuthStateChanged(services.auth, activate);
  })();
  return boot;
}
export function subscribeAuthStatus(listener: (status: AuthStatus) => void): () => void {
  const services = getFirebaseServices();
  if (!services) { listener({ configured: false, ready: true, uid: null, isAnonymous: false, isAccountConnected: false }); return () => {}; }
  return onAuthStateChanged(services.auth, () => {
    const user = getAccountUser();
    listener({ configured: isFirebaseConfigured(), ready: true, uid: user?.uid ?? null, isAnonymous: false, isAccountConnected: !!user });
  });
}
export async function connectGoogleAccount(): Promise<GoogleConnectResult> {
  if (browserLoginPolicy().blocked) return { status: "error", message: "Abra este link no Chrome ou Safari para entrar." };
  const services = getFirebaseServices();
  if (!services) return { status: "unconfigured", message: "O login não está disponível neste ambiente." };
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });
  try {
    if (browserLoginPolicy().mobile) {
      if (services.auth.app.options.authDomain !== window.location.host) return { status: "error", message: "O login móvel precisa ser configurado para este endereço. Procure a escola." };
      await googleSignIn.redirect(services.auth, provider);
      return { status: "cancelled", message: "Redirecionando para o Google…" };
    }
    const credential = await googleSignIn.popup(services.auth, provider);
    return { status: "signed_in_existing", uid: credential.user.uid, message: "Carregando sua conta…" };
  } catch (error) {
    const code = (error as { code?: string }).code;
    return { status: code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request" ? "cancelled" : "error",
      message: code === "auth/popup-blocked" ? "O navegador bloqueou a janela do Google. Permita pop-ups e clique novamente." : "Não foi possível entrar com o Google. Clique para tentar novamente." };
  }
}
function authErrorMessage(error: unknown): string {
  switch ((error as { code?: string })?.code) {
    case "auth/invalid-credential":
    case "auth/user-not-found":
    case "auth/wrong-password": return "E-mail ou senha incorretos. Confira os dados e tente novamente.";
    case "auth/email-already-in-use": return "Não foi possível criar a conta com esse e-mail. Tente entrar ou recuperar sua senha.";
    case "auth/weak-password":
    case "auth/password-does-not-meet-requirements": return "Escolha uma senha mais forte, com pelo menos 6 caracteres.";
    case "auth/invalid-email": return "Informe um e-mail válido.";
    case "auth/too-many-requests": return "Muitas tentativas. Aguarde um pouco antes de tentar novamente.";
    case "auth/operation-not-allowed": return "Este método de acesso não está disponível no momento. Tente o Google ou fale com a Speak UP.";
    case "auth/account-exists-with-different-credential": return "Use o método de acesso escolhido ao criar sua conta, como o botão do Google.";
    case "auth/network-request-failed": return "Não foi possível conectar. Confira sua internet e tente novamente.";
    default: return "Não foi possível concluir. Tente novamente ou fale com a Speak UP.";
  }
}
const resetConfirmation = "Se houver uma conta com esse e-mail, você receberá as instruções para redefinir sua senha. Confira também a caixa de spam.";
async function emailAuthentication(mode: "signin" | "signup" | "reset", email: string, password = ""): Promise<EmailAuthResult> {
  if (browserLoginPolicy().blocked) return { status: "error", message: "Abra este link no Chrome ou Safari para entrar." };
  const address = email.trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) return { status: "error", message: "Informe um e-mail válido." };
  if (mode !== "reset" && !password) return { status: "error", message: "Informe sua senha." };
  if (mode === "signup" && password.length < 6) return { status: "error", message: "Escolha uma senha com pelo menos 6 caracteres." };
  const services = getFirebaseServices();
  if (!services) return { status: "unconfigured", message: "O login não está disponível neste ambiente." };
  try {
    if (mode === "reset") {
      services.auth.languageCode = "pt-BR";
      await sendPasswordResetEmail(services.auth, address);
      return { status: "reset_sent", message: resetConfirmation };
    }
    if (mode === "signup") await createUserWithEmailAndPassword(services.auth, address, password);
    else await signInWithEmailAndPassword(services.auth, address, password);
    // The auth observer alone starts server-confirmed hydration for either provider.
    return { status: "signed_in", message: "Carregando sua conta…" };
  } catch (error) {
    if (mode === "reset" && (error as { code?: string })?.code === "auth/user-not-found") return { status: "reset_sent", message: resetConfirmation };
    return { status: "error", message: authErrorMessage(error) };
  }
}
export function signInWithEmail(email: string, password: string) { return emailAuthentication("signin", email, password); }
export function signUpWithEmail(email: string, password: string) { return emailAuthentication("signup", email, password); }
export function resetPassword(email: string) { return emailAuthentication("reset", email); }
async function within<T>(operation: Promise<T>, timeoutMs: number, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try { return await Promise.race([operation, new Promise<T>(resolve => { timer = setTimeout(() => resolve(fallback), timeoutMs); })]); }
  finally { clearTimeout(timer); }
}
let signingOut: Promise<SyncResult> | null = null;
export function signOutAccount(timeoutMs = 8000): Promise<SyncResult> {
  if (signingOut) return signingOut;
  const work = performSignOut(timeoutMs);
  signingOut = work;
  void work.finally(() => { if (signingOut === work) signingOut = null; }).catch(() => undefined);
  return work;
}
async function performSignOut(timeoutMs: number): Promise<SyncResult> {
  let context = getAccountStatus().context;
  const services = getFirebaseServices();
  if (!services) return { status: "failed", message: "O login não está disponível." };
  const wasReady = getAccountStatus().phase === "ready";
  if (context) {
    if (!wasReady) context = cancelAccountHydration(context);
    else setAccountPhase(context, "draining");
  }
  const fallback: SyncResult = { status: "partial_pending", message: "Há alterações salvas neste aparelho que ainda não foram confirmadas na nuvem." };
  logoutInProgress = true;
  const hydrated = context && wasReady ? await within(readLocalAccount(context).then(local => local.metadata.hydrated).catch(() => false), timeoutMs, false) : false;
  try {
    const active = context;
    const result = active && wasReady && hydrated ? await within((async () => {
      await drainAccountWork(active); assertAccount(active); return flushAccount(active);
    })().catch(() => fallback), timeoutMs, fallback) : fallback;
    if (active) assertAccount(active);
    await signOut(services.auth);
    if (services.auth.currentUser) throw new Error("O encerramento da sessão não foi confirmado.");
    endAccount();
    if (result.status !== "synced") {
      try { sessionStorage.setItem("speakup-logout-notice", result.message ?? fallback.message!); } catch { /* Optional notice storage. */ }
    }
    return result;
  } catch {
    if (!services.auth.currentUser) endAccount();
    else if (context && getAccountStatus().context === context) {
      setAccountPhase(context, getAccountUser()?.uid === context.uid && wasReady && hydrated ? "ready" : "error",
        "Não foi possível sair. Sua sessão e suas alterações foram preservadas. Tente novamente.");
    }
    return { status: "failed", message: "Não foi possível sair. Tente novamente." };
  } finally { logoutInProgress = false; }
}
export function retryAccountHydration(context: AccountContext) { return hydrateAccount(context); }

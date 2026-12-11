import { useEffect, useState, useSyncExternalStore } from "react";
import { Link, Navigate, useSearchParams } from "react-router-dom";
import { connectGoogleAccount, resetPassword, retryAccountHydration, signInWithEmail, signUpWithEmail, signOutAccount, startAccountAuth } from "../services/firebase/auth";
import { browserLoginPolicy, publicAppUrl } from "../services/firebase/browserGuard";
import { getAccountStatus, subscribeAccountStatus } from "../services/progress/accountSession";
import "../styles/login.css";

export default function LoginPage() {
  const account = useSyncExternalStore(subscribeAccountStatus, getAccountStatus);
  const [busy, setBusy] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [message, setMessage] = useState(() => { try { return sessionStorage.getItem("speakup-logout-notice") ?? ""; } catch { return ""; } });
  const [showUrl, setShowUrl] = useState(false);
  const [mode, setMode] = useState<"signin" | "signup" | "reset">("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showEmailHelp, setShowEmailHelp] = useState(false);
  const [resetSent, setResetSent] = useState(false);
  const [params] = useSearchParams();
  const policy = browserLoginPolicy();
  useEffect(() => {
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) setBusy(false);
    };
    window.addEventListener("pageshow", onPageShow);
    if (browserLoginPolicy().blocked) {
      return () => window.removeEventListener("pageshow", onPageShow);
    }
    void startAccountAuth().catch(() => setMessage("Não foi possível iniciar o login. Tente novamente."));
    const onError = (event: Event) => setMessage((event as CustomEvent<string>).detail);
    window.addEventListener("speakup-auth-error", onError);
    try { sessionStorage.removeItem("speakup-logout-notice"); } catch { /* Optional notice storage. */ }
    return () => {
      window.removeEventListener("pageshow", onPageShow);
      window.removeEventListener("speakup-auth-error", onError);
    };
  }, []);
  const next = params.get("next") ?? "/";
  if (account.phase === "ready") return <Navigate to={next.startsWith("/") && !next.startsWith("//") && !/^\/(login|termos|privacidade)(?:[/?#]|$)/.test(next) ? next : "/"} replace />;
  const state = policy.blocked ? "webview_blocked" : account.phase === "loading_cloud" ? "loading_cloud"
    : busy ? "authenticating" : account.phase === "error" ? "error" : resetSent ? "reset_sent" : message ? "error" : "idle";
  async function login() {
    if (busy || retrying || cancelling || policy.blocked) return;
    setMessage(""); setResetSent(false);
    if (account.context && account.phase === "error") {
      const context = account.context;
      setRetrying(true);
      try { await retryAccountHydration(context); }
      catch (error) {
        if (getAccountStatus().context === context) setMessage(error instanceof Error ? error.message : "Não foi possível carregar a conta. Tente novamente.");
      } finally {
        // A cancelled generation may finish after another account's retry.
        if (getAccountStatus().context === context) setRetrying(false);
      }
      return;
    }
    setBusy(true);
    try {
      const result = await connectGoogleAccount();
      if (result.status !== "signed_in_existing") setMessage(result.message);
    } catch (error) { setMessage(error instanceof Error ? error.message : "Não foi possível entrar. Tente novamente."); }
    finally { setBusy(false); }
  }
  function changeMode(nextMode: typeof mode) {
    setMode(nextMode); setPassword(""); setMessage(""); setResetSent(false);
  }
  async function submitEmail(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || retrying || cancelling || policy.blocked || account.context) return;
    setBusy(true); setMessage(""); setResetSent(false);
    try {
      const result = mode === "reset" ? await resetPassword(email) : mode === "signup" ? await signUpWithEmail(email, password) : await signInWithEmail(email, password);
      if (result.status !== "signed_in") setMessage(result.message);
      setResetSent(result.status === "reset_sent");
      if (result.status === "signed_in") setPassword("");
    } catch { setMessage("Não foi possível concluir. Tente novamente."); }
    finally { setBusy(false); }
  }
  async function copyLink() {
    try { await navigator.clipboard.writeText(publicAppUrl()); setMessage("Link copiado. Abra no Chrome ou Safari."); }
    catch { setShowUrl(true); }
  }
  return <main className="login-page" data-login-state={state}>
    <section className="login-scene" aria-label="Uma aventura pelo mundo do inglês">
      <img className="login-scene__art" src="/ui/login/arte-login.jpeg" alt="Estudante com mochila em um caminho que leva a um castelo, com livros e moedas." fetchPriority="high" />
      <div className="login-scene__copy">
        <span className="login-scene__eyebrow">SPEAK UP STUDY</span>
        <h1>Sua jornada no inglês começa aqui! <span aria-hidden="true">⚡</span></h1>
        <p>Pratique vocabulário e gramática em desafios rápidos, ganhe moedas, personalize seu avatar e suba nas ligas da Speak UP.</p>
      </div>
    </section>
    <div className="login-divider" aria-hidden="true" />
    <section className="login-panel" aria-labelledby="login-title">
      <Link to="/login" className="login-brand" aria-label="Speak UP Study, início">
        <img src="/ui/home/brand-chat.png" alt="" width="52" height="46" />
        <span>Speak UP <strong>Study</strong></span>
      </Link>
      <div className="login-welcome">
        <div className="login-welcome__icons" aria-hidden="true"><img src="/ui/home/icon-coffee.png" alt="" /><img src="/ui/home/icon-gamepad.png" alt="" /></div>
        <h2 id="login-title">Bora estudar?</h2>
        {state !== "error" && <p>Entre para salvar seu progresso e continuar sua jornada.</p>}
        {policy.blocked ? <div className="login-browser-help">
          <p role="alert">Para entrar com segurança, abra este link no Chrome ou Safari. Se precisar, peça ajuda a um responsável.</p>
          <button className="login-retry" type="button" onClick={() => void copyLink()}>Copiar link</button>
          {showUrl && <label>Selecione e copie este endereço<input readOnly value={publicAppUrl()} onFocus={event => event.currentTarget.select()} /></label>}
        </div> : <>
          <div className="login-google-frame">
            <button className="login-google" type="button" onClick={() => void login()} disabled={busy || retrying || cancelling || state === "loading_cloud"} aria-label="Continuar com o Google">
              <img src="/ui/login/google-signin.svg" alt="Continuar com o Google" />
            </button>
          </div>
          <div className="login-status" role="status" aria-live="polite">
            {cancelling ? "Encerrando a sessão…" : state === "authenticating" ? "Conectando com segurança…" : state === "loading_cloud" ? "Carregando sua conta com segurança…" : account.message || message}
          </div>
          {!account.context && <>
            <div className="login-or"><span>ou</span></div>
            <form className="login-email" onSubmit={event => void submitEmail(event)} noValidate>
              <fieldset disabled={busy || cancelling}>
                <legend>{mode === "signup" ? "Crie sua conta com e-mail" : mode === "reset" ? "Redefina sua senha" : "Entre com e-mail e senha"}</legend>
                <label htmlFor="login-email">E-mail</label>
                <input id="login-email" type="email" autoComplete="email" autoCapitalize="none" spellCheck={false} value={email} onChange={event => setEmail(event.target.value)} required />
                {mode !== "reset" && <>
                  <label htmlFor="login-password">Senha{mode === "signup" && <small> (mínimo de 6 caracteres)</small>}</label>
                  <input id="login-password" type="password" autoComplete={mode === "signup" ? "new-password" : "current-password"} value={password} onChange={event => setPassword(event.target.value)} required />
                </>}
                <button className="login-email-submit" type="submit">{mode === "signup" ? "Criar conta" : mode === "reset" ? "Enviar instruções" : "Entrar"}</button>
                <div className="login-email-actions">
                  <button className="login-text-button" type="button" onClick={() => changeMode(mode === "signin" ? "signup" : "signin")}>{mode === "signin" ? "Criar conta" : "Voltar para entrar"}</button>
                  {mode !== "reset" && <button className="login-text-button" type="button" onClick={() => changeMode("reset")}>Esqueci minha senha</button>}
                </div>
                <button className="login-text-button login-email-help-toggle" type="button" aria-expanded={showEmailHelp} aria-controls="login-email-help" onClick={() => setShowEmailHelp(value => !value)}>Esqueceu seu e-mail?</button>
              </fieldset>
            </form>
            {showEmailHelp && <p id="login-email-help" className="login-email-help">Não lembra qual e-mail usou? Tente entrar com o botão do Google ou fale com a Speak UP em <a href="mailto:speakuprs@gmail.com">speakuprs@gmail.com</a> para ajudarmos a localizar sua conta.</p>}
          </>}
          {account.phase === "error" && <button className="login-retry" type="button" onClick={() => void login()} disabled={busy || retrying || cancelling}>Tentar carregar novamente</button>}
          {account.context && (account.phase === "error" || account.phase === "loading_cloud") && <button className="login-retry" type="button" disabled={cancelling} onClick={() => {
            setCancelling(true); setRetrying(false);
            void signOutAccount().then(result => setMessage(result.message ?? "")).catch(error => setMessage(error instanceof Error ? error.message : "Não foi possível sair."))
              .finally(() => setCancelling(false));
          }}>Cancelar e trocar de conta</button>}
        </>}
        {policy.blocked && message && <p role="status">{message}</p>}
      </div>
      <footer className="login-footer"><p>Ao continuar, você concorda com nossos</p><nav aria-label="Informações legais"><Link to="/termos">Termos de Uso</Link><span aria-hidden="true">·</span><Link to="/privacidade">Política de Privacidade</Link></nav><small>Speak UP English School · Dois Irmãos, RS</small></footer>
    </section>
  </main>;
}

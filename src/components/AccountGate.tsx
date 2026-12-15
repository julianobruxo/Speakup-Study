import { Suspense, useEffect, useState, useSyncExternalStore } from "react";
import { Navigate, Outlet, useLocation, useNavigate } from "react-router-dom";
import { startAccountAuth } from "../services/firebase/auth";
import { getAccountStatus, subscribeAccountStatus } from "../services/progress/accountSession";
import LoginPage from "../pages/LoginPage";
import { browserLoginPolicy } from "../services/firebase/browserGuard";
import { dismissQuarantineNotice, flushAccount, resolveAccountConflict } from "../services/firebase/accountSync";
import AudioNotice from "./AudioNotice";
import ErrorBoundary from "./ErrorBoundary";
export default function AccountGate() {
  const status = useSyncExternalStore(subscribeAccountStatus, getAccountStatus);
  const location = useLocation();
  const navigate = useNavigate();
  const [legacy, setLegacy] = useState(false);
  const [resolving, setResolving] = useState(false);
  const [resolutionError, setResolutionError] = useState("");
  useEffect(() => {
    const onError = (event: Event) => setResolutionError((event as CustomEvent<string>).detail);
    window.addEventListener("speakup-persistence-error", onError);
    return () => window.removeEventListener("speakup-persistence-error", onError);
  }, []);
  async function resolve(choice?: "cloud" | "local") {
    if (!status.context || resolving) return;
    setResolving(true); setResolutionError("");
    try {
      if (choice) await resolveAccountConflict(status.context, choice);
      else await flushAccount(status.context);
    } catch (error) { setResolutionError(error instanceof Error ? error.message : "Tente novamente."); }
    finally { setResolving(false); }
  }
  useEffect(() => { if (!browserLoginPolicy().blocked) void startAccountAuth().catch(() => undefined); }, []);
  useEffect(() => {
    let live = true;
    if (typeof indexedDB.databases === "function") void indexedDB.databases().then(databases => {
      if (live) setLegacy(databases.some(database => database.name === "practice-progress"));
    }).catch(() => undefined);
    return () => { live = false; };
  }, []);
  if (!status.context) return <Navigate to={`/login?next=${encodeURIComponent(location.pathname + location.search + location.hash)}`} replace />;
  if (status.phase !== "ready" && status.phase !== "draining") return <LoginPage />;
  return <div key={`${status.context.uid}:${status.context.generation}`} aria-busy={status.phase === "draining"}>
    {legacy && <aside className="account-notice" role="status">Encontramos progresso antigo neste aparelho. Ele foi preservado separadamente e não foi associado à sua conta. <button type="button" onClick={() => setLegacy(false)}>Entendi</button></aside>}
    {status.message && status.issue === "quarantine" && <aside className="account-notice" role="status">{status.message} <button type="button" onClick={() => { if (status.context) void dismissQuarantineNotice(status.context).catch(error => setResolutionError(error instanceof Error ? error.message : "Tente novamente.")); }}>Entendi</button></aside>}
    {status.message && status.issue !== "quarantine" && <aside className="account-notice" role="alert">{status.message}
      {status.issue === "visual_conflict" ? <>
        <button type="button" disabled={resolving} onClick={() => void resolve("cloud")}>Usar perfil da conta</button>
        <button type="button" disabled={resolving} onClick={() => void resolve("local")}>Manter minhas alterações</button>
      </> : status.issue === "sync" && <button type="button" disabled={resolving} onClick={() => void resolve()}>Tentar sincronizar novamente</button>}
      {resolutionError && <p>{resolutionError}</p>}
    </aside>}
    <AudioNotice />
    {resolutionError && !status.message && <aside className="account-notice" role="alert">{resolutionError}</aside>}
    <ErrorBoundary resetKey={location.pathname} onGoHome={() => navigate("/", { replace: true })}>
      <Suspense fallback={<div className="account-loading-route" role="status" aria-live="polite">Carregando…</div>}>
        <Outlet />
      </Suspense>
    </ErrorBoundary>
    {status.phase === "draining" && <div className="account-draining" role="status">Salvando suas alterações e encerrando a sessão…</div>}
  </div>;
}

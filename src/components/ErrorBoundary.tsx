import { Component, type ErrorInfo, type ReactNode } from "react";

interface ErrorBoundaryProps {
  children: ReactNode;
  resetKey?: string;
  fallbackTo?: string;
  onGoHome?: () => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
}

function isChunkLoadError(error: Error | null): boolean {
  if (!error) return false;
  const text = `${error.name} ${error.message}`.toLowerCase();
  return (
    text.includes("chunkloaderror") ||
    text.includes("failed to fetch dynamically imported module") ||
    text.includes("importing a module script failed") ||
    text.includes("error loading dynamically imported module")
  );
}

export default class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false, error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error("[ErrorBoundary]", error, info.componentStack);
  }

  componentDidUpdate(prevProps: ErrorBoundaryProps): void {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false, error: null });
    }
  }

  private handleReload = (): void => {
    window.location.reload();
  };

  private handleGoHome = (): void => {
    this.setState({ hasError: false, error: null });
    if (this.props.onGoHome) {
      this.props.onGoHome();
      return;
    }
    window.location.assign(this.props.fallbackTo ?? "/");
  };

  render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const chunkFailure = isChunkLoadError(this.state.error);
    return (
      <section className="error-boundary" role="alert" aria-live="assertive">
        <div className="error-boundary__card">
          <h1>
            {chunkFailure
              ? "Atualização disponível ou falha de conexão"
              : "Algo deu errado ao exibir esta tela"}
          </h1>
          <p>
            {chunkFailure
              ? "Não foi possível carregar esta parte do aplicativo. Verifique sua conexão e recarregue a página."
              : "Seu progresso salvo continua protegido. Recarregue a página ou volte ao início para continuar."}
          </p>
          <div className="error-boundary__actions">
            <button type="button" className="error-boundary__primary" onClick={this.handleReload}>
              Recarregar página
            </button>
            <button type="button" className="error-boundary__secondary" onClick={this.handleGoHome}>
              Voltar ao início
            </button>
          </div>
        </div>
      </section>
    );
  }
}

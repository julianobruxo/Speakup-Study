import type { PropsWithChildren } from "react";
import { Link } from "react-router-dom";
import "../styles/login.css";
export default function LegalLayout({ title, children }: PropsWithChildren<{ title: string }>) {
  return <main className="legal-page"><article>
    <Link to="/login" className="legal-back">← Voltar ao login</Link>
    <p className="legal-brand">Speak UP Study</p><h1>{title}</h1>
    <p>Speak UP English School · Dois Irmãos, RS<br />Atualizado em 9 de dezembro de 2026.</p>
    {children}
    <p>Contato: <a href="mailto:speakuprs@gmail.com?subject=Privacidade%20%E2%80%94%20Speak%20UP%20Study">speakuprs@gmail.com</a> · assunto: Privacidade — Speak UP Study.</p>
    <nav aria-label="Páginas legais"><Link to="/termos">Termos de Uso</Link><Link to="/privacidade">Política de Privacidade</Link><Link to="/login">Voltar ao login</Link></nav>
  </article></main>;
}

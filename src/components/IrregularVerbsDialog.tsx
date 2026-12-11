import { useState } from "react";
import { IRREGULAR_VERBS } from "../content/data/irregularVerbs";
import AppDialog from "./AppDialog";

const searchable = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("pt-BR").trim();

/** A reference view only: opening and searching never records study progress. */
export default function IrregularVerbsDialog({ onClose }: { onClose: () => void }) {
  const [query, setQuery] = useState("");
  const needle = searchable(query);
  const verbs = IRREGULAR_VERBS.filter(verb => searchable([
    verb.baseForm, verb.simplePast, verb.pastParticiple, verb.translation,
  ].join(" ")).includes(needle));

  return (
    <AppDialog open onClose={onClose} title="Verbos irregulares" className="irregular-verbs-dialog"
      description="Consulte as formas dos 104 verbos do seu material. No Simple Past afirmativo, use a coluna Passado.">
      <label className="dash-field">
        <span className="dash-field__label">Buscar verbo, forma ou tradução</span>
        <input className="input-field" type="search" value={query} onChange={event => setQuery(event.target.value)}
          onKeyDown={event => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); onClose(); } }}
          placeholder="Ex.: go, went, ir" />
      </label>
      <p role="status" className="irregular-verbs-dialog__count">{verbs.length} de {IRREGULAR_VERBS.length} verbos</p>
      {verbs.length ? (
        <div className="irregular-verbs-dialog__scroll" tabIndex={0} role="region" aria-label="Tabela de verbos irregulares">
          <table>
            <thead><tr><th scope="col">Forma base</th><th scope="col">Passado</th><th scope="col">Particípio</th><th scope="col">Tradução</th></tr></thead>
            <tbody>{verbs.map(verb => <tr key={verb.id}><th scope="row" lang="en">{verb.baseForm}</th><td lang="en">{verb.simplePast}</td><td lang="en">{verb.pastParticiple}</td><td>{verb.translation}</td></tr>)}</tbody>
          </table>
        </div>
      ) : <p className="irregular-verbs-dialog__empty">Nenhum verbo encontrado. Tente outra forma ou tradução.</p>}
    </AppDialog>
  );
}

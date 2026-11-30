import { useState, useEffect, useCallback, useRef } from "react";
import axios from "axios";

const API = `${process.env.REACT_APP_BACKEND_URL || ""}/api`;
const CATS = ["Personagens", "Poderes", "Locais", "Equipamentos", "Organizações", "Terminologia", "Elementos da História", "Termos de Arte", "Gêneros", "Outros"];
const PUBS = ["Marvel Comics", "DC Comics", "Image Comics", "Dark Horse Comics", "IDW Publishing", "Vertigo", "Wildstorm", "Mangá", "Quadrinhos Brasileiros", "Independente", "Outros"];
const GROUPS = [["", "Todas"], ["marvel", "Marvel"], ["dc", "DC"], ["others", "Outras"]];
const LABELS = { english_term: "Termo (EN)", portuguese_translation: "Tradução (PT)", category: "Categoria", publisher: "Editora", comic_universe: "Universo", secret_identity: "Identidade secreta", character_version: "Versão do personagem", definition: "Definição", examples: "Exemplos" };
const EMPTY = Object.fromEntries(Object.keys(LABELS).map((k) => [k, ""]));
const fmt = (d) => new Date(d).toLocaleString("pt-BR");
const errMsg = (ex, fb) => { const d = ex?.response?.data?.detail; return typeof d === "string" ? d : fb; };
const withVal = (list, v) => (v && !list.includes(v) ? [...list, v] : list);

function Modal({ title, onClose, children, wide }) {
  useEffect(() => {
    const h = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex justify-center p-3 overflow-y-auto" style={{ background: "rgba(0,0,0,.78)" }}>
      <div className={`panel w-full my-auto ${wide ? "max-w-2xl" : "max-w-xl"}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="flex items-center justify-between px-5 py-3 border-b-line">
          <h2 className="lbl t-red">{title}</h2>
          <button className="btn" onClick={onClose}>Esc</button>
        </div>
        {children}
      </div>
    </div>
  );
}

const Field = ({ label, hint, className = "", children }) => (
  <label className={`block ${className}`}>
    <span className="lbl block mb-1">{label}</span>
    {children}
    {hint && <span className="block text-xs t-mut mt-1">{hint}</span>}
  </label>
);

function EntryDialog({ entry, prefill, meta, onClose, onSaved }) {
  const edit = !!entry?.id;
  const src = entry || prefill || {};
  const [f, setF] = useState(() => Object.fromEntries(Object.keys(EMPTY).map((k) => [k, src[k] || ""])));
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF((p) => ({ ...p, [k]: e.target.value }));
  const isChar = f.category === "Personagens" || f.secret_identity || f.character_version;

  const submit = async (e) => {
    e.preventDefault();
    if (!f.english_term.trim() || !f.portuguese_translation.trim()) return setErr("Preencha o termo em inglês e a tradução.");
    setBusy(true);
    setErr("");
    const body = Object.fromEntries(Object.entries(f).map(([k, v]) => [k, v.trim() || null]));
    try {
      if (edit) await axios.put(`${API}/dictionary/${entry.id}`, body);
      else await axios.post(`${API}/dictionary`, body);
      onSaved();
      onClose();
    } catch (ex) {
      setErr(errMsg(ex, "Não foi possível salvar. Tente novamente."));
      setBusy(false);
    }
  };

  return (
    <Modal title={edit ? "Editar termo" : "Novo termo"} onClose={onClose} wide>
      <form onSubmit={submit}>
        <div className="p-5 space-y-6">
          {err && <div className="alert" role="alert">{err}</div>}
          <section className="grid md:grid-cols-2 gap-4">
            <Field label="Termo em inglês *" hint="Como aparece no original">
              <input autoFocus className="input" value={f.english_term} onChange={set("english_term")} placeholder="Spider-Man" />
            </Field>
            <Field label="Tradução em português *" hint="Como deve aparecer na HQ">
              <input className="input" value={f.portuguese_translation} onChange={set("portuguese_translation")} placeholder="Homem-Aranha" />
            </Field>
          </section>

          <section>
            <div className="lbl t-red mb-2">Classificação</div>
            <div className="grid md:grid-cols-3 gap-4">
              <Field label="Categoria">
                <select className="input" value={f.category} onChange={set("category")}>
                  <option value="">—</option>
                  {withVal(CATS, f.category).map((c) => <option key={c}>{c}</option>)}
                </select>
              </Field>
              <Field label="Editora">
                <select className="input" value={f.publisher} onChange={set("publisher")}>
                  <option value="">—</option>
                  {withVal(PUBS, f.publisher).map((c) => <option key={c}>{c}</option>)}
                </select>
              </Field>
              <Field label="Universo">
                <input className="input" list="universes" value={f.comic_universe} onChange={set("comic_universe")} placeholder="Terra-616, DCU…" />
                <datalist id="universes">{meta.universes.map((u) => <option key={u} value={u} />)}</datalist>
              </Field>
            </div>
          </section>

          {isChar ? (
            <section>
              <div className="lbl t-red mb-2">Personagem</div>
              <div className="grid md:grid-cols-2 gap-4">
                <Field label="Identidade secreta / nome real">
                  <input className="input" value={f.secret_identity} onChange={set("secret_identity")} placeholder="Hank Pym" />
                </Field>
                <Field label="Versão" hint="Ex.: Primeira encarnação, Ultimate, Anos 90">
                  <input className="input" value={f.character_version} onChange={set("character_version")} />
                </Field>
              </div>
              <p className="text-xs t-mut mt-2">O mesmo termo pode existir mais de uma vez se a identidade ou a versão forem diferentes (ex.: Ant-Man — Hank Pym / Scott Lang).</p>
            </section>
          ) : (
            <p className="text-xs t-mut">Escolha a categoria “Personagens” para informar identidade secreta e versão.</p>
          )}

          <section className="space-y-4">
            <div className="lbl t-red">Detalhes (opcional)</div>
            <Field label="Definição"><textarea className="input" value={f.definition} onChange={set("definition")} rows={2} /></Field>
            <Field label="Exemplos de uso"><textarea className="input" value={f.examples} onChange={set("examples")} rows={2} /></Field>
          </section>
        </div>
        <div className="flex justify-end gap-2 px-5 py-3 border-t-line">
          <button type="button" className="btn" onClick={onClose}>Cancelar</button>
          <button className="btn btn-red" disabled={busy}>{busy ? "Salvando…" : edit ? "Salvar alterações" : "Adicionar termo"}</button>
        </div>
      </form>
    </Modal>
  );
}

function HistoryDialog({ entry, onClose }) {
  const [h, setH] = useState(null);
  useEffect(() => {
    axios.get(`${API}/dictionary/${entry.id}/history`).then((r) => setH(r.data.history || [])).catch(() => setH([]));
  }, [entry.id]);
  const ACT = { created: "Criado", updated: "Alterado", deleted: "Excluído" };
  return (
    <Modal title={`Histórico · ${entry.english_term}`} onClose={onClose}>
      <div className="p-5 space-y-4 max-h-[70vh] overflow-y-auto">
        {h === null ? <p className="t-mut text-sm">Carregando…</p> : h.length === 0 ? <p className="t-mut text-sm">Sem histórico.</p> :
          [...h].reverse().map((x, i) => (
            <div key={i} className="hist">
              <div className="flex flex-wrap gap-x-3 items-baseline">
                <b className="text-sm">{ACT[x.action] || x.action}{x.field && ` · ${LABELS[x.field] || x.field}`}</b>
                <span className="lbl">{fmt(x.timestamp)}</span>
              </div>
              {x.action === "updated" && (
                <div className="mt-1 text-sm space-y-1">
                  <div className="diff-old">− {x.old_value ?? "(vazio)"}</div>
                  <div className="diff-new">+ {x.new_value ?? "(vazio)"}</div>
                </div>
              )}
            </div>
          ))}
      </div>
    </Modal>
  );
}

function EntryCard({ t, onEdit, onHistory }) {
  const [copied, setCopied] = useState(false);
  const copy = () => navigator.clipboard?.writeText(t.portuguese_translation).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1200); });
  const sub = [t.secret_identity, t.character_version].filter(Boolean).join(" · ");
  return (
    <article className="panel card">
      <div className="flex flex-col md:flex-row md:justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-base font-semibold leading-tight">{t.english_term}</h3>
          <p className="text-xl font-bold t-red break-words">{t.portuguese_translation}</p>
          {sub && <p className="text-sm t-mut mt-1">{sub}</p>}
        </div>
        <div className="flex flex-wrap gap-1 md:justify-end content-start">
          {[t.category, t.publisher, t.comic_universe].filter(Boolean).map((c) => <span key={c} className="chip">{c}</span>)}
        </div>
      </div>
      {t.definition && <p className="text-sm mt-3">{t.definition}</p>}
      {t.examples && <p className="text-sm t-mut italic mt-1">{t.examples}</p>}
      <div className="flex flex-wrap gap-2 mt-4">
        <button className="btn" onClick={copy}>{copied ? "Copiado ✓" : "Copiar PT"}</button>
        <button className="btn" onClick={() => onEdit(t)}>Editar</button>
        <button className="btn" onClick={() => onHistory(t)}>Histórico v{t.version || 1}</button>
      </div>
    </article>
  );
}

const PER_PAGE = 30;

export default function App() {
  const [q, setQ] = useState("");
  const [group, setGroup] = useState("");
  const [category, setCategory] = useState("");
  const [letter, setLetter] = useState("");
  const [items, setItems] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [meta, setMeta] = useState({ stats: {}, cats: [], letters: [], universes: [] });
  const [dlg, setDlg] = useState(null);
  const [hist, setHist] = useState(null);
  const [waking, setWaking] = useState(false);
  const reqId = useRef(0);

  const metaOk = useRef(false);
  const loadMeta = useCallback(async () => {
    try {
      const { data } = await axios.get(`${API}/dictionary/stats/meta`, { timeout: 40000 });
      setMeta(data);
      metaOk.current = true;
    } catch { /* estatísticas são opcionais */ }
  }, []);

  const load = useCallback(async (pg = 1, attempt = 0) => {
    const id = ++reqId.current;
    let retrying = false;
    setLoading(true);
    setError("");
    try {
      const { data } = await axios.get(`${API}/dictionary/search`, {
        timeout: 40000,
        params: { q: q.trim() || undefined, group: group || undefined, category: category || undefined, letter: letter || undefined, page: pg, per_page: PER_PAGE },
      });
      if (id !== reqId.current) return;
      setItems((prev) => (pg === 1 ? data.entries : [...prev, ...data.entries]));
      setTotal(data.total);
      setPage(pg);
      setWaking(false);
      if (!metaOk.current) loadMeta();
    } catch {
      if (id !== reqId.current) return;
      if (attempt < 5) {  // servidor free do Render pode levar ~1 min para acordar
        retrying = true;
        setWaking(true);
        setTimeout(() => id === reqId.current && load(pg, attempt + 1), 6000);
      } else {
        setWaking(false);
        setError("Não foi possível conectar ao servidor. Tente novamente em instantes.");
      }
    } finally {
      if (id === reqId.current && !retrying) setLoading(false);
    }
  }, [q, group, category, letter, loadMeta]);

  useEffect(() => { const t = setTimeout(() => load(1), 250); return () => clearTimeout(t); }, [load]);

  const filtered = q || group || category || letter;
  const clear = () => { setQ(""); setGroup(""); setCategory(""); setLetter(""); };
  const saved = () => { load(1); loadMeta(); };
  const have = Object.fromEntries(meta.letters.map((l) => [l.letter, l.count]));
  const alphabet = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ", "#"];
  const st = meta.stats;

  return (
    <div className="min-h-screen">
      <header className="hdr">
        <div className="max-w-5xl mx-auto px-4 py-4 flex items-center gap-3">
          <div className="mark" aria-hidden="true">忍</div>
          <div className="flex-1 min-w-0">
            <h1 className="text-lg font-bold tracking-tight leading-tight">Dicionário de Quadrinhos</h1>
            <p className="lbl">The Old Shinobi · EN → PT-BR{st.total_entries != null && ` · ${st.total_entries} termos · ${st.total_categories} categorias · +${st.recent_entries} na semana`}</p>
          </div>
          <button className="btn btn-red" onClick={() => setDlg({})}>+ Novo termo</button>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-4 py-6 space-y-4">
        <section className="panel p-4 space-y-3">
          <div className="flex gap-2">
            <input className="input" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar em inglês, português ou identidade secreta…" aria-label="Buscar termos" />
            {filtered && <button className="btn" onClick={clear}>Limpar</button>}
          </div>
          <div className="flex flex-col md:flex-row gap-3 md:items-center">
            <div className="flex flex-wrap gap-1" role="group" aria-label="Editora">
              {GROUPS.map(([v, l]) => <button key={v} className={`btn ${group === v ? "on" : ""}`} onClick={() => setGroup(v)}>{l}</button>)}
            </div>
            <select className="input md:max-w-xs" value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Categoria">
              <option value="">Todas as categorias</option>
              {meta.cats.map((c) => <option key={c.category} value={c.category}>{c.category} ({c.count})</option>)}
            </select>
          </div>
          <div className="flex flex-wrap gap-1" role="group" aria-label="Letra inicial">
            <button className={`btn letter ${!letter ? "on" : ""}`} style={{ padding: ".35rem .6rem" }} onClick={() => setLetter("")}>A–Z</button>
            {alphabet.map((l) => (
              <button key={l} className={`btn letter ${letter === l ? "on" : ""}`} disabled={!have[l]} title={have[l] ? `${have[l]} termo(s)` : ""} onClick={() => setLetter(letter === l ? "" : l)}>{l}</button>
            ))}
          </div>
        </section>

        <div className="flex items-center justify-between">
          <span className="lbl">{loading && items.length === 0 ? "Carregando…" : `${total} termo(s)${filtered ? " encontrados" : ""}`}</span>
        </div>

        {waking && <div className="alert" role="status">Acordando o servidor (plano gratuito)… isso pode levar até 1 minuto na primeira abertura.</div>}

        {error && (
          <div className="alert flex items-center justify-between gap-3" role="alert">
            <span>{error}</span><button className="btn" onClick={() => load(1)}>Tentar de novo</button>
          </div>
        )}

        <div className="grid gap-3">
          {items.map((t) => <EntryCard key={t.id} t={t} onEdit={(x) => setDlg({ entry: x })} onHistory={setHist} />)}
        </div>

        {!loading && !error && items.length === 0 && (
          <div className="panel p-10 text-center space-y-3">
            <div className="text-4xl" aria-hidden="true">忍</div>
            <p className="font-semibold">Nenhum termo encontrado</p>
            <p className="text-sm t-mut">{filtered ? "Ajuste os filtros ou cadastre este termo." : "O dicionário ainda está vazio."}</p>
            <button className="btn btn-red" onClick={() => setDlg({ prefill: { english_term: q.trim() } })}>+ Adicionar {q.trim() ? `“${q.trim()}”` : "termo"}</button>
          </div>
        )}

        {items.length > 0 && items.length < total && (
          <div className="text-center pt-2">
            <button className="btn" disabled={loading} onClick={() => load(page + 1)}>{loading ? "Carregando…" : `Carregar mais (${total - items.length})`}</button>
          </div>
        )}
      </main>

      {dlg && <EntryDialog entry={dlg.entry} prefill={dlg.prefill} meta={meta} onClose={() => setDlg(null)} onSaved={saved} />}
      {hist && <HistoryDialog entry={hist} onClose={() => setHist(null)} />}
    </div>
  );
}

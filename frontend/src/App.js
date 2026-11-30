import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import axios from "axios";

const API = `${process.env.REACT_APP_BACKEND_URL || ""}/api`;
const BASE_CATS = ["Personagens", "Equipamentos/Itens", "Locais", "Conceitos/Eventos", "Poderes", "Organizações", "Terminologia", "Elementos da História", "Termos de Arte", "Gêneros", "Outros"];
const BASE_PUBS = ["Marvel Comics", "DC Comics", "Image Comics", "Dark Horse Comics", "IDW Publishing", "Vertigo", "Wildstorm", "Mangá", "Quadrinhos Brasileiros", "Independente", "Outros"];
const GROUPS = [["", "Todas"], ["marvel", "Marvel"], ["dc", "DC"], ["others", "Outras"]];
const LABELS = { english_term: "Termo (EN)", portuguese_translation: "Tradução (PT)", category: "Categoria", publisher: "Editora", comic_universe: "Universo", secret_identity: "Identidades", character_version: "Versão do personagem", definition: "Definição", examples: "Exemplos" };
const EMPTY = Object.fromEntries(Object.keys(LABELS).map((k) => [k, ""]));
const SHOWN = 40;

const fmt = (d) => new Date(d).toLocaleString("pt-BR");
const errMsg = (ex, fb) => { const d = ex?.response?.data?.detail; return typeof d === "string" ? d : fb; };
const norm = (s) => (s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[-_]/g, " ").replace(/\s+/g, " ").trim();
const splitIds = (s) => (s ? s.split(/\s*\/\s*/).filter(Boolean) : []);
const letterOf = (t) => { const c = norm(t).charAt(0).toUpperCase(); return /[A-Z]/.test(c) ? c : "#"; };
const uniq = (a) => [...new Set(a.filter(Boolean))].sort((x, y) => x.localeCompare(y, "pt"));

// cores: editoras (discretas) e categorias (tags)
const PAL = ["#facc15", "#fb923c", "#34d399", "#818cf8", "#22d3ee", "#a3e635", "#f472b6", "#c084fc", "#fb7185", "#94a3b8"];
const CAT_KEYS = [["person", 0], ["equip", 1], ["local", 2], ["conceit", 3], ["poder", 4], ["organiza", 5], ["hist", 6], ["arte", 7], ["gener", 8], ["termin", 9]];
const hash = (s) => [...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
const catColor = (c) => { const n = norm(c); const k = CAT_KEYS.find(([p]) => n.includes(p)); return PAL[k ? k[1] : hash(n) % PAL.length]; };
const PUB_KEYS = [[/marvel/, "#ef5350"], [/(^|\W)dc(\W|$)/, "#4c8dff"], [/image/, "#f5a524"], [/dark horse/, "#2dd4bf"], [/idw/, "#a78bfa"], [/vertigo/, "#d46bd0"], [/wildstorm/, "#38bdf8"], [/manga/, "#fb7185"], [/brasil/, "#4ade80"]];
const pubColor = (p) => { const n = norm(p); const k = PUB_KEYS.find(([r]) => r.test(n)); return k ? k[1] : "#9ca3af"; };
const GROUP_COLOR = { marvel: "#ef5350", dc: "#4c8dff", others: "#9ca3af" };
const tint = (c) => ({ color: c, borderColor: c + "66", background: c + "14" });

const inGroup = (p, g) => {
  const n = norm(p);
  const dc = /(^|\W)(dc|vertigo|wildstorm)(\W|$)/.test(n), mv = /marvel/.test(n);
  return g === "dc" ? dc : g === "marvel" ? mv : g === "others" ? !dc && !mv : true;
};
const match = (e, { q, group, category, letter }) => {
  if (group && !inGroup(e.publisher, group)) return false;
  if (category && e.category !== category) return false;
  if (letter && letterOf(e.english_term) !== letter) return false;
  if (q) {
    const hay = norm([e.english_term, e.portuguese_translation, e.secret_identity, e.character_version].join(" "));
    return q.split(" ").every((w) => hay.includes(w));
  }
  return true;
};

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

function EntryDialog({ entry, prefill, addId, lists, onClose, onSaved }) {
  const edit = !!entry?.id;
  const src = entry || prefill || {};
  const [f, setF] = useState(() => Object.fromEntries(Object.keys(EMPTY).map((k) => [k, src[k] || ""])));
  const [ids, setIds] = useState(() => { const a = splitIds(src.secret_identity); return addId ? [...a, ""] : a.length ? a : [""]; });
  const [focusIdx, setFocusIdx] = useState(addId ? ids.length - 1 : -1);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF((p) => ({ ...p, [k]: e.target.value }));
  const isChar = norm(f.category).includes("person") || ids.some((x) => x.trim()) || f.character_version;

  const submit = async (e) => {
    e.preventDefault();
    if (!f.english_term.trim() || !f.portuguese_translation.trim()) return setErr("Preencha o termo em inglês e a tradução.");
    setBusy(true);
    setErr("");
    const body = Object.fromEntries(Object.entries(f).map(([k, v]) => [k, v.trim() || null]));
    body.secret_identity = ids.map((x) => x.trim()).filter(Boolean).join(" / ") || null;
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
              <input autoFocus={!addId} className="input" value={f.english_term} onChange={set("english_term")} placeholder="Ant-Man" />
            </Field>
            <Field label="Tradução em português *" hint="Como deve aparecer na HQ">
              <input className="input" value={f.portuguese_translation} onChange={set("portuguese_translation")} placeholder="Homem-Formiga" />
            </Field>
          </section>

          <section>
            <div className="lbl t-red mb-2">Classificação</div>
            <div className="grid md:grid-cols-3 gap-4">
              <Field label="Categoria">
                <input className="input" list="dl-cats" value={f.category} onChange={set("category")} placeholder="Personagens" />
                <datalist id="dl-cats">{lists.cats.map((c) => <option key={c} value={c} />)}</datalist>
              </Field>
              <Field label="Editora">
                <input className="input" list="dl-pubs" value={f.publisher} onChange={set("publisher")} placeholder="Marvel Comics" />
                <datalist id="dl-pubs">{lists.pubs.map((c) => <option key={c} value={c} />)}</datalist>
              </Field>
              <Field label="Universo">
                <input className="input" list="dl-unis" value={f.comic_universe} onChange={set("comic_universe")} placeholder="Terra-616, DCU…" />
                <datalist id="dl-unis">{lists.unis.map((u) => <option key={u} value={u} />)}</datalist>
              </Field>
            </div>
          </section>

          {isChar ? (
            <section className="space-y-4">
              <div className="lbl t-red">Personagem</div>
              <div>
                <span className="lbl block mb-1">Identidades secretas / nomes reais</span>
                <div className="space-y-2">
                  {ids.map((v, i) => (
                    <div key={i} className="flex gap-2">
                      <input autoFocus={focusIdx === i} className="input" value={v} placeholder={i === 0 ? "Hank Pym" : "Scott Lang"} onChange={(e) => setIds((p) => p.map((x, j) => (j === i ? e.target.value : x)))} />
                      {ids.length > 1 && <button type="button" className="btn" aria-label="Remover identidade" onClick={() => setIds((p) => p.filter((_, j) => j !== i))}>×</button>}
                    </div>
                  ))}
                </div>
                <button type="button" className="btn mt-2" onClick={() => { setFocusIdx(ids.length); setIds((p) => [...p, ""]); }}>+ Adicionar identidade</button>
                <span className="block text-xs t-mut mt-1">Várias identidades ficam no mesmo termo (ex.: Hank Pym, Scott Lang, Eric O’Grady).</span>
              </div>
              <Field label="Versão" hint="Ex.: Primeira encarnação, Ultimate, Anos 90">
                <input className="input" value={f.character_version} onChange={set("character_version")} />
              </Field>
            </section>
          ) : (
            <p className="text-xs t-mut">Escolha a categoria “Personagens” para informar identidades e versão.</p>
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
  const [open, setOpen] = useState(false);
  const copy = () => navigator.clipboard?.writeText(t.portuguese_translation).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1200); });
  const ids = splitIds(t.secret_identity);
  const pc = t.publisher ? pubColor(t.publisher) : "#3a3a3f";
  return (
    <article className="panel card" style={{ borderLeftColor: pc }}>
      <div className="flex justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-sm t-mut leading-tight break-words">{t.english_term}</h3>
          <p className="text-lg font-bold leading-snug break-words">{t.portuguese_translation}</p>
        </div>
        <div className="flex gap-1 shrink-0 items-start">
          <button className="btn btn-sm" onClick={copy} title="Copiar tradução">{copied ? "✓" : "Copiar"}</button>
          <button className="btn btn-sm" onClick={() => onEdit(t)}>Editar</button>
          <button className="btn btn-sm" onClick={() => onHistory(t)} title="Histórico">v{t.version || 1}</button>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-1.5 mt-2">
        {t.publisher && <span className="pub" style={{ color: pc }}><i style={{ background: pc }} />{t.publisher}</span>}
        {t.category && <span className="tag" style={tint(catColor(t.category))}>{t.category}</span>}
        {t.comic_universe && <span className="chip">{t.comic_universe}</span>}
      </div>
      {(ids.length > 0 || t.character_version || norm(t.category).includes("person")) && (
        <div className="flex flex-wrap items-center gap-1.5 mt-2">
          {ids.map((i) => <span key={i} className="chip chip-id">{i}</span>)}
          {(ids.length > 0 || norm(t.category).includes("person")) && <button type="button" className="chip chip-add" title="Adicionar outra identidade secreta" aria-label="Adicionar identidade secreta" onClick={() => onEdit(t, true)}>+</button>}
          {t.character_version && <span className="text-xs t-mut">{t.character_version}</span>}
        </div>
      )}
      {(t.definition || t.examples) && (
        <p className={`text-sm mt-2 cursor-pointer ${open ? "" : "line-clamp-2"}`} onClick={() => setOpen(!open)} title="Clique para expandir">
          {t.definition}{t.examples && <span className="t-mut italic"> {t.definition ? "— " : ""}{t.examples}</span>}
        </p>
      )}
    </article>
  );
}

export default function App() {
  const [all, setAll] = useState([]);
  const [q, setQ] = useState("");
  const [group, setGroup] = useState("");
  const [category, setCategory] = useState("");
  const [letter, setLetter] = useState("");
  const [shown, setShown] = useState(SHOWN);
  const [loading, setLoading] = useState(true);
  const [waking, setWaking] = useState(false);
  const [error, setError] = useState("");
  const [dlg, setDlg] = useState(null);
  const [hist, setHist] = useState(null);
  const alive = useRef(true);

  // Carrega o dicionário inteiro uma vez; filtros e busca rodam no navegador (rápido e sem depender do servidor)
  const fetchAll = useCallback(async (attempt = 0) => {
    let retrying = false;
    setLoading(true);
    setError("");
    try {
      let list = [], pg = 1, total = Infinity;
      while (list.length < total && pg <= 100) {
        const { data } = await axios.get(`${API}/dictionary/search`, { timeout: 40000, params: { page: pg, per_page: 100 } });
        total = data.total;
        if (!data.entries.length) break;
        list = list.concat(data.entries);
        pg++;
      }
      if (!alive.current) return;
      setAll(list.filter((e) => !e.is_deleted).map(({ history, ...e }) => e).sort((a, b) => a.english_term.localeCompare(b.english_term, "pt", { sensitivity: "base" })));
      setWaking(false);
    } catch {
      if (!alive.current) return;
      if (attempt < 5) { // servidor free do Render pode levar ~1 min para acordar
        retrying = true;
        setWaking(true);
        setTimeout(() => alive.current && fetchAll(attempt + 1), 6000);
      } else {
        setWaking(false);
        setError("Não foi possível conectar ao servidor. Tente novamente em instantes.");
      }
    } finally {
      if (alive.current && !retrying) setLoading(false);
    }
  }, []);

  useEffect(() => { alive.current = true; fetchAll(); return () => { alive.current = false; }; }, [fetchAll]);
  useEffect(() => setShown(SHOWN), [q, group, category, letter]);

  const f = { q: norm(q), group, category, letter };
  const list = useMemo(() => all.filter((e) => match(e, f)), [all, q, group, category, letter]); // eslint-disable-line react-hooks/exhaustive-deps
  const counts = useMemo(() => {
    const g = {}, c = {}, l = {};
    GROUPS.forEach(([v]) => { g[v] = all.filter((e) => match(e, { ...f, group: v })).length; });
    all.forEach((e) => {
      if (match(e, { ...f, category: "" }) && e.category) c[e.category] = (c[e.category] || 0) + 1;
      if (match(e, { ...f, letter: "" })) { const x = letterOf(e.english_term); l[x] = (l[x] || 0) + 1; }
    });
    return { g, c, l };
  }, [all, q, group, category, letter]); // eslint-disable-line react-hooks/exhaustive-deps

  const allCats = useMemo(() => uniq(all.map((e) => e.category)), [all]);
  const lists = useMemo(() => ({ cats: uniq([...BASE_CATS, ...allCats]), pubs: uniq([...BASE_PUBS, ...all.map((e) => e.publisher)]), unis: uniq(all.map((e) => e.comic_universe)) }), [all, allCats]);
  const filtered = q || group || category || letter;
  const clear = () => { setQ(""); setGroup(""); setCategory(""); setLetter(""); };
  const alphabet = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ", "#"];

  return (
    <div className="min-h-screen">
      <header className="hdr">
        <div className="max-w-6xl mx-auto px-4 py-4 flex items-center gap-3">
          <div className="mark" aria-hidden="true">忍</div>
          <div className="flex-1 min-w-0">
            <h1 className="text-lg font-bold tracking-tight leading-tight">Dicionário de Quadrinhos</h1>
            <p className="lbl">The Old Shinobi · EN → PT-BR{all.length > 0 && ` · ${all.length} termos · ${allCats.length} categorias`}</p>
          </div>
          <button className="btn btn-red" onClick={() => setDlg({})}>+ Novo termo</button>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 py-6 space-y-4">
        <section className="panel p-4 space-y-3">
          <div className="flex gap-2">
            <input className="input" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar em inglês, português ou identidade (ignora acentos e hífens)…" aria-label="Buscar termos" />
            {filtered && <button className="btn" onClick={clear}>Limpar</button>}
          </div>
          <div className="flex flex-wrap gap-1" role="group" aria-label="Editora">
            {GROUPS.map(([v, l]) => {
              const c = GROUP_COLOR[v], on = group === v;
              if (!c) return <button key={v} className={`btn ${on ? "on" : ""}`} onClick={() => setGroup(v)}>{l} · {counts.g[v] ?? 0}</button>;
              return (
                <button key={v} className="btn btn-pub" aria-pressed={on} style={on ? { color: c, borderColor: c, background: c + "1f" } : { borderColor: c + "40" }} onClick={() => setGroup(on ? "" : v)}>
                  <i style={{ background: c }} />{l} · {counts.g[v] ?? 0}
                </button>
              );
            })}
          </div>
          {allCats.length > 0 && (
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Categoria">
              {allCats.map((c) => {
                const on = category === c, n = counts.c[c] || 0;
                return <button key={c} className="tag tag-btn" disabled={!n && !on} style={on ? { background: catColor(c), borderColor: catColor(c), color: "#0b0b0c" } : tint(catColor(c))} onClick={() => setCategory(on ? "" : c)}>{c} · {n}</button>;
              })}
            </div>
          )}
          <div className="flex flex-wrap gap-1" role="group" aria-label="Letra inicial">
            <button className={`btn letter ${!letter ? "on" : ""}`} style={{ padding: ".35rem .6rem" }} onClick={() => setLetter("")}>A–Z</button>
            {alphabet.map((l) => (
              <button key={l} className={`btn letter ${letter === l ? "on" : ""}`} disabled={!counts.l[l] && letter !== l} title={counts.l[l] ? `${counts.l[l]} termo(s)` : ""} onClick={() => setLetter(letter === l ? "" : l)}>{l}</button>
            ))}
          </div>
        </section>

        <span className="lbl block">{loading ? "Carregando…" : `${list.length} termo(s)${filtered ? " encontrados" : ""}`}</span>

        {waking && <div className="alert" role="status">Acordando o servidor (plano gratuito)… isso pode levar até 1 minuto na primeira abertura.</div>}
        {error && (
          <div className="alert flex items-center justify-between gap-3" role="alert">
            <span>{error}</span><button className="btn" onClick={() => fetchAll()}>Tentar de novo</button>
          </div>
        )}

        <div className="grid gap-3 md:grid-cols-2">
          {list.slice(0, shown).map((t) => <EntryCard key={t.id} t={t} onEdit={(x, addId) => setDlg({ entry: x, addId })} onHistory={setHist} />)}
        </div>

        {!loading && !error && list.length === 0 && (
          <div className="panel p-10 text-center space-y-3">
            <div className="text-4xl" aria-hidden="true">忍</div>
            <p className="font-semibold">Nenhum termo encontrado</p>
            <p className="text-sm t-mut">{filtered ? "Ajuste os filtros ou cadastre este termo." : "O dicionário ainda está vazio."}</p>
            <button className="btn btn-red" onClick={() => setDlg({ prefill: { english_term: q.trim() } })}>+ Adicionar {q.trim() ? `“${q.trim()}”` : "termo"}</button>
          </div>
        )}

        {list.length > shown && (
          <div className="text-center pt-2">
            <button className="btn" onClick={() => setShown(shown + SHOWN)}>Mostrar mais ({list.length - shown})</button>
          </div>
        )}
      </main>

      {dlg && <EntryDialog entry={dlg.entry} prefill={dlg.prefill} addId={dlg.addId} lists={lists} onClose={() => setDlg(null)} onSaved={() => fetchAll()} />}
      {hist && <HistoryDialog entry={hist} onClose={() => setHist(null)} />}
    </div>
  );
}

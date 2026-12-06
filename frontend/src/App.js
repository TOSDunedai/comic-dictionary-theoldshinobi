import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import axios from "axios";

const API = `${process.env.REACT_APP_BACKEND_URL || ""}/api`;

// ---- listas fixas (devem ser iguais às do backend) ----
const PUBS = ["Marvel", "DC", "Image", "Boom Studios", "Dark Horse", "Outros"];
const PUB_COLOR = { Marvel: "#ef5350", DC: "#4c8dff", Image: "#f5a524", "Boom Studios": "#a78bfa", "Dark Horse": "#2dd4bf", Outros: "#9ca3af" };
const CATS = [
  ["Personagens", "Heróis, vilões, entidades e codinomes"],
  ["Lugares", "Cidades, planetas, dimensões e edifícios"],
  ["Itens e Equipamentos", "Armas, artefatos, armaduras e veículos"],
  ["Grupos e Organizações", "Equipes, agências, sociedades e facções"],
  ["Poderes e Habilidades", "Poderes, técnicas, magias e capacidades"],
  ["Espécies e Criaturas", "Raças, espécies alienígenas e monstros"],
  ["Tecnologia e Ciência", "Tecnologias, experimentos e conceitos científicos"],
  ["Eventos e Fenômenos", "Guerras, crises, acontecimentos e fenômenos"],
  ["Conceitos e Terminologia", "Conceitos cosmológicos, expressões e termos específicos"],
  ["Documentos e Idiomas", "Livros, registros, línguas e sistemas de escrita"],
];
const CAT_NAMES = CATS.map(([n]) => n);
const CAT_DESC = Object.fromEntries(CATS);
const PAL = ["#facc15", "#fb923c", "#34d399", "#818cf8", "#22d3ee", "#a3e635", "#f472b6", "#c084fc", "#fb7185", "#94a3b8"];
const catColor = (c) => PAL[CAT_NAMES.indexOf(c)] || "#9ca3af";
const FIELDS = ["english_term", "portuguese_translation", "category", "publisher", "comic_universe", "definition", "examples"];
const LABELS = { english_term: "Termo (EN)", portuguese_translation: "Tradução (PT)", category: "Categoria", publisher: "Editora", comic_universe: "Universo", secret_identity: "Identidades", identities: "Identidades", character_version: "Versão do personagem", definition: "Definição", examples: "Exemplos" };
const SHOWN = 40;

const fmt = (d) => new Date(d).toLocaleString("pt-BR");
const errMsg = (ex, fb) => { const d = ex?.response?.data?.detail; return typeof d === "string" ? d : fb; };
const norm = (s) => (s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[-_]/g, " ").replace(/\s+/g, " ").trim();
const splitIds = (s) => (s ? s.split(/\s*\/\s*/).filter(Boolean) : []);
const letterOf = (t) => { const c = norm(t).charAt(0).toUpperCase(); return /[A-Z]/.test(c) ? c : "#"; };
const uniq = (a) => [...new Set(a.filter(Boolean))].sort((x, y) => x.localeCompare(y, "pt"));
const tint = (c) => ({ color: c, borderColor: c + "66", background: c + "14" });
const blankId = () => ({ name: "", version: "", current: false, definition: "", open: false });

// autor (nome livre, lembrado neste navegador) para o histórico
const getAuthor = () => { try { return localStorage.getItem("autor") || ""; } catch (e) { return ""; } };
const saveAuthor = (a) => { try { localStorage.setItem("autor", a); } catch (e) { /* sem armazenamento */ } };
const askAuthor = () => {
  let a = getAuthor();
  if (!a) { a = (window.prompt("Seu nome (aparece no histórico das alterações):") || "").trim(); if (a) saveAuthor(a); }
  return a;
};

// painel de qualidade: pontos da base que merecem atenção
const dupKey = (items) => items.map((x) => x.id).sort().join("|");
const computeQuality = (all, ignored = []) => {
  const g = {}, ign = new Set(ignored);
  all.forEach((e) => { const k = norm(e.english_term) + "|" + e._pub; (g[k] = g[k] || []).push(e); });
  const grupos = Object.values(g).filter((x) => x.length > 1).map((items) => ({ items, key: dupKey(items), diffPT: uniq(items.map((x) => x.portuguese_translation)).length > 1 }));
  const dups = grupos.filter((x) => !ign.has(x.key));
  const dupsIgn = grupos.filter((x) => ign.has(x.key));
  const semCat = all.filter((e) => !e._cat);
  const semPub = all.filter((e) => !e._pub);
  const semId = all.filter((e) => e._cat === "Personagens" && e._ids.length === 0);
  const semDef = all.filter((e) => !e.definition && !e._ids.some((i) => i.definition));
  return { dups, dupsIgn, semCat, semPub, semId, semDef, total: dups.length + semCat.length + semPub.length + semId.length };
};

// exportação
const csvCell = (v) => `"${String(v == null ? "" : v).replace(/"/g, '""').replace(/\r?\n/g, " ")}"`;
const toCsv = (all) => {
  const head = ["Termo (EN)", "Tradução (PT)", "Editora", "Categoria", "Universo", "Identidades", "Detalhes das identidades", "Definição", "Exemplos", "Versão", "Atualizado em"];
  const rows = all.map((e) => [
    e.english_term, e.portuguese_translation, e.publisher, e.category, e.comic_universe,
    e._ids.map((i) => `${i.current ? "★ " : ""}${i.name}${i.version ? " → " + i.version : ""}`).join(" | "),
    e._ids.filter((i) => i.definition).map((i) => `${i.name}: ${i.definition}`).join(" | "),
    e.definition, e.examples, e.version || 1, e.updated_at ? fmt(e.updated_at) : "",
  ]);
  return "\ufeff" + [head, ...rows].map((r) => r.map(csvCell).join(";")).join("\r\n");
};
const baixar = (nome, texto, tipo) => {
  const url = URL.createObjectURL(new Blob([texto], { type: tipo }));
  const a = document.createElement("a");
  a.href = url; a.download = nome;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
const hoje = () => new Date().toISOString().slice(0, 10);

// valores antigos -> sugestão da lista fixa ("" = não dá para decidir sozinho)
const PUB_RULES = [[/marvel/, "Marvel"], [/(^|\W)(dc|vertigo|wildstorm)(\W|$)/, "DC"], [/image/, "Image"], [/boom/, "Boom Studios"], [/dark horse/, "Dark Horse"]];
const suggestPub = (p) => { if (!p) return ""; if (PUBS.includes(p)) return p; const r = PUB_RULES.find(([x]) => x.test(norm(p))); return r ? r[1] : "Outros"; };
const CAT_RULES = [["person", "Personagens"], ["loca", "Lugares"], ["lugar", "Lugares"], ["equip", "Itens e Equipamentos"], ["iten", "Itens e Equipamentos"], ["item", "Itens e Equipamentos"], ["organiza", "Grupos e Organizações"], ["grupo", "Grupos e Organizações"], ["equipe", "Grupos e Organizações"], ["poder", "Poderes e Habilidades"], ["habilid", "Poderes e Habilidades"], ["especie", "Espécies e Criaturas"], ["criatura", "Espécies e Criaturas"], ["tecnolog", "Tecnologia e Ciência"], ["cienc", "Tecnologia e Ciência"], ["evento", "Eventos e Fenômenos"], ["fenomen", "Eventos e Fenômenos"], ["conceit", "Conceitos e Terminologia"], ["termin", "Conceitos e Terminologia"], ["document", "Documentos e Idiomas"], ["idioma", "Documentos e Idiomas"], ["lingua", "Documentos e Idiomas"]];
const suggestCat = (c) => {
  if (!c) return "";
  if (CAT_NAMES.includes(c)) return c;
  const n = norm(c), hit = new Set(CAT_RULES.filter(([k]) => n.includes(k)).map(([, v]) => v));
  return hit.size === 1 ? [...hit][0] : "";
};

// identidades: usa o campo novo; entradas antigas são convertidas na leitura
const getIds = (t) => {
  if (t.identities?.length) return t.identities.map((i) => ({ name: i.name, version: i.version || "", current: !!i.current, definition: i.definition || "" }));
  return splitIds(t.secret_identity).map((n, i) => ({ name: n, version: i === 0 ? t.character_version || "" : "", current: false, definition: "" }));
};
const decorate = ({ history, ...e }) => {
  const ids = getIds(e);
  return { ...e, _pub: suggestPub(e.publisher), _cat: suggestCat(e.category), _ids: ids, _hay: norm([e.english_term, e.portuguese_translation, ...ids.map((i) => `${i.name} ${i.version} ${i.definition}`)].join(" ")) };
};
// une as identidades do termo principal com as dos termos absorvidos (sem repetir nomes; só um "atual")
const mergeIds = (t, srcs) => {
  const out = [], idx = {};
  const add = (i) => {
    const k = norm(i.name);
    if (!k) return;
    if (k in idx) {
      const o = out[idx[k]];
      if (!o.version && i.version) o.version = i.version;
      if (!o.definition && i.definition) o.definition = i.definition;
      if (i.current && !out.some((x) => x.current)) o.current = true;
    } else { idx[k] = out.length; out.push({ ...i }); }
  };
  t._ids.forEach(add);
  srcs.forEach((x) => x._ids.forEach(add));
  let seen = false;
  out.forEach((i) => { if (i.current) { if (seen) i.current = false; seen = true; } });
  return out;
};
const match = (e, { q, group, category, letter }) => {
  if (group && e._pub !== group) return false;
  if (category && (category === "__none" ? e._cat : e._cat !== category)) return false;
  if (letter && letterOf(e.english_term) !== letter) return false;
  return !q || q.split(" ").every((w) => e._hay.includes(w));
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
  const [f, setF] = useState(() => ({ ...Object.fromEntries(FIELDS.map((k) => [k, src[k] || ""])), category: suggestCat(src.category), publisher: suggestPub(src.publisher) }));
  const [ids, setIds] = useState(() => { const a = getIds(src); const rows = a.length ? a.map((r) => ({ ...r, open: !!r.definition })) : [blankId()]; return addId ? [...rows, blankId()] : rows; });
  const [focusIdx] = useState(addId ? ids.length - 1 : -1);
  const [author, setAuthor] = useState(getAuthor);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF((p) => ({ ...p, [k]: e.target.value }));
  const setRow = (i, patch) => setIds((p) => p.map((r, j) => (j === i ? { ...r, ...patch } : patch.current ? { ...r, current: false } : r)));
  const isChar = f.category === "Personagens" || ids.some((r) => r.name.trim());
  const oldCat = src.category && !CAT_NAMES.includes(src.category) ? src.category : "";
  const oldPub = src.publisher && !PUBS.includes(src.publisher) ? src.publisher : "";

  const submit = async (e) => {
    e.preventDefault();
    if (!f.english_term.trim() || !f.portuguese_translation.trim()) return setErr("Preencha o termo em inglês e a tradução.");
    if (!f.category) return setErr("Escolha a categoria.");
    if (!f.publisher) return setErr("Escolha a editora.");
    setBusy(true);
    setErr("");
    const body = Object.fromEntries(FIELDS.map((k) => [k, f[k].trim() || null]));
    const rows = ids.filter((r) => r.name.trim()).map((r) => ({ name: r.name.trim(), version: r.version.trim() || null, current: r.current, definition: r.definition.trim() || null }));
    body.identities = rows.length ? rows : null;
    body.secret_identity = rows.map((r) => r.name).join(" / ") || null;
    body.character_version = rows.length ? null : src.character_version || null;
    saveAuthor(author.trim());
    if (author.trim()) body.author = author.trim();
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
              <Field label="Categoria *" hint={CAT_DESC[f.category] || (oldCat ? `Valor antigo: “${oldCat}”. Escolha a categoria correta.` : "Escolha a que melhor descreve o termo.")}>
                <select className="input" value={f.category} onChange={set("category")}>
                  <option value="">Selecione…</option>
                  {CATS.map(([n]) => <option key={n}>{n}</option>)}
                </select>
              </Field>
              <Field label="Editora *" hint={oldPub && f.publisher ? `Valor antigo: “${oldPub}”.` : ""}>
                <select className="input" value={f.publisher} onChange={set("publisher")}>
                  <option value="">Selecione…</option>
                  {PUBS.map((n) => <option key={n}>{n}</option>)}
                </select>
              </Field>
              <Field label="Universo">
                <input className="input" list="dl-unis" value={f.comic_universe} onChange={set("comic_universe")} placeholder="Terra-616, DCU…" />
                <datalist id="dl-unis">{lists.unis.map((u) => <option key={u} value={u} />)}</datalist>
              </Field>
            </div>
          </section>

          {isChar ? (
            <section>
              <div className="lbl t-red mb-2">Identidades e versões</div>
              <div className="space-y-2">
                {ids.map((r, i) => (
                  <div key={i} className="panel p-2 space-y-2">
                    <div className="flex flex-wrap gap-2 items-center">
                      <button type="button" className={`btn star ${r.current ? "on-star" : ""}`} aria-pressed={r.current} title={r.current ? "É o atual (clique para desmarcar)" : "Marcar como atual"} onClick={() => setRow(i, { current: !r.current })}>★</button>
                      <input autoFocus={focusIdx === i} className="input flex-1" style={{ minWidth: "10rem" }} value={r.name} placeholder={i === 0 ? "Nome (ex.: Hank Pym)" : "Nome (ex.: Scott Lang)"} onChange={(e) => setRow(i, { name: e.target.value })} />
                      <input className="input flex-1" style={{ minWidth: "10rem" }} value={r.version} placeholder="Versão (ex.: Primeira encarnação)" onChange={(e) => setRow(i, { version: e.target.value })} />
                      <button type="button" className="btn btn-sm" aria-expanded={r.open} onClick={() => setRow(i, { open: !r.open })}>{r.open ? "▾" : "▸"} detalhes{!r.open && r.definition.trim() ? " ●" : ""}</button>
                      {ids.length > 1 && <button type="button" className="btn" aria-label="Remover identidade" onClick={() => setIds((p) => p.filter((_, j) => j !== i))}>×</button>}
                    </div>
                    {r.open && <textarea className="input" rows={3} value={r.definition} placeholder="Detalhes e definição desta identidade (aparecem na aba dela no card)" onChange={(e) => setRow(i, { definition: e.target.value })} />}
                  </div>
                ))}
              </div>
              <button type="button" className="btn mt-2" onClick={() => setIds((p) => [...p, blankId()])}>+ Adicionar identidade</button>
              <p className="text-xs t-mut mt-2">Cada identidade tem sua versão e seus detalhes, que aparecem na aba dela no card. A estrela ★ marca quem é o atual (só um por termo).</p>
            </section>
          ) : (
            <p className="text-xs t-mut">Escolha a categoria “Personagens” para informar identidades e versões.</p>
          )}

          <section className="space-y-4">
            <div className="lbl t-red">Detalhes (opcional)</div>
            <Field label="Definição"><textarea className="input" value={f.definition} onChange={set("definition")} rows={2} /></Field>
            <Field label="Exemplos de uso"><textarea className="input" value={f.examples} onChange={set("examples")} rows={2} /></Field>
          </section>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2 px-5 py-3 border-t-line">
          <input className="input mr-auto" style={{ maxWidth: "15rem" }} value={author} onChange={(e) => setAuthor(e.target.value)} placeholder="Seu nome (vai para o histórico)" aria-label="Seu nome" />
          <button type="button" className="btn" onClick={onClose}>Cancelar</button>
          <button className="btn btn-red" disabled={busy}>{busy ? "Salvando…" : edit ? "Salvar alterações" : "Adicionar termo"}</button>
        </div>
      </form>
    </Modal>
  );
}

function GuideDialog({ onClose }) {
  return (
    <Modal title="Guia de categorias" onClose={onClose}>
      <div className="p-5 space-y-3">
        {CATS.map(([n, d]) => (
          <div key={n} className="flex flex-col sm:flex-row sm:items-baseline gap-1 sm:gap-3">
            <span className="tag shrink-0" style={tint(catColor(n))}>{n}</span>
            <span className="text-sm t-mut">{d}</span>
          </div>
        ))}
      </div>
    </Modal>
  );
}

function OrganizeDialog({ all, onClose, onDone }) {
  const [pick, setPick] = useState({});
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const rows = useMemo(() => {
    const out = [];
    [["publisher", PUBS, suggestPub, "Editora"], ["category", CAT_NAMES, suggestCat, "Categoria"]].forEach(([field, fixed, sug, label]) => {
      const m = {};
      all.forEach((e) => { const v = e[field] || ""; if ((v && !fixed.includes(v)) || (!v && field === "publisher")) m[v] = (m[v] || 0) + 1; });
      Object.entries(m).forEach(([old, n]) => out.push({ key: `${field}|${old}`, field, label, old, n, sug: sug(old), fixed }));
    });
    return out;
  }, [all]);
  const noCat = all.filter((e) => !e.category).length;
  const val = (r) => pick[r.key] ?? r.sug;

  const apply = async () => {
    setBusy(true);
    setMsg("");
    let n = 0;
    try {
      for (const r of rows) {
        const to = val(r);
        if (!to) continue;
        const { data } = await axios.post(`${API}/dictionary/remap`, { field: r.field, old: r.old, new: to });
        n += data.updated;
      }
      setMsg(`${n} termo(s) atualizados.`);
      onDone();
    } catch (ex) { setMsg(errMsg(ex, "Não foi possível aplicar.")); }
    setBusy(false);
  };

  return (
    <Modal title="Organizar editoras e categorias" onClose={onClose} wide>
      <div className="p-5 space-y-4 max-h-[70vh] overflow-y-auto">
        {msg && <div className="alert" role="status">{msg}</div>}
        {rows.length === 0 ? <p className="text-sm">Tudo organizado ✓ — nenhum valor antigo restante.</p> : (
          <>
            <p className="text-sm t-mut">Cada valor antigo abaixo será trocado em <b>todos</b> os termos que o usam. Já deixei uma sugestão; ajuste se precisar. Em “decidir depois”, nada é alterado.</p>
            {rows.map((r) => (
              <div key={r.key} className="flex flex-wrap items-center gap-2 border-b-line pb-3">
                <span className="lbl w-20">{r.label}</span>
                <span className="chip">{r.old || "(sem editora)"} · {r.n}</span>
                <span className="t-mut">→</span>
                <select className="input flex-1" style={{ minWidth: "12rem" }} value={val(r)} onChange={(e) => setPick((p) => ({ ...p, [r.key]: e.target.value }))}>
                  <option value="">— decidir depois —</option>
                  {r.fixed.map((n) => <option key={n}>{n}</option>)}
                </select>
                {!r.sug && r.old && <span className="text-xs t-mut w-full">Sem sugestão automática (pode ser ambíguo): se os termos se dividem entre categorias, deixe para decidir um a um pelo filtro “A organizar”.</span>}
              </div>
            ))}
          </>
        )}
        {noCat > 0 && <p className="text-xs t-mut">{noCat} termo(s) sem categoria: use o filtro “A organizar” na lista e escolha a categoria de cada um.</p>}
      </div>
      <div className="flex justify-end gap-2 px-5 py-3 border-t-line">
        <button className="btn" onClick={onClose}>Fechar</button>
        {rows.length > 0 && <button className="btn btn-red" disabled={busy} onClick={apply}>{busy ? "Aplicando…" : "Aplicar trocas"}</button>}
      </div>
    </Modal>
  );
}

const RESTORABLE = ["english_term", "portuguese_translation", "category", "publisher", "comic_universe", "definition", "examples", "character_version"];

function HistoryDialog({ entry, onClose, onRestored }) {
  const [h, setH] = useState(null);
  const [tick, setTick] = useState(0);
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    axios.get(`${API}/dictionary/${entry.id}/history`).then((r) => setH(r.data.history || [])).catch(() => setH([]));
  }, [entry.id, tick]);
  const ACT = { created: "Criado", updated: "Alterado", deleted: "Excluído", restored: "Restaurado" };
  const canRestore = (x) => x.action === "updated" && (RESTORABLE.includes(x.field) || (x.field === "identities" && "old_raw" in x));

  const restore = async (x) => {
    if (!window.confirm(`Voltar “${LABELS[x.field] || x.field}” para o valor anterior?\n\n${x.old_value == null ? "(vazio)" : x.old_value}`)) return;
    setBusy(true);
    setMsg("");
    const body = x.field === "identities" ? { identities: x.old_raw } : { [x.field]: x.old_value };
    const a = askAuthor();
    if (a) body.author = a;
    try {
      await axios.put(`${API}/dictionary/${entry.id}`, body);
      setMsg("Valor restaurado. A restauração também fica registrada no histórico.");
      setTick((t) => t + 1);
      onRestored();
    } catch (ex) { setMsg(errMsg(ex, "Não foi possível restaurar.")); }
    setBusy(false);
  };

  return (
    <Modal title={`Histórico · ${entry.english_term}`} onClose={onClose}>
      <div className="p-5 space-y-4 max-h-[70vh] overflow-y-auto">
        {msg && <div className="alert" role="status">{msg}</div>}
        {h === null ? <p className="t-mut text-sm">Carregando…</p> : h.length === 0 ? <p className="t-mut text-sm">Sem histórico.</p> :
          [...h].reverse().map((x, i) => (
            <div key={i} className="hist">
              <div className="flex flex-wrap gap-x-3 items-baseline">
                <b className="text-sm">{ACT[x.action] || x.action}{x.field && ` · ${LABELS[x.field] || x.field}`}</b>
                <span className="lbl">{fmt(x.timestamp)}{x.author ? ` · ${x.author}` : ""}</span>
              </div>
              {x.action === "updated" && (
                <div className="mt-1 text-sm space-y-1">
                  <div className="diff-old">− {x.old_value ?? "(vazio)"}</div>
                  <div className="diff-new">+ {x.new_value ?? "(vazio)"}</div>
                </div>
              )}
              {canRestore(x) && <button className="btn btn-sm mt-1" disabled={busy} onClick={() => restore(x)}>↶ Restaurar valor anterior</button>}
            </div>
          ))}
      </div>
    </Modal>
  );
}

function MergeDialog({ target, all, onClose, onDone }) {
  const key = norm(target.english_term);
  const [base, setBase] = useState(target);
  const [srcs, setSrcs] = useState(() => all.filter((e) => e.id !== target.id && norm(e.english_term) === key));
  const [off, setOff] = useState(() => Object.fromEntries(all.filter((e) => e.id !== target.id && norm(e.english_term) === key && e._pub !== target._pub).map((e) => [e.id, true])));
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const chosen = srcs.filter((x) => !off[x.id]);
  const ids = mergeIds(base, chosen);
  const found = useMemo(() => {
    const w = norm(q);
    if (!w) return [];
    return all.filter((e) => e.id !== target.id && !srcs.some((x) => x.id === e.id) && w.split(" ").every((p) => e._hay.includes(p))).slice(0, 6);
  }, [q, all, target.id, srcs]);
  const diffPT = uniq(chosen.map((x) => x.portuguese_translation).filter((x) => x !== base.portuguese_translation));
  const diffMeta = chosen.some((x) => x._pub !== base._pub || x._cat !== base._cat);

  const run = async () => {
    setBusy(true);
    setMsg("");
    const pick = (k) => base[k] || chosen.map((x) => x[k]).find(Boolean) || null;
    const rows = ids.map((i) => ({ name: i.name, version: i.version || null, current: i.current, definition: i.definition || null }));
    const body = {
      english_term: base.english_term, portuguese_translation: base.portuguese_translation,
      category: base.category || null, publisher: base.publisher || null,
      comic_universe: pick("comic_universe"), definition: pick("definition"), examples: pick("examples"),
      identities: rows.length ? rows : null, secret_identity: rows.map((r) => r.name).join(" / ") || null, character_version: null,
    };
    const autor = askAuthor();
    if (autor) body.author = autor;
    try { await axios.put(`${API}/dictionary/${base.id}`, body, { params: { ignore: chosen.map((x) => x.id).join(",") } }); }
    catch (ex) { setMsg(errMsg(ex, "Não foi possível atualizar o termo principal.")); setBusy(false); return; }
    // guarda o resultado já gravado: se algum DELETE falhar, uma nova tentativa parte daqui (não perde nada)
    setBase({ ...base, ...body, _ids: ids });
    const failed = [];
    for (const x of chosen) { try { await axios.delete(`${API}/dictionary/${x.id}`, { params: { author: autor || undefined } }); } catch { failed.push(x); } }
    onDone();
    if (failed.length) { setSrcs(failed); setOff({}); setMsg(`Identidades unidas, mas ${failed.length} termo(s) não puderam ser removidos. Clique em Mesclar de novo.`); setBusy(false); }
    else onClose();
  };

  const idLine = (x) => x._ids.map((i) => i.name + (i.version ? ` → ${i.version}` : "")).join(" · ") || "sem identidades";
  return (
    <Modal title="Mesclar termos" onClose={onClose} wide>
      <div className="p-5 space-y-5 max-h-[72vh] overflow-y-auto">
        {msg && <div className="alert" role="alert">{msg}</div>}
        <div>
          <div className="lbl t-red mb-1">Termo principal (este card é mantido)</div>
          <p className="font-semibold">{target.english_term} <span className="t-mut">→</span> {base.portuguese_translation}</p>
        </div>

        <div>
          <div className="lbl t-red mb-2">Termos que serão absorvidos e removidos</div>
          <div className="space-y-2">
            {srcs.length === 0 && <p className="text-sm t-mut">Nenhum termo igual encontrado. Use a busca abaixo para adicionar.</p>}
            {srcs.map((x) => (
              <label key={x.id} className="flex gap-3 items-start panel p-2 cursor-pointer">
                <input type="checkbox" className="mt-1" checked={!off[x.id]} onChange={() => setOff((p) => ({ ...p, [x.id]: !p[x.id] }))} />
                <span className="text-sm min-w-0">
                  <b>{x.english_term}</b> <span className="t-mut">→</span> {x.portuguese_translation}
                  <span className="block t-mut text-xs">{[x._pub, x._cat].filter(Boolean).join(" · ")} · {idLine(x)}</span>
                </span>
              </label>
            ))}
          </div>
          <input className="input mt-3" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar outro termo para adicionar à mesclagem…" aria-label="Buscar termo para mesclar" />
          {found.map((x) => (
            <button key={x.id} type="button" className="btn w-full text-left mt-1" onClick={() => { setSrcs((p) => [...p, x]); setQ(""); }}>
              + {x.english_term} → {x.portuguese_translation} <span className="t-mut">· {idLine(x)}</span>
            </button>
          ))}
        </div>

        {(diffPT.length > 0 || diffMeta) && (
          <div className="alert text-xs space-y-1">
            {diffPT.length > 0 && <p>Traduções diferentes ({diffPT.join(", ")}): será mantida a do termo principal, “{base.portuguese_translation}”.</p>}
            {diffMeta && <p>Editora ou categoria diferentes: valem as do termo principal.</p>}
          </div>
        )}

        <div>
          <div className="lbl t-red mb-2">Resultado: {ids.length} identidade(s)</div>
          {ids.length === 0 ? <p className="text-sm t-mut">Nenhuma identidade.</p> : ids.map((i) => (
            <div key={i.name} className={`idrow ${i.current ? "cur" : ""}`}>
              <span className="idstar">{i.current ? "★" : "·"}</span><span>{i.name}</span>{i.version && <span className="t-mut"> → {i.version}</span>}
            </div>
          ))}
          <p className="text-xs t-mut mt-2">Definição, exemplos e universo vazios no termo principal são preenchidos com os dos absorvidos. Os termos removidos ficam só marcados como excluídos no banco.</p>
        </div>
      </div>
      <div className="flex justify-end gap-2 px-5 py-3 border-t-line">
        <button className="btn" onClick={onClose}>Cancelar</button>
        <button className="btn btn-red" disabled={busy || chosen.length === 0} onClick={run}>{busy ? "Mesclando…" : `Mesclar ${chosen.length} termo(s)`}</button>
      </div>
    </Modal>
  );
}

const Linha = ({ e, onEdit }) => (
  <div className="flex flex-wrap items-center gap-2 py-1.5 border-b-line">
    <span className="text-sm flex-1 min-w-0 break-words"><b>{e.english_term}</b> <span className="t-mut">→</span> {e.portuguese_translation} <span className="t-mut text-xs">{[e._pub, e.category].filter(Boolean).join(" · ")}</span></span>
    <button className="btn btn-sm" onClick={() => onEdit(e)}>Editar</button>
  </div>
);
const Bloco = ({ titulo, n, aberto, children }) => (
  <details className="panel p-3" open={aberto}>
    <summary className="cursor-pointer text-sm"><b>{titulo}</b> <span className={n ? "t-red" : "t-mut"}>{n ? `(${n})` : "✓"}</span></summary>
    {n > 0 && <div className="mt-2 max-h-72 overflow-y-auto">{children}</div>}
  </details>
);

function TrashTab({ onChanged }) {
  const [rows, setRows] = useState(null);
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => axios.get(`${API}/dictionary/trash`).then((r) => setRows(r.data)).catch(() => setRows([])), []);
  useEffect(() => { load(); }, [load]);
  const restore = async (e) => {
    setBusy(true);
    setMsg("");
    const a = askAuthor();
    try {
      await axios.post(`${API}/dictionary/${e.id}/restore`, null, { params: { author: a || undefined } });
      setMsg(`“${e.english_term}” restaurado.`);
      await load();
      onChanged();
    } catch (ex) { setMsg(errMsg(ex, "Não foi possível restaurar.")); }
    setBusy(false);
  };
  return (
    <div className="space-y-2">
      <p className="text-xs t-mut">Termos excluídos, inclusive os absorvidos por uma mesclagem. Restaurar devolve o termo à lista.</p>
      {msg && <div className="alert" role="status">{msg}</div>}
      {rows === null ? <p className="text-sm t-mut">Carregando…</p> : rows.length === 0 ? <p className="text-sm">Lixeira vazia ✓</p> : rows.map((e) => (
        <div key={e.id} className="flex flex-wrap items-center gap-2 py-1.5 border-b-line">
          <span className="text-sm flex-1 min-w-0 break-words">
            <b>{e.english_term}</b> <span className="t-mut">→</span> {e.portuguese_translation}
            <span className="block t-mut text-xs">{[e.publisher, getIds(e).map((i) => i.name).join(", "), e.deleted_at ? "excluído em " + fmt(e.deleted_at) : ""].filter(Boolean).join(" · ")}</span>
          </span>
          <button className="btn btn-sm" disabled={busy} onClick={() => restore(e)}>↶ Restaurar</button>
        </div>
      ))}
    </div>
  );
}

function ExportTab({ all }) {
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  let last = 0;
  try { last = Number(localStorage.getItem("ultimoBackup") || 0); } catch (e) { /* sem armazenamento */ }
  const dias = last ? Math.floor((Date.now() - last) / 864e5) : null;
  const json = async () => {
    setBusy(true);
    setMsg("");
    try {
      const { data } = await axios.get(`${API}/dictionary/backup`, { timeout: 60000 });
      baixar(`dicionario-shinobi-${hoje()}.json`, JSON.stringify(data.entries, null, 1), "application/json");
      try { localStorage.setItem("ultimoBackup", String(Date.now())); } catch (e) { /* sem armazenamento */ }
      setMsg(`Backup salvo: ${data.count} termos, com histórico.`);
    } catch { setMsg("Não foi possível gerar o backup agora. Se o servidor estava dormindo, tente de novo em 1 minuto."); }
    setBusy(false);
  };
  const csv = () => { baixar(`dicionario-shinobi-${hoje()}.csv`, toCsv(all), "text/csv;charset=utf-8"); setMsg(`Planilha salva: ${all.length} termos.`); };
  return (
    <div className="space-y-4">
      {msg && <div className="alert" role="status">{msg}</div>}
      <div className="panel p-3 space-y-2">
        <b className="text-sm">Backup completo (JSON)</b>
        <p className="text-xs t-mut">Todos os termos ativos, com identidades, detalhes e histórico. Guarde em um lugar seguro: é a cópia que salva o trabalho se o banco for perdido (o plano gratuito do banco não faz backup sozinho). Para restaurar, o arquivo pode ser importado pelo MongoDB Compass.</p>
        <p className="text-xs">{dias === null ? "Nenhum backup feito neste navegador ainda." : dias > 14 ? `⚠ Último backup neste navegador: há ${dias} dias.` : `Último backup neste navegador: há ${dias} dia(s).`}</p>
        <button className="btn btn-red" disabled={busy} onClick={json}>{busy ? "Gerando…" : "Baixar backup (JSON)"}</button>
      </div>
      <div className="panel p-3 space-y-2">
        <b className="text-sm">Planilha (CSV)</b>
        <p className="text-xs t-mut">Uma linha por termo, para abrir no Excel ou Google Planilhas. Não inclui o histórico.</p>
        <button className="btn" onClick={csv}>Baixar planilha (CSV)</button>
      </div>
    </div>
  );
}

function ToolsDialog({ all, quality: Q, onClose, onEdit, onMerge, onOrganize, onChanged, onIgnore }) {
  const [tab, setTab] = useState("qualidade");
  const [msg, setMsg] = useState("");
  const ignorar = async (key, on) => { setMsg(""); const erro = await onIgnore(key, on); if (erro) setMsg(erro); };
  const tabs = [["qualidade", `Qualidade${Q.total ? ` (${Q.total})` : ""}`], ["lixeira", "Lixeira"], ["exportar", "Exportar / backup"]];
  return (
    <Modal title="Ferramentas" onClose={onClose} wide>
      <div className="px-5 pt-4 flex flex-wrap gap-1">
        {tabs.map(([k, l]) => <button key={k} className={`btn ${tab === k ? "on" : ""}`} onClick={() => setTab(k)}>{l}</button>)}
      </div>
      <div className="p-5 space-y-3 max-h-[68vh] overflow-y-auto">
        {tab === "qualidade" && (
          <>
            <p className="text-xs t-mut">Pontos da base que merecem atenção. Cada linha tem atalho para editar (ou mesclar, no caso de duplicados).</p>
            {msg && <div className="alert" role="alert">{msg}</div>}
            <Bloco titulo="Possíveis duplicados" n={Q.dups.length} aberto={Q.dups.length > 0}>
              {Q.dups.map((g) => (
                <div key={g.items[0].id} className="py-2 border-b-line">
                  <div className="flex flex-wrap items-center gap-2">
                    <b>{g.items[0].english_term}</b><span className="t-mut">×{g.items.length}</span>
                    {g.diffPT && <span className="tag tag-dash">traduções diferentes</span>}
                    <span className="ml-auto flex gap-1">
                      <button className="btn btn-sm" onClick={() => ignorar(g.key, true)} title="Marcar como não duplicado: a sugestão some para toda a equipe">Não é duplicado</button>
                      <button className="btn btn-sm" onClick={() => onMerge(g.items[0])}>⇄ Mesclar</button>
                    </span>
                  </div>
                  <div className="text-xs t-mut">{g.items.map((x) => x.portuguese_translation + (x._ids[0] ? ` (${x._ids[0].name})` : "")).join(" · ")}</div>
                </div>
              ))}
            </Bloco>
            {Q.dupsIgn.length > 0 && (
              <Bloco titulo="Sugestões ignoradas" n={Q.dupsIgn.length}>
                {Q.dupsIgn.map((g) => (
                  <div key={g.key} className="flex flex-wrap items-center gap-2 py-1.5 border-b-line">
                    <span className="text-sm flex-1 min-w-0 break-words"><b>{g.items[0].english_term}</b> <span className="t-mut">×{g.items.length} · {g.items.map((x) => x.portuguese_translation).join(" · ")}</span></span>
                    <button className="btn btn-sm" onClick={() => ignorar(g.key, false)}>Voltar a sugerir</button>
                  </div>
                ))}
              </Bloco>
            )}
            <Bloco titulo="Sem categoria definida" n={Q.semCat.length}>
              <div className="flex items-center gap-2 pb-2"><span className="text-xs t-mut">Inclui valores antigos fora da lista.</span><button className="btn btn-sm ml-auto" onClick={onOrganize}>Abrir Organizar</button></div>
              {Q.semCat.map((e) => <Linha key={e.id} e={e} onEdit={onEdit} />)}
            </Bloco>
            <Bloco titulo="Sem editora" n={Q.semPub.length}>{Q.semPub.map((e) => <Linha key={e.id} e={e} onEdit={onEdit} />)}</Bloco>
            <Bloco titulo="Personagens sem identidade" n={Q.semId.length}>{Q.semId.map((e) => <Linha key={e.id} e={e} onEdit={onEdit} />)}</Bloco>
            <Bloco titulo="Sem definição" n={Q.semDef.length}>
              {Q.semDef.slice(0, 100).map((e) => <Linha key={e.id} e={e} onEdit={onEdit} />)}
              {Q.semDef.length > 100 && <p className="text-xs t-mut pt-2">Mostrando 100 de {Q.semDef.length}.</p>}
            </Bloco>
          </>
        )}
        {tab === "lixeira" && <TrashTab onChanged={onChanged} />}
        {tab === "exportar" && <ExportTab all={all} />}
      </div>
    </Modal>
  );
}

function EntryCard({ t, dups, onEdit, onHistory, onMerge }) {
  const [copied, setCopied] = useState(false);
  const [open, setOpen] = useState(false);
  const [selName, setSelName] = useState(null);
  const [openDef, setOpenDef] = useState(false);
  const copy = () => navigator.clipboard?.writeText(t.portuguese_translation).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1200); });
  const ids = [...t._ids].sort((a, b) => b.current - a.current);
  const sel = ids.find((i) => i.name === selName) || ids[0];
  const pc = PUB_COLOR[t._pub] || "#3a3a3f";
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
        {t._pub && <span className="pub" style={{ color: pc }}><i style={{ background: pc }} />{t._pub}</span>}
        {t._cat ? <span className="tag" style={tint(catColor(t._cat))} title={CAT_DESC[t._cat]}>{t._cat}</span> : <span className="tag tag-dash" title="Categoria a organizar">⚠ {t.category || "sem categoria"}</span>}
        {t.comic_universe && <span className="chip">{t.comic_universe}</span>}
        {dups > 0 && <button type="button" className="chip chip-add ml-auto" title="Há outros termos iguais: unir as identidades em um só" onClick={() => onMerge(t)}>⇄ mesclar ({dups})</button>}
      </div>
      {(ids.length > 0 || t._cat === "Personagens") && (
        <div className="mt-3">
          <div className="tabs" role="tablist" aria-label="Identidades">
            {ids.map((i, n) => (
              <button key={i.name + n} type="button" role="tab" aria-selected={sel === i} className={`itab ${sel === i ? "on" : ""}`} onClick={() => { setSelName(i.name); setOpenDef(false); }}>
                {i.current && <span className="st">★ </span>}{i.name}
              </button>
            ))}
            <button type="button" className="itab itab-add" title="Adicionar outra identidade" aria-label="Adicionar identidade" onClick={() => onEdit(t, true)}>+</button>
          </div>
          {sel && (
            <div className="ipanel" role="tabpanel">
              {(sel.current || sel.version) && (
                <div className="text-xs">{sel.current && <b className="st">★ Atual</b>}{sel.current && sel.version && " · "}<span className="t-mut">{sel.version}</span></div>
              )}
              {sel.definition
                ? <p className={`text-sm mt-1 cursor-pointer ${openDef ? "" : "line-clamp-4"}`} onClick={() => setOpenDef(!openDef)} title="Clique para expandir">{sel.definition}</p>
                : <p className="text-xs t-mut mt-1">Sem detalhes cadastrados para esta identidade.</p>}
            </div>
          )}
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
  const [guide, setGuide] = useState(false);
  const [org, setOrg] = useState(false);
  const [tools, setTools] = useState(false);
  const [ignores, setIgnores] = useState([]);
  const [mrg, setMrg] = useState(null);
  const alive = useRef(true);

  // Carrega o dicionário inteiro uma vez; filtros e busca rodam no navegador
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
      setAll(list.filter((e) => !e.is_deleted).map(decorate).sort((a, b) => a.english_term.localeCompare(b.english_term, "pt", { sensitivity: "base" })));
      setWaking(false);
      axios.get(`${API}/merge-ignores`).then((r) => alive.current && setIgnores(r.data)).catch(() => { /* backend antigo: sem ignorados */ });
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
  const list = useMemo(() => all.filter((e) => match(e, f)), [all, q, group, category, letter]);
  const counts = useMemo(() => {
    const g = {}, c = {}, l = {};
    ["", ...PUBS].forEach((v) => { g[v] = all.filter((e) => match(e, { ...f, group: v })).length; });
    all.forEach((e) => {
      if (match(e, { ...f, category: "" })) { const k = e._cat || "__none"; c[k] = (c[k] || 0) + 1; }
      if (match(e, { ...f, letter: "" })) { const x = letterOf(e.english_term); l[x] = (l[x] || 0) + 1; }
    });
    return { g, c, l };
  }, [all, q, group, category, letter]);

  const pending = useMemo(() => all.filter((e) => !PUBS.includes(e.publisher) || !CAT_NAMES.includes(e.category)).length, [all]);
  const quality = useMemo(() => computeQuality(all, ignores), [all, ignores]);
  const dupOf = useMemo(() => { const m = {}; quality.dups.forEach((g) => g.items.forEach((e) => { m[e.id] = g.items.length - 1; })); return m; }, [quality]);
  const setIgnore = async (key, on) => {
    try {
      if (on) await axios.post(`${API}/merge-ignores`, { key });
      else await axios.delete(`${API}/merge-ignores`, { params: { key } });
      setIgnores((p) => (on ? [...p, key] : p.filter((k) => k !== key)));
      return null;
    } catch { return "Não foi possível salvar agora. Tente de novo em instantes."; }
  };
  const unis = useMemo(() => ({ unis: uniq(all.map((e) => e.comic_universe)) }), [all]);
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
            <p className="lbl">The Old Shinobi · EN → PT-BR{all.length > 0 && ` · ${all.length} termos`}</p>
          </div>
          {pending > 0 && <button className="btn" onClick={() => setOrg(true)} title="Há editoras/categorias fora da lista fixa">⚠ Organizar ({pending})</button>}
          <button className="btn" onClick={() => setTools(true)} title="Qualidade da base, lixeira e backup">Ferramentas{quality.total > 0 ? ` (${quality.total})` : ""}</button>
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
            <button className={`btn ${!group ? "on" : ""}`} onClick={() => setGroup("")}>Todas · {counts.g[""] ?? 0}</button>
            {PUBS.map((p) => {
              const c = PUB_COLOR[p], on = group === p;
              return (
                <button key={p} className="btn btn-pub" aria-pressed={on} style={on ? { color: c, borderColor: c, background: c + "1f" } : { borderColor: c + "40" }} onClick={() => setGroup(on ? "" : p)}>
                  <i style={{ background: c }} />{p} · {counts.g[p] ?? 0}
                </button>
              );
            })}
          </div>
          <div className="flex flex-wrap gap-1.5 items-center" role="group" aria-label="Categoria">
            {CAT_NAMES.map((c) => {
              const on = category === c, n = counts.c[c] || 0;
              return <button key={c} className="tag tag-btn" disabled={!n && !on} title={CAT_DESC[c]} style={on ? { background: catColor(c), borderColor: catColor(c), color: "#0b0b0c" } : tint(catColor(c))} onClick={() => setCategory(on ? "" : c)}>{c} · {n}</button>;
            })}
            {(counts.c.__none > 0 || category === "__none") && (
              <button className="tag tag-btn tag-dash" style={category === "__none" ? { background: "#9ca3af", color: "#0b0b0c" } : undefined} onClick={() => setCategory(category === "__none" ? "" : "__none")}>A organizar · {counts.c.__none || 0}</button>
            )}
            <button className="btn btn-sm" onClick={() => setGuide(true)} title="O que cada categoria engloba">? guia</button>
          </div>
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
          {list.slice(0, shown).map((t) => <EntryCard key={t.id} t={t} dups={dupOf[t.id] || 0} onEdit={(x, addId) => setDlg({ entry: x, addId })} onHistory={setHist} onMerge={setMrg} />)}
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

      {tools && <ToolsDialog all={all} quality={quality} onClose={() => setTools(false)} onEdit={(x) => setDlg({ entry: x })} onMerge={setMrg} onOrganize={() => setOrg(true)} onChanged={() => fetchAll()} onIgnore={setIgnore} />}
      {dlg && <EntryDialog entry={dlg.entry} prefill={dlg.prefill} addId={dlg.addId} lists={unis} onClose={() => setDlg(null)} onSaved={() => fetchAll()} />}
      {hist && <HistoryDialog entry={hist} onClose={() => setHist(null)} onRestored={() => fetchAll()} />}
      {guide && <GuideDialog onClose={() => setGuide(false)} />}
      {mrg && <MergeDialog target={mrg} all={all} onClose={() => setMrg(null)} onDone={() => fetchAll()} />}
      {org && <OrganizeDialog all={all} onClose={() => setOrg(false)} onDone={() => fetchAll()} />}
    </div>
  );
}

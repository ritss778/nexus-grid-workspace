// Knowledge chat — ask a question in plain words (English, French, Arabic, Hindi…), get an answer from the company's own guides and wiki.
// A private language model on our own server writes the answer from the excerpts shown as sources; nothing leaves the office.
// Backend: knowledge.py /api/knowledge/{status,ask}.
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api";
import { safeHref, safeInternalPath } from "../lib/safe";
import { Icon } from "../components/bits";
import { PageHeader } from "../components/ui";

type Msg = { role: "user" | "assistant"; content: string; sources?: { title: string; kind: string; url: string }[]; pending?: boolean };
const DOC_EXAMPLES = ["When does the office lease expire?", "What was the total of the last Etisalat invoice?", "Find the contract with our auditor"];
const EXAMPLES = ["How do I send a task to a colleague?", "How do I open the ERP in my browser?", "How do I attach a screenshot to a ticket?", "Comment réinitialiser mon mot de passe ?"];
// minimal safe rendering: **bold**, numbered / bulleted lines, line breaks — never raw HTML
const render = (t: string) => t.split("\n").map((l, i) => {
  const parts = l.split(/(\*\*[^*]+\*\*)/g).map((x, j) => x.startsWith("**") ? <b key={j}>{x.slice(2, -2)}</b> : <span key={j}>{x}</span>);
  return <div key={i} style={{ minHeight: l.trim() ? undefined : 8 }}>{parts}</div>;
});

export default function Assistant() {
  const [st, setSt] = useState<{ ready: boolean; model: string; documents: number; wiki: number; paperless?: boolean } | null>(null);
  const [mode, setMode] = useState<"guides" | "docs">("guides");
  const [msgs, setMsgs] = useState<Msg[]>([]), [q, setQ] = useState(""), [busy, setBusy] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { api.get<typeof st>("/api/knowledge/status").then(setSt).catch(() => setSt({ ready: false, model: "", documents: 0, wiki: 0 })); }, []);
  useEffect(() => { end.current?.scrollIntoView({ behavior: "smooth", block: "end" }); }, [msgs]);
  const ask = async (text: string) => {
    const question = text.trim(); if (!question || busy) return;
    const history = msgs.filter(m => !m.pending).map(m => ({ role: m.role, content: m.content }));
    setMsgs(m => [...m, { role: "user", content: question }, { role: "assistant", content: "Looking it up…", pending: true }]); setQ(""); setBusy(true);
    try {
      const r = await api.post<{ answer: string; sources: Msg["sources"] }>(mode === "docs" ? "/api/knowledge/ask-docs" : "/api/knowledge/ask", { question, history });
      setMsgs(m => [...m.slice(0, -1), { role: "assistant", content: r.answer, sources: r.sources }]);
    } catch (e) { setMsgs(m => [...m.slice(0, -1), { role: "assistant", content: (e as Error).message }]); }
    finally { setBusy(false); }
  };
  return (
    <div className="page">
      <PageHeader title="Ask the assistant" sub="Ask how to do something — answers come from the company's how-to guides and wiki, written by a private model on our own server." icon="sparkles" color={["#bf5af2", "#5e5ce6"]} />
      {st && !st.ready && <section className="panel glass"><b>The assistant's language model isn't running yet.</b>
        <p className="faint" style={{ margin: "6px 0 0" }}>You can still search the guides below. IT can switch the model on: see <code>/opt/nexus-grid/services/ollama/compose.yml</code> (two commands).</p></section>}
      {st?.paperless && <div className="seg" role="tablist" style={{ alignSelf: "flex-start" }}>
        {([["guides", "Guides & wiki"], ["docs", "My documents"]] as const).map(([k, l]) => <button key={k} role="tab" aria-selected={mode === k} className={mode === k ? "on" : ""} onClick={() => { setMode(k); setMsgs([]); }}>{l}</button>)}</div>}
      <section className="panel glass" style={{ display: "flex", flexDirection: "column", gap: 12, minHeight: 360 }}>
        {!msgs.length ? <div style={{ margin: "auto", textAlign: "center", maxWidth: 560 }}>
          <Icon name="sparkles" size={30} /><h2 style={{ margin: "8px 0 4px" }}>{mode === "docs" ? "What do you want to know from the documents?" : "What do you need to do?"}</h2>
          <p className="faint">{mode === "docs" ? "I search the scanned documents in Paperless and answer from them, with the document shown as the source." : st ? `I can answer from ${st.documents} guides${st.wiki ? ` and wiki pages` : ""} you have access to.` : ""}</p>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", justifyContent: "center" }}>{(mode === "docs" ? DOC_EXAMPLES : EXAMPLES).map(x => <button key={x} className="btn sm" onClick={() => ask(x)}>{x}</button>)}</div></div>
          : msgs.map((m, i) => (
            <div key={i} style={{ alignSelf: m.role === "user" ? "flex-end" : "flex-start", maxWidth: "min(720px, 92%)", padding: "10px 14px", borderRadius: 16, lineHeight: 1.5, opacity: m.pending ? .6 : 1,
              color: m.role === "user" ? "#fff" : "var(--st-text)",
              background: m.role === "user" ? "linear-gradient(135deg,#0a84ff,#5e5ce6)" : "var(--st-card-soft)" }}>
              {render(m.content)}
              {!!m.sources?.length && <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 8 }}>{m.sources.map((s, idx) => { const ext = safeHref(s.url); return s.url.startsWith("/wiki/") || s.url.startsWith("/app/api/") ? (ext ? <a key={`${s.url}-${idx}`} className="btn sm" href={ext} target="_blank" rel="noopener noreferrer">{s.title}</a> : null) : <Link key={`${s.url}-${idx}`} className="btn sm" to={safeInternalPath(s.url)}>{s.title}</Link>; })}</div>}
            </div>))}
        <div ref={end} />
        <form onSubmit={e => { e.preventDefault(); ask(q); }} style={{ display: "flex", gap: 8, marginTop: "auto" }}>
          <input className="input" style={{ flex: 1, height: 44 }} value={q} maxLength={500} onChange={e => setQ(e.target.value)} placeholder="Ask in your own words — any language" aria-label="Your question" autoFocus />
          <button className="btn primary" disabled={busy || q.trim().length < 2} type="submit"><Icon name="send" size={14} />Ask</button>
        </form>
      </section>
      <p className="faint" style={{ fontSize: ".75rem" }}>Answers can be wrong. Check the guide shown under an answer, and use <b>Ask IT for help</b> if it doesn't solve your problem. Your questions are logged for IT, like other actions on the dashboard.</p>
    </div>
  );
}

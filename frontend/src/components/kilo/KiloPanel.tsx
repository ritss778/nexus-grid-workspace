// KILO's panel: Chat (private local AI, streaming), Tasks and Tickets (the SAME backend APIs as the full pages; every change is
// announced by api.ts so both stay in sync), and Hub (achievements, badges, points, company news and events).
import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { api, BASE, csrfToken, onChange } from "../../api";
import { Icon } from "../bits";
import { TranslateButton } from "../Translate";
import { uiConfirm } from "../ui";
import { useApp, usePoll } from "../../store";
import { BriefingCard } from "./BriefingCard";
import { KiloCard } from "./KiloCard";
import { CHIPS } from "./lines";
import type { KiloTab } from "./bus";
import type { BriefingInfo, CardState, ChatMsg, KiloSource, PlaceInfo, PlaceOffer } from "./types";
import {
  getSpeechRecognitionCtor,
  hasSpeechRecognition,
  hasSpeechSynthesis,
  readBool,
  recognitionErrorText,
  speakText,
  stopSpeaking,
  STT_KEY,
  TTS_KEY,
  writeBool,
  type SpeechRecognitionLike,
} from "./voice";

type Item = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const T = (p: string) => `/svc/tickets/api/${p}`;
const today = () => new Date().toLocaleDateString("en-CA");

const SOURCE_KIND_LABEL: Record<string, string> = {
  guide: "Guide",
  policy: "Policy",
  document: "Document",
  wiki: "Wiki",
  company: "Company",
};

function sourceKindWord(kind: string): string {
  const k = (kind || "").toLowerCase();
  return SOURCE_KIND_LABEL[k] || (kind ? kind[0].toUpperCase() + kind.slice(1) : "Document");
}

function Rich({ text, nav }: { text: string; nav?: { to: string; label: string }[] }) {
  // "[[/leave]]" page links: show the page's name in bold when KILO also offered it as a button, otherwise drop the marker
  const label = (to: string) => nav?.find(n => n.to === to || n.to.split("?")[0] === to)?.label;
  const clean = text.replace(/\[\[(\/[^\]\s]*)\]\]/g, (_, to: string) => { const l = label(to); return l ? `**${l}**` : ""; })
    .replace(/ {2,}/g, " ").replace(/ ([.,;:!?])/g, "$1").replace(/\n{3,}/g, "\n\n").trim();
  return <>{clean.split("\n").map((ln, i) => <p key={i} className="kl-p">{ln.split(/(\*\*[^*]+\*\*)/g).map((s, j) => s.startsWith("**") && s.endsWith("**") ? <b key={j}>{s.slice(2, -2)}</b> : s)}</p>)}</>;
}

/** Icon and a short hint for each starter chip (labels come from lines.ts, with an emoji in front). */
function starterLook(label: string): [string, string] {
  const l = label.toLowerCase();
  if (l.includes("guide")) return ["globe", "The most useful pages for you"];
  if (l.includes("new")) return ["bell", "News and what's coming up"];
  if (l.includes("productiv")) return ["zap", "Plan your day from your tasks"];
  if (l.includes("achievement")) return ["star", "Badges, points and goals"];
  if (l.includes("bored")) return ["smile", "A fun fact or a riddle"];
  return ["sparkles", ""];
}

export function KiloPanel({
  tab,
  setTab,
  quiet,
  setQuiet,
  onClose,
  onMood,
  pendingQ,
  clearQ,
  pendingBriefing,
  clearBriefing,
}: {
  tab: KiloTab;
  setTab: (t: KiloTab) => void;
  quiet: boolean;
  setQuiet: (q: boolean) => void;
  onClose: () => void;
  onMood: (m: "think" | "attentive" | "dance" | "juggle" | "celebrate") => void;
  pendingQ: string | null;
  clearQ: () => void;
  pendingBriefing: BriefingInfo | null;
  clearBriefing: () => void;
}) {
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [ttsOn, setTtsOn] = useState(() => readBool(TTS_KEY));
  const [sttOn, setSttOn] = useState(() => hasSpeechRecognition() && readBool(STT_KEY));
  const [speaking, setSpeaking] = useState(false);
  const sttSupported = hasSpeechRecognition();
  const ttsSupported = hasSpeechSynthesis();

  // Stop speech when panel closes.
  useEffect(() => {
    return () => {
      stopSpeaking();
    };
  }, []);

  const toggleTts = useCallback((checked: boolean) => {
    setTtsOn(checked);
    writeBool(TTS_KEY, checked);
    if (!checked) {
      stopSpeaking();
      setSpeaking(false);
    }
  }, []);

  const toggleStt = useCallback(async (checked: boolean) => {
    if (!checked) {
      setSttOn(false);
      writeBool(STT_KEY, false);
      return;
    }
    const ok = await uiConfirm({
      title: "Turn on Speak to KILO?",
      text: "Your browser may send your voice to Google, Apple or Microsoft to turn it into text. Don't say passwords or personal details. Turn it on?",
      confirmLabel: "Turn on",
    });
    if (ok) {
      setSttOn(true);
      writeBool(STT_KEY, true);
    }
  }, []);

  const handleClose = useCallback(() => {
    stopSpeaking();
    setSpeaking(false);
    onClose();
  }, [onClose]);

  return (
    <div className="kl-panel" role="dialog" aria-label="KILO assistant">
      <header className="kl-head">
        <span className="kl-orb" aria-hidden="true" />
        <div className="kl-title"><b>KILO</b><small><i className="kl-live" aria-hidden="true" />Private assistant on our own server</small></div>
        <button
          type="button"
          className={`kl-ib${voiceOpen ? " on" : ""}`}
          aria-expanded={voiceOpen}
          aria-controls="kl-voice-settings"
          aria-label="Voice settings"
          title="Voice"
          onClick={() => setVoiceOpen(v => !v)}
        >
          <Icon name="volume" size={16} />
        </button>
        <button
          type="button"
          className={`kl-ib${quiet ? " on" : ""}`}
          aria-pressed={quiet}
          aria-label="Quiet mode"
          title={quiet ? "Quiet mode is on: no pop-up bubbles or idle skits" : "Quiet mode: pause pop-up bubbles and idle skits"}
          onClick={() => setQuiet(!quiet)}
        >
          <Icon name={quiet ? "bell-off" : "bell"} size={16} />
        </button>
        <button type="button" className="kl-ib" onClick={handleClose} aria-label="Close KILO" title="Close"><Icon name="x" size={16} /></button>
      </header>
      {voiceOpen && (
        <div id="kl-voice-settings" className="kl-voice-panel" role="region" aria-label="Voice settings">
          {ttsSupported && (
            <label className="kl-voice-opt">
              <input type="checkbox" checked={ttsOn} onChange={e => toggleTts(e.target.checked)} />
              <span>Read answers aloud</span>
            </label>
          )}
          {sttSupported && (
            <label className="kl-voice-opt">
              <input type="checkbox" checked={sttOn} onChange={e => void toggleStt(e.target.checked)} />
              <span>Speak to KILO</span>
            </label>
          )}
          {!ttsSupported && !sttSupported && (
            <p className="kl-p kl-muted">Voice isn&apos;t supported in this browser.</p>
          )}
        </div>
      )}
      <nav className="kl-tabs" role="tablist" aria-label="KILO">
        {([["chat", "Chat", "sparkles"], ["tasks", "Tasks", "tasks"], ["tickets", "Tickets", "ticket"], ["hub", "Hub", "star"]] as [KiloTab, string, string][]).map(([k, l, ic]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>
            <Icon name={ic} size={14} /><span>{l}</span>
          </button>
        ))}
      </nav>
      <div className="kl-body">
        {tab === "chat" && (
          <Chat
            onMood={onMood}
            setTab={setTab}
            onClose={handleClose}
            pendingQ={pendingQ}
            clearQ={clearQ}
            pendingBriefing={pendingBriefing}
            clearBriefing={clearBriefing}
            ttsOn={ttsOn}
            sttOn={sttOn}
            speaking={speaking}
            setSpeaking={setSpeaking}
          />
        )}
        {tab === "tasks" && <Tasks onClose={handleClose} />}
        {tab === "tickets" && <Tickets onClose={handleClose} />}
        {tab === "hub" && <Hub onClose={handleClose} />}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ chat
function Chat({
  onMood,
  setTab,
  onClose,
  pendingQ,
  clearQ,
  pendingBriefing,
  clearBriefing,
  ttsOn,
  sttOn,
  speaking,
  setSpeaking,
}: {
  onMood: (m: "think" | "attentive" | "dance" | "juggle") => void;
  setTab: (t: KiloTab) => void;
  onClose: () => void;
  pendingQ: string | null;
  clearQ: () => void;
  pendingBriefing: BriefingInfo | null;
  clearBriefing: () => void;
  ttsOn: boolean;
  sttOn: boolean;
  speaking: boolean;
  setSpeaking: (v: boolean) => void;
}) {
  const nav = useNavigate();
  const loc = useLocation();
  const { me } = useApp();
  const firstName = (me.user.first_name || me.user.name || "").split(" ")[0];
  const [msgs, setMsgs] = useState<ChatMsg[]>(() => {
    try {
      const parsed = JSON.parse(sessionStorage.getItem("kilo-chat") || "[]");
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [docs, setDocs] = useState(false);
  const [place, setPlace] = useState<PlaceInfo | null>(null);
  const [briefLoading, setBriefLoading] = useState(false);
  const [focusCardIdx, setFocusCardIdx] = useState<number | null>(null);
  const [listening, setListening] = useState(false);
  const [voiceErr, setVoiceErr] = useState("");

  const { data: st } = usePoll<Item>("/api/knowledge/status", 600000);
  const box = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const wasInInputRef = useRef(false);
  const recRef = useRef<SpeechRecognitionLike | null>(null);
  const route = loc.pathname + loc.search;

  useEffect(() => {
    try {
      sessionStorage.setItem("kilo-chat", JSON.stringify(msgs.slice(-30)));
    } catch {
      /* storage full */
    }
    box.current?.scrollTo({ top: 1e9, behavior: "smooth" });
  }, [msgs]);

  // Page awareness: fetch offers for current page whenever chat opens or page changes.
  useEffect(() => {
    let alive = true;
    api
      .get<PlaceInfo>(`/api/kilo/place?route=${encodeURIComponent(route)}`)
      .then(d => {
        if (!alive) return;
        if (d && (d.page || d.record || Array.isArray(d.offers))) {
          setPlace({
            page: d.page || "",
            record: d.record || "",
            offers: Array.isArray(d.offers) ? d.offers.slice(0, 3) : [],
          });
        } else {
          setPlace(null);
        }
      })
      .catch(() => {
        if (alive) setPlace(null);
      });
    return () => {
      alive = false;
    };
  }, [route]);

  // Stop speech recognition if STT is turned off or unmounted.
  useEffect(() => {
    if (!sttOn && recRef.current) {
      try { recRef.current.abort(); } catch { /* ignore */ }
      recRef.current = null;
      setListening(false);
    }
    return () => {
      if (recRef.current) {
        try { recRef.current.abort(); } catch { /* ignore */ }
        recRef.current = null;
      }
    };
  }, [sttOn]);

  const stopReadAloud = useCallback(() => {
    stopSpeaking();
    setSpeaking(false);
  }, [setSpeaking]);

  const speakIfOn = useCallback((answer: string) => {
    if (!ttsOn || !answer.trim()) return;
    const started = speakText(answer, () => setSpeaking(false));
    setSpeaking(started);
  }, [ttsOn, setSpeaking]);

  const bored = useCallback(async () => {
    stopReadAloud();
    onMood(Math.random() < 0.5 ? "dance" : "juggle");
    setMsgs(m => [...m, { role: "user", content: "I'm bored!" }]);
    try {
      const f = await api.get<Item>("/api/kilo/fact");
      setMsgs(m => [...m, { role: "assistant", content: "", fact: f }]);
    } catch (e) {
      setMsgs(m => [...m, { role: "assistant", content: (e as Error).message }]);
    }
  }, [onMood, stopReadAloud]);

  const showBriefing = useCallback(async (existing?: BriefingInfo | null) => {
    if (briefLoading) return;
    stopReadAloud();
    if (existing) {
      setMsgs(m => [...m, { role: "assistant", content: "", briefing: existing }]);
      return;
    }
    setBriefLoading(true);
    try {
      const b = await api.get<BriefingInfo>("/api/kilo/briefing");
      setMsgs(m => [...m, { role: "assistant", content: "", briefing: b }]);
    } catch (e) {
      setMsgs(m => [...m, { role: "assistant", content: (e as Error).message || "Could not load your briefing." }]);
    } finally {
      setBriefLoading(false);
    }
  }, [briefLoading, stopReadAloud]);

  useEffect(() => {
    if (!pendingBriefing) return;
    const b = pendingBriefing;
    clearBriefing();
    void showBriefing(b);
  }, [pendingBriefing, clearBriefing, showBriefing]);

  const send = useCallback(async (q: string) => {
    q = q.trim();
    if (!q || busy) return;
    stopReadAloud();
    wasInInputRef.current = document.activeElement === inputRef.current;
    setText("");
    setBusy(true);
    setVoiceErr("");
    onMood("think");
    const history = msgs
      .filter(m => !m.fact && !m.briefing)
      .slice(-6)
      .map(m => ({ role: m.role, content: m.content }));
    const assistantIdx = msgs.length + 1;
    setMsgs(m => [...m, { role: "user", content: q }, { role: "assistant", content: "" }]);
    const put = (fn: (a: ChatMsg) => ChatMsg) =>
      setMsgs(m => {
        const c = [...m];
        if (c.length) c[c.length - 1] = fn(c[c.length - 1]);
        return c;
      });
    let finalAnswer = "";
    try {
      if (docs) {
        const r = await api.post<Item>("/api/knowledge/ask-docs", { question: q, history });
        finalAnswer = (r.answer || "") as string;
        const docSources: KiloSource[] = Array.isArray(r.sources)
          ? (r.sources as Item[]).map(s => ({
              title: String(s.title || "Document"),
              kind: String(s.kind || "document"),
              to: String(s.to || s.url || ""),
            }))
          : [];
        put(a => ({ ...a, content: finalAnswer, sources: docSources.length ? docSources : undefined }));
      } else {
        // never spin forever: give up if no reply has started within 100 s or the whole answer takes over 3 minutes
        const ctl = new AbortController();
        let started = false;
        const t1 = setTimeout(() => { if (!started) ctl.abort(); }, 100000);
        const t2 = setTimeout(() => ctl.abort(), 180000);
        try {
          const res = await fetch(BASE + "/api/kilo/chat", {
            method: "POST",
            credentials: "same-origin",
            signal: ctl.signal,
            headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken() },
            body: JSON.stringify({ message: q, history, route: location.pathname + location.search }),
          }).catch(e => {
            throw new Error(
              (e as Error).name === "AbortError"
                ? "I'm thinking too slowly right now. Please try again in a minute."
                : (e as Error).message,
            );
          });
          if (!res.ok || !res.body) {
            let d = res.statusText;
            try { d = (await res.json()).detail; } catch { /* not json */ }
            throw new Error(d);
          }
          const rd = res.body.getReader();
          const dec = new TextDecoder();
          let buf = "";
          for (;;) {
            const { value, done } = await rd.read();
            if (done) break;
            buf += dec.decode(value, { stream: true });
            const parts = buf.split("\n\n");
            buf = parts.pop() || "";
            for (const p of parts) {
              if (!p.startsWith("data: ")) continue;
              let j: Item;
              try { j = JSON.parse(p.slice(6)); } catch { continue; }
              if (j.t) {
                started = true;
                finalAnswer += j.t;
                put(a => ({ ...a, content: a.content + j.t }));
              }
              if (j.done) {
                const nextCard = j.card || null;
                put(a => ({
                  ...a,
                  nav: Array.isArray(j.nav) ? j.nav : [],
                  sources: Array.isArray(j.sources) && j.sources.length ? j.sources : a.sources,
                  card: nextCard,
                  cardState: nextCard ? { status: "open" } : undefined,
                }));
                if (nextCard && wasInInputRef.current && nextCard.kind !== "assets") {
                  setFocusCardIdx(assistantIdx);
                }
              }
            }
          }
        } finally {
          clearTimeout(t1);
          clearTimeout(t2);
        }
      }
      if (finalAnswer) speakIfOn(finalAnswer);
    } catch (e) {
      put(a => ({ ...a, content: a.content || (e as Error).message }));
    } finally {
      setBusy(false);
      onMood("attentive");
    }
  }, [busy, docs, msgs, onMood, speakIfOn, stopReadAloud]);

  useEffect(() => {
    if (pendingQ) {
      clearQ();
      void send(pendingQ);
    }
  }, [pendingQ, clearQ, send]);

  const updateCardState = useCallback((idx: number, next: CardState) => {
    setMsgs(m => {
      const c = [...m];
      if (!c[idx]) return m;
      c[idx] = { ...c[idx], cardState: next };
      return c;
    });
  }, []);

  const handleFocusHandled = useCallback(() => {
    setFocusCardIdx(null);
  }, []);

  const go = useCallback((to: string) => {
    if (!to) return;
    nav(to);
    if (window.innerWidth < 700) onClose();
  }, [nav, onClose]);

  const chip = (label: string, prompt: string) => {
    if (label.includes("bored")) return void bored();
    if (label.includes("achievements")) return setTab("hub");
    void send(prompt);
  };

  const onOffer = (offer: PlaceOffer) => {
    if (offer.edit) {
      setText(offer.say || "");
      requestAnimationFrame(() => inputRef.current?.focus());
    } else {
      void send(offer.say || offer.label);
    }
  };

  const toggleMic = () => {
    setVoiceErr("");
    if (listening && recRef.current) {
      try { recRef.current.stop(); } catch { /* ignore */ }
      setListening(false);
      return;
    }
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setVoiceErr("Speech recognition isn't supported in this browser.");
      return;
    }
    try {
      const rec = new Ctor();
      rec.lang = "en-US";
      rec.interimResults = false;
      rec.maxAlternatives = 1;
      rec.continuous = false;
      rec.onresult = e => {
        const res = e.results?.[0]?.[0]?.transcript || "";
        if (res) {
          setText(prev => (prev ? `${prev.trim()} ${res.trim()}` : res.trim()));
          requestAnimationFrame(() => inputRef.current?.focus());
        }
      };
      rec.onerror = e => {
        const msg = recognitionErrorText(e.error);
        if (msg) setVoiceErr(msg);
        setListening(false);
      };
      rec.onend = () => {
        setListening(false);
        recRef.current = null;
      };
      recRef.current = rec;
      setListening(true);
      rec.start();
    } catch {
      setListening(false);
      setVoiceErr("Couldn't start the microphone. Please try again.");
    }
  };

  const placeLabel = place ? (place.record || place.page || "") : "";
  const offers = place?.offers?.slice(0, 3) || [];

  return <>
    {!msgs.length && (
      <div className="kl-hello">
        <span className="kl-orb lg" aria-hidden="true" />
        <h2 className="kl-greet">{firstName ? `Hi ${firstName},` : "Hi,"} <span>how can I help?</span></h2>
        <p>Ask where something is, how to do it, or what&apos;s new. Say “create a ticket” or “remind me to…” and I&apos;ll prepare it for you to confirm. I only see your own work and what you may read.</p>
        <div className="kl-starters">
          <button type="button" className="kl-starter" disabled={busy || briefLoading} onClick={() => void showBriefing(null)}>
            <span className="kl-st-ic"><Icon name="sun" size={16} /></span><b>{briefLoading ? "Loading…" : "My briefing"}</b><small>Your day at a glance</small>
          </button>
          {CHIPS.map(([l, p]) => {
            const [ic, hint] = starterLook(l);
            return (
              <button key={l} type="button" className="kl-starter" disabled={busy} onClick={() => chip(l, p)}>
                <span className="kl-st-ic"><Icon name={ic} size={16} /></span><b>{l.replace(/^[^\p{L}\p{N}]+/u, "")}</b><small>{hint}</small>
              </button>
            );
          })}
        </div>
      </div>
    )}
    <div className={`kl-msgs${msgs.length ? "" : " empty"}`} ref={box} role="log" aria-live="polite" aria-busy={busy} aria-label="Chat messages">
      {msgs.map((m, i) => (
        <div key={i} className={`kl-msg ${m.role}`}>
          {m.role === "assistant" && <span className="kl-orb sm" aria-hidden="true" />}
          <div className="kl-msg-body">
          {m.briefing ? (
            <BriefingCard briefing={m.briefing} onNavigate={go} />
          ) : m.fact ? (
            <div>
              <small className="kl-kind">{String(m.fact.kind || "")}{m.fact.source === "offline" ? " · from my memory banks" : ""}</small>
              <p className="kl-p">{String(m.fact.text || "")}</p>
              {Boolean(m.fact.answer) && <details><summary>Show answer</summary><b>{String(m.fact.answer)}</b></details>}
              <button type="button" className="btn sm" onClick={bored}>Another one!</button>
            </div>
          ) : m.content ? (
            <Rich text={m.content} nav={m.nav} />
          ) : !m.card ? (
            <span className="kl-thinking" role="status"><span className="kl-shimmer">Thinking</span><span className="kl-dots" aria-hidden="true"><i /><i /><i /></span></span>
          ) : null}

          {m.card && (
            <KiloCard
              card={m.card}
              state={m.cardState}
              onState={next => updateCardState(i, next)}
              onNavigate={go}
              focusFirst={focusCardIdx === i}
              onFocusHandled={handleFocusHandled}
            />
          )}

          {!!m.sources?.length && (
            <div className="kl-sources">
              <span className="kl-sources-lbl">Read more:</span>
              {m.sources.map((s, si) => (
                s.to ? (
                  <button key={`${s.to}-${si}`} type="button" className="kl-source-link" onClick={() => go(s.to)}>
                    <span>{s.title || "—"}</span>
                    <span className="kl-source-kind">{sourceKindWord(s.kind)}</span>
                  </button>
                ) : (
                  <span key={`${s.title}-${si}`} className="kl-source-text">
                    <span>{s.title || "—"}</span>
                    <span className="kl-source-kind">{sourceKindWord(s.kind)}</span>
                  </span>
                )
              ))}
            </div>
          )}

          {!!m.nav?.length && (
            <div className="kl-navs">
              {m.nav.map(n => (
                <button key={n.to} type="button" className="btn sm primary" onClick={() => go(n.to)}>
                  Take me there: {n.label} →
                </button>
              ))}
            </div>
          )}

          {m.role === "assistant" && !m.fact && !m.briefing && m.content && !(busy && i === msgs.length - 1) && (
            <TranslateButton text={m.content} compact />
          )}
          </div>
        </div>
      ))}
    </div>

    {speaking && (
      <div className="kl-speaking" role="status" aria-live="polite">
        <span>Reading answer aloud…</span>
        <button type="button" className="btn sm" onClick={stopReadAloud}>Stop</button>
      </div>
    )}

    {voiceErr && (
      <p className="kl-voice-err" role="alert">{voiceErr}</p>
    )}

    {placeLabel && offers.length > 0 && (
      <div className="kl-place">
        <span className="kl-place-lbl">On this page: {placeLabel}</span>
        <div className="kl-chips">
          {offers.map((o, i) => (
            <button key={`${o.label}-${i}`} type="button" className="chip" disabled={busy} onClick={() => onOffer(o)}>
              {o.label}
            </button>
          ))}
        </div>
      </div>
    )}

    <form className={`kl-composer${docs ? " docs" : ""}`} onSubmit={e => { e.preventDefault(); void send(text); }}>
      <input
        ref={inputRef}
        className="kl-input"
        value={text}
        maxLength={1000}
        onChange={e => setText(e.target.value)}
        placeholder={docs ? "Ask about company documents…" : listening ? "Listening…" : "Ask KILO anything…"}
        aria-label="Message to KILO"
      />
      <div className="kl-tools">
        {st?.paperless && (
          <button type="button" className={`kl-tool${docs ? " on" : ""}`} aria-pressed={docs} onClick={() => setDocs(d => !d)} title="Answer from company documents (Paperless)">
            <Icon name="file-text" size={14} /><span>Documents</span>
          </button>
        )}
        <span className="kl-grow" />
        {sttOn && (
          <button
            type="button"
            className={`kl-tool round kl-mic${listening ? " listening" : ""}`}
            aria-pressed={listening}
            aria-label={listening ? "Stop listening" : "Speak to KILO"}
            onClick={toggleMic}
          >
            <Icon name={listening ? "mic-off" : "mic"} size={16} />
          </button>
        )}
        <button type="submit" className={`kl-sendbtn${busy ? " busy" : ""}`} disabled={busy || !text.trim()} aria-label={busy ? "KILO is answering" : "Send"}>
          <Icon name={busy ? "sparkles" : "arrow-up"} size={busy ? 16 : 18} />
        </button>
      </div>
    </form>
    <div className="kl-foot">
      <small>KILO can make mistakes. Check important answers.</small>
      {msgs.length > 0 && (
        <button type="button" className="kl-clear" onClick={() => { stopReadAloud(); setMsgs([]); }}>
          <Icon name="plus" size={12} /> New chat
        </button>
      )}
    </div>
  </>;
}

// ------------------------------------------------------------------ tasks (same API as the Boards page)
function Tasks({ onClose }: { onClose: () => void }) {
  const nav = useNavigate(); const { toast } = useApp();
  const [d, setD] = useState<Item | null>(null), [err, setErr] = useState("");
  const [filter, setFilter] = useState("all"), [q, setQ] = useState(""), [edit, setEdit] = useState<Item | null>(null);
  const [nt, setNt] = useState({ title: "", due: "", priority: 0, project_id: 0 });
  const load = useCallback(() => api.get<Item>("/api/tasks/overview").then(x => { setD(x); setErr(""); }).catch(e => setErr((e as Error).message)), []);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => onChange(["tasks"], () => { void load(); }), [load]);
  if (err) return <div className="kl-empty">{err} <button type="button" className="btn sm" onClick={load}>Retry</button></div>;
  if (!d) return <div className="kl-empty">Loading your tasks…</div>;
  const projects = (d.projects || []) as Item[];
  const rows = ((d.tasks || []) as Item[]).filter(t => (filter === "all" || (filter === "today" && t.due?.slice(0, 10) === today()) || (filter === "late" && t.due && t.due.slice(0, 10) < today()) || (filter === "high" && t.priority >= 3))
    && (!q || t.title.toLowerCase().includes(q.toLowerCase())));
  const add = async () => { if (!nt.title.trim()) return; try { await api.post("/api/tasks/task", { ...nt, project_id: nt.project_id || projects[0]?.id, due: nt.due ? nt.due + "T17:00:00Z" : null }); setNt({ ...nt, title: "", due: "" }); toast("Task added"); } catch (e) { toast((e as Error).message); } };
  const done = async (t: Item) => { try { await api.post(`/api/tasks/task/${t.id}`, { done: true }); toast("Done!"); } catch (e) { toast((e as Error).message); } };
  const save = async () => { if (!edit) return; try {
    await api.post(`/api/tasks/task/${edit.id}`, { title: edit.title, priority: +edit.priority, ...(edit.dueEdit ? { due: edit.dueEdit + "T17:00:00Z" } : edit.clear ? { clear_due: true } : {}) });
    if (edit.assign?.trim()) await api.post(`/api/tasks/task/${edit.id}/assign`, { username: edit.assign.trim() });
    setEdit(null); toast("Saved"); } catch (e) { toast((e as Error).message); } };
  return <div className="kl-list">
    <div className="kl-row"><input className="input" placeholder="Search tasks…" value={q} onChange={e => setQ(e.target.value)} />
      <div className="seg">{[["all", "All"], ["today", "Today"], ["late", "Late"], ["high", "High"]].map(([k, l]) => <button key={k} type="button" className={filter === k ? "on" : ""} onClick={() => setFilter(k)}>{l}</button>)}</div></div>
    <form className="kl-row" onSubmit={e => { e.preventDefault(); void add(); }}>
      <input className="input" placeholder="New task…" maxLength={250} value={nt.title} onChange={e => setNt({ ...nt, title: e.target.value })} />
      <input className="input" type="date" style={{ maxWidth: 140 }} value={nt.due} onChange={e => setNt({ ...nt, due: e.target.value })} aria-label="Due date" />
      {projects.length > 1 && <select className="input" style={{ maxWidth: 120 }} value={nt.project_id} onChange={e => setNt({ ...nt, project_id: +e.target.value })} aria-label="Project">{projects.map(p => <option key={p.id} value={p.id}>{p.title}</option>)}</select>}
      <button type="submit" className="btn primary" disabled={!nt.title.trim()}>Add</button></form>
    {!rows.length && <div className="kl-empty">{filter === "all" && !q ? "No open tasks. Enjoy the calm!" : "Nothing matches."}</div>}
    {rows.map(t => <div key={t.id} className="kl-item">
      <button type="button" className="kl-check" onClick={() => done(t)} aria-label={`Mark "${t.title}" done`}>✓</button>
      <div className="kl-main" onClick={() => setEdit({ ...t, dueEdit: t.due?.slice(0, 10) || "", assign: "" })} role="button" tabIndex={0} onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setEdit({ ...t, dueEdit: t.due?.slice(0, 10) || "", assign: "" }); } }}>
        <b>{t.title}</b><small>{t.project}{t.due ? ` · due ${t.due.slice(0, 10)}` : ""}{t.priority >= 3 ? " · high" : ""}{t.people?.length ? ` · ${(t.people as Item[]).map(x => x.name).join(", ")}` : ""}</small></div>
      {t.due && t.due.slice(0, 10) < today() && <span className="badge2 crit">late</span>}
    </div>)}
    {edit && <div className="kl-edit">
      <input className="input" value={edit.title} maxLength={250} onChange={e => setEdit({ ...edit, title: e.target.value })} aria-label="Title" />
      <div className="kl-row"><input className="input" type="date" value={edit.dueEdit} onChange={e => setEdit({ ...edit, dueEdit: e.target.value, clear: !e.target.value })} aria-label="Due date" />
        <select className="input" value={edit.priority} onChange={e => setEdit({ ...edit, priority: +e.target.value })} aria-label="Priority">{["None", "Low", "Medium", "High", "Urgent", "DO NOW"].map((l, i) => <option key={i} value={i}>{l}</option>)}</select></div>
      <input className="input" placeholder="Assign to (username)…" value={edit.assign} onChange={e => setEdit({ ...edit, assign: e.target.value })} />
      <div className="kl-row"><button type="button" className="btn primary" onClick={save}>Save</button><button type="button" className="btn" onClick={() => setEdit(null)}>Cancel</button></div></div>}
    <button type="button" className="btn sm kl-full" onClick={() => { nav("/tasks"); onClose(); }}>Open the full Boards page →</button>
  </div>;
}

// ------------------------------------------------------------------ tickets (same API as the Tickets page)
function Tickets({ onClose }: { onClose: () => void }) {
  const nav = useNavigate(); const { toast } = useApp();
  const [me, setMe] = useState<Item | null>(null), [list, setList] = useState<Item[] | null>(null), [err, setErr] = useState("");
  const [scope, setScope] = useState("mine"), [state, setState] = useState("active"), [q, setQ] = useState("");
  const [open, setOpen] = useState<number | null>(null), [nt, setNt] = useState<{ title: string; body: string } | null>(null);
  useEffect(() => { api.get<Item>(T("me")).then(setMe).catch(e => setErr((e as Error).message)); }, []);
  const load = useCallback(() => api.get<Item>(T(`list?scope=${scope}${q ? `&q=${encodeURIComponent(q)}` : ""}`)).then(x => { setList(x.tickets || []); setErr(""); }).catch(e => setErr((e as Error).message)), [scope, q]);
  useEffect(() => { const t = setTimeout(load, q ? 300 : 0); return () => clearTimeout(t); }, [load, q]);
  useEffect(() => onChange(["tickets"], () => { void load(); }), [load]);
  if (err) return <div className="kl-empty">{err}</div>;
  if (!me || !list) return <div className="kl-empty">Loading tickets…</div>;
  if (open) return <TicketView id={open} me={me} back={() => setOpen(null)} />;
  const create = async () => { if (!nt || nt.title.trim().length < 3) return; try { const r = await api.post<Item>(T("new"), { template: "chat", fields: {}, title: nt.title, body: nt.body || nt.title }); setNt(null); toast("Ticket created"); setOpen(r.id); } catch (e) { toast((e as Error).message); } };
  const shown = list.filter(t => state === "all" || (state === "active" ? !["closed", "merged", "removed"].includes(t.state) : t.state === "closed"));
  return <div className="kl-list">
    <div className="kl-row"><input className="input" placeholder="Search tickets…" value={q} onChange={e => setQ(e.target.value)} />
      <div className="seg">{[["active", "Active"], ["closed", "Closed"], ["all", "All"]].map(([k, l]) => <button key={k} type="button" className={state === k ? "on" : ""} onClick={() => setState(k)}>{l}</button>)}</div></div>
    {me.agent && <div className="seg">{[["mine", "Mine"], ["open", "Open"], ["unassigned", "Unassigned"], ["all", "All"]].map(([k, l]) => <button key={k} type="button" className={scope === k ? "on" : ""} onClick={() => setScope(k)}>{l}</button>)}</div>}
    {!me.readonly && (nt ? <div className="kl-edit">
      <input className="input" placeholder="What's the problem? (one line)" maxLength={200} value={nt.title} onChange={e => setNt({ ...nt, title: e.target.value })} />
      <textarea className="input" rows={3} placeholder="Details (optional)" value={nt.body} onChange={e => setNt({ ...nt, body: e.target.value })} />
      <div className="kl-row"><button type="button" className="btn primary" disabled={nt.title.trim().length < 3} onClick={create}>Create ticket</button><button type="button" className="btn" onClick={() => setNt(null)}>Cancel</button></div></div>
      : <button type="button" className="btn sm" onClick={() => setNt({ title: "", body: "" })}>＋ New ticket</button>)}
    {!shown.length && <div className="kl-empty">No tickets here.</div>}
    {shown.map(t => <div key={t.id} className="kl-item" onClick={() => setOpen(t.id)} role="button" tabIndex={0} onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setOpen(t.id); } }}>
      <div className="kl-main"><b>{t.title}</b><small>#{t.number} · {t.group}{t.owner ? ` · ${t.owner}` : ""}</small></div><span className="badge2">{t.state}</span></div>)}
    <button type="button" className="btn sm kl-full" onClick={() => { nav("/tickets"); onClose(); }}>Open the full Tickets page →</button>
  </div>;
}

function TicketView({ id, me, back }: { id: number; me: Item; back: () => void }) {
  const { toast } = useApp();
  const [d, setD] = useState<Item | null>(null), [text, setText] = useState(""), [busy, setBusy] = useState(false);
  const load = useCallback(() => api.get<Item>(T(`t/${id}`)).then(setD).catch(e => toast((e as Error).message)), [id, toast]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => onChange(["tickets"], () => { void load(); }), [load]);
  if (!d) return <div className="kl-empty">Loading…</div>;
  const t = d.ticket, closed = ["closed", "merged"].includes(t.state);
  const act = async (a: string, body: object = {}) => { try { await api.post(T(`t/${id}/${a}`), body); toast("Done"); } catch (e) { toast((e as Error).message); } };
  const reply = async () => { if (!text.trim()) return; setBusy(true); try { await api.post(T(`t/${id}/reply`), { body: text, internal: false }); setText(""); toast("Reply sent"); } catch (e) { toast((e as Error).message); } finally { setBusy(false); } };
  return <div className="kl-list">
    <div className="kl-row"><button type="button" className="btn sm" onClick={back}>← Back</button><span className="badge2">{t.state}</span></div>
    <b>{t.title}</b><small className="faint">#{t.number} · {t.group}{t.owner ? ` · with ${t.owner}` : ""}</small>
    <div className="kl-row">
      {me.agent && !closed && <select className="input" value={t.state} onChange={e => api.post(T(`t/${id}/update`), { state: e.target.value }).then(() => toast(`Status: ${e.target.value}`)).catch(x => toast(x.message))} aria-label="Status">
        {(me.states as string[]).filter(s => !["merged", "removed"].includes(s) && (s !== "new" || t.state === "new")).map(s => <option key={s}>{s}</option>)}</select>}
      {!closed ? <button type="button" className="btn sm" onClick={() => act("done")}>✓ Mark solved</button> : <button type="button" className="btn sm" onClick={() => act("reopen")}>Reopen</button>}
    </div>
    <div className="kl-thread">{(d.messages as Item[]).filter(m => !m.internal || me.agent).map(m => <div key={m.id} className="kl-msg assistant"><small className="kl-kind">{m.from}</small><p className="kl-p">{m.text}</p></div>)}</div>
    {!closed && !me.readonly && <form className="kl-send" onSubmit={e => { e.preventDefault(); void reply(); }}><input className="input" placeholder="Write a reply…" value={text} onChange={e => setText(e.target.value)} /><button type="submit" className="btn primary" disabled={busy || !text.trim()}>Send</button></form>}
  </div>;
}

// ------------------------------------------------------------------ hub
function Hub({ onClose }: { onClose: () => void }) {
  const nav = useNavigate();
  const { data: d, refresh } = usePoll<Item>("/api/kilo/hub", 120000);
  useEffect(() => onChange(["tasks", "tickets", "grow"], refresh), [refresh]);
  useEffect(() => { if (d) localStorage.setItem("kilo-seen-ach", JSON.stringify([...(d.achievements || []), ...(d.badges || [])].filter((a: Item) => a.earned).map((a: Item) => a.key))); window.dispatchEvent(new Event("kilo-ach-seen")); }, [d]);
  if (!d) return <div className="kl-empty">Loading…</div>;
  const go = (to: string) => { nav(to); onClose(); };
  const all = [...(d.achievements || []), ...(d.badges || [])] as Item[];
  return <div className="kl-list">
    <div className="kl-points"><b>{d.points}</b> points <button type="button" className="btn sm" onClick={() => go("/rewards")}>Rewards</button><button type="button" className="btn sm" onClick={() => go("/progress")}>My progress</button></div>
    <h4>Achievements</h4>
    <div className="kl-ach">{all.map(a => <div key={a.key} className={a.earned ? "on" : ""} title={a.desc}><span aria-hidden="true">{a.icon}</span><b>{a.title}</b>
      {!a.earned && <i style={{ ["--p" as string]: `${Math.round(100 * a.have / a.need)}%` }} />}<small>{a.earned ? "earned" : `${a.have}/${a.need}`}</small></div>)}</div>
    {d.featured && <><h4>Shout-out of the week</h4><div className="kl-item"><div className="kl-main"><b>{d.featured.from} → {d.featured.to}</b><small>{d.featured.message}</small></div></div></>}
    <h4>What&apos;s going on</h4>
    {!(d.news || []).length && <div className="kl-empty">No company news right now.</div>}
    {(d.news as Item[] || []).map(n => <div key={n.id} className="kl-item" role="button" tabIndex={0} onClick={() => go("/announcements")} onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); go("/announcements"); } }}><div className="kl-main"><b>{n.title}</b><small>{new Date(n.at).toLocaleDateString()}</small></div>{n.level !== "info" && <span className="badge2 warn">{n.level}</span>}</div>)}
    {!!(d.events || []).length && <><h4>Coming up</h4>{(d.events as Item[]).map(e => <div key={e.id} className="kl-item"><div className="kl-main"><b>{e.title}</b><small>{e.in_days === 0 ? "today" : e.in_days === 1 ? "tomorrow" : `in ${e.in_days} days`}{e.site ? ` · ${e.site}` : ""}</small></div></div>)}</>}
  </div>;
}

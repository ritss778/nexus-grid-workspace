// KILO — the corner robot. Owns the 3D canvas, the mood scheduler (idle skits, sleepy, celebrations), speech bubbles and the panel.
// Only the robot's body and the panel catch the pointer, so KILO never blocks clicks on the page behind it.
import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { api } from "../../api";
import { usePoll } from "../../store";
import { KiloRobot, type Mood } from "./robot";
import { KiloPanel } from "./KiloPanel";
import { greeting, MOTIVATION, statusLine } from "./lines";
import type { KiloTab } from "./bus";
import type { BriefingInfo } from "./types";
import { saysCalls } from "../../lib/notifyDevice";
import { speakText, stopSpeaking } from "./voice";
import "./kilo.css";

type Item = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const SKITS: Mood[] = ["nerd", "tap", "juggle", "hat", "hum", "dance", "spin", "peek", "antenna", "point"];
const ls = { get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } } };
const localDay = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

export default function Kilo() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const robot = useRef<KiloRobot | null>(null);
  const loc = useLocation();
  const reduced = useRef(typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches).current;
  const [open, setOpen] = useState(false), [tab, setTab] = useState<KiloTab>("chat"), [quiet, setQuietS] = useState(ls.get("kilo-quiet") === "1");
  const [bubble, setBubble] = useState<string | null>(null), [pendingQ, setPendingQ] = useState<string | null>(null), [fresh, setFresh] = useState(0);
  const [bubbleBrief, setBubbleBrief] = useState<BriefingInfo | null>(null);
  const [pendingBriefing, setPendingBriefing] = useState<BriefingInfo | null>(null);
  const { data: me } = usePoll<Item>("/api/kilo/me", 120000);
  const st = useRef({ hover: false, open: false, quiet, lastActive: Date.now(), until: 0, clicks: [] as number[], lock: 0, tab: "chat" as KiloTab });
  st.current.open = open; st.current.quiet = quiet; st.current.tab = tab;
  const setQuiet = (q: boolean) => { setQuietS(q); ls.set("kilo-quiet", q ? "1" : "0"); if (q) setBubble(null); };

  /** play a mood for a while, then fall back to the resting mood */
  const play = useCallback((m: Mood, ms: number) => {
    const r = robot.current; if (!r) return;
    r.setMood(m); st.current.until = Date.now() + ms;
  }, []);
  const rest = useCallback((): Mood => (st.current.open ? (st.current.tab === "tasks" || st.current.tab === "tickets" ? "tap" : "attentive") : st.current.hover ? "hover" : "idle"), []);
  const say = useCallback((text: string, force = false) => { if (st.current.quiet && !force) return; if (st.current.open) return; setBubble(text); }, []);

  // 3D robot lifecycle: create, size, pause when hidden, dispose
  useEffect(() => {
    if (!canvas.current) return;
    let r: KiloRobot;
    try { r = new KiloRobot(canvas.current, { reduced }); } catch { return; }   // no WebGL: KILO still works through the panel button
    robot.current = r;
    if (ls.get("kilo-debug") === "1") (window as unknown as { __kilo?: KiloRobot }).__kilo = r;   // visual QA hook (off by default)
    const size = () => { const c = canvas.current; if (c) r.resize(c.clientWidth, c.clientHeight); };
    size(); if (!document.hidden) r.start();
    const vis = () => (document.hidden ? r.stop() : r.start());
    const ro = new ResizeObserver(size); ro.observe(canvas.current);
    document.addEventListener("visibilitychange", vis);
    return () => { document.removeEventListener("visibilitychange", vis); ro.disconnect(); r.dispose(); robot.current = null; };
  }, [reduced]);

  // eyes follow the cursor; any activity wakes KILO up
  useEffect(() => {
    let raf = 0, ev: MouseEvent | null = null;
    const onMove = (e: MouseEvent) => { ev = e; st.current.lastActive = Date.now(); if (!raf) raf = requestAnimationFrame(() => { raf = 0; const c = canvas.current; if (!c || !ev || !robot.current) return; const b = c.getBoundingClientRect(); robot.current.setPointer((ev.clientX - (b.left + b.width / 2)) / 500, (ev.clientY - (b.top + b.height * 0.35)) / 400); }); };
    const onKey = () => { st.current.lastActive = Date.now(); };
    const coarse = typeof matchMedia !== "undefined" && matchMedia("(pointer: coarse)").matches;   // touch: eyes stay centred
    if (!coarse) window.addEventListener("mousemove", onMove, { passive: true }); window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("mousemove", onMove); window.removeEventListener("keydown", onKey); cancelAnimationFrame(raf); };
  }, []);

  // mood scheduler: finish timed moods, nod off after 3 idle minutes, random skits now and then
  useEffect(() => {
    let nextSkit = Date.now() + 30000 + Math.random() * 30000;
    const id = setInterval(() => {
      const r = robot.current; if (!r || document.hidden) return;
      const now = Date.now(), s = st.current;
      if (s.until && now > s.until) { s.until = 0; r.setMood(rest()); }
      if (s.until) return;
      if (!s.open && !s.hover && now - s.lastActive > 180000) { if (r.current !== "sleepy") r.setMood("sleepy"); return; }
      if (r.current === "sleepy" && now - s.lastActive < 2000) { play("attentive", 700); return; }
      if (!s.open && !s.hover && !s.quiet && !r.reduced && now > nextSkit) { play(SKITS[Math.floor(Math.random() * SKITS.length)], 5500); nextSkit = now + 35000 + Math.random() * 40000; }
    }, 400);
    return () => clearInterval(id);
  }, [play, rest]);

  // greeting once per session (morning briefing once per day 5:00–12:00 when not quiet)
  const greetedRef = useRef(false);
  useEffect(() => {
    if (!me || greetedRef.current) return;
    let already = false;
    try { already = !!sessionStorage.getItem("kilo-greeted"); } catch { /* private mode */ }
    if (already) { greetedRef.current = true; return; }
    greetedRef.current = true;
    try { sessionStorage.setItem("kilo-greeted", "1"); } catch { /* private mode */ }
    const hr = typeof me.hour === "number" ? me.hour : new Date().getHours();
    const day = localDay();
    const shouldBrief = !st.current.quiet && hr >= 5 && hr < 12 && ls.get("kilo-brief-day") !== day;
    const t = setTimeout(() => {
      if (shouldBrief) {
        api.get<BriefingInfo>("/api/kilo/briefing")
          .then(b => {
            if (st.current.quiet || st.current.open) return;
            ls.set("kilo-brief-day", day);
            const first = b.first || me.first || "there";
            const n = Array.isArray(b.items) ? b.items.length : 0;
            setBubbleBrief(b);
            setBubble(
              n > 0
                ? `Good morning ${first}! ${n} ${n === 1 ? "thing needs" : "things need"} you today.`
                : `Good morning ${first}! Nothing urgent today.`,
            );
            play("hover", 2500);
          })
          .catch(() => {
            setBubbleBrief(null);
            say(`${greeting(me.first, me.hour)} ${statusLine(me)}`);
            play("hover", 2500);
          });
      } else {
        setBubbleBrief(null);
        say(`${greeting(me.first, me.hour)} ${statusLine(me)}`);
        play("hover", 2500);
      }
    }, 2500);
    return () => { clearTimeout(t); greetedRef.current = false; };
  }, [!!me]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const id = setInterval(() => {
      const last = Number(ls.get("kilo-last-tip") || 0);
      if (Date.now() - last < 15 * 60000 || document.hidden || st.current.quiet) return;
      ls.set("kilo-last-tip", String(Date.now() + Math.random() * 10 * 60000));
      say(MOTIVATION[Math.floor(Math.random() * MOTIVATION.length)]); play("hover", 2000);
    }, 60000);
    return () => clearInterval(id);
  }, [say, play]);
  useEffect(() => { if (!bubble) return; const t = setTimeout(() => setBubble(null), 8000); return () => clearTimeout(t); }, [bubble]);

  // somebody calls, a meeting starts: KILO says who (from any page part, see lib/notifyDevice.ts). One tab speaks, not all of them.
  useEffect(() => {
    const h = (e: Event) => {
      const { text, aloud } = (e as CustomEvent).detail as { text: string; aloud: boolean };
      if (!text) { setBubble(null); stopSpeaking(); return; }
      setBubble(text); play("point", 5000);
      if (!aloud || !saysCalls()) return;
      const talk = () => new Promise<void>(done => { if (!speakText(text, done)) done(); setTimeout(done, 7000); });
      if (navigator.locks) void navigator.locks.request("kilo-say", { ifAvailable: true }, l => (l ? talk() : undefined)); else void talk();
    };
    window.addEventListener("kilo-announce", h); return () => window.removeEventListener("kilo-announce", h);
  }, [play]);

  // celebrations: finished a task / solved a ticket anywhere, or a new achievement
  useEffect(() => {
    const h = (e: Event) => { play("celebrate", 2600); say((e as CustomEvent).detail === "tickets" ? "Ticket solved! You're a legend. 🎫✨" : "Task done! High five! ✋🎉"); };
    window.addEventListener("ga-celebrate", h); return () => window.removeEventListener("ga-celebrate", h);
  }, [play, say]);
  useEffect(() => {
    if (!me) return;
    const seenRaw = ls.get("kilo-seen-ach"); const earned = (me.earned || []) as string[];
    if (seenRaw === null) { ls.set("kilo-seen-ach", JSON.stringify(earned)); return; }   // first visit: nothing to celebrate yet
    let seen: string[] = [];
    try { const parsed = JSON.parse(seenRaw); seen = Array.isArray(parsed) ? parsed : []; } catch { seen = []; }
    const nw = earned.filter(k => !seen.includes(k));
    setFresh(nw.length);
    try {
      if (nw.length && sessionStorage.getItem("kilo-ach-told") !== nw.join()) { sessionStorage.setItem("kilo-ach-told", nw.join()); play("celebrate", 2800); say(`🏆 New achievement unlocked! Tap me to see it in the Hub.`, true); }
    } catch { /* private mode */ }
  }, [me, play, say]);
  useEffect(() => { const h = () => setFresh(0); window.addEventListener("kilo-ach-seen", h); return () => window.removeEventListener("kilo-ach-seen", h); }, []);

  // open from anywhere (palette, context menu, Home search, old /ask links)
  useEffect(() => {
    const h = (e: Event) => { const d = (e as CustomEvent).detail || {}; setTab(d.tab || "chat"); setOpen(true); setBubble(null); if (d.q) setPendingQ(String(d.q)); robot.current?.setMood("attentive"); };
    window.addEventListener("kilo-open", h); return () => window.removeEventListener("kilo-open", h);
  }, []);

  // show briefing card from slash command (/briefing) or external event
  useEffect(() => {
    const h = () => {
      setTab("chat");
      setOpen(true);
      setBubble(null);
      robot.current?.setMood("attentive");
      api.get<BriefingInfo>("/api/kilo/briefing")
        .then(b => setPendingBriefing(b))
        .catch(() => undefined);
    };
    window.addEventListener("kilo-briefing", h);
    return () => window.removeEventListener("kilo-briefing", h);
  }, []);

  // Explorer achievement: remember which pages were visited (once per page per session)
  useEffect(() => {
    const k = "kilo-v:" + loc.pathname;
    try { if (sessionStorage.getItem(k)) return; sessionStorage.setItem(k, "1"); } catch { /* private mode */ }
    api.post("/api/kilo/visit", { route: loc.pathname }).catch(() => undefined);
  }, [loc.pathname]);

  useEffect(() => { const r = robot.current; if (r && open && !st.current.until && r.current !== "think") r.setMood(rest()); }, [tab, open, rest]);
  const enter = () => { st.current.hover = true; st.current.lastActive = Date.now(); const r = robot.current; if (!r || st.current.until) return; if (r.current === "sleepy") play("attentive", 700); else r.setMood(open ? "attentive" : "hover"); };
  const leave = () => { st.current.hover = false; const r = robot.current; if (r && !st.current.until) r.setMood(rest()); };
  const click = () => {
    const s = st.current, now = Date.now();
    s.clicks = [...s.clicks.filter(t => now - t < 2500), now];
    if (s.clicks.length >= 5) { s.clicks = []; play("dizzy", 2600); say("Whoa whoa… the room is spinning! 😵‍💫", true); return; }
    robot.current?.poke(); setOpen(o => { const n = !o; robot.current?.setMood(n ? "attentive" : "hover"); return n; }); setBubble(null);
  };
  const onMood = useCallback((m: "think" | "attentive" | "dance" | "juggle" | "celebrate") => { if (m === "think" || m === "attentive") { st.current.until = 0; robot.current?.setMood(m); } else play(m, 4500); }, [play]);
  const clearQ = useCallback(() => setPendingQ(null), []);
  const clearBriefing = useCallback(() => setPendingBriefing(null), []);
  const onClosePanel = useCallback(() => { setOpen(false); robot.current?.setMood("idle"); }, []);
  const onBubbleClick = () => {
    if (bubbleBrief) {
      setPendingBriefing(bubbleBrief);
      setBubbleBrief(null);
      setTab("chat");
    }
    setBubble(null);
    setOpen(true);
  };
  const badge = (me ? (me.tasks_late || 0) + (me.tasks_today || 0) + (me.tickets_open || 0) : 0) + fresh;

  return (
    <div className={`kl-root${open ? " open" : ""}`}>
      {open && (
        <KiloPanel
          tab={tab}
          setTab={setTab}
          quiet={quiet}
          setQuiet={setQuiet}
          onClose={onClosePanel}
          onMood={onMood}
          pendingQ={pendingQ}
          clearQ={clearQ}
          pendingBriefing={pendingBriefing}
          clearBriefing={clearBriefing}
        />
      )}
      {bubble && !open && <button type="button" className="kl-bubble" onClick={onBubbleClick}>{bubble}</button>}
      <div className="kl-bot">
        <canvas ref={canvas} className="kl-canvas" aria-hidden />
        <button className="kl-hit" aria-label={open ? "Close KILO" : `Open KILO assistant${badge ? ` (${badge} things need you)` : ""}`} aria-expanded={open}
          onMouseEnter={enter} onMouseLeave={leave} onFocus={enter} onBlur={leave} onClick={click} />
        {badge > 0 && !open && <span className="kl-badge" aria-hidden>{badge > 9 ? "9+" : badge}</span>}
      </div>
    </div>
  );
}

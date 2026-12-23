import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { openKilo } from "./kilo/bus";
import { api } from "../api";
import { buildNavigation } from "../core/navigation";
import { saveLocalVisualPrefs } from "../core/themes";
import { NUMBER, phone } from "../lib/phone";
import { usePhone } from "../lib/usePhone";
import { clearRecentPlaces, getRecentPlaces, trackRecentPlace } from "../lib/recentPlaces";
import { safeHref } from "../lib/safe";
import { useApp } from "../store";
import { Icon } from "./bits";
import { useNotices } from "../lib/notifyState";
import { useDialogFocus, useWindow } from "./ui";
import { useChat, type StatusState } from "../chat/ChatStore";
import { STATUS } from "../chat/Status";
import { allowedSlashCommands, filterSlashCommands, parseSlash } from "./slash";

interface PhonePeer {
  ext: string;
  name: string;
  department?: string;
  title?: string;
}

interface CatalogHit {
  key: string;
  name: string;
  category?: string;
  icon?: string;
  description?: string;
}

interface PersonHit {
  key?: string;
  label?: string;
  sub?: string;
  username?: string;
  name?: string;
  department?: string;
  title?: string;
}

interface AssetHit {
  tag?: string;
  id?: number | string;
  asset_tag?: string;
  name?: string;
  model?: string;
  category?: string;
  serial?: string;
}

interface TicketHit {
  id: number;
  number?: string;
  title?: string;
  state?: string;
  group?: string;
}

type PalKind = "Recent" | "Person" | "Asset" | "Ticket" | "Page" | "Setting" | "Console" | "Action" | "Window" | "Command";

interface PalItem {
  label: string;
  hint: string;
  icon: string;
  to: string;
  external?: boolean;
  openWindow?: boolean;
  color?: [string, string];
  cat: string;
  kind: PalKind;
  status?: StatusState;
  /** Slash-command metadata */
  cmd?: string;
  example?: string;
  run?: () => void;
}

const FILTER_TABS = ["All", "Page", "Setting", "Console", "Action", "Window"] as const;
type FilterTab = (typeof FILTER_TABS)[number];

/** Fast, zero-dependency fuzzy scorer. Returns -1 when query does not match. */
function fuzzyScore(rawQuery: string, text: string): number {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return 0;
  const t = text.toLowerCase();
  if (t === q) return 1000;
  if (t.startsWith(q)) return 800 - t.length * 0.1;
  const sub = t.indexOf(q);
  if (sub >= 0) {
    const boundary = sub === 0 || /[\s›·/\-_]/.test(t[sub - 1]);
    return (boundary ? 650 : 500) - sub * 0.5 - t.length * 0.05;
  }
  // Subsequence fuzzy match
  let qi = 0;
  let score = 0;
  let streak = 0;
  let lastMatch = -1;
  for (let ti = 0; ti < t.length && qi < q.length; ti++) {
    if (t[ti] === q[qi]) {
      const boundary = ti === 0 || /[\s›·/\-_]/.test(t[ti - 1]);
      score += 12 + (boundary ? 18 : 0) + (lastMatch === ti - 1 ? 10 + streak * 4 : 0);
      if (lastMatch >= 0 && ti - lastMatch > 1) score -= Math.min(8, (ti - lastMatch - 1) * 0.8);
      streak = lastMatch === ti - 1 ? streak + 1 : 1;
      lastMatch = ti;
      qi++;
    }
  }
  if (qi < q.length) return -1;
  return score - t.length * 0.05;
}

export function Palette({ onClose, initialQuery = "" }: { onClose: () => void; initialQuery?: string }) {
  const { me, can } = useApp();
  const unread = useNotices().data?.unread || 0;
  const nav = useNavigate();
  const { open } = useWindow();
  const [q, setQ] = useState(initialQuery);
  const [catFilter, setCatFilter] = useState<FilterTab>("All");
  const [idx, setIdx] = useState(0);
  const [people, setPeople] = useState<PersonHit[]>([]);
  const [assets, setAssets] = useState<AssetHit[]>([]);
  const [tickets, setTickets] = useState<TicketHit[]>([]);
  const [recents, setRecents] = useState(() => getRecentPlaces());
  const [phones, setPhones] = useState<PhonePeer[]>([]);
  const [catalog, setCatalog] = useState<CatalogHit[]>([]);
  const phonesLoaded = useRef(false);
  const catalogLoaded = useRef(false);
  const chat = useChat();
  const phoneState = usePhone();
  const inputRef = useRef<HTMLInputElement>(null);
  const palRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const canTickets = can("tab:tickets");
  const isSlash = q.startsWith("/");
  const parsed = useMemo(() => (isSlash ? parseSlash(q) : null), [isSlash, q]);

  useDialogFocus(palRef, onClose);
  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  // Load /api/daily/phones once per palette when /call is used
  useEffect(() => {
    if (!parsed || parsed.cmd !== "call" || phonesLoaded.current) return;
    phonesLoaded.current = true;
    api
      .get<{ items?: PhonePeer[] }>("/api/daily/phones")
      .then(d => setPhones(d.items || []))
      .catch(() => setPhones([]));
  }, [parsed]);

  // Load /api/wf/catalog once per palette when /request is used
  useEffect(() => {
    if (!parsed || parsed.cmd !== "request" || catalogLoaded.current) return;
    catalogLoaded.current = true;
    api
      .get<{ items?: CatalogHit[] }>("/api/wf/catalog")
      .then(d => setCatalog(d.items || []))
      .catch(() => setCatalog([]));
  }, [parsed]);

  // Live search for people, assets & (permission-gated) tickets when query >= 2 chars (or /chat <name>)
  useEffect(() => {
    if (isSlash) {
      if (parsed?.cmd === "chat" && parsed.arg.length >= 1) {
        let alive = true;
        const enc = encodeURIComponent(parsed.arg);
        const t = setTimeout(() => {
          api
            .get<{ items?: PersonHit[]; people?: PersonHit[] }>(`/api/directory/search?kind=user&limit=6&q=${enc}`)
            .then(d => { if (alive) setPeople((d.items || d.people || []).slice(0, 6)); })
            .catch(() => { if (alive) setPeople([]); });
        }, 160);
        return () => { alive = false; clearTimeout(t); };
      }
      setPeople([]);
      setAssets([]);
      setTickets([]);
      return;
    }
    const s = q.trim();
    if (s.length < 2) {
      setPeople([]);
      setAssets([]);
      setTickets([]);
      return;
    }
    let alive = true;
    const enc = encodeURIComponent(s);
    const t = setTimeout(() => {
      api
        .get<{ items?: PersonHit[]; people?: PersonHit[] }>(`/api/directory/search?kind=user&limit=6&q=${enc}`)
        .then(d => { if (alive) setPeople((d.items || d.people || []).slice(0, 6)); })
        .catch(() => { if (alive) setPeople([]); });

      api
        .get<{ assets?: AssetHit[] }>(`/api/my-assets/suggest?q=${enc}`)
        .then(d => { if (alive) setAssets((d.assets || []).slice(0, 5)); })
        .catch(() => { if (alive) setAssets([]); });

      if (canTickets) {
        api
          .get<{ tickets?: TicketHit[] }>(`/svc/tickets/api/list?scope=mine&q=${enc}`)
          .then(d => { if (alive) setTickets((d.tickets || []).slice(0, 5)); })
          .catch(() => { if (alive) setTickets([]); });
      } else {
        setTickets([]);
      }
    }, 160);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [q, canTickets, isSlash, parsed]);

  const { searchEntries } = useMemo(
    () => buildNavigation({ me, can, unread, hasLine: false }),
    [me, can, unread]
  );

  const slashCmds = useMemo(
    () => allowedSlashCommands(can, searchEntries, Boolean(chat)),
    [can, searchEntries, chat],
  );

  const slashState = useMemo<{ items: PalItem[]; unknown: boolean }>(() => {
    if (!parsed) return { items: [], unknown: false };
    const { cmd, arg, hasSpace } = parsed;
    const exact = slashCmds.find(c => c.cmd === cmd);

    const runCmd = (cName: string, text: string): (() => void) => {
      switch (cName) {
        case "ticket":
          return () => (text ? openKilo("chat", "create a ticket: " + text) : nav("/tickets?new=ticket"));
        case "task":
          return () => (text ? openKilo("chat", "add a task " + text) : nav("/tasks"));
        case "remind":
          return () => (text ? openKilo("chat", "remind me to " + text) : nav("/tasks"));
        case "ask":
          return () => openKilo("chat", text || undefined);
        case "briefing":
          return () => {
            openKilo("chat", undefined);
            window.setTimeout(() => window.dispatchEvent(new CustomEvent("kilo-briefing")), 300);
          };
        case "leave":
          return () => nav("/leave");
        case "room":
          return () => nav("/bookings");
        case "note":
          return () => nav("/notes");
        case "translate":
          return () => nav("/translate");
        case "phone":
          return () => window.dispatchEvent(new Event("nexus-phone-open"));
        case "chat":
          return () => nav("/chat?view=new");
        case "request":
          return () => nav("/requests");
        case "call":
          return () => window.dispatchEvent(new Event("nexus-phone-open"));
        case "help":
          return () => setQ("/help");
        default:
          return () => undefined;
      }
    };

    const toCmdItem = (d: (typeof slashCmds)[number], text = ""): PalItem => ({
      label: `/${d.cmd}`,
      hint: d.desc,
      icon: d.icon,
      to: "",
      cat: "Commands",
      kind: "Command",
      cmd: `/${d.cmd}`,
      example: d.example,
      run: d.cmd === "help" ? () => setQ("/help") : runCmd(d.cmd, text),
    });

    // /help lists every allowed command
    if (cmd === "help") {
      return { items: slashCmds.filter(c => c.cmd !== "help").map(c => toCmdItem(c)), unknown: false };
    }

    // Specialized sub-lists when the exact command is matched with space (or for /theme and /status even without space)
    if (exact && (hasSpace || exact.cmd === "theme" || exact.cmd === "status")) {
      if (exact.cmd === "call") {
        const needle = arg.toLowerCase();
        const out: PalItem[] = [];
        const cleanNum = arg.replace(/[\s()./-]/g, "");
        if (cleanNum && NUMBER.test(cleanNum)) {
          out.push({
            label: `Call ${arg}`,
            hint: phoneState.status === "ready" ? "Dial directly" : "Open the softphone",
            icon: "phone-call",
            to: "",
            cat: "Call",
            kind: "Command",
            cmd: `/call ${arg}`,
            example: "",
            run: () => {
              if (phoneState.status === "ready") phone.call(cleanNum, arg);
              else window.dispatchEvent(new Event("nexus-phone-open"));
            },
          });
        }
        const matched = phones.filter(p =>
          !needle ||
          p.name.toLowerCase().includes(needle) ||
          p.ext.toLowerCase().includes(needle) ||
          (p.department || "").toLowerCase().includes(needle),
        );
        for (const p of matched.slice(0, 12)) {
          out.push({
            label: `Call ${p.name} (${p.ext})`,
            hint: [p.title, p.department].filter(Boolean).join(" · ") || (phoneState.status === "ready" ? "Ready to call" : "Open softphone"),
            icon: "phone-call",
            to: "",
            cat: "Call",
            kind: "Command",
            cmd: `/call ${p.ext}`,
            example: "",
            run: () => {
              if (phoneState.status === "ready") phone.call(p.ext, p.name);
              else window.dispatchEvent(new Event("nexus-phone-open"));
            },
          });
        }
        return { items: out.length ? out : [toCmdItem(exact, arg)], unknown: false };
      }

      if (exact.cmd === "chat") {
        if (!arg) return { items: [toCmdItem(exact)], unknown: false };
        const items: PalItem[] = people
          .map((p): PalItem | null => {
            const uname = p.key || p.username || "";
            if (!uname) return null;
            const name = p.label || p.name || uname;
            return {
              label: name,
              hint: p.sub || [p.title, p.department, `@${uname}`].filter(Boolean).join(" · "),
              icon: "message",
              to: `/chat?with=${encodeURIComponent(uname)}`,
              cat: "Chat",
              kind: "Person",
              cmd: `/chat ${uname}`,
              example: "",
            };
          })
          .filter((x): x is PalItem => !!x);
        return { items: items.length ? items : [toCmdItem(exact)], unknown: false };
      }

      if (exact.cmd === "request") {
        const needle = arg.toLowerCase();
        const items = catalog
          .filter(c => !needle || c.name.toLowerCase().includes(needle) || (c.category || "").toLowerCase().includes(needle))
          .slice(0, 15)
          .map((c): PalItem => ({
            label: c.name,
            hint: c.description || c.category || "Request form",
            icon: c.icon || "file-text",
            to: `/requests?new=${encodeURIComponent(c.key)}`,
            cat: "Requests",
            kind: "Command",
            cmd: `/request ${c.name}`,
            example: "",
          }));
        return { items: items.length ? items : [toCmdItem(exact)], unknown: false };
      }

      if (exact.cmd === "theme") {
        const needle = arg.toLowerCase();
        const opts: ("light" | "dark")[] = ["light", "dark"];
        const items = opts
          .filter(m => !needle || m.startsWith(needle))
          .map((m): PalItem => ({
            label: `Theme: ${m === "light" ? "Light" : "Dark"}`,
            hint: `Switch appearance to ${m}`,
            icon: m === "light" ? "sun" : "moon",
            to: "",
            cat: "Appearance",
            kind: "Command",
            cmd: `/theme ${m}`,
            example: "",
            run: () => saveLocalVisualPrefs({ presetId: m }),
          }));
        return { items: items.length ? items : [toCmdItem(exact)], unknown: false };
      }

      if (exact.cmd === "status" && chat) {
        const needle = arg.toLowerCase();
        const items = (Object.keys(STATUS) as StatusState[])
          .filter(k => !needle || k.startsWith(needle) || STATUS[k].label.toLowerCase().includes(needle))
          .map((k): PalItem => ({
            label: `Set status: ${STATUS[k].label}`,
            hint: STATUS[k].hint || "Shown to people in chat and on your profile",
            icon: "user",
            to: "",
            status: k,
            cat: "Chat",
            kind: "Command",
            cmd: `/status ${k}`,
            example: "",
          }));
        return { items: items.length ? items : [toCmdItem(exact)], unknown: false };
      }

      if (exact.cmd === "ticket" || exact.cmd === "task" || exact.cmd === "remind" || exact.cmd === "ask") {
        return { items: [toCmdItem(exact, arg)], unknown: false };
      }
    }

    const filtered = filterSlashCommands(slashCmds, cmd);
    if (!filtered.length) {
      return { items: slashCmds.map(c => toCmdItem(c)), unknown: true };
    }
    return { items: filtered.map(c => toCmdItem(c, arg)), unknown: false };
  }, [parsed, slashCmds, phones, catalog, people, chat, phoneState.status, nav]);

  const combined = useMemo<PalItem[]>(() => {
    if (isSlash) return slashState.items;
    const s = q.trim();

    const recentEntries: PalItem[] =
      !s && catFilter === "All"
        ? recents.slice(0, 6).map(r => ({
            label: r.n,
            hint: `Recent · ${r.u}`,
            icon: r.ic || "clock",
            to: r.u,
            cat: "Recent",
            kind: "Recent",
          }))
        : [];

    const personEntries: PalItem[] =
      catFilter === "All"
        ? people
            .map((p): PalItem | null => {
              const uname = p.key || p.username || "";
              if (!uname) return null;
              return {
                label: p.label || p.name || uname,
                hint: p.sub || [p.title, p.department, `@${uname}`].filter(Boolean).join(" · "),
                icon: "user",
                to: `/people/${encodeURIComponent(uname)}`,
                cat: "People",
                kind: "Person",
              };
            })
            .filter((x): x is PalItem => !!x)
        : [];

    const assetEntries: PalItem[] =
      catFilter === "All"
        ? assets.map((a): PalItem => ({
            label: a.name || (a.tag || a.asset_tag) || a.model || "Asset",
            hint: [(a.tag || a.asset_tag), a.model, a.category, a.serial].filter(Boolean).join(" · ") || "Equipment",
            icon: "laptop",
            to: !me.consoles?.assets ? "/my-assets" : /^\d+$/.test(String(a.id ?? "")) ? `/consoles/assets?asset=${a.id}` : "/consoles/assets?tab=sims",
            cat: "Assets",
            kind: "Asset",
          }))
        : [];

    const ticketEntries: PalItem[] =
      catFilter === "All"
        ? tickets.map((tk): PalItem => ({
            label: tk.title || `Ticket #${tk.number || tk.id}`,
            hint: [tk.number ? `#${tk.number}` : "", tk.state, tk.group].filter(Boolean).join(" · ") || "Ticket",
            icon: "ticket",
            to: `/tickets?q=${encodeURIComponent(tk.number || tk.title || String(tk.id))}`,
            cat: "Tickets",
            kind: "Ticket",
          }))
        : [];

    const chatCmds: PalItem[] = !chat
      ? []
      : [
          { label: "New chat", hint: "Message or call anyone you work with", icon: "message", to: "/chat?view=new", cat: "Chat", kind: "Action" as const },
          { label: "Saved messages", hint: "Chat messages you bookmarked", icon: "bookmark", to: "/chat?view=saved", cat: "Chat", kind: "Action" as const },
          { label: "Scheduled messages", hint: "Chat messages waiting to be sent", icon: "clock", to: "/chat?view=scheduled", cat: "Chat", kind: "Action" as const },
          ...(Object.keys(STATUS) as StatusState[]).map(k => ({
            label: `Set status: ${STATUS[k].label}`,
            hint: STATUS[k].hint || "Shown to people in chat and on your profile",
            icon: "user",
            to: "",
            status: k,
            cat: "Chat",
            kind: "Action" as const,
          })),
        ].filter(x => {
          if (catFilter !== "All" && catFilter !== "Action") return false;
          if (!s) return false;
          return fuzzyScore(s, `${x.label} ${x.hint} chat status`) >= 0;
        });

    const filteredBase = searchEntries
      .filter(x => catFilter === "All" || x.kind === catFilter)
      .map(x => {
        if (!s) return { item: x as PalItem, score: 0 };
        const labelScore = fuzzyScore(s, x.label) * 2.2;
        const metaScore = fuzzyScore(s, `${x.hint} ${x.cat} ${x.to}`);
        const score = labelScore >= 0 ? labelScore : metaScore;
        return { item: x as PalItem, score };
      })
      .filter(x => x.score >= 0);

    if (s) {
      filteredBase.sort((a, b) => b.score - a.score);
    }

    const baseItems = filteredBase.map(x => x.item);
    return [...recentEntries, ...personEntries, ...ticketEntries, ...assetEntries, ...chatCmds, ...baseItems].slice(0, 60);
  }, [isSlash, slashState.items, searchEntries, people, assets, tickets, recents, q, catFilter, chat, me.consoles]);

  useEffect(() => {
    setIdx(0);
  }, [q, catFilter]);

  useEffect(() => {
    const el = listRef.current?.querySelector<HTMLElement>(`[data-pal-idx="${idx}"]`);
    el?.scrollIntoView({ block: "nearest" });
  }, [idx]);

  const launch = (item: PalItem) => {
    // /help keeps the palette open and shows the full list
    if (item.cmd === "/help") {
      setQ("/help");
      inputRef.current?.focus();
      return;
    }
    onClose();
    if (item.status && chat) {
      chat.setMyStatus({ state: item.status, text: "" }).catch(() => undefined);
      return;
    }
    if (item.run) {
      item.run();
      return;
    }
    if (item.openWindow) {
      open(item.to, item.label);
    } else if (item.external) {
      const u = safeHref(item.to);
      if (u) window.open(u, "_blank", "noopener,noreferrer");
    } else if (item.to) {
      if (item.to !== "/") trackRecentPlace(item.to, item.label, item.icon);
      nav(item.to);
    }
  };

  const askAssistant = () => {
    const query = q.trim();
    onClose();
    openKilo("chat", query || undefined);
  };

  const cycleFilter = (dir: 1 | -1) => {
    const cur = FILTER_TABS.indexOf(catFilter);
    const next = (cur + dir + FILTER_TABS.length) % FILTER_TABS.length;
    setCatFilter(FILTER_TABS[next]);
  };

  return (
    <div className="scrim" onClick={onClose}>
      <div
        ref={palRef}
        tabIndex={-1}
        className="pal glass"
        onClick={e => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Universal Command Palette"
      >
        <div className="pal-i">
          <Icon name="search" size={18} />
          <input
            ref={inputRef}
            role="combobox"
            aria-expanded="true"
            aria-controls="pal-listbox"
            aria-activedescendant={combined[idx] ? `pal-opt-${idx}` : undefined}
            value={q}
            onChange={e => setQ(e.target.value)}
            onKeyDown={e => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setIdx(v => Math.min(Math.max(0, combined.length - 1), v + 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setIdx(v => Math.max(0, v - 1));
              } else if (e.key === "Tab") {
                e.preventDefault();
                if (isSlash) {
                  const chosen = combined[idx];
                  if (chosen?.cmd) {
                    const name = chosen.cmd.split(" ")[0];
                    setQ(`${name} `);
                  }
                } else {
                  cycleFilter(e.shiftKey ? -1 : 1);
                }
              } else if (e.key === "Enter" && combined[idx]) {
                e.preventDefault();
                launch(combined[idx]);
              }
            }}
            placeholder="Jump to any page, setting, console, person, ticket, asset — or ask KILO…"
          />
          {q.trim() && (
            <button type="button" className="btn xs primary" onClick={askAssistant}>
              <Icon name="sparkles" size={12} /> Ask AI
            </button>
          )}
          <kbd className="st-hide-sm" onClick={onClose} style={{ cursor: "pointer" }}>Esc</kbd>
          <button type="button" className="pal-close" onClick={onClose} aria-label="Close search" title="Close (Esc)">
            <Icon name="x" size={16} />
          </button>
        </div>

        {!isSlash && (
          <div className="pal-tabs" role="tablist" aria-label="Filter results">
            {FILTER_TABS.map(k => (
              <button
                key={k}
                type="button"
                role="tab"
                aria-selected={catFilter === k}
                className={catFilter === k ? "on" : ""}
                onClick={() => setCatFilter(k)}
              >
                {k === "All" ? "Everything" : k + "s"}
              </button>
            ))}
            {!q.trim() && catFilter === "All" && recents.length > 0 && (
              <button
                type="button"
                style={{ marginLeft: "auto", opacity: 0.7 }}
                onClick={() => {
                  clearRecentPlaces();
                  setRecents([]);
                }}
              >
                Clear recent
              </button>
            )}
          </div>
        )}

        <div ref={listRef} id="pal-listbox" className="pal-list" role="listbox" aria-label={isSlash ? "Commands" : "Search results"}>
          {isSlash && slashState.unknown && (
            <div className="pal-slash-empty" role="status">
              No such command — here are all available commands:
            </div>
          )}
          {combined.map((it, n) => (
            <button
              key={`${it.kind}-${it.to}-${it.label}-${n}`}
              id={`pal-opt-${n}`}
              data-pal-idx={n}
              type="button"
              role="option"
              aria-selected={n === idx}
              className={"pal-row" + (n === idx ? " on" : "")}
              onMouseEnter={() => setIdx(n)}
              onClick={() => launch(it)}
            >
              <i style={it.color ? { background: `linear-gradient(135deg,${it.color[0]},${it.color[1]})`, color: "#fff" } : undefined}>
                <Icon name={it.icon} size={16} />
              </i>
              <div>
                {it.kind === "Command" && it.cmd ? (
                  <>
                    <b><code className="pal-cmd">{it.cmd}</code>{it.label !== it.cmd ? ` — ${it.label}` : ""}</b>
                    <small>
                      {it.hint}
                      {it.example ? <span className="pal-ex"> · e.g. <code>{it.example}</code></span> : null}
                    </small>
                  </>
                ) : (
                  <>
                    <b>{it.label}</b>
                    <small>{it.hint}</small>
                  </>
                )}
              </div>
              <span className="pal-kind">{it.kind}</span>
            </button>
          ))}
          {!isSlash && !q.trim() && (
            <div className="pal-hint-line">Type <code>/</code> for commands</div>
          )}
          {!combined.length && (
            <div className="faint" style={{ padding: 24, textAlign: "center" }}>
              No direct match for “{q}” — press <b>Ask AI</b> above to search knowledge &amp; guides.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export default Palette;

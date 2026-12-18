// Quick links on Home — your own shortcuts as cards, saved to your account (same store as before, shared by every device). Anyone can add, edit, reorder and remove their own.
// The icon is chosen from the link itself (its name and address); you can also pick one by hand.
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Icon } from "./bits";
import { uiConfirm, useDialogFocus } from "./ui";
import { safeHref } from "../lib/safe";
import { HoldButton, LiquidHeart } from "../motion";
import "./quicklinks.css";

type QL = { n: string; u: string; c?: string; f?: string; s?: string; i?: string; fav?: boolean };
type Store = { links: () => QL[]; set: (l: QL[]) => void; reset: () => void; ctx: () => string };
const store = () => (window as unknown as { GA_QL?: Store }).GA_QL;
const COLORS = ["#64d2ff", "#0a84ff", "#5e5ce6", "#bf5af2", "#ff6ad5", "#ff2d55", "#ff453a", "#ff9f0a", "#ffd60a", "#30d158", "#00c7be", "#8e8e93"];
const PICK = ["globe", "plane", "server", "shield", "hard-drive", "key", "lock", "cloud", "activity", "box", "ticket", "layout-grid", "book-open", "file-text", "mail", "video", "sparkles", "chart", "database", "router", "wifi", "phone", "printer", "users", "calendar", "terminal", "settings", "wrench", "heart", "star", "home", "factory", "truck"];

// first match wins: words in the name or the address → icon
const RULES: [RegExp, string][] = [
  [/proxmox|pve|vmware|esxi|hyper-?v/i, "server"], [/opnsense|firewall|pfsense|fortigate|sophos/i, "shield"], [/truenas|nas\b|synology|qnap|storage|backup/i, "hard-drive"],
  [/authentik|sso|okta|keycloak|identity|entra|azure ?ad|login|password/i, "key"], [/vault|bitwarden|1password|keepass|secret/i, "lock"], [/cloudflare|aws|azure|gcp|cloud|onedrive|dropbox/i, "cloud"],
  [/grafana|prometheus|stats|metrics|monitor|uptime|status|zabbix|netdata/i, "activity"], [/loki|logs?|explore|kibana|splunk/i, "file-text"], [/snipe|inventory|asset|stock|warehouse/i, "box"],
  [/ticket|helpdesk|zammad|jira|servicedesk|osticket|help\./i, "ticket"], [/tasks?|boards?|vikunja|trello|kanban|todo|asana/i, "layout-grid"], [/wiki|bookstack|docs|confluence|notion|knowledge/i, "book-open"],
  [/pdf|paperless|document/i, "file-text"], [/mail|outlook|gmail|webmail|exchange|office365|m365|microsoft/i, "mail"], [/youtube|video|vimeo|netflix|stream|cctv|camera|nvr/i, "video"],
  [/chatgpt|openai|claude|perplexity|gemini|copilot|ollama|\bai\b|assistant/i, "sparkles"], [/github|gitlab|bitbucket|code|dev\b/i, "terminal"], [/map|gps|track|traccar|waze/i, "globe"],
  [/translate|deepl|language/i, "chat"], [/wikipedia|wiki/i, "book-open"], [/netbox|ipam|network|switch|omada|unifi|router|vpn|headscale|tailscale/i, "router"], [/wifi|wi-fi|access ?point/i, "wifi"],
  [/phone|pbx|voip|grandstream|sip|3cx/i, "phone"], [/print|cups|toner/i, "printer"], [/fleet|mdm|intune|endpoint|android|headwind/i, "laptop"], [/mesh|remote|rdp|anydesk|teamviewer|vnc/i, "monitor"],
  [/sql|database|postgres|mysql|mongo|phpmyadmin/i, "database"], [/n8n|workflow|automation|zapier|ifttt/i, "zap"], [/hr|leave|payroll|people|staff/i, "users"], [/calendar|booking|meeting|schedule/i, "calendar"],
  [/erp|factory|plant|production|sap|oracle/i, "factory"], [/fuel|truck|fleet|transport|logistic/i, "truck"], [/flight|travel|airline|airport/i, "plane"], [/bank|finance|invoice|account|tally|quickbooks/i, "coins"], [/news|blog|press/i, "megaphone"],
];
const iconFor = (q: QL): string => {
  if (q.i && PICK.includes(q.i)) return q.i;
  let host = ""; try { host = new URL(q.u, location.href).hostname; } catch { /* relative */ }
  const hay = `${q.n} ${host} ${q.u}`;
  for (const [re, ic] of RULES) if (re.test(hay)) return ic;
  return q.u.startsWith("/") ? "home" : "globe";
};
const hostOf = (u: string) => { try { const x = new URL(u, location.href); return x.origin === location.origin ? x.pathname : x.hostname.replace(/^www\./, ""); } catch { return u; } };
const okUrl = (u: string) => /^(https?:\/\/[^\s"'<>]+|\/(?!\/)[^\s"'<>]*)$/i.test(u);
const col = (c?: string) => (c && /^#[0-9a-f]{3,8}$/i.test(c) ? c : "#64d2ff");

function Editor({ cur, onSave, onDelete, onClose }: { cur: QL; onSave: (q: QL) => void; onDelete?: () => void; onClose: () => void }) {
  const [n, setN] = useState(cur.n), [u, setU] = useState(cur.u), [f, setF] = useState(cur.f || ""), [c, setC] = useState(col(cur.c)), [i, setI] = useState(cur.i || ""), [err, setErr] = useState("");
  const ref = useRef<HTMLInputElement>(null);
  const dlgRef = useRef<HTMLFormElement>(null);
  useDialogFocus(dlgRef, onClose);
  useEffect(() => { ref.current?.focus(); }, []);
  const auto = iconFor({ n, u, i: "" });
  const go = () => { if (!n.trim()) return setErr("Give the link a name."); if (!okUrl(u.trim())) return setErr("The address must start with https://, http:// or /"); onSave({ ...cur, n: n.trim().slice(0, 40), u: u.trim().slice(0, 500), c, ...(f.trim() ? { f: f.trim().slice(0, 30) } : { f: undefined }), ...(i ? { i } : { i: undefined }) }); };
  return <div className="ql-bg" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}><form ref={dlgRef} tabIndex={-1} className="ql-dlg" role="dialog" aria-modal="true" aria-label="Quick link" onSubmit={e => { e.preventDefault(); go(); }}>
    <h3>{cur.n ? "Edit link" : "Add a quick link"}</h3><p className="faint">Saved to your account — it follows you to every browser and device.</p>
    <div className="ql-prev" style={{ ["--c" as string]: c }}><i><Icon name={i || auto} size={26} /></i><span><b>{n || "Name"}</b><small>{hostOf(u)}</small></span></div>
    <label>Name <span aria-hidden="true">*</span><input ref={ref} required value={n} maxLength={40} onChange={e => setN(e.target.value)} placeholder="e.g. Proxmox" /></label>
    <label>Address <span aria-hidden="true">*</span><input required value={u} maxLength={500} onChange={e => setU(e.target.value)} placeholder="https://… or /page" spellCheck={false} /></label>
    <label>Folder <small>(optional — same folder = grouped)</small><input value={f} maxLength={30} onChange={e => setF(e.target.value)} placeholder="e.g. Infrastructure" /></label>
    <div className="ql-sw" aria-label="Colour">{COLORS.map(x => <button key={x} type="button" className={x === c ? "on" : ""} style={{ ["--c" as string]: x }} onClick={() => setC(x)} aria-label={`Colour ${x}`} />)}</div>
    <div className="ql-ic" aria-label="Icon"><button type="button" className={!i ? "on" : ""} onClick={() => setI("")} title="Chosen from the name and address" aria-label="Auto icon"><Icon name={auto} size={18} /><small>Auto</small></button>
      {PICK.map(x => <button key={x} type="button" className={x === i ? "on" : ""} onClick={() => setI(x)} title={x} aria-label={`${x} icon`}><Icon name={x} size={18} /></button>)}</div>
    {err && <p className="bad">{err}</p>}
    <div className="ql-row">{onDelete && <HoldButton className="btn danger" onConfirm={onDelete} aria-label="Hold to remove quick link">Hold to remove</HoldButton>}<span style={{ flex: 1 }} /><button type="button" className="btn" onClick={onClose}>Cancel</button><button type="submit" className="btn primary">Save</button></div></form></div>;
}

export default function QuickLinks() {
  const nav = useNavigate();
  const [links, setLinks] = useState<QL[] | null>(null), [edit, setEdit] = useState(false), [dlg, setDlg] = useState<{ i: number } | null>(null), [drag, setDrag] = useState(-1), [over, setOver] = useState(-1);
  useEffect(() => {
    const read = () => { const s = store(); if (s) setLinks(s.links()); };
    read();
    let tries = 0;
    const t = setInterval(() => { if (store()) { read(); clearInterval(t); } else if (++tries >= 20) clearInterval(t); }, 300);
    addEventListener("ga:ql", read); return () => { clearInterval(t); removeEventListener("ga:ql", read); };
  }, []);
  if (!links) return null;
  const save = (l: QL[]) => { store()?.set(l); setLinks(l); };
  const open = (q: QL) => { const u = safeHref(q.u); if (!u) return; if (u.startsWith("/")) nav(u); else window.open(u, "_blank", "noopener,noreferrer"); };
  const folders = [...new Set(links.map(l => l.f).filter(Boolean))] as string[];
  const groups: [string, number[]][] = [["", links.map((l, i) => (l.f ? -1 : i)).filter(i => i >= 0)], ...folders.map(f => [f, links.map((l, i) => (l.f === f ? i : -1)).filter(i => i >= 0)] as [string, number[]])];
  const card = (i: number) => { const q = links[i]; return (
    <div key={i} className={`ql-card ${edit ? "edit" : ""} ${drag === i ? "drag" : ""} ${over === i && drag !== i ? "over" : ""}`} style={{ ["--c" as string]: col(q.c) }} draggable={edit}
      onDragStart={e => { setDrag(i); e.dataTransfer.effectAllowed = "move"; }} onDragOver={e => { if (drag >= 0) { e.preventDefault(); setOver(i); } }} onDragEnd={() => { setDrag(-1); setOver(-1); }}
      onDrop={e => { e.preventDefault(); if (drag >= 0 && drag !== i) { const l = links.slice(), [m] = l.splice(drag, 1); l.splice(i, 0, m); save(l); } setDrag(-1); setOver(-1); }}>
      <button className="ql-main" onClick={() => (edit ? setDlg({ i }) : open(q))} title={q.u}>
        <i><Icon name={iconFor(q)} size={24} /></i><span><b>{q.n}</b><small>{hostOf(q.u)}</small></span></button>
      {!edit && (
        <LiquidHeart
          variant="heart"
          size={14}
          className="ql-fav"
          active={!!q.fav}
          label={q.fav ? `Remove ${q.n} from favourites` : `Favourite ${q.n}`}
          title={q.fav ? "Unfavourite" : "Favourite"}
          stopPropagation
          onToggle={() => save(links.map((x, j) => (j === i ? { ...x, fav: !x.fav } : x)))}
        />
      )}
      {edit && <button className="ql-x" aria-label={`Remove ${q.n}`} onClick={() => save(links.filter((_, j) => j !== i))}>✕</button>}
    </div>); };
  return (
    <section className="panel glass ql" data-tour="quick-links">
      <header><h2>Quick links</h2><small>your own shortcuts · anyone can edit theirs</small><span style={{ flex: 1 }} />
        {edit && <button className="btn" onClick={async () => { if (await uiConfirm({ title: "Reset quick links", text: "Put your quick links back to the standard set?", danger: true, confirmLabel: "Reset" })) store()?.reset(); }}>Reset</button>}
        <button className="btn" onClick={() => setDlg({ i: -1 })}>＋ Add</button><button className={`btn ${edit ? "primary" : ""}`} onClick={() => setEdit(e => !e)}>{edit ? "Done" : "Edit"}</button></header>
      {!links.length && <p className="faint">No quick links yet — press “＋ Add” to make your first card.</p>}
      {groups.map(([g, idx]) => idx.length > 0 && <div key={g || "x"} className="ql-grp">{g && <h3>{g}</h3>}<div className="ql-grid">{idx.map(card)}{!g && edit && <button className="ql-add" onClick={() => setDlg({ i: -1 })}>＋<small>Add link</small></button>}</div></div>)}
      {dlg && <Editor cur={dlg.i >= 0 ? links[dlg.i] : { n: "", u: "https://", c: COLORS[links.length % COLORS.length] }} onClose={() => setDlg(null)}
        onSave={q => { const l = links.slice(); if (dlg.i >= 0) l[dlg.i] = q; else l.push(q); save(l); setDlg(null); }} onDelete={dlg.i >= 0 ? () => { save(links.filter((_, j) => j !== dlg.i)); setDlg(null); } : undefined} />}
    </section>
  );
}

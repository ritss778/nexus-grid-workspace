// Asset confirmation: IT sends a form to people; each person ticks the equipment Snipe-IT says they have and adds anything
// missing; IT gets a notification and a review pop-up that updates Snipe-IT (check in, check out, fix serials, notes).
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate, useSearchParams } from "react-router-dom";
import { api } from "../api";
import { localDateOffsetIso } from "../lib/safe";
import { ago, Icon } from "../components/bits";
import { HBars, SERIES } from "../components/charts";
import { type Hit, MultiPicker } from "../components/pickers";
import { Badge, Modal, PageHeader, Skeleton } from "../components/ui";
import { useApp } from "../store";
import { PersonLink } from "./People";

type Item = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
interface Req { id: number; batch: string; username: string; name: string; message: string; due: string; created_at: string; created_by: string; status: string; submitted_at: string | null; reviewed_at: string | null; reviewed_by: string; count: number; missing?: number; different?: number; extra?: number; expected?: Item; response?: Item; review?: Item }
const TONE: Record<string, string> = { sent: "info", submitted: "warn", reviewed: "ok" };
const LABEL: Record<string, string> = { sent: "waiting for them", submitted: "to review", reviewed: "done" };
const KIND_ICON: Record<string, string> = { asset: "laptop", license: "key", accessory: "package", consumable: "layers" };
// an icon that matches the item: by kind first (licence, accessory…), then by its Snipe-IT category / name
export function itemIcon(it: Item) {
  if (it.kind && it.kind !== "asset") return KIND_ICON[it.kind] || "box";
  const c = `${it.category || ""} ${it.name || ""} ${it.model || ""}`.toLowerCase();
  const m: [RegExp, string][] = [[/monitor|display|screen/, "monitor"], [/laptop|notebook|vivobook|thinkpad|macbook|elitebook/, "laptop"], [/server|nas/, "server"], [/desktop|pc\b|workstation|tower/, "monitor"],
    [/printer|label/, "printer"], [/phone|mobile|iphone|galaxy/, "smartphone"], [/tablet|ipad|tab\b/, "smartphone"], [/router|switch|access point|firewall|network/, "router"],
    [/usb|flash|drive|disk|ssd|storage/, "hard-drive"], [/keyboard|mouse/, "sliders"], [/headset|camera|webcam/, "camera"], [/ups|power|battery/, "zap"], [/licen[cs]e|software/, "key"]];
  return (m.find(([r]) => r.test(c)) || [null, "box"])[1];
}
const t = (s: string | null) => (s ? ago(new Date(s).getTime() / 1000) : "");

interface ItemReq { id: number; username: string; name: string; submitted_by: string; action: string; category: string; item_id: string; payload: Item; status: string; created_at: string; reviewed_at: string | null; reviewed_by: string; review_note: string }

function guessType(cat: string) {
  const c = cat.toLowerCase();
  if (/laptop|notebook/.test(c)) return "Laptop";
  if (/desktop|pc|workstation/.test(c)) return "Desktop";
  if (/monitor|display|screen/.test(c)) return "Monitor";
  if (/phone|mobile/.test(c)) return "Mobile phone";
  if (/tablet|ipad/.test(c)) return "Tablet";
  if (/headset|audio/.test(c)) return "Headset";
  if (/dock/.test(c)) return "Docking station";
  if (/keyboard|mouse/.test(c)) return "Keyboard / mouse";
  if (/printer/.test(c)) return "Printer";
  if (/sim/.test(c)) return "SIM card";
  return "";
}

export function AssetSuggestInput({ value, placeholder, disabled, noSuggest, onChange, onPick }: { value: string; placeholder: string; disabled?: boolean; noSuggest?: boolean; onChange: (v: string) => void; onPick: (a: Item) => void }) {
  const [hits, setHits] = useState<Item[]>([]), [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ left: number; top?: number; bottom?: number; width: number; maxH: number }>({ left: 0, top: 0, width: 320, maxH: 260 });
  const ref = useRef<HTMLDivElement>(null);
  const updatePos = useCallback(() => {
    const r = ref.current?.getBoundingClientRect();
    if (!r) return;
    const below = innerHeight - r.bottom - 12;
    const above = r.top - 12;
    const goUp = below < 180 && above > below;
    const maxH = Math.max(140, Math.min(280, goUp ? above : below));
    const left = Math.min(r.left, Math.max(8, innerWidth - Math.max(r.width, 320) - 8)), width = Math.max(r.width, 320);
    setPos(goUp ? { left, bottom: innerHeight - r.top + 4, width, maxH } : { left, top: r.bottom + 4, width, maxH });
  }, []);
  useEffect(() => {
    if (!open) return;
    updatePos();
    addEventListener("resize", updatePos);
    addEventListener("scroll", updatePos, true);
    return () => { removeEventListener("resize", updatePos); removeEventListener("scroll", updatePos, true); };
  }, [open, updatePos]);
  useEffect(() => {
    if (disabled || !open || noSuggest) { setHits([]); return; }
    const q = value.trim();
    if (q.length < 3) { setHits([]); return; }
    let alive = true;
    const id = window.setTimeout(() => {
      api.get<{ assets: Item[] }>(`/api/my-assets/suggest?q=${encodeURIComponent(q)}`).then(d => { if (alive) { setHits(d.assets || []); updatePos(); } }).catch(() => { if (alive) setHits([]); });
    }, 200);
    return () => { alive = false; window.clearTimeout(id); };
  }, [value, open, disabled, noSuggest, updatePos]);
  return (
    <div className="ac" ref={ref}>
      <input className="input" disabled={disabled} placeholder={placeholder} value={value}
        onFocus={() => { setOpen(true); updatePos(); }} onBlur={() => setTimeout(() => setOpen(false), 160)}
        onKeyDown={e => { if (e.key === "Escape" && open) { e.stopPropagation(); setOpen(false); } }}
        onChange={e => { onChange(e.target.value); setOpen(true); updatePos(); }} />
      {open && hits.length > 0 && createPortal(
        <div className="ac-list glass portal" style={{ left: pos.left, top: pos.top, bottom: pos.bottom, width: pos.width, maxHeight: pos.maxH }} onMouseDown={e => e.preventDefault()}>
          {hits.map(a => (
            <button key={a.id} type="button" onMouseDown={() => { onPick(a); setOpen(false); }}>
              <span><b>{a.tag ? `${a.tag} · ` : ""}{a.name || a.model || "Asset"}</b><small className="faint"> {[a.model, a.serial && `S/N ${a.serial}`, a.category, a.assigned && `assigned: ${a.assigned}`].filter(Boolean).join(" · ")}</small></span>
            </button>
          ))}
        </div>,
        document.body,
      )}
    </div>
  );
}

// ------------------------------------------------------------------ admin page
export default function AssetConfirm() {
  const { can, toast } = useApp();
  const [sp, setSp] = useSearchParams();
  const [d, setD] = useState<{ requests: Req[]; can_edit: boolean } | null>(null), [err, setErr] = useState("");
  const [itemReqs, setItemReqs] = useState<ItemReq[]>([]);
  const [send, setSend] = useState(!!sp.get("to")), [st, setSt] = useState("submitted"), [q, setQ] = useState("");
  const allowed = can("feature:asset_confirm");
  const load = useCallback(() => {
    if (!allowed) return Promise.resolve();
    return Promise.all([
      api.get<{ requests: Req[]; can_edit: boolean }>("/api/asset-confirm").then(setD),
      api.get<{ requests: ItemReq[] }>("/api/item-requests?status=pending").then(x => setItemReqs(x.requests || [])).catch(() => setItemReqs([])),
    ]).catch(e => setErr((e as Error).message));
  }, [allowed]);
  const [deciding, setDeciding] = useState(0);
  const decideItemReq = async (id: number, decision: "approved" | "rejected", checkoutSnipe = false) => {
    if (deciding) return;
    setDeciding(id);
    try {
      await api.post(`/api/item-requests/${id}/decide`, { decision, checkout_snipe: checkoutSnipe });
      toast(`Request ${decision}`);
      load();
    } catch (e) { toast((e as Error).message); load(); } finally { setDeciding(0); }
  };
  useEffect(() => { if (allowed) load(); }, [load, allowed]);
  const review = sp.get("review");
  if (!allowed) return <div className="page"><PageHeader title="Asset confirmation" icon="clipboard-check" /><div className="empty">You don't have access to this.</div></div>;
  const rs = (d?.requests || []).filter(r => (st === "all" || r.status === st) && (!q || `${r.name} ${r.username}`.toLowerCase().includes(q.toLowerCase())));
  const n = (s: string) => (d?.requests || []).filter(r => r.status === s).length;
  const batches = Object.values((d?.requests || []).reduce((a: Record<string, Req[]>, r) => { (a[r.batch] ||= []).push(r); return a; }, {})).slice(0, 6);
  return (
    <div className="page">
      <PageHeader title="Asset confirmation" sub="Ask people to confirm the IT equipment they hold · review their answers and update Snipe-IT" icon="clipboard-check" color={["#22a86a", "#1797c8"]}
        actions={d?.can_edit && <button className="btn primary" onClick={() => setSend(true)}><Icon name="send" size={15} />Send a form</button>} />
      {itemReqs.length > 0 && (
        <section className="glass" style={{ padding: 16 }}>
          <h3 style={{ margin: "0 0 10px" }}>Profile equipment, SIM &amp; software changes <Badge tone="warn">{itemReqs.length} pending</Badge></h3>
          <div className="ac-list">
            {itemReqs.map(ir => {
              const p = ir.payload || {};
              const title = p.title || p.make_model || p.number || p.license || p.tag || ir.category;
              const sub = [ir.category, ir.action, p.serial && `S/N ${p.serial}`, p.tag && `Tag ${p.tag}`, p.number, p.license, p.note, p.snipe && `Snipe-IT record: ${[p.snipe.tag, p.snipe.name, p.snipe.serial && `S/N ${p.snipe.serial}`].filter(Boolean).join(" ")} — ${p.snipe.assigned ? `with ${p.snipe.assigned}` : "free"}`].filter(Boolean).join(" · ");
              return (
                <div key={ir.id} className="ac-row" style={{ cursor: "default" }}>
                  <span className="grow"><PersonLink username={ir.username} name={ir.name || ir.username} /> · <b>{title}</b><small>{sub} · requested {t(ir.created_at)}</small></span>
                  {d?.can_edit && (
                    <span className="row-flex">
                      {p.snipe_id ? <button className="btn xs primary" disabled={!!deciding} onClick={() => decideItemReq(ir.id, "approved", true)}>Approve &amp; assign</button> : null}
                      <button className="btn xs primary" disabled={!!deciding} onClick={() => decideItemReq(ir.id, "approved", false)}>Approve</button>
                      <button className="btn xs danger" disabled={!!deciding} onClick={() => decideItemReq(ir.id, "rejected", false)}>Decline</button>
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}
      {err ? <div className="empty err">{err}</div> : !d ? <Skeleton rows={6} /> : <>
        <section className="tiles bill-tiles anim-stagger">
          {[["submitted", "To review", "warn"], ["sent", "Waiting for answers", "info"], ["reviewed", "Done", "ok"]].map(([k, l]) => <button key={k} className={"kpi-tile glass" + (st === k ? " on" : "")} onClick={() => setSt(k)}><small>{l}</small><b>{n(k)}</b><em>{k === "submitted" ? "answers to check" : k === "sent" ? "people yet to reply" : "updated in Snipe-IT"}</em></button>)}
          <div className="kpi-tile glass"><small>Reported missing</small><b>{d.requests.reduce((s, r) => s + (r.missing || 0), 0)}</b><em>{d.requests.reduce((s, r) => s + (r.extra || 0), 0)} extra item(s) reported</em></div>
        </section>
        {batches.length > 0 && <section className="viz-grid2">
          <HBars title="Replies per round" sub="share of people who answered" color={SERIES[3]} fmt={v => `${Math.round(v)}%`}
            rows={batches.map(b => ({ label: `${b[0].batch.slice(0, 8).replace(/(\d{4})(\d{2})(\d{2})/, "$3/$2/$1")} · ${b.length} people`, value: (b.filter(r => r.status !== "sent").length / b.length) * 100, note: `${b.filter(r => r.status !== "sent").length} of ${b.length}` }))} />
        </section>}
        <section className="glass bill-table">
          <div className="toolbar flat">
            <div className="search2"><Icon name="search" size={15} /><input placeholder="Search people…" value={q} onChange={e => setQ(e.target.value)} /></div>
            <div className="seg">{[["submitted", "To review"], ["sent", "Waiting"], ["reviewed", "Done"], ["all", "All"]].map(([k, l]) => <button key={k} className={st === k ? "on" : ""} onClick={() => setSt(k)}>{l}</button>)}</div>
          </div>
          {rs.length === 0 ? <div className="empty">Nothing here.</div> : (
            <div className="ac-list">
              {rs.map(r => (
                <button key={r.id} className="ac-row" onClick={() => setSp(p => { p.set("review", String(r.id)); return p; })}>
                  <span className="avatar">{r.name.split(" ").map(x => x[0]).join("").slice(0, 2).toUpperCase()}</span>
                  <span className="grow"><PersonLink username={r.username} name={r.name} /><small>{r.username} · sent {t(r.created_at)} by {r.created_by}{r.due ? ` · due ${r.due}` : ""}</small></span>
                  <span className="chips sm">{r.count > 0 && <Badge>{r.count} listed</Badge>}{!!r.missing && <Badge tone="crit">{r.missing} not with them</Badge>}{!!r.different && <Badge tone="warn">{r.different} differ</Badge>}{!!r.extra && <Badge tone="warn">{r.extra} extra</Badge>}</span>
                  <Badge tone={TONE[r.status]}>{LABEL[r.status] || r.status}</Badge>
                  {r.status === "sent" && d.can_edit && <span className="ib sm" role="button" title="Send a reminder" onClick={async e => { e.stopPropagation(); await api.post(`/api/asset-confirm/${r.id}/remind`); }}><Icon name="bell" size={14} /></span>}
                </button>
              ))}
            </div>
          )}
        </section>
      </>}
      {send && <SendForm initial={sp.get("to") || ""} onClose={() => setSend(false)} onDone={() => { setSend(false); setSt("sent"); load(); }} />}
      {review && <Review id={+review} canEdit={!!d?.can_edit} onClose={() => setSp(p => { p.delete("review"); return p; })} onDone={() => { setSp(p => { p.delete("review"); return p; }); load(); }} />}
    </div>
  );
}

function SendForm({ initial, onClose, onDone }: { initial?: string; onClose: () => void; onDone: () => void }) {
  const { toast } = useApp();
  const [who, setWho] = useState<Hit[]>(initial ? [{ kind: "user", key: initial, label: initial, sub: "" }] : []), [everyone, setEveryone] = useState(false), [busy, setBusy] = useState(false);
  const due0 = localDateOffsetIso(7);
  const [msg, setMsg] = useState("IT is updating the equipment register. Please check the list below, tick what you have with you, and add anything that is missing (laptop, phone, monitor, headset, dock…)."), [due, setDue] = useState(due0);
  const go = async () => {
    setBusy(true);
    try {
      const r = await api.post<{ sent: number }>("/api/asset-confirm/send", { usernames: who.filter(w => w.kind === "user").map(w => w.key), groups: who.filter(w => w.kind === "group").map(w => w.key), everyone, message: msg, due });
      toast(`Form sent to ${r.sent} people`); onDone();
    } catch (e) { toast((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <Modal title="Send an asset confirmation form" onClose={onClose} width={600}
      footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy || (!who.length && !everyone)} onClick={go}><Icon name="send" size={14} />{busy ? "Collecting their items from Snipe-IT…" : "Send"}</button></>}>
      <div className="field"><label>Send to</label><MultiPicker value={who} onChange={setWho} /></div>
      <label className="chk"><input type="checkbox" checked={everyone} onChange={e => setEveryone(e.target.checked)} />Everyone with an AD account</label>
      <div className="field"><label>Message</label><textarea className="input" rows={4} value={msg} onChange={e => setMsg(e.target.value)} /></div>
      <div className="field"><label>Reply by</label><input className="input" type="date" value={due} onChange={e => setDue(e.target.value)} /></div>
      <p className="faint small">Each person gets a notification and a form listing what Snipe-IT shows under their name. When they answer, you get a notification and a pop-up to update the inventory.</p>
    </Modal>
  );
}

const HAVE: Record<string, [string, string]> = { yes: ["Have it", "ok"], no: ["Don't have it", "crit"], different: ["Details differ", "warn"] };

export function Review({ id, canEdit, onClose, onDone }: { id: number; canEdit: boolean; onClose: () => void; onDone: () => void }) {
  const { toast } = useApp();
  const [r, setR] = useState<Req | null>(null), [busy, setBusy] = useState(false), [note, setNote] = useState("");
  const [ops, setOps] = useState<Record<string, Item>>({});
  const [found, setFound] = useState<Record<number, Item[]>>({});
  useEffect(() => {
    let alive = true;
    api.get<Req>(`/api/asset-confirm/${id}`).then(x => {
      if (!alive) return;
      setR(x);
      const o: Record<string, Item> = {};       // sensible defaults: audit what they have, check in what they don't, note differences
      (x.response?.items || []).forEach((it: Item, i: number) => {
        if (it.kind !== "asset" || !it.id) return;
        o["i" + i] = it.have === "yes" ? { op: "audit", id: it.id } : it.have === "no" ? { op: "checkin", id: it.id } : { op: "note_add", id: it.id, note: `${x.name} says: ${it.note || "details differ"}${it.serial ? ` (serial they see: ${it.serial})` : ""}` };
      });
      setOps(o);
    }).catch(e => { if (alive) toast((e as Error).message); });
    return () => { alive = false; };
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  const look = async (i: number, q: string) => { if (!q.trim()) return; try { const d = await api.get<{ assets: Item[] }>(`/api/asset-confirm-lookup?q=${encodeURIComponent(q)}`); setFound(f => ({ ...f, [i]: d.assets })); } catch (e) { toast((e as Error).message); } };
  const apply = async () => {
    setBusy(true);
    try {
      const res = await api.post<{ results: Item[] }>(`/api/asset-confirm/${id}/review`, { ops: Object.values(ops).filter(o => o.op !== "skip"), note });
      const bad = res.results.filter(x => !x.ok);
      toast(bad.length ? `${res.results.length - bad.length} updated, ${bad.length} failed: ${bad[0].error}` : `Snipe-IT updated (${res.results.length} change(s))`);
      onDone();
    } catch (e) { toast((e as Error).message); } finally { setBusy(false); }
  };
  if (!r) return <Modal title="Loading…" onClose={onClose}><Skeleton rows={5} /></Modal>;
  const resp = r.response || {}, items: Item[] = resp.items || [], extra: Item[] = resp.extra || [];
  return (
    <Modal title={<>{r.name} <Badge tone={TONE[r.status]}>{LABEL[r.status] || r.status}</Badge></>} onClose={onClose} width={760}
      footer={canEdit && r.status === "submitted" ? <><button className="btn" onClick={onClose}>Later</button><button className="btn primary" disabled={busy} onClick={apply}><Icon name="check" size={14} />{busy ? "Updating Snipe-IT…" : `Update inventory (${Object.values(ops).filter(o => o.op !== "skip").length})`}</button></> : <button className="btn" onClick={onClose}>Close</button>}>
      <p className="faint small">{r.username} · sent {t(r.created_at)} by {r.created_by}{r.submitted_at ? ` · answered ${t(r.submitted_at)}` : " · not answered yet"}{r.reviewed_at ? ` · reviewed by ${r.reviewed_by} ${t(r.reviewed_at)}` : ""}</p>
      {r.status === "sent" ? <div className="empty">They haven't answered yet. {(r.expected?.items || []).length} item(s) were listed for them.</div> : <>
        {resp.comment && <blockquote className="quote">“{resp.comment}”{resp.location ? <small> — works at {resp.location}</small> : null}</blockquote>}
        <h4 className="sec">Listed in Snipe-IT</h4>
        {items.length === 0 && <div className="faint small">Nothing was listed under their name.</div>}
        <div className="rv-list">
          {items.map((it, i) => {
            const k = "i" + i, o = ops[k];
            return (
              <div key={k} className={"rv-item " + it.have}>
                <span className="mdi sm"><Icon name={itemIcon(it)} size={16} /></span>
                <div className="grow"><b>{it.name}</b><small>{[it.tag, it.serial && `S/N ${it.serial}`, it.kind !== "asset" && it.kind].filter(Boolean).join(" · ")}</small>{it.note && <small className="said">“{it.note}”</small>}</div>
                <Badge tone={HAVE[it.have]?.[1]}>{HAVE[it.have]?.[0] || it.have}</Badge>
                {canEdit && r.status === "submitted" && it.kind === "asset" && (
                  <select className="input sm" value={o?.op || "skip"} onChange={e => setOps(x => ({ ...x, [k]: { ...x[k], id: it.id, op: e.target.value, note: x[k]?.note || `${r.name} says: ${it.note || ""}` } }))}>
                    <option value="audit">Mark audited (confirmed)</option><option value="checkin">Check it in (not with them)</option><option value="note_add">Add their note to the asset</option><option value="skip">Leave as is</option>
                  </select>)}
              </div>
            );
          })}
        </div>
        {extra.length > 0 && <>
          <h4 className="sec">Also with them (not listed)</h4>
          <div className="rv-list">
            {extra.map((x, i) => {
              const k = "x" + i;
              return (
                <div key={k} className="rv-item extra">
                  <span className="mdi sm"><Icon name="plus" size={16} /></span>
                  <div className="grow"><b>{x.type || "Item"} {x.make_model}</b><small>{[x.tag && `tag ${x.tag}`, x.serial && `S/N ${x.serial}`, x.note].filter(Boolean).join(" · ")}</small>
                    {canEdit && r.status === "submitted" && <div className="row-flex" style={{ marginTop: 6 }}>
                      <button className="btn xs" onClick={() => look(i, x.tag || x.serial || x.make_model)}><Icon name="search" size={12} />Find in Snipe-IT</button>
                      {(found[i] || []).map(a => <button key={a.id} className={"chip" + (ops[k]?.id === a.id ? " on" : "")} onClick={() => setOps(o => ({ ...o, [k]: { op: "checkout_user", id: a.id, username: r.username } }))}>{a.tag} · {a.name || a.model}{a.assigned ? ` (now: ${a.assigned})` : ""}</button>)}
                      {found[i] && !found[i].length && <span className="faint small">Not found — add it in Snipe-IT, then search again.</span>}
                    </div>}
                    {ops[k] && <small className="ok">→ will be checked out to {r.name}</small>}
                  </div>
                </div>
              );
            })}
          </div>
        </>}
        {canEdit && r.status === "submitted" && <div className="field" style={{ marginTop: 10 }}><label>Review note (kept with the form)</label><input className="input" value={note} onChange={e => setNote(e.target.value)} /></div>}
        {r.review?.ops?.length > 0 && <><h4 className="sec">What was changed</h4><ul className="small">{r.review!.ops.map((o: Item, i: number) => <li key={i}>{o.ok ? "✓" : "✗"} {o.op} #{o.id}{o.error ? ` — ${o.error}` : ""}</li>)}</ul></>}
      </>}
    </Modal>
  );
}

// ------------------------------------------------------------------ the person's own form
export function MyAssets() {
  const { toast } = useApp();
  const nav = useNavigate();
  const [sp] = useSearchParams();
  const [d, setD] = useState<Req[] | null>(null);
  const load = () => api.get<{ requests: Req[] }>("/api/asset-confirm/mine").then(x => setD(x.requests)).catch(() => setD([]));
  useEffect(() => { load(); }, []);
  const want = sp.get("r");
  const r = useMemo(() => (d || []).find(x => String(x.id) === want) || (d || []).find(x => x.status === "sent") || (d || [])[0], [d, want]);
  const [ans, setAns] = useState<Item[]>([]), [extra, setExtra] = useState<Item[]>([]), [comment, setComment] = useState(""), [loc, setLoc] = useState(""), [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!r) return;
    const prev = r.response?.items;
    setAns((r.expected?.items || []).map((it: Item, i: number) => ({ ...it, have: prev?.[i]?.have || "", note: prev?.[i]?.note || "" })));
    setExtra(r.response?.extra?.length ? r.response.extra : []); setComment(r.response?.comment || ""); setLoc(r.response?.location || "");
  }, [r]);
  const submit = async () => {
    setBusy(true);
    try { await api.post(`/api/asset-confirm/${r!.id}/submit`, { items: ans, extra, comment, location: loc }); toast("Thank you — IT has your answers"); load(); }
    catch (e) { toast((e as Error).message); } finally { setBusy(false); }
  };
  const done = ans.filter(a => a.have).length;
  const open = r?.status === "sent";
  return (
    <div className="page">
      <PageHeader title="My IT equipment" sub="Confirm what you have, so the company's equipment register is right" icon="clipboard-check" color={["#22a86a", "#1797c8"]} />
      {!d ? <Skeleton rows={5} /> : !r ? <div className="empty"><Icon name="clipboard-check" size={30} /><p>No confirmation form for you right now.</p><button className="btn" onClick={() => nav("/")}>Home</button></div> : (
        <section className="glass myassets">
          <header className="ma-head">
            <div><b>{open ? "Please confirm your equipment" : r.status === "reviewed" ? "Checked by IT — thank you" : "Answers sent — thank you"}</b><small>From {r.created_by} · {t(r.created_at)}{r.due ? ` · reply by ${r.due}` : ""}</small></div>
            {open && <div className="ma-prog"><i style={{ width: `${ans.length ? (done / ans.length) * 100 : 100}%` }} /><small>{done} of {ans.length}</small></div>}
          </header>
          {r.message && <p className="ma-msg">{r.message}</p>}
          <h4 className="sec">Listed under your name</h4>
          {ans.length === 0 && <div className="faint">IT has nothing listed under your name — add below anything company-owned that you use.</div>}
          <div className="ma-items">
            {ans.map((a, i) => (
              <div key={i} className={"ma-item " + (a.have || "")}>
                <span className="mdi"><Icon name={itemIcon(a)} size={20} /></span>
                <div className="grow"><b>{a.name}</b><small>{[a.manufacturer, a.model, a.tag && `Tag ${a.tag}`, a.serial && `S/N ${a.serial}`].filter(Boolean).join(" · ")}</small></div>
                <div className="seg ma-seg" role="radiogroup" aria-label={a.name}>
                  {Object.entries(HAVE).map(([k, [l]]) => <button key={k} role="radio" aria-checked={a.have === k} disabled={!open} className={a.have === k ? "on " + k : ""} onClick={() => setAns(x => x.map((y, j) => (j === i ? { ...y, have: k } : y)))}>{k === "yes" ? "✓ " : k === "no" ? "✗ " : "≠ "}{l}</button>)}
                </div>
                {(a.have === "no" || a.have === "different") && <input className="input ma-note" disabled={!open} placeholder={a.have === "no" ? "Where is it? (returned, with someone else, lost…)" : "What's different? (serial, model, damaged…)"} value={a.note} onChange={e => setAns(x => x.map((y, j) => (j === i ? { ...y, note: e.target.value } : y)))} />}
              </div>
            ))}
          </div>
          <h4 className="sec">Anything else company-owned with you?</h4>
          {extra.map((x, i) => {
            const fillAsset = (a: Item) => setExtra(v => v.map((y, j) => (j === i ? {
              ...y,
              type: guessType(String(a.category || "")) || y.type,
              make_model: [a.manufacturer, a.model].filter(Boolean).join(" ") || a.name || y.make_model,
              serial: a.serial || y.serial,
              tag: a.tag || y.tag,
            } : y)));
            const ph1 = x.type === "SIM card" ? "Operator & plan (type to search)" : x.type === "Software" ? "Software / license name" : "Make & model (type to search)";
            const ph2 = x.type === "SIM card" ? "Mobile / SIM number" : x.type === "Software" ? "License key (optional)" : "Serial no. (on the label)";
            return (
              <div key={i} className="ma-extra">
                <select className="input" disabled={!open} value={x.type} onChange={e => setExtra(v => v.map((y, j) => (j === i ? { ...y, type: e.target.value } : y)))}>{["Laptop", "Desktop", "Monitor", "Mobile phone", "Tablet", "Headset", "Docking station", "Keyboard / mouse", "Printer", "SIM card", "Software", "Other"].map(o => <option key={o}>{o}</option>)}</select>
                <AssetSuggestInput disabled={!open} placeholder={ph1} value={x.make_model} onChange={val => setExtra(v => v.map((y, j) => (j === i ? { ...y, make_model: val } : y)))} onPick={fillAsset} />
                <AssetSuggestInput disabled={!open} noSuggest={x.type === "Software"} placeholder={ph2} value={x.serial} onChange={val => setExtra(v => v.map((y, j) => (j === i ? { ...y, serial: val } : y)))} onPick={fillAsset} />
                <AssetSuggestInput disabled={!open} placeholder="Asset tag (optional)" value={x.tag} onChange={val => setExtra(v => v.map((y, j) => (j === i ? { ...y, tag: val } : y)))} onPick={fillAsset} />
                {open && <button className="ib" title="Remove" onClick={() => setExtra(v => v.filter((_, j) => j !== i))}><Icon name="trash" size={14} /></button>}
              </div>
            );
          })}
          {open && <button className="btn sm" onClick={() => setExtra(v => [...v, { type: "Laptop", make_model: "", serial: "", tag: "", note: "" }])}><Icon name="plus" size={14} />Add an item</button>}
          <div className="form-grid" style={{ marginTop: 12 }}>
            <div className="field"><label>Where do you usually work?</label><input className="input" disabled={!open} value={loc} onChange={e => setLoc(e.target.value)} placeholder="Office, floor, site…" /></div>
            <div className="field"><label>Anything else for IT?</label><input className="input" disabled={!open} value={comment} onChange={e => setComment(e.target.value)} /></div>
          </div>
          {open && <div className="ma-foot"><span className="faint small">{done < ans.length ? `Answer ${ans.length - done} more item(s) to send.` : "Ready to send."}</span><button className="btn primary" disabled={busy || done < ans.length} onClick={submit}><Icon name="send" size={14} />{busy ? "Sending…" : "Send to IT"}</button></div>}
        </section>
      )}
    </div>
  );
}

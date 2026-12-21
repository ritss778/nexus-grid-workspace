// Personal action cards: everything (titles, wording, endpoints) comes from the server, which lists them only for the people
// allowed to see them. Nothing specific to any card lives in this bundle.
import { useState } from "react";
import { api } from "../api";
import { useApp, usePoll } from "../store";
import { Icon } from "./bits";
import { uiConfirm } from "./ui";
import { Card } from "./HomeCards";

export interface PrivateCardSpec {
  id: string; title: string; icon: string; poll: string; every?: number;
  action?: { label: string; busy: string; post: string; confirm_title: string; confirm_text: string; done: string; cooldown_ms?: number };
}
interface PrivateState { live: boolean; summary: string; detail?: string; error?: string }

function One({ w }: { w: PrivateCardSpec }) {
  const { toast } = useApp();
  const { data, error, refresh } = usePoll<PrivateState>(w.poll, w.every || 15000);
  const [busy, setBusy] = useState(false);
  const a = w.action;
  const run = async () => {
    if (!a || busy) return;
    if (!(await uiConfirm({ title: a.confirm_title, text: a.confirm_text, confirmLabel: a.label }))) return;
    setBusy(true);
    try { await api.post(a.post); toast(a.done); setTimeout(refresh, 1500); }
    catch (e) { toast((e as Error).message); }
    finally { setTimeout(() => setBusy(false), a.cooldown_ms ?? 5000); }
  };
  return <Card title={w.title} icon={w.icon}>
    <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
      <div style={{ flex: "1 1 140px", minWidth: 0 }}>
        <b>{data ? data.summary : error ? "Unavailable" : "Checking…"}</b>
        <div className="faint" style={{ fontSize: 12 }}>{data?.live ? (data.detail || "") : (data?.error || error || "")}</div>
      </div>
      {a && <button className="btn primary" onClick={run} disabled={busy || !data?.live} aria-label={a.label}>
        <Icon name="unlock" size={15} /> {busy ? a.busy : a.label}
      </button>}
    </div>
  </Card>;
}

export default function PrivateCards({ items }: { items: PrivateCardSpec[] }) {
  return <>{items.map(w => <One key={w.id} w={w} />)}</>;
}

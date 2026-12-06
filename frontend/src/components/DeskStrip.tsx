// A one-line "IT desk" strip for superadmins at the top of Home: requests waiting for approval, the next renewal, today's work-log size. Hidden for everyone else.
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api";
import { useApp } from "../store";
import "../pages/infra.css";

type D = { purchases: { status: string; item: string; sent: number }[]; renewals: { name: string; due: string }[]; worklog: { lines: string[] } };
export default function DeskStrip() {
  const { me } = useApp();
  const [d, setD] = useState<D | null>(null);
  useEffect(() => { if (!me.user.superadmin) return; let live = true; const load = () => api.get<D>("/api/automations/desk").then(x => live && setD(x)).catch(() => { }); load(); const t = setInterval(load, 120000); return () => { live = false; clearInterval(t); }; }, [me.user.superadmin]);
  if (!d) return null;
  const waiting = (d.purchases || []).filter(x => x.status === "waiting"), old = waiting.filter(x => Date.now() / 1000 - x.sent > 3 * 86400);
  const next = (d.renewals || []).map(r => ({ ...r, n: Math.round((new Date(r.due + "T00:00:00").getTime() - Date.now()) / 86400000) })).sort((a, b) => a.n - b.n)[0];
  const logLines = d.worklog?.lines || [];
  if (!waiting.length && !next && !logLines.length) return null;
  const chip = (cls: string, t: string) => <span className={"ds-chip " + cls}>{t}</span>;
  return (
    <Link to="/automations" className="ds-strip glass" aria-label="Open the IT desk">
      <b>IT desk</b>
      {chip(old.length ? "warn" : "", `${waiting.length} waiting for approval${old.length ? ` · ${old.length} over 3 days` : ""}`)}
      {next && chip(next.n < 0 ? "bad" : next.n <= 14 ? "warn" : "", `${next.name}: ${next.n < 0 ? `overdue ${-next.n} d` : next.n === 0 ? "today" : `in ${next.n} d`}`)}
      {chip("", `Work log: ${logLines.length} item${logLines.length === 1 ? "" : "s"} today`)}
      <span style={{ flex: 1 }} /><small>Open ›</small>
    </Link>
  );
}

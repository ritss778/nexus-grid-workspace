// Who gets alerts — admin view for Phone app (ntfy) and WhatsApp recipients.
import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import { safeUrl } from "../core/sanitize";
import { Icon } from "../components/bits";
import { Badge, Modal, Skeleton, uiConfirm } from "../components/ui";
import { useApp } from "../store";
import "./alert-recipients.css";

type Severity = "critical" | "warning" | "info";

type PushRecipient = {
  username: string;
  name?: string;
  title?: string;
  may_see_alerts: boolean;
  on: boolean;
  min_severity: Severity;
  quiet: null | { from: string; to: string };
  last: number | null;
  sent?: number;
};

type WhatsAppRecipient = {
  id: string | number;
  name: string;
  phone?: string;
  min_severity: Severity;
  active: boolean;
  tested_at?: number | string | null;
  error?: string | null;
};

type RecipientsResp = {
  push: PushRecipient[];
  whatsapp: WhatsAppRecipient[];
  how: string[];
  guide: string;
  note: string;
};

const SEV_OPTIONS: { value: Severity; label: string }[] = [
  { value: "critical", label: "Critical only" },
  { value: "warning", label: "Critical and warnings" },
  { value: "info", label: "Everything" },
];

function fmtAgo(ts?: number | string | null): string {
  if (ts == null || ts === "") return "—";
  const sec = typeof ts === "number" ? ts : Date.parse(ts) / 1000;
  if (!Number.isFinite(sec) || sec <= 0) return "—";
  const diff = Math.max(0, Date.now() / 1000 - sec);
  if (diff < 90) return "just now";
  if (diff < 3600) return `${Math.round(diff / 60)} min ago`;
  if (diff < 86400) return `${Math.round(diff / 3600)} h ago`;
  return `${Math.round(diff / 86400)} d ago`;
}

export function AlertRecipients() {
  const { toast } = useApp();
  const [data, setData] = useState<RecipientsResp | null>(null);
  const [err, setErr] = useState("");
  const [busyKey, setBusyKey] = useState("");
  const [editing, setEditing] = useState<WhatsAppRecipient | "new" | null>(null);

  const load = useCallback(() => {
    setErr("");
    api.get<RecipientsResp>("/api/alert-recipients")
      .then(res => setData(res))
      .catch(e => setErr((e as Error).message));
  }, []);

  useEffect(() => { load(); }, [load]);

  const updatePush = useCallback(async (username: string, patch: { on?: boolean; min_severity?: Severity }) => {
    setBusyKey(`push:${username}`);
    try {
      await api.put(`/api/alert-recipients/push/${encodeURIComponent(username)}`, patch);
      toast("Saved");
      load();
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusyKey("");
    }
  }, [load, toast]);

  const toggleWhatsApp = useCallback(async (item: WhatsAppRecipient) => {
    setBusyKey(`wa:${item.id}`);
    try {
      await api.put(`/api/alert-recipients/whatsapp/${encodeURIComponent(String(item.id))}`, {
        name: item.name,
        phone: "",
        apikey: "",
        min_severity: item.min_severity,
        active: !item.active,
      });
      toast("Saved");
      load();
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusyKey("");
    }
  }, [load, toast]);

  const testWhatsApp = useCallback(async (item: WhatsAppRecipient) => {
    setBusyKey(`test:${item.id}`);
    try {
      const r = await api.post<{ message?: string }>(`/api/alert-recipients/whatsapp/${encodeURIComponent(String(item.id))}/test`);
      toast(r?.message || "Test message sent");
      load();
    } catch (e) {
      toast((e as Error).message);
      load();
    } finally {
      setBusyKey("");
    }
  }, [load, toast]);

  const removeWhatsApp = useCallback(async (item: WhatsAppRecipient) => {
    const ok = await uiConfirm({
      title: "Remove WhatsApp recipient",
      text: `Remove ${item.name} from WhatsApp alerts?`,
      danger: true,
      confirmLabel: "Remove",
    });
    if (!ok) return;
    setBusyKey(`del:${item.id}`);
    try {
      await api.del(`/api/alert-recipients/whatsapp/${encodeURIComponent(String(item.id))}`);
      toast("Removed");
      load();
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusyKey("");
    }
  }, [load, toast]);

  const handleSaved = useCallback(() => {
    setEditing(null);
    load();
  }, [load]);

  if (err && !data) {
    return (
      <section className="ar-section" role="alert">
        <p className="ar-error">{err}</p>
        <div>
          <button type="button" className="btn sm" onClick={load}>Retry</button>
        </div>
      </section>
    );
  }

  if (!data) return <Skeleton cards={3} />;

  return (
    <div className="ar-wrap">
      <section className="ar-section" aria-label="Phone app">
        <div className="ar-section-head">
          <h2>Phone app</h2>
          <Badge>{(data.push || []).length}</Badge>
        </div>

        {(data.push || []).length === 0 ? (
          <p className="ar-empty">Nobody has set up phone alerts yet. Each person does it under My phone.</p>
        ) : (
          <div className="ar-grid">
            {data.push.map(p => {
              const disabled = !p.may_see_alerts || busyKey === `push:${p.username}`;
              return (
                <article key={p.username} className={`ar-card${!p.may_see_alerts ? " is-dim" : ""}`}>
                  <div className="ar-card-top">
                    <div className="ar-person">
                      <b>{p.name || p.username}</b>
                      <small>{p.title || "—"}</small>
                    </div>
                    <label className="ar-switch" aria-label={`Phone alerts for ${p.name || p.username}`}>
                      <input
                        type="checkbox"
                        checked={!!p.on}
                        disabled={disabled}
                        onChange={e => void updatePush(p.username, { on: e.target.checked })}
                      />
                      <span className="ar-track" aria-hidden="true" />
                    </label>
                  </div>

                  {!p.may_see_alerts && (
                    <p className="ar-warn">No right to see alerts, so none are sent.</p>
                  )}

                  <div className="ar-controls">
                    <select
                      className="ar-select"
                      aria-label={`Severity for ${p.name || p.username}`}
                      value={p.min_severity || "critical"}
                      disabled={disabled}
                      onChange={e => void updatePush(p.username, { min_severity: e.target.value as Severity })}
                    >
                      {SEV_OPTIONS.map(opt => (
                        <option key={opt.value} value={opt.value}>{opt.label}</option>
                      ))}
                    </select>
                  </div>

                  <div className="ar-meta">
                    <span>Quiet hours: {p.quiet ? `${p.quiet.from} – ${p.quiet.to}` : "—"}</span>
                    <span>Last message: {fmtAgo(p.last)}</span>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      <section className="ar-section" aria-label="WhatsApp">
        <div className="ar-section-head">
          <h2>WhatsApp</h2>
          <button type="button" className="btn primary sm" onClick={() => setEditing("new")}>
            <Icon name="plus" size={14} /> Add a person
          </button>
        </div>

        {data.note && <p className="ar-note">{data.note}</p>}

        {(data.whatsapp || []).length === 0 ? (
          <p className="ar-empty">No WhatsApp recipients yet.</p>
        ) : (
          <div className="ar-grid">
            {data.whatsapp.map(w => {
              const testing = busyKey === `test:${w.id}`;
              const busy = busyKey === `wa:${w.id}` || busyKey === `del:${w.id}` || testing;
              return (
                <article key={w.id} className="ar-card">
                  <div className="ar-card-top">
                    <div className="ar-person">
                      <b>{w.name}</b>
                      <small>{w.phone || "—"}</small>
                    </div>
                    <label className="ar-switch" aria-label={`WhatsApp alerts for ${w.name}`}>
                      <input
                        type="checkbox"
                        checked={!!w.active}
                        disabled={busy}
                        onChange={() => void toggleWhatsApp(w)}
                      />
                      <span className="ar-track" aria-hidden="true" />
                    </label>
                  </div>

                  <div className="ar-meta">
                    <span>Level: {SEV_OPTIONS.find(o => o.value === w.min_severity)?.label || w.min_severity || "—"}</span>
                    <span>Last test: {fmtAgo(w.tested_at)}</span>
                  </div>

                  {w.error && <p className="ar-error" role="alert">{w.error}</p>}

                  <div className="ar-actions">
                    <button type="button" className="btn sm" disabled={busy} onClick={() => void testWhatsApp(w)}>
                      {testing ? "Testing…" : "Test"}
                    </button>
                    <button type="button" className="btn sm" disabled={busy} onClick={() => setEditing(w)}>
                      Edit
                    </button>
                    <button type="button" className="btn sm danger" disabled={busy} onClick={() => void removeWhatsApp(w)}>
                      Remove
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {editing && (
        <WhatsAppModal
          item={editing === "new" ? null : editing}
          how={data.how || []}
          guide={data.guide || ""}
          onClose={() => setEditing(null)}
          onSaved={handleSaved}
        />
      )}
    </div>
  );
}

function WhatsAppModal({
  item,
  how,
  guide,
  onClose,
  onSaved,
}: {
  item: WhatsAppRecipient | null;
  how: string[];
  guide: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { toast } = useApp();
  const [name, setName] = useState(item?.name || "");
  const [phone, setPhone] = useState("");
  const [apikey, setApikey] = useState("");
  const [severity, setSeverity] = useState<Severity>(item?.min_severity || "critical");
  const [active, setActive] = useState(item ? !!item.active : true);
  const [busy, setBusy] = useState(false);

  const safeGuide = safeUrl(guide);
  const isNew = !item;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || !name.trim()) return;
    setBusy(true);
    try {
      const body = {
        name: name.trim(),
        phone: phone.trim(),
        apikey: apikey.trim(),
        min_severity: severity,
        active,
      };
      if (item) {
        await api.put(`/api/alert-recipients/whatsapp/${encodeURIComponent(String(item.id))}`, body);
      } else {
        await api.post("/api/alert-recipients/whatsapp", body);
      }
      toast(item ? "Saved" : "Added");
      onSaved();
    } catch (err) {
      toast((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title={isNew ? "Add a person" : `Edit ${item.name}`}
      onClose={onClose}
      width={520}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="submit" form="ar-wa-form" className="btn primary" disabled={busy || !name.trim() || (isNew && (!phone.trim() || !apikey.trim()))}>
            {busy ? "Saving…" : isNew ? "Add" : "Save"}
          </button>
        </>
      }
    >
      {how.length > 0 && (
        <ol className="ar-how">
          {how.map((step, i) => (
            <li key={i}>
              {i === 0 && safeGuide ? (
                <a href={safeGuide} target="_blank" rel="noopener noreferrer">{step}</a>
              ) : (
                step
              )}
            </li>
          ))}
        </ol>
      )}
      <form id="ar-wa-form" className="ar-form" onSubmit={e => void submit(e)}>
        <label className="field">
          <span>Name</span>
          <input className="input" required value={name} onChange={e => setName(e.target.value)} />
        </label>
        <label className="field">
          <span>Phone {isNew ? "" : "(leave empty to keep current)"}</span>
          <input className="input" required={isNew} value={phone} placeholder={isNew ? "+971 50 123 4567" : "Keep current"} onChange={e => setPhone(e.target.value)} />
        </label>
        <label className="field">
          <span>Key {isNew ? "" : "(leave empty to keep current)"}</span>
          <input className="input" required={isNew} value={apikey} placeholder={isNew ? "CallMeBot API key" : "Keep current"} onChange={e => setApikey(e.target.value)} />
        </label>
        <label className="field">
          <span>Severity</span>
          <select className="ar-select" value={severity} onChange={e => setSeverity(e.target.value as Severity)}>
            {SEV_OPTIONS.map(opt => (
              <option key={opt.value} value={opt.value}>{opt.label}</option>
            ))}
          </select>
        </label>
        <label className="ar-check">
          <input type="checkbox" checked={active} onChange={e => setActive(e.target.checked)} />
          <span>Active</span>
        </label>
      </form>
    </Modal>
  );
}

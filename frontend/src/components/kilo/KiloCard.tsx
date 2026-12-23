// Action cards rendered inside KILO's chat messages (ticket, task, request, assets).
// State is lifted to KiloPanel and stored with the message in sessionStorage so reloads never re-enable finished cards.
import { useEffect, useRef, useState } from "react";
import { api, ApiError } from "../../api";
import { Icon } from "../bits";
import type { CardState, KiloCardData } from "./types";

type ConfirmResp = {
  say?: string;
  to?: string;
  form?: boolean;
};

function labelForCard(card: KiloCardData): string {
  if (card.kind === "ticket") return card.name || "New ticket";
  if (card.kind === "task") return card.name || "New task";
  if (card.kind === "request") return card.name || "New request";
  return "Assets";
}

export function KiloCard({
  card,
  state,
  onState,
  onNavigate,
  focusFirst,
  onFocusHandled,
}: {
  card: KiloCardData;
  state?: CardState;
  onState: (next: CardState) => void;
  onNavigate: (to: string) => void;
  focusFirst?: boolean;
  onFocusHandled?: () => void;
}) {
  const firstRef = useRef<HTMLInputElement | HTMLButtonElement | null>(null);
  const [title, setTitle] = useState(
    state?.title ?? (card.kind === "ticket" || card.kind === "task" ? card.title || "" : ""),
  );
  const [body, setBody] = useState(
    state?.body ?? (card.kind === "ticket" ? card.body || "" : ""),
  );
  const [due, setDue] = useState(
    state?.due ?? (card.kind === "task" ? card.due || "" : ""),
  );
  const [sending, setSending] = useState(false);

  const status = state?.status || "open";
  const name = labelForCard(card);
  const titleId = `kl-card-t-${card.id}`;
  const bodyId = `kl-card-b-${card.id}`;
  const dueId = `kl-card-d-${card.id}`;

  useEffect(() => {
    if (!focusFirst || status !== "open") return;
    firstRef.current?.focus({ preventScroll: false });
    onFocusHandled?.();
  }, [focusFirst, status, onFocusHandled]);

  if (card.kind === "assets") {
    const items = Array.isArray(card.items) ? card.items : [];
    return (
      <div className="kl-card kl-assets" role="group" aria-label="Assets">
        <div className="kl-card-head">
          <Icon name="laptop" size={15} />
          <b>Assets</b>
        </div>
        {!items.length ? (
          <p className="kl-p kl-muted">—</p>
        ) : (
          <ul className="kl-asset-list">
            {items.map((it, idx) => (
              <li key={String(it.id ?? it.tag ?? idx)} className="kl-asset-row">
                <span className="kl-asset-tag">{it.tag || "—"}</span>
                <span className="kl-asset-main">{it.name || it.model || "—"}</span>
                <span className="kl-asset-meta">
                  <span>{it.assigned || "—"}</span>
                  <span aria-hidden="true">·</span>
                  <span>{it.status || "—"}</span>
                </span>
              </li>
            ))}
          </ul>
        )}
        {card.to && (
          <div className="kl-card-actions">
            <button type="button" className="btn sm" onClick={() => onNavigate(card.to)}>
              Open the asset manager
            </button>
          </div>
        )}
      </div>
    );
  }

  const isDone = status === "done";
  const isCancelled = status === "cancelled";
  const isExpired = status === "expired";

  const confirm = async () => {
    if (sending || status !== "open") return;
    setSending(true);
    try {
      const payload =
        card.kind === "ticket"
          ? { title: title.trim(), body: body.trim(), due: null }
          : card.kind === "task"
            ? { title: title.trim(), body: "", due: due.trim() || null }
            : { title: card.name || "", body: card.description || "", due: null };
      const res = await api.post<ConfirmResp>(`/api/kilo/actions/${encodeURIComponent(card.id)}/confirm`, payload);
      const nextTo = res?.to || "";
      onState({
        status: "done",
        say: res?.say || "Done.",
        to: nextTo,
        title,
        body,
        due,
      });
      if (card.kind === "request" && (res?.form || nextTo.includes("/requests"))) {
        let reqKey = "";
        try {
          reqKey = new URL(nextTo, window.location.origin).searchParams.get("new") || "";
        } catch {
          reqKey = "";
        }
        if (reqKey) {
          try {
            sessionStorage.setItem("wf-prefill", JSON.stringify({ key: reqKey, data: card.prefill || {} }));
          } catch {
            /* storage unavailable */
          }
          onNavigate(nextTo || `/requests?new=${encodeURIComponent(reqKey)}`);
        }
      }
    } catch (e) {
      const is409 = e instanceof ApiError && e.status === 409;
      onState({
        status: is409 ? "expired" : "open",
        error: (e as Error).message || "Something went wrong.",
        title,
        body,
        due,
      });
    } finally {
      setSending(false);
    }
  };

  const cancel = async () => {
    if (sending || status !== "open") return;
    setSending(true);
    try {
      await api.post(`/api/kilo/actions/${encodeURIComponent(card.id)}/cancel`, {});
      onState({ status: "cancelled", title, body, due });
    } catch (e) {
      const is409 = e instanceof ApiError && e.status === 409;
      onState({
        status: is409 ? "expired" : "open",
        error: (e as Error).message || "Could not cancel.",
        title,
        body,
        due,
      });
    } finally {
      setSending(false);
    }
  };

  const iconName = card.kind === "ticket" ? "ticket" : card.kind === "task" ? "check-square" : "file-text";

  return (
    <div className="kl-card" role="group" aria-label={name}>
      <div className="kl-card-head">
        <Icon name={iconName} size={15} />
        <b>{name}</b>
      </div>

      {card.kind === "request" && (
        <div className="kl-card-fields">
          {card.description && <p className="kl-p kl-muted">{card.description}</p>}
          {!!card.filled?.length && (
            <dl className="kl-filled-list">
              {card.filled.map((f, i) => (
                <div key={`${f.label}-${i}`} className="kl-filled-row">
                  <dt>{f.label || "—"}</dt>
                  <dd>{f.value || "—"}</dd>
                </div>
              ))}
            </dl>
          )}
        </div>
      )}

      {status === "open" && (card.kind === "ticket" || card.kind === "task") && (
        <div className="kl-card-fields">
          <div className="kl-field">
            <label htmlFor={titleId}>Title</label>
            <input
              ref={el => { firstRef.current = el; }}
              id={titleId}
              className="input"
              value={title}
              disabled={sending}
              maxLength={250}
              onChange={e => {
                setTitle(e.target.value);
                onState({ ...state, status: "open", error: undefined, title: e.target.value, body, due });
              }}
            />
          </div>
          {card.kind === "ticket" && (
            <div className="kl-field">
              <label htmlFor={bodyId}>Details</label>
              <textarea
                id={bodyId}
                className="input"
                rows={3}
                value={body}
                disabled={sending}
                onChange={e => {
                  setBody(e.target.value);
                  onState({ ...state, status: "open", error: undefined, title, body: e.target.value, due });
                }}
              />
            </div>
          )}
          {card.kind === "task" && (
            <div className="kl-field">
              <label htmlFor={dueId}>Due date</label>
              <input
                id={dueId}
                type="date"
                className="input"
                value={due}
                disabled={sending}
                onChange={e => {
                  setDue(e.target.value);
                  onState({ ...state, status: "open", error: undefined, title, body, due: e.target.value });
                }}
              />
            </div>
          )}
        </div>
      )}

      {state?.error && (
        <p className="kl-card-err" role="alert">
          {state.error}
        </p>
      )}

      {isDone && (
        <div className="kl-card-done">
          <p className="kl-p">
            <strong className="kl-ok-txt">Done</strong>
            {state?.say ? ` — ${state.say}` : ""}
          </p>
          {state?.to && (
            <button type="button" className="btn sm primary" onClick={() => onNavigate(state.to!)}>
              Open
            </button>
          )}
        </div>
      )}

      {isCancelled && (
        <p className="kl-p kl-muted">Cancelled. Nothing was done.</p>
      )}

      {isExpired && !state?.error && (
        <p className="kl-p kl-muted">This card has expired.</p>
      )}

      {status === "open" && (
        <div className="kl-card-actions">
          <button
            ref={card.kind === "request" ? el => { firstRef.current = el; } : undefined}
            type="button"
            className="btn sm primary"
            disabled={sending || ((card.kind === "ticket" || card.kind === "task") && !title.trim())}
            onClick={() => void confirm()}
          >
            {sending ? "Sending…" : card.kind === "request" ? "Open the form" : "Confirm"}
          </button>
          <button
            type="button"
            className="btn sm"
            disabled={sending}
            onClick={() => void cancel()}
          >
            Cancel
          </button>
        </div>
      )}
    </div>
  );
}

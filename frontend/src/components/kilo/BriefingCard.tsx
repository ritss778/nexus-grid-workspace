// Briefing card: lists what needs attention today, urgent items first with the word "Urgent".
import { Icon } from "../bits";
import type { BriefingInfo } from "./types";

function mapIcon(name: string): string {
  const k = (name || "").toLowerCase();
  if (k.includes("ticket")) return "ticket";
  if (k.includes("task") || k.includes("check")) return "check-square";
  if (k.includes("alert") || k.includes("warn") || k.includes("urgent")) return "alert";
  if (k.includes("cal") || k.includes("event") || k.includes("date")) return "calendar";
  if (k.includes("mail") || k.includes("msg") || k.includes("chat")) return "message";
  if (k.includes("req") || k.includes("file") || k.includes("doc")) return "file-text";
  if (k.includes("user") || k.includes("people") || k.includes("leave")) return "users";
  if (k.includes("asset") || k.includes("laptop")) return "laptop";
  return name || "circle-alert";
}

export function BriefingCard({
  briefing,
  onNavigate,
}: {
  briefing: BriefingInfo;
  onNavigate: (to: string) => void;
}) {
  const raw = Array.isArray(briefing.items) ? briefing.items : [];
  const items = [...raw].sort((a, b) => Number(Boolean(b.urgent)) - Number(Boolean(a.urgent)));

  return (
    <div className="kl-card kl-briefing" role="group" aria-label="Morning briefing">
      <div className="kl-card-head">
        <Icon name="sun" size={15} />
        <b>Your briefing{briefing.date ? ` · ${briefing.date}` : ""}</b>
      </div>
      {!items.length ? (
        <p className="kl-p kl-muted">Nothing urgent today.</p>
      ) : (
        <ul className="kl-brief-list">
          {items.map((item, i) => (
            <li key={`${item.to}-${i}`} className={`kl-brief-item${item.urgent ? " urgent" : ""}`}>
              <span className="kl-brief-ic" aria-hidden="true">
                <Icon name={mapIcon(item.icon)} size={14} />
              </span>
              <span className="kl-brief-txt">
                {item.urgent && <span className="kl-urgent-tag">Urgent</span>}
                <span>{item.text || "—"}</span>
              </span>
              {item.to && (
                <button
                  type="button"
                  className="btn sm kl-brief-go"
                  onClick={() => onNavigate(item.to)}
                >
                  Open
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

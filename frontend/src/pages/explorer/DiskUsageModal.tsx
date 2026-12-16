import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Icon } from "../../components/bits";
import { squarifyTreemap, type TreemapNode, type UsageRow } from "./treemap";
import { formatSize, jget, join } from "./types";

interface DiskUsageModalProps {
  place: string;
  placeLabel: string;
  initialPath: string;
  onClose: () => void;
  onNavigate?: (path: string) => void;
  themeStyle: CSSProperties;
}

export function DiskUsageModal({
  place,
  placeLabel,
  initialPath,
  onClose,
  onNavigate,
  themeStyle,
}: DiskUsageModalProps) {
  const [curPath, setCurPath] = useState(initialPath);
  const [rows, setRows] = useState<UsageRow[] | null>(null);
  const [err, setErr] = useState("");
  const [hover, setHover] = useState<TreemapNode | null>(null);
  const [size, setSize] = useState({ w: 680, h: 380 });
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    addEventListener("keydown", h, true);
    return () => removeEventListener("keydown", h, true);
  }, [onClose]);

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const r = entries[0]?.contentRect;
      if (r && r.width > 100 && r.height > 100) {
        setSize({ w: Math.floor(r.width), h: Math.floor(r.height) });
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    setRows(null);
    setErr("");
    setHover(null);
    let alive = true;
    jget<{ rows: UsageRow[] }>(
      `/usage?place=${encodeURIComponent(place)}&path=${encodeURIComponent(curPath)}`
    )
      .then((res) => {
        if (alive) setRows(res.rows || []);
      })
      .catch((e) => {
        if (alive) setErr((e as Error).message);
      });
    return () => {
      alive = false;
    };
  }, [place, curPath]);

  const { totalBytes, level1, hasChildrenMap } = useMemo(() => {
    if (!rows) return { totalBytes: 0, level1: [], hasChildrenMap: new Set<string>() };
    const rootRow = rows.find((r) => r.rel === "");
    const kids: { rel: string; label: string; bytes: number }[] = [];
    const parentsWithSub = new Set<string>();
    for (const r of rows) {
      if (!r.rel) continue;
      if (!r.rel.includes("/")) {
        kids.push({ rel: r.rel, label: r.rel, bytes: r.bytes });
      } else {
        const top = r.rel.split("/")[0];
        parentsWithSub.add(top);
      }
    }
    const kidSum = kids.reduce((a, b) => a + b.bytes, 0);
    const tot = rootRow?.bytes ?? kidSum;
    return { totalBytes: tot, level1: kids, hasChildrenMap: parentsWithSub };
  }, [rows]);

  const nodes = useMemo(() => {
    return squarifyTreemap(level1, totalBytes, size.w, size.h);
  }, [level1, totalBytes, size.w, size.h]);

  const crumbs = curPath ? curPath.split("/").filter(Boolean) : [];
  const initParts = initialPath ? initialPath.split("/").filter(Boolean) : [];

  return (
    <div className="rf-scrim rf-portal" style={themeStyle} onClick={onClose}>
      <div
        className="rf-modal lg"
        role="dialog"
        aria-modal="true"
        aria-label="Disk usage treemap"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="rf-modal-head">
          <div className="rf-modal-title">
            <Icon name="pie" size={16} />
            <b>Disk usage</b>
            <span className="rf-muted">· {formatSize(totalBytes)}</span>
          </div>
          <div className="rf-row-flex">
            {onNavigate && (
              <button
                type="button"
                className="rf-btn sm"
                onClick={() => {
                  onNavigate(curPath);
                  onClose();
                }}
              >
                <Icon name="folder-open" size={13} /> Open folder
              </button>
            )}
            <button type="button" className="rf-ib" onClick={onClose} title="Close (Esc)">
              <Icon name="x" size={16} />
            </button>
          </div>
        </header>

        <div className="rf-usage-crumbs">
          <button
            type="button"
            className={!curPath ? "on" : ""}
            onClick={() => setCurPath("")}
            disabled={crumbs.length === 0}
          >
            <Icon name="hard-drive" size={12} /> {placeLabel}
          </button>
          {crumbs.map((c, idx) => {
            const target = crumbs.slice(0, idx + 1).join("/");
            const isCur = idx === crumbs.length - 1;
            return (
              <span key={target} className="rf-usage-crumb">
                <Icon name="chevron" size={11} />
                <button
                  type="button"
                  className={isCur ? "on" : ""}
                  disabled={isCur}
                  onClick={() => setCurPath(target)}
                >
                  {c}
                </button>
              </span>
            );
          })}
          {crumbs.length > initParts.length && (
            <button
              type="button"
              className="rf-btn xs"
              style={{ marginLeft: "auto" }}
              onClick={() => setCurPath(crumbs.slice(0, -1).join("/"))}
            >
              <Icon name="arrow-up" size={12} /> Up
            </button>
          )}
        </div>

        <div className="rf-usage-body">
          <div className="rf-treemap-box" ref={boxRef}>
            {err ? (
              <div className="rf-empty err">{err}</div>
            ) : !rows ? (
              <div className="rf-empty">Measuring disk usage…</div>
            ) : nodes.length === 0 ? (
              <div className="rf-empty">No subfolders or usage data here.</div>
            ) : (
              <svg width={size.w} height={size.h} className="rf-treemap-svg">
                {nodes.map((n) => {
                  const isHov = hover?.rel === n.rel;
                  const canDrill = hasChildrenMap.has(n.rel) || !n.label.includes(".");
                  const showText = n.w > 54 && n.h > 26;
                  const showSize = n.w > 70 && n.h > 42;
                  return (
                    <g
                      key={n.rel}
                      className={"rf-tm-node" + (canDrill ? " drill" : "")}
                      onMouseEnter={() => setHover(n)}
                      onMouseLeave={() => setHover((h) => (h?.rel === n.rel ? null : h))}
                      onClick={() => {
                        if (canDrill) setCurPath(join(curPath, n.rel));
                      }}
                    >
                      <rect
                        x={n.x + 1}
                        y={n.y + 1}
                        width={Math.max(0, n.w - 2)}
                        height={Math.max(0, n.h - 2)}
                        rx={4}
                        fill={n.color}
                        fillOpacity={isHov ? 0.92 : 0.74}
                        stroke={isHov ? "var(--rf-text)" : "rgba(0,0,0,0.28)"}
                        strokeWidth={isHov ? 1.5 : 1}
                      />
                      {showText && (
                        <text
                          x={n.x + 7}
                          y={n.y + 17}
                          fill="#ffffff"
                          fontSize={11.5}
                          fontWeight={600}
                          style={{ pointerEvents: "none" }}
                        >
                          {n.label.length * 6.5 > n.w - 14
                            ? n.label.slice(0, Math.max(2, Math.floor((n.w - 18) / 6.5))) + "…"
                            : n.label}
                        </text>
                      )}
                      {showSize && (
                        <text
                          x={n.x + 7}
                          y={n.y + 32}
                          fill="rgba(255,255,255,0.85)"
                          fontSize={10.5}
                          style={{ pointerEvents: "none" }}
                        >
                          {formatSize(n.bytes)} ({n.pct.toFixed(1)}%)
                        </text>
                      )}
                    </g>
                  );
                })}
              </svg>
            )}
            {hover && (
              <div className="rf-tm-tip">
                <b>{hover.label}</b>
                <span>
                  {formatSize(hover.bytes)} · {hover.pct.toFixed(1)}%
                </span>
                <small>{hover.bytes.toLocaleString()} bytes · Click to drill down</small>
              </div>
            )}
          </div>

          <aside className="rf-usage-list">
            <div className="rf-usage-list-h">Breakdown ({level1.length})</div>
            <div className="rf-usage-rows">
              {level1
                .slice()
                .sort((a, b) => b.bytes - a.bytes)
                .map((it) => {
                  const pct = totalBytes > 0 ? (it.bytes / totalBytes) * 100 : 0;
                  const node = nodes.find((n) => n.rel === it.rel);
                  return (
                    <button
                      type="button"
                      key={it.rel}
                      className={"rf-usage-row" + (hover?.rel === it.rel ? " on" : "")}
                      onMouseEnter={() => node && setHover(node)}
                      onMouseLeave={() => setHover(null)}
                      onClick={() => setCurPath(join(curPath, it.rel))}
                    >
                      <i
                        className="rf-usage-dot"
                        style={{ background: node?.color || "var(--rf-accent)" }}
                      />
                      <span className="rf-usage-name" title={it.label}>
                        {it.label}
                      </span>
                      <span className="rf-usage-sz">{formatSize(it.bytes)}</span>
                      <span className="rf-usage-pct">{pct.toFixed(0)}%</span>
                    </button>
                  );
                })}
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}

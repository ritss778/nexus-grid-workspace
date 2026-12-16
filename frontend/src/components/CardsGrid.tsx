import { useEffect, useState } from "react";
import { api, inApp, winProps } from "../api";
import AppIcon from "../icons/AppIcon";
import { mdiToLine } from "../icons/mdiMap";
import { useApp } from "../store";
import { Safe } from "./ui";

type Vals = Record<string, { label: string; value: string }[] | null>;

export function CardsGrid({ keys }: { keys: string[] }) {
  const { me } = useApp();
  const [vals, setVals] = useState<Vals>({});
  const live = keys.filter(k => me.cards[k]?.live);
  const sig = live.join(",");
  useEffect(() => {
    if (!sig) return;
    let alive = true;
    const run = () => !document.hidden && api.get<Vals>(`/api/live/cards?keys=${encodeURIComponent(sig)}`).then(v => alive && setVals(v)).catch(() => undefined);
    run();
    const t = setInterval(run, 60000);
    const vis = () => { if (!document.hidden) run(); };
    document.addEventListener("visibilitychange", vis);
    return () => { alive = false; clearInterval(t); document.removeEventListener("visibilitychange", vis); };
  }, [sig]);
  return (
    <ul className="services-list">
      {keys.map((k, i) => {
        const c = me.cards[k];
        if (!c) return null;
        const href = inApp(c.href), v = vals[k], icon = c.icon.replace(/^mdi-/, "");
        const link = { href: href || undefined, ...winProps(href, c.name) };
        return (
          <Safe key={k} label={c.name} compact>
            <li className="service ga-in" data-name={c.name} data-fx="1" style={{ ["--d" as string]: `${i * 55}ms` }}>
              <div className="service-card">
                <div className="service-title">
                  <a {...link} className="service-icon ga-ic-host" aria-label={c.name}><AppIcon id={c.href || k} label={c.name} icon={mdiToLine(icon)} size={42} /></a>
                  <a {...link} className="service-title-text"><div className="service-name">{c.name}<p className="service-description">{c.description}</p></div></a>
                  <div className="service-tags" />
                </div>
                {c.live && (
                  <div className="service-container">
                    {(v || [{ label: "", value: "…" }]).map((m, j) => (
                      <div key={j} className="service-block"><div className="service-block-value">{m.value}</div><div className="service-block-label">{m.label}</div></div>
                    ))}
                  </div>
                )}
              </div>
            </li>
          </Safe>
        );
      })}
    </ul>
  );
}

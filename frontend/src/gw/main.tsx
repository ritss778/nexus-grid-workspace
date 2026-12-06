// The Data Explorer's chart builder (Graphic Walker, Apache-2.0, pinned 0.4.82), isolated in its own page.
// It runs inside a sandboxed frame (opaque origin: no cookies, no dashboard APIs) with its own Content-Security-Policy:
// 'unsafe-eval' is allowed here only (Vega compiles chart expressions), and connect-src 'none' means nothing can leave the frame.
// The dashboard page fetches the data (with the person's own access) and hands it over with postMessage.
import "./shim";                                                    // first: cookie/storage stand-ins for the sandbox
import { useEffect, useState, type ComponentType } from "react";
import { createRoot } from "react-dom/client";
import { GraphicWalker as GW, type ILocalVizAppProps, type IMutField } from "@kanaries/graphic-walker";

const GraphicWalker = GW as unknown as ComponentType<ILocalVizAppProps>;
type Msg = { type: "gw:data"; rows: Record<string, unknown>[]; fields: IMutField[]; dark: boolean; key: string } | { type: "gw:theme"; dark: boolean };

function App() {
  const [d, setD] = useState<{ rows: Record<string, unknown>[]; fields: IMutField[]; key: string } | null>(null);
  const [dark, setDark] = useState(false);
  useEffect(() => {
    const on = (e: MessageEvent) => {
      if (e.source !== window.parent) return;                       // only the dashboard page that holds this frame
      const m = e.data as Msg;
      if (m?.type === "gw:data" && Array.isArray(m.rows) && Array.isArray(m.fields)) { setD({ rows: m.rows, fields: m.fields, key: String(m.key) }); setDark(!!m.dark); }
      else if (m?.type === "gw:theme") setDark(!!m.dark);
    };
    addEventListener("message", on);
    window.parent.postMessage({ type: "gw:ready" }, "*");             // the parent checks that this message comes from its own frame
    return () => removeEventListener("message", on);
  }, []);
  useEffect(() => { document.documentElement.style.colorScheme = dark ? "dark" : "light"; }, [dark]);
  if (!d) return null;
  return <GraphicWalker key={d.key} data={d.rows} fields={d.fields} appearance={dark ? "dark" : "light"} i18nLang="en-US" />;
}

createRoot(document.getElementById("gw")!).render(<App />);

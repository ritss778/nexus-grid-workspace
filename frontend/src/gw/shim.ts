// Runs before the chart builder loads (it is the first import of main.tsx). In a sandboxed frame without allow-same-origin,
// reading document.cookie or localStorage throws a SecurityError, and Graphic Walker's language detector reads both at start-up.
// Give it harmless in-memory stand-ins: nothing is stored, and the frame can't reach the dashboard's real cookies or storage.
const mem = (): Storage => {
  const m = new Map<string, string>();
  return {
    get length() { return m.size; },
    key: (i: number) => [...m.keys()][i] ?? null,
    getItem: (k: string) => (m.has(String(k)) ? m.get(String(k))! : null),
    setItem: (k: string, v: string) => { m.set(String(k), String(v)); },
    removeItem: (k: string) => { m.delete(String(k)); },
    clear: () => m.clear(),
  };
};
const blocked = (read: () => unknown) => { try { read(); return false; } catch { return true; } };
if (blocked(() => document.cookie)) {
  let jar = "";
  try { Object.defineProperty(document, "cookie", { configurable: true, get: () => jar, set: (_v: string) => { jar = ""; } }); } catch { /* keep going */ }
}
for (const name of ["localStorage", "sessionStorage"] as const) {
  if (blocked(() => window[name])) {
    try { Object.defineProperty(window, name, { configurable: true, value: mem() }); } catch { /* keep going */ }
  }
}
export {};

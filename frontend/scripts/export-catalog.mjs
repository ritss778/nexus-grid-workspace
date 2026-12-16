// Exports the console catalogue and the web-app list as plain data (no code) for the Android app's native Control centre and App centre.
// Run before each build (package.json "build"); output: public/assets/app-catalog.json → served at /app/assets/app-catalog.json.
import { build } from "esbuild";
import { existsSync, mkdirSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { pathToFileURL } from "node:url";
const out = "node_modules/.cache/catalog-entry.mjs";
mkdirSync("node_modules/.cache", { recursive: true });
await build({
  stdin: { contents: 'export { SPECS, CONSOLE_GROUPS } from "./src/consoles/specs.ts"; export { APPS } from "./src/components/appwin.ts";', resolveDir: process.cwd(), loader: "ts" },
  bundle: true, format: "esm", platform: "node", outfile: out, logLevel: "error", external: ["react", "react-dom"],
});
const m = await import(pathToFileURL(out).href + "?t=" + Date.now());
const consoles = Object.entries(m.SPECS).map(([key, s]) => ({ key, area: s.area, title: s.title, sub: s.sub, icon: s.icon, color: s.color, group: s.group,
  views: (s.views || []).map(v => ({ key: v.key, label: v.label, section: v.section || "" })) }));
const apps = (m.APPS || []).map(a => ({ id: a.id, title: a.title, url: a.url, cat: a.cat, color: a.color, desc: a.desc, icon: a.icon, admin: !!a.admin }));
// src/consoles/meta.ts: the labels the shell needs (sidebar, search, Home), regenerated from specs.ts so the 170 kB specs can load lazily without drifting.
const meta = Object.fromEntries(Object.entries(m.SPECS).map(([k, s]) => [k, { title: s.title, sub: s.sub, icon: s.icon, color: s.color, ...(s.group ? { group: s.group } : {}),
  views: (s.views || []).map(v => ({ key: v.key, label: v.label, ...(v.icon ? { icon: v.icon } : {}),
    ...(Array.isArray(v.toolbar) && v.toolbar.length ? { toolbar: v.toolbar.map(t => ({ label: t.label, ...(t.icon ? { icon: t.icon } : {}) })) } : {}) })) }]));
const metaPath = "src/consoles/meta.ts", old = existsSync(metaPath) ? readFileSync(metaPath, "utf8") : "";
const metaTs = old.slice(0, old.indexOf("export const CONSOLE_META")) + "export const CONSOLE_META: Record<string, ConsoleMeta> = {\n" +
  Object.entries(meta).map(([k, v]) => `  ${/^[A-Za-z_$][\w$]*$/.test(k) ? k : JSON.stringify(k)}: ${JSON.stringify(v)},`).join("\n") + "\n};\n";
if (metaTs !== old) { writeFileSync(metaPath, metaTs); console.log("consoles/meta.ts regenerated from specs.ts"); }
mkdirSync("public/assets", { recursive: true });
writeFileSync("public/assets/app-catalog.json", JSON.stringify({ generated: new Date().toISOString(), groups: m.CONSOLE_GROUPS, consoles, apps }));
rmSync(out, { force: true });
console.log(`app-catalog.json: ${consoles.length} consoles, ${apps.length} web apps`);

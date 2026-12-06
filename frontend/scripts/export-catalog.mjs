// Exports the console catalogue and the web-app list as plain data (no code) for the Android app's native Control centre and App centre.
// Run before each build (package.json "build"); output: public/assets/app-catalog.json → served at /app/assets/app-catalog.json.
import { build } from "esbuild";
import { mkdirSync, writeFileSync, rmSync } from "node:fs";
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
mkdirSync("public/assets", { recursive: true });
writeFileSync("public/assets/app-catalog.json", JSON.stringify({ generated: new Date().toISOString(), groups: m.CONSOLE_GROUPS, consoles, apps }));
rmSync(out, { force: true });
console.log(`app-catalog.json: ${consoles.length} consoles, ${apps.length} web apps`);

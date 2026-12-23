// Bundles src/shell/navEntry.ts into dist/shell-nav.js for NEXUS-GRID Shell (plain ES2020, one global: NexusNav).
import { build } from "esbuild";
const empty = Object.fromEntries([".css", ".png", ".svg", ".jpg", ".woff2"].map(e => [e, "empty"]));
await build({ entryPoints: ["src/shell/navEntry.ts"], bundle: true, minify: true, format: "iife", globalName: "NexusNav", target: "es2020", outfile: "dist/shell-nav.js", loader: empty, logLevel: "warning", define: { "import.meta.env": "{}" } });
console.log("dist/shell-nav.js written");

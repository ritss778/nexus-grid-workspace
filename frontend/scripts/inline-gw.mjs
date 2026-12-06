// Folds the separately built chart-builder page (dist-gw/) into one self-contained dist/gw.html.
// The script goes inline with a matching sha256 in the page's own CSP; nginx adds the outer policy (no network at all).
import { readFileSync, writeFileSync, readdirSync, rmSync } from "node:fs";
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";

const dir = new URL("../dist-gw/", import.meta.url), out = new URL("../dist/gw.html", import.meta.url);
let html = readFileSync(new URL("gw.html", dir), "utf8");
const files = readdirSync(dir);
// "</script" or "<!--" inside the code would end or confuse an inline script; escaped they mean the same in JS strings and regexes
const safe = s => s.replace(/<\/(script)/gi, "<\\/$1").replace(/<!--/g, "<\\!--");
let js = null;
html = html.replace(/<script type="module" crossorigin src="[^"]*gw\.js"><\/script>/, () => {
  js = safe(readFileSync(new URL("gw.js", dir), "utf8")); return "";
});
if (js === null) throw new Error("inline-gw: gw.js script tag not found");
html = html.replace(/<link rel="stylesheet" crossorigin href="[^"]*gw\.css">/, () =>
  `<style>${readFileSync(new URL("gw.css", dir), "utf8").replace(/<\/(style)/gi, "<\\/$1")}</style>`);   // (only if a stylesheet was emitted)
if (/<(script|link)[^>]+(src|href)=/i.test(html)) throw new Error("inline-gw: an external script or stylesheet is left: " + html);
const hash = createHash("sha256").update(js, "utf8").digest("base64");
const csp = `default-src 'none'; script-src 'sha256-${hash}' 'unsafe-eval'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; worker-src blob:; base-uri 'none'; form-action 'none'`;
// function replacers: the code contains "$&"-style sequences that a replacement string would expand
html = html.replace("<head>", () => `<head>\n    <meta http-equiv="Content-Security-Policy" content="${csp}">`)
           .replace("</body>", () => `  <script type="module">${js}</script>\n  </body>`);
const start = html.indexOf('<script type="module">') + 22, end = html.lastIndexOf("</script>");
if (html.slice(start, end) !== js) throw new Error("inline-gw: inlined script differs from the hashed code");
writeFileSync(out, html);
writeFileSync(new URL("../dist/gw.html.gz", import.meta.url), gzipSync(html, { level: 9 }));
rmSync(dir, { recursive: true, force: true });
console.log(`inline-gw: dist/gw.html ${(html.length / 1048576).toFixed(1)} MB (${files.join(", ")})`);

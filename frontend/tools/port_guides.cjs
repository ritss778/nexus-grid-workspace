// Copies the how-to guides out of the old /howto page into src/guides.json (re-run after editing /opt/nexus-grid/services/howto/index.html).
const fs = require("fs");
const h = fs.readFileSync("/opt/nexus-grid/services/howto/index.html", "utf8");
const a = h.indexOf("const G = ["), b = h.indexOf("\n  ];", a);
const G = new Function("return " + h.slice(a + "const G = ".length, b + 4))();
fs.writeFileSync(__dirname + "/../src/guides.json", JSON.stringify(G.map(g => ({ cat: g[0], icon: g[1], colors: g[2].split(","), title: g[3], who: g[4], summary: g[5], steps: g[6], tip: g[7] || "" }))));
console.log(G.length + " guides");

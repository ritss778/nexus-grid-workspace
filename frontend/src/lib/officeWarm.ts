// Office warm-up — the editors are ~10 MB the first time (fonts, scripts); the files never change between visits, so the browser keeps them.
// Open the Documents page (or hover Word / Excel / PowerPoint) and this fetches them quietly in the background, once, so the first real open is quick.
import list from "./officeWarm.json";

let started = false;
export async function warmOffice() {
  if (started) return; started = true;
  try {
    const nav = navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } };
    if (nav.connection?.saveData || /2g/.test(nav.connection?.effectiveType || "")) return;
    const js = await (await fetch("/office/web-apps/apps/api/documents/api.js", { credentials: "same-origin" })).text();
    const v = /10\.\d+\.\d+-[0-9a-f]{32}/.exec(js)?.[0];
    if (!v) return;
    const key = "ga-office-warm";
    if (localStorage.getItem(key) === v) return;
    const urls = (list as string[]).map(p => `/office/${v}/${p}`);
    let i = 0;
    const worker = async () => { while (i < urls.length) { const u = urls[i++]; try { await fetch(u, { credentials: "same-origin", cache: "force-cache" }); } catch { /* keep going */ } await new Promise(r => setTimeout(r, 30)); } };
    await Promise.all([worker(), worker(), worker(), worker()]);
    try { localStorage.setItem(key, v); } catch { /* private mode */ }
  } catch { /* warming is optional */ }
}

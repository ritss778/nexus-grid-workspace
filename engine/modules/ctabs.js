/*
 * NEXUS-GRID WORKSPACE (Ritesh Vyas)
 * Author: Ritesh Vyas — designed, written and maintained by Ritesh Vyas.
 * Copyright (c) 2026 NEXUS-GRIDS. All rights reserved. Author: Ritesh Vyas.
 * Unauthorised copying, redistribution or reuse of this file, in whole or in part, is not permitted.
 */
/* Console navigation (v12): every admin console gets the same left rail as the dashboard — the consoles this account may
   open, the person's quick links at the bottom — and the live overview rail on the right. Both hide ([ and ]); the left
   one also folds to icons. Inside a dashboard pop-up window the rails stay away (the dashboard already has them).
   Alt+1 … Alt+9 jump between consoles. Needs GA_UI (ui/ga-rails.js + ui/ga-ui.css, inlined by build_consoles.py). */
(() => {
  if (window.__gaTabs) return; window.__gaTabs = true;
  const T = [
    ["/", "Dashboard", "#64d2ff,#5e5ce6", '<rect x="3" y="3" width="7" height="7" rx="2"/><rect x="14" y="3" width="7" height="7" rx="2"/><rect x="3" y="14" width="7" height="7" rx="2"/><rect x="14" y="14" width="7" height="7" rx="2"/>', "Back to the main dashboard"],
    ["/admin/ad", "Directory", "#ffb340,#ff6a3d", '<circle cx="12" cy="5" r="2.5"/><circle cx="5" cy="19" r="2.5"/><circle cx="19" cy="19" r="2.5"/><path d="M12 7.5v4M12 11.5 5.8 16.8M12 11.5l6.2 5.3"/>', "AD Manager · users, groups, OUs, Group Policy"],
    ["/admin/mdm", "Windows", "#5ef0e0,#0a84ff", '<rect x="2" y="4" width="14" height="10" rx="2"/><path d="M6 18h6M9 14v4"/><rect x="17" y="8" width="5" height="12" rx="1.5"/>', "Windows Device MDM · Fleet + MeshCentral"],
    ["/admin/android", "Android", "#5cf08a,#00a86b", '<rect x="6" y="2" width="12" height="20" rx="3"/><path d="M11 18h2"/>', "Android Device MDM · Headwind"],
    ["/admin/vpn", "VPN", "#8e8cff,#4a3cff", '<path d="M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6z"/><circle cx="12" cy="11" r="2.5"/><path d="M12 13.5V17"/>', "VPN · Headscale / Tailscale"],
    ["/admin/servers", "Servers", "#64d2ff,#5e5ce6", '<rect x="3" y="3" width="18" height="7" rx="2"/><rect x="3" y="14" width="18" height="7" rx="2"/><path d="M7 6.5h.01M7 17.5h.01"/>', "Remote Servers · RDP & MeshCentral in the browser"],
    ["/admin/assets", "Assets", "#ffe066,#ff9f0a", '<path d="M3 7l9-4 9 4-9 4z"/><path d="M3 7v10l9 4 9-4V7M12 11v10"/>', "Assets · Snipe-IT inventory"],
    ["/admin/fog", "Imaging", "#ff8a65,#ff2d55", '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4M9 10l2 2 4-4"/>', "Imaging & PXE · FOG Project + netboot.xyz"],
    ["/admin/terminal", "Terminal", "#5cf08a,#00a86b", '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="m7 9 3 3-3 3M12 15h5"/>', "Terminal · shells for containers, VMs, OPNsense, TrueNAS"],
    ["/admin/truenas", "TrueNAS", "#5ef0e0,#0a84ff", '<ellipse cx="12" cy="5.5" rx="8" ry="2.8"/><path d="M4 5.5v6.5c0 1.5 3.6 2.8 8 2.8s8-1.3 8-2.8V5.5M4 12v6.5c0 1.5 3.6 2.8 8 2.8s8-1.3 8-2.8V12"/>', "TrueNAS · storage, shares, cloud sync"],
    ["/admin/cloudflare", "Cloudflare", "#ff9f0a,#ff6a3d", '<path d="M7 18h11a4 4 0 0 0 .5-7.97A6 6 0 0 0 7 8.5 4.75 4.75 0 0 0 7 18z"/>', "Cloudflare · DNS, tunnels, Access"],
    ["/admin/entra", "Entra", "#0a84ff,#5e5ce6", '<rect x="3" y="3" width="8" height="8"/><rect x="13" y="3" width="8" height="8"/><rect x="3" y="13" width="8" height="8"/><rect x="13" y="13" width="8" height="8"/>', "Microsoft Entra · Microsoft 365 tenants"],
    ["/admin/netscan", "IP Scanner", "#5cf08a,#00a86b", '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5M8 11h6M11 8v6"/>', "IP Scanner · office LAN discovery"],
    ["/admin/pbx", "Phone System", "#5cf08a,#00a86b", '<path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2"/>', "Phone System · Grandstream UCM extensions and calls"],
    ["/admin/vault", "Vault", "#5ef0e0,#0a84ff", '<rect x="4" y="10" width="16" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3M12 14v3"/>', "Vault · Vaultwarden people, organisations, settings"],
    ["/admin/downloads", "Downloads", "#ffe066,#ff9f0a", '<path d="M12 3v12M7 10l5 5 5-5"/><path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/>', "Downloads · files for users' dashboards"],
    ["/files/", "Files", "#ffe066,#ff9f0a", '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>', "Files · your personal folder on the NAS"],
    ["/access/", "Attendance", "#5ef0e0,#5e5ce6", '<rect x="5" y="2" width="14" height="20" rx="3"/><circle cx="12" cy="9" r="3"/><path d="M8.5 16c.8-1.6 2-2.4 3.5-2.4s2.7.8 3.5 2.4"/>', "Access & Attendance · door terminal, attendance, door control"],
    ["/admin/apps", "Arch apps", "#ff6ad5,#bf5af2", '<path d="m12 3 9 4.5-9 4.5-9-4.5z"/><path d="m3 12 9 4.5 9-4.5M3 16.5 12 21l9-4.5"/>', "Arch host · Docker apps, services, updates"],
  ];
  const svg = p => `<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${p}</svg>`;
  const here = /^\/(access|files)\/$/.test(location.pathname) ? location.pathname : location.pathname.replace(/\/$/, "") || "/";
  const framed = (() => { try { return window.top !== window; } catch (e) { return true; } })();
  let list = T, ME = null;
  const allowed = () => !ME || ME.role === "admin" ? T : T.filter(t => t[0] === "/" || t[0] === "/files/" || t[0] === here || (t[0] === "/access/" && ME.role === "viewer") || (ME.consoles || {})[t[0].split("/")[2]]);
  const ro = k => !!ME && ME.role !== "admin" && (ME.consoles || {})[k] === "ro";

  // every modal gets a close button in its header (the footer "Close" stays too)
  function modalX() {
    const m = document.getElementById("modal"); if (!m) return;
    const add = () => { const h = m.querySelector(".mh"); if (!h || h.querySelector(".ga-x")) return;
      const x = document.createElement("button"); x.type = "button"; x.className = "ga-x"; x.title = "Close (Esc)";
      x.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>';
      x.onclick = () => { if (typeof window.closeModal === "function") window.closeModal(); else document.getElementById("scrim")?.classList.remove("show"); };
      h.appendChild(x); };
    new MutationObserver(add).observe(m, { childList: true }); add();
  }

  function mount() {
    modalX();
    if (framed || !window.GA_UI) return;
    document.documentElement.classList.add("ga-con");
    const me = T.find(t => t[0] === here);
    GA_UI.mount({ mode: "console", qlctx: "console", stats: true, searchHint: "Search consoles & quick links…", crumb0: "Control centre", brand: { name: "NEXUS-GRID", sub: "Control centre", href: "/", title: "Back to the dashboard" }, navTitle: "Consoles",
      nav: () => list.map((t, i) => ({ id: t[0], href: t[0], label: t[1], c: t[2], icon: svg(t[3]), tip: t[4], on: t[0] === here, key: i < 9 ? "Alt+" + (i + 1) : "", lock: ro(t[0].split("/")[2]) })),
      alerts: true, asideTitle: "Overview", aside: innerWidth >= 1800 ? "open" : "hidden",
      panels: ["tasks", "status", "alerts", "pulse", "backups", "recent", "clock", "notes"], panelsOff: ["notes"] });
    GA_UI.cardView(document.querySelector(".app main") || document.querySelector(".app"));
    if (me && me[0] !== "/") GA_UI.track({ n: me[1], u: me[0], c: me[2], ic: svg(me[3]) });
    fetch("/whoami", { credentials: "same-origin" }).then(r => r.ok ? r.json() : null).then(u => { if (!u) return; ME = u; list = allowed(); GA_UI.refresh(); }).catch(() => { });
  }
  document.addEventListener("keydown", e => { if (e.altKey && !e.ctrlKey && /^[1-9]$/.test(e.key)) { const t = list[+e.key - 1]; if (t) { e.preventDefault(); location.href = t[0]; } } });
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mount); else mount();
})();

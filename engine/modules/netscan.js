/*
 * NEXUS-GRID WORKSPACE (Ritesh Vyas)
 * Author: Ritesh Vyas — designed, written and maintained by Ritesh Vyas.
 * Copyright (c) 2026 NEXUS-GRIDS. All rights reserved. Author: Ritesh Vyas.
 * Unauthorised copying, redistribution or reuse of this file, in whole or in part, is not permitted.
 */
/* IP scanner — sweep the office LAN, see every device, flag new ones, check open ports */
"use strict";
const NS = { cidr: (() => { try { return localStorage.getItem("ga-ns-cidr") || ""; } catch (e) { return ""; } })(), poll: 0 };
const ipKey = ip => ip.split(".").map(n => n.padStart(3, "0")).join(".");
const ago2 = t => t ? when(new Date(t * 1000).toISOString()) : "—";
const PORTLINK = { 80: "http", 8080: "http", 443: "https", 8443: "https", 3389: "rdp", 22: "ssh" };
async function vScan() {
  const d = await api("overview");
  NS.cidr = NS.cidr || d.default;
  const c = d.counts, last = d.scans[0];
  setStats([["Online", c.up, "lx", "scan", "up"], ["New (24 h)", c.new24, c.new24 ? "warn" : "", "scan", "new"], ["Unnamed", c.unlabelled, c.unlabelled ? "warn" : "", "scan", "unknown"], ["Known devices", c.known, "", "history"]]);
  const running = d.job.state === "running";
  const draw = () => { const q = S.q.toLowerCase();
    const l = d.hosts.filter(h => (!q || [h.ip, h.label, h.dns, h.mac, h.vendor].join(" ").toLowerCase().includes(q))
      && (S.filter === "all" ? true : S.filter === "up" ? h.up : S.filter === "new" ? h.new : S.filter === "unknown" ? h.up && !h.label : !h.up)).sort((a, b) => ipKey(a.ip) < ipKey(b.ip) ? -1 : 1);
    $("#nl").innerHTML = l.length ? `<table><thead><tr><th></th><th>IP address</th><th>Name</th><th>Vendor / MAC</th><th>Latency</th><th>First seen</th><th>Last seen</th></tr></thead><tbody>${l.map(h => `<tr class="row" data-ip="${h.ip}">
      <td><span class="hdot ${h.up ? "ok" : "na"}"></span></td><td><b>${esc(h.ip)}</b>${h.new ? " " + chip("warn", "new") : ""}${h.quarantined ? " " + chip("bad", "quarantined", "Infected machine — kept isolated, never contacted") : ""}</td>
      <td>${h.label ? `<b>${esc(h.label)}</b>` : '<span class="hint">unnamed</span>'}${h.dns ? `<br><small class="hint">${esc(h.dns)}</small>` : ""}</td>
      <td>${esc(h.vendor || "")}${h.mac ? `<br><small class="hint">${esc(h.mac)}</small>` : ""}</td><td>${h.rtt != null && h.up ? h.rtt + " ms" : ""}</td><td>${ago2(h.first)}</td><td>${h.up ? chip("ok", "now") : ago2(h.last)}</td></tr>`).join("")}</tbody></table>`
      : `<div class="empty">${d.hosts.length ? "Nothing matches." : "No scan yet — press Scan."}</div>`; };
  $("#view").innerHTML = head("IP scanner", last ? `Last scan ${ago2(last.t)} · ${esc(last.cidr)} · ${last.up} online · took ${last.took}s · by ${esc(last.by)}` : "Sweep a subnet to discover every device",
    `${searchBox("Search IP, name, vendor, MAC")}${filterSeg([["all", "All"], ["up", "Online"], ["new", "New"], ["unknown", "Unnamed"], ["down", "Offline"]])}
     <input id="cidr" value="${esc(NS.cidr)}" style="width:150px;padding:9px 12px;border-radius:12px;border:1px solid var(--line-2);background:rgba(255,255,255,.06);color:var(--text);font:inherit" title="Network to scan (private ranges, /20 or smaller)">
     <button class="btn primary" id="go" ${running ? "disabled" : ""}>${running ? '<span class="spin"></span>Scanning…' : I.search + "Scan"}</button>`)
    + (d.job.state === "error" ? `<div class="tbl-wrap"><p class="hint" style="color:var(--bad)">Last scan failed: ${esc(d.job.error)}</p></div>` : "") + `<div class="tbl-wrap" id="nl"></div>`;
  wireList(draw); draw();
  $("#go").onclick = async () => { NS.cidr = $("#cidr").value.trim(); try { localStorage.setItem("ga-ns-cidr", NS.cidr); } catch (e) { }
    try { await api("scan", { cidr: NS.cidr }); toast("Scanning " + NS.cidr + " — about 20–60 s"); vScan(); } catch (er) { toast(er.message, "bad"); } };
  $("#nl").onclick = e => { const r = e.target.closest("[data-ip]"); if (r) hostDrawer(d.hosts.find(h => h.ip === r.dataset.ip)); };
  clearTimeout(NS.poll); if (running) NS.poll = setTimeout(async () => { if (S.view !== "scan") return; const s = await api("status").catch(() => null); if (s && s.job.state !== "running") { toast("Scan finished"); } vScan(); }, 4000);
}
function hostDrawer(h) {
  const links = (h.ports || []).filter(p => PORTLINK[p.port]).map(p => PORTLINK[p.port] === "http" || PORTLINK[p.port] === "https" ? `<a class="btn sm" href="${PORTLINK[p.port]}://${h.ip}:${p.port}/" target="_blank" rel="noopener">${I.link}${p.port}</a>` : "").join("");
  openDrawer(drawerHead(I.globe, h.up ? "#5cf08a,#00a86b" : "#8e8e93,#48484a", h.label || h.ip, `${esc(h.ip)}${h.dns ? " · " + esc(h.dns) : ""}`, chip(h.up ? "ok" : "na", h.up ? "online" : "offline") + (h.new ? " " + chip("warn", "new") : ""),
      `<button class="btn sm primary" data-a="ports">${I.search}Check ports</button><button class="btn sm" data-a="name">${I.edit}Name</button><button class="btn sm ghost" data-a="forget">${I.trash}</button>`)
    + `<div class="dbody">${kv([["IP", h.ip], ["Name", h.label], ["DNS", h.dns], ["MAC", h.mac], ["Vendor", h.vendor], ["Latency", h.rtt != null ? h.rtt + " ms" : ""], ["First seen", ago2(h.first)], ["Last seen", ago2(h.last)]])}
      ${sec("Open ports" + (h.ports_t ? ` <small class="hint">checked ${ago2(h.ports_t)}</small>` : ""), h.ports ? (h.ports.map(p => `<div class="bar-row"><span><b>${p.port}/${esc(p.proto)}</b> ${esc(p.service)}</span><small>${esc(p.product)}</small></div>`).join("") || '<span class="hint">No open TCP ports in the top 200.</span>') + (links ? `<div style="margin-top:8px;display:flex;gap:6px;flex-wrap:wrap">${links}</div>` : "") : '<span class="hint">Not checked yet — press “Check ports”.</span>')}</div>`);
  $("#drawer").onclick = async e => {
    if (e.target.closest("[data-close]")) return closeDrawer();
    const a = e.target.closest("[data-a]")?.dataset.a; if (!a) return;
    if (a === "ports") { const b = e.target.closest("button"); b.disabled = true; b.innerHTML = '<span class="spin"></span>Checking…';
      try { const r = await api("ports", { ip: h.ip }); h.ports = r.ports; h.ports_t = Date.now() / 1000; hostDrawer(h); } catch (er) { toast(er.message, "bad"); b.disabled = false; b.textContent = "Check ports"; } }
    if (a === "name") { modal("Name this device", esc(h.ip), `<div class="form">${field("nn", "Name", h.label || "", { full: true, ph: "Reception printer" })}</div>`, `<button class="btn" data-m="cancel">Cancel</button><button class="btn primary" id="ngo">Save</button>`);
      $("#ngo").onclick = ev => submit(ev.target, async () => { await api("label", { ip: h.ip, label: fv("nn") }); h.label = fv("nn"); toast("Saved"); closeModal(); hostDrawer(h); vScan(); }); }
    if (a === "forget") confirmSimple("Forget this device?", `${esc(h.ip)} disappears from the list until it's seen again (it will then show as new).`, "Forget", async () => { await api("forget", { ip: h.ip }); toast("Forgotten"); closeModal(); closeDrawer(); vScan(); });
  };
}
async function vHistory() {
  const d = await api("overview");
  $("#view").innerHTML = head("Scan history", "the last 20 sweeps") + `<div class="tbl-wrap"><table><thead><tr><th>When</th><th>Network</th><th>Online</th><th>New devices</th><th>Took</th><th>By</th></tr></thead><tbody>${d.scans.map(s => `<tr><td>${ago2(s.t)}</td><td>${esc(s.cidr)}</td><td>${s.up}</td><td>${s.new.length ? s.new.map(esc).join(", ") : '<span class="hint">none</span>'}</td><td>${s.took}s</td><td>${esc(s.by)}</td></tr>`).join("") || '<tr><td colspan="6" class="hint">No scans yet.</td></tr>'}</tbody></table></div>`;
}
async function vActivity() {
  const local = await api("audit").catch(() => []);
  $("#view").innerHTML = head("Activity", "Scans and changes made here") + `<div class="tbl-wrap">${sec("", local.map(x => `<div class="bar-row"><span><b>${esc(x.actor)}</b> ${esc(x.action.replace("netscan.", ""))} · ${esc(x.target)} <small>${esc(x.label || "")}</small></span><small>${esc(x.ts)}</small></div>`).join("") || '<span class="hint">Nothing yet.</span>')}</div>`;
}
const NAV = [["scan", "Devices", I.globe, "#5cf08a,#00a86b"], ["history", "Scan history", I.clock, "#64d2ff,#0a84ff"], ["activity", "Activity", I.act, "#ff6ad5,#a83cff"]];
start({ area: "netscan", nav: NAV, views: { scan: vScan, history: vHistory, activity: vActivity } }).catch(fail);

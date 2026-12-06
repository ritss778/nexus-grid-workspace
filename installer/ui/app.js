/* NEXUS-GRID WORKSPACE setup wizard — Property of NEXUS-GRIDS · Author: Ritesh Vyas
   Plain JavaScript, no external files: works on a server without internet. Everything shown that comes from the
   network scan or from the person is inserted as text (never as HTML). */
"use strict";

const STEPS = ["Welcome", "Your organisation", "Administrator", "Scan your network", "Apps & services", "People & sign-in", "Review", "Install"];
const TIER = { required: ["Strictly required", "req"], recommended: ["Recommended", "rec"], optional: ["Optional", "opt"] };
const SUPPORT = { full: ["Full integration", "full"], signin: ["Sign-in only", "signin"], link: ["Link + health check", "link"] };
const S = { step: 0, catalog: null, state: null, scan: null, found: {}, filter: "all", query: "", cfg: null, tests: {} };

// ------------------------------------------------------------------ tiny DOM helpers
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === "class") el.className = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "html") throw new Error("no raw HTML");
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  for (const c of kids.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}
const $ = (s, r = document) => r.querySelector(s);
function toast(msg) {
  const t = $("#t-toast").content.firstElementChild.cloneNode(true);
  t.textContent = msg; document.body.append(t); setTimeout(() => t.remove(), 3200);
}
async function api(path, body) {
  const r = await fetch(path, body === undefined ? { credentials: "same-origin" } :
    { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  let data = {}; try { data = await r.json(); } catch { /* empty */ }
  if (!r.ok && r.status !== 400) throw Object.assign(new Error(data.error || `HTTP ${r.status}`), { status: r.status, data });
  return Object.assign(data, { _status: r.status });
}
const gb = n => (n / 2 ** 30).toFixed(n > 10 * 2 ** 30 ? 0 : 1) + " GB";
function copy(text) { navigator.clipboard?.writeText(text).then(() => toast("Copied — paste it into the Proxmox shell"), () => toast("Select the text and copy it")); }

// ------------------------------------------------------------------ boot
async function boot() {
  const hello = await api("/api/hello");
  if (!hello.signed_in) return lockScreen();
  [S.catalog, S.state] = await Promise.all([api("/api/catalog"), api("/api/state")]);
  initConfig();
  render();
}

function lockScreen() {
  $("#steps").replaceChildren();
  const input = h("input", { type: "text", class: "code", placeholder: "XXXX-XXXX-XXXX", autocomplete: "one-time-code", "aria-label": "Setup code", maxlength: 16 });
  const err = h("p", { class: "err", role: "alert" });
  const go = async e => {
    e.preventDefault(); err.textContent = "";
    try { await api("/api/login", { code: input.value }); boot(); } catch (x) { err.textContent = x.message; input.select(); }
  };
  $("#stage").replaceChildren(h("form", { class: "lock panel", onsubmit: go },
    h("img", { src: "/ui/mark.svg", alt: "" }),
    h("p", { class: "eyebrow" }, "Welcome"),
    h("h1", {}, "Set up NEXUS-GRID WORKSPACE"),
    h("p", { class: "muted" }, "Type the setup code shown on the server's screen (or run ", h("code", {}, "nexus-setup code"), " on the server)."),
    input, err,
    h("button", { class: "btn primary", type: "submit", style: "width:100%;justify-content:center;margin-top:12px" }, "Continue")));
  input.focus();
}

function initConfig() {
  const saved = S.state.settings || {};
  const mods = {};
  for (const m of S.catalog.modules) {
    const sm = (saved.modules || {})[m.id] || {};
    const def = m.providers.find(p => p.default) || m.providers[0];
    const enabled = m.tier === "required" || !!sm.enabled;
    const provider = sm.provider && m.providers.some(p => p.id === sm.provider) ? sm.provider : def.id;
    const values = {};
    const have = (S.state.saved || {})[m.id] || {};
    for (const p of m.providers) for (const f of p.settings) {
      if (typeof have[f.key] === "string") values[f.key] = have[f.key];          // non-secret values come back; secrets stay blank = keep
      else if (f.default && values[f.key] === undefined) values[f.key] = f.default;
    }
    mods[m.id] = { enabled, provider, values };
  }
  const host = S.state.host || {};
  S.cfg = {
    org: { name: "", short: "", timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC", country: "", ...(saved.org || {}) },
    hostname: saved.hostname || "",
    admin: { username: "", name: "", email: "", password: "" },
    modules: mods,
    structure: saved.structure || { divisions: [], departments: [] },
    roles: saved.roles || { admin_groups: ["NX-Admins"], siteadmin_groups: ["NX-SiteAdmins"], viewer_groups: ["NX-Viewers"], staff_groups: [], superadmins: [] },
  };
  S.networks = (S.state.default_networks || []).join(", ");
  if (host.networks && !S.cfg.modules["lan-tools"].values.SCAN_CIDR) S.cfg.modules["lan-tools"].values.SCAN_CIDR = S.networks;
}

// ------------------------------------------------------------------ frame
function render() {
  const nav = $("#steps");
  nav.replaceChildren(...STEPS.map((t, i) => h("button", {
    class: "st" + (i < S.step ? " done" : "") + (i === S.step ? " cur" : ""), type: "button",
    "aria-current": i === S.step ? "step" : null, onclick: () => { if (i < S.step && S.step < 7) { S.step = i; render(); } },
  }, h("span", { class: "n" }, i < S.step ? "✓" : i + 1), t)));
  const stage = $("#stage");
  stage.replaceChildren([welcome, organisation, administrator, scanStep, appsStep, peopleStep, review, install][S.step]());
  stage.style.animation = "none"; void stage.offsetWidth; stage.style.animation = "";
  window.scrollTo({ top: 0, behavior: "smooth" });
}
function navBar(nextLabel = "Continue", onNext = () => go(1), opts = {}) {
  return h("div", { class: "nav" },
    S.step > 0 ? h("button", { class: "btn ghost", type: "button", onclick: () => go(-1) }, "← Back") : h("span"),
    h("button", { class: "btn primary", type: "button", onclick: onNext, disabled: opts.disabled }, nextLabel, " →"));
}
function go(d) { S.step = Math.max(0, Math.min(STEPS.length - 1, S.step + d)); render(); }
function field(label, input, help, required) {
  return h("label", { class: "f" }, h("span", {}, label, required ? h("b", {}, " *") : ""), input, help ? h("span", { class: "help" }, help) : null);
}
function textInput(obj, key, attrs = {}) {
  return h("input", { type: "text", value: obj[key] ?? "", oninput: e => { obj[key] = e.target.value; }, ...attrs });
}

// ------------------------------------------------------------------ 1. welcome
function welcome() {
  const host = S.state.host;
  const bad = host.checks.filter(c => !c.ok && !c.what.startsWith("Port"));
  return h("div", {},
    h("p", { class: "eyebrow" }, "Step 1 of 8"),
    h("h1", {}, S.state.installed ? "Change your workspace" : "Let's set up your workspace"),
    h("p", { class: "lead" }, "This takes about 10 minutes. We'll check this server, find the apps already running on your network, ",
      "and connect the ones you use. Nothing on your network is changed — the workspace only reads from apps you connect."),
    h("div", { class: "panel" },
      h("h3", {}, "This server"),
      h("div", { class: "facts", style: "margin-top:12px" },
        fact("Name", host.hostname), fact("System", host.os), fact("Processor", `${host.cores} cores`), fact("Memory", gb(host.memory)),
        fact("Free disk", host.disks[0] ? gb(host.disks[0].free) : "?"), fact("Runs as", host.virtualisation === "none" ? "physical machine" : host.virtualisation.toUpperCase()),
        fact("Address", (host.networks.map(n => n.address).join(", ")) || "—"), fact("Gateway", host.gateway || "—")),
      h("h3", { style: "margin-top:20px" }, "Checks"),
      h("ul", { class: "checks", style: "margin-top:10px" }, host.checks.map(c => h("li", {}, h("span", { class: "dot" + (c.ok ? "" : c.what.startsWith("Port") ? " warn" : " bad") }), h("span", {}, c.what), h("span", { class: "faint", style: "margin-left:auto" }, c.got))))),
    bad.length ? h("p", { class: "err", style: "margin-top:12px" }, "This server does not meet: ", bad.map(b => b.what).join(", "), ". You can continue, but the workspace may be slow or fail to install.") : null,
    navBar("Start"));
}
function fact(k, v) { return h("div", { class: "fact" }, h("small", {}, k), h("b", {}, v || "—")); }

// ------------------------------------------------------------------ 2. organisation
function organisation() {
  const o = S.cfg.org;
  let zones = ["UTC"]; try { zones = Intl.supportedValuesOf("timeZone"); } catch { /* old browser */ }
  const tz = h("select", { onchange: e => { o.timezone = e.target.value; } }, zones.map(z => h("option", { value: z, selected: z === o.timezone }, z)));
  return h("div", {},
    h("p", { class: "eyebrow" }, "Step 2 of 8"), h("h1", {}, "Your organisation"),
    h("p", { class: "lead" }, "Shown on the sign-in page, in greetings and on reports."),
    h("div", { class: "panel grid2" },
      field("Organisation name", textInput(o, "name", { placeholder: "e.g. Example Trading LLC", autocomplete: "organization" }), null, true),
      field("Short name", textInput(o, "short", { placeholder: "e.g. Example" }), "Used where space is tight."),
      field("Time zone", tz),
      field("Country", textInput(o, "country", { placeholder: "e.g. United Arab Emirates" })),
      field("Web address of the workspace", textInput(S.cfg, "hostname", { placeholder: "workspace.example.com" }),
        "The name people will type (ask whoever manages your domain to point it at this server). Leave empty to use the server's address for now.")),
    navBar("Continue", () => { if (!o.name.trim()) return toast("Please enter the organisation name"); if (!o.short) o.short = o.name.split(" ")[0]; go(1); }));
}

// ------------------------------------------------------------------ 3. administrator
function administrator() {
  const a = S.cfg.admin;
  const meter = h("i");
  const score = pw => { let s = 0; if (pw.length >= 10) s++; if (pw.length >= 14) s++; if (/[A-Z]/.test(pw) && /[a-z]/.test(pw)) s++; if (/\d/.test(pw)) s++; if (/[^A-Za-z0-9]/.test(pw)) s++; return s; };
  const paint = () => { const s = score(a.password); meter.style.width = `${s * 20}%`; meter.style.background = s < 3 ? "var(--bad)" : s < 4 ? "var(--warn)" : "var(--ok)"; };
  const pw = h("input", { type: "password", autocomplete: "new-password", value: a.password, oninput: e => { a.password = e.target.value; paint(); } });
  const pw2 = h("input", { type: "password", autocomplete: "new-password" });
  const show = h("button", { class: "btn link sm", type: "button", onclick: () => { const t = pw.type === "password" ? "text" : "password"; pw.type = pw2.type = t; show.textContent = t === "text" ? "Hide" : "Show"; } }, "Show");
  setTimeout(paint);
  const installed = S.state.installed;
  return h("div", {},
    h("p", { class: "eyebrow" }, "Step 3 of 8"), h("h1", {}, "Your administrator account"),
    h("p", { class: "lead" }, installed ? "Leave the password empty to keep the existing administrators as they are." :
      "This account always works, even before single sign-on is set up and if it ever fails. Keep the password somewhere safe (a password manager)."),
    h("div", { class: "panel grid2" },
      field("User name", textInput(a, "username", { placeholder: "e.g. itadmin", autocomplete: "username", autocapitalize: "none" }), "Lower-case letters, digits, dot, dash or underscore.", !installed),
      field("Full name", textInput(a, "name", { placeholder: "e.g. Alex Morgan", autocomplete: "name" })),
      field("E-mail", textInput(a, "email", { type: "email", placeholder: "it@example.com", autocomplete: "email" })),
      h("div", {}),
      field("Password", h("div", { class: "pw" }, pw, show), h("span", {}, h("span", { class: "meter" }, meter), "At least 10 characters; longer is stronger."), !installed),
      field("Repeat the password", pw2)),
    navBar("Continue", () => {
      if (installed && !a.password) return go(1);
      if (!/^[a-z0-9][a-z0-9._-]{1,63}$/.test(a.username.trim().toLowerCase())) return toast("Choose a user name (letters, digits, . - _)");
      if (a.password.length < 10) return toast("The password needs at least 10 characters");
      if (pw2.value !== a.password) return toast("The two passwords are different");
      a.username = a.username.trim().toLowerCase(); go(1);
    }));
}

// ------------------------------------------------------------------ 4. scan
function scanStep() {
  const nets = h("input", { type: "text", value: S.networks, oninput: e => { S.networks = e.target.value; } });
  const bar = h("i"), status = h("p", { class: "muted" });
  const out = h("div");
  const btn = h("button", { class: "btn primary", type: "button" }, S.scan ? "Scan again" : "Scan my network");
  const paint = () => { if (S.scan) out.replaceChildren(scanResults()); };
  btn.onclick = async () => {
    btn.disabled = true; out.replaceChildren(); status.textContent = "Starting…";
    try {
      const r = await api("/api/scan", { networks: S.networks.split(",") });
      if (r._status === 400) throw new Error(r.error);
      for (;;) {
        await new Promise(res => setTimeout(res, 900));
        const j = await api("/api/scan");
        const pct = j.total ? Math.round(100 * j.n / j.total) : 5;
        bar.style.width = `${j.state === "done" ? 100 : Math.max(5, pct)}%`;
        status.textContent = j.state === "done" ? "" : `${j.stage[0].toUpperCase()}${j.stage.slice(1)}… ${j.total ? pct + "%" : ""}`;
        if (j.state === "error") throw new Error(j.error);
        if (j.state === "done") { S.scan = j.result; applyScan(); paint(); const nb = $(".nav .primary"); if (nb) nb.firstChild.textContent = "Continue"; break; }
      }
    } catch (x) { status.textContent = ""; toast(x.message); }
    btn.disabled = false; btn.textContent = "Scan again";
  };
  setTimeout(paint);
  return h("div", {},
    h("p", { class: "eyebrow" }, "Step 4 of 8"), h("h1", {}, "Find what's already on your network"),
    h("p", { class: "lead" }, "We look for apps the workspace can connect to — servers, storage, sign-in, help desk, monitoring and more — ",
      "by checking which common ports answer and reading their public start page. No passwords are tried and nothing is changed. Takes about a minute."),
    h("div", { class: "panel" },
      field("Networks to scan", nets, "Your office network, e.g. 192.168.1.0/24. Separate several with commas (up to 1024 addresses each)."),
      h("div", { class: "row", style: "margin-top:14px" }, btn),
      h("div", { class: "progress", style: "margin-top:14px" }, bar), status, out),
    navBar(S.scan ? "Continue" : "Skip for now"));
}
function applyScan() {
  S.found = {};
  for (const m of S.scan.matches) {
    (S.found[m.module] ||= []).push(m);
    const mc = S.cfg.modules[m.module]; if (!mc) continue;
    const mod = S.catalog.modules.find(x => x.id === m.module);
    if (!mc.enabled && mod.providers.some(p => p.id === m.provider)) mc.provider = m.provider;
    const prov = mod.providers.find(p => p.id === mc.provider);
    const f = prov && prov.settings.find(s => s.type === "url");
    if (f && !mc.values[f.key] && m.url) mc.values[f.key] = m.url;
    const hf = prov && prov.settings.find(s => /HOST$/.test(s.key));
    if (hf && !mc.values[hf.key]) mc.values[hf.key] = m.ip;
  }
}
function scanResults() {
  const s = S.scan;
  return h("div", {},
    h("p", { style: "margin-top:16px" }, h("b", {}, `${s.alive} devices answered`), ` out of ${s.scanned} addresses. `,
      s.matches.length ? h("span", {}, h("b", {}, `${s.matches.length} apps recognised`), " — they're marked “Found on your network” in the next step, with their addresses filled in.") : "No known apps were recognised; you can still add them by hand."),
    s.matches.length ? h("div", { class: "found" }, s.matches.map(m => h("div", { class: "it" }, h("b", {}, m.provider_name), h("span", {}, m.url || m.ip), h("div", { class: "faint" }, m.module_name)))) : null,
    h("details", { class: "more" }, h("summary", {}, `All ${s.hosts.length} devices`),
      h("table", { class: "devs" }, h("thead", {}, h("tr", {}, h("th", {}, "Address"), h("th", {}, "Name"), h("th", {}, "What answers"))),
        h("tbody", {}, s.hosts.map(d => h("tr", {}, h("td", {}, d.ip), h("td", {}, d.name || "—"),
          h("td", {}, [...d.apps.map(a => a.provider_name), ...d.services].join(", ") || `ports ${d.ports.join(", ") || "none open"}`)))))));
}

// ------------------------------------------------------------------ 5. apps
function appsStep() {
  const list = h("div");
  const paint = () => list.replaceChildren(...categories());
  const flt = (id, label) => h("button", { class: "chip", type: "button", "aria-pressed": S.filter === id ? "true" : "false", onclick: e => { S.filter = id; [...e.target.parentNode.children].forEach(b => b.setAttribute("aria-pressed", b === e.target ? "true" : "false")); paint(); } }, label);
  const nFound = Object.keys(S.found).length;
  const search = h("input", { type: "text", placeholder: "Search apps…", value: S.query, style: "max-width:260px", oninput: e => { S.query = e.target.value.toLowerCase(); paint(); } });
  setTimeout(paint);
  return h("div", {},
    h("p", { class: "eyebrow" }, "Step 5 of 8"), h("h1", {}, "Choose the apps you use"),
    h("p", { class: "lead" }, "Switch on what your organisation has. For each one, pick the product you use, fill in its address and key, and press ",
      h("b", {}, "Test"), ". Don't have it yet? Each card links to the official install guide and, for Proxmox, a one-line installer. ",
      "Skip anything you don't use — you can add it later."),
    h("div", { class: "spread" },
      h("div", { class: "filters", role: "group", "aria-label": "Show" }, flt("all", "All"), flt("recommended", "Recommended"), flt("found", `Found on your network (${nFound})`), flt("on", "Switched on")),
      h("div", { class: "row" }, search,
        nFound ? h("button", { class: "btn sm", type: "button", onclick: () => { for (const id of Object.keys(S.found)) if (S.cfg.modules[id] && S.catalog.modules.find(x => x.id === id).status !== "preview") S.cfg.modules[id].enabled = true; paint(); toast(`Switched on ${nFound} apps found on your network — fill in their keys`); } }, "Switch on everything found") : null)),
    list,
    navBar("Continue"));
}
function categories() {
  const out = [];
  for (const cat of S.catalog.categories) {
    const mods = S.catalog.modules.filter(m => m.category === cat && visible(m));
    if (!mods.length) continue;
    out.push(h("section", { class: "cat" }, h("h2", {}, cat, h("span", { class: "faint" }, `${mods.length}`)), h("div", { class: "cards" }, mods.map(card))));
  }
  return out.length ? out : [h("p", { class: "muted", style: "margin-top:20px" }, "Nothing matches.")];
}
function visible(m) {
  const mc = S.cfg.modules[m.id];
  if (S.query && !(m.name + " " + m.description + " " + m.providers.map(p => p.name).join(" ")).toLowerCase().includes(S.query)) return false;
  if (S.filter === "recommended") return m.tier !== "optional";
  if (S.filter === "found") return !!S.found[m.id];
  if (S.filter === "on") return mc.enabled;
  return true;
}
function card(m) {
  const mc = S.cfg.modules[m.id];
  const el = h("article", { class: "card" + (mc.enabled ? " on" : ""), id: `m-${m.id}` });
  const paint = () => {
    el.className = "card" + (mc.enabled ? " on" : "");
    const req = m.tier === "required", soon = m.status === "preview";
    if (soon) mc.enabled = false;
    const tog = h("label", { class: "toggle", title: req ? "Always on" : soon ? "Coming in an update" : "Switch on / off" },
      h("input", { type: "checkbox", checked: mc.enabled, disabled: req || soon, "aria-label": `Use ${m.name}`, onchange: e => { mc.enabled = e.target.checked; paint(); } }), h("i"));
    const found = S.found[m.id];
    el.replaceChildren(
      h("div", { class: "hd" },
        h("div", {}, h("h3", {}, m.name), h("p", {}, m.description),
          h("div", { class: "tags" }, h("span", { class: "chip " + TIER[m.tier][1] }, TIER[m.tier][0]),
            m.status === "preview" ? h("span", { class: "chip" }, "Coming in an update") : null,
            m.builtin ? h("span", { class: "chip" }, "Built in — nothing to install") : null,
            found ? h("span", { class: "chip found" }, "● Found on your network: ", found.map(f => f.provider_name).filter((v, i, a) => a.indexOf(v) === i).join(", ")) : null,
            m.needs.filter(n => n !== "signin").map(n => h("span", { class: "chip" }, "Needs ", S.catalog.modules.find(x => x.id === n).name)))),
        tog),
      mc.enabled ? body(m, mc, paint) : null);
  };
  paint();
  return el;
}
function body(m, mc, repaint) {
  const prov = m.providers.find(p => p.id === mc.provider) || m.providers[0];
  const choose = m.providers.length > 1 ? h("div", {},
    h("p", { class: "faint", style: "margin:0 0 8px" }, "Which one do you use?"),
    h("div", { class: "prov", role: "radiogroup" }, m.providers.map(p => h("label", {},
      h("input", { type: "radio", name: `p-${m.id}`, value: p.id, checked: p.id === mc.provider, onchange: () => { mc.provider = p.id; repaint(); } }),
      h("span", { class: "nm" }, p.name),
      h("span", { class: "row" }, h("span", { class: "chip " + SUPPORT[p.support][1] }, SUPPORT[p.support][0]), p.commercial ? h("span", { class: "chip com" }, "Commercial") : null))))) : null;
  const fields = prov.settings.map(f => {
    const saved = ((S.state.saved || {})[m.id] || {})[f.key] === true;
    const inp = h("input", {
      type: f.type === "secret" ? "password" : f.type === "number" ? "number" : "text", value: mc.values[f.key] ?? "",
      placeholder: saved ? "(saved — leave empty to keep)" : f.placeholder || "", autocomplete: f.type === "secret" ? "new-password" : "off", spellcheck: "false",
      oninput: e => { mc.values[f.key] = e.target.value; },
    });
    return field(f.label, inp, f.help, f.required && !saved);
  });
  const res = h("span");
  const test = prov.test ? h("div", { class: "test" },
    h("button", { class: "btn sm", type: "button", onclick: async e => {
      e.target.disabled = true; res.className = "res"; res.textContent = "Testing…";
      try { const r = await api("/api/test", { module: m.id, provider: prov.id, values: mc.values }); res.className = "res " + (r.ok ? "ok" : "bad"); res.textContent = (r.ok ? "✓ " : "✗ ") + r.message; S.tests[m.id] = r.ok; }
      catch (x) { res.className = "res bad"; res.textContent = x.message; }
      e.target.disabled = false;
    } }, "Test connection"), res) : null;
  return h("div", { class: "bd" }, choose, prov.note ? h("p", { class: "faint", style: "margin:0" }, prov.note) : null,
    fields.length ? h("div", { class: "grid2" }, fields) : null, test, howto(prov));
}
function howto(p) {
  const L = p.links || {};
  if (!L.official && !L.proxmox_lxc && !L.proxmox_vm) return null;
  const link = (href, label) => href ? h("a", { class: "btn sm", href, target: "_blank", rel: "noopener noreferrer" }, label, " ↗") : null;
  const cmd = L.proxmox_cmd || L.proxmox_vm_cmd;
  return h("div", { class: "howto" },
    h("b", {}, `Don't have ${p.name} yet?`),
    h("span", { class: "faint" }, p.commercial ? "This is a commercial product: get it from its publisher." :
      "Install it from its publisher's official page. On Proxmox, the community script creates a ready-made container in one step."),
    h("div", { class: "links" }, link(L.official, "Official install guide"), L.docs !== L.official ? link(L.docs, "Documentation") : null,
      link(L.proxmox_lxc, "Proxmox LXC script"), link(L.proxmox_vm, "Proxmox VM script"), link(L.docker, "Docker")),
    cmd ? h("div", {}, h("span", { class: "faint" }, "Proxmox: open your node's Shell and paste:"),
      h("div", { class: "cmd" }, h("code", {}, cmd), h("button", { class: "btn sm", type: "button", onclick: () => copy(cmd) }, "Copy"))) : null);
}

// ------------------------------------------------------------------ 6. people
function peopleStep() {
  const r = S.cfg.roles, st = S.cfg.structure;
  const list = (obj, key, ph) => h("input", { type: "text", value: (obj[key] || []).join(", "), placeholder: ph, oninput: e => { obj[key] = e.target.value.split(",").map(x => x.trim()).filter(Boolean); } });
  const dirOn = S.cfg.modules.directory.enabled, sso = S.cfg.modules.signin.provider !== "local";
  const rowsEl = h("div", { class: "cards" });
  const paintDivs = () => rowsEl.replaceChildren(...st.divisions.map((d, i) => h("div", { class: "panel grid2", style: "padding:14px" },
    field("Division name", h("input", { type: "text", value: d.label || "", placeholder: "e.g. Retail", oninput: e => { d.label = e.target.value; d.key = e.target.value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""); } })),
    field("Its staff group(s)", h("input", { type: "text", value: (d.groups || []).join(", "), placeholder: "e.g. Retail Users", oninput: e => { d.groups = e.target.value.split(",").map(x => x.trim()).filter(Boolean); } })),
    h("div", { class: "row" }, h("button", { class: "btn sm ghost", type: "button", onclick: () => { st.divisions.splice(i, 1); paintDivs(); } }, "Remove")))));
  paintDivs();
  return h("div", {},
    h("p", { class: "eyebrow" }, "Step 6 of 8"), h("h1", {}, "People, groups and access"),
    h("p", { class: "lead" }, dirOn || sso ? "People come from your " + (dirOn ? "directory" : "sign-in provider") + ". Tell us which of its groups make someone an administrator, a site administrator or an owner (read-only)."
      : "You're using built-in accounts only: you'll add people inside the workspace after setup. You can connect a directory or single sign-on any time."),
    h("div", { class: "panel grid2" },
      field("Administrator groups", list(r, "admin_groups", "e.g. IT Admins"), "Full access to everything."),
      field("Site administrator groups", list(r, "siteadmin_groups", "e.g. Branch IT"), "Day-to-day IT: people, devices, assets."),
      field("Owner groups (read-only)", list(r, "viewer_groups", "e.g. Directors"), "See everything, change nothing."),
      field("Staff groups", list(r, "staff_groups", "e.g. All Staff"), "Everyone else who may use the workspace. Leave empty to allow everyone the directory or sign-in provider lets in.")),
    h("h2", {}, "Divisions ", h("span", { class: "faint" }, "optional")),
    h("p", { class: "muted" }, "If your organisation has separate companies or business units, each can have its own look, home page and access rules."),
    rowsEl,
    h("button", { class: "btn sm", type: "button", style: "margin-top:10px", onclick: () => { st.divisions.push({ key: "", label: "", groups: [] }); paintDivs(); } }, "+ Add a division"),
    navBar("Review"));
}

// ------------------------------------------------------------------ 7. review
function review() {
  const box = h("div", {}, h("p", { class: "muted" }, "Checking…"));
  const on = S.catalog.modules.filter(m => S.cfg.modules[m.id].enabled);
  const next = navBar("Install now", () => go(1));
  const btn = next.lastChild;
  btn.disabled = true;
  api("/api/validate", payload()).then(r => {
    box.replaceChildren(r.errors.length
      ? h("div", { class: "panel" }, h("h3", { class: "err" }, "Please fix these first"), h("ul", {}, r.errors.map(e => h("li", { class: "err" }, e))))
      : h("p", { class: "res ok" }, "✓ Everything needed is filled in."));
    btn.disabled = !!r.errors.length;
  }).catch(x => box.replaceChildren(h("p", { class: "err" }, x.message)));
  return h("div", {},
    h("p", { class: "eyebrow" }, "Step 7 of 8"), h("h1", {}, "Ready to install"),
    h("div", { class: "panel" },
      h("div", { class: "facts" }, fact("Organisation", S.cfg.org.name), fact("Web address", S.cfg.hostname || "this server's address"),
        fact("Administrator", S.cfg.admin.username || "unchanged"), fact("Apps switched on", String(on.length))),
      h("h3", { style: "margin-top:18px" }, "What will be connected"),
      h("div", { class: "found" }, on.map(m => {
        const p = m.providers.find(x => x.id === S.cfg.modules[m.id].provider);
        return h("div", { class: "it" }, h("b", {}, m.name), h("span", {}, p ? p.name : ""),
          S.tests[m.id] === true ? h("div", { class: "faint", style: "color:var(--ok)" }, "✓ tested") : S.tests[m.id] === false ? h("div", { class: "faint", style: "color:var(--warn)" }, "test failed — you can fix it later") : null);
      }))),
    h("div", { style: "margin-top:14px" }, box), next);
}
function payload() {
  const mods = {};
  for (const [id, m] of Object.entries(S.cfg.modules)) {
    const mod = S.catalog.modules.find(x => x.id === id);
    const prov = mod.providers.find(p => p.id === m.provider);
    const keys = new Set((prov ? prov.settings : []).map(f => f.key));
    mods[id] = { enabled: m.enabled, provider: m.provider, values: Object.fromEntries(Object.entries(m.values).filter(([k]) => keys.has(k))) };
  }
  const st = S.cfg.structure;
  st.divisions = st.divisions.filter(d => d.key && d.label);
  return { ...S.cfg, modules: mods };
}

// ------------------------------------------------------------------ 8. install
function install() {
  const log = h("pre", { class: "log", "aria-live": "polite" });
  const head = h("div", {}, h("p", { class: "eyebrow" }, "Step 8 of 8"), h("h1", {}, "Installing…"), h("p", { class: "lead" }, "Keep this page open. It usually takes one to three minutes."));
  const wrap = h("div", {}, head, log);
  (async () => {
    try {
      const r = await api("/api/apply", payload());
      if (r._status === 400) throw new Error((r.errors || [r.error]).join("\n"));
      for (;;) {
        await new Promise(res => setTimeout(res, 1000));
        let j; try { j = await api("/api/apply"); } catch { continue; }
        log.replaceChildren(...j.log.map(l => h("div", { class: l.startsWith("▶") ? "h" : l.startsWith("✔") ? "ok" : "" }, l)));
        log.scrollTop = log.scrollHeight;
        if (j.state === "error") throw new Error(j.error);
        if (j.state === "done") { done(wrap, j.urls); break; }
      }
    } catch (x) {
      head.replaceChildren(h("p", { class: "eyebrow" }, "Step 8 of 8"), h("h1", {}, "Something needs attention"),
        h("p", { class: "err", style: "white-space:pre-wrap" }, x.message),
        h("button", { class: "btn", type: "button", onclick: () => { S.step = 6; render(); } }, "← Back to review"));
    }
  })();
  return wrap;
}
function done(wrap, urls) {
  wrap.replaceChildren(h("div", { class: "done-hero panel" },
    h("img", { src: "/ui/mark.svg", alt: "" }),
    h("h1", {}, "Your workspace is ready"),
    h("p", { class: "lead", style: "margin:8px auto 18px" }, "Sign in with the administrator account you just created."),
    h("div", { class: "row", style: "justify-content:center" }, urls.slice(0, 3).map((u, i) => h("a", { class: "btn" + (i ? "" : " primary"), href: u }, "Open ", u.replace(/^https:\/\//, "").replace(/\/$/, ""), " →"))),
    h("p", { class: "faint", style: "margin-top:22px" }, "This setup page closes itself in a minute. To change anything later, run ", h("code", {}, "nexus-setup"), " on the server."),
    h("p", { class: "faint" }, "NEXUS-GRID WORKSPACE · Property of NEXUS-GRIDS · Author: Ritesh Vyas")));
}

boot().catch(x => { $("#stage").replaceChildren(h("div", { class: "panel" }, h("h1", {}, "Setup can't start"), h("p", { class: "err" }, x.message))); });

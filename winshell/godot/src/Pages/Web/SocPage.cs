// Security centre (web: pages/Soc.tsx): overview of attacks, blocks, sign-ins, devices, certs, NAS antivirus, posture, lockouts, and audit chain.
using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Shell;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Pages;

[Route("/soc")]
public partial class SocPage : Live
{
    protected override string Title => "Security centre";
    protected override string HeadIcon => "lucide:shield-check";
    protected override double Every => _tab == "overview" ? 120 : 0;

    string _tab = "overview";
    bool _forbidden, _socBusy, _auditBusy;
    string _socErr = "", _auditErr = "";

    public override void Build()
    {
        _tab = Q("tab") == "audit" ? "audit" : "overview";
        base.Build();
    }

    protected override Task Load() => LoadTab(_tab, quiet: _tab == "overview" && D.ContainsKey("soc") && D["soc"] != null);

    async Task LoadTab(string tab, bool quiet = false)
    {
        if (tab == "overview")
        {
            if (!quiet) { _socBusy = true; if (Loaded) Redraw(); }
            var (d, err, st) = await Api.Call("GET", "/api/soc");
            if (err == "") { D["soc"] = d; _forbidden = false; _socErr = ""; }
            else if (st == 403) { _forbidden = true; _socErr = ""; }
            else _socErr = err;
            _socBusy = false;
        }
        else
        {
            _auditBusy = true; _auditErr = ""; if (Loaded) Redraw();
            var (d, err, st) = await Api.Call("GET", "/api/audit-chain");
            if (err == "") { D["audit"] = d; _forbidden = false; }
            else if (st == 403) _forbidden = true;
            else _auditErr = err;
            _auditBusy = false;
        }
        if (Loaded) Redraw();
    }

    void SwitchTab(string next)
    {
        _tab = next;
        Redraw();
        if (next == "audit") _ = LoadTab("audit", quiet: false);
        else _ = LoadTab("overview", quiet: D.ContainsKey("soc") && D["soc"] != null);
    }

    static string FmtNum(double? v) => v is double d && double.IsFinite(d) ? d.ToString("N0", CultureInfo.InvariantCulture) : "—";
    static string FmtNum(JsonNode? n, string key) => n?[key] is JsonValue ? FmtNum(n.Dbl(key)) : "—";

    static string FmtTime(JsonNode? v)
    {
        if (v == null) return "—";
        if (v is JsonValue jv)
        {
            if (jv.TryGetValue<double>(out var num))
            {
                if (!double.IsFinite(num)) return "—";
                var ms = num < 1e12 ? (long)(num * 1000) : (long)num;
                var dt = DateTimeOffset.FromUnixTimeMilliseconds(ms).ToLocalTime();
                return dt.ToString(dt.Year == DateTime.Now.Year ? "MMM d, HH:mm" : "MMM d, yyyy, HH:mm", CultureInfo.InvariantCulture);
            }
            if (jv.TryGetValue<string>(out var s))
            {
                if (string.IsNullOrEmpty(s)) return "—";
                return Fmt.When(s) is { Length: > 0 } w ? w : s;
            }
        }
        var raw = v.ToString();
        return string.IsNullOrEmpty(raw) ? "—" : Fmt.When(raw);
    }

    static string SigDate(JsonNode? v)
    {
        if (v is JsonValue jv && jv.TryGetValue<double>(out var sec) && sec > 0)
            return DateTimeOffset.FromUnixTimeSeconds((long)sec).ToLocalTime().ToString("MMM d", CultureInfo.InvariantCulture);
        return "—";
    }

    static void SocStats(U p, params (string label, string value, string tone)[] items)
    {
        var g = new AutoGrid(items.Length >= 4 ? 120 : 132, 8);
        foreach (var (label, value, tone) in items)
        {
            var tc = U.Tone(tone);
            var bg = tc is Color c ? Tokens.Mix(P.Card, c, 0.08f) : P.Bg2;
            var bd = tc is Color b ? Tokens.With(b, 0.45f) : P.Line;
            var v = K.V(2);
            v.AddChild(K.Text(value, 22, tc ?? P.Text, 750).Ellipsis());
            v.AddChild(K.Text(label, 12, P.Muted).Ellipsis());
            g.AddChild(K.Panel(K.Box(bg, 12, bd, 1, 12, 10), v));
        }
        p.Add(g);
    }

    static void SubH(U p, string text) => p.Add(K.Pad(0, 4, 0, 2, K.Text(text.ToUpperInvariant(), 11.5f, P.Muted, 700)));

    static string ShortSeal(string seal) => string.IsNullOrEmpty(seal) ? "—" : seal.Length <= 18 ? seal : $"{seal[..10]}…{seal[^8..]}";

    static string ReasonAnchor(string reason)
    {
        var r = reason.ToLowerInvariant();
        if (Regex.IsMatch(r, "attack|rule|source|firewall|ids|ips")) return "attacks";
        if (Regex.IsMatch(r, "block|crowdsec|ban")) return "blocked";
        if (Regex.IsMatch(r, "sign-?in|login|password|fail")) return "signins";
        if (Regex.IsMatch(r, "device|lan|mac|network|unrecorded|unknown")) return "devices";
        if (Regex.IsMatch(r, "program|software|vulnerab|patch|mdm")) return "software";
        if (Regex.IsMatch(r, "cert|tls|ssl|expir")) return "certs";
        if (Regex.IsMatch(r, "virus|antivirus|nas|truenas|malware|clam")) return "virus";
        if (Regex.IsMatch(r, "harden|posture|check|score")) return "posture";
        if (Regex.IsMatch(r, "lockout|locked")) return "lockouts";
        return "overview";
    }

    static (string title, string icon, string tone) VerdictMeta(string state) => state switch
    {
        "act" => ("Act now", "lucide:triangle-alert", "crit"),
        "look" => ("Worth a look", "lucide:triangle-alert", "warn"),
        _ => ("Nothing needs you now", "lucide:shield-check", "ok"),
    };

    static (string label, string tone) SevMeta(int sev) => sev switch
    {
        1 => ("Serious", "crit"),
        2 => ("Noticed", "warn"),
        _ => ("Routine", ""),
    };

    void JumpTo(Dictionary<string, Control> anchors, string key)
    {
        if (!anchors.TryGetValue(key, out var target) || !IsInstanceValid(target)) return;
        Node? n = this;
        while (n != null)
        {
            if (n is ScrollContainer sc) { sc.EnsureControlVisible(target); return; }
            n = n.GetParent();
        }
    }

    protected override void View(U u)
    {
        if (_forbidden)
        {
            u.Header("Security centre", "", "lucide:shield-check");
            var ev = K.V(0);
            new U(ev, this).Empty("This page is for administrators.", "", "lucide:lock");
            u.Add(K.Panel(Parts.GlassBox(12), ev));
            return;
        }

        u.Header("Security centre", "Attacks, sign-ins, devices, certificates and audit record.", "lucide:shield-check",
            U.Btn(_tab == "audit" ? "Check again" : "Refresh", () => _ = LoadTab(_tab, quiet: false), "lucide:refresh-cw"));

        u.Tabs(_tab, SwitchTab,
            ("overview", "Overview", "lucide:shield"),
            ("audit", "Audit record", "lucide:link"));

        if (_tab == "audit") { ViewAudit(u); return; }
        ViewOverview(u);
    }

    void ViewOverview(U u)
    {
        var data = D.GetValueOrDefault("soc");
        if (_socBusy && data == null) { u.Add(new SkeletonView()); return; }
        if (_socErr != "" && data == null)
        {
            var ev = K.V(0);
            new U(ev, this).Empty("Could not load security centre", _socErr, "lucide:triangle-alert",
                U.Primary("Try again", () => _ = LoadTab("overview", quiet: false)));
            u.Add(K.Panel(Parts.GlassBox(12), ev));
            return;
        }
        if (data == null) return;

        var anchors = new Dictionary<string, Control>();
        Control Track(string key, Control c) { anchors[key] = c; return c; }

        var missing = data.List("missing").Select(x => x?.ToString() ?? "").Where(s => s != "").ToList();
        if (missing.Count > 0)
            u.Note("No answer from: " + string.Join(", ", missing), "warn");

        var vState = data?["verdict"].Txt("state", "calm") ?? "calm";
        var (vTitle, vIcon, vTone) = VerdictMeta(vState);
        var reasons = data?["verdict"].List("reasons").Select(x => x?.ToString() ?? "").Where(s => s != "").ToList() ?? new();

        u.Add(Track("overview", u.Card(c =>
        {
            var top = K.H(10);
            top.AddChild(Icons.Rect(vIcon, 22, U.Tone(vTone) ?? P.Ok));
            top.AddChild(U.T(vTitle, 17, 700).Grow());
            top.AddChild(U.M("Updated " + FmtTime(data?["at"]), 12));
            c.Add(top);
            if (reasons.Count > 0)
            {
                var rl = K.V(4);
                foreach (var reason in reasons)
                {
                    var key = ReasonAnchor(reason);
                    rl.AddChild(U.Small(reason, () => JumpTo(anchors, key), "lucide:arrow-right"));
                }
                c.Add(rl);
            }
        }, null, vTone)));

        // 1. Attacks and suspicious traffic
        var attacks = data?["attacks"];
        var attacksPanel = u.PanelOf("Attacks and suspicious traffic", "", p =>
        {
            if (attacks == null) { p.Faint("No answer"); return; }
            var total = attacks.Dbl("total");
            var serious = attacks.Dbl("serious");
            var noticed = attacks.Dbl("noticed");
            var routine = Math.Max(0, total - serious - noticed);
            SocStats(p,
                ("Serious", FmtNum(serious), serious > 0 ? "crit" : ""),
                ("Noticed", FmtNum(noticed), noticed > 0 ? "warn" : ""),
                ("Routine", FmtNum(routine), ""));
            p.Faint("An attempt is not a break-in.");
            p.Cols(new[] { 1f, 1f },
                left =>
                {
                    SubH(left, "Rules triggered");
                    var rules = attacks.Rows("rules").Take(8).ToList();
                    if (rules.Count == 0) left.Faint("None recorded.");
                    else left.Items(rules, (i, r) =>
                    {
                        var (sl, st) = SevMeta(r.Num("severity"));
                        var sub = (r.Txt("kind") is { Length: > 0 } k ? k : "—") + (r.IsOn("stopped") ? " · Stopped" : "");
                        i.Item(r.Txt("name"), sub, null, null, U.Badge(sl, st), U.M(FmtNum(r, "count"), 12.5f));
                    });
                },
                right =>
                {
                    SubH(right, "Most active addresses");
                    right.Faint("Private addresses (10.x, 172.16–31.x, 192.168.x) are inside the company. The firewall's own address means the traffic came from the internet.");
                    var sources = attacks.Rows("sources").Take(8).ToList();
                    if (sources.Count == 0) right.Faint("None recorded.");
                    else right.Items(sources, (i, s) =>
                        i.Item(s.Txt("ip"), "", null, null, U.M(FmtNum(s, "count"), 12.5f)));
                });
        }, attacks != null
            ? U.Badge(attacks.Num("stopped") > 0 ? $"{FmtNum(attacks, "stopped")} blocked by the sensor" : "Watching only", attacks.Num("stopped") > 0 ? "ok" : "")
            : null);
        u.Add(Track("attacks", attacksPanel));

        // 2. Blocked addresses & 5. Weak programs
        var blocked = data?["blocked"];
        var software = data?["software"];
        u.Cols(new[] { 1f, 1f },
            left =>
            {
                var bp = left.PanelOf("Blocked addresses", "", p =>
                {
                    if (blocked == null) { p.Faint("No answer"); return; }
                    SocStats(p,
                        ("Addresses blocked", FmtNum(blocked, "addresses"), ""),
                        ("Alerts (24 h)", FmtNum(blocked, "alerts_24h"), ""));
                });
                left.Add(Track("blocked", bp));
            },
            right =>
            {
                var sp = right.PanelOf("Weak programs", "", p =>
                {
                    if (software == null) { p.Faint("No answer"); return; }
                    var vuln = software.Dbl("vulnerable");
                    SocStats(p,
                        ($"Vulnerable on {FmtNum(software, "computers")} computers", FmtNum(vuln), vuln > 0 ? "warn" : "ok"),
                        ("Total issues", FmtNum(software, "issues"), ""));
                    p.Add(U.Small("Open device management", () => Go?.Invoke("/consoles/mdm"), "lucide:arrow-right"));
                });
                right.Add(Track("software", sp));
            });

        // 3. Sign-ins
        var signins = data?["signins"];
        var signinsPanel = u.PanelOf("Sign-ins", "", p =>
        {
            if (signins == null) { p.Faint("No answer"); return; }
            var failed = signins.Dbl("failed_24h");
            SocStats(p,
                ("Good (24 h)", FmtNum(signins, "good_24h"), "ok"),
                ("Failed (24 h)", FmtNum(failed), failed > 0 ? "warn" : ""));
            p.Cols(new[] { 1f, 1f },
                left =>
                {
                    SubH(left, "Recent");
                    var recent = signins.Rows("recent").Take(8).ToList();
                    if (recent.Count == 0) left.Faint("No recent sign-ins.");
                    else left.Items(recent, (i, item) =>
                    {
                        var from = item.Txt("from");
                        var sub = (item.Txt("what") is { Length: > 0 } w ? w : "—") + (from != "" ? $" · {from}" : "");
                        i.Item(item.Txt("who") is { Length: > 0 } who ? who : "—", sub, null, null, U.M(FmtTime(item?["at"]), 12));
                    });
                },
                right =>
                {
                    SubH(right, "Repeated failures");
                    var rep = signins.Rows("repeated").Take(8).ToList();
                    if (rep.Count == 0) right.Faint("None.");
                    else right.Items(rep, (i, r) =>
                        i.Item(r.Txt("who") is { Length: > 0 } who ? who : "—", "", null, null, U.Badge(FmtNum(r, "count"), "warn")));
                });
        });
        u.Add(Track("signins", signinsPanel));

        // 4. Devices on the network
        var devices = data?["devices"];
        var devPanel = u.PanelOf("Devices on the network", "", p =>
        {
            if (devices == null) { p.Faint("No answer"); return; }
            SocStats(p,
                ("Online", FmtNum(devices, "online"), "ok"),
                ("Known", FmtNum(devices, "known"), ""),
                ("Unknown online", FmtNum(devices, "unknown_online"), devices.Dbl("unknown_online") > 0 ? "warn" : ""),
                ("Unrecorded", FmtNum(devices, "unrecorded"), devices.Dbl("unrecorded") > 0 ? "warn" : ""));
            SubH(p, "Newest devices");
            var newest = devices.Rows("newest").OrderByDescending(x => x.IsOn("online")).Take(8).ToList();
            if (newest.Count == 0) p.Faint("No new devices recorded.");
            else p.Items(newest, (i, d) =>
            {
                var name = d.Txt("name") is { Length: > 0 } n ? n : d.Txt("ip") is { Length: > 0 } ip ? ip : d.Txt("mac") is { Length: > 0 } m ? m : "—";
                var vendor = d.Txt("vendor");
                var sub = $"{(d.Txt("ip") is { Length: > 0 } ip2 ? ip2 : "—")} · {(d.Txt("mac") is { Length: > 0 } m2 ? m2 : "—")}" + (vendor != "" ? $" · {vendor}" : "");
                var online = d.IsOn("online");
                i.Item(name, sub, null, null, U.Badge(online ? "Online" : "Offline", online ? "ok" : ""), U.M(FmtTime(d?["first"]), 12));
            });
            p.Add(U.Small("Open network watch", () => Go?.Invoke("/consoles/lanwatch"), "lucide:arrow-right"));
        });
        u.Add(Track("devices", devPanel));

        // 6. Certificates & 7. NAS antivirus
        var certs = data?["certs"];
        var virus = data?["virus"];
        u.Cols(new[] { 1f, 1f },
            left =>
            {
                var cp = left.PanelOf("Certificates", "", p =>
                {
                    if (certs == null) { p.Faint("No answer"); return; }
                    SocStats(p,
                        ("Total", FmtNum(certs, "total"), ""),
                        ("Expiring soon", FmtNum(certs, "soon"), certs.Dbl("soon") > 0 ? "warn" : "ok"));
                    var items = certs.Rows("items").OrderBy(x => x.Dbl("days")).Take(6).ToList();
                    if (items.Count > 0) p.Items(items, (i, cert) =>
                    {
                        var days = cert.Dbl("days");
                        var tone = days <= 7 ? "crit" : days <= 30 ? "warn" : "ok";
                        i.Item(cert.Txt("name"), cert.IsOn("auto") ? "Auto-renews" : "Manual renewal", null, null, U.Badge($"{FmtNum(days)} d", tone));
                    });
                    p.Add(U.Small("Open certificates", () => Go?.Invoke("/consoles/certs"), "lucide:arrow-right"));
                });
                left.Add(Track("certs", cp));
            },
            right =>
            {
                var vp = right.PanelOf("NAS antivirus", "", p =>
                {
                    if (virus == null) { p.Faint("No answer"); return; }
                    SocStats(p,
                        ("Found (30 d)", FmtNum(virus, "found_30d"), virus.Dbl("found_30d") > 0 ? "crit" : "ok"),
                        ("Suspicious (30 d)", FmtNum(virus, "suspicious_30d"), virus.Dbl("suspicious_30d") > 0 ? "warn" : ""),
                        ("Virus list from", SigDate(virus?["signatures"]), ""));
                    p.Faint("Last scan: " + FmtTime(virus?["last"]));
                    var items = virus.List("items").Select(x => x?.ToString() ?? "").Where(s => s != "").Take(5).ToList();
                    if (items.Count > 0)
                    {
                        var lv = K.V(4);
                        foreach (var it in items) lv.AddChild(U.Wrap(it, 13, P.Text));
                        p.Add(lv);
                    }
                    p.Add(U.Small("Open NAS console", () => Go?.Invoke("/consoles/truenas"), "lucide:arrow-right"));
                }, virus != null ? U.Badge(virus.IsOn("running") ? "Running" : "Stopped", virus.IsOn("running") ? "ok" : "crit") : null);
                right.Add(Track("virus", vp));
            });

        // 8. Hardening checks & 9. Lockouts
        var posture = data?["posture"];
        var lockouts = data?["lockouts"];
        u.Cols(new[] { 1f, 1f },
            left =>
            {
                var pp = left.PanelOf("Hardening checks", "", p =>
                {
                    if (posture == null) { p.Faint("No answer"); return; }
                    var score = Math.Clamp(Math.Round(posture.Dbl("score")), 0, 100);
                    var tone = score >= 80 ? "ok" : score >= 60 ? "warn" : "crit";
                    var row = K.H(14);
                    row.AddChild(U.Ring(score, "%", tone, 84));
                    var meta = K.V(4);
                    meta.SizeFlagsVertical = SizeFlags.ShrinkCenter;
                    meta.AddChild(U.T($"{FmtNum(posture, "pass")} passed · {FmtNum(posture, "fail")} failed", 13.5f, 600));
                    meta.AddChild(U.M($"{FmtNum(posture, "accepted")} accepted · {FmtNum(posture, "total")} total", 12.5f));
                    row.AddChild(meta);
                    p.Add(row);
                    var failed = posture.Rows("failed").Take(5).ToList();
                    if (failed.Count > 0) p.Items(failed, (i, f) => i.Item(f.Txt("title"), f.Txt("why")));
                    p.Add(U.Small("Open hardening checks", () => Go?.Invoke("/consoles/posture"), "lucide:arrow-right"));
                });
                left.Add(Track("posture", pp));
            },
            right =>
            {
                var lp = right.PanelOf("Lockouts", "", p =>
                {
                    if (lockouts == null) { p.Faint("No answer"); return; }
                    var active = lockouts.Dbl("active");
                    SocStats(p, ("Active lockouts", FmtNum(active), active > 0 ? "crit" : "ok"));
                    var names = lockouts.List("names").Select(x => x?.ToString() ?? "").Where(s => s != "").ToList();
                    if (names.Count > 0)
                    {
                        var nv = K.V(4);
                        foreach (var nm in names) nv.AddChild(U.Wrap(nm, 13.5f, P.Text, 600));
                        p.Add(nv);
                    }
                    if (Api.User.IsOn("superadmin"))
                        p.Add(U.Small("Open lockouts", () => Go?.Invoke("/lockout"), "lucide:arrow-right"));
                });
                right.Add(Track("lockouts", lp));
            });
    }

    void ViewAudit(U u)
    {
        u.Faint("Every entry is sealed to the one before it, so nobody can change or delete one without it showing. A second copy is kept on the log server.");

        var audit = D.GetValueOrDefault("audit");
        if (_auditBusy && audit == null) { u.Add(new SkeletonView()); return; }
        if (_auditErr != "" && audit == null)
        {
            var ev = K.V(0);
            new U(ev, this).Empty("Could not check the audit chain", _auditErr, "lucide:triangle-alert",
                U.Primary("Check again", () => _ = LoadTab("audit", quiet: false)));
            u.Add(K.Panel(Parts.GlassBox(12), ev));
            return;
        }
        if (audit == null) return;

        var ok = audit.IsOn("ok");
        u.Add(u.Card(c =>
        {
            var r = K.H(10);
            r.AddChild(Icons.Rect(ok ? "lucide:circle-check" : "lucide:triangle-alert", 22, ok ? P.Ok : P.Crit));
            r.AddChild(U.T(ok ? "Untouched" : "Changed", 17, 700).Grow());
            r.AddChild(U.Primary(_auditBusy ? "Checking…" : "Check again", () => _ = LoadTab("audit", quiet: false), "lucide:refresh-cw", !_auditBusy));
            c.Add(r);
        }, null, ok ? "ok" : "crit"));

        var head = audit.Txt("head");
        u.Cols(new[] { 1f, 1f, 1f },
            c1 => c1.Panel("", "", p =>
            {
                SocStats(p,
                    ("Sealed entries", FmtNum(audit, "sealed"), "ok"),
                    ("Waiting", FmtNum(audit, "waiting"), ""));
                p.Faint("New entries are sealed within two minutes.");
            }),
            c2 => c2.Panel("Latest seal", "", p =>
            {
                p.Mono(ShortSeal(head));
                if (head != "") p.Add(U.Small("Copy", () => Copy(head, "Seal copied."), "lucide:copy"));
            }),
            c3 => c3.Panel("Log server copy", "", p =>
            {
                p.Text("Last copy: " + FmtTime(audit?["copy"]?["at"]), 13.5f, 600);
                if (audit?["copy_matches"] is JsonValue jv && jv.TryGetValue<bool>(out var match))
                    p.Add(U.Badge(match ? "Matches" : "Does not match", match ? "ok" : "crit"));
            }));

        var breaks = audit.Rows("breaks");
        if (!ok && breaks.Count > 0)
        {
            u.Panel("Breaks found", $"{breaks.Count}", p => p.Items(breaks, (i, b) =>
            {
                var what = b.Txt("what") is { Length: > 0 } w ? w : b.Txt("id");
                i.Item($"#{b.Num("seq")} · {what}", b.Txt("why"), null, null, U.M(FmtTime(b?["at"]), 12));
            }));
        }
    }
}

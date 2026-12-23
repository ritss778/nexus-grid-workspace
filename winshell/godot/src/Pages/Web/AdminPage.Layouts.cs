// AdminPage: Department designs (/manage/layouts) and Sessions & audit (/manage/system).
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Shell;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Pages;

public partial class AdminPage
{
    static readonly (string key, string label)[] AllPanels =
    {
        ("for-you", "For you"),
        ("tasks", "My tasks"),
        ("cctv", "CCTV motion"),
        ("health", "Estate health"),
        ("guests", "Busiest guests"),
        ("traffic", "Internet traffic"),
        ("speedtest", "Speed test"),
        ("kpis", "Key numbers"),
    };

    static readonly (string a, string b)[] ColourPairs =
    {
        ("#64d2ff", "#5e5ce6"),
        ("#30d158", "#00a86b"),
        ("#ff9f0a", "#ff6a3d"),
        ("#bf5af2", "#5e5ce6"),
        ("#ff6ad5", "#bf5af2"),
        ("#ff6961", "#ff9f0a"),
        ("#ffd60a", "#30d158"),
        ("#5ef0e0", "#0a84ff"),
    };

    // Layouts state
    List<JsonNode> _layoutRows = new();
    string _layKind = "department", _layScope = "management";
    JsonObject _layDraft = new();
    string _layLoadedKey = "\0";
    bool _layLoaded, _layBusy;

    // System state
    List<JsonNode> _sessions = new();
    List<JsonNode> _audit = new();
    bool _pwLogin, _sysLoaded;
    string _sysBusyId = "";

    async Task LoadLayouts()
    {
        var (d, err, _) = await Api.Call("GET", "/api/admin/layouts");
        if (err != "") Overlay.I.Toast(err, true);
        else _layoutRows = d is JsonArray a ? a.Where(x => x != null).Select(x => x!).ToList() : new();
        _layLoaded = true;
        _layLoadedKey = "\0";
        SyncLayoutDraft();
    }

    JsonNode? CurrentLayoutRow() => _layoutRows.FirstOrDefault(r => r.Txt("scope_kind") == _layKind && r.Txt("scope") == _layScope);

    void SyncLayoutDraft()
    {
        var cur = CurrentLayoutRow();
        var key = $"{_layKind}\n{_layScope}\n{cur.Txt("updated_at")}";
        if (_layLoadedKey == key) return;
        _layLoadedKey = key;
        _layDraft = cur?["data"]?.DeepClone() as JsonObject ?? new JsonObject();
    }

    async Task LoadSystem()
    {
        var t1 = Api.Call("GET", "/api/admin/sessions");
        var t2 = Api.Call("GET", "/api/admin/audit");
        var t3 = Api.Call("GET", "/api/admin/switches");
        await Task.WhenAll(t1, t2, t3);
        var (s, sErr, _) = t1.Result;
        if (sErr != "") Overlay.I.Toast(sErr, true);
        else _sessions = s is JsonArray sa ? sa.Where(x => x != null).Select(x => x!).ToList() : new();
        var (a, aErr, _) = t2.Result;
        if (aErr == "" && a is JsonArray aa) _audit = aa.Where(x => x != null).Select(x => x!).ToList();
        var (sw, swErr, _) = t3.Result;
        if (swErr == "") _pwLogin = sw.IsOn("pwlogin");
        _sysLoaded = true;
    }

    // ---------------------------------------------------------------- Department designs
    void ViewLayouts(U u)
    {
        var cat = D["cat"];
        bool canEdit = Api.Can("feature:layout_edit", "full") || Api.User.IsOn("manager");
        u.Header("Department designs",
            "What each department, division, role, group or person sees: tabs and card groups, Home panels and the look. The most specific design wins, field by field (person → group → department → division → role → everyone). IT staff roles keep the master dashboard over their division. Fields left on “inherit” come from the next level. Permissions still apply on top.",
            "lucide:settings");

        if (cat == null) { u.Faint("Loading catalog…"); return; }
        if (!_layLoaded) { _ = LoadLayouts().ContinueWith(_ => Redraw()); }
        SyncLayoutDraft();

        var cur = CurrentLayoutRow();
        var opts = _layKind switch
        {
            "department" => cat.Rows("departments").Select(d => (d.Txt("key"), $"{d.Txt("name")} ({d.Num("members")})")).ToList(),
            "division" => cat.Rows("divisions").Select(d => (d.Txt("key"), d.Txt("name"))).ToList(),
            "role" => (cat["roles"] as JsonObject ?? new()).Select(kv => (kv.Key, kv.Value?.ToString() ?? kv.Key)).ToList(),
            "group" => cat.List("groups").Select(x => x?.ToString() ?? "").Where(x => x != "").Select(g => (g.ToLowerInvariant(), g)).ToList(),
            _ => new List<(string id, string label)>(),
        };

        u.Panel("", "", p =>
        {
            var rowControls = new List<Control?>
            {
                U.Select(_layKind, new[]
                {
                    ("department", "department"), ("division", "division"), ("role", "role"),
                    ("group", "group"), ("user", "user"), ("default", "everyone (default)"),
                }, k => { _layKind = k; _layScope = ""; SyncLayoutDraft(); Redraw(); }, 180),
            };
            if (_layKind != "default")
            {
                if (opts.Count > 0)
                {
                    var whoOpts = new List<(string id, string label)> { ("", "— pick —") };
                    whoOpts.AddRange(opts);
                    rowControls.Add(U.Select(_layScope, whoOpts, s => { _layScope = s; SyncLayoutDraft(); Redraw(); }, 240));
                }
                else
                {
                    rowControls.Add(p.Search("lay-scope", "user name", _layScope, s => { _layScope = s.ToLowerInvariant(); SyncLayoutDraft(); Redraw(); }, 220));
                }
            }
            p.Row(rowControls.ToArray());

            p.Bar(
                U.M(cur != null ? $"Saved by {cur.Txt("updated_by")} · {Fmt.When(cur.Txt("updated_at"))}" : "No design yet — everything inherits.", 12),
                canEdit && cur != null && _layKind != "default" ? U.Btn("Remove design", () => Ask("Remove design",
                    $"Remove custom design for {_layKind} “{_layScope}”? It will inherit again.", "Remove", async () =>
                    {
                        _layBusy = true;
                        await Do($"/api/admin/layouts/{_layKind}/{Uri.EscapeDataString(_layScope)}", null, "Removed — inherits again", "DELETE", false);
                        _layBusy = false;
                        await LoadLayouts();
                        Redraw();
                    }), "lucide:trash", "danger", !_layBusy) : null,
                canEdit ? U.Primary(_layBusy ? "Saving…" : "Save design", () => _ = SaveLayout(), "lucide:check", !_layBusy && (_layKind == "default" || _layScope != "")) : U.Badge("Read-only", "accent")
            );

            if (_layoutRows.Count > 0)
            {
                p.Row(new Control?[] { U.M("Existing designs:", 12) }.Concat(_layoutRows.Select(r =>
                {
                    var rk = r.Txt("scope_kind");
                    var rs = r.Txt("scope");
                    var lbl = rs != "" ? $"{rk}: {rs}" : rk;
                    return (Control?)U.Small(lbl, () => { _layKind = rk; _layScope = rs; SyncLayoutDraft(); Redraw(); });
                })).ToArray());
            }
        });

        if (_layKind != "default" && _layScope == "") return;

        var templates = _layoutRows.Where(r => (r["data"]?["tabs"] as JsonArray)?.Count > 0).ToList();
        var allTabsMap = new Dictionary<string, JsonObject>();
        foreach (var r in templates)
            foreach (var t in r["data"].Rows("tabs").OfType<JsonObject>())
                if (t.Txt("key") is { Length: > 0 } tk && !allTabsMap.ContainsKey(tk))
                    allTabsMap[tk] = t;
        var allTabs = allTabsMap.Values.ToList();

        u.Cols(new[] { 1f, 1.1f }, left => left.Panel("Look & Home", "", p =>
        {
            var themeObj = _layDraft["theme"] as JsonObject;
            p.Setting("lucide:palette", "Set a look here", "", U.Switch(themeObj != null, on =>
            {
                if (!canEdit) return;
                if (on) _layDraft["theme"] = new JsonObject { ["style"] = "android" };
                else _layDraft.Remove("theme");
                Redraw();
            }));

            if (themeObj != null)
            {
                var style = themeObj.Txt("style", "android");
                p.Row(U.Seg(style, s => { if (canEdit) { themeObj["style"] = s; Redraw(); } }, ("ios", "iOS · Liquid Glass"), ("android", "Android 17 · Material 3 Expressive")));

                var curAccent = themeObj.Txt("accent", "#64d2ff");
                var swatchChips = ColourPairs.Select(pair =>
                {
                    bool on = string.Equals(curAccent, pair.a, StringComparison.OrdinalIgnoreCase);
                    return (Control?)U.Btn(on ? "✓" : pair.a, () =>
                    {
                        if (!canEdit) return;
                        themeObj["accent"] = pair.a;
                        themeObj["accent2"] = pair.b;
                        Redraw();
                    }, "", on ? "sm primary" : "sm");
                }).ToArray();
                p.Row(swatchChips);

                if (canEdit)
                {
                    var tmp = new JsonObject
                    {
                        ["accent"] = themeObj.Txt("accent", "#64d2ff"),
                        ["accent2"] = themeObj.Txt("accent2", "#5e5ce6"),
                        ["wallpaper"] = themeObj.Txt("wallpaper"),
                        ["lock"] = themeObj.IsOn("lock"),
                    };
                    p.Fields(tmp,
                        F.Row(F.Colour("accent", "Own colour", tmp.Txt("accent")), F.Colour("accent2", "Second colour", tmp.Txt("accent2"))),
                        F.Text("wallpaper", "Wallpaper (living, or url:https://… picture)", tmp.Txt("wallpaper"), "living"),
                        F.Check("lock", $"Lock it — people in this {_layKind} cannot change their theme", tmp.IsOn("lock")));
                    p.Add(U.Small("Apply look values", () =>
                    {
                        themeObj["accent"] = tmp.Txt("accent");
                        themeObj["accent2"] = tmp.Txt("accent2");
                        var wp = tmp.Txt("wallpaper").Trim();
                        if (wp == "") themeObj.Remove("wallpaper"); else themeObj["wallpaper"] = wp;
                        themeObj["lock"] = tmp.IsOn("lock");
                        Redraw();
                    }, "lucide:check"));
                }
            }
            else p.Faint("Inherits the look.");

            p.Line2();
            var panelsArr = _layDraft["home_panels"] as JsonArray;
            p.Setting("lucide:layout-grid", "Set Home panels here", "", U.Switch(panelsArr != null, on =>
            {
                if (!canEdit) return;
                if (on) _layDraft["home_panels"] = new JsonArray("for-you", "tasks");
                else _layDraft.Remove("home_panels");
                Redraw();
            }));

            if (panelsArr != null)
            {
                var active = panelsArr.Select(x => x?.ToString() ?? "").ToHashSet();
                foreach (var (pk, pl) in AllPanels)
                {
                    var k = pk;
                    p.Setting("", pl, "", U.Switch(active.Contains(k), on =>
                    {
                        if (!canEdit) return;
                        var next = active.ToHashSet();
                        if (on) next.Add(k); else next.Remove(k);
                        _layDraft["home_panels"] = new JsonArray(next.Select(x => (JsonNode)x).ToArray());
                        Redraw();
                    }));
                }
                p.Faint("Panels that need a permission (CCTV, estate numbers, alerts) only show to people who have it.");
            }
            else p.Faint("Inherits Home panels.");

            p.Line2();
            var greet = new JsonObject { ["greeting"] = _layDraft.Txt("greeting") };
            p.Fields(greet, F.Text("greeting", "Greeting line (empty = inherit)", greet.Txt("greeting")));
            if (canEdit)
                p.Add(U.Small("Set greeting", () =>
                {
                    var g = greet.Txt("greeting").Trim();
                    if (g == "") _layDraft.Remove("greeting"); else _layDraft["greeting"] = g;
                    Redraw();
                }));
        }), right => right.Panel("Tabs & cards", "", p =>
        {
            var tabsArr = _layDraft["tabs"] as JsonArray;
            p.Setting("lucide:layout-list", "Set tabs here", "", U.Switch(tabsArr != null, on =>
            {
                if (!canEdit) return;
                if (on) _layDraft["tabs"] = new JsonArray();
                else _layDraft.Remove("tabs");
                Redraw();
            }));

            if (tabsArr == null) { p.Faint("Inherits tabs."); return; }

            if (templates.Count > 0)
            {
                var tRow = new List<Control?> { U.M("Start from:", 12) };
                foreach (var tpl in templates)
                {
                    var lbl = tpl.Txt("name") != "" ? tpl.Txt("name") : $"{tpl.Txt("scope_kind")} {tpl.Txt("scope")}";
                    var srcTabs = tpl["data"]?["tabs"];
                    tRow.Add(U.Small(lbl, () =>
                    {
                        if (!canEdit || srcTabs == null) return;
                        _layDraft["tabs"] = srcTabs.DeepClone();
                        Redraw();
                    }));
                }
                p.Row(tRow.ToArray());
            }

            var tabList = tabsArr.OfType<JsonObject>().ToList();
            for (int i = 0; i < tabList.Count; i++)
            {
                int idx = i;
                var t = tabList[idx];
                var tk = t.Txt("key");
                var tl = t.Txt("label");
                p.Add(p.Card(c =>
                {
                    c.Bar(U.T(tl, 13.5f, 650),
                        canEdit ? U.Small("▲", () => { if (idx > 0) { var x = tabsArr[idx]!.DeepClone(); tabsArr[idx] = tabsArr[idx - 1]!.DeepClone(); tabsArr[idx - 1] = x; Redraw(); } }) : null,
                        canEdit ? U.Small("▼", () => { if (idx < tabsArr.Count - 1) { var x = tabsArr[idx]!.DeepClone(); tabsArr[idx] = tabsArr[idx + 1]!.DeepClone(); tabsArr[idx + 1] = x; Redraw(); } }) : null,
                        canEdit ? U.Small("Remove", () => { tabsArr.RemoveAt(idx); Redraw(); }, "", "danger") : null);

                    var availGroups = (allTabsMap.TryGetValue(tk, out var defTab) ? defTab : t).Rows("groups");
                    var curGroups = t.Rows("groups").Select(g => g.Txt("name")).ToHashSet();
                    var gChips = availGroups.Select(g =>
                    {
                        var gn = g.Txt("name");
                        bool has = curGroups.Contains(gn);
                        var count = g.List("cards").Count;
                        return (Control?)U.Btn($"{(has ? "✓ " : "")}{gn} ({count})", () =>
                        {
                            if (!canEdit) return;
                            var ga = t["groups"] as JsonArray ?? new JsonArray();
                            if (has)
                            {
                                var hit = ga.OfType<JsonObject>().FirstOrDefault(x => x.Txt("name") == gn);
                                if (hit != null) ga.Remove(hit);
                            }
                            else ga.Add(g.DeepClone());
                            t["groups"] = ga;
                            Redraw();
                        }, "", has ? "sm primary" : "sm");
                    }).ToArray();
                    if (gChips.Length > 0) c.Row(gChips);
                }));
            }

            if (canEdit)
            {
                var curKeys = tabList.Select(x => x.Txt("key")).ToHashSet();
                var addBtns = allTabs.Where(t => !curKeys.Contains(t.Txt("key"))).Select(t => (Control?)U.Small("+ " + t.Txt("label"), () =>
                {
                    tabsArr.Add(t.DeepClone());
                    Redraw();
                })).ToArray();
                if (addBtns.Length > 0) p.Row(addBtns);
            }
        }));
    }

    async Task SaveLayout()
    {
        if (_layBusy || (_layKind != "default" && _layScope == "")) return;
        _layBusy = true;
        Redraw();
        var scopePart = _layKind == "default" ? "-" : Uri.EscapeDataString(_layScope);
        var (_, err, _) = await Api.Call("PUT", $"/api/admin/layouts/{_layKind}/{scopePart}", new JsonObject
        {
            ["name"] = "",
            ["data"] = _layDraft.DeepClone(),
        });
        _layBusy = false;
        if (err != "") { Overlay.I.Toast(err, true); Redraw(); return; }
        Overlay.I.Toast("Saved — people see it on their next page load");
        await LoadLayouts();
        _ = Api.LoadMe();
        Redraw();
    }

    // ---------------------------------------------------------------- Sessions & audit
    void ViewSystem(U u)
    {
        bool canEdit = Api.Can("feature:permissions", "full") || Api.User.IsOn("manager");
        u.Header("Sessions & audit",
            "Sessions live in the database: restarting the app no longer signs anybody out. Every change is in the audit log.",
            "lucide:settings");

        if (!_sysLoaded) { _ = LoadSystem().ContinueWith(_ => Redraw()); }

        if (canEdit)
        {
            u.Panel("Switches", "", p =>
            {
                p.Setting("lucide:key", "Password sign-in (break-glass, for when single sign-on is down)", "", U.Switch(_pwLogin, on => _ = TogglePwLogin(on)));
                p.Add(U.Small("Sync AD now", () => _ = SyncAdNow(), "lucide:refresh-cw"));
            });
        }

        u.Panel("Signed in now", $"{_sessions.Count}", p =>
        {
            p.Table("adm-sessions", _sessions, new[]
            {
                new Col("Person", r =>
                {
                    var v = K.V(1);
                    v.AddChild(U.T(r.Txt("name"), 13, 650));
                    v.AddChild(U.M(r.Txt("user"), 11.5f));
                    return v;
                }, Sort: r => r.Txt("name"), Flex: 1.4f),
                new Col("From", r =>
                {
                    var v = K.V(1);
                    v.AddChild(U.T(r.Txt("ip"), 12.5f));
                    if (r.Txt("agent") != "") v.AddChild(U.M(r.Txt("agent"), 11));
                    return v;
                }, Sort: r => r.Txt("ip"), Flex: 1.6f),
                new Col("How", r => r.Txt("method"), W: 90),
                new Col("Since", r => Fmt.When(r.Txt("created")), Flex: 1f, Muted: true),
                new Col("Last seen", r => Fmt.Time(r.Txt("last_seen")), W: 90, Muted: true),
                new Col("", r =>
                {
                    if (!canEdit) return new Control();
                    var sid = r.Txt("id");
                    var nm = r.Txt("name");
                    var usr = r.Txt("user");
                    var ip = r.Txt("ip");
                    bool busy = _sysBusyId == sid;
                    return U.Btn(busy ? "Signing out…" : "Sign out", () => Ask("Sign out session",
                        $"End active session for {nm} ({usr}) from {ip}?", "Sign out", async () =>
                        {
                            _sysBusyId = sid;
                            Redraw();
                            await Do($"/api/admin/sessions/{Uri.EscapeDataString(sid)}", null, "Session ended", "DELETE", false);
                            _sysBusyId = "";
                            await LoadSystem();
                            Redraw();
                        }), "", "sm danger", !busy);
                }, W: 100, Right: true),
            }, null, "No active sessions.");
        });

        u.Panel("Audit log", "latest 200", p =>
        {
            p.Table("adm-audit", _audit, new[]
            {
                new Col("When", r => Fmt.When(r.Txt("at")), Flex: 1f, Muted: true),
                new Col("Who", r => r.Txt("actor"), Flex: 1f),
                new Col("What", r => r.Txt("action"), Flex: 1.2f),
                new Col("Target", r => r.Txt("target"), Flex: 1.2f),
                new Col("Detail", r => r["detail"]?.ToJsonString() ?? "", Flex: 1.8f, Muted: true),
            }, null, "No audit entries.");
        });
    }

    async Task TogglePwLogin(bool on)
    {
        var (r, err, _) = await Api.Call("PUT", "/api/admin/switches/pwlogin", new JsonObject { ["on"] = on });
        if (err != "") { Overlay.I.Toast(err, true); return; }
        _pwLogin = r.IsOn("pwlogin");
        Overlay.I.Toast(_pwLogin ? "Password sign-in is ON (break-glass)" : "Password sign-in is off");
        Redraw();
    }

    async Task SyncAdNow()
    {
        var (r, err, _) = await Api.Call("POST", "/api/admin/sync", new JsonObject());
        if (err != "") { Overlay.I.Toast(err, true); return; }
        Overlay.I.Toast($"AD synced: {r.Num("users")} people");
    }
}

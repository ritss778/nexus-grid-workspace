// AdminPage: Permissions manager (/manage/rules, web: pages/admin/Permissions.tsx).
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
    static readonly Dictionary<string, (string label, string icon)> SubjKind = new()
    {
        ["user"] = ("Person", "lucide:users"),
        ["group"] = ("AD group", "lucide:shield"),
        ["department"] = ("Department", "lucide:building"),
        ["division"] = ("Division", "lucide:layers"),
        ["role"] = ("Role", "lucide:key"),
    };

    static readonly Dictionary<string, string> LvLabel = new()
    {
        ["none"] = "No access",
        ["read"] = "View",
        ["modify"] = "Change",
        ["full"] = "Full",
    };

    List<JsonNode> _permRules = new();
    string _permSubjKind = "", _permSubjKey = "", _permSubjLabel = "", _permSubjSub = "";
    JsonNode? _permEff;
    string _permSec = "All", _permAq = "", _permRq = "", _permBusy = "", _permWhoQ = "";
    List<(string kind, string key, string label, string sub)> _permWhoHits = new();
    bool _permLoaded, _permLoading;

    static string LvName(string l) => LvLabel.TryGetValue(l, out var v) ? v : l;

    async Task LoadPermTab()
    {
        if (_permLoading) return;
        _permLoading = true;
        var (d, err, _) = await Api.Call("GET", "/api/admin/rules");
        _permLoading = false;
        if (err != "") Overlay.I.Toast(err, true);
        else _permRules = d is JsonArray a ? a.Where(x => x != null).Select(x => x!).ToList() : new();
        _permLoaded = true;
        if (_permSubjKind == "user" && _permSubjKey != "") await LoadPermEff(_permSubjKey);
    }

    async Task LoadPermEff(string username)
    {
        var (d, err, _) = await Api.Call("GET", $"/api/admin/users/{Uri.EscapeDataString(username)}");
        _permEff = err == "" ? d?["access"] : new JsonObject();
        Redraw();
    }

    async Task SearchWho(string q)
    {
        var cat = D["cat"];
        var ql = q.Trim().ToLowerInvariant();
        var local = new List<(string kind, string key, string label, string sub)>();
        if (cat != null)
        {
            foreach (var d in cat.Rows("divisions"))
            {
                var k = d.Txt("key");
                var nm = d.Txt("name");
                if (ql == "" || $"{nm} {k}".ToLowerInvariant().Contains(ql))
                    local.Add(("division", k, nm, "everyone in it"));
            }
            foreach (var kv in cat["roles"] as JsonObject ?? new JsonObject())
            {
                var nm = kv.Value?.ToString() ?? kv.Key;
                if (ql == "" || $"{kv.Key} {nm}".ToLowerInvariant().Contains(ql))
                    local.Add(("role", kv.Key, nm, "role"));
            }
        }
        var (r, err, _) = await Api.Call("GET", $"/api/directory/search?q={Uri.EscapeDataString(q)}&limit=10");
        if (err == "")
        {
            var items = r.Rows("items").Select(x => (x.Txt("kind"), x.Txt("key"), x.Txt("label"), x.Txt("sub"))).ToList();
            _permWhoHits = items.Concat(local).Take(40).ToList();
        }
        else _permWhoHits = local;
        Redraw();
    }

    void PickPermSubject(string kind, string key, string label, string sub)
    {
        _permSubjKind = kind;
        _permSubjKey = key;
        _permSubjLabel = label;
        _permSubjSub = sub;
        _permEff = null;
        if (kind == "user") _ = LoadPermEff(key);
        Redraw();
    }

    string PermSubjLabel(JsonNode? cat, JsonNode r)
    {
        var kind = r.Txt("subject_kind");
        var s = r.Txt("subject");
        if (cat != null)
        {
            if (kind == "department") return cat.Rows("departments").FirstOrDefault(d => d.Txt("key") == s)?.Txt("name") ?? s;
            if (kind == "division") return cat.Rows("divisions").FirstOrDefault(d => d.Txt("key") == s)?.Txt("name") ?? s;
            if (kind == "role") return cat["roles"].Txt(s, s);
        }
        return s;
    }

    JsonNode? FindRule(string area) => _permRules.FirstOrDefault(r =>
        r.Txt("subject_kind") == _permSubjKind &&
        r.Txt("subject") == _permSubjKey.ToLowerInvariant() &&
        r.Txt("area") == area);

    async Task<string> SaveOnePermRule(string area, string? level)
    {
        var err = "";
        var existing = FindRule(area);
        if (level == null)
        {
            if (existing != null)
                (_, err, _) = await Api.Call("DELETE", $"/api/admin/rules/{existing.Num("id")}");
        }
        else
        {
            (_, err, _) = await Api.Call("POST", "/api/admin/rules", new JsonObject
            {
                ["subject_kind"] = _permSubjKind,
                ["subject"] = _permSubjKey,
                ["area"] = area,
                ["level"] = level,
                ["note"] = "",
            });
        }
        return err;
    }

    async Task SetPermArea(string area, string? level)
    {
        if (_permSubjKey == "") return;
        _permBusy = area;
        Redraw();
        var bad = await SaveOnePermRule(area, level);
        await LoadPermTab();
        _permBusy = "";
        if (bad != "") Overlay.I.Toast(bad, true);
        else Overlay.I.Toast($"{_permSubjLabel} · {AreaLabel(D["cat"], area)}: {(level == null ? "back to default" : LvName(level))}");
        Redraw();
    }

    async Task SetPermSection(string section, string? level)
    {
        var cat = D["cat"];
        if (cat == null || _permSubjKey == "") return;
        var targets = (cat["areas"] as JsonObject ?? new JsonObject())
            .Where(kv => kv.Value.Txt("section") == section && !kv.Value.IsOn("locked") &&
                (level == null || kv.Value.List("levels").Any(x => x?.ToString() == level)))
            .Select(kv => kv.Key).ToList();
        if (targets.Count == 0) return;
        _permBusy = section;
        Redraw();
        var bad = (await Task.WhenAll(targets.Select(k => SaveOnePermRule(k, level)))).Where(x => x != "").ToList();
        await LoadPermTab();
        _permBusy = "";
        if (bad.Count > 0) Overlay.I.Toast($"{bad.Count} of {targets.Count} could not be saved: {bad[0]}", true);
        else Overlay.I.Toast($"{_permSubjLabel} · {section}: {(level == null ? "back to default" : LvName(level))}");
        Redraw();
    }

    void OpenCloneDrawer()
    {
        var cat = D["cat"];
        if (cat == null || _permSubjKey == "") return;
        string cq = "";
        List<(string kind, string key, string label, string sub)> hits = new();
        Action? redraw = null;

        async Task FindClone(string q)
        {
            var ql = q.Trim().ToLowerInvariant();
            var local = new List<(string kind, string key, string label, string sub)>();
            foreach (var d in cat.Rows("divisions"))
                if (ql == "" || $"{d.Txt("name")} {d.Txt("key")}".ToLowerInvariant().Contains(ql))
                    local.Add(("division", d.Txt("key"), d.Txt("name"), "everyone in it"));
            foreach (var kv in cat["roles"] as JsonObject ?? new JsonObject())
                if (ql == "" || $"{kv.Key} {kv.Value}".ToLowerInvariant().Contains(ql))
                    local.Add(("role", kv.Key, kv.Value?.ToString() ?? kv.Key, "role"));
            var (r, err, _) = await Api.Call("GET", $"/api/directory/search?q={Uri.EscapeDataString(q)}&limit=10");
            hits = err == "" ? r.Rows("items").Select(x => (x.Txt("kind"), x.Txt("key"), x.Txt("label"), x.Txt("sub"))).Concat(local).Take(40).ToList() : local;
            redraw?.Invoke();
        }

        redraw = Drawer($"Copy rules to {_permSubjLabel}", "Pick a source person, group, department, division or role", u =>
        {
            u.Search("perm-clone-q", "Type a name, group, department, division or role…", cq, s => { cq = s; _ = FindClone(s); }, 420);
            if (hits.Count == 0) { u.Faint("No match."); return; }
            foreach (var k in new[] { "user", "group", "department", "division", "role" })
            {
                var grp = hits.Where(h => h.kind == k).ToList();
                if (grp.Count == 0) continue;
                var kl = SubjKind.TryGetValue(k, out var sk) ? sk.label : k;
                u.H(kl + "s");
                foreach (var h in grp)
                {
                    var src = h;
                    u.Item(src.label, src.sub, null, () =>
                    {
                        int n = _permRules.Count(r => r.Txt("subject_kind") == src.kind && r.Txt("subject") == src.key.ToLowerInvariant());
                        if (n == 0) { Overlay.I.Toast($"{src.label} has no rules of its own (only defaults), so there is nothing to copy.", true); return; }
                        Ask("Copy permissions",
                            $"Copy {n} rule{(n == 1 ? "" : "s")} from {src.label} to {_permSubjLabel}? Rules for the same tabs or consoles are overwritten; their other rules stay.",
                            "Copy", async () =>
                            {
                                var (res, err, _) = await Api.Call("POST", "/api/admin/rules/clone", new JsonObject
                                {
                                    ["from_kind"] = src.kind,
                                    ["from_subject"] = src.key,
                                    ["to_kind"] = _permSubjKind,
                                    ["to_subject"] = _permSubjKey,
                                });
                                if (err != "") { Overlay.I.Toast(err, true); return; }
                                Overlay.I.Toast($"Copied {res.Num("copied")} rules");
                                CloseDrawer();
                                await LoadPermTab();
                                Redraw();
                            }, false);
                    });
                }
            }
        }, 500);

        _ = FindClone("");
    }

    void ViewPermissions(U u)
    {
        var cat = D["cat"];
        bool canEdit = Api.Can("feature:permissions", "full") || Api.User.IsOn("manager");
        u.Header("Permissions",
            "Pick who, then tap the access they should have. Changes save at once. Managers always keep full access.",
            "lucide:lock",
            !canEdit ? U.Badge("Read-only", "accent") : null,
            U.Small("Who has what, and why", () => Go?.Invoke("/manage/users"), "lucide:users"));

        if (cat == null) { u.Faint("Loading catalog…"); return; }
        if (!_permLoaded) { _ = LoadPermTab().ContinueWith(_ => Redraw()); }

        var areaObj = cat["areas"] as JsonObject ?? new JsonObject();
        var sections = new List<string> { "All" };
        foreach (var kv in areaObj)
        {
            var s = kv.Value.Txt("section");
            if (s != "" && !sections.Contains(s)) sections.Add(s);
        }

        u.Cols(new[] { 1.65f, 1f }, left =>
        {
            int nRules = _permSubjKey != "" ? _permRules.Count(r => r.Txt("subject_kind") == _permSubjKind && r.Txt("subject") == _permSubjKey.ToLowerInvariant()) : 0;
            left.Panel("1 · Who", "", p =>
            {
                if (_permSubjKey != "")
                {
                    var info = SubjKind.TryGetValue(_permSubjKind, out var sk) ? sk : ("", "lucide:users");
                    p.Bar(
                        U.T($"{_permSubjLabel} ({info.Item1}{(_permSubjSub != "" ? " · " + _permSubjSub : "")} · {nRules} rule{(nRules == 1 ? "" : "s")})", 13.5f, 650),
                        canEdit ? U.Small("Copy rules from…", OpenCloneDrawer, "lucide:copy") : null,
                        U.Small("Change", () => { _permSubjKind = _permSubjKey = _permSubjLabel = _permSubjSub = ""; _permEff = null; Redraw(); }, "lucide:x"));
                }
                else
                {
                    if (_permWhoHits.Count == 0 && _permWhoQ == "") _ = SearchWho("");
                    p.Search("perm-who-q", "Type a name, user name, group, department, division or role…", _permWhoQ, s =>
                    {
                        _permWhoQ = s;
                        _ = SearchWho(s);
                    }, 420);
                    foreach (var k in new[] { "user", "group", "department", "division", "role" })
                    {
                        var grp = _permWhoHits.Where(h => h.kind == k).ToList();
                        if (grp.Count == 0) continue;
                        var sk = SubjKind.TryGetValue(k, out var val) ? val : (k, "lucide:users");
                        p.H(sk.Item1 + "s");
                        foreach (var h in grp.Take(12))
                        {
                            var pick = h;
                            p.Item(pick.label, pick.sub, null, () => PickPermSubject(pick.kind, pick.key, pick.label, pick.sub));
                        }
                    }
                    if (_permWhoHits.Count == 0) p.Faint("No match.");
                    p.Faint("Tip: a rule for the person wins; otherwise the highest of their group, department and division rules applies; then their role; then the default.");
                }
            });

            if (_permSubjKey != "")
            {
                left.Panel($"2 · What {_permSubjLabel} can use",
                    _permSubjKind == "user" ? "“Now” shows what they get today and why." : "Default = this rule doesn't exist; the person's own role, department and groups decide.",
                    p =>
                    {
                        p.Search("perm-aq", "Find a tab, console or feature…", _permAq, s => { _permAq = s; Redraw(); }, 340);
                        p.Row(U.Chips(_permSec, s => { _permSec = s; Redraw(); }, sections.Select(s => (s, s))));
                        var aql = _permAq.Trim().ToLowerInvariant();
                        var filtered = areaObj
                            .Where(kv => (_permSec == "All" || kv.Value.Txt("section") == _permSec) &&
                                (aql == "" || $"{kv.Value.Txt("label")} {kv.Key} {kv.Value.Txt("section")}".ToLowerInvariant().Contains(aql)))
                            .ToList();
                        if (filtered.Count == 0) { p.Faint("Nothing matches."); return; }

                        foreach (var secGrp in filtered.GroupBy(kv => kv.Value.Txt("section")))
                        {
                            var sName = secGrp.Key;
                            var list = secGrp.ToList();
                            p.Bar(
                                U.T($"{sName} ({list.Count})", 13.5f, 650),
                                canEdit ? U.Small("No access", () => _ = SetPermSection(sName, "none")) : null,
                                canEdit ? U.Small("View", () => _ = SetPermSection(sName, "read")) : null,
                                canEdit ? U.Small("Full", () => _ = SetPermSection(sName, "full")) : null,
                                canEdit ? U.Small("Default", () => _ = SetPermSection(sName, null)) : null);

                            foreach (var kv in list)
                            {
                                var ak = kv.Key;
                                var a = kv.Value;
                                var rule = FindRule(ak);
                                var cur = rule?.Txt("level");
                                var eff = _permEff?[ak];
                                var levels = a.List("levels").Select(x => x?.ToString() ?? "").Where(x => x != "").ToList();

                                var sub = ak + (eff != null ? $" · now {LvName(eff.Txt("level"))} ({eff.Txt("why")})" : "");
                                if (a.IsOn("locked"))
                                    p.Item(a.Txt("label"), sub, null, null, U.Badge("Superadmins only", "crit"));
                                else if (canEdit)
                                {
                                    var segOpts = new List<(string id, string label)> { ("__def", "Default") };
                                    segOpts.AddRange(levels.Select(l => (l, LvName(l))));
                                    p.Item(a.Txt("label"), sub, null, null, U.Seg(cur ?? "__def", v =>
                                    {
                                        if (_permBusy == ak) return;
                                        if (v == "__def") _ = SetPermArea(ak, null);
                                        else if (v != cur) _ = SetPermArea(ak, v);
                                    }, segOpts.ToArray()));
                                }
                                else
                                {
                                    var showLv = cur ?? eff?.Txt("level") ?? "none";
                                    p.Item(a.Txt("label"), sub, null, null, LvPill(cur != null ? showLv : "Default"));
                                }
                            }
                        }
                    });
            }
        }, right => right.Panel("All rules", $"{_permRules.Count}", p =>
        {
            p.Search("perm-rq", "Search rules…", _permRq, s => { _permRq = s; Redraw(); }, 280);
            var rql = _permRq.Trim().ToLowerInvariant();
            var filtered = _permRules.Where(r => rql == "" || $"{r.Txt("subject")} {PermSubjLabel(cat, r)} {AreaLabel(cat, r.Txt("area"))}".ToLowerInvariant().Contains(rql)).ToList();
            if (filtered.Count == 0) { p.Faint("No rules yet — everyone has their role's defaults."); return; }

            var groups = filtered.GroupBy(r => $"{r.Txt("subject_kind")}\n{r.Txt("subject")}");
            foreach (var g in groups)
            {
                var first = g.First();
                var kind = first.Txt("subject_kind");
                var subj = first.Txt("subject");
                var slbl = PermSubjLabel(cat, first);
                var klbl = SubjKind.TryGetValue(kind, out var sk) ? sk.label : kind;
                p.Add(p.Card(c =>
                {
                    c.Bar(U.T($"{slbl} · {klbl}", 13, 650), U.Small("Open", () => PickPermSubject(kind, subj, slbl, ""), "lucide:chevron-right"));
                    foreach (var r in g)
                    {
                        var rid = r.Num("id");
                        var al = AreaLabel(cat, r.Txt("area"));
                        c.Bar(U.T(al, 12.5f), LvPill(r.Txt("level")),
                            canEdit ? U.Icon("lucide:x", "Remove this rule", () => Ask("Remove permission rule", $"Remove rule for {al}?", "Remove", async () =>
                            {
                                await Do($"/api/admin/rules/{rid}", null, "Rule removed", "DELETE", false);
                                await LoadPermTab();
                                Redraw();
                            }), 26) : null);
                    }
                }));
            }
        }));
    }
}

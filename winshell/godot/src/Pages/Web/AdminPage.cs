// Admin hub (web: pages/admin/Admin.tsx): people & access, rules, access groups, department templates, sessions & audit, launcher MDM.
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

[Route("/manage")]
[Route("/manage/*")]
public partial class AdminPage : Live
{
    protected override string Title => "People & access";
    protected override string HeadIcon => "lucide:settings";

    static readonly (string id, string label, string? icon)[] AccessTabs =
    {
        ("users", "People & effective access", "lucide:users"),
        ("rules", "Rules", "lucide:lock"),
        ("access", "Groups & roles", "lucide:key"),
        ("layouts", "Department templates", "lucide:layout-grid"),
        ("system", "Sessions & audit", "lucide:clock"),
    };

    string SubPage
    {
        get
        {
            var p = Path.Split('?')[0].TrimEnd('/');
            if (p == "/manage" || p == "") return "users";
            var parts = p.Split('/', StringSplitOptions.RemoveEmptyEntries);
            return parts.Length >= 2 ? parts[1] : "users";
        }
    }

    // Users tab state
    string _userQ = "", _selUser = "";
    List<JsonNode> _userRows = new();
    JsonNode? _userDetail, _userPreview;
    string _userErr = "";
    bool _usersLoaded, _usersLoading;

    // Rules table state
    List<JsonNode> _ruleRows = new();
    readonly JsonObject _ruleForm = new() { ["subject_kind"] = "department", ["subject"] = "", ["area"] = "", ["level"] = "read", ["note"] = "" };
    bool _rulesLoaded, _rulesBusy;

    protected override async Task Load()
    {
        await Get("cat", "/api/admin/catalog", true);
        var pg = SubPage;
        if (pg == "users")
        {
            await LoadUsers();
            if (_selUser != "") await LoadUserDetail(_selUser);
        }
        else if (pg == "rules-table")
            await LoadRulesTable();
        else if (pg == "rules")
            await LoadPermTab();
        else if (pg == "access")
            await LoadAccessGroups();
        else if (pg == "layouts")
            await LoadLayouts();
        else if (pg == "system")
            await LoadSystem();
        else if (pg == "launcher")
            await LoadLauncher();
        else if (pg == "launcher-map")
            await LoadLauncherMap();
        else if (pg == "launcher-enrol")
            await LoadLauncherEnrol();
    }

    async Task LoadUsers()
    {
        if (_usersLoading) return;
        _usersLoading = true;
        var (d, err, _) = await Api.Call("GET", $"/api/admin/users?q={Uri.EscapeDataString(_userQ)}");
        _usersLoading = false;
        _userRows = err == "" && d is JsonArray a ? a.Where(x => x != null).Select(x => x!).ToList() : new();
        _usersLoaded = true;
    }

    async Task LoadUserDetail(string username)
    {
        _userDetail = null;
        _userPreview = null;
        _userErr = "";
        var t1 = Api.Call("GET", $"/api/admin/users/{Uri.EscapeDataString(username)}");
        var t2 = Api.Call("GET", $"/api/admin/preview/{Uri.EscapeDataString(username)}");
        await Task.WhenAll(t1, t2);
        var (d, err, _) = t1.Result;
        if (err != "") _userErr = err;
        else _userDetail = d;
        var (pv, pvErr, _) = t2.Result;
        if (pvErr == "") _userPreview = pv;
        Redraw();
    }

    async Task LoadRulesTable()
    {
        var (d, err, _) = await Api.Call("GET", "/api/admin/rules");
        if (err == "" && d is JsonArray a) _ruleRows = a.Where(x => x != null).Select(x => x!).ToList();
        _rulesLoaded = true;
    }

    static Control LvPill(string l) => U.Badge(l, l switch { "full" => "ok", "modify" => "info", "read" => "accent", "none" => "crit", _ => "" });

    static string AreaLabel(JsonNode? cat, string area) => cat?["areas"]?[area].Txt("label", area) ?? area;

    protected override void View(U u)
    {
        var pg = SubPage;
        bool inHub = AccessTabs.Any(t => t.id == pg);
        if (inHub)
        {
            u.Tabs(pg, k => Go?.Invoke($"/manage/{k}"), AccessTabs);
            u.Faint("Which rule wins: Person › Group / Department / Division (highest of these) › Role › Default");
        }

        bool canLayouts = Api.Can("feature:layout_edit") || Api.User.IsOn("manager");
        bool canPerms = Api.Can("feature:permissions") || Api.User.IsOn("manager");

        if (pg == "layouts")
        {
            if (!canLayouts) { u.Empty("Department designs are not part of your access."); return; }
            ViewLayouts(u);
            return;
        }
        if (!canPerms)
        {
            u.Empty("Only the dashboard managers or viewers can open this.");
            return;
        }

        switch (pg)
        {
            case "access": ViewAccessGroups(u); break;
            case "rules": ViewPermissions(u); break;
            case "launcher": ViewLauncherDevices(u); break;
            case "launcher-map": ViewLauncherMap(u); break;
            case "launcher-screen": ViewLauncherScreen(u); break;
            case "launcher-enrol": ViewLauncherEnrol(u); break;
            case "rules-classic": ViewClassicPermissions(u); break;
            case "rules-table": ViewRulesTable(u); break;
            case "system": ViewSystem(u); break;
            default: ViewUsers(u); break;
        }
    }

    // ---------------------------------------------------------------- People & effective access
    void ViewUsers(U u)
    {
        var cat = D["cat"];
        var sync = cat?["sync"];
        var syncAt = sync.Dbl("at");
        var syncSub = syncAt > 0
            ? $" · last sync {Fmt.Time(syncAt.ToString(System.Globalization.CultureInfo.InvariantCulture))} · {sync.Num("users")} people, {sync.Num("groups")} groups"
            : "";
        u.Header("People & access",
            $"Everyone comes from Samba AD (synced every 5 minutes{syncSub}). Pick someone to see exactly what they get and why.",
            "lucide:settings");

        if (!_usersLoaded) { _ = LoadUsers().ContinueWith(_ => Redraw()); }

        u.Cols(new[] { 1.1f, 1f }, left => left.Panel("Directory", $"{_userRows.Count} shown", p =>
        {
            p.Search("adm-user-q", "Search by name or user name", _userQ, s =>
            {
                _userQ = s;
                _ = LoadUsers().ContinueWith(_ => Redraw());
            }, 300);
            p.Table("adm-users", _userRows, new[]
            {
                new Col("Name", r =>
                {
                    var v = K.V(1);
                    v.AddChild(U.T(r.Txt("name"), 13, 650, r.IsOn("enabled") ? Tokens.P.Text : Tokens.With(Tokens.P.Text, 0.45f)));
                    var sub = r.Txt("username") + (r.Txt("title") != "" ? $" · {r.Txt("title")}" : "");
                    v.AddChild(U.M(sub, 11.5f));
                    return v;
                }, Sort: r => r.Txt("name"), Flex: 1.6f),
                new Col("Division · department", r =>
                {
                    var v = K.V(1);
                    var dv = r.Txt("division") != "" ? r.Txt("division") : "company";
                    if (r.Txt("department") != "") dv += " · " + r.Txt("department");
                    v.AddChild(U.T(dv, 12.5f));
                    if (r.Txt("ou") != "") v.AddChild(U.M(r.Txt("ou"), 10.5f));
                    return v;
                }, Sort: r => r.Txt("division"), Flex: 1.5f),
                new Col("Role", r =>
                {
                    var role = r.Txt("role");
                    var lbl = cat?["roles"].Txt(role, role) ?? role;
                    var v = K.V(1);
                    v.AddChild(U.T(lbl, 12.5f));
                    if (!r.IsOn("enabled")) v.AddChild(U.Badge("disabled", "crit"));
                    return v;
                }, Sort: r => r.Txt("role"), Flex: 0.9f),
            }, r =>
            {
                _selUser = r.Txt("username");
                _ = LoadUserDetail(_selUser);
                Redraw();
            }, "No users found.");
        }), right =>
        {
            if (_selUser == "")
            {
                right.Panel("", "", p => p.Empty("Select a person."));
                return;
            }
            if (_userErr != "")
            {
                right.Panel("", "", p => p.Note(_userErr, "crit"));
                return;
            }
            if (_userDetail == null || cat == null)
            {
                right.Panel(_selUser, "Loading…", p => p.Faint("Loading effective access…"));
                return;
            }
            var d = _userDetail;
            var role = d.Txt("role");
            var sub = $"{cat["roles"].Txt(role, role)} · {(d.Txt("division") != "" ? d.Txt("division") : "company")}{(d.Txt("department") != "" ? " · " + d.Txt("department") : "")}";
            right.Panel(d.Txt("name"), sub, p =>
            {
                if (d.Txt("ou") != "") p.Faint(d.Txt("ou"));
                var groups = d.List("groups").Select(x => x?.ToString() ?? "").Where(x => x != "").ToList();
                p.H($"{groups.Count} AD groups (nested included)");
                if (groups.Count > 0) p.Row(groups.Select(g => (Control?)U.Badge(g)).ToArray());

                if (_userPreview != null)
                {
                    var tabs = _userPreview["layout"].Rows("tabs");
                    if (tabs.Count > 0)
                    {
                        p.H("Sees these tabs");
                        p.Row(tabs.Select(t => (Control?)U.Badge(t.Txt("label"))).ToArray());
                    }
                    if (d["layout_source"] is JsonObject ls && ls.Count > 0)
                    {
                        var srcParts = ls.Select(kv =>
                        {
                            var val = kv.Value is JsonObject o && o.Count > 0 ? o.First().Value?.ToString() ?? "" : kv.Value?.ToString() ?? "";
                            return $"{kv.Key}: {val}";
                        });
                        p.Faint("Layout from " + string.Join(" · ", srcParts));
                    }
                }

                var areasObj = cat["areas"] as JsonObject ?? new JsonObject();
                var sections = new Dictionary<string, List<string>>();
                foreach (var kv in areasObj)
                {
                    var s = kv.Value.Txt("section");
                    if (!sections.TryGetValue(s, out var list)) sections[s] = list = new();
                    list.Add(kv.Key);
                }

                p.Scroller(420, sc =>
                {
                    foreach (var kv in sections)
                    {
                        var secRows = kv.Value.Select(a => (JsonNode)new JsonObject
                        {
                            ["area"] = AreaLabel(cat, a),
                            ["level"] = d["access"]?[a].Txt("level", "none") ?? "none",
                            ["why"] = d["access"]?[a].Txt("why") ?? "",
                        }).ToList();
                        sc.Table($"adm-u-{kv.Key}", secRows, new[]
                        {
                            new Col(kv.Key, r => r.Txt("area"), Flex: 1.5f),
                            new Col("Level", r => LvPill(r.Txt("level")), W: 90),
                            new Col("Why", r => r.Txt("why"), Flex: 1.4f, Muted: true),
                        }, null, "None.");
                    }
                });
            });
        });
    }

    // ---------------------------------------------------------------- Classic permissions iframe
    void ViewClassicPermissions(U u)
    {
        u.Header("Permissions",
            "Raise or lower one person's, group's, department's, division's or role's access to a tab, console or feature. Managers always keep full access.",
            "lucide:lock",
            U.Small("Who has what, and why", () => Go?.Invoke("/manage/users"), "lucide:users"));
        u.Panel("Classic Permissions matrix", "", p =>
        {
            p.Faint("The embedded classic permissions matrix cannot be shown inside the native window.");
            p.Add(U.Primary("Open in the browser", () => OpenWeb("/manage/rules-classic"), "lucide:external-link"));
        });
    }

    // ---------------------------------------------------------------- Permission rules table (/manage/rules-table)
    void ViewRulesTable(U u)
    {
        var cat = D["cat"];
        bool canEdit = Api.Can("feature:permissions", "full") || Api.User.IsOn("manager");
        u.Header("Permissions",
            "Order of precedence: a rule for the person → the highest of their group / department / division rules → a rule for their role → the role's default. super administrators always have complete access. Every rule is enforced on the server.",
            "lucide:settings");

        if (cat == null) { u.Faint("Loading catalog…"); return; }
        if (!_rulesLoaded) { _ = LoadRulesTable().ContinueWith(_ => Redraw()); }

        string SubjLabel(JsonNode r)
        {
            var kind = r.Txt("subject_kind");
            var subj = r.Txt("subject");
            if (kind == "department")
                return cat.Rows("departments").FirstOrDefault(d => d.Txt("key") == subj)?.Txt("name") ?? subj;
            return subj;
        }

        if (canEdit)
        {
            u.Panel("Add or change a rule", "", p =>
            {
                var sk = _ruleForm.Txt("subject_kind", "department");
                List<(string id, string label)> subjects = sk switch
                {
                    "department" => cat.Rows("departments").Select(d => (d.Txt("key"), d.Txt("name"))).ToList(),
                    "division" => cat.Rows("divisions").Select(d => (d.Txt("key"), d.Txt("name"))).ToList(),
                    "role" => (cat["roles"] as JsonObject ?? new()).Select(kv => (kv.Key, kv.Value?.ToString() ?? kv.Key)).ToList(),
                    "group" => cat.List("groups").Select(x => x?.ToString() ?? "").Where(x => x != "").Select(g => (g.ToLowerInvariant(), g)).ToList(),
                    _ => new List<(string id, string label)>(),
                };
                var areaOpts = new List<(string id, string label)> { ("", "— pick —") };
                foreach (var s in new[] { "Tabs", "Admin consoles", "Features" })
                {
                    foreach (var kv in (cat["areas"] as JsonObject ?? new()))
                    {
                        if (kv.Value.Txt("section") == s && !kv.Value.IsOn("locked"))
                            areaOpts.Add((kv.Key, $"{s} · {kv.Value.Txt("label")}"));
                    }
                }
                var curArea = _ruleForm.Txt("area");
                var levels = cat?["areas"]?[curArea].List("levels").Select(x => x?.ToString() ?? "").Where(x => x != "").ToList()
                    ?? cat.List("levels").Select(x => x?.ToString() ?? "").Where(x => x != "").ToList();
                var lvlOpts = levels.Select(l => (l, l)).ToList();

                p.Fields(_ruleForm,
                    F.Row(
                        F.Select("subject_kind", "Applies to", new[] { ("department", "department"), ("division", "division"), ("group", "group"), ("role", "role"), ("user", "user") }, sk),
                        subjects.Count > 0
                            ? F.Select("subject", "Who", new[] { ("", "— pick —") }.Concat(subjects), _ruleForm.Txt("subject"))
                            : F.Text("subject", "Who", _ruleForm.Txt("subject"), "user name, e.g. jdoe"),
                        F.Select("area", "Area", areaOpts, curArea),
                        F.Select("level", "Level", lvlOpts, _ruleForm.Txt("level", levels.FirstOrDefault() ?? "read")),
                        F.Text("note", "Note (why)", _ruleForm.Txt("note"))
                    ));
                p.Add(U.Primary(_rulesBusy ? "Saving…" : "Save rule", () => _ = SaveRuleFromTable(), "lucide:check", !_rulesBusy));
            });
        }

        u.Panel("Rules", $"{_ruleRows.Count}", p =>
        {
            p.Table("adm-rules-tbl", _ruleRows, new[]
            {
                new Col("Who", r => $"{r.Txt("subject_kind")} · {SubjLabel(r)}", Flex: 1.5f),
                new Col("Area", r => AreaLabel(cat, r.Txt("area")), Flex: 1.5f),
                new Col("Level", r => LvPill(r.Txt("level")), W: 90),
                new Col("Note", r => r.Txt("note"), Flex: 1.2f, Muted: true),
                new Col("By", r => r.Txt("created_by"), W: 110, Muted: true),
                new Col("", r =>
                {
                    if (!canEdit) return new Control();
                    var rid = r.Num("id");
                    var lbl = SubjLabel(r);
                    var al = AreaLabel(cat, r.Txt("area"));
                    return U.Small("Remove", () => Ask("Remove permission rule", $"Remove {al} rule for {lbl}?", "Remove", async () =>
                    {
                        _rulesBusy = true;
                        await Do($"/api/admin/rules/{rid}", null, "Rule removed", "DELETE", false);
                        _rulesBusy = false;
                        await LoadRulesTable();
                        Redraw();
                    }), "", "danger");
                }, W: 90, Right: true),
            }, null, "No rules yet.");
        });
    }

    async Task SaveRuleFromTable()
    {
        var subj = _ruleForm.Txt("subject").Trim();
        var area = _ruleForm.Txt("area").Trim();
        if (_rulesBusy || subj == "" || area == "") { Overlay.I.Toast("Pick who and an area.", true); return; }
        _rulesBusy = true;
        Redraw();
        var ok = await Do("/api/admin/rules", new JsonObject
        {
            ["subject_kind"] = _ruleForm.Txt("subject_kind"),
            ["subject"] = subj,
            ["area"] = area,
            ["level"] = _ruleForm.Txt("level", "read"),
            ["note"] = _ruleForm.Txt("note"),
        }, "Rule saved — applies on everyone's next click", "POST", false);
        _rulesBusy = false;
        if (ok)
        {
            _ruleForm["subject"] = "";
            _ruleForm["note"] = "";
            await LoadRulesTable();
        }
        Redraw();
    }
}

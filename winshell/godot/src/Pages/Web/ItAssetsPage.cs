// Consoles -> Assets (web: pages/ItAssets.tsx): Snipe-IT asset register scoped to the companies the user manages.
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

[Route("/consoles/assets")]
public partial class ItAssetsPage : Live
{
    protected override string Title => "Assets";
    protected override string HeadIcon => "lucide:box";

    static readonly (string id, string label, string? icon)[] TabsList =
    {
        ("overview", "Overview", "lucide:bar-chart-3"),
        ("hardware", "Assets", "lucide:laptop"),
        ("sims", "SIM cards", "lucide:smartphone"),
        ("accessories", "Accessories", "lucide:package"),
        ("consumables", "Consumables", "lucide:layers"),
        ("components", "Components", "lucide:cpu"),
        ("licenses", "Licences", "lucide:key"),
        ("people", "People", "lucide:users"),
        ("catalogue", "Catalogue", "lucide:book-open"),
    };
    static readonly HashSet<string> IoKinds = new() { "hardware", "sims", "accessories", "consumables", "components", "licenses" };
    static readonly Dictionary<string, string> StockLabel = new()
    {
        ["accessories"] = "accessory", ["consumables"] = "consumable", ["components"] = "component", ["licenses"] = "licence",
    };
    static readonly Dictionary<string, string> CatType = new()
    {
        ["hardware"] = "asset", ["accessories"] = "accessory", ["consumables"] = "consumable", ["components"] = "component", ["licenses"] = "license",
    };
    static readonly string[] MaintTypes = { "Maintenance", "Repair", "Upgrade", "Calibration", "Software Support", "Hardware Support", "PAT Test" };
    static readonly string[] SimStatuses = { "Active", "Spare", "Suspended", "Lost" };

    bool _init, _canBill, _seesCosts, _deepHandled;
    string _tab = "overview", _q = "", _filter = "", _catSec = "models", _catQ = "";
    int _co;
    JsonNode? _meta, _ov;
    readonly Dictionary<string, List<JsonNode>> _lists = new();
    List<JsonNode> _unlinkedLines = new();
    HashSet<int>? _sel;

    bool IsAdmin => Api.User.IsOn("superadmin") || Api.User.Txt("role") == "admin";
    bool CanWrite => _meta?["can"].IsOn("write") ?? false;
    bool CanDelete => _meta?["can"].IsOn("delete") ?? false;
    bool CanCatDelete => _meta?["can"].IsOn("catalogue_delete") ?? false;
    bool AllCompanies => _meta.IsOn("all_companies");
    string ViewMode => Local.Get("ia.view", "cards");

    static string SimTone(string st) => st switch { "Active" => "ok", "Spare" => "info", "Suspended" => "warn", _ => "crit" };
    static string StatusTone(string meta) => meta switch { "deployed" => "ok", "deployable" => "info", "pending" => "warn", _ => "crit" };
    static string Day10(string? s) => string.IsNullOrEmpty(s) ? "—" : s.Length >= 10 ? s[..10] : s;
    static string RawDay(string? s) => string.IsNullOrEmpty(s) ? "" : s.Length >= 10 ? s[..10] : s;

    static string StripNum(string s)
    {
        var chars = s.Where(c => char.IsDigit(c) || c == '.').ToArray();
        return new string(chars);
    }

    static bool TryInt(JsonNode? n, string key, out int val)
    {
        val = 0;
        var s = n.Txt(key).Trim();
        if (int.TryParse(s, out val)) return true;
        if (double.TryParse(s, System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out var d))
        { val = (int)d; return true; }
        return false;
    }

    protected override async Task Load()
    {
        if (!_init)
        {
            _init = true;
            var t = Q("tab") is { Length: > 0 } qt ? qt : Q("v");
            t = t switch
            {
                "assets" or "unregistered" or "maint" or "warranty" or "idle" => "hardware",
                "value" => "overview",
                "locations" => "catalogue",
                "sim" => "sims",
                _ => t,
            };
            if (TabsList.Any(x => x.id == t)) _tab = t;
            else if (Q("asset") != "") _tab = "hardware";
            else if (Q("person") != "" || Q("give") != "") _tab = "people";
        }

        if (_meta == null)
        {
            var m = await Get("meta", "/api/assets/meta");
            if (m == null) return;
            _meta = m;
        }

        await LoadTab(_tab, false);
        if (_tab is "hardware" or "components" or "sims")
            await LoadTab("people", false);

        if (!_deepHandled)
        {
            _deepHandled = true;
            if (int.TryParse(Q("asset"), out var aid) && aid > 0)
                Callable.From(() => _ = OpenAssetDrawer(aid, new JsonObject { ["id"] = aid })).CallDeferred();
            else if (int.TryParse(Q("person"), out var pid) && pid > 0)
                Callable.From(() => _ = OpenPersonDrawer(new JsonObject { ["id"] = pid, ["name"] = "" })).CallDeferred();
            else if (int.TryParse(Q("give"), out var gid) && gid > 0)
            {
                await Task.WhenAll(LoadTab("people", false), LoadTab("hardware", false));
                Callable.From(() => OpenGiveToForm(gid)).CallDeferred();
            }
            if (IsAdmin && Q("link") == "1")
                Callable.From(() => _ = OpenLinkWizard()).CallDeferred();
        }
    }

    async Task LoadTab(string k, bool force)
    {
        if (k == "overview")
        {
            var (d, err, _) = await Api.Call("GET", "/api/assets/overview");
            _ov = err != "" ? new JsonObject { ["error"] = err } : d;
            return;
        }
        if (k == "catalogue") return;
        if (!force && _lists.ContainsKey(k)) return;
        if (k == "sims")
        {
            var (r, err, _) = await Api.Call("GET", "/api/assets/sims");
            if (err != "") { Overlay.I.Toast(err, true); _lists["sims"] = new(); return; }
            _lists["sims"] = r.Rows("items");
            _unlinkedLines = r.Rows("unlinked_lines");
            _canBill = r.IsOn("can_bill");
            _seesCosts = r.IsOn("sees_costs");
            return;
        }
        var (res, e, _) = await Api.Call("GET", $"/api/assets/list/{k}");
        if (e != "") { Overlay.I.Toast(e, true); _lists[k] = new(); return; }
        _lists[k] = res.Rows("items");
    }

    async Task RefreshKinds(params string[] kinds)
    {
        await Api.Call("POST", "/api/assets/refresh", new JsonObject());
        var set = new HashSet<string>(kinds) { _tab };
        foreach (var k in set)
        {
            if (k == "meta")
            {
                var (m, err, _) = await Api.Call("GET", "/api/assets/meta");
                if (err == "" && m != null) _meta = m;
            }
            else
            {
                await LoadTab(k, true);
            }
        }
        Redraw();
    }

    List<JsonNode> Scoped(string key)
    {
        if (!_lists.TryGetValue(key, out var src)) return new();
        IEnumerable<JsonNode> r = src;
        if (_co > 0)
            r = r.Where(x => x.Num("company_id") == _co || x.List("company_ids").Any(c => c is JsonValue jv && ((jv.TryGetValue<int>(out var ci) && ci == _co) || (jv.TryGetValue<double>(out var cd) && (int)cd == _co))));
        var s = _q.Trim().ToLowerInvariant();
        if (s != "")
            r = r.Where(x => x is JsonObject o && o.Any(kv => kv.Value is JsonValue jv && jv.TryGetValue<string>(out var sv) && sv.ToLowerInvariant().Contains(s)));
        return r.ToList();
    }

    protected override void View(U u)
    {
        if (_meta == null) return;
        var companies = _meta.Rows("companies");
        var sub = AllCompanies
            ? "Snipe-IT · every company"
            : $"Snipe-IT · {string.Join(", ", companies.Select(c => c.Txt("name")))}{(CanWrite ? "" : " · view only")}";

        u.Header("Assets", sub, "lucide:box",
            IsAdmin ? U.Btn("Link devices", () => _ = OpenLinkWizard(), "lucide:link") : null,
            U.Btn("Scan", OpenScanModal, "lucide:qr-code"),
            CanWrite && _tab is not ("people" or "catalogue" or "sims")
                ? (_tab is "overview" or "hardware"
                    ? U.Primary("New asset", OpenNewAsset, "lucide:plus")
                    : U.Primary("New", () => OpenNewStock(_tab), "lucide:plus"))
                : null);

        u.Tabs(_tab, t =>
        {
            if (t == _tab) return;
            _tab = t; _q = ""; _filter = ""; _sel = null;
            _ = Reload();
        }, TabsList);

        if (companies.Count > 1 && _tab != "catalogue")
        {
            var chips = new List<(string id, string label)> { ("0", "All companies") };
            foreach (var c in companies) chips.Add((c.Txt("id"), c.Txt("name")));
            u.Add(U.Chips(_co.ToString(), id => { int.TryParse(id, out _co); Redraw(); }, chips));
        }

        if (_tab == "overview") { DrawOverview(u); return; }
        if (_tab == "catalogue") { DrawCatalogue(u); return; }

        // Toolbar
        var filterChips = new List<Control>();
        if (_tab == "sims")
        {
            filterChips.Add(U.Chips(_filter == "" ? "all" : _filter, id => { _filter = id == "all" ? "" : id; Redraw(); },
                new[] { ("all", "All"), ("Active", "Active"), ("Spare", "Spare"), ("Suspended", "Suspended"), ("Lost", "Lost") }));
        }
        else if (_tab == "hardware")
        {
            filterChips.Add(U.Chips(_filter == "" ? "all" : _filter, id => { _filter = id == "all" ? "" : id; Redraw(); },
                new[] { ("all", "All"), ("deployed", "Assigned"), ("deployable", "Ready"), ("other", "Other") }));
        }

        Hit exportBtn = null!;
        exportBtn = IoKinds.Contains(_tab)
            ? U.Small("Export", () => ShowExportMenu(exportBtn, _tab, _sel?.ToList()), "lucide:download")
            : null!;

        var iaq = u.Search("ia-q", "Search name, tag, serial, person…", _q, s => { _q = s; Redraw(); }, 220, 0.15);
        iaq.SizeFlagsHorizontal = SizeFlags.ExpandFill;
        var iaView = Parts.Seg(new (string, string, string?)[]
        {
            ("cards", "Cards", "lucide:layout-grid"),
            ("table", "List", "lucide:list"),
        }, ViewMode, m => { Local.Set("ia.view", m); Redraw(); });
        u.Bar(
            iaq,
            IoKinds.Contains(_tab) ? exportBtn : null,
            _tab is "hardware" or "sims"
                ? U.Small("Select", () => { _sel = _sel == null ? new HashSet<int>() : null; Redraw(); }, "lucide:check-square", _sel != null ? "primary" : "")
                : null,
            iaView,
            U.Icon("lucide:refresh-cw", "Reload from Snipe-IT", () => _ = RefreshKinds(_tab), 32));

        if (filterChips.Count > 0) u.Row(filterChips.ToArray());

        if (_sel != null)
        {
            var sel = _sel;
            var curRows = _tab == "sims" ? Scoped("sims") : Scoped("hardware");
            u.Panel("", "", p =>
            {
                p.Row(
                    U.T($"{sel.Count} selected", 13.5f, 700),
                    U.Small("All / none", () =>
                    {
                        var allIds = curRows.Select(r => r.Num("id")).ToList();
                        if (sel.Count == allIds.Count) sel.Clear();
                        else _sel = new HashSet<int>(allIds);
                        Redraw();
                    }),
                    _tab == "hardware" && sel.Count > 0
                        ? U.Small("Print labels", () => _ = OpenLabelModal(sel.ToList()), "lucide:printer", "primary")
                        : null,
                    CanWrite && sel.Count > 0
                        ? U.Small("Mark audited", () => _ = AuditSelected(sel.ToList()), "lucide:check")
                        : null,
                    U.Small("Done", () => { _sel = null; Redraw(); }));
            });
        }

        if (!_lists.ContainsKey(_tab)) { u.Faint("Loading…"); return; }

        if (_tab == "hardware") DrawHardwareList(u);
        else if (_tab is "accessories" or "consumables" or "components") DrawStockList(u, _tab);
        else if (_tab == "licenses") DrawLicensesList(u);
        else if (_tab == "sims") DrawSimsList(u);
        else if (_tab == "people") DrawPeopleList(u);
    }

    async Task AuditSelected(List<int> ids)
    {
        var arr = new JsonArray(ids.Select(x => (JsonNode)x).ToArray());
        var (r, err, _) = await Api.Call("POST", "/api/assets/audit", new JsonObject { ["ids"] = arr });
        if (err != "") Overlay.I.Toast(err, true);
        else Overlay.I.Toast($"{r.Num("audited")} marked audited");
        await RefreshKinds(_tab);
    }

    void DrawOverview(U u)
    {
        if (_ov == null) { u.Faint("Loading…"); return; }
        if (_ov.Txt("error") is { Length: > 0 } err) { u.Empty("Couldn't load", err, "lucide:triangle-alert"); return; }
        var c = _ov["counts"];
        var ovItems = new (string label, string value, string tone)[]
        {
            ("Assets", $"{c.Num("assets")}", ""),
            ("Assigned", $"{c.Num("deployed")}", "ok"),
            ("Ready to give", $"{c.Num("ready")}", ""),
            ("Broken / archived", $"{c.Num("broken")}", c.Num("broken") > 0 ? "warn" : ""),
            ("Audit due", $"{c.Num("audit_due")}", c.Num("audit_due") > 0 ? "warn" : ""),
            ("Warranty ends ≤90 d", $"{c.Num("warranty_90")}", c.Num("warranty_90") > 0 ? "warn" : ""),
            ("Licences", $"{c.Num("licenses")}", ""),
            ("Low stock", $"{c.Num("low_stock")}", c.Num("low_stock") > 0 ? "warn" : ""),
            ("People", $"{c.Num("people")}", ""),
        };
        var ovGrid = new AutoGrid(165, 10);
        foreach (var (lbl, val, tone) in ovItems)
        {
            var tc = U.Tone(tone);
            var bg = tc is Color col ? Tokens.Mix(P.Card, col, 0.08f) : P.Glass;
            var bd = tc is Color b ? Tokens.With(b, 0.45f) : P.Line;
            var kv = K.V(3);
            kv.AddChild(K.Text(lbl.ToUpperInvariant(), 11, P.Muted, 700).Ellipsis());
            kv.AddChild(K.Text(val, 24, tc ?? P.Text, 800).Ellipsis());
            ovGrid.AddChild(K.Panel(K.Box(bg, 12, bd, 1, 14, 12), kv));
        }
        u.Add(ovGrid);

        u.Row(
            U.Small("Assets →", () => { _tab = "hardware"; _ = Reload(); }),
            U.Small("Licences →", () => { _tab = "licenses"; _ = Reload(); }),
            U.Small("Accessories →", () => { _tab = "accessories"; _ = Reload(); }),
            U.Small("People →", () => { _tab = "people"; _ = Reload(); }));

        u.Cols(new[] { 1f, 1f },
            left => left.Panel("By category", "", p =>
            {
                var pairs = new List<(string, string)>();
                foreach (var x in _ov.List("by_category"))
                    if (x is JsonArray a && a.Count >= 2) pairs.Add((a[0]?.ToString() ?? "", a[1]?.ToString() ?? "0"));
                if (pairs.Count == 0) p.Faint("No data.");
                else p.Kv(pairs.ToArray());
            }),
            right => right.Panel("By company", "", p =>
            {
                var pairs = new List<(string, string)>();
                foreach (var x in _ov.List("by_company"))
                    if (x is JsonArray a && a.Count >= 2) pairs.Add((a[0]?.ToString() ?? "", a[1]?.ToString() ?? "0"));
                if (pairs.Count == 0) p.Faint("No data.");
                else p.Kv(pairs.ToArray());
            }));
    }

    void ToggleSel(int id)
    {
        if (_sel == null) return;
        if (!_sel.Remove(id)) _sel.Add(id);
        Redraw();
    }

    void DrawHardwareList(U u)
    {
        var rows = Scoped("hardware")
            .Where(a => _filter == "" || (_filter == "other" ? a.Txt("status_meta") is not ("deployed" or "deployable") : a.Txt("status_meta") == _filter))
            .ToList();
        if (rows.Count == 0)
        {
            var ev = K.V(0);
            new U(ev, this).Empty("No assets here yet.", "", "lucide:inbox");
            u.Add(K.Panel(Parts.GlassBox(12), ev));
            return;
        }
        var companiesCount = _meta.Rows("companies").Count;

        if (ViewMode == "table")
        {
            u.Table("ia-hw", rows, new[]
            {
                new Col("Tag", a => (_sel != null ? (_sel.Contains(a.Num("id")) ? "☑ " : "☐ ") : "") + a.Txt("tag"), W: 120, Weight: 600),
                new Col("Name", a => a.Txt("name") is { Length: > 0 } nm ? nm : a.Txt("model"), Flex: 2),
                new Col("Serial", a => a.Txt("serial"), Flex: 1),
                new Col("Status", a => U.Badge(a.Txt("status"), StatusTone(a.Txt("status_meta"))), W: 130),
                new Col("With", a => a.Txt("assigned"), Flex: 1),
                new Col("Company", a => a.Txt("company"), Flex: 1),
            }, a => { int id = a.Num("id"); if (_sel != null) ToggleSel(id); else _ = OpenAssetDrawer(id, a); });
        }
        else
        {
            u.Items(rows, (i, a) =>
            {
                int id = a.Num("id");
                bool picked = _sel?.Contains(id) ?? false;
                var title = a.Txt("name") is { Length: > 0 } nm ? nm : a.Txt("model");
                var sub = Fmt.Join(a.Txt("tag"), a.Txt("model"), a.Txt("serial"));
                var assigned = a.Txt("assigned");
                i.Item(
                    (picked ? "☑ " : _sel != null ? "☐ " : "") + title,
                    sub,
                    null,
                    () => { if (_sel != null) ToggleSel(id); else _ = OpenAssetDrawer(id, a); },
                    U.Badge(a.Txt("status"), StatusTone(a.Txt("status_meta"))),
                    assigned != "" ? U.M("→ " + assigned, 12) : null,
                    _co == 0 && companiesCount > 1 && a.Txt("company") != "" ? U.M(a.Txt("company"), 11.5f) : null);
            });
        }
        u.Faint($"{rows.Count} item{(rows.Count == 1 ? "" : "s")}");
    }

    void DrawStockList(U u, string kind)
    {
        var rows = Scoped(kind);
        if (rows.Count == 0)
        {
            var ev = K.V(0);
            new U(ev, this).Empty($"No {kind} here yet.", "", "lucide:inbox");
            u.Add(K.Panel(Parts.GlassBox(12), ev));
            return;
        }

        if (ViewMode == "table")
        {
            u.Table($"ia-{kind}", rows, new[]
            {
                new Col("Name", x => x.Txt("name"), Flex: 2, Weight: 600),
                new Col("Category", x => x.Txt("category"), Flex: 1),
                new Col("Left", x => $"{x.Num("remaining")} / {x.Num("qty")}", W: 100, Right: true),
                new Col("Location", x => x.Txt("location"), Flex: 1),
                new Col("Company", x => x.Txt("company"), Flex: 1),
            }, x => OpenStockDrawer(kind, x));
        }
        else
        {
            u.Items(rows, (i, x) =>
            {
                var rem = x.Num("remaining");
                var qty = x.Num("qty");
                var tone = x.IsOn("low") ? "warn" : rem > 0 ? "ok" : "crit";
                i.Item(x.Txt("name"), Fmt.Join(x.Txt("category"), x.Txt("manufacturer"), x.Txt("location")), null,
                    () => OpenStockDrawer(kind, x),
                    U.Badge($"{rem} of {qty} left", tone));
            });
        }
        u.Faint($"{rows.Count} item{(rows.Count == 1 ? "" : "s")}");
    }

    void DrawLicensesList(U u)
    {
        var rows = Scoped("licenses");
        if (rows.Count == 0)
        {
            var ev = K.V(0);
            new U(ev, this).Empty("No licences here yet.", "", "lucide:inbox");
            u.Add(K.Panel(Parts.GlassBox(12), ev));
            return;
        }

        if (ViewMode == "table")
        {
            u.Table("ia-lic", rows, new[]
            {
                new Col("Name", x => x.Txt("name"), Flex: 2, Weight: 600),
                new Col("Seats free", x => $"{x.Num("free")} / {x.Num("seats")}", W: 110, Right: true),
                new Col("Expires", x => Day10(x.Txt("expires")), W: 120),
                new Col("Company", x => x.Txt("company"), Flex: 1),
            }, x => OpenStockDrawer("licenses", x));
        }
        else
        {
            u.Items(rows, (i, x) =>
            {
                var free = x.Num("free");
                var seats = x.Num("seats");
                var exp = x.Txt("expires");
                var daysLeft = x["days_left"] != null ? x.Num("days_left") : (int?)null;
                var tone = daysLeft is < 0 ? "crit" : free > 0 ? "ok" : "warn";
                i.Item(x.Txt("name"), Fmt.Join(x.Txt("manufacturer"), x.Txt("category"), exp != "" ? "expires " + Day10(exp) : ""), null,
                    () => OpenStockDrawer("licenses", x),
                    U.Badge($"{free} of {seats} free", tone));
            });
        }
        u.Faint($"{rows.Count} item{(rows.Count == 1 ? "" : "s")}");
    }

    void DrawSimsList(U u)
    {
        var rows = Scoped("sims").Where(x => _filter == "" || x.Txt("status") == _filter).ToList();
        if (rows.Count == 0) u.Empty("No SIM cards in your companies.", "", "lucide:inbox");
        else if (ViewMode == "table")
        {
            u.Table("ia-sims", rows, new[]
            {
                new Col("Number", x => (_sel != null ? (_sel.Contains(x.Num("id")) ? "☑ " : "☐ ") : "") + x.Txt("number"), W: 150, Weight: 600),
                new Col("Carrier", x => x.Txt("carrier"), W: 110),
                new Col("Plan", x => x.Txt("plan"), Flex: 1),
                new Col("Status", x => U.Badge(x.Txt("status"), SimTone(x.Txt("status"))), W: 110),
                new Col("With", x => x.Txt("assigned_name") is { Length: > 0 } an ? an : x.Txt("device"), Flex: 1),
                new Col("Company", x => x.Txt("company"), Flex: 1),
            }, x => { int id = x.Num("id"); if (_sel != null) ToggleSel(id); else OpenSimDrawer(x); });
        }
        else
        {
            u.Items(rows, (i, x) =>
            {
                int id = x.Num("id");
                bool picked = _sel?.Contains(id) ?? false;
                var title = x.Txt("number") is { Length: > 0 } nm ? nm : x.Txt("asset_tag");
                var holder = x.Txt("assigned_name") is { Length: > 0 } an ? an : x.Txt("device");
                i.Item(
                    (picked ? "☑ " : _sel != null ? "☐ " : "") + title,
                    Fmt.Join(x.Txt("carrier"), x.Txt("plan"), x.Txt("data_pack"), x.Txt("asset_tag")),
                    null,
                    () => { if (_sel != null) ToggleSel(id); else OpenSimDrawer(x); },
                    U.Badge(x.Txt("status"), SimTone(x.Txt("status"))),
                    holder != "" ? U.M("→ " + holder, 12) : null);
            });
        }
        if (rows.Count > 0) u.Faint($"{rows.Count} item{(rows.Count == 1 ? "" : "s")}");

        if (_unlinkedLines.Count > 0)
        {
            u.Panel($"Phone-bill lines not in the inventory ({_unlinkedLines.Count})", "", p =>
            {
                p.Items(_unlinkedLines, (i, l) =>
                {
                    int lineId = l.Num("line_id");
                    var num = l.Txt("number");
                    i.Item(num, Fmt.Join(l.Txt("carrier"), l.Txt("plan"), l.Txt("assigned_to")), null, null,
                        CanWrite && _canBill
                            ? U.Small("Add to inventory", () => Form.Open($"Add {num} to the inventory", CoField(), "Add SIM", async v =>
                            {
                                var body = new JsonObject();
                                if (TryInt(v, "company_id", out var cid)) body["company_id"] = cid;
                                var (_, err, _) = await Api.Call("POST", $"/api/assets/sims/link/{lineId}", body);
                                if (err != "") return err;
                                Overlay.I.Toast("SIM added");
                                await RefreshKinds("sims", "hardware");
                                return "";
                            }, 460))
                            : null);
                });
            });
        }
    }

    void DrawPeopleList(U u)
    {
        var rows = Scoped("people");
        if (rows.Count == 0)
        {
            var ev = K.V(0);
            new U(ev, this).Empty("Nobody in your companies is in Snipe-IT yet.", "", "lucide:inbox");
            u.Add(K.Panel(Parts.GlassBox(12), ev));
            return;
        }

        if (ViewMode == "table")
        {
            u.Table("ia-people", rows, new[]
            {
                new Col("Name", p => p.Txt("name"), Flex: 2, Weight: 600),
                new Col("Login", p => p.Txt("username"), Flex: 1),
                new Col("Department", p => p.Txt("department"), Flex: 1),
                new Col("Assets", p => p.Num("assets"), W: 80, Right: true),
                new Col("Company", p => p.Txt("company"), Flex: 1),
            }, p => _ = OpenPersonDrawer(p));
        }
        else
        {
            u.Items(rows, (i, p) =>
            {
                var assets = p.Num("assets");
                var licenses = p.Num("licenses");
                i.Item(p.Txt("name"), Fmt.Join(p.Txt("username"), p.Txt("title"), p.Txt("department")), null,
                    () => _ = OpenPersonDrawer(p),
                    assets > 0 ? U.Badge($"{assets} asset{(assets == 1 ? "" : "s")}", "info") : null,
                    licenses > 0 ? U.M($"{licenses} licence(s)", 12) : null);
            });
        }
        u.Faint($"{rows.Count} item{(rows.Count == 1 ? "" : "s")}");
    }

    void DrawCatalogue(U u)
    {
        if (_meta == null) return;
        var secs = new[] { ("models", "Models"), ("categories", "Categories"), ("manufacturers", "Manufacturers"), ("suppliers", "Suppliers"), ("locations", "Locations") };
        var catQ = u.Search("ia-cat-q", "Search…", _catQ, s => { _catQ = s; Redraw(); }, 180, 0.15);
        catQ.SizeFlagsHorizontal = SizeFlags.ExpandFill;
        u.Bar(
            U.Chips(_catSec, s => { _catSec = s; Redraw(); }, secs),
            catQ,
            CanWrite ? U.Primary("Add", OpenCatalogueAdd, "lucide:plus") : null);
        u.Faint("Models, categories, manufacturers and suppliers are shared by every company." + (_catSec == "locations" && !AllCompanies ? " You see your own locations." : ""));

        List<(int id, string name, string sub)> rows = _catSec switch
        {
            "models" => _meta.Rows("models").Select(m => (m.Num("id"), m.Txt("name"), Fmt.Join(m.Txt("manufacturer"), m.Txt("category"), m.Txt("model_number")))).ToList(),
            "categories" => _meta.Rows("categories").Select(c => (c.Num("id"), c.Txt("name"), c.Txt("type"))).ToList(),
            "locations" => _meta.Rows("locations").Select(l => (l.Num("id"), l.Txt("name"), Fmt.Join(l.Txt("parent"), l.Txt("city"), $"{l.Num("assets")} assets"))).ToList(),
            _ => _meta.Rows(_catSec).Select(x => (x.Num("id"), x.Txt("name"), "")).ToList(),
        };
        var s = _catQ.Trim().ToLowerInvariant();
        if (s != "") rows = rows.Where(r => $"{r.name} {r.sub}".ToLowerInvariant().Contains(s)).ToList();

        if (rows.Count == 0) { u.Empty("Nothing here", "", "lucide:inbox"); return; }
        var sec = _catSec;
        u.Items(rows.Select(r => new JsonObject { ["id"] = r.id, ["name"] = r.name, ["sub"] = r.sub }), (i, r) =>
        {
            int id = r.Num("id");
            var name = r.Txt("name");
            i.Item(name, r.Txt("sub"), null, null,
                CanCatDelete ? U.Icon("lucide:trash-2", "Delete", () => Ask($"Delete {name}?", "Snipe-IT refuses if anything still uses it.", "Delete", async () =>
                {
                    if (await Do($"/api/assets/catalogue/{sec}/{id}/delete", new JsonObject(), "Deleted", "POST", false))
                        await RefreshKinds("meta");
                }), 30) : null);
        });
    }

    void OpenCatalogueAdd()
    {
        var sec = _catSec;
        switch (sec)
        {
            case "models":
                Form.Open("New model", new[]
                {
                    F.Text("name", "Model name", "", "e.g. Latitude 5440").Req(),
                    F.Select("category_id", "Category", CatOpts("asset")).Req(),
                    F.Select("manufacturer_id", "Manufacturer", WithEmpty(MakerOpts())),
                    F.Text("model_number", "Model number"),
                    F.Text("eol", "End of life (months)"),
                }, "Add", v => PostCatalogue("models", v, "category_id", "manufacturer_id", "eol"), 500);
                break;
            case "categories":
                var types = new[] { ("asset", "asset"), ("accessory", "accessory"), ("consumable", "consumable"), ("component", "component"), ("license", "licence") };
                Form.Open("New category", new[]
                {
                    F.Text("name", "Name").Req(),
                    F.Select("category_type", "Used for", types, "asset").Req(),
                }, "Add", v => PostCatalogue("categories", v), 460);
                break;
            case "manufacturers":
                Form.Open("New manufacturer", new[]
                {
                    F.Text("name", "Name").Req(),
                    F.Text("url", "Website"),
                    F.Text("support_phone", "Support phone"),
                    F.Text("support_email", "Support e-mail"),
                }, "Add", v => PostCatalogue("manufacturers", v), 480);
                break;
            case "suppliers":
                Form.Open("New supplier", new[]
                {
                    F.Text("name", "Name").Req(),
                    F.Text("contact", "Contact person"),
                    F.Text("phone", "Phone"),
                    F.Text("email", "E-mail"),
                    F.Text("city", "City"),
                    F.Text("country", "Country"),
                }, "Add", v => PostCatalogue("suppliers", v), 500);
                break;
            case "locations":
                var pf = F.Select("parent_id", "Inside", WithEmpty(LocOpts()));
                if (!AllCompanies) pf.Req();
                Form.Open("New location", new[]
                {
                    F.Text("name", "Name").Req(),
                    pf,
                    F.Text("city", "City"),
                    F.Text("country", "Country"),
                }, "Add", v => PostCatalogue("locations", v, "parent_id"), 480);
                break;
        }
    }

    async Task<string> PostCatalogue(string kind, JsonObject v, params string[] intKeys)
    {
        var body = new JsonObject();
        foreach (var kv in v)
        {
            if (intKeys.Contains(kv.Key))
            {
                if (TryInt(v, kv.Key, out var n) && n > 0) body[kv.Key] = n;
            }
            else if (kv.Value != null) body[kv.Key] = kv.Value.DeepClone();
        }
        var (_, err, _) = await Api.Call("POST", $"/api/assets/catalogue/{kind}", body);
        if (err != "") return err;
        Overlay.I.Toast("Added");
        await RefreshKinds("meta");
        return "";
    }
}

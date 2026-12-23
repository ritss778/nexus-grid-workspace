// IT & admin consoles (web: consoles/Console.tsx): lock/unlock gate, overview, cards/table lists, detail drawer, actions and activity log.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Shell;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Pages;

[Route("/consoles/*")]
public partial class ConsolePage : Live
{
    protected override string Title => _spec?.Title ?? "Console";
    protected override string HeadIcon => _spec != null ? $"lucide:{_spec.Icon}" : "lucide:terminal";
    protected override double Every => 0;

    CSpec? _spec;
    string _area = "", _lvl = "none", _tab = "", _q = "", _actQ = "", _actWho = "";
    bool _unlocked, _stateLoaded, _live = true;
    int _flt, _sort, _grp;
    string _mode = "cards";
    DateTime _stamp = DateTime.MinValue;
    string _stateErr = "", _viewErr = "";
    JsonNode? _ovData, _viewData;
    List<JsonNode>? _audit;
    readonly Dictionary<string, bool> _over = new();
    readonly HashSet<string> _picked = new();
    double _pollT;

    public string EmbeddedArea = "";
    public bool Embedded;

    string AreaKey => EmbeddedArea != "" ? EmbeddedArea : Id;
    string VKey => $"nexus-v-{_area}-{_tab}";
    bool CanDo(CAction a) => Rank(_lvl) >= Rank(a.Need);
    bool CanDoNeed(string need) => Rank(_lvl) >= Rank(need);

    protected override async Task Load()
    {
        _area = AreaKey;
        if (_area == "cctv") { Go?.Invoke("/cctv"); return; }
        _spec = SpecOf(_area);
        if (_spec != null && Embedded && _area == "mdm")
        {
            _spec = new CSpec
            {
                Area = _spec.Area, Title = "Windows PCs", Sub = "Fleet + MeshCentral · PCs, policies, software, scripts, remote control",
                Icon = _spec.Icon, Color = _spec.Color, Group = _spec.Group, Overview = _spec.Overview, Views = _spec.Views, Web = _spec.Web,
            };
        }
        _lvl = Api.Me?["consoles"]?[_area]?.Txt("level") is { Length: > 0 } lv ? lv : "none";
        if (_spec == null || _lvl == "none") { _stateLoaded = true; return; }

        if (_tab == "")
        {
            var qv = Q("v");
            _tab = qv != "" ? qv : (_spec.Overview != null ? "overview" : _spec.Views[0].Key);
            _q = Q("q");
        }
        _mode = Local.Get(VKey + "-mode", "cards");
        _live = Local.Get(VKey + "-live", "1") != "0";

        _stateErr = "";
        if (!_stateLoaded || !_unlocked)
        {
            if (_area == "nexusmdm") { _unlocked = true; _stateLoaded = true; }
            else
            {
                var (st, err, _) = await Api.Call("GET", $"/api/console/{_area}/state");
                if (err != "") { _stateErr = err; _stateLoaded = true; return; }
                _unlocked = st.IsOn("unlocked");
                _stateLoaded = true;
            }
        }
        if (!_unlocked) return;

        // Remember recently opened consoles
        try
        {
            var cur = JsonNode.Parse(Local.Get("nexus-recent-consoles", "[]")) as JsonArray ?? new JsonArray();
            var list = new List<string> { _area };
            foreach (var x in cur) { var s = x?.ToString() ?? ""; if (s != "" && s != _area) list.Add(s); }
            Local.Set("nexus-recent-consoles", new JsonArray(list.Take(8).Select(x => (JsonNode)x).ToArray()).ToJsonString());
        }
        catch { }

        await LoadCurrentTab();
    }

    async Task LoadCurrentTab(bool quiet = false)
    {
        if (_spec == null || !_unlocked) return;
        if (_tab == "overview" && _spec.Overview != null)
        {
            var (d, err) = await ConsoleCall("GET", _spec.Overview.Route);
            if (err != "") { if (!quiet) _viewErr = err; return; }
            _ovData = d; _viewErr = ""; _stamp = DateTime.Now;
            return;
        }
        if (_tab == "activity")
        {
            var (d, err) = await ConsoleCall("GET", "audit");
            if (err != "") { if (!quiet) _viewErr = err; _audit = new(); return; }
            _audit = d is JsonArray arr ? arr.Where(x => x != null).Select(x => x!).ToList() : new();
            _viewErr = "";
            return;
        }
        var view = _spec.Views.FirstOrDefault(v => v.Key == _tab);
        if (view == null) return;
        if (view.Tree) { _viewData = new JsonObject(); _viewErr = ""; return; }
        if (view.Custom != "" && view.Custom != "chart") { _viewData = new JsonObject(); _viewErr = ""; return; }
        var (vd, verr) = await ConsoleCall("GET", view.Route(new JsonObject()));
        if (verr != "") { if (!quiet) _viewErr = verr; return; }
        _viewData = vd; _viewErr = ""; _over.Clear(); _stamp = DateTime.Now;
    }

    async Task<(JsonNode? data, string err)> ConsoleCall(string method, string route, JsonNode? body = null)
    {
        var (d, err, st) = await Api.Call(method, $"/api/console/{_area}/{route}", body);
        if (st == 423)
        {
            _unlocked = false;
            Overlay.I.Toast("Locked — confirm your password again.");
            Redraw();
        }
        return (d, err);
    }

    public override void _Process(double delta)
    {
        base._Process(delta);
        if (!_unlocked || !_live || _spec == null || !Loaded) return;
        if (_tab == "activity" || _spec.Views.FirstOrDefault(v => v.Key == _tab) is { Tree: true } or { Custom.Length: > 0 }) return;
        _pollT += delta;
        if (_pollT < 15) return;
        _pollT = 0;
        if (Overlay.I.Any || GetViewport().GuiGetFocusOwner() is LineEdit or TextEdit || !IsVisibleInTree() || ShellView.Covered) return;
        _ = PollQuiet();
    }

    async Task PollQuiet()
    {
        await LoadCurrentTab(true);
        if (IsInstanceValid(this)) Redraw();
    }

    void SwitchTab(string key)
    {
        _tab = key; _q = ""; _flt = 0; _sort = 0; _grp = 0; _picked.Clear(); _viewErr = ""; _viewData = null;
        _mode = Local.Get(VKey + "-mode", "cards");
        _live = Local.Get(VKey + "-live", "1") != "0";
        if (_spec?.Views.FirstOrDefault(v => v.Key == key) is { Custom: "tree" } or { Tree: true }) { _treeLoaded = false; }
        _ = ReloadTab();
    }

    async Task ReloadTab()
    {
        await LoadCurrentTab();
        if (IsInstanceValid(this)) Redraw();
    }

    protected override void View(U u)
    {
        if (_spec == null || _lvl == "none")
        {
            u.Header("Console not available", "You don't have access to this console.", "lucide:lock");
            var ev = K.V(0);
            new U(ev, this).Empty("Console not available", "You don't have access to this console.", "lucide:lock");
            u.Add(K.Panel(Parts.GlassBox(12), ev));
            return;
        }
        if (_stateErr != "")
        {
            u.Header(_spec.Title, _spec.Sub, $"lucide:{_spec.Icon}");
            var ev = K.V(0);
            new U(ev, this).Empty("Could not load console", _stateErr, "lucide:triangle-alert", U.Small("Try again", () => { _stateLoaded = false; _ = Reload(); }, "lucide:refresh-cw"));
            u.Add(K.Panel(Parts.GlassBox(12), ev));
            return;
        }
        if (!_unlocked)
        {
            u.Header(_spec.Title, _spec.Sub, $"lucide:{_spec.Icon}");
            u.Panel("Confirm your password to unlock", _spec.Title, p =>
            {
                p.Text("This console is protected. Confirm your password to unlock all control centres for a short period.");
                var f = new JsonObject();
                p.Fields(f, F.Secret("password", "Password", "Your account password").Req());
                p.Row(
                    U.Primary("Unlock", () => _ = DoUnlock(f), "lucide:unlock"),
                    U.Btn("Cancel", () => Back()));
            });
            return;
        }
        if (_area == "nexusmdm")
        {
            u.Header(_spec.Title, _spec.Sub, $"lucide:{_spec.Icon}");
            u.Note("NEXUS-GRID-MDM runs in the Unified MDM view.", "info", U.Small("Open in the browser", () => OpenWeb("/consoles/mdm?os=android&src=nexus"), "lucide:external-link"));
            return;
        }

        // Header
        u.Header(_spec.Title, $"{_spec.Sub} · {_lvl}", $"lucide:{_spec.Icon}",
            U.Small("Lock", () => _ = LockNow(), "lucide:lock"));

        // Sections (first row of tabs)
        var secs = new List<(string name, string icon, List<CView> views)>();
        foreach (var v in _spec.Views)
        {
            var nm = v.Section != "" ? v.Section : v.Label;
            var s = secs.FindIndex(x => x.name == nm);
            if (s >= 0) secs[s].views.Add(v);
            else secs.Add((nm, v.Icon != "" ? v.Icon : _spec.Icon, new List<CView> { v }));
        }
        var curSecIdx = secs.FindIndex(s => s.views.Any(v => v.Key == _tab));

        var tabItems = new List<(string id, string label, string? icon)>();
        if (_spec.Overview != null) tabItems.Add(("overview", "Overview", "lucide:layout-dashboard"));
        foreach (var s in secs) tabItems.Add((s.views[0].Key, s.views.Count > 1 ? $"{s.name} ({s.views.Count})" : s.name, $"lucide:{s.icon}"));
        tabItems.Add(("activity", "Activity", "lucide:history"));
        var activeTop = _tab == "overview" ? "overview" : _tab == "activity" ? "activity" : curSecIdx >= 0 ? secs[curSecIdx].views[0].Key : _tab;
        u.Tabs(activeTop, SwitchTab, tabItems.ToArray());

        if (curSecIdx >= 0 && secs[curSecIdx].views.Count > 1)
        {
            var subItems = secs[curSecIdx].views.Select(v => (v.Key, v.Label)).ToArray();
            u.Add(U.Seg(_tab, SwitchTab, subItems));
        }

        if (_tab == "overview" && _spec.Overview != null) { DrawOverview(u, _spec); return; }
        if (_tab == "activity") { DrawActivity(u); return; }
        var view = _spec.Views.FirstOrDefault(v => v.Key == _tab);
        if (view == null) return;

        if (view.Custom != "" && view.Custom != "chart")
        {
            switch (view.Custom)
            {
                case "scripts": DrawScripts(u); break;
                case "power": DrawPower(u); break;
                case "playback": DrawPlayback(u); break;
                case "adadvanced": DrawAdAdvanced(u); break;
                case "gpo": DrawGpo(u); break;
                case "enrol-windows": DrawEnrolWindows(u); break;
                case "enrol-android": DrawEnrolAndroid(u); break;
                case "enrol-vpn": DrawEnrolVpn(u); break;
                default: u.Empty("View not available", "Open this console in the browser.", "lucide:external-link", U.Small("Open in the browser", () => OpenWeb($"/consoles/{_area}?v={view.Key}"))); break;
            }
            return;
        }
        if (view.Tree) { DrawTree(u, view); return; }
        DrawListView(u, _spec, view);
    }

    async Task DoUnlock(JsonObject f)
    {
        var pw = f.Txt("password");
        if (pw == "") { Overlay.I.Toast("Enter your password.", true); return; }
        var (_, err, _) = await Api.Call("POST", "/api/console/unlock", new JsonObject { ["password"] = pw });
        if (err != "") { Overlay.I.Toast(err, true); return; }
        _unlocked = true;
        await LoadCurrentTab();
        if (IsInstanceValid(this)) Redraw();
    }

    async Task LockNow()
    {
        await Api.Call("POST", "/api/console/lock", new JsonObject());
        _unlocked = false;
        Redraw();
    }

    // ---- Overview ----
    void DrawOverview(U u, CSpec spec)
    {
        if (_viewErr != "") { u.Empty("Could not load overview", _viewErr, "lucide:triangle-alert", U.Small("Try again", () => _ = ReloadTab(), "lucide:refresh-cw")); return; }
        if (_ovData == null) { u.Faint("Loading…"); return; }
        var sec = Math.Max(0, (int)Math.Round((DateTime.Now - _stamp).TotalSeconds));
        var ago = sec < 2 ? "just now" : sec < 60 ? $"{sec} s ago" : $"{Math.Round(sec / 60.0)} min ago";
        u.Bar(U.Badge($"Live · updated {ago}", "ok"), U.Icon("lucide:refresh-cw", "Refresh", () => _ = ReloadTab(), 30));

        var tiles = spec.Overview!.Tiles(_ovData);
        u.Tiles(tiles.Select((t, i) => U.Tile(t.label, t.value, t.tone, "", t.go != "" ? () => SwitchTab(t.go) : null, i + 1)));

        // Quick actions
        var acts = spec.Views.SelectMany(v => (v.Toolbar ?? new()).Where(CanDo).Select(a => (v, a))).ToList();
        var pages = spec.Views.Where(v => v.Custom != "" && v.Custom != "chart").ToList();
        var web = spec.Web?.Invoke(_ovData);
        if (acts.Count > 0 || pages.Count > 0 || !string.IsNullOrEmpty(web))
        {
            var chips = new List<Control?> { U.T("Quick actions", 12, 650, P.Muted) };
            foreach (var (v, a) in acts)
            {
                var vv = v; var aa = a;
                chips.Add(U.Small(aa.Label, () => { SwitchTab(vv.Key); OpenAction(spec, vv, aa, new List<JsonNode>()); }, aa.Icon != "" ? $"lucide:{aa.Icon}" : "lucide:play"));
            }
            foreach (var pv in pages)
            {
                var pk = pv.Key;
                chips.Add(U.Small(pv.Label, () => SwitchTab(pk), pv.Icon != "" ? $"lucide:{pv.Icon}" : "lucide:arrow-right"));
            }
            if (!string.IsNullOrEmpty(web))
                chips.Add(U.Small("Original web console", () => OpenWeb(web), "lucide:external-link"));
            u.Row(chips.ToArray());
        }

        var lists = spec.Overview.Lists?.Invoke(_ovData) ?? new();
        if (lists.Count > 0)
        {
            var panels = lists.Select(l => u.PanelOf(l.title, $"{l.rows.Count}", p =>
            {
                if (l.rows.Count == 0) { p.Faint("Nothing here."); return; }
                bool numeric = l.rows.Count > 1 && l.rows.All(r => Regex.IsMatch(r.right, @"^\s*[\d.,]+\s*$"));
                if (numeric)
                {
                    var bars = l.rows.Take(14).Select(r =>
                    {
                        double.TryParse(Regex.Replace(r.right, @"[^0-9.]", ""), System.Globalization.NumberStyles.Any, System.Globalization.CultureInfo.InvariantCulture, out var val);
                        return (r.left, val, r.right);
                    }).ToList();
                    p.Bars(bars);
                }
                else
                {
                    foreach (var r in l.rows.Take(14))
                        p.Item(r.left, "", null, null, r.tone != "" ? U.Badge(r.right, r.tone) : U.T(r.right, 13, 600));
                }
            })).ToList();
            u.Grid(320, panels);
        }
    }

    // ---- List View (Cards & Table) ----
    void DrawListView(U u, CSpec spec, CView view)
    {
        if (_viewErr != "") { u.Empty("Could not load list", _viewErr, "lucide:triangle-alert", U.Small("Try again", () => _ = ReloadTab(), "lucide:refresh-cw")); return; }
        var items = _viewData != null ? view.Pick(_viewData) : new List<JsonNode>();
        var filterFn = _flt > 0 && view.Filters != null && _flt - 1 < view.Filters.Count ? view.Filters[_flt - 1].fn : null;
        var ql = _q.Trim().ToLowerInvariant();
        var filtered = items.Where(it => (filterFn == null || filterFn(it)) && (ql == "" || it.ToJsonString().ToLowerInvariant().Contains(ql))).ToList();
        if (_sort > 0 && view.Sorts != null && _sort - 1 < view.Sorts.Count)
        {
            var cmp = view.Sorts[_sort - 1].cmp;
            filtered.Sort((a, b) => cmp(a, b));
        }
        var groupFn = _grp > 0 && view.GroupBy != null && _grp - 1 < view.GroupBy.Count ? view.GroupBy[_grp - 1].fn : null;
        var groups = groupFn == null
            ? new List<(string name, List<JsonNode> rows)> { ("", filtered) }
            : filtered.GroupBy(it => { var k = groupFn(it); return k != "" ? k : "Other"; }).OrderByDescending(g => g.Count()).Select(g => (g.Key, g.ToList())).ToList();

        var multi = (view.Actions ?? new()).Where(a => a.Multi && CanDo(a)).ToList();

        // Toolbar
        var cq = u.Search("cq", $"Search {view.Label.ToLowerInvariant()}…", _q, s => { _q = s; Redraw(); }, 220);
        cq.SizeFlagsHorizontal = SizeFlags.ExpandFill;
        var tb = new List<Control?>
        {
            cq
        };
        if (view.Sorts != null && view.Sorts.Count > 0)
        {
            var opts = new List<(string, string)> { ("0", "Default order") };
            for (int i = 0; i < view.Sorts.Count; i++) opts.Add(((i + 1).ToString(), view.Sorts[i].label));
            tb.Add(U.Select(_sort.ToString(), opts, v => { int.TryParse(v, out _sort); Redraw(); }, 160));
        }
        if (view.GroupBy != null && view.GroupBy.Count > 0)
        {
            var opts = new List<(string, string)> { ("0", "No grouping") };
            for (int i = 0; i < view.GroupBy.Count; i++) opts.Add(((i + 1).ToString(), $"By {view.GroupBy[i].label.ToLowerInvariant()}"));
            tb.Add(U.Select(_grp.ToString(), opts, v => { int.TryParse(v, out _grp); Redraw(); }, 160));
        }
        if (view.Filters != null && view.Filters.Count > 0)
        {
            var fOpts = new List<(string, string)> { ("0", "All") };
            for (int i = 0; i < view.Filters.Count; i++)
            {
                var fn = view.Filters[i].fn;
                fOpts.Add(((i + 1).ToString(), $"{view.Filters[i].label} {(_viewData != null ? items.Count(fn) : 0)}"));
            }
            tb.Add(U.Chips(_flt.ToString(), v => { int.TryParse(v, out _flt); Redraw(); }, fOpts));
        }
        tb.Add(U.M(_viewData != null ? $"{filtered.Count} of {items.Count}" : ""));
        if (_picked.Count > 0)
        {
            foreach (var a in multi)
            {
                var act = a;
                tb.Add(U.Small($"{act.Label} ({_picked.Count})", () => OpenAction(spec, view, act, items.Where(it => _picked.Contains(view.Id(it))).ToList()), act.Icon != "" ? $"lucide:{act.Icon}" : "", act.Danger ? "danger" : ""));
            }
            tb.Add(U.Small("Clear selection", () => { _picked.Clear(); Redraw(); }));
        }
        foreach (var a in (view.Toolbar ?? new()).Where(CanDo))
        {
            var act = a;
            tb.Add(U.Primary(act.Label, () => OpenAction(spec, view, act, new List<JsonNode>()), act.Icon != "" ? $"lucide:{act.Icon}" : ""));
        }
        if (!view.Tree && view.Map == null)
        {
            tb.Add(Parts.Seg(new (string, string, string?)[]
            {
                ("cards", "Cards", "lucide:layout-grid"),
                ("table", "Table", "lucide:list"),
            }, _mode, m => { _mode = m; Local.Set(VKey + "-mode", m); Redraw(); }));
        }
        if (!view.Tree && filtered.Count > 0)
        {
            tb.Add(U.Icon("lucide:download", "Download as CSV (Excel)", () => ExportCsv(spec, view, filtered), 32));
        }
        tb.Add(U.Switch(_live, v => { _live = v; Local.Set(VKey + "-live", v ? "1" : "0"); Redraw(); }));
        tb.Add(U.M("Live"));
        if (_stamp != DateTime.MinValue) tb.Add(U.M(_stamp.ToString("HH:mm:ss")));
        tb.Add(U.Icon("lucide:refresh-cw", "Refresh", () => _ = ReloadTab(), 32));
        u.Row(tb.ToArray());

        if (view.Map != null)
        {
            DrawMapView(u, view, filtered);
            return;
        }
        if (_viewData == null) { u.Faint("Loading…"); return; }
        if (filtered.Count == 0)
        {
            var ev = K.V(0);
            new U(ev, this).Empty(view.Empty != "" ? view.Empty : "Nothing to show.");
            u.Add(K.Panel(Parts.GlassBox(12), ev));
            return;
        }

        if (_mode == "table")
        {
            foreach (var (gname, rows) in groups)
            {
                if (gname != "") u.H(gname, $"{rows.Count}");
                var cols = new List<Col>();
                if (multi.Count > 0)
                {
                    cols.Add(new Col("", r =>
                    {
                        var id = view.Id(r);
                        bool on = _picked.Contains(id);
                        return U.Small(on ? "✓" : "○", () => { if (!on) _picked.Add(id); else _picked.Remove(id); Redraw(); });
                    }, W: 44));
                }
                cols.Add(new Col("Name", r => view.Title(r) != "" ? view.Title(r) : "—", Flex: 2, Weight: 600));
                if (view.Status != null)
                {
                    cols.Add(new Col("Status", r => view.Status(r) is { } st ? U.Badge(st.text, st.tone) : U.M("—"), W: 120));
                }
                foreach (var f in (view.Fields ?? new()).Take(6))
                {
                    var fld = f;
                    cols.Add(new Col(fld.Label, r => FmtVal(fld.Get(r), fld.Fmt)));
                }
                cols.Add(new Col("", r =>
                {
                    var qa = (view.Actions ?? new()).Where(a => CanDo(a) && (a.When == null || a.When(r)) && !a.Danger && !a.Multi).Take(3).ToList();
                    return U.RowOf(qa.Select(a => U.Icon(a.Icon != "" ? $"lucide:{a.Icon}" : "lucide:play", a.Label, () => OpenAction(spec, view, a, new List<JsonNode> { r }), 28)).ToArray());
                }, W: 110, Right: true));
                u.Table($"{_area}-{view.Key}-{gname}", rows, cols.ToArray(), r => OpenDetail(spec, view, r, filtered));
            }
            return;
        }

        // Cards mode
        foreach (var (gname, rows) in groups)
        {
            if (gname != "") u.H(gname, $"{rows.Count}");
            u.Grid(300, rows.Take(300).Select(it =>
            {
                var id = view.Id(it);
                var st = view.Status?.Invoke(it);
                var m = view.Meter?.Invoke(it);
                var badges = view.Badges?.Invoke(it) ?? new();
                var tgs = (view.Toggles ?? new()).Where(t => t.When == null || t.When(it)).ToList();
                var avail = (view.Actions ?? new()).Where(a => CanDo(a) && (a.When == null || a.When(it))).ToList();
                var marked = avail.Where(a => a.Quick).ToList();
                var qa = (marked.Count > 0 ? marked : avail.Where(a => !a.Danger && !a.Multi).Take(2).ToList()).Take(3).ToList();

                return u.Card(c =>
                {
                    var topRight = new List<Control?>();
                    if (st != null) topRight.Add(U.Badge(st.Value.text, st.Value.tone));
                    var head = K.H(8);
                    if (multi.Count > 0)
                    {
                        bool on = _picked.Contains(id);
                        head.AddChild(U.Small(on ? "✓" : "○", () => { if (!on) _picked.Add(id); else _picked.Remove(id); Redraw(); }));
                    }
                    var ic = view.IconOf?.Invoke(it)?.ToLowerInvariant() ?? (view.Icon != "" ? view.Icon : spec.Icon);
                    head.AddChild(Icons.Rect($"lucide:{ic}", 18, P.Accent));
                    var titleBox = K.V(1); titleBox.SizeFlagsHorizontal = SizeFlags.ExpandFill;
                    titleBox.AddChild(K.Text(view.Title(it) != "" ? view.Title(it) : "—", 14, P.Text, 650).Ellipsis());
                    var sub = view.Subtitle?.Invoke(it) ?? "";
                    if (sub != "") titleBox.AddChild(K.Text(sub, 12, P.Muted).Ellipsis());
                    head.AddChild(titleBox);
                    foreach (var tr in topRight) if (tr != null) head.AddChild(tr);
                    c.Add(head);

                    if (badges.Count > 0) c.Row(badges.Select(b => U.Badge(b.text, b.tone)).ToArray());
                    if (m != null) c.Progress("", m.Value.pct, m.Value.label, m.Value.pct > 90 ? "crit" : m.Value.pct > 75 ? "warn" : "accent");

                    var flds = (view.Fields ?? new()).Where(f => f.Fmt != "img").Take(8).ToList();
                    if (flds.Count > 0) c.Kv(flds.Select(f => (f.Label, FmtVal(f.Get(it), f.Fmt))).ToArray());

                    if (tgs.Count > 0 || qa.Count > 0)
                    {
                        var foot = new List<Control?>();
                        foreach (var t in tgs)
                        {
                            var tg = t;
                            bool canTg = CanDoNeed(tg.Need);
                            bool curVal = _over.TryGetValue($"{tg.Label}:{id}", out var ov) ? ov : tg.On(it);
                            if (canTg) foot.Add(U.Switch(curVal, nv => _ = FlipToggle(tg, it, id, view.Title(it), nv)));
                            foot.Add(U.M(tg.Label, 12));
                        }
                        foreach (var a in qa)
                        {
                            var act = a;
                            foot.Add(U.Small(act.Label, () => OpenAction(spec, view, act, new List<JsonNode> { it }), act.Icon != "" ? $"lucide:{act.Icon}" : "lucide:play", act.Danger ? "danger" : ""));
                        }
                        c.Row(foot.ToArray());
                    }
                }, () => OpenDetail(spec, view, it, filtered), _picked.Contains(id) ? "accent" : "");
            }));
            if (rows.Count > 300) u.Faint($"Showing first 300 of {rows.Count} — use search or switch to Table view to see more.");
        }
    }

    async Task FlipToggle(CToggle t, JsonNode it, string id, string title, bool nv)
    {
        if (!nv && t.ConfirmOff != "")
        {
            Ask(t.Label, t.ConfirmOff.Replace("{name}", title), "Switch off", async () => await DoToggle(t, it, id, title, false));
            return;
        }
        await DoToggle(t, it, id, title, nv);
    }

    async Task DoToggle(CToggle t, JsonNode it, string id, string title, bool nv)
    {
        var k = $"{t.Label}:{id}";
        _over[k] = nv; Redraw();
        var (_, err) = await ConsoleCall("POST", t.Route, t.Body(it, nv));
        if (err != "") { _over.Remove(k); Overlay.I.Toast(err, true); Redraw(); return; }
        Overlay.I.Toast($"{title} · {t.Label} {(nv ? "on" : "off")}");
    }

    void ExportCsv(CSpec spec, CView view, List<JsonNode> rows)
    {
        var outRows = new List<List<object?>>();
        var head = new List<object?> { "Name", "Details" };
        if (view.Status != null) head.Add("Status");
        foreach (var f in view.Fields ?? new()) head.Add(f.Label);
        outRows.Add(head);
        foreach (var it in rows)
        {
            var r = new List<object?> { CsvClean(view.Title(it)), CsvClean(view.Subtitle?.Invoke(it) ?? "") };
            if (view.Status != null) r.Add(CsvClean(view.Status(it)?.text ?? ""));
            foreach (var f in view.Fields ?? new()) r.Add(CsvClean(FmtVal(f.Get(it), f.Fmt)));
            outRows.Add(r);
        }
        SaveCsv(CleanFile($"{spec.Title} - {view.Label} - {Fmt.Iso(DateTime.Today)}.csv"), outRows);
    }

    // ---- Detail Drawer ----
    void OpenDetail(CSpec spec, CView view, JsonNode item, List<JsonNode>? list = null)
    {
        JsonNode? more = null;
        var openPanels = new Dictionary<string, (bool open, JsonNode? data, string err)>();
        var idx = list != null ? list.FindIndex(x => view.Id(x) == view.Id(item)) : -1;
        Action redraw = () => { };

        var acts = (view.Actions ?? new()).Where(a => CanDo(a) && (a.When == null || a.When(item))).ToList();
        var footBtns = acts.Select(a =>
        {
            var act = a;
            return (Control)U.Small(act.Label, () => OpenAction(spec, view, act, new List<JsonNode> { item }), act.Icon != "" ? $"lucide:{act.Icon}" : "", act.Danger ? "danger" : "");
        }).ToArray();

        redraw = Drawer(view.Title(item), view.Subtitle?.Invoke(item) ?? "", du =>
        {
            var nav = new List<Control?>();
            if (list != null && list.Count > 1 && idx >= 0)
            {
                nav.Add(U.Icon("lucide:chevron-left", "Previous", () => { if (idx > 0) { CloseDrawer(); OpenDetail(spec, view, list[idx - 1], list); } }, 28));
                nav.Add(U.M($"{idx + 1} / {list.Count}"));
                nav.Add(U.Icon("lucide:chevron-right", "Next", () => { if (idx < list.Count - 1) { CloseDrawer(); OpenDetail(spec, view, list[idx + 1], list); } }, 28));
            }
            var all = new JsonObject();
            if (item is JsonObject io) foreach (var kv in io) all[kv.Key] = kv.Value?.DeepClone();
            if (more is JsonObject mo) foreach (var kv in mo) all[kv.Key] = kv.Value?.DeepClone();

            nav.Add(U.Small("Copy all", () =>
            {
                var lines = new List<string> { view.Title(item), view.Subtitle?.Invoke(item) ?? "", "" };
                FlattenKv(all, "", lines);
                Copy(string.Join("\n", lines), "Details copied");
            }, "lucide:copy"));
            du.Row(nav.ToArray());

            if (view.Status?.Invoke(item) is { } st) du.Row(U.Badge(st.text, st.tone));
            foreach (var t in (view.Toggles ?? new()).Where(t => t.When == null || t.When(item)))
            {
                var tg = t;
                var id = view.Id(item);
                bool canTg = CanDoNeed(tg.Need);
                bool curVal = _over.TryGetValue($"{tg.Label}:{id}", out var ov) ? ov : tg.On(item);
                du.Row(canTg ? U.Switch(curVal, nv => _ = FlipToggle(tg, item, id, view.Title(item), nv)) : U.M(curVal ? "On" : "Off"), U.T(tg.Label, 13));
            }

            if (view.Fields != null && view.Fields.Count > 0)
            {
                var kvs = new List<(string, string)>();
                foreach (var f in view.Fields)
                {
                    if (f.Fmt == "img")
                    {
                        var url = f.Get(all)?.ToString() ?? "";
                        if (url.StartsWith("data:image/")) du.Add(U.M(f.Label));
                    }
                    else kvs.Add((f.Label, FmtVal(f.Get(all), f.Fmt)));
                }
                if (kvs.Count > 0) du.Kv(kvs.ToArray());
            }

            foreach (var pn in view.Panels ?? new())
            {
                var route = pn.Route(item);
                if (string.IsNullOrEmpty(route)) continue;
                var pTitle = pn.Title;
                if (!openPanels.TryGetValue(pTitle, out var ps)) ps = (false, null, "");
                du.Panel(pTitle, ps.open ? "loaded" : "closed", pu =>
                {
                    if (!ps.open)
                    {
                        pu.Add(U.Small("Load", () =>
                        {
                            openPanels[pTitle] = (true, null, "");
                            redraw();
                            _ = LoadDetailPanel(pTitle, route, pn, openPanels, redraw);
                        }, "lucide:chevron-down"));
                        return;
                    }
                    if (ps.err != "") { pu.Note(ps.err, "crit"); return; }
                    if (ps.data == null) { pu.Faint("Loading…"); return; }
                    if (ps.data is JsonArray arr)
                    {
                        var rows = arr.Where(x => x != null).Select(x => x!).ToList();
                        if (rows.Count == 0) { pu.Faint("Empty."); return; }
                        var cols = pn.Cols ?? (rows[0] is JsonObject o0 ? o0.Where(kv => kv.Value is not JsonObject and not JsonArray).Take(6).Select(kv => kv.Key).ToArray() : Array.Empty<string>());
                        pu.Table($"dp-{pTitle}", rows, cols.Select(c => new Col(c.Replace("_", " "), r => FmtVal(r?[c]))).ToArray());
                    }
                    else if (ps.data is JsonObject po) DrawKv(pu, po, 0);
                });
            }

            du.H("All details");
            DrawKv(du, all, 0);
            if (view.Detail != "" && more == null) du.Faint("Loading more details…");
            du.Faint($"{spec.Title} · {view.Label}");
        }, 620, footBtns);

        if (view.Detail != "")
        {
            _ = LoadDetailMore(view, item, m => { more = m; redraw(); });
        }
    }

    async Task LoadDetailMore(CView view, JsonNode item, Action<JsonNode> done)
    {
        var prm = view.DetailParam != null ? view.DetailParam(item) : new Dictionary<string, string> { ["id"] = view.Id(item) };
        var qs = string.Join("&", prm.Select(kv => $"{Uri.EscapeDataString(kv.Key)}={Uri.EscapeDataString(kv.Value)}"));
        var (d, err) = await ConsoleCall("GET", $"{view.Detail}?{qs}");
        done(err == "" && d != null ? d : new JsonObject());
    }

    async Task LoadDetailPanel(string title, string route, CPanel pn, Dictionary<string, (bool, JsonNode?, string)> state, Action redraw)
    {
        var (d, err) = await ConsoleCall("GET", route);
        state[title] = (true, err == "" ? (pn.Pick != null ? pn.Pick(d) : d) : null, err);
        redraw();
    }

    static void FlattenKv(JsonObject o, string pre, List<string> outLines)
    {
        foreach (var kv in o)
        {
            if (kv.Value == null || Regex.IsMatch(kv.Key, "pass|secret|token|key$", RegexOptions.IgnoreCase)) continue;
            if (kv.Value is JsonObject sub) FlattenKv(sub, pre + kv.Key + ".", outLines);
            else if (kv.Value is JsonArray arr) outLines.Add($"{pre}{kv.Key}: {string.Join(", ", arr.Select(x => x?.ToString() ?? ""))}");
            else if (kv.Value.ToString() != "") outLines.Add($"{pre}{kv.Key}: {kv.Value}");
        }
    }

    static void DrawKv(U u, JsonObject obj, int depth)
    {
        var kvs = new List<(string, string)>();
        foreach (var (k, v) in obj)
        {
            if (v == null || Regex.IsMatch(k, "pass|secret|token|key$", RegexOptions.IgnoreCase)) continue;
            if (v is JsonArray arr && arr.Count == 0) continue;
            var label = Regex.Replace(k.Replace("_", " "), "([a-z])([A-Z])", "$1 $2");
            if (v is JsonArray a && a.Count > 0 && a[0] is JsonObject)
            {
                u.H($"{label} · {a.Count}");
                u.Table($"kv-{k}", a.Where(x => x != null).Select(x => x!).Take(40).ToList(),
                    (a[0] as JsonObject)!.Where(x => x.Value is not JsonObject and not JsonArray).Take(6).Select(x => new Col(x.Key, r => r.Txt(x.Key))).ToArray());
                continue;
            }
            if (v is JsonObject sub)
            {
                if (depth < 1) { u.H(label); DrawKv(u, sub, depth + 1); }
                continue;
            }
            var s = v.ToString();
            if (s == "") continue;
            string? fmt = Regex.IsMatch(k, "(^|_)(seen|last|created|updated|uploaded|at|time|enrolled|started|finished|boot|lastboot|expiry|first)$|At$", RegexOptions.IgnoreCase) && v is JsonValue j1 && j1.TryGetValue<double>(out var n1) && n1 > 1e9 ? "epoch"
                : Regex.IsMatch(k, "(bytes|size|memory|mem_total|total|used|free|available|allocated)$", RegexOptions.IgnoreCase) && v is JsonValue j2 && j2.TryGetValue<double>(out var n2) && n2 > 1e6 ? "bytes"
                : Regex.IsMatch(k, "(uptime|_s)$", RegexOptions.IgnoreCase) && v is JsonValue j3 && j3.TryGetValue<double>(out _) ? "secs"
                : v is JsonValue jb && jb.TryGetValue<bool>(out _) ? "bool"
                : v is JsonArray ? "list" : null;
            kvs.Add((label, FmtVal(v, fmt)));
        }
        if (kvs.Count > 0) u.Kv(kvs.ToArray());
    }

    // ---- Action Runner ----
    void OpenAction(CSpec spec, CView view, CAction action, List<JsonNode> items)
    {
        if (action.Go != null && items.Count > 0) { Go?.Invoke(action.Go(items[0])); return; }
        if (action.Custom == "adpassword" && items.Count > 0) { OpenPasswordReset(items[0], () => _ = ReloadTab()); return; }
        if (action.Custom == "aduser") { OpenUserWizard("", () => _ = ReloadTab()); return; }

        var it = items.FirstOrDefault();
        var targets = items.Count > 0 ? items : new List<JsonNode> { new JsonObject() };

        async Task<string> Exec(JsonObject form, string typed = "")
        {
            JsonNode? last = null;
            int fail = 0; string firstErr = "";
            foreach (var t in targets)
            {
                var body = action.Body != null ? action.Body(t, form) : CopyObj(form);
                if (action.Confirm == "type") body["confirm"] = typed;
                if (action.Route == "") { last = new JsonObject(); continue; }
                var (r, err) = await ConsoleCall("POST", action.Route, body);
                if (err != "") { fail++; if (firstErr == "") firstErr = err; }
                else last = r;
            }
            if (fail > 0)
            {
                return targets.Count == 1 ? firstErr : $"{targets.Count - fail} of {targets.Count} done — {fail} failed: {firstErr}";
            }
            var url = action.Open?.Invoke(last, it);
            if (!string.IsNullOrEmpty(url))
            {
                if (url.StartsWith("http://") || url.StartsWith("https://")) Native.Launch.External(url);
                else OpenWeb(url);
            }
            var dl = last?["download"] as JsonObject;
            if (dl != null && dl.Txt("b64") != "")
            {
                try
                {
                    var bytes = Convert.FromBase64String(dl.Txt("b64"));
                    var dir = System.IO.Path.Combine(System.Environment.GetFolderPath(System.Environment.SpecialFolder.UserProfile), "Downloads");
                    System.IO.Directory.CreateDirectory(dir);
                    var path = System.IO.Path.Combine(dir, CleanFile(dl.Txt("name", "download.bin")));
                    System.IO.File.WriteAllBytes(path, bytes);
                    Overlay.I.Toast($"Saved in Downloads: {System.IO.Path.GetFileName(path)}");
                }
                catch { Overlay.I.Toast("Could not save downloaded file.", true); }
            }
            var msg = last.Txt("message");
            Overlay.I.Toast(msg != "" ? msg : $"{action.Label} — done{(targets.Count > 1 ? $" for {targets.Count}" : "")}.");
            _picked.Clear();
            CloseDrawer();
            await LoadCurrentTab();
            if (IsInstanceValid(this)) Redraw();
            return "";
        }

        if ((action.Form == null || action.Form.Count == 0) && action.Confirm == "")
        {
            _ = Exec(new JsonObject());
            return;
        }
        if (action.Form == null || action.Form.Count == 0)
        {
            if (action.Confirm == "type" && it != null && action.ConfirmName != null)
            {
                var nm = action.ConfirmName(it);
                Form.Open(action.Label, new[]
                {
                    F.Info($"{action.Label} {nm}?{(action.Danger ? " This cannot be undone." : "")}"),
                    F.Text("confirm", $"Type “{nm}” to confirm").Req(),
                }, action.Label, v =>
                {
                    if (v.Txt("confirm").Trim() != nm) return Task.FromResult($"Please type “{nm}” exactly.");
                    return Exec(new JsonObject(), v.Txt("confirm").Trim());
                }, 480, "", action.Danger);
                return;
            }
            var label = items.Count > 1 ? $"{items.Count} items" : (it != null && action.ConfirmName != null ? action.ConfirmName(it) : "");
            Ask(action.Label, $"{action.Label} {label}?{(action.Danger ? " This cannot be undone." : "")}", action.Label, async () =>
            {
                var e = await Exec(new JsonObject());
                if (e != "") Overlay.I.Toast(e, true);
            }, action.Danger);
            return;
        }

        // Form dialog (load suggestions lazily if needed)
        _ = OpenActionFormAsync(action, it, items.Count, Exec);
    }

    async Task OpenActionFormAsync(CAction action, JsonNode? it, int count, Func<JsonObject, string, Task<string>> exec)
    {
        var suggData = new Dictionary<string, List<(string id, string label)>>();
        foreach (var f in action.Form ?? new())
        {
            if (f.Suggest != null && !suggData.ContainsKey(f.Key))
            {
                var (d, err) = await ConsoleCall("GET", f.Suggest.Route);
                if (err == "")
                {
                    suggData[f.Key] = f.Suggest.Pick(d).Select(x => (f.Suggest.Value(x), f.Suggest.Sub != null && f.Suggest.Sub(x) != "" ? $"{f.Suggest.Label(x)} · {f.Suggest.Sub(x)}" : f.Suggest.Label(x))).ToList();
                }
                else suggData[f.Key] = new();
            }
        }

        var fields = new List<FormField>();
        if (count > 1) fields.Add(F.Info($"For {count} selected items."));
        foreach (var f in action.Form ?? new())
        {
            var initVal = f.InitData != null ? f.InitData(_viewData) : f.Init != null ? f.Init(it) : (f.Type == "checkbox" ? false : "");
            FormField ff;
            if (f.Type == "textarea") ff = F.Area(f.Key, f.Label, initVal?.ToString() ?? "", f.Placeholder);
            else if (f.Type == "password") ff = F.Secret(f.Key, f.Label, f.Placeholder);
            else if (f.Type == "checkbox") ff = F.Check(f.Key, f.Label, initVal is bool b ? b : initVal?.ToString()?.ToLowerInvariant() == "true");
            else if (f.Type == "number")
            {
                double.TryParse(initVal?.ToString() ?? "0", System.Globalization.NumberStyles.Any, System.Globalization.CultureInfo.InvariantCulture, out var num);
                ff = F.Num(f.Key, f.Label, num, f.Placeholder);
            }
            else if (f.Type == "select")
            {
                var opts = new List<(string id, string label)> { ("", "— pick —") };
                if (f.Options != null) opts.AddRange(f.Options(_viewData, it));
                ff = F.Select(f.Key, f.Label, opts, initVal?.ToString() ?? "");
            }
            else if (f.Suggest != null && suggData.TryGetValue(f.Key, out var sopts) && sopts.Count > 0)
            {
                ff = F.Select(f.Key, f.Label, new[] { ("", "— pick —") }.Concat(sopts), initVal?.ToString() ?? "");
            }
            else ff = F.Text(f.Key, f.Label, initVal?.ToString() ?? "", f.Placeholder);
            if (f.Required) ff.Req();
            if (f.Hint != "") ff.Note(f.Hint);
            fields.Add(ff);
        }

        Form.Open(action.Label, fields.ToArray(), action.Label, v => exec(v, ""), fields.Count >= 3 ? 600 : 520, "", action.Danger);
    }

    // ---- Activity Tab ----
    void DrawActivity(U u)
    {
        if (_audit == null) { u.Faint("Loading…"); return; }
        var people = _audit.Select(r => r.Txt("actor")).Where(s => s != "").Distinct().OrderBy(s => s).ToList();
        var ql = _actQ.Trim().ToLowerInvariant();
        var shown = _audit.Where(r => (_actWho == "" || r.Txt("actor") == _actWho) && (ql == "" || r.ToJsonString().ToLowerInvariant().Contains(ql))).ToList();
        string ToneOf(string a) => Regex.IsMatch(a, "delete|remove|disable|stop|kill|expire|reset|off|cancel|unlink|purge", RegexOptions.IgnoreCase) ? "crit"
            : Regex.IsMatch(a, @"create|add|new|enable|start|upload|register|link|on\b|approve", RegexOptions.IgnoreCase) ? "ok" : "info";
        string Nice(string a) { var p = a.Split('.'); var s = p.Length > 1 ? string.Join(" ", p.Skip(1)).Replace("_", " ").Replace("/", " ") : a; return s != "" ? s : a; }

        u.Panel("Changes made through this console", $"{_audit.Count} since the console engine started · the full history is in Manage → Sessions & audit", p =>
        {
            var bar = new List<Control?> { p.Search("actq", "Search changes…", _actQ, s => { _actQ = s; Redraw(); }, 240) };
            if (people.Count > 1) bar.Add(U.Select(_actWho, new[] { ("", "Everyone") }.Concat(people.Select(x => (x, x))), v => { _actWho = v; Redraw(); }, 180));
            p.Row(bar.ToArray());
            if (shown.Count == 0) { p.Faint($"No changes{(_actQ != "" || _actWho != "" ? " match" : " yet")}."); return; }
            var byDay = shown.GroupBy(r => r.Txt("ts").Length >= 10 ? r.Txt("ts")[..10] : "—");
            var today = Fmt.Iso(DateTime.Today);
            foreach (var g in byDay)
            {
                var dayTitle = g.Key == today ? "Today" : Fmt.D(g.Key) is DateTime gdt ? gdt.ToString(gdt.Year == DateTime.Now.Year ? "MMM d" : "MMM d, yyyy", System.Globalization.CultureInfo.InvariantCulture) : g.Key;
                p.Add(K.Pad(0, 6, 0, 2, K.Text(dayTitle.ToUpperInvariant(), 11.5f, P.Muted, 700)));
                p.Timeline(g.Take(200).Select(r =>
                {
                    var ts = r.Txt("ts");
                    var hhmm = ts.Length >= 16 ? ts[11..16] : "";
                    var extras = (r as JsonObject ?? new()).Where(kv => kv.Key is not ("ts" or "actor" or "ip" or "action" or "target")).Take(3)
                        .Select(kv => $"{kv.Key}: {(kv.Value is JsonObject or JsonArray ? kv.Value.ToJsonString() : kv.Value?.ToString() ?? "")}").ToList();
                    var sub = Fmt.Join(r.Txt("target"), r.Txt("actor"), r.Txt("ip"), string.Join(" · ", extras));
                    return (Nice(r.Txt("action")), sub, hhmm, ToneOf(r.Txt("action")));
                }));
            }
        });
    }
}

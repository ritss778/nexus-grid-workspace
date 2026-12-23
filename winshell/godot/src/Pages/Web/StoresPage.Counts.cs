// Stores & inventory (Counts tab, Movements tab and Stores admin tab).
using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Shell;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Pages;

public partial class StoresPage
{
    void ViewCounts(U u)
    {
        if (_openCount != null) { ViewOpenCount(u, _openCount); return; }

        if (MineStores.Count > 0)
        {
            u.Panel("Start stock count", "Snapshot expected quantities and count by bin", p =>
            {
                var storeOpts = MineStores.Select(s => (s.Num("id").ToString(), $"{s.Txt("name")} ({s.Txt("code")})")).ToList();
                var catOpts = new List<(string id, string label)> { ("", "All categories") };
                foreach (var c in Categories) catOpts.Add((c, c));
                p.Row(
                    U.Select(_countStoreId.ToString(), storeOpts, id => { if (int.TryParse(id, out var n)) _countStoreId = n; Redraw(); }, 220),
                    U.Select(_countCategory, catOpts, id => { _countCategory = id; Redraw(); }, 200),
                    U.Primary(_startingCount ? "Starting…" : "Start count", () => _ = StartNewCount(), "lucide:clipboard-check", !_startingCount && _countStoreId > 0));
            });
        }

        u.Panel("Stock counts", $"{_countsList.Count}", p =>
        {
            if (!_countsLoaded && _countsList.Count == 0) { p.Faint("Loading counts…"); return; }
            p.Items(_countsList, (i, c) =>
            {
                var cid = c.Num("id");
                var sub = Fmt.Join(c.Txt("scope", "All categories"), $"By {c.Txt("created_by")}", FmtDt(c.Txt("created_at")));
                i.Item($"Count #{cid} · {c.Txt("store")}", sub, null, () => _ = LoadCountDetail(cid),
                    U.Badge(c.Txt("status"), CountTone(c.Txt("status"))),
                    U.T($"{c.Num("lines_counted")}/{c.Num("lines_total")}", 13.5f, 700),
                    U.M("counted", 12));
            }, "No stock counts yet.");
        });
    }

    void ViewOpenCount(U u, JsonNode oc)
    {
        var status = oc.Txt("status");
        var cid = oc.Num("id");
        var lines = oc.Rows("lines");
        var total = oc.Num("lines_total");
        var counted = oc.Num("lines_counted");
        var pct = total > 0 ? Math.Min(100, (double)counted / total * 100) : 0;

        u.Panel($"Count #{cid} · {oc.Txt("store")}", $"{oc.Txt("scope", "All categories")} · Started by {oc.Txt("created_by")} on {FmtDt(oc.Txt("created_at"))}", p =>
        {
            var saveLbl = U.M(status == "open" ? (_countSaveState switch { "saving" => "Saving…", "saved" => "Saved", "err" => "Save error", _ => "" }) : "", 12.5f);
            _redrawCountStatus = () =>
            {
                if (GodotObject.IsInstanceValid(saveLbl))
                    saveLbl.Text = _countSaveState switch { "saving" => "Saving…", "saved" => "Saved", "err" => "Save error", _ => "" };
            };

            p.Progress($"Counted {counted} of {total} items", pct, $"{Math.Round(pct)}%", status == "closed" ? "ok" : "accent");

            if (status == "open")
            {
                p.Row(
                    U.Primary("Close and post differences", () =>
                    {
                        var diffs = lines.Count(l => l["diff"] != null && Math.Abs(l.Dbl("diff")) > 1e-9);
                        Ask("Close and post differences",
                            $"Close count #{cid} for {oc.Txt("store")} and post {diffs} difference(s) to the stock ledger?",
                            "Close and post differences", () => RunCountClose(false), false);
                    }, "lucide:check", !_countClosing),
                    U.Btn("Cancel count", () =>
                    {
                        Ask("Cancel stock count",
                            $"Cancel count #{cid} for {oc.Txt("store")}? No stock levels will be changed.",
                            "Cancel count", () => RunCountClose(true), true);
                    }, "lucide:x", "danger", !_countClosing),
                    saveLbl);
            }

            if (_countLoading) { p.Faint("Loading lines…"); return; }
            if (lines.Count == 0) { p.Faint("No items in this count scope."); return; }

            foreach (var ln in lines)
            {
                var itemId = ln.Num("item_id");
                var expected = ln.Dbl("expected");
                var unit = ln.Txt("unit");
                var diffLbl = U.T("", 12.5f, 700);
                void PaintDiff(JsonNode node)
                {
                    if (node["diff"] == null) { diffLbl.Text = ""; return; }
                    var df = node.Dbl("diff");
                    diffLbl.Text = $"Diff: {(df > 0 ? "+" : "")}{FmtQty(df)} {unit}";
                    diffLbl.LabelSettings.FontColor = df < 0 ? Tokens.P.Crit : Tokens.P.Ok;
                }
                PaintDiff(ln);

                p.Add(p.Card(c =>
                {
                    var curStr = ln["counted"] == null ? "" : ln.Dbl("counted").ToString(CultureInfo.InvariantCulture);
                    var inBox = Form.Box(new Field1("—", 14, curStr));
                    inBox.Editable = status == "open";
                    inBox.CustomMinimumSize = new Vector2(96, 36);
                    inBox.TextChanged += raw =>
                    {
                        if (status != "open") return;
                        var trimmed = raw.Trim();
                        double? val = null;
                        if (trimmed != "")
                        {
                            if (!double.TryParse(trimmed.Replace(',', '.'), NumberStyles.Float, CultureInfo.InvariantCulture, out var parsed) || parsed < 0) return;
                            val = parsed;
                        }
                        if (ln is JsonObject obj)
                        {
                            obj["counted"] = val.HasValue ? JsonValue.Create(val.Value) : null;
                            obj["diff"] = val.HasValue ? JsonValue.Create(Math.Round((val.Value - expected) * 10000) / 10000) : null;
                        }
                        if (oc is JsonObject oObj)
                            oObj["lines_counted"] = lines.Count(x => x["counted"] != null);
                        PaintDiff(ln);
                        _pendingCount[itemId.ToString()] = val;
                        _countSaveState = "saving";
                        _redrawCountStatus?.Invoke();
                        ScheduleCountFlush(cid);
                    };

                    c.Bar(
                        U.RowOf(ln.Txt("bin") is { Length: > 0 } bn ? U.Badge($"Bin {bn}", "info") : null, U.T(ln.Txt("name"), 14, 650)),
                        inBox, U.M(unit, 12.5f));
                    c.Row(U.M(Fmt.Join(ln.Txt("sku"), $"Expected: {FmtQty(expected)} {unit}"), 12), diffLbl);
                }));
            }
        },
        U.Small("All counts", () =>
        {
            _ = LeaveOpenCount();
        }, "lucide:arrow-left"),
        U.Badge(status, CountTone(status)));
    }

    async Task LeaveOpenCount()
    {
        if (_openCount != null && _openCount.Txt("status") == "open")
            await FlushCountChanges(_openCount.Num("id"));
        _openCount = null;
        await LoadCounts();
        Redraw();
    }

    void ScheduleCountFlush(int cid)
    {
        _pendingCountCid = cid;
        if (_countTimer == null || !IsInstanceValid(_countTimer))
        {
            _countTimer = new Godot.Timer { OneShot = true, WaitTime = 0.45 };
            _countTimer.Timeout += () => { _ = FlushCountChanges(_pendingCountCid); };
            AddChild(_countTimer);
        }
        _countTimer.Stop();
        _countTimer.Start();
    }

    async Task FlushCountChanges(int cid)
    {
        _countTimer?.Stop();
        if (_pendingCount.Count == 0) return;
        var patch = new JsonObject();
        foreach (var kv in _pendingCount)
            patch[kv.Key] = kv.Value.HasValue ? JsonValue.Create(kv.Value.Value) : null;
        _pendingCount.Clear();
        _countSaveState = "saving";
        _redrawCountStatus?.Invoke();
        var (_, err, _) = await Api.Call("PUT", $"/api/stock/counts/{cid}", new JsonObject { ["lines"] = patch });
        if (err != "")
        {
            _countSaveState = "err";
            _redrawCountStatus?.Invoke();
            Overlay.I.Toast(err, true);
            return;
        }
        _countSaveState = "saved";
        _redrawCountStatus?.Invoke();
    }

    async Task LoadCountDetail(int cid)
    {
        _countLoading = true;
        var (d, err, _) = await Api.Call("GET", $"/api/stock/counts/{cid}");
        _countLoading = false;
        if (err != "" || d == null) { Overlay.I.Toast(err != "" ? err : "Could not load count.", true); return; }
        _openCount = d;
        _countSaveState = "";
        _pendingCount.Clear();
        Redraw();
    }

    async Task StartNewCount()
    {
        if (_countStoreId <= 0 || _startingCount) return;
        _startingCount = true;
        Redraw();
        var (res, err, _) = await Api.Call("POST", "/api/stock/counts", new JsonObject
        {
            ["store_id"] = _countStoreId,
            ["category"] = _countCategory,
        });
        _startingCount = false;
        if (err != "") { Overlay.I.Toast(err, true); Redraw(); return; }
        Overlay.I.Toast("Stock count started");
        await LoadCountDetail(res.Num("id"));
    }

    async Task RunCountClose(bool cancel)
    {
        if (_openCount == null || _countClosing) return;
        _countClosing = true;
        var cid = _openCount.Num("id");
        if (!cancel) await FlushCountChanges(cid);
        var body = cancel ? new JsonObject { ["cancel"] = true } : new JsonObject();
        var (res, err, _) = await Api.Call("POST", $"/api/stock/counts/{cid}/close", body);
        _countClosing = false;
        if (err != "") { Overlay.I.Toast(err, true); Redraw(); return; }
        var diffs = res.Num("differences");
        Overlay.I.Toast(cancel ? "Stock count cancelled" : $"Count closed ({diffs} difference{(diffs == 1 ? "" : "s")} posted)");
        _openCount = null;
        await LoadCounts();
        await LoadOverview();
        Redraw();
    }

    void ViewMoves(U u)
    {
        var storeOpts = new List<(string id, string label)> { ("", "All my stores") };
        foreach (var s in MineStores) storeOpts.Add((s.Num("id").ToString(), $"{s.Txt("name")} ({s.Txt("code")})"));
        var kindOpts = new List<(string id, string label)> { ("", "All types") };
        foreach (var kv in Kinds) kindOpts.Add((kv.Key, kv.Value));
        var dayOpts = new List<(string id, string label)>
        {
            ("7", "Last 7 days"), ("30", "Last 30 days"), ("90", "Last 90 days"), ("365", "Last 365 days"),
        };

        var mvSearch = u.Search("st-mv-ref", "Filter by reference…", _mvRef, s => { _mvRef = s; _ = LoadMoves().ContinueWith(_ => Callable.From(Redraw).CallDeferred()); }, 200);
        mvSearch.SizeFlagsHorizontal = SizeFlags.ExpandFill;
        u.Bar(mvSearch,
            U.Select(_mvStore, storeOpts, id => { _mvStore = id; _ = LoadMoves().ContinueWith(_ => Callable.From(Redraw).CallDeferred()); }, 180),
            U.Select(_mvKind, kindOpts, id => { _mvKind = id; _ = LoadMoves().ContinueWith(_ => Callable.From(Redraw).CallDeferred()); }, 160),
            U.Select(_mvDays, dayOpts, id => { _mvDays = id; _ = LoadMoves().ContinueWith(_ => Callable.From(Redraw).CallDeferred()); }, 140));

        if (!_mvLoaded && _mvRows.Count == 0) { u.Faint("Loading movements…"); return; }
        if (_mvRows.Count == 0) { u.Panel("", "", p => p.Empty("No movements match this filter", "Try widening the date range or clearing the store filter.", "lucide:package")); return; }

        u.Table("st-moves", _mvRows, new[]
        {
            new Col("When", r => FmtDt(r.Txt("at")), W: 120),
            new Col("Type", r => U.Badge(r.Txt("kind_label"), MoveTone(r.Txt("kind"))), W: 100),
            new Col("Item", r => r.Txt("sku") is { Length: > 0 } sku ? $"{r.Txt("item")} ({sku})" : r.Txt("item"), Flex: 2, Weight: 600),
            new Col("Store", r => r.Txt("store"), Flex: 1),
            new Col("Qty", r =>
            {
                var qv = r.Dbl("qty");
                return U.T($"{(qv > 0 ? "+" : "")}{FmtQty(qv)} {r.Txt("unit")}", 12.5f, 700, qv >= 0 ? Tokens.P.Ok : Tokens.P.Crit);
            }, W: 100, Right: true),
            new Col("Bal", r => $"{FmtQty(r.Dbl("balance"))} {r.Txt("unit")}", W: 95, Right: true),
            new Col("Ref", r => r.Txt("ref") is { Length: > 0 } rf ? rf : "—", W: 100),
            new Col("Person", r => r.Txt("person") is { Length: > 0 } p ? p : "—", W: 110),
            new Col("By", r => r.Txt("by"), W: 95),
            new Col("Note", r => r.Txt("note") is { Length: > 0 } n ? n : "—", Flex: 1),
        }, r => _ = OpenItemDrawer(r.Num("item_id")), "No movements match this filter", 80, true);
    }

    void ViewStores(U u)
    {
        u.Bar(U.M($"{Stores.Count} store{(Stores.Count == 1 ? "" : "s")}", 13),
            U.Primary("New store", () => OpenStoreDrawer(null), "lucide:plus"));

        if (Stores.Count == 0)
        {
            u.Panel("", "", p => p.Empty("No stores yet", "Click \"New store\" above to set up your first warehouse or store.", "lucide:warehouse"));
            return;
        }

        u.Items(Stores, (i, s) =>
        {
            var divKey = s.Txt("division");
            var divName = divKey != "" ? (Divisions.FirstOrDefault(d => d.key == divKey).name ?? divKey) : "";
            var keepers = s.List("keepers").Select(x => x?.ToString() ?? "").Where(x => x != "").ToList();
            var sub = Fmt.Join(divName, s.Txt("site") is { Length: > 0 } st ? $"Site: {st}" : "",
                $"Keepers: {(keepers.Count > 0 ? string.Join(", ", keepers) : "Admins only")}", s.Txt("notes"));
            i.Item(s.Txt("name"), sub, null, () => OpenStoreDrawer(s),
                U.Badge(s.Txt("code"), "info"),
                U.Badge(s.IsOn("active") ? "Active" : "Inactive", s.IsOn("active") ? "ok" : ""),
                U.Icon("lucide:pencil", "Edit store", () => OpenStoreDrawer(s), 30));
        }, "No stores yet");
    }

    void OpenStoreDrawer(JsonNode? s)
    {
        var siteOpts = new List<(string id, string label)> { ("", "— Any / None —") };
        foreach (var site in Sites) siteOpts.Add((site, site));
        var divOpts = new List<(string id, string label)> { ("", "Choose the division…") };
        foreach (var (key, name) in Divisions) divOpts.Add((key, name));

        var defDiv = s == null ? (Divisions.Count == 1 ? Divisions[0].key : "") : s.Txt("division");
        var defSite = s == null ? (Sites.FirstOrDefault() ?? "") : s.Txt("site");
        var keepers = s != null ? s.List("keepers").Select(x => x?.ToString() ?? "").Where(x => x != "").ToList() : new List<string>();
        var state = new JsonObject
        {
            ["code"] = s.Txt("code"),
            ["site"] = defSite,
            ["division"] = defDiv,
            ["name"] = s.Txt("name"),
            ["keepers"] = new JsonArray(keepers.Select(k => (JsonNode)k).ToArray()),
            ["active"] = s == null || s.IsOn("active"),
            ["notes"] = s.Txt("notes"),
        };

        var fields = new[]
        {
            F.Row(
                F.Text("code", "Code", s.Txt("code"), "e.g. SHJ-MAIN").Req(),
                F.Select("site", "Site", siteOpts, defSite)),
            F.Select("division", "Division", divOpts, defDiv).Req(),
            F.Text("name", "Store name", s.Txt("name"), "e.g. Main warehouse").Req(),
            F.People("keepers", "Storekeepers", "Add storekeeper (min 2 letters)…"),
            F.Check("active", "Active store", s == null || s.IsOn("active")),
            F.Area("notes", "Notes", s.Txt("notes")),
        };

        var saving = false;
        var errMsg = "";
        Action? refresh = null;
        async Task SaveStore()
        {
            if (saving) return;
            var check = U.Check(state, fields);
            if (check != "") { errMsg = check; refresh?.Invoke(); return; }
            var code = state.Txt("code").Trim().ToUpperInvariant();
            var name = state.Txt("name").Trim();
            if (code == "" || name == "") { errMsg = "Code and store name are required."; refresh?.Invoke(); return; }
            var kpArr = new JsonArray();
            foreach (var k in state.List("keepers"))
            {
                var clean = (k?.ToString() ?? "").Trim().ToLowerInvariant();
                if (clean != "") kpArr.Add(clean);
            }
            saving = true;
            errMsg = "";
            refresh?.Invoke();
            var body = new JsonObject
            {
                ["id"] = s != null ? JsonValue.Create(s.Num("id")) : null,
                ["code"] = code,
                ["name"] = name,
                ["division"] = state.Txt("division"),
                ["site"] = state.Txt("site").Trim(),
                ["keepers"] = kpArr,
                ["active"] = state.IsOn("active"),
                ["notes"] = state.Txt("notes"),
            };
            var (_, err, _) = await Api.Call("PUT", "/api/stock/stores", body);
            saving = false;
            if (err != "") { errMsg = err; refresh?.Invoke(); return; }
            Overlay.I.Toast($"Store {code} saved");
            CloseDrawer();
            await Get("meta", "/api/stock/meta", optional: true);
            await LoadOverview();
            Redraw();
        }

        refresh = Drawer(s == null ? "New store" : $"Edit store · {s.Txt("code")}", "", u =>
        {
            u.Fields(state, fields);
            if (errMsg != "") u.Note(errMsg, "crit");
        }, 520,
        U.Btn("Cancel", CloseDrawer),
        U.Primary(saving ? "Saving…" : "Save store", () => _ = SaveStore(), "lucide:check", !saving));
    }
}

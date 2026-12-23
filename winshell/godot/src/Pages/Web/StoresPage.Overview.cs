// Stores & inventory (Overview, Items, Issued to me tabs, Item detail drawer, Item form and CSV import).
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

public partial class StoresPage
{
    void ViewOverview(U u)
    {
        var ov = _overview;
        if (ov == null)
        {
            u.Panel("", "", p => p.Empty("No store data yet", "Create a store and add stock items to see live inventory figures here.", "lucide:warehouse"));
            return;
        }

        var low = ov.Num("low");
        var critLow = ov.Num("critical_low");
        var reqWait = ov.Num("requests_waiting");
        u.Tiles(new Control[]
        {
            StoreKpiTile("Catalogue items", ov.Num("items").ToString(), "", "Active SKUs", () => { _itemLowOnly = false; SwitchTab("items"); }),
            StoreKpiTile("Low stock", low.ToString(), low > 0 ? "warn" : "", "At or below min", () => { _itemLowOnly = true; SwitchTab("items"); }),
            StoreKpiTile("Critical low", critLow.ToString(), critLow > 0 ? "crit" : "", "Production risk", () => SwitchTab("reorder")),
            StoreKpiTile("Moves today", ov.Num("moves_today").ToString(), "", "Receipts & issues", () => SwitchTab("moves")),
            StoreKpiTile("Requests waiting", reqWait.ToString(), reqWait > 0 ? "warn" : "", "Stores & PPE queue →", () => Go?.Invoke("/requests?box=todo")),
        }, 160);

        var ovStores = ov.Rows("stores");
        if (ovStores.Count > 0)
        {
            u.Panel("Stores", $"{ovStores.Count} store{(ovStores.Count == 1 ? "" : "s")}", p =>
                p.Grid(240, ovStores.Select(s => p.Card(c =>
                {
                    var sLow = s.Num("low");
                    c.Bar(U.T(s.Txt("name"), 15, 650), sLow > 0 ? U.Badge($"{sLow} low", "warn") : null);
                    c.Faint(Fmt.Join(s.Txt("code"), s.Txt("site")));
                    var nItems = s.Num("items");
                    c.Text($"{nItems} item{(nItems == 1 ? "" : "s")} in stock", 13);
                    if (s["value"] is JsonObject vals && vals.Count > 0)
                        c.Row(vals.Select(kv => (Control?)U.Badge($"{Fmt.N(vals.Dbl(kv.Key), 2)} {kv.Key}")).ToArray());
                }, () =>
                {
                    _itemStore = s.Num("id").ToString();
                    _itemLowOnly = false;
                    SwitchTab("items");
                }))));
        }

        var topIssued = ov.Rows("top_issued");
        var deadStock = ov.Rows("dead_stock");
        u.Cols(new[] { 1f, 1f },
            left => left.Panel("Top issued (30 days)", $"{topIssued.Count}", p =>
                p.Items(topIssued, (i, it) =>
                {
                    var iid = it.Num("item_id");
                    i.Item(it.Txt("name"), "", null, () => _ = OpenItemDrawer(iid),
                        U.T($"{FmtQty(it.Dbl("qty"))} {it.Txt("unit")}", 13.5f, 700));
                }, "No issues recorded in the last 30 days.")),
            right => right.Panel("Dead stock (90+ days)", $"{deadStock.Count}", p =>
                p.Items(deadStock, (i, d) =>
                {
                    var iid = d.Num("item_id");
                    var val = d.Dbl("value");
                    var sub = Fmt.Join(d.Txt("store"), $"Last move: {FmtDateShort(d.Txt("last_move"))}",
                        val > 0 ? $"{Fmt.N(val, 2)} {d.Txt("currency")}" : "");
                    i.Item(d.Txt("name"), sub, null, () => _ = OpenItemDrawer(iid),
                        U.T($"{FmtQty(d.Dbl("qty"))} {d.Txt("unit")}", 13.5f, 700));
                }, "No idle stock over 90 days.")));
    }

    void ViewItems(U u)
    {
        var storeOpts = new List<(string id, string label)> { ("", "All stores") };
        foreach (var s in Stores) storeOpts.Add((s.Num("id").ToString(), $"{s.Txt("name")} ({s.Txt("code")})"));

        var itemSearch = u.Search("st-item-q", "Search name, SKU, barcode or supplier…", _itemQ, s =>
        {
            _itemQ = s;
            _ = LoadItems().ContinueWith(_ => Callable.From(Redraw).CallDeferred());
        }, 220);
        itemSearch.SizeFlagsHorizontal = SizeFlags.ExpandFill;
        u.Bar(itemSearch,
            U.Select(_itemStore, storeOpts, id =>
            {
                _itemStore = id;
                _ = LoadItems().ContinueWith(_ => Callable.From(Redraw).CallDeferred());
            }, 190),
            U.Btn("Low only", () =>
            {
                _itemLowOnly = !_itemLowOnly;
                _ = LoadItems().ContinueWith(_ => Callable.From(Redraw).CallDeferred());
            }, "lucide:triangle-alert", _itemLowOnly ? "sm primary" : "sm"),
            // Browser BarcodeDetector camera scanner is not available natively in Godot desktop shell.
            U.Small("Open scanner in browser", () => OpenWeb("/stores?tab=items"), "lucide:scan-barcode"),
            IsAdmin ? U.Primary("New item", OpenNewItem, "lucide:plus") : null,
            IsAdmin ? U.Small("Import CSV", OpenImportModal, "lucide:upload") : null,
            IsAdmin || IsKeeper ? U.Small("Export", () => _ = Download("/api/stock/export.csv", "stock_export.csv"), "lucide:download") : null);

        var catChips = new List<(string id, string label)> { ("", "All") };
        foreach (var c in Categories) catChips.Add((c, c));
        u.Add(U.Chips(_itemCat, id =>
        {
            _itemCat = _itemCat == id && id != "" ? "" : id;
            _ = LoadItems().ContinueWith(_ => Callable.From(Redraw).CallDeferred());
        }, catChips));

        if (!_itemsLoaded && _items.Count == 0) { u.Faint("Loading items…"); return; }
        if (_items.Count == 0) { u.Panel("", "", p => p.Empty("No matching items found", "Try clearing your search, store, or category filter.", "lucide:package")); return; }

        u.Items(_items, (i, it) =>
        {
            var iid = it.Num("id");
            var levels = it.Rows("levels");
            var lvText = levels.Count > 0 ? string.Join(" · ", levels.Select(l => $"{l.Txt("store")}: {FmtQty(l.Dbl("qty"))}" + (l.Txt("bin") is { Length: > 0 } bn ? $" ({bn})" : ""))) : "";
            var sub = Fmt.Join(it.Txt("sku"), it.Txt("category"), it.Txt("supplier"), lvText);
            var valStr = _itemsCost && it["value"] != null ? $"{Fmt.N(it.Dbl("value"), 2)} {it.Txt("currency", "AED")}" : "";
            var right = new List<Control?>
            {
                it.IsOn("critical") ? U.Badge("Critical", "crit") : null,
                it.IsOn("low") ? U.Badge("Low", "warn") : null,
                U.T($"{FmtQty(it.Dbl("total"))} {it.Txt("unit")}", 13.5f, 700),
                valStr != "" ? U.M(valStr, 12) : null,
            };
            i.Item(it.Txt("name"), sub, null, () => _ = OpenItemDrawer(iid), right.ToArray());
        }, "No matching items found");
    }

    static Control StoreKpiTile(string label, string value, string tone, string hint, Action click)
    {
        var tc = U.Tone(tone);
        var bg = tc is Color c ? Tokens.Mix(P.Glass, c, 0.08f) : P.Glass;
        var bd = tc is Color b ? Tokens.With(b, 0.36f) : P.Line;
        var v = K.V(3);
        v.AddChild(K.Text(label, 12, P.Muted, 600).Ellipsis());
        v.AddChild(K.Text(value, 24, tc is Color fc ? Tokens.Mix(fc, P.Text, 0.25f) : P.Text, 700).Ellipsis());
        if (hint != "") v.AddChild(K.Text(hint, 11.5f, P.Muted).Ellipsis());
        var h = new Hit
        {
            Normal = K.Box(bg, 12, bd, 1, 14, 12),
            Hover = K.Box(tc is Color hc ? Tokens.Mix(P.Glass, hc, 0.14f) : P.CardSoft, 12, tc ?? P.LineHi, 1, 14, 12),
            Click = click,
        };
        h.AddChild(v);
        return h;
    }

    void ViewMy(U u)
    {
        if (!_myLoaded && _myMoves.Count == 0) { u.Faint("Loading…"); return; }
        if (_myMoves.Count == 0) { u.Panel("", "", p => p.Empty("Nothing issued to you yet", "Items checked out to your name from stores will appear here.", "lucide:package")); return; }
        u.Items(_myMoves, (i, m) =>
        {
            var sub = Fmt.Join(m.Txt("sku"), m.Txt("store"), FmtDt(m.Txt("at")),
                m.Txt("ref") is { Length: > 0 } rf ? $"Ref: {rf}" : "", m.Txt("note"), $"by {m.Txt("by")}");
            i.Item(m.Txt("item"), sub, null, null,
                U.Badge(m.Txt("kind_label"), MoveTone(m.Txt("kind"))),
                U.T($"{FmtQty(Math.Abs(m.Dbl("qty")))} {m.Txt("unit")}", 13.5f, 700));
        }, "Nothing issued to you yet");
    }

    async Task OpenItemDrawer(int id)
    {
        var (d, err, _) = await Api.Call("GET", $"/api/stock/items/{id}");
        if (err != "" || d == null) { Overlay.I.Toast(err != "" ? err : "Could not load item.", true); return; }

        _levelEdits.Clear();
        var levels = d.Rows("levels");
        foreach (var s in Stores)
        {
            var sid = s.Num("id");
            var lv = levels.FirstOrDefault(l => l.Num("store_id") == sid);
            _levelEdits[sid] = (lv?.Txt("bin") ?? "", lv != null ? lv.Dbl("min_qty").ToString(CultureInfo.InvariantCulture) : d.Dbl("min_qty").ToString(CultureInfo.InvariantCulture));
        }

        var foot = new List<Control>();
        if (IsAdmin) foot.Add(U.Btn("Edit item", () => OpenEditItem(d), "lucide:pencil"));
        foot.Add(U.Btn("Close", CloseDrawer));

        Action? redrawDrawer = null;
        redrawDrawer = Drawer(d.Txt("name"), Fmt.Join(d.Txt("sku"), d.Txt("category"), d.Txt("unit")), u =>
        {
            var badges = new List<Control?>
            {
                d.IsOn("critical") ? U.Badge("Critical", "crit") : null,
                d.IsOn("low") ? U.Badge("Low stock", "warn") : null,
                d.IsOn("archived") ? U.Badge("Archived") : null,
                d.Txt("barcode") is { Length: > 0 } bc ? U.Badge($"Barcode: {bc}") : null,
                d.Txt("supplier") is { Length: > 0 } sup ? U.Badge($"Supplier: {sup}") : null,
            }.Where(x => x != null).ToArray();
            if (badges.Length > 0) u.Row(badges);

            var kpis = new List<(string label, string value, string tone, string hint)>
            {
                ("Total stock", $"{FmtQty(d.Dbl("total"))} {d.Txt("unit")}", "", $"Default min {FmtQty(d.Dbl("min_qty"))}"),
                ("Used (90 days)", FmtQty(d.Dbl("used_90d")), "", $"~{FmtQty(d.Dbl("per_month"))} / month"),
                ("Stock cover", d["cover_days"] != null ? $"{FmtQty(d.Dbl("cover_days"))}d" : "—", "", "At 90d issue rate"),
            };
            if (d["unit_cost"] != null)
                kpis.Add(("Value", Fmt.N(d.Dbl("value"), 2), "", $"{Fmt.N(d.Dbl("unit_cost"), 2)} {d.Txt("currency", "AED")} / {d.Txt("unit")}"));
            u.Tiles(kpis.ToArray());

            if (d.Txt("notes") is { Length: > 0 } notes) u.Text(notes, 13);

            u.H("Stock by store");
            var shownStores = Stores.Where(s => s.IsOn("mine") || levels.Any(l => l.Num("store_id") == s.Num("id"))).ToList();
            if (shownStores.Count == 0) u.Faint("No stores configured.");
            else
            {
                foreach (var s in shownStores)
                {
                    var sid = s.Num("id");
                    var lv = levels.FirstOrDefault(l => l.Num("store_id") == sid);
                    var qty = lv?.Dbl("qty") ?? 0;
                    (string bin, string minQty) ed = _levelEdits.GetValueOrDefault(sid, ("", "0"));
                    u.Add(u.Card(c =>
                    {
                        c.Bar(U.T(s.Txt("name"), 14, 650), lv != null && lv.IsOn("low") ? U.Badge("Low", "warn") : null);
                        c.Faint(Fmt.Join($"Qty: {FmtQty(qty)} {d.Txt("unit")}",
                            !s.IsOn("mine") && lv?.Txt("bin") is { Length: > 0 } bn ? $"Bin {bn}" : "",
                            !s.IsOn("mine") && lv != null ? $"Min {FmtQty(lv.Dbl("min_qty"))}" : ""));
                        if (s.IsOn("mine"))
                        {
                            var binIn = Form.Box(new Field1("Bin", 13, ed.bin)); binIn.CustomMinimumSize = new Vector2(100, 34);
                            binIn.TextChanged += t => _levelEdits[sid] = (t, _levelEdits[sid].minQty);
                            var minIn = Form.Box(new Field1("Min", 13, ed.minQty)); minIn.CustomMinimumSize = new Vector2(90, 34);
                            minIn.TextChanged += t => _levelEdits[sid] = (_levelEdits[sid].bin, t);
                            c.Row(binIn, minIn, U.Small(_levelSaving == sid ? "Saving…" : "Save", () => _ = SaveLevel(sid, id, () => redrawDrawer?.Invoke()), "", "primary"));
                        }
                    }));
                }
            }

            var moves = d.Rows("moves");
            u.H("Recent movements", $"{moves.Count}");
            if (moves.Count == 0) u.Faint("No movements recorded yet.");
            else
            {
                u.Items(moves, (i, m) =>
                {
                    var qv = m.Dbl("qty");
                    var sub = Fmt.Join(FmtDt(m.Txt("at")), $"by {m.Txt("by")}", m.Txt("person"), m.Txt("ref"), m.Txt("note"));
                    i.Item(m.Txt("store"), sub, U.Badge(m.Txt("kind_label"), MoveTone(m.Txt("kind"))), null,
                        U.T($"{(qv > 0 ? "+" : "")}{FmtQty(qv)} {d.Txt("unit")}", 13, 700, qv >= 0 ? Tokens.P.Ok : Tokens.P.Crit),
                        U.M($"bal {FmtQty(m.Dbl("balance"))}", 12));
                }, "No movements recorded yet.");
            }
        }, 620, foot.ToArray());
    }

    async Task SaveLevel(int storeId, int itemId, Action refresh)
    {
        if (!_levelEdits.TryGetValue(storeId, out var ed)) return;
        double? minVal = null;
        if (ed.minQty.Trim() != "")
        {
            if (!double.TryParse(ed.minQty.Trim().Replace(',', '.'), NumberStyles.Float, CultureInfo.InvariantCulture, out var parsed) || parsed < 0)
            {
                Overlay.I.Toast("Min qty must be 0 or greater.", true);
                return;
            }
            minVal = parsed;
        }
        _levelSaving = storeId;
        refresh();
        var body = new JsonObject
        {
            ["store_id"] = storeId,
            ["item_id"] = itemId,
            ["bin"] = ed.bin.Trim(),
            ["min_qty"] = minVal.HasValue ? JsonValue.Create(minVal.Value) : null,
        };
        var (_, err, _) = await Api.Call("PUT", "/api/stock/levels", body);
        _levelSaving = null;
        if (err != "") { Overlay.I.Toast(err, true); refresh(); return; }
        Overlay.I.Toast("Store bin & min updated");
        if (_tab == "items") await LoadItems();
        await LoadOverview();
        await OpenItemDrawer(itemId);
    }

    void OpenNewItem() => OpenItemForm(null);
    void OpenEditItem(JsonNode it) => OpenItemForm(it);

    void OpenItemForm(JsonNode? it)
    {
        var divOpts = new List<(string id, string label)> { ("", "Choose the division…") };
        foreach (var (key, name) in Divisions) divOpts.Add((key, name));
        var cats = Categories.Count > 0 ? Categories : new List<string> { "Other" };
        var units = Units.Count > 0 ? Units : new List<string> { "pcs" };
        var defDiv = it == null ? (Divisions.Count == 1 ? Divisions[0].key : "") : it.Txt("division");

        var fields = new List<FormField>
        {
            F.Row(
                F.Select("division", "Division", divOpts, defDiv).Req(),
                F.Text("name", "Name", it.Txt("name")).Req()),
            F.Row(
                F.Text("sku", "SKU (auto if blank)", it.Txt("sku"), "Auto-generated"),
                F.Text("barcode", "Barcode", it.Txt("barcode"))),
            F.Row(
                F.Select("category", "Category", cats.Select(c => (c, c)), it == null ? cats[0] : it.Txt("category", cats[0])),
                F.Select("unit", "Unit", units.Select(un => (un, un)), it == null ? units[0] : it.Txt("unit", units[0]))),
            F.Text("supplier", "Supplier", it.Txt("supplier")),
            F.Row(
                F.Num("min_qty", "Min qty (reorder point)", it?.Dbl("min_qty") ?? 0).Limits(0),
                F.Num("reorder_qty", "Default reorder qty", it?.Dbl("reorder_qty") ?? 0).Limits(0)),
            F.Row(
                F.Num("unit_cost", "Unit cost", it?.Dbl("unit_cost") ?? 0).Limits(0),
                F.Suggest("currency", "Currency", Currencies, it == null ? "AED" : it.Txt("currency", "AED"), "AED")),
            F.Check("critical", "Critical item (production stops without it)", it != null && it.IsOn("critical")),
        };
        if (it != null) fields.Add(F.Check("archived", "Archived", it.IsOn("archived")));
        fields.Add(F.Area("notes", "Notes", it.Txt("notes")));

        Form.Open(it == null ? "New catalogue item" : "Edit catalogue item", fields.ToArray(), "Save item", async v =>
        {
            var cur = v.Txt("currency").Trim().ToUpperInvariant();
            if (!Regex.IsMatch(cur, "^[A-Z]{3}$")) return "Currency must be a 3-letter code (e.g. AED).";
            var body = new JsonObject
            {
                ["id"] = it != null ? JsonValue.Create(it.Num("id")) : null,
                ["division"] = v.Txt("division"),
                ["sku"] = v.Txt("sku").Trim(),
                ["name"] = v.Txt("name").Trim(),
                ["category"] = v.Txt("category"),
                ["unit"] = v.Txt("unit"),
                ["barcode"] = v.Txt("barcode").Trim(),
                ["min_qty"] = Math.Max(0, v.Dbl("min_qty")),
                ["reorder_qty"] = Math.Max(0, v.Dbl("reorder_qty")),
                ["unit_cost"] = Math.Max(0, v.Dbl("unit_cost")),
                ["currency"] = cur,
                ["supplier"] = v.Txt("supplier").Trim(),
                ["critical"] = v.IsOn("critical"),
                ["archived"] = it != null && v.IsOn("archived"),
                ["notes"] = v.Txt("notes"),
            };
            var (res, err, _) = await Api.Call("PUT", "/api/stock/items", body);
            if (err != "") return err;
            Overlay.I.Toast($"Saved {res.Txt("sku")}");
            await LoadItems();
            await LoadOverview();
            Redraw();
            return "";
        }, 620);
    }

    void DownloadCsvTemplate()
    {
        var baseCols = new List<object?> { "sku", "name", "category", "unit", "barcode", "min_qty", "reorder_qty", "unit_cost", "currency", "supplier", "critical" };
        foreach (var s in Stores) baseCols.Add($"qty_{s.Txt("code")}");
        var cat = Categories.Contains("PPE") ? "PPE" : (Categories.FirstOrDefault() ?? "Other");
        var sample = new List<object?> { "", "Safety Helmet White", cat, "pcs", "", "10", "20", "25", "AED", "Safety Co", "no" };
        foreach (var _ in Stores) sample.Add("0");
        SaveCsv("stock_import_template.csv", new[] { baseCols, sample });
    }

    void OpenImportModal()
    {
        var storeCols = Stores.Count > 0 ? $" plus opening stock {string.Join(", ", Stores.Select(s => $"qty_{s.Txt("code")}"))}" : "";
        var fields = new[]
        {
            F.Info($"Columns: division,sku,name,category,unit,barcode,min_qty,reorder_qty,unit_cost,currency,supplier,critical{storeCols}."),
            F.File("file", "Choose .csv file", ".csv"),
            F.Area("csv", "Or paste CSV content", "", "division,sku,name,category,unit,barcode,min_qty,reorder_qty,unit_cost,currency,supplier,critical"),
        };
        Form.Open("Import items (CSV)", fields, "Import CSV", async v =>
        {
            var csv = v.Txt("csv");
            var path = v.Txt("file");
            if (path != "")
            {
                try
                {
                    var fi = new System.IO.FileInfo(path);
                    if (fi.Length > 10 * 1024 * 1024) return "CSV file is too large (max 10 MB).";
                    csv = System.IO.File.ReadAllText(path);
                }
                catch { return "Could not read CSV file."; }
            }
            if (csv.Trim() == "") return "Choose a CSV file or paste CSV rows.";
            var (res, err, _) = await Api.Call("POST", "/api/stock/items/import", new JsonObject { ["csv"] = csv });
            if (err != "") return err;
            var ok = res.Num("ok");
            var errs = res.List("errors").Select(x => x?.ToString() ?? "").Where(x => x != "").ToList();
            if (ok > 0)
            {
                Overlay.I.Toast($"Imported {ok} item{(ok == 1 ? "" : "s")}");
                await LoadItems();
                await LoadOverview();
                Redraw();
            }
            if (errs.Count > 0)
                return $"Imported {ok} item(s) · {errs.Count} error(s):\n" + string.Join("\n", errs.Take(8));
            return "";
        }, 620);
        // Template button is offered next to Import CSV via a small helper toast/action or inside Items bar; let's also offer template via menu on Import or button below.
        Overlay.I.Toast("Need a starting file?", false, "Download template", DownloadCsvTemplate);
    }
}

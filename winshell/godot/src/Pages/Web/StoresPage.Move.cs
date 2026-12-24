// Stores & inventory (Move stock tab, item picker modal, Reorder tab and raise purchase request modal).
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
    void ViewMove(U u)
    {
        u.Panel("Move stock", "Post a receipt, issue, return, transfer or adjustment", p =>
        {
            p.Add(U.Seg(_moveKind, k => { _moveKind = k; _moveErr = ""; Redraw(); },
                ("receive", "Receive"),
                ("issue", "Issue"),
                ("return", "Return"),
                ("transfer", "Transfer"),
                ("adjust", "Adjust")));

            var fromOpts = MineStores.Select(s => (s.Num("id").ToString(), $"{s.Txt("name")} ({s.Txt("code")})")).ToList();
            var toOpts = Stores.Where(s => s.IsOn("active") && s.Num("id") != _moveStoreId)
                .Select(s => (s.Num("id").ToString(), $"{s.Txt("name")} ({s.Txt("code")})")).ToList();

            p.Row(
                U.T(_moveKind == "transfer" ? "From store:" : "Store:", 13, 600),
                U.Select(_moveStoreId.ToString(), fromOpts, id =>
                {
                    if (int.TryParse(id, out var n)) _moveStoreId = n;
                    _moveErr = "";
                    EnsureDefaultStores();
                    Redraw();
                }, 240),
                _moveKind == "transfer" ? U.T("To store:", 13, 600) : null,
                _moveKind == "transfer" ? U.Select(_moveToStoreId.ToString(), toOpts, id => { if (int.TryParse(id, out var n)) _moveToStoreId = n; Redraw(); }, 240) : null,
                _moveKind == "adjust" ? U.Seg(_moveDir, d => { _moveDir = d; Redraw(); }, ("in", "+ Add (in)"), ("out", "− Remove (out)")) : null);

            p.H("Items *");
            if (_moveLines.Count > 0)
            {
                for (int idx = 0; idx < _moveLines.Count; idx++)
                {
                    var i = idx;
                    var ln = _moveLines[i];
                    p.Add(p.Card(c =>
                    {
                        var controls = new List<Control?>();
                        if (_moveKind == "receive")
                        {
                            var costIn = Form.Box(new Field1("Unit cost", 13, ln.UnitCost));
                            costIn.CustomMinimumSize = new Vector2(108, 34);
                            costIn.TextChanged += s => ln.UnitCost = s;
                            controls.Add(costIn);
                        }
                        var qtyIn = Form.Box(new Field1("Qty", 13, ln.Qty.ToString(CultureInfo.InvariantCulture)));
                        qtyIn.CustomMinimumSize = new Vector2(78, 34);
                        qtyIn.TextChanged += s =>
                        {
                            if (double.TryParse(s.Replace(',', '.'), NumberStyles.Float, CultureInfo.InvariantCulture, out var n) && n > 0)
                                ln.Qty = n;
                        };
                        controls.Add(U.Small("−", () => { ln.Qty = Math.Max(1, Math.Round((ln.Qty - 1) * 10000) / 10000); Redraw(); }));
                        controls.Add(qtyIn);
                        controls.Add(U.Small("+", () => { ln.Qty = Math.Round((ln.Qty + 1) * 10000) / 10000; Redraw(); }));
                        controls.Add(U.Icon("lucide:x", $"Remove {ln.Name}", () => { _moveLines.RemoveAt(i); Redraw(); }, 30));

                        var metaSub = Fmt.Join(ln.Sku, ln.Unit, ln.Available.HasValue ? $"{FmtQty(ln.Available)} in store" : "");
                        c.Bar(U.T($"{ln.Name}  ({metaSub})", 13, 600), controls.ToArray());
                    }));
                }
            }

            p.Row(
                U.Btn("Add item", OpenMovePicker, "lucide:plus"),
                U.Small("Open scanner in browser", () => OpenWeb("/stores?tab=move"), "lucide:scan-barcode"));

            var refIn = Form.Box(new Field1("e.g. PO-1042 or SR-2026-0012", 14, _moveRef));
            refIn.MaxLength = 64;
            refIn.CustomMinimumSize = new Vector2(260, 38);
            refIn.TextChanged += s => _moveRef = s;
            p.Row(U.T("Reference (PO / GRN / Request ref)", 12.5f, 600), refIn);

            if (_moveKind is "issue" or "return")
            {
                p.Fields(_movePersonState, F.Person("person", _moveKind == "issue" ? "Issued to" : "Returned by", _movePersonState.Txt("person"), "Search colleague…"));
            }

            var noteLbl = _moveKind == "adjust" ? "Reason (required) *" : "Note (optional)";
            var noteHint = _moveKind == "adjust" ? "Damaged, expired, found during check…" : "Optional remarks…";
            var noteIn = new TextEdit { Text = _moveNote, PlaceholderText = noteHint, WrapMode = TextEdit.LineWrappingMode.Boundary, CustomMinimumSize = new Vector2(0, 68) };
            Form.Style(noteIn);
            noteIn.TextChanged += () => _moveNote = noteIn.Text;
            p.H(noteLbl);
            p.Add(noteIn);

            if (_moveErr != "") p.Note(_moveErr, "crit");

            p.Row(
                U.Primary(_moveBusy ? "Posting…" : "Post movement", () => _ = SubmitMove(), "lucide:check", !_moveBusy && _moveLines.Count > 0),
                _moveLines.Count > 0 ? U.Btn("Clear lines", () => { _moveLines.Clear(); _moveErr = ""; Redraw(); }) : null);
        });
    }

    void AddMoveLine(JsonNode it)
    {
        var id = it.Num("id");
        var lv = it.Rows("levels").FirstOrDefault(l => l.Num("store_id") == _moveStoreId);
        double? avail = lv != null ? lv.Dbl("qty") : (it["total"] != null ? it.Dbl("total") : null);
        var hit = _moveLines.FirstOrDefault(x => x.ItemId == id);
        if (hit != null) hit.Qty = Math.Round((hit.Qty + 1) * 10000) / 10000;
        else
        {
            var cost = it.Dbl("unit_cost");
            _moveLines.Add(new MoveLineDraft
            {
                ItemId = id,
                Sku = it.Txt("sku"),
                Name = it.Txt("name"),
                Unit = it.Txt("unit", "pcs"),
                Qty = 1,
                UnitCost = cost > 0 ? cost.ToString(CultureInfo.InvariantCulture) : "",
                Available = avail,
            });
        }
        _moveErr = "";
    }

    void OpenMovePicker()
    {
        var pickQ = "";
        var hits = new List<JsonNode>();
        var loading = false;
        Action? refresh = null;

        async Task Search()
        {
            loading = true;
            refresh?.Invoke();
            var qs = new List<string>();
            if (pickQ.Trim() != "") qs.Add("q=" + Uri.EscapeDataString(pickQ.Trim()));
            if (_moveStoreId > 0) qs.Add($"store={_moveStoreId}");
            var (res, _, _) = await Api.Call("GET", "/api/stock/items" + (qs.Count > 0 ? "?" + string.Join("&", qs) : ""));
            hits = res.Rows("items");
            loading = false;
            refresh?.Invoke();
        }

        refresh = Drawer("Add item to movement", "Search by item name, SKU or barcode", u =>
        {
            var sIn = Form.Box(new Field1("Search by item name, SKU or barcode…", 14, pickQ));
            sIn.TextChanged += s => pickQ = s;
            sIn.TextSubmitted += t => { _ = Search(); };
            u.Bar(sIn, U.Small("Search", () => _ = Search(), "lucide:search", "primary"));

            if (loading && hits.Count == 0) { u.Faint("Searching…"); return; }
            if (hits.Count == 0) { u.Empty("No matching items."); return; }
            u.Items(hits, (i, it) =>
            {
                var lv = it.Rows("levels").FirstOrDefault(l => l.Num("store_id") == _moveStoreId);
                var qty = lv?.Dbl("qty") ?? 0;
                var sub = Fmt.Join(it.Txt("sku"), it.Txt("category"), lv?.Txt("bin") is { Length: > 0 } bn ? $"Bin {bn}" : "");
                i.Item(it.Txt("name"), sub, null, () =>
                {
                    AddMoveLine(it);
                    CloseDrawer();
                    Redraw();
                }, U.Badge(qty > 0 ? $"{FmtQty(qty)} {it.Txt("unit")}" : "0 in store", qty > 0 ? "ok" : ""));
            });
        }, 520, U.Btn("Close", CloseDrawer));

        _ = Search();
    }

    async Task SubmitMove()
    {
        if (_moveBusy) return;
        _moveErr = "";
        if (_moveStoreId <= 0) { _moveErr = "Pick a store."; Redraw(); return; }
        if (_moveLines.Count == 0) { _moveErr = "Add at least one item."; Redraw(); return; }
        if (_moveKind == "transfer" && (_moveToStoreId <= 0 || _moveToStoreId == _moveStoreId))
        {
            _moveErr = "Pick a destination store different from the source store.";
            Redraw();
            return;
        }
        if (_moveKind == "adjust" && _moveNote.Trim() == "")
        {
            _moveErr = "Say why the stock is adjusted (damaged, expired, found…).";
            Redraw();
            return;
        }

        if (_moveKind == "receive" && _moveLines.FirstOrDefault(l => l.UnitCost.Trim() != "" && !(double.TryParse(l.UnitCost.Trim().Replace(',', '.'), NumberStyles.Float, CultureInfo.InvariantCulture, out var c) && c >= 0)) is { } bad)
        {
            _moveErr = $"{bad.Name}: the unit cost must be a number.";
            Redraw();
            return;
        }

        _moveBusy = true;
        Redraw();

        var person = _moveKind is "issue" or "return" ? _movePersonState.Txt("person").Trim() : "";
        var lines = new JsonArray();
        foreach (var ln in _moveLines)
        {
            double? unitCost = null;
            if (_moveKind == "receive" && ln.UnitCost.Trim() != "")
            {
                double.TryParse(ln.UnitCost.Trim().Replace(',', '.'), NumberStyles.Float, CultureInfo.InvariantCulture, out var uc);
                unitCost = Math.Max(0, uc);
            }
            lines.Add(new JsonObject
            {
                ["item_id"] = ln.ItemId,
                ["qty"] = ln.Qty,
                ["unit_cost"] = unitCost.HasValue ? JsonValue.Create(unitCost.Value) : null,
            });
        }

        var body = new JsonObject
        {
            ["kind"] = _moveKind,
            ["store_id"] = _moveStoreId,
            ["to_store_id"] = _moveKind == "transfer" ? JsonValue.Create(_moveToStoreId) : null,
            ["direction"] = _moveKind == "adjust" ? _moveDir : "in",
            ["ref"] = _moveRef.Trim(),
            ["person"] = person,
            ["note"] = _moveNote.Trim(),
            ["lines"] = lines,
        };
        var (_, err, _) = await Api.Call("POST", "/api/stock/moves", body);
        _moveBusy = false;
        if (err != "") { _moveErr = err; Overlay.I.Toast(err, true); Redraw(); return; }

        Overlay.I.Toast("Stock movement posted");
        _moveLines.Clear();
        _moveRef = "";
        _moveNote = "";
        _movePersonState["person"] = "";
        _movePersonState.Clear();
        await LoadOverview();
        Redraw();
    }

    void ViewReorder(U u)
    {
        if (!_reorderLoaded && _reorderItems.Count == 0) { u.Faint("Loading reorder list…"); return; }
        var groups = _reorderItems.GroupBy(r => r.Num("store_id")).Select(g =>
        {
            var first = g.First();
            return (storeId: g.Key, store: first.Txt("store"), site: first.Txt("site"), rows: g.ToList());
        }).ToList();

        if (groups.Count == 0)
        {
            u.Empty("Stock levels look healthy", "All tracked items are currently above their reorder points.", "lucide:check");
            return;
        }

        foreach (var grp in groups)
        {
            var selCount = grp.rows.Count(r => _reorderSel.GetValueOrDefault($"{r.Num("store_id")}:{r.Num("item_id")}", false));
            var allSel = selCount == grp.rows.Count;
            u.Panel(grp.store, Fmt.Join(grp.site, $"{grp.rows.Count} item{(grp.rows.Count == 1 ? "" : "s")} to reorder"), p =>
            {
                foreach (var r in grp.rows)
                {
                    var sid = r.Num("store_id");
                    var iid = r.Num("item_id");
                    var key = $"{sid}:{iid}";
                    var isChecked = _reorderSel.GetValueOrDefault(key, false);
                    var onOrder = r.List("on_order").Select(x => x?.ToString() ?? "").Where(x => x != "").ToList();

                    p.Add(p.Card(c =>
                    {
                        var cb = U.Switch(isChecked, val => { _reorderSel[key] = val; Redraw(); });
                        var qIn = Form.Box(new Field1("Qty", 13, _reorderQty.GetValueOrDefault(key, r.Dbl("suggest").ToString(CultureInfo.InvariantCulture))));
                        qIn.CustomMinimumSize = new Vector2(88, 34);
                        qIn.TextChanged += s => _reorderQty[key] = s;
                        c.Bar(
                            U.RowOf(cb, U.Small(r.Txt("name"), () => _ = OpenItemDrawer(iid)), r.IsOn("critical") ? U.Badge("Critical", "crit") : null),
                            U.M($"Order ({r.Txt("unit")})", 12), qIn);
                        c.Faint(Fmt.Join(
                            r.Txt("sku"),
                            $"Stock: {FmtQty(r.Dbl("qty"))} / min {FmtQty(r.Dbl("min_qty"))} {r.Txt("unit")}",
                            r["days_left"] != null ? $"~{FmtQty(r.Dbl("days_left"))} d left" : "No 90d usage",
                            r.Txt("supplier"),
                            onOrder.Count > 0 ? $"On order: {string.Join(", ", onOrder)}" : ""));
                    }, null, isChecked ? "accent" : ""));
                }
            },
            U.Small(allSel ? "Clear" : "Select all", () =>
            {
                foreach (var r in grp.rows) _reorderSel[$"{r.Num("store_id")}:{r.Num("item_id")}"] = !allSel;
                Redraw();
            }),
            U.Primary($"Raise purchase request{(selCount > 0 ? $" ({selCount})" : "")}", () => OpenPrDialog(grp.storeId, grp.store, grp.rows), "lucide:shopping-cart", selCount > 0));
        }
    }

    void OpenPrDialog(int storeId, string storeName, List<JsonNode> groupRows)
    {
        var chosen = groupRows.Where(r => _reorderSel.GetValueOrDefault($"{r.Num("store_id")}:{r.Num("item_id")}", false)).ToList();
        if (chosen.Count == 0) return;

        var estTotal = chosen.Sum(r =>
        {
            var raw = _reorderQty.GetValueOrDefault($"{r.Num("store_id")}:{r.Num("item_id")}", r.Dbl("suggest").ToString(CultureInfo.InvariantCulture));
            double.TryParse(raw.Replace(',', '.'), NumberStyles.Float, CultureInfo.InvariantCulture, out var q);
            return q * r.Dbl("unit_cost");
        });
        var cur = chosen[0].Txt("currency", "AED");
        var defSup = chosen.FirstOrDefault(r => r.Txt("supplier") != "")?.Txt("supplier") ?? "";

        Form.Open($"Raise purchase request · {storeName}", new[]
        {
            F.Info($"{chosen.Count} item{(chosen.Count == 1 ? "" : "s")} selected · Est. total {Fmt.N(estTotal, 2)} {cur}"),
            F.Row(
                F.Date("needed_by", "Needed by", DefaultNeededBy()).Req(),
                F.Text("supplier", "Supplier", defSup)),
            F.Area("note", "Note", $"Reorder for {storeName}"),
            F.Check("urgent", "Urgent", chosen.Any(r => r.IsOn("critical"))),
        }, "Raise purchase request", async v =>
        {
            var neededBy = v.Txt("needed_by");
            if (!System.Text.RegularExpressions.Regex.IsMatch(neededBy, @"^\d{4}-\d{2}-\d{2}$"))
                return "Pick a valid needed-by date.";
            var lines = new JsonArray();
            foreach (var r in chosen)
            {
                var raw = _reorderQty.GetValueOrDefault($"{r.Num("store_id")}:{r.Num("item_id")}", r.Dbl("suggest").ToString(CultureInfo.InvariantCulture));
                if (!double.TryParse(raw.Replace(',', '.'), NumberStyles.Float, CultureInfo.InvariantCulture, out var q) || q <= 0) continue;
                lines.Add(new JsonObject
                {
                    ["item_id"] = r.Num("item_id"),
                    ["qty"] = q,
                    ["unit_cost"] = r.Dbl("unit_cost"),
                });
            }
            if (lines.Count == 0) return "Quantities must be greater than 0.";
            var body = new JsonObject
            {
                ["store_id"] = storeId,
                ["lines"] = lines,
                ["needed_by"] = neededBy,
                ["supplier"] = v.Txt("supplier").Trim(),
                ["note"] = v.Txt("note").Trim(),
                ["urgent"] = v.IsOn("urgent"),
            };
            var (res, err, _) = await Api.Call("POST", "/api/stock/reorder", body);
            if (err != "") return err;
            Overlay.I.Toast($"Purchase request {res.Txt("ref")} created");
            var reqId = res.Num("id");
            if (reqId > 0) Go?.Invoke($"/requests/{reqId}");
            return "";
        }, 560);
    }
}

// Assets drawers and CRUD forms (web: pages/ItAssets.tsx): asset, stock/licence, SIM and person drawers plus forms.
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

public partial class ItAssetsPage
{
    static List<(string id, string label)> WithEmpty(List<(string id, string label)> opts, string emptyLabel = "—")
    {
        var l = new List<(string id, string label)> { ("", emptyLabel) };
        l.AddRange(opts);
        return l;
    }

    List<(string id, string label)> CoOpts() => _meta.Rows("companies").Select(c => (c.Txt("id"), c.Txt("name"))).ToList();
    List<(string id, string label)> LocOpts() => _meta.Rows("locations").Select(l => (l.Txt("id"), Fmt.Join(l.Txt("name"), l.Txt("parent"), l.Txt("city")))).ToList();
    List<(string id, string label)> SupOpts() => _meta.Rows("suppliers").Select(s => (s.Txt("id"), s.Txt("name"))).ToList();
    List<(string id, string label)> MakerOpts() => _meta.Rows("manufacturers").Select(m => (m.Txt("id"), m.Txt("name"))).ToList();
    List<(string id, string label)> CatOpts(string t) => _meta.Rows("categories").Where(c => c.Txt("type") == t).Select(c => (c.Txt("id"), c.Txt("name"))).ToList();
    List<(string id, string label)> ModelOpts() => _meta.Rows("models").Select(m => (m.Txt("id"), Fmt.Join(m.Txt("name"), m.Txt("manufacturer"), m.Txt("category"), m.Txt("model_number")))).ToList();
    List<(string id, string label)> StatusOpts() => _meta.Rows("statuses").Select(s => (s.Txt("id"), Fmt.Join(s.Txt("name"), s.Txt("type")))).ToList();
    List<(string id, string label)> PersonOpts() => (_lists.GetValueOrDefault("people") ?? new()).Select(p => (p.Txt("id"), Fmt.Join(p.Txt("name"), p.Txt("username"), p.Txt("department"), p.Txt("company")))).ToList();
    List<(string id, string label)> AssetOpts(int excludeId = 0) => (_lists.GetValueOrDefault("hardware") ?? new()).Where(a => a.Num("id") != excludeId)
        .Select(a => (a.Txt("id"), Fmt.Join($"{a.Txt("tag")} {(a.Txt("name") is { Length: > 0 } nm ? nm : a.Txt("model"))}".Trim(), a.Txt("model"), a.Txt("assigned") is { Length: > 0 } asg ? $"→ {asg}" : ""))).ToList();

    FormField[] CoField(int? init = null)
    {
        var opts = CoOpts();
        if (opts.Count <= 1) return Array.Empty<FormField>();
        var def = init is > 0 ? init.ToString() : (_co > 0 ? _co.ToString() : opts[0].id);
        return new[] { F.Select("company_id", "Company", opts, def).Req() };
    }

    static JsonObject BuildBody(JsonObject v, string[] intKeys, string[] numKeys, string[] skipEmpty)
    {
        var body = new JsonObject();
        foreach (var kv in v)
        {
            if (intKeys.Contains(kv.Key))
            {
                if (TryInt(v, kv.Key, out var n) && n > 0) body[kv.Key] = n;
            }
            else if (numKeys.Contains(kv.Key))
            {
                var s = StripNum(v.Txt(kv.Key));
                if (s != "" && double.TryParse(s, System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out var d))
                    body[kv.Key] = d;
            }
            else if (skipEmpty.Contains(kv.Key) && v.Txt(kv.Key).Trim() == "")
            {
                continue;
            }
            else if (kv.Value != null)
            {
                body[kv.Key] = kv.Value.DeepClone();
            }
        }
        return body;
    }

    // ---------------- asset forms
    void OpenNewAsset()
    {
        _ = LoadTab("people", false);
        var deployable = _meta.Rows("statuses").FirstOrDefault(s => s.Txt("meta") == "deployable")?.Txt("id") ?? "";
        var fields = new List<FormField>();
        fields.AddRange(CoField());
        fields.Add(F.Select("model_id", "Model", WithEmpty(ModelOpts(), "Choose model…")).Req().Note("Not in the list? Add it under Catalogue."));
        fields.Add(F.Select("status_id", "Status", StatusOpts(), deployable).Req());
        fields.Add(F.Row(F.Text("asset_tag", "Asset tag").Note("Leave empty to number it automatically"), F.Text("name", "Name (PC / device name)")));
        fields.Add(F.Row(F.Text("serial", "Serial number"), F.Select("rtd_location_id", "Location", WithEmpty(LocOpts()))));
        fields.Add(F.Row(F.Select("supplier_id", "Supplier", WithEmpty(SupOpts())), F.Text("order_number", "Order / invoice no.")));
        fields.Add(F.Row(F.Date("purchase_date", "Purchase date"), F.Text("purchase_cost", "Cost")));
        fields.Add(F.Row(F.Text("warranty_months", "Warranty (months)"), F.Text("count", "How many identical", "1").Note("More than 1: tags are numbered automatically, no serial")));
        fields.Add(F.Select("assign_to", "Assign to (optional)", WithEmpty(PersonOpts())));
        fields.Add(F.Area("notes", "Notes"));

        Form.Open("New asset", fields.ToArray(), "Add asset", async v =>
        {
            var body = BuildBody(v,
                new[] { "company_id", "model_id", "status_id", "rtd_location_id", "supplier_id", "assign_to", "warranty_months", "count" },
                new[] { "purchase_cost" },
                new[] { "purchase_date" });
            var (_, err, _) = await Api.Call("POST", "/api/assets/hardware", body);
            if (err != "") return err;
            Overlay.I.Toast("Asset added");
            await RefreshKinds("hardware", "overview");
            return "";
        }, 620);
    }

    void OpenEditAsset(JsonNode a)
    {
        int id = a.Num("id");
        var fields = new List<FormField>();
        fields.AddRange(CoField(a.Num("company_id")));
        fields.Add(F.Row(F.Text("name", "Name", a.Txt("name")), F.Text("asset_tag", "Asset tag", a.Txt("tag"))));
        fields.Add(F.Row(F.Text("serial", "Serial", a.Txt("serial")), F.Select("model_id", "Model", ModelOpts(), a.Txt("model_id"))));
        fields.Add(F.Row(F.Select("status_id", "Status", StatusOpts(), a.Txt("status_id")), F.Select("rtd_location_id", "Location", WithEmpty(LocOpts()), a.Txt("location_id"))));
        fields.Add(F.Row(F.Select("supplier_id", "Supplier", WithEmpty(SupOpts()), a.Txt("supplier_id")), F.Text("order_number", "Order / invoice no.", a.Txt("order"))));
        fields.Add(F.Row(F.Date("purchase_date", "Purchase date", RawDay(a.Txt("purchase_date"))), F.Text("purchase_cost", "Cost", StripNum(a.Txt("purchase_cost")))));
        fields.Add(F.Row(F.Text("warranty_months", "Warranty (months)", a.Num("warranty_months") > 0 ? a.Num("warranty_months").ToString() : ""), F.Date("next_audit_date", "Next audit", RawDay(a.Txt("next_audit")))));
        fields.Add(F.Area("notes", "Notes", a.Txt("notes")));

        Form.Open($"Edit {a.Txt("tag")}", fields.ToArray(), "Save", async v =>
        {
            var body = BuildBody(v,
                new[] { "company_id", "model_id", "status_id", "rtd_location_id", "supplier_id", "warranty_months" },
                new[] { "purchase_cost" },
                new[] { "purchase_date", "next_audit_date" });
            var (_, err, _) = await Api.Call("POST", $"/api/assets/hardware/{id}", body);
            if (err != "") return err;
            Overlay.I.Toast("Saved");
            CloseDrawer();
            await RefreshKinds("hardware");
            return "";
        }, 620);
    }

    void OpenAssignAsset(JsonNode a, string displayTag = "", string currentHolder = "")
    {
        _ = Task.WhenAll(LoadTab("people", false), LoadTab("hardware", false));
        int id = a.Num("id");
        var tag = displayTag != "" ? displayTag : a.Txt("tag");
        var holder = currentHolder != "" ? currentHolder : a.Txt("assigned");
        var isMove = holder != "";
        Form.Open(isMove ? $"Move {tag} (now with {holder})" : $"Assign {tag}", new[]
        {
            F.Select("user_id", "To a person", WithEmpty(PersonOpts(), "Choose person…")).Note("Or pick a location / asset below instead"),
            F.Select("location_id", "…or to a location", WithEmpty(LocOpts(), "Choose location…")),
            F.Select("asset_id", "…or to another asset", WithEmpty(AssetOpts(id), "Choose asset…")),
            F.Date("expected_checkin", "Expected back (optional)"),
            F.Text("note", "Note"),
        }, isMove ? "Move" : "Assign", async v =>
        {
            var to = v.Txt("user_id") != "" ? "user" : v.Txt("location_id") != "" ? "location" : v.Txt("asset_id") != "" ? "asset" : "";
            if (to == "") return "Choose a person, a location or an asset.";
            var body = BuildBody(v, new[] { "user_id", "location_id", "asset_id" }, Array.Empty<string>(), new[] { "expected_checkin" });
            body["to"] = to;
            body["move"] = isMove;
            var (_, err, _) = await Api.Call("POST", $"/api/assets/hardware/{id}/checkout", body);
            if (err != "") return err;
            Overlay.I.Toast("Assigned");
            CloseDrawer();
            await RefreshKinds("hardware", "people", "sims");
            return "";
        }, 560);
    }

    void OpenReturnAsset(JsonNode a, string displayTag = "", string currentHolder = "")
    {
        int id = a.Num("id");
        var tag = displayTag != "" ? displayTag : a.Txt("tag");
        var holder = currentHolder != "" ? currentHolder : a.Txt("assigned");
        Form.Open($"Return {tag} from {holder}", new[]
        {
            F.Select("status_id", "Status after return", WithEmpty(StatusOpts())),
            F.Select("location_id", "Back to location", WithEmpty(LocOpts()), a.Txt("location_id")),
            F.Text("note", "Note"),
        }, "Return", async v =>
        {
            var body = BuildBody(v, new[] { "status_id", "location_id" }, Array.Empty<string>(), Array.Empty<string>());
            var (_, err, _) = await Api.Call("POST", $"/api/assets/hardware/{id}/checkin", body);
            if (err != "") return err;
            Overlay.I.Toast("Returned");
            CloseDrawer();
            await RefreshKinds("hardware", "people", "sims");
            return "";
        }, 500);
    }

    void OpenMaintForm(JsonNode a, Action? refreshDrawer = null)
    {
        int id = a.Num("id");
        Form.Open($"Maintenance on {a.Txt("tag")}", new[]
        {
            F.Text("title", "What was done").Req(),
            F.Row(F.Select("type", "Type", MaintTypes.Select(m => (m, m)), MaintTypes[0]), F.Select("supplier_id", "Supplier / repairer", WithEmpty(SupOpts()))),
            F.Row(F.Date("start", "Started", Fmt.Iso(DateTime.Today)), F.Date("done", "Finished")),
            F.Row(F.Text("cost", "Cost"), F.Check("warranty", "Covered by warranty")),
            F.Area("note", "Notes"),
        }, "Save", async v =>
        {
            var body = BuildBody(v, new[] { "supplier_id" }, new[] { "cost" }, new[] { "start", "done" });
            var (_, err, _) = await Api.Call("POST", $"/api/assets/hardware/{id}/maintenance", body);
            if (err != "") return err;
            Overlay.I.Toast("Logged");
            refreshDrawer?.Invoke();
            return "";
        }, 560);
    }

    void OpenDeleteAsset(JsonNode a) => Ask($"Delete {a.Txt("tag")}?",
        "It is removed from Snipe-IT (Snipe-IT keeps it in its deleted list).", "Delete", async () =>
        {
            if (await Do($"/api/assets/hardware/{a.Num("id")}/delete", new JsonObject(), "Deleted", "POST", false))
            {
                CloseDrawer();
                await RefreshKinds("hardware", "overview");
            }
        });

    // ---------------- stock forms
    FormField[] StockFields(string kind, JsonNode? x = null)
    {
        var fields = new List<FormField>();
        fields.AddRange(CoField(x?.Num("company_id")));
        fields.Add(F.Row(
            F.Text("name", "Name", x.Txt("name")).Req(),
            F.Select("category_id", "Category", WithEmpty(CatOpts(CatType[kind]), "Choose category…"), x.Txt("category_id")).Req().Note("Not listed? Add it under Catalogue.")));
        fields.Add(F.Select("manufacturer_id", "Manufacturer", WithEmpty(MakerOpts()), x.Txt("manufacturer_id")));

        if (kind == "licenses")
        {
            fields.Add(F.Row(F.Text("seats", "Seats", x != null ? x.Num("seats").ToString() : "1").Req(), F.Text("serial", "Product key")));
            fields.Add(F.Row(F.Text("license_name", "Licensed to", x.Txt("licensed_to")), F.Text("license_email", "Licence e-mail", x.Txt("license_email"))));
            fields.Add(F.Date("expiration_date", "Expires", RawDay(x.Txt("expires"))));
        }
        else
        {
            fields.Add(F.Row(
                F.Text("qty", "Quantity", x != null ? x.Num("qty").ToString() : "1").Req(),
                F.Text("min_amt", "Warn below", x != null && x.Num("min") > 0 ? x.Num("min").ToString() : "")));
            fields.Add(F.Select("location_id", "Location", WithEmpty(LocOpts()), x.Txt("location_id")));
        }

        if (kind == "consumables") fields.Add(F.Text("item_no", "Item no.", x.Txt("item_no")));
        if (kind is "accessories" or "consumables") fields.Add(F.Text("model_number", "Model no.", x.Txt("model_number")));
        if (kind == "components") fields.Add(F.Text("serial", "Serial", x.Txt("serial")));

        fields.Add(F.Row(F.Select("supplier_id", "Supplier", WithEmpty(SupOpts()), x.Txt("supplier_id")), F.Text("order_number", "Order no.", x.Txt("order"))));
        fields.Add(F.Row(F.Date("purchase_date", "Purchase date", RawDay(x.Txt("purchase_date"))), F.Text("purchase_cost", "Cost each", StripNum(x.Txt("purchase_cost")))));
        fields.Add(F.Area("notes", "Notes", x.Txt("notes")));
        return fields.ToArray();
    }

    void OpenNewStock(string kind) => Form.Open($"New {StockLabel[kind]}", StockFields(kind), "Add", async v =>
    {
        var body = BuildBody(v, new[] { "company_id", "category_id", "manufacturer_id", "seats", "qty", "min_amt", "location_id", "supplier_id" },
            new[] { "purchase_cost" }, new[] { "expiration_date", "purchase_date" });
        var (_, err, _) = await Api.Call("POST", $"/api/assets/stock/{kind}", body);
        if (err != "") return err;
        Overlay.I.Toast("Added");
        await RefreshKinds(kind, "overview");
        return "";
    }, 620);

    void OpenEditStock(string kind, JsonNode x) => Form.Open($"Edit {x.Txt("name")}", StockFields(kind, x), "Save", async v =>
    {
        var body = BuildBody(v, new[] { "company_id", "category_id", "manufacturer_id", "seats", "qty", "min_amt", "location_id", "supplier_id" },
            new[] { "purchase_cost" }, new[] { "expiration_date", "purchase_date" });
        var (_, err, _) = await Api.Call("POST", $"/api/assets/stock/{kind}/{x.Num("id")}", body);
        if (err != "") return err;
        Overlay.I.Toast("Saved");
        CloseDrawer();
        await RefreshKinds(kind);
        return "";
    }, 620);

    void OpenHandOut(string kind, JsonNode x)
    {
        _ = Task.WhenAll(LoadTab("people", false), LoadTab("hardware", false));
        int id = x.Num("id");
        var title = kind == "licenses" ? $"Give a seat of {x.Txt("name")}" : kind == "components" ? $"Fit {x.Txt("name")} into an asset" : $"Hand out {x.Txt("name")}";
        var fields = new List<FormField>();
        if (kind == "components")
        {
            fields.Add(F.Select("asset_id", "Asset", WithEmpty(AssetOpts(), "Choose asset…")).Req());
            fields.Add(F.Text("qty", "How many", "1"));
        }
        else
        {
            fields.Add(F.Select("user_id", "To person", WithEmpty(PersonOpts(), "Choose person…")).Req());
            if (kind != "licenses") fields.Add(F.Text("qty", "How many", "1"));
        }
        fields.Add(F.Text("note", "Note"));

        Form.Open(title, fields.ToArray(), kind == "licenses" ? "Give seat" : "Hand out", async v =>
        {
            var body = BuildBody(v, new[] { "asset_id", "user_id", "qty" }, Array.Empty<string>(), Array.Empty<string>());
            var (_, err, _) = await Api.Call("POST", $"/api/assets/stock/{kind}/{id}/checkout", body);
            if (err != "") return err;
            Overlay.I.Toast("Done");
            await RefreshKinds(kind, "people");
            return "";
        }, 500);
    }

    void OpenDeleteStock(string kind, JsonNode x) => Ask($"Delete {x.Txt("name")}?", "It is removed from Snipe-IT.", "Delete", async () =>
    {
        if (await Do($"/api/assets/stock/{kind}/{x.Num("id")}/delete", new JsonObject(), "Deleted", "POST", false))
        {
            CloseDrawer();
            await RefreshKinds(kind);
        }
    });

    void OpenGiveToForm(int personId)
    {
        var people = _lists.GetValueOrDefault("people") ?? new();
        var hw = _lists.GetValueOrDefault("hardware") ?? new();
        var who = people.FirstOrDefault(p => p.Num("id") == personId);
        var ready = hw.Where(a => a.IsOn("can_checkout"))
            .Select(a => (a.Txt("id"), Fmt.Join($"{a.Txt("tag")} {(a.Txt("name") is { Length: > 0 } nm ? nm : a.Txt("model"))}".Trim(), a.Txt("model"), a.Txt("category"))))
            .ToList();
        Form.Open($"Give equipment to {who?.Txt("name") ?? "this person"}", new[]
        {
            F.Select("asset_id", "Asset", WithEmpty(ready, "Choose asset…")).Req().Note("Ready-to-deploy assets in your companies"),
            F.Text("note", "Note"),
        }, "Assign", async v =>
        {
            if (!TryInt(v, "asset_id", out var aid) || aid <= 0) return "Choose an asset.";
            var body = new JsonObject { ["to"] = "user", ["user_id"] = personId, ["note"] = v.Txt("note") };
            var (_, err, _) = await Api.Call("POST", $"/api/assets/hardware/{aid}/checkout", body);
            if (err != "") return err;
            Overlay.I.Toast("Assigned");
            await RefreshKinds("hardware", "people");
            return "";
        }, 520);
    }

    // ---------------- drawers
    async Task OpenAssetDrawer(int id, JsonNode fallback)
    {
        JsonNode? d = null;
        string qrSvg = "", err = "";
        Action redraw = () => { };

        async Task LoadDetail()
        {
            var (res, e, _) = await Api.Call("GET", $"/api/assets/hardware/{id}");
            if (e != "") err = e;
            else d = res;
            redraw();
            var (lbl, le, _) = await Api.Call("GET", $"/api/assets/labels?ids={id}&style=brand");
            if (le == "") qrSvg = lbl.Rows("items").FirstOrDefault()?.Txt("qr") ?? "";
            redraw();
        }

        redraw = Drawer(fallback.Txt("name") is { Length: > 0 } fn ? fn : fallback.Txt("model", "Loading…"),
            Fmt.Join(fallback.Txt("tag"), fallback.Txt("model")), u =>
            {
                var x = d?["asset"] ?? fallback;
                if (CanWrite && d != null)
                {
                    u.Row(
                        U.Primary(x.Txt("assigned") != "" ? "Move" : "Assign", () => OpenAssignAsset(x), "lucide:upload"),
                        x.Txt("assigned") != "" ? U.Small("Return", () => OpenReturnAsset(x), "lucide:download") : null,
                        U.Small("Edit", () => OpenEditAsset(x), "lucide:pencil"),
                        U.Small("Audited", async () =>
                        {
                            if (await Do("/api/assets/audit", new JsonObject { ["ids"] = new JsonArray((JsonNode)id) }, "Marked audited", "POST", false))
                                await RefreshKinds("hardware");
                        }, "lucide:check"),
                        U.Small("Maintenance", () => OpenMaintForm(x, () => _ = LoadDetail()), "lucide:wrench"),
                        CanDelete ? U.Small("", () => OpenDeleteAsset(x), "lucide:trash-2", "danger") : null);
                }

                u.Row(
                    U.Badge(x.Txt("status"), StatusTone(x.Txt("status_meta"))),
                    x.Txt("assigned") != "" ? U.T($"with {x.Txt("assigned")}" + (x.Txt("last_checkout") != "" ? $" since {Day10(x.Txt("last_checkout"))}" : ""), 13, 600) : null);

                u.Kv(
                    ("Company", x.Txt("company")), ("Asset tag", x.Txt("tag")), ("Serial", x.Txt("serial")),
                    ("Model", Fmt.Join(x.Txt("manufacturer"), x.Txt("model"), x.Txt("model_number"))),
                    ("Category", x.Txt("category")), ("Location", x.Txt("location")), ("Supplier", x.Txt("supplier")),
                    ("Order no.", x.Txt("order")), ("Bought", Day10(x.Txt("purchase_date"))), ("Cost", x.Txt("purchase_cost")),
                    ("Book value", x.Txt("book_value")), ("Warranty until", Day10(x.Txt("warranty_expires"))),
                    ("Expected back", Day10(x.Txt("expected_checkin"))), ("Last audit", Day10(x.Txt("last_audit"))),
                    ("Next audit", Day10(x.Txt("next_audit"))), ("End of life", Day10(x.Txt("eol"))));

                if (x.Txt("notes") is { Length: > 0 } nt) u.Text(nt, 13);
                if (err != "") u.Note(err, "crit");
                if (d == null && err == "") u.Faint("Loading…");

                if (qrSvg != "")
                {
                    u.Panel("", "", p =>
                    {
                        var h = K.H(14);
                        h.AddChild(U.Svg(qrSvg, 96));
                        var v = K.V(6);
                        v.AddChild(U.T(x.Txt("tag"), 14, 700));
                        v.AddChild(U.M("Scan to open this asset in the dashboard", 12));
                        v.AddChild(U.Small("Print label", () => _ = OpenLabelModal(new List<int> { id }), "lucide:printer"));
                        h.AddChild(v);
                        p.Add(h);
                    });
                }

                var maint = d.Rows("maintenance");
                if (maint.Count > 0)
                {
                    u.Panel("Maintenance", $"{maint.Count}", p =>
                        p.Items(maint, (i, m) => i.Item(m.Txt("title"), Fmt.Join(m.Txt("type"), Day10(m.Txt("start")), m.Txt("done") != "" ? "done " + Day10(m.Txt("done")) : "in progress", m.Txt("cost")))));
                }

                var hist = d.Rows("history");
                if (hist.Count > 0)
                {
                    u.Panel("History", $"{hist.Count}", p =>
                        p.Items(hist, (i, h) => i.Item(h.Txt("action") + (h.Txt("target") != "" ? " → " + h.Txt("target") : ""),
                            Fmt.Join(h.Txt("at").Length >= 16 ? h.Txt("at")[..16] : h.Txt("at"), h.Txt("by"), h.Txt("note")))));
                }
            }, 640);

        await LoadDetail();
    }

    void OpenStockDrawer(string kind, JsonNode x)
    {
        bool lic = kind == "licenses";
        int id = x.Num("id");
        List<JsonNode>? seats = null;
        Action redraw = () => { };

        async Task LoadSeats()
        {
            if (!lic) return;
            var (r, err, _) = await Api.Call("GET", $"/api/assets/license/{id}/seats");
            if (err != "") Overlay.I.Toast(err, true);
            else seats = r.Rows("items");
            redraw();
        }

        redraw = Drawer(x.Txt("name"), Fmt.Join(x.Txt("category"), x.Txt("manufacturer")), u =>
        {
            if (CanWrite)
            {
                bool canOut = lic ? x.Num("free") > 0 : x.Num("remaining") > 0;
                u.Row(
                    U.Btn(lic ? "Give a seat" : kind == "components" ? "Fit into asset" : "Hand out", () => OpenHandOut(kind, x), "lucide:upload", "primary", canOut),
                    U.Small("Edit", () => OpenEditStock(kind, x), "lucide:pencil"),
                    CanDelete ? U.Small("", () => OpenDeleteStock(kind, x), "lucide:trash-2", "danger") : null);
            }

            if (lic)
                u.Kv(("Company", x.Txt("company")), ("Seats", $"{x.Num("free")} free of {x.Num("seats")}"), ("Expires", Day10(x.Txt("expires"))),
                    ("Licensed to", x.Txt("licensed_to")), ("E-mail", x.Txt("license_email")), ("Supplier", x.Txt("supplier")),
                    ("Order no.", x.Txt("order")), ("Bought", Day10(x.Txt("purchase_date"))), ("Cost", x.Txt("purchase_cost")));
            else
                u.Kv(("Company", x.Txt("company")), ("In stock", $"{x.Num("remaining")} of {x.Num("qty")}"), ("Warn below", x.Num("min") > 0 ? x.Num("min").ToString() : ""),
                    ("Location", x.Txt("location")), ("Model no.", x.Txt("model_number")), ("Item no.", x.Txt("item_no")), ("Serial", x.Txt("serial")),
                    ("Supplier", x.Txt("supplier")), ("Order no.", x.Txt("order")), ("Bought", Day10(x.Txt("purchase_date"))), ("Cost each", x.Txt("purchase_cost")));

            if (x.Txt("notes") is { Length: > 0 } nt) u.Text(nt, 13);

            if (lic)
            {
                u.Panel("Seats", "", p =>
                {
                    if (seats == null) { p.Faint("Loading…"); return; }
                    p.Items(seats, (i, s) =>
                    {
                        bool isFree = s.IsOn("free");
                        int seatId = s.Num("id");
                        var who = isFree ? "Free" : (s.Txt("user") is { Length: > 0 } su ? su : s.Txt("asset"));
                        i.Item(who, s.Txt("name"), null, null,
                            !isFree && CanWrite ? U.Small("Free", () => Ask("Free this seat?", $"{who} loses this licence seat.", "Free seat", async () =>
                            {
                                if (await Do($"/api/assets/license/{id}/seats/{seatId}/free", new JsonObject(), "Seat freed", "POST", false))
                                {
                                    await LoadSeats();
                                    await RefreshKinds(kind, "people");
                                }
                            }, false)) : null);
                    });
                });
            }
        }, 560);

        if (lic) _ = LoadSeats();
    }

    void OpenSimDrawer(JsonNode x)
    {
        var holder = x.Txt("assigned_name") is { Length: > 0 } an ? an : x.Txt("device");
        var displayTag = x.Txt("number") is { Length: > 0 } nm ? nm : x.Txt("asset_tag");

        Drawer(displayTag, Fmt.Join(x.Txt("carrier"), x.Txt("plan"), x.Txt("asset_tag")), u =>
        {
            if (CanWrite)
            {
                u.Row(
                    U.Primary(holder != "" ? "Move" : "Assign", () => { _ = LoadTab("people", false); OpenAssignAsset(x, displayTag, holder); }, "lucide:upload"),
                    holder != "" ? U.Small("Return", () => OpenReturnAsset(x, displayTag, holder), "lucide:download") : null,
                    U.Small(_canBill ? "Edit SIM & plan" : "Edit SIM", () => OpenEditSim(x), "lucide:pencil"));
            }

            u.Row(
                U.Badge(x.Txt("status"), SimTone(x.Txt("status"))),
                holder != "" ? U.T($"with {holder}", 13, 600) : null,
                x.Txt("roaming") == "On" ? U.Badge("Roaming on", "warn") : null);

            u.Kv(("Phone number", x.Txt("number")), ("ICCID", x.Txt("iccid")), ("Carrier", x.Txt("carrier")),
                ("Company", x.Txt("company")), ("Asset tag", x.Txt("asset_tag")), ("In device", x.Txt("device")));

            u.Panel("Plan", "", p =>
            {
                if (x.Num("line_id") <= 0 && x.Txt("line_id") == "") { p.Faint("No phone-bill line is linked to this SIM."); return; }
                var kv = new List<(string, string)>
                {
                    ("Plan", x.Txt("plan")), ("Data", x.Txt("data_pack")), ("Local minutes", x.Txt("local_mins")), ("International minutes", x.Txt("intl_mins")),
                };
                if (_seesCosts)
                {
                    kv.Add(("Monthly cost", x["monthly_cost"] != null ? $"{x.Dbl("monthly_cost")} AED (+VAT {x.Dbl("monthly_cost_vat")})" : ""));
                    kv.Add(("Billed", x["billing_active"] != null && !x.IsOn("billing_active") ? "No (suspended / lost)" : "Yes"));
                }
                p.Kv(kv.ToArray());
            });

            var bills = x.Rows("bills");
            if (_seesCosts && bills.Count > 0)
            {
                bills.Reverse();
                u.Panel("Recent bills", "", p =>
                {
                    p.Kv(bills.Select(b => (b.Txt("month"), (b["amount"] != null ? $"{b.Dbl("amount")} AED" : "—") + (b.Txt("remark") != "" ? " · " + b.Txt("remark") : ""))).ToArray());
                });
            }

            u.Faint("Changes here and in Phone bills are kept in step: the holder lives in Snipe-IT, the plan and cost in Phone bills.");
        }, 560);
    }

    void OpenEditSim(JsonNode x)
    {
        var fields = new List<FormField>
        {
            F.Text("number", "Phone number (MSISDN)", x.Txt("number")),
            F.Text("iccid", "ICCID", x.Txt("iccid")),
            F.Select("status", "Status", SimStatuses.Select(s => (s, s)), x.Txt("status", "Active")),
            F.Check("roaming", "Roaming on", x.Txt("roaming") == "On"),
        };
        if (_canBill)
        {
            fields.Add(F.Text("plan", "Plan", x.Txt("plan")));
            fields.Add(F.Text("monthly_cost", "Monthly cost (excl. VAT)", x["monthly_cost"] != null ? x.Dbl("monthly_cost").ToString(System.Globalization.CultureInfo.InvariantCulture) : ""));
            fields.Add(F.Text("data_pack", "Data", x.Txt("data_pack")));
            fields.Add(F.Text("local_mins", "Local minutes", x.Txt("local_mins")));
            fields.Add(F.Text("intl_mins", "International minutes", x.Txt("intl_mins")));
        }

        Form.Open($"SIM {x.Txt("number")}", fields.ToArray(), "Save", async v =>
        {
            var body = BuildBody(v, Array.Empty<string>(), new[] { "monthly_cost" }, Array.Empty<string>());
            body["roaming"] = v.IsOn("roaming") ? "On" : "Off";
            var (_, err, _) = await Api.Call("POST", $"/api/assets/sims/{x.Num("id")}", body);
            if (err != "") return err;
            Overlay.I.Toast("Saved — Phone bills updated too");
            CloseDrawer();
            await RefreshKinds("sims", "hardware");
            return "";
        }, 520);
    }

    async Task OpenPersonDrawer(JsonNode p0)
    {
        int id = p0.Num("id");
        JsonNode? d = null;
        string err = "";
        Action redraw = () => { };

        redraw = Drawer(p0.Txt("name", "…"), Fmt.Join(p0.Txt("username"), p0.Txt("title"), p0.Txt("department")), u =>
        {
            var p = d?["person"] ?? p0;
            if (CanWrite && d != null)
            {
                u.Row(U.Primary("Give equipment", async () =>
                {
                    CloseDrawer();
                    await Task.WhenAll(LoadTab("people", false), LoadTab("hardware", false));
                    OpenGiveToForm(p.Num("id"));
                }, "lucide:plus"));
            }
            u.Kv(("Company", p.Txt("company")), ("E-mail", p.Txt("email")), ("Location", p.Txt("location")));
            u.H("Everything they hold");
            if (err != "") u.Note(err, "crit");
            else if (d == null) u.Faint("Loading…");
            else
            {
                var items = d.Rows("items");
                if (items.Count == 0) u.Faint("Nothing assigned.");
                else u.Items(items, (i, it) => i.Item(it.Txt("name"), Fmt.Join(it.Txt("kind"), it.Txt("tag"), it.Txt("serial"), it.Txt("category"), it.Txt("company"))));
            }
        }, 560);

        var (res, e, _) = await Api.Call("GET", $"/api/assets/person/{id}");
        if (e != "") err = e;
        else d = res;
        redraw();
    }
}

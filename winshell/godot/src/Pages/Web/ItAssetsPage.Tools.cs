// Assets tools (web: components/assets/AssetTools.tsx): export menu, import with dry run, scan lookup, and QR label preview.
using System;
using System.Collections.Generic;
using System.IO;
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
    static readonly (string fmt, string label)[] ExportFmts = { ("xlsx", "Excel (.xlsx)"), ("csv", "CSV (.csv)"), ("xml", "XML (.xml)") };
    static readonly (string key, string label, double w, double h, bool sheet)[] LabelSizes =
    {
        ("24", "Tape 24 mm", 64, 24, false),
        ("36", "Tape 36 mm", 80, 36, false),
        ("50x25", "50 × 25 mm", 50, 25, false),
        ("62x29", "62 × 29 mm (Brother DK)", 62, 29, false),
        ("a4", "A4 sheet · 3 × 8 (70 × 37 mm)", 70, 37, true),
        ("letter", "Letter sheet · 3 × 10 (Avery 5160)", 66.7, 25.4, true),
    };
    static readonly (string key, string label)[] QrStyles = { ("classic", "Classic"), ("dots", "Dots"), ("rounded", "Rounded"), ("brand", "Brand colour") };

    void ShowExportMenu(Control anchor, string kind, List<int>? selected)
    {
        string Url(string fmt, string extra = "") => $"/api/assets/export/{kind}?fmt={fmt}{extra}";
        var items = new List<(string icon, string label, Action? act, bool danger)>();
        bool hasSel = selected is { Count: > 0 };
        var selIds = hasSel ? string.Join(",", selected!) : "";

        foreach (var (f, l) in ExportFmts)
        {
            var fmt = f;
            items.Add(("lucide:download", hasSel ? $"Selected ({selected!.Count}) · {l}" : l, () => _ = Download(Url(fmt, hasSel ? $"&ids={selIds}" : ""), $"{kind}.{fmt}"), false));
        }
        if (hasSel)
        {
            items.Add(("", "-", null, false));
            foreach (var (f, l) in ExportFmts)
            {
                var fmt = f;
                items.Add(("lucide:download", $"All · {l}", () => _ = Download(Url(fmt), $"{kind}.{fmt}"), false));
            }
        }
        items.Add(("", "-", null, false));
        foreach (var (f, l) in ExportFmts)
        {
            var fmt = f;
            items.Add(("lucide:file-spreadsheet", $"Template · {l}", () => _ = Download(Url(fmt, "&template=1"), $"{kind}-template.{fmt}"), false));
        }
        if (CanWrite)
        {
            items.Add(("", "-", null, false));
            items.Add(("lucide:upload", "Import / bulk update…", () => OpenImportModal(kind), false));
        }

        Overlay.I.Menu("ia-export", anchor, items, 260, true, hasSel ? $"Selected ({selected!.Count})" : "Everything you can see");
    }

    void OpenImportModal(string kind)
    {
        var label = TabsList.FirstOrDefault(t => t.id == kind).label ?? kind;
        JsonObject? fileObj = null;
        JsonNode? plan = null;
        List<JsonNode>? results = null;
        string show = "all", err = "";
        bool busy = false;
        int doneProg = 0, totalProg = 0;
        Action redraw = () => { };

        async Task RunDry(string localPath)
        {
            var fi = new FileInfo(localPath);
            if (fi.Length > 5 * 1024 * 1024) { err = "The file is larger than 5 MB."; redraw(); return; }
            var up = ReadUpload(localPath, 5);
            if (up == null) return;
            fileObj = new JsonObject { ["name"] = up.Txt("name"), ["data"] = up.Txt("data") };
            err = ""; plan = null; results = null; busy = true; redraw();
            var (res, e, _) = await Api.Call("POST", $"/api/assets/import/{kind}?commit=0", fileObj);
            busy = false;
            if (e != "") err = e;
            else plan = res;
            redraw();
        }

        async Task Commit()
        {
            if (fileObj == null || plan == null || busy) return;
            busy = true; err = "";
            var all = new List<JsonNode>();
            int? start = 0;
            totalProg = plan.Rows("plan").Count;
            doneProg = 0;
            redraw();
            while (start != null)
            {
                var (res, e, _) = await Api.Call("POST", $"/api/assets/import/{kind}?commit=1&start={start}&count=20", fileObj.DeepClone());
                if (e != "") { err = e; break; }
                all.AddRange(res.Rows("results"));
                doneProg = all.Count;
                totalProg = res.Num("total") > 0 ? res.Num("total") : totalProg;
                start = res?["next"] != null ? res.Num("next") : null;
                redraw();
            }
            busy = false;
            results = all;
            redraw();
            await RefreshKinds(kind, "overview");
        }

        redraw = Drawer($"Import {label}", "Rows are matched by id, asset tag or serial. Nothing is saved until you press Apply.", u =>
        {
            if (results == null)
            {
                u.Row(
                    U.Btn(fileObj != null ? fileObj.Txt("name") : "Choose an .xlsx, .csv or .xml file", () =>
                        FilePicker.Open($"Import {label}", new[] { "xlsx", "csv", "xml" }, "Documents", p => _ = RunDry(p)),
                        "lucide:upload", "", !busy));
                u.Faint("Use Export → Import template for the columns.");
            }
            if (busy && plan == null) u.Faint("Checking the file…");
            if (err != "") u.Note(err, "crit");
            if (busy && plan != null) u.Progress("Applying changes…", totalProg > 0 ? doneProg * 100.0 / totalProg : 0, $"{doneProg}/{totalProg}");

            if (plan != null && results == null)
            {
                var sum = plan["summary"];
                int todo = sum.Num("create") + sum.Num("update");
                u.Row(U.Chips(show, id => { show = id; redraw(); }, new[]
                {
                    ("all", $"All {plan.Num("rows")}"),
                    ("create", $"New {sum.Num("create")}"),
                    ("update", $"Update {sum.Num("update")}"),
                    ("error", $"Errors {sum.Num("error")}"),
                }), U.M($"{sum.Num("skip")} unchanged", 12));

                var vis = plan.Rows("plan").Where(x => x.Txt("action") != "skip" && (show == "all" || x.Txt("action") == show)).Take(400).ToList();
                if (vis.Count == 0) u.Faint("Nothing in this group.");
                else u.Table($"ia-imp-{kind}", vis, new[]
                {
                    new Col("Row", x => x.Num("row"), W: 60),
                    new Col("Item", x => x.Txt("key", "—"), W: 140),
                    new Col("Action", x => U.Badge(x.Txt("action") switch { "create" => "New", "update" => "Update", _ => "Error" }, x.Txt("action") switch { "create" => "ok", "update" => "info", _ => "crit" }), W: 90),
                    new Col("What changes", x =>
                    {
                        if (x.Txt("error") is { Length: > 0 } xe) return xe;
                        if (x["changes"] is JsonObject ch)
                            return string.Join(" · ", ch.Select(kv =>
                            {
                                var arr = kv.Value as JsonArray;
                                var a = arr is { Count: > 0 } ? arr[0]?.ToString() ?? "" : "";
                                var b = arr is { Count: > 1 } ? arr[1]?.ToString() ?? "" : "";
                                return a != "" ? $"{kv.Key}: {a} → {b}" : $"{kv.Key}: {b}";
                            }));
                        return "";
                    }, Flex: 2),
                });

                u.Row(
                    U.Primary(busy ? $"Saving {doneProg}/{totalProg}…" : todo > 0 ? $"Apply {todo} change{(todo == 1 ? "" : "s")}" : "Nothing to apply", () => _ = Commit(), "lucide:check", !busy && todo > 0),
                    U.Btn("Cancel", CloseDrawer, "", "", !busy));
            }

            if (results != null)
            {
                int saved = results.Count(r => r.IsOn("ok") && r.Txt("action") != "skip");
                int failed = results.Count(r => !r.IsOn("ok"));
                u.Note($"{saved} saved" + (failed > 0 ? $", {failed} failed — download the result report." : "."), failed > 0 ? "warn" : "ok");
                if (failed > 0)
                {
                    foreach (var r in results.Where(r => !r.IsOn("ok")).Take(20))
                        u.Faint($"Row {r.Num("row")} {r.Txt("key")}: {r.Txt("error")}");
                }
                u.Row(
                    failed > 0 ? U.Btn("Result report", () =>
                    {
                        var csvRows = new List<IEnumerable<object?>> { new[] { "row", "key", "action", "result", "error" } };
                        foreach (var r in results) csvRows.Add(new object?[] { r.Num("row"), r.Txt("key"), r.Txt("action"), r.IsOn("ok") ? "ok" : "failed", r.Txt("error") });
                        SaveCsv($"import-{kind}-result.csv", csvRows);
                    }, "lucide:download") : null,
                    U.Primary("Close", CloseDrawer));
            }
        }, 760);
    }

    void OpenScanModal()
    {
        // Camera BarcodeDetector is browser-only; desktop shell looks up typed/pasted tags, serials or links.
        Form.Open("Scan an asset", new[]
        {
            F.Info("Type or scan (USB scanner) the asset tag, serial number or dashboard link. Camera scanning is available in the browser."),
            F.Text("code", "Asset tag, serial or link").Req(),
        }, "Open", async v =>
        {
            var code = v.Txt("code").Trim();
            var (res, err, _) = await Api.Call("GET", "/api/assets/find?q=" + Uri.EscapeDataString(code));
            if (err != "") return err;
            int id = res.Num("id");
            if (id <= 0) return "Asset not found.";
            _tab = "hardware";
            _ = OpenAssetDrawer(id, new JsonObject { ["id"] = id });
            return "";
        }, 460, "lucide:qr-code");
    }

    async Task OpenLabelModal(List<int> ids)
    {
        if (ids.Count == 0) return;
        string size = Local.Get("ia.label.size", "62x29");
        string qrStyle = Local.Get("ia.label.qr", "classic");
        bool shortCo = Local.Get("ia.label.shortCo", "1") != "0";
        bool fTag = true, fSerial = true, fName = true, fCompany = true;
        try
        {
            if (JsonNode.Parse(Local.Get("ia.label.fields", "")) is JsonObject fo)
            {
                fTag = fo["tag"] == null || fo.IsOn("tag");
                fSerial = fo["serial"] == null || fo.IsOn("serial");
                fName = fo["name"] == null || fo.IsOn("name");
                fCompany = fo["company"] == null || fo.IsOn("company");
            }
        }
        catch { }

        List<JsonNode>? items = null;
        string err = "";
        bool loading = false;
        Action redraw = () => { };
        var idsKey = string.Join(",", ids);

        async Task LoadLabels()
        {
            loading = true; err = ""; redraw();
            var (res, e, _) = await Api.Call("GET", $"/api/assets/labels?ids={idsKey}&style={qrStyle}");
            loading = false;
            if (e != "") err = e;
            else items = res.Rows("items");
            redraw();
        }

        void SaveFields() => Local.Set("ia.label.fields", new JsonObject { ["tag"] = fTag, ["serial"] = fSerial, ["name"] = fName, ["company"] = fCompany }.ToJsonString());

        redraw = Drawer($"Print {ids.Count} label{(ids.Count == 1 ? "" : "s")}", "Preview QR labels; use browser print for thermal/sheet printers.", u =>
        {
            var curSize = LabelSizes.FirstOrDefault(x => x.key == size);
            if (string.IsNullOrEmpty(curSize.key)) curSize = LabelSizes[3];

            u.Row(U.Select(size, LabelSizes.Select(x => (x.key, x.label)), v => { size = v; Local.Set("ia.label.size", v); redraw(); }, 250));
            u.Row(
                U.Btn("Asset tag", () => { fTag = !fTag; SaveFields(); redraw(); }, fTag ? "lucide:check" : "", fTag ? "sm primary" : "sm"),
                U.Btn("Serial", () => { fSerial = !fSerial; SaveFields(); redraw(); }, fSerial ? "lucide:check" : "", fSerial ? "sm primary" : "sm"),
                U.Btn("Model / name", () => { fName = !fName; SaveFields(); redraw(); }, fName ? "lucide:check" : "", fName ? "sm primary" : "sm"),
                U.Btn("Company / site", () => { fCompany = !fCompany; SaveFields(); redraw(); }, fCompany ? "lucide:check" : "", fCompany ? "sm primary" : "sm"));
            u.Row(U.Chips(qrStyle, s => { qrStyle = s; Local.Set("ia.label.qr", s); _ = LoadLabels(); }, QrStyles));
            if (!curSize.sheet && qrStyle == "brand")
                u.Note("Thermal printers print colour as grey - Dots or Classic scan best", "info");
            u.Row(U.Switch(shortCo, b => { shortCo = b; Local.Set("ia.label.shortCo", b ? "1" : "0"); redraw(); }), U.T("Short company names", 13));

            if (err != "") u.Note(err, "crit");
            if (items == null && err == "") { u.Faint("Making QR codes…"); return; }
            if (items == null) return;

            u.Faint($"Preview{(items.Count > 6 ? $" (first 6 of {items.Count})" : "")}{(loading ? " · Updating QR…" : "")}. For exact mm printing at 100 % scale, open in the browser.");
            u.Grid(220, items.Take(6).Select(a => u.Card(c =>
            {
                var h = K.H(10);
                var qr = a.Txt("qr");
                if (qr != "") h.AddChild(U.Svg(qr, 72));
                var v = K.V(2);
                if (fTag && a.Txt("tag") != "") v.AddChild(U.T(a.Txt("tag"), 13, 700));
                if (fSerial && a.Txt("serial") != "") v.AddChild(U.M("S/N " + a.Txt("serial"), 11.5f));
                var nm = a.Txt("name") is { Length: > 0 } n ? n : a.Txt("model");
                if (fName && nm != "") v.AddChild(U.T(nm, 11.5f));
                var co = shortCo && a.Txt("company_short") != "" ? a.Txt("company_short") : a.Txt("company");
                if (fCompany && co != "") v.AddChild(U.M(co, 11));
                h.AddChild(v);
                c.Add(h);
            })));

            if (ids.Count > items.Count)
                u.Note($"{ids.Count - items.Count} item(s) skipped — not yours or not found.", "warn");

            // Browser print dialog is required for @page mm thermal/sheet layout.
            u.Row(U.Primary("Print in browser", () => OpenWeb("/consoles/assets?tab=hardware"), "lucide:printer"), U.Btn("Close", CloseDrawer));
        }, 680);

        await LoadLabels();
    }
}

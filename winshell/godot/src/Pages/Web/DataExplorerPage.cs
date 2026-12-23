// Data Explorer (web: pages/DataExplorer.tsx): load live datasets or local CSV/JSON with native preview; drag-and-drop builder opens in browser.
using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Shell;
using Nexus.Shell.Ui;

namespace Nexus.Shell.Pages;

[Route("/data-explorer")]
public partial class DataExplorerPage : Live
{
    sealed record Src(string Key, string Label, string Sub, string Icon, bool Allowed);
    static readonly Regex DateRe = new(@"^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2})?(\.\d+)?(Z|[+-]\d{2}:?\d{2})?)?$", RegexOptions.Compiled);
    static readonly Regex NumRe = new(@"^-?\d+(\.\d+)?$", RegexOptions.Compiled);
    static readonly Regex IdRe = new(@"(^|[._])(id|vmid|number|phone|ip|year)$", RegexOptions.IgnoreCase | RegexOptions.Compiled);

    string _src = "", _label = "", _loadErr = "";
    bool _busy;
    List<JsonObject>? _rows;
    List<(string key, bool measure, bool temporal)> _fields = new();
    protected override string Title => "Data Explorer"; protected override string HeadIcon => "lucide:bar-chart-3";
    protected override Task Load() => Task.CompletedTask;

    static string? Iso(JsonNode? t) => t is JsonValue && double.TryParse(t.ToString(), NumberStyles.Float, CultureInfo.InvariantCulture, out var n) && n > 0
        ? DateTimeOffset.FromUnixTimeMilliseconds((long)(n > 1e12 ? n : n * 1000)).UtcDateTime.ToString("o") : null;
    static double? Pct(JsonNode? v) => v is JsonValue && double.TryParse(v.ToString(), NumberStyles.Float, CultureInfo.InvariantCulture, out var d) ? Math.Round(d * 1000) / 10 : null;

    static void Flatten(JsonObject o, JsonObject target, string pre = "")
    {
        foreach (var kv in o)
        {
            var k = pre != "" ? $"{pre}.{kv.Key}" : kv.Key;
            if (kv.Value is JsonObject child && pre == "") Flatten(child, target, k);
            else if (kv.Value is JsonArray arr) target[k] = string.Join(", ", arr.Select(x => x?.ToString() ?? ""));
            else target[k] = kv.Value?.DeepClone();
        }
    }

    static List<JsonObject> ParseCsv(string text)
    {
        text = text.TrimStart('\uFEFF');
        var first = text.Split(new[] { "\r\n", "\n", "\r" }, 2, StringSplitOptions.None).FirstOrDefault() ?? "";
        var sep = new[] { ',', ';', '\t' }.OrderByDescending(c => first.Split(c).Length).First();
        var grid = new List<List<string>>(); var row = new List<string>(); var cur = new StringBuilder(); bool q = false;
        for (int i = 0; i < text.Length; i++)
        {
            char c = text[i];
            if (q) { if (c == '"') { if (i + 1 < text.Length && text[i + 1] == '"') { cur.Append('"'); i++; } else q = false; } else cur.Append(c); }
            else if (c == '"') q = true;
            else if (c == sep) { row.Add(cur.ToString()); cur.Clear(); }
            else if (c is '\n' or '\r') { if (c == '\r' && i + 1 < text.Length && text[i + 1] == '\n') i++; row.Add(cur.ToString()); grid.Add(row); row = new(); cur.Clear(); }
            else cur.Append(c);
        }
        if (cur.Length > 0 || row.Count > 0) { row.Add(cur.ToString()); grid.Add(row); }
        grid = grid.Where(r => r.Any(x => x.Trim() != "")).ToList();
        if (grid.Count == 0) return new();
        var head = grid[0].Select((h, i) => h.Trim() != "" ? h.Trim() : $"column {i + 1}").ToList();
        var outRows = new List<JsonObject>();
        foreach (var r in grid.Skip(1))
        {
            var o = new JsonObject();
            for (int i = 0; i < head.Count; i++) o[head[i]] = i < r.Count && r[i] != "" ? r[i] : null;
            outRows.Add(o);
        }
        return outRows;
    }

    void Infer(List<JsonObject> rows)
    {
        var keys = rows.Take(500).SelectMany(r => r.Select(kv => kv.Key)).Distinct().ToList();
        _fields = keys.Select(k =>
        {
            var vals = rows.Take(500).Select(r => r[k]).Where(v => v != null && v.ToString() != "").ToList();
            bool num = vals.Count > 0 && vals.All(v => (v is JsonValue jv && (jv.TryGetValue<double>(out _) || jv.TryGetValue<long>(out _))) || NumRe.IsMatch(v!.ToString().Trim()));
            bool date = !num && vals.Count > 0 && vals.All(v => DateRe.IsMatch(v!.ToString().Trim()));
            return (k, measure: num && !IdRe.IsMatch(k), temporal: date);
        }).ToList();
    }

    async Task OpenSource(Src s)
    {
        _src = s.Key; _label = s.Label; _rows = null; _loadErr = ""; _busy = true; Redraw();
        try
        {
            var outRows = new List<JsonObject>();
            if (s.Key == "infra")
            {
                var (d, err, _) = await Api.Call("GET", "/api/infra");
                if (err != "") throw new Exception(err);
                var g = d.Rows("groups").GroupBy(x => x.Txt("key")).ToDictionary(x => x.Key, x => x.First().Txt("name"));
                foreach (var n in d.Rows("nodes"))
                {
                    var m = n?["metrics"];
                    outRows.Add(new JsonObject
                    {
                        ["name"] = n.Txt("label"), ["kind"] = n.Txt("kind"),
                        ["group"] = g.GetValueOrDefault(n.Txt("group"), n.Txt("group")),
                        ["status"] = n.Txt("status"), ["ip"] = n.Txt("ip") is { Length: > 0 } ip ? ip : null,
                        ["vmid"] = n.Txt("vmid") is { Length: > 0 } vm ? vm : null,
                        ["cpu_pct"] = Pct(m?["cpu"]), ["memory_pct"] = Pct(m?["mem"]), ["disk_pct"] = Pct(m?["disk"]),
                        ["uptime_hours"] = m?["uptime"] is JsonValue ? Math.Round(m.Dbl("uptime") / 360) / 10 : null,
                        ["maintenance"] = n.IsOn("maint"),
                    });
                }
            }
            else if (s.Key == "alerts")
            {
                var (d, err, _) = await Api.Call("GET", "/api/live/alerts");
                if (err != "") throw new Exception(err);
                double now = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
                foreach (var a in d.Rows("items"))
                {
                    outRows.Add(new JsonObject
                    {
                        ["title"] = a.Txt("title"), ["severity"] = a.Txt("sev"), ["category"] = a.Txt("cat"),
                        ["rule"] = a.Txt("rule"), ["source"] = a.Txt("src"), ["since"] = Iso(a?["since"]),
                        ["hours_open"] = a?["since"] is JsonValue ? Math.Round((now - a.Dbl("since")) / 360) / 10 : null,
                    });
                }
            }
            else if (s.Key == "people")
            {
                var (d, err, _) = await Api.Call("GET", "/api/people?q=");
                if (err != "") throw new Exception(err);
                foreach (var p in d.Rows("people"))
                {
                    outRows.Add(new JsonObject
                    {
                        ["name"] = p.Txt("name"), ["username"] = p.Txt("username"),
                        ["title"] = p.Txt("title") is { Length: > 0 } t ? t : null,
                        ["division"] = p.Txt("division") is { Length: > 0 } dv ? dv : null,
                        ["department"] = p.Txt("department") is { Length: > 0 } dp ? dp : null,
                        ["office"] = p.Txt("ou") is { Length: > 0 } ou ? ou : null,
                        ["company_sim"] = p.IsOn("sim"),
                        ["last_sign_in"] = p.Txt("last_login") is { Length: > 0 } ll ? ll : null,
                        ["has_photo"] = p.IsOn("photo"),
                    });
                }
            }
            else if (s.Key == "bills")
            {
                var (d, err, _) = await Api.Call("GET", "/api/billing/summary");
                if (err != "") throw new Exception(err);
                var lines = d.Rows("lines");
                foreach (var m in d.Rows("months"))
                {
                    var entries = m?["entries"] as JsonObject;
                    foreach (var l in lines)
                    {
                        var e = entries?[l.Txt("id")];
                        if (e == null || e["amount"] == null) continue;
                        double amt = e.Dbl("amount"), planAed = l.Dbl("price_vat");
                        outRows.Add(new JsonObject
                        {
                            ["month"] = $"{m.Txt("month")}-01", ["number"] = l.Txt("number"), ["operator"] = l.Txt("operator"),
                            ["person"] = l.Txt("person") is { Length: > 0 } pn ? pn : (l.Txt("label") is { Length: > 0 } lb ? lb : null),
                            ["plan"] = l.Txt("plan") is { Length: > 0 } pl ? pl : null,
                            ["plan_aed"] = planAed, ["amount_aed"] = amt, ["above_plan_aed"] = Math.Round((amt - planAed) * 100) / 100,
                            ["usage"] = e.Txt("usage") is { Length: > 0 } us ? us : null,
                        });
                    }
                }
            }
            _rows = outRows;
            Infer(outRows);
            if (outRows.Count == 0) _loadErr = "This dataset is empty right now.";
        }
        catch (Exception e) { _loadErr = e.Message; }
        _busy = false; Redraw();
    }

    void LoadFile(string path)
    {
        if (string.IsNullOrEmpty(path)) return;
        try
        {
            var fi = new System.IO.FileInfo(path);
            if (fi.Length > 50L * 1024 * 1024) { Overlay.I.Toast("That file is larger than 50 MB — split it first.", true); return; }
            _src = "file"; _label = fi.Name; _rows = null; _loadErr = ""; _busy = true; Redraw();
            var text = System.IO.File.ReadAllText(path);
            List<JsonObject> r;
            if (path.EndsWith(".json", StringComparison.OrdinalIgnoreCase) || Regex.IsMatch(text, @"^\s*[\[{]"))
            {
                var j = JsonNode.Parse(text);
                var arr = j as JsonArray ?? j?["data"] as JsonArray ?? j?["items"] as JsonArray ?? j?["rows"] as JsonArray;
                if (arr == null) throw new Exception("The JSON file needs a list of records (an array of objects).");
                r = new();
                foreach (var x in arr) if (x is JsonObject o) { var fo = new JsonObject(); Flatten(o, fo); r.Add(fo); }
            }
            else r = ParseCsv(text);
            if (r.Count == 0) throw new Exception("No rows found in that file.");
            if (r.Count > 200000) { r = r.Take(200000).ToList(); Overlay.I.Toast("Only the first 200,000 rows are used."); }
            _rows = r; Infer(r);
        }
        catch (Exception e) { _loadErr = e.Message; }
        _busy = false; Redraw();
    }

    protected override void View(U u)
    {
        var sources = new[]
        {
            new Src("infra", "Infrastructure", "Every server, container, VM, network device and service — status, CPU, memory, disk", "lucide:server", Api.Can("feature:estate")),
            new Src("alerts", "Live alerts", "Open alerts with severity, category and since when", "lucide:bell", Api.Can("feature:alerts")),
            new Src("people", "People directory", "Everyone with an account — division, department, office, last sign-in", "lucide:users", true),
            new Src("bills", "Mobile & data bills", "Every company SIM, month by month — plan, amount, above plan", "lucide:smartphone", Api.Can("feature:billing")),
        };

        // The drag-and-drop Graphic Walker chart builder (/app/gw.html) runs in a sandboxed JS frame and cannot be embedded natively.
        u.Header("Data Explorer", "Drag-and-drop charts on live dashboard data or your own CSV / JSON — computed on this device, nothing is uploaded", "lucide:bar-chart-3",
            U.Primary("Open in the browser", () => OpenWeb("/data-explorer"), "lucide:external-link"));

        u.Grid(260, sources.Where(s => s.Allowed).Select(s =>
        {
            var s1 = s;
            return u.Card(c =>
            {
                var h = K.H(10);
                h.AddChild(U.SoftTile(s1.Icon, P.Accent, 38, 10, 18));
                var tx = K.V(2);
                tx.SizeFlagsHorizontal = Godot.Control.SizeFlags.ExpandFill;
                tx.AddChild(U.T(s1.Label, 14, 650));
                tx.AddChild(U.Wrap(s1.Sub, 12, P.Muted));
                h.AddChild(tx);
                c.Add(h);
            }, () => _ = OpenSource(s1), _src == s1.Key ? "accent" : "");
        }).Append(u.Card(c =>
        {
            var h = K.H(10);
            h.AddChild(U.SoftTile("lucide:upload", P.Accent, 38, 10, 18));
            var tx = K.V(2);
            tx.SizeFlagsHorizontal = Godot.Control.SizeFlags.ExpandFill;
            tx.AddChild(U.T("Your own file", 14, 650));
            tx.AddChild(U.Wrap("CSV or JSON, up to 50 MB · from Excel: Save As → CSV", 12, P.Muted));
            h.AddChild(tx);
            c.Add(h);
        }, () => FilePicker.Open("Open CSV or JSON", new[] { ".csv", ".json", ".tsv", ".txt" }, "Documents", LoadFile), _src == "file" ? "accent" : "")));

        if (_loadErr != "")
        {
            var cur = sources.FirstOrDefault(s => s.Key == _src);
            u.Note(_loadErr, "crit", cur != null ? U.Small("Retry", () => _ = OpenSource(cur)) : null);
        }

        if (_src == "")
        {
            u.Panel("", "", p => p.Empty("Pick a dataset above to start.", "Then inspect rows here or click \"Open in the browser\" for the full drag-and-drop chart builder.", "lucide:bar-chart-3"));
            return;
        }
        if (_busy) { u.Faint("Loading dataset…"); return; }
        if (_rows == null || _rows.Count == 0) return;

        int measures = _fields.Count(f => f.measure);
        u.Note($"{_label} · {Fmt.N(_rows.Count)} rows · {_fields.Count} fields ({measures} measures). For drag-and-drop charting, use Open in the browser.", "info",
            U.Small("Save CSV", () =>
            {
                var cols = _fields.Select(f => f.key).ToList();
                var outRows = new List<IEnumerable<object?>> { cols };
                outRows.AddRange(_rows.Select(r => cols.Select(k => (object?)r[k]?.ToString())));
                SaveCsv($"{_src}.csv", outRows);
            }, "lucide:download"));

        var colsDef = _fields.Take(10).Select(f =>
        {
            var key = f.key;
            return new Col(key, r => r.Txt(key), Flex: 1, Right: f.measure);
        }).ToArray();
        u.Table("dx-" + _src, _rows.Cast<JsonNode>().ToList(), colsDef, null, "No rows.", 60);
    }
}

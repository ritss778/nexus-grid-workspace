// Shared workflow form, picker, file upload, stock lines, status pill and delegate helpers (web: components/WfForm.tsx).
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

public partial class RequestsPage
{
    static readonly string[] DefaultCurrencies = { "AED", "USD", "EUR", "GNF", "XOF", "GBP", "INR" };
    static readonly string[] WfUploadExts = { ".png", ".jpg", ".jpeg", ".webp", ".gif", ".pdf", ".doc", ".docx", ".xls", ".xlsx", ".csv", ".txt" };

    internal static string StatusLabel(string s) => s switch
    {
        "open" => "Open",
        "returned" => "Needs changes",
        "approved" => "Approved",
        "rejected" => "Rejected",
        "cancelled" => "Cancelled",
        _ => s
    };

    internal static string StatusTone(string s) => s switch
    {
        "approved" => "ok",
        "returned" => "warn",
        "rejected" => "crit",
        "open" => "info",
        _ => ""
    };

    internal static Control StatusPills(string status, bool overdue)
    {
        var r = K.H(6);
        r.AddChild(U.Badge(StatusLabel(status == "" ? "open" : status), StatusTone(status)));
        if (overdue && status == "open") r.AddChild(U.Badge("Overdue", "crit"));
        return r;
    }

    internal static string FmtWfTime(string? iso)
    {
        if (string.IsNullOrWhiteSpace(iso)) return "—";
        var d = Fmt.D(iso);
        if (d == null) return iso;
        return d.Value.ToLocalTime().ToString("MMM d, HH:mm", CultureInfo.InvariantCulture);
    }

    internal static Control ViewModeIcons(string page, string dflt, Action changed)
    {
        var cur = U.Mode(page, dflt);
        return Parts.Seg(new (string id, string label, string? icon)[]
        {
            ("cards", "Cards", "lucide:layout-grid"),
            ("list", "List", "lucide:list"),
        }, cur, m => { Local.Set("view-" + page, m); changed(); });
    }

    internal static Control SectionHeading(string text)
    {
        var f = new FontVariation { BaseFont = Fonts.Get(700) };
        f.SetSpacing(TextServer.SpacingType.Glyph, 1);
        var l = new Label
        {
            Text = text.ToUpperInvariant(),
            MouseFilter = Control.MouseFilterEnum.Ignore,
            LabelSettings = new LabelSettings { Font = f, FontSize = 12, FontColor = Tokens.P.Muted },
        };
        return K.Pad(0, 6, 0, 2, l);
    }

    internal static Control FlatUnderlineTabs(string cur, Action<string> pick, IEnumerable<(string id, string label, string? icon, int badge, bool zero)> items)
    {
        var row = K.H(4);
        foreach (var (id, label, icon, badge, zero) in items)
        {
            bool on = id == cur;
            var tabId = id;
            var r = K.H(7);
            if (!string.IsNullOrEmpty(icon)) r.AddChild(Icons.Rect(icon, 15, on ? Tokens.P.Text : Tokens.P.Muted));
            r.AddChild(K.Text(label, 13.5f, on ? Tokens.P.Text : Tokens.P.Muted, 600));
            if (badge >= 0)
            {
                var bg = zero ? Tokens.P.Bg2 : Tokens.P.Accent;
                var fg = zero ? Tokens.P.Muted : Tokens.P.OnAccent;
                Color? bd = zero ? Tokens.P.Line : null;
                var pill = K.Panel(K.Box(bg, 9, bd, 1, 6, 1), K.Text(badge.ToString(), 11, fg, 700));
                pill.CustomMinimumSize = new Vector2(18, 18);
                r.AddChild(pill.Center());
            }
            var h = new Hit
            {
                Normal = K.Empty(12, 8, 12, 10),
                Hover = K.Empty(12, 8, 12, 10),
                Click = () => pick(tabId),
                CustomMinimumSize = new Vector2(0, 42),
            };
            var v = K.V(0);
            r.SizeFlagsVertical = Control.SizeFlags.ExpandFill;
            v.AddChild(r);
            v.AddChild(new ColorRect { Color = on ? Tokens.P.Accent : Colors.Transparent, CustomMinimumSize = new Vector2(0, 2), MouseFilter = Control.MouseFilterEnum.Ignore });
            h.AddChild(v);
            row.AddChild(h);
        }
        var sc = new ScrollContainer
        {
            VerticalScrollMode = ScrollContainer.ScrollMode.Disabled,
            HorizontalScrollMode = ScrollContainer.ScrollMode.ShowNever,
            SizeFlagsHorizontal = Control.SizeFlags.ExpandFill,
            CustomMinimumSize = new Vector2(0, 44),
        };
        sc.AddThemeStyleboxOverride("panel", new StyleBoxEmpty());
        sc.AddChild(row);
        var wrap = K.V(0);
        wrap.AddChild(sc);
        wrap.AddChild(new ColorRect { Color = Tokens.P.Line, CustomMinimumSize = new Vector2(0, 1), MouseFilter = Control.MouseFilterEnum.Ignore });
        return wrap;
    }

    internal static string FmtBytes(double n)
    {
        if (n <= 0 || double.IsNaN(n) || double.IsInfinity(n)) return "";
        if (n < 1024) return $"{n:0} B";
        if (n < 1024 * 1024) return $"{Math.Round(n / 1024)} KB";
        return $"{n / (1024 * 1024):0.0} MB";
    }

    internal static string FmtLineQty(double n) =>
        double.IsFinite(n) ? (Math.Round(n * 10000) / 10000).ToString(CultureInfo.InvariantCulture) : "0";

    internal static bool IsSafeImageMime(string mime)
    {
        var m = mime.Trim().ToLowerInvariant();
        return m is "image/png" or "image/jpeg" or "image/webp" or "image/gif";
    }

    internal static string? ValidateWfFields(List<JsonNode> fields, JsonObject data, List<JsonObject> files, bool partial = false)
    {
        foreach (var f in fields)
        {
            var key = f.Txt("key");
            if (key == "") continue;
            var label = f.Txt("label", key);
            var t = f.Txt("type", "text");
            bool req = f.IsOn("required");

            if (t == "file")
            {
                if (req && !partial && !files.Any(x => (x.Txt("field") is { Length: > 0 } fx ? fx : key) == key))
                    return $"{label} is required";
                continue;
            }

            var v = data[key];
            bool empty = v == null
                || (v is JsonValue jv && jv.TryGetValue<string>(out var sv) && sv == "")
                || (v is JsonArray av && av.Count == 0);
            if (empty)
            {
                if (req && !partial && t != "checkbox") return $"{label} is required";
                continue;
            }

            if (t == "stock_lines")
            {
                var rows = v is JsonArray ja ? ja.OfType<JsonObject>().ToList() : new List<JsonObject>();
                if (req && !partial && rows.Count == 0) return $"{label} is required";
                if (!partial && rows.Any(r => r.Dbl("qty") <= 0))
                    return $"{label}: quantity must be greater than 0";
                continue;
            }

            if (t is "number" or "money")
            {
                double n;
                if (v is JsonValue nv && nv.TryGetValue<double>(out var dv)) n = dv;
                else if (v is JsonValue lv && lv.TryGetValue<long>(out var iv)) n = iv;
                else if (!double.TryParse(v?.ToString(), NumberStyles.Float, CultureInfo.InvariantCulture, out n))
                    return $"{label} must be a number";

                if (!double.IsFinite(n)) return $"{label} must be a number";
                if (f["min"] != null && n < f.Dbl("min")) return $"{label} must be at least {f.Txt("min")}";
                if (f["max"] != null && n > f.Dbl("max")) return $"{label} must be at most {f.Txt("max")}";
            }
        }
        return null;
    }

    internal static JsonArray NormalizeFleetList(JsonNode? raw, string kind)
    {
        var arr = raw as JsonArray
            ?? (raw?["items"] as JsonArray)
            ?? (raw?[kind == "vehicle" ? "vehicles" : "drivers"] as JsonArray)
            ?? new JsonArray();
        var outArr = new JsonArray();
        foreach (var item in arr)
        {
            if (item == null) continue;
            if (item is JsonValue jv && jv.TryGetValue<string>(out var s))
            {
                outArr.Add(new JsonObject { ["value"] = s, ["label"] = s });
                continue;
            }
            if (item is not JsonObject o) continue;
            var val = o.Txt("id", o.Txt("key", o.Txt("code", o.Txt("plate", o.Txt("reg", o.Txt("username", o.Txt("name"))))))).Trim();
            if (val == "") continue;
            var parts = new[] { o.Txt("name"), o.Txt("plate", o.Txt("reg", o.Txt("registration"))), o.Txt("model", o.Txt("make")), o.Txt("phone") }
                .Where(x => !string.IsNullOrWhiteSpace(x)).ToArray();
            outArr.Add(new JsonObject { ["value"] = val, ["label"] = parts.Length > 0 ? string.Join(" · ", parts) : val });
        }
        return outArr;
    }

    internal static void DrawWfFiles(U u, List<JsonObject> files, string? fieldKey, Action changed)
    {
        var shown = fieldKey == null
            ? files
            : files.Where(x => (x.Txt("field") is { Length: > 0 } fx ? fx : fieldKey) == fieldKey).ToList();

        void PickFile()
        {
            if (files.Count >= 10) { Overlay.I.Toast("At most 10 files per submission.", true); return; }
            FilePicker.Open("Choose file", WfUploadExts, "Documents", localPath =>
            {
                var up = ReadUpload(localPath, 12);
                if (up == null) return;
                if (fieldKey != null) up["field"] = fieldKey;
                files.Add(up);
                changed();
            });
        }

        u.Row(
            U.Small("Choose file", PickFile, "lucide:upload"),
            shown.Count > 0 ? U.M($"{shown.Count} file(s)", 12) : null
        );

        foreach (var file in shown)
        {
            var f = file;
            var name = f.Txt("name");
            var mime = f.Txt("mime");
            var sizeTxt = FmtBytes(f.Dbl("size"));
            u.Item(
                name,
                sizeTxt != "" ? sizeTxt : mime,
                IsSafeImageMime(mime) ? TryThumbFromBase64(f.Txt("data"), mime) : Icons.Rect("lucide:file-text", 18, Tokens.P.Muted),
                null,
                U.Icon("lucide:x", $"Remove {name}", () => { files.Remove(f); changed(); }, 28)
            );
        }
    }

    static Control TryThumbFromBase64(string b64, string mime)
    {
        try
        {
            var tex = U.Decode(Convert.FromBase64String(b64));
            if (tex != null)
            {
                return new TextureRect
                {
                    Texture = tex,
                    ExpandMode = TextureRect.ExpandModeEnum.IgnoreSize,
                    StretchMode = TextureRect.StretchModeEnum.KeepAspectCovered,
                    CustomMinimumSize = new Vector2(36, 36)
                };
            }
        }
        catch { }
        return Icons.Rect("lucide:image", 18, Tokens.P.Muted);
    }

    internal static void DrawWfForm(
        U u,
        Live page,
        List<JsonNode> fields,
        JsonObject data,
        List<JsonObject> files,
        Action changed,
        JsonArray? vehicles = null,
        JsonArray? drivers = null)
    {
        if (fields.Count == 0) return;
        var currencyField = fields.FirstOrDefault(f => f.Txt("key") == "currency");
        bool hasMoney = fields.Any(f => f.Txt("type") == "money");
        var currencyOpts = currencyField != null && currencyField.List("options").Count > 0
            ? currencyField.List("options").Select(x => x?.ToString() ?? "").Where(x => x != "").ToList()
            : DefaultCurrencies.ToList();

        foreach (var field in fields)
        {
            var f = field;
            var key = f.Txt("key");
            if (key == "") continue;
            if (key == "currency" && hasMoney) continue;
            var t = f.Txt("type", "text");
            var label = f.Txt("label", key);
            var req = f.IsOn("required");
            var ph = f.Txt("placeholder");
            var help = f.Txt("help");
            bool hasMin = f["min"] != null, hasMax = f["max"] != null;
            var rangeHint = hasMin && hasMax ? $"Between {f.Txt("min")} and {f.Txt("max")}"
                : hasMin ? $"Min {f.Txt("min")}"
                : hasMax ? $"Max {f.Txt("max")}"
                : "";
            var helpLine = Fmt.Join(help, rangeHint);
            var opts = f.List("options").Select(x => x?.ToString() ?? "").Where(x => x != "").ToList();

            if (!data.ContainsKey(key))
            {
                if (t == "checkbox") data[key] = false;
                else if (t is "multiselect" or "stock_lines") data[key] = new JsonArray();
                else if (t != "file") data[key] = "";
            }

            if (t == "checkbox")
            {
                var ff = F.Check(key, req ? $"{label} *" : label, data.IsOn(key));
                if (helpLine != "") ff.Note(helpLine);
                u.Add(Form.Make(ff, data, () => { }));
                continue;
            }

            if (t == "money")
            {
                var vBox = K.V(6);
                var lblRow = K.H(4);
                lblRow.AddChild(K.Text(label, 12.5f, Tokens.P.Text2, 600));
                if (req) lblRow.AddChild(K.Text("*", 12.5f, Tokens.P.Crit, 600));
                vBox.AddChild(lblRow);

                var row = K.H(8);
                var numEdit = Form.Box(new Field1(ph != "" ? ph : "0.00", 14, data.Txt(key)));
                numEdit.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
                numEdit.TextChanged += s => { data[key] = s; };
                row.AddChild(numEdit);

                if (currencyField != null)
                {
                    var cOpts = new List<(string id, string label)> { ("", "Currency") };
                    cOpts.AddRange(currencyOpts.Select(o => (o, o)));
                    var sel = U.Select(data.Txt("currency"), cOpts, cur => { data["currency"] = cur; }, 120);
                    sel.CustomMinimumSize = new Vector2(120, 40);
                    row.AddChild(sel);
                }
                vBox.AddChild(row);
                if (helpLine != "") vBox.AddChild(U.Wrap(helpLine, 12, Tokens.P.Muted));
                u.Add(vBox);
                continue;
            }

            if (t == "file")
            {
                u.H(req ? $"{label} *" : label);
                DrawWfFiles(u, files, key, changed);
                if (helpLine != "") u.Faint(helpLine);
                continue;
            }

            if (t == "stock_lines")
            {
                u.H(req ? $"{label} *" : label);
                DrawStockLinesInput(u, key, data, changed);
                if (helpLine != "") u.Faint(helpLine);
                continue;
            }

            if (t == "datetime")
            {
                var ff = F.Text(key, label, data.Txt(key), ph != "" ? ph : "YYYY-MM-DD HH:MM");
                if (req) ff.Req();
                if (helpLine != "") ff.Note(helpLine);
                u.Add(Form.Make(ff, data, () => { }));
                continue;
            }

            if (t == "textarea")
            {
                var ff = F.Area(key, label, data.Txt(key), ph);
                if (req) ff.Req();
                if (helpLine != "") ff.Note(helpLine);
                u.Add(Form.Make(ff, data, () => { }));
                continue;
            }

            if (t == "number")
            {
                var ff = F.Num(key, label, data.Dbl(key), ph);
                if (req) ff.Req();
                if (hasMin || hasMax) ff.Limits(hasMin ? f.Dbl("min") : double.NaN, hasMax ? f.Dbl("max") : double.NaN);
                if (helpLine != "") ff.Note(helpLine);
                u.Add(Form.Make(ff, data, () => { }));
                continue;
            }

            if (t == "date")
            {
                var ff = F.Date(key, label, data.Txt(key));
                if (req) ff.Req();
                if (helpLine != "") ff.Note(helpLine);
                u.Add(Form.Make(ff, data, () => { }));
                continue;
            }

            if (t == "time")
            {
                var ff = F.Time(key, label, data.Txt(key));
                if (req) ff.Req();
                if (helpLine != "") ff.Note(helpLine);
                u.Add(Form.Make(ff, data, () => { }));
                continue;
            }

            if (t == "select")
            {
                var sOpts = new List<(string id, string label)> { ("", "— Choose —") };
                sOpts.AddRange(opts.Select(o => (o, o)));
                var ff = F.Select(key, label, sOpts, data.Txt(key));
                if (req) ff.Req();
                if (helpLine != "") ff.Note(helpLine);
                u.Add(Form.Make(ff, data, () => { }));
                continue;
            }

            if (t == "multiselect")
            {
                if (opts.Count > 0)
                {
                    var curArr = data.List(key).Select(x => x?.ToString() ?? "").ToList();
                    var ff = F.Many(key, label, opts.Select(o => (o, o)), curArr);
                    if (req) ff.Req();
                    if (helpLine != "") ff.Note(helpLine);
                    u.Add(Form.Make(ff, data, () => { }));
                }
                else
                {
                    var vBox = K.V(6);
                    var lblRow = K.H(4);
                    lblRow.AddChild(K.Text(label, 12.5f, Tokens.P.Text2, 600));
                    if (req) lblRow.AddChild(K.Text("*", 12.5f, Tokens.P.Crit, 600));
                    vBox.AddChild(lblRow);
                    var e = Form.Box(new Field1("Comma-separated values", 14, string.Join(", ", data.List(key).Select(x => x?.ToString() ?? ""))));
                    e.TextChanged += s =>
                    {
                        var arr = new JsonArray();
                        foreach (var part in s.Split(',').Select(x => x.Trim()).Where(x => x != "")) arr.Add(part);
                        data[key] = arr;
                    };
                    vBox.AddChild(e);
                    if (helpLine != "") vBox.AddChild(U.Wrap(helpLine, 12, Tokens.P.Muted));
                    u.Add(vBox);
                }
                continue;
            }

            if (t == "person")
            {
                var ff = F.Person(key, label, data.Txt(key), ph != "" ? ph : "Search person…");
                if (req) ff.Req();
                if (helpLine != "") ff.Note(helpLine);
                u.Add(Form.Make(ff, data, () => { }));
                continue;
            }

            if (t == "vehicle")
            {
                if (vehicles is { Count: > 0 })
                {
                    var vOpts = new List<(string id, string label)> { ("", "— Choose vehicle —") };
                    vOpts.AddRange(vehicles.OfType<JsonObject>().Select(x => (x.Txt("value"), x.Txt("label"))));
                    var ff = F.Select(key, label, vOpts, data.Txt(key));
                    if (req) ff.Req();
                    if (helpLine != "") ff.Note(helpLine);
                    u.Add(Form.Make(ff, data, () => { }));
                }
                else
                {
                    var ff = F.Text(key, label, data.Txt(key), ph != "" ? ph : "Vehicle plate or name");
                    if (req) ff.Req();
                    if (helpLine != "") ff.Note(helpLine);
                    u.Add(Form.Make(ff, data, () => { }));
                }
                continue;
            }

            if (t == "driver")
            {
                if (drivers is { Count: > 0 })
                {
                    var dOpts = new List<(string id, string label)> { ("", "— Choose driver —") };
                    dOpts.AddRange(drivers.OfType<JsonObject>().Select(x => (x.Txt("value"), x.Txt("label"))));
                    var ff = F.Select(key, label, dOpts, data.Txt(key));
                    if (req) ff.Req();
                    if (helpLine != "") ff.Note(helpLine);
                    u.Add(Form.Make(ff, data, () => { }));
                }
                else
                {
                    var ff = F.Text(key, label, data.Txt(key), ph != "" ? ph : "Driver name");
                    if (req) ff.Req();
                    if (helpLine != "") ff.Note(helpLine);
                    u.Add(Form.Make(ff, data, () => { }));
                }
                continue;
            }

            {
                var ff = F.Text(key, label, data.Txt(key), ph);
                if (req) ff.Req();
                if (helpLine != "") ff.Note(helpLine);
                u.Add(Form.Make(ff, data, () => { }));
            }
        }
    }

    static void DrawStockLinesInput(U u, string key, JsonObject data, Action changed)
    {
        var arr = data[key] as JsonArray ?? new JsonArray();
        data[key] = arr;
        var rows = arr.OfType<JsonObject>().Where(x => x.Num("item_id") > 0).ToList();

        foreach (var r in rows)
        {
            var rowObj = r;
            var itemId = rowObj.Num("item_id");
            var label = rowObj.Txt("label", rowObj.Txt("name", $"#{itemId}"));
            var unit = rowObj.Txt("unit", "pcs");
            var qty = rowObj.Dbl("qty");
            if (qty <= 0) qty = 1;

            var qtyBox = Form.Box(new Field1("1", 13, FmtLineQty(qty)));
            qtyBox.CustomMinimumSize = new Vector2(68, 30);
            qtyBox.TextChanged += s =>
            {
                if (double.TryParse(s.Replace(',', '.'), NumberStyles.Float, CultureInfo.InvariantCulture, out var n) && n > 0)
                    rowObj["qty"] = Math.Round(n * 10000) / 10000;
            };

            u.Item(
                label,
                unit,
                null,
                null,
                U.Small("−", () =>
                {
                    var cur = rowObj.Dbl("qty");
                    rowObj["qty"] = Math.Max(1, Math.Round(((cur <= 0 ? 1 : cur) - 1) * 10000) / 10000);
                    changed();
                }),
                qtyBox,
                U.Small("+", () =>
                {
                    var cur = rowObj.Dbl("qty");
                    rowObj["qty"] = Math.Round(((cur <= 0 ? 1 : cur) + 1) * 10000) / 10000;
                    changed();
                }),
                U.Icon("lucide:x", $"Remove {label}", () => { arr.Remove(rowObj); changed(); }, 28)
            );
        }

        void UpsertLine(JsonNode item)
        {
            int id = item.Num("id");
            if (id <= 0) return;
            var sku = item.Txt("sku");
            var name = item.Txt("name");
            var label = sku != "" ? $"{name} ({sku})" : name;
            var unit = item.Txt("unit", "pcs");
            var existing = arr.OfType<JsonObject>().FirstOrDefault(x => x.Num("item_id") == id);
            if (existing != null)
            {
                existing["qty"] = Math.Round((existing.Dbl("qty") + 1) * 10000) / 10000;
            }
            else
            {
                arr.Add(new JsonObject { ["item_id"] = id, ["qty"] = 1, ["label"] = label, ["unit"] = unit });
            }
            changed();
        }

        void OpenCatalogPicker()
        {
            var site = data.Txt("site").Trim();
            string q = "";
            string storeName = "";
            List<JsonNode> hits = new();
            bool loading = false;
            Action? redrawDrawer = null;

            async Task Search()
            {
                loading = true;
                redrawDrawer?.Invoke();
                var (res, err, _) = await Api.Call("GET", $"/api/stock/catalog?q={Uri.EscapeDataString(q.Trim())}&site={Uri.EscapeDataString(site)}");
                loading = false;
                if (err == "" && res != null)
                {
                    storeName = res["store"].Txt("name");
                    hits = res.Rows("items");
                }
                else hits = new();
                redrawDrawer?.Invoke();
            }

            if (u.Pg != null)
            {
                var o = Overlay.I;
                Overlay.Layer? layer = null;
                var body = K.V(10);
                var searchEdit = Form.Box(new Field1("Search by item name, SKU or barcode…"));
                var tm = new Godot.Timer { OneShot = true, WaitTime = 0.2 };
                body.AddChild(searchEdit);
                body.AddChild(tm);
                var info = U.Wrap("", 12, Tokens.P.Muted);
                body.AddChild(info);
                var listBox = K.V(6);
                body.AddChild(listBox);

                void PaintList()
                {
                    if (!GodotObject.IsInstanceValid(listBox)) return;
                    foreach (var c in listBox.GetChildren()) { listBox.RemoveChild(c); c.QueueFree(); }
                    info.Text = storeName != "" ? $"Availability shown for {storeName}" : "";
                    if (loading && hits.Count == 0) { listBox.AddChild(U.M("Loading catalogue…")); return; }
                    if (hits.Count == 0) { listBox.AddChild(U.M("No matching items found.")); return; }
                    var lu = new U(listBox, u.Pg);
                    foreach (var it in hits)
                    {
                        var item = it;
                        double avail = item.Dbl("available");
                        var existing = arr.OfType<JsonObject>().FirstOrDefault(x => x.Num("item_id") == item.Num("id"));
                        var sub = Fmt.Join(item.Txt("sku"), item.Txt("category"), existing != null ? $"In list: {FmtLineQty(existing.Dbl("qty"))} {existing.Txt("unit", "pcs")}" : "");
                        lu.Item(
                            item.Txt("name"),
                            sub,
                            null,
                            () => { UpsertLine(item); layer?.Close(); },
                            U.Badge(avail > 0 ? $"available {FmtLineQty(avail)} {item.Txt("unit", "pcs")}" : "0 in stock", avail > 0 ? "ok" : "")
                        );
                    }
                }
                redrawDrawer = PaintList;
                searchEdit.TextChanged += s => { q = s; tm.Start(); };
                tm.Timeout += () => _ = Search();

                var wrap = K.V(0);
                var head = K.H(10);
                head.AddChild(K.Text("Add item from catalogue", 17, Tokens.P.Text, 700).Ellipsis());
                head.AddChild(Sidebar.IconButton("lucide:x", 16, "Close", () => layer?.Close()).Fixed(34, 34).Center());
                wrap.AddChild(K.Pad(18, 12, 14, 10, head));
                wrap.AddChild(new ColorRect { Color = Tokens.P.Line, CustomMinimumSize = new Vector2(0, 1) });
                wrap.AddChild(new Scroll(K.Pad(18, 12, 18, 18, body)));
                float w = Math.Min(560, o.Size.X - 32), h = Math.Min(560, o.Size.Y - 64);
                layer = o.Show("stock-pick", K.Panel(Overlay.SheetBox(12), wrap), new Rect2((o.Size - new Vector2(w, h)) / 2, new Vector2(w, h)), o.Size / 2, true);
                PaintList();
                _ = Search();
            }
        }

        // Camera barcode scanning is not available in the native desktop shell; provide manual/USB-scanner code lookup.
        void LookupByCode() => Form.Open("Look up barcode or SKU", new[]
        {
            F.Text("code", "Barcode / SKU", "", "Scan with USB scanner or type code…").Req(),
        }, "Look up", async v =>
        {
            var code = v.Txt("code").Trim();
            var (res, err, _) = await Api.Call("GET", $"/api/stock/lookup?code={Uri.EscapeDataString(code)}");
            if (err != "") return err;
            if (res == null) return "Item not found.";
            UpsertLine(res);
            Overlay.I.Toast($"Added {res.Txt("name")}");
            return "";
        }, 420);

        u.Row(
            U.Small("Add item", OpenCatalogPicker, "lucide:plus"),
            U.Small("Lookup code", LookupByCode, "lucide:barcode")
        );
    }

    internal static void DrawDelegateCard(U u, Live page, JsonObject state, JsonNode? delegateData, Action reloadDelegate)
    {
        var forMe = delegateData.List("for_me").Select(x => x?.ToString() ?? "").Where(x => x != "").ToList();
        if (!state.ContainsKey("to_user")) state["to_user"] = delegateData.Txt("to_user");
        if (!state.ContainsKey("until"))
        {
            var ut = delegateData.Txt("until");
            state["until"] = ut.Length >= 10 ? ut[..10] : ut;
        }

        u.Panel("Out-of-office delegate", "Someone else can approve for you while you're away", p =>
        {
            if (forMe.Count > 0)
                p.Note($"Currently covering approvals for: {string.Join(", ", forMe)}", "info");

            var toUser = state.Txt("to_user");
            var until = state.Txt("until");

            p.Fields(state,
                F.Row(
                    F.Person("to_user", "Delegate to", toUser, "Search colleague…"),
                    F.Date("until", "Until (max 120 days)", until)
                )
            );
            p.Row(
                U.Primary("Save delegate", async () =>
                {
                    var tu = state.Txt("to_user");
                    var ut = state.Txt("until");
                    if (tu == "" || ut == "") { Overlay.I.Toast("Choose a colleague and an end date.", true); return; }
                    var (_, err, _) = await Api.Call("PUT", "/api/wf/delegate", new JsonObject { ["to_user"] = tu, ["until"] = ut });
                    if (err != "") { Overlay.I.Toast(err, true); return; }
                    Overlay.I.Toast($"Delegated approvals to {tu}");
                    reloadDelegate();
                }),
                toUser != "" ? U.Btn("Turn off", async () =>
                {
                    var (_, err, _) = await Api.Call("PUT", "/api/wf/delegate", new JsonObject { ["to_user"] = "", ["until"] = "" });
                    if (err != "") { Overlay.I.Toast(err, true); return; }
                    state["to_user"] = "";
                    state["until"] = "";
                    Overlay.I.Toast("Out-of-office delegation cleared");
                    reloadDelegate();
                }) : null
            );
        });
    }
}

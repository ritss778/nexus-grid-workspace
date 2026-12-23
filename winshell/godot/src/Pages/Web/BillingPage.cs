// Mobile & data billing (web: pages/Billing.tsx): company SIMs, monthly bills, PDF/workbook uploads, charts, publish and MyBills.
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

[Route("/billing", Area = "feature:billing")]
public partial class BillingPage : Live
{
    protected override string Title => "Mobile & data billing";
    protected override string HeadIcon => "lucide:smartphone";

    static readonly string[] Mon = { "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec" };
    static readonly string[] Ops = { "e&", "du" };

    bool _denied, _edit, _busy;
    string _month = "", _q = "", _op = "all", _only = "all";
    readonly Dictionary<string, JsonObject> _draft = new();
    string _draftKey = "";

    static string ThisMonth() => DateTime.Today.ToString("yyyy-MM", CultureInfo.InvariantCulture);

    static string AddMonth(string m, int k)
    {
        if (m.Length < 7 || !int.TryParse(m[..4], out var y) || !int.TryParse(m[5..7], out var mm)) return ThisMonth();
        return new DateTime(y, mm, 1).AddMonths(k).ToString("yyyy-MM", CultureInfo.InvariantCulture);
    }

    static string MLabel(string m, bool full = false)
    {
        if (m.Length < 7 || !int.TryParse(m[..4], out var y) || !int.TryParse(m[5..7], out var mm) || mm is < 1 or > 12) return m;
        return full ? new DateTime(y, mm, 1).ToString("MMMM yyyy", CultureInfo.InvariantCulture) : $"{Mon[mm - 1]} {m[2..4]}";
    }

    static string Money(double? v, int dec = 2) => v is double x ? x.ToString(dec == 0 ? "#,0" : "#,0.00", CultureInfo.InvariantCulture) : "—";
    static string FmtNum(string n) => n.Length == 10 ? $"{n[..3]} {n[3..6]} {n[6..]}" : n;

    protected override async Task Load()
    {
        var (sum, err, st) = await Api.Call("GET", "/api/billing/summary");
        if (st == 403)
        {
            _denied = true;
            await Get("mine", "/api/billing/mine");
            return;
        }
        if (err != "")
        {
            if (!Loaded && Err == "") Err = err;
            return;
        }
        _denied = false;
        D["d"] = sum;

        var months = sum.Rows("months");
        if (_month == "")
        {
            var qm = Q("m");
            if (qm != "") _month = qm;
            else
            {
                var latest = months.LastOrDefault(m => m["entries"] is JsonObject eo && eo.Any(kv => kv.Value?["amount"] != null));
                _month = latest?.Txt("month") ?? months.LastOrDefault()?.Txt("month") ?? ThisMonth();
            }
        }
        if (Q("edit") == "1" && sum.IsOn("can_edit")) _edit = true;
        SyncDraft(months, false);
        await Get("files", $"/api/billing/month/{_month}/files", true);
    }

    void SyncDraft(List<JsonNode> months, bool force)
    {
        var key = _month + ":" + (D["d"]?.ToJsonString().Length ?? 0);
        if (!force && key == _draftKey) return;
        _draftKey = key;
        _draft.Clear();
        var cur = months.FirstOrDefault(m => m.Txt("month") == _month);
        if (cur?["entries"] is JsonObject eo)
            foreach (var kv in eo)
                if (kv.Value is JsonObject ev) _draft[kv.Key] = ev.DeepClone() as JsonObject ?? new JsonObject();
    }

    protected override void View(U u)
    {
        if (_denied)
        {
            u.Header("Mobile & data billing", "Your company SIM and its monthly bills", "lucide:smartphone");
            ViewMyBills(u);
            return;
        }

        u.Header("Mobile & data billing", "Every company SIM · monthly bills from e& and du · each person gets their own bill", "lucide:smartphone");
        var d = D["d"];
        var lines = d.Rows("lines");
        var months = d.Rows("months");
        bool canEdit = d.IsOn("can_edit");
        bool wholeBill = d?["whole_bill"] == null || d.IsOn("whole_bill");

        var cur = months.FirstOrDefault(m => m.Txt("month") == _month);
        var prev = months.FirstOrDefault(m => m.Txt("month") == AddMonth(_month, -1));
        var curEntries = cur?["entries"] as JsonObject ?? new JsonObject();
        var curStatus = cur.Txt("status", "draft");

        double? Amt(JsonNode? m, JsonNode l)
        {
            var e = m?["entries"]?[l.Txt("id")];
            return e?["amount"] != null ? e.Dbl("amount") : null;
        }
        double Tot(JsonNode? m, string op = "") => lines.Where(l => op == "" || l.Txt("operator") == op).Sum(l => Amt(m, l) ?? 0);

        double curTot = Tot(cur), prevTot = Tot(prev);
        var filled = months.Where(m => m["entries"] is JsonObject eo && eo.Any(kv => kv.Value?["amount"] != null)).Select(m => m.Txt("month")).ToList();
        var chartMonths = filled.TakeLast(12).ToList();

        var extras = lines.Select(l =>
        {
            var a = Amt(cur, l);
            return (line: l, extra: a is double av ? av - l.Dbl("price_vat") : 0);
        }).Where(x => x.extra > 0.009).OrderByDescending(x => x.extra).ToList();

        var byPlan = lines.GroupBy(l => l.Txt("plan", "Other"))
            .Select(g => (label: g.Key, value: g.Sum(l => Amt(cur, l) ?? 0), right: ""))
            .Where(x => x.value > 0)
            .OrderByDescending(x => x.value)
            .ToList();

        bool hasAnyAmt = curEntries.Any(kv => kv.Value?["amount"] != null);

        // Month bar
        u.Panel("", "", p =>
        {
            var pubDate = cur.Txt("published_at");
            var pubStr = Fmt.D(pubDate) is DateTime pd ? pd.ToString(pd.Year == DateTime.Now.Year ? "MMM d" : "MMM d, yyyy", CultureInfo.InvariantCulture) : "";
            p.Row(
                U.Icon("lucide:chevron-left", "Previous month", () => { _month = AddMonth(_month, -1); _ = Reload(); }, 32),
                U.T(MLabel(_month, true), 15, 700),
                curStatus == "published"
                    ? U.RowOf(U.Badge("sent to everyone", "ok"), pubStr != "" ? U.M(pubStr, 12) : null)
                    : curEntries.Count > 0 ? U.Badge("draft — not sent yet", "warn") : U.Badge("no bill entered"),
                U.Icon("lucide:chevron-right", "Next month", () => { _month = AddMonth(_month, 1); _ = Reload(); }, 32),
                U.Chips(_month, m => { _month = m; _ = Reload(); }, filled.TakeLast(6).Select(m => (m, MLabel(m)))));

            p.Row(
                U.Small("CSV", () => ExportCsv(lines, months, chartMonths), "lucide:download"),
                canEdit && wholeBill ? U.Small("Upload bill", () => OpenUpload(lines), "lucide:upload") : null,
                canEdit && !_edit ? U.Small("Enter amounts", () => { _edit = true; SyncDraft(months, true); Redraw(); }, "lucide:pencil") : null,
                canEdit && _edit ? U.Small("Cancel", () => { _edit = false; SyncDraft(months, true); Redraw(); }) : null,
                canEdit && _edit ? U.Primary(_busy ? "Saving…" : "Save", () => _ = SaveDraft(), "lucide:check", !_busy) : null,
                canEdit && wholeBill ? U.Primary(curStatus == "published" ? "Send again" : "Publish & notify", () => PublishMonth(lines, curEntries), "lucide:send", !_edit && hasAnyAmt) : null,
                !canEdit ? U.Badge("read-only") : null);
        });

        // Tinted KPI cards
        var kpiCards = new List<Control>
        {
            BillKpi("Total this month", $"AED {Money(curTot)}",
                prevTot > 0 ? $"{(curTot >= prevTot ? "▲" : "▼")} {Money(Math.Abs(curTot - prevTot))} vs {MLabel(AddMonth(_month, -1))}" : "—",
                curTot > prevTot && prevTot > 0 ? "warn" : ""),
        };
        foreach (var op in Ops)
        {
            bool entered = lines.Any(l => l.Txt("operator") == op && Amt(cur, l) != null);
            var opCol = op == "e&" ? Tokens.Hex("#3b82f6") : Tokens.Hex("#a855f7");
            kpiCards.Add(BillKpi(
                op == "e&" ? "e& (Etisalat)" : "du",
                entered ? $"AED {Money(Tot(cur, op))}" : "not entered",
                $"{lines.Count(l => l.Txt("operator") == op && l.IsOn("active"))} lines",
                entered ? "info" : "",
                opCol));
        }
        kpiCards.Add(BillKpi("Over the plan", $"AED {Money(extras.Sum(x => x.extra))}",
            $"{extras.Count} line(s) with extra charges",
            extras.Count > 0 ? "warn" : ""));
        kpiCards.Add(BillKpi("Lines", lines.Count(l => l.IsOn("active")).ToString(),
            $"{lines.Count(l => l.Txt("username") == "" && l.IsOn("active"))} not assigned to anyone", ""));
        u.Grid(185, kpiCards, 10);

        // Charts
        if (chartMonths.Count > 0)
        {
            u.Cols(new[] { 1f, 1f }, left =>
            {
                left.Panel("Monthly spend", "e& and du, including 5% VAT", p =>
                    p.Chart(ChartKind.Stacked, chartMonths.Select(m => MLabel(m)).ToList(),
                        Ops.Select(op => (op, chartMonths.Select(m => Tot(months.FirstOrDefault(x => x.Txt("month") == m), op)).ToArray())).ToList(),
                        190, v => $"AED {Money(v, 0)}"));
                left.Panel($"By plan · {MLabel(_month, true)}", "where the money goes", p =>
                {
                    if (byPlan.Count == 0) p.Empty("No billed amounts.");
                    else p.Bars(byPlan.Select(b => (b.label, b.value, $"AED {Money(b.value, 0)}")).ToList());
                });
            }, right =>
            {
                right.Panel($"Extra charges · {MLabel(_month, true)}", "billed above the plan price (incl. VAT)", p =>
                {
                    if (extras.Count == 0) p.Empty("No extra charges this month.");
                    else p.Bars(extras.Take(8).Select(r => (r.line.Txt("person", r.line.Txt("label")), r.extra, $"AED {Money(r.extra)}")).ToList(), "warn");
                });
                right.Panel("Average bill per line", "total ÷ lines billed", p =>
                    p.Chart(ChartKind.Line, chartMonths.Select(m => MLabel(m)).ToList(),
                        new[] { ("Average", chartMonths.Select(m =>
                        {
                            var mm = months.FirstOrDefault(x => x.Txt("month") == m);
                            int n = lines.Count(l => Amt(mm, l) != null);
                            return n > 0 ? Tot(mm) / n : 0;
                        }).ToArray()) },
                        190, v => $"AED {Money(v)}"));
            });
        }

        // Table
        var ql = _q.Trim().ToLowerInvariant();
        var shown = lines.Where(l =>
            (_op == "all" || l.Txt("operator") == _op) &&
            (_only == "all" ||
             (_only == "unassigned" ? l.Txt("username") == "" :
              _only == "extra" ? (Amt(cur, l) ?? 0) - l.Dbl("price_vat") > 0.009 :
              _only == "missing" ? l.IsOn("active") && Amt(cur, l) == null :
              !l.IsOn("active"))) &&
            (ql == "" || $"{l.Txt("number")} {l.Txt("label")} {l.Txt("person")} {l.Txt("username")} {l.Txt("plan")}".ToLowerInvariant().Contains(ql))).ToList();

        u.Panel("Lines", $"{shown.Count} line(s) · Plan total AED {Money(shown.Sum(l => l.Dbl("price_vat")))} · Month total AED {Money(shown.Sum(l => GetEntryAmt(l, curEntries) ?? 0))}", p =>
        {
            var searchBox = p.Search("q", "Search number, person, plan…", _q, s => { _q = s; Redraw(); }, 220);
            searchBox.SizeFlagsHorizontal = SizeFlags.ExpandFill;
            p.Bar(
                searchBox,
                U.Seg(_op, o => { _op = o; Redraw(); }, ("all", "All"), ("e&", "e&"), ("du", "du")),
                U.Seg(_only, f => { _only = f; Redraw(); },
                    ("all", "Every line"), ("extra", "Over plan"), ("missing", "No amount"), ("unassigned", "Unassigned"), ("off", "Inactive")));
            if (canEdit)
            {
                p.Row(
                    _edit ? U.Small("Fill plan prices", () => FillPlans(lines)) : null,
                    _edit && prev != null ? U.Small($"Copy {MLabel(prev.Txt("month"))}", () => CopyPrev(lines, prev)) : null,
                    U.Small("Add line", () => OpenLineEditor(null), "lucide:plus"));
            }

            if (_edit)
            {
                DrawInlineEditTable(p, shown, months, curEntries);
            }
            else
            {
                p.Table("billing", shown, new[]
                {
                    new Col("Line", l =>
                    {
                        var h = K.H(6);
                        var opCol = l.Txt("operator") == "e&" ? Tokens.Hex("#3b82f6") : Tokens.Hex("#a855f7");
                        var dot = new Panel { MouseFilter = MouseFilterEnum.Ignore, CustomMinimumSize = new Vector2(8, 8), SizeFlagsVertical = SizeFlags.ShrinkCenter };
                        dot.AddThemeStyleboxOverride("panel", K.Box(opCol, 4));
                        h.AddChild(dot);
                        var tv = K.V(0);
                        tv.AddChild(K.Text(FmtNum(l.Txt("number")), 13, P.Text, 650));
                        tv.AddChild(K.Text(Fmt.Join(l.Txt("operator"), l.Txt("label")), 11.5f, P.Muted));
                        h.AddChild(tv);
                        return h;
                    }, Sort: l => l.Txt("number"), Flex: 1.5f),
                    new Col("Person", l => l.Txt("username") != "" ? l.Txt("person", l.Txt("username")) : (object)U.Badge("not assigned", "warn"), Flex: 1.3f),
                    new Col("Plan", l => l.Txt("plan", "—"), Flex: 1.2f),
                    new Col("Plan + VAT", l => Money(l.Dbl("price_vat")), W: 95, Right: true),
                    new Col(MLabel(_month), l => Money(Amt(cur, l)), W: 95, Right: true, Weight: 600),
                    new Col("Extra", l =>
                    {
                        var a = Amt(cur, l);
                        if (a is not double av) return "—";
                        var x = av - l.Dbl("price_vat");
                        return x > 0.009 ? U.Badge("+" + Money(x), "warn") : x < -0.009 ? Money(x) : "—";
                    }, W: 90, Right: true),
                    new Col("Usage / remark", l =>
                    {
                        var e = curEntries[l.Txt("id")];
                        return Fmt.Join(e.Txt("usage"), e.Txt("remark"));
                    }, Flex: 1.3f),
                    new Col("", l => U.RowOf(
                        U.Icon("lucide:bar-chart-2", "History", () => OpenHistory(l, months), 28),
                        canEdit ? U.Icon("lucide:pencil", "Edit line", () => OpenLineEditor(l), 28) : null,
                        canEdit ? U.Icon("lucide:trash-2", "Remove line", () => Ask("Remove this line?",
                            $"Line {FmtNum(l.Txt("number"))} and all its monthly amounts are deleted. Use “Active” instead to keep the history.",
                            "Remove", () => Do($"/api/billing/line/{l.Num("id")}", null, "Line removed", "DELETE")), 28) : null), W: 100, Right: true),
                }, l => OpenHistory(l, months));
            }
            p.Line2();
            p.Bar(
                U.T($"{shown.Count} line(s)", 12.5f, 700),
                U.M($"Plan + VAT: AED {Money(shown.Sum(l => l.Dbl("price_vat")))}", 12.5f),
                U.T($"Total: AED {Money(shown.Sum(l => GetEntryAmt(l, curEntries) ?? 0))}", 13, 700));
        });

        if (!wholeBill)
            u.Faint("You see the lines of your own division. The complete bill is with the administrators.");
        else
        {
            var files = D.GetValueOrDefault("files").Rows("files");
            if (files.Count > 0)
            {
                u.Panel($"Bills on file · {MLabel(_month, true)}", "", p =>
                    p.Row(files.Select(f => (Control?)U.Small(
                        Fmt.Join(f.Txt("operator"), f.Txt("name"), $"{Math.Round(f.Dbl("size") / 1024)} KB"),
                        () => _ = Download($"/api/billing/file/{f.Txt("id")}", f.Txt("name", "bill.pdf")),
                        "lucide:file-text")).ToArray()));
            }
        }
    }

    double? GetEntryAmt(JsonNode l, JsonObject curEntries)
    {
        var lid = l.Txt("id");
        if (_edit && _draft.TryGetValue(lid, out var ed))
            return ed?["amount"] != null ? ed.Dbl("amount") : null;
        var ce = curEntries[lid];
        return ce?["amount"] != null ? ce.Dbl("amount") : null;
    }

    static Control BillKpi(string label, string value, string small, string tone, Color? dot = null)
    {
        var tc = U.Tone(tone);
        var bg = tc is Color c ? Tokens.Mix(P.Card, c, 0.08f) : P.Glass;
        var bd = tc is Color b ? Tokens.With(b, 0.42f) : P.Line;
        var v = K.V(4);
        var top = K.H(6);
        if (dot.HasValue)
        {
            var dp = new Panel { MouseFilter = MouseFilterEnum.Ignore, CustomMinimumSize = new Vector2(8, 8), SizeFlagsVertical = SizeFlags.ShrinkCenter };
            dp.AddThemeStyleboxOverride("panel", K.Box(dot.Value, 4));
            top.AddChild(dp);
        }
        top.AddChild(K.Text(label.ToUpperInvariant(), 11, P.Muted, 700).Ellipsis());
        v.AddChild(top);
        v.AddChild(K.Text(value, value.Length > 10 ? 18 : 22, tc ?? P.Text, 800).Ellipsis());
        if (small != "") v.AddChild(K.Text(small, 11.5f, P.Muted).Ellipsis());
        var p = K.Panel(K.Box(bg, 12, bd, 1, 15, 13), v);
        p.SizeFlagsHorizontal = SizeFlags.ExpandFill;
        return p;
    }

    void DrawInlineEditTable(U p, List<JsonNode> shown, List<JsonNode> months, JsonObject curEntries)
    {
        if (shown.Count == 0) { p.Empty("No matching lines."); return; }
        var head = K.H(8);
        Label H(string t, float w, bool grow = false, bool right = false)
        {
            var l = K.Text(t.ToUpperInvariant(), 11, P.Muted, 700);
            l.CustomMinimumSize = new Vector2(w, 0);
            if (grow) l.SizeFlagsHorizontal = SizeFlags.ExpandFill;
            if (right) l.HorizontalAlignment = HorizontalAlignment.Right;
            return l;
        }
        head.AddChild(H("Line", 165));
        head.AddChild(H("Person", 120, true));
        head.AddChild(H("Plan + VAT", 84, false, true));
        head.AddChild(H(MLabel(_month), 108, false, true));
        head.AddChild(H("Extra", 78, false, true));
        head.AddChild(H("Usage / remark", 220, true));
        head.AddChild(H("", 34));
        p.Add(K.Panel(K.Box(P.Bg2, 8, P.Line, 1, 10, 7), head));

        foreach (var l in shown)
        {
            var lid = l.Txt("id");
            if (!_draft.TryGetValue(lid, out var ed)) _draft[lid] = ed = new JsonObject { ["amount"] = null, ["usage"] = "", ["remark"] = "" };
            var planVat = l.Dbl("price_vat");
            double? curAmt = ed["amount"] != null ? ed.Dbl("amount") : null;

            var row = K.H(8);
            var lineBox = K.H(6); lineBox.CustomMinimumSize = new Vector2(165, 0);
            var opCol = l.Txt("operator") == "e&" ? Tokens.Hex("#3b82f6") : Tokens.Hex("#a855f7");
            var dot = new Panel { MouseFilter = MouseFilterEnum.Ignore, CustomMinimumSize = new Vector2(8, 8), SizeFlagsVertical = SizeFlags.ShrinkCenter };
            dot.AddThemeStyleboxOverride("panel", K.Box(opCol, 4));
            lineBox.AddChild(dot);
            var ltv = K.V(0);
            ltv.AddChild(K.Text(FmtNum(l.Txt("number")), 13, P.Text, 650));
            ltv.AddChild(K.Text(Fmt.Join(l.Txt("operator"), l.Txt("label")), 11, P.Muted).Ellipsis());
            lineBox.AddChild(ltv.Grow());
            row.AddChild(lineBox.Center());

            var pBox = K.V(0); pBox.CustomMinimumSize = new Vector2(120, 0); pBox.SizeFlagsHorizontal = SizeFlags.ExpandFill;
            pBox.AddChild(K.Text(l.Txt("person", l.Txt("username", "not assigned")), 12.5f, l.Txt("username") != "" ? P.Text : P.Warn, 500).Ellipsis());
            pBox.AddChild(K.Text(l.Txt("plan", "—"), 11, P.Muted).Ellipsis());
            row.AddChild(pBox.Center());

            var pvLbl = K.Text(Money(planVat), 12.5f, P.Muted, 500);
            pvLbl.CustomMinimumSize = new Vector2(84, 0);
            pvLbl.HorizontalAlignment = HorizontalAlignment.Right;
            row.AddChild(pvLbl.Center());

            var extraLbl = K.Text("—", 12, P.Muted, 600);
            extraLbl.CustomMinimumSize = new Vector2(78, 0);
            extraLbl.HorizontalAlignment = HorizontalAlignment.Right;
            void UpdateExtra(double? amt)
            {
                if (amt is not double av) { extraLbl.Text = "—"; extraLbl.LabelSettings.FontColor = P.Muted; return; }
                var diff = av - planVat;
                if (diff > 0.009) { extraLbl.Text = "+" + Money(diff); extraLbl.LabelSettings.FontColor = P.Warn; }
                else if (diff < -0.009) { extraLbl.Text = Money(diff); extraLbl.LabelSettings.FontColor = P.Ok; }
                else { extraLbl.Text = "—"; extraLbl.LabelSettings.FontColor = P.Muted; }
            }
            UpdateExtra(curAmt);

            var amtEdit = new Field1(Money(planVat), 13, curAmt is double ca ? ca.ToString("0.00", CultureInfo.InvariantCulture) : "");
            Form.Box(amtEdit);
            amtEdit.CustomMinimumSize = new Vector2(108, 34);
            amtEdit.Alignment = HorizontalAlignment.Right;
            amtEdit.TextChanged += s =>
            {
                var trimmed = s.Trim();
                if (trimmed == "") { ed["amount"] = null; UpdateExtra(null); }
                else if (double.TryParse(trimmed, NumberStyles.Float, CultureInfo.InvariantCulture, out var num) && num >= 0) { ed["amount"] = num; UpdateExtra(num); }
                else { ed["amount"] = null; UpdateExtra(null); }
            };
            row.AddChild(amtEdit.Center());
            row.AddChild(extraLbl.Center());

            var urBox = K.H(6); urBox.CustomMinimumSize = new Vector2(220, 0); urBox.SizeFlagsHorizontal = SizeFlags.ExpandFill;
            var useEdit = new Field1("e.g. International call", 12.5f, ed.Txt("usage"));
            Form.Box(useEdit);
            useEdit.CustomMinimumSize = new Vector2(90, 34);
            useEdit.SizeFlagsHorizontal = SizeFlags.ExpandFill;
            useEdit.TextChanged += s => ed["usage"] = s;

            var remEdit = new Field1("Remark", 12.5f, ed.Txt("remark"));
            Form.Box(remEdit);
            remEdit.CustomMinimumSize = new Vector2(80, 34);
            remEdit.SizeFlagsHorizontal = SizeFlags.ExpandFill;
            remEdit.TextChanged += s => ed["remark"] = s;
            urBox.AddChild(useEdit);
            urBox.AddChild(remEdit);
            row.AddChild(urBox.Center());

            row.AddChild(U.Icon("lucide:bar-chart-2", "History", () => OpenHistory(l, months), 28));
            p.Add(K.Pad(8, 3, 8, 3, row));
            p.Line2();
        }
    }

    void FillPlans(List<JsonNode> lines)
    {
        foreach (var l in lines)
        {
            if (!l.IsOn("active")) continue;
            var lid = l.Txt("id");
            if (!_draft.TryGetValue(lid, out var ed)) _draft[lid] = ed = new JsonObject { ["usage"] = "", ["remark"] = "" };
            if (ed["amount"] == null) ed["amount"] = l.Dbl("price_vat");
        }
        Redraw();
    }

    void CopyPrev(List<JsonNode> lines, JsonNode prev)
    {
        foreach (var l in lines)
        {
            var lid = l.Txt("id");
            if (!_draft.TryGetValue(lid, out var ed)) _draft[lid] = ed = new JsonObject { ["usage"] = "", ["remark"] = "" };
            var pe = prev["entries"]?[lid];
            if (ed["amount"] == null && pe?["amount"] != null) ed["amount"] = pe.Dbl("amount");
        }
        Redraw();
    }

    async Task SaveDraft()
    {
        if (_busy) return;
        _busy = true; Redraw();
        var entriesObj = new JsonObject();
        foreach (var (k, v) in _draft) entriesObj[k] = v.DeepClone();
        var ok = await Do($"/api/billing/month/{_month}", new JsonObject { ["entries"] = entriesObj }, "", "PUT");
        _busy = false;
        if (ok)
        {
            _edit = false;
            Overlay.I.Toast($"Saved {LastReply.Num("entries")} line(s) for {MLabel(_month, true)}");
        }
        Redraw();
    }

    void PublishMonth(List<JsonNode> lines, JsonObject curEntries)
    {
        int cnt = lines.Count(l => l.Txt("username") != "" && curEntries[l.Txt("id")]?["amount"] != null);
        var cur = D["d"].Rows("months").FirstOrDefault(m => m.Txt("month") == _month);
        bool already = cur.Txt("status") == "published";
        Ask($"Send the {MLabel(_month, true)} bills?",
            $"Everyone with an assigned line gets a notification with their own amount, plan and any extra charges ({cnt} people)." + (already ? " They were sent before — people get an “Updated” notice." : ""),
            "Send", async () =>
            {
                var ok = await Do($"/api/billing/month/{_month}/publish", new JsonObject(), "");
                if (ok) Overlay.I.Toast($"Sent to {LastReply.Num("notified")} people");
            }, false);
    }

    void ExportCsv(List<JsonNode> lines, List<JsonNode> months, List<string> chartMonths)
    {
        var rows = new List<IEnumerable<object?>>();
        var head = new List<object?> { "Number", "Operator", "Name", "Person", "Plan", "Plan incl VAT" };
        head.AddRange(chartMonths.Select(m => (object?)MLabel(m)));
        rows.Add(head);
        foreach (var l in lines)
        {
            var r = new List<object?> { l.Txt("number"), l.Txt("operator"), l.Txt("label"), l.Txt("username"), l.Txt("plan"), l.Dbl("price_vat").ToString("0.00", CultureInfo.InvariantCulture) };
            foreach (var cm in chartMonths)
            {
                var mObj = months.FirstOrDefault(x => x.Txt("month") == cm);
                var e = mObj?["entries"]?[l.Txt("id")];
                r.Add(e?["amount"] != null ? e.Dbl("amount") : "");
            }
            rows.Add(r);
        }
        SaveCsv($"mobile-bills-{_month}.csv", rows);
    }

    void OpenHistory(JsonNode l, List<JsonNode> months)
    {
        var lid = l.Txt("id");
        var ms = months.Where(m => m["entries"]?[lid]?["amount"] != null).ToList();
        Drawer($"{l.Txt("person", l.Txt("label"))} · {FmtNum(l.Txt("number"))}",
            $"{l.Txt("operator")} · {l.Txt("plan")} · plan AED {Money(l.Dbl("price_vat"))} incl. VAT",
            u =>
            {
                if (ms.Count > 0)
                    u.Chart(ChartKind.Line, ms.Select(m => MLabel(m.Txt("month"))).ToList(),
                        new[] { ("Bill", ms.Select(m => m["entries"]![lid].Dbl("amount")).ToArray()) },
                        180, v => $"AED {Money(v)}");
                var rev = ms.AsEnumerable().Reverse().ToList();
                u.Table("hist", rev, new[]
                {
                    new Col("Month", m => MLabel(m.Txt("month"), true), Flex: 1.2f),
                    new Col("Amount", m => Money(m["entries"]![lid].Dbl("amount")), W: 95, Right: true, Weight: 600),
                    new Col("Extra", m =>
                    {
                        var x = m["entries"]![lid].Dbl("amount") - l.Dbl("price_vat");
                        return x > 0.009 ? U.Badge("+" + Money(x), "warn") : "—";
                    }, W: 90, Right: true),
                    new Col("Usage", m => Fmt.Join(m["entries"]![lid].Txt("usage"), m["entries"]![lid].Txt("remark")), Flex: 1.5f),
                });
            }, 580, U.Btn("Close", CloseDrawer));
    }

    void OpenLineEditor(JsonNode? line)
    {
        bool isNew = line == null;
        Form.Open(isNew ? "Add a line" : $"Line {FmtNum(line.Txt("number"))}", new[]
        {
            F.Row(
                F.Text("number", "Phone number", line.Txt("number"), "05x xxx xxxx").Req(),
                F.Select("operator", "Operator", Ops.Select(o => (o, o)), line.Txt("operator", "e&"))),
            F.Person("username", "Assigned to (gets the monthly bill)", line.Txt("username")),
            F.Row(
                F.Text("label", "Name on the bill sheet", line.Txt("label")),
                F.Text("plan", "Plan", line.Txt("plan"))),
            F.Row(
                F.Num("price", "Plan price (AED, excl. 5% VAT)", line.Dbl("price")).Limits(0),
                F.Text("data_pack", "Data", line.Txt("data_pack"), "7.5GB / Unlimited")),
            F.Row(
                F.Text("local_mins", "Local minutes", line.Txt("local_mins")),
                F.Text("intl_mins", "International minutes", line.Txt("intl_mins"))),
            F.Area("notes", "Notes", line.Txt("notes")),
            F.Check("active", "Active line (billed every month)", isNew || line.IsOn("active")),
        }, "Save", async v =>
        {
            var body = new JsonObject
            {
                ["number"] = isNew ? v.Txt("number") : line.Txt("number"),
                ["operator"] = v.Txt("operator"),
                ["username"] = v.Txt("username"),
                ["label"] = v.Txt("label"),
                ["plan"] = v.Txt("plan"),
                ["price"] = Math.Max(0, v.Dbl("price")),
                ["data_pack"] = v.Txt("data_pack"),
                ["local_mins"] = v.Txt("local_mins"),
                ["intl_mins"] = v.Txt("intl_mins"),
                ["notes"] = v.Txt("notes"),
                ["active"] = v.IsOn("active"),
            };
            if (!isNew) body["id"] = line.Num("id");
            return await Send("/api/billing/line", body, "Line saved");
        }, 560);
        if (!isNew)
        {
            // Secondary removal option via header/drawer isn't in Form.Open footer; offer on line click menu or direct button:
        }
    }

    void OpenUpload(List<JsonNode> lines)
    {
        Form.Open($"Upload a bill · {MLabel(_month, true)}", new[]
        {
            F.Info("Upload the operator's PDF bill — it is kept with the month, and the amount for each number is read from it where possible. You can also upload the billing workbook (.xlsx) to import whole months."),
            F.Select("operator", "Operator", Ops.Select(o => (o, o)), "e&"),
            F.File("file", "PDF or workbook (.xlsx, up to 25 MB)", ".pdf", ".xlsx").Req(),
        }, "Upload", async v =>
        {
            var up = ReadUpload(v.Txt("file"), 25);
            if (up == null) return "Could not read the file.";
            var (res, err, _) = await Api.Call("POST", $"/api/billing/month/{_month}/file", new JsonObject
            {
                ["name"] = up.Txt("name"),
                ["operator"] = v.Txt("operator"),
                ["data"] = up.Txt("data"),
            });
            if (err != "") return err;
            if (res?["workbook"] is JsonObject wb)
            {
                Overlay.I.Toast($"Workbook imported: {wb.List("months").Count} month(s), {wb.Num("entries")} amounts");
                _ = Reload();
                return "";
            }
            var found = res?["found"] as JsonObject ?? new JsonObject();
            var byId = lines.DistinctBy(l => l.Txt("id")).ToDictionary(l => l.Txt("id"), l => l);
            Drawer($"Bill uploaded · {MLabel(_month, true)}",
                res?["total"] != null ? $"Total: AED {Money(res.Dbl("total"))}" : "Saved with month",
                u =>
                {
                    if (!res.IsOn("readable")) u.Faint("The PDF has no readable text (probably a scan) — enter the amounts by hand.");
                    else if (found.Count == 0) u.Faint("No line numbers were recognised in it — enter the amounts by hand.");
                    else
                    {
                        u.Text($"Found amounts for {found.Count} line(s). Check them before saving:");
                        var fRows = found.Select(kv => (JsonNode)new JsonObject
                        {
                            ["id"] = kv.Key,
                            ["number"] = byId.TryGetValue(kv.Key, out var ln) ? FmtNum(ln.Txt("number")) : kv.Key,
                            ["person"] = byId.TryGetValue(kv.Key, out var ln2) ? ln2.Txt("person", ln2.Txt("label")) : "",
                            ["amount"] = kv.Value?.DeepClone(),
                        }).ToList();
                        u.Table("found", fRows, new[]
                        {
                            new Col("Number", r => r.Txt("number"), Flex: 1.2f),
                            new Col("Person", r => r.Txt("person"), Flex: 1.5f),
                            new Col("Amount", r => Money(r.Dbl("amount")), W: 100, Right: true, Weight: 600),
                        });
                    }
                }, 520,
                U.Btn("Done", CloseDrawer),
                found.Count > 0 ? U.Primary("Use these amounts", () =>
                {
                    _edit = true;
                    foreach (var kv in found)
                    {
                        if (!_draft.TryGetValue(kv.Key, out var ed)) _draft[kv.Key] = ed = new JsonObject { ["usage"] = "", ["remark"] = "" };
                        ed["amount"] = kv.Value?.DeepClone();
                    }
                    CloseDrawer();
                    Overlay.I.Toast("Amounts from the PDF are filled in — check them and press Save");
                    Redraw();
                }, "lucide:check") : U.Btn("Close", CloseDrawer));
            return "";
        }, 520);
    }

    void ViewMyBills(U u)
    {
        var d = D.GetValueOrDefault("mine");
        var lines = d.Rows("lines");
        var bills = d.Rows("bills");
        if (lines.Count == 0)
        {
            u.Empty("No company SIM is assigned to you.", "", "lucide:smartphone");
            return;
        }
        foreach (var l in lines)
        {
            var lid = l.Txt("id");
            var bs = bills.Where(b => b.Txt("line_id") == lid).ToList();
            var last = bs.LastOrDefault();
            u.Panel(FmtNum(l.Txt("number")),
                Fmt.Join(l.Txt("operator"), l.Txt("plan"), l.Txt("data_pack"), l.Txt("local_mins") is { Length: > 0 } lm ? $"{lm} local min" : ""),
                p =>
                {
                    p.Bar(U.M(last != null ? MLabel(last.Txt("month"), true) : "No bills yet"),
                        U.T(last != null ? $"AED {Money(last.Dbl("amount"))}" : "—", 18, 700));
                    if (bs.Count > 1)
                        p.Chart(ChartKind.Line, bs.Select(b => MLabel(b.Txt("month"))).ToList(),
                            new[] { ("Bill", bs.Select(b => b.Dbl("amount")).ToArray()) },
                            180, v => $"AED {Money(v)}");
                    var rev = bs.AsEnumerable().Reverse().ToList();
                    p.Table($"mybill-{lid}", rev, new[]
                    {
                        new Col("Month", b => MLabel(b.Txt("month"), true), Flex: 1.2f),
                        new Col("Amount", b => Money(b.Dbl("amount")), W: 100, Right: true, Weight: 600),
                        new Col("Extra", b =>
                        {
                            var x = b.Dbl("amount") - l.Dbl("price_vat");
                            return x > 0.009 ? U.Badge("+" + Money(x), "warn") : "—";
                        }, W: 90, Right: true),
                        new Col("What for", b => Fmt.Join(b.Txt("usage"), b.Txt("remark")), Flex: 1.5f),
                    });
                });
        }
    }
}

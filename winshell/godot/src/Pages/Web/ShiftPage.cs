// Shift handover (web: pages/Shift.tsx): handover form, acknowledgements, shift logs and safety/production summary.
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

[Route("/shift")]
public partial class ShiftPage : Live
{
    protected override string Title => "Shift handover";
    protected override string HeadIcon => "clipboard-list";

    const string StorageKeys = "nexus-shift-number-keys";
    static readonly string[] Shifts = { "A", "B", "C", "Day", "Night" };
    static readonly Dictionary<string, string> SafetyLabel = new()
    {
        ["ok"] = "Safe / OK",
        ["near_miss"] = "Near miss",
        ["incident"] = "Incident",
    };

    sealed class NumRow { public string Key = "", Value = ""; }

    string _tab = "logs";
    string _fSite = "", _fArea = "";
    int _fDays = 14, _sumDays = 30;
    bool _fMine, _formOpen = true, _formBusy;
    int? _ackBusyId;
    string _logsErr = "", _sumErr = "", _formErr = "";

    List<JsonNode> _logs = new(), _toAck = new();
    List<string> _sites = new(), _areas = new();
    JsonNode? _summary;

    // Handover form state
    string _siteSelect = "", _customSite = "", _area = "", _shift = "Day", _summaryText = "", _issues = "", _safety = "ok", _safetyNote = "", _staffPresent = "";
    readonly JsonObject _handedObj = new() { ["handed_to"] = "" };
    List<NumRow> _numRows = new() { new() };
    string _lastKeyPair = "";

    string ActiveSite => (_sites.Count == 0 || _siteSelect == "__custom__") ? _customSite.Trim() : _siteSelect.Trim();

    static string SiteAreaKey(string site, string area) => $"{site.Trim().ToLowerInvariant()}::{area.Trim().ToLowerInvariant()}";

    static List<string> LoadRememberedKeys(string site, string area)
    {
        if (site.Trim() == "") return new();
        try
        {
            var raw = JsonNode.Parse(Local.Get(StorageKeys, "{}")) as JsonObject;
            var arr = raw?[SiteAreaKey(site, area)] as JsonArray;
            return arr == null ? new() : arr.Select(x => x?.ToString() ?? "").Where(x => x != "").ToList();
        }
        catch { return new(); }
    }

    static void SaveRememberedKeys(string site, string area, List<string> keys)
    {
        if (site.Trim() == "") return;
        var clean = keys.Select(k => k.Trim()).Where(k => k != "").ToList();
        if (clean.Count == 0) return;
        try
        {
            var raw = JsonNode.Parse(Local.Get(StorageKeys, "{}")) as JsonObject ?? new JsonObject();
            raw[SiteAreaKey(site, area)] = new JsonArray(clean.Select(k => (JsonNode)k).ToArray());
            Local.Set(StorageKeys, raw.ToJsonString());
        }
        catch { }
    }

    void SyncRememberedKeys()
    {
        var site = ActiveSite;
        if (site == "") return;
        var key = SiteAreaKey(site, _area);
        if (key == _lastKeyPair) return;
        _lastKeyPair = key;
        if (_numRows.Any(r => r.Value.Trim() != "")) return;
        var saved = LoadRememberedKeys(site, _area);
        if (saved.Count > 0) _numRows = saved.Select(k => new NumRow { Key = k }).ToList();
    }

    static string SafetyTone(string s) => s switch { "ok" => "ok", "near_miss" => "warn", "incident" => "crit", _ => "" };

    protected override async Task Load()
    {
        var qs = $"days={_fDays}";
        if (_fSite != "") qs += $"&site={Uri.EscapeDataString(_fSite)}";
        if (_fArea != "") qs += $"&area={Uri.EscapeDataString(_fArea)}";
        if (_fMine) qs += "&mine=true";

        var logsTask = Api.Call("GET", $"/api/shift/logs?{qs}");
        var sumTask = _tab == "summary" ? Api.Call("GET", $"/api/shift/summary?days={_sumDays}") : Task.FromResult<(JsonNode?, string, int)>((null, "", 0));
        await Task.WhenAll(logsTask, sumTask);

        var (ld, lerr, _) = logsTask.Result;
        if (lerr == "")
        {
            _logs = ld.Rows("items");
            _sites = ld.List("sites").Select(x => x?.ToString() ?? "").Where(x => x != "").ToList();
            _areas = ld.List("areas").Select(x => x?.ToString() ?? "").Where(x => x != "").ToList();
            _toAck = ld.Rows("to_ack");
            if (_siteSelect == "") _siteSelect = _sites.Count > 0 ? _sites[0] : "__custom__";
            _logsErr = "";
            SyncRememberedKeys();
        }
        else _logsErr = lerr;

        if (_tab == "summary")
        {
            var (sd, serr, _) = sumTask.Result;
            if (serr == "") { _summary = sd; _sumErr = ""; }
            else _sumErr = serr;
        }
    }

    async Task AckLog(int id)
    {
        if (_ackBusyId != null) return;
        _ackBusyId = id;
        var prevLogs = _logs.ToList();
        var prevToAck = _toAck.ToList();
        _toAck = _toAck.Where(x => x.Num("id") != id).ToList();
        Redraw();

        var (_, err, _) = await Api.Call("POST", $"/api/shift/logs/{id}/ack", new JsonObject());
        _ackBusyId = null;
        if (err != "")
        {
            _logs = prevLogs;
            _toAck = prevToAck;
            Overlay.I.Toast(err, true);
            Redraw();
            return;
        }
        Overlay.I.Toast("Marked as read");
        _ = Reload();
    }

    async Task SubmitHandover()
    {
        if (_formBusy) return;
        var site = ActiveSite;
        if (site == "") { _formErr = "Enter or choose a site."; Redraw(); return; }
        if (_summaryText.Trim().Length < 2) { _formErr = "Write a brief summary of the shift."; Redraw(); return; }
        if (_safety != "ok" && _safetyNote.Trim() == "") { _formErr = "Describe the near miss or incident."; Redraw(); return; }

        int? staffNum = null;
        if (_staffPresent.Trim() != "")
        {
            if (!double.TryParse(_staffPresent.Trim(), NumberStyles.Float, CultureInfo.InvariantCulture, out var d) || !double.IsFinite(d) || d < 0 || d > 5000)
            {
                _formErr = "Staff present must be a valid number (0–5000).";
                Redraw();
                return;
            }
            staffNum = (int)Math.Round(d);
        }

        var numbers = new JsonObject();
        var keysUsed = new List<string>();
        foreach (var r in _numRows)
        {
            var k = r.Key.Trim();
            var val = r.Value.Trim();
            if (k == "") continue;
            keysUsed.Add(k);
            if (val == "") continue;
            if (double.TryParse(val, NumberStyles.Float, CultureInfo.InvariantCulture, out var num) && double.IsFinite(num))
                numbers[k] = num;
            else
                numbers[k] = val;
        }

        _formBusy = true;
        _formErr = "";
        Redraw();

        var body = new JsonObject
        {
            ["site"] = site,
            ["area"] = _area.Trim(),
            ["shift"] = _shift,
            ["summary"] = _summaryText.Trim(),
            ["issues"] = _issues.Trim(),
            ["safety"] = _safety,
            ["safety_note"] = _safetyNote.Trim(),
            ["numbers"] = numbers,
            ["staff_present"] = staffNum.HasValue ? (JsonNode)staffNum.Value : null,
            ["handed_to"] = _handedObj.Txt("handed_to").Trim(),
        };
        var (_, err, _) = await Api.Call("POST", "/api/shift/logs", body);
        _formBusy = false;
        if (err != "")
        {
            _formErr = err;
            Overlay.I.Toast(err, true);
            Redraw();
            return;
        }
        SaveRememberedKeys(site, _area, keysUsed);
        Overlay.I.Toast("Shift handover saved");
        _summaryText = "";
        _issues = "";
        _safety = "ok";
        _safetyNote = "";
        _staffPresent = "";
        _handedObj["handed_to"] = "";
        _numRows = keysUsed.Count > 0 ? keysUsed.Select(k => new NumRow { Key = k }).ToList() : new() { new() };
        _ = Reload();
    }

    protected override void View(U u)
    {
        u.Header("Shift handover", "Hand over your shift, acknowledge incoming notes, and review safety & production", "clipboard-list",
            U.Btn("Refresh", () => _ = Reload(), "refresh"));

        if (_toAck.Count > 0)
        {
            u.Panel($"Waiting for your acknowledgement ({_toAck.Count})", "", p =>
            {
                foreach (var item in _toAck)
                {
                    int id = item.Num("id");
                    var safety = item.Txt("safety");
                    var area = item.Txt("area");
                    var shift = item.Txt("shift");
                    var issues = item.Txt("issues");
                    var snote = item.Txt("safety_note");

                    p.Add(p.Card(c =>
                    {
                        c.Row(
                            U.T(item.Txt("site") + (area != "" ? $" · {area}" : ""), 14, 700),
                            shift != "" ? U.Badge($"Shift {shift}") : null,
                            U.Badge(SafetyLabel.GetValueOrDefault(safety, safety), SafetyTone(safety)),
                            U.M($"from {item.Txt("author_name", item.Txt("author"))} · {Fmt.When(item.Txt("at"))}", 12));
                        c.Text(item.Txt("summary"), 14);
                        if (issues != "") c.Add(U.Wrap($"Open issues: {issues}", 13, P.Warn, 600));
                        if (safety != "ok" && snote != "") c.Add(U.Wrap($"Safety: {snote}", 13, P.Crit, 600));
                        c.Row(U.Primary(_ackBusyId == id ? "Saving…" : "I've read it", () => _ = AckLog(id), "check", _ackBusyId != id));
                    }, null, "warn"));
                }
            }, U.Badge("Action needed", "warn"));
        }

        u.Tabs(_tab, t => { _tab = t; _ = Reload(); },
            ("logs", "Handover & logs", "clipboard-list"),
            ("summary", "Summary", "chart"));

        if (_tab == "logs") ViewLogs(u);
        else ViewSummary(u);
    }

    void ViewLogs(U u)
    {
        u.Panel("Hand over my shift", "Site, safety, production numbers & person taking over", p =>
        {
            if (!_formOpen) return;
            if (_formErr != "") p.Note(_formErr, "crit");

            var siteCol = K.V(6);
            siteCol.AddChild(K.Text("Site *", 12.5f, P.Text2, 600));
            if (_sites.Count > 0)
            {
                var siteOpts = _sites.Select(s => (s, s)).Append(("__custom__", "+ Other / new site…")).ToList();
                siteCol.AddChild(U.Select(_siteSelect, siteOpts, v => { _siteSelect = v; SyncRememberedKeys(); Redraw(); }, 220));
                if (_siteSelect == "__custom__")
                {
                    var ce = Form.Box(new Field1("Type site name (e.g. Warehouse)", 14, _customSite));
                    ce.TextChanged += s => _customSite = s;
                    ce.FocusExited += () => { SyncRememberedKeys(); Redraw(); };
                    siteCol.AddChild(ce);
                }
            }
            else
            {
                var ce = Form.Box(new Field1("Site name (e.g. Warehouse)", 14, _customSite));
                ce.TextChanged += s => _customSite = s;
                ce.FocusExited += () => { SyncRememberedKeys(); Redraw(); };
                siteCol.AddChild(ce);
            }

            var areaCol = K.V(6);
            areaCol.AddChild(K.Text("Area / line", 12.5f, P.Text2, 600));
            var ae = Form.Box(new Field1("e.g. Rolling mill, Packaging, Gate", 14, _area));
            ae.TextChanged += s => _area = s;
            ae.FocusExited += () => { SyncRememberedKeys(); Redraw(); };
            areaCol.AddChild(ae);
            if (_areas.Count > 0)
            {
                var fl = new HFlowContainer();
                fl.AddThemeConstantOverride("h_separation", 6);
                fl.AddThemeConstantOverride("v_separation", 6);
                foreach (var ar in _areas.Take(10))
                {
                    var pick = ar;
                    var b = U.Small(pick, () => { _area = pick; SyncRememberedKeys(); Redraw(); });
                    b.CustomMinimumSize = new Vector2(0, 24);
                    fl.AddChild(b);
                }
                areaCol.AddChild(fl);
            }

            p.Cols(new[] { 1f, 1f }, l => l.Add(siteCol), r => r.Add(areaCol));

            p.Add(K.Text("Shift", 12.5f, P.Text2, 600));
            p.Row(U.Seg(_shift, s => { _shift = s; Redraw(); }, Shifts.Select(s => (s, s)).ToArray()));

            p.Add(K.Text("What happened on this shift *", 12.5f, P.Text2, 600));
            var sumEd = new TextEdit { Text = _summaryText, PlaceholderText = "Output, work completed, status of equipment…", WrapMode = TextEdit.LineWrappingMode.Boundary, CustomMinimumSize = new Vector2(0, 76) };
            Form.Style(sumEd);
            sumEd.TextChanged += () => _summaryText = sumEd.Text;
            p.Add(sumEd);

            p.Add(K.Text("Open problems / follow-ups", 12.5f, P.Text2, 600));
            var issEd = new TextEdit { Text = _issues, PlaceholderText = "Anything the next shift must watch or finish…", WrapMode = TextEdit.LineWrappingMode.Boundary, CustomMinimumSize = new Vector2(0, 60) };
            Form.Style(issEd);
            issEd.TextChanged += () => _issues = issEd.Text;
            p.Add(issEd);

            p.Add(K.Text("Safety", 12.5f, P.Text2, 600));
            p.Row(
                U.Btn("OK", () => { _safety = "ok"; Redraw(); }, "check", _safety == "ok" ? "sm primary" : "sm"),
                U.Btn("Near miss", () => { _safety = "near_miss"; Redraw(); }, "danger", _safety == "near_miss" ? "sm primary" : "sm"),
                U.Btn("Incident", () => { _safety = "incident"; Redraw(); }, "danger", _safety == "incident" ? "sm danger" : "sm"));

            if (_safety != "ok")
            {
                p.Add(K.Text($"Describe the {(_safety == "incident" ? "incident" : "near miss")} *", 12.5f, P.Text2, 600));
                var snEd = new TextEdit { Text = _safetyNote, PlaceholderText = "What happened, where, who was involved, immediate action taken…", WrapMode = TextEdit.LineWrappingMode.Boundary, CustomMinimumSize = new Vector2(0, 72) };
                Form.Style(snEd);
                snEd.TextChanged += () => _safetyNote = snEd.Text;
                p.Add(snEd);
                p.Row(U.Btn("File a full incident report", () => Go?.Invoke("/requests?new=safety_incident"), "file-text", "danger"));
            }

            p.Bar(K.Text("Production & shift numbers", 12.5f, P.Text2, 600),
                U.Small("Add number", () => { _numRows.Add(new NumRow()); Redraw(); }, "plus"));
            for (int i = 0; i < _numRows.Count; i++)
            {
                var row = _numRows[i];
                int idx = i;
                var h = K.H(8);
                var ke = Form.Box(new Field1("e.g. Billets (t)", 13.5f, row.Key));
                ke.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
                ke.TextChanged += s => row.Key = s;
                var ve = Form.Box(new Field1("Value", 13.5f, row.Value));
                ve.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
                ve.TextChanged += s => row.Value = s;
                h.AddChild(ke);
                h.AddChild(ve);
                h.AddChild(U.Icon("x", "Remove row", () =>
                {
                    if (_numRows.Count > 1) _numRows.RemoveAt(idx);
                    else { _numRows[0].Key = ""; _numRows[0].Value = ""; }
                    Redraw();
                }, 34));
                p.Add(h);
            }

            var staffCol = K.V(6);
            staffCol.AddChild(K.Text("Staff present", 12.5f, P.Text2, 600));
            var stEd = Form.Box(new Field1("Optional headcount", 14, _staffPresent));
            stEd.TextChanged += s => _staffPresent = s;
            staffCol.AddChild(stEd);

            var handCol = K.V(6);
            handCol.AddChild(K.Text("Handed over to", 12.5f, P.Text2, 600));
            handCol.AddChild(new PeopleBox(F.Person("handed_to", "", _handedObj.Txt("handed_to"), "Person taking over the next shift…"), _handedObj, x => _handedObj["handed_to"] = x));

            p.Cols(new[] { 1f, 1f }, l => l.Add(staffCol), r => r.Add(handCol));
            p.Row(U.Primary(_formBusy ? "Saving handover…" : "Submit shift handover", () => _ = SubmitHandover(), "send", !_formBusy));
        }, U.Small(_formOpen ? "Hide" : "Open form", () => { _formOpen = !_formOpen; Redraw(); }, _formOpen ? "chevron-down" : "chevron"));

        var fSites = new List<(string id, string label)> { ("", "All sites") };
        fSites.AddRange(_sites.Select(s => (s, s)));
        var fAreas = new List<(string id, string label)> { ("", "All areas") };
        fAreas.AddRange(_areas.Select(a => (a, a)));
        var fDayOpts = new[] { ("7", "Last 7 days"), ("14", "Last 14 days"), ("30", "Last 30 days"), ("90", "Last 90 days") };

        u.Row(
            U.Select(_fSite, fSites, v => { _fSite = v; _ = Reload(); }, 165),
            U.Select(_fArea, fAreas, v => { _fArea = v; _ = Reload(); }, 165),
            U.Select(_fDays.ToString(), fDayOpts, v => { _fDays = int.Parse(v); _ = Reload(); }, 145),
            U.Btn("Only mine", () => { _fMine = !_fMine; _ = Reload(); }, _fMine ? "check" : "", _fMine ? "sm primary" : "sm"));

        if (_logsErr != "" && _logs.Count == 0)
        {
            u.Empty("Could not load shift logs", _logsErr, "lucide:circle-alert", U.Small("Retry", () => _ = Reload(), "refresh"));
            return;
        }
        if (_logs.Count == 0) { u.Empty("No shift handovers match these filters."); return; }

        var listBox = K.V(10);
        foreach (var item in _logs)
        {
            var safety = item.Txt("safety");
            var area = item.Txt("area");
            var shift = item.Txt("shift");
            var issues = item.Txt("issues");
            var snote = item.Txt("safety_note");
            var handedTo = item.Txt("handed_to");
            var ackedAt = item.Txt("acked_at");
            var nums = item["numbers"] as JsonObject;
            bool isAlert = safety is "near_miss" or "incident";

            listBox.AddChild(u.Card(c =>
            {
                c.Bar(U.RowOf(
                    U.T(item.Txt("site"), 15, 700),
                    area != "" ? U.Badge(area) : null,
                    shift != "" ? U.Badge($"Shift {shift}", "info") : null,
                    U.Badge(SafetyLabel.GetValueOrDefault(safety, safety), SafetyTone(safety))),
                    U.M(Fmt.Join(item.Txt("day"), Fmt.When(item.Txt("at"))), 12));

                c.Text(item.Txt("summary"), 14);
                if (issues != "") c.Add(U.Wrap($"Open problems: {issues}", 13.5f, P.Warn, 600));
                if (safety != "ok" && snote != "")
                {
                    c.Note(snote, safety == "near_miss" ? "warn" : "crit",
                        isAlert ? U.Small("File a full incident report", () => Go?.Invoke("/requests?new=safety_incident"), "file-text", "danger") : null);
                }
                else if (isAlert)
                {
                    c.Row(U.Small("File a full incident report", () => Go?.Invoke("/requests?new=safety_incident"), "file-text", "danger"));
                }

                if (nums != null && nums.Count > 0)
                    c.Row(nums.Select(kv => U.Badge($"{kv.Key}: {kv.Value}")).ToArray());

                c.Faint(Fmt.Join(
                    $"By {item.Txt("author_name", item.Txt("author"))}",
                    item["staff_present"] is JsonValue ? $"{item.Num("staff_present")} staff" : "",
                    handedTo != "" ? $"To {handedTo}" + (ackedAt != "" ? $" · Read {Fmt.When(ackedAt)}" : " · Waiting ack") : ""));
            }, null, SafetyTone(safety)));
        }
        u.Add(listBox);
    }

    void ViewSummary(U u)
    {
        u.Row(U.Select(_sumDays.ToString(),
            new[] { ("7", "Last 7 days"), ("30", "Last 30 days"), ("90", "Last 90 days"), ("365", "Last 365 days") },
            v => { _sumDays = int.Parse(v); _ = Reload(); }, 165));

        if (_sumErr != "" && _summary == null)
        {
            u.Empty("Could not load summary", _sumErr, "lucide:circle-alert", U.Small("Retry", () => _ = Reload(), "refresh"));
            return;
        }
        if (_summary == null) { u.Faint("Loading summary…"); return; }

        int days = _summary.Num("days");
        int dwi = _summary.Num("days_without_incident");
        var saf = _summary["safety"];
        int nm = saf.Num("near_miss"), inc = saf.Num("incident");

        u.Tiles(
            ("Days without incident", Fmt.N(dwi), dwi >= 14 ? "ok" : "warn", $"in last {days} days"),
            ("Shifts OK", Fmt.N(saf.Num("ok")), "ok", "no safety issues"),
            ("Near misses", Fmt.N(nm), nm > 0 ? "warn" : "", "reported"),
            ("Incidents", Fmt.N(inc), inc > 0 ? "crit" : "", "reported"));

        var sites = _summary.Rows("sites");
        var numKeys = sites.SelectMany(s => (s["numbers"] as JsonObject)?.Select(kv => kv.Key) ?? Enumerable.Empty<string>()).Distinct().ToList();

        u.Panel("By site", $"Last {days} days", p =>
        {
            if (sites.Count == 0) { p.Empty("No shift logs in this period."); return; }
            var cols = new List<Col>
            {
                new Col("Site", r => r.Txt("site"), Flex: 1.5f, Weight: 700),
                new Col("Logs", r => r.Num("logs"), W: 80, Right: true),
                new Col("Near misses", r =>
                {
                    int v = r.Num("near_miss");
                    return K.Text(v.ToString(), 13, v > 0 ? P.Warn : P.Text, v > 0 ? 700 : 400);
                }, W: 105, Right: true, Sort: r => r.Num("near_miss")),
                new Col("Incidents", r =>
                {
                    int v = r.Num("incident");
                    return K.Text(v.ToString(), 13, v > 0 ? P.Crit : P.Text, v > 0 ? 700 : 400);
                }, W: 95, Right: true, Sort: r => r.Num("incident")),
            };
            foreach (var key in numKeys)
            {
                var k = key;
                cols.Add(new Col(k, r =>
                {
                    var node = r["numbers"]?[k];
                    if (node is not JsonValue) return "—";
                    var dv = r["numbers"].Dbl(k);
                    return Fmt.N(dv, dv % 1 == 0 ? 0 : 2);
                }, W: 100, Right: true, Sort: r => r["numbers"]?[k] is JsonValue ? r["numbers"].Dbl(k) : double.MinValue));
            }
            p.Table("shift-summary", sites, cols.ToArray());
        });
    }
}

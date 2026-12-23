// Requests & approvals (web: pages/Requests.tsx): catalogue, new request form, waiting for me, mine, watching, all, repeating, reports.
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

[Route("/requests")]
public partial class RequestsPage : Live
{
    protected override string Title => "Requests & approvals";
    protected override string HeadIcon => "lucide:clipboard-check";
    protected override double Every => 60;

    static readonly HashSet<string> ValidTabs = new() { "new", "todo", "mine", "watching", "all", "repeating", "reports" };
    static readonly string[] Weekdays = { "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday" };

    string _tab = "new", _newKey = "", _catQ = "", _fStatus = "", _fDef = "", _fQ = "";
    bool _doneByMe, _inited, _repeatOn, _submitting, _kiloPrefilled;
    string _repeatFreq = "monthly", _onBehalfOf = "";
    int _repeatWeekday, _repeatMonthday = 1, _repeatHour = 8;
    int? _schedBusyId;

    JsonObject _formData = new();
    List<JsonObject> _formFiles = new();
    readonly JsonObject _behalfState = new();
    readonly JsonObject _delegateState = new();
    JsonArray? _vehicles, _drivers;
    string _loadedDefKey = "";

    protected override async Task Load()
    {
        if (!_inited)
        {
            _inited = true;
            var rawBox = Q("box");
            _newKey = Q("new");
            if (_newKey != "") _tab = "new";
            else if (rawBox == "done_by_me") { _tab = "all"; _doneByMe = true; }
            else if (ValidTabs.Contains(rawBox)) _tab = rawBox;
            else _tab = "new";
        }

        var tasks = new List<Task>
        {
            Get("cat", "/api/wf/catalog"),
            Get("counts", "/api/wf/counts", true),
            Get("stats", "/api/wf/stats", true),
        };
        if (_tab == "todo") tasks.Add(Get("delegate", "/api/wf/delegate", true));
        if (_tab == "repeating") tasks.Add(Get("schedules", "/api/wf/schedules", true));
        if (_tab is "todo" or "mine" or "watching" or "all") tasks.Add(LoadList());
        await Task.WhenAll(tasks);

        if (_newKey != "" && _loadedDefKey != _newKey)
        {
            _loadedDefKey = _newKey;
            ResetNewForm();
            ApplyKiloPrefill();
            await LoadFleetForActiveDef();
        }
        else if (_newKey == "") _loadedDefKey = "";

        if (D.TryGetValue("delegate", out var del) && del != null)
        {
            _delegateState["to_user"] = del.Txt("to_user");
            var ut = del.Txt("until");
            _delegateState["until"] = ut.Length >= 10 ? ut[..10] : ut;
        }
    }

    Task LoadList()
    {
        var box = _tab == "all" && _doneByMe ? "done_by_me" : _tab;
        var parts = new List<string> { "box=" + Uri.EscapeDataString(box) };
        if (_tab == "all")
        {
            if (_fStatus != "") parts.Add("status=" + Uri.EscapeDataString(_fStatus));
            if (_fDef != "") parts.Add("def_key=" + Uri.EscapeDataString(_fDef));
            if (_fQ.Trim() != "") parts.Add("q=" + Uri.EscapeDataString(_fQ.Trim()));
        }
        return Get("list", "/api/wf/requests?" + string.Join("&", parts), true);
    }

    async Task LoadFleetForActiveDef()
    {
        var def = D["cat"].Rows("items").FirstOrDefault(x => x.Txt("key") == _newKey);
        if (def == null) { _vehicles = null; _drivers = null; return; }
        var fields = def.Rows("fields");
        if (fields.Any(f => f.Txt("type") == "vehicle"))
        {
            var (d, err, _) = await Api.Call("GET", "/api/fleet/vehicles");
            var list = err == "" ? NormalizeFleetList(d, "vehicle") : new JsonArray();
            _vehicles = list.Count > 0 ? list : null;
        }
        else _vehicles = null;
        if (fields.Any(f => f.Txt("type") == "driver"))
        {
            var (d, err, _) = await Api.Call("GET", "/api/fleet/drivers");
            var list = err == "" ? NormalizeFleetList(d, "driver") : new JsonArray();
            _drivers = list.Count > 0 ? list : null;
        }
        else _drivers = null;
    }

    void ResetNewForm()
    {
        _formData = new JsonObject();
        _formFiles = new List<JsonObject>();
        _kiloPrefilled = false;
        _onBehalfOf = "";
        _behalfState["on_behalf_of"] = "";
        _repeatOn = false;
    }

    void ApplyKiloPrefill()
    {
        var activeDef = D["cat"].Rows("items").FirstOrDefault(x => x.Txt("key") == _newKey);
        if (activeDef == null) return;
        var raw = Local.Get("wf-prefill");
        if (string.IsNullOrWhiteSpace(raw)) return;
        try
        {
            var parsed = JsonNode.Parse(raw) as JsonObject;
            if (parsed == null || parsed.Txt("key") != _newKey || parsed["data"] is not JsonObject pdata) return;
            var validKeys = new HashSet<string>(activeDef.Rows("fields").Select(f => f.Txt("key")).Where(k => k != ""));
            int merged = 0;
            foreach (var kv in pdata)
            {
                if (!validKeys.Contains(kv.Key)) continue;
                _formData[kv.Key] = kv.Value?.DeepClone();
                merged++;
            }
            Local.Set("wf-prefill", "");
            if (merged > 0) _kiloPrefilled = true;
        }
        catch { /* ignore malformed prefill */ }
    }

    void SetTab(string next)
    {
        if (next != "all") _doneByMe = false;
        _tab = next;
        _newKey = "";
        _loadedDefKey = "";
        _ = Reload();
    }

    void OpenNewForm(string key)
    {
        _tab = "new";
        _newKey = key;
        _loadedDefKey = "";
        _ = Reload();
    }

    static string FmtEveryWords(string every, int hour)
    {
        var hh = $"{hour:00}:00";
        if (every == "daily") return $"Daily at {hh}";
        if (every == "weekdays") return $"Weekdays (Mon–Fri) at {hh}";
        if (every.StartsWith("weekly:"))
        {
            if (int.TryParse(every[7..], out var idx) && idx >= 0 && idx < Weekdays.Length)
                return $"Weekly on {Weekdays[idx]} at {hh}";
            return $"Weekly on Monday at {hh}";
        }
        if (every.StartsWith("monthly:")) return $"Monthly on day {every[8..]} at {hh}";
        return $"{every} at {hh}";
    }

    protected override void View(U u)
    {
        var catalog = D["cat"].Rows("items");
        var counts = D["counts"];
        var stats = D["stats"];
        var statsItems = stats.Rows("items");
        bool showReports = statsItems.Count > 0;
        bool isWfAdmin = Api.User.IsOn("superadmin") || Api.Can("feature:workflows_admin", "full");
        bool canBehalf = Api.User.IsOn("manager") || Api.User.IsOn("hr");
        int todoCount = counts.Num("todo");
        int mineOpen = counts.Num("mine_open");

        u.Header("Requests & approvals",
            "Submit company requests, approve what is waiting for you, and track every step.",
            "lucide:clipboard-check",
            ViewModeIcons("requests", "list", Redraw),
            isWfAdmin ? U.Small("Manage workflows", () => Go?.Invoke("/manage/workflows"), "lucide:settings") : null);

        var tabItems = new List<(string id, string label, string? icon, int badge, bool zero)>
        {
            ("new", "New request", "lucide:plus", -1, false),
            ("todo", "Waiting for me", null, todoCount, todoCount == 0),
            ("mine", "My requests", null, mineOpen > 0 ? mineOpen : -1, true),
            ("watching", "Watching", null, -1, false),
            ("all", "Everything I can see", null, -1, false),
            ("repeating", "Repeating", "lucide:calendar-clock", -1, false),
        };
        if (showReports) tabItems.Add(("reports", "Reports", "lucide:chart", -1, false));
        u.Add(FlatUnderlineTabs(_tab, SetTab, tabItems));

        switch (_tab)
        {
            case "new": ViewNew(u, catalog, canBehalf); break;
            case "todo": ViewTodo(u); break;
            case "mine": case "watching": ViewSimpleList(u, _tab); break;
            case "all": ViewAll(u, catalog); break;
            case "repeating": ViewRepeating(u); break;
            case "reports": ViewReports(u, stats, statsItems); break;
        }
    }

    void ViewNew(U u, List<JsonNode> catalog, bool canBehalf)
    {
        var activeDef = _newKey != "" ? catalog.FirstOrDefault(c => c.Txt("key") == _newKey) : null;
        if (activeDef != null)
        {
            var fields = activeDef.Rows("fields");
            var steps = activeDef.Rows("steps");
            bool hasFileField = fields.Any(f => f.Txt("type") == "file");

            u.Panel(activeDef.Txt("name"), activeDef.Txt("description"), p =>
            {
                if (steps.Count > 0)
                {
                    var chain = steps.Select((s, i) =>
                        $"{i + 1}. {s.Txt("name")} ({s.Txt("who")}{(s.IsOn("conditional") ? " · if applicable" : "")})");
                    p.Faint("Approval chain: " + string.Join(" → ", chain));
                }

                if (canBehalf && !_repeatOn)
                {
                    _behalfState["on_behalf_of"] = _onBehalfOf;
                    p.Fields(_behalfState, F.Person("on_behalf_of", "On behalf of (optional — managers & HR)", _onBehalfOf, "Leave empty if raising for yourself…"));
                    _onBehalfOf = _behalfState.Txt("on_behalf_of");
                }

                if (_kiloPrefilled)
                    p.Note("KILO filled in what you told it. Check it before you submit.", "info");

                DrawWfForm(p, this, fields, _formData, _formFiles, Redraw, _vehicles, _drivers);

                if (!hasFileField && !_repeatOn)
                {
                    p.H("Attachments (optional)");
                    DrawWfFiles(p, _formFiles, null, Redraw);
                }

                p.Gap(4);
                var repBox = K.H(10);
                repBox.AddChild(U.Switch(_repeatOn, on => { _repeatOn = on; Redraw(); }));
                repBox.AddChild(U.T("Repeat automatically", 13.5f, 600));
                p.Add(repBox);

                if (_repeatOn)
                {
                    var freqOpts = new (string id, string label)[]
                    {
                        ("daily", "Daily"), ("weekdays", "Weekdays"), ("weekly", "Weekly on…"), ("monthly", "Monthly on day…")
                    };
                    var hourOpts = Enumerable.Range(0, 24).Select(h => (h.ToString(), $"{h:00}:00")).ToList();
                    var wdayOpts = Weekdays.Select((d, i) => (i.ToString(), d)).ToList();
                    var mdayOpts = Enumerable.Range(1, 28).Select(d => (d.ToString(), $"Day {d}")).ToList();

                    p.Row(
                        U.Select(_repeatFreq, freqOpts, v => { _repeatFreq = v; Redraw(); }, 180),
                        _repeatFreq == "weekly" ? U.Select(_repeatWeekday.ToString(), wdayOpts, v => { if (int.TryParse(v, out var n)) _repeatWeekday = n; Redraw(); }, 150) : null,
                        _repeatFreq == "monthly" ? U.Select(_repeatMonthday.ToString(), mdayOpts, v => { if (int.TryParse(v, out var n)) _repeatMonthday = n; Redraw(); }, 120) : null,
                        U.Select(_repeatHour.ToString(), hourOpts, v => { if (int.TryParse(v, out var n)) _repeatHour = n; Redraw(); }, 110)
                    );
                    p.Faint("Saves a repeating schedule instead of raising a single request now. (The organisation's time zone.)");
                }

                p.Row(
                    U.Primary(_repeatOn ? (_submitting ? "Saving…" : "Save repeating request") : (_submitting ? "Submitting…" : "Submit request"),
                        () => _ = SubmitNew(activeDef, canBehalf),
                        _repeatOn ? "lucide:calendar-clock" : "lucide:send", !_submitting),
                    U.Btn("Cancel", () => { _newKey = ""; _loadedDefKey = ""; Redraw(); }, "", "", !_submitting)
                );
            }, U.Small("All request types", () => { _newKey = ""; _loadedDefKey = ""; Redraw(); }, "lucide:arrow-left"));
            return;
        }

        if (_newKey != "")
            u.Note($"Request type “{_newKey}” was not found or is not available for your account.", "crit");

        var catSearch = u.Search("cat-q", "Search request types (cash, expense, vehicle, HR letter…)", _catQ, s => { _catQ = s; Redraw(); }, 220, 0);
        catSearch.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        u.Add(catSearch);

        var q = _catQ.Trim().ToLowerInvariant();
        var filtered = catalog.Where(c => q == "" || $"{c.Txt("name")} {c.Txt("category")} {c.Txt("description")}".ToLowerInvariant().Contains(q)).ToList();
        if (filtered.Count == 0)
        {
            u.Panel("", "", p => p.Empty("No matching request types", "Try a different keyword or clear your search to browse everything.", "lucide:search"));
            return;
        }

        foreach (var grp in filtered.GroupBy(c => c.Txt("category", "Other")))
        {
            u.Add(SectionHeading(grp.Key));
            u.Grid(280, grp.Select(item =>
            {
                var def = item;
                var key = def.Txt("key");
                var steps = def.Rows("steps");
                return u.Card(c =>
                {
                    var head = K.H(10);
                    head.AddChild(Icons.Rect(def.Txt("icon", "file-text"), 18, Tokens.P.Accent));
                    var tv = K.V(2);
                    tv.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
                    tv.AddChild(U.T(def.Txt("name"), 14, 650));
                    if (def.Txt("description") is { Length: > 0 } desc) tv.AddChild(U.Wrap(desc, 12.5f, Tokens.P.Muted));
                    head.AddChild(tv);
                    c.Add(head);
                    if (steps.Count > 0)
                        c.Add(U.Chain(steps.Select(s => (s.Txt("name"), s.Txt("who"), s.IsOn("conditional")))));
                }, () => OpenNewForm(key));
            }));
        }
    }

    async Task SubmitNew(JsonNode activeDef, bool canBehalf)
    {
        if (_submitting) return;
        var rawFields = activeDef.Rows("fields");
        var checkFields = _repeatOn ? rawFields.Where(f => f.Txt("type") != "file").ToList() : rawFields;
        var err = ValidateWfFields(checkFields, _formData, _formFiles, false);
        if (err != null) { Overlay.I.Toast(err, true); return; }

        _submitting = true;
        Redraw();
        try
        {
            if (_repeatOn)
            {
                var every = _repeatFreq switch
                {
                    "daily" => "daily",
                    "weekdays" => "weekdays",
                    "weekly" => $"weekly:{_repeatWeekday}",
                    _ => $"monthly:{_repeatMonthday}"
                };
                var body = new JsonObject
                {
                    ["def_key"] = activeDef.Txt("key"),
                    ["data"] = _formData.DeepClone(),
                    ["every"] = every,
                    ["hour"] = _repeatHour,
                };
                var (res, rErr, _) = await Api.Call("PUT", "/api/wf/schedules", body);
                if (rErr != "") { Overlay.I.Toast(rErr, true); return; }
                Overlay.I.Toast($"Repeating request saved — next run: {FmtWfTime(res.Txt("next_at"))}");
                _repeatOn = false;
                _tab = "repeating";
                _newKey = "";
                _loadedDefKey = "";
                _ = Reload();
            }
            else
            {
                var filesArr = new JsonArray();
                foreach (var f in _formFiles) filesArr.Add(f.DeepClone());
                var behalf = canBehalf ? _behalfState.Txt("on_behalf_of") : "";
                var body = new JsonObject
                {
                    ["def_key"] = activeDef.Txt("key"),
                    ["data"] = _formData.DeepClone(),
                    ["files"] = filesArr,
                    ["on_behalf_of"] = behalf,
                };
                var (res, rErr, _) = await Api.Call("POST", "/api/wf/requests", body);
                if (rErr != "") { Overlay.I.Toast(rErr, true); return; }
                Overlay.I.Toast($"Submitted {res.Txt("ref")}");
                Go?.Invoke($"/requests/{res.Num("id")}");
            }
        }
        finally
        {
            _submitting = false;
            Redraw();
        }
    }

    void ViewTodo(U u)
    {
        DrawDelegateCard(u, this, _delegateState, D.GetValueOrDefault("delegate"), () => _ = Reload());
        var items = D["list"].Rows("items");
        if (items.Count == 0)
        {
            u.Panel("", "", p => p.Empty("You're all caught up", "Nothing is waiting for your approval or action right now.", "lucide:clipboard-check"));
            return;
        }
        RenderRequestList(u, items);
    }

    void ViewSimpleList(U u, string box)
    {
        var items = D["list"].Rows("items");
        if (items.Count == 0)
        {
            u.Panel("", "", p => p.Empty(
                box == "mine" ? "No requests raised yet" : "Nothing on your watch list",
                box == "mine" ? "Open the New request tab whenever you need an approval or form." : "Requests you follow or are copied on will appear here.",
                "lucide:clipboard-list"));
            return;
        }
        RenderRequestList(u, items);
    }

    void ViewAll(U u, List<JsonNode> catalog)
    {
        var statusOpts = new (string id, string label)[]
        {
            ("", "All statuses"), ("open", "Open"), ("returned", "Needs changes"),
            ("approved", "Approved"), ("rejected", "Rejected"), ("cancelled", "Cancelled")
        };
        var defOpts = new List<(string id, string label)> { ("", "All workflows") };
        defOpts.AddRange(catalog.Select(c => (c.Txt("key"), c.Txt("name"))));
        var csvHref = _fDef != "" ? $"/api/wf/export.csv?def_key={Uri.EscapeDataString(_fDef)}" : "/api/wf/export.csv";

        var allSearch = u.Search("all-q", "Search by ref, title or requester…", _fQ, s => { _fQ = s; _ = Reload(); }, 220);
        allSearch.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        u.Bar(allSearch,
            U.Select(_fStatus, statusOpts, v => { _fStatus = v; _ = Reload(); }, 150),
            U.Select(_fDef, defOpts, v => { _fDef = v; _ = Reload(); }, 180),
            U.Small("Acted on by me", () => { _doneByMe = !_doneByMe; _ = Reload(); }, _doneByMe ? "lucide:check" : "", _doneByMe ? "primary" : ""),
            U.Icon("lucide:refresh-cw", "Refresh", () => _ = Reload(), 30),
            U.Small("Download CSV", () => _ = Download(csvHref, "requests.csv"), "lucide:download")
        );

        var items = D["list"].Rows("items");
        if (items.Count == 0)
        {
            u.Panel("", "", p => p.Empty("No requests match these filters", "Try clearing a status or workflow filter to see more.", "lucide:search"));
            return;
        }
        RenderRequestList(u, items);
    }

    void RenderRequestList(U u, List<JsonNode> items)
    {
        if (U.Mode("requests", "list") == "cards")
        {
            u.Grid(300, items.Select(item =>
            {
                var r = item;
                int id = r.Num("id");
                var step = r["step"];
                var amt = r["amount"] != null ? $"{Fmt.N(r.Dbl("amount"), r.Dbl("amount") % 1 == 0 ? 0 : 2)} {r.Txt("currency")}".Trim() : "";
                return u.Card(c =>
                {
                    c.Bar(U.T(r.Txt("ref"), 12, 650, Tokens.P.Muted), StatusPills(r.Txt("status"), r.IsOn("overdue")));
                    c.Text(r.Txt("title", r.Txt("name", r.Txt("def"))), 14.5f, 650);
                    c.Faint(Fmt.Join(r.Txt("name"), r.Txt("requester_name", r.Txt("requester")), r.Txt("division")));
                    if (step != null) c.Faint($"Step {step.Num("index") + 1}/{r.Num("steps_total")}: {step.Txt("name")} ({step.Txt("who")})");
                    c.Bar(amt != "" ? U.T(amt, 13, 650) : U.M(""), U.M(Fmt.Ago(r.Txt("created_at")), 12));
                }, () => Go?.Invoke($"/requests/{id}"));
            }));
            return;
        }

        u.Items(items, (i, item) =>
        {
            var r = item;
            int id = r.Num("id");
            var step = r["step"];
            var amt = r["amount"] != null ? $"{Fmt.N(r.Dbl("amount"), r.Dbl("amount") % 1 == 0 ? 0 : 2)} {r.Txt("currency")}".Trim() : "";
            var sub = Fmt.Join(
                r.Txt("ref"),
                r.Txt("name"),
                r.Txt("requester_name", r.Txt("requester")),
                r.Txt("division"),
                step != null ? $"Step {step.Num("index") + 1}/{r.Num("steps_total")}: {step.Txt("name")} ({step.Txt("who")})" : ""
            );
            i.Item(
                r.Txt("title", r.Txt("name", r.Txt("def"))),
                sub,
                Icons.Rect(r.Txt("icon", "file-text"), 18, Tokens.P.Accent),
                () => Go?.Invoke($"/requests/{id}"),
                StatusPills(r.Txt("status"), r.IsOn("overdue")),
                r.IsOn("can_act") ? U.Badge("Your turn", "info") : null,
                amt != "" ? U.T(amt, 13, 650) : null,
                U.M(Fmt.Ago(r.Txt("created_at")), 12)
            );
        });
    }

    void ViewRepeating(U u)
    {
        u.Bar(U.M("Automatically raised on your schedule (in the organisation's time zone).", 12.5f),
            U.Small("Refresh", () => _ = Reload(), "lucide:refresh-cw"));

        var schedules = D["schedules"].Rows("items");
        if (schedules.Count == 0)
        {
            u.Panel("", "", p => p.Empty("No repeating requests yet", "Open a request type in \"New request\" and turn on \"Repeat automatically\".", "lucide:calendar-clock"));
            return;
        }

        var me = Api.User.Txt("username").ToLowerInvariant();
        u.Items(schedules, (i, item) =>
        {
            var s = item;
            int id = s.Num("id");
            bool active = s.IsOn("active");
            bool busy = _schedBusyId == id;
            var lastRef = s.Txt("last_ref");
            var reqUser = s.Txt("requester");
            var sub = Fmt.Join(
                FmtEveryWords(s.Txt("every"), s.Num("hour")),
                "Next run: " + (active ? FmtWfTime(s.Txt("next_at")) : "Paused"),
                lastRef != "" ? $"Last: {lastRef}" : "",
                reqUser != "" && reqUser.ToLowerInvariant() != me ? $"By {reqUser}" : ""
            );

            i.Item(
                s.Txt("name", s.Txt("def_key")),
                sub,
                Icons.Rect("lucide:calendar-clock", 18, active ? Tokens.P.Accent : Tokens.P.Muted),
                null,
                U.Badge(active ? "Active" : "Paused", active ? "ok" : ""),
                U.Switch(active, on => { if (!busy) _ = ToggleSchedule(s, on); }),
                U.Small("Delete", () => Ask("Delete repeating request",
                    $"Delete repeating request \"{s.Txt("name", s.Txt("def_key"))}\"?",
                    "Delete", () => DeleteSchedule(s)), "lucide:trash-2", "danger")
            );
        });
    }

    async Task ToggleSchedule(JsonNode s, bool active)
    {
        int id = s.Num("id");
        _schedBusyId = id;
        Redraw();
        try
        {
            var body = new JsonObject
            {
                ["id"] = id,
                ["def_key"] = s.Txt("def_key"),
                ["data"] = s["data"]?.DeepClone() ?? new JsonObject(),
                ["every"] = s.Txt("every"),
                ["hour"] = s.Num("hour"),
                ["active"] = active,
            };
            var (res, err, _) = await Api.Call("PUT", "/api/wf/schedules", body);
            if (err != "") { Overlay.I.Toast(err, true); return; }
            Overlay.I.Toast(active ? $"Resumed — next run: {FmtWfTime(res.Txt("next_at"))}" : "Schedule paused");
            _ = Reload();
        }
        finally { _schedBusyId = null; Redraw(); }
    }

    async Task DeleteSchedule(JsonNode s)
    {
        int id = s.Num("id");
        _schedBusyId = id;
        Redraw();
        try
        {
            await Do($"/api/wf/schedules/{id}", null, "Repeating request deleted", "DELETE");
        }
        finally { _schedBusyId = null; Redraw(); }
    }

    void ViewReports(U u, JsonNode? stats, List<JsonNode> statsItems)
    {
        if (statsItems.Count == 0)
        {
            u.Panel("", "", p => p.Empty("No report data yet", "Volume and turnaround figures will appear here once requests are submitted.", "lucide:clipboard-list"));
            return;
        }

        u.Panel("Volume & turnaround by workflow", $"Last {(stats.Num("days") > 0 ? stats.Num("days") : 90)} days", p =>
        {
            p.Table("wf-reports", statsItems, new[]
            {
                new Col("Workflow", r => r.Txt("name", r.Txt("key")), Flex: 2, Weight: 600),
                new Col("Total", r => r.Num("total"), W: 70, Right: true),
                new Col("Open", r => r.Num("open"), W: 70, Right: true),
                new Col("Approved", r => r.Num("approved"), W: 84, Right: true),
                new Col("Rejected", r => r.Num("rejected"), W: 84, Right: true),
                new Col("Median hours", r => r["median_hours"] != null ? $"{r.Txt("median_hours")} h" : "—", W: 105, Right: true),
                new Col("Overdue", r => r.Num("overdue") > 0 ? (object)U.Badge(r.Num("overdue").ToString(), "crit") : "0", W: 80, Right: true),
                new Col("Amount", r => r.Dbl("amount") != 0 ? Fmt.N(r.Dbl("amount"), r.Dbl("amount") % 1 == 0 ? 0 : 2) : "—", W: 110, Right: true),
            });
        });

        if (stats?["money_by_month"] is JsonObject byMonth && byMonth.Count > 0)
        {
            var bars = byMonth
                .OrderBy(kv => kv.Key, StringComparer.Ordinal)
                .Select(kv =>
                {
                    var obj = kv.Value as JsonObject ?? new JsonObject();
                    double total = obj.Sum(x => x.Value is JsonValue jv && jv.TryGetValue<double>(out var dv) ? dv : (x.Value is JsonValue lv && lv.TryGetValue<long>(out var iv) ? iv : 0));
                    return (label: kv.Key, value: total, right: Fmt.N(total, total % 1 == 0 ? 0 : 2));
                })
                .ToList();
            u.Panel("Approved amount by month", $"{bars.Count} month(s)", p => p.Bars(bars));
        }
    }
}

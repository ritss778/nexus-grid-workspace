// Workflow studio inside Automations (web: pages/flow-studio.tsx).
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Shell;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Pages;

public partial class AutomationsPage
{
    static readonly string[] Weekdays = { "Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday" };
    static readonly (string id, string label)[] EveryOpts =
    {
        ("hour", "Every hour"), ("day", "Every day"), ("workday", "Every working day"), ("week", "Every week"), ("month", "Every month")
    };
    static readonly (string id, string label, string desc, string icon, string tone)[] SeverityOpts =
    {
        ("critical", "Critical", "Outages and urgent issues", "danger", "crit"),
        ("warning", "Warning", "Problems to watch closely", "circle-alert", "warn"),
        ("info", "Info", "Good-to-know notices", "info", ""),
    };
    static readonly Dictionary<string, string> FlowIconMap = new()
    {
        ["bell"] = "bell", ["alert"] = "danger", ["danger"] = "danger", ["clock"] = "clock",
        ["report"] = "file-text", ["file"] = "file-text", ["file-text"] = "file-text", ["chart"] = "chart",
        ["calendar"] = "calendar", ["followup"] = "clock", ["webhook"] = "link", ["inbound"] = "inbox",
        ["inbox"] = "inbox", ["mail"] = "mail", ["send"] = "send", ["zap"] = "zap",
        ["settings"] = "settings", ["sparkles"] = "sparkles",
    };

    string _flowQ = "", _flowFilter = "all", _flowBusy = "", _flowTesting = "";

    static string ResolveFlowIcon(string name) => FlowIconMap.GetValueOrDefault(name, string.IsNullOrEmpty(name) ? "zap" : name);

    static JsonObject EmptyFlowConfig() => new()
    {
        ["schedule"] = new JsonObject { ["every"] = "week", ["time"] = "09:00", ["weekday"] = 4, ["day"] = 1 },
        ["title"] = "",
        ["text"] = "",
        ["severity"] = "critical",
        ["categories"] = new JsonArray(),
        ["wait"] = 5,
        ["report"] = "it",
        ["hours"] = 48,
        ["audience"] = new JsonObject
        {
            ["people"] = new JsonArray(),
            ["roles"] = new JsonArray(),
            ["divisions"] = new JsonArray(),
            ["departments"] = new JsonArray(),
        },
    };

    static JsonObject NormalizeFlowConfig(JsonNode? raw)
    {
        var c = EmptyFlowConfig();
        if (raw is not JsonObject o) return c;
        if (o["schedule"] is JsonObject s)
        {
            c["schedule"] = new JsonObject
            {
                ["every"] = s.Txt("every", "week"),
                ["time"] = s.Txt("time", "09:00"),
                ["weekday"] = s["weekday"] != null ? s.Num("weekday") : 4,
                ["day"] = s["day"] != null ? s.Num("day") : 1,
            };
        }
        c["title"] = o.Txt("title");
        c["text"] = o.Txt("text");
        c["severity"] = o.Txt("severity", "critical");
        c["categories"] = CloneStrArray(o.List("categories"));
        c["wait"] = o["wait"] != null ? o.Num("wait") : 5;
        c["report"] = o.Txt("report", "it");
        c["hours"] = o["hours"] != null ? o.Num("hours") : 48;
        if (o["audience"] is JsonObject a)
        {
            c["audience"] = new JsonObject
            {
                ["people"] = CloneStrArray(a.List("people")),
                ["roles"] = CloneStrArray(a.List("roles")),
                ["divisions"] = CloneStrArray(a.List("divisions")),
                ["departments"] = CloneStrArray(a.List("departments")),
            };
        }
        return c;
    }

    static JsonArray CloneStrArray(JsonArray src) => new(src.Select(x => (JsonNode)(x?.ToString() ?? "")).Where(x => x.ToString() != "").ToArray());
    static List<string> StrList(JsonNode? n, string key) => n.List(key).Select(x => x?.ToString() ?? "").Where(x => x != "").ToList();

    static long? ToMs(JsonNode? v)
    {
        if (v == null) return null;
        if (v is JsonValue jv)
        {
            if (jv.TryGetValue<double>(out var d) && double.IsFinite(d)) return (long)(d > 1e12 ? d : d * 1000);
            if (jv.TryGetValue<long>(out var l)) return l > 1_000_000_000_000L ? l : l * 1000;
            if (jv.TryGetValue<string>(out var s) && s != "")
            {
                if (double.TryParse(s, System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out var ds))
                    return (long)(ds > 1e12 ? ds : ds * 1000);
                if (DateTimeOffset.TryParse(s, out var dto)) return dto.ToUnixTimeMilliseconds();
            }
        }
        return null;
    }

    static string FormatFlowAgo(JsonNode? v)
    {
        var ms = ToMs(v);
        if (ms == null) return "—";
        var sec = Math.Max(0, (long)Math.Round((DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() - ms.Value) / 1000.0));
        if (sec < 60) return "just now";
        if (sec < 3600) { var m = (int)Math.Round(sec / 60.0); return $"{m} {(m == 1 ? "minute" : "minutes")} ago"; }
        if (sec < 86400) { var h = (int)Math.Round(sec / 3600.0); return $"{h} {(h == 1 ? "hour" : "hours")} ago"; }
        var d = (int)Math.Round(sec / 86400.0); return $"{d} {(d == 1 ? "day" : "days")} ago";
    }

    static string FormatFlowDateTime(JsonNode? v)
    {
        var ms = ToMs(v);
        if (ms == null) return "—";
        var dt = DateTimeOffset.FromUnixTimeMilliseconds(ms.Value).ToLocalTime();
        return dt.ToString(dt.Year == DateTime.Now.Year ? "MMM d, HH:mm" : "MMM d, yyyy, HH:mm", System.Globalization.CultureInfo.InvariantCulture);
    }

    static List<string> LookupNames(IEnumerable<string> keys, List<JsonNode> opts)
    {
        var map = opts.DistinctBy(o => o.Txt("key")).ToDictionary(o => o.Txt("key"), o => o.Txt("name"));
        return keys.Select(k => map.GetValueOrDefault(k, k)).ToList();
    }

    static string DescribeSchedule(JsonNode? s)
    {
        var time = s.Txt("time", "09:00");
        return s.Txt("every") switch
        {
            "hour" => "Every hour",
            "day" => $"Every day at {time}",
            "workday" => $"Every working day at {time}",
            "week" => $"Every {(s.Num("weekday") is >= 0 and < 7 ? Weekdays[s.Num("weekday")] : "Monday")} at {time}",
            "month" => $"On day {Math.Max(1, s.Num("day"))} of every month at {time}",
            _ => "On schedule",
        };
    }

    static string DescribeAudience(JsonNode? aud, JsonNode? options, int? peopleCount, Dictionary<string, string>? personLabels = null)
    {
        var parts = new List<string>();
        var divNames = LookupNames(StrList(aud, "divisions"), options.Rows("divisions"));
        var deptNames = LookupNames(StrList(aud, "departments"), options.Rows("departments"));
        var roleNames = LookupNames(StrList(aud, "roles"), options.Rows("roles"));
        var people = StrList(aud, "people").Select(k => personLabels != null && personLabels.TryGetValue(k, out var lbl) ? lbl : k).ToList();
        if (divNames.Count > 0 && deptNames.Count > 0) parts.Add($"{string.Join(", ", deptNames)} in {string.Join(", ", divNames)}");
        else if (divNames.Count > 0) parts.Add(string.Join(", ", divNames));
        else if (deptNames.Count > 0) parts.Add(string.Join(", ", deptNames));
        if (roleNames.Count > 0) parts.Add(string.Join(", ", roleNames));
        if (people.Count > 0) parts.Add(people.Count <= 2 ? string.Join(", ", people) : $"{people.Count} people");
        if (parts.Count == 0) return "";
        var b = string.Join(", ", parts);
        return peopleCount.HasValue ? $"{b} ({peopleCount.Value} {(peopleCount.Value == 1 ? "person" : "people")})" : b;
    }

    static string DescribeFlow(string tplKey, JsonNode cfg, JsonNode? options, int? peopleCount = null, Dictionary<string, string>? personLabels = null)
    {
        var who = DescribeAudience(cfg["audience"], options, peopleCount, personLabels);
        var whoText = who == "" ? "nobody yet" : who;
        if (tplKey == "reminder")
        {
            var title = cfg.Txt("title").Trim();
            return $"{DescribeSchedule(cfg["schedule"])}, send {(title != "" ? $"“{title}”" : "a reminder")} to {whoText}";
        }
        if (tplKey == "alert")
        {
            var sev = cfg.Txt("severity", "critical");
            var cats = StrList(cfg, "categories");
            var catText = cats.Count > 0 ? $" ({string.Join(", ", LookupNames(cats, options.Rows("categories")))})" : "";
            int wait = cfg.Num("wait");
            return wait <= 0
                ? $"When a {sev} alert{catText} appears, tell {whoText}"
                : $"When a {sev} alert{catText} stays open for {wait} {(wait == 1 ? "minute" : "minutes")}, tell {whoText}";
        }
        if (tplKey == "report")
        {
            var repKey = cfg.Txt("report", "it");
            var rep = (options.Rows("reports").FirstOrDefault(r => r.Txt("key") == repKey)?.Txt("name") ?? repKey).Split(':')[0];
            return $"{DescribeSchedule(cfg["schedule"])}, send “{rep}” to {whoText}";
        }
        if (tplKey == "followup")
        {
            int hrs = Math.Max(1, cfg.Num("hours"));
            var extra = who != "" ? $" and {who}" : "";
            return $"Requests waiting longer than {hrs} {(hrs == 1 ? "hour" : "hours")}: remind the person who decides{extra}";
        }
        return $"When another system sends a message, deliver it to {whoText}";
    }

    static bool HasAudience(JsonNode? aud) =>
        StrList(aud, "people").Count > 0 || StrList(aud, "roles").Count > 0 ||
        StrList(aud, "divisions").Count > 0 || StrList(aud, "departments").Count > 0;

    static (string text, string tone) FormatLastRun(JsonNode? last)
    {
        if (last == null) return ("Not run yet", "");
        var when = FormatFlowAgo(last["at"]);
        if (!last.IsOn("ok")) return ($"failed, {when}", "crit");
        int sent = last.Num("sent");
        return ($"sent to {sent} {(sent == 1 ? "person" : "people")}, {when}", "ok");
    }

    static string ValidateFlow(JsonNode tpl, string name, JsonObject cfg)
    {
        var fields = tpl.List("fields").Select(x => x?.ToString() ?? "").ToHashSet();
        if (name.Trim() == "") return "Give this workflow a name.";
        var sched = cfg["schedule"] as JsonObject;
        if (fields.Contains("schedule") && sched != null)
        {
            if (sched.Txt("every") != "hour" && !Regex.IsMatch(sched.Txt("time"), @"^\d{2}:\d{2}$")) return "Choose a time (HH:MM).";
            if (sched.Txt("every") == "month" && (sched.Num("day") < 1 || sched.Num("day") > 28)) return "Pick a day between 1 and 28.";
        }
        if (fields.Contains("wait") && (cfg.Num("wait") < 0 || cfg.Num("wait") > 240)) return "Enter minutes from 0 to 240.";
        if (fields.Contains("title") && cfg.Txt("title").Trim() == "") return "Add a short title.";
        if (fields.Contains("text") && cfg.Txt("text").Length > 1000) return "Keep the message under 1000 characters.";
        if (fields.Contains("report") && cfg.Txt("report") == "") return "Pick a report.";
        if (fields.Contains("hours") && (cfg.Num("hours") < 1 || cfg.Num("hours") > 720)) return "Enter hours from 1 to 720.";
        if (fields.Contains("audience") && tpl.Txt("key") != "followup" && !HasAudience(cfg["audience"]))
            return "Choose at least one person, role, division, or department.";
        return "";
    }

    void ViewFlows(U u)
    {
        var d = D.GetValueOrDefault("flows");
        if (d == null)
        {
            var ev = K.V(0);
            new U(ev, this).Empty("Could not load workflows.", "", "lucide:alert-circle", U.Small("Retry", () => _ = Reload(), "lucide:refresh-cw"));
            u.Add(K.Panel(Parts.GlassBox(12), ev));
            return;
        }
        var engine = d["engine"];
        var templates = d.Rows("templates");
        var flows = d.Rows("items");
        var options = d["options"];
        var tplMap = templates.DistinctBy(t => t.Txt("key")).ToDictionary(t => t.Txt("key"), t => t);

        if (engine != null && !engine.IsOn("ok"))
            u.Note("The workflow engine is not answering. Existing workflows are paused until it is back." + (engine.Txt("error") is { Length: > 0 } e ? $" — {e}" : ""), "warn");

        u.Panel("Start from a template", "", p =>
            p.Grid(220, templates.Select(t => p.Card(c =>
            {
                c.Add(Icons.Rect(ResolveFlowIcon(t.Txt("icon")), 20, P.Accent));
                c.Text(t.Txt("name"), 14, 650);
                c.Faint(t.Txt("text"));
            }, () => OpenFlowBuilder(t, null, options)))));

        int onCount = flows.Count(f => f.IsOn("active"));
        int offCount = flows.Count - onCount;
        var q = _flowQ.Trim().ToLowerInvariant();
        var filtered = flows.Where(f =>
        {
            if (_flowFilter == "on" && !f.IsOn("active")) return false;
            if (_flowFilter == "off" && f.IsOn("active")) return false;
            if (q != "" && !f.Txt("name").ToLowerInvariant().Contains(q) && !f.Txt("template").ToLowerInvariant().Contains(q)) return false;
            return true;
        }).ToList();

        u.Panel("Your workflows", $"{flows.Count}", p =>
        {
            if (flows.Count > 6)
            {
                var fSearch = p.Search("flow-q", "Search workflows…", _flowQ, s => { _flowQ = s; Redraw(); }, 220);
                fSearch.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
                var fView = Parts.Seg(new (string, string, string?)[]
                {
                    ("cards", "Cards", "lucide:layout-grid"),
                    ("list", "List", "lucide:list"),
                }, U.Mode("flow-studio", "cards"), m => { Local.Set("view-flow-studio", m); Redraw(); });
                p.Bar(
                    fSearch,
                    U.Chips(_flowFilter, v => { _flowFilter = v; Redraw(); }, new[]
                    {
                        ("all", $"All ({flows.Count})"), ("on", $"On ({onCount})"), ("off", $"Off ({offCount})")
                    }),
                    fView);
            }
            if (flows.Count == 0) { p.Empty("Nothing yet. Pick a template above.", "", "lucide:inbox"); return; }
            if (filtered.Count == 0)
            {
                p.Empty("No workflows match your filter.", "", "lucide:search",
                    U.Small("Clear filter", () => { _flowQ = ""; _flowFilter = "all"; Redraw(); }));
                return;
            }
            bool listMode = U.Mode("flow-studio", "cards") == "list";
            Control RenderFlow(JsonNode flow)
            {
                var id = flow.Txt("id"); var tplKey = flow.Txt("template");
                tplMap.TryGetValue(tplKey, out var tpl);
                bool active = flow.IsOn("active"), busy = _flowBusy == id, testing = _flowTesting == id;
                int? people = flow["people"] == null ? null : flow.Num("people");
                var sentence = DescribeFlow(tplKey, NormalizeFlowConfig(flow["config"]), options, people);
                var (lastText, lastTone) = FormatLastRun(flow["last"]);
                return p.Card(c =>
                {
                    var head = K.H(10);
                    head.AddChild(Icons.Rect(ResolveFlowIcon(tpl?.Txt("icon") ?? tplKey), 20, active ? P.Ok : P.Muted));
                    var mid = K.V(3); mid.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
                    var titleRow = K.H(8);
                    titleRow.AddChild(K.Text(flow.Txt("name"), 14.5f, P.Text, 650).Ellipsis());
                    titleRow.AddChild(U.Badge(active ? "On" : "Off", active ? "ok" : ""));
                    mid.AddChild(titleRow);
                    mid.AddChild(U.Wrap(sentence, 13, P.Text2));
                    var meta = K.H(8);
                    meta.AddChild(K.Text(lastText, 12, U.Tone(lastTone) ?? P.Muted));
                    if (flow["last"]?.IsOn("test") == true) meta.AddChild(U.Badge("Test", "info"));
                    mid.AddChild(meta);
                    head.AddChild(mid);
                    head.AddChild(U.Switch(active, next => { if (!busy) _ = ToggleFlow(flow, next); }));
                    c.Add(head);
                    c.Row(
                        U.Small("Edit", () => { if (tpl != null) OpenFlowBuilder(tpl, flow, options); }, "lucide:pencil"),
                        U.Small(testing ? "Testing…" : "Test", () => { if (!testing) _ = TestFlow(flow); }, "lucide:play"),
                        flow.Txt("url") is { Length: > 0 } url ? U.Small("Copy address", () => Copy(url, "Web address copied."), "lucide:copy") : null,
                        U.Small("History", () => OpenFlowHistory(flow), "lucide:history"),
                        U.Small("Remove", () => Ask($"Remove “{flow.Txt("name")}”?", "It is switched off and disappears from this list.", "Remove", () => Do($"/api/flows/{Uri.EscapeDataString(id)}", null, $"{flow.Txt("name")} removed.", "DELETE")), "lucide:trash", "danger"));
                }, null, active ? "ok" : "");
            }
            if (listMode) { foreach (var f in filtered) p.Add(RenderFlow(f)); }
            else p.Grid(340, filtered.Select(RenderFlow));
        });

        if (d.Txt("editor") is { Length: > 0 } editor)
            u.Row(U.Small("Open the n8n editor", () => Native.Launch.External(editor), "lucide:external-link"),
                U.M("For experts. Changes made there are kept until you save the workflow here.", 12.5f));
    }

    async Task ToggleFlow(JsonNode flow, bool nextOn)
    {
        var id = flow.Txt("id");
        _flowBusy = id; Redraw();
        var (updated, err, _) = await Api.Call("POST", $"/api/flows/{Uri.EscapeDataString(id)}/switch", new JsonObject { ["on"] = nextOn });
        _flowBusy = "";
        if (err != "") { Overlay.I.Toast(err, true); Redraw(); return; }
        Overlay.I.Toast(nextOn ? $"{flow.Txt("name")} switched on." : $"{flow.Txt("name")} switched off.");
        _ = Reload();
    }

    async Task TestFlow(JsonNode flow)
    {
        var id = flow.Txt("id");
        _flowTesting = id; Redraw();
        var (res, err, _) = await Api.Call("POST", $"/api/flows/{Uri.EscapeDataString(id)}/test", new JsonObject());
        _flowTesting = "";
        if (err != "") { Overlay.I.Toast(err, true); Redraw(); return; }
        Overlay.I.Toast(res.Txt("message") is { Length: > 0 } m ? m : res.IsOn("ok") ? $"Test sent ({res.Num("sent")})." : "Test failed.", !res.IsOn("ok"));
        _ = Reload();
    }

    void OpenFlowBuilder(JsonNode tpl, JsonNode? editing, JsonNode? options)
    {
        var tplKey = tpl.Txt("key");
        var fields = tpl.List("fields").Select(x => x?.ToString() ?? "").ToHashSet();
        var cfg = NormalizeFlowConfig(editing?["config"]);
        var sched = cfg["schedule"] as JsonObject ?? new JsonObject();
        var aud = cfg["audience"] as JsonObject ?? new JsonObject();
        var state = new JsonObject
        {
            ["name"] = editing?.Txt("name") ?? "",
            ["every"] = sched.Txt("every", "week"),
            ["weekday"] = sched.Num("weekday").ToString(),
            ["day"] = Math.Max(1, sched.Num("day")),
            ["time"] = sched.Txt("time", "09:00"),
            ["severity"] = cfg.Txt("severity", "critical"),
            ["categories"] = CloneStrArray(cfg.List("categories")),
            ["wait"] = cfg.Num("wait"),
            ["title"] = cfg.Txt("title"),
            ["text"] = cfg.Txt("text"),
            ["report"] = cfg.Txt("report", "it"),
            ["hours"] = Math.Max(1, cfg.Num("hours")),
            ["people"] = CloneStrArray(aud.List("people")),
            ["roles"] = CloneStrArray(aud.List("roles")),
            ["divisions"] = CloneStrArray(aud.List("divisions")),
            ["departments"] = CloneStrArray(aud.List("departments")),
        };
        string err = ""; bool busy = false; JsonNode? savedInbound = null;
        Action redraw = () => { };

        JsonObject BuildCfg() => new()
        {
            ["schedule"] = new JsonObject
            {
                ["every"] = state.Txt("every", "week"),
                ["time"] = state.Txt("time", "09:00"),
                ["weekday"] = int.TryParse(state.Txt("weekday"), out var wd) ? wd : 4,
                ["day"] = Math.Clamp(state.Num("day"), 1, 28),
            },
            ["title"] = state.Txt("title"),
            ["text"] = state.Txt("text"),
            ["severity"] = state.Txt("severity", "critical"),
            ["categories"] = CloneStrArray(state.List("categories")),
            ["wait"] = (int)Math.Round(state.Dbl("wait")),
            ["report"] = state.Txt("report", "it"),
            ["hours"] = (int)Math.Round(state.Dbl("hours")),
            ["audience"] = new JsonObject
            {
                ["people"] = CloneStrArray(state.List("people")),
                ["roles"] = CloneStrArray(state.List("roles")),
                ["divisions"] = CloneStrArray(state.List("divisions")),
                ["departments"] = CloneStrArray(state.List("departments")),
            },
        };

        async Task Submit(bool switchOn)
        {
            if (busy) return;
            var bCfg = BuildCfg();
            var name = state.Txt("name").Trim();
            err = ValidateFlow(tpl, name, bCfg);
            if (err != "") { redraw(); return; }
            busy = true; err = ""; redraw();
            var payload = new JsonObject { ["template"] = tplKey, ["name"] = name, ["config"] = bCfg };
            JsonNode? saved; string callErr; int status;
            if (editing != null)
            {
                (saved, callErr, status) = await Api.Call("PUT", $"/api/flows/{Uri.EscapeDataString(editing.Txt("id"))}", payload);
                if (status == 409)
                {
                    busy = false; redraw();
                    Ask("Changed in n8n", "Replace the changes made in n8n?", "Replace", async () =>
                    {
                        payload["overwrite"] = true;
                        var (s2, e2, _) = await Api.Call("PUT", $"/api/flows/{Uri.EscapeDataString(editing.Txt("id"))}", payload);
                        if (e2 != "") { err = e2; redraw(); return; }
                        await FinishSave(s2, switchOn);
                    });
                    return;
                }
            }
            else
            {
                (saved, callErr, _) = await Api.Call("POST", "/api/flows", payload);
            }
            busy = false;
            if (callErr != "") { err = callErr; redraw(); return; }
            await FinishSave(saved, switchOn);
        }

        async Task FinishSave(JsonNode? saved, bool switchOn)
        {
            string note = switchOn ? "Workflow saved and switched on." : "Workflow saved.";
            if (switchOn && saved != null && !saved.IsOn("active"))
            {
                var (sw, swErr, _) = await Api.Call("POST", $"/api/flows/{Uri.EscapeDataString(saved.Txt("id"))}/switch", new JsonObject { ["on"] = true });
                if (swErr != "") note = $"Saved, but not switched on: {swErr}";
                else saved = sw;
            }
            Overlay.I.Toast(note);
            _ = Reload();
            if (tplKey == "inbound" && saved != null) { savedInbound = saved; redraw(); }
            else CloseDrawer();
        }

        List<(string id, string label)> Opts(string key) => options.Rows(key).Select(o => (o.Txt("key"), o.Txt("name"))).ToList();

        var formFields = new List<FormField>
        {
            F.Text("name", "Name", state.Txt("name"), "e.g. Friday timesheet reminder").Req()
        };
        if (fields.Contains("schedule"))
        {
            formFields.Add(F.Select("every", "How often", EveryOpts, state.Txt("every")));
            formFields.Add(F.Select("weekday", "Day of the week", Weekdays.Select((d, i) => (i.ToString(), d)), state.Txt("weekday")).When(v => v.Txt("every") == "week"));
            formFields.Add(F.Num("day", "Day of the month", state.Dbl("day")).Limits(1, 28).When(v => v.Txt("every") == "month"));
            formFields.Add(F.Time("time", "Time", state.Txt("time")).When(v => v.Txt("every") != "hour"));
        }
        if (fields.Contains("severity"))
            formFields.Add(F.Select("severity", "Severity", SeverityOpts.Select(s => (s.id, $"{s.label} — {s.desc}")), state.Txt("severity")));
        if (fields.Contains("categories"))
            formFields.Add(F.Many("categories", "Alert kinds (none = all kinds)", Opts("categories"), StrList(state, "categories")));
        if (fields.Contains("wait"))
            formFields.Add(F.Num("wait", "Wait before telling (minutes)", state.Dbl("wait")).Limits(0, 240).Note("0 sends right away. Maximum 240 minutes."));
        if (fields.Contains("title"))
            formFields.Add(F.Text("title", "Title", state.Txt("title"), "e.g. Hand in timesheets").Req());
        if (fields.Contains("text"))
            formFields.Add(F.Area("text", "Message", state.Txt("text"), "Short message to send").Note("Keep under 1000 characters."));
        if (fields.Contains("report"))
            formFields.Add(F.Select("report", "Report", Opts("reports"), state.Txt("report")));
        if (fields.Contains("hours"))
            formFields.Add(F.Num("hours", "Waiting longer than (hours)", state.Dbl("hours")).Limits(1, 720).Note("Between 1 and 720 hours (30 days)."));
        if (fields.Contains("audience"))
        {
            if (tplKey == "followup") formFields.Add(F.Info("The person who has to decide always gets it. Add others only if they should be reminded about their own requests too."));
            formFields.Add(F.People("people", "People", "Type a name to add…"));
            var roles = Opts("roles"); if (roles.Count > 0) formFields.Add(F.Many("roles", "Roles", roles, StrList(state, "roles")));
            var divs = Opts("divisions"); if (divs.Count > 0) formFields.Add(F.Many("divisions", "Divisions", divs, StrList(state, "divisions")));
            var depts = Opts("departments"); if (depts.Count > 0) formFields.Add(F.Many("departments", "Departments", depts, StrList(state, "departments")));
            formFields.Add(F.Info("Divisions and departments together mean “this department in these divisions”."));
            if (tplKey is "report" or "alert") formFields.Add(F.Info("Everyone gets only what they may see."));
        }

        redraw = Drawer(editing != null ? $"Edit {editing.Txt("name")}" : tpl.Txt("name"), tpl.Txt("text"), d =>
        {
            if (savedInbound != null)
            {
                d.Panel("Web address", "", p =>
                {
                    p.Faint("Send a message here from another system. Anyone on the office network who knows the address can use it.");
                    var url = savedInbound.Txt("url");
                    p.Mono(url == "" ? "—" : url);
                    p.Row(U.Btn("Copy", () => { if (url != "") Copy(url); }, "lucide:copy", "", url != ""));
                    p.Faint("Example request (POST, JSON):");
                    p.Mono("{ \"title\": \"Server backup finished\", \"text\": \"All files copied.\" }");
                });
                return;
            }
            var preview = DescribeFlow(tplKey, BuildCfg(), options, editing?["people"] == null ? null : editing.Num("people"));
            d.Note("What this workflow will do: " + preview, "info");
            if (err != "") d.Note(err, "crit");
            foreach (var f in formFields)
                if (f.If == null || f.If(state))
                    d.Add(Form.Make(f, state, () => Callable.From(redraw).CallDeferred()));
        }, 620,
            U.Btn("Cancel", () => CloseDrawer()),
            U.Btn(busy ? "Saving…" : "Save", () => { if (savedInbound != null) CloseDrawer(); else _ = Submit(false); }, "", "", !busy),
            U.Primary(busy ? "Saving…" : "Save and switch on", () => { if (savedInbound != null) CloseDrawer(); else _ = Submit(true); }, "lucide:check", !busy));
    }

    async void OpenFlowHistory(JsonNode flow)
    {
        JsonNode? data = null; string err = "";
        Action redraw = () => { };
        redraw = Drawer("History", flow.Txt("name"), d =>
        {
            if (err != "") { d.Note(err, "crit"); return; }
            if (data == null) { d.Faint("Loading…"); return; }
            var items = data.Rows("items");
            if (items.Count == 0) d.Empty("No runs yet.", "", "lucide:clock");
            else d.Items(items, (i, r) =>
            {
                bool ok = r.IsOn("ok"); int sent = r.Num("sent");
                i.Item(ok ? $"Sent to {sent} {(sent == 1 ? "person" : "people")}" : "Failed",
                    r.Txt("detail"), null, null,
                    r.IsOn("test") ? U.Badge("Test", "info") : null,
                    U.Badge(FormatFlowDateTime(r["at"]), ok ? "ok" : "crit"));
            });
            var eng = data.Rows("engine");
            d.Panel($"Engine log ({eng.Count})", "", p =>
                p.Items(eng, (i, e) =>
                {
                    var st = e.Txt("status");
                    i.Item(e.Txt("id"), FormatFlowDateTime(e["at"]), null, null,
                        U.Badge(st == "" ? "—" : st, st == "success" ? "ok" : st == "error" ? "crit" : ""));
                }, "No engine entries."));
        }, 560);

        var (res, e, _) = await Api.Call("GET", $"/api/flows/{Uri.EscapeDataString(flow.Txt("id"))}/runs");
        data = res; err = e;
        redraw();
    }
}

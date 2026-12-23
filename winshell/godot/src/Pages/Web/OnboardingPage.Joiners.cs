// New joiners checklist tab inside Onboarding (web: pages/joiners.tsx).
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

public partial class OnboardingPage
{
    static readonly string[] JoinerGroups = { "Account", "Equipment", "People" };
    static readonly int[] JoinerDayOpts = { 30, 60, 180 };
    static readonly Dictionary<string, (string label, string icon, string tone)> StepStateMeta = new()
    {
        ["done"] = ("done", "circle-check", "ok"),
        ["waiting"] = ("waiting for approval", "clock", "warn"),
        ["todo"] = ("to do", "circle-alert", "info"),
        ["unknown"] = ("not known", "help", ""),
    };

    int _jDays = 60;
    string _jFilter = "open", _jQ = "", _jErr = "";
    bool _jDoneOpen;
    List<JsonNode> _jProfiles = new();
    bool _jProfilesLoaded;
    readonly HashSet<string> _jTickBusy = new();

    async Task LoadJoiners()
    {
        var (res, err, st) = await Api.Call("GET", $"/api/joiners?days={_jDays}");
        if (st == 403)
        {
            _joinersDenied = true;
            _tab = "accounts";
            return;
        }
        if (err != "") { _jErr = err; return; }
        _jErr = "";
        D["joiners"] = res;
        if (res.IsOn("it") && !_jProfilesLoaded)
        {
            _jProfilesLoaded = true;
            var (pr, pErr, _) = await Api.Call("GET", "/api/launcher/profiles");
            if (pErr == "" && pr != null) _jProfiles = pr.Rows("items");
        }
    }

    static string StartedLabel(string? since)
    {
        if (string.IsNullOrEmpty(since)) return "—";
        if (!DateTimeOffset.TryParse(since, out var dt)) return since;
        int days = Math.Max(0, (int)Math.Floor((DateTimeOffset.UtcNow - dt).TotalDays));
        return days == 0 ? "started today" : days == 1 ? "started 1 day ago" : $"started {days} days ago";
    }

    static JsonNode? NextOpenStep(JsonNode j)
    {
        var steps = j.Rows("steps");
        return steps.FirstOrDefault(s => s.Txt("state") == "todo")
            ?? steps.FirstOrDefault(s => s.Txt("state") == "waiting")
            ?? steps.FirstOrDefault(s => s.Txt("state") == "unknown");
    }

    static string[] SplitHowTo(string how) =>
        how.Replace(", then ", ", ").Split(',').Select(p => p.Trim()).Where(p => p != "").ToArray();

    static string? MatchItemKey(JsonNode step)
    {
        var act = step["action"];
        if (act != null && act.Txt("do") == "request")
        {
            var it = act.Txt("item");
            if (it is "laptop" or "sim" or "phone") return it;
        }
        var k = step.Txt("key").ToLowerInvariant();
        if (k.Contains("laptop")) return "laptop";
        if (k.Contains("sim")) return "sim";
        if (k.Contains("phone")) return "phone";
        return null;
    }

    void ViewJoiners(U u)
    {
        if (_jErr != "" && D.GetValueOrDefault("joiners") == null)
        {
            u.Empty(_jErr, "", "lucide:alert-circle", U.Small("Retry", () => _ = Reload(), "lucide:refresh-cw"));
            return;
        }
        var data = D.GetValueOrDefault("joiners");
        if (data == null) { u.Faint("Loading…"); return; }

        var all = data.Rows("items");
        int openCount = all.Count(j => !j.IsOn("complete"));
        int finCount = all.Count(j => j.IsOn("complete"));
        var itemsToAsk = data.Rows("items_to_ask");

        var term = _jQ.Trim().ToLowerInvariant();
        var filtered = all.Where(j =>
        {
            if (_jFilter == "open" && j.IsOn("complete")) return false;
            if (_jFilter == "finished" && !j.IsOn("complete")) return false;
            if (term == "") return true;
            var hay = $"{j.Txt("name")} {j.Txt("username")} {j.Txt("title")} {j.Txt("division")} {j.Txt("department")} {j.Txt("manager")}".ToLowerInvariant();
            return hay.Contains(term);
        }).ToList();

        var openList = filtered.Where(j => !j.IsOn("complete")).ToList();
        var doneList = filtered.Where(j => j.IsOn("complete")).ToList();

        u.Bar(
            U.T($"{openCount} {(openCount == 1 ? "person is" : "people are")} settling in · {finCount} finished in the last {_jDays} days", 14, 650),
            data.IsOn("can_create") ? U.Primary("Add a new colleague", () => { _tab = "accounts"; Redraw(); }, "user-plus") : null);

        u.Row(
            U.Chips(_jFilter, f => { _jFilter = f; Redraw(); }, new[]
            {
                ("open", $"Open ({openCount})"),
                ("finished", $"Finished ({finCount})"),
                ("all", $"All ({all.Count})"),
            }),
            U.Chips(_jDays.ToString(), d => { _jDays = int.Parse(d); _ = Reload(); },
                JoinerDayOpts.Select(d => (d.ToString(), $"{d} d"))));

        if (all.Count > 6)
        {
            var jsb = u.Search("joiners-q", "Search new joiners…", _jQ, s => { _jQ = s; Redraw(); }, 220);
            jsb.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
            u.Add(jsb);
        }

        if (filtered.Count == 0)
        {
            u.Panel("", "", p => p.Empty("Nobody new in this period.", "", "users"));
            return;
        }

        Control CardOf(JsonNode j)
        {
            int done = j.Num("done"), total = j.Num("total");
            double pct = total > 0 ? Math.Min(100, Math.Max(0, (double)done / total * 100)) : 0;
            bool complete = j.IsOn("complete");
            var next = complete ? null : NextOpenStep(j);
            var sub = Fmt.Join(j.Txt("title"), j.Txt("division"));
            return u.Card(c =>
            {
                var head = K.H(10);
                head.AddChild(U.Face(j.Txt("name", j.Txt("username")), j.Txt("username"), 42));
                var idCol = K.V(2); idCol.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
                idCol.AddChild(K.Text(j.Txt("name", "—"), 14.5f, P.Text, 650).Ellipsis());
                idCol.AddChild(K.Text(sub != "" ? sub : "—", 12, P.Text2).Ellipsis());
                idCol.AddChild(K.Text(StartedLabel(j.Txt("since")), 11.5f, P.Muted));
                head.AddChild(idCol);
                c.Add(head);
                c.Progress($"{done} of {total}", pct, "", complete ? "ok" : "accent");
                if (complete)
                    c.Row(U.Badge("All steps done", "ok"));
                else if (next != null)
                {
                    var st = next.Txt("state");
                    var meta = StepStateMeta.GetValueOrDefault(st, StepStateMeta["unknown"]);
                    c.Bar(U.T($"{(st == "waiting" ? "Waiting" : "Next step")}: {next.Txt("label", "—")}", 12.5f, 600),
                        U.Badge(meta.label, meta.tone));
                }
            }, () => OpenJoinerDrawer(j.Txt("username"), j, itemsToAsk), complete ? "ok" : "");
        }

        if (openList.Count > 0) u.Grid(280, openList.Select(CardOf));
        if (doneList.Count > 0 && _jFilter == "finished") u.Grid(280, doneList.Select(CardOf));
        if (doneList.Count > 0 && _jFilter != "finished")
        {
            u.Row(U.Small($"{(_jDoneOpen ? "Hide" : "Show")} finished ({doneList.Count})", () => { _jDoneOpen = !_jDoneOpen; Redraw(); },
                _jDoneOpen ? "lucide:chevron-down" : "lucide:chevron-right"));
            if (_jDoneOpen) u.Grid(280, doneList.Select(CardOf));
        }
    }

    async void OpenJoinerDrawer(string username, JsonNode? seed, List<JsonNode> itemsToAsk)
    {
        JsonNode? joiner = seed;
        Action redraw = () => { };

        async Task Tick(JsonNode step, bool nextDone)
        {
            if (joiner == null) return;
            var key = step.Txt("key");
            var busyKey = $"{username}:{key}";
            if (!_jTickBusy.Add(busyKey)) return;
            redraw();
            var (updated, err, _) = await Api.Call("POST", $"/api/joiners/{Uri.EscapeDataString(username)}/tick",
                new JsonObject { ["key"] = key, ["done"] = nextDone });
            _jTickBusy.Remove(busyKey);
            if (err != "") Overlay.I.Toast(err, true);
            else if (updated != null)
            {
                joiner = updated;
                _ = Reload();
            }
            redraw();
        }

        redraw = Drawer(joiner?.Txt("name") ?? "Loading…",
            joiner != null ? (Fmt.Join(joiner.Txt("title"), joiner.Txt("division")) is { Length: > 0 } s ? s : joiner.Txt("username")) : "",
            u =>
            {
                if (joiner == null) { u.Faint("Loading…"); return; }
                int done = joiner.Num("done"), total = joiner.Num("total");
                double pct = total > 0 ? Math.Min(100, (double)done / total * 100) : 0;
                u.Kv(
                    ("Username", joiner.Txt("username", "—")),
                    ("Department", joiner.Txt("department", "—")),
                    ("Manager", joiner.Txt("manager", "—")),
                    ("Started", StartedLabel(joiner.Txt("since"))));
                u.Progress($"{done} of {total}", pct, "", joiner.IsOn("complete") ? "ok" : "accent");

                var allSteps = joiner.Rows("steps");
                foreach (var group in JoinerGroups)
                {
                    var steps = allSteps.Where(s => s.Txt("group") == group).ToList();
                    if (steps.Count == 0) continue;
                    u.Add(RequestsPage.SectionHeading(group));
                    u.Panel("", "", p =>
                    {
                        foreach (var step in steps)
                        {
                            var st = step.Txt("state");
                            var meta = StepStateMeta.GetValueOrDefault(st, StepStateMeta["unknown"]);
                            var act = step["action"];
                            var busy = _jTickBusy.Contains($"{username}:{step.Txt("key")}");
                            Control? right = U.Badge(meta.label, meta.tone);
                            Control? actionBtn = null;
                            if (act != null)
                            {
                                var doKind = act.Txt("do");
                                var toPath = act.Txt("to");
                                if (doKind == "tick")
                                {
                                    actionBtn = U.Switch(st == "done", next => { if (!busy) _ = Tick(step, next); });
                                }
                                else if (toPath != "")
                                {
                                    actionBtn = U.Small(act.Txt("label"), () => { CloseDrawer(); Go?.Invoke(toPath); }, "lucide:arrow-right");
                                }
                                else if (doKind == "request")
                                {
                                    var it = act.Txt("item");
                                    var pre = it is "laptop" or "sim" or "phone" ? it : null;
                                    actionBtn = U.Small(act.Txt("label", "Ask for equipment"), () => OpenAskEquipment(joiner, pre, itemsToAsk), "", "primary");
                                }
                                else if (doKind == "code")
                                {
                                    actionBtn = U.Small(act.Txt("label", "Make the code"), () => OpenPhoneCode(joiner), "lucide:qr-code", "primary");
                                }
                            }
                            p.Item(step.Txt("label", "—"), step.Txt("detail"),
                                Icons.Rect(meta.icon, 16, U.Tone(meta.tone) ?? P.Muted), null,
                                right, actionBtn);
                        }
                    });
                }
            }, 620, U.Btn("Close", () => CloseDrawer()));

        var (fresh, err, _) = await Api.Call("GET", $"/api/joiners/{Uri.EscapeDataString(username)}");
        if (err != "") Overlay.I.Toast(err, true);
        else if (fresh != null) { joiner = fresh; redraw(); }
    }

    void OpenAskEquipment(JsonNode joiner, string? preselect, List<JsonNode> itemsToAsk)
    {
        var opts = itemsToAsk.Count > 0
            ? itemsToAsk.Select(x => (id: x.Txt("key"), label: x.Txt("name"))).ToList()
            : new List<(string id, string label)> { ("laptop", "Laptop"), ("sim", "SIM card"), ("phone", "Phone") };

        var blocked = new Dictionary<string, string>();
        foreach (var step in joiner.Rows("steps"))
        {
            var k = MatchItemKey(step);
            if (k == null) continue;
            var st = step.Txt("state");
            if (st == "done") blocked[k] = "Already done";
            else if (st == "waiting") blocked[k] = "Waiting for approval";
        }

        var available = opts.Where(o => !blocked.ContainsKey(o.id)).ToList();
        var pre = preselect != null && !blocked.ContainsKey(preselect) ? new[] { preselect } : Array.Empty<string>();
        var blockedNote = blocked.Count > 0 ? string.Join(" · ", blocked.Select(kv => $"{kv.Key}: {kv.Value}")) : "";

        Form.Open("Ask for equipment", new[]
        {
            F.Info($"For {joiner.Txt("name", joiner.Txt("username"))}" + (blockedNote != "" ? $" ({blockedNote})" : "")),
            F.Many("items", "Equipment items", available, pre).Req(),
            F.Date("needed_by", "Needed by", ""),
            F.Area("note", "Note", "", "Any extra detail for the manager or IT"),
            F.Info("Their manager approves it first, then IT hands it over."),
        }, "Send request", async v =>
        {
            var items = v.List("items").Select(x => x?.ToString() ?? "").Where(x => x != "").ToList();
            if (items.Count == 0) return "Pick at least one item.";
            var (res, err, _) = await Api.Call("POST", $"/api/joiners/{Uri.EscapeDataString(joiner.Txt("username"))}/request",
                new JsonObject
                {
                    ["items"] = new JsonArray(items.Select(x => (JsonNode)x).ToArray()),
                    ["note"] = v.Txt("note").Trim(),
                    ["needed_by"] = v.Txt("needed_by"),
                });
            if (err != "") return err;
            var refTxt = res.Txt("ref", res.Txt("id", "saved"));
            Overlay.I.Toast($"Request saved ({refTxt}).");
            _ = Reload();
            return "";
        }, 500);
    }

    void OpenPhoneCode(JsonNode joiner)
    {
        var formState = new JsonObject { ["policy"] = "" };
        bool busy = false; string err = ""; JsonNode? result = null;
        var profileOpts = new List<(string id, string label)> { ("", "None") };
        profileOpts.AddRange(_jProfiles.Select(p =>
        {
            var name = p.Txt("name");
            var desc = p.Txt("description");
            return (name, desc != "" ? $"{name} — {desc}" : name);
        }));
        Action redraw = () => { };

        redraw = Drawer("Make the code", joiner.Txt("name", joiner.Txt("username")), u =>
        {
            if (result == null)
            {
                u.Faint($"Phone setup code for {joiner.Txt("name", joiner.Txt("username"))}.");
                u.Add(Form.Make(F.Select("policy", "Phone profile (optional)", profileOpts, formState.Txt("policy")), formState, () => { }));
                if (err != "") u.Note(err, "crit");
                u.Row(U.Primary(busy ? "Making…" : "Make the code", async () =>
                {
                    if (busy) return;
                    busy = true; err = ""; redraw();
                    var (res, callErr, _) = await Api.Call("POST", $"/api/joiners/{Uri.EscapeDataString(joiner.Txt("username"))}/phone-code",
                        new JsonObject { ["policy"] = formState.Txt("policy") });
                    busy = false;
                    if (callErr != "") err = callErr;
                    else result = res;
                    redraw();
                }, "lucide:qr-code", !busy));
            }
            else
            {
                var qr = result.Txt("qr");
                var qrUrl = qr.StartsWith("http") ? qr : Api.Base + qr;
                u.Add(U.Photo(qrUrl, 220, 220, cover: false, zoom: true));
                var steps = SplitHowTo(result.Txt("how"));
                if (steps.Length > 0)
                {
                    for (int i = 0; i < steps.Length; i++)
                        u.Text($"{i + 1}. {steps[i]}", 13);
                }
                u.Kv(
                    ("Valid until", result.Txt("expires") is { Length: > 0 } ex ? Fmt.When(ex) : "—"),
                    ("Wi-Fi", result.Txt("wifi_ssid")));
                u.Faint("This code works once, for this person only.");
                u.Row(U.Small("Open in browser to print", () => OpenWeb("/onboarding"), "lucide:printer"));
            }
        }, 500, U.Btn("Close", () => CloseDrawer()));
    }
}

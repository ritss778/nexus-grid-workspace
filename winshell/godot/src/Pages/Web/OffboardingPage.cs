// Leaving & people lifecycle (web: pages/Offboarding.tsx).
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

[Route("/offboarding", Hr = true, Area = "feature:offboard")]
public partial class OffboardingPage : Live
{
    protected override string Title => "Leaving & lifecycle";
    protected override string HeadIcon => "users";
    protected override double Every => 30;

    static readonly Dictionary<string, string> ToneMap = new()
    {
        ["draft"] = "", ["scheduled"] = "info", ["running"] = "warn", ["done"] = "ok",
        ["issues"] = "warn", ["failed"] = "crit", ["cancelled"] = "", ["queued"] = "info",
    };
    static readonly Dictionary<string, string> LabelMap = new()
    {
        ["draft"] = "Draft", ["scheduled"] = "Scheduled", ["running"] = "In progress", ["done"] = "Done",
        ["issues"] = "Needs attention", ["failed"] = "Failed", ["cancelled"] = "Cancelled", ["queued"] = "Waiting",
    };

    bool Allowed => Api.User.IsOn("hr") || Api.Can("feature:offboard") || Api.Can("feature:estate");
    string _tab = "";
    readonly HashSet<string> _openPeople = new();
    readonly JsonObject _mapF = new();
    JsonNode? _mapDash, _mapJob;
    int _mapJobId;

    protected override Task Load()
    {
        if (_tab == "") _tab = Q("tab") == "people" ? "people" : "leaving";
        if (!Allowed) return Task.CompletedTask;
        return Get(("d", "/api/offboarding"), ("rq", "/api/offboarding/requests"));
    }

    static string WhenText(JsonNode c)
    {
        var ld = c.Txt("last_day");
        if (ld == "") return "no date";
        var s = Fmt.Full(ld);
        var st = c.Txt("status");
        if (st is "scheduled" or "draft")
        {
            int n = c.Num("days_left");
            s += n == 0 ? " · today" : n > 0 ? $" · in {n} day{(n == 1 ? "" : "s")}" : $" · {-n} day(s) ago";
        }
        return s;
    }

    static Dictionary<string, string> ReasonsMap(JsonNode? d)
    {
        var m = new Dictionary<string, string>();
        if (d?["reasons"] is JsonObject o)
            foreach (var kv in o) m[kv.Key] = kv.Value?.ToString() ?? kv.Key;
        return m;
    }

    static void DrawSteps(U u, List<JsonNode> steps)
    {
        u.Items(steps, (i, s) =>
        {
            bool ok = s.IsOn("ok");
            i.Item($"{(ok ? "✓" : "✗")} {s.Txt("name")}", s.Txt("detail"), null, null,
                U.Badge(ok ? "OK" : "Issue", ok ? "ok" : "warn"));
        });
    }

    protected override void View(U u)
    {
        if (!Allowed)
        {
            u.Header("Leaving & lifecycle", "", "users");
            u.Panel("", "", p => p.EmptyBox("Leaving & lifecycle is not part of your access."));
            return;
        }
        var d = D.GetValueOrDefault("d");
        if (d == null)
        {
            u.Header("Leaving & lifecycle", "", "users");
            u.Panel("", "", p => p.Empty("Could not load leaving & lifecycle.", "", "lucide:alert-circle", U.Small("Retry", () => _ = Reload(), "lucide:refresh-cw")));
            return;
        }
        var rq = D.GetValueOrDefault("rq");
        var links = rq.Rows("links");
        int activeLinks = links.Count(l => l.IsOn("active"));
        var newReq = rq.Rows("requests").Where(r => r.Txt("status") == "new").ToList();
        var counts = d["counts"];
        var cases = d.Rows("cases");
        var reasons = ReasonsMap(d);

        u.Header("Leaving & lifecycle",
            "When someone leaves, their access is switched off everywhere on their last day — and new people are set up automatically.",
            "users",
            rq.IsOn("admin") ? U.Btn("Switch off now", () => OpenSwitchOffNow(d), "power") : null,
            U.Btn($"Sharable link{(activeLinks > 0 ? $" · {activeLinks}" : "")}", () => OpenLeaveLinks(), "link"),
            U.Primary("Start a leaving process", () => OpenNewCase(d, null, ""), "plus"));

        u.Tiles(new Control[]
        {
            OffTile("Upcoming", counts.Num("upcoming").ToString(), counts.Num("upcoming") > 0 ? "info" : ""),
            OffTile("In progress", counts.Num("running").ToString(), counts.Num("running") > 0 ? "warn" : ""),
            OffTile("Left in 30 days", counts.Num("done30").ToString(), ""),
            OffTile("Need attention", counts.Num("attention").ToString(), counts.Num("attention") > 0 ? "crit" : ""),
        }, 150);

        u.Tabs(_tab, t => { _tab = t; Redraw(); },
            ("leaving", "Leaving", null),
            ("people", "New & moved people", null),
            ("map", "Access map", null));

        if (_tab == "leaving")
        {
            if (newReq.Count > 0)
            {
                u.Panel("Requests from the shared link", $"{newReq.Count} waiting for you", p =>
                {
                    foreach (var r in newReq)
                    {
                        var rId = r.Txt("id");
                        var reasonKey = r.Txt("reason");
                        var reasonLabel = reasons.GetValueOrDefault(reasonKey, reasonKey);
                        var meta = $"last day {Fmt.Full(r.Txt("last_day"))} · {reasonLabel} · asked by {r.Txt("by_name")} ({r.Txt("by_contact")})";
                        var extras = Fmt.Join(
                            r.Txt("takeover") is { Length: > 0 } tk ? $"Takes over: {tk}" : "",
                            r.Txt("equipment") is { Length: > 0 } eq ? $"Equipment: {eq}" : "",
                            r.Txt("notes"));
                        var matches = r.Rows("match");
                        p.Add(p.Card(c =>
                        {
                            c.Text(r.Txt("person"), 14.5f, 650);
                            c.Faint(meta);
                            if (extras != "") c.Text(extras, 12.5f);
                            var btns = new List<Control?>();
                            foreach (var m in matches)
                            {
                                var uLogin = m.Txt("username");
                                btns.Add(U.Small($"Open for {m.Txt("name")}", () => OpenNewCase(d, r, uLogin), "", "primary"));
                            }
                            if (matches.Count == 0)
                                btns.Add(U.Small("Find the person…", () => OpenNewCase(d, r, ""), "", "primary"));
                            btns.Add(U.Small("Dismiss", () => _ = Do($"/api/offboarding/requests/{Uri.EscapeDataString(rId)}/status",
                                new JsonObject { ["status"] = "dismissed" }, "Request dismissed")));
                            c.Row(btns.ToArray());
                        }));
                    }
                });
            }

            if (cases.Count == 0)
            {
                u.Panel("", "", p => p.Faint("Nobody is leaving. Press Start a leaving process when someone hands in their notice."));
            }
            else
            {
                var groups = new (string title, List<JsonNode> list)[]
                {
                    ("Needs attention", cases.Where(c => c.Txt("status") is "issues" or "failed").ToList()),
                    ("In progress", cases.Where(c => c.Txt("status") == "running").ToList()),
                    ("Upcoming", cases.Where(c => c.Txt("status") == "scheduled").ToList()),
                    ("Drafts", cases.Where(c => c.Txt("status") == "draft").ToList()),
                    ("Finished", cases.Where(c => c.Txt("status") is "done" or "cancelled").ToList()),
                };
                foreach (var (title, list) in groups)
                {
                    if (list.Count == 0) continue;
                    u.Panel(title, list.Count.ToString(), p => p.Items(list, (i, c) =>
                    {
                        var st = c.Txt("status");
                        var who = Fmt.Join(c.Txt("title"), c.Txt("department"), c.Txt("division"));
                        var sub = $"{(who != "" ? who : c.Txt("username"))} · last day {WhenText(c)} · {c.Txt("reason_label")}";
                        i.Item(c.Txt("name"), sub, null, () => OpenCaseView(c.Num("id")),
                            U.Badge(LabelMap.GetValueOrDefault(st, st), ToneMap.GetValueOrDefault(st, "")));
                    }));
                }
            }
        }
        else if (_tab == "people")
        {
            var people = d.Rows("people");
            u.Panel("Set up automatically", "when an account appears in AD or changes department", p =>
            {
                if (people.Count == 0)
                {
                    p.Faint("Nothing yet. Create a user in Active Directory and it shows up here with what was set up for them.");
                    return;
                }
                foreach (var j in people)
                {
                    var jId = j.Txt("id");
                    bool expanded = _openPeople.Contains(jId);
                    var st = j.Txt("status");
                    var lbl = $"{(j.Txt("kind") == "joiner" ? "New: " : "Moved: ")}{(j.Txt("name") is { Length: > 0 } nm ? nm : j.Txt("user"))}";
                    p.Item(lbl, Fmt.When(j.Txt("at")), null, () =>
                    {
                        if (!_openPeople.Remove(jId)) _openPeople.Add(jId);
                        Redraw();
                    }, U.Badge(LabelMap.GetValueOrDefault(st, st), ToneMap.GetValueOrDefault(st, "")));
                    if (expanded)
                    {
                        var steps = j.Rows("steps");
                        if (steps.Count > 0) DrawSteps(p, steps);
                        else p.Faint("Waiting for the next check (every minute).");
                    }
                }
            });
        }
        else
        {
            u.Panel("Where does this person exist?", "read-only check of every connected system", p =>
            {
                p.Fields(_mapF, F.Person("who", "Search a colleague…", _mapF.Txt("who"), "Search a colleague…"));
                p.Row(U.Primary("Check access", () =>
                {
                    var login = _mapF.Txt("who").Trim();
                    if (login == "") { Overlay.I.Toast("Pick a colleague first.", true); return; }
                    _ = RunAccessMap(login);
                }, "lucide:search"));
                if (_mapDash != null)
                {
                    bool en = _mapDash.IsOn("enabled");
                    var sub = $"{(_mapDash.IsOn("in_ad") ? (en ? "enabled" : "DISABLED") : "not in AD")} · {_mapDash.Txt("ou", "-")} · {_mapDash.Num("groups")} groups · {_mapDash.Txt("department", "no department")}{(_mapDash.Txt("division") is { Length: > 0 } dv ? $" · {dv}" : "")}";
                    p.Items(new[] { _mapDash }, (i, _) => i.Item($"{(en ? "✓" : "✗")} NEXUS-GRID dashboard & Active Directory", sub, null, null));
                }
                if (_mapJobId > 0)
                {
                    var steps = _mapJob.Rows("steps");
                    if (steps.Count > 0) DrawSteps(p, steps);
                    else p.Faint("Checking the other systems (up to a minute)…");
                }
            });
        }
    }

    static Control OffTile(string label, string value, string tone)
    {
        var tc = U.Tone(tone);
        var v = K.V(2);
        v.AddChild(K.Text(value, 24, tc is Color fc ? Tokens.Mix(fc, P.Text, 0.25f) : P.Text, 700).Ellipsis());
        v.AddChild(K.Text(label, 12, P.Muted).Ellipsis());
        var bg = tc is Color c ? Tokens.Mix(P.Glass, c, 0.08f) : P.Glass;
        var bd = tc is Color b ? Tokens.With(b, 0.36f) : P.Line;
        var h = new Hit
        {
            Normal = K.Box(bg, 12, bd, 1, 14, 11),
            MouseDefaultCursorShape = Control.CursorShape.Arrow,
            CustomMinimumSize = new Vector2(0, 74),
        };
        h.AddChild(v);
        return h;
    }

    async Task RunAccessMap(string username)
    {
        _mapDash = null; _mapJob = null; _mapJobId = 0; Redraw();
        var (res, err, _) = await Api.Call("POST", "/api/lifecycle/audit", new JsonObject { ["username"] = username });
        if (err != "") { Overlay.I.Toast(err, true); return; }
        _mapDash = res?["dashboard"];
        _mapJobId = res.Num("job");
        Redraw();
        if (_mapJobId > 0) await PollJob(_mapJobId, j => { _mapJob = j; Redraw(); });
    }

    async Task PollJob(int jid, Action<JsonNode> onUpdate)
    {
        for (int n = 0; n < 60; n++)
        {
            var (j, err, _) = await Api.Call("GET", $"/api/lifecycle/jobs/{jid}");
            if (!IsInstanceValid(this)) return;
            if (err == "" && j != null)
            {
                onUpdate(j);
                var st = j.Txt("status");
                if (st is not ("queued" or "running")) return;
            }
            await Task.Delay(3000);
        }
    }

    void OpenNewCase(JsonNode d, JsonNode? req, string presetUser)
    {
        var reasons = ReasonsMap(d).Select(kv => (kv.Key, kv.Value)).ToList();
        var defaultNotes = req == null ? "" : string.Join("\n", new[]
        {
            $"Requested via the shared link by {req.Txt("by_name")} ({req.Txt("by_contact")}).",
            req.Txt("takeover") is { Length: > 0 } tk ? $"Takes over: {tk}" : "",
            req.Txt("equipment") is { Length: > 0 } eq ? $"Equipment: {eq}" : "",
            req.Txt("notes"),
        }.Where(x => x != ""));

        Form.Open(req != null ? $"Leaving request: {req.Txt("person")}" : "Start a leaving process", new[]
        {
            F.Person("username", "Who is leaving?", presetUser, "Search a colleague…").Req(),
            F.Row(
                F.Date("last_day", "Last working day", req?.Txt("last_day") is { Length: > 0 } ld ? ld : Fmt.Iso(DateTime.Today.AddDays(14))).Req(),
                F.Select("reason", "Reason", reasons, req?.Txt("reason") is { Length: > 0 } rsn ? rsn : "resignation")),
            F.Person("manager", "Hand-over to (gets a task)", "", "Their manager or successor…"),
            F.Area("notes", "Notes for HR and IT", defaultNotes),
            F.Check("disable_now", "Switch access off immediately when I schedule it (for terminations)", false),
        }, "Create draft", async v =>
        {
            var (res, err, _) = await Api.Call("POST", "/api/offboarding", v);
            if (err != "") return err;
            int id = res.Num("id");
            if (req != null)
            {
                await Api.Call("POST", $"/api/offboarding/requests/{Uri.EscapeDataString(req.Txt("id"))}/status",
                    new JsonObject { ["status"] = "converted", ["case_id"] = id });
            }
            Overlay.I.Toast("Saved as a draft — review it, then schedule it");
            await Reload();
            OpenCaseView(id);
            return "";
        }, 520);
    }

    async void OpenCaseView(int id)
    {
        var d = D.GetValueOrDefault("d");
        var reasons = ReasonsMap(d).Select(kv => (kv.Key, kv.Value)).ToList();
        JsonNode? c = d.Rows("cases").FirstOrDefault(x => x.Num("id") == id);
        int pvJobId = 0; JsonNode? pvJob = null;
        var editState = new JsonObject();
        Action redraw = () => { };

        void SyncEdit()
        {
            if (c == null) return;
            editState["last_day"] = c.Txt("last_day");
            editState["reason"] = c.Txt("reason", "resignation");
            editState["manager"] = c.Txt("manager");
        }
        SyncEdit();

        async Task RefreshCase()
        {
            var (fresh, err, _) = await Api.Call("GET", "/api/offboarding");
            if (err == "" && fresh != null)
            {
                D["d"] = fresh;
                c = fresh.Rows("cases").FirstOrDefault(x => x.Num("id") == id);
                SyncEdit();
                redraw();
            }
        }

        async Task Act(string path, JsonNode? body, string okMsg)
        {
            var (_, err, _) = await Api.Call("POST", $"/api/offboarding/{id}/{path}", body ?? new JsonObject());
            if (err != "") { Overlay.I.Toast(err, true); return; }
            Overlay.I.Toast(okMsg);
            await RefreshCase();
            _ = Reload();
        }

        void OpenConfirmSwitchNow()
        {
            if (c == null) return;
            var uName = c.Txt("username");
            Form.Open($"Switch off {c.Txt("name")}", new[]
            {
                F.Info($"This switches off {c.Txt("name")}'s account and access now: AD, sign-in, tickets, vault, phone alerts. Nothing is deleted. Type {uName} to confirm."),
                F.Text("confirm", $"Type {uName}", "", uName).Req(),
            }, "Switch off now", async v =>
            {
                if (v.Txt("confirm").Trim().ToLowerInvariant() != uName.ToLowerInvariant())
                    return $"Type {uName} exactly to confirm.";
                await Act("run", new JsonObject { ["confirm"] = v.Txt("confirm") }, "Started — it takes a minute or two");
                return "";
            }, 460, "", true);
        }

        redraw = Drawer(c != null ? $"{c.Txt("name")} — leaving" : "Leaving process", "", u =>
        {
            if (c == null) { u.Faint("Loading…"); return; }
            var st = c.Txt("status");
            bool editable = st is "draft" or "scheduled";
            var who = Fmt.Join(c.Txt("title"), c.Txt("department"), c.Txt("division"));
            u.Row(U.Badge(LabelMap.GetValueOrDefault(st, st), ToneMap.GetValueOrDefault(st, "")),
                U.M(Fmt.Join(who, c.Txt("username"))));

            if (editable)
            {
                foreach (var f in new[]
                {
                    F.Row(
                        F.Date("last_day", "Last working day", editState.Txt("last_day")),
                        F.Select("reason", "Reason", reasons, editState.Txt("reason"))),
                    F.Text("manager", "Hand-over to", editState.Txt("manager"), "username"),
                }) u.Add(Form.Make(f, editState, () => { }));
                u.Row(U.Small("Save details", async () =>
                {
                    var (_, err, _) = await Api.Call("PUT", $"/api/offboarding/{id}", new JsonObject
                    {
                        ["username"] = c.Txt("username"),
                        ["last_day"] = editState.Txt("last_day"),
                        ["reason"] = editState.Txt("reason"),
                        ["manager"] = editState.Txt("manager"),
                        ["disable_now"] = c.IsOn("disable_now"),
                        ["notes"] = c.Txt("notes"),
                    });
                    if (err != "") Overlay.I.Toast(err, true);
                    else { Overlay.I.Toast("Saved"); await RefreshCase(); }
                }, "lucide:check"));
            }
            else
            {
                u.Kv(("Last working day", Fmt.Full(c.Txt("last_day"))), ("Reason", c.Txt("reason_label")), ("Hand-over to", c.Txt("manager")));
            }

            if (c.Txt("notes") is { Length: > 0 } notes) u.Faint(notes);

            var chk = c.Rows("checklist");
            u.Panel("Checklist", $"{chk.Count(x => x.IsOn("done"))} / {chk.Count}", p =>
            {
                for (int idx = 0; idx < chk.Count; idx++)
                {
                    int i = idx;
                    var item = chk[i];
                    bool done = item.IsOn("done");
                    var row = K.H(10);
                    row.AddChild(U.Switch(done, next => _ = Act("check", new JsonObject { ["i"] = i, ["done"] = next }, next ? "Checked" : "Unchecked")));
                    row.AddChild(U.Wrap(item.Txt("t"), 13.5f, done ? P.Muted : P.Text));
                    p.Add(row);
                }
            });

            if (c["job"] is JsonObject job)
            {
                u.Panel(job.IsOn("dry_run") ? "Preview" : "What was done", "", p =>
                {
                    var steps = job.Rows("steps");
                    if (steps.Count > 0) DrawSteps(p, steps);
                    else p.Faint("Waiting for the runner (it checks every minute)…");
                    var assets = job.List("assets").Select(x => x?.ToString() ?? "").Where(x => x != "").ToList();
                    if (assets.Count > 0) p.Text("Equipment to collect: " + string.Join(", ", assets), 13.5f, 600);
                });
            }

            if (pvJobId > 0)
            {
                u.Panel("Preview — nothing is changed", "", p =>
                {
                    var steps = pvJob.Rows("steps");
                    if (steps.Count > 0) DrawSteps(p, steps);
                    else p.Faint("Checking the systems (up to a minute)…");
                });
            }

            u.Row(
                st == "draft" ? U.Primary("Schedule", () => _ = Act("schedule", null, "Scheduled"), "lucide:calendar") : null,
                editable ? U.Small("Preview what will happen", async () =>
                {
                    var (res, err, _) = await Api.Call("POST", $"/api/offboarding/{id}/preview", new JsonObject());
                    if (err != "") { Overlay.I.Toast(err, true); return; }
                    pvJobId = res.Num("job"); pvJob = null; redraw();
                    if (pvJobId > 0) await PollJob(pvJobId, j => { pvJob = j; redraw(); });
                }, "lucide:eye") : null,
                editable ? U.Small("Switch off now…", OpenConfirmSwitchNow, "power", "danger") : null,
                st is "issues" or "failed" ? U.Small("Run again…", OpenConfirmSwitchNow, "lucide:refresh-cw") : null,
                editable ? U.Small("Cancel the process", () => Ask("Cancel leaving process", $"Cancel leaving process for {c.Txt("name")}?", "Cancel the process", () => Act("cancel", null, "Cancelled")), "lucide:x") : null);
        }, 640);

        if (c == null) await RefreshCase();
    }

    void OpenLeaveLinks()
    {
        var formState = new JsonObject { ["label"] = "", ["days"] = 30, ["max"] = 50 };
        bool busy = false;
        Action redraw = () => { };

        redraw = Drawer("Sharable link — report a leaver", "", u =>
        {
            u.Faint("One link for any manager or director. They say who is leaving, the last day, who takes over and what equipment they hold. Nothing is switched off by the form — each answer appears on the Leaving page as a request for you to review.");
            foreach (var f in new[]
            {
                F.Row(
                    F.Text("label", "Name for this link", formState.Txt("label"), "e.g. Managers — November"),
                    F.Num("days", "Valid for (days)", formState.Dbl("days")).Limits(1, 180),
                    F.Num("max", "Most people", formState.Dbl("max")).Limits(1, 500)),
            }) u.Add(Form.Make(f, formState, () => { }));
            u.Row(U.Primary(busy ? "Creating…" : "Create a link and copy it", async () =>
            {
                if (busy) return;
                busy = true; redraw();
                var (res, err, _) = await Api.Call("POST", "/api/offboarding/links", new JsonObject
                {
                    ["label"] = formState.Txt("label"),
                    ["days"] = (int)Math.Round(formState.Dbl("days")),
                    ["max"] = (int)Math.Round(formState.Dbl("max")),
                });
                busy = false;
                if (err != "") Overlay.I.Toast(err, true);
                else
                {
                    var url = res.Txt("link");
                    if (url != "") Copy(url, "Link copied — send it to anyone");
                    await Reload();
                }
                redraw();
            }, "link", !busy));

            var links = D.GetValueOrDefault("rq").Rows("links");
            if (links.Count == 0) { u.Faint("No links yet."); return; }
            foreach (var l in links)
            {
                var lid = l.Txt("id"); bool active = l.IsOn("active"), disabled = l.IsOn("disabled");
                var url = l.Txt("link");
                var exp = DateTimeOffset.FromUnixTimeSeconds((long)l.Dbl("expires")).ToLocalTime().ToString("d MMM yyyy");
                u.Add(u.Card(c =>
                {
                    c.Bar(U.T(l.Txt("label"), 14, 650), U.Badge(active ? "On" : disabled ? "Switched off" : "Expired or full", active ? "ok" : "warn"));
                    c.Faint($"{l.Num("uses")} of {l.Num("max")} used · until {exp}");
                    c.Mono(url);
                    c.Row(
                        U.Small("Copy", () => Copy(url, "Link copied — send it to anyone"), "lucide:copy", "primary"),
                        U.Small(disabled ? "Switch on" : "Switch off", async () =>
                        {
                            var (_, err, _) = await Api.Call("POST", $"/api/offboarding/links/{Uri.EscapeDataString(lid)}/toggle", new JsonObject { ["on"] = disabled });
                            if (err != "") Overlay.I.Toast(err, true);
                            else { await Reload(); redraw(); }
                        }),
                        U.Small("Delete", () => Ask("Delete link", "Delete this link? It stops working at once. Requests already received stay.", "Delete", async () =>
                        {
                            var (_, err, _) = await Api.Call("DELETE", $"/api/offboarding/links/{Uri.EscapeDataString(lid)}");
                            if (err != "") Overlay.I.Toast(err, true);
                            else { Overlay.I.Toast("Link deleted"); await Reload(); redraw(); }
                        }), "lucide:trash", "danger"));
                }));
            }
        }, 680);
    }

    void OpenSwitchOffNow(JsonNode d)
    {
        var reasons = ReasonsMap(d).Select(kv => (kv.Key, kv.Value)).ToList();
        Form.Open("Switch someone off now", new[]
        {
            F.Info("No review, no schedule. Use this when a senior person asks you to remove someone. Their AD account, sign-in, tickets, vault, equipment record and VPN devices are switched off straight away. Nothing is deleted. Who asked and why is saved in the record and the audit log."),
            F.Person("username", "Who?", "", "Search a colleague…").Req(),
            F.Text("requested_by", "Who asked for this?", "", "e.g. Mr Roy (CEO)").Req(),
            F.Row(
                F.Select("reason", "Reason", reasons, "termination"),
                F.Text("reason_text", "Note (optional)")),
            F.Person("manager", "Hand-over to (gets a task)", "", "Their manager or successor…"),
            F.Text("confirm", "Type the username to confirm", "", "username").Req(),
            F.Check("ok", "I confirm the person named above asked for this.", false).Req(),
        }, "Switch off now", async v =>
        {
            var u = v.Txt("username").Trim();
            if (v.Txt("requested_by").Trim().Length < 2) return "Enter who asked for this.";
            if (v.Txt("confirm").Trim().ToLowerInvariant() != u.ToLowerInvariant()) return $"Type {u} exactly to confirm.";
            if (!v.IsOn("ok")) return "Confirm that the person named above asked for this.";
            var (res, err, _) = await Api.Call("POST", "/api/offboarding/direct", new JsonObject
            {
                ["username"] = u,
                ["manager"] = v.Txt("manager"),
                ["requested_by"] = v.Txt("requested_by").Trim(),
                ["reason"] = v.Txt("reason", "termination"),
                ["reason_text"] = v.Txt("reason_text"),
                ["confirm"] = v.Txt("confirm").Trim(),
            });
            if (err != "") return err;
            Overlay.I.Toast("Started — the account is being switched off everywhere");
            await Reload();
            OpenCaseView(res.Num("id"));
            return "";
        }, 560, "power", true);
    }
}

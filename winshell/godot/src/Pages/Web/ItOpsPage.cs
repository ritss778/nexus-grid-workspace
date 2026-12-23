// IT on-call rota, change requests with rollback/approval, and expiring passwords (web: pages/ItOps.tsx).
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

[Route("/itops")]
public partial class ItOpsPage : Live
{
    protected override string Title => "IT on call";
    protected override string HeadIcon => "calendar";

    static readonly Dictionary<string, (string label, string tone)> StateMeta = new()
    {
        ["draft"] = ("Draft", ""),
        ["pending"] = ("Waiting for approval", "warn"),
        ["approved"] = ("Approved", "ok"),
        ["rejected"] = ("Rejected", "crit"),
        ["done"] = ("Done", "ok"),
        ["failed"] = ("Failed", "crit"),
        ["cancelled"] = ("Cancelled", ""),
    };
    static readonly Dictionary<string, string> RiskTone = new()
    {
        ["low"] = "ok", ["medium"] = "warn", ["high"] = "crit"
    };

    string _tab = "rota";
    readonly Dictionary<string, JsonObject> _rotaDrafts = new();

    protected override async Task Load()
    {
        await Get("now", "/api/itops/oncall/now");
        var rota = await Get("rota", "/api/itops/oncall", optional: true);
        if (rota != null)
        {
            await Task.WhenAll(
                Get("changes", "/api/itops/changes", optional: true),
                Get("pw", "/api/pwexpiry", optional: true));
        }
    }

    static string AddDaysIso(string iso, int n)
    {
        var d = Fmt.D(iso) ?? DateTime.Today;
        return Fmt.Iso(d.AddDays(n));
    }

    static string DayShort(string iso)
    {
        var d = Fmt.D(iso);
        return d.HasValue ? d.Value.ToString("MMM d", CultureInfo.InvariantCulture) : iso;
    }

    static Control FlatTabs(string cur, Action<string> pick, params (string id, string label)[] items)
    {
        var row = K.H(20);
        foreach (var (id, label) in items)
        {
            bool on = id == cur;
            var id1 = id;
            var v = K.V(6);
            v.AddChild(K.Text(label, 13.5f, on ? P.Text : P.Muted, on ? 650 : 500));
            var bar = new ColorRect { Color = on ? P.Accent : Colors.Transparent, CustomMinimumSize = new Vector2(0, 2), MouseFilter = MouseFilterEnum.Ignore };
            v.AddChild(bar);
            var h = new Hit { Normal = K.Empty(2, 6, 2, 0), Hover = K.Box(Tokens.With(P.Text, 0.04f), 6, null, 0, 4, 4), Click = () => pick(id1) };
            h.AddChild(v);
            row.AddChild(h);
        }
        var wrap = K.V(0);
        wrap.AddChild(row);
        wrap.AddChild(new ColorRect { Color = P.Line, CustomMinimumSize = new Vector2(0, 1), MouseFilter = MouseFilterEnum.Ignore });
        return wrap;
    }

    protected override void View(U u)
    {
        var now = D.GetValueOrDefault("now");
        var rota = D.GetValueOrDefault("rota");
        bool isIt = rota != null;

        u.Header("IT on call",
            isIt ? "Who to call for urgent IT problems, the rota, and planned changes." : "Who to call for urgent IT problems this week.",
            "calendar");

        u.Panel("On call this week", "", p =>
        {
            var pri = now?["primary"];
            var bak = now?["backup"];
            if (now == null || pri == null || pri.Txt("name") == "")
            {
                p.EmptyBox("Nobody is on the rota this week. For urgent problems, raise a ticket marked urgent.", "calendar");
                return;
            }
            p.Cols(new[] { 1f, 1f },
                c => PersonCard(c, pri, $"On call this week (from {DayShort(now.Txt("week"))})"),
                c => { if (bak != null && bak.Txt("name") != "") PersonCard(c, bak, "Backup"); });
            if (now.Txt("note") is { Length: > 0 } note) p.Faint(note);
        });

        if (!isIt || rota == null) return;

        u.Add(FlatTabs(_tab, t => { _tab = t; Redraw(); },
            ("rota", "Rota"),
            ("changes", "Changes"),
            ("passwords", "Passwords")));

        if (_tab == "rota") ViewRota(u, rota);
        else if (_tab == "changes") ViewChanges(u);
        else ViewPasswords(u);
    }

    static void PersonCard(U u, JsonNode p, string role)
    {
        var ext = p.Txt("ext");
        u.Add(u.Card(c =>
        {
            c.Faint(role);
            c.Text(p.Txt("name"), 19, 700);
            if (ext != "") c.Row(U.Small($"Call {ext}", () => Native.Launch.External("tel:" + ext), "lucide:phone", "primary"));
            else c.Faint("No desk phone listed");
        }));
    }

    void ViewRota(U u, JsonNode rota)
    {
        var thisWeek = rota.Txt("this_week");
        var weeks = rota.Rows("weeks");
        var itLogins = rota.Rows("it_people").Select(p => p.Txt("username")).Where(x => x != "").ToList();

        u.Panel("Rota", "", p =>
        {
            for (int i = 0; i < 8; i++)
            {
                var w = AddDaysIso(thisWeek, i * 7);
                var cur = weeks.FirstOrDefault(x => x.Txt("week") == w);
                bool isNow = w == thisWeek;
                var initPrimary = cur?["primary"]?.Txt("username") ?? "";
                var initBackup = cur?["backup"]?.Txt("username") ?? "";
                var initNote = cur?.Txt("note") ?? "";

                if (!_rotaDrafts.TryGetValue(w, out var st))
                {
                    st = new JsonObject
                    {
                        ["primary"] = initPrimary,
                        ["backup"] = initBackup,
                        ["note"] = initNote,
                    };
                    _rotaDrafts[w] = st;
                }

                var ww = w;
                bool hasCur = cur != null;
                p.Add(p.Card(c =>
                {
                    var head = K.H(10);
                    head.AddChild(K.Text(DayShort(ww), 14, P.Text, 700));
                    head.AddChild(K.Text(isNow ? "This week" : $"to {DayShort(AddDaysIso(ww, 6))}", 12, isNow ? P.Accent : P.Muted, isNow ? 650 : 400));
                    head.AddChild(K.Spacer(0, 0, true));
                    head.AddChild(U.Small("Save", () =>
                    {
                        var pri = st.Txt("primary").Trim();
                        if (pri.Length < 2) { Overlay.I.Toast("Enter a username for On call.", true); return; }
                        _ = SaveRota(ww, pri, st.Txt("backup").Trim(), st.Txt("note"));
                    }, "lucide:check", "primary"));
                    if (hasCur)
                        head.AddChild(U.Icon("lucide:x", $"Clear the week of {DayShort(ww)}", () => _ = ClearRota(ww), 30));
                    c.Add(head);
                    c.Fields(st, F.Row(
                        F.Suggest("primary", "On call", itLogins, st.Txt("primary"), "username"),
                        F.Suggest("backup", "Backup", itLogins, st.Txt("backup"), "optional"),
                        F.Text("note", "Note", st.Txt("note"), "optional")));
                }, null, isNow ? "info" : ""));
            }
            p.Faint("Everyone signed in sees who is on call this week and can call their extension.");
        });
    }

    async Task SaveRota(string week, string primary, string backup, string note)
    {
        var ok = await Do("/api/itops/oncall", new JsonObject { ["week"] = week, ["primary"] = primary, ["backup"] = backup, ["note"] = note },
            $"On call for the week of {Fmt.Day(week)} saved.", "PUT");
        if (ok) _rotaDrafts.Remove(week);
    }

    async Task ClearRota(string week)
    {
        var ok = await Do($"/api/itops/oncall/{Uri.EscapeDataString(week)}", null, "Cleared.", "DELETE");
        if (ok) _rotaDrafts.Remove(week);
    }

    void ViewChanges(U u)
    {
        var d = D.GetValueOrDefault("changes");
        if (d == null) { u.Empty("Could not load changes.", "", "lucide:alert-circle", U.Small("Try again", () => _ = Reload(), "lucide:refresh-cw")); return; }
        var items = d.Rows("items");
        var me = d.Txt("me");
        bool canApprove = d.IsOn("can_approve");
        var now = DateTimeOffset.Now;

        u.Bar(U.M("Before changing a system, write what, when, how risky and how to undo it. Another administrator approves.", 13),
            U.Primary("New change", OpenNewChange, "lucide:plus"));

        if (items.Count == 0)
        {
            u.Empty("No changes planned", "Changes from the last 60 days and everything upcoming show here.", "calendar");
            return;
        }

        DateTimeOffset ParseDt(string s) => DateTimeOffset.TryParse(s, out var dt) ? dt : DateTimeOffset.MinValue;
        var groups = new (string label, List<JsonNode> xs)[]
        {
            ("Waiting for approval", items.Where(c => c.Txt("state") == "pending").ToList()),
            ("Coming up", items.Where(c => c.Txt("state") == "approved" && ParseDt(c.Txt("end")) >= now).ToList()),
            ("Approved, not closed", items.Where(c => c.Txt("state") == "approved" && ParseDt(c.Txt("end")) < now).ToList()),
            ("Past", items.Where(c => c.Txt("state") is not ("pending" or "approved")).Reverse().ToList()),
        };

        foreach (var (label, xs) in groups)
        {
            if (xs.Count == 0) continue;
            u.Panel($"{label.ToUpperInvariant()} · {xs.Count}", "", p => p.Items(xs, (i, c) =>
            {
                var st = c.Txt("state"); var risk = c.Txt("risk", "low");
                var (stLabel, stTone) = StateMeta.GetValueOrDefault(st, (st, ""));
                var sub = Fmt.Join($"{Fmt.When(c.Txt("start"))} → {Fmt.When(c.Txt("end"))}", c.Txt("requester_name"), c.Txt("systems"));
                i.Item(c.Txt("title"), sub, null, () => OpenChangeDrawer(c, me, canApprove),
                    U.Badge(risk, RiskTone.GetValueOrDefault(risk, "")),
                    U.Badge(stLabel, stTone));
            }));
        }
    }

    void OpenChangeDrawer(JsonNode c, string me, bool canApprove)
    {
        var st = c.Txt("state");
        var risk = c.Txt("risk", "low");
        var requester = c.Txt("requester");
        bool mineOrAdmin = requester == me || canApprove;
        var (stLabel, stTone) = StateMeta.GetValueOrDefault(st, (st, ""));

        var actions = new List<(string state, string label)>
        {
            ("approved", "Approve"),
            ("rejected", "Reject"),
            ("done", "Mark done"),
            ("failed", "Mark failed"),
            ("cancelled", "Cancel change"),
        }.Where(a => a.state switch
        {
            "approved" or "rejected" => canApprove && requester != me && st == "pending",
            "done" or "failed" => st == "approved" && mineOrAdmin,
            "cancelled" => (st == "pending" || st == "approved") && mineOrAdmin,
            _ => false,
        }).ToList();

        var noteState = new JsonObject { ["outcome"] = "" };

        async Task GoState(string next, string label)
        {
            var body = new JsonObject { ["state"] = next, ["outcome"] = noteState.Txt("outcome") };
            var ok = await Do($"/api/itops/changes/{Uri.EscapeDataString(c.Txt("id"))}/state", body, $"{label}.");
            if (ok) CloseDrawer();
        }

        var foot = actions.Select(a =>
        {
            var (next, label) = a;
            bool pri = next is "approved" or "done";
            bool needsConfirm = next is "rejected" or "cancelled" or "failed";
            bool danger = next is "rejected" or "failed";
            return (Control)U.Btn(label, () =>
            {
                if (needsConfirm) Ask(label, $"{label}: “{c.Txt("title")}”?", label, () => GoState(next, label), danger);
                else _ = GoState(next, label);
            }, "", pri ? "primary" : danger ? "danger" : "");
        }).ToArray();

        Drawer(c.Txt("title"), $"{Fmt.When(c.Txt("start"))} → {Fmt.When(c.Txt("end"))}", d =>
        {
            d.Row(U.Badge(stLabel, stTone), U.Badge($"{risk} risk", RiskTone.GetValueOrDefault(risk, "")));
            var approver = c.Txt("approver_name");
            d.Faint($"Asked by {c.Txt("requester_name")}" + (approver != "" ? $" · {(st == "rejected" ? "rejected" : "approved")} by {approver}" : ""));
            if (c.Txt("systems") is { Length: > 0 } sys) d.Panel("Systems", "", p => p.Text(sys, 13.5f));
            d.Panel("Plan", "", p => p.Text(c.Txt("plan", "—"), 13.5f));
            d.Panel("How to undo it", "", p => p.Text(c.Txt("rollback", "—"), 13.5f));
            d.Panel("Who notices", "", p => p.Text(c.Txt("impact", "—"), 13.5f));
            if (c.Txt("outcome") is { Length: > 0 } outc) d.Panel("Outcome", "", p => p.Text(outc, 13.5f));
            if (actions.Count > 0)
                d.Fields(noteState, F.Area("outcome", "Note (optional)", "", "Why approved or rejected, or what happened"));
        }, 560, foot);
    }

    void OpenNewChange()
    {
        var t1 = DateTime.Now.AddHours(24); t1 = new DateTime(t1.Year, t1.Month, t1.Day, t1.Hour, 0, 0);
        var t2 = t1.AddHours(1);
        Form.Open("New change request", new[]
        {
            F.Text("title", "What are you changing?", "", "e.g. Update the firewall to the new version").Req(),
            F.Row(
                F.Text("systems", "Systems", "", "e.g. Firewall, VPN"),
                F.Select("risk", "Risk", new[] { ("low", "Low"), ("medium", "Medium"), ("high", "High") }, "low")),
            F.Row(
                F.Date("start_date", "Starts (day)", Fmt.Iso(t1)).Req(),
                F.Time("start_time", "Starts (time)", t1.ToString("HH:mm")).Req()),
            F.Row(
                F.Date("end_date", "Ends (day)", Fmt.Iso(t2)).Req(),
                F.Time("end_time", "Ends (time)", t2.ToString("HH:mm")).Req()),
            F.Area("plan", "Plan: the steps"),
            F.Area("rollback", "How do we undo it if it goes wrong? (required)", "", "e.g. Restore last night's configuration backup").Req(),
            F.Area("impact", "Who notices, and for how long?", "", "e.g. Internet down for all sites for about 5 minutes"),
        }, "Send for approval", v =>
        {
            if (v.Txt("title").Trim().Length < 3) return Task.FromResult("Title must be at least 3 characters.");
            if (v.Txt("rollback").Trim().Length < 3) return Task.FromResult("Rollback plan must be at least 3 characters.");
            var s = $"{v.Txt("start_date")}T{v.Txt("start_time")}";
            var e = $"{v.Txt("end_date")}T{v.Txt("end_time")}";
            if (!DateTime.TryParseExact(s, "yyyy-MM-ddTHH:mm", CultureInfo.InvariantCulture, DateTimeStyles.None, out var ds) ||
                !DateTime.TryParseExact(e, "yyyy-MM-ddTHH:mm", CultureInfo.InvariantCulture, DateTimeStyles.None, out var de))
                return Task.FromResult("Write the times as HH:MM.");
            if (de <= ds) return Task.FromResult("The end must be after the start.");
            return Send("/api/itops/changes", new JsonObject
            {
                ["title"] = v.Txt("title").Trim(),
                ["systems"] = v.Txt("systems"),
                ["risk"] = v.Txt("risk", "low"),
                ["start"] = s,
                ["end"] = e,
                ["plan"] = v.Txt("plan"),
                ["rollback"] = v.Txt("rollback").Trim(),
                ["impact"] = v.Txt("impact"),
            }, "Change request sent for approval.");
        }, 620);
    }

    void ViewPasswords(U u)
    {
        var x = D.GetValueOrDefault("pw");
        if (x == null) { u.Empty("Could not load passwords.", "", "lucide:alert-circle", U.Small("Try again", () => _ = Reload(), "lucide:refresh-cw")); return; }
        var items = x.Rows("items");
        int maxAge = x.Num("max_age_days");
        u.Panel("Passwords expiring in the next 14 days", maxAge > 0 ? $"Passwords last {maxAge} days" : "", p =>
        {
            p.Note($"People get a reminder 7, 3 and 1 days before, and on the day. {x.Num("must_change")} accounts are still waiting for their first own password; {x.Num("never_expire")} never expire.", "info");
            if (x.Txt("error") is { Length: > 0 } err) p.Note($"Last read from AD failed: {err}", "crit");
            p.Items(items, (i, it) =>
            {
                int days = it.Num("days");
                var lbl = days < 0 ? $"Expired {-days}d ago" : days == 0 ? "Today" : $"{days} day{(days == 1 ? "" : "s")}";
                var tone = days < 0 ? "crit" : days <= 3 ? "warn" : "";
                i.Item(it.Txt("name"), Fmt.Join(it.Txt("username"), DayShort(it.Txt("expires"))), null, null, U.Badge(lbl, tone));
            }, "Nobody's password expires in the next 14 days");
        });
    }
}

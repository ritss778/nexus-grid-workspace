// Automations & IT desk (web: pages/Automations.tsx, pages/flow-studio.tsx). Superadmins only.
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

[Route("/automations", Su = true)]
public partial class AutomationsPage : Live
{
    protected override string Title => "Automations";
    protected override string HeadIcon => "speed";
    protected override double Every => 20;

    static readonly Dictionary<string, string> Em = new()
    {
        ["alert"] = "danger", ["disk"] = "hard-drive", ["sun"] = "sun", ["key"] = "key", ["check"] = "circle-check"
    };
    static readonly (string id, string label)[] PurStatuses =
    {
        ("waiting", "Waiting"), ("approved", "Approved"), ("rejected", "Rejected"), ("bought", "Bought")
    };

    string _tab = "";
    string _autoBusy = "", _autoNote = "", _deskErr = "";
    readonly JsonObject _purF = new();
    readonly JsonObject _renF = new();

    protected override Task Load()
    {
        if (_tab == "") _tab = Q("tab") == "builtin" ? "builtin" : "workflows";
        if (!Api.User.IsOn("superadmin")) return Task.CompletedTask;
        return Get(("flows", "/api/flows"), ("auto", "/api/automations"), ("desk", "/api/automations/desk"));
    }

    static string AgoSec(double? t)
    {
        if (t == null || t <= 0) return "never";
        double s = DateTimeOffset.UtcNow.ToUnixTimeSeconds() - t.Value;
        return s < 90 ? "just now"
            : s < 3600 ? $"{Math.Round(s / 60)} min ago"
            : s < 86400 ? $"{Math.Round(s / 3600)} h ago"
            : $"{Math.Round(s / 86400)} d ago";
    }

    static int DaysUntil(string due)
    {
        var d = Fmt.D(due);
        if (d == null) return 0;
        return (int)Math.Round((d.Value.Date - DateTime.Today).TotalDays);
    }

    protected override void View(U u)
    {
        if (!Api.User.IsOn("superadmin"))
        {
            u.Header("Automations", "", "speed");
            var ev = K.V(0);
            new U(ev, this).Empty("Automations are not part of your access.");
            u.Add(K.Panel(Parts.GlassBox(12), ev));
            return;
        }
        if (_tab == "") _tab = Q("tab") == "builtin" ? "builtin" : "workflows";
        var sub = _tab == "workflows"
            ? "Build simple reminders, alert rules, reports, and follow-ups in plain sentences."
            : "Routines that watch the estate for you and tell your phone. They only read — nothing here changes a server.";
        u.Header("Automations", sub, "speed",
            _tab == "builtin" ? U.Btn("Open n8n workflows", () => OpenWeb("/n8n/"), "lucide:external-link") : null);
        u.Tabs(_tab, t => { _tab = t; Redraw(); },
            ("workflows", "Workflows", null),
            ("builtin", "Built-in automations", null));
        if (_tab == "workflows") ViewFlows(u);
        else ViewBuiltin(u);
    }

    void ViewBuiltin(U u)
    {
        var d = D.GetValueOrDefault("auto");
        if (d == null)
        {
            var ev = K.V(0);
            new U(ev, this).Empty("Could not load automations.", "", "lucide:alert-circle", U.Small("Retry", () => _ = Reload(), "lucide:refresh-cw"));
            u.Add(K.Panel(Parts.GlassBox(12), ev));
            return;
        }
        var recipes = d.Rows("recipes");
        var log = d.Rows("log");
        string RName(string id) => recipes.FirstOrDefault(r => r.Txt("id") == id)?.Txt("name") ?? id;

        if (d.Num("phones") == 0)
            u.Note("No phone connected yet. Turn on Phone alerts first — automations send their messages there. Until then they still run and fill the log below.",
                "info", U.Small("Phone alerts", () => Go?.Invoke("/push"), "lucide:smartphone"));
        if (_autoNote != "") u.Note(_autoNote, "info");

        u.Grid(280, recipes.Select(r => u.Card(c =>
        {
            var id = r.Txt("id");
            bool on = r.IsOn("on"), busy = _autoBusy == id;
            var icon = Em.GetValueOrDefault(r.Txt("icon"), "settings");
            var head = K.H(10);
            head.AddChild(Icons.Rect(icon, 20, on ? P.Ok : P.Muted));
            var titles = K.V(2); titles.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
            titles.AddChild(K.Text(r.Txt("name"), 14, P.Text, 650).Ellipsis());
            titles.AddChild(K.Text(r.Txt("when"), 12, P.Muted).Ellipsis());
            head.AddChild(titles);
            head.AddChild(U.Switch(on, next => _ = ToggleRecipe(r, next)));
            c.Add(head);
            c.Text(r.Txt("what"), 13);
            double? last = r["last"] == null ? null : r.Dbl("last");
            c.Bar(U.M($"Last run: {AgoSec(last)}", 12),
                U.Small(busy ? "Running…" : "Run now", () => { if (!busy) _ = RunRecipe(r); }));
        }, null, r.IsOn("on") ? "ok" : "")));

        u.Panel("What happened", $"last {log.Count}", p => p.Items(log, (i, l) =>
        {
            int sent = l.Num("sent");
            i.Item(RName(l.Txt("id")), l.Txt("msg"), null, null,
                sent > 0 ? U.Badge($"{sent}", "info") : null,
                U.M(AgoSec(l.Dbl("t")), 12));
        }, "Nothing yet — the first runs happen within a minute of switching them on."));

        ViewItDesk(u);
    }

    async Task ToggleRecipe(JsonNode r, bool next)
    {
        var id = r.Txt("id");
        _autoBusy = id; _autoNote = ""; Redraw();
        var (_, err, _) = await Api.Call("POST", $"/api/automations/{Uri.EscapeDataString(id)}", new JsonObject { ["on"] = next });
        _autoBusy = "";
        if (err != "") { _autoNote = err; Redraw(); return; }
        _ = Reload();
    }

    async Task RunRecipe(JsonNode r)
    {
        var id = r.Txt("id");
        _autoBusy = id; _autoNote = ""; Redraw();
        var (res, err, _) = await Api.Call("POST", $"/api/automations/{Uri.EscapeDataString(id)}/run", new JsonObject());
        _autoBusy = "";
        if (err != "") { _autoNote = err; Redraw(); return; }
        int sent = res.Num("sent");
        _autoNote = $"{r.Txt("name")}: {res.Txt("msg")}{(sent > 0 ? $" — sent to {sent} phone(s)" : "")}";
        _ = Reload();
    }

    void ViewItDesk(U u)
    {
        var d = D.GetValueOrDefault("desk");
        if (d == null) return;
        var purchases = d.Rows("purchases");
        var renewals = d.Rows("renewals");
        var worklog = d["worklog"];
        var wlLines = worklog.List("lines").Select(x => x?.ToString() ?? "").Where(x => x != "").ToList();

        u.Gap(8);
        u.H("IT desk", "The paperwork side of IT — requests waiting for approval, renewals coming up and today's activity. The automations above nudge you about them.");
        if (_deskErr != "") u.Note(_deskErr, "crit");

        u.Grid(300, new Control[]
        {
            u.PanelOf("Requests waiting for approval", $"{purchases.Count(x => x.Txt("status") == "waiting")} waiting", p =>
            {
                p.Items(purchases, (i, x) =>
                {
                    var id = x.Txt("id"); var item = x.Txt("item");
                    var sub = Fmt.Join(x.Txt("approver") is { Length: > 0 } ap ? "to " + ap : "", x.Txt("amount"), AgoSec(x.Dbl("sent")));
                    i.Item(item, sub, null, null,
                        U.Select(x.Txt("status", "waiting"), PurStatuses, st => _ = DeskCall(() => Api.Call("POST", $"/api/automations/desk/purchase/{Uri.EscapeDataString(id)}", new JsonObject { ["status"] = st })), 120),
                        U.Icon("lucide:x", $"Remove {item}", () => Ask("Remove purchase request", $"Remove “{item}”?", "Remove", () => DeskCall(() => Api.Call("DELETE", $"/api/automations/desk/purchase/{Uri.EscapeDataString(id)}"))), 30));
                }, "Nothing yet — add a request below (printer, Wi-Fi extender, NAS, licence, vendor invoice…).");

                p.Fields(_purF, F.Row(
                    F.Text("item", "", "", "What (e.g. Colour laser printer)"),
                    F.Text("approver", "", "", "Approver (e.g. CFO)"),
                    F.Text("amount", "", "", "Amount")));
                p.Add(U.Primary("Add", () =>
                {
                    var item = _purF.Txt("item").Trim();
                    if (item == "") return;
                    _ = DeskAddPurchase(new JsonObject
                    {
                        ["item"] = item,
                        ["approver"] = _purF.Txt("approver"),
                        ["amount"] = _purF.Txt("amount"),
                    });
                }, "lucide:plus"));
            }),
            u.PanelOf("Renewals & licences", $"{renewals.Count} tracked", p =>
            {
                p.Items(renewals, (i, x) =>
                {
                    var id = x.Txt("id"); var name = x.Txt("name"); var due = x.Txt("due");
                    int n = DaysUntil(due);
                    var dueLabel = n < 0 ? $"overdue {-n} d" : n == 0 ? "today" : $"in {n} d";
                    var dueTone = n < 0 ? "crit" : n <= 14 ? "warn" : "";
                    i.Item(name, Fmt.Join(due, x.Txt("owner"), x.Txt("cost")), null, null,
                        U.Badge(dueLabel, dueTone),
                        U.Icon("lucide:x", $"Remove {name}", () => Ask("Remove renewal", $"Remove “{name}”?", "Remove", () => DeskCall(() => Api.Call("DELETE", $"/api/automations/desk/renewal/{Uri.EscapeDataString(id)}"))), 30));
                }, "Add what expires: TallyPrime rental, SIM plans, domains, certificates, support contracts…");

                p.Fields(_renF, F.Row(
                    F.Text("name", "", "", "What (e.g. TallyPrime rental)"),
                    F.Date("due", "", ""),
                    F.Text("owner", "", "", "Owner")));
                p.Add(U.Primary("Add", () =>
                {
                    var name = _renF.Txt("name").Trim();
                    var due = _renF.Txt("due").Trim();
                    if (name == "" || due == "") return;
                    _ = DeskAddRenewal(new JsonObject
                    {
                        ["name"] = name,
                        ["due"] = due,
                        ["owner"] = _renF.Txt("owner"),
                        ["cost"] = "",
                    });
                }, "lucide:plus"));
            }),
            u.PanelOf("Today's work log", worklog.Txt("date"), p =>
            {
                if (wlLines.Count == 0)
                    p.Faint("Nothing recorded yet today. It fills in as you change things in the dashboard; paste it into the daily timesheet at the end of the day.");
                else foreach (var line in wlLines) p.Text("• " + line, 13);
            }, U.Small("Copy", () => Copy(worklog.Txt("text")), "lucide:copy")),
        });
    }

    async Task DeskCall(Func<Task<(JsonNode? data, string error, int status)>> fn)
    {
        _deskErr = "";
        var (_, err, _) = await fn();
        if (err != "") { _deskErr = err; Redraw(); return; }
        _ = Reload();
    }

    async Task DeskAddPurchase(JsonObject body)
    {
        _deskErr = "";
        var (_, err, _) = await Api.Call("POST", "/api/automations/desk/purchase", body);
        if (err != "") { _deskErr = err; Redraw(); return; }
        _purF.Clear();
        _ = Reload();
    }

    async Task DeskAddRenewal(JsonObject body)
    {
        _deskErr = "";
        var (_, err, _) = await Api.Call("POST", "/api/automations/desk/renewal", body);
        if (err != "") { _deskErr = err; Redraw(); return; }
        _renF.Clear();
        _ = Reload();
    }
}

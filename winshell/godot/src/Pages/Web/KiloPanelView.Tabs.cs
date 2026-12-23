// KILO assistant panel tabs: Tasks, Tickets, TicketView and Hub.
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

public partial class KiloPanelView
{
    // ---------- Tasks tab ----------
    void ViewTasks(U u)
    {
        var d = D["tasks"];
        if (d == null) { u.Faint("Loading your tasks…"); return; }
        var projects = d.Rows("projects");
        var all = d.Rows("tasks");
        var today = TodayIso();
        var rows = all.Where(t =>
            (_taskFilter == "all"
                || (_taskFilter == "today" && t.Txt("due").Length >= 10 && t.Txt("due")[..10] == today)
                || (_taskFilter == "late" && t.Txt("due").Length >= 10 && string.CompareOrdinal(t.Txt("due")[..10], today) < 0)
                || (_taskFilter == "high" && t.Num("priority") >= 3))
            && (_taskQ == "" || t.Txt("title").Contains(_taskQ, StringComparison.OrdinalIgnoreCase))).ToList();

        u.Bar(u.Search("task-q", "Search tasks…", _taskQ, s => { _taskQ = s; Redraw(); }, 180),
            U.Seg(_taskFilter, f => { _taskFilter = f; Redraw(); }, ("all", "All"), ("today", "Today"), ("late", "Late"), ("high", "High")));

        var addIn = Form.Box(new Field1("New task…", 13, _newTaskTitle));
        addIn.MaxLength = 250;
        addIn.SizeFlagsHorizontal = SizeFlags.ExpandFill;
        addIn.TextChanged += s => { _newTaskTitle = s; Keep("kilo-nt", addIn); };
        addIn.TextSubmitted += tx => { Unkeep("kilo-nt"); _ = AddTask(projects); };
        addIn.FocusExited += () => Unkeep("kilo-nt");
        Refocus("kilo-nt", addIn);

        var addRow = K.H(6);
        addRow.AddChild(addIn);
        addRow.AddChild(Form.DateBox(_newTaskDue, dt => { _newTaskDue = dt; }, 118));
        if (projects.Count > 1)
        {
            var opts = projects.Select(p => (p.Txt("id"), p.Txt("title"))).ToList();
            if (_newTaskProj == "") _newTaskProj = opts[0].Item1;
            addRow.AddChild(U.Select(_newTaskProj, opts, id => _newTaskProj = id, 120));
        }
        addRow.AddChild(U.Primary("Add", () => _ = AddTask(projects)));
        u.Add(addRow);

        if (rows.Count == 0)
            u.Empty(_taskFilter == "all" && _taskQ == "" ? "No open tasks. Enjoy the calm!" : "Nothing matches.");
        else
            u.Items(rows, (i, t) =>
            {
                var tid = t.Txt("id");
                var due = t.Txt("due");
                var dueShort = due.Length >= 10 ? due[..10] : "";
                bool late = dueShort != "" && string.CompareOrdinal(dueShort, today) < 0;
                var people = string.Join(", ", t.Rows("people").Select(p => p.Txt("name")));
                var sub = Fmt.Join(t.Txt("project"), dueShort != "" ? $"due {dueShort}" : "", t.Num("priority") >= 3 ? "high" : "", people);
                i.Item(t.Txt("title"), sub,
                    U.Icon("lucide:check", "Mark done", () => _ = Do($"/api/tasks/task/{tid}", new JsonObject { ["done"] = true }, "Done!"), 28),
                    () => EditTask(t),
                    late ? U.Badge("late", "crit") : null);
            });

        u.Add(U.Small("Open the full Boards page →", () => Go?.Invoke("/tasks")));
    }

    async Task AddTask(List<JsonNode> projects)
    {
        var title = _newTaskTitle.Trim();
        if (title == "") return;
        int projId = int.TryParse(_newTaskProj, out var pi) ? pi : projects.Count > 0 ? projects[0].Num("id") : 0;
        var body = new JsonObject
        {
            ["title"] = title,
            ["priority"] = 0,
            ["project_id"] = projId,
            ["due"] = _newTaskDue != "" ? _newTaskDue + "T17:00:00Z" : null,
        };
        if (await Do("/api/tasks/task", body, "Task added"))
        {
            _newTaskTitle = "";
            _newTaskDue = "";
            Redraw();
        }
    }

    void EditTask(JsonNode t)
    {
        var tid = t.Txt("id");
        var due = t.Txt("due");
        var dueShort = due.Length >= 10 ? due[..10] : "";
        var prioOpts = new[] { ("0", "None"), ("1", "Low"), ("2", "Medium"), ("3", "High"), ("4", "Urgent"), ("5", "DO NOW") };
        Form.Open("Edit task", new[]
        {
            F.Text("title", "Title", t.Txt("title")).Req(),
            F.Row(F.Date("due", "Due date", dueShort), F.Select("priority", "Priority", prioOpts, $"{t.Num("priority")}")),
            F.Text("assign", "Assign to (username)", ""),
        }, "Save", async v =>
        {
            var body = new JsonObject
            {
                ["title"] = v.Txt("title").Trim(),
                ["priority"] = int.TryParse(v.Txt("priority"), out var pr) ? pr : 0,
            };
            if (v.Txt("due") is { Length: > 0 } nd) body["due"] = nd + "T17:00:00Z";
            else body["clear_due"] = true;

            var err = await Send($"/api/tasks/task/{tid}", body, "Saved");
            if (err != "") return err;
            if (v.Txt("assign").Trim() is { Length: > 0 } uName)
            {
                var (_, ae, _) = await Api.Call("POST", $"/api/tasks/task/{tid}/assign", new JsonObject { ["username"] = uName });
                if (ae != "") return ae;
            }
            return "";
        }, 440);
    }

    // ---------- Tickets tab ----------
    void ViewTickets(U u)
    {
        var me = D["tixme"];
        var listNode = D["tixlist"];
        if (me == null || listNode == null) { u.Faint("Loading tickets…"); return; }

        if (_openTicketId > 0) { ViewTicketDetail(u, me); return; }

        var tickets = listNode.Rows("tickets");
        var shown = tickets.Where(t =>
        {
            var st = t.Txt("state");
            return _tixState == "all" || (_tixState == "active" ? st is not ("closed" or "merged" or "removed") : st == "closed");
        }).ToList();

        u.Bar(u.Search("tix-q", "Search tickets…", _tixQ, s => { _tixQ = s; _ = Reload(); }, 180),
            U.Seg(_tixState, s => { _tixState = s; Redraw(); }, ("active", "Active"), ("closed", "Closed"), ("all", "All")));

        if (me.IsOn("agent"))
            u.Add(U.Seg(_tixScope, s => { _tixScope = s; _ = Reload(); }, ("mine", "Mine"), ("open", "Open"), ("unassigned", "Unassigned"), ("all", "All")));

        if (!me.IsOn("readonly"))
            u.Add(U.Small("New ticket", NewTicket, "lucide:plus"));

        if (shown.Count == 0) u.Empty("No tickets here.");
        else u.Items(shown, (i, t) =>
        {
            int id = t.Num("id");
            i.Item(t.Txt("title"), Fmt.Join($"#{t.Txt("number")}", t.Txt("group"), t.Txt("owner")),
                null, () => { _openTicketId = id; _ = Reload(); }, U.Badge(t.Txt("state")));
        });

        u.Add(U.Small("Open the full Tickets page →", () => Go?.Invoke("/tickets")));
    }

    void NewTicket() => Form.Open("New ticket", new[]
    {
        F.Text("title", "What's the problem? (one line)", "", "Short summary").Req(),
        F.Area("body", "Details (optional)"),
    }, "Create ticket", async v =>
    {
        var title = v.Txt("title").Trim();
        if (title.Length < 3) return "Title must be at least 3 characters.";
        var body = v.Txt("body").Trim();
        var (r, err, _) = await Api.Call("POST", Tix("new"), new JsonObject
        {
            ["template"] = "chat",
            ["fields"] = new JsonObject(),
            ["title"] = title,
            ["body"] = body != "" ? body : title,
        });
        if (err != "") return err;
        Overlay.I.Toast("Ticket created");
        _openTicketId = r.Num("id");
        _ = Reload();
        return "";
    }, 440);

    void ViewTicketDetail(U u, JsonNode me)
    {
        var d = D["tixone"];
        if (d == null) { u.Faint("Loading…"); return; }
        var t = d["ticket"];
        var state = t.Txt("state");
        bool closed = state is "closed" or "merged";
        int id = _openTicketId;

        u.Row(U.Small("← Back", () => { _openTicketId = 0; Redraw(); }), U.Badge(state));
        u.Add(U.T(t.Txt("title"), 15, 700));
        u.Faint(Fmt.Join($"#{t.Txt("number")}", t.Txt("group"), t.Txt("owner") is { Length: > 0 } ow ? $"with {ow}" : ""));

        var acts = new List<Control?>();
        if (me.IsOn("agent") && !closed)
        {
            var opts = me.List("states").Select(x => x?.ToString() ?? "")
                .Where(s => s != "" && s is not ("merged" or "removed") && (s != "new" || state == "new"))
                .Select(s => (s, s)).ToList();
            if (opts.Count > 0)
                acts.Add(U.Select(state, opts, s => _ = Do(Tix($"t/{id}/update"), new JsonObject { ["state"] = s }, $"Status: {s}"), 140));
        }
        acts.Add(!closed
            ? U.Small("✓ Mark solved", () => _ = Do(Tix($"t/{id}/done"), new JsonObject(), "Done"))
            : U.Small("Reopen", () => _ = Do(Tix($"t/{id}/reopen"), new JsonObject(), "Done")));
        u.Row(acts.ToArray());

        var msgs = d.Rows("messages").Where(m => !m.IsOn("internal") || me.IsOn("agent")).ToList();
        u.Scroller(260, s =>
        {
            if (msgs.Count == 0) s.Faint("No messages yet.");
            foreach (var m in msgs)
                s.Add(s.Card(c => { c.Faint(m.Txt("from")); c.Text(m.Txt("text"), 13); }));
        });

        if (!closed && !me.IsOn("readonly"))
        {
            var rIn = Form.Box(new Field1("Write a reply…", 13, _tixReply));
            rIn.SizeFlagsHorizontal = SizeFlags.ExpandFill;
            rIn.TextChanged += s => { _tixReply = s; Keep("kilo-tr", rIn); };
            rIn.TextSubmitted += tx => { Unkeep("kilo-tr"); _ = SendTicketReply(id); };
            rIn.FocusExited += () => Unkeep("kilo-tr");
            Refocus("kilo-tr", rIn);
            var h = K.H(8);
            h.AddChild(rIn);
            h.AddChild(U.Primary(_tixReplyBusy ? "…" : "Send", () => _ = SendTicketReply(id), "", !_tixReplyBusy));
            u.Add(h);
        }
    }

    async Task SendTicketReply(int id)
    {
        if (_tixReplyBusy || string.IsNullOrWhiteSpace(_tixReply)) return;
        _tixReplyBusy = true; Redraw();
        try
        {
            if (await Do(Tix($"t/{id}/reply"), new JsonObject { ["body"] = _tixReply, ["internal"] = false }, "Reply sent"))
                _tixReply = "";
        }
        finally { _tixReplyBusy = false; Redraw(); }
    }

    // ---------- Hub tab ----------
    void ViewHub(U u)
    {
        var d = D["hub"];
        if (d == null) { u.Faint("Loading…"); return; }

        u.Bar(U.T($"{d.Num("points")} points", 18, 700),
            U.Small("Rewards", () => Go?.Invoke("/rewards")),
            U.Small("My progress", () => Go?.Invoke("/progress")));

        var all = d.Rows("achievements").Concat(d.Rows("badges")).ToList();
        u.H("Achievements");
        u.Grid(155, all.Select(a => u.Card(c =>
        {
            bool earned = a.IsOn("earned");
            int have = a.Num("have"), need = Math.Max(1, a.Num("need"));
            c.Row(U.T(a.Txt("icon"), 16), U.T(a.Txt("title"), 12.5f, 650));
            if (!earned) c.Add(U.Meter(100.0 * have / need, "accent", 5));
            c.Faint(earned ? "earned" : $"{have}/{need}");
        }, null, a.IsOn("earned") ? "ok" : "")), 8);

        if (d["featured"] is JsonObject feat)
        {
            u.H("Shout-out of the week");
            u.Item($"{feat.Txt("from")} → {feat.Txt("to")}", feat.Txt("message"));
        }

        u.H("What's going on");
        var news = d.Rows("news");
        if (news.Count == 0) u.Empty("No company news right now.");
        else u.Items(news, (i, n) =>
        {
            var lvl = n.Txt("level");
            i.Item(n.Txt("title"), Fmt.Day(n.Txt("at")), null, () => Go?.Invoke("/announcements"),
                lvl != "" && lvl != "info" ? U.Badge(lvl, "warn") : null);
        });

        var events = d.Rows("events");
        if (events.Count > 0)
        {
            u.H("Coming up");
            u.Items(events, (i, e) =>
            {
                int days = e.Num("in_days");
                var when = days == 0 ? "today" : days == 1 ? "tomorrow" : $"in {days} days";
                i.Item(e.Txt("title"), Fmt.Join(when, e.Txt("site")));
            });
        }
    }
}

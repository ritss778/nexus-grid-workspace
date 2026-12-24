// Tasks & boards (web: pages/Tasks.tsx): personal and shared Vikunja projects, lists and Kanban boards.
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

[Route("/tasks")]
public partial class TasksPage : Live
{
    protected override string Title => "Tasks & boards";
    protected override string HeadIcon => "lucide:layout-grid";

    static readonly string[] Pri = { "", "Low", "Medium", "High", "Urgent", "Critical" };

    int _pid;
    string _mode = "list", _smart = "all", _newTitle = "", _shareQ = "", _shareMsg = "";
    bool _showDone, _busy, _inited;
    List<JsonNode> _shareHits = new();
    double _shareWait = -1;

    protected override async Task Load()
    {
        if (!_inited)
        {
            _inited = true;
            if (int.TryParse(Q("p"), out var qp)) _pid = qp;
            if (Q("v") == "board") _mode = "board";
            if (Q("l") is { Length: > 0 } ql) _smart = ql;
        }
        await Get("ov", "/api/tasks/overview");
        if (_pid > 0) await Get("pd", $"/api/tasks/project/{_pid}", optional: true);
        else D.Remove("pd");
    }

    public override void _Process(double delta)
    {
        base._Process(delta);
        if (_shareWait < 0) return;
        _shareWait -= delta;
        if (_shareWait < 0) _ = SearchSharePeople(_shareQ.Trim());
    }

    async Task SearchSharePeople(string q)
    {
        if (q.Length < 2) { _shareHits.Clear(); Redraw(); return; }
        var r = await Api.Get("/api/tasks/people?q=" + Uri.EscapeDataString(q));
        if (_shareQ.Trim() != q) return;
        _shareHits = (r as JsonArray ?? new JsonArray()).Where(x => x != null).Select(x => x!).ToList();
        Redraw();
    }

    /// <summary>The day a task is due, on this person's clock (the server sends UTC).</summary>
    static string Day(JsonNode t) => Fmt.D(t.Txt("due"))?.ToString("yyyy-MM-dd") ?? "";
    static bool IsLate(JsonNode t)
    {
        if (t.IsOn("done")) return false;
        var dt = Fmt.D(t.Txt("due"));
        return dt != null && dt.Value < DateTime.Now;
    }

    static string DueTxt(string iso)
    {
        var dt = Fmt.D(iso);
        if (dt == null) return "";
        int days = (dt.Value.Date - DateTime.Today).Days;
        return days == 0 ? "Today" : days == 1 ? "Tomorrow" : days == -1 ? "Yesterday" : Fmt.Day(iso);
    }

    static string PriTone(int p) => p >= 5 ? "crit" : p >= 3 ? "warn" : "";

    protected override void View(U u)
    {
        var ov = D["ov"];
        var pd = _pid > 0 ? D["pd"] : null;
        var counts = ov?["counts"];
        int open = counts.Num("open"), late = counts.Num("late"), todayCnt = counts.Num("today");

        u.Header("Tasks & boards",
            pd != null ? pd.Txt("title") : $"{open} open · {late} overdue · {todayCnt} due today",
            "lucide:layout-grid",
            u.ViewMode("tasks", "list"),
            U.Btn("Open in Vikunja", () => Native.Launch.External(Env.App("tasks") + "/"), "lucide:external-link"));

        u.Cols(new[] { 230f, 728f },
            side => DrawSide(side, ov, open, late, todayCnt),
            main => DrawMain(main, ov, pd));
    }

    void DrawSide(U u, JsonNode? ov, int open, int late, int todayCnt)
    {
        var projects = ov.Rows("projects");
        var ids = projects.Select(p => p.Num("id")).ToHashSet();
        var roots = projects.Where(p => p.Num("parent") == 0 || !ids.Contains(p.Num("parent"))).ToList();

        u.Panel("", "", q =>
        {
            var box = K.V(2); var p = q.In(box); q.Add(box);
            p.NavRow("My tasks", $"{open}", _pid == 0 && _smart == "all", () => { _pid = 0; _smart = "all"; _ = Reload(); });
            p.NavRow("Due today", $"{todayCnt}", _pid == 0 && _smart == "today", () => { _pid = 0; _smart = "today"; _ = Reload(); });
            p.NavRow("Overdue", $"{late}", _pid == 0 && _smart == "late", () => { _pid = 0; _smart = "late"; _ = Reload(); });
            p.NavHead("Projects");
            void Tree(JsonNode proj, int depth)
            {
                int id = proj.Num("id"); p.NavRow(proj.Txt("title") + (proj.IsOn("mine") || proj.Txt("owner") == "" ? "" : $" · {proj.Txt("owner")}"), "", _pid == id, () => { _pid = id; _ = Reload(); }, "", depth * 14);
                foreach (var k in projects.Where(x => x.Num("parent") == id)) Tree(k, depth + 1);
            }
            foreach (var r in roots) Tree(r, 0);
            p.Gap(5); p.NavRow("＋ New project", "", false, OpenNewProject);
        });
    }

    void DrawMain(U u, JsonNode? ov, JsonNode? pd)
    {
        var addEd = Form.Box(new Field1(_pid > 0 ? $"Add a task to {pd.Txt("title", "this project")}…" : "Add a task to your Inbox…", 13.5f, _newTitle));
        addEd.MaxLength = 250;
        addEd.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        addEd.TextChanged += s => _newTitle = s;
        addEd.TextSubmitted += t => { _ = AddTask(ov); };
        foreach (var st in new[] { "normal", "focus" }) addEd.AddThemeStyleboxOverride(st, K.Box(P.Card, 16, st == "focus" ? P.Accent : P.Line, 1, 16, 10)); addEd.CustomMinimumSize = new Vector2(0, 42);
        u.Add(K.Panel(Parts.GlassBox(12, 10, 10), U.Side(8, (addEd, 1), (U.Primary(_busy ? "Adding…" : "Add", () => _ = AddTask(ov), "", !_busy), 0))));

        if (_pid == 0)
        {
            var todayIso = Fmt.Iso(DateTime.Today);
            var tasks = ov.Rows("tasks");
            var smartList = tasks.Where(t => _smart == "late" ? IsLate(t) : _smart == "today" ? Day(t) == todayIso : true).ToList();
            if (smartList.Count == 0)
            {
                u.Panel("", "", p => p.Empty("Nothing here. Add a task above — or enjoy the quiet."));
                return;
            }
            if (_smart == "all")
            {
                var groups = new[]
                {
                    ("Overdue", smartList.Where(IsLate).ToList()),
                    ("Today", smartList.Where(t => !IsLate(t) && Day(t) == todayIso).ToList()),
                    ("Upcoming", smartList.Where(t => !IsLate(t) && Day(t) is { Length: 10 } d && string.CompareOrdinal(d, todayIso) > 0).ToList()),
                    ("No date", smartList.Where(t => t.Txt("due") == "").ToList()),
                };
                foreach (var (g, list) in groups)
                {
                    if (list.Count == 0) continue;
                    u.Panel(g, $"{list.Count}", p => p.Items(list, (i, t) => DrawTaskRow(i, t, true)));
                }
            }
            else
            {
                u.Panel(_smart == "late" ? "Overdue" : "Due today", $"{smartList.Count}",
                    p => p.Items(smartList, (i, t) => DrawTaskRow(i, t, true)));
            }
            return;
        }

        if (pd == null) { u.Empty("Loading project…"); return; }

        u.Bar(
            U.Seg(_mode, m => { _mode = m; Redraw(); }, ("list", "List"), ("board", "Board")),
            U.Switch(_showDone, v => { _showDone = v; Redraw(); }),
            U.M("Show completed"));

        if (_mode == "list")
        {
            var openTasks = pd.Rows("tasks").Where(t => !t.IsOn("done")).ToList();
            var doneTasks = pd.Rows("tasks").Where(t => t.IsOn("done")).ToList();
            var shown = _showDone ? openTasks.Concat(doneTasks).ToList() : openTasks;
            u.Panel("", "", p => p.Items(shown, (i, t) => DrawTaskRow(i, t, false), "No open tasks in this project."));
        }
        else
        {
            var buckets = pd.Rows("buckets");
            int viewId = pd.Num("view");
            u.Board(buckets.Select(b =>
            {
                var bt = b.Rows("tasks");
                var visible = bt.Where(t => _showDone || !t.IsOn("done")).ToList();
                return (b.Txt("title"), $"{bt.Count}", (Action<U>)(col =>
                {
                    foreach (var t in visible)
                    {
                        var task = t;
                        int tid = task.Num("id");
                        int curB = b.Num("id");
                        Hit? mvBtn = null;
                        mvBtn = U.Small("Move to…", () =>
                        {
                            var menu = buckets
                                .Where(x => x.Num("id") != curB)
                                .Select(x =>
                                {
                                    int targetId = x.Num("id");
                                    return ("lucide:arrow-right", x.Txt("title"), (Action?)(() => _ = SaveTask(tid, new JsonObject { ["bucket_id"] = targetId, ["view"] = viewId })), false);
                                });
                            Overlay.I.Menu("move-task", mvBtn!, menu, 180);
                        });
                        col.Add(col.Card(c =>
                        {
                            c.Text(task.Txt("title"), 13.5f, 600);
                            int pri = task.Num("priority");
                            var due = task.Txt("due");
                            c.Row(
                                pri >= 3 && pri < Pri.Length ? U.Badge(Pri[pri], PriTone(pri)) : null,
                                due != "" ? U.Badge(DueTxt(due), IsLate(task) ? "crit" : "") : null,
                                mvBtn);
                        }, () => OpenTaskDrawer(task)));
                    }
                }));
            }));
        }

        DrawShare(u, pd);
    }

    void DrawTaskRow(U u, JsonNode t, bool showProj)
    {
        int id = t.Num("id");
        bool done = t.IsOn("done");
        int pri = t.Num("priority");
        var due = t.Txt("due");
        var desc = t.Txt("desc");
        var sub = desc != "" ? desc.Split('\n')[0] : "";
        if (sub.Length > 90) sub = sub[..90];

        var right = new List<Control?>();
        if (pri >= 3 && pri < Pri.Length) right.Add(U.Badge(Pri[pri], PriTone(pri)));
        foreach (var l in t.Rows("labels")) right.Add(U.Badge(l.Txt("title")));
        if (showProj && t.Txt("project") != "") right.Add(U.Badge(t.Txt("project")));
        if (due != "") right.Add(U.Badge(DueTxt(due), IsLate(t) ? "crit" : ""));

        u.Item(t.Txt("title"), sub,
            U.Switch(done, v => _ = SaveTask(id, new JsonObject { ["done"] = v })),
            () => OpenTaskDrawer(t),
            right.ToArray());
    }

    void DrawShare(U u, JsonNode pd)
    {
        var shared = pd.Rows("shared");
        u.Panel("Shared with", shared.Count > 0 ? $"{shared.Count}" : "only you", p =>
        {
            if (shared.Count > 0)
            {
                p.Row(shared.Select(s =>
                {
                    int r = s.Num("right");
                    var role = r == 0 ? "can view" : r == 1 ? "can edit" : "admin";
                    return U.Badge($"{s.Txt("name")} ({role})");
                }).ToArray());
            }
            var sEd = Form.Box(new Field1("Add a person…", 13.5f, _shareQ));
            sEd.TextChanged += s =>
            {
                _shareQ = s;
                _shareWait = s.Trim().Length < 2 ? -1 : 0.25;
                if (_shareWait < 0) { _shareHits.Clear(); Redraw(); }
            };
            p.Add(sEd);
            foreach (var h in _shareHits)
            {
                var uname = h.Txt("username");
                var name = h.Txt("name");
                p.Item(name, h.Txt("title") is { Length: > 0 } tl ? tl : uname, null, null,
                    U.Small("View", () => _ = ShareWith(uname, name, 0)),
                    U.Small("Edit", () => _ = ShareWith(uname, name, 1), "", "primary"));
            }
            if (_shareMsg != "") p.Faint(_shareMsg);
        });
    }

    async Task ShareWith(string username, string name, int right)
    {
        var ok = await Do($"/api/tasks/project/{_pid}/share", new JsonObject { ["username"] = username, ["right"] = right }, $"Shared with {name}.");
        if (ok) { _shareQ = ""; _shareHits.Clear(); _shareMsg = $"Shared with {name}."; Redraw(); }
    }

    async Task AddTask(JsonNode? ov)
    {
        if (_busy || _newTitle.Trim() == "") return;
        int projId = _pid > 0 ? _pid : ov.Rows("projects").FirstOrDefault().Num("id");
        if (projId <= 0) return;
        _busy = true;
        Redraw();
        var ok = await Do("/api/tasks/task", new JsonObject { ["project_id"] = projId, ["title"] = _newTitle.Trim() }, "Task added");
        _busy = false;
        if (ok) _newTitle = "";
        Redraw();
    }

    async Task SaveTask(int id, JsonObject body)
    {
        await Do($"/api/tasks/task/{id}", body, "");
    }

    void OpenNewProject()
    {
        Form.Open("New project", new[]
        {
            F.Text("title", "Name of the new project", "", "Project name…").Req(),
        }, "Create", async v =>
        {
            var (res, err, _) = await Api.Call("POST", "/api/tasks/project", new JsonObject { ["title"] = v.Txt("title").Trim() });
            if (err != "") return err;
            LastReply = res;
            Overlay.I.Toast("Project created");
            int newId = res.Num("id");
            if (newId > 0) _pid = newId;
            if (IsInstanceValid(this)) _ = Reload();
            return "";
        }, 420);
    }

    void OpenTaskDrawer(JsonNode t)
    {
        int id = t.Num("id");
        bool done = t.IsOn("done");
        var dueRaw = t.Txt("due");
        var dueDate = Day(t);
        var st = new JsonObject
        {
            ["title"] = t.Txt("title"),
            ["desc"] = t.Txt("desc"),
            ["due"] = dueDate,
            ["priority"] = t.Num("priority").ToString(),
        };
        bool aiBusy = false;
        Action redraw = () => { };

        async Task RunAi(string mode)
        {
            if (aiBusy || st.Txt("desc").Trim().Length < 3) return;
            aiBusy = true;
            redraw();
            var (r, err, _) = await Api.Call("POST", "/api/tasks/assist", new JsonObject { ["text"] = st.Txt("desc"), ["mode"] = mode });
            aiBusy = false;
            if (err != "") Overlay.I.Toast(err, true);
            else if (r.Txt("text") is { Length: > 0 } txt) st["desc"] = txt;
            redraw();
        }

        async Task SaveDrawer()
        {
            var title = st.Txt("title").Trim();
            if (title == "") return;
            var body = new JsonObject
            {
                ["title"] = title,
                ["desc"] = st.Txt("desc"),
                ["priority"] = int.TryParse(st.Txt("priority"), out var pr) ? pr : 0,
            };
            var d = st.Txt("due");
            if (d != "")
            {
// the same day keeps its time; another day keeps the time of day, or means the end of that day
                var old = Fmt.D(dueRaw); body["due"] = d == dueDate ? dueRaw : ((Fmt.D(d) ?? DateTime.Today).Date + (old?.TimeOfDay ?? new TimeSpan(23, 59, 0))).ToUniversalTime().ToString("o");
            }
            else if (dueRaw != "")
            {
                body["clear_due"] = true;
            }
            if (await Do($"/api/tasks/task/{id}", body, "Saved")) CloseDrawer();
        }

        var priOpts = Pri.Select((p, i) => (i.ToString(), p == "" ? "None" : p)).ToList();
        var people = t.Rows("people");

        redraw = Drawer($"Task {t.Txt("ref")}", "", p =>
        {
            p.H("Title");
            var titleEd = Form.Box(new Field1("Title", 14, st.Txt("title")));
            titleEd.MaxLength = 250;
            titleEd.TextChanged += s => st["title"] = s;
            p.Add(titleEd);

            p.H("Notes");
            var descEd = new TextEdit
            {
                Text = st.Txt("desc"),
                WrapMode = TextEdit.LineWrappingMode.Boundary,
                CustomMinimumSize = new Vector2(0, 140),
            };
            Form.Style(descEd);
            descEd.TextChanged += () =>
            {
                var txt = descEd.Text;
                if (txt.Length > 8000) txt = txt[..8000];
                st["desc"] = txt;
            };
            p.Add(descEd);

            p.Row(
                U.M("Tidy with AI:"),
                U.Small(aiBusy ? "…" : "Make clearer", () => _ = RunAi("clear")),
                U.Small(aiBusy ? "…" : "Steps", () => _ = RunAi("steps")),
                U.Small(aiBusy ? "…" : "Shorter", () => _ = RunAi("short")));

            p.Cols(new[] { 1f, 1f },
                l =>
                {
                    l.H("Due");
                    l.Add(Form.DateBox(st.Txt("due"), v => { st["due"] = v; redraw(); }, 140));
                },
                r =>
                {
                    r.H("Priority");
                    r.Add(U.Select(st.Txt("priority"), priOpts, v => { st["priority"] = v; redraw(); }, 140));
                });

            if (people.Count > 0)
                p.Faint("Assigned: " + string.Join(", ", people.Select(x => x.Txt("name"))));
        }, 520,
            U.Primary("Save", () => _ = SaveDrawer()),
            U.Btn(done ? "Reopen" : "Mark done", async () => { if (await SaveTaskAndClose(id, !done)) CloseDrawer(); }),
            U.Btn("Delete", () => Ask("Delete task", "Delete this task?", "Delete", async () =>
            {
                if (await Do($"/api/tasks/task/{id}", null, "Deleted", "DELETE")) CloseDrawer();
            }), "", "danger"));
    }

    async Task<bool> SaveTaskAndClose(int id, bool nextDone) =>
        await Do($"/api/tasks/task/{id}", new JsonObject { ["done"] = nextDone }, nextDone ? "Marked done" : "Reopened");
}

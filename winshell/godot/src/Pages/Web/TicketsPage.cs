// Tickets & tasks (web: pages/Tickets.tsx): Ticket system (Zammad) bridge with Tickets, Tasks and Insights tabs.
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

[Route("/tickets", Area = "tab:tickets")]
public partial class TicketsPage : Live
{
    protected override string Title => "Tickets & tasks";
    protected override string HeadIcon => "lucide:ticket";

    static string T(string p) => $"/svc/tickets/api/{p}";

    static string StateTone(string s) => s switch
    {
        "new" => "info",
        "open" => "warn",
        "closed" => "ok",
        _ => "",
    };

    string _tab = "tickets";
    string _scope = "";
    string _state = "active";
    string _q = "";
    int _selId;
    string _reply = "";
    bool _internal;
    bool _replyBusy;
    string _taskShow = "open";
    int _days = 30;
    bool _inited;
    List<JsonNode>? _peopleCache;

    protected override async Task Load()
    {
        if (!_inited)
        {
            _inited = true;
            var qv = Q("v");
            if (qv is "tickets" or "tasks" or "insights") _tab = qv;
            if (int.TryParse(Q("t"), out var qt) && qt > 0) _selId = qt;
        }

        var me = await Get("me", T("me"));
        if (_scope == "" && me != null) _scope = me.IsOn("agent") ? "open" : "mine";

        if (_tab == "tickets")
        {
            var url = T($"list?scope={_scope}" + (_q != "" ? $"&q={Uri.EscapeDataString(_q)}" : ""));
            await Get("list", url, optional: true);
            if (_selId > 0) await Get("thread", T($"t/{_selId}"), optional: true);
            else D.Remove("thread");
        }
        else if (_tab == "tasks")
        {
            await Get("tasks", T("tasks"), optional: true);
        }
        else if (_tab == "insights")
        {
            await Get("charts", T($"charts?days={_days}"), optional: true);
        }
    }

    protected override void View(U u)
    {
        var me = D["me"];
        u.Header("Tickets & tasks",
            "Ticket system — ask IT or HR for anything, and keep track of tasks",
            "lucide:ticket",
            me != null ? U.Btn("Send a task", () => _ = OpenNewTask(me, Q("to")), "lucide:send") : null,
            me != null ? U.Primary("New ticket", () => _ = OpenNewTicket(me), "lucide:plus") : null);

        u.Add(U.Pills(_tab, t => { _tab = t; _ = Reload(); }, true,
            ("tickets", "Tickets", "lucide:ticket"),
            ("tasks", "Tasks", "lucide:list-checks"),
            ("insights", "Insights", "lucide:activity")));

        if (me == null) return;
        if (!me.IsOn("ok"))
        {
            u.Empty(me.Txt("error", "The ticket system is not reachable right now."), "", "lucide:ticket",
                U.Small("Retry", () => _ = Reload(), "lucide:refresh-cw"));
            return;
        }

        if (_tab == "tickets") DrawTicketBoard(u, me);
        else if (_tab == "tasks") DrawTaskBoard(u);
        else DrawInsights(u);
    }

    void DrawTicketBoard(U u, JsonNode me)
    {
        bool agent = me.IsOn("agent");
        var list = D["list"].Rows("tickets");
        var shown = list.Where(t =>
        {
            var st = t.Txt("state");
            if (_state == "all") return true;
            if (_state == "active") return st is not ("closed" or "merged" or "removed");
            return st == "closed";
        }).ToList();

        float hgt = U.Room(274);
        var lp = K.V(0); var bar = K.Panel(K.Box(Tokens.With(P.Bg2, 0.92f), 12, P.Line, 1, 12, 10), U.Side(8, (u.Search("q", "Search tickets…", _q, s => { _q = s; _ = Reload(); }, 120), 1), (u.ViewMode("tickets", "list"), 0))); lp.AddChild(bar);
        var filters = K.H(8); if (agent) filters.AddChild(U.Seg(_scope, s => { _scope = s; _ = Reload(); }, ("mine", "Mine"), ("open", "Open"), ("unassigned", "New"), ("all", "All")));
        filters.AddChild(U.Seg(_state, s => { _state = s; Redraw(); }, ("active", "Active"), ("closed", "Closed"), ("all", "All"))); lp.AddChild(K.Pad(12, 6, 12, 8, filters));
        var items = K.V(6); var li = u.In(items, true); lp.AddChild(new Scroll(K.Pad(8, 0, 8, 8, items)));
        if (shown.Count == 0) li.EmptyBox("No tickets here.");
        foreach (var t in shown)
        {
            int id = t.Num("id"); var st = t.Txt("state"); var owner = t.Txt("owner"); var pri = t.Txt("priority"); bool on = id == _selId;
            var h = new Hit { Normal = K.Box(on ? Tokens.With(P.Accent, 0.16f) : P.CardSoft, 14, on ? P.Accent : P.Line), Hover = K.Box(on ? Tokens.With(P.Accent, 0.2f) : P.CardSoft, 14, P.LineHi), Click = () => { _selId = id; _reply = ""; _internal = false; _ = Reload(); } };
            var v = K.V(5); var top = K.H(8); top.AddChild(K.Text(t.Txt("title"), 14, P.Text, 650).Ellipsis()); if (pri != "" && !pri.StartsWith("2")) top.AddChild(U.Badge(pri, "warn")); top.AddChild(U.Badge(st, StateTone(st))); v.AddChild(top);
            v.AddChild(K.Text(Fmt.Join($"#{t.Txt("number")}", t.Txt("customer") + (owner != "" ? $" → {owner}" : ""), Fmt.Ago(t.Txt("updated")), t.Txt("group")), 11.5f, P.Muted).Ellipsis()); h.AddChild(K.Pad(12, 10, 12, 10, v)); items.AddChild(h);
        }
        var left = K.Panel(Parts.GlassBox(12), lp); left.CustomMinimumSize = new Vector2(0, hgt); left.ClipContents = true;
        var rv = K.V(10); var right = u.In(rv, true); Control rc;
        if (_selId > 0) { DrawThread(right, me); rc = new Scroll(K.Pad(16, 14, 16, 16, rv)); }
        else { right.EmptyBox("Pick a ticket to read the conversation, or start a new one.", "lucide:message-square"); rv.CustomMinimumSize = new Vector2(428, 0); var cc = new CenterContainer { MouseFilter = MouseFilterEnum.Ignore }; cc.AddChild(rv); rc = cc; }
        var rp = K.Panel(Parts.GlassBox(12), rc); rp.CustomMinimumSize = new Vector2(0, hgt); rp.ClipContents = true;
        var cols = new Columns2(new[] { 400f, 550f }, 12); cols.AddChild(left); cols.AddChild(rp); u.Add(cols);
    }

    void DrawThread(U u, JsonNode me)
    {
        var d = D["thread"];
        var t = d?["ticket"];
        if (t == null)
        {
            u.Empty("Loading ticket…");
            return;
        }

        int id = t.Num("id");
        var st = t.Txt("state");
        bool closed = st is "closed" or "merged";
        bool agent = me.IsOn("agent");
        var meName = me.Txt("name").ToLowerInvariant();
        var states = me.List("states").Select(x => x?.ToString() ?? "")
            .Where(s => s != "" && s is not ("merged" or "removed") && (s != "new" || st == "new"))
            .Select(s => (s, s)).ToList();

        var owner = t.Txt("owner");
        var sub = $"#{t.Txt("number")} · {t.Txt("group")} · opened {Fmt.Ago(t.Txt("created"))} by {t.Txt("customer")}" + (owner != "" ? $" · with {owner}" : "");

        u.Panel(t.Txt("title"), sub, p =>
        {
            var topActs = new List<Control?>
            {
                U.Small("Back", () => { _selId = 0; Redraw(); }, "lucide:arrow-left"),
                U.Badge(st, StateTone(st)),
            };
            if (agent && !closed && states.Count > 0)
            {
                topActs.Add(U.Select(st, states, next =>
                    _ = Do(T($"t/{id}/update"), new JsonObject { ["state"] = next }, $"Status: {next}"), 140));
            }
            topActs.Add(!closed
                ? U.Small("Mark solved", () => _ = Do(T($"t/{id}/done"), new JsonObject(), "Done"), "lucide:check")
                : U.Small("Reopen", () => _ = Do(T($"t/{id}/reopen"), new JsonObject(), "Done")));
            p.Row(topActs.ToArray());

            foreach (var m in d.Rows("messages"))
            {
                var fromRaw = m.Txt("from");
                var fromName = System.Text.RegularExpressions.Regex.Replace(fromRaw, "<.*>", "").Trim();
                bool isInternal = m.IsOn("internal");
                bool mine = (meName != "" && fromRaw.ToLowerInvariant().Contains(meName)) || (m.Txt("sender") == "Customer" && !agent);
                var text = m.Txt("text");

                p.Add(p.Card(c =>
                {
                    c.Bar(
                        U.T(fromName, 13, 650),
                        isInternal ? U.Badge("internal note", "warn") : null,
                        mine && !isInternal ? U.Badge("You", "info") : null,
                        U.M(Fmt.When(m.Txt("time")), 11.5f));
                    if (text != "")
                    {
                        c.Text(text, 13.5f);
                        c.Translate(text);
                    }
                    var files = m.Rows("files");
                    if (files.Count > 0)
                    {
                        c.Row(files.Select(f =>
                        {
                            var fUrl = f.Txt("url");
                            if (fUrl.StartsWith("/tickets/")) fUrl = fUrl["/tickets/".Length..];
                            var fName = f.Txt("name");
                            return U.Small(fName, () => _ = Download($"/svc/tickets/{fUrl}", fName), "lucide:paperclip");
                        }).ToArray());
                    }
                }, null, isInternal ? "warn" : mine ? "info" : ""));
            }

            if (!me.IsOn("readonly"))
            {
                var ed = new TextEdit
                {
                    Text = _reply,
                    PlaceholderText = closed ? "Write to reopen this ticket…" : "Write a reply…",
                    WrapMode = TextEdit.LineWrappingMode.Boundary,
                    CustomMinimumSize = new Vector2(0, 88),
                };
                Form.Style(ed);
                ed.TextChanged += () => _reply = ed.Text;
                p.Add(ed);

                p.Bar(
                    agent
                        ? K.H(8).Also(h =>
                        {
                            h.AddChild(U.Switch(_internal, v => { _internal = v; Redraw(); }));
                            h.AddChild(U.M("Internal note (only IT sees it)", 12.5f));
                        })
                        : U.M("", 12),
                    U.Primary(_replyBusy ? "Sending…" : "Send", () => _ = SendReply(id), "lucide:send", !_replyBusy));
            }
        });
    }

    async Task SendReply(int id)
    {
        if (_replyBusy || _reply.Trim() == "") return;
        _replyBusy = true;
        Redraw();
        var ok = await Do(T($"t/{id}/reply"), new JsonObject { ["body"] = _reply, ["internal"] = _internal }, "Reply sent");
        _replyBusy = false;
        if (ok) _reply = "";
        Redraw();
    }

    void DrawTaskBoard(U u)
    {
        var d = D["tasks"];
        if (d == null) { u.Empty("Loading tasks…"); return; }

        bool Match(JsonNode t)
        {
            bool isDone = t.IsOn("done") || (t["done"] is JsonValue dv && dv.ToString() != "" && dv.ToString() != "false");
            return _taskShow == "all" || (_taskShow == "open" ? !isDone : isDone);
        }

        var mine = d.Rows("mine").Where(Match).ToList();
        var sent = d.Rows("sent").Where(Match).ToList();

        u.Add(U.Seg(_taskShow, s => { _taskShow = s; Redraw(); }, ("open", "To do"), ("done", "Done"), ("all", "All")));

        void DrawCol(U col, string title, List<JsonNode> list, bool isMine)
        {
            col.Panel(title, $"{list.Count}", p => p.Items(list, (i, t) =>
            {
                int id = t.Num("id");
                bool isDone = t.IsOn("done") || (t["done"] is JsonValue dv && dv.ToString() != "" && dv.ToString() != "false");
                bool overdue = t.IsOn("overdue");
                var cl = t.Rows("checklist");
                var sub = Fmt.Join(
                    isMine ? $"from {t.Txt("by_name")}" : $"to {t.Txt("to_name")}",
                    t.Txt("due") is { Length: > 0 } due ? $"due {due}" : "",
                    isDone && t.Txt("done_by_name") is { Length: > 0 } db ? $"done by {db}" : "",
                    cl.Count > 0 ? $"{cl.Count(c => c.IsOn("done"))}/{cl.Count} steps" : "");

                i.Item(t.Txt("title"), sub,
                    U.Switch(isDone, v => _ = Do(T($"t/{id}/{(v ? "done" : "reopen")}"),
                        v ? new JsonObject { ["close"] = true } : new JsonObject(),
                        v ? "Marked done" : "Reopened")),
                    null,
                    t.IsOn("new") ? U.Badge("new", "info") : null,
                    overdue ? U.Badge("late", "crit") : null);
            }, "Nothing here."));
        }

        u.Cols(new[] { 1f, 1f },
            l => DrawCol(l, "For me", mine, true),
            r => DrawCol(r, "I sent", sent, false));
    }

    static string DurH(JsonNode? n, string key)
    {
        if (n?[key] == null) return "—";
        double v = n.Dbl(key);
        if (v < 1) return $"{(int)Math.Round(v * 60)} min";
        if (v < 48) return $"{v:0.0} h";
        return $"{(int)Math.Round(v / 24)} d";
    }

    void DrawInsights(U u)
    {
        u.Add(U.Seg(_days.ToString(), s => { _days = int.Parse(s); _ = Reload(); },
            ("7", "7 days"), ("30", "30 days"), ("90", "90 days"), ("180", "180 days")));

        var c = D["charts"];
        if (c == null) { u.Empty("Loading insights…"); return; }

        var kpi = c["kpi"];
        int open = kpi.Num("open"), unassigned = kpi.Num("unassigned"), tOver = kpi.Num("tasks_overdue");
        u.Tiles(
            ("Open now", Fmt.N(open), open > 0 ? "warn" : "ok", ""),
            ($"Created · {_days} d", Fmt.N(kpi.Num("created")), "info", ""),
            ($"Closed · {_days} d", Fmt.N(kpi.Num("closed")), "ok", ""),
            ("Unassigned", Fmt.N(unassigned), unassigned > 0 ? "warn" : "", ""),
            ("Median first reply", DurH(kpi, "median_first_response_h"), "", ""),
            ("Median time to solve", DurH(kpi, "median_resolution_h"), "", ""),
            ("Tasks open", Fmt.N(kpi.Num("tasks_open")), "", ""),
            ("Tasks overdue", Fmt.N(tOver), tOver > 0 ? "crit" : "", ""),
            ("Tasks done", Fmt.N(kpi.Num("tasks_done")), "ok", ""));

        var span = c.List("span").Select(x => { var s = x?.ToString() ?? ""; return s.Length >= 5 ? s[5..] : s; }).ToArray();
        var created = c.List("created").Select(x => x is JsonValue jv && jv.TryGetValue<double>(out var v) ? v : 0).ToArray();
        var closed = c.List("closed").Select(x => x is JsonValue jv && jv.TryGetValue<double>(out var v) ? v : 0).ToArray();
        var backlog = c.List("backlog").Select(x => x is JsonValue jv && jv.TryGetValue<double>(out var v) ? v : 0).ToArray();

        u.Panel("Created, closed and backlog", "created vs closed", p =>
            p.Chart(ChartKind.Columns, span, new[] { ("Created", created), ("Closed", closed) }, 200));
        u.Panel("Backlog trend", "still open", p =>
            p.Chart(ChartKind.Line, span, new[] { ("Still open", backlog) }, 150));

        static List<(string label, double value, string right)> Pairs(JsonNode? node, string key) =>
            node.List(key).OfType<JsonArray>().Where(a => a.Count >= 2).Take(10)
                .Select(a => (a[0]?.ToString() is { Length: > 0 } l ? l : "—", a[1] is JsonValue jv && jv.TryGetValue<double>(out var d) ? d : 0, ""))
                .ToList();

        u.Grid(300, new Control[]
        {
            u.PanelOf("By team", "", p => p.Bars(Pairs(c, "by_group"))),
            u.PanelOf("Handled by", "", p => p.Bars(Pairs(c, "by_owner"))),
            u.PanelOf("Asked by", "", p => p.Bars(Pairs(c, "by_customer"))),
            u.PanelOf("By state", "", p => p.Bars(Pairs(c, "by_state"))),
            u.PanelOf("By priority", "", p => p.Bars(Pairs(c, "by_priority"))),
            u.PanelOf("Tasks done by", "", p => p.Bars(Pairs(c, "tasks_done"))),
        });
    }
}

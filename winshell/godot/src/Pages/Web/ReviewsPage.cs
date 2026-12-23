// Performance reviews (web: pages/Reviews.tsx): self-review, line manager's part, and HR cycle management.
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

[Route("/reviews")]
public partial class ReviewsPage : Live
{
    protected override string Title => "Reviews";
    protected override string HeadIcon => "lucide:star";

    static readonly (string key, string q, string hint)[] Questions =
    {
        ("achievements", "What went well this period?", "Results, projects, things you're proud of"),
        ("improve", "What could have gone better?", "And what would help you next time"),
        ("next_goals", "What do you want to focus on next?", "Goals, skills to learn, support you need"),
    };

    static (string key, string label)[] Divs => Site.Divisions;

    static string DivName(string d) => Divs.FirstOrDefault(x => x.key == d).label ?? (string.IsNullOrEmpty(d) ? "Whole group" : d);

    string _tab = "mine";
    bool _hrForbidden;
    readonly Dictionary<int, JsonObject> _drafts = new();

    protected override async Task Load()
    {
        await Get("d", "/api/reviews");
        if (D.TryGetValue("d", out var d) && d.IsOn("is_hr"))
        {
            var (hr, err, st) = await Api.Call("GET", "/api/reviews/hr");
            _hrForbidden = st == 403;
            if (err == "") D["hr"] = hr;
        }
    }

    static Control StatusBadge(JsonNode r, bool forManager)
    {
        bool mDone = r is JsonObject ro && ro["manager_done"] is JsonValue mv && mv.ToString() != "" && mv.ToString() != "false"
                     || r.IsOn("manager_done") || r.Txt("manager_done") is { Length: > 0 } md && md != "false";
        bool sDone = r.IsOn("self_done") || r.Txt("self_done") is { Length: > 0 } sd && sd != "false";
        if (mDone) return U.Badge("Done", "ok");
        if (sDone) return U.Badge(forManager ? "Your turn" : "With manager", forManager ? "warn" : "info");
        return U.Badge(forManager ? "Waiting for them" : "Not started", forManager ? "info" : "warn");
    }

    static Control StarRow(int value, string label, Action<int>? onChange = null)
    {
        var h = K.H(4);
        for (int i = 1; i <= 5; i++)
        {
            int n = i;
            bool on = n <= value;
            var fg = on ? Tokens.Hex("#ffd60a") : Tokens.P.Muted;
            if (onChange == null)
            {
                h.AddChild(K.Text("★", 18, fg, 700));
            }
            else
            {
                var btn = new Hit
                {
                    Normal = K.Box(Colors.Transparent, 6),
                    Hover = K.Box(Tokens.P.CardSoft, 6),
                    Tip = $"{label}: {n} of 5",
                    Click = () => onChange(n),
                };
                btn.AddChild(K.Pad(5, 2, 5, 2, K.Text("★", 20, fg, 700)));
                h.AddChild(btn);
            }
        }
        if (value == 0 && onChange == null) h.AddChild(U.M("not given", 12));
        return h;
    }

    static void DrawReadOnly(U u, JsonNode r, bool hideManagerDone = false)
    {
        foreach (var (k, q, _) in Questions)
        {
            u.H(q);
            u.Text(r.Txt(k) is { Length: > 0 } val ? val : "—");
        }
        u.H("Own rating");
        u.Add(StarRow(r.Num("self_rating"), "Own rating"));

        var mDone = !hideManagerDone && (r.IsOn("manager_done") || r.Txt("manager_done") is { Length: > 0 } md && md != "false");
        var sDone = r.IsOn("self_done") || r.Txt("self_done") is { Length: > 0 } sd && sd != "false";
        if (mDone)
        {
            var mName = r.Txt("manager_name");
            u.Panel(mName != "" ? $"Manager's comments · {mName}" : "Manager's comments", "", p =>
            {
                p.Add(StarRow(r.Num("manager_rating"), "Manager's rating"));
                p.Text(r.Txt("manager_comments") is { Length: > 0 } mc ? mc : "—");
            });
        }
        else if (sDone)
        {
            u.Note($"Submitted {Fmt.Full(r.Txt("self_done"))}. Waiting for the manager's comments.", "info");
        }
    }

    protected override void View(U u)
    {
        var d = D["d"];
        var mine = d.Rows("mine");
        var team = d.Rows("team");
        bool isMgr = d.IsOn("is_manager");
        bool isHr = d.IsOn("is_hr");

        u.Header("Reviews", "Your performance review: what went well, what's next, and your manager's view.", "lucide:star");

        var tabs = new List<(string id, string label, string? icon)> { ("mine", "My review", null) };
        if (isMgr)
        {
            int pending = team.Count(t => (t.IsOn("self_done") || t.Txt("self_done") is { Length: > 0 } sd && sd != "false")
                                          && !(t.IsOn("manager_done") || t.Txt("manager_done") is { Length: > 0 } md && md != "false"));
            tabs.Add(("team", pending > 0 ? $"My team ({pending})" : "My team", null));
        }
        if (isHr) tabs.Add(("hr", "HR", null));

        if (tabs.Count > 1)
            u.Tabs(_tab, t => { _tab = t; Redraw(); }, tabs.ToArray());

        if (_tab == "mine") DrawMine(u, mine);
        else if (_tab == "team") DrawTeam(u, team);
        else if (_tab == "hr") DrawHr(u);
    }

    void DrawMine(U u, List<JsonNode> mine)
    {
        if (mine.Count == 0)
        {
            u.Empty("No review open for you right now", "When HR opens a review cycle, it appears here.", "lucide:star");
            return;
        }
        foreach (var r in mine)
        {
            var cycle = r["cycle"];
            int cid = cycle.Num("id");
            u.Panel(cycle.Txt("name"), cycle.Txt("due") is { Length: > 0 } due ? $"Due {Fmt.Full(due)}" : "", p =>
            {
                if (r.IsOn("can_edit_self")) DrawSelfForm(p, r, cid);
                else DrawReadOnly(p, r);
            }, StatusBadge(r, false));
        }
    }

    void DrawSelfForm(U u, JsonNode r, int cid)
    {
        if (!_drafts.TryGetValue(cid, out var st))
        {
            st = new JsonObject
            {
                ["achievements"] = r.Txt("achievements"),
                ["improve"] = r.Txt("improve"),
                ["next_goals"] = r.Txt("next_goals"),
                ["self_rating"] = r.Num("self_rating"),
            };
            _drafts[cid] = st;
        }

        foreach (var (k, q, hint) in Questions)
        {
            string key = k;
            u.H(q);
            var ed = new TextEdit
            {
                Text = st.Txt(key),
                PlaceholderText = hint,
                WrapMode = TextEdit.LineWrappingMode.Boundary,
                CustomMinimumSize = new Vector2(0, 90),
            };
            Form.Style(ed);
            ed.TextChanged += () =>
            {
                var txt = ed.Text;
                if (txt.Length > 4000) txt = txt[..4000];
                st[key] = txt;
            };
            u.Add(ed);
        }

        u.H("How would you rate your own period?");
        u.Add(StarRow(st.Num("self_rating"), "Own rating", v => { st["self_rating"] = v; Redraw(); }));

        async Task SaveSelf(bool submit)
        {
            var body = new JsonObject
            {
                ["achievements"] = st.Txt("achievements"),
                ["improve"] = st.Txt("improve"),
                ["next_goals"] = st.Txt("next_goals"),
                ["self_rating"] = st.Num("self_rating") > 0 ? st.Num("self_rating") : null,
                ["submit"] = submit,
            };
            var ok = await Do($"/api/reviews/cycles/{cid}/self", body,
                submit ? "Submitted. Your manager will add their comments." : "Draft saved.", "PUT");
            if (ok && submit) _drafts.Remove(cid);
        }

        u.Bar(
            U.M(r["id"] != null ? "Draft saved" : ""),
            U.Btn("Save draft", () => _ = SaveSelf(false)),
            U.Primary("Submit", () =>
            {
                if (st.Txt("achievements").Trim() == "") { Overlay.I.Toast("Please fill in what went well this period.", true); return; }
                Ask("Submit your review", "Your manager will be told. You can't change it after submitting.", "Submit", () => SaveSelf(true), false);
            }));
    }

    void DrawTeam(U u, List<JsonNode> team)
    {
        if (team.Count == 0)
        {
            u.Empty("No reviews for your team yet", "Your direct reports appear here when a review cycle is open for them.", "lucide:users");
            return;
        }
        u.Panel("My team", $"{team.Count}", p => p.Items(team, (i, r) =>
        {
            bool canOpen = r["id"] != null && (r.IsOn("self_done") || r.Txt("self_done") is { Length: > 0 } sd && sd != "false");
            var name = r.Txt("name") is { Length: > 0 } nm ? nm : r.Txt("username");
            i.Item(name, r["cycle"].Txt("name"), null,
                canOpen ? () => OpenManagerDrawer(r) : null,
                StatusBadge(r, true));
        }));
    }

    void OpenManagerDrawer(JsonNode r)
    {
        var st = new JsonObject
        {
            ["comments"] = r.Txt("manager_comments"),
            ["rating"] = r.Num("manager_rating"),
        };
        bool canEdit = r.IsOn("can_edit_manager");
        var name = r.Txt("name") is { Length: > 0 } nm ? nm : r.Txt("username");
        int id = r.Num("id");
        Action redraw = () => { };

        async Task SaveMgr(bool submit)
        {
            var body = new JsonObject
            {
                ["manager_comments"] = st.Txt("comments"),
                ["manager_rating"] = st.Num("rating") > 0 ? st.Num("rating") : null,
                ["submit"] = submit,
            };
            var ok = await Do($"/api/reviews/{id}/manager", body, submit ? "Review complete." : "Saved.", "PUT");
            if (ok && submit) CloseDrawer();
        }

        var foot = canEdit
            ? new Control[]
            {
                U.Btn("Save", () => _ = SaveMgr(false)),
                U.Primary("Finish review", () =>
                {
                    if (st.Txt("comments").Trim() == "" || st.Num("rating") <= 0)
                    {
                        Overlay.I.Toast("Please add your comments and a rating before finishing.", true);
                        return;
                    }
                    Ask("Finish this review", $"{name} will see your comments and rating. You can't change them after this.", "Finish", () => SaveMgr(true), false);
                }),
            }
            : Array.Empty<Control>();

        redraw = Drawer(name, r["cycle"].Txt("name"), p =>
        {
            DrawReadOnly(p, r, hideManagerDone: canEdit);
            if (!canEdit) return;
            p.H("Your comments");
            var ed = new TextEdit
            {
                Text = st.Txt("comments"),
                PlaceholderText = "Strengths, what to work on, the support you'll give",
                WrapMode = TextEdit.LineWrappingMode.Boundary,
                CustomMinimumSize = new Vector2(0, 120),
            };
            Form.Style(ed);
            ed.TextChanged += () =>
            {
                var txt = ed.Text;
                if (txt.Length > 4000) txt = txt[..4000];
                st["comments"] = txt;
            };
            p.Add(ed);
            p.H("Your rating");
            p.Add(StarRow(st.Num("rating"), "Your rating", v => { st["rating"] = v; redraw(); }));
        }, 560, foot);
    }

    void DrawHr(U u)
    {
        if (_hrForbidden)
        {
            u.Empty("For HR", "Only HR of a division can open review cycles.", "lucide:star");
            return;
        }
        var hr = D["hr"];
        if (hr == null)
        {
            u.Empty("Could not load HR cycles", "", "lucide:star", U.Small("Try again", () => _ = Reload(), "lucide:refresh-cw"));
            return;
        }
        var cycles = hr.Rows("cycles");
        var divs = hr.List("divisions").Select(x => x?.ToString() ?? "").ToList();

        u.Bar(
            U.M("Open a cycle and everyone in that division sees it in their Reviews."),
            U.Primary("New review cycle", () => OpenNewCycle(divs), "lucide:plus"));

        if (cycles.Count == 0)
        {
            u.Empty("No review cycles yet", "Start one with “New review cycle”.", "lucide:star");
            return;
        }

        foreach (var c in cycles)
        {
            int cid = c.Num("id");
            int total = c.Num("total");
            int sDone = c.Num("self_done");
            int mDone = c.Num("manager_done");
            bool open = c.IsOn("open");
            var name = c.Txt("name");
            var people = c.Rows("people");

            u.Panel(name, c.Txt("due") is { Length: > 0 } due ? $"Due {Fmt.Full(due)}" : "No due date", p =>
            {
                p.Cols(new[] { 1f, 1f },
                    l => l.Progress("Self-reviews in", total > 0 ? sDone * 100.0 / total : 0, $"{sDone} / {total}", "accent"),
                    r => r.Progress("Managers finished", total > 0 ? mDone * 100.0 / total : 0, $"{mDone} / {total}", "ok"));

                p.H($"People ({total})");
                p.Items(people, (i, person) =>
                {
                    bool canView = person["review_id"] != null && person.IsOn("self_done");
                    int rid = person.Num("review_id");
                    i.Item(person.Txt("name"), DivName(person.Txt("division")), null,
                        canView ? () => _ = OpenHrReview(rid) : null,
                        StatusBadge(person, false));
                });

                if (open)
                {
                    p.Row(U.Small("Close cycle", () => Ask("Close review cycle",
                        $"Close “{name}”? Nobody can submit or change their part after this.",
                        "Close", () => Do($"/api/reviews/hr/cycles/{cid}/close", new JsonObject(), "Closed."))));
                }
            }, U.Badge(DivName(c.Txt("division"))), U.Badge(open ? "Open" : "Closed", open ? "ok" : ""));
        }
    }

    async Task OpenHrReview(int reviewId)
    {
        var (r, err, _) = await Api.Call("GET", $"/api/reviews/hr/review/{reviewId}");
        if (err != "" || r == null) { Overlay.I.Toast(err != "" ? err : "Could not load review.", true); return; }
        var name = r.Txt("name") is { Length: > 0 } nm ? nm : r.Txt("username");
        Drawer(name, r["cycle"].Txt("name"), p => DrawReadOnly(p, r), 560);
    }

    void OpenNewCycle(List<string> divs)
    {
        var opts = divs.Select(x => (x, DivName(x))).ToList();
        var defDiv = divs.FirstOrDefault(x => x != "") ?? divs.FirstOrDefault() ?? "";
        Form.Open("New review cycle", new[]
        {
            F.Text("name", "Name", $"{DateTime.Now.Year} annual review").Req(),
            F.Select("division", "Who", opts, defDiv),
            F.Date("due", "Due date (optional)", ""),
        }, "Open cycle", v =>
        {
            if (v.Txt("name").Trim().Length < 3) return Task.FromResult("Name must be at least 3 characters.");
            var due = v.Txt("due").Trim();
            return Send("/api/reviews/hr/cycles", new JsonObject
            {
                ["name"] = v.Txt("name").Trim(),
                ["division"] = v.Txt("division"),
                ["due"] = due == "" ? null : due,
            }, "Review cycle opened. People will see it in Reviews.");
        }, 460);
    }
}

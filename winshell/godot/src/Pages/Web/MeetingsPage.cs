// Meetings & actions (web: pages/Meetings.tsx): action items, agendas, minutes and decisions.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Shell;
using Nexus.Shell.Ui;

namespace Nexus.Shell.Pages;

[Route("/meetings")]
public partial class MeetingsPage : Live
{
    protected override string Title => "Meetings & actions";
    protected override string HeadIcon => "lucide:clipboard-list";

    string _tab = "";
    string _box = "mine";
    bool _showDone;
    string _mQuery = "", _mDays = "";

    string ActiveTab => (_tab == "" ? Q("tab") : _tab) == "meetings" ? "meetings" : "actions";

    protected override Task Load()
    {
        if (ActiveTab == "meetings")
        {
            var qs = new List<string>();
            if (_mQuery.Trim() != "") qs.Add("q=" + Uri.EscapeDataString(_mQuery.Trim()));
            if (_mDays != "") qs.Add("days=" + Uri.EscapeDataString(_mDays));
            var url = qs.Count == 0 ? "/api/meetings" : "/api/meetings?" + string.Join("&", qs);
            return Get("meetings", url);
        }
        return Get("actions", $"/api/meetings/actions?box={Uri.EscapeDataString(_box)}&done={(_showDone ? "true" : "false")}");
    }

    void SwitchTab(string next)
    {
        _tab = next == "meetings" ? "meetings" : "actions";
        _ = Reload();
    }

    protected override void View(U u)
    {
        var tab = ActiveTab;
        var openCount = D["actions"].Num("open");
        var actLabel = openCount > 0 ? $"Actions ({openCount})" : "Actions";

        if (tab == "actions")
            u.Header("Meetings & actions", "Action items you owe or assigned, plus meeting agendas, minutes and decisions.", "lucide:clipboard-list",
                U.Small("New action", OpenNewAction, "lucide:plus", "primary"));
        else
            u.Header("Meetings & actions", "Action items you owe or assigned, plus meeting agendas, minutes and decisions.", "lucide:clipboard-list",
                U.Small("New meeting", OpenNewMeeting, "lucide:plus", "primary"));

        u.Tabs(tab, SwitchTab,
            ("actions", actLabel, "lucide:check-square"),
            ("meetings", "Meetings", "lucide:clipboard-list"));

        if (tab == "actions") ViewActions(u);
        else ViewMeetings(u);
    }

    void ViewActions(U u)
    {
        var resp = D["actions"];
        var list = resp.Rows("items");
        int openCount = resp.Num("open");
        int overdueCount = resp.Num("overdue");

        u.Kpis(
            ("Open", openCount.ToString(), _box == "mine" ? "assigned to you" : "you assigned", ""),
            ("Overdue", overdueCount.ToString(), "past due date", overdueCount > 0 ? "crit" : "ok"));

        u.Row(
            U.Seg(_box, b => { _box = b; _ = Reload(); }, ("mine", "Mine"), ("given", "I gave")),
            U.Seg(_showDone ? "done" : "open", s => { _showDone = s == "done"; _ = Reload(); }, ("open", "Open"), ("done", "Done")),
            U.Icon("lucide:refresh-cw", "Refresh actions", () => _ = Reload(), 34));

        if (list.Count == 0)
        {
            u.Empty(
                _showDone ? "No completed actions here" : "Nothing open here",
                _showDone ? "Completed follow-ups from your meetings will appear here." : "Open action items assigned to or created by you will appear here.",
                "lucide:clipboard-check");
            return;
        }

        foreach (var item in list)
        {
            var a = item;
            var id = a.Num("id");
            var st = a.Txt("status");
            bool isDone = st == "done";
            bool isDropped = st == "dropped";
            bool isOverdue = a.IsOn("overdue") && !isDone && !isDropped;
            var meetingTitle = a.Txt("meeting");
            int meetingId = a.Num("meeting_id");

            u.Add(u.Card(c =>
            {
                c.Bar(
                    U.RowOf(
                        U.Small(isDone ? "Reopen" : "Done", () => _ = ToggleAction(id, isDone ? "open" : "done"), "lucide:check", isDone ? "primary" : ""),
                        isOverdue ? U.Badge("Overdue", "crit") : null,
                        isDone ? U.Badge("Done", "ok") : null,
                        isDropped ? U.Badge("Dropped") : null,
                        meetingTitle != "" && meetingId > 0
                            ? U.Small(meetingTitle, () => _ = OpenMeetingById(meetingId), "lucide:clipboard-list")
                            : meetingTitle != "" ? U.Badge(meetingTitle) : null),
                    U.Small("Edit note", () => OpenEditAction(a), "lucide:pencil"));
                c.Text(a.Txt("title"), 15, 650);
                var who = _box == "given"
                    ? $"Owner: {(a.Txt("owner_name") is { Length: > 0 } on ? on : a.Txt("owner"))}"
                    : $"From: {(a.Txt("created_by") is { Length: > 0 } cb ? cb : a.Txt("owner_name") is { Length: > 0 } on2 ? on2 : a.Txt("owner"))}";
                c.Faint(Fmt.Join(
                    who,
                    a.Txt("due") is { Length: > 0 } due ? $"Due: {due}" : "",
                    a.Txt("done_at") is { Length: > 0 } da ? $"Done: {Fmt.When(da)}" : ""));
                if (a.Txt("note") is { Length: > 0 } note) c.Text(note, 12.5f);
            }, tone: isOverdue ? "crit" : isDone ? "ok" : ""));
        }
    }

    void ViewMeetings(U u)
    {
        var items = D["meetings"].Rows("items");
        u.Row(
            u.Search("mt-q", "Search meetings, minutes or attendees…", _mQuery, s => { _mQuery = s; _ = Reload(); }, 280),
            U.Select(_mDays, new[]
            {
                ("", "All dates"),
                ("30", "Last 30 days"),
                ("90", "Last 90 days"),
                ("365", "Last 365 days"),
            }, v => { _mDays = v; _ = Reload(); }, 160),
            U.Icon("lucide:refresh-cw", "Refresh meetings", () => _ = Reload(), 34));

        if (items.Count == 0)
        {
            u.Empty("No meetings match your search", "Try a different keyword or widen the date range.", "lucide:calendar");
            return;
        }

        foreach (var item in items)
        {
            var m = item;
            int id = m.Num("id");
            bool published = m.Txt("status") == "published";
            int openActs = m.Num("actions_open");
            int totalActs = m.Num("actions_total");
            var org = m.Txt("organiser_name") is { Length: > 0 } on ? on : m.Txt("organiser");
            int attCount = m.List("attendees").Count;

            u.Add(u.Card(c =>
            {
                c.Bar(
                    U.RowOf(
                        U.Badge(published ? "Published" : "Draft", published ? "ok" : "warn"),
                        totalActs > 0 ? U.Badge($"{openActs} / {totalActs} open actions", openActs > 0 ? "info" : "") : null),
                    U.M(Fmt.When(m.Txt("starts")), 12.5f));
                c.Text(m.Txt("title"), 15.5f, 700);
                c.Faint(Fmt.Join(
                    $"Organiser: {org}",
                    m.Txt("location"),
                    $"{attCount} attendees"));
            }, () => _ = OpenMeetingById(id)));
        }
    }

    async Task ToggleAction(int id, string nextStatus)
    {
        var ok = await Do($"/api/meetings/actions/{id}", new JsonObject { ["status"] = nextStatus },
            nextStatus == "done" ? "Action completed" : "Action reopened", "PATCH");
        if (!ok) return;
    }

    void OpenNewAction()
    {
        Form.Open("New action", new[]
        {
            F.Info("Assign a follow-up action to yourself or a colleague."),
            F.Text("title", "Action", "", "What needs to be done?").Req(),
            F.Person("owner", "Owner", Api.User.Txt("username"), "Search person…").Req(),
            F.Date("due", "Due date", ""),
            F.Area("note", "Note", "", "Context or instructions…"),
        }, "Create action", v =>
        {
            var title = v.Txt("title").Trim();
            if (title == "") return Task.FromResult("Action title is required.");
            var owner = v.Txt("owner").Trim();
            if (owner == "") return Task.FromResult("Pick a person responsible.");
            var body = new JsonObject
            {
                ["title"] = title,
                ["owner"] = owner,
                ["note"] = v.Txt("note").Trim(),
            };
            var due = v.Txt("due").Trim();
            if (due != "") body["due"] = due;
            return Send("/api/meetings/actions", body, "Action added");
        }, 500);
    }

    void OpenEditAction(JsonNode a)
    {
        var id = a.Num("id");
        Form.Open("Update action", new[]
        {
            F.Info(a.Txt("title")),
            F.Row(
                F.Select("status", "Status", new[] { ("open", "Open"), ("done", "Done"), ("dropped", "Dropped") }, a.Txt("status", "open")),
                F.Date("due", "Due date", a.Txt("due"))),
            F.Area("note", "Note", a.Txt("note"), "Progress update or remarks…"),
        }, "Save", v =>
        {
            var due = v.Txt("due").Trim();
            var body = new JsonObject
            {
                ["status"] = v.Txt("status", "open"),
                ["due"] = due == "" ? null : due,
                ["note"] = v.Txt("note").Trim(),
            };
            return Send($"/api/meetings/actions/{id}", body, "Action updated", "PATCH");
        }, 500);
    }
}

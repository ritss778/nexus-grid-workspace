// Meeting editor, read-only viewer and chat/video launcher drawer (web: pages/Meetings.tsx).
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

public partial class MeetingsPage
{
    int? _mEditId;
    JsonNode? _mDetail;
    JsonObject _mForm = new();
    List<JsonObject> _mActions = new();
    bool _mSaving, _mPublishing, _mChatBusy;
    Action? _redrawDrawer;

    static (string date, string time) DefaultStart()
    {
        var now = DateTime.Now;
        int mins = now.Minute;
        var rounded = mins % 30 == 0 && now.Second == 0
            ? new DateTime(now.Year, now.Month, now.Day, now.Hour, mins, 0)
            : new DateTime(now.Year, now.Month, now.Day, now.Hour, 0, 0).AddMinutes((mins / 30 + 1) * 30);
        return (Fmt.Iso(rounded), rounded.ToString("HH:mm", CultureInfo.InvariantCulture));
    }

    static (string date, string time) SplitIsoLocal(string iso)
    {
        var dt = Fmt.D(iso);
        if (dt == null) return ("", "");
        var local = dt.Value.Kind == DateTimeKind.Utc ? dt.Value.ToLocalTime() : dt.Value;
        return (Fmt.Iso(local), local.ToString("HH:mm", CultureInfo.InvariantCulture));
    }

    static string CombineLocalToUtcIso(string date, string time)
    {
        var d = Fmt.D(date);
        if (d == null) return "";
        int hh = 0, mm = 0;
        var parts = time.Trim().Split(':');
        if (parts.Length == 2 && int.TryParse(parts[0], out var h) && int.TryParse(parts[1], out var m))
        {
            hh = Math.Clamp(h, 0, 23);
            mm = Math.Clamp(m, 0, 59);
        }
        var local = new DateTime(d.Value.Year, d.Value.Month, d.Value.Day, hh, mm, 0, DateTimeKind.Local);
        return local.ToUniversalTime().ToString("o", CultureInfo.InvariantCulture);
    }

    void PopulateMeeting(JsonNode d)
    {
        _mDetail = d;
        _mEditId = d.Num("id");
        var (sd, st) = SplitIsoLocal(d.Txt("starts"));
        var att = new JsonArray();
        foreach (var x in d.List("attendees"))
        {
            var s = x?.ToString() ?? "";
            if (s != "") att.Add(s);
        }
        _mForm = new JsonObject
        {
            ["title"] = d.Txt("title"),
            ["start_date"] = sd,
            ["start_time"] = st,
            ["location"] = d.Txt("location"),
            ["attendees"] = att,
            ["guests"] = d.Txt("guests"),
            ["agenda"] = d.Txt("agenda"),
            ["minutes"] = d.Txt("minutes"),
            ["decisions"] = d.Txt("decisions"),
        };
        _mActions = d.Rows("actions").Select(a => new JsonObject
        {
            ["id"] = a.Num("id"),
            ["title"] = a.Txt("title"),
            ["owner"] = a.Txt("owner"),
            ["due"] = a.Txt("due"),
            ["status"] = a.Txt("status", "open"),
            ["note"] = a.Txt("note"),
        }).ToList();
    }

    void OpenNewMeeting()
    {
        _mDetail = null;
        _mEditId = null;
        var (sd, st) = DefaultStart();
        var meUser = Api.User.Txt("username");
        var att = new JsonArray();
        if (meUser != "") att.Add(meUser);
        _mForm = new JsonObject
        {
            ["title"] = "",
            ["start_date"] = sd,
            ["start_time"] = st,
            ["location"] = "",
            ["attendees"] = att,
            ["guests"] = "",
            ["agenda"] = "",
            ["minutes"] = "",
            ["decisions"] = "",
        };
        _mActions = new List<JsonObject>();
        ShowMeetingDrawer();
    }

    async Task OpenMeetingById(int id)
    {
        var (d, err, _) = await Api.Call("GET", $"/api/meetings/{id}");
        if (err != "" || d == null)
        {
            Overlay.I.Toast(err != "" ? err : "Could not load meeting.", true);
            return;
        }
        PopulateMeeting(d);
        ShowMeetingDrawer();
    }

    bool IsMeetingEditable => _mEditId == null || _mDetail.IsOn("mine");

    void ShowMeetingDrawer()
    {
        var editable = IsMeetingEditable;
        var title = _mEditId == null
            ? "New meeting"
            : editable
                ? (_mForm.Txt("title") is { Length: > 0 } t ? t : "Edit meeting")
                : (_mDetail.Txt("title") is { Length: > 0 } t2 ? t2 : "Meeting minutes");
        var sub = _mDetail != null
            ? $"{(_mDetail.Txt("status") == "published" ? "Published" : "Draft")} · Organiser: {(_mDetail.Txt("organiser_name") is { Length: > 0 } on ? on : _mDetail.Txt("organiser"))}"
            : "Agenda, minutes, decisions and action items";

        var foot = new List<Control>();
        if (editable)
        {
            if (_mEditId != null && _mDetail.Txt("status") == "draft")
            {
                var delId = _mEditId.Value;
                var delTitle = _mForm.Txt("title") is { Length: > 0 } dt ? dt : "Untitled";
                foot.Add(U.Btn("Delete", () => Ask("Delete draft meeting", $"Delete draft meeting {delTitle}? This cannot be undone.", "Delete", async () =>
                {
                    if (await Do($"/api/meetings/{delId}", null, "Draft deleted", "DELETE"))
                        CloseDrawer();
                }), "lucide:trash-2", "danger"));
            }
            foot.Add(U.Btn("Close", CloseDrawer));
            foot.Add(U.Btn(_mSaving ? "Saving…" : "Save", () => _ = SaveMeeting(), "lucide:check", on: !_mSaving && !_mPublishing));
            var pubLabel = _mPublishing ? "Publishing…" : _mDetail.Txt("status") == "published" ? "Re-publish" : "Publish";
            foot.Add(U.Primary(pubLabel, () => _ = PublishMeeting(), "lucide:send", !_mSaving && !_mPublishing));
        }
        else
            foot.Add(U.Btn("Close", CloseDrawer));

        _redrawDrawer = Drawer(title, sub, u =>
        {
            if (editable) DrawMeetingEditor(u);
            else if (_mDetail != null) DrawMeetingViewer(u, _mDetail);
        }, 680, foot.ToArray());
    }

    void DrawMeetingEditor(U u)
    {
        u.Fields(_mForm,
            F.Text("title", "Title", _mForm.Txt("title"), "e.g. Weekly Operations Review").Req(),
            F.Row(
                F.Date("start_date", "Date", _mForm.Txt("start_date")).Req(),
                F.Time("start_time", "Time", _mForm.Txt("start_time")).Req(),
                F.Text("location", "Location / room", _mForm.Txt("location"), "Boardroom, site office or online")),
            F.People("attendees", "Attendees", "Add attendee…"),
            F.Text("guests", "External guests", _mForm.Txt("guests"), "Names or companies of external participants"),
            F.Area("agenda", "Agenda", _mForm.Txt("agenda"), "Topics to cover…"),
            F.Area("minutes", "Minutes / notes", _mForm.Txt("minutes"), "Key discussion points…"),
            F.Area("decisions", "Decisions", _mForm.Txt("decisions"), "What was agreed…"));

        u.Line2();
        u.Bar(
            U.T($"Action items ({_mActions.Count})", 13.5f, 650),
            U.Small("Add action", () =>
            {
                _mActions.Add(new JsonObject
                {
                    ["title"] = "",
                    ["owner"] = "",
                    ["due"] = "",
                    ["status"] = "open",
                    ["note"] = "",
                });
                _redrawDrawer?.Invoke();
            }, "lucide:plus"));

        if (_mActions.Count == 0)
        {
            u.Faint("No action items yet. Add one to assign follow-ups.");
            return;
        }

        for (int i = 0; i < _mActions.Count; i++)
        {
            int idx = i;
            var row = _mActions[idx];
            u.Add(u.Card(c =>
            {
                c.Bar(U.T($"Action {idx + 1}", 12.5f, 600),
                    U.Icon("lucide:trash-2", "Remove action row", () =>
                    {
                        if (idx >= 0 && idx < _mActions.Count) _mActions.RemoveAt(idx);
                        _redrawDrawer?.Invoke();
                    }, 28));
                c.Fields(row,
                    F.Text("title", "Action item", row.Txt("title"), "Action item…"),
                    F.Row(
                        F.Person("owner", "Owner", row.Txt("owner"), "Owner…"),
                        F.Date("due", "Due date", row.Txt("due")),
                        F.Select("status", "Status", new[] { ("open", "Open"), ("done", "Done"), ("dropped", "Dropped") }, row.Txt("status", "open"))),
                    F.Text("note", "Note", row.Txt("note"), "Optional note…"));
            }));
        }
    }

    void DrawMeetingViewer(U u, JsonNode d)
    {
        var published = d.Txt("status") == "published";
        var org = d.Txt("organiser_name") is { Length: > 0 } on ? on : d.Txt("organiser");
        u.Kv(
            ("Date & time", Fmt.When(d.Txt("starts"))),
            ("Location", d.Txt("location") is { Length: > 0 } loc ? loc : "—"),
            ("Organiser", org),
            ("Status", published ? "Published" : "Draft"));

        var attNames = d.Rows("attendee_names");
        var attList = attNames.Count > 0
            ? attNames.Select(p => p.Txt("name") is { Length: > 0 } nm ? nm : p.Txt("username")).ToList()
            : d.List("attendees").Select(x => x?.ToString() ?? "").Where(s => s != "").ToList();

        if (attList.Count > 0)
        {
            u.H("Attendees");
            u.Row(attList.Select(a => U.Badge(a)).ToArray());
        }

        u.H("Chat & video");
        u.Row(
            U.Btn("Meeting chat", () => _ = OpenMeetingChat(d, false), "lucide:message-circle", on: !_mChatBusy),
            U.Primary("Start video meeting", () => _ = OpenMeetingChat(d, true), "lucide:video", !_mChatBusy));
        u.Faint("Makes a chat group with the attendees (people from another division can't be added).");

        if (d.Txt("guests") is { Length: > 0 } guests)
        {
            u.H("External guests");
            u.Text(guests, 13.5f);
        }
        if (d.Txt("agenda") is { Length: > 0 } agenda)
        {
            u.H("Agenda");
            u.Text(agenda, 13.5f);
        }
        if (d.Txt("minutes") is { Length: > 0 } minutes)
        {
            u.H("Minutes");
            u.Text(minutes, 13.5f);
        }
        if (d.Txt("decisions") is { Length: > 0 } decisions)
        {
            u.H("Decisions");
            u.Text(decisions, 13.5f);
        }

        u.Line2();
        var acts = d.Rows("actions");
        u.H($"Action items ({acts.Count})");
        if (acts.Count == 0)
        {
            u.Faint("No action items recorded.");
            return;
        }
        foreach (var a in acts)
        {
            var st = a.Txt("status");
            bool overdue = a.IsOn("overdue") && st == "open";
            var tone = st == "done" ? "ok" : overdue ? "crit" : st == "dropped" ? "" : "info";
            u.Add(u.Card(c =>
            {
                c.Row(U.Badge(st, tone));
                c.Text(a.Txt("title"), 14.5f, 650);
                c.Faint(Fmt.Join(
                    $"Owner: {(a.Txt("owner_name") is { Length: > 0 } ownerName ? ownerName : a.Txt("owner"))}",
                    a.Txt("due") is { Length: > 0 } due ? $"Due: {due}" : ""));
                if (a.Txt("note") is { Length: > 0 } note) c.Text(note, 12.5f);
            }, tone: overdue ? "crit" : st == "done" ? "ok" : ""));
        }
    }

    async Task OpenMeetingChat(JsonNode m, bool video)
    {
        if (_mChatBusy) return;
        _mChatBusy = true;
        _redrawDrawer?.Invoke();
        try
        {
            var key = $"nexus-mtg-room:{m.Num("id")}";
            var rid = Local.Get(key, "");
            if (rid == "")
            {
                var mine = Api.User.Txt("username").ToLowerInvariant();
                var members = m.List("attendees")
                    .Select(x => (x?.ToString() ?? "").ToLowerInvariant())
                    .Where(u => u != "" && u != mine)
                    .ToList();
                var mTitle = m.Txt("title");
                if (mTitle.Length > 80) mTitle = mTitle[..80];
                var (r, err, _) = await Api.Call("POST", "/api/im/group", new JsonObject
                {
                    ["name"] = mTitle,
                    ["members"] = new JsonArray(members.Select(x => (JsonNode)x).ToArray()),
                });
                if (err != "") { Overlay.I.Toast(err, true); return; }
                rid = r.Txt("room");
                if (rid != "") Local.Set(key, rid);
            }
            CloseDrawer();
            Go?.Invoke($"/chat?room={Uri.EscapeDataString(rid)}{(video ? "&start=video" : "")}");
        }
        finally
        {
            _mChatBusy = false;
            _redrawDrawer?.Invoke();
        }
    }

    async Task<int?> SaveMeeting()
    {
        var title = _mForm.Txt("title").Trim();
        if (title == "") { Overlay.I.Toast("Meeting title is required.", true); return null; }
        var startDate = _mForm.Txt("start_date").Trim();
        if (startDate == "") { Overlay.I.Toast("Date & time is required.", true); return null; }
        var starts = CombineLocalToUtcIso(startDate, _mForm.Txt("start_time"));
        if (starts == "") { Overlay.I.Toast("Date & time is required.", true); return null; }

        var cleanActions = new JsonArray();
        foreach (var row in _mActions)
        {
            var aTitle = row.Txt("title").Trim();
            if (aTitle == "") continue;
            var owner = row.Txt("owner").Trim();
            if (owner == "")
            {
                Overlay.I.Toast($"Choose an owner for action \"{aTitle}\".", true);
                return null;
            }
            var obj = new JsonObject
            {
                ["title"] = aTitle,
                ["owner"] = owner,
                ["status"] = row.Txt("status", "open"),
                ["note"] = row.Txt("note").Trim(),
            };
            if (row.Num("id") > 0) obj["id"] = row.Num("id");
            var due = row.Txt("due").Trim();
            if (due != "") obj["due"] = due;
            cleanActions.Add(obj);
        }

        var attendees = new JsonArray();
        foreach (var x in _mForm.List("attendees"))
        {
            var s = x?.ToString() ?? "";
            if (s != "") attendees.Add(s);
        }

        var payload = new JsonObject
        {
            ["title"] = title,
            ["starts"] = starts,
            ["location"] = _mForm.Txt("location").Trim(),
            ["attendees"] = attendees,
            ["guests"] = _mForm.Txt("guests").Trim(),
            ["agenda"] = _mForm.Txt("agenda"),
            ["minutes"] = _mForm.Txt("minutes"),
            ["decisions"] = _mForm.Txt("decisions"),
            ["actions"] = cleanActions,
        };
        if (_mEditId != null) payload["id"] = _mEditId.Value;

        _mSaving = true;
        try
        {
            var (res, err, _) = await Api.Call("PUT", "/api/meetings", payload);
            if (err != "") { Overlay.I.Toast(err, true); return null; }
            Overlay.I.Toast("Meeting saved");
            int savedId = res.Num("id");
            var (fresh, ferr, _) = await Api.Call("GET", $"/api/meetings/{savedId}");
            if (ferr == "" && fresh != null) PopulateMeeting(fresh);
            if (ActiveTab == "meetings") _ = Reload();
            CloseDrawer();
            ShowMeetingDrawer();
            return savedId;
        }
        finally { _mSaving = false; }
    }

    async Task PublishMeeting()
    {
        if (_mPublishing || _mSaving) return;
        _mPublishing = true;
        try
        {
            var id = await SaveMeeting();
            if (id == null) return;
            var (_, err, _) = await Api.Call("POST", $"/api/meetings/{id.Value}/publish", new JsonObject());
            if (err != "") { Overlay.I.Toast(err, true); return; }
            Overlay.I.Toast("Minutes published");
            var (fresh, ferr, _) = await Api.Call("GET", $"/api/meetings/{id.Value}");
            if (ferr == "" && fresh != null) PopulateMeeting(fresh);
            if (ActiveTab == "meetings") _ = Reload();
            CloseDrawer();
            ShowMeetingDrawer();
        }
        finally { _mPublishing = false; }
    }
}

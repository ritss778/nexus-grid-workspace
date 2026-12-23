// 1:1 meetings between a line manager and a direct report (web: pages/OneOnOnes.tsx): shared agenda, notes and actions.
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

[Route("/one-on-ones")]
public partial class OneOnOnesPage : Live
{
    protected override string Title => "1:1 meetings";
    protected override string HeadIcon => "lucide:message-circle";

    int? _sel;
    int _loadedId = -1;
    string _loadedDay = "", _newTxt = "";
    bool _newMine = true, _dirty, _saving;
    readonly JsonObject _f = new();
    readonly List<JsonObject> _acts = new();

    protected override Task Load() => Get("d", "/api/one-on-ones");

    void BindMeeting(JsonNode m)
    {
        int id = m.Num("id");
        string day = m.Txt("day");
        if (_loadedId == id && _loadedDay == day && _dirty) return;
        if (_loadedId == id && _loadedDay == day) return;
        _loadedId = id;
        _loadedDay = day;
        _f["day"] = day;
        _f["agenda"] = m.Txt("agenda");
        _f["notes"] = m.Txt("notes");
        _acts.Clear();
        foreach (var a in m.Rows("actions"))
        {
            _acts.Add(new JsonObject
            {
                ["text"] = a.Txt("text"),
                ["owner"] = a.Txt("owner", "report"),
                ["done"] = a.IsOn("done"),
            });
        }
        _newTxt = "";
        _newMine = true;
        _dirty = false;
    }

    protected override void View(U u)
    {
        var d = D["d"];
        var items = d.Rows("items");
        var reports = d.Rows("reports");
        var manager = d?["manager"];
        var t = Fmt.Iso(DateTime.Today);

        u.Header("1:1 meetings",
            "Regular one-to-one time with your manager or your team: a shared agenda, notes and actions.",
            "lucide:message-circle",
            reports.Count > 0 ? U.Primary("Plan a 1:1", () => OpenPlan(reports, t), "lucide:plus") : null);

        if (items.Count == 0)
        {
            var hint = reports.Count > 0
                ? "Plan one with someone in your team. They can add topics before you meet."
                : manager != null
                    ? $"{manager.Txt("name")} can plan a 1:1 with you. It will appear here."
                    : "Your line manager can plan a 1:1 with you. It will appear here.";
            u.Empty("No 1:1 meetings yet", hint, "lucide:message-circle",
                reports.Count > 0 ? U.Primary("Plan a 1:1", () => OpenPlan(reports, t), "lucide:plus") : null);
            return;
        }

        var groups = items
            .GroupBy(i => i.Txt("with"))
            .Select(g =>
            {
                var up = g.Where(x => string.CompareOrdinal(x.Txt("day"), t) >= 0)
                          .OrderBy(x => x.Txt("day"), StringComparer.Ordinal).ToList();
                var past = g.Where(x => string.CompareOrdinal(x.Txt("day"), t) < 0)
                            .OrderByDescending(x => x.Txt("day"), StringComparer.Ordinal).ToList();
                var ordered = up.Concat(past).ToList();
                var next = up.Count > 0 ? up[0].Txt("day") : "9999";
                return (who: g.Key, name: ordered[0].Txt("with_name"), items: ordered, next);
            })
            .OrderBy(g => g.next, StringComparer.Ordinal)
            .ThenBy(g => g.name, StringComparer.CurrentCultureIgnoreCase)
            .ToList();

        if (_sel == null || items.All(i => i.Num("id") != _sel.Value))
            _sel = groups[0].items[0].Num("id");

        var cur = items.FirstOrDefault(i => i.Num("id") == _sel.Value);

        u.Cols(new[] { 1f, 2.2f },
            left => left.Panel("Meetings", "", p =>
            {
                foreach (var g in groups)
                {
                    p.H(g.name);
                    foreach (var item in g.items)
                    {
                        int id = item.Num("id");
                        var day = item.Txt("day");
                        bool active = id == _sel;
                        bool upcoming = string.CompareOrdinal(day, t) >= 0;
                        int openActs = item.Rows("actions").Count(a => !a.IsOn("done"));
                        var sub = upcoming ? (day == t ? "Today" : "Coming up") : $"{openActs} open actions";
                        var chip = item.Txt("role") == "manager" ? "Your report" : "Your manager";
                        p.Item(Fmt.Full(day), sub, null, () =>
                        {
                            if (_sel == id) return;
                            _sel = id;
                            _loadedId = -1;
                            Redraw();
                        }, active ? U.Badge(chip, "accent") : U.Badge(chip));
                    }
                }
            }),
            right =>
            {
                if (cur == null) { right.Empty("Pick a meeting", "", "lucide:message-circle"); return; }
                BindMeeting(cur);
                DrawMeeting(right, cur);
            });
    }

    void DrawMeeting(U u, JsonNode m)
    {
        int id = m.Num("id");
        string withName = m.Txt("with_name");
        string role = m.Txt("role");
        string other = role == "manager" ? "report" : "manager";
        bool isMgr = role == "manager";

        u.Panel($"1:1 with {withName}", "", p =>
        {
            p.Bar(
                U.M($"Only you and {withName} can see this."),
                isMgr
                    ? Form.DateBox(_f.Txt("day"), v => { _f["day"] = v; _dirty = true; Redraw(); }, 160, false)
                    : U.Badge(Fmt.Full(m.Txt("day"))));

            p.H("Agenda: topics to talk about");
            var agendaEd = new TextEdit
            {
                Text = _f.Txt("agenda"),
                PlaceholderText = "Both of you can add topics before the meeting",
                WrapMode = TextEdit.LineWrappingMode.Boundary,
                CustomMinimumSize = new Vector2(0, 96),
            };
            Form.Style(agendaEd);
            agendaEd.TextChanged += () =>
            {
                var txt = agendaEd.Text;
                if (txt.Length > 6000) txt = txt[..6000];
                _f["agenda"] = txt;
                _dirty = true;
            };
            p.Add(agendaEd);

            p.H("Notes");
            var notesEd = new TextEdit
            {
                Text = _f.Txt("notes"),
                PlaceholderText = "What you talked about and agreed",
                WrapMode = TextEdit.LineWrappingMode.Boundary,
                CustomMinimumSize = new Vector2(0, 140),
            };
            Form.Style(notesEd);
            notesEd.TextChanged += () =>
            {
                var txt = notesEd.Text;
                if (txt.Length > 12000) txt = txt[..12000];
                _f["notes"] = txt;
                _dirty = true;
            };
            p.Add(notesEd);

            p.H("Actions", $"{_acts.Count}");
            if (_acts.Count == 0)
            {
                p.Faint("No actions yet. Unfinished actions move to the next 1:1 by themselves.");
            }
            else
            {
                for (int i = 0; i < _acts.Count; i++)
                {
                    int idx = i;
                    var a = _acts[idx];
                    bool done = a.IsOn("done");
                    bool mine = a.Txt("owner") == role;
                    p.Item(
                        a.Txt("text"),
                        done ? "Done" : "",
                        U.Switch(done, v => { _acts[idx]["done"] = v; _dirty = true; Redraw(); }),
                        null,
                        U.Badge(mine ? "You" : "Them", mine ? "accent" : ""),
                        U.Icon("lucide:x", "Remove action", () => { _acts.RemoveAt(idx); _dirty = true; Redraw(); }, 28));
                }
            }

            var addInput = Form.Box(new Field1("Add an action", 13.5f, _newTxt));
            addInput.MaxLength = 300;
            addInput.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
            addInput.TextChanged += s => _newTxt = s;
            void AddAction()
            {
                var txt = _newTxt.Trim();
                if (txt == "") return;
                if (txt.Length > 300) txt = txt[..300];
                _acts.Add(new JsonObject { ["text"] = txt, ["owner"] = _newMine ? role : other, ["done"] = false });
                _newTxt = "";
                _dirty = true;
                Redraw();
            }
            addInput.TextSubmitted += _ => AddAction();
            p.Bar(addInput,
                U.Seg(_newMine ? "me" : "them", v => { _newMine = v == "me"; Redraw(); }, ("me", "Me"), ("them", "Them")),
                U.Small("Add", AddAction, "lucide:plus"));

            p.Bar(
                U.M(_dirty ? "Unsaved changes" : ""),
                isMgr ? U.Btn("Delete", () => Ask("Delete this 1:1",
                    $"Delete the 1:1 with {withName} on {Fmt.Full(m.Txt("day"))}, with its notes and actions?",
                    "Delete", async () =>
                    {
                        if (await Do($"/api/one-on-ones/{id}", null, "Deleted.", "DELETE"))
                        {
                            _sel = null;
                            _loadedId = -1;
                        }
                    }), "", "danger") : null,
                U.Primary(_saving ? "Saving…" : "Save", () => _ = SaveMeeting(m), "", !_saving));
        });
    }

    async Task SaveMeeting(JsonNode m)
    {
        if (_saving) return;
        _saving = true;
        Redraw();
        var acts = new JsonArray();
        foreach (var a in _acts) acts.Add(a.DeepClone());
        var body = new JsonObject
        {
            ["agenda"] = _f.Txt("agenda"),
            ["notes"] = _f.Txt("notes"),
            ["actions"] = acts,
        };
        if (m.Txt("role") == "manager") body["day"] = _f.Txt("day");
        var ok = await Do($"/api/one-on-ones/{m.Num("id")}", body, "Saved.", "PUT");
        _saving = false;
        if (ok) { _dirty = false; _loadedId = -1; }
        Redraw();
    }

    void OpenPlan(List<JsonNode> reports, string today)
    {
        var opts = reports.Select(r => (r.Txt("username"), r.Txt("name"))).ToList();
        Form.Open("Plan a 1:1", new[]
        {
            F.Select("report", "With", opts, opts.FirstOrDefault().Item1),
            F.Date("day", "Date", today).Req(),
            F.Info("Unfinished actions from your last 1:1 with them carry over."),
        }, "Plan", async v =>
        {
            var err = await Send("/api/one-on-ones", new JsonObject
            {
                ["report"] = v.Txt("report"),
                ["day"] = v.Txt("day"),
            }, "1:1 planned. They've been told.");
            if (err == "" && LastReply != null)
            {
                int newId = LastReply.Num("id");
                if (newId > 0) { _sel = newId; _loadedId = -1; }
            }
            return err;
        }, 460);
    }
}

// Notes & focus (web: pages/Notes.tsx): private sticky notes with checklists and a persistent focus timer.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Shell;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Pages;

[Route("/notes")]
public partial class NotesPage : Live
{
    protected override string Title => "Notes & focus";
    protected override string HeadIcon => "lucide:pencil";
    protected override double Every => 60;

    static readonly (string id, string label, string hex)[] NoteColors =
    {
        ("", "Default", ""),
        ("red", "Red", "#ff453a"),
        ("orange", "Orange", "#ff9f0a"),
        ("yellow", "Yellow", "#ffd60a"),
        ("green", "Green", "#30d158"),
        ("teal", "Teal", "#5ef0e0"),
        ("blue", "Blue", "#0a84ff"),
        ("purple", "Purple", "#bf5af2"),
        ("pink", "Pink", "#ff6a88"),
    };

    static readonly (string name, int mins)[] Modes =
    {
        ("Focus", 25),
        ("Short break", 5),
        ("Long break", 15),
    };

    static readonly Regex CheckRx = new(@"^\s*\[( |x|X)\]\s?(.*)$", RegexOptions.Compiled);

    string _q = "";
    string _mode = Local.Get("ga-focus-mode", "Focus");
    long _endMs = long.TryParse(Local.Get("ga-focus-end", "0"), out var e) ? e : 0;
    int _left0;
    int _done = int.TryParse(Local.Get("ga-focus-done", "0"), out var dn) ? dn : 0;
    double _tickAcc;

    public NotesPage()
    {
        _left0 = TotalSec();
    }

    int TotalSec() => (Modes.FirstOrDefault(m => m.name == _mode).mins is var m && m > 0 ? m : 25) * 60;
    int LeftSec() => _endMs > 0 ? (int)Math.Max(0, Math.Round((_endMs - DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()) / 1000.0)) : _left0;

    protected override Task Load() => Get("d", "/api/notes");

    public override void _Process(double delta)
    {
        base._Process(delta);
        if (_endMs <= 0) return;
        _tickAcc += delta;
        if (_tickAcc < 1.0) return;
        _tickAcc = 0;
        if (LeftSec() <= 0)
        {
            _endMs = 0;
            _left0 = TotalSec();
            Local.Set("ga-focus-end", "0");
            if (_mode == "Focus")
            {
                _done++;
                Local.Set("ga-focus-done", _done.ToString());
                Overlay.I.Toast("Focus session finished — take a break");
                U.Celebrate();
            }
            else
            {
                Overlay.I.Toast("Break is over");
            }
        }
        Redraw();
    }

    static string? Tint(string c) => NoteColors.FirstOrDefault(x => x.id == c && c != "").hex is { Length: > 0 } h ? h : null;

    protected override void View(U u)
    {
        var notes = D["d"].Rows("notes");
        var ql = _q.Trim().ToLowerInvariant();
        var shown = notes.Where(n => ql == "" || (n.Txt("title") + " " + n.Txt("body")).ToLowerInvariant().Contains(ql)).ToList();
        var pinned = shown.Where(n => n.IsOn("pinned")).ToList();
        var others = shown.Where(n => !n.IsOn("pinned")).ToList();

        u.Header("Notes & focus",
            "Quick notes and checklists that follow you to every device — only you can see them.",
            "lucide:pencil",
            u.Search("q", "Search your notes…", _q, s => { _q = s; Redraw(); }, 240),
            U.Primary("New note", () => OpenEditor(null), "lucide:plus"));

        u.Cols(new[] { 2.3f, 1f },
            left =>
            {
                if (shown.Count == 0)
                {
                    left.Panel("", "", p => p.Faint(ql != "" ? "No notes match." : "No notes yet — press New note. Tip: start a line with [ ] to make a checklist."));
                    return;
                }
                if (pinned.Count > 0)
                {
                    left.H("Pinned");
                    left.Grid(220, pinned.Select(n => NoteCard(left, n)));
                }
                if (pinned.Count > 0 && others.Count > 0) left.H("Others");
                if (others.Count > 0)
                {
                    left.Grid(220, others.Select(n => NoteCard(left, n)));
                }
            },
            right => DrawFocus(right));
    }

    Control NoteCard(U u, JsonNode n)
    {
        int id = n.Num("id");
        bool pinned = n.IsOn("pinned");
        var body = n.Txt("body");
        var lines = body.Split('\n');
        var heading = n.Txt("title") is { Length: > 0 } t ? t : (lines[0] is { Length: > 0 } fl ? (fl.Length > 60 ? fl[..60] : fl) : "Note");
        var tintHex = Tint(n.Txt("color"));

        return u.Card(c =>
        {
            var barLeft = K.H(6);
            if (tintHex != null)
            {
                var dot = new Panel { MouseFilter = Control.MouseFilterEnum.Ignore, CustomMinimumSize = new Vector2(8, 8), SizeFlagsVertical = Control.SizeFlags.ShrinkCenter };
                dot.AddThemeStyleboxOverride("panel", K.Box(Tokens.Hex(tintHex), 4));
                barLeft.AddChild(dot);
            }
            barLeft.AddChild(U.T(heading, 14, 650).Ellipsis());
            c.Bar(barLeft, U.Icon(pinned ? "lucide:pin-off" : "lucide:pin", pinned ? "Unpin" : "Pin to the top", () => _ = UpdateNote(n, new JsonObject
            {
                ["title"] = n.Txt("title"),
                ["body"] = n.Txt("body"),
                ["color"] = n.Txt("color"),
                ["pinned"] = !pinned,
                ["done"] = n.IsOn("done"),
            }), 28));

            for (int i = 0; i < Math.Min(14, lines.Length); i++)
            {
                int idx = i;
                var line = lines[idx];
                var m = CheckRx.Match(line);
                if (m.Success)
                {
                    bool isDone = m.Groups[1].Value != " ";
                    var text = m.Groups[2].Value;
                    var row = K.H(8);
                    row.AddChild(U.Switch(isDone, v =>
                    {
                        var copy = body.Split('\n');
                        copy[idx] = $"[{(v ? "x" : " ")}] {text}";
                        _ = UpdateNote(n, new JsonObject
                        {
                            ["title"] = n.Txt("title"),
                            ["body"] = string.Join("\n", copy),
                            ["color"] = n.Txt("color"),
                            ["pinned"] = pinned,
                            ["done"] = n.IsOn("done"),
                        });
                    }));
                    row.AddChild(U.Wrap(text, 12.5f, isDone ? P.Muted : P.Text2));
                    c.Add(row);
                }
                else if (line != "")
                {
                    c.Text(line, 12.5f);
                }
            }

            c.Faint(Fmt.Day(n.Txt("updated")));
        }, () => OpenEditor(n));
    }

    async Task UpdateNote(JsonNode n, JsonObject patch)
    {
        await Do($"/api/notes/{n.Num("id")}", patch, "", "PUT");
    }

    void OpenEditor(JsonNode? n)
    {
        bool isNew = n == null;
        int id = n?.Num("id") ?? 0;
        var st = new JsonObject
        {
            ["title"] = n?.Txt("title") ?? "",
            ["body"] = n?.Txt("body") ?? "",
            ["color"] = n?.Txt("color") ?? "",
            ["pinned"] = n?.IsOn("pinned") ?? false,
            ["done"] = n?.IsOn("done") ?? false,
        };
        Action redraw = () => { };

        async Task SaveAndClose()
        {
            var title = st.Txt("title");
            var body = st.Txt("body");
            if (isNew && title.Trim() == "" && body.Trim() == "") { CloseDrawer(); return; }
            var payload = new JsonObject
            {
                ["title"] = title,
                ["body"] = body,
                ["color"] = st.Txt("color"),
                ["pinned"] = st.IsOn("pinned"),
                ["done"] = st.IsOn("done"),
            };
            var ok = isNew
                ? await Do("/api/notes", payload, "Note saved")
                : await Do($"/api/notes/{id}", payload, "Saved", "PUT");
            if (ok) CloseDrawer();
        }

        var foot = new List<Control>();
        if (!isNew)
        {
            foot.Add(U.Btn("Delete", () => Ask("Delete note", "Delete this note?", "Delete", async () =>
            {
                if (await Do($"/api/notes/{id}", null, "Note deleted", "DELETE")) CloseDrawer();
            }), "", "danger"));
        }
        foot.Add(U.Primary("Done", () => _ = SaveAndClose()));

        redraw = Drawer(isNew ? "New note" : "Edit note", "", p =>
        {
            p.H("Title");
            var titleEd = Form.Box(new Field1("Optional", 14, st.Txt("title")));
            titleEd.TextChanged += s => st["title"] = s;
            p.Add(titleEd);

            p.Bar(U.T("Note", 12.5f, 600, P.Text2), U.Small("+ checklist item", () =>
            {
                var b = st.Txt("body");
                st["body"] = (b == "" ? "" : b.EndsWith('\n') ? b : b + "\n") + "[ ] ";
                redraw();
            }));

            var bodyEd = new TextEdit
            {
                Text = st.Txt("body"),
                WrapMode = TextEdit.LineWrappingMode.Boundary,
                CustomMinimumSize = new Vector2(0, 220),
            };
            Form.Style(bodyEd);
            bodyEd.TextChanged += () => st["body"] = bodyEd.Text;
            p.Add(bodyEd);

            p.H("Colour");
            p.Add(U.Chips(st.Txt("color"), c => { st["color"] = c; redraw(); },
                NoteColors.Select(x => (x.id, x.label))));
        }, 520, foot.ToArray());
    }

    void DrawFocus(U u)
    {
        int total = TotalSec();
        int left = LeftSec();
        double pct = total > 0 ? (1.0 - (double)left / total) * 100.0 : 0;
        var timeTxt = $"{left / 60:00}:{left % 60:00}";

        u.Panel("Focus timer", $"{_done} session{(_done == 1 ? "" : "s")} done", p =>
        {
            var pills = U.Pills(_mode, PickMode, false, Modes.Select(m => (m.name, m.name, (string?)null)).ToArray()); pills.SizeFlagsHorizontal = Control.SizeFlags.ShrinkCenter; p.Add(pills);
            var ring = U.Ring(pct, _mode, _endMs > 0 ? "accent" : "info", 150, timeTxt);
            var wrap = new CenterContainer();
            wrap.AddChild(ring);
            p.Add(wrap);
            p.Row(
                _endMs > 0
                    ? U.Primary("Pause", PauseFocus)
                    : U.Primary(left < total ? "Resume" : "Start", StartFocus),
                U.Btn("Reset", () => PickMode(_mode)));
        });
    }

    void PickMode(string m)
    {
        _mode = m;
        _endMs = 0;
        _left0 = TotalSec();
        Local.Set("ga-focus-mode", m);
        Local.Set("ga-focus-end", "0");
        Redraw();
    }

    void StartFocus()
    {
        _endMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() + LeftSec() * 1000L;
        Local.Set("ga-focus-end", _endMs.ToString());
        Local.Set("ga-focus-mode", _mode);
        Redraw();
    }

    void PauseFocus()
    {
        _left0 = LeftSec();
        _endMs = 0;
        Local.Set("ga-focus-end", "0");
        Redraw();
    }
}

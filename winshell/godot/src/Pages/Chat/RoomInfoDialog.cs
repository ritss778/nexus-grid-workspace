// Standalone modal dialog for room info (web: InfoPanel in pages/Chat.tsx + StatsTab in chat/Extras.tsx).
// Supports about, files, pinned messages, members (via MembersDialog) and activity stats.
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

public partial class RoomInfoDialog : VBoxContainer
{
    static Palette P => Tokens.P;
    readonly ChatRoom _room;
    readonly List<ChatPerson> _people;
    readonly Action<string>? _onJump, _onOpenRoom;
    readonly Action? _close;

    readonly VBoxContainer _top = K.V(0), _body = K.V(6);
    string _tab;
    bool _edit, _admin, _fixed;
    int _memberCount;
    List<ChatEv>? _files, _pins;
    JsonNode? _stats;

    RoomInfoDialog(ChatRoom room, IReadOnlyList<ChatPerson>? people, string startTab, Action<string>? onJump, Action<string>? onOpenRoom, Action? close)
    {
        _room = room;
        _people = people?.ToList() ?? new List<ChatPerson>();
        _tab = startTab;
        _onJump = onJump;
        _onOpenRoom = onOpenRoom;
        _close = close;
        _memberCount = room.Members;
        AddThemeConstantOverride("separation", 0);
    }

    /// <summary>Opens the room info modal dialog.</summary>
    public static Overlay.Layer Open(ChatRoom room, IReadOnlyList<ChatPerson>? people = null, string startTab = "about", Action<string>? onJump = null, Action<string>? onOpenRoom = null)
    {
        Overlay.Layer? layer = null;
        var view = new RoomInfoDialog(room, people, startTab, onJump, onOpenRoom, () => layer?.Close());
        layer = ChatBits.Dialog("im-info-dlg", "Chat info", view, 480, 660, K.Spacer(0, 0, true), U.Btn("Close", () => layer?.Close()));
        return layer;
    }

    public override void _Ready()
    {
        AddChild(_top);
        var sc = new Scroll(K.Pad(4, 10, 6, 12, _body));
        sc.SizeFlagsVertical = SizeFlags.ExpandFill;
        AddChild(sc);

        DrawTop();
        DrawBody();
        _ = LoadMeta();
        if (_people.Count == 0) _ = LoadPeople();
        LoadTab();
    }

    async Task LoadPeople()
    {
        var d = await Api.Get("/api/im/people");
        if (d == null || !IsInstanceValid(this)) return;
        _people.Clear();
        _people.AddRange(d.Rows("people").Select(p => new ChatPerson(p.Txt("u"), p.Txt("name"), p.Txt("division"), p.Txt("title"))));
        DrawTop();
        if (_tab is "about" or "members") DrawBody();
    }

    async Task LoadMeta()
    {
        var info = Api.Get(_room.Path + "/info");
        var mems = Api.Get(_room.Path + "/members");
        await Task.WhenAll(info, mems);
        if (!IsInstanceValid(this)) return;
        if (info.Result != null)
        {
            _admin = info.Result.IsOn("admin");
            _fixed = info.Result.IsOn("fixed");
        }
        if (mems.Result != null) _memberCount = mems.Result.Rows("members").Count;
        DrawTop();
        if (_tab is "about" or "members") DrawBody();
    }

    async void LoadTab()
    {
        string t = _tab;
        if (t == "files")
        {
            _files = null;
            DrawBody();
            var d = await Api.Get(_room.Path + "/files");
            if (!IsInstanceValid(this)) return;
            _files = d.Rows("files").Select(ChatEv.From).ToList();
        }
        else if (t == "pinned")
        {
            _pins = null;
            DrawBody();
            var d = await Api.Get(_room.Path + "/pins");
            if (!IsInstanceValid(this)) return;
            _pins = d.Rows("pins").Select(ChatEv.From).ToList();
        }
        else if (t == "stats")
        {
            _stats = null;
            DrawBody();
            _stats = await Api.Get(_room.Path + "/stats") ?? new JsonObject();
        }
        if (IsInstanceValid(this) && IsInsideTree() && t == _tab) DrawBody();
    }

    static Control Mid(Control c) { c.SizeFlagsHorizontal = SizeFlags.ShrinkCenter; return c; }

    void DrawTop()
    {
        foreach (var c in _top.GetChildren()) { _top.RemoveChild(c); c.QueueFree(); }
        var v = K.V(4);
        v.AddChild(Mid(ChatBits.RoomFace(_room, 72)));

        if (_edit)
        {
            var name = Form.Box(new Field1("Group name", 14, _room.Name) { MaxLength = 80 });
            var topic = new TextEdit { Text = _room.Topic, PlaceholderText = "Description (optional)", WrapMode = TextEdit.LineWrappingMode.Boundary, CustomMinimumSize = new Vector2(0, 62) };
            Form.Style(topic);
            v.AddThemeConstantOverride("separation", 8);
            v.AddChild(name);
            v.AddChild(topic);
            var btns = K.H(8);
            btns.Alignment = AlignmentMode.End;
            btns.AddChild(U.Btn("Cancel", () => { _edit = false; DrawTop(); }));
            btns.AddChild(U.Primary("Save", async () =>
            {
                var (_, err, _) = await Api.Call("POST", _room.Path + "/settings", new JsonObject { ["name"] = name.Text.Trim(), ["topic"] = topic.Text.Trim() });
                if (err != "") { ChatPage.Said(err); return; }
                _room.Name = name.Text.Trim() != "" ? name.Text.Trim() : _room.Name;
                _room.Topic = topic.Text.Trim();
                _edit = false;
                Overlay.I.Toast("Saved");
                if (IsInstanceValid(this)) DrawTop();
            }));
            v.AddChild(btns);
        }
        else
        {
            var partner = _room.Dm != "" ? _people.Find(p => p.U == _room.Dm) : null;
            var title = U.Wrap(_room.Name, 17, P.Text, 700);
            title.HorizontalAlignment = HorizontalAlignment.Center;
            v.AddChild(K.Pad(0, 6, 0, 0, title));

            int count = _memberCount > 0 ? _memberCount : _room.Members;
            string subText = _room.Dm != ""
                ? (partner?.Title is { Length: > 0 } pt ? pt : _room.Dm)
                : (_room.Topic != "" ? _room.Topic : Fmt.S(count, "member"));
            var sub = U.Wrap(subText, 13, P.Muted);
            sub.HorizontalAlignment = HorizontalAlignment.Center;
            v.AddChild(sub);

            if (_room.Dm != "" && Chat.Label(Chat.Of(_room.Dm)) is { Length: > 0 } st)
            {
                var h = K.H(6);
                h.AddChild(ChatBits.Dot(_room.Dm, 9));
                h.AddChild(K.Text(st, 12.5f, P.Text2));
                v.AddChild(Mid(h));
            }
            if (_room.Dm == "" && _admin)
            {
                v.AddChild(Mid(ChatBits.Link("Rename / description", () => { _edit = true; DrawTop(); })));
            }
        }
        _top.AddChild(K.Pad(8, 2, 8, 10, v));

        // Quick action tiles
        var acts = new HFlowContainer { Alignment = FlowContainer.AlignmentMode.Center };
        acts.AddThemeConstantOverride("h_separation", 6);
        acts.AddThemeConstantOverride("v_separation", 6);
        bool canCall = Chat.Active == null;
        void Act(string icon, string text, Action act, bool enabled = true)
        {
            var h = new Hit
            {
                Normal = K.Box(P.CardSoft, 10, P.Line),
                Hover = K.Box(ChatBits.HoverC, 10, P.LineHi),
                Click = enabled ? act : null,
                Modulate = new Color(1f, 1f, 1f, enabled ? 1f : 0.45f),
            };
            var c = K.V(4);
            c.Alignment = AlignmentMode.Center;
            c.AddChild(Mid(Icons.Rect("lucide:" + icon, 18, P.Text2)));
            var l = K.Text(text, 11, P.Text2);
            l.HorizontalAlignment = HorizontalAlignment.Center;
            c.AddChild(l);
            h.AddChild(c);
            acts.AddChild(h.Fixed(_room.Dm != "" ? 68 : 88, 54));
        }

        Act("phone", "Call", async () => ChatPage.Said(await Chat.StartCall(_room.Id, "voice")), canCall);
        Act("video", "Video", async () => ChatPage.Said(await Chat.StartCall(_room.Id, "video")), canCall);
        Act(_room.Fav ? "pin-off" : "pin", _room.Fav ? "Unpin" : "Pin", async () => { await ChatPage.Tag(_room, "fav", !_room.Fav); _room.Fav = !_room.Fav; if (IsInstanceValid(this)) DrawTop(); });
        Act(_room.Muted ? "bell" : "bell-off", _room.Muted ? "Unmute" : "Mute", async () => { await ChatPage.Tag(_room, "mute", !_room.Muted); _room.Muted = !_room.Muted; if (IsInstanceValid(this)) DrawTop(); });
        Act("archive", _room.Archived ? "Unarchive" : "Archive", async () => { await ChatPage.Tag(_room, "archive", !_room.Archived); _room.Archived = !_room.Archived; if (IsInstanceValid(this)) DrawTop(); });
        if (_room.Dm == "")
        {
            Act("link", "Meeting link", () => Live.Copy($"{Api.Base}/chat?room={Uri.EscapeDataString(_room.Id)}&join=1", "Meeting link copied. Anyone in this group can open it to join the call."));
        }
        _top.AddChild(K.Pad(6, 0, 6, 10, acts));

        // Tabs
        var tabs = K.H(4);
        tabs.Alignment = AlignmentMode.Center;
        foreach (var (id, label) in new[] { ("about", "About"), ("files", "Files"), ("pinned", "Pinned"), ("members", $"Members ({_memberCount})"), ("stats", "Stats") })
        {
            if (id == "members" && _room.Dm != "") continue;
            bool on = _tab == id;
            StyleBoxFlat TabBox(Color c) => new()
            {
                BgColor = Colors.Transparent,
                BorderColor = c,
                BorderWidthBottom = 2,
                ContentMarginLeft = 10,
                ContentMarginRight = 10,
                ContentMarginTop = 6,
                ContentMarginBottom = 6,
            };
            var h = new Hit
            {
                Normal = TabBox(on ? P.Accent : Colors.Transparent),
                Hover = TabBox(on ? P.Accent : P.LineHi),
                Click = () => { _tab = id; DrawTop(); DrawBody(); LoadTab(); },
            };
            h.AddChild(K.Text(label, 12.5f, on ? P.Text : P.Muted, on ? 600 : 500));
            tabs.AddChild(h);
        }
        _top.AddChild(tabs);
        _top.AddChild(ChatBits.Hr());
    }

    void Faint(string s) => _body.AddChild(U.Wrap(s, 13, P.Muted));

    void Item(Control face, string name, string sub, string time, Action? click, params Control?[] right)
    {
        var h = new Hit
        {
            Normal = K.Box(Colors.Transparent, 10, null, 0, 6, 6),
            Hover = K.Box(click != null ? ChatBits.HoverC : Colors.Transparent, 10, null, 0, 6, 6),
            Click = click,
        };
        var r = K.H(10);
        r.AddChild(face);
        var t = K.V(1);
        t.SizeFlagsHorizontal = SizeFlags.ExpandFill;
        t.SizeFlagsVertical = SizeFlags.ShrinkCenter;
        var n = K.H(6);
        n.AddChild(K.Text(name, 13.5f, P.Text, 600).Ellipsis());
        if (time != "") n.AddChild(K.Text(time, 11, P.Muted));
        t.AddChild(n);
        if (sub != "") t.AddChild(K.Text(sub, 12, P.Muted).Ellipsis());
        r.AddChild(t);
        foreach (var c in right) if (c != null) r.AddChild(c);
        h.AddChild(r);
        _body.AddChild(h);
    }

    void DrawBody()
    {
        foreach (var c in _body.GetChildren()) { _body.RemoveChild(c); c.QueueFree(); }
        switch (_tab)
        {
            case "about":
                if (_room.Dm != "" && _people.Find(p => p.U == _room.Dm) is { } pr)
                {
                    var h = K.H(8);
                    h.AddChild(K.Text("Division", 13, P.Text, 600));
                    h.AddChild(K.Text(ChatBits.Div.GetValueOrDefault(pr.Division, pr.Division), 13, P.Text2));
                    _body.AddChild(h);
                }
                _body.AddChild(U.Wrap("Messages are stored on NEXUS-GRID's own server. Use the menu on a message to react, reply, forward, or turn it into a ticket or task.", 13, P.Text2));
                if (_fixed)
                {
                    Faint("This company room follows the division list.");
                }
                else if (_room.Dm == "")
                {
                    var leave = U.Btn("Leave chat", () => Overlay.I.Confirm("Leave chat", $"Leave {_room.Name}? You can be added again later.", "Leave", async () =>
                    {
                        var (_, err, _) = await Api.Call("POST", _room.Path + "/leave", new JsonObject());
                        if (err != "") { ChatPage.Said(err); return; }
                        Chat.Rooms.Remove(_room.Id);
                        _close?.Invoke();
                        _onOpenRoom?.Invoke("");
                    }), "lucide:log-out", "danger");
                    leave.SizeFlagsHorizontal = SizeFlags.ShrinkBegin;
                    _body.AddChild(K.Pad(0, 8, 0, 0, leave));
                }
                break;

            case "files":
                if (_files == null) { Faint("Loading…"); break; }
                if (_files.Count == 0) { Faint("No files shared yet."); break; }
                var pics = _files.Where(f => f.Type == "m.image").ToList();
                if (pics.Count > 0)
                {
                    var g = new GridContainer { Columns = 3 };
                    g.AddThemeConstantOverride("h_separation", 6);
                    g.AddThemeConstantOverride("v_separation", 6);
                    foreach (var f in pics) g.AddChild(U.Photo(f.Url, 130, 100));
                    _body.AddChild(K.Pad(0, 0, 0, 8, g));
                }
                foreach (var f in _files.Where(f => f.Type != "m.image"))
                {
                    Item(Icons.Rect(f.Type == "m.audio" ? "lucide:mic" : f.Type == "m.video" ? "lucide:video" : "lucide:file", 20, P.Text2),
                        f.Body, Fmt.Join(f.Name, ChatPage.When(f.Ts), ChatConversation.SizeOf(f.Size)), "",
                        () => ChatConversation.Get(f), Icons.Rect("lucide:download", 15, P.Muted));
                }
                break;

            case "pinned":
                if (_pins == null) { Faint("Loading…"); break; }
                if (_pins.Count == 0) { Faint("No pinned messages. Use the menu on a message to pin one."); break; }
                foreach (var p in _pins)
                {
                    var pid = p.Id;
                    Item(Avatar.Make(p.Name, p.Sender, "c", 30, true), p.Name, Chat.Brief(p), ChatPage.When(p.Ts),
                        _onJump != null ? () => { _close?.Invoke(); _onJump(pid); } : null);
                }
                break;

            case "members":
                _body.AddChild(MembersDialog.CreateEmbedded(_room, _people, _admin, _fixed, id =>
                {
                    _close?.Invoke();
                    _onOpenRoom?.Invoke(id);
                }, n =>
                {
                    _memberCount = n;
                    if (IsInstanceValid(this)) DrawTop();
                }));
                break;

            case "stats":
                DrawStats();
                break;
        }
    }

    void DrawStats()
    {
        if (_stats == null) { Faint("Counting…"); return; }
        var top = _stats.List("top");
        var days = _stats.List("days");
        var kpis = K.H(8);
        foreach (var (v, label) in new[] { ($"{_stats.Num("messages")}", "messages"), ($"{_stats.Num("files")}", "files"), ($"{top.Count}", "people posting") })
        {
            var c = K.V(0);
            var num = K.Text(v, 20, P.Text, 700);
            var sub = K.Text(label, 11, P.Muted);
            num.HorizontalAlignment = sub.HorizontalAlignment = HorizontalAlignment.Center;
            c.AddChild(num);
            c.AddChild(sub);
            kpis.AddChild(K.Panel(K.Box(P.CardSoft, 10, P.Line, 1, 6, 8), c).Grow());
        }
        _body.AddChild(kpis);

        static (string n, int c) Pair(JsonNode? x) => (x?[0]?.ToString() ?? "", int.TryParse(x?[1]?.ToString(), out var i) ? i : 0);
        _body.AddChild(K.Pad(0, 10, 0, 2, K.Text("Most active", 12, P.Muted, 600)));
        var ranked = top.Select(Pair).ToList();
        double max = ranked.Count > 0 ? Math.Max(1, ranked.Max(x => x.c)) : 1;
        if (ranked.Count == 0) Faint("No messages yet.");
        foreach (var (n, c) in ranked)
        {
            var h = K.H(8);
            var t = K.Text(n, 12.5f, P.Text2);
            t.CustomMinimumSize = new Vector2(116, 0);
            t.ClipText = true;
            t.TextOverrunBehavior = TextServer.OverrunBehavior.TrimEllipsis;
            h.AddChild(t);
            var m = U.Meter(100 * c / max);
            m.SizeFlagsHorizontal = SizeFlags.ExpandFill;
            m.SizeFlagsVertical = SizeFlags.ShrinkCenter;
            h.AddChild(m);
            h.AddChild(K.Text($"{c}", 12, P.Text, 600));
            _body.AddChild(h);
        }

        if (days.Count > 0)
        {
            _body.AddChild(K.Pad(0, 10, 0, 2, K.Text("Messages per day", 12, P.Muted, 600)));
            var dList = days.Select(Pair).ToList();
            double dm = Math.Max(1, dList.Max(x => x.c));
            var bars = K.H(2);
            bars.CustomMinimumSize = new Vector2(0, 74);
            foreach (var (n, c) in dList)
            {
                var b = new Panel
                {
                    TooltipText = $"{n}: {c}",
                    SizeFlagsHorizontal = SizeFlags.ExpandFill,
                    SizeFlagsVertical = SizeFlags.ShrinkEnd,
                    CustomMinimumSize = new Vector2(2, (float)Math.Max(4, 74 * c / dm)),
                };
                b.AddThemeStyleboxOverride("panel", K.Box(P.Accent, 2));
                bars.AddChild(b);
            }
            _body.AddChild(bars);
            var foot = K.H(0);
            foot.AddChild(K.Text(Cut5(dList[0].n), 11, P.Muted).Ellipsis());
            foot.AddChild(K.Text(Cut5(dList[^1].n), 11, P.Muted));
            _body.AddChild(foot);
        }

        Faint("Based on the latest 500 messages.");
        static string Cut5(string s) => s.Length > 5 ? s[5..] : s;
    }
}

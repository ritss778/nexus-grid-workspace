// Standalone modal dialog (and embeddable list) for a room's members (web: InfoPanel members tab + CallPeople).
// Supports filtering current members, online filter, inviting new people, direct messaging, calling and admin removal.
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

public partial class MembersDialog : VBoxContainer
{
    static Palette P => Tokens.P;
    readonly ChatRoom _room;
    readonly List<ChatPerson> _people;
    readonly Action<string>? _onOpenRoom;
    readonly Action<int>? _onCount;
    readonly Action? _close;
    readonly bool _embedded;

    bool _admin, _fixed;
    string _filter = "", _addQuery = "";
    bool _onlineOnly;
    List<(string u, string name, string title)> _members = new();
    bool _loaded;
    readonly HBoxContainer _chips = K.H(6);
    readonly VBoxContainer _inviteHits = K.V(2);
    readonly VBoxContainer _list = K.V(2);
    Field1? _addEdit;

    MembersDialog(ChatRoom room, IReadOnlyList<ChatPerson>? people, bool admin, bool isFixed, Action<string>? onOpenRoom, Action<int>? onCount, Action? close, bool embedded)
    {
        _room = room;
        _people = people?.ToList() ?? new List<ChatPerson>();
        _admin = admin;
        _fixed = isFixed;
        _onOpenRoom = onOpenRoom;
        _onCount = onCount;
        _close = close;
        _embedded = embedded;
        AddThemeConstantOverride("separation", 8);
    }

    /// <summary>Opens the member list as a standalone modal dialog.</summary>
    public static Overlay.Layer Open(ChatRoom room, IReadOnlyList<ChatPerson>? people = null, Action<string>? onOpenRoom = null)
    {
        Overlay.Layer? layer = null;
        var view = new MembersDialog(room, people, false, false, onOpenRoom, null, () => layer?.Close(), false);
        layer = ChatBits.Dialog("im-members-dlg", $"Members · {ChatPage.Cut(room.Name, 28)}", view, 500, 620, K.Spacer(0, 0, true), U.Btn("Close", () => layer?.Close()));
        return layer;
    }

    /// <summary>Creates an embeddable members section for <see cref="RoomInfoDialog"/>.</summary>
    internal static Control CreateEmbedded(ChatRoom room, IReadOnlyList<ChatPerson> people, bool admin, bool isFixed, Action<string>? onOpenRoom, Action<int>? onCount)
    {
        return new MembersDialog(room, people, admin, isFixed, onOpenRoom, onCount, null, true);
    }

    public override void _Ready()
    {
        if (!_fixed)
        {
            var (addBox, addEdit) = ChatBits.Search("Add someone to this group", t => { _addQuery = t.Trim(); DrawInviteHits(); }, "user-plus");
            _addEdit = addEdit;
            AddChild(addBox);
            AddChild(_inviteHits);
        }

        if (!_embedded)
        {
            var (searchBox, _) = ChatBits.Search("Filter members", t => { _filter = t.Trim(); DrawList(); });
            AddChild(searchBox);
            AddChild(_chips);
        }

        if (_embedded)
        {
            AddChild(_chips);
            AddChild(_list);
        }
        else
        {
            var sc = new Scroll(K.Pad(2, 0, 6, 8, _list));
            sc.SizeFlagsVertical = SizeFlags.ExpandFill;
            AddChild(sc);
        }

        DrawChips();
        DrawList();
        _ = LoadAll();
    }

    async Task LoadAll()
    {
        var mems = Api.Get(_room.Path + "/members");
        Task<JsonNode?>? meta = _embedded ? null : Api.Get(_room.Path + "/info");
        Task<JsonNode?>? ppl = _people.Count == 0 ? Api.Get("/api/im/people") : null;
        var tasks = new List<Task> { mems };
        if (meta != null) tasks.Add(meta);
        if (ppl != null) tasks.Add(ppl);
        await Task.WhenAll(tasks);
        if (!IsInstanceValid(this)) return;

        if (mems.Result != null)
        {
            _members = mems.Result.Rows("members").Select(m => (m.Txt("u"), m.Txt("name"), m.Txt("title"))).ToList();
            _loaded = true;
            _onCount?.Invoke(_members.Count);
        }
        if (meta?.Result != null)
        {
            _admin = meta.Result.IsOn("admin");
            _fixed = meta.Result.IsOn("fixed");
        }
        if (ppl?.Result != null)
        {
            _people.Clear();
            _people.AddRange(ppl.Result.Rows("people").Select(p => new ChatPerson(p.Txt("u"), p.Txt("name"), p.Txt("division"), p.Txt("title"))));
        }

        DrawChips();
        DrawInviteHits();
        DrawList();
    }

    async Task ReloadMembers()
    {
        var d = await Api.Get(_room.Path + "/members");
        if (d == null || !IsInstanceValid(this)) return;
        _members = d.Rows("members").Select(m => (m.Txt("u"), m.Txt("name"), m.Txt("title"))).ToList();
        _loaded = true;
        _onCount?.Invoke(_members.Count);
        DrawChips();
        DrawInviteHits();
        DrawList();
    }

    void DrawChips()
    {
        foreach (var c in _chips.GetChildren()) { _chips.RemoveChild(c); c.QueueFree(); }
        int online = _members.Count(m => m.u == Chat.Me || Chat.Of(m.u)?.On == true);
        _chips.AddChild(ChatBits.Chip($"All ({_members.Count})", !_onlineOnly, () => { _onlineOnly = false; DrawChips(); DrawList(); }));
        _chips.AddChild(ChatBits.Chip($"Online ({online})", _onlineOnly, () => { _onlineOnly = true; DrawChips(); DrawList(); }));
    }

    void DrawInviteHits()
    {
        foreach (var c in _inviteHits.GetChildren()) { _inviteHits.RemoveChild(c); c.QueueFree(); }
        if (_fixed || _addQuery.Length < 2) return;
        var have = _members.Select(m => m.u).ToHashSet();
        var hits = _people.Where(p => !have.Contains(p.U) && $"{p.Name}\n{p.U}\n{p.Title}".Contains(_addQuery, StringComparison.OrdinalIgnoreCase)).Take(6).ToList();
        foreach (var p in hits)
        {
            var login = p.U;
            var h = new Hit
            {
                Normal = K.Box(P.CardSoft, 8, P.Line, 1, 8, 6),
                Hover = K.Box(ChatBits.HoverC, 8, P.LineHi, 1, 8, 6),
                Click = () => _ = Invite(login),
            };
            var r = K.H(10);
            r.AddChild(Avatar.Make(p.Name, p.U, "c", 30, true));
            var t = K.V(1);
            t.SizeFlagsHorizontal = SizeFlags.ExpandFill;
            t.AddChild(K.Text(p.Name, 13.5f, P.Text, 600).Ellipsis());
            if (p.Title != "") t.AddChild(K.Text(p.Title, 12, P.Muted).Ellipsis());
            r.AddChild(t);
            r.AddChild(Icons.Rect("lucide:plus", 15, P.Accent).Center());
            h.AddChild(r);
            _inviteHits.AddChild(h);
        }
    }

    async Task Invite(string login)
    {
        var (_, err, _) = await Api.Call("POST", _room.Path + "/invite", new JsonObject { ["user"] = login });
        if (err != "") { ChatPage.Said(err); return; }
        Overlay.I.Toast("Added");
        _addQuery = "";
        if (_addEdit != null && IsInstanceValid(_addEdit)) _addEdit.Text = "";
        await ReloadMembers();
    }

    async void MessagePerson(string login)
    {
        var (roomId, err) = await Chat.With(login);
        if (err != "") { ChatPage.Said(err); return; }
        _close?.Invoke();
        _onOpenRoom?.Invoke(roomId);
    }

    async void CallPerson(string login)
    {
        var (roomId, err) = await Chat.With(login);
        if (err != "") { ChatPage.Said(err); return; }
        var callErr = await Chat.StartCall(roomId, "voice");
        ChatPage.Said(callErr);
    }

    void DrawList()
    {
        foreach (var c in _list.GetChildren()) { _list.RemoveChild(c); c.QueueFree(); }
        if (!_loaded)
        {
            _list.AddChild(K.Pad(6, 8, 6, 8, K.Text("Loading…", 13, P.Muted)));
            return;
        }

        var shown = _members
            .Where(m => (!_onlineOnly || m.u == Chat.Me || Chat.Of(m.u)?.On == true)
                && (_filter == "" || $"{m.name}\n{m.u}\n{m.title}".Contains(_filter, StringComparison.OrdinalIgnoreCase)))
            .OrderByDescending(m => m.u == Chat.Me)
            .ThenByDescending(m => Chat.Of(m.u)?.On == true)
            .ThenBy(m => m.name, StringComparer.CurrentCultureIgnoreCase)
            .ToList();

        if (shown.Count == 0)
        {
            _list.AddChild(K.Pad(6, 8, 6, 8, K.Text("No members match.", 13, P.Muted)));
            return;
        }

        foreach (var m in shown)
        {
            bool me = m.u == Chat.Me;
            var login = m.u;
            var name = m.name;
            string status = me ? "" : Chat.Label(Chat.Of(login));
            var row = K.H(10);
            row.AddChild(me ? Avatar.Make(name, login, "c", 32, true) : ChatBits.Face(name, login, 32));
            var t = K.V(1);
            t.SizeFlagsHorizontal = SizeFlags.ExpandFill;
            t.SizeFlagsVertical = SizeFlags.ShrinkCenter;
            t.AddChild(K.Text(name + (me ? " (you)" : ""), 13.5f, P.Text, 600).Ellipsis());
            string sub = status != "" ? status : (m.title != "" ? m.title : login);
            t.AddChild(K.Text(sub, 12, P.Muted).Ellipsis());
            row.AddChild(t);

            if (!me)
            {
                row.AddChild(ChatBits.Ib("message-square", "Message", () => MessagePerson(login), 15, 28));
                row.AddChild(ChatBits.Ib("phone", "Call", () => CallPerson(login), 15, 28, enabled: Chat.Active == null));
            }
            if (_admin && !_fixed && !me)
            {
                row.AddChild(ChatBits.Ib("user-minus", "Remove from group", () => Overlay.I.Confirm("Remove member", $"Remove {name} from {_room.Name}?", "Remove", async () =>
                {
                    var (_, err, _) = await Api.Call("POST", _room.Path + "/remove", new JsonObject { ["user"] = login });
                    ChatPage.Said(err);
                    if (IsInstanceValid(this)) await ReloadMembers();
                }), 15, 28));
            }

            _list.AddChild(K.Pad(6, 5, 6, 5, row));
        }
    }
}

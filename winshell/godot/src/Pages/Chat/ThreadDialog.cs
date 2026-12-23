// Standalone modal dialog for a chat thread (web: chat/Extras.tsx ThreadPanel).
// Opens from any message or room to read the root message, view replies and post new ones.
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

public partial class ThreadDialog : VBoxContainer
{
    static Palette P => Tokens.P;
    readonly ChatRoom _room;
    readonly string _rootId;
    readonly Action<string>? _onJump;
    readonly VBoxContainer _list = K.V(4);
    Scroll _scroll = null!;
    TextEdit _input = null!;
    Hit _sendBtn = null!;
    (ChatEv root, List<ChatEv> events)? _data;
    bool _busy, _loaded;
    string _err = "";

    ThreadDialog(ChatRoom room, string rootId, Action<string>? onJump)
    {
        _room = room;
        _rootId = rootId;
        _onJump = onJump;
        AddThemeConstantOverride("separation", 8);
    }

    /// <summary>Opens the thread modal dialog for <paramref name="rootId"/> inside <paramref name="room"/>.</summary>
    public static Overlay.Layer Open(ChatRoom room, string rootId, Action<string>? onJump = null)
    {
        Overlay.Layer? layer = null;
        var view = new ThreadDialog(room, rootId, onJump != null ? id => { layer?.Close(); onJump(id); } : null);
        var foot = new List<Control?>();
        if (onJump != null)
        {
            foot.Add(ChatBits.Link("Jump to message", () => { layer?.Close(); onJump(rootId); }, "arrow-up-right", 13));
        }
        foot.Add(K.Spacer(0, 0, true));
        foot.Add(U.Btn("Close", () => layer?.Close()));
        layer = ChatBits.Dialog("im-thread-dlg", $"Thread · {ChatPage.Cut(room.Name, 28)}", view, 520, 620, foot.ToArray());
        return layer;
    }

    public override void _Ready()
    {
        _scroll = new Scroll(K.Pad(4, 2, 8, 6, _list));
        _scroll.SizeFlagsVertical = SizeFlags.ExpandFill;
        AddChild(_scroll);
        AddChild(ChatBits.Hr());
        BuildComposer();
        DrawList();
        Chat.Fresh += OnFresh;
        _ = LoadThread(true);
    }

    public override void _ExitTree()
    {
        Chat.Fresh -= OnFresh;
    }

    void OnFresh(string roomId, ChatEv ev)
    {
        if (roomId != _room.Id || ev.Thread != _rootId) return;
        Callable.From(() =>
        {
            if (IsInstanceValid(this) && IsInsideTree()) _ = LoadThread(false);
        }).CallDeferred();
    }

    async Task LoadThread(bool scrollEnd)
    {
        var (d, err, _) = await Api.Call("GET", $"{_room.Path}/thread/{Uri.EscapeDataString(_rootId)}");
        if (!IsInstanceValid(this) || !IsInsideTree()) return;
        _loaded = true;
        if (err != "" || d?["root"] == null)
        {
            _err = err != "" ? err : "Could not load this thread.";
            DrawList();
            return;
        }
        _err = "";
        var root = ChatEv.From(d["root"]!);
        var events = d.Rows("events").Select(ChatEv.From).Where(e => e.Kind == "msg").ToList();
        _data = (root, events);
        DrawList();
        if (scrollEnd)
        {
            Callable.From(() =>
            {
                if (IsInstanceValid(_scroll)) _scroll.ScrollVertical = (int)_scroll.GetVScrollBar().MaxValue;
            }).CallDeferred();
        }
    }

    void DrawList()
    {
        foreach (var c in _list.GetChildren()) { _list.RemoveChild(c); c.QueueFree(); }
        if (!_loaded)
        {
            _list.AddChild(K.Pad(6, 12, 6, 12, K.Text("Loading…", 13, P.Muted)));
            return;
        }
        if (_err != "" || _data is not { } d)
        {
            _list.AddChild(K.Pad(6, 12, 6, 12, U.Wrap(_err != "" ? _err : "This thread is unavailable.", 13, P.Crit)));
            return;
        }

        string meName = Api.User.Txt("name", Chat.Me);
        var all = d.events.Prepend(d.root).ToList();
        for (int i = 0; i < all.Count; i++)
        {
            var e = all[i];
            var row = K.H(10);
            var av = Avatar.Make(e.Name, e.Sender, "c", i == 0 ? 32 : 28, true);
            av.SizeFlagsVertical = SizeFlags.ShrinkBegin;
            row.AddChild(av);

            var col = K.V(2);
            col.SizeFlagsHorizontal = SizeFlags.ExpandFill;
            var head = K.H(6);
            head.AddChild(K.Text(e.Name, i == 0 ? 13.5f : 13, P.Text, 600));
            var time = K.Text(e.At.ToString("HH:mm"), 11, P.Muted);
            time.TooltipText = e.At.ToString("dddd d MMMM yyyy, HH:mm", Fmt.C);
            time.MouseFilter = MouseFilterEnum.Pass;
            head.AddChild(time);
            col.AddChild(head);

            if (e.Type == "m.image" && e.Url != "")
            {
                col.AddChild(U.Photo(e.Url, 240, 150));
            }
            else if (e.Url != "")
            {
                col.AddChild(ChatBits.Link(Chat.Brief(e), () => ChatConversation.Get(e), "download", 13));
            }
            else if (e.Poll != null)
            {
                col.AddChild(U.Wrap(Chat.Brief(e), 13.5f, P.Text2));
            }
            else
            {
                col.AddChild(ChatBits.Text(e.Body, meName, false, 410, out _, out _, 13.5f));
            }

            row.AddChild(col);
            _list.AddChild(K.Pad(4, i == 0 ? 4 : 6, 4, i == 0 ? 10 : 4, row));

            if (i == 0)
            {
                _list.AddChild(ChatBits.Hr());
                if (d.events.Count > 0)
                {
                    _list.AddChild(K.Pad(4, 6, 4, 2, K.Text(d.events.Count == 1 ? "1 reply" : $"{d.events.Count} replies", 12, P.Muted, 600)));
                }
            }
        }

        if (d.events.Count == 0)
        {
            _list.AddChild(K.Pad(6, 10, 6, 6, U.Wrap("No replies yet. Start the thread.", 13, P.Muted)));
        }
        _ = _onJump;
    }

    void BuildComposer()
    {
        var row = K.H(8);
        _input = new TextEdit
        {
            PlaceholderText = "Reply in thread",
            WrapMode = TextEdit.LineWrappingMode.Boundary,
            SizeFlagsHorizontal = SizeFlags.ExpandFill,
            CustomMinimumSize = new Vector2(0, 40),
        };
        Form.Style(_input);
        _input.AddThemeStyleboxOverride("normal", K.Box(P.CardSoft, 18, P.Line, 1, 14, 9));
        _input.AddThemeStyleboxOverride("focus", K.Box(P.CardSoft, 18, P.Accent, 1, 14, 9));
        row.AddChild(_input);

        _sendBtn = new Hit
        {
            Normal = K.Box(P.Accent, 20),
            Hover = K.Box(P.Accent.Lightened(0.08f), 20),
            Tip = "Send reply",
            Click = SendReply,
        };
        var cc = new CenterContainer { MouseFilter = MouseFilterEnum.Ignore };
        cc.AddChild(Icons.Rect("lucide:send", 17, P.OnAccent));
        _sendBtn.AddChild(cc);
        _sendBtn.SizeFlagsVertical = SizeFlags.ShrinkEnd;
        row.AddChild(_sendBtn.Fixed(40, 40));

        _input.TextChanged += () =>
        {
            int lines = Enumerable.Range(0, _input.GetLineCount()).Sum(i => _input.GetLineWrapCount(i) + 1);
            _input.CustomMinimumSize = new Vector2(0, Math.Clamp(20 + _input.GetLineHeight() * lines, 40, 140));
            UpdateSendState();
        };
        _input.GuiInput += e =>
        {
            if (e is InputEventKey { Pressed: true, ShiftPressed: false, Keycode: Key.Enter or Key.KpEnter } && !_input.HasImeText())
            {
                SendReply();
                _input.AcceptEvent();
            }
        };

        AddChild(row);
        UpdateSendState();
        _input.CallDeferred(Control.MethodName.GrabFocus);
    }

    void UpdateSendState()
    {
        bool enabled = !_busy && _input.Text.Trim() != "";
        _sendBtn.Modulate = new Color(1f, 1f, 1f, enabled ? 1f : 0.45f);
        _sendBtn.MouseDefaultCursorShape = enabled ? CursorShape.PointingHand : CursorShape.Arrow;
    }

    async void SendReply()
    {
        var body = _input.Text.Trim();
        if (body == "" || _busy) return;
        _busy = true;
        UpdateSendState();
        var (_, err, _) = await Api.Call("POST", _room.Path + "/send", new JsonObject { ["body"] = body, ["thread"] = _rootId });
        _busy = false;
        if (!IsInstanceValid(this)) return;
        UpdateSendState();
        if (err != "") { ChatPage.Said(err); return; }
        _input.Text = "";
        _input.CustomMinimumSize = new Vector2(0, 40);
        UpdateSendState();
        await Task.Delay(500);
        if (IsInstanceValid(this) && IsInsideTree()) await LoadThread(true);
    }
}

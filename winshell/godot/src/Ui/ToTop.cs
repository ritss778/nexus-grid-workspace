// Back-to-top button matching the web's .ga-totop (web/components/Extras.tsx + extras.css):
// 44 x 44 circle at bottom-right, appears after scrolling past 500 px, lifts on hover, smooth-scrolls up.
using System;
using Nexus.Shell.Data;
using Nexus.Shell.Shell;
using Godot;

namespace Nexus.Shell.Ui;

public partial class ToTop : Hit
{
    static Palette P => Tokens.P;
    const float ScrollShowPx = 500f;
    const int ButtonSize = 44;
    const float EdgeRight = 22f;

    ScrollContainer? _scroll;
    float _bottomMargin = 22f;
    Spring _vis = new(0f, 0.22f, 1f);
    Spring _hoverY = new(0f, 0.18f, 1f);
    Spring _press = new(1f, 0.12f, 1f);
    Spring _scrollAnim = new(0f, 0.34f, 1f);
    bool _shown, _scrolling;
    Vector2 _basePos;

    /// <summary>Creates and attaches a back-to-top button tracking <paramref name="scroll"/>.</summary>
    public static ToTop Attach(ScrollContainer scroll, Control? parent = null, float bottomMargin = 22f)
    {
        var host = parent ?? scroll.GetParent<Control>() ?? scroll;
        var b = new ToTop { _scroll = scroll, _bottomMargin = bottomMargin };
        host.AddChild(b);
        return b;
    }

    public ToTop()
    {
        CustomMinimumSize = new Vector2(ButtonSize, ButtonSize);
        Size = new Vector2(ButtonSize, ButtonSize);
        PivotOffset = new Vector2(ButtonSize / 2f, ButtonSize / 2f);
        Tip = "Back to top";
        Visible = false;
        Modulate = new Color(1f, 1f, 1f, 0f);
        ZIndex = 40;
        Click = ScrollToTop;
    }

    public override void _Ready()
    {
        Normal = MakeStyle(false);
        Hover = MakeStyle(true);
        Down = MakeStyle(true);
        base._Ready();

        var center = new CenterContainer { MouseFilter = MouseFilterEnum.Ignore };
        center.SetAnchorsAndOffsetsPreset(LayoutPreset.FullRect);
        center.AddChild(Icons.Rect("lucide:chevron-up", 18, P.Text));
        AddChild(center);

        MouseEntered += () => { _hoverY.Target = Look.Effects == "light" ? 0f : -2f; };
        MouseExited += () => { _hoverY.Target = 0f; _press.Target = 1f; };

        Place();
        if (GetParent() is Control pc) pc.Resized += Place;
        if (_scroll != null)
        {
            _scroll.GetVScrollBar().ValueChanged += OnScrollChanged;
            _scroll.GuiInput += OnScrollInput;
            UpdateTarget(_scroll.ScrollVertical);
        }
        Tokens.Changed += RestyleTheme;
    }

    public override void _ExitTree()
    {
        Tokens.Changed -= RestyleTheme;
        if (GetParent() is Control pc) pc.Resized -= Place;
        if (_scroll != null && IsInstanceValid(_scroll))
        {
            _scroll.GetVScrollBar().ValueChanged -= OnScrollChanged;
            _scroll.GuiInput -= OnScrollInput;
        }
    }

    void RestyleTheme()
    {
        if (!IsInstanceValid(this)) return;
        Normal = MakeStyle(false);
        Hover = MakeStyle(true);
        Down = MakeStyle(true);
        Restyle();
    }

    static StyleBoxFlat MakeStyle(bool hover)
    {
        var bg = hover ? P.CardSoft : Tokens.With(P.Card, P.Dark ? 0.88f : 0.94f);
        var b = K.Box(bg, ButtonSize / 2f, hover ? P.LineHi : P.Line, 1);
        b.ShadowColor = new Color(0f, 0f, 0f, P.Dark ? 0.35f : 0.16f);
        b.ShadowSize = 11;
        b.ShadowOffset = new Vector2(0f, 4f);
        return b;
    }

    void Place()
    {
        if (GetParent() is not Control pc) return;
        _basePos = new Vector2(pc.Size.X - EdgeRight - ButtonSize, pc.Size.Y - _bottomMargin - ButtonSize);
        Position = _basePos + new Vector2(0f, _hoverY.Value);
    }

    void OnScrollChanged(double value)
    {
        if (!_scrolling) UpdateTarget(value);
    }

    void OnScrollInput(InputEvent e)
    {
        if (e is InputEventMouseButton { Pressed: true }) _scrolling = false;
    }

    void UpdateTarget(double scrollY)
    {
        bool want = scrollY > ScrollShowPx;
        if (want == _shown) return;
        _shown = want;
        _vis.Target = want ? 1f : 0f;
        if (want)
        {
            Visible = true;
            MouseFilter = MouseFilterEnum.Stop;
        }
        else
        {
            MouseFilter = MouseFilterEnum.Ignore;
        }
    }

    void ScrollToTop()
    {
        if (_scroll == null || !IsInstanceValid(_scroll)) return;
        if (Look.Effects == "light" || Native.Idle.Soft)
        {
            _scroll.ScrollVertical = 0;
            UpdateTarget(0);
            return;
        }
        _scrolling = true;
        _scrollAnim = new Spring(_scroll.ScrollVertical, 0.34f, 1f) { Target = 0f };
        _shown = false;
        _vis.Target = 0f;
        MouseFilter = MouseFilterEnum.Ignore;
    }

    public override void _GuiInput(InputEvent e)
    {
        if (e is InputEventMouseButton { ButtonIndex: MouseButton.Left } mb)
        {
            _press.Target = mb.Pressed ? 0.97f : 1f;
        }
        base._GuiInput(e);
    }

    public override void _Process(double delta)
    {
        if (Native.Idle.Still) return;

        if (_scrolling && _scroll != null && IsInstanceValid(_scroll))
        {
            float y = _scrollAnim.Step(delta);
            _scroll.ScrollVertical = Mathf.RoundToInt(Math.Max(0f, y));
            if (_scrollAnim.Done)
            {
                _scroll.ScrollVertical = 0;
                _scrolling = false;
            }
        }

        bool light = Look.Effects == "light";
        if (!_vis.Done)
        {
            float v = Mathf.Clamp(_vis.Step(delta), 0f, 1f);
            Modulate = new Color(1f, 1f, 1f, v);
            float sc = light ? 1f : (0.9f + 0.1f * v) * _press.Value;
            Scale = new Vector2(sc, sc);
            if (_vis.Done && !_shown) Visible = false;
        }
        else if (!_press.Done)
        {
            float p = _press.Step(delta);
            float sc = light ? 1f : p;
            Scale = new Vector2(sc, sc);
        }

        if (!_hoverY.Done)
        {
            float hy = _hoverY.Step(delta);
            Position = _basePos + new Vector2(0f, hy);
        }
    }
}

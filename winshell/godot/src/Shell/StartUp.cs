// Start-up splash screen shown while the desktop shell signs in and loads profile, menu and home.
// Shows the NEXUS-GRID logo, KILO emoting, a friendly line on a dark background: the same dark as the sign-in screen before it and
// the engine's loading picture (assets/boot-kilo.png, KILO in the same place), so nothing flashes between them.
// and a thin progress line. Light effects or software rendering fall back to a still view with a short fade.
using System;
using Nexus.Shell.Data;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Shell;

public partial class StartUp : Control
{
    static Palette P => Tokens.P;
    static readonly Color Bg = new(0.043f, 0.051f, 0.063f), Ink = new(0.95f, 0.96f, 0.98f), Soft = new(0.72f, 0.75f, 0.80f);      // Bg = boot_splash/bg_color
    const double MinSeconds = 2.5, MaxSeconds = 9.0, FadeSeconds = 0.35;

    static readonly (double at, string mood, string line)[] Beats =
    {
        (0.0, "wave", "Getting your workspace ready"),
        (1.3, "dance", "Checking in with NEXUS-GRID"),
        (2.8, "hat", "Putting the finishing touches together"),
        (4.4, "fun", "Almost there, hang tight"),
        (6.0, "celebrate", "Welcome back"),
    };

    readonly bool _still;
    readonly ColorRect _bg = new() { MouseFilter = MouseFilterEnum.Ignore };
    readonly TextureRect _wall = new()
    {
        ExpandMode = TextureRect.ExpandModeEnum.IgnoreSize,
        StretchMode = TextureRect.StretchModeEnum.KeepAspectCovered,
        MouseFilter = MouseFilterEnum.Ignore,
    };
    readonly ColorRect _veil = new() { MouseFilter = MouseFilterEnum.Ignore };
    readonly Control _stage = new() { MouseFilter = MouseFilterEnum.Ignore };
    readonly Label _status;
    readonly Panel _track = new() { MouseFilter = MouseFilterEnum.Ignore };
    readonly Panel _fill = new() { MouseFilter = MouseFilterEnum.Ignore };
    readonly Godot.Timer _hardTimer = new() { OneShot = true, WaitTime = MaxSeconds };

    KiloBot? _kilo;
    Control? _kiloWrap;
    Spring _fade = new(1f, 0.24f, 1f);
    Spring _bar = new(0.05f, 0.28f, 1f);
    Spring _flyY = new(0f, 0.55f, 0.72f);
    Spring _flyX = new(0f, 0.55f, 0.78f);
    Spring _pop = new(0.94f, 0.45f, 0.72f);

    double _elapsed;
    int _beat = -1;
    bool _wantFinish, _closing, _stepTextSet, _freed;
    float _progress = 0.05f;

    /// <summary>True while the start-up view covers the desktop: the dock waits until it is gone.</summary>
    public static bool Showing { get; private set; }
    public override void _EnterTree() => Showing = true;

    public StartUp()
    {
        _still = Look.Effects == "light";
        SetAnchorsAndOffsetsPreset(LayoutPreset.FullRect);
        MouseFilter = MouseFilterEnum.Stop;
        FocusMode = FocusModeEnum.All;
        ZIndex = 180;
        _status = K.Text("Getting your workspace ready", 15, Soft, 500);
        _status.HorizontalAlignment = HorizontalAlignment.Center;
    }

    /// <summary>Creates, attaches and starts the full-screen start-up view.</summary>
    public static StartUp Show(Node parent)
    {
        var s = new StartUp();
        parent.AddChild(s);
        return s;
    }

    /// <summary>Updates the friendly status line and target progress (0 to 1).</summary>
    public void Step(string text, float part)
    {
        if (_freed || !IsInstanceValid(this)) return;
        if (!string.IsNullOrWhiteSpace(text))
        {
            _status.Text = text.Trim();
            _stepTextSet = true;
        }
        _progress = Mathf.Clamp(Math.Max(_progress, part), 0f, 1f);
        _bar.Target = _progress;
    }

    /// <summary>Marks loading complete. Animated mode waits until at least 2.5 s have passed.</summary>
    public void Finish()
    {
        if (_freed || _closing) return;
        _progress = 1f;
        _bar.Target = 1f;
        _wantFinish = true;
        if (_still || _elapsed >= MinSeconds) BeginClose();
    }

    void Skip()
    {
        if (_freed || _closing) return;
        BeginClose();
    }

    void BeginClose()
    {
        if (_closing || _freed) return;
        _closing = true;
        MouseFilter = MouseFilterEnum.Ignore;
        _bar.Target = 1f;
        if (_kilo != null && IsInstanceValid(_kilo)) _kilo.SetMood("celebrate");
        _fade.Response = _still ? 0.18f : (float)FadeSeconds * 0.7f;
        _fade.Target = 0f;
    }

    void CloseNow()
    {
        if (_freed) return;
        _freed = true;
        _hardTimer.Stop();
        Wall.Changed -= BindWall;
        if (IsInsideTree()) QueueFree();
    }

    public override void _Ready()
    {
        _bg.SetAnchorsAndOffsetsPreset(LayoutPreset.FullRect);
        _bg.Color = Bg;
        AddChild(_bg);

        _wall.SetAnchorsAndOffsetsPreset(LayoutPreset.FullRect);
        _wall.Modulate = new Color(1f, 1f, 1f, 1f);
        AddChild(_wall);
        Wall.Changed += BindWall;
        BindWall();

        _veil.SetAnchorsAndOffsetsPreset(LayoutPreset.FullRect);
        _veil.Color = Tokens.With(Bg, 0.78f);
        AddChild(_veil);

        _stage.SetAnchorsAndOffsetsPreset(LayoutPreset.FullRect);
        AddChild(_stage);

        var col = K.V(16);
        col.Alignment = BoxContainer.AlignmentMode.Center;
        col.SetAnchorsPreset(LayoutPreset.Center);
        col.GrowHorizontal = GrowDirection.Both;
        col.GrowVertical = GrowDirection.Both;
        _stage.AddChild(col);

        var brand = K.H(12);
        brand.Alignment = BoxContainer.AlignmentMode.Center;
        brand.AddChild(Sidebar.Mark(44));
        brand.AddChild(K.Text("KILO-Shell", 30, Ink, 700));
        col.AddChild(brand);

        if (_still)
        {
            var card = K.Panel(K.Box(Tokens.With(P.Card, 0.72f), 24, P.Line, 1, 28, 22), Sidebar.Mark(72));
            card.SizeFlagsHorizontal = SizeFlags.ShrinkCenter;
            col.AddChild(K.Pad(0, 6, 0, 6, card));
        }
        else
        {
            _kiloWrap = new Control
            {
                CustomMinimumSize = new Vector2(220, 220),
                SizeFlagsHorizontal = SizeFlags.ShrinkCenter,
                MouseFilter = MouseFilterEnum.Ignore,
            };
            _kilo = new KiloBot
            {
                AlwaysMoves = true,
                MaxFps = Native.Idle.Soft ? 12 : 30,
                Shadow = false,
            };
            _kilo.SetAnchorsAndOffsetsPreset(LayoutPreset.FullRect);
            _kiloWrap.AddChild(_kilo);
            col.AddChild(_kiloWrap);

            _flyY.Target = 0f;
            _flyX.Target = 0f;
            _pop.Target = 1f;
            _kilo.SetMood("wave");
            _beat = 0;
        }

        _status.CustomMinimumSize = new Vector2(320, 0);
        _status.SizeFlagsHorizontal = SizeFlags.ShrinkCenter;
        col.AddChild(_status);

        var barWrap = new Control
        {
            CustomMinimumSize = new Vector2(280, 4),
            SizeFlagsHorizontal = SizeFlags.ShrinkCenter,
            MouseFilter = MouseFilterEnum.Ignore,
        };
        _track.AddThemeStyleboxOverride("panel", K.Box(Tokens.With(Ink, 0.14f), 2));
        _track.SetAnchorsAndOffsetsPreset(LayoutPreset.FullRect);
        barWrap.AddChild(_track);

        _fill.AddThemeStyleboxOverride("panel", K.Box(P.Accent, 2));
        _fill.Position = Vector2.Zero;
        _fill.Size = new Vector2(280 * _bar.Value, 4);
        barWrap.AddChild(_fill);
        col.AddChild(K.Pad(0, 4, 0, 0, barWrap));

        var hint = K.Text("Click or press any key to continue", 12, Tokens.With(Soft, 0.85f), 400);
        hint.HorizontalAlignment = HorizontalAlignment.Center;
        col.AddChild(K.Pad(0, 8, 0, 0, hint));

        // Hard safety timer so the desktop can never stay blocked behind the start-up view.
        _hardTimer.Timeout += CloseNow;
        AddChild(_hardTimer);
        _hardTimer.Start();

        GrabFocus();
    }

    void BindWall()
    {
        if (!IsInstanceValid(_wall)) return;
        _wall.Texture = Wall.Backdrop ?? Wall.Cover;
        _wall.Visible = _wall.Texture != null;
    }

    public override void _ExitTree()
    {
        Showing = false;
        Wall.Changed -= BindWall;
        _hardTimer.Stop();
    }

    public override void _GuiInput(InputEvent e)
    {
        if (e is InputEventMouseButton { Pressed: true })
        {
            Skip();
            AcceptEvent();
        }
        else if (e is InputEventKey { Pressed: true, Echo: false })
        {
            Skip();
            AcceptEvent();
        }
    }

    public override void _Input(InputEvent e)
    {
        if (_freed || _closing) return;
        if (e is InputEventKey { Pressed: true, Echo: false } or InputEventMouseButton { Pressed: true })
        {
            Skip();
        }
    }

    public override void _Process(double delta)
    {
        if (_freed) return;
        if (Native.Idle.Still && !_closing)
        {
            CloseNow();
            return;
        }

        _elapsed += delta;
        if (_elapsed >= MaxSeconds)
        {
            CloseNow();
            return;
        }

        if (!_closing && _wantFinish && (_still || _elapsed >= MinSeconds))
        {
            BeginClose();
        }

        if (!_still && _kilo != null && _kiloWrap != null && IsInstanceValid(_kiloWrap))
        {
            if (!_closing)
            {
                int nextBeat = _beat;
                for (int i = 0; i < Beats.Length; i++)
                {
                    if (_elapsed >= Beats[i].at) nextBeat = i;
                }
                if (nextBeat != _beat)
                {
                    _beat = nextBeat;
                    _kilo.SetMood(Beats[_beat].mood);
                    if (!_stepTextSet) _status.Text = Beats[_beat].line;
                }
            }

            if (!_flyY.Done || !_flyX.Done || !_pop.Done)
            {
                float y = _flyY.Step(delta);
                float x = _flyX.Step(delta);
                float s = _pop.Step(delta);
                _kiloWrap.PivotOffset = _kiloWrap.Size * 0.5f;
                _kilo.Position = new Vector2(x, y);
                _kilo.PivotOffset = _kilo.Size * 0.5f;
                _kilo.Scale = new Vector2(s, s);
            }
        }

        if (!_bar.Done)
        {
            float v = Mathf.Clamp(_bar.Step(delta), 0f, 1f);
            _fill.Size = new Vector2(280f * v, 4f);
        }

        if (_closing)
        {
            float a = Mathf.Clamp(_fade.Step(delta), 0f, 1f);
            Modulate = new Color(1f, 1f, 1f, a);
            if (_fade.Done || a <= 0.01f) CloseNow();
        }
    }
}

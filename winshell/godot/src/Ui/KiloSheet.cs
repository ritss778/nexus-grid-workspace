// A picture sheet of KILO for comparing him with docs/kilo-reference (preview build only, --click=kilosheet:views|moods|big:<mood>).
using Godot;

namespace Nexus.Shell.Ui;

public sealed partial class KiloSheet : ColorRect
{
    public string What = "views";
    public override void _Ready()
    {
        Color = Tokens.Hex("#dfe6ee"); SetAnchorsAndOffsetsPreset(LayoutPreset.FullRect); var f = What.Split(':');
        (string m, float t)[] a = f[0] switch { "moods" => new[] { ("wave", 0f), ("nerd", 0f), ("celebrate", 0f), ("point", 0f), ("hat", 0f), ("sleepy", 0f), ("think", 0f), ("tap", 0f), ("alert", 0f), ("fun", 0f), ("done", 0f), ("help", 0f) }, "six" => new[] { ("celebrate", 0f), ("hat", 0f), ("sleepy", 0f), ("think", 0f), ("tap", 0f), ("done", 0f) }, "big" => new[] { (f.Length > 1 ? f[1] : "idle", f.Length > 2 ? f[2].ToFloat() : 0f) }, _ => new[] { ("idle", 0.08f), ("idle", 0.62f), ("idle", -1.49f), ("idle", 3.22f) } };
        int cols = a.Length == 12 ? 6 : a.Length == 6 ? 3 : a.Length, rows = a.Length is 12 or 6 ? 2 : 1; var s = GetViewportRect().Size; float w = s.X / cols, h = s.Y / rows;
        for (int i = 0; i < a.Length; i++) { float bh = Mathf.Min(h, w * 1.35f), bw = Mathf.Min(w, bh); var b = new KiloBot { MaxFps = 12, AlwaysMoves = true, Turn = a[i].t, Size = new(bw, bh), Position = new(i % cols * w + (w - bw) / 2, i / cols * h + (h - bh) / 2) }; AddChild(b); b.SetMood(a[i].m); }
    }
}

#if !WINDOWS
/// <summary>Writes KILO's moods as picture series for the sign-in screen (winshell/signin): --click=kilobake. Colours stay multiplied by alpha.</summary>
public sealed partial class KiloBake : Control
{
    static readonly (string mood, int n, bool loop)[] Series = { ("idle", 60, true), ("wave", 32, true), ("dance", 42, true), ("attentive", 40, true), ("shy", 40, true), ("think", 40, true), ("dizzy", 28, true), ("celebrate", 40, false) };
    public override async void _Ready()
    {
        const string dir = "/work/run/kilo"; System.IO.Directory.CreateDirectory(dir); const int W = 440, H = 550, Mix = 7; var b = new KiloBot { AlwaysMoves = true, Size = new(W * 2, H * 2), ProcessMode = ProcessModeEnum.Disabled }; AddChild(b);
        foreach (var (mood, n, loop) in Series)
        {
            b.SetMood("hover"); for (int i = 0; i < 40; i++) b.Bake(1 / 20f); b.SetMood(mood); if (loop) for (int i = 0; i < 60; i++) b.Bake(1 / 20f); var l = new List<Image>();
            for (int i = 0; i < n + (loop ? Mix : 0); i++) { b.Bake(1 / 20f); await ToSignal(RenderingServer.Singleton, RenderingServer.SignalName.FramePostDraw); await ToSignal(RenderingServer.Singleton, RenderingServer.SignalName.FramePostDraw); var p = b.Picture; p.Convert(Image.Format.Rgba8); p.Resize(W, H, Image.Interpolation.Lanczos); l.Add(p); }
            if (loop) for (int i = 0; i < Mix; i++) { var a = l[n + i].GetData(); var c = l[i].GetData(); float k = (i + 1f) / (Mix + 1); for (int j = 0; j < a.Length; j++) a[j] = (byte)(a[j] + (c[j] - a[j]) * k); l[i].SetData(W, H, false, Image.Format.Rgba8, a); }        // the end flows into the beginning
            for (int i = 0; i < n; i++) l[i].SavePng($"{dir}/{mood}-{i:00}.png"); GD.Print($"[bake] {mood} {n}");
        }
        GD.Print("[bake] done"); GetTree().Quit();
    }
}
/// <summary>The picture for the KILO Store icon (KILO with shopping bags, see-through background): --click=kiloicon.</summary>
public sealed partial class KiloIcon(string mood = "shop", int frames = 44) : Control
{
    public override async void _Ready()
    {
        const int W = 1400, H = 1750; var b = new KiloBot { AlwaysMoves = true, Shadow = false, BagUp = mood == "shop", Size = new(W, H), ProcessMode = ProcessModeEnum.Disabled }; AddChild(b); b.SetMood(mood); for (int i = 0; i < frames; i++) b.Bake(1 / 20f);
        for (int i = 0; i < 4; i++) await ToSignal(RenderingServer.Singleton, RenderingServer.SignalName.FramePostDraw);
        b.Picture.SavePng("/work/run/kiloicon.png"); GD.Print("[icon] done"); GetTree().Quit();
    }
}
#endif

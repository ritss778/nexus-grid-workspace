// Design tokens of the NEXUS-GRID dashboard, measured from the live web app (Chromium, 1280x800, 22–23 Dec 2026).
// Dark and Light are the dashboard's two themes; the accent comes from the person's profile (theme.accent / accent2),
// made readable on the theme background the same way the web does it (core/themes.ts accentInk / onAccent).
using Godot;

namespace Nexus.Shell.Ui;

public sealed class Palette
{
    public bool Dark;
    public Color Bg, Bg2, Card, CardSoft, Glass, Text, Text2, Muted, Line, LineHi, Ok, Warn, Crit, Info;
    public Color Accent, Accent2, OnAccent, AccentInk, ThemeAccent, ThemeAccent2;
    public Color Side, TopBar, MainVeil, Btn, SubText;
    public Color Pulse;
}

public static class Tokens
{
    public static Palette P { get; private set; } = Build(true, "#059669", "#10b981");
    public static event System.Action? Changed;

    public static readonly (string Id, string Name, string A, string B)[] Accents =
    {
        ("cobalt", "Cobalt Blue", "#2563eb", "#4f46e5"), ("sky", "Clear Sky", "#0ea5e9", "#2563eb"),
        ("teal", "Mineral Teal", "#0d9488", "#0284c7"), ("emerald", "Emerald", "#059669", "#10b981"),
        ("indigo", "Executive Indigo", "#4f46e5", "#7c3aed"), ("plum", "Royal Plum", "#7c3aed", "#a855f7"),
        ("amber", "Warm Amber", "#d97706", "#ea580c"), ("rose", "Ruby Rose", "#e11d48", "#db2777"),
        ("sage", "Botanical Sage", "#15803d", "#0d9488"), ("slate", "Steel Slate", "#475569", "#334155"),
    };

    public static void Apply(bool dark, string? accent, string? accent2)
    {
        P = Build(dark, accent, accent2);
        Changed?.Invoke();
    }

    public static Color Hex(string h) => Color.FromHtml(h);
    static Color A(Color c, float a) => new(c.R, c.G, c.B, a);

    static Palette Build(bool dark, string? accent, string? accent2)
    {
        var p = new Palette { Dark = dark };
        if (dark)
        {
            p.Bg = Hex("#0b0d10"); p.Bg2 = Hex("#101318"); p.Card = Hex("#14171c"); p.CardSoft = Hex("#1a1e25");
            p.Text = Hex("#edf0f4"); p.Text2 = Hex("#c3cad4"); p.Muted = Hex("#8d97a5"); p.Line = Hex("#232830"); p.LineHi = Hex("#2e343d");
            p.Ok = Hex("#34c77b"); p.Warn = Hex("#f0a43a"); p.Crit = Hex("#f0645a"); p.Info = Hex("#38bdf8");
            p.ThemeAccent = Hex("#3b82f6"); p.ThemeAccent2 = Hex("#6366f1");
            p.Glass = new Color(0.0607f, 0.0902f, 0.1381f, 0.816f);          // .glass panels over a wallpaper
            p.Side = p.Bg2;
            p.TopBar = new Color(0.0431f, 0.0510f, 0.0627f, 0.86f);
            p.MainVeil = new Color(0.0431f, 0.0510f, 0.0627f, 0.5f);
            p.Btn = p.CardSoft;
            p.SubText = new Color(0.7812f, 0.8071f, 0.8439f);
        }
        else
        {
            p.Bg = Hex("#f8fafc"); p.Bg2 = Hex("#f1f4f8"); p.Card = Hex("#ffffff"); p.CardSoft = Hex("#f8fafd");
            p.Text = Hex("#0f1722"); p.Text2 = Hex("#3b4657"); p.Muted = Hex("#5b6777"); p.Line = Hex("#e1e7ef"); p.LineHi = Hex("#c7d0dc");
            p.Ok = Hex("#04694b"); p.Warn = Hex("#8f3f05"); p.Crit = Hex("#c0362c"); p.Info = Hex("#0369a1");
            p.ThemeAccent = Hex("#2563eb"); p.ThemeAccent2 = Hex("#4f46e5");
            p.Glass = new Color(1, 1, 1, 0.834f);
            p.Side = p.Bg2;
            p.TopBar = Tokens.A(p.Bg, 0.86f);
            p.MainVeil = Tokens.A(p.Bg, 0.5f);
            p.Btn = p.Card;
            p.SubText = new Color(0.2141f, 0.2561f, 0.3204f);
        }
        var a1 = AccentInk(Hex(accent ?? (dark ? "#3b82f6" : "#2563eb")), p.Bg, dark, dark ? 3 : 5.6);
        var a2 = AccentInk(Hex(accent2 ?? accent ?? (dark ? "#6366f1" : "#4f46e5")), p.Bg, dark, dark ? 3 : 5.6);
        p.Accent = a1; p.Accent2 = a2;
        p.OnAccent = OnAccent(a1, a2);
        p.AccentInk = AccentInk(a1, p.Bg, dark, 4.5);
        p.Pulse = p.Warn;
        return p;
    }

    /// <summary>CSS color-mix(in oklab, a, b t): a moved towards b by t (0..1).</summary>
    public static Color Mix(Color a, Color b, float t)
    {
        static float L(float c) => c <= 0.04045f ? c / 12.92f : Mathf.Pow((c + 0.055f) / 1.055f, 2.4f);
        static float G(float c) => Mathf.Clamp(c <= 0.0031308f ? c * 12.92f : 1.055f * Mathf.Pow(c, 1 / 2.4f) - 0.055f, 0, 1);
        static Vector3 To(Color c)
        {
            float r = L(c.R), g = L(c.G), b = L(c.B);
            float l = Mathf.Pow(0.4122214708f * r + 0.5363325363f * g + 0.0514459929f * b, 1 / 3f), m = Mathf.Pow(0.2119034982f * r + 0.6806995451f * g + 0.1073969566f * b, 1 / 3f), s = Mathf.Pow(0.0883024619f * r + 0.2817188376f * g + 0.6299787005f * b, 1 / 3f);
            return new Vector3(0.2104542553f * l + 0.7936177850f * m - 0.0040720468f * s, 1.9779984951f * l - 2.4285922050f * m + 0.4505937099f * s, 0.0259040371f * l + 0.7827717662f * m - 0.8086757660f * s);
        }
        var v = To(a).Lerp(To(b), t);
        float l2 = v.X + 0.3963377774f * v.Y + 0.2158037573f * v.Z, m2 = v.X - 0.1055613458f * v.Y - 0.0638541728f * v.Z, s2 = v.X - 0.0894841775f * v.Y - 1.2914855480f * v.Z;
        l2 = l2 * l2 * l2; m2 = m2 * m2 * m2; s2 = s2 * s2 * s2;
        return new Color(G(4.0767416621f * l2 - 3.3077115913f * m2 + 0.2309699292f * s2), G(-1.2684380046f * l2 + 2.6097574011f * m2 - 0.3413193965f * s2), G(-0.0041960863f * l2 - 0.7034186147f * m2 + 1.7076147010f * s2), Mathf.Lerp(a.A, b.A, t));
    }

    // WCAG relative luminance and contrast, as in core/themes.ts
    static double Lum(Color c)
    {
        static double ch(double v) => v <= 0.03928 ? v / 12.92 : System.Math.Pow((v + 0.055) / 1.055, 2.4);
        return 0.2126 * ch(c.R) + 0.7152 * ch(c.G) + 0.0722 * ch(c.B);
    }
    public static double Contrast(Color a, Color b)
    {
        double x = Lum(a), y = Lum(b);
        return (System.Math.Max(x, y) + 0.05) / (System.Math.Min(x, y) + 0.05);
    }
    /// <summary>The accent, lightened (dark theme) or darkened (light theme) in 4% steps until it reaches the contrast asked for.</summary>
    public static Color AccentInk(Color a, Color bg, bool dark, double min = 4.5)
    {
        float to = dark ? 1f : 0f;
        for (float k = 0; k <= 0.8f + 1e-4f; k += 0.04f)
        {
            var c = new Color(a.R + (to - a.R) * k, a.G + (to - a.G) * k, a.B + (to - a.B) * k);
            if (Contrast(c, bg) >= min) return k == 0 ? a : new Color(Mathf.Round(c.R * 255) / 255, Mathf.Round(c.G * 255) / 255, Mathf.Round(c.B * 255) / 255);
        }
        return dark ? Hex("#f8fafc") : Hex("#0f172a");
    }
    public static Color OnAccent(Color a1, Color a2)
    {
        var W = new Color(1, 1, 1); var D = Hex("#0b1220");
        var w = System.Math.Min(Contrast(W, a1), Contrast(W, a2));
        var d = System.Math.Min(Contrast(D, a1), Contrast(D, a2));
        return w >= 4.5 || w >= d ? W : D;
    }

    /// <summary>Avatar tile colours: the same hash and gradient as components/Avatar.tsx + polish.css (.av2).</summary>
    public static int Hue(string s)
    {
        int h = 0;
        foreach (var r in s.EnumerateRunes()) h = (h * 31 + (r.Value > 0xFFFF ? char.ConvertFromUtf32(r.Value)[0] : r.Value)) % 360;
        return h;
    }
    public static Color Hsl(double h, double s, double l, float a = 1)
    {
        h = ((h % 360) + 360) % 360 / 360.0;
        double q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
        double f(double t) { if (t < 0) t += 1; if (t > 1) t -= 1; return t < 1 / 6.0 ? p + (q - p) * 6 * t : t < 0.5 ? q : t < 2 / 3.0 ? p + (q - p) * (2 / 3.0 - t) * 6 : p; }
        return new Color((float)f(h + 1 / 3.0), (float)f(h), (float)f(h - 1 / 3.0), a);
    }
    public static string Initials(string n)
    {
        var w = (n ?? "").Split((char[]?)null, System.StringSplitOptions.RemoveEmptyEntries);
        if (w.Length == 0) return "";
        var s = w[0][..1] + (w.Length > 1 ? w[^1][..1] : "");
        return s.ToUpperInvariant();
    }
    public static Color With(Color c, float alpha) => A(c, alpha);
}

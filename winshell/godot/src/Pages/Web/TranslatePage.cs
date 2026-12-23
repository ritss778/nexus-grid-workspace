// Translate (web: pages/Translate.tsx): private English ⇄ French / Arabic / Hindi on the company server.
using System.Linq;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Pages;

[Route("/translate")]
public partial class TranslatePage : Live
{
    protected override string Title => "Translate";
    protected override string HeadIcon => "lucide:globe";

    static readonly (string code, string name)[] Langs =
    {
        ("en", "English"),
        ("fr", "French"),
        ("ar", "Arabic"),
        ("hi", "Hindi"),
    };

    static readonly (string text, string label)[] Phrases =
    {
        ("Hello, how can I help you?", "Greeting"),
        ("Please send the invoice by email.", "Invoice"),
        ("The shipment will arrive tomorrow.", "Shipment"),
        ("Please restart your computer and try again.", "IT help"),
        ("The meeting is moved to 3 pm.", "Meeting"),
        ("Thank you for your patience.", "Thanks"),
    };

    string _src = Local.Get("nexus-tr-src", "auto");
    string _dst = Local.Get("nexus-tr-dst", "fr");
    string _q = "", _out = "", _det = "", _err = "";
    bool _busy, _inited;
    double _wait = -1;

    static string LangName(string c) => Langs.FirstOrDefault(l => l.code == c).name ?? c;

    protected override Task Load()
    {
        if (!_inited)
        {
            _inited = true;
            var initText = Q("text");
            if (initText != "") { _q = initText; _wait = 0.2; }
        }
        return Task.CompletedTask;
    }

    public override void _Process(double delta)
    {
        base._Process(delta);
        if (_wait < 0) return;
        _wait -= delta;
        if (_wait < 0) _ = RunTranslate();
    }

    async Task RunTranslate()
    {
        var q = _q.Trim();
        if (q == "") { _out = ""; _det = ""; _err = ""; _busy = false; Redraw(); return; }
        _busy = true;
        _err = "";
        Redraw();
        var (d, err, _) = await Api.Call("POST", "/api/translate", new JsonObject
        {
            ["q"] = _q,
            ["source"] = _src,
            ["target"] = _dst,
        });
        if (_q.Trim() != q) return;
        _busy = false;
        if (err != "") { _err = err; _out = ""; }
        else { _out = d.Txt("text"); _det = d.Txt("detected"); }
        Redraw();
    }

    void Schedule()
    {
        if (_q.Trim() == "") { _wait = -1; _out = ""; _det = ""; _err = ""; _busy = false; Redraw(); return; }
        _wait = 0.6;
    }

    void Swap()
    {
        var from = _src == "auto" ? (_det != "" ? _det : "en") : _src;
        _src = _dst;
        _dst = from;
        _q = _out;
        Local.Set("nexus-tr-src", _src);
        Local.Set("nexus-tr-dst", _dst);
        Schedule();
        Redraw();
    }

    protected override void View(U u)
    {
        u.Header("Translate",
            "English ⇄ French, Arabic and Hindi — runs on our own server, so private text never leaves the company.",
            "lucide:globe");

        var srcOpts = new[] { ("auto", _src == "auto" && _det != "" ? $"Detect language ({LangName(_det)})" : "Detect language") }
            .Concat(Langs.Select(l => (l.code, l.name))).ToList();

        u.Panel("", "", p =>
        {
            Hit Lang(Hit h) { h.CustomMinimumSize = new Vector2(0, 40); h.Normal = K.Box(P.CardSoft, 10, P.Line); return h; }
            var swap = U.Icon("lucide:arrow-left-right", "Swap languages", Swap, 38); swap.Normal = K.Box(Tokens.With(P.Accent, 0.1f), 8);
            p.Add(U.Side(6, (Lang(U.Select(_src, srcOpts, v => { _src = v; Local.Set("nexus-tr-src", v); Schedule(); Redraw(); }, 120)), 1), (swap, 0), (Lang(U.Select(_dst, Langs.Select(l => (l.code, l.name)), v => { _dst = v; Local.Set("nexus-tr-dst", v); Schedule(); Redraw(); }, 120)), 1)));
            var ed = new TextEdit { Text = _q, PlaceholderText = "Type or paste text…", WrapMode = TextEdit.LineWrappingMode.Boundary, CustomMinimumSize = new Vector2(0, 198) };
            Form.Style(ed); ed.AddThemeFontSizeOverride("font_size", 16); foreach (var st in new[] { "normal", "focus" }) ed.AddThemeStyleboxOverride(st, K.Empty(14, 12, 14, 12));
            ed.TextChanged += () => { var txt = ed.Text; if (txt.Length > 20000) { txt = txt[..20000]; ed.Text = txt; } _q = txt; Schedule(); };
            var lv = K.V(0); lv.AddChild(ed); lv.AddChild(K.Pad(10, 4, 10, 8, U.Side(8, (U.M($"{Fmt.N(_q.Length)} / 20,000", 12.5f), 1), (_q != "" ? U.Small("Clear", () => { _q = ""; _out = ""; _det = ""; _err = ""; _wait = -1; Redraw(); }, "lucide:x") : null, 0))));
            var lb = K.Panel(K.Box(P.Bg2, 14, P.Line), lv); lb.CustomMinimumSize = new Vector2(0, 240);
            var rv = K.V(8); var op = p.In(rv, true); if (_err != "") op.Note(_err, "crit"); else op.Add(U.Wrap(_out != "" ? _out : _busy ? "Translating…" : "Translation appears here", 16, _out != "" ? P.Text : P.Text2)); { var fill = K.Spacer(0, 0); fill.SizeFlagsVertical = SizeFlags.ExpandFill; rv.AddChild(fill); }
            if (_out != "") op.Add(U.Side(8, (U.M(LangName(_dst), 12.5f), 1), (U.Small("Copy", () => Copy(_out), "lucide:copy"), 0)));
            var rb = K.Panel(K.Box(Tokens.Mix(P.Bg2, P.Accent, 0.08f), 14, null, 0, 16, 14), rv); rb.SizeFlagsVertical = SizeFlags.Fill;
            var two = new Columns2(new[] { 1f, 1f }, 12); two.AddChild(lb); two.AddChild(rb); p.Add(two);
        });

        u.Panel("Quick phrases", "tap one to translate it", p =>
        {
            p.Grid(220, Phrases.Select(ph =>
            {
                var text = ph.text;
                return p.Card(c =>
                {
                    c.Add(U.T(ph.label, 12.5f, 650));
                    c.Faint(text);
                }, () => { _q = text; Schedule(); Redraw(); });
            }));
        });
    }
}

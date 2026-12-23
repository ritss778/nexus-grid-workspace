// Internet speed tests (web: pages/Speed.tsx): history chart, KPIs, recent table and "Run a test now" trigger.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Shell;
using Nexus.Shell.Ui;

namespace Nexus.Shell.Pages;

[Route("/speed", Staff = true)]
public partial class SpeedPage : Live
{
    int _days = 7;
    bool _busy;
    protected override string Title => "Internet speed"; protected override string HeadIcon => "lucide:wifi"; protected override double Every => 60;
    protected override Task Load() => Get("d", "/api/speed");

    static string Dt(double t) => t <= 0 ? "never" : DateTimeOffset.FromUnixTimeSeconds((long)t).LocalDateTime.ToString("ddd, MMM d, HH:mm");
    static string Tone(double? v) => v == null ? "" : v.Value >= 100 ? "ok" : v.Value >= 50 ? "warn" : "crit";

    static Godot.Control TintedKpi(string label, string value, string unit, string small, string tone)
    {
        var tc = U.Tone(tone);
        var v = K.V(4);
        v.AddChild(K.Text(label, 12, P.Muted, 600).Ellipsis());
        var vr = K.H(6);
        vr.AddChild(K.Text(value, value.Length > 10 ? 18 : 26, tc ?? P.Text, 800).Ellipsis());
        if (unit != "") vr.AddChild(K.Text(unit, 12.5f, P.Muted, 500));
        v.AddChild(vr);
        if (small != "") v.AddChild(K.Text(small, 12, P.Muted).Ellipsis());
        var box = K.Box(tc is Godot.Color c ? Tokens.Mix(P.Glass, c, 0.08f) : P.Glass, 12, tc is Godot.Color b ? Tokens.With(b, 0.4f) : P.Line, 1, 17, 15);
        return K.Panel(box, v);
    }

    async Task RunNow()
    {
        if (_busy) return;
        _busy = true; Redraw();
        var (r, err, _) = await Api.Call("POST", "/api/speed/run", new JsonObject());
        _busy = false;
        if (err != "") Overlay.I.Toast(err, true);
        else Overlay.I.Toast(r.Txt("message", "Speed test started"));
        Redraw();
    }

    protected override void View(U u)
    {
        var d = D["d"]; var L = d?["latest"]; bool running = d.IsOn("running");
        var hist = d.Rows("history");
        double cutoff = DateTimeOffset.UtcNow.ToUnixTimeSeconds() - _days * 86400;
        var pts = hist.Where(r => r.IsOn("ok") && r.Dbl("t") >= cutoff).ToList();
        double? down = L?["down"] is JsonValue ? L.Dbl("down") : null;
        double? up = L?["up"] is JsonValue ? L.Dbl("up") : null;
        double? ping = L?["ping"] is JsonValue ? L.Dbl("ping") : null;

        u.Header("Internet speed", $"Speed tests to {d.Txt("server", "the nearest server")} every {d.Txt("every")} — so slow days and ISP problems are on record.", "lucide:wifi",
            U.Primary(running ? "Running…" : _busy ? "Starting…" : "Run a test now", () => _ = RunNow(), "lucide:play", !_busy && !running));

        var kpis = new AutoGrid(200, 12);
        kpis.AddChild(TintedKpi("Download", down != null ? $"{down:0}" : "—", down != null ? "Mbit/s" : "", $"7-day average {d?["avg"]?["down"].Txt("d7", "—")}", Tone(down)));
        kpis.AddChild(TintedKpi("Upload", up != null ? $"{up:0}" : "—", up != null ? "Mbit/s" : "", $"7-day average {d?["avg"]?["up"].Txt("d7", "—")}", ""));
        kpis.AddChild(TintedKpi("Ping", ping != null ? $"{ping:0}" : "—", ping != null ? "ms" : "", $"7-day average {d?["avg"]?["ping"].Txt("d7", "—")}", ping > 60 ? "warn" : ""));
        kpis.AddChild(TintedKpi("Last test", L != null ? Dt(L.Dbl("t")) : "never", "", $"{d.Num("tests")} tests · {d.Num("failures_7d")} failed in 7 days · {L.Txt("isp")}", ""));
        u.Add(kpis);

        u.Panel("Speed over time", "Mbit/s · one point per test", p =>
        {
            if (pts.Count < 2) { p.EmptyBox("Not enough tests yet in this range — one runs every 3 hours."); return; }
            var legend = K.H(14);
            legend.AddChild(U.RowOf(U.Dot("accent", 8), K.Text("Download", 12, P.Muted, 600)));
            legend.AddChild(U.RowOf(U.Dot("info", 8), K.Text("Upload", 12, P.Muted, 600)));
            p.Add(legend);
            var labels = pts.Select(r => DateTimeOffset.FromUnixTimeSeconds((long)r.Dbl("t")).LocalDateTime.ToString("MMM d")).ToList();
            p.Chart(ChartKind.Line, labels, new[]
            {
                ("Download", pts.Select(r => r.Dbl("down")).ToArray()),
                ("Upload", pts.Select(r => r.Dbl("up")).ToArray()),
            }, 240, v => $"{v:0}");
        }, U.Seg(_days.ToString(), id => { _days = int.Parse(id); Redraw(); }, ("1", "24 h"), ("7", "7 days"), ("30", "30 days")));

        var recent = hist.TakeLast(40).Reverse().ToList();
        u.Panel("Recent tests", "newest first", p => p.Table("sp-recent", recent, new[]
        {
            new Col("When", r => Dt(r.Dbl("t")), Flex: 2),
            new Col("Download", r => r.IsOn("ok") ? (object)$"{r.Dbl("down"):0.0} Mbit/s" : U.T($"Failed: {r.Txt("error")}", 12.5f, 600, P.Crit), Flex: 1.5f, Weight: 600),
            new Col("Upload", r => r.IsOn("ok") ? $"{r.Dbl("up"):0.0} Mbit/s" : "—", Flex: 1),
            new Col("Ping", r => r.IsOn("ok") ? $"{r.Dbl("ping"):0} ms" : "—", W: 90, Right: true),
            new Col("Server", r => r.IsOn("ok") ? r.Txt("server") : "", Flex: 1.5f, Muted: true),
        }));
    }
}

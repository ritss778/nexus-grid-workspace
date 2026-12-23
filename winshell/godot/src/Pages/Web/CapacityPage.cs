// Capacity planner (web: pages/Capacity.tsx): storage pool usage, 30-day sparkline and linear forecast to full.
using System;
using System.Linq;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Pages;

[Route("/capacity", Area = "feature:estate")]
public partial class CapacityPage : Live
{
    protected override string Title => "Capacity planner"; protected override string HeadIcon => "lucide:bar-chart-3"; protected override double Every => 120;
    protected override Task Load() => Get("d", "/api/infra/capacity");

    static string Gb(double? b) => b == null ? "—" : b.Value >= 1e12 ? $"{b.Value / 1e12:0.00} TB" : b.Value >= 1e11 ? $"{b.Value / 1e9:0} GB" : $"{b.Value / 1e9:0.0} GB";
    static string When(double d) => d > 3650 ? "not in the foreseeable future" : d > 365 ? $"in about {d / 365:0.0} years" : d > 60 ? $"in about {Math.Round(d / 30):0} months" : $"in about {d:0} days";

    protected override void View(U u)
    {
        var pools = D["d"].Rows("pools");
        var first = pools.FirstOrDefault(p => p["days_to_full"] is JsonValue && p.Dbl("days_to_full") < 3650);
        u.Header("Capacity planner", first != null ? $"{first.Txt("name")} is the next to fill: {When(first.Dbl("days_to_full"))}." : "No storage pool is on course to fill up.", "lucide:bar-chart-3");

        if (pools.Count == 0) { u.Add(K.Panel(Parts.GlassBox(18, 24, 24), U.Wrap("No storage pools reported.", 14, P.Muted))); return; }
        u.Grid(300, pools.Select(p =>
        {
            double size = p.Dbl("size"), used = p.Dbl("used");
            double? pct = p["pct"] is JsonValue ? p.Dbl("pct") : null;
            double? perDay = p["per_day"] is JsonValue ? p.Dbl("per_day") : null;
            double? dtf = p["days_to_full"] is JsonValue ? p.Dbl("days_to_full") : null;
            var tone = (pct ?? 0) > 90 || (dtf ?? 9999) < 14 ? "crit" : (pct ?? 0) > 75 || (dtf ?? 9999) < 60 ? "warn" : "ok";
            var tc = U.Tone(tone) ?? P.Ok;

            var v = K.V(8);
            var hd = K.H(10);
            var nameLbl = K.Text(p.Txt("name"), 17, P.Text, 650).Ellipsis();
            nameLbl.SizeFlagsHorizontal = SizeFlags.ExpandFill;
            hd.AddChild(nameLbl);
            hd.AddChild(K.Text($"{(pct != null ? $"{pct:0.#}" : "?")}%", 26, tc, 750));
            v.AddChild(hd);

            v.AddChild(U.Meter(pct ?? 0, tone, 10));
            v.AddChild(U.Wrap($"{Gb(used)} of {Gb(size)} · {Gb(size - used)} free", 13.5f, P.Text2));

            var pts = p.List("history").OfType<JsonArray>().Where(a => a.Count >= 2).Select(a => a[1] is JsonValue jv && jv.TryGetValue<double>(out var dv) ? dv : (a[1] is JsonValue jl && jl.TryGetValue<long>(out var l) ? (double)l : 0)).ToArray();
            if (pts.Length >= 2)
            {
                var sp = U.Spark(pts, tone, 180, 70);
                sp.SizeFlagsHorizontal = SizeFlags.ExpandFill;
                v.AddChild(sp);
                v.AddChild(K.Text("last 30 days", 11.5f, P.Muted));
            }

            v.AddChild(U.Wrap(perDay == null ? "Not enough history yet."
                : perDay.Value <= 1e6 ? "Not growing — stable."
                : $"Growing {Gb(perDay)} a day.{(dtf != null ? $" Full {When(dtf.Value)}." : "")}", 13.5f, P.Text));

            var box = K.Box(Tokens.Mix(P.Glass, tc, 0.05f), 26, Tokens.With(tc, 0.35f), 1, 18, 16);
            var card = K.Panel(box, v);
            card.SizeFlagsHorizontal = SizeFlags.ExpandFill;
            return (Control)card;
        }), 16);
        u.Faint("Forecast = straight-line trend over the last 14 days. Big one-off changes (a new VM, a deleted backup) shift it, so treat it as a guide.");
    }
}

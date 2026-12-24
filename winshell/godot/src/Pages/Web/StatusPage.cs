// Service status (web: pages/Status.tsx): live public status page from Uptime Kuma.
using System.Collections.Generic;
using System.Linq;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Pages;

[Route("/status")]
public partial class StatusPage : Live
{
    protected override string Title => "Service status";
    protected override string HeadIcon => "lucide:activity";
    protected override double Every => 30;

    protected override Task Load() => Get("d", "/api/status");

    static string Tone(string s) => s switch
    {
        "up" => "ok",
        "down" => "crit",
        "pending" => "warn",
        "maintenance" => "info",
        _ => "",
    };

    static string StatusLabel(string s) => s switch
    {
        "up" => "Working",
        "down" => "Down",
        "pending" => "Checking",
        "maintenance" => "Maintenance",
        _ => "No data",
    };

    protected override void View(U u)
    {
        var d = D["d"];
        if (!d.IsOn("configured"))
        {
            var reason = d.Txt("reason");
            var slug = d.Txt("slug");
            u.Header("Service status", "Is everything working?", "lucide:activity");
            u.Empty(
                reason == "unreachable" ? "The status service isn't answering" : "The status page isn't set up yet",
                reason == "setup"
                    ? "Uptime Kuma has not been set up yet: open it once, choose SQLite and create the admin account."
                    : reason == "no-page"
                        ? $"In Uptime Kuma open Status Pages → New, use the address {slug}, and add the monitors you want people to see."
                        : "IT is looking at it.",
                "lucide:activity",
                U.Primary("Open Uptime Kuma", () => Native.Launch.External(Env.App("status") + "/")));
            return;
        }

        int up = d.Num("up");
        int down = d.Num("down");
        var pageSlug = d.Txt("slug");
        var groups = d.Rows("groups");
        int totalMonitors = groups.Sum(g => g.Rows("monitors").Count);

        u.Header(d.Txt("title", "Service status"),
            "Live view of the company's systems — refreshes every 30 seconds.",
            "lucide:activity");

        u.Row(
            U.Btn("Public status page", () => Native.Launch.External(Env.App("status") + $"/status/{pageSlug}"), "lucide:external-link"),
            U.Btn("Manage monitors (Uptime Kuma)", () => Native.Launch.External(Env.App("status") + "/dashboard"), "lucide:external-link"));

        if (d?["incident"] is JsonNode inc && inc is JsonObject)
        {
            u.Panel(inc.Txt("title"), "", p => p.Text(inc.Txt("content")));
        }

        u.Tiles(
            ("Working", Fmt.N(up), "ok", ""),
            ("Down", Fmt.N(down), down > 0 ? "crit" : "", ""),
            ("Overall", down > 0 ? "Problems" : "All good", down > 0 ? "crit" : "ok", ""));

        foreach (var g in groups)
        {
            var monitors = g.Rows("monitors");
            u.Panel(g.Txt("name") is { Length: > 0 } gn ? gn : "Services", $"{monitors.Count}", p =>
                p.Items(monitors, (i, m) =>
                {
                    var st = m.Txt("status", "unknown");
                    var msg = m.Txt("msg");
                    double u24 = m.Dbl("uptime24");
                    var ping = m["ping"];
                    var sub = st == "down" && msg != ""
                        ? msg
                        : $"{Fmt.N(u24, u24 == 100 ? 0 : 2)}% up in 24 h{(ping != null ? $" · {m.Txt("ping")} ms" : "")}";

                    var hist = m.List("history").Select(x => x is JsonValue jv && jv.TryGetValue<int>(out var n) ? n : x is JsonValue djv && djv.TryGetValue<double>(out var dv) ? (int)dv : -1).ToArray();
                    i.Item(m.Txt("name"), sub, null, null,
                        hist.Length > 0 ? new HistoryStrip(hist) : null,
                        U.Badge(StatusLabel(st), Tone(st)));
                }));
        }

        if (totalMonitors == 0)
            u.Faint("The status page has no monitors yet — add some in Uptime Kuma.");
    }

    public partial class HistoryStrip : Control
    {
        readonly int[] _pts;
        public HistoryStrip(int[] pts)
        {
            _pts = pts;
            CustomMinimumSize = new Vector2(Mathf.Min(180, pts.Length * 5), 18);
            MouseFilter = MouseFilterEnum.Ignore;
            SizeFlagsVertical = SizeFlags.ShrinkCenter;
        }
        public override void _Draw()
        {
            if (_pts.Length == 0) return;
            float gap = 2f;
            float w = Mathf.Max(2f, (Size.X - gap * (_pts.Length - 1)) / _pts.Length);
            for (int i = 0; i < _pts.Length; i++)
            {
                var c = _pts[i] == 1 ? Tokens.Hex("#30d158") : _pts[i] == 0 ? Tokens.Hex("#ff453a") : Tokens.Hex("#ff9f0a");
                DrawStyleBox(K.Box(c, 2), new Rect2(i * (w + gap), 1, w, Size.Y - 2));
            }
        }
    }
}

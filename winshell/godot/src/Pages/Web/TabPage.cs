// Tab pages (web: pages/TabPage.tsx): groups of dashboard cards plus Observability & Status cards for monitoring.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Pages;

[Route("/t/*")]
public partial class TabPage : Live
{
    protected override string Title => CurrentTab()?.Txt("label") ?? "Tab";
    protected override string HeadIcon => CurrentTab()?.Txt("icon", "lucide:layout-grid") ?? "lucide:layout-grid";
    protected override double Every => 60;

    static readonly Dictionary<string, string> Redirects = new()
    {
        ["control-center"] = "/control",
        ["tickets"] = "/tickets",
        ["remote-desktops"] = "/erp",
    };

    JsonNode? CurrentTab()
    {
        var key = Id;
        return Api.Me?["layout"].Rows("tabs").FirstOrDefault(x => x.Txt("key") == key);
    }

    static bool HasConsole(string key)
    {
        var n = Api.Me?["consoles"]?[key];
        if (n == null) return false;
        if (n is JsonValue jv)
        {
            if (jv.TryGetValue<bool>(out var b)) return b;
            if (jv.TryGetValue<string>(out var s)) return s != "" && !string.Equals(s, "false", StringComparison.OrdinalIgnoreCase);
        }
        return true;
    }

    protected override Task Load()
    {
        var key = Id;
        if (Redirects.TryGetValue(key, out var target))
        {
            Callable.From(() => Go?.Invoke(target)).CallDeferred();
            return Task.CompletedTask;
        }
        var t = CurrentTab();
        if (t == null)
        {
            Callable.From(() => Go?.Invoke("/")).CallDeferred();
            return Task.CompletedTask;
        }

        var only = Q("g");
        bool isMon = key == "monitoring" && only == "";
        var tasks = new List<Task>();
        if (isMon && Api.Can("feature:estate")) tasks.Add(Get("estate", "/api/live/estate", true));
        if (isMon && Api.Can("feature:alerts")) tasks.Add(Get("alerts", "/api/live/alerts", true));

        var liveKeys = new List<string>();
        var cards = Api.Me?["cards"] as JsonObject;
        if (cards != null)
        {
            foreach (var g in t.Rows("groups"))
            {
                if (only != "" && g.Txt("name") != only) continue;
                foreach (var kn in g.List("cards"))
                {
                    var ck = kn?.ToString() ?? "";
                    if (ck != "" && cards[ck].IsOn("live") && !liveKeys.Contains(ck)) liveKeys.Add(ck);
                }
            }
        }
        if (liveKeys.Count > 0)
        {
            var sig = string.Join(",", liveKeys);
            tasks.Add(Get("cards", $"/api/live/cards?keys={Uri.EscapeDataString(sig)}", true));
        }

        return tasks.Count > 0 ? Task.WhenAll(tasks) : Task.CompletedTask;
    }

    sealed class ObsCard
    {
        public string Key = "", Name = "", Desc = "", Icon = "", To = "";
        public bool Ext, Show;
        public List<(string Label, string Value)>? Stats;
    }

    protected override void View(U u)
    {
        var key = Id;
        if (Redirects.ContainsKey(key)) return;
        var t = CurrentTab();
        if (t == null) { u.Panel("", "", p => p.Empty("This tab was not found.")); return; }

        var only = Q("g");
        var groups = t.Rows("groups").Where(g => only == "" || g.Txt("name") == only).ToList();
        bool isMon = key == "monitoring" && only == "";

        var estate = D["estate"];
        var alertCounts = D["alerts"]?["counts"];
        int crit = alertCounts?.Num("critical") ?? 0;
        int warn = alertCounts?.Num("warning") ?? 0;
        int info = alertCounts?.Num("info") ?? 0;
        var partMap = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
        foreach (var pt in estate.Rows("parts"))
        {
            var lbl = pt.Txt("label");
            if (lbl != "") partMap[lbl] = pt.Num("pct");
        }

        string Pct(string k) => partMap.TryGetValue(k, out var v) ? $"{v}%" : "…";
        bool hasEstate = estate != null;
        bool hasAlerts = alertCounts != null;

        var obsCards = !isMon ? new List<ObsCard>() : new List<ObsCard>
        {
            new()
            {
                Key = "alerts", Name = "Alerts Center", Desc = "Firing alerts, silencing & rules", Icon = "bell", To = "/alerts", Show = Api.Can("feature:alerts"),
                Stats = new() { ("CRITICAL", hasAlerts ? crit.ToString() : "…"), ("WARNING", hasAlerts ? warn.ToString() : "…"), ("INFO", hasAlerts ? info.ToString() : "…") },
            },
            new()
            {
                Key = "incidents", Name = "Incidents", Desc = "Incident log & resolution timeline", Icon = "alert", To = "/incidents", Show = Api.Can("feature:alerts"),
                Stats = new() { ("ACTIVE", hasAlerts ? (crit + warn).ToString() : "…"), ("CRITICAL", hasAlerts ? crit.ToString() : "…") },
            },
            new()
            {
                Key = "logs", Name = "Log Explorer", Desc = "Live service, systemd & AD log stream", Icon = "file-text", To = "/logs", Show = Api.Can("feature:logs"),
            },
            new()
            {
                Key = "reliability", Name = "Reliability & SLAs", Desc = "Service uptime, targets & backup age", Icon = "shield-check", To = "/reliability", Show = Api.Can("feature:estate"),
                Stats = new()
                {
                    ("ESTATE SLA", hasEstate && estate!["score"] != null ? $"{estate.Txt("score")}%" : "…"),
                    ("SERVICES UP", hasEstate && estate!["services_total"] != null ? $"{estate.Num("services_up")}/{estate.Num("services_total")}" : "…"),
                    ("BACKUP AGE", hasEstate && estate!["backup_age_h"] != null ? $"{Math.Round(estate.Dbl("backup_age_h"))}h" : "…"),
                },
            },
            new()
            {
                Key = "capacity", Name = "Capacity Planning", Desc = "CPU, RAM & storage growth forecasts", Icon = "cpu", To = "/capacity", Show = Api.Can("feature:estate"),
                Stats = new() { ("SERVICES", Pct("services")), ("TARGETS", Pct("targets")) },
            },
            new()
            {
                Key = "estate-report", Name = "Estate Report", Desc = "Full infrastructure health summary", Icon = "clipboard-check", To = "/report", Show = Api.Can("feature:estate"),
                Stats = new() { ("HEALTH", hasEstate && estate!["score"] != null ? $"{estate.Txt("score")}%" : "…"), ("BACKUPS", Pct("backups")) },
            },
            new()
            {
                Key = "infra", Name = "Infrastructure Map", Desc = "Proxmox nodes, VMs & topology", Icon = "server", To = "/infrastructure", Show = Api.Can("feature:infra"),
            },
            new()
            {
                Key = "status", Name = "Service Status", Desc = "Internal & external probe health", Icon = "activity", To = "/status", Show = Api.Can("feature:estate"),
                Stats = new()
                {
                    ("ONLINE", hasEstate && estate!["services_total"] != null ? $"{estate.Num("services_up")}/{estate.Num("services_total")}" : "…"),
                    ("TARGETS DOWN", hasEstate && estate!["targets_down"] != null ? estate.Num("targets_down").ToString() : "…"),
                },
            },
            new()
            {
                Key = "speed", Name = "Speed & Latency", Desc = "Office LAN & Internet WAN diagnostics", Icon = "zap", To = "/speed", Show = Api.Can("feature:speedtest"),
            },
            new()
            {
                Key = "jobs", Name = "Scheduled Jobs", Desc = "Backup & cron check-ins (Healthchecks)", Icon = "clock", To = "/consoles/jobs", Show = HasConsole("jobs"),
            },
            new()
            {
                Key = "grafana", Name = "Grafana Dashboards", Desc = "Full metrics charts & alerting", Icon = "chart", To = Env.App("stats") + "/d/overview", Ext = true, Show = true,
            },
            new()
            {
                Key = "kuma", Name = "Uptime Kuma", Desc = "Public status page & uptime history", Icon = "signal", To = Env.App("status") + "/", Ext = true, Show = true,
            },
        }.Where(c => c.Show).ToList();

        var allGroups = t.Rows("groups");
        int totalCards = allGroups.Sum(g => g.List("cards").Count) + obsCards.Count;
        u.Header(t.Txt("label"),
            $"{allGroups.Count + (obsCards.Count > 0 ? 1 : 0)} groups · {totalCards} cards · live numbers refresh every minute",
            t.Txt("icon", "lucide:layout-grid"));

        if (groups.Count == 0 && obsCards.Count == 0)
        {
            u.Panel("", "", p => p.Empty("Nothing here yet."));
            return;
        }

        if (obsCards.Count > 0)
        {
            u.Panel("Observability, Alerts & Status", "alerts · logs · SLAs · capacity · external probes", p =>
                p.Grid(260, obsCards.Select(c =>
                {
                    var card = c;
                    Action open = () =>
                    {
                        if (card.Ext) Native.Launch.External(card.To);
                        else Go?.Invoke(card.To);
                    };
                    return p.Card(b =>
                    {
                        var hd = K.H(10);
                        hd.AddChild(U.SoftTile(card.Icon, P.Accent, 36, 10, 18));
                        var tt = K.V(2);
                        tt.SizeFlagsHorizontal = SizeFlags.ExpandFill;
                        tt.AddChild(K.Text(card.Name, 14, P.Text, 650).Ellipsis());
                        tt.AddChild(U.Wrap(card.Desc, 12, P.Muted));
                        hd.AddChild(tt);
                        if (card.Ext) hd.AddChild(Icons.Rect("lucide:external-link", 14, P.Muted));
                        b.Add(hd);
                        if (card.Stats != null && card.Stats.Count > 0)
                        {
                            var sr = K.H(10);
                            foreach (var (lbl, val) in card.Stats)
                            {
                                var sc = K.V(1);
                                sc.SizeFlagsHorizontal = SizeFlags.ExpandFill;
                                sc.AddChild(K.Text(val, 16, P.Text, 700).Ellipsis());
                                sc.AddChild(K.Text(lbl, 10, P.Muted, 600).Ellipsis());
                                sr.AddChild(sc);
                            }
                            b.Add(K.Pad(0, 6, 0, 0, sr));
                        }
                    }, open);
                })));
        }

        var cardDefs = Api.Me?["cards"] as JsonObject;
        var liveVals = D["cards"] as JsonObject;

        foreach (var g in groups)
        {
            var gName = g.Txt("name");
            var cardKeys = g.List("cards").Select(x => x?.ToString() ?? "").Where(x => x != "" && cardDefs?[x] != null).ToList();
            u.Panel(gName, $"{cardKeys.Count}", p =>
                p.Grid(260, cardKeys.Select(ck =>
                {
                    var def = cardDefs![ck]!;
                    var name = def.Txt("name", ck);
                    var desc = def.Txt("description");
                    var href = def.Txt("href");
                    var icon = def.Txt("icon").Replace("mdi-", "");
                    bool isLive = def.IsOn("live");
                    bool ext = href.StartsWith("http://", StringComparison.OrdinalIgnoreCase) || href.StartsWith("https://", StringComparison.OrdinalIgnoreCase);

                    Action? open = href == "" ? null : () =>
                    {
                        if (ext) Native.Launch.External(href);
                        else Go?.Invoke(href);
                    };

                    return p.Card(b =>
                    {
                        var hd = K.H(10);
                        hd.AddChild(U.SoftTile(icon == "" ? "lucide:app-window" : icon, P.Info, 36, 10, 18));
                        var tt = K.V(2);
                        tt.SizeFlagsHorizontal = SizeFlags.ExpandFill;
                        tt.AddChild(K.Text(name, 14, P.Text, 650).Ellipsis());
                        if (desc != "") tt.AddChild(U.Wrap(desc, 12, P.Muted));
                        hd.AddChild(tt);
                        if (ext) hd.AddChild(Icons.Rect("lucide:external-link", 14, P.Muted));
                        b.Add(hd);

                        if (isLive)
                        {
                            var vals = liveVals?[ck] as JsonArray;
                            var sr = K.H(10);
                            if (vals == null || vals.Count == 0)
                            {
                                var sc = K.V(1);
                                sc.AddChild(K.Text("…", 16, P.Muted, 700));
                                sr.AddChild(sc);
                            }
                            else
                            {
                                foreach (var item in vals)
                                {
                                    if (item == null) continue;
                                    var sc = K.V(1);
                                    sc.SizeFlagsHorizontal = SizeFlags.ExpandFill;
                                    sc.AddChild(K.Text(item.Txt("value"), 16, P.Text, 700).Ellipsis());
                                    if (item.Txt("label") is { Length: > 0 } lbl)
                                        sc.AddChild(K.Text(lbl, 10, P.Muted, 600).Ellipsis());
                                    sr.AddChild(sc);
                                }
                            }
                            b.Add(K.Pad(0, 6, 0, 0, sr));
                        }
                    }, open);
                })));
        }
    }
}

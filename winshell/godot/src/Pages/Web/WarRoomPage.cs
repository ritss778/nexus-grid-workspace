// War Room (web: pages/WarRoom.tsx): 3D dot-matrix globe, grouped site list, live local times, open/closed status, and site detail panel.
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

[Route("/operations/war-room")]
public partial class WarRoomPage : Live
{
    protected override string Title => "War room";
    protected override string HeadIcon => "globe";
    protected override double Every => 0; // polled in-place below so GlobeView is not rebuilt on refresh

    const string MapPrefKey = "nexus-warroom-flat";
    static readonly string[] Days = { "Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat" };

    JsonNode? _data;
    bool _forbidden, _flatPref;
    string? _selKey;
    string _q = "", _loadErr = "";
    DateTime _now = DateTime.UtcNow;
    double _pollAcc, _clockAcc;
    bool _refreshing, _initialFocused;
    List<GlobeSite>? _cluster;

    GlobeView? _globe;
    VBoxContainer? _kpiSlot, _notesSlot, _listSlot, _stageSlot, _detailSlot;
    HBoxContainer? _headerActsSlot;
    PanelContainer? _clusterPop;

    protected override async Task Load()
    {
        if (_selKey == null)
        {
            var qs = Q("site");
            if (qs != "") _selKey = qs;
        }
        _flatPref = Local.Get(MapPrefKey, "0") == "1";

        var (res, err, st) = await Api.Call("GET", "/api/ops/war-room");
        if (st == 403 || err.Contains("access", StringComparison.OrdinalIgnoreCase) && st == 403)
        {
            _forbidden = true;
            _data = null;
            Err = "";
            return;
        }
        if (err != "")
        {
            _forbidden = false;
            _loadErr = err;
            if (_data == null) Err = err;
            return;
        }
        _forbidden = false;
        _loadErr = "";
        _data = res;
        D["d"] = res;
        _now = DateTime.UtcNow;
    }

    static DateTime LocalTimeIn(string tz, DateTime utcNow)
    {
        try { return TimeZoneInfo.ConvertTimeFromUtc(utcNow, TimeZoneInfo.FindSystemTimeZoneById(tz)); }
        catch { return utcNow; }
    }

    static bool OpenNow(JsonNode s, DateTime utcNow)
    {
        try
        {
            var now = LocalTimeIn(s.Txt("tz", "UTC"), utcNow);
            var wd = Days[(int)now.DayOfWeek];
            var dParts = (s.Txt("days") is { Length: > 0 } ds ? ds : "Mon-Fri").Split('-');
            int i = Array.IndexOf(Days, wd);
            int a = Array.IndexOf(Days, dParts[0]);
            int b = Array.IndexOf(Days, dParts.Length > 1 ? dParts[1] : dParts[0]);
            bool day = a <= b ? i >= a && i <= b : i >= a || i <= b;

            static int ParseMin(string hm)
            {
                var p = hm.Split(':');
                int h = p.Length > 0 && int.TryParse(p[0], out var hv) ? hv : 0;
                int m = p.Length > 1 && int.TryParse(p[1], out var mv) ? mv : 0;
                return h * 60 + m;
            }
            var hParts = (s.Txt("hours") is { Length: > 0 } hs ? hs : "08:00-17:00").Split('-');
            int h0 = ParseMin(hParts[0]);
            int h1 = ParseMin(hParts.Length > 1 ? hParts[1] : "17:00");
            int t = now.Hour * 60 + now.Minute;
            return day && t >= h0 && t < h1;
        }
        catch { return false; }
    }

    static string LocalClock(string tz, DateTime utcNow)
    {
        try { return LocalTimeIn(tz, utcNow).ToString("HH:mm"); }
        catch { return "—"; }
    }

    static string TimeAgoMs(JsonNode? stats, DateTime utcNow)
    {
        var raw = stats?["last_seen"];
        if (raw == null) return "—";
        double ms = stats.Dbl("last_seen", double.NaN);
        if (double.IsNaN(ms) || double.IsInfinity(ms) || ms <= 0) return "—";
        long nowMs = new DateTimeOffset(utcNow, TimeSpan.Zero).ToUnixTimeMilliseconds();
        long s = Math.Max(0, (long)Math.Round((nowMs - ms) / 1000.0));
        if (s < 60) return "just now";
        long m = (long)Math.Round(s / 60.0);
        if (m < 60) return $"{m} {(m == 1 ? "minute" : "minutes")} ago";
        long h = (long)Math.Round(m / 60.0);
        if (h < 24) return $"{h} {(h == 1 ? "hour" : "hours")} ago";
        long d = (long)Math.Round(h / 24.0);
        return $"{d} {(d == 1 ? "day" : "days")} ago";
    }

    static (string tone, string label) SiteStatus(JsonNode s, bool isOpen)
    {
        if (!s.IsOn("visible")) return ("dim", "Restricted");
        if (s["stats"] is not JsonObject st) return ("none", "No data");
        if (st.Num("requests") >= 5) return ("warn", isOpen ? "Open · Busy" : "Closed · Busy");
        return (isOpen ? "ok" : "dim", isOpen ? "Open" : "Closed");
    }

    List<JsonNode> Sites => _data.Rows("sites");

    List<GlobeSite> BuildGlobeSites() => Sites.Select(s =>
    {
        bool open = OpenNow(s, _now);
        var (tone, _) = SiteStatus(s, open);
        return new GlobeSite
        {
            Key = s.Txt("key"),
            Name = s.Txt("name"),
            Lat = s.Dbl("lat"),
            Lon = s.Dbl("lon"),
            Visible = s.IsOn("visible"),
            Open = open,
            Kind = s.Txt("kind"),
            Status = tone,
        };
    }).ToList();

    List<GlobeArc> BuildGlobeArcs() => _data.Rows("arcs").Select(a => new GlobeArc
    {
        From = a.Txt("from"),
        To = a.Txt("to"),
        Online = a.Num("online"),
        Total = a.Num("total"),
    }).ToList();

    protected override void View(U u)
    {
        if (_forbidden)
        {
            u.Header("War room", "", "globe");
            u.Panel("", "", p => p.Empty("This page is for IT and the owners.", "", "lucide:lock"));
            return;
        }
        if (_data == null && _loadErr != "")
        {
            u.Header("War room", "", "globe");
            u.Panel("", "", p => p.Empty("Could not load war room", _loadErr, "lucide:triangle-alert", U.Small("Retry", () => _ = Reload(), "lucide:refresh-cw")));
            return;
        }
        if (_data == null)
        {
            u.Header("War room", "", "globe");
            u.Panel("", "", p => p.Empty("Loading war room…"));
            return;
        }

        // Header with live toggle slot
        _headerActsSlot = K.H(8);
        var headInner = K.H(12);
        var titleCol = K.V(3);
        titleCol.SizeFlagsHorizontal = SizeFlags.ExpandFill;
        titleCol.AddChild(K.Text("War room", 22, P.Text, 700));
        titleCol.AddChild(U.Wrap("Live view of sites, people, devices, and attendance.", 13, P.Muted));
        var iconBox = K.Panel(K.Box(P.Bg2, 10, P.Line), new CenterContainer { MouseFilter = MouseFilterEnum.Ignore });
        iconBox.GetChild<CenterContainer>(0).AddChild(Icons.Rect("globe", 20, P.Text));
        iconBox.CustomMinimumSize = new Vector2(40, 40);
        iconBox.SizeFlagsVertical = SizeFlags.ShrinkCenter;
        headInner.AddChild(U.Icon("lucide:arrow-left", "Back", Back, 36));
        headInner.AddChild(iconBox);
        headInner.AddChild(titleCol);
        headInner.AddChild(_headerActsSlot);
        headInner.AddChild(U.Icon("lucide:x", "Close", Leave, 36));
        u.Add(K.Pad(0, 0, 0, 12, K.Panel(Parts.GlassBox(12, 16, 12), headInner)));

        _kpiSlot = K.V(0);
        u.Add(_kpiSlot);

        _notesSlot = K.V(6);
        u.Add(_notesSlot);

        // Main layout: left site list | center 3D globe or flat fallback | right details
        u.Cols(new[] { 1.05f, 2.25f, 1.15f }, left =>
        {
            var head = K.V(8);
            var listHead = K.H(8);
            listHead.AddChild(K.Text($"Sites ({Sites.Count})", 14, P.Text, 650));
            head.AddChild(listHead);
            left.Add(head);
            var wrSearch = left.Search("wr-q", "Find a site or country", _q, s => { _q = s; UpdateSiteList(); }, 180);
            wrSearch.SizeFlagsHorizontal = SizeFlags.ExpandFill;
            left.Add(wrSearch);
            _listSlot = K.V(6);
            left.Add(_listSlot);
        }, mid =>
        {
            _stageSlot = K.V(0);
            _stageSlot.CustomMinimumSize = new Vector2(0, 560);
            mid.Add(_stageSlot);
        }, right =>
        {
            _detailSlot = K.V(10);
            right.Add(_detailSlot);
        });

        UpdateHeaderActions();
        UpdateKpis();
        UpdateNotes();
        UpdateSiteList();
        RebuildStage();
        UpdateDetail();
    }

    public override void _Process(double delta)
    {
        base._Process(delta);
        if (!Loaded || _forbidden || !IsVisibleInTree() || ShellView.Covered) return;
        _clockAcc += delta;
        if (_clockAcc >= 30.0)
        {
            _clockAcc = 0;
            _now = DateTime.UtcNow;
            UpdateKpis();
            UpdateSiteList();
            UpdateDetail();
            PushGlobeData();
        }
        _pollAcc += delta;
        if (_pollAcc >= 60.0)
        {
            _pollAcc = 0;
            _ = SilentRefresh();
        }
    }

    public override void _UnhandledKeyInput(InputEvent e)
    {
        if (e is InputEventKey { Pressed: true, Keycode: Key.Escape } && !Overlay.I.Any)
        {
            if (_cluster != null)
            {
                _cluster = null;
                UpdateClusterPop();
                GetViewport().SetInputAsHandled();
            }
            else if (_selKey != null)
            {
                PickSite(null);
                GetViewport().SetInputAsHandled();
            }
        }
    }

    async Task SilentRefresh()
    {
        if (_refreshing) return;
        _refreshing = true;
        var (res, err, st) = await Api.Call("GET", "/api/ops/war-room");
        _refreshing = false;
        if (!IsInstanceValid(this)) return;
        if (st == 403)
        {
            _forbidden = true;
            _data = null;
            Redraw();
            return;
        }
        if (err != "" || res == null) return;
        _data = res;
        D["d"] = res;
        _now = DateTime.UtcNow;
        UpdateKpis();
        UpdateNotes();
        UpdateSiteList();
        UpdateDetail();
        PushGlobeData();
    }

    static void ClearBox(Node? n)
    {
        if (n == null || !IsInstanceValid(n)) return;
        foreach (var c in n.GetChildren()) { n.RemoveChild(c); c.QueueFree(); }
    }

    void PickSite(string? key)
    {
        _cluster = null;
        _selKey = key;
        _globe?.SetSelected(key);
        UpdateClusterPop();
        UpdateSiteList();
        UpdateDetail();
    }

    void SelectFromList(JsonNode site)
    {
        PickSite(site.Txt("key"));
        _globe?.FocusSite(site.Dbl("lat"), site.Dbl("lon"), 2.3);
    }

    void ToggleFlat()
    {
        _flatPref = !_flatPref;
        Local.Set(MapPrefKey, _flatPref ? "1" : "0");
        UpdateHeaderActions();
        RebuildStage();
    }

    void PushGlobeData()
    {
        if (_globe == null || !IsInstanceValid(_globe)) return;
        _globe.SetData(BuildGlobeSites(), BuildGlobeArcs());
        _globe.SetSelected(_selKey);
        if (!_initialFocused && _selKey != null)
        {
            var s = Sites.FirstOrDefault(x => x.Txt("key") == _selKey);
            if (s != null)
            {
                _initialFocused = true;
                _globe.FocusSite(s.Dbl("lat"), s.Dbl("lon"), 2.3);
            }
        }
    }

    void UpdateHeaderActions()
    {
        if (_headerActsSlot == null || !IsInstanceValid(_headerActsSlot)) return;
        ClearBox(_headerActsSlot);
        _headerActsSlot.AddChild(U.Small(_flatPref ? "3D globe" : "Flat map", ToggleFlat, _flatPref ? "globe" : "pin"));
        _headerActsSlot.AddChild(U.Small("Wallboard", () => Go?.Invoke("/wallboard"), "monitor"));
    }

    void UpdateKpis()
    {
        if (_kpiSlot == null || !IsInstanceValid(_kpiSlot)) return;
        ClearBox(_kpiSlot);
        var sites = Sites;
        int openCount = 0, peopleSum = 0, devOnline = 0, devTotal = 0, attIn = 0, attExpected = 0;
        bool peopleHas = false, devHas = false, attHas = false;

        foreach (var s in sites)
        {
            if (OpenNow(s, _now)) openCount++;
            if (!s.IsOn("visible") || s["stats"] is not JsonObject st) continue;
            peopleSum += st.Num("people");
            peopleHas = true;
            devOnline += st.Num("pcs_online") + st.Num("vpn_online");
            devTotal += st.Num("pcs") + st.Num("vpn");
            devHas = true;
            if (st["attendance"] is JsonObject att)
            {
                attIn += att.Num("in");
                attExpected += att.Num("expected");
                attHas = true;
            }
        }

        var u = new U(_kpiSlot, this);
        u.Kpis(
            ("Sites open now", openCount.ToString(), $"of {sites.Count}", ""),
            ("People", peopleHas ? peopleSum.ToString() : "No data", peopleHas ? "across visible sites" : "—", ""),
            ("Devices online", devHas ? devOnline.ToString() : "No data", devHas ? $"of {devTotal} known" : "—", ""),
            ("Attendance today", attHas ? $"{attIn} / {attExpected}" : "No data", attHas ? "checked in" : "—", ""));
    }

    void UpdateNotes()
    {
        if (_notesSlot == null || !IsInstanceValid(_notesSlot)) return;
        ClearBox(_notesSlot);
        var u = new U(_notesSlot, this);
        if (_data.IsOn("partial"))
            u.Note("Some sources did not answer.", "warn");
        var unlinkedNode = _data?["not_placed"]?["devices"];
        if (unlinkedNode != null)
        {
            int unlinked = _data?["not_placed"]?.Num("devices") ?? 0;
            if (unlinked > 0)
                u.Note($"{unlinked} devices are not linked to a person yet, so they are not counted here.", "info",
                    U.Small("Link devices", () => Go?.Invoke("/consoles/assets?link=1")));
        }
    }

    void UpdateSiteList()
    {
        if (_listSlot == null || !IsInstanceValid(_listSlot)) return;
        ClearBox(_listSlot);
        var query = _q.Trim().ToLowerInvariant();
        var filtered = query == ""
            ? Sites
            : Sites.Where(s => $"{s.Txt("name")} {s.Txt("country")} {s.Txt("company")}".ToLowerInvariant().Contains(query)).ToList();

        var grouped = filtered
            .GroupBy(s => s.Txt("country") is { Length: > 0 } c ? c : "Other")
            .OrderBy(g => g.Key, StringComparer.OrdinalIgnoreCase)
            .ToList();

        var u = new U(_listSlot, this);
        if (grouped.Count == 0)
        {
            u.Empty("No matching sites", "", "lucide:search");
            return;
        }

        u.Scroller(510, sc =>
        {
            foreach (var grp in grouped)
            {
                sc.NavHead(grp.Key);
                foreach (var s in grp)
                {
                    var site = s;
                    bool open = OpenNow(site, _now);
                    var (tone, label) = SiteStatus(site, open);
                    bool active = site.Txt("key") == _selKey;
                    var peopleStr = site.IsOn("visible") && site["stats"] is JsonObject st ? $"{st.Num("people")} people" : "—";
                    var sub = $"{label} · {peopleStr}";
                    var row = new Hit
                    {
                        Normal = active ? K.Box(Tokens.With(P.Accent, 0.18f), 10, Tokens.With(P.Accent, 0.45f)) : K.Box(P.CardSoft, 10, P.Line),
                        Hover = K.Box(active ? Tokens.With(P.Accent, 0.24f) : P.Card, 10, P.LineHi),
                        Click = () => SelectFromList(site),
                    };
                    var col = K.V(2);
                    var top = K.H(8);
                    top.AddChild(K.Text(site.Txt("name"), 13.5f, site.IsOn("visible") ? P.Text : P.Muted, active ? 700 : 600).Ellipsis());
                    top.AddChild(K.Text(LocalClock(site.Txt("tz", "UTC"), _now), 12, P.Muted, 500));
                    col.AddChild(top);
                    var bot = K.H(6);
                    bot.AddChild(U.Dot(tone == "dim" || tone == "none" ? "" : tone, 7));
                    bot.AddChild(K.Text(sub, 11.5f, P.SubText).Ellipsis());
                    col.AddChild(bot);
                    row.AddChild(K.Pad(11, 8, 11, 8, col));
                    sc.Add(row);
                }
            }
        });
    }

    void RebuildStage()
    {
        if (_stageSlot == null || !IsInstanceValid(_stageSlot)) return;
        ClearBox(_stageSlot);
        _globe = null;
        _clusterPop = null;

        if (_flatPref)
        {
            // Leaflet flat map tiles cannot be rendered natively
            var u = new U(_stageSlot, this);
            u.Panel("Flat map", "Map tiles are displayed in the browser", p =>
                p.Empty("Flat map view", "Open the War Room in the browser to use the Leaflet flat map tiles, or switch back to the 3D globe.", "lucide:map-pin",
                    U.Primary("Open in the browser", () => OpenWeb("/operations/war-room"), "lucide:external-link")));
            return;
        }

        var host = new Control
        {
            SizeFlagsHorizontal = SizeFlags.ExpandFill,
            SizeFlagsVertical = SizeFlags.ExpandFill,
            ClipContents = true,
            CustomMinimumSize = new Vector2(0, 560),
        };

        _globe = new GlobeView
        {
            SizeFlagsHorizontal = SizeFlags.ExpandFill,
            SizeFlagsVertical = SizeFlags.ExpandFill,
        };
        _globe.SetAnchorsAndOffsetsPreset(LayoutPreset.FullRect);
        _globe.Picked = key => PickSite(key);
        _globe.PickedCluster = list => { _cluster = list; UpdateClusterPop(); };
        host.AddChild(_globe);

        // Globe zoom & reset controls
        var ctlCol = K.V(6);
        ctlCol.AddChild(U.Icon("lucide:plus", "Zoom in", () => _globe?.ZoomBy(0.8), 32));
        ctlCol.AddChild(U.Icon("lucide:minus", "Zoom out", () => _globe?.ZoomBy(1.25), 32));
        ctlCol.AddChild(U.Icon("lucide:refresh-cw", "Reset view", () => _globe?.ResetView(), 32));
        var ctlWrap = K.V(0);
        ctlWrap.SetAnchorsAndOffsetsPreset(LayoutPreset.BottomRight);
        ctlWrap.GrowHorizontal = GrowDirection.Begin;
        ctlWrap.GrowVertical = GrowDirection.Begin;
        ctlWrap.OffsetRight = -12;
        ctlWrap.OffsetBottom = -12;
        ctlWrap.AddChild(ctlCol);
        host.AddChild(ctlWrap);

        // Cluster chooser popup
        _clusterPop = K.Panel(K.Box(Tokens.With(P.Card, 0.96f), 10, P.Line, 1, 10, 8), K.V(6));
        _clusterPop.SetAnchorsAndOffsetsPreset(LayoutPreset.TopLeft);
        _clusterPop.OffsetLeft = 12;
        _clusterPop.OffsetTop = 12;
        _clusterPop.CustomMinimumSize = new Vector2(210, 0);
        _clusterPop.Visible = false;
        host.AddChild(_clusterPop);

        var panel = K.Panel(Parts.GlassBox(12), host);
        panel.ClipContents = true;
        _stageSlot.AddChild(panel);

        PushGlobeData();
        UpdateClusterPop();
    }

    void UpdateClusterPop()
    {
        if (_clusterPop == null || !IsInstanceValid(_clusterPop)) return;
        if (_cluster == null || _cluster.Count == 0)
        {
            _clusterPop.Visible = false;
            return;
        }
        var box = _clusterPop.GetChild<VBoxContainer>(0);
        ClearBox(box);
        var hd = K.H(8);
        hd.AddChild(K.Text($"{_cluster.Count} sites here", 12.5f, P.Text, 700).Grow());
        hd.AddChild(U.Icon("lucide:x", "Close site chooser", () => { _cluster = null; UpdateClusterPop(); }, 24));
        box.AddChild(hd);
        foreach (var cs in _cluster)
        {
            var ckey = cs.Key;
            var btn = new Hit
            {
                Normal = K.Box(P.CardSoft, 8, P.Line),
                Hover = K.Box(P.Card, 8, P.Accent),
                Click = () =>
                {
                    var found = Sites.FirstOrDefault(x => x.Txt("key") == ckey);
                    if (found != null) SelectFromList(found);
                },
            };
            btn.AddChild(K.Pad(10, 6, 10, 6, K.Text(cs.Name, 12.5f, P.Text, 600).Ellipsis()));
            box.AddChild(btn);
        }
        _clusterPop.Visible = true;
    }

    void UpdateDetail()
    {
        if (_detailSlot == null || !IsInstanceValid(_detailSlot)) return;
        ClearBox(_detailSlot);
        var u = new U(_detailSlot, this);
        var site = _selKey != null ? Sites.FirstOrDefault(s => s.Txt("key") == _selKey) : null;
        if (site == null)
        {
            u.Panel("Site details", "", p =>
                p.Empty("Select a site", "Click a site in the list or on the globe to see its live status and numbers.", "lucide:map-pin"));
            return;
        }

        bool open = OpenNow(site, _now);
        var st = site["stats"] as JsonObject;
        var sub = Fmt.Join(site.Txt("company"), site.Txt("country"));

        u.Panel(site.Txt("name"), "", p =>
        {
            if (sub != "") p.Faint(sub);
            p.Row(
                U.Badge(open ? "Open" : "Closed", open ? "ok" : ""),
                U.M($"{LocalClock(site.Txt("tz", "UTC"), _now)} · {site.Txt("days")} {site.Txt("hours")}", 12.5f));

            if (!site.IsOn("visible"))
            {
                p.Text("You don't have access to this site's numbers.", 13);
            }
            else if (st == null)
            {
                p.Text("No data yet. Nobody is on record for this site in the directory.", 13);
            }
            else
            {
                p.Kv(
                    ("People", st.Num("people").ToString()),
                    ("Open requests", st.Num("requests").ToString()),
                    ("PCs online", $"{st.Num("pcs_online")} / {st.Num("pcs")}"),
                    ("VPN online", $"{st.Num("vpn_online")} / {st.Num("vpn")}"),
                    ("Last device seen", TimeAgoMs(st, _now)));
                if (st["attendance"] is JsonObject att)
                {
                    p.Add(p.Card(c =>
                    {
                        c.Faint("Attendance today");
                        c.Text($"{att.Num("in")} of {att.Num("expected")} in, {att.Num("late")} late, {att.Num("leave")} on leave", 13.5f, 650);
                    }));
                }
            }

            if (site.IsOn("approx"))
                p.Faint("Position is approximate.");

            p.Row(
                U.Small("Site page", () => Go?.Invoke("/sites")),
                U.Small("Requests", () => Go?.Invoke("/requests")),
                site.IsOn("cameras") ? U.Small("Cameras", () => Go?.Invoke("/cctv")) : null,
                st?["attendance"] is JsonObject ? U.Small("Attendance", () => Go?.Invoke("/attendance")) : null);
        }, U.Icon("lucide:x", "Close details", () => PickSite(null), 28));
    }
}

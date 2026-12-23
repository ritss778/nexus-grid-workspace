// Infrastructure map (web: pages/InfraMap.tsx, pages/infra-network.tsx, lib/infraState.ts).
using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Pages;

[Route("/infrastructure", Area = "feature:estate")]
public partial class InfraMapPage : Live
{
    protected override string Title => "Infrastructure map";
    protected override string HeadIcon => "lucide:network";
    protected override double Every => 15;

    const string FoldKey = "nexus-im-folded";
    static readonly string[] ClusterOrder = { "identity", "business", "endpoint", "platform", "tools" };
    static readonly Regex InternalLinkRx = new(@"^/(consoles|sites|reliability|alerts|status|devices|people|tickets|bookings|tasks|automations|push|manage|explorer|files)\b");

    sealed record ChangeItem(string Id, string NodeId, string Text, string To, long AtMs);

    string _view = "map"; // "map" | "groups"
    string _q = "";
    string _gf = "all";
    string _sf = "all"; // "all" | "up" | "down" | "off"
    string? _sel;
    string? _hov;
    bool _canTerminal;
    bool _refreshing;
    string _refreshErr = "";
    long _nowSec = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
    readonly Dictionary<string, bool> _folded = new();
    readonly List<ChangeItem> _changes = new();
    readonly Dictionary<string, long> _changedIds = new();
    Dictionary<string, string>? _prevStatus;
    double _secAcc, _netAcc, _rbAcc;
    bool _foldLoaded;

    // Network sub-section state (infra-network.tsx)
    string _lanQ = "", _vpnQ = "";
    int _lanLimit = 50, _vpnLimit = 50;
    string _netErr = "";
    bool _netLoaded;

    // Preserve pan/zoom across redraws
    Vector2 _pan = Vector2.Zero;
    float _zoom = 1f;
    bool _hasViewport;

    protected override async Task Load()
    {
        if (!_foldLoaded) { _foldLoaded = true; LoadFolded(); }
        await Task.WhenAll(
            LoadInfra(),
            LoadRunbooks(),
            LoadNetwork()
        );
    }

    async Task LoadInfra()
    {
        var (d, err, st) = await Api.Call("GET", "/api/infra");
        if (err == "")
        {
            _refreshErr = "";
            D["infra"] = d;
            _nowSec = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
            DetectChanges(d);
        }
        else
        {
            if (!Loaded && Err == "") { Err = err; ErrTitle = st == 403 ? "Not for your account" : ""; }
            else _refreshErr = err;
        }
    }

    async Task LoadRunbooks()
    {
        var (d, err, _) = await Api.Call("GET", "/api/runbooks");
        if (err == "") D["rb"] = d;
    }

    async Task LoadNetwork()
    {
        var (d, err, _) = await Api.Call("GET", "/api/daily/network");
        if (err == "")
        {
            D["net"] = d;
            _netErr = "";
            _netLoaded = true;
            _canTerminal = d.IsOn("terminal");
        }
        else
        {
            _netErr = err != "" ? err : "Could not load network status.";
        }
    }

    async Task ManualRefresh()
    {
        if (_refreshing) return;
        _refreshing = true;
        _refreshErr = "";
        Redraw();
        await LoadInfra();
        _refreshing = false;
        Redraw();
    }

    void DetectChanges(JsonNode? d)
    {
        var nodes = d.Rows("nodes");
        if (nodes.Count == 0 && _prevStatus == null) return;
        var next = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (var n in nodes) next[n.Txt("id")] = NormStatus(n.Txt("status"));
        var prev = _prevStatus;
        _prevStatus = next;
        if (prev == null) return;

        long nowMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        var detected = new List<ChangeItem>();
        foreach (var n in nodes)
        {
            string id = n.Txt("id");
            if (!prev.TryGetValue(id, out var oldS)) continue;
            string newS = next[id];
            if (oldS != newS)
            {
                detected.Add(new ChangeItem($"{id}-{nowMs}-{newS}", id, ChangePhrase(n.Txt("label"), newS), newS, nowMs));
                _changedIds[id] = nowMs;
            }
        }
        if (detected.Count > 0)
        {
            _changes.InsertRange(0, detected);
            if (_changes.Count > 5) _changes.RemoveRange(5, _changes.Count - 5);
        }
    }

    void LoadFolded()
    {
        try
        {
            var raw = Local.Get(FoldKey, "{}");
            if (JsonNode.Parse(raw) is JsonObject o)
                foreach (var kv in o)
                    _folded[kv.Key] = kv.Value is JsonValue v && v.TryGetValue<bool>(out var b) && b;
        }
        catch { }
    }

    void ToggleFold(string key)
    {
        _folded[key] = !_folded.GetValueOrDefault(key, false);
        try
        {
            var o = new JsonObject();
            foreach (var kv in _folded) o[kv.Key] = kv.Value;
            Local.Set(FoldKey, o.ToJsonString());
        }
        catch { }
        Redraw();
    }

    public override void _Input(InputEvent e)
    {
        if (e is InputEventKey { Pressed: true, Echo: false, Keycode: Key.Escape } && _sel != null && IsVisibleInTree())
        {
            _sel = null;
            Redraw();
            GetViewport().SetInputAsHandled();
        }
    }

    public override void _Process(double delta)
    {
        base._Process(delta);
        if (!Loaded || !IsVisibleInTree()) return;
        _secAcc += delta;
        if (_secAcc >= 1.0)
        {
            _secAcc -= 1.0;
            _nowSec = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
            long nowMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            var expired = _changedIds.Where(kv => nowMs - kv.Value > 2200).Select(kv => kv.Key).ToList();
            if (expired.Count > 0)
            {
                foreach (var k in expired) _changedIds.Remove(k);
                Redraw();
            }
        }
        _netAcc += delta;
        if (_netAcc >= 60.0) { _netAcc = 0; _ = RefreshNetQuiet(); }
        _rbAcc += delta;
        if (_rbAcc >= 300.0) { _rbAcc = 0; _ = LoadRunbooks(); }
    }

    async Task RefreshNetQuiet()
    {
        await LoadNetwork();
        if (IsInstanceValid(this)) Redraw();
    }

    // ---- infraState.ts helpers ----
    static string NormStatus(string? s) => s is "up" or "down" or "off" or "unknown" ? s : "unknown";
    static string StatusLabel(string? s) => NormStatus(s) switch
    {
        "up" => "Working",
        "down" => "Not responding",
        "off" => "Switched off",
        _ => "No data",
    };
    static string StatusTone(string? s) => NormStatus(s) switch
    {
        "up" => "ok",
        "down" => "crit",
        "off" => "",
        _ => "",
    };
    static string KindLabel(string? kind) => kind switch
    {
        "host" => "Proxmox host",
        "vm" => "Virtual machine",
        "ct" => "Container",
        "pool" => "Storage pool",
        "storage" => "Storage",
        "net" => "Network device",
        "ap" => "Wi-Fi access point",
        "printer" => "Printer",
        "phone" => "Phone system",
        "cctv" => "CCTV recorder",
        "internet" => "Internet check",
        "cloud" => "Cloudflare edge",
        "tunnel" => "Cloudflare tunnel",
        "access" => "Zero Trust Access",
        "site" => "Public site",
        "svc" => "Service",
        "other" => "Device",
        null or "" => "Device",
        _ => kind,
    };
    static string ChangePhrase(string label, string to) => to switch
    {
        "up" => $"{label} is working again",
        "down" => $"{label} stopped responding",
        "off" => $"{label} was switched off",
        _ => $"{label} has no data",
    };
    static double? OptDbl(JsonNode? n, string k)
    {
        if (n?[k] is JsonValue v)
        {
            if (v.TryGetValue<double>(out var d) && double.IsFinite(d)) return d;
            if (v.TryGetValue<long>(out var l)) return l;
            if (v.TryGetValue<int>(out var i)) return i;
            if (v.TryGetValue<string>(out var s) && double.TryParse(s, NumberStyles.Float, CultureInfo.InvariantCulture, out var sd) && double.IsFinite(sd)) return sd;
        }
        return null;
    }
    static string? FormatLastSeen(double? lastSeen, long nowSec)
    {
        if (lastSeen is not double ls || !double.IsFinite(ls) || ls <= 0) return null;
        long diff = Math.Max(0, nowSec - (long)Math.Floor(ls));
        if (diff < 86400)
        {
            if (diff < 60) return $"{diff} s ago";
            if (diff < 3600) return $"{diff / 60} min ago";
            return $"{diff / 3600} h ago";
        }
        try
        {
            var dt = DateTimeOffset.FromUnixTimeSeconds((long)Math.Floor(ls)).LocalDateTime;
            return dt.ToString("MMM d, yyyy HH:mm", CultureInfo.CurrentCulture);
        }
        catch { return null; }
    }
    static string LastAnsweredText(double? lastSeen, long nowSec)
    {
        var t = FormatLastSeen(lastSeen, nowSec);
        return t != null ? $"Last answered {t}" : "Last answered —";
    }
    static (string text, bool stale) FreshnessInfo(double? generated, long nowSec)
    {
        if (generated is not double gen || !double.IsFinite(gen) || gen <= 0)
            return ("Updated —", false);
        long age = Math.Max(0, nowSec - (long)Math.Floor(gen));
        if (age > 90)
        {
            long mins = Math.Max(1, (long)Math.Round(age / 60.0));
            return ($"Data is {mins} min old", true);
        }
        return ($"Live · updated {age} s ago", false);
    }
    static string ApClients(JsonNode node)
    {
        if (OptDbl(node["metrics"], "clients") is double c)
            return Math.Round(c).ToString(CultureInfo.InvariantCulture);
        if (node["meta"] is JsonObject meta)
        {
            foreach (var kv in meta)
            {
                var v = kv.Value?.ToString() ?? "";
                if (v == "") continue;
                if (Regex.IsMatch(kv.Key.Trim(), @"^(clients|connected|connected devices|devices|stations|users)$", RegexOptions.IgnoreCase))
                    return v;
            }
        }
        return "—";
    }
    static string Pct(double? v) => v is double d ? $"{Math.Round(d * 100):0}%" : "—";
    static string UpTime(double? s)
    {
        if (s is not double sec) return "—";
        if (sec > 172800) return $"{Math.Floor(sec / 86400):0} days";
        if (sec > 7200) return $"{Math.Floor(sec / 3600):0} h";
        return $"{Math.Floor(sec / 60):0} min";
    }
    static string GroupSummary(List<JsonNode> list)
    {
        int working = 0, down = 0, off = 0, unk = 0;
        foreach (var n in list)
        {
            var s = NormStatus(n.Txt("status"));
            if (s == "up") working++;
            else if (s == "down") down++;
            else if (s == "off") off++;
            else unk++;
        }
        var parts = new List<string>();
        if (working > 0) parts.Add($"{working} working");
        if (down > 0) parts.Add($"{down} not responding");
        if (off > 0) parts.Add($"{off} switched off");
        if (unk > 0) parts.Add($"{unk} no data");
        return parts.Count > 0 ? string.Join(", ", parts) : "0 devices";
    }
    static (string label, string tone) DomainInfo(string d) => d switch
    {
        "joined" => ("Domain joined", "ok"),
        "pending" => ("Join pending", "warn"),
        "dc" => ("Domain controller", "info"),
        "windows" => ("Windows server · not joined (by policy)", ""),
        _ => ("", ""),
    };
    static string SafeHref(string? u)
    {
        if (string.IsNullOrWhiteSpace(u)) return "";
        var s = u.Trim();
        if (s.StartsWith('/') && !s.StartsWith("//") && !s.StartsWith("/\\")) return s;
        if (Regex.IsMatch(s, @"^https?://", RegexOptions.IgnoreCase)) return s;
        return "";
    }

    bool HitsSearch(JsonNode n)
    {
        var q = _q.Trim().ToLowerInvariant();
        if (q == "") return true;
        var tags = string.Join(" ", n.List("tags").Select(x => x?.ToString() ?? ""));
        var hay = $"{n.Txt("label")} {n.Txt("desc")} {n.Txt("ip")} {tags}".ToLowerInvariant();
        return hay.Contains(q);
    }

    bool MatchesFilter(JsonNode n)
    {
        if (_gf != "all" && n.Txt("group") != _gf) return false;
        var s = NormStatus(n.Txt("status"));
        if (_sf == "up") return s == "up";
        if (_sf == "down") return s == "down";
        if (_sf == "off") return s == "off";
        return true;
    }

    List<JsonNode> SvcOf(string id, List<JsonNode> edges, Dictionary<string, JsonNode> byId)
    {
        var res = new List<JsonNode>();
        foreach (var e in edges)
            if (e.Txt("a") == id && e.Txt("kind") == "serves" && byId.TryGetValue(e.Txt("b"), out var t))
                res.Add(t);
        return res;
    }

    List<string> OneHopNames(string id, List<JsonNode> edges, Dictionary<string, JsonNode> byId)
    {
        var names = new List<string>();
        var seen = new HashSet<string>(StringComparer.Ordinal) { id };
        foreach (var e in edges)
        {
            string a = e.Txt("a"), b = e.Txt("b");
            string? other = a == id ? b : b == id ? a : null;
            if (other == null || !seen.Add(other)) continue;
            if (byId.TryGetValue(other, out var node)) names.Add(node.Txt("label"));
        }
        return names;
    }

    protected override void View(U u)
    {
        var d = D["infra"];
        var groups = d.Rows("groups");
        var allNodes = d.Rows("nodes");
        var edges = d.Rows("edges");
        var pools = d.Rows("pools");
        var gMap = groups.DistinctBy(g => g.Txt("key")).ToDictionary(g => g.Txt("key"), StringComparer.Ordinal);
        var byId = allNodes.DistinctBy(n => n.Txt("id")).ToDictionary(n => n.Txt("id"), StringComparer.Ordinal);

        var (freshText, freshStale) = FreshnessInfo(OptDbl(d, "generated"), _nowSec);
        u.Header("Infrastructure map",
            "Every system, how it connects and whether it is healthy — click anything for details.",
            "lucide:network",
            U.Badge(freshText, freshStale ? "warn" : ""),
            U.Btn("3D view", () => Go?.Invoke("/infra3d"), "lucide:box"),
            U.Btn(_refreshing ? "Refreshing…" : "Refresh", () => _ = ManualRefresh(), "lucide:refresh-cw", "", !_refreshing));

        if (freshStale) u.Note(freshText, "warn");
        var shownErr = _refreshErr != "" ? _refreshErr : "";
        if (shownErr != "")
            u.Note($"Refresh failed: {shownErr}. Showing last good data.", "crit", U.Small("Retry", () => _ = ManualRefresh()));

        var counts = d?["counts"] as JsonObject;
        int upCount = counts != null && counts["up"] != null ? counts.Num("up") : allNodes.Count(n => NormStatus(n.Txt("status")) == "up");
        var downNodes = allNodes.Where(n => NormStatus(n.Txt("status")) == "down").ToList();
        int downCount = counts != null && counts["down"] != null ? counts.Num("down") : downNodes.Count;
        int offCount = counts != null && counts["off"] != null ? counts.Num("off") : allNodes.Count(n => NormStatus(n.Txt("status")) == "off");

        // Status filter KPIs (infra.css .im-kpis)
        var kpiRow = new AutoGrid(140, 10, 99, true);
        kpiRow.AddChild(InfraKpi("All", allNodes.Count.ToString(), _sf == "all", "", () => { _sf = "all"; Redraw(); }));
        kpiRow.AddChild(InfraKpi("Working", upCount.ToString(), _sf == "up", "ok", () => { _sf = _sf == "up" ? "all" : "up"; Redraw(); }));
        kpiRow.AddChild(InfraKpi("Not responding", downCount.ToString(), _sf == "down", downCount > 0 ? "crit" : "", () => { _sf = _sf == "down" ? "all" : "down"; Redraw(); }));
        kpiRow.AddChild(InfraKpi("Switched off", offCount.ToString(), _sf == "off", "", () => { _sf = _sf == "off" ? "all" : "off"; Redraw(); }));
        u.Add(kpiRow);

        // Needs attention (infra.css .im-attn)
        if (downNodes.Count > 0)
        {
            var av = K.V(10);
            var ah = K.H(8);
            ah.AddChild(Icons.Rect("lucide:triangle-alert", 16, P.Crit).Center());
            ah.AddChild(K.Text($"Needs attention ({downNodes.Count})", 15, P.Text, 700));
            av.AddChild(ah);
            var ag = new AutoGrid(260, 8);
            foreach (var n in downNodes)
            {
                var id = n.Txt("id");
                var deps = OneHopNames(id, edges, byId);
                var shown = deps.Take(3).ToList();
                int extra = deps.Count - shown.Count;
                var depTxt = shown.Count > 0 ? $"Depends on / linked: {string.Join(", ", shown)}{(extra > 0 ? $" +{extra} more" : "")}" : "";
                var iv = K.V(3);
                var top = K.H(8);
                top.AddChild(K.Text(n.Txt("label"), 14, P.Text, 650).Ellipsis());
                var ipLbl = K.Text(n.Txt("ip", "—"), 12, P.Muted);
                ipLbl.LabelSettings.Font = Fonts.MonoFont;
                top.AddChild(ipLbl);
                top.AddChild(K.Spacer(0, 0, true));
                top.AddChild(K.Text(KindLabel(n.Txt("kind")), 11.5f, P.Crit, 600));
                iv.AddChild(top);
                iv.AddChild(K.Text(LastAnsweredText(OptDbl(n, "last_seen"), _nowSec), 12, P.Muted));
                if (depTxt != "") iv.AddChild(U.Wrap(depTxt, 12, P.Muted));
                var ih = new Hit { Normal = K.Box(P.Card, 12, P.Line, 1, 12, 10), Hover = K.Box(P.CardSoft, 12, P.Crit, 1, 12, 10), Click = () => { _sel = id; Redraw(); } };
                ih.AddChild(iv);
                ag.AddChild(ih);
            }
            av.AddChild(ag);
            u.Add(K.Panel(K.Box(Tokens.Mix(P.Card, P.Crit, 0.08f), 18, Tokens.With(P.Crit, 0.45f), 1, 16, 14), av));
        }

        // Just now status changes (infra.css .im-justnow)
        if (_changes.Count > 0)
        {
            var jv = K.V(6);
            var jh = K.H(8);
            jh.AddChild(K.Text("JUST NOW", 12, P.Muted, 700));
            jh.AddChild(K.Spacer(0, 0, true));
            jh.AddChild(U.Small("Clear", () => { _changes.Clear(); Redraw(); }));
            jv.AddChild(jh);
            foreach (var ch in _changes)
            {
                var nid = ch.NodeId;
                var to = ch.To;
                var r = K.H(8);
                r.AddChild(U.Dot(StatusTone(to), 9));
                r.AddChild(K.Text(ch.Text, 13, P.Text).Ellipsis());
                var hit = new Hit { Normal = K.Empty(6, 5, 6, 5), Hover = K.Box(Tokens.With(P.Text, 0.06f), 8, null, 0, 6, 5), Click = () => { _sel = nid; Redraw(); } };
                hit.AddChild(r);
                jv.AddChild(hit);
            }
            u.Add(K.Panel(K.Box(P.Card, 16, P.Line, 1, 14, 12), jv));
        }

        // View mode + full-width search + problems only + coloured-dot group chips
        var leftBar = K.H(10);
        leftBar.AddChild(U.Seg(_view, v => { _view = v; Redraw(); }, ("map", "Flow map"), ("groups", "By purpose")));
        var sBox = u.Search("im-q", "Search name, IP, tag…", _q, s => { _q = s; Redraw(); }, 220);
        sBox.SizeFlagsHorizontal = SizeFlags.ExpandFill;
        leftBar.AddChild(sBox);
        var probChk = K.H(6);
        probChk.AddChild(U.Switch(_sf == "down", on => { _sf = on ? "down" : "all"; Redraw(); }));
        probChk.AddChild(U.T("Problems only", 12.5f, 600));
        leftBar.AddChild(probChk.Center());
        u.Add(leftBar);

        var chipFlow = new HFlowContainer { MouseFilter = MouseFilterEnum.Ignore };
        chipFlow.AddThemeConstantOverride("h_separation", 6);
        chipFlow.AddThemeConstantOverride("v_separation", 6);
        chipFlow.AddChild(GroupChip("All groups", _gf == "all", null, () => { _gf = "all"; Redraw(); }));
        foreach (var g in groups)
        {
            var gk = g.Txt("key");
            var gc = g.Txt("color") != "" ? TryHex(g.Txt("color"), P.Muted) : P.Muted;
            chipFlow.AddChild(GroupChip(g.Txt("name"), _gf == gk, gc, () => { _gf = _gf == gk ? "all" : gk; Redraw(); }));
        }
        u.Add(chipFlow);

        if (_sf == "down")
        {
            var note = downCount == 0
                ? "Everything that should be on is working."
                : $"{downCount} device{(downCount == 1 ? " is" : "s are")} not responding.";
            if (offCount > 0) note += $" {offCount} device{(offCount == 1 ? " is" : "s are")} switched off.";
            u.Note(note, downCount > 0 ? "warn" : "ok",
                offCount > 0 ? U.Small("Show switched off", () => { _sf = "off"; Redraw(); }) : null);
        }

        // Main map + side detail panel
        u.Cols(new[] { 2.5f, 1f },
            left =>
            {
                if (_view == "map") RenderFlowMap(left, d, groups, allNodes, edges, gMap, byId);
                else RenderGroupsView(left, groups, allNodes, edges, gMap, byId);

                if (!allNodes.Any(n => MatchesFilter(n) && HitsSearch(n)))
                    left.EmptyBox(_sf == "down" && downCount == 0 ? "Everything that should be on is working." : "Nothing matches your filters.");
            },
            right => RenderSidePanel(right, d, gMap, byId, edges, pools));

        // Network sub-section (infra-network.tsx)
        RenderNetworkSection(u);
    }

    void RenderGroupsView(U u, List<JsonNode> groups, List<JsonNode> allNodes, List<JsonNode> edges,
        Dictionary<string, JsonNode> gMap, Dictionary<string, JsonNode> byId)
    {
        var grouped = groups
            .Select(g => (g, list: allNodes.Where(n => n.Txt("group") == g.Txt("key") && MatchesFilter(n)).ToList()))
            .Where(x => x.list.Count > 0)
            .OrderByDescending(x => x.list.Any(n => NormStatus(n.Txt("status")) == "down") ? 1 : 0)
            .ToList();

        foreach (var (g, list) in grouped)
        {
            var gKey = g.Txt("key");
            bool isFolded = _folded.GetValueOrDefault(gKey, false);
            u.Panel(g.Txt("name"), Fmt.Join(g.Txt("desc"), GroupSummary(list)), p =>
            {
                if (isFolded) return;
                p.Grid(220, list.Select(n => NodeCard(p, n, gMap, edges, byId)));
            }, U.Small(isFolded ? "Expand" : "Collapse", () => ToggleFold(gKey), isFolded ? "lucide:chevron-right" : "lucide:chevron-down"));
        }
    }

    Control NodeCard(U u, JsonNode n, Dictionary<string, JsonNode> gMap, List<JsonNode> edges, Dictionary<string, JsonNode> byId)
    {
        var id = n.Txt("id");
        var ns = NormStatus(n.Txt("status"));
        bool qHit = HitsSearch(n);
        bool dim = _q.Trim() != "" && !qHit;
        var sv = SvcOf(id, edges, byId);
        var card = u.Card(c =>
        {
            c.Bar(U.T(n.Txt("label"), 13.5f, 650), U.Badge(StatusLabel(ns), StatusTone(ns)));
            c.Faint(n.Txt("ip") != "" ? n.Txt("ip") : n.Txt("desc", "—"));
            if (ns is "down" or "off") c.Faint(LastAnsweredText(OptDbl(n, "last_seen"), _nowSec));
            if (n.Txt("kind") == "ap") c.Faint($"Connected devices: {ApClients(n)}");
            if (OptDbl(n["metrics"], "cpu") is double cpu) c.Progress("CPU", cpu * 100, Pct(cpu), cpu > 0.9 ? "crit" : cpu > 0.8 ? "warn" : "accent");
            if (OptDbl(n["metrics"], "mem") is double mem) c.Progress("RAM", mem * 100, Pct(mem), mem > 0.9 ? "crit" : mem > 0.8 ? "warn" : "accent");
            var chips = new List<Control?>();
            if (n.Txt("maint") != "") chips.Add(U.Badge("Maintenance", "warn"));
            if (n.Txt("vmid") != "") chips.Add(U.Badge($"{(n.Txt("kind") == "vm" ? "VM" : "CT")} {n.Txt("vmid")}"));
            var dom = n.Txt("domain");
            if (dom != "")
            {
                var (dl, dt) = DomainInfo(dom);
                if (dl != "") chips.Add(U.Badge(dom == "joined" ? "AD" : dom == "pending" ? "AD soon" : dom == "dc" ? "DC" : "Windows", dt));
            }
            if (sv.Count > 0) chips.Add(U.Badge($"{sv.Count} service{(sv.Count > 1 ? "s" : "")}"));
            if (chips.Count > 0) c.Row(chips.ToArray());
        }, () => { _sel = _sel == id ? null : id; Redraw(); }, _sel == id ? "accent" : ns == "down" ? "crit" : "");
        if (dim) card.Modulate = new Color(1, 1, 1, 0.35f);
        return card;
    }

    void RenderSidePanel(U u, JsonNode? d, Dictionary<string, JsonNode> gMap, Dictionary<string, JsonNode> byId,
        List<JsonNode> edges, List<JsonNode> pools)
    {
        if (_sel == null || !byId.TryGetValue(_sel, out var S))
        {
            u.Panel("Pick anything on the map", "", p =>
            {
                p.Faint("Its connections light up and the details appear here. Esc clears the selection.");
                p.Add(K.Text("STORAGE POOLS", 11.5f, P.Muted, 700));
                if (pools.Count == 0) p.Faint("No storage pools reported.");
                foreach (var pl in pools)
                {
                    var pct = OptDbl(pl, "pct");
                    if (pct is double pv)
                        p.Progress(pl.Txt("name"), pv, $"{Math.Round(pv):0}%", pv > 90 ? "crit" : pv > 80 ? "warn" : "accent");
                    else
                        p.Faint($"{pl.Txt("name")}: —");
                }
                p.Add(K.Text("LEGEND", 11.5f, P.Muted, 700));
                p.Row(U.Badge("Working", "ok"), U.Badge("Not responding", "crit"), U.Badge("Switched off"), U.Badge("No data"));
            });
            return;
        }

        var ns = NormStatus(S.Txt("status"));
        var grpName = gMap.TryGetValue(S.Txt("group"), out var g) ? g.Txt("name") : "";
        u.Panel(S.Txt("label"), Fmt.Join(KindLabel(S.Txt("kind")), grpName), p =>
        {
            if (S.Txt("maint") != "") p.Note($"In maintenance: {S.Txt("maint")}", "warn");
            p.Row(U.Badge(StatusLabel(ns), StatusTone(ns)));
            if (ns is "down" or "off") p.Faint(LastAnsweredText(OptDbl(S, "last_seen"), _nowSec));
            if (S.Txt("desc") != "") p.Text(S.Txt("desc"), 13);

            var kv = new List<(string, string)>();
            if (S.Txt("ip") != "") kv.Add(("Address", S.Txt("ip")));
            if (S.Txt("vmid") != "") kv.Add(("ID", $"{(S.Txt("kind") == "vm" ? "VM" : "Container")} {S.Txt("vmid")}"));
            if (S.Txt("kind") == "ap") kv.Add(("Connected devices", ApClients(S)));
            if (OptDbl(S["metrics"], "uptime") is double up) kv.Add(("Uptime", UpTime(up)));
            var dom = S.Txt("domain");
            if (dom != "")
            {
                var (dl, _) = DomainInfo(dom);
                if (dl != "") kv.Add(("Domain", Fmt.Join(dl, d?["domain"].Txt("name"))));
            }
            if (S["meta"] is JsonObject meta)
                foreach (var mk in meta)
                {
                    var mv = mk.Value?.ToString() ?? "";
                    if (mv != "" && mk.Key != "ID") kv.Add((mk.Key, mv));
                }
            if (kv.Count > 0) p.Kv(kv.ToArray());

            if (OptDbl(S["metrics"], "cpu") is double cpu) p.Progress("CPU", cpu * 100, Pct(cpu), cpu > 0.9 ? "crit" : cpu > 0.8 ? "warn" : "accent");
            if (OptDbl(S["metrics"], "mem") is double mem) p.Progress("Memory", mem * 100, Pct(mem), mem > 0.9 ? "crit" : mem > 0.8 ? "warn" : "accent");
            if (OptDbl(S["metrics"], "disk") is double disk) p.Progress(S.Txt("kind") == "pool" ? "Used" : "Disk", disk * 100, Pct(disk), disk > 0.9 ? "crit" : disk > 0.8 ? "warn" : "accent");

            var tags = S.List("tags").Select(x => x?.ToString() ?? "").Where(x => x != "").ToList();
            if (tags.Count > 0) p.Row(tags.Select(t => U.Badge("#" + t)).ToArray());

            var sv = SvcOf(S.Txt("id"), edges, byId);
            if (sv.Count > 0)
            {
                p.Add(K.Text("SERVICES IT RUNS", 11.5f, P.Muted, 700));
                p.Items(sv, (iu, x) =>
                {
                    var xid = x.Txt("id"); var xs = NormStatus(x.Txt("status"));
                    iu.Item(x.Txt("label"), StatusLabel(xs), U.Dot(StatusTone(xs), 8), () => { _sel = xid; Redraw(); });
                });
            }

            var rel = edges.Where(e => (e.Txt("a") == S.Txt("id") || e.Txt("b") == S.Txt("id")) && e.Txt("kind") != "serves")
                .Select(e =>
                {
                    bool isOut = e.Txt("a") == S.Txt("id");
                    var other = isOut ? e.Txt("b") : e.Txt("a");
                    return byId.TryGetValue(other, out var node) ? (node, kind: e.Txt("kind"), isOut) : default;
                })
                .Where(x => x.node != null)
                .Take(30)
                .ToList();
            if (rel.Count > 0)
            {
                p.Add(K.Text("CONNECTED TO", 11.5f, P.Muted, 700));
                p.Items(rel.Select(r => (JsonNode)new JsonObject
                {
                    ["id"] = r.node.Txt("id"),
                    ["label"] = r.node.Txt("label"),
                    ["status"] = r.node.Txt("status"),
                    ["rel"] = r.kind == "runs" ? (r.isOut ? "runs" : "runs on") : r.kind.StartsWith("auth") ? "AD login" : r.kind,
                }).ToList(), (iu, r) =>
                {
                    var rid = r.Txt("id"); var rs = NormStatus(r.Txt("status"));
                    iu.Item(r.Txt("label"), $"{StatusLabel(rs)} · {r.Txt("rel")}", U.Dot(StatusTone(rs), 8), () => { _sel = rid; Redraw(); });
                });
            }

            var runbooks = D["rb"].Rows("runbooks").Where(rb => rb.List("targets").Any(t => t?.ToString() == S.Txt("id"))).ToList();
            if (runbooks.Count > 0)
            {
                p.Add(K.Text("RUNBOOKS", 11.5f, P.Muted, 700));
                foreach (var rb in runbooks)
                {
                    var rbid = rb.Txt("id");
                    p.Add(U.Small(rb.Txt("title"), () => Go?.Invoke($"/runbooks?open={Uri.EscapeDataString(rbid)}"), "lucide:book-open"));
                }
            }

            var acts = new List<Control?>();
            if (_canTerminal && S.Txt("kind") is "ct" or "vm")
                acts.Add(U.Btn("Open terminal", () => Go?.Invoke("/consoles/terminal?v=targets"), "lucide:terminal"));
            var link = SafeHref(S.Txt("link"));
            if (link != "")
            {
                if (InternalLinkRx.IsMatch(link))
                    acts.Add(U.Primary("Open", () => Go?.Invoke(link)));
                else if (link.StartsWith('/'))
                    acts.Add(U.Primary("Open", () => OpenWeb(link)));
                else
                    acts.Add(U.Primary("Open", () => Native.Launch.External(link), "lucide:external-link"));
            }
            if (acts.Count > 0) p.Row(acts.ToArray());
        }, U.Icon("lucide:x", "Close", () => { _sel = null; Redraw(); }, 28));
    }

    static Control InfraKpi(string label, string value, bool selected, string tone, Action click)
    {
        var tc = U.Tone(tone);
        var bg = selected ? P.Accent : P.Card;
        var bd = selected ? P.Accent : P.Line;
        var valCol = selected ? P.OnAccent : tc ?? P.Text;
        var lblCol = selected ? P.OnAccent : P.Muted;
        var v = K.V(2);
        v.AddChild(K.Text(value, 26, valCol, 800));
        v.AddChild(K.Text(label, 12.5f, lblCol));
        var h = new Hit
        {
            Normal = K.Box(bg, 18, bd, 1, 16, 12),
            Hover = K.Box(selected ? bg : P.CardSoft, 18, P.Accent, 1, 16, 12),
            Click = click,
        };
        h.AddChild(v);
        return h;
    }

    static Control GroupChip(string label, bool on, Color? dotColor, Action click)
    {
        var bg = on ? P.Accent : P.Card;
        var bd = on ? P.Accent : P.Line;
        var fg = on ? P.OnAccent : P.Text;
        var r = K.H(6);
        if (dotColor.HasValue)
        {
            var d = new Panel { MouseFilter = MouseFilterEnum.Ignore, CustomMinimumSize = new Vector2(9, 9), SizeFlagsVertical = SizeFlags.ShrinkCenter };
            d.AddThemeStyleboxOverride("panel", K.Box(on ? P.OnAccent : dotColor.Value, 5));
            r.AddChild(d);
        }
        r.AddChild(K.Text(label, 12.5f, fg, on ? 650 : 500));
        var h = new Hit
        {
            Normal = K.Box(bg, 999, bd, 1, 13, 6),
            Hover = K.Box(on ? bg : P.CardSoft, 999, P.Accent, 1, 13, 6),
            Click = click,
        };
        h.AddChild(r);
        return h;
    }
}

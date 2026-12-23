// Infrastructure 3D (web: pages/Infra3D.tsx): exploded 4-tier native 3D estate stack with live 15 s polling.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Shell;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Pages;

[Route("/infra3d", Area = "feature:estate")]
public partial class Infra3DPage : Live
{
    protected override string Title => "Infrastructure 3D";
    protected override string HeadIcon => "lucide:network";
    protected override double Every => 0; // managed in-place below so the 3D viewport is never rebuilt on poll

    static readonly (string K, string Name, string Tip)[] Links =
    {
        ("traffic", "Traffic path", "Internet → firewall → switch → host (the accent line)"),
        ("lan", "LAN", "Devices plugged into the office network"),
        ("auth", "Sign-in (AD)", "Systems that sign in through the domain controller"),
        ("sites", "Public sites", "Which system each public web address reaches"),
    };

    static readonly Regex RxInternal = new("^/(consoles|sites|reliability|alerts|status|devices|people|tickets|bookings|tasks|automations|push|manage|explorer|files|infrastructure)\\b", RegexOptions.Compiled);
    static readonly Regex RxApMeta = new("^(clients|connected|connected devices|devices|stations|users)$", RegexOptions.IgnoreCase | RegexOptions.Compiled);

    JsonNode? _d;
    EstateMap? _map;
    string? _sel, _hov;
    readonly List<string> _modes = new();
    int _spread = 45;
    string _q = "", _refreshErr = "";
    bool _refreshing, _first = true, _expanded, _allOpen;
    long _nowSec = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
    double _pollAcc, _secAcc;

    // Live-updated UI slots (so EstateMap stays mounted across refreshes/interactions)
    VBoxContainer? _freshSlot, _errSlot, _chipsSlot, _sideSlot, _allListSlot, _stageBox;
    HBoxContainer? _headerActsSlot;
    PanelContainer? _statusPill, _hoverCard;
    Label? _spreadVal;

    Dictionary<string, JsonNode> _by = new();
    Dictionary<string, List<JsonNode>> _svcOf = new();
    Dictionary<string, string> _hostOf = new();
    Dictionary<string, string> _groupNames = new();

    protected override async Task Load()
    {
        LoadSavedModes();
        await Get("d", "/api/infra");
        _d = D["d"];
        IndexData();
    }

    void LoadSavedModes()
    {
        _modes.Clear();
        try
        {
            var raw = Local.Get("nexus-i3-links", "");
            if (raw != "" && JsonNode.Parse(raw) is JsonArray arr)
            {
                foreach (var x in arr)
                {
                    var k = x?.ToString() ?? "";
                    if (Links.Any(l => l.K == k) && !_modes.Contains(k)) _modes.Add(k);
                }
            }
            else
            {
                _modes.Add("traffic");
            }
        }
        catch
        {
            _modes.Clear();
            _modes.Add("traffic");
        }
    }

    void SaveModes()
    {
        var arr = new JsonArray(_modes.Select(m => (JsonNode)m).ToArray());
        Local.Set("nexus-i3-links", arr.ToJsonString());
    }

    void IndexData()
    {
        _by.Clear();
        _svcOf.Clear();
        _hostOf.Clear();
        _groupNames.Clear();
        if (_d == null) return;
        foreach (var g in _d.Rows("groups"))
            _groupNames[g.Txt("key")] = g.Txt("name", g.Txt("key"));
        foreach (var n in _d.Rows("nodes"))
        {
            var id = n.Txt("id");
            if (id != "") _by[id] = n;
        }
        foreach (var e in _d.Rows("edges"))
        {
            if (e.Txt("kind") != "serves") continue;
            var a = e.Txt("a"); var b = e.Txt("b");
            if (!_by.TryGetValue(b, out var s)) continue;
            if (!_svcOf.TryGetValue(a, out var list)) _svcOf[a] = list = new List<JsonNode>();
            list.Add(s);
            _hostOf[b] = a;
        }
    }

    protected override void View(U u)
    {
        _d = D["d"];
        IndexData();

        // Header
        _freshSlot = K.V(0);
        var freshRow = K.H(10);
        freshRow.AddChild(K.Text("Infrastructure 3D", 22, P.Text, 700));
        freshRow.AddChild(_freshSlot);
        _headerActsSlot = K.H(8);
        var headInner = K.H(12);
        var titleCol = K.V(3);
        titleCol.SizeFlagsHorizontal = SizeFlags.ExpandFill;
        titleCol.AddChild(freshRow);
        titleCol.AddChild(U.Wrap("The whole estate as one exploded stack — internet at the top, every server at the bottom. Drag to turn it, click anything for details.", 13, P.Muted));
        var iconBox = K.Panel(K.Box(P.Bg2, 10, P.Line), new CenterContainer { MouseFilter = MouseFilterEnum.Ignore });
        iconBox.GetChild<CenterContainer>(0).AddChild(Icons.Rect("lucide:network", 20, P.Text));
        iconBox.CustomMinimumSize = new Vector2(40, 40);
        iconBox.SizeFlagsVertical = SizeFlags.ShrinkCenter;
        headInner.AddChild(U.Icon("lucide:arrow-left", "Back", Back, 36));
        headInner.AddChild(iconBox);
        headInner.AddChild(titleCol);
        headInner.AddChild(_headerActsSlot);
        headInner.AddChild(U.Icon("lucide:x", "Close", Leave, 36));
        u.Add(K.Pad(0, 0, 0, 12, K.Panel(Parts.GlassBox(12, 16, 12), headInner)));

        // Error banner slot
        _errSlot = K.V(0);
        u.Add(_errSlot);

        // Toolbar: link chips, find input, camera views
        _chipsSlot = K.V(0);
        var findBox = K.H(6);
        var (_, edit) = Parts.SearchBox("Find a system, IP or VM ID", s => _q = s, "");
        edit.Text = _q;
        edit.CustomMinimumSize = new Vector2(210, 34);
        edit.TextSubmitted += s => { _q = s; FindNode(_q); };
        findBox.AddChild(edit);
        findBox.AddChild(U.Small("Find", () => FindNode(_q)));

        var viewSeg = U.Seg("iso", v => _map?.SetView(v), ("iso", "3D"), ("top", "Top"), ("front", "Front"));
        var bar = K.H(10);
        _chipsSlot.SizeFlagsHorizontal = SizeFlags.ExpandFill;
        bar.AddChild(_chipsSlot);
        bar.AddChild(findBox);
        bar.AddChild(viewSeg);
        u.Add(K.Panel(Parts.GlassBox(12, 12, 8), bar));

        // Main two-column layout: 3D stage + legend | details sidebar
        u.Cols(new[] { 2.35f, 1f }, left =>
        {
            _stageBox = K.V(0);
            _stageBox.CustomMinimumSize = new Vector2(0, _expanded ? 700 : 540);
            var stageOverlayHost = new Control { SizeFlagsHorizontal = SizeFlags.ExpandFill, SizeFlagsVertical = SizeFlags.ExpandFill, ClipContents = true };
            stageOverlayHost.CustomMinimumSize = new Vector2(0, _expanded ? 700 : 540);

            _map = new EstateMap(false) { SizeFlagsHorizontal = SizeFlags.ExpandFill, SizeFlagsVertical = SizeFlags.ExpandFill };
            _map.SetAnchorsAndOffsetsPreset(LayoutPreset.FullRect);
            _map.Picked = id => PickToggle(id);
            _map.Hovered = id => { _hov = id; UpdateHoverCard(); };
            stageOverlayHost.AddChild(_map);

            // Top-right status pill
            _statusPill = K.Panel(K.Box(Tokens.With(P.Card, 0.9f), 999, P.Line, 1, 12, 6), new HBoxContainer());
            _statusPill.SetAnchorsAndOffsetsPreset(LayoutPreset.TopRight);
            _statusPill.GrowHorizontal = GrowDirection.Begin;
            _statusPill.OffsetTop = 12;
            _statusPill.OffsetRight = -12;
            _statusPill.MouseFilter = MouseFilterEnum.Ignore;
            stageOverlayHost.AddChild(_statusPill);

            // Top-left hover tooltip card
            _hoverCard = K.Panel(K.Box(Tokens.With(P.Card, 0.94f), 10, P.Line, 1, 12, 8), K.V(2));
            _hoverCard.SetAnchorsAndOffsetsPreset(LayoutPreset.TopLeft);
            _hoverCard.OffsetLeft = 12;
            _hoverCard.OffsetTop = 12;
            _hoverCard.Visible = false;
            _hoverCard.MouseFilter = MouseFilterEnum.Ignore;
            stageOverlayHost.AddChild(_hoverCard);

            // Bottom-left camera buttons + spread slider
            var ctlCol = K.V(6);
            ctlCol.AddChild(U.Icon("lucide:plus", "Zoom in", () => _map?.ZoomBy(1.25f), 32));
            ctlCol.AddChild(U.Icon("lucide:minus", "Zoom out", () => _map?.ZoomBy(0.8f), 32));
            ctlCol.AddChild(U.Icon("lucide:refresh-cw", "Reset view", () => { _map?.SetView("iso"); _sel = null; _map?.Select(null); UpdateSide(); UpdateHoverCard(); }, 32));
            ctlCol.AddChild(U.Icon(_expanded ? "lucide:minimize-2" : "lucide:maximize-2", "Full screen", () =>
            {
                _expanded = !_expanded;
                float hh = _expanded ? 700 : 540;
                stageOverlayHost.CustomMinimumSize = new Vector2(0, hh);
                if (_stageBox != null) _stageBox.CustomMinimumSize = new Vector2(0, hh);
            }, 32));

            var ctlWrap = K.V(0);
            ctlWrap.SetAnchorsAndOffsetsPreset(LayoutPreset.BottomLeft);
            ctlWrap.GrowVertical = GrowDirection.Begin;
            ctlWrap.OffsetLeft = 12;
            ctlWrap.OffsetBottom = -52;
            ctlWrap.AddChild(ctlCol);
            stageOverlayHost.AddChild(ctlWrap);

            var spreadRow = K.H(8);
            spreadRow.AddChild(K.Text("Spread", 11.5f, P.Muted, 600));
            var slider = new HSlider { MinValue = 0, MaxValue = 100, Step = 1, Value = _spread, CustomMinimumSize = new Vector2(140, 20), SizeFlagsVertical = SizeFlags.ShrinkCenter };
            _spreadVal = K.Text($"{_spread}%", 11.5f, P.Text2, 600);
            slider.ValueChanged += v => { _spread = (int)Math.Round(v); if (_spreadVal != null) _spreadVal.Text = $"{_spread}%"; _map?.SetSpread(_spread / 100f); };
            spreadRow.AddChild(slider);
            spreadRow.AddChild(_spreadVal);
            var spreadCard = K.Panel(K.Box(Tokens.With(P.Card, 0.9f), 8, P.Line, 1, 10, 6), spreadRow);
            spreadCard.SetAnchorsAndOffsetsPreset(LayoutPreset.BottomLeft);
            spreadCard.GrowVertical = GrowDirection.Begin;
            spreadCard.OffsetLeft = 12;
            spreadCard.OffsetBottom = -12;
            stageOverlayHost.AddChild(spreadCard);

            var stagePanel = K.Panel(Parts.GlassBox(12), stageOverlayHost);
            stagePanel.ClipContents = true;
            _stageBox.AddChild(stagePanel);
            left.Add(_stageBox);

            // Legend
            left.Row(
                LegendDot("Working", P.Ok),
                LegendDot("Not responding", P.Crit),
                LegendDot("Switched off", P.Muted),
                LegendDot("No data", Tokens.Mix(P.Muted, P.Card, 0.35f)),
                LegendDot("Public site without sign-in", P.Warn),
                LegendLine("Traffic path", P.Accent),
                LegendLine("Other links", P.Muted),
                LegendDot("Group colour", P.Info));
            left.Faint("Small lights on a server are its monitored services. Disk stacks fill as the pool fills.");
        }, right =>
        {
            _sideSlot = K.V(12);
            right.Add(_sideSlot);

            _allListSlot = K.V(8);
            right.Add(_allListSlot);
        });

        // Push initial data into the 3D engine
        if (_map != null && _d != null)
        {
            _map.SetData(_d);
            if (_first)
            {
                _first = false;
                _map.SetModes(_modes);
                _map.SetSpread(_spread / 100f);
                _map.Reveal();
            }
        }

        UpdateHeaderActions();
        UpdateFreshness();
        UpdateErrorBanner();
        UpdateChips();
        UpdateStatusPill();
        UpdateHoverCard();
        UpdateSide();
        UpdateAllList();
    }

    public override void _Process(double delta)
    {
        base._Process(delta);
        if (!Loaded || !IsVisibleInTree() || ShellView.Covered) return;
        _secAcc += delta;
        if (_secAcc >= 1.0)
        {
            _secAcc = 0;
            _nowSec = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
            UpdateFreshness();
        }
        _pollAcc += delta;
        if (_pollAcc >= 15.0)
        {
            _pollAcc = 0;
            _ = ManualRefresh(silent: true);
        }
    }

    public override void _UnhandledKeyInput(InputEvent e)
    {
        if (e is InputEventKey { Pressed: true, Keycode: Key.Escape } && _sel != null && !Overlay.I.Any)
        {
            _sel = null;
            _map?.Select(null);
            UpdateSide();
            UpdateHoverCard();
            GetViewport().SetInputAsHandled();
        }
    }

    async Task ManualRefresh(bool silent = false)
    {
        if (_refreshing) return;
        _refreshing = true;
        if (!silent) { _refreshErr = ""; UpdateHeaderActions(); UpdateErrorBanner(); }
        var (fresh, err, _) = await Api.Call("GET", "/api/infra");
        _refreshing = false;
        if (!IsInstanceValid(this)) return;
        if (err != "")
        {
            _refreshErr = err;
        }
        else if (fresh != null)
        {
            _refreshErr = "";
            _d = fresh;
            D["d"] = fresh;
            _nowSec = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
            IndexData();
            _map?.SetData(_d);
            UpdateStatusPill();
            UpdateSide();
            UpdateAllList();
        }
        UpdateHeaderActions();
        UpdateFreshness();
        UpdateErrorBanner();
    }

    void PickToggle(string id)
    {
        _sel = _sel == id ? null : id;
        _map?.Select(_sel);
        UpdateSide();
        UpdateHoverCard();
    }

    void PickAndFocus(string id)
    {
        _sel = id;
        _map?.Select(id);
        var focusId = _hostOf.TryGetValue(id, out var h) ? h : id;
        _map?.FocusNode(focusId);
        UpdateSide();
        UpdateHoverCard();
    }

    void FindNode(string text)
    {
        var t = text.Trim();
        if (t == "" || _d == null) return;
        var nodes = _d.Rows("nodes");
        var hit = nodes.FirstOrDefault(n => string.Equals(n.Txt("label"), t, StringComparison.OrdinalIgnoreCase))
            ?? nodes.FirstOrDefault(n =>
                n.Txt("label").Contains(t, StringComparison.OrdinalIgnoreCase)
                || n.Txt("ip").Contains(t, StringComparison.OrdinalIgnoreCase)
                || n.Txt("vmid") == t);
        if (hit != null) PickAndFocus(hit.Txt("id"));
    }

    void ToggleMode(string k)
    {
        if (!_modes.Remove(k)) _modes.Add(k);
        SaveModes();
        _map?.SetModes(_modes);
        UpdateChips();
    }

    // ── Partial UI updaters ──────────────────────────────────────────────────────────────────

    static void ClearBox(Node? n)
    {
        if (n == null || !IsInstanceValid(n)) return;
        foreach (var c in n.GetChildren()) { n.RemoveChild(c); c.QueueFree(); }
    }

    void UpdateHeaderActions()
    {
        if (_headerActsSlot == null || !IsInstanceValid(_headerActsSlot)) return;
        ClearBox(_headerActsSlot);
        _headerActsSlot.AddChild(U.Btn("Flat map", () => Go?.Invoke("/infrastructure")));
        _headerActsSlot.AddChild(U.Btn("Tour", () => Go?.Invoke("/infra3d?tour=infra3d")));
        _headerActsSlot.AddChild(U.Btn(_refreshing ? "Refreshing…" : "Refresh", () => _ = ManualRefresh(), "lucide:refresh-cw", "", !_refreshing));
    }

    void UpdateFreshness()
    {
        if (_freshSlot == null || !IsInstanceValid(_freshSlot)) return;
        ClearBox(_freshSlot);
        double gen = _d?["generated"] != null ? _d.Dbl("generated") : 0;
        var (text, stale) = FreshnessInfo(gen, _nowSec);
        _freshSlot.AddChild(U.Badge(text, stale ? "warn" : "ok"));
    }

    void UpdateErrorBanner()
    {
        if (_errSlot == null || !IsInstanceValid(_errSlot)) return;
        ClearBox(_errSlot);
        var shown = _refreshErr != "" ? _refreshErr : Err;
        if (shown == "") return;
        var u = new U(_errSlot, this);
        u.Note($"Refresh failed: {shown}. Showing last good data.", "crit", U.Small("Retry", () => _ = ManualRefresh()));
    }

    void UpdateChips()
    {
        if (_chipsSlot == null || !IsInstanceValid(_chipsSlot)) return;
        ClearBox(_chipsSlot);
        var f = new HFlowContainer { MouseFilter = MouseFilterEnum.Ignore };
        f.AddThemeConstantOverride("h_separation", 6);
        f.AddThemeConstantOverride("v_separation", 6);
        foreach (var (k, name, tip) in Links)
        {
            var kk = k;
            bool on = _modes.Contains(k);
            var h = new Hit
            {
                Normal = K.Box(on ? Tokens.With(P.Accent, 0.14f) : P.Bg2, 6, on ? Tokens.Mix(P.Line, P.Accent, 0.45f) : P.Line),
                Hover = K.Box(on ? Tokens.With(P.Accent, 0.19f) : P.CardSoft, 6, P.LineHi),
                Tip = tip,
                Click = () => ToggleMode(kk),
            };
            var row = K.H(6);
            var dotCol = k == "traffic" ? P.Accent : P.Muted;
            row.AddChild(K.Panel(K.Box(on ? dotCol : Tokens.With(dotCol, 0.35f), 4)).Fixed(8, 8).Center());
            row.AddChild(K.Text(name, 12.5f, on ? P.Text : P.Text2, 600));
            h.AddChild(K.Pad(10, 0, 10, 0, row));
            h.CustomMinimumSize = new Vector2(0, 28);
            f.AddChild(h);
        }
        _chipsSlot.AddChild(f);
    }

    void UpdateStatusPill()
    {
        if (_statusPill == null || !IsInstanceValid(_statusPill)) return;
        var host = _statusPill.GetChild<HBoxContainer>(0);
        ClearBox(host);
        host.AddThemeConstantOverride("separation", 7);
        int down = _d.Rows("nodes").Count(n => NormStatus(n.Txt("status")) == "down");
        host.AddChild(U.Dot(down > 0 ? "crit" : "ok", 8));
        host.AddChild(K.Text(down > 0 ? $"{down} not responding" : "Everything that should be on is working", 12, down > 0 ? P.Crit : P.Text, 600));
    }

    void UpdateHoverCard()
    {
        if (_hoverCard == null || !IsInstanceValid(_hoverCard)) return;
        if (_hov == null || _hov == _sel || !_by.TryGetValue(_hov, out var h))
        {
            _hoverCard.Visible = false;
            return;
        }
        var box = _hoverCard.GetChild<VBoxContainer>(0);
        ClearBox(box);
        var groupName = _groupNames.TryGetValue(h.Txt("group"), out var gn) ? gn : "";
        var st = NormStatus(h.Txt("status"));
        box.AddChild(K.Text(h.Txt("label"), 13, P.Text, 700));
        box.AddChild(K.Text(Fmt.Join(KindLabel(h.Txt("kind")), groupName, h.Txt("ip")), 11.5f, P.Muted));
        box.AddChild(K.Text(StatusLabel(st), 11.5f, StatusColor(st), 600));
        if (st is "down" or "off")
            box.AddChild(K.Text(LastAnsweredText(h["last_seen"] != null ? h.Dbl("last_seen") : 0, _nowSec), 11, P.Muted));
        _hoverCard.Visible = true;
    }

    void UpdateSide()
    {
        if (_sideSlot == null || !IsInstanceValid(_sideSlot)) return;
        ClearBox(_sideSlot);
        var u = new U(_sideSlot, this);
        var nodes = _d.Rows("nodes");
        var drawn = nodes.Where(n => EstateMap.TierOf(n) != null).ToList();
        var svcCount = nodes.Count(n => n.Txt("kind") == "svc");
        var down = nodes.Where(n => NormStatus(n.Txt("status")) == "down").ToList();
        int offCount = _d?["counts"]?["off"] != null ? _d["counts"].Num("off") : nodes.Count(n => NormStatus(n.Txt("status")) == "off");

        u.Kpis(
            ("Systems", drawn.Count.ToString(), "", ""),
            ("Services", svcCount.ToString(), "", "ok"),
            ("Not responding", down.Count.ToString(), "", down.Count > 0 ? "crit" : ""),
            ("Switched off", offCount.ToString(), "", ""));

        if (_sel != null && _by.TryGetValue(_sel, out var s))
        {
            var st = NormStatus(s.Txt("status"));
            var gn = _groupNames.TryGetValue(s.Txt("group"), out var g) ? g : "";
            var vmid = s.Txt("vmid");
            var sub = Fmt.Join(KindLabel(s.Txt("kind")), gn, vmid != "" ? $"{(s.Txt("kind") == "vm" ? "VM" : "CT")} {vmid}" : "");

            u.Panel(s.Txt("label"), "", p =>
            {
                if (sub != "") p.Faint(sub);
                var maint = s.Txt("maint");
                p.Row(U.Badge(StatusLabel(st) + (maint != "" ? $" · maintenance: {maint}" : ""), StatusTone(st)));
                if (st is "down" or "off")
                    p.Faint(LastAnsweredText(s["last_seen"] != null ? s.Dbl("last_seen") : 0, _nowSec));
                if (s.Txt("kind") == "ap")
                    p.Text($"Connected devices: {ApClients(s)}", 13, 600);
                if (s.Txt("kind") == "svc" && _hostOf.TryGetValue(s.Txt("id"), out var hostId) && _by.TryGetValue(hostId, out var hostNode))
                    p.Row(K.Text("Runs on", 13, P.Text2), U.Small(hostNode.Txt("label"), () => PickAndFocus(hostId)));
                if (s.Txt("desc") is { Length: > 0 } desc) p.Text(desc, 13);
                if (s.Txt("ip") is { Length: > 0 } ip) p.Mono(ip);

                if (s["metrics"] is JsonObject metrics)
                {
                    foreach (var (k, lbl) in new[] { ("cpu", "CPU"), ("mem", "Memory"), ("disk", "Disk") })
                    {
                        if (metrics[k] == null) continue;
                        double val = metrics.Dbl(k);
                        p.Progress(lbl, Math.Min(100, val * 100), $"{Math.Round(val * 100)}%", val > 0.9 ? "crit" : val > 0.8 ? "warn" : "accent");
                    }
                }

                if (_svcOf.TryGetValue(s.Txt("id"), out var svcs) && svcs.Count > 0)
                {
                    p.H("Services");
                    foreach (var sv in svcs)
                    {
                        var svSt = NormStatus(sv.Txt("status"));
                        var r = K.H(8);
                        r.AddChild(U.Dot(StatusTone(svSt), 7));
                        r.AddChild(U.Wrap($"{sv.Txt("label")} — {StatusLabel(svSt)}", 12.5f, P.Text2));
                        p.Add(r);
                    }
                }

                if (s["meta"] is JsonObject meta && meta.Count > 0)
                {
                    var kvs = meta.Where(kv => kv.Value != null && kv.Value.ToString() != "").Select(kv => (kv.Key, kv.Value!.ToString())).ToArray();
                    if (kvs.Length > 0) p.Kv(kvs);
                }

                var link = SafeHref(s.Txt("link"));
                Control? openBtn = link == "" ? null : U.Primary("Open", () =>
                {
                    if (RxInternal.IsMatch(link) || link == "/") Go?.Invoke(link);
                    else Native.Launch.External(link);
                });
                p.Row(openBtn, U.Btn("Flat map", () => Go?.Invoke("/infrastructure")));
            }, U.Icon("lucide:x", "Close details", () => { _sel = null; _map?.Select(null); UpdateSide(); UpdateHoverCard(); }, 28));
            return;
        }

        if (down.Count > 0)
        {
            u.Panel("Needs attention", $"{down.Count}", p => p.Items(down.Take(8), (i, n) =>
            {
                var nid = n.Txt("id");
                i.Item(n.Txt("label"), LastAnsweredText(n["last_seen"] != null ? n.Dbl("last_seen") : 0, _nowSec), U.Dot("crit", 8), () => PickAndFocus(nid), U.Badge(KindLabel(n.Txt("kind"))));
            }));
        }

        u.Panel("Tiers", "", p =>
        {
            for (int i = 0; i < EstateMap.Tiers.Length; i++)
            {
                var t = EstateMap.Tiers[i];
                var tk = t.Key;
                var list = drawn.Where(n => EstateMap.TierOf(n) == tk).ToList();
                int dn = list.Count(n => NormStatus(n.Txt("status")) == "down");
                int of = list.Count(n => NormStatus(n.Txt("status")) == "off");
                var rightText = $"{list.Count}{(dn > 0 ? $" · {dn} not responding" : "")}{(of > 0 ? $" · {of} off" : "")}";
                p.Item(t.Name, t.Sub, U.Badge($"L{i + 1}", dn > 0 ? "crit" : ""), () => _map?.FocusTier(tk), U.M(rightText, 11.5f));
            }
        });

        u.Faint("Click a system to see its details and links. Esc clears. Turn on Sign-in (AD) or Public sites above to see who connects to what.");
    }

    void UpdateAllList()
    {
        if (_allListSlot == null || !IsInstanceValid(_allListSlot)) return;
        ClearBox(_allListSlot);
        var u = new U(_allListSlot, this);
        u.Panel("Every system, as a list", _allOpen ? "click to collapse" : "click to expand", p =>
        {
            if (!_allOpen) return;
            var drawn = _d.Rows("nodes").Where(n => EstateMap.TierOf(n) != null).ToList();
            foreach (var t in EstateMap.Tiers)
            {
                var tk = t.Key;
                var list = drawn.Where(n => EstateMap.TierOf(n) == tk).OrderBy(n => n.Txt("label"), StringComparer.OrdinalIgnoreCase).ToList();
                p.H(t.Name, $"{list.Count}");
                p.Items(list, (i, n) =>
                {
                    var nid = n.Txt("id");
                    var ns = NormStatus(n.Txt("status"));
                    i.Item(n.Txt("label"), Fmt.Join(StatusLabel(ns), n.Txt("ip")), U.Dot(StatusTone(ns), 7), () => PickAndFocus(nid));
                }, "None.");
            }
        }, U.Small(_allOpen ? "Hide" : "Show", () => { _allOpen = !_allOpen; UpdateAllList(); }));
    }

    // ── Helpers matching web/lib/infraState.ts & web/lib/safe.ts ─────────────────────────────

    static Control LegendDot(string label, Color col)
    {
        var h = K.H(5);
        h.AddChild(K.Panel(K.Box(col, 4)).Fixed(8, 8).Center());
        h.AddChild(K.Text(label, 11.5f, P.Muted));
        return h;
    }

    static Control LegendLine(string label, Color col)
    {
        var h = K.H(5);
        h.AddChild(new ColorRect { Color = col, CustomMinimumSize = new Vector2(14, 2), SizeFlagsVertical = SizeFlags.ShrinkCenter, MouseFilter = MouseFilterEnum.Ignore });
        h.AddChild(K.Text(label, 11.5f, P.Muted));
        return h;
    }

    static string NormStatus(string? s) => s is "up" or "down" or "off" or "unknown" ? s : "unknown";
    static string StatusLabel(string? s) => NormStatus(s) switch { "up" => "Working", "down" => "Not responding", "off" => "Switched off", _ => "No data" };
    static string StatusTone(string? s) => NormStatus(s) switch { "up" => "ok", "down" => "crit", _ => "" };
    Color StatusColor(string? s) => NormStatus(s) switch { "up" => P.Ok, "down" => P.Crit, _ => P.Muted };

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
        _ => string.IsNullOrEmpty(kind) ? "Device" : kind,
    };

    static string LastAnsweredText(double lastSeen, long nowSec)
    {
        if (lastSeen <= 0 || double.IsNaN(lastSeen) || double.IsInfinity(lastSeen)) return "Last answered —";
        long diff = Math.Max(0, nowSec - (long)lastSeen);
        if (diff < 86400)
        {
            if (diff < 60) return $"Last answered {diff} s ago";
            if (diff < 3600) return $"Last answered {diff / 60} min ago";
            return $"Last answered {diff / 3600} h ago";
        }
        try
        {
            return "Last answered " + DateTimeOffset.FromUnixTimeSeconds((long)lastSeen).LocalDateTime.ToString("d MMM yyyy, HH:mm");
        }
        catch { return "Last answered —"; }
    }

    static (string text, bool stale) FreshnessInfo(double generated, long nowSec)
    {
        if (generated <= 0 || double.IsNaN(generated) || double.IsInfinity(generated)) return ("Updated —", false);
        long age = Math.Max(0, nowSec - (long)generated);
        if (age > 90) return ($"Data is {Math.Max(1, (int)Math.Round(age / 60.0))} min old", true);
        return ($"Live · updated {age} s ago", false);
    }

    static string ApClients(JsonNode node)
    {
        if (node["metrics"]?["clients"] != null)
        {
            double c = node["metrics"].Dbl("clients");
            if (!double.IsNaN(c) && !double.IsInfinity(c)) return ((int)Math.Round(c)).ToString();
        }
        if (node["meta"] is JsonObject meta)
        {
            foreach (var kv in meta)
            {
                var v = kv.Value?.ToString() ?? "";
                if (v != "" && RxApMeta.IsMatch(kv.Key.Trim())) return v;
            }
        }
        return "—";
    }

    static string SafeHref(string? u)
    {
        if (string.IsNullOrWhiteSpace(u)) return "";
        var s = u.Trim();
        if (s.StartsWith("/")) return s.StartsWith("//") || s.StartsWith("/\\") ? "" : s;
        if (s.StartsWith("https://", StringComparison.OrdinalIgnoreCase) || s.StartsWith("http://", StringComparison.OrdinalIgnoreCase)) return s;
        return "";
    }
}

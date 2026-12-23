// Custom Godot _Draw flow map canvas with pan, zoom, edge wires, node cards, and fold headers (InfraMap.tsx).
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json.Nodes;
using Nexus.Shell.Data;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Pages;

public partial class InfraMapPage
{
    void RenderFlowMap(U u, JsonNode? d, List<JsonNode> groups, List<JsonNode> allNodes, List<JsonNode> edges,
        Dictionary<string, JsonNode> gMap, Dictionary<string, JsonNode> byId)
    {
        bool IsServedByHost(JsonNode n) =>
            n.Txt("kind") == "svc" && byId.ContainsKey("host") && edges.Any(e => e.Txt("b") == n.Txt("id") && e.Txt("kind") == "serves");

        List<JsonNode> Tier(params string[] grp) =>
            allNodes.Where(n => grp.Contains(n.Txt("group")) && !IsServedByHost(n) && MatchesFilter(n)).ToList();

        var lanes = new List<(string key, string title, string sub, Color color, List<JsonNode> items, bool small)>();
        var edgeNodes = Tier("edge");
        if (edgeNodes.Count > 0) lanes.Add(("e", "Internet & edge", "ISP links and reachability", Tokens.Hex("#38bdf8"), edgeNodes, true));

        var cfNodes = Tier("cloudflare");
        if (cfNodes.Count > 0)
        {
            var cf = d?["cloudflare"] as JsonObject;
            var cfSub = cf != null
                ? $"{cf.Txt("zone")} · tunnel {cf.Txt("tunnel")} · {cf.Num("sites")} public sites · {cf.Num("apps")} Access apps"
                : "Public DNS, tunnel and Zero Trust Access";
            lanes.Add(("c", "Cloudflare", cfSub, Tokens.Hex("#f97316"), cfNodes, true));
        }

        var netNodes = Tier("network").Where(n => n.Txt("kind") is "net" or "ap").ToList();
        if (netNodes.Count > 0) lanes.Add(("n", "Network", "Firewall, switches and access points", Tokens.Hex("#64d2ff"), netNodes, true));

        var hostNodes = Tier("compute").Where(n => n.Txt("kind") is "host" or "pool" or "storage").ToList();
        if (hostNodes.Count > 0) lanes.Add(("h", "Proxmox host & storage", "The host that runs every VM and container", Tokens.Hex("#5e5ce6"), hostNodes, false));

        var guests = allNodes.Where(n => n.Txt("kind") is "ct" or "vm" && MatchesFilter(n)).ToList();
        var clusters = ClusterOrder
            .Select(k => (k, list: guests.Where(n => n.Txt("group") == k).ToList()))
            .Where(x => x.list.Count > 0)
            .OrderByDescending(x => x.list.Any(n => NormStatus(n.Txt("status")) == "down") ? 1 : 0)
            .ToList();
        foreach (var (k, list) in clusters)
        {
            gMap.TryGetValue(k, out var g);
            var col = g != null && g.Txt("color") != "" ? TryHex(g.Txt("color"), Tokens.P.Accent) : Tokens.P.Accent;
            lanes.Add((k, g?.Txt("name") ?? k, g?.Txt("desc") ?? "", col, list, false));
        }

        var devNodes = Tier("devices");
        if (devNodes.Count > 0) lanes.Add(("d", "Office devices", "Printers, phones, cameras, other devices", Tokens.Hex("#8d97a5"), devNodes, true));

        InfraCanvas canvas = null!;
        canvas = new InfraCanvas(lanes, edges, byId, _folded, _changedIds, _q, _sel, _hov, _nowSec,
            onSelect: id => { _sel = _sel == id ? null : id; Redraw(); },
            onHover: id => { _hov = id; },
            onFold: key => ToggleFold(key),
            onPanZoom: (pan, zoom) => { _pan = pan; _zoom = zoom; _hasViewport = true; })
        {
            CustomMinimumSize = new Vector2(0, 620),
            SizeFlagsHorizontal = SizeFlags.ExpandFill,
        };
        if (_hasViewport) canvas.RestoreView(_pan, _zoom);

        var bar = K.H(6);
        bar.AddChild(U.Small("−", () => canvas.ZoomBy(0.85f), "", ""));
        bar.AddChild(U.Small("+", () => canvas.ZoomBy(1.18f), "", ""));
        bar.AddChild(U.Small("Reset view", () => { _pan = Vector2.Zero; _zoom = 1f; _hasViewport = false; canvas.ResetView(); }, "lucide:maximize-2"));
        bar.AddChild(U.M("Drag to pan · Scroll to zoom · Click a node for details"));

        u.Panel("Flow map", "interactive", p =>
        {
            p.Add(bar);
            p.Add(canvas);
        });
    }

    static Color TryHex(string s, Color fallback)
    {
        try { return Tokens.Hex(s); } catch { return fallback; }
    }

    /// <summary>Interactive flow-map canvas rendered with Godot _Draw: cubic Bezier edges, pan, zoom, hover highlight, foldable lanes.</summary>
    sealed partial class InfraCanvas : Control
    {
        readonly List<(string key, string title, string sub, Color color, List<JsonNode> items, bool small)> _lanes;
        readonly List<JsonNode> _edges;
        readonly Dictionary<string, JsonNode> _byId;
        readonly Dictionary<string, bool> _folded;
        readonly Dictionary<string, long> _changedIds;
        readonly string _q;
        readonly string? _sel;
        string? _hov;
        readonly long _nowSec;
        readonly Action<string> _onSelect;
        readonly Action<string?> _onHover;
        readonly Action<string> _onFold;
        readonly Action<Vector2, float> _onPanZoom;

        Vector2 _pan = Vector2.Zero;
        float _zoom = 1f;
        bool _dragging, _moved;
        Vector2 _dragStart, _panStart;

        readonly Dictionary<string, Rect2> _nodeRects = new(StringComparer.Ordinal);
        readonly List<(string key, Rect2 rect)> _headerRects = new();
        readonly HashSet<string> _linked = new(StringComparer.Ordinal);
        float _layoutW = 900;
        float _totalH = 600;

        public InfraCanvas(
            List<(string key, string title, string sub, Color color, List<JsonNode> items, bool small)> lanes,
            List<JsonNode> edges,
            Dictionary<string, JsonNode> byId,
            Dictionary<string, bool> folded,
            Dictionary<string, long> changedIds,
            string q,
            string? sel,
            string? hov,
            long nowSec,
            Action<string> onSelect,
            Action<string?> onHover,
            Action<string> onFold,
            Action<Vector2, float> onPanZoom)
        {
            _lanes = lanes;
            _edges = edges;
            _byId = byId;
            _folded = folded;
            _changedIds = changedIds;
            _q = q.Trim().ToLowerInvariant();
            _sel = sel;
            _hov = hov;
            _nowSec = nowSec;
            _onSelect = onSelect;
            _onHover = onHover;
            _onFold = onFold;
            _onPanZoom = onPanZoom;

            ClipContents = true;
            MouseFilter = MouseFilterEnum.Stop;
            MouseDefaultCursorShape = CursorShape.Arrow;
            Resized += () => { ComputeLayout(); QueueRedraw(); };
            RebuildLinked();
        }

        public void RestoreView(Vector2 pan, float zoom)
        {
            _pan = pan;
            _zoom = Mathf.Clamp(zoom, 0.35f, 2.5f);
            QueueRedraw();
        }

        public void ResetView()
        {
            _pan = Vector2.Zero;
            _zoom = 1f;
            _onPanZoom(_pan, _zoom);
            QueueRedraw();
        }

        public void ZoomBy(float factor)
        {
            var center = Size / 2f;
            var world = (center - _pan) / _zoom;
            _zoom = Mathf.Clamp(_zoom * factor, 0.35f, 2.5f);
            _pan = center - world * _zoom;
            _onPanZoom(_pan, _zoom);
            QueueRedraw();
        }

        void RebuildLinked()
        {
            _linked.Clear();
            var focus = _sel ?? _hov;
            if (focus == null) return;
            _linked.Add(focus);
            foreach (var e in _edges)
            {
                string a = e.Txt("a"), b = e.Txt("b");
                if (a == focus) _linked.Add(b);
                if (b == focus) _linked.Add(a);
            }
        }

        void ComputeLayout()
        {
            _nodeRects.Clear();
            _headerRects.Clear();
            _layoutW = MathF.Max(780, Size.X - 32);
            float xPad = 16, y = 16;

            foreach (var lane in _lanes)
            {
                bool hasDown = lane.items.Any(n => NormStatus(n.Txt("status")) == "down");
                bool isFolded = _folded.GetValueOrDefault(lane.key, false);
                var hdr = new Rect2(xPad, y, _layoutW - xPad * 2 + 32, 34);
                _headerRects.Add((lane.key, hdr));
                y += 40;
                if (isFolded) { y += 8; continue; }

                float cardW = lane.small ? 182 : 206;
                float cardH = lane.small ? 68 : 96;
                float gap = 12;
                float availW = hdr.Size.X;
                int cols = Math.Max(1, (int)MathF.Floor((availW + gap) / (cardW + gap)));
                int rows = (int)Math.Ceiling(lane.items.Count / (float)cols);
                float actualRowW = Math.Min(lane.items.Count, cols) * cardW + Math.Max(0, Math.Min(lane.items.Count, cols) - 1) * gap;
                float startX = hdr.Position.X + MathF.Max(0, (availW - actualRowW) / 2f);

                for (int i = 0; i < lane.items.Count; i++)
                {
                    var n = lane.items[i];
                    int r = i / cols, c = i % cols;
                    int itemsInRow = r == rows - 1 ? lane.items.Count - r * cols : cols;
                    float rowW = itemsInRow * cardW + Math.Max(0, itemsInRow - 1) * gap;
                    float rx = lane.items.Count <= cols ? startX : hdr.Position.X + MathF.Max(0, (availW - rowW) / 2f);
                    var rect = new Rect2(rx + c * (cardW + gap), y + r * (cardH + gap), cardW, cardH);
                    _nodeRects[n.Txt("id")] = rect;
                }
                y += rows * (cardH + gap) + (hasDown ? 18 : 14);
            }
            _totalH = y + 16;
        }

        Vector2 ToWorld(Vector2 screen) => (screen - _pan) / _zoom;

        string? HitNode(Vector2 world)
        {
            foreach (var kv in _nodeRects)
                if (kv.Value.HasPoint(world)) return kv.Key;
            return null;
        }

        string? HitHeader(Vector2 world)
        {
            foreach (var (k, r) in _headerRects)
                if (r.HasPoint(world)) return k;
            return null;
        }

        public override void _GuiInput(InputEvent e)
        {
            if (e is InputEventMouseButton mb)
            {
                if (mb.ButtonIndex == MouseButton.WheelUp && mb.Pressed)
                {
                    ZoomAt(mb.Position, 1.12f);
                    AcceptEvent();
                }
                else if (mb.ButtonIndex == MouseButton.WheelDown && mb.Pressed)
                {
                    ZoomAt(mb.Position, 0.89f);
                    AcceptEvent();
                }
                else if (mb.ButtonIndex is MouseButton.Left or MouseButton.Middle)
                {
                    if (mb.Pressed)
                    {
                        _dragging = true;
                        _moved = false;
                        _dragStart = mb.Position;
                        _panStart = _pan;
                        MouseDefaultCursorShape = CursorShape.Drag;
                    }
                    else
                    {
                        _dragging = false;
                        MouseDefaultCursorShape = CursorShape.Arrow;
                        if (!_moved && mb.ButtonIndex == MouseButton.Left)
                        {
                            var world = ToWorld(mb.Position);
                            var h = HitHeader(world);
                            if (h != null) { _onFold(h); AcceptEvent(); return; }
                            var id = HitNode(world);
                            if (id != null) { _onSelect(id); AcceptEvent(); return; }
                            if (_sel != null) { _onSelect(_sel); AcceptEvent(); return; }
                        }
                    }
                    AcceptEvent();
                }
            }
            else if (e is InputEventMouseMotion mm)
            {
                if (_dragging)
                {
                    var d = mm.Position - _dragStart;
                    if (d.LengthSquared() > 16) _moved = true;
                    _pan = _panStart + d;
                    _onPanZoom(_pan, _zoom);
                    QueueRedraw();
                    AcceptEvent();
                }
                else
                {
                    var world = ToWorld(mm.Position);
                    var hit = HitNode(world);
                    var hdr = hit == null ? HitHeader(world) : null;
                    MouseDefaultCursorShape = hit != null || hdr != null ? CursorShape.PointingHand : CursorShape.Arrow;
                    if (hit != _hov)
                    {
                        _hov = hit;
                        _onHover(hit);
                        RebuildLinked();
                        QueueRedraw();
                    }
                }
            }
        }

        void ZoomAt(Vector2 screen, float factor)
        {
            var world = ToWorld(screen);
            _zoom = Mathf.Clamp(_zoom * factor, 0.35f, 2.5f);
            _pan = screen - world * _zoom;
            _onPanZoom(_pan, _zoom);
            QueueRedraw();
        }

        bool MatchesQ(JsonNode n)
        {
            if (_q == "") return true;
            var tags = string.Join(" ", n.List("tags").Select(x => x?.ToString() ?? ""));
            return $"{n.Txt("label")} {n.Txt("desc")} {n.Txt("ip")} {tags}".ToLowerInvariant().Contains(_q);
        }

        Color EdgeColor(string kind, bool hot)
        {
            var P = Tokens.P;
            var baseCol = kind switch
            {
                "wan" => Tokens.Hex("#38bdf8"),
                "lan" => Tokens.Hex("#64d2ff"),
                "cf" => Tokens.Hex("#f97316"),
                "runs" => Tokens.Hex("#5e5ce6"),
                "storage" => Tokens.Hex("#a78bfa"),
                "serves" => P.Ok,
                _ => P.Muted,
            };
            return Tokens.With(baseCol, hot ? 0.95f : (_sel != null || _hov != null) ? 0.14f : 0.42f);
        }

        public override void _Draw()
        {
            var P = Tokens.P;
            if (_nodeRects.Count == 0 && _headerRects.Count == 0) ComputeLayout();

            // Subtle background surface
            DrawStyleBox(K.Box(P.Bg2, 10, P.Line, 1), new Rect2(Vector2.Zero, Size));

            DrawSetTransform(_pan, 0, new Vector2(_zoom, _zoom));

            var focus = _sel ?? _hov;
            var fBold = Fonts.Get(650);
            var fMed = Fonts.Get(500);
            var fReg = Fonts.Get(400);

            // 1. Lane headers
            foreach (var lane in _lanes)
            {
                var entry = _headerRects.FirstOrDefault(x => x.key == lane.key);
                if (entry.key == null) continue;
                var r = entry.rect;
                bool hasDown = lane.items.Any(n => NormStatus(n.Txt("status")) == "down");
                bool isFolded = _folded.GetValueOrDefault(lane.key, false);
                var bg = hasDown ? Tokens.With(P.Crit, 0.10f) : Tokens.With(lane.color, 0.08f);
                var bd = hasDown ? Tokens.With(P.Crit, 0.45f) : Tokens.With(lane.color, 0.30f);
                DrawStyleBox(K.Box(bg, 8, bd, 1), r);

                string chev = isFolded ? "▸ " : "▾ ";
                DrawString(fBold, new Vector2(r.Position.X + 12, r.Position.Y + 22), chev + lane.title, HorizontalAlignment.Left, -1, 13, P.Text);
                float titleW = fBold.GetStringSize(chev + lane.title, HorizontalAlignment.Left, -1, 13).X;
                if (lane.sub != "")
                    DrawString(fReg, new Vector2(r.Position.X + 22 + titleW, r.Position.Y + 22), lane.sub, HorizontalAlignment.Left, Math.Max(40, r.Size.X - titleW - 230), 11, P.Muted);
                DrawString(fMed, new Vector2(r.Position.X + 12, r.Position.Y + 22), GroupSummary(lane.items), HorizontalAlignment.Right, r.Size.X - 24, 11, hasDown ? P.Crit : P.SubText);
            }

            // 2. Curved cubic Bezier edges
            foreach (var e in _edges)
            {
                string k = e.Txt("kind");
                string aId = e.Txt("a"), bId = e.Txt("b");
                bool isFocusEdge = focus != null && (aId == focus || bId == focus);
                if (k is not ("wan" or "lan" or "runs" or "storage" or "cf") && !isFocusEdge) continue;
                if (!_nodeRects.TryGetValue(aId, out var a) || !_nodeRects.TryGetValue(bId, out var b)) continue;

                bool down = b.Position.Y >= a.End.Y - 4;
                var p0 = new Vector2(a.Position.X + a.Size.X / 2f, down ? a.End.Y : a.Position.Y);
                var p3 = new Vector2(b.Position.X + b.Size.X / 2f, down ? b.Position.Y : b.End.Y);
                float m = MathF.Max(24, MathF.Abs(p3.Y - p0.Y) / 2f);
                var p1 = new Vector2(p0.X, p0.Y + (down ? m : -m));
                var p2 = new Vector2(p3.X, p3.Y + (down ? -m : m));

                var pts = new Vector2[17];
                for (int i = 0; i <= 16; i++)
                {
                    float t = i / 16f, u = 1 - t;
                    pts[i] = u * u * u * p0 + 3 * u * u * t * p1 + 3 * u * t * t * p2 + t * t * t * p3;
                }
                DrawPolyline(pts, EdgeColor(k, isFocusEdge), isFocusEdge ? 2.6f : 1.5f, true);
            }

            // 3. Node cards
            foreach (var lane in _lanes)
            {
                if (_folded.GetValueOrDefault(lane.key, false)) continue;
                foreach (var n in lane.items)
                {
                    var id = n.Txt("id");
                    if (!_nodeRects.TryGetValue(id, out var r)) continue;
                    var ns = NormStatus(n.Txt("status"));
                    bool isSel = _sel == id || (_q != "" && MatchesQ(n));
                    bool isHov = _hov == id;
                    bool dim = (focus != null && !_linked.Contains(id)) || (_q != "" && !MatchesQ(n));
                    bool changed = _changedIds.ContainsKey(id);

                    var stCol = ns == "up" ? P.Ok : ns == "down" ? P.Crit : P.Muted;
                    var borderCol = isSel ? P.Accent : isHov ? P.LineHi : changed ? P.Warn : ns == "down" ? Tokens.With(P.Crit, 0.7f) : P.Line;
                    var bgCol = isSel ? Tokens.Mix(P.Card, P.Accent, 0.14f) : ns == "down" ? Tokens.Mix(P.Card, P.Crit, 0.08f) : P.Card;
                    float alpha = dim ? 0.30f : 1f;

                    DrawStyleBox(K.Box(Tokens.With(bgCol, alpha), 10, Tokens.With(borderCol, alpha), isSel || changed ? 2 : 1), r);

                    // Left group accent stripe
                    DrawStyleBox(K.Box(Tokens.With(lane.color, alpha * 0.9f), 2), new Rect2(r.Position.X + 4, r.Position.Y + 10, 3, r.Size.Y - 20));

                    // Status dot top-right
                    DrawCircle(new Vector2(r.End.X - 13, r.Position.Y + 14), 4.5f, Tokens.With(stCol, alpha));

                    // Label & IP/desc
                    DrawString(fBold, new Vector2(r.Position.X + 13, r.Position.Y + 21), n.Txt("label"), HorizontalAlignment.Left, r.Size.X - 36, 12, Tokens.With(P.Text, alpha));
                    var subTxt = n.Txt("ip") != "" ? n.Txt("ip") : n.Txt("desc", "—");
                    DrawString(fReg, new Vector2(r.Position.X + 13, r.Position.Y + 37), subTxt, HorizontalAlignment.Left, r.Size.X - 24, 10, Tokens.With(P.Muted, alpha));

                    // Status label / last seen
                    string stLine = StatusLabel(ns);
                    if (ns is "down" or "off") stLine += " · " + LastAnsweredText(OptDbl(n, "last_seen"), _nowSec);
                    DrawString(fMed, new Vector2(r.Position.X + 13, r.Position.Y + 53), stLine, HorizontalAlignment.Left, r.Size.X - 24, 10, Tokens.With(stCol, alpha));

                    if (!lane.small)
                    {
                        float by = r.Position.Y + 62;
                        if (n.Txt("kind") == "ap")
                        {
                            DrawString(fReg, new Vector2(r.Position.X + 13, by + 10), $"Clients: {ApClients(n)}", HorizontalAlignment.Left, r.Size.X - 24, 10, Tokens.With(P.SubText, alpha));
                        }
                        else
                        {
                            DrawMiniBar(new Rect2(r.Position.X + 13, by + 2, r.Size.X - 26, 6), OptDbl(n["metrics"], "cpu"), "C", alpha);
                            DrawMiniBar(new Rect2(r.Position.X + 13, by + 12, r.Size.X - 26, 6), OptDbl(n["metrics"], "mem"), "R", alpha);
                        }
                    }
                }
            }
        }

        void DrawMiniBar(Rect2 r, double? v, string tag, float alpha)
        {
            if (v is not double val) return;
            var P = Tokens.P;
            DrawString(Fonts.Get(600), new Vector2(r.Position.X, r.Position.Y + 6), tag, HorizontalAlignment.Left, 12, 9, Tokens.With(P.Muted, alpha));
            var tr = new Rect2(r.Position.X + 12, r.Position.Y, r.Size.X - 12, r.Size.Y);
            DrawStyleBox(K.Box(Tokens.With(P.Line, alpha), 3), tr);
            var col = val > 0.9 ? P.Crit : val > 0.8 ? P.Warn : P.Accent;
            float fw = Math.Clamp((float)val, 0f, 1f) * tr.Size.X;
            if (fw > 1) DrawStyleBox(K.Box(Tokens.With(col, alpha), 3), new Rect2(tr.Position, new Vector2(fw, tr.Size.Y)));
        }
    }
}

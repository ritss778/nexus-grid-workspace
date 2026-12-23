// Bug reports (web: pages/Bugs.tsx): submit bugs, glitches, slowness or ideas with screenshots; triage and copy handover for Claude.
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

[Route("/bugs")]
public partial class BugsPage : Live
{
    protected override string Title => "Bug reports";
    protected override string HeadIcon => "lucide:triangle-alert";

    static readonly Dictionary<string, string> StLabel = new()
    {
        ["new"] = "New", ["seen"] = "Seen", ["working"] = "Working on it", ["fixed"] = "Fixed", ["wontfix"] = "Won't fix",
    };
    static readonly Dictionary<string, string> StTone = new()
    {
        ["new"] = "crit", ["seen"] = "info", ["working"] = "warn", ["fixed"] = "ok", ["wontfix"] = "",
    };
    static readonly Dictionary<string, string> KindIcon = new()
    {
        ["bug"] = "alert", ["glitch"] = "eye", ["slow"] = "activity", ["idea"] = "star",
    };

    string _flt = "open", _kind = "bug";
    bool _mine, _openedFromQuery;
    readonly JsonObject _f = new();
    readonly List<JsonObject> _shots = new();
    readonly List<Texture2D?> _shotTex = new();

    public override void _Input(InputEvent @event)
    {
        if (!IsVisibleInTree() || ShellView.Covered) return;
        if (@event is InputEventKey k && k.Pressed && !k.Echo && k.Keycode == Key.V && (k.CtrlPressed || k.MetaPressed))
        {
            if (DisplayServer.ClipboardHasImage())
            {
                if (PasteImageFromClipboard()) GetViewport().SetInputAsHandled();
            }
        }
    }

    bool PasteImageFromClipboard()
    {
        if (_shots.Count >= 4)
        {
            Overlay.I.Toast("You can attach up to 4 screenshots.", true);
            return true;
        }
        var img = DisplayServer.ClipboardGetImage();
        if (img == null || img.IsEmpty()) return false;
        int maxSide = Math.Max(img.GetWidth(), img.GetHeight());
        if (maxSide > 1600)
        {
            double k = 1600.0 / maxSide;
            img.Resize(Math.Max(1, (int)Math.Round(img.GetWidth() * k)), Math.Max(1, (int)Math.Round(img.GetHeight() * k)), Image.Interpolation.Lanczos);
        }
        var jpg = img.SaveJpgToBuffer(0.85f);
        if (jpg == null || jpg.Length == 0) return false;
        var b64 = Convert.ToBase64String(jpg);
        _shots.Add(new JsonObject
        {
            ["name"] = $"shot-{_shots.Count + 1}.jpg",
            ["data"] = $"data:image/jpeg;base64,{b64}",
        });
        _shotTex.Add(ImageTexture.CreateFromImage(img));
        Overlay.I.Toast("Screenshot pasted.");
        Redraw();
        return true;
    }

    void OpenAddShot()
    {
        if (_shots.Count >= 4) return;
        Form.Open("Add screenshot", new[]
        {
            F.File("file", "Image file", ".png", ".jpg", ".jpeg", ".webp", ".gif").Req(),
        }, "Attach", v =>
        {
            var path = v.Txt("file");
            var up = ReadUpload(path, 12);
            if (up == null) return Task.FromResult("Could not read that image.");
            var mime = up.Txt("mime", "image/jpeg");
            if (!mime.StartsWith("image/", StringComparison.OrdinalIgnoreCase)) return Task.FromResult("That file isn't an image.");
            Texture2D? tex = null;
            try
            {
                var rawBytes = Convert.FromBase64String(up.Txt("data"));
                tex = U.Decode(rawBytes);
            }
            catch { }
            _shots.Add(new JsonObject
            {
                ["name"] = up.Txt("name", $"shot-{_shots.Count + 1}.jpg"),
                ["data"] = $"data:{mime};base64,{up.Txt("data")}",
            });
            _shotTex.Add(tex);
            Redraw();
            return Task.FromResult("");
        }, 440);
    }

    protected override async Task Load()
    {
        if (!_f.ContainsKey("page")) _f["page"] = Q("from");
        await Get("d", "/api/bugs" + (_mine ? "?mine=1" : ""));
        if (!_openedFromQuery && int.TryParse(Q("id"), out var qid) && qid > 0)
        {
            _openedFromQuery = true;
            _ = OpenDetail(qid);
        }
    }

    static string EnvInfo(string key) => key switch
    {
        "ua" => $"NexusShell/{Env.Version} ({OS.GetName()})",
        "viewport" => $"{DisplayServer.WindowGetSize().X}×{DisplayServer.WindowGetSize().Y}",
        "dpr" => DisplayServer.ScreenGetScale().ToString("0.##", System.Globalization.CultureInfo.InvariantCulture),
        "theme" => Look.Effects,
        "lang" => OS.GetLocale(),
        "online" => Api.SignedIn ? "true" : "false",
        _ => "",
    };

    protected override void View(U u)
    {
        var d = D["d"];
        bool admin = d.IsOn("admin");
        var items = d.Rows("items");
        var kinds = (d?["kinds"] as JsonObject ?? new()).Select(k => (id: k.Key, label: k.Value?.ToString() ?? k.Key)).ToList();
        var statuses = d.List("statuses").Select(x => x?.ToString() ?? "").Where(x => x != "").ToList();

        u.Header("Bug reports", "Tell IT what's broken, glitchy, slow or could be better", "alert");

        // Report form
        u.Panel("Report a problem", "Bugs, glitches, slowness or ideas — screenshots help a lot.", p =>
        {
            if (kinds.Count > 0)
            {
                if (!kinds.Any(k => k.id == _kind)) _kind = kinds[0].id;
                p.Add(U.Seg(_kind, k => { _kind = k; Redraw(); }, kinds.ToArray()));
            }
            p.Fields(_f,
                F.Text("title", "Title", _f.Txt("title"), "e.g. AD tree shows no users on my phone"),
                F.Area("body", "What happened? (What you did, what you expected, what you saw)", _f.Txt("body")),
                F.Text("page", "Page (filled in for you)", _f.Txt("page"), "/consoles/ad?v=tree"));

            var shotCards = new List<Control>();
            for (int i = 0; i < _shots.Count; i++)
            {
                int idx = i;
                var s = _shots[i];
                var tex = idx < _shotTex.Count ? _shotTex[idx] : null;
                shotCards.Add(p.Card(c =>
                {
                    if (tex != null)
                    {
                        var tr = new TextureRect
                        {
                            Texture = tex,
                            ExpandMode = TextureRect.ExpandModeEnum.IgnoreSize,
                            StretchMode = TextureRect.StretchModeEnum.KeepAspectCovered,
                            CustomMinimumSize = new Vector2(140, 88),
                            MouseFilter = MouseFilterEnum.Ignore,
                        };
                        var wrap = new Hit { Normal = K.Box(P.Bg2, 8, P.Line), Click = () => U.Zoom(tex), ClipContents = true };
                        wrap.AddChild(tr);
                        c.Add(wrap);
                    }
                    c.Bar(U.M(s.Txt("name", $"shot-{idx + 1}"), 12).Ellipsis(),
                        U.Icon("lucide:x", "Remove screenshot", () => { _shots.RemoveAt(idx); if (idx < _shotTex.Count) _shotTex.RemoveAt(idx); Redraw(); }, 26));
                }));
            }
            if (_shots.Count < 4)
            {
                shotCards.Add(p.Card(c =>
                {
                    var v = K.V(4);
                    v.Alignment = BoxContainer.AlignmentMode.Center;
                    var ic = Icons.Rect("lucide:camera", 20, P.Muted);
                    ic.SizeFlagsHorizontal = SizeFlags.ShrinkCenter;
                    v.AddChild(ic);
                    var t1 = K.Text("Add screenshot", 13, P.Text, 600);
                    t1.HorizontalAlignment = HorizontalAlignment.Center;
                    v.AddChild(t1);
                    var t2 = K.Text("or paste one (Ctrl+V)", 11.5f, P.Muted);
                    t2.HorizontalAlignment = HorizontalAlignment.Center;
                    v.AddChild(t2);
                    c.Add(K.Pad(8, 18, 8, 18, v));
                }, OpenAddShot));
            }
            p.Grid(160, shotCards, 10);

            p.Bar(
                U.M("Your device, screen size and app version are attached automatically.", 12),
                U.Primary("Send report", () => _ = SubmitReport(admin), "lucide:send"));
        });

        // Reports list
        var counts = new Dictionary<string, int>();
        foreach (var b in items)
        {
            var st = b.Txt("status");
            counts[st] = counts.GetValueOrDefault(st) + 1;
        }
        var rows = items.Where(b => _flt == "all" || (_flt == "open" ? b.Txt("status") is not ("fixed" or "wontfix") : b.Txt("status") == _flt)).ToList();

        var fltItems = new (string id, string label)[]
        {
            ("open", "Open"),
            ("new", counts.GetValueOrDefault("new") > 0 ? $"New {counts["new"]}" : "New"),
            ("working", counts.GetValueOrDefault("working") > 0 ? $"Working {counts["working"]}" : "Working"),
            ("fixed", counts.GetValueOrDefault("fixed") > 0 ? $"Fixed {counts["fixed"]}" : "Fixed"),
            ("all", "All"),
        };

        u.Panel(admin && !_mine ? "All reports" : "My reports", "", p =>
        {
            p.Items(rows, (i, b) =>
            {
                int id = b.Num("id"), shots = b.Num("shots");
                var st = b.Txt("status");
                var who = b.Txt("display", b.Txt("username"));
                var ic = KindIcon.GetValueOrDefault(b.Txt("kind"), "alert");
                i.Item($"#{id} {b.Txt("title")}",
                    Fmt.Join(b.Txt("kind_label"), who, Fmt.Ago(b.Txt("created_at")), shots > 0 ? $"{shots} screenshot{(shots > 1 ? "s" : "")}" : ""),
                    Icons.Rect(ic, 16, P.Muted),
                    () => _ = OpenDetail(id),
                    U.Badge(StLabel.GetValueOrDefault(st, st), StTone.GetValueOrDefault(st, "")));
            }, "Nothing here.");
        },
            admin ? U.RowOf(U.Switch(_mine, v => { _mine = v; _ = Reload(); }), U.M("Only mine", 12.5f).Center()) : null,
            U.Seg(_flt, f => { _flt = f; Redraw(); }, fltItems));
    }

    async Task SubmitReport(bool admin)
    {
        var title = _f.Txt("title").Trim();
        if (title.Length < 3) { Overlay.I.Toast("Give it a short title (what went wrong).", true); return; }
        var body = _f.Txt("body");
        var page = _f.Txt("page");
        var env = new JsonObject
        {
            ["ua"] = EnvInfo("ua"),
            ["viewport"] = EnvInfo("viewport"),
            ["dpr"] = EnvInfo("dpr"),
            ["theme"] = EnvInfo("theme"),
            ["build"] = Env.Version,
            ["lang"] = EnvInfo("lang"),
            ["online"] = EnvInfo("online"),
        };
        var shotsArr = new JsonArray();
        foreach (var s in _shots) shotsArr.Add(s.DeepClone());

        var payload = new JsonObject
        {
            ["kind"] = _kind,
            ["title"] = title,
            ["body"] = body,
            ["page"] = page,
            ["env"] = env,
            ["shots"] = shotsArr,
        };
        var ok = await Do("/api/bugs", payload, "");
        if (!ok) return;
        int newId = LastReply.Num("id");
        Overlay.I.Toast($"Thanks! Report #{newId} sent.");
        _f["title"] = "";
        _f["body"] = "";
        _shots.Clear();
        _shotTex.Clear();
        Redraw();
        if (admin && newId > 0) _ = OpenDetail(newId);
    }

    async Task OpenDetail(int id)
    {
        var d = D["d"];
        bool admin = d.IsOn("admin");
        var statuses = d.List("statuses").Select(x => x?.ToString() ?? "").Where(x => x != "").ToList();
        var (b, err, _) = await Api.Call("GET", $"/api/bugs/{id}");
        if (err != "" || b == null) { Overlay.I.Toast(err != "" ? err : "Could not load report.", true); return; }

        JsonNode? cur = b;
        var noteState = new JsonObject { ["note"] = b.Txt("note") };
        Action? redraw = null;

        async Task SavePatch(JsonObject patch)
        {
            var (res, pErr, _) = await Api.Call("POST", $"/api/bugs/{id}", patch);
            if (pErr != "") { Overlay.I.Toast(pErr, true); return; }
            if (res is JsonObject ro)
            {
                var merged = (cur as JsonObject)?.DeepClone() as JsonObject ?? new JsonObject();
                foreach (var kv in ro) merged[kv.Key] = kv.Value?.DeepClone();
                cur = merged;
            }
            Overlay.I.Toast("Saved.");
            redraw?.Invoke();
            _ = Reload();
        }

        var foot = new List<Control>();
        if (admin) foot.Add(U.Btn("Copy for Claude", () =>
        {
            var handover = cur.Txt("handover");
            if (handover != "") Copy(handover, "Copied — paste it to Claude.");
            else Overlay.I.Toast("Couldn't copy.", true);
        }, "lucide:copy"));
        foot.Add(U.Btn("Close", CloseDrawer));

        redraw = Drawer($"#{cur.Num("id")} · {cur.Txt("title")}", "", u =>
        {
            var st = cur.Txt("status");
            var who = cur.Txt("display", cur.Txt("username"));
            var page = cur.Txt("page");
            u.Row(
                U.Badge(StLabel.GetValueOrDefault(st, st), StTone.GetValueOrDefault(st, "")),
                U.Badge(cur.Txt("kind_label")),
                U.M($"{who} · {Fmt.Ago(cur.Txt("created_at"))}"),
                page != "" ? U.Small(page, () => Go?.Invoke(page), "lucide:external-link") : null);

            u.Text(cur.Txt("body") is { Length: > 0 } bt ? bt : "No description.");

            var files = cur.List("files").Select(x => x?.ToString() ?? "").Where(x => x != "").ToList();
            if (files.Count > 0)
            {
                u.H("Screenshots", $"{files.Count}");
                u.Grid(180, files.Select(f => U.Photo(f, 200, 140, false, true)));
            }

            if (cur?["env"] is JsonObject eo && eo.Count > 0)
            {
                u.H("Device details");
                u.Mono(string.Join("\n", eo.Select(kv => $"{kv.Key}: {kv.Value}")));
            }

            if (admin)
            {
                u.Line2();
                u.H("Status & triage");
                if (statuses.Count > 0)
                    u.Add(U.Seg(st, s => _ = SavePatch(new JsonObject { ["status"] = s }), statuses.Select(s => (s, StLabel.GetValueOrDefault(s, s))).ToArray()));
                u.Fields(noteState, F.Area("note", "Note (shown to the reporter)", noteState.Txt("note")));
                u.Row(U.Primary("Save note", () => _ = SavePatch(new JsonObject { ["note"] = noteState.Txt("note") }), "lucide:check"));
                u.Faint($"Hand-over: press Copy for Claude and paste it, or just tell Claude “check bug #{cur.Num("id")}”.");
            }
            else if (cur.Txt("note") is { Length: > 0 } reply)
            {
                u.Note($"Reply: {reply}", "info");
            }
        }, 620, foot.ToArray());
    }
}

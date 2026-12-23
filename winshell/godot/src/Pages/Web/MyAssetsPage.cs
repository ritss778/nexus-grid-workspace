// My IT equipment (web: pages/AssetConfirm.tsx, MyAssets): confirm listed Snipe-IT equipment and report extra items.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Pages;

[Route("/my-assets")]
public partial class MyAssetsPage : Live
{
    protected override string Title => "My IT equipment";
    protected override string HeadIcon => "lucide:clipboard-check";

    static readonly (string id, string label, string prefix)[] HaveOpts =
    {
        ("yes", "Have it", "✓ "),
        ("no", "Don't have it", "✗ "),
        ("different", "Details differ", "≠ "),
    };
    static readonly string[] ExtraTypes =
    {
        "Laptop", "Desktop", "Monitor", "Mobile phone", "Tablet", "Headset",
        "Docking station", "Keyboard / mouse", "Printer", "SIM card", "Software", "Other",
    };

    int _reqId;
    List<JsonObject> _ans = new();
    List<JsonObject> _extra = new();
    readonly JsonObject _meta = new();
    bool _busy;

    protected override async Task Load()
    {
        await Get("d", "/api/asset-confirm/mine");
        SyncSelection();
    }

    void SyncSelection()
    {
        var reqs = D["d"].Rows("requests");
        var want = Q("r");
        var r = reqs.FirstOrDefault(x => want != "" && x.Txt("id") == want)
             ?? reqs.FirstOrDefault(x => x.Txt("status") == "sent")
             ?? reqs.FirstOrDefault();
        int rid = r.Num("id");
        if (rid == _reqId && r != null) return;
        _reqId = rid;
        _ans = new();
        _extra = new();
        _meta["location"] = "";
        _meta["comment"] = "";
        if (r == null) return;

        var prevItems = r["response"].Rows("items");
        var expItems = r["expected"].Rows("items");
        for (int i = 0; i < expItems.Count; i++)
        {
            var copy = expItems[i].DeepClone() as JsonObject ?? new JsonObject();
            var prev = i < prevItems.Count ? prevItems[i] : null;
            copy["have"] = prev.Txt("have");
            copy["note"] = prev.Txt("note");
            _ans.Add(copy);
        }
        foreach (var ex in r["response"].Rows("extra"))
            if (ex.DeepClone() is JsonObject eo) _extra.Add(eo);
        _meta["location"] = r["response"].Txt("location");
        _meta["comment"] = r["response"].Txt("comment");
    }

    internal static string ItemIcon(JsonNode it)
    {
        var kind = it.Txt("kind");
        if (kind != "" && kind != "asset")
            return kind switch { "license" => "key", "accessory" => "package", "consumable" => "layers", _ => "box" };
        var c = $"{it.Txt("category")} {it.Txt("name")} {it.Txt("model")}".ToLowerInvariant();
        if (Regex.IsMatch(c, "monitor|display|screen")) return "monitor";
        if (Regex.IsMatch(c, "laptop|notebook|vivobook|thinkpad|macbook|elitebook")) return "laptop";
        if (Regex.IsMatch(c, "server|nas")) return "server";
        if (Regex.IsMatch(c, @"desktop|pc\b|workstation|tower")) return "monitor";
        if (Regex.IsMatch(c, "printer|label")) return "printer";
        if (Regex.IsMatch(c, "phone|mobile|iphone|galaxy")) return "smartphone";
        if (Regex.IsMatch(c, @"tablet|ipad|tab\b")) return "smartphone";
        if (Regex.IsMatch(c, "router|switch|access point|firewall|network")) return "router";
        if (Regex.IsMatch(c, "usb|flash|drive|disk|ssd|storage")) return "hard-drive";
        if (Regex.IsMatch(c, "keyboard|mouse")) return "sliders";
        if (Regex.IsMatch(c, "headset|camera|webcam")) return "camera";
        if (Regex.IsMatch(c, "ups|power|battery")) return "zap";
        if (Regex.IsMatch(c, "licen[cs]e|software")) return "key";
        return "box";
    }

    static string GuessType(string cat)
    {
        var c = cat.ToLowerInvariant();
        if (Regex.IsMatch(c, "laptop|notebook")) return "Laptop";
        if (Regex.IsMatch(c, "desktop|pc|workstation")) return "Desktop";
        if (Regex.IsMatch(c, "monitor|display|screen")) return "Monitor";
        if (Regex.IsMatch(c, "phone|mobile")) return "Mobile phone";
        if (Regex.IsMatch(c, "tablet|ipad")) return "Tablet";
        if (Regex.IsMatch(c, "headset|audio")) return "Headset";
        if (Regex.IsMatch(c, "dock")) return "Docking station";
        if (Regex.IsMatch(c, "keyboard|mouse")) return "Keyboard / mouse";
        if (Regex.IsMatch(c, "printer")) return "Printer";
        if (Regex.IsMatch(c, "sim")) return "SIM card";
        return "";
    }

    protected override void View(U u)
    {
        u.Header("My IT equipment", "Confirm what you have, so the company's equipment register is right", "lucide:clipboard-check");
        var reqs = D["d"].Rows("requests");
        var want = Q("r");
        var r = reqs.FirstOrDefault(x => want != "" && x.Txt("id") == want)
             ?? reqs.FirstOrDefault(x => x.Txt("status") == "sent")
             ?? reqs.FirstOrDefault();
        if (r == null)
        {
            u.Panel("", "", p => p.Empty("No confirmation form for you right now.", "", "lucide:clipboard-check",
                U.Btn("Home", () => Go?.Invoke("/"))));
            return;
        }

        var st = r.Txt("status");
        bool open = st == "sent";
        int done = _ans.Count(a => a.Txt("have") != "");
        var head = open ? "Please confirm your equipment" : st == "reviewed" ? "Checked by IT — thank you" : "Answers sent — thank you";
        var sub = Fmt.Join($"From {r.Txt("created_by")}", Fmt.Ago(r.Txt("created_at")), r.Txt("due") is { Length: > 0 } due ? $"reply by {due}" : "");

        u.Panel(head, sub, p =>
        {
            if (open)
                p.Progress("Progress", _ans.Count == 0 ? 100 : (double)done / _ans.Count * 100, $"{done} of {_ans.Count}", done == _ans.Count ? "ok" : "accent");
            if (r.Txt("message") is { Length: > 0 } msg) p.Text(msg);

            p.Add(RequestsPage.SectionHeading("Listed under your name"));
            if (_ans.Count == 0)
                p.Faint("IT has nothing listed under your name — add below anything company-owned that you use.");
            else
            {
                for (int i = 0; i < _ans.Count; i++)
                {
                    int idx = i;
                    var a = _ans[idx];
                    var have = a.Txt("have");
                    p.Add(p.Card(c =>
                    {
                        var itemSub = Fmt.Join(a.Txt("manufacturer"), a.Txt("model"), a.Txt("tag") is { Length: > 0 } tg ? $"Tag {tg}" : "", a.Txt("serial") is { Length: > 0 } sn ? $"S/N {sn}" : "");
                        var leftRow = K.H(10);
                        var icBox = K.Panel(K.Box(P.Bg2, 9, P.Line),
                            new CenterContainer { MouseFilter = MouseFilterEnum.Ignore }.With(Icons.Rect(ItemIcon(a), 18, P.Text2)));
                        icBox.CustomMinimumSize = new Vector2(36, 36);
                        icBox.SizeFlagsVertical = SizeFlags.ShrinkCenter;
                        leftRow.AddChild(icBox);
                        leftRow.AddChild(U.T(a.Txt("name"), 14, 650).Ellipsis());
                        c.Bar(leftRow,
                            open
                                ? U.Seg(have, h => { a["have"] = h; Redraw(); }, HaveOpts.Select(o => (o.id, o.prefix + o.label)).ToArray())
                                : U.Badge(HaveOpts.FirstOrDefault(o => o.id == have).label ?? have, have == "yes" ? "ok" : have == "no" ? "crit" : "warn"));
                        if (itemSub != "") c.Faint(itemSub);
                        if (have is "no" or "different")
                        {
                            if (open)
                                c.Fields(a, F.Text("note", have == "no" ? "Where is it?" : "What's different?", a.Txt("note"),
                                    have == "no" ? "Returned, with someone else, lost…" : "Serial, model, damaged…"));
                            else if (a.Txt("note") is { Length: > 0 } nt)
                                c.Text($"“{nt}”", 13);
                        }
                    }, null, have == "yes" ? "ok" : have == "no" ? "crit" : have == "different" ? "warn" : ""));
                }
            }

            p.Add(RequestsPage.SectionHeading("Anything else company-owned with you?"));
            for (int i = 0; i < _extra.Count; i++)
            {
                int idx = i;
                var x = _extra[idx];
                var typ = x.Txt("type", "Laptop");
                var ph1 = typ == "SIM card" ? "Operator & plan" : typ == "Software" ? "Software / license name" : "Make & model";
                var ph2 = typ == "SIM card" ? "Mobile / SIM number" : typ == "Software" ? "License key (optional)" : "Serial no. (on the label)";
                p.Add(p.Card(c =>
                {
                    if (open)
                    {
                        c.Fields(x,
                            F.Row(
                                F.Select("type", "Type", ExtraTypes.Select(t => (t, t)), typ),
                                F.Text("make_model", ph1, x.Txt("make_model"))),
                            F.Row(
                                F.Text("serial", ph2, x.Txt("serial")),
                                F.Text("tag", "Asset tag (optional)", x.Txt("tag"))));
                        c.Row(
                            typ != "Software" ? U.Small("Look up in register", () => LookupAsset(x), "lucide:search") : null,
                            U.Small("Remove", () => { _extra.RemoveAt(idx); Redraw(); }, "lucide:trash-2", "danger"));
                    }
                    else
                    {
                        c.Text(Fmt.Join(typ, x.Txt("make_model")), 13.5f, 600);
                        c.Faint(Fmt.Join(x.Txt("tag") is { Length: > 0 } tg ? $"Tag {tg}" : "", x.Txt("serial") is { Length: > 0 } sn ? $"S/N {sn}" : "", x.Txt("note")));
                    }
                }));
            }
            if (open)
                p.Add(U.Small("Add an item", () => { _extra.Add(new JsonObject { ["type"] = "Laptop", ["make_model"] = "", ["serial"] = "", ["tag"] = "", ["note"] = "" }); Redraw(); }, "lucide:plus"));

            if (open)
                p.Fields(_meta, F.Row(
                    F.Text("location", "Where do you usually work?", _meta.Txt("location"), "Office, floor, site…"),
                    F.Text("comment", "Anything else for IT?", _meta.Txt("comment"))));
            else
                p.Kv(("Where do you usually work?", _meta.Txt("location")), ("Anything else for IT?", _meta.Txt("comment")));

            if (open)
                p.Bar(
                    U.M(done < _ans.Count ? $"Answer {_ans.Count - done} more item(s) to send." : "Ready to send."),
                    U.Primary(_busy ? "Sending…" : "Send to IT", () => _ = Submit(r.Num("id")), "lucide:send", !_busy && done >= _ans.Count));
        });
    }

    void LookupAsset(JsonObject target)
    {
        var q0 = target.Txt("make_model") is { Length: >= 2 } mm ? mm : target.Txt("serial") is { Length: >= 2 } sn ? sn : target.Txt("tag");
        Form.Open("Find in register", new[] { F.Text("q", "Search name, model, serial or tag", q0).Req() }, "Search", async v =>
        {
            var q = v.Txt("q").Trim();
            if (q.Length < 3) return "Type at least 3 characters.";
            var (res, err, _) = await Api.Call("GET", $"/api/my-assets/suggest?q={Uri.EscapeDataString(q)}");
            if (err != "") return err;
            var hits = res.Rows("assets");
            if (hits.Count == 0) return "Nothing matches in Snipe-IT.";
            Drawer("Matching items", $"{hits.Count} found", u =>
            {
                u.Items(hits, (i, a) => i.Item(
                    Fmt.Join(a.Txt("tag"), a.Txt("name", a.Txt("model", "Asset"))),
                    Fmt.Join(a.Txt("model"), a.Txt("serial") is { Length: > 0 } sn ? $"S/N {sn}" : "", a.Txt("category"), a.Txt("assigned") is { Length: > 0 } asg ? $"assigned: {asg}" : ""),
                    null,
                    () =>
                    {
                        var g = GuessType(a.Txt("category"));
                        if (g != "") target["type"] = g;
                        var m = $"{a.Txt("manufacturer")} {a.Txt("model")}".Trim();
                        if (m == "") m = a.Txt("name");
                        if (m != "") target["make_model"] = m;
                        if (a.Txt("serial") != "") target["serial"] = a.Txt("serial");
                        if (a.Txt("tag") != "") target["tag"] = a.Txt("tag");
                        CloseDrawer();
                        Redraw();
                    }));
            }, 460);
            return "";
        }, 440);
    }

    async Task Submit(int id)
    {
        if (_busy) return;
        _busy = true; Redraw();
        var ansArr = new JsonArray();
        foreach (var a in _ans) ansArr.Add(a.DeepClone());
        var exArr = new JsonArray();
        foreach (var x in _extra) exArr.Add(x.DeepClone());
        var ok = await Do($"/api/asset-confirm/{id}/submit", new JsonObject
        {
            ["items"] = ansArr,
            ["extra"] = exArr,
            ["comment"] = _meta.Txt("comment"),
            ["location"] = _meta.Txt("location"),
        }, "Thank you — IT has your answers");
        _busy = false;
        if (!ok) Redraw();
    }
}

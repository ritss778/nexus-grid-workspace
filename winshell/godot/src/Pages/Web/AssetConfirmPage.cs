// Asset confirmation (web: pages/AssetConfirm.tsx): IT sends equipment forms to people, reviews answers and updates Snipe-IT.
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

[Route("/asset-confirm", Area = "feature:asset_confirm")]
public partial class AssetConfirmPage : Live
{
    protected override string Title => "Asset confirmation";
    protected override string HeadIcon => "lucide:clipboard-check";

    static readonly Dictionary<string, string> StTone = new()
    {
        ["sent"] = "info", ["submitted"] = "warn", ["reviewed"] = "ok",
    };
    static readonly Dictionary<string, string> StLabel = new()
    {
        ["sent"] = "waiting for them", ["submitted"] = "to review", ["reviewed"] = "done",
    };
    static readonly Dictionary<string, (string label, string tone)> HaveMap = new()
    {
        ["yes"] = ("Have it", "ok"),
        ["no"] = ("Don't have it", "crit"),
        ["different"] = ("Details differ", "warn"),
    };

    string _st = "submitted", _q = "";
    int _deciding, _reminding;
    bool _openedFromQuery;

    protected override async Task Load()
    {
        await Task.WhenAll(
            Get("d", "/api/asset-confirm"),
            Get("ir", "/api/item-requests?status=pending", true));
        if (!_openedFromQuery)
        {
            _openedFromQuery = true;
            if (int.TryParse(Q("review"), out var rid) && rid > 0)
                _ = OpenReview(rid, D["d"].IsOn("can_edit"));
            else if (Q("to") is { Length: > 0 } to)
                OpenSendForm(to);
        }
    }

    protected override void View(U u)
    {
        var d = D["d"];
        bool canEdit = d.IsOn("can_edit");
        var reqs = d.Rows("requests");
        var itemReqs = D.GetValueOrDefault("ir").Rows("requests");

        u.Header("Asset confirmation",
            "Ask people to confirm the IT equipment they hold · review their answers and update Snipe-IT",
            "lucide:clipboard-check",
            canEdit ? U.Primary("Send a form", () => OpenSendForm(""), "lucide:send") : null);

        if (itemReqs.Count > 0)
        {
            u.Panel("Profile equipment, SIM & software changes", $"{itemReqs.Count} pending", p =>
            {
                p.Items(itemReqs, (i, ir) =>
                {
                    int id = ir.Num("id");
                    var pl = ir["payload"];
                    var title = pl.Txt("title", pl.Txt("make_model", pl.Txt("number", pl.Txt("license", pl.Txt("tag", ir.Txt("category"))))));
                    var sn = pl?["snipe"];
                    var snipeNote = sn != null
                        ? $"Snipe-IT record: {Fmt.Join(sn.Txt("tag"), sn.Txt("name"), sn.Txt("serial") is { Length: > 0 } s ? $"S/N {s}" : "")} — {(sn.Txt("assigned") is { Length: > 0 } a ? $"with {a}" : "free")}"
                        : "";
                    var sub = Fmt.Join(
                        ir.Txt("category"),
                        ir.Txt("action"),
                        pl.Txt("serial") is { Length: > 0 } ps ? $"S/N {ps}" : "",
                        pl.Txt("tag") is { Length: > 0 } pt ? $"Tag {pt}" : "",
                        pl.Txt("number"),
                        pl.Txt("license"),
                        pl.Txt("note"),
                        snipeNote,
                        $"requested {Fmt.Ago(ir.Txt("created_at"))}");
                    var who = ir.Txt("name", ir.Txt("username"));
                    bool hasSnipe = pl.Num("snipe_id") > 0;

                    i.Item($"{who} · {title}", sub, null, () => Go?.Invoke("/people/" + Uri.EscapeDataString(ir.Txt("username"))),
                        canEdit && hasSnipe ? U.Small("Approve & assign", () => _ = DecideItemReq(id, "approved", true), "", "primary") : null,
                        canEdit ? U.Small("Approve", () => _ = DecideItemReq(id, "approved", false), "", "primary") : null,
                        canEdit ? U.Small("Decline", () => _ = DecideItemReq(id, "rejected", false), "", "danger") : null);
                });
            });
        }

        int Count(string s) => reqs.Count(r => r.Txt("status") == s);
        int missingTot = reqs.Sum(r => r.Num("missing"));
        int extraTot = reqs.Sum(r => r.Num("extra"));

        u.Tiles(new Control[]
        {
            AcKpiTile("To review", Count("submitted").ToString(), "answers to check", "warn", _st == "submitted", () => { _st = "submitted"; Redraw(); }),
            AcKpiTile("Waiting for answers", Count("sent").ToString(), "people yet to reply", "info", _st == "sent", () => { _st = "sent"; Redraw(); }),
            AcKpiTile("Done", Count("reviewed").ToString(), "updated in Snipe-IT", "ok", _st == "reviewed", () => { _st = "reviewed"; Redraw(); }),
            AcKpiTile("Reported missing", missingTot.ToString(), $"{extraTot} extra item(s) reported", "", false, null),
        }, 160);

        var batches = reqs.GroupBy(r => r.Txt("batch")).Take(6).Select(g => g.ToList()).ToList();
        if (batches.Count > 0)
        {
            u.Panel("Replies per round", "share of people who answered", p =>
            {
                p.Bars(batches.Select(b =>
                {
                    var key = b[0].Txt("batch");
                    var date = key.Length >= 8 ? $"{key.Substring(6, 2)}/{key.Substring(4, 2)}/{key.Substring(0, 4)}" : key;
                    int done = b.Count(r => r.Txt("status") != "sent");
                    double pct = b.Count == 0 ? 0 : (double)done / b.Count * 100;
                    return ($"{date} · {b.Count} people", pct, $"{done} of {b.Count}");
                }).ToList(), "ok");
            });
        }

        var ql = _q.Trim().ToLowerInvariant();
        var shown = reqs.Where(r =>
            (_st == "all" || r.Txt("status") == _st) &&
            (ql == "" || $"{r.Txt("name")} {r.Txt("username")}".ToLowerInvariant().Contains(ql))).ToList();

        u.Panel("Confirmation forms", $"{shown.Count}", p =>
        {
            var sb = p.Search("q", "Search people…", _q, s => { _q = s; Redraw(); }, 220);
            sb.SizeFlagsHorizontal = SizeFlags.ExpandFill;
            p.Bar(sb,
                U.Seg(_st, s => { _st = s; Redraw(); },
                    ("submitted", "To review"),
                    ("sent", "Waiting"),
                    ("reviewed", "Done"),
                    ("all", "All")));
            p.Items(shown, (i, r) =>
            {
                int id = r.Num("id"), cnt = r.Num("count"), miss = r.Num("missing"), diff = r.Num("different"), ext = r.Num("extra");
                var st = r.Txt("status");
                var sub = Fmt.Join(
                    r.Txt("username"),
                    $"sent {Fmt.Ago(r.Txt("created_at"))} by {r.Txt("created_by")}",
                    r.Txt("due") is { Length: > 0 } due ? $"due {due}" : "");
                i.Item(r.Txt("name"), sub, U.Face(r.Txt("name"), r.Txt("username"), 34),
                    () => _ = OpenReview(id, canEdit),
                    cnt > 0 ? U.Badge($"{cnt} listed") : null,
                    miss > 0 ? U.Badge($"{miss} not with them", "crit") : null,
                    diff > 0 ? U.Badge($"{diff} differ", "warn") : null,
                    ext > 0 ? U.Badge($"{ext} extra", "warn") : null,
                    U.Badge(StLabel.GetValueOrDefault(st, st), StTone.GetValueOrDefault(st, "")),
                    st == "sent" && canEdit ? U.Icon("lucide:bell", "Send a reminder", () => { if (_reminding != id) _ = SendReminder(id); }, 30) : null);
            }, "Nothing here.");
        });
    }

    async Task DecideItemReq(int id, string decision, bool checkoutSnipe)
    {
        if (_deciding != 0) return;
        _deciding = id;
        await Do($"/api/item-requests/{id}/decide", new JsonObject { ["decision"] = decision, ["checkout_snipe"] = checkoutSnipe }, $"Request {decision}");
        _deciding = 0;
    }

    async Task SendReminder(int id)
    {
        _reminding = id;
        await Do($"/api/asset-confirm/{id}/remind", new JsonObject(), "Reminder sent", "POST", false);
        _reminding = 0;
    }

    static Control AcKpiTile(string label, string value, string hint, string tone, bool active, Action? click)
    {
        var tc = U.Tone(tone);
        var bg = active && tc is Color ac ? Tokens.Mix(P.Glass, ac, 0.16f) : tc is Color c ? Tokens.Mix(P.Glass, c, 0.06f) : P.Glass;
        var bd = active && tc is Color ab ? ab : tc is Color b ? Tokens.With(b, 0.34f) : P.Line;
        var v = K.V(3);
        v.AddChild(K.Text(label, 12, P.Muted, 600).Ellipsis());
        v.AddChild(K.Text(value, 24, tc is Color fc ? Tokens.Mix(fc, P.Text, 0.25f) : P.Text, 700).Ellipsis());
        if (hint != "") v.AddChild(K.Text(hint, 11.5f, P.Muted).Ellipsis());
        var h = new Hit
        {
            Normal = K.Box(bg, 12, bd, 1, 14, 12),
            Hover = click == null ? null : K.Box(tc is Color hc ? Tokens.Mix(P.Glass, hc, 0.12f) : P.CardSoft, 12, tc ?? P.LineHi, 1, 14, 12),
            Click = click,
        };
        if (click == null) h.MouseDefaultCursorShape = CursorShape.Arrow;
        h.AddChild(v);
        return h;
    }

    void OpenSendForm(string initial)
    {
        var due0 = Fmt.Iso(DateTime.Today.AddDays(7));
        const string defMsg = "IT is updating the equipment register. Please check the list below, tick what you have with you, and add anything that is missing (laptop, phone, monitor, headset, dock…).";
        var state = new JsonObject
        {
            ["message"] = defMsg,
            ["due"] = due0,
            ["everyone"] = false,
            ["users"] = initial != "" ? new JsonArray(initial) : new JsonArray(),
        };
        var pickedGroups = new List<(string key, string label)>();
        var groupQuery = "";
        var groupHits = new List<(string key, string label, string sub)>();
        bool busy = false;
        string formErr = "";
        Action redraw = () => { };

        async Task SearchGroups(string q)
        {
            if (q.Trim().Length < 2) { groupHits.Clear(); redraw(); return; }
            var (res, err, _) = await Api.Call("GET", $"/api/directory/search?kind=group&limit=10&q={Uri.EscapeDataString(q.Trim())}");
            if (err != "" || res == null) { groupHits.Clear(); redraw(); return; }
            var arr = res as JsonArray ?? res.List("items");
            groupHits = arr
                .Where(x => x != null && !pickedGroups.Any(pg => pg.key == x.Txt("key")))
                .Select(x => (x!.Txt("key"), x.Txt("label", x.Txt("key")), x.Txt("sub")))
                .Take(8)
                .ToList();
            redraw();
        }

        async Task SendNow()
        {
            if (busy) return;
            var users = new JsonArray();
            foreach (var u in state.List("users"))
                if (u != null) users.Add(u.DeepClone());
            var groups = new JsonArray(pickedGroups.Select(g => (JsonNode)g.key).ToArray());
            bool everyone = state.IsOn("everyone");
            if (users.Count == 0 && groups.Count == 0 && !everyone)
            {
                formErr = "Pick at least one person, group, or Everyone.";
                redraw();
                return;
            }
            busy = true; formErr = ""; redraw();
            var (res, err, _) = await Api.Call("POST", "/api/asset-confirm/send", new JsonObject
            {
                ["usernames"] = users,
                ["groups"] = groups,
                ["everyone"] = everyone,
                ["message"] = state.Txt("message"),
                ["due"] = state.Txt("due"),
            });
            busy = false;
            if (err != "") { formErr = err; redraw(); return; }
            Overlay.I.Toast($"Form sent to {res.Num("sent")} people");
            _st = "sent";
            CloseDrawer();
            _ = Reload();
        }

        redraw = Drawer("Send an asset confirmation form", "Pick people, AD groups, or everyone", u =>
        {
            u.Fields(state, F.People("users", "People", "Type a name…"));

            u.Add(RequestsPage.SectionHeading("Groups"));
            if (pickedGroups.Count > 0)
            {
                var chips = new HFlowContainer { MouseFilter = MouseFilterEnum.Ignore };
                chips.AddThemeConstantOverride("h_separation", 6);
                chips.AddThemeConstantOverride("v_separation", 6);
                foreach (var g in pickedGroups)
                {
                    var grp = g;
                    var chip = new Hit
                    {
                        Normal = K.Box(Tokens.With(P.Accent, 0.14f), 999, Tokens.With(P.Accent, 0.4f)),
                        Hover = K.Box(Tokens.With(P.Crit, 0.16f), 999, Tokens.With(P.Crit, 0.4f)),
                        Tip = "Remove group",
                        Click = () => { pickedGroups.RemoveAll(x => x.key == grp.key); redraw(); },
                    };
                    var cr = K.H(6);
                    var dot = new Panel { MouseFilter = MouseFilterEnum.Ignore, CustomMinimumSize = new Vector2(7, 7), SizeFlagsVertical = SizeFlags.ShrinkCenter };
                    dot.AddThemeStyleboxOverride("panel", K.Box(P.Accent, 4));
                    cr.AddChild(dot);
                    cr.AddChild(K.Text(grp.label, 12.5f, P.Text, 600));
                    cr.AddChild(Icons.Rect("lucide:x", 11, P.Muted));
                    chip.AddChild(K.Pad(9, 4, 8, 4, cr));
                    chips.AddChild(chip);
                }
                u.Add(chips);
            }

            var grpEdit = Form.Box(new Field1("Search AD groups (e.g. Sales_Users)…", 13.5f, groupQuery));
            grpEdit.TextChanged += s => { groupQuery = s; };
            grpEdit.TextSubmitted += s => { _ = SearchGroups(s); };
            var grpSearchRow = K.H(8);
            grpSearchRow.AddChild(grpEdit);
            grpSearchRow.AddChild(U.Small("Find", () => _ = SearchGroups(groupQuery), "lucide:search"));
            u.Add(grpSearchRow);

            if (groupHits.Count > 0)
            {
                foreach (var hit in groupHits)
                {
                    var hItem = hit;
                    u.Item(hItem.label, hItem.sub != "" ? hItem.sub : hItem.key,
                        Icons.Rect("lucide:users", 15, P.Accent),
                        () =>
                        {
                            if (!pickedGroups.Any(x => x.key == hItem.key))
                                pickedGroups.Add((hItem.key, hItem.label));
                            groupQuery = "";
                            groupHits.Clear();
                            redraw();
                        });
                }
            }

            u.Fields(state,
                F.Check("everyone", "Everyone with an AD account", state.IsOn("everyone")),
                F.Area("message", "Message", state.Txt("message")),
                F.Date("due", "Reply by", state.Txt("due")));
            u.Faint("Each person gets a notification and a form listing what Snipe-IT shows under their name. When they answer, you get a notification and a pop-up to update the inventory.");
            if (formErr != "") u.Note(formErr, "crit");
        }, 560,
        U.Btn("Cancel", CloseDrawer),
        U.Primary(busy ? "Collecting their items from Snipe-IT…" : "Send", () => _ = SendNow(), "lucide:send", !busy));
    }

    async Task OpenReview(int id, bool canEdit)
    {
        var (r, err, _) = await Api.Call("GET", $"/api/asset-confirm/{id}");
        if (err != "" || r == null) { Overlay.I.Toast(err != "" ? err : "Could not load form.", true); return; }

        var ops = new Dictionary<string, JsonObject>();
        var found = new Dictionary<int, List<JsonNode>>();
        var noteState = new JsonObject { ["note"] = "" };
        var resp = r["response"];
        var items = resp.Rows("items");
        var extra = resp.Rows("extra");
        var rName = r.Txt("name");
        var rUser = r.Txt("username");
        var rSt = r.Txt("status");

        for (int i = 0; i < items.Count; i++)
        {
            var it = items[i];
            if (it.Txt("kind") != "asset" || it.Num("id") == 0) continue;
            var have = it.Txt("have");
            ops["i" + i] = have == "yes"
                ? new JsonObject { ["op"] = "audit", ["id"] = it.Num("id") }
                : have == "no"
                    ? new JsonObject { ["op"] = "checkin", ["id"] = it.Num("id") }
                    : new JsonObject
                    {
                        ["op"] = "note_add",
                        ["id"] = it.Num("id"),
                        ["note"] = $"{rName} says: {it.Txt("note", "details differ")}" + (it.Txt("serial") is { Length: > 0 } sn ? $" (serial they see: {sn})" : ""),
                    };
        }

        Action redraw = () => { };
        bool busy = false;

        async Task Apply()
        {
            if (busy) return;
            busy = true;
            var opsArr = new JsonArray();
            foreach (var o in ops.Values)
                if (o.Txt("op") != "skip") opsArr.Add(o.DeepClone());
            var ok = await Do($"/api/asset-confirm/{id}/review", new JsonObject { ["ops"] = opsArr, ["note"] = noteState.Txt("note") }, "");
            busy = false;
            if (!ok) return;
            var results = LastReply.Rows("results");
            var bad = results.Where(x => !x.IsOn("ok")).ToList();
            Overlay.I.Toast(bad.Count > 0
                ? $"{results.Count - bad.Count} updated, {bad.Count} failed: {bad[0].Txt("error")}"
                : $"Snipe-IT updated ({results.Count} change(s))", bad.Count > 0);
            CloseDrawer();
        }

        var foot = new List<Control>();
        if (canEdit && rSt == "submitted")
        {
            foot.Add(U.Btn("Later", CloseDrawer));
            foot.Add(U.Primary($"Update inventory", () => _ = Apply(), "lucide:check"));
        }
        else foot.Add(U.Btn("Close", CloseDrawer));

        redraw = Drawer($"{rName} · {StLabel.GetValueOrDefault(rSt, rSt)}",
            Fmt.Join(rUser, $"sent {Fmt.Ago(r.Txt("created_at"))} by {r.Txt("created_by")}",
                r.Txt("submitted_at") is { Length: > 0 } sa ? $"answered {Fmt.Ago(sa)}" : "not answered yet",
                r.Txt("reviewed_at") is { Length: > 0 } ra ? $"reviewed by {r.Txt("reviewed_by")} {Fmt.Ago(ra)}" : ""),
            u =>
            {
                if (rSt == "sent")
                {
                    u.Empty($"They haven't answered yet. {r["expected"].Rows("items").Count} item(s) were listed for them.");
                    return;
                }
                if (resp.Txt("comment") is { Length: > 0 } cm)
                    u.Note($"“{cm}”" + (resp.Txt("location") is { Length: > 0 } loc ? $" — works at {loc}" : ""), "info");

                u.Add(RequestsPage.SectionHeading($"Listed in Snipe-IT ({items.Count})"));
                if (items.Count == 0) u.Faint("Nothing was listed under their name.");
                for (int i = 0; i < items.Count; i++)
                {
                    int idx = i;
                    var k = "i" + idx;
                    var it = items[idx];
                    var have = it.Txt("have");
                    (string label, string tone) hm = HaveMap.GetValueOrDefault(have, (have, ""));
                    var curOp = ops.TryGetValue(k, out var opObj) ? opObj.Txt("op", "skip") : "skip";
                    u.Add(u.Card(c =>
                    {
                        c.Bar(U.T(it.Txt("name"), 13.5f, 600), U.Badge(hm.label, hm.tone));
                        c.Faint(Fmt.Join(it.Txt("tag"), it.Txt("serial") is { Length: > 0 } sn ? $"S/N {sn}" : "", it.Txt("kind") != "asset" ? it.Txt("kind") : ""));
                        if (it.Txt("note") is { Length: > 0 } nt) c.Text($"“{nt}”", 12.5f);
                        if (canEdit && rSt == "submitted" && it.Txt("kind") == "asset")
                        {
                            c.Add(U.Select(curOp, new[]
                            {
                                ("audit", "Mark audited (confirmed)"),
                                ("checkin", "Check it in (not with them)"),
                                ("note_add", "Add their note to the asset"),
                                ("skip", "Leave as is"),
                            }, newOp =>
                            {
                                ops[k] = new JsonObject
                                {
                                    ["id"] = it.Num("id"),
                                    ["op"] = newOp,
                                    ["note"] = opObj?.Txt("note") ?? $"{rName} says: {it.Txt("note")}",
                                };
                                redraw();
                            }, 240));
                        }
                    }));
                }

                if (extra.Count > 0)
                {
                    u.Add(RequestsPage.SectionHeading($"Also with them (not listed) ({extra.Count})"));
                    for (int i = 0; i < extra.Count; i++)
                    {
                        int idx = i;
                        var k = "x" + idx;
                        var x = extra[idx];
                        var searchQ = x.Txt("tag") is { Length: > 0 } tg ? tg : x.Txt("serial") is { Length: > 0 } sn ? sn : x.Txt("make_model");
                        u.Add(u.Card(c =>
                        {
                            c.Text($"{x.Txt("type", "Item")} {x.Txt("make_model")}", 13.5f, 600);
                            c.Faint(Fmt.Join(x.Txt("tag") is { Length: > 0 } t2 ? $"tag {t2}" : "", x.Txt("serial") is { Length: > 0 } s2 ? $"S/N {s2}" : "", x.Txt("note")));
                            if (canEdit && rSt == "submitted")
                            {
                                c.Row(U.Small("Find in Snipe-IT", async () =>
                                {
                                    if (searchQ.Trim() == "") return;
                                    var (lk, lkErr, _) = await Api.Call("GET", $"/api/asset-confirm-lookup?q={Uri.EscapeDataString(searchQ)}");
                                    if (lkErr != "") { Overlay.I.Toast(lkErr, true); return; }
                                    found[idx] = lk.Rows("assets");
                                    redraw();
                                }, "lucide:search"));
                                if (found.TryGetValue(idx, out var hits))
                                {
                                    if (hits.Count == 0) c.Faint("Not found — add it in Snipe-IT, then search again.");
                                    else
                                    {
                                        var pickedId = ops.TryGetValue(k, out var ox) ? ox.Txt("id") : "";
                                        c.Add(U.Chips(pickedId, aidStr =>
                                        {
                                            if (int.TryParse(aidStr, out var aid))
                                                ops[k] = new JsonObject { ["op"] = "checkout_user", ["id"] = aid, ["username"] = rUser };
                                            redraw();
                                        }, hits.Select(a => (a.Txt("id"), $"{a.Txt("tag")} · {a.Txt("name", a.Txt("model"))}" + (a.Txt("assigned") is { Length: > 0 } ag ? $" (now: {ag})" : "")))));
                                    }
                                }
                                if (ops.ContainsKey(k)) c.Note($"→ will be checked out to {rName}", "ok");
                            }
                        }));
                    }
                }

                if (canEdit && rSt == "submitted")
                    u.Fields(noteState, F.Text("note", "Review note (kept with the form)", noteState.Txt("note")));

                var revOps = r["review"].Rows("ops");
                if (revOps.Count > 0)
                {
                    u.Add(RequestsPage.SectionHeading("What was changed"));
                    foreach (var o in revOps)
                        u.Text($"{(o.IsOn("ok") ? "✓" : "✗")} {o.Txt("op")} #{o.Txt("id")}" + (o.Txt("error") is { Length: > 0 } er ? $" — {er}" : ""), 12.5f);
                }
            }, 680, foot.ToArray());
    }
}

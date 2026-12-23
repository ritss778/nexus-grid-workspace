// Link devices wizard (web: components/assets/LinkWizard.tsx): match unlinked Windows/Android devices to Snipe-IT companies.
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

public partial class ItAssetsPage
{
    static string LwId(JsonNode it) => $"{it.Txt("kind")}:{it.Txt("key")}";
    static string LwBucket(JsonNode it)
    {
        if (it.IsOn("ignored")) return "hidden";
        if (it.Txt("problem") != "") return "problem";
        return it.Txt("confidence") switch
        {
            "strong" or "likely" => "ready",
            "weak" or "conflict" => "check",
            _ => "none",
        };
    }
    static (string tone, string label) LwConf(string c) => c switch
    {
        "strong" => ("ok", "Strong match"),
        "likely" => ("info", "Likely"),
        "weak" => ("warn", "Weak"),
        "conflict" => ("crit", "Conflicting"),
        _ => ("", "No suggestion"),
    };

    async Task OpenLinkWizard()
    {
        bool loading = true, linking = false;
        string loadErr = "", bucket = "ready", osFilter = "all", q = "", busyKey = "", undoing = "";
        int progDone = 0, progTotal = 0;
        List<JsonNode> items = new(), companies = new(), batches = new();
        JsonObject errors = new();
        var picked = new HashSet<string>();
        var chosen = new Dictionary<string, string>();
        var rowErrs = new Dictionary<string, string>();
        Action redraw = () => { };

        string CoName(string id) => companies.FirstOrDefault(c => c.Txt("id") == id)?.Txt("name") ?? "";

        async Task LoadUnlinked(bool resetChoices)
        {
            loading = true; loadErr = ""; redraw();
            var (r, err, _) = await Api.Call("GET", "/api/assets/unlinked");
            loading = false;
            if (err != "") { loadErr = err; redraw(); return; }
            items = r.Rows("items");
            companies = r.Rows("companies");
            batches = r.Rows("batches");
            errors = r?["errors"] as JsonObject ?? new JsonObject();
            if (resetChoices) { chosen.Clear(); picked.Clear(); rowErrs.Clear(); }
            foreach (var it in items)
            {
                var id = LwId(it);
                if (!chosen.ContainsKey(id) && it.Txt("confidence") is "strong" or "likely" && it["suggest"] != null)
                    chosen[id] = it.Txt("suggest");
            }
            redraw();
        }

        async Task ToggleIgnore(JsonNode it)
        {
            var id = LwId(it);
            bool nextOn = !it.IsOn("ignored");
            busyKey = id; redraw();
            var (_, err, _) = await Api.Call("POST", "/api/assets/unlinked/ignore", new JsonObject
            {
                ["kind"] = it.Txt("kind"),
                ["key"] = it.Txt("key"),
                ["on"] = nextOn,
            });
            busyKey = "";
            if (err != "") { Overlay.I.Toast(err, true); redraw(); return; }
            it["ignored"] = nextOn;
            if (nextOn) picked.Remove(id);
            Overlay.I.Toast(nextOn ? "Device hidden." : "Device shown again.");
            redraw();
        }

        async Task ExecuteLink(List<JsonNode> tickedItems)
        {
            linking = true;
            foreach (var it in tickedItems) rowErrs.Remove(LwId(it));
            var queue = tickedItems.Select(it => new JsonObject
            {
                ["kind"] = it.Txt("kind"),
                ["key"] = it.Txt("key"),
                ["company_id"] = int.Parse(chosen[LwId(it)]),
            }).ToList();
            progTotal = queue.Count;
            progDone = 0;
            redraw();

            int okCount = 0, failCount = 0;
            var okIds = new HashSet<string>();
            for (int i = 0; i < queue.Count; i += 15)
            {
                var chunk = queue.Skip(i).Take(15).ToList();
                var arr = new JsonArray(chunk.Select(x => (JsonNode)x).ToArray());
                var (res, err, _) = await Api.Call("POST", "/api/assets/unlinked/link", new JsonObject { ["items"] = arr });
                if (err != "")
                {
                    foreach (var c in chunk) { failCount++; rowErrs[LwId(c)] = err; }
                }
                else
                {
                    foreach (var r in res.Rows("results"))
                    {
                        var rid = LwId(r);
                        if (r.IsOn("ok")) { okCount++; okIds.Add(rid); }
                        else { failCount++; rowErrs[rid] = r.Txt("error", "Failed to link device."); }
                    }
                }
                progDone = Math.Min(progTotal, i + chunk.Count);
                redraw();
            }

            if (okIds.Count > 0)
            {
                items.RemoveAll(it => okIds.Contains(LwId(it)));
                foreach (var id in okIds) picked.Remove(id);
            }
            linking = false;
            if (okCount > 0)
            {
                Overlay.I.Toast(failCount > 0 ? $"Linked {okCount}. {failCount} failed." : $"Linked {okCount} device{(okCount == 1 ? "" : "s")}.");
                await RefreshKinds("hardware", "overview");
                var (latest, le, _) = await Api.Call("GET", "/api/assets/unlinked");
                if (le == "") batches = latest.Rows("batches");
            }
            else if (failCount > 0)
            {
                Overlay.I.Toast($"Couldn't link {failCount} device{(failCount == 1 ? "" : "s")}.", true);
            }
            redraw();
        }

        redraw = Drawer("Link devices", "These devices are managed but not in the asset register, so only admins see them. Choose the company each one belongs to.", u =>
        {
            if (errors.Count > 0)
                u.Note(string.Join(" · ", errors.Select(kv => $"{kv.Key}: {kv.Value?.ToString()}")), "crit");

            if (loading) { u.Faint("Loading…"); return; }
            if (loadErr != "") { u.Empty("Couldn't load devices", loadErr, "lucide:triangle-alert", U.Small("Retry", () => _ = LoadUnlinked(true))); return; }

            var counts = new Dictionary<string, int> { ["ready"] = 0, ["check"] = 0, ["none"] = 0, ["problem"] = 0, ["hidden"] = 0 };
            foreach (var it in items) counts[LwBucket(it)]++;

            u.Row(U.Chips(bucket, b => { bucket = b; picked.Clear(); redraw(); }, new[]
            {
                ("ready", $"Ready ({counts["ready"]})"),
                ("check", $"Check ({counts["check"]})"),
                ("none", $"No suggestion ({counts["none"]})"),
                ("problem", $"Can't link ({counts["problem"]})"),
                ("hidden", $"Hidden ({counts["hidden"]})"),
            }));

            u.Bar(
                u.Search("lw-q", "Search name, serial, model, user…", q, s => { q = s; picked.Clear(); redraw(); }, 280, 0.15),
                U.Seg(osFilter, k => { osFilter = k; picked.Clear(); redraw(); }, ("all", "All"), ("windows", "Windows"), ("android", "Android")),
                U.Small("Refresh", () => _ = LoadUnlinked(false), "lucide:refresh-cw"));

            var sTerm = q.Trim().ToLowerInvariant();
            var filtered = items.Where(it =>
            {
                if (LwBucket(it) != bucket) return false;
                if (osFilter != "all" && it.Txt("kind") != osFilter) return false;
                if (sTerm != "" && !$"{it.Txt("name")} {it.Txt("serial")} {it.Txt("model")} {it.Txt("user")}".ToLowerInvariant().Contains(sTerm)) return false;
                return true;
            }).ToList();

            var ticked = items.Where(it => !it.IsOn("ignored") && it.Txt("problem") == "" && picked.Contains(LwId(it))).ToList();
            bool missingCo = ticked.Any(it => !chosen.TryGetValue(LwId(it), out var cv) || cv == "");
            var strongSel = items.Where(it => !it.IsOn("ignored") && it.Txt("problem") == "" && it.Txt("confidence") == "strong").ToList();
            var coOpts = WithEmpty(companies.Select(c => (c.Txt("id"), c.Txt("name"))).ToList(), "Choose company…");

            if (bucket is not ("hidden" or "problem"))
            {
                u.Row(
                    U.Btn($"Select all strong ({strongSel.Count})", () => { foreach (var x in strongSel) picked.Add(LwId(x)); redraw(); }, "", "sm", strongSel.Count > 0 && !linking),
                    ticked.Count > 0 ? U.Select("", WithEmpty(companies.Select(c => (c.Txt("id"), c.Txt("name"))).ToList(), "Set company for selected…"), val =>
                    {
                        if (val == "") return;
                        foreach (var x in ticked) chosen[LwId(x)] = val;
                        redraw();
                    }, 220) : null,
                    ticked.Count > 0 ? U.Small("Clear selection", () => { picked.Clear(); redraw(); }) : null);
            }

            if (linking) u.Progress($"Linking {progDone} of {progTotal}…", progTotal > 0 ? progDone * 100.0 / progTotal : 0);

            if (filtered.Count == 0) u.Empty("No devices in this view.", "", "lucide:inbox");
            else
            {
                foreach (var it in filtered)
                {
                    var item = it;
                    var id = LwId(item);
                    bool canPick = item.Txt("problem") == "" && !item.IsOn("ignored");
                    bool isTicked = canPick && picked.Contains(id);
                    var (tone, confLabel) = LwConf(item.Txt("confidence"));
                    var curCo = chosen.GetValueOrDefault(id, "");
                    var sugId = item.Txt("suggest");
                    var sugName = CoName(sugId);

                    u.Add(u.Card(c =>
                    {
                        c.Row(
                            canPick ? U.Btn(isTicked ? "☑" : "☐", () => { if (!picked.Remove(id)) picked.Add(id); redraw(); }, "", "sm", !linking) : null,
                            U.Dot(item.IsOn("online") ? "ok" : "", 8),
                            U.T(item.Txt("name", "—"), 13.5f, 650),
                            U.Badge(confLabel, tone),
                            U.Badge(item.Txt("kind") == "windows" ? "Windows" : "Android"),
                            item.IsOn("virtual") ? U.Badge("Virtual") : null);
                        c.Faint(Fmt.Join($"Model: {item.Txt("model", "—")}", $"Serial: {item.Txt("serial", "—")}",
                            item.Txt("user") != "" ? $"User: {item.Txt("user")}" : "",
                            item["seen"] != null ? $"Seen: {Fmt.When(item.Txt("seen"))}" : ""));
                        foreach (var r in item.Rows("reasons"))
                            c.Faint($"• {r.Txt("why")} → {r.Txt("company")}");
                        if (item.Txt("problem") is { Length: > 0 } prob) c.Note(prob, "warn");
                        if (rowErrs.TryGetValue(id, out var re) && re != "") c.Note(re, "crit");
                        c.Row(
                            canPick ? U.Select(curCo, coOpts, val => { chosen[id] = val; redraw(); }, 200) : null,
                            canPick && item.Txt("confidence") == "weak" && sugName != "" && curCo != sugId
                                ? U.Small($"Use suggestion: {sugName}", () => { chosen[id] = sugId; redraw(); })
                                : null,
                            U.Btn(item.IsOn("ignored") ? "Show again" : "Hide", () => _ = ToggleIgnore(item), "", "sm", busyKey != id && !linking));
                    }));
                }
            }

            if (batches.Count > 0)
            {
                u.Panel("Recent", "", p =>
                {
                    p.Items(batches, (i, b) =>
                    {
                        var bid = b.Txt("id");
                        int cnt = b.Num("count");
                        var by = b.Txt("by", "—");
                        i.Item($"{cnt} device{(cnt == 1 ? "" : "s")} linked", Fmt.Join(Fmt.When(b.Txt("at")), by), null, null,
                            U.Btn(undoing == bid ? "Undoing…" : "Undo", () => Ask("Undo this batch?",
                                $"Undo {cnt} device{(cnt == 1 ? "" : "s")} linked by {by}? Devices already assigned to someone will be kept.", "Undo", async () =>
                                {
                                    undoing = bid; redraw();
                                    var (res, err, _) = await Api.Call("POST", "/api/assets/unlinked/undo", new JsonObject { ["batch"] = bid });
                                    undoing = "";
                                    if (err != "") Overlay.I.Toast(err, true);
                                    else
                                    {
                                        Overlay.I.Toast($"Removed {res.Num("removed")}, kept {res.List("kept").Count}. Kept devices are already assigned.");
                                        await LoadUnlinked(false);
                                        await RefreshKinds("hardware", "overview");
                                    }
                                    redraw();
                                }), "", "sm", undoing != bid && !linking));
                    });
                });
            }

            u.Row(
                U.M(ticked.Count > 0
                    ? (missingCo ? $"{ticked.Count} selected — choose a company for every selected device." : $"{ticked.Count} selected.")
                    : "Select devices to link.", 12.5f),
                U.Btn("Close", CloseDrawer, "", "", !linking),
                U.Primary(linking ? "Linking…" : $"Link {ticked.Count} device{(ticked.Count == 1 ? "" : "s")}", () =>
                {
                    var perCo = ticked.GroupBy(it => CoName(chosen[LwId(it)]) is { Length: > 0 } nm ? nm : $"Company {chosen[LwId(it)]}")
                        .Select(g => $"{g.Key}: {g.Count()}");
                    Ask($"Link {ticked.Count} device{(ticked.Count == 1 ? "" : "s")}?",
                        $"This decides which division can see them.\n\n{string.Join("\n", perCo)}",
                        "Link devices", () => ExecuteLink(ticked), false);
                }, "lucide:link", !linking && ticked.Count > 0 && !missingCo));
        }, 820);

        await LoadUnlinked(true);
    }
}

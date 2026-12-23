// AdminPage: Access groups (/manage/access, web: pages/admin/AccessGroups.tsx).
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

public partial class AdminPage
{
    static readonly Dictionary<string, (string title, string desc)> TierInfo = new()
    {
        ["read"] = ("Read only", "Open and look — no changes"),
        ["modify"] = ("Interact", "Everyday actions and changes — delete, wipe, reboot and power-off blocked"),
        ["full"] = ("Modify", "Everything, including delete, wipe, reboot and power off"),
    };

    JsonNode? _agData;
    string _agErr = "", _agQ = "", _agSec = "all", _agOpen = "", _agBusyText = "";
    int _agDone, _agTotal;
    bool _agLoaded, _agBusy;
    string _agAddQ = "";
    List<JsonNode> _agAddHits = new();

    static string TierName(JsonNode g, int count)
    {
        var lv = g.Txt("level");
        if (count == 1) return lv == "full" ? "Access (full)" : "Access";
        return TierInfo.TryGetValue(lv, out var t) ? t.title : lv;
    }

    async Task LoadAccessGroups()
    {
        _agErr = "";
        var (d, err, _) = await Api.Call("GET", "/api/access-groups");
        if (err != "") _agErr = err;
        else _agData = d;
        _agLoaded = true;
    }

    async Task<(JsonNode? data, string err, int status)> AdCallWithUnlock(string route, JsonObject body)
    {
        var res = await Api.Call("POST", $"/api/console/ad/{route}", body);
        if (res.status != 423) return res;
        Overlay.I.Toast("Unlock Active Directory first (open AD Manager or unlock in the browser).", true);
        return res;
    }

    async Task ResyncAccessGroups()
    {
        await Api.Call("POST", "/api/admin/sync", new JsonObject());
        await Api.Call("POST", "/api/access-groups/rules", new JsonObject());
        await LoadAccessGroups();
        Redraw();
    }

    async Task CreateMissingGroups()
    {
        if (_agData == null || _agBusy) return;
        var todo = _agData.Rows("items")
            .SelectMany(i => i.Rows("groups"))
            .Where(g => !g.IsOn("exists"))
            .ToList();
        if (todo.Count == 0) return;

        Ask("Create AD security groups",
            $"Create {todo.Count} security groups in Active Directory under {_agData.Txt("ou")}? They start empty, so nobody's access changes until you add people.",
            "Create groups", async () =>
            {
                _agBusy = true;
                _agDone = 0;
                _agTotal = todo.Count + 1;
                _agBusyText = $"OU {_agData.Txt("ou_name")}";
                Redraw();

                var ouRes = await AdCallWithUnlock("ou/create", new JsonObject
                {
                    ["parent"] = _agData.Txt("parent"),
                    ["name"] = _agData.Txt("ou_name"),
                    ["description"] = "NEXUS-GRID dashboard access groups — add people to grant access (managed from Manage → Access groups)",
                });
                if (ouRes.status != 0 && ouRes.err != "" && !ouRes.err.Contains("already exists", StringComparison.OrdinalIgnoreCase))
                {
                    Overlay.I.Toast(ouRes.err, true);
                    _agBusy = false;
                    Redraw();
                    return;
                }

                int made = 0, skipped = 0;
                for (int i = 0; i < todo.Count; i++)
                {
                    var g = todo[i];
                    _agDone = i + 1;
                    _agBusyText = g.Txt("name");
                    Redraw();
                    var gr = await AdCallWithUnlock("group/create", new JsonObject
                    {
                        ["ou"] = _agData.Txt("ou"),
                        ["name"] = g.Txt("name"),
                        ["sam"] = g.Txt("name"),
                        ["scope"] = "global",
                        ["type"] = "security",
                        ["description"] = g.Txt("description"),
                    });
                    if (gr.err == "") made++;
                    else if (gr.err.Contains("already exists", StringComparison.OrdinalIgnoreCase)) skipped++;
                    else { Overlay.I.Toast(gr.err, true); break; }
                }

                Overlay.I.Toast($"{made} groups created{(skipped > 0 ? $", {skipped} already existed" : "")}");
                _agBusyText = "Reading AD again…";
                Redraw();
                await ResyncAccessGroups();
                _agBusy = false;
                Redraw();
            }, false);
    }

    async Task ChangeGroupMembers(JsonNode g, string[] add, string[] remove)
    {
        var body = new JsonObject
        {
            ["dn"] = g.Txt("dn"),
            ["add"] = new JsonArray(add.Select(x => (JsonNode)x).ToArray()),
            ["remove"] = new JsonArray(remove.Select(x => (JsonNode)x).ToArray()),
        };
        var (_, err, _) = await AdCallWithUnlock("group/members", body);
        if (err != "") { Overlay.I.Toast(err, true); return; }
        Overlay.I.Toast(add.Length > 0 ? "Added — access applies within a minute" : "Removed");
        _agAddQ = "";
        _agAddHits = new();
        await ResyncAccessGroups();
    }

    async Task SearchAccessPeople(string q)
    {
        if (q.Trim().Length < 2) { _agAddHits = new(); Redraw(); return; }
        var (r, err, _) = await Api.Call("GET", $"/api/access-groups/people?q={Uri.EscapeDataString(q)}");
        _agAddHits = err == "" && r is JsonArray a ? a.Where(x => x != null).Select(x => x!).ToList() : new();
        Redraw();
    }

    void ViewAccessGroups(U u)
    {
        u.Header("Access groups",
            "One AD group per access level for every control centre, page and feature. Add someone to a group and they get exactly that — nothing else changes.",
            "lucide:key");

        if (!_agLoaded) { _ = LoadAccessGroups().ContinueWith(_ => Redraw()); }
        if (_agErr != "" && _agData == null) { u.Note(_agErr, "crit", U.Small("Retry", () => _ = LoadAccessGroups().ContinueWith(_ => Redraw()))); return; }
        if (_agData == null) { u.Faint("Loading access groups…"); return; }

        int total = _agData.Num("total"), existing = _agData.Num("existing"), missing = total - existing;
        var suOnly = string.Join(", ", _agData.List("superadmin_only").Select(x => x?.ToString() ?? ""));

        u.Panel("", "", p =>
        {
            p.Bar(
                U.T($"{existing} of {total} groups exist in AD", 14, 650),
                missing > 0 ? U.Primary($"Create {missing} missing group{(missing > 1 ? "s" : "")}", () => _ = CreateMissingGroups(), "lucide:plus", !_agBusy && _agData.IsOn("can_write_ad")) : null);
            p.Faint($"In {_agData.Txt("ou")}. Groups only ever add access; a rule for one person still overrides, and {suOnly} stay superadmin-only (no group can grant them).");
            if (_agBusy)
                p.Progress(_agBusyText, _agTotal > 0 ? 100.0 * _agDone / _agTotal : 0, $"{_agDone}/{_agTotal}");
        });

        u.Row(TierInfo.Select(kv => (Control?)U.Badge($"{kv.Value.title}: {kv.Value.desc}", kv.Key switch { "read" => "accent", "modify" => "info", _ => "ok" })).ToArray());

        var allItems = _agData.Rows("items");
        var sections = allItems.Select(i => i.Txt("section")).Where(s => s != "").Distinct().ToList();
        var secOpts = new List<(string id, string label)> { ("all", "All") };
        secOpts.AddRange(sections.Select(s => (s, s)));

        u.Bar(
            u.Search("ag-q", "Find a console, page, group or person…", _agQ, s => { _agQ = s; Redraw(); }, 340),
            U.Seg(_agSec, s => { _agSec = s; Redraw(); }, secOpts.ToArray()));

        var ql = _agQ.Trim().ToLowerInvariant();
        var filtered = allItems.Where(i =>
            (_agSec == "all" || i.Txt("section") == _agSec) &&
            (ql == "" || i.Txt("label").ToLowerInvariant().Contains(ql) || i.Txt("area").ToLowerInvariant().Contains(ql) ||
             i.Rows("groups").Any(g => g.Txt("name").ToLowerInvariant().Contains(ql) ||
                 g.Rows("members").Any(m => m.Txt("name").ToLowerInvariant().Contains(ql) || m.Txt("username").ToLowerInvariant().Contains(ql))))).ToList();

        foreach (var sec in sections.Where(s => _agSec == "all" || s == _agSec))
        {
            var list = filtered.Where(i => i.Txt("section") == sec).ToList();
            if (list.Count == 0) continue;
            u.Panel(sec, $"{list.Count}", p =>
            {
                foreach (var item in list)
                {
                    var groups = item.Rows("groups");
                    p.Add(p.Card(c =>
                    {
                        var tierBtns = groups.Select(g =>
                        {
                            var gn = g.Txt("name");
                            bool on = _agOpen == gn;
                            bool exists = g.IsOn("exists");
                            var cnt = g.Rows("members").Count;
                            var lbl = $"{TierName(g, groups.Count)} · {(exists ? $"{cnt} {(cnt == 1 ? "person" : "people")}" : "not created")}";
                            return (Control?)U.Btn(lbl, () => { _agOpen = on ? "" : gn; _agAddQ = ""; _agAddHits = new(); Redraw(); }, "", on ? "sm primary" : "sm");
                        }).ToArray();

                        c.Bar(U.T($"{item.Txt("label")} ({item.Txt("area")})", 13.5f, 650), U.RowOf(tierBtns));

                        var openGroup = groups.FirstOrDefault(g => g.Txt("name") == _agOpen);
                        if (openGroup != null)
                        {
                            c.Line2();
                            var gn = openGroup.Txt("name");
                            var desc = openGroup.Txt("description");
                            c.Bar(U.T($"{item.Txt("label")} · {TierName(openGroup, groups.Count)} — {gn}", 13, 600),
                                U.Small("Copy group name", () => Copy(gn, "Group name copied"), "lucide:copy"));
                            if (desc != "") c.Faint(desc);
                            if (!openGroup.IsOn("exists"))
                            {
                                c.Faint("This group isn't in AD yet — use “Create missing groups” above.");
                                return;
                            }

                            var members = openGroup.Rows("members");
                            var have = members.Select(m => m.Txt("username")).ToHashSet();
                            c.Search("ag-add-q", "Add a person — type a name or login…", _agAddQ, s =>
                            {
                                _agAddQ = s;
                                _ = SearchAccessPeople(s);
                            }, 340);

                            foreach (var h in _agAddHits.Take(8))
                            {
                                var un = h.Txt("username");
                                var dn = h.Txt("dn");
                                bool already = have.Contains(un);
                                var sub = un + (h.Txt("title") != "" ? $" · {h.Txt("title")}" : "") + (!h.IsOn("enabled") ? " · disabled" : "") + (already ? " · already in" : "");
                                c.Item(h.Txt("name"), sub, null, null,
                                    !already ? U.Small("Add", () => _ = ChangeGroupMembers(openGroup, new[] { dn }, Array.Empty<string>()), "lucide:user-plus", "primary") : null);
                            }

                            if (members.Count == 0)
                                c.Faint($"Nobody yet. People added here get “{TierName(openGroup, groups.Count)}” on {item.Txt("label")}.");
                            else
                            {
                                c.Items(members, (mi, m) =>
                                {
                                    var un = m.Txt("username");
                                    var nm = m.Txt("name");
                                    var sub = un + (m.Txt("title") != "" ? $" · {m.Txt("title")}" : "") + (!m.IsOn("enabled") ? " · disabled" : "");
                                    mi.Item(nm, sub, null, null, U.Small("Remove", () => Ask("Remove member",
                                        $"Remove {nm} ({un}) from {gn}?", "Remove", async () =>
                                        {
                                            var (r, err, _) = await Api.Call("GET", $"/api/access-groups/dn/{Uri.EscapeDataString(un)}");
                                            if (err != "") { Overlay.I.Toast(err, true); return; }
                                            await ChangeGroupMembers(openGroup, Array.Empty<string>(), new[] { r.Txt("dn") });
                                        }), "", "danger"));
                                });
                            }
                            c.Faint("Includes people who are members through another group (nested). Changes are made in AD with your own account and apply within a minute.");
                        }
                    }));
                }
            });
        }
    }
}

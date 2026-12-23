// Runbooks (web: pages/Runbooks.tsx): short IT procedures with Markdown view, search, editor and linked systems.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Shell;
using Nexus.Shell.Ui;

namespace Nexus.Shell.Pages;

[Route("/runbooks", Area = "feature:estate")]
public partial class RunbooksPage : Live
{
    static readonly HashSet<string> TargetKinds = new() { "host", "ct", "vm", "svc", "net" };
    string _q = "", _openId = "";
    bool _editing;
    string _editId = "";
    readonly JsonObject _ef = new();
    protected override string Title => "Runbooks"; protected override string HeadIcon => "lucide:book-open"; protected override double Every => 60;

    protected override async Task Load()
    {
        if (_openId == "") _openId = Q("open");
        var d = await Get("d", "/api/runbooks");
        if (d.IsOn("can_edit")) await Get("inf", "/api/infra", true);
    }

    void StartEdit(JsonNode? r)
    {
        _editing = true;
        _editId = r?.Txt("id") ?? "";
        _ef.Clear();
        _ef["title"] = r?.Txt("title") ?? "";
        _ef["tags"] = r != null ? string.Join(", ", r.List("tags").Select(x => x?.ToString() ?? "").Where(x => x != "")) : "";
        _ef["body"] = r?.Txt("body") ?? "";
        var arr = new JsonArray();
        if (r != null) foreach (var t in r.List("targets")) if (t != null) arr.Add(t.ToString());
        _ef["targets"] = arr;
        Redraw();
    }

    protected override void View(U u)
    {
        var d = D["d"]; bool canEdit = d.IsOn("can_edit");
        var all = d.Rows("runbooks");
        var ql = _q.Trim().ToLowerInvariant();
        var list = all.Where(r => ql == "" || (r.Txt("title") + " " + r.Txt("body") + " " + string.Join(" ", r.List("tags").Select(x => x?.ToString() ?? ""))).ToLowerInvariant().Contains(ql)).ToList();
        var cur = all.FirstOrDefault(r => r.Txt("id") == _openId) ?? list.FirstOrDefault();

        u.Header("Runbooks", "What to do when… short, tested procedures for IT.", "lucide:book-open",
            canEdit ? U.Primary("New runbook", () => StartEdit(null), "lucide:plus") : null);

        u.Cols(new[] { 1f, 2.5f }, left =>
        {
            left.Panel("", "", p =>
            {
                var rbSearch = p.Search("rb-q", "Search runbooks…", _q, s => { _q = s; Redraw(); }, 160, 0.05);
                rbSearch.SizeFlagsHorizontal = Godot.Control.SizeFlags.ExpandFill;
                p.Add(rbSearch);
                p.Items(list, (i, r) =>
                {
                    var rid = r.Txt("id");
                    var tags = string.Join(" ", r.List("tags").Select(x => "#" + (x?.ToString() ?? "")).Where(x => x != "#"));
                    i.Item(r.Txt("title"), tags, null, () => { _editing = false; _openId = rid; Redraw(); },
                        cur?.Txt("id") == rid ? U.Dot("accent", 8) : null);
                }, "Nothing found.");
            });
        }, right =>
        {
            if (_editing)
            {
                var opts = D["inf"].Rows("nodes").Where(n => TargetKinds.Contains(n.Txt("kind"))).Select(n => (n.Txt("id"), n.Txt("label"))).ToList();
                var fields = new[]
                {
                    F.Text("title", "Title").Req(),
                    F.Text("tags", "Tags, comma separated"),
                    opts.Count > 0 ? F.Many("targets", "Linked systems (shown in that system's panel on the map)", opts) : F.Info("No systems loaded."),
                    F.Area("body", "Procedure (Markdown: ## Heading, - step, ```command```)"),
                };
                right.Panel(_editId == "" ? "New runbook" : "Edit runbook", "", p =>
                {
                    p.Fields(_ef, fields);
                    p.Row(
                        U.Primary("Save", async () =>
                        {
                            if (_ef.Txt("title").Trim().Length < 2) { Overlay.I.Toast("Title must be at least 2 characters.", true); return; }
                            var tags = new JsonArray();
                            foreach (var t in _ef.Txt("tags").Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)) tags.Add(t);
                            var body = new JsonObject
                            {
                                ["title"] = _ef.Txt("title"),
                                ["body"] = _ef.Txt("body"),
                                ["tags"] = tags,
                                ["targets"] = _ef["targets"]?.DeepClone() ?? new JsonArray(),
                            };
                            var ok = _editId != ""
                                ? await Do($"/api/runbooks/{_editId}", body, "Saved", "PUT", false)
                                : await Do("/api/runbooks", body, "Saved", "POST", false);
                            if (ok)
                            {
                                var newId = LastReply.Txt("id");
                                if (newId != "") _openId = newId;
                                _editing = false;
                                _ = Reload();
                            }
                        }, "lucide:check"),
                        U.Btn("Cancel", () => { _editing = false; Redraw(); }));
                });
            }
            else if (cur != null)
            {
                var cid = cur.Txt("id"); var ctitle = cur.Txt("title");
                right.Panel(ctitle, "", p =>
                {
                    var tags = cur.List("tags").Select(x => x?.ToString() ?? "").Where(x => x != "").ToList();
                    if (tags.Count > 0) p.Row(tags.Select(t => U.Badge("#" + t)).ToArray());
                    p.Markdown(cur.Txt("body"));
                    var upd = DateTimeOffset.FromUnixTimeSeconds((long)cur.Dbl("updated")).LocalDateTime.ToString("MMM d, yyyy");
                    var linked = cur.List("targets").Count > 0 ? " · linked on the map" : "";
                    p.Faint($"Updated {upd} · {cur.Txt("by")}{linked}");
                },
                canEdit ? U.Small("Edit", () => StartEdit(cur)) : null,
                canEdit ? U.Small("Delete", () => Ask("Delete runbook", $"Delete “{ctitle}”?", "Delete", async () =>
                {
                    if (await Do($"/api/runbooks/{cid}", null, "Deleted", "DELETE", false)) { _openId = ""; _ = Reload(); }
                }), "", "danger") : null);
            }
            else
            {
                right.Panel("", "", p => p.Faint("No runbooks yet."));
            }
        });
    }
}

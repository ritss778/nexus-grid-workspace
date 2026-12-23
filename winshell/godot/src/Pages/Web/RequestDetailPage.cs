// Request detail (web: pages/RequestDetail.tsx): approval stepper, action panel, details, files, timeline, comments, watch & cancel.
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

[Route("/requests/*")]
public partial class RequestDetailPage : Live
{
    protected override string Title => "Request";
    protected override string HeadIcon => "lucide:clipboard-check";

    string _lastId = "";
    JsonObject _actData = new();
    List<JsonObject> _actFiles = new();
    readonly JsonObject _actCommentState = new();
    bool _actBusy, _watchBusy, _noteBusy;

    readonly JsonObject _noteState = new();
    List<JsonObject> _noteFiles = new();
    JsonArray? _vehicles, _drivers;

    protected override async Task Load()
    {
        var reqId = Id;
        var d = await Get("req", $"/api/wf/requests/{Uri.EscapeDataString(reqId)}");
        if (d == null) return;

        if (_lastId != reqId)
        {
            _lastId = reqId;
            _noteState["comment"] = "";
            _noteFiles = new List<JsonObject>();
        }
        _actData = d.Txt("status") == "returned" && d["data"] is JsonObject dobj
            ? dobj.DeepClone() as JsonObject ?? new JsonObject()
            : new JsonObject();
        _actCommentState["comment"] = "";
        _actFiles = new List<JsonObject>();

        var actionFields = d.Rows("action_fields");
        if (actionFields.Any(f => f.Txt("type") == "vehicle"))
        {
            var (vRes, err, _) = await Api.Call("GET", "/api/fleet/vehicles");
            var list = err == "" ? RequestsPage.NormalizeFleetList(vRes, "vehicle") : new JsonArray();
            _vehicles = list.Count > 0 ? list : null;
        }
        else _vehicles = null;
        if (actionFields.Any(f => f.Txt("type") == "driver"))
        {
            var (dRes, err, _) = await Api.Call("GET", "/api/fleet/drivers");
            var list = err == "" ? RequestsPage.NormalizeFleetList(dRes, "driver") : new JsonArray();
            _drivers = list.Count > 0 ? list : null;
        }
        else _drivers = null;
    }

    static string StepStateLabel(string st) => st switch
    {
        "done" => "Done",
        "current" => "Current",
        "waiting" => "Waiting",
        "skipped" => "Skipped",
        _ => st
    };

    static string FormatFieldVal(JsonNode f, JsonNode? raw, JsonObject data, string reqCurrency)
    {
        if (raw == null) return "—";
        if (raw is JsonValue sv && sv.TryGetValue<string>(out var s) && s == "") return "—";
        var t = f.Txt("type", "text");
        if (t == "checkbox") return raw is JsonValue bv && bv.TryGetValue<bool>(out var b) ? (b ? "Yes" : "No") : "No";
        if (raw is JsonArray arr) return arr.Count > 0 ? string.Join(", ", arr.Select(x => x?.ToString() ?? "")) : "—";
        if (t == "money")
        {
            double n;
            bool ok = (raw is JsonValue dv && dv.TryGetValue(out n)) || double.TryParse(raw.ToString(), out n);
            var cur = data.Txt("currency", reqCurrency).Trim();
            var numStr = ok ? Fmt.N(n, n % 1 == 0 ? 0 : 2) : raw.ToString();
            return cur != "" ? $"{numStr} {cur}" : numStr;
        }
        if (t == "number")
        {
            double n;
            bool ok = (raw is JsonValue dv && dv.TryGetValue(out n)) || double.TryParse(raw.ToString(), out n);
            return ok ? Fmt.N(n, n % 1 == 0 ? 0 : 2) : raw.ToString();
        }
        if (t == "datetime") return RequestsPage.FmtWfTime(raw.ToString());
        return raw.ToString();
    }

    static void DrawStockLinesTable(U u, JsonNode? raw, string key)
    {
        var rows = raw is JsonArray ja ? ja.OfType<JsonObject>().Cast<JsonNode>().ToList() : new List<JsonNode>();
        if (rows.Count == 0) { u.Faint("—"); return; }
        u.Table(key, rows, new[]
        {
            new Col("Qty", r => r.Txt("qty", "—"), W: 84),
            new Col("Unit", r => r.Txt("unit", "—"), W: 84, Muted: true),
            new Col("Item", r => r.Txt("label", r.Txt("name", r.Num("item_id") > 0 ? $"#{r.Num("item_id")}" : "—")), Flex: 2, Weight: 600),
        });
    }

    protected override void View(U u)
    {
        var req = D["req"];
        if (req == null) return;

        int reqId = req.Num("id");
        var refCode = req.Txt("ref");
        var reqTitle = req.Txt("title", req.Txt("name"));
        var status = req.Txt("status", "open");
        var fields = req.Rows("fields");
        var steps = req.Rows("steps");
        var events = req.Rows("events");
        var files = req.Rows("files");
        var actions = req.Rows("actions");
        var actionFields = req.Rows("action_fields");
        var watchers = req.List("watchers").Select(x => x?.ToString() ?? "").Where(x => x != "").ToList();
        var data = req["data"] as JsonObject ?? new JsonObject();
        var reqCurrency = req.Txt("currency");

        var myUser = Api.User.Txt("username").ToLowerInvariant();
        bool isWatching = watchers.Any(w => w.ToLowerInvariant() == myUser);
        var amt = req["amount"] != null ? $"{Fmt.N(req.Dbl("amount"), req.Dbl("amount") % 1 == 0 ? 0 : 2)} {reqCurrency}".Trim() : "";

        u.Header(
            $"{refCode} · {reqTitle}",
            Fmt.Join(req.Txt("name"), $"Raised by {req.Txt("requester_name", req.Txt("requester"))}", req.Txt("division"), RequestsPage.FmtWfTime(req.Txt("created_at")), amt),
            req.Txt("icon", "file-text"),
            RequestsPage.StatusPills(status, req.IsOn("overdue")),
            U.Small(isWatching ? "Unwatch" : "Watch", () => { if (!_watchBusy) _ = ToggleWatch(reqId, isWatching); }, "lucide:eye"),
            req.IsOn("can_cancel") ? U.Small("Cancel request", () => OpenCancel(reqId, refCode), "lucide:x", "danger") : null
        );

        // Approval progress stepper
        if (steps.Count > 0)
        {
            int done = steps.Count(s => !s.IsOn("skipped") && s.Txt("state") == "done");
            int total = steps.Count(s => !s.IsOn("skipped"));
            u.Panel("Approval progress", $"{done} of {total} completed", p =>
            {
                p.Grid(170, steps.Select(s =>
                {
                    var st = s.IsOn("skipped") ? "skipped" : s.Txt("state", "waiting");
                    var tone = st == "done" ? "ok" : st == "current" ? "info" : "";
                    return p.Card(c =>
                    {
                        c.Bar(U.M($"Step {s.Num("index") + 1}", 11.5f), U.Badge(StepStateLabel(st), tone));
                        c.Text(s.Txt("name", $"Step {s.Num("index") + 1}"), 13.5f, 650);
                        c.Faint(s.Txt("who"));
                    }, null, tone);
                }), 8);
            });
        }

        // Action panel
        if (actions.Count > 0)
        {
            bool anyCommentReq = actions.Any(a => a.Txt("comment") == "required");
            bool hasActionFileField = actionFields.Any(f => f.Txt("type") == "file");
            var reqLabels = string.Join(" / ", actions.Where(a => a.Txt("comment") == "required").Select(a => a.Txt("label")));
            var heading = status == "returned" ? "Changes requested — update & resubmit" : "Your action required";

            u.Panel(heading, req["step"].Txt("name"), p =>
            {
                if (actionFields.Count > 0)
                    RequestsPage.DrawWfForm(p, this, actionFields, _actData, _actFiles, Redraw, _vehicles, _drivers);

                var cmtLabel = anyCommentReq ? $"Comment (required for {reqLabels})" : "Comment";
                p.Fields(_actCommentState, F.Area("comment", cmtLabel, _actCommentState.Txt("comment"), "Add a note or reason…"));

                if (!hasActionFileField)
                {
                    p.H("Attach files (optional)");
                    RequestsPage.DrawWfFiles(p, _actFiles, null, Redraw);
                }

                p.Row(actions.Select(act =>
                {
                    var a = act;
                    var style = a.Txt("style");
                    var kind = style == "primary" ? "primary" : style == "danger" ? "danger" : "";
                    return (Control?)U.Btn(_actBusy ? "Working…" : a.Txt("label"), () => { if (!_actBusy) _ = RunAction(reqId, a, actionFields); }, "", kind, !_actBusy);
                }).ToArray());
            });
        }

        // Two columns: details + files | timeline + comment
        var knownKeys = new HashSet<string>(fields.Select(f => f.Txt("key")).Where(k => k != ""));
        bool hasMoney = fields.Any(f => f.Txt("type") == "money");
        var extraEntries = data.Where(kv => !knownKeys.Contains(kv.Key) && kv.Value != null && kv.Value.ToString() != "").ToList();

        u.Cols(new[] { 1f, 1f }, left =>
        {
            left.Panel("Request details", req.Txt("category"), p =>
            {
                if (fields.Count == 0 && extraEntries.Count == 0)
                {
                    p.Faint("No form fields on this request.");
                    return;
                }

                var kvList = new List<(string k, string v)>();
                foreach (var f in fields)
                {
                    var k = f.Txt("key");
                    if (k == "" || f.Txt("type") == "file") continue;
                    if (k == "currency" && hasMoney) continue;
                    if (f.Txt("type") == "stock_lines")
                    {
                        if (kvList.Count > 0) { p.Kv(kvList.ToArray()); kvList.Clear(); }
                        p.H(f.Txt("label", k));
                        DrawStockLinesTable(p, data[k], "req-lines-" + k);
                        continue;
                    }
                    kvList.Add((f.Txt("label", k), FormatFieldVal(f, data[k], data, reqCurrency)));
                }
                foreach (var (k, v) in extraEntries)
                {
                    bool isLines = k == "lines" && v is JsonArray ja && ja.OfType<JsonObject>().Any(x => x.ContainsKey("item_id"));
                    if (isLines)
                    {
                        if (kvList.Count > 0) { p.Kv(kvList.ToArray()); kvList.Clear(); }
                        p.H("Items");
                        DrawStockLinesTable(p, v, "req-extra-lines");
                        continue;
                    }
                    kvList.Add((k, v is JsonArray a ? string.Join(", ", a.Select(x => x?.ToString() ?? "")) : v?.ToString() ?? ""));
                }
                if (kvList.Count > 0) p.Kv(kvList.ToArray());
            });

            left.Panel("Files", $"{files.Count}", p =>
            {
                if (files.Count == 0) { p.Faint("No files attached."); return; }
                p.Items(files, (i, item) =>
                {
                    var f = item;
                    var fid = f.Num("id");
                    var fname = f.Txt("name");
                    var href = $"/api/wf/files/{fid}";
                    var isImg = RequestsPage.IsSafeImageMime(f.Txt("mime"));
                    i.Item(
                        fname,
                        Fmt.Join(RequestsPage.FmtBytes(f.Dbl("size")), f.Txt("by", "unknown"), RequestsPage.FmtWfTime(f.Txt("at"))),
                        isImg ? U.Photo(href, 42, 42, true, true) : Icons.Rect("lucide:file-text", 18, Tokens.P.Muted),
                        null,
                        U.Small("Download", () => _ = Download(href, fname), "lucide:download")
                    );
                });
            });
        }, right =>
        {
            right.Panel("Timeline", $"{events.Count} event(s)", p =>
            {
                if (events.Count == 0) { p.Faint("No activity yet."); return; }
                var rows = events.Select(ev =>
                {
                    var extraPairs = ev["data"] is JsonObject ed
                        ? ed.Where(kv => kv.Value != null && kv.Value.ToString() != "")
                            .Select(kv => $"{kv.Key}: {(kv.Value is JsonArray a ? string.Join(", ", a.Select(x => x?.ToString() ?? "")) : kv.Value?.ToString() ?? "")}")
                            .ToList()
                        : new List<string>();
                    var title = Fmt.Join(ev.Txt("label", ev.Txt("action")), $"by {ev.Txt("actor_name", ev.Txt("actor", "System"))}", ev.Txt("step"));
                    var sub = Fmt.Join(ev.Txt("comment"), string.Join(" · ", extraPairs));
                    return (title, sub, RequestsPage.FmtWfTime(ev.Txt("at")), "info");
                }).ToList();
                p.Timeline(rows);
            });

            right.Panel("Add a comment", watchers.Count > 0 ? $"Watchers: {string.Join(", ", watchers)}" : "", p =>
            {
                p.Fields(_noteState, F.Area("comment", "", _noteState.Txt("comment"), "Write an update or question…"));
                RequestsPage.DrawWfFiles(p, _noteFiles, null, Redraw);
                p.Row(U.Primary(_noteBusy ? "Sending…" : "Post comment", () => { if (!_noteBusy) _ = PostComment(reqId); }, "lucide:message-square", !_noteBusy));
            });
        });
    }

    async Task RunAction(int reqId, JsonNode a, List<JsonNode> actionFields)
    {
        var comment = _actCommentState.Txt("comment").Trim();
        if (a.Txt("comment") == "required" && comment == "")
        {
            Overlay.I.Toast("Please add a comment before continuing.", true);
            return;
        }
        bool partial = a.Txt("outcome") is "reject" or "back";
        var fErr = RequestsPage.ValidateWfFields(actionFields, _actData, _actFiles, partial);
        if (fErr != null) { Overlay.I.Toast(fErr, true); return; }

        _actBusy = true;
        Redraw();
        try
        {
            var filesArr = new JsonArray();
            foreach (var f in _actFiles) filesArr.Add(f.DeepClone());
            var body = new JsonObject
            {
                ["action"] = a.Txt("key"),
                ["comment"] = comment,
                ["data"] = _actData.DeepClone(),
                ["files"] = filesArr,
            };
            var ok = await Do($"/api/wf/requests/{reqId}/act", body, $"{a.Txt("label")} saved");
            if (ok) { _actCommentState["comment"] = ""; _actFiles.Clear(); }
        }
        finally { _actBusy = false; Redraw(); }
    }

    async Task ToggleWatch(int reqId, bool isWatching)
    {
        _watchBusy = true;
        Redraw();
        try
        {
            await Do($"/api/wf/requests/{reqId}/watch", new JsonObject { ["off"] = isWatching },
                isWatching ? "Stopped watching" : "Watching this request");
        }
        finally { _watchBusy = false; Redraw(); }
    }

    async Task PostComment(int reqId)
    {
        var txt = _noteState.Txt("comment").Trim();
        if (txt == "" && _noteFiles.Count == 0)
        {
            Overlay.I.Toast("Write a comment or attach a file.", true);
            return;
        }
        _noteBusy = true;
        Redraw();
        try
        {
            var filesArr = new JsonArray();
            foreach (var f in _noteFiles) filesArr.Add(f.DeepClone());
            var ok = await Do($"/api/wf/requests/{reqId}/comment", new JsonObject { ["comment"] = txt, ["files"] = filesArr }, "Comment added");
            if (ok) { _noteState["comment"] = ""; _noteFiles.Clear(); }
        }
        finally { _noteBusy = false; Redraw(); }
    }

    void OpenCancel(int reqId, string refCode) => Form.Open($"Cancel {refCode}", new[]
    {
        F.Info("Cancel this request? Pending approvers will no longer be able to act on it."),
        F.Text("comment", "Reason (optional)", "", "No longer needed…"),
    }, "Confirm cancel", v => Send($"/api/wf/requests/{reqId}/cancel", new JsonObject { ["comment"] = v.Txt("comment").Trim() }, "Request cancelled"), 460, "", true);
}

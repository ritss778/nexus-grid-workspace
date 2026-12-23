// Emergency lockout (web: pages/Lockout.tsx): owner-only tool to block or restore one person everywhere at once.
using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Shell;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Pages;

[Route("/lockout")]
public partial class LockoutPage : Live
{
    protected override string Title => "Emergency lockout";
    protected override string HeadIcon => "lucide:lock";

    const int PollMs = 3000;
    const int PollMaxMs = 5 * 60 * 1000;

    int? _viewId;
    bool _wantUndo, _justLocked;
    string _listErr = "";

    public override void Build()
    {
        var raw = Q("id");
        _viewId = Regex.IsMatch(raw, @"^\d+$") ? int.Parse(raw, CultureInfo.InvariantCulture) : null;
        _wantUndo = Q("undo") == "1";
        var preUser = Q("user");
        if (preUser != "") _selectedUser = preUser;
        base.Build();
    }

    protected override async Task Load()
    {
        if (!Api.User.IsOn("superadmin")) return;
        if (_viewId is int id) await FetchReport(id);
        await LoadList();
        if (_viewId == null && _selectedUser != "" && _preview == null && !_previewLoading && _previewErr == "")
            await LoadPreview(_selectedUser);
    }

    async Task LoadList()
    {
        var (d, err, _) = await Api.Call("GET", "/api/lockout");
        if (err == "") { D["list"] = d; _listErr = ""; }
        else { _listErr = err; if (!D.ContainsKey("list")) D["list"] = new JsonObject { ["items"] = new JsonArray() }; }
    }

    void UpsertItem(JsonNode updated)
    {
        int id = updated.Num("id");
        var list = D.GetValueOrDefault("list")?.Rows("items") ?? new List<JsonNode>();
        var next = new JsonArray();
        bool found = false;
        foreach (var x in list)
        {
            if (x.Num("id") == id) { next.Add(updated.DeepClone()); found = true; }
            else next.Add(x.DeepClone());
        }
        if (!found) next.Insert(0, updated.DeepClone());
        D["list"] = new JsonObject { ["items"] = next };
    }

    void OpenReport(int id, bool undo = false)
    {
        _viewId = id;
        _wantUndo = undo;
        _timedOut = false;
        _pollStart = DateTime.UtcNow;
        _pollAccum = 0;
        _lo = null;
        _reportErr = "";
        _undoConfirm = "";
        _undoErr = "";
        _handTicks = LoadHandTicks(id);
        Redraw();
        _ = FetchReport(id, redraw: true);
    }

    void BackToList()
    {
        _viewId = null;
        _wantUndo = false;
        _justLocked = false;
        _lo = null;
        _reportErr = "";
        Redraw();
        _ = LoadList().ContinueWith(_ => Callable.From(Redraw).CallDeferred());
    }


    protected override void View(U u)
    {
        if (!Api.User.IsOn("superadmin"))
        {
            u.Header("Emergency lockout", "Block one person everywhere at once. You can undo it.", "lucide:lock");
            u.Empty("Only the owner can use this page.", "", "lucide:lock");
            return;
        }

        u.Header("Emergency lockout", "Block one person everywhere at once. You can undo it.", "lucide:lock");

        if (_viewId is int id) { ViewReport(u, id); return; }

        var items = D.GetValueOrDefault("list")?.Rows("items") ?? new List<JsonNode>();
        var active = items.Where(x => x.Txt("status") == "active").ToList();
        var history = items.Where(x => x.Txt("status") == "undone")
            .OrderByDescending(x => x.Txt("undone_at") is { Length: > 0 } ua ? ua : x.Txt("at"), StringComparer.Ordinal)
            .ToList();

        if (_listErr != "") u.Note(_listErr, "crit");

        if (active.Count > 0)
        {
            u.Panel($"Active lockouts ({active.Count})", "", p =>
            {
                p.Grid(320, active.Select(lo => p.Card(c =>
                {
                    int loId = lo.Num("id");
                    var who = lo.Txt("name") is { Length: > 0 } n ? n : lo.Txt("username") is { Length: > 0 } u0 ? u0 : "—";
                    var bad = HasFailure(lo);
                    var running = IsRunning(lo);
                    c.Bar(U.T(who, 15, 700), U.Badge(StepSummary(lo), bad ? "crit" : running ? "warn" : "ok"));
                    c.Faint($"{(lo.Txt("username") is { Length: > 0 } u2 ? u2 : "—")} · Since {FmtWhen(lo.Txt("at"))}");
                    c.Text(lo.Txt("reason") is { Length: > 0 } rs ? rs : "—", 13.5f);
                    c.Row(
                        U.Small("Report", () => OpenReport(loId), "lucide:file-text", "primary"),
                        U.Small("Undo", () => OpenReport(loId, true), "lucide:undo"));
                })));
            });
        }

        ViewNewLockout(u);

        u.Panel("History", $"{history.Count}", p =>
        {
            if (history.Count == 0) p.Faint("No undone lockouts yet.");
            else p.Items(history, (i, lo) =>
            {
                int loId = lo.Num("id");
                var who = lo.Txt("name") is { Length: > 0 } n ? n : lo.Txt("username") is { Length: > 0 } u0 ? u0 : "—";
                var un = lo.Txt("username") is { Length: > 0 } u2 ? u2 : "—";
                var by = lo.Txt("undone_by") is { Length: > 0 } b2 ? b2 : "—";
                var sub = $"{un} · Undone {FmtWhen(lo.Txt("undone_at"))} by {by} · Locked {FmtWhen(lo.Txt("at"))}\n{(lo.Txt("reason") is { Length: > 0 } rs ? rs : "—")}";
                i.Item(who, sub, null, null, U.Small("Report", () => OpenReport(loId), "lucide:file-text"));
            });
        });
    }

    // ---- shared helpers ----
    static string NormalizeConfirm(string s)
    {
        var norm = s.Normalize(NormalizationForm.FormD);
        var sb = new StringBuilder();
        foreach (var ch in norm)
        {
            if (CharUnicodeInfo.GetUnicodeCategory(ch) == UnicodeCategory.NonSpacingMark) continue;
            var lo = char.ToLowerInvariant(ch);
            if ((lo >= 'a' && lo <= 'z') || (lo >= '0' && lo <= '9')) sb.Append(lo);
        }
        return sb.ToString();
    }

    static string FirstName(string full)
    {
        var parts = (full ?? "").Trim().Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries);
        return parts.Length > 0 ? parts[0] : "person";
    }

    static string FmtWhen(string raw)
    {
        if (string.IsNullOrEmpty(raw)) return "—";
        var dt = Fmt.D(raw);
        if (dt == null && DateTimeOffset.TryParse(raw, CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out var dto))
            return dto.ToLocalTime().ToString("d MMM yyyy, HH:mm", CultureInfo.InvariantCulture);
        return Fmt.When(raw) is { Length: > 0 } w ? w : raw;
    }

    static bool IsBusyOther(JsonNode? o) => o?.Txt("status") is "queued" or "running";
    static bool IsRunning(JsonNode lo) => IsBusyOther(lo["other"]) || IsBusyOther(lo["undo_other"]) || lo["devices"]?.Txt("status") == "working";

    static bool HasFailure(JsonNode lo)
    {
        if (lo.Rows("steps").Any(s => !s.IsOn("ok"))) return true;
        if (lo["devices"].Rows("steps").Any(s => !s.IsOn("ok"))) return true;
        if (lo["other"].Rows("steps").Any(s => !s.IsOn("ok"))) return true;
        return lo["other"]?.Txt("status") is "failed" or "issues";
    }

    static string StepSummary(JsonNode lo)
    {
        var all = lo.Rows("steps").Concat(lo["devices"].Rows("steps")).Concat(lo["other"].Rows("steps")).ToList();
        int ok = all.Count(s => s.IsOn("ok"));
        int bad = all.Count(s => !s.IsOn("ok"));
        if (IsRunning(lo)) return $"{ok} ok · working";
        if (bad > 0) return $"{ok} ok · {bad} failed";
        return all.Count > 0 ? $"{ok} ok" : "No steps yet";
    }

    static string OtherLabel(string status) => status switch
    {
        "queued" => "Waiting to start",
        "running" => "Working…",
        "done" => "Done",
        "issues" => "Finished with issues",
        "failed" => "Failed",
        _ => status,
    };

    static string HandKey(int id) => $"ga-lockout-hand-{id}";

    static HashSet<string> LoadHandTicks(int id)
    {
        var set = new HashSet<string>();
        try
        {
            var raw = Local.Get(HandKey(id), "");
            if (raw != "" && JsonNode.Parse(raw) is JsonArray arr)
                foreach (var x in arr)
                    if (x is JsonValue jv && jv.TryGetValue<string>(out var s)) set.Add(s);
        }
        catch { }
        return set;
    }

    static void SaveHandTicks(int id, HashSet<string> ticks)
    {
        try
        {
            var arr = new JsonArray(ticks.Select(t => (JsonNode)t).ToArray());
            Local.Set(HandKey(id), arr.ToJsonString());
        }
        catch { }
    }

    static void SetBtnEnabled(Hit btn, bool enabled, Action act)
    {
        if (enabled)
        {
            btn.Click = act;
            btn.Modulate = new Color(1, 1, 1, 1);
            btn.MouseDefaultCursorShape = Control.CursorShape.PointingHand;
        }
        else
        {
            btn.Click = null;
            btn.Modulate = new Color(1, 1, 1, 0.45f);
            btn.MouseDefaultCursorShape = Control.CursorShape.Arrow;
        }
    }
}

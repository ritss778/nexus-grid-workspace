// Emergency lockout — report view (steps, computers/phones, other systems, by-hand checklist, retry, undo).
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

public partial class LockoutPage
{
    JsonNode? _lo;
    string _reportErr = "", _undoConfirm = "", _undoErr = "";
    bool _timedOut, _retrying, _undoBusy, _pollBusy;
    DateTime _pollStart = DateTime.UtcNow;
    double _pollAccum;
    HashSet<string> _handTicks = new();
    int _undoFocusedId;

    async Task FetchReport(int id, bool redraw = false)
    {
        var (d, err, _) = await Api.Call("GET", $"/api/lockout/{id}");
        if (_viewId != id) return;
        if (err == "" && d != null)
        {
            _lo = d;
            _reportErr = "";
            UpsertItem(d);
            if (_justLocked) _justLocked = false;
        }
        else _reportErr = err != "" ? err : "Could not load report.";
        if (redraw && Loaded) Redraw();
    }

    public override void _Process(double delta)
    {
        base._Process(delta);
        if (_viewId is not int id || _lo == null || !IsRunning(_lo) || _timedOut || _pollBusy) return;
        if (Overlay.I.Any || !IsVisibleInTree() || ShellView.Covered) return;
        _pollAccum += delta;
        if (_pollAccum < PollMs / 1000.0) return;
        _pollAccum = 0;
        if ((DateTime.UtcNow - _pollStart).TotalMilliseconds >= PollMaxMs)
        {
            _timedOut = true;
            Redraw();
            return;
        }
        _pollBusy = true;
        _ = FetchReport(id, redraw: true).ContinueWith(_ => _pollBusy = false);
    }

    async Task DoRetry(int id)
    {
        _retrying = true;
        _reportErr = "";
        Redraw();
        var (d, err, st) = await Api.Call("POST", $"/api/lockout/{id}/retry", new JsonObject());
        _retrying = false;
        if (err != "")
        {
            if (st == 423) AskUnlock("Emergency lockout", () => _ = DoRetry(id));
            else _reportErr = err;
            Redraw();
            return;
        }
        if (d != null)
        {
            _lo = d;
            UpsertItem(d);
            _pollStart = DateTime.UtcNow;
            _timedOut = false;
            Overlay.I.Toast("Trying every step again.");
        }
        Redraw();
    }

    async Task DoUndo(int id)
    {
        if (_lo == null) return;
        _undoBusy = true;
        _undoErr = "";
        Redraw();
        var (d, err, st) = await Api.Call("POST", $"/api/lockout/{id}/undo", new JsonObject { ["confirm"] = _undoConfirm.Trim() });
        _undoBusy = false;
        if (err != "")
        {
            if (st == 423) AskUnlock("Emergency lockout", () => _ = DoUndo(id));
            else _undoErr = err;
            Redraw();
            return;
        }
        if (d != null)
        {
            _lo = d;
            UpsertItem(d);
            _undoConfirm = "";
            _pollStart = DateTime.UtcNow;
            _timedOut = false;
            var who = d.Txt("name") is { Length: > 0 } nm ? nm : d.Txt("username");
            Overlay.I.Toast($"Undid lockout for {who}.");
        }
        Redraw();
    }

    static void DrawStepList(U p, List<JsonNode> steps, string emptyLabel = "No steps.")
    {
        if (steps.Count == 0) { p.Faint(emptyLabel); return; }
        p.Items(steps, (i, s) =>
        {
            var ok = s.IsOn("ok");
            i.Item(
                s.Txt("name") is { Length: > 0 } n ? n : "—",
                s.Txt("detail") is { Length: > 0 } dt ? dt : "—",
                Icons.Rect(ok ? "lucide:circle-check" : "lucide:circle-alert", 16, ok ? P.Ok : P.Crit),
                null,
                U.Badge(ok ? "OK" : "Failed", ok ? "ok" : "crit"));
        });
    }

    void ViewReport(U u, int id)
    {
        if (_reportErr != "" && _lo == null)
        {
            u.Panel("", "", p =>
            {
                p.Add(U.Small("All lockouts", BackToList, "lucide:arrow-left"));
                p.Note(_reportErr, "crit");
            });
            return;
        }
        if (_lo == null)
        {
            u.Add(new SkeletonView());
            return;
        }

        var lo = _lo;
        var bad = HasFailure(lo);
        var running = IsRunning(lo);
        var status = lo.Txt("status");
        var who = lo.Txt("name") is { Length: > 0 } nm ? nm : lo.Txt("username") is { Length: > 0 } un ? un : "—";

        u.Panel("", "", p =>
        {
            p.Bar(
                U.Small("All lockouts", BackToList, "lucide:arrow-left"),
                bad && !running && status == "active"
                    ? U.Btn(_retrying ? "Retrying…" : "Try again", () => _ = DoRetry(id), "lucide:refresh-cw", "sm primary", !_retrying)
                    : null,
                // Printing uses the browser's print dialog.
                U.Small("Print report", () => OpenWeb($"/lockout?id={id}"), "lucide:printer"));

            var head = K.H(10);
            head.AddChild(Icons.Rect(status == "undone" ? "lucide:unlock" : "lucide:lock", 18, P.Text));
            head.AddChild(U.T(who, 18, 700).Grow());
            head.AddChild(U.Badge(
                status == "undone" ? "Undone" : running ? "Working…" : bad ? "Active · issues" : "Active",
                status == "undone" ? "ok" : bad ? "crit" : running ? "warn" : "ok"));
            p.Add(head);

            p.Kv(
                ("Login", lo.Txt("username") is { Length: > 0 } u2 ? u2 : "—"),
                ("Locked by", lo.Txt("by") is { Length: > 0 } b2 ? b2 : "—"),
                ("When", FmtWhen(lo.Txt("at"))),
                ("Reason", lo.Txt("reason") is { Length: > 0 } rs ? rs : "—"));

            if (_timedOut && running)
            {
                p.Note("This takes longer than usual\nAutomatic refresh has stopped after 5 minutes. You can refresh manually.", "warn",
                    U.Small("Refresh now", () =>
                    {
                        _pollStart = DateTime.UtcNow;
                        _timedOut = false;
                        Redraw();
                        _ = FetchReport(id, redraw: true);
                    }, "lucide:refresh-cw"));
            }

            if (_reportErr != "") p.Note(_reportErr, "crit");

            p.H("Steps");
            DrawStepList(p, lo.Rows("steps"));

            var devStatus = lo["devices"]?.Txt("status") ?? "";
            var devHead = K.H(8);
            devHead.AddChild(U.T("Computers and phones", 14, 650).Grow());
            if (devStatus == "working") devHead.AddChild(U.Badge("Working…", "warn"));
            p.Add(devHead);
            DrawStepList(p, lo["devices"].Rows("steps"),
                devStatus == "working" ? "Still working on computers and phones…" : "No computer or phone steps.");

            if (lo["other"] is JsonNode other)
            {
                var oStatus = other.Txt("status");
                var oHead = K.H(8);
                oHead.AddChild(U.T("Other systems", 14, 650).Grow());
                oHead.AddChild(U.Badge(OtherLabel(oStatus), oStatus == "done" ? "ok" : oStatus is "failed" or "issues" ? "crit" : "warn"));
                p.Add(oHead);
                DrawStepList(p, other.Rows("steps"),
                    oStatus is "queued" or "running" ? "Still working on other systems…" : "No steps recorded.");
            }
        });

        // By hand checklist
        var byHand = lo.List("by_hand").Select(x => x?.ToString() ?? "").Where(s => s != "").ToList();
        if (byHand.Count > 0)
        {
            int done = byHand.Count(x => _handTicks.Contains(x));
            u.Panel("By hand", $"{done} of {byHand.Count} done", p =>
            {
                p.Faint("Saved in this app for this lockout.");
                var cv = K.V(6);
                foreach (var item in byHand)
                {
                    var line = item;
                    bool on = _handTicks.Contains(line);
                    var row = K.H(10);
                    row.AddChild(U.Switch(on, v =>
                    {
                        if (v) _handTicks.Add(line); else _handTicks.Remove(line);
                        SaveHandTicks(id, _handTicks);
                        Redraw();
                    }));
                    row.AddChild(U.Wrap(line, 13.5f, on ? P.Muted : P.Text));
                    cv.AddChild(K.Panel(K.Box(P.CardSoft, 8, P.Line, 1, 10, 8), row));
                }
                p.Add(cv);
            });
        }

        // Undo section
        u.Panel("Undo", "", p =>
        {
            if (status == "active")
            {
                p.Text($"Restores access for {who}.", 13.5f);
                p.Add(U.T($"Type {who} to confirm", 12.5f, 600, P.Text2));

                bool CanUndo() => NormalizeConfirm(_undoConfirm) == NormalizeConfirm(who) && !_undoBusy;
                var undoBtn = U.Btn(_undoBusy ? "Undoing…" : "Undo the lockout", () => _ = DoUndo(id), "lucide:undo", "primary", CanUndo());
                var undoEdit = Form.Box(new Field1(who, 14, _undoConfirm));
                undoEdit.Editable = !_undoBusy;
                undoEdit.TextChanged += s =>
                {
                    _undoConfirm = s;
                    SetBtnEnabled(undoBtn, CanUndo(), () => _ = DoUndo(id));
                };
                p.Add(undoEdit);
                if (_wantUndo && _undoFocusedId != id)
                {
                    _undoFocusedId = id;
                    Callable.From(() => { if (IsInstanceValid(undoEdit) && undoEdit.IsInsideTree()) undoEdit.GrabFocus(); }).CallDeferred();
                }
                if (_undoErr != "") p.Note(_undoErr, "crit");
                p.Add(undoBtn);
            }
            else
            {
                var by = lo.Txt("undone_by") is { Length: > 0 } b2 ? b2 : "—";
                p.Note($"Undone\nBy {by} on {FmtWhen(lo.Txt("undone_at"))}.", "ok");
                p.H("Undo steps");
                DrawStepList(p, lo.Rows("undo_steps"), "No undo steps recorded.");
                if (lo["undo_other"] is JsonNode uo)
                {
                    var uStatus = uo.Txt("status");
                    var uHead = K.H(8);
                    uHead.AddChild(U.T("Other systems", 14, 650).Grow());
                    uHead.AddChild(U.Badge(OtherLabel(uStatus), uStatus == "done" ? "ok" : uStatus is "failed" or "issues" ? "crit" : "warn"));
                    p.Add(uHead);
                    DrawStepList(p, uo.Rows("steps"), "No steps recorded.");
                }
            }
        });
    }
}

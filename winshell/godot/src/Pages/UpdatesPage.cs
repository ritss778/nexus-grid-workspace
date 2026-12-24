// "Drivers & updates" page for the signed-in person on this PC.
// Talks to KILO-Shell Agent through Native.AgentUpdates so the agent enforces approved-only installs.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Native;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Pages;

[Route("/pc/updates")]
public partial class UpdatesPage : Live
{
    protected override string Title => "Drivers & updates";
    protected override string HeadIcon => "lucide:download";
    protected override double Every => 0;

    JsonObject _state = new();
    JsonObject _drivers = new();
    readonly HashSet<string> _selected = new(StringComparer.OrdinalIgnoreCase);
    string _tab = "updates";
    bool _working;
    string _statusMsg = "";

    protected override async Task Load()
    {
        _state = await AgentUpdates.GetStateAsync();
        _drivers = await AgentUpdates.ListDriversAsync();
    }

    protected override void View(U u)
    {
        u.Header("Drivers & updates", $"Updates and hardware drivers for {Agent.Host}", "lucide:download",
            U.Small(_working ? "Working…" : "Check now", () => { if (!_working) _ = CheckNow(); }, "lucide:refresh-cw"));

        bool ok = _state.IsOn("ok") || _state["updates"] is JsonArray;
        bool busy = _state.IsOn("busy") || _working;
        bool pendingRestart = _state.IsOn("pending_restart");
        var updates = _state.Rows("updates");
        var history = _state.Rows("history");
        var devices = _drivers.Rows("devices");
        var problems = _drivers.Rows("problems");
        var lastSearch = _state.Txt("last_search");

        string headline;
        string kiloHint;
        if (!ok)
        {
            headline = "Could not reach KILO-Shell Agent";
            kiloHint = "KILO says: Check again in a moment, or ask IT if this keeps happening.";
        }
        else if (pendingRestart)
        {
            headline = "A restart will finish your updates";
            kiloHint = "KILO says: Save your work first. You can restart now or postpone it for later.";
        }
        else if (updates.Count > 0)
        {
            headline = $"{Fmt.S(updates.Count, "approved update")} ready to install";
            kiloHint = "KILO says: Pick the updates you want below and select Install selected.";
        }
        else if (lastSearch == "" || !Env.Windows)
        {
            headline = "Not checked yet";
            kiloHint = "KILO says: Select Check now and I'll look for updates.";
        }
        else
        {
            headline = "This PC looks up to date";
            kiloHint = "KILO says: Everything approved by IT is installed. You can check again anytime.";
        }

        // Big friendly state card with KILO's hint
        u.Panel("", "", p =>
        {
            p.Add(K.Text(headline, 20, P.Text, 700));
            p.Faint(kiloHint);
            if (_statusMsg != "") p.Note(_statusMsg, "info");
            if (lastSearch != "") p.Faint($"Last checked: {Fmt.When(lastSearch)}");
            if (busy) p.Progress(_state.Txt("message", "Working on updates…"), Math.Max(5, _state.Dbl("percent")), $"{_state.Num("percent")}%", "info");
            p.Row(
                pendingRestart ? U.Primary("Restart now", () => Ask("Restart this PC?", "Save your open files first. Your PC will restart in 15 seconds.", "Restart now", () => RestartNow(), false), "lucide:rotate-cw") : null,
                pendingRestart ? U.Btn("Restart later (1 hour)", () => _ = PostponeRestart(60), "lucide:clock") : null,
                !busy && _selected.Count > 0 ? U.Primary($"Install selected ({_selected.Count})", () => _ = InstallSelected(), "lucide:download") : null);
        });

        if (_state.IsOn("preview"))
            u.Note("This is a preview on Linux. Live update and driver checks run on Windows.", "info");

        u.Tabs(_tab, t => { _tab = t; Redraw(); },
            ("updates", $"Updates ({updates.Count})", "lucide:download"),
            ("drivers", $"Drivers ({devices.Count})", "lucide:cpu"),
            ("history", $"History ({history.Count})", "lucide:clock"));

        if (_tab == "updates")
        {
            u.Panel("Available updates", "Approved by IT for this PC", p =>
            {
                p.Items(updates, (i, r) =>
                {
                    var id = r.Txt("id");
                    bool checkedOn = _selected.Contains(id);
                    var kbs = string.Join(", ", r.List("kb").Select(x => x?.ToString() ?? "").Where(x => x != ""));
                    var sub = Fmt.Join(kbs, r.Txt("type") == "driver" ? "Driver" : "Windows", Fmt.Bytes(r.Dbl("size")),
                        r.IsOn("needs_restart") ? "Needs restart" : "");
                    var toggle = new Toggle(checkedOn, on => { if (on) _selected.Add(id); else _selected.Remove(id); Redraw(); });
                    i.Item(r.Txt("title"), sub, toggle, () => { if (!_selected.Add(id)) _selected.Remove(id); Redraw(); },
                        r.IsOn("downloaded") ? U.Badge("Ready", "ok") : U.Badge("Download", "info"));
                }, "No approved updates are waiting right now.");
            });
        }
        else if (_tab == "drivers")
        {
            var sdio = _drivers["sdio"] as JsonObject ?? new JsonObject();
            if (sdio.Txt("message") != "")
                u.Note(sdio.Txt("message"), problems.Count > 0 ? "warn" : "info");

            if (problems.Count > 0)
            {
                u.Panel("Devices with problems", $"{problems.Count} need attention", p =>
                {
                    p.Items(problems, (i, dr) =>
                        i.Item(dr.Txt("name"), $"Code {dr.Num("error_code")}: {dr.Txt("problem")}", null, null, U.Badge("Problem", "crit")));
                });
            }

            u.Panel("Installed drivers", $"{devices.Count} devices found", p =>
            {
                p.Items(devices.Take(120), (i, dr) =>
                    i.Item(dr.Txt("name"), Fmt.Join(dr.Txt("provider"), dr.Txt("version"), dr.Txt("date")), null, null,
                        dr.IsOn("has_problem") ? U.Badge("Problem", "crit") : dr.IsOn("signed") ? U.Badge("Signed", "ok") : null),
                    "No drivers listed yet.");
            }, Agent.Exempt ? U.Small("Install drivers (IT)", () => Ask("Install drivers?", "KILO-Shell Agent will try to make a System Restore point first. Only verified driver tools run.", "Install", () => InstallDrivers(), false)) : null);
        }
        else
        {
            u.Panel("Recent history", "Last 50 updates", p =>
            {
                p.Items(history, (i, h) =>
                {
                    var res = h.Txt("result");
                    i.Item(h.Txt("title"), Fmt.Join(h.Txt("operation"), Fmt.When(h.Txt("date"))), null, null,
                        U.Badge(res.Replace("_", " "), res == "succeeded" ? "ok" : res == "failed" ? "crit" : "warn"));
                }, "No update history yet.");
            });
        }
    }

    async Task CheckNow()
    {
        _working = true;
        _statusMsg = "Checking for updates…";
        Redraw();
        var res = await AgentUpdates.CheckUpdatesAsync();
        _working = false;
        if (res.IsOn("ok") || res["updates"] is JsonArray)
        {
            _state = res;
            _statusMsg = "Check finished.";
        }
        else
        {
            _statusMsg = res.Txt("error", "Could not check for updates.");
            Overlay.I.Toast(_statusMsg, true);
        }
        Redraw();
    }

    async Task InstallSelected()
    {
        if (_selected.Count == 0) return;
        _working = true;
        _statusMsg = "Installing selected updates…";
        Redraw();
        var res = await AgentUpdates.InstallUpdatesAsync(_selected.ToList());
        _working = false;
        if (res.IsOn("ok"))
        {
            _selected.Clear();
            _statusMsg = "Updates finished.";
            Overlay.I.Toast(_statusMsg);
            _state = await AgentUpdates.GetStateAsync();
        }
        else
        {
            _statusMsg = res.Txt("error", "Could not install updates.");
            Overlay.I.Toast(_statusMsg, true);
        }
        Redraw();
    }

    async Task InstallDrivers()
    {
        _working = true;
        _statusMsg = "Running driver update tool…";
        Redraw();
        var res = await AgentUpdates.InstallDriversAsync();
        _working = false;
        if (res.IsOn("ok"))
        {
            _statusMsg = "Driver update finished.";
            Overlay.I.Toast(_statusMsg);
            _drivers = await AgentUpdates.ListDriversAsync();
        }
        else
        {
            _statusMsg = res.Txt("error", "Driver tool is not ready.");
            Overlay.I.Toast(_statusMsg, true);
        }
        Redraw();
    }

    async Task PostponeRestart(int minutes)
    {
        var res = await AgentUpdates.PostponeRestartAsync(minutes);
        if (res.IsOn("ok")) Overlay.I.Toast("Restart postponed.");
        else Overlay.I.Toast(res.Txt("error", "Could not postpone the restart."), true);
        _state = await AgentUpdates.GetStateAsync();
        Redraw();
    }

    async Task RestartNow()
    {
        var res = await AgentUpdates.RestartNowAsync();
        if (res.IsOn("ok")) Overlay.I.Toast(res.Txt("message", "Restarting…"));
        else Overlay.I.Toast(res.Txt("error", "Could not restart this PC."), true);
    }
}

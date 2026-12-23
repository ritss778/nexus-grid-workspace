// Log search (web: pages/Logs.tsx): search Loki logs across machines, services and levels with volume chart, live mode and download.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Shell;
using Nexus.Shell.Ui;

namespace Nexus.Shell.Pages;

[Route("/logs", Area = "feature:estate")]
public partial class LogsPage : Live
{
    static readonly (int min, string label)[] Ranges = { (15, "Last 15 min"), (60, "Last 1 hour"), (360, "Last 6 hours"), (1440, "Last 24 hours"), (10080, "Last 7 days") };
    string _host = "", _unit = "", _level = "", _q = "", _queryErr = "";
    int _minutes = 60, _open = -1;
    bool _live, _busy;
    protected override string Title => "Logs"; protected override string HeadIcon => "lucide:file-text"; protected override double Every => _live ? 5 : 0;

    protected override async Task Load()
    {
        if (!D.ContainsKey("meta")) await Get("meta", "/api/logs/meta", true);
        await RunQuery();
    }

    async Task RunQuery()
    {
        var qs = new List<string> { $"minutes={_minutes}", "limit=400" };
        if (_host != "") qs.Add($"host={Uri.EscapeDataString(_host)}");
        if (_unit != "") qs.Add($"unit={Uri.EscapeDataString(_unit)}");
        if (_level != "") qs.Add($"level={Uri.EscapeDataString(_level)}");
        if (_q != "") qs.Add($"q={Uri.EscapeDataString(_q)}");
        _busy = true;
        var (d, err, _) = await Api.Call("GET", "/api/logs/query?" + string.Join("&", qs));
        _busy = false;
        if (err != "") { _queryErr = err; if (!Loaded) Err = err; }
        else { _queryErr = ""; D["res"] = d; }
        Redraw();
    }

    static string LevelTone(string l) => Regex.IsMatch(l, "^(err|error|crit|critical|alert|emerg|fatal)", RegexOptions.IgnoreCase) ? "crit"
        : Regex.IsMatch(l, "^warn", RegexOptions.IgnoreCase) ? "warn"
        : Regex.IsMatch(l, "^(debug|trace)", RegexOptions.IgnoreCase) ? "dim" : "";

    static string FmtTs(double ms)
    {
        if (ms <= 0) return "";
        var t = ms > 1e11 ? DateTimeOffset.FromUnixTimeMilliseconds((long)ms) : DateTimeOffset.FromUnixTimeSeconds((long)ms);
        return t.LocalDateTime.ToString("MMM d, HH:mm:ss");
    }

    static string FmtShortTime(double ms)
    {
        if (ms <= 0) return "";
        var t = ms > 1e11 ? DateTimeOffset.FromUnixTimeMilliseconds((long)ms) : DateTimeOffset.FromUnixTimeSeconds((long)ms);
        return t.LocalDateTime.ToString("HH:mm");
    }

    static string IsoTs(double ms)
    {
        if (ms <= 0) return "";
        var t = ms > 1e11 ? DateTimeOffset.FromUnixTimeMilliseconds((long)ms) : DateTimeOffset.FromUnixTimeSeconds((long)ms);
        return t.UtcDateTime.ToString("o");
    }

    void DownloadLogs(List<JsonNode> rows)
    {
        var text = string.Join("\n", rows.Select(r => $"{IsoTs(r.Dbl("t"))}\t{r.Txt("host")}\t{r.Txt("unit")}\t{r.Txt("level")}\t{r.Txt("line")}"));
        var dir = System.IO.Path.Combine(System.Environment.GetFolderPath(System.Environment.SpecialFolder.UserProfile), "Downloads");
        System.IO.Directory.CreateDirectory(dir);
        var f = System.IO.Path.Combine(dir, "logs.txt");
        for (int i = 1; System.IO.File.Exists(f); i++) f = System.IO.Path.Combine(dir, $"logs ({i}).txt");
        try { System.IO.File.WriteAllText(f, text); Overlay.I.Toast($"Saved in Downloads: {System.IO.Path.GetFileName(f)}", false, "Open", () => Godot.OS.ShellOpen(f)); }
        catch (Exception) { Overlay.I.Toast("The file could not be saved.", true); }
    }

    static List<(string id, string label)> Opts(string label, JsonNode? meta, string key)
    {
        var list = new List<(string, string)> { ("", $"{label}: all") };
        foreach (var x in meta.List(key)) { var s = x?.ToString() ?? ""; if (s != "") list.Add((s, s)); }
        return list;
    }

    protected override void View(U u)
    {
        var meta = D["meta"]; var res = D["res"];
        var rows = res.Rows("rows");
        bool trunc = res.IsOn("truncated");
        var vol = res.List("volume").OfType<JsonArray>().Where(a => a.Count >= 2).ToList();

        u.Header("Logs", "Search what the servers, firewall, domain controller and apps have written — all in one place.", "lucide:file-text");

        u.Panel("", "", p =>
        {
            var searchBox = p.Search("lg-q", "Search the text, e.g. failed password", _q, s => { _q = s; _ = RunQuery(); }, 220, 0.35);
            searchBox.SizeFlagsHorizontal = Godot.Control.SizeFlags.ExpandFill;
            var bar = K.H(8);
            bar.AddChild(searchBox);
            bar.AddChild(U.Select(_host, Opts("Machine", meta, "host"), v => { _host = v; _ = RunQuery(); }, 150));
            bar.AddChild(U.Select(_unit, Opts("Service", meta, "unit"), v => { _unit = v; _ = RunQuery(); }, 150));
            bar.AddChild(U.Select(_level, Opts("Level", meta, "level"), v => { _level = v; _ = RunQuery(); }, 125));
            bar.AddChild(U.Select(_minutes.ToString(), Ranges.Select(r => (r.min.ToString(), r.label)), v => { _minutes = int.Parse(v); _ = RunQuery(); }, 135));
            bar.AddChild(U.Primary(_busy ? "Searching…" : "Search", () => _ = RunQuery(), "lucide:search", !_busy));
            bar.AddChild(U.T("Live", 13, 500).Center());
            bar.AddChild(U.Switch(_live, on => { _live = on; Redraw(); }).Center());
            bar.AddChild(U.Btn("Download", () => DownloadLogs(rows), "lucide:download", "", rows.Count > 0));
            p.Add(bar);

            if (_queryErr != "") p.Note(_queryErr, "crit");
            if (vol.Count >= 2)
            {
                var vals = vol.Select(a => a[1] is JsonValue jv && jv.TryGetValue<double>(out var dv) ? dv : (a[1] is JsonValue jl && jl.TryGetValue<long>(out var lv) ? (double)lv : 0)).ToArray();
                var labels = vol.Select(a => a[0] is JsonValue jv && jv.TryGetValue<double>(out var t) ? FmtShortTime(t) : "").ToList();
                p.Chart(ChartKind.Columns, labels, new[] { ("Volume", vals) }, 84, v => $"{v:0}");
            }
            if (res != null)
                p.Faint($"{rows.Count}{(trunc ? "+" : "")} lines · newest first{(trunc ? " · showing the latest 400, narrow the search to see more" : "")}");
        });

        u.Panel("Log lines", "", p =>
        {
            if (rows.Count == 0) { p.EmptyBox("Nothing matched. Try a longer time range or fewer filters."); return; }
            var v = K.V(2);
            for (int i = 0; i < rows.Count; i++)
            {
                int idx = i; var r = rows[idx];
                var tone = LevelTone(r.Txt("level"));
                var line = r.Txt("line");
                bool isOpen = _open == idx;
                var copyText = $"{IsoTs(r.Dbl("t"))} {r.Txt("host")} {r.Txt("unit")} {line}";

                var tc = tone == "crit" ? P.Crit : tone == "warn" ? P.Warn : Godot.Colors.Transparent;
                var bg = tone == "crit" ? Tokens.With(P.Crit, 0.08f) : Godot.Colors.Transparent;
                var bx = K.Box(bg, 8, null, 0, 10, 6);
                if (tone is "crit" or "warn") { bx.BorderWidthLeft = 3; bx.BorderColor = tc; }

                var rowBox = K.H(10);
                var ts = K.Text(FmtTs(r.Dbl("t")), 11.5f, P.Muted, 400);
                ts.LabelSettings.Font = Fonts.MonoFont;
                ts.CustomMinimumSize = new Godot.Vector2(142, 0);
                var host = K.Text(r.Txt("host"), 12, P.Text, 600).Ellipsis();
                host.LabelSettings.Font = Fonts.MonoFont;
                host.CustomMinimumSize = new Godot.Vector2(105, 0);
                var unit = K.Text(r.Txt("unit"), 12, P.Muted, 400).Ellipsis();
                unit.LabelSettings.Font = Fonts.MonoFont;
                unit.CustomMinimumSize = new Godot.Vector2(130, 0);

                var msgCol = K.V(4);
                msgCol.SizeFlagsHorizontal = Godot.Control.SizeFlags.ExpandFill;
                var msgLbl = isOpen ? U.Wrap(line, 12, P.Text2) : K.Text(line, 12, P.Text2).Ellipsis();
                msgLbl.LabelSettings.Font = Fonts.MonoFont;
                msgCol.AddChild(msgLbl);
                if (isOpen) msgCol.AddChild(U.Small("Copy line", () => Copy(copyText, "Copied line"), "lucide:copy"));

                rowBox.AddChild(ts);
                rowBox.AddChild(host);
                rowBox.AddChild(unit);
                rowBox.AddChild(msgCol);

                var hit = new Hit { Normal = bx, Hover = K.Box(Tokens.With(P.Text, 0.06f), 8, null, 0, 10, 6), Click = () => { _open = isOpen ? -1 : idx; Redraw(); } };
                if (tone == "dim") hit.Modulate = new Godot.Color(1, 1, 1, 0.6f);
                hit.AddChild(rowBox);
                v.AddChild(hit);
            }
            p.Add(v);
        });
    }
}

// Task Manager (/taskmanager, web: pages/TaskManager.tsx): inspect machines, sessions, processes, services, network, sign-ins and audit log.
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

[Route("/taskmanager", Area = "tab:taskmgr")]
public partial class TaskManagerPage : Live
{
    protected override string Title => "Task Manager";
    protected override string HeadIcon => "lucide:activity";
    protected override double Every => 10;

    static readonly (string id, string label, string icon, string parts)[] TabsDef =
    {
        ("ov", "Overview", "lucide:activity", "sess,procs,svc"),
        ("users", "Users", "lucide:users", "sess,hist"),
        ("procs", "Processes", "lucide:layers", "procs"),
        ("svc", "Services", "lucide:settings", "svc"),
        ("net", "Network", "lucide:network", "net"),
        ("hist", "Sign-ins", "lucide:clock", "hist,sess"),
        ("act", "Activity", "lucide:history", ""),
    };

    static readonly Dictionary<int, string> SvcPorts = new()
    {
        [22] = "SSH", [53] = "DNS", [80] = "HTTP", [389] = "LDAP", [443] = "HTTPS", [445] = "SMB",
        [636] = "LDAPS", [1433] = "SQL Server", [3389] = "Remote Desktop", [5985] = "WinRM",
    };

    string _curId = "", _tab = "ov", _q = "", _userFilter = "all", _procSort = "cpu", _svcFilter = "running", _netFilter = "est", _snapErr = "";
    bool _hideSys = true, _forceNext;
    int _tick;
    JsonObject _snap = new();

    string TmUrl(string p) => $"{Api.Base}/taskmgr/api/{p}";

    protected override async Task Load()
    {
        bool needGuests = !D.ContainsKey("guests") || _tick++ % 2 == 0;
        if (!D.ContainsKey("me")) await Get("me", TmUrl("me"));
        var me = D.GetValueOrDefault("me");
        if (me == null || !me.IsOn("allowed")) return;

        if (needGuests)
        {
            await Get("guests", TmUrl("guests"), true);
            if (_curId == "")
            {
                var sorted = SortedGuests();
                _curId = sorted.FirstOrDefault(g => Regex.IsMatch(g.Txt("name"), "^ERP", RegexOptions.IgnoreCase)).Txt("id");
                if (_curId == "") _curId = sorted.FirstOrDefault().Txt("id");
                if (_curId == "") _curId = "__all__";
            }
        }

        if (_curId == "" || _curId == "__all__") return;
        if (_tab == "act")
        {
            await Get("audit", TmUrl("audit"), true);
            return;
        }

        var parts = TabsDef.FirstOrDefault(t => t.id == _tab).parts ?? "sess,procs,svc";
        var force = _forceNext ? "&force=1" : "";
        _forceNext = false;
        var (res, err, _) = await Api.Call("GET", TmUrl($"snap?t={Uri.EscapeDataString(_curId)}&parts={parts}{force}"));
        if (err != "") { _snapErr = err; return; }
        _snapErr = "";
        if (res is JsonObject obj)
            foreach (var kv in obj) _snap[kv.Key] = kv.Value?.DeepClone();
    }

    List<JsonNode> SortedGuests() => D.GetValueOrDefault("guests").Rows("guests")
        .OrderBy(g => g.Num("vmid") > 0 ? g.Num("vmid") : 9999).ToList();

    bool CanOp(string op)
    {
        var me = D.GetValueOrDefault("me");
        return me != null && (me.IsOn("full") || !me.List("cannot").Any(x => x?.ToString() == op));
    }

    static bool IsSvcRun(JsonNode x) => Regex.IsMatch(x.Txt("active"), "^(active|Running|reloading|activating)$");
    static bool IsSvcStop(JsonNode x) => Regex.IsMatch(x.Txt("active"), "^(inactive|Stopped|dead)$");
    static bool IsSvcFail(JsonNode x) => x.Txt("active") == "failed";

    static string FmtDur(double s)
    {
        if (s <= 0) return "—";
        int d = (int)(s / 86400), h = (int)((s % 86400) / 3600), m = (int)((s % 3600) / 60);
        return d > 0 ? $"{d}d {h}h" : h > 0 ? $"{h}h {m}m" : $"{m}m";
    }

    static string FmtTs(JsonNode n, string key)
    {
        var sec = n.Dbl(key);
        if (sec <= 0) return "—";
        return DateTimeOffset.FromUnixTimeSeconds((long)sec).LocalDateTime.ToString("g");
    }

    async Task RunAct(JsonObject body)
    {
        if (_curId == "" || _curId == "__all__") return;
        body["t"] = _curId;
        var (res, err, _) = await Api.Call("POST", TmUrl("act"), body);
        if (err != "") { Overlay.I.Toast(err, true); return; }
        Overlay.I.Toast(res.Txt("msg", "Done"));
        D.Remove("audit");
        _forceNext = true;
        await Task.Delay(600);
        if (IsInstanceValid(this)) _ = Reload();
    }

    void AskAct(JsonObject body, string title, string text, bool danger = false) =>
        Ask(title, text, title.Split(' ')[0] is "Sign" ? "Sign out" : title.Split(' ')[0], () => RunAct(body), danger);

    protected override void View(U u)
    {
        var me = D.GetValueOrDefault("me");
        if (me == null)
        {
            u.Header("Task Manager", "", "lucide:activity");
            var ev = K.V(0);
            new U(ev, this).Empty("Could not load Task Manager", "Try again.", "lucide:alert-circle", U.Small("Retry", () => _ = Reload()));
            u.Add(K.Panel(Parts.GlassBox(12), ev));
            return;
        }
        if (!me.IsOn("allowed"))
        {
            u.Header("Task Manager", "", "lucide:activity");
            var ev = K.V(0);
            new U(ev, this).Empty("Task Manager isn't enabled for your account. Ask IT.", "", "lucide:lock");
            u.Add(K.Panel(Parts.GlassBox(12), ev));
            return;
        }

        var scopeText = me.IsOn("full") ? "every machine" : string.Join(", ", me.List("scope").Select(x => x?.ToString() ?? ""));
        u.Header("Task Manager", Fmt.Join(me.Txt("name"), scopeText), "lucide:activity",
            U.Small("Refresh", () => { _forceNext = true; _ = Reload(); }, "lucide:refresh-cw"));

        var guests = SortedGuests();
        var mFlow = new Godot.HFlowContainer { MouseFilter = Godot.Control.MouseFilterEnum.Ignore };
        mFlow.AddThemeConstantOverride("h_separation", 8);
        mFlow.AddThemeConstantOverride("v_separation", 8);
        mFlow.AddChild(MachinePill("__all__", "All machines", $"{guests.Count}", _curId == "__all__", null, "lucide:layout-grid"));
        foreach (var g in guests)
        {
            var gid = g.Txt("id");
            bool up = g.Txt("status") == "running";
            var cpuTxt = up && g["cpu"] != null ? $"{(int)Math.Round(g.Dbl("cpu") * 100)}%" : "";
            mFlow.AddChild(MachinePill(gid, g.Txt("name"), cpuTxt, _curId == gid, up, ""));
        }
        u.Add(K.Panel(Parts.GlassBox(14, 12, 10), mFlow));

        if (_curId == "__all__")
        {
            DrawFleet(u, guests);
            return;
        }

        var cur = guests.FirstOrDefault(g => g.Txt("id") == _curId);
        if (cur == null) return;

        bool isWin = cur.Txt("os") == "windows";
        var sessions = _snap.Rows("sessions");
        var procs = _snap.Rows("procs");
        var svcs = _snap.Rows("services");
        var nets = _snap.Rows("net");
        var discCount = sessions.Count(s => s.Txt("status") == "Disconnected");

        var memTotal = _snap["mem"].Dbl("total");
        var memAvail = _snap["mem"].Dbl("avail");
        var memPct = memTotal > 0 ? Math.Round((memTotal - memAvail) / memTotal * 100) : 0;
        var disks = _snap.Rows("disks");
        var minDisk = disks.OrderBy(d => d.Dbl("size") > 0 ? d.Dbl("free") / d.Dbl("size") : 1).FirstOrDefault();
        var diskSize = minDisk.Dbl("size");
        var diskFree = minDisk.Dbl("free");
        var diskPct = diskSize > 0 ? Math.Round((diskSize - diskFree) / diskSize * 100) : 0;

        u.Panel(cur.Txt("name"), Fmt.Join(
            _snap.Txt("osname", isWin ? "Windows" : "Linux"),
            cur.Txt("kind") == "host" ? "Proxmox host" : $"{cur.Txt("kind").ToUpperInvariant()} {cur.Txt("vmid")}",
            _snap.Dbl("uptime") > 0 ? $"up {FmtDur(_snap.Dbl("uptime"))}" : "",
            _snap.Dbl("fetched") > 0 ? $"updated {DateTimeOffset.FromUnixTimeSeconds((long)_snap.Dbl("fetched")).LocalDateTime:HH:mm:ss}" : ""), p =>
        {
            if (_snap.Count == 0) return;
            var cpu = _snap.Dbl("cpu");
            var cpuTone = cpu > 85 ? "crit" : cpu > 65 ? "warn" : "";
            var memTone = memPct > 90 ? "crit" : memPct > 75 ? "warn" : "";
            var diskTone = diskPct > 90 ? "crit" : diskPct > 80 ? "warn" : "";
            var kGrid = new AutoGrid(140, 10);
            kGrid.AddChild(TmKpi("CPU", _snap["cpu"] != null ? $"{Math.Round(cpu)}%" : "—", "", cpuTone, _snap["cpu"] != null ? Math.Min(100, cpu) : null));
            kGrid.AddChild(TmKpi($"Memory ({memPct:0}%)", memTotal > 0 ? $"{Fmt.Bytes(memAvail)} free" : "—", "", memTone, memTotal > 0 ? memPct : null));
            kGrid.AddChild(TmKpi($"Disk {minDisk.Txt("mount")}", minDisk != null ? $"{Fmt.Bytes(diskFree)} free" : "—", "", diskTone, minDisk != null ? diskPct : null));
            kGrid.AddChild(TmKpi("Users", $"{sessions.Count}", discCount > 0 ? $"{discCount} disconnected" : "all active", discCount > 0 ? "warn" : "", null));
            kGrid.AddChild(TmKpi("Processes", procs.Count > 0 ? $"{procs.Count}" : "—", svcs.Count > 0 ? $"{svcs.Count(IsSvcRun)} services running" : "loaded", "", null));
            p.Add(kGrid);
        }, cur.Txt("status") != "running" ? U.Badge(cur.Txt("status"), "crit") : null);

        var tabItems = TabsDef.Select(t =>
        {
            int cnt = t.id switch { "users" => sessions.Count, "procs" => procs.Count, "svc" => svcs.Count, "net" => nets.Count, _ => 0 };
            return (t.id, cnt > 0 ? $"{t.label} ({cnt})" : t.label, (string?)t.icon);
        }).ToArray();
        u.Add(U.Pills(_tab, id => { _tab = id; _q = ""; _ = Reload(); }, false, tabItems));

        if (_snapErr != "")
            u.Note(_snapErr, "crit", U.Small("Retry", () => { _snapErr = ""; _forceNext = true; _ = Reload(); }));

        var ql = _q.Trim().ToLowerInvariant();
        bool MatchQ(params string[] vals) => ql == "" || vals.Any(v => v.ToLowerInvariant().Contains(ql));

        switch (_tab)
        {
            case "ov": DrawOverview(u, minDisk, diskPct, svcs, procs, discCount); break;
            case "users": DrawUsers(u, cur, isWin, sessions, discCount, MatchQ); break;
            case "procs": DrawProcs(u, isWin, procs, MatchQ); break;
            case "svc": DrawSvcs(u, svcs, MatchQ); break;
            case "net": DrawNet(u, nets, MatchQ); break;
            case "hist": DrawHistory(u, isWin, _snap.Rows("history"), MatchQ); break;
            case "act": DrawAudit(u); break;
        }
    }

    void DrawFleet(U u, List<JsonNode> guests)
    {
        int running = guests.Count(g => g.Txt("status") == "running");
        u.Panel("All Machines", $"{running} running of {guests.Count}", p =>
        {
            p.Table("tm-fleet", guests, new[]
            {
                new Col("Machine", g => g.Txt("name"), Flex: 2, Weight: 600),
                new Col("Type", g => $"{(g.Txt("kind") == "host" ? "Host" : $"{g.Txt("kind").ToUpperInvariant()} {g.Txt("vmid")}")} · {g.Txt("os", "linux")}", Flex: 2, Muted: true),
                new Col("Status", g => U.Badge(g.Txt("status"), g.Txt("status") == "running" ? "ok" : ""), W: 110),
                new Col("CPU", g => g["cpu"] != null ? $"{(int)Math.Round(g.Dbl("cpu") * 100)}%" : "—", W: 80, Right: true),
                new Col("Memory", g => g.Dbl("maxmem") > 0 ? $"{(int)Math.Round(100 * g.Dbl("mem") / g.Dbl("maxmem"))}% ({Fmt.Bytes(g.Dbl("mem"))})" : "—", Flex: 1.5f, Right: true),
                new Col("", g => U.Small("Inspect", () => { _curId = g.Txt("id"); _snap = new JsonObject(); _ = Reload(); }), W: 90, Right: true),
            }, g => { _curId = g.Txt("id"); _snap = new JsonObject(); _ = Reload(); }, "No machines.");
        });
    }

    void DrawOverview(U u, JsonNode? minDisk, double diskPct, List<JsonNode> svcs, List<JsonNode> procs, int discCount)
    {
        if (_snap.Count == 0) { u.Empty("Loading machine snapshot…"); return; }
        var autoStopped = svcs.Where(s => Regex.IsMatch(s.Txt("start"), "^(Auto|enabled)$") && !IsSvcRun(s)).ToList();
        var topCpu = procs.OrderByDescending(p => p.Dbl("cpu")).Take(5).ToList();
        var topMem = procs.OrderByDescending(p => p.Dbl("mem")).Take(3).ToList();

        u.Cols(new[] { 1f, 1f },
            left => left.Panel("Health & Attention", "", p =>
            {
                bool any = false;
                if (minDisk != null && diskPct >= 80)
                {
                    any = true;
                    p.Note($"Disk {minDisk.Txt("mount")} is {diskPct:0}% full — {Fmt.Bytes(minDisk.Dbl("free"))} free of {Fmt.Bytes(minDisk.Dbl("size"))}", "warn");
                }
                if (autoStopped.Count > 0)
                {
                    any = true;
                    var names = string.Join(", ", autoStopped.Take(3).Select(x => x.Txt("desc", x.Txt("name"))));
                    p.Item($"{autoStopped.Count} automatic service(s) not running", names, null, () => { _svcFilter = "stopped"; _tab = "svc"; _ = Reload(); }, U.Badge("Warning", "warn"));
                }
                if (discCount > 0)
                {
                    any = true;
                    p.Item($"{discCount} disconnected session(s)", "Still holding memory & licences", null, () => { _userFilter = "Disconnected"; _tab = "users"; _ = Reload(); }, U.Badge("Warning", "warn"));
                }
                if (!any) p.Note("Machine looks healthy — No disk, service, or session warnings", "ok");
            }),
            right => right.Panel("Busiest — CPU & RAM", "", p =>
            {
                foreach (var x in topCpu)
                    p.Item(x.Txt("name"), Fmt.Join(x.Txt("user"), x.Txt("pid")), null, null, U.T($"{x.Dbl("cpu"):0.0}%", 13, 650));
                if (topMem.Count > 0)
                {
                    p.Line2();
                    foreach (var x in topMem)
                        p.Item(x.Txt("name"), "RAM", null, null, U.T(Fmt.Bytes(x.Dbl("mem")), 13, 650));
                }
            }, U.Small("All processes →", () => { _tab = "procs"; _ = Reload(); })));
    }

    void DrawUsers(U u, JsonNode cur, bool isWin, List<JsonNode> sessions, int discCount, Func<string[], bool> matchQ)
    {
        var filtered = sessions.Where(s => (_userFilter == "all" || s.Txt("status") == _userFilter) && matchQ(new[] { s.Txt("user"), s.Txt("from"), s.Txt("client"), s.Txt("via") })).ToList();
        u.Panel("Users", $"{filtered.Count}", p =>
        {
            var sq = p.Search("q-u", "Search user, IP, or client…", _q, s => { _q = s; Redraw(); }, 220);
            sq.SizeFlagsHorizontal = Godot.Control.SizeFlags.ExpandFill;
            p.Bar(sq,
                U.Seg(_userFilter, v => { _userFilter = v; Redraw(); }, ("all", "All"), ("Connected", "Connected"), ("Idle", "Idle"), ("Disconnected", "Disconnected")),
                isWin && discCount > 0 && CanOp("logoutdisc")
                    ? U.Small($"Sign out disconnected ({discCount})", () => AskAct(new JsonObject { ["op"] = "logoutdisc" }, "Sign out disconnected", $"Sign out all {discCount} disconnected session(s) on {cur.Txt("name")}?", true), "", "danger")
                    : null);
            p.Table("tm-users", filtered, new[]
            {
                new Col("User", s => s.Txt("user"), Flex: 2, Weight: 600),
                new Col("Session", s => s.Txt("tty", $"session {s.Txt("id")}"), Flex: 1.2f, Muted: true),
                new Col("Status", s => U.Badge(s.Txt("status", "Active"), s.Txt("status") == "Connected" ? "ok" : s.Txt("status") == "Disconnected" ? "warn" : ""), W: 120),
                new Col("From", s => s.Txt("from", s.Txt("client", "—")), Flex: 1.5f, Muted: true),
                new Col("Idle", s => s.Txt("idle", "—"), W: 90, Muted: true),
                new Col("", s =>
                {
                    var sid = s.Txt("id"); var usr = s.Txt("user"); var st = s.Txt("status");
                    return U.RowOf(
                        isWin && st != "Disconnected" && CanOp("msg") ? U.Small("Message", () => OpenMsgModal(sid, usr)) : null,
                        isWin && st != "Disconnected" && CanOp("disconnect") ? U.Small("Disconnect", () => AskAct(new JsonObject { ["op"] = "disconnect", ["sid"] = sid }, "Disconnect session", $"Disconnect {usr}?")) : null,
                        CanOp("logout") ? U.Small("Sign out", () => AskAct(new JsonObject { ["op"] = "logout", ["sid"] = sid }, "Sign out session", $"Sign out {usr} (session {sid})?", true), "", "danger") : null);
                }, W: 230, Right: true),
            }, null, "No matching sessions.");
        });
    }

    void OpenMsgModal(string sid, string user) => Form.Open($"Message {user}", new[]
    {
        F.Text("text", "Message", "", "Message shown on their screen…").Req(),
    }, "Send", async v =>
    {
        await RunAct(new JsonObject { ["op"] = "msg", ["sid"] = sid, ["text"] = v.Txt("text").Trim() });
        return "";
    }, 440);

    void DrawProcs(U u, bool isWin, List<JsonNode> procs, Func<string[], bool> matchQ)
    {
        bool IsSys(JsonNode p) => isWin
            ? p.Num("sid") == 0 || Regex.IsMatch(p.Txt("user"), "^(NT AUTHORITY|NT SERVICE|Window Manager|Font Driver Host)", RegexOptions.IgnoreCase)
            : (p.Txt("user") == "root" && p.Txt("tty") == "") || Regex.IsMatch(p.Txt("user"), "^(systemd-|_|daemon$|messagebus|polkitd|syslog)");

        var filtered = procs
            .Where(p => (!_hideSys || !IsSys(p)) && matchQ(new[] { p.Txt("name"), p.Txt("pid"), p.Txt("user"), p.Txt("cmd"), p.Txt("title"), p.Txt("svc") }))
            .OrderByDescending(p => _procSort == "cpu" ? p.Dbl("cpu") : _procSort == "mem" ? p.Dbl("mem") : 0)
            .ThenBy(p => _procSort == "name" ? p.Txt("name") : "", StringComparer.OrdinalIgnoreCase)
            .Take(150).ToList();

        u.Panel("Processes", $"{filtered.Count}", p =>
        {
            var sq = p.Search("q-p", "Filter by name, PID, user…", _q, s => { _q = s; Redraw(); }, 220);
            sq.SizeFlagsHorizontal = Godot.Control.SizeFlags.ExpandFill;
            p.Bar(sq,
                U.RowOf(U.M("Hide system"), U.Switch(_hideSys, v => { _hideSys = v; Redraw(); })),
                U.Seg(_procSort, v => { _procSort = v; Redraw(); }, ("cpu", "CPU"), ("mem", "RAM"), ("name", "Name")));
            p.Table("tm-procs", filtered, new[]
            {
                new Col("Name", x => x.Txt("name"), Flex: 2, Weight: 600),
                new Col("PID", x => x.Txt("pid"), W: 80, Muted: true),
                new Col("User", x => x.Txt("user", "—"), Flex: 1.2f, Muted: true),
                new Col("CPU", x => x["cpu"] != null ? $"{x.Dbl("cpu"):0.0}%" : "—", W: 80, Right: true),
                new Col("Memory", x => Fmt.Bytes(x.Dbl("mem")), W: 100, Right: true),
                new Col("", x =>
                {
                    if (!CanOp("kill")) return "";
                    int pid = x.Num("pid"); var nm = x.Txt("name");
                    return U.Small("End task", () => AskAct(new JsonObject { ["op"] = "kill", ["pid"] = pid, ["tree"] = false, ["sig"] = "TERM" },
                        "End process", $"End process {nm} (PID {pid})?", true), "", "danger");
                }, W: 96, Right: true),
            }, null, "No matching processes.", 150);
        });
    }

    void DrawSvcs(U u, List<JsonNode> svcs, Func<string[], bool> matchQ)
    {
        var filtered = svcs.Where(x =>
        {
            bool ok = _svcFilter == "all" || (_svcFilter == "running" ? IsSvcRun(x) : _svcFilter == "stopped" ? IsSvcStop(x) : IsSvcFail(x));
            return ok && matchQ(new[] { x.Txt("name"), x.Txt("desc"), x.Txt("runas") });
        }).Take(150).ToList();

        u.Panel("Services", $"{filtered.Count}", p =>
        {
            var sq = p.Search("q-s", "Search service…", _q, s => { _q = s; Redraw(); }, 220);
            sq.SizeFlagsHorizontal = Godot.Control.SizeFlags.ExpandFill;
            p.Bar(sq,
                U.Seg(_svcFilter, v => { _svcFilter = v; Redraw(); }, ("running", "Running"), ("stopped", "Stopped"), ("failed", "Failed"), ("all", "All")));
            p.Table("tm-svc", filtered, new[]
            {
                new Col("Service", x => x.Txt("desc", x.Txt("name")), Flex: 2.2f, Weight: 600),
                new Col("Status", x => U.Badge(x.Txt("active"), IsSvcRun(x) ? "ok" : IsSvcFail(x) ? "crit" : ""), W: 110),
                new Col("Startup", x => x.Txt("start", "—"), W: 100, Muted: true),
                new Col("PID", x => x.Txt("pid", "—"), W: 80, Muted: true),
                new Col("", x =>
                {
                    if (!CanOp("svc")) return "";
                    var name = x.Txt("name");
                    if (!IsSvcRun(x))
                        return U.Small("Start", () => _ = RunAct(new JsonObject { ["op"] = "svc", ["name"] = name, ["do"] = "start" }), "", "primary");
                    return U.RowOf(
                        U.Small("Restart", () => AskAct(new JsonObject { ["op"] = "svc", ["name"] = name, ["do"] = "restart" }, "Restart service", $"Restart {name}?")),
                        U.Small("Stop", () => AskAct(new JsonObject { ["op"] = "svc", ["name"] = name, ["do"] = "stop" }, "Stop service", $"Stop {name}?", true), "", "danger"));
                }, W: 160, Right: true),
            }, null, "No matching services.", 150);
        });
    }

    void DrawNet(U u, List<JsonNode> nets, Func<string[], bool> matchQ)
    {
        var want = _netFilter == "est" ? "Established" : "Listening";
        var filtered = nets.Where(x => x.Txt("state") == want && matchQ(new[] { x.Txt("proc"), x.Txt("local"), x.Txt("peer") })).Take(150).ToList();
        u.Panel("Network", $"{filtered.Count}", p =>
        {
            var sq = p.Search("q-n", "Filter process, IP, or port…", _q, s => { _q = s; Redraw(); }, 220);
            sq.SizeFlagsHorizontal = Godot.Control.SizeFlags.ExpandFill;
            p.Bar(sq,
                U.Seg(_netFilter, v => { _netFilter = v; Redraw(); }, ("est", "Established"), ("lis", "Listening")));
            p.Table("tm-net", filtered, new[]
            {
                new Col("Process", x => x.Txt("proc", "—"), Flex: 1.5f, Weight: 600),
                new Col("Local", x => x.Txt("local"), Flex: 1.5f),
                new Col(_netFilter == "est" ? "Peer" : "Service", x =>
                {
                    if (_netFilter == "est") return x.Txt("peer", "—");
                    var m = Regex.Match(x.Txt("local"), ":(\\d+)$");
                    if (m.Success && int.TryParse(m.Groups[1].Value, out var port))
                        return SvcPorts.TryGetValue(port, out var lbl) ? lbl : $"Port {port}";
                    return "—";
                }, Flex: 1.5f, Muted: true),
            }, null, "No matching sockets.", 150);
        });
    }

    void DrawHistory(U u, bool isWin, List<JsonNode> hist, Func<string[], bool> matchQ)
    {
        var filtered = hist.Where(h => matchQ(new[] { h.Txt("user"), h.Txt("from"), h.Txt("event"), h.Txt("status"), h.Txt("tty") })).Take(120).ToList();
        u.Panel("Sign-ins", isWin ? "Last 48 hours · Remote Desktop events" : "Last 30 sign-ins (wtmp)", p =>
        {
            var sq = p.Search("q-h", "Find a user or IP…", _q, s => { _q = s; Redraw(); }, 220);
            sq.SizeFlagsHorizontal = Godot.Control.SizeFlags.ExpandFill;
            p.Add(sq);
            p.Table("tm-hist", filtered, new[]
            {
                new Col("When", h => h.Dbl("time") > 0 ? FmtTs(h, "time") : FmtTs(h, "start"), Flex: 1.4f, Muted: true),
                new Col(isWin ? "Event" : "Where", h => isWin
                    ? (object)U.Badge(h.Txt("event", "—"), Regex.IsMatch(h.Txt("event"), "Logon|Reconnect", RegexOptions.IgnoreCase) ? "ok" : Regex.IsMatch(h.Txt("event"), "Logoff|Disconnect", RegexOptions.IgnoreCase) ? "warn" : "")
                    : h.Txt("tty", "—"), W: 140),
                new Col("User", h => h.Txt("user", "—").Split('\\')[^1], Flex: 1.2f, Weight: 600),
                new Col("From", h => h.Txt("from", "—"), Flex: 1.2f, Muted: true),
                new Col(isWin ? "Session" : "Length", h => isWin ? h.Txt("session", "—") : h.Txt("dur", "—"), W: 100, Muted: true),
            }, null, "No matching sign-in events.", 120);
        });
    }

    void DrawAudit(U u)
    {
        var log = D.GetValueOrDefault("audit").Rows("log").Take(100).ToList();
        u.Panel("Recent Task Manager Activity", $"{log.Count}", p =>
        {
            p.Table("tm-audit", log, new[]
            {
                new Col("When", a => FmtTs(a, "ts"), Flex: 1.3f, Muted: true),
                new Col("By", a => a.Txt("by", "—"), Flex: 1, Weight: 600),
                new Col("Machine", a => a.Txt("machine", a.Txt("t", "—")), Flex: 1),
                new Col("Action", a => a.Txt("op", "—"), W: 100),
                new Col("Target", a => a.Txt("name", "—"), Flex: 1.2f, Muted: true),
                new Col("Result", a => a.Txt("result", "—"), Flex: 1.4f, Muted: true),
            }, null, "No recorded actions yet.", 100);
        });
    }

    Godot.Control MachinePill(string id, string label, string right, bool on, bool? up, string icon)
    {
        var r = K.H(7);
        if (icon != "") r.AddChild(Icons.Rect(icon, 14, on ? P.Accent : P.Muted));
        else if (up.HasValue)
        {
            var dot = new Godot.Panel { MouseFilter = Godot.Control.MouseFilterEnum.Ignore, CustomMinimumSize = new Godot.Vector2(7, 7), SizeFlagsVertical = Godot.Control.SizeFlags.ShrinkCenter };
            dot.AddThemeStyleboxOverride("panel", K.Box(up.Value ? P.Ok : P.Muted, 4));
            r.AddChild(dot);
        }
        r.AddChild(K.Text(label, 13, on ? P.Accent : P.Text, on ? 600 : 500));
        if (right != "") r.AddChild(K.Text(right, 11, P.Muted));
        var h = new Hit
        {
            Normal = K.Box(on ? Tokens.With(P.Accent, 0.16f) : P.Bg2, 999, on ? Tokens.With(P.Accent, 0.6f) : P.Line, 1, 12, 6),
            Hover = K.Box(on ? Tokens.With(P.Accent, 0.22f) : P.CardSoft, 999, Tokens.With(P.Accent, 0.45f), 1, 12, 6),
            Click = () =>
            {
                if (id == _curId) return;
                _curId = id;
                _snap = new JsonObject();
                _snapErr = "";
                _q = "";
                _ = Reload();
            },
        };
        h.AddChild(r);
        return h;
    }

    static Godot.Control TmKpi(string label, string value, string sub, string tone, double? pct)
    {
        var tc = U.Tone(tone);
        var bg = tc is Godot.Color c ? Tokens.Mix(P.Card, c, 0.08f) : P.Bg2;
        var bd = tc is Godot.Color b ? Tokens.With(b, 0.45f) : P.Line;
        var v = K.V(4);
        v.AddChild(K.Text(label.ToUpperInvariant(), 11, P.Muted, 700).Ellipsis());
        v.AddChild(K.Text(value, 18, tc ?? P.Text, 750).Ellipsis());
        if (pct.HasValue) v.AddChild(U.Meter(pct.Value, tone != "" ? tone : "accent", 5));
        if (sub != "") v.AddChild(K.Text(sub, 11.5f, P.Muted).Ellipsis());
        return K.Panel(K.Box(bg, 14, bd, 1, 12, 10), v);
    }
}

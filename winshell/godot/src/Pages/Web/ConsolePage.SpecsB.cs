// Console definitions (web: consoles/specs.ts) — part B: mdm, nexusmdm, android, assets, fog, servers, hosts, posture, authentik, power, terminal, truenas, apps, vpn, cloudflare, certs, firewall, netscan, pbx, downloads.
using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Nexus.Shell.Data;

namespace Nexus.Shell.Pages;

public partial class ConsolePage
{
    static CSpec SpecMdm() => new()
    {
        Area = "mdm", Title = "Unified MDM", Sub = "Every device in one place · Windows, Linux, macOS, iOS and Android, live map and routes", Icon = "laptop", Group = "devices",
        Overview = new()
        {
            Route = "overview",
            Tiles = d =>
            {
                var c = d?["counts"];
                return new()
                {
                    ("Devices", Fmt.N(c.Dbl("total"), 0), "", "devices"),
                    ("Online now", Fmt.N(c.Dbl("online"), 0), "ok", "devices"),
                    ("In Fleet", Fmt.N(c.Dbl("fleet"), 0), "", ""),
                    ("Remote ready", Fmt.N(c.Dbl("mesh"), 0), "", ""),
                    ("In both", Fmt.N(c.Dbl("both"), 0), "", ""),
                    ("MDM on", Fmt.N(c.Dbl("mdm_on"), 0), "ok", ""),
                    ("Issues", Fmt.N(c.Dbl("issues"), 0), c.Num("issues") > 0 ? "warn" : "", ""),
                    ("Low disk", Fmt.N(c.Dbl("low_disk"), 0), c.Num("low_disk") > 0 ? "warn" : "", ""),
                    ("Apps with CVEs", Fmt.N(c.Dbl("vulnerable_software"), 0), c.Num("vulnerable_software") > 0 ? "warn" : "", ""),
                };
            },
            Lists = d => new()
            {
                ("Windows versions", d.Rows("os_versions").Select(o => (o.Txt("name"), o.Txt("hosts"), "")).ToList()),
                ("Recent activity", d.Rows("activities").Select(a => ($"{a.Txt("actor")} {a.Txt("type").Replace("_", " ")}".Trim(), FmtVal(a.Txt("at"), "date"), "")).ToList()),
            },
        },
        Views = new()
        {
            new()
            {
                Key = "devices", Label = "Devices", Icon = "laptop", Section = "Devices", Route = _ => "devices", Pick = d => d.Rows("devices"), Id = it => it.Txt("key"),
                Title = it => it.Txt("name"),
                Subtitle = it => Fmt.Join(it?["fleet"].Txt("os") != "" ? it?["fleet"].Txt("os") : it?["mesh"].Txt("os"), it?["fleet"].Txt("ip") != "" ? it?["fleet"].Txt("ip") : it?["mesh"].Txt("ip")),
                Status = it => OnBadge(it.IsOn("online")),
                Badges = it => BadgesOf(it?["fleet"] != null ? "Fleet" : ("no Fleet", "warn"), it?["mesh"] != null ? "MeshCentral" : ("no remote", "warn"), it?["fleet"].Num("issues") > 0 ? ($"{it?["fleet"].Num("issues")} issues", "warn") : "", it?["mesh"]?["av"] != null && it?["mesh"].IsOn("av") != true ? ("AV off", "crit") : ""),
                Meter = it => it?["fleet"]?["disk_free_pct"] != null ? (100 - it["fleet"].Dbl("disk_free_pct"), $"Disk {Math.Round(100 - it["fleet"].Dbl("disk_free_pct"))}% used · {it["fleet"].Txt("disk_free_gb")} GB free") : null,
                Fields = new() { new("fleet.model", "Model"), new("fleet.serial", "Serial"), new("mesh.users", "Signed in", "list"), new("fleet.seen", "Last seen", "ago"), new("fleet.memory", "Memory", "bytes"), new("fleet.cpu", "CPU") },
                Filters = new() { ("Online", it => it.IsOn("online")), ("Offline", it => !it.IsOn("online")), ("Issues", it => it?["fleet"].Num("issues") > 0), ("No remote control", it => it?["mesh"] == null), ("No Fleet", it => it?["fleet"] == null) },
                Sorts = new() { ("Name", ByStr(it => it.Txt("name"))), ("Online first", ByNum(it => it.IsOn("online") ? 1 : 0)), ("Least disk free", ByNum(it => 100 - (it?["fleet"]?["disk_free_pct"] != null ? it["fleet"].Dbl("disk_free_pct") : 100))), ("Most issues", ByNum(it => it?["fleet"].Dbl("issues") ?? 0)), ("Last seen", ByNum(it => EpochMs(it?["fleet"].Txt("seen")))) },
                GroupBy = new() { ("Windows version", it => it?["fleet"].Txt("os") != "" ? it["fleet"].Txt("os") : it?["mesh"].Txt("os", "Unknown")), ("Remote-control group", it => it?["mesh"].Txt("group", "No MeshCentral")), ("Model", it => Fmt.Join(it?["fleet"].Txt("vendor"), it?["fleet"].Txt("model")) is { Length: > 0 } j ? j : "Unknown"), ("Status", it => it.IsOn("online") ? "Online" : "Offline") },
                Panels = new()
                {
                    new() { Title = "Hardware, software & policies (Fleet)", Route = it => it?["fleet"] != null || it?["mesh"] != null ? $"device?{(it?["fleet"] != null ? $"fleet={it["fleet"].Txt("id")}" : "")}{(it?["mesh"] != null ? $"&mesh={Uri.EscapeDataString(it["mesh"].Txt("id"))}" : "")}" : null },
                    new() { Title = "Running processes", Route = it => it?["mesh"] != null && it.IsOn("online") ? $"mesh/ps?id={Uri.EscapeDataString(it["mesh"].Txt("id"))}" : null, Pick = d => d is JsonArray ? d : d?["processes"] ?? d?["ps"] },
                    new() { Title = "Services", Route = it => it?["mesh"] != null && it.IsOn("online") ? $"mesh/services?id={Uri.EscapeDataString(it["mesh"].Txt("id"))}" : null, Pick = d => d is JsonArray ? d : d?["services"] },
                    new() { Title = "Live system info (MeshCentral)", Route = it => it?["mesh"] != null ? $"mesh/info?id={Uri.EscapeDataString(it["mesh"].Txt("id"))}" : null },
                },
                Actions = new()
                {
                    new() { Label = "Run script", Route = "", Icon = "play", Quick = true, When = it => it?["mesh"] != null || it?["fleet"] != null, Go = it => $"/consoles/mdm?v=run&pc={Uri.EscapeDataString(it.Txt("key"))}" },
                    new() { Label = "Remote desktop", Route = "mesh/session", Icon = "monitor", Quick = true, When = it => it?["mesh"] != null, Body = (it, _) => new() { ["id"] = it["mesh"].Txt("id"), ["mode"] = "desktop", ["name"] = it.Txt("name") }, Open = (r, _) => SessionUrl(r), ConfirmName = it => it.Txt("name") },
                    new() { Label = "Terminal", Route = "mesh/session", Icon = "terminal", Quick = true, When = it => it?["mesh"] != null, Body = (it, _) => new() { ["id"] = it["mesh"].Txt("id"), ["mode"] = "terminal", ["name"] = it.Txt("name") }, Open = (r, _) => SessionUrl(r), ConfirmName = it => it.Txt("name") },
                    new() { Label = "Files", Route = "mesh/session", Icon = "folder", Quick = true, When = it => it?["mesh"] != null, Body = (it, _) => new() { ["id"] = it["mesh"].Txt("id"), ["mode"] = "files", ["name"] = it.Txt("name") }, Open = (r, _) => SessionUrl(r), ConfirmName = it => it.Txt("name") },
                    new() { Label = "Send message", Route = "mesh/toast", Icon = "message", Multi = true, When = it => it?["mesh"] != null, Form = new() { new() { Key = "title", Label = "Title", Init = _ => "IT" }, new() { Key = "msg", Label = "Message", Type = "textarea", Required = true } }, Body = (it, f) => { var b = CopyObj(f); b["nodeids"] = new JsonArray(it["mesh"].Txt("id")); return b; } },
                    new() { Label = "Run command", Route = "mesh/run", Icon = "terminal", Multi = true, Need = "full", When = it => it?["mesh"] != null, Form = new() { new() { Key = "shell", Label = "Shell", Type = "select", Options = (_, _) => new() { ("powershell", "PowerShell"), ("cmd", "Command prompt") }, Init = _ => "powershell" }, new() { Key = "cmds", Label = "Commands", Type = "textarea", Required = true } }, Body = (it, f) => { var b = CopyObj(f); b["nodeids"] = new JsonArray(it["mesh"].Txt("id")); return b; } },
                    new() { Label = "Refresh inventory", Route = "fleet/refetch", Icon = "refresh", When = it => it?["fleet"] != null, Body = (it, _) => new() { ["id"] = it["fleet"]["id"]?.DeepClone() } },
                    new() { Label = "Wake up", Route = "mesh/power", Icon = "power", Multi = true, When = it => it?["mesh"] != null && !it.IsOn("online"), Body = (it, _) => new() { ["nodeids"] = new JsonArray(it["mesh"].Txt("id")), ["action"] = "wake" } },
                    new() { Label = "Restart", Route = "mesh/power", Icon = "power", Danger = true, Need = "full", Confirm = "type", ConfirmName = it => it.Txt("name"), When = it => it?["mesh"] != null && it.IsOn("online"), Body = (it, _) => new() { ["nodeids"] = new JsonArray(it["mesh"].Txt("id")), ["action"] = "restart", ["confirm"] = "RESTART" } },
                    new() { Label = "Shut down", Route = "mesh/power", Icon = "power", Danger = true, Need = "full", Confirm = "type", ConfirmName = it => it.Txt("name"), When = it => it?["mesh"] != null && it.IsOn("online"), Body = (it, _) => new() { ["nodeids"] = new JsonArray(it["mesh"].Txt("id")), ["action"] = "off", ["confirm"] = "OFF" } },
                    new() { Label = "Run live query", Route = "fleet/query", Icon = "search", Need = "full", When = it => it?["fleet"] != null, Form = new() { new() { Key = "sql", Label = "osquery SQL", Type = "textarea", Required = true, Init = _ => "SELECT name, version FROM programs LIMIT 50;" } }, Body = (it, f) => new() { ["id"] = it["fleet"]["id"]?.DeepClone(), ["sql"] = f.Txt("sql") } },
                },
            },
            new()
            {
                Key = "policies", Label = "Policies", Icon = "shield-check", Section = "Fleet", Route = _ => "list?kind=policies", Pick = AsArray, Id = it => it.Txt("id"),
                Title = it => it.Txt("name"), Subtitle = it => it.Txt("description"),
                Status = it => it.Num("failing") > 0 ? ($"{it.Num("failing")} failing", "crit") : ("All passing", "ok"),
                Badges = it => BadgesOf(it.Txt("platform")),
                Fields = new() { new("passing", "Passing"), new("failing", "Failing"), new("updated", "Updated", "ago"), new("resolution", "How to fix") },
                Filters = new() { ("Failing", it => it.Num("failing") > 0) },
                Sorts = new() { ("Most failing", ByNum(it => it.Dbl("failing"))), ("Name", ByStr(it => it.Txt("name"))) },
                Meter = it => it.Num("passing") + it.Num("failing") > 0 ? (100.0 * it.Dbl("failing") / (it.Dbl("passing") + it.Dbl("failing")), $"{Math.Round(100.0 * it.Dbl("failing") / (it.Dbl("passing") + it.Dbl("failing")))}% of PCs failing") : null,
                Actions = new()
                {
                    new() { Label = "Edit", Route = "fleet/policy/save", Icon = "pencil", Need = "full", Form = new() { new() { Key = "name", Label = "Name", Required = true, Init = it => it.Txt("name") }, new() { Key = "query", Label = "Query", Type = "textarea", Required = true, Init = it => it.Txt("query") }, new() { Key = "description", Label = "Description", Init = it => it.Txt("description") }, new() { Key = "resolution", Label = "Resolution", Init = it => it.Txt("resolution") } }, Body = (it, f) => { var b = CopyObj(f); b["id"] = it["id"]?.DeepClone(); return b; } },
                    new() { Label = "Delete", Route = "fleet/policy/delete", Icon = "trash", Danger = true, Need = "full", Confirm = "type", ConfirmName = it => it.Txt("name"), Body = (it, _) => new() { ["id"] = it["id"]?.DeepClone() } },
                },
                Toolbar = new() { new() { Label = "New policy", Route = "fleet/policy/save", Icon = "plus", Need = "full", Form = new() { new() { Key = "name", Label = "Name", Required = true }, new() { Key = "query", Label = "Query (passes when it returns rows)", Type = "textarea", Required = true }, new() { Key = "description", Label = "Description" }, new() { Key = "resolution", Label = "Resolution" } } } },
            },
            new()
            {
                Key = "software", Label = "Software", Icon = "box", Section = "Fleet", Route = _ => "list?kind=software", Pick = d => d.Rows("items"), Id = it => it.Txt("id"),
                Title = it => it.Txt("name"), Subtitle = it => $"{it.Txt("source")} · on {it.Num("hosts")} PCs",
                Status = it => { var n = it.Rows("versions").Sum(v => v.List("vulns").Count); return n > 0 ? ($"{n} CVEs", "crit") : null; },
                Badges = it => it.Rows("versions").Take(4).Select(v => (v.Txt("version"), "")).ToList(),
                Filters = new() { ("With CVEs", it => it.Rows("versions").Any(v => v.List("vulns").Count > 0)) },
                Fields = new() { new("hosts", "PCs"), new(it => it.Rows("versions").Count, "Versions"), new("source", "Source") },
                Sorts = new() { ("Most PCs", ByNum(it => it.Dbl("hosts"))), ("Most CVEs", ByNum(it => it.Rows("versions").Sum(v => v.List("vulns").Count))), ("Name", ByStr(it => it.Txt("name"))), ("Most versions", ByNum(it => it.Rows("versions").Count)) },
                GroupBy = new() { ("Source", it => it.Txt("source", "—")), ("Risk", it => it.Rows("versions").Any(v => v.List("vulns").Count > 0) ? "Has known vulnerabilities" : "No known vulnerabilities") },
                Actions = new() { new() { Label = "Search online", Route = "", Icon = "search", Open = (_, it) => $"https://www.bing.com/search?q={Uri.EscapeDataString(it.Txt("name") + " latest version")}" } },
            },
            new()
            {
                Key = "vulns", Label = "Vulnerabilities", Icon = "shield", Section = "Fleet", Route = _ => "list?kind=vulnerabilities", Pick = d => d.Rows("items"), Id = it => it.Txt("cve"),
                Title = it => it.Txt("cve"), Subtitle = it => $"on {it.Num("hosts")} PCs",
                Fields = new() { new("published", "Published", "date"), new("hosts", "PCs") },
                Actions = new() { new() { Label = "Open the CVE", Route = "", Icon = "external", Quick = true, Open = (_, it) => it.Txt("link") != "" ? it.Txt("link") : $"https://nvd.nist.gov/vuln/detail/{it.Txt("cve")}" } },
                Status = it => it.Num("hosts") >= 10 ? ($"{it.Num("hosts")} PCs", "crit") : it.Num("hosts") >= 3 ? ($"{it.Num("hosts")} PCs", "warn") : ($"{it.Num("hosts")} PC{(it.Num("hosts") == 1 ? "" : "s")}", "info"),
                Sorts = new() { ("Most PCs", ByNum(it => it.Dbl("hosts"))), ("Newest", ByNum(it => EpochMs(it.Txt("published")))), ("Oldest", ByNum(it => EpochMs(it.Txt("published")), false)) },
                GroupBy = new() { ("Year", it => it.Txt("cve").Split('-').ElementAtOrDefault(1) ?? "—"), ("Reach", it => it.Num("hosts") >= 10 ? "10+ PCs" : it.Num("hosts") >= 3 ? "3–9 PCs" : "1–2 PCs") },
                Filters = new() { ("On 10+ PCs", it => it.Num("hosts") >= 10) },
            },
            new()
            {
                Key = "queries", Label = "Saved queries", Icon = "search", Section = "Fleet", Route = _ => "list?kind=queries", Pick = AsArray, Id = it => it.Txt("id"),
                Title = it => it.Txt("name"), Subtitle = it => it.Txt("description"), Badges = it => BadgesOf(it.Txt("platform")),
                Fields = new() { new("updated", "Updated", "ago") },
                Actions = new() { new() { Label = "Delete", Route = "fleet/savedquery/delete", Icon = "trash", Danger = true, Need = "full", Confirm = "type", ConfirmName = it => it.Txt("name"), Body = (it, _) => new() { ["id"] = it["id"]?.DeepClone() } } },
                Toolbar = new() { new() { Label = "New query", Route = "fleet/savedquery/save", Icon = "plus", Need = "full", Form = new() { new() { Key = "name", Label = "Name", Required = true }, new() { Key = "query", Label = "SQL", Type = "textarea", Required = true }, new() { Key = "description", Label = "Description" } } } },
            },
            new() { Key = "run", Label = "Run scripts", Icon = "play", Section = "Scripts", Route = _ => "devices", Custom = "scripts", Id = it => it.Txt("key"), Title = it => it.Txt("name") },
            new()
            {
                Key = "scripts", Label = "Fleet library", Icon = "terminal", Section = "Scripts", Route = _ => "list?kind=scripts", Pick = AsArray, Id = it => it.Txt("id"),
                Title = it => it.Txt("name"), Subtitle = it => $"updated {FmtVal(it.Txt("updated"), "date")}",
                Actions = new() { new() { Label = "Delete", Route = "fleet/script/delete", Icon = "trash", Danger = true, Need = "full", Confirm = "type", ConfirmName = it => it.Txt("name"), Body = (it, _) => new() { ["id"] = it["id"]?.DeepClone() } } },
                Toolbar = new() { new() { Label = "Upload script", Route = "fleet/script/upload", Icon = "upload", Need = "full", Form = new() { new() { Key = "name", Label = "File name (e.g. cleanup.ps1)", Required = true }, new() { Key = "contents", Label = "Script", Type = "textarea", Required = true } } } },
            },
            new()
            {
                Key = "labels", Label = "Labels", Icon = "filter", Section = "Fleet", Route = _ => "list?kind=labels", Pick = AsArray, Id = it => it.Txt("id"),
                Title = it => it.Txt("name"), Subtitle = it => it.Txt("description"), Badges = it => BadgesOf(it.Txt("type"), it.Txt("membership")),
                Fields = new() { new("hosts", "PCs") },
                Actions = new() { new() { Label = "Delete", Route = "fleet/label/delete", Icon = "trash", Danger = true, Need = "full", Confirm = "type", ConfirmName = it => it.Txt("name"), When = it => it.Txt("type") != "builtin", Body = (it, _) => new() { ["id"] = it["id"]?.DeepClone() } } },
            },
            new() { Key = "enrol", Label = "Enrol & agents", Icon = "plus", Section = "Devices", Route = _ => "list?kind=enroll", Custom = "enrol-windows", Id = it => it.Txt("id"), Title = it => it.Txt("name") },
            new()
            {
                Key = "groups", Label = "Device groups", Icon = "folder", Section = "Remote control", Route = _ => "mesh/groups",
                Pick = d => d is JsonArray ? AsArray(d) : d.Rows("groups"), Id = it => it.Txt("id"),
                Title = it => it.Txt("name"), Subtitle = it => it.Txt("desc"),
                Actions = new() { new() { Label = "Invite link", Route = "mesh/invite", Icon = "send", Form = new() { new() { Key = "hours", Label = "Valid for hours", Type = "number", Init = _ => 24 } }, Body = (it, f) => new() { ["meshid"] = it.Txt("id"), ["hours"] = (int)f.Dbl("hours") }, Open = (r, _) => r.Txt("url") != "" ? r.Txt("url") : null } },
                Toolbar = new() { new() { Label = "New group", Route = "mesh/group/save", Icon = "plus", Need = "full", Form = new() { new() { Key = "name", Label = "Name", Required = true }, new() { Key = "desc", Label = "Description" } }, Body = (_, f) => { var b = CopyObj(f); b["id"] = ""; return b; } } },
            },
            new() { Key = "events", Label = "Remote-control log", Icon = "clock", Section = "Remote control", Route = _ => "mesh/events", Pick = d => d.Rows("events"), Id = it => $"{it.Txt("time")}{it.Txt("msg")}", Title = it => it.Txt("msg"), Subtitle = it => $"{it.Txt("user")} · {FmtVal(it.Txt("time"), "date")}" },
            new() { Key = "fleetlog", Label = "Fleet activity", Icon = "activity", Section = "Fleet", Route = _ => "list?kind=activities", Pick = AsArray, Id = it => $"{it.Txt("at")}{it.Txt("type")}", Title = it => $"{it.Txt("actor")} · {it.Txt("type").Replace("_", " ")}", Subtitle = it => FmtVal(it.Txt("at"), "date") },
        },
    };

    static CSpec SpecNexusMdm() => new()
    {
        Area = "nexusmdm", Title = "NEXUS-GRID-MDM", Sub = "Our own Android MDM · devices, world map & routes, profiles, screen view & control, files, device info", Icon = "smartphone", Group = "",
        Views = new() { new() { Key = "devices", Label = "Devices", Icon = "smartphone", Section = "Devices", Route = _ => "", Custom = "nexusmdm", Id = it => it.Txt("device_id"), Title = it => it.Txt("label") } },
    };

    static CSpec SpecAndroid() => new()
    {
        Area = "android", Title = "Android MDM", Sub = "Headwind MDM + Traccar · tablets, phones and GPS", Icon = "smartphone", Group = "",
        Web = d => d.Txt("base"),
        Overview = new()
        {
            Route = "overview",
            Tiles = d =>
            {
                var c = d?["counts"];
                return new()
                {
                    ("Devices", Fmt.N(c.Dbl("total"), 0), "", "devices"),
                    ("Online", Fmt.N(c.Dbl("online"), 0), "ok", "devices"),
                    ("Offline", Fmt.N(c.Dbl("offline"), 0), c.Num("offline") > 0 ? "warn" : "", ""),
                    ("Stale", Fmt.N(c.Dbl("stale"), 0), c.Num("stale") > 0 ? "warn" : "", ""),
                    ("Low battery", Fmt.N(c.Dbl("low_battery"), 0), c.Num("low_battery") > 0 ? "warn" : "", ""),
                    ("Kiosk", Fmt.N(c.Dbl("kiosk"), 0), "", ""),
                    ("Configurations", Fmt.N(c.Dbl("configs"), 0), "", "configs"),
                    ("Install failures", Fmt.N(c.Dbl("install_fail"), 0), c.Num("install_fail") > 0 ? "crit" : "", ""),
                };
            },
            Lists = d => new()
            {
                ("Android versions", d.List("android").Select(r => r is JsonArray a ? (a[0]?.ToString() ?? "", a[1]?.ToString() ?? "", "") : ("", "", "")).ToList()),
                ("Recent problems", d.Rows("problems").Select(p => ($"{p.Txt("deviceNumber")}: {p.Txt("message")}" is var s && s.Length > 80 ? s[..80] : s, p.Txt("severity"), p.Txt("severity") == "ERROR" ? "crit" : "warn")).ToList()),
            },
        },
        Views = new()
        {
            new()
            {
                Key = "devices", Label = "Devices", Icon = "smartphone", Section = "Devices", Route = _ => "devices", Pick = d => d.Rows("devices"), Id = it => it.Txt("id"),
                Title = it => it.Txt("description") != "" ? it.Txt("description") : it.Txt("number"),
                Subtitle = it => Fmt.Join(it.Txt("number"), it.Txt("model"), it.Txt("android") != "" ? $"Android {it.Txt("android")}" : ""),
                Status = it => OnBadge(it.IsOn("online")),
                Badges = it => BadgesOf(it.Txt("config"), it.IsOn("kiosk") ? "Kiosk" : "", !it.IsOn("mdm") ? ("no MDM", "warn") : ""),
                Meter = it => it["battery"] != null ? (it.Dbl("battery"), $"Battery {it.Num("battery")}%") : null,
                Fields = new() { new("last", "Last seen", "ago"), new("imei", "IMEI"), new("phone", "Phone"), new("apps", "Apps") },
                Filters = new() { ("Online", it => it.IsOn("online")), ("Offline", it => !it.IsOn("online")), ("Low battery", it => it["battery"] != null && it.Dbl("battery") < 20) },
                Sorts = new() { ("Name", ByStr(it => it.Txt("description") != "" ? it.Txt("description") : it.Txt("number"))), ("Battery (lowest)", ByNum(it => it["battery"] != null ? it.Dbl("battery") : 101, false)), ("Last seen", ByNum(it => it.Dbl("last"))) },
                GroupBy = new() { ("Configuration", it => it.Txt("config", "None")), ("Model", it => it.Txt("model", "Unknown")), ("Android version", it => it.Txt("android") != "" ? $"Android {it.Txt("android")}" : "Unknown"), ("Status", it => it.IsOn("online") ? "Online" : "Offline") },
                Panels = new()
                {
                    new() { Title = "Device information", Route = it => $"device?id={it.Txt("id")}" },
                    new() { Title = "Device log", Route = it => $"logs?device={Uri.EscapeDataString(it.Txt("number"))}&n=200", Pick = d => d?["items"], Cols = new[] { "createTime", "severity", "message" } },
                },
                Actions = new()
                {
                    new() { Label = "History & routes", Route = "", Icon = "route", Quick = true, When = it => it.Txt("number") != "", Go = it => $"/consoles/android?v=history&device={Uri.EscapeDataString(it.Txt("number"))}" },
                    new() { Label = "Send message", Route = "message", Icon = "message", Multi = true, Quick = true, Form = new() { new() { Key = "text", Label = "Message", Type = "textarea", Required = true } }, Body = (it, f) => new() { ["numbers"] = new JsonArray(it.Txt("number")), ["text"] = f.Txt("text") } },
                    new() { Label = "Push configuration", Route = "push", Icon = "refresh", Multi = true, Quick = true, Body = (it, _) => new() { ["numbers"] = new JsonArray(it.Txt("number")), ["type"] = "configUpdated" } },
                    new() { Label = "Change configuration", Route = "device/config", Icon = "settings", Multi = true, Form = new() { new() { Key = "configurationId", Label = "Configuration", Type = "select", Required = true, Options = (d, _) => d.Rows("configs").Select(c => (c.Txt("id"), c.Txt("name"))).ToList() } }, Body = (it, f) => new() { ["numbers"] = new JsonArray(it.Txt("number")), ["configurationId"] = int.TryParse(f.Txt("configurationId"), out var cid) ? cid : 0 } },
                    new() { Label = "Edit", Route = "device/update", Icon = "pencil", Form = new() { new() { Key = "description", Label = "Description", Init = it => it.Txt("description") } }, Body = (it, f) => new() { ["id"] = it["id"]?.DeepClone(), ["description"] = f.Txt("description"), ["groupIds"] = it.List("group_ids").DeepClone() } },
                    new() { Label = "Delete", Route = "device/delete", Icon = "trash", Danger = true, Need = "full", Confirm = "type", ConfirmName = it => it.Txt("number"), Body = (it, _) => new() { ["id"] = it["id"]?.DeepClone() } },
                },
                Toolbar = new() { new() { Label = "Add device", Route = "device/add", Icon = "plus", Form = new() { new() { Key = "number", Label = "Device number", Required = true }, new() { Key = "description", Label = "Description" }, new() { Key = "configurationId", Label = "Configuration", Type = "select", Required = true, Options = (d, _) => d.Rows("configs").Select(c => (c.Txt("id"), c.Txt("name"))).ToList() } }, Body = (_, f) => { var b = CopyObj(f); b["configurationId"] = int.TryParse(f.Txt("configurationId"), out var cid) ? cid : 0; return b; } } },
            },
            new() { Key = "history", Label = "History & routes", Icon = "route", Section = "Location", Route = _ => "locations", Custom = "playback", Id = it => it.Txt("number"), Title = it => it.Txt("name") },
            new()
            {
                Key = "locations", Label = "Live map", Icon = "pin", Section = "Location", Route = _ => "locations", Pick = d => d.Rows("rows"), Id = it => it.Txt("number"),
                Title = it => it.Txt("name") != "" ? it.Txt("name") : it.Txt("number"), Subtitle = it => Fmt.Join(it.Txt("number"), it.Txt("model"), it.Txt("address")),
                Status = it => it.Txt("state") switch { "live" => ("Live", "ok"), "today" => ("Today", "info"), "stale" => ("Old fix", "warn"), "nogps" => ("No GPS", "crit"), "unlinked" => ("Not in Traccar", ""), _ => null },
                Fields = new() { new("fix", "Last fix", "epoch"), new("speed", "Speed km/h"), new("battery", "Battery %"), new("accuracy", "Accuracy m") },
                Filters = new() { ("Live", it => it.Txt("state") == "live"), ("Today", it => it.Txt("state") == "today"), ("Old fix", it => it.Txt("state") == "stale"), ("No GPS", it => it.Txt("state") == "nogps") },
                Map = new() { Lat = it => it["lat"] != null ? it.Dbl("lat") : null, Lon = it => it["lon"] != null ? it.Dbl("lon") : null },
                TrackRoute = (it, h) => $"track?number={Uri.EscapeDataString(it.Txt("number"))}&hours={h}",
            },
            new() { Key = "enrol", Label = "Enrol a device", Icon = "qr", Section = "Setup", Route = _ => "configs", Custom = "enrol-android", Id = it => it.Txt("id"), Title = it => it.Txt("name") },
            new() { Key = "configs", Label = "Configurations", Icon = "settings", Section = "Setup", Route = _ => "configs", Pick = d => d.Rows("configs"), Id = it => it.Txt("id"), Title = it => it.Txt("name"), Subtitle = it => it.Txt("description"), Badges = it => BadgesOf(it.IsOn("kioskMode") ? "Kiosk" : "", it.IsOn("gps") ? "GPS" : "", it.IsOn("autoUpdate") ? "Auto-update" : ""), Fields = new() { new("devices", "Devices"), new("apps", "Apps") } },
            new()
            {
                Key = "logs", Label = "Device log", Icon = "file-text", Section = "Logs", Route = _ => "logs?n=400", Pick = d => d.Rows("items"),
                Id = it => $"{it.Txt("id")}{it.Txt("createTime")}{it.Txt("message")}",
                Title = it => it.Txt("message") is var s && s.Length > 140 ? s[..140] : s,
                Subtitle = it => Fmt.Join(it.Txt("deviceNumber"), it.Txt("applicationPkg"), it.Txt("createTime") != "" ? FmtVal(it.Txt("createTime"), "date") : ""),
                Status = it => (it.Txt("severity"), it.Txt("severity").Contains("ERROR") ? "crit" : it.Txt("severity").Contains("WARN") ? "warn" : "info"),
                Filters = new() { ("Errors", it => it.Txt("severity").Contains("ERROR")), ("Warnings", it => it.Txt("severity").Contains("WARN")) },
                GroupBy = new() { ("Device", it => it.Txt("deviceNumber", "—")), ("Severity", it => it.Txt("severity", "—")) },
            },
            new()
            {
                Key = "messages", Label = "Messages", Icon = "message", Section = "Logs", Route = _ => "messages", Pick = d => d.Rows("items"), Id = it => it.Txt("id"),
                Title = it => it.Txt("message") is var s && s.Length > 140 ? s[..140] : s,
                Subtitle = it => Fmt.Join(it.Txt("deviceNumber"), it.Txt("ts") != "" ? FmtVal(it.Txt("ts"), "date") : ""),
                Status = it => it.Num("status") == 2 ? ("Read", "ok") : it.Num("status") == 1 ? ("Delivered", "info") : ("Sent", "info"),
            },
            new() { Key = "apps", Label = "Apps", Icon = "box", Section = "Setup", Route = _ => "apps", Pick = d => d.Rows("apps"), Id = it => it.Txt("id"), Title = it => it.Txt("name"), Subtitle = it => $"{it.Txt("pkg")} · {it.Txt("version")}", Badges = it => BadgesOf(it.Txt("type"), it.IsOn("system") ? "system" : "", it.IsOn("kiosk") ? "kiosk" : ""), Fields = new() { new("configs", "In configs") } },
        },
    };

    static CSpec SpecAssets() => new()
    {
        Area = "assets", Title = "Assets", Sub = "Snipe-IT inventory · assets, people, check-out and audit", Icon = "box", Group = "devices",
        Web = d => d.Txt("web"),
        Overview = new()
        {
            Route = "overview",
            Tiles = d =>
            {
                var c = d?["counts"];
                return new()
                {
                    ("Assets", Fmt.N(c.Dbl("assets"), 0), "", "assets"),
                    ("Deployed", Fmt.N(c.Dbl("deployed"), 0), "ok", ""),
                    ("Ready", Fmt.N(c.Dbl("ready"), 0), "", ""),
                    ("Linked to PCs/tablets", Fmt.N(c.Dbl("linked"), 0), "", ""),
                    ("Not registered", Fmt.N(c.Dbl("unregistered"), 0), c.Num("unregistered") > 0 ? "warn" : "", "unregistered"),
                    ("Warranty ends ≤90 d", Fmt.N(c.Dbl("warranty_90"), 0), c.Num("warranty_90") > 0 ? "warn" : "", ""),
                    ("Audit due", Fmt.N(c.Dbl("audit_due"), 0), c.Num("audit_due") > 0 ? "warn" : "", ""),
                    ("Book value", Fmt.N(c.Dbl("value"), 0), "", ""),
                };
            },
            Lists = d => new()
            {
                ("By category", d.List("categories").Select(c => c is JsonArray a ? (a[0]?.ToString() ?? "", a[1]?.ToString() ?? "", "") : ("", "", "")).ToList()),
                ("Licences", d.Rows("licenses").Select(l => (l.Txt("name"), $"{l.Txt("free")}/{l.Txt("seats")} free", l.Num("free") > 0 ? "" : "warn")).ToList()),
                ("Recent activity", d.Rows("activity").Select(a => ($"{a.Txt("action")} · {a.Txt("item")}", a.Txt("at").Length >= 16 ? a.Txt("at")[..16] : a.Txt("at"), "")).ToList()),
            },
        },
        Views = new()
        {
            new()
            {
                Key = "assets", Label = "Assets", Icon = "box", Section = "Inventory", Route = _ => "assets", Pick = d => d.Rows("assets"), Id = it => it.Txt("id"),
                Title = it => it.Txt("name") != "" ? it.Txt("name") : it.Txt("model"), Subtitle = it => Fmt.Join(it.Txt("tag"), it.Txt("model"), it.Txt("manufacturer")),
                Status = it => (it.Txt("status"), it.Txt("status_meta") == "deployed" ? "ok" : it.Txt("status_meta") == "deployable" ? "info" : "warn"),
                Badges = it => BadgesOf(it.Txt("category"), it.Txt("assigned") != "" ? $"→ {it.Txt("assigned")}" : ""),
                Fields = new() { new("serial", "Serial"), new("location", "Location"), new("age", "Age"), new("book_value", "Book value"), new("warranty_expires", "Warranty"), new("last_audit", "Last audit") },
                Filters = new() { ("Deployed", it => it.Txt("status_meta") == "deployed"), ("Ready", it => it.Txt("status_meta") == "deployable"), ("Audit due", it => it.Txt("next_audit") != "" && Fmt.D(it.Txt("next_audit")) < DateTime.Now), ("Warranty ending", it => it.Txt("warranty_expires") != "" && ((Fmt.D(it.Txt("warranty_expires")) ?? DateTime.MaxValue) - DateTime.Now).TotalDays < 90) },
                Sorts = new() { ("Name", ByStr(it => it.Txt("name") != "" ? it.Txt("name") : it.Txt("model"))), ("Asset tag", ByStr(it => it.Txt("tag"))), ("Oldest", ByNum(it => double.TryParse(Regex.Match(it.Txt("age"), @"[\d.]+").Value, out var x) ? x : 0)), ("Book value", ByNum(it => double.TryParse(Regex.Replace(it.Txt("book_value"), "[^0-9.]", ""), out var x) ? x : 0)), ("Warranty ends soonest", ByNum(it => it.Txt("warranty_expires") != "" ? EpochMs(it.Txt("warranty_expires")) : 9e15, false)) },
                GroupBy = new() { ("Category", it => it.Txt("category", "—")), ("Location", it => it.Txt("location", "No location")), ("Status", it => it.Txt("status", "—")), ("Assigned to", it => it.Txt("assigned", "Not assigned")), ("Manufacturer", it => it.Txt("manufacturer", "—")) },
                Panels = new() { new() { Title = "History", Route = it => $"history?id={it.Txt("id")}", Pick = d => d?["items"], Cols = new[] { "at", "action", "target", "by", "note" } } },
                Actions = new()
                {
                    new() { Label = "Check out", Route = "checkout", Icon = "upload", Quick = true, When = it => it.IsOn("checkout_ok"), Form = new() { new() { Key = "user_id", Label = "To person", Required = true, Suggest = new() { Route = "people", Pick = d => d.Rows("people"), Value = u => u.Txt("id"), Label = u => u.Txt("name"), Sub = u => Fmt.Join(u.Txt("username"), u.Txt("department"), $"{u.Num("assets")} asset(s)") } }, new() { Key = "note", Label = "Note" } }, Body = (it, f) => { var b = CopyObj(f); b["id"] = it["id"]?.DeepClone(); return b; } },
                    new() { Label = "Check in", Route = "checkin", Icon = "download", Quick = true, When = it => it.IsOn("checkin_ok"), Form = new() { new() { Key = "note", Label = "Note" } }, Body = (it, f) => { var b = CopyObj(f); b["id"] = it["id"]?.DeepClone(); return b; } },
                    new() { Label = "Mark audited", Route = "audit", Icon = "check", Quick = true, Multi = true, Form = new() { new() { Key = "note", Label = "Note" } }, Body = (it, f) => { var b = CopyObj(f); b["id"] = it["id"]?.DeepClone(); return b; } },
                    new() { Label = "Edit", Route = "update", Icon = "pencil", Form = new() { new() { Key = "name", Label = "Name", Init = it => it.Txt("name") }, new() { Key = "serial", Label = "Serial", Init = it => it.Txt("serial") }, new() { Key = "status_id", Label = "Status", Suggest = new() { Route = "lookups", Pick = d => d.Rows("statuses"), Value = x => x.Txt("id"), Label = x => x.Txt("name"), Sub = x => x.Txt("type") } }, new() { Key = "location_id", Label = "Location", Suggest = new() { Route = "lookups", Pick = d => d.Rows("locations"), Value = x => x.Txt("id"), Label = x => x.Txt("name"), Sub = _ => "" } }, new() { Key = "notes", Label = "Notes", Type = "textarea" } }, Body = (it, f) => { var b = new JsonObject { ["id"] = it["id"]?.DeepClone() }; foreach (var kv in f) if (kv.Value != null && kv.Value.ToString() != "") b[kv.Key] = kv.Value.DeepClone(); return b; } },
                    new() { Label = "Add note", Route = "note_add", Icon = "message", Form = new() { new() { Key = "note", Label = "Note", Type = "textarea", Required = true } }, Body = (it, f) => { var b = CopyObj(f); b["id"] = it["id"]?.DeepClone(); return b; } },
                    new() { Label = "Log maintenance", Route = "maintenance_add", Icon = "wrench", Form = new() { new() { Key = "title", Label = "What was done", Required = true }, new() { Key = "type", Label = "Type", Type = "select", Required = true, Options = (_, _) => new() { ("Repair", "Repair"), ("Upgrade", "Upgrade"), ("Maintenance", "Maintenance"), ("Calibration", "Calibration"), ("Software Support", "Software support"), ("Hardware Support", "Hardware support"), ("PAT Test", "PAT test") } }, new() { Key = "cost", Label = "Cost (AED)", Type = "number" }, new() { Key = "warranty", Label = "Covered by warranty", Type = "checkbox" }, new() { Key = "note", Label = "Notes", Type = "textarea" } }, Body = (it, f) => { var b = CopyObj(f); b["asset_id"] = it["id"]?.DeepClone(); return b; } },
                },
            },
            new()
            {
                Key = "unregistered", Label = "Not registered", Icon = "filter", Section = "Inventory", Route = _ => "assets", Pick = d => d.Rows("unregistered"), Id = it => it.Txt("key"),
                Title = it => it.Txt("name"), Subtitle = it => Fmt.Join(it.Txt("kind"), it.Txt("model"), it.Txt("serial")), Status = it => OnBadge(it.IsOn("online")), Badges = it => BadgesOf(it.Txt("user")),
                Actions = new() { new() { Label = "Register in Snipe-IT", Route = "register", Icon = "plus", Quick = true, Form = new() { new() { Key = "asset_tag", Label = "Asset tag", Required = true }, new() { Key = "model_id", Label = "Model", Required = true, Suggest = new() { Route = "lookups", Pick = d => d.Rows("models"), Value = x => x.Txt("id"), Label = x => x.Txt("name"), Sub = x => x.Txt("category") } }, new() { Key = "status_id", Label = "Status", Required = true, Suggest = new() { Route = "lookups", Pick = d => d.Rows("statuses"), Value = x => x.Txt("id"), Label = x => x.Txt("name"), Sub = x => x.Txt("type") } } }, Body = (it, f) => { var b = CopyObj(f); b["key"] = it.Txt("key"); b["kind"] = it.Txt("kind"); return b; } } },
            },
            new()
            {
                Key = "people", Label = "People", Icon = "users", Section = "People & places", Route = _ => "people", Pick = d => d.Rows("people"), Id = it => it.Txt("id"),
                Title = it => it.Txt("name"), Subtitle = it => Fmt.Join(it.Txt("username"), it.Txt("department")),
                Fields = new() { new("id", "Snipe-IT id"), new("assets", "Assets"), new("licenses", "Licences"), new("accessories", "Accessories") },
                Filters = new() { ("Has assets", it => it.Num("assets") > 0) }, Sorts = new() { ("Name", ByStr(it => it.Txt("name"))), ("Most assets", ByNum(it => it.Dbl("assets"))) },
                GroupBy = new() { ("Department", it => it.Txt("department", "No department")) },
                Panels = new() { new() { Title = "Everything they hold", Route = it => $"holdings?id={it.Txt("id")}", Pick = d => d?["items"], Cols = new[] { "kind", "name", "tag", "serial", "category" } } },
            },
            new()
            {
                Key = "licenses", Label = "Licences", Icon = "key", Section = "Stock", Route = _ => "licenses", Pick = d => d.Rows("licenses"), Id = it => it.Txt("id"),
                Title = it => it.Txt("name"), Subtitle = it => Fmt.Join(it.Txt("manufacturer"), it.Txt("category")),
                Status = it => it["days_left"] != null && it.Dbl("days_left") < 0 ? ("Expired", "crit") : it["days_left"] != null && it.Dbl("days_left") < 60 ? ($"Expires in {it.Num("days_left")} d", "warn") : it.Num("free") > 0 ? ($"{it.Num("free")} free", "ok") : ("Full", "warn"),
                Meter = it => it.Num("seats") > 0 ? (Math.Round(it.Dbl("used") / it.Dbl("seats") * 100), $"{it.Num("used")} of {it.Num("seats")} seats used") : null,
                Fields = new() { new("seats", "Seats"), new("free", "Free"), new("expires", "Expires", "date"), new("licensed_to", "Licensed to"), new("order", "Order no."), new("cost", "Cost") },
                Filters = new() { ("Free seats", it => it.Num("free") > 0), ("Expiring ≤60 d", it => it["days_left"] != null && it.Dbl("days_left") < 60) },
                Sorts = new() { ("Name", ByStr(it => it.Txt("name"))), ("Fewest free", ByNum(it => it.Dbl("free"), false)), ("Expires soonest", ByNum(it => it["days_left"] != null ? it.Dbl("days_left") : 9e9, false)) },
                Panels = new() { new() { Title = "Seats", Route = it => $"license_seats?id={it.Txt("id")}", Pick = d => d?["items"], Cols = new[] { "name", "user", "asset", "free" } } },
                Actions = new()
                {
                    new() { Label = "Give a seat", Route = "license_checkout", Icon = "upload", Quick = true, When = it => it.Num("free") > 0, Form = new() { new() { Key = "user_id", Label = "To person", Required = true, Suggest = new() { Route = "people", Pick = d => d.Rows("people"), Value = u => u.Txt("id"), Label = u => u.Txt("name"), Sub = u => Fmt.Join(u.Txt("username"), u.Txt("department")) } }, new() { Key = "note", Label = "Note" } }, Body = (it, f) => { var b = CopyObj(f); b["id"] = it["id"]?.DeepClone(); return b; } },
                    new() { Label = "Free a seat", Route = "license_checkin", Icon = "download", Form = new() { new() { Key = "seat", Label = "Seat id (from the Seats list)", Required = true, Type = "number" }, new() { Key = "note", Label = "Note" } }, Body = (it, f) => { var b = CopyObj(f); b["id"] = it["id"]?.DeepClone(); return b; } },
                },
            },
            new()
            {
                Key = "accessories", Label = "Accessories", Icon = "package", Section = "Stock", Route = _ => "accessories", Pick = d => d.Rows("accessories"), Id = it => it.Txt("id"),
                Title = it => it.Txt("name"), Subtitle = it => Fmt.Join(it.Txt("manufacturer"), it.Txt("category"), it.Txt("model_number")),
                Status = it => it.IsOn("low") ? ("Low stock", "warn") : ($"{it.Num("remaining")} in stock", "ok"),
                Meter = it => it.Num("qty") > 0 ? (Math.Round((it.Dbl("qty") - it.Dbl("remaining")) / it.Dbl("qty") * 100), $"{it.Num("qty") - it.Num("remaining")} of {it.Num("qty")} handed out") : null,
                Fields = new() { new("qty", "Total"), new("remaining", "In stock"), new("min", "Minimum"), new("location", "Location"), new("cost", "Cost") },
                Filters = new() { ("Low stock", it => it.IsOn("low")), ("In stock", it => it.Num("remaining") > 0) }, GroupBy = new() { ("Category", it => it.Txt("category", "—")) },
                Actions = new()
                {
                    new() { Label = "Hand out", Route = "accessory_checkout", Icon = "upload", Quick = true, When = it => it.Num("remaining") > 0, Form = new() { new() { Key = "user_id", Label = "To person", Required = true, Suggest = new() { Route = "people", Pick = d => d.Rows("people"), Value = u => u.Txt("id"), Label = u => u.Txt("name"), Sub = u => Fmt.Join(u.Txt("username"), u.Txt("department")) } }, new() { Key = "note", Label = "Note" } }, Body = (it, f) => { var b = CopyObj(f); b["id"] = it["id"]?.DeepClone(); return b; } },
                    new() { Label = "Set quantity", Route = "stock_update", Icon = "sliders", Form = new() { new() { Key = "qty", Label = "Total quantity", Type = "number", Required = true, Init = it => it.Dbl("qty") } }, Body = (it, f) => { var b = CopyObj(f); b["kind"] = "accessory"; b["id"] = it["id"]?.DeepClone(); return b; } },
                },
            },
            new()
            {
                Key = "consumables", Label = "Consumables", Icon = "layers", Section = "Stock", Route = _ => "consumables", Pick = d => d.Rows("consumables"), Id = it => it.Txt("id"),
                Title = it => it.Txt("name"), Subtitle = it => Fmt.Join(it.Txt("manufacturer"), it.Txt("category"), it.Txt("item_no")),
                Status = it => it.IsOn("low") ? ("Low stock", "warn") : ($"{it.Num("remaining")} left", "ok"),
                Meter = it => it.Num("qty") > 0 ? (Math.Round(it.Dbl("remaining") / it.Dbl("qty") * 100), $"{it.Num("remaining")} of {it.Num("qty")} left") : null,
                Fields = new() { new("qty", "Total"), new("remaining", "Left"), new("min", "Minimum"), new("location", "Location") },
                Filters = new() { ("Low stock", it => it.IsOn("low")) }, GroupBy = new() { ("Category", it => it.Txt("category", "—")) },
                Actions = new()
                {
                    new() { Label = "Hand out one", Route = "consumable_checkout", Icon = "upload", Quick = true, When = it => it.Num("remaining") > 0, Form = new() { new() { Key = "user_id", Label = "To person", Required = true, Suggest = new() { Route = "people", Pick = d => d.Rows("people"), Value = u => u.Txt("id"), Label = u => u.Txt("name"), Sub = u => Fmt.Join(u.Txt("username"), u.Txt("department")) } }, new() { Key = "note", Label = "Note" } }, Body = (it, f) => { var b = CopyObj(f); b["id"] = it["id"]?.DeepClone(); return b; } },
                    new() { Label = "Set quantity", Route = "stock_update", Icon = "sliders", Form = new() { new() { Key = "qty", Label = "Total quantity", Type = "number", Required = true, Init = it => it.Dbl("qty") } }, Body = (it, f) => { var b = CopyObj(f); b["kind"] = "consumable"; b["id"] = it["id"]?.DeepClone(); return b; } },
                },
            },
            new()
            {
                Key = "components", Label = "Components", Icon = "cpu", Section = "Stock", Route = _ => "components", Pick = d => d.Rows("components"), Id = it => it.Txt("id"),
                Title = it => it.Txt("name"), Subtitle = it => Fmt.Join(it.Txt("category"), it.Txt("serial")),
                Status = it => ($"{it.Num("remaining")} of {it.Num("qty")} free", it.Num("remaining") > 0 ? "ok" : "warn"),
                Fields = new() { new("location", "Location"), new("cost", "Cost") },
                Actions = new() { new() { Label = "Set quantity", Route = "stock_update", Icon = "sliders", Form = new() { new() { Key = "qty", Label = "Total quantity", Type = "number", Required = true, Init = it => it.Dbl("qty") } }, Body = (it, f) => { var b = CopyObj(f); b["kind"] = "component"; b["id"] = it["id"]?.DeepClone(); return b; } } },
            },
            new()
            {
                Key = "maint", Label = "Maintenance", Icon = "wrench", Section = "Care", Route = _ => "maintenances", Pick = d => d.Rows("maintenances"), Id = it => it.Txt("id"),
                Title = it => it.Txt("title") != "" ? it.Txt("title") : it.Txt("type"), Subtitle = it => Fmt.Join(it.Txt("asset_tag"), it.Txt("asset"), it.Txt("supplier")),
                Status = it => it.Txt("done") != "" ? ("Done", "ok") : ("In progress", "info"), Badges = it => BadgesOf(it.Txt("type"), it.IsOn("warranty") ? "warranty" : ""),
                Fields = new() { new("start", "Started", "date"), new("done", "Finished", "date"), new("days", "Days"), new("cost", "Cost"), new("notes", "Notes") },
                Filters = new() { ("In progress", it => it.Txt("done") == "") }, Sorts = new() { ("Newest", ByStr(it => it.Txt("start"))) },
            },
            new()
            {
                Key = "warranty", Label = "Warranty & audits", Icon = "calendar-clock", Section = "Care", Route = _ => "reports",
                Pick = d =>
                {
                    var l = new List<JsonNode>();
                    foreach (var x in d.Rows("warranty")) { var o = x.DeepClone() as JsonObject ?? new(); o["why"] = "Warranty"; l.Add(o); }
                    foreach (var x in d.Rows("audit_due")) { var o = x.DeepClone() as JsonObject ?? new(); o["why"] = "Audit due"; l.Add(o); }
                    foreach (var x in d.Rows("eol")) { var o = x.DeepClone() as JsonObject ?? new(); o["why"] = "End of life"; l.Add(o); }
                    return l;
                },
                Id = it => it.Txt("why") + it.Txt("id"),
                Title = it => it.Txt("name") != "" ? it.Txt("name") : it.Txt("model"), Subtitle = it => Fmt.Join(it.Txt("tag"), it.Txt("model"), it.Txt("assigned") != "" ? $"→ {it.Txt("assigned")}" : ""),
                Status = it => (it.Txt("why"), it.Txt("why") == "Audit due" ? "info" : "warn"),
                Fields = new() { new("warranty_expires", "Warranty", "date"), new("next_audit", "Next audit", "date"), new("eol", "End of life", "date") },
                GroupBy = new() { ("Reason", it => it.Txt("why")) },
                Actions = new() { new() { Label = "Mark audited", Route = "audit", Icon = "check", Quick = true, Multi = true, Form = new() { new() { Key = "note", Label = "Note" } }, Body = (it, f) => { var b = CopyObj(f); b["id"] = it["id"]?.DeepClone(); return b; } } },
                Empty = "Nothing due — no warranties ending in 120 days, no audits due in 14 days.",
            },
            new()
            {
                Key = "idle", Label = "Spare stock", Icon = "archive", Section = "Care", Route = _ => "reports", Pick = d => d.Rows("idle"), Id = it => it.Txt("id"),
                Title = it => it.Txt("name") != "" ? it.Txt("name") : it.Txt("model"), Subtitle = it => Fmt.Join(it.Txt("tag"), it.Txt("model"), it.Txt("serial")),
                Status = _ => ("Ready to deploy", "ok"), Badges = it => BadgesOf(it.Txt("category"), it.Txt("location")), GroupBy = new() { ("Category", it => it.Txt("category", "—")) },
                Actions = new() { new() { Label = "Check out", Route = "checkout", Icon = "upload", Quick = true, Form = new() { new() { Key = "user_id", Label = "To person", Required = true, Suggest = new() { Route = "people", Pick = d => d.Rows("people"), Value = u => u.Txt("id"), Label = u => u.Txt("name"), Sub = u => Fmt.Join(u.Txt("username"), u.Txt("department")) } }, new() { Key = "note", Label = "Note" } }, Body = (it, f) => { var b = CopyObj(f); b["id"] = it["id"]?.DeepClone(); return b; } } },
            },
            new()
            {
                Key = "value", Label = "Value by category", Icon = "chart", Section = "Care", Route = _ => "reports", Pick = d => d.Rows("value_by_category"), Id = it => it.Txt("category"),
                Title = it => it.Txt("category"), Subtitle = it => $"{it.Num("count")} item(s)",
                Fields = new() { new("cost", "Bought for", "money"), new("book", "Book value today", "money") },
                Meter = it => it.Dbl("cost") > 0 ? (Math.Round(it.Dbl("book") / it.Dbl("cost") * 100), $"{Math.Round(it.Dbl("book") / it.Dbl("cost") * 100)}% of cost left") : null,
                Sorts = new() { ("Highest cost", ByNum(it => it.Dbl("cost"))) },
            },
            new() { Key = "locations", Label = "Locations", Icon = "pin", Section = "People & places", Route = _ => "locations", Pick = d => d.Rows("locations"), Id = it => it.Txt("id"), Title = it => it.Txt("name"), Subtitle = it => Fmt.Join(it.Txt("city"), it.Txt("country"), it.Txt("parent") != "" ? $"in {it.Txt("parent")}" : ""), Fields = new() { new("assets", "Assets here"), new("assigned", "Checked out here"), new("users", "People"), new("manager", "Manager") } },
        },
    };

    static CSpec SpecFog() => new()
    {
        Area = "fog", Title = "Imaging & PXE", Sub = "FOG Project · capture and deploy images, network boot", Icon = "disc", Group = "devices",
        Web = d => d.Txt("web"),
        Overview = new()
        {
            Route = "overview",
            Tiles = d =>
            {
                var c = d?["counts"]; var disk = d?["disk"];
                return new()
                {
                    ("Hosts", Fmt.N(c.Dbl("hosts"), 0), "", "hosts"),
                    ("Images", Fmt.N(c.Dbl("images"), 0), "", "images"),
                    ("Active tasks", Fmt.N(c.Dbl("active_tasks"), 0), c.Num("active_tasks") > 0 ? "info" : "", "tasks"),
                    ("Pending hosts", Fmt.N(c.Dbl("pending_hosts"), 0), "", ""),
                    ("ISOs", Fmt.N(c.Dbl("isos"), 0), "", ""),
                    ("Services", $"{d.Txt("services_ok")}/{d.Txt("services_total")}", d.Num("services_ok") == d.Num("services_total") ? "ok" : "crit", ""),
                    ("Disk used", disk != null ? $"{Math.Round(Pct(disk.Dbl("used"), disk.Dbl("total")))}%" : "—", "", ""),
                };
            },
            Lists = d => new() { ("Services", (d?["services"] as JsonObject ?? new()).Select(kv => (kv.Key, kv.Value?.ToString() ?? "", kv.Value?.ToString() == "active" ? "ok" : "crit")).ToList()) },
        },
        Views = new()
        {
            new()
            {
                Key = "hosts", Label = "Hosts", Icon = "laptop", Route = _ => "hosts", Pick = d => d.Rows("hosts"), Id = it => it.Txt("id"),
                Title = it => it.Txt("name"), Subtitle = it => Fmt.Join(it.Txt("mac"), it.Txt("ip")), Empty = "No hosts registered in FOG yet.",
                Actions = new()
                {
                    new() { Label = "Capture / deploy", Route = "task", Icon = "play", Danger = true, Confirm = "type", ConfirmName = it => it.Txt("name"), Body = (it, _) => new() { ["id"] = it["id"]?.DeepClone(), ["type"] = 1 } },
                    new() { Label = "Delete", Route = "host/delete", Icon = "trash", Danger = true, Need = "full", Confirm = "type", ConfirmName = it => it.Txt("name"), Body = (it, _) => new() { ["id"] = it["id"]?.DeepClone() } },
                },
            },
            new()
            {
                Key = "images", Label = "Images", Icon = "disc", Route = _ => "images", Pick = d => d.Rows("images"), Id = it => it.Txt("id"),
                Title = it => it.Txt("name"), Subtitle = it => it.Txt("description"), Empty = "No images yet.",
                Toolbar = new() { new() { Label = "New image", Route = "image/create", Icon = "plus", Form = new() { new() { Key = "name", Label = "Name", Required = true }, new() { Key = "description", Label = "Description" }, new() { Key = "os_id", Label = "OS", Type = "select", Required = true, Options = (d, _) => d.Rows("os").Select(o => (o.Txt("id"), o.Txt("name"))).ToList() }, new() { Key = "type_id", Label = "Type", Type = "select", Required = true, Options = (d, _) => d.Rows("types").Select(o => (o.Txt("id"), o.Txt("name"))).ToList() } }, Body = (_, f) => { var b = CopyObj(f); b["os_id"] = int.TryParse(f.Txt("os_id"), out var o) ? o : 0; b["type_id"] = int.TryParse(f.Txt("type_id"), out var t) ? t : 0; return b; } } },
            },
            new()
            {
                Key = "tasks", Label = "Tasks", Icon = "tasks", Route = _ => "tasks", Pick = d => d.Rows("active").Concat(d.Rows("recent")).ToList(), Id = it => it.Txt("id"),
                Title = it => it.Txt("name") != "" ? it.Txt("name") : it.Txt("host"), Subtitle = it => it.Txt("type"), Status = it => (it.Txt("state"), "info"), Empty = "No imaging tasks.",
                Actions = new() { new() { Label = "Cancel", Route = "cancel", Danger = true, Confirm = "yes", ConfirmName = it => it.Txt("name"), Body = (it, _) => new() { ["id"] = it["id"]?.DeepClone() } } },
            },
        },
    };

    static CSpec SpecServers() => new()
    {
        Area = "servers", Title = "Servers & ERP", Sub = "ERP servers · health, services, SQL, remote desktop", Icon = "server", Group = "infra",
        Overview = new()
        {
            Route = "overview",
            Tiles = d =>
            {
                var c = d?["counts"];
                return new()
                {
                    ("Servers", Fmt.N(c.Dbl("total"), 0), "", "servers"),
                    ("RDP up", Fmt.N(c.Dbl("rdp_up"), 0), c.Num("rdp_up") == c.Num("total") ? "ok" : "crit", ""),
                    ("Remote control", Fmt.N(c.Dbl("mesh"), 0), "", ""),
                    ("Evaluation licences", Fmt.N(c.Dbl("evaluation"), 0), c.Num("evaluation") > 0 ? "warn" : "", ""),
                };
            },
        },
        Views = new()
        {
            new()
            {
                Key = "servers", Label = "Servers", Icon = "server", Route = _ => "overview", Pick = d => d.Rows("servers"), Id = it => it.Txt("key"),
                Title = it => it.Txt("name"), Subtitle = it => $"{it.Txt("ip")} · {it.Txt("role")}",
                Status = it => it.IsOn("rdp_up") ? ("RDP up", "ok") : ("RDP down", "crit"),
                Badges = it => BadgesOf(it.Txt("os"), it.IsOn("evaluation") ? ("Evaluation", "warn") : "", it?["service_counts"] != null ? $"{it["service_counts"].Txt("running")} services running" : ""),
                Meter = it => it["mem"] != null ? (it.Dbl("mem"), $"Memory {Math.Round(it.Dbl("mem"))}% of {Gb(it.Dbl("mem_total"))}") : null,
                Fields = new()
                {
                    new("cpu", "CPU", "pct"),
                    new(it => string.Join(" · ", it.Rows("disks").Select(d => $"{d.Txt("vol")} {Math.Round(100 * d.Dbl("free") / Math.Max(1, d.Dbl("size")))}% free")), "Disks"),
                    new("sql_conns", "SQL connections"),
                    new("logons_5m", "Sign-ins 5 min"),
                    new("processes", "Processes"),
                    new("boot", "Booted", "ago"),
                    new("rdp_ms", "RDP response", "ms"),
                },
                Actions = new()
                {
                    new() { Label = "Web RDP", Route = "session", Icon = "monitor", Body = (it, _) => new() { ["key"] = it.Txt("key"), ["mode"] = "rdp" }, Open = (_, it) => it.Txt("web_rdp"), ConfirmName = it => it.Txt("name") },
                    new() { Label = "Remote desktop (Mesh)", Route = "session", Icon = "monitor", Body = (it, _) => new() { ["key"] = it.Txt("key"), ["mode"] = "desktop" }, Open = (r, _) => SessionUrl(r), ConfirmName = it => it.Txt("name") },
                    new() { Label = "Terminal", Route = "session", Icon = "terminal", Need = "full", Body = (it, _) => new() { ["key"] = it.Txt("key"), ["mode"] = "terminal" }, Open = (r, _) => SessionUrl(r), ConfirmName = it => it.Txt("name") },
                },
            },
        },
    };

    static CSpec SpecHosts() => new()
    {
        Area = "hosts", Title = "Linux hosts", Sub = "Every Linux container: health, services, logs, pending updates — restart a service, install updates or reboot without leaving the dashboard", Icon = "server", Group = "infra",
        Overview = new()
        {
            Route = "overview",
            Tiles = d =>
            {
                var c = d?["counts"];
                return new()
                {
                    ("Machines", Fmt.N(c.Dbl("total"), 0), "", "hosts"),
                    ("Answering", Fmt.N(c.Dbl("up"), 0), c.Num("down") > 0 ? "crit" : "ok", "hosts"),
                    ("Failed services", Fmt.N(c.Dbl("failed_units"), 0), c.Num("failed_units") > 0 ? "warn" : "ok", "hosts"),
                    ("Need updates", Fmt.N(c.Dbl("updates"), 0), c.Num("updates") > 0 ? "warn" : "ok", "hosts"),
                    ("Need a restart", Fmt.N(c.Dbl("reboot"), 0), c.Num("reboot") > 0 ? "warn" : "ok", "hosts"),
                    ("Disk over 85 %", Fmt.N(c.Dbl("disk_high"), 0), c.Num("disk_high") > 0 ? "warn" : "ok", "hosts"),
                    ("Under pressure", Fmt.N(c.Dbl("pressure"), 0), c.Num("pressure") > 0 ? "warn" : "ok", "hosts"),
                };
            },
            Lists = d => new()
            {
                ("Needs attention", d.Rows("hosts").Where(h => !h.IsOn("up") || h.Num("failed") > 0 || h.IsOn("reboot_required") || h.Dbl("disk_pct") >= 85).Select(h =>
                    ($"{h.Txt("name")} (CT {h.Txt("ct")})", !h.IsOn("up") ? "not answering" : Fmt.Join(h.Num("failed") > 0 ? $"{h.Num("failed")} failed service{(h.Num("failed") > 1 ? "s" : "")}" : "", h.IsOn("reboot_required") ? "restart needed" : "", h.Dbl("disk_pct") >= 85 ? $"disk {h.Txt("disk_pct")}%" : ""), "")).ToList()),
            },
        },
        Views = new()
        {
            new()
            {
                Key = "hosts", Label = "Machines", Icon = "server", Route = _ => "overview", Pick = d => d.Rows("hosts"), Id = it => it.Txt("id"),
                Title = it => it.Txt("name"), Subtitle = it => $"CT {it.Txt("ct")} · {it.Txt("ip")} · {it.Txt("role")}",
                Status = it => !it.IsOn("up") ? ("Not answering", "crit") : it.Num("failed") > 0 ? ($"{it.Num("failed")} failed", "warn") : it.IsOn("reboot_required") ? ("Restart needed", "warn") : ("Running", "ok"),
                Badges = it => BadgesOf(it.Num("updates") > 0 ? ($"{it.Num("updates")} updates", "warn") : "", Math.Max(it.Dbl("psi_cpu"), Math.Max(it.Dbl("psi_mem"), it.Dbl("psi_io"))) >= 25 ? ("Under pressure", "warn") : "", it.IsOn("domain") ? "In the domain" : ""),
                Meter = it => it.IsOn("up") ? (it.Dbl("mem_pct"), $"Memory {it.Txt("mem_pct")}% of {Math.Round(it.Dbl("mem_total_mb") / 102.4) / 10} GB") : null,
                Fields = new()
                {
                    new("os", "System"), new("kernel", "Kernel"), new("uptime_days", "Up for (days)"), new("load", "Load (1/5/15 min)"), new("cpus", "CPUs"),
                    new(it => it.IsOn("up") ? $"{it.Txt("disk_used_gb")} of {it.Txt("disk_total_gb")} GB ({it.Txt("disk_pct")}%)" : "", "Disk"),
                    new("running", "Services running"),
                    new(it => it.IsOn("up") ? $"CPU {it.Txt("psi_cpu")}% · memory {it.Txt("psi_mem")}% · disk {it.Txt("psi_io")}%" : "", "Time spent waiting (last minute)"),
                    new(it => it.IsOn("up") && it.Dbl("swap_total_mb") > 0 ? $"{it.Txt("swap_used_mb")} of {it.Txt("swap_total_mb")} MB" : "", "Swap in use"),
                    new("error", "Problem"),
                },
                GroupBy = new() { ("Status", it => !it.IsOn("up") ? "Not answering" : it.Num("failed") > 0 ? "Failed services" : it.Num("updates") > 0 ? "Updates waiting" : "Healthy"), ("Role", it => it.Txt("role")) },
                Panels = new()
                {
                    new() { Title = "Services (failed first)", Route = it => $"units?id={it.Txt("id")}", Pick = d => d?["units"], Cols = new[] { "service", "state", "detail", "description" } },
                    new() { Title = "Updates waiting", Route = it => $"updates?id={it.Txt("id")}", Pick = d => d?["updates"], Cols = new[] { "package", "from", "to" } },
                    new() { Title = "Recent system log", Route = it => $"logs?id={it.Txt("id")}", Pick = d => d?["lines"], Cols = new[] { "line" } },
                    new() { Title = "Last update run", Route = it => $"upgrade_log?id={it.Txt("id")}", Pick = d => d?["lines"], Cols = new[] { "line" } },
                },
                Actions = new()
                {
                    new() { Label = "Restart a service", Route = "restart", Icon = "refresh", Need = "full", When = it => it.IsOn("up"), Form = new() { new() { Key = "unit", Label = "Service name", Required = true, Placeholder = "nginx" } }, Body = (it, f) => { var b = CopyObj(f); b["id"] = it.Txt("id"); return b; } },
                    new() { Label = "Start a service", Route = "start", Icon = "play", Need = "full", When = it => it.IsOn("up"), Form = new() { new() { Key = "unit", Label = "Service name", Required = true } }, Body = (it, f) => { var b = CopyObj(f); b["id"] = it.Txt("id"); return b; } },
                    new() { Label = "Stop a service", Route = "stop", Icon = "pause", Need = "full", Danger = true, When = it => it.IsOn("up"), Form = new() { new() { Key = "unit", Label = "Service name", Required = true } }, Body = (it, f) => { var b = CopyObj(f); b["id"] = it.Txt("id"); return b; } },
                    new() { Label = "Install updates", Route = "upgrade", Icon = "download", Need = "full", When = it => it.IsOn("up") && it.Num("updates") > 0, Confirm = "yes", ConfirmName = it => it.Txt("name"), Body = (it, _) => new() { ["id"] = it.Txt("id") } },
                    new() { Label = "Restart machine", Route = "reboot", Icon = "power", Danger = true, Need = "full", When = it => it.IsOn("up"), Confirm = "yes", ConfirmName = it => it.Txt("name"), Body = (it, _) => new() { ["id"] = it.Txt("id") } },
                },
                Toolbar = new() { new() { Label = "Refresh", Route = "refresh", Icon = "refresh", Body = (_, _) => new() } },
                Empty = "No machines found.",
            },
        },
    };

    static CSpec SpecPosture() => new()
    {
        Area = "posture", Title = "Security checks", Sub = "A self-test of the public protections: every weakness the outside security test found is re-checked here, so a fix cannot quietly come back", Icon = "shield-check", Group = "security",
        Overview = new()
        {
            Route = "overview",
            Tiles = d =>
            {
                var c = d?["counts"];
                return new()
                {
                    ("Protections checked", Fmt.N(c.Dbl("total"), 0), "", "checks"),
                    ("Passing", Fmt.N(c.Dbl("pass"), 0), "ok", "checks"),
                    ("Failing", Fmt.N(c.Dbl("fail"), 0), c.Num("fail") > 0 ? "crit" : "ok", "checks"),
                    ("Known & accepted", Fmt.N(c.Dbl("accepted"), 0), "", "checks"),
                    ("Score", c?["score"] != null ? c.Txt("score") + " %" : "", c.Num("score") == 100 ? "ok" : "warn", "checks"),
                };
            },
            Lists = d => new() { ("Needs attention", d.Rows("checks").Where(c => c.Txt("level") == "fail").Select(c => (c.Txt("title"), $"got {c.Txt("got")}, must be {c.Txt("expected")}", "")).ToList()) },
        },
        Views = new()
        {
            new()
            {
                Key = "checks", Label = "Checks", Icon = "shield-check", Route = _ => "overview", Pick = d => d.Rows("checks"), Id = it => it.Txt("id"),
                Title = it => it.Txt("title"), Subtitle = it => $"Finding {it.Txt("finding")} · {it.Txt("group")}",
                Status = it => it.Txt("level") == "pass" ? ("Protected", "ok") : it.Txt("level") == "info" ? ("Accepted", "warn") : ("FAILING", "crit"),
                Badges = it => new() { ($"{it.Txt("ms")} ms", "") },
                Fields = new() { new("why", "Why it matters"), new("expected", "Must be"), new("got", "Answer now"), new("group", "Area") },
                GroupBy = new() { ("Result", it => it.Txt("level") == "pass" ? "Protected" : it.Txt("level") == "info" ? "Known & accepted" : "Failing"), ("Area", it => it.Txt("group")) },
                Toolbar = new() { new() { Label = "Run the checks again", Route = "refresh", Icon = "refresh", Body = (_, _) => new() } },
                Empty = "No checks.",
            },
        },
    };

    static CSpec SpecAuthentik() => new()
    {
        Area = "authentik", Title = "Sign-in admin", Sub = "Single sign-on (Authentik): who can sign in, two-factor (policy, who has it, reset), their groups and sessions, the apps behind it and the latest sign-in events — switch people on or off, send recovery links", Icon = "key", Group = "people",
        Web = _ => "/sso",
        Overview = new()
        {
            Route = "overview",
            Tiles = d =>
            {
                var c = d?["counts"];
                return new()
                {
                    ("People", Fmt.N(c.Dbl("users"), 0), "", "users"),
                    ("Active", Fmt.N(c.Dbl("active"), 0), "ok", "users"),
                    ("Switched off", Fmt.N(c.Dbl("inactive"), 0), c.Num("inactive") > 0 ? "warn" : "", "users"),
                    ("Groups", Fmt.N(c.Dbl("groups"), 0), "", "groups"),
                    ("Apps", Fmt.N(c.Dbl("apps"), 0), "", "apps"),
                };
            },
            Lists = d => new() { ("Switched off", d.Rows("users").Where(u => !u.IsOn("active")).Take(10).Select(u => ($"{u.Txt("name")} ({u.Txt("username")})", u.Txt("last_login") != "" ? "last seen " + ShortDate(u.Txt("last_login")) : "never signed in", "")).ToList()) },
        },
        Views = new()
        {
            new()
            {
                Key = "users", Label = "People", Icon = "users", Route = _ => "overview", Pick = d => d.Rows("users"), Id = it => it.Txt("id"),
                Title = it => it.Txt("name"), Subtitle = it => Fmt.Join(it.Txt("username"), it.Txt("email")),
                Status = it => it.IsOn("active") ? ("Can sign in", "ok") : ("Switched off", "warn"),
                Badges = it => BadgesOf(it.Txt("type") is not ("" or "internal") ? it.Txt("type") : "", it.IsOn("protected") ? "Protected" : ""),
                Fields = new() { new("username", "Username"), new("email", "Email"), new("last_login", "Last sign-in", "date"), new(it => string.Join(", ", it.List("groups").Take(8).Select(x => x?.ToString() ?? "")), "Groups") },
                GroupBy = new() { ("Status", it => it.IsOn("active") ? "Active" : "Switched off") },
                Panels = new() { new() { Title = "Signed-in sessions", Route = it => $"user_sessions?id={it.Txt("id")}", Pick = d => d?["sessions"], Cols = new[] { "started", "from", "browser", "device" } } },
                Toolbar = new() { new() { Label = "Sync AD → SSO", Route = "ldap_sync", Icon = "refresh", Need = "full", Body = (_, _) => new() } },
                Actions = new()
                {
                    new() { Label = "Switch off", Route = "set_active", Icon = "pause", Need = "full", Danger = true, When = it => it.IsOn("active") && !it.IsOn("protected"), Confirm = "yes", ConfirmName = it => it.Txt("username"), Body = (it, _) => new() { ["id"] = it["id"]?.DeepClone(), ["active"] = false } },
                    new() { Label = "Switch on", Route = "set_active", Icon = "play", Need = "full", When = it => !it.IsOn("active") && !it.IsOn("protected"), Body = (it, _) => new() { ["id"] = it["id"]?.DeepClone(), ["active"] = true } },
                    new() { Label = "Send recovery link", Route = "recovery", Icon = "key", Need = "full", When = it => !it.IsOn("protected"), Confirm = "yes", ConfirmName = it => it.Txt("username"), Body = (it, _) => new() { ["id"] = it["id"]?.DeepClone() } },
                    new() { Label = "Sign out everywhere", Route = "sign_out", Icon = "out", Need = "full", When = it => !it.IsOn("protected"), Confirm = "yes", ConfirmName = it => it.Txt("username"), Body = (it, _) => new() { ["id"] = it["id"]?.DeepClone() } },
                    new() { Label = "Add to a group", Route = "group_add", Icon = "plus", Need = "full", When = it => !it.IsOn("protected"), Form = new() { new() { Key = "group", Label = "Group name", Required = true, Placeholder = "Sales_Users" } }, Body = (it, f) => { var b = CopyObj(f); b["id"] = it["id"]?.DeepClone(); return b; } },
                    new() { Label = "Remove from a group", Route = "group_remove", Icon = "trash", Need = "full", When = it => !it.IsOn("protected"), Form = new() { new() { Key = "group", Label = "Group name", Required = true, Init = it => it.List("groups").FirstOrDefault()?.ToString() ?? "" } }, Body = (it, f) => { var b = CopyObj(f); b["id"] = it["id"]?.DeepClone(); return b; } },
                },
                Empty = "No people found.",
            },
            new()
            {
                Key = "mfa_policy", Label = "2FA policy", Icon = "shield-check", Route = _ => "mfa", Pick = d => d.Rows("settings"), Id = it => it.Txt("id"),
                Title = it => it.Txt("name"), Subtitle = it => it.Txt("note"),
                Status = it => it.Txt("id") == "mode" ? (it.Txt("value").Split(':')[0], it.Txt("value").StartsWith("Optional") ? "warn" : "ok") : null,
                Fields = new() { new("value", "Now") },
                Toolbar = new()
                {
                    new()
                    {
                        Label = "Change policy", Route = "mfa_policy", Icon = "shield-check", Need = "full",
                        Form = new()
                        {
                            new() { Key = "mode", Label = "Who must use two-factor", Type = "select", Options = (_, _) => new() { ("everyone", "Everyone"), ("groups", "Only the groups below"), ("optional", "Nobody — optional") }, InitData = d => d?["policy"].Txt("mode", "everyone"), Hint = "People without two-factor set it up at their next sign-in. Nobody is ever locked out by this setting." },
                            new() { Key = "groups", Label = "Groups (when “Only the groups below”)", Placeholder = "SG-Dashboard-Admins, SG-Dept-IT", InitData = d => string.Join(", ", d?["policy"].List("groups").Select(x => x?.ToString() ?? "") ?? Array.Empty<string>()), Hint = "Single sign-on group names, separated by commas." },
                            new() { Key = "m_totp", Label = "Authenticator app (Google / Microsoft Authenticator…)", Type = "checkbox", InitData = d => d?["policy"].List("methods").Any(x => x?.ToString() == "totp") ?? false },
                            new() { Key = "m_webauthn", Label = "Passkey / security key (Face ID, fingerprint, YubiKey)", Type = "checkbox", InitData = d => d?["policy"].List("methods").Any(x => x?.ToString() == "webauthn") ?? false },
                            new() { Key = "m_static", Label = "Recovery codes (backup, one-time use)", Type = "checkbox", InitData = d => d?["policy"].List("methods").Any(x => x?.ToString() == "static") ?? false, Hint = "Taking a method away means people who only have that one must set up another." },
                            new() { Key = "remember", Label = "How often the code is asked", Type = "select", Options = (_, _) => new() { ("0", "Every sign-in"), ("12h", "Once every 12 hours"), ("1d", "Once a day"), ("7d", "Once a week"), ("30d", "Once a month") }, InitData = d => d?["policy"].Txt("remember", "0") },
                        },
                    },
                },
                Empty = "Two-factor settings couldn't be read.",
            },
            new()
            {
                Key = "mfa", Label = "Two-factor", Icon = "key", Route = _ => "mfa", Pick = d => d.Rows("people"), Id = it => it.Txt("id"),
                Title = it => it.Txt("name"), Subtitle = it => Fmt.Join(it.Txt("username"), it.Txt("email")),
                Status = it => it.IsOn("has") ? ("Two-factor on", "ok") : it.IsOn("required") ? ("Must set up", "warn") : ("Not set up", ""),
                Badges = it => it.List("methods").Select(x => (x?.ToString() ?? "", "")).Concat(it.IsOn("protected") ? new[] { ("Protected", "") } : Array.Empty<(string, string)>()).ToList(),
                Fields = new() { new(it => string.Join(", ", it.List("methods").Select(x => x?.ToString() ?? "")) is { Length: > 0 } j ? j : "—", "Methods"), new("devices", "Devices", "num"), new("last_login", "Last sign-in", "date") },
                Filters = new() { ("Must set up", it => it.IsOn("required") && !it.IsOn("has")), ("Has two-factor", it => it.IsOn("has")), ("No two-factor", it => !it.IsOn("has")) },
                GroupBy = new() { ("Status", it => it.IsOn("has") ? "Two-factor on" : it.IsOn("required") ? "Must set up at next sign-in" : "Not set up (optional)") },
                Sorts = new() { ("Name", ByStr(it => it.Txt("name"))), ("Last sign-in", ByStr(it => it.Txt("last_login"))) },
                Panels = new() { new() { Title = "Two-factor devices", Route = it => it.IsOn("has") ? $"mfa_devices?id={it.Txt("id")}" : null, Pick = d => d?["devices"], Cols = new[] { "method", "name", "added", "last used" } } },
                Actions = new() { new() { Label = "Reset two-factor", Route = "mfa_reset", Icon = "refresh", Need = "full", Danger = true, When = it => it.IsOn("has") && !it.IsOn("protected"), Confirm = "type", ConfirmName = it => it.Txt("username"), Body = (it, _) => new() { ["id"] = it["id"]?.DeepClone() } } },
                Empty = "No people found.",
            },
            new() { Key = "apps", Label = "Apps", Icon = "grid", Route = _ => "overview", Pick = d => d.Rows("apps"), Id = it => it.Txt("id"), Title = it => it.Txt("name"), Subtitle = it => it.Txt("group"), Badges = it => BadgesOf(it.Txt("provider")), Fields = new() { new("slug", "Name"), new("launch", "Opens") }, Empty = "No apps." },
            new() { Key = "groups", Label = "Groups", Icon = "users", Route = _ => "overview", Pick = d => d.Rows("groups"), Id = it => it.Txt("id"), Title = it => it.Txt("name"), Subtitle = it => $"{it.Num("members")} member{(it.Num("members") == 1 ? "" : "s")}", Badges = it => BadgesOf(it.IsOn("protected") ? "Protected" : ""), Empty = "No groups." },
            new() { Key = "events", Label = "Sign-in events", Icon = "activity", Route = _ => "events", Pick = d => d.Rows("events"), Id = it => it.Txt("when") + it.Txt("action") + it.Txt("who"), Title = it => it.Txt("action"), Subtitle = it => Fmt.Join(it.Txt("who"), it.Txt("app"), it.Txt("from")), Fields = new() { new("when", "When"), new("from", "From") }, Empty = "No events." },
        },
    };

    static CSpec SpecPower() => new()
    {
        Area = "power", Title = "Power manager", Sub = "Start, shut down, freeze, reboot or stop every VM, container, the host, TrueNAS and the PCs", Icon = "power", Group = "infra",
        Views = new() { new() { Key = "machines", Label = "Machines", Icon = "power", Route = _ => "overview", Custom = "power", Id = it => it.Txt("id"), Title = it => it.Txt("name") } },
    };

    static CSpec SpecTerminal() => new()
    {
        Area = "terminal", Title = "Terminal", Sub = "Shells for every container and VM, OPNsense and TrueNAS", Icon = "terminal", Group = "infra",
        Overview = new() { Route = "overview", Tiles = d => { var c = d?["counts"]; return new() { ("Targets", Fmt.N(c.Dbl("total"), 0), "", "targets"), ("Ready", Fmt.N(c.Dbl("ready"), 0), "ok", "targets"), ("Containers", Fmt.N(c.Dbl("ct"), 0), "", ""), ("VMs", Fmt.N(c.Dbl("vm"), 0), "", "") }; } },
        Views = new()
        {
            new()
            {
                Key = "targets", Label = "Targets", Icon = "terminal", Route = _ => "overview", Pick = d => d.Rows("targets"), Id = it => it.Txt("id"),
                Title = it => it.Txt("name"), Subtitle = it => $"{it.Txt("kind")} · {it.Txt("ip")} · {it.Txt("about")}",
                Status = it => it.IsOn("ready") ? ("Ready", "ok") : (it.Txt("why", "Not ready"), "warn"),
                Badges = it => BadgesOf(it.Txt("via"), it.Txt("status")),
                Filters = new() { ("Ready", it => it.IsOn("ready")), ("Containers", it => it.Txt("kind") == "ct"), ("VMs", it => it.Txt("kind") == "vm") },
                Actions = new() { new() { Label = "Open shell", Route = "session", Icon = "terminal", Need = "full", When = it => it.IsOn("ready"), Body = (it, _) => new() { ["id"] = it["id"]?.DeepClone() }, Open = (r, _) => SessionUrl(r), ConfirmName = it => it.Txt("name") } },
            },
        },
    };

    static CSpec SpecTruenas() => new()
    {
        Area = "truenas", Title = "TrueNAS", Sub = "Storage pool, datasets, shares, disks and cloud backup", Icon = "hard-drive", Group = "infra",
        Overview = new()
        {
            Route = "overview",
            Tiles = d =>
            {
                var av = d?["antivirus"]; var th = av.Num("detections_30d") + av.Num("suspicious_30d");
                var l = new List<(string, string, string, string)>
                {
                    ("Pools", Fmt.N(d.Rows("pools").Count, 0), d.Rows("pools").All(p => p.IsOn("healthy")) ? "ok" : "crit", "pools"),
                    ("Datasets", Fmt.N(d.Rows("datasets").Count, 0), "", "datasets"),
                    ("Disks", Fmt.N(d.Rows("disks").Count, 0), "", "disks"),
                    ("Shares", Fmt.N(d.Rows("shares").Count, 0), "", "shares"),
                    ("Cloud sync tasks", Fmt.N(d.Rows("cloudsync").Count, 0), d.Rows("cloudsync").Any(c => c.Txt("error") != "") ? "crit" : "ok", "cloud"),
                    ("Antivirus", av.Txt("state") == "RUNNING" ? "Protected" : av.Txt("state", "—"), av.Txt("state") == "RUNNING" ? "ok" : "crit", "antivirus"),
                };
                if (th > 0) l.Add(("Threats (30 d)", Fmt.N(th, 0), "crit", "threats"));
                l.Add(("Alerts", Fmt.N(d.Rows("alerts").Count, 0), d.Rows("alerts").Count > 0 ? "warn" : "", ""));
                l.Add(("Uptime", d?["system"] != null ? $"{Math.Round(d["system"].Dbl("uptime") / 86400)} d" : "—", "", ""));
                l.Add(("Version", d?["system"].Txt("version", "—") ?? "—", "", ""));
                return l;
            },
            Lists = d => new() { ("Alerts", d.Rows("alerts").Select(a => (Fmt.Join(a.Txt("formatted"), a.Txt("text"), a.Txt("klass")) is var s && s.Length > 90 ? s[..90] : s, a.Txt("level"), a.Txt("level") == "CRITICAL" ? "crit" : "warn")).ToList()) },
        },
        Views = new()
        {
            new() { Key = "pools", Label = "Pools", Section = "Storage", Icon = "database", Route = _ => "overview", Pick = d => d.Rows("pools"), Id = it => it.Txt("id"), Title = it => it.Txt("name"), Subtitle = it => $"{it.Txt("layout")} · fragmentation {it.Txt("fragmentation")}", Status = it => it.IsOn("healthy") ? ("Healthy", "ok") : (it.Txt("status"), "crit"), Meter = it => (Pct(it.Dbl("allocated"), it.Dbl("size")), $"{Gb(it.Dbl("allocated"))} used of {Gb(it.Dbl("size"))}"), Actions = new() { new() { Label = "Start scrub", Route = "scrub", Icon = "play", Confirm = "yes", ConfirmName = it => it.Txt("name"), Body = (it, _) => new() { ["id"] = it["id"]?.DeepClone(), ["name"] = it.Txt("name") } } } },
            new() { Key = "datasets", Label = "Datasets", Section = "Storage", Icon = "folder", Route = _ => "overview", Pick = d => d.Rows("datasets"), Id = it => it.Txt("id"), Title = it => it.Txt("name"), Subtitle = it => $"{it.Txt("compression")} · ratio {it.Txt("ratio")}", Badges = it => BadgesOf(it.IsOn("encrypted") ? "Encrypted" : "", $"{it.Num("snapshots")} snapshots"), Meter = it => (Pct(it.Dbl("used"), it.Dbl("used") + it.Dbl("available")), $"{Gb(it.Dbl("used"))} used · {Gb(it.Dbl("available"))} free"), Actions = new() { new() { Label = "Take snapshot", Route = "snapshot_create", Icon = "plus", Form = new() { new() { Key = "name", Label = "Snapshot name", Init = _ => $"manual-{Fmt.Iso(DateTime.Today)}" }, new() { Key = "recursive", Label = "Include child datasets", Type = "checkbox" } }, Body = (it, f) => { var b = CopyObj(f); b["dataset"] = it["id"]?.DeepClone(); return b; } } } },
            new() { Key = "disks", Label = "Disks", Section = "Storage", Icon = "hard-drive", Route = _ => "overview", Pick = d => d.Rows("disks"), Id = it => it.Txt("name"), Title = it => $"{it.Txt("name")} · {it.Txt("model")}", Subtitle = it => $"{it.Txt("type")} · {Gb(it.Dbl("size"))} · serial {it.Txt("serial")}", Status = it => it["temp"] != null ? ($"{Math.Round(it.Dbl("temp"))} °C", it.Dbl("temp") > 50 ? "crit" : it.Dbl("temp") > 42 ? "warn" : "ok") : null },
            new()
            {
                Key = "shares", Label = "Shares", Section = "Sharing & access", Icon = "folder", Route = _ => "overview", Pick = d => d.Rows("shares"), Id = it => it.Txt("id"),
                Title = it => it.Txt("name"), Subtitle = it => it.Txt("path"),
                Toggles = new() { new() { Label = "Shared", Route = "share", On = it => it.IsOn("enabled"), Body = (it, v) => new() { ["id"] = it["id"]?.DeepClone(), ["enabled"] = v }, ConfirmOff = "Turn off the {name} share? People lose access to it." } },
                Status = it => it.IsOn("enabled") ? ("On", "ok") : ("Off", "warn"), Badges = it => BadgesOf(it.Txt("purpose"), it.Txt("comment")),
                Actions = new() { new() { Label = "Turn on", Route = "share", When = it => !it.IsOn("enabled"), Body = (it, _) => new() { ["id"] = it["id"]?.DeepClone(), ["enabled"] = true } }, new() { Label = "Turn off", Route = "share", Danger = true, Need = "full", Confirm = "yes", ConfirmName = it => it.Txt("name"), When = it => it.IsOn("enabled"), Body = (it, _) => new() { ["id"] = it["id"]?.DeepClone(), ["enabled"] = false } } },
            },
            new() { Key = "snapshots", Label = "Snapshots", Icon = "history", Section = "Data protection", Route = _ => "overview", Pick = d => d.Rows("snapshots"), Id = it => it.Txt("id"), Title = it => it.Txt("name"), Subtitle = it => it.Txt("dataset"), Fields = new() { new("created", "Taken", "epoch"), new("used", "Size", "bytes") }, Sorts = new() { ("Newest", ByNum(it => it.Dbl("created"))), ("Largest", ByNum(it => it.Dbl("used"))) }, GroupBy = new() { ("Dataset", it => it.Txt("dataset")) }, Actions = new() { new() { Label = "Delete snapshot", Route = "snapshot_delete", Icon = "trash", Danger = true, Need = "full", Confirm = "type", ConfirmName = it => it.Txt("name"), Body = (it, _) => new() { ["id"] = it["id"]?.DeepClone() } } } },
            new()
            {
                Key = "directory", Label = "Directory (AD)", Icon = "network", Section = "Sharing & access", Route = _ => "directory", Pick = d => d != null ? new() { d } : new(), Id = _ => "ad",
                Title = it => $"{it.Txt("domain", "Active Directory")} · {it.Txt("hostname", "nas")}", Subtitle = it => Fmt.Join(it.Txt("realm"), it.Txt("site")),
                Status = it => (it.Txt("status", "—"), it.Txt("status") == "HEALTHY" ? "ok" : it.Txt("status") == "JOINING" ? "info" : "crit"),
                Badges = it => BadgesOf(it.Txt("credential_type") == "KERBEROS_PRINCIPAL" ? "Machine account" : it.Txt("credential_type"), it.Txt("principal")),
                Fields = new() { new("message", "Message"), new("account_cache", "Account cache", "bool"), new("dns_updates", "DNS updates", "bool"), new("timeout", "Timeout (s)") },
                Actions = new()
                {
                    new() { Label = "Update domain credentials", Route = "directory/credential", Icon = "key", Quick = true, Need = "full", Form = new() { new() { Key = "username", Label = "Domain admin user", Required = true, Init = _ => "Administrator" }, new() { Key = "password", Label = "Password", Type = "password", Required = true, Hint = "Used once to re-join the NAS to the domain (e.g. after the Administrator password changed). Not stored by the dashboard." } } },
                    new() { Label = "Refresh user & group cache", Route = "directory/refresh", Icon = "refresh", Quick = true, Body = (_, _) => new() },
                },
            },
            new() { Key = "nasusers", Label = "Local users", Icon = "users", Section = "Sharing & access", Route = _ => "overview", Pick = d => d.Rows("users"), Id = it => it.Txt("username"), Title = it => it.Txt("full_name") != "" ? it.Txt("full_name") : it.Txt("username"), Subtitle = it => it.Txt("username"), Badges = it => BadgesOf(it.IsOn("smb") ? "SMB" : "", it.IsOn("admin") ? ("Admin", "warn") : "", it.IsOn("locked") ? ("Locked", "crit") : "") },
            new()
            {
                Key = "alerts", Label = "Alerts", Section = "Health", Icon = "bell", Route = _ => "overview", Pick = d => d.Rows("alerts"),
                Id = it => (it.Txt("uuid") != "" ? it.Txt("uuid") : it.Txt("id") != "" ? it.Txt("id") : it.Txt("formatted")) is var s && s.Length > 80 ? s[..80] : s,
                Title = it => Fmt.Join(it.Txt("formatted"), it.Txt("text"), it.Txt("klass")) is { Length: > 0 } j ? (j.Length > 140 ? j[..140] : j) : "Alert",
                Subtitle = it => Fmt.Join(it.Txt("klass"), it["datetime"] != null ? FmtVal(it["datetime"] is JsonObject dt ? dt.Txt("$date") : it.Txt("datetime"), "date") : ""),
                Status = it => (it.Txt("level"), it.Txt("level") == "CRITICAL" ? "crit" : it.Txt("level") == "WARNING" ? "warn" : "info"),
                Actions = new() { new() { Label = "Dismiss", Route = "alert/dismiss", Icon = "check", Quick = true, When = it => it.Txt("uuid") != "", Body = (it, _) => new() { ["uuid"] = it.Txt("uuid") } } },
                Empty = "No TrueNAS alerts.",
            },
            new() { Key = "cloud", Label = "Cloud backup", Section = "Data protection", Icon = "cloud", Route = _ => "overview", Pick = d => d.Rows("cloudsync"), Id = it => it.Txt("id"), Title = it => it.Txt("description"), Subtitle = it => $"{it.Txt("path")} → {it.Txt("provider")} {it.Txt("folder")} · {it.Txt("direction")} {it.Txt("mode")}", Status = it => (it.Txt("state", "—"), it.Txt("error") != "" ? "crit" : it.Txt("state") == "SUCCESS" ? "ok" : it.Txt("state") == "RUNNING" ? "info" : "warn"), Fields = new() { new("finished", "Last finished", "ago"), new("progress", "Progress %"), new("detail", "Detail") }, Actions = new() { new() { Label = "Sync now", Route = "sync", Icon = "refresh", Body = (it, _) => new() { ["id"] = it["id"]?.DeepClone() } } } },
            new()
            {
                Key = "antivirus", Label = "Antivirus", Section = "Security", Icon = "shield", Route = _ => "antivirus", Pick = d => d?["app"].Txt("state") != "" ? new() { d! } : new(), Id = _ => "av",
                Title = _ => "ClamAV antivirus", Subtitle = it => it.Txt("engine"), Status = it => (it?["app"].Txt("state") == "RUNNING" ? "Protected" : it?["app"].Txt("state", "—") ?? "—", it?["app"].Txt("state") == "RUNNING" ? "ok" : "crit"),
                Badges = _ => new() { ("Hourly + nightly scans", "") },
                Fields = new() { new("last_hourly.time", "Last hourly scan", "epoch"), new("last_hourly.files", "Hourly files checked"), new("last_full.time", "Last full scan", "epoch"), new("last_full.files", "Full scan files checked"), new("signatures", "Definitions date", "epoch"), new(it => it?["counts"].Num("detections_30d") + it?["counts"].Num("suspicious_30d"), "Threats (30 d)") },
                Actions = new() { new() { Label = "Scan all now", Route = "antivirus/scan", Icon = "play", Confirm = "yes", Body = (_, _) => new() } },
                Empty = "Antivirus app not installed.",
            },
            new()
            {
                Key = "threats", Label = "Threats", Section = "Security", Icon = "bell", Route = _ => "antivirus",
                Pick = d => d.Rows("detections").Concat(d.Rows("suspicious")).OrderByDescending(it => it.Dbl("time")).ToList(),
                Id = it => $"{(it.Txt("file") != "" || it.Txt("threat") != "" ? "d" : "s")}:{(it.Txt("id") != "" ? it.Txt("id") : it.Txt("time") != "" ? it.Txt("time") : it.Txt("file"))}",
                Title = it => it.Txt("file") != "" ? it.Txt("file") : it.Txt("text", "Threat"), Subtitle = it => it.Txt("threat") != "" ? it.Txt("threat") : it.Txt("kind"),
                Status = it => it.Txt("file") != "" || it.Txt("threat") != "" ? ("Quarantined", "warn") : ("Suspicious", "crit"),
                Fields = new() { new("time", "Time", "epoch") }, Sorts = new() { ("Newest", ByNum(it => it.Dbl("time"))) },
                Empty = "No threats found. Infected files are moved to the AV_Quarantine dataset automatically.",
            },
        },
    };

    static CSpec SpecApps() => new()
    {
        Area = "apps", Title = "Arch Apps", Sub = "Docker host · containers, images, services and updates", Icon = "box", Group = "infra",
        Overview = new()
        {
            Route = "overview",
            Tiles = d =>
            {
                var c = d?["counts"]; var st = d?["status"]; var disk = st?["disk"];
                var load = st?["load"] is JsonArray la && la.Count > 0 ? la[0]?.ToString() ?? "—" : "—";
                return new()
                {
                    ("Containers", Fmt.N(c.Dbl("containers"), 0), "", "containers"),
                    ("Running", Fmt.N(c.Dbl("running"), 0), "ok", ""),
                    ("Stopped", Fmt.N(c.Dbl("stopped"), 0), c.Num("stopped") > 0 ? "warn" : "", ""),
                    ("Unhealthy", Fmt.N(c.Dbl("unhealthy"), 0), c.Num("unhealthy") > 0 ? "crit" : "", ""),
                    ("Updates waiting", Fmt.N(c.Dbl("updates"), 0), c.Num("updates") > 0 ? "warn" : "", "updates"),
                    ("Failed services", Fmt.N(c.Dbl("failed_units"), 0), c.Num("failed_units") > 0 ? "crit" : "", "services"),
                    ("Load", load, "", ""),
                    ("Disk used", disk != null ? $"{Math.Round(Pct(disk.Dbl("used"), disk.Dbl("total")))}%" : "—", "", ""),
                };
            },
        },
        Views = new()
        {
            new()
            {
                Key = "containers", Label = "Containers", Icon = "box", Route = _ => "containers", Pick = d => d.Rows("containers"), Id = it => it.Txt("id"),
                Title = it => it.Txt("name"), Subtitle = it => it.Txt("image"),
                Status = it => (it.Txt("state") + (it.Txt("health") != "" ? $" · {it.Txt("health")}" : ""), it.Txt("state") == "running" ? (it.Txt("health") == "unhealthy" ? "crit" : "ok") : "warn"),
                Badges = it => BadgesOf(it.Txt("project"), it.IsOn("protected") ? "protected" : ""),
                Fields = new() { new("cpu", "CPU", "pct"), new("mem_pct", "Memory", "pct"), new("ports", "Ports"), new("status", "Status") },
                Actions = new()
                {
                    new() { Label = "Restart", Route = "container", Icon = "refresh", Confirm = "yes", ConfirmName = it => it.Txt("name"), Body = (it, _) => new() { ["name"] = it.Txt("name"), ["action"] = "restart" } },
                    new() { Label = "Start", Route = "container", Icon = "play", When = it => it.Txt("state") != "running", Body = (it, _) => new() { ["name"] = it.Txt("name"), ["action"] = "start" } },
                    new() { Label = "Stop", Route = "container", Icon = "power", Danger = true, Need = "full", Confirm = "type", ConfirmName = it => it.Txt("name"), When = it => it.Txt("state") == "running", Body = (it, _) => new() { ["name"] = it.Txt("name"), ["action"] = "stop" } },
                },
            },
            new() { Key = "services", Label = "Services", Icon = "settings", Route = _ => "services", Pick = d => d.Rows("services"), Id = it => it.Txt("unit"), Title = it => it.Txt("unit"), Subtitle = it => it.Txt("desc"), Status = it => (it.Txt("sub"), it.Txt("active") == "active" ? "ok" : it.Txt("active") == "failed" ? "crit" : "warn"), Filters = new() { ("Failed", it => it.Txt("active") == "failed"), ("Running", it => it.Txt("sub") == "running") } },
            new() { Key = "images", Label = "Images", Icon = "disc", Route = _ => "images", Pick = d => d.Rows("images"), Id = it => it.Txt("ID"), Title = it => $"{it.Txt("Repository")}:{it.Txt("Tag")}", Subtitle = it => $"{it.Txt("Size")} · {it.Txt("CreatedSince")}" },
            new() { Key = "updates", Label = "Updates", Icon = "download", Route = _ => "updates", Pick = d => d.List("lines").Select(l => (JsonNode)new JsonObject { ["l"] = l?.ToString() ?? "" }).ToList(), Id = it => it.Txt("l"), Title = it => it.Txt("l").Split(' ')[0], Subtitle = it => string.Join(" ", it.Txt("l").Split(' ').Skip(1)), Empty = "Everything is up to date." },
        },
    };

    static CSpec SpecVpn() => new()
    {
        Area = "vpn", Title = "VPN Manager", Sub = "Headscale · devices, users, subnet routes and keys", Icon = "shield", Group = "network",
        Overview = new()
        {
            Route = "overview",
            Tiles = d =>
            {
                var c = d?["counts"]; var h = d?["health"];
                return new()
                {
                    ("Devices", Fmt.N(c.Dbl("total"), 0), "", "nodes"),
                    ("Online", Fmt.N(c.Dbl("online"), 0), "ok", "nodes"),
                    ("Seen 24 h", Fmt.N(c.Dbl("seen_24h"), 0), "", ""),
                    ("Stale 30 d+", Fmt.N(c.Dbl("stale_30d"), 0), c.Num("stale_30d") > 0 ? "warn" : "", ""),
                    ("Expired", Fmt.N(c.Dbl("expired"), 0), c.Num("expired") > 0 ? "warn" : "", ""),
                    ("Routers", Fmt.N(c.Dbl("routers"), 0), "", ""),
                    ("Routes waiting approval", Fmt.N(c.Dbl("pending_routes"), 0), c.Num("pending_routes") > 0 ? "warn" : "", ""),
                    ("Server", h.Txt("status", "—"), h.Txt("status") == "pass" ? "ok" : "", ""),
                };
            },
            Lists = d => new()
            {
                ("Device kinds", (d?["kinds"] as JsonObject ?? new()).Select(kv => (kv.Key, kv.Value?.ToString() ?? "", "")).ToList()),
                ("Recently joined", d.Rows("recent").Select(n => (n.Txt("name"), n.Txt("user"), "")).ToList()),
            },
        },
        Views = new()
        {
            new() { Key = "enrol", Label = "Enrol a device", Icon = "plus", Section = "Enrol", Route = _ => "users", Custom = "enrol-vpn", Id = it => it.Txt("id"), Title = it => it.Txt("name") },
            new()
            {
                Key = "nodes", Label = "Devices", Icon = "laptop", Route = _ => "nodes", Pick = d => d.Rows("nodes"), Id = it => it.Txt("id"),
                IconOf = it => it.Txt("kind") switch { "router" => "router", "phone" or "tablet" => "smartphone", _ => "laptop" },
                Title = it => it.Txt("name"), Subtitle = it => $"{it.Txt("user")} · {string.Join(", ", it.List("ips").Select(x => x?.ToString() ?? ""))}",
                Status = it => it.IsOn("expired") ? ("Expired", "warn") : OnBadge(it.IsOn("online")),
                Badges = it => BadgesOf(it.Txt("kind")).Concat(it.List("tags").Select(x => (x?.ToString() ?? "", ""))).Concat(it.List("routes_available").Count > it.List("routes_approved").Count ? new[] { ("route waiting", "warn") } : Array.Empty<(string, string)>()).ToList(),
                Fields = new() { new("seen", "Last seen", "ago"), new("created", "Joined", "ago"), new("routes_approved", "Routes", "list"), new("method", "Joined via") },
                Filters = new() { ("Online", it => it.IsOn("online")), ("Offline", it => !it.IsOn("online")), ("Routers", it => it.Txt("kind") == "router"), ("Stale 30 d", it => (DateTimeOffset.UtcNow.ToUnixTimeSeconds() - it.Dbl("seen")) > 30 * 86400) },
                Sorts = new() { ("Name", ByStr(it => it.Txt("name"))), ("Last seen", ByNum(it => it.Dbl("seen"))), ("Newest", ByNum(it => it.Dbl("created"))) },
                GroupBy = new() { ("User", it => it.Txt("user", "—")), ("Kind", it => it.Txt("kind", "device")), ("Status", it => it.IsOn("online") ? "Online" : "Offline") },
                Actions = new()
                {
                    new() { Label = "Rename", Route = "node/rename", Icon = "pencil", Form = new() { new() { Key = "name", Label = "New name", Required = true, Init = it => it.Txt("name") } }, Body = (it, f) => new() { ["id"] = it["id"]?.DeepClone(), ["name"] = f.Txt("name") } },
                    new() { Label = "Approve routes", Route = "node/routes", Icon = "check", When = it => it.List("routes_available").Count > 0, Body = (it, _) => new() { ["id"] = it["id"]?.DeepClone(), ["routes"] = it.List("routes_available").DeepClone() } },
                    new() { Label = "Set tags", Route = "node/tags", Icon = "pencil", Form = new() { new() { Key = "tags", Label = "Tags (comma separated)", Init = it => string.Join(", ", it.List("tags").Select(x => x?.ToString() ?? "")) } }, Body = (it, f) => new() { ["id"] = it["id"]?.DeepClone(), ["tags"] = new JsonArray(f.Txt("tags").Split(',').Select(s => s.Trim()).Where(s => s != "").Select(s => (JsonNode)s).ToArray()) } },
                    new() { Label = "Expire (sign out)", Route = "node/expire", Icon = "power", Multi = true, Danger = true, Confirm = "yes", ConfirmName = it => it.Txt("name"), Body = (it, _) => new() { ["id"] = it["id"]?.DeepClone() } },
                    new() { Label = "Delete", Route = "node/delete", Icon = "trash", Danger = true, Need = "full", Confirm = "type", ConfirmName = it => it.Txt("name"), Body = (it, _) => new() { ["id"] = it["id"]?.DeepClone() } },
                },
            },
            new() { Key = "users", Label = "Users", Icon = "users", Route = _ => "users", Pick = d => d.Rows("users"), Id = it => it.Txt("id"), Title = it => it.Txt("display") != "" ? it.Txt("display") : it.Txt("name"), Subtitle = it => it.Txt("email") != "" ? it.Txt("email") : it.Txt("provider"), Fields = new() { new("nodes", "Devices"), new("online", "Online"), new("created", "Created", "ago") }, Toolbar = new() { new() { Label = "Add user", Route = "user/add", Icon = "plus", Form = new() { new() { Key = "name", Label = "Name", Required = true }, new() { Key = "display", Label = "Display name" } } } } },
            new()
            {
                Key = "keys", Label = "Pre-auth keys", Icon = "key", Route = _ => "keys", Pick = d => d.Rows("keys"), Id = it => it.Txt("id"),
                Title = it => $"{it.Txt("prefix")}… · {it.Txt("user")}", Subtitle = it => Fmt.Join(it.IsOn("reusable") ? "reusable" : "one use", it.IsOn("ephemeral") ? "ephemeral" : ""),
                Status = it => it.IsOn("expired") ? ("Expired", "warn") : it.IsOn("used") && !it.IsOn("reusable") ? ("Used", "info") : ("Valid", "ok"),
                Fields = new() { new("expiry", "Expires", "epoch"), new("nodes", "Devices joined") },
                Actions = new() { new() { Label = "Expire", Route = "key/expire", Danger = true, Confirm = "yes", ConfirmName = it => it.Txt("prefix"), When = it => !it.IsOn("expired"), Body = (it, _) => new() { ["id"] = it["id"]?.DeepClone(), ["user_id"] = it["user_id"]?.DeepClone() } } },
                Toolbar = new() { new() { Label = "New key", Route = "key/add", Icon = "plus", Form = new() { new() { Key = "user_id", Label = "User", Required = true, Suggest = new() { Route = "users", Pick = d => d.Rows("users"), Value = u => u.Txt("id"), Label = u => u.Txt("display") != "" ? u.Txt("display") : u.Txt("name"), Sub = u => $"{u.Num("nodes")} device(s)" } }, new() { Key = "days", Label = "Valid for days", Type = "number", Init = _ => 7 }, new() { Key = "reusable", Label = "Reusable", Type = "checkbox" }, new() { Key = "ephemeral", Label = "Ephemeral devices", Type = "checkbox" } }, Body = (_, f) => { var b = CopyObj(f); b["tags"] = new JsonArray(); return b; } } },
            },
        },
    };

    static CSpec SpecCloudflare() => new()
    {
        Area = "cloudflare", Title = "Cloudflare", Sub = "DNS, tunnel hostnames and Zero Trust access", Icon = "cloud", Group = "network",
        Overview = new()
        {
            Route = "overview",
            Tiles = d => { var c = d?["counts"]; return new() { ("Zones", Fmt.N(c.Dbl("zones"), 0), "", ""), ("Tunnels", Fmt.N(c.Dbl("tunnels"), 0), "", "tunnels"), ("Tunnels up", Fmt.N(c.Dbl("tunnels_up"), 0), c.Num("tunnels_up") == c.Num("tunnels") ? "ok" : "crit", ""), ("Access apps", Fmt.N(c.Dbl("apps"), 0), "", "apps") }; },
            Lists = d => new() { ("Zones", d.Rows("zones").Select(z => (z.Txt("name"), $"{z.Txt("status")} · {z.Txt("plan")}", z.Txt("status") == "active" ? "ok" : "warn")).ToList()) },
        },
        Views = new()
        {
            new()
            {
                Key = "dns", Label = "DNS records", Icon = "globe", Section = "DNS", Route = _ => "dns", Pick = d => d.Rows("records"), Id = it => it.Txt("id"),
                Title = it => it.Txt("name"), Subtitle = it => $"{it.Txt("type")} → {it.Txt("content")}",
                Status = it => it.IsOn("proxied") ? ("Proxied", "ok") : ("DNS only", "info"),
                Badges = it => BadgesOf(it.Txt("type"), it.Num("ttl") == 1 ? "auto TTL" : $"TTL {it.Num("ttl")}", it.Txt("comment")),
                Fields = new() { new("modified", "Changed", "date"), new("priority", "Priority") },
                Toggles = new() { new() { Label = "Proxied", Route = "dns_save", When = it => it.IsOn("proxiable"), On = it => it.IsOn("proxied"), Body = (it, v) => new() { ["id"] = it.Txt("id"), ["type"] = it.Txt("type"), ["name"] = it.Txt("name"), ["content"] = it.Txt("content"), ["ttl"] = it["ttl"]?.DeepClone(), ["priority"] = it["priority"]?.DeepClone(), ["comment"] = it.Txt("comment"), ["proxied"] = v } } },
                Sorts = new() { ("Name", ByStr(it => it.Txt("name"))), ("Type", ByStr(it => it.Txt("type"))), ("Recently changed", ByNum(it => EpochMs(it.Txt("modified")))) },
                GroupBy = new() { ("Type", it => it.Txt("type")), ("Proxied", it => it.IsOn("proxied") ? "Proxied" : "DNS only") },
                Filters = new() { ("A / AAAA", it => Regex.IsMatch(it.Txt("type"), "^A{1,4}$")), ("CNAME", it => it.Txt("type") == "CNAME"), ("TXT / MX", it => it.Txt("type") is "TXT" or "MX"), ("Not proxied", it => it.IsOn("proxiable") && !it.IsOn("proxied")) },
                Actions = new()
                {
                    new() { Label = "Edit", Route = "dns_save", Icon = "pencil", Form = new() { new() { Key = "content", Label = "Value", Required = true, Init = it => it.Txt("content") }, new() { Key = "proxied", Label = "Proxied through Cloudflare", Type = "checkbox", Init = it => it.IsOn("proxied") }, new() { Key = "comment", Label = "Note", Init = it => it.Txt("comment") } }, Body = (it, f) => { var b = CopyObj(f); b["id"] = it.Txt("id"); b["type"] = it.Txt("type"); b["name"] = it.Txt("name"); b["ttl"] = it["ttl"]?.DeepClone(); return b; } },
                    new() { Label = "Delete", Route = "dns_delete", Icon = "trash", Danger = true, Need = "full", Confirm = "type", ConfirmName = it => it.Txt("name"), Body = (it, _) => new() { ["id"] = it.Txt("id") } },
                },
                Toolbar = new() { new() { Label = "New record", Route = "dns_save", Icon = "plus", Form = new() { new() { Key = "type", Label = "Type", Type = "select", Required = true, Options = (_, _) => new() { ("A", "A"), ("AAAA", "AAAA"), ("CNAME", "CNAME"), ("TXT", "TXT"), ("MX", "MX"), ("SRV", "SRV"), ("CAA", "CAA") } }, new() { Key = "name", Label = "Name", Required = true, Placeholder = "e.g. app.example.com" }, new() { Key = "content", Label = "Value", Required = true }, new() { Key = "proxied", Label = "Proxied", Type = "checkbox" }, new() { Key = "comment", Label = "Note" } }, Body = (_, f) => { var b = CopyObj(f); b["ttl"] = 1; return b; } } },
            },
            new()
            {
                Key = "settings", Label = "Zone settings", Icon = "sliders", Section = "Security & speed", Route = _ => "settings", Pick = d => d.Rows("settings"), Id = it => it.Txt("id"),
                Title = it => it.Txt("label"), Subtitle = it => it.Txt("help"),
                Status = it => it.Txt("kind") == "onoff" ? (it.IsOn("on") ? ("On", "ok") : ("Off", "")) : (it.Txt("value"), "info"),
                Fields = new() { new("modified", "Changed", "date") },
                Toggles = new() { new() { Label = "On", Route = "setting", When = it => it.Txt("kind") == "onoff" && (it["editable"] == null || it.IsOn("editable")), On = it => it.IsOn("on"), Body = (it, v) => new() { ["zone"] = it.Txt("zone"), ["id"] = it.Txt("id"), ["value"] = v ? "on" : "off" } } },
                GroupBy = new() { ("Kind", it => Regex.IsMatch(it.Txt("id"), "ssl|tls|https|encryption", RegexOptions.IgnoreCase) ? "Encryption" : Regex.IsMatch(it.Txt("id"), "security|browser|challenge|hotlink|email", RegexOptions.IgnoreCase) ? "Security" : Regex.IsMatch(it.Txt("id"), "cache|online|brotli|rocket", RegexOptions.IgnoreCase) ? "Caching & speed" : "Network") },
                Actions = new() { new() { Label = "Change", Route = "setting", Icon = "pencil", Quick = true, When = it => it.Txt("kind") == "choice", Form = new() { new() { Key = "value", Label = "Value", Type = "select", Required = true, Options = (_, it) => it.List("choices").Select(c => (c?.ToString() ?? "", (c?.ToString() ?? "").Replace("_", " "))).ToList(), Init = it => it.Txt("value") } }, Body = (it, f) => new() { ["zone"] = it.Txt("zone"), ["id"] = it.Txt("id"), ["value"] = f.Txt("value") } } },
                Toolbar = new() { new() { Label = "Purge cache", Route = "purge", Icon = "zap", Form = new() { new() { Key = "files", Label = "Addresses to purge (one per line)", Type = "textarea", Hint = "Leave empty to purge EVERYTHING." } }, Body = (_, f) => new() { ["files"] = f.Txt("files") } } },
            },
            new()
            {
                Key = "traffic", Label = "Traffic (7 days)", Icon = "activity", Section = "Security & speed", Route = _ => "analytics?days=7",
                Pick = d =>
                {
                    var l = new List<JsonNode>();
                    foreach (var x in d.Rows("days")) { var o = x.DeepClone() as JsonObject ?? new(); o["kind"] = "day"; l.Add(o); }
                    foreach (var c in d.List("countries")) if (c is JsonArray a) l.Add(new JsonObject { ["kind"] = "country", ["date"] = a[0]?.ToString() ?? "", ["requests"] = a[1]?.DeepClone() });
                    foreach (var s in d.List("status")) if (s is JsonArray a) l.Add(new JsonObject { ["kind"] = "status", ["date"] = $"HTTP {a[0]}", ["requests"] = a[1]?.DeepClone() });
                    return l;
                },
                Id = it => it.Txt("kind") + it.Txt("date"),
                Title = it => it.Txt("kind") == "day" ? (Fmt.D(it.Txt("date")) is DateTime dt ? dt.ToString("ddd d MMM") : it.Txt("date")) : it.Txt("date"),
                Subtitle = it => it.Txt("kind") == "day" ? $"{Fmt.N(it.Dbl("requests"), 0)} requests · {Fmt.N(it.Dbl("visitors"), 0)} visitors" : $"{Fmt.N(it.Dbl("requests"), 0)} requests",
                Meter = it => it.Txt("kind") == "day" && it.Dbl("requests") > 0 ? (100 * it.Dbl("cached") / it.Dbl("requests"), $"{Math.Round(100 * it.Dbl("cached") / it.Dbl("requests"))}% served from cache") : null,
                Status = it => it.Num("threats") > 0 ? ($"{it.Num("threats")} threats", "warn") : null,
                Fields = new() { new("bytes", "Data", "bytes"), new("page_views", "Page views") },
                GroupBy = new() { ("Kind", it => it.Txt("kind") switch { "day" => "Per day", "country" => "Top countries", "status" => "Response codes", _ => it.Txt("kind") }) },
            },
            new() { Key = "certs", Label = "Certificates", Icon = "shield-check", Section = "Security & speed", Route = _ => "certificates", Pick = d => d.Rows("certs"), Id = it => it.Txt("id"), Title = it => string.Join(", ", it.List("hosts").Select(x => x?.ToString() ?? "")), Subtitle = it => $"{it.Txt("type")} · {it.Txt("authority")}", Status = it => (it.Txt("status"), it.Txt("status") == "active" ? "ok" : "warn"), Fields = new() { new("expires", "Expires", "date"), new("validity_days", "Validity (days)") } },
            new()
            {
                Key = "tunnels", Label = "Tunnel hostnames", Icon = "globe", Section = "Tunnel & Access", Route = _ => "tunnels",
                Pick = d => d.Rows("tunnels").SelectMany(t => t.Rows("ingress").Where(i => i.Txt("hostname") != "").Select(i => { var o = i.DeepClone() as JsonObject ?? new(); o["tunnel"] = t.Txt("id"); o["tunnel_name"] = t.Txt("name"); o["tunnel_status"] = t.Txt("status"); return (JsonNode)o; })).ToList(),
                Id = it => it.Txt("hostname") + it.Txt("path"), Title = it => it.Txt("hostname"), Subtitle = it => $"→ {it.Txt("service")}{(it.Txt("path") != "" ? $" ({it.Txt("path")})" : "")}",
                Status = it => (it.Txt("tunnel_status"), it.Txt("tunnel_status") == "healthy" ? "ok" : "crit"), Badges = it => BadgesOf(it.Txt("tunnel_name")),
                Actions = new() { new() { Label = "Remove hostname", Route = "hostname_remove", Danger = true, Need = "full", Confirm = "type", ConfirmName = it => it.Txt("hostname"), Body = (it, _) => new() { ["tunnel"] = it.Txt("tunnel"), ["hostname"] = it.Txt("hostname"), ["remove_dns"] = true } } },
            },
            new()
            {
                Key = "apps", Label = "Access apps", Icon = "lock", Section = "Tunnel & Access", Route = _ => "apps", Pick = d => d.Rows("apps"), Id = it => it.Txt("id"),
                Title = it => it.Txt("name"), Subtitle = it => it.Txt("domain"), Badges = it => BadgesOf(it.Txt("type"), it.Txt("session")).Concat(it.List("policies").Select(p => (p?.ToString() ?? "", ""))).ToList(),
                Actions = new() { new() { Label = "Delete", Route = "app_delete", Danger = true, Need = "full", Confirm = "type", ConfirmName = it => it.Txt("name"), Body = (it, _) => new() { ["id"] = it["id"]?.DeepClone() } } },
                Toolbar = new() { new() { Label = "Protect a site", Route = "app_add", Icon = "plus", Form = new() { new() { Key = "name", Label = "Name", Required = true }, new() { Key = "domain", Label = "Domain", Required = true }, new() { Key = "emails", Label = "Allowed e-mails (comma)" }, new() { Key = "email_domains", Label = "Allowed e-mail domains (comma)" }, new() { Key = "session", Label = "Session length", Init = _ => "24h" } } } },
            },
        },
    };

    static CSpec SpecCerts() => new()
    {
        Area = "certs", Title = "Certificates", Sub = "Every certificate and when it expires · the certificate manager issues, renews and re-issues them", Icon = "shield-check", Group = "security",
        Web = _ => "/certwarden/app/",
        Overview = new()
        {
            Route = "overview",
            Tiles = d =>
            {
                var c = d?["counts"]; var m = d?["manager"];
                return new()
                {
                    ("Certificates watched", Fmt.N(c.Dbl("total"), 0), "", "certs"),
                    ("Expiring soon", Fmt.N(c.Dbl("soon"), 0), c.Num("soon") > 0 ? "warn" : "ok", "certs"),
                    ("Renew themselves", Fmt.N(c.Dbl("auto"), 0), "ok", "certs"),
                    ("Need manual renewal", Fmt.N(c.Dbl("manual"), 0), c.Num("manual_soon") > 0 ? "warn" : "", "certs"),
                    ("Certificate manager", m.IsOn("reachable") ? "Online" : "Offline", m.IsOn("reachable") ? "ok" : "crit", "managed"),
                    ("Managed by it", m.IsOn("connected") ? Fmt.N(m.Dbl("managed"), 0) : "not connected", m.IsOn("connected") ? "ok" : "warn", "managed"),
                };
            },
            Lists = d =>
            {
                var nx = d?["next"]; var m = d?["manager"];
                var nextRows = nx != null ? new List<(string, string, string)> { (nx.Txt("name"), $"{nx.Txt("days")} days · {nx.Txt("expires")}", nx.Txt("level") == "ok" ? "ok" : "warn"), ("Address", nx.Txt("endpoint"), ""), ("Kind", nx.Txt("kind"), "") } : new() { ("Nothing to show", "—", "") };
                var mgrRows = new List<(string, string, string)> { ("Address", m.Txt("host", "—"), ""), ("State", m.IsOn("reachable") ? "Online" : "Offline", m.IsOn("reachable") ? "ok" : "crit"), ("Dashboard connected", m.IsOn("connected") ? "Yes" : "No — run  python3 /home/ga-certwarden-connect.py", m.IsOn("connected") ? "ok" : "warn"), ("ACME accounts", m.Num("accounts").ToString(), ""), ("Certificates managed", m.Num("managed").ToString(), "") };
                if (m.Txt("error") != "") mgrRows.Add(("Problem", m.Txt("error"), "warn"));
                return new() { ("Next to expire", nextRows), ("Certificate manager", mgrRows) };
            },
        },
        Views = new()
        {
            new()
            {
                Key = "certs", Label = "All certificates", Icon = "shield-check", Section = "Certificates", Route = _ => "certs", Pick = d => d.Rows("items"), Id = it => it.Txt("id"),
                Title = it => it.Txt("name"), Subtitle = it => $"{it.Txt("endpoint")} · {it.Txt("kind")}",
                Status = it => it.Txt("level") == "expired" ? ("Expired", "crit") : it.Txt("level") == "crit" ? ($"{it.Txt("days")} days left", "crit") : it.Txt("level") == "warn" ? ($"{it.Txt("days")} days left", "warn") : ($"{it.Txt("days")} days left", "ok"),
                Badges = it => BadgesOf(it.IsOn("auto") ? "auto-renews" : "manual", !it.IsOn("reachable") ? "not answering" : ""),
                Fields = new() { new("expires", "Expires"), new("endpoint", "Address"), new("kind", "Kind") },
                Filters = new() { ("Expiring soon", it => it.Txt("level") != "ok"), ("Manual", it => !it.IsOn("auto")), ("Renew themselves", it => it.IsOn("auto")) },
                Sorts = new() { ("Expiry (soonest)", ByNum(it => it["days"] != null ? it.Dbl("days") : 99999, false)), ("Name", ByStr(it => it.Txt("name"))) },
                GroupBy = new() { ("Kind", it => it.Txt("kind")), ("Status", it => it.Txt("level") == "ok" ? "Fine" : "Needs attention") },
                Toolbar = new() { new() { Label = "Refresh", Route = "refresh", Icon = "refresh", Need = "full", Body = (_, _) => new() } },
                Empty = "No certificates are being watched.",
            },
            new()
            {
                Key = "managed", Label = "Managed by the manager", Icon = "key", Section = "Certificate manager", Route = _ => "managed", Pick = d => d.Rows("items"), Id = it => it.Txt("id"),
                Title = it => it.Txt("name") != "" ? it.Txt("name") : it.Txt("subject"), Subtitle = it => Fmt.Join(it.Txt("subject"), string.Join(" · ", it.List("alt").Select(x => x?.ToString() ?? ""))),
                Status = it => it.Txt("valid_to") != "" ? ("Issued", "ok") : ("Waiting for first issue", "warn"), Badges = it => BadgesOf(it.Txt("account")),
                Fields = new() { new("valid_to", "Valid until"), new("account", "ACME account"), new("key", "Private key") },
                Empty = "Nothing yet. Connect the dashboard to the manager (python3 /home/ga-certwarden-connect.py), then create certificates in it.",
            },
        },
    };

    static CSpec SpecFirewall() => new()
    {
        Area = "firewall", Title = "Firewall", Sub = "OPNsense · interfaces, hardware, rules, NAT, DHCP, DNS, VPN, services and logs", Icon = "shield", Group = "security",
        Web = _ => Env.App("stats") + "/d/opnsense/opnsense-firewall",
        Overview = new()
        {
            Route = "overview",
            Tiles = d =>
            {
                var c = d?["counts"]; var iff = d?["ifaces"]; var svc = d?["services"];
                return new()
                {
                    ("Rules on", Fmt.N(c.Dbl("rules_on"), 0), "ok", "rules"),
                    ("Port forwards on", Fmt.N(c.Dbl("nat_on"), 0), c.Num("nat_on") > 0 ? "warn" : "ok", "nat"),
                    ("Ports up", $"{iff.Num("physical_up")}/{iff.Num("physical")}", iff.Num("physical_up") == iff.Num("physical") ? "ok" : "warn", "interfaces"),
                    ("Interfaces up", $"{iff.Num("up")}/{iff.Num("total")}", "", "interfaces"),
                    ("Gateways up", $"{c.Num("gateways_up")}/{c.Num("gateways")}", c.Num("gateways_up") == c.Num("gateways") ? "ok" : "crit", "routes"),
                    ("Connections", Fmt.N(c.Dbl("states"), 0), "", "states"),
                    ("Memory", d?["mem_pct"] != null ? $"{d.Txt("mem_pct")}%" : "—", d.Dbl("mem_pct") > 85 ? "warn" : "ok", "hardware"),
                    ("Hottest sensor", d?["temp_max"] != null ? $"{Math.Round(d.Dbl("temp_max"))} °C" : "—", d.Dbl("temp_max") > 75 ? "crit" : "ok", "hardware"),
                    ("Services", $"{svc.Num("running")}/{svc.Num("total")}", svc.Num("running") == svc.Num("total") ? "ok" : "warn", "services"),
                    ("Certificates < 30 days", Fmt.N(d.Dbl("certs_soon"), 0), d.Num("certs_soon") > 0 ? "warn" : "ok", "certs"),
                };
            },
            Lists = d => new()
            {
                ("Firewall", new() { ("Version", d.Txt("version", "—"), ""), ("Name", d.Txt("name", "—"), ""), ("Processor", d.Txt("cpu", "—"), ""), ("Up for", d.Txt("uptime", "—"), ""), ("Load", d.Txt("loadavg", "—"), ""), ("DHCP service", d.Txt("dhcp", "none the dashboard can change"), ""), ("Plugins installed", d?["firmware"].Txt("plugins", "—") ?? "—", ""), ("Updates waiting", d.Num("updates").ToString(), d.Num("updates") > 0 ? "warn" : "ok"), ("Needs a restart", d.IsOn("needs_reboot") ? "Yes" : "No", d.IsOn("needs_reboot") ? "warn" : "ok") }),
                ("Gateways", d.Rows("gateways").Select(g => (g.Txt("name"), $"{g.Txt("status")}{(g.Txt("delay") != "" ? $" · {g.Txt("delay")}" : "")}", Regex.IsMatch(g.Txt("status"), "online|none", RegexOptions.IgnoreCase) ? "ok" : "crit")).ToList()),
            },
        },
        Views = new()
        {
            new()
            {
                Key = "rules", Label = "Rules", Icon = "shield", Section = "Firewall", Route = _ => "rules", Pick = d => d.Rows("rules"), Id = it => it.Txt("id"),
                Title = it => it.Txt("description") != "" ? it.Txt("description") : $"{it.Txt("source")} → {it.Txt("destination")}",
                Subtitle = it => $"{it.Txt("interface", "any interface")} · {it.Txt("protocol")} · {it.Txt("source")} → {it.Txt("destination")}{(it.Txt("destination_port") != "" ? ":" + it.Txt("destination_port") : "")}",
                Status = it => !it.IsOn("on") ? ("Off", "") : it.Txt("action") is "block" or "reject" ? ("Blocks", "crit") : ("Allows", "ok"),
                Badges = it => BadgesOf(it.Txt("interface"), it.Txt("protocol"), it.IsOn("log") ? "logged" : ""),
                Fields = new() { new("source", "From"), new("destination", "To"), new("destination_port", "Port"), new("direction", "Direction"), new("sequence", "Order") },
                Toggles = new() { new() { Label = "On", Route = "rule_toggle", Need = "full", On = it => it.IsOn("on"), Body = (it, v) => new() { ["id"] = it["id"]?.DeepClone(), ["kind"] = "rule", ["on"] = v }, ConfirmOff = "Switch this rule off? The change applies at once. The firewall undoes it by itself if it or the dashboard stops answering afterwards." } },
                Filters = new() { ("On", it => it.IsOn("on")), ("Off", it => !it.IsOn("on")), ("Blocking", it => it.Txt("action") is "block" or "reject"), ("Allowing", it => it.Txt("action") == "pass") },
                Sorts = new() { ("Order", ByNum(it => it.Dbl("sequence"), false)), ("Name", ByStr(it => it.Txt("description"))), ("Interface", ByStr(it => it.Txt("interface"))) },
                GroupBy = new() { ("Interface", it => it.Txt("interface", "Floating / any")), ("Action", it => it.Txt("action") == "pass" ? "Allow" : "Block"), ("State", it => it.IsOn("on") ? "On" : "Off") },
                Toolbar = new() { new() { Label = "Download the configuration", Route = "backup", Icon = "download", Need = "full", Confirm = "yes", Body = (_, _) => new() } },
                Empty = "No rules were returned.",
            },
            new()
            {
                Key = "nat", Label = "Port forwards", Icon = "network", Section = "Firewall", Route = _ => "nat", Pick = d => d.Rows("rules"), Id = it => it.Txt("id"),
                Title = it => it.Txt("description") != "" ? it.Txt("description") : $"{it.Txt("destination")}:{it.Txt("destination_port")}",
                Subtitle = it => $"{it.Txt("interface")} · {it.Txt("protocol")} · to {it.Txt("destination")}{(it.Txt("destination_port") != "" ? ":" + it.Txt("destination_port") : "")} → {it.Txt("target")}{(it.Txt("target_port") != "" ? ":" + it.Txt("target_port") : "")}",
                Status = it => it.IsOn("on") ? ("Open", "warn") : ("Off", ""), Badges = it => BadgesOf(it.Txt("interface"), it.Txt("protocol")),
                Toggles = new() { new() { Label = "On", Route = "rule_toggle", Need = "full", On = it => it.IsOn("on"), Body = (it, v) => new() { ["id"] = it["id"]?.DeepClone(), ["kind"] = "nat", ["on"] = v }, ConfirmOff = "Close this port forward? Whatever uses it from outside stops working. The firewall undoes the change by itself if it or the dashboard stops answering." } },
                Filters = new() { ("Open", it => it.IsOn("on")), ("Off", it => !it.IsOn("on")) }, GroupBy = new() { ("State", it => it.IsOn("on") ? "Open" : "Off"), ("Target", it => it.Txt("target", "—")) },
                Empty = "No port forwards, or this firewall version does not offer them through the API.",
            },
            new()
            {
                Key = "aliases", Label = "Aliases & block-list", Icon = "list", Section = "Firewall", Route = _ => "aliases", Pick = d => d.Rows("aliases"), Id = it => it.Txt("id"),
                Title = it => it.Txt("name"), Subtitle = it => $"{it.Txt("type")} · {it.Num("count")} {(it.Num("count") == 1 ? "entry" : "entries")}{(it.Txt("description") != "" ? " · " + it.Txt("description") : "")}",
                Status = it => it.IsOn("blocklist") ? ("Block-list", "crit") : it.IsOn("on") ? ("On", "ok") : ("Off", ""),
                Badges = it => it.List("entries").Take(4).Select(x => (x?.ToString() ?? "", "")).ToList(),
                Fields = new() { new(it => string.Join(", ", it.List("entries").Select(x => x?.ToString() ?? "")), "Contents") },
                Actions = new()
                {
                    new() { Label = "Add an address", Route = "alias_add", Icon = "plus", Need = "full", When = it => it.IsOn("editable"), Form = new() { new() { Key = "address", Label = "IP address or network", Required = true, Placeholder = "e.g. 203.0.113.7 or 198.51.100.0/24" } }, Body = (it, f) => new() { ["id"] = it["id"]?.DeepClone(), ["address"] = f.Txt("address") } },
                    new() { Label = "Remove an address", Route = "alias_remove", Icon = "trash", Need = "full", When = it => it.IsOn("editable") && it.Num("count") > 0, Form = new() { new() { Key = "address", Label = "Address to remove", Type = "select", Required = true, Options = (_, it) => it.List("entries").Select(a => (a?.ToString() ?? "", a?.ToString() ?? "")).ToList() } }, Body = (it, f) => new() { ["id"] = it["id"]?.DeepClone(), ["address"] = f.Txt("address") } },
                },
                Toolbar = new()
                {
                    new() { Label = "Block an address", Route = "block_ip", Icon = "shield", Need = "full", Form = new() { new() { Key = "address", Label = "IP address or network to block", Required = true } }, Body = (_, f) => new() { ["address"] = f.Txt("address") } },
                    new() { Label = "Create the blocking rule", Route = "blocklist_rule", Icon = "shield", Need = "full", Confirm = "yes", Body = (_, _) => new() },
                },
                Empty = "No aliases.",
            },
            new()
            {
                Key = "dhcp", Label = "DHCP", Icon = "router", Section = "Network", Route = _ => "dhcp", Pick = d => d.Rows("items"), Id = it => it.Txt("id"),
                Title = it => $"{it.Txt("ip")}{(it.Txt("host") != "" ? " · " + it.Txt("host") : "")}", Subtitle = it => Fmt.Join(it.Txt("mac"), it.Txt("description")),
                Status = it => it.Txt("kind") == "reservation" ? ("Reserved", "ok") : it.IsOn("reserved") ? ("Leased · reserved", "ok") : ("Leased", "info"),
                Sorts = new() { ("Address", ByNum(it => IpNum(it.Txt("ip")), false)), ("Name", ByStr(it => it.Txt("host"))) },
                Filters = new() { ("Reservations", it => it.Txt("kind") == "reservation"), ("Leases", it => it.Txt("kind") == "lease"), ("Not reserved", it => it.Txt("kind") == "lease" && !it.IsOn("reserved")) },
                GroupBy = new() { ("Kind", it => it.Txt("kind") == "reservation" ? "Reservations" : "Current leases") },
                Actions = new()
                {
                    new() { Label = "Reserve this address", Route = "dhcp_reserve", Icon = "pin", Need = "full", When = it => it.Txt("kind") == "lease" && !it.IsOn("reserved"), Form = new() { new() { Key = "host", Label = "Name (optional)", Init = it => it.Txt("host") }, new() { Key = "description", Label = "Note" } }, Body = (it, f) => new() { ["ip"] = it.Txt("ip"), ["mac"] = it.Txt("mac"), ["host"] = f.Txt("host"), ["description"] = f.Txt("description") } },
                    new() { Label = "Remove reservation", Route = "dhcp_free", Icon = "trash", Danger = true, Need = "full", When = it => it.Txt("kind") == "reservation", Confirm = "yes", ConfirmName = it => it.Txt("ip"), Body = (it, _) => new() { ["id"] = it["id"]?.DeepClone() } },
                },
                Toolbar = new() { new() { Label = "New reservation", Route = "dhcp_reserve", Icon = "plus", Need = "full", Form = new() { new() { Key = "ip", Label = "IP address", Required = true, Placeholder = "192.168.1.180" }, new() { Key = "mac", Label = "MAC address", Required = true, Placeholder = "aa:bb:cc:dd:ee:ff" }, new() { Key = "host", Label = "Name (optional)" }, new() { Key = "description", Label = "Note" } } } },
                Empty = "The firewall's DHCP service is not one the dashboard can read (it needs Kea or dnsmasq).",
            },
            new()
            {
                Key = "log", Label = "Firewall log (live)", Icon = "activity", Section = "Logs", Route = _ => "log", Pick = d => d.Rows("entries"), Id = it => it.Txt("id"),
                Title = it => $"{it.Txt("src")}{(it.Txt("srcport") != "" ? ":" + it.Txt("srcport") : "")} → {it.Txt("dst")}{(it.Txt("dstport") != "" ? ":" + it.Txt("dstport") : "")}",
                Subtitle = it => Fmt.Join(it.Txt("time"), it.Txt("interface"), it.Txt("proto"), it.Txt("label")),
                Status = it => it.Txt("action") is "block" or "reject" ? ("Blocked", "crit") : ("Allowed", "ok"),
                Filters = new() { ("Blocked", it => it.Txt("action") is "block" or "reject"), ("Allowed", it => it.Txt("action") == "pass") },
                GroupBy = new() { ("Action", it => it.Txt("action") is "block" or "reject" ? "Blocked" : "Allowed"), ("Interface", it => it.Txt("interface", "—")) },
                Actions = new() { new() { Label = "Block this source", Route = "block_ip", Icon = "shield", Need = "full", Confirm = "yes", ConfirmName = it => it.Txt("src"), When = it => Regex.IsMatch(it.Txt("src"), @"^\d+\.\d+\.\d+\.\d+$"), Body = (it, _) => new() { ["address"] = it.Txt("src") } } },
                Empty = "No recent entries.",
            },
            new()
            {
                Key = "interfaces", Label = "Interfaces", Icon = "network", Section = "Interfaces", Route = _ => "interfaces", Pick = d => d.Rows("interfaces"), Id = it => it.Txt("id"),
                Title = it => $"{it.Txt("device")}{(it.Txt("name") != "" ? " · " + it.Txt("name") : "")}",
                Subtitle = it => Fmt.Join(it.Txt("kind"), it.Txt("media") != "" ? it.Txt("media") : it.Txt("status"), string.Join(" · ", it.List("ipv4").Select(x => x?.ToString() ?? "").Where(x => x != ""))),
                Status = it => it.IsOn("up") ? ("Up", "ok") : it.IsOn("assigned") ? ("Down", "crit") : (it.Txt("status", "Unused"), ""),
                Badges = it => BadgesOf(it.Txt("role") != "" ? $"role {it.Txt("role")}" : "", it.Txt("vlan") != "" ? $"VLAN {it.Txt("vlan")}" : "", it.Txt("mtu") != "" ? $"MTU {it.Txt("mtu")}" : ""),
                Fields = new() { new("mac", "MAC address"), new("mac_hw", "Hardware MAC"), new(it => string.Join(", ", it.List("ipv4").Select(x => x?.ToString() ?? "")), "IPv4"), new(it => string.Join(", ", it.List("ipv6").Select(x => x?.ToString() ?? "")), "IPv6"), new("media", "Link"), new("rx_bytes", "Received", "bytes"), new("tx_bytes", "Sent", "bytes"), new("rx_errors", "Receive errors"), new("tx_errors", "Send errors"), new("drops", "Dropped"), new(it => string.Join(", ", it.List("gateways").Select(x => x?.ToString() ?? "")), "Gateway"), new(it => string.Join(", ", it.List("flags").Select(x => x?.ToString() ?? "")), "Flags"), new(it => string.Join(", ", it.List("capabilities").Select(x => x?.ToString() ?? "")), "Hardware features"), new(it => string.Join(" | ", it.List("supported_media").Select(x => x?.ToString() ?? "")), "Supported speeds") },
                Filters = new() { ("Up", it => it.IsOn("up")), ("Down / no link", it => !it.IsOn("up")), ("Physical", it => it.Txt("kind") == "Physical port"), ("In use", it => it.IsOn("assigned")) },
                GroupBy = new() { ("Kind", it => it.Txt("kind")), ("State", it => it.IsOn("up") ? "Up" : "Down") },
                Sorts = new() { ("Name", ByStr(it => it.Txt("device"))), ("Most traffic", ByNum(it => it.Dbl("rx_bytes") + it.Dbl("tx_bytes"))), ("Most errors", ByNum(it => it.Dbl("rx_errors") + it.Dbl("tx_errors") + it.Dbl("drops"))) },
                Empty = "No interfaces.",
            },
            new() { Key = "virtual", Label = "VLANs, bridges, virtual IPs", Icon = "layers", Section = "Interfaces", Route = _ => "virtual", Pick = d => d.Rows("items"), Id = it => it.Txt("id"), Title = it => it.Txt("name"), Subtitle = it => Fmt.Join(it.Txt("kind"), it.Txt("detail"), it.Txt("extra")), Status = it => (it.Txt("kind"), "info"), Fields = new() { new("description", "Note"), new("detail", "Members / parent") }, GroupBy = new() { ("Kind", it => it.Txt("kind")) }, Empty = "No VLANs, bridges, link aggregations or virtual IPs." },
            new() { Key = "hardware", Label = "Hardware & software", Icon = "cpu", Section = "Interfaces", Route = _ => "hardware", Pick = d => d.Rows("items"), Id = it => it.Txt("id"), Title = it => it.Txt("title"), Subtitle = it => it.Txt("subtitle"), Status = it => it.IsOn("hot") ? (it.Txt("value"), "crit") : it.Txt("value") != "" ? (it.Txt("value"), it["pct"] != null && it.Dbl("pct") > 85 ? "warn" : "ok") : null, Meter = it => it["pct"] != null ? (it.Dbl("pct"), $"{it.Txt("pct")}%") : null, GroupBy = new() { ("Kind", it => it.Txt("group")) }, Empty = "No hardware information." },
            new() { Key = "routes", Label = "Routes & gateways", Icon = "route", Section = "Interfaces", Route = _ => "routes", Pick = d => d.Rows("items"), Id = it => it.Txt("id"), Title = it => $"{it.Txt("destination")}{(it.Txt("gateway") != "" ? " → " + it.Txt("gateway") : "")}", Subtitle = it => Fmt.Join(it.Txt("kind"), it.Txt("iface"), it.Txt("proto"), it.Txt("status")), Status = it => it.Txt("kind") == "Gateway" ? (Regex.IsMatch(it.Txt("status"), "online|none", RegexOptions.IgnoreCase) ? ("Online", "ok") : (it.Txt("status", "?"), "crit")) : (it.Txt("kind"), "info"), Fields = new() { new("flags", "Flags"), new("mtu", "MTU"), new("delay", "Delay"), new("loss", "Loss"), new("description", "Note") }, GroupBy = new() { ("Kind", it => it.Txt("kind")), ("Interface", it => it.Txt("iface", "—")) }, Empty = "No routes." },
            new() { Key = "arp", Label = "Devices seen (ARP)", Icon = "search", Section = "Interfaces", Route = _ => "arp", Pick = d => d.Rows("items"), Id = it => it.Txt("id"), Title = it => $"{it.Txt("ip")}{(it.Txt("host") != "" ? " · " + it.Txt("host") : "")}", Subtitle = it => Fmt.Join(it.Txt("mac"), it.Txt("vendor"), it.Txt("iface")), Status = it => (it.Txt("type", "ARP"), it.IsOn("permanent") ? "ok" : "info"), Sorts = new() { ("Address", ByNum(it => IpNum(it.Txt("ip")), false)), ("Vendor", ByStr(it => it.Txt("vendor"))) }, GroupBy = new() { ("Interface", it => it.Txt("iface", "—")), ("Vendor", it => it.Txt("vendor", "Unknown")) }, Actions = new() { new() { Label = "Block this address", Route = "block_ip", Icon = "shield", Need = "full", Confirm = "yes", ConfirmName = it => it.Txt("ip"), When = it => Regex.IsMatch(it.Txt("ip"), @"^\d+\.\d+\.\d+\.\d+$"), Body = (it, _) => new() { ["address"] = it.Txt("ip") } } }, Empty = "No devices in the ARP table." },
            new() { Key = "natout", Label = "Outbound & 1:1 NAT", Icon = "swap", Section = "Firewall", Route = _ => "natout", Pick = d => d.Rows("items"), Id = it => it.Txt("id"), Title = it => it.Txt("description") != "" ? it.Txt("description") : $"{it.Txt("source")} → {it.Txt("destination")}", Subtitle = it => Fmt.Join(it.Txt("kind"), it.Txt("interface"), $"{it.Txt("source")} → {it.Txt("destination")}", it.Txt("target") != "" ? $"via {it.Txt("target")}" : ""), Status = it => it.IsOn("on") ? ("On", "ok") : ("Off", ""), Badges = it => BadgesOf(it.IsOn("automatic") ? "automatic" : ""), GroupBy = new() { ("Kind", it => it.Txt("kind")) }, Empty = "No outbound / 1:1 NAT rules." },
            new() { Key = "groups", Label = "Interface groups", Icon = "layers", Section = "Firewall", Route = _ => "groups", Pick = d => d.Rows("items"), Id = it => it.Txt("id"), Title = it => it.Txt("name"), Subtitle = it => Fmt.Join(it.Txt("members", "no members"), it.Txt("description")), Empty = "No interface groups." },
            new() { Key = "states", Label = "Connections (live)", Icon = "link", Section = "Firewall", Route = _ => "states", Pick = d => d.Rows("items"), Id = it => it.Txt("id"), Title = it => $"{it.Txt("src")}{(it.Txt("sport") != "" ? ":" + it.Txt("sport") : "")} → {it.Txt("dst")}{(it.Txt("dport") != "" ? ":" + it.Txt("dport") : "")}", Subtitle = it => Fmt.Join(it.Txt("proto"), it.Txt("iface"), it.Txt("direction"), it.Txt("state"), it.Txt("rule")), Status = it => (it.Txt("proto").ToUpperInvariant(), "info"), Badges = it => BadgesOf(it.Txt("nat") != "" ? $"NAT {it.Txt("nat")}" : ""), Filters = new() { ("TCP", it => it.Txt("proto") == "tcp"), ("UDP", it => it.Txt("proto") == "udp"), ("Incoming", it => it.Txt("direction") == "in") }, GroupBy = new() { ("Protocol", it => it.Txt("proto").ToUpperInvariant()), ("Interface", it => it.Txt("iface", "—")), ("Rule", it => it.Txt("rule", "—")) }, Actions = new() { new() { Label = "Block the source", Route = "block_ip", Icon = "shield", Need = "full", Confirm = "yes", ConfirmName = it => it.Txt("src"), When = it => Regex.IsMatch(it.Txt("src"), @"^\d+\.\d+\.\d+\.\d+$") && !Regex.IsMatch(it.Txt("src"), @"^(10|127)\."), Body = (it, _) => new() { ["address"] = it.Txt("src") } } }, Empty = "No open connections." },
            new() { Key = "dns", Label = "DNS (Unbound)", Icon = "globe", Section = "Network", Route = _ => "dns", Pick = d => d.Rows("items"), Id = it => it.Txt("id"), Title = it => it.Txt("name"), Subtitle = it => Fmt.Join(it.Txt("kind"), it.Txt("type"), it.Txt("target") != "" ? "→ " + it.Txt("target") : "", it.Txt("description")), Status = it => it.IsOn("on") ? ("On", "ok") : ("Off", ""), GroupBy = new() { ("Kind", it => it.Txt("kind")) }, Empty = "No DNS overrides or forwards." },
            new() { Key = "ntp", Label = "Time (NTP)", Icon = "clock", Section = "Network", Route = _ => "ntp", Pick = d => d.Rows("items"), Id = it => it.Txt("id"), Title = it => it.Txt("server"), Subtitle = it => $"stratum {it.Txt("stratum")} · reach {it.Txt("reach")} · delay {it.Txt("delay")} ms · offset {it.Txt("offset")} ms", Status = it => it.Dbl("reach") > 0 ? ("In sync", "ok") : ("No answer", "warn"), Empty = "No time servers." },
            new() { Key = "traffic", Label = "Top talkers", Icon = "gauge", Section = "Network", Route = _ => "traffic", Pick = d => d.Rows("items"), Id = it => it.Txt("id"), Title = it => it.Txt("address"), Subtitle = it => $"{it.Txt("iface")} · {(it.Dbl("rate") / 1000):0} kb/s now{(it.List("peers").Count > 0 ? " · talking to " + string.Join(", ", it.List("peers").Select(x => x?.ToString() ?? "")) : "")}", Status = it => it.List("tags").Any(x => x?.ToString() == "private") ? ("Inside", "info") : ("Outside", "warn"), Fields = new() { new("total_in", "Received (session)", "bytes"), new("total_out", "Sent (session)", "bytes") }, Sorts = new() { ("Busiest", ByNum(it => it.Dbl("rate"))) }, GroupBy = new() { ("Interface", it => it.Txt("iface")) }, Empty = "No traffic data (NetFlow may be off)." },
            new() { Key = "vpn", Label = "VPN", Icon = "vpn", Section = "VPN", Route = _ => "vpn", Pick = d => d.Rows("items"), Id = it => it.Txt("id"), Title = it => it.Txt("name") != "" ? it.Txt("name") : it.Txt("kind"), Subtitle = it => Fmt.Join(it.Txt("kind"), it.Txt("detail")), Status = it => !it.IsOn("on") ? ("Off", "") : it.Txt("state") == "up" ? ("Connected", "ok") : it.Txt("state") != "" ? (it.Txt("state"), "warn") : ("On", "ok"), GroupBy = new() { ("Kind", it => it.Txt("kind")) }, Empty = "No VPN configured." },
            new() { Key = "services", Label = "Services", Icon = "server", Section = "System", Route = _ => "services", Pick = d => d.Rows("items"), Id = it => it.Txt("id"), Title = it => it.Txt("description") != "" ? it.Txt("description") : it.Txt("name"), Subtitle = it => it.Txt("name"), Status = it => it.IsOn("running") ? ("Running", "ok") : ("Stopped", "crit"), Filters = new() { ("Running", it => it.IsOn("running")), ("Stopped", it => !it.IsOn("running")) }, Actions = new() { new() { Label = "Restart", Route = "service_action", Icon = "refresh", Need = "full", Confirm = "yes", ConfirmName = it => it.Txt("name"), When = it => it.IsOn("control") && it.IsOn("running"), Body = (it, _) => new() { ["name"] = it.Txt("name"), ["do"] = "restart" } }, new() { Label = "Start", Route = "service_action", Icon = "play", Need = "full", When = it => it.IsOn("control") && !it.IsOn("running"), Body = (it, _) => new() { ["name"] = it.Txt("name"), ["do"] = "start" } } }, Empty = "No services." },
            new() { Key = "firmware", Label = "Updates & plugins", Icon = "package", Section = "System", Route = _ => "firmware", Pick = d => d.Rows("items"), Id = it => it.Txt("id"), Title = it => it.Txt("name"), Subtitle = it => $"{it.Txt("version")} · {it.Txt("description")}", Status = _ => ("Installed", "ok"), Fields = new() { new("size", "Size") }, Toolbar = new() { new() { Label = "Check for updates", Route = "firmware_check", Icon = "refresh", Need = "full", Body = (_, _) => new() } }, Empty = "No plugins installed." },
            new() { Key = "certs", Label = "Certificates", Icon = "key", Section = "System", Route = _ => "certs", Pick = d => d.Rows("items"), Id = it => it.Txt("id"), Title = it => it.Txt("name"), Subtitle = it => Fmt.Join(it.Txt("kind"), it.Txt("cn"), it.Txt("purpose")), Status = it => it["days"] == null ? ("?", "") : it.Dbl("days") < 0 ? ("Expired", "crit") : it.Dbl("days") < 30 ? ($"{it.Txt("days")} days left", "warn") : ($"{it.Txt("days")} days left", "ok"), Fields = new() { new("from", "Valid from"), new("to", "Valid until"), new("issuer", "Subject") }, Badges = it => BadgesOf(it.IsOn("in_use") ? "in use" : ""), Sorts = new() { ("Expiry (soonest)", ByNum(it => it["days"] != null ? it.Dbl("days") : 99999, false)) }, GroupBy = new() { ("Kind", it => it.Txt("kind")) }, Empty = "No certificates." },
            new() { Key = "users", Label = "Users & groups", Icon = "users", Section = "System", Route = _ => "users", Pick = d => d.Rows("items"), Id = it => it.Txt("id"), Title = it => it.Txt("name"), Subtitle = it => Fmt.Join(it.Txt("kind"), it.Txt("detail"), it.Txt("extra")), Status = it => it.IsOn("on") ? ("Enabled", "ok") : ("Disabled", "warn"), GroupBy = new() { ("Kind", it => it.Txt("kind")) }, Empty = "No users." },
            new() { Key = "backups", Label = "Configuration history", Icon = "archive", Section = "System", Route = _ => "backups", Pick = d => d.Rows("items"), Id = it => it.Txt("id"), Title = it => it.Txt("description") != "" ? it.Txt("description") : it.Txt("kind"), Subtitle = it => Fmt.Join(it.Txt("time"), it.Txt("user")), Status = it => (it.Txt("kind"), it.Txt("kind") == "Firewall history" ? "info" : "ok"), Fields = new() { new("size", "Size", "bytes") }, GroupBy = new() { ("Kind", it => it.Txt("kind")) }, Toolbar = new() { new() { Label = "Download the configuration", Route = "backup", Icon = "download", Need = "full", Confirm = "yes", Body = (_, _) => new() } }, Empty = "No history." },
            new() { Key = "tunables", Label = "System tunables", Icon = "sliders", Section = "System", Route = _ => "tunables", Pick = d => d.Rows("items"), Id = it => it.Txt("id"), Title = it => it.Txt("name"), Subtitle = it => $"{it.Txt("value")}{(it.IsOn("changed") ? $" (default {it.Txt("default")})" : "")}{(it.Txt("description") != "" ? " · " + it.Txt("description") : "")}", Status = it => it.IsOn("changed") ? ("Changed", "warn") : ("Default", ""), Filters = new() { ("Changed from default", it => it.IsOn("changed")) }, Empty = "No tunables." },
            new() { Key = "log_system", Label = "System log", Icon = "file-text", Section = "Logs", Route = _ => "logs?name=system", Pick = d => d.Rows("items"), Id = it => it.Txt("id"), Title = it => it.Txt("line"), Subtitle = it => Fmt.Join(it.Txt("time"), it.Txt("process"), it.Txt("severity")), Status = it => Regex.IsMatch(it.Txt("severity"), "err|crit|alert|emerg", RegexOptions.IgnoreCase) ? ("Error", "crit") : Regex.IsMatch(it.Txt("severity"), "warn", RegexOptions.IgnoreCase) ? ("Warning", "warn") : null, Empty = "No entries." },
            new() { Key = "log_dns", Label = "DNS log", Icon = "file-text", Section = "Logs", Route = _ => "logs?name=resolver", Pick = d => d.Rows("items"), Id = it => it.Txt("id"), Title = it => it.Txt("line"), Subtitle = it => Fmt.Join(it.Txt("time"), it.Txt("process")), Empty = "No entries." },
            new() { Key = "log_dhcp", Label = "DHCP log", Icon = "file-text", Section = "Logs", Route = _ => "logs?name=dnsmasq", Pick = d => d.Rows("items"), Id = it => it.Txt("id"), Title = it => it.Txt("line"), Subtitle = it => Fmt.Join(it.Txt("time"), it.Txt("process")), Empty = "No entries." },
            new() { Key = "log_gw", Label = "Gateway log", Icon = "file-text", Section = "Logs", Route = _ => "logs?name=gateways", Pick = d => d.Rows("items"), Id = it => it.Txt("id"), Title = it => it.Txt("line"), Subtitle = it => Fmt.Join(it.Txt("time"), it.Txt("process")), Empty = "No entries." },
            new() { Key = "log_cfg", Label = "Configuration changes", Icon = "file-text", Section = "Logs", Route = _ => "logs?name=audit", Pick = d => d.Rows("items"), Id = it => it.Txt("id"), Title = it => it.Txt("line"), Subtitle = it => Fmt.Join(it.Txt("time"), it.Txt("process")), Empty = "No entries." },
        },
    };

    static CSpec SpecNetscan() => new()
    {
        Area = "netscan", Title = "IP Scanner", Sub = "Everything on the office network, new devices first", Icon = "search", Group = "network",
        Overview = new()
        {
            Route = "overview",
            Tiles = d => { var c = d?["counts"]; return new() { ("Up now", Fmt.N(c.Dbl("up"), 0), "ok", "hosts"), ("Known", Fmt.N(c.Dbl("known"), 0), "", ""), ("New in 24 h", Fmt.N(c.Dbl("new24"), 0), c.Num("new24") > 0 ? "warn" : "", "hosts"), ("Without a name", Fmt.N(c.Dbl("unlabelled"), 0), c.Num("unlabelled") > 0 ? "warn" : "", "hosts"), ("Scanner", d?["job"].Txt("state", "—") ?? "—", "", "") }; },
            Lists = d => new() { ("Recent scans", d.Rows("scans").Select(s => ($"{s.Txt("cidr")} · {s.Txt("up")} up{(s.List("new").Count > 0 ? $" · {s.List("new").Count} new" : "")}", FmtVal(s.Dbl("t"), "epoch"), "")).ToList()) },
        },
        Views = new()
        {
            new()
            {
                Key = "hosts", Label = "Devices", Icon = "router", Route = _ => "overview", Pick = d => d.Rows("hosts"), Id = it => it.Txt("ip"),
                Title = it => it.Txt("label") != "" ? it.Txt("label") : it.Txt("dns") != "" ? it.Txt("dns") : it.Txt("ip"),
                Subtitle = it => Fmt.Join(it.Txt("ip"), it.Txt("mac"), it.Txt("vendor")),
                Status = it => it.IsOn("quarantined") ? ("Quarantined", "crit") : OnBadge(it.IsOn("up")),
                Fields = new() { new("last", "Last seen", "ago"), new("first", "First seen", "ago"), new("rtt", "Ping", "ms"), new("dns", "DNS name") },
                Filters = new() { ("Up", it => it.IsOn("up")), ("New", it => it.IsOn("new")), ("No name", it => it.Txt("label") == "") },
                IconOf = it => NetCat(it) switch { "Printers" => "printer", "Cameras & NVR" => "camera", "Phones & PBX" => "phone", "Network gear" => "router", "Servers & NAS" => "server", "PCs & laptops" => "laptop", "Phones & tablets" => "smartphone", _ => "router" },
                Badges = it => BadgesOf(NetCat(it), it.IsOn("new") ? ("New", "warn") : "", it.Txt("label") == "" ? ("No name", "info") : "").Concat(it.List("ports").Take(4).Select(p => ($":{(p is JsonObject po ? po.Txt("port") : p?.ToString() ?? "")}", ""))).ToList(),
                Sorts = new() { ("IP address", ByNum(it => IpNum(it.Txt("ip")), false)), ("Name", ByStr(it => it.Txt("label") != "" ? it.Txt("label") : it.Txt("dns") != "" ? it.Txt("dns") : it.Txt("ip"))), ("Newest first", ByNum(it => it.Dbl("first"))), ("Last seen", ByNum(it => it.Dbl("last"))), ("Fastest ping", ByNum(it => it["rtt"] != null ? it.Dbl("rtt") : 9999, false)), ("Vendor", ByStr(it => it.Txt("vendor"))) },
                GroupBy = new() { ("Category", NetCat), ("Vendor", it => it.Txt("vendor", "Unknown vendor")), ("Subnet", it => string.Join(".", it.Txt("ip").Split('.').Take(3)) + ".0/24"), ("Status", it => it.IsOn("quarantined") ? "Quarantined" : it.IsOn("up") ? "Up" : "Down") },
                Actions = new()
                {
                    new() { Label = "Name it", Route = "label", Icon = "pencil", Form = new() { new() { Key = "label", Label = "Name", Required = true, Init = it => it.Txt("label") } }, Body = (it, f) => new() { ["ip"] = it.Txt("ip"), ["label"] = f.Txt("label") } },
                    new() { Label = "Scan ports", Route = "ports", Icon = "search", Body = (it, _) => new() { ["ip"] = it.Txt("ip") } },
                    new() { Label = "Forget", Route = "forget", Danger = true, Confirm = "yes", ConfirmName = it => it.Txt("ip"), Body = (it, _) => new() { ["ip"] = it.Txt("ip") } },
                },
                Toolbar = new() { new() { Label = "Scan now", Route = "scan", Icon = "refresh", Form = new() { new() { Key = "cidr", Label = "Network", Init = _ => "192.168.1.0/22" } } } },
            },
        },
    };

    static CSpec SpecPbx() => new()
    {
        Area = "pbx", Title = "Phone System", Sub = "Grandstream UCM · extensions, live calls, history", Icon = "phone", Group = "platform",
        Overview = new()
        {
            Route = "overview",
            Tiles = d => { var c = d?["counts"]; return new() { ("Extensions", Fmt.N(c.Dbl("extensions"), 0), "", "extensions"), ("Online", Fmt.N(c.Dbl("online"), 0), "ok", "extensions"), ("Calls now", Fmt.N(c.Dbl("calls"), 0), c.Num("calls") > 0 ? "info" : "", "calls"), ("Ringing", Fmt.N(c.Dbl("ringing"), 0), "", ""), ("Calls today", Fmt.N(c.Dbl("today"), 0), "", ""), ("Answered", Fmt.N(c.Dbl("answered"), 0), "ok", ""), ("Missed", Fmt.N(c.Dbl("missed"), 0), c.Num("missed") > 0 ? "warn" : "", ""), ("New voicemail", Fmt.N(c.Dbl("voicemail"), 0), "", "") }; },
            Lists = d => new() { ("System", new() { ("Model", d.Txt("model"), ""), ("Firmware", d.Txt("firmware"), ""), ("Uptime", d.Txt("uptime"), ""), ("Serial", d.Txt("serial"), "") }) },
        },
        Views = new()
        {
            new()
            {
                Key = "extensions", Label = "Extensions", Icon = "phone", Section = "Extensions", Route = _ => "extensions", Pick = d => d.Rows("extensions"), Id = it => it.Txt("ext"),
                Title = it => $"{it.Txt("ext")} · {(it.Txt("fullname") != "" ? it.Txt("fullname") : it.Txt("name"))}", Subtitle = it => Fmt.Join(it.Txt("type"), it.Txt("addr")),
                Status = it => it.IsOn("oos") ? ("Out of service", "warn") : OnBadge(it.IsOn("online")),
                Badges = it => BadgesOf(it.Txt("presence"), it.Num("vm_new") > 0 ? ($"{it.Num("vm_new")} voicemail", "info") : ""),
                Filters = new() { ("Online", it => it.IsOn("online")), ("Offline", it => !it.IsOn("online")) },
                Sorts = new() { ("Extension", ByStr(it => it.Txt("ext"))), ("Name", ByStr(it => it.Txt("fullname") != "" ? it.Txt("fullname") : it.Txt("name"))), ("Online first", ByNum(it => it.IsOn("online") ? 1 : 0)), ("Most voicemail", ByNum(it => it.Dbl("vm_new"))) },
                GroupBy = new() { ("Department", it => it?["ad"].Txt("dept", "Not linked to AD") ?? "Not linked to AD"), ("Type", it => it.Txt("type", "SIP")), ("Status", it => it.IsOn("online") ? "Online" : "Offline") },
                Fields = new() { new("ad.name", "Person (AD)"), new("ad.dept", "Department"), new("presence", "Presence"), new("vm_new", "New voicemail"), new("vm_old", "Old voicemail") },
                Toggles = new() { new() { Label = "In service", Route = "ext_update", On = it => !it.IsOn("oos"), Body = (it, v) => new() { ["ext"] = it.Txt("ext"), ["out_of_service"] = !v }, ConfirmOff = "Take extension {name} out of service? It can't make or take calls." } },
                Detail = "extension", DetailParam = it => new() { ["ext"] = it.Txt("ext") },
                Actions = new()
                {
                    new() { Label = "Call from here", Route = "call_dial", Icon = "phone-call", Quick = true, Form = new() { new() { Key = "callee", Label = "Number to call", Required = true } }, Body = (it, f) => new() { ["caller"] = it.Txt("ext"), ["callee"] = f.Txt("callee") } },
                    new() { Label = "Do not disturb on", Route = "ext_update", Icon = "phone-off", Body = (it, _) => new() { ["ext"] = it.Txt("ext"), ["dnd"] = true } },
                    new() { Label = "Do not disturb off", Route = "ext_update", Icon = "phone", Body = (it, _) => new() { ["ext"] = it.Txt("ext"), ["dnd"] = false } },
                    new() { Label = "Voicemail on", Route = "ext_update", Icon = "message", Body = (it, _) => new() { ["ext"] = it.Txt("ext"), ["hasvoicemail"] = true } },
                    new() { Label = "Voicemail off", Route = "ext_update", Icon = "x", Body = (it, _) => new() { ["ext"] = it.Txt("ext"), ["hasvoicemail"] = false } },
                    new() { Label = "Call waiting on", Route = "ext_update", Icon = "clock", Body = (it, _) => new() { ["ext"] = it.Txt("ext"), ["call_waiting"] = true } },
                    new() { Label = "Call waiting off", Route = "ext_update", Icon = "x", Body = (it, _) => new() { ["ext"] = it.Txt("ext"), ["call_waiting"] = false } },
                    new() { Label = "Rename", Route = "ext_update", Icon = "pencil", Form = new() { new() { Key = "fullname", Label = "Name", Init = it => it.Txt("fullname") } }, Body = (it, f) => { var b = CopyObj(f); b["ext"] = it.Txt("ext"); return b; } },
                    new() { Label = "New SIP password", Route = "ext_secret_reset", Icon = "key", Confirm = "yes", ConfirmName = it => it.Txt("ext"), Body = (it, _) => new() { ["ext"] = it.Txt("ext") } },
                    new() { Label = "Delete", Route = "ext_delete", Icon = "trash", Danger = true, Need = "full", Confirm = "type", ConfirmName = it => it.Txt("ext"), Body = (it, _) => new() { ["ext"] = it.Txt("ext") } },
                },
                Toolbar = new()
                {
                    new() { Label = "Add extension", Route = "ext_add", Icon = "plus", Form = new() { new() { Key = "ext", Label = "Extension number", Required = true }, new() { Key = "fullname", Label = "Name", Required = true } } },
                    new() { Label = "Call", Route = "call_dial", Icon = "phone", Form = new() { new() { Key = "caller", Label = "From extension", Required = true }, new() { Key = "callee", Label = "To number", Required = true } } },
                },
            },
            new() { Key = "calls", Label = "Live calls", Icon = "phone", Section = "Calls", Route = _ => "calls", Pick = d => d.Rows("bridged").Concat(d.Rows("ringing")).ToList(), Id = it => it.Txt("channel") != "" ? it.Txt("channel") : it.ToJsonString(), Title = it => $"{(it.Txt("caller") != "" ? it.Txt("caller") : it.Txt("from"))} → {(it.Txt("callee") != "" ? it.Txt("callee") : it.Txt("to"))}", Subtitle = it => it.Txt("state"), Empty = "No calls right now.", Actions = new() { new() { Label = "Hang up", Route = "call_hangup", Danger = true, Confirm = "yes", ConfirmName = it => it.Txt("channel"), Body = (it, _) => new() { ["channel"] = it.Txt("channel") } } } },
            new() { Key = "trunks", Label = "Trunks", Icon = "network", Section = "Routing", Route = _ => "routing", Pick = d => d.Rows("trunks"), Id = it => it.Txt("trunk_index") != "" ? it.Txt("trunk_index") : it.Txt("trunk_name"), Title = it => it.Txt("trunk_name") != "" ? it.Txt("trunk_name") : it.Txt("name", "Trunk"), Subtitle = it => Fmt.Join(it.Txt("host"), it.Txt("username")), Status = it => it.Txt("out_of_service") == "yes" ? ("Out of service", "warn") : ("In service", "ok"), Empty = "No VoIP trunks." },
            new() { Key = "inbound", Label = "Inbound routes", Icon = "arrow-right", Section = "Routing", Route = _ => "routing", Pick = d => d.Rows("inbound"), Id = it => it.Txt("inbound_rt_index") != "" ? it.Txt("inbound_rt_index") : it.ToJsonString(), Title = it => it.Txt("did_pattern_match") != "" ? it.Txt("did_pattern_match") : it.Txt("inbound_rt_name", "Route"), Subtitle = it => string.Join(" → ", new[] { it.Txt("trunk_name"), it.Txt("destination_type"), it.Txt("destination_value") != "" ? it.Txt("destination_value") : it.Txt("account") }.Where(x => x != "")), Empty = "No inbound routes." },
            new() { Key = "outbound", Label = "Outbound routes", Icon = "arrow-up", Section = "Routing", Route = _ => "routing", Pick = d => d.Rows("outbound"), Id = it => it.Txt("outbound_rt_index") != "" ? it.Txt("outbound_rt_index") : it.ToJsonString(), Title = it => it.Txt("outbound_rt_name", "Route"), Subtitle = it => Fmt.Join(it.Txt("pattern"), it.Txt("permission")), Empty = "No outbound routes." },
            new()
            {
                Key = "ivr", Label = "IVR & queues", Icon = "layers", Section = "Routing", Route = _ => "routing",
                Pick = d =>
                {
                    var l = new List<JsonNode>();
                    foreach (var x in d.Rows("ivr")) { var o = x.DeepClone() as JsonObject ?? new(); o["k"] = "IVR"; l.Add(o); }
                    foreach (var x in d.Rows("queues")) { var o = x.DeepClone() as JsonObject ?? new(); o["k"] = "Queue"; l.Add(o); }
                    return l;
                },
                Id = it => it.Txt("k") + (it.Txt("ivr_name") != "" ? it.Txt("ivr_name") : it.Txt("queue_name") != "" ? it.Txt("queue_name") : it.Txt("extension")),
                Title = it => it.Txt("ivr_name") != "" ? it.Txt("ivr_name") : it.Txt("queue_name") != "" ? it.Txt("queue_name") : it.Txt("extension"),
                Subtitle = it => Fmt.Join(it.Txt("k"), it.Txt("extension"), it.Txt("strategy")), GroupBy = new() { ("Kind", it => it.Txt("k")) }, Empty = "No IVRs or queues.",
            },
            new()
            {
                Key = "history", Label = "Call history · 24 h", Icon = "clock", Section = "Calls", Route = _ => "history?hours=24", Pick = d => d.Rows("rows"), Id = it => it.ToJsonString(),
                Title = it => $"{(it.Txt("name") != "" ? it.Txt("name") + " · " : "")}{(it.Txt("src") != "" ? it.Txt("src") : it.Txt("from"))} → {(it.Txt("dst") != "" ? it.Txt("dst") : it.Txt("to"))}",
                Subtitle = it => $"{(it.Txt("start") != "" ? it.Txt("start") : it.Txt("time"))} · {it.Txt("disposition")}",
                Status = it => it.Num("billsec") > 0 ? ($"{it.Num("billsec") / 60}:{(it.Num("billsec") % 60):00}", "ok") : ("Missed", "warn"),
                Filters = new() { ("Answered", it => it.Num("billsec") > 0), ("Missed", it => it.Num("billsec") == 0) },
                Sorts = new() { ("Longest", ByNum(it => it.Dbl("billsec"))) },
                GroupBy = new() { ("Caller", it => it.Txt("src", "—")), ("Called", it => it.Txt("dst", "—")), ("Result", it => it.Txt("disposition", "—")) }, Empty = "No calls in the period.",
            },
            new()
            {
                Key = "week", Label = "Call history · 7 days", Icon = "calendar", Section = "Calls", Route = _ => "history?hours=168", Pick = d => d.Rows("rows"), Id = it => it.ToJsonString(),
                Title = it => $"{(it.Txt("name") != "" ? it.Txt("name") + " · " : "")}{it.Txt("src")} → {it.Txt("dst")}",
                Subtitle = it => $"{it.Txt("start")} · {it.Txt("disposition")}",
                Status = it => it.Num("billsec") > 0 ? ($"{it.Num("billsec") / 60}:{(it.Num("billsec") % 60):00}", "ok") : ("Missed", "warn"),
                Filters = new() { ("Answered", it => it.Num("billsec") > 0), ("Missed", it => it.Num("billsec") == 0) },
                GroupBy = new() { ("Day", it => ShortDate(it.Txt("start"))), ("Caller", it => it.Txt("src", "—")), ("Result", it => it.Txt("disposition", "—")) },
            },
        },
    };

    static CSpec SpecDownloads() => new()
    {
        Area = "downloads", Title = "Downloads", Sub = "Files IT publishes to staff, per audience", Icon = "folder", Group = "platform",
        Views = new()
        {
            new()
            {
                Key = "files", Label = "Files", Icon = "folder", Route = _ => "list", Pick = d => d.Rows("files"), Id = it => it.Txt("id"),
                Title = it => it.Txt("title") != "" ? it.Txt("title") : it.Txt("filename"), Subtitle = it => $"{it.Txt("filename")} · {it.Txt("category")}",
                Badges = it => it.List("audience").Select(x => (x?.ToString() ?? "", "")).ToList(),
                Fields = new() { new("size", "Size", "bytes"), new("downloads", "Downloads"), new("uploaded", "Uploaded", "ago"), new("uploaded_by", "By") },
                Actions = new()
                {
                    new() { Label = "Edit", Route = "update", Icon = "pencil", Form = new() { new() { Key = "title", Label = "Title", Init = it => it.Txt("title") }, new() { Key = "description", Label = "Description", Type = "textarea", Init = it => it.Txt("description") } }, Body = (it, f) => { var b = CopyObj(f); b["id"] = it["id"]?.DeepClone(); b["audience"] = it.List("audience").DeepClone(); b["category"] = it.Txt("category"); return b; } },
                    new() { Label = "Delete", Route = "delete", Icon = "trash", Danger = true, Need = "full", Confirm = "type", ConfirmName = it => it.Txt("filename"), Body = (it, _) => new() { ["id"] = it["id"]?.DeepClone() } },
                },
            },
        },
    };
}

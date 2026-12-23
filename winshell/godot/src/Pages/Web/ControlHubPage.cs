// Control centre hub (web: pages/Hubs.tsx): every console grouped, with pins, search, live status, quick actions, and metrics.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Pages;

[Route("/control")]
public partial class ControlHubPage : Live
{
    protected override string Title => "Control centre";
    protected override string HeadIcon => "lucide:layout-grid";
    protected override double Every => 30;

    record ConsoleViewMeta(string Key, string Label, string Icon);
    record ConsoleMeta(string Title, string Sub, string Icon, string Group, ConsoleViewMeta[] Views);

    static readonly (string key, string label, string desc)[] Groups =
    {
        ("people", "Identity & access", "Active Directory, SSO identity, passwords, and VPN access"),
        ("security", "Security & compliance", "firewall rules, TLS certificates, posture hardening, and LAN watch"),
        ("network", "Network & edge", "Wi-Fi, switches, IPAM, network scanner, and Cloudflare edge"),
        ("devices", "Endpoints & MDM", "Windows Fleet, Android MDM, Snipe-IT assets, and PXE imaging"),
        ("infra", "Compute, storage & SRE", "ERP servers, Linux hosts, TrueNAS storage, jobs, power, and terminal"),
        ("platform", "AI, automation & office", "local AI models, n8n workflows, Kasm workspaces, documents, print, and PBX"),
    };

    static readonly Dictionary<string, ConsoleMeta> Meta = new()
    {
        ["ad"] = new("AD Manager", "corp.example.com · users, groups, computers and OUs", "lucide:network", "people", new ConsoleViewMeta[] {
            new("tree", "Tree", "lucide:network"), new("users", "Users", "lucide:users"), new("groups", "Groups", "lucide:users"),
            new("computers", "Computers", "lucide:laptop"), new("gpo", "Group Policy", "lucide:shield-check"), new("pwpolicy", "Password policy", "lucide:key"),
            new("ous", "OUs", "lucide:folder"), new("delegations", "Delegation of control", "lucide:key"), new("domain", "Domain & controllers", "lucide:server"),
            new("recycle", "Recycle Bin", "lucide:trash"), new("advanced", "LDAP query & attributes", "lucide:file-code"), new("reports", "Health reports", "lucide:clipboard-check"),
        }),
        ["print"] = new("Printers", "Office printers, toner & ink, the print server (Samba + CUPS on the DC), queues and jobs", "lucide:printer", "devices", new ConsoleViewMeta[] {
            new("printers", "Printers", "lucide:printer"), new("queues", "Print-server queues", "lucide:layers"), new("jobs", "Jobs", "lucide:file-text"), new("server", "Print server", "lucide:server"),
        }),
        ["paperless"] = new("Documents", "Paperless-ngx · scanned papers with OCR — inbox, search, tags, correspondents", "lucide:file-text", "platform", new ConsoleViewMeta[] {
            new("inbox", "Inbox", "lucide:inbox"), new("docs", "All documents", "lucide:file-text"), new("tags", "Tags", "lucide:tag"),
            new("correspondents", "Correspondents", "lucide:users"), new("types", "Document types", "lucide:layers"), new("paths", "Storage paths", "lucide:folder"), new("tasks", "Processing", "lucide:activity"),
        }),
        ["ipam"] = new("IP addresses", "NetBox IPAM — every subnet and address on record, next to what the network actually shows", "lucide:network", "network", new ConsoleViewMeta[] {
            new("prefixes", "Subnets", "lucide:layers"), new("addresses", "All addresses", "lucide:list"), new("unrecorded", "Seen, not recorded", "lucide:search"),
            new("stale", "Recorded, not seen", "lucide:clock"), new("dupmac", "Same MAC, several IPs", "lucide:triangle-alert"), new("ranges", "IP ranges", "lucide:route"),
        }),
        ["jobs"] = new("Scheduled jobs", "Healthchecks — every backup, copy and timer that must run on time; a missed check-in turns the bell red", "lucide:calendar-clock", "infra", new ConsoleViewMeta[] {
            new("checks", "Jobs", "lucide:calendar-clock"),
        }),
        ["automation"] = new("Workflows (n8n)", "Workflows that connect the apps — switch them on or off, watch runs, retry what failed", "lucide:zap", "platform", new ConsoleViewMeta[] {
            new("workflows", "Workflows", "lucide:zap"), new("runs", "Runs", "lucide:clock"),
        }),
        ["lanwatch"] = new("LAN watch", "Every device seen on the office network — who is online now, and anything new that nobody has approved", "lucide:radar", "security", new ConsoleViewMeta[] {
            new("hosts", "Devices", "lucide:network"),
        }),
        ["kasm"] = new("Workspaces (Kasm)", "Browsers and desktops that run in a window — sessions, users, installed workspaces and the host's capacity", "lucide:monitor", "platform", new ConsoleViewMeta[] {
            new("sessions", "Sessions", "lucide:monitor"), new("images", "Workspaces", "lucide:box"), new("users", "Users", "lucide:users"), new("servers", "Hosts", "lucide:server"),
        }),
        ["ai"] = new("AI models", "The private language model server — powers the assistant and the knowledge chat; nothing leaves the office", "lucide:sparkles", "platform", new ConsoleViewMeta[] {
            new("models", "Models", "lucide:sparkles"),
        }),
        ["wifi"] = new("Wi-Fi & switches", "TP-Link Omada — access points, the switch, who's connected, Wi-Fi networks, PoE, firmware, guests", "lucide:wifi", "network", new ConsoleViewMeta[] {
            new("devices", "Access points & switches", "lucide:wifi"), new("ports", "Switch ports", "lucide:network"), new("clients", "Connected now", "lucide:users"),
            new("known", "Known devices (history)", "lucide:history"), new("rogue", "Nearby Wi-Fi (rogue APs)", "lucide:triangle-alert"), new("ssids", "Wi-Fi networks", "lucide:signal"),
            new("lans", "Networks & VLANs", "lucide:layers"), new("logs", "Alerts & events", "lucide:bell"), new("firmware", "Firmware", "lucide:upload"),
            new("vouchers", "Guest vouchers", "lucide:ticket"), new("topology", "Topology", "lucide:route"), new("controller", "Controller", "lucide:server"),
        }),
        ["vault"] = new("Vault admin", "Vaultwarden · people, organisations, settings", "lucide:key", "people", new ConsoleViewMeta[] {
            new("users", "People", "lucide:users"), new("orgs", "Organisations", "lucide:building"),
        }),
        ["mdm"] = new("Unified MDM", "Every device in one place · Windows, Linux, macOS, iOS and Android, live map and routes", "lucide:laptop", "devices", new ConsoleViewMeta[] {
            new("devices", "Devices", "lucide:laptop"), new("policies", "Policies", "lucide:shield-check"), new("software", "Software", "lucide:box"),
            new("vulns", "Vulnerabilities", "lucide:shield"), new("queries", "Saved queries", "lucide:search"), new("run", "Run scripts", "lucide:play"),
            new("scripts", "Fleet library", "lucide:terminal"), new("labels", "Labels", "lucide:filter"), new("enrol", "Enrol & agents", "lucide:plus"),
            new("groups", "Device groups", "lucide:folder"), new("events", "Remote-control log", "lucide:clock"), new("fleetlog", "Fleet activity", "lucide:activity"),
        }),
        ["nexusmdm"] = new("NEXUS-GRID-MDM", "Our own Android MDM · devices, world map & routes, profiles, screen view & control, files, device info", "lucide:smartphone", "", new ConsoleViewMeta[] {
            new("devices", "Devices", "lucide:smartphone"),
        }),
        ["android"] = new("Android MDM", "Headwind MDM + Traccar · tablets, phones and GPS", "lucide:smartphone", "", new ConsoleViewMeta[] {
            new("devices", "Devices", "lucide:smartphone"), new("history", "History & routes", "lucide:route"), new("locations", "Live map", "lucide:map-pin"),
            new("enrol", "Enrol a device", "lucide:qr-code"), new("configs", "Configurations", "lucide:settings"), new("logs", "Device log", "lucide:file-text"),
            new("messages", "Messages", "lucide:message-circle"), new("apps", "Apps", "lucide:box"),
        }),
        ["assets"] = new("Assets", "Snipe-IT inventory · assets, people, check-out and audit", "lucide:box", "devices", new ConsoleViewMeta[] {
            new("assets", "Assets", "lucide:box"), new("unregistered", "Not registered", "lucide:filter"), new("people", "People", "lucide:users"),
            new("licenses", "Licences", "lucide:key"), new("accessories", "Accessories", "lucide:package"), new("consumables", "Consumables", "lucide:layers"),
            new("components", "Components", "lucide:cpu"), new("maint", "Maintenance", "lucide:wrench"), new("warranty", "Warranty & audits", "lucide:calendar-clock"),
            new("idle", "Spare stock", "lucide:archive"), new("value", "Value by category", "lucide:bar-chart-3"), new("locations", "Locations", "lucide:map-pin"),
        }),
        ["fog"] = new("Imaging & PXE", "FOG Project · capture and deploy images, network boot", "lucide:disc", "devices", new ConsoleViewMeta[] {
            new("hosts", "Hosts", "lucide:laptop"), new("images", "Images", "lucide:disc"), new("tasks", "Tasks", "lucide:list-checks"),
        }),
        ["servers"] = new("Servers & ERP", "ERP servers · health, services, SQL, remote desktop", "lucide:server", "infra", new ConsoleViewMeta[] {
            new("servers", "Servers", "lucide:server"),
        }),
        ["hosts"] = new("Linux hosts", "Every Linux container: health, services, logs, pending updates — restart a service, install updates or reboot without leaving the dashboard", "lucide:server", "infra", new ConsoleViewMeta[] {
            new("hosts", "Machines", "lucide:server"),
        }),
        ["posture"] = new("Security checks", "A self-test of the public protections: every weakness the outside security test found is re-checked here, so a fix cannot quietly come back", "lucide:shield-check", "security", new ConsoleViewMeta[] {
            new("checks", "Checks", "lucide:shield-check"),
        }),
        ["authentik"] = new("Sign-in admin", "Single sign-on (Authentik): who can sign in, two-factor (policy, who has it, reset), their groups and sessions, the apps behind it and the latest sign-in events — switch people on or off, send recovery links", "lucide:key", "people", new ConsoleViewMeta[] {
            new("users", "People", "lucide:users"), new("mfa_policy", "2FA policy", "lucide:shield-check"), new("mfa", "Two-factor", "lucide:key"),
            new("apps", "Apps", "lucide:layout-grid"), new("groups", "Groups", "lucide:users"), new("events", "Sign-in events", "lucide:activity"),
        }),
        ["power"] = new("Power manager", "Start, shut down, freeze, reboot or stop every VM, container, the host, TrueNAS and the PCs", "lucide:power", "infra", new ConsoleViewMeta[] {
            new("machines", "Machines", "lucide:power"),
        }),
        ["terminal"] = new("Terminal", "Shells for every container and VM, OPNsense and TrueNAS", "lucide:terminal", "infra", new ConsoleViewMeta[] {
            new("targets", "Targets", "lucide:terminal"),
        }),
        ["truenas"] = new("TrueNAS", "Storage pool, datasets, shares, disks and cloud backup", "lucide:hard-drive", "infra", new ConsoleViewMeta[] {
            new("pools", "Pools", "lucide:database"), new("datasets", "Datasets", "lucide:folder"), new("disks", "Disks", "lucide:hard-drive"),
            new("shares", "Shares", "lucide:folder"), new("snapshots", "Snapshots", "lucide:history"), new("directory", "Directory (AD)", "lucide:network"),
            new("nasusers", "Local users", "lucide:users"), new("alerts", "Alerts", "lucide:bell"), new("cloud", "Cloud backup", "lucide:cloud"),
            new("antivirus", "Antivirus", "lucide:shield"), new("threats", "Threats", "lucide:bell"),
        }),
        ["apps"] = new("Arch Apps", "Docker host · containers, images, services and updates", "lucide:box", "infra", new ConsoleViewMeta[] {
            new("containers", "Containers", "lucide:box"), new("services", "Services", "lucide:settings"), new("images", "Images", "lucide:disc"), new("updates", "Updates", "lucide:download"),
        }),
        ["vpn"] = new("VPN Manager", "Headscale · devices, users, subnet routes and keys", "lucide:shield", "network", new ConsoleViewMeta[] {
            new("enrol", "Enrol a device", "lucide:plus"), new("nodes", "Devices", "lucide:laptop"), new("users", "Users", "lucide:users"), new("keys", "Pre-auth keys", "lucide:key"),
        }),
        ["cloudflare"] = new("Cloudflare", "DNS, tunnel hostnames and Zero Trust access", "lucide:cloud", "network", new ConsoleViewMeta[] {
            new("dns", "DNS records", "lucide:globe"), new("settings", "Zone settings", "lucide:sliders"), new("traffic", "Traffic (7 days)", "lucide:activity"),
            new("certs", "Certificates", "lucide:shield-check"), new("tunnels", "Tunnel hostnames", "lucide:globe"), new("apps", "Access apps", "lucide:lock"),
        }),
        ["certs"] = new("Certificates", "Every certificate and when it expires · the certificate manager issues, renews and re-issues them", "lucide:shield-check", "security", new ConsoleViewMeta[] {
            new("certs", "All certificates", "lucide:shield-check"), new("managed", "Managed by the manager", "lucide:key"),
        }),
        ["firewall"] = new("Firewall", "OPNsense · interfaces, hardware, rules, NAT, DHCP, DNS, VPN, services and logs", "lucide:shield", "security", new ConsoleViewMeta[] {
            new("rules", "Rules", "lucide:shield"), new("nat", "Port forwards", "lucide:network"), new("aliases", "Aliases & block-list", "lucide:list"),
            new("dhcp", "DHCP", "lucide:router"), new("log", "Firewall log (live)", "lucide:activity"), new("interfaces", "Interfaces", "lucide:network"),
            new("virtual", "VLANs, bridges, virtual IPs", "lucide:layers"), new("hardware", "Hardware & software", "lucide:cpu"), new("routes", "Routes & gateways", "lucide:route"),
            new("arp", "Devices seen (ARP)", "lucide:search"), new("natout", "Outbound & 1:1 NAT", "lucide:arrow-left-right"), new("groups", "Interface groups", "lucide:layers"),
            new("states", "Connections (live)", "lucide:link"), new("dns", "DNS (Unbound)", "lucide:globe"), new("ntp", "Time (NTP)", "lucide:clock"),
            new("traffic", "Top talkers", "lucide:gauge"), new("vpn", "VPN", "lucide:shield"), new("services", "Services", "lucide:server"),
            new("firmware", "Updates & plugins", "lucide:package"), new("certs", "Certificates", "lucide:key"), new("users", "Users & groups", "lucide:users"),
            new("backups", "Configuration history", "lucide:archive"), new("tunables", "System tunables", "lucide:sliders"), new("log_system", "System log", "lucide:file-text"),
            new("log_dns", "DNS log", "lucide:file-text"), new("log_dhcp", "DHCP log", "lucide:file-text"), new("log_gw", "Gateway log", "lucide:file-text"), new("log_cfg", "Configuration changes", "lucide:file-text"),
        }),
        ["netscan"] = new("IP Scanner", "Everything on the office network, new devices first", "lucide:search", "network", new ConsoleViewMeta[] {
            new("hosts", "Devices", "lucide:router"),
        }),
        ["pbx"] = new("Phone System", "Grandstream UCM · extensions, live calls, history", "lucide:phone", "platform", new ConsoleViewMeta[] {
            new("extensions", "Extensions", "lucide:phone"), new("calls", "Live calls", "lucide:phone"), new("trunks", "Trunks", "lucide:network"),
            new("inbound", "Inbound routes", "lucide:arrow-right"), new("outbound", "Outbound routes", "lucide:arrow-up"), new("ivr", "IVR & queues", "lucide:layers"),
            new("history", "Call history · 24 h", "lucide:clock"), new("week", "Call history · 7 days", "lucide:calendar"),
        }),
        ["downloads"] = new("Downloads", "Files IT publishes to staff, per audience", "lucide:folder", "platform", new ConsoleViewMeta[] {
            new("files", "Files", "lucide:folder"),
        }),
    };

    static readonly (string label, string icon, string to, string need, string hint)[] QuickActs =
    {
        ("Run a script on PCs", "lucide:terminal", "/consoles/mdm?v=run", "mdm", "PowerShell on any number of Windows PCs"),
        ("Script library", "lucide:file-code", "/consoles/mdm?v=scripts", "mdm", "Ready-made scripts, labelled by type"),
        ("AD Users", "lucide:users", "/consoles/ad?v=users", "ad", "Create, reset or inspect Active Directory accounts"),
        ("Live GPS Map", "lucide:map-pin", "/consoles/android?v=locations", "android", "Track tablets & vehicles in real time"),
        ("Power & Reboot", "lucide:power", "/consoles/power?v=machines", "power", "Start, stop or reboot VMs & hosts"),
        ("Web SSH Shell", "lucide:terminal", "/consoles/terminal?v=targets", "terminal", "Browser SSH into Linux hosts"),
        ("Firewall Rules", "lucide:shield", "/consoles/firewall?v=rules", "firewall", "Rules, port forwards & DHCP reservations"),
    };

    string _q = "", _cat = "", _checkedAt = "";
    bool _catInit;
    Dictionary<string, string> _cardFor = new();
    LineEdit? _searchEdit;
    List<string> _visibleOrder = new();

    public override void _Input(InputEvent e)
    {
        if (!IsVisibleInTree() || e is not InputEventKey { Pressed: true, Echo: false } k) return;
        if (k.CtrlPressed || k.MetaPressed || k.AltPressed) return;
        if (GetViewport().GuiGetFocusOwner() is LineEdit or TextEdit) return;
        if (k.Keycode == Key.Slash || k.Unicode == '/')
        {
            if (_searchEdit != null && IsInstanceValid(_searchEdit))
            {
                _searchEdit.GrabFocus();
                GetViewport().SetInputAsHandled();
            }
            return;
        }
        int num = k.Keycode switch
        {
            Key.Key1 => 1, Key.Key2 => 2, Key.Key3 => 3,
            Key.Key4 => 4, Key.Key5 => 5, Key.Key6 => 6,
            Key.Key7 => 7, Key.Key8 => 8, Key.Key9 => 9,
            _ => 0
        };
        if (num > 0)
        {
            var meConsoles = Api.Me?["consoles"] as JsonObject ?? new();
            var pinKey = ReadList("nexus-cc-pins")
                .Where(x => meConsoles[x] != null && Meta.ContainsKey(x))
                .ElementAtOrDefault(num - 1);
            if (!string.IsNullOrEmpty(pinKey))
            {
                Bump(pinKey);
                Go?.Invoke($"/consoles/{pinKey}");
                GetViewport().SetInputAsHandled();
            }
        }
    }

    static List<string> ReadList(string key)
    {
        try { return (JsonNode.Parse(Local.Get(key, "[]")) as JsonArray ?? new()).Select(x => x?.ToString() ?? "").Where(x => x != "").ToList(); }
        catch { return new(); }
    }
    static void WriteList(string key, List<string> v) => Local.Set(key, new JsonArray(v.Select(x => (JsonNode)x).ToArray()).ToJsonString());
    static JsonObject ReadObj(string key)
    {
        try { return JsonNode.Parse(Local.Get(key, "{}")) as JsonObject ?? new(); }
        catch { return new(); }
    }
    static void WriteObj(string key, JsonObject v) => Local.Set(key, v.ToJsonString());

    void TogglePin(string k)
    {
        var pins = ReadList("nexus-cc-pins");
        if (!pins.Remove(k)) pins.Add(k);
        WriteList("nexus-cc-pins", pins);
        Redraw();
    }

    void Bump(string k)
    {
        var u = ReadObj("nexus-cc-usage");
        u[k] = u.Num(k) + 1;
        WriteObj("nexus-cc-usage", u);
    }

    void ToggleCollapse(string g)
    {
        var c = ReadObj("nexus-cc-collapsed");
        c[g] = !c.IsOn(g);
        WriteObj("nexus-cc-collapsed", c);
        Redraw();
    }

    void CollapseAll(IEnumerable<string> groups, bool on)
    {
        var c = new JsonObject();
        if (on) foreach (var g in groups) c[g] = true;
        WriteObj("nexus-cc-collapsed", c);
        Redraw();
    }

    static List<(string label, string value)> JoinOf(JsonArray arr)
    {
        var outList = new List<(string label, string value)>();
        foreach (var item in arr)
        {
            if (item == null) continue;
            var lbl = item.Txt("label");
            var val = item.Txt("value");
            if (outList.Count > 0 && string.Equals(lbl.Trim(), "of", StringComparison.OrdinalIgnoreCase))
            {
                var prev = outList[^1];
                outList[^1] = (prev.label, $"{prev.value} / {val}");
            }
            else outList.Add((lbl, val));
        }
        return outList;
    }

    protected override async Task Load()
    {
        if (!_catInit) { _cat = Q("cat") is { Length: > 0 } c ? c : "all"; _catInit = true; }
        _cardFor = new Dictionary<string, string>();
        if (Api.Me?["cards"] is JsonObject cards)
        {
            foreach (var kv in cards)
            {
                var href = kv.Value.Txt("href");
                var live = kv.Value.IsOn("live");
                var m = System.Text.RegularExpressions.Regex.Match(href, @"/consoles/([a-z]+)");
                if (m.Success && live && !_cardFor.ContainsKey(m.Groups[1].Value))
                    _cardFor[m.Groups[1].Value] = kv.Key;
            }
        }

        var calls = new List<(string, string)>();
        if (_cardFor.Count > 0)
            calls.Add(("vals", "/api/live/cards?keys=" + Uri.EscapeDataString(string.Join(",", _cardFor.Values))));
        if (Api.Can("feature:alerts"))
            calls.Add(("alerts", "/api/live/alerts"));
        if (calls.Count > 0) await Get(calls.ToArray());
        _checkedAt = DateTime.Now.ToString("HH:mm");
    }

    protected override void View(U u)
    {
        var meConsoles = Api.Me?["consoles"] as JsonObject ?? new();
        var consoles = meConsoles
            .Where(kv => Meta.ContainsKey(kv.Key))
            .Select(kv => (key: kv.Key, level: kv.Value.Txt("level")))
            .ToList();

        var pins = ReadList("nexus-cc-pins");
        var usage = ReadObj("nexus-cc-usage");
        var collapsed = ReadObj("nexus-cc-collapsed");
        var mode = Local.Get("nexus-cc-mode", "grid");
        var sort = Local.Get("nexus-cc-sort", "group");
        bool qaOpen = Local.Get("nexus-cc-qa", "1") == "1";

        u.Header("Control centre", $"{consoles.Count} control centres you can open · each one asks for your password once every 30 minutes", "lucide:layout-grid");

        var (sBox, sEdit) = Parts.SearchBox("Find a console or view…", _ => { }, "/");
        sEdit.Text = _q;
        sBox.SizeFlagsHorizontal = SizeFlags.ExpandFill;
        _searchEdit = sEdit;
        var sTimer = new Godot.Timer { OneShot = true, WaitTime = 0.1 };
        sBox.AddChild(sTimer);
        sEdit.TextChanged += _ => { Keep("cc-q", sEdit); sTimer.Start(); };
        sTimer.Timeout += () => { Keep("cc-q", sEdit); _q = sEdit.Text; Redraw(); };
        sEdit.TextSubmitted += _ =>
        {
            sTimer.Stop();
            _q = sEdit.Text;
            if (_visibleOrder.Count > 0) { var first = _visibleOrder[0]; Bump(first); Go?.Invoke($"/consoles/{first}"); }
            else Redraw();
        };
        sEdit.FocusExited += () => Unkeep("cc-q");
        Refocus("cc-q", sEdit);
        u.Add(sBox);

        // Flat underline category tabs (.cc-cats)
        var catItems = new List<(string id, string label, int count)> { ("all", "All", consoles.Count) };
        foreach (var (g, label, _) in Groups)
        {
            int n = consoles.Count(c => Meta[c.key].Group == g);
            if (n > 0) catItems.Add((g, label, n));
        }
        u.Add(CatTabs(_cat, g => { _cat = g; Redraw(); }, catItems));

        bool Match(string k)
        {
            if (_q == "") return true;
            var s = Meta[k];
            var t = _q.Trim().ToLowerInvariant();
            return $"{s.Title} {s.Sub} {string.Join(" ", s.Views.Select(v => v.Label))}".ToLowerInvariant().Contains(t);
        }

        var shown = consoles
            .Where(c => Match(c.key) && (_cat == "all" || _q != "" || Meta[c.key].Group == _cat))
            .ToList();

        shown = sort switch
        {
            "az" => shown.OrderBy(c => Meta[c.key].Title, StringComparer.CurrentCultureIgnoreCase).ToList(),
            "used" => shown.OrderByDescending(c => usage.Num(c.key)).ToList(),
            _ => shown,
        };
        _visibleOrder = shown.Select(c => c.key).ToList();

        // Live status strip
        if (_q == "" && Api.Can("feature:alerts") && D.GetValueOrDefault("alerts") is JsonNode al)
        {
            var (_, c, w, info) = AlertsCenterPage.VisibleAlerts(al);
            var tone = c > 0 ? "crit" : w > 0 ? "warn" : "ok";
            var head = c > 0 ? $"{c} critical" : w > 0 ? "Needs a look" : "All clear";
            u.Add(u.Card(p => p.Bar(
                U.RowOf(U.Dot(tone, 9), U.T(head, 13.5f, 650), U.Badge($"{c} critical", "crit"), U.Badge($"{w} warnings", "warn"), U.Badge($"{info} info", "info")),
                U.M($"checked {_checkedAt} · refreshes every 30 s", 11.5f)),
                () => Go?.Invoke("/alerts"), tone));
        }

        // Quick actions
        if (_q == "")
        {
            var qaList = QuickActs.Where(a => meConsoles[a.need] != null).ToList();
            if (qaList.Count > 0)
            {
                u.Bar(SecHead("Quick actions", qaList.Count.ToString(), ""),
                    U.Small(qaOpen ? "Hide" : "Show", () => { Local.Set("nexus-cc-qa", qaOpen ? "0" : "1"); Redraw(); }));
                if (qaOpen)
                {
                    u.Grid(220, qaList.Select(a => u.Card(c =>
                    {
                        var h = K.H(10);
                        h.AddChild(Icons.Rect(a.icon, 18, P.Accent).Center());
                        var tv = K.V(1);
                        tv.SizeFlagsHorizontal = SizeFlags.ExpandFill;
                        tv.AddChild(U.T(a.label, 13, 650).Ellipsis());
                        tv.AddChild(U.M(a.hint, 11.5f).Ellipsis());
                        h.AddChild(tv);
                        c.Add(h);
                    }, () => Go?.Invoke(a.to))), 8);
                }
            }
        }

        // Toolbar: icon view-mode toggle, sort, collapse all, shortcut hint
        var activeGroups = Groups.Select(g => g.key).Where(g => shown.Any(c => Meta[c.key].Group == g)).ToList();
        bool allClosed = activeGroups.Count > 0 && activeGroups.All(g => collapsed.IsOn(g));
        var modeSeg = Parts.Seg(new (string, string, string?)[]
        {
            ("grid", "", "lucide:grid-3x3"),
            ("list", "", "lucide:list"),
            ("big", "", "lucide:layout-grid"),
        }, mode, m => { Local.Set("nexus-cc-mode", m); Redraw(); });
        u.Toolbar(
            modeSeg,
            U.Select(sort, new[] { ("group", "By category"), ("az", "A to Z"), ("used", "Most used") }, s => { Local.Set("nexus-cc-sort", s); Redraw(); }, 150),
            U.Small(allClosed ? "Expand all" : "Collapse all", () => CollapseAll(activeGroups, !allClosed)),
            K.Spacer(0, 0, true),
            U.M("/ search · 1–9 open a pinned one", 11.5f)
        );

        // Pinned
        var pinned = pins.Where(k => meConsoles[k] != null && Meta.ContainsKey(k)).ToList();
        if (pinned.Count > 0 && _q == "")
        {
            u.Add(SecHead("Pinned", pinned.Count.ToString(), $"press 1–{Math.Min(9, pinned.Count)} to open"));
            var pinRow = new HFlowContainer { MouseFilter = MouseFilterEnum.Ignore };
            pinRow.AddThemeConstantOverride("h_separation", 8);
            pinRow.AddThemeConstantOverride("v_separation", 8);
            for (int pi = 0; pi < pinned.Count; pi++)
            {
                var k = pinned[pi];
                int idx = pi;
                var s = Meta[k];
                var inner = K.H(7);
                inner.AddChild(Icons.Rect(s.Icon, 14, P.Accent).Center());
                inner.AddChild(K.Text(s.Title, 12.5f, P.Text, 600));
                if (idx < 9)
                {
                    var kbd = K.Panel(K.Box(P.Bg2, 5, P.Line, 1, 5, 1), K.Text($"{idx + 1}", 10.5f, P.Muted, 700));
                    inner.AddChild(kbd.Center());
                }
                var pill = new Hit { Normal = K.Box(P.Card, 999, P.Line, 1, 11, 6), Hover = K.Box(P.CardSoft, 999, P.Accent, 1, 11, 6), Click = () => { Bump(k); Go?.Invoke($"/consoles/{k}"); } };
                pill.AddChild(inner);
                pinRow.AddChild(pill);
            }
            u.Add(pinRow);
        }

        // Recently opened
        var recent = ReadList("nexus-recent-consoles")
            .Where(k => meConsoles[k] != null && Meta.ContainsKey(k) && !pins.Contains(k))
            .Take(6).ToList();
        if (recent.Count > 0)
        {
            u.Add(SecHead("Recently opened", "", ""));
            u.Row(recent.Select(k =>
            {
                var s = Meta[k];
                return U.Small(s.Title, () => Go?.Invoke($"/consoles/{k}"), s.Icon);
            }).ToArray());
        }

        var vals = D.GetValueOrDefault("vals") as JsonObject;

        // Groups
        foreach (var (g, label, desc) in Groups)
        {
            var list = shown.Where(c => Meta[c.key].Group == g).ToList();
            if (list.Count == 0) continue;
            bool shut = collapsed.IsOn(g);
            var gHit = new Hit { Normal = K.Empty(2, 4, 2, 4), Hover = K.Box(Tokens.With(P.Text, 0.04f), 8, null, 0, 4, 4), Click = () => ToggleCollapse(g) };
            var gh = K.H(8);
            gh.AddChild(Icons.Rect(shut ? "lucide:chevron-right" : "lucide:chevron-down", 14, P.Muted).Center());
            gh.AddChild(K.Text(label.ToUpperInvariant(), 12, P.Muted, 700));
            gh.AddChild(K.Text($"{list.Count}", 11, P.SubText, 600));
            gh.AddChild(K.Text(desc, 12, P.Muted).Ellipsis());
            gHit.AddChild(gh);
            u.Add(gHit);
            if (shut) continue;

            if (mode == "list")
            {
                u.Items(list.Select(c => new JsonObject { ["key"] = c.key, ["level"] = c.level } as JsonNode), (i, row) =>
                {
                    var k = row.Txt("key");
                    var lvl = row.Txt("level");
                    var s = Meta[k];
                    bool isPin = pins.Contains(k);
                    int cnt = usage.Num(k);
                    i.Item(s.Title, s.Sub + (cnt > 0 ? $" · opened {cnt}×" : ""),
                        Icons.Rect(s.Icon, 18, P.Accent),
                        () => { Bump(k); Go?.Invoke($"/consoles/{k}"); },
                        lvl != "" && lvl != "full" ? U.Badge(lvl) : null,
                        PinBtn(isPin, () => TogglePin(k)));
                });
            }
            else
            {
                float cardMin = mode == "big" ? 360 : 280;
                u.Grid(cardMin, list.Select(c =>
                {
                    var k = c.key;
                    var lvl = c.level;
                    var s = Meta[k];
                    bool isPin = pins.Contains(k);
                    int cnt = usage.Num(k);
                    var cardKey = _cardFor.GetValueOrDefault(k, "");
                    var metricsArr = cardKey != "" ? vals?[cardKey] as JsonArray : null;
                    var metrics = metricsArr != null ? JoinOf(metricsArr).Take(4).ToList() : null;

                    return u.Card(cd =>
                    {
                        var top = K.H(10);
                        top.AddChild(Icons.Rect(s.Icon, 22, P.Accent).Center());
                        var tv = K.V(1);
                        tv.SizeFlagsHorizontal = SizeFlags.ExpandFill;
                        tv.AddChild(U.T(s.Title, 14, 650).Ellipsis());
                        tv.AddChild(U.M(s.Sub, 11.5f).Ellipsis());
                        if (cnt > 0) tv.AddChild(U.M($"opened {cnt}×", 11));
                        top.AddChild(tv);
                        if (lvl != "" && lvl != "full") top.AddChild(U.Badge(lvl).Center());
                        top.AddChild(PinBtn(isPin, () => TogglePin(k)).Center());
                        cd.Add(top);

                        if (metrics != null && metrics.Count > 0)
                        {
                            var mg = new AutoGrid(80, 6);
                            foreach (var m in metrics)
                            {
                                var mv = K.V(0);
                                mv.AddChild(K.Text(m.value, 14, P.Text, 750).Ellipsis());
                                mv.AddChild(K.Text(m.label, 10.5f, P.Muted).Ellipsis());
                                mg.AddChild(K.Panel(K.Box(P.Bg2, 8, P.Line, 1, 8, 5), mv));
                            }
                            cd.Add(mg);
                        }

                        cd.Add(U.RowOf(s.Views.Select(x => U.Small(x.Label, () => Go?.Invoke($"/consoles/{k}?v={x.Key}"))).ToArray()));
                    }, () => { Bump(k); Go?.Invoke($"/consoles/{k}"); });
                }));
            }
        }

        if (shown.Count == 0) u.EmptyBox($"No console matches “{_q}” — try a shorter word.", "lucide:search");

        if (meConsoles["cctv"] != null)
        {
            u.Add(SecHead("Cameras", "", ""));
            u.Grid(280, new[]
            {
                u.Card(cd =>
                {
                    var h = K.H(10);
                    h.AddChild(Icons.Rect("lucide:camera", 22, P.Accent).Center());
                    var tv = K.V(1);
                    tv.AddChild(U.T("CCTV", 14, 650));
                    tv.AddChild(U.M("Live cameras and movement", 12));
                    h.AddChild(tv);
                    cd.Add(h);
                }, () => Go?.Invoke("/cctv")),
            });
        }
    }

    static Control SecHead(string title, string count, string note)
    {
        var h = K.H(8);
        h.AddChild(K.Text(title.ToUpperInvariant(), 12, P.Muted, 700));
        if (count != "") h.AddChild(K.Text(count, 11, P.SubText, 600));
        if (note != "") h.AddChild(K.Text(note, 11.5f, P.Muted));
        return h;
    }

    static Hit PinBtn(bool active, Action click)
    {
        var h = new Hit
        {
            Normal = K.Empty(),
            Hover = K.Box(Tokens.With(P.Text, 0.08f), 8),
            Tip = active ? "Unpin" : "Pin to the top",
            Click = click,
            CustomMinimumSize = new Vector2(28, 28),
        };
        var cc = new CenterContainer { MouseFilter = MouseFilterEnum.Ignore };
        cc.AddChild(Icons.Rect("lucide:star", 15, active ? Tokens.Hex("#ffd60a") : P.Muted));
        h.AddChild(cc);
        return h;
    }

    static Control CatTabs(string cur, Action<string> pick, List<(string id, string label, int count)> items)
    {
        var flow = new HFlowContainer { MouseFilter = MouseFilterEnum.Ignore };
        flow.AddThemeConstantOverride("h_separation", 18);
        flow.AddThemeConstantOverride("v_separation", 4);
        foreach (var (id, label, count) in items)
        {
            bool on = id == cur;
            var id1 = id;
            var v = K.V(5);
            var r = K.H(6);
            r.AddChild(K.Text(label, 13, on ? P.Text : P.Muted, on ? 650 : 500));
            r.AddChild(K.Text($"{count}", 11.5f, on ? P.Accent : P.SubText, 600));
            v.AddChild(r);
            v.AddChild(new ColorRect { Color = on ? P.Accent : Colors.Transparent, CustomMinimumSize = new Vector2(0, 2), MouseFilter = MouseFilterEnum.Ignore });
            var h = new Hit { Normal = K.Empty(2, 4, 2, 0), Hover = K.Box(Tokens.With(P.Text, 0.04f), 6, null, 0, 4, 4), Click = () => pick(id1) };
            h.AddChild(v);
            flow.AddChild(h);
        }
        var wrap = K.V(0);
        wrap.AddChild(flow);
        wrap.AddChild(new ColorRect { Color = P.Line, CustomMinimumSize = new Vector2(0, 1), MouseFilter = MouseFilterEnum.Ignore });
        return wrap;
    }
}

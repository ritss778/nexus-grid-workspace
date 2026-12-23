// Device enrolment (web: consoles/Enrol.tsx): Windows (Fleet + Windows MDM + MeshCentral), Android (Headwind QR codes), VPN (Headscale keys).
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

public partial class ConsolePage
{
    bool _enWinLoaded, _enAndLoaded, _enVpnLoaded, _enShowSecret;
    string _enErr = "", _enVpnOs = "windows";
    JsonNode? _enWinData, _enVpnKey;
    List<JsonNode> _enWinGroups = new(), _enWinDevs = new(), _enAndConfigs = new(), _enVpnUsers = new();
    string _enVpnServer = Env.App("vpn");
    readonly JsonObject _enVpnForm = new() { ["user_id"] = "", ["days"] = "7", ["tags"] = "", ["reusable"] = false, ["ephemeral"] = false };

    static string ViaHome(string u) => Regex.Replace(u ?? "", "^https://" + Regex.Escape(Env.AppHost("remote")), Api.Base);
    static string QrSrc(string u)
    {
        var m = Regex.Match(u ?? "", @"/rest/public/qr/([A-Za-z0-9]+)");
        return m.Success ? $"/api/live/mdm-qr/{m.Groups[1].Value}" : u;
    }

    // ---- Windows ----
    async Task LoadEnrolWindows()
    {
        _enErr = "";
        var (e, err) = await ConsoleCall("GET", "list?kind=enroll");
        if (err != "") { _enErr = err; _enWinLoaded = true; Redraw(); return; }
        _enWinData = e;
        var (g, gerr) = await ConsoleCall("GET", "mesh/groups");
        if (gerr == "")
        {
            var gs = g is JsonArray a ? AsArray(a) : g.Rows("groups");
            var outList = new List<JsonNode>();
            foreach (var x in gs)
            {
                var merged = x.DeepClone() as JsonObject ?? new();
                var (ag, aerr) = await ConsoleCall("GET", $"list?kind=mesh_agent&group={Uri.EscapeDataString(x.Txt("id"))}");
                if (aerr == "" && ag is JsonObject ao) foreach (var kv in ao) merged[kv.Key] = kv.Value?.DeepClone();
                outList.Add(merged);
            }
            _enWinGroups = outList;
        }
        var (d, derr) = await ConsoleCall("GET", "devices");
        if (derr == "") _enWinDevs = d is JsonArray da ? AsArray(da) : d.Rows("devices");
        _enWinLoaded = true;
        Redraw();
    }

    void DrawEnrolWindows(U u)
    {
        if (!_enWinLoaded) { _enWinLoaded = true; _ = LoadEnrolWindows(); u.Faint("Loading enrolment details…"); return; }
        if (_enErr != "") { u.Empty("Could not load enrolment", _enErr, "lucide:triangle-alert", U.Small("Retry", () => _ = LoadEnrolWindows())); return; }
        if (_enWinData == null) { u.Faint("Loading…"); return; }

        var secret = _enWinData.Rows("secrets").FirstOrDefault().Txt("secret");
        var fleetUrl = _enWinData.Txt("fleet_url");
        var mdmUrl = _enWinData.Txt("mdm_url");
        var cmd = $"fleetctl package --type=msi --fleet-desktop --enable-scripts --fleet-url={fleetUrl} --enroll-secret={secret}";
        var noMesh = _enWinDevs.Where(d => d?["fleet"] != null && d?["mesh"] == null).ToList();
        var noFleet = _enWinDevs.Where(d => d?["mesh"] != null && d?["fleet"] == null).ToList();

        var cards = new List<Godot.Control>
        {
            u.PanelOf("Fleet agent", "Inventory, scripts, policies, vulnerabilities", p =>
            {
                p.Text("1. On any PC with fleetctl, build the installer:");
                p.Mono($"fleetctl package --type=msi --fleet-desktop --enable-scripts ^\n  --fleet-url={fleetUrl} ^\n  --enroll-secret={(_enShowSecret ? secret : "••••••••••••••••")}");
                p.Text("2. Deploy the MSI by Group Policy, by hand, or with Fleet itself. The PC appears under Devices within a few minutes.");
                p.Row(
                    U.Small(_enShowSecret ? "Hide secret" : "Show secret", () => { _enShowSecret = !_enShowSecret; Redraw(); }, "lucide:eye"),
                    U.Small("Copy command", () => Copy(cmd, "Copied"), "lucide:copy"),
                    _enWinData.Rows("secrets").Count > 1 ? U.M($"{_enWinData.Rows("secrets").Count} enrol secrets") : null);
            }),
            u.PanelOf("Windows MDM", "Free, built into Windows — needs the Fleet agent first", p =>
            {
                p.Text("1. On the PC open Settings → Accounts → Access work or school.");
                p.Text("2. Choose Enroll only in device management.");
                p.Text("3. Server address:");
                p.Mono(mdmUrl);
                p.Row(U.Small("Copy server address", () => Copy(mdmUrl, "Copied"), "lucide:copy"));
            }),
        };

        foreach (var g in _enWinGroups)
        {
            var grp = g;
            cards.Add(u.PanelOf($"Remote control agent · {grp.Txt("name")}", "MeshCentral — remote desktop, terminal, files", p =>
            {
                p.Text("1. Download the agent on the PC.");
                p.Text("2. Run it as administrator and choose Install.");
                p.Text($"3. It joins the {grp.Txt("name")} group and shows as Remote ready.");
                if (grp.Txt("windows_x64") != "")
                    p.Row(
                        U.Primary("Windows 64-bit", () => Native.Launch.External(ViaHome(grp.Txt("windows_x64"))), "lucide:download"),
                        U.Small("32-bit", () => Native.Launch.External(ViaHome(grp.Txt("windows_x86"))), "lucide:download"),
                        U.Small("Copy link", () => Copy(ViaHome(grp.Txt("windows_x64")), "Copied"), "lucide:copy"));
                else p.Faint("Agent links unavailable.");
            }));
        }

        cards.Add(u.PanelOf("Missing an agent", "Matched by computer name", p =>
        {
            p.H($"No remote-control agent · {noMesh.Count}");
            if (noMesh.Count == 0) p.Faint("Every Fleet PC has it.");
            else
            {
                p.Row(noMesh.Select(d => U.Badge(d.Txt("name"), d.IsOn("online") ? "ok" : "")).ToArray());
                p.Faint("Tip: Devices → select these PCs → Run script → install-meshagent.ps1.");
            }
            p.H($"No Fleet agent · {noFleet.Count}");
            if (noFleet.Count == 0) p.Faint("Every MeshCentral PC has it.");
            else p.Row(noFleet.Select(d => U.Badge(d.Txt("name"), d.IsOn("online") ? "ok" : "")).ToArray());
        }));

        u.Grid(380, cards);
    }

    // ---- Android ----
    async Task LoadEnrolAndroid()
    {
        _enErr = "";
        var (r, err) = await ConsoleCall("GET", "configs");
        if (err != "") { _enErr = err; _enAndLoaded = true; Redraw(); return; }
        _enAndConfigs = r.Rows("configs");
        _enAndLoaded = true;
        Redraw();
    }

    void DrawEnrolAndroid(U u)
    {
        if (!_enAndLoaded) { _enAndLoaded = true; _ = LoadEnrolAndroid(); u.Faint("Loading configurations…"); return; }
        if (_enErr != "") { u.Empty("Could not load configurations", _enErr, "lucide:triangle-alert", U.Small("Retry", () => _ = LoadEnrolAndroid())); return; }

        u.Panel("Enrol a tablet or phone", "Headwind MDM — the device becomes fully managed (device owner)", p =>
        {
            p.Text("1. Optional: add the device first (Devices → Add device) to choose its name. Otherwise it registers with its own ID.");
            p.Text("2. Factory-reset the device. On the first welcome screen, tap six times on the same spot to open the QR scanner.");
            p.Text("3. Connect to Wi-Fi when asked, then scan the QR code of the configuration it should get (below).");
            p.Text("4. The device downloads the NEXUS-GRID launcher and shows under Devices within a few minutes. Messages, sync, location and configuration changes work from then on.");
        });

        var qrs = _enAndConfigs.Where(x => x.Txt("qr") != "").ToList();
        if (qrs.Count == 0)
        {
            u.Empty("No enrolment QR codes", "No configuration has an enrolment QR code yet. Create one in the Headwind web console (Overview → Open the original web console).", "lucide:qr-code");
            return;
        }
        u.Grid(300, qrs.Select(x => u.PanelOf(x.Txt("name"),
            $"{x.Num("devices")} device(s) · {(Fmt.Join(x.IsOn("kioskMode") ? "kiosk" : "", x.IsOn("gps") ? "GPS" : "", x.IsOn("autoUpdate") ? "auto-update" : "") is { Length: > 0 } j ? j : x.Txt("description"))}",
            p =>
            {
                p.Add(U.Photo(QrSrc(x.Txt("qr")), 220, 220, false, true));
                p.Row(U.Small("Copy link", () => Copy(x.Txt("qr"), "Copied"), "lucide:copy"));
            })));
    }

    // ---- VPN ----
    async Task LoadEnrolVpn()
    {
        _enErr = "";
        var (r, err) = await ConsoleCall("GET", "users");
        if (err != "") { _enErr = err; _enVpnLoaded = true; Redraw(); return; }
        _enVpnUsers = r.Rows("users");
        if (_enVpnForm.Txt("user_id") == "" && _enVpnUsers.Count > 0) _enVpnForm["user_id"] = _enVpnUsers[0].Txt("id");
        var (ov, oerr) = await ConsoleCall("GET", "overview");
        if (oerr == "" && ov.Txt("server") != "") _enVpnServer = ov.Txt("server");
        _enVpnLoaded = true;
        Redraw();
    }

    void DrawEnrolVpn(U u)
    {
        if (!_enVpnLoaded) { _enVpnLoaded = true; _ = LoadEnrolVpn(); u.Faint("Loading VPN users…"); return; }
        if (_enErr != "") { u.Empty("Could not load VPN enrolment", _enErr, "lucide:triangle-alert", U.Small("Retry", () => _ = LoadEnrolVpn())); return; }
        bool can = _lvl is "modify" or "full";
        var k = _enVpnKey.Txt("key") != "" ? _enVpnKey.Txt("key") : "<key>";

        u.Cols(new[] { 1f, 1f }, left =>
        {
            left.Panel("1 · Create an enrolment key", "Headscale pre-auth key — the device joins without a sign-in", p =>
            {
                if (!can) { p.Faint("You have read access — ask an admin for a key."); return; }
                p.Fields(_enVpnForm,
                    F.Select("user_id", "For user", _enVpnUsers.Select(x => (x.Txt("id"), $"{(x.Txt("display") != "" ? x.Txt("display") : x.Txt("name"))} · {x.Num("nodes")} machine(s)")), _enVpnForm.Txt("user_id")),
                    F.Select("days", "Valid for", new[] { 1, 7, 30, 90, 365 }.Select(d => (d.ToString(), $"{d} day{(d > 1 ? "s" : "")}")), _enVpnForm.Txt("days", "7")),
                    F.Text("tags", "Tags", _enVpnForm.Txt("tags"), "e.g. server, north"),
                    F.Check("reusable", "Reusable (many devices)", _enVpnForm.IsOn("reusable")),
                    F.Check("ephemeral", "Ephemeral (removed when offline)", _enVpnForm.IsOn("ephemeral")));
                p.Row(U.Primary("Create key", async () =>
                {
                    var tags = _enVpnForm.Txt("tags").Split(new[] { ',', ' ', '\t' }, StringSplitOptions.RemoveEmptyEntries);
                    var (r, err) = await ConsoleCall("POST", "key/add", new JsonObject
                    {
                        ["user_id"] = _enVpnForm.Txt("user_id"),
                        ["days"] = int.TryParse(_enVpnForm.Txt("days"), out var d) ? d : 7,
                        ["reusable"] = _enVpnForm.IsOn("reusable"),
                        ["ephemeral"] = _enVpnForm.IsOn("ephemeral"),
                        ["tags"] = new JsonArray(tags.Select(t => (JsonNode)t).ToArray()),
                    });
                    if (err != "") { Overlay.I.Toast(err, true); return; }
                    _enVpnKey = r;
                    Overlay.I.Toast("Enrolment key created");
                    Redraw();
                }, "lucide:plus", _enVpnForm.Txt("user_id") != ""));
                if (_enVpnKey != null && _enVpnKey.Txt("key") != "")
                {
                    p.H("Key — shown once");
                    p.Mono(_enVpnKey.Txt("key"));
                    p.Row(U.Small("Copy key", () => Copy(_enVpnKey.Txt("key"), "Copied"), "lucide:copy"), U.M($"expires {FmtVal(_enVpnKey.Txt("expiry"), "date")}"));
                }
            });
        }, right =>
        {
            right.Panel("2 · Connect the device", $"Server {_enVpnServer}", p =>
            {
                p.Add(U.Seg(_enVpnOs, o => { _enVpnOs = o; Redraw(); }, ("windows", "Windows"), ("android", "Android"), ("linux", "Linux"), ("mac", "macOS")));
                string cmd;
                switch (_enVpnOs)
                {
                    case "linux":
                        p.Text("1. Run on the server or PC as a user with sudo.");
                        p.Text("2. It appears under Machines.");
                        cmd = $"curl -fsSL https://tailscale.com/install.sh | sh && sudo tailscale up --login-server {_enVpnServer} --authkey {k}";
                        break;
                    case "android":
                        p.Text("1. Install Tailscale from the Play Store.");
                        p.Text("2. Open it → ⋮ → Change server → enter the address below.");
                        p.Text("3. Sign in with the key when asked, or approve the device here.");
                        cmd = _enVpnServer;
                        break;
                    case "mac":
                        p.Text("1. Install Tailscale (standalone, not App Store) and open Terminal.");
                        p.Text("2. Run the command below.");
                        cmd = $"tailscale up --login-server {_enVpnServer} --authkey {k}";
                        break;
                    default:
                        p.Text("1. Install Tailscale for Windows from tailscale.com/download.");
                        p.Text("2. Open PowerShell as administrator and run the command below.");
                        p.Text("3. The PC appears under Machines.");
                        cmd = $"tailscale up --login-server {_enVpnServer} --authkey {k}";
                        break;
                }
                p.Mono(cmd);
                p.Row(U.Small("Copy", () => Copy(cmd, "Copied"), "lucide:copy"));
                if (_enVpnKey == null && _enVpnOs != "android") p.Faint("Create a key first — it fills in the command.");
            });
        });
    }
}

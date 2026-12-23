// IT toolbox (web: pages/Toolbox.tsx): ping/port/DNS checks on the company network, offline subnet calculator and password generator.
using System;
using System.Linq;
using System.Security.Cryptography;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Pages;

[Route("/toolbox")]
public partial class ToolboxPage : Live
{
    protected override string Title => "IT toolbox";
    protected override string HeadIcon => "lucide:wrench";

    static readonly string[] Words = (
        "amber anchor apple arrow aspen atlas badge basil beach birch bison blaze bloom bridge cedar cliff cloud cobalt comet coral crane daisy delta dune eagle ember falcon fern flint forest frost garnet glade grove harbor hazel heron iris island ivory jade jasper juniper kettle lagoon lantern lemon lilac lotus maple marble meadow mist moss nectar oak ocean olive onyx opal orchid otter pearl pebble pine plum quartz raven reef ridge river robin sage sierra silver slate spruce summit sunset thistle tulip valley velvet willow zephyr"
    ).Split(' ');

    const string PwSet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%*-_";

    string _host = "", _port = "443", _cidr = "192.168.1.0/24";
    string _netTitle = "", _netOut = "";
    bool _netOk, _netBusy;

    string _genKind = "phrase", _genVal = "";
    int _genN = 4;
    bool _genCopied;

    public ToolboxPage()
    {
        Generate();
    }

    protected override Task Load() => Task.CompletedTask;

    void Generate()
    {
        _genCopied = false;
        if (_genKind == "phrase")
        {
            var ws = Enumerable.Range(0, _genN).Select(_ => Words[System.Security.Cryptography.RandomNumberGenerator.GetInt32(Words.Length)]);
            _genVal = string.Join("-", ws) + "-" + (10 +System.Security.Cryptography.RandomNumberGenerator.GetInt32(90));
        }
        else
        {
            var chars = Enumerable.Range(0, _genN + 12).Select(_ => PwSet[System.Security.Cryptography.RandomNumberGenerator.GetInt32(PwSet.Length)]).ToArray();
            _genVal = new string(chars);
        }
    }

    static uint? IpToUInt(string s)
    {
        var p = s.Trim().Split('.');
        if (p.Length != 4) return null;
        uint acc = 0;
        foreach (var part in p)
        {
            if (!Regex.IsMatch(part, @"^\d+$")) return null;
            if (!int.TryParse(part, out var b) || b < 0 || b > 255) return null;
            acc = (acc << 8) + (uint)b;
        }
        return acc;
    }

    static string UIntToIp(ulong n) =>
        $"{(n >> 24) & 255}.{(n >> 16) & 255}.{(n >> 8) & 255}.{n & 255}";

    async Task RunNet(string kind)
    {
        if (_netBusy || _host.Trim() == "") return;
        _netBusy = true;
        _netTitle = "";
        _netOut = "";
        Redraw();

        var body = new JsonObject { ["host"] = _host.Trim() };
        if (kind == "port" && int.TryParse(_port, out var pNum)) body["port"] = pNum;

        var (r, err, _) = await Api.Call("POST", $"/api/tools/{kind}", body);
        _netBusy = false;
        if (err != "")
        {
            _netTitle = "Could not check";
            _netOk = false;
            _netOut = err;
        }
        else if (kind == "ping")
        {
            _netTitle = "Ping " + r.Txt("ip");
            _netOk = r.IsOn("ok");
            _netOut = r.Txt("out");
        }
        else if (kind == "port")
        {
            _netTitle = $"{r.Txt("ip")}:{r.Txt("port")}";
            _netOk = r.IsOn("ok");
            _netOut = _netOk ? $"Open — answered in {r.Txt("ms")} ms" : $"Closed or filtered ({r.Txt("why")})";
        }
        else
        {
            _netTitle = "DNS " + _host.Trim();
            _netOk = r.IsOn("ok");
            if (_netOk)
            {
                var addrs = r.List("addrs").Select(x => x?.ToString() ?? "").Where(x => x != "");
                var rev = r.Txt("reverse");
                _netOut = string.Join("\n", addrs) + (rev != "" ? "\nreverse: " + rev : "");
            }
            else
            {
                _netOut = "No answer";
            }
        }
        Redraw();
    }

    protected override void View(U u)
    {
        u.Header("IT toolbox", "Quick checks and helpers for day-to-day IT work.", "lucide:wrench");

        u.Grid(290, new Control[]
        {
            u.PanelOf("Network check", "company network only", p =>
            {
                var hostEd = Form.Box(new Field1("Name or IP, e.g. 192.168.1.20 or dc", 13.5f, _host));
                hostEd.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
                hostEd.TextChanged += s => _host = s;
                hostEd.TextSubmitted += t => { _ = RunNet("ping"); };

                var portEd = Form.Box(new Field1("Port", 13.5f, _port));
                                portEd.TextChanged += s =>
                {
                    var digits = Regex.Replace(s, @"\D", "");
                    if (digits != s) { portEd.Text = digits; portEd.CaretColumn = digits.Length; }
                    _port = digits;
                };

                p.Add(hostEd); p.Add(portEd);
                p.Row(
                    U.Btn("Ping", () => _ = RunNet("ping"), "", "", !_netBusy),
                    U.Btn("Test port", () => _ = RunNet("port"), "", "", !_netBusy),
                    U.Btn("DNS lookup", () => _ = RunNet("dns"), "", "", !_netBusy));

                if (_netTitle != "")
                {
                    p.Note(_netTitle, _netOk ? "ok" : "crit");
                    p.Output(_netOut, 150);
                }
            }),

            u.PanelOf("Subnet calculator", "offline", p =>
            {
                var cidrEd = Form.Box(new Field1("192.168.1.0/24", 13.5f, _cidr));
                cidrEd.TextChanged += s => { _cidr = s; Redraw(); };
                p.Add(cidrEd);

                var parts = _cidr.Trim().Split('/');
                uint? ip = parts.Length == 2 ? IpToUInt(parts[0]) : null;
                bool validC = parts.Length == 2 && Regex.IsMatch(parts[1], @"^\d+$");
                int m = validC ? int.Parse(parts[1]) : -1;

                if (ip != null && validC && m >= 0 && m <= 32)
                {
                    ulong size = 1UL << (32 - m);
                    ulong net = (ip.Value / size) * size;
                    ulong bc = net + size - 1;
                    ulong mask = m == 0 ? 0UL : (1UL << 32) - size;
                    string first = m >= 31 ? UIntToIp(net) : UIntToIp(net + 1);
                    string last = m >= 31 ? UIntToIp(bc) : UIntToIp(bc - 1);
                    ulong hosts = m >= 31 ? size : (size >= 2 ? size - 2 : 0);

                    p.Dl(
                        ("Network", UIntToIp(net)),
                        ("Mask", UIntToIp(mask)),
                        ("Usable range", $"{first} – {last}"),
                        ("Broadcast", UIntToIp(bc)),
                        ("Usable hosts", Fmt.N(hosts, 0)));
                }
                else
                {
                    p.Faint("Type a network like 192.168.1.0/24.");
                }
            }),

            u.PanelOf("Password generator", "made in your browser — never sent anywhere", p =>
            {
                int maxLen = _genKind == "phrase" ? 8 : 20;
                p.Add(U.Pills(_genKind, k => { _genKind = k; if (k == "phrase" && _genN > 8) _genN = 8; Generate(); Redraw(); }, true, ("phrase", "Passphrase", null), ("pw", "Random", null)));
                var count = U.T($"{_genN}", 14, 400); var sl = new GSlider(3, maxLen, _genN, n => { _genN = (int)n; count.Text = $"{_genN}"; }, n => { _genN = (int)n; Generate(); Redraw(); }) { CustomMinimumSize = new Vector2(110, 24) };
                p.Row(U.T(_genKind == "phrase" ? "Words" : "Extra length", 14, 400), sl, count);

                p.Mono(_genVal);
                p.Row(
                    U.Btn("New", () => { Generate(); Redraw(); }),
                    U.Primary(_genCopied ? "Copied ✓" : "Copy", () =>
                    {
                        Copy(_genVal);
                        _genCopied = true;
                        Redraw();
                    }));
            }),
        });
    }
}

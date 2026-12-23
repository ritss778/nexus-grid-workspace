// Console framework types, formatters and shared helpers (web: consoles/types.ts + Console.tsx helpers).
using System;
using System.Collections.Generic;
using System.Globalization;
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
    public sealed class CField
    {
        public string Label = "";
        public string? Fmt;
        public Func<JsonNode, object?> Get = _ => null;
        public CField(string key, string label, string? fmt = null)
        {
            Label = label; Fmt = fmt;
            Get = it => GetPath(it, key);
        }
        public CField(Func<JsonNode, object?> fn, string label, string? fmt = null)
        {
            Label = label; Fmt = fmt; Get = fn;
        }
    }

    public sealed class CSuggest
    {
        public string Route = "";
        public Func<JsonNode?, List<JsonNode>> Pick = _ => new();
        public Func<JsonNode, string> Value = _ => "";
        public Func<JsonNode, string> Label = _ => "";
        public Func<JsonNode, string>? Sub;
    }

    public sealed class CFormField
    {
        public string Key = "", Label = "", Type = "text", Hint = "", Placeholder = "";
        public bool Required;
        public Func<JsonNode?, JsonNode?, List<(string id, string label)>>? Options;
        public Func<JsonNode?, object?>? Init;
        public Func<JsonNode?, object?>? InitData;
        public CSuggest? Suggest;
    }

    public sealed class CAction
    {
        public string Label = "", Route = "", Icon = "", Need = "modify", Confirm = "", Custom = "";
        public bool Danger, Multi, Quick;
        public Func<JsonNode, JsonObject, JsonObject>? Body;
        public List<CFormField>? Form;
        public Func<JsonNode, string>? ConfirmName;
        public Func<JsonNode, bool>? When;
        public Func<JsonNode?, JsonNode?, string?>? Open;
        public Func<JsonNode, string>? Go;
    }

    public sealed class CToggle
    {
        public string Label = "", Route = "", Need = "modify", ConfirmOff = "";
        public Func<JsonNode, bool> On = _ => false;
        public Func<JsonNode, bool, JsonObject> Body = (_, _) => new();
        public Func<JsonNode, bool>? When;
    }

    public sealed class CPanel
    {
        public string Title = "";
        public Func<JsonNode, string?> Route = _ => null;
        public Func<JsonNode?, JsonNode?>? Pick;
        public string[]? Cols;
    }

    public sealed class CMap
    {
        public Func<JsonNode, double?> Lat = _ => null;
        public Func<JsonNode, double?> Lon = _ => null;
    }

    public sealed class CView
    {
        public string Key = "", Label = "", Icon = "", Section = "", Empty = "", Detail = "", Custom = "";
        public Func<JsonNode, string> Route = _ => "";
        public Func<JsonNode?, List<JsonNode>> Pick = _ => new();
        public Func<JsonNode, string> Id = _ => "";
        public Func<JsonNode, string> Title = _ => "";
        public Func<JsonNode, string>? Subtitle;
        public Func<JsonNode, (string text, string tone)?>? Status;
        public Func<JsonNode, List<(string text, string tone)>>? Badges;
        public List<CField>? Fields;
        public Func<JsonNode, (double pct, string label)?>? Meter;
        public List<(string label, Func<JsonNode, bool> fn)>? Filters;
        public List<CAction>? Actions;
        public List<CAction>? Toolbar;
        public Func<JsonNode, Dictionary<string, string>>? DetailParam;
        public Func<JsonNode, string>? IconOf;
        public bool Tree;
        public CMap? Map;
        public Func<JsonNode, int, string>? TrackRoute;
        public List<CToggle>? Toggles;
        public List<(string label, Func<JsonNode, JsonNode, int> cmp)>? Sorts;
        public List<(string label, Func<JsonNode, string> fn)>? GroupBy;
        public List<CPanel>? Panels;
    }

    public sealed class COverview
    {
        public string Route = "";
        public Func<JsonNode?, List<(string label, string value, string tone, string go)>> Tiles = _ => new();
        public Func<JsonNode?, List<(string title, List<(string left, string right, string tone)> rows)>>? Lists;
    }

    public sealed class CSpec
    {
        public string Area = "", Title = "", Sub = "", Icon = "", Group = "";
        public string[] Color = { "#64d2ff", "#5e5ce6" };
        public COverview? Overview;
        public List<CView> Views = new();
        public Func<JsonNode?, string?>? Web;
    }

    // ---- helpers ----
    static int Rank(string? s) => s switch { "read" => 1, "modify" => 2, "full" => 3, _ => 0 };
    static (string text, string tone) OnBadge(bool b) => b ? ("Online", "ok") : ("Offline", "crit");
    static double Pct(double a, double b) => b != 0 ? (100.0 * a) / b : 0;
    static string Gb(double n) => n != 0 ? $"{(n / 1e9).ToString(n > 1e11 ? "0" : "0.0", CultureInfo.InvariantCulture)} GB" : "—";
    static string GbBin(double n) => n != 0 ? $"{(n / 1073741824.0).ToString(n > 1e11 ? "0" : "0.0", CultureInfo.InvariantCulture)} GB" : "—";
    static string? SessionUrl(JsonNode? r)
    {
        var p = r.Txt("path");
        if (p.StartsWith("/admin/terminal/tty")) return p.Replace("/admin/terminal/tty", "/app/svc/terminal/tty");
        if (r.Txt("mesh") != "" || p != "") return Api.Base + (p.StartsWith('/') ? p : "/" + p).Replace("gotonode=", "node=");
        var u = r.Txt("url"); return u != "" ? u : null;
    }

    static double IpNum(string ip)
    {
        double a = 0;
        foreach (var p in (ip ?? "").Split('.')) { double.TryParse(p, out var n); a = a * 256 + n; }
        return a;
    }

    static string NetCat(JsonNode it)
    {
        var t = $"{it.Txt("label")} {it.Txt("dns")} {it.Txt("vendor")}".ToLowerInvariant();
        var ports = it.List("ports").Select(p => p is JsonObject o ? o.Num("port") : (p is JsonValue jv && jv.TryGetValue<int>(out var x) ? x : 0)).ToHashSet();
        if (Regex.IsMatch(t, "print|brother|epson|canon|hp inc|kyocera|ricoh|xerox|laserjet") || ports.Contains(9100) || ports.Contains(631)) return "Printers";
        if (Regex.IsMatch(t, "cam|nvr|dvr|hikvision|dahua|uniview|axis|reolink|cctv") || ports.Contains(554) || ports.Contains(37777)) return "Cameras & NVR";
        if (Regex.IsMatch(t, "grandstream|yealink|polycom|ucm|sip|pbx|phone(?!.*(samsung|apple|xiaomi))") || ports.Contains(5060)) return "Phones & PBX";
        if (Regex.IsMatch(t, @"tp-?link|ubiquiti|unifi|mikrotik|cisco|aruba|netgear|d-link|opnsense|switch|router|access point|\bap\b|omada|ruckus")) return "Network gear";
        if (Regex.IsMatch(t, @"server|nas|truenas|proxmox|pve|esxi|synology|qnap|idrac|ilo|supermicro|dc\b|erp") || (ports.Contains(445) && ports.Contains(3389))) return "Servers & NAS";
        if (Regex.IsMatch(t, "samsung|galaxy|android|iphone|ipad|xiaomi|oppo|vivo|realme|oneplus|huawei|pixel|tab")) return "Phones & tablets";
        if (Regex.IsMatch(t, @"dell|lenovo|asus|acer|intel|msi|gigabyte|realtek|microsoft|desktop|laptop|pc\b|win") || ports.Contains(3389)) return "PCs & laptops";
        return "Other";
    }

    static Func<JsonNode, JsonNode, int> ByStr(Func<JsonNode, string> f) => (a, b) => string.Compare(f(a) ?? "", f(b) ?? "", StringComparison.CurrentCultureIgnoreCase);
    static Func<JsonNode, JsonNode, int> ByNum(Func<JsonNode, double> f, bool desc = true) => (a, b) => (desc ? -1 : 1) * f(a).CompareTo(f(b));

    static string OuOf(string dn)
    {
        var s = dn ?? "";
        var ous = s.Split(',').Where(p => p.StartsWith("OU=", StringComparison.OrdinalIgnoreCase)).Select(p => p[3..]).Reverse().ToList();
        if (ous.Count > 0) return string.Join(" / ", ous);
        var m = Regex.Match(s, @"^CN=([^,]+)", RegexOptions.IgnoreCase);
        return m.Success ? $"{m.Groups[1].Value} (container)" : "Domain root";
    }

    static bool? Yn(string v) => v == "1" ? true : v == "0" ? false : null;

    static object? GetPath(JsonNode? it, string path)
    {
        JsonNode? cur = it;
        foreach (var k in path.Split('.')) { if (cur == null) return null; cur = cur[k]; }
        if (cur == null) return null;
        if (cur is JsonValue jv)
        {
            if (jv.TryGetValue<bool>(out var b)) return b;
            if (jv.TryGetValue<long>(out var l)) return (double)l;
            if (jv.TryGetValue<double>(out var d)) return d;
            if (jv.TryGetValue<string>(out var s)) return s;
        }
        return cur;
    }

    static string FmtVal(object? v, string? fmt = null)
    {
        if (v == null) return "—";
        if (v is string s0 && s0 == "") return "—";
        if (fmt == "bool") return v is bool bb ? (bb ? "Yes" : "No") : (v.ToString()?.ToLowerInvariant() is "true" or "1" ? "Yes" : "No");
        if (fmt == "list")
        {
            if (v is JsonArray arr)
            {
                if (arr.Count == 0) return "—";
                return string.Join(", ", arr.Select(x => x is JsonObject o ? (o.Txt("name") != "" ? o.Txt("name") : o.ToJsonString()) : x?.ToString() ?? ""));
            }
            return v.ToString() ?? "—";
        }
        if (v is JsonValue jv2)
        {
            if (jv2.TryGetValue<bool>(out var bv)) return FmtVal(bv, fmt);
            if (jv2.TryGetValue<double>(out var dv)) return FmtVal(dv, fmt);
            if (jv2.TryGetValue<long>(out var lv)) return FmtVal((double)lv, fmt);
            if (jv2.TryGetValue<string>(out var sv)) return FmtVal(sv, fmt);
        }
        if (v is double num)
        {
            if (fmt == "bytes") return Fmt.Bytes(num);
            if (fmt == "pct") return $"{num.ToString(num < 10 ? "0.0" : "0", CultureInfo.InvariantCulture)}%";
            if (fmt == "secs") return num >= 86400 ? $"{num / 86400:0.0} d" : num >= 3600 ? $"{num / 3600:0.0} h" : $"{Math.Round(num / 60)} min";
            if (fmt == "ms") return $"{Math.Round(num)} ms";
            if (fmt == "money") return num.ToString("N0", CultureInfo.InvariantCulture);
            if (fmt == "ago" || fmt == "epoch")
            {
                double t = num > 1e12 ? num / 1000 : num;
                var dt = DateTimeOffset.FromUnixTimeSeconds((long)t).LocalDateTime;
                if (fmt == "epoch") return dt.ToString("g");
                var sec = (DateTime.Now - dt).TotalSeconds;
                return sec < 60 ? "just now" : sec < 3600 ? $"{Math.Round(sec / 60)} min ago" : sec < 86400 ? $"{Math.Round(sec / 3600)} h ago" : $"{Math.Round(sec / 86400)} d ago";
            }
            return num.ToString("N2", CultureInfo.InvariantCulture).TrimEnd('0').TrimEnd('.');
        }
        if (v is string s)
        {
            if (fmt == "ago") return Fmt.Ago(s);
            if (fmt == "date") return Fmt.D(s) is DateTime dt ? dt.ToString("g") : s;
            return s;
        }
        if (v is bool bval) return bval ? "Yes" : "No";
        if (v is JsonArray a) return $"{a.Count} items";
        if (v is JsonNode jn) return jn.ToJsonString();
        return v.ToString() ?? "—";
    }

    static double EpochMs(object? v)
    {
        if (v is double d) return d > 1e12 ? d : d * 1000;
        if (v is string s && Fmt.D(s) is DateTime dt) return new DateTimeOffset(dt).ToUnixTimeMilliseconds();
        return 0;
    }

    static string ShortDate(string s) => s.Length >= 10 ? s[..10] : s;
    static string CleanFile(string s) => Regex.Replace(s, @"[\\/:*?""<>|]", "-");
    static List<(string text, string tone)> BadgesOf(params object?[] items)
    {
        var l = new List<(string, string)>();
        foreach (var x in items)
        {
            if (x is string s && s != "") l.Add((s, ""));
            else if (x is ValueTuple<string, string> vt && vt.Item1 != "") l.Add(vt);
        }
        return l;
    }
    static string CsvClean(object? v) => (v?.ToString() ?? "").Replace("\r\n", " ").Replace("\n", " ");
    static JsonObject CopyObj(JsonObject src) => src.DeepClone() as JsonObject ?? new JsonObject();
    static JsonNode? JVal(object? o) => o switch
    {
        null => null,
        JsonNode n => n.DeepClone(),
        bool b => JsonValue.Create(b),
        int i => JsonValue.Create(i),
        long l => JsonValue.Create(l),
        double d => JsonValue.Create(d),
        string s => JsonValue.Create(s),
        _ => JsonValue.Create(o.ToString()),
    };

    static string OuPath(string dn)
    {
        var stripped = Regex.Replace(dn ?? "", @"(^|,)DC=.*$", "", RegexOptions.IgnoreCase);
        var parts = stripped.Split(',', StringSplitOptions.RemoveEmptyEntries).Select(p => { var eq = p.IndexOf('='); return eq >= 0 ? p[(eq + 1)..] : p; }).Reverse().ToList();
        return parts.Count > 0 ? string.Join(" / ", parts) : "Domain root";
    }
}

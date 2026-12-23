// Quick links on Home (web: components/QuickLinks.tsx): the person's own shortcuts, saved in their account and shared with the web.
using System.Text.RegularExpressions;
using Godot;

namespace Nexus.Shell.Pages;

public partial class HomePage
{
    static readonly string[] LinkColours = { "#64d2ff", "#0a84ff", "#5e5ce6", "#bf5af2", "#ff6ad5", "#ff2d55", "#ff453a", "#ff9f0a", "#ffd60a", "#30d158", "#00c7be", "#8e8e93" };
    static readonly string[] LinkIcons = { "globe", "plane", "server", "shield", "hard-drive", "key", "lock", "cloud", "activity", "box", "ticket", "layout-grid", "book-open", "file-text", "mail", "video", "sparkles", "chart", "database", "router", "wifi", "phone", "printer", "users", "calendar", "terminal", "settings", "wrench", "heart", "star", "home", "factory", "truck" };
    static readonly (Regex re, string icon)[] LinkRules = new[]
    {
        (@"proxmox|pve|vmware|esxi|hyper-?v", "server"),
        (@"opnsense|firewall|pfsense|fortigate|sophos", "shield"),
        (@"truenas|nas\b|synology|qnap|storage|backup", "hard-drive"),
        (@"authentik|sso|okta|keycloak|identity|entra|azure ?ad|login|password", "key"),
        (@"vault|bitwarden|1password|keepass|secret", "lock"),
        (@"cloudflare|aws|azure|gcp|cloud|onedrive|dropbox", "cloud"),
        (@"grafana|prometheus|stats|metrics|monitor|uptime|status|zabbix|netdata", "activity"),
        (@"loki|logs?|explore|kibana|splunk", "file-text"),
        (@"snipe|inventory|asset|stock|warehouse", "box"),
        (@"ticket|helpdesk|zammad|jira|servicedesk|osticket|help\.", "ticket"),
        (@"tasks?|boards?|vikunja|trello|kanban|todo|asana", "layout-grid"),
        (@"wiki|bookstack|docs|confluence|notion|knowledge", "book-open"),
        (@"pdf|paperless|document", "file-text"),
        (@"mail|outlook|gmail|webmail|exchange|office365|m365|microsoft", "mail"),
        (@"youtube|video|vimeo|netflix|stream|cctv|camera|nvr", "video"),
        (@"chatgpt|openai|claude|perplexity|gemini|copilot|ollama|\bai\b|assistant", "sparkles"),
        (@"github|gitlab|bitbucket|code|dev\b", "terminal"),
        (@"map|gps|track|traccar|waze", "globe"),
        (@"translate|deepl|language", "chat"),
        (@"wikipedia|wiki", "book-open"),
        (@"netbox|ipam|network|switch|omada|unifi|router|vpn|headscale|tailscale", "router"),
        (@"wifi|wi-fi|access ?point", "wifi"),
        (@"phone|pbx|voip|grandstream|sip|3cx", "phone"),
        (@"print|cups|toner", "printer"),
        (@"fleet|mdm|intune|endpoint|android|headwind", "laptop"),
        (@"mesh|remote|rdp|anydesk|teamviewer|vnc", "monitor"),
        (@"sql|database|postgres|mysql|mongo|phpmyadmin", "database"),
        (@"n8n|workflow|automation|zapier|ifttt", "zap"),
        (@"hr|leave|payroll|people|staff", "users"),
        (@"calendar|booking|meeting|schedule", "calendar"),
        (@"erp|factory|plant|production|sap|oracle", "factory"),
        (@"fuel|truck|fleet|transport|logistic", "truck"),
        (@"flight|travel|airline|airport", "plane"),
        (@"bank|finance|invoice|account|tally|quickbooks", "coins"),
        (@"news|blog|press", "megaphone"),
    }.Select(r => (new Regex(r.Item1, RegexOptions.IgnoreCase | RegexOptions.Compiled), r.Item2)).ToArray();
    const string LinkDefaults = """
    [{"n":"Perplexity","u":"https://www.perplexity.ai/","s":"https://www.perplexity.ai/search?q=%s","c":"#20b8cd","f":"AI"},{"n":"ChatGPT","u":"https://chatgpt.com/","s":"https://chatgpt.com/?q=%s","c":"#10a37f","f":"AI"},
     {"n":"YouTube","u":"https://www.youtube.com/","s":"https://www.youtube.com/results?search_query=%s","c":"#ff3b30","f":"Web"},{"n":"Wikipedia","u":"https://en.wikipedia.org/","s":"https://en.wikipedia.org/w/index.php?search=%s","c":"#8e8e93","f":"Web"},
     {"n":"GitHub","u":"https://github.com/","s":"https://github.com/search?type=repositories&q=%s","c":"#bf5af2","f":"Web"},{"n":"Maps","u":"https://www.google.com/maps","s":"https://www.google.com/maps/search/%s","c":"#30d158","f":"Web"},
     {"n":"Translate","u":"https://translate.google.com/","s":"https://translate.google.com/?sl=auto&tl=en&text=%s","c":"#64d2ff","f":"Web"}]
    """;
    const string LinkStaff = """
    [{"n":"Tasks & boards","u":"/tasks","c":"#5ac8fa"},{"n":"Wiki","u":"/guides","c":"#30d158"},{"n":"App Centre","u":"/appcenter","c":"#bf5af2"}]
    """;
    static string LinkInfra => """
    [{"n":"Assets","u":"https://inventory.example.com/","s":"https://inventory.example.com/hardware?search=%s","c":"#ff6ad5"},{"n":"Proxmox","u":"https://pve.example.com/","c":"#ff9f0a","f":"Infrastructure"},{"n":"OPNsense","u":"https://firewall.example.com/","c":"#ff6a3d","f":"Infrastructure"},{"n":"TrueNAS","u":"https://nas.example.com/","c":"#0a84ff","f":"Infrastructure"}]
    """.Replace(".example.com", Env.AppHost(""));
    static string LinkSet => User.IsOn("superadmin") || User.IsOn("manager") ? "dash" : "user";
    static List<JsonObject> Standard() { IEnumerable<JsonNode?> A(string s) => (JsonNode.Parse(s) as JsonArray)!; return (LinkSet == "dash" ? A(LinkStaff).Concat(A(LinkDefaults)).Concat(A(LinkInfra)) : A(LinkDefaults)).Select(x => (JsonObject)x!.DeepClone()).ToList(); }
    List<JsonObject> MyLinks() => Data("links")?["qlinks"]?[LinkSet] is JsonArray a ? a.OfType<JsonObject>().Select(x => (JsonObject)x.DeepClone()).ToList() : Standard();
    async Task SaveLinks(List<JsonObject> l)
    {
        var arr = new JsonArray(l.Select(x => (JsonNode?)x.DeepClone()).ToArray()); var cur = (await Api.Get("/compat/prefs") as JsonObject)?.DeepClone() as JsonObject ?? new JsonObject(); if (cur["qlinks"] is not JsonObject q) cur["qlinks"] = q = new JsonObject(); q[LinkSet] = arr; D["links"] = cur; Redraw(); await Do("/api/compat/prefs", cur.DeepClone(), "", "POST", false);
    }
    static string LinkHost(string u) { if (u.StartsWith("/")) return u; return Uri.TryCreate(u, UriKind.Absolute, out var x) ? x.Host.StartsWith("www.") ? x.Host[4..] : x.Host : u; }
    static string LinkIcon(JsonObject q) { if (LinkIcons.Contains(q.Txt("i"))) return q.Txt("i"); var hay = $"{q.Txt("n")} {(q.Txt("u").StartsWith("/") ? "" : LinkHost(q.Txt("u")))} {q.Txt("u")}"; foreach (var (re, ic) in LinkRules) if (re.IsMatch(hay)) return ic; return q.Txt("u").StartsWith("/") ? "home" : "globe"; }
    static Color LinkColour(JsonObject q) => Regex.IsMatch(q.Txt("c"), "^#[0-9a-fA-F]{6}$") ? Tokens.Hex(q.Txt("c")) : Tokens.Hex("#64d2ff");

    Control? QuickLinks()
    {
        var links = MyLinks(); var v = K.V(0); var h = K.H(10); h.AddChild(K.Text("Quick links", 14, P.Text, 650)); h.AddChild(K.Text("your own shortcuts · anyone can edit theirs", 11.5f, P.SubText).Ellipsis());
        if (_linksEdit) h.AddChild(U.Btn("Reset", () => Ask("Reset quick links", "Put your quick links back to the standard set?", "Reset", () => SaveLinks(Standard())))); h.AddChild(U.Btn("Add", () => EditLink(links, -1), "plus")); h.AddChild(U.Btn(_linksEdit ? "Done" : "Edit", () => { _linksEdit = !_linksEdit; Redraw(); }, "", _linksEdit ? "primary" : "")); v.AddChild(h);
        if (links.Count == 0) v.AddChild(K.Pad(0, 12, 0, 0, U.Wrap("No quick links yet — press “Add” to make your first card.", 13, P.Muted)));
        foreach (var g in new[] { "" }.Concat(links.Select(l => l.Txt("f")).Where(f => f != "").Distinct()))
        {
            var mine = links.Select((l, i) => (l, i)).Where(x => x.l.Txt("f") == g).ToList(); if (mine.Count == 0) continue; if (g != "") v.AddChild(K.Pad(4, 14, 4, 8, K.Text(g.ToUpperInvariant(), 12, Tokens.With(P.Text, 0.6f), 700))); else v.AddChild(K.Spacer(0, 10));
            var grid = new AutoGrid(210, 10); foreach (var (l, i) in mine) grid.AddChild(LinkCard(links, l, i)); v.AddChild(grid);
        }
        var p = K.Panel(Parts.GlassBox(12, 14, 12), v); p.SizeFlagsHorizontal = SizeFlags.ExpandFill; return p;
    }
    Control LinkCard(List<JsonObject> links, JsonObject q, int i)
    {
        var c = LinkColour(q); var h = new Hit { Normal = K.Box(P.CardSoft, 22, P.Line), Hover = K.Box(P.CardSoft.Lightened(0.03f), 22, Tokens.With(c, 0.45f)), Down = K.Box(P.Bg2, 22, Tokens.With(c, 0.45f)), Tip = q.Txt("u"), Click = () => { if (_linksEdit) EditLink(links, i); else Go?.Invoke(q.Txt("u")); } };
        var r = K.H(12); r.AddChild(U.IconTile(LinkIcon(q), c, Tokens.Mix(c, Tokens.Hex("#5e5ce6"), 0.45f), 48, 16, 24)); var t = K.V(0); t.AddChild(K.Text(q.Txt("n"), 15, P.Text, 700).Ellipsis()); t.AddChild(K.Text(LinkHost(q.Txt("u")), 12, P.Muted).Ellipsis()); r.AddChild(t.Grow().Center());
        if (_linksEdit) { r.AddChild(Mini("lucide:arrow-left", "Move earlier", () => Shift(links, i, -1))); r.AddChild(Mini("lucide:arrow-right", "Move later", () => Shift(links, i, 1))); r.AddChild(Mini("lucide:x", "Remove " + q.Txt("n"), () => { links.RemoveAt(i); _ = SaveLinks(links); }, P.Crit)); }
        else { bool on = q.IsOn("fav"); var f = Mini("lucide:heart", on ? "Unfavourite" : "Favourite", () => { q["fav"] = !on; _ = SaveLinks(links); }, on ? Tokens.Hex("#ff375f") : P.Muted); f.SizeFlagsVertical = SizeFlags.ShrinkBegin; r.AddChild(f); }
        h.AddChild(K.Pad(14, 12, 10, 12, r)); return h;
    }
    static Hit Mini(string icon, string tip, Action act, Color? c = null) { var h = new Hit { Hover = K.Box(Tokens.With(P.Text, 0.08f), 8), Tip = tip, Click = act }; var cc = new CenterContainer { MouseFilter = MouseFilterEnum.Ignore }; cc.AddChild(Icons.Rect(icon, 14, c ?? P.Muted)); h.AddChild(cc); return h.Fixed(24, 24).Center(); }
    void Shift(List<JsonObject> l, int i, int by) { int k = i + by; while (k >= 0 && k < l.Count && l[k].Txt("f") != l[i].Txt("f")) k += by; if (k < 0 || k >= l.Count) return; (l[i], l[k]) = (l[k], l[i]); _ = SaveLinks(l); }
    void EditLink(List<JsonObject> links, int at)
    {
        var cur = at >= 0 ? links[at] : new JsonObject { ["n"] = "", ["u"] = "https://", ["c"] = LinkColours[links.Count % LinkColours.Length] };
        Form.Open(at >= 0 ? "Edit link" : "Add a quick link", new[]
        {
            F.Info("Saved to your account — it follows you to every browser and device."),
            F.Text("n", "Name", cur.Txt("n"), "e.g. Proxmox").Req(), F.Text("u", "Address", cur.Txt("u"), "https://… or /page").Req(), F.Suggest("f", "Folder (optional — same folder = grouped)", links.Select(x => x.Txt("f")), cur.Txt("f"), "e.g. Infrastructure"),
            F.Colour("c", "Colour", cur.Txt("c", LinkColours[0])), F.Select("i", "Icon", new[] { ("", "Chosen from the name and address") }.Concat(LinkIcons.Select(x => (x, Parts.Cap(x.Replace('-', ' '))))), cur.Txt("i")),
        }, "Save", async v =>
        {
            var n = v.Txt("n").Trim(); var u = v.Txt("u").Trim(); if (n == "") return "Give the link a name."; if (!Regex.IsMatch(u, @"^(https?://[^\s""'<>]+|/(?!/)[^\s""'<>]*)$", RegexOptions.IgnoreCase)) return "The address must start with https://, http:// or /";
            var o = (JsonObject)cur.DeepClone(); o["n"] = n.Length > 40 ? n[..40] : n; o["u"] = u; o["c"] = v.Txt("c", LinkColours[0]); void Opt(string k, string s) { if (s == "") o.Remove(k); else o[k] = s; } Opt("f", v.Txt("f").Trim()); Opt("i", v.Txt("i")); if (at >= 0) links[at] = o; else links.Add(o); await SaveLinks(links); return "";
        });
    }
}

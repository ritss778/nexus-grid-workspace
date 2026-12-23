// The sidebar, Create menu and Ctrl K search come from the dashboard's own navigation code (frontend core/navigation.ts),
// published as /app/shell-nav.js and run here with the signed-in person's /api/me. So the shell lists exactly the pages that
// person may open on the web, with the same names, icons and order.
using System;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Jint;

namespace Nexus.Shell.Data;

public static class Nav
{
    public static JsonObject? Model { get; private set; }
    /// <summary>Product logos and 3D pictures by name (icons/brands.json, icons/map3d.json).</summary>
    public static JsonObject? Icons { get; private set; }
    public static JsonArray Sections => Model?["sections"] as JsonArray ?? new JsonArray();
    public static JsonArray Pinned => Model?["pinned"] as JsonArray ?? new JsonArray();
    public static JsonArray Create => Model?["createItems"] as JsonArray ?? new JsonArray();
    /// <summary>The family a page belongs to (for its tabs) and the breadcrumb, worked out the way the web does.</summary>
    static Engine? _eng;
    /// <summary>The page family (its tabs), the current tab and the breadcrumb: the dashboard's own code decides.</summary>
    public static (JsonNode? fam, string cur, string[] crumbs) Where(string path)
    {
        if (path.StartsWith("/pc/")) return (null, "", new[] { "This PC", Pages.Routes.PcTitle(path) });
        try
        {
            var q = path.IndexOf('?'); var r = JsonNode.Parse(_eng!.Invoke(_eng.Evaluate("NexusNav.where"), q < 0 ? path : path[..q], q < 0 ? "" : path[q..]).AsString());
            return (r?["fam"], r.Txt("cur"), r.List("crumbs").Select(x => x?.ToString() ?? "").ToArray());
        }
        catch (Exception e) { if (_eng != null) Log.W("where: " + e.Message); return (null, "", new[] { "Home" }); }
    }
    /// <summary>Whether the web has something at this address. A page it does not know goes Home there, so it does here.</summary>
    public static bool Known(string path)
    {
        var p = path.Split('?')[0].TrimEnd('/'); if (p == "" || p.StartsWith("/doc") || p.StartsWith("/t/") || p.LastIndexOf('/') > 0 || path.EndsWith('/')) return true; bool Has(JsonNode? n) => n switch { JsonObject o => o.Any(k => Has(k.Value)), JsonArray a => a.Any(Has), JsonValue v => v.TryGetValue(out string? s) && s != null && s.Split('?')[0] == p, _ => false }; return Has(Model);
    }
    public static JsonArray Search => Model?["searchEntries"] as JsonArray ?? new JsonArray();
    static string? _code;

    static readonly string Stubs = (@"var window = globalThis; var self = globalThis;
var localStorage = { getItem: function(){ return null; }, setItem: function(){}, removeItem: function(){} }; var sessionStorage = localStorage;
var navigator = { userAgent: 'NexusShell', platform: 'Win32', maxTouchPoints: 0, language: 'en' };
var location = { pathname: '/', search: '', hash: '', href: 'https://home.example.com/', origin: 'https://home.example.com', host: 'home.example.com' };
var document = { documentElement: { dataset: {}, style: { setProperty: function(){} }, classList: { add: function(){}, remove: function(){}, toggle: function(){} } },
  addEventListener: function(){}, createElement: function(){ return { style: {} }; }, cookie: '', querySelector: function(){ return null; }, body: null };
var addEventListener = function(){}; var removeEventListener = function(){}; var matchMedia = function(){ return { matches: false, addEventListener: function(){} }; };
var setTimeout = function(){ return 0; }; var clearTimeout = function(){};
function URLSearchParams(s) { this.l = String(s || '').replace(/^\?/, '').split('&').filter(Boolean).map(function(p){ var i = p.indexOf('='); return [decodeURIComponent(i < 0 ? p : p.slice(0, i)), i < 0 ? '' : decodeURIComponent(p.slice(i + 1).replace(/\+/g, ' '))]; }); }
URLSearchParams.prototype.get = function(k){ var f = this.l.filter(function(p){ return p[0] === k; }); return f.length ? f[0][1] : null; }; URLSearchParams.prototype.has = function(k){ return this.get(k) !== null; };
URLSearchParams.prototype[Symbol.iterator] = function(){ return this.l[Symbol.iterator](); };").Replace("https://home.example.com", Env.Dashboard).Replace("home.example.com", new Uri(Env.Dashboard).Authority);

    public static async Task<bool> Load(int unread, int chatUnread)
    {
        if (Api.Me == null) return false;
        if (_code == null)
        {
            var bytes = await Api.Bytes("/app/shell-nav.js?v=" + Env.Version);
            if (bytes == null) { Log.W("nav.js not available"); return false; }
            _code = System.Text.Encoding.UTF8.GetString(bytes);
        }
        var meJson = Api.Me.ToJsonString();
        try
        {
            var json = await Task.Run(() =>
            {
                var eng = new Engine(o => o.TimeoutInterval(TimeSpan.FromSeconds(5)).LimitMemory(64_000_000).MaxStatements(5_000_000));
                eng.Execute(Stubs);
                eng.Execute(_code);
                var res = eng.Invoke(eng.Evaluate("NexusNav.nav"), meJson, unread, chatUnread, false).AsString(); _eng = eng;
                return res;
            });
            Icons ??= await Task.Run(() => { var eng = new Engine(o => o.TimeoutInterval(TimeSpan.FromSeconds(5)).LimitMemory(64_000_000)); eng.Execute(Stubs); eng.Execute(_code); try { return JsonNode.Parse(eng.Invoke(eng.Evaluate("NexusNav.icons")).AsString()) as JsonObject; } catch (Exception) { return null; } });
            Model = JsonNode.Parse(json) as JsonObject;
            return Model != null;
        }
        catch (Exception e) { Log.W("nav: " + e.Message); return false; }
    }
}

// Daily operations (web: pages/Daily.tsx + daily-parts.tsx): phones, safety reports and running costs.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Shell;
using Nexus.Shell.Ui;

namespace Nexus.Shell.Pages;

[Route("/operations")]
public partial class DailyPage : Live
{
    protected override string Title => "Daily operations";
    protected override string HeadIcon => "lucide:activity";
    protected override double Every => 30;

    string _tab = "", _phoneQ = "", _phoneFilter = "all", _safetyFilter = "all", _lineQ = "";
    bool _tabInit, _costsAllowed = true, _adLocked;
    List<JsonNode> _lineFailures = new();

    bool IsAdmin => Api.User.Txt("role") == "admin" || Api.User.IsOn("superadmin");

    static string StateLabel(string s) => s switch
    {
        "free" => "Free",
        "busy" => "Busy",
        "ringing" => "Ringing",
        _ => "Not signed in",
    };

    static string StateTone(string s) => s switch
    {
        "free" => "ok",
        "busy" => "crit",
        "ringing" => "warn",
        _ => "",
    };

    protected override async Task Load()
    {
        if (!_tabInit)
        {
            var raw = Q("tab");
            _tab = raw == "safety" ? "safety" : raw == "costs" ? "costs" : "phones";
            _tabInit = true;
        }

        // Probe costs permission (hide tab cleanly on 403)
        var (costsData, costsErr, costsSt) = await Api.Call("GET", "/api/daily/costs?months=6");
        if (costsSt == 403)
        {
            _costsAllowed = false;
            D["costs"] = null;
            if (_tab == "costs") _tab = "phones";
        }
        else if (costsErr == "")
        {
            _costsAllowed = true;
            D["costs"] = costsData;
        }

        var calls = new List<(string, string)>
        {
            ("phones", "/api/daily/phones"),
            ("safety", "/api/daily/safety?days=180"),
        };
        if (IsAdmin) calls.Add(("lines", "/api/phone/lines"));
        await Get(calls.ToArray());
    }

    protected override void View(U u)
    {
        u.Header("Daily operations", "Phones, safety reports and running costs.", "lucide:activity");

        var tabs = new List<(string id, string label, string? icon)>
        {
            ("phones", "Phones", "lucide:phone"),
            ("safety", "Safety", "lucide:hard-hat"),
        };
        if (_costsAllowed) tabs.Add(("costs", "Costs", "lucide:coins"));
        u.Tabs(_tab, t => { _tab = t; Redraw(); }, tabs.ToArray());

        if (_tab == "safety") { ViewSafety(u); return; }
        if (_tab == "costs" && _costsAllowed) { ViewCosts(u); return; }
        ViewPhones(u);
    }

    void ViewPhones(U u)
    {
        var d = D.GetValueOrDefault("phones");
        if (d == null)
        {
            u.Panel("", "", p => p.Empty("Could not load phones", "", "lucide:triangle-alert",
                U.Small("Try again", () => _ = Reload(), "lucide:refresh-cw")));
            return;
        }

        var items = d.Rows("items");
        var counts = d["counts"];
        bool allOffline = items.Count > 0 && items.All(p => p.Txt("state") == "offline");

        // Browser WebRTC softphone is not embedded natively; calling opens in the browser.
        u.Note("Browser calling is available in the web app.", "info",
            U.Small("Open in the browser", () => OpenWeb("/operations?tab=phones"), "lucide:external-link"));

        if (allOffline)
            u.Note("No phone is signed in to the phone system right now.", "info");

        var chipItems = new (string id, string label)[]
        {
            ("all", $"All ({items.Count})"),
            ("free", $"Free ({counts.Num("free")})"),
            ("busy", $"Busy ({counts.Num("busy")})"),
            ("ringing", $"Ringing ({counts.Num("ringing")})"),
            ("offline", $"Not signed in ({counts.Num("offline")})"),
        };

        var pSearch = u.Search("do-pq", "Search name, ext, department…", _phoneQ, s => { _phoneQ = s; Redraw(); }, 180, 0.1);
        pSearch.SizeFlagsHorizontal = Godot.Control.SizeFlags.ExpandFill;
        var modeToggle = Parts.Seg(new (string id, string label, string? icon)[]
        {
            ("cards", "Cards", "lucide:layout-grid"),
            ("list", "List", "lucide:list"),
        }, U.Mode("daily-phones", "cards"), m => { Local.Set("view-daily-phones", m); Redraw(); });
        u.Bar(pSearch, modeToggle);
        u.Add(U.Chips(_phoneFilter, f => { _phoneFilter = f; Redraw(); }, chipItems));

        var term = _phoneQ.Trim().ToLowerInvariant();
        var filtered = items.Where(p =>
        {
            if (_phoneFilter != "all" && p.Txt("state") != _phoneFilter) return false;
            if (term == "") return true;
            return $"{p.Txt("name")} {p.Txt("ext")} {p.Txt("username")} {p.Txt("title")} {p.Txt("department")}".ToLowerInvariant().Contains(term);
        }).ToList();

        if (filtered.Count == 0)
        {
            u.Panel("", "", p => p.Empty("No phones match your filter.", "", "lucide:phone"));
        }
        else if (U.Mode("daily-phones", "cards") == "cards")
        {
            u.Grid(250, filtered.Select(p =>
            {
                var st = p.Txt("state");
                var ext = p.Txt("ext");
                var who = p.Txt("name") is { Length: > 0 } n ? n : p.Txt("username") is { Length: > 0 } un ? un : $"Ext {ext}";
                var sub = Fmt.Join(p.Txt("title"), p.Txt("department"));
                bool mine = p.IsOn("mine");
                return u.Card(c =>
                {
                    c.Bar(U.T(who, 14, 650).Ellipsis(), U.Badge(StateLabel(st), StateTone(st)));
                    c.Faint(sub != "" ? sub : "—");
                    c.Bar(U.T($"Ext {ext}", 12.5f, 600),
                        mine ? U.Badge("You", "info") : U.Small("Call", () => OpenWeb("/operations?tab=phones"), "lucide:phone-call", "primary"));
                });
            }));
        }
        else
        {
            u.Items(filtered, (i, p) =>
            {
                var st = p.Txt("state");
                var ext = p.Txt("ext");
                var who = p.Txt("name") is { Length: > 0 } n ? n : p.Txt("username") is { Length: > 0 } un ? un : $"Ext {ext}";
                var sub = Fmt.Join(p.Txt("title"), p.Txt("department"));
                bool mine = p.IsOn("mine");
                i.Item(who, sub != "" ? sub : "—", U.Badge(ext), null,
                    U.Badge(StateLabel(st), StateTone(st)),
                    mine ? U.Badge("You", "info") : U.Small("Call", () => OpenWeb("/operations?tab=phones"), "lucide:phone-call", "primary"));
            });
        }

        if (IsAdmin) ViewPhoneLinesAdmin(u);
    }
}

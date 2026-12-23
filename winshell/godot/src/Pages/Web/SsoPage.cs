// Single sign-on overview (web: pages/Sso.tsx): Authentik status, app usage, accounts, sources, failures and recent activity.
using System;
using System.Linq;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Ui;

namespace Nexus.Shell.Pages;

[Route("/sso", Area = "feature:estate")]
public partial class SsoPage : Live
{
    protected override string Title => "Single sign-on"; protected override string HeadIcon => "lucide:key"; protected override double Every => 30;
    protected override Task Load() => Get("d", "/api/sso/overview");

    static string Tone(string a) => a is "login_failed" or "suspicious_request" or "system_exception" or "configuration_error" ? "crit"
        : a is "login" or "authorize_application" ? "ok" : "";

    protected override void View(U u)
    {
        var d = D["d"];
        var k = d?["kpi"]; var ev = d?["events24"];
        var apps = d.Rows("apps"); var sources = d.Rows("sources"); var behind = d.Rows("behind"); var own = d.Rows("own"); var recent = d.Rows("recent");
        var fails7 = d.List("fails7").OfType<JsonArray>().Where(a => a.Count >= 2).Select(a => (name: a[0]?.ToString() ?? "", count: a[1]?.ToString() ?? "0")).ToList();
        double max = Math.Max(1, apps.Count == 0 ? 1 : apps.Max(a => a.Dbl("opens7")));
        var ldap = sources.FirstOrDefault(s => Regex.IsMatch(s.Txt("kind"), "ldap", RegexOptions.IgnoreCase));
        var ver = d.Txt("version"); bool outdated = d.IsOn("outdated");

        u.Header("Single sign-on", $"single sign-on {ver}{(outdated ? " — an update is available" : " — up to date")}. Who signs in, to what, and what failed.", "lucide:key",
            U.Btn("Open SSO admin", () => Native.Launch.External(Env.App("sso") + "/if/admin/"), "lucide:external-link"));

        var kpiGrid = new AutoGrid(170, 10);
        kpiGrid.AddChild(TintedKpi("People signed in, last 24 h", $"{k.Num("d1")}", "", ""));
        kpiGrid.AddChild(TintedKpi($"Last 7 days · {k.Num("d30")} in 30 days", $"{k.Num("d7")}", "", ""));
        kpiGrid.AddChild(TintedKpi("Failed sign-ins, last 24 h", $"{ev.Num("failed")}", "", ev.Num("failed") > 0 ? "crit" : "ok"));
        kpiGrid.AddChild(TintedKpi("Apps opened today", $"{ev.Num("apps")}", "", ""));
        u.Add(kpiGrid);

        u.Cols(new[] { 1.25f, 1f }, left =>
        {
            left.Panel("Applications", "opened in the last 7 days", p =>
            {
                if (apps.Count == 0) { p.EmptyBox("No applications."); return; }
                foreach (var a in apps)
                {
                    int n = a.Num("opens7");
                    var lbl = $"{a.Txt("name")} — {a.Txt("provider")}{(a.IsOn("linked") ? "" : " · not linked to an app")}";
                    p.Progress(lbl, n > 0 ? Math.Max(6, n / max * 100) : 0, $"{n}", "accent");
                }
            });
        }, right =>
        {
            int users = k.Num("users"), active = k.Num("active"), never = k.Num("never");
            right.Panel("People", $"{users} accounts", p =>
            {
                var ppl = new AutoGrid(96, 8);
                foreach (var (lbl, val, tone) in new[] { ("active", $"{active}", "ok"), ("disabled", $"{users - active}", ""), ("never signed in through SSO", $"{never}", "") })
                {
                    var tc = U.Tone(tone);
                    var bv = K.V(2);
                    var vLbl = K.Text(val, 24, tc ?? P.Text, 700);
                    vLbl.HorizontalAlignment = Godot.HorizontalAlignment.Center;
                    var lLbl = U.Wrap(lbl, 11.5f, P.Muted);
                    lLbl.HorizontalAlignment = Godot.HorizontalAlignment.Center;
                    bv.AddChild(vLbl);
                    bv.AddChild(lLbl);
                    var bx = K.Box(tc is Godot.Color c ? Tokens.Mix(P.CardSoft, c, 0.1f) : P.CardSoft, 16, tc is Godot.Color b ? Tokens.With(b, 0.35f) : P.Line, 1, 6, 10);
                    ppl.AddChild(K.Panel(bx, bv));
                }
                p.Add(ppl);
                p.Faint("Accounts come from the company directory. Many people only use apps that sign in by themselves (Windows PCs), so \"never signed in\" is normal.");
            });

            right.Panel("Sources", "where accounts come from", p =>
            {
                p.Items(sources, (i, s) =>
                {
                    var synced = s.Txt("synced"); bool enabled = s.IsOn("enabled");
                    var sub = Fmt.Join(s.Txt("kind"), synced != "" ? "synced " + Fmt.Ago(synced) : "");
                    var rightTxt = s.Txt("sync") == "running" ? "syncing…" : enabled ? "on" : "off";
                    i.Item(s.Txt("name"), sub, U.Dot(enabled ? "ok" : "crit", 9), null, U.Badge(rightTxt, enabled ? "ok" : ""));
                }, "No sources.");
                if (ldap != null && ldap.Txt("synced") == "") p.Note("The directory has not synced yet.", "crit");
            });

            right.Panel("Failed sign-ins", "last 7 days", p =>
            {
                if (fails7.Count == 0) p.Faint("None — nothing to worry about.");
                else p.Row(fails7.Select(f => U.Badge($"{f.name} {f.count}×", "crit")).ToArray());
            });
        });

        u.Panel("How each app signs people in", $"{apps.Count} apps use SSO directly", p =>
        {
            p.Cols(new[] { 1f, 1f, 1f }, c1 =>
            {
                c1.Add(K.Text("SINGLE SIGN-ON (ABOVE)", 11.5f, P.Muted, 700));
                c1.Faint("Every application in the list on this page signs in through single sign-on — OpenID Connect, SAML or a forward-auth proxy. One account, one password, switched off centrally.");
            }, c2 =>
            {
                c2.Add(K.Text("BEHIND THE DASHBOARD", 11.5f, P.Muted, 700));
                c2.Items(behind, (i, x) => i.Item(x.Txt("name"), x.Txt("how")), "None.");
            }, c3 =>
            {
                c3.Add(K.Text("OWN LOGIN ONLY", 11.5f, P.Muted, 700));
                c3.Items(own, (i, x) => i.Item(x.Txt("name"), x.Txt("how")), "None.");
            });
        });

        u.Panel("Recent activity", "latest 40 events", p => p.Items(recent, (i, e) =>
        {
            var app = e.Txt("app"); var ip = e.Txt("ip").Replace("::ffff:", "");
            var title = e.Txt("action") + (app != "" ? " — " + app : "");
            var sub = Fmt.Join(e.Txt("user", "system"), ip);
            i.Item(title, sub, U.Dot(Tone(e.Txt("raw")) == "crit" ? "crit" : "ok", 9), null, U.M(Fmt.Ago(e.Txt("t")), 12));
        }, "No recent activity."));
    }

    static Godot.Control TintedKpi(string label, string value, string small, string tone)
    {
        var tc = U.Tone(tone);
        var v = K.V(2);
        v.AddChild(K.Text(value, 26, tc ?? P.Text, 800));
        v.AddChild(K.Text(label, 12.5f, P.Muted));
        if (small != "") v.AddChild(K.Text(small, 11.5f, P.Muted));
        var box = K.Box(tc is Godot.Color c ? Tokens.Mix(P.Card, c, 0.08f) : P.Card, 18, tc is Godot.Color b ? Tokens.With(b, 0.45f) : P.Line, 1, 16, 12);
        return K.Panel(box, v);
    }
}

// Remote desktops / ERP (web: pages/Hubs.tsx): browser launch or .rdp file downloads per ERP site.
using System.Linq;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Pages;

[Route("/erp")]
public partial class ErpPage : Live
{
    protected override string Title => "Remote desktops";
    protected override string HeadIcon => "lucide:monitor";
    protected override Task Load() => Get("d", "/api/erp/catalog");

    protected override void View(U u)
    {
        u.Header("Remote desktops", "Your ERP in the browser, or as a file for Windows Remote Desktop · each one asks for your ERP Windows password", "lucide:monitor");

        var sites = D.GetValueOrDefault("d").Rows("sites");
        if (sites.Count == 0)
        {
            u.Panel("", "", p => p.Empty("No ERP server is assigned to your account. Ask IT if you need one.", "", "lucide:monitor"));
            return;
        }

        u.Grid(420, sites.Select(s =>
        {
            var skey = s.Txt("key");
            var conn = s.Txt("conn");
            var apps = s.Rows("apps");
            if (apps.Count == 0)
            {
                apps.Add(new JsonObject { ["key"] = "", ["label"] = $"{conn} desktop", ["alias"] = "Full desktop" });
            }

            return u.PanelOf(s.Txt("label"), $"{conn} · {s.Txt("host")}", p =>
            {
                p.Grid(280, apps.Select(a => p.Card(c =>
                {
                    var akey = a.Txt("key");
                    var alabel = a.Txt("label");
                    var h = K.H(10);
                    h.AddChild(U.IconTile("lucide:monitor", Tokens.Hex("#30d158"), Tokens.Hex("#00a86b"), 42, 12, 20));
                    var tv = K.V(1);
                    tv.SizeFlagsHorizontal = SizeFlags.ExpandFill;
                    tv.AddChild(U.T(alabel, 14, 650).Ellipsis());
                    tv.AddChild(U.M(a.Txt("alias"), 12).Ellipsis());
                    h.AddChild(tv);
                    c.Add(h);

                    // Embedded remote desktop session opens in the browser.
                    var webPath = $"/api/erp/web?site={skey}" + (akey != "" ? $"&app={akey}" : "");
                    if (akey != "")
                    {
                        c.Row(
                            U.Primary("Open in the browser", () => OpenWeb(webPath), "lucide:play"),
                            U.Small(".rdp — office", () => _ = Download($"/api/erp/rdp?site={skey}&app={akey}&variant=office", $"{skey}-{akey}-office.rdp"), "lucide:download"),
                            U.Small(".rdp — outside", () => _ = Download($"/api/erp/rdp?site={skey}&app={akey}&variant=remote", $"{skey}-{akey}-remote.rdp"), "lucide:download")
                        );
                    }
                    else
                    {
                        c.Row(
                            U.Primary("Open in the browser", () => OpenWeb(webPath), "lucide:play"),
                            U.Small(".rdp file", () => _ = Download($"/api/erp/rdp?site={skey}", $"{skey}.rdp"), "lucide:download")
                        );
                    }
                })));
            });
        }));

        u.Faint("Printers, drives, USB and the clipboard work in the .rdp files. In the browser, files go through the \"Transfer\" drive and printing makes a PDF.");
    }
}

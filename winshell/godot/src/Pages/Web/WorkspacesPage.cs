// Workspaces (web: pages/Workspaces.tsx): remote browser or desktop running on the server (Kasm).
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Ui;

namespace Nexus.Shell.Pages;

[Route("/workspaces")]
public partial class WorkspacesPage : Live
{
    static string KasmUrl => Env.App("kasm") + "/";

    protected override string Title => "Workspaces";
    protected override string HeadIcon => "lucide:monitor";

    bool _forbidden;

    protected override async Task Load()
    {
        _forbidden = false;
        var (d, err, st) = await Api.Call("GET", "/api/hub/workspaces");
        if (st == 403)
        {
            _forbidden = true;
            D["d"] = null;
            return;
        }
        if (err != "")
        {
            if (!Loaded && Err == "") Err = err;
            return;
        }
        D["d"] = d;
    }

    static string FormatSpec(double? cores, double? memoryGb)
    {
        var parts = new List<string>();
        if (cores != null && double.IsFinite(cores.Value))
            parts.Add($"{cores.Value:0.##} {(cores.Value == 1 ? "core" : "cores")}");
        if (memoryGb != null && double.IsFinite(memoryGb.Value))
            parts.Add($"{memoryGb.Value:0.##} GB");
        return parts.Count > 0 ? string.Join(", ", parts) : "—";
    }

    protected override void View(U u)
    {
        var d = D.GetValueOrDefault("d");
        int installed = d.Num("installed");

        u.Header("Workspaces", "A browser or a desktop that runs on the server, not on your computer", "lucide:monitor",
            !_forbidden && d != null && installed > 0
                ? U.Primary("Open", () => Native.Launch.External(KasmUrl), "lucide:external-link")
                : null);

        if (_forbidden)
        {
            u.Panel("", "", p => p.Empty("Workspaces are for IT.", "", "lucide:lock"));
            return;
        }

        if (d == null)
        {
            u.Empty("Could not load workspaces", "", "lucide:monitor",
                U.Small("Retry", () => _ = Reload(), "lucide:refresh-cw"));
            return;
        }

        if (installed == 0)
        {
            var manageUrl = d.Txt("manage");
            bool isExt = manageUrl.StartsWith("https://") || manageUrl.StartsWith("http://");
            u.Panel("", "", p => p.Empty(
                "No workspaces installed yet",
                "IT chooses which ones to install: each needs several GB on the server.",
                "lucide:monitor",
                manageUrl != ""
                    ? U.Small("Open the workspace console",
                        () => { if (isExt) Native.Launch.External(manageUrl); else Go?.Invoke(manageUrl); },
                        isExt ? "lucide:external-link" : "lucide:arrow-right")
                    : null));
            return;
        }

        var items = d.Rows("items");
        u.Grid(280, items.Select(item => u.Card(c =>
        {
            var h = K.H(10);
            h.AddChild(Icons.Rect("lucide:monitor", 18, P.Accent).Center());
            h.AddChild(U.T(item.Txt("name"), 15, 650).Ellipsis());
            c.Add(h);
            c.Text(item.Txt("text", "—"), 13.5f);
            double? cores = item?["cores"] != null ? item.Dbl("cores") : null;
            double? mem = item?["memory_gb"] != null ? item.Dbl("memory_gb") : null;
            c.Faint(FormatSpec(cores, mem));
            c.Add(U.Small("Open", () => Native.Launch.External(KasmUrl), "lucide:external-link"));
        })));
    }
}

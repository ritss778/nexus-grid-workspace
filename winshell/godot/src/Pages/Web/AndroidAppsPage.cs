// Android apps (web: pages/AndroidApps.tsx): only available inside the NEXUS-GRID Android app launcher WebView.
using System.Threading.Tasks;
using Nexus.Shell.Ui;

namespace Nexus.Shell.Pages;

[Route("/android")]
public partial class AndroidAppsPage : Live
{
    protected override string Title => "Android apps";
    protected override string HeadIcon => "lucide:smartphone";

    protected override Task Load() => Task.CompletedTask;

    protected override void View(U u)
    {
        u.Header("Android apps", "Apps on this device", "lucide:smartphone");
        u.Empty("KILO-Workspace required",
            "Open the dashboard in the KILO-Workspace app on an Android phone or tablet to see and open its apps here.",
            "lucide:smartphone",
            U.Btn("Open in the browser", () => OpenWeb("/android"), "lucide:external-link"));
    }
}

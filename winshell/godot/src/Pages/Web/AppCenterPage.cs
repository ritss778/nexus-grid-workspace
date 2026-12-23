// Apps (web: pages/AppCenter.tsx): the Launcher shown as a page, every page, app and console this person may open.
using Nexus.Shell.Shell;

namespace Nexus.Shell.Pages;

[Route("/appcenter")]
[Route("/t/apps")]
public partial class AppCenterPage : Live
{
    protected override string Title => "Apps"; protected override string HeadIcon => "lucide:layout-grid"; public override bool Fills => true;
    LauncherSheet? _l;
    protected override Task Load() => Task.CompletedTask;
    protected override void View(U u) { _l = new LauncherSheet(true) { Go = p => Go?.Invoke(p), SizeFlagsVertical = Godot.Control.SizeFlags.ExpandFill }; u.Add(_l); }
}

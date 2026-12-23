// Onboarding for HR and IT (web: pages/Onboarding.tsx, pages/joiners.tsx).
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Ui;

namespace Nexus.Shell.Pages;

[Route("/onboarding", Hr = true, Area = "feature:estate")]
public partial class OnboardingPage : Live
{
    protected override string Title => "Onboarding";
    protected override string HeadIcon => "user-plus";
    protected override double Every => 20;

    bool CanAccounts => Api.User.IsOn("hr") || Api.User.IsOn("superadmin") || Api.User.Txt("role") == "admin";
    bool AccountsAllowed => Api.User.IsOn("hr") || Api.Can("feature:estate") || (Api.Me?["consoles"] as JsonObject)?.Count > 0;

    string _tab = "";
    bool _joinersDenied;

    protected override async Task Load()
    {
        if (_tab == "")
        {
            var t = Q("tab");
            bool hasOther = Path.Contains('?') && Path[(Path.IndexOf('?') + 1)..].Split('&').Any(kv =>
            {
                var k = kv.Split('=', 2)[0];
                return k != "" && k != "tab" && k != "joiner";
            });
            _tab = !_joinersDenied && CanAccounts && (t == "accounts" || (t == "" && hasOther)) ? "accounts" : "joiners";
        }
        var tasks = new List<Task>();
        if (!_joinersDenied) tasks.Add(LoadJoiners());
        if (AccountsAllowed) tasks.Add(LoadAccounts());
        await Task.WhenAll(tasks);
    }

    protected override void View(U u)
    {
        if (_joinersDenied)
        {
            ViewAccounts(u, embedded: false);
            return;
        }
        u.Header("Onboarding", "New joiners — invite, review, approve; the account, mailbox and access are set up automatically", "user-plus");
        if (CanAccounts)
        {
            u.Tabs(_tab, t => { _tab = t; Redraw(); },
                ("joiners", "New joiners", "users"),
                ("accounts", "Accounts and forms", "file-text"));
        }
        if (_tab == "joiners" || !CanAccounts) ViewJoiners(u);
        else ViewAccounts(u, embedded: true);
    }
}

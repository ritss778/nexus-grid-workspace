// Active Directory tools (web: consoles/ADTools.tsx): UserWizard, GpoManager (7 tabs), PasswordReset, AdAdvanced & AttrEditor.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Security.Cryptography;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Shell;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Pages;

public partial class ConsolePage
{
    static string GenPw()
    {
        const string a = "ABCDEFGHJKLMNPQRSTUVWXYZ", b = "abcdefghijkmnpqrstuvwxyz", c = "23456789", d = "!@#$%*-_+?";
        static char Pick(string s) => s[System.Security.Cryptography.RandomNumberGenerator.GetInt32(s.Length)];
        var chars = new[] { Pick(a), Pick(a), Pick(b), Pick(b), Pick(b), Pick(b), Pick(c), Pick(c), Pick(d), Pick(b), Pick(a), Pick(c), Pick(b), Pick(d) };
        for (int i = chars.Length - 1; i > 0; i--) { int j = System.Security.Cryptography.RandomNumberGenerator.GetInt32(i + 1); (chars[i], chars[j]) = (chars[j], chars[i]); }
        return new string(chars);
    }

    static int PwStrength(string p)
    {
        int s = 0;
        if (p.Length >= 8) s++;
        if (p.Length >= 12) s++;
        if (Regex.IsMatch(p, "[A-Z]") && Regex.IsMatch(p, "[a-z]")) s++;
        if (Regex.IsMatch(p, @"\d")) s++;
        if (Regex.IsMatch(p, "[^A-Za-z0-9]")) s++;
        return s;
    }

    // ---- Password reset modal ----
    void OpenPasswordReset(JsonNode user, Action onDone)
    {
        var name = user.Txt("display") != "" ? user.Txt("display") : user.Txt("name");
        var pw = GenPw();
        var state = new JsonObject { ["pw"] = pw, ["must"] = true, ["unlock"] = true };
        bool done = false;
        Action redraw = () => { };

        redraw = Drawer($"Reset password · {name}", user.Txt("sam"), du =>
        {
            if (done)
            {
                du.Note($"The password of {name} ({user.Txt("sam")}) was reset{(state.IsOn("unlock") ? " and the account unlocked" : "")}.{(state.IsOn("must") ? " They must choose a new one at their next sign-in." : "")}", "ok");
                du.Mono(state.Txt("pw"));
                du.Faint("Give it to them in person or by phone — not by e-mail. It isn't stored anywhere.");
                du.Row(U.Btn("Copy password", () => Copy(state.Txt("pw"), "Password copied"), "lucide:copy"), U.Primary("Done", () => CloseDrawer()));
                return;
            }
            var cur = state.Txt("pw");
            var s = PwStrength(cur);
            du.Kv(("User", name), ("Sign-in", user.Txt("sam")), ("Status", user.IsOn("locked") ? "Locked" : user.IsOn("disabled") ? "Disabled" : "Active"));
            du.Fields(state, F.Text("pw", "New password", cur).Req());
            du.Progress($"Strength ({s}/5)", s * 20, "", s < 3 ? "crit" : s < 4 ? "warn" : "ok");
            du.Row(
                U.Small("Generate", () => { state["pw"] = GenPw(); redraw(); }, "lucide:refresh-cw"),
                U.Small("Copy", () => Copy(state.Txt("pw"), "Password copied"), "lucide:copy"));
            du.Faint("Domain policy: at least 12 characters with upper case, lower case, a digit and a symbol; not one of the last 24.");
            du.Fields(state,
                F.Check("must", "User must change the password at next sign-in", state.IsOn("must")),
                F.Check("unlock", $"Unlock the account{(user.IsOn("locked") ? " (it is locked now)" : "")}", state.IsOn("unlock")));
            du.Row(U.Btn("Cancel", () => CloseDrawer()), U.Primary("Reset password", async () =>
            {
                var np = state.Txt("pw");
                if (np.Length < 8) { Overlay.I.Toast("Password is too short.", true); return; }
                var (_, err) = await ConsoleCall("POST", "user/password", new JsonObject { ["dn"] = user.Txt("dn"), ["password"] = np, ["mustChange"] = state.IsOn("must"), ["unlock"] = state.IsOn("unlock") });
                if (err != "") { Overlay.I.Toast(err, true); return; }
                done = true; onDone(); redraw();
            }, "lucide:key"));
        }, 520);
    }

    // ---- New user 5-step wizard ----
    void OpenUserWizard(string startOu, Action onDone)
    {
        var steps = new[] { "Person", "Organisation", "Account", "Groups & Linux", "Review" };
        int step = 0;
        var f = new JsonObject
        {
            ["givenName"] = "", ["sn"] = "", ["displayName"] = "", ["sam"] = "", ["mail"] = "",
            ["title"] = "", ["department"] = "", ["company"] = "your organisation", ["physicalDeliveryOfficeName"] = "",
            ["telephoneNumber"] = "", ["employeeID"] = "", ["description"] = "",
            ["ou"] = startOu, ["password"] = GenPw(), ["mustChange"] = true, ["neverExpires"] = false, ["enabled"] = true,
            ["groups"] = new JsonArray(),
            ["linux_enabled"] = false, ["linux_uid"] = "", ["linux_gid"] = "", ["linux_home"] = "", ["linux_shell"] = "/bin/bash",
        };
        List<(string id, string label)> ous = new(), groups = new(), lgroups = new();
        bool loadedOus = false, loadedGroups = false;
        Action redraw = () => { };

        async Task LoadLookups()
        {
            var (t, te) = await ConsoleCall("GET", "tree");
            if (te == "")
            {
                ous = new() { (t.Txt("root"), "Domain root") };
                ous.AddRange(t.Rows("nodes").Where(n => IsOuKind(n.Txt("kind"))).Select(n => (n.Txt("dn"), OuPath(n.Txt("dn")))));
            }
            loadedOus = true; redraw();
            var (gr, ge) = await ConsoleCall("GET", "list?kind=group&sub=1");
            if (ge == "") groups = gr.Rows("items").Select(g => (g.Txt("dn"), g.Txt("name"))).ToList();
            loadedGroups = true; redraw();
        }
        async Task LoadLinux()
        {
            if (lgroups.Count > 0) return;
            var (lg, lge) = await ConsoleCall("GET", "linuxgroups");
            if (lge == "" && lg is JsonArray arr) lgroups = arr.Where(x => x != null).Select(x => (x.Txt("gid"), $"{x.Txt("name")} ({x.Txt("gid")})")).ToList();
            var (nx, nxe) = await ConsoleCall("GET", "nextids");
            if (nxe == "") { if (f.Txt("linux_uid") == "") f["linux_uid"] = nx.Txt("uid"); if (f.Txt("linux_home") == "") f["linux_home"] = $"/home/{f.Txt("sam")}"; }
            redraw();
        }
        static string AutoSam(string g, string s)
        {
            var raw = (g != "" && s != "" ? $"{g[0]}{s}" : g + s).ToLowerInvariant();
            raw = Regex.Replace(raw, "[^a-z0-9._-]", "");
            return raw.Length > 20 ? raw[..20] : raw;
        }

        redraw = Drawer("New user", "Active Directory wizard", du =>
        {
            du.Steps(step, steps);
            if (step == 0)
            {
                du.Fields(f,
                    F.Row(F.Text("givenName", "First name").Req(), F.Text("sn", "Last name").Req()),
                    F.Row(F.Text("displayName", "Display name", f.Txt("displayName"), $"{f.Txt("givenName")} {f.Txt("sn")}".Trim()), F.Text("sam", "Username (sign-in)").Req()),
                    F.Row(F.Text("mail", "E-mail", f.Txt("mail"), f.Txt("sam") != "" ? $"{f.Txt("sam")}@example.com" : ""), F.Text("telephoneNumber", "Phone")));
                du.Row(U.Small("Suggest username", () => { f["sam"] = AutoSam(f.Txt("givenName"), f.Txt("sn")); redraw(); }));
            }
            else if (step == 1)
            {
                if (!loadedOus) du.Faint("Loading folders…");
                du.Fields(f,
                    F.Select("ou", "Folder (OU)", new[] { ("", "— pick a folder —") }.Concat(ous), f.Txt("ou")).Req(),
                    F.Row(F.Text("title", "Job title"), F.Text("department", "Department")),
                    F.Row(F.Text("company", "Company"), F.Text("physicalDeliveryOfficeName", "Office")),
                    F.Row(F.Text("employeeID", "Employee ID"), F.Text("description", "Description")));
            }
            else if (step == 2)
            {
                var pw = f.Txt("password");
                var s = PwStrength(pw);
                du.Fields(f, F.Text("password", "First password").Req());
                du.Progress($"Strength ({s}/5)", s * 20, "", s < 3 ? "crit" : s < 4 ? "warn" : "ok");
                du.Row(
                    U.Small("Generate", () => { f["password"] = GenPw(); redraw(); }, "lucide:refresh-cw"),
                    U.Small("Copy", () => Copy(f.Txt("password"), "Copied"), "lucide:copy"));
                du.Faint("The domain policy decides what's accepted (Policy → Password policy).");
                du.Fields(f,
                    F.Check("enabled", "Account enabled", f.IsOn("enabled")),
                    F.Check("mustChange", "Must change password at first sign-in", f.IsOn("mustChange")),
                    F.Check("neverExpires", "Password never expires (service accounts)", f.IsOn("neverExpires")));
            }
            else if (step == 3)
            {
                if (!loadedGroups) du.Faint("Loading groups…");
                du.Fields(f,
                    F.Many("groups", "Groups", groups.Take(40), f.List("groups").Select(x => x?.ToString() ?? "")),
                    F.Check("linux_enabled", "Linux sign-in (POSIX attributes for servers and NAS)", f.IsOn("linux_enabled")));
                if (f.IsOn("linux_enabled"))
                {
                    _ = LoadLinux();
                    du.Fields(f,
                        F.Row(F.Text("linux_uid", "UID"), F.Select("linux_gid", "Primary group", new[] { ("", "— pick —") }.Concat(lgroups), f.Txt("linux_gid"))),
                        F.Row(F.Text("linux_home", "Home folder"), F.Select("linux_shell", "Shell", F.Opts("/bin/bash", "/bin/sh", "/usr/bin/zsh", "/usr/sbin/nologin"), f.Txt("linux_shell"))));
                }
            }
            else
            {
                var gNames = f.List("groups").Select(x => { var dn = x?.ToString() ?? ""; return groups.FirstOrDefault(g => g.id == dn).label ?? NameOfDn(dn); }).ToList();
                var disp = f.Txt("displayName") != "" ? f.Txt("displayName") : $"{f.Txt("givenName")} {f.Txt("sn")}".Trim();
                du.Kv(
                    ("Name", disp),
                    ("Sign-in", $"{f.Txt("sam")}@corp.example.com"),
                    ("E-mail", f.Txt("mail", "—")),
                    ("Folder", OuPath(f.Txt("ou"))),
                    ("Title", f.Txt("title", "—")),
                    ("Department", f.Txt("department", "—")),
                    ("Office", f.Txt("physicalDeliveryOfficeName", "—")),
                    ("Phone", f.Txt("telephoneNumber", "—")),
                    ("Account", $"{(f.IsOn("enabled") ? "Enabled" : "Disabled")}{(f.IsOn("mustChange") && !f.IsOn("neverExpires") ? " · changes password at first sign-in" : "")}{(f.IsOn("neverExpires") ? " · never expires" : "")}"),
                    ("Groups", gNames.Count > 0 ? string.Join(", ", gNames) : "—"),
                    ("Linux", f.IsOn("linux_enabled") ? $"uid {f.Txt("linux_uid")} · gid {f.Txt("linux_gid")} · {f.Txt("linux_shell")}" : "No"));
            }

            du.Row(
                U.Btn(step > 0 ? "Back" : "Cancel", () => { if (step > 0) { step--; redraw(); } else CloseDrawer(); }),
                step < 4 ? U.Primary("Next", () =>
                {
                    if (step == 0 && (f.Txt("givenName").Trim() == "" || f.Txt("sn").Trim() == "" || f.Txt("sam").Trim() == "")) { Overlay.I.Toast("Fill in first name, last name and username.", true); return; }
                    if (step == 1 && f.Txt("ou") == "") { Overlay.I.Toast("Pick a folder (OU).", true); return; }
                    if (step == 2 && f.Txt("password").Length < 8) { Overlay.I.Toast("Password must be at least 8 characters.", true); return; }
                    step++; redraw();
                }) : U.Primary("Create user", async () =>
                {
                    var body = new JsonObject
                    {
                        ["givenName"] = f.Txt("givenName"), ["sn"] = f.Txt("sn"),
                        ["displayName"] = f.Txt("displayName") != "" ? f.Txt("displayName") : $"{f.Txt("givenName")} {f.Txt("sn")}".Trim(),
                        ["sam"] = f.Txt("sam"), ["ou"] = f.Txt("ou"), ["password"] = f.Txt("password"),
                        ["mustChange"] = f.IsOn("mustChange"), ["neverExpires"] = f.IsOn("neverExpires"), ["enabled"] = f.IsOn("enabled"),
                        ["groups"] = f.List("groups").DeepClone(),
                    };
                    foreach (var k in new[] { "mail", "title", "department", "company", "physicalDeliveryOfficeName", "telephoneNumber", "employeeID", "description" })
                        if (f.Txt(k) != "") body[k] = f.Txt(k);
                    if (f.IsOn("linux_enabled"))
                    {
                        body["linux"] = new JsonObject
                        {
                            ["enabled"] = true,
                            ["uid"] = int.TryParse(f.Txt("linux_uid"), out var uid) ? uid : 0,
                            ["gid"] = int.TryParse(f.Txt("linux_gid"), out var gid) ? gid : 0,
                            ["home"] = f.Txt("linux_home"),
                            ["shell"] = f.Txt("linux_shell"),
                        };
                    }
                    var (_, err) = await ConsoleCall("POST", "user/create", body);
                    if (err != "") { Overlay.I.Toast(err, true); return; }
                    Overlay.I.Toast($"{body.Txt("displayName")} created");
                    CloseDrawer();
                    onDone();
                }, "lucide:user-plus"));
        }, 620);

        _ = LoadLookups();
    }

    // ---- Group Policy Manager ----
    bool _gpoLoaded;
    string _gpoErr = "", _gpoSel = "", _gpoTab = "settings", _gpoQ = "", _gpoEffDn = "", _gpoRsopQ = "", _gpoFilterWho = "";
    List<JsonNode> _gpoList = new(), _gpoQuick = new(), _gpoRsopSug = new(), _gpoFilterSug = new();
    JsonNode? _gpoDetail, _gpoFilter, _gpoEff, _gpoRsop, _gpoRsopWho;

    async Task LoadGpos()
    {
        _gpoErr = "";
        var (r, err) = await ConsoleCall("GET", "gpo/list");
        if (err != "") { _gpoErr = err; _gpoLoaded = true; Redraw(); return; }
        _gpoList = r.Rows("gpos");
        _gpoQuick = r.Rows("quick");
        if (_gpoSel == "" && _gpoList.Count > 0) _gpoSel = _gpoList[0].Txt("guid");
        _gpoLoaded = true;
        await LoadGpoDetail();
    }

    async Task LoadGpoDetail()
    {
        if (_gpoSel == "") { Redraw(); return; }
        _gpoDetail = null;
        var (d, err) = await ConsoleCall("GET", $"gpo/detail?guid={Uri.EscapeDataString(_gpoSel)}");
        _gpoDetail = err == "" ? d : new JsonObject { ["error"] = err };
        if (_gpoTab == "filter") await LoadGpoFilter();
        Redraw();
    }

    async Task LoadGpoFilter()
    {
        if (_gpoSel == "") return;
        var (r, err) = await ConsoleCall("GET", $"gpo/filter?guid={Uri.EscapeDataString(_gpoSel)}");
        _gpoFilter = err == "" ? r : new JsonObject { ["error"] = err };
        Redraw();
    }

    void DrawGpo(U u)
    {
        if (!_gpoLoaded) { _gpoLoaded = true; _ = LoadGpos(); u.Faint("Loading policies…"); return; }
        if (_gpoErr != "") { u.Empty("Could not load policies", _gpoErr, "lucide:triangle-alert", U.Small("Retry", () => { _gpoLoaded = false; Redraw(); })); return; }
        bool can = _lvl is "modify" or "full";
        var shown = _gpoList.Where(x => _gpoQ == "" || x.Txt("name").Contains(_gpoQ, StringComparison.OrdinalIgnoreCase)).ToList();
        var g = _gpoList.FirstOrDefault(x => x.Txt("guid") == _gpoSel);

        u.Cols(new[] { 1f, 2.5f }, left =>
        {
            left.Panel("Group Policies", $"{_gpoList.Count}", p =>
            {
                p.Row(p.Search("gq", "Find a policy…", _gpoQ, s => { _gpoQ = s; Redraw(); }, 180));
                if (can) p.Add(U.Primary("New policy", () => OpenGpoCreate(), "lucide:plus"));
                p.Scroller(480, s => s.Items(shown, (i, x) =>
                {
                    var guid = x.Txt("guid");
                    var links = x.List("links").Count;
                    var ver = x["version"] is JsonObject vo ? vo.Txt("computer") : x.Txt("version");
                    i.Item(x.Txt("name"), $"{(links > 0 ? $"Linked to {links}" : "Not linked")} · v{ver}{(x.IsOn("default") ? " · built-in" : "")}", null,
                        () => { _gpoSel = guid; _gpoTab = "settings"; _ = LoadGpoDetail(); },
                        U.Dot(x.IsOn("computer_on") ? "ok" : "", 8), U.Dot(x.IsOn("user_on") ? "info" : "", 8));
                }, "No policies."));
            });
        }, right =>
        {
            if (g == null) { right.Empty("Pick a policy."); return; }
            var guid = g.Txt("guid");
            right.Panel(g.Txt("name"), $"{guid} · changed {g.Txt("changed").Replace("T", " ")}", p =>
            {
                p.Row(
                    can ? U.Switch(g.IsOn("computer_on"), v => _ = GpoRun("gpo/status", new JsonObject { ["guid"] = guid, ["computer_on"] = v, ["user_on"] = g.IsOn("user_on") }, $"Computer settings {(v ? "on" : "off")}")) : null,
                    U.M("Computer"),
                    can ? U.Switch(g.IsOn("user_on"), v => _ = GpoRun("gpo/status", new JsonObject { ["guid"] = guid, ["computer_on"] = g.IsOn("computer_on"), ["user_on"] = v }, $"User settings {(v ? "on" : "off")}")) : null,
                    U.M("User"),
                    can ? U.Small("Duplicate", () => OpenGpoCopy(g), "lucide:copy") : null,
                    can && !g.IsOn("default") ? U.Small("Rename", () => OpenGpoRename(g), "lucide:pencil") : null,
                    can && !g.IsOn("default") ? U.Small("Delete", () => OpenGpoDelete(g), "lucide:trash", "danger") : null);
            });

            var machine = _gpoDetail?["settings"].Rows("machine") ?? new();
            var userS = _gpoDetail?["settings"].Rows("user") ?? new();
            var all = machine.Select(s => { var o = s.DeepClone() as JsonObject ?? new(); o["scope"] = "machine"; return (JsonNode)o; })
                .Concat(userS.Select(s => { var o = s.DeepClone() as JsonObject ?? new(); o["scope"] = "user"; return (JsonNode)o; })).ToList();
            bool HasQuick(JsonNode qk)
            {
                var keys = qk.List("keys");
                if (keys.Count == 0) return false;
                return keys.All(kv => kv is JsonArray a && a.Count >= 2 && all.Any(s => s.Txt("scope") == qk.Txt("scope") && s.Txt("key").Equals(a[0]?.ToString(), StringComparison.OrdinalIgnoreCase) && s.Txt("name").Equals(a[1]?.ToString(), StringComparison.OrdinalIgnoreCase)));
            }

            right.Tabs(_gpoTab, t =>
            {
                _gpoTab = t;
                if (t == "filter") _ = LoadGpoFilter();
                Redraw();
            },
                ("settings", $"Settings ({all.Count})", null),
                ("quick", $"Quick ({_gpoQuick.Count(HasQuick)})", null),
                ("links", $"Links ({g.List("links").Count})", null),
                ("filter", "Applies to", null),
                ("effective", "Effective at OU", null),
                ("rsop", "For person/PC", null),
                ("raw", $"Other files ({_gpoDetail.List("prefs").Count + _gpoDetail.List("other").Count})", null));

            if (_gpoDetail == null) { right.Faint("Loading…"); return; }
            if (_gpoDetail.Txt("error") != "") { right.Note(_gpoDetail.Txt("error"), "crit"); return; }

            if (_gpoTab == "settings")
            {
                right.Panel("Registry settings", "", p =>
                {
                    if (all.Count == 0) p.Faint("No registry settings yet — try Quick settings.");
                    else p.Table("gpo-set", all, new[]
                    {
                        new Col("Applies to", r => U.Badge(r.Txt("scope") == "machine" ? "Computer" : "User", r.Txt("scope") == "machine" ? "info" : ""), W: 100),
                        new Col("Key", r => r.Txt("key"), Flex: 2),
                        new Col("Value", r => r.Txt("name"), Weight: 600),
                        new Col("Data", r => $"{r.Txt("type")} · {(r["data"] != null ? r.Txt("data") : r.Txt("value"))}"),
                        new Col("", r => can ? U.Icon("lucide:trash", "Remove", () => Ask("Remove setting", $"Remove setting “{r.Txt("name")}”?", "Remove", () => GpoRun("gpo/setting/remove", new JsonObject { ["guid"] = guid, ["scope"] = r.Txt("scope"), ["key"] = r.Txt("key"), ["name"] = r.Txt("name") }, "Setting removed")), 26) : U.M(""), W: 44, Right: true),
                    });
                }, can ? U.Small("Add a setting", () => OpenGpoAddSetting(g), "lucide:plus") : null);
            }
            else if (_gpoTab == "quick")
            {
                right.Grid(260, _gpoQuick.Select(qk =>
                {
                    bool on = HasQuick(qk);
                    return right.Card(c =>
                    {
                        c.Bar(U.T(qk.Txt("title"), 13.5f, 650), can ? U.Switch(on, v => _ = ToggleQuickGpo(g, qk, v)) : U.Badge(on ? "On" : "Off", on ? "ok" : ""));
                        c.Faint(qk.Txt("desc"));
                        c.Row(U.Badge(qk.Txt("scope") == "user" ? "User" : "Computer"), qk["param"] != null ? U.Badge(qk["param"].Txt("label")) : null);
                    }, null, on ? "ok" : "");
                }));
            }
            else if (_gpoTab == "links")
            {
                right.Panel("Linked to", "", p =>
                {
                    var links = g.Rows("links");
                    if (links.Count == 0) { p.Faint("Not linked anywhere — it does nothing until it is linked to an OU or the domain."); return; }
                    p.Items(links, (i, l) =>
                    {
                        var ldn = l.Txt("dn");
                        i.Item(OuPath(ldn), "", Icons.Rect("lucide:folder", 14, P.Muted), null,
                            can ? U.Switch(l["enabled"] == null || l.IsOn("enabled"), v => _ = GpoRun("gpo/linkopts", new JsonObject { ["guid"] = guid, ["dn"] = ldn, ["enabled"] = v }, $"Link {(v ? "enabled" : "disabled")}")) : null,
                            U.M("Enabled"),
                            can ? U.Switch(l.IsOn("enforced"), v => _ = GpoRun("gpo/linkopts", new JsonObject { ["guid"] = guid, ["dn"] = ldn, ["enforced"] = v }, $"Enforced {(v ? "on" : "off")}")) : null,
                            U.M("Enforced"),
                            can ? U.Small("Unlink", () => Ask("Unlink policy", $"Unlink “{g.Txt("name")}” from {OuPath(ldn)}?", "Unlink", () => GpoRun("gpo/unlink", new JsonObject { ["guid"] = guid, ["dn"] = ldn }, "Unlinked")), "lucide:x") : null);
                    });
                }, can ? U.Small("Link to a folder", () => OpenGpoLink(g), "lucide:plus") : null);
            }
            else if (_gpoTab == "filter")
            {
                right.Panel("Applies to", "Security filtering — only these users, groups and computers receive the policy", p =>
                {
                    if (_gpoFilter == null) { p.Faint("Loading…"); return; }
                    if (_gpoFilter.Txt("error") != "") { p.Note(_gpoFilter.Txt("error"), "crit"); return; }
                    var list = _gpoFilter.Rows("applies_to");
                    if (list.Count == 0) p.Note("Nobody receives this policy right now.", "crit");
                    p.Items(list, (i, x) => i.Item(x.Txt("name"), x.Txt("sid"), Icons.Rect($"lucide:{(x.Txt("kind") == "group" ? "users" : x.Txt("kind") == "computer" ? "laptop" : "user")}", 14, P.Muted), null,
                        can ? U.Small("Remove", () => _ = GpoFilterChange(guid, new JsonObject { ["remove"] = x.Txt("sid") }, $"{x.Txt("name")} removed"), "lucide:x") : null));
                    if (can)
                    {
                        p.Row(p.Search("gfq", "Add a group, user or computer…", _gpoFilterWho, s => { _gpoFilterWho = s; _ = SearchGpoFilter(s); }, 260),
                            U.Primary("Add", () => { if (_gpoFilterWho.Trim() != "") _ = GpoFilterChange(guid, new JsonObject { ["add"] = _gpoFilterWho.Trim() }, $"Now applies to {_gpoFilterWho.Trim()}"); }, "lucide:plus"));
                        if (_gpoFilterSug.Count > 0) p.Items(_gpoFilterSug, (i, x) => i.Item(x.Txt("display") != "" ? x.Txt("display") : x.Txt("name"), $"{x.Txt("kind")} · {x.Txt("sam")}", null, () => { _gpoFilterWho = x.Txt("dn"); _gpoFilterSug.Clear(); Redraw(); }));
                        p.Faint("Tip: to aim a policy at one group only, add that group, then remove Authenticated Users (it keeps read access, as Windows requires).");
                    }
                });
            }
            else if (_gpoTab == "effective")
            {
                right.Panel("Show what applies at", "", p =>
                {
                    p.Row(p.Search("geff", "Enter OU distinguished name…", _gpoEffDn, s => { _gpoEffDn = s; _ = LoadGpoEffective(s); }, 320),
                        U.Small("Check", () => _ = LoadGpoEffective(_gpoEffDn)));
                    if (_gpoEffDn == "") { p.Faint("Pick a folder to see which policies apply there — the one that wins is listed first."); return; }
                    if (_gpoEff == null) { p.Faint("Loading…"); return; }
                    if (_gpoEff.Txt("error") != "") { p.Note(_gpoEff.Txt("error"), "crit"); return; }
                    p.Row(can ? U.Switch(_gpoEff.IsOn("block"), async v => { await GpoRun("gpo/block", new JsonObject { ["dn"] = _gpoEffDn, ["block"] = v }, v ? "Inheritance blocked" : "Inheritance restored"); await LoadGpoEffective(_gpoEffDn); }) : null, U.T("Block inheritance here", 13));
                    p.H("Applied here · highest priority first");
                    var eff = _gpoEff.Rows("effective");
                    p.Items(eff, (i, x) => i.Item(x.Txt("name"), $"from {OuPath(x.Txt("from") != "" ? x.Txt("from") : x.Txt("dn"))}", null, null,
                        x.IsOn("enforced") ? U.Badge("Enforced", "warn") : null, x["enabled"] != null && !x.IsOn("enabled") ? U.Badge("Link off") : null), "No policies apply here.");
                    if (_gpoEff.Txt("blocked_at") != "") p.Faint($"Inheritance is blocked at {OuPath(_gpoEff.Txt("blocked_at"))}.");
                });
            }
            else if (_gpoTab == "rsop")
            {
                right.Panel("Which policies apply to…", "", p =>
                {
                    p.Row(p.Search("grsop", "Type a person's or computer's name", _gpoRsopQ, s => { _gpoRsopQ = s; _ = SearchGpoRsop(s); }, 300));
                    if (_gpoRsopSug.Count > 0) p.Items(_gpoRsopSug, (i, x) => i.Item(x.Txt("display") != "" ? x.Txt("display") : x.Txt("name"), $"{x.Txt("sam")} · {OuPath(ParentOfDn(x.Txt("dn")))}", null, () => { _gpoRsopWho = x; _gpoRsopSug.Clear(); _gpoRsopQ = ""; _ = LoadGpoRsop(x.Txt("dn")); }));
                    if (_gpoRsopWho != null) p.H($"{(_gpoRsopWho.Txt("display") != "" ? _gpoRsopWho.Txt("display") : _gpoRsopWho.Txt("name"))}", $"in {OuPath(ParentOfDn(_gpoRsopWho.Txt("dn")))}");
                    if (_gpoRsop != null)
                    {
                        if (_gpoRsop.Txt("error") != "") p.Note(_gpoRsop.Txt("error"), "crit");
                        else p.Items(_gpoRsop.Rows("policies"), (i, x) => i.Item(x.Txt("name"), $"linked at {x.Txt("from")}", null, null,
                            x.IsOn("enforced") ? U.Badge("Enforced", "warn") : null,
                            U.Badge(x.Txt("result"), x.Txt("result").StartsWith("applies") ? "ok" : "")), "No policies reach this object.");
                    }
                });
            }
            else if (_gpoTab == "raw")
            {
                right.Panel("Other files", "", p =>
                {
                    var prefs = _gpoDetail.Rows("prefs");
                    if (prefs.Count > 0)
                    {
                        p.H("Preferences");
                        p.Table("gpo-prefs", prefs, new[] { new Col("Scope", r => U.Badge(r.Txt("scope")), W: 90), new Col("Kind", r => r.Txt("kind"), W: 110), new Col("Name", r => r.Txt("name"), Weight: 600), new Col("Detail", r => r.Txt("detail"), Flex: 2) });
                    }
                    foreach (var o in _gpoDetail.List("other")) p.Mono(o?.ToString() ?? "");
                    if (prefs.Count == 0 && _gpoDetail.List("other").Count == 0) p.Faint("Nothing else in this policy.");
                    p.Faint($"{_gpoDetail.List("files").Count} files in SYSVOL.");
                });
            }
        });
    }

    async Task<bool> GpoRun(string route, JsonObject body, string msg)
    {
        var (_, err) = await ConsoleCall("POST", route, body);
        if (err != "") { Overlay.I.Toast(err, true); return false; }
        Overlay.I.Toast(msg);
        await LoadGpos();
        return true;
    }

    async Task ToggleQuickGpo(JsonNode g, JsonNode qk, bool on)
    {
        var guid = g.Txt("guid");
        if (on)
        {
            if (qk["param"] is JsonObject prm)
            {
                Form.Open(qk.Txt("title"), new[] { F.Text("param", prm.Txt("label"), prm.Txt("default")).Req() }, "Save", async v =>
                {
                    var (_, err) = await ConsoleCall("POST", "gpo/setting", new JsonObject { ["guid"] = guid, ["quick"] = qk.Txt("id"), ["param"] = v.Txt("param") });
                    if (err != "") return err;
                    Overlay.I.Toast($"{qk.Txt("title")} — on");
                    await LoadGpos();
                    return "";
                }, 460);
            }
            else await GpoRun("gpo/setting", new JsonObject { ["guid"] = guid, ["quick"] = qk.Txt("id") }, $"{qk.Txt("title")} — on");
        }
        else
        {
            foreach (var kv in qk.List("keys"))
            {
                if (kv is JsonArray a && a.Count >= 2)
                {
                    var (_, err) = await ConsoleCall("POST", "gpo/setting/remove", new JsonObject { ["guid"] = guid, ["scope"] = qk.Txt("scope"), ["key"] = a[0]?.ToString() ?? "", ["name"] = a[1]?.ToString() ?? "" });
                    if (err != "") { Overlay.I.Toast(err, true); return; }
                }
            }
            Overlay.I.Toast($"{qk.Txt("title")} — off");
            await LoadGpos();
        }
    }

    async Task GpoFilterChange(string guid, JsonObject body, string msg)
    {
        body["guid"] = guid;
        var (r, err) = await ConsoleCall("POST", "gpo/filter", body);
        if (err != "") { Overlay.I.Toast(err, true); return; }
        _gpoFilter = r; _gpoFilterWho = ""; _gpoFilterSug.Clear();
        Overlay.I.Toast(msg);
        Redraw();
    }

    async Task SearchGpoFilter(string q)
    {
        if (q.Trim().Length < 2) { _gpoFilterSug.Clear(); Redraw(); return; }
        var (d, err) = await ConsoleCall("GET", $"list?q={Uri.EscapeDataString(q.Trim())}&sub=1");
        if (err == "") _gpoFilterSug = d.Rows("items").Where(x => x.Txt("kind") is "group" or "user" or "computer").Take(8).ToList();
        Redraw();
    }

    async Task SearchGpoRsop(string q)
    {
        if (q.Trim().Length < 2) { _gpoRsopSug.Clear(); Redraw(); return; }
        var (d, err) = await ConsoleCall("GET", $"list?q={Uri.EscapeDataString(q.Trim())}&sub=1");
        if (err == "") _gpoRsopSug = d.Rows("items").Where(x => x.Txt("kind") is "user" or "computer").Take(8).ToList();
        Redraw();
    }

    async Task LoadGpoEffective(string dn)
    {
        if (dn.Trim() == "") { _gpoEff = null; Redraw(); return; }
        var (d, err) = await ConsoleCall("GET", $"gpo/ou?dn={Uri.EscapeDataString(dn.Trim())}");
        _gpoEff = err == "" ? d : new JsonObject { ["error"] = err };
        Redraw();
    }

    async Task LoadGpoRsop(string dn)
    {
        var (d, err) = await ConsoleCall("GET", $"gpo/rsop?dn={Uri.EscapeDataString(dn)}");
        _gpoRsop = err == "" ? d : new JsonObject { ["error"] = err };
        Redraw();
    }

    void OpenGpoCreate() => Form.Open("New policy", new[] { F.Text("name", "Name").Req(), F.Text("link", "Link it to (OU DN, optional)") }, "Save", async v =>
    {
        var b = new JsonObject { ["name"] = v.Txt("name") };
        if (v.Txt("link").Trim() != "") b["link"] = v.Txt("link").Trim();
        return await GpoRun("gpo/create", b, "Policy created") ? "" : "Could not create policy.";
    }, 480);

    void OpenGpoCopy(JsonNode g) => Form.Open("Duplicate policy", new[]
    {
        F.Info("Copies the registry (Administrative Template) settings and the on/off state. The copy isn't linked anywhere until you link it."),
        F.Text("name", "Name", $"{g.Txt("name")} (copy)").Req(),
    }, "Save", async v => await GpoRun("gpo/copy", new JsonObject { ["guid"] = g.Txt("guid"), ["name"] = v.Txt("name") }, "Duplicated — settings copied; link it where it should apply") ? "" : "Could not duplicate policy.", 480);

    void OpenGpoRename(JsonNode g) => Form.Open("Rename policy", new[] { F.Text("name", "Name", g.Txt("name")).Req() }, "Save",
        async v => await GpoRun("gpo/rename", new JsonObject { ["guid"] = g.Txt("guid"), ["name"] = v.Txt("name") }, "Renamed") ? "" : "Could not rename policy.", 460);

    void OpenGpoDelete(JsonNode g) => Form.Open("Delete policy", new[]
    {
        F.Info($"Deleting removes {g.Txt("name")} and all its links. Type its name to confirm."),
        F.Text("confirm", "Policy name").Req(),
    }, "Delete", async v =>
    {
        if (v.Txt("confirm") != g.Txt("name")) return "Name does not match.";
        return await GpoRun("gpo/delete", new JsonObject { ["guid"] = g.Txt("guid"), ["confirm"] = v.Txt("confirm") }, "Policy deleted") ? "" : "Could not delete policy.";
    }, 460, "", true);

    void OpenGpoLink(JsonNode g) => Form.Open("Link to a folder", new[] { F.Text("dn", "Folder (OU DN)").Req() }, "Save",
        async v => await GpoRun("gpo/link", new JsonObject { ["guid"] = g.Txt("guid"), ["dn"] = v.Txt("dn") }, "Linked") ? "" : "Could not link policy.", 480);

    void OpenGpoAddSetting(JsonNode g) => Form.Open("Add a registry setting", new[]
    {
        F.Select("scope", "Scope", new[] { ("machine", "Computer"), ("user", "User") }, "machine"),
        F.Text("key", "Key", "", @"Software\Policies\Microsoft\Windows\…").Req(),
        F.Row(F.Text("name", "Value name").Req(), F.Select("type", "Type", F.Opts("REG_DWORD", "REG_SZ", "REG_EXPAND_SZ", "REG_QWORD", "REG_MULTI_SZ"), "REG_DWORD")),
        F.Text("data", "Data").Req(),
    }, "Save", async v =>
    {
        v["guid"] = g.Txt("guid");
        return await GpoRun("gpo/setting", v, "Setting added") ? "" : "Could not add setting.";
    }, 560);

    // ---- AD Advanced: LDAP query + Attribute editor ----
    string _ldapFlt = "(&(objectCategory=person)(objectClass=user))", _ldapBase = "", _ldapAttrs = "sAMAccountName, title, manager", _ldapScope = "sub";
    JsonNode? _ldapRes;

    void DrawAdAdvanced(U u)
    {
        bool can = _lvl == "full" && Api.User.IsOn("superadmin");
        var presets = new (string label, string flt, string attrs)[]
        {
            ("All users", "(&(objectCategory=person)(objectClass=user))", "sAMAccountName, title, department, manager"),
            ("People without a manager", "(&(objectCategory=person)(objectClass=user)(!(manager=*))(!(userAccountControl:1.2.840.113556.1.4.803:=2)))", "sAMAccountName, title, department"),
            ("Disabled accounts", "(&(objectCategory=person)(objectClass=user)(userAccountControl:1.2.840.113556.1.4.803:=2))", "sAMAccountName, whenChanged"),
            ("Password never expires", "(&(objectCategory=person)(objectClass=user)(userAccountControl:1.2.840.113556.1.4.803:=65536))", "sAMAccountName, pwdLastSet"),
            ("Admin-protected (adminCount=1)", "(adminCount=1)", "sAMAccountName, objectClass"),
            ("Computers", "(objectClass=computer)", "dNSHostName, operatingSystem, lastLogonTimestamp"),
            ("Contacts", "(objectClass=contact)", "mail, telephoneNumber"),
        };
        var f = new JsonObject { ["flt"] = _ldapFlt, ["base"] = _ldapBase, ["attrs"] = _ldapAttrs, ["scope"] = _ldapScope };
        u.Panel("LDAP query", "read-only · max 500 results", p =>
        {
            p.Row(presets.Select(pr => U.Small(pr.label, () => { _ldapFlt = pr.flt; _ldapAttrs = pr.attrs; Redraw(); })).ToArray());
            p.Fields(f,
                F.Text("flt", "Filter", _ldapFlt),
                F.Row(F.Text("base", "Base (empty = whole domain)", _ldapBase), F.Text("attrs", "Attributes to show", _ldapAttrs),
                    F.Select("scope", "Scope", new[] { ("sub", "Whole subtree"), ("one", "One level"), ("base", "This object only") }, _ldapScope)));
            p.Row(U.Primary("Run", async () =>
            {
                _ldapFlt = f.Txt("flt"); _ldapBase = f.Txt("base"); _ldapAttrs = f.Txt("attrs"); _ldapScope = f.Txt("scope");
                var (r, err) = await ConsoleCall("GET", $"query?filter={Uri.EscapeDataString(_ldapFlt)}&base={Uri.EscapeDataString(_ldapBase)}&attrs={Uri.EscapeDataString(_ldapAttrs)}&scope={_ldapScope}");
                if (err != "") { Overlay.I.Toast(err, true); return; }
                _ldapRes = r; Redraw();
            }, "lucide:search"));
        });

        if (_ldapRes != null)
        {
            var rows = _ldapRes.Rows("rows");
            u.Panel($"{_ldapRes.Num("count")} result{(_ldapRes.Num("count") == 1 ? "" : "s")}{(_ldapRes.IsOn("truncated") ? " (first 500)" : "")}", "", p =>
            {
                p.Items(rows, (i, r) =>
                {
                    var kvs = (r["attrs"] as JsonObject ?? new()).Where(kv => kv.Key != "objectClass").Select(kv => $"{kv.Key}: {kv.Value}").ToList();
                    i.Item(r.Txt("name"), Fmt.Join(r.Txt("dn"), string.Join(" · ", kvs)), null, () => OpenAttrEditor(r.Txt("dn"), can), r.Txt("kind") != "" ? U.Badge(r.Txt("kind")) : null);
                }, "Nothing matches.");
            });
        }
    }

    void OpenAttrEditor(string dn, bool can)
    {
        JsonNode? d = null;
        string q = "";
        Action redraw = () => { };

        async Task LoadAttrs()
        {
            var (r, err) = await ConsoleCall("GET", $"attrs?dn={Uri.EscapeDataString(dn)}");
            if (err != "") { Overlay.I.Toast(err, true); return; }
            d = r; redraw();
        }
        void OpenEdit(string attr, string values) => Form.Open("Edit attribute", new[]
        {
            F.Text("attr", "Attribute", attr, "e.g. extensionAttribute1").Req(),
            F.Select("op", "Operation", new[] { ("replace", "Replace all values"), ("add", "Add values"), ("remove", "Remove these values"), ("clear", "Clear (remove every value)") }, "replace"),
            F.Area("values", "Values (one per line)", values).When(v => v.Txt("op") != "clear"),
        }, "Save", async v =>
        {
            var (r, err) = await ConsoleCall("POST", "attr/set", new JsonObject
            {
                ["dn"] = dn, ["attr"] = v.Txt("attr"), ["op"] = v.Txt("op"),
                ["values"] = new JsonArray(v.Txt("values").Split('\n').Select(x => (JsonNode)x).ToArray()),
            });
            if (err != "") return err;
            Overlay.I.Toast(r.Txt("message", "Saved"));
            await LoadAttrs();
            return "";
        }, 560, "", true);

        redraw = Drawer("Attribute editor", dn, du =>
        {
            du.Mono(dn);
            du.Row(du.Search("aq", "Filter attributes…", q, s => { q = s; redraw(); }, 240), can ? U.Small("Set any attribute", () => OpenEdit("", ""), "lucide:plus") : null);
            if (d == null) { du.Faint("Loading…"); return; }
            var ql = q.Trim().ToLowerInvariant();
            var rows = d.Rows("attrs").Where(a => ql == "" || a.Txt("name").ToLowerInvariant().Contains(ql) || a.List("values").Any(v => (v?.ToString() ?? "").ToLowerInvariant().Contains(ql))).ToList();
            du.Items(rows, (i, a) =>
            {
                var vals = string.Join("\n", a.List("values").Select(x => x?.ToString() ?? ""));
                i.Item(a.Txt("name"), vals.Replace("\n", " · "), null, null,
                    can && a.IsOn("editable") ? U.Icon("lucide:pencil", $"Edit {a.Txt("name")}", () => OpenEdit(a.Txt("name"), vals), 28) : null);
            }, "No matching attributes.");
            if (!can) du.Faint("Viewing only. Changing raw attributes is for the superadmin with full access to this console.");
        }, 680);

        _ = LoadAttrs();
    }
}

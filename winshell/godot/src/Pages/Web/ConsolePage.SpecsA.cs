// Console definitions (web: consoles/specs.ts) — part A: ad, print, paperless, ipam, jobs, automation, lanwatch, kasm, ai, wifi, vault.
using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Nexus.Shell.Data;

namespace Nexus.Shell.Pages;

public partial class ConsolePage
{
    static readonly CSuggest UsersSuggest = new()
    {
        Route = "list?kind=user&sub=1",
        Pick = d => d.Rows("items"),
        Value = u => u.Txt("dn"),
        Label = u => u.Txt("display") != "" ? u.Txt("display") : u.Txt("name"),
        Sub = u => Fmt.Join(u.Txt("sam"), u.Txt("department")),
    };
    static readonly CSuggest OuSuggest = new()
    {
        Route = "tree",
        Pick = d =>
        {
            var l = new List<JsonNode> { new JsonObject { ["dn"] = d.Txt("root"), ["kind"] = "ou" } };
            l.AddRange(d.Rows("nodes").Where(n => n.Txt("kind") is "ou" or "container"));
            return l;
        },
        Value = n => n.Txt("dn"),
        Label = n => OuOf(n.Txt("dn")),
        Sub = _ => "",
    };
    static readonly (string key, string label)[] DelegTasks =
    {
        ("reset_pw", "Reset passwords & unlock"),
        ("enable_users", "Enable & disable users"),
        ("edit_contact", "Edit contact details"),
        ("read_users", "Read all user information"),
        ("group_members", "Modify group membership"),
        ("manage_users", "Create, delete & manage users"),
        ("manage_groups", "Create, delete & manage groups"),
        ("manage_computers", "Join & manage computers"),
        ("manage_ous", "Create & manage sub-OUs"),
        ("full_control", "Full control of this OU"),
    };
    static readonly CSuggest PrincipalSuggest = new()
    {
        Route = "list?kind=&sub=1",
        Pick = d => d.Rows("items").Where(x => x.Txt("kind") is "group" or "user").ToList(),
        Value = x => x.Txt("sam") != "" ? x.Txt("sam") : x.Txt("name"),
        Label = x => x.Txt("display") != "" ? x.Txt("display") : x.Txt("name"),
        Sub = x => $"{x.Txt("kind")} · {x.Txt("sam")}",
    };
    static readonly CSuggest GroupsSuggest = new()
    {
        Route = "list?kind=group&sub=1",
        Pick = d => d.Rows("items"),
        Value = g => g.Txt("dn"),
        Label = g => g.Txt("name"),
        Sub = g => g.Txt("description"),
    };
    static readonly CAction AttrAction = new()
    {
        Label = "Set an attribute (advanced)", Route = "attr/set", Icon = "file-code", Need = "full", Danger = true, Confirm = "yes",
        ConfirmName = it => it.Txt("name") != "" ? it.Txt("name") : it.Txt("display"),
        Form = new()
        {
            new() { Key = "attr", Label = "Attribute name (as in ADSI Edit)", Required = true, Placeholder = "e.g. extensionAttribute1, info, otherTelephone" },
            new() { Key = "op", Label = "Operation", Type = "select", Options = (_, _) => new() { ("replace", "Replace all values"), ("add", "Add values"), ("remove", "Remove these values"), ("clear", "Clear every value") } },
            new() { Key = "values", Label = "Values (separate several with “|”)", Placeholder = "value 1 | value 2" },
        },
        Body = (it, f) => new JsonObject
        {
            ["dn"] = it.Txt("dn"),
            ["attr"] = f.Txt("attr"),
            ["op"] = f.Txt("op") != "" ? f.Txt("op") : "replace",
            ["values"] = new JsonArray(f.Txt("values").Split('|').Select(v => v.Trim()).Where(v => v != "").Select(v => (JsonNode)v).ToArray()),
        },
    };
    static readonly CPanel AllAttrsPanel = new()
    {
        Title = "All attributes",
        Route = it => $"attrs?dn={Uri.EscapeDataString(it.Txt("dn"))}",
        Pick = d => new JsonArray(d.Rows("attrs").Select(a => (JsonNode)new JsonObject
        {
            ["attribute"] = a.Txt("name"),
            ["value"] = string.Join(" · ", a.List("values").Select(x => x?.ToString() ?? "")),
        }).ToArray()),
        Cols = new[] { "attribute", "value" },
    };
    static readonly CPanel ReportsPanel = new()
    {
        Title = "Reports to and direct reports",
        Route = it => $"object?dn={Uri.EscapeDataString(it.Txt("dn"))}",
        Pick = d =>
        {
            var l = new JsonArray();
            if (d?["manager"] is JsonObject mgr) l.Add(new JsonObject { ["relation"] = "Reports to", ["person"] = mgr.Txt("name") });
            foreach (var r in d.Rows("directReports")) l.Add(new JsonObject { ["relation"] = "Direct report", ["person"] = r.Txt("name") });
            return l;
        },
        Cols = new[] { "relation", "person" },
    };

    static CSpec? SpecOf(string area) => area switch
    {
        "ad" => SpecAd(),
        "print" => SpecPrint(),
        "paperless" => SpecPaperless(),
        "ipam" => SpecIpam(),
        "jobs" => SpecJobs(),
        "automation" => SpecAutomation(),
        "lanwatch" => SpecLanwatch(),
        "kasm" => SpecKasm(),
        "ai" => SpecAi(),
        "wifi" => SpecWifi(),
        "vault" => SpecVault(),
        "mdm" => SpecMdm(),
        "nexusmdm" => SpecNexusMdm(),
        "android" => SpecAndroid(),
        "assets" => SpecAssets(),
        "fog" => SpecFog(),
        "servers" => SpecServers(),
        "hosts" => SpecHosts(),
        "posture" => SpecPosture(),
        "authentik" => SpecAuthentik(),
        "power" => SpecPower(),
        "terminal" => SpecTerminal(),
        "truenas" => SpecTruenas(),
        "apps" => SpecApps(),
        "vpn" => SpecVpn(),
        "cloudflare" => SpecCloudflare(),
        "certs" => SpecCerts(),
        "firewall" => SpecFirewall(),
        "netscan" => SpecNetscan(),
        "pbx" => SpecPbx(),
        "downloads" => SpecDownloads(),
        _ => null,
    };

    static List<JsonNode> AsArray(JsonNode? d) => d is JsonArray arr ? arr.Where(x => x != null).Select(x => x!).ToList() : new();

    static CSpec SpecAd() => new()
    {
        Area = "ad", Title = "AD Manager", Sub = "corp.example.com · users, groups, computers and OUs", Icon = "network", Group = "people",
        Overview = new()
        {
            Route = "stats",
            Tiles = d => new()
            {
                ("Users", Fmt.N(d.Dbl("users"), 0), "", "users"),
                ("Enabled", Fmt.N(d?["enabled"] != null ? d.Dbl("enabled") : d.Dbl("users") - d.Dbl("disabled"), 0), "ok", "users"),
                ("Disabled", Fmt.N(d.Dbl("disabled"), 0), d.Dbl("disabled") != 0 ? "warn" : "", "users"),
                ("Locked", Fmt.N(d.Dbl("locked"), 0), d.Dbl("locked") != 0 ? "crit" : "", "users"),
                ("Groups", Fmt.N(d.Dbl("groups"), 0), "", "groups"),
                ("Computers", Fmt.N(d.Dbl("computers"), 0), "", "computers"),
                ("OUs", Fmt.N(d.Dbl("ous"), 0), "", "ous"),
            },
        },
        Views = new()
        {
            new() { Key = "tree", Label = "Tree", Icon = "network", Section = "Directory", Route = _ => "tree", Tree = true, Id = it => it.Txt("dn"), Title = it => it.Txt("name") },
            new()
            {
                Key = "users", Label = "Users", Icon = "users", Section = "Directory", Route = _ => "list?kind=user&sub=1", Pick = d => d.Rows("items"), Id = it => it.Txt("dn"),
                Title = it => it.Txt("display") != "" ? it.Txt("display") : it.Txt("name"),
                Subtitle = it => Fmt.Join(it.Txt("sam"), it.Txt("title"), it.Txt("department")),
                Status = it => it.IsOn("locked") ? ("Locked", "crit") : it.IsOn("disabled") ? ("Disabled", "warn") : ("Active", "ok"),
                Badges = it => BadgesOf(it.Txt("mail"), it.Txt("uid") != "" ? "Linux" : "", it.IsOn("critical") ? ("Protected", "info") : ""),
                Fields = new()
                {
                    new("sam", "Sign-in"),
                    new("mail", "E-mail"),
                    new("lastLogon", "Last sign-in", "ago"),
                    new(it => string.Join(" / ", it.Txt("dn").Split(',').Where(p => p.StartsWith("OU=", StringComparison.OrdinalIgnoreCase)).Select(p => p[3..]).Reverse()), "OU"),
                },
                Filters = new() { ("Active", it => !it.IsOn("disabled")), ("Disabled", it => it.IsOn("disabled")), ("Locked", it => it.IsOn("locked")), ("Never signed in", it => it.Txt("lastLogon") == "") },
                Sorts = new()
                {
                    ("Name", ByStr(it => it.Txt("display") != "" ? it.Txt("display") : it.Txt("name"))),
                    ("Last sign-in (newest)", ByNum(it => EpochMs(GetPath(it, "lastLogon")))),
                    ("Never signed in first", ByNum(it => it.Txt("lastLogon") != "" ? 0 : 1)),
                    ("Sign-in name", ByStr(it => it.Txt("sam"))),
                },
                GroupBy = new()
                {
                    ("Folder", it => OuOf(it.Txt("dn"))),
                    ("Department", it => it.Txt("department") != "" ? it.Txt("department") : "No department"),
                    ("Status", it => it.IsOn("locked") ? "Locked" : it.IsOn("disabled") ? "Disabled" : "Active"),
                },
                Toggles = new() { new() { Label = "Enabled", Route = "user/enable", On = it => !it.IsOn("disabled"), Body = (it, v) => new() { ["dn"] = it.Txt("dn"), ["enabled"] = v }, ConfirmOff = "Disable {name}? They can't sign in until enabled again.", When = it => !it.IsOn("critical") } },
                Detail = "object", DetailParam = it => new() { ["dn"] = it.Txt("dn") },
                Actions = new()
                {
                    new() { Label = "Reset password", Route = "user/password", Icon = "key", Quick = true, Custom = "adpassword" },
                    new() { Label = "Unlock", Route = "user/unlock", Icon = "unlock", Quick = true, Multi = true, When = it => it.IsOn("locked"), Body = (it, _) => new() { ["dn"] = it.Txt("dn") } },
                    new() { Label = "Enable", Route = "user/enable", Icon = "check", Multi = true, When = it => it.IsOn("disabled"), Body = (it, _) => new() { ["dn"] = it.Txt("dn"), ["enabled"] = true } },
                    new() { Label = "Disable", Route = "user/enable", Icon = "power", Danger = true, Need = "full", Multi = true, Confirm = "yes", ConfirmName = it => it.Txt("display") != "" ? it.Txt("display") : it.Txt("name"), When = it => !it.IsOn("disabled"), Body = (it, _) => new() { ["dn"] = it.Txt("dn"), ["enabled"] = false } },
                    new()
                    {
                        Label = "Account options", Route = "user/options", Icon = "sliders", Need = "modify",
                        Form = new()
                        {
                            new() { Key = "mustChange", Label = "Must change password at next sign-in", Type = "select", Options = (_, _) => new() { ("", "Leave as it is"), ("1", "Yes"), ("0", "No") } },
                            new() { Key = "neverExpires", Label = "Password never expires", Type = "select", Options = (_, _) => new() { ("", "Leave as it is"), ("1", "Yes"), ("0", "No") } },
                            new() { Key = "expires", Label = "Account expires on (YYYY-MM-DD · “never” clears · empty = leave)", Placeholder = "e.g. 2027-03-31" },
                            new() { Key = "manager", Label = "Manager (empty = leave · “-” clears)", Suggest = UsersSuggest },
                            new() { Key = "workstations", Label = "Only allowed to sign in on (computer names · “-” = any)", Placeholder = "PC-010, PC-021" },
                        },
                        Body = (it, f) =>
                        {
                            var b = new JsonObject { ["dn"] = it.Txt("dn") };
                            if (Yn(f.Txt("mustChange")) is bool mc) b["mustChange"] = mc;
                            if (Yn(f.Txt("neverExpires")) is bool ne) b["neverExpires"] = ne;
                            if (f.Txt("expires") != "") b["expires"] = f.Txt("expires").ToLowerInvariant() == "never" ? "" : f.Txt("expires");
                            if (f.Txt("manager") != "") b["manager"] = f.Txt("manager") == "-" ? "" : f.Txt("manager");
                            if (f.Txt("workstations") != "") b["workstations"] = f.Txt("workstations") == "-" ? "" : f.Txt("workstations");
                            return b;
                        },
                    },
                    new()
                    {
                        Label = "Copy to a new user", Route = "user/copy", Icon = "copy", Need = "full",
                        Form = new()
                        {
                            new() { Key = "givenName", Label = "First name", Required = true },
                            new() { Key = "sn", Label = "Last name", Required = true },
                            new() { Key = "sam", Label = "Sign-in name", Required = true, Placeholder = "e.g. jdoe" },
                            new() { Key = "mail", Label = "E-mail (optional)" },
                            new() { Key = "password", Label = "First password", Type = "password", Required = true },
                            new() { Key = "mustChange", Label = "Must change it at first sign-in", Type = "checkbox", Init = _ => true },
                        },
                        Body = (it, f) => { var b = CopyObj(f); b["dn"] = it.Txt("dn"); b["displayName"] = $"{f.Txt("givenName")} {f.Txt("sn")}"; return b; },
                    },
                    new() { Label = "Change sign-in name", Route = "user/rename_logon", Icon = "at", Need = "full", Confirm = "yes", ConfirmName = it => it.Txt("sam"), When = it => !it.IsOn("critical"), Form = new() { new() { Key = "sam", Label = "New sign-in name", Required = true, Init = it => it.Txt("sam") } }, Body = (it, f) => new() { ["dn"] = it.Txt("dn"), ["sam"] = f.Txt("sam") } },
                    new()
                    {
                        Label = "Edit", Route = "user/update", Icon = "pencil", Quick = true,
                        Form = new()
                        {
                            new() { Key = "manager", Label = "Manager / reports to (“-” clears)", Suggest = UsersSuggest, Init = it => it?["manager"].Txt("dn") },
                            new() { Key = "displayName", Label = "Display name", Init = it => it.Txt("display") },
                            new() { Key = "givenName", Label = "First name", Init = it => it.Txt("givenName") },
                            new() { Key = "sn", Label = "Last name", Init = it => it.Txt("sn") },
                            new() { Key = "title", Label = "Job title", Init = it => it.Txt("title") },
                            new() { Key = "department", Label = "Department", Init = it => it.Txt("department") },
                            new() { Key = "company", Label = "Company", Init = it => it.Txt("company") },
                            new() { Key = "physicalDeliveryOfficeName", Label = "Office", Init = it => it.Txt("office") },
                            new() { Key = "telephoneNumber", Label = "Phone", Init = it => it.Txt("phone") != "" ? it.Txt("phone") : it.Txt("telephoneNumber") },
                            new() { Key = "mail", Label = "E-mail", Init = it => it.Txt("mail") },
                            new() { Key = "employeeID", Label = "Employee ID", Init = it => it.Txt("employeeID") },
                            new() { Key = "description", Label = "Description", Init = it => it.Txt("description") },
                            new() { Key = "mobile", Label = "Mobile", Init = it => it.Txt("mobile") },
                            new() { Key = "ipPhone", Label = "IP phone / extension", Init = it => it.Txt("ipPhone") },
                            new() { Key = "homePhone", Label = "Home phone", Init = it => it.Txt("homePhone") },
                            new() { Key = "facsimileTelephoneNumber", Label = "Fax", Init = it => it.Txt("facsimileTelephoneNumber") },
                            new() { Key = "pager", Label = "Pager", Init = it => it.Txt("pager") },
                            new() { Key = "division", Label = "Division", Init = it => it.Txt("division") },
                            new() { Key = "employeeNumber", Label = "Employee number", Init = it => it.Txt("employeeNumber") },
                            new() { Key = "employeeType", Label = "Employee type", Init = it => it.Txt("employeeType") },
                            new() { Key = "streetAddress", Label = "Street", Init = it => it.Txt("streetAddress") },
                            new() { Key = "l", Label = "City", Init = it => it.Txt("l") },
                            new() { Key = "st", Label = "State / province", Init = it => it.Txt("st") },
                            new() { Key = "postalCode", Label = "Postal code", Init = it => it.Txt("postalCode") },
                            new() { Key = "co", Label = "Country", Init = it => it.Txt("co") },
                            new() { Key = "wWWHomePage", Label = "Web page", Init = it => it.Txt("wWWHomePage") },
                            new() { Key = "userPrincipalName", Label = "User logon name (UPN)", Init = it => it.Txt("userPrincipalName") },
                            new() { Key = "info", Label = "Notes", Init = it => it.Txt("info") },
                            new() { Key = "profilePath", Label = "Profile path", Init = it => it.Txt("profilePath") },
                            new() { Key = "scriptPath", Label = "Logon script", Init = it => it.Txt("scriptPath") },
                            new() { Key = "homeDrive", Label = "Home drive letter", Init = it => it.Txt("homeDrive"), Placeholder = "H:" },
                            new() { Key = "homeDirectory", Label = "Home folder", Init = it => it.Txt("homeDirectory"), Placeholder = "e.g. \\\\server\\home\\%username%" },
                        },
                        Body = (it, f) =>
                        {
                            var attrs = new JsonObject();
                            foreach (var kv in f) if (kv.Value != null && kv.Value.ToString() != "") attrs[kv.Key] = kv.Value.DeepClone();
                            return new JsonObject { ["dn"] = it.Txt("dn"), ["attrs"] = attrs };
                        },
                    },
                    new() { Label = "Add to group", Route = "user/groups", Icon = "users", Multi = true, Form = new() { new() { Key = "group", Label = "Group", Required = true, Suggest = GroupsSuggest } }, Body = (it, f) => new() { ["dn"] = it.Txt("dn"), ["add"] = new JsonArray(f.Txt("group")) } },
                    new() { Label = "Remove from group", Route = "user/groups", Icon = "x", Form = new() { new() { Key = "group", Label = "Group", Required = true, Suggest = GroupsSuggest } }, Body = (it, f) => new() { ["dn"] = it.Txt("dn"), ["remove"] = new JsonArray(f.Txt("group")) } },
                    new() { Label = "Move to folder", Route = "move", Icon = "folder", Need = "full", Form = new() { new() { Key = "target", Label = "Destination folder (OU)", Required = true, Suggest = OuSuggest } }, Body = (it, f) => new() { ["dn"] = it.Txt("dn"), ["target"] = f.Txt("target") } },
                    AttrAction,
                    new() { Label = "Delete", Route = "delete", Icon = "trash", Danger = true, Need = "full", Confirm = "type", ConfirmName = it => it.Txt("name"), Body = (it, _) => new() { ["dn"] = it.Txt("dn") } },
                },
                Toolbar = new() { new() { Label = "New user", Route = "user/create", Icon = "user-plus", Custom = "aduser" } },
                Panels = new()
                {
                    ReportsPanel,
                    new() { Title = "Group Policy that applies", Route = it => $"gpo/rsop?dn={Uri.EscapeDataString(it.Txt("dn"))}", Pick = d => d?["policies"], Cols = new[] { "name", "from", "result" } },
                    AllAttrsPanel,
                },
            },
            new()
            {
                Key = "groups", Label = "Groups", Icon = "users", Section = "Directory", Route = _ => "list?kind=group&sub=1", Pick = d => d.Rows("items"), Id = it => it.Txt("dn"),
                Title = it => it.Txt("name"), Subtitle = it => it.Txt("description"),
                Badges = it => BadgesOf(it.Txt("mail"), it.Txt("gid") != "" ? $"gid {it.Txt("gid")}" : ""),
                Sorts = new() { ("Name", ByStr(it => it.Txt("name"))), ("Most members", ByNum(it => it["members"] != null ? it.Dbl("members") : it.Dbl("member_count"))) },
                GroupBy = new() { ("Folder", it => OuOf(it.Txt("dn"))), ("Kind", it => Regex.IsMatch(it.Txt("name"), "^SG-(Dept|Div)-", RegexOptions.IgnoreCase) ? "Departments & divisions" : Regex.IsMatch(it.Txt("name"), "^SG-", RegexOptions.IgnoreCase) ? "Dashboard & access" : "Other") },
                Filters = new() { ("Dashboard", it => Regex.IsMatch(it.Txt("name"), "^SG-(Dashboard|Owners|CCTV|Console)", RegexOptions.IgnoreCase)), ("Departments", it => Regex.IsMatch(it.Txt("name"), "^SG-(Dept|Div)-", RegexOptions.IgnoreCase)), ("Users", it => Regex.IsMatch(it.Txt("name"), "[ _]Users$", RegexOptions.IgnoreCase)) },
                Detail = "object", DetailParam = it => new() { ["dn"] = it.Txt("dn") },
                Actions = new()
                {
                    new() { Label = "Add member", Route = "group/members", Icon = "user-plus", Quick = true, Form = new() { new() { Key = "member", Label = "Person", Required = true, Suggest = UsersSuggest } }, Body = (it, f) => new() { ["dn"] = it.Txt("dn"), ["add"] = new JsonArray(f.Txt("member")) } },
                    new() { Label = "Remove member", Route = "group/members", Icon = "x", Form = new() { new() { Key = "member", Label = "Person", Required = true, Suggest = UsersSuggest } }, Body = (it, f) => new() { ["dn"] = it.Txt("dn"), ["remove"] = new JsonArray(f.Txt("member")) } },
                    new() { Label = "Add a group inside (nesting)", Route = "group/members", Icon = "layers", Form = new() { new() { Key = "member", Label = "Group", Required = true, Suggest = GroupsSuggest } }, Body = (it, f) => new() { ["dn"] = it.Txt("dn"), ["add"] = new JsonArray(f.Txt("member")) } },
                    new() { Label = "Edit", Route = "group/update", Icon = "pencil", Need = "modify", Form = new() { new() { Key = "rename", Label = "Name", Init = it => it.Txt("name") }, new() { Key = "description", Label = "Description", Init = it => it.Txt("description") }, new() { Key = "mail", Label = "E-mail", Init = it => it.Txt("mail") } }, Body = (it, f) => { var b = CopyObj(f); b["dn"] = it.Txt("dn"); return b; } },
                    new() { Label = "Scope & type", Route = "group/scope", Icon = "sliders", Need = "full", Confirm = "yes", ConfirmName = it => it.Txt("name"), Form = new() { new() { Key = "scope", Label = "Scope (global ↔ domain local goes through universal)", Type = "select", Options = (_, _) => new() { ("global", "Global"), ("universal", "Universal"), ("domainlocal", "Domain local") }, Init = it => it.Txt("scope") }, new() { Key = "security", Label = "Security group (untick = distribution list)", Type = "checkbox", Init = it => it?["security"] == null || it.IsOn("security") } }, Body = (it, f) => new() { ["dn"] = it.Txt("dn"), ["scope"] = f.Txt("scope"), ["security"] = f.IsOn("security") } },
                    new() { Label = "Manager", Route = "group/manager", Icon = "user", Need = "modify", Form = new() { new() { Key = "manager", Label = "Manager (“-” clears)", Required = true, Suggest = UsersSuggest } }, Body = (it, f) => new() { ["dn"] = it.Txt("dn"), ["manager"] = f.Txt("manager") == "-" ? "" : f.Txt("manager") } },
                    new() { Label = "Copy members from…", Route = "group/copy_members", Icon = "copy", Need = "modify", Form = new() { new() { Key = "source", Label = "Group to copy from", Required = true, Suggest = GroupsSuggest } }, Body = (it, f) => new() { ["dn"] = it.Txt("dn"), ["source"] = f.Txt("source") } },
                    new() { Label = "Move to folder", Route = "move", Icon = "folder", Need = "full", Multi = true, Form = new() { new() { Key = "target", Label = "Destination folder (OU)", Required = true, Suggest = OuSuggest } }, Body = (it, f) => new() { ["dn"] = it.Txt("dn"), ["target"] = f.Txt("target") } },
                    AttrAction,
                    new() { Label = "Delete group", Route = "delete", Icon = "trash", Danger = true, Need = "full", Confirm = "type", ConfirmName = it => it.Txt("name"), Body = (it, _) => new() { ["dn"] = it.Txt("dn") } },
                },
                Toolbar = new() { new() { Label = "New group", Route = "group/create", Icon = "plus", Form = new() { new() { Key = "name", Label = "Name", Required = true }, new() { Key = "description", Label = "Description" }, new() { Key = "ou", Label = "Folder (OU)", Required = true, Suggest = OuSuggest } }, Body = (_, f) => { var b = CopyObj(f); b["sam"] = f.Txt("name"); b["type"] = "security"; b["scope"] = "global"; return b; } } },
            },
            new()
            {
                Key = "computers", Label = "Computers", Icon = "laptop", Section = "Directory", Route = _ => "list?kind=computer&sub=1", Pick = d => d.Rows("items"), Id = it => it.Txt("dn"),
                Title = it => it.Txt("name"), Subtitle = it => it.Txt("description"),
                Fields = new() { new("lastLogon", "Last seen", "ago"), new("created", "Joined", "date") },
                Detail = "object", DetailParam = it => new() { ["dn"] = it.Txt("dn") },
                Status = it => it.IsOn("disabled") ? ("Disabled", "warn") : ("Enabled", "ok"),
                Badges = it => BadgesOf(it.Txt("os"), it.Txt("host")),
                Filters = new() { ("Servers", it => Regex.IsMatch(it.Txt("os"), "server", RegexOptions.IgnoreCase)), ("Workstations", it => !Regex.IsMatch(it.Txt("os"), "server", RegexOptions.IgnoreCase)), ("Disabled", it => it.IsOn("disabled")), ("Not seen for 60 days", it => it.Txt("lastLogon") == "" || (DateTime.Now - (Fmt.D(it.Txt("lastLogon")) ?? DateTime.MinValue)).TotalDays > 60) },
                GroupBy = new() { ("Folder", it => OuOf(it.Txt("dn"))), ("Operating system", it => it.Txt("os") != "" ? it.Txt("os") : "Unknown") },
                Panels = new() { new() { Title = "Group Policy that applies", Route = it => $"gpo/rsop?dn={Uri.EscapeDataString(it.Txt("dn"))}", Pick = d => d?["policies"], Cols = new[] { "name", "from", "result" } } },
                Actions = new()
                {
                    new() { Label = "Enable", Route = "user/enable", Icon = "check", Multi = true, When = it => it.IsOn("disabled"), Body = (it, _) => new() { ["dn"] = it.Txt("dn"), ["enabled"] = true } },
                    new() { Label = "Disable", Route = "user/enable", Icon = "power", Danger = true, Need = "full", Multi = true, Confirm = "yes", ConfirmName = it => it.Txt("name"), When = it => !it.IsOn("disabled"), Body = (it, _) => new() { ["dn"] = it.Txt("dn"), ["enabled"] = false } },
                    new() { Label = "Edit description", Route = "user/update", Icon = "pencil", Form = new() { new() { Key = "description", Label = "Description", Init = it => it.Txt("description") } }, Body = (it, f) => new() { ["dn"] = it.Txt("dn"), ["attrs"] = new JsonObject { ["description"] = f.Txt("description") } } },
                    new() { Label = "Move to folder", Route = "move", Icon = "folder", Need = "full", Multi = true, Form = new() { new() { Key = "target", Label = "Destination folder (OU)", Required = true, Suggest = OuSuggest } }, Body = (it, f) => new() { ["dn"] = it.Txt("dn"), ["target"] = f.Txt("target") } },
                    AttrAction,
                    new() { Label = "Delete", Route = "delete", Icon = "trash", Danger = true, Need = "full", Confirm = "type", ConfirmName = it => it.Txt("name"), Body = (it, _) => new() { ["dn"] = it.Txt("dn") } },
                },
            },
            new() { Key = "gpo", Label = "Group Policy", Icon = "shield-check", Section = "Policy", Route = _ => "gpo/list", Custom = "gpo", Id = it => it.Txt("guid"), Title = it => it.Txt("name") },
            new()
            {
                Key = "pwpolicy", Label = "Password policy", Icon = "key", Section = "Policy", Route = _ => "gpo/password",
                Pick = d => new() { d?["policy"] ?? d ?? new JsonObject() }, Id = _ => "domain",
                Title = _ => "Domain password & lockout policy", Subtitle = _ => "applies to every account in corp.example.com",
                Fields = new() { new("min_len", "Minimum length"), new("complexity", "Complexity", "bool"), new("history", "Remembered passwords"), new("max_age_days", "Max age (days)"), new("lockout_threshold", "Lock after failures"), new("lockout_minutes", "Lockout (min)") },
                Actions = new()
                {
                    new()
                    {
                        Label = "Change policy", Route = "gpo/password", Icon = "pencil", Need = "full",
                        Form = new()
                        {
                            new() { Key = "min_len", Label = "Minimum length", Type = "number", Init = it => it.Dbl("min_len") },
                            new() { Key = "complexity", Label = "Require complexity", Type = "checkbox", Init = it => it.IsOn("complexity") },
                            new() { Key = "history", Label = "Remembered passwords", Type = "number", Init = it => it.Dbl("history") },
                            new() { Key = "max_age_days", Label = "Maximum age (days, 0 = never)", Type = "number", Init = it => it.Dbl("max_age_days") },
                            new() { Key = "min_age_days", Label = "Minimum age (days)", Type = "number", Init = it => it.Dbl("min_age_days") },
                            new() { Key = "lockout_threshold", Label = "Lock after failed attempts (0 = never)", Type = "number", Init = it => it.Dbl("lockout_threshold") },
                            new() { Key = "lockout_minutes", Label = "Lockout duration (min)", Type = "number", Init = it => it.Dbl("lockout_minutes") },
                            new() { Key = "lockout_window_minutes", Label = "Reset failures after (min)", Type = "number", Init = it => it.Dbl("lockout_window_minutes") },
                        },
                    },
                },
            },
            new()
            {
                Key = "ous", Label = "OUs", Icon = "folder", Section = "Directory", Route = _ => "ous", Pick = d => d.Rows("ous"), Id = it => it.Txt("dn"),
                Title = it => it.Txt("path") != "" ? it.Txt("path") : it.Txt("name"), Subtitle = it => it.Txt("description"),
                Status = it => it.IsOn("protected") ? ("Protected", "ok") : ("Not protected", ""),
                Badges = it => BadgesOf($"{it.Num("all_users")} user(s)", it.Num("groups") > 0 ? $"{it.Num("groups")} group(s)" : "", it.Num("computers") > 0 ? $"{it.Num("computers")} computer(s)" : "", it.Num("ous") > 0 ? $"{it.Num("ous")} sub-OU(s)" : "", it.Num("links") > 0 ? ($"{it.Num("links")} polic{(it.Num("links") > 1 ? "ies" : "y")}", "info") : "", it.Num("delegations") > 0 ? ($"{it.Num("delegations")} delegation(s)", "warn") : ""),
                Fields = new() { new("users", "Users directly here"), new("all_users", "Users incl. sub-OUs"), new("dn", "Distinguished name") },
                Filters = new() { ("Protected", it => it.IsOn("protected")), ("Not protected", it => !it.IsOn("protected")), ("Has delegations", it => it.Num("delegations") > 0), ("Has policies", it => it.Num("links") > 0), ("Empty", it => it.Num("all_users") == 0 && it.Num("groups") == 0 && it.Num("computers") == 0) },
                Sorts = new() { ("Tree order", (_, _) => 0), ("Most users", ByNum(it => it.Dbl("all_users"))) },
                Panels = new()
                {
                    new() { Title = "Delegated control", Route = it => $"delegation?dn={Uri.EscapeDataString(it.Txt("dn"))}", Pick = d => new JsonArray(d.Rows("entries").Select(e => (JsonNode)new JsonObject { ["who"] = e.Txt("name"), ["kind"] = e.Txt("kind"), ["tasks"] = string.Join(", ", e.Rows("templates").Select(t => t.Txt("label"))), ["other"] = string.Join("; ", e.List("custom").Select(x => x?.ToString() ?? "")) }).ToArray()), Cols = new[] { "who", "kind", "tasks", "other" } },
                    new() { Title = "Group Policy here", Route = it => $"gpo/ou?dn={Uri.EscapeDataString(it.Txt("dn"))}", Pick = d => new JsonArray(d.Rows("effective").Select(e => (JsonNode)new JsonObject { ["policy"] = e.Txt("name"), ["from"] = e.Txt("from_name"), ["enforced"] = e.IsOn("enforced") ? "yes" : "", ["status"] = e.Txt("status") }).ToArray()), Cols = new[] { "policy", "from", "enforced", "status" } },
                },
                Actions = new()
                {
                    new()
                    {
                        Label = "Delegate control", Route = "delegation/add", Icon = "key", Need = "full", Quick = true,
                        Form = new List<CFormField> { new() { Key = "trustee", Label = "To (group or person)", Required = true, Suggest = PrincipalSuggest } }.Concat(DelegTasks.Select(t => new CFormField { Key = "t_" + t.key, Label = t.label, Type = "checkbox" })).ToList(),
                        Body = (it, f) => new() { ["dn"] = it.Txt("dn"), ["trustee"] = f.Txt("trustee"), ["templates"] = new JsonArray(DelegTasks.Where(t => f.IsOn("t_" + t.key)).Select(t => (JsonNode)t.key).ToArray()) },
                    },
                    new() { Label = "Edit", Route = "ou/update", Icon = "pencil", Need = "modify", Form = new() { new() { Key = "rename", Label = "Name", Init = it => it.Txt("name") }, new() { Key = "description", Label = "Description", Init = it => it.Txt("description") } }, Body = (it, f) => { var b = CopyObj(f); b["dn"] = it.Txt("dn"); return b; } },
                    new() { Label = "New sub-OU here", Route = "ou/create", Icon = "folder-plus", Need = "modify", Form = new() { new() { Key = "name", Label = "Name", Required = true }, new() { Key = "description", Label = "Description" } }, Body = (it, f) => { var b = CopyObj(f); b["parent"] = it.Txt("dn"); return b; } },
                    new() { Label = "Protect from accidental deletion", Route = "ou/protect", Icon = "shield", Need = "full", When = it => !it.IsOn("protected"), Body = (it, _) => new() { ["dn"] = it.Txt("dn"), ["protect"] = true } },
                    new() { Label = "Remove deletion protection", Route = "ou/protect", Icon = "unlock", Need = "full", Danger = true, Confirm = "yes", ConfirmName = it => it.Txt("name"), When = it => it.IsOn("protected"), Body = (it, _) => new() { ["dn"] = it.Txt("dn"), ["protect"] = false } },
                    new() { Label = "Move", Route = "move", Icon = "folder", Need = "full", Confirm = "yes", ConfirmName = it => it.Txt("name"), Form = new() { new() { Key = "target", Label = "Move under (OU)", Required = true, Suggest = OuSuggest } }, Body = (it, f) => new() { ["dn"] = it.Txt("dn"), ["target"] = f.Txt("target") } },
                    new() { Label = "Delete (empty OU)", Route = "delete", Icon = "trash", Danger = true, Need = "full", Confirm = "type", ConfirmName = it => it.Txt("name"), When = it => !it.IsOn("protected") && it.Num("ous") == 0 && it.Num("all_users") == 0 && it.Num("groups") == 0 && it.Num("computers") == 0, Body = (it, _) => new() { ["dn"] = it.Txt("dn"), ["confirm"] = it.Txt("name") } },
                    new() { Label = "Delete with its empty sub-OUs", Route = "ou/delete_tree", Icon = "trash", Danger = true, Need = "full", Confirm = "type", ConfirmName = it => it.Txt("name"), When = it => !it.IsOn("protected") && it.Num("ous") > 0 && it.Num("all_users") == 0 && it.Num("groups") == 0 && it.Num("computers") == 0, Body = (it, _) => new() { ["dn"] = it.Txt("dn"), ["confirm"] = it.Txt("name") } },
                },
                Toolbar = new() { new() { Label = "New OU", Route = "ou/create", Icon = "plus", Form = new() { new() { Key = "name", Label = "Name", Required = true }, new() { Key = "parent", Label = "Inside", Required = true, Suggest = OuSuggest }, new() { Key = "description", Label = "Description" } } } },
            },
            new()
            {
                Key = "delegations", Label = "Delegation of control", Icon = "key", Section = "Directory", Route = _ => "delegations", Pick = d => d.Rows("rows"),
                Id = it => $"{it.Txt("ou")}|{it.Txt("sid")}", Title = it => it.Txt("name"), Subtitle = it => $"on {OuOf(it.Txt("ou"))}",
                Badges = it => it.List("templates").Select(x => (x?.ToString() ?? "", "")).Concat(it.List("custom").Take(2).Select(x => (x?.ToString() ?? "", ""))).ToList(),
                GroupBy = new() { ("OU", it => OuOf(it.Txt("ou"))), ("Who", it => it.Txt("name")) },
                Actions = new()
                {
                    new() { Label = "Add more tasks", Route = "delegation/add", Icon = "plus", Need = "full", Form = DelegTasks.Select(t => new CFormField { Key = "t_" + t.key, Label = t.label, Type = "checkbox" }).ToList(), Body = (it, f) => new() { ["dn"] = it.Txt("ou"), ["trustee"] = it.Txt("dn") != "" ? it.Txt("dn") : it.Txt("name"), ["templates"] = new JsonArray(DelegTasks.Where(t => f.IsOn("t_" + t.key)).Select(t => (JsonNode)t.key).ToArray()) } },
                    new() { Label = "Remove this delegation", Route = "delegation/remove", Icon = "x", Need = "full", Danger = true, Confirm = "yes", ConfirmName = it => it.Txt("name"), Body = (it, _) => new() { ["dn"] = it.Txt("ou"), ["sid"] = it.Txt("sid"), ["name"] = it.Txt("name") } },
                },
                Toolbar = new()
                {
                    new()
                    {
                        Label = "Delegate control", Route = "delegation/add", Icon = "key", Need = "full",
                        Form = new List<CFormField> { new() { Key = "dn", Label = "On OU", Required = true, Suggest = OuSuggest }, new() { Key = "trustee", Label = "To (group or person)", Required = true, Suggest = PrincipalSuggest } }.Concat(DelegTasks.Select(t => new CFormField { Key = "t_" + t.key, Label = t.label, Type = "checkbox" })).ToList(),
                        Body = (_, f) => new() { ["dn"] = f.Txt("dn"), ["trustee"] = f.Txt("trustee"), ["templates"] = new JsonArray(DelegTasks.Where(t => f.IsOn("t_" + t.key)).Select(t => (JsonNode)t.key).ToArray()) },
                    },
                },
                Empty = "Nothing is delegated yet — IT admins manage everything. Use “Delegate control” to let a group manage one OU (e.g. HR resets passwords in Staff).",
            },
            new()
            {
                Key = "domain", Label = "Domain & controllers", Icon = "server", Section = "Domain", Route = _ => "domain",
                Id = it => it.Txt("id"), Title = it => it.Txt("title"), Subtitle = it => it.Txt("sub"),
                Pick = d =>
                {
                    var list = new List<JsonNode>
                    {
                        new JsonObject { ["id"] = "dom", ["title"] = d.Txt("dns"), ["sub"] = $"Domain functional level {d.Txt("domain_level")} · forest {d.Txt("forest_level")}", ["bt"] = d.IsOn("recycle_bin") ? "Recycle Bin on" : "Recycle Bin off", ["bc"] = d.IsOn("recycle_bin") ? "ok" : "warn" },
                    };
                    var connDc = d.Txt("connected_to").Split('.')[0].ToUpperInvariant();
                    foreach (var x in d.Rows("dcs"))
                        list.Add(new JsonObject { ["id"] = "dc-" + x.Txt("name"), ["title"] = $"Domain controller {x.Txt("name")}", ["sub"] = Fmt.Join(x.Txt("host"), x.Txt("os"), x.Txt("version")), ["bt"] = x.Txt("name") == connDc ? "connected" : "", ["bc"] = "info" });
                    foreach (var x in d.Rows("fsmo"))
                        list.Add(new JsonObject { ["id"] = "fsmo-" + x.Txt("role"), ["title"] = x.Txt("role"), ["sub"] = $"held by {x.Txt("holder")}" });
                    list.Add(new JsonObject { ["id"] = "sites", ["title"] = $"Sites ({d.List("sites").Count})", ["sub"] = string.Join(", ", d.List("sites").Select(x => x?.ToString() ?? "")) is { Length: > 0 } st ? st : "—" });
                    list.Add(new JsonObject { ["id"] = "trusts", ["title"] = $"Trusts ({d.Rows("trusts").Count})", ["sub"] = string.Join(", ", d.Rows("trusts").Select(t => $"{t.Txt("name")} ({t.Txt("direction")})")) is { Length: > 0 } tr ? tr : "None" });
                    list.Add(new JsonObject { ["id"] = "quota", ["title"] = "Computers a normal user may join", ["sub"] = $"{d.Txt("machine_quota", "?")} (ms-DS-MachineAccountQuota)" });
                    var s = d?["stats"];
                    list.Add(new JsonObject { ["id"] = "counts", ["title"] = "Objects", ["sub"] = $"{s.Txt("users", "?")} users · {s.Txt("groups", "?")} groups · {s.Txt("computers", "?")} computers · {s.Txt("ous", "?")} OUs" });
                    return list;
                },
                Status = it => it.Txt("bt") != "" ? (it.Txt("bt"), it.Txt("bc")) : null,
                Empty = "Couldn't read the domain.",
            },
            new()
            {
                Key = "recycle", Label = "Recycle Bin", Icon = "trash", Section = "Domain", Route = _ => "deleted", Pick = d => d.Rows("rows"), Id = it => it.Txt("dn"),
                Title = it => it.Txt("name"), Subtitle = it => Fmt.Join(it.Txt("sam"), it.Txt("from") != "" ? $"was in {it.Txt("from")}" : ""),
                Badges = it => BadgesOf(it.Txt("kind")), Fields = new() { new("deleted", "Deleted", "ago") },
                Filters = new() { ("Users", it => it.Txt("kind") == "user"), ("Groups", it => it.Txt("kind") == "group"), ("Computers", it => it.Txt("kind") == "computer"), ("OUs", it => it.Txt("kind") == "ou") },
                Actions = new()
                {
                    new() { Label = "Restore", Route = "restore", Icon = "undo", Need = "full", Confirm = "yes", ConfirmName = it => it.Txt("name"), Body = (it, _) => new() { ["dn"] = it.Txt("dn") } },
                    new() { Label = "Restore to another OU", Route = "restore", Icon = "folder", Need = "full", Form = new() { new() { Key = "target", Label = "Restore into (OU)", Required = true, Suggest = OuSuggest } }, Body = (it, f) => new() { ["dn"] = it.Txt("dn"), ["target"] = f.Txt("target") } },
                },
                Empty = "Nothing has been deleted recently (or the AD Recycle Bin is off — see Domain & controllers).",
            },
            new() { Key = "advanced", Label = "LDAP query & attributes", Icon = "file-code", Section = "Domain", Route = _ => "stats", Custom = "adadvanced", Id = it => it.Txt("dn"), Title = it => it.Txt("name") },
            new()
            {
                Key = "reports", Label = "Health reports", Icon = "clipboard-check", Section = "Reports", Route = _ => "reports", Pick = d => d.Rows("rows"), Id = it => it.Txt("id"),
                Title = it => it.Txt("name"), Subtitle = it => $"{it.Txt("detail")}{(it.Txt("sam") != "" ? " · " + it.Txt("sam") : "")}",
                Status = it => (it.Txt("category"), it.Txt("sev") == "crit" ? "crit" : it.Txt("sev") == "warn" ? "warn" : "info"),
                Badges = it => BadgesOf(it.Txt("kind"), it.IsOn("disabled") ? "disabled" : ""),
                GroupBy = new() { ("Report", it => it.Txt("category")) },
                Filters = new() { ("Users", it => it.Txt("kind") == "user"), ("Groups", it => it.Txt("kind") == "group"), ("Computers", it => it.Txt("kind") == "computer") },
                Actions = new()
                {
                    new() { Label = "Unlock", Route = "user/unlock", Icon = "unlock", Multi = true, When = it => it.Txt("category").Contains("Locked"), Body = (it, _) => new() { ["dn"] = it.Txt("dn") } },
                    new() { Label = "Disable", Route = "user/enable", Icon = "power", Danger = true, Need = "full", Multi = true, Confirm = "yes", ConfirmName = it => it.Txt("name"), When = it => it.Txt("kind") != "group" && !it.IsOn("disabled") && Regex.IsMatch(it.Txt("category"), @"90\+|60\+"), Body = (it, _) => new() { ["dn"] = it.Txt("dn"), ["enabled"] = false } },
                    new() { Label = "Delete empty group", Route = "delete", Icon = "trash", Danger = true, Need = "full", Confirm = "type", ConfirmName = it => it.Txt("name"), When = it => it.Txt("kind") == "group", Body = (it, _) => new() { ["dn"] = it.Txt("dn"), ["confirm"] = it.Txt("name") } },
                },
                Empty = "Nothing to report — the directory looks clean.",
            },
        },
    };

    static CSpec SpecPrint() => new()
    {
        Area = "print", Title = "Printers", Sub = "Office printers, toner & ink, the print server (Samba + CUPS on the DC), queues and jobs", Icon = "printer", Group = "devices",
        Overview = new()
        {
            Route = "overview",
            Tiles = d =>
            {
                var c = d?["counts"]; var s = d?["server"];
                return new()
                {
                    ("Printers", Fmt.N(c.Dbl("printers"), 0), "", "printers"),
                    ("Online", Fmt.N(c.Dbl("online"), 0), c.Num("online") == c.Num("printers") ? "ok" : "warn", "printers"),
                    ("Low toner / ink", Fmt.N(c.Dbl("low"), 0), c.Num("low") > 0 ? "warn" : "ok", "printers"),
                    ("Print server", s.IsOn("installed") ? (s.IsOn("reachable") ? "Running" : "Not answering") : "Not installed", s.IsOn("installed") ? (s.IsOn("reachable") ? "ok" : "crit") : "warn", "server"),
                    ("Queues", Fmt.N(c.Dbl("queues"), 0), "", "queues"),
                    ("Jobs waiting", Fmt.N(c.Dbl("jobs"), 0), c.Num("jobs") > 20 ? "warn" : "", "jobs"),
                };
            },
            Lists = d => new()
            {
                ("Needs attention", d.Rows("printers").Where(p => !p.IsOn("up") || p.List("low").Count > 0 || p.List("reasons").Count > 0).Select(p =>
                    ($"{p.Txt("name")} ({p.Txt("ip")})", !p.IsOn("up") ? "offline" : p.List("low").Count > 0 ? $"low: {string.Join(", ", p.List("low"))}" : string.Join(", ", p.List("reasons")), !p.IsOn("up") ? "crit" : "warn")).ToList()),
            },
        },
        Views = new()
        {
            new()
            {
                Key = "printers", Label = "Printers", Icon = "printer", Route = _ => "overview", Pick = d => d.Rows("printers"), Id = it => it.Txt("id"),
                Title = it => it.Txt("name"), Subtitle = it => Fmt.Join(it.Txt("model"), it.Txt("ip"), it.Txt("location")),
                Status = it => !it.IsOn("up") ? ("Offline", "crit") : it.Txt("state") == "stopped" ? ("Stopped", "crit") : it.List("reasons").Count > 0 ? (Regex.Replace(it.List("reasons")[0]?.ToString() ?? "", "-(report|warning|error)$", "").Replace("-", " "), "warn") : (it.Txt("state") == "printing" ? "Printing" : "Ready", "ok"),
                Badges = it => BadgesOf(it.Txt("queue") != "" ? ($"On print server: {it.Txt("queue")}", "ok") : it.IsOn("up") ? ("Not on print server", "") : "", it.IsOn("color") ? "Colour" : it.IsOn("up") ? "Mono" : "", it.IsOn("duplex") ? "Duplex" : "")
                    .Concat(it.List("low").Select(n => ($"Low: {n}", "warn"))).Concat(it.Txt("source") is not ("" or "monitoring") ? new[] { (it.Txt("source"), "") } : Array.Empty<(string, string)>()).ToList(),
                Meter = it =>
                {
                    var ms = it.Rows("markers").Where(m => m["level"] != null && m.Dbl("level") >= 0).ToList();
                    if (ms.Count == 0) return null;
                    var lo = ms.Min(m => m.Dbl("level"));
                    return (lo, string.Join(" · ", ms.Select(m => $"{Regex.Replace(m.Txt("name"), " (ink|toner|cartridge)$", "", RegexOptions.IgnoreCase)} {m.Num("level")}%")));
                },
                Fields = new() { new("pages", "Pages printed", "num"), new("firmware", "Firmware"), new("serial", "Serial"), new("web", "Printer's own page"), new("error", "Problem"), new("source", "Found by") },
                Filters = new() { ("Online", it => it.IsOn("up")), ("Offline", it => !it.IsOn("up")), ("Low toner / ink", it => it.List("low").Count > 0), ("Not on print server", it => it.Txt("queue") == "" && it.IsOn("up")) },
                Sorts = new() { ("Lowest toner first", ByNum(it => it.Rows("markers").Where(m => m["level"] != null && m.Dbl("level") >= 0).Select(m => m.Dbl("level")).DefaultIfEmpty(100).Min(), false)), ("Most pages", ByNum(it => it.Dbl("pages"))) },
                Actions = new()
                {
                    new() { Label = "Add to print server", Route = "add_queue", Icon = "plus", Need = "full", When = it => it.IsOn("up") && it.Txt("queue") == "", Quick = true, Form = new() { new() { Key = "name", Label = "Queue name (what people see, e.g. Accounts-Colour)", Required = true, Init = it => Regex.Replace(it.Txt("name"), "[^A-Za-z0-9_-]+", "-").Trim('-') is var s && s.Length > 40 ? s[..40] : s }, new() { Key = "location", Label = "Where is it?", Placeholder = "e.g. 2nd floor, accounts", Init = it => it.Txt("location") } }, Body = (it, f) => new() { ["ip"] = it.Txt("ip"), ["name"] = f.Txt("name"), ["location"] = f.Txt("location"), ["info"] = it.Txt("model") } },
                    new() { Label = "Print a test page", Route = "test_page", Icon = "printer", Need = "modify", When = it => it.IsOn("up"), Confirm = "yes", ConfirmName = it => it.Txt("name"), Body = (it, _) => new() { ["ip"] = it.Txt("ip"), ["queue"] = it.Txt("queue") } },
                    new() { Label = "Rename", Route = "label", Icon = "pencil", Need = "modify", Form = new() { new() { Key = "label", Label = "Name in the dashboard", Init = it => it.Txt("name") } }, Body = (it, f) => new() { ["ip"] = it.Txt("ip"), ["label"] = f.Txt("label") } },
                },
                Toolbar = new()
                {
                    new() { Label = "Add a printer by IP", Route = "label", Icon = "plus", Need = "modify", Form = new() { new() { Key = "ip", Label = "IP address", Required = true, Placeholder = "192.168.1.50" }, new() { Key = "label", Label = "Name", Required = true, Placeholder = "Reception printer" } } },
                    new() { Label = "Refresh", Route = "refresh", Icon = "refresh", Body = (_, _) => new() },
                },
                Empty = "No printers found yet — add one by IP, or run the IP scanner.",
            },
            new()
            {
                Key = "queues", Label = "Print-server queues", Icon = "layers", Route = _ => "overview", Pick = d => d.Rows("queues"), Id = it => it.Txt("name"),
                Title = it => it.Txt("name"), Subtitle = it => Fmt.Join(it.Txt("info"), it.Txt("location"), it.Txt("smb")),
                Status = it => it.Txt("state") == "stopped" ? ("Paused", "warn") : !it.IsOn("accepting") ? ("Not accepting jobs", "warn") : (it.Txt("state") == "printing" ? "Printing" : "Ready", "ok"),
                Badges = it => BadgesOf(it.IsOn("shared") ? ("Shared", "ok") : ("Not shared", "warn"), it.Num("jobs") > 0 ? $"{it.Num("jobs")} job(s)" : "", it.Txt("device")),
                Fields = new() { new("smb", "Windows (Samba)"), new("ipp", "IPP address"), new("device", "Printer") },
                Actions = new()
                {
                    new() { Label = "Install on PCs", Route = "deploy", Icon = "laptop", Need = "full", Quick = true, Form = new() { new() { Key = "pcs", Label = "PC names (comma separated) — or: all", Required = true, Placeholder = "PC-010, PC-021" }, new() { Key = "default", Label = "Make it the default printer", Type = "checkbox" } }, Body = (it, f) => { var b = CopyObj(f); b["queue"] = it.Txt("name"); return b; } },
                    new() { Label = "Print a test page", Route = "test_page", Icon = "printer", Need = "modify", Confirm = "yes", ConfirmName = it => it.Txt("name"), Body = (it, _) => new() { ["queue"] = it.Txt("name") } },
                    new() { Label = "Pause", Route = "queue_state", Icon = "pause", Need = "modify", When = it => it.Txt("state") != "stopped", Body = (it, _) => new() { ["name"] = it.Txt("name"), ["do"] = "pause" } },
                    new() { Label = "Resume", Route = "queue_state", Icon = "play", Need = "modify", When = it => it.Txt("state") == "stopped", Body = (it, _) => new() { ["name"] = it.Txt("name"), ["do"] = "resume" } },
                    new() { Label = "Stop accepting jobs", Route = "queue_state", Icon = "x", Need = "modify", When = it => it.IsOn("accepting"), Body = (it, _) => new() { ["name"] = it.Txt("name"), ["do"] = "reject" } },
                    new() { Label = "Accept jobs again", Route = "queue_state", Icon = "check", Need = "modify", When = it => !it.IsOn("accepting"), Body = (it, _) => new() { ["name"] = it.Txt("name"), ["do"] = "accept" } },
                    new() { Label = "Edit", Route = "edit_queue", Icon = "pencil", Need = "full", Form = new() { new() { Key = "info", Label = "Description", Init = it => it.Txt("info") }, new() { Key = "location", Label = "Location", Init = it => it.Txt("location") }, new() { Key = "shared", Label = "Shared with everyone", Type = "checkbox", Init = it => it.IsOn("shared") } }, Body = (it, f) => { var b = CopyObj(f); b["name"] = it.Txt("name"); return b; } },
                    new() { Label = "Cancel all jobs", Route = "queue_state", Icon = "trash", Need = "full", Danger = true, Confirm = "yes", ConfirmName = it => it.Txt("name"), When = it => it.Num("jobs") > 0, Body = (it, _) => new() { ["name"] = it.Txt("name"), ["do"] = "purge" } },
                    new() { Label = "Remove from print server", Route = "delete_queue", Icon = "trash", Need = "full", Danger = true, Confirm = "type", ConfirmName = it => it.Txt("name"), Body = (it, _) => new() { ["name"] = it.Txt("name") } },
                },
                Empty = "No queues yet. Install the print server, then use “Add to print server” on a printer.",
            },
            new()
            {
                Key = "jobs", Label = "Jobs", Icon = "file-text", Route = _ => "overview", Pick = d => d.Rows("jobs"), Id = it => it.Txt("id"),
                Title = it => it.Txt("name") != "" ? it.Txt("name") : $"Job {it.Txt("id")}",
                Subtitle = it => $"{it.Txt("printer")} · {it.Txt("user")}{(it.Num("kb") > 0 ? $" · {it.Num("kb")} KB" : "")}",
                Status = it => (it.Txt("state"), it.Txt("state") == "printing" ? "info" : it.Txt("state") is "stopped" or "held" ? "warn" : ""),
                Fields = new() { new("created", "Sent", "epoch"), new("reasons", "Why", "list") },
                Actions = new() { new() { Label = "Cancel job", Route = "cancel_job", Icon = "x", Need = "modify", Danger = true, Multi = true, Body = (it, _) => new() { ["id"] = it["id"]?.DeepClone(), ["printer"] = it.Txt("printer") } } },
                Empty = "Nothing waiting to print.",
            },
            new()
            {
                Key = "server", Label = "Print server", Icon = "server", Route = _ => "overview", Pick = d => new() { d?["server"] ?? new JsonObject() }, Id = _ => "server",
                Title = it => $"Print server · {it.Txt("host", "dc")}",
                Subtitle = it => it.IsOn("installed") ? (it.IsOn("reachable") ? "Samba shares every queue as \\\\dc\\<name>; PCs can also print over IPP (port 631)" : $"Installed but not answering: {it.Txt("error")}") : "Not installed yet — run the installer once on the server (see the docs)",
                Status = it => it.IsOn("installed") ? (it.IsOn("reachable") ? ("Running", "ok") : ("Not answering", "crit")) : ("Not installed", "warn"),
            },
        },
    };

    static CSpec SpecPaperless() => new()
    {
        Area = "paperless", Title = "Documents", Sub = "Paperless-ngx · scanned papers with OCR — inbox, search, tags, correspondents", Icon = "file-text", Group = "platform",
        Overview = new()
        {
            Route = "overview",
            Tiles = d =>
            {
                var s = d?["stats"]; var tasks = d.Rows("tasks");
                return new()
                {
                    ("Documents", Fmt.N(s.Dbl("documents"), 0), "", "docs"),
                    ("In the inbox", Fmt.N(s.Dbl("inbox"), 0), s.Num("inbox") > 0 ? "warn" : "ok", "inbox"),
                    ("Tags", Fmt.N(s.Dbl("tags"), 0), "", "tags"),
                    ("Correspondents", Fmt.N(s.Dbl("correspondents"), 0), "", "correspondents"),
                    ("Document types", Fmt.N(s.Dbl("types"), 0), "", "types"),
                    ("Processing", Fmt.N(tasks.Count(t => t.Txt("status") != "SUCCESS"), 0), tasks.Any(t => t.Txt("status") == "FAILURE") ? "crit" : "", "tasks"),
                };
            },
            Lists = d => new()
            {
                ("Recently added", d.Rows("recent").Take(8).Select(x => (x.Txt("title"), Fmt.Join(x.Txt("correspondent"), x.Txt("type")) is { Length: > 0 } j ? j : ShortDate(x.Txt("added")), "")).ToList()),
            },
        },
        Views = new()
        {
            new()
            {
                Key = "inbox", Label = "Inbox", Icon = "inbox", Route = _ => "overview", Pick = d => d.Rows("inbox"), Id = it => it.Txt("id"),
                Title = it => it.Txt("title"), Subtitle = it => Fmt.Join(it.Txt("correspondent"), it.Txt("type"), ShortDate(it.Txt("created"))),
                Badges = it => it.List("tags").Take(5).Select(t => (t?.ToString() ?? "", "")).ToList(),
                Fields = new() { new("file", "Original file"), new("pages", "Pages", "num"), new("added", "Added", "date") },
                Actions = new()
                {
                    new() { Label = "View", Route = "refresh", Icon = "eye", Quick = true, Body = (_, _) => new(), Open = (_, it) => $"/app/api/console/paperless/file?id={it.Txt("id")}&kind=preview" },
                    new() { Label = "Download", Route = "refresh", Icon = "download", Body = (_, _) => new(), Open = (_, it) => $"/app/api/console/paperless/file?id={it.Txt("id")}&kind=download" },
                    new()
                    {
                        Label = "Edit details", Route = "edit", Icon = "pencil", Need = "modify",
                        Form = new()
                        {
                            new() { Key = "title", Label = "Title", Init = it => it.Txt("title") },
                            new() { Key = "correspondent", Label = "Correspondent", Type = "select", Options = (d, _) => new[] { ("", "—") }.Concat(d.Rows("correspondents").Select(c => (c.Txt("id"), c.Txt("name")))).ToList(), Init = it => it.Txt("correspondent_id") },
                            new() { Key = "type", Label = "Document type", Type = "select", Options = (d, _) => new[] { ("", "—") }.Concat(d.Rows("types").Select(c => (c.Txt("id"), c.Txt("name")))).ToList(), Init = it => it.Txt("type_id") },
                            new() { Key = "created", Label = "Document date", Placeholder = "YYYY-MM-DD", Init = it => ShortDate(it.Txt("created")) },
                        },
                        Body = (it, f) => { var b = CopyObj(f); b["id"] = it["id"]?.DeepClone(); return b; },
                    },
                    new() { Label = "Add tag", Route = "add_tag", Icon = "tag", Need = "modify", Form = new() { new() { Key = "tag", Label = "Tag", Type = "select", Required = true, Options = (d, _) => d.Rows("tags").Where(t => !t.IsOn("inbox")).Select(t => (t.Txt("id"), t.Txt("name"))).ToList() } }, Body = (it, f) => new() { ["id"] = it["id"]?.DeepClone(), ["tag"] = f.Txt("tag") } },
                    new() { Label = "Checked — out of the inbox", Route = "inbox_done", Icon = "check", Need = "modify", Multi = true, Body = (it, _) => new() { ["id"] = it["id"]?.DeepClone() } },
                },
                Empty = "The inbox is empty — every document has been checked.",
            },
            new()
            {
                Key = "docs", Label = "All documents", Icon = "file-text", Route = _ => "search", Pick = d => d.Rows("documents"), Id = it => it.Txt("id"),
                Title = it => it.Txt("title"), Subtitle = it => Fmt.Join(it.Txt("correspondent"), it.Txt("type"), ShortDate(it.Txt("created"))),
                Badges = it => it.List("tags").Take(4).Select(t => (t?.ToString() ?? "", "")).Concat(it.IsOn("inbox") ? new[] { ("Inbox", "warn") } : Array.Empty<(string, string)>()).ToList(),
                Fields = new() { new("file", "Original file"), new("pages", "Pages", "num"), new("path", "Storage path"), new("asn", "Archive no."), new("added", "Added", "date") },
                GroupBy = new() { ("Correspondent", it => it.Txt("correspondent", "—")), ("Type", it => it.Txt("type", "—")) },
                Sorts = new() { ("Newest", ByStr(it => it.Txt("created"))), ("Title", ByStr(it => it.Txt("title"))) },
                Actions = new()
                {
                    new() { Label = "View", Route = "refresh", Icon = "eye", Quick = true, Body = (_, _) => new(), Open = (_, it) => $"/app/api/console/paperless/file?id={it.Txt("id")}&kind=preview" },
                    new() { Label = "Download", Route = "refresh", Icon = "download", Body = (_, _) => new(), Open = (_, it) => $"/app/api/console/paperless/file?id={it.Txt("id")}&kind=download" },
                    new() { Label = "Add tag", Route = "add_tag", Icon = "tag", Need = "modify", Form = new() { new() { Key = "tag", Label = "Tag", Type = "select", Required = true, Options = (d, _) => d.Rows("tags").Select(t => (t.Txt("id"), t.Txt("name"))).ToList() } }, Body = (it, f) => new() { ["id"] = it["id"]?.DeepClone(), ["tag"] = f.Txt("tag") } },
                },
                Empty = "No documents yet — scan to Paperless's consume folder or upload one.",
            },
            new() { Key = "tags", Label = "Tags", Section = "Organise", Icon = "tag", Route = _ => "overview", Pick = d => d.Rows("tags"), Id = it => it.Txt("id"), Title = it => it.Txt("name"), Subtitle = it => $"{it.Num("count")} document(s)", Badges = it => it.IsOn("inbox") ? new() { ("Inbox tag", "info") } : new(), Sorts = new() { ("Most used", ByNum(it => it.Dbl("count"))) } },
            new() { Key = "correspondents", Label = "Correspondents", Section = "Organise", Icon = "users", Route = _ => "overview", Pick = d => d.Rows("correspondents"), Id = it => it.Txt("id"), Title = it => it.Txt("name"), Subtitle = it => $"{it.Num("count")} document(s){(it.Txt("last") != "" ? $" · last {ShortDate(it.Txt("last"))}" : "")}", Sorts = new() { ("Most documents", ByNum(it => it.Dbl("count"))) } },
            new() { Key = "types", Label = "Document types", Section = "Organise", Icon = "layers", Route = _ => "overview", Pick = d => d.Rows("types"), Id = it => it.Txt("id"), Title = it => it.Txt("name"), Subtitle = it => $"{it.Num("count")} document(s)" },
            new() { Key = "paths", Label = "Storage paths", Section = "Organise", Icon = "folder", Route = _ => "overview", Pick = d => d.Rows("paths"), Id = it => it.Txt("id"), Title = it => it.Txt("name"), Subtitle = it => $"{it.Txt("path")} · {it.Num("count")} document(s)" },
            new()
            {
                Key = "tasks", Label = "Processing", Section = "Organise", Icon = "activity", Route = _ => "overview", Pick = d => d.Rows("tasks"), Id = it => it.Txt("id"),
                Title = it => it.Txt("file") != "" ? it.Txt("file") : $"Task {it.Txt("id")}", Subtitle = it => it.Txt("result"),
                Status = it => it.Txt("status") == "SUCCESS" ? ("Done", "ok") : it.Txt("status") == "FAILURE" ? ("Failed", "crit") : ("Working", "info"),
                Fields = new() { new("created", "Started", "date") },
                Actions = new() { new() { Label = "Clear", Route = "ack_task", Icon = "check", Multi = true, Body = (it, _) => new() { ["id"] = it["id"]?.DeepClone() } } },
                Empty = "Nothing processing.",
            },
        },
    };

    static CSpec SpecIpam() => new()
    {
        Area = "ipam", Title = "IP addresses", Sub = "NetBox IPAM — every subnet and address on record, next to what the network actually shows", Icon = "network", Group = "network",
        Web = d => d.Txt("web"),
        Overview = new()
        {
            Route = "overview",
            Tiles = d =>
            {
                var c = d?["counts"]; var age = d?["scan_age_h"];
                return new()
                {
                    ("Subnets", Fmt.N(c.Dbl("prefixes"), 0), "", "prefixes"),
                    ("Addresses on record", Fmt.N(c.Dbl("addresses"), 0), "", "addresses"),
                    ("Seen but not recorded", Fmt.N(c.Dbl("unrecorded"), 0), c.Num("unrecorded_up") > 0 ? "warn" : "ok", "unrecorded"),
                    ("Recorded, not seen 30 d", Fmt.N(c.Dbl("stale"), 0), c.Num("stale") > 0 ? "warn" : "ok", "stale"),
                    ("Same MAC on several IPs", Fmt.N(c.Dbl("dup_mac"), 0), c.Num("dup_mac") > 0 ? "warn" : "ok", "dupmac"),
                    ("Reserved", Fmt.N(c.Dbl("reserved"), 0), "", "addresses"),
                    ("Fullest subnet", c?["fullest"] != null ? $"{c.Dbl("fullest")}%" : "—", c.Dbl("fullest") > 85 ? "crit" : c.Dbl("fullest") > 70 ? "warn" : "ok", "prefixes"),
                    ("Last network sweep", age != null ? $"{d.Txt("scan_age_h")} h ago" : "never", (age != null ? d.Dbl("scan_age_h") : 99) > 12 ? "warn" : "ok", "unrecorded"),
                };
            },
            Lists = d => new()
            {
                ("Subnets", d.Rows("prefixes").Select(p => ($"{new string(' ', p.Num("depth") * 2)}{p.Txt("prefix")}", $"{p.Txt("description", "—")} · {p.Txt("recorded")}/{p.Txt("size")} recorded ({p.Txt("pct")}%) · {p.Txt("seen")} answering", p.Dbl("pct") > 85 ? "crit" : p.Dbl("pct") > 70 ? "warn" : "")).ToList()),
            },
        },
        Views = new()
        {
            new()
            {
                Key = "prefixes", Label = "Subnets", Icon = "layers", Route = _ => "overview", Pick = d => d.Rows("prefixes"), Id = it => it.Txt("id"),
                Title = it => it.Txt("prefix"), Subtitle = it => $"{it.Txt("description", "—")}{(it.Txt("vlan") != "" ? $" · VLAN {it.Txt("vlan")}" : "")}",
                Badges = it => BadgesOf(($"{it.Txt("pct")}% used", it.Dbl("pct") > 85 ? "crit" : it.Dbl("pct") > 70 ? "warn" : "ok"), $"{it.Txt("seen")} answering", it.IsOn("is_pool") ? "Pool" : ""),
                Fields = new() { new("recorded", "Addresses recorded", "num"), new("size", "Usable addresses", "num"), new("seen", "Answering on the network", "num"), new("status", "Status") },
                Sorts = new() { ("Address", ByNum(it => IpNum(it.Txt("prefix").Split('/')[0]), false)), ("Fullest", ByNum(it => it.Dbl("pct"))) },
                Actions = new()
                {
                    new() { Label = "Reserve the next free IP", Route = "reserve", Icon = "pin", Need = "modify", Quick = true, Form = new() { new() { Key = "description", Label = "What is it for?", Required = true, Placeholder = "Reception printer" } }, Body = (it, f) => { var b = CopyObj(f); b["id"] = it["id"]?.DeepClone(); return b; } },
                    new() { Label = "Open in NetBox", Route = "refresh", Icon = "external", Body = (_, _) => new(), Open = (_, it) => it.Txt("web") },
                },
                Toolbar = new() { new() { Label = "Add a subnet", Route = "add_prefix", Icon = "plus", Need = "modify", Form = new() { new() { Key = "prefix", Label = "Subnet", Required = true, Placeholder = "192.168.4.0/24" }, new() { Key = "description", Label = "What is it?", Placeholder = "Guest Wi-Fi" } } } },
                Empty = "No subnets yet.",
            },
            new()
            {
                Key = "addresses", Label = "All addresses", Icon = "list", Route = _ => "overview", Pick = d => d.Rows("addresses"), Id = it => it.Txt("id"),
                Title = it => it.Txt("ip"), Subtitle = it => Fmt.Join(it.Txt("description"), it.Txt("dns"), it.Txt("vendor")) is { Length: > 0 } j ? j : "—",
                Status = it => it.Txt("status") == "reserved" ? ("Reserved", "info") : it.Txt("status") == "deprecated" ? ("Retired", "") : it.IsOn("up") ? ("Answering", "ok") : ("Not answering", "warn"),
                Badges = it => it.List("tags").Select(t => t?.ToString() ?? "").Where(t => t != "discovered").Select(t => (t, "")).ToList(),
                Fields = new() { new("mac", "MAC"), new("vendor", "Vendor"), new("dns", "DNS name"), new("status_label", "Status"), new("last_seen", "Last seen", "ago") },
                GroupBy = new() { ("Subnet", it => string.Join(".", it.Txt("ip").Split('.').Take(3)) + ".x"), ("Kind", it => NetCat(new JsonObject { ["label"] = it.Txt("description"), ["dns"] = it.Txt("dns"), ["vendor"] = it.Txt("vendor") })), ("Status", it => it.Txt("status_label", "—")) },
                Sorts = new() { ("Address", ByNum(it => IpNum(it.Txt("ip")), false)), ("Not seen longest", ByNum(it => it["days_unseen"] != null ? it.Dbl("days_unseen") : 9999)) },
                Actions = new()
                {
                    new() { Label = "Edit", Route = "edit", Icon = "pencil", Need = "modify", Quick = true, Form = new() { new() { Key = "description", Label = "Name / what it is", Init = it => it.Txt("description") }, new() { Key = "dns", Label = "DNS name", Init = it => it.Txt("dns") }, new() { Key = "status", Label = "Status", Type = "select", Options = (_, _) => new() { ("active", "In use"), ("reserved", "Reserved"), ("dhcp", "DHCP"), ("deprecated", "Retired") }, Init = it => it.Txt("status") } }, Body = (it, f) => { var b = CopyObj(f); b["id"] = it["id"]?.DeepClone(); return b; } },
                    new() { Label = "Open in NetBox", Route = "refresh", Icon = "external", Body = (_, _) => new(), Open = (_, it) => it.Txt("web") },
                    new() { Label = "Delete from NetBox", Route = "delete", Icon = "trash", Danger = true, Need = "full", Confirm = "yes", ConfirmName = it => it.Txt("ip"), Body = (it, _) => new() { ["id"] = it["id"]?.DeepClone() } },
                },
                Empty = "Nothing recorded yet.",
            },
            new()
            {
                Key = "unrecorded", Label = "Seen, not recorded", Section = "Check", Icon = "search", Route = _ => "overview", Pick = d => d.Rows("unrecorded"), Id = it => it.Txt("ip"),
                Title = it => it.Txt("ip"), Subtitle = it => Fmt.Join(it.Txt("label"), it.Txt("dns"), it.Txt("vendor")) is { Length: > 0 } j ? j : "unknown device",
                Status = it => it.IsOn("up") ? ("Answering", "warn") : ("Seen before", ""),
                Fields = new() { new("mac", "MAC"), new("first", "First seen", "ago"), new("last", "Last seen", "ago") },
                Actions = new()
                {
                    new() { Label = "Record it", Route = "record", Icon = "plus", Need = "modify", Quick = true, Form = new() { new() { Key = "description", Label = "Name / what it is", Init = it => it.Txt("label") }, new() { Key = "dns", Label = "DNS name", Init = it => it.Txt("dns") } }, Body = (it, f) => { var b = CopyObj(f); b["ip"] = it.Txt("ip"); return b; } },
                    new() { Label = "Record selected", Route = "import_scan", Icon = "check", Need = "modify", Multi = true, Body = (it, _) => new() { ["ips"] = new JsonArray(it.Txt("ip")) } },
                },
                Toolbar = new() { new() { Label = "Record everything", Route = "import_scan", Icon = "download", Need = "modify", Body = (_, _) => new() } },
                Empty = "Every device the scanner has seen is recorded.",
            },
            new()
            {
                Key = "stale", Label = "Recorded, not seen", Section = "Check", Icon = "clock", Route = _ => "overview", Pick = d => d.Rows("stale"), Id = it => it.Txt("id"),
                Title = it => it.Txt("ip"), Subtitle = it => Fmt.Join(it.Txt("description"), it.Txt("dns")) is { Length: > 0 } j ? j : "—",
                Status = it => (it["days_unseen"] == null ? "Never seen" : $"{it.Txt("days_unseen")} days", "warn"),
                Actions = new()
                {
                    new() { Label = "Mark retired", Route = "edit", Icon = "archive", Need = "modify", Multi = true, Body = (it, _) => new() { ["id"] = it["id"]?.DeepClone(), ["status"] = "deprecated" } },
                    new() { Label = "Delete from NetBox", Route = "delete", Icon = "trash", Danger = true, Need = "full", Confirm = "yes", ConfirmName = it => it.Txt("ip"), Body = (it, _) => new() { ["id"] = it["id"]?.DeepClone() } },
                },
                Empty = "Every recorded address answered the scanner in the last 30 days.",
            },
            new() { Key = "dupmac", Label = "Same MAC, several IPs", Section = "Check", Icon = "alert", Route = _ => "overview", Pick = d => d.Rows("dup_mac"), Id = it => it.Txt("mac"), Title = it => it.Txt("mac"), Subtitle = it => $"{string.Join(", ", it.List("ips").Select(x => x?.ToString() ?? ""))}{(it.Txt("vendor") != "" ? $" · {it.Txt("vendor")}" : "")}", Empty = "No device answers on more than one address." },
            new() { Key = "ranges", Label = "IP ranges", Section = "Check", Icon = "route", Route = _ => "overview", Pick = d => d.Rows("ranges"), Id = it => it.Txt("id"), Title = it => it.Txt("range"), Subtitle = it => $"{it.Txt("description", "—")} · {it.Txt("size")} addresses", Empty = "No ranges recorded — add DHCP pools as IP ranges in NetBox." },
        },
    };

    static CSpec SpecJobs() => new()
    {
        Area = "jobs", Title = "Scheduled jobs", Sub = "Healthchecks — every backup, copy and timer that must run on time; a missed check-in turns the bell red", Icon = "calendar-clock", Group = "infra",
        Overview = new()
        {
            Route = "overview",
            Tiles = d =>
            {
                var c = d?["counts"];
                return new()
                {
                    ("Jobs watched", Fmt.N(c.Dbl("total"), 0), "", "checks"),
                    ("Failed / missed", Fmt.N(c.Dbl("down"), 0), c.Num("down") > 0 ? "crit" : "ok", "checks"),
                    ("Running late", Fmt.N(c.Dbl("late"), 0), c.Num("late") > 0 ? "warn" : "ok", "checks"),
                    ("On time", Fmt.N(c.Dbl("up"), 0), "ok", "checks"),
                    ("Never checked in", Fmt.N(c.Dbl("new"), 0), c.Num("new") > 0 ? "warn" : "", "checks"),
                    ("Paused", Fmt.N(c.Dbl("paused"), 0), "", "checks"),
                };
            },
            Lists = d => new()
            {
                ("Needs attention", d.Rows("checks").Where(c => c.Txt("status") is "down" or "grace").Select(c =>
                    (c.Txt("name"), $"{(c.Txt("status") == "down" ? "missed / failed" : "late")} · last check-in {(c.Txt("last_ping") != "" ? FmtVal(c.Txt("last_ping"), "date") : "never")}", c.Txt("status") == "down" ? "crit" : "warn")).ToList()),
            },
        },
        Views = new()
        {
            new()
            {
                Key = "checks", Label = "Jobs", Icon = "calendar-clock", Route = _ => "overview", Pick = d => d.Rows("checks"), Id = it => it.Txt("id"),
                Title = it => it.Txt("name"), Subtitle = it => Fmt.Join(it.Txt("every"), it.Txt("desc")),
                Status = it => it.Txt("status") switch { "down" => ("Missed / failed", "crit"), "grace" => ("Late", "warn"), "started" => ("Running", "info"), "up" => ("On time", "ok"), "new" => ("Never checked in", ""), "paused" => ("Paused", ""), _ => (it.Txt("status"), "") },
                Badges = it => it.List("tags").Select(t => (t?.ToString() ?? "", "")).ToList(),
                Fields = new() { new("last_ping", "Last check-in", "date"), new("next_ping", "Expected by", "date"), new("grace_h", "Grace (h)"), new("n_pings", "Check-ins", "num"), new("ping_url", "Check-in URL"), new("ps", "PowerShell line") },
                GroupBy = new() { ("Status", it => it.Txt("status")), ("Tag", it => it.List("tags").FirstOrDefault()?.ToString() ?? "—") },
                Actions = new()
                {
                    new() { Label = "Mark as done now", Route = "mark_ok", Icon = "check", Need = "modify", Quick = true, Body = (it, _) => new() { ["id"] = it["id"]?.DeepClone() } },
                    new()
                    {
                        Label = "Edit", Route = "edit", Icon = "pencil", Need = "modify",
                        Form = new()
                        {
                            new() { Key = "name", Label = "Name", Init = it => it.Txt("name") },
                            new() { Key = "desc", Label = "What is it?", Init = it => it.Txt("desc") },
                            new() { Key = "every_h", Label = "Expected every (hours)", Init = it => it.Txt("schedule") != "" ? "" : it.Txt("timeout_h") },
                            new() { Key = "schedule", Label = "…or cron schedule", Placeholder = "30 2 * * *", Init = it => it.Txt("schedule") },
                            new() { Key = "grace_h", Label = "Grace (hours)", Init = it => it.Txt("grace_h") },
                            new() { Key = "tags", Label = "Tags", Init = it => string.Join(" ", it.List("tags").Select(x => x?.ToString() ?? "")) },
                        },
                        Body = (it, f) => { var b = CopyObj(f); b["id"] = it["id"]?.DeepClone(); return b; },
                    },
                    new() { Label = "Pause", Route = "pause", Icon = "pause", Need = "modify", When = it => it.Txt("status") != "paused", Body = (it, _) => new() { ["id"] = it["id"]?.DeepClone() } },
                    new() { Label = "Resume", Route = "resume", Icon = "play", Need = "modify", When = it => it.Txt("status") == "paused", Body = (it, _) => new() { ["id"] = it["id"]?.DeepClone() } },
                    new() { Label = "Delete", Route = "delete", Icon = "trash", Danger = true, Need = "full", Confirm = "yes", ConfirmName = it => it.Txt("name"), Body = (it, _) => new() { ["id"] = it["id"]?.DeepClone() } },
                },
                Toolbar = new()
                {
                    new()
                    {
                        Label = "Watch a new job", Route = "create", Icon = "plus", Need = "modify",
                        Form = new()
                        {
                            new() { Key = "name", Label = "Name", Required = true, Placeholder = "Nightly SQL backup – North" },
                            new() { Key = "desc", Label = "What is it?" },
                            new() { Key = "every_h", Label = "Expected every (hours)", Placeholder = "24" },
                            new() { Key = "schedule", Label = "…or cron schedule", Placeholder = "0 2 * * *" },
                            new() { Key = "grace_h", Label = "Grace (hours)", Placeholder = "2" },
                            new() { Key = "tags", Label = "Tags", Placeholder = "backup erp" },
                        },
                    },
                },
                Empty = "No jobs watched yet.",
            },
        },
    };

    static CSpec SpecAutomation() => new()
    {
        Area = "automation", Title = "Workflows (n8n)", Sub = "Workflows that connect the apps — switch them on or off, watch runs, retry what failed", Icon = "zap", Group = "platform",
        Web = _ => "/n8n/",
        Overview = new()
        {
            Route = "overview",
            Tiles = d =>
            {
                var c = d?["counts"];
                return new()
                {
                    ("Workflows", Fmt.N(c.Dbl("workflows"), 0), "", "workflows"),
                    ("Switched on", Fmt.N(c.Dbl("active"), 0), "ok", "workflows"),
                    ("Recent runs", Fmt.N(c.Dbl("runs"), 0), "", "runs"),
                    ("Failed runs", Fmt.N(c.Dbl("failed"), 0), c.Num("failed") > 0 ? "crit" : "ok", "runs"),
                    ("Running now", Fmt.N(c.Dbl("running"), 0), c.Num("running") > 0 ? "info" : "", "runs"),
                };
            },
            Lists = d => new() { ("Failed runs", d.Rows("runs").Where(r => r.Txt("status") is "error" or "crashed" or "failed").Take(8).Select(r => (r.Txt("workflow"), FmtVal(r.Txt("started"), "date"), "")).ToList()) },
        },
        Views = new()
        {
            new()
            {
                Key = "workflows", Label = "Workflows", Icon = "zap", Route = _ => "overview", Pick = d => d.Rows("workflows"), Id = it => it.Txt("id"),
                Title = it => it.Txt("name"), Subtitle = it => Fmt.Join($"{it.Num("nodes")} steps", string.Join(", ", it.List("tags").Select(x => x?.ToString() ?? ""))),
                Status = it => it.IsOn("active") ? ("On", "ok") : ("Off", ""),
                Fields = new() { new("updated", "Last changed", "date"), new("nodes", "Steps") },
                Actions = new()
                {
                    new() { Label = "Switch on", Route = "activate", Icon = "play", Need = "modify", When = it => !it.IsOn("active"), Body = (it, _) => new() { ["id"] = it["id"]?.DeepClone() } },
                    new() { Label = "Switch off", Route = "deactivate", Icon = "pause", Need = "modify", When = it => it.IsOn("active"), Body = (it, _) => new() { ["id"] = it["id"]?.DeepClone() } },
                },
                Empty = "No workflows yet — open the editor to build the first one.",
            },
            new()
            {
                Key = "runs", Label = "Runs", Icon = "clock", Route = _ => "overview", Pick = d => d.Rows("runs"), Id = it => it.Txt("id"),
                Title = it => it.Txt("workflow"), Subtitle = it => $"{it.Txt("mode")} · {FmtVal(it.Txt("started"), "date")}",
                Status = it => it.Txt("status") == "success" ? ("Succeeded", "ok") : it.Txt("status") is "error" or "crashed" or "failed" ? ("Failed", "crit") : it.Txt("status") is "running" or "new" or "waiting" ? (it.Txt("status"), "info") : (it.Txt("status"), ""),
                Actions = new()
                {
                    new() { Label = "Run again", Route = "retry", Icon = "refresh", Need = "modify", When = it => it.Txt("status") is "error" or "crashed" or "failed", Body = (it, _) => new() { ["id"] = it["id"]?.DeepClone() } },
                    new() { Label = "Stop", Route = "stop", Icon = "x", Need = "modify", When = it => it.Txt("status") is "running" or "new" or "waiting", Body = (it, _) => new() { ["id"] = it["id"]?.DeepClone() } },
                },
                Empty = "Nothing has run yet.",
            },
        },
    };

    static CSpec SpecLanwatch() => new()
    {
        Area = "lanwatch", Title = "LAN watch", Sub = "Every device seen on the office network — who is online now, and anything new that nobody has approved", Icon = "radar", Group = "security",
        Overview = new()
        {
            Route = "overview",
            Tiles = d =>
            {
                var c = d?["counts"];
                return new()
                {
                    ("Devices seen", Fmt.N(c.Dbl("hosts"), 0), "", "hosts"),
                    ("Online now", Fmt.N(c.Dbl("online"), 0), "ok", "hosts"),
                    ("Offline", Fmt.N(c.Dbl("offline"), 0), "", "hosts"),
                    ("New / not approved", Fmt.N(c.Dbl("new"), 0), c.Num("new") > 0 ? "warn" : "ok", "hosts"),
                };
            },
            Lists = d => new() { ("New devices online now", d.List("new").Select(x => (x?.ToString() ?? "", "not approved yet", "")).ToList()) },
        },
        Views = new()
        {
            new()
            {
                Key = "hosts", Label = "Devices", Icon = "network", Route = _ => "overview", Pick = d => d.Rows("hosts"), Id = it => it.Txt("id"),
                Title = it => it.Txt("name") != "" ? it.Txt("name") : it.Txt("dns") != "" ? it.Txt("dns") : it.Txt("ip"),
                Subtitle = it => Fmt.Join(it.Txt("ip"), it.Txt("vendor")),
                Status = it => it.IsOn("online") ? (it.IsOn("known") ? ("Online", "ok") : ("New · online", "warn")) : (it.IsOn("known") ? ("Offline", "") : ("New · offline", "warn")),
                Badges = it => new() { (it.IsOn("known") ? "Approved" : "Not approved", "") },
                Fields = new() { new("ip", "Address"), new("mac", "MAC"), new("vendor", "Maker"), new("dns", "DNS name"), new("first", "First seen", "date") },
                GroupBy = new() { ("Status", it => it.IsOn("known") ? "Approved" : "Not approved"), ("Maker", it => it.Txt("vendor", "Unknown")) },
                Actions = new()
                {
                    new() { Label = "Approve (known device)", Route = "known", Icon = "check", Need = "modify", When = it => !it.IsOn("known"), Quick = true, Body = (it, _) => new() { ["id"] = it["id"]?.DeepClone() } },
                    new() { Label = "Rename", Route = "rename", Icon = "pencil", Need = "modify", Form = new() { new() { Key = "name", Label = "Name", Init = it => it.Txt("name") } }, Body = (it, f) => { var b = CopyObj(f); b["id"] = it["id"]?.DeepClone(); return b; } },
                    new() { Label = "Forget", Route = "forget", Icon = "trash", Danger = true, Need = "full", Confirm = "yes", ConfirmName = it => it.Txt("ip"), Body = (it, _) => new() { ["id"] = it["id"]?.DeepClone() } },
                },
                Empty = "No devices seen yet.",
            },
        },
    };

    static CSpec SpecKasm() => new()
    {
        Area = "kasm", Title = "Workspaces (Kasm)", Sub = "Browsers and desktops that run in a window — sessions, users, installed workspaces and the host's capacity", Icon = "monitor", Group = "platform",
        Web = _ => Env.App("kasm") + "/",
        Overview = new()
        {
            Route = "overview",
            Tiles = d =>
            {
                var c = d?["counts"];
                return new()
                {
                    ("Running sessions", Fmt.N(c.Dbl("sessions"), 0), c.Num("sessions") > 0 ? "ok" : "", "sessions"),
                    ("Users", Fmt.N(c.Dbl("users"), 0), "", "users"),
                    ("Workspaces installed", Fmt.N(c.Dbl("images"), 0), c.Num("images") > 0 ? "ok" : "warn", "images"),
                    ("Hosts", Fmt.N(c.Dbl("servers"), 0), "", "servers"),
                };
            },
            Lists = d => new() { ("Hosts", d.Rows("servers").Select(s => (s.Txt("name"), $"{s.Txt("status")} · {s.Txt("cores")} cores · {s.Txt("mem_gb")} GB · {s.Txt("sessions")} sessions", "")).ToList()) },
        },
        Views = new()
        {
            new() { Key = "sessions", Label = "Sessions", Icon = "monitor", Route = _ => "overview", Pick = d => d.Rows("sessions"), Id = it => it.Txt("id"), Title = it => it.Txt("name"), Subtitle = it => $"{it.Txt("user")} · {it.Txt("host")}", Status = it => (it.Txt("status", "running"), "ok"), Fields = new() { new("started", "Started", "date"), new("expires", "Ends", "date") }, Empty = "No one is using a workspace right now." },
            new() { Key = "images", Label = "Workspaces", Icon = "box", Route = _ => "overview", Pick = d => d.Rows("images"), Id = it => it.Txt("id"), Title = it => it.Txt("name"), Subtitle = it => it.Txt("desc"), Status = it => it.IsOn("enabled") ? ("Available", "ok") : ("Off", ""), Badges = it => new() { ($"{it.Txt("cores")} cores", ""), ($"{it.Txt("memory_gb")} GB", "") }, Empty = "No workspaces installed yet — open Kasm → Workspaces → Registry and install Chrome, Firefox or an Ubuntu desktop." },
            new() { Key = "users", Label = "Users", Icon = "users", Route = _ => "overview", Pick = d => d.Rows("users"), Id = it => it.Txt("id"), Title = it => it.Txt("name"), Subtitle = it => Fmt.Join(it.Txt("full"), it.Txt("groups")), Status = it => it.IsOn("disabled") ? ("Disabled", "warn") : it.IsOn("locked") ? ("Locked", "crit") : ("Active", "ok"), Fields = new() { new("last", "Last session", "date"), new("created", "Created", "date"), new("realm", "Sign-in") }, Empty = "No users." },
            new() { Key = "servers", Label = "Hosts", Icon = "server", Route = _ => "overview", Pick = d => d.Rows("servers"), Id = it => it.Txt("id"), Title = it => it.Txt("name"), Subtitle = it => $"{it.Txt("zone")} · agent {it.Txt("agent")}", Status = it => it.IsOn("enabled") && it.Txt("status") == "running" ? ("Running", "ok") : (it.Txt("status", "Off"), "warn"), Badges = it => new() { ($"{it.Txt("cores")} cores", ""), ($"{it.Txt("mem_gb")} GB", ""), ($"{it.Txt("sessions")} sessions", "") }, Empty = "No hosts." },
        },
    };

    static CSpec SpecAi() => new()
    {
        Area = "ai", Title = "AI models", Sub = "The private language model server — powers the assistant and the knowledge chat; nothing leaves the office", Icon = "sparkles", Group = "platform",
        Overview = new()
        {
            Route = "overview",
            Tiles = d =>
            {
                var c = d?["counts"];
                return new()
                {
                    ("Models", Fmt.N(c.Dbl("models"), 0), "", "models"),
                    ("In memory now", Fmt.N(c.Dbl("loaded"), 0), c.Num("loaded") > 0 ? "ok" : "", "models"),
                    ("Disk used", $"{c.Dbl("disk_gb")} GB", "", "models"),
                    ("Downloading", Fmt.N(c.Dbl("pulling"), 0), c.Num("pulling") > 0 ? "warn" : "", "models"),
                    ("Server", d.Txt("version") != "" ? "v" + d.Txt("version") : "—", d.Txt("version") != "" ? "ok" : "crit", ""),
                };
            },
            Lists = d => new()
            {
                ("Downloads", d.Rows("pulls").Select(p => (p.Txt("name"), p.Txt("error") != "" ? "failed: " + p.Txt("error") : p.IsOn("finished") ? "done" : $"{p.Txt("status")}{(p.Dbl("total") > 0 ? $" · {Math.Round(100 * p.Dbl("done") / p.Dbl("total"))} %" : "")}", "")).ToList()),
            },
        },
        Views = new()
        {
            new()
            {
                Key = "models", Label = "Models", Icon = "sparkles", Route = _ => "overview", Pick = d => d.Rows("models"), Id = it => it.Txt("id"),
                Title = it => it.Txt("name"), Subtitle = it => Fmt.Join(it.Txt("params"), it.Txt("family"), it.Txt("quant")),
                Status = it => it.IsOn("loaded") ? ("In memory", "ok") : ("On disk", ""),
                Badges = it => new() { ($"{it.Txt("size_gb")} GB", "") },
                Fields = new() { new("size_gb", "Size (GB)"), new("loaded_gb", "Memory used (GB)"), new("modified", "Last changed", "date"), new("expires", "Unloads at", "date") },
                Actions = new()
                {
                    new() { Label = "Try a prompt", Route = "test", Icon = "play", Need = "modify", Form = new() { new() { Key = "prompt", Label = "Prompt", Placeholder = "Summarise our leave policy in two lines" } }, Body = (it, f) => { var b = CopyObj(f); b["id"] = it["id"]?.DeepClone(); return b; } },
                    new() { Label = "Unload from memory", Route = "unload", Icon = "pause", Need = "modify", When = it => it.IsOn("loaded"), Body = (it, _) => new() { ["id"] = it["id"]?.DeepClone() } },
                    new() { Label = "Remove", Route = "delete", Icon = "trash", Danger = true, Need = "full", Confirm = "yes", ConfirmName = it => it.Txt("name"), Body = (it, _) => new() { ["id"] = it["id"]?.DeepClone() } },
                },
                Toolbar = new() { new() { Label = "Download a model", Route = "pull", Icon = "plus", Need = "full", Form = new() { new() { Key = "name", Label = "Model name", Required = true, Placeholder = "qwen2.5:3b-instruct" } } } },
                Empty = "No models yet.",
            },
        },
    };

    static CSpec SpecWifi() => new()
    {
        Area = "wifi", Title = "Wi-Fi & switches", Sub = "TP-Link Omada — access points, the switch, who's connected, Wi-Fi networks, PoE, firmware, guests", Icon = "wifi", Group = "network",
        Web = d => d?["controller"].IsOn("running") == true ? d?["controller"].Txt("web") : null,
        Overview = new()
        {
            Route = "overview",
            Tiles = d =>
            {
                var c = d?["counts"]; var ctl = d?["controller"]; var dash = d?["dash"];
                return new()
                {
                    ("Access points", $"{c.Num("aps_up")}/{c.Num("aps")}", c.Num("aps_up") == c.Num("aps") ? "ok" : "warn", "devices"),
                    ("Switches", Fmt.N(c.Dbl("switches"), 0), "", "devices"),
                    ("Clients", ctl.IsOn("connected") ? Fmt.N(c.Dbl("clients"), 0) : "—", "", "clients"),
                    ("Wi-Fi / wired", ctl.IsOn("connected") ? $"{c.Num("wireless")} / {c.Num("wired")}" : "—", "", "clients"),
                    ("Ports in use", c.Num("ports") > 0 ? $"{c.Num("ports_up")}/{c.Num("ports")}" : "—", "", "ports"),
                    ("PoE", c.Dbl("poe_budget") > 0 ? $"{c.Txt("poe_w")} of {c.Txt("poe_budget")} W" : "—", c.Dbl("poe_budget") > 0 && c.Dbl("poe_w") / c.Dbl("poe_budget") > 0.8 ? "warn" : "ok", "ports"),
                    ("Wi-Fi networks", Fmt.N(c.Dbl("ssids"), 0), "", "ssids"),
                    ("Open alerts", Fmt.N(c.Dbl("alerts"), 0), c.Num("alerts") > 0 ? "warn" : "ok", "logs"),
                    ("Nearby networks", Fmt.N(c.Dbl("rogue"), 0), "", "rogue"),
                    ("Not in the controller", Fmt.N(c.Dbl("unmanaged"), 0), c.Num("unmanaged") > 0 ? "warn" : "ok", "devices"),
                    ("Waiting for adoption", Fmt.N(c.Dbl("pending"), 0), c.Num("pending") > 0 ? "warn" : "", "devices"),
                    ("Switch traffic 24 h", dash?["traffic24h"] != null ? $"{Math.Round(dash["traffic24h"].Dbl("switch"))} MB" : "—", "", "ports"),
                    ("Controller", ctl.IsOn("connected") ? $"v{ctl.Txt("version")}" : ctl.IsOn("running") ? "Not connected" : "Down", ctl.IsOn("connected") ? "ok" : ctl.IsOn("running") ? "warn" : "crit", "controller"),
                };
            },
            Lists = d =>
            {
                var dash = d?["dash"];
                var probs = d.Rows("devices").Where(x => !x.IsOn("up")).Select(x => (x.Txt("name"), x.Txt("status"), "crit")).ToList();
                foreach (var e in d.List("errors")) probs.Add((e?.ToString() ?? "", "controller", "warn"));
                var chans = dash.Rows("channels2g").Select(c => ($"2.4 GHz ch {c.Txt("channel")}", $"{c.Txt("aps")} AP · {c.Txt("clients")} client(s) · {c.Num("util")}% busy", c.Dbl("util") > 70 ? "warn" : ""))
                    .Concat(dash.Rows("channels5g").Select(c => ($"5 GHz ch {c.Txt("channel")}", $"{c.Txt("aps")} AP · {c.Txt("clients")} client(s) · {c.Num("util")}% busy", c.Dbl("util") > 70 ? "warn" : ""))).ToList();
                var busy = d.Rows("clients").OrderByDescending(c => c.Dbl("down") + c.Dbl("up")).Take(6).Select(c => (c.Txt("name"), $"{((c.Dbl("down") + c.Dbl("up")) / 1e9):0.0} GB", "")).ToList();
                var freqs = dash.Rows("freq").Select(f => (f.Txt("wifiProtocol"), $"{f.Txt("totalClients")} client(s) · 2.4 GHz {f.Txt("clients2g")} · 5 GHz {f.Txt("clients5g")}", "")).ToList();
                return new() { ("Problems", probs), ("Wi-Fi channels in use", chans), ("Busiest devices (traffic)", busy), ("Wi-Fi standards", freqs) };
            },
        },
        Views = new()
        {
            new()
            {
                Key = "devices", Label = "Access points & switches", Icon = "wifi", Route = _ => "overview", Pick = d => d.Rows("devices"), Id = it => it.Txt("id"),
                Title = it => it.Txt("name"), Subtitle = it => Fmt.Join(it.Txt("model"), it.Txt("ip"), it.Txt("mac")),
                Status = it => (it.Txt("status"), it.IsOn("up") ? "ok" : it.IsOn("pending") ? "warn" : "crit"),
                IconOf = it => it.Txt("type") == "switch" ? "network" : "wifi",
                Badges = it => BadgesOf(it.Txt("type") == "switch" ? "Switch" : "Access point", !it.IsOn("managed") ? ("Not in the controller", "warn") : "", it.IsOn("upgrade") ? ("Firmware update", "warn") : "", it["clients"] != null ? $"{it.Num("clients")} client(s)" : "", it.Dbl("poe_total") > 0 ? $"PoE {it.Txt("poe_used")}/{it.Txt("poe_total")} W" : ""),
                Meter = it => it["cpu"] != null ? (it.Dbl("cpu"), $"CPU {it.Txt("cpu")}% · memory {it.Txt("mem")}%") : null,
                Fields = new() { new("firmware", "Firmware"), new("uptime", "Up for"), new("sn", "Serial"), new("site", "Site"), new("web", "Its own page") },
                Filters = new() { ("Access points", it => it.Txt("type") != "switch"), ("Switches", it => it.Txt("type") == "switch"), ("Offline", it => !it.IsOn("up")), ("Not in the controller", it => !it.IsOn("managed")) },
                Panels = new()
                {
                    new() { Title = "Radios", Route = it => it.IsOn("managed") && it.Txt("type") == "ap" ? $"radios?site_id={it.Txt("site_id")}&mac={it.Txt("mac")}" : null, Pick = d => d?["radios"], Cols = new[] { "band", "on", "channel", "width", "power", "mode", "util", "traffic", "errors" } },
                    new() { Title = "Ports", Route = it => it.IsOn("managed") && it.Txt("type") == "switch" ? $"ports_of?mac={it.Txt("mac")}" : null, Pick = d => d?["ports"], Cols = new[] { "port", "name", "up", "speed", "poe_w", "who", "profile" } },
                },
                Actions = new()
                {
                    new() { Label = "Blink its LED", Route = "device", Icon = "zap", Need = "modify", Quick = true, When = it => it.IsOn("managed") && it.IsOn("up"), Body = (it, _) => new() { ["do"] = "locate", ["site_id"] = it.Txt("site_id"), ["mac"] = it.Txt("mac") } },
                    new() { Label = "Rename", Route = "device", Icon = "pencil", Need = "modify", When = it => it.IsOn("managed"), Form = new() { new() { Key = "name", Label = "Name (e.g. AP 2nd floor east)", Required = true, Init = it => it.Txt("name") } }, Body = (it, f) => new() { ["do"] = "rename", ["site_id"] = it.Txt("site_id"), ["mac"] = it.Txt("mac"), ["type"] = it.Txt("type"), ["name"] = f.Txt("name") } },
                    new() { Label = "Radio settings", Route = "radio", Icon = "signal", Need = "full", When = it => it.IsOn("managed") && it.Txt("type") == "ap", Form = new() { new() { Key = "band", Label = "Band", Type = "select", Required = true, Options = (_, _) => new() { ("2g", "2.4 GHz"), ("5g", "5 GHz") }, Init = _ => "5g" }, new() { Key = "on", Label = "Radio on", Type = "checkbox", Init = _ => true }, new() { Key = "power", Label = "Transmit power", Type = "select", Options = (_, _) => new() { ("auto", "Auto"), ("high", "High"), ("medium", "Medium"), ("low", "Low") }, Init = _ => "auto" } }, Body = (it, f) => { var b = CopyObj(f); b["site_id"] = it.Txt("site_id"); b["mac"] = it.Txt("mac"); return b; } },
                    new() { Label = "LED", Route = "device", Icon = "sliders", Need = "modify", When = it => it.IsOn("managed"), Form = new() { new() { Key = "led", Label = "LED", Type = "select", Options = (_, _) => new() { ("site", "Follow site setting"), ("on", "On"), ("off", "Off") }, Init = _ => "site" } }, Body = (it, f) => new() { ["do"] = "led", ["site_id"] = it.Txt("site_id"), ["mac"] = it.Txt("mac"), ["type"] = it.Txt("type"), ["led"] = f.Txt("led") } },
                    new() { Label = "Upgrade firmware", Route = "device", Icon = "upload", Need = "full", Confirm = "type", ConfirmName = it => it.Txt("name"), When = it => it.IsOn("managed") && it.IsOn("upgrade"), Body = (it, _) => new() { ["do"] = "upgrade", ["site_id"] = it.Txt("site_id"), ["mac"] = it.Txt("mac") } },
                    new() { Label = "Adopt", Route = "adopt", Icon = "plus", Need = "full", When = it => it.IsOn("pending"), Form = new() { new() { Key = "username", Label = "Device's current username", Required = true, Init = _ => "admin" }, new() { Key = "password", Label = "Device's current password", Type = "password", Required = true } }, Body = (it, f) => { var b = CopyObj(f); b["site_id"] = it.Txt("site_id"); b["mac"] = it.Txt("mac"); return b; } },
                    new() { Label = "Reboot", Route = "device", Icon = "power", Need = "full", Danger = true, Confirm = "type", ConfirmName = it => it.Txt("name"), When = it => it.IsOn("managed") && it.IsOn("up"), Body = (it, _) => new() { ["do"] = "reboot", ["site_id"] = it.Txt("site_id"), ["mac"] = it.Txt("mac") } },
                    new() { Label = "Forget (remove & factory reset)", Route = "device", Icon = "trash", Need = "full", Danger = true, Confirm = "type", ConfirmName = it => it.Txt("name"), When = it => it.IsOn("managed"), Body = (it, _) => new() { ["do"] = "forget", ["site_id"] = it.Txt("site_id"), ["mac"] = it.Txt("mac") } },
                },
                Toolbar = new()
                {
                    new() { Label = "Connect the controller", Route = "connect", Icon = "link", Need = "full", Form = new() { new() { Key = "client_id", Label = "Open API client ID", Required = true, Hint = "Controller → Settings → Platform Integration → Open API → Add New App (Client mode, Administrator)" }, new() { Key = "client_secret", Label = "Client secret", Type = "password", Required = true } } },
                    new() { Label = "Refresh", Route = "refresh", Icon = "refresh", Body = (_, _) => new() },
                },
            },
            new()
            {
                Key = "ports", Label = "Switch ports", Icon = "network", Route = _ => "overview", Pick = d => d.Rows("ports"), Id = it => it.Txt("id"),
                Title = it => $"{it.Txt("port")} · {it.Txt("name")}", Subtitle = it => Fmt.Join(it.Txt("who") != "" ? it.Txt("who") : it.IsOn("up") ? "" : "nothing plugged in", it.Txt("switch")),
                Status = it => !it.IsOn("enabled") ? ("Switched off", "warn") : it.IsOn("up") ? ($"{it.Txt("speed")} {it.Txt("duplex")}".Trim(), "ok") : ("No link", ""),
                Badges = it => BadgesOf(it.IsOn("poe_on") && it.Dbl("poe_w") > 0 ? ($"PoE {it.Txt("poe_w")} W", "info") : it.IsOn("poe_capable") ? (it.IsOn("poe_on") ? "PoE on" : "PoE off") : "", it.IsOn("uplink") ? ("Uplink", "info") : "", it.IsOn("lag") ? "LAG" : "", it.Txt("profile") is not ("" or "All") ? it.Txt("profile") : ""),
                Fields = new() { new("rx", "Received", "bytes"), new("tx", "Sent", "bytes"), new("profile", "Profile (VLANs)") },
                Filters = new() { ("In use", it => it.IsOn("up")), ("Free", it => !it.IsOn("up") && it.IsOn("enabled")), ("PoE powering something", it => it.Dbl("poe_w") > 0), ("Switched off", it => !it.IsOn("enabled")) },
                GroupBy = new() { ("Switch", it => it.Txt("switch")) },
                Sorts = new() { ("Port number", ByNum(it => it.Dbl("port"), false)), ("Most traffic", ByNum(it => it.Dbl("rx") + it.Dbl("tx"))), ("Most PoE", ByNum(it => it.Dbl("poe_w"))) },
                Actions = new()
                {
                    new() { Label = "PoE power-cycle (restart the device)", Route = "port", Icon = "refresh", Need = "modify", Confirm = "yes", ConfirmName = it => $"{it.Txt("switch")} port {it.Txt("port")}", When = it => it.IsOn("poe_on"), Quick = true, Body = (it, _) => new() { ["do"] = "poe_cycle", ["site_id"] = it.Txt("site_id"), ["switch_mac"] = it.Txt("switch_mac"), ["port"] = it["port"]?.DeepClone() } },
                    new() { Label = "Rename port", Route = "port", Icon = "pencil", Need = "modify", Form = new() { new() { Key = "name", Label = "Port name (e.g. Reception PC)", Required = true, Init = it => it.Txt("name") } }, Body = (it, f) => new() { ["do"] = "rename", ["site_id"] = it.Txt("site_id"), ["switch_mac"] = it.Txt("switch_mac"), ["port"] = it["port"]?.DeepClone(), ["name"] = f.Txt("name") } },
                    new() { Label = "PoE off", Route = "port", Icon = "power", Need = "full", Confirm = "yes", ConfirmName = it => $"{it.Txt("switch")} port {it.Txt("port")}", When = it => it.IsOn("poe_capable") && it.IsOn("poe_on"), Body = (it, _) => new() { ["do"] = "poe_off", ["site_id"] = it.Txt("site_id"), ["switch_mac"] = it.Txt("switch_mac"), ["port"] = it["port"]?.DeepClone() } },
                    new() { Label = "PoE on", Route = "port", Icon = "zap", Need = "modify", When = it => it.IsOn("poe_capable") && !it.IsOn("poe_on"), Body = (it, _) => new() { ["do"] = "poe_on", ["site_id"] = it.Txt("site_id"), ["switch_mac"] = it.Txt("switch_mac"), ["port"] = it["port"]?.DeepClone() } },
                    new() { Label = "Switch port off", Route = "port", Icon = "x", Need = "full", Danger = true, Confirm = "type", ConfirmName = it => $"port {it.Txt("port")}", When = it => it.IsOn("enabled") && !it.IsOn("uplink"), Body = (it, _) => new() { ["do"] = "off", ["site_id"] = it.Txt("site_id"), ["switch_mac"] = it.Txt("switch_mac"), ["port"] = it["port"]?.DeepClone() } },
                    new() { Label = "Switch port on", Route = "port", Icon = "check", Need = "modify", When = it => !it.IsOn("enabled"), Body = (it, _) => new() { ["do"] = "on", ["site_id"] = it.Txt("site_id"), ["switch_mac"] = it.Txt("switch_mac"), ["port"] = it["port"]?.DeepClone() } },
                },
                Empty = "Adopt the switch in the controller to manage its ports.",
            },
            new()
            {
                Key = "clients", Label = "Connected now", Icon = "users", Route = _ => "overview", Pick = d => d.Rows("clients"), Id = it => it.Txt("id"),
                Title = it => it.Txt("name"), Subtitle = it => Fmt.Join(it.Txt("ip"), it.Txt("mac"), it.Txt("vendor"), it.Txt("category")),
                Status = it => it.IsOn("blocked") ? ("Blocked", "crit") : it.IsOn("wireless") ? ($"{it.Txt("ssid", "Wi-Fi")}{(it.Txt("band") != "" ? " · " + it.Txt("band") : "")}", it["rssi"] != null && it.Dbl("rssi") < -75 ? "warn" : "ok") : ($"Wired{(it.Txt("port") != "" ? " · port " + it.Txt("port") : "")}", "ok"),
                Badges = it => BadgesOf(it.IsOn("wireless") ? (it.Txt("ap") != "" ? $"via {it.Txt("ap")}" : "") : it.Txt("switch"), it["rssi"] != null ? $"{it.Txt("rssi")} dBm" : "", it.Txt("network") is not ("" or "Default") ? it.Txt("network") : "", it.Num("vlan") > 1 ? $"VLAN {it.Num("vlan")}" : "", it.IsOn("guest") ? "Guest" : ""),
                Fields = new() { new("down", "Downloaded", "bytes"), new("up", "Uploaded", "bytes"), new("uptime", "Connected for", "secs"), new("host", "Host name"), new("os", "System"), new("rx_rate", "Link rate ↓ (Mbps)"), new("tx_rate", "Link rate ↑ (Mbps)"), new("snr", "SNR (dB)") },
                Filters = new() { ("Wi-Fi", it => it.IsOn("wireless")), ("Wired", it => !it.IsOn("wireless")), ("Weak signal", it => it["rssi"] != null && it.Dbl("rssi") < -75), ("Guests", it => it.IsOn("guest")), ("Blocked", it => it.IsOn("blocked")) },
                GroupBy = new() { ("Access point / switch", it => it.Txt("ap") != "" ? it.Txt("ap") : it.Txt("switch", "—")), ("Wi-Fi network", it => it.Txt("ssid", "Wired")), ("Device type", it => it.Txt("category", "—")), ("Vendor", it => it.Txt("vendor", "—")) },
                Sorts = new() { ("Most traffic", ByNum(it => it.Dbl("down") + it.Dbl("up"))), ("Weakest signal", ByNum(it => it.Dbl("rssi"), false)), ("Longest connected", ByNum(it => it.Dbl("uptime"))) },
                Panels = new() { new() { Title = "Connections (7 days)", Route = it => $"client_history?site_id={it.Txt("site_id")}&mac={it.Txt("mac")}", Pick = d => d?["history"], Cols = new[] { "when", "until", "minutes", "event", "where" } } },
                Actions = new()
                {
                    new() { Label = "Name it", Route = "client", Icon = "pencil", Need = "modify", Form = new() { new() { Key = "name", Label = "Name (e.g. Ritesh's laptop)", Required = true, Init = it => it.Txt("name") } }, Body = (it, f) => new() { ["do"] = "rename", ["site_id"] = it.Txt("site_id"), ["mac"] = it.Txt("mac"), ["name"] = f.Txt("name") } },
                    new() { Label = "Reconnect", Route = "client", Icon = "refresh", Need = "modify", When = it => it.IsOn("wireless"), Body = (it, _) => new() { ["do"] = "reconnect", ["site_id"] = it.Txt("site_id"), ["mac"] = it.Txt("mac"), ["name"] = it.Txt("name") } },
                    new() { Label = "Speed limit", Route = "client", Icon = "gauge", Need = "full", Form = new() { new() { Key = "down", Label = "Download limit (Mbps, 0 = none)", Type = "number", Init = _ => 0 }, new() { Key = "up", Label = "Upload limit (Mbps, 0 = none)", Type = "number", Init = _ => 0 } }, Body = (it, f) => { var b = CopyObj(f); b["do"] = "limit"; b["site_id"] = it.Txt("site_id"); b["mac"] = it.Txt("mac"); return b; } },
                    new() { Label = "Disconnect", Route = "client", Icon = "x", Need = "full", When = it => it.IsOn("wireless"), Body = (it, _) => new() { ["do"] = "disconnect", ["site_id"] = it.Txt("site_id"), ["mac"] = it.Txt("mac"), ["name"] = it.Txt("name") } },
                    new() { Label = "Block", Route = "client", Icon = "lock", Need = "full", Danger = true, Confirm = "yes", ConfirmName = it => it.Txt("name"), When = it => !it.IsOn("blocked"), Multi = true, Body = (it, _) => new() { ["do"] = "block", ["site_id"] = it.Txt("site_id"), ["mac"] = it.Txt("mac"), ["name"] = it.Txt("name") } },
                    new() { Label = "Unblock", Route = "client", Icon = "unlock", Need = "full", When = it => it.IsOn("blocked"), Body = (it, _) => new() { ["do"] = "unblock", ["site_id"] = it.Txt("site_id"), ["mac"] = it.Txt("mac"), ["name"] = it.Txt("name") } },
                },
                Empty = "Connect the controller and adopt the access points / switch to see who's on the network.",
            },
            new()
            {
                Key = "known", Label = "Known devices (history)", Icon = "history", Section = "Insight", Route = _ => "insight", Pick = d => d.Rows("known"), Id = it => it.Txt("id"),
                Title = it => it.Txt("name"), Subtitle = it => it.Txt("mac"),
                Status = it => it.IsOn("blocked") ? ("Blocked", "crit") : (it.IsOn("wireless") ? "Wi-Fi" : "Wired", ""),
                Fields = new() { new("last", "Last seen", "epoch"), new("duration", "Connected for", "secs"), new("down", "Downloaded", "bytes"), new("up", "Uploaded", "bytes") },
                Sorts = new() { ("Last seen", ByNum(it => it.Dbl("last"))), ("Most traffic", ByNum(it => it.Dbl("down") + it.Dbl("up"))) },
                Actions = new() { new() { Label = "Unblock", Route = "client", Icon = "unlock", Need = "full", When = it => it.IsOn("blocked"), Body = (it, _) => new() { ["do"] = "unblock", ["site_id"] = it.Txt("site_id"), ["mac"] = it.Txt("mac"), ["name"] = it.Txt("name") } } },
            },
            new()
            {
                Key = "rogue", Label = "Nearby Wi-Fi (rogue APs)", Icon = "danger", Section = "Insight", Route = _ => "insight", Pick = d => d.Rows("rogue"), Id = it => it.Txt("id"),
                Title = it => it.Txt("ssid"), Subtitle = it => Fmt.Join(it.Txt("bssid"), it.Txt("vendor"), it.Txt("security")),
                Badges = it => BadgesOf(it.Txt("channel") != "" ? $"ch {it.Txt("channel")}" : "", it["signal"] != null ? $"{it.Txt("signal")} dBm" : ""),
                Fields = new() { new("seen", "Last seen", "epoch") },
                Toolbar = new() { new() { Label = "Scan now", Route = "rogue_scan", Icon = "search", Need = "modify", Body = (_, _) => new() } },
                Empty = "No other Wi-Fi networks recorded yet — press “Scan now”.",
            },
            new()
            {
                Key = "ssids", Label = "Wi-Fi networks", Icon = "signal", Section = "Settings", Route = _ => "overview", Pick = d => d.Rows("ssids"), Id = it => it.Txt("id"),
                Title = it => it.Txt("name"), Subtitle = it => Fmt.Join(it.Txt("security"), it.Txt("band"), it.Txt("group")),
                Status = it => it["enabled"] != null && !it.IsOn("enabled") ? ("Off", "warn") : ($"{it.Num("clients")} client(s)", "ok"),
                Badges = it => BadgesOf(it.IsOn("guest") ? ("Guest (isolated)", "info") : "", it.IsOn("hidden") ? "Hidden" : "", it.Txt("vlan") != "" ? "VLAN" : ""),
                Actions = new()
                {
                    new() { Label = "Change Wi-Fi password", Route = "ssid", Icon = "key", Need = "full", Confirm = "type", ConfirmName = it => it.Txt("name"), When = it => it.Txt("security") == "WPA Personal", Form = new() { new() { Key = "password", Label = "New password (8–63 characters)", Type = "password", Required = true } }, Body = (it, f) => new() { ["do"] = "password", ["site_id"] = it.Txt("site_id"), ["wlan"] = it.Txt("wlan"), ["id"] = it["id"]?.DeepClone(), ["password"] = f.Txt("password") } },
                    new() { Label = "Hide the name", Route = "ssid", Icon = "eye", Need = "full", Confirm = "yes", ConfirmName = it => it.Txt("name"), When = it => !it.IsOn("hidden"), Body = (it, _) => new() { ["do"] = "hide", ["site_id"] = it.Txt("site_id"), ["wlan"] = it.Txt("wlan"), ["id"] = it["id"]?.DeepClone() } },
                    new() { Label = "Show the name", Route = "ssid", Icon = "eye", Need = "full", When = it => it.IsOn("hidden"), Body = (it, _) => new() { ["do"] = "show", ["site_id"] = it.Txt("site_id"), ["wlan"] = it.Txt("wlan"), ["id"] = it["id"]?.DeepClone() } },
                    new() { Label = "Make it a guest network (isolated)", Route = "ssid", Icon = "shield", Need = "full", Confirm = "yes", ConfirmName = it => it.Txt("name"), When = it => !it.IsOn("guest"), Body = (it, _) => new() { ["do"] = "guest_on", ["site_id"] = it.Txt("site_id"), ["wlan"] = it.Txt("wlan"), ["id"] = it["id"]?.DeepClone() } },
                    new() { Label = "Make it a normal network", Route = "ssid", Icon = "users", Need = "full", Confirm = "yes", ConfirmName = it => it.Txt("name"), When = it => it.IsOn("guest"), Body = (it, _) => new() { ["do"] = "guest_off", ["site_id"] = it.Txt("site_id"), ["wlan"] = it.Txt("wlan"), ["id"] = it["id"]?.DeepClone() } },
                },
                Empty = "Wi-Fi networks appear once the controller manages the access points.",
            },
            new()
            {
                Key = "lans", Label = "Networks & VLANs", Icon = "layers", Section = "Settings", Route = _ => "overview", Pick = d => d.Rows("lans"), Id = it => it.Txt("id"),
                Title = it => it.Txt("name"), Subtitle = it => Fmt.Join($"VLAN {it.Txt("vlan")}", it.Txt("subnet")),
                Badges = it => BadgesOf(it.IsOn("dhcp") ? $"DHCP {it.Txt("range")}" : "No DHCP here", it.IsOn("igmp") ? "IGMP snooping" : ""),
            },
            new()
            {
                Key = "logs", Label = "Alerts & events", Icon = "bell", Section = "Insight", Route = _ => "logs", Pick = d => d.Rows("logs"), Id = it => it.Txt("id"),
                Title = it => it.Txt("text"), Subtitle = it => Fmt.Join(it.Txt("kind"), it.Txt("module")),
                Status = it => it.Txt("kind") == "Alert" ? (it.IsOn("resolved") ? ("Resolved", "ok") : ("Alert", "warn")) : ("Event", ""),
                Fields = new() { new("time", "When", "epoch") },
                Filters = new() { ("Alerts", it => it.Txt("kind") == "Alert"), ("Unresolved", it => it.Txt("kind") == "Alert" && !it.IsOn("resolved")), ("Events", it => it.Txt("kind") == "Event") },
                GroupBy = new() { ("Module", it => it.Txt("module", "—")) },
                Actions = new() { new() { Label = "Mark resolved", Route = "resolve_alerts", Icon = "check", Need = "modify", Multi = true, When = it => it.Txt("kind") == "Alert" && !it.IsOn("resolved"), Body = (it, _) => new() { ["site_id"] = it.Txt("site_id"), ["id"] = it["id"]?.DeepClone() } } },
                Toolbar = new() { new() { Label = "Resolve all alerts", Route = "resolve_alerts", Icon = "check", Need = "modify", Confirm = "yes", ConfirmName = _ => "all alerts", Body = (_, _) => new() } },
                Empty = "No alerts or events in the last 7 days.",
            },
            new()
            {
                Key = "firmware", Label = "Firmware", Icon = "upload", Section = "Settings", Route = _ => "firmware", Pick = d => d.Rows("firmware"), Id = it => it.Txt("id"),
                Title = it => it.Txt("name"), Subtitle = it => $"{it.Txt("model")} · now {it.Txt("current")}",
                Status = it => it.IsOn("update") ? ($"{it.Txt("latest")} available", "warn") : ("Up to date", "ok"),
                Fields = new() { new("notes", "Release notes") },
                Actions = new() { new() { Label = "Upgrade now", Route = "device", Icon = "upload", Need = "full", Confirm = "type", ConfirmName = it => it.Txt("name"), When = it => it.IsOn("update"), Body = (it, _) => new() { ["do"] = "upgrade", ["site_id"] = it.Txt("site_id"), ["mac"] = it.Txt("mac") } } },
            },
            new()
            {
                Key = "vouchers", Label = "Guest vouchers", Icon = "ticket", Section = "Guests", Route = _ => "vouchers", Pick = d => d.Rows("groups"), Id = it => it.Txt("id"),
                Title = it => it.Txt("name"), Subtitle = it => $"{it.Txt("unused", "?")} unused of {it.Txt("total", "?")} · {Math.Round(it.Dbl("duration") / 60)} h each",
                Fields = new() { new("created", "Created", "epoch") },
                Panels = new() { new() { Title = "Unused codes (print these)", Route = it => $"voucher_codes?site_id={it.Txt("site_id")}&id={it.Txt("id")}", Pick = d => d?["codes"], Cols = new[] { "code", "minutes" } } },
                Toolbar = new() { new() { Label = "Create guest vouchers", Route = "vouchers", Icon = "plus", Need = "modify", Form = new() { new() { Key = "name", Label = "Name", Placeholder = "Visitors 20 Nov" }, new() { Key = "amount", Label = "How many codes", Type = "number", Init = _ => 10 }, new() { Key = "hours", Label = "Hours of internet per code", Type = "number", Init = _ => 8 }, new() { Key = "devices", Label = "Devices per code", Type = "number", Init = _ => 1 } } } },
                Empty = "No vouchers yet. Vouchers work on a guest Wi-Fi network with a voucher portal (set it up once in the controller: Site → Hotspot → Portal).",
            },
            new() { Key = "topology", Label = "Topology", Icon = "route", Section = "Insight", Route = _ => "topology", Pick = d => d.Rows("nodes").Where(n => !n.IsOn("edge")).ToList(), Id = it => it.Txt("id"), Title = it => it.Txt("name"), Subtitle = it => Fmt.Join(it.Txt("type"), it.Txt("model")), Badges = it => it["clients"] != null ? new() { ($"{it.Num("clients")} client(s)", "") } : new() },
            new()
            {
                Key = "controller", Label = "Controller", Icon = "server", Route = _ => "rf", Pick = d => d.Rows("rf"), Id = it => it.Txt("id"),
                Title = it => $"Site · {it.Txt("name")}",
                Subtitle = it => $"RF optimisation: {(Fmt.Join(it.IsOn("channels") ? "channels" : "", it.IsOn("widths") ? "channel widths" : "", it.IsOn("power") ? "transmit power" : "") is { Length: > 0 } j ? j : "off")}{(it.IsOn("auto") ? " · runs on a schedule" : "")}{(it.Txt("last") == "" ? " · never run" : "")}",
                Actions = new() { new() { Label = "Optimise Wi-Fi now (channels & power)", Route = "optimise", Icon = "sparkles", Need = "full", Confirm = "yes", ConfirmName = _ => "Wi-Fi optimisation", Body = (it, _) => new() { ["site_id"] = it.Txt("site_id") } } },
                Toolbar = new() { new() { Label = "Connect the controller", Route = "connect", Icon = "link", Need = "full", Form = new() { new() { Key = "client_id", Label = "Open API client ID", Required = true }, new() { Key = "client_secret", Label = "Client secret", Type = "password", Required = true } } } },
                Empty = "Connect the controller first.",
            },
        },
    };

    static CSpec SpecVault() => new()
    {
        Area = "vault", Title = "Vault admin", Sub = "Vaultwarden · people, organisations, settings", Icon = "key", Group = "people",
        Web = d => d.Txt("url"),
        Overview = new()
        {
            Route = "overview",
            Tiles = d =>
            {
                var c = d?["counts"];
                return new()
                {
                    ("People", Fmt.N(c.Dbl("users"), 0), "", "users"),
                    ("Active", Fmt.N(c.Dbl("active"), 0), "ok", "users"),
                    ("Invited", Fmt.N(c.Dbl("invited"), 0), "", ""),
                    ("Disabled", Fmt.N(c.Dbl("disabled"), 0), c.Num("disabled") > 0 ? "warn" : "", ""),
                    ("With 2FA", Fmt.N(c.Dbl("twofa"), 0), "ok", ""),
                    ("Organisations", Fmt.N(c.Dbl("orgs"), 0), "", "orgs"),
                    ("Items", Fmt.N(c.Dbl("items"), 0), "", ""),
                    ("Server", d.IsOn("alive") ? $"up · {d.Txt("version")}" : "down", d.IsOn("alive") ? "ok" : "crit", ""),
                };
            },
        },
        Views = new()
        {
            new()
            {
                Key = "users", Label = "People", Icon = "users", Route = _ => "users", Pick = d => d.Rows("users"), Id = it => it.Txt("id"),
                Title = it => it.Txt("name") != "" ? it.Txt("name") : it.Txt("email"), Subtitle = it => it.Txt("email"),
                Status = it => (it.Txt("status"), it.Txt("status") is "Enabled" or "Active" ? "ok" : "warn"),
                Badges = it => BadgesOf(it.IsOn("twofa") ? ("2FA", "ok") : ("No 2FA", "warn"), !it.IsOn("verified") ? "unverified" : ""),
                Fields = new() { new("last_active", "Last active", "ago"), new("created", "Created", "ago"), new("orgs", "Organisations", "list") },
                Actions = new()
                {
                    new() { Label = "Resend invite", Route = "user_resend", Body = (it, _) => new() { ["id"] = it["id"]?.DeepClone() } },
                    new() { Label = "Sign out everywhere", Route = "user_logout", Danger = true, Confirm = "yes", ConfirmName = it => it.Txt("email"), Body = (it, _) => new() { ["id"] = it["id"]?.DeepClone() } },
                    new() { Label = "Reset 2FA", Route = "user_reset_2fa", Danger = true, Confirm = "yes", ConfirmName = it => it.Txt("email"), Body = (it, _) => new() { ["id"] = it["id"]?.DeepClone() } },
                    new() { Label = "Enable", Route = "user_enable", Body = (it, _) => new() { ["id"] = it["id"]?.DeepClone() } },
                    new() { Label = "Disable", Route = "user_disable", Danger = true, Need = "full", Confirm = "yes", ConfirmName = it => it.Txt("email"), Body = (it, _) => new() { ["id"] = it["id"]?.DeepClone() } },
                    new() { Label = "Delete", Route = "user_delete", Danger = true, Need = "full", Confirm = "type", ConfirmName = it => it.Txt("email"), Body = (it, _) => new() { ["id"] = it["id"]?.DeepClone() } },
                },
                Toolbar = new() { new() { Label = "Invite", Route = "invite", Icon = "plus", Form = new() { new() { Key = "email", Label = "E-mail", Type = "email", Required = true } } } },
            },
            new() { Key = "orgs", Label = "Organisations", Icon = "building", Route = _ => "orgs", Pick = d => d.Rows("orgs"), Id = it => it.Txt("id"), Title = it => it.Txt("name"), Subtitle = it => it.Txt("email"), Empty = "No organisations yet." },
        },
    };
}

// Accounts and forms tab inside Onboarding (web: pages/Onboarding.tsx).
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Shell;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Pages;

public partial class OnboardingPage
{
    static readonly (string id, string label, string icon)[] ObStages =
    {
        ("invited", "Invited", "send"),
        ("submitted", "Form received", "file-text"),
        ("final", "Approved", "check"),
        ("running", "Setting up", "zap"),
        ("done", "Ready", "circle-check"),
    };
    static readonly Dictionary<string, string> ObTone = new()
    {
        ["invited"] = "info", ["submitted"] = "warn", ["final"] = "info", ["running"] = "info",
        ["done"] = "ok", ["failed"] = "crit", ["cancelled"] = "",
    };
    static readonly Dictionary<string, string> ObLabel = new()
    {
        ["invited"] = "Waiting for the joiner", ["submitted"] = "Needs HR review", ["final"] = "Queued",
        ["running"] = "Setting up", ["done"] = "Ready", ["failed"] = "Failed", ["cancelled"] = "Cancelled",
        ["ready"] = "Ready to approve",
    };
    static readonly Dictionary<string, string> ObFieldLabel = new()
    {
        ["first_name"] = "First name", ["last_name"] = "Last name", ["preferred_name"] = "Preferred name",
        ["personal_email"] = "Personal e-mail", ["mobile"] = "Mobile", ["date_of_birth"] = "Date of birth",
        ["nationality"] = "Nationality", ["address"] = "Address", ["emergency_name"] = "Emergency contact",
        ["emergency_phone"] = "Emergency phone", ["start_date"] = "Start date", ["notes"] = "Notes",
        ["emergency_relation"] = "Emergency relationship", ["blood_group"] = "Blood group",
        ["education"] = "Qualification", ["previous_employer"] = "Previous employer",
        ["languages"] = "Languages", ["shirt_size"] = "Shirt size", ["shoe_size"] = "Safety shoe size",
        ["dietary"] = "Dietary needs", ["request_company"] = "Asked for: company / site",
        ["request_department"] = "Asked for: department", ["request_title"] = "Job title (their words)",
        ["request_manager"] = "Their manager (their words)", ["request_access"] = "Needs access to",
    };
    static readonly string[] PresetKeys = { "dept", "title", "dash", "groups", "access", "devices", "software", "extras", "email", "ou" };

    string _obFlt = "open", _obQ = "", _obErr = "";

    static string ObUrl(string act) => $"{Api.Base}/portal/onboard/api/{act}";

    async Task LoadAccounts()
    {
        var (res, err, _) = await Api.Call("GET", ObUrl("list"));
        if (err != "") { _obErr = err; return; }
        _obErr = "";
        D["ob"] = res;
    }

    async Task<(JsonNode? data, string err)> ObPost(string act, JsonNode body)
    {
        var (res, err, _) = await Api.Call("POST", ObUrl(act), body);
        return (res, err);
    }

    static string ObDay(double t) => t <= 0 ? "—" : DateTimeOffset.FromUnixTimeSeconds((long)t).ToLocalTime().ToString("MMM d, yyyy");

    static Control ObTile(string label, string value, string tone, bool active, Action click)
    {
        var tc = U.Tone(tone);
        var bg = active ? Tokens.Mix(P.Glass, tc ?? P.Accent, 0.14f) : tc is Color c ? Tokens.Mix(P.Glass, c, 0.06f) : P.Glass;
        var bd = active ? (tc ?? P.Accent) : tc is Color b ? Tokens.With(b, 0.34f) : P.Line;
        var v = K.V(2);
        v.AddChild(K.Text(value, 24, tc is Color fc ? Tokens.Mix(fc, P.Text, 0.25f) : P.Text, 700).Ellipsis());
        v.AddChild(K.Text(label, 12, P.Muted).Ellipsis());
        var h = new Hit
        {
            Normal = K.Box(bg, 12, bd, 1, 12, 9),
            Hover = K.Box(Tokens.Mix(P.Glass, tc ?? P.Accent, 0.12f), 12, tc ?? P.LineHi, 1, 12, 9),
            Click = click,
            CustomMinimumSize = new Vector2(0, 74),
        };
        h.AddChild(v);
        return h;
    }

    static JsonObject ApplyPreset(JsonObject hr, JsonNode preset)
    {
        var n = (JsonObject)hr.DeepClone();
        foreach (var k in PresetKeys)
        {
            var pv = preset[k];
            if (pv == null) continue;
            if (pv is JsonArray pa && pa.Count == 0) continue;
            var ps = pv.ToString();
            if (pv is not JsonArray && ps == "") continue;
            if (k == "title" && hr.Txt("title") != "") continue;
            n[k] = pv.DeepClone();
        }
        return n;
    }

    static string? DateWarnText(string d)
    {
        var dt = Fmt.D(d);
        if (dt == null) return null;
        int days = (int)Math.Round((dt.Value.Date - DateTime.Today).TotalDays);
        if (days >= -30 && days <= 365) return null;
        return days < 0 ? $"This start date is {-days} days in the past — check it's right." : "This start date is more than a year away — check it's right.";
    }

    static List<(string id, string label)> ObjOpts(JsonNode? o, bool includeBlank = false, string blankLabel = "— pick —")
    {
        var l = new List<(string id, string label)>();
        if (includeBlank) l.Add(("", blankLabel));
        if (o is JsonObject jo) foreach (var kv in jo) l.Add((kv.Key, kv.Value?.ToString() ?? kv.Key));
        return l;
    }

    static List<(string id, string label)> PairOpts(JsonNode? arr, bool includeBlank = false, string blankLabel = "— pick —", bool swapOrder = false)
    {
        var l = new List<(string id, string label)>();
        if (includeBlank) l.Add(("", blankLabel));
        if (arr is JsonArray ja)
            foreach (var item in ja)
                if (item is JsonArray p && p.Count >= 2)
                    l.Add(swapOrder ? (p[1]?.ToString() ?? "", p[0]?.ToString() ?? "") : (p[0]?.ToString() ?? "", p[1]?.ToString() ?? ""));
        return l;
    }

    static List<(string id, string label)> StrOpts(JsonNode? arr) =>
        (arr as JsonArray ?? new JsonArray()).Select(x => x?.ToString() ?? "").Where(x => x != "").Select(x => (x, x)).ToList();

    static List<string> StrArr(JsonNode? n, string key) =>
        n.List(key).Select(x => x?.ToString() ?? "").Where(x => x != "").ToList();

    void ExportAccountsCsv(JsonNode d)
    {
        var companies = d["lookups"]?["companies"];
        var rows = new List<IEnumerable<object?>>
        {
            new[] { "Name", "Company", "Department", "Job title", "Username", "Status", "Requested", "Start date", "Asked by", "Created by" }
        };
        foreach (var r in d.Rows("items"))
        {
            var compKey = r["hr"].Txt("company") is { Length: > 0 } hc ? hc : r["invite"].Txt("company");
            rows.Add(new object?[]
            {
                r["invite"].Txt("name"),
                companies.Txt(compKey),
                r["hr"].Txt("dept"),
                r["hr"].Txt("title"),
                r["hr"].Txt("username"),
                r.Txt("status"),
                ObDay(r.Dbl("created")),
                r["hr"].Txt("start_date") is { Length: > 0 } hs ? hs : r["joiner"].Txt("start_date"),
                r["bypass"].Txt("requested_by"),
                r.Txt("by_name"),
            });
        }
        SaveCsv("onboarding.csv", rows);
    }

    void ViewAccounts(U u, bool embedded)
    {
        if (!AccountsAllowed)
        {
            if (!embedded) u.Header("Onboarding", "", "user-plus");
            u.Empty("Onboarding is not part of your access.");
            return;
        }
        if (_obErr != "" && D.GetValueOrDefault("ob") == null)
        {
            if (!embedded) u.Header("Onboarding", "", "user-plus");
            u.Empty(_obErr, "", "lucide:alert-circle", U.Small("Retry", () => _ = Reload(), "lucide:refresh-cw"));
            return;
        }
        var d = D.GetValueOrDefault("ob");
        if (d == null)
        {
            if (!embedded) u.Header("Onboarding", "", "user-plus");
            u.Faint("Loading…");
            return;
        }

        var lookups = d["lookups"] ?? new JsonObject();
        var all = d.Rows("items");
        var links = d.Rows("links");
        int activeLinks = links.Count(l => l.IsOn("active"));
        bool isSuper = Api.User.IsOn("superadmin");

        Control?[] topBtns =
        {
            U.Small("Export", () => ExportAccountsCsv(d), "download"),
            isSuper ? U.Small("Import list", () => OpenImportList(lookups), "upload") : null,
            isSuper ? U.Small("Create account now", () => OpenDirectCreate(lookups), "zap") : null,
            U.Small($"Sharable link{(activeLinks > 0 ? $" · {activeLinks}" : "")}", () => OpenShareLinks(lookups), "link"),
            U.Small("Invite a joiner", () => OpenNewInvite(lookups), "user-plus", "primary"),
        };

        if (!embedded) u.Header("Onboarding", "New joiners — invite, review, approve; the account, mailbox and access are set up automatically", "user-plus", topBtns);
        else u.Row(topBtns);

        int Count(string s) => all.Count(r => s == "open" ? r.Txt("status") is not ("done" or "cancelled") : r.Txt("status") == s);
        var doneHours = all
            .Where(r => r.Txt("status") == "done" && r["job"].Dbl("finished") > 0 && r.Dbl("created") > 0)
            .Select(r => (r["job"].Dbl("finished") - r.Dbl("created")) / 3600.0)
            .ToList();
        string avgReady = doneHours.Count == 0 ? "—"
            : doneHours.Average() < 48 ? $"{Math.Round(doneHours.Average())} h"
            : $"{Math.Round(doneHours.Average() / 24.0)} d";
        int thisMonth = all.Count(r =>
        {
            var dt = DateTimeOffset.FromUnixTimeSeconds((long)r.Dbl("created")).ToLocalTime();
            return dt.Month == DateTime.Now.Month && dt.Year == DateTime.Now.Year;
        });

        u.Tiles(new Control[]
        {
            ObTile("Open", Count("open").ToString(), "", _obFlt == "open", () => { _obFlt = "open"; Redraw(); }),
            ObTile("Waiting for joiner", Count("invited").ToString(), "info", _obFlt == "invited", () => { _obFlt = "invited"; Redraw(); }),
            ObTile("Needs review", Count("submitted").ToString(), Count("submitted") > 0 ? "warn" : "", _obFlt == "submitted", () => { _obFlt = "submitted"; Redraw(); }),
            ObTile("Setting up", (Count("running") + Count("final")).ToString(), "info", _obFlt == "running", () => { _obFlt = "running"; Redraw(); }),
            ObTile("Ready", Count("done").ToString(), "ok", _obFlt == "done", () => { _obFlt = "done"; Redraw(); }),
            ObTile("Failed", Count("failed").ToString(), Count("failed") > 0 ? "crit" : "", _obFlt == "failed", () => { _obFlt = "failed"; Redraw(); }),
            ObTile("Avg. to ready", avgReady, "", false, () => { _obFlt = "done"; Redraw(); }),
            ObTile("Added this month", thisMonth.ToString(), "", _obFlt == "all", () => { _obFlt = "all"; Redraw(); }),
        });

        var obSearch = u.Search("ob-q", "Search joiners…", _obQ, s => { _obQ = s; Redraw(); }, 200);
        obSearch.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
        u.Bar(obSearch,
            U.Seg(_obFlt, v => { _obFlt = v; Redraw(); }, ("open", "Open"), ("all", "All"), ("cancelled", "Cancelled")),
            U.Icon("lucide:refresh-cw", "Refresh onboarding list", () => _ = Reload(), 34));

        var q = _obQ.Trim().ToLowerInvariant();
        var items = all.Where(r =>
        {
            var st = r.Txt("status");
            if (_obFlt != "all" && (_obFlt == "open" ? st is "done" or "cancelled" : _obFlt != st)) return false;
            if (q == "") return true;
            var hay = $"{r["invite"]?.ToJsonString()} {r["joiner"]?.ToJsonString()} {r["hr"]?.ToJsonString()}".ToLowerInvariant();
            return hay.Contains(q);
        }).ToList();

        if (items.Count == 0)
        {
            u.Panel("", "", p => p.Empty("Nobody here.", "Press Sharable link to get one link you can send to anyone, or Invite a joiner for one person.", "user-plus"));
            return;
        }

        var companies = lookups["companies"];
        var depts = PairOpts(lookups["depts"]);
        u.Grid(300, items.Select(r =>
        {
            var joiner = r["joiner"]; var invite = r["invite"]; var hr = r["hr"];
            var name = joiner.Txt("first_name") is { Length: > 0 } fn
                ? $"{(joiner.Txt("preferred_name") is { Length: > 0 } pn ? pn : fn)} {joiner.Txt("last_name")}".Trim()
                : invite.Txt("name", "New joiner");
            var st = r.Txt("status");
            var compKey = hr.Txt("company") is { Length: > 0 } hc ? hc : invite.Txt("company");
            var sub = Fmt.Join(companies.Txt(compKey), hr.Txt("title"), hr.Txt("username"));
            var startDate = hr.Txt("start_date") is { Length: > 0 } hs ? hs : joiner.Txt("start_date") is { Length: > 0 } js ? js : invite.Txt("start_date", "—");
            var deptName = depts.FirstOrDefault(x => x.id == hr.Txt("dept")).label ?? "—";
            return u.Card(c =>
            {
                c.Bar(U.T(name, 14.5f, 650), U.Badge(ObLabel.GetValueOrDefault(st, st), ObTone.GetValueOrDefault(st, "")));
                c.Faint(sub != "" ? sub : $"Invited by {r.Txt("by_name")}");
                int idx = Array.FindIndex(ObStages, s => s.id == (st == "ready" ? "submitted" : st));
                c.Steps(st == "done" ? ObStages.Length : Math.Max(0, idx), ObStages.Select(s => s.label).ToArray());
                c.Kv(
                    ("Start date", startDate),
                    ("Invited", ObDay(r.Dbl("created"))),
                    ("Department", deptName),
                    ("Link expires", st == "invited" ? ObDay(r.Dbl("expires")) : "—"));
                if (st == "invited" && r.Txt("link") is { Length: > 0 } lnk)
                    c.Row(U.Small("Copy form link", () => Copy(lnk, "Link copied — send it to the joiner"), "lucide:copy"));
            }, () => OpenReviewDrawer(r, lookups));
        }));
    }

    void OpenNewInvite(JsonNode lookups) => Form.Open("Invite a joiner", new[]
    {
        F.Info("You get a private link to send them. They fill in their own details (name, contact, emergency contact); you then add the job details and approve."),
        F.Row(
            F.Text("name", "Name (as you know it)").Req(),
            F.Select("company", "Company", ObjOpts(lookups["companies"], true))),
        F.Row(
            F.Date("start_date", "Start date"),
            F.Text("personal_email", "Personal e-mail (optional)")),
    }, "Create invitation", async v =>
    {
        var (res, err) = await ObPost("new", v);
        if (err != "") return err;
        Overlay.I.Toast("Invitation created — copy the link and send it");
        await Reload();
        if (res != null) OpenReviewDrawer(res, lookups);
        return "";
    }, 520);

    void OpenReviewDrawer(JsonNode r, JsonNode lookups)
    {
        var joiner = r["joiner"] as JsonObject;
        var invite = r["invite"] as JsonObject;
        var hr = new JsonObject
        {
            ["company"] = invite.Txt("company"),
            ["dept"] = "",
            ["title"] = joiner.Txt("request_title"),
            ["manager"] = "",
            ["employment"] = "Full time",
            ["start_date"] = joiner.Txt("start_date") is { Length: > 0 } js ? js : invite.Txt("start_date"),
            ["email"] = "corp",
            ["username"] = "",
            ["devices"] = new JsonArray(),
            ["access"] = new JsonArray(),
            ["software"] = new JsonArray(),
            ["extras"] = new JsonArray(),
            ["employee_id"] = "",
            ["location"] = "",
            ["shift"] = "",
            ["probation_end"] = "",
            ["cost_center"] = "",
            ["buddy"] = "",
            ["first_day_time"] = "09:00",
            ["notes"] = "",
            ["ou"] = "",
            ["dash"] = "general",
            ["groups"] = new JsonArray(),
        };
        if (r["hr"] is JsonObject rh)
            foreach (var kv in rh) hr[kv.Key] = kv.Value?.DeepClone();

        var st = r.Txt("status");
        bool editable = st is "submitted" or "ready" or "failed";
        var suggestedNames = new List<string>();
        string dupMsg = "", busy = "";
        Action redraw = () => { };

        async Task Act(string act, JsonObject body, string okMsg)
        {
            busy = act; redraw();
            var (res, err) = await ObPost(act, body);
            busy = "";
            if (err != "")
            {
                if (err.StartsWith("POSSIBLE_DUPLICATE")) dupMsg = err;
                else Overlay.I.Toast(err, true);
                redraw();
                return;
            }
            Overlay.I.Toast(okMsg);
            await Reload();
            if (act == "reveal" && res != null)
            {
                Form.Open("First password", new[]
                {
                    F.Info("Give these to the joiner privately. The password is shown only this once; they must change it at first sign-in."),
                    F.Info($"Username: {res.Txt("username")}"),
                    F.Info(res.Txt("password") is { Length: > 0 } pw ? $"Password: {pw}" : ""),
                    F.Info(res.Txt("vpn_key") is { Length: > 0 } vk ? $"VPN setup key (one use, 7 days): {vk}" : ""),
                }, "Copy password", _ =>
                {
                    if (res.Txt("password") is { Length: > 0 } pw) Copy(pw, "Password copied");
                    return Task.FromResult("");
                }, 440);
            }
            redraw();
        }

        if (joiner.Txt("first_name") is { Length: > 0 } fn)
        {
            _ = Task.Run(async () =>
            {
                var (j, err, _) = await Api.Call("GET", ObUrl($"suggest?first={Uri.EscapeDataString(fn)}&last={Uri.EscapeDataString(joiner.Txt("last_name"))}"));
                if (err == "" && j != null)
                {
                    suggestedNames = StrArr(j, "names");
                    if (hr.Txt("username") == "" && suggestedNames.Count > 0) hr["username"] = suggestedNames[0];
                    Callable.From(redraw).CallDeferred();
                }
            });
        }

        var title = joiner.Txt("first_name") is { Length: > 0 } f ? $"{f} {joiner.Txt("last_name")}".Trim() : invite.Txt("name", "New joiner");
        var presetOpts = new List<(string id, string label)> { ("", "Choose a preset…") };
        foreach (var pr in lookups.Rows("presets"))
            presetOpts.Add((pr.Txt("id"), pr.Txt("name") + (pr.IsOn("builtin") ? "" : " (yours)")));

        redraw = Drawer(title, $"{ObLabel.GetValueOrDefault(st, st)} · invited by {r.Txt("by_name")} on {ObDay(r.Dbl("created"))}", u =>
        {
            if (r["bypass"] is JsonObject bp)
                u.Note($"Created directly — no joiner form. Asked for by {bp.Txt("requested_by")}{(bp.Txt("reason") is { Length: > 0 } rs ? $" — {rs}" : "")} · created by {r.Txt("by_name")} on {ObDay(bp.Dbl("at"))}", "warn");

            int idx = Array.FindIndex(ObStages, s => s.id == (st == "ready" ? "submitted" : st));
            u.Steps(st == "done" ? ObStages.Length : Math.Max(0, idx), ObStages.Select(s => s.label).ToArray());

            if (st == "invited")
            {
                u.Panel($"Waiting for {invite.Txt("name", "the joiner")}", "", p =>
                {
                    p.Faint($"Send them this private link (valid until {ObDay(r.Dbl("expires"))}). It asks only for their own details.");
                    p.Mono(r.Txt("link"));
                });
            }

            if (joiner != null && joiner.Count > 0)
            {
                var kvs = joiner.Where(kv => kv.Value != null && kv.Value.ToString() != "")
                    .Select(kv => (ObFieldLabel.GetValueOrDefault(kv.Key, kv.Key), kv.Value?.ToString() ?? "")).ToArray();
                if (kvs.Length > 0) u.Panel("What they sent", "", p => p.Kv(kvs));
            }

            if (editable || hr.Txt("company") != "")
            {
                u.Panel(editable ? "Job details (HR)" : "Job details", "", p =>
                {
                    if (editable)
                    {
                        var prRow = K.H(8);
                        prRow.AddChild(U.Select("", presetOpts, pid =>
                        {
                            var pr = lookups.Rows("presets").FirstOrDefault(x => x.Txt("id") == pid);
                            if (pr != null)
                            {
                                var merged = ApplyPreset(hr, pr);
                                hr.Clear();
                                foreach (var kv in merged) hr[kv.Key] = kv.Value?.DeepClone();
                                Overlay.I.Toast($"Preset “{pr.Txt("name")}” applied — check it and adjust");
                                redraw();
                            }
                        }, 280));
                        if (Api.User.IsOn("superadmin"))
                        {
                            prRow.AddChild(U.Small("Save these as a preset", () => Form.Open("Save preset", new[]
                            {
                                F.Text("name", "Name for this preset (for example “Store clerk”)", "", "Preset name…").Req()
                            }, "Save", async v =>
                            {
                                await Act("preset_save", new JsonObject { ["name"] = v.Txt("name"), ["preset"] = hr.DeepClone() }, "Preset saved");
                                return "";
                            }, 420)));
                        }
                        p.Add(prRow);
                    }

                    if (DateWarnText(hr.Txt("start_date")) is { } dw) p.Note(dw, "warn");
                    if (dupMsg != "")
                    {
                        p.Note("This person may already have an account: " + dupMsg.Replace("POSSIBLE_DUPLICATE:", "").Trim(), "warn");
                        p.Add(Form.Make(F.Check("not_duplicate", "This is a different person — create a new account anyway", hr.IsOn("not_duplicate")), hr, () => redraw()));
                    }

                    var fields = new FormField[]
                    {
                        F.Row(
                            F.Select("company", "Company", ObjOpts(lookups["companies"], true), hr.Txt("company")).Req(),
                            F.Select("dept", "Department", PairOpts(lookups["depts"], true), hr.Txt("dept")).Req()),
                        F.Row(
                            F.Text("title", "Job title", hr.Txt("title")),
                            F.Person("manager", "Manager", hr.Txt("manager"))),
                        F.Row(
                            F.Select("employment", "Employment", F.Opts("Full time", "Part time", "Contract", "Intern", "Consultant"), hr.Txt("employment", "Full time")),
                            F.Date("start_date", "Start date", hr.Txt("start_date"))),
                        F.Row(
                            F.Select("email", "Account & mailbox", ObjOpts(lookups["email"]), hr.Txt("email", "corp")),
                            F.Suggest("username", "Username", suggestedNames, hr.Txt("username"))),
                        F.Many("devices", "Devices to prepare", StrOpts(lookups["devices"]), StrArr(hr, "devices")),
                        F.Many("access", "Access to give", StrOpts(lookups["access"]), StrArr(hr, "access")),
                        F.Row(
                            F.Text("employee_id", "Employee ID", hr.Txt("employee_id"), "e.g. GA-0231"),
                            F.Select("location", "Work location", new[] { ("", "— pick —") }.Concat(StrOpts(lookups["locations"])), hr.Txt("location"))),
                        F.Row(
                            F.Text("shift", "Shift / working hours", hr.Txt("shift"), "e.g. Mon–Fri 9:00–18:00"),
                            F.Time("first_day_time", "First-day arrival time", hr.Txt("first_day_time", "09:00"))),
                        F.Row(
                            F.Date("probation_end", "Probation ends", hr.Txt("probation_end")),
                            F.Text("cost_center", "Cost centre", hr.Txt("cost_center"))),
                        F.Person("buddy", "Buddy (helps them settle in — gets a task)", hr.Txt("buddy")),
                        F.Many("software", "Software to install (an IT ticket is filed)", StrOpts(lookups["software"]), StrArr(hr, "software")),
                        F.Many("extras", "Also arrange (SIM and desk phone become IT tickets)", StrOpts(lookups["extras"]), StrArr(hr, "extras")),
                        F.Select("ou", "Organisational unit (OU) in Active Directory", PairOpts(lookups["ous"], true, "Automatic — from company + department", swapOrder: true), hr.Txt("ou")),
                        F.Select("dash", "Dashboard permission", ObjOpts(lookups["dash"]), hr.Txt("dash", "general")).Note("Administrator access is never set here — use AD Manager if it is really needed."),
                    };
                    foreach (var f in fields) p.Add(Form.Make(f, hr, () => { }));

                    // Groups grouped by category
                    var groups = lookups["groups"] as JsonArray ?? new JsonArray();
                    var cats = groups.Select(g => g is JsonArray ga && ga.Count >= 3 ? ga[2]?.ToString() ?? "" : "").Distinct().ToList();
                    foreach (var cat in cats)
                    {
                        var gOpts = groups
                            .Where(g => g is JsonArray ga && ga.Count >= 3 && (ga[2]?.ToString() ?? "") == cat)
                            .Select(g => (id: g![0]?.ToString() ?? "", label: g[1]?.ToString() ?? ""))
                            .ToList();
                        p.Add(Form.Make(F.Many("groups", $"Groups · {cat}", gOpts, StrArr(hr, "groups")), hr, () => { }));
                    }
                    p.Add(Form.Make(F.Area("notes", "Notes for IT", hr.Txt("notes")), hr, () => { }));
                });
            }

            if (r["job"] is JsonObject job)
            {
                u.Panel("Setup progress", "", p =>
                {
                    var steps = job.Rows("steps");
                    if (steps.Count == 0) p.Faint(job.Txt("status") == "queued" ? "Queued — the runner picks it up within a minute." : job.Txt("status"));
                    else p.Items(steps, (i, s) =>
                    {
                        var sSt = s.Txt("status");
                        bool bad = s["ok"] != null && !s.IsOn("ok") || sSt == "failed";
                        bool ok = s.IsOn("ok") || sSt == "done";
                        var nm = s.Txt("name") is { Length: > 0 } n1 ? n1 : s.Txt("step") is { Length: > 0 } n2 ? n2 : s.Txt("title");
                        i.Item(nm, "", null, null, U.Badge(sSt != "" ? sSt : ok ? "Done" : bad ? "Failed" : "…", bad ? "crit" : ok ? "ok" : "info"));
                    });
                    if (job.Txt("error") is { Length: > 0 } jErr) p.Note(jErr, "crit");
                });
            }

            u.Row(
                editable ? U.Small("Save", () => { if (busy == "") _ = Act("save", new JsonObject { ["id"] = r["id"]?.DeepClone(), ["hr"] = hr.DeepClone() }, "Saved"); }, "lucide:check") : null,
                editable ? U.Primary("Approve & set up", () =>
                {
                    if (hr.Txt("company") == "" || hr.Txt("dept") == "") { Overlay.I.Toast("Pick a company and department first.", true); return; }
                    if (busy == "") _ = Act("final", new JsonObject { ["id"] = r["id"]?.DeepClone(), ["hr"] = hr.DeepClone() }, "Approved — the account is being set up");
                }, "zap") : null,
                st == "done" && r.IsOn("has_secret") ? U.Primary("Show first password (once)", () => _ = Act("reveal", new JsonObject { ["id"] = r["id"]?.DeepClone() }, "Shown once — give it to the joiner"), "key") : null,
                st == "invited" && r.Txt("link") is { Length: > 0 } lnk ? U.Small("Copy form link", () => Copy(lnk, "Link copied"), "lucide:copy") : null,
                st == "invited" ? U.Small("Extend 7 days", () => _ = Act("extend", new JsonObject { ["id"] = r["id"]?.DeepClone() }, "Link extended by 7 days"), "lucide:clock") : null,
                st is not ("done" or "cancelled" or "running") ? U.Small("Cancel", () => Ask("Cancel onboarding", $"Cancel {title}? The form link stops working. Nothing is created in AD.", "Cancel it", () => Act("cancel", new JsonObject { ["id"] = r["id"]?.DeepClone() }, "Cancelled")), "lucide:x", "danger") : null);
        }, 720);
    }

    void OpenShareLinks(JsonNode lookups)
    {
        var formState = new JsonObject { ["label"] = "", ["company"] = "", ["days"] = 30, ["max"] = 50 };
        bool busy = false;
        Action redraw = () => { };

        redraw = Drawer("Sharable link", "", u =>
        {
            u.Faint("One link for anyone — e-mail it or send it on WhatsApp. Every person who fills the form in shows up here as a request. Nothing is created until you review it, choose the OU, groups and dashboard permission, and press Approve.");
            foreach (var f in new[]
            {
                F.Row(
                    F.Text("label", "Name for this link", formState.Txt("label"), "e.g. Head office — November"),
                    F.Select("company", "Company (optional)", ObjOpts(lookups["companies"], true, "Anyone"), formState.Txt("company"))),
                F.Row(
                    F.Num("days", "Valid for (days)", formState.Dbl("days")).Limits(1, 180),
                    F.Num("max", "Most people", formState.Dbl("max")).Limits(1, 500)),
            }) u.Add(Form.Make(f, formState, () => { }));
            u.Row(U.Primary(busy ? "Creating…" : "Create a link and copy it", async () =>
            {
                if (busy) return;
                busy = true; redraw();
                var (res, err) = await ObPost("link_new", new JsonObject
                {
                    ["label"] = formState.Txt("label"),
                    ["company"] = formState.Txt("company"),
                    ["days"] = (int)Math.Round(formState.Dbl("days")),
                    ["max"] = (int)Math.Round(formState.Dbl("max")),
                });
                busy = false;
                if (err != "") Overlay.I.Toast(err, true);
                else
                {
                    if (res.Txt("link") is { Length: > 0 } lnk) Copy(lnk, "Link copied — send it to anyone");
                    await Reload();
                }
                redraw();
            }, "link", !busy));

            var links = D.GetValueOrDefault("ob").Rows("links");
            if (links.Count == 0) { u.Faint("No links yet."); return; }
            var companies = lookups["companies"];
            foreach (var l in links)
            {
                var lid = l["id"]?.DeepClone();
                bool active = l.IsOn("active"), disabled = l.IsOn("disabled");
                var url = l.Txt("link");
                u.Add(u.Card(c =>
                {
                    c.Bar(U.T(l.Txt("label"), 14, 650), U.Badge(active ? "On" : disabled ? "Switched off" : "Expired or full", active ? "ok" : "warn"));
                    c.Faint($"{l.Num("uses")} of {l.Num("max")} used · until {ObDay(l.Dbl("expires"))}{(l.Txt("company") is { Length: > 0 } ck ? $" · {companies.Txt(ck)}" : "")}");
                    c.Mono(url);
                    c.Row(
                        U.Small("Copy", () => Copy(url, "Link copied — send it to anyone"), "lucide:copy", "primary"),
                        U.Small(disabled ? "Switch on" : "Switch off", async () =>
                        {
                            var (_, err) = await ObPost(disabled ? "link_on" : "link_off", new JsonObject { ["link_id"] = lid?.DeepClone() });
                            if (err != "") Overlay.I.Toast(err, true);
                            else { await Reload(); redraw(); }
                        }),
                        U.Small("Delete", () => Ask("Delete link", "Delete this link? It stops working at once. Requests already received stay.", "Delete", async () =>
                        {
                            var (_, err) = await ObPost("link_delete", new JsonObject { ["link_id"] = lid?.DeepClone() });
                            if (err != "") Overlay.I.Toast(err, true);
                            else { Overlay.I.Toast("Link deleted"); await Reload(); redraw(); }
                        }), "lucide:trash", "danger"));
                }));
            }
        }, 680);
    }

    void OpenDirectCreate(JsonNode lookups)
    {
        var presetOpts = new List<(string id, string label)> { ("", "Choose a preset…") };
        foreach (var pr in lookups.Rows("presets"))
            presetOpts.Add((pr.Txt("id"), pr.Txt("name") + (pr.IsOn("builtin") ? "" : " (yours)")));

        Form.Open("Create an account now", new[]
        {
            F.Info("No joiner form, no second review. Use this when a senior person asks you for an account. It is created straight away. Who asked and why is saved in the record, the ticket and the audit log."),
            F.Select("preset", "Role preset (optional)", presetOpts, ""),
            F.Row(
                F.Text("first_name", "First name").Req(),
                F.Text("last_name", "Last name").Req()),
            F.Row(
                F.Text("requested_by", "Who asked for this account?", "", "e.g. Mr Roy (CEO)").Req(),
                F.Text("reason", "Reason / note (optional)")),
            F.Row(
                F.Select("company", "Company", ObjOpts(lookups["companies"], true)).Req(),
                F.Select("dept", "Department", PairOpts(lookups["depts"], true)).Req()),
            F.Row(
                F.Text("title", "Job title"),
                F.Date("start_date", "Start date")),
            F.Row(
                F.Select("email", "Account & mailbox", ObjOpts(lookups["email"]), "corp"),
                F.Text("username", "Username")),
            F.Select("ou", "Organisational unit (OU)", PairOpts(lookups["ous"], true, "Automatic — from company + department", swapOrder: true)),
            F.Select("dash", "Dashboard permission", ObjOpts(lookups["dash"]), "general"),
            F.Many("access", "Access to give", StrOpts(lookups["access"]), new[] { "Vault" }),
            F.Many("groups", "Groups — what they can open",
                (lookups["groups"] as JsonArray ?? new JsonArray())
                    .Where(g => g is JsonArray ga && ga.Count >= 2)
                    .Select(g => (g![0]?.ToString() ?? "", g[1]?.ToString() ?? ""))),
            F.Check("not_duplicate", "This is a different person (ignore duplicate warning)"),
            F.Check("ok", "I confirm this account was requested by the person named above.", false).Req(),
        }, "Create now", async v =>
        {
            if (v.Txt("requested_by").Trim().Length < 2) return "Enter who asked for this account.";
            if (v.Txt("email") != "none" && v.Txt("username").Trim() == "") return "Enter a username.";
            var hr = new JsonObject
            {
                ["company"] = v.Txt("company"),
                ["dept"] = v.Txt("dept"),
                ["title"] = v.Txt("title"),
                ["employment"] = "Full time",
                ["start_date"] = v.Txt("start_date"),
                ["email"] = v.Txt("email", "corp"),
                ["username"] = v.Txt("username").ToLowerInvariant(),
                ["devices"] = new JsonArray(),
                ["access"] = v["access"]?.DeepClone() ?? new JsonArray(),
                ["ou"] = v.Txt("ou"),
                ["dash"] = v.Txt("dash", "general"),
                ["groups"] = v["groups"]?.DeepClone() ?? new JsonArray(),
                ["notes"] = "",
                ["not_duplicate"] = v.IsOn("not_duplicate"),
            };
            if (v.Txt("preset") is { Length: > 0 } pid)
            {
                var pr = lookups.Rows("presets").FirstOrDefault(x => x.Txt("id") == pid);
                if (pr != null) hr = ApplyPreset(hr, pr);
            }
            var (res, err) = await ObPost("direct", new JsonObject
            {
                ["first_name"] = v.Txt("first_name").Trim(),
                ["last_name"] = v.Txt("last_name").Trim(),
                ["personal_email"] = "",
                ["requested_by"] = v.Txt("requested_by").Trim(),
                ["reason"] = v.Txt("reason"),
                ["hr"] = hr,
            });
            if (err != "") return err;
            Overlay.I.Toast("Approved — the account is being set up");
            await Reload();
            if (res != null) OpenReviewDrawer(res, lookups);
            return "";
        }, 720, "zap");
    }

    void OpenImportList(JsonNode lookups)
    {
        var compList = string.Join(", ", ObjOpts(lookups["companies"]).Select(x => x.label));
        Form.Open("Import a list of people", new[]
        {
            F.Info("Paste one person per line (from Excel works): first name, last name, personal e-mail, company, department, job title, start date (YYYY-MM-DD). Only the first two are needed. Each person becomes a request to review — nothing is created in AD until you approve it."),
            F.Area("txt", "People list", "", "Aisha\tKhan\taisha@example.com\tOperations\tAccounts\tAccountant\t2026-12-01").Req(),
            F.Info($"Companies: {compList}"),
        }, "Add requests", async v =>
        {
            var rows = new JsonArray();
            foreach (var line in v.Txt("txt").Split('\n'))
            {
                var cols = line.Split(new[] { '\t', ',', ';' }).Select(x => x.Trim()).ToArray();
                if (cols.Length < 2 || cols[0] == "" || cols[1] == "") continue;
                rows.Add(new JsonObject
                {
                    ["first_name"] = cols[0],
                    ["last_name"] = cols[1],
                    ["personal_email"] = cols.ElementAtOrDefault(2) ?? "",
                    ["company"] = cols.ElementAtOrDefault(3) ?? "",
                    ["dept"] = cols.ElementAtOrDefault(4) ?? "",
                    ["title"] = cols.ElementAtOrDefault(5) ?? "",
                    ["start_date"] = cols.ElementAtOrDefault(6) ?? "",
                });
            }
            if (rows.Count == 0) return "No valid lines found (need at least first name and last name per line).";
            var (res, err) = await ObPost("import", new JsonObject { ["rows"] = rows });
            if (err != "") return err;
            int n = res.Num("created");
            Overlay.I.Toast($"{n} request{(n == 1 ? "" : "s")} added — open each one to choose groups and approve");
            await Reload();
            return "";
        }, 680, "upload");
    }
}

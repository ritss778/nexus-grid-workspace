// Expiry register (web: pages/Expiry.tsx): passports, visas, permits, licences, insurance, contracts and renewal reminders.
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

[Route("/expiry")]
public partial class ExpiryPage : Live
{
    protected override string Title => "Expiry register";
    protected override string HeadIcon => "calendar-clock";

    string _scope = "mine", _fKind = "", _fTeam = "", _fWithin = "0";
    bool _fArchived;
    int? _renewBusyId;

    static string FmtDaysLeft(int days)
    {
        if (days < 0)
        {
            int abs = Math.Abs(days);
            return $"expired {abs} day{(abs == 1 ? "" : "s")} ago";
        }
        return $"{days} day{(days == 1 ? "" : "s")} left";
    }

    static string StateTone(string s) => s switch { "expired" => "crit", "due" => "warn", "soon" => "info", "ok" => "ok", _ => "" };

    protected override async Task Load()
    {
        var qs = $"scope={Uri.EscapeDataString(_scope)}&archived={(_fArchived ? "true" : "false")}";
        if (_fKind != "") qs += $"&kind={Uri.EscapeDataString(_fKind)}";
        if (_fWithin != "" && _fWithin != "0") qs += $"&within={Uri.EscapeDataString(_fWithin)}";
        var d = await Get("d", $"/api/expiry/items?{qs}");
        if (d != null && !d.IsOn("manager") && _scope == "all")
        {
            _scope = "mine";
            await Get("d", $"/api/expiry/items?scope=mine&archived={(_fArchived ? "true" : "false")}"
                + (_fKind != "" ? $"&kind={Uri.EscapeDataString(_fKind)}" : "")
                + (_fWithin != "" && _fWithin != "0" ? $"&within={Uri.EscapeDataString(_fWithin)}" : ""));
        }
    }

    protected override void View(U u)
    {
        var d = D["d"];
        bool isManager = d.IsOn("manager");
        var kinds = d.List("kinds").Select(x => x?.ToString() ?? "").Where(x => x != "").ToList();
        var teams = d.List("teams").Select(x => x?.ToString() ?? "").Where(x => x != "").ToList();
        var counts = d?["counts"];
        var rawItems = d.Rows("items");
        var visible = _fTeam == "" ? rawItems : rawItems.Where(it => it.Txt("team") == _fTeam).ToList();

        u.Header("Expiry register", "Passports, visas, work permits, licences, insurance, contracts and renewal reminders.", "calendar-clock",
            isManager ? U.Primary("Add document", () => OpenSheet(null, kinds, teams), "plus") : null);

        var tabs = new List<(string id, string label, string? icon, int badge, bool zero)> { ("mine", "Mine", "user", -1, false) };
        if (isManager) tabs.Add(("all", "Everything", "layers", -1, false));
        u.Add(RequestsPage.FlatUnderlineTabs(_scope, t => { _scope = t; _ = Reload(); }, tabs));

        u.Tiles(new Control[]
        {
            ExpKpiTile("Expired", Fmt.N(counts.Num("expired")), "past expiry date", P.Crit),
            ExpKpiTile("Due ≤ 30 days", Fmt.N(counts.Num("due")), "urgent renewal", P.Warn),
            ExpKpiTile("Soon ≤ 60 days", Fmt.N(counts.Num("soon")), "plan ahead", P.Dark ? Tokens.Hex("#facc15") : Tokens.Hex("#a16207")),
            ExpKpiTile("OK", Fmt.N(counts.Num("ok")), "over 60 days left", P.Ok),
        }, 150);

        var kindOpts = new List<(string id, string label)> { ("", "All kinds") };
        kindOpts.AddRange(kinds.Select(k => (k, k)));
        var teamOpts = new List<(string id, string label)> { ("", "All teams") };
        teamOpts.AddRange(teams.Select(t => (t, t)));
        var withinOpts = new[]
        {
            ("0", "All dates"),
            ("30", "Within 30 days"),
            ("60", "Within 60 days"),
            ("90", "Within 90 days"),
        };

        u.Row(
            U.Select(_fKind, kindOpts, v => { _fKind = v; _ = Reload(); }, 160),
            U.Select(_fTeam, teamOpts, v => { _fTeam = v; Redraw(); }, 160),
            U.Select(_fWithin, withinOpts, v => { _fWithin = v; _ = Reload(); }, 160),
            U.Btn("Archived", () => { _fArchived = !_fArchived; _ = Reload(); }, _fArchived ? "check" : "", _fArchived ? "sm primary" : "sm"),
            U.Icon("refresh", "Refresh", () => _ = Reload(), 34),
            U.Btn("Download CSV", () => ExportCsv(visible), "download", "sm", visible.Count > 0));

        if (visible.Count == 0) { u.Panel("", "", p => p.EmptyBox("No documents match these filters.")); return; }

        var vList = K.V(10);
        foreach (var item in visible)
        {
            int id = item.Num("id");
            int daysLeft = item.Num("days_left");
            var state = item.Txt("state");
            var kind = item.Txt("kind");
            var title = item.Txt("title") is { Length: > 0 } t ? t : kind;
            var owner = item.Txt("owner");
            var ownerLabel = item.Txt("owner_name") is { Length: > 0 } on ? on : owner != "" ? owner : "Company";
            var div = item.Txt("division");
            var team = item.Txt("team");
            var issued = item.Txt("issued");
            var expires = item.Txt("expires");
            var num = item.Txt("number");
            var notes = item.Txt("notes");
            var file = item.Txt("file");
            bool archived = item.IsOn("archived");

            var card = u.Card(c =>
            {
                c.Row(
                    U.Badge(FmtDaysLeft(daysLeft), StateTone(state)),
                    U.Badge(kind),
                    num != "" ? U.Badge($"#{num}") : null,
                    archived ? U.Badge("Archived") : null);
                c.Text(title, 15, 650);
                c.Faint(Fmt.Join(
                    ownerLabel + (div != "" ? $" ({div})" : ""),
                    $"Team: {team}",
                    $"Expires: {expires}",
                    issued != "" ? $"Issued: {issued}" : ""));
                if (notes != "") c.Text(notes, 12.5f);
                c.Row(
                    file != "" ? U.Small("View file", () => _ = Download($"/api/expiry/items/{id}/file", file), "eye") : null,
                    U.Btn(_renewBusyId == id ? "Starting…" : "Start renewal", () => _ = StartRenewal(id), "refresh", "sm primary", _renewBusyId != id),
                    isManager ? U.Small("Edit", () => OpenSheet(item, kinds, teams), "pencil") : null);
            }, null, StateTone(state));
            vList.AddChild(card);
        }
        u.Add(vList);
    }

    static Control ExpKpiTile(string label, string value, string hint, Color c)
    {
        var v = K.V(3);
        v.AddChild(K.Text(label, 12, P.Muted, 600).Ellipsis());
        v.AddChild(K.Text(value, 24, Tokens.Mix(c, P.Text, 0.22f), 700).Ellipsis());
        v.AddChild(K.Text(hint, 11.5f, P.Muted).Ellipsis());
        var h = new Hit
        {
            Normal = K.Box(Tokens.Mix(P.Glass, c, 0.09f), 12, Tokens.With(c, 0.42f), 1, 14, 12),
            MouseDefaultCursorShape = Control.CursorShape.Arrow,
        };
        h.AddChild(v);
        return h;
    }

    async Task StartRenewal(int id)
    {
        if (_renewBusyId != null) return;
        _renewBusyId = id;
        Redraw();
        var (res, err, _) = await Api.Call("POST", $"/api/expiry/items/{id}/renew", new JsonObject());
        _renewBusyId = null;
        if (err != "") { Overlay.I.Toast(err, true); Redraw(); return; }
        var refCode = res.Txt("ref");
        Overlay.I.Toast(refCode != "" ? $"Renewal started ({refCode})" : "Renewal started");
        Go?.Invoke($"/requests/{res.Num("id")}");
    }

    void ExportCsv(List<JsonNode> items)
    {
        var rows = new List<IEnumerable<object?>>
        {
            new object?[] { "ID", "Kind", "Title", "Number", "Owner", "Username", "Division", "Team", "Issued", "Expires", "Days left", "Status", "File", "Archived", "Notes" }
        };
        foreach (var it in items)
        {
            var owner = it.Txt("owner");
            rows.Add(new object?[]
            {
                it.Num("id"),
                it.Txt("kind"),
                it.Txt("title"),
                it.Txt("number"),
                it.Txt("owner_name") is { Length: > 0 } on ? on : owner != "" ? owner : "Company",
                owner,
                it.Txt("division"),
                it.Txt("team"),
                it.Txt("issued"),
                it.Txt("expires"),
                it.Num("days_left"),
                FmtDaysLeft(it.Num("days_left")),
                it.Txt("file"),
                it.IsOn("archived") ? "Yes" : "No",
                it.Txt("notes"),
            });
        }
        SaveCsv($"expiry-register-{_scope}.csv", rows);
    }

    void OpenSheet(JsonNode? item, List<string> kinds, List<string> teams)
    {
        int? editId = item == null ? null : item.Num("id");
        bool company = item != null && item.Txt("owner") == "";
        var kindList = (kinds.Count > 0 ? kinds : new List<string> { "Other" }).Select(k => (k, k)).ToList();
        var teamList = (teams.Count > 0 ? teams : new List<string> { "HR" }).Select(t => (t, t)).ToList();
        var existingFile = item.Txt("file");

        Form.Open(editId != null ? "Edit document" : "Add document", new[]
        {
            F.Info("Track expiry dates and schedule automatic reminders."),
            F.Row(
                F.Select("kind", "Kind", kindList, item == null ? (kinds.FirstOrDefault() ?? "Other") : item.Txt("kind", "Other")),
                F.Select("team", "Team", teamList, item == null ? (teams.FirstOrDefault() ?? "HR") : item.Txt("team", "HR"))),
            F.Text("title", "Title", item.Txt("title"), "e.g. UAE Residence Visa, Trade Licence"),
            F.Text("number", "Document number", item.Txt("number"), "Passport / licence / policy number"),
            F.Check("company", "Company document", company),
            F.Person("owner", "Owner", item.Txt("owner"), "Search document holder…").When(v => !v.IsOn("company")),
            F.Row(
                F.Date("issued", "Issued", item.Txt("issued")),
                F.Date("expires", "Expires", item.Txt("expires")).Req()),
            F.Area("notes", "Notes", item.Txt("notes"), "Renewal instructions, sponsor, insurer…"),
            existingFile != ""
                ? F.File("file", "Document copy (optional)").Note($"Current file: {existingFile} (uploading a new file replaces it)")
                : F.File("file", "Document copy (optional)"),
            F.Check("archived", "Archive this document (stop reminders)", item.IsOn("archived")),
        }, "Save", async v =>
        {
            var isComp = v.IsOn("company");
            var owner = v.Txt("owner").Trim();
            if (v.Txt("expires") == "") return "Expiry date is required.";
            if (!isComp && owner == "") return "Choose an owner or mark as Company document.";

            JsonObject? filePayload = null;
            var filePath = v.Txt("file");
            if (filePath != "")
            {
                var up = ReadUpload(filePath, 12);
                if (up == null) return "Could not read selected file.";
                filePayload = new JsonObject
                {
                    ["name"] = up.Txt("name"),
                    ["mime"] = up.Txt("mime"),
                    ["data"] = up.Txt("data"),
                };
            }

            var body = new JsonObject
            {
                ["id"] = editId.HasValue ? (JsonNode)editId.Value : null,
                ["kind"] = v.Txt("kind"),
                ["title"] = v.Txt("title").Trim(),
                ["number"] = v.Txt("number").Trim(),
                ["owner"] = isComp ? "" : owner,
                ["team"] = v.Txt("team"),
                ["issued"] = v.Txt("issued") is { Length: > 0 } iss ? iss : null,
                ["expires"] = v.Txt("expires"),
                ["notes"] = v.Txt("notes").Trim(),
                ["archived"] = v.IsOn("archived"),
                ["file"] = filePayload,
            };
            return await Send("/api/expiry/items", body, editId != null ? "Document updated" : "Document added", "PUT");
        }, 560);
    }
}

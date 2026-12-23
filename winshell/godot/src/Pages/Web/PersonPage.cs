// People 360 profile view (web: pages/People.tsx, Person): one person across Equipment, PCs, SIM, Software, Tickets, Phone, Tablets, VPN, Forms and Groups.
using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Pages;

[Route("/people/*")]
public partial class PersonPage : Live
{
    protected override string Title => "Person";
    protected override string HeadIcon => "lucide:user";

    static readonly string[] Mon = { "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec" };

    string? _photoOverride;
    bool _photoSet, _showEmptyDetails;
    int _deciding;

    static string FmtNum(string n) => n.Length == 10 ? $"{n[..3]} {n[3..6]} {n[6..]}" : n;
    static string Money(double? v) => v is double x ? x.ToString("#,0.00", CultureInfo.InvariantCulture) : "—";

    protected override Task Load()
    {
        var u = Uri.EscapeDataString(Id);
        return Task.WhenAll(
            Get("d", $"/api/people/{u}"),
            Get("reqs", $"/api/people/{u}/item-requests", true),
            Get("emp", $"/api/emp-update/person/{u}", true));
    }

    static Label CapsHead(string text)
    {
        var l = K.Text(text.ToUpperInvariant(), 11.5f, P.Muted, 700);
        l.LabelSettings.Font = Fonts.Tight(700, 1);
        return l;
    }

    static Control TintedKpi(string label, string value, string hint, string tone)
    {
        var tc = U.Tone(tone);
        var v = K.V(3);
        v.AddChild(K.Text(label.ToUpperInvariant(), 11, P.Muted, 700));
        v.AddChild(K.Text(value, value.Length > 8 ? 18 : 24, tc ?? P.Text, 750).Ellipsis());
        if (hint != "") v.AddChild(K.Text(hint, 12, P.Muted).Ellipsis());
        var bg = tc is Color t ? Tokens.Mix(P.Glass, t, 0.09f) : P.Glass;
        var bd = tc is Color b ? Tokens.Mix(P.Line, b, 0.38f) : P.Line;
        var p = K.Panel(K.Box(bg, 12, bd, 1, 14, 12), v);
        p.SizeFlagsHorizontal = SizeFlags.ExpandFill;
        return p;
    }

    static Control GroupChip(string text)
    {
        var hue = Tokens.Hue(text);
        var dotC = Tokens.Hsl(hue, 0.72, P.Dark ? 0.62 : 0.46);
        var r = K.H(6);
        var d = new Panel { MouseFilter = MouseFilterEnum.Ignore, CustomMinimumSize = new Vector2(7, 7), SizeFlagsVertical = SizeFlags.ShrinkCenter };
        d.AddThemeStyleboxOverride("panel", K.Box(dotC, 4));
        r.AddChild(d);
        r.AddChild(K.Text(text, 12, P.Text2, 600));
        var chip = K.Panel(K.Box(P.CardSoft, 14, P.Line, 1, 10, 4), r);
        chip.SizeFlagsVertical = SizeFlags.ShrinkCenter;
        return chip;
    }

    protected override void View(U u)
    {
        var d = D["d"];
        var user = d?["user"];
        if (user == null)
        {
            u.Header("Person", "", "lucide:user");
            var ev = K.V(0);
            u.In(ev, true).Empty("Person not found.", "", "lucide:user");
            u.Add(K.Panel(Parts.GlassBox(12), ev));
            return;
        }

        var username = user.Txt("username");
        var name = user.Txt("name");
        var s = d?["sources"];
        bool isMe = d.IsOn("is_me");
        bool isHr = Api.User.IsOn("hr");
        bool canConfirmFull = Api.Can("feature:asset_confirm", "full");
        bool canEditItems = isMe || canConfirmFull;
        bool canAssetsConsole = Api.Can("console:assets");
        var photo = _photoSet ? _photoOverride : user.Txt("photo");

        var assetsSrc = s?["assets"];
        var pcsSrc = s?["pcs"];
        var simSrc = s?["sim"];
        var ticketsSrc = s?["tickets"];
        var phoneSrc = s?["phone"];
        var tabletsSrc = s?["tablets"];
        var vpnSrc = s?["vpn"];
        var formsSrc = s?["forms"];
        var simItems = simSrc.Rows("items");
        var firstSim = simItems.FirstOrDefault();
        var bills = firstSim.Rows("bills");
        var lastBill = bills.LastOrDefault();
        var phoneItems = phoneSrc.Rows("items");
        var firstPhone = phoneItems.FirstOrDefault();
        var org = d?["org"];
        var chain = org.Rows("chain");
        var reports = org.Rows("reports");
        var groups = user.List("groups").Select(x => x?.ToString() ?? "").Where(x => x != "").ToList();

        u.Header(name, Fmt.Join(user.Txt("title"), user.Txt("department"), user.Txt("ou")), "lucide:user");

        // Hero card
        u.Panel("", "", p =>
        {
            var top = K.H(16);
            top.AddChild(U.Face(name, username, 112, photo ?? ""));
            var who = K.V(6);
            who.SizeFlagsHorizontal = SizeFlags.ExpandFill;
            who.AddChild(U.T(name, 20, 700));
            who.AddChild(U.M(user.Txt("title", "—") + (user.Txt("department") is { Length: > 0 } dep ? $" · {dep}" : "")));
            who.AddChild(U.RowOf(
                U.Badge(user.IsOn("enabled") ? "account active" : "account disabled", user.IsOn("enabled") ? "ok" : "crit"),
                user.Txt("role") is { Length: > 0 } role ? U.Badge(role, "info") : null,
                user.Txt("division") is { Length: > 0 } div ? U.Badge(div) : null,
                U.Badge(user.Txt("last_login") is { Length: > 0 } ll ? $"last in NEXUS-GRID {Fmt.Ago(ll)}" : "never signed in to NEXUS-GRID"),
                isMe || isHr ? U.Small("Change photo", () => OpenPhotoDialog(username, name, photo, isMe), "lucide:camera") : null));
            top.AddChild(who);
            p.Add(top);

            if (user.IsOn("enabled") && !isMe)
            {
                var enc = Uri.EscapeDataString(username);
                p.Row(
                    U.Primary("Chat", () => Go?.Invoke($"/chat?with={enc}"), "lucide:message-circle"),
                    U.Small("Call", () => Go?.Invoke($"/chat?with={enc}&call=voice"), "lucide:phone"),
                    U.Small("Video", () => Go?.Invoke($"/chat?with={enc}&call=video"), "lucide:video"));
            }

            p.Kv(
                ("Reports to", chain.Count > 0 ? chain[0].Txt("name") : "—"),
                ("Direct reports", reports.Count.ToString()),
                ("Login", username),
                ("E-mail", user.Txt("email", "—")),
                ("Extension", firstPhone.Txt("ext", "—")),
                ("Mobile", firstSim != null ? FmtNum(firstSim.Txt("number")) : "—"));

            var snipeId = assetsSrc.Num("snipe_id");
            p.Row(
                Api.Can("tab:tickets") ? U.Primary("Send a task", () => Go?.Invoke($"/tickets?v=tasks&new=task&to={Uri.EscapeDataString(username)}"), "lucide:send") : null,
                Api.Can("console:ad") ? U.Small("AD account", () => Go?.Invoke($"/consoles/ad?q={Uri.EscapeDataString(username)}"), "lucide:key") : null,
                canConfirmFull ? U.Small("Ask to confirm equipment", () => Go?.Invoke($"/asset-confirm?to={Uri.EscapeDataString(username)}"), "lucide:clipboard-check") : null,
                canEditItems ? U.Small("Add / report item", () => OpenItemModal(username, "add", "equipment"), "lucide:plus") : null,
                assetsSrc != null && assetsSrc.IsOn("ok") && snipeId > 0 && canAssetsConsole ? U.Small("Assets console", () => Go?.Invoke($"/consoles/assets?person={snipeId}"), "lucide:box") : null,
                assetsSrc != null && assetsSrc.IsOn("ok") && snipeId > 0 && assetsSrc.IsOn("can_edit") ? U.Small("Give equipment", () => Go?.Invoke($"/consoles/assets?give={snipeId}"), "lucide:plus") : null,
                Api.User.IsOn("superadmin") && !isMe ? U.Small("Lock out…", () => Go?.Invoke($"/lockout?user={Uri.EscapeDataString(username)}"), "lucide:lock") : null);
        });

        // Employee details (if available)
        ViewEmployeeDetails(u, username, isMe);

        // Reporting line
        if (org != null)
        {
            u.Panel("Reporting line", "", p =>
            {
                if (chain.Count == 0) p.Faint("No line manager recorded.");
                else
                {
                    var up = chain.AsEnumerable().Reverse().ToList();
                    p.Row(up.Select(m => (Control?)U.Small(m.Txt("name"), () => Go?.Invoke("/people/" + Uri.EscapeDataString(m.Txt("username"))), "lucide:user")).ToArray());
                }
                p.Item(name, Fmt.Join(user.Txt("title"), user.Txt("department")), U.Face(name, username, 34, photo ?? ""), null,
                    reports.Count > 0 ? U.Badge($"{reports.Count} direct report{(reports.Count == 1 ? "" : "s")}", "info") : null);
                if (reports.Count == 0) p.Faint("No direct reports.");
                else
                {
                    p.H($"{reports.Count} direct report{(reports.Count == 1 ? "" : "s")}");
                    p.Grid(220, reports.Select(r => p.Card(c =>
                    {
                        var ru = r.Txt("username");
                        c.Bar(U.T(r.Txt("name"), 13.5f, 600), r.Num("count") > 0 ? U.Badge(r.Num("count").ToString()) : null);
                        c.Faint(r.Txt("title", r.Txt("department", ru)));
                    }, () => Go?.Invoke("/people/" + Uri.EscapeDataString(r.Txt("username"))))));
                }
            }, U.Small("Open org chart", () => Go?.Invoke($"/people?v=org&focus={Uri.EscapeDataString(username)}"), "lucide:network"));
        }

        // KPI tiles
        int eqCount = assetsSrc.Rows("items").Count;
        int devTotal = pcsSrc.Rows("items").Count + tabletsSrc.Rows("items").Count + vpnSrc.Rows("items").Count;
        int openTk = ticketsSrc.Num("open");
        var lastMonth = lastBill.Txt("month");
        var lastBillSub = lastMonth.Length >= 7 && int.TryParse(lastMonth[5..7], out var lmm) && lmm is >= 1 and <= 12
            ? $"{Mon[lmm - 1]} {lastMonth[..4]}"
            : "no SIM bill";
        u.Grid(170, new[]
        {
            TintedKpi("Equipment", eqCount.ToString(), "items in Snipe-IT", eqCount > 0 ? "accent" : ""),
            TintedKpi("Devices", devTotal.ToString(), "PCs, tablets and VPN", devTotal > 0 ? "info" : ""),
            TintedKpi("Open tickets", openTk.ToString(), $"{ticketsSrc.Rows("items").Count} in total", openTk > 0 ? "warn" : ""),
            TintedKpi("Last phone bill", lastBill != null ? $"AED {Money(lastBill.Dbl("amount"))}" : "—", lastBillSub, lastBill != null ? "ok" : ""),
            TintedKpi("Groups", groups.Count.ToString(), "AD security groups", ""),
        }, 10);

        // Pending item requests
        var reqsResp = D.GetValueOrDefault("reqs");
        var itemReqs = reqsResp.Rows("requests");
        bool canApprove = reqsResp.IsOn("can_approve");
        var pendingReqs = itemReqs.Where(r => r.Txt("status") == "pending").ToList();
        if (pendingReqs.Count > 0)
        {
            u.Panel("Pending approvals & changes", $"{pendingReqs.Count} pending", p =>
            {
                p.Items(pendingReqs, (i, ir) =>
                {
                    int id = ir.Num("id");
                    var pl = ir["payload"];
                    var title = pl.Txt("title", pl.Txt("make_model", pl.Txt("number", pl.Txt("license", pl.Txt("tag", ir.Txt("category"))))));
                    var sn = pl?["snipe"];
                    var snipeNote = sn != null
                        ? $"Snipe-IT record: {Fmt.Join(sn.Txt("tag"), sn.Txt("name"), sn.Txt("serial") is { Length: > 0 } s2 ? $"S/N {s2}" : "")} — {(sn.Txt("assigned") is { Length: > 0 } ag ? $"with {ag}" : "free")}"
                        : "";
                    var sub = Fmt.Join(ir.Txt("category"), ir.Txt("action"),
                        pl.Txt("serial") is { Length: > 0 } ps ? $"S/N {ps}" : "",
                        pl.Txt("tag") is { Length: > 0 } pt ? $"Tag {pt}" : "",
                        pl.Txt("number"), pl.Txt("license"), pl.Txt("note"), snipeNote, Fmt.Ago(ir.Txt("created_at")));
                    bool hasSnipe = pl.Num("snipe_id") > 0;
                    i.Item(title, sub, null, null,
                        canApprove && hasSnipe ? U.Small("Approve & assign", () => _ = DecideItemReq(id, "approved", true), "", "primary") : null,
                        canApprove ? U.Small("Approve", () => _ = DecideItemReq(id, "approved", false), "", "primary") : null,
                        canApprove ? U.Small("Decline", () => _ = DecideItemReq(id, "rejected", false), "", "danger") : U.Badge("awaiting IT", "warn"));
                });
            });
        }

        // Service cards grid (two columns)
        var approvedSelf = itemReqs.Where(r => r.Txt("status") == "approved" && r["payload"].Num("snipe_id") == 0).ToList();
        u.Cols(new[] { 1f, 1f }, left =>
        {
            ServiceCard(left, "Equipment", assetsSrc,
                assetsSrc.Num("snipe_id") > 0 && canAssetsConsole ? $"/consoles/assets?person={assetsSrc.Num("snipe_id")}" : "/consoles/assets?tab=people",
                assetsSrc.IsOn("can_edit") && assetsSrc.Num("snipe_id") > 0
                    ? U.Icon("lucide:plus", "Give equipment", () => Go?.Invoke($"/consoles/assets?give={assetsSrc.Num("snipe_id")}"), 28)
                    : canEditItems ? U.Icon("lucide:plus", "Add or report equipment", () => OpenItemModal(username, "add", "equipment"), 28) : null,
                p => p.Items(assetsSrc.Rows("items"), (i, x) =>
                {
                    var url = x.Txt("url");
                    Action? click = url != "" && canAssetsConsole ? () => Go?.Invoke(url) : x.Txt("kind") == "asset" ? () => Go?.Invoke($"/devices/{Uri.EscapeDataString("s:" + x.Txt("id"))}") : null;
                    i.Item(x.Txt("name"), Fmt.Join(x.Txt("tag"), x.Txt("model") != x.Txt("name") ? x.Txt("model") : "",
                            x.Txt("serial") is { Length: > 0 } sn ? $"S/N {sn}" : "", x.Txt("category"), x.Txt("status"),
                            x.Txt("since") is { Length: >= 10 } sc ? $"since {(Fmt.D(sc[..10]) is DateTime sd ? sd.ToString(sd.Year == DateTime.Today.Year ? "MMM d" : "MMM d, yyyy", CultureInfo.InvariantCulture) : sc[..10])}" : ""),
                        null, click,
                        canEditItems ? U.Icon("lucide:pencil", "Request modification", () => OpenItemModal(username, "modify", "equipment", x), 28) : null);
                }));

            ServiceCard(left, "Company SIM", simSrc,
                canAssetsConsole ? "/consoles/assets?tab=sims" : "/billing",
                canEditItems ? U.Icon("lucide:plus", "Add or update SIM", () => OpenItemModal(username, "add", "sim"), 28) : null,
                p =>
                {
                    foreach (var l in simItems)
                    {
                        var num = l.Txt("number");
                        p.Item(FmtNum(num), $"{l.Txt("operator")} · {l.Txt("plan")} · plan AED {Money(l.Dbl("price_vat"))}",
                            null, () => Go?.Invoke("/billing"),
                            canEditItems ? U.Icon("lucide:pencil", "Request SIM change", () => OpenItemModal(username, "modify", "sim", l), 28) : null);
                        var lBills = l.Rows("bills");
                        if (lBills.Count > 0)
                            p.Chart(ChartKind.Columns, lBills.Select(b => b.Txt("month")).ToList(),
                                new[] { ("AED", lBills.Select(b => b.Dbl("amount")).ToArray()) }, 100, v => $"AED {Money(v)}");
                    }
                });

            ServiceCard(left, "Tickets", ticketsSrc, "/tickets", null,
                p => p.Items(ticketsSrc.Rows("items").Take(8), (i, t) =>
                    i.Item(t.Txt("title"), Fmt.Join($"#{t.Txt("number")}", t.Txt("group"), Fmt.Ago(t.Txt("updated"))),
                        null, () => Go?.Invoke($"/tickets?t={t.Txt("id")}"), U.Badge(t.Txt("state")))));

            ServiceCard(left, "Tablets", tabletsSrc, "/consoles/android", null,
                p => p.Items(tabletsSrc.Rows("items"), (i, x) =>
                    i.Item(x.Txt("name"), Fmt.Join(x.Txt("model"), x.Txt("android") is { Length: > 0 } an ? $"Android {an}" : "", x["battery"] != null ? $"{x.Num("battery")}% battery" : ""),
                        null, () => Go?.Invoke($"/devices/{Uri.EscapeDataString("a:" + x.Txt("number"))}"),
                        x["online"] != null ? U.Dot(x.IsOn("online") ? "ok" : "", 8) : null)));

            ServiceCard(left, "Equipment forms", formsSrc, "/asset-confirm", null,
                p => p.Items(formsSrc.Rows("items"), (i, x) =>
                    i.Item($"Form #{x.Txt("id")} · {x.Num("count")} item(s)",
                        Fmt.Ago(x.Txt("created_at")) + (x.Num("issues") > 0 ? $" · {x.Num("issues")} change(s)" : ""),
                        null, () => Go?.Invoke(isMe ? $"/my-assets?r={x.Txt("id")}" : $"/asset-confirm?review={x.Txt("id")}"),
                        U.Badge(x.Txt("status")))));
        }, right =>
        {
            ServiceCard(right, "Computers they sign in to", pcsSrc, "/consoles/mdm", null,
                p =>
                {
                    foreach (var x in pcsSrc.Rows("items"))
                    {
                        p.Item(x.Txt("name"), Fmt.Join(x.Txt("kind") == "server" ? "shared server" : x.Txt("model"), x.Txt("os"), x.Txt("ip"), x.Txt("as")),
                            null, () => Go?.Invoke($"/devices/{Uri.EscapeDataString("w:" + x.Txt("key"))}"),
                            x["online"] != null ? U.Dot(x.IsOn("online") ? "ok" : "", 8) : null);
                        if (x["disk_free_pct"] != null)
                            p.Add(U.Meter(100 - x.Dbl("disk_free_pct"), x.Dbl("disk_free_pct") < 15 ? "crit" : "accent", 4));
                    }
                });

            right.Panel("Software & self-reported items", $"{approvedSelf.Count}", p =>
            {
                if (approvedSelf.Count == 0) p.Faint("No approved self-reported software or items yet.");
                else p.Items(approvedSelf, (i, ir) =>
                {
                    var pl = ir["payload"];
                    var title = pl.Txt("title", pl.Txt("make_model", pl.Txt("number", pl.Txt("license", ir.Txt("category")))));
                    var sub = Fmt.Join(ir.Txt("category"),
                        pl.Txt("serial") is { Length: > 0 } ps ? $"S/N {ps}" : "",
                        pl.Txt("tag") is { Length: > 0 } pt ? $"Tag {pt}" : "",
                        pl.Txt("license"), pl.Txt("number"));
                    i.Item(title, sub, null, null,
                        U.Badge("approved", "ok"),
                        canEditItems ? U.Icon("lucide:pencil", "Modify", () => OpenItemModal(username, "modify", ir.Txt("category"), ir), 28) : null);
                });
            }, canEditItems ? U.Icon("lucide:plus", "Add software or item", () => OpenItemModal(username, "add", "software"), 28) : null);

            ServiceCard(right, "Desk phone", phoneSrc, "/consoles/pbx", null,
                p => p.Items(phoneItems, (i, x) =>
                    i.Item($"Extension {x.Txt("ext")}", Fmt.Join(x.Txt("name"), x.Txt("type"), x.Num("voicemail") > 0 ? $"{x.Num("voicemail")} new voicemail" : ""),
                        null, () => Go?.Invoke("/consoles/pbx"),
                        x["online"] != null ? U.Dot(x.IsOn("online") ? "ok" : "", 8) : null)));

            ServiceCard(right, "VPN devices", vpnSrc, "/consoles/vpn", null,
                p => p.Items(vpnSrc.Rows("items"), (i, x) =>
                {
                    var ips = x.List("ips");
                    i.Item(x.Txt("name"), Fmt.Join(ips.Count > 0 ? ips[0]?.ToString() : "", x.IsOn("expired") ? "expired" : "", x.Txt("kind")),
                        null, () => Go?.Invoke(x.Txt("id") != "" ? $"/devices/{Uri.EscapeDataString("v:" + x.Txt("id"))}" : "/consoles/vpn"),
                        x["online"] != null ? U.Dot(x.IsOn("online") ? "ok" : "", 8) : null);
                }));
        });

        // Groups & access
        u.Panel("", "", p =>
        {
            p.Bar(CapsHead("Groups & access"), U.M($"{groups.Count}", 11.5f));
            if (groups.Count == 0) p.Faint("No groups.");
            else p.Row(groups.Select(g => (Control?)GroupChip(g)).ToArray());
            var srcCount = (s as JsonObject)?.Count ?? 0;
            p.Faint($"OU: {user.Txt("ou", "—")} · gathered from {srcCount} services in {d.Num("ms")} ms");
        });
    }

    void ServiceCard(U col, string title, JsonNode? src, string go, Control? extra, Action<U> body)
    {
        var items = src.Rows("items");
        col.Panel("", "", p =>
        {
            p.Bar(CapsHead(title), src != null && src.IsOn("ok") ? U.M(items.Count.ToString(), 11.5f) : null, extra, U.Icon("lucide:arrow-right", $"Open in {title}", () => Go?.Invoke(go), 28));
            if (src == null) return;
            if (!src.IsOn("ok")) { p.Note($"Unavailable right now — {src.Txt("error")}", "warn"); return; }
            if (items.Count == 0) { p.Faint("Nothing here."); return; }
            body(p);
        });
    }

    async Task DecideItemReq(int id, string decision, bool checkout)
    {
        if (_deciding != 0) return;
        _deciding = id;
        await Do($"/api/item-requests/{id}/decide", new JsonObject { ["decision"] = decision, ["checkout_snipe"] = checkout }, $"Request {decision}");
        _deciding = 0;
    }
}

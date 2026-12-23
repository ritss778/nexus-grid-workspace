// Emergency lockout — new lockout wizard (find person, preview what will happen, confirm and submit).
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

public partial class LockoutPage
{
    string _q = "", _selectedUser = "", _previewErr = "", _reason = "", _confirmName = "", _submitErr = "";
    bool _searching, _previewLoading, _showOtherVpn, _submitting;
    List<JsonNode> _people = new();
    JsonNode? _preview;
    HashSet<string> _pickedMachines = new(), _pickedVpn = new();

    async Task SearchPeople(string q)
    {
        var trimmed = q.Trim();
        if (trimmed == "") { _people = new(); _searching = false; Redraw(); return; }
        _searching = true; Redraw();
        var (d, err, _) = await Api.Call("GET", "/api/people?q=" + Uri.EscapeDataString(trimmed));
        if (_q.Trim() != trimmed) return;
        _people = err == "" ? d.Rows("people").Take(12).ToList() : new();
        _searching = false;
        Redraw();
    }

    async Task LoadPreview(string username)
    {
        _previewLoading = true;
        _previewErr = "";
        _preview = null;
        _submitErr = "";
        _showOtherVpn = false;
        if (Loaded) Redraw();
        var (d, err, _) = await Api.Call("GET", "/api/lockout/preview/" + Uri.EscapeDataString(username));
        if (_selectedUser != username) return;
        if (err == "" && d != null)
        {
            _preview = d;
            _pickedMachines = d.Rows("machines").Where(m => m.IsOn("suggested")).Select(m => m.Txt("id")).ToHashSet();
            _pickedVpn = d.Rows("vpn").Where(v => v.IsOn("suggested")).Select(v => v.Txt("id")).ToHashSet();
        }
        else _previewErr = err != "" ? err : "Could not load details for this person.";
        _previewLoading = false;
        if (Loaded) Redraw();
    }

    void PickPerson(string username)
    {
        _selectedUser = username;
        _preview = null;
        _previewErr = "";
        _ = LoadPreview(username);
    }

    void ClearPerson()
    {
        _selectedUser = "";
        _preview = null;
        _previewErr = "";
        _reason = "";
        _confirmName = "";
        _submitErr = "";
        _showOtherVpn = false;
        _pickedMachines.Clear();
        _pickedVpn.Clear();
        Redraw();
    }

    bool CanSubmitNew()
    {
        if (_preview == null || _submitting) return false;
        if (_preview.Txt("refusal") != "" || _preview["active"] != null) return false;
        var target = _preview.Txt("name") is { Length: > 0 } nm ? nm : _preview.Txt("username");
        return _reason.Trim().Length >= 3 && NormalizeConfirm(_confirmName) == NormalizeConfirm(target);
    }

    async Task SubmitLockout()
    {
        if (_preview == null || _preview.Txt("refusal") != "" || _preview["active"] != null) return;
        _submitting = true;
        _submitErr = "";
        Redraw();
        var payload = new JsonObject
        {
            ["username"] = _preview.Txt("username"),
            ["confirm"] = _confirmName.Trim(),
            ["reason"] = _reason.Trim(),
            ["vpn"] = new JsonArray(_pickedVpn.Select(x => (JsonNode)x).ToArray()),
            ["machines"] = new JsonArray(_pickedMachines.Select(x => (JsonNode)x).ToArray()),
        };
        var (created, err, st) = await Api.Call("POST", "/api/lockout", payload);
        _submitting = false;
        if (err != "")
        {
            if (st == 423) AskUnlock("Emergency lockout", () => _ = SubmitLockout());
            else _submitErr = err;
            Redraw();
            return;
        }
        if (created != null)
        {
            var who = created.Txt("name") is { Length: > 0 } nm ? nm : created.Txt("username");
            Overlay.I.Toast($"Locked out {who}.");
            _justLocked = true;
            UpsertItem(created);
            OpenReport(created.Num("id"));
        }
    }

    void ViewNewLockout(U u)
    {
        u.Panel("Lock someone out", "", p =>
        {
            // Step 1: Find the person
            p.H("1 · Find the person");
            if (_selectedUser == "")
            {
                p.Add(p.Search("person-q", "Search name or login…", _q, s => { _q = s; _ = SearchPeople(s); }, 360, 0.18));
                if (_searching) p.Add(new SkeletonView { CustomMinimumSize = new Vector2(0, 90) });
                else if (_q.Trim() != "" && _people.Count == 0) p.Faint("No matching person found.");
                else if (_people.Count > 0)
                {
                    p.Items(_people, (i, hit) =>
                    {
                        var un = hit.Txt("username");
                        var nm = hit.Txt("name") is { Length: > 0 } n ? n : un;
                        var sub = Fmt.Join(un, hit.Txt("title"), hit.Txt("department"), hit.Txt("division"));
                        i.Item(nm, sub != "" ? sub : "—", null, () => PickPerson(un), Icons.Rect("lucide:chevron-right", 15, P.Muted));
                    });
                }
                else p.Faint("Type a name or username to choose someone.");
            }
            else
            {
                var dispName = _preview?.Txt("name") is { Length: > 0 } pn ? pn : _selectedUser;
                var meta = Fmt.Join(_selectedUser, _preview?.Txt("title"), _preview?.Txt("division"), _preview?.Txt("department"));
                p.Item(dispName, meta != "" ? meta : "—", null, null,
                    U.Btn("Change person", ClearPerson, "", "sm", !_submitting));
            }

            // Step 2: Check what will happen
            if (_selectedUser == "") return;
            p.Line2();
            p.H("2 · Check what will happen");

            if (_previewLoading) { p.Add(new SkeletonView { CustomMinimumSize = new Vector2(0, 180) }); return; }
            if (_previewErr != "")
            {
                p.Note(_previewErr, "crit", U.Small("Try again", () => _ = LoadPreview(_selectedUser)));
                return;
            }
            if (_preview == null) return;

            var refusal = _preview.Txt("refusal");
            var hasActive = _preview["active"] != null;
            if (refusal != "")
            {
                p.Note($"Cannot lock out this account\n{refusal}", "crit");
                return;
            }
            if (hasActive)
            {
                int activeId = _preview.Num("active");
                p.Note("Already locked out\nThis person already has an active lockout.", "warn",
                    U.Small("Open report", () => OpenReport(activeId), "lucide:file-text", "primary"));
                return;
            }

            if (_preview.IsOn("is_admin")) p.Note("This person is an administrator.", "warn");
            if (!_preview.IsOn("enabled")) p.Note("The account is already disabled in AD.", "info");

            var problems = _preview.List("problems").Select(x => x?.ToString() ?? "").Where(s => s != "").ToList();
            if (problems.Count > 0)
                p.Note("Heads up\n" + string.Join("\n", problems.Select(x => "• " + x)), "warn");

            // What will happen
            p.H("What will happen");
            var will = _preview.List("will").Select(x => x?.ToString() ?? "").Where(s => s != "").ToList();
            if (will.Count == 0) p.Faint("—");
            else
            {
                var wv = K.V(4);
                foreach (var w in will) wv.AddChild(U.Wrap("• " + w, 13.5f, P.Text2));
                p.Add(wv);
            }

            // Computers and phones
            p.H("Computers and phones to lock");
            var machines = _preview.Rows("machines");
            if (machines.Count == 0) p.Faint("No computers or phones listed.");
            else
            {
                var mv = K.V(6);
                foreach (var m in machines)
                {
                    var mid = m.Txt("id");
                    var isPhone = m.Txt("kind") == "phone";
                    var name = m.Txt("name") is { Length: > 0 } mn ? mn : mid != "" ? mid : "—";
                    var meta = $"{(isPhone ? "Phone" : "Computer")} · {(m.IsOn("online") ? "Online" : "Offline")}";
                    var row = K.H(10);
                    row.AddChild(U.Switch(_pickedMachines.Contains(mid), on =>
                    {
                        if (on) _pickedMachines.Add(mid); else _pickedMachines.Remove(mid);
                    }));
                    row.AddChild(Icons.Rect(isPhone ? "lucide:smartphone" : "lucide:laptop", 15, P.Muted));
                    var tv = K.V(1); tv.SizeFlagsHorizontal = SizeFlags.ExpandFill;
                    var top = K.H(6); top.AddChild(U.T(name, 13.5f, 600));
                    if (m.IsOn("suggested")) top.AddChild(U.Badge("looks like theirs", "info"));
                    tv.AddChild(top);
                    tv.AddChild(U.M(meta, 12));
                    row.AddChild(tv);
                    mv.AddChild(K.Panel(K.Box(P.CardSoft, 8, P.Line, 1, 10, 8), row));
                }
                p.Add(mv);
            }

            // VPN devices
            p.H("VPN devices to sign out");
            var vpnAll = _preview.Rows("vpn");
            var suggestedVpn = vpnAll.Where(v => v.IsOn("suggested")).ToList();
            var otherVpn = vpnAll.Where(v => !v.IsOn("suggested")).ToList();
            if (suggestedVpn.Count == 0 && otherVpn.Count == 0) p.Faint("No VPN devices listed.");
            else
            {
                void AddVpnRow(VBoxContainer host, JsonNode v, bool showTag)
                {
                    var vid = v.Txt("id");
                    var name = v.Txt("name") is { Length: > 0 } vn ? vn : vid != "" ? vid : "—";
                    var meta = $"{(v.Txt("kind") is { Length: > 0 } vk ? vk : "—")} · {(v.IsOn("online") ? "Online" : "Offline")}";
                    var row = K.H(10);
                    row.AddChild(U.Switch(_pickedVpn.Contains(vid), on =>
                    {
                        if (on) _pickedVpn.Add(vid); else _pickedVpn.Remove(vid);
                    }));
                    row.AddChild(Icons.Rect("lucide:shield", 15, P.Muted));
                    var tv = K.V(1); tv.SizeFlagsHorizontal = SizeFlags.ExpandFill;
                    var top = K.H(6); top.AddChild(U.T(name, 13.5f, 600));
                    if (showTag) top.AddChild(U.Badge("looks like theirs", "info"));
                    tv.AddChild(top);
                    tv.AddChild(U.M(meta, 12));
                    row.AddChild(tv);
                    host.AddChild(K.Panel(K.Box(P.CardSoft, 8, P.Line, 1, 10, 8), row));
                }

                var vv = K.V(6);
                foreach (var v in suggestedVpn) AddVpnRow(vv, v, true);
                if (_showOtherVpn) foreach (var v in otherVpn) AddVpnRow(vv, v, false);
                p.Add(vv);

                if (otherVpn.Count > 0)
                {
                    var label = _showOtherVpn
                        ? "Hide other VPN devices"
                        : $"Show {otherVpn.Count} other VPN device{(otherVpn.Count == 1 ? "" : "s")}";
                    p.Add(U.Small(label, () => { _showOtherVpn = !_showOtherVpn; Redraw(); }, _showOtherVpn ? "lucide:chevron-down" : "lucide:chevron-right"));
                }
            }

            // Equipment to collect (read-only)
            p.H("Equipment to collect");
            var equipment = _preview.Rows("equipment");
            if (equipment.Count == 0) p.Faint("No assigned equipment.");
            else p.Items(equipment, (i, eq) =>
            {
                var tag = eq.Txt("tag") is { Length: > 0 } t ? $"Tag {t}" : "Tag —";
                var cat = eq.Txt("category") is { Length: > 0 } c2 ? c2 : "—";
                var ser = eq.Txt("serial") is { Length: > 0 } s2 ? $"S/N {s2}" : "S/N —";
                i.Item(eq.Txt("name") is { Length: > 0 } en ? en : "—", $"{tag} · {cat} · {ser}");
            });

            // By hand
            var byHand = _preview.List("by_hand").Select(x => x?.ToString() ?? "").Where(s => s != "").ToList();
            if (byHand.Count > 0)
            {
                p.Add(p.Card(c =>
                {
                    c.H("By hand");
                    foreach (var item in byHand) c.Text("• " + item, 13.5f);
                }));
            }

            // Step 3: Confirm
            p.Line2();
            p.H("3 · Confirm");
            var targetName = _preview.Txt("name") is { Length: > 0 } tn ? tn : _preview.Txt("username");
            var submitBtn = U.Btn(_submitting ? "Locking out…" : $"Lock out {FirstName(targetName)}", () => _ = SubmitLockout(), "lucide:lock", "danger", CanSubmitNew());
            void SyncSubmit() => SetBtnEnabled(submitBtn, CanSubmitNew(), () => _ = SubmitLockout());

            p.Add(U.T("Reason", 12.5f, 600, P.Text2));
            var reasonEdit = new TextEdit
            {
                Text = _reason,
                PlaceholderText = "For example: stolen laptop, immediate offboarding…",
                WrapMode = TextEdit.LineWrappingMode.Boundary,
                CustomMinimumSize = new Vector2(0, 72),
                Editable = !_submitting,
            };
            Form.Style(reasonEdit);
            reasonEdit.TextChanged += () => { _reason = reasonEdit.Text; SyncSubmit(); };
            p.Add(reasonEdit);
            p.Faint("At least 3 characters.");

            p.Add(U.T($"Type {targetName} to confirm", 12.5f, 600, P.Text2));
            var confirmEdit = Form.Box(new Field1(targetName, 14, _confirmName));
            confirmEdit.Editable = !_submitting;
            confirmEdit.TextChanged += s => { _confirmName = s; SyncSubmit(); };
            p.Add(confirmEdit);

            if (_submitErr != "") p.Note(_submitErr, "crit");
            p.Add(submitBtn);
        });
    }
}

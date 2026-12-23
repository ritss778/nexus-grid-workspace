// HR employee details update form (web: pages/HrUpdate.tsx): time-limited link for HR to fill in and submit employee details.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Shell;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Pages;

[Route("/hr-update/*")]
public partial class HrUpdatePage : Live
{
    protected override string Title => "Employee details";
    protected override string HeadIcon => "lucide:users";

    static readonly Dictionary<string, string> CoSpelling = new();

    string _sel = "", _q = "", _show = "missing", _saving = "";
    bool _busy;
    readonly Dictionary<string, JsonObject> _pend = new();
    double _flushTimer = -1;
    Label? _saveStatusLbl;

    string BasePath => $"/api/emp-update/form/{Uri.EscapeDataString(Id)}";

    protected override Task Load() => Get("d", BasePath);

    public override void _Process(double delta)
    {
        base._Process(delta);
        if (_flushTimer < 0) return;
        _flushTimer -= delta;
        if (_flushTimer < 0) _ = Flush();
    }

    async Task Flush()
    {
        if (_pend.Count == 0) return;
        var snap = _pend.ToDictionary(kv => kv.Key, kv => kv.Value.DeepClone() as JsonObject ?? new JsonObject());
        _pend.Clear();
        _saving = "saving";
        Redraw();
        try
        {
            foreach (var (u, vals) in snap)
            {
                var (_, err, _) = await Api.Call("PUT", $"{BasePath}/draft", new JsonObject { ["username"] = u, ["values"] = vals });
                if (err != "") throw new InvalidOperationException(err);
            }
            _saving = "saved";
        }
        catch (Exception e)
        {
            Overlay.I.Toast(e.Message, true);
            foreach (var (u, vals) in snap)
            {
                if (!_pend.TryGetValue(u, out var cur)) _pend[u] = vals;
                else foreach (var kv in vals) if (!cur.ContainsKey(kv.Key)) cur[kv.Key] = kv.Value?.DeepClone();
            }
            _saving = "";
        }
        Redraw();
    }

    static string NormCo(string x)
    {
        var nfd = x.Normalize(NormalizationForm.FormD);
        var sb = new StringBuilder(nfd.Length);
        foreach (var ch in nfd)
            if (System.Globalization.CharUnicodeInfo.GetUnicodeCategory(ch) != System.Globalization.UnicodeCategory.NonSpacingMark)
                sb.Append(ch);
        return Regex.Replace(sb.ToString().ToLowerInvariant().Replace("&", " and "), @"[^a-z0-9]+", " ").Trim();
    }

    static List<string> CompanySuggestions(List<JsonNode> people, JsonNode row, string current)
    {
        var variants = new Dictionary<string, Dictionary<string, int>>();
        var byTeam = new Dictionary<string, int>();
        var rUser = row.Txt("username");
        var team = row.IsOn("new") ? row["values"].Txt("new:ou") : row.Txt("ou");
        var parts = team.Split(" / ");
        var top = string.Join(" / ", parts.Take(3));

        foreach (var p in people)
        {
            var c = p["values"].Txt("ad:company").Trim();
            if (c == "" || p.Txt("username") == rUser) continue;
            var k = NormCo(c);
            if (!variants.TryGetValue(k, out var m)) variants[k] = m = new();
            m[c] = m.GetValueOrDefault(c) + 1;
            var pt = p.IsOn("new") ? p["values"].Txt("new:ou") : p.Txt("ou");
            if (top != "" && (pt == team || pt.StartsWith(top, StringComparison.Ordinal)))
                byTeam[k] = byTeam.GetValueOrDefault(k) + (pt == team ? 3 : 1);
        }

        string Best(Dictionary<string, int> m) => m.OrderByDescending(kv => Regex.IsMatch(kv.Key, @"[^\x00-\x7f]") ? 1 : 0)
            .ThenByDescending(kv => kv.Key != kv.Key.ToUpperInvariant() ? 1 : 0)
            .ThenByDescending(kv => kv.Value)
            .First().Key;

        var curNorm = NormCo(current);
        return variants.Keys
            .OrderByDescending(k => byTeam.GetValueOrDefault(k))
            .ThenByDescending(k => variants[k].Values.Sum())
            .Select(k => CoSpelling.GetValueOrDefault(k, Best(variants[k])))
            .Where(n => !(curNorm != "" && NormCo(n) == curNorm && n == current.Trim()))
            .Take(6)
            .ToList();
    }

    int MissingCount(JsonNode r, List<string> reqKeys)
    {
        var vals = r["values"];
        return reqKeys.Count(k => k == "photo" ? vals.Txt("photo") == "" && !r.IsOn("photo_draft") : vals.Txt(k).Trim() == "");
    }

    static int ChangedCount(JsonNode r)
    {
        if (r.IsOn("new")) return 1;
        var vals = r["values"] as JsonObject;
        var cur = r["current"];
        int c = r.IsOn("photo_draft") ? 1 : 0;
        if (vals != null)
            foreach (var kv in vals)
                if (kv.Key != "photo" && (kv.Value?.ToString() ?? "") != cur.Txt(kv.Key)) c++;
        return c;
    }

    void SetVal(string u, string k, string v, bool redraw = true)
    {
        var d = D["d"];
        var p = d.Rows("people").FirstOrDefault(x => x.Txt("username") == u);
        if (p is JsonObject po)
        {
            if (po["values"] is not JsonObject vo) po["values"] = vo = new JsonObject();
            vo[k] = v;
            if (po.IsOn("new"))
            {
                var dn = vo.Txt("ad:displayName");
                po["name"] = dn != "" ? dn : $"{vo.Txt("ad:givenName")} {vo.Txt("ad:sn")}".Trim() is { Length: > 0 } nm ? nm : "New employee";
                if (k == "new:ou") po["ou"] = v;
            }
        }
        if (!_pend.TryGetValue(u, out var pv)) _pend[u] = pv = new JsonObject();
        pv[k] = v;
        _saving = "saving";
        _flushTimer = 1.2;
        if (GodotObject.IsInstanceValid(_saveStatusLbl))
            _saveStatusLbl!.Text = "saving…";
        if (redraw) Redraw();
    }

    async Task AddNew()
    {
        var bytes = System.Security.Cryptography.RandomNumberGenerator.GetBytes(4);
        var id = "new:" + Convert.ToHexString(bytes).ToLowerInvariant();
        var (_, err, _) = await Api.Call("PUT", $"{BasePath}/draft", new JsonObject { ["username"] = id, ["values"] = new JsonObject { ["new:ou"] = "" } });
        if (err != "") { Overlay.I.Toast(err, true); return; }
        if (D["d"]?["people"] is JsonArray arr)
            arr.Insert(0, new JsonObject
            {
                ["username"] = id, ["name"] = "New employee", ["ou"] = "",
                ["current"] = new JsonObject(), ["values"] = new JsonObject { ["new:ou"] = "" },
                ["photo_draft"] = false, ["missing"] = new JsonArray(), ["new"] = true,
            });
        _show = "all"; _q = ""; _sel = id;
        Redraw();
    }

    void RemoveNew(string id) => Ask("Remove new employee", "Remove this new employee from the form?", "Remove", async () =>
    {
        await Flush();
        var (_, err, _) = await Api.Call("PUT", $"{BasePath}/draft", new JsonObject { ["username"] = id, ["values"] = new JsonObject { ["__remove"] = 1 } });
        if (err != "") { Overlay.I.Toast(err, true); return; }
        if (D["d"]?["people"] is JsonArray arr)
        {
            for (int i = arr.Count - 1; i >= 0; i--)
                if (arr[i].Txt("username") == id) arr.RemoveAt(i);
        }
        _sel = "";
        Redraw();
    });

    void SubmitForm(int changes)
    {
        if (changes == 0) { Overlay.I.Toast("Nothing changed yet."); return; }
        Ask("Send for approval", $"Send {changes} change(s) for approval? You can't edit this link after sending.", "Send", async () =>
        {
            _busy = true; Redraw();
            await Flush();
            var (res, err, _) = await Api.Call("POST", $"{BasePath}/submit", new JsonObject());
            _busy = false;
            if (err != "") { Overlay.I.Toast(err, true); Redraw(); return; }
            Overlay.I.Toast($"Sent {res.Num("changes")} change(s) for approval.");
            if (D["d"] is JsonObject doObj)
            {
                doObj["status"] = "submitted";
                doObj["editable"] = false;
            }
            Redraw();
        }, false);
    }

    void UploadPhoto(string u) => Form.Open("Upload photo", new[]
    {
        F.File("file", "Image file (up to 12 MB)", ".png", ".jpg", ".jpeg", ".webp", ".gif").Req(),
    }, "Upload", async v =>
    {
        var up = ReadUpload(v.Txt("file"), 12);
        if (up == null) return "Could not read that picture.";
        var mime = up.Txt("mime", "image/jpeg");
        var data = $"data:{mime};base64,{up.Txt("data")}";
        var (_, err, _) = await Api.Call("PUT", $"{BasePath}/photo/{Uri.EscapeDataString(u)}", new JsonObject { ["data"] = data });
        if (err != "") return err;
        var p = D["d"].Rows("people").FirstOrDefault(x => x.Txt("username") == u);
        if (p is JsonObject po) po["photo_draft"] = true;
        Overlay.I.Toast("Photo added — it goes for approval with the rest.");
        Redraw();
        return "";
    }, 440);

    protected override void View(U u)
    {
        var d = D["d"];
        bool editable = d.IsOn("editable");
        var status = d.Txt("status");
        var fields = d.Rows("fields");
        var people = d.Rows("people");
        var ous = d.List("ous").Select(x => x?.ToString() ?? "").Where(x => x != "").ToList();
        var reqKeys = fields.Where(f => f.IsOn("required")).Select(f => f.Txt("key")).ToList();

        int done = people.Count(r => MissingCount(r, reqKeys) == 0);
        int changes = people.Sum(ChangedCount);
        var sub = editable
            ? $"Fill in the blanks and correct anything wrong. Drafts save as you type. Link open until {Fmt.Full(d.Txt("expires_at"))}."
            : status == "submitted" ? "Sent for approval — thank you." : "This link is closed.";

        u.Header("Employee details", sub, "lucide:users",
            editable ? U.Primary($"Send {(changes > 0 ? changes + " " : "")}for approval", () => SubmitForm(changes), "lucide:send", !_busy) : null);

        if (d.Txt("note") is { Length: > 0 } note) u.Note(note, "info");

        u.Panel("", "", p =>
        {
            var saveText = _saving == "saving" ? " · saving…" : _saving == "saved" ? " · saved" : "";
            _saveStatusLbl = U.M(saveText.TrimStart(' ', '·'), 12);
            p.Progress($"{done} / {people.Count} people complete", (double)done / Math.Max(1, people.Count) * 100, $"{changes} change(s){saveText}", done == people.Count ? "ok" : "accent");
            p.Row(U.M("Drafts save automatically as you type.", 12), _saveStatusLbl);
        });

        var ql = _q.Trim().ToLowerInvariant();
        var list = people.Where(r =>
            (ql == "" || $"{r.Txt("name")} {r.Txt("username")} {r["values"].Txt("ad:title")} {r.Txt("ou")}".ToLowerInvariant().Contains(ql)) &&
            (_show == "all" || (_show == "missing" ? MissingCount(r, reqKeys) > 0 : ChangedCount(r) > 0))).ToList();
        var cur = people.FirstOrDefault(r => r.Txt("username") == _sel);
        var groups = fields.Select(f => f.Txt("group")).Distinct().ToList();
        var existingPeople = people.Where(r => !r.IsOn("new")).OrderBy(r => r.Txt("name")).ToList();

        u.Cols(new[] { 1.1f, 2f }, left =>
        {
            left.Panel("People", $"{list.Count}", p =>
            {
                var psb = p.Search("q", "Find a person…", _q, s => { _q = s; Redraw(); }, 180);
                psb.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
                p.Add(psb);
                p.Row(
                    editable ? U.Small("Add a missing employee", () => _ = AddNew(), "lucide:plus") : null,
                    U.Seg(_show, s => { _show = s; Redraw(); },
                        ("missing", "Missing details"),
                        ("changed", "Changed"),
                        ("all", "Everyone")));
                p.Items(list, (i, r) =>
                {
                    var ru = r.Txt("username");
                    int m = MissingCount(r, reqKeys), c = ChangedCount(r);
                    var rSub = r.IsOn("new") ? "new — not in AD yet" : r["values"].Txt("ad:title", ru);
                    i.Item(r.Txt("name"), rSub, U.Face(r.Txt("name"), ru, 32, r["current"].Txt("photo")),
                        () => { _sel = ru; Redraw(); },
                        m > 0 ? U.Badge($"{m} missing", "warn") : U.Badge("complete", "ok"),
                        c > 0 ? U.Badge($"{c} edited", "info") : null);
                }, "Nobody here.");
            });
        }, right =>
        {
            if (cur == null)
            {
                right.Panel("", "", p => p.Empty("Pick a person on the left to fill in their details.", "", "lucide:users"));
                return;
            }
            var cu = cur.Txt("username");
            bool isNew = cur.IsOn("new");
            right.Panel(cur.Txt("name"), Fmt.Join(isNew ? "New employee" : cu, cur.Txt("ou")), p =>
            {
                if (isNew)
                {
                    p.Add(RequestsPage.SectionHeading("New account"));
                    var ouOpts = new List<(string id, string label)> { ("", "— pick —") };
                    ouOpts.AddRange(ous.Select(o => (o, o)));
                    p.Add(U.T("Team (AD folder) *", 12.5f, 600));
                    var ouSel = U.Select(cur["values"].Txt("new:ou"), ouOpts, nv => SetVal(cu, "new:ou", nv), 240);
                    ouSel.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
                    p.Add(ouSel);
                    p.Add(U.T("Sign-in name (optional)", 12.5f, 600));
                    var samEdit = Form.Box(new Field1("made from the name, e.g. jsmith", 14, cur["values"].Txt("new:sam")));
                    samEdit.Editable = editable;
                    samEdit.TextChanged += txt => SetVal(cu, "new:sam", txt.ToLowerInvariant(), redraw: false);
                    p.Add(samEdit);
                    p.Faint("The account is created only after approval, switched off, with a password the admin sets when it's handed over.");
                }

                foreach (var g in groups)
                {
                    p.Add(RequestsPage.SectionHeading(g));
                    var gFields = fields.Where(f => f.Txt("group") == g).ToList();
                    foreach (var f in gFields)
                    {
                        var fk = f.Txt("key");
                        var label = f.Txt("label") + (f.IsOn("required") ? " *" : "");
                        var kind = f.Txt("kind");
                        var val = cur["values"].Txt(fk);
                        bool changed = !isNew && fk != "photo" && val != cur["current"].Txt(fk);

                        if (kind == "photo")
                        {
                            p.Row(
                                cur.IsOn("photo_draft")
                                    ? U.Photo($"{BasePath}/photo/{Uri.EscapeDataString(cu)}", 56, 56, true, true)
                                    : U.Face(cur.Txt("name"), cu, 56, cur["current"].Txt("photo")),
                                editable ? U.Small(cur.IsOn("photo_draft") ? "Change photo" : "Add photo", () => UploadPhoto(cu), "lucide:camera") : null);
                            continue;
                        }

                        if (!editable)
                        {
                            p.Kv((label, kind == "person" ? (people.FirstOrDefault(x => x.Txt("username") == val)?.Txt("name") ?? val) : val));
                            continue;
                        }

                        p.Add(U.T(label, 12.5f, 600));
                        if (kind.StartsWith("select:", StringComparison.Ordinal))
                        {
                            var opts = new List<(string id, string label)> { ("", "—") };
                            opts.AddRange(kind[7..].Split('|').Select(o => (o, o)));
                            var sel = U.Select(val, opts, nv => SetVal(cu, fk, nv), 240);
                            sel.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
                            p.Add(sel);
                        }
                        else if (kind == "person")
                        {
                            var opts = new List<(string id, string label)> { ("", "— nobody —") };
                            opts.AddRange(existingPeople.Where(ep => ep.Txt("username") != cu)
                                .Select(ep => (ep.Txt("username"), ep.Txt("name") + (ep["values"].Txt("ad:title") is { Length: > 0 } t ? $" — {t}" : ""))));
                            var psel = U.Select(val, opts, nv => SetVal(cu, fk, nv), 280);
                            psel.SizeFlagsHorizontal = Control.SizeFlags.ExpandFill;
                            p.Add(psel);
                        }
                        else if (kind == "date")
                        {
                            p.Add(Form.DateBox(val, nv => SetVal(cu, fk, nv)));
                        }
                        else
                        {
                            var fieldKey = fk;
                            var edit = Form.Box(new Field1("", 14, val));
                            edit.TextChanged += txt => SetVal(cu, fieldKey, txt, redraw: false);
                            edit.FocusExited += () => { _ = Flush(); };
                            p.Add(edit);
                            if (fk == "ad:company")
                            {
                                var sug = CompanySuggestions(people, cur, val);
                                if (sug.Count > 0)
                                    p.Add(U.Chips(val, nv => SetVal(cu, fk, nv), sug.Select(s => (s, s))));
                            }
                        }

                        if (changed)
                        {
                            var oldVal = cur["current"].Txt(fk);
                            var shownOld = kind == "person" ? (people.FirstOrDefault(x => x.Txt("username") == oldVal)?.Txt("name") ?? (oldVal != "" ? oldVal : "empty")) : (oldVal != "" ? oldVal : "empty");
                            p.Faint($"was: {shownOld}");
                        }
                    }
                }
            },
                U.Small("List", () => { _sel = ""; Redraw(); }, "lucide:arrow-left"),
                isNew && editable ? U.Small("Remove", () => RemoveNew(cu), "lucide:x", "danger") : null);
        });
    }
}

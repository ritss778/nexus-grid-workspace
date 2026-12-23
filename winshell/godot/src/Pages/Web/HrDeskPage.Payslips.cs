// HR desk — Payslips upload, dry-run matching and published list (web: pages/HrDesk.tsx).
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

public partial class HrDeskPage
{
    static readonly string[] SlipKinds = { "Payslip", "Bonus", "Final settlement", "Tax statement" };

    sealed class StagedSlip
    {
        public string Name = "", Data = "";
        public long Size;
        public string? Username;
    }

    string _slipMonth = CurrentYm(), _slipKind = "Payslip", _slipListMonth = "", _slipQ = "", _slipErr = "";
    bool _slipNotify = true, _slipBusy, _slipForbidden;
    readonly List<StagedSlip> _stagedFiles = new();
    JsonNode? _preview;
    List<string> _slipMonths = new();
    List<JsonNode> _slipItems = new();

    async Task LoadPayslips()
    {
        var qs = _slipListMonth != "" ? $"?month={Uri.EscapeDataString(_slipListMonth)}" : "";
        var (d, err, st) = await Api.Call("GET", $"/api/hr/payslips{qs}");
        if (err == "")
        {
            _slipMonths = d.List("months").Select(x => x?.ToString() ?? "").Where(x => x != "").ToList();
            _slipItems = d.Rows("items");
            _slipErr = "";
            _slipForbidden = false;
        }
        else if (st == 403) { _slipForbidden = true; _slipErr = ""; }
        else { _slipErr = err; }
    }

    List<JsonNode> FilteredSlips()
    {
        var q = _slipQ.Trim().ToLowerInvariant();
        if (q == "") return _slipItems;
        return _slipItems.Where(s =>
            $"{s.Txt("name")} {s.Txt("username")} {s.Txt("file")} {s.Txt("kind")} {s.Txt("month")}"
                .ToLowerInvariant().Contains(q)).ToList();
    }

    async Task RunSlipUpload(bool dryRun)
    {
        if (_stagedFiles.Count == 0) { _preview = null; Redraw(); return; }
        _slipBusy = true;
        Redraw();
        var filesArr = new JsonArray();
        foreach (var f in _stagedFiles)
        {
            var o = new JsonObject { ["name"] = f.Name, ["data"] = f.Data };
            if (!string.IsNullOrEmpty(f.Username)) o["username"] = f.Username;
            filesArr.Add(o);
        }
        var body = new JsonObject
        {
            ["month"] = _slipMonth,
            ["kind"] = _slipKind,
            ["notify"] = _slipNotify,
            ["dry_run"] = dryRun,
            ["files"] = filesArr,
        };
        var (res, err, st) = await Api.Call("POST", "/api/hr/payslips", body);
        _slipBusy = false;
        if (err != "")
        {
            if (st == 403) _slipForbidden = true;
            else Overlay.I.Toast(err, true);
            Redraw();
            return;
        }
        if (dryRun)
        {
            _preview = res;
        }
        else
        {
            int cnt = res.Rows("matched").Count;
            Overlay.I.Toast($"Published {cnt} payslip{(cnt == 1 ? "" : "s")}");
            _stagedFiles.Clear();
            _preview = null;
            _ = Reload();
            return;
        }
        Redraw();
    }

    void PickSlipPdf()
    {
        if (_slipBusy) return;
        FilePicker.Open("Select PDF file", new[] { ".pdf" }, "Documents", path =>
        {
            try
            {
                var info = new System.IO.FileInfo(path);
                if (info.Length > 8L * 1024 * 1024) { Overlay.I.Toast($"{info.Name} is too large (max 8 MB).", true); return; }
                var b64 = Convert.ToBase64String(System.IO.File.ReadAllBytes(path));
                _stagedFiles.RemoveAll(x => x.Name == info.Name);
                _stagedFiles.Add(new StagedSlip
                {
                    Name = info.Name,
                    Data = "data:application/pdf;base64," + b64,
                    Size = info.Length,
                });
                _ = RunSlipUpload(true);
            }
            catch (Exception e) { Overlay.I.Toast(e.Message, true); }
        });
    }

    void AssignSlipUser(string fileName)
    {
        if (_slipBusy) return;
        var staged = _stagedFiles.FirstOrDefault(f => f.Name == fileName);
        if (staged == null) return;
        Form.Open($"Assign employee · {fileName}", new[]
        {
            F.Person("username", "Employee", staged.Username ?? "", "Assign employee…").Req(),
        }, "Assign", v =>
        {
            staged.Username = v.Txt("username") is { Length: > 0 } u ? u : null;
            _ = RunSlipUpload(true);
            return Task.FromResult("");
        }, 440);
    }

    void ViewPayslips(U u)
    {
        if (_slipForbidden) { HrOnlyBox(u); return; }

        u.Panel("Upload payslips", "Name PDFs with username or employee number (e.g. krokaya_2026-11.pdf, 1043.pdf)", p =>
        {
            var monthBox = Form.Box(new Field1("YYYY-MM", 14, _slipMonth));
            monthBox.MaxLength = 7;
            monthBox.TextChanged += s =>
            {
                if (System.Text.RegularExpressions.Regex.IsMatch(s, @"^\d{4}-\d{2}$")) _slipMonth = s;
            };
            var kindSel = U.Select(_slipKind, SlipKinds.Select(k => (k, k)), k => { _slipKind = k; Redraw(); }, 200);
            p.Row(
                WrapField("Month (YYYY-MM)", monthBox, 180),
                WrapField("Document kind", kindSel, 220));

            var notifyRow = K.H(10);
            notifyRow.AddChild(U.Switch(_slipNotify, v => { _slipNotify = v; Redraw(); }));
            notifyRow.AddChild(U.T("Notify employees when published", 13.5f));
            p.Add(notifyRow);

            p.Row(
                U.Btn(_stagedFiles.Count > 0 ? $"Add PDF ({_stagedFiles.Count} selected)" : "Select PDF files", PickSlipPdf, "file-up", "", !_slipBusy),
                _stagedFiles.Count > 0 ? U.Small("Re-check matches", () => _ = RunSlipUpload(true), "refresh") : null,
                _stagedFiles.Count > 0 ? U.Small("Clear", () => { if (_slipBusy) return; _stagedFiles.Clear(); _preview = null; Redraw(); }) : null);

            if (_preview != null)
            {
                var unmatched = _preview.List("unmatched").Select(x => x?.ToString() ?? "").Where(x => x != "").ToList();
                var matched = _preview.Rows("matched");

                if (unmatched.Count > 0)
                {
                    p.Add(U.T($"Unmatched ({unmatched.Count}) — assign an employee manually", 13, 650, P.Warn));
                    foreach (var uname in unmatched)
                    {
                        var fileLabel = uname;
                        bool isInvalid = fileLabel.EndsWith(" (not a PDF)") || fileLabel.EndsWith(" (over 8 MB)");
                        var staged = _stagedFiles.FirstOrDefault(f => f.Name == fileLabel);
                        p.Item(fileLabel, isInvalid ? "Cannot upload this file" : "Could not match filename automatically", null, null,
                            !isInvalid && staged != null ? U.Small("Assign employee…", () => AssignSlipUser(staged.Name), "user") : null);
                    }
                }

                if (matched.Count > 0)
                {
                    p.Add(U.T($"Matched ({matched.Count})", 13, 650, P.Ok));
                    p.Items(matched, (i, m) => i.Item($"{m.Txt("name")} ({m.Txt("username")})", m.Txt("file"), null, null, U.Badge("Ready", "ok")));
                }

                p.Row(U.Primary(_slipBusy ? "Publishing…" : $"Publish {matched.Count} payslip{(matched.Count == 1 ? "" : "s")}",
                    () => _ = RunSlipUpload(false), "check", !_slipBusy && matched.Count > 0));
            }
        });

        var list = FilteredSlips();
        var monthOpts = new List<(string id, string label)> { ("", "All months") };
        monthOpts.AddRange(_slipMonths.Select(m => (m, m)));

        u.Panel("Published payslips", $"{list.Count} item{(list.Count == 1 ? "" : "s")}", p =>
        {
            p.Row(p.Search("hr-slip-q", "Filter by employee, username, file…", _slipQ, s => { _slipQ = s; Redraw(); }, 300));
            if (_slipErr != "")
            {
                p.Empty("Could not load payslips", _slipErr, "lucide:circle-alert", U.Small("Retry", () => _ = Reload(), "refresh"));
                return;
            }
            if (list.Count == 0) { p.Faint("No payslips found."); return; }
            p.Table("hr-payslips", list, new[]
            {
                new Col("Employee", r =>
                {
                    var v = K.V(0);
                    v.AddChild(K.Text(r.Txt("name"), 13, P.Text, 650).Ellipsis());
                    v.AddChild(K.Text(r.Txt("username"), 11.5f, P.Muted).Ellipsis());
                    return v;
                }, Flex: 1.5f, Sort: r => r.Txt("name")),
                new Col("Month", r => r.Txt("month"), W: 95),
                new Col("Kind", r => r.Txt("kind"), W: 130),
                new Col("File", r =>
                {
                    int id = r.Num("id");
                    var fn = r.Txt("file") is { Length: > 0 } f ? f : $"{r.Txt("kind")}_{r.Txt("month")}.pdf";
                    return U.Small(fn, () => _ = Download($"/api/hr/payslips/{id}/file", fn), "download");
                }, Flex: 1.8f, Sort: r => r.Txt("file")),
                new Col("Opened", r => U.Badge(r.IsOn("viewed") ? "✓ Opened" : "✗ Unopened", r.IsOn("viewed") ? "ok" : ""), W: 110, Sort: r => r.IsOn("viewed") ? 1 : 0),
                new Col("", r =>
                {
                    int id = r.Num("id");
                    var msg = $"Delete {r.Txt("kind")} ({r.Txt("month")}) for {r.Txt("name")}?";
                    return U.Icon("trash", "Delete payslip", () => Ask("Delete payslip", msg, "Delete", () => Do($"/api/hr/payslips/{id}", null, "Payslip deleted", "DELETE")), 30);
                }, W: 44, Right: true),
            });
        }, U.Select(_slipListMonth, monthOpts, m => { _slipListMonth = m; _ = Reload(); }, 150));
    }

    static Control WrapField(string label, Control field, float width)
    {
        var v = K.V(5);
        v.CustomMinimumSize = new Vector2(width, 0);
        v.AddChild(K.Text(label, 12.5f, P.Text2, 600));
        v.AddChild(field);
        return v;
    }
}

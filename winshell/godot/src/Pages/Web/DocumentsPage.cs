// Documents (web: pages/Documents.tsx + pages/docs-archive.tsx): searchable company archive and Word/Excel/PowerPoint launcher.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Pages;

[Route("/documents")]
public partial class DocumentsPage : Live
{
    protected override string Title => "Documents";
    protected override string HeadIcon => "lucide:file-text";
    protected override double Every => _tab == "archive" && _hasReading ? 5 : 0;

    static readonly (string id, string name, string sub, string color, string icon, string ext)[] Apps =
    {
        ("word", "Word", "Letters, reports and forms", "#2b7cd3", "lucide:file-text", "docx"),
        ("excel", "Excel", "Spreadsheets, budgets and lists", "#21a366", "lucide:layout-grid", "xlsx"),
        ("powerpoint", "PowerPoint", "Presentations and slides", "#d35230", "lucide:layers", "pptx"),
    };

    string _tab = "archive";
    bool _init, _newHandled;
    List<JsonNode> _recentOffice = new();

    static (string id, string name, string sub, string color, string icon, string ext) AppOf(string fileName)
    {
        var i = fileName.LastIndexOf('.');
        var ext = i >= 0 ? fileName[(i + 1)..].ToLowerInvariant() : "";
        if (ext is "xls" or "xlsx" or "xlsm" or "ods" or "csv") return Apps[1];
        if (ext is "ppt" or "pptx" or "ppsx" or "pptm" or "odp") return Apps[2];
        return Apps[0];
    }

    protected override async Task Load()
    {
        if (!_init)
        {
            _init = true;
            var newParam = Q("new");
            var docParam = Q("doc");
            var tabParam = Q("tab");
            _tab = newParam != "" ? "office" : docParam != "" ? "archive" : tabParam == "office" ? "office" : "archive";
            if (int.TryParse(docParam, out var did) && did > 0) _pendingDocId = did;
            try
            {
                if (JsonNode.Parse(Local.Get("ga-office-recent", "[]")) is JsonArray arr)
                    _recentOffice = arr.Where(x => x != null).Select(x => x!).ToList();
            }
            catch { _recentOffice = new(); }
        }

        if (_tab == "office")
        {
            await Get("places", "/files/api/places", true);
            if (!_newHandled)
            {
                _newHandled = true;
                var n = Q("new");
                var found = Apps.FirstOrDefault(a => a.id == n);
                if (!string.IsNullOrEmpty(found.id))
                    Callable.From(() => OpenNewDoc(found)).CallDeferred();
            }
        }
        else
        {
            await LoadArchive();
        }
    }

    protected override void View(U u)
    {
        var sub = _tab == "archive"
            ? "Search, read and upload company documents."
            : "Word, Excel and PowerPoint files — made and opened right here, saved in your folders.";
        u.Header("Documents", sub, "lucide:file-text",
            U.Btn("Open My files", () => Go?.Invoke("/explorer"), "lucide:folder"));

        u.Tabs(_tab, t =>
        {
            if (t == _tab) return;
            _tab = t;
            _ = Reload();
        }, ("archive", "Archive", "lucide:archive"), ("office", "Word, Excel & PowerPoint", "lucide:file-text"));

        if (_tab == "archive") DrawArchive(u);
        else DrawOffice(u);
    }

    void DrawOffice(U u)
    {
        u.Grid(220, Apps.Select(a =>
        {
            var app = a;
            return u.Card(c =>
            {
                c.Add(AppTile.Make(app.icon, Tokens.Hex(app.color), 48));
                c.Gap(4);
                c.Text($"New {app.name} file", 15, 650);
                c.Faint(app.sub);
            }, () => OpenNewDoc(app));
        }));

        u.Panel("Recent", "opened on this device", p =>
        {
            if (_recentOffice.Count == 0)
            {
                p.Faint("Nothing yet. Open a Word, Excel or PowerPoint file from My files — or start a new one above.");
                return;
            }
            p.Items(_recentOffice, (i, r) =>
            {
                var name = r.Txt("name");
                var place = r.Txt("place");
                var path = r.Txt("path");
                var app = AppOf(name);
                var folder = path.Contains('/') ? path[..path.LastIndexOf('/')] : "top folder";
                i.Item(name, folder, AppTile.Make(app.icon, Tokens.Hex(app.color), 32),
                    // Office editor runs on the document server in the browser.
                    () => OpenWeb($"/doc?place={Uri.EscapeDataString(place)}&path={Uri.EscapeDataString(path)}&mode=view"),
                    U.Badge(app.name));
            });
        });
    }

    void OpenNewDoc((string id, string name, string sub, string color, string icon, string ext) app)
    {
        var writable = D["places"].Rows("places").Where(p => p.IsOn("writable")).ToList();
        var placeOpts = writable.Select(p => (p.Txt("key"), p.Txt("label"))).ToList();
        if (placeOpts.Count == 0)
        {
            Form.Open($"New {app.name} file", new[]
            {
                F.Info("You have no folder you can save to."),
            }, "Close", _ => Task.FromResult(""), 460);
            return;
        }

        Form.Open($"New {app.name} file", new[]
        {
            F.Text("name", "Name", "", $"e.g. Monthly report.{app.ext}"),
            F.Select("place", "Where", placeOpts, placeOpts[0].Item1),
            F.Text("folder", "Folder (optional, e.g. Reports/2026)", "", "Reports/2026"),
        }, "Create and open", async v =>
        {
            var body = new JsonObject
            {
                ["place"] = v.Txt("place"),
                ["path"] = v.Txt("folder"),
                ["name"] = string.IsNullOrWhiteSpace(v.Txt("name")) ? "Untitled" : v.Txt("name").Trim(),
                ["kind"] = app.id,
            };
            var (res, err, _) = await Api.Call("POST", "/api/office/new", body);
            if (err != "") return err;
            // Office editor runs on the document server in the browser.
            OpenWeb($"/doc?place={Uri.EscapeDataString(res.Txt("place"))}&path={Uri.EscapeDataString(res.Txt("path"))}&mode=edit");
            return "";
        }, 480, app.icon);
    }
}

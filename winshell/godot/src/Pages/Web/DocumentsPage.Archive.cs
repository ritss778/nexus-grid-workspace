// Documents Archive tab (web: pages/docs-archive.tsx): full-text search, filters, upload queue, preview/OCR/edit drawer.
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Shell;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Pages;

public partial class DocumentsPage
{
    string _q = "", _typeFilter = "", _divFilter = "", _listErr = "";
    bool _mineOnly, _unfiledOnly, _hasReading, _loadingMore, _metaLoaded;
    int _page = 1, _total, _pendingDocId;
    List<JsonNode> _items = new();
    List<JsonNode> _uploads = new();
    JsonNode? _meta;

    string DivName(string key) => key == "" ? "Without a label" : _meta.Rows("divisions").FirstOrDefault(d => d.Txt("key") == key)?.Txt("name", key) ?? key;
    string AudName(string key) => key == "" ? "—" : key == "managers" ? "Managers only" : _meta.Rows("audiences").FirstOrDefault(a => a.Txt("key") == key)?.Txt("name", key) ?? key;

    static string[] AcceptedExts(string accept) =>
        (accept ?? "").Split(',').Select(s => s.Trim().TrimStart('.').ToLowerInvariant()).Where(s => s != "").ToArray();

    static string BaseTitle(string fileName)
    {
        var i = fileName.LastIndexOf('.');
        var stem = (i > 0 ? fileName[..i] : fileName).Replace('_', ' ').Replace('-', ' ').Trim();
        return stem == "" ? fileName : stem;
    }

    static string PreviewKind(JsonNode doc)
    {
        var m = doc.Txt("mime").ToLowerInvariant();
        var file = doc.Txt("file");
        var i = file.LastIndexOf('.');
        var ext = i >= 0 ? file[i..].ToLowerInvariant() : "";
        if (m.Contains("pdf") || ext == ".pdf") return "pdf";
        if (m.StartsWith("image/") || ext is ".png" or ".jpg" or ".jpeg" or ".gif" or ".webp" or ".bmp" or ".tif" or ".tiff") return "image";
        if (m.StartsWith("text/") || ext is ".txt" or ".csv" or ".md" or ".log") return "text";
        return "other";
    }

    async Task LoadArchive()
    {
        if (!_metaLoaded)
        {
            var m = await Get("meta", "/api/documents/meta");
            if (m != null) { _meta = m; _metaLoaded = true; }
        }
        await Task.WhenAll(FetchDocs(1, false), FetchUploads());
        if (_pendingDocId > 0)
        {
            var id = _pendingDocId;
            _pendingDocId = 0;
            Callable.From(() => _ = OpenDocDrawer(id)).CallDeferred();
        }
    }

    async Task FetchDocs(int targetPage, bool append)
    {
        if (append) _loadingMore = true;
        _listErr = "";
        var qs = new List<string> { $"page={targetPage}" };
        if (_q.Trim() != "") qs.Add("q=" + Uri.EscapeDataString(_q.Trim()));
        if (_typeFilter != "") qs.Add("type=" + Uri.EscapeDataString(_typeFilter));
        if (_divFilter != "") qs.Add("division=" + Uri.EscapeDataString(_divFilter));
        if (_mineOnly) qs.Add("mine=1");
        if (_unfiledOnly) qs.Add("unfiled=1");
        var (res, err, _) = await Api.Call("GET", "/api/documents?" + string.Join("&", qs));
        _loadingMore = false;
        if (err != "")
        {
            _listErr = err;
            if (!append) { _items = new(); _total = 0; }
            return;
        }
        var rows = res.Rows("items");
        if (append) _items.AddRange(rows);
        else _items = rows;
        _total = res.Num("total");
        _page = res.Num("page") > 0 ? res.Num("page") : targetPage;
    }

    async Task FetchUploads()
    {
        var (res, err, _) = await Api.Call("GET", "/api/documents/uploads");
        if (err != "") return;
        bool wasReading = _hasReading;
        _uploads = res.Rows("items");
        _hasReading = _uploads.Any(x => x.Txt("status") == "reading");
        if (wasReading && !_hasReading) await FetchDocs(1, false);
    }

    void DrawArchive(U u)
    {
        bool canUpload = _meta != null && _meta.Rows("upload_to").Count > 0;
        bool hasFilters = _q.Trim() != "" || _typeFilter != "" || _divFilter != "" || _mineOnly || _unfiledOnly;

        // Toolbar top
        var daSearch = u.Search("da-q", "Search the words inside documents", _q, s =>
        {
            _q = s;
            _ = Reload();
        }, 240, 0.3);
        daSearch.SizeFlagsHorizontal = SizeFlags.ExpandFill;
        var daView = Parts.Seg(new (string, string, string?)[]
        {
            ("cards", "Cards", "lucide:layout-grid"),
            ("list", "List", "lucide:list"),
        }, U.Mode("docs-archive", "cards"), m => { Local.Set("view-docs-archive", m); Redraw(); });
        u.Bar(daSearch, daView, canUpload ? U.Primary("Upload", StartPickUpload, "lucide:upload") : null);

        // Filters row
        var typeOpts = new List<(string id, string label)> { ("", "All types") };
        foreach (var t in _meta.Rows("types"))
            typeOpts.Add((t.Txt("id"), t.Txt("name")));

        var filters = new List<Control>
        {
            U.Select(_typeFilter, typeOpts, id => { _typeFilter = id; _ = Reload(); }, 180),
        };
        var divs = _meta.Rows("divisions");
        if (divs.Count > 1)
        {
            var divOpts = new List<(string id, string label)> { ("", "All divisions") };
            foreach (var d in divs) divOpts.Add((d.Txt("key"), d.Txt("name")));
            filters.Add(U.Select(_divFilter, divOpts, id => { _divFilter = id; _ = Reload(); }, 190));
        }
        filters.Add(U.Btn("My uploads", () => { _mineOnly = !_mineOnly; _ = Reload(); }, _mineOnly ? "lucide:check" : "", _mineOnly ? "sm primary" : "sm"));
        if (_meta.IsOn("admin"))
            filters.Add(U.Btn("Without a label", () => { _unfiledOnly = !_unfiledOnly; _ = Reload(); }, _unfiledOnly ? "lucide:check" : "", _unfiledOnly ? "sm primary" : "sm"));
        if (hasFilters)
            filters.Add(U.Small("Clear filters", () =>
            {
                _q = ""; _typeFilter = ""; _divFilter = ""; _mineOnly = false; _unfiledOnly = false;
                _ = Reload();
            }, "lucide:x"));
        u.Row(filters.ToArray());

        // Recent uploads (reading / failed)
        var visibleUploads = _uploads.Where(x => x.Txt("status") is "reading" or "failed").ToList();
        if (visibleUploads.Count > 0)
        {
            u.Panel("Recent uploads", _hasReading ? "Reading…" : "", p =>
            {
                p.Items(visibleUploads, (i, r) =>
                {
                    var st = r.Txt("status");
                    var err = r.Txt("error");
                    i.Item(
                        r.Txt("title", "—"),
                        st == "failed" ? err : "",
                        null,
                        null,
                        U.Badge(st == "reading" ? "Reading" : st == "ready" ? "Ready" : "Failed", st == "failed" ? "crit" : st == "reading" ? "info" : "ok"));
                });
            });
        }

        if (_listErr != "")
            u.Note(_listErr, "crit", U.Small("Retry", () => _ = Reload()));

        if (_items.Count == 0)
        {
            var ev = K.V(0);
            var eu = new U(ev, this);
            if (hasFilters)
                eu.Empty("Nothing found", "Try different words or clear your filters.", "lucide:search");
            else
                eu.Empty("Nothing here yet. Upload the first document.", "", "lucide:file-text",
                    canUpload ? U.Primary("Upload", StartPickUpload, "lucide:upload") : null);
            u.Add(K.Panel(Parts.GlassBox(12), ev));
            return;
        }

        string DocDate(string? s) => Fmt.D(s) is DateTime dt
            ? dt.ToString(dt.Year == DateTime.Now.Year ? "MMM d" : "MMM d, yyyy", System.Globalization.CultureInfo.InvariantCulture)
            : "—";

        var vm = U.Mode("docs-archive", "cards");
        if (vm == "cards")
        {
            u.Grid(250, _items.Select(doc =>
            {
                int id = doc.Num("id");
                var div = doc.Txt("division");
                var aud = doc.Txt("audience");
                var pages = doc["pages"] != null ? $"{doc.Num("pages")} p." : "—";
                return u.Card(c =>
                {
                    c.Add(U.Photo($"/api/documents/{id}/thumb", 220, 120, true, false));
                    c.Text(doc.Txt("title", "—"), 14, 650);
                    c.Faint(Fmt.Join(doc.Txt("type", "—"), DocDate(doc.Txt("created")), pages));
                    c.Row(
                        U.Badge(DivName(div), div == "" ? "warn" : ""),
                        aud == "managers" ? U.Badge("Managers only", "info") : null);
                    if (_q.Trim() != "" && doc.Txt("snippet") is { Length: > 0 } sn)
                        c.Text(sn, 12);
                }, () => _ = OpenDocDrawer(id));
            }));
        }
        else
        {
            u.Items(_items, (i, doc) =>
            {
                int id = doc.Num("id");
                var div = doc.Txt("division");
                var aud = doc.Txt("audience");
                var pages = doc["pages"] != null ? $"{doc.Num("pages")} p." : "—";
                var sub = Fmt.Join(doc.Txt("type", "—"), DocDate(doc.Txt("created")), pages);
                if (_q.Trim() != "" && doc.Txt("snippet") is { Length: > 0 } sn) sub += "\n" + sn;
                i.Item(
                    doc.Txt("title", "—"),
                    sub,
                    U.Photo($"/api/documents/{id}/thumb", 44, 44, true, false),
                    () => _ = OpenDocDrawer(id),
                    U.Badge(DivName(div), div == "" ? "warn" : ""),
                    aud == "managers" ? U.Badge("Managers only", "info") : null);
            });
        }

        // Pager
        bool canMore = _items.Count < _total;
        u.Bar(
            U.M($"Showing {_items.Count} of {_total}"),
            canMore ? U.Btn(_loadingMore ? "Loading…" : "Load more", () => _ = LoadMore(), "", "sm", !_loadingMore) : null);
    }

    async Task LoadMore()
    {
        if (_loadingMore) return;
        await FetchDocs(_page + 1, true);
        Redraw();
    }

    void StartPickUpload()
    {
        if (_meta == null) return;
        var exts = AcceptedExts(_meta.Txt("accept"));
        if (exts.Length == 0) exts = new[] { "pdf", "png", "jpg", "jpeg", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "txt" };
        FilePicker.Open("Upload document", exts, "Documents", localPath => OpenUploadForm(localPath));
    }

    void OpenUploadForm(string localPath)
    {
        if (_meta == null) return;
        var fileName = System.IO.Path.GetFileName(localPath);
        int maxMb = _meta.Num("max_mb") > 0 ? _meta.Num("max_mb") : 50;
        var fi = new FileInfo(localPath);
        if (fi.Length > maxMb * 1024L * 1024L)
        {
            Overlay.I.Toast($"File is larger than {maxMb} MB.", true);
            return;
        }

        var uploadTo = _meta.Rows("upload_to").Select(d => (d.Txt("key"), d.Txt("name"))).ToList();
        var defaultDiv = uploadTo.Count == 1 ? uploadTo[0].Item1 : "";
        var typeOpts = new List<(string id, string label)> { ("", "Choose later") };
        foreach (var t in _meta.Rows("types")) typeOpts.Add((t.Txt("id"), t.Txt("name")));
        var manages = _meta.List("manages").Select(x => x?.ToString() ?? "").ToHashSet();
        bool isAdmin = _meta.IsOn("admin");
        var allAud = _meta.Rows("audiences").Select(a => (a.Txt("key"), a.Txt("name"))).ToList();
        if (allAud.Count == 0) allAud.Add(("managers", "Managers only"));

        var note = manages.Count == 0
            ? "Ordinary staff can only send uploads to managers."
            : "Choose who can see each document. Default is always Managers only.";

        Form.Open("Upload document", new[]
        {
            F.Info(note),
            F.Info($"File: {fileName} ({Fmt.Bytes(fi.Length)})"),
            F.Text("title", "Title", BaseTitle(fileName)).Req(),
            F.Row(
                F.Select("type", "Type", typeOpts, ""),
                F.Select("division", "Where does it belong?", new[] { ("", "Select division…") }.Concat(uploadTo), defaultDiv)),
            F.Depends("audience", "Who can see it?", v =>
            {
                var div = v.Txt("division");
                bool canAll = isAdmin || (div != "" && manages.Contains(div));
                return allAud.Where(a => a.Item1 == "managers" || canAll).ToList();
            }, "managers"),
        }, "Upload", async v =>
        {
            var div = v.Txt("division");
            if (uploadTo.Count > 0 && div == "") return "Choose where it belongs.";
            var qs = new List<string>
            {
                "name=" + Uri.EscapeDataString(fileName),
                "division=" + Uri.EscapeDataString(div),
                "audience=" + Uri.EscapeDataString(v.Txt("audience", "managers")),
                "title=" + Uri.EscapeDataString(v.Txt("title").Trim() is { Length: > 0 } tt ? tt : BaseTitle(fileName)),
            };
            if (v.Txt("type") != "") qs.Add("type=" + Uri.EscapeDataString(v.Txt("type")));
            try
            {
                var bytes = await File.ReadAllBytesAsync(localPath);
                using var content = new ByteArrayContent(bytes);
                content.Headers.ContentType = new MediaTypeHeaderValue(Mime(fi.Extension));
                var (_, err, _) = await Api.Call("POST", "/api/documents/upload?" + string.Join("&", qs), null, content);
                if (err != "") return err;
                Overlay.I.Toast("Uploaded. Reading the document now…");
                _ = Reload();
                return "";
            }
            catch (Exception e) { return e.Message; }
        }, 560, "lucide:upload");
    }

    async Task OpenDocDrawer(int docId)
    {
        JsonNode? doc = null;
        string err = "";
        bool showText = false;
        Action redraw = () => { };

        redraw = Drawer("Document", "", u =>
        {
            if (err != "") { u.Note(err, "crit"); return; }
            if (doc == null) { u.Faint("Loading…"); return; }

            var kind = PreviewKind(doc);
            if (kind == "image")
                u.Add(U.Photo($"/api/documents/{docId}/preview", 520, 320, false, true));
            else
                u.Note(
                    kind == "pdf" || kind == "text"
                        ? "PDF and text previews open in your browser."
                        : "No inline preview available for this file type.",
                    "info",
                    U.Small("Open in browser", () => OpenWeb($"/documents?doc={docId}"), "lucide:external-link"));

            Hit toolsBtn = null!;
            toolsBtn = U.Small("Tools", () =>
            {
                Overlay.I.Menu("da-tools", toolsBtn, new (string, string, Action?, bool)[]
                {
                    ("lucide:external-link", "Edit PDF", () => Native.Launch.External(Env.App("pdf") + "/"), false),
                    ("lucide:external-link", "Convert", () => OpenWeb("/convert/"), false),
                    ("lucide:external-link", "Send to a device", () => Native.Launch.External(Env.App("pair") + "/"), false),
                }, 220, false, "Download the file first, then add it there.");
            }, "lucide:wrench");

            u.Row(
                U.Primary("Download", () => _ = Download($"/api/documents/{docId}/download", doc.Txt("file", $"document-{docId}")), "lucide:download"),
                U.Small("Copy link", () => Copy($"{Api.Base}/documents?doc={docId}", "Link copied"), "lucide:copy"),
                U.Small(showText ? "Hide text" : "Read text", () => { showText = !showText; redraw(); }, "lucide:file-text"),
                doc.IsOn("can_edit") ? U.Small("Edit", () => OpenEditDoc(doc, d => { doc = d; redraw(); }), "lucide:pencil") : null,
                toolsBtn);

            if (showText)
            {
                u.Panel("Recognised text", "", p =>
                {
                    var txt = doc.Txt("text");
                    p.Output(txt != "" ? txt : "—", 220);
                    if (txt != "") p.Translate(txt);
                });
            }

            u.Kv(
                ("Type", doc.Txt("type", "—")),
                ("Date", Fmt.Full(doc.Txt("created")) is { Length: > 0 } dt ? dt : "—"),
                ("Added", Fmt.Full(doc.Txt("added")) is { Length: > 0 } ad ? ad : "—"),
                ("Pages", doc["pages"] != null ? $"{doc.Num("pages")}" : "—"),
                ("File", doc.Txt("file", "—")),
                ("Division", DivName(doc.Txt("division"))),
                ("Audience", AudName(doc.Txt("audience"))),
                ("Format", doc.Txt("mime", "—")));
        }, 620);

        var (res, e, _) = await Api.Call("GET", $"/api/documents/{docId}");
        if (e != "") err = e;
        else doc = res;
        redraw();
    }

    void OpenEditDoc(JsonNode doc, Action<JsonNode> updated)
    {
        bool isAdmin = _meta.IsOn("admin");
        var typeOpts = new List<(string id, string label)> { ("", "—") };
        foreach (var t in _meta.Rows("types")) typeOpts.Add((t.Txt("id"), t.Txt("name")));
        var typeNow = _meta.Rows("types").FirstOrDefault(t => t.Txt("name") == doc.Txt("type")).Txt("id");
        var divOpts = new List<(string id, string label)> { ("", "Without a label") };
        foreach (var d in _meta.Rows("divisions")) divOpts.Add((d.Txt("key"), d.Txt("name")));
        var audOpts = _meta.Rows("audiences").Select(a => (a.Txt("key"), a.Txt("name"))).ToList();
        if (audOpts.Count == 0) audOpts.Add(("managers", "Managers only"));

        var fields = new List<FormField>
        {
            F.Text("title", "Title", doc.Txt("title")).Req(),
            F.Row(
                F.Select("type", "Type", typeOpts, typeNow),
                F.Date("created", "Date", doc.Txt("created").Length >= 10 ? doc.Txt("created")[..10] : doc.Txt("created"))),
        };
        if (isAdmin) fields.Add(F.Select("division", "Division", divOpts, doc.Txt("division")));
        fields.Add(F.Select("audience", "Who can see it?", audOpts, doc.Txt("audience", "managers")));

        Form.Open("Edit document", fields.ToArray(), "Save changes", async v =>
        {
            var nextDiv = isAdmin ? v.Txt("division") : doc.Txt("division");
            var nextAud = v.Txt("audience", "managers");
            bool divChanged = isAdmin && nextDiv != doc.Txt("division");
            bool audChangedToAll = nextAud != doc.Txt("audience") && nextAud != "managers" && doc.Txt("audience") == "managers";

            async Task<string> DoSave()
            {
                var payload = new JsonObject
                {
                    ["title"] = v.Txt("title").Trim() is { Length: > 0 } tt ? tt : doc.Txt("title"),
                    ["type"] = int.TryParse(v.Txt("type"), out var ty) ? ty : 0,
                    ["created"] = v.Txt("created") is { Length: > 0 } cd ? cd : null,
                    ["audience"] = nextAud,
                };
                if (isAdmin && (divChanged || nextDiv != "")) payload["division"] = nextDiv;
                var (_, err, _) = await Api.Call("PUT", $"/api/documents/{doc.Num("id")}", payload);
                if (err != "") return err;
                var merged = doc.DeepClone() as JsonObject ?? new JsonObject();
                merged["title"] = v.Txt("title").Trim() is { Length: > 0 } nt ? nt : doc.Txt("title"); merged["type"] = v.Txt("type") == "" ? "" : typeOpts.FirstOrDefault(o => o.id == v.Txt("type")).label;
                if (v.Txt("created") != "") merged["created"] = v.Txt("created");
                merged["division"] = nextDiv; merged["audience"] = nextDiv == "" ? "" : nextAud;
                updated(merged);
                Overlay.I.Toast("Saved");
                _ = Reload();
                return "";
            }

            if (divChanged || audChangedToAll)
            {
                var place = DivName(nextDiv);
                var title = divChanged
                    ? (nextDiv != "" ? $"Move to {place}?" : "Remove the division label?")
                    : "Show it to everyone?";
                var msg = divChanged
                    ? (nextDiv != ""
                        ? $"{(nextAud == "managers" ? "Managers" : "Everyone")} in {place} will be able to see this.{(doc.Txt("division") != "" ? $" People in {DivName(doc.Txt("division"))} will not see it any more." : "")}"
                        : $"Only administrators will see it. People in {DivName(doc.Txt("division"))} will not see it any more.")
                    : $"Everyone in {place} will be able to see this, not only managers.";
                var yes = divChanged ? (nextDiv != "" ? "Move" : "Remove label") : "Show to everyone";
                Ask(title, msg, yes, async () =>
                {
                    var e = await DoSave();
                    if (e != "") Overlay.I.Toast(e, true);
                }, false);
                return "";
            }

            return await DoSave();
        }, 520);
    }
}

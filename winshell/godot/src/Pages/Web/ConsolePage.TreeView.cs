// Active Directory OU tree (web: consoles/TreeView.tsx): hierarchy on the left with breadcrumbs, objects on the right, multi-select and MovePicker.
using System;
using System.Collections.Generic;
using System.Linq;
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
    bool _treeLoaded;
    string _treeErr = "", _treeRoot = "", _treeDomain = "", _treeSel = "", _treeQ = "";
    List<JsonNode> _treeNodes = new();
    List<JsonNode>? _treeItems;
    readonly HashSet<string> _treeOpen = new(StringComparer.OrdinalIgnoreCase);
    readonly HashSet<string> _treePick = new(StringComparer.OrdinalIgnoreCase);

    static bool IsOuKind(string k) => k is "ou" or "container";
    static string KindIcon(string k) => k switch { "user" or "group" => "users", "computer" => "laptop", "ou" or "container" => "folder", "contact" => "message-circle", _ => "folder" };
    static string NameOfDn(string dn)
    {
        var m = Regex.Match(dn ?? "", @"^[A-Za-z]+=((?:\\.|[^,])*)");
        var s = m.Success ? m.Groups[1].Value : (dn ?? "");
        return Regex.Replace(s, @"\\(.)", "$1");
    }
    static string ParentOfDn(string dn) => Regex.Replace(dn ?? "", @"^(?:\\.|[^,])*,", "");

    async Task LoadTree()
    {
        _treeErr = "";
        var (d, err) = await ConsoleCall("GET", "tree");
        if (err != "") { _treeErr = err; _treeLoaded = true; Redraw(); return; }
        _treeRoot = d.Txt("root");
        _treeDomain = d.Txt("domain");
        _treeNodes = d.Rows("nodes");
        if (_treeSel == "" || (_treeSel.ToLowerInvariant() != _treeRoot.ToLowerInvariant() && !_treeNodes.Any(x => x.Txt("dn").Equals(_treeSel, StringComparison.OrdinalIgnoreCase))))
            _treeSel = _treeRoot;
        if (_treeOpen.Count == 0 && _treeRoot != "") _treeOpen.Add(_treeRoot);
        _treeLoaded = true;
        await LoadTreeItems();
    }

    async Task LoadTreeItems()
    {
        if (_treeSel == "") return;
        _treeItems = null;
        Redraw();
        var (r, err) = await ConsoleCall("GET", $"list?base={Uri.EscapeDataString(_treeSel)}");
        if (err != "") { _treeErr = err; Redraw(); return; }
        _treeItems = r.Rows("items");
        _treePick.Clear();
        Redraw();
    }

    void DrawTree(U u, CView view)
    {
        if (!_treeLoaded) { _treeLoaded = true; _ = LoadTree(); u.Faint("Loading directory tree…"); return; }
        if (_treeErr != "") { u.Empty("Could not load tree", _treeErr, "lucide:triangle-alert", U.Small("Retry", () => { _treeLoaded = false; Redraw(); }, "lucide:refresh-cw")); return; }

        var byDn = new Dictionary<string, JsonNode>(StringComparer.OrdinalIgnoreCase);
        var kids = new Dictionary<string, List<JsonNode>>(StringComparer.OrdinalIgnoreCase);
        foreach (var nd in _treeNodes)
        {
            var dn = nd.Txt("dn");
            var par = nd.Txt("parent");
            byDn[dn] = nd;
            if (!kids.TryGetValue(par, out var list)) kids[par] = list = new();
            list.Add(nd);
        }
        foreach (var list in kids.Values) list.Sort((a, b) => string.Compare(a.Txt("name"), b.Txt("name"), StringComparison.CurrentCultureIgnoreCase));

        void SelectDn(string dn, bool toggle = false)
        {
            _treeSel = dn;
            _treeQ = "";
            if (toggle && _treeOpen.Contains(dn)) _treeOpen.Remove(dn);
            else _treeOpen.Add(dn);
            var cur = byDn.GetValueOrDefault(dn);
            int guard = 0;
            while (cur != null && cur.Txt("parent") != "" && guard++ < 20)
            {
                if (byDn.TryGetValue(cur.Txt("parent"), out var par)) { _treeOpen.Add(par.Txt("dn")); cur = par; }
                else break;
            }
            _ = LoadTreeItems();
        }

        // Breadcrumbs
        var crumbs = new List<(string label, string dn)> { (_treeDomain, _treeRoot) };
        if (!_treeSel.Equals(_treeRoot, StringComparison.OrdinalIgnoreCase))
        {
            var chain = new List<JsonNode>();
            var cur = byDn.GetValueOrDefault(_treeSel);
            int guard = 0;
            while (cur != null && guard++ < 20)
            {
                chain.Insert(0, cur);
                cur = byDn.GetValueOrDefault(cur.Txt("parent"));
            }
            foreach (var c in chain) crumbs.Add((c.Txt("name"), c.Txt("dn")));
        }
        var parentDn = crumbs.Count > 1 ? crumbs[^2].dn : null;

        var ql = _treeQ.Trim().ToLowerInvariant();
        var shown = (_treeItems ?? new()).Where(it => ql == "" || it.ToJsonString().ToLowerInvariant().Contains(ql)).ToList();

        u.Cols(new[] { 1f, 2.6f }, left =>
        {
            left.Panel($"{_treeNodes.Count} folders", "", p =>
            {
                p.Row(
                    U.Small("Expand", () => { _treeOpen.Add(_treeRoot); foreach (var nd in _treeNodes) _treeOpen.Add(nd.Txt("dn")); Redraw(); }),
                    U.Small("Collapse", () => { _treeOpen.Clear(); _treeOpen.Add(_treeRoot); Redraw(); }),
                    U.Small("New OU", () => TreeNewOu(_treeSel), "lucide:plus"));
                p.Scroller(480, s =>
                {
                    bool rootOn = _treeSel.Equals(_treeRoot, StringComparison.OrdinalIgnoreCase);
                    s.Item(_treeDomain != "" ? _treeDomain : "Domain root", "", Icons.Rect("lucide:network", 14, rootOn ? P.Accent : P.Muted), () => SelectDn(_treeRoot),
                        U.Icon("lucide:ellipsis", "Folder actions", () => TreeFolderMenu(_treeRoot, true, kids, s.Box), 26));
                    void Branch(string dn, int depth)
                    {
                        if (!kids.TryGetValue(dn, out var ch)) return;
                        foreach (var nd in ch)
                        {
                            var ndn = nd.Txt("dn");
                            var nname = nd.Txt("name");
                            var hasKids = kids.TryGetValue(ndn, out var sub) && sub.Count > 0;
                            bool isOpen = _treeOpen.Contains(ndn);
                            bool isOn = _treeSel.Equals(ndn, StringComparison.OrdinalIgnoreCase);
                            var indent = new string(' ', Math.Min(depth, 6) * 2);
                            var caret = hasKids ? (isOpen ? "▾ " : "▸ ") : "  ";
                            s.Item($"{indent}{caret}{nname}", hasKids ? $"{sub!.Count}" : "", Icons.Rect("lucide:folder", 14, isOn ? P.Accent : P.Muted),
                                () => SelectDn(ndn, hasKids && isOn),
                                U.Icon("lucide:ellipsis", "Actions", () => TreeItemMenu(new JsonObject { ["dn"] = ndn, ["kind"] = "ou", ["name"] = nname, ["description"] = nd.Txt("description") }, s.Box, () => SelectDn(ndn)), 26));
                            if (hasKids && isOpen) Branch(ndn, depth + 1);
                        }
                    }
                    Branch(_treeRoot, 1);
                });
            });
        }, right =>
        {
            var crumbBtns = new List<Control?>();
            if (parentDn != null) crumbBtns.Add(U.Small("Up", () => SelectDn(parentDn), "lucide:arrow-left"));
            for (int i = 0; i < crumbs.Count; i++)
            {
                var c = crumbs[i];
                bool curC = i == crumbs.Count - 1;
                crumbBtns.Add(U.Small(c.label, () => SelectDn(c.dn), "", curC ? "primary" : ""));
            }
            right.Row(crumbBtns.ToArray());

            var bar = new List<Control?>
            {
                right.Search("tq", "Filter this OU…", _treeQ, s => { _treeQ = s; Redraw(); }, 220),
                U.M(_treeItems != null ? $"{shown.Count} objects" : "Loading…"),
                U.Small("Select all", () => { foreach (var x in shown) _treePick.Add(x.Txt("dn")); Redraw(); }),
                U.Small("New OU here", () => TreeNewOu(_treeSel), "lucide:plus"),
                U.Icon("lucide:refresh-cw", "Refresh", () => _ = LoadTree(), 30),
            };
            if (_treePick.Count > 0)
            {
                bar.Add(U.Primary($"Move {_treePick.Count} to…", () => OpenMovePicker(_treePick.ToList(), kids), "lucide:folder"));
                bar.Add(U.Small("Clear", () => { _treePick.Clear(); Redraw(); }));
            }
            right.Row(bar.ToArray());

            if (_treeItems == null) { right.Faint("Loading…"); return; }
            if (shown.Count == 0) { right.Empty("This folder has no matching objects."); return; }

            right.Grid(260, shown.Select(it =>
            {
                var dn = it.Txt("dn");
                var kind = it.Txt("kind");
                var picked = _treePick.Contains(dn);
                var title = it.Txt("display") != "" ? it.Txt("display") : it.Txt("name");
                var sub = Fmt.Join(kind, it.Txt("sam"), it.Txt("title"), it.Txt("description"));
                return right.Card(c =>
                {
                    var top = K.H(8);
                    top.AddChild(U.Small(picked ? "✓" : "○", () => { if (!picked) _treePick.Add(dn); else _treePick.Remove(dn); Redraw(); }));
                    top.AddChild(Icons.Rect($"lucide:{KindIcon(kind)}", 16, P.Accent));
                    var tb = K.V(1); tb.SizeFlagsHorizontal = SizeFlags.ExpandFill;
                    tb.AddChild(K.Text(title, 13.5f, P.Text, 650).Ellipsis());
                    if (sub != "") tb.AddChild(K.Text(sub, 11.5f, P.Muted).Ellipsis());
                    top.AddChild(tb);
                    if (kind == "user") top.AddChild(U.Badge(it.IsOn("locked") ? "Locked" : it.IsOn("disabled") ? "Disabled" : "Active", it.IsOn("locked") ? "crit" : it.IsOn("disabled") ? "warn" : "ok"));
                    Control menuBtn = null!;
                    menuBtn = U.Icon("lucide:ellipsis-vertical", "Actions", () => TreeItemMenu(it, menuBtn, () => { if (IsOuKind(kind)) SelectDn(dn); else OpenTreeObject(it); }), 28);
                    top.AddChild(menuBtn);
                    c.Add(top);
                }, () =>
                {
                    if (_treePick.Count > 0) { if (!picked) _treePick.Add(dn); else _treePick.Remove(dn); Redraw(); return; }
                    if (IsOuKind(kind)) SelectDn(dn); else OpenTreeObject(it);
                }, picked ? "accent" : "");
            }));
            right.Faint("Tip: use the checkboxes or “Select all” to move multiple items, and the menu button (⋯) on each card for actions.");
        });
    }

    void OpenTreeObject(JsonNode it)
    {
        if (_spec == null) return;
        var kind = it.Txt("kind");
        var vKey = kind switch { "user" => "users", "group" => "groups", "computer" => "computers", "ou" => "ous", _ => "" };
        var targetView = _spec.Views.FirstOrDefault(v => v.Key == vKey) ?? _spec.Views.FirstOrDefault();
        if (targetView != null) OpenDetail(_spec, targetView, it);
    }

    void TreeFolderMenu(string dn, bool isRoot, Dictionary<string, List<JsonNode>> kids, Control anchor)
    {
        Overlay.I.Menu("ad-root-menu", anchor, new List<(string, string, Action?, bool)>
        {
            ("lucide:plus", "New OU here…", () => TreeNewOu(dn), false),
            ("lucide:refresh-cw", "Refresh", () => _ = LoadTree(), false),
            ("lucide:copy", "Copy path (DN)", () => Copy(dn, "Path copied."), false),
        });
    }

    void TreeItemMenu(JsonNode it, Control anchor, Action openAct)
    {
        var dn = it.Txt("dn");
        var kind = it.Txt("kind");
        bool ou = IsOuKind(kind);
        bool root = dn.Equals(_treeRoot, StringComparison.OrdinalIgnoreCase);
        var items = new List<(string, string, Action?, bool)>();

        if (_treePick.Count > 1 && _treePick.Contains(dn))
        {
            var many = _treePick.ToList();
            var kids = _treeNodes.GroupBy(n => n.Txt("parent"), StringComparer.OrdinalIgnoreCase).ToDictionary(g => g.Key, g => g.ToList(), StringComparer.OrdinalIgnoreCase);
            items.Add(("lucide:folder", $"Move {many.Count} items to…", () => OpenMovePicker(many, kids), false));
            items.Add(("lucide:x", "Clear selection", () => { _treePick.Clear(); Redraw(); }, false));
            Overlay.I.Menu("ad-item-menu", anchor, items);
            return;
        }

        if (ou)
        {
            items.Add(("lucide:folder", "Open", openAct, false));
            items.Add(("lucide:plus", "New OU inside…", () => TreeNewOu(dn), false));
        }
        else items.Add(("lucide:external-link", "Open details", openAct, false));

        if (kind == "user")
        {
            items.Add(("", "-", null, false));
            items.Add(("lucide:key", "Reset password…", () => OpenPasswordReset(it, () => _ = LoadTreeItems()), false));
            if (it.IsOn("locked")) items.Add(("lucide:unlock", "Unlock", () => _ = TreeUnlock(it), false));
            if (it.IsOn("disabled")) items.Add(("lucide:check", "Enable account", () => _ = TreeEnable(it, true), false));
            else items.Add(("lucide:lock", "Disable account", () => Ask("Disable account", $"Disable {(it.Txt("display") != "" ? it.Txt("display") : it.Txt("name"))}? They can't sign in until enabled again.", "Disable", () => TreeEnable(it, false)), false));
        }
        if (!root)
        {
            items.Add(("", "-", null, false));
            if (kind is not ("computer" or "contact")) items.Add(("lucide:pencil", "Rename…", () => TreeRename(it), false));
            var kids = _treeNodes.GroupBy(n => n.Txt("parent"), StringComparer.OrdinalIgnoreCase).ToDictionary(g => g.Key, g => g.ToList(), StringComparer.OrdinalIgnoreCase);
            items.Add(("lucide:folder", "Move to…", () => OpenMovePicker(new List<string> { dn }, kids), false));
        }
        items.Add(("", "-", null, false));
        if (it.Txt("sam") != "") items.Add(("lucide:copy", "Copy username", () => Copy(it.Txt("sam"), "Username copied."), false));
        items.Add(("lucide:copy", "Copy path (DN)", () => Copy(dn, "Path copied."), false));
        if (ou) items.Add(("lucide:chevron-down", "Expand all below", () =>
        {
            _treeOpen.Add(dn);
            foreach (var x in _treeNodes.Where(n => n.Txt("dn").EndsWith("," + dn, StringComparison.OrdinalIgnoreCase))) _treeOpen.Add(x.Txt("dn"));
            Redraw();
        }, false));
        if (!root && kind != "container")
        {
            items.Add(("", "-", null, false));
            items.Add(("lucide:trash", "Delete…", () => TreeDelete(it), true));
        }
        Overlay.I.Menu("ad-item-menu", anchor, items);
    }

    void TreeNewOu(string parent) => Form.Open("New OU", new[]
    {
        F.Info($"Inside “{(parent.Equals(_treeRoot, StringComparison.OrdinalIgnoreCase) ? _treeDomain : NameOfDn(parent))}”"),
        F.Text("name", "Folder name").Req(),
    }, "Create", async v =>
    {
        var nm = v.Txt("name").Trim();
        var (r, err) = await ConsoleCall("POST", "ou/create", new JsonObject { ["parent"] = parent, ["name"] = nm });
        if (err != "") return err;
        Overlay.I.Toast($"Created {nm}.");
        _treeOpen.Add(parent);
        _treeSel = r.Txt("dn");
        await LoadTree();
        return "";
    }, 460);

    void TreeRename(JsonNode it)
    {
        var old = it.Txt("name") != "" ? it.Txt("name") : NameOfDn(it.Txt("dn"));
        var kind = it.Txt("kind");
        var route = kind == "group" ? "group/update" : IsOuKind(kind) ? "ou/update" : "user/update";
        Form.Open("Rename", new[] { F.Text("rename", $"New name for “{old}”", old).Req() }, "Rename", async v =>
        {
            var nn = v.Txt("rename").Trim();
            if (nn == "" || nn == old) return "";
            var (r, err) = await ConsoleCall("POST", route, new JsonObject { ["dn"] = it.Txt("dn"), ["rename"] = nn });
            if (err != "") return err;
            Overlay.I.Toast($"Renamed to {nn}.");
            if (IsOuKind(kind) && _treeSel.EndsWith(it.Txt("dn"), StringComparison.OrdinalIgnoreCase))
                _treeSel = _treeSel[..(_treeSel.Length - it.Txt("dn").Length)] + r.Txt("dn");
            if (IsOuKind(kind)) await LoadTree(); else await LoadTreeItems();
            return "";
        }, 440);
    }

    async Task TreeEnable(JsonNode it, bool en)
    {
        var (_, err) = await ConsoleCall("POST", "user/enable", new JsonObject { ["dn"] = it.Txt("dn"), ["enabled"] = en });
        if (err != "") { Overlay.I.Toast(err, true); return; }
        Overlay.I.Toast($"{(it.Txt("display") != "" ? it.Txt("display") : it.Txt("name"))} {(en ? "enabled" : "disabled")}.");
        await LoadTreeItems();
    }

    async Task TreeUnlock(JsonNode it)
    {
        var (_, err) = await ConsoleCall("POST", "user/unlock", new JsonObject { ["dn"] = it.Txt("dn") });
        if (err != "") { Overlay.I.Toast(err, true); return; }
        Overlay.I.Toast($"{(it.Txt("display") != "" ? it.Txt("display") : it.Txt("name"))} unlocked.");
        await LoadTreeItems();
    }

    void TreeDelete(JsonNode it)
    {
        var dn = it.Txt("dn");
        var kind = it.Txt("kind");
        var nm = NameOfDn(dn);
        Form.Open($"Delete {kind}", new[]
        {
            F.Info($"This can't be undone here. Type “{nm}” to confirm."),
            F.Text("confirm", "Confirm name", "", nm).Req(),
        }, "Delete", async v =>
        {
            var (_, err) = await ConsoleCall("POST", "delete", new JsonObject { ["dn"] = dn, ["confirm"] = v.Txt("confirm") });
            if (err != "") return err;
            Overlay.I.Toast($"Deleted {nm}.");
            if (_treeSel.EndsWith(dn, StringComparison.OrdinalIgnoreCase)) _treeSel = ParentOfDn(dn);
            if (IsOuKind(kind)) await LoadTree(); else await LoadTreeItems();
            return "";
        }, 460, "", true);
    }

    void OpenMovePicker(List<string> dns, Dictionary<string, List<JsonNode>> kids)
    {
        bool IsBad(string dn) => dns.Any(d => dn.Equals(d, StringComparison.OrdinalIgnoreCase) || dn.EndsWith("," + d, StringComparison.OrdinalIgnoreCase));
        var rows = new List<(string id, string label)> { (_treeRoot, _treeDomain != "" ? _treeDomain : "Domain root") };
        void Walk(string dn, int depth)
        {
            if (!kids.TryGetValue(dn, out var list)) return;
            foreach (var k in list)
            {
                var kdn = k.Txt("dn");
                if (!IsBad(kdn))
                {
                    rows.Add((kdn, $"{new string(' ', depth * 2)}{k.Txt("name")}"));
                    Walk(kdn, depth + 1);
                }
            }
        }
        Walk(_treeRoot, 1);

        var title = dns.Count == 1 ? $"Move “{NameOfDn(dns[0])}” to…" : $"Move {dns.Count} items to…";
        Form.Open(title, new[]
        {
            F.Select("target", "Destination folder", rows, _treeSel),
            F.Info("Group policies of the new folder will apply."),
        }, "Move here", async v =>
        {
            var target = v.Txt("target");
            var clean = dns.Where(d => !d.Equals(target, StringComparison.OrdinalIgnoreCase) && !ParentOfDn(d).Equals(target, StringComparison.OrdinalIgnoreCase)).ToList();
            if (clean.Any(d => target.EndsWith("," + d, StringComparison.OrdinalIgnoreCase))) return "A folder can't go inside itself.";
            if (clean.Count == 0) return "Already in that folder.";
            var (r, err) = await ConsoleCall("POST", "move", new JsonObject { ["dns"] = new JsonArray(clean.Select(d => (JsonNode)d).ToArray()), ["target"] = target });
            if (err != "") return err;
            var what = clean.Count == 1 ? $"“{NameOfDn(clean[0])}”" : $"{clean.Count} items";
            Overlay.I.Toast(r.Txt("message") != "" ? r.Txt("message") : $"Moved {what} to {NameOfDn(target)}.");
            _treePick.Clear();
            if (clean.Any(d => d.StartsWith("OU=", StringComparison.OrdinalIgnoreCase)) && clean.Any(d => _treeSel.EndsWith(d, StringComparison.OrdinalIgnoreCase))) _treeSel = target;
            await LoadTree();
            return "";
        }, 480);
    }
}

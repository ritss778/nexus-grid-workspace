// Stores & inventory (web: pages/Stores.tsx): overview, catalogue items, stock movements, reorder requests, counts, stores admin and issued to me.
using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Nexus.Shell.Data;
using Nexus.Shell.Shell;
using Nexus.Shell.Ui;
using Godot;

namespace Nexus.Shell.Pages;

[Route("/stores")]
public partial class StoresPage : Live
{
    protected override string Title => "Stores & inventory";
    protected override string HeadIcon => "lucide:package";

    static readonly string[] Currencies = { "AED", "USD", "EUR", "GNF", "XOF", "GBP", "INR" };

    // Navigation & meta
    string _tab = "";
    bool _tabInit, _lowInit;
    JsonNode? _meta => D["meta"];
    JsonNode? _overview => D["overview"];
    List<JsonNode> Stores => _meta.Rows("stores");
    List<JsonNode> MineStores => Stores.Where(s => s.IsOn("mine")).ToList();
    bool IsAdmin => _meta.IsOn("admin");
    bool IsKeeper => _meta.IsOn("keeper") || MineStores.Count > 0;
    List<string> Categories => _meta.List("categories").Select(x => x?.ToString() ?? "").Where(x => x != "").ToList();
    List<string> Units => _meta.List("units").Select(x => x?.ToString() ?? "").Where(x => x != "").ToList();
    List<string> Sites => _meta.List("sites").Select(x => x?.ToString() ?? "").Where(x => x != "").ToList();
    List<(string key, string name)> Divisions => _meta.Rows("divisions").Select(d => (d.Txt("key"), d.Txt("name", d.Txt("key")))).ToList();
    Dictionary<string, string> Kinds => (_meta?["kinds"] as JsonObject ?? new()).ToDictionary(k => k.Key, k => k.Value?.ToString() ?? k.Key);

    // Items tab state
    string _itemQ = "", _itemCat = "", _itemStore = "";
    bool _itemLowOnly, _itemsCost, _itemsLoaded;
    List<JsonNode> _items = new();

    // Move stock tab state
    string _moveKind = "issue", _moveDir = "in", _moveRef = "", _movePerson = "", _moveNote = "", _moveErr = "";
    int _moveStoreId, _moveToStoreId;
    bool _moveBusy;
    sealed class MoveLineDraft
    {
        public int ItemId;
        public string Sku = "", Name = "", Unit = "pcs", UnitCost = "";
        public double Qty = 1;
        public double? Available;
    }
    readonly List<MoveLineDraft> _moveLines = new();
    readonly JsonObject _movePersonState = new();

    // Reorder tab state
    List<JsonNode> _reorderItems = new();
    bool _reorderLoaded;
    readonly Dictionary<string, bool> _reorderSel = new();
    readonly Dictionary<string, string> _reorderQty = new();

    // Counts tab state
    List<JsonNode> _countsList = new();
    bool _countsLoaded, _countLoading, _startingCount, _countClosing;
    int _countStoreId, _pendingCountCid;
    string _countCategory = "", _countSaveState = "";
    JsonNode? _openCount;
    readonly Dictionary<string, double?> _pendingCount = new();
    Godot.Timer? _countTimer;
    Action? _redrawCountStatus;

    // Movements tab state
    string _mvStore = "", _mvKind = "", _mvDays = "30", _mvRef = "";
    List<JsonNode> _mvRows = new();
    bool _mvLoaded;

    // Issued to me tab state
    List<JsonNode> _myMoves = new();
    bool _myLoaded;

    // Item drawer state
    readonly Dictionary<int, (string bin, string minQty)> _levelEdits = new();
    int? _levelSaving;

    protected override async Task Load()
    {
        if (!_lowInit) { _lowInit = true; _itemLowOnly = Q("low") == "1"; }
        var meta = await Get("meta", "/api/stock/meta");
        if (meta == null) return;

        var tabs = VisibleTabs();
        if (!_tabInit)
        {
            _tabInit = true;
            var raw = Q("tab").ToLowerInvariant();
            if (raw == "movements") raw = "moves";
            _tab = tabs.Any(t => t.id == raw) ? raw : tabs[0].id;
        }
        else if (!tabs.Any(t => t.id == _tab))
        {
            _tab = tabs[0].id;
        }

        EnsureDefaultStores();

        var tasks = new List<Task>();
        if (IsKeeper || IsAdmin) tasks.Add(Get("overview", "/api/stock/overview", optional: true));
        tasks.Add(LoadActiveTab());
        await Task.WhenAll(tasks);
    }

    void EnsureDefaultStores()
    {
        if (MineStores.Count > 0)
        {
            if (!MineStores.Any(s => s.Num("id") == _moveStoreId))
            {
                var first = MineStores.FirstOrDefault(s => s.IsOn("active")) ?? MineStores[0];
                _moveStoreId = first.Num("id");
            }
            if (!MineStores.Any(s => s.Num("id") == _countStoreId))
                _countStoreId = MineStores[0].Num("id");
        }
        var cands = Stores.Where(s => s.IsOn("active") && s.Num("id") != _moveStoreId).ToList();
        if (cands.Count > 0 && !cands.Any(s => s.Num("id") == _moveToStoreId))
            _moveToStoreId = cands[0].Num("id");
    }

    Task LoadActiveTab() => _tab switch
    {
        "items" => LoadItems(),
        "reorder" => IsKeeper ? LoadReorder() : Task.CompletedTask,
        "counts" => IsKeeper && _openCount == null ? LoadCounts() : Task.CompletedTask,
        "moves" => IsKeeper ? LoadMoves() : Task.CompletedTask,
        "my" => LoadMyMoves(),
        _ => Task.CompletedTask,
    };

    List<(string id, string label, string? icon)> VisibleTabs()
    {
        var outTabs = new List<(string id, string label, string? icon)>();
        if (IsKeeper || IsAdmin) outTabs.Add(("overview", "Overview", "lucide:layout-dashboard"));
        outTabs.Add(("items", "Items", "lucide:package"));
        if (IsKeeper && MineStores.Count > 0) outTabs.Add(("move", "Move stock", "lucide:arrow-left-right"));
        if (IsKeeper)
        {
            var low = _overview.Num("low");
            outTabs.Add(("reorder", low > 0 ? $"Reorder ({low})" : "Reorder", "lucide:shopping-cart"));
            outTabs.Add(("counts", "Counts", "lucide:clipboard-check"));
            outTabs.Add(("moves", "Movements", "lucide:history"));
        }
        if (IsAdmin) outTabs.Add(("stores", "Stores", "lucide:warehouse"));
        outTabs.Add(("my", "Issued to me", "lucide:user"));
        return outTabs;
    }

    void SwitchTab(string next)
    {
        if (next != "counts") _openCount = null;
        _tab = next;
        _ = LoadActiveTab().ContinueWith(_ => Callable.From(Redraw).CallDeferred());
        Redraw();
    }

    async Task LoadOverview()
    {
        if (!IsKeeper && !IsAdmin) return;
        await Get("overview", "/api/stock/overview", optional: true);
        Redraw();
    }

    async Task LoadItems()
    {
        var qs = new List<string>();
        if (_itemQ.Trim() != "") qs.Add("q=" + Uri.EscapeDataString(_itemQ.Trim()));
        if (_itemCat != "") qs.Add("category=" + Uri.EscapeDataString(_itemCat));
        if (_itemStore != "") qs.Add("store=" + Uri.EscapeDataString(_itemStore));
        if (_itemLowOnly) qs.Add("low=true");
        var url = "/api/stock/items" + (qs.Count > 0 ? "?" + string.Join("&", qs) : "");
        var (res, err, _) = await Api.Call("GET", url);
        if (err != "") { Overlay.I.Toast(err, true); _itemsLoaded = true; return; }
        _items = res.Rows("items");
        _itemsCost = res.IsOn("cost");
        _itemsLoaded = true;
    }

    async Task LoadReorder()
    {
        if (!IsKeeper) return;
        var (res, err, _) = await Api.Call("GET", "/api/stock/reorder");
        if (err != "") { Overlay.I.Toast(err, true); _reorderLoaded = true; return; }
        _reorderItems = res.Rows("items");
        _reorderQty.Clear();
        foreach (var r in _reorderItems)
            _reorderQty[$"{r.Num("store_id")}:{r.Num("item_id")}"] = r.Dbl("suggest").ToString(CultureInfo.InvariantCulture);
        _reorderLoaded = true;
    }

    async Task LoadCounts()
    {
        if (!IsKeeper) return;
        var (res, err, _) = await Api.Call("GET", "/api/stock/counts");
        if (err != "") { Overlay.I.Toast(err, true); _countsLoaded = true; return; }
        _countsList = res.Rows("counts");
        _countsLoaded = true;
    }

    async Task LoadMoves()
    {
        if (!IsKeeper) return;
        var qs = new List<string>();
        if (_mvStore != "") qs.Add("store=" + Uri.EscapeDataString(_mvStore));
        if (_mvKind != "") qs.Add("kind=" + Uri.EscapeDataString(_mvKind));
        if (_mvDays != "") qs.Add("days=" + Uri.EscapeDataString(_mvDays));
        if (_mvRef.Trim() != "") qs.Add("ref=" + Uri.EscapeDataString(_mvRef.Trim()));
        var url = "/api/stock/moves" + (qs.Count > 0 ? "?" + string.Join("&", qs) : "");
        var (res, err, _) = await Api.Call("GET", url);
        if (err != "") { Overlay.I.Toast(err, true); _mvLoaded = true; return; }
        _mvRows = res.Rows("moves");
        _mvLoaded = true;
    }

    async Task LoadMyMoves()
    {
        var (res, err, _) = await Api.Call("GET", "/api/stock/my");
        if (err != "") { Overlay.I.Toast(err, true); _myLoaded = true; return; }
        _myMoves = res.Rows("moves");
        _myLoaded = true;
    }

    static string FmtQty(double? n)
    {
        if (n == null || !double.IsFinite(n.Value)) return "0";
        var rounded = Math.Round(n.Value * 10000) / 10000;
        return Fmt.N(rounded, rounded % 1 == 0 ? 0 : 2);
    }

    static string FmtDt(string? iso) => string.IsNullOrWhiteSpace(iso) ? "—" : Fmt.When(iso);

    static string FmtDateShort(string? iso)
    {
        if (string.IsNullOrWhiteSpace(iso)) return "Never";
        var dt = Fmt.D(iso);
        return dt.HasValue ? dt.Value.ToString(dt.Value.Year == DateTime.Now.Year ? "MMM d" : "MMM d, yyyy", CultureInfo.InvariantCulture) : (iso.Length > 10 ? iso[..10] : iso);
    }

    static string DefaultNeededBy() => Fmt.Iso(DateTime.Today.AddDays(7));

    static string MoveTone(string kind) => kind switch
    {
        "receive" or "return" => "ok",
        "issue" => "crit",
        "adjust" => "warn",
        "transfer" => "info",
        _ => "",
    };

    static string CountTone(string st) => st switch
    {
        "open" => "info",
        "closed" => "ok",
        "cancelled" => "crit",
        _ => "",
    };

    protected override void View(U u)
    {
        var activeCount = Stores.Count(s => s.IsOn("active"));
        var sub = Stores.Count > 0 ? $"{activeCount} active store{(activeCount == 1 ? "" : "s")}" : "Warehouse stock, counts & requests";
        u.Header("Stores & inventory", sub, "lucide:package",
            IsKeeper && MineStores.Count > 0 && _tab != "move" ? U.Primary("Move stock", () => SwitchTab("move"), "lucide:arrow-left-right") : null,
            U.Small("Request items", () => Go?.Invoke("/requests?new=stores_requisition"), "lucide:plus"));

        if (Stores.Count == 0 && IsAdmin)
        {
            u.Panel("No stores configured yet", "", p =>
            {
                p.Faint("Create your first warehouse or store to start tracking stock levels, movements, and counts.");
                p.Add(U.Primary("Create your first store", () => OpenStoreDrawer(null), "lucide:plus"));
            });
        }

        var tabs = VisibleTabs();
        var low = _overview.Num("low");
        var critLow = _overview.Num("critical_low");
        u.Add(RequestsPage.FlatUnderlineTabs(_tab, SwitchTab, tabs.Select(t =>
        {
            if (t.id == "reorder" && low > 0)
                return (t.id, "Reorder", t.icon, low, false);
            return (t.id, t.label, t.icon, -1, false);
        })));
        _ = critLow;

        switch (_tab)
        {
            case "overview": if (IsKeeper || IsAdmin) ViewOverview(u); break;
            case "items": ViewItems(u); break;
            case "move": if (IsKeeper && MineStores.Count > 0) ViewMove(u); break;
            case "reorder": if (IsKeeper) ViewReorder(u); break;
            case "counts": if (IsKeeper) ViewCounts(u); break;
            case "moves": if (IsKeeper) ViewMoves(u); break;
            case "stores": if (IsAdmin) ViewStores(u); break;
            case "my": ViewMy(u); break;
        }
    }
}

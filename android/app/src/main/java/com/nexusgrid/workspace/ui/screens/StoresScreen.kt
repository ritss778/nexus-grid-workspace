package com.nexusgrid.workspace.ui.screens

import android.net.Uri
import android.provider.OpenableColumns
import android.util.Base64
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.Checkbox
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.data.objs
import com.nexusgrid.workspace.ui.Downloads
import com.nexusgrid.workspace.ui.NativeNav
import com.nexusgrid.workspace.ui.kit.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.net.URLEncoder
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlin.math.abs
import kotlin.math.roundToLong

// Native version of the dashboard's Stores & inventory (frontend/src/pages/Stores.tsx). Backend: inventory.py
private val STORES_CURRENCIES = listOf("AED", "USD", "EUR", "GNF", "XOF", "GBP", "INR")
private val STORES_DAY_FILTERS = listOf("7" to "Last 7 days", "30" to "Last 30 days", "90" to "Last 90 days", "365" to "Last 365 days")
private val STORES_MOVE_KINDS = listOf(
    "receive" to "Receive",
    "issue" to "Issue",
    "return" to "Return",
    "transfer" to "Transfer",
    "adjust" to "Adjust",
)

private fun JSONObject.storesStr(key: String, def: String = ""): String = if (isNull(key)) def else optString(key, def)
private fun JSONObject.storesOptDouble(key: String): Double? = if (isNull(key)) null else optDouble(key).takeIf { !it.isNaN() && !it.isInfinite() }
private fun storesStrList(a: JSONArray?): List<String> = a?.let { (0 until it.length()).mapNotNull { i -> it.optString(i).takeIf { s -> s.isNotBlank() && s != "null" } } }.orEmpty()
private fun storesEnc(s: String): String = URLEncoder.encode(s, "UTF-8")

private fun storesFmtQty(n: Double?): String {
    if (n == null || n.isNaN() || n.isInfinite()) return "0"
    val rounded = (n * 10000.0).roundToLong() / 10000.0
    return if (rounded % 1.0 == 0.0) String.format(Locale.UK, "%,.0f", rounded)
    else String.format(Locale.UK, "%,.2f", rounded)
}

private fun storesFmtMoney(n: Double?): String {
    if (n == null || n.isNaN() || n.isInfinite()) return "0.00"
    return String.format(Locale.UK, "%,.2f", n)
}

private fun storesFmtDt(iso: String): String {
    if (iso.isBlank()) return "—"
    return parseTime(iso)?.atZoneSameInstant(ZoneId.systemDefault())
        ?.format(DateTimeFormatter.ofPattern("d MMM, HH:mm", Locale.UK)) ?: iso
}

private fun storesFmtDateShort(iso: String): String {
    if (iso.isBlank()) return "Never"
    return parseTime(iso)?.atZoneSameInstant(ZoneId.systemDefault())
        ?.format(DateTimeFormatter.ofPattern("d MMM yyyy", Locale.UK))
        ?: runCatching { LocalDate.parse(iso.take(10)).format(DateTimeFormatter.ofPattern("d MMM yyyy", Locale.UK)) }.getOrDefault(iso.take(10))
}

private fun storesMoveTone(kind: String): Tone = when (kind) {
    "receive", "return", "transfer_in" -> Tone.Ok
    "issue", "transfer_out" -> Tone.Crit
    "adjust" -> Tone.Warn
    "count" -> Tone.Info
    else -> Tone.Neutral
}

private fun storesCountTone(status: String): Tone = when (status) {
    "open" -> Tone.Warn
    "closed" -> Tone.Ok
    else -> Tone.Neutral
}

private data class StoresMoveLineDraft(
    val itemId: Int,
    val sku: String,
    val name: String,
    val unit: String,
    val qty: Double,
    val unitCost: String,
    val available: Double?,
)

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun StoresScreen(n: NativeNav) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()

    val metaRes = rememberLoad { Net.getObj("/app/api/stock/meta") }
    val meta = metaRes.value
    val stores = remember(meta) { meta?.optJSONArray("stores")?.objs().orEmpty() }
    val mineStores = remember(stores) { stores.filter { it.optBoolean("mine") } }
    val categories = remember(meta) { storesStrList(meta?.optJSONArray("categories")) }
    val units = remember(meta) { storesStrList(meta?.optJSONArray("units")) }
    val sites = remember(meta) { storesStrList(meta?.optJSONArray("sites")) }
    val divs = remember(meta) { meta?.optJSONArray("divisions")?.objs().orEmpty().map { it.storesStr("key") to it.storesStr("name") } }
    val kindsObj = remember(meta) { meta?.optJSONObject("kinds") ?: JSONObject() }
    val isAdmin = meta?.optBoolean("admin") == true
    val isKeeper = meta?.optBoolean("keeper") == true || mineStores.isNotEmpty()

    var overview by remember { mutableStateOf<JSONObject?>(null) }
    var ovLoading by remember { mutableStateOf(false) }

    fun reloadOverview() {
        if (!isKeeper && !isAdmin) return
        scope.launch {
            ovLoading = true
            runCatching { Net.getObj("/app/api/stock/overview") }
                .onSuccess { overview = it }
            ovLoading = false
        }
    }

    LaunchedEffect(meta, isKeeper, isAdmin) {
        if (meta != null && (isKeeper || isAdmin)) reloadOverview()
    }

    val visibleTabs = remember(isKeeper, isAdmin, mineStores.size, overview) {
        buildList {
            if (isKeeper || isAdmin) add("overview" to "Overview")
            add("items" to "Items")
            if (isKeeper && mineStores.isNotEmpty()) add("move" to "Move stock")
            if (isKeeper) {
                val lowCount = overview?.optInt("low") ?: 0
                add("reorder" to if (lowCount > 0) "Reorder ($lowCount)" else "Reorder")
                add("counts" to "Counts")
                add("moves" to "Movements")
            }
            if (isAdmin) add("stores" to "Stores")
            add("my" to "Issued to me")
        }
    }

    var activeTab by remember { mutableStateOf("items") }
    LaunchedEffect(visibleTabs) {
        if (visibleTabs.none { it.first == activeTab }) {
            activeTab = visibleTabs.firstOrNull()?.first ?: "items"
        }
    }

    // Shared dialogs / drawers
    var itemDetailId by remember { mutableStateOf<Int?>(null) }
    var itemDetail by remember { mutableStateOf<JSONObject?>(null) }
    var itemDetailLoading by remember { mutableStateOf(false) }
    var itemEditTarget by remember { mutableStateOf<JSONObject?>(null) }
    var itemFormOpen by remember { mutableStateOf(false) }
    var importOpen by remember { mutableStateOf(false) }
    var lookupMode by remember { mutableStateOf<String?>(null) } // "items" or "move"
    var storeEditTarget by remember { mutableStateOf<JSONObject?>(null) }
    var storeFormOpen by remember { mutableStateOf(false) }

    // Items tab state
    var itemQ by remember { mutableStateOf("") }
    var itemCat by remember { mutableStateOf("") }
    var itemStore by remember { mutableStateOf("") }
    var itemLowOnly by remember { mutableStateOf(false) }
    var itemsList by remember { mutableStateOf<List<JSONObject>>(emptyList()) }
    var itemsCost by remember { mutableStateOf(false) }
    var itemsLoading by remember { mutableStateOf(false) }
    var itemStoreFilterOpen by remember { mutableStateOf(false) }

    fun loadItems() {
        scope.launch {
            itemsLoading = true
            runCatching {
                val qs = buildList {
                    if (itemQ.trim().isNotEmpty()) add("q=${storesEnc(itemQ.trim())}")
                    if (itemCat.isNotEmpty()) add("category=${storesEnc(itemCat)}")
                    if (itemStore.isNotEmpty()) add("store=${storesEnc(itemStore)}")
                    if (itemLowOnly) add("low=true")
                }.joinToString("&")
                Net.getObj(if (qs.isEmpty()) "/app/api/stock/items" else "/app/api/stock/items?$qs")
            }.onSuccess { res ->
                itemsList = res.optJSONArray("items")?.objs().orEmpty()
                itemsCost = res.optBoolean("cost")
            }.onFailure { GToast.show(it.message ?: "Could not load items") }
            itemsLoading = false
        }
    }

    LaunchedEffect(activeTab, itemQ, itemCat, itemStore, itemLowOnly) {
        if (activeTab != "items") return@LaunchedEffect
        if (itemQ.isNotBlank()) delay(180)
        loadItems()
    }

    fun openItemDetail(id: Int) {
        itemDetailId = id
        itemDetail = null
        itemDetailLoading = true
        scope.launch {
            runCatching { Net.getObj("/app/api/stock/items/$id") }
                .onSuccess { itemDetail = it }
                .onFailure {
                    GToast.show(it.message ?: "Failed to load item")
                    itemDetailId = null
                }
            itemDetailLoading = false
        }
    }

    // Move stock state
    var moveKind by remember { mutableStateOf("issue") }
    var moveStoreId by remember { mutableIntStateOf(0) }
    var moveToStoreId by remember { mutableIntStateOf(0) }
    var moveDir by remember { mutableStateOf("in") }
    var moveRef by remember { mutableStateOf("") }
    var movePerson by remember { mutableStateOf<List<Hit>>(emptyList()) }
    var moveNote by remember { mutableStateOf("") }
    var moveLines by remember { mutableStateOf<List<StoresMoveLineDraft>>(emptyList()) }
    var moveBusy by remember { mutableStateOf(false) }
    var moveErr by remember { mutableStateOf("") }
    var movePickerOpen by remember { mutableStateOf(false) }

    LaunchedEffect(mineStores) {
        if (mineStores.isNotEmpty() && mineStores.none { it.optInt("id") == moveStoreId }) {
            val activeFirst = mineStores.firstOrNull { it.optBoolean("active", true) } ?: mineStores.first()
            moveStoreId = activeFirst.optInt("id")
        }
    }
    LaunchedEffect(stores, moveStoreId) {
        val candidates = stores.filter { it.optBoolean("active", true) && it.optInt("id") != moveStoreId }
        if (candidates.isNotEmpty() && candidates.none { it.optInt("id") == moveToStoreId }) {
            moveToStoreId = candidates.first().optInt("id")
        }
    }

    fun addMoveLine(it: JSONObject) {
        val iid = it.optInt("id")
        val lv = it.optJSONArray("levels")?.objs().orEmpty().firstOrNull { l -> l.optInt("store_id") == moveStoreId }
        val avail = lv?.storesOptDouble("qty") ?: it.storesOptDouble("total")
        val hit = moveLines.firstOrNull { x -> x.itemId == iid }
        moveLines = if (hit != null) {
            moveLines.map { x -> if (x.itemId == iid) x.copy(qty = ((x.qty + 1.0) * 10000.0).roundToLong() / 10000.0) else x }
        } else {
            val uc = it.storesOptDouble("unit_cost")?.takeIf { v -> v > 0 }?.let { v ->
                if (v % 1.0 == 0.0) v.toInt().toString() else v.toString()
            } ?: ""
            moveLines + StoresMoveLineDraft(
                itemId = iid,
                sku = it.storesStr("sku"),
                name = it.storesStr("name"),
                unit = it.storesStr("unit", "pcs").ifBlank { "pcs" },
                qty = 1.0,
                unitCost = uc,
                available = avail,
            )
        }
        moveErr = ""
    }

    // Reorder state
    var reorderItems by remember { mutableStateOf<List<JSONObject>>(emptyList()) }
    var reorderLoading by remember { mutableStateOf(false) }
    val reorderSel = remember { mutableStateMapOf<String, Boolean>() }
    val reorderQty = remember { mutableStateMapOf<String, String>() }
    var prModalGroup by remember { mutableStateOf<Triple<Int, String, List<JSONObject>>?>(null) }

    fun loadReorder() {
        if (!isKeeper) return
        scope.launch {
            reorderLoading = true
            runCatching { Net.getObj("/app/api/stock/reorder") }
                .onSuccess { res ->
                    val list = res.optJSONArray("items")?.objs().orEmpty()
                    reorderItems = list
                    list.forEach { r ->
                        val k = "${r.optInt("store_id")}:${r.optInt("item_id")}"
                        val sug = r.optDouble("suggest", 0.0)
                        reorderQty[k] = if (sug % 1.0 == 0.0) sug.toInt().toString() else sug.toString()
                    }
                }
                .onFailure { GToast.show(it.message ?: "Failed to load reorder list") }
            reorderLoading = false
        }
    }

    LaunchedEffect(activeTab, isKeeper) {
        if (activeTab == "reorder" && isKeeper) loadReorder()
    }

    // Counts state
    var countsList by remember { mutableStateOf<List<JSONObject>>(emptyList()) }
    var countsLoading by remember { mutableStateOf(false) }
    var countStoreId by remember { mutableIntStateOf(0) }
    var countCategory by remember { mutableStateOf("") }
    var startingCount by remember { mutableStateOf(false) }
    var openCount by remember { mutableStateOf<JSONObject?>(null) }
    var countLoading by remember { mutableStateOf(false) }
    var countSaveState by remember { mutableStateOf("") }
    val pendingCountPatch = remember { mutableStateMapOf<String, Any>() }
    var countDebounceJob by remember { mutableStateOf<Job?>(null) }
    var countClosing by remember { mutableStateOf(false) }
    var closeConfirm by remember { mutableStateOf<String?>(null) } // "close" or "cancel"

    LaunchedEffect(mineStores) {
        if (mineStores.isNotEmpty() && mineStores.none { it.optInt("id") == countStoreId }) {
            countStoreId = mineStores.first().optInt("id")
        }
    }

    fun loadCounts() {
        if (!isKeeper) return
        scope.launch {
            countsLoading = true
            runCatching { Net.getObj("/app/api/stock/counts") }
                .onSuccess { countsList = it.optJSONArray("counts")?.objs().orEmpty() }
                .onFailure { GToast.show(it.message ?: "Failed to load counts") }
            countsLoading = false
        }
    }

    fun loadCountDetail(cid: Int) {
        scope.launch {
            countLoading = true
            runCatching { Net.getObj("/app/api/stock/counts/$cid") }
                .onSuccess {
                    openCount = it
                    countSaveState = ""
                    pendingCountPatch.clear()
                }
                .onFailure { GToast.show(it.message ?: "Failed to load count") }
            countLoading = false
        }
    }

    suspend fun flushCountChanges(cid: Int): Boolean {
        countDebounceJob?.cancel()
        if (pendingCountPatch.isEmpty()) return true
        val linesObj = JSONObject()
        pendingCountPatch.forEach { (k, v) -> linesObj.put(k, v) }
        pendingCountPatch.clear()
        countSaveState = "saving"
        return runCatching { Net.put("/app/api/stock/counts/$cid", JSONObject().put("lines", linesObj)) }
            .onSuccess { countSaveState = "saved" }
            .onFailure {
                countSaveState = "err"
                GToast.show(it.message ?: "Could not save count")
            }.isSuccess
    }

    LaunchedEffect(activeTab, isKeeper, openCount == null) {
        if (activeTab == "counts" && isKeeper && openCount == null) loadCounts()
    }

    // Movements state
    var mvStore by remember { mutableStateOf("") }
    var mvKind by remember { mutableStateOf("") }
    var mvDays by remember { mutableStateOf("30") }
    var mvRef by remember { mutableStateOf("") }
    var mvRows by remember { mutableStateOf<List<JSONObject>>(emptyList()) }
    var mvLoading by remember { mutableStateOf(false) }
    var myRefreshTick by remember { mutableIntStateOf(0) }

    fun loadMoves() {
        if (!isKeeper) return
        scope.launch {
            mvLoading = true
            runCatching {
                val qs = buildList {
                    if (mvStore.isNotEmpty()) add("store=${storesEnc(mvStore)}")
                    if (mvKind.isNotEmpty()) add("kind=${storesEnc(mvKind)}")
                    if (mvDays.isNotEmpty()) add("days=${storesEnc(mvDays)}")
                    if (mvRef.trim().isNotEmpty()) add("ref=${storesEnc(mvRef.trim())}")
                }.joinToString("&")
                Net.getObj(if (qs.isEmpty()) "/app/api/stock/moves" else "/app/api/stock/moves?$qs")
            }.onSuccess { mvRows = it.optJSONArray("moves")?.objs().orEmpty() }
                .onFailure { GToast.show(it.message ?: "Failed to load movements") }
            mvLoading = false
        }
    }

    LaunchedEffect(activeTab, isKeeper, mvStore, mvKind, mvDays, mvRef) {
        if (activeTab != "moves" || !isKeeper) return@LaunchedEffect
        if (mvRef.isNotBlank()) delay(180)
        loadMoves()
    }

    BackHandler(enabled = activeTab == "counts" && openCount != null) {
        val oc = openCount ?: return@BackHandler
        scope.launch {
            if (oc.storesStr("status") == "open") flushCountChanges(oc.optInt("id"))
            openCount = null
            loadCounts()
        }
    }

    val activeStoresCount = stores.count { it.optBoolean("active", true) }
    val subText = if (meta == null) "" else if (stores.isNotEmpty()) {
        "$activeStoresCount active store${if (activeStoresCount == 1) "" else "s"}"
    } else "Warehouse stock, counts & requests"

    GPage(
        title = "Stores & inventory",
        sub = subText,
        icon = Icons.Outlined.Inventory2,
        colors = G.p.accent to G.p.accent2,
        onBack = {
            if (activeTab == "counts" && openCount != null) {
                val oc = openCount!!
                scope.launch {
                    if (oc.storesStr("status") == "open") flushCountChanges(oc.optInt("id"))
                    openCount = null
                    loadCounts()
                }
            } else {
                n.back()
            }
        },
        actions = {
            if (meta != null) {
                if (isKeeper && mineStores.isNotEmpty() && activeTab != "move") {
                    GButton("Move", small = true, primary = true, icon = Icons.Outlined.SwapHoriz) { activeTab = "move" }
                    Spacer(Modifier.width(6.dp))
                }
                GButton("Request items", small = true, icon = Icons.Outlined.Add) { n.open("/requests?new=stores_requisition") }
            }
        },
    ) {
        when {
            meta == null && metaRes.error != null -> GError(metaRes.error, metaRes.reload)
            meta == null -> GSkeleton(4)
            else -> {
                Column(Modifier.fillMaxSize()) {
                    if (stores.isEmpty() && isAdmin) {
                        Box(Modifier.padding(horizontal = 14.dp, vertical = 6.dp)) {
                            GCard(Modifier.fillMaxWidth()) {
                                Text("No stores configured yet", style = G.text(16, FontWeight.Bold, G.p.text))
                                Spacer(Modifier.height(4.dp))
                                GFaint("Create your first warehouse or store to start tracking stock levels, movements, and counts.")
                                Spacer(Modifier.height(10.dp))
                                GButton("Create your first store", primary = true, icon = Icons.Outlined.Add) {
                                    storeEditTarget = null
                                    storeFormOpen = true
                                }
                            }
                        }
                    }

                    val tabIc = mapOf("overview" to Icons.Outlined.Dashboard, "items" to Icons.Outlined.Inventory2, "my" to Icons.Outlined.Person, "reorder" to Icons.Outlined.ShoppingCart, "move" to Icons.Outlined.SwapHoriz,
                        "counts" to Icons.Outlined.Checklist, "moves" to Icons.Outlined.History, "reports" to Icons.Outlined.BarChart, "stores" to Icons.Outlined.Warehouse)
                    GSectionTabs(visibleTabs.map { (k, l) -> GTab(k, l, tabIc[k]) }, activeTab, Modifier.padding(bottom = 6.dp)) { next ->
                        if (next != "counts") openCount = null
                        activeTab = next
                    }

                    val isRefreshing = metaRes.loading || when (activeTab) {
                        "overview" -> ovLoading
                        "items" -> itemsLoading
                        "reorder" -> reorderLoading
                        "counts" -> if (openCount != null) countLoading else countsLoading
                        "moves" -> mvLoading
                        else -> false
                    }

                    PullToRefreshBox(
                        isRefreshing = isRefreshing,
                        onRefresh = {
                            metaRes.reload()
                            when (activeTab) {
                                "overview" -> reloadOverview()
                                "items" -> loadItems()
                                "reorder" -> loadReorder()
                                "counts" -> openCount?.let { loadCountDetail(it.optInt("id")) } ?: loadCounts()
                                "moves" -> loadMoves()
                                "my" -> myRefreshTick++
                            }
                        },
                        modifier = Modifier.fillMaxSize(),
                    ) {
                        when (activeTab) {
                            "overview" -> StoresOverviewTab(
                                overview = overview,
                                loading = ovLoading,
                                onOpenItems = { lowOnly, storeId ->
                                    itemLowOnly = lowOnly
                                    if (storeId != null) itemStore = storeId.toString()
                                    activeTab = "items"
                                },
                                onOpenTab = { activeTab = it },
                                onOpenRequests = { n.open("/requests?box=todo") },
                                onOpenItem = ::openItemDetail,
                            )

                            "items" -> StoresItemsTab(
                                itemQ = itemQ,
                                onQ = { itemQ = it },
                                itemCat = itemCat,
                                onCat = { itemCat = if (itemCat == it) "" else it },
                                itemStore = itemStore,
                                stores = stores,
                                categories = categories,
                                itemLowOnly = itemLowOnly,
                                onToggleLow = { itemLowOnly = !itemLowOnly },
                                onPickStore = { itemStoreFilterOpen = true },
                                isAdmin = isAdmin,
                                isKeeper = isKeeper,
                                items = itemsList,
                                itemsCost = itemsCost,
                                loading = itemsLoading,
                                onLookup = { lookupMode = "items" },
                                onNewItem = { itemEditTarget = null; itemFormOpen = true },
                                onImport = { importOpen = true },
                                onExport = {
                                    Downloads.fetch(ctx, "/app/api/stock/export.csv", "stock_${LocalDate.now()}.csv")
                                        ?.let { GToast.show(it) }
                                },
                                onOpenItem = ::openItemDetail,
                            )

                            "move" -> StoresMoveTab(
                                moveKind = moveKind,
                                onKind = { moveKind = it; moveErr = "" },
                                moveStoreId = moveStoreId,
                                onStoreId = { moveStoreId = it; moveErr = "" },
                                moveToStoreId = moveToStoreId,
                                onToStoreId = { moveToStoreId = it },
                                moveDir = moveDir,
                                onDir = { moveDir = it },
                                mineStores = mineStores,
                                allStores = stores,
                                moveLines = moveLines,
                                onLinesChange = { moveLines = it },
                                moveRef = moveRef,
                                onRefChange = { moveRef = it },
                                movePerson = movePerson,
                                onPersonChange = { movePerson = it },
                                moveNote = moveNote,
                                onNoteChange = { moveNote = it },
                                moveBusy = moveBusy,
                                moveErr = moveErr,
                                onOpenPicker = { movePickerOpen = true },
                                onOpenLookup = { lookupMode = "move" },
                                onSubmit = {
                                    if (moveBusy) return@StoresMoveTab
                                    moveErr = ""
                                    when {
                                        moveStoreId <= 0 -> moveErr = "Pick a store."
                                        moveLines.isEmpty() -> moveErr = "Add at least one item."
                                        moveKind == "transfer" && (moveToStoreId <= 0 || moveToStoreId == moveStoreId) ->
                                            moveErr = "Pick a destination store different from the source store."
                                        moveKind == "adjust" && moveNote.trim().isEmpty() ->
                                            moveErr = "Say why the stock is adjusted (damaged, expired, found…)."
                                        else -> {
                                            moveBusy = true
                                            scope.launch {
                                                val linesJson = JSONArray().apply {
                                                    moveLines.forEach { ln ->
                                                        put(JSONObject().apply {
                                                            put("item_id", ln.itemId)
                                                            put("qty", ln.qty)
                                                            val uc = ln.unitCost.trim().toDoubleOrNull()?.coerceAtLeast(0.0)
                                                            if (moveKind == "receive" && ln.unitCost.trim().isNotEmpty() && uc != null) {
                                                                put("unit_cost", uc)
                                                            } else {
                                                                put("unit_cost", JSONObject.NULL)
                                                            }
                                                        })
                                                    }
                                                }
                                                val body = JSONObject()
                                                    .put("kind", moveKind)
                                                    .put("store_id", moveStoreId)
                                                    .put("to_store_id", if (moveKind == "transfer") moveToStoreId else JSONObject.NULL)
                                                    .put("direction", if (moveKind == "adjust") moveDir else "in")
                                                    .put("ref", moveRef.trim())
                                                    .put("person", if (moveKind == "issue" || moveKind == "return") (movePerson.firstOrNull()?.key ?: "") else "")
                                                    .put("note", moveNote.trim())
                                                    .put("lines", linesJson)
                                                runCatching { Net.post("/app/api/stock/moves", body) }
                                                    .onSuccess {
                                                        GToast.show("Stock movement posted")
                                                        moveLines = emptyList()
                                                        moveRef = ""
                                                        moveNote = ""
                                                        movePerson = emptyList()
                                                        reloadOverview()
                                                    }
                                                    .onFailure {
                                                        val msg = it.message ?: "Could not post movement"
                                                        moveErr = msg
                                                        GToast.show(msg)
                                                    }
                                                moveBusy = false
                                            }
                                        }
                                    }
                                },
                            )

                            "reorder" -> StoresReorderTab(
                                items = reorderItems,
                                loading = reorderLoading,
                                selected = reorderSel,
                                qtyMap = reorderQty,
                                onOpenItem = ::openItemDetail,
                                onOpenPr = { sid, sname, rows -> prModalGroup = Triple(sid, sname, rows) },
                            )

                            "counts" -> StoresCountsTab(
                                openCount = openCount,
                                countLoading = countLoading,
                                countSaveState = countSaveState,
                                countsList = countsList,
                                countsLoading = countsLoading,
                                mineStores = mineStores,
                                categories = categories,
                                countStoreId = countStoreId,
                                onCountStoreId = { countStoreId = it },
                                countCategory = countCategory,
                                onCountCategory = { countCategory = it },
                                startingCount = startingCount,
                                onStartCount = {
                                    if (countStoreId <= 0 || startingCount) return@StoresCountsTab
                                    startingCount = true
                                    scope.launch {
                                        runCatching {
                                            Net.post("/app/api/stock/counts", JSONObject().put("store_id", countStoreId).put("category", countCategory))
                                        }.onSuccess { res ->
                                            GToast.show("Stock count started")
                                            loadCountDetail(res.optInt("id"))
                                        }.onFailure { GToast.show(it.message ?: "Failed to start count") }
                                        startingCount = false
                                    }
                                },
                                onSelectCount = ::loadCountDetail,
                                onBackToCounts = {
                                    val oc = openCount ?: return@StoresCountsTab
                                    scope.launch {
                                        if (oc.storesStr("status") == "open") flushCountChanges(oc.optInt("id"))
                                        openCount = null
                                        loadCounts()
                                    }
                                },
                                onUpdateLine = { itemId, raw ->
                                    val oc = openCount ?: return@StoresCountsTab
                                    if (oc.storesStr("status") != "open") return@StoresCountsTab
                                    val trimmed = raw.trim()
                                    val parsed: Double? = if (trimmed.isEmpty()) null else trimmed.toDoubleOrNull()
                                    if (trimmed.isNotEmpty() && (parsed == null || parsed < 0.0)) return@StoresCountsTab

                                    val arr = oc.optJSONArray("lines")?.objs().orEmpty()
                                    val newArr = JSONArray()
                                    var countedTotal = 0
                                    arr.forEach { ln ->
                                        val copy = JSONObject(ln.toString())
                                        if (copy.optInt("item_id") == itemId) {
                                            val exp = copy.optDouble("expected", 0.0)
                                            if (parsed == null) {
                                                copy.put("counted", JSONObject.NULL)
                                                copy.put("diff", JSONObject.NULL)
                                            } else {
                                                val diff = ((parsed - exp) * 10000.0).roundToLong() / 10000.0
                                                copy.put("counted", parsed)
                                                copy.put("diff", diff)
                                            }
                                        }
                                        if (!copy.isNull("counted")) countedTotal++
                                        newArr.put(copy)
                                    }
                                    openCount = JSONObject(oc.toString()).put("lines", newArr).put("lines_counted", countedTotal)
                                    pendingCountPatch[itemId.toString()] = parsed ?: JSONObject.NULL
                                    countSaveState = "saving"
                                    val cid = oc.optInt("id")
                                    countDebounceJob?.cancel()
                                    countDebounceJob = scope.launch {
                                        delay(450)
                                        flushCountChanges(cid)
                                    }
                                },
                                onAskClose = { closeConfirm = it },
                            )

                            "moves" -> StoresMovesTab(
                                mvStore = mvStore,
                                onMvStore = { mvStore = it },
                                mvKind = mvKind,
                                onMvKind = { mvKind = it },
                                mvDays = mvDays,
                                onMvDays = { mvDays = it },
                                mvRef = mvRef,
                                onMvRef = { mvRef = it },
                                mineStores = mineStores,
                                kindsObj = kindsObj,
                                rows = mvRows,
                                loading = mvLoading,
                                onOpenItem = ::openItemDetail,
                            )

                            "stores" -> StoresAdminTab(
                                stores = stores,
                                onNewStore = { storeEditTarget = null; storeFormOpen = true },
                                onEditStore = { storeEditTarget = it; storeFormOpen = true },
                            )

                            "my" -> StoresMyTab(refreshKey = myRefreshTick, onOpenItem = ::openItemDetail)
                        }
                    }
                }
            }
        }
    }

    // Store filter picker for Items tab
    if (itemStoreFilterOpen) {
        GDialog("Filter by store", { itemStoreFilterOpen = false }, footer = {
            GButton("Close") { itemStoreFilterOpen = false }
        }) {
            val opts = listOf("" to "All stores") + stores.map { it.optInt("id").toString() to "${it.storesStr("name")} (${it.storesStr("code")})" }
            GChoice("", opts, itemStore) {
                itemStore = it
                itemStoreFilterOpen = false
            }
        }
    }

    // Code lookup dialog (barcode / SKU) + link to web camera scanner
    if (lookupMode != null) {
        var code by remember { mutableStateOf("") }
        var busy by remember { mutableStateOf(false) }
        GDialog("Lookup by barcode or SKU", { lookupMode = null }, footer = {
            GButton("Camera (web)", small = true) { lookupMode = null; n.web("/stores") }
            GButton("Cancel", onClick = { lookupMode = null })
            GButton(if (busy) "Looking…" else "Lookup", primary = true) {
                val c = code.trim()
                if (c.isEmpty() || busy) return@GButton
                busy = true
                scope.launch {
                    runCatching { Net.getObj("/app/api/stock/lookup?code=${storesEnc(c)}") }
                        .onSuccess { it ->
                            if (lookupMode == "move") {
                                addMoveLine(it)
                                GToast.show("Added ${it.storesStr("name")}")
                            } else {
                                itemDetailId = it.optInt("id")
                                itemDetail = it
                                itemDetailLoading = false
                            }
                            lookupMode = null
                        }
                        .onFailure {
                            if (lookupMode == "items") itemQ = c
                            GToast.show(it.message ?: "Not found")
                            busy = false
                        }
                }
            }
        }) {
            GField("Barcode or SKU", code, { code = it }, "Scan or enter code…")
            GFaint("Live camera barcode scanning is available on the full web page.")
        }
    }

    // Item detail dialog
    if (itemDetailId != null) {
        StoresItemDetailDialog(
            detail = itemDetail,
            loading = itemDetailLoading,
            stores = stores,
            isAdmin = isAdmin,
            onEdit = {
                itemEditTarget = it
                itemFormOpen = true
            },
            onSaveLevel = { storeId, bin, minQtyStr ->
                val d = itemDetail ?: return@StoresItemDetailDialog
                val minVal = if (minQtyStr.trim().isEmpty()) null else minQtyStr.trim().toDoubleOrNull()
                if (minQtyStr.trim().isNotEmpty() && (minVal == null || minVal < 0.0)) {
                    GToast.show("Min qty must be 0 or greater.")
                    return@StoresItemDetailDialog
                }
                scope.launch {
                    val body = JSONObject()
                        .put("store_id", storeId)
                        .put("item_id", d.optInt("id"))
                        .put("bin", bin.trim())
                        .put("min_qty", minVal ?: JSONObject.NULL)
                    runCatching { Net.put("/app/api/stock/levels", body) }
                        .onSuccess {
                            GToast.show("Store bin & min updated")
                            openItemDetail(d.optInt("id"))
                            if (activeTab == "items") loadItems()
                            reloadOverview()
                        }
                        .onFailure { GToast.show(it.message ?: "Failed to update level") }
                }
            },
            onDismiss = { itemDetailId = null },
        )
    }

    // Item create/edit dialog (admin)
    if (itemFormOpen) {
        StoresItemFormDialog(
            existing = itemEditTarget,
            divs = divs,
            categories = categories.ifEmpty { listOf("Other") },
            units = units.ifEmpty { listOf("pcs") },
            onDismiss = { itemFormOpen = false },
            onSaved = { savedId ->
                itemFormOpen = false
                if (activeTab == "items") loadItems()
                reloadOverview()
                if (itemDetailId == savedId) openItemDetail(savedId)
            },
        )
    }

    // CSV import dialog (admin)
    if (importOpen) {
        StoresCsvImportDialog(
            stores = stores,
            divs = divs,
            categories = categories,
            onDismiss = { importOpen = false },
            onImported = {
                if (activeTab == "items") loadItems()
                reloadOverview()
            },
        )
    }

    // Move item picker dialog
    if (movePickerOpen) {
        StoresMovePickerDialog(
            storeId = moveStoreId,
            onPick = {
                addMoveLine(it)
                movePickerOpen = false
            },
            onDismiss = { movePickerOpen = false },
        )
    }

    // Raise PR dialog (reorder)
    prModalGroup?.let { (sid, sname, rows) ->
        StoresPrDialog(
            storeId = sid,
            storeName = sname,
            rows = rows,
            qtyMap = reorderQty,
            onDismiss = { prModalGroup = null },
            onCreated = { reqId ->
                prModalGroup = null
                n.open("/requests/$reqId")
            },
        )
    }

    // Close / cancel count confirm
    if (closeConfirm != null && openCount != null) {
        val oc = openCount!!
        val isCancel = closeConfirm == "cancel"
        val diffsCount = oc.optJSONArray("lines")?.objs().orEmpty().count { ln ->
            val d = ln.storesOptDouble("diff")
            d != null && d != 0.0
        }
        GConfirm(
            title = if (isCancel) "Cancel stock count" else "Close and post differences",
            text = if (isCancel) {
                "Cancel count #${oc.optInt("id")} for ${oc.storesStr("store")}? No stock levels will be changed."
            } else {
                "Close count #${oc.optInt("id")} for ${oc.storesStr("store")} and post $diffsCount difference(s) to the stock ledger?"
            },
            confirm = if (isCancel) "Cancel count" else "Close & post",
            danger = isCancel,
            onDismiss = { closeConfirm = null },
            onConfirm = {
                if (countClosing) return@GConfirm
                countClosing = true
                closeConfirm = null
                scope.launch {
                    val okFlush = if (!isCancel) flushCountChanges(oc.optInt("id")) else true
                    if (okFlush) {
                        val body = if (isCancel) JSONObject().put("cancel", true) else JSONObject()
                        runCatching { Net.post("/app/api/stock/counts/${oc.optInt("id")}/close", body) }
                            .onSuccess { res ->
                                val diffs = res.optInt("differences")
                                GToast.show(
                                    if (isCancel) "Stock count cancelled"
                                    else "Count closed ($diffs difference${if (diffs == 1) "" else "s"} posted)",
                                )
                                openCount = null
                                loadCounts()
                                reloadOverview()
                            }
                            .onFailure { GToast.show(it.message ?: "Could not update stock count") }
                    }
                    countClosing = false
                }
            },
        )
    }

    // Store create/edit dialog (admin)
    if (storeFormOpen) {
        StoresStoreFormDialog(
            existing = storeEditTarget,
            divs = divs,
            sites = sites,
            onDismiss = { storeFormOpen = false },
            onSaved = {
                storeFormOpen = false
                metaRes.reload()
                reloadOverview()
            },
        )
    }
}

@Composable
private fun StoresOverviewTab(
    overview: JSONObject?,
    loading: Boolean,
    onOpenItems: (lowOnly: Boolean, storeId: Int?) -> Unit,
    onOpenTab: (String) -> Unit,
    onOpenRequests: () -> Unit,
    onOpenItem: (Int) -> Unit,
) {
    when {
        loading && overview == null -> GSkeleton(4)
        overview == null -> LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp)) {
            item { GEmpty("No store data yet.") }
        }
        else -> {
            val ovStores = overview.optJSONArray("stores")?.objs().orEmpty()
            val topIssued = overview.optJSONArray("top_issued")?.objs().orEmpty()
            val deadStock = overview.optJSONArray("dead_stock")?.objs().orEmpty()
            val low = overview.optInt("low")
            val crit = overview.optInt("critical_low")
            val reqWait = overview.optInt("requests_waiting")

            LazyColumn(
                Modifier.fillMaxSize(),
                contentPadding = PaddingValues(14.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                item {
                    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            StoresKpiTile("Catalogue items", "${overview.optInt("items")}", "Active SKUs", Modifier.weight(1f)) {
                                onOpenItems(false, null)
                            }
                            StoresKpiTile(
                                "Low stock", "$low", "At or below min", Modifier.weight(1f),
                                tone = if (low > 0) Tone.Warn else Tone.Neutral,
                            ) { onOpenItems(true, null) }
                        }
                        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            StoresKpiTile(
                                "Critical low", "$crit", "Production risk", Modifier.weight(1f),
                                tone = if (crit > 0) Tone.Crit else Tone.Neutral,
                            ) { onOpenTab("reorder") }
                            StoresKpiTile("Moves today", "${overview.optInt("moves_today")}", "Receipts & issues", Modifier.weight(1f)) {
                                onOpenTab("moves")
                            }
                        }
                        StoresKpiTile(
                            "Requests waiting", "$reqWait", "Stores & PPE queue →", Modifier.fillMaxWidth(),
                            tone = if (reqWait > 0) Tone.Warn else Tone.Neutral,
                        ) { onOpenRequests() }
                    }
                }

                if (ovStores.isNotEmpty()) {
                    item {
                        GSection("Stores", ovStores.size) {
                            ovStores.forEach { s ->
                                val valObj = s.optJSONObject("value") ?: JSONObject()
                                val vals = valObj.keys().asSequence().map { c -> "${storesFmtMoney(valObj.optDouble(c))} $c" }.joinToString(" · ")
                                val sub = listOfNotNull(
                                    s.storesStr("code").takeIf { it.isNotBlank() },
                                    s.storesStr("site").takeIf { it.isNotBlank() },
                                    "${s.optInt("items")} item${if (s.optInt("items") == 1) "" else "s"} in stock",
                                    vals.takeIf { it.isNotBlank() },
                                ).joinToString(" · ")
                                val sLow = s.optInt("low")
                                GRow(
                                    title = s.storesStr("name"),
                                    sub = sub,
                                    onClick = { onOpenItems(false, s.optInt("id")) },
                                    trailing = if (sLow > 0) ({ GBadge("$sLow low", Tone.Warn) }) else null,
                                )
                            }
                        }
                    }
                }

                item {
                    GSection("Top issued (30 days)", topIssued.size) {
                        if (topIssued.isEmpty()) GFaint("No issues recorded in the last 30 days.")
                        topIssued.forEach { it ->
                            GRow(
                                title = it.storesStr("name"),
                                onClick = { onOpenItem(it.optInt("item_id")) },
                                trailing = {
                                    Text("${storesFmtQty(it.optDouble("qty"))} ${it.storesStr("unit")}", style = G.num(13, FontWeight.SemiBold, G.p.text))
                                },
                            )
                        }
                    }
                }

                item {
                    GSection("Dead stock (90+ days)", deadStock.size) {
                        if (deadStock.isEmpty()) GFaint("No idle stock over 90 days.")
                        deadStock.forEach { d ->
                            val v = d.optDouble("value", 0.0)
                            GRow(
                                title = d.storesStr("name"),
                                sub = "${d.storesStr("store")} · Last move: ${storesFmtDateShort(d.storesStr("last_move"))}",
                                onClick = { onOpenItem(d.optInt("item_id")) },
                                trailing = {
                                    Column(horizontalAlignment = Alignment.End) {
                                        Text("${storesFmtQty(d.optDouble("qty"))} ${d.storesStr("unit")}", style = G.num(13, FontWeight.SemiBold, G.p.text))
                                        if (v > 0) Text("${storesFmtMoney(v)} ${d.storesStr("currency")}", style = G.text(11, color = G.p.muted))
                                    }
                                },
                            )
                        }
                    }
                }

                item { Spacer(Modifier.height(80.dp)) }
            }
        }
    }
}

@Composable
private fun StoresKpiTile(label: String, value: String, hint: String, modifier: Modifier = Modifier, tone: Tone = Tone.Neutral, onClick: () -> Unit) {
    val p = G.p
    GCard(modifier, padding = PaddingValues(horizontal = 14.dp, vertical = 12.dp), onClick = onClick) {
        Text(label, style = G.text(12, FontWeight.SemiBold, p.muted), maxLines = 1)
        Text(value, style = G.num(22, FontWeight.Bold, if (tone == Tone.Neutral) p.text else toneColor(tone)), maxLines = 1, overflow = TextOverflow.Ellipsis)
        if (hint.isNotBlank()) Text(hint, style = G.text(11, color = p.muted), maxLines = 1)
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun StoresItemsTab(
    itemQ: String,
    onQ: (String) -> Unit,
    itemCat: String,
    onCat: (String) -> Unit,
    itemStore: String,
    stores: List<JSONObject>,
    categories: List<String>,
    itemLowOnly: Boolean,
    onToggleLow: () -> Unit,
    onPickStore: () -> Unit,
    isAdmin: Boolean,
    isKeeper: Boolean,
    items: List<JSONObject>,
    itemsCost: Boolean,
    loading: Boolean,
    onLookup: () -> Unit,
    onNewItem: () -> Unit,
    onImport: () -> Unit,
    onExport: () -> Unit,
    onOpenItem: (Int) -> Unit,
) {
    val storeLabel = stores.firstOrNull { it.optInt("id").toString() == itemStore }?.let { "${it.storesStr("name")} (${it.storesStr("code")})" } ?: "All stores"

    LazyColumn(
        Modifier.fillMaxSize(),
        contentPadding = PaddingValues(14.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        item {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                GSearch(itemQ, onQ, "Search name, SKU, barcode or supplier…", Modifier.fillMaxWidth())
                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    GButton("Lookup", small = true, icon = Icons.Outlined.QrCodeScanner, onClick = onLookup)
                    GButton(storeLabel, small = true, icon = Icons.Outlined.Warehouse, onClick = onPickStore)
                    GButton(
                        if (itemLowOnly) "Low only ✓" else "Low only",
                        small = true,
                        primary = itemLowOnly,
                        icon = Icons.Outlined.Warning,
                        onClick = onToggleLow,
                    )
                    if (isAdmin) {
                        GButton("New item", small = true, primary = true, icon = Icons.Outlined.Add, onClick = onNewItem)
                        GButton("Import CSV", small = true, icon = Icons.Outlined.Upload, onClick = onImport)
                    }
                    if (isAdmin || isKeeper) {
                        GButton("Export", small = true, icon = Icons.Outlined.Download, onClick = onExport)
                    }
                }
                Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    StoresFilterChip("All", itemCat.isEmpty()) { onCat("") }
                    categories.forEach { cat ->
                        StoresFilterChip(cat, itemCat == cat) { onCat(cat) }
                    }
                }
            }
        }

        if (loading && items.isEmpty()) {
            item { GSkeleton(4) }
        } else if (items.isEmpty()) {
            item { GEmpty("Try clearing your search, store, or category filter.", Icons.Outlined.Inventory2, title = "No matching items found") }
        } else {
            items(items, key = { it.optInt("id") }) { it ->
                val levels = it.optJSONArray("levels")?.objs().orEmpty()
                val levelsTxt = levels.joinToString(" · ") { l ->
                    "${l.storesStr("store")}: ${storesFmtQty(l.optDouble("qty"))}${l.storesStr("bin").takeIf { b -> b.isNotBlank() }?.let { b -> " ($b)" } ?: ""}"
                }
                val metaParts = listOfNotNull(
                    it.storesStr("sku").takeIf { s -> s.isNotBlank() },
                    it.storesStr("category").takeIf { s -> s.isNotBlank() },
                    it.storesStr("supplier").takeIf { s -> s.isNotBlank() },
                    levelsTxt.takeIf { s -> s.isNotBlank() },
                ).joinToString(" · ")
                val isLow = it.optBoolean("low")
                val isCrit = it.optBoolean("critical")
                val valNum = it.storesOptDouble("value")
                GCard(Modifier.fillMaxWidth(), padding = PaddingValues(horizontal = 14.dp, vertical = 12.dp), onClick = { onOpenItem(it.optInt("id")) }) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                Text(it.storesStr("name"), style = G.text(14, FontWeight.SemiBold, G.p.text), modifier = Modifier.weight(1f, fill = false), maxLines = 2, overflow = TextOverflow.Ellipsis)
                                if (isCrit) GBadge("Critical", Tone.Crit)
                                if (isLow) GBadge("Low", Tone.Warn)
                            }
                            if (metaParts.isNotBlank()) Text(metaParts, style = G.text(12, color = G.p.muted), maxLines = 2, overflow = TextOverflow.Ellipsis)
                        }
                        Spacer(Modifier.width(10.dp))
                        Column(horizontalAlignment = Alignment.End) {
                            Text("${storesFmtQty(it.optDouble("total"))} ${it.storesStr("unit")}", style = G.num(14, FontWeight.Bold, G.p.text))
                            if (itemsCost && valNum != null) {
                                Text("${storesFmtMoney(valNum)} ${it.storesStr("currency", "AED").ifBlank { "AED" }}", style = G.text(11, color = G.p.muted))
                            }
                        }
                    }
                }
            }
        }
        item { Spacer(Modifier.height(80.dp)) }
    }
}

@Composable
private fun StoresFilterChip(label: String, selected: Boolean, onClick: () -> Unit) {
    val p = G.p
    Text(
        label,
        style = G.text(12, FontWeight.SemiBold, if (selected) p.onAccent else p.text),
        modifier = Modifier
            .defaultMinSize(minHeight = 34.dp)
            .clip(CircleShape)
            .background(if (selected) p.accent else p.cardOnWall)
            .border(1.dp, if (selected) p.accent else p.line, CircleShape)
            .clickable(onClick = onClick)
            .padding(horizontal = 12.dp, vertical = 7.dp),
        maxLines = 1,
    )
}

@Composable
private fun StoresMoveTab(
    moveKind: String,
    onKind: (String) -> Unit,
    moveStoreId: Int,
    onStoreId: (Int) -> Unit,
    moveToStoreId: Int,
    onToStoreId: (Int) -> Unit,
    moveDir: String,
    onDir: (String) -> Unit,
    mineStores: List<JSONObject>,
    allStores: List<JSONObject>,
    moveLines: List<StoresMoveLineDraft>,
    onLinesChange: (List<StoresMoveLineDraft>) -> Unit,
    moveRef: String,
    onRefChange: (String) -> Unit,
    movePerson: List<Hit>,
    onPersonChange: (List<Hit>) -> Unit,
    moveNote: String,
    onNoteChange: (String) -> Unit,
    moveBusy: Boolean,
    moveErr: String,
    onOpenPicker: () -> Unit,
    onOpenLookup: () -> Unit,
    onSubmit: () -> Unit,
) {
    LazyColumn(
        Modifier.fillMaxSize(),
        contentPadding = PaddingValues(14.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        item {
            GSection("Move stock") {
                GFaint("Post a receipt, issue, return, transfer or adjustment")
                Spacer(Modifier.height(10.dp))
                GChoice("Movement type", STORES_MOVE_KINDS, moveKind, onKind)
                Spacer(Modifier.height(10.dp))
                GChoice(
                    if (moveKind == "transfer") "From store" else "Store",
                    mineStores.map { it.optInt("id").toString() to "${it.storesStr("name")} (${it.storesStr("code")})" },
                    moveStoreId.toString(),
                ) { v -> v.toIntOrNull()?.let(onStoreId) }

                if (moveKind == "transfer") {
                    val dests = allStores.filter { it.optBoolean("active", true) && it.optInt("id") != moveStoreId }
                    Spacer(Modifier.height(10.dp))
                    if (dests.isEmpty()) GFaint("No other active store available for transfer.")
                    else GChoice(
                        "To store",
                        dests.map { it.optInt("id").toString() to "${it.storesStr("name")} (${it.storesStr("code")})" },
                        moveToStoreId.toString(),
                    ) { v -> v.toIntOrNull()?.let(onToStoreId) }
                }

                if (moveKind == "adjust") {
                    Spacer(Modifier.height(10.dp))
                    GChoice("Direction", listOf("in" to "+ Add (in)", "out" to "− Remove (out)"), moveDir, onDir)
                }
            }
        }

        item {
            GSection("Items *", moveLines.size) {
                if (moveLines.isEmpty()) {
                    GFaint("No items added yet.")
                    Spacer(Modifier.height(8.dp))
                } else {
                    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        moveLines.forEachIndexed { idx, ln ->
                            Column(
                                Modifier
                                    .fillMaxWidth()
                                    .clip(RoundedCornerShape(12.dp))
                                    .background(G.p.bg)
                                    .border(1.dp, G.p.line, RoundedCornerShape(12.dp))
                                    .padding(10.dp),
                                verticalArrangement = Arrangement.spacedBy(8.dp),
                            ) {
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    Column(Modifier.weight(1f)) {
                                        Text(ln.name, style = G.text(14, FontWeight.SemiBold, G.p.text))
                                        Text(
                                            "${ln.sku} · ${ln.unit}" + (ln.available?.let { " · ${storesFmtQty(it)} in store" } ?: ""),
                                            style = G.text(12, color = G.p.muted),
                                        )
                                    }
                                    Box(
                                        Modifier.size(36.dp).clip(CircleShape).clickable {
                                            onLinesChange(moveLines.filterIndexed { i, _ -> i != idx })
                                        },
                                        Alignment.Center,
                                    ) { Icon(Icons.Outlined.Close, "Remove ${ln.name}", tint = G.p.muted, modifier = Modifier.size(18.dp)) }
                                }
                                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                    if (moveKind == "receive") {
                                        GField(
                                            "Unit cost",
                                            ln.unitCost,
                                            { v -> onLinesChange(moveLines.mapIndexed { i, x -> if (i == idx) x.copy(unitCost = v) else x }) },
                                            "0",
                                            modifier = Modifier.width(110.dp),
                                        )
                                    }
                                    Column(Modifier.weight(1f)) {
                                        Text("Qty (${ln.unit})", style = G.text(12, FontWeight.SemiBold, G.p.muted))
                                        Spacer(Modifier.height(4.dp))
                                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                            GButton("−", small = true) {
                                                val next = maxOf(1.0, ((ln.qty - 1.0) * 10000.0).roundToLong() / 10000.0)
                                                onLinesChange(moveLines.mapIndexed { i, x -> if (i == idx) x.copy(qty = next) else x })
                                            }
                                            var qtyText by remember(ln.itemId, ln.qty) {
                                                mutableStateOf(if (ln.qty % 1.0 == 0.0) ln.qty.toInt().toString() else ln.qty.toString())
                                            }
                                            GField(
                                                "",
                                                qtyText,
                                                { raw ->
                                                    qtyText = raw
                                                    val parsed = raw.trim().toDoubleOrNull()
                                                    if (parsed != null && parsed > 0.0) {
                                                        onLinesChange(moveLines.mapIndexed { i, x -> if (i == idx) x.copy(qty = parsed) else x })
                                                    }
                                                },
                                                modifier = Modifier.weight(1f),
                                            )
                                            GButton("+", small = true) {
                                                val next = ((ln.qty + 1.0) * 10000.0).roundToLong() / 10000.0
                                                onLinesChange(moveLines.mapIndexed { i, x -> if (i == idx) x.copy(qty = next) else x })
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                    Spacer(Modifier.height(10.dp))
                }
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    GButton("Add item", small = true, icon = Icons.Outlined.Add, onClick = onOpenPicker)
                    GButton("Lookup code", small = true, icon = Icons.Outlined.QrCodeScanner, onClick = onOpenLookup)
                }
            }
        }

        item {
            GSection("Details") {
                GField("Reference (PO / GRN / Request ref)", moveRef, { onRefChange(it.take(64)) }, "e.g. PO-1042 or SR-2026-0012")
                if (moveKind == "issue" || moveKind == "return") {
                    Spacer(Modifier.height(10.dp))
                    GPersonPicker(
                        if (moveKind == "issue") "Issued to" else "Returned by",
                        movePerson,
                        onPersonChange,
                        single = true,
                        placeholder = "Search colleague…",
                    )
                }
                Spacer(Modifier.height(10.dp))
                GField(
                    if (moveKind == "adjust") "Reason (required) *" else "Note (optional)",
                    moveNote,
                    { onNoteChange(it.take(2000)) },
                    if (moveKind == "adjust") "Damaged, expired, found during check…" else "Optional remarks…",
                    lines = 2,
                )
                if (moveErr.isNotBlank()) {
                    Spacer(Modifier.height(10.dp))
                    Text(moveErr, style = G.text(13, FontWeight.SemiBold, toneColor(Tone.Crit)))
                }
                Spacer(Modifier.height(12.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    GButton(if (moveBusy) "Posting…" else "Post movement", primary = true, icon = Icons.Outlined.Check, onClick = onSubmit)
                    if (moveLines.isNotEmpty()) {
                        GButton("Clear lines") { onLinesChange(emptyList()) }
                    }
                }
            }
        }
        item { Spacer(Modifier.height(80.dp)) }
    }
}

@Composable
private fun StoresReorderTab(
    items: List<JSONObject>,
    loading: Boolean,
    selected: MutableMap<String, Boolean>,
    qtyMap: MutableMap<String, String>,
    onOpenItem: (Int) -> Unit,
    onOpenPr: (storeId: Int, storeName: String, rows: List<JSONObject>) -> Unit,
) {
    val groups = remember(items) {
        items.groupBy { it.optInt("store_id") }.map { (sid, list) ->
            Triple(sid, list.first().storesStr("store"), list)
        }
    }
    LazyColumn(
        Modifier.fillMaxSize(),
        contentPadding = PaddingValues(14.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        when {
            loading && items.isEmpty() -> item { GSkeleton(4) }
            groups.isEmpty() -> item { GEmpty("All stock levels are above their reorder points.") }
            else -> items(groups, key = { it.first }) { (sid, sname, rows) ->
                val site = rows.firstOrNull()?.storesStr("site").orEmpty()
                val selCount = rows.count { selected["$sid:${it.optInt("item_id")}"] == true }
                GCard(Modifier.fillMaxWidth()) {
                    Text(sname, style = G.text(16, FontWeight.Bold, G.p.text))
                    Text(
                        "${if (site.isNotBlank()) "$site · " else ""}${rows.size} item${if (rows.size == 1) "" else "s"} to reorder",
                        style = G.text(12, color = G.p.muted),
                    )
                    Spacer(Modifier.height(8.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        val allSel = selCount == rows.size
                        GButton(if (allSel) "Clear" else "Select all", small = true) {
                            rows.forEach { r -> selected["$sid:${r.optInt("item_id")}"] = !allSel }
                        }
                        if (selCount > 0) {
                            GButton("Raise purchase request ($selCount)", small = true, primary = true, icon = Icons.Outlined.ShoppingCart) {
                                val chosen = rows.filter { selected["$sid:${it.optInt("item_id")}"] == true }
                                if (chosen.isNotEmpty()) onOpenPr(sid, sname, chosen)
                            }
                        }
                    }
                    Spacer(Modifier.height(10.dp))
                    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        rows.forEach { r ->
                            val k = "$sid:${r.optInt("item_id")}"
                            val checked = selected[k] == true
                            val daysLeft = r.storesOptDouble("days_left")
                            val onOrder = storesStrList(r.optJSONArray("on_order"))
                            Column(
                                Modifier
                                    .fillMaxWidth()
                                    .clip(RoundedCornerShape(12.dp))
                                    .background(if (checked) G.p.accent.copy(alpha = .08f) else G.p.bg)
                                    .border(1.dp, if (checked) G.p.accent else G.p.line, RoundedCornerShape(12.dp))
                                    .padding(10.dp),
                                verticalArrangement = Arrangement.spacedBy(6.dp),
                            ) {
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    Checkbox(checked = checked, onCheckedChange = { selected[k] = it })
                                    Column(Modifier.weight(1f).clickable { onOpenItem(r.optInt("item_id")) }) {
                                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                            Text(r.storesStr("name"), style = G.text(14, FontWeight.SemiBold, G.p.text), modifier = Modifier.weight(1f, fill = false))
                                            if (r.optBoolean("critical")) GBadge("Critical", Tone.Crit)
                                        }
                                        val sub = listOfNotNull(
                                            r.storesStr("sku").takeIf { it.isNotBlank() },
                                            "Stock: ${storesFmtQty(r.optDouble("qty"))} / min ${storesFmtQty(r.optDouble("min_qty"))} ${r.storesStr("unit")}",
                                            daysLeft?.let { "~${storesFmtQty(it)} d left" } ?: "No 90d usage",
                                            r.storesStr("supplier").takeIf { it.isNotBlank() },
                                        ).joinToString(" · ")
                                        Text(sub, style = G.text(12, color = G.p.muted))
                                        if (onOrder.isNotEmpty()) {
                                            Text("On order: ${onOrder.joinToString(", ")}", style = G.text(12, FontWeight.Medium, G.p.ink))
                                        }
                                    }
                                }
                                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                    Text("Order (${r.storesStr("unit")})", style = G.text(12, FontWeight.SemiBold, G.p.muted))
                                    GField(
                                        "",
                                        qtyMap[k] ?: r.optDouble("suggest").toString(),
                                        { qtyMap[k] = it },
                                        modifier = Modifier.width(110.dp),
                                    )
                                }
                            }
                        }
                    }
                }
            }
        }
        item { Spacer(Modifier.height(80.dp)) }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun StoresCountsTab(
    openCount: JSONObject?,
    countLoading: Boolean,
    countSaveState: String,
    countsList: List<JSONObject>,
    countsLoading: Boolean,
    mineStores: List<JSONObject>,
    categories: List<String>,
    countStoreId: Int,
    onCountStoreId: (Int) -> Unit,
    countCategory: String,
    onCountCategory: (String) -> Unit,
    startingCount: Boolean,
    onStartCount: () -> Unit,
    onSelectCount: (Int) -> Unit,
    onBackToCounts: () -> Unit,
    onUpdateLine: (itemId: Int, raw: String) -> Unit,
    onAskClose: (String) -> Unit,
) {
    if (openCount != null) {
        val status = openCount.storesStr("status")
        val lines = openCount.optJSONArray("lines")?.objs().orEmpty()
        val total = openCount.optInt("lines_total")
        val counted = openCount.optInt("lines_counted")
        val pct = if (total > 0) (counted.toFloat() / total.toFloat()).coerceIn(0f, 1f) else 0f

        LazyColumn(
            Modifier.fillMaxSize(),
            contentPadding = PaddingValues(14.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            item {
                GCard(Modifier.fillMaxWidth()) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        GButton("All counts", small = true, icon = Icons.AutoMirrored.Outlined.ArrowBack, onClick = onBackToCounts)
                        Spacer(Modifier.weight(1f))
                        GBadge(status, storesCountTone(status))
                        if (status == "open" && countSaveState.isNotBlank()) {
                            Text(
                                when (countSaveState) {
                                    "saving" -> "Saving…"
                                    "saved" -> "Saved"
                                    else -> "Save error"
                                },
                                style = G.text(12, color = if (countSaveState == "err") toneColor(Tone.Crit) else G.p.muted),
                            )
                        }
                    }
                    Spacer(Modifier.height(10.dp))
                    Text("Count #${openCount.optInt("id")} · ${openCount.storesStr("store")}", style = G.text(17, FontWeight.Bold, G.p.text))
                    Text(
                        "${openCount.storesStr("scope").ifBlank { "All categories" }} · Started by ${openCount.storesStr("created_by")} on ${storesFmtDt(openCount.storesStr("created_at"))}",
                        style = G.text(12, color = G.p.muted),
                    )
                    Spacer(Modifier.height(10.dp))
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                        Text("Counted $counted of $total items", style = G.text(13, FontWeight.Medium, G.p.text))
                        Text("${(pct * 100).toInt()}%", style = G.num(13, FontWeight.Bold, G.p.text))
                    }
                    Spacer(Modifier.height(6.dp))
                    LinearProgressIndicator(
                        progress = { pct },
                        modifier = Modifier.fillMaxWidth().height(8.dp).clip(CircleShape),
                        color = G.p.accent,
                        trackColor = G.p.line,
                    )
                    if (status == "open") {
                        Spacer(Modifier.height(12.dp))
                        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            GButton("Close and post differences", small = true, primary = true, icon = Icons.Outlined.Check) { onAskClose("close") }
                            GButton("Cancel count", small = true, icon = Icons.Outlined.Close) { onAskClose("cancel") }
                        }
                    }
                }
            }

            if (countLoading) {
                item { GSkeleton(4) }
            } else if (lines.isEmpty()) {
                item { GEmpty("No items in this count scope.") }
            } else {
                items(lines, key = { it.optInt("item_id") }) { ln ->
                    val iid = ln.optInt("item_id")
                    val bin = ln.storesStr("bin")
                    val unit = ln.storesStr("unit")
                    val exp = ln.optDouble("expected", 0.0)
                    val cnt = ln.storesOptDouble("counted")
                    val diff = ln.storesOptDouble("diff")
                    GCard(Modifier.fillMaxWidth(), padding = PaddingValues(horizontal = 14.dp, vertical = 12.dp)) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                    if (bin.isNotBlank()) GBadge("Bin $bin", Tone.Info)
                                    Text(ln.storesStr("name"), style = G.text(14, FontWeight.SemiBold, G.p.text))
                                }
                                Text("${ln.storesStr("sku")} · Expected: ${storesFmtQty(exp)} $unit", style = G.text(12, color = G.p.muted))
                                if (diff != null) {
                                    val dStr = if (diff > 0) "+${storesFmtQty(diff)}" else storesFmtQty(diff)
                                    Text(
                                        "Diff: $dStr $unit",
                                        style = G.text(12, FontWeight.Bold, toneColor(if (diff < 0) Tone.Crit else Tone.Ok)),
                                    )
                                }
                            }
                            Spacer(Modifier.width(10.dp))
                            Column(horizontalAlignment = Alignment.End) {
                                if (status == "open") {
                                    val initial = cnt?.let { if (it % 1.0 == 0.0) it.toInt().toString() else it.toString() } ?: ""
                                    var text by remember(iid, initial) { mutableStateOf(initial) }
                                    GField(
                                        "",
                                        text,
                                        {
                                            text = it
                                            onUpdateLine(iid, it)
                                        },
                                        "—",
                                        modifier = Modifier.width(88.dp),
                                    )
                                } else {
                                    Text(cnt?.let { storesFmtQty(it) } ?: "—", style = G.num(15, FontWeight.Bold, G.p.text))
                                }
                                Text(unit, style = G.text(11, color = G.p.muted))
                            }
                        }
                    }
                }
            }
            item { Spacer(Modifier.height(80.dp)) }
        }
        return
    }

    LazyColumn(
        Modifier.fillMaxSize(),
        contentPadding = PaddingValues(14.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        if (mineStores.isNotEmpty()) {
            item {
                GSection("Start stock count") {
                    GFaint("Snapshot expected quantities and count by bin")
                    Spacer(Modifier.height(10.dp))
                    GChoice(
                        "Store",
                        mineStores.map { it.optInt("id").toString() to "${it.storesStr("name")} (${it.storesStr("code")})" },
                        countStoreId.toString(),
                    ) { v -> v.toIntOrNull()?.let(onCountStoreId) }
                    Spacer(Modifier.height(10.dp))
                    GChoice(
                        "Category (optional)",
                        listOf("" to "All categories") + categories.map { it to it },
                        countCategory,
                        onCountCategory,
                    )
                    Spacer(Modifier.height(12.dp))
                    GButton(if (startingCount) "Starting…" else "Start count", primary = true, icon = Icons.Outlined.FactCheck, onClick = onStartCount)
                }
            }
        }

        item {
            GSection("Stock counts", countsList.size) {
                when {
                    countsLoading && countsList.isEmpty() -> GSkeleton(3)
                    countsList.isEmpty() -> GFaint("No stock counts yet.")
                    else -> countsList.forEach { c ->
                        val st = c.storesStr("status")
                        val scopeTxt = c.storesStr("scope").ifBlank { "All categories" }
                        GRow(
                            title = "Count #${c.optInt("id")} · ${c.storesStr("store")}",
                            sub = "$scopeTxt · By ${c.storesStr("created_by")} · ${storesFmtDt(c.storesStr("created_at"))}",
                            onClick = { onSelectCount(c.optInt("id")) },
                            trailing = {
                                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                    GBadge(st, storesCountTone(st))
                                    Text("${c.optInt("lines_counted")}/${c.optInt("lines_total")}", style = G.num(12, FontWeight.Bold, G.p.text))
                                }
                            },
                        )
                    }
                }
            }
        }
        item { Spacer(Modifier.height(80.dp)) }
    }
}

@Composable
private fun StoresMovesTab(
    mvStore: String,
    onMvStore: (String) -> Unit,
    mvKind: String,
    onMvKind: (String) -> Unit,
    mvDays: String,
    onMvDays: (String) -> Unit,
    mvRef: String,
    onMvRef: (String) -> Unit,
    mineStores: List<JSONObject>,
    kindsObj: JSONObject,
    rows: List<JSONObject>,
    loading: Boolean,
    onOpenItem: (Int) -> Unit,
) {
    var filterDlg by remember { mutableStateOf(false) }

    LazyColumn(
        Modifier.fillMaxSize(),
        contentPadding = PaddingValues(14.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        item {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                GSearch(mvRef, onMvRef, "Filter by reference…", Modifier.fillMaxWidth())
                Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    val storeName = mineStores.firstOrNull { it.optInt("id").toString() == mvStore }?.storesStr("code") ?: "All my stores"
                    val kindName = if (mvKind.isBlank()) "All types" else kindsObj.storesStr(mvKind, mvKind)
                    val daysName = STORES_DAY_FILTERS.firstOrNull { it.first == mvDays }?.second ?: "Last $mvDays days"
                    GButton("$storeName · $kindName · $daysName", small = true, icon = Icons.Outlined.FilterList) { filterDlg = true }
                }
            }
        }

        if (loading && rows.isEmpty()) {
            item { GSkeleton(4) }
        } else if (rows.isEmpty()) {
            item { GEmpty("No movements found for this filter.") }
        } else {
            items(rows, key = { it.optInt("id") }) { m ->
                val qty = m.optDouble("qty", 0.0)
                val unit = m.storesStr("unit")
                val kind = m.storesStr("kind")
                val sub = listOfNotNull(
                    m.storesStr("sku").takeIf { it.isNotBlank() },
                    m.storesStr("store").takeIf { it.isNotBlank() },
                    storesFmtDt(m.storesStr("at")),
                    m.storesStr("ref").takeIf { it.isNotBlank() }?.let { "Ref: $it" },
                    m.storesStr("person").takeIf { it.isNotBlank() }?.let { "Person: $it" },
                    m.storesStr("by").takeIf { it.isNotBlank() }?.let { "by $it" },
                    m.storesStr("note").takeIf { it.isNotBlank() },
                ).joinToString(" · ")
                GCard(Modifier.fillMaxWidth(), padding = PaddingValues(horizontal = 14.dp, vertical = 12.dp), onClick = { onOpenItem(m.optInt("item_id")) }) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                GBadge(m.storesStr("kind_label", kind), storesMoveTone(kind))
                                Text(m.storesStr("item"), style = G.text(14, FontWeight.SemiBold, G.p.text), modifier = Modifier.weight(1f, fill = false), maxLines = 2, overflow = TextOverflow.Ellipsis)
                            }
                            Text(sub, style = G.text(12, color = G.p.muted), maxLines = 3, overflow = TextOverflow.Ellipsis)
                        }
                        Spacer(Modifier.width(10.dp))
                        Column(horizontalAlignment = Alignment.End) {
                            val qStr = if (qty > 0) "+${storesFmtQty(qty)}" else storesFmtQty(qty)
                            Text("$qStr $unit", style = G.num(14, FontWeight.Bold, toneColor(if (qty >= 0) Tone.Ok else Tone.Crit)))
                            Text("bal ${storesFmtQty(m.optDouble("balance"))} $unit", style = G.text(11, color = G.p.muted))
                        }
                    }
                }
            }
        }
        item { Spacer(Modifier.height(80.dp)) }
    }

    if (filterDlg) {
        GDialog("Filter movements", { filterDlg = false }, footer = {
            GButton("Done", primary = true) { filterDlg = false }
        }) {
            GChoice(
                "Store",
                listOf("" to "All my stores") + mineStores.map { it.optInt("id").toString() to "${it.storesStr("name")} (${it.storesStr("code")})" },
                mvStore,
                onMvStore,
            )
            val kindOpts = listOf("" to "All types") + kindsObj.keys().asSequence().map { k -> k to kindsObj.storesStr(k, k) }.toList()
            GChoice("Movement type", kindOpts, mvKind, onMvKind)
            GChoice("Period", STORES_DAY_FILTERS, mvDays, onMvDays)
        }
    }
}

@Composable
private fun StoresAdminTab(stores: List<JSONObject>, onNewStore: () -> Unit, onEditStore: (JSONObject) -> Unit) {
    LazyColumn(
        Modifier.fillMaxSize(),
        contentPadding = PaddingValues(14.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        item {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
                GFaint("${stores.size} store${if (stores.size == 1) "" else "s"}")
                GButton("New store", small = true, primary = true, icon = Icons.Outlined.Add, onClick = onNewStore)
            }
        }
        if (stores.isEmpty()) {
            item { GEmpty("No stores yet. Tap “New store” to add one.") }
        } else {
            items(stores, key = { it.optInt("id") }) { s ->
                val keepers = storesStrList(s.optJSONArray("keepers"))
                val active = s.optBoolean("active", true)
                val site = s.storesStr("site")
                val notes = s.storesStr("notes")
                val sub = listOfNotNull(
                    site.takeIf { it.isNotBlank() }?.let { "Site: $it" },
                    "Keepers: ${if (keepers.isNotEmpty()) keepers.joinToString(", ") else "Admins only"}",
                    notes.takeIf { it.isNotBlank() },
                ).joinToString(" · ")
                GCard(Modifier.fillMaxWidth(), padding = PaddingValues(horizontal = 14.dp, vertical = 12.dp), onClick = { onEditStore(s) }) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                Text(s.storesStr("name"), style = G.text(14, FontWeight.SemiBold, G.p.text), modifier = Modifier.weight(1f, fill = false))
                                GBadge(s.storesStr("code"), Tone.Info)
                                GBadge(if (active) "Active" else "Inactive", if (active) Tone.Ok else Tone.Neutral)
                            }
                            Text(sub, style = G.text(12, color = G.p.muted))
                        }
                        Spacer(Modifier.width(8.dp))
                        Icon(Icons.Outlined.Edit, "Edit", tint = G.p.muted, modifier = Modifier.size(18.dp))
                    }
                }
            }
        }
        item { Spacer(Modifier.height(80.dp)) }
    }
}

@Composable
private fun StoresMyTab(refreshKey: Int, onOpenItem: (Int) -> Unit) {
    val res = rememberLoad(refreshKey) { Net.getObj("/app/api/stock/my") }
    val moves = res.value?.optJSONArray("moves")?.objs().orEmpty()
    LazyColumn(
        Modifier.fillMaxSize(),
        contentPadding = PaddingValues(14.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        when {
            res.value == null && res.error != null -> item { GError(res.error, res.reload) }
            res.value == null -> item { GSkeleton(4) }
            moves.isEmpty() -> item { GEmpty("Nothing has been issued to you from stores yet.") }
            else -> items(moves, key = { it.optInt("id") }) { m ->
                val kind = m.storesStr("kind")
                val qty = abs(m.optDouble("qty", 0.0))
                val unit = m.storesStr("unit")
                val sub = listOfNotNull(
                    m.storesStr("sku").takeIf { it.isNotBlank() },
                    m.storesStr("store").takeIf { it.isNotBlank() },
                    storesFmtDt(m.storesStr("at")),
                    m.storesStr("ref").takeIf { it.isNotBlank() }?.let { "Ref: $it" },
                    m.storesStr("note").takeIf { it.isNotBlank() },
                ).joinToString(" · ")
                GCard(Modifier.fillMaxWidth(), padding = PaddingValues(horizontal = 14.dp, vertical = 12.dp), onClick = { onOpenItem(m.optInt("item_id")) }) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                Text(m.storesStr("item"), style = G.text(14, FontWeight.SemiBold, G.p.text), modifier = Modifier.weight(1f, fill = false))
                                GBadge(m.storesStr("kind_label", kind), storesMoveTone(kind))
                            }
                            Text(sub, style = G.text(12, color = G.p.muted))
                        }
                        Spacer(Modifier.width(10.dp))
                        Column(horizontalAlignment = Alignment.End) {
                            Text(
                                "${storesFmtQty(qty)} $unit",
                                style = G.num(14, FontWeight.Bold, if (kind == "return") toneColor(Tone.Ok) else G.p.text),
                            )
                            Text("by ${m.storesStr("by")}", style = G.text(11, color = G.p.muted))
                        }
                    }
                }
            }
        }
        item { Spacer(Modifier.height(80.dp)) }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun StoresItemDetailDialog(
    detail: JSONObject?,
    loading: Boolean,
    stores: List<JSONObject>,
    isAdmin: Boolean,
    onEdit: (JSONObject) -> Unit,
    onSaveLevel: (storeId: Int, bin: String, minQty: String) -> Unit,
    onDismiss: () -> Unit,
) {
    GDialog(
        title = detail?.storesStr("name") ?: "Item details",
        onDismiss = onDismiss,
        footer = {
            if (isAdmin && detail != null) GButton("Edit item", icon = Icons.Outlined.Edit) { onEdit(detail) }
            GButton("Close", primary = true, onClick = onDismiss)
        },
    ) {
        if (loading || detail == null) {
            GSkeleton(3)
        } else {
            val sku = detail.storesStr("sku")
            val unit = detail.storesStr("unit")
            val cat = detail.storesStr("category")
            Text("$sku · $cat · $unit", style = G.text(12, FontWeight.Medium, G.p.muted))
            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                if (detail.optBoolean("critical")) GBadge("Critical", Tone.Crit)
                if (detail.optBoolean("low")) GBadge("Low stock", Tone.Warn)
                if (detail.optBoolean("archived")) GBadge("Archived", Tone.Neutral)
                detail.storesStr("barcode").takeIf { it.isNotBlank() }?.let { GBadge("Barcode: $it", Tone.Info) }
                detail.storesStr("supplier").takeIf { it.isNotBlank() }?.let { GBadge("Supplier: $it", Tone.Neutral) }
            }

            val cover = detail.storesOptDouble("cover_days")
            val unitCost = detail.storesOptDouble("unit_cost")
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                GTile("Total stock", "${storesFmtQty(detail.optDouble("total"))} $unit", "Default min ${storesFmtQty(detail.optDouble("min_qty"))}", Modifier.weight(1f))
                GTile("Used (90d)", storesFmtQty(detail.optDouble("used_90d")), "~${storesFmtQty(detail.optDouble("per_month"))} / mo", Modifier.weight(1f))
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                GTile("Stock cover", cover?.let { "${storesFmtQty(it)}d" } ?: "—", "At 90d issue rate", Modifier.weight(1f))
                if (unitCost != null) {
                    GTile(
                        "Value",
                        storesFmtMoney(detail.optDouble("value", 0.0)),
                        "${storesFmtMoney(unitCost)} ${detail.storesStr("currency", "AED").ifBlank { "AED" }} / $unit",
                        Modifier.weight(1f),
                    )
                }
            }

            detail.storesStr("notes").takeIf { it.isNotBlank() }?.let { GFaint(it) }

            Text("Stock by store", style = G.text(14, FontWeight.SemiBold, G.p.text))
            val levels = detail.optJSONArray("levels")?.objs().orEmpty()
            val shownStores = stores.filter { s -> s.optBoolean("mine") || levels.any { l -> l.optInt("store_id") == s.optInt("id") } }
            if (shownStores.isEmpty()) {
                GFaint("No stores configured.")
            } else {
                shownStores.forEach { s ->
                    val sid = s.optInt("id")
                    val lv = levels.firstOrNull { it.optInt("store_id") == sid }
                    val qty = lv?.optDouble("qty", 0.0) ?: 0.0
                    val mine = s.optBoolean("mine")
                    Column(
                        Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(G.p.bg).border(1.dp, G.p.line, RoundedCornerShape(12.dp)).padding(10.dp),
                        verticalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            Text(s.storesStr("name"), style = G.text(13, FontWeight.SemiBold, G.p.text))
                            if (lv?.optBoolean("low") == true) GBadge("Low", Tone.Warn)
                        }
                        val minStr = lv?.let { storesFmtQty(it.optDouble("min_qty")) } ?: storesFmtQty(detail.optDouble("min_qty"))
                        val extra = if (!mine) {
                            listOfNotNull(
                                lv?.storesStr("bin")?.takeIf { it.isNotBlank() }?.let { "Bin $it" },
                                lv?.let { "Min $minStr" },
                            ).joinToString(" · ")
                        } else ""
                        Text("Qty: ${storesFmtQty(qty)} $unit" + (if (extra.isNotBlank()) " · $extra" else ""), style = G.text(12, color = G.p.muted))
                        if (mine) {
                            var bin by remember(detail.optInt("id"), sid) { mutableStateOf(lv?.storesStr("bin") ?: "") }
                            var minQty by remember(detail.optInt("id"), sid) {
                                val m = lv?.optDouble("min_qty") ?: detail.optDouble("min_qty", 0.0)
                                mutableStateOf(if (m % 1.0 == 0.0) m.toInt().toString() else m.toString())
                            }
                            Row(verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                GField("Bin", bin, { bin = it }, "Bin", modifier = Modifier.weight(1f))
                                GField("Min", minQty, { minQty = it }, "Min", modifier = Modifier.width(80.dp))
                                GButton("Save", small = true) { onSaveLevel(sid, bin, minQty) }
                            }
                        }
                    }
                }
            }

            Text("Recent movements", style = G.text(14, FontWeight.SemiBold, G.p.text))
            val moves = detail.optJSONArray("moves")?.objs().orEmpty()
            if (moves.isEmpty()) {
                GFaint("No movements recorded yet.")
            } else {
                moves.forEach { m ->
                    val q = m.optDouble("qty", 0.0)
                    val kind = m.storesStr("kind")
                    val sub = listOfNotNull(
                        storesFmtDt(m.storesStr("at")),
                        "by ${m.storesStr("by")}",
                        m.storesStr("person").takeIf { it.isNotBlank() },
                        m.storesStr("ref").takeIf { it.isNotBlank() },
                        m.storesStr("note").takeIf { it.isNotBlank() },
                    ).joinToString(" · ")
                    Row(
                        Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).background(G.p.bg).padding(8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Column(Modifier.weight(1f)) {
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                GBadge(m.storesStr("kind_label", kind), storesMoveTone(kind))
                                Text(m.storesStr("store"), style = G.text(12, FontWeight.SemiBold, G.p.text))
                            }
                            Spacer(Modifier.height(2.dp))
                            Text(sub, style = G.text(11, color = G.p.muted))
                        }
                        Column(horizontalAlignment = Alignment.End) {
                            Text(
                                "${if (q > 0) "+${storesFmtQty(q)}" else storesFmtQty(q)} $unit",
                                style = G.num(12, FontWeight.Bold, toneColor(if (q >= 0) Tone.Ok else Tone.Crit)),
                            )
                            Text("bal ${storesFmtQty(m.optDouble("balance"))}", style = G.text(10, color = G.p.muted))
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun StoresItemFormDialog(
    existing: JSONObject?,
    divs: List<Pair<String, String>>,
    categories: List<String>,
    units: List<String>,
    onDismiss: () -> Unit,
    onSaved: (Int) -> Unit,
) {
    val scope = rememberCoroutineScope()
    val isEdit = existing != null
    var name by remember(existing) { mutableStateOf(existing?.storesStr("name") ?: "") }
    var division by remember(existing) { mutableStateOf(existing?.storesStr("division").orEmpty().ifBlank { divs.singleOrNull()?.first.orEmpty() }) }
    var sku by remember(existing) { mutableStateOf(existing?.storesStr("sku") ?: "") }
    var category by remember(existing) { mutableStateOf(existing?.storesStr("category").orEmpty().ifBlank { categories.first() }) }
    var unit by remember(existing) { mutableStateOf(existing?.storesStr("unit").orEmpty().ifBlank { units.first() }) }
    var barcode by remember(existing) { mutableStateOf(existing?.storesStr("barcode") ?: "") }
    var supplier by remember(existing) { mutableStateOf(existing?.storesStr("supplier") ?: "") }
    var minQty by remember(existing) { mutableStateOf(existing?.optDouble("min_qty", 0.0)?.let { if (it % 1.0 == 0.0) it.toInt().toString() else it.toString() } ?: "0") }
    var reorderQty by remember(existing) { mutableStateOf(existing?.optDouble("reorder_qty", 0.0)?.let { if (it % 1.0 == 0.0) it.toInt().toString() else it.toString() } ?: "0") }
    var unitCost by remember(existing) { mutableStateOf(existing?.optDouble("unit_cost", 0.0)?.let { if (it % 1.0 == 0.0) it.toInt().toString() else it.toString() } ?: "0") }
    var currency by remember(existing) { mutableStateOf(existing?.storesStr("currency", "AED").orEmpty().ifBlank { "AED" }) }
    var critical by remember(existing) { mutableStateOf(existing?.optBoolean("critical") == true) }
    var archived by remember(existing) { mutableStateOf(existing?.optBoolean("archived") == true) }
    var notes by remember(existing) { mutableStateOf(existing?.storesStr("notes") ?: "") }
    var busy by remember { mutableStateOf(false) }

    GDialog(if (isEdit) "Edit catalogue item" else "New catalogue item", onDismiss, footer = {
        GButton("Cancel", onClick = onDismiss)
        GButton(if (busy) "Saving…" else "Save item", primary = true) {
            if (name.trim().isEmpty() || busy) return@GButton
            if (division.isEmpty()) {
                GToast.show("Choose the division this belongs to.")
                return@GButton
            }
            val cur = currency.trim().uppercase()
            if (!Regex("^[A-Z]{3}$").matches(cur)) {
                GToast.show("Currency must be a 3-letter code (e.g. AED).")
                return@GButton
            }
            busy = true
            scope.launch {
                val body = JSONObject()
                    .put("id", existing?.optInt("id") ?: JSONObject.NULL)
                    .put("division", division)
                    .put("sku", sku.trim())
                    .put("name", name.trim())
                    .put("category", category)
                    .put("unit", unit)
                    .put("barcode", barcode.trim())
                    .put("min_qty", (minQty.trim().toDoubleOrNull() ?: 0.0).coerceAtLeast(0.0))
                    .put("reorder_qty", (reorderQty.trim().toDoubleOrNull() ?: 0.0).coerceAtLeast(0.0))
                    .put("unit_cost", (unitCost.trim().toDoubleOrNull() ?: 0.0).coerceAtLeast(0.0))
                    .put("currency", cur)
                    .put("supplier", supplier.trim())
                    .put("critical", critical)
                    .put("archived", archived)
                    .put("notes", notes)
                runCatching { Net.put("/app/api/stock/items", body) }
                    .onSuccess { res ->
                        GToast.show("Saved ${res.storesStr("sku")}")
                        onSaved(res.optInt("id"))
                    }
                    .onFailure {
                        GToast.show(it.message ?: "Failed to save item")
                        busy = false
                    }
            }
        }
    }) {
        if (divs.size > 1) GChoice("Division *", divs, division) { division = it }
        GField("Name *", name, { name = it.take(256) })
        GField("SKU (auto if blank)", sku, { sku = it.take(48) }, "Auto-generated")
        GChoice("Category", categories.map { it to it }, category) { category = it }
        GChoice("Unit", units.map { it to it }, unit) { unit = it }
        GField("Barcode", barcode, { barcode = it.take(64) })
        GField("Supplier", supplier, { supplier = it.take(200) })
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            GField("Min qty", minQty, { minQty = it }, modifier = Modifier.weight(1f))
            GField("Reorder qty", reorderQty, { reorderQty = it }, modifier = Modifier.weight(1f))
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            GField("Unit cost", unitCost, { unitCost = it }, modifier = Modifier.weight(1f))
            GField("Currency", currency, { currency = it.uppercase().take(3) }, modifier = Modifier.weight(1f))
        }
        GChoice("", STORES_CURRENCIES.map { it to it }, currency) { currency = it }
        GSwitch("Critical item (production stops without it)", critical) { critical = it }
        if (isEdit) GSwitch("Archived", archived) { archived = it }
        GField("Notes", notes, { notes = it.take(4000) }, lines = 3)
    }
}

@Composable
private fun StoresCsvImportDialog(
    stores: List<JSONObject>,
    divs: List<Pair<String, String>>,
    categories: List<String>,
    onDismiss: () -> Unit,
    onImported: () -> Unit,
) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var csvText by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var result by remember { mutableStateOf<Pair<Int, List<String>>?>(null) }

    val pick = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { u: Uri? ->
        if (u == null) return@rememberLauncherForActivityResult
        scope.launch {
            runCatching {
                withContext(Dispatchers.IO) {
                    val name = ctx.contentResolver.query(u, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)
                        ?.use { c -> if (c.moveToFirst()) c.getString(0) else null } ?: "import.csv"
                    val bytes = ctx.contentResolver.openInputStream(u)!!.use { it.readBytes() }
                    require(bytes.size <= 4 * 1024 * 1024) { "CSV file is too large (max 4 MB)." }
                    name to bytes.toString(Charsets.UTF_8)
                }
            }.onSuccess { (nm, text) ->
                csvText = text
                GToast.show("Loaded $nm")
            }.onFailure { GToast.show(it.message ?: "Could not read CSV file.") }
        }
    }

    GDialog("Import items (CSV)", onDismiss, footer = {
        GButton("Template", small = true, icon = Icons.Outlined.Download) {
            val baseCols = listOf("division", "sku", "name", "category", "unit", "barcode", "min_qty", "reorder_qty", "unit_cost", "currency", "supplier", "critical")
            val storeCols = stores.map { "qty_${it.storesStr("code")}" }
            val cat = if ("PPE" in categories) "PPE" else categories.firstOrNull() ?: "Other"
            val sample = listOf(divs.firstOrNull()?.first ?: "", "", "Safety Helmet White", cat, "pcs", "", "10", "20", "25", "USD", "Safety Co", "no") + stores.map { "0" }
            val csv = (baseCols + storeCols).joinToString(",") + "\n" + sample.joinToString(",") + "\n"
            val b64 = Base64.encodeToString(csv.toByteArray(Charsets.UTF_8), Base64.NO_WRAP)
            Downloads.save(ctx, "stock_import_template.csv", "text/csv", b64)?.let { GToast.show(it) }
        }
        GButton("Close", onClick = onDismiss)
        GButton(if (busy) "Importing…" else "Import CSV", primary = true) {
            if (csvText.trim().isEmpty() || busy) return@GButton
            busy = true
            result = null
            scope.launch {
                runCatching { Net.post("/app/api/stock/items/import", JSONObject().put("csv", csvText).put("division", divs.singleOrNull()?.first.orEmpty())) }
                    .onSuccess { res ->
                        val ok = res.optInt("ok")
                        val errs = storesStrList(res.optJSONArray("errors"))
                        result = ok to errs
                        if (ok > 0) {
                            GToast.show("Imported $ok item${if (ok == 1) "" else "s"}")
                            onImported()
                        }
                    }
                    .onFailure { GToast.show(it.message ?: "Import failed") }
                busy = false
            }
        }
    }) {
        val storeColsHint = if (stores.isNotEmpty()) " plus opening stock ${stores.joinToString(", ") { "qty_${it.storesStr("code")}" }}" else ""
        GFaint("Columns: sku,name,category,unit,barcode,min_qty,reorder_qty,unit_cost,currency,supplier,critical$storeColsHint.")
        GButton("Choose .csv file", small = true, icon = Icons.Outlined.UploadFile) { pick.launch("text/*") }
        GField("CSV content", csvText, { csvText = it }, "sku,name,category,unit,barcode,min_qty,reorder_qty,unit_cost,currency,supplier,critical", lines = 6)
        result?.let { (ok, errs) ->
            GBadge("Imported $ok item${if (ok == 1) "" else "s"} · ${errs.size} error${if (errs.size == 1) "" else "s"}", if (errs.isEmpty()) Tone.Ok else Tone.Warn)
            errs.forEach { er -> Text(er, style = G.text(12, color = toneColor(Tone.Crit))) }
        }
    }
}

@Composable
private fun StoresMovePickerDialog(storeId: Int, onPick: (JSONObject) -> Unit, onDismiss: () -> Unit) {
    var q by remember { mutableStateOf("") }
    var hits by remember { mutableStateOf<List<JSONObject>>(emptyList()) }
    var loading by remember { mutableStateOf(false) }

    LaunchedEffect(q, storeId) {
        loading = true
        if (q.isNotBlank()) delay(160)
        runCatching {
            val qs = buildList {
                if (q.trim().isNotEmpty()) add("q=${storesEnc(q.trim())}")
                if (storeId > 0) add("store=$storeId")
            }.joinToString("&")
            Net.getObj(if (qs.isEmpty()) "/app/api/stock/items" else "/app/api/stock/items?$qs")
        }.onSuccess { hits = it.optJSONArray("items")?.objs().orEmpty() }
            .onFailure { hits = emptyList() }
        loading = false
    }

    GDialog("Add item to movement", onDismiss, footer = {
        GButton("Close", onClick = onDismiss)
    }) {
        GSearch(q, { q = it }, "Search by item name, SKU or barcode…", Modifier.fillMaxWidth())
        when {
            loading && hits.isEmpty() -> GFaint("Loading…")
            hits.isEmpty() -> GFaint("No matching items.")
            else -> hits.take(40).forEach { it ->
                val lv = it.optJSONArray("levels")?.objs().orEmpty().firstOrNull { l -> l.optInt("store_id") == storeId }
                val qty = lv?.optDouble("qty", 0.0) ?: 0.0
                val bin = lv?.storesStr("bin").orEmpty()
                val sub = listOfNotNull(
                    it.storesStr("sku").takeIf { s -> s.isNotBlank() },
                    it.storesStr("category").takeIf { s -> s.isNotBlank() },
                    bin.takeIf { b -> b.isNotBlank() }?.let { b -> "Bin $b" },
                ).joinToString(" · ")
                GRow(
                    title = it.storesStr("name"),
                    sub = sub,
                    onClick = { onPick(it) },
                    trailing = {
                        GBadge(
                            if (qty > 0) "${storesFmtQty(qty)} ${it.storesStr("unit")}" else "0 in store",
                            if (qty > 0) Tone.Ok else Tone.Neutral,
                        )
                    },
                )
            }
        }
    }
}

@Composable
private fun StoresPrDialog(
    storeId: Int,
    storeName: String,
    rows: List<JSONObject>,
    qtyMap: Map<String, String>,
    onDismiss: () -> Unit,
    onCreated: (Int) -> Unit,
) {
    val scope = rememberCoroutineScope()
    var neededBy by remember { mutableStateOf(LocalDate.now().plusDays(7).toString()) }
    var supplier by remember { mutableStateOf(rows.firstOrNull { it.storesStr("supplier").isNotBlank() }?.storesStr("supplier") ?: "") }
    var note by remember { mutableStateOf("Reorder for $storeName") }
    var urgent by remember { mutableStateOf(rows.any { it.optBoolean("critical") }) }
    var busy by remember { mutableStateOf(false) }

    val estTotal = rows.sumOf { r ->
        val q = (qtyMap["$storeId:${r.optInt("item_id")}"]?.toDoubleOrNull() ?: r.optDouble("suggest", 0.0))
        q * r.optDouble("unit_cost", 0.0)
    }
    val cur = rows.firstOrNull()?.storesStr("currency", "AED").orEmpty().ifBlank { "AED" }

    GDialog("Raise purchase request · $storeName", onDismiss, footer = {
        GButton("Cancel", onClick = onDismiss)
        GButton(if (busy) "Creating…" else "Raise purchase request", primary = true) {
            if (busy) return@GButton
            if (!Regex("^\\d{4}-\\d{2}-\\d{2}$").matches(neededBy)) {
                GToast.show("Pick a valid needed-by date.")
                return@GButton
            }
            val linesArr = JSONArray()
            rows.forEach { r ->
                val q = qtyMap["$storeId:${r.optInt("item_id")}"]?.toDoubleOrNull() ?: r.optDouble("suggest", 0.0)
                if (q > 0.0 && !q.isNaN() && !q.isInfinite()) {
                    linesArr.put(
                        JSONObject()
                            .put("item_id", r.optInt("item_id"))
                            .put("qty", q)
                            .put("unit_cost", r.optDouble("unit_cost", 0.0)),
                    )
                }
            }
            if (linesArr.length() == 0) {
                GToast.show("Quantities must be greater than 0.")
                return@GButton
            }
            busy = true
            scope.launch {
                val body = JSONObject()
                    .put("store_id", storeId)
                    .put("lines", linesArr)
                    .put("needed_by", neededBy)
                    .put("supplier", supplier.trim())
                    .put("note", note.trim())
                    .put("urgent", urgent)
                runCatching { Net.post("/app/api/stock/reorder", body) }
                    .onSuccess { res ->
                        GToast.show("Purchase request ${res.storesStr("ref")} created")
                        onCreated(res.optInt("id"))
                    }
                    .onFailure {
                        GToast.show(it.message ?: "Failed to create purchase request")
                        busy = false
                    }
            }
        }
    }) {
        GFaint("${rows.size} item${if (rows.size == 1) "" else "s"} selected · Est. total ${storesFmtMoney(estTotal)} $cur")
        GDateButton("Needed by *", neededBy, { neededBy = it })
        GField("Supplier", supplier, { supplier = it.take(200) })
        GField("Note", note, { note = it.take(2000) }, lines = 3)
        GSwitch("Urgent", urgent) { urgent = it }
    }
}

@Composable
private fun StoresStoreFormDialog(
    existing: JSONObject?,
    divs: List<Pair<String, String>>,
    sites: List<String>,
    onDismiss: () -> Unit,
    onSaved: () -> Unit,
) {
    val scope = rememberCoroutineScope()
    val isEdit = existing != null
    var division by remember(existing) { mutableStateOf(existing?.storesStr("division").orEmpty().ifBlank { divs.singleOrNull()?.first.orEmpty() }) }
    var code by remember(existing) { mutableStateOf(existing?.storesStr("code") ?: "") }
    var name by remember(existing) { mutableStateOf(existing?.storesStr("name") ?: "") }
    var site by remember(existing) { mutableStateOf(existing?.storesStr("site") ?: sites.firstOrNull().orEmpty()) }
    var keepers by remember(existing) {
        mutableStateOf(
            storesStrList(existing?.optJSONArray("keepers")).map { k -> Hit("user", k, k, "") },
        )
    }
    var active by remember(existing) { mutableStateOf(existing?.optBoolean("active", true) ?: true) }
    var notes by remember(existing) { mutableStateOf(existing?.storesStr("notes") ?: "") }
    var busy by remember { mutableStateOf(false) }

    GDialog(if (isEdit) "Edit store · ${existing?.storesStr("code")}" else "New store", onDismiss, footer = {
        GButton("Cancel", onClick = onDismiss)
        GButton(if (busy) "Saving…" else "Save store", primary = true) {
            if (code.trim().isEmpty() || name.trim().isEmpty() || busy) return@GButton
            if (division.isEmpty()) {
                GToast.show("Choose the division this belongs to.")
                return@GButton
            }
            busy = true
            scope.launch {
                val body = JSONObject()
                    .put("id", existing?.optInt("id") ?: JSONObject.NULL)
                    .put("division", division)
                    .put("code", code.trim().uppercase())
                    .put("name", name.trim())
                    .put("site", site.trim())
                    .put("keepers", JSONArray(keepers.map { it.key.trim().lowercase() }.distinct()))
                    .put("active", active)
                    .put("notes", notes)
                runCatching { Net.put("/app/api/stock/stores", body) }
                    .onSuccess {
                        GToast.show("Store ${code.trim().uppercase()} saved")
                        onSaved()
                    }
                    .onFailure {
                        GToast.show(it.message ?: "Failed to save store")
                        busy = false
                    }
            }
        }
    }) {
        if (divs.size > 1) GChoice("Division *", divs, division) { division = it }
        GField("Code *", code, { code = it.uppercase().take(16) }, "e.g. SHJ-MAIN")
        GChoice("Site", listOf("" to "— Any / None —") + sites.map { it to it }, site) { site = it }
        GField("Store name *", name, { name = it.take(128) }, "e.g. Main Warehouse")
        GPersonPicker("Storekeepers", keepers, { keepers = it }, single = false, placeholder = "Add storekeeper…")
        GSwitch("Active store", active) { active = it }
        GField("Notes", notes, { notes = it.take(2000) }, lines = 3)
    }
}

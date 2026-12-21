package com.nexusgrid.workspace.ui.screens

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.clickable
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.nexusgrid.workspace.data.AuthExpired
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.data.objs
import com.nexusgrid.workspace.ui.NativeNav
import com.nexusgrid.workspace.ui.kit.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import org.json.JSONObject
import java.net.URLEncoder
import kotlin.math.abs

// Native version of Fleet & drivers (frontend/src/pages/Fleet.tsx). Backend: fleet.py (/app/api/fleet/*).
private data class FleetBase(
    val overview: JSONObject,
    val vehicles: List<JSONObject>,
    val drivers: List<JSONObject>,
    val checklist: List<String>,
    val myTrips: List<JSONObject>
)

private suspend fun fleetSafeGet(path: String): JSONObject = try {
    Net.getObj(path)
} catch (e: AuthExpired) {
    throw e
} catch (e: CancellationException) {
    throw e
} catch (_: Exception) {
    JSONObject()
}

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun FleetScreen(n: NativeNav) {
    var tabRefresh by remember { mutableIntStateOf(0) }
    val base = rememberLoad(every = 60_000) {
        coroutineScope {
            val ovD = async { Net.getObj("/app/api/fleet/overview") }
            val vhD = async { fleetSafeGet("/app/api/fleet/vehicles") }
            val drD = async { fleetSafeGet("/app/api/fleet/drivers") }
            val clD = async { fleetSafeGet("/app/api/fleet/checklist") }
            val myD = async { fleetSafeGet("/app/api/fleet/trips?scope=mine") }
            FleetBase(
                overview = ovD.await(),
                vehicles = vhD.await().optJSONArray("items")?.objs().orEmpty(),
                drivers = drD.await().optJSONArray("items")?.objs().orEmpty(),
                checklist = fleetStrList(clD.await().optJSONArray("items")),
                myTrips = myD.await().optJSONArray("items")?.objs().orEmpty()
            )
        }
    }

    var deskTab by remember { mutableStateOf("today") }
    var tripScope by remember { mutableStateOf("upcoming") }
    var vehFilter by remember { mutableStateOf("all") }
    var fuelFilterVeh by remember { mutableStateOf("") }
    var fuelDays by remember { mutableIntStateOf(90) }
    var defectStatus by remember { mutableStateOf("open,in_repair") }
    var selectedVeh by remember { mutableStateOf<JSONObject?>(null) }

    // Modals
    var startTrip by remember { mutableStateOf<JSONObject?>(null) }
    var endTrip by remember { mutableStateOf<JSONObject?>(null) }
    var editTrip by remember { mutableStateOf<Pair<Boolean, JSONObject?>?>(null) }
    var cancelTrip by remember { mutableStateOf<JSONObject?>(null) }
    var editVeh by remember { mutableStateOf<Pair<Boolean, JSONObject?>?>(null) }
    var editDrv by remember { mutableStateOf<Pair<Boolean, JSONObject?>?>(null) }
    var editDef by remember { mutableStateOf<JSONObject?>(null) }

    var nowMs by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(Unit) {
        while (true) {
            delay(30_000)
            nowMs = System.currentTimeMillis()
        }
    }

    val d = base.value
    val ov = d?.overview
    val isAdmin = ov?.optBoolean("admin") == true
    val vehicles = d?.vehicles.orEmpty()
    val drivers = d?.drivers.orEmpty()
    val checklist = d?.checklist.orEmpty()
    val myTrips = d?.myTrips.orEmpty()
    val activeSelectedVeh = selectedVeh?.let { sv -> vehicles.firstOrNull { it.optInt("id") == sv.optInt("id") } ?: sv }

    val tripsData = rememberLoad(key = Triple(isAdmin && deskTab == "trips", tripScope, tabRefresh)) {
        if (!isAdmin || deskTab != "trips") null
        else Net.getObj("/app/api/fleet/trips?scope=$tripScope").optJSONArray("items")?.objs().orEmpty()
    }
    val fuelData = rememberLoad(key = listOf(isAdmin && deskTab == "fuel", fuelFilterVeh, fuelDays, tabRefresh)) {
        if (!isAdmin || deskTab != "fuel") null
        else {
            val q = buildString {
                append("/app/api/fleet/fuel?days=").append(fuelDays)
                if (fuelFilterVeh.isNotBlank()) append("&vehicle_id=").append(URLEncoder.encode(fuelFilterVeh, "UTF-8"))
            }
            Net.getObj(q).optJSONArray("items")?.objs().orEmpty()
        }
    }
    val defectsData = rememberLoad(key = Triple(isAdmin && deskTab == "defects", defectStatus, tabRefresh)) {
        if (!isAdmin || deskTab != "defects") null
        else Net.getObj("/app/api/fleet/defects?status=" + URLEncoder.encode(defectStatus, "UTF-8")).optJSONArray("items")?.objs().orEmpty()
    }

    fun refreshAll() {
        base.reload()
        tabRefresh++
    }

    BackHandler(enabled = activeSelectedVeh != null) { selectedVeh = null }

    if (activeSelectedVeh != null) {
        val v = activeSelectedVeh
        GPage(
            title = v.fleetStr("plate") + (v.fleetStr("name").takeIf { it.isNotBlank() }?.let { " · $it" } ?: ""),
            sub = "${v.fleetStr("kind")} · ${v.optInt("seats", 4)} seats · ${fleetFmtInt(v.fleetIntOrNull("odometer"))} km",
            icon = Icons.Outlined.DirectionsCar,
            colors = G.p.accent to G.p.accent2,
            onBack = { selectedVeh = null },
            actions = {
                GButton("Refresh", small = true, icon = Icons.Outlined.Refresh) { refreshAll() }
            }
        ) {
            FleetVehicleDetailView(v, tabRefresh) { editVeh = true to v }
        }
    } else {
        GPage(
            title = "Fleet & drivers",
            sub = if (isAdmin) "Transport desk — vehicles, drivers, trips, fuel and defects" else "My trips, pre-trip checks, fuel logs and defects",
            icon = Icons.Outlined.DirectionsCar,
            colors = G.p.accent to G.p.accent2,
            onBack = n::back,
            actions = {
                GButton("Refresh", small = true, icon = Icons.Outlined.Refresh) { refreshAll() }
            }
        ) {
            when {
                d == null && base.error != null -> GError(base.error, base.reload)
                d == null -> GSkeleton(5)
                else -> PullToRefreshBox(base.loading, { refreshAll() }, Modifier.fillMaxSize()) {
                    if (!isAdmin) {
                        LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                            item {
                                FleetDriverView(
                                    vehicles = vehicles,
                                    checklist = checklist,
                                    myTrips = myTrips,
                                    tripsLoading = base.loading,
                                    nav = n,
                                    onRefresh = { refreshAll() },
                                    onStartTrip = { startTrip = it },
                                    onEndTrip = { endTrip = it }
                                )
                            }
                            item { Spacer(Modifier.height(80.dp)) }
                        }
                    } else {
                        val unassigned = ov.optInt("unassigned")
                        val openDefects = ov.optInt("open_defects")
                        val drvCount = ov.optInt("drivers", drivers.size)
                        val activeMineCount = myTrips.count { it.fleetStr("status") in setOf("scheduled", "started") }
                        val tabs = listOf(
                            "today" to "Today",
                            "trips" to (if (unassigned > 0) "Trips ($unassigned)" else "Trips"),
                            "vehicles" to "Vehicles (${vehicles.size})",
                            "drivers" to "Drivers ($drvCount)",
                            "fuel" to "Fuel",
                            "defects" to (if (openDefects > 0) "Defects ($openDefects)" else "Defects"),
                            "driver" to (if (activeMineCount > 0) "Driver tools ($activeMineCount)" else "Driver tools")
                        )

                        Column(Modifier.fillMaxSize()) {
                            Box(Modifier.padding(horizontal = 14.dp, vertical = 6.dp)) {
                                GSegmented(tabs, deskTab) { deskTab = it }
                            }
                            LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                                when (deskTab) {
                                    "today" -> {
                                        val byStatus = ov.optJSONObject("by_status") ?: JSONObject()
                                        val avail = byStatus.optInt("available")
                                        val onTrip = byStatus.optInt("on_trip")
                                        val offRoad = byStatus.optInt("off_road")
                                        val totalVeh = ov.optInt("vehicles")
                                        val tripsToday = ov.optJSONArray("trips_today")?.objs().orEmpty()
                                        val expiring = ov.optJSONArray("expiring")?.objs().orEmpty()
                                        val fuelMonth = ov.optJSONArray("fuel_month")?.objs().orEmpty()

                                        item {
                                            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                                    GTile("Available", "$avail", "of $totalVeh vehicles", Modifier.weight(1f), Tone.Ok)
                                                    GTile("On trip", "$onTrip", "active now", Modifier.weight(1f), Tone.Neutral)
                                                }
                                                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                                    GTile("Off road", "$offRoad", "needs repair", Modifier.weight(1f), if (offRoad > 0) Tone.Crit else Tone.Neutral)
                                                    GTile("Drivers", "$drvCount", "active", Modifier.weight(1f), Tone.Neutral)
                                                }
                                                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                                    GTile("Unassigned trips", "$unassigned", "need vehicle/driver", Modifier.weight(1f), if (unassigned > 0) Tone.Warn else Tone.Neutral)
                                                    GTile("Open defects", "$openDefects", "open / in repair", Modifier.weight(1f), if (openDefects > 0) Tone.Crit else Tone.Neutral)
                                                }
                                            }
                                        }

                                        item {
                                            GSection("Today's trips", tripsToday.size) {
                                                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                                                    GButton("New trip", small = true, primary = true, icon = Icons.Outlined.Add) { editTrip = true to null }
                                                }
                                                Spacer(Modifier.height(8.dp))
                                                if (tripsToday.isEmpty()) GFaint("No trips scheduled for today.")
                                                else Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                                                    tripsToday.forEach { t ->
                                                        val st = t.fleetStr("status")
                                                        FleetTripCard(
                                                            t,
                                                            nowMs,
                                                            showReqBy = false,
                                                            onEdit = if (st in setOf("scheduled", "started")) ({ editTrip = true to t }) else null,
                                                            onStart = if (st == "scheduled" && t.optInt("vehicle_id") > 0) ({ startTrip = t }) else null,
                                                            onEnd = if (st == "started") ({ endTrip = t }) else null
                                                        )
                                                    }
                                                }
                                            }
                                        }

                                        item {
                                            GSection("Expiring soon", expiring.size) {
                                                GFaint("Next 30 days & services due")
                                                Spacer(Modifier.height(6.dp))
                                                if (expiring.isEmpty()) GFaint("Nothing expiring in the next 30 days.")
                                                else expiring.forEach { ex ->
                                                    val days = if (ex.isNull("days")) null else ex.optLong("days")
                                                    val until = ex.fleetStr("until")
                                                    val kmLeft = ex.optInt("km_left")
                                                    val badgeText = when {
                                                        days != null && days < 0 -> "${abs(days)}d expired"
                                                        days == 0L -> "Expires today"
                                                        days != null -> "${days}d left"
                                                        kmLeft <= 0 -> "${abs(kmLeft)} km overdue"
                                                        else -> "$kmLeft km left"
                                                    }
                                                    val tone = if (days != null) fleetExpiryTone(days) else Tone.Warn
                                                    GRow(
                                                        ex.fleetStr("what"),
                                                        if (until.isNotBlank()) "Until ${fleetFmtDateOnly(until)}" else "",
                                                        trailing = { GBadge(badgeText, tone) }
                                                    )
                                                }
                                            }
                                        }

                                        item {
                                            GSection("Fuel this month", fuelMonth.size) {
                                                if (fuelMonth.isEmpty()) GFaint("No fuel logged this month yet.")
                                                else fuelMonth.forEach { r ->
                                                    val km = r.optInt("km")
                                                    val eff = r.fleetDoubleOrNull("km_per_litre")
                                                    GRow(
                                                        r.fleetStr("vehicle").ifBlank { "—" },
                                                        "${fleetFmtDec(r.fleetDoubleOrNull("litres"), 1)} L · ${fleetFmtDec(r.fleetDoubleOrNull("cost"), 2)}" +
                                                            (if (km > 0) " · ${fleetFmtInt(km)} km" else ""),
                                                        trailing = {
                                                            if (eff != null) GBadge("$eff km/L", Tone.Info)
                                                        }
                                                    )
                                                }
                                            }
                                        }
                                    }

                                    "trips" -> {
                                        item {
                                            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                                                GChoice("", listOf("upcoming" to "Upcoming & active", "all" to "All (last 30 days)"), tripScope) { tripScope = it }
                                            }
                                            Spacer(Modifier.height(8.dp))
                                            GButton("New trip", small = true, primary = true, icon = Icons.Outlined.Add) { editTrip = true to null }
                                        }
                                        val list = tripsData.value
                                        when {
                                            list == null && tripsData.error != null -> item { GError(tripsData.error, tripsData.reload) }
                                            list == null -> item { GSkeleton(4) }
                                            list.isEmpty() -> item { GEmpty("No trips in this view.") }
                                            else -> items(list, key = { it.optInt("id") }) { t ->
                                                val st = t.fleetStr("status")
                                                FleetTripCard(
                                                    t,
                                                    nowMs,
                                                    showId = true,
                                                    showReqBy = true,
                                                    onEdit = if (st in setOf("scheduled", "started")) ({ editTrip = true to t }) else null,
                                                    onStart = if (st == "scheduled" && t.optInt("vehicle_id") > 0) ({ startTrip = t }) else null,
                                                    onEnd = if (st == "started") ({ endTrip = t }) else null,
                                                    onCancel = if (st in setOf("scheduled", "started")) ({ cancelTrip = t }) else null
                                                )
                                            }
                                        }
                                    }

                                    "vehicles" -> {
                                        val counts = mutableMapOf("all" to vehicles.size)
                                        vehicles.forEach { v -> val s = v.fleetStr("status"); counts[s] = (counts[s] ?: 0) + 1 }
                                        val filtered = if (vehFilter == "all") vehicles else vehicles.filter { it.fleetStr("status") == vehFilter }
                                        item {
                                            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                                GChoice(
                                                    "",
                                                    listOf("all" to "All (${counts["all"] ?: 0})") +
                                                        FLEET_VEHICLE_STATUSES.map { it to "${fleetStatusLabel(it)} (${counts[it] ?: 0})" },
                                                    vehFilter
                                                ) { vehFilter = it }
                                                GButton("Add vehicle", small = true, primary = true, icon = Icons.Outlined.Add) { editVeh = true to null }
                                            }
                                        }
                                        if (filtered.isEmpty()) item { GEmpty("No vehicles match this filter.") }
                                        else items(filtered, key = { it.optInt("id") }) { v ->
                                            val st = v.fleetStr("status")
                                            val due = v.fleetIntOrNull("service_due_km")
                                            val overdue = v.optBoolean("service_overdue")
                                            GCard(Modifier.fillMaxWidth()) {
                                                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                                                    Column(
                                                        Modifier.weight(1f)
                                                            .clip(RoundedCornerShape(10.dp))
                                                            .clickable { selectedVeh = v }
                                                            .padding(4.dp)
                                                    ) {
                                                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                                            Text(v.fleetStr("plate"), style = G.text(15, FontWeight.Bold, G.p.text))
                                                            GBadge(fleetStatusLabel(st), fleetStatusTone(st))
                                                        }
                                                        v.fleetStr("name").takeIf { it.isNotBlank() }?.let {
                                                            Text(it, style = G.text(13, FontWeight.Medium, G.p.text))
                                                        }
                                                        Spacer(Modifier.height(2.dp))
                                                        val sub = listOfNotNull(
                                                            "${v.fleetStr("kind")} · ${v.optInt("seats", 4)} seats",
                                                            v.fleetStr("site").takeIf { it.isNotBlank() },
                                                            "${fleetFmtInt(v.fleetIntOrNull("odometer"))} km"
                                                        ).joinToString(" · ")
                                                        GFaint(sub)
                                                        if (due != null && due > 0) {
                                                            Text(
                                                                (if (overdue) "Overdue · " else "Service at ") + "${fleetFmtInt(due)} km",
                                                                style = G.text(12, if (overdue) FontWeight.Bold else FontWeight.Normal, if (overdue) G.p.crit else G.p.muted)
                                                            )
                                                        }
                                                    }
                                                    Spacer(Modifier.width(8.dp))
                                                    GButton("Edit", small = true, icon = Icons.Outlined.Edit) { editVeh = true to v }
                                                }
                                            }
                                        }
                                    }

                                    "drivers" -> {
                                        item {
                                            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                                                GFaint("${drivers.size} registered drivers")
                                                GButton("Add driver", small = true, primary = true, icon = Icons.Outlined.Add) { editDrv = true to null }
                                            }
                                        }
                                        if (drivers.isEmpty()) item { GEmpty("No drivers registered yet.") }
                                        else items(drivers, key = { it.fleetStr("username") }) { dr ->
                                            val licUntil = dr.fleetStr("licence_until")
                                            val dLeft = fleetDaysUntil(licUntil)
                                            val active = dr.optBoolean("active", true)
                                            GCard(Modifier.fillMaxWidth()) {
                                                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                                                    Column(Modifier.weight(1f)) {
                                                        Text(dr.fleetStr("name").ifBlank { dr.fleetStr("username") }, style = G.text(15, FontWeight.Bold, G.p.text))
                                                        GFaint(dr.fleetStr("username"))
                                                        Spacer(Modifier.height(4.dp))
                                                        val info = listOfNotNull(
                                                            dr.fleetStr("phone").takeIf { it.isNotBlank() },
                                                            dr.fleetStr("site").takeIf { it.isNotBlank() },
                                                            dr.fleetStr("licence_no").takeIf { it.isNotBlank() }?.let { ln ->
                                                                val cls = dr.fleetStr("licence_class")
                                                                if (cls.isNotBlank()) "$ln ($cls)" else ln
                                                            }
                                                        ).joinToString(" · ")
                                                        if (info.isNotBlank()) GFaint(info)
                                                        Spacer(Modifier.height(6.dp))
                                                        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                                            GBadge(if (active) "Active" else "Inactive", if (active) Tone.Ok else Tone.Neutral)
                                                            if (licUntil.isNotBlank()) {
                                                                val extra = if (dLeft != null && dLeft <= 30) {
                                                                    if (dLeft < 0) " (${abs(dLeft)}d ago)" else " (${dLeft}d)"
                                                                } else ""
                                                                GBadge(fleetFmtDateOnly(licUntil) + extra, fleetExpiryTone(dLeft))
                                                            }
                                                        }
                                                    }
                                                    Spacer(Modifier.width(8.dp))
                                                    GButton("Edit", small = true, icon = Icons.Outlined.Edit) { editDrv = true to dr }
                                                }
                                            }
                                        }
                                    }

                                    "fuel" -> {
                                        item {
                                            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                                FleetVehiclePicker("Vehicle", fuelFilterVeh, vehicles, allowUnassigned = true, unassignedLabel = "All vehicles") {
                                                    fuelFilterVeh = it
                                                }
                                                GChoice("", listOf("30" to "Last 30 days", "90" to "Last 90 days", "365" to "Last 12 months"), fuelDays.toString()) {
                                                    fuelDays = it.toIntOrNull() ?: 90
                                                }
                                            }
                                        }
                                        val list = fuelData.value
                                        when {
                                            list == null && fuelData.error != null -> item { GError(fuelData.error, fuelData.reload) }
                                            list == null -> item { GSkeleton(4) }
                                            else -> {
                                                val totalLitres = list.sumOf { it.optDouble("litres", 0.0) }
                                                val byCur = linkedMapOf<String, Double>()
                                                list.forEach { f ->
                                                    val cur = f.fleetStr("currency").ifBlank { "—" }.uppercase()
                                                    byCur[cur] = (byCur[cur] ?: 0.0) + f.optDouble("cost", 0.0)
                                                }
                                                item {
                                                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                                            GTile("Entries", "${list.size}", "last $fuelDays days", Modifier.weight(1f))
                                                            GTile("Total litres", "${fleetFmtDec(totalLitres, 1)} L", "all vehicles", Modifier.weight(1f))
                                                        }
                                                        byCur.entries.chunked(2).forEach { pair ->
                                                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                                                pair.forEach { (cur, amt) ->
                                                                    GTile("Spend ($cur)", fleetFmtDec(amt, 2), cur, Modifier.weight(1f))
                                                                }
                                                                if (pair.size == 1) Spacer(Modifier.weight(1f))
                                                            }
                                                        }
                                                    }
                                                }
                                                if (list.isEmpty()) item { GEmpty("No fuel entries in this period.") }
                                                else items(list, key = { it.optInt("id") }) { f ->
                                                    val odo = f.fleetIntOrNull("odometer")
                                                    val tank = if (f.optBoolean("full_tank", true)) "Full" else "Partial"
                                                    GCard(Modifier.fillMaxWidth()) {
                                                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                                                            Text(f.fleetStr("vehicle").ifBlank { "#${f.optInt("vehicle_id")}" }, style = G.text(15, FontWeight.Bold, G.p.text))
                                                            GBadge("${fleetFmtDec(f.fleetDoubleOrNull("litres"), 1)} L", Tone.Info)
                                                        }
                                                        Spacer(Modifier.height(4.dp))
                                                        Text(
                                                            "${fleetFmtDec(f.fleetDoubleOrNull("cost"), 2)} ${f.fleetStr("currency")} · $tank" +
                                                                (if (odo != null) " · ${fleetFmtInt(odo)} km" else ""),
                                                            style = G.num(13, FontWeight.Medium, G.p.text)
                                                        )
                                                        Spacer(Modifier.height(2.dp))
                                                        val sub = listOfNotNull(
                                                            fleetFmtDt(f.fleetStr("at")),
                                                            f.fleetStr("by").takeIf { it.isNotBlank() },
                                                            f.fleetStr("station").takeIf { it.isNotBlank() }
                                                        ).joinToString(" · ")
                                                        GFaint(sub)
                                                    }
                                                }
                                            }
                                        }
                                    }

                                    "defects" -> {
                                        item {
                                            GChoice("", listOf("open,in_repair" to "Open & in repair", "fixed" to "Fixed"), defectStatus) { defectStatus = it }
                                        }
                                        val list = defectsData.value
                                        when {
                                            list == null && defectsData.error != null -> item { GError(defectsData.error, defectsData.reload) }
                                            list == null -> item { GSkeleton(4) }
                                            list.isEmpty() -> item { GEmpty("No defects in this list.") }
                                            else -> items(list, key = { it.optInt("id") }) { df ->
                                                val sev = df.fleetStr("severity")
                                                val st = df.fleetStr("status")
                                                val cost = df.fleetDoubleOrNull("cost")
                                                val fixedAt = df.fleetStr("fixed_at")
                                                GCard(Modifier.fillMaxWidth()) {
                                                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
                                                        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(4.dp), modifier = Modifier.weight(1f)) {
                                                            Text(df.fleetStr("vehicle").ifBlank { "Vehicle #${df.optInt("vehicle_id")}" }, style = G.text(14, FontWeight.Bold, G.p.text))
                                                            GBadge(fleetStatusLabel(sev), fleetStatusTone(sev))
                                                            GBadge(fleetStatusLabel(st), fleetStatusTone(st))
                                                        }
                                                        Spacer(Modifier.width(8.dp))
                                                        GFaint(fleetFmtDt(df.fleetStr("at")))
                                                    }
                                                    Spacer(Modifier.height(6.dp))
                                                    Text(df.fleetStr("title"), style = G.text(15, FontWeight.Bold, G.p.text))
                                                    df.fleetStr("detail").takeIf { it.isNotBlank() }?.let {
                                                        Spacer(Modifier.height(4.dp))
                                                        Text(it, style = G.text(13, color = G.p.muted))
                                                    }
                                                    Spacer(Modifier.height(6.dp))
                                                    val meta = listOfNotNull(
                                                        "Reported by ${df.fleetStr("by")}",
                                                        if (cost != null) "Cost: ${fleetFmtDec(cost, 2)}" else null,
                                                        if (fixedAt.isNotBlank()) "Fixed: ${fleetFmtDt(fixedAt)}" else null
                                                    ).joinToString(" · ")
                                                    GFaint(meta)
                                                    Spacer(Modifier.height(10.dp))
                                                    GButton("Update status / cost", small = true, icon = Icons.Outlined.Edit) { editDef = df }
                                                }
                                            }
                                        }
                                    }

                                    "driver" -> {
                                        item {
                                            FleetDriverView(
                                                vehicles = vehicles,
                                                checklist = checklist,
                                                myTrips = myTrips,
                                                tripsLoading = base.loading,
                                                nav = n,
                                                onRefresh = { refreshAll() },
                                                onStartTrip = { startTrip = it },
                                                onEndTrip = { endTrip = it }
                                            )
                                        }
                                    }
                                }
                                item { Spacer(Modifier.height(80.dp)) }
                            }
                        }
                    }
                }
            }
        }
    }

    startTrip?.let { t ->
        FleetStartTripDialog(
            trip = t,
            checklist = checklist,
            onDone = { startTrip = null; refreshAll() },
            onRefreshOnly = { refreshAll() },
            onDismiss = { startTrip = null }
        )
    }
    endTrip?.let { t ->
        FleetEndTripDialog(
            trip = t,
            onDone = { endTrip = null; refreshAll() },
            onDismiss = { endTrip = null }
        )
    }
    editTrip?.let { (_, t) ->
        FleetTripModal(
            trip = t,
            vehicles = vehicles,
            drivers = drivers,
            onDone = { editTrip = null; refreshAll() },
            onDismiss = { editTrip = null }
        )
    }
    cancelTrip?.let { t ->
        FleetCancelTripDialog(
            trip = t,
            onDone = { cancelTrip = null; refreshAll() },
            onDismiss = { cancelTrip = null }
        )
    }
    editVeh?.let { (_, v) ->
        FleetVehicleModal(
            vehicle = v,
            drivers = drivers,
            onDone = { editVeh = null; refreshAll() },
            onDismiss = { editVeh = null }
        )
    }
    editDrv?.let { (_, dr) ->
        FleetDriverModal(
            driver = dr,
            onDone = { editDrv = null; refreshAll() },
            onDismiss = { editDrv = null }
        )
    }
    editDef?.let { df ->
        FleetDefectModal(
            defect = df,
            onDone = { editDef = null; refreshAll() },
            onDismiss = { editDef = null }
        )
    }
}

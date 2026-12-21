package com.nexusgrid.workspace.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.nexusgrid.workspace.data.ApiError
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.data.objs
import com.nexusgrid.workspace.ui.NativeNav
import com.nexusgrid.workspace.ui.kit.*
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import java.text.NumberFormat
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.roundToInt

// Shared helpers, cards, driver view and modals for FleetScreen (frontend/src/pages/Fleet.tsx).

internal val FLEET_CURRENCIES = listOf("AED", "USD", "EUR", "GNF", "XOF", "INR")
internal val FLEET_VEHICLE_KINDS = listOf("car", "bus", "van", "truck", "pickup", "motorbike", "other")
internal val FLEET_VEHICLE_STATUSES = listOf("available", "on_trip", "off_road", "retired")
internal val FLEET_FUEL_TYPES = listOf("diesel", "petrol", "hybrid", "electric", "other")

internal fun fleetStatusLabel(s: String): String = when (s) {
    "available" -> "Available"
    "on_trip" -> "On trip"
    "off_road" -> "Off road"
    "retired" -> "Retired"
    "scheduled" -> "Scheduled"
    "started" -> "In progress"
    "done" -> "Done"
    "cancelled" -> "Cancelled"
    "open" -> "Open"
    "in_repair" -> "In repair"
    "fixed" -> "Fixed"
    "minor" -> "Minor"
    "major" -> "Major"
    "critical" -> "Critical"
    else -> s.ifBlank { "—" }
}

internal fun fleetStatusTone(s: String): Tone = when (s) {
    "available", "done", "fixed", "ok" -> Tone.Ok
    "started", "on_trip", "scheduled", "info" -> Tone.Info
    "in_repair", "major", "warn" -> Tone.Warn
    "off_road", "critical", "open", "crit" -> Tone.Crit
    else -> Tone.Neutral
}

internal fun JSONObject.fleetStr(key: String, def: String = ""): String =
    if (isNull(key)) def else optString(key, def).let { if (it == "null") def else it }

internal fun JSONObject.fleetIntOrNull(key: String): Int? =
    if (isNull(key)) null else optInt(key)

internal fun JSONObject.fleetDoubleOrNull(key: String): Double? =
    if (isNull(key)) null else optDouble(key).takeIf { !it.isNaN() }

internal fun fleetStrList(arr: JSONArray?): List<String> =
    if (arr == null) emptyList() else (0 until arr.length()).mapNotNull { arr.optString(it).takeIf { s -> s.isNotBlank() && s != "null" } }

internal fun fleetFmtInt(n: Int?): String =
    if (n == null) "—" else NumberFormat.getIntegerInstance().format(n)

internal fun fleetFmtDec(n: Double?, decimals: Int = 1): String =
    if (n == null || n.isNaN()) "—"
    else NumberFormat.getNumberInstance().apply {
        minimumFractionDigits = decimals
        maximumFractionDigits = decimals
    }.format(n)

internal fun fleetFmtDt(iso: String): String {
    if (iso.isBlank()) return "—"
    val t = parseTime(iso) ?: return iso
    return t.atZoneSameInstant(ZoneId.systemDefault()).format(DateTimeFormatter.ofPattern("EEE, d MMM, HH:mm"))
}

internal fun fleetFmtHm(iso: String): String {
    if (iso.isBlank()) return ""
    val t = parseTime(iso) ?: return ""
    return t.atZoneSameInstant(ZoneId.systemDefault()).format(DateTimeFormatter.ofPattern("HH:mm"))
}

internal fun fleetFmtDateOnly(iso: String): String {
    if (iso.isBlank()) return "—"
    return runCatching { LocalDate.parse(iso.take(10)).format(DateTimeFormatter.ofPattern("d MMM yyyy")) }.getOrDefault(iso.take(10))
}

internal fun fleetDaysUntil(iso: String): Long? {
    if (iso.isBlank()) return null
    return runCatching { ChronoUnit.DAYS.between(LocalDate.now(), LocalDate.parse(iso.take(10))) }.getOrNull()
}

internal fun fleetExpiryTone(days: Long?): Tone = when {
    days == null -> Tone.Warn
    days <= 7 -> Tone.Crit
    days <= 30 -> Tone.Warn
    else -> Tone.Ok
}

internal fun fleetFmtElapsed(startedAt: String, nowMs: Long): String {
    if (startedAt.isBlank()) return ""
    val t = parseTime(startedAt) ?: return ""
    val mins = max(0L, (nowMs - t.toInstant().toEpochMilli()) / 60_000L)
    val h = mins / 60
    val m = mins % 60
    return if (h > 0) "$h h $m min" else "$m min"
}

internal fun fleetTripRoute(t: JSONObject): String {
    val parts = listOf(t.fleetStr("origin"), t.fleetStr("destination")).filter { it.isNotBlank() }
    return if (parts.isNotEmpty()) parts.joinToString(" → ") else t.fleetStr("purpose").ifBlank { "Trip #${t.optInt("id")}" }
}

@Composable
internal fun FleetDangerButton(text: String, small: Boolean = false, icon: ImageVector? = null, onClick: () -> Unit) {
    val p = G.p
    Row(
        Modifier.defaultMinSize(minHeight = if (small) 36.dp else 44.dp)
            .clip(RoundedCornerShape(p.rCtl))
            .background(p.crit)
            .clickable(onClick = onClick)
            .padding(horizontal = if (small) 12.dp else 16.dp, vertical = if (small) 6.dp else 10.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        if (icon != null) {
            Icon(icon, null, Modifier.size(15.dp), tint = Color.White)
            Spacer(Modifier.width(6.dp))
        }
        Text(text, style = G.text(if (small) 12 else 13, FontWeight.SemiBold, Color.White))
    }
}

@Composable
internal fun FleetAlertBanner(text: String, warn: Boolean = false) {
    val p = G.p
    val c = if (warn) p.warn else p.crit
    Row(
        Modifier.fillMaxWidth()
            .clip(RoundedCornerShape(12.dp))
            .background(c.copy(alpha = .12f))
            .border(1.dp, c.copy(alpha = .45f), RoundedCornerShape(12.dp))
            .padding(12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        Icon(if (warn) Icons.Outlined.Info else Icons.Outlined.Warning, null, Modifier.size(18.dp), tint = c)
        Text(text, style = G.text(13, FontWeight.Medium, p.text), modifier = Modifier.weight(1f))
    }
}

/** Pick a vehicle from a list using a clean searchable/scrollable dialog. */
@Composable
internal fun FleetVehiclePicker(
    label: String,
    selectedId: String,
    vehicles: List<JSONObject>,
    allowUnassigned: Boolean = false,
    unassignedLabel: String = "— Choose vehicle —",
    showDetails: Boolean = false,
    onSelect: (String) -> Unit
) {
    val p = G.p
    var open by remember { mutableStateOf(false) }
    val cur = vehicles.firstOrNull { it.optInt("id").toString() == selectedId }
    val curText = if (cur != null) {
        val nm = cur.fleetStr("name")
        cur.fleetStr("plate") + (if (nm.isNotBlank()) " · $nm" else "")
    } else unassignedLabel
    Column(Modifier.fillMaxWidth()) {
        if (label.isNotBlank()) {
            Text(label, style = G.text(12, FontWeight.SemiBold, p.muted))
            Spacer(Modifier.height(4.dp))
        }
        Row(
            Modifier.fillMaxWidth()
                .defaultMinSize(minHeight = 44.dp)
                .clip(RoundedCornerShape(12.dp))
                .background(p.bg)
                .border(1.dp, p.line, RoundedCornerShape(12.dp))
                .clickable { open = true }
                .padding(horizontal = 12.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text(curText, style = G.text(14, FontWeight.Medium, if (cur != null) p.text else p.muted), modifier = Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis)
            Icon(Icons.Outlined.ArrowDropDown, null, tint = p.muted)
        }
    }
    if (open) {
        var q by remember { mutableStateOf("") }
        GDialog(label.ifBlank { "Choose vehicle" }, { open = false }, footer = { GButton("Close") { open = false } }) {
            GSearch(q, { q = it }, "Filter by plate or model…", Modifier.fillMaxWidth())
            if (allowUnassigned) {
                GRow(unassignedLabel, onClick = { onSelect(""); open = false }, trailing = {
                    if (selectedId.isBlank()) GBadge("Selected", Tone.Info)
                })
            }
            val list = vehicles.filter {
                q.isBlank() || it.fleetStr("plate").contains(q, true) || it.fleetStr("name").contains(q, true)
            }
            if (list.isEmpty()) GFaint("No vehicles found.")
            list.forEach { v ->
                val idStr = v.optInt("id").toString()
                val plate = v.fleetStr("plate")
                val nm = v.fleetStr("name")
                val sub = if (showDetails) "${v.optInt("seats")} seats · ${fleetStatusLabel(v.fleetStr("status"))}" else nm
                GRow(
                    if (showDetails && nm.isNotBlank()) "$plate · $nm" else plate,
                    sub,
                    onClick = { onSelect(idStr); open = false },
                    trailing = {
                        if (selectedId == idStr) GBadge("Selected", Tone.Info)
                    }
                )
            }
        }
    }
}

/** Pick a driver username from registered drivers via dialog. */
@Composable
internal fun FleetDriverSelect(
    label: String,
    selectedUsername: String,
    drivers: List<JSONObject>,
    noneLabel: String = "— Unassigned —",
    onSelect: (String) -> Unit
) {
    val p = G.p
    var open by remember { mutableStateOf(false) }
    val cur = drivers.firstOrNull { it.fleetStr("username").equals(selectedUsername, true) }
    val curText = cur?.let { it.fleetStr("name").ifBlank { it.fleetStr("username") } } ?: noneLabel
    Column(Modifier.fillMaxWidth()) {
        if (label.isNotBlank()) {
            Text(label, style = G.text(12, FontWeight.SemiBold, p.muted))
            Spacer(Modifier.height(4.dp))
        }
        Row(
            Modifier.fillMaxWidth()
                .defaultMinSize(minHeight = 44.dp)
                .clip(RoundedCornerShape(12.dp))
                .background(p.bg)
                .border(1.dp, p.line, RoundedCornerShape(12.dp))
                .clickable { open = true }
                .padding(horizontal = 12.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text(curText, style = G.text(14, FontWeight.Medium, if (cur != null) p.text else p.muted), modifier = Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis)
            Icon(Icons.Outlined.ArrowDropDown, null, tint = p.muted)
        }
    }
    if (open) {
        GDialog(label.ifBlank { "Choose driver" }, { open = false }, footer = { GButton("Close") { open = false } }) {
            GRow(noneLabel, onClick = { onSelect(""); open = false }, trailing = {
                if (selectedUsername.isBlank()) GBadge("Selected", Tone.Info)
            })
            if (drivers.isEmpty()) GFaint("No drivers available.")
            drivers.forEach { d ->
                val u = d.fleetStr("username")
                val nm = d.fleetStr("name").ifBlank { u }
                GRow(nm, d.fleetStr("site"), onClick = { onSelect(u); open = false }, trailing = {
                    if (selectedUsername.equals(u, true)) GBadge("Selected", Tone.Info)
                })
            }
        }
    }
}

@Composable
internal fun FleetChecklistRows(items: List<String>, values: Map<String, String>, onChange: (String, String) -> Unit) {
    val p = G.p
    if (items.isEmpty()) {
        GFaint("No checklist items configured.")
        return
    }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        items.forEach { item ->
            val cur = values[item] ?: "ok"
            val fail = cur == "fail"
            Column(
                Modifier.fillMaxWidth()
                    .clip(RoundedCornerShape(12.dp))
                    .background(if (fail) p.crit.copy(alpha = .08f) else p.bg)
                    .border(1.dp, if (fail) p.crit.copy(alpha = .5f) else p.line, RoundedCornerShape(12.dp))
                    .padding(horizontal = 12.dp, vertical = 10.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                Text(item, style = G.text(14, FontWeight.SemiBold, p.text))
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    listOf(Triple("ok", "OK", p.ok), Triple("fail", "Problem", p.crit), Triple("na", "N/A", p.muted)).forEach { (k, lbl, c) ->
                        val on = cur == k
                        Box(
                            Modifier.weight(1f)
                                .defaultMinSize(minHeight = 40.dp)
                                .clip(RoundedCornerShape(10.dp))
                                .background(if (on) c.copy(alpha = .16f) else p.card)
                                .border(1.dp, if (on) c else p.line, RoundedCornerShape(10.dp))
                                .clickable { onChange(item, k) },
                            Alignment.Center
                        ) {
                            Text(lbl, style = G.text(12, FontWeight.SemiBold, if (on) c else p.muted))
                        }
                    }
                }
            }
        }
    }
}

@Composable
internal fun FleetTripCard(
    t: JSONObject,
    nowMs: Long,
    showId: Boolean = false,
    showReqBy: Boolean = false,
    onEdit: (() -> Unit)? = null,
    onStart: (() -> Unit)? = null,
    onEnd: (() -> Unit)? = null,
    onCancel: (() -> Unit)? = null
) {
    val p = G.p
    val status = t.fleetStr("status")
    val stAt = t.fleetStr("start_at")
    val enAt = t.fleetStr("end_at")
    val startedAt = t.fleetStr("started_at")
    val purpose = t.fleetStr("purpose")
    val hasOrigDest = t.fleetStr("origin").isNotBlank() || t.fleetStr("destination").isNotBlank()
    val pax = t.optInt("pax", 1)
    val paxNames = fleetStrList(t.optJSONArray("passengers"))
    val odoStart = t.fleetIntOrNull("odo_start")
    val odoEnd = t.fleetIntOrNull("odo_end")
    val km = t.fleetIntOrNull("km")
    val recurring = t.fleetStr("recurring")
    val notes = t.fleetStr("notes")
    val timeText = (if (showId) "#${t.optInt("id")} · " else "") + fleetFmtDt(stAt) +
        (fleetFmtHm(enAt).takeIf { it.isNotBlank() }?.let { " – $it" } ?: "")

    GCard(Modifier.fillMaxWidth()) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
            Text(timeText, style = G.num(13, FontWeight.Bold, p.text), modifier = Modifier.weight(1f))
            Spacer(Modifier.width(8.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                if (status == "started" && startedAt.isNotBlank()) GBadge(fleetFmtElapsed(startedAt, nowMs), Tone.Info)
                if (showId && recurring.isNotBlank()) GBadge(recurring, Tone.Neutral)
                GBadge(fleetStatusLabel(status), fleetStatusTone(status))
            }
        }
        Spacer(Modifier.height(6.dp))
        Text(fleetTripRoute(t), style = G.text(16, FontWeight.Bold, p.text))
        if (purpose.isNotBlank() && hasOrigDest) {
            Spacer(Modifier.height(2.dp))
            Text(purpose, style = G.text(13, color = p.muted))
        }
        Spacer(Modifier.height(8.dp))
        val meta = buildList {
            add(t.fleetStr("vehicle").ifBlank { if (showId) "Unassigned" else "Vehicle pending" })
            if (showId || showReqBy) add(t.fleetStr("driver").ifBlank { "No driver" })
            add("$pax pax" + if (paxNames.isNotEmpty()) ": ${paxNames.joinToString(", ")}" else "")
            if (showReqBy && t.fleetStr("requested_by").isNotBlank()) add("Req by ${t.fleetStr("requested_by")}")
            if (odoStart != null) add("${fleetFmtInt(odoStart)} km" + if (odoEnd != null) " → ${fleetFmtInt(odoEnd)} km (${fleetFmtInt(km)} km)" else "")
        }
        Text(meta.joinToString(" · "), style = G.text(13, color = p.muted))
        if (notes.isNotBlank()) {
            Spacer(Modifier.height(6.dp))
            GFaint(notes)
        }
        if ((status == "scheduled" || status == "started") && (onEdit != null || onStart != null || onEnd != null || onCancel != null)) {
            Spacer(Modifier.height(10.dp))
            @OptIn(ExperimentalLayoutApi::class)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                if (onEdit != null) GButton("Edit", small = true, icon = Icons.Outlined.Edit, onClick = onEdit)
                if (status == "scheduled" && onStart != null) GButton("Start trip", small = true, primary = true, icon = Icons.Outlined.PlayArrow, onClick = onStart)
                if (status == "started" && onEnd != null) FleetDangerButton("End trip", small = true, icon = Icons.Outlined.Stop, onClick = onEnd)
                if (onCancel != null) FleetDangerButton("Cancel trip", small = true, icon = Icons.Outlined.Close, onClick = onCancel)
            }
        }
    }
}

@Composable
internal fun FleetDriverView(
    vehicles: List<JSONObject>,
    checklist: List<String>,
    myTrips: List<JSONObject>,
    tripsLoading: Boolean,
    nav: NativeNav,
    onRefresh: () -> Unit,
    onStartTrip: (JSONObject) -> Unit,
    onEndTrip: (JSONObject) -> Unit
) {
    val scope = rememberCoroutineScope()
    var nowMs by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(Unit) {
        while (true) {
            delay(30_000)
            nowMs = System.currentTimeMillis()
        }
    }
    val usableVehicles = remember(vehicles) { vehicles.filter { it.fleetStr("status") != "retired" } }

    // Log fuel state
    var fuelVeh by remember { mutableStateOf("") }
    var fuelLitres by remember { mutableStateOf("") }
    var fuelCost by remember { mutableStateOf("") }
    var fuelCur by remember { mutableStateOf("AED") }
    var fuelOdo by remember { mutableStateOf("") }
    var fuelStation by remember { mutableStateOf("") }
    var fuelFull by remember { mutableStateOf(true) }
    var fuelErr by remember { mutableStateOf("") }
    var fuelBusy by remember { mutableStateOf(false) }

    // Defect state
    var defVeh by remember { mutableStateOf("") }
    var defTitle by remember { mutableStateOf("") }
    var defSev by remember { mutableStateOf("minor") }
    var defDetail by remember { mutableStateOf("") }
    var defErr by remember { mutableStateOf("") }
    var defBusy by remember { mutableStateOf(false) }

    // Daily check state
    var chkVeh by remember { mutableStateOf("") }
    var chkOdo by remember { mutableStateOf("") }
    var chkNotes by remember { mutableStateOf("") }
    var chkItems by remember { mutableStateOf<Map<String, String>>(emptyMap()) }
    var chkErr by remember { mutableStateOf("") }
    var chkMsg by remember { mutableStateOf("") }
    var chkBusy by remember { mutableStateOf(false) }

    LaunchedEffect(checklist) {
        chkItems = checklist.associateWith { chkItems[it] ?: "ok" }
    }

    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        // My trips
        GSection("My trips", myTrips.size) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                GButton("Request a vehicle", small = true, primary = true, icon = Icons.Outlined.Add) {
                    nav.open("/requests?new=vehicle_trip")
                }
            }
            Spacer(Modifier.height(8.dp))
            when {
                tripsLoading && myTrips.isEmpty() -> GSkeleton(2)
                myTrips.isEmpty() -> {
                    GEmpty("Need transport? Raise a vehicle request and dispatch will assign one.", Icons.Outlined.LocalShipping, title = "No active or recent trips assigned to you")
                }
                else -> Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    myTrips.forEach { t ->
                        FleetTripCard(
                            t,
                            nowMs,
                            onStart = if (t.fleetStr("status") == "scheduled") ({ onStartTrip(t) }) else null,
                            onEnd = if (t.fleetStr("status") == "started") ({ onEndTrip(t) }) else null
                        )
                    }
                }
            }
        }

        // Log fuel
        GSection("Log fuel") {
            GFaint("Refill & odometer")
            Spacer(Modifier.height(8.dp))
            if (fuelErr.isNotBlank()) {
                FleetAlertBanner(fuelErr)
                Spacer(Modifier.height(8.dp))
            }
            FleetVehiclePicker("Vehicle", fuelVeh, usableVehicles, allowUnassigned = true, onSelect = { fuelVeh = it })
            Spacer(Modifier.height(10.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                GField("Litres", fuelLitres, { fuelLitres = it }, "e.g. 45.5", modifier = Modifier.weight(1f))
                GField("Cost", fuelCost, { fuelCost = it }, "0.00", modifier = Modifier.weight(1f))
            }
            Spacer(Modifier.height(10.dp))
            GChoice("Currency", FLEET_CURRENCIES.map { it to it }, fuelCur) { fuelCur = it }
            Spacer(Modifier.height(10.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                GField("Odometer (km)", fuelOdo, { fuelOdo = it }, "Optional", modifier = Modifier.weight(1f))
                GField("Station", fuelStation, { fuelStation = it }, "e.g. ADNOC / Total", modifier = Modifier.weight(1f))
            }
            Spacer(Modifier.height(8.dp))
            GSwitch("Full tank", fuelFull) { fuelFull = it }
            Spacer(Modifier.height(10.dp))
            GButton(if (fuelBusy) "Saving…" else "Save fuel", primary = true, icon = Icons.Outlined.LocalGasStation) {
                if (fuelBusy) return@GButton
                val vid = fuelVeh.toIntOrNull()
                val litres = fuelLitres.trim().toDoubleOrNull()
                val cost = if (fuelCost.isBlank()) 0.0 else fuelCost.trim().toDoubleOrNull()
                val odo = if (fuelOdo.isBlank()) null else fuelOdo.trim().toDoubleOrNull()
                when {
                    vid == null || vid <= 0 -> { fuelErr = "Choose a vehicle."; return@GButton }
                    litres == null || litres <= 0 -> { fuelErr = "Enter litres greater than 0."; return@GButton }
                    cost == null || cost < 0 -> { fuelErr = "Enter a valid cost."; return@GButton }
                    odo != null && odo < 0 -> { fuelErr = "Enter a valid odometer reading."; return@GButton }
                }
                fuelBusy = true
                fuelErr = ""
                scope.launch {
                    val body = JSONObject()
                        .put("vehicle_id", vid)
                        .put("litres", litres)
                        .put("cost", cost)
                        .put("currency", fuelCur)
                        .put("odometer", odo?.roundToInt() ?: JSONObject.NULL)
                        .put("station", fuelStation.trim())
                        .put("full_tank", fuelFull)
                    runCatching { Net.post("/app/api/fleet/fuel", body) }
                        .onSuccess {
                            GToast.show("Fuel logged")
                            fuelLitres = ""
                            fuelCost = ""
                            fuelOdo = ""
                            fuelStation = ""
                            fuelFull = true
                            onRefresh()
                        }
                        .onFailure {
                            val m = it.message ?: "Could not log fuel."
                            fuelErr = m
                            GToast.show(m)
                        }
                    fuelBusy = false
                }
            }
        }

        // Report a defect
        GSection("Report a defect") {
            GFaint("Critical defects take the vehicle off road")
            Spacer(Modifier.height(8.dp))
            if (defErr.isNotBlank()) {
                FleetAlertBanner(defErr)
                Spacer(Modifier.height(8.dp))
            }
            FleetVehiclePicker("Vehicle", defVeh, usableVehicles, allowUnassigned = true, onSelect = { defVeh = it })
            Spacer(Modifier.height(10.dp))
            GField("What is wrong?", defTitle, { defTitle = it }, "e.g. Left brake squealing")
            Spacer(Modifier.height(10.dp))
            GChoice("Severity", listOf("minor" to "Minor", "major" to "Major", "critical" to "Critical"), defSev) { defSev = it }
            Spacer(Modifier.height(10.dp))
            GField("Details", defDetail, { defDetail = it }, "Describe what happened or where the damage is…", lines = 3)
            Spacer(Modifier.height(10.dp))
            GButton(if (defBusy) "Sending…" else "Submit defect", primary = true, icon = Icons.Outlined.Warning) {
                if (defBusy) return@GButton
                val vid = defVeh.toIntOrNull()
                when {
                    vid == null || vid <= 0 -> { defErr = "Choose a vehicle."; return@GButton }
                    defTitle.trim().length < 2 -> { defErr = "Enter a short defect title."; return@GButton }
                }
                defBusy = true
                defErr = ""
                scope.launch {
                    val body = JSONObject()
                        .put("vehicle_id", vid)
                        .put("title", defTitle.trim())
                        .put("severity", defSev)
                        .put("detail", defDetail.trim())
                    runCatching { Net.post("/app/api/fleet/defects", body) }
                        .onSuccess {
                            GToast.show(if (defSev == "critical") "Defect reported — vehicle marked off road" else "Defect reported")
                            defTitle = ""
                            defDetail = ""
                            defSev = "minor"
                            onRefresh()
                        }
                        .onFailure {
                            val m = it.message ?: "Could not report defect."
                            defErr = m
                            GToast.show(m)
                        }
                    defBusy = false
                }
            }
        }

        // Daily vehicle check
        GSection("Daily vehicle check") {
            GFaint("All items default to OK — tap Problem if something is wrong")
            Spacer(Modifier.height(8.dp))
            if (chkErr.isNotBlank()) {
                FleetAlertBanner(chkErr)
                Spacer(Modifier.height(8.dp))
            }
            if (chkMsg.isNotBlank()) {
                FleetAlertBanner(chkMsg, warn = true)
                Spacer(Modifier.height(8.dp))
            }
            FleetVehiclePicker("Vehicle", chkVeh, usableVehicles, allowUnassigned = true, onSelect = { chkVeh = it })
            Spacer(Modifier.height(10.dp))
            GField("Odometer (km)", chkOdo, { chkOdo = it }, "Optional")
            Spacer(Modifier.height(10.dp))
            FleetChecklistRows(checklist, chkItems) { item, v -> chkItems = chkItems + (item to v) }
            Spacer(Modifier.height(10.dp))
            GField("Notes", chkNotes, { chkNotes = it }, "Any observations…", lines = 2)
            Spacer(Modifier.height(10.dp))
            GButton(if (chkBusy) "Saving…" else "Save daily check", primary = true, icon = Icons.Outlined.Check) {
                if (chkBusy) return@GButton
                val vid = chkVeh.toIntOrNull()
                val odo = if (chkOdo.isBlank()) null else chkOdo.trim().toDoubleOrNull()
                when {
                    vid == null || vid <= 0 -> { chkErr = "Choose a vehicle."; return@GButton }
                    odo != null && odo < 0 -> { chkErr = "Enter a valid odometer reading."; return@GButton }
                }
                chkBusy = true
                chkErr = ""
                chkMsg = ""
                scope.launch {
                    val itemsObj = JSONObject().apply { chkItems.forEach { (k, v) -> put(k, v) } }
                    val body = JSONObject()
                        .put("vehicle_id", vid)
                        .put("items", itemsObj)
                        .put("odometer", odo?.roundToInt() ?: JSONObject.NULL)
                        .put("notes", chkNotes.trim())
                    runCatching { Net.post("/app/api/fleet/checks", body) }
                        .onSuccess { res ->
                            val failed = fleetStrList(res.optJSONArray("failed"))
                            if (res.optBoolean("off_road")) {
                                chkMsg = "Saved. Safety problem (${failed.joinToString(", ")}) — vehicle is now off road and the desk was notified."
                            } else if (failed.isNotEmpty()) {
                                chkMsg = "Saved with ${failed.size} issue(s): ${failed.joinToString(", ")}."
                            } else {
                                GToast.show("Daily check saved — all OK")
                            }
                            chkOdo = ""
                            chkNotes = ""
                            chkItems = checklist.associateWith { "ok" }
                            onRefresh()
                        }
                        .onFailure {
                            val m = it.message ?: "Could not save check."
                            chkErr = m
                            GToast.show(m)
                        }
                    chkBusy = false
                }
            }
        }
    }
}

@Composable
internal fun FleetStartTripDialog(
    trip: JSONObject,
    checklist: List<String>,
    onDone: () -> Unit,
    onRefreshOnly: () -> Unit,
    onDismiss: () -> Unit
) {
    val scope = rememberCoroutineScope()
    var odo by remember(trip) { mutableStateOf("") }
    var checks by remember(trip, checklist) { mutableStateOf(checklist.associateWith { "ok" }) }
    var notes by remember(trip) { mutableStateOf("") }
    var err by remember(trip) { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }

    GDialog(
        "Start trip · ${fleetTripRoute(trip)}",
        onDismiss = { if (!busy) onDismiss() },
        footer = {
            GButton("Cancel") { if (!busy) onDismiss() }
            GButton(if (busy) "Starting…" else "Start trip", primary = true, icon = Icons.Outlined.PlayArrow) {
                if (busy) return@GButton
                val o = odo.trim().toDoubleOrNull()
                if (o == null || o < 0) {
                    err = "Enter the current odometer reading."
                    return@GButton
                }
                busy = true
                err = ""
                scope.launch {
                    val chkObj = JSONObject().apply { checks.forEach { (k, v) -> put(k, v) } }
                    val body = JSONObject()
                        .put("odometer", o.roundToInt())
                        .put("checks", chkObj)
                        .put("notes", notes.trim())
                    runCatching { Net.post("/app/api/fleet/trips/${trip.optInt("id")}/start", body) }
                        .onSuccess {
                            GToast.show("Trip started")
                            onDone()
                        }
                        .onFailure {
                            val m = it.message ?: "Could not start trip."
                            err = m
                            GToast.show(m)
                            onRefreshOnly()
                        }
                    busy = false
                }
            }
        }
    ) {
        if (err.isNotBlank()) FleetAlertBanner(err)
        GFaint("${trip.fleetStr("vehicle").ifBlank { "Vehicle" }} · If any safety item is marked Problem, the vehicle goes off road immediately.")
        GField("Current odometer (km)", odo, { odo = it }, "Enter km reading")
        Text("Pre-trip check", style = G.text(12, FontWeight.SemiBold, G.p.muted))
        FleetChecklistRows(checklist, checks) { item, v -> checks = checks + (item to v) }
        GField("Notes", notes, { notes = it }, "Optional note…", lines = 2)
    }
}

@Composable
internal fun FleetEndTripDialog(
    trip: JSONObject,
    onDone: () -> Unit,
    onDismiss: () -> Unit
) {
    val scope = rememberCoroutineScope()
    var odo by remember(trip) { mutableStateOf("") }
    var notes by remember(trip) { mutableStateOf("") }
    var err by remember(trip) { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    val odoStart = trip.fleetIntOrNull("odo_start")

    GDialog(
        "End trip · ${fleetTripRoute(trip)}",
        onDismiss = { if (!busy) onDismiss() },
        footer = {
            GButton("Cancel") { if (!busy) onDismiss() }
            FleetDangerButton(if (busy) "Ending…" else "End trip", icon = Icons.Outlined.Stop) {
                if (busy) return@FleetDangerButton
                val o = odo.trim().toDoubleOrNull()
                if (o == null || o < 0) {
                    err = "Enter the ending odometer reading."
                    return@FleetDangerButton
                }
                busy = true
                err = ""
                scope.launch {
                    val body = JSONObject().put("odometer", o.roundToInt()).put("notes", notes.trim())
                    runCatching { Net.post("/app/api/fleet/trips/${trip.optInt("id")}/end", body) }
                        .onSuccess {
                            GToast.show("Trip ended")
                            onDone()
                        }
                        .onFailure {
                            val m = it.message ?: "Could not end trip."
                            err = m
                            GToast.show(m)
                        }
                    busy = false
                }
            }
        }
    ) {
        if (err.isNotBlank()) FleetAlertBanner(err)
        GFaint(trip.fleetStr("vehicle") + (if (odoStart != null) " · Started at ${fleetFmtInt(odoStart)} km" else ""))
        GField("Ending odometer (km)", odo, { odo = it }, "Enter km reading")
        GField("Notes", notes, { notes = it }, "Any issues or trip notes…", lines = 3)
    }
}

@Composable
internal fun FleetCancelTripDialog(
    trip: JSONObject,
    onDone: () -> Unit,
    onDismiss: () -> Unit
) {
    val scope = rememberCoroutineScope()
    var reason by remember(trip) { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }

    GDialog(
        "Cancel trip #${trip.optInt("id")}",
        onDismiss = { if (!busy) onDismiss() },
        footer = {
            GButton("Keep trip") { if (!busy) onDismiss() }
            FleetDangerButton(if (busy) "Cancelling…" else "Confirm cancel") {
                if (busy) return@FleetDangerButton
                busy = true
                scope.launch {
                    runCatching { Net.post("/app/api/fleet/trips/${trip.optInt("id")}/cancel", JSONObject().put("reason", reason.trim())) }
                        .onSuccess {
                            GToast.show("Trip cancelled")
                            onDone()
                        }
                        .onFailure {
                            GToast.show(it.message ?: "Could not cancel trip.")
                        }
                    busy = false
                }
            }
        }
    ) {
        GFaint("Cancel ${fleetTripRoute(trip)}?")
        GField("Reason", reason, { reason = it }, "Why is it cancelled?")
    }
}

@Composable
internal fun FleetTripModal(
    trip: JSONObject?,
    vehicles: List<JSONObject>,
    drivers: List<JSONObject>,
    onDone: () -> Unit,
    onDismiss: () -> Unit
) {
    val scope = rememberCoroutineScope()
    val tid = trip?.fleetIntOrNull("id")
    val initSt = trip?.fleetStr("start_at")?.let { parseTime(it)?.atZoneSameInstant(ZoneId.systemDefault())?.toLocalDateTime() }
    val initEn = trip?.fleetStr("end_at")?.let { parseTime(it)?.atZoneSameInstant(ZoneId.systemDefault())?.toLocalDateTime() }

    var vehicleId by remember(trip) { mutableStateOf(trip?.fleetIntOrNull("vehicle_id")?.toString() ?: "") }
    var driver by remember(trip) { mutableStateOf(trip?.fleetStr("driver") ?: "") }
    var purpose by remember(trip) { mutableStateOf(trip?.fleetStr("purpose") ?: "") }
    var origin by remember(trip) { mutableStateOf(trip?.fleetStr("origin") ?: "") }
    var destination by remember(trip) { mutableStateOf(trip?.fleetStr("destination") ?: "") }
    var startDate by remember(trip) { mutableStateOf(initSt?.toLocalDate()?.toString() ?: "") }
    var startTime by remember(trip) { mutableStateOf(initSt?.toLocalTime()?.format(DateTimeFormatter.ofPattern("HH:mm")) ?: "") }
    var endDate by remember(trip) { mutableStateOf(initEn?.toLocalDate()?.toString() ?: "") }
    var endTime by remember(trip) { mutableStateOf(initEn?.toLocalTime()?.format(DateTimeFormatter.ofPattern("HH:mm")) ?: "") }
    var pax by remember(trip) { mutableStateOf((trip?.optInt("pax", 1) ?: 1).toString()) }
    var recurring by remember(trip) { mutableStateOf(trip?.fleetStr("recurring") ?: "") }
    var passengers by remember(trip) { mutableStateOf(fleetStrList(trip?.optJSONArray("passengers")).joinToString(", ")) }
    var notes by remember(trip) { mutableStateOf(trip?.fleetStr("notes") ?: "") }

    var formErr by remember { mutableStateOf("") }
    var clashErr by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }

    fun toIsoOrNull(d: String, t: String): Any {
        if (d.isBlank()) return JSONObject.NULL
        val date = runCatching { LocalDate.parse(d) }.getOrNull() ?: return JSONObject.NULL
        val time = runCatching { LocalTime.parse(t.ifBlank { "09:00" }) }.getOrDefault(LocalTime.of(9, 0))
        return date.atTime(time).atZone(ZoneId.systemDefault()).toOffsetDateTime().toString()
    }

    fun save(force: Boolean) {
        if (busy) return
        val paxNum = (pax.ifBlank { "1" }).trim().toDoubleOrNull()
        if (paxNum == null || paxNum < 0 || paxNum > 90) {
            formErr = "Passengers count must be between 0 and 90."
            return
        }
        busy = true
        formErr = ""
        if (!force) clashErr = ""
        scope.launch {
            val paxArr = JSONArray(passengers.split(',', '\n').map { it.trim() }.filter { it.isNotBlank() })
            val body = JSONObject()
                .put("id", tid ?: JSONObject.NULL)
                .put("vehicle_id", vehicleId.toIntOrNull() ?: JSONObject.NULL)
                .put("driver", driver.trim())
                .put("purpose", purpose.trim())
                .put("origin", origin.trim())
                .put("destination", destination.trim())
                .put("pax", paxNum.roundToInt())
                .put("passengers", paxArr)
                .put("start_at", toIsoOrNull(startDate, startTime))
                .put("end_at", toIsoOrNull(endDate, endTime))
                .put("recurring", recurring.trim())
                .put("notes", notes.trim())
                .put("force", force)
            runCatching { Net.put("/app/api/fleet/trips", body) }
                .onSuccess {
                    GToast.show(if (tid != null) "Trip updated" else "Trip created")
                    onDone()
                }
                .onFailure { ex ->
                    if (ex is ApiError && ex.code == 409) {
                        clashErr = ex.message ?: "Trip clashes with another booking."
                    } else {
                        formErr = ex.message ?: "Could not save trip."
                    }
                }
            busy = false
        }
    }

    val activeVehicles = remember(vehicles) { vehicles.filter { it.fleetStr("status") != "retired" } }
    val activeDrivers = remember(drivers) { drivers.filter { it.optBoolean("active", true) } }

    GDialog(
        if (tid != null) "Edit trip #$tid" else "New trip",
        onDismiss = { if (!busy) onDismiss() },
        footer = {
            GButton("Close") { if (!busy) onDismiss() }
            GButton(if (busy) "Saving…" else "Save trip", primary = true, icon = Icons.Outlined.Check) { save(false) }
        }
    ) {
        if (formErr.isNotBlank()) FleetAlertBanner(formErr)
        if (clashErr.isNotBlank()) {
            FleetAlertBanner(clashErr, warn = true)
            GButton(if (busy) "Saving…" else "Save anyway", primary = true) { save(true) }
        }
        FleetVehiclePicker("Vehicle", vehicleId, activeVehicles, allowUnassigned = true, unassignedLabel = "— Unassigned —", showDetails = true) { vehicleId = it }
        FleetDriverSelect("Driver", driver, activeDrivers) { driver = it }
        GField("Purpose", purpose, { purpose = it }, "e.g. Airport pickup / Plant visit")
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            GField("Origin", origin, { origin = it }, "From", modifier = Modifier.weight(1f))
            GField("Destination", destination, { destination = it }, "To", modifier = Modifier.weight(1f))
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.Bottom) {
            GDateButton("Start date", startDate, { startDate = it }, allowClear = true, modifier = Modifier.weight(1f))
            GTimeButton("Start time", startTime.ifBlank { "09:00" }, { startTime = it })
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.Bottom) {
            GDateButton("End date", endDate, { endDate = it }, allowClear = true, modifier = Modifier.weight(1f))
            GTimeButton("End time", endTime.ifBlank { "11:00" }, { endTime = it })
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            GField("Passengers count", pax, { pax = it.filter(Char::isDigit).take(2) }, modifier = Modifier.weight(1f))
            GField("Recurring", recurring, { recurring = it }, "e.g. staff bus Mon-Sat 06:30", modifier = Modifier.weight(1f))
        }
        GField("Passengers", passengers, { passengers = it }, "Names separated by commas")
        GField("Notes", notes, { notes = it }, lines = 2)
    }
}

@Composable
internal fun FleetVehicleModal(
    vehicle: JSONObject?,
    drivers: List<JSONObject>,
    onDone: () -> Unit,
    onDismiss: () -> Unit
) {
    val scope = rememberCoroutineScope()
    val vid = vehicle?.fleetIntOrNull("id")
    var plate by remember(vehicle) { mutableStateOf(vehicle?.fleetStr("plate") ?: "") }
    var name by remember(vehicle) { mutableStateOf(vehicle?.fleetStr("name") ?: "") }
    var kind by remember(vehicle) { mutableStateOf(vehicle?.fleetStr("kind")?.ifBlank { "car" } ?: "car") }
    var seats by remember(vehicle) { mutableStateOf((vehicle?.optInt("seats", 4) ?: 4).toString()) }
    var site by remember(vehicle) { mutableStateOf(vehicle?.fleetStr("site") ?: "") }
    var division by remember(vehicle) { mutableStateOf(vehicle?.fleetStr("division") ?: "") }
    var status by remember(vehicle) { mutableStateOf(vehicle?.fleetStr("status")?.ifBlank { "available" } ?: "available") }
    var odometer by remember(vehicle) { mutableStateOf((vehicle?.optInt("odometer", 0) ?: 0).toString()) }
    var fuel by remember(vehicle) { mutableStateOf(vehicle?.fleetStr("fuel")?.ifBlank { "diesel" } ?: "diesel") }
    var insUntil by remember(vehicle) { mutableStateOf(vehicle?.fleetStr("insurance_until")?.take(10) ?: "") }
    var regUntil by remember(vehicle) { mutableStateOf(vehicle?.fleetStr("registration_until")?.take(10) ?: "") }
    var permUntil by remember(vehicle) { mutableStateOf(vehicle?.fleetStr("permit_until")?.take(10) ?: "") }
    var svcEvery by remember(vehicle) { mutableStateOf((vehicle?.optInt("service_every_km", 10000) ?: 10000).toString()) }
    var lastSvcKm by remember(vehicle) { mutableStateOf((vehicle?.optInt("last_service_km", 0) ?: 0).toString()) }
    var lastSvcOn by remember(vehicle) { mutableStateOf(vehicle?.fleetStr("last_service_on")?.take(10) ?: "") }
    var defDriver by remember(vehicle) { mutableStateOf(vehicle?.fleetStr("default_driver") ?: "") }
    var traccarId by remember(vehicle) { mutableStateOf(vehicle?.fleetStr("traccar_id") ?: "") }
    var notes by remember(vehicle) { mutableStateOf(vehicle?.fleetStr("notes") ?: "") }
    var err by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }

    GDialog(
        if (vid != null) "Edit ${vehicle.fleetStr("plate")}" else "Add vehicle",
        onDismiss = { if (!busy) onDismiss() },
        footer = {
            GButton("Cancel") { if (!busy) onDismiss() }
            GButton(if (busy) "Saving…" else "Save vehicle", primary = true, icon = Icons.Outlined.Check) {
                if (busy) return@GButton
                if (plate.isBlank()) {
                    err = "Plate is required."
                    return@GButton
                }
                busy = true
                err = ""
                scope.launch {
                    val seatsN = (seats.trim().toIntOrNull() ?: 4).coerceIn(1, 90)
                    val odoN = max(0, odometer.trim().toIntOrNull() ?: 0)
                    val everyN = max(0, svcEvery.trim().toIntOrNull() ?: 0)
                    val lastKmN = max(0, lastSvcKm.trim().toIntOrNull() ?: 0)
                    val body = JSONObject()
                        .put("id", vid ?: JSONObject.NULL)
                        .put("plate", plate.trim())
                        .put("name", name.trim())
                        .put("kind", kind)
                        .put("seats", seatsN)
                        .put("site", site.trim())
                        .put("division", division.trim())
                        .put("status", status)
                        .put("odometer", odoN)
                        .put("fuel", fuel)
                        .put("insurance_until", insUntil.ifBlank { JSONObject.NULL })
                        .put("registration_until", regUntil.ifBlank { JSONObject.NULL })
                        .put("permit_until", permUntil.ifBlank { JSONObject.NULL })
                        .put("service_every_km", everyN)
                        .put("last_service_km", lastKmN)
                        .put("last_service_on", lastSvcOn.ifBlank { JSONObject.NULL })
                        .put("default_driver", defDriver.trim())
                        .put("traccar_id", traccarId.trim())
                        .put("notes", notes.trim())
                    runCatching { Net.put("/app/api/fleet/vehicles", body) }
                        .onSuccess {
                            GToast.show(if (vid != null) "Vehicle updated" else "Vehicle added")
                            onDone()
                        }
                        .onFailure { err = it.message ?: "Could not save vehicle." }
                    busy = false
                }
            }
        }
    ) {
        if (err.isNotBlank()) FleetAlertBanner(err)
        GField("Plate *", plate, { plate = it })
        GField("Name / model", name, { name = it }, "e.g. Toyota Hiace 2021")
        GChoice("Type", FLEET_VEHICLE_KINDS.map { it to it }, kind) { kind = it }
        GChoice("Status", FLEET_VEHICLE_STATUSES.map { it to fleetStatusLabel(it) }, status) { status = it }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            GField("Seats", seats, { seats = it.filter(Char::isDigit).take(2) }, modifier = Modifier.weight(1f))
            GField("Odometer (km)", odometer, { odometer = it.filter(Char::isDigit) }, modifier = Modifier.weight(1f))
        }
        GChoice("Fuel type", FLEET_FUEL_TYPES.map { it to it }, fuel) { fuel = it }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            GField("Site", site, { site = it }, "head office / plant / warehouse", modifier = Modifier.weight(1f))
            GField("Division", division, { division = it }, modifier = Modifier.weight(1f))
        }
        GDateButton("Insurance until", insUntil, { insUntil = it }, allowClear = true)
        GDateButton("Registration until", regUntil, { regUntil = it }, allowClear = true)
        GDateButton("Permit until", permUntil, { permUntil = it }, allowClear = true)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            GField("Service every (km)", svcEvery, { svcEvery = it.filter(Char::isDigit) }, modifier = Modifier.weight(1f))
            GField("Last service (km)", lastSvcKm, { lastSvcKm = it.filter(Char::isDigit) }, modifier = Modifier.weight(1f))
        }
        GDateButton("Last service date", lastSvcOn, { lastSvcOn = it }, allowClear = true)
        FleetDriverSelect("Default driver", defDriver, drivers, noneLabel = "— None —") { defDriver = it }
        GField("Traccar GPS ID", traccarId, { traccarId = it })
        GField("Notes", notes, { notes = it }, lines = 2)
    }
}

@Composable
internal fun FleetDriverModal(
    driver: JSONObject?,
    onDone: () -> Unit,
    onDismiss: () -> Unit
) {
    val scope = rememberCoroutineScope()
    val isNew = driver == null
    val initUser = driver?.fleetStr("username") ?: ""
    val initName = driver?.fleetStr("name") ?: ""
    var picked by remember(driver) {
        mutableStateOf(if (initUser.isNotBlank()) listOf(Hit("user", initUser, initName.ifBlank { initUser }, "")) else emptyList())
    }
    var name by remember(driver) { mutableStateOf(initName) }
    var phone by remember(driver) { mutableStateOf(driver?.fleetStr("phone") ?: "") }
    var licNo by remember(driver) { mutableStateOf(driver?.fleetStr("licence_no") ?: "") }
    var licClass by remember(driver) { mutableStateOf(driver?.fleetStr("licence_class") ?: "") }
    var licUntil by remember(driver) { mutableStateOf(driver?.fleetStr("licence_until")?.take(10) ?: "") }
    var site by remember(driver) { mutableStateOf(driver?.fleetStr("site") ?: "") }
    var active by remember(driver) { mutableStateOf(driver?.optBoolean("active", true) ?: true) }
    var notes by remember(driver) { mutableStateOf(driver?.fleetStr("notes") ?: "") }
    var err by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }

    GDialog(
        if (isNew) "Add driver" else "Edit driver · ${initName.ifBlank { initUser }}",
        onDismiss = { if (!busy) onDismiss() },
        footer = {
            GButton("Cancel") { if (!busy) onDismiss() }
            GButton(if (busy) "Saving…" else "Save driver", primary = true, icon = Icons.Outlined.Check) {
                if (busy) return@GButton
                val uname = picked.firstOrNull()?.key?.trim() ?: ""
                if (uname.isBlank()) {
                    err = "Pick an employee account for this driver."
                    return@GButton
                }
                busy = true
                err = ""
                scope.launch {
                    val body = JSONObject()
                        .put("username", uname)
                        .put("name", name.trim())
                        .put("phone", phone.trim())
                        .put("licence_no", licNo.trim())
                        .put("licence_class", licClass.trim())
                        .put("licence_until", licUntil.ifBlank { JSONObject.NULL })
                        .put("site", site.trim())
                        .put("active", active)
                        .put("notes", notes.trim())
                    runCatching { Net.put("/app/api/fleet/drivers", body) }
                        .onSuccess {
                            GToast.show(if (isNew) "Driver saved" else "Driver updated")
                            onDone()
                        }
                        .onFailure { err = it.message ?: "Could not save driver." }
                    busy = false
                }
            }
        }
    ) {
        if (err.isNotBlank()) FleetAlertBanner(err)
        GPersonPicker(
            "Account (username) *",
            picked,
            onChange = { next ->
                picked = next.takeLast(1)
                val h = picked.firstOrNull()
                if (h != null && name.isBlank()) name = h.label
            },
            single = true,
            placeholder = "Search AD account…"
        )
        GField("Full name", name, { name = it })
        GField("Phone", phone, { phone = it })
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            GField("Licence no", licNo, { licNo = it }, modifier = Modifier.weight(1f))
            GField("Licence class", licClass, { licClass = it }, "e.g. Light / Heavy / Bus", modifier = Modifier.weight(1f))
        }
        GDateButton("Licence expiry", licUntil, { licUntil = it }, allowClear = true)
        GField("Site", site, { site = it })
        GSwitch("Active driver", active) { active = it }
        GField("Notes", notes, { notes = it }, lines = 2)
    }
}

@Composable
internal fun FleetDefectModal(
    defect: JSONObject,
    onDone: () -> Unit,
    onDismiss: () -> Unit
) {
    val scope = rememberCoroutineScope()
    var status by remember(defect) { mutableStateOf(defect.fleetStr("status").ifBlank { "open" }) }
    var cost by remember(defect) { mutableStateOf(defect.fleetDoubleOrNull("cost")?.toString() ?: "") }
    var service by remember(defect) { mutableStateOf(false) }
    var err by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }

    GDialog(
        "Update defect · ${defect.fleetStr("vehicle").ifBlank { "#${defect.optInt("vehicle_id")}" }}",
        onDismiss = { if (!busy) onDismiss() },
        footer = {
            GButton("Cancel") { if (!busy) onDismiss() }
            GButton(if (busy) "Saving…" else "Save update", primary = true, icon = Icons.Outlined.Check) {
                if (busy) return@GButton
                val costVal = if (cost.isBlank()) null else cost.trim().toDoubleOrNull()
                if (cost.isNotBlank() && (costVal == null || costVal < 0)) {
                    err = "Enter a valid repair cost."
                    return@GButton
                }
                busy = true
                err = ""
                scope.launch {
                    val body = JSONObject()
                        .put("status", status)
                        .put("cost", costVal ?: JSONObject.NULL)
                        .put("service", status == "fixed" && service)
                    runCatching { Net.put("/app/api/fleet/defects/${defect.optInt("id")}", body) }
                        .onSuccess {
                            GToast.show("Defect updated")
                            onDone()
                        }
                        .onFailure { err = it.message ?: "Could not update defect." }
                    busy = false
                }
            }
        }
    ) {
        if (err.isNotBlank()) FleetAlertBanner(err)
        Text(defect.fleetStr("title"), style = G.text(15, FontWeight.SemiBold, G.p.text))
        GChoice("Status", listOf("open" to "Open", "in_repair" to "In repair", "fixed" to "Fixed"), status) { status = it }
        GField("Repair cost", cost, { cost = it }, "Optional")
        if (status == "fixed") {
            GSwitch("Repair included a full vehicle service (resets service km & date)", service) { service = it }
        }
    }
}

@Composable
internal fun FleetVehicleDetailView(
    vehicle: JSONObject,
    reloadTick: Int,
    onEdit: () -> Unit
) {
    val p = G.p
    val vid = vehicle.optInt("id")
    var subTab by remember(vid) { mutableStateOf("trips") }
    val detail = rememberLoad(key = vid to reloadTick) {
        val trips = runCatching { Net.getObj("/app/api/fleet/trips?scope=vehicle&vehicle_id=$vid") }.getOrDefault(JSONObject())
        val fuel = runCatching { Net.getObj("/app/api/fleet/fuel?vehicle_id=$vid") }.getOrDefault(JSONObject())
        val checks = runCatching { Net.getObj("/app/api/fleet/checks?vehicle_id=$vid") }.getOrDefault(JSONObject())
        Triple(
            trips.optJSONArray("items")?.objs().orEmpty(),
            fuel.optJSONArray("items")?.objs().orEmpty(),
            checks.optJSONArray("items")?.objs().orEmpty()
        )
    }
    val trips = detail.value?.first.orEmpty()
    val fuel = detail.value?.second.orEmpty()
    val checks = detail.value?.third.orEmpty()

    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        item {
            GCard(Modifier.fillMaxWidth()) {
                @OptIn(ExperimentalLayoutApi::class)
                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    GBadge(fleetStatusLabel(vehicle.fleetStr("status")), fleetStatusTone(vehicle.fleetStr("status")))
                    vehicle.fleetStr("site").takeIf { it.isNotBlank() }?.let { GBadge(it, Tone.Neutral) }
                    vehicle.fleetStr("fuel").takeIf { it.isNotBlank() }?.let { GBadge(it, Tone.Neutral) }
                    vehicle.fleetStr("default_driver").takeIf { it.isNotBlank() }?.let { GBadge("Driver: $it", Tone.Neutral) }
                }
                Spacer(Modifier.height(10.dp))
                GButton("Edit vehicle", small = true, primary = true, icon = Icons.Outlined.Edit, onClick = onEdit)
            }
        }
        item {
            GSegmented(
                listOf("trips" to "Trips (${trips.size})", "fuel" to "Fuel (${fuel.size})", "checks" to "Checks (${checks.size})"),
                subTab
            ) { subTab = it }
        }
        if (detail.loading && detail.value == null) {
            item { GSkeleton(3) }
        } else when (subTab) {
            "trips" -> {
                if (trips.isEmpty()) item { GEmpty("No trips for this vehicle yet.") }
                else items(trips, key = { it.optInt("id") }) { t ->
                    GCard(Modifier.fillMaxWidth()) {
                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                            Text(fleetFmtDt(t.fleetStr("start_at")), style = G.num(12, FontWeight.SemiBold, p.muted))
                            GBadge(fleetStatusLabel(t.fleetStr("status")), fleetStatusTone(t.fleetStr("status")))
                        }
                        Spacer(Modifier.height(4.dp))
                        Text(fleetTripRoute(t), style = G.text(14, FontWeight.Bold, p.text))
                        val km = t.fleetIntOrNull("km")
                        GFaint("Driver: ${t.fleetStr("driver").ifBlank { "—" }} · ${t.optInt("pax", 1)} pax" + (if (km != null) " · ${fleetFmtInt(km)} km" else ""))
                    }
                }
            }
            "fuel" -> {
                if (fuel.isEmpty()) item { GEmpty("No fuel entries for this vehicle.") }
                else item {
                    GSection("Fuel entries", fuel.size) {
                        fuel.forEach { f ->
                            val odo = f.fleetIntOrNull("odometer")
                            GRow(
                                "${fleetFmtDec(f.fleetDoubleOrNull("litres"), 1)} L · ${fleetFmtDec(f.fleetDoubleOrNull("cost"), 2)} ${f.fleetStr("currency")}",
                                "${fleetFmtDt(f.fleetStr("at"))} · ${f.fleetStr("by")}" + (if (odo != null) " · ${fleetFmtInt(odo)} km" else "")
                            )
                        }
                    }
                }
            }
            "checks" -> {
                if (checks.isEmpty()) item { GEmpty("No checks recorded for this vehicle.") }
                else items(checks, key = { it.optInt("id") }) { c ->
                    val itemsObj = c.optJSONObject("items") ?: JSONObject()
                    val fails = itemsObj.keys().asSequence().filter { itemsObj.optString(it) == "fail" }.toList()
                    val ok = c.optBoolean("ok", fails.isEmpty())
                    val odo = c.fleetIntOrNull("odometer")
                    GCard(Modifier.fillMaxWidth()) {
                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                            Text(fleetFmtDt(c.fleetStr("at")), style = G.num(12, FontWeight.SemiBold, p.muted))
                            GBadge(if (ok) "All OK" else "${fails.size} failed", if (ok) Tone.Ok else Tone.Crit)
                        }
                        Spacer(Modifier.height(4.dp))
                        GFaint("By ${c.fleetStr("by")}" + (if (odo != null) " · ${fleetFmtInt(odo)} km" else ""))
                        if (fails.isNotEmpty()) {
                            Spacer(Modifier.height(4.dp))
                            Text("Failed: ${fails.joinToString(", ")}", style = G.text(13, FontWeight.SemiBold, p.crit))
                        }
                        c.fleetStr("notes").takeIf { it.isNotBlank() }?.let {
                            Spacer(Modifier.height(4.dp))
                            GFaint(it)
                        }
                    }
                }
            }
        }
        item { Spacer(Modifier.height(80.dp)) }
    }
}

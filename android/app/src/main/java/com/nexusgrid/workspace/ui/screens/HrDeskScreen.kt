package com.nexusgrid.workspace.ui.screens

import android.net.Uri
import android.provider.OpenableColumns
import android.util.Base64
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.KeyboardArrowLeft
import androidx.compose.material.icons.automirrored.outlined.KeyboardArrowRight
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.nexusgrid.workspace.data.ApiError
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.data.objs
import com.nexusgrid.workspace.ui.Downloads
import com.nexusgrid.workspace.ui.NativeNav
import com.nexusgrid.workspace.ui.kit.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.net.URLEncoder
import java.time.LocalDate
import java.time.YearMonth
import java.time.format.DateTimeFormatter
import java.util.Locale

// Native version of HR desk (frontend/src/pages/HrDesk.tsx). Backend: hr.py
// GET /app/api/hr/analytics?days=, GET /app/api/hr/profiles, PUT /app/api/hr/profiles, POST /app/api/hr/profiles/import,
// GET /app/api/hr/payslips?month=, POST /app/api/hr/payslips, DELETE /app/api/hr/payslips/{id}, GET /app/api/hr/payslips/{id}/file.

private val HR_DESK_TABS = listOf(
    "analytics" to "Analytics",
    "profiles" to "People records",
    "payslips" to "Payslips",
)
private val HR_DESK_SLIP_KINDS = listOf("Payslip", "Bonus", "Final settlement", "Tax statement")
private val HR_DESK_LEAVE_LABELS = mapOf(
    "annual" to "Annual leave",
    "sick" to "Sick leave",
    "unpaid" to "Unpaid leave",
    "other" to "Other",
)

private fun hrDeskStr(o: JSONObject?, key: String, fallback: String = ""): String =
    o?.optString(key)?.takeIf { it.isNotBlank() && it != "null" } ?: fallback

private fun hrDeskEnc(s: String): String = URLEncoder.encode(s, "UTF-8").replace("+", "%20")

private fun hrDeskDateShort(iso: String): String {
    if (iso.isBlank()) return "—"
    return runCatching {
        LocalDate.parse(iso.take(10)).format(DateTimeFormatter.ofPattern("EEE, d MMM", Locale.UK))
    }.getOrDefault(iso)
}

private fun hrDeskCsvEscape(v: String): String =
    if (v.contains(',') || v.contains('"') || v.contains('\n') || v.contains('\r')) {
        "\"${v.replace("\"", "\"\"")}\""
    } else {
        v
    }

private suspend fun hrDeskLoadOr403(path: String): JSONObject = try {
    Net.getObj(path)
} catch (e: ApiError) {
    if (e.code == 403) JSONObject().put("_forbidden", true) else throw e
}

@Composable
private fun HrDeskOnlyBox(n: NativeNav) {
    Column(Modifier.padding(14.dp)) {
        GCard(Modifier.fillMaxWidth()) {
            Text("HR only", style = G.text(17, FontWeight.Bold, G.p.text))
            Spacer(Modifier.height(6.dp))
            GFaint("This section is available only to HR team members.")
            Spacer(Modifier.height(12.dp))
            GButton("Open My HR") { n.open("/my-hr") }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun HrDeskScreen(n: NativeNav) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var tab by remember { mutableStateOf("analytics") }

    // Analytics state
    var days by remember { mutableIntStateOf(30) }
    val analyticsLoad = rememberLoad(key = "an-$days") { hrDeskLoadOr403("/app/api/hr/analytics?days=$days") }
    val anVal = analyticsLoad.value
    val anForbidden = anVal?.optBoolean("_forbidden") == true

    // Profiles state
    val profLoad = rememberLoad(key = "prof-$tab") {
        if (tab == "profiles") hrDeskLoadOr403("/app/api/hr/profiles") else null
    }
    var profQ by remember { mutableStateOf("") }
    var editing by remember { mutableStateOf<JSONObject?>(null) }
    var importOpen by remember { mutableStateOf(false) }

    // Payslips state
    var slipMonth by remember { mutableStateOf(YearMonth.now().toString()) }
    var slipKind by remember { mutableStateOf("Payslip") }
    var slipNotify by remember { mutableStateOf(true) }
    var stagedFiles by remember { mutableStateOf<List<Triple<String, String, String?>>>(emptyList()) } // (name, dataUrl, username?)
    var slipPreview by remember { mutableStateOf<JSONObject?>(null) }
    var slipBusy by remember { mutableStateOf(false) }
    var slipForbidden by remember { mutableStateOf(false) }
    var slipListMonth by remember { mutableStateOf("") }
    var slipQ by remember { mutableStateOf("") }
    var deletingSlip by remember { mutableStateOf<JSONObject?>(null) }

    val slipsLoad = rememberLoad(key = "slips-$tab-$slipListMonth") {
        if (tab == "payslips") {
            val qs = if (slipListMonth.isNotBlank()) "?month=${hrDeskEnc(slipListMonth)}" else ""
            hrDeskLoadOr403("/app/api/hr/payslips$qs")
        } else {
            null
        }
    }

    suspend fun runSlipUpload(filesToSend: List<Triple<String, String, String?>>, dryRun: Boolean) {
        if (filesToSend.isEmpty()) {
            slipPreview = null
            return
        }
        slipBusy = true
        try {
            val arr = JSONArray()
            filesToSend.forEach { (fname, dataUrl, uname) ->
                val obj = JSONObject().put("name", fname).put("data", dataUrl)
                if (!uname.isNullOrBlank()) obj.put("username", uname)
                arr.put(obj)
            }
            val body = JSONObject()
                .put("month", slipMonth)
                .put("kind", slipKind)
                .put("notify", slipNotify)
                .put("dry_run", dryRun)
                .put("files", arr)
            val res = Net.post("/app/api/hr/payslips", body)
            if (dryRun) {
                slipPreview = res
            } else {
                val nMatched = res.optJSONArray("matched")?.length() ?: 0
                GToast.show("Published $nMatched payslip${if (nMatched == 1) "" else "s"}")
                stagedFiles = emptyList()
                slipPreview = null
                slipsLoad.reload()
            }
        } catch (e: ApiError) {
            if (e.code == 403) slipForbidden = true else GToast.show(e.message ?: "Failed")
        } catch (e: Exception) {
            GToast.show(e.message ?: "Failed")
        }
        slipBusy = false
    }

    val pickPdfLauncher = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris: List<Uri> ->
        if (uris.isEmpty() || slipBusy) return@rememberLauncherForActivityResult
        scope.launch {
            val picked = mutableListOf<Triple<String, String, String?>>()
            for (u in uris) {
                runCatching {
                    withContext(Dispatchers.IO) {
                        val nm = ctx.contentResolver.query(u, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
                            if (c.moveToFirst()) c.getString(0) else null
                        } ?: "payslip.pdf"
                        val bytes = ctx.contentResolver.openInputStream(u)?.use { inp ->
                            val out = java.io.ByteArrayOutputStream()
                            val buf = ByteArray(16 * 1024)
                            var total = 0
                            while (true) {
                                val r = inp.read(buf)
                                if (r < 0) break
                                total += r
                                require(total <= 8 * 1024 * 1024) { "$nm is over 8 MB." }
                                out.write(buf, 0, r)
                            }
                            out.toByteArray()
                        } ?: error("Could not open $nm.")
                        val dataUrl = "data:application/pdf;base64," + Base64.encodeToString(bytes, Base64.NO_WRAP)
                        Triple(nm, dataUrl, null as String?)
                    }
                }.onSuccess { picked.add(it) }
                    .onFailure { GToast.show(it.message ?: "Could not read file") }
            }
            stagedFiles = picked
            if (picked.isNotEmpty()) runSlipUpload(picked, dryRun = true)
        }
    }

    if (tab == "analytics" && anForbidden) {
        GPage(
            title = "HR desk",
            sub = "",
            icon = Icons.Outlined.Badge,
            colors = G.p.accent to G.p.accent2,
            onBack = n::back,
        ) {
            HrDeskOnlyBox(n)
        }
        return
    }

    GPage(
        title = "HR desk",
        sub = "Workforce analytics, employee HR records and monthly payslips.",
        icon = Icons.Outlined.Badge,
        colors = G.p.accent to G.p.accent2,
        onBack = n::back,
        actions = {
            GButton("My team", small = true, icon = Icons.Outlined.Groups) { n.open("/team") }
            Spacer(Modifier.width(6.dp))
            GButton("My HR", small = true, icon = Icons.Outlined.Person) { n.open("/my-hr") }
        },
    ) {
        Column(Modifier.fillMaxSize()) {
            val tabIcons = mapOf("analytics" to Icons.Outlined.BarChart, "profiles" to Icons.Outlined.People, "payslips" to Icons.Outlined.ReceiptLong)
            GSectionTabs(HR_DESK_TABS.map { (k, l) -> GTab(k, l, tabIcons[k]) }, tab, Modifier.padding(bottom = 6.dp)) { tab = it }

            // ── Tab: Analytics ──
            if (tab == "analytics") {
                when {
                    anVal == null && analyticsLoad.error != null -> GError(analyticsLoad.error, analyticsLoad.reload)
                    anVal == null -> GSkeleton(4)
                    else -> PullToRefreshBox(analyticsLoad.loading, analyticsLoad.reload, Modifier.fillMaxSize()) {
                        val att = anVal.optJSONObject("attendance") ?: JSONObject()
                        val openHr = anVal.optInt("hr_requests_open", 0)
                        val lastMonth = anVal.optJSONObject("payslips_last_month") ?: JSONObject()
                        val missing = anVal.optJSONObject("records_missing") ?: JSONObject()
                        val byDiv = anVal.optJSONArray("by_division")?.objs().orEmpty()
                        val leaveBy = anVal.optJSONObject("leave_days_this_year") ?: JSONObject()
                        val probation = anVal.optJSONArray("probation_ending")?.objs().orEmpty()
                        val mostLate = att.optJSONArray("most_late")?.objs().orEmpty().filter { it.optInt("late") > 0 }
                        val mostAbsent = att.optJSONArray("most_absent")?.objs().orEmpty().filter { it.optInt("absent") > 0 }
                        val rateVal = if (att.has("rate") && !att.isNull("rate")) "${att.optDouble("rate")}%" else "—"

                        LazyColumn(
                            modifier = Modifier.fillMaxSize(),
                            contentPadding = PaddingValues(14.dp),
                            verticalArrangement = Arrangement.spacedBy(12.dp),
                        ) {
                            item {
                                GSegmented(
                                    options = listOf("30" to "Last 30 days", "60" to "Last 60 days", "90" to "Last 90 days"),
                                    selected = days.toString(),
                                ) { days = it.toIntOrNull() ?: 30 }
                            }
                            item {
                                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                        GTile("Headcount", "${anVal.optInt("headcount", 0)}", "active staff", Modifier.weight(1f))
                                        GTile(
                                            label = "Attendance rate",
                                            value = rateVal,
                                            hint = "${att.optInt("present", 0)} present · ${att.optInt("late", 0)} late · ${att.optInt("absent", 0)} absent",
                                            modifier = Modifier.weight(1f),
                                            tone = Tone.Ok,
                                        )
                                    }
                                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                        GTile(
                                            label = "Open HR requests",
                                            value = "$openHr",
                                            hint = "open or returned →",
                                            modifier = Modifier.weight(1f),
                                        )
                                        GTile(
                                            label = "Payslips (${hrDeskStr(lastMonth, "month", "last month")})",
                                            value = "${lastMonth.optInt("opened", 0)} / ${lastMonth.optInt("sent", 0)}",
                                            hint = "last month's batch",
                                            modifier = Modifier.weight(1f),
                                        )
                                    }
                                    if (openHr > 0) {
                                        GButton("Open HR requests", small = true) { n.open("/requests") }
                                    }
                                }
                            }
                            item {
                                GSection("Records to complete") {
                                    Text(
                                        "Use the CSV import in People records to fill missing fields quickly",
                                        style = G.text(12, color = G.p.muted),
                                    )
                                    Spacer(Modifier.height(6.dp))
                                    GButton("Open People records", small = true, primary = true) { tab = "profiles" }
                                    Spacer(Modifier.height(8.dp))
                                    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                        val mLm = missing.optInt("line_manager", 0)
                                        val mJd = missing.optInt("join_date", 0)
                                        val mEc = missing.optInt("emergency_contact", 0)
                                        GBadge("Missing line manager $mLm", if (mLm > 0) Tone.Warn else Tone.Ok)
                                        GBadge("Missing join date $mJd", if (mJd > 0) Tone.Warn else Tone.Ok)
                                        GBadge("Missing emergency contact $mEc", if (mEc > 0) Tone.Warn else Tone.Ok)
                                    }
                                }
                            }
                            item {
                                GSection("Headcount by division & department", byDiv.size) {
                                    if (byDiv.isEmpty()) GFaint("No staff records found.")
                                    byDiv.forEach { row ->
                                        GRow(
                                            title = hrDeskStr(row, "division", "—"),
                                            sub = hrDeskStr(row, "department", "—"),
                                            trailing = { GBadge("${row.optInt("count", 0)}", Tone.Info) },
                                        )
                                    }
                                }
                            }
                            item {
                                val keys = leaveBy.keys().asSequence().toList()
                                GSection("Leave days this year") {
                                    Text("Approved leave in ${LocalDate.now().year}", style = G.text(12, color = G.p.muted))
                                    Spacer(Modifier.height(6.dp))
                                    if (keys.isEmpty()) GFaint("No approved leave recorded this year.")
                                    keys.forEach { k ->
                                        val v = leaveBy.optDouble(k, 0.0)
                                        val vTxt = if (v % 1.0 == 0.0) v.toInt().toString() else String.format(Locale.UK, "%.1f", v)
                                        GRow(HR_DESK_LEAVE_LABELS[k] ?: k, trailing = { GBadge("$vTxt d", Tone.Info) })
                                    }
                                }
                            }
                            item {
                                GSection("Probation ending", probation.size) {
                                    Text("Within the next 45 days", style = G.text(12, color = G.p.muted))
                                    Spacer(Modifier.height(6.dp))
                                    if (probation.isEmpty()) GFaint("No probation periods ending soon.")
                                    probation.forEach { p ->
                                        val uname = hrDeskStr(p, "username")
                                        GRow(
                                            title = hrDeskStr(p, "name", uname),
                                            sub = uname,
                                            onClick = { n.open("/people/${hrDeskEnc(uname)}") },
                                            trailing = { GBadge(hrDeskDateShort(hrDeskStr(p, "ends")), Tone.Warn) },
                                        )
                                    }
                                }
                            }
                            item {
                                GSection("Most late (${att.optInt("days", days)} days)") {
                                    Text("Top 10 by late arrivals", style = G.text(12, color = G.p.muted))
                                    Spacer(Modifier.height(6.dp))
                                    if (mostLate.isEmpty()) GFaint("No late arrivals recorded in this window.")
                                    mostLate.forEach { x ->
                                        val uname = hrDeskStr(x, "username")
                                        GRow(
                                            title = hrDeskStr(x, "name", uname),
                                            sub = "${x.optInt("present", 0)} present · ${x.optInt("absent", 0)} absent",
                                            onClick = { n.open("/people/${hrDeskEnc(uname)}") },
                                            trailing = { GBadge("${x.optInt("late", 0)} late", Tone.Warn) },
                                        )
                                    }
                                }
                            }
                            item {
                                GSection("Most absent (${att.optInt("days", days)} days)") {
                                    Text("Top 10 by absences", style = G.text(12, color = G.p.muted))
                                    Spacer(Modifier.height(6.dp))
                                    if (mostAbsent.isEmpty()) GFaint("No absences recorded in this window.")
                                    mostAbsent.forEach { x ->
                                        val uname = hrDeskStr(x, "username")
                                        GRow(
                                            title = hrDeskStr(x, "name", uname),
                                            sub = "${x.optInt("present", 0)} present · ${x.optInt("late", 0)} late",
                                            onClick = { n.open("/people/${hrDeskEnc(uname)}") },
                                            trailing = { GBadge("${x.optInt("absent", 0)} absent", Tone.Crit) },
                                        )
                                    }
                                }
                            }
                            item { Spacer(Modifier.height(80.dp)) }
                        }
                    }
                }
            }

            // ── Tab: People records ──
            if (tab == "profiles") {
                val pVal = profLoad.value
                when {
                    pVal?.optBoolean("_forbidden") == true -> HrDeskOnlyBox(n)
                    pVal == null && profLoad.error != null -> GError(profLoad.error, profLoad.reload)
                    pVal == null -> GSkeleton(5)
                    else -> PullToRefreshBox(profLoad.loading, profLoad.reload, Modifier.fillMaxSize()) {
                        val profiles = pVal.optJSONArray("items")?.objs().orEmpty()
                        val q = profQ.trim().lowercase(Locale.ROOT)
                        val filtered = if (q.isEmpty()) profiles else profiles.filter { p ->
                            listOf(
                                hrDeskStr(p, "name"),
                                hrDeskStr(p, "username"),
                                hrDeskStr(p, "emp_no"),
                                hrDeskStr(p, "division"),
                                hrDeskStr(p, "department"),
                                hrDeskStr(p, "site"),
                                hrDeskStr(p, "line_manager_name"),
                                hrDeskStr(p, "line_manager"),
                            ).joinToString(" ").lowercase(Locale.ROOT).contains(q)
                        }

                        LazyColumn(
                            modifier = Modifier.fillMaxSize(),
                            contentPadding = PaddingValues(14.dp),
                            verticalArrangement = Arrangement.spacedBy(10.dp),
                        ) {
                            item {
                                GCard(Modifier.fillMaxWidth()) {
                                    Text("People records", style = G.text(16, FontWeight.Bold, G.p.text))
                                    GFaint("${filtered.size} of ${profiles.size} employees · tap a row to edit")
                                    Spacer(Modifier.height(8.dp))
                                    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                        GButton("Download template", small = true, icon = Icons.Outlined.Download) {
                                            val header = listOf("username", "emp_no", "line_manager", "join_date", "nationality", "site", "annual_days", "carry_over", "probation_months")
                                            val sb = StringBuilder().append(header.joinToString(",")).append('\n')
                                            profiles.forEach { p ->
                                                val line = listOf(
                                                    hrDeskStr(p, "username"),
                                                    hrDeskStr(p, "emp_no"),
                                                    hrDeskStr(p, "line_manager"),
                                                    hrDeskStr(p, "join_date"),
                                                    hrDeskStr(p, "nationality"),
                                                    hrDeskStr(p, "site"),
                                                    if (p.has("annual_days") && !p.isNull("annual_days")) p.optDouble("annual_days", 30.0).toString() else "30",
                                                    if (p.has("carry_over") && !p.isNull("carry_over")) p.optDouble("carry_over", 0.0).toString() else "0",
                                                    if (p.has("probation_months") && !p.isNull("probation_months")) p.optInt("probation_months", 6).toString() else "6",
                                                ).joinToString(",") { hrDeskCsvEscape(it) }
                                                sb.append(line).append('\n')
                                            }
                                            val b64 = Base64.encodeToString(sb.toString().toByteArray(Charsets.UTF_8), Base64.NO_WRAP)
                                            Downloads.save(ctx, "hr-profiles-template.csv", "text/csv", b64)?.let { GToast.show(it) }
                                        }
                                        GButton("Import CSV", small = true, primary = true, icon = Icons.Outlined.Upload) {
                                            importOpen = true
                                        }
                                    }
                                    Spacer(Modifier.height(10.dp))
                                    GSearch(profQ, { profQ = it }, "Search by name, username, emp no, site, manager…", Modifier.fillMaxWidth())
                                }
                            }
                            if (filtered.isEmpty()) {
                                item { GEmpty("No matching employee records.") }
                            }
                            items(filtered, key = { hrDeskStr(it, "username") }) { p ->
                                val uname = hrDeskStr(p, "username")
                                val name = hrDeskStr(p, "name", uname)
                                val empNo = hrDeskStr(p, "emp_no")
                                val divDept = listOf(hrDeskStr(p, "division"), hrDeskStr(p, "department")).filter { it.isNotBlank() }.joinToString(" · ")
                                val lm = hrDeskStr(p, "line_manager_name").ifBlank { hrDeskStr(p, "line_manager") }
                                val join = hrDeskStr(p, "join_date")
                                val site = hrDeskStr(p, "site")
                                val ann = if (p.has("annual_days") && !p.isNull("annual_days")) p.optDouble("annual_days", 30.0) else 30.0
                                val co = if (p.has("carry_over") && !p.isNull("carry_over")) p.optDouble("carry_over", 0.0) else 0.0
                                val leaveTxt = "${if (ann % 1.0 == 0.0) ann.toInt() else ann} d" +
                                    if (co != 0.0) " (${if (co > 0) "+" else ""}${if (co % 1.0 == 0.0) co.toInt() else co})" else ""
                                val sub = listOfNotNull(
                                    uname,
                                    empNo.takeIf { it.isNotBlank() }?.let { "#$it" },
                                    divDept.takeIf { it.isNotBlank() },
                                    lm.takeIf { it.isNotBlank() }?.let { "Mgr: $it" },
                                    site.takeIf { it.isNotBlank() },
                                    join.takeIf { it.isNotBlank() },
                                ).joinToString(" · ")
                                GCard(Modifier.fillMaxWidth(), onClick = { editing = p }) {
                                    GRow(
                                        title = name,
                                        sub = sub,
                                        leading = { GAvatar(name, uname, size = 40.dp) },
                                        trailing = { GBadge(leaveTxt, Tone.Info) },
                                    )
                                }
                            }
                            item { Spacer(Modifier.height(80.dp)) }
                        }
                    }
                }
            }

            // ── Tab: Payslips ──
            if (tab == "payslips") {
                val sVal = slipsLoad.value
                val forbidden = slipForbidden || sVal?.optBoolean("_forbidden") == true
                if (forbidden) {
                    HrDeskOnlyBox(n)
                } else {
                    val slipMonths = sVal?.optJSONArray("months")?.let { a -> (0 until a.length()).mapNotNull { a.optString(it).takeIf { s -> s.isNotBlank() && s != "null" } } }.orEmpty()
                    val slipItems = sVal?.optJSONArray("items")?.objs().orEmpty()
                    val sq = slipQ.trim().lowercase(Locale.ROOT)
                    val filteredSlips = if (sq.isEmpty()) slipItems else slipItems.filter { s ->
                        listOf(hrDeskStr(s, "name"), hrDeskStr(s, "username"), hrDeskStr(s, "file"), hrDeskStr(s, "kind"), hrDeskStr(s, "month"))
                            .joinToString(" ").lowercase(Locale.ROOT).contains(sq)
                    }
                    val canNextSlip = runCatching { YearMonth.parse(slipMonth).isBefore(YearMonth.now()) }.getOrDefault(true)

                    PullToRefreshBox(slipsLoad.loading, slipsLoad.reload, Modifier.fillMaxSize()) {
                        LazyColumn(
                            modifier = Modifier.fillMaxSize(),
                            contentPadding = PaddingValues(14.dp),
                            verticalArrangement = Arrangement.spacedBy(12.dp),
                        ) {
                            // Upload payslips card
                            item {
                                GSection("Upload payslips") {
                                    Text("Name PDFs with username or employee number", style = G.text(12, color = G.p.muted))
                                    Spacer(Modifier.height(8.dp))
                                    Row(verticalAlignment = Alignment.CenterVertically) {
                                        IconButton(onClick = {
                                            runCatching { YearMonth.parse(slipMonth).minusMonths(1).toString() }.getOrNull()?.let { slipMonth = it }
                                        }) { Icon(Icons.AutoMirrored.Outlined.KeyboardArrowLeft, "Previous month", tint = G.p.text) }
                                        Text("Month: $slipMonth", style = G.text(14, FontWeight.SemiBold, G.p.text), modifier = Modifier.weight(1f))
                                        IconButton(
                                            enabled = canNextSlip,
                                            onClick = {
                                                runCatching { YearMonth.parse(slipMonth).plusMonths(1).toString() }.getOrNull()?.let { slipMonth = it }
                                            },
                                        ) {
                                            Icon(
                                                Icons.AutoMirrored.Outlined.KeyboardArrowRight,
                                                "Next month",
                                                tint = if (canNextSlip) G.p.text else G.p.muted.copy(alpha = 0.35f),
                                            )
                                        }
                                    }
                                    Spacer(Modifier.height(6.dp))
                                    GChoice("Document kind", HR_DESK_SLIP_KINDS.map { it to it }, slipKind) { slipKind = it }
                                    Spacer(Modifier.height(6.dp))
                                    GSwitch("Notify employees when published", slipNotify) { slipNotify = it }
                                    Spacer(Modifier.height(8.dp))
                                    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                        GButton(
                                            text = if (stagedFiles.isNotEmpty()) "Selected ${stagedFiles.size} PDF(s) — choose again" else "Select PDF files",
                                            small = true,
                                            primary = stagedFiles.isEmpty(),
                                            icon = Icons.Outlined.UploadFile,
                                        ) {
                                            if (!slipBusy) pickPdfLauncher.launch(arrayOf("application/pdf"))
                                        }
                                        if (stagedFiles.isNotEmpty()) {
                                            GButton(if (slipBusy) "Checking…" else "Re-check matches", small = true, icon = Icons.Outlined.Refresh) {
                                                if (!slipBusy) scope.launch { runSlipUpload(stagedFiles, dryRun = true) }
                                            }
                                            GButton("Clear", small = true) {
                                                if (!slipBusy) {
                                                    stagedFiles = emptyList()
                                                    slipPreview = null
                                                }
                                            }
                                        }
                                    }

                                    slipPreview?.let { prev ->
                                        val unmatched = prev.optJSONArray("unmatched")?.let { a -> (0 until a.length()).map { a.optString(it) } }.orEmpty()
                                        val matched = prev.optJSONArray("matched")?.objs().orEmpty()
                                        Spacer(Modifier.height(12.dp))
                                        if (unmatched.isNotEmpty()) {
                                            Text("Unmatched (${unmatched.size}) — assign an employee manually", style = G.text(13, FontWeight.SemiBold, toneColor(Tone.Warn)))
                                            Spacer(Modifier.height(6.dp))
                                            unmatched.forEach { u ->
                                                val isInvalid = u.endsWith(" (not a PDF)") || u.endsWith(" (over 8 MB)") || u.endsWith(" (unreadable or over 8 MB)")
                                                val staged = stagedFiles.firstOrNull { it.first == u }
                                                GCard(Modifier.fillMaxWidth().padding(vertical = 4.dp), padding = PaddingValues(12.dp)) {
                                                    Text(u, style = G.text(13, FontWeight.SemiBold, G.p.text))
                                                    GFaint(if (isInvalid) "Cannot upload this file" else "Could not match filename automatically")
                                                    if (!isInvalid && staged != null) {
                                                        Spacer(Modifier.height(6.dp))
                                                        val curPick = staged.third?.let { listOf(Hit("user", it, it, "")) } ?: emptyList()
                                                        GPersonPicker(
                                                            label = "",
                                                            value = curPick,
                                                            onChange = { hits ->
                                                                val uname = hits.firstOrNull()?.key
                                                                val next = stagedFiles.map { f -> if (f.first == staged.first) Triple(f.first, f.second, uname) else f }
                                                                stagedFiles = next
                                                                scope.launch { runSlipUpload(next, dryRun = true) }
                                                            },
                                                            single = true,
                                                            placeholder = "Assign employee…",
                                                        )
                                                    }
                                                }
                                            }
                                            Spacer(Modifier.height(8.dp))
                                        }
                                        if (matched.isNotEmpty()) {
                                            Text("Matched (${matched.size})", style = G.text(13, FontWeight.SemiBold, toneColor(Tone.Ok)))
                                            matched.forEach { m ->
                                                GRow(
                                                    title = "${hrDeskStr(m, "name")} (${hrDeskStr(m, "username")})",
                                                    sub = hrDeskStr(m, "file"),
                                                    trailing = { GBadge("Ready", Tone.Ok) },
                                                )
                                            }
                                            Spacer(Modifier.height(8.dp))
                                            GButton(
                                                text = if (slipBusy) "Publishing…" else "Publish ${matched.size} payslip${if (matched.size == 1) "" else "s"}",
                                                primary = true,
                                                icon = Icons.Outlined.Check,
                                            ) {
                                                if (!slipBusy) scope.launch { runSlipUpload(stagedFiles, dryRun = false) }
                                            }
                                        }
                                    }
                                }
                            }

                            // Published payslips list
                            item {
                                GSection("Published payslips", filteredSlips.size) {
                                    Text("${filteredSlips.size} item${if (filteredSlips.size == 1) "" else "s"}", style = G.text(12, color = G.p.muted))
                                    Spacer(Modifier.height(8.dp))
                                    GSegmented(
                                        options = listOf("" to "All months") + slipMonths.map { it to it },
                                        selected = slipListMonth,
                                    ) { slipListMonth = it }
                                    Spacer(Modifier.height(8.dp))
                                    GSearch(slipQ, { slipQ = it }, "Filter by employee, username, file…", Modifier.fillMaxWidth())
                                    Spacer(Modifier.height(8.dp))
                                    when {
                                        sVal == null && slipsLoad.error != null -> GError(slipsLoad.error, slipsLoad.reload)
                                        sVal == null -> GSkeleton(3)
                                        filteredSlips.isEmpty() -> GFaint("No payslips found.")
                                        else -> filteredSlips.forEach { s ->
                                            val sid = s.optInt("id")
                                            val fname = hrDeskStr(s, "file").ifBlank { "${hrDeskStr(s, "kind", "Payslip")}_${hrDeskStr(s, "month")}.pdf" }
                                            val viewed = s.optBoolean("viewed")
                                            GRow(
                                                title = hrDeskStr(s, "name", hrDeskStr(s, "username")),
                                                sub = "${hrDeskStr(s, "month")} · ${hrDeskStr(s, "kind")} · $fname",
                                                onClick = { Downloads.fetch(ctx, "/app/api/hr/payslips/$sid/file", fname)?.let { GToast.show(it) } },
                                                trailing = {
                                                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                                                        GBadge(if (viewed) "Opened" else "Unopened", if (viewed) Tone.Ok else Tone.Neutral)
                                                        IconButton(onClick = { deletingSlip = s }) {
                                                            Icon(Icons.Outlined.DeleteOutline, "Delete payslip", tint = toneColor(Tone.Crit))
                                                        }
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
                }
            }
        }
    }

    editing?.let { p ->
        HrDeskProfileDialog(
            profile = p,
            onOpenDirectory = { uname ->
                editing = null
                n.open("/people/${hrDeskEnc(uname)}")
            },
            onDone = {
                editing = null
                profLoad.reload()
            },
            onDismiss = { editing = null },
        )
    }

    if (importOpen) {
        HrDeskCsvImportDialog(
            onImported = { profLoad.reload() },
            onDismiss = { importOpen = false },
        )
    }

    deletingSlip?.let { s ->
        val sid = s.optInt("id")
        GConfirm(
            title = "Delete payslip",
            text = "Delete ${hrDeskStr(s, "kind")} (${hrDeskStr(s, "month")}) for ${hrDeskStr(s, "name", hrDeskStr(s, "username"))}?",
            confirm = "Delete",
            danger = true,
            onDismiss = { deletingSlip = null },
        ) {
            deletingSlip = null
            scope.launch {
                runCatching { Net.delete("/app/api/hr/payslips/$sid") }
                    .onSuccess {
                        GToast.show("Payslip deleted")
                        slipsLoad.reload()
                    }.onFailure {
                        GToast.show(it.message ?: "Failed")
                    }
            }
        }
    }
}

@Composable
private fun HrDeskProfileDialog(
    profile: JSONObject,
    onOpenDirectory: (String) -> Unit,
    onDone: () -> Unit,
    onDismiss: () -> Unit,
) {
    val scope = rememberCoroutineScope()
    val uname = hrDeskStr(profile, "username")
    val name = hrDeskStr(profile, "name", uname)
    var empNo by remember(profile) { mutableStateOf(hrDeskStr(profile, "emp_no")) }
    var joinDate by remember(profile) { mutableStateOf(hrDeskStr(profile, "join_date")) }
    val initLm = hrDeskStr(profile, "line_manager")
    val initLmName = hrDeskStr(profile, "line_manager_name").ifBlank { initLm }
    var lmHits by remember(profile) {
        mutableStateOf(if (initLm.isNotBlank()) listOf(Hit("user", initLm, initLmName, "")) else emptyList())
    }
    var nationality by remember(profile) { mutableStateOf(hrDeskStr(profile, "nationality")) }
    var site by remember(profile) { mutableStateOf(hrDeskStr(profile, "site")) }
    var annualDays by remember(profile) {
        mutableStateOf(if (profile.has("annual_days") && !profile.isNull("annual_days")) profile.optDouble("annual_days", 30.0).toString() else "30")
    }
    var carryOver by remember(profile) {
        mutableStateOf(if (profile.has("carry_over") && !profile.isNull("carry_over")) profile.optDouble("carry_over", 0.0).toString() else "0")
    }
    var probationMonths by remember(profile) {
        mutableStateOf(if (profile.has("probation_months") && !profile.isNull("probation_months")) profile.optInt("probation_months", 6).toString() else "6")
    }
    var bankName by remember(profile) { mutableStateOf(hrDeskStr(profile, "bank_name")) }
    var iban by remember(profile) { mutableStateOf(hrDeskStr(profile, "iban")) }
    var notes by remember(profile) { mutableStateOf(hrDeskStr(profile, "notes")) }
    var busy by remember { mutableStateOf(false) }

    GDialog(
        title = name,
        onDismiss = onDismiss,
        footer = {
            GButton("Profile", small = true) { onOpenDirectory(uname) }
            GButton("Cancel", onClick = onDismiss)
            GButton(if (busy) "Saving…" else "Save", primary = true) {
                if (busy) return@GButton
                busy = true
                val ann = annualDays.toDoubleOrNull()?.takeIf { it.isFinite() && it >= 0.0 } ?: 30.0
                val co = carryOver.toDoubleOrNull()?.takeIf { it.isFinite() } ?: 0.0
                val prob = probationMonths.toIntOrNull()?.coerceIn(0, 12) ?: 6
                val body = JSONObject()
                    .put("username", uname)
                    .put("emp_no", empNo)
                    .put("line_manager", lmHits.firstOrNull()?.key ?: "")
                    .put("join_date", if (joinDate.isBlank()) JSONObject.NULL else joinDate)
                    .put("nationality", nationality)
                    .put("site", site)
                    .put("annual_days", ann)
                    .put("carry_over", co)
                    .put("probation_months", prob)
                    .put("bank_name", bankName)
                    .put("iban", iban)
                    .put("notes", notes)
                scope.launch {
                    runCatching { Net.put("/app/api/hr/profiles", body) }
                        .onSuccess {
                            GToast.show("Saved $name")
                            onDone()
                        }.onFailure {
                            GToast.show(it.message ?: "Save failed")
                            busy = false
                        }
                }
            }
        },
    ) {
        val sub = listOf(uname, hrDeskStr(profile, "title"), hrDeskStr(profile, "division"), hrDeskStr(profile, "department"))
            .filter { it.isNotBlank() }.joinToString(" · ")
        if (sub.isNotBlank()) GFaint(sub)
        GField("Employee number", empNo, { empNo = it.take(32) })
        GDateButton("Join date", joinDate, { joinDate = it }, allowClear = true)
        GPersonPicker("Line manager", lmHits, { lmHits = it }, single = true, placeholder = "Search manager…")
        GField("Nationality", nationality, { nationality = it.take(64) })
        GField("Site", site, { site = it.take(32) }, "Office or plant")
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            GField("Annual leave days", annualDays, { annualDays = it.filter { c -> c.isDigit() || c == '.' }.take(6) }, modifier = Modifier.weight(1f))
            GField("Carry over days", carryOver, { carryOver = it.filter { c -> c.isDigit() || c == '.' || c == '-' }.take(6) }, modifier = Modifier.weight(1f))
        }
        GField("Probation (months)", probationMonths, { probationMonths = it.filter(Char::isDigit).take(2) })
        GField("Bank name", bankName, { bankName = it.take(128) })
        GField("IBAN / account number", iban, { iban = it.take(64) })
        GField("HR notes", notes, { notes = it.take(4000) }, lines = 3)
    }
}

@Composable
private fun HrDeskCsvImportDialog(onImported: () -> Unit, onDismiss: () -> Unit) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var csvText by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var resOk by remember { mutableStateOf<Int?>(null) }
    var resErrors by remember { mutableStateOf<List<String>>(emptyList()) }

    val pickCsv = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { u: Uri? ->
        if (u == null) return@rememberLauncherForActivityResult
        scope.launch {
            runCatching {
                withContext(Dispatchers.IO) {
                    val bytes = ctx.contentResolver.openInputStream(u)?.use { inp ->
                        val out = java.io.ByteArrayOutputStream()
                        val buf = ByteArray(16 * 1024)
                        var total = 0
                        while (true) {
                            val r = inp.read(buf)
                            if (r < 0) break
                            total += r
                            require(total <= 10 * 1024 * 1024) { "CSV file is too large (max 10 MB)." }
                            out.write(buf, 0, r)
                        }
                        out.toByteArray()
                    } ?: error("Could not open CSV file.")
                    bytes.toString(Charsets.UTF_8)
                }
            }.onSuccess { text ->
                csvText = text
                resOk = null
                resErrors = emptyList()
            }.onFailure {
                GToast.show(it.message ?: "Could not read CSV")
            }
        }
    }

    GDialog(
        title = "Import people records (CSV)",
        onDismiss = onDismiss,
        footer = {
            GButton("Close", onClick = onDismiss)
            GButton(if (busy) "Importing…" else "Import CSV", primary = true) {
                if (busy || csvText.isBlank()) return@GButton
                busy = true
                scope.launch {
                    runCatching { Net.post("/app/api/hr/profiles/import", JSONObject().put("csv", csvText)) }
                        .onSuccess { res ->
                            val ok = res.optInt("ok", 0)
                            val errs = res.optJSONArray("errors")?.let { a -> (0 until a.length()).map { a.optString(it) } }.orEmpty()
                            resOk = ok
                            resErrors = errs
                            if (ok > 0) {
                                GToast.show("Updated $ok profile${if (ok == 1) "" else "s"}")
                                onImported()
                            }
                        }.onFailure {
                            GToast.show(it.message ?: "Import failed")
                        }
                    busy = false
                }
            }
        },
    ) {
        GFaint("Columns: username,emp_no,line_manager,join_date,nationality,site,annual_days,carry_over,probation_months. Blank cells keep existing values.")
        GButton("Choose .csv file", small = true, icon = Icons.Outlined.UploadFile) { pickCsv.launch("*/*") }
        GField(
            label = "CSV content",
            value = csvText,
            onChange = { csvText = it },
            placeholder = "username,emp_no,line_manager,join_date,nationality,site,annual_days,carry_over,probation_months",
            lines = 6,
        )
        resOk?.let { ok ->
            GBadge("Imported $ok row${if (ok == 1) "" else "s"} · ${resErrors.size} error${if (resErrors.size == 1) "" else "s"}", if (resErrors.isEmpty()) Tone.Ok else Tone.Warn)
            resErrors.forEach { er -> Text(er, style = G.text(12, color = toneColor(Tone.Crit))) }
        }
    }
}

package com.nexusgrid.workspace.ui.screens

import android.content.Intent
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
import androidx.compose.material.icons.automirrored.outlined.MenuBook
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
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
import java.time.LocalDate

// Native version of the dashboard's Training page (frontend/src/pages/Training.tsx). Backend: training.py
// GET /app/api/training/my, POST /app/api/training/courses/{cid}/enrol, POST /app/api/training/records/{rid}/complete,
// GET /app/api/training/records/{rid}/certificate, GET /app/api/training/courses, PUT /app/api/training/courses,
// POST /app/api/training/courses/{cid}/assign, GET /app/api/training/records, POST /app/api/training/records/{rid}/verify,
// POST /app/api/training/records/{rid}/waive, DELETE /app/api/training/records/{rid},
// GET /app/api/training/matrix, GET /app/api/training/export.csv.

private val TR_STATES = listOf(
    "due" to "Due",
    "overdue" to "Overdue",
    "unverified" to "Awaiting HR check",
    "done" to "Done",
    "expiring" to "Expiring",
    "expired" to "Expired",
    "waived" to "Waived",
)

private val TR_DEFAULT_CATS = listOf(
    "Safety", "Compliance", "Induction", "Technical", "IT & security",
    "Soft skills", "Management", "Quality", "Other",
)

private fun trStr(o: JSONObject, key: String): String =
    o.optString(key, "").takeIf { it != "null" } ?: ""

private fun trStateLabel(state: String): String =
    TR_STATES.firstOrNull { it.first == state }?.second ?: state.ifBlank { "Due" }

private fun trStateTone(state: String): Tone = when (state) {
    "overdue", "expired" -> Tone.Crit
    "due", "expiring" -> Tone.Warn
    "done" -> Tone.Ok
    "unverified" -> Tone.Info
    else -> Tone.Neutral
}

private fun trFmtHours(h: Double): String =
    if (h % 1.0 == 0.0) h.toInt().toString() else "%.1f".format(h)

private fun trOpenMaterial(ctx: android.content.Context, nav: NativeNav, raw: String) {
    val u = raw.trim()
    when {
        u.startsWith("http://") || u.startsWith("https://") ->
            runCatching { ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(u)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
        u.startsWith("/") -> nav.open(u)
    }
}

private fun trStrList(arr: JSONArray?): List<String> =
    if (arr == null) emptyList()
    else (0 until arr.length()).mapNotNull { arr.optString(it).takeIf { s -> s.isNotBlank() && s != "null" } }

private data class TrCertUpload(val name: String, val mime: String, val data: String)

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun TrainingScreen(n: NativeNav) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val myData = rememberLoad { Net.getObj("/app/api/training/my") }
    val my = myData.value
    val isAdmin = my?.optBoolean("admin") == true

    var tab by remember { mutableStateOf("my") }
    var adminView by remember { mutableStateOf("courses") }

    // Admin data
    val coursesData = rememberLoad(key = tab == "admin" && isAdmin) {
        if (tab == "admin" && isAdmin) Net.getObj("/app/api/training/courses") else null
    }
    var recCourseFilter by remember { mutableStateOf("") }
    var recStateFilter by remember { mutableStateOf("") }
    var recQ by remember { mutableStateOf("") }
    val recordsData = rememberLoad(key = Triple(tab == "admin" && isAdmin && adminView == "records", recCourseFilter to recStateFilter, recQ)) {
        if (tab == "admin" && isAdmin && adminView == "records") {
            val qs = buildList {
                if (recCourseFilter.isNotBlank()) add("course=" + Uri.encode(recCourseFilter))
                if (recStateFilter.isNotBlank()) add("state=" + Uri.encode(recStateFilter))
                if (recQ.isNotBlank()) add("q=" + Uri.encode(recQ.trim()))
            }.joinToString("&")
            Net.getObj("/app/api/training/records" + if (qs.isNotEmpty()) "?$qs" else "")
        } else null
    }
    var matDivision by remember { mutableStateOf("") }
    val matrixData = rememberLoad(key = (tab == "admin" && isAdmin && adminView == "matrix") to matDivision) {
        if (tab == "admin" && isAdmin && adminView == "matrix") {
            val qs = if (matDivision.isNotBlank()) "?division=" + Uri.encode(matDivision) else ""
            Net.getObj("/app/api/training/matrix$qs")
        } else null
    }
    var knownDivisions by remember { mutableStateOf<List<String>>(emptyList()) }
    LaunchedEffect(matrixData.value) {
        val people = matrixData.value?.optJSONArray("people")?.objs().orEmpty()
        val divs = people.mapNotNull { trStr(it, "division").takeIf { d -> d.isNotBlank() } }.distinct().sorted()
        if (divs.isNotEmpty()) knownDivisions = (knownDivisions + divs).distinct().sorted()
    }

    // Dialog states
    var completeRec by remember { mutableStateOf<JSONObject?>(null) }
    var enrolBusyId by remember { mutableStateOf<Int?>(null) }
    var editCourse by remember { mutableStateOf<JSONObject?>(null) } // null = closed, empty JSONObject = new
    var assignCourse by remember { mutableStateOf<JSONObject?>(null) }
    var waiveTarget by remember { mutableStateOf<JSONObject?>(null) }
    var removeTarget by remember { mutableStateOf<JSONObject?>(null) }
    var recActionBusyId by remember { mutableStateOf<Int?>(null) }
    var coursePickDlg by remember { mutableStateOf(false) }

    val courses = coursesData.value?.optJSONArray("items")?.objs().orEmpty()
    val categories = remember(coursesData.value) {
        trStrList(coursesData.value?.optJSONArray("categories")).ifEmpty { TR_DEFAULT_CATS }
    }

    fun reloadAll() {
        myData.reload()
        if (tab == "admin" && isAdmin) {
            coursesData.reload()
            if (adminView == "records") recordsData.reload()
            if (adminView == "matrix") matrixData.reload()
        }
    }

    GPage(
        title = "Training",
        sub = "Assigned courses, certificates, renewals and compliance tracking.",
        icon = Icons.AutoMirrored.Outlined.MenuBook,
        colors = G.p.accent to G.p.accent2,
        onBack = n::back,
        actions = {
            if (tab == "admin" && isAdmin) {
                GButton("Export CSV", small = true, icon = Icons.Outlined.Download) {
                    Downloads.fetch(ctx, "/app/api/training/export.csv", "training.csv")?.let { GToast.show(it) }
                }
                Spacer(Modifier.width(6.dp))
                GButton("New course", small = true, primary = true, icon = Icons.Outlined.Add) {
                    editCourse = JSONObject()
                }
            } else {
                GButton("Refresh", small = true, icon = Icons.Outlined.Refresh) { myData.reload() }
            }
        },
    ) {
        if (isAdmin) {
            Box(Modifier.padding(horizontal = 14.dp, vertical = 6.dp)) {
                GSegmented(listOf("my" to "My training", "admin" to "Admin"), tab) { tab = it }
            }
        }

        if (tab == "my" || !isAdmin) {
            when {
                my == null && myData.error != null -> GError(myData.error, myData.reload)
                my == null -> GSkeleton(5)
                else -> PullToRefreshBox(myData.loading, myData.reload, Modifier.fillMaxSize()) {
                    val items = my.optJSONArray("items")?.objs().orEmpty()
                    val catalogue = my.optJSONArray("catalogue")?.objs().orEmpty()
                    val hours = my.optDouble("hours", 0.0)
                    var todo = 0
                    var overdue = 0
                    var completed = 0
                    items.forEach { r ->
                        when (trStr(r, "state")) {
                            "overdue", "expired" -> { overdue++; todo++ }
                            "due", "expiring" -> todo++
                            "done", "waived" -> completed++
                        }
                    }

                    LazyColumn(
                        Modifier.fillMaxSize(),
                        contentPadding = PaddingValues(14.dp),
                        verticalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        item {
                            GTileGrid(2) {
                                GTile("To do", todo.toString(), "pending or due", Modifier.width(142.dp), if (todo > 0) Tone.Warn else Tone.Neutral)
                                GTile("Overdue", overdue.toString(), "past due date", Modifier.width(142.dp), if (overdue > 0) Tone.Crit else Tone.Neutral)
                                GTile("Completed", completed.toString(), "current & verified", Modifier.width(142.dp), Tone.Ok)
                                GTile("Training hours", trFmtHours(hours), "logged hours", Modifier.width(142.dp), Tone.Neutral)
                            }
                        }

                        // empty: the web's uppercase label and titled empty card
                        if (items.isEmpty()) item { Column { GLabel("My courses"); Spacer(Modifier.height(6.dp))
                            GEmpty("Assigned mandatory courses and certifications will show up here.", Icons.Outlined.School, title = "No training assigned right now") } }
                        else item {
                            GSection("My courses", items.size) {
                                if (items.isEmpty()) {
                                    GFaint("No training assigned to you right now.")
                                } else {
                                    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                                        items.forEach { r ->
                                            val rid = r.optInt("id")
                                            val state = trStr(r, "state")
                                            val status = trStr(r, "status")
                                            val matUrl = trStr(r, "material_url")
                                            val cert = trStr(r, "certificate")
                                            val canComplete = status != "waived"
                                            GCard(Modifier.fillMaxWidth(), padding = PaddingValues(14.dp)) {
                                                FlowRow(
                                                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                                                    verticalArrangement = Arrangement.spacedBy(6.dp),
                                                ) {
                                                    GBadge(trStateLabel(state), trStateTone(state))
                                                    trStr(r, "category").takeIf { it.isNotBlank() }?.let { GBadge(it, Tone.Neutral) }
                                                    if (r.optBoolean("mandatory")) GBadge("Mandatory", Tone.Info)
                                                }
                                                Spacer(Modifier.height(6.dp))
                                                Text(trStr(r, "course"), style = G.text(15, FontWeight.Bold, G.p.text))
                                                val meta = listOfNotNull(
                                                    trStr(r, "due").takeIf { it.isNotBlank() }?.let { "Due: $it" },
                                                    trStr(r, "completed_on").takeIf { it.isNotBlank() }?.let { "Completed: $it" },
                                                    trStr(r, "expires").takeIf { it.isNotBlank() }?.let { "Expires: $it" },
                                                    trStr(r, "score").takeIf { it.isNotBlank() }?.let { "Score: $it" },
                                                    trStr(r, "verified_by").takeIf { it.isNotBlank() }?.let { "Verified by $it" },
                                                )
                                                if (meta.isNotEmpty()) {
                                                    Spacer(Modifier.height(4.dp))
                                                    Text(meta.joinToString(" · "), style = G.text(12, color = G.p.muted))
                                                }
                                                trStr(r, "notes").takeIf { it.isNotBlank() }?.let { notes ->
                                                    Spacer(Modifier.height(4.dp))
                                                    Text(notes, style = G.text(12, color = G.p.muted))
                                                }
                                                if (matUrl.isNotBlank() || cert.isNotBlank() || canComplete) {
                                                    Spacer(Modifier.height(10.dp))
                                                    FlowRow(
                                                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                                                        verticalArrangement = Arrangement.spacedBy(8.dp),
                                                    ) {
                                                        if (matUrl.startsWith("http://") || matUrl.startsWith("https://") || matUrl.startsWith("/")) {
                                                            GButton("Material", small = true, icon = Icons.Outlined.OpenInNew) {
                                                                trOpenMaterial(ctx, n, matUrl)
                                                            }
                                                        }
                                                        if (cert.isNotBlank()) {
                                                            GButton("Certificate", small = true, icon = Icons.Outlined.Description) {
                                                                Downloads.fetch(ctx, "/app/api/training/records/$rid/certificate", cert)
                                                                    ?.let { GToast.show(it) }
                                                            }
                                                        }
                                                        if (canComplete) {
                                                            GButton(
                                                                if (status == "completed") "Update" else "Mark done",
                                                                small = true,
                                                                primary = true,
                                                                icon = Icons.Outlined.Check,
                                                            ) { completeRec = r }
                                                        }
                                                    }
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        }

                        if (catalogue.isEmpty()) item { Column { GLabel("Available courses"); Spacer(Modifier.height(6.dp))
                            GEmpty("Check back later when new optional courses are published.", Icons.Outlined.MenuBook, title = "No self-enrolment courses available") } }
                        else item {
                            GSection("Available courses", catalogue.size) {
                                if (catalogue.isEmpty()) {
                                    GFaint("No additional courses available for self-enrolment.")
                                } else {
                                    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                                        catalogue.forEach { c ->
                                            val cid = c.optInt("id")
                                            val title = trStr(c, "title")
                                            val desc = trStr(c, "description").ifBlank { trStr(c, "provider").ifBlank { "Self-enrol course" } }
                                            val matUrl = trStr(c, "material_url")
                                            val validM = c.optInt("valid_months")
                                            val hrs = c.optInt("hours")
                                            GCard(Modifier.fillMaxWidth(), padding = PaddingValues(14.dp)) {
                                                Text(title, style = G.text(15, FontWeight.Bold, G.p.text))
                                                Spacer(Modifier.height(2.dp))
                                                Text(desc, style = G.text(13, color = G.p.muted), maxLines = 3, overflow = TextOverflow.Ellipsis)
                                                Spacer(Modifier.height(6.dp))
                                                FlowRow(
                                                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                                                    verticalArrangement = Arrangement.spacedBy(6.dp),
                                                ) {
                                                    trStr(c, "category").takeIf { it.isNotBlank() }?.let { GBadge(it, Tone.Neutral) }
                                                    if (c.optBoolean("mandatory")) GBadge("Mandatory", Tone.Info)
                                                    trStr(c, "provider").takeIf { it.isNotBlank() }?.let { GBadge(it, Tone.Neutral) }
                                                    if (hrs > 0) GBadge("$hrs h", Tone.Neutral)
                                                    GBadge(if (validM > 0) "Valid $validM mo" else "No expiry", Tone.Neutral)
                                                }
                                                if (matUrl.isNotBlank() || c.optBoolean("self_enrol")) {
                                                    Spacer(Modifier.height(10.dp))
                                                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                                        if (matUrl.startsWith("http://") || matUrl.startsWith("https://") || matUrl.startsWith("/")) {
                                                            GButton("Material", small = true, icon = Icons.Outlined.OpenInNew) {
                                                                trOpenMaterial(ctx, n, matUrl)
                                                            }
                                                        }
                                                        if (c.optBoolean("self_enrol")) {
                                                            GButton(
                                                                if (enrolBusyId == cid) "Enrolling…" else "Enrol",
                                                                small = true,
                                                                primary = true,
                                                                icon = Icons.Outlined.Add,
                                                            ) {
                                                                if (enrolBusyId != null) return@GButton
                                                                enrolBusyId = cid
                                                                scope.launch {
                                                                    runCatching { Net.post("/app/api/training/courses/$cid/enrol") }
                                                                        .onSuccess { res ->
                                                                            GToast.show(if (res.optInt("added") > 0) "Enrolled in $title" else "Already enrolled in $title")
                                                                            myData.reload()
                                                                        }
                                                                        .onFailure { GToast.show(it.message ?: "Could not enrol.") }
                                                                    enrolBusyId = null
                                                                }
                                                            }
                                                        }
                                                    }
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
            }
        } else {
            // Admin tab
            Column(Modifier.fillMaxSize()) {
                Box(Modifier.padding(horizontal = 14.dp, vertical = 4.dp)) {
                    GSegmented(
                        listOf("courses" to "Courses", "records" to "Records", "matrix" to "Matrix"),
                        adminView,
                    ) { adminView = it }
                }

                when (adminView) {
                    "courses" -> {
                        val cd = coursesData.value
                        when {
                            cd == null && coursesData.error != null -> GError(coursesData.error, coursesData.reload)
                            cd == null -> GSkeleton(4)
                            else -> PullToRefreshBox(coursesData.loading, coursesData.reload, Modifier.fillMaxSize()) {
                                LazyColumn(
                                    Modifier.fillMaxSize(),
                                    contentPadding = PaddingValues(14.dp),
                                    verticalArrangement = Arrangement.spacedBy(12.dp),
                                ) {
                                    item {
                                        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                                            Text("Courses", style = G.text(16, FontWeight.Bold, G.p.text), modifier = Modifier.weight(1f))
                                            GFaint("${courses.size} configured")
                                            Spacer(Modifier.width(8.dp))
                                            GButton("Refresh", small = true, icon = Icons.Outlined.Refresh) { coursesData.reload() }
                                        }
                                    }
                                    if (courses.isEmpty()) {
                                        item { GEmpty("No courses yet. Create one with \"New course\".") }
                                    } else {
                                        items(courses, key = { it.optInt("id") }) { c ->
                                            val active = c.optBoolean("active", true)
                                            val hrs = c.optInt("hours")
                                            val validM = c.optInt("valid_months")
                                            val assigned = c.optInt("assigned")
                                            val done = c.optInt("done")
                                            val over = c.optInt("overdue")
                                            GCard(Modifier.fillMaxWidth()) {
                                                Text(
                                                    trStr(c, "title"),
                                                    style = G.text(15, FontWeight.Bold, if (active) G.p.text else G.p.muted),
                                                )
                                                val subBits = listOfNotNull(
                                                    trStr(c, "provider").takeIf { it.isNotBlank() },
                                                    if (hrs > 0) "$hrs h" else null,
                                                    if (c.optBoolean("mandatory")) "Mandatory" else null,
                                                    if (c.optBoolean("self_enrol")) "Self-enrol" else null,
                                                    if (!active) "Inactive" else null,
                                                )
                                                if (subBits.isNotEmpty()) {
                                                    Text(subBits.joinToString(" · "), style = G.text(12, color = G.p.muted))
                                                }
                                                Spacer(Modifier.height(6.dp))
                                                FlowRow(
                                                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                                                    verticalArrangement = Arrangement.spacedBy(6.dp),
                                                ) {
                                                    trStr(c, "category").takeIf { it.isNotBlank() }?.let { GBadge(it, Tone.Neutral) }
                                                    GBadge(if (validM > 0) "Valid $validM mo" else "Never expires", Tone.Neutral)
                                                    GBadge("$assigned assigned", Tone.Info)
                                                    GBadge("$done done", Tone.Ok)
                                                    if (over > 0) GBadge("$over overdue", Tone.Crit)
                                                }
                                                Spacer(Modifier.height(4.dp))
                                                GFaint("Audience: ${trStr(c, "audience_text").ifBlank { "Manual" }}")
                                                Spacer(Modifier.height(10.dp))
                                                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                                    GButton("Assign", small = true, primary = true, icon = Icons.Outlined.PersonAdd) { assignCourse = c }
                                                    GButton("Edit", small = true, icon = Icons.Outlined.Edit) { editCourse = c }
                                                }
                                            }
                                        }
                                    }
                                    item { Spacer(Modifier.height(80.dp)) }
                                }
                            }
                        }
                    }

                    "records" -> {
                        val rd = recordsData.value
                        val recs = rd?.optJSONArray("items")?.objs().orEmpty()
                        val selectedCourseName = courses.firstOrNull { it.optInt("id").toString() == recCourseFilter }?.let { trStr(it, "title") } ?: "All courses"
                        Column(Modifier.fillMaxSize()) {
                            Column(Modifier.padding(horizontal = 14.dp, vertical = 6.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                                    GSearch(recQ, { recQ = it }, "Search person or course…", Modifier.weight(1f))
                                    GButton("Refresh", small = true, icon = Icons.Outlined.Refresh) { recordsData.reload() }
                                }
                                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(6.dp), itemVerticalAlignment = Alignment.CenterVertically) {
                                    GButton("Course: $selectedCourseName", small = true) { coursePickDlg = true }
                                    if (recCourseFilter.isNotBlank() || recStateFilter.isNotBlank()) {
                                        GButton("Clear", small = true) { recCourseFilter = ""; recStateFilter = "" }
                                    }
                                }
                                Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                    GChoice("", listOf("" to "All states") + TR_STATES, recStateFilter) { recStateFilter = it }
                                }
                            }

                            when {
                                rd == null && recordsData.error != null -> GError(recordsData.error, recordsData.reload)
                                rd == null -> GSkeleton(5)
                                else -> PullToRefreshBox(recordsData.loading, recordsData.reload, Modifier.fillMaxSize()) {
                                    LazyColumn(
                                        Modifier.fillMaxSize(),
                                        contentPadding = PaddingValues(14.dp),
                                        verticalArrangement = Arrangement.spacedBy(10.dp),
                                    ) {
                                        if (recs.isEmpty()) {
                                            item { GEmpty("No training records match these filters.") }
                                        } else {
                                            items(recs, key = { it.optInt("id") }) { r ->
                                                val rid = r.optInt("id")
                                                val state = trStr(r, "state")
                                                val status = trStr(r, "status")
                                                val verifiedBy = trStr(r, "verified_by")
                                                val cert = trStr(r, "certificate")
                                                val div = trStr(r, "division")
                                                val uname = trStr(r, "username")
                                                GCard(Modifier.fillMaxWidth(), padding = PaddingValues(14.dp)) {
                                                    FlowRow(
                                                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                                                        verticalArrangement = Arrangement.spacedBy(6.dp),
                                                    ) {
                                                        GBadge(trStateLabel(state), trStateTone(state))
                                                        trStr(r, "category").takeIf { it.isNotBlank() }?.let { GBadge(it, Tone.Neutral) }
                                                        if (r.optBoolean("mandatory")) GBadge("Mandatory", Tone.Info)
                                                    }
                                                    Spacer(Modifier.height(6.dp))
                                                    Text("${trStr(r, "name").ifBlank { uname }} · ${trStr(r, "course")}", style = G.text(15, FontWeight.Bold, G.p.text))
                                                    val meta = listOfNotNull(
                                                        "@$uname" + if (div.isNotBlank()) " ($div)" else "",
                                                        trStr(r, "due").takeIf { it.isNotBlank() }?.let { "Due: $it" },
                                                        trStr(r, "completed_on").takeIf { it.isNotBlank() }?.let { "Completed: $it" },
                                                        trStr(r, "expires").takeIf { it.isNotBlank() }?.let { "Expires: $it" },
                                                        trStr(r, "score").takeIf { it.isNotBlank() }?.let { "Score: $it" },
                                                        verifiedBy.takeIf { it.isNotBlank() }?.let { "Verified by $it" },
                                                    )
                                                    Spacer(Modifier.height(4.dp))
                                                    Text(meta.joinToString(" · "), style = G.text(12, color = G.p.muted))
                                                    trStr(r, "notes").takeIf { it.isNotBlank() }?.let { notes ->
                                                        Spacer(Modifier.height(4.dp))
                                                        Text(notes, style = G.text(12, color = G.p.muted))
                                                    }
                                                    Spacer(Modifier.height(10.dp))
                                                    FlowRow(
                                                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                                                        verticalArrangement = Arrangement.spacedBy(8.dp),
                                                    ) {
                                                        if (cert.isNotBlank()) {
                                                            GButton("Certificate", small = true, icon = Icons.Outlined.Description) {
                                                                Downloads.fetch(ctx, "/app/api/training/records/$rid/certificate", cert)
                                                                    ?.let { GToast.show(it) }
                                                            }
                                                        }
                                                        if (state == "unverified" || (status == "completed" && verifiedBy.isBlank())) {
                                                            GButton(
                                                                if (recActionBusyId == rid) "Verifying…" else "Verify",
                                                                small = true,
                                                                primary = true,
                                                                icon = Icons.Outlined.Check,
                                                            ) {
                                                                if (recActionBusyId != null) return@GButton
                                                                recActionBusyId = rid
                                                                scope.launch {
                                                                    runCatching { Net.post("/app/api/training/records/$rid/verify") }
                                                                        .onSuccess { GToast.show("Record verified"); reloadAll() }
                                                                        .onFailure { GToast.show(it.message ?: "Could not verify record.") }
                                                                    recActionBusyId = null
                                                                }
                                                            }
                                                        }
                                                        if (status != "waived") {
                                                            GButton("Waive", small = true) { waiveTarget = r }
                                                        }
                                                        GButton("Remove", small = true, icon = Icons.Outlined.Delete) { removeTarget = r }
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

                    else -> {
                        // Matrix view
                        val md = matrixData.value
                        Column(Modifier.fillMaxSize()) {
                            Row(
                                Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 6.dp),
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Box(Modifier.weight(1f).horizontalScroll(rememberScrollState())) {
                                    GChoice("", listOf("" to "All divisions") + knownDivisions.map { it to it }, matDivision) { matDivision = it }
                                }
                                GButton("Refresh", small = true, icon = Icons.Outlined.Refresh) { matrixData.reload() }
                            }

                            when {
                                md == null && matrixData.error != null -> GError(matrixData.error, matrixData.reload)
                                md == null -> GSkeleton(5)
                                else -> PullToRefreshBox(matrixData.loading, matrixData.reload, Modifier.fillMaxSize()) {
                                    val mCourses = md.optJSONArray("courses")?.objs().orEmpty()
                                    val mPeople = md.optJSONArray("people")?.objs().orEmpty()
                                    val comp = Math.round(md.optDouble("compliance", 100.0)).toInt()
                                    val compliantCount = mPeople.count { it.optBoolean("compliant") }
                                    LazyColumn(
                                        Modifier.fillMaxSize(),
                                        contentPadding = PaddingValues(14.dp),
                                        verticalArrangement = Arrangement.spacedBy(12.dp),
                                    ) {
                                        item {
                                            GTileGrid(2) {
                                                GTile(
                                                    "Compliance",
                                                    "$comp%",
                                                    "mandatory courses",
                                                    Modifier.width(142.dp),
                                                    if (comp >= 85) Tone.Ok else if (comp >= 65) Tone.Warn else Tone.Crit,
                                                )
                                                GTile("People", mPeople.size.toString(), "$compliantCount compliant", Modifier.width(142.dp))
                                                GTile("Mandatory courses", mCourses.size.toString(), "tracked", Modifier.width(142.dp))
                                            }
                                        }
                                        item {
                                            GButton("Open full page", small = true, icon = Icons.Outlined.OpenInNew) { n.web("/training?tab=admin") }
                                        }
                                        if (mPeople.isEmpty() || mCourses.isEmpty()) {
                                            item { GEmpty("No mandatory courses or people in this view.") }
                                        } else {
                                            items(mPeople, key = { trStr(it, "username") }) { person ->
                                                val pName = trStr(person, "name").ifBlank { trStr(person, "username") }
                                                val pDiv = trStr(person, "division")
                                                val pComp = person.optBoolean("compliant")
                                                val pScore = Math.round(person.optDouble("score", 0.0)).toInt()
                                                val states = person.optJSONObject("states") ?: JSONObject()
                                                GCard(Modifier.fillMaxWidth(), padding = PaddingValues(14.dp)) {
                                                    Row(verticalAlignment = Alignment.CenterVertically) {
                                                        Column(Modifier.weight(1f)) {
                                                            Text(pName, style = G.text(15, FontWeight.Bold, G.p.text))
                                                            if (pDiv.isNotBlank()) GFaint(pDiv)
                                                        }
                                                        GBadge("$pScore%", if (pComp) Tone.Ok else Tone.Warn)
                                                    }
                                                    Spacer(Modifier.height(8.dp))
                                                    FlowRow(
                                                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                                                        verticalArrangement = Arrangement.spacedBy(6.dp),
                                                    ) {
                                                        mCourses.forEach { c ->
                                                            val cid = c.optInt("id").toString()
                                                            val st = trStr(states, cid)
                                                            val cTitle = trStr(c, "title")
                                                            if (st.isNotBlank()) {
                                                                GBadge("$cTitle: ${trStateLabel(st)}", trStateTone(st))
                                                            } else {
                                                                GBadge("$cTitle: —", Tone.Neutral)
                                                            }
                                                        }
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
            }
        }
    }

    // Mark training done dialog
    completeRec?.let { r ->
        TrCompleteDialog(
            rec = r,
            onDismiss = { completeRec = null },
            onDone = { completeRec = null; reloadAll() },
        )
    }

    // Course editor dialog
    editCourse?.let { c ->
        TrCourseDialog(
            course = c,
            categories = categories,
            onDismiss = { editCourse = null },
            onDone = { editCourse = null; reloadAll() },
        )
    }

    // Assign course dialog
    assignCourse?.let { c ->
        TrAssignDialog(
            course = c,
            onDismiss = { assignCourse = null },
            onDone = { assignCourse = null; reloadAll() },
        )
    }

    // Waive dialog
    waiveTarget?.let { r ->
        var reason by remember(r) { mutableStateOf("") }
        var busy by remember(r) { mutableStateOf(false) }
        GDialog(
            title = "Waive training",
            onDismiss = { if (!busy) waiveTarget = null },
            footer = {
                GButton("Cancel") { if (!busy) waiveTarget = null }
                GButton(if (busy) "Saving…" else "Waive", primary = true) {
                    if (busy) return@GButton
                    if (reason.trim().length < 3) {
                        GToast.show("Enter a reason for waiving.")
                        return@GButton
                    }
                    busy = true
                    scope.launch {
                        runCatching { Net.post("/app/api/training/records/${r.optInt("id")}/waive", JSONObject().put("reason", reason.trim())) }
                            .onSuccess { GToast.show("Requirement waived"); waiveTarget = null; reloadAll() }
                            .onFailure { GToast.show(it.message ?: "Could not waive record."); busy = false }
                    }
                }
            },
        ) {
            Text(
                "Waive ${trStr(r, "course")} for ${trStr(r, "name").ifBlank { trStr(r, "username") }}.",
                style = G.text(13, color = G.p.text),
            )
            GField("Reason *", reason, { reason = it }, "e.g. Equivalent external certificate provided", lines = 3)
        }
    }

    // Remove record confirm
    removeTarget?.let { r ->
        GConfirm(
            title = "Remove record",
            text = "Remove ${trStr(r, "course")} for ${trStr(r, "name").ifBlank { trStr(r, "username") }}? This cannot be undone.",
            confirm = "Remove",
            danger = true,
            onDismiss = { removeTarget = null },
            onConfirm = {
                val rid = r.optInt("id")
                removeTarget = null
                scope.launch {
                    runCatching { Net.delete("/app/api/training/records/$rid") }
                        .onSuccess { GToast.show("Record removed"); reloadAll() }
                        .onFailure { GToast.show(it.message ?: "Could not remove record.") }
                }
            },
        )
    }

    // Course filter picker for Admin -> Records
    if (coursePickDlg) {
        GDialog("Filter by course", { coursePickDlg = false }, footer = { GButton("Close") { coursePickDlg = false } }) {
            GRow("All courses", onClick = { recCourseFilter = ""; coursePickDlg = false })
            courses.forEach { c ->
                val cid = c.optInt("id").toString()
                GRow(
                    trStr(c, "title"),
                    trStr(c, "category"),
                    onClick = { recCourseFilter = cid; coursePickDlg = false },
                    trailing = { if (recCourseFilter == cid) GBadge("Selected", Tone.Info) },
                )
            }
        }
    }
}

@Composable
private fun TrCompleteDialog(rec: JSONObject, onDismiss: () -> Unit, onDone: () -> Unit) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var compDate by remember(rec) { mutableStateOf(LocalDate.now().toString()) }
    var score by remember(rec) { mutableStateOf(trStr(rec, "score")) }
    var notes by remember(rec) { mutableStateOf(trStr(rec, "notes")) }
    var upload by remember(rec) { mutableStateOf<TrCertUpload?>(null) }
    var busy by remember(rec) { mutableStateOf(false) }

    val pick = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { u: Uri? ->
        if (u == null) return@rememberLauncherForActivityResult
        scope.launch {
            runCatching {
                withContext(Dispatchers.IO) {
                    val nm = ctx.contentResolver.query(u, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)
                        ?.use { c -> if (c.moveToFirst()) c.getString(0) else null } ?: "certificate"
                    val mime = ctx.contentResolver.getType(u) ?: "application/octet-stream"
                    val bytes = ctx.contentResolver.openInputStream(u)?.use { it.readBytes() }
                        ?: error("Could not read the selected file.")
                    require(bytes.size <= 12 * 1024 * 1024) { "Files must be under 12 MB." }
                    TrCertUpload(nm, mime, Base64.encodeToString(bytes, Base64.NO_WRAP))
                }
            }.onSuccess { upload = it }.onFailure { GToast.show(it.message ?: "Could not attach file.") }
        }
    }

    GDialog(
        title = "Mark training done",
        onDismiss = { if (!busy) onDismiss() },
        footer = {
            GButton("Cancel") { if (!busy) onDismiss() }
            GButton(if (busy) "Saving…" else "Save", primary = true, icon = Icons.Outlined.Check) {
                if (busy) return@GButton
                if (compDate.isBlank()) {
                    GToast.show("Completion date is required.")
                    return@GButton
                }
                busy = true
                val body = JSONObject()
                    .put("completed_on", compDate)
                    .put("score", score.trim())
                    .put("notes", notes.trim())
                upload?.let { f ->
                    body.put("file", JSONObject().put("name", f.name).put("mime", f.mime).put("data", f.data))
                }
                scope.launch {
                    runCatching { Net.post("/app/api/training/records/${rec.optInt("id")}/complete", body) }
                        .onSuccess { GToast.show("Training marked as completed"); onDone() }
                        .onFailure { GToast.show(it.message ?: "Could not update training record."); busy = false }
                }
            }
        },
    ) {
        Text(trStr(rec, "course"), style = G.text(14, FontWeight.SemiBold, G.p.text))
        GDateButton("Completed on *", compDate, { compDate = it })
        GField("Score / result", score, { score = it }, "e.g. 95% or Pass")
        GField("Notes", notes, { notes = it }, "Trainer, reference number or remarks…", lines = 3)
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text("Certificate (optional)", style = G.text(12, FontWeight.SemiBold, G.p.muted))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                GButton(upload?.name ?: "Choose file", small = true, icon = Icons.Outlined.UploadFile) {
                    pick.launch("*/*")
                }
                if (upload != null) {
                    GButton("Remove", small = true) { upload = null }
                }
            }
        }
    }
}

@Composable
private fun TrCourseDialog(course: JSONObject, categories: List<String>, onDismiss: () -> Unit, onDone: () -> Unit) {
    val scope = rememberCoroutineScope()
    val editId = course.optInt("id").takeIf { it > 0 }
    val aud = course.optJSONObject("audience") ?: JSONObject()

    var title by remember(course) { mutableStateOf(trStr(course, "title")) }
    var category by remember(course) {
        mutableStateOf(trStr(course, "category").ifBlank { categories.firstOrNull() ?: "Other" })
    }
    var provider by remember(course) { mutableStateOf(trStr(course, "provider")) }
    var desc by remember(course) { mutableStateOf(trStr(course, "description")) }
    var matUrl by remember(course) { mutableStateOf(trStr(course, "material_url")) }
    var hours by remember(course) { mutableStateOf(if (editId != null) course.optInt("hours", 1).toString() else "1") }
    var validMonths by remember(course) { mutableStateOf(if (editId != null) course.optInt("valid_months", 0).toString() else "0") }
    var dueDays by remember(course) { mutableStateOf(if (editId != null) course.optInt("due_days", 30).toString() else "30") }
    var mandatory by remember(course) { mutableStateOf(course.optBoolean("mandatory", false)) }
    var selfEnrol by remember(course) { mutableStateOf(if (course.has("self_enrol")) course.optBoolean("self_enrol", true) else true) }
    var active by remember(course) { mutableStateOf(if (course.has("active")) course.optBoolean("active", true) else true) }
    var audAll by remember(course) { mutableStateOf(aud.optBoolean("all", false)) }
    var audGroups by remember(course) { mutableStateOf(trStrList(aud.optJSONArray("groups")).joinToString(", ")) }
    var audTitles by remember(course) { mutableStateOf(trStrList(aud.optJSONArray("titles")).joinToString(", ")) }
    var audUsers by remember(course) {
        mutableStateOf(trStrList(aud.optJSONArray("users")).map { Hit("user", it, it, "") })
    }
    var busy by remember(course) { mutableStateOf(false) }

    GDialog(
        title = if (editId != null) "Edit course" else "New course",
        onDismiss = { if (!busy) onDismiss() },
        footer = {
            GButton("Cancel") { if (!busy) onDismiss() }
            GButton(if (busy) "Saving…" else "Save course", primary = true, icon = Icons.Outlined.Check) {
                if (busy) return@GButton
                if (title.trim().length < 2) {
                    GToast.show("Course title is required.")
                    return@GButton
                }
                val audObj = if (audAll) {
                    JSONObject().put("all", true)
                } else {
                    JSONObject()
                        .put("all", false)
                        .put("groups", JSONArray(audGroups.split(",").map { it.trim() }.filter { it.isNotBlank() }))
                        .put("titles", JSONArray(audTitles.split(",").map { it.trim() }.filter { it.isNotBlank() }))
                        .put("users", JSONArray(audUsers.map { it.key }))
                }
                val payload = JSONObject()
                    .apply { if (editId != null) put("id", editId) }
                    .put("title", title.trim())
                    .put("category", category.trim().ifBlank { "Other" })
                    .put("description", desc.trim())
                    .put("provider", provider.trim())
                    .put("hours", (hours.toIntOrNull() ?: 0).coerceAtLeast(0))
                    .put("mandatory", mandatory)
                    .put("self_enrol", selfEnrol)
                    .put("valid_months", (validMonths.toIntOrNull() ?: 0).coerceAtLeast(0))
                    .put("due_days", (dueDays.toIntOrNull() ?: 30).coerceIn(1, 730))
                    .put("audience", audObj)
                    .put("material_url", matUrl.trim())
                    .put("active", active)

                busy = true
                scope.launch {
                    runCatching { Net.put("/app/api/training/courses", payload) }
                        .onSuccess {
                            GToast.show(if (editId != null) "Course updated" else "Course created")
                            onDone()
                        }
                        .onFailure { GToast.show(it.message ?: "Could not save course."); busy = false }
                }
            }
        },
    ) {
        GField("Title *", title, { title = it }, "e.g. Fire Safety & Evacuation")
        GChoice("Category", categories.map { it to it }, category) { category = it }
        GField("Provider", provider, { provider = it }, "Internal / external trainer")
        GField("Description", desc, { desc = it }, "What staff learn and what certificate is needed…", lines = 3)
        GField("Material URL", matUrl, { matUrl = it }, "https://…")
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            GField("Hours", hours, { v -> hours = v.filter(Char::isDigit).take(4) }, modifier = Modifier.weight(1f))
            GField("Valid mo", validMonths, { v -> validMonths = v.filter(Char::isDigit).take(3) }, modifier = Modifier.weight(1f))
            GField("Due days", dueDays, { v -> dueDays = v.filter(Char::isDigit).take(3) }, modifier = Modifier.weight(1f))
        }
        GSwitch("Mandatory", mandatory) { mandatory = it }
        GSwitch("Allow self-enrol", selfEnrol) { selfEnrol = it }
        GSwitch("Active", active) { active = it }
        Text("Audience", style = G.text(12, FontWeight.SemiBold, G.p.muted))
        GSwitch("Everyone", audAll) { audAll = it }
        if (!audAll) {
            GField("Groups (comma-separated)", audGroups, { audGroups = it }, "e.g. Drivers, Plant Operators, HR")
            GField("Job titles (comma-separated)", audTitles, { audTitles = it }, "e.g. Driver, Supervisor")
            GPersonPicker("Specific people", audUsers, { audUsers = it }, placeholder = "Search person to add to audience…")
        }
    }
}

@Composable
private fun TrAssignDialog(course: JSONObject, onDismiss: () -> Unit, onDone: () -> Unit) {
    val scope = rememberCoroutineScope()
    var assignAudience by remember(course) { mutableStateOf(false) }
    var users by remember(course) { mutableStateOf<List<Hit>>(emptyList()) }
    var due by remember(course) { mutableStateOf("") }
    var busy by remember(course) { mutableStateOf(false) }

    GDialog(
        title = "Assign course",
        onDismiss = { if (!busy) onDismiss() },
        footer = {
            GButton("Cancel") { if (!busy) onDismiss() }
            GButton(if (busy) "Assigning…" else "Assign", primary = true, icon = Icons.Outlined.PersonAdd) {
                if (busy) return@GButton
                if (!assignAudience && users.isEmpty()) {
                    GToast.show("Pick at least one person or check Everyone in the audience.")
                    return@GButton
                }
                busy = true
                val body = JSONObject()
                    .put("users", JSONArray(users.map { it.key }))
                    .put("audience", assignAudience)
                if (due.isNotBlank()) body.put("due", due)
                scope.launch {
                    runCatching { Net.post("/app/api/training/courses/${course.optInt("id")}/assign", body) }
                        .onSuccess { res ->
                            val added = res.optInt("added")
                            GToast.show("Assigned to $added ${if (added == 1) "person" else "people"}")
                            onDone()
                        }
                        .onFailure { GToast.show(it.message ?: "Could not assign course."); busy = false }
                }
            }
        },
    ) {
        Text(trStr(course, "title"), style = G.text(14, FontWeight.SemiBold, G.p.text))
        GSwitch("Everyone in the audience (${trStr(course, "audience_text").ifBlank { "configured audience" }})", assignAudience) {
            assignAudience = it
        }
        GPersonPicker("People", users, { users = it }, placeholder = "Search person to assign…")
        GDateButton("Due date (optional)", due, { due = it }, allowClear = true)
    }
}

package com.nexusgrid.workspace.ui.screens

import android.net.Uri
import android.provider.OpenableColumns
import android.util.Base64
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.KeyboardArrowLeft
import androidx.compose.material.icons.automirrored.outlined.KeyboardArrowRight
import androidx.compose.material.icons.automirrored.outlined.Send
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.data.objs
import com.nexusgrid.workspace.ui.Downloads
import com.nexusgrid.workspace.ui.kit.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.time.YearMonth
import java.time.format.DateTimeFormatter
import java.util.Locale

// Batch 47: Billing "Edit & publish" natively (web Billing.tsx → Admin in edit mode, LineEditor, Upload, Files). Backend billing.py:
// PUT /api/billing/month/{m} {entries}, POST /month/{m}/publish, POST /month/{m}/file {name, operator, data(b64)} → {found, total, readable} or {workbook},
// GET /month/{m}/files, GET /file/{id}, POST /line {…, id?}, DELETE /line/{id}. Amounts are AED incl. VAT.
private fun money2(v: Double?) = if (v == null || v.isNaN()) "—" else String.format(Locale.UK, "%,.2f", v)
private fun mlab(m: String, long: Boolean = false) = runCatching { YearMonth.parse(m).format(DateTimeFormatter.ofPattern(if (long) "MMMM yyyy" else "MMM yy", Locale.UK)) }.getOrDefault(m)
private fun num(n: String) = if (n.length == 10) "${n.take(3)} ${n.substring(3, 6)} ${n.drop(6)}" else n
private val OPS = listOf("e&", "du")

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun BillingEditor(d: JSONObject, reload: () -> Unit, onClose: () -> Unit) {
    val p = G.p; val ctx = LocalContext.current; val scope = rememberCoroutineScope()
    val lines = d.optJSONArray("lines")?.objs().orEmpty(); val months = d.optJSONArray("months")?.objs().orEmpty()
    fun hasAmounts(m: JSONObject) = m.optJSONObject("entries")?.let { e -> e.keys().asSequence().any { !e.optJSONObject(it).isNull("amount") } } == true
    var month by remember { mutableStateOf(months.lastOrNull { hasAmounts(it) }?.optString("month") ?: YearMonth.now().toString()) }
    val cur = months.firstOrNull { it.optString("month") == month }
    val prev = months.firstOrNull { it.optString("month") == YearMonth.parse(month).minusMonths(1).toString() }
    // the draft: per line id → amount text, usage, remark (amount kept as text while typing)
    val amt = remember(month, d) { mutableStateMapOf<String, String>() }; val use = remember(month, d) { mutableStateMapOf<String, String>() }; val rem = remember(month, d) { mutableStateMapOf<String, String>() }
    LaunchedEffect(month, d) { cur?.optJSONObject("entries")?.let { e -> e.keys().forEach { k -> val x = e.optJSONObject(k) ?: return@forEach
        if (!x.isNull("amount")) amt[k] = x.optDouble("amount").toString(); use[k] = x.optString("usage"); rem[k] = x.optString("remark") } } }
    var q by remember { mutableStateOf("") }; var op by remember { mutableStateOf("all") }; var busy by remember { mutableStateOf(false) }
    var lineEd by remember { mutableStateOf<JSONObject?>(null) }; var pub by remember { mutableStateOf(false) }; var upOp by remember { mutableStateOf("e&") }
    var found by remember { mutableStateOf<JSONObject?>(null) }
    val files = rememberLoad(month) { runCatching { Net.getObj("/app/api/billing/month/$month/files").optJSONArray("files")?.objs().orEmpty() }.getOrDefault(emptyList()) }
    val total = lines.sumOf { amt[it.optInt("id").toString()]?.toDoubleOrNull() ?: 0.0 }
    val pick = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { u: Uri? ->
        if (u == null) return@rememberLauncherForActivityResult
        busy = true
        scope.launch {
            try {
                val (name, b64) = withContext(Dispatchers.IO) {
                    val nm = ctx.contentResolver.query(u, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c -> if (c.moveToFirst()) c.getString(0) else null } ?: "bill.pdf"
                    val bytes = ctx.contentResolver.openInputStream(u)!!.use { it.readBytes() }
                    require(bytes.size <= 25 * 1024 * 1024) { "The file is larger than 25 MB." }
                    nm to Base64.encodeToString(bytes, Base64.NO_WRAP)
                }
                val r = Net.post("/app/api/billing/month/$month/file", JSONObject().put("name", name).put("operator", upOp).put("data", b64))
                files.reload()
                if (r.has("workbook")) { val w = r.optJSONObject("workbook"); GToast.show("Workbook imported: ${w?.optJSONArray("months")?.length() ?: 0} month(s), ${w?.optInt("entries")} amounts"); reload() }
                else found = r
            } catch (e: Exception) { GToast.show(e.message ?: "Upload failed") }
            busy = false
        }
    }
    val shown = lines.filter { l -> (op == "all" || l.optString("operator") == op) && (q.isBlank() || listOf("number", "label", "person", "username", "plan").joinToString(" ") { l.optString(it) }.contains(q.trim(), true)) }
    GDialogFull("Edit & publish · ${mlab(month, true)}", onClose) {
        LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            item { Row(verticalAlignment = Alignment.CenterVertically) {
                IconButton(onClick = { month = YearMonth.parse(month).minusMonths(1).toString() }) { Icon(Icons.AutoMirrored.Outlined.KeyboardArrowLeft, "Previous month", tint = p.text) }
                Column(Modifier.weight(1f), horizontalAlignment = Alignment.CenterHorizontally) {
                    Text(mlab(month, true), style = G.text(17, FontWeight.Bold, p.text))
                    when { cur?.optString("status") == "published" -> GBadge("sent to everyone", Tone.Ok); cur != null && (cur.optJSONObject("entries")?.length() ?: 0) > 0 -> GBadge("draft — not sent yet", Tone.Warn); else -> GBadge("no bill entered") }
                }
                IconButton(onClick = { month = YearMonth.parse(month).plusMonths(1).toString() }) { Icon(Icons.AutoMirrored.Outlined.KeyboardArrowRight, "Next month", tint = p.text) }
            } }
            item { GTile("Total entered", "AED ${money2(total)}", "${lines.count { amt[it.optInt("id").toString()]?.toDoubleOrNull() != null }} of ${lines.count { it.optBoolean("active") }} active lines", Modifier.fillMaxWidth()) }
            item { FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                GButton(if (busy) "Saving…" else "Save amounts", small = true, primary = true, icon = Icons.Outlined.Save) {
                    if (busy) return@GButton; busy = true
                    val entries = JSONObject(); (amt.keys + use.keys + rem.keys).toSet().forEach { k -> val a = amt[k]?.replace(",", "")?.toDoubleOrNull()
                        if (a != null || !use[k].isNullOrBlank() || !rem[k].isNullOrBlank()) entries.put(k, JSONObject().put("amount", a ?: JSONObject.NULL).put("usage", use[k] ?: "").put("remark", rem[k] ?: "")) }
                    scope.launch { try { val r = Net.put("/app/api/billing/month/$month", JSONObject().put("entries", entries)); GToast.show("Saved ${r.optInt("entries")} line(s) for ${mlab(month, true)}"); reload() } catch (e: Exception) { GToast.show(e.message ?: "Failed") }; busy = false }
                }
                GButton("Fill plan prices", small = true) { lines.filter { it.optBoolean("active") }.forEach { l -> val k = l.optInt("id").toString(); if (amt[k].isNullOrBlank()) amt[k] = l.optDouble("price_vat").toString() } }
                if (prev != null) GButton("Copy ${mlab(prev.optString("month"))}", small = true) { prev.optJSONObject("entries")?.let { e -> e.keys().forEach { k -> val x = e.optJSONObject(k); if (amt[k].isNullOrBlank() && x != null && !x.isNull("amount")) amt[k] = x.optDouble("amount").toString() } } }
                GButton("Add line", small = true, icon = Icons.Outlined.Add) { lineEd = JSONObject().put("operator", "e&").put("active", true).put("price", 0) }
                GButton("Publish", small = true, icon = Icons.AutoMirrored.Outlined.Send) { pub = true }
            } }
            item { GCard(Modifier.fillMaxWidth()) {
                Text("Upload the operator's bill", style = G.text(14, FontWeight.Bold, p.text))
                GFaint("PDF bill (kept with the month; amounts per number are read from it where possible) or the billing workbook (.xlsx) to import whole months.")
                Spacer(Modifier.height(6.dp))
                Row(verticalAlignment = Alignment.CenterVertically) { GSegmented(OPS.map { it to it }, upOp) { upOp = it }; Spacer(Modifier.width(8.dp))
                    GButton(if (busy) "Reading…" else "Choose file", small = true, icon = Icons.Outlined.UploadFile) { if (!busy) pick.launch("*/*") } }
                files.value?.takeIf { it.isNotEmpty() }?.let { fl -> Spacer(Modifier.height(8.dp)); Text("Bills on file", style = G.text(13, FontWeight.SemiBold, p.muted))
                    fl.forEach { f -> GRow("${f.optString("operator")} · ${f.optString("name")}", "${f.optLong("size") / 1024} KB", onClick = { Downloads.fetch(ctx, "/app/api/billing/file/${f.opt("id")}", f.optString("name"))?.let { GToast.show(it) } },
                        leading = { Icon(Icons.Outlined.Receipt, null, tint = p.ink) }) } }
            } }
            item { GSearch(q, { q = it }, "Search number, person, plan…", Modifier.fillMaxWidth()) }
            item { GSegmented(listOf("all" to "All") + OPS.map { it to it }, op) { op = it } }
            items(shown) { l -> val k = l.optInt("id").toString()
                GCard(Modifier.fillMaxWidth(), padding = PaddingValues(12.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) {
                            Text("${num(l.optString("number"))} · ${l.optString("person").ifBlank { l.optString("label").ifBlank { "unassigned" } }}", style = G.text(14, FontWeight.SemiBold, p.text))
                            GFaint("${l.optString("operator")} · ${l.optString("plan")} · plan AED ${money2(l.optDouble("price_vat"))}" + if (!l.optBoolean("active")) " · inactive" else "")
                        }
                        IconButton(onClick = { lineEd = l }) { Icon(Icons.Outlined.Edit, "Edit line", tint = p.muted) }
                    }
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        GField("Amount (AED)", amt[k] ?: "", { amt[k] = it.filter { c -> c.isDigit() || c == '.' || c == ',' }.take(12) }, modifier = Modifier.weight(1f))
                        GField("Usage", use[k] ?: "", { use[k] = it.take(60) }, modifier = Modifier.weight(1f))
                    }
                    Spacer(Modifier.height(6.dp)); GField("Remark", rem[k] ?: "", { rem[k] = it.take(200) })
                    val x = (amt[k]?.toDoubleOrNull() ?: 0.0) - l.optDouble("price_vat")
                    if (amt[k]?.toDoubleOrNull() != null && x > .009) Text("+${money2(x)} above plan", style = G.text(12, FontWeight.SemiBold, p.warn))
                }
            }
            item { Spacer(Modifier.height(60.dp)) }
        }
    }
    lineEd?.let { l -> LineEditor(l, onClose = { lineEd = null }) { lineEd = null; reload() } }
    if (pub) GConfirm("Publish ${mlab(month, true)}?", "Everyone with a line gets a notification with their own bill for this month. Save the amounts first.", "Send to everyone", onDismiss = { pub = false }) {
        pub = false; scope.launch { try { val r = Net.post("/app/api/billing/month/$month/publish"); GToast.show("Sent to ${r.optInt("notified")} people"); reload() } catch (e: Exception) { GToast.show(e.message ?: "Failed") } } }
    found?.let { r -> val f = r.optJSONObject("found") ?: JSONObject()
        GDialog("Bill uploaded · ${mlab(month, true)}", { found = null }, footer = {
            GButton("Done") { found = null }
            if (f.length() > 0) GButton("Use these amounts", primary = true) { f.keys().forEach { k -> amt[k] = f.optDouble(k).toString() }; found = null; GToast.show("Amounts filled in — check and Save") }
        }) {
            Text("The PDF is kept with ${mlab(month, true)}." + (if (r.optDouble("total", 0.0) > 0) " The bill total reads AED ${money2(r.optDouble("total"))}." else ""), style = G.text(14, color = p.text))
            when {
                !r.optBoolean("readable") -> GFaint("The PDF has no readable text (probably a scan) — enter the amounts by hand.")
                f.length() == 0 -> GFaint("No line numbers were recognised in it — enter the amounts by hand.")
                else -> { GFaint("Found amounts for ${f.length()} line(s). Check them before saving:")
                    f.keys().forEach { k -> val l = lines.firstOrNull { it.optInt("id").toString() == k }; KvRow(num(l?.optString("number") ?: k) + " " + (l?.optString("person") ?: ""), money2(f.optDouble(k))) } }
            }
        }
    }
}

/** A full-screen sheet (header with close) for editors that need room. */
@Composable
internal fun GDialogFull(title: String, onClose: () -> Unit, content: @Composable () -> Unit) {
    val p = G.p
    androidx.compose.ui.window.Dialog(onDismissRequest = onClose, properties = androidx.compose.ui.window.DialogProperties(usePlatformDefaultWidth = false)) {
        Column(Modifier.fillMaxSize().background(p.bg).safeDrawingPadding()) {
            Row(Modifier.fillMaxWidth().padding(horizontal = 6.dp, vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                IconButton(onClick = onClose) { Icon(Icons.Outlined.Close, "Close", tint = p.text) }
                Text(title, style = G.text(18, FontWeight.Bold, p.text), modifier = Modifier.weight(1f))
            }
            Box(Modifier.weight(1f)) { content(); GToastHost(Modifier.align(Alignment.BottomCenter)) }
        }
    }
}

@Composable
private fun LineEditor(line: JSONObject, onClose: () -> Unit, onDone: () -> Unit) {
    val scope = rememberCoroutineScope(); val existing = line.has("id")
    val f = remember { mutableStateMapOf<String, Any?>().apply { line.keys().forEach { put(it, line.opt(it)) } } }
    var who by remember { mutableStateOf(line.optString("username").takeIf { it.isNotBlank() }?.let { listOf(Hit("user", it, line.optString("person").ifBlank { it }, "")) } ?: emptyList()) }
    var del by remember { mutableStateOf(false) }; var busy by remember { mutableStateOf(false) }
    fun s(k: String) = f[k]?.toString()?.takeIf { it != "null" } ?: ""
    GDialog(if (existing) "Line ${num(line.optString("number"))}" else "Add a line", onClose, footer = {
        if (existing) GButton("Remove", icon = Icons.Outlined.Delete) { del = true }
        GButton("Cancel", onClick = onClose)
        GButton(if (busy) "Saving…" else "Save", primary = true) {
            if (busy) return@GButton; busy = true
            val body = JSONObject(); f.forEach { (k, v) -> body.put(k, v ?: JSONObject.NULL) }
            body.put("username", who.firstOrNull()?.key ?: "").put("person", who.firstOrNull()?.label ?: "").put("price", s("price").toDoubleOrNull() ?: 0.0)
            if (existing) body.put("id", line.optInt("id")) else body.remove("id")
            scope.launch { try { Net.post("/app/api/billing/line", body); GToast.show("Line saved"); onDone() } catch (e: Exception) { GToast.show(e.message ?: "Failed") }; busy = false }
        }
    }) {
        GField("Phone number", s("number"), { if (!existing) f["number"] = it.filter { c -> c.isDigit() }.take(15) }, "05x xxx xxxx")
        GChoice("Operator", OPS.map { it to it }, s("operator")) { f["operator"] = it }
        GPersonPicker("Assigned to (gets the monthly bill)", who, { who = it }, single = true)
        GField("Name on the bill sheet", s("label"), { f["label"] = it })
        GField("Plan", s("plan"), { f["plan"] = it })
        GField("Plan price (AED, excl. 5% VAT)", s("price"), { f["price"] = it.filter { c -> c.isDigit() || c == '.' } })
        GField("Data", s("data_pack"), { f["data_pack"] = it }, "7.5GB / Unlimited")
        GField("Local minutes", s("local_mins"), { f["local_mins"] = it }); GField("International minutes", s("intl_mins"), { f["intl_mins"] = it })
        GField("Notes", s("notes"), { f["notes"] = it }, lines = 2)
        GSwitch("Active line (billed every month)", f["active"] == true) { f["active"] = it }
    }
    if (del) GConfirm("Remove this line?", "Line ${num(line.optString("number"))} and all its monthly amounts are deleted. Use “Active” instead to keep the history.", "Remove", danger = true, onDismiss = { del = false }) {
        del = false; scope.launch { try { Net.delete("/app/api/billing/line/${line.optInt("id")}"); GToast.show("Line removed"); onDone() } catch (e: Exception) { GToast.show(e.message ?: "Failed") } } }
}

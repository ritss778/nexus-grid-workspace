package com.nexusgrid.workspace.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.SimCard
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.nexusgrid.workspace.data.ApiError
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.data.objs
import com.nexusgrid.workspace.ui.NativeNav
import com.nexusgrid.workspace.ui.kit.*
import org.json.JSONObject
import java.time.YearMonth
import java.time.format.DateTimeFormatter
import java.util.Locale

// Native version of the dashboard's Mobile & data billing (frontend/src/pages/Billing.tsx). Backend: personal.py
// GET /app/api/billing/summary (billing readers: {lines, months, can_edit, vat}) — 403 for everyone else, who get GET /app/api/billing/mine {lines, bills}.
// Native: "My bills" for everyone; for billing readers a month overview (totals per operator, every line's bill, extras over plan, published state).
// Entering amounts, uploading PDF bills, editing lines and publishing stay on the full web page ("Edit & publish", NativeNav.web).
private fun money(v: Double?) = if (v == null || v.isNaN()) "—" else String.format(Locale.UK, "%,.2f", v)
private fun mlabel(m: String, long: Boolean = false) = runCatching { YearMonth.parse(m).format(DateTimeFormatter.ofPattern(if (long) "MMMM yyyy" else "MMM yy", Locale.UK)) }.getOrDefault(m)
private fun fmtNum(n: String) = if (n.length == 10) "${n.take(3)} ${n.substring(3, 6)} ${n.drop(6)}" else n
private fun opColor(op: String) = if (op == "du") Color(0xFF30D158) else Color(0xFF0A84FF)

@Composable
private fun MiniBars(values: List<Double?>, plan: Double, color: Color) {
    val mx = (values.maxOfOrNull { it ?: 0.0 } ?: 1.0).coerceAtLeast(1.0)
    Row(Modifier.fillMaxWidth().height(56.dp), horizontalArrangement = Arrangement.spacedBy(3.dp), verticalAlignment = Alignment.Bottom) {
        values.forEach { v -> Box(Modifier.weight(1f).fillMaxHeight(((v ?: 0.0) / mx).toFloat().coerceIn(.06f, 1f)).clip(RoundedCornerShape(3.dp)).background(if ((v ?: 0.0) > plan + .01) Color(0xFFFF9F0A) else color)) }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun BillingScreen(nav: NativeNav) {
    // null = still loading; a JSONObject with "denied" = not a billing reader
    val data = rememberLoad { try { Net.getObj("/app/api/billing/summary") } catch (e: ApiError) { if (e.code == 403) JSONObject().put("denied", true) else throw e } }
    val d = data.value
    val denied = d?.optBoolean("denied") == true
    var editing by remember { mutableStateOf(false) }                     // batch 47: entering amounts, uploads, lines and publishing are native
    GPage("Mobile & data billing", if (denied) "Your company SIM and its monthly bills" else "Every company SIM · monthly bills from e& and du · each person gets their own bill",
        Icons.Rounded.SimCard, Color(0xFF1797C8) to Color(0xFFB45AE8), onBack = nav::back,
        actions = { if (d != null && !denied && d.optBoolean("can_edit")) GButton("Edit & publish", small = true) { editing = true } }) {
        when {
            d == null && data.error != null -> GError(data.error, data.reload)
            d == null -> GSkeleton(3)
            denied -> MyBills()
            else -> AdminOverview(d, data.loading, data.reload)
        }
    }
    if (editing && d != null && !denied) BillingEditor(d, data.reload) { editing = false; data.reload() }
}

@Composable
private fun MyBills() {
    val d = rememberLoad { runCatching { Net.getObj("/app/api/billing/mine") }.getOrDefault(JSONObject()) }
    val v = d.value
    if (v == null) { GSkeleton(2); return }
    val lines = v.optJSONArray("lines")?.objs().orEmpty(); val bills = v.optJSONArray("bills")?.objs().orEmpty()
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        if (lines.isEmpty()) item { GCard(Modifier.fillMaxWidth()) { GFaint("No company SIM is assigned to you.") } }
        lines.forEach { l ->
            val bs = bills.filter { it.optInt("line_id") == l.optInt("id") }; val last = bs.lastOrNull(); val plan = l.optDouble("price_vat")
            item(key = "l" + l.optInt("id")) {
                GCard(Modifier.fillMaxWidth()) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Box(Modifier.size(12.dp).clip(RoundedCornerShape(6.dp)).background(opColor(l.optString("operator")))); Spacer(Modifier.width(8.dp))
                        Column(Modifier.weight(1f)) {
                            Text(fmtNum(l.optString("number")), style = G.text(16, FontWeight.Bold, G.p.text).copy(fontFamily = FontFamily.Monospace))
                            GFaint(listOf(l.optString("operator"), l.optString("plan"), l.optString("data_pack"), l.optString("local_mins").takeIf { it.isNotBlank() }?.let { "$it local min" } ?: "").filter { it.isNotBlank() && it != "null" }.joinToString(" · "))
                        }
                        Column(horizontalAlignment = Alignment.End) { GFaint(last?.let { mlabel(it.optString("month"), true) } ?: "No bills yet"); Text(last?.let { "AED ${money(it.optDouble("amount"))}" } ?: "—", style = G.text(16, FontWeight.Bold, G.p.text)) }
                    }
                    if (bs.size > 1) { Spacer(Modifier.height(8.dp)); MiniBars(bs.map { if (it.isNull("amount")) null else it.optDouble("amount") }, plan, opColor(l.optString("operator"))); GFaint("Plan AED ${money(plan)} incl. VAT · orange = above the plan") }
                    Spacer(Modifier.height(6.dp))
                    bs.reversed().forEach { b -> val x = (if (b.isNull("amount")) 0.0 else b.optDouble("amount")) - plan
                        GRow(mlabel(b.optString("month"), true), listOf(b.optString("usage"), b.optString("remark")).filter { it.isNotBlank() && it != "null" }.joinToString(" · "),
                            trailing = { Column(horizontalAlignment = Alignment.End) { Text(money(if (b.isNull("amount")) null else b.optDouble("amount")), style = G.text(14, FontWeight.SemiBold, G.p.text)); if (x > .009) Text("+${money(x)}", style = G.text(12, color = Color(0xFFFF9F0A))) } }) }
                }
            }
        }
        item { Spacer(Modifier.height(80.dp)) }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun AdminOverview(d: JSONObject, loading: Boolean, reload: () -> Unit) {
    val lines = d.optJSONArray("lines")?.objs().orEmpty(); val months = d.optJSONArray("months")?.objs().orEmpty()
    fun amt(m: JSONObject?, l: JSONObject): Double? = m?.optJSONObject("entries")?.optJSONObject(l.optInt("id").toString())?.let { if (it.isNull("amount")) null else it.optDouble("amount") }
    val filled = months.filter { m -> lines.any { amt(m, it) != null } }
    var month by remember { mutableStateOf(filled.lastOrNull()?.optString("month") ?: months.lastOrNull()?.optString("month") ?: YearMonth.now().toString()) }
    var q by remember { mutableStateOf("") }; var only by remember { mutableStateOf("all") }
    val cur = months.firstOrNull { it.optString("month") == month }
    val prev = months.firstOrNull { it.optString("month") == runCatching { YearMonth.parse(month).minusMonths(1).toString() }.getOrDefault("") }
    fun tot(m: JSONObject?, op: String? = null) = lines.filter { op == null || it.optString("operator") == op }.sumOf { amt(m, it) ?: 0.0 }
    val shown = lines.filter { l -> when (only) { "extra" -> (amt(cur, l) ?: 0.0) - l.optDouble("price_vat") > .009; "missing" -> l.optBoolean("active") && amt(cur, l) == null; "unassigned" -> l.optString("username").isBlank(); else -> true } &&
        (q.isBlank() || listOf("number", "label", "person", "username", "plan").joinToString(" ") { l.optString(it) }.contains(q.trim(), true)) }
    PullToRefreshBox(loading, reload, Modifier.fillMaxSize()) {
        LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            item { Row(Modifier.horizontalScroll(rememberScrollState())) { GSegmented(months.takeLast(12).map { it.optString("month") to mlabel(it.optString("month")) }, month) { month = it } } }
            item {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    val t = tot(cur); val p = tot(prev)
                    GTile("Total ${mlabel(month)}", "AED ${money(t)}", if (p > 0) "${if (t >= p) "+" else ""}${money(t - p)} vs last month" else "", Modifier.weight(1f))
                    GTile("Status", cur?.optString("status")?.ifBlank { "draft" } ?: "draft", cur?.optString("published_at")?.takeIf { it.isNotBlank() && it != "null" }?.let { "published ${agoAny(it)}" } ?: "not sent yet", Modifier.weight(1f),
                        if (cur?.optString("status") == "published") Tone.Ok else Tone.Info)
                }
            }
            item { Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) { listOf("e&", "du").forEach { op -> GTile(op, "AED ${money(tot(cur, op))}", "${lines.count { it.optString("operator") == op }} lines", Modifier.weight(1f)) } } }
            item { GSearch(q, { q = it }, "Search number, person, plan…", Modifier.fillMaxWidth()) }
            item { Row(Modifier.horizontalScroll(rememberScrollState())) { GSegmented(listOf("all" to "All", "extra" to "Above plan", "missing" to "No bill yet", "unassigned" to "Unassigned"), only) { only = it } } }
            item {
                GCard(Modifier.fillMaxWidth()) {
                    if (shown.isEmpty()) GFaint("Nothing matches.")
                    shown.forEach { l -> val a = amt(cur, l); val x = (a ?: 0.0) - l.optDouble("price_vat")
                        GRow("${fmtNum(l.optString("number"))} · ${l.optString("person").ifBlank { l.optString("label").ifBlank { "unassigned" } }}", "${l.optString("operator")} · ${l.optString("plan")}" + if (!l.optBoolean("active")) " · inactive" else "",
                            leading = { Box(Modifier.size(10.dp).clip(RoundedCornerShape(5.dp)).background(opColor(l.optString("operator")))) },
                            trailing = { Column(horizontalAlignment = Alignment.End) { Text(money(a), style = G.text(14, FontWeight.SemiBold, G.p.text)); if (a != null && x > .009) Text("+${money(x)}", style = G.text(12, color = Color(0xFFFF9F0A))) } }) }
                }
            }
            item { GFaint("Amounts in AED incl. VAT. Entering bills, PDF uploads, line changes and publishing: Edit & publish.") }
            item { Spacer(Modifier.height(80.dp)) }
        }
    }
}

package com.nexusgrid.workspace.ui.screens

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.GppGood
import androidx.compose.material.icons.outlined.Shield
import androidx.compose.material.icons.outlined.Key
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import com.nexusgrid.workspace.data.Auth
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.data.objs
import com.nexusgrid.workspace.ui.NativeNav
import com.nexusgrid.workspace.ui.kit.*
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import org.json.JSONArray
import org.json.JSONObject
import java.net.URLEncoder
import java.util.Locale

// Native version of the dashboard's Compliance & audit center (frontend/src/pages/Enterprise.tsx → ComplianceCenter). Data: Prometheus via
// /app/api/prom/query (certificate expiry, nightly backup and restore-test ages) and, for people who manage permissions, /app/api/admin/audit and
// /app/api/admin/sessions (owners may read them). Every source is optional.
private fun age(sec: Double?) = when { sec == null -> "—"; sec < 3600 -> "${(sec / 60).toInt()}m ago"; else -> String.format(Locale.UK, "%.1fh ago", sec / 3600) }
private fun rows(v: Any?): List<JSONObject> = when (v) { is JSONArray -> v.objs(); is JSONObject -> (v.optJSONArray("items") ?: v.optJSONArray("rows") ?: v.optJSONArray("sessions"))?.objs().orEmpty(); else -> emptyList() }

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ComplianceScreen(nav: NativeNav) {
    val me = (Net.auth.collectAsState().value as? Auth.SignedIn)?.me
    val canAudit = me?.can("feature:permissions") == true || me?.manager == true
    suspend fun prom(q: String) = runCatching { Net.getObj("/app/api/prom/query?query=" + URLEncoder.encode(q, "UTF-8")).optJSONObject("data")?.optJSONArray("result")?.objs().orEmpty() }.getOrDefault(emptyList())
    suspend fun raw(p: String): Any? = runCatching { Net.get(p).trim().let { if (it.startsWith("[")) JSONArray(it) else JSONObject(it) } }.getOrNull()
    val data = rememberLoad(every = 60_000) {
        coroutineScope {
            val c = async { prom("(probe_ssl_earliest_cert_expiry - time()) / 86400") }
            val b = async { prom("time() - nexus_backup_last_success_timestamp_seconds") }
            val r = async { prom("time() - nexus_restore_test_last_success_timestamp_seconds") }
            val a = async { if (canAudit) raw("/app/api/admin/audit") else null }
            val s = async { if (canAudit) raw("/app/api/admin/sessions") else null }
            listOf(c.await(), b.await(), r.await(), a.await(), s.await())
        }
    }
    GPage("Compliance & audit", "TLS certificate hygiene, backup & restore verification and the privileged activity trail", Icons.Outlined.GppGood,
        Color(0xFF00FFA3) to Color(0xFF00C8FF), onBack = nav::back, actions = {   // the web's header buttons
            GButton("Security checks", small = true, icon = Icons.Outlined.Shield) { nav.open("/consoles/posture") }
            GButton("Certificates console", small = true, primary = true, icon = Icons.Outlined.Key) { nav.open("/consoles/certs") } }) {
        val v = data.value
        when {
            v == null && data.error != null -> GError(data.error, data.reload)
            v == null -> GSkeleton(3)
            else -> PullToRefreshBox(data.loading, data.reload, Modifier.fillMaxSize()) {
                @Suppress("UNCHECKED_CAST") val certs = (v[0] as List<JSONObject>).map { r -> val m = r.optJSONObject("metric") ?: JSONObject()
                    Triple(m.optString("service").ifBlank { m.optString("instance").ifBlank { "Endpoint" } }, m.optString("instance"), r.optJSONArray("value")?.optString(1)?.toDoubleOrNull()?.toInt() ?: 0) }.sortedBy { it.third }
                @Suppress("UNCHECKED_CAST") val bk = (v[1] as List<JSONObject>).firstOrNull()?.optJSONArray("value")?.optString(1)?.toDoubleOrNull()
                @Suppress("UNCHECKED_CAST") val rt = (v[2] as List<JSONObject>).firstOrNull()?.optJSONArray("value")?.optString(1)?.toDoubleOrNull()
                val audit = rows(v[3]).take(12); val sess = rows(v[4]).take(10)
                val expiring = certs.count { it.third <= 30 }
                LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    item {
                        androidx.compose.foundation.layout.Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            GTile("Watched certificates", certs.size.toString(), if (expiring > 0) "$expiring expiring ≤ 30 d" else "All valid > 30 days", Modifier.weight(1f), if (expiring == 0) Tone.Ok else Tone.Warn)
                            GTile("Active sessions", if (sess.isEmpty()) "—" else sess.size.toString(), "signed-in dashboard users", Modifier.weight(1f))
                        }
                    }
                    item {
                        androidx.compose.foundation.layout.Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            GTile("Nightly backup", age(bk), "encrypted config & DB archive", Modifier.weight(1f), if (bk != null && bk < 93600) Tone.Ok else Tone.Crit)
                            GTile("Restore test", age(rt), "scratch DB + integrity check", Modifier.weight(1f), if (rt != null && rt < 115200) Tone.Ok else Tone.Warn)
                        }
                    }
                    item {
                        GSection("TLS certificate expiry", certs.size) {
                            if (certs.isEmpty()) GFaint("No certificate telemetry yet.")
                            certs.forEach { (n, inst, d) -> GRow(n, inst, trailing = { GBadge("$d d · " + when { d <= 14 -> "renew now"; d <= 45 -> "upcoming"; else -> "healthy" }, when { d <= 14 -> Tone.Crit; d <= 45 -> Tone.Warn; else -> Tone.Ok }) }) }
                        }
                    }
                    if (canAudit) item {
                        GSection("Recent privileged audit trail") {
                            if (audit.isEmpty()) GFaint("No audit entries visible for your role.")
                            audit.forEach { r -> val det = r.opt("detail").let { if (it == null || it == JSONObject.NULL) "" else it.toString() }
                                GRow("${r.optString("actor").ifBlank { r.optString("user").ifBlank { "system" } }} · ${r.optString("action").ifBlank { "—" }}",
                                    listOf(r.optString("target"), det.take(160), agoAny(r.opt("at") ?: r.opt("ts"))).filter { it.isNotBlank() && it != "null" }.joinToString(" · ")) }
                            androidx.compose.foundation.layout.Spacer(Modifier.height(6.dp)); GButton("Full audit", small = true) { nav.open("/manage/system") }
                        }
                    }
                    item { androidx.compose.foundation.layout.Spacer(Modifier.height(80.dp)) }
                }
            }
        }
    }
}

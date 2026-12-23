package com.nexusgrid.workspace.ui.screens

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.VerifiedUser
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.data.objs
import com.nexusgrid.workspace.ui.NativeNav
import com.nexusgrid.workspace.ui.kit.*
import org.json.JSONObject
import java.util.Locale

// Native version of the dashboard's Reliability & backups (frontend/src/pages/Reliability.tsx). Backend: reliability.py GET /app/api/reliability
// (Prometheus; read-only). Score ring, risks first, then every backup source, storage, certificates and the uptime table (search + only problems).
private fun agoH(ts: Double?) = if (ts == null || ts <= 0) "never" else ((System.currentTimeMillis() / 1000.0 - ts) / 3600).let { h ->
    when { h < 1 -> "${(h * 60).toInt()} min ago"; h < 48 -> String.format(Locale.UK, if (h < 10) "%.1f h ago" else "%.0f h ago", h); else -> "${(h / 24).toInt()} days ago" } }
private fun gb(b: Double?) = when { b == null -> "—"; b > 1e12 -> String.format(Locale.UK, "%.1f TB", b / 1e12); b > 1e9 -> String.format(Locale.UK, "%.1f GB", b / 1e9); else -> "${(b / 1e6).toInt()} MB" }
private fun JSONObject.d(k: String): Double? = if (!has(k) || isNull(k)) null else optDouble(k).takeIf { !it.isNaN() }

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ReliabilityScreen(nav: NativeNav) {
    val data = rememberLoad(every = 120_000) { Net.getObj("/app/api/reliability") }
    var q by remember { mutableStateOf("") }; var onlyBad by remember { mutableStateOf(false) }
    val d = data.value
    GPage("Reliability & backups", "Is everything backed up, up and safe? Risks first — then backups, uptime, certificates and storage.", Icons.Outlined.VerifiedUser,
        Color(0xFF30D158) to Color(0xFF0A84FF), onBack = nav::back) {
        when {
            d == null && data.error != null -> GError(data.error, data.reload)
            d == null -> GSkeleton(4)
            d.has("detail") -> Column(Modifier.padding(14.dp)) { GEmpty(d.optString("detail")) }
            else -> PullToRefreshBox(data.loading, data.reload, Modifier.fillMaxSize()) {
                val b = d.optJSONObject("backups") ?: JSONObject(); val sum = d.optJSONObject("summary") ?: JSONObject(); val score = d.optInt("score")
                val risks = d.optJSONArray("risks")?.objs().orEmpty()
                val tone = when { score >= 85 -> Color(0xFF30D158); score >= 60 -> Color(0xFFFF9F0A); else -> Color(0xFFFF453A) }
                val svc = d.optJSONArray("services")?.objs().orEmpty().filter { s -> (q.isBlank() || s.optString("name").contains(q.trim(), true)) && (!onlyBad || !s.optBoolean("up") || (s.d("d30") ?: 100.0) < 99.5) }
                LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    item {
                        GCard(Modifier.fillMaxWidth()) {
                            val track = G.p.line
                            val ring = @Composable {
                                Box(Modifier.size(104.dp), contentAlignment = Alignment.Center) {
                                    Canvas(Modifier.fillMaxSize()) {
                                        drawArc(track, -90f, 360f, false, style = Stroke(10.dp.toPx()))
                                        drawArc(tone, -90f, 360f * score / 100f, false, style = Stroke(10.dp.toPx(), cap = StrokeCap.Round))
                                    }
                                    Column(horizontalAlignment = Alignment.CenterHorizontally) { Text("$score", style = G.text(26, FontWeight.Bold, G.p.text)); Text("SAFETY", style = G.text(9, FontWeight.SemiBold, G.p.muted)) }
                                }
                            }
                            val kv = @Composable { k: String, v: String, bad: Boolean -> Row { Text(k, style = G.text(13, color = G.p.muted), modifier = Modifier.weight(1f)); Spacer(Modifier.width(8.dp)); Text(v, style = G.text(13, FontWeight.Bold, if (bad) toneColor(Tone.Crit) else G.p.text)) } }
                            val stats = @Composable { mod: Modifier ->
                                Column(mod, verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                    kv("Machines backed up", "${b.optInt("covered")}/${b.optInt("total")}", b.optInt("covered") < b.optInt("total"))
                                    kv("Services up now", "${sum.optInt("services") - sum.optInt("down")}/${sum.optInt("services")}", sum.optInt("down") > 0)
                                    kv("Avg uptime 30 days", "${sum.opt("avg30") ?: "—"}%", false)
                                    kv("Certificates < 30 days", "${sum.optInt("certs_soon")}", sum.optInt("certs_soon") > 0)
                                }
                            }
                            BoxWithConstraints(Modifier.fillMaxWidth()) {
                                if (maxWidth < 340.dp) {
                                    Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(12.dp)) {
                                        ring()
                                        stats(Modifier.fillMaxWidth())
                                    }
                                } else {
                                    Row(verticalAlignment = Alignment.CenterVertically) {
                                        ring()
                                        Spacer(Modifier.width(14.dp))
                                        stats(Modifier.weight(1f))
                                    }
                                }
                            }
                        }
                    }
                    item {
                        GSection("What needs doing", risks.size) {
                            if (risks.isEmpty()) Text("✓ No backup, capacity or certificate risks right now.", style = G.text(14, FontWeight.Medium, toneColor(Tone.Ok)))
                            risks.forEach { r -> GRow(r.optString("title"), r.optString("detail"), trailing = { GBadge(if (r.optString("sev") == "crit") "critical" else "warning", if (r.optString("sev") == "crit") Tone.Crit else Tone.Warn) }) }
                        }
                    }
                    item {
                        GSection("Proxmox — VMs & containers (nightly → NAS)") {
                            b.optJSONArray("guests")?.objs().orEmpty().forEach { g ->
                                val (txt, t) = when { !g.optBoolean("scheduled") -> (if (g.optBoolean("running")) "No backup" else "not backed up (stopped)") to (if (g.optBoolean("running")) Tone.Crit else Tone.Neutral)
                                    g.optBoolean("failed") -> "Last backup failed" to Tone.Crit; else -> agoH(g.d("last_ok")) to (if ((g.d("age_h") ?: 0.0) > 30) Tone.Warn else Tone.Ok) }
                                GRow(g.optString("name"), "${if (g.optString("kind") == "vm") "VM" else "CT"} ${g.opt("vmid")}" + if (!g.optBoolean("running")) " · stopped" else "", trailing = { GBadge(txt, t) })
                            }
                        }
                    }
                    item {
                        GSection("ERP databases (SQL Server → NAS)") {
                            val erp = b.optJSONArray("erp")?.objs().orEmpty()
                            (0 until (b?.optJSONArray("erp")?.length() ?: 0)).mapNotNull { b?.optJSONArray("erp")?.optJSONObject(it)?.optString("site") }.distinct().forEach { site ->
                                val e = erp.firstOrNull { it.optString("site") == site }; val age = e?.d("age_h")
                                GRow(site.replaceFirstChar { it.uppercase() }, e?.let { "last full " + (it.d("full_age_h")?.let { f -> "${f.toInt()} h ago" } ?: "?") } ?: "no backup files on the NAS",
                                    trailing = { if (e == null) GBadge("No backups", Tone.Crit) else GBadge("newest ${age?.let { String.format(Locale.UK, "%.1f", it) }} h ago", when { (age ?: 0.0) > 14 -> Tone.Crit; (age ?: 0.0) > 8 -> Tone.Warn; else -> Tone.Ok }) })
                            }
                            Spacer(Modifier.height(6.dp)); Text("Off-site copy (NAS → OneDrive)", style = G.text(13, FontWeight.SemiBold, G.p.text))
                            b.optJSONArray("cloud")?.objs().orEmpty().forEach { c ->
                                GRow(c.optString("task"), if ((c.d("unsynced_bytes") ?: 0.0) > 0) "${gb(c.d("unsynced_bytes"))} waiting" else "in sync",
                                    trailing = { GBadge(if (c.optBoolean("ok")) "OK · ${c.opt("age_h")} h ago" else "Failing", if (c.optBoolean("ok")) Tone.Ok else Tone.Crit) })
                            }
                        }
                    }
                    item {
                        GSection("NAS & dashboard") {
                            GRow("NAS snapshots", "point-in-time copies on TrueNAS", trailing = { GBadge("${b.opt("nas_snapshots") ?: "—"}", if (b.optInt("nas_snapshots") > 0) Tone.Ok else Tone.Warn) })
                            val db = b.optJSONObject("dashboard") ?: JSONObject()
                            GRow("Dashboard nightly backup", "databases, configs, code · ${gb(db.d("bytes"))} · ${gb(db.d("free"))} free", trailing = { GBadge(if (db.optBoolean("ok")) agoH(db.d("last")) else "Failed", if (db.optBoolean("ok")) Tone.Ok else Tone.Crit) })
                        }
                    }
                    item {
                        GSection("Storage · fullest first") {
                            d.optJSONArray("storage")?.objs().orEmpty().forEach { s ->
                                val pct = s.d("used_pct") ?: 0.0; val c = when { pct > 90 -> Color(0xFFFF453A); pct > 80 -> Color(0xFFFF9F0A); else -> Color(0xFF30D158) }
                                Column(Modifier.padding(vertical = 4.dp)) {
                                    Row { Text(s.optString("name"), style = G.text(13, FontWeight.SemiBold, G.p.text), modifier = Modifier.weight(1f)); Text("${pct.toInt()}%", style = G.text(13, FontWeight.Bold, c)) }
                                    GFaint(s.optString("source") + if (s.has("overcommit") && !s.isNull("overcommit")) " · disks promised ${s.opt("overcommit")}× its size" else "")
                                    Box(Modifier.fillMaxWidth().height(8.dp).clip(RoundedCornerShape(4.dp)).background(G.p.line)) { Box(Modifier.fillMaxWidth((pct / 100).toFloat().coerceIn(0f, 1f)).fillMaxHeight().background(c)) }
                                }
                            }
                        }
                    }
                    item {
                        GSection("Certificates · soonest first") {
                            d.optJSONArray("certs")?.objs().orEmpty().forEach { c -> val days = c.d("days") ?: 0.0
                                GRow(c.optString("name"), "expires ${c.optString("expires")}", trailing = { GBadge("${days.toInt()} days", when { days < 7 -> Tone.Crit; days < 21 -> Tone.Warn; days < 45 -> Tone.Info; else -> Tone.Ok }) }) }
                        }
                    }
                    item {
                        GSection("Uptime · worst first") {
                            GSearch(q, { q = it }, "Find a service", Modifier.fillMaxWidth())
                            GSwitch("Only problems", onlyBad) { onlyBad = it }
                        }
                    }
                    items(svc, key = { "s-" + it.optString("name") }) { s ->
                        val dm = s.d("down_min_30d")
                        GCard(Modifier.fillMaxWidth(), padding = PaddingValues(horizontal = 14.dp, vertical = 10.dp)) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Column(Modifier.weight(1f)) {
                                    Text(s.optString("name"), style = G.text(14, FontWeight.SemiBold, G.p.text))
                                    GFaint("${s.optString("kind")} · 7 d ${s.d("d7")?.let { "$it%" } ?: "—"} · 30 d ${s.d("d30")?.let { "$it%" } ?: "—"} · down " +
                                        (dm?.let { when { it < 60 -> "${it.toInt()} min"; it < 2880 -> String.format(Locale.UK, "%.1f h", it / 60); else -> String.format(Locale.UK, "%.1f d", it / 1440) } } ?: "—"))
                                }
                                GBadge(if (s.optBoolean("up")) "Up" else "Down", if (s.optBoolean("up")) Tone.Ok else Tone.Crit)
                            }
                        }
                    }
                    item { GFaint("Updated ${agoH(d.d("generated"))} · score: 100 minus 15 per critical and 5 per warning item, 2 per service down.") }
                    item { Spacer(Modifier.height(80.dp)) }
                }
            }
        }
    }
}

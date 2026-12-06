package com.nexusgrid.workspace.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.toSize
import com.nexusgrid.workspace.data.objs
import com.nexusgrid.workspace.ui.kit.*
import org.json.JSONObject

/**
 * Batch 50: the Infrastructure map's wiring diagram natively (web InfraMap.tsx "Flow map"): lanes from the internet down to the devices —
 * Internet & edge · Cloudflare · Network · Proxmox host & storage · the guest clusters (identity, business, endpoint, platform, tools) · Office
 * devices — with the WAN / LAN / runs / storage / Cloudflare wires drawn between the cards. Tap a card: its own wires light up (including the
 * services it serves), everything unrelated fades, and [onSel] reports it so the screen can show its details.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun InfraFlowMap(d: JSONObject, match: (JSONObject) -> Boolean, sel: String?, onSel: (String?) -> Unit) {
    val p = G.p
    val nodes = d.optJSONArray("nodes")?.objs().orEmpty(); val edges = d.optJSONArray("edges")?.objs().orEmpty(); val groups = d.optJSONArray("groups")?.objs().orEmpty()
    val by = nodes.associateBy { it.optString("id") }; val gby = groups.associateBy { it.optString("key") }
    val served = edges.filter { it.optString("kind") == "serves" }.map { it.optString("b") }.toSet()
    fun tier(gs: List<String>) = nodes.filter { it.optString("group") in gs && !(it.optString("kind") == "svc" && by["host"] != null && it.optString("id") in served) && match(it) }
    val lanes = buildList {
        add(Triple("Internet & edge", "ISP links and reachability", tier(listOf("edge"))))
        add(Triple("Cloudflare", d.optJSONObject("cloudflare")?.let { "${it.optString("zone")} · tunnel ${it.optString("tunnel")} · ${it.optInt("sites")} public sites" } ?: "Public DNS, tunnel and Zero Trust Access", tier(listOf("cloudflare"))))
        add(Triple("Network", "Firewall, switches and access points", tier(listOf("network")).filter { it.optString("kind") == "net" }))
        add(Triple("Proxmox host & storage", "The hypervisor runs every VM and container", tier(listOf("compute")).filter { it.optString("kind") in setOf("host", "pool", "storage") }))
        listOf("identity", "business", "endpoint", "platform", "tools").forEach { k -> gby[k]?.let { g ->
            add(Triple(g.optString("name"), g.optString("desc"), nodes.filter { it.optString("group") == k && it.optString("kind") in setOf("ct", "vm") && match(it) })) } }
        add(Triple("Office devices", "Printers, phones, cameras, other devices", tier(listOf("devices"))))
    }.filter { it.third.isNotEmpty() }
    val linked = remember(sel, edges) { sel?.let { s -> edges.filter { it.optString("a") == s || it.optString("b") == s }.flatMap { listOf(it.optString("a"), it.optString("b")) }.toSet() + s } ?: emptySet() }
    val rects = remember { mutableStateMapOf<String, Rect>() }
    var origin by remember { mutableStateOf(Offset.Zero) }
    val wireColor = { k: String -> when (k) { "wan" -> p.info; "lan" -> p.accent; "storage" -> p.warn; "cf" -> Color(0xFFF6821F); "serves" -> p.ok; else -> p.muted } }
    Column(Modifier.fillMaxWidth().onGloballyPositioned { origin = it.positionInRoot() }.drawBehind {
        edges.forEach { e ->
            val k = e.optString("kind"); val a = e.optString("a"); val b = e.optString("b")
            val hot = sel != null && (a == sel || b == sel)
            if (k !in setOf("wan", "lan", "runs", "storage", "cf") && !hot) return@forEach
            val ra = rects[a] ?: return@forEach; val rb = rects[b] ?: return@forEach
            val A = ra.translate(-origin); val B = rb.translate(-origin)
            val down = B.top >= A.bottom - 4
            val x1 = A.center.x; val y1 = if (down) A.bottom else A.top; val x2 = B.center.x; val y2 = if (down) B.top else B.bottom
            val m = maxOf(24.dp.toPx(), kotlin.math.abs(y2 - y1) / 2)
            val path = Path().apply { moveTo(x1, y1); cubicTo(x1, y1 + if (down) m else -m, x2, y2 + if (down) -m else m, x2, y2) }
            drawPath(path, wireColor(k).copy(alpha = if (hot) 1f else if (sel != null) .12f else .5f), style = Stroke(if (hot) 3.dp.toPx() else 1.6.dp.toPx(), cap = StrokeCap.Round))
        }
    }, verticalArrangement = Arrangement.spacedBy(18.dp)) {
        lanes.forEach { (title, sub, list) ->
            Column {
                Text(title, style = G.text(13, FontWeight.Bold, p.text)); if (sub.isNotBlank()) Text(sub, style = G.text(11, color = p.muted), maxLines = 1, overflow = TextOverflow.Ellipsis)
                Spacer(Modifier.height(6.dp))
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    list.forEach { n -> val id = n.optString("id"); val gc = col(gby[n.optString("group")]?.optString("color"), p.accent)
                        val st = n.optString("status"); val dim = sel != null && id !in linked
                        Row(Modifier.alpha(if (dim) .3f else 1f).onGloballyPositioned { c -> rects[id] = Rect(c.positionInRoot(), c.size.toSize()) }
                            .clip(RoundedCornerShape(12.dp)).background(p.cardOnWall).border(if (sel == id) 2.dp else 1.dp, if (sel == id) p.accent else gc.copy(alpha = .6f), RoundedCornerShape(12.dp))
                            .clickable { onSel(if (sel == id) null else id) }.defaultMinSize(minHeight = 44.dp).padding(horizontal = 10.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                            Box(Modifier.size(8.dp).clip(CircleShape).background(when (st) { "up" -> p.ok; "down" -> p.crit; else -> p.warn })); Spacer(Modifier.width(6.dp))
                            Column { Text(n.optString("label"), style = G.text(12, FontWeight.SemiBold, p.text), maxLines = 1)
                                n.optString("ip").ifBlank { n.optString("vmid").takeIf { it.isNotBlank() && it != "null" }?.let { "ID $it" } ?: "" }.takeIf { it.isNotBlank() && it != "null" }?.let { Text(it, style = G.num(10, FontWeight.Normal, p.muted), maxLines = 1) } }
                        }
                    }
                }
            }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            listOf("wan" to "Internet", "lan" to "Network", "runs" to "Runs on", "storage" to "Storage", "cf" to "Cloudflare").forEach { (k, l) ->
                Row(verticalAlignment = Alignment.CenterVertically) { Box(Modifier.size(width = 14.dp, height = 3.dp).background(wireColor(k))); Spacer(Modifier.width(4.dp)); Text(l, style = G.text(10, color = p.muted)) } }
        }
    }
}

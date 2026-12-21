package com.nexusgrid.workspace.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.data.objs
import com.nexusgrid.workspace.ui.NativeNav
import com.nexusgrid.workspace.ui.kit.*
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject

// Native version of the dashboard's Inbox (frontend/src/components/Inbox.tsx). Data: GET /app/api/notices, POST /app/api/notices/read {ids}.
private data class Kind(val icon: ImageVector, val c1: Color, val c2: Color, val label: String)
private val KIND = mapOf(
    "bill" to Kind(Icons.Outlined.SimCard, Color(0xFF1797C8), Color(0xFFB45AE8), "Phone bill"),
    "assets" to Kind(Icons.Outlined.AssignmentTurnedIn, Color(0xFF22A86A), Color(0xFF1797C8), "Equipment"),
    "review" to Kind(Icons.Outlined.Badge, Color(0xFFFF9F0A), Color(0xFFFF6A3D), "To review"),
    "info" to Kind(Icons.Outlined.Notifications, Color(0xFF64D2FF), Color(0xFF5E5CE6), "Notice"),
    "birthday" to Kind(Icons.Outlined.Cake, Color(0xFFFF6AD5), Color(0xFFFFD60A), "Birthday"),
    "birthday-me" to Kind(Icons.Outlined.Cake, Color(0xFFFFD60A), Color(0xFFFF6AD5), "Happy birthday!"),
    "birthday-wish" to Kind(Icons.Outlined.Cake, Color(0xFFFF6AD5), Color(0xFFBF5AF2), "Birthday wish"))

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun InboxScreen(nav: NativeNav) {
    val data = rememberLoad(every = 60_000) { Net.getObj("/app/api/notices") }
    val scope = rememberCoroutineScope()
    var f by remember { mutableStateOf("all") }
    val d = data.value
    val unread = d?.optInt("unread") ?: 0
    val all = d?.optJSONArray("items")?.objs().orEmpty()
    val items = all.filter { f == "all" || (if (f == "unread") !it.optBoolean("read") else it.optString("kind") == f) }
    fun read(ids: List<Int>?) = scope.launch {
        runCatching { Net.post("/app/api/notices/read", if (ids == null) JSONObject() else JSONObject().put("ids", JSONArray(ids))) }; data.reload()
    }
    GPage("Inbox", "Your phone bills, equipment forms and things waiting for you", Icons.Outlined.Inbox, Color(0xFF64D2FF) to Color(0xFF5E5CE6), onBack = nav::back,
        actions = { if (unread > 0) GButton("Mark all read", small = true, icon = Icons.Outlined.Check) { read(null) } }) {
        Row(Modifier.padding(horizontal = 14.dp).horizontalScroll(rememberScrollState())) {
            GSegmented(listOf("all" to "All", "unread" to ("Unread" + if (unread > 0) " $unread" else ""), "bill" to "Bills", "assets" to "Equipment", "review" to "To review"), f) { f = it }
        }
        when {
            d == null && data.error != null -> GError(data.error, data.reload)
            d == null -> GSkeleton(5)
            else -> PullToRefreshBox(data.loading, data.reload, Modifier.fillMaxSize()) {
                LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (items.isEmpty()) item { GEmpty("Bills, equipment forms, and personal notices will show up here.", Icons.Outlined.Inbox, title = if (f == "unread") "Nothing unread" else "Your inbox is clear") }
                    items(items, key = { it.optInt("id") }) { n ->
                        val k = KIND[n.optString("kind")] ?: KIND.getValue("info")
                        val isRead = n.optBoolean("read")
                        GCard(Modifier.fillMaxWidth().alpha(if (isRead) .72f else 1f), padding = PaddingValues(12.dp), onClick = {
                            if (!isRead) read(listOf(n.optInt("id")))
                            n.optString("link").takeIf { it.isNotBlank() }?.let { nav.open(it) }
                        }) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Box(Modifier.size(40.dp).clip(RoundedCornerShape(13.dp)).background(Brush.linearGradient(listOf(k.c1, k.c2))), Alignment.Center) {
                                    Icon(k.icon, null, tint = Color.White, modifier = Modifier.size(19.dp))
                                }
                                Spacer(Modifier.width(12.dp))
                                Column(Modifier.weight(1f)) {
                                    Text(n.optString("title"), style = G.text(14, FontWeight.SemiBold, G.p.text), maxLines = 2, overflow = TextOverflow.Ellipsis)
                                    if (n.optString("body").isNotBlank()) Text(n.optString("body"), style = G.text(12, color = G.p.muted), maxLines = 2, overflow = TextOverflow.Ellipsis)
                                }
                                Spacer(Modifier.width(8.dp))
                                Column(horizontalAlignment = Alignment.End) {
                                    Text(ago(n.optString("at")), style = G.text(11, color = G.p.muted))
                                    if (!isRead) { Spacer(Modifier.height(6.dp)); Box(Modifier.size(9.dp).clip(CircleShape).background(G.p.accent)) }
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

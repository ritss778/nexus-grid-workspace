package com.nexusgrid.workspace.ui.screens

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.horizontalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Groups
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.data.objs
import com.nexusgrid.workspace.ui.NativeNav
import com.nexusgrid.workspace.ui.kit.*
import kotlinx.coroutines.delay
import java.net.URLEncoder

// Native version of the dashboard's People directory (frontend/src/pages/People.tsx, Directory). Data: GET /app/api/people?q=
// A person's 360 page (/people/<login>) is PersonScreen (batch 23).
private val DIV_PALETTE = listOf(Color(0xFF64D2FF), Color(0xFFFF6AD5), Color(0xFF30D158), Color(0xFFFF9F0A), Color(0xFF5E5CE6))
private val DIVC_FIXED = mapOf("company" to Color(0xFFBF5AF2))
private object DIVC { operator fun get(k: String): Color? = DIVC_FIXED[k] ?: DIV_PALETTE[Math.floorMod(k.hashCode(), DIV_PALETTE.size)] }

@Composable
fun PeopleScreen(nav: NativeNav) {
    var q by remember { mutableStateOf("") }
    var debounced by remember { mutableStateOf("") }
    LaunchedEffect(q) { delay(180); debounced = q }
    var div by remember { mutableStateOf("all") }
    val data = rememberLoad(key = debounced) { Net.getObj("/app/api/people?q=" + URLEncoder.encode(debounced, "UTF-8")) }
    val people = data.value?.optJSONArray("people")?.objs().orEmpty()
    val divs = listOf("all") + people.map { it.optString("division").ifBlank { "company" } }.distinct()
    val shown = people.filter { div == "all" || it.optString("division").ifBlank { "company" } == div }
    GPage("People", "Everyone in the company · open a person to see their account, devices, equipment and tickets",
        icon = Icons.Rounded.Groups, colors = Color(0xFF64D2FF) to Color(0xFFB45AE8), onBack = nav::back) {
        Column(Modifier.padding(horizontal = 14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            GSearch(q, { q = it }, "Search name, login, title, department…", Modifier.fillMaxWidth())
            Row(Modifier.horizontalScroll(rememberScrollState())) {
                GSegmented(divs.map { it to if (it == "all") "All ${people.size}" else it.replaceFirstChar { c -> c.uppercase() } }, div) { div = it }
            }
        }
        when {
            data.value == null && data.error != null -> GError(data.error, data.reload)
            data.value == null -> GSkeleton(6)
            else -> LazyVerticalGrid(GridCells.Adaptive(280.dp), contentPadding = PaddingValues(14.dp), horizontalArrangement = Arrangement.spacedBy(10.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.fillMaxSize()) {
                items(shown, key = { it.optString("username") }) { p ->
                    val dc = DIVC[p.optString("division").ifBlank { "company" }] ?: DIVC["company"]!!
                    GCard(onClick = { nav.open("/people/" + URLEncoder.encode(p.optString("username"), "UTF-8")) }, padding = PaddingValues(12.dp)) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            GAvatar(p.optString("name"), p.optString("username"), p.optString("photo").takeIf { it.isNotBlank() && it != "null" }, 50.dp, online = !p.isNull("last_login"))
                            Spacer(Modifier.width(12.dp))
                            Column(Modifier.weight(1f)) {
                                Text(p.optString("name"), style = G.text(15, FontWeight.SemiBold, G.p.text), maxLines = 1, overflow = TextOverflow.Ellipsis)
                                Text(p.optString("title").ifBlank { p.optString("department").ifBlank { p.optString("ou").ifBlank { p.optString("username") } } },
                                    style = G.text(12, color = G.p.muted), maxLines = 1, overflow = TextOverflow.Ellipsis)
                                Spacer(Modifier.height(4.dp))
                                Row(horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                                    if (p.optString("division").isNotBlank()) GBadge(p.optString("division"))
                                    if (p.optBoolean("sim")) GBadge("SIM", Tone.Info)
                                    if (!p.isNull("last_login")) GBadge("uses NEXUS-GRID", Tone.Ok)
                                }
                            }
                            Box(Modifier.size(8.dp, 40.dp)) { androidx.compose.foundation.Canvas(Modifier.fillMaxSize()) { drawRoundRect(dc) } }
                        }
                    }
                }
                if (shown.isEmpty()) item(span = { GridItemSpan(maxLineSpan) }) { GFaint("Nobody matches.") }
                item(span = { GridItemSpan(maxLineSpan) }) { Spacer(Modifier.height(80.dp)) }
            }
        }
    }
}

package com.nexusgrid.workspace.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Description
import androidx.compose.material.icons.outlined.GridOn
import androidx.compose.material.icons.outlined.Slideshow
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.data.objs
import com.nexusgrid.workspace.ui.NativeNav
import com.nexusgrid.workspace.ui.kit.*
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import java.net.URLEncoder

// Native version of the dashboard's Documents start page (frontend/src/pages/Documents.tsx). Writable places come from the files service
// (GET /files/api/places); "New" → POST /app/api/office/new {place, path, name, kind} → {place, path}, then the web editor page (/doc, OnlyOffice)
// opens it — the editor itself stays web. "Recent" is the web page's own list on this device (localStorage "ga-office-recent", read via NativeNav.js).
private data class App(val id: String, val name: String, val sub: String, val c: Color, val icon: ImageVector, val ext: String)
private val APPS = listOf(App("word", "Word", "Letters, reports and forms", Color(0xFF2B7CD3), Icons.Outlined.Description, "docx"),
    App("excel", "Excel", "Spreadsheets, budgets and lists", Color(0xFF21A366), Icons.Outlined.GridOn, "xlsx"),
    App("powerpoint", "PowerPoint", "Presentations and slides", Color(0xFFD35230), Icons.Outlined.Slideshow, "pptx"))
private fun appOf(n: String) = n.substringAfterLast('.', "").lowercase().let { e ->
    when (e) { in setOf("xls", "xlsx", "xlsm", "ods", "csv") -> APPS[1]; in setOf("ppt", "pptx", "ppsx", "pptm", "odp") -> APPS[2]; else -> APPS[0] } }
private fun enc(s: String) = URLEncoder.encode(s, "UTF-8").replace("+", "%20")

@Composable
fun DocumentsScreen(path: String, nav: NativeNav) {
    val scope = rememberCoroutineScope()
    val places = rememberLoad { Net.getObj("/files/api/places").optJSONArray("places")?.objs().orEmpty().filter { it.optBoolean("writable") } }
    var recent by remember { mutableStateOf(listOf<JSONObject>()) }
    LaunchedEffect(Unit) { nav.js("localStorage.getItem('ga-office-recent')") { r -> recent = runCatching { JSONArray(JSONArray("[$r]").optString(0)).objs() }.getOrDefault(emptyList()) } }
    var dlg by remember { mutableStateOf(APPS.firstOrNull { it.id == Regex("[?&]new=([a-z]+)").find(path)?.groupValues?.get(1) }) }
    var name by remember { mutableStateOf("") }; var place by remember { mutableStateOf("") }; var folder by remember { mutableStateOf("") }; var busy by remember { mutableStateOf(false) }
    LaunchedEffect(places.value) { if (place.isBlank()) place = places.value?.firstOrNull()?.optString("key") ?: "" }
    GPage("Documents", "Word, Excel and PowerPoint files — made and opened right here, saved in your folders.", Icons.Outlined.Description, Color(0xFF2B7CD3) to Color(0xFF21A366), onBack = nav::back,
        actions = { GButton("My files", small = true) { nav.open("/explorer") } }) {
        LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            APPS.forEach { a ->
                item(key = a.id) {
                    GCard(Modifier.fillMaxWidth(), onClick = { dlg = a; name = "" }) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Box(Modifier.size(46.dp).clip(RoundedCornerShape(14.dp)).background(a.c), contentAlignment = Alignment.Center) { Icon(a.icon, null, tint = Color.White, modifier = Modifier.size(26.dp)) }
                            Spacer(Modifier.width(12.dp))
                            Column { Text("New ${a.name} file", style = G.text(15, FontWeight.SemiBold, G.p.text)); GFaint(a.sub) }
                        }
                    }
                }
            }
            item {
                GSection("Recent · opened on this device", recent.size) {
                    if (recent.isEmpty()) GFaint("Nothing yet. Open a Word, Excel or PowerPoint file from My files — or start a new one above.")
                    recent.forEach { r -> val a = appOf(r.optString("name")); val p = r.optString("path")
                        GRow(r.optString("name"), (if (p.contains("/")) p.substringBeforeLast("/") else "top folder") + " · " + a.name,
                            onClick = { nav.open("/doc?place=${enc(r.optString("place"))}&path=${enc(p)}&mode=view") },
                            leading = { Icon(a.icon, null, tint = a.c) }) }
                }
            }
            item { Spacer(Modifier.height(80.dp)) }
        }
    }
    dlg?.let { a ->
        GDialog("New ${a.name} file", { dlg = null }, footer = {
            GButton("Cancel") { dlg = null }
            GButton(if (busy) "Creating…" else "Create and open", primary = true) {
                if (busy || place.isBlank()) return@GButton; busy = true
                scope.launch {
                    runCatching { Net.post("/app/api/office/new", JSONObject().put("place", place).put("path", folder).put("name", name.trim().ifBlank { "Untitled" }).put("kind", a.id)) }
                        .onSuccess { r -> dlg = null; nav.open("/doc?place=${enc(r.optString("place"))}&path=${enc(r.optString("path"))}&mode=edit") }
                        .onFailure { GToast.show(it.message ?: "Failed") }
                    busy = false
                }
            }
        }) {
            GField("Name", name, { name = it.take(100) }, "e.g. Monthly report.${a.ext}")
            val pl = places.value.orEmpty()
            if (pl.isEmpty()) Text(if (places.error != null) places.error!! else "You have no folder you can save to.", style = G.text(13, color = toneColor(Tone.Crit)))
            else GChoice("Where", pl.map { it.optString("key") to it.optString("label") }, place) { place = it }
            GField("Folder (optional, e.g. Reports/2026)", folder, { folder = it.take(200) })
        }
    }
}

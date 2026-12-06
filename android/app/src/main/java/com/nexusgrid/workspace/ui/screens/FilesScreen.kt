package com.nexusgrid.workspace.ui.screens

import android.net.Uri
import android.provider.OpenableColumns
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.Checkbox
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.data.objs
import com.nexusgrid.workspace.policy.Policy
import com.nexusgrid.workspace.ui.Downloads
import com.nexusgrid.workspace.ui.NativeNav
import com.nexusgrid.workspace.ui.kit.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.net.URLEncoder
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter

// Native version of the dashboard's My files (frontend/src/pages/Files.tsx + Explorer.tsx) — the person's folders on the NAS through the files
// service /files/api: places, list?place&path {items, writable, free}, search?place&path&q, get?place&path (download), mkdir / rename / delete
// (POST with X-GA-Files: 1), upload?place&path&name (raw body). Word / Excel / PowerPoint open in the web Office editor (/doc).
// Batch 49: select several, cut / copy / paste between folders (POST /move · /copy {place, paths, to}), delete several, download several or a
// folder as one .tar (GET /tar?place&path&names), folder size (GET /size → bytes, files, folders), sort by name / date / size. Only the two-pane
// desktop layout and "This device" stay on the full web page.
private const val API = "/files/api"
private val HDR = mapOf("X-GA-Files" to "1")
private fun e(s: String) = URLEncoder.encode(s, "UTF-8").replace("+", "%20")
private fun join(a: String, b: String) = if (a.isBlank()) b else "$a/$b"
private fun size(n: Long): String { if (n <= 0) return "0 B"; var v = n.toDouble(); var i = 0; val u = listOf("B", "KB", "MB", "GB", "TB"); while (v >= 1024 && i < 4) { v /= 1024; i++ }; return String.format(java.util.Locale.UK, if (v >= 100 || i == 0) "%.0f %s" else "%.1f %s", v, u[i]) }
private val OFFICE = Regex("\\.(docx?|dotx|docm|odt|rtf|xlsx?|xlsm|ods|csv|pptx?|ppsx|pptm|odp)$", RegexOption.IGNORE_CASE)
private fun icon(x: JSONObject): Pair<ImageVector, Color> { val t = x.optString("type"); val n = x.optString("name")
    return when { x.optBoolean("dir") -> Icons.Rounded.Folder to Color(0xFFFFCC4D); t.startsWith("image/") -> Icons.Rounded.Image to Color(0xFF5EF0B0); t.startsWith("video/") -> Icons.Rounded.Movie to Color(0xFFFF6AD5)
        t.startsWith("audio/") -> Icons.Rounded.MusicNote to Color(0xFFBF5AF2); t == "application/pdf" -> Icons.Rounded.PictureAsPdf to Color(0xFFFF6A5C)
        Regex("\\.(zip|rar|7z|tar|gz|tgz)$", RegexOption.IGNORE_CASE).containsMatchIn(n) -> Icons.Rounded.FolderZip to Color(0xFFFF9F0A); OFFICE.containsMatchIn(n) -> Icons.Rounded.Description to Color(0xFF2B7CD3)
        else -> Icons.Rounded.InsertDriveFile to Color(0xFF9FB0CF) } }

@Composable
fun FilesScreen(path: String, nav: NativeNav) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    fun qp(k: String) = Regex("[?&]$k=([^&]*)").find(path)?.groupValues?.get(1)?.let { java.net.URLDecoder.decode(it, "UTF-8") }
    val places = rememberLoad { Net.getObj("$API/places").optJSONArray("places")?.objs().orEmpty() }
    var place by remember { mutableStateOf(qp("place") ?: "") }; var dir by remember { mutableStateOf(qp("path") ?: "") }
    LaunchedEffect(places.value) { if (place.isBlank()) place = places.value?.firstOrNull()?.optString("key") ?: "" }
    var q by remember { mutableStateOf("") }; var results by remember { mutableStateOf<List<JSONObject>?>(null) }
    val list = rememberLoad(key = "$place|$dir") { if (place.isBlank()) null else Net.getObj("$API/list?place=${e(place)}&path=${e(dir)}") }
    var dlg by remember { mutableStateOf<Pair<String, JSONObject?>?>(null) }; var text by remember { mutableStateOf("") }; var menu by remember { mutableStateOf<String?>(null) }
    var selecting by remember { mutableStateOf(false) }; var picked by remember { mutableStateOf(setOf<String>()) }; var sort by remember { mutableStateOf("name") }
    var clip by remember { mutableStateOf<Triple<String, String, List<String>>?>(null) }          // op (move|copy), place, full paths — survives changing folders
    var askDel by remember { mutableStateOf(false) }
    LaunchedEffect(place, dir) { picked = emptySet() }
    BackHandler(enabled = dir.isNotBlank() || results != null) { if (results != null) { results = null; q = "" } else dir = dir.substringBeforeLast('/', "") }
    val writable = list.value?.optBoolean("writable") == true
    fun act(f: suspend () -> Unit, ok: String) = scope.launch { runCatching { f() }.onSuccess { GToast.show(ok) }.onFailure { GToast.show(it.message ?: "Failed") }; list.reload() }
    val pick = rememberLauncherForActivityResult(ActivityResultContracts.GetMultipleContents()) { uris: List<Uri> ->
        if (uris.isEmpty()) return@rememberLauncherForActivityResult
        if (!Policy.state.value.canChange("files_save")) { GToast.show("File transfers are turned off on this device."); return@rememberLauncherForActivityResult }
        scope.launch {
            var ok = 0
            uris.forEach { u ->
                runCatching {
                    val (name, bytes, type) = withContext(Dispatchers.IO) {
                        val nm = ctx.contentResolver.query(u, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c -> if (c.moveToFirst()) c.getString(0) else null } ?: "upload"
                        Triple(nm, ctx.contentResolver.openInputStream(u)!!.use { it.readBytes() }, ctx.contentResolver.getType(u) ?: "application/octet-stream")
                    }
                    require(bytes.size <= 200 * 1024 * 1024) { "$name is too large to upload from the phone." }
                    Net.postBytes("$API/upload?place=${e(place)}&path=${e(dir)}&name=${e(name)}", bytes, type, HDR)
                }.onSuccess { ok++ }.onFailure { GToast.show(it.message ?: "Upload failed") }
            }
            if (ok > 0) GToast.show("Uploaded $ok file(s)"); list.reload()
        }
    }
    val placeLabel = places.value?.firstOrNull { it.optString("key") == place }?.optString("label") ?: "My files"
    GPage("My files", if (dir.isBlank()) placeLabel else "$placeLabel / $dir", Icons.Rounded.FolderOpen, Color(0xFFFFCC4D) to Color(0xFFFF9F0A), onBack = nav::back,
        actions = { GButton("Full explorer", small = true) { nav.web("/explorer") } }) {
        when {
            places.value == null && places.error != null -> GError(places.error, places.reload)
            places.value == null -> GSkeleton(3)
            places.value!!.isEmpty() -> Column(Modifier.padding(14.dp)) { GCard(Modifier.fillMaxWidth()) { GFaint("You have no folders on the file server.") } }
            else -> LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                item { GChoice("", places.value!!.map { it.optString("key") to it.optString("label") }, place) { place = it; dir = ""; results = null } }
                item {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        if (dir.isNotBlank()) IconButton(onClick = { dir = dir.substringBeforeLast('/', "") }) { Icon(Icons.Rounded.ArrowUpward, "Up one folder", tint = G.p.text) }
                        GSearch(q, { q = it }, "Search in here…", Modifier.weight(1f))
                        GButton("Find", small = true) { if (q.isBlank()) results = null else scope.launch {
                            runCatching { Net.getObj("$API/search?place=${e(place)}&path=${e(dir)}&q=${e(q.trim())}").optJSONArray("items")?.objs().orEmpty() }.onSuccess { results = it }.onFailure { GToast.show(it.message ?: "Failed") } } }
                    }
                }
                item {
                    @OptIn(ExperimentalLayoutApi::class)
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        if (writable) {
                            GButton("Upload", small = true, primary = true, icon = Icons.Rounded.Upload) { pick.launch("*/*") }
                            GButton("New folder", small = true, icon = Icons.Rounded.CreateNewFolder) { text = "New folder"; dlg = "mkdir" to null }
                        }
                        GButton(if (selecting) "Done" else "Select", small = true, primary = selecting, icon = Icons.Rounded.Checklist) { selecting = !selecting; picked = emptySet() }
                        GButton(when (sort) { "date" -> "Newest first"; "size" -> "Largest first"; else -> "Name A–Z" }, small = true, icon = Icons.Rounded.Sort) {
                            sort = when (sort) { "name" -> "date"; "date" -> "size"; else -> "name" } }
                        GButton("Folder size", small = true, icon = Icons.Rounded.DataUsage) { scope.launch {
                            runCatching { Net.getObj("$API/size?place=${e(place)}&path=${e(dir)}") }.onSuccess { r -> GToast.show("${size(r.optLong("bytes"))} · ${r.optInt("files")} files · ${r.optInt("folders")} folders") }
                                .onFailure { GToast.show(it.message ?: "Couldn't measure this folder.") } } }
                    }
                }
                clip?.let { (op, pl, paths) -> item {
                    GCard(Modifier.fillMaxWidth(), padding = PaddingValues(12.dp)) {
                        Text("${paths.size} item${if (paths.size > 1) "s" else ""} ${if (op == "move") "cut" else "copied"} — open the destination folder and paste", style = G.text(13, FontWeight.SemiBold, G.p.text))
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.padding(top = 6.dp)) {
                            GButton("Paste here", small = true, primary = true, icon = Icons.Rounded.ContentPaste) {
                                when {
                                    pl != place -> GToast.show("Moving between different places isn't possible — download and upload instead.")
                                    !writable -> GToast.show("This folder is read-only for you.")
                                    paths.any { it == dir || (dir + "/").startsWith("$it/") } -> GToast.show("A folder can't go inside itself.")
                                    op == "move" && paths.all { it.substringBeforeLast('/', "") == dir } -> GToast.show("Already in this folder.")
                                    else -> { val n = paths.size; act({ Net.post("$API/$op", JSONObject().put("place", place).put("paths", JSONArray(paths)).put("to", dir), HDR) }, "${if (op == "move") "Moved" else "Copied"} $n item${if (n > 1) "s" else ""}"); if (op == "move") clip = null }
                                }
                            }
                            GButton("Cancel", small = true) { clip = null }
                        }
                    }
                } }
                if (selecting && picked.isNotEmpty()) item {
                    @OptIn(ExperimentalLayoutApi::class)
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text("${picked.size} selected", style = G.text(13, FontWeight.SemiBold, G.p.text), modifier = Modifier.padding(top = 8.dp))
                        if (results == null) GButton("Download", small = true, icon = Icons.Rounded.Download) {
                            val names = picked.map { it.substringAfterLast('/') }
                            val one = list.value?.optJSONArray("items")?.objs()?.firstOrNull { it.optString("name") == names.first() }
                            if (names.size == 1 && one != null && !one.optBoolean("dir")) Downloads.fetch(ctx, "$API/get?place=${e(place)}&path=${e(picked.first())}", names.first())?.let { GToast.show(it) }
                            else Downloads.fetch(ctx, "$API/tar?place=${e(place)}&path=${e(dir)}&names=${e(names.joinToString("\n"))}", (if (names.size == 1) names.first() else dir.substringAfterLast('/').ifBlank { "files" }) + ".tar")?.let { GToast.show(it) }
                        }
                        if (writable) GButton("Cut", small = true, icon = Icons.Rounded.ContentCut) { clip = Triple("move", place, picked.toList()); selecting = false; picked = emptySet() }
                        GButton("Copy", small = true, icon = Icons.Rounded.ContentCopy) { clip = Triple("copy", place, picked.toList()); selecting = false; picked = emptySet() }
                        if (writable) GButton("Delete", small = true, icon = Icons.Rounded.Delete) { askDel = true }
                    }
                }
                val items = results ?: list.value?.optJSONArray("items")?.objs()?.sortedWith(compareByDescending<JSONObject> { it.optBoolean("dir") }.then(when (sort) {
                    "date" -> compareByDescending { it.optLong("mtime") }; "size" -> compareByDescending { it.optLong("size") }; else -> compareBy { it.optString("name").lowercase() } }))
                when {
                    results == null && list.value == null && list.error != null -> item { GError(list.error!!, list.reload) }
                    items == null -> item { GSkeleton(3) }
                    items.isEmpty() -> item { GCard(Modifier.fillMaxWidth()) { GFaint(if (results != null) "Nothing found." else "This folder is empty.") } }
                    else -> {
                        if (results != null) item { Row(verticalAlignment = Alignment.CenterVertically) { GFaint("${items.size} result(s) for “$q”", ); Spacer(Modifier.weight(1f)); GButton("Clear", small = true) { results = null; q = "" } } }
                        items(items, key = { (it.optString("rel").ifBlank { it.optString("name") }) }) { x ->
                            val full = if (results != null) join(dir, x.optString("rel").ifBlank { x.optString("name") }) else join(dir, x.optString("name"))
                            val (ic, c) = icon(x)
                            GRow(x.optString("name"), if (x.optBoolean("dir")) "folder" + (x.optString("rel").takeIf { results != null && it.isNotBlank() }?.let { " · $it" } ?: "")
                                else "${size(x.optLong("size"))} · ${Instant.ofEpochSecond(x.optLong("mtime")).atZone(ZoneId.systemDefault()).format(DateTimeFormatter.ofPattern("d MMM yyyy, HH:mm"))}",
                                onClick = {
                                    when {
                                        selecting -> picked = if (full in picked) picked - full else picked + full
                                        x.optBoolean("dir") -> { dir = full; results = null; q = "" }
                                        OFFICE.containsMatchIn(x.optString("name")) -> nav.open("/doc?place=${e(place)}&path=${e(full)}&mode=view")
                                        else -> Downloads.fetch(ctx, "$API/get?place=${e(place)}&path=${e(full)}", x.optString("name"))?.let { GToast.show(it) }
                                    }
                                },
                                leading = { if (selecting) Checkbox(full in picked, { picked = if (full in picked) picked - full else picked + full }) else Icon(ic, null, tint = c) },
                                trailing = {
                                    Box {
                                        IconButton(onClick = { menu = full }) { Icon(Icons.Rounded.MoreVert, "More", tint = G.p.muted) }
                                        DropdownMenu(menu == full, { menu = null }) {
                                            if (!x.optBoolean("dir")) DropdownMenuItem({ Text("Download") }, { menu = null; Downloads.fetch(ctx, "$API/get?place=${e(place)}&path=${e(full)}", x.optString("name"))?.let { GToast.show(it) } })
                                            if (OFFICE.containsMatchIn(x.optString("name")) && writable) DropdownMenuItem({ Text("Edit") }, { menu = null; nav.open("/doc?place=${e(place)}&path=${e(full)}&mode=edit") })
                                            if (writable && x.optString("rel").isBlank()) {
                                                DropdownMenuItem({ Text("Rename") }, { menu = null; text = x.optString("name"); dlg = "rename" to x.put("_full", full) })
                                                DropdownMenuItem({ Text("Delete") }, { menu = null; dlg = "delete" to x.put("_full", full) })
                                            }
                                        }
                                    }
                                })
                        }
                    }
                }
                list.value?.optLong("free")?.takeIf { it > 0 }?.let { item { GFaint("${size(it)} free" + if (!writable) " · read-only for you" else "") } }
                item { Spacer(Modifier.height(80.dp)) }
            }
        }
    }
    if (askDel) GConfirm("Delete ${picked.size} item${if (picked.size > 1) "s" else ""}?", "Folders are deleted with everything in them.", "Delete", danger = true, onDismiss = { askDel = false }) {
        askDel = false; val ps = picked.toList(); picked = emptySet(); selecting = false
        act({ Net.post("$API/delete", JSONObject().put("place", place).put("paths", JSONArray(ps)), HDR) }, "Deleted ${ps.size} item${if (ps.size > 1) "s" else ""}") }
    dlg?.let { (kind, x) ->
        if (kind == "delete" && x != null) GConfirm("Delete ${x.optString("name")}?", if (x.optBoolean("dir")) "The folder and everything in it are deleted." else "The file is deleted.", "Delete", danger = true, onDismiss = { dlg = null }) {
            dlg = null; act({ Net.post("$API/delete", JSONObject().put("place", place).put("paths", JSONArray(listOf(x.optString("_full")))), HDR) }, "Deleted") }
        else GDialog(if (kind == "mkdir") "New folder" else "Rename", { dlg = null }, footer = {
            GButton("Cancel") { dlg = null }
            GButton(if (kind == "mkdir") "Create" else "Rename", primary = true) {
                if (text.isBlank()) return@GButton; val k = kind; dlg = null
                if (k == "mkdir") act({ Net.post("$API/mkdir", JSONObject().put("place", place).put("path", dir).put("name", text.trim()), HDR) }, "Folder created")
                else act({ Net.post("$API/rename", JSONObject().put("place", place).put("path", x!!.optString("_full")).put("name", text.trim()), HDR) }, "Renamed")
            }
        }) { GField("Name", text, { text = it.take(200) }) }
    }
}

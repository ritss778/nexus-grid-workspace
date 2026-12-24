package com.nexusgrid.workspace.ui.screens

import android.Manifest
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.OpenableColumns
import android.provider.Settings
import android.webkit.MimeTypeMap
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.automirrored.outlined.ArrowForward
import androidx.compose.material.icons.automirrored.outlined.InsertDriveFile
import androidx.compose.material.icons.automirrored.outlined.List
import androidx.compose.material.icons.automirrored.outlined.HelpOutline
import androidx.compose.material.icons.automirrored.outlined.OpenInNew
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInWindow
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntRect
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.Popup
import androidx.compose.ui.window.PopupPositionProvider
import androidx.compose.ui.window.PopupProperties
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.lifecycle.compose.LifecycleResumeEffect
import com.nexusgrid.workspace.data.ApiError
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
import java.io.File
import java.net.URLEncoder
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter

/*
 * Files, natively — the web's rustyfiles-style explorer (frontend/src/pages/Files.tsx → Explorer.tsx, the explorer folder and its rusty.css) at its
 * phone layout (≤760 px): the dark explorer window with its own tabs, a slide-in sidebar (Places · Collections: tags, colour dots, recycle bin ·
 * Favourites · Network), the view bar (Details / Grid / List / Photos + filter), the pane bar (back, forward, up, the path, search), NAME ▲ / SIZE
 * rows with colour tags, a status line and the mobile action bar (Back, Up, Look, Copy, Delete). A long press on a file or folder opens the same
 * right-click menu as the web (Open, Open in new tab, Look, Edit in Word/Excel, Download, Copy UNC path, Cut, Copy, Paste into folder, Rename,
 * Tag, Compress, Extract, Disk usage, Add to favourites, Properties, Delete); a long press on empty space opens the folder menu.
 * Themes (Charcoal, Deep Tide, Ink …), favourites and the theme choice are the web page's own (localStorage nexus-rf-theme / nexus-files-favs).
 * Sources: the person's places on the file server (files service /files/api: places, list, search, size, tar, get, upload, mkdir, rename,
 * move, copy, delete → recycle bin, restore, purge, trash, tags, tag, compress, extract) and **This phone** — the device's own storage
 * (java.io.File under the shared storage root, "All files access" on Android 11+). Copy on one side + Paste on the other moves files across:
 * phone → server uploads, server → phone saves.
 */
private const val API = "/files/api"
private const val PHONE = "@phone"
/** The phone's own storage needs "all files access": only in the launcher builds. The normal app uploads with Android's picker and saves to Downloads. */
private val HAS_PHONE = !com.nexusgrid.workspace.BuildConfig.PLAIN
private val FIRST = if (HAS_PHONE) PHONE else ""
private const val TAGS = "@tags"
private const val TRASH = "@trash"
private const val CACHE = "@cache"      // a copy taken out of an archive, in the app's own cache
private val HDR = mapOf("X-GA-Files" to "1")
private fun e(s: String) = URLEncoder.encode(s, "UTF-8").replace("+", "%20")
private fun join(a: String, b: String) = if (a.isBlank()) b else if (b.isBlank()) a else "$a/$b"
private fun size(n: Long): String { if (n <= 0) return "0 B"; var v = n.toDouble(); var i = 0; val u = listOf("B", "KB", "MB", "GB", "TB"); while (v >= 1024 && i < 4) { v /= 1024; i++ }; return String.format(java.util.Locale.UK, if (i == 0) "%.0f %s" else "%.1f %s", v, u[i]) }
private val OFFICE = Regex("\\.(docx?|dotx|docm|odt|rtf|xlsx?|xlsm|ods|csv|pptx?|ppsx|pptm|odp)$", RegexOption.IGNORE_CASE)
private val ARCHIVE = ARCHIVES
private fun officeApp(n: String) = when { Regex("\\.(xls|xlsx|xlsm|ods|csv)$", RegexOption.IGNORE_CASE).containsMatchIn(n) -> "Excel"; Regex("\\.(ppt|pptx|ppsx|pptm|odp)$", RegexOption.IGNORE_CASE).containsMatchIn(n) -> "PowerPoint"; else -> "Word" }
private fun mimeOf(name: String) = MimeTypeMap.getSingleton().getMimeTypeFromExtension(name.substringAfterLast('.', "").lowercase()) ?: "application/octet-stream"
private val WHEN = DateTimeFormatter.ofPattern("d MMM yyyy, HH:mm")
private fun whenOf(sec: Long) = if (sec <= 0) "" else Instant.ofEpochSecond(sec).atZone(ZoneId.systemDefault()).format(WHEN)

/** The web's explorer themes (explorer/types.ts THEMES) and its colour tokens (themeVarsStyle). */
private class RfTheme(val id: String, val name: String, val bg: Color, val surface: Color, val accent: Color, val light: Boolean = false) {
    val text = if (light) Color(0xFF181B20) else Color(0xFFECEDF0)
    val muted = if (light) Color(0xFF5B6370) else Color(0xFF9BA1AE)
    val faint = if (light) Color(0xFF848D9A) else Color(0xFF676D79)
    val border = if (light) Color(0x1F141A24) else Color(0x16FFFFFF)
    val borderStrong = if (light) Color(0x33141A24) else Color(0x26FFFFFF)
    val surface2 = if (light) Color(0x0B000000) else Color(0x0AFFFFFF)
    val surface3 = if (light) Color(0x13000000) else Color(0x13FFFFFF)
    val hover = if (light) Color(0x0E121826) else Color(0x0EFFFFFF)
    val elev = if (light) Color.White else lerp(surface, Color.White, .10f)
    val onAccent = if (light) Color.White else Color(0xFF111214)
    val accentSoft = accent.copy(alpha = if (light) .14f else .18f)
    val sel = accent.copy(alpha = if (light) .16f else .22f)
    val danger = if (light) Color(0xFFC6362F) else Color(0xFFFF645C)
}
private val THEMES = listOf(
    RfTheme("charcoal", "Charcoal", Color(0xFF1B1C1F), Color(0xFF232428), Color(0xFFF0A64A)),
    RfTheme("deep-tide", "Deep Tide", Color(0xFF0E1A24), Color(0xFF152633), Color(0xFF3DD6C6)),
    RfTheme("ink", "Ink", Color(0xFF12151C), Color(0xFF1A1F29), Color(0xFF6E9BFF)),
    RfTheme("graphite", "Graphite", Color(0xFF202226), Color(0xFF2A2C31), Color(0xFF7CC4B8)),
    RfTheme("onyx", "Onyx", Color(0xFF19181A), Color(0xFF222024), Color(0xFFE3B964)),
    RfTheme("obsidian", "Obsidian", Color(0xFF15141B), Color(0xFF1E1C26), Color(0xFF9D7CFF)),
    RfTheme("carbon", "Carbon", Color(0xFF1C1C1C), Color(0xFF252525), Color(0xFFA3D96B)),
    RfTheme("glacier", "Glacier", Color(0xFFE9EEF3), Color(0xFFFFFFFF), Color(0xFF1F5FBF), light = true),
    RfTheme("paper", "Paper", Color(0xFFF3EFE7), Color(0xFFFFFEFB), Color(0xFFB4532A), light = true),
)
private val TAG_COLOURS = listOf("red" to Color(0xFFFF5C5C), "orange" to Color(0xFFFF9F43), "yellow" to Color(0xFFFECA57), "green" to Color(0xFF3DD68C),
    "blue" to Color(0xFF54A0FF), "purple" to Color(0xFFA27BFF), "grey" to Color(0xFF8E96A4))
private fun tagHex(c: String?) = TAG_COLOURS.firstOrNull { it.first == c }?.second

/** kind → icon + colour, as the web's kindOf / ICON_META */
private fun kindOf(x: JSONObject): String { val n = x.optString("name"); val t = x.optString("type")
    return when {
        x.optBoolean("dir") -> "folder"
        t.startsWith("image/") || Regex("\\.(png|jpe?g|gif|webp|bmp|svg|avif|ico|heic)$", RegexOption.IGNORE_CASE).containsMatchIn(n) -> "image"
        t.startsWith("video/") || Regex("\\.(mp4|webm|mov|mkv|avi|m4v|3gp)$", RegexOption.IGNORE_CASE).containsMatchIn(n) -> "video"
        t.startsWith("audio/") || Regex("\\.(mp3|wav|ogg|flac|m4a|aac|opus)$", RegexOption.IGNORE_CASE).containsMatchIn(n) -> "audio"
        t == "application/pdf" || n.endsWith(".pdf", true) -> "pdf"
        ARCHIVE.containsMatchIn(n) -> "archive"
        n.endsWith(".apk", true) -> "apk"
        t.startsWith("text/") || Regex("\\.(js|jsx|ts|tsx|py|json|xml|html?|css|scss|sh|bash|ps1|bat|cmd|sql|ini|cfg|conf|toml|ya?ml|md|markdown|log|txt|rs|go|java|kt|c|cpp|h|hpp|env)$", RegexOption.IGNORE_CASE).containsMatchIn(n) -> "text"
        else -> "file"
    } }
private fun kindIcon(k: String): Pair<ImageVector, Color> = when (k) {
    "folder" -> Icons.Outlined.Folder to Color(0xFFF0B44A); "image" -> Icons.Outlined.Image to Color(0xFF4FD9A4); "video" -> Icons.Outlined.Movie to Color(0xFFE573D1)
    "audio" -> Icons.Outlined.MusicNote to Color(0xFFB384FF); "pdf" -> Icons.Outlined.Description to Color(0xFFFF6E63); "archive" -> Icons.Outlined.FolderZip to Color(0xFFF59E42)
    "text" -> Icons.Outlined.Code to Color(0xFF62B8FF); "apk" -> Icons.Outlined.Android to Color(0xFF3DD68C)
    else -> Icons.AutoMirrored.Outlined.InsertDriveFile to Color(0xFF8D99AE)
}
private fun kindLabel(x: JSONObject) = if (x.optBoolean("dir")) "Folder" else x.optString("name").substringAfterLast('.', "").uppercase().ifBlank { "File" }

/** The phone's shared storage (internal "Download", "DCIM", "Pictures" …). */
private fun phoneRoot(): File = Environment.getExternalStorageDirectory()
private fun phoneAllowed(ctx: Context) = runCatching { if (Build.VERSION.SDK_INT >= 30) Environment.isExternalStorageManager()
    else ContextCompat.checkSelfPermission(ctx, Manifest.permission.READ_EXTERNAL_STORAGE) == android.content.pm.PackageManager.PERMISSION_GRANTED }.getOrDefault(false)
private fun phoneEntry(f: File) = JSONObject().put("name", f.name).put("dir", f.isDirectory).put("size", if (f.isFile) f.length() else 0L)
    .put("mtime", f.lastModified() / 1000).put("type", if (f.isFile) mimeOf(f.name) else "")
private fun phoneList(dir: String): JSONObject {
    val d = File(phoneRoot(), dir)
    val items = JSONArray(); d.listFiles()?.filter { !it.name.startsWith(".") }?.forEach { items.put(phoneEntry(it)) }
    return JSONObject().put("items", items).put("writable", d.canWrite()).put("free", phoneRoot().usableSpace)
}
private fun phoneSearch(dir: String, q: String): List<JSONObject> {
    val base = File(phoneRoot(), dir); val out = ArrayList<JSONObject>()
    base.walkTopDown().onEnter { !it.name.startsWith(".") || it == base }.maxDepth(8).forEach { f ->
        if (out.size < 300 && f != base && f.name.contains(q, true)) out += phoneEntry(f).put("rel", f.relativeTo(base).path)
    }
    return out
}

/** One explorer tab: where it is and its own back / forward history (web: Pane). */
private class FxTab(place: String, dir: String) {
    var place by mutableStateOf(place); var dir by mutableStateOf(dir)
    val back = mutableStateListOf<Pair<String, String>>(); val fwd = mutableStateListOf<Pair<String, String>>()
    fun go(p: String, d: String) { if (p == place && d == dir) return; back.add(place to dir); fwd.clear(); place = p; dir = d }
}

/** Places a popup at a point in the window, kept on screen (the web clamps its menu the same way). */
private class AtPoint(val x: Int, val y: Int) : PopupPositionProvider {
    override fun calculatePosition(anchorBounds: IntRect, windowSize: IntSize, layoutDirection: LayoutDirection, popupContentSize: IntSize): IntOffset {
        val px = x.coerceIn(16, maxOf(16, windowSize.width - popupContentSize.width - 16))
        val py = (if (y + popupContentSize.height > windowSize.height - 16) y - popupContentSize.height else y).coerceIn(16, maxOf(16, windowSize.height - popupContentSize.height - 16))
        return IntOffset(px, py)
    }
}

private class Menu(val x: Int, val y: Int, val entry: JSONObject?, val full: String?)

@Composable
fun FilesScreen(path: String, nav: NativeNav) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val haptic = LocalHapticFeedback.current
    fun qp(k: String) = Regex("[?&]$k=([^&]*)").find(path)?.groupValues?.get(1)?.let { java.net.URLDecoder.decode(it, "UTF-8") }
    val places = rememberLoad { runCatching { Net.getObj("$API/places").optJSONArray("places")?.objs().orEmpty() }.getOrDefault(emptyList()) }

    // the web page's own explorer settings: theme and favourites
    var themeId by remember { mutableStateOf("charcoal") }
    var favs by remember { mutableStateOf(listOf<JSONObject>()) }
    LaunchedEffect(Unit) {
        nav.js("JSON.stringify({t:localStorage.getItem('nexus-rf-theme'),f:localStorage.getItem('nexus-files-favs')})") { r ->
            val o = runCatching { JSONObject(JSONArray("[$r]").optString(0)) }.getOrNull() ?: return@js
            o.optString("t").takeIf { t -> THEMES.any { it.id == t } }?.let { themeId = it }
            favs = runCatching { JSONArray(o.optString("f")).objs() }.getOrDefault(emptyList())
        }
    }
    val T = THEMES.firstOrNull { it.id == themeId } ?: THEMES[0]
    fun saveTheme(id: String) { themeId = id; nav.js("localStorage.setItem('nexus-rf-theme', ${JSONObject.quote(id)})") }
    fun saveFavs(l: List<JSONObject>) { favs = l; nav.js("localStorage.setItem('nexus-files-favs', ${JSONObject.quote(JSONArray(l).toString())})") }

    val tabs = remember { mutableStateListOf(FxTab(qp("place") ?: (if (qp("phone") != null) FIRST else ""), qp("path") ?: "")) }
    var active by remember { mutableIntStateOf(0) }
    val tab = tabs[active.coerceIn(0, tabs.lastIndex)]
    LaunchedEffect(places.value) { tabs.forEach { t -> if (t.place.isBlank()) t.place = places.value?.firstOrNull()?.optString("key") ?: FIRST } }
    val place = tab.place; val dir = tab.dir
    val phone = place == PHONE; val arc = inside(dir); val tool = remember(place) { FileTool(phone, place) }
    var tooling by remember { mutableStateOf<Pair<String, List<String>>?>(null) }      // compress | bulk | usage | dups | compare, and what for
    var mark by remember { mutableStateOf<Pair<String, String>?>(null) }               // the folder to compare with
    val special = place == TAGS || place == TRASH
    var allowed by remember { mutableStateOf(phoneAllowed(ctx)) }
    LifecycleResumeEffect(Unit) { allowed = phoneAllowed(ctx); onPauseOrDispose { } }

    var filter by remember { mutableStateOf("") }; var search by remember { mutableStateOf("") }
    var results by remember { mutableStateOf<List<JSONObject>?>(null) }
    var tick by remember { mutableIntStateOf(0) }
    var tagFilter by remember { mutableStateOf<String?>(null) }
    val tags = rememberLoad(key = tick) { runCatching { Net.getObj("$API/tags").optJSONObject("tags") }.getOrNull() ?: JSONObject() }
    val list = rememberLoad(key = "$place|$dir|$allowed|$tick") {
        when {
            place.isBlank() -> null
            phone && arc == null -> if (allowed) withContext(Dispatchers.IO) { phoneList(dir) } else null
            place == TRASH -> Net.getObj("$API/trash").let { r -> JSONObject().put("writable", true).put("items", JSONArray(r.optJSONArray("items")?.objs().orEmpty().map { t ->
                JSONObject().put("name", t.optString("name")).put("dir", false).put("size", t.optLong("bytes")).put("mtime", t.optLong("deleted")).put("type", "")
                    .put("_trash", t.optString("id")).put("_from", "${t.optString("place")}/${t.optString("path")}") })).put("days", r.optInt("days", 30)) }
            place == TAGS -> null
            arc != null -> try { withContext(Dispatchers.IO) { tool.listInside(arc.first, arc.second) } } catch (_: Locked) { JSONObject().put("writable", false).put("items", JSONArray()).put("_locked", true) }
                catch (x: filecore.FileCore.Failed) { throw ApiError(400, x.message ?: "Couldn't open the archive.") }
            else -> Net.getObj("$API/list?place=${e(place)}&path=${e(dir)}")
        } }
    var view by remember { mutableStateOf("details") }
    var sort by remember { mutableStateOf("name") }; var asc by remember { mutableStateOf(true) }
    var selecting by remember { mutableStateOf(false) }; var picked by remember { mutableStateOf(setOf<String>()) }
    var clip by remember { mutableStateOf<Triple<String, String, List<String>>?>(null) }      // op (move | copy), from place, full paths
    var busy by remember { mutableStateOf<String?>(null) }
    var side by remember { mutableStateOf(false) }; var settings by remember { mutableStateOf(false) }; var help by remember { mutableStateOf(false) }
    var menu by remember { mutableStateOf<Menu?>(null) }
    var dlg by remember { mutableStateOf<Pair<String, JSONObject?>?>(null) }; var text by remember { mutableStateOf("") }
    var look by remember { mutableStateOf<Pair<JSONObject, String>?>(null) }; var props by remember { mutableStateOf<Pair<JSONObject, String>?>(null) }
    var askDel by remember { mutableStateOf<List<String>?>(null) }
    var unlock by remember { mutableStateOf<String?>(null) }; var usageOf by remember { mutableStateOf<Pair<String, String>?>(null) }
    LaunchedEffect(Unit) { withContext(Dispatchers.IO) { FileTool.sweep(ctx) } }
    LaunchedEffect(place, dir) { picked = emptySet(); filter = ""; search = ""; results = null; selecting = false }

    fun go(p: String, d: String = "") { tab.go(p, d); side = false; tagFilter = null }
    fun goBack() { tab.back.removeLastOrNull()?.let { (p, d) -> tab.fwd.add(tab.place to tab.dir); tab.place = p; tab.dir = d } }
    fun goFwd() { tab.fwd.removeLastOrNull()?.let { (p, d) -> tab.back.add(tab.place to tab.dir); tab.place = p; tab.dir = d } }
    fun up() { if (dir.isBlank()) return
        if (arc != null) { if (arc.second.isBlank()) tab.go(place, arc.first.substringBeforeLast('/', "")) else tab.go(place, insideOf(arc.first, arc.second.substringBeforeLast('/', ""))) } else tab.go(place, dir.substringBeforeLast('/', "")) }
    BackHandler(enabled = true) {
        when {
            menu != null -> menu = null; side -> side = false; settings -> settings = false
            selecting -> { selecting = false; picked = emptySet() }; results != null -> { results = null; search = "" }
            tab.back.isNotEmpty() -> goBack(); dir.isNotBlank() -> up(); else -> nav.back()
        }
    }
    val writable = list.value?.optBoolean("writable") == true && !special
    val transfersOk = Policy.state.collectAsState().value.canChange("files_save")
    fun refresh() { FileTool.forget(); tick++; if (!phone) list.reload() }
    fun act(f: suspend () -> Unit, ok: String) = scope.launch { runCatching { withContext(Dispatchers.IO) { f() } }.onSuccess { GToast.show(ok) }.onFailure { GToast.show(it.message ?: "Failed") }; refresh() }
    fun pf(rel: String) = File(phoneRoot(), rel)
    fun placeObj(k: String) = places.value?.firstOrNull { it.optString("key") == k }
    fun placeLabel(k: String) = when (k) { PHONE -> "This phone"; TAGS -> "Tags"; TRASH -> "Recycle bin"; else -> placeObj(k)?.optString("label") ?: "My folder" }
    fun uncOf(k: String, rel: String): String { val u = placeObj(k)?.optString("unc")?.trimEnd('\\', '/').orEmpty()
        return if (u.isNotBlank()) (if (rel.isBlank()) u else u + "\\" + rel.split('/').filter { it.isNotBlank() }.joinToString("\\")) else "/$k/$rel" }
    fun copyText(s: String, what: String) { (ctx.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager).setPrimaryClip(ClipData.newPlainText(what, s)); GToast.show("Copied $s") }
    fun openPhone(f: File, share: Boolean = false) = runCatching {
        val u = FileProvider.getUriForFile(ctx, ctx.packageName + ".files", f)
        val i = if (share) Intent(Intent.ACTION_SEND).setType(mimeOf(f.name)).putExtra(Intent.EXTRA_STREAM, u) else Intent(Intent.ACTION_VIEW).setDataAndType(u, mimeOf(f.name))
        ctx.startActivity(Intent.createChooser(i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION), if (share) "Share ${f.name}" else "Open ${f.name}").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }.onFailure { GToast.show("No app on this phone can open ${f.name}") }
    // where an entry really lives (the Tags view lists items from any folder)
    fun srcPlace(x: JSONObject) = x.optString("_place").ifBlank { place }
    fun fullOf(x: JSONObject) = x.optString("_path").ifBlank { join(dir, x.optString("rel").ifBlank { x.optString("name") }) }
    fun download(x: JSONObject, full: String) { val pl = srcPlace(x)
        if (x.optBoolean("dir")) Downloads.fetch(ctx, "$API/tar?place=${e(pl)}&path=${e(full.substringBeforeLast('/', ""))}&names=${e(full.substringAfterLast('/'))}", x.optString("name") + ".tar")?.let { GToast.show(it) }
        else Downloads.fetch(ctx, "$API/get?place=${e(pl)}&path=${e(full)}", x.optString("name"))?.let { GToast.show(it) } }
    fun open(x: JSONObject, full: String) {
        val pl = srcPlace(x)
        when {
            selecting -> picked = if (full in picked) picked - full else picked + full
            place == TRASH -> props = x to full
            x.optBoolean("dir") -> { go(pl, full); results = null }
            inside(full) != null -> { if (pl != PHONE && !transfersOk && kindOf(x) !in setOf("image", "text")) { GToast.show("Saving files is turned off on this device."); return }
                val (a, en) = inside(full)!!; busy = "Opening…"
                scope.launch { runCatching { FileTool(pl == PHONE, pl).take(ctx, a, en) }.onSuccess { f -> if (kindOf(x) == "image" || (kindOf(x) == "text" && f.length() < 512 * 1024)) look = JSONObject(x.toString()).put("_place", CACHE) to f.path else openPhone(f) }
                    .onFailure { GToast.show(it.message ?: "Couldn't open ${x.optString("name")}") }; busy = null } }
            ARCHIVE.containsMatchIn(x.optString("name")) -> { go(pl, insideOf(full, "")); results = null }
            kindOf(x) == "image" || (kindOf(x) == "text" && x.optLong("size") < 512 * 1024) -> look = x to full     // DirectLook first, as the web
            pl == PHONE -> openPhone(pf(full))
            OFFICE.containsMatchIn(x.optString("name")) -> nav.open("/doc?place=${e(pl)}&path=${e(full)}&mode=view")
            kindOf(x) in setOf("pdf", "video", "audio") -> look = x to full
            else -> download(x, full)
        }
    }

    // ---- uploads: from Android's picker into the open server folder
    suspend fun uploadUri(u: Uri, targetPlace: String, targetDir: String) {
        val maxBytes = 200L * 1024 * 1024
        val (name, size, type) = withContext(Dispatchers.IO) {
            val nm = ctx.contentResolver.query(u, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c -> if (c.moveToFirst()) c.getString(0) else null } ?: "upload"
            var total = 0L                                                       // counted by reading it once: what an app says about the size is not always right
            (ctx.contentResolver.openInputStream(u) ?: error("Could not open $nm.")).use { i ->
                val buf = ByteArray(1 shl 16)
                while (true) { val n = i.read(buf); if (n < 0) break; total += n; require(total <= maxBytes) { "$nm is too large to upload from the phone." } }
            }
            Triple(nm, total, ctx.contentResolver.getType(u) ?: "application/octet-stream")
        }
        Net.postStream("$API/upload?place=${e(targetPlace)}&path=${e(targetDir)}&name=${e(name)}", size, type, HDR) { ctx.contentResolver.openInputStream(u) ?: throw java.io.IOException("Could not open $name.") }
    }
    val pick = rememberLauncherForActivityResult(ActivityResultContracts.GetMultipleContents()) { uris: List<Uri> ->
        if (uris.isEmpty()) return@rememberLauncherForActivityResult
        if (!transfersOk) { GToast.show("File transfers are turned off on this device."); return@rememberLauncherForActivityResult }
        val targetPlace = place; val targetDir = dir
        scope.launch {
            var ok = 0; busy = "Uploading…"
            uris.forEach { u -> runCatching { uploadUri(u, targetPlace, targetDir) }.onSuccess { ok++ }.onFailure { GToast.show(it.message ?: "Upload failed") } }
            busy = null; if (ok > 0) GToast.show("Uploaded $ok file(s)"); refresh()
        }
    }
    val askRead = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { allowed = phoneAllowed(ctx) }
    fun askPhone() {
        if (Build.VERSION.SDK_INT >= 30) runCatching { ctx.startActivity(Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION, Uri.parse("package:${ctx.packageName}")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
            .recoverCatching { ctx.startActivity(Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
        else askRead.launch(arrayOf(Manifest.permission.READ_EXTERNAL_STORAGE, Manifest.permission.WRITE_EXTERNAL_STORAGE))
    }

    // ---- paste: inside the server, inside the phone, or across (phone → server uploads, server → phone downloads)
    fun paste(op: String, from: String, paths: List<String>, into: String = dir) {
        when {
            !writable -> GToast.show("This folder is read-only for you.")
            from == place && paths.any { it == into || ("$into/").startsWith("$it/") } -> GToast.show("A folder can't go inside itself.")
            from == place && op == "move" && paths.all { it.substringBeforeLast('/', "") == into } -> GToast.show("Already in this folder.")
            from == PHONE && phone -> act({
                paths.forEach { rel -> val src = pf(rel); val dst = File(pf(into), src.name)
                    require(!dst.exists()) { "${src.name} is already here." }
                    if (op == "move") { if (!src.renameTo(dst)) { src.copyRecursively(dst); src.deleteRecursively() } } else src.copyRecursively(dst) } },
                "${if (op == "move") "Moved" else "Copied"} ${paths.size} item(s)")
            from != PHONE && !phone && from == place -> act({ Net.post("$API/$op", JSONObject().put("place", place).put("paths", JSONArray(paths)).put("to", into), HDR) },
                "${if (op == "move") "Moved" else "Copied"} ${paths.size} item(s)")
            !transfersOk -> GToast.show("File transfers are turned off on this device.")
            from == PHONE -> { busy = "Uploading…"; act({
                paths.forEach { rel -> val f = pf(rel); require(f.isFile) { "Only files can be uploaded (${f.name} is a folder)." }
                    require(f.length() <= 200L * 1024 * 1024) { "${f.name} is too large to upload from the phone." }
                    Net.postStream("$API/upload?place=${e(place)}&path=${e(into)}&name=${e(f.name)}", f.length(), mimeOf(f.name), HDR) { f.inputStream() } } }, "Uploaded ${paths.size} file(s)").invokeOnCompletion { busy = null } }
            phone -> { busy = "Saving to the phone…"; act({
                paths.forEach { rp -> val name = rp.substringAfterLast('/'); val dst = File(pf(into), name)
                    require(!dst.exists()) { "$name is already in this folder." }
                    Net.saveTo("$API/get?place=${e(from)}&path=${e(rp)}", dst, HDR) } }, "Saved ${paths.size} file(s) to the phone").invokeOnCompletion { busy = null } }
            else -> GToast.show("Moving between different server places isn't possible — copy to the phone first.")
        }
    }
    fun delete(paths: List<String>, permanent: Boolean = false) {
        if (phone) act({ paths.forEach { require(pf(it).deleteRecursively()) { "Couldn't delete ${it.substringAfterLast('/')}" } } }, "Deleted ${paths.size} item(s)")
        else scope.launch {
            runCatching { Net.post("$API/delete", JSONObject().put("place", place).put("paths", JSONArray(paths)).apply { if (permanent) put("permanent", true) }, HDR) }
                .onSuccess { r -> val ids = r.optJSONArray("trash"); GToast.show(if (permanent) "Deleted ${paths.size} item(s)" else "Moved ${paths.size} item(s) to the Recycle bin")
                    if (ids != null && ids.length() > 0) busy = null }
                .onFailure { GToast.show(it.message ?: "Couldn't delete") }
            refresh()
        }
    }
    fun setTag(x: JSONObject, full: String, colour: String?) = act({ Net.post("$API/tag", JSONObject().put("place", srcPlace(x)).put("paths", JSONArray(listOf(full))).put("colour", colour ?: JSONObject.NULL), HDR) },
        if (colour == null) "Tag removed" else "Tagged ${TAG_COLOURS.first { it.first == colour }.first}")
    fun tagOf(x: JSONObject, full: String) = tags.value?.optString("${srcPlace(x)}|$full")?.ifBlank { null }

    // the items on show: the folder, search results, the Tags collection, or the recycle bin
    val tagItems = remember(tags.value, place, tagFilter) {
        if (place != TAGS) null else tags.value?.let { t -> t.keys().asSequence().mapNotNull { k -> val c = t.optString(k); if (tagFilter != null && c != tagFilter) return@mapNotNull null
            val pl = k.substringBefore('|'); val rel = k.substringAfter('|')
            JSONObject().put("name", rel.substringAfterLast('/')).put("dir", !rel.substringAfterLast('/').contains('.')).put("size", 0L).put("mtime", 0L).put("type", "")
                .put("_place", pl).put("_path", rel).put("rel", "${placeLabel(pl)}/$rel") }.toList() } }
    val raw = results ?: tagItems ?: list.value?.optJSONArray("items")?.objs()
    val items = raw?.filter { filter.isBlank() || it.optString("name").contains(filter.trim(), true) }
        ?.sortedWith(compareByDescending<JSONObject> { it.optBoolean("dir") }.then(when (sort) {
            "date" -> compareBy<JSONObject> { it.optLong("mtime") }; "size" -> compareBy { it.optLong("size") }; "type" -> compareBy { kindLabel(it) }
            else -> compareBy { it.optString("name").lowercase() } }.let { if (asc) it else it.reversed() }))
    fun sortBy(k: String) { if (sort == k) asc = !asc else { sort = k; asc = k == "name" || k == "type" } }
    fun startSearch() { val q = search.trim(); if (q.isBlank() || special) return; if (arc != null) { filter = q; return }
        scope.launch { busy = "Searching…"
            runCatching { if (phone) withContext(Dispatchers.IO) { phoneSearch(dir, q) } else Net.getObj("$API/search?place=${e(place)}&path=${e(dir)}&q=${e(q)}").optJSONArray("items")?.objs().orEmpty() }
                .onSuccess { results = it.filter { x -> !x.optString("name").startsWith(".") } }.onFailure { GToast.show(it.message ?: "Search failed") }; busy = null } }
    fun showMenu(x: JSONObject?, full: String?, at: Offset) {
        haptic.performHapticFeedback(HapticFeedbackType.LongPress)
        if (full != null && !selecting) picked = setOf(full)
        menu = Menu(at.x.toInt(), at.y.toInt(), x, full)
    }

    // a phone held sideways: one tool row, and the bars at the foot only while they are needed, so the files keep the height
    val short = androidx.compose.ui.platform.LocalConfiguration.current.screenHeightDp < 480
    // ================= the explorer window
    Box(Modifier.fillMaxSize().padding(start = 12.dp, end = 12.dp, top = 8.dp, bottom = 10.dp)) {
        Column(Modifier.fillMaxSize().clip(RoundedCornerShape(8.dp)).background(T.surface).border(1.dp, T.border, RoundedCornerShape(8.dp))) {
            // 1. tab strip
            Row(Modifier.fillMaxWidth().heightIn(min = 44.dp).background(T.bg).padding(start = 4.dp, end = 4.dp), verticalAlignment = Alignment.Bottom) {
                RfIcon(T, Icons.Outlined.ViewSidebar, "Places", on = side, modifier = Modifier.align(Alignment.CenterVertically)) { side = !side }
                Row(Modifier.weight(1f).horizontalScroll(rememberScrollState()), verticalAlignment = Alignment.Bottom) {
                    tabs.forEachIndexed { i, t ->
                        val on = i == active
                        Row(Modifier.padding(start = 2.dp).widthIn(min = 100.dp, max = 190.dp).height(31.dp).clip(RoundedCornerShape(topStart = 8.dp, topEnd = 8.dp))
                            .background(if (on) T.surface else Color.Transparent).then(if (on) Modifier.border(1.dp, T.border, RoundedCornerShape(topStart = 8.dp, topEnd = 8.dp)) else Modifier)
                            .drawBehind { if (on) drawRect(T.accent, size = androidx.compose.ui.geometry.Size(size.width, 2.dp.toPx())) }
                            .clickable { active = i }.padding(start = 10.dp, end = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                            Icon(if (t.place == PHONE) Icons.Outlined.Smartphone else if (t.place == TRASH) Icons.Outlined.Delete else Icons.Outlined.Folder, null, Modifier.size(13.dp), tint = if (on) T.text else T.muted)
                            Spacer(Modifier.width(7.dp))
                            Text((inside(t.dir)?.takeIf { it.second.isBlank() }?.first ?: t.dir).substringAfterLast('/').ifBlank { placeLabel(t.place) }, style = rf(12.5f, FontWeight.Medium, if (on) T.text else T.muted), maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
                            Box(Modifier.padding(start = 4.dp).size(20.dp).clip(RoundedCornerShape(4.dp)).clickable {
                                if (tabs.size > 1) { tabs.removeAt(i); if (active >= tabs.size) active = tabs.lastIndex else if (active > i) active-- } }, Alignment.Center) {
                                Icon(Icons.Outlined.Close, "Close tab", Modifier.size(11.dp), tint = T.faint) }
                        }
                    }
                    Box(Modifier.padding(start = 4.dp, bottom = 3.dp).size(26.dp).clip(RoundedCornerShape(6.dp)).border(1.dp, T.border, RoundedCornerShape(6.dp)).clickable {
                        tabs.add(FxTab(place.takeIf { !special } ?: (places.value?.firstOrNull()?.optString("key") ?: FIRST), if (special) "" else dir)); active = tabs.lastIndex }, Alignment.Center) {
                        Icon(Icons.Outlined.Add, "New tab", Modifier.size(14.dp), tint = T.muted) }
                }
                Row(Modifier.align(Alignment.CenterVertically)) {
                    RfIcon(T, Icons.AutoMirrored.Outlined.HelpOutline, "Help") { help = true }
                    RfIcon(T, Icons.Outlined.Settings, "Themes & settings", on = settings) { settings = !settings }
                }
            }
            // 2. global bar: views, filter · upload, new folder, select, refresh
            val tools: @Composable () -> Unit = {
                    if (writable && !phone) RfButton(T, "Upload", Icons.Outlined.Upload, primary = true) { pick.launch("*/*") }
                    if (writable) RfButton(T, "New folder", Icons.Outlined.CreateNewFolder) { text = "New folder"; dlg = "mkdir" to null }
                    RfButton(T, if (selecting) "Done" else "Select", Icons.Outlined.Checklist, on = selecting) { selecting = !selecting; picked = emptySet() }
                    RfIcon(T, Icons.Outlined.Refresh, "Refresh") { refresh() }
            }
            Column(Modifier.fillMaxWidth().background(T.surface).padding(horizontal = 8.dp, vertical = 6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Row(Modifier.clip(RoundedCornerShape(6.dp)).background(T.surface2).border(1.dp, T.border, RoundedCornerShape(6.dp)).padding(2.dp)) {
                        listOf("details" to Icons.AutoMirrored.Outlined.List, "grid" to Icons.Outlined.GridView, "list" to Icons.Outlined.CheckBox, "photos" to Icons.Outlined.Image).forEach { (k, ic) ->
                            Box(Modifier.size(30.dp, 26.dp).clip(RoundedCornerShape(5.dp)).background(if (view == k) T.accentSoft else Color.Transparent).clickable { view = k }, Alignment.Center) {
                                Icon(ic, k, Modifier.size(15.dp), tint = if (view == k) T.accent else T.muted) } }
                    }
                    RfField(T, filter, { filter = it }, "Filter", Icons.Outlined.FilterAlt, Modifier.weight(1f)); if (short) tools()
                }
                if (!short) Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) { tools() }
            }
            Box(Modifier.fillMaxWidth().height(1.dp).background(T.border))
            // 3. pane bar: back, forward, up, path, search
            val crumbs = rememberScrollState(); LaunchedEffect(dir, crumbs.maxValue) { crumbs.scrollTo(crumbs.maxValue) }      // the folder you are in stays in view
            Row(Modifier.fillMaxWidth().padding(horizontal = 6.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                RfIcon(T, Icons.AutoMirrored.Outlined.ArrowBack, "Back", enabled = tab.back.isNotEmpty()) { goBack() }
                RfIcon(T, Icons.AutoMirrored.Outlined.ArrowForward, "Forward", enabled = tab.fwd.isNotEmpty()) { goFwd() }
                RfIcon(T, Icons.Outlined.ArrowUpward, "Up", enabled = dir.isNotBlank()) { up() }
                Row(Modifier.weight(1f).height(30.dp).clip(RoundedCornerShape(6.dp)).background(T.surface2).border(1.dp, T.border, RoundedCornerShape(6.dp)).horizontalScroll(crumbs)
                    .padding(horizontal = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                    Row(Modifier.clickable { go(place, "") }, verticalAlignment = Alignment.CenterVertically) {
                        Icon(when (place) { PHONE -> Icons.Outlined.Smartphone; TAGS -> Icons.Outlined.Sell; TRASH -> Icons.Outlined.Delete; else -> Icons.Outlined.Home }, null, Modifier.size(13.dp), tint = T.text)
                        Spacer(Modifier.width(6.dp)); Text(placeLabel(place), style = rf(12.5f, FontWeight.Medium, T.text), maxLines = 1)
                    }
                    val parts = dir.split('/').filter { it.isNotBlank() }
                    parts.forEachIndexed { i, s ->
                        Icon(Icons.Outlined.ChevronRight, null, Modifier.size(14.dp), tint = T.faint)
                        Text(if (s.endsWith("!") && ARCHIVE.containsMatchIn(s.dropLast(1))) s.dropLast(1) else s, style = rf(12.5f, FontWeight.Medium, if (i == parts.lastIndex) T.text else T.muted), maxLines = 1, modifier = Modifier.clickable { parts.take(i + 1).joinToString("/").let { to -> go(place, if (s.endsWith("!") && ARCHIVE.containsMatchIn(s.dropLast(1))) "$to/" else to) } })
                    }
                }
                Spacer(Modifier.width(6.dp))
                RfField(T, search, { search = it; if (it.isBlank()) results = null }, "Search…", Icons.Outlined.Search, Modifier.width(112.dp), onGo = { startSearch() })
            }
            // 4. the content
            Box(Modifier.weight(1f).fillMaxWidth()) {
                var rootPos by remember { mutableStateOf(Offset.Zero) }
                val bgMenu = Modifier.onGloballyPositioned { rootPos = it.positionInWindow() }
                    .pointerInput(place, dir, writable) { detectTapGestures(onLongPress = { o -> if (!special) showMenu(null, null, rootPos + o) }) }
                when {
                    place.isBlank() && places.value != null -> Box(Modifier.fillMaxSize(), Alignment.Center) { Text("You have no file places yet. Ask IT for access.", style = rf(13f, color = T.muted), textAlign = TextAlign.Center) }
                    place.isBlank() || (places.value == null && !phone) -> Box(Modifier.fillMaxSize(), Alignment.Center) { CircularProgressIndicator(Modifier.size(22.dp), color = T.accent, strokeWidth = 2.dp) }
                    phone && !allowed -> Box(Modifier.fillMaxSize(), Alignment.Center) { Column(Modifier.verticalScroll(rememberScrollState()).padding(horizontal = 24.dp, vertical = 12.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                        Icon(Icons.Outlined.Smartphone, null, Modifier.size(32.dp), tint = T.accent); Spacer(Modifier.height(8.dp))
                        Text("See this phone's files", style = rf(16f, FontWeight.SemiBold, T.text)); Spacer(Modifier.height(6.dp))
                        Text(if (Build.VERSION.SDK_INT >= 30) "Android asks you once: turn on “Allow access to manage all files” for KILO-Workspace, then come back." else "Android asks you once to let NEXUS-GRID read and save files.",
                            style = rf(13f, color = T.muted), textAlign = TextAlign.Center)
                        Spacer(Modifier.height(14.dp)); RfButton(T, "Allow access", Icons.Outlined.LockOpen, primary = true) { askPhone() }
                    } }
                    list.value == null && list.error != null && results == null && tagItems == null -> Column(Modifier.fillMaxSize().padding(24.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
                        Text(list.error!!, style = rf(13f, color = T.muted), textAlign = TextAlign.Center); Spacer(Modifier.height(10.dp)); RfButton(T, "Retry", Icons.Outlined.Refresh) { refresh() } }
                    items == null -> Box(Modifier.fillMaxSize(), Alignment.Center) { CircularProgressIndicator(Modifier.size(22.dp), color = T.accent, strokeWidth = 2.dp) }
                    items.isEmpty() -> Box(Modifier.fillMaxSize().then(bgMenu), Alignment.Center) {
                        Column(horizontalAlignment = Alignment.CenterHorizontally) {
                            Icon(if (place == TRASH) Icons.Outlined.DeleteOutline else Icons.Outlined.FolderOpen, null, Modifier.size(38.dp), tint = T.faint); Spacer(Modifier.height(8.dp))
                            Text(when { results != null || filter.isNotBlank() -> "Nothing matches."; place == TRASH -> "The Recycle bin is empty."; place == TAGS -> "Nothing tagged yet. Long-press a file → Tag."; list.value?.optBoolean("_locked") == true -> "This archive has a password."; arc != null -> "Nothing in here."; else -> "This folder is empty." },
                                style = rf(13f, color = T.muted))
                        } }
                    view == "grid" || view == "photos" -> LazyVerticalGrid(GridCells.Adaptive(if (view == "photos") 104.dp else 96.dp), Modifier.fillMaxSize().then(bgMenu),
                        contentPadding = PaddingValues(8.dp), horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        items(items, key = { fullOf(it) + srcPlace(it) }) { x -> val full = fullOf(x)
                            FxTile(T, x, srcPlace(x), full, photos = view == "photos", sel = full in picked, tag = tagHex(tagOf(x, full)), onTap = { open(x, full) }, onLong = { at -> showMenu(x, full, at) }) } }
                    else -> LazyColumn(Modifier.fillMaxSize().then(bgMenu)) {
                        if (view == "details") item { Row(Modifier.fillMaxWidth().height(30.dp).background(T.surface).padding(horizontal = 14.dp), verticalAlignment = Alignment.CenterVertically) {
                            ColHead(T, "Name", sort == "name", asc, Modifier.weight(1f)) { sortBy("name") }
                            ColHead(T, if (place == TRASH) "Deleted" else "Size", sort == (if (place == TRASH) "date" else "size"), asc, Modifier.width(78.dp), TextAlign.End) { sortBy(if (place == TRASH) "date" else "size") }
                            Spacer(Modifier.width(34.dp)) }
                            Box(Modifier.fillMaxWidth().height(1.dp).background(T.border)) }
                        items(items, key = { fullOf(it) + srcPlace(it) }) { x -> val full = fullOf(x)
                            FxRow(T, x, full, compact = view == "list", inResults = results != null || place == TAGS, trash = place == TRASH, selecting = selecting, sel = full in picked, tag = tagHex(tagOf(x, full)),
                                onTap = { open(x, full) }, onLong = { at -> showMenu(x, full, at) }) }
                        item { Spacer(Modifier.height(40.dp)) }
                    }
                }
                busy?.let { b -> Row(Modifier.align(Alignment.TopCenter).padding(top = 8.dp).clip(CircleShape).background(T.elev).border(1.dp, T.borderStrong, CircleShape).padding(horizontal = 12.dp, vertical = 6.dp),
                    verticalAlignment = Alignment.CenterVertically) { CircularProgressIndicator(Modifier.size(13.dp), strokeWidth = 2.dp, color = T.accent); Spacer(Modifier.width(8.dp)); Text(b, style = rf(12f, color = T.text)) } }
            }
            // 5. clipboard line, status line, mobile action bar
            clip?.let { (op, from, paths) ->
                Row(Modifier.fillMaxWidth().background(T.accentSoft).padding(horizontal = 12.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                    Icon(if (op == "move") Icons.Outlined.ContentCut else Icons.Outlined.ContentCopy, null, Modifier.size(14.dp), tint = T.accent); Spacer(Modifier.width(8.dp))
                    Text("${paths.size} ${if (op == "move") "cut" else "copied"}" + if ((from == PHONE) != phone) (if (from == PHONE) " from the phone" else " from the server") else "",
                        style = rf(12f, FontWeight.Medium, T.text), modifier = Modifier.weight(1f), maxLines = 1)
                    if (writable) RfButton(T, "Paste", Icons.Outlined.ContentPaste, primary = true) { paste(op, from, paths); clip = null }
                    RfIcon(T, Icons.Outlined.Close, "Clear") { clip = null }
                }
            }
            if (!short) Row(Modifier.fillMaxWidth().background(T.bg).padding(horizontal = 12.dp, vertical = 5.dp), verticalAlignment = Alignment.CenterVertically) {
                val n = items?.size ?: 0
                Text(buildString { append("$n item${if (n == 1) "" else "s"}"); if (picked.isNotEmpty()) append(" · ${picked.size} selected")
                    if (results != null) append(" · found below"); list.value?.optLong("free")?.takeIf { it > 0 && !special }?.let { append(" · ${size(it)} free") }
                    if (place == TRASH) append(" · kept ${list.value?.optInt("days", 30) ?: 30} days"); if (!writable && !special && list.value != null) append(if (arc != null) " · inside an archive" else " · read-only") },
                    style = rf(11f, color = T.faint), maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            if (!short || selecting || picked.isNotEmpty()) Row(Modifier.fillMaxWidth().heightIn(min = 52.dp).background(T.surface).drawBehind { drawRect(T.border, size = androidx.compose.ui.geometry.Size(size.width, 1.dp.toPx())) }.padding(horizontal = 4.dp),
                horizontalArrangement = Arrangement.SpaceAround, verticalAlignment = Alignment.CenterVertically) {
                val one = picked.singleOrNull()?.let { k -> items?.firstOrNull { fullOf(it) == k } }
                MobAct(T, Icons.AutoMirrored.Outlined.ArrowBack, "Back", tab.back.isNotEmpty()) { goBack() }
                MobAct(T, Icons.Outlined.ArrowUpward, "Up", dir.isNotBlank()) { up() }
                MobAct(T, Icons.Outlined.Visibility, "Look", one != null && one.optBoolean("dir").not()) { one?.let { if (arc != null) { selecting = false; open(it, fullOf(it)) } else look = it to fullOf(it) } }
                MobAct(T, Icons.Outlined.ContentCopy, "Copy", picked.isNotEmpty() && !special && arc == null) { clip = Triple("copy", place, picked.toList()); GToast.show("Copied ${picked.size} — open a folder and Paste"); selecting = false; picked = emptySet() }
                MobAct(T, Icons.Outlined.Delete, "Delete", picked.isNotEmpty() && (writable || place == TRASH)) { askDel = picked.toList() }
            }
        }

        // ---- sidebar (slides in over the content, as the web's phone layout)
        AnimatedVisibility(side, enter = fadeIn(), exit = fadeOut(), modifier = Modifier.matchParentSize().padding(top = 38.dp)) {
            Box(Modifier.fillMaxSize().clip(RoundedCornerShape(bottomStart = 8.dp, bottomEnd = 8.dp)).background(Color.Black.copy(alpha = .45f)).clickable(remember { MutableInteractionSource() }, null) { side = false })
        }
        AnimatedVisibility(side, enter = slideInHorizontally { -it }, exit = slideOutHorizontally { -it }, modifier = Modifier.padding(top = 38.dp, bottom = 48.dp)) {
            Column(Modifier.fillMaxWidth(0.78f).widthIn(max = 280.dp).fillMaxHeight().clip(RoundedCornerShape(bottomStart = 8.dp)).background(T.surface).border(1.dp, T.border).verticalScroll(rememberScrollState()).padding(8.dp)) {
                SideHead(T, "Places")
                places.value.orEmpty().forEach { pl -> SideItem(T, if (pl.optString("key").contains("share", true)) Icons.Outlined.FolderShared else Icons.Outlined.Group, pl.optString("label"),
                    on = place == pl.optString("key")) { go(pl.optString("key")) } }
                if (HAS_PHONE) SideItem(T, Icons.Outlined.Smartphone, "This phone", on = phone, hint = "device") { go(PHONE) }
                SideHead(T, "Collections")
                SideItem(T, Icons.Outlined.Sell, "Tags", on = place == TAGS && tagFilter == null, hint = (tags.value?.length() ?: 0).takeIf { it > 0 }?.toString()) { go(TAGS) }
                Row(Modifier.padding(start = 10.dp, top = 2.dp, bottom = 6.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    TAG_COLOURS.forEach { (id, c) -> Box(Modifier.size(if (tagFilter == id) 16.dp else 13.dp).clip(CircleShape).background(c).clickable { go(TAGS); tagFilter = id }) } }
                SideItem(T, Icons.Outlined.Delete, "Recycle bin", on = place == TRASH) { go(TRASH) }
                SideHead(T, "Favourites") { if (!special) { saveFavs(favs.filterNot { it.optString("place") == place && it.optString("path") == dir } +
                    JSONObject().put("place", place).put("path", dir).put("label", dir.substringAfterLast('/').ifBlank { placeLabel(place) })); GToast.show("Added to favourites") } }
                if (favs.isEmpty()) Text("Press + to pin current folder.", style = rf(11f, color = T.faint), modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp))
                favs.forEach { f -> SideItem(T, Icons.Outlined.StarBorder, f.optString("label"), on = place == f.optString("place") && dir == f.optString("path"),
                    trailing = { Icon(Icons.Outlined.Close, "Remove", Modifier.size(16.dp).clickable { saveFavs(favs - f) }, tint = T.faint) }) { go(f.optString("place"), f.optString("path")) } }
                val net = places.value.orEmpty().filter { it.optString("unc").isNotBlank() || it.optString("smb").isNotBlank() }
                if (net.isNotEmpty()) { SideHead(T, "Network")
                    net.forEach { pl -> SideItem(T, Icons.Outlined.Lan, "${pl.optString("label")} (SMB)") { copyText(uncOf(pl.optString("key"), ""), "Network path") } } }
            }
        }

        // ---- settings popover: themes
        if (settings) Popup(alignment = Alignment.TopEnd, offset = IntOffset(0, 120), onDismissRequest = { settings = false }, properties = PopupProperties(focusable = true)) {
            Column(Modifier.width(250.dp).clip(RoundedCornerShape(9.dp)).background(T.elev).border(1.dp, T.borderStrong, RoundedCornerShape(9.dp)).padding(10.dp)) {
                Text("THEME", style = rf(10.5f, FontWeight.SemiBold, T.faint)); Spacer(Modifier.height(8.dp))
                THEMES.chunked(3).forEach { row -> Row(horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.padding(bottom = 6.dp)) { row.forEach { th ->
                    Column(Modifier.weight(1f).clip(RoundedCornerShape(7.dp)).border(if (th.id == T.id) 2.dp else 1.dp, if (th.id == T.id) T.accent else T.border, RoundedCornerShape(7.dp)).clickable { saveTheme(th.id) }) {
                        Row(Modifier.fillMaxWidth().height(26.dp).background(th.bg)) { Box(Modifier.weight(1f).fillMaxHeight().background(th.surface)); Box(Modifier.width(8.dp).fillMaxHeight().background(th.accent)) }
                        Text(th.name, style = rf(10.5f, color = T.text), modifier = Modifier.padding(4.dp), maxLines = 1)
                    } } } }
                Spacer(Modifier.height(4.dp))
                Text("Sort", style = rf(10.5f, FontWeight.SemiBold, T.faint)); Spacer(Modifier.height(4.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) { listOf("name" to "Name", "date" to "Date", "size" to "Size", "type" to "Type").forEach { (k, l) ->
                    RfButton(T, l, null, on = sort == k) { sortBy(k) } } }
            }
        }
        // ---- the long-press / right-click menu
        menu?.let { m ->
            Popup(popupPositionProvider = AtPoint(m.x, m.y), onDismissRequest = { menu = null }, properties = PopupProperties(focusable = true)) {
                val x = m.entry; val full = m.full
                Column(Modifier.widthIn(min = 228.dp, max = 270.dp).clip(RoundedCornerShape(9.dp)).background(T.elev).border(1.dp, T.borderStrong, RoundedCornerShape(9.dp))
                    .heightIn(max = 560.dp).verticalScroll(rememberScrollState()).padding(5.dp)) {
                    fun close() { menu = null }
                    if (x != null && full != null) {
                        val dirE = x.optBoolean("dir"); val pl = srcPlace(x); val name = x.optString("name"); val many = picked.size > 1 && full in picked
                        val sel = if (many) picked.toList() else listOf(full)
                        if (place == TRASH) {
                            MItem(T, Icons.Outlined.Restore, "Restore") { close(); act({ Net.post("$API/restore", JSONObject().put("ids", JSONArray(items.orEmpty().filter { fullOf(it) in sel }.map { it.optString("_trash") })), HDR) }, "Restored") }
                            MItem(T, Icons.Outlined.Info, "Properties") { close(); props = x to full }
                            MSep(T)
                            MItem(T, Icons.Outlined.DeleteForever, "Delete permanently", danger = true) { close(); askDel = sel }
                            return@Column
                        }
                        inside(full)?.let { (a, _) ->
                            MItem(T, if (dirE) Icons.Outlined.FolderOpen else Icons.Outlined.Visibility, "Open") { close(); selecting = false; open(x, full) }
                            MItem(T, Icons.Outlined.Unarchive, if (many) "Extract ${sel.size} items" else "Extract next to the archive") { close(); selecting = false
                                busy = "Extracting…"; act({ tool.extract(a, sel.mapNotNull { inside(it)?.second }) }, "Extracted").invokeOnCompletion { busy = null } }
                            MItem(T, Icons.Outlined.Info, "Properties") { close(); props = x to full }
                            return@Column
                        }
                        MItem(T, if (dirE) Icons.Outlined.FolderOpen else Icons.Outlined.Visibility, when { dirE -> "Open"; OFFICE.containsMatchIn(name) && pl != PHONE -> "Open in ${officeApp(name)}"; else -> "Open" }, "Enter") { close(); selecting = false; open(x, full) }
                        if (dirE) MItem(T, Icons.Outlined.Add, "Open in new tab") { close(); tabs.add(FxTab(pl, full)); active = tabs.lastIndex }
                        if (!dirE) MItem(T, Icons.Outlined.RemoveRedEye, "DirectLook", "Space") { close(); look = x to full }
                        if (!dirE && OFFICE.containsMatchIn(name) && pl != PHONE && writable) MItem(T, Icons.Outlined.Edit, "Edit in ${officeApp(name)}") { close(); nav.open("/doc?place=${e(pl)}&path=${e(full)}&mode=edit") }
                        if (pl == PHONE) {
                            if (!dirE) MItem(T, Icons.AutoMirrored.Outlined.OpenInNew, "Open with…") { close(); openPhone(pf(full)) }
                            if (!dirE) MItem(T, Icons.Outlined.Share, "Share") { close(); openPhone(pf(full), share = true) }
                        } else {
                            MItem(T, Icons.Outlined.Download, if (many || dirE) "Download as .tar" else "Download") { close()
                                if (many) Downloads.fetch(ctx, "$API/tar?place=${e(pl)}&path=${e(dir)}&names=${e(sel.joinToString("\n") { it.substringAfterLast('/') })}", (dir.substringAfterLast('/').ifBlank { "files" }) + ".tar")?.let { GToast.show(it) }
                                else download(x, full) }
                            MItem(T, Icons.Outlined.Link, "Copy UNC path") { close(); copyText(uncOf(pl, full), "UNC path") }
                        }
                        MSep(T)
                        if (writable && place != TAGS) MItem(T, Icons.Outlined.ContentCut, "Cut", "Ctrl+X") { close(); clip = Triple("move", place, sel); selecting = false; picked = emptySet() }
                        MItem(T, Icons.Outlined.ContentCopy, if (pl == PHONE) "Copy" else "Copy", "Ctrl+C") { close(); clip = Triple("copy", pl, sel); selecting = false; picked = emptySet() }
                        if (writable && dirE) clip?.let { (op, from, ps) -> MItem(T, Icons.Outlined.ContentPaste, "Paste into folder") { close(); paste(op, from, ps, full); clip = null } }
                        if (writable && !many && place != TAGS) MItem(T, Icons.Outlined.DriveFileRenameOutline, "Rename", "F2") { close(); text = name; dlg = "rename" to JSONObject(x.toString()).put("_full", full) }
                        if (pl != PHONE) {
                            Text("TAG", style = rf(10f, FontWeight.SemiBold, T.faint), modifier = Modifier.padding(start = 9.dp, top = 6.dp, bottom = 4.dp))
                            Row(Modifier.padding(start = 9.dp, bottom = 4.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                                val cur = tagOf(x, full)
                                TAG_COLOURS.forEach { (id, c) -> Box(Modifier.size(20.dp).clip(CircleShape).background(c).border(2.dp, if (cur == id) T.text else Color.Transparent, CircleShape).clickable { close(); setTag(x, full, id) }) }
                                Text("None", style = rf(11.5f, color = T.muted), modifier = Modifier.clip(RoundedCornerShape(4.dp)).clickable { close(); setTag(x, full, null) }.padding(4.dp))
                            }
                        }
                        if (writable && place != TAGS && results == null) {
                            MItem(T, Icons.Outlined.Archive, "Compress…") { close(); tooling = "compress" to sel.map { it.substringAfterLast('/') } }
                            if (many) MItem(T, Icons.Outlined.DriveFileRenameOutline, "Rename ${sel.size} items…") { close(); tooling = "bulk" to sel.map { it.substringAfterLast('/') } }
                            if (!dirE && ARCHIVE.containsMatchIn(name)) MItem(T, Icons.Outlined.Unarchive, "Extract here") { close(); busy = "Extracting…"
                                scope.launch { runCatching { tool.extract(full, emptyList()) }.onSuccess { GToast.show("Extracted") }.onFailure { if (it is Locked) unlock = full else GToast.show(it.message ?: "Couldn't extract") }; busy = null; refresh() } }
                        }
                        if (dirE) MItem(T, Icons.Outlined.PieChart, "Disk usage") { close(); usageOf = pl to full }
                        if (dirE && !many) mark.let { mk -> if (mk != null && mk.first == pl && mk.second != full) MItem(T, Icons.Outlined.Compare, "Compare with ${mk.second.substringAfterLast('/').ifBlank { placeLabel(pl) }}") { close(); tooling = "compare" to listOf(mk.second, full) }
                            else MItem(T, Icons.Outlined.Compare, "Compare this folder…") { close(); mark = pl to full; GToast.show("Now long-press the other folder → Compare") } }
                        if (dirE) MItem(T, Icons.Outlined.StarBorder, "Add to favourites") { close(); saveFavs(favs.filterNot { it.optString("place") == pl && it.optString("path") == full } + JSONObject().put("place", pl).put("path", full).put("label", name)); GToast.show("Added to favourites") }
                        MSep(T)
                        MItem(T, Icons.Outlined.Info, "Properties") { close(); props = x to full }
                        if (writable && place != TAGS) { MSep(T); MItem(T, Icons.Outlined.Delete, if (many) "Delete ${sel.size} items" else "Delete", "Del", danger = true) { close(); askDel = sel } }
                    } else {
                        // empty space: the folder's own menu
                        if (writable) MItem(T, Icons.Outlined.CreateNewFolder, "New folder") { close(); text = "New folder"; dlg = "mkdir" to null }
                        if (writable && !phone) MItem(T, Icons.Outlined.Upload, "Upload files") { close(); pick.launch("*/*") }
                        if (writable) clip?.let { (op, from, ps) -> MItem(T, Icons.Outlined.ContentPaste, "Paste", "Ctrl+V") { close(); paste(op, from, ps); clip = null } }
                        MItem(T, Icons.Outlined.SelectAll, "Select all") { close(); selecting = true; picked = items.orEmpty().map { fullOf(it) }.toSet() }
                        MItem(T, Icons.Outlined.Refresh, "Refresh") { close(); refresh() }
                        if (!phone) MItem(T, Icons.Outlined.Link, "Copy UNC path") { close(); copyText(uncOf(place, dir), "UNC path") }
                        MItem(T, Icons.Outlined.StarBorder, "Add to favourites") { close(); saveFavs(favs + JSONObject().put("place", place).put("path", dir).put("label", dir.substringAfterLast('/').ifBlank { placeLabel(place) })); GToast.show("Added to favourites") }
                        if (arc == null) MItem(T, Icons.Outlined.PieChart, "Disk usage") { close(); usageOf = place to dir }
                        if (arc == null) MItem(T, Icons.Outlined.FileCopy, "Find duplicates") { close(); tooling = "dups" to listOf(dir) }
                        if (arc != null) MItem(T, Icons.Outlined.Unarchive, "Extract everything") { close(); busy = "Extracting…"; act({ tool.extract(arc.first, emptyList()) }, "Extracted").invokeOnCompletion { busy = null } }
                    }
                }
            }
        }
    }

    // ---- dialogs
    if (arc != null && list.value?.optBoolean("_locked") == true) UnlockDialog(tool, arc.first, { goBack() }) { refresh() }
    unlock?.let { a -> UnlockDialog(tool, a, { unlock = null }) { unlock = null; busy = "Extracting…"; act({ tool.extract(a, emptyList()) }, "Extracted").invokeOnCompletion { busy = null } } }
    usageOf?.let { (p, d) -> UsageDialog(remember(p) { FileTool(p == PHONE, p) }, d, placeLabel(p), { usageOf = null }) { to -> usageOf = null; go(p, to) } }
    tooling?.let { (kind, ps) -> val done = { tooling = null; picked = emptySet(); selecting = false; refresh() }
        when (kind) {
            "compress" -> CompressDialog(tool, dir, ps, { tooling = null }) { GToast.show("Created $it"); done() }
            "bulk" -> { val all = list.value?.optJSONArray("items")?.objs().orEmpty(); BulkRenameDialog(tool, dir, remember(ps) { all.filter { it.optString("name") in ps } }, remember(ps) { all.map { it.optString("name") }.filter { it !in ps } }, { tooling = null }) { GToast.show("Renamed"); done() } }
            "dups" -> DuplicatesDialog(tool, ps[0], writable, { tooling = null }) { gone -> tooling = null; delete(gone) }
            "compare" -> CompareDialog(tool, ps[0], ps[1], placeLabel(place)) { tooling = null; mark = null }
        } }
    askDel?.let { ps ->
        val perm = place == TRASH || phone
        GConfirm(if (ps.size == 1) "Delete ${ps.first().substringAfterLast('/')}?" else "Delete ${ps.size} items?",
            when { place == TRASH -> "They are removed for good."; phone -> "They are deleted from this phone."; else -> "They go to your Recycle bin for 30 days — you can restore them from there." }, "Delete", danger = true, onDismiss = { askDel = null }) {
            askDel = null; picked = emptySet(); selecting = false
            if (place == TRASH) act({ Net.post("$API/purge", JSONObject().put("ids", JSONArray(items.orEmpty().filter { fullOf(it) in ps }.map { it.optString("_trash") })), HDR) }, "Removed for good")
            else delete(ps, permanent = perm && !phone)
        }
    }
    dlg?.let { (kind, x) ->
        GDialog(if (kind == "mkdir") "New folder" else "Rename", { dlg = null }, footer = {
            GButton("Cancel") { dlg = null }
            GButton(if (kind == "mkdir") "Create" else "Rename", primary = true) {
                val name = text.trim(); if (name.isBlank() || name.contains('/')) return@GButton; val k = kind; dlg = null
                when {
                    k == "mkdir" && phone -> act({ require(File(pf(dir), name).mkdirs()) { "Couldn't create $name" } }, "Folder created")
                    k == "mkdir" -> act({ Net.post("$API/mkdir", JSONObject().put("place", place).put("path", dir).put("name", name), HDR) }, "Folder created")
                    phone -> act({ val f = pf(x!!.optString("_full")); require(f.renameTo(File(f.parentFile, name))) { "Couldn't rename" } }, "Renamed")
                    else -> act({ Net.post("$API/rename", JSONObject().put("place", place).put("path", x!!.optString("_full")).put("name", name), HDR) }, "Renamed")
                }
            }
        }) { GField("Name", text, { text = it.take(200) }) }
    }
    props?.let { (x, full) -> val pl = srcPlace(x)
        GDialog("Properties", { props = null }, footer = { GButton("Close", primary = true) { props = null } }) {
            val (ic, c) = kindIcon(kindOf(x))
            Row(verticalAlignment = Alignment.CenterVertically) { Icon(ic, null, Modifier.size(34.dp), tint = c); Spacer(Modifier.width(12.dp)); Text(x.optString("name"), style = G.text(16, FontWeight.SemiBold, G.p.text)) }
            Spacer(Modifier.height(12.dp))
            listOfNotNull("Kind" to kindLabel(x), (if (x.optBoolean("dir")) null else "Size" to size(x.optLong("size"))),
                (if (place == TRASH) "Deleted" else "Modified") to whenOf(x.optLong("mtime")).ifBlank { "—" },
                "Location" to (if (place == TRASH) x.optString("_from") else "${placeLabel(pl)}/${full.substringBeforeLast('/', "")}".trimEnd('/')),
                (if (pl != PHONE && place != TRASH) "Network path" to uncOf(pl, full) else null),
                tagOf(x, full)?.let { "Tag" to it.replaceFirstChar { c0 -> c0.uppercase() } }).forEach { (k, v) ->
                Row(Modifier.padding(vertical = 4.dp)) { Text(k, style = G.text(13, color = G.p.muted), modifier = Modifier.width(100.dp)); Text(v, style = G.text(13, color = G.p.text)) } }
        }
    }
    look?.let { (x, full) -> DirectLook(T, x, srcPlace(x), full, onClose = { look = null }, onOpen = { look = null
        when { srcPlace(x) == CACHE -> if (transfersOk) openPhone(File(full)) else GToast.show("Saving files is turned off on this device."); srcPlace(x) == PHONE -> openPhone(pf(full)); else -> download(x, full) } }) }
    if (help) GDialog("Files — tips", { help = false }, footer = { GButton("Got it", primary = true) { help = false } }) {
        listOf("Long-press a file or folder for its menu: open, copy, rename, tag, compress, compare, properties, delete.",
            "Archives (ZIP, 7z, RAR, tar) open like folders, also with a password. Long-press inside to extract one file or everything.",
            "Select several items, then long-press one of them to rename them all at once.",
            "Long-press empty space for the folder menu: new folder, upload, paste, select all.",
            "Open the sidebar (top left) for your places,${if (HAS_PHONE) " this phone's own storage," else ""} tags, the Recycle bin and favourites.",
            if (HAS_PHONE) "Copy on the phone and Paste in a server folder to upload — or the other way round to save to the phone." else "Upload picks a file from your phone; Download saves one to your phone's Downloads.",
            "Deleted server files go to the Recycle bin for 30 days.").forEach { GFaint("• $it"); Spacer(Modifier.height(6.dp)) }
    }
}

// ================= pieces in the explorer's own style (rusty.css)
private fun rf(size: Float, weight: FontWeight = FontWeight.Normal, color: Color = Color.Unspecified) = TextStyle(fontSize = size.sp, fontWeight = weight, color = color)

@Composable
private fun RfIcon(T: RfTheme, icon: ImageVector, desc: String, on: Boolean = false, enabled: Boolean = true, modifier: Modifier = Modifier, onClick: () -> Unit) {
    Box(modifier.defaultMinSize(minWidth = 40.dp, minHeight = 40.dp).clip(RoundedCornerShape(6.dp)).background(if (on) T.accentSoft else Color.Transparent).clickable(enabled = enabled, onClick = onClick), Alignment.Center) {
        Icon(icon, desc, Modifier.size(16.dp), tint = when { !enabled -> T.faint.copy(alpha = .5f); on -> T.accent; else -> T.muted }) }
}

@Composable
private fun RfButton(T: RfTheme, label: String, icon: ImageVector?, primary: Boolean = false, on: Boolean = false, onClick: () -> Unit) {
    Row(Modifier.heightIn(min = 40.dp).clip(RoundedCornerShape(6.dp)).background(when { primary -> T.accent; on -> T.accentSoft; else -> T.surface2 })
        .border(1.dp, if (primary) T.accent else if (on) T.accent.copy(alpha = .5f) else T.border, RoundedCornerShape(6.dp)).clickable(onClick = onClick).padding(horizontal = 10.dp, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically) {
        val fg = when { primary -> T.onAccent; on -> T.accent; else -> T.text }
        if (icon != null) { Icon(icon, null, Modifier.size(14.dp), tint = fg); Spacer(Modifier.width(6.dp)) }
        Text(label, style = rf(12.5f, if (primary) FontWeight.SemiBold else FontWeight.Medium, fg), maxLines = 1)
    }
}

@Composable
private fun RfField(T: RfTheme, value: String, onChange: (String) -> Unit, placeholder: String, icon: ImageVector, modifier: Modifier = Modifier, onGo: (() -> Unit)? = null) {
    Row(modifier.heightIn(min = 40.dp).clip(RoundedCornerShape(6.dp)).background(T.surface2).border(1.dp, T.border, RoundedCornerShape(6.dp)).padding(horizontal = 8.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
        Icon(icon, null, Modifier.size(13.dp), tint = T.faint); Spacer(Modifier.width(6.dp))
        Box(Modifier.weight(1f)) {
            if (value.isEmpty()) Text(placeholder, style = rf(12.5f, color = T.faint), maxLines = 1)
            BasicTextField(value, onChange, singleLine = true, textStyle = rf(12.5f, color = T.text), cursorBrush = SolidColor(T.accent), modifier = Modifier.fillMaxWidth(),
                keyboardOptions = KeyboardOptions(imeAction = if (onGo != null) ImeAction.Search else ImeAction.Done), keyboardActions = KeyboardActions(onSearch = { onGo?.invoke() }))
        }
        if (value.isNotEmpty()) Icon(Icons.Outlined.Close, "Clear", Modifier.size(14.dp).clickable { onChange("") }, tint = T.faint)
    }
}

@Composable
private fun ColHead(T: RfTheme, label: String, on: Boolean, asc: Boolean, modifier: Modifier, align: TextAlign = TextAlign.Start, onClick: () -> Unit) {
    Row(modifier.clickable(onClick = onClick), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = if (align == TextAlign.End) Arrangement.End else Arrangement.Start) {
        Text(label.uppercase(), style = rf(11f, FontWeight.SemiBold, if (on) T.accent else T.muted).copy(letterSpacing = .5.sp))
        if (on) Icon(if (asc) Icons.Outlined.ArrowDropUp else Icons.Outlined.ArrowDropDown, null, Modifier.size(16.dp), tint = T.accent)
    }
}

/** tap / long-press on a row or tile: long-press reports where (in the window) the finger was, for the menu */
@Composable
private fun Modifier.press(key: Any, onTap: () -> Unit, onLong: (Offset) -> Unit, pressed: MutableState<Boolean>): Modifier {
    var pos by remember { mutableStateOf(Offset.Zero) }
    val tap by rememberUpdatedState(onTap); val long by rememberUpdatedState(onLong)
    return this.onGloballyPositioned { pos = it.positionInWindow() }.pointerInput(key) {
        detectTapGestures(onPress = { pressed.value = true; tryAwaitRelease(); pressed.value = false }, onTap = { tap() }, onLongPress = { o -> long(pos + o) })
    }
}

@Composable
private fun FxRow(T: RfTheme, x: JSONObject, full: String, compact: Boolean, inResults: Boolean, trash: Boolean, selecting: Boolean, sel: Boolean, tag: Color?, onTap: () -> Unit, onLong: (Offset) -> Unit) {
    val pressed = remember { mutableStateOf(false) }
    val (ic, c) = kindIcon(kindOf(x))
    Row(Modifier.fillMaxWidth().background(when { sel -> T.sel; pressed.value -> T.hover; else -> Color.Transparent }).press(full, onTap, onLong, pressed)
        .drawBehind { drawRect(T.border.copy(alpha = T.border.alpha * .45f), topLeft = Offset(0f, size.height - 1f), size = androidx.compose.ui.geometry.Size(size.width, 1f)) }
        .padding(start = 14.dp, end = 4.dp).heightIn(min = 48.dp), verticalAlignment = Alignment.CenterVertically) {
        if (selecting) Icon(if (sel) Icons.Outlined.CheckBox else Icons.Outlined.CheckBoxOutlineBlank, null, Modifier.size(18.dp), tint = if (sel) T.accent else T.faint).also { Spacer(Modifier.width(8.dp)) }
        Icon(ic, null, Modifier.size(if (compact) 16.dp else 18.dp), tint = c)
        Spacer(Modifier.width(10.dp))
        if (tag != null) { Box(Modifier.size(8.dp).clip(CircleShape).background(tag)); Spacer(Modifier.width(7.dp)) }
        Column(Modifier.weight(1f).padding(vertical = 6.dp)) {
            Text(x.optString("name"), style = rf(13.5f, FontWeight.Normal, T.text), maxLines = 1, overflow = TextOverflow.Ellipsis)
            val sub = when { trash -> "from ${x.optString("_from")}"; inResults -> x.optString("rel").substringBeforeLast('/', "").ifBlank { null }; compact -> null; else -> null }
            if (sub != null) Text(sub, style = rf(11f, color = T.faint), maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        Text(if (trash) whenOf(x.optLong("mtime")).substringBefore(',') else if (x.optBoolean("dir")) "—" else size(x.optLong("size")), style = rf(12f, color = T.muted), textAlign = TextAlign.End, modifier = Modifier.width(78.dp))
        Box(Modifier.size(48.dp).clip(RoundedCornerShape(6.dp)).press("$full-more", { onLong(Offset.Zero) }, onLong, remember { mutableStateOf(false) }), Alignment.Center) {
            Icon(Icons.Outlined.MoreHoriz, "More", Modifier.size(18.dp), tint = T.faint) }
    }
}

@Composable
private fun FxTile(T: RfTheme, x: JSONObject, pl: String, full: String, photos: Boolean, sel: Boolean, tag: Color?, onTap: () -> Unit, onLong: (Offset) -> Unit) {
    val pressed = remember { mutableStateOf(false) }
    val k = kindOf(x); val (ic, c) = kindIcon(k)
    Column(Modifier.clip(RoundedCornerShape(8.dp)).background(when { sel -> T.sel; pressed.value -> T.hover; else -> T.surface2 }).border(1.dp, if (sel) T.accent.copy(alpha = .5f) else T.border, RoundedCornerShape(8.dp))
        .press(full, onTap, onLong, pressed).padding(6.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Box(Modifier.fillMaxWidth().aspectRatio(if (photos) 1f else 1.25f).clip(RoundedCornerShape(6.dp)).background(if (photos && k == "image") T.bg else Color.Transparent), Alignment.Center) {
            if (photos && k == "image" && inside(full) == null) coil3.compose.AsyncImage(if (pl == PHONE || pl == CACHE) "file://" + lookFile(pl, full).absolutePath else "${Net.BASE}$API/get?place=${e(pl)}&path=${e(full)}&inline=1",
                x.optString("name"), Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
            else Icon(ic, null, Modifier.size(38.dp), tint = c)
            if (tag != null) Box(Modifier.align(Alignment.TopEnd).padding(4.dp).size(9.dp).clip(CircleShape).background(tag))
        }
        if (!photos || k != "image") { Spacer(Modifier.height(4.dp))
            Text(x.optString("name"), style = rf(11.5f, color = T.text), maxLines = 2, overflow = TextOverflow.Ellipsis, textAlign = TextAlign.Center) }
    }
}

@Composable
private fun SideHead(T: RfTheme, label: String, onAdd: (() -> Unit)? = null) {
    Row(Modifier.fillMaxWidth().padding(start = 8.dp, end = 4.dp, top = 12.dp, bottom = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(label.uppercase(), style = rf(10.5f, FontWeight.SemiBold, T.faint).copy(letterSpacing = .6.sp), modifier = Modifier.weight(1f))
        if (onAdd != null) Icon(Icons.Outlined.Add, "Add", Modifier.size(18.dp).clip(RoundedCornerShape(4.dp)).clickable(onClick = onAdd), tint = T.muted)
    }
}

@Composable
private fun SideItem(T: RfTheme, icon: ImageVector, label: String, on: Boolean = false, hint: String? = null, trailing: (@Composable () -> Unit)? = null, onClick: () -> Unit) {
    Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(6.dp)).background(if (on) T.accentSoft else Color.Transparent).clickable(onClick = onClick).padding(horizontal = 9.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically) {
        Icon(icon, null, Modifier.size(15.dp), tint = if (on) T.accent else T.muted); Spacer(Modifier.width(9.dp))
        Text(label, style = rf(13f, if (on) FontWeight.SemiBold else FontWeight.Normal, if (on) T.accent else T.text), maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
        if (hint != null) Text(hint, style = rf(10.5f, color = T.faint))
        trailing?.invoke()
    }
}

@Composable
private fun MItem(T: RfTheme, icon: ImageVector, label: String, kbd: String? = null, danger: Boolean = false, onClick: () -> Unit) {
    Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(5.dp)).clickable(onClick = onClick).padding(horizontal = 9.dp, vertical = 9.dp), verticalAlignment = Alignment.CenterVertically) {
        Icon(icon, null, Modifier.size(15.dp), tint = if (danger) T.danger else T.muted); Spacer(Modifier.width(10.dp))
        Text(label, style = rf(13f, color = if (danger) T.danger else T.text), modifier = Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis)
        if (kbd != null) Text(kbd, style = rf(10f, color = T.faint))
    }
}

@Composable private fun MSep(T: RfTheme) = Box(Modifier.padding(horizontal = 4.dp, vertical = 4.dp).fillMaxWidth().height(1.dp).background(T.border))

@Composable
private fun MobAct(T: RfTheme, icon: ImageVector, label: String, enabled: Boolean, onClick: () -> Unit) {
    Column(Modifier.widthIn(min = 52.dp).heightIn(min = 48.dp).clip(RoundedCornerShape(6.dp)).clickable(enabled = enabled, onClick = onClick).padding(horizontal = 6.dp, vertical = 4.dp),
        horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
        val fg = if (enabled) T.text else T.text.copy(alpha = .35f)
        Icon(icon, label, Modifier.size(17.dp), tint = fg); Spacer(Modifier.height(2.dp)); Text(label, style = rf(10f, color = fg))
    }
}

/** DirectLook: a quick look at a file without leaving the folder (images, text, others with an Open button). */
private fun lookFile(pl: String, full: String) = if (pl == CACHE) File(full) else File(phoneRoot(), full)
@Composable private fun DirectLook(T: RfTheme, x: JSONObject, pl: String, full: String, onClose: () -> Unit, onOpen: () -> Unit) {
    val k = kindOf(x)
    val txt = if (k == "text" && x.optLong("size") < 512 * 1024) rememberLoad(full) {
        if (pl == PHONE || pl == CACHE) withContext(Dispatchers.IO) { lookFile(pl, full).readText().take(60_000) } else Net.get("$API/get?place=${e(pl)}&path=${e(full)}&inline=1").take(60_000) }.value else null
    Dialog(onClose, DialogProperties(usePlatformDefaultWidth = false)) {
        Column(Modifier.fillMaxWidth(.94f).fillMaxHeight(.86f).clip(RoundedCornerShape(10.dp)).background(T.surface).border(1.dp, T.borderStrong, RoundedCornerShape(10.dp))) {
            Row(Modifier.fillMaxWidth().background(T.bg).padding(horizontal = 10.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                val (ic, c) = kindIcon(k); Icon(ic, null, Modifier.size(16.dp), tint = c); Spacer(Modifier.width(8.dp))
                Column(Modifier.weight(1f)) { Text(x.optString("name"), style = rf(13.5f, FontWeight.SemiBold, T.text), maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text(listOf(kindLabel(x), size(x.optLong("size")), whenOf(x.optLong("mtime"))).filter { it.isNotBlank() }.joinToString(" · "), style = rf(11f, color = T.faint), maxLines = 1) }
                RfButton(T, "Open", Icons.AutoMirrored.Outlined.OpenInNew) { onOpen() }; Spacer(Modifier.width(4.dp))
                RfIcon(T, Icons.Outlined.Close, "Close") { onClose() }
            }
            Box(Modifier.weight(1f).fillMaxWidth(), Alignment.Center) {
                when {
                    k == "image" -> coil3.compose.AsyncImage(if (pl == PHONE || pl == CACHE) "file://" + lookFile(pl, full).absolutePath else "${Net.BASE}$API/get?place=${e(pl)}&path=${e(full)}&inline=1",
                        x.optString("name"), Modifier.fillMaxSize().padding(8.dp), contentScale = ContentScale.Fit)
                    txt != null -> Text(txt, style = TextStyle(fontFamily = FontFamily.Monospace, fontSize = 11.5.sp, color = T.text), modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()).horizontalScroll(rememberScrollState()).padding(12.dp))
                    else -> Column(horizontalAlignment = Alignment.CenterHorizontally) {
                        val (ic, c) = kindIcon(k); Icon(ic, null, Modifier.size(64.dp), tint = c); Spacer(Modifier.height(10.dp))
                        Text(if (k == "text") "Loading…" else "No quick look for this kind of file.", style = rf(13f, color = T.muted)); Spacer(Modifier.height(12.dp))
                        RfButton(T, if (pl == PHONE) "Open with…" else "Download", if (pl == PHONE) Icons.AutoMirrored.Outlined.OpenInNew else Icons.Outlined.Download, primary = true) { onOpen() }
                    }
                }
            }
        }
    }
}

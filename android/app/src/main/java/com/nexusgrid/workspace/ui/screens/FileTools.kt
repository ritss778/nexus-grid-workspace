package com.nexusgrid.workspace.ui.screens

import android.content.Context
import android.os.Environment
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.nexusgrid.workspace.data.ApiError
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.ui.kit.*
import filecore.FileCore
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.net.URLEncoder

/*
 * The larger tools of the Files screen, the same as on the web and in the Windows shell: archives that open like folders (also with a password),
 * compressing with options, renaming many files, disk usage, duplicates and comparing two folders. For folders on the server the file service
 * does the work; for the phone's own storage the built-in file engine does.
 */
private const val API = "/files/api"
private val HDR = mapOf("X-GA-Files" to "1")
private fun enc(s: String) = URLEncoder.encode(s, "UTF-8").replace("+", "%20")
private fun base(p: String) = p.substringAfterLast('/')
private fun up(p: String) = p.substringBeforeLast('/', "")
private fun put(a: String, b: String) = if (a.isBlank()) b else if (b.isBlank()) a else "$a/$b"
private fun bytes(n: Long): String { if (n <= 0) return "0 B"; var v = n.toDouble(); var i = 0; val u = listOf("B", "KB", "MB", "GB", "TB"); while (v >= 1024 && i < 4) { v /= 1024; i++ }; return (if (v >= 100 || i == 0) "%.0f" else "%.1f").format(v) + " " + u[i] }
private fun JSONArray?.rows(): List<JSONObject> = (0 until (this?.length() ?: 0)).mapNotNull { this!!.optJSONObject(it) }
private fun JSONArray?.texts(): List<String> = (0 until (this?.length() ?: 0)).map { this!!.optString(it) }

internal val ARCHIVES = Regex("\\.((zip|7z)\\.001|zip|7z|rar|tar|tgz|gz|bz2|xz|zst|iso|tar\\.(gz|bz2|xz|zst))$", RegexOption.IGNORE_CASE)
private val INSIDE = Regex("^(.*\\.(?:(?:zip|7z)\\.001|zip|7z|rar|tar|tgz|gz|bz2|xz|zst|iso))!/(.*)$", RegexOption.IGNORE_CASE)
/** A folder like "a/b.zip!/inner" is a place inside an archive: (archive, folder in it). */
internal fun inside(dir: String): Pair<String, String>? = INSIDE.find(dir)?.let { it.groupValues[1] to it.groupValues[2].trim('/') }
internal fun insideOf(arc: String, inner: String) = "$arc!/$inner"

/** An archive that needs a password ("wrong" when the one we had does not fit). */
internal class Locked(val wrong: Boolean) : Exception(if (wrong) "That password is not right." else "This archive has a password.")

internal class FileTool(val phone: Boolean, val place: String) {
    companion object {
        private val pass = HashMap<String, String>()                          // passwords of archives on this phone, until the app closes
        private val lists = object : LinkedHashMap<String, List<JSONObject>>(8, .75f, true) { override fun removeEldestEntry(e: MutableMap.MutableEntry<String, List<JSONObject>>?) = size > 6 }
        var job = 0L; private set
        private fun next(): Long { job = System.nanoTime(); return job }
        fun forget() = synchronized(lists) { lists.clear() }
        /** Old copies of files that were opened from inside an archive. */
        fun sweep(ctx: Context) { runCatching { File(ctx.cacheDir, "from-archive").listFiles()?.filter { it.lastModified() < System.currentTimeMillis() - 3_600_000 }?.forEach { it.deleteRecursively() } } }
    }
    @Suppress("DEPRECATION") private fun f(rel: String): File { val root = Environment.getExternalStorageDirectory().canonicalFile; val x = File(root, rel).canonicalFile; require(x == root || x.path.startsWith(root.path + "/")) { "That folder is not available." }; return x }
    private suspend fun <T> io(b: suspend () -> T): T = withContext(Dispatchers.IO) {
        try { b() } catch (x: FileCore.Failed) { if (x.password.isNotBlank()) throw Locked(x.password == "wrong"); throw x } catch (x: ApiError) { if (x.code == 423) throw Locked(x.message.orEmpty().contains("not right")); throw x } }
    private fun body(vararg a: Pair<String, Any?>) = JSONObject().put("place", place).also { o -> a.forEach { (k, v) -> if (v != null) o.put(k, if (v is Collection<*>) JSONArray(v) else v) } }

    /** Everything in an archive: path, dir, size, mtime (seconds). */
    suspend fun entries(arc: String): List<JSONObject> { val key = "$place|$arc"; synchronized(lists) { lists[key] }?.let { return it }
        val l = io { if (phone) FileCore.run("arc_list", "path" to f(arc).path, "password" to pass[arc], "limit" to 20000).optJSONArray("entries").rows().also { l -> if (pass[arc] == null && l.any { it.optBoolean("locked") }) throw Locked(false) }
                .map { JSONObject().put("path", it.optString("path")).put("dir", it.optBoolean("dir")).put("size", it.optLong("size")).put("mtime", it.optLong("modified") / 1000) }
            else Net.getObj("$API/archive/list?place=${enc(place)}&path=${enc(arc)}").optJSONArray("entries").rows() }
        synchronized(lists) { lists[key] = l }; return l }
    /** One folder of an archive as list items; folders that are only named in paths show up too. */
    suspend fun listInside(arc: String, inner: String): JSONObject {
        val pre = if (inner.isBlank()) "" else "$inner/"; val seen = LinkedHashMap<String, JSONObject>()
        entries(arc).forEach { x -> val p = x.optString("path").replace('\\', '/').trim('/'); if (!p.startsWith(pre) || p == inner || p.isBlank()) return@forEach
            val rest = p.substring(pre.length); val name = rest.substringBefore('/'); if (name.isBlank() || name == ".." || name == ".") return@forEach; val dir = rest.contains('/') || x.optBoolean("dir")
            if (dir && seen[name]?.optBoolean("dir") == true) return@forEach
            seen[name] = JSONObject().put("name", name).put("dir", dir).put("size", if (dir) 0L else x.optLong("size")).put("mtime", x.optLong("mtime")).put("type", "").put("_path", insideOf(arc, pre + name)) }
        return JSONObject().put("writable", false).put("items", JSONArray(seen.values.toList()))
    }
    suspend fun unlock(arc: String, pw: String) = io { if (phone) {
            val l = FileCore.run("arc_list", "path" to f(arc).path, "password" to pw).optJSONArray("entries").rows()
            l.filter { it.optBoolean("locked") && !it.optBoolean("dir") }.minByOrNull { it.optLong("size") }?.let { x -> val t = File.createTempFile("arc", "").apply { delete(); mkdirs() }      // a ZIP shows its list anyway: try the smallest file
                try { FileCore.run("arc_extract", "path" to f(arc).path, "to" to t.path, "only" to listOf(x.optString("path")), "password" to pw, "flat" to true) } finally { t.deleteRecursively() } }
            pass[arc] = pw
        } else Net.post("$API/archive/unlock", body("path" to arc, "password" to pw), HDR); Unit }
    /** One file from inside an archive as a copy in the app's cache, to look at or open. */
    suspend fun take(ctx: Context, arc: String, entry: String): File = io {
        val d = File(ctx.cacheDir, "from-archive/${System.nanoTime()}").apply { mkdirs() }; val out = File(d, base(entry))
        if (phone) { FileCore.run("arc_extract", "path" to f(arc).path, "to" to d.path, "only" to listOf(entry), "password" to pass[arc], "flat" to true); d.walkTopDown().first { it.isFile } }
        else { Net.saveTo("$API/archive/get?place=${enc(place)}&path=${enc(arc)}&entry=${enc(entry)}", out, HDR); out } }
    suspend fun extract(arc: String, only: List<String>): String = io {
        if (phone) {      // always into a new folder next to the archive, as on the server: nothing that is there already can change
            val name = base(arc).replace(ARCHIVES, "").ifBlank { "archive" }; var d = File(f(up(arc)), name); var k = 2; while (d.exists()) d = File(d.parentFile, "$name (${k++})"); require(d.mkdirs()) { "Couldn't create ${d.name}" }
            try { FileCore.run("arc_extract", "path" to f(arc).path, "to" to d.path, "only" to only, "password" to pass[arc], "flat" to true, "max_bytes" to (f("").usableSpace * 9 / 10), "job" to next()); d.name } catch (x: Exception) { d.deleteRecursively(); throw x } }
        else Net.post("$API/extract", body("path" to arc, "entries" to only.takeIf { it.isNotEmpty() }), HDR).optString("folder") }
    suspend fun compress(dir: String, names: List<String>, name: String, format: String, level: Int, pw: String, split: Int): String = io {
        if (phone) { var out = File(f(dir), "$name.$format"); var k = 2; while (out.exists() || File(out.path + ".001").exists()) out = File(f(dir), "$name (${k++}).$format")
            base(FileCore.run("arc_create", "sources" to names.map { File(f(dir), it).path }, "to" to out.path, "format" to format, "level" to level, "password" to pw.ifBlank { null }, "volume" to (if (split > 0) split.toLong() shl 20 else null), "job" to next()).optString("to")) }
        else Net.post("$API/compress", body("path" to dir, "names" to names, "name" to name, "format" to format, "level" to level, "password" to pw.ifBlank { null }, "split" to (if (split > 0) split else null)), HDR).optString("name") }
    /** (bytes that could be freed, groups of (size, paths below [dir])) */
    suspend fun duplicates(dir: String): Pair<Long, List<Pair<Long, List<String>>>> = io {
        if (phone) { val root = f(dir).path.trimEnd('/') + "/"; val g = FileCore.run("duplicates", "path" to f(dir).path, "min" to 1024, "job" to next()).optJSONArray("groups").rows()
                .map { it.optLong("size") to it.optJSONArray("paths").texts().map { p -> p.removePrefix(root) }.filter { p -> p.split('/').none { s -> s.startsWith(".") } && !p.startsWith("Android/") } }.filter { it.second.size > 1 }
            g.sumOf { it.first * (it.second.size - 1) } to g }
        else Net.post("$API/duplicates", body("path" to dir), HDR).let { r -> r.optLong("waste") to r.optJSONArray("groups").rows().map { it.optLong("size") to it.optJSONArray("paths").texts() } } }
    /** (name, is folder, bytes) of one folder, biggest first, and the total */
    suspend fun usage(dir: String): Pair<Long, List<Triple<String, Boolean, Long>>> = io {
        if (phone) FileCore.run("usage", "path" to f(dir).path, "w" to 100, "h" to 100, "limit" to 100, "job" to next()).let { r -> r.optLong("size") to r.optJSONArray("items").rows().map { Triple(it.optString("name"), it.optBoolean("dir"), it.optLong("size")) } }
        else { val rows = Net.getObj("$API/usage?place=${enc(place)}&path=${enc(dir)}").optJSONArray("rows").rows()
            val total = rows.firstOrNull { it.optString("rel").isBlank() }?.optLong("bytes") ?: 0L
            total to rows.filter { it.optString("rel").let { r -> r.isNotBlank() && !r.contains('/') } }.map { Triple(it.optString("rel"), true, it.optLong("bytes")) } } }
    suspend fun compare(a: String, b: String, contents: Boolean): Pair<Int, List<JSONObject>> = io {
        val r = if (phone) FileCore.run("compare", "left" to f(a).path, "right" to f(b).path, "contents" to contents, "job" to next()) else Net.post("$API/compare", body("left" to a, "right" to b, "contents" to contents), HDR)
        r.optInt("count") to r.optJSONArray("items").rows() }
    /** New names for several files: name or error for each, whether all are usable, and the safe order. */
    suspend fun names(items: List<JSONObject>, how: JSONObject, ext: Boolean, others: List<String>): JSONObject = withContext(Dispatchers.Default) {
        FileCore.run("rename", "items" to items.map { JSONObject().put("name", it.optString("name")).put("dir", it.optBoolean("dir")).put("modified", it.optLong("mtime") * 1000) }, "how" to how, "with_ext" to ext, "existing" to others) }
    suspend fun rename(dir: String, pairs: List<Pair<String, String>>, steps: List<Pair<String, String>>) = io {
        if (phone) { val d = f(dir); val done = ArrayList<Pair<String, String>>()
            try { steps.forEach { (a, b) -> require(!File(d, b).exists() && File(d, a).renameTo(File(d, b))) { "Couldn't rename $a" }; done += a to b } } catch (x: Exception) { done.asReversed().forEach { (a, b) -> File(d, b).renameTo(File(d, a)) }; throw x } }
        else Net.post("$API/bulkrename", body("items" to pairs.map { (a, b) -> JSONObject().put("path", put(dir, a)).put("name", b) }), HDR); Unit }
}

// ================= dialogs
@Composable private fun Bad(s: String?) { if (!s.isNullOrBlank()) Text(s, style = G.text(13, color = G.p.crit)) }
@Composable private fun Secret(label: String, value: String, onChange: (String) -> Unit) { val p = G.p
    Column { Text(label, style = G.text(12, FontWeight.SemiBold, p.muted)); Spacer(Modifier.height(4.dp))
        Box(Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(p.bg).border(1.dp, p.line, RoundedCornerShape(12.dp)).padding(horizontal = 12.dp, vertical = 10.dp)) {
            BasicTextField(value, onChange, singleLine = true, textStyle = G.text(14, color = p.text), cursorBrush = SolidColor(p.accent), visualTransformation = PasswordVisualTransformation(),
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password), modifier = Modifier.fillMaxWidth()) } } }
@Composable private fun Working(phone: Boolean) { var line by remember { mutableStateOf("") }
    LaunchedEffect(Unit) { while (phone) { delay(400); val p = runCatching { JSONObject(FileCore.progress(FileTool.job)) }.getOrNull(); line = p?.optString("now").orEmpty() } }
    Row(Modifier.fillMaxWidth().padding(vertical = 18.dp), Arrangement.Center, Alignment.CenterVertically) { CircularProgressIndicator(Modifier.size(20.dp), color = G.p.accent, strokeWidth = 2.dp); Spacer(Modifier.width(12.dp)); Text(line.ifBlank { "Working…" }, style = G.text(13, color = G.p.muted), maxLines = 1, overflow = TextOverflow.Ellipsis) } }

@Composable internal fun UnlockDialog(tool: FileTool, arc: String, onClose: () -> Unit, onOpen: () -> Unit) {
    val scope = rememberCoroutineScope(); var pw by remember { mutableStateOf("") }; var err by remember { mutableStateOf<String?>(null) }; var busy by remember { mutableStateOf(false) }
    GDialog("This archive has a password", onClose, footer = { GButton("Cancel") { onClose() }
        GButton(if (busy) "Checking…" else "Open", primary = true) { if (busy || pw.isBlank()) return@GButton; busy = true; scope.launch { runCatching { tool.unlock(arc, pw) }.onSuccess { onOpen() }.onFailure { err = it.message }; busy = false } } }) { GFaint(base(arc)); Secret("Password", pw) { pw = it; err = null }; Bad(err) } }

@Composable internal fun CompressDialog(tool: FileTool, dir: String, names: List<String>, onClose: () -> Unit, onDone: (String) -> Unit) {
    val scope = rememberCoroutineScope(); var name by remember { mutableStateOf(names.singleOrNull()?.let { if (it.contains('.')) it.substringBeforeLast('.') else it } ?: base(dir).ifBlank { "archive" }) }; var fm by remember { mutableStateOf("zip") }; var level by remember { mutableStateOf("5") }
    var pw by remember { mutableStateOf("") }; var split by remember { mutableStateOf("0") }; var err by remember { mutableStateOf<String?>(null) }; var busy by remember { mutableStateOf(false) }; val extra = fm != "tar.gz"
    GDialog(if (names.size == 1) "Compress ${names[0]}" else "Compress ${names.size} items", { if (busy && tool.phone) FileCore.cancel(FileTool.job); onClose() }, footer = { GButton("Cancel") { if (busy && tool.phone) FileCore.cancel(FileTool.job); onClose() }
        if (!busy) GButton("Compress", primary = true) { val n = name.trim(); if (n.isBlank() || n.contains('/')) { err = "Type a name."; return@GButton }; busy = true; err = null
            scope.launch { runCatching { tool.compress(dir, names, n, fm, level.toInt(), if (extra) pw else "", if (extra) split.toInt() else 0) }.onSuccess { onDone(it) }.onFailure { err = it.message }; busy = false } } }) {
        if (busy) Working(tool.phone) else { GField("Name", name, { name = it.take(150) }); GChoice("Type", listOf("zip" to "ZIP", "7z" to "7z", "tar.gz" to "tar.gz"), fm) { fm = it }; GChoice("Size", listOf("1" to "Fast", "5" to "Normal", "9" to "Smallest"), level) { level = it }
            if (extra) { Secret("Password (optional)", pw) { pw = it }; if (pw.isNotBlank()) { GFaint("Nobody can open the archive without this password, not even IT.") }; GChoice("Split into parts", listOf("0" to "No", "10" to "10 MB", "25" to "25 MB", "100" to "100 MB", "1024" to "1 GB"), split) { split = it } } }
        Bad(err) } }

@Composable internal fun BulkRenameDialog(tool: FileTool, dir: String, items: List<JSONObject>, others: List<String>, onClose: () -> Unit, onDone: () -> Unit) {
    val scope = rememberCoroutineScope(); var kind by remember { mutableStateOf("replace") }; var a by remember { mutableStateOf("") }; var b by remember { mutableStateOf("") }; var pattern by remember { mutableStateOf("{name} {n:3}") }; var ext by remember { mutableStateOf(false) }
    var out by remember { mutableStateOf<JSONObject?>(null) }; var err by remember { mutableStateOf<String?>(null) }; var busy by remember { mutableStateOf(false) }
    LaunchedEffect(kind, a, b, pattern, ext) { val how = when (kind) { "replace" -> JSONObject().put("kind", kind).put("find", a).put("with", b).put("ignore_case", true); "pattern" -> JSONObject().put("kind", kind).put("pattern", pattern).put("start", 1); "around" -> JSONObject().put("kind", kind).put("before", a).put("after", b); else -> JSONObject().put("kind", kind) }
        runCatching { tool.names(items, how, ext, others) }.onSuccess { out = it; err = null }.onFailure { out = null; err = it.message } }
    val names = out?.optJSONArray("names").rows(); val changed = names.withIndex().count { (i, n) -> n.has("name") && n.optString("name") != items[i].optString("name") }; val ok = out?.optBoolean("ok") == true && changed > 0
    GDialog("Rename ${items.size} items", onClose, footer = { GButton("Cancel") { onClose() }; GButton(if (busy) "Renaming…" else "Rename $changed", primary = true) { if (!ok || busy) return@GButton; busy = true
        val pairs = items.mapIndexed { i, x -> x.optString("name") to names[i].optString("name") }.filter { it.first != it.second }; val s = out!!.optJSONArray("steps"); val steps = (0 until (s?.length() ?: 0)).map { s!!.getJSONArray(it).let { p -> p.getString(0) to p.getString(1) } }
        scope.launch { runCatching { tool.rename(dir, pairs, steps) }.onSuccess { onDone() }.onFailure { err = it.message }; busy = false } } }) {
        GChoice("How", listOf("replace" to "Replace", "pattern" to "Number", "around" to "Add", "lower" to "abc", "upper" to "ABC", "title" to "Abc"), kind) { kind = it; a = ""; b = "" }
        when (kind) { "replace" -> { GField("Find", a, { a = it }); GField("Replace with", b, { b = it }) }; "around" -> { GField("Put before", a, { a = it }); GField("Put after", b, { b = it }) }
            "pattern" -> { GField("Pattern", pattern, { pattern = it }); GFaint("{name} is the old name, {n:3} counts 001, 002 …, {date} is the day it was changed") } }
        GSwitch("Change the ending too (.jpg, .pdf)", ext) { ext = it }; Bad(err)
        Column { names.take(60).forEachIndexed { i, n -> val e = n.optString("error"); Column(Modifier.fillMaxWidth().padding(vertical = 4.dp)) { Text(items[i].optString("name"), style = G.text(12, color = G.p.muted), maxLines = 1, overflow = TextOverflow.Ellipsis); Text(if (e.isNotBlank()) e else n.optString("name"), style = G.text(13, FontWeight.Medium, if (e.isNotBlank()) G.p.crit else G.p.text), maxLines = 1, overflow = TextOverflow.Ellipsis) } } }
        if (names.size > 60) GFaint("and ${names.size - 60} more") } }

@Composable internal fun UsageDialog(tool: FileTool, start: String, label: String, onClose: () -> Unit, onGo: (String) -> Unit) {
    var dir by remember { mutableStateOf(start) }; var res by remember { mutableStateOf<Pair<Long, List<Triple<String, Boolean, Long>>>?>(null) }; var err by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(dir) { res = null; err = null; runCatching { tool.usage(dir) }.onSuccess { res = it }.onFailure { err = it.message } }; DisposableEffect(Unit) { onDispose { if (tool.phone && FileCore.ready) FileCore.cancel(FileTool.job) } }
    GDialog("${base(dir).ifBlank { label }}${res?.let { ": " + bytes(it.first) } ?: ""}", onClose, footer = { if (dir != start) GButton("Up") { dir = up(dir) }; GButton("Open folder", primary = true) { onGo(dir) } }) {
        if (res == null && err == null) Working(tool.phone); Bad(err); val total = maxOf(1L, res?.first ?: 1L); if (res?.second?.isEmpty() == true) GFaint(if (tool.phone) "Nothing in here." else "No folders in here.")
        res?.second?.forEach { (n, d, s) -> Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(8.dp)).clickable(enabled = d) { dir = put(dir, n) }.padding(horizontal = 6.dp, vertical = 9.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) { Icon(if (d) Icons.Outlined.Folder else Icons.Outlined.InsertDriveFile, null, Modifier.size(16.dp), tint = if (d) G.p.accent else G.p.muted); Spacer(Modifier.width(9.dp)); Text(n, style = G.text(14, FontWeight.Medium, G.p.text), maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f)); Text(bytes(s), style = G.text(13, FontWeight.SemiBold, G.p.muted)) }
            Spacer(Modifier.height(6.dp)); Box(Modifier.fillMaxWidth().height(5.dp).clip(RoundedCornerShape(3.dp)).background(G.p.muted.copy(alpha = .16f))) { Box(Modifier.fillMaxWidth((s.toFloat() / total).coerceIn(.004f, 1f)).fillMaxHeight().background(G.p.accent)) } } } } }

@Composable internal fun DuplicatesDialog(tool: FileTool, dir: String, writable: Boolean, onClose: () -> Unit, onDelete: (List<String>) -> Unit) {
    var res by remember { mutableStateOf<Pair<Long, List<Pair<Long, List<String>>>>?>(null) }; var err by remember { mutableStateOf<String?>(null) }; var off by remember { mutableStateOf(setOf<String>()) }; var sure by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) { runCatching { tool.duplicates(dir) }.onSuccess { r -> res = r; if (writable && !tool.phone) off = r.second.flatMap { it.second.drop(1) }.toSet() }.onFailure { err = it.message } }; DisposableEffect(Unit) { onDispose { if (tool.phone && FileCore.ready) FileCore.cancel(FileTool.job) } }
    val freed = res?.second?.sumOf { (s, ps) -> s * ps.count { it in off } } ?: 0L
    GDialog("Files that are there twice", onClose, footer = { GButton("Close") { onClose() }; if (writable && off.isNotEmpty()) GButton("Delete ${off.size} (${bytes(freed)})", primary = true) { sure = true } }) {
        if (res == null && err == null) Working(tool.phone); Bad(err); if (res?.second?.isEmpty() == true) GFaint("No file is there twice.") else if (res != null) GFaint(if (tool.phone) "Tick the ones to delete. One of each always stays. This phone has no recycle bin." else "Ticked files go to the recycle bin. One of each always stays.")
        res?.second?.take(80)?.forEach { (s, ps) -> Column(Modifier.fillMaxWidth().padding(bottom = 8.dp).clip(RoundedCornerShape(10.dp)).background(G.p.muted.copy(alpha = .08f)).padding(8.dp)) { Text("${base(ps[0])} · ${ps.size} × ${bytes(s)}", style = G.text(13, FontWeight.SemiBold, G.p.text), maxLines = 1, overflow = TextOverflow.Ellipsis)
            ps.forEach { p -> val flip = { if (p in off) off = off - p else if (ps.count { it !in off } <= 1) GToast.show("One of each has to stay.") else off = off + p }
                Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).clickable(enabled = writable) { flip() }, verticalAlignment = Alignment.CenterVertically) { if (writable) Checkbox(p in off, { flip() }); Text(p, style = G.text(12, color = G.p.text), maxLines = 2, overflow = TextOverflow.Ellipsis) } } } } }
    if (sure) GConfirm("Delete ${off.size} files?", if (tool.phone) "They are deleted from this phone for good." else "They go to your Recycle bin for 30 days.", "Delete", danger = true, onDismiss = { sure = false }) { sure = false; onDelete(off.map { put(dir, it) }) } }

@Composable internal fun CompareDialog(tool: FileTool, a: String, b: String, label: String, onClose: () -> Unit) {
    var contents by remember { mutableStateOf(false) }; var res by remember { mutableStateOf<Pair<Int, List<JSONObject>>?>(null) }; var err by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(contents) { res = null; err = null; runCatching { tool.compare(a, b, contents) }.onSuccess { res = it }.onFailure { err = it.message } }; val l = base(a).ifBlank { label }; val r = base(b).ifBlank { label }
    fun say(x: JSONObject) = when { x.optString("left") == "only" -> "Only in $l"; x.optString("right") == "only" -> "Only in $r"; x.optString("left") == "newer" -> "Newer in $l"; x.optString("right") == "newer" -> "Newer in $r"; x.optString("left") == "content" -> "Same size, other content"; x.optString("left") == "kind" -> "A folder and a file"; x.optString("left") == "inside" -> "Differs inside"; else -> "Another size" }
    GDialog("Compare folders", onClose, footer = { GButton("Close", primary = true) { onClose() } }) { GFaint("$l  ↔  $r"); GSwitch("Read every file (slower)", contents) { contents = it }; if (res == null && err == null) Working(tool.phone); Bad(err)
        res?.let { (n, rows) -> Text(if (n == 0) "Both folders have the same content." else "$n differences", style = G.text(14, FontWeight.SemiBold, G.p.text)); rows.take(200).forEach { x -> Column(Modifier.fillMaxWidth().padding(vertical = 6.dp)) { Text(x.optString("path"), style = G.text(13, color = G.p.text), maxLines = 2, overflow = TextOverflow.Ellipsis); Text(say(x), style = G.text(12, FontWeight.Medium, G.p.accent)) } } } } }

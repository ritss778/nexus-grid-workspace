package com.nexusgrid.workspace.ui.screens

import android.annotation.SuppressLint
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.MenuBook
import androidx.compose.material.icons.outlined.Description
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.data.objs
import com.nexusgrid.workspace.ui.NativeNav
import com.nexusgrid.workspace.ui.kit.*
import org.json.JSONObject
import java.net.URLEncoder

// Native version of the dashboard's Wiki (frontend/src/pages/Wiki.tsx). Backend: wiki.py GET /app/api/wiki/home, /search?q=, /book/{id}, /page/{id}.
// Page HTML is the server's allow-list-cleaned copy (wiki.clean); it is shown in a small WebView with JavaScript OFF, styled with the dashboard
// theme, so tables, code and images look right. Links open in the browser (the full wiki). Back steps page → book → home before leaving.
private fun day(iso: String) = parseTime(iso)?.toLocalDate()?.format(java.time.format.DateTimeFormatter.ofPattern("d MMM yyyy")) ?: ""
private fun hex(c: Color) = String.format("#%06X", 0xFFFFFF and c.toArgb())

@SuppressLint("SetJavaScriptEnabled")
@Composable
private fun WikiHtml(html: String, modifier: Modifier) {
    val ctx = LocalContext.current
    val p = G.p
    val css = "body{font:15px/1.55 sans-serif;color:${hex(p.text)};background:transparent;margin:0;padding:2px 2px 80px;word-wrap:break-word}a{color:${hex(p.accent)}}" +
        "img{max-width:100%;height:auto;border-radius:8px}pre,code{background:${hex(p.line)};border-radius:6px;font-size:13px}pre{padding:10px;overflow-x:auto}" +
        "table{border-collapse:collapse;display:block;overflow-x:auto}td,th{border:1px solid ${hex(p.line)};padding:6px 8px}blockquote{border-left:3px solid ${hex(p.accent)};margin:0;padding-left:12px;color:${hex(p.muted)}}"
    AndroidView(modifier = modifier, factory = {
        WebView(it).apply {
            settings.javaScriptEnabled = false; settings.allowFileAccess = false; settings.domStorageEnabled = false
            setBackgroundColor(android.graphics.Color.TRANSPARENT)
            webViewClient = object : WebViewClient() {
                override fun shouldInterceptRequest(v: android.webkit.WebView?, r: android.webkit.WebResourceRequest?) =
                    com.nexusgrid.workspace.data.Demo.intercept(r) ?: super.shouldInterceptRequest(v, r)
                override fun shouldOverrideUrlLoading(v: WebView?, r: WebResourceRequest?): Boolean {
                    r?.url?.toString()?.let { u -> runCatching { ctx.startActivity(android.content.Intent(android.content.Intent.ACTION_VIEW, android.net.Uri.parse(u)).addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK)) } }
                    return true
                }
            }
        }
    }, update = { it.loadDataWithBaseURL(Net.BASE + "/", "<!doctype html><meta name=viewport content='width=device-width,initial-scale=1'><style>$css</style>$html", "text/html", "utf-8", null) })
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun WikiScreen(path: String, nav: NativeNav) {
    val ctx = LocalContext.current
    fun qp(k: String) = Regex("[?&]$k=([^&]*)").find(path)?.groupValues?.get(1)?.let { java.net.URLDecoder.decode(it, "UTF-8") }
    var pid by remember { mutableIntStateOf(qp("p")?.toIntOrNull() ?: 0) }
    var bid by remember { mutableIntStateOf(qp("b")?.toIntOrNull() ?: 0) }
    var q by remember { mutableStateOf(qp("q") ?: "") }; var box by remember { mutableStateOf(q) }
    val home = rememberLoad(key = Unit) { Net.getObj("/app/api/wiki/home") }
    val hits = rememberLoad(key = q) { if (q.length > 1) Net.getObj("/app/api/wiki/search?q=" + URLEncoder.encode(q, "UTF-8")) else null }
    val page = rememberLoad(key = pid) { if (pid > 0) Net.getObj("/app/api/wiki/page/$pid") else null }
    val bookId = if (bid > 0) bid else page.value?.optJSONObject("book")?.optInt("id") ?: 0
    val book = rememberLoad(key = bookId) { if (bookId > 0) Net.getObj("/app/api/wiki/book/$bookId") else null }
    val view = when { pid > 0 -> "page"; bid > 0 -> "book"; q.length > 1 -> "search"; else -> "home" }
    BackHandler(enabled = view != "home") { when (view) { "page" -> { pid = 0; bid = bookId }; else -> { bid = 0; q = ""; box = "" } } }
    val err = listOf(home, hits, page, book).firstNotNullOfOrNull { it.error }
    GPage("Wiki", "Company and IT knowledge — read it here, edit it in the wiki.", Icons.AutoMirrored.Outlined.MenuBook, Color(0xFF30D158) to Color(0xFF1797C8), onBack = nav::back,
        actions = { GButton("Open the full wiki", small = true) { openLink(ctx, nav, Net.BASE + "/wiki/") } }) {
        Column(Modifier.fillMaxSize().padding(horizontal = 14.dp)) {
            Spacer(Modifier.height(10.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                GSearch(box, { box = it.take(120) }, "Search the wiki…", Modifier.weight(1f))
                GButton("Search", primary = true) { if (box.trim().length > 1) { q = box.trim(); pid = 0; bid = 0 } }
            }
            Spacer(Modifier.height(10.dp))
            if (err != null) GError(err) { home.reload(); hits.reload(); page.reload(); book.reload() }
            when (view) {
                "page" -> {
                    val pg = page.value
                    if (pg == null) GSkeleton(2) else {
                        Text(pg.optString("name"), style = G.text(19, FontWeight.Bold, G.p.text))
                        GFaint("${pg.optJSONObject("book")?.optString("name") ?: ""} · updated ${day(pg.optString("updated"))}" + (pg.optString("updated_by").takeIf { it.isNotBlank() && it != "null" }?.let { " by $it" } ?: ""))
                        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                            GButton("‹ ${book.value?.optString("name") ?: "Book"}", small = true) { pid = 0; bid = bookId }
                            GButton("Edit in the wiki", small = true) { openLink(ctx, nav, pg.optString("url")) }
                        }
                        pg.optJSONArray("tags")?.objs()?.takeIf { it.isNotEmpty() }?.let { t -> GFaint(t.joinToString("  ") { x -> "#" + x.optString("name") + (x.optString("value").takeIf { it.isNotBlank() }?.let { ": $it" } ?: "") }) }
                        Spacer(Modifier.height(8.dp))
                        WikiHtml(pg.optString("html"), Modifier.fillMaxWidth().weight(1f))
                    }
                }
                else -> LazyColumn(Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    when (view) {
                        "search" -> {
                            val h = hits.value
                            item { Row { Text("Results for “$q”", style = G.text(15, FontWeight.SemiBold, G.p.text), modifier = Modifier.weight(1f)); GButton("All books", small = true) { q = ""; box = "" } } }
                            if (h == null) item { GSkeleton(1) }
                            else {
                                val rs = h.optJSONArray("results")?.objs().orEmpty()
                                if (rs.isEmpty()) item { GEmpty("Nothing found. Try other words.") }
                                items(rs, key = { it.optString("type") + it.optInt("id") }) { r ->
                                    GCard(Modifier.fillMaxWidth(), onClick = { when (r.optString("type")) { "page" -> pid = r.optInt("id"); "book" -> { bid = r.optInt("id"); q = "" }
                                        else -> openLink(ctx, nav, Net.BASE + "/wiki/search?term=" + URLEncoder.encode(q, "UTF-8")) } }) {
                                        Text(r.optString("name"), style = G.text(14, FontWeight.SemiBold, G.p.text))
                                        GFaint(r.optString("type") + (r.optString("book").takeIf { it.isNotBlank() }?.let { " · $it" } ?: ""))
                                        r.optString("preview").takeIf { it.isNotBlank() }?.let { Text(it, style = G.text(13, color = G.p.text), maxLines = 3) }
                                    }
                                }
                            }
                        }
                        "book" -> {
                            val b = book.value
                            if (b == null) item { GSkeleton(2) } else {
                                item { Row { Text(b.optString("name"), style = G.text(17, FontWeight.Bold, G.p.text), modifier = Modifier.weight(1f)); GButton("All books", small = true) { bid = 0 } } }
                                b.optString("description").takeIf { it.isNotBlank() }?.let { item { GFaint(it) } }
                                val contents = b.optJSONArray("contents")?.objs().orEmpty()
                                if (contents.isEmpty()) item { GEmpty("This book is empty.") }
                                contents.forEach { n ->
                                    item(key = n.optString("type") + n.optInt("id")) {
                                        if (n.optString("type") == "chapter") GSection(n.optString("name"), n.optJSONArray("pages")?.length() ?: 0) {
                                            n.optJSONArray("pages")?.objs().orEmpty().forEach { pg -> GRow(pg.optString("name"), onClick = { pid = pg.optInt("id") }, leading = { Icon(Icons.Outlined.Description, null, tint = G.p.muted) }) }
                                        } else GCard(Modifier.fillMaxWidth()) { GRow(n.optString("name"), onClick = { pid = n.optInt("id") }, leading = { Icon(Icons.Outlined.Description, null, tint = G.p.muted) }) }
                                    }
                                }
                            }
                        }
                        else -> {
                            val hm = home.value
                            if (hm == null) item { GSkeleton(3) } else {
                                val books = hm.optJSONArray("books")?.objs().orEmpty(); val recent = hm.optJSONArray("recent")?.objs().orEmpty()
                                if (books.isEmpty()) item { GEmpty("The wiki has no pages yet. Add the first one in the full wiki.") }
                                hm.optJSONArray("shelves")?.objs()?.takeIf { it.isNotEmpty() }?.let { sh -> item { GFaint("Shelves: " + sh.joinToString(" · ") { it.optString("name") }) } }
                                if (books.isNotEmpty()) item {
                                    GSection("Books", books.size) { books.forEach { b -> GRow(b.optString("name"), (b.optString("description").ifBlank { "—" }) + " · updated ${day(b.optString("updated"))}", onClick = { bid = b.optInt("id") }) } }
                                }
                                if (recent.isNotEmpty()) item {
                                    GSection("Recently updated") { recent.forEach { r -> GRow(r.optString("name"), "${r.optString("book")} · ${day(r.optString("updated"))}", onClick = { pid = r.optInt("id") }) } }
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

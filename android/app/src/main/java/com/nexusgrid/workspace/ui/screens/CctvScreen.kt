package com.nexusgrid.workspace.ui.screens

import android.webkit.WebView
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.automirrored.outlined.ArrowForward
import androidx.compose.material.icons.outlined.Videocam
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import coil3.compose.AsyncImage
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.data.objs
import com.nexusgrid.workspace.ui.NativeNav
import com.nexusgrid.workspace.ui.kit.*
import kotlinx.coroutines.delay
import org.json.JSONObject
import kotlinx.coroutines.launch

// Native version of the dashboard's CCTV page (frontend/src/pages/Hubs.tsx → Cctv). Backend: live.py GET /app/api/live/cctv/cameras (feature:cctv),
// snapshots /app/api/live/cctv/snap/{ch} (through the app's signed-in image loader, refreshed every 4 s while the grid is open), live video
// /app/svc/cctv/mjpeg/{ch}?q=sub|main shown in a script-free WebView (Android's WebView plays MJPEG natively). The movement feed is switched
// off on the server (owner's request). Renaming cameras stays on the full web page.
@Composable
fun CctvScreen(nav: NativeNav) {
    val data = rememberLoad { Net.getObj("/app/api/live/cctv/cameras") }
    val cams = data.value?.optJSONArray("cameras")?.objs().orEmpty()
    var big by remember { mutableStateOf<JSONObject?>(null) }; var hd by remember { mutableStateOf(false) }
    var ren by remember { mutableStateOf<Map<String, String>?>(null) }                      // batch 48: camera names, native
    var nonce by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(big) { while (big == null) { delay(4000); nonce = System.currentTimeMillis() } }
    BackHandler(enabled = big != null) { big = null }
    big?.let { cam ->
        val ch = cam.optInt("ch")
        GPage(cam.optString("name"), "Live · channel $ch · ${if (hd) "HD" else "fast SD"}", Icons.Outlined.Videocam, Color(0xFF30D158) to Color(0xFF0A84FF), onBack = { big = null },
            actions = { GButton(if (hd) "SD" else "HD", small = true) { hd = !hd } }) {
            Column(Modifier.fillMaxSize().padding(10.dp)) {
                key(ch, hd) {
                    AndroidView(modifier = Modifier.fillMaxWidth().aspectRatio(16f / 9f).clip(RoundedCornerShape(14.dp)).background(Color.Black), factory = {
                        WebView(it).apply {
                            settings.javaScriptEnabled = false; settings.allowFileAccess = false; setBackgroundColor(android.graphics.Color.BLACK)
                            webViewClient = object : android.webkit.WebViewClient() {
                                override fun shouldInterceptRequest(v: WebView?, r: android.webkit.WebResourceRequest?) =
                                    com.nexusgrid.workspace.data.Demo.intercept(r) ?: super.shouldInterceptRequest(v, r)
                            }
                            loadDataWithBaseURL(Net.BASE + "/", "<!doctype html><meta name=viewport content='width=device-width,initial-scale=1'><style>html,body{margin:0;background:#000;height:100%}" +
                                "img{width:100%;height:100%;object-fit:contain}</style><img src='/app/svc/cctv/mjpeg/$ch?q=${if (hd) "main" else "sub"}&t=${System.currentTimeMillis()}'>", "text/html", "utf-8", null)
                        }
                    }, onRelease = { it.destroy() })
                }
                Spacer(Modifier.height(12.dp))
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                    val i = cams.indexOfFirst { it.optInt("ch") == ch }
                    IconButton(onClick = { if (cams.isNotEmpty()) big = cams[(i - 1 + cams.size) % cams.size] }) { Icon(Icons.AutoMirrored.Outlined.ArrowBack, "Previous camera", tint = G.p.text) }
                    GFaint("${i + 1} of ${cams.size}")
                    IconButton(onClick = { if (cams.isNotEmpty()) big = cams[(i + 1) % cams.size] }) { Icon(Icons.AutoMirrored.Outlined.ArrowForward, "Next camera", tint = G.p.text) }
                }
                GFaint("If the picture stalls, switch between HD and fast SD.")
            }
        }
        return
    }
    GPage("CCTV", "Cameras at the sites — tap one for live video", Icons.Outlined.Videocam, Color(0xFF30D158) to Color(0xFF0A84FF), onBack = nav::back,
        actions = { if (data.value?.optBoolean("can_rename") == true) GButton("Rename", small = true) { ren = cams.associate { it.optInt("ch").toString() to it.optString("name") } } }) {
        when {
            data.value == null && data.error != null -> GError(data.error, data.reload)
            data.value == null -> GSkeleton(4)
            else -> LazyVerticalGrid(GridCells.Adaptive(160.dp), Modifier.fillMaxSize(), contentPadding = PaddingValues(12.dp), verticalArrangement = Arrangement.spacedBy(10.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                if (cams.isEmpty()) item(span = { GridItemSpan(maxLineSpan) }) { GCard(Modifier.fillMaxWidth()) { GFaint(data.value!!.optString("error").ifBlank { "No cameras available." }) } }
                items(cams, key = { it.optInt("ch") }) { c ->
                    Column(Modifier.clip(RoundedCornerShape(14.dp)).background(G.p.card).clickable { big = c }) {
                        AsyncImage("${Net.BASE}/app/api/live/cctv/snap/${c.optInt("ch")}?t=$nonce", c.optString("name"), Modifier.fillMaxWidth().aspectRatio(16f / 9f).background(Color.Black), contentScale = ContentScale.Crop)
                        Column(Modifier.padding(horizontal = 10.dp, vertical = 6.dp)) {
                            Text(c.optString("name"), style = G.text(13, FontWeight.SemiBold, G.p.text), maxLines = 2, overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis)
                            GFaint("snapshot · ch ${c.optInt("ch")}")
                        }
                    }
                }
                item(span = { GridItemSpan(maxLineSpan) }) { Spacer(Modifier.height(80.dp)) }
            }
        }
    }
    ren?.let { r -> val names = remember { mutableStateMapOf<String, String>().apply { putAll(r) } }; val scope = rememberCoroutineScope()
        GDialog("Camera names", { ren = null }, footer = {
            GButton("Cancel") { ren = null }
            GButton("Save", primary = true) { scope.launch { try { Net.put("/app/api/live/cctv/names", JSONObject().put("names", JSONObject(names.toMap()))); GToast.show("Camera names saved"); ren = null; data.reload() } catch (e: Exception) { GToast.show(e.message ?: "Failed") } } }
        }) {
            GFaint("Shown everywhere in the dashboard. Leave empty to use the recorder's default name.")
            cams.forEach { c -> val k = c.optInt("ch").toString(); GField("Channel $k", names[k] ?: "", { names[k] = it.take(60) }) }
        }
    }
}

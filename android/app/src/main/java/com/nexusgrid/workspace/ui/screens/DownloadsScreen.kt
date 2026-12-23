package com.nexusgrid.workspace.ui.screens

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Text
import androidx.compose.ui.Alignment
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Download
import androidx.compose.material.icons.outlined.Downloading
import androidx.compose.material.icons.outlined.Computer
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.data.objs
import com.nexusgrid.workspace.ui.Downloads
import com.nexusgrid.workspace.ui.NativeNav
import com.nexusgrid.workspace.ui.kit.*
import java.util.Locale

// Native version of the dashboard's Downloads (frontend/src/pages/Hubs.tsx → Downloads). Backend: erp.py GET /app/api/erp/downloads
// → {files[{id,title,filename,description,category,size,builtin,url}]}. Tapping a file hands it to Android's download manager (signed-in,
// dashboard addresses only, honours the device control files_save); it lands in Downloads with a notification.
private fun size(n: Long) = when { n <= 0 -> ""; n > 1e9 -> String.format(Locale.UK, "%.1f GB", n / 1e9); n > 1e6 -> String.format(Locale.UK, "%.1f MB", n / 1e6); else -> "${n / 1000} KB" }

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun DownloadsScreen(nav: NativeNav) {
    val ctx = LocalContext.current
    val data = rememberLoad { Net.getObj("/app/api/erp/downloads") }
    var q by remember { mutableStateOf("") }
    val files = data.value?.optJSONArray("files")?.objs().orEmpty()
    val shown = files.filter { f -> q.isBlank() || (f.optString("title") + " " + f.optString("filename") + " " + f.optString("description")).contains(q.trim(), true) }
    GPage("Downloads", "Files IT shared with you — installers, forms, VPN profiles and your ERP apps", Icons.Outlined.Downloading, Color(0xFFFFE066) to Color(0xFFFF9F0A), onBack = nav::back) {
        when {
            data.value == null && data.error != null -> GError(data.error, data.reload)
            data.value == null -> GSkeleton(4)
            else -> PullToRefreshBox(data.loading, data.reload, Modifier.fillMaxSize()) {
                LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    item { GSearch(q, { q = it }, "Search downloads…", Modifier.fillMaxWidth()) }
                    if (files.isEmpty()) item { GEmpty("Nothing has been shared with you yet.") }
                    else if (shown.isEmpty()) item { GEmpty("Nothing matches “$q”.") }
                    shown.groupBy { it.optString("category").ifBlank { "Other" } }.forEach { (c, list) ->
                        // the web: a bold category heading with its count, then one card per file (logo tile, name, two lines, file chips)
                        item(key = "c-$c") { Row(Modifier.padding(start = 2.dp, top = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                            Text(c, style = G.text(17, FontWeight.Bold, G.p.text)); Spacer(Modifier.width(8.dp)); Text("${list.size}", style = G.text(13, color = G.p.muted)) } }
                        items(list, key = { "f-" + it.optString("id") + it.optString("filename") }) { f ->
                            val rdp = c == "Remote desktop" || f.optString("filename").endsWith(".rdp", true)
                            GCard(Modifier.fillMaxWidth(), padding = PaddingValues(14.dp),
                                onClick = { Downloads.fetch(ctx, f.optString("url"), f.optString("filename").ifBlank { f.optString("title") })?.let { GToast.show(it) } }) {
                                Row(verticalAlignment = Alignment.Top) {
                                    AppIcon(if (rdp) "windows" else "dl:" + f.optString("title"), if (rdp) "Windows" else f.optString("title"), if (rdp) "monitor" else "download", size = 42)
                                    Spacer(Modifier.width(12.dp))
                                    Column(Modifier.weight(1f)) {
                                        Text(f.optString("title"), style = G.text(15, FontWeight.SemiBold, G.p.text), maxLines = 1, overflow = TextOverflow.Ellipsis)
                                        f.optString("description").takeIf { it.isNotBlank() }?.let { Text(it, style = G.text(13, color = G.p.muted), maxLines = 2, overflow = TextOverflow.Ellipsis) }
                                        Spacer(Modifier.height(8.dp))
                                        @OptIn(ExperimentalLayoutApi::class)
                                        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                            listOf(f.optString("filename"), size(f.optLong("size"))).filter { it.isNotBlank() }.forEach { GBadge(it) }
                                            if (f.optBoolean("builtin")) GBadge("● made for you")
                                        }
                                    }
                                }
                            }
                        }
                    }
                    item { GFaint("Downloaded files appear in your phone's Downloads. Windows installers and RDP files are for your PC — open this page on the PC to use them.") }
                    item { Spacer(Modifier.height(80.dp)) }
                }
            }
        }
    }
}

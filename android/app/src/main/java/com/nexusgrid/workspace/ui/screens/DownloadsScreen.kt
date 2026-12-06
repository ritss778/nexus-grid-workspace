package com.nexusgrid.workspace.ui.screens

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Download
import androidx.compose.material.icons.rounded.Downloading
import androidx.compose.material.icons.rounded.Computer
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
    GPage("Downloads", "Files IT shared with you — installers, forms, VPN profiles and your ERP apps", Icons.Rounded.Downloading, Color(0xFFFFE066) to Color(0xFFFF9F0A), onBack = nav::back) {
        when {
            data.value == null && data.error != null -> GError(data.error, data.reload)
            data.value == null -> GSkeleton(4)
            else -> PullToRefreshBox(data.loading, data.reload, Modifier.fillMaxSize()) {
                LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    item { GSearch(q, { q = it }, "Search downloads…", Modifier.fillMaxWidth()) }
                    if (files.isEmpty()) item { GCard(Modifier.fillMaxWidth()) { GFaint("Nothing has been shared with you yet.") } }
                    else if (shown.isEmpty()) item { GCard(Modifier.fillMaxWidth()) { GFaint("Nothing matches “$q”.") } }
                    shown.groupBy { it.optString("category").ifBlank { "Other" } }.forEach { (c, list) ->
                        item(key = "c-$c") {
                            GSection(c, list.size) {
                                list.forEach { f ->
                                    GRow(f.optString("title"), listOf(f.optString("description"), f.optString("filename"), size(f.optLong("size")), if (f.optBoolean("builtin")) "made for you" else "")
                                        .filter { it.isNotBlank() }.joinToString(" · "),
                                        onClick = { Downloads.fetch(ctx, f.optString("url"), f.optString("filename").ifBlank { f.optString("title") })?.let { GToast.show(it) } },
                                        leading = { Icon(if (c == "Remote desktop") Icons.Rounded.Computer else Icons.Rounded.Download, null, tint = G.p.accent) })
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

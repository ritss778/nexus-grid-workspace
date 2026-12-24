package com.nexusgrid.workspace.ui.screens

import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Apps
import androidx.compose.material.icons.outlined.Lock
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.nexusgrid.workspace.BuildConfig
import com.nexusgrid.workspace.launcher.AppControl
import com.nexusgrid.workspace.launcher.Apps
import com.nexusgrid.workspace.policy.Policy
import com.nexusgrid.workspace.ui.NativeNav
import com.nexusgrid.workspace.ui.kit.*
import kotlinx.coroutines.launch

// Native version of the dashboard's Android apps page (frontend/src/pages/AndroidApps.tsx). No web round trip at all: the list is the launcher's
// own (Apps.all, with icons) filtered by the device policy; open / install / remove go straight to AppControl, honouring apps_page, app_requests
// and phone_settings exactly like the bridge did. Long-press = app info (when Android settings are allowed).
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun AndroidAppsScreen(nav: NativeNav) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val all by Apps.all.collectAsState(); val pol by Policy.state.collectAsState()
    var q by remember { mutableStateOf("") }
    val page = pol.level("apps_page"); val canReq = pol.visible("app_requests")
    val shown = all.filter { pol.appState(it.pkg) !in setOf("hide", "remove") && (q.isBlank() || it.label.contains(q.trim(), true)) }
    val removeAsked = all.filter { pol.appState(it.pkg) == "remove" }
    val missing = pol.required.filter { !AppControl.installed(ctx, it.pkg) }
    GPage("Android apps", "${pol.label.ifBlank { "${android.os.Build.MANUFACTURER} ${android.os.Build.MODEL}" }} · KILO-Workspace ${BuildConfig.VERSION_NAME}" +
        (if (BuildConfig.HMDM) " · Headwind MDM" else if (Policy.isDeviceOwner()) " · managed" else "") + if (pol.trackLocation) " · location shared with IT" else "",
        Icons.Outlined.Apps, Color(0xFF34C759) to Color(0xFF0A84FF), onBack = nav::back) {
        if (page == "hide") Column(Modifier.padding(14.dp)) { GEmpty("The apps list is not available on this device (set by IT).") }
        else LazyVerticalGrid(GridCells.Adaptive(88.dp), Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            if (canReq && (missing.isNotEmpty() || removeAsked.isNotEmpty())) item(span = { GridItemSpan(maxLineSpan) }) {
                GSection("Requested by IT") {
                    missing.forEach { r -> GRow("Install ${r.name.ifBlank { r.pkg }}", r.pkg, trailing = { GButton("Install", small = true, primary = true) {
                        if (!pol.canChange("app_requests")) GToast.show("Not allowed on this device.") else scope.launch { runCatching { AppControl.install(ctx, r.pkg, r.url) }.onFailure { GToast.show(it.message ?: "Failed") } } } }) }
                    removeAsked.forEach { a -> GRow("Remove ${a.label}", a.pkg, trailing = { GButton("Remove", small = true) {
                        if (!pol.canChange("app_requests")) GToast.show("Not allowed on this device.") else AppControl.uninstall(ctx, a.pkg) } }) }
                }
            }
            item(span = { GridItemSpan(maxLineSpan) }) { GSearch(q, { q = it }, "Search apps…", Modifier.fillMaxWidth()) }
            items(shown, key = { it.key }) { a ->
                val blocked = pol.appState(a.pkg) == "block"
                Column(Modifier.defaultMinSize(minWidth = 48.dp, minHeight = 48.dp).clip(RoundedCornerShape(18.dp)).background(G.p.card).combinedClickable(
                    onClick = {
                        when { page == "view" -> GToast.show("Apps can only be viewed on this device (set by IT)."); blocked -> GToast.show("${a.label} is blocked on this device by IT.")
                            else -> AppControl.open(ctx, a.pkg, pol)?.let { GToast.show(it) } }
                    },
                    onLongClick = { if (pol.canChange("phone_settings")) runCatching { ctx.startActivity(Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + a.pkg)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) } })
                    .padding(8.dp).alpha(if (blocked) .45f else 1f), horizontalAlignment = Alignment.CenterHorizontally) {
                    Box { Image(a.icon, a.label, Modifier.size(46.dp)); if (blocked) Icon(Icons.Outlined.Lock, "Blocked", tint = toneColor(Tone.Crit), modifier = Modifier.size(16.dp).align(Alignment.BottomEnd)) }
                    Spacer(Modifier.height(4.dp))
                    Text(a.label, style = G.text(12, color = G.p.text), maxLines = 2, overflow = TextOverflow.Ellipsis)
                }
            }
            if (shown.isEmpty()) item(span = { GridItemSpan(maxLineSpan) }) { GFaint("No apps match.") }
            item(span = { GridItemSpan(maxLineSpan) }) { Spacer(Modifier.height(80.dp)) }
        }
    }
}

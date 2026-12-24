package com.nexusgrid.workspace.ui.screens

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.ShoppingBag
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import coil3.compose.AsyncImage
import com.nexusgrid.workspace.R
import com.nexusgrid.workspace.data.KiloStore
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.data.Updater
import com.nexusgrid.workspace.data.objs
import com.nexusgrid.workspace.ui.NativeNav
import com.nexusgrid.workspace.ui.kit.*
import org.json.JSONObject

// KILO Store on the phone: GET /app/api/store?platform=android; installing is data/KiloStore.kt.
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun KiloStoreScreen(nav: NativeNav) {
    val ctx = LocalContext.current
    val data = rememberLoad(every = 60_000) { Net.getObj("/app/api/store?platform=android") }
    val jobs by KiloStore.jobs.collectAsState(); val changed by KiloStore.changed.collectAsState()
    var look by remember { mutableIntStateOf(0) }; var ok by remember { mutableStateOf(Updater.allowed(ctx)) }
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { look++; ok = Updater.allowed(ctx) }        // back from Android's installer or settings
    var q by remember { mutableStateOf("") }; var tab by remember { mutableStateOf("all") }
    val d = data.value
    GPage("KILO Store", "Company apps, checked and kept by IT", Icons.Outlined.ShoppingBag, Color(0xFF0A2F45) to Color(0xFF12808C), onBack = nav::back) {
        when {
            d == null && data.error != null -> GError(data.error, data.reload)
            d == null -> GSkeleton(3)
            else -> PullToRefreshBox(data.loading, data.reload, Modifier.fillMaxSize()) {
                val all = remember(d) { d.optJSONArray("items")?.objs().orEmpty() }
                val have = remember(all, look, changed) { all.associate { it.optString("package") to KiloStore.installed(ctx, it.optString("package")) } }
                val shown = all.filter { a -> (q.isBlank() || "${a.optString("name")} ${a.optString("publisher")} ${a.optString("about")}".contains(q.trim(), true)) && (tab == "all" || have[a.optString("package")] != null) }
                LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    item(key = "hero") {
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(16.dp)) {
                            Image(painterResource(R.drawable.kilo_store), null, Modifier.size(92.dp))
                            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                Text(if (all.isEmpty()) "The shelves are empty" else if (all.size == 1) "1 app for you" else "${all.size} apps for you", style = G.text(20, FontWeight.Bold, G.p.text))
                                GFaint("Press Install. An installed app stays on your phone and opens from here too.")
                            }
                        }
                    }
                    if (!ok && all.isNotEmpty()) item(key = "ask") { GCard { Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        Text("Android asks once if KILO-Workspace may install apps. Switch it on, then come back.", style = G.text(14, color = G.p.text)); GButton("Open the setting", primary = true) { all.firstOrNull()?.let { KiloStore.install(ctx, it) } } } } }
                    if (all.isNotEmpty()) item(key = "find") { Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        GSearch(q, { q = it }, "Find an app…", Modifier.fillMaxWidth()); GSegmented(listOf("all" to "All", "mine" to "On this phone"), tab) { tab = it } } }
                    if (shown.isEmpty()) item(key = "none") { GEmpty(if (q.isNotBlank()) "Nothing matches “$q”." else if (tab == "mine") "Nothing from the store is on this phone yet." else "No apps here yet. Need one? Ask IT with a ticket.") }
                    items(shown, key = { it.optInt("id") }) { a -> StoreCard(a, have[a.optString("package")], jobs[a.optString("package")]) }
                    item { Spacer(Modifier.height(80.dp)) }
                }
            }
        }
    }
}

@Composable
private fun StoreCard(a: JSONObject, have: Pair<Long, String>?, job: KiloStore.Job?) {
    val ctx = LocalContext.current; val pkg = a.optString("package"); val name = a.optString("name"); val newer = have != null && have.first < a.optLong("version_code")
    val fits = remember(a) { KiloStore.fits(a) }; var ask by remember { mutableStateOf(false) }
    GCard { Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
            if (a.optString("icon").isNotEmpty()) AsyncImage("${Net.BASE}/app${a.optString("icon")}", null, Modifier.size(56.dp).clip(RoundedCornerShape(13.dp)), contentScale = ContentScale.Fit)
            else Box(Modifier.size(56.dp).clip(RoundedCornerShape(13.dp)).background(G.p.accent.copy(alpha = .16f)), contentAlignment = Alignment.Center) { Text(name.take(1).uppercase(), style = G.text(22, FontWeight.Bold, G.p.text)) }
            Column(Modifier.weight(1f)) {
                Text(name, style = G.text(16, FontWeight.SemiBold, G.p.text), maxLines = 2, overflow = TextOverflow.Ellipsis)
                val mb = a.optLong("size").let { if (it < 1_000_000) "under 1 MB" else "${it / 1_000_000} MB" }
                GFaint(when { newer -> "${have!!.second} on this phone · ${a.optString("version")} is new"; have != null -> "${have.second} · on this phone"; else -> "${a.optString("version")} · $mb" })
            }
        }
        if (a.optString("about").isNotBlank()) Text(a.optString("about"), style = G.text(14, color = G.p.muted))
        if (job != null && job.step.isNotEmpty()) Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            GFaint(if (job.percent > 0) "${job.step} ${job.percent}%" else "${job.step}…")
            if (job.percent > 0) LinearProgressIndicator(progress = { job.percent / 100f }, Modifier.fillMaxWidth(), color = G.p.accent, trackColor = G.p.line) else LinearProgressIndicator(Modifier.fillMaxWidth(), color = G.p.accent, trackColor = G.p.line)
        } else {
            if (!job?.error.isNullOrEmpty()) Text(job!!.error, style = G.text(13, color = G.p.text))
            if (have == null && fits.isNotEmpty()) GFaint(fits)
            else Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                if (have == null) GButton("Install", primary = true) { KiloStore.install(ctx, a) }
                if (newer && fits.isEmpty()) GButton("Update", primary = true) { KiloStore.install(ctx, a) }
                if (have != null) GButton("Open", primary = !newer) { KiloStore.open(ctx, pkg)?.let { GToast.show(it) } }
                if (have != null) GButton("Remove") { if (com.nexusgrid.workspace.BuildConfig.PLAIN) KiloStore.remove(ctx, pkg, name) else ask = true }
            }
        }
    } }
    if (ask) GConfirm("Remove $name?", "You can install it again from KILO Store.", "Remove", onDismiss = { ask = false }) { ask = false; KiloStore.remove(ctx, pkg, name) }
}

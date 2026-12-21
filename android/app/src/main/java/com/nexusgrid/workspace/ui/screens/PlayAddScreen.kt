package com.nexusgrid.workspace.ui.screens

import android.net.Uri
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Shop
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import coil3.compose.AsyncImage
import com.nexusgrid.workspace.data.ApiError
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.data.objs
import com.nexusgrid.workspace.ui.NativeNav
import com.nexusgrid.workspace.ui.kit.*
import kotlinx.coroutines.launch
import org.json.JSONObject

/*
 * Add an app from Google Play to company devices: reached by sharing an app from the Play Store app into NEXUS-GRID (Share → NEXUS-GRID
 * "Add to company devices", shown only to people who manage the Android (Google) console), or from /mdm/add-app?link=…
 * Same API as the web console: app_lookup, policies, policy_add_app. Google installs the right build on each enrolled device.
 */
@Composable
fun PlayAddScreen(path: String, nav: NativeNav) {
    val scope = rememberCoroutineScope()
    val link = remember(path) { runCatching { Uri.parse("https://x$path").getQueryParameter("link") }.getOrNull().orEmpty() }
    var tick by remember { mutableIntStateOf(0) }
    var locked by remember { mutableStateOf(false) }
    val app = rememberLoad(link + tick) {
        try { locked = false; Net.getObj("/app/api/console/amapi/app_lookup?link=" + Uri.encode(link)).optJSONArray("items")?.objs()?.firstOrNull() }
        catch (e: ApiError) { if (e.code == 423) { locked = true; null } else throw e }
    }
    val pols = rememberLoad("p$tick") { runCatching { Net.getObj("/app/api/console/amapi/policies").optJSONArray("items")?.objs().orEmpty() }.getOrDefault(emptyList()) }
    var pol by remember { mutableStateOf("") }
    var rule by remember { mutableStateOf("FORCE_INSTALLED") }
    var perm by remember { mutableStateOf("GRANT") }
    var busy by remember { mutableStateOf(false) }
    var done by remember { mutableStateOf<String?>(null) }

    GPage("Add to company devices", "From Google Play — no APK files, the right version for each device", Icons.Outlined.Shop,
        Color(0xFF34A853) to Color(0xFF4285F4), onBack = nav::back) {
        when {
            locked -> Column(Modifier.padding(16.dp)) { UnlockCard("Android (Google)") { tick++ } }
            app.value == null && app.error != null -> GError(app.error, app.reload)
            app.value == null -> GSkeleton(3)
            else -> {
                val a = app.value!!
                val list = pols.value.orEmpty()
                LaunchedEffect(list) { if (pol.isBlank()) pol = list.firstOrNull()?.optString("id").orEmpty() }
                LazyColumn(contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    item {
                        GCard {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                if (a.optString("icon").startsWith("https://")) AsyncImage(a.optString("icon"), null, Modifier.size(52.dp).clip(RoundedCornerShape(12.dp)))
                                Spacer(Modifier.width(12.dp))
                                Column(Modifier.weight(1f)) {
                                    Text(a.optString("title"), style = G.text(17, FontWeight.SemiBold, G.p.text))
                                    GFaint(a.optString("package") + (a.optString("author").takeIf { it.isNotBlank() }?.let { " · $it" } ?: ""))
                                }
                            }
                            Spacer(Modifier.height(6.dp))
                            GRow("Permissions", "${a.optInt("permissions")} — " + a.optString("permissions_text").take(160) + if (a.optString("permissions_text").length > 160) "…" else "")
                            if (a.optBoolean("private")) GBadge("Private app (only your company)", Tone.Info)
                        }
                    }
                    item {
                        GCard {
                            if (list.isEmpty()) GFaint("No policies yet. Create one in Android (Google) → Policies on the dashboard first.")
                            else GChoice("Policy (the devices that get it)", list.map { it.optString("id") to "${it.optString("name")} · ${it.optInt("devices")} devices" }, pol) { pol = it }
                            GChoice("Install rule", listOf("FORCE_INSTALLED" to "Always installed", "AVAILABLE" to "Available in Play Store", "PREINSTALLED" to "Installed once"), rule) { rule = it }
                            GChoice("Permissions", listOf("GRANT" to "Grant all", "PROMPT" to "Ask the user"), perm) { perm = it }
                            Spacer(Modifier.height(8.dp))
                            GButton(if (busy) "Adding…" else "Add to policy", primary = true) {
                                if (busy || pol.isBlank()) return@GButton
                                busy = true
                                scope.launch {
                                    try {
                                        val r = Net.post("/app/api/console/amapi/policy_add_app", JSONObject().put("id", pol).put("package", a.optString("package"))
                                            .put("install_type", rule).put("permissions", perm))
                                        done = r.optString("message", "Added."); GToast.show(done!!)
                                    } catch (e: ApiError) { if (e.code == 423) locked = true else GToast.show(e.message ?: "Failed") }
                                    catch (e: Exception) { GToast.show(e.message ?: "Failed") }
                                    finally { busy = false }
                                }
                            }
                            done?.let { Spacer(Modifier.height(6.dp)); GRow("Done", it) }
                        }
                    }
                }
            }
        }
    }
}

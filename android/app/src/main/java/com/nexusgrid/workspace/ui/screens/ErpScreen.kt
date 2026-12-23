package com.nexusgrid.workspace.ui.screens

import android.annotation.SuppressLint
import android.content.Intent
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.DesktopWindows
import androidx.compose.material.icons.outlined.Download
import androidx.compose.material.icons.outlined.PlayArrow
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.data.objs
import com.nexusgrid.workspace.ui.Downloads
import com.nexusgrid.workspace.ui.NativeNav
import com.nexusgrid.workspace.ui.kit.*
import org.json.JSONObject

// Native version of the dashboard's Remote desktops / ERP hub (frontend/src/pages/Hubs.tsx → Erp). Backend: erp.py GET /app/api/erp/catalog
// → {sites[{key,label,conn,host,apps[{key,label,alias}]}]}. "Open" shows the in-browser remote desktop (/app/api/erp/web?…) in an in-app web view
// that only stays on the dashboard's own address and shares its sign-in; .rdp files go to Downloads (for a PC). Each asks for the ERP Windows password.

/** A dashboard-hosted interactive page (remote desktop…) full screen inside the app; anything off home.example.com opens in the browser. */
@SuppressLint("SetJavaScriptEnabled")
@Composable
internal fun DashWebPane(url: String, modifier: Modifier) {
    val ctx = LocalContext.current
    AndroidView(modifier = modifier, factory = {
        WebView(it).apply {
            settings.javaScriptEnabled = true; settings.domStorageEnabled = true; settings.allowFileAccess = false
            settings.mixedContentMode = android.webkit.WebSettings.MIXED_CONTENT_NEVER_ALLOW
            webViewClient = object : WebViewClient() {
                override fun shouldInterceptRequest(v: android.webkit.WebView?, r: android.webkit.WebResourceRequest?) =
                    com.nexusgrid.workspace.data.Demo.intercept(r) ?: super.shouldInterceptRequest(v, r)
                override fun shouldOverrideUrlLoading(v: WebView?, r: WebResourceRequest?): Boolean {
                    val u = r?.url ?: return false
                    if (u.scheme == "https" && u.host == Net.HOST) return false
                    runCatching { ctx.startActivity(Intent(Intent.ACTION_VIEW, u).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }; return true
                }
            }
            // repaint whenever the view is moved or resized (e.g. a bar appears above it): Android can otherwise leave parts of an
            // embedded page unpainted until the next scroll
            addOnLayoutChangeListener { v, l, t, r, b, ol, ot, or2, ob -> if (l != ol || t != ot || r != or2 || b != ob) v.postInvalidateOnAnimation() }
            loadUrl(url)
        }
    }, onRelease = { it.destroy() })
}

@Composable
fun ErpScreen(nav: NativeNav) {
    val ctx = LocalContext.current
    val data = rememberLoad { Net.getObj("/app/api/erp/catalog") }
    var session by remember { mutableStateOf<Pair<String, String>?>(null) }
    BackHandler(enabled = session != null) { session = null }
    session?.let { (title, url) ->
        GPage(title, "Remote desktop — asks for your ERP Windows password", Icons.Outlined.DesktopWindows, Color(0xFF30D158) to Color(0xFF00A86B), onBack = { session = null }) {
            DashWebPane(url, Modifier.fillMaxSize())
        }
        return
    }
    GPage("Remote desktops", "Your ERP in the app, or as a file for Windows Remote Desktop · each one asks for your ERP Windows password", Icons.Outlined.DesktopWindows,
        Color(0xFF30D158) to Color(0xFF00A86B), onBack = nav::back) {
        val sites = data.value?.optJSONArray("sites")?.objs().orEmpty()
        when {
            data.value == null && data.error != null -> GError(data.error, data.reload)
            data.value == null -> GSkeleton(3)
            else -> LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                if (sites.isEmpty()) item { GEmpty("No ERP server is assigned to your account. Ask IT if you need one.") }
                sites.forEach { s ->
                    item(key = s.optString("key")) {
                        GSection("${s.optString("label")} · ${s.optString("conn")} · ${s.optString("host")}") {
                            val apps = s.optJSONArray("apps")?.objs()?.takeIf { it.isNotEmpty() } ?: listOf(JSONObject().put("key", "").put("label", "${s.optString("conn")} desktop").put("alias", "Full desktop"))
                            apps.forEach { a ->
                                val site = s.optString("key"); val app = a.optString("key")
                                Text(a.optString("label"), style = G.text(14, FontWeight.SemiBold, G.p.text)); GFaint(a.optString("alias"))
                                @OptIn(ExperimentalLayoutApi::class)
                                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                    GButton("Open", small = true, primary = true, icon = Icons.Outlined.PlayArrow) {
                                        session = a.optString("label") to "${Net.BASE}/app/api/erp/web?site=$site" + if (app.isNotBlank()) "&app=$app" else "" }
                                    if (app.isNotBlank()) {
                                        GButton(".rdp office", small = true, icon = Icons.Outlined.Download) { Downloads.fetch(ctx, "/app/api/erp/rdp?site=$site&app=$app&variant=office", "$site-$app-office.rdp")?.let { GToast.show(it) } }
                                        GButton(".rdp outside", small = true) { Downloads.fetch(ctx, "/app/api/erp/rdp?site=$site&app=$app&variant=remote", "$site-$app-remote.rdp")?.let { GToast.show(it) } }
                                    } else GButton(".rdp file", small = true, icon = Icons.Outlined.Download) { Downloads.fetch(ctx, "/app/api/erp/rdp?site=$site", "$site.rdp")?.let { GToast.show(it) } }
                                }
                                Spacer(Modifier.height(8.dp))
                            }
                        }
                    }
                }
                item { GFaint("Printers, drives, USB and the clipboard work in the .rdp files (on a PC). In the app, files go through the \"Transfer\" drive and printing makes a PDF.") }
                item { Spacer(Modifier.height(80.dp)) }
            }
        }
    }
}

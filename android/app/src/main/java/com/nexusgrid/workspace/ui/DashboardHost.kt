package com.nexusgrid.workspace.ui

import androidx.compose.ui.unit.dp
import androidx.compose.ui.draw.alpha
import androidx.compose.foundation.layout.size
import android.annotation.SuppressLint
import android.app.DownloadManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Environment
import android.view.ViewGroup
import android.webkit.*
import androidx.activity.ComponentActivity
import androidx.activity.result.ActivityResultLauncher
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.lifecycleScope
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import com.nexusgrid.workspace.BuildConfig
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.launcher.AppControl
import com.nexusgrid.workspace.policy.Policy
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject

/**
 * The real NEXUS-GRID dashboard (same look as the web app) in one long-lived WebView, plus a bridge the dashboard's
 * "Android apps" page uses. The bridge is origin-locked: only https://home.example.com pages get window.NexusLauncher.
 */
class DashboardWeb(private val activity: ComponentActivity, private val fileLauncher: ActivityResultLauncher<Intent>,
                   private val onControl: () -> Unit, private val onExit: () -> Unit, private val onSignedOut: () -> Unit,
                   private val askBt: () -> Unit = {}, private val onTheme: (Boolean) -> Unit = {},
                   private val onNative: (String) -> Unit = {}, private val askLocation: ((Boolean) -> Unit) -> Unit = { it(false) }) {
    private var loaded = false
    private var webInstance: WebView? = null
    private var proxy: JavaScriptReplyProxy? = null
    var fileCallback: ValueCallback<Array<Uri>>? = null

    val web: WebView by lazy { build().also { webInstance = it } }

    @SuppressLint("SetJavaScriptEnabled")
    private fun build(): WebView =
        WebView(activity).apply {
            layoutParams = ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
            settings.javaScriptEnabled = true; settings.domStorageEnabled = true; settings.mediaPlaybackRequiresUserGesture = false
            settings.allowFileAccess = false; settings.mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            settings.setGeolocationEnabled(true)
            setLayerType(android.view.View.LAYER_TYPE_HARDWARE, null)          // GPU-composited
            settings.offscreenPreRaster = true                                  // tiles ready before they scroll in = smoother flings
            runCatching { setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, true) }
            if (android.os.Build.VERSION.SDK_INT >= 35) runCatching { setRequestedFrameRate(android.view.View.REQUESTED_FRAME_RATE_CATEGORY_HIGH) }
            settings.userAgentString = settings.userAgentString + (if (BuildConfig.PLAIN) " NexusApp/" else " NexusLauncher/") + BuildConfig.VERSION_NAME
            CookieManager.getInstance().setAcceptThirdPartyCookies(this, true)
            webChromeClient = object : WebChromeClient() {
                override fun onShowFileChooser(v: WebView?, cb: ValueCallback<Array<Uri>>?, p: FileChooserParams?): Boolean {
                    fileCallback?.onReceiveValue(null); fileCallback = cb
                    return runCatching { fileLauncher.launch(p!!.createIntent()); true }.getOrElse { fileCallback = null; false }
                }
                override fun onGeolocationPermissionsShowPrompt(origin: String?, cb: GeolocationPermissions.Callback?) {
                    val o = origin?.let { Uri.parse(it) }
                    val ours = o?.scheme == "https" && o.host == Net.HOST
                    if (ours && BuildConfig.PLAIN && !com.nexusgrid.workspace.policy.DeviceLocation.permitted(activity)) askLocation { ok -> cb?.invoke(origin, ok, false) }   // the page needs it right now (check in)
                    else cb?.invoke(origin, ours && com.nexusgrid.workspace.policy.DeviceLocation.permitted(activity), false)
                }
            }
            webViewClient = object : WebViewClient() {
                override fun shouldInterceptRequest(v: android.webkit.WebView?, r: android.webkit.WebResourceRequest?) =
                    com.nexusgrid.workspace.data.Demo.intercept(r) ?: super.shouldInterceptRequest(v, r)
                private fun signInPage(u: Uri) = u.host == "sso.example.com" || u.host?.endsWith("cloudflareaccess.com") == true ||
                    (u.host == Net.HOST && (u.path ?: "").startsWith("/signin"))
                override fun onPageStarted(v: WebView?, url: String?, f: android.graphics.Bitmap?) {
                    val u = Uri.parse(url ?: return)
                    if (signInPage(u)) { v?.stopLoading(); loaded = false; onSignedOut() }    // session ended: back to the native screen + browser sign-in
                }
                override fun onPageFinished(v: WebView?, url: String?) { if (url == "about:blank") v?.clearHistory() }     // after signing out: nothing to go back to
                override fun shouldOverrideUrlLoading(v: WebView?, r: WebResourceRequest?): Boolean {
                    val u = r?.url ?: return false
                    if (!r.isForMainFrame) return false
                    if (signInPage(u)) { loaded = false; onSignedOut(); return true }
                    val h = u.host ?: return false
                    if (u.scheme == "https" && (h == Net.HOST || h.endsWith(".example.com"))) return false
                    if (Policy.state.value.kioskMode && Policy.isDeviceOwner()) return true            // kiosk: no leaving through links
                    runCatching { activity.startActivity(Intent(Intent.ACTION_VIEW, u).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
                    return true
                }
            }
            setDownloadListener { url, ua, cd, mime, _ ->
                runCatching {
                    val req = DownloadManager.Request(Uri.parse(url)).addRequestHeader("Cookie", CookieManager.getInstance().getCookie(url) ?: "").addRequestHeader("User-Agent", ua)
                        .setMimeType(mime).setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                        .apply { val n = URLUtil.guessFileName(url, cd, mime); if (android.os.Build.VERSION.SDK_INT >= 29 || !BuildConfig.PLAIN) setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, n) else setDestinationInExternalFilesDir(activity, Environment.DIRECTORY_DOWNLOADS, n) }
                    (activity.getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager).enqueue(req)
                }
            }
            if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
                WebViewCompat.addWebMessageListener(this, "NexusLauncher", setOf(Net.BASE)) { _, msg, _, isMainFrame, reply ->
                    if (!isMainFrame) return@addWebMessageListener
                    proxy = reply
                    val m = runCatching { JSONObject(msg.data ?: "") }.getOrNull() ?: return@addWebMessageListener
                    activity.lifecycleScope.launch { reply.postMessage(handle(m).toString()) }
                }
            }
        }

    /** Load the dashboard once (after the session cookies are really in the WebView). */
    fun ensureLoaded() {
        if (loaded) return
        loaded = true
        activity.lifecycleScope.launch { Net.exportToWebViewAwait(); web.loadUrl(Net.BASE + if (NativeRoutes.enabled) "/links?engine=1" else "/") }
    }

    fun reset() {
        loaded = false
        clearNavCache()
        webInstance?.let { w -> w.stopLoading(); w.loadUrl("about:blank"); w.clearHistory() }
    }

    private val bounces = ArrayDeque<Long>()
    /** The page landed on a sign-in screen. If the app's own session is still good, re-send the cookies and reload (at most twice a minute). */
    fun signInSeen(stillSignedIn: Boolean) {
        if (!stillSignedIn) return
        val now = System.currentTimeMillis()
        while (bounces.isNotEmpty() && now - bounces.first() > 60_000) bounces.removeFirst()
        bounces.addLast(now)
        if (bounces.size > 2) { bounces.clear(); Net.signOutLocal(); return }       // the browser and the app disagree: start a clean sign-in
        loaded = false; ensureLoaded()
    }

    /** Home button: back to the dashboard home without reloading the page. */
    fun goHome() = web.evaluateJavascript("if(location.pathname!=='/'){history.pushState({},'','/');dispatchEvent(new PopStateEvent('popstate'))}(document.getElementById('st-main')||window).scrollTo({top:0,behavior:'smooth'})", null)

    /** Show another dashboard page without reloading (the React router follows the URL). */
    fun navigate(path: String) = web.evaluateJavascript("history.pushState({},''," + JSONObject.quote(path) + ");dispatchEvent(new PopStateEvent('popstate'))", null)

    /** A native screen was closed: the web page goes back to where the person came from. */
    fun webBack() = web.evaluateJavascript("history.length>1?history.back():(history.replaceState({},'','/'),dispatchEvent(new PopStateEvent('popstate')))", null)

    fun back(): Boolean = if (web.canGoBack()) { web.goBack(); true } else false

    @SuppressLint("RequiresFeature")   // proxy is only ever set by the WEB_MESSAGE_LISTENER callback, so the feature is there
    fun event(name: String) { runCatching { proxy?.postMessage(JSONObject().put("event", name).toString()) } }

    private suspend fun handle(m: JSONObject): JSONObject {
        val id = m.optInt("id"); val ok = JSONObject().put("id", id).put("ok", true)
        val st = Policy.state.value
        if (BuildConfig.PLAIN && m.optString("op") in PHONE_OPS) return err(id, "Not part of the KILO-Workspace app.")
        return try {
            when (m.optString("op")) {
                "apps" -> if (!st.visible("apps_page")) err(id, "The Android apps page is not available on this device.") else ok.put("data", withContext(Dispatchers.Default) {
                    val pm = activity.packageManager
                    val apps = JSONArray()
                    AppControl.launchable(activity).mapNotNull { pkg -> runCatching { pkg to pm.getApplicationLabel(pm.getApplicationInfo(pkg, 0)).toString() }.getOrNull() }
                        .sortedBy { it.second.lowercase() }.forEach { (pkg, label) ->
                            val state = st.appState(pkg)
                            apps.put(JSONObject().put("pkg", pkg).put("label", label).put("state", state).put("icon", if (state == "hide") "" else AppControl.iconDataUrl(activity, pkg)))
                        }
                    val req = JSONArray(); st.required.forEach { r -> req.put(JSONObject().put("pkg", r.pkg).put("name", r.name).put("url", r.url).put("installed", AppControl.installed(activity, r.pkg))) }
                    JSONObject().put("apps", apps).put("required", req)
                })
                "open" -> if (!st.canChange("apps_page")) err(id, "Apps can only be viewed on this device.") else AppControl.open(activity, m.optString("pkg"), st)?.let { err(id, it) } ?: ok
                "details" -> {
                    if (!st.canChange("phone_settings")) err(id, "Not allowed on this device.")
                    else { activity.startActivity(Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + m.optString("pkg"))).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); ok }
                }
                "control" -> { onControl(); ok }
                "routes" -> ok.put("data", JSONObject().put("patterns", JSONArray(NativeRoutes.patterns())).put("enabled", NativeRoutes.enabled))
                "native" -> { val path = m.optString("path"); if (NativeRoutes.find(path) != null) { onNative(path); ok } else err(id, "No native screen") }
                "native-toggle" -> { NativeRoutes.enabled = m.optBoolean("on", true); if (!NativeRoutes.enabled) navigate("/"); ok.put("data", JSONObject().put("enabled", NativeRoutes.enabled)) }
                "qs" -> ok.put("data", QuickActions.state(activity))
                "qs-do" -> QuickActions.toggle(activity, m.optString("key"), askBt)?.let { err(id, it) } ?: ok.put("data", QuickActions.state(activity))
                "qs-set" -> QuickActions.set(activity, m.optString("key"), m.optDouble("value", .5))?.let { err(id, it) } ?: ok
                "media" -> { QuickActions.media(activity, m.optString("action")); ok }
                "display" -> {
                    RefreshRate.apply(activity, m.optString("mode", "auto"))
                    activity.window.decorView.postDelayed({ event("display-changed") }, 500)
                    ok.put("data", JSONObject().put("hz", RefreshRate.current(activity).toDouble()).put("modes", JSONArray(RefreshRate.modes(activity).map { it.toDouble() })))
                }
                "theme" -> { DashTheme.update(m.optJSONObject("theme") ?: JSONObject()); onTheme(m.optJSONObject("theme")?.optString("mode") == "dark"); ok }
                "exit" -> { onExit(); ok }
                "res" -> { WebCall.done(m.optString("rid"), m.optJSONObject("data")); ok }          // answer to a native console's WebCall
                "saveFile" -> withContext(Dispatchers.IO) { Downloads.save(activity, m.optString("name"), m.optString("mime"), m.optString("data")) }?.let { err(id, it) } ?: ok
                "install" -> if (!st.canChange("app_requests")) err(id, "Not allowed on this device.") else { AppControl.install(activity, m.optString("pkg"), m.optString("url")); ok }
                "uninstall" -> if (!st.canChange("app_requests")) err(id, "Not allowed on this device.") else { AppControl.uninstall(activity, m.optString("pkg")); ok }
                "info" -> ok.put("data", JSONObject().put("deviceId", if (BuildConfig.PLAIN) "" else Policy.deviceId).put("model", "${android.os.Build.MANUFACTURER} ${android.os.Build.MODEL}")
                    .put("version", BuildConfig.VERSION_NAME).put("deviceOwner", Policy.isDeviceOwner()).put("kiosk", st.kioskMode && Policy.isDeviceOwner())
                    .put("tracking", st.trackLocation).put("locationAllowed", com.nexusgrid.workspace.policy.DeviceLocation.permitted(activity)).put("label", st.label)
                    .put("headwind", BuildConfig.HMDM).put("plain", BuildConfig.PLAIN).put("controls", JSONObject(st.controls)).put("native", NativeRoutes.enabled)
                    .put("nativeCount", NativeRoutes.all.size))
                else -> err(id, "Unknown request")
            }
        } catch (e: Exception) { err(id, e.message ?: "Failed") }
    }

    /** What only the launcher does: other apps, the phone's switches, leaving the launcher. */
    private val PHONE_OPS = setOf("apps", "open", "details", "control", "qs", "qs-do", "qs-set", "media", "exit", "install", "uninstall")

    private fun err(id: Int, msg: String) = JSONObject().put("id", id).put("ok", false).put("error", msg)
}

@Composable
fun DashboardView(d: DashboardWeb, shown: Boolean = true) {
    // Hidden = 1 px and fully transparent: it keeps running (shared logic, bridge answers) but draws nothing on screen.
    AndroidView(factory = { (d.web.parent as? ViewGroup)?.removeView(d.web); d.web },
        modifier = if (shown) Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background).windowInsetsPadding(WindowInsets.safeDrawing)
                   else Modifier.size(1.dp).alpha(0f))
    androidx.compose.runtime.LaunchedEffect(Unit) { d.ensureLoaded() }
}

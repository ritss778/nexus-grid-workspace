package com.nexusgrid.workspace

import android.Manifest
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.webkit.WebChromeClient
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.Alignment
import androidx.compose.ui.unit.dp
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.rounded.Lock
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import com.nexusgrid.workspace.data.Auth
import com.nexusgrid.workspace.data.Handoff
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.launcher.AppDrawer
import com.nexusgrid.workspace.launcher.Apps
import com.nexusgrid.workspace.launcher.HomeScreen
import com.nexusgrid.workspace.policy.DeviceLocation
import com.nexusgrid.workspace.policy.LocationTracker
import com.nexusgrid.workspace.policy.Policy
import com.nexusgrid.workspace.ui.ControlCenter
import com.nexusgrid.workspace.ui.DashTheme
import com.nexusgrid.workspace.ui.RefreshRate
import com.nexusgrid.workspace.ui.DashboardView
import com.nexusgrid.workspace.ui.DashboardWeb
import com.nexusgrid.workspace.ui.ExitLauncherDialog
import com.nexusgrid.workspace.ui.NexusTheme
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

class MainActivity : ComponentActivity() {
    private var drawer by mutableStateOf(false)
    private var control by mutableStateOf(false)
    private var exitDialog by mutableStateOf(false)
    private var nativePath by mutableStateOf<String?>("/")           // the native page on screen (the app is native-only since 2.27.0)
    private var webShown by mutableStateOf(false)                    // true only while a web-only tool is open (Office editor, remote desktop…)
    private val stack = ArrayDeque<String>()                         // native back stack (the hidden web engine never navigates)
    private val nav = object : com.nexusgrid.workspace.ui.NativeNav {
        override fun back() {
            if (webShown) { hideWeb(); return }
            nativePath = stack.removeLastOrNull() ?: "/"
        }
        override fun open(path: String) {
            if (com.nexusgrid.workspace.ui.NativeRoutes.find(path) != null) {
                nativePath?.let { if (it != path) { stack.addLast(it); while (stack.size > 40) stack.removeFirst() } }
                nativePath = path
            } else web(path)
        }
        override fun js(script: String, result: (String?) -> Unit) { dash.web.evaluateJavascript(script) { result(it) } }
        /** The few tools that are web apps by nature (Office editor, remote desktop, music player, spreadsheet import): shown full screen
         *  on demand, closed with Back. Everything else is native. */
        override fun web(path: String) { webShown = true; dash.navigate(path + (if ('?' in path) "&" else "?") + "web=1") }
    }
    /** Close a web-only tool and park the hidden engine on a light page again (nothing heavy keeps running unseen). */
    private fun hideWeb() { webShown = false; dash.navigate("/links?engine=1") }
    private lateinit var dash: DashboardWeb

    private val files = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { r ->
        dash.fileCallback?.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(r.resultCode, r.data)); dash.fileCallback = null
    }
    private var webLocation: ((Boolean) -> Unit)? = null
    private val webLocationAsk = registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { webLocation?.invoke(DeviceLocation.permitted(this)); webLocation = null }
    private val btPerm = registerForActivityResult(ActivityResultContracts.RequestPermission()) { }
    private val notifPerm = registerForActivityResult(ActivityResultContracts.RequestPermission()) { LocationTracker.apply(this) }
    private var notifAsked = false
    private var batteryAsk by mutableStateOf(false)
    private val notifyPerm = registerForActivityResult(ActivityResultContracts.RequestPermission()) { ok -> if (ok) { com.nexusgrid.workspace.notify.NotifyService.apply(this); askBattery() } }

    /** Calls and messages on this phone: the notification permission (asked once), a token for this phone, and the battery exception. */
    private suspend fun askNotify(username: String) {
        val p = getSharedPreferences("nexus_notify_state", 0); val n = com.nexusgrid.workspace.notify.NotifyService
        n.register(applicationContext, username)
        if (!n.allowed(this) && !p.getBoolean("asked", false)) { p.edit().putBoolean("asked", true).apply(); if (Build.VERSION.SDK_INT >= 33) notifyPerm.launch(Manifest.permission.POST_NOTIFICATIONS) }
        else if (n.allowed(this)) askBattery()
    }
    private fun askBattery() {
        val p = getSharedPreferences("nexus_notify_state", 0)
        if (!com.nexusgrid.workspace.notify.NotifyService.unrestricted(this) && !p.getBoolean("battery", false)) { p.edit().putBoolean("battery", true).apply(); batteryAsk = true }
    }

    /** Opened from a notification: the page it is about. Only pages of the dashboard; answering a call goes through AnswerActivity. */
    private fun handleOpen(intent: Intent?) {
        if (intent?.action == Intent.ACTION_MAIN && intent.component?.className?.endsWith(".KiloStoreIcon") == true) { webShown = false; stack.clear(); nav.open("/store"); return }
        if (intent?.action != "nexus.open") return
        val path = intent.getStringExtra("path").orEmpty(); intent.action = null
        if (!path.startsWith("/") || path.startsWith("//") || path.contains("answer=")) return
        webShown = false; stack.clear(); nav.open(path)
    }
    private fun statusBarsFor(dark: Boolean) = androidx.core.view.WindowCompat.getInsetsController(window, window.decorView).run {
        isAppearanceLightStatusBars = !dark; isAppearanceLightNavigationBars = !dark
    }
    private val bgLocation = registerForActivityResult(ActivityResultContracts.RequestPermission()) { lifecycleScope.launch { Policy.sync(DeviceLocation.current(this@MainActivity)) } }
    private val fgLocation = registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { r ->
        if (r.values.any { it } && Build.VERSION.SDK_INT >= 29 && !DeviceLocation.backgroundPermitted(this)) bgLocation.launch(Manifest.permission.ACCESS_BACKGROUND_LOCATION)
        else lifecycleScope.launch { Policy.sync(DeviceLocation.current(this@MainActivity)) }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        com.nexusgrid.workspace.ui.kit.PageClose.home = { if (webShown) hideWeb(); stack.clear(); nativePath = "/" }   // the page header's ✕ (web: Close → Home)
        super.onCreate(savedInstanceState)
        if (Failsafe.safeMode(this)) { Failsafe.showSafeScreen(this) { recreate() }; return }
        enableEdgeToEdge()
        dash = DashboardWeb(this, files, onControl = { control = true }, onExit = { exitDialog = true },
            onSignedOut = { lifecycleScope.launch { dash.signInSeen(Net.refreshMe() != null) } },
            askBt = { if (Build.VERSION.SDK_INT >= 31) btPerm.launch(Manifest.permission.BLUETOOTH_CONNECT) },
            onTheme = { dark -> statusBarsFor(dark) },
            onNative = { path -> if (webShown) { hideWeb(); nav.open(path) } },
            askLocation = { done -> webLocation?.invoke(false); webLocation = done; webLocationAsk.launch(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)) })   // a web-only tool linked to a native page
        RefreshRate.apply(this)
        statusBarsFor(DashTheme.palette.value.dark)
        handleSignIn(intent)
        handleShare(intent)
        if (savedInstanceState == null) handleOpen(intent)
        if (!BuildConfig.PLAIN) Apps.watch(this) { lifecycleScope.launch { Apps.load(this@MainActivity); dash.event("apps-changed") } }
        if (!BuildConfig.PLAIN) lifecycleScope.launch { Apps.load(this@MainActivity) }
        // session + policy (+ location when IT turned it on): now, then every 5 minutes while NEXUS-GRID is on screen
        lifecycleScope.launch {
            repeatOnLifecycle(Lifecycle.State.STARTED) {
                while (true) {
                    Net.refreshMe(); launch { com.nexusgrid.workspace.data.Updater.check(applicationContext) }
                    (Net.auth.value as? Auth.SignedIn)?.me?.let { askNotify(it.username) }
                    if (BuildConfig.PLAIN) { delay(5 * 60_000L); continue }
                    shareTarget(false)          // the Google console it led to is gone (19 Dec 2026)
                    val s = Policy.state.value
                    if (s.trackLocation) DeviceLocation.autoGrant(this@MainActivity)
                    Policy.sync(if (s.trackLocation && !LocationTracker.running) DeviceLocation.current(this@MainActivity) else null)
                    if (Policy.state.value.trackLocation && !LocationTracker.hasNotificationPermission(this@MainActivity) && Build.VERSION.SDK_INT >= 33 && !notifAsked) {
                        notifAsked = true; notifPerm.launch(Manifest.permission.POST_NOTIFICATIONS)
                    }
                    Policy.applyKiosk(this@MainActivity)
                    Policy.state.value.let { DeviceLocation.schedule(this@MainActivity, it.trackLocation, it.locationInterval) }
                    delay(5 * 60_000L)
                }
            }
        }
        setContent {
            NexusTheme {
                val auth by Net.auth.collectAsState()
                val pol by Policy.state.collectAsState()
                var pinDialog by remember { mutableStateOf(false) }
                var askLocation by remember { mutableStateOf(false) }
                LaunchedEffect(pol.trackLocation) { if (pol.trackLocation && !DeviceLocation.permitted(this@MainActivity)) askLocation = true }
                LaunchedEffect(auth) { if (auth !is Auth.SignedIn) dash.reset() }
                // the launcher never closes; the normal app does, with Back on Home
                BackHandler(enabled = !BuildConfig.PLAIN || (auth is Auth.SignedIn && (webShown || (nativePath ?: "/") != "/"))) {
                    when { drawer -> drawer = false; webShown -> hideWeb(); !com.nexusgrid.workspace.ui.NativeRoutes.enabled -> dash.back(); auth is Auth.SignedIn -> nav.back(); else -> Unit }
                }
                Box(Modifier.fillMaxSize()) {
                    if (auth is Auth.SignedIn) {
                        // the web dashboard runs invisibly as a logic engine (menu, console rules, settings shared with the website);
                        // it is drawn only while a web-only tool is open
                        // safety switch "Native screens Off" (Control Centre → This phone): the full web dashboard as before
                        val web = webShown || !com.nexusgrid.workspace.ui.NativeRoutes.enabled
                        DashboardView(dash, shown = web)
                        if (!web) com.nexusgrid.workspace.ui.NativeHost(nativePath ?: "/", nav)
                    } else if (BuildConfig.PLAIN) com.nexusgrid.workspace.ui.PlainSignIn(auth is Auth.Unknown) { Handoff.start(this@MainActivity) }
                    else {
                        Box(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.surface.copy(alpha = 0.55f))) {
                            HomeScreen(onNexus = { Handoff.start(this@MainActivity) }, onControl = { control = true }, onDrawer = { drawer = true },
                                onKioskExit = { pinDialog = true }, onExit = { exitDialog = true })
                        }
                    }
                    if (auth is Auth.SignedIn && (BuildConfig.PLAIN || !Policy.isDeviceOwner())) com.nexusgrid.workspace.ui.UpdateCard(Modifier.align(Alignment.BottomCenter).navigationBarsPadding().padding(bottom = 64.dp))
                    if (drawer) AppDrawer(onClose = { drawer = false })
                    LaunchedEffect(com.nexusgrid.workspace.ui.ChromeState.controlAsk) { if (com.nexusgrid.workspace.ui.ChromeState.controlAsk > 0) control = true }
                    if (control) ControlCenter(onDismiss = { control = false }, onExit = { control = false; exitDialog = true })
                    if (exitDialog) ExitLauncherDialog(onDismiss = { exitDialog = false })
                    // Google-managed kiosk with a PIN: a small lock button; the right PIN opens the network settings (works with no network)
                    if (!pinDialog && remember(pol) { Policy.hasManagedPin() && Policy.googleKiosk() }) Box(Modifier.fillMaxSize().padding(start = 10.dp, bottom = 90.dp), Alignment.BottomStart) {
                        androidx.compose.material3.SmallFloatingActionButton(onClick = { pinDialog = true }, containerColor = MaterialTheme.colorScheme.surface.copy(alpha = .85f)) {
                            Icon(androidx.compose.material.icons.Icons.Rounded.Lock, "Network settings (PIN)") } }
                    if (pinDialog) PinDialog(onDismiss = { pinDialog = false }, onOk = { Policy.exitKiosk(this@MainActivity); pinDialog = false })
                    if (batteryAsk) AlertDialog(onDismissRequest = { batteryAsk = false }, title = { Text("So that every call rings") },
                        text = { Text("A sleeping phone cuts off apps to save battery, and calls would arrive late. Allow KILO-Workspace to stay connected; it uses very little battery.") },
                        confirmButton = { TextButton(onClick = { batteryAsk = false; runCatching { startActivity(Intent(android.provider.Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, android.net.Uri.parse("package:$packageName"))) } }) { Text("Continue") } },
                        dismissButton = { TextButton(onClick = { batteryAsk = false }) { Text("Not now") } })
                    if (askLocation) AlertDialog(onDismissRequest = { askLocation = false },
                        title = { Text("Location sharing") },
                        text = { Text("Your IT team turned on location sharing for this device. KILO-Workspace will send this device's location to the company dashboard about every ${pol.locationInterval} minutes, also when NEXUS-GRID is not open. On the next screen choose \"Allow\", then \"Allow all the time\".") },
                        confirmButton = { TextButton(onClick = { askLocation = false; fgLocation.launch(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)) }) { Text("Continue") } },
                        dismissButton = { TextButton(onClick = { askLocation = false }) { Text("Not now") } })
                }
            }
        }
    }

    private fun handleSignIn(intent: Intent?) {
        if (Handoff.handle(intent?.data)) {
            dash.reset()
            lifecycleScope.launch { Net.refreshMe(); Policy.sync() }
        }
    }

    override fun onStart() { super.onStart(); com.nexusgrid.workspace.data.Updater.visible = true }
    override fun onStop() { super.onStop(); if (!isChangingConfigurations) com.nexusgrid.workspace.data.Updater.left(applicationContext) }
    override fun onResume() { super.onResume(); RefreshRate.apply(this); if (!BuildConfig.PLAIN) com.nexusgrid.workspace.remote.LinkService.apply(this) }

    /** An app shared from the Play Store ("Add to company devices"): open the native add screen with its link. */
    private fun handleShare(intent: Intent?) {
        if (BuildConfig.PLAIN || intent?.action != Intent.ACTION_SEND) return
        val text = intent.getStringExtra(Intent.EXTRA_TEXT) ?: return
        val link = Regex("""https?://play\.google\.com/store/apps/details\?[^\s]*id=[A-Za-z0-9_.]+[^\s]*|market://details\?id=[A-Za-z0-9_.]+""").find(text)?.value ?: return
        webShown = false; nav.open("/mdm/add-app?link=" + android.net.Uri.encode(link))
    }

    /** Hides "Add to company devices" in the share menu again on phones where an older version showed it. */
    private fun shareTarget(on: Boolean) {
        val c = android.content.ComponentName(this, "$packageName.AddToCompanyDevices")
        val want = if (on) android.content.pm.PackageManager.COMPONENT_ENABLED_STATE_ENABLED else android.content.pm.PackageManager.COMPONENT_ENABLED_STATE_DISABLED
        if (packageManager.getComponentEnabledSetting(c) != want) runCatching { packageManager.setComponentEnabledSetting(c, want, android.content.pm.PackageManager.DONT_KILL_APP) }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        if (!::dash.isInitialized) return                                                  // the safe screen is showing
        handleSignIn(intent)
        handleShare(intent)
        handleOpen(intent)
        if (intent.action == Intent.ACTION_MAIN && !BuildConfig.PLAIN) {                 // Home button: back to the dashboard home
            drawer = false; control = false
            // straight to Home: the native one when it exists (the web page may already be on "/", so it would not ask again)
            webShown = false; stack.clear(); nativePath = "/"
        }
    }
}

@Composable
private fun PinDialog(onDismiss: () -> Unit, onOk: () -> Unit) {
    var pin by remember { mutableStateOf("") }; var bad by remember { mutableStateOf(false) }
    AlertDialog(onDismissRequest = onDismiss, title = { Text(if (Policy.isDeviceOwner()) "Exit kiosk mode" else "Network settings") },
        text = { OutlinedTextField(pin, { pin = it; bad = false }, singleLine = true, label = { Text("Admin PIN") }, isError = bad, visualTransformation = PasswordVisualTransformation(),
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.NumberPassword)) },
        confirmButton = { val scope = rememberCoroutineScope(); TextButton(onClick = { scope.launch { if (kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.Default) { Policy.checkPin(pin) }) onOk() else bad = true } }) { Text("Unlock") } },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } })
}

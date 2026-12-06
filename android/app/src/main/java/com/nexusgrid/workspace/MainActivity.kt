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
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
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
    private var nativePath by mutableStateOf<String?>(null)          // a dashboard page shown natively (null = the web dashboard)
    private val nav = object : com.nexusgrid.workspace.ui.NativeNav {
        override fun back() {
            // Home is the root: back there must not step through the web history (that reopened earlier pages, natively, at random)
            if (nativePath?.substringBefore('?')?.trimEnd('/')?.ifEmpty { "/" } == "/") return
            nativePath = null; dash.webBack()
        }
        override fun open(path: String) {
            if (com.nexusgrid.workspace.ui.NativeRoutes.find(path) != null) nativePath = path else nativePath = null
            dash.navigate(path)
        }
        override fun js(script: String, result: (String?) -> Unit) { dash.web.evaluateJavascript(script) { result(it) } }
        override fun web(path: String) { nativePath = null; dash.navigate(path + (if ('?' in path) "&" else "?") + "web=1") }
    }
    private lateinit var dash: DashboardWeb

    private val files = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { r ->
        dash.fileCallback?.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(r.resultCode, r.data)); dash.fileCallback = null
    }
    private val btPerm = registerForActivityResult(ActivityResultContracts.RequestPermission()) { }
    private fun statusBarsFor(dark: Boolean) = androidx.core.view.WindowCompat.getInsetsController(window, window.decorView).run {
        isAppearanceLightStatusBars = !dark; isAppearanceLightNavigationBars = !dark
    }
    private val bgLocation = registerForActivityResult(ActivityResultContracts.RequestPermission()) { lifecycleScope.launch { Policy.sync(DeviceLocation.current(this@MainActivity)) } }
    private val fgLocation = registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { r ->
        if (r.values.any { it } && Build.VERSION.SDK_INT >= 29 && !DeviceLocation.backgroundPermitted(this)) bgLocation.launch(Manifest.permission.ACCESS_BACKGROUND_LOCATION)
        else lifecycleScope.launch { Policy.sync(DeviceLocation.current(this@MainActivity)) }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (Failsafe.safeMode(this)) { Failsafe.showSafeScreen(this) { recreate() }; return }
        enableEdgeToEdge()
        dash = DashboardWeb(this, files, onControl = { control = true }, onExit = { exitDialog = true },
            onSignedOut = { lifecycleScope.launch { dash.signInSeen(Net.refreshMe() != null) } },
            askBt = { if (Build.VERSION.SDK_INT >= 31) btPerm.launch(Manifest.permission.BLUETOOTH_CONNECT) },
            onTheme = { dark -> statusBarsFor(dark) },
            onNative = { path -> nativePath = path })
        RefreshRate.apply(this)
        statusBarsFor(DashTheme.palette.value.dark)
        handleSignIn(intent)
        Apps.watch(this) { lifecycleScope.launch { Apps.load(this@MainActivity); dash.event("apps-changed") } }
        lifecycleScope.launch { Apps.load(this@MainActivity) }
        // session + policy (+ location when IT turned it on): now, then every 5 minutes while NEXUS-GRID is on screen
        lifecycleScope.launch {
            repeatOnLifecycle(Lifecycle.State.STARTED) {
                while (true) {
                    Net.refreshMe()
                    val s = Policy.state.value
                    if (s.trackLocation) DeviceLocation.autoGrant(this@MainActivity)
                    Policy.sync(if (s.trackLocation) DeviceLocation.current(this@MainActivity) else null)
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
                BackHandler(enabled = true) {
                    when { drawer -> drawer = false; nativePath != null -> nav.back(); auth is Auth.SignedIn -> dash.back(); else -> Unit }
                }
                Box(Modifier.fillMaxSize()) {
                    if (auth is Auth.SignedIn) {
                        DashboardView(dash)                                     // the real dashboard, same as the web app
                        com.nexusgrid.workspace.ui.NativeHost(nativePath, nav)   // pages already migrated to native, on top
                    } else {
                        Box(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.surface.copy(alpha = 0.55f))) {
                            HomeScreen(onNexus = { Handoff.start(this@MainActivity) }, onControl = { control = true }, onDrawer = { drawer = true },
                                onKioskExit = { pinDialog = true }, onExit = { exitDialog = true })
                        }
                    }
                    if (drawer) AppDrawer(onClose = { drawer = false })
                    if (control) ControlCenter(onDismiss = { control = false }, onExit = { control = false; exitDialog = true })
                    if (exitDialog) ExitLauncherDialog(onDismiss = { exitDialog = false })
                    if (pinDialog) PinDialog(onDismiss = { pinDialog = false }, onOk = { Policy.exitKiosk(this@MainActivity); pinDialog = false })
                    if (askLocation) AlertDialog(onDismissRequest = { askLocation = false },
                        title = { Text("Location sharing") },
                        text = { Text("Your IT team turned on location sharing for this device. NEXUS-GRID will send this device's location to the company dashboard about every ${pol.locationInterval} minutes, also when NEXUS-GRID is not open. On the next screen choose \"Allow\", then \"Allow all the time\".") },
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

    override fun onResume() { super.onResume(); RefreshRate.apply(this) }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handleSignIn(intent)
        if (intent.action == Intent.ACTION_MAIN) {                 // Home button: back to the dashboard home
            drawer = false; control = false
            // straight to Home: the native one when it exists (the web page may already be on "/", so it would not ask again)
            nativePath = if (com.nexusgrid.workspace.ui.NativeRoutes.find("/") != null) "/" else null
            if (Net.auth.value is Auth.SignedIn) dash.goHome()
        }
    }
}

@Composable
private fun PinDialog(onDismiss: () -> Unit, onOk: () -> Unit) {
    var pin by remember { mutableStateOf("") }; var bad by remember { mutableStateOf(false) }
    AlertDialog(onDismissRequest = onDismiss, title = { Text("Exit kiosk mode") },
        text = { OutlinedTextField(pin, { pin = it; bad = false }, singleLine = true, label = { Text("Admin PIN") }, isError = bad, visualTransformation = PasswordVisualTransformation(),
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.NumberPassword)) },
        confirmButton = { TextButton(onClick = { if (Policy.checkPin(pin)) onOk() else bad = true }) { Text("Unlock") } },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } })
}

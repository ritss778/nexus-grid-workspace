package com.nexusgrid.workspace.ui

import android.Manifest
import android.app.NotificationManager
import android.app.admin.DevicePolicyManager
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.hardware.camera2.CameraManager
import android.location.LocationManager
import android.media.AudioManager
import android.net.Uri
import android.net.wifi.WifiManager
import android.os.BatteryManager
import android.os.Build
import android.os.PowerManager
import android.os.SystemClock
import android.provider.Settings
import android.view.KeyEvent
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.*
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.gestures.detectVerticalDragGestures
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ExitToApp
import androidx.compose.material.icons.automirrored.outlined.VolumeUp
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import com.nexusgrid.workspace.policy.NexusDeviceAdminReceiver
import com.nexusgrid.workspace.policy.Policy
import kotlinx.coroutines.delay
import java.time.LocalDate
import java.time.LocalTime
import java.time.format.DateTimeFormatter

/** Live state of the phone, refreshed every second while the panel is open. */
private data class Sys(
    val wifi: Boolean = false, val bt: Boolean = false, val dnd: Boolean = false, val location: Boolean = false, val saver: Boolean = false,
    val airplane: Boolean = false, val rotate: Boolean = false, val battery: Int = 0, val charging: Boolean = false, val brightness: Float = .5f,
    val volume: Float = .5f, val musicActive: Boolean = false,
)

private fun read(ctx: Context): Sys {
    val cr = ctx.contentResolver
    val audio = ctx.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    val bm = ctx.getSystemService(Context.BATTERY_SERVICE) as BatteryManager
    val bt = runCatching { if (Build.VERSION.SDK_INT >= 31 && ContextCompat.checkSelfPermission(ctx, Manifest.permission.BLUETOOTH_CONNECT) != PackageManager.PERMISSION_GRANTED) false
        else (ctx.getSystemService(Context.BLUETOOTH_SERVICE) as BluetoothManager).adapter?.isEnabled == true }.getOrDefault(false)
    return Sys(
        wifi = runCatching { (ctx.applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager).isWifiEnabled }.getOrDefault(false),
        bt = bt,
        dnd = (ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager).currentInterruptionFilter > NotificationManager.INTERRUPTION_FILTER_ALL,
        location = runCatching { if (Build.VERSION.SDK_INT >= 28) (ctx.getSystemService(Context.LOCATION_SERVICE) as LocationManager).isLocationEnabled else true }.getOrDefault(false),
        saver = (ctx.getSystemService(Context.POWER_SERVICE) as PowerManager).isPowerSaveMode,
        airplane = Settings.Global.getInt(cr, Settings.Global.AIRPLANE_MODE_ON, 0) == 1,
        rotate = Settings.System.getInt(cr, Settings.System.ACCELEROMETER_ROTATION, 1) == 1,
        battery = bm.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY),
        charging = bm.isCharging,
        brightness = Settings.System.getInt(cr, Settings.System.SCREEN_BRIGHTNESS, 128) / 255f,
        volume = audio.getStreamVolume(AudioManager.STREAM_MUSIC).toFloat() / audio.getStreamMaxVolume(AudioManager.STREAM_MUSIC).coerceAtLeast(1),
        musicActive = audio.isMusicActive,
    )
}

/**
 * NEXUS-GRID quick settings: the launcher's own Material 3 Expressive control centre (pull down on the home screen, or the tune button).
 * It shows only what the device policy allows, so the phone's own quick settings can be blocked (Device Owner) without losing the basics.
 * Tap = toggle (or the system panel when Android does not let apps switch it), long-press = that feature's settings.
 */
@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
fun ControlCenter(onDismiss: () -> Unit, onExit: () -> Unit) {
    val ctx = LocalContext.current
    val pol by Policy.state.collectAsState()
    var sys by remember { mutableStateOf(read(ctx)) }
    var torch by remember { mutableStateOf(false) }
    var visible by remember { mutableStateOf(false) }
    var about by remember { mutableStateOf(false) }
    val canWrite = Settings.System.canWrite(ctx)
    val audio = remember { ctx.getSystemService(Context.AUDIO_SERVICE) as AudioManager }
    val cam = remember { ctx.getSystemService(Context.CAMERA_SERVICE) as CameraManager }
    val nm = remember { ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager }
    val dpm = remember { ctx.getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager }
    val admin = remember { ComponentName(ctx, NexusDeviceAdminReceiver::class.java) }
    val btPerm = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { sys = read(ctx) }
    LaunchedEffect(Unit) { visible = true; while (true) { sys = read(ctx); delay(1000) } }
    val close = { visible = false; onDismiss() }
    BackHandler { close() }

    fun open(action: String, data: Uri? = null) = runCatching { ctx.startActivity(Intent(action, data).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
    fun needWrite() = open(Settings.ACTION_MANAGE_WRITE_SETTINGS, Uri.parse("package:${ctx.packageName}"))
    fun media(code: Int) { val t = SystemClock.uptimeMillis(); audio.dispatchMediaKeyEvent(KeyEvent(t, t, KeyEvent.ACTION_DOWN, code, 0)); audio.dispatchMediaKeyEvent(KeyEvent(t, t, KeyEvent.ACTION_UP, code, 0)) }

    Box(Modifier.fillMaxSize()) {
        // scrim: tap to close
        Box(Modifier.fillMaxSize().background(Color.Black.copy(alpha = .45f)).clickable(interactionSource = remember { MutableInteractionSource() }, indication = null) { close() })
        AnimatedVisibility(visible, enter = slideInVertically(MaterialTheme.motionScheme.defaultSpatialSpec()) { -it } + fadeIn(), exit = slideOutVertically { -it } + fadeOut()) {
            Surface(
                Modifier.fillMaxWidth().pointerInput(Unit) { detectVerticalDragGestures { _, dy -> if (dy < -40) close() } },
                shape = RoundedCornerShape(bottomStart = 40.dp, bottomEnd = 40.dp), color = MaterialTheme.colorScheme.surfaceContainer, tonalElevation = 6.dp,
            ) {
                Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.TopCenter) {
                Column(Modifier.widthIn(max = 600.dp).fillMaxWidth().statusBarsPadding().navigationBarsPadding().verticalScroll(rememberScrollState()).padding(horizontal = 18.dp, vertical = 12.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
                    // header: time, date, battery, about, settings, exit
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) {
                            Text(LocalTime.now().format(DateTimeFormatter.ofPattern("HH:mm")), fontSize = 40.sp, fontWeight = FontWeight.Medium)
                            Text("${LocalDate.now().format(DateTimeFormatter.ofPattern("EEE, d MMM"))}  ·  ${sys.battery}%${if (sys.charging) " charging" else ""}", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                        FilledTonalIconButton(onClick = { about = true }, modifier = Modifier.size(48.dp)) { Icon(Icons.Outlined.Info, "About and licences") }
                        if (pol.allows("allow_settings")) FilledTonalIconButton(onClick = { open(Settings.ACTION_SETTINGS) }, modifier = Modifier.size(48.dp)) { Icon(Icons.Outlined.Settings, "Settings") }
                        FilledTonalIconButton(onClick = { close(); onExit() }, modifier = Modifier.size(48.dp)) { Icon(Icons.AutoMirrored.Outlined.ExitToApp, "Exit launcher") }
                    }
                    // brightness
                    if (pol.allows("allow_brightness")) BigSlider(Icons.Outlined.LightMode, sys.brightness) { v ->
                        if (!canWrite) needWrite() else {
                            Settings.System.putInt(ctx.contentResolver, Settings.System.SCREEN_BRIGHTNESS_MODE, Settings.System.SCREEN_BRIGHTNESS_MODE_MANUAL)
                            Settings.System.putInt(ctx.contentResolver, Settings.System.SCREEN_BRIGHTNESS, (v * 255).toInt().coerceIn(8, 255)); sys = sys.copy(brightness = v)
                        }
                    }
                    // large tiles: Internet + Bluetooth
                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        if (pol.allows("allow_wifi")) BigTile(Icons.Outlined.Wifi, "Internet", if (sys.airplane) "Aeroplane mode" else if (sys.wifi) "Wi-Fi on" else "Wi-Fi off", sys.wifi, Modifier.weight(1f),
                            onLong = { open(Settings.ACTION_WIFI_SETTINGS) }) { open(if (Build.VERSION.SDK_INT >= 29) Settings.Panel.ACTION_INTERNET_CONNECTIVITY else Settings.ACTION_WIFI_SETTINGS) }
                        if (pol.allows("allow_bluetooth")) BigTile(Icons.Outlined.Bluetooth, "Bluetooth", if (sys.bt) "On" else "Off", sys.bt, Modifier.weight(1f),
                            onLong = { open(Settings.ACTION_BLUETOOTH_SETTINGS) }) {
                            if (Build.VERSION.SDK_INT >= 31 && ContextCompat.checkSelfPermission(ctx, Manifest.permission.BLUETOOTH_CONNECT) != PackageManager.PERMISSION_GRANTED) btPerm.launch(Manifest.permission.BLUETOOTH_CONNECT)
                            else if (!sys.bt) open(BluetoothAdapter.ACTION_REQUEST_ENABLE) else open(Settings.ACTION_BLUETOOTH_SETTINGS)
                        }
                    }
                    // round tiles
                    @OptIn(ExperimentalLayoutApi::class)
                    FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceEvenly, verticalArrangement = Arrangement.spacedBy(12.dp), maxItemsInEachRow = 4) {
                        if (pol.allows("allow_flashlight")) RoundTile(Icons.Outlined.FlashlightOn, "Torch", torch) { runCatching { cam.setTorchMode(cam.cameraIdList.first { cam.getCameraCharacteristics(it).get(android.hardware.camera2.CameraCharacteristics.FLASH_INFO_AVAILABLE) == true }, !torch); torch = !torch } }
                        if (pol.allows("allow_rotation")) RoundTile(Icons.Outlined.ScreenRotation, "Auto-rotate", sys.rotate, onLong = { open(Settings.ACTION_DISPLAY_SETTINGS) }) {
                            if (!canWrite) needWrite() else Settings.System.putInt(ctx.contentResolver, Settings.System.ACCELEROMETER_ROTATION, if (sys.rotate) 0 else 1)
                        }
                        RoundTile(Icons.Outlined.DoNotDisturbOn, "Do not disturb", sys.dnd, onLong = { open(Settings.ACTION_ZEN_MODE_PRIORITY_SETTINGS) }) {
                            if (nm.isNotificationPolicyAccessGranted) nm.setInterruptionFilter(if (sys.dnd) NotificationManager.INTERRUPTION_FILTER_ALL else NotificationManager.INTERRUPTION_FILTER_PRIORITY)
                            else open(Settings.ACTION_NOTIFICATION_POLICY_ACCESS_SETTINGS)
                        }
                        if (pol.allows("allow_location")) RoundTile(Icons.Outlined.LocationOn, "Location", sys.location) { open(Settings.ACTION_LOCATION_SOURCE_SETTINGS) }
                        RoundTile(Icons.Outlined.BatterySaver, "Battery saver", sys.saver) { open(Settings.ACTION_BATTERY_SAVER_SETTINGS) }
                        RoundTile(Icons.Outlined.AirplanemodeActive, "Aeroplane", sys.airplane) { open(Settings.ACTION_AIRPLANE_MODE_SETTINGS) }
                        if (pol.allows("allow_hotspot")) RoundTile(Icons.Outlined.WifiTethering, "Hotspot", false) { open(Settings.ACTION_WIRELESS_SETTINGS) }
                        RoundTile(Icons.Outlined.Cast, "Cast", false) { open(Settings.ACTION_CAST_SETTINGS) }
                        RoundTile(Icons.Outlined.DarkMode, "Dark theme", false) { open(Settings.ACTION_DISPLAY_SETTINGS) }
                        RoundTile(Icons.Outlined.Nfc, "NFC", false) { open(Settings.ACTION_NFC_SETTINGS) }
                        if (dpm.isAdminActive(admin)) RoundTile(Icons.Outlined.Lock, "Lock screen", false) { close(); runCatching { dpm.lockNow() } }
                    }
                    // media + volume
                    if (pol.allows("allow_volume")) {
                        Surface(shape = RoundedCornerShape(28.dp), color = MaterialTheme.colorScheme.surfaceContainerHighest) {
                            Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    Icon(Icons.Outlined.MusicNote, null, tint = MaterialTheme.colorScheme.primary); Spacer(Modifier.width(8.dp))
                                    Text(if (sys.musicActive) "Playing" else "Media", Modifier.weight(1f), style = MaterialTheme.typography.titleSmall)
                                    IconButton(onClick = { media(KeyEvent.KEYCODE_MEDIA_PREVIOUS) }) { Icon(Icons.Outlined.SkipPrevious, "Previous") }
                                    FilledIconButton(onClick = { media(KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE) }) { Icon(if (sys.musicActive) Icons.Outlined.Pause else Icons.Outlined.PlayArrow, "Play / pause") }
                                    IconButton(onClick = { media(KeyEvent.KEYCODE_MEDIA_NEXT) }) { Icon(Icons.Outlined.SkipNext, "Next") }
                                }
                                BigSlider(Icons.AutoMirrored.Outlined.VolumeUp, sys.volume) { v ->
                                    audio.setStreamVolume(AudioManager.STREAM_MUSIC, (v * audio.getStreamMaxVolume(AudioManager.STREAM_MUSIC)).toInt(), 0); sys = sys.copy(volume = v)
                                }
                            }
                        }
                    }
                    PhoneNotesSection(ctx)
                    if (!canWrite && (pol.allows("allow_brightness") || pol.allows("allow_rotation")))
                        TextButton(onClick = { needWrite() }) { Text("Allow KILO-Workspace to change brightness and rotation") }
                    // grab handle
                    Box(Modifier.fillMaxWidth(), Alignment.Center) { Box(Modifier.size(width = 40.dp, height = 4.dp).clip(CircleShape).background(MaterialTheme.colorScheme.outlineVariant)) }
                }
                }
            }
        }
        if (about) AboutLicencesDialog { about = false }
    }
}

@Composable
private fun BigSlider(icon: ImageVector, value: Float, onChange: (Float) -> Unit) {
    var v by remember(value) { mutableFloatStateOf(value.coerceIn(0f, 1f)) }
    Surface(shape = RoundedCornerShape(28.dp), color = MaterialTheme.colorScheme.surfaceContainerHighest) {
        Row(Modifier.padding(horizontal = 16.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
            Icon(icon, null, tint = MaterialTheme.colorScheme.primary); Spacer(Modifier.width(12.dp))
            Slider(v, { v = it; onChange(it) }, Modifier.weight(1f))
        }
    }
}

@OptIn(ExperimentalFoundationApi::class, ExperimentalMaterial3ExpressiveApi::class)
@Composable
private fun BigTile(icon: ImageVector, label: String, status: String, on: Boolean, modifier: Modifier, onLong: () -> Unit, onClick: () -> Unit) {
    val radius by animateDpAsState(if (on) 22.dp else 36.dp, MaterialTheme.motionScheme.defaultSpatialSpec(), label = "tile")
    val bg = if (on) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.surfaceContainerHighest
    val fg = if (on) MaterialTheme.colorScheme.onPrimary else MaterialTheme.colorScheme.onSurface
    Row(modifier.heightIn(min = 76.dp).clip(RoundedCornerShape(radius)).background(bg).combinedClickable(onClick = onClick, onLongClick = onLong).padding(horizontal = 16.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically) {
        Icon(icon, null, tint = fg); Spacer(Modifier.width(12.dp))
        Column { Text(label, color = fg, fontWeight = FontWeight.SemiBold, maxLines = 2, overflow = TextOverflow.Ellipsis); Text(status, color = fg.copy(alpha = .8f), style = MaterialTheme.typography.labelMedium, maxLines = 2, overflow = TextOverflow.Ellipsis) }
    }
}

@OptIn(ExperimentalFoundationApi::class, ExperimentalMaterial3ExpressiveApi::class)
@Composable
private fun RoundTile(icon: ImageVector, label: String, on: Boolean, onLong: (() -> Unit)? = null, onClick: () -> Unit) {
    val radius by animateDpAsState(if (on) 20.dp else 32.dp, MaterialTheme.motionScheme.defaultSpatialSpec(), label = "round")
    val bg = if (on) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.surfaceContainerHighest
    val fg = if (on) MaterialTheme.colorScheme.onPrimary else MaterialTheme.colorScheme.onSurfaceVariant
    Column(Modifier.widthIn(min = 78.dp, max = 104.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Box(Modifier.size(64.dp).clip(RoundedCornerShape(radius)).background(bg).combinedClickable(onClick = onClick, onLongClick = onLong), Alignment.Center) { Icon(icon, label, tint = fg) }
        Spacer(Modifier.height(6.dp))
        Text(label, style = MaterialTheme.typography.labelSmall, maxLines = 2, overflow = TextOverflow.Ellipsis)
    }
}


// ---------------------------------------------------------------- batch 63: the phone's own notifications (Android's shade can be off)
@Composable
private fun PhoneNotesSection(ctx: Context) {
    val notes by com.nexusgrid.workspace.remote.PhoneNotifications.list.collectAsState()
    var granted by remember { mutableStateOf(com.nexusgrid.workspace.remote.PhoneNotifications.granted(ctx)) }
    var control by remember { mutableStateOf(com.nexusgrid.workspace.remote.PhoneNotifications.controlOn(ctx)) }
    val pol by Policy.state.collectAsState()
    LaunchedEffect(Unit) { while (true) { granted = com.nexusgrid.workspace.remote.PhoneNotifications.granted(ctx); control = com.nexusgrid.workspace.remote.PhoneNotifications.controlOn(ctx); delay(1500) } }
    fun open(i: Intent) = runCatching { ctx.startActivity(i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
    Surface(shape = RoundedCornerShape(28.dp), color = MaterialTheme.colorScheme.surfaceContainerHighest) {
        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Outlined.Notifications, null, tint = MaterialTheme.colorScheme.primary); Spacer(Modifier.width(8.dp))
                Text("Notifications", Modifier.weight(1f), style = MaterialTheme.typography.titleSmall)
                if (notes.any { it.clearable }) TextButton(onClick = { com.nexusgrid.workspace.remote.PhoneNotifications.dismissAll() }) { Text("Clear all") }
            }
            if (!granted) {
                Text("Show this phone's notifications here.", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                FilledTonalButton(onClick = {
                    open(if (Build.VERSION.SDK_INT >= 30) Intent(Settings.ACTION_NOTIFICATION_LISTENER_DETAIL_SETTINGS)
                        .putExtra(Settings.EXTRA_NOTIFICATION_LISTENER_COMPONENT_NAME, ComponentName(ctx, com.nexusgrid.workspace.remote.PhoneNotifications::class.java).flattenToString())
                    else Intent("android.settings.ACTION_NOTIFICATION_LISTENER_SETTINGS"))
                }) { Text("Turn on KILO-Workspace notifications") }
            } else if (notes.isEmpty()) Text("No notifications", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            notes.take(30).forEach { n ->
                Surface(shape = RoundedCornerShape(18.dp), color = MaterialTheme.colorScheme.surfaceContainer, modifier = Modifier.fillMaxWidth()
                    .combinedClickable(onLongClick = { if (n.clearable) com.nexusgrid.workspace.remote.PhoneNotifications.dismiss(n.key) }) { com.nexusgrid.workspace.remote.PhoneNotifications.open(n) }) {
                    Row(Modifier.padding(horizontal = 12.dp, vertical = 10.dp), verticalAlignment = Alignment.Top) {
                        Column(Modifier.weight(1f)) {
                            Text("${n.app} · ${java.text.DateFormat.getTimeInstance(java.text.DateFormat.SHORT).format(java.util.Date(n.time))}",
                                style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            if (n.title.isNotBlank()) Text(n.title, style = MaterialTheme.typography.titleSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            if (n.text.isNotBlank()) Text(n.text, style = MaterialTheme.typography.bodySmall, maxLines = 3, overflow = TextOverflow.Ellipsis)
                        }
                        if (n.clearable) IconButton(onClick = { com.nexusgrid.workspace.remote.PhoneNotifications.dismiss(n.key) }, Modifier.size(48.dp)) { Icon(Icons.Outlined.Close, "Dismiss", Modifier.size(18.dp)) }
                    }
                }
            }
            if (pol.remoteControl && !control) {
                HorizontalDivider()
                Text("IT can help you on this phone during a screen share once remote support is on.", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                TextButton(onClick = { open(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)) }) { Text("Turn on KILO-Workspace remote support") }
            }
        }
    }
}

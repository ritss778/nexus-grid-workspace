package com.nexusgrid.workspace.launcher

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.Image
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.automirrored.rounded.ExitToApp
import androidx.compose.material.icons.automirrored.rounded.VolumeUp
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.foundation.gestures.detectVerticalDragGestures
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.nexusgrid.workspace.data.Auth
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.policy.Policy
import java.time.LocalDate
import java.time.LocalTime
import java.time.format.DateTimeFormatter

@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
fun HomeScreen(onNexus: () -> Unit, onControl: () -> Unit, onDrawer: () -> Unit, onKioskExit: () -> Unit, onExit: () -> Unit) {
    val ctx = LocalContext.current
    val pins by Apps.pins.collectAsState(); val all by Apps.all.collectAsState()
    val auth by Net.auth.collectAsState(); val pol by Policy.state.collectAsState()
    val byKey = remember(all) { all.associateBy { it.key } }
    val pinned = pins.mapNotNull { byKey[it] }.filter { Apps.visible(it.pkg) }
    var menuFor by remember { mutableStateOf<AppEntry?>(null) }
    var now by remember { mutableStateOf(LocalTime.now()) }
    LaunchedEffect(Unit) { while (true) { now = LocalTime.now(); kotlinx.coroutines.delay(15_000) } }

    var drag by remember { mutableFloatStateOf(0f) }
    // pull down anywhere on the home screen = NEXUS-GRID control centre; swipe up = all apps
    BoxWithConstraints(Modifier.fillMaxSize().pointerInput(Unit) {
        detectVerticalDragGestures(onDragStart = { drag = 0f }, onDragEnd = {
            if (drag > 120f) onControl() else if (drag < -160f && pol.allows("allow_apps")) onDrawer()
            drag = 0f
        }) { _, dy -> drag += dy }
    }.windowInsetsPadding(WindowInsets.safeDrawing).padding(horizontal = 20.dp)) {
        val compactH = maxHeight < 480.dp
        Column(Modifier.fillMaxSize()) {
            Spacer(Modifier.height(if (compactH) 8.dp else 24.dp))
            Row(verticalAlignment = Alignment.Top) {
                Column(Modifier.weight(1f)) {
                    Text(now.format(DateTimeFormatter.ofPattern("HH:mm")), fontSize = if (compactH) 44.sp else 64.sp, fontWeight = FontWeight.Light, color = MaterialTheme.colorScheme.onSurface)
                    Text(LocalDate.now().format(DateTimeFormatter.ofPattern("EEEE, d MMMM")), style = MaterialTheme.typography.titleMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
                FilledTonalIconButton(onClick = onControl, modifier = Modifier.size(48.dp)) { Icon(Icons.Rounded.Tune, "Control Center") }
                FilledTonalIconButton(onClick = onExit, modifier = Modifier.size(48.dp)) { Icon(Icons.AutoMirrored.Rounded.ExitToApp, "Exit launcher") }
                if (pol.kioskMode) FilledTonalIconButton(onClick = onKioskExit, modifier = Modifier.size(48.dp)) { Icon(Icons.Rounded.Lock, "Kiosk") }
            }
            Spacer(Modifier.height(if (compactH) 10.dp else 20.dp))
            // the NEXUS-GRID card: opens the native dashboard
            ElevatedCard(onClick = onNexus, shape = RoundedCornerShape(32.dp), modifier = Modifier.widthIn(max = 720.dp).fillMaxWidth()) {
                Row(Modifier.padding(if (compactH) 14.dp else 20.dp), verticalAlignment = Alignment.CenterVertically) {
                    Box(Modifier.size(52.dp).clip(CircleShape).background(MaterialTheme.colorScheme.primaryContainer), contentAlignment = Alignment.Center) {
                        Icon(Icons.Rounded.Dashboard, null, tint = MaterialTheme.colorScheme.onPrimaryContainer)
                    }
                    Spacer(Modifier.width(16.dp))
                    Column(Modifier.weight(1f)) {
                        Text("NEXUS-GRID Dashboard", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        Text(if (auth is Auth.SignedIn) "Welcome, ${(auth as Auth.SignedIn).me.name.substringBefore(' ')}" else "Sign in to open your workspace",
                            style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    }
                    Icon(Icons.Rounded.ChevronRight, null)
                }
            }
            Spacer(Modifier.height(if (compactH) 10.dp else 16.dp))
            LazyVerticalGrid(GridCells.Adaptive(84.dp), Modifier.weight(1f), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                items(pinned, key = { it.key }) { a -> AppCell(a, onClick = { Apps.launch(ctx, a) }, onLong = { menuFor = a }) }
            }
            if (pol.allows("allow_apps")) {
                Row(Modifier.fillMaxWidth().padding(vertical = if (compactH) 8.dp else 12.dp), horizontalArrangement = Arrangement.Center) {
                    ExtendedFloatingActionButton(onClick = onDrawer, icon = { Icon(Icons.Rounded.Apps, null) }, text = { Text("All apps") })
                }
            }
        }
    }
    menuFor?.let { AppMenu(it, onDismiss = { menuFor = null }) }
}

@OptIn(ExperimentalFoundationApi::class, ExperimentalMaterial3ExpressiveApi::class)
@Composable
fun AppCell(a: AppEntry, onClick: () -> Unit, onLong: () -> Unit) {
    val shape = MaterialShapes.Cookie9Sided.toShape()
    Column(Modifier.defaultMinSize(minWidth = 48.dp, minHeight = 48.dp).clip(RoundedCornerShape(20.dp)).combinedClickable(onClick = onClick, onLongClick = onLong).padding(6.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Box(Modifier.size(60.dp).clip(shape).background(MaterialTheme.colorScheme.surfaceContainerHigh), contentAlignment = Alignment.Center) {
            Image(a.icon, a.label, Modifier.size(44.dp))
        }
        Spacer(Modifier.height(4.dp))
        Text(a.label, maxLines = 2, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.labelMedium)
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun AppMenu(a: AppEntry, onDismiss: () -> Unit) {
    val ctx = LocalContext.current; val pins by Apps.pins.collectAsState(); val pol by Policy.state.collectAsState()
    ModalBottomSheet(onDismissRequest = onDismiss) {
        Column(Modifier.padding(bottom = 24.dp)) {
            ListItem(headlineContent = { Text(a.label, fontWeight = FontWeight.SemiBold) }, supportingContent = { Text(a.pkg) }, leadingContent = { Image(a.icon, null, Modifier.size(40.dp)) })
            ListItem(headlineContent = { Text(if (a.key in pins) "Unpin from home" else "Pin to home") }, leadingContent = { Icon(Icons.Rounded.PushPin, null) },
                modifier = Modifier.clickable { Apps.togglePin(ctx, a.key); onDismiss() })
            ListItem(headlineContent = { Text("App info") }, leadingContent = { Icon(Icons.Rounded.Info, null) }, modifier = Modifier.clickable { Apps.appInfo(ctx, a); onDismiss() })
            if (pol.allows("allow_settings") || !pol.kioskMode)
                ListItem(headlineContent = { Text("Uninstall") }, leadingContent = { Icon(Icons.Rounded.Delete, null) }, modifier = Modifier.clickable { Apps.uninstall(ctx, a); onDismiss() })
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun AppDrawer(onClose: () -> Unit) {
    val ctx = LocalContext.current; val all by Apps.all.collectAsState()
    var q by remember { mutableStateOf("") }; var menuFor by remember { mutableStateOf<AppEntry?>(null) }
    val focus = remember { FocusRequester() }
    val pol by Policy.state.collectAsState()
    val shown = remember(all, q, pol) { all.filter { Apps.visible(it.pkg) && (q.isBlank() || it.label.contains(q, true)) } }
    Column(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.surface.copy(alpha = 0.96f)).windowInsetsPadding(WindowInsets.safeDrawing).padding(horizontal = 16.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(vertical = 12.dp)) {
            IconButton(onClick = onClose, modifier = Modifier.size(48.dp)) { Icon(Icons.AutoMirrored.Rounded.ArrowBack, "Back") }
            OutlinedTextField(q, { q = it }, Modifier.weight(1f).focusRequester(focus), singleLine = true, shape = CircleShape, placeholder = { Text("Search apps") },
                leadingIcon = { Icon(Icons.Rounded.Search, null) }, keyboardOptions = KeyboardOptions(imeAction = ImeAction.Go),
                keyboardActions = KeyboardActions(onGo = { shown.firstOrNull()?.let { Apps.launch(ctx, it); onClose() } }))
        }
        LazyVerticalGrid(GridCells.Adaptive(84.dp), Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            items(shown, key = { it.key }) { a -> AppCell(a, onClick = { Apps.launch(ctx, a); onClose() }, onLong = { menuFor = a }) }
        }
    }
    menuFor?.let { AppMenu(it, onDismiss = { menuFor = null }) }
}

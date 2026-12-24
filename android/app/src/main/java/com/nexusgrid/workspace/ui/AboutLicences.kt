package com.nexusgrid.workspace.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.ExpandLess
import androidx.compose.material.icons.outlined.ExpandMore
import androidx.compose.material3.BasicAlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.DialogProperties
import com.nexusgrid.workspace.BuildConfig
import com.nexusgrid.workspace.ui.kit.G

private data class OpenSourceLibrary(val name: String, val version: String, val licence: String)

/**
 * Libraries and Gradle plugins declared in android/app/build.gradle.kts and android/build.gradle.kts.
 */
private val LIBRARIES = listOf(
    OpenSourceLibrary("AndroidX Compose BOM (UI, Tooling, Preview, Material Icons Extended)", "2026.12.00", "Apache License 2.0"),
    OpenSourceLibrary("AndroidX Compose Material 3", "1.5.0", "Apache License 2.0"),
    OpenSourceLibrary("AndroidX Compose Material 3 Adaptive Navigation Suite", "1.5.0", "Apache License 2.0"),
    OpenSourceLibrary("AndroidX Activity Compose", "1.13.0", "Apache License 2.0"),
    OpenSourceLibrary("AndroidX Navigation Compose", "2.10.2", "Apache License 2.0"),
    OpenSourceLibrary("AndroidX Lifecycle ViewModel & Runtime Compose", "2.11.1", "Apache License 2.0"),
    OpenSourceLibrary("AndroidX Core KTX", "1.20.0", "Apache License 2.0"),
    OpenSourceLibrary("AndroidX Browser", "1.10.0", "Apache License 2.0"),
    OpenSourceLibrary("AndroidX WebKit", "1.18.0", "Apache License 2.0"),
    OpenSourceLibrary("AndroidX WorkManager (work-runtime-ktx)", "2.12.0", "Apache License 2.0"),
    OpenSourceLibrary("OkHttp", "5.5.1", "Apache License 2.0"),
    OpenSourceLibrary("Coil 3 (coil-compose, coil-network-okhttp, coil-svg)", "3.6.3", "Apache License 2.0"),
    OpenSourceLibrary("Kotlin Compose Compiler Plugin", "2.4.21", "Apache License 2.0"),
    OpenSourceLibrary("Android Gradle Plugin", "9.5.3", "Apache License 2.0"),
)

/**
 * About and open source licences dialog. Shows the app version, the full MIT text for rustyfiles
 * (read from assets/LICENSE-rustyfiles), and every library listed in the Gradle files.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun AboutLicencesDialog(onDismiss: () -> Unit) {
    val ctx = LocalContext.current
    val p = G.p
    val rustyText = remember(ctx) {
        runCatching { ctx.assets.open("LICENSE-rustyfiles").bufferedReader().use { it.readText().trim() } }
            .getOrElse { "MIT License\nCopyright (c) 2026 Özer Güzel (gelenmedya)\nLicence file could not be loaded." }
    }
    var showRusty by remember { mutableStateOf(true) }

    BasicAlertDialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false),
    ) {
        Column(
            Modifier
                .fillMaxWidth()
                .padding(horizontal = 16.dp, vertical = 24.dp)
                .widthIn(max = 600.dp)
                .heightIn(max = 720.dp)
                .clip(RoundedCornerShape(24.dp))
                .background(p.card)
                .border(1.dp, p.line, RoundedCornerShape(24.dp))
        ) {
            Row(
                Modifier.fillMaxWidth().padding(start = 20.dp, end = 8.dp, top = 12.dp, bottom = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Column(Modifier.weight(1f)) {
                    Text("About KILO-Workspace", style = G.text(20, FontWeight.Bold, p.text))
                    Text("Version ${BuildConfig.VERSION_NAME}", style = G.text(13, color = p.muted))
                }
                IconButton(onClick = onDismiss, modifier = Modifier.size(48.dp)) {
                    Icon(Icons.Outlined.Close, "Close", tint = p.text)
                }
            }
            HorizontalDivider(color = p.line)
            Column(
                Modifier
                    .weight(1f, fill = false)
                    .verticalScroll(rememberScrollState())
                    .padding(horizontal = 20.dp, vertical = 16.dp),
                verticalArrangement = Arrangement.spacedBy(14.dp),
            ) {
                Text("Open source licences", style = G.text(16, FontWeight.SemiBold, p.text))
                Text(
                    "KILO-Workspace uses the following open source software and design work.",
                    style = G.text(13, color = p.muted),
                )

                Column(
                    Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(12.dp))
                        .background(p.bg)
                        .border(1.dp, p.line, RoundedCornerShape(12.dp))
                ) {
                    Row(
                        Modifier
                            .fillMaxWidth()
                            .defaultMinSize(minHeight = 48.dp)
                            .clickable { showRusty = !showRusty }
                            .padding(horizontal = 14.dp, vertical = 12.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Column(Modifier.weight(1f)) {
                            Text("rustyfiles (files explorer design)", style = G.text(14, FontWeight.SemiBold, p.text))
                            Text("MIT License", style = G.text(12, color = p.muted))
                        }
                        Icon(
                            if (showRusty) Icons.Outlined.ExpandLess else Icons.Outlined.ExpandMore,
                            if (showRusty) "Hide licence text" else "Show licence text",
                            tint = p.muted,
                        )
                    }
                    if (showRusty) {
                        HorizontalDivider(color = p.line)
                        Text(
                            rustyText,
                            style = G.text(12, color = p.text).copy(
                                fontFamily = FontFamily.Monospace,
                                lineHeight = 18.sp,
                            ),
                            modifier = Modifier.padding(14.dp),
                        )
                    }
                }

                Text("Libraries from the build files", style = G.text(14, FontWeight.SemiBold, p.text))
                Column(
                    Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(12.dp))
                        .background(p.bg)
                        .border(1.dp, p.line, RoundedCornerShape(12.dp))
                ) {
                    LIBRARIES.forEachIndexed { i, lib ->
                        if (i > 0) HorizontalDivider(color = p.line)
                        Column(Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 10.dp)) {
                            Text(lib.name, style = G.text(13, FontWeight.SemiBold, p.text))
                            Text("Version ${lib.version} · ${lib.licence}", style = G.text(12, color = p.muted))
                        }
                    }
                }
            }
        }
    }
}

package com.nexusgrid.workspace.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.nexusgrid.workspace.data.Updater
import com.nexusgrid.workspace.ui.kit.G
import com.nexusgrid.workspace.ui.kit.GButton

/** "A new version is ready": a small card above the bottom bar. Later hides it until NEXUS-GRID is opened again. */
@Composable
fun UpdateCard(modifier: Modifier = Modifier) {
    val s by Updater.state.collectAsState(); val ctx = LocalContext.current; var later by remember { mutableStateOf("") }; val o = s.offer
    AnimatedVisibility(o != null && later != o.version && s.step != Updater.Step.NONE, modifier) {
        if (o != null) Column(Modifier.fillMaxWidth().padding(12.dp).clip(RoundedCornerShape(16.dp)).background(G.p.card).border(1.dp, G.p.line, RoundedCornerShape(16.dp)).padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text("KILO-Workspace ${o.version} is ready", style = G.text(15, FontWeight.SemiBold, G.p.text))
            val ok = remember(s) { Updater.allowed(ctx) }
            Text(when {
                s.error.isNotEmpty() -> s.error
                s.step == Updater.Step.LOADING -> "Downloading…"
                s.step == Updater.Step.INSTALLING -> "Installing. KILO-Workspace closes; open it again in a few seconds."
                !ok -> "Allow KILO-Workspace to install its own updates once. After that they install by themselves."
                else -> "It installs by itself after you close KILO-Workspace, or now."
            }, style = G.text(13, FontWeight.Normal, G.p.muted))
            if (s.step != Updater.Step.LOADING && s.step != Updater.Step.INSTALLING) Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End)) {
                GButton("Later", small = true) { later = o.version }
                GButton(if (ok) "Update now" else "Allow updates", small = true, primary = true) { Updater.install(ctx) }
            }
        }
    }
}

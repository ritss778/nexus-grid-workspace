package com.nexusgrid.workspace.ui.screens

import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Memory
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.ui.NativeNav
import com.nexusgrid.workspace.ui.kit.*

// The dashboard's Task Manager page (frontend/src/pages/Hubs.tsx → TaskManager) in the app: the Task Manager service itself (dash-taskmgr, /taskmgr/)
// is its own web app, so it runs full screen in the in-app dashboard web view (DashWebPane: dashboard address only, shared sign-in) instead of an
// iframe inside the SPA page — more room on a phone, and Back leaves it. Access check: GET /taskmgr/api/me → {allowed}.
@Composable
fun TaskManagerScreen(nav: NativeNav) {
    val ok = rememberLoad { runCatching { Net.getObj("/taskmgr/api/me").optBoolean("allowed") }.getOrDefault(false) }
    var k by remember { mutableIntStateOf(0) }
    GPage("Task Manager", "Who is signed in, apps and services on your servers — end sessions, stop apps, restart services", Icons.Rounded.Memory,
        Color(0xFF64D2FF) to Color(0xFF5E5CE6), onBack = nav::back, actions = { GButton("Reload", small = true, icon = Icons.Rounded.Refresh) { k++ } }) {
        when (ok.value) {
            null -> GSkeleton(3)
            false -> Column(Modifier.padding(14.dp)) { GCard(Modifier.fillMaxWidth()) { GFaint("Task Manager isn't enabled for your account. Ask IT.") } }
            true -> key(k) { DashWebPane(Net.BASE + "/taskmgr/?embed=1", Modifier.fillMaxSize()) }
        }
    }
}

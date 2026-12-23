package com.nexusgrid.workspace.ui

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.nexusgrid.workspace.Failsafe
import com.nexusgrid.workspace.policy.Policy

/** The way out: open your previous launcher right now, or change the default home app. Always reachable from Home and Control Center. */
@Composable
fun ExitLauncherDialog(onDismiss: () -> Unit) {
    val ctx = LocalContext.current
    val pol by Policy.state.collectAsState()
    val others = remember { Failsafe.otherLaunchers(ctx) }
    var pin by remember { mutableStateOf("") }; var bad by remember { mutableStateOf(false) }
    val needPin = (pol.kioskMode && Policy.isDeviceOwner()) || pol.level("exit_launcher") == "hide"
    AlertDialog(onDismissRequest = onDismiss, title = { Text("Exit NEXUS-GRID launcher") },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(if (com.nexusgrid.workspace.BuildConfig.HMDM) "NEXUS-GRID runs inside Headwind MDM. Open the Headwind launcher below, or ask IT to change the kiosk app."
                     else "This only switches launchers - nothing is deleted. To make the change permanent, use \"Change default home app\".")
                if (needPin) OutlinedTextField(pin, { pin = it; bad = false }, singleLine = true, label = { Text("Admin PIN") }, isError = bad)
                val ok = !needPin || Policy.checkPin(pin)
                others.forEach { (label, c) ->
                    FilledTonalButton(onClick = { if (ok) { Policy.exitKiosk(ctx as android.app.Activity); Failsafe.openOther(ctx, c); onDismiss() } else bad = true }, Modifier.fillMaxWidth()) { Text("Open $label") }
                }
                Button(onClick = { if (ok) { Policy.exitKiosk(ctx as android.app.Activity); Failsafe.chooseDefaultHome(ctx); onDismiss() } else bad = true }, Modifier.fillMaxWidth()) { Text("Change default home app") }
                OutlinedButton(onClick = { Failsafe.uninstallSelf(ctx) }, Modifier.fillMaxWidth()) { Text("Uninstall NEXUS-GRID") }
            }
        },
        confirmButton = { TextButton(onClick = onDismiss) { Text("Close") } })
}

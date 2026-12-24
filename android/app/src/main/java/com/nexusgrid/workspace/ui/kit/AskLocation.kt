package com.nexusgrid.workspace.ui.kit

import android.Manifest
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.Composable
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalContext
import com.nexusgrid.workspace.policy.DeviceLocation

/**
 * Location is asked for only at the moment a feature needs it (check in, a new geofence), never when the app starts.
 * Returns a function: it asks if needed, then runs the action whatever the answer was.
 */
@Composable
fun rememberLocationAsk(): (() -> Unit) -> Unit {
    val ctx = LocalContext.current
    val next = remember { mutableStateOf<(() -> Unit)?>(null) }
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { next.value?.invoke(); next.value = null }
    return { go -> if (DeviceLocation.permitted(ctx)) go() else { next.value = go; ask.launch(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)) } }
}

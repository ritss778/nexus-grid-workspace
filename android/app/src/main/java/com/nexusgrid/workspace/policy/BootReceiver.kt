package com.nexusgrid.workspace.policy

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/** After a restart or an app update: resume location tracking if IT has it on (the policy is kept on the phone). */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(ctx: Context, intent: Intent) {
        if (intent.action in setOf(Intent.ACTION_BOOT_COMPLETED, Intent.ACTION_LOCKED_BOOT_COMPLETED, Intent.ACTION_MY_PACKAGE_REPLACED)) {
            LocationTracker.apply(ctx)
            com.nexusgrid.workspace.remote.LinkService.apply(ctx)
            DeviceLocation.schedule(ctx, Policy.state.value.trackLocation, Policy.state.value.locationInterval)
        }
    }
}

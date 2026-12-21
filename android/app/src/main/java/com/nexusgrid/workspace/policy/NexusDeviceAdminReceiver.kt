package com.nexusgrid.workspace.policy

import android.app.admin.DeviceAdminReceiver
import android.content.Context
import android.content.Intent

class NexusDeviceAdminReceiver : DeviceAdminReceiver() {
    /** Android 8–9 QR enrolment ends here (newer Android uses PolicyComplianceActivity). */
    override fun onProfileProvisioningComplete(context: Context, intent: Intent) = onOwnerProvisioned(context, intent)
}

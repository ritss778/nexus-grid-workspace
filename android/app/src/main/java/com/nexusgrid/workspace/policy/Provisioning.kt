package com.nexusgrid.workspace.policy

import android.Manifest
import android.app.Activity
import android.app.admin.DeviceAdminReceiver
import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.content.pm.PermissionInfo
import android.os.Build
import android.os.Bundle
import android.os.PersistableBundle
import android.view.Gravity
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import com.nexusgrid.workspace.MainActivity
import com.nexusgrid.workspace.remote.NexusControlService
import com.nexusgrid.workspace.remote.LinkService
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * QR enrolment (factory reset → tap the welcome screen 6 times → scan the QR from the dashboard). Android downloads NEXUS-GRID,
 * makes it the device owner and passes the QR's enrolment token in the admin extras. Then:
 *  1. GetProvisioningModeActivity — "fully managed device".
 *  2. PolicyComplianceActivity   — NEXUS-GRID registers with the server (POST /v2/provision), grants itself every permission,
 *                                   becomes the home screen and starts its services; setup continues by itself.
 * If the network is not there yet, the token is kept and Policy.sync() finishes the registration later.
 */
object Provisioning {
    fun admin(ctx: Context) = ComponentName(ctx, NexusDeviceAdminReceiver::class.java)

    fun keepExtras(ctx: Context, b: PersistableBundle?) {
        val tok = b?.getString("nexus_enrol") ?: return
        runCatching { Policy.init(ctx); Policy.setPendingEnrol(tok) }.onFailure { report("keep-extras", it) }
    }

    /** Tells the server how far QR setup got (no secrets: step, error, model), so a failed enrolment can be diagnosed. */
    fun report(stage: String, err: Throwable? = null) {
        Thread {
            runCatching {
                val c = java.net.URL("https://home.example.com/app/api/launcher/v2/provision-log").openConnection() as java.net.HttpURLConnection
                c.requestMethod = "POST"; c.doOutput = true; c.connectTimeout = 8000; c.readTimeout = 8000
                c.setRequestProperty("Content-Type", "application/json")
                val o = org.json.JSONObject().put("stage", stage).put("model", "${Build.MANUFACTURER} ${Build.MODEL}").put("sdk", Build.VERSION.SDK_INT)
                    .put("version", com.nexusgrid.workspace.BuildConfig.VERSION_NAME)
                if (err != null) o.put("error", (err.toString() + "\n" + err.stackTrace.take(12).joinToString("\n")).take(1800))
                c.outputStream.use { it.write(o.toString().toByteArray()) }
                c.responseCode; c.disconnect()
            }
        }.start()
    }

    /** Device owner only: everything that needs no person on the phone. Safe to call again (every sync). */
    fun setupOwner(ctx: Context) {
        val dpm = ctx.getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager
        if (!dpm.isDeviceOwnerApp(ctx.packageName)) return
        val admin = admin(ctx)
        // every dangerous permission NEXUS-GRID declares: granted without a prompt
        val info: PackageInfo = runCatching { ctx.packageManager.getPackageInfo(ctx.packageName, PackageManager.GET_PERMISSIONS) }.getOrNull() ?: return
        info.requestedPermissions.orEmpty().forEach { p ->
            val dangerous = runCatching {
                val pi = ctx.packageManager.getPermissionInfo(p, 0)
                @Suppress("DEPRECATION") val base = if (Build.VERSION.SDK_INT >= 28) pi.protection else pi.protectionLevel and PermissionInfo.PROTECTION_MASK_BASE
                base == PermissionInfo.PROTECTION_DANGEROUS
            }.getOrDefault(false)
            if (dangerous) runCatching { dpm.setPermissionGrantState(admin, ctx.packageName, p, DevicePolicyManager.PERMISSION_GRANT_STATE_GRANTED) }
        }
        if (Build.VERSION.SDK_INT >= 33) runCatching { dpm.setPermissionGrantState(admin, ctx.packageName, Manifest.permission.POST_NOTIFICATIONS, DevicePolicyManager.PERMISSION_GRANT_STATE_GRANTED) }
        // NEXUS-GRID is the home screen
        runCatching {
            val f = IntentFilter(Intent.ACTION_MAIN).apply { addCategory(Intent.CATEGORY_HOME); addCategory(Intent.CATEGORY_DEFAULT) }
            dpm.addPersistentPreferredActivity(admin, f, ComponentName(ctx, MainActivity::class.java))
        }
        // our remote-control service may be switched on (Android still needs one tap on the phone for it)
        runCatching { dpm.setPermittedAccessibilityServices(admin, null) }
        runCatching { dpm.setPermittedInputMethods(admin, null) }
        // location on, so tracking works without asking
        if (Build.VERSION.SDK_INT >= 30) runCatching { dpm.setLocationEnabled(admin, true) }
        // never let Android put the management apps to sleep
        runCatching { dpm.setUninstallBlocked(admin, ctx.packageName, true) }
    }
}

class GetProvisioningModeActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        Provisioning.report("mode")
        try { answer() } catch (e: Throwable) {
            Provisioning.report("mode-error", e)
            setResult(RESULT_OK, Intent().putExtra(DevicePolicyManager.EXTRA_PROVISIONING_MODE, DevicePolicyManager.PROVISIONING_MODE_FULLY_MANAGED_DEVICE))
        }
        finish()
    }

    private fun answer() {
        if (Build.VERSION.SDK_INT >= 29) {
            @Suppress("DEPRECATION") val extras: PersistableBundle? = intent.getParcelableExtra(DevicePolicyManager.EXTRA_PROVISIONING_ADMIN_EXTRAS_BUNDLE)
            Provisioning.keepExtras(this, extras)
            setResult(RESULT_OK, Intent().putExtra(DevicePolicyManager.EXTRA_PROVISIONING_MODE, DevicePolicyManager.PROVISIONING_MODE_FULLY_MANAGED_DEVICE)
                .apply { if (extras != null) putExtra(DevicePolicyManager.EXTRA_PROVISIONING_ADMIN_EXTRAS_BUNDLE, extras) })
        } else setResult(RESULT_OK)
    }
}

class PolicyComplianceActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val text = TextView(this).apply { text = "Setting up this phone for KILO-Workspace…"; textSize = 20f; gravity = Gravity.CENTER; setPadding(48, 48, 48, 24) }
        setContentView(LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; gravity = Gravity.CENTER; addView(ProgressBar(context)); addView(text) })
        @Suppress("DEPRECATION") val extras: PersistableBundle? = intent.getParcelableExtra(DevicePolicyManager.EXTRA_PROVISIONING_ADMIN_EXTRAS_BUNDLE)
        Provisioning.keepExtras(this, extras)
        Provisioning.report("compliance")
        CoroutineScope(Dispatchers.Main).launch {
            // every step is optional for Android's setup: a failure here is reported and setup still completes (the next sync retries)
            runCatching { withContext(Dispatchers.IO) { Provisioning.setupOwner(this@PolicyComplianceActivity) } }.onFailure { Provisioning.report("setup-owner", it) }
            runCatching { withContext(Dispatchers.IO) { repeat(3) { if (!Policy.finishEnrol()) kotlinx.coroutines.delay(3000) } } }.onFailure { Provisioning.report("enrol", it) }
            runCatching { Policy.applyOwner(this@PolicyComplianceActivity) }.onFailure { Provisioning.report("apply-owner", it) }
            runCatching { LinkService.apply(this@PolicyComplianceActivity); LocationTracker.apply(this@PolicyComplianceActivity) }.onFailure { Provisioning.report("services", it) }
            Provisioning.report("done")
            setResult(RESULT_OK); finish()
        }
    }
}

/** Older Android (8–9) finishes provisioning through this broadcast instead of the activities. */
fun onOwnerProvisioned(ctx: Context, intent: Intent) {
    @Suppress("DEPRECATION") val extras: PersistableBundle? = intent.getParcelableExtra(DevicePolicyManager.EXTRA_PROVISIONING_ADMIN_EXTRAS_BUNDLE)
    Provisioning.keepExtras(ctx, extras)
    Provisioning.setupOwner(ctx)
    CoroutineScope(Dispatchers.IO).launch { Policy.finishEnrol(); LinkService.apply(ctx); LocationTracker.apply(ctx) }
    runCatching { ctx.startActivity(Intent(ctx, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
}

@Suppress("unused") private val keepControl = NexusControlService::class
@Suppress("unused") private val keepReceiver = DeviceAdminReceiver::class

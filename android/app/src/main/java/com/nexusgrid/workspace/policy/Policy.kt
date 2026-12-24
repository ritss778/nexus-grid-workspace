package com.nexusgrid.workspace.policy

import android.annotation.SuppressLint
import android.app.Activity
import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.BatteryManager
import android.os.Build
import android.provider.Settings
import com.nexusgrid.workspace.BuildConfig
import com.nexusgrid.workspace.data.Auth
import com.nexusgrid.workspace.data.AuthExpired
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.data.SecureStore
import com.nexusgrid.workspace.launcher.AppControl
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import org.json.JSONObject
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.PBEKeySpec

data class RequiredApp(val pkg: String, val name: String, val url: String)

data class PolicyState(
    val label: String = "", val kioskMode: Boolean = false, val permissions: Map<String, Boolean> = defaultPerms,
    val enrolled: Boolean = false, val lastSync: Long = 0,
    val appMode: String = "all", val appRules: Map<String, String> = emptyMap(), val required: List<RequiredApp> = emptyList(),
    val trackLocation: Boolean = false, val locationInterval: Int = 15, val trackSeconds: Int = 30,
    val controls: Map<String, String> = emptyMap(),
    val hideStatusBar: Boolean = false, val remoteControl: Boolean = false,
) {
    /** hide | view | change (system rules: block | allow) as IT set them in the dashboard. */
    fun level(key: String): String = controls[key] ?: when (key) { in OLD.values -> OLD.entries.first { it.value == key }.key.let { if (permissions[it] ?: defaultPerms[it] ?: true) "change" else "hide" }; else -> "change" }
    fun canChange(key: String) = level(key) == "change" || level(key) == "allow"
    fun visible(key: String) = level(key) != "hide"
    /** Old allow_* switches, answered from the new controls. */
    fun allows(key: String) = OLD[key]?.let { canChange(it) } ?: (permissions[key] ?: defaultPerms[key] ?: false)

    /** show | hide | block | remove for one app, after the allow-list mode is applied. */
    fun appState(pkg: String): String {
        val r = appRules[pkg]
        if (r != null) return r
        return if (appMode == "allowlist" && pkg !in com.nexusgrid.workspace.data.KiloStore.mine) "hide" else "show"     // IT offers the store's apps itself
    }

    companion object {
        val OLD = mapOf("allow_wifi" to "qs_wifi", "allow_bluetooth" to "qs_bluetooth", "allow_flashlight" to "qs_torch", "allow_rotation" to "qs_rotate",
            "allow_location" to "qs_location", "allow_hotspot" to "qs_hotspot", "allow_brightness" to "qs_brightness", "allow_volume" to "qs_volume",
            "allow_settings" to "phone_settings", "allow_apps" to "apps_page")
        val defaultPerms = mapOf("allow_wifi" to true, "allow_bluetooth" to true, "allow_brightness" to true, "allow_volume" to true, "allow_rotation" to true,
            "allow_flashlight" to true, "allow_apps" to true, "allow_settings" to false, "allow_hotspot" to false, "allow_location" to true, "block_system_panel" to false)
    }
}

/**
 * Per-device policy from the dashboard. Enrolment needs a signed-in person and returns a one-time device token (kept encrypted here);
 * after that the device syncs with the token alone. The kiosk-exit PIN is never sent in clear: only a salted PBKDF2 hash.
 */
object Policy {
    private lateinit var ctx: Context
    private lateinit var store: SecureStore
    private val _state = MutableStateFlow(PolicyState())
    val state: StateFlow<PolicyState> = _state
    private var inKiosk = false

    // sign-in browser and two-factor apps must stay usable inside kiosk mode, or nobody could sign in (2FA chicken-and-egg)
    private val AUTH_APPS = listOf("com.google.android.apps.authenticator2", "com.azure.authenticator", "com.authy.authy", "com.twofasapp",
        "com.beemdevelopment.aegis", "org.fedorahosted.freeotp", "org.liberty.android.freeotpplus", "com.okta.android.auth", "com.duosecurity.duomobile",
        "com.lastpass.authenticator", "com.bitwarden.authenticator", "com.x8bit.bitwarden")

    val deviceId: String @SuppressLint("HardwareIds") get() = "and-" + Settings.Secure.getString(ctx.contentResolver, Settings.Secure.ANDROID_ID)

    fun init(c: Context) {
        ctx = c.applicationContext; store = SecureStore(ctx, "nexus_policy")
        store.get("policy")?.let { runCatching { _state.value = parse(JSONObject(it), enrolled = store.get("token") != null) } }
    }

    private fun parse(o: JSONObject, enrolled: Boolean): PolicyState {
        val p = o.optJSONObject("permissions")
        val perms = PolicyState.defaultPerms.mapValues { (k, d) -> p?.optBoolean(k, d) ?: d }
        val rules = o.optJSONObject("app_rules")?.let { r -> r.keys().asSequence().associateWith { r.optString(it) } } ?: emptyMap()
        val req = o.optJSONArray("required_apps")?.let { a -> (0 until a.length()).mapNotNull { a.optJSONObject(it) }.map { RequiredApp(it.optString("pkg"), it.optString("name"), it.optString("url")) } } ?: emptyList()
        val ctl = o.optJSONObject("controls")?.let { c -> c.keys().asSequence().associateWith { c.optString(it) } } ?: emptyMap()
        return PolicyState(o.optString("label"), o.optBoolean("kiosk_mode"), perms, enrolled, System.currentTimeMillis(),
            o.optString("app_mode", "all"), rules, req, o.optBoolean("track_location"), o.optInt("location_interval", 15), o.optInt("track_seconds", 30), ctl,
            o.optBoolean("hide_status_bar"), o.optBoolean("remote_control"))
    }

    private fun telemetry(location: JSONObject?): JSONObject {
        val bm = ctx.getSystemService(Context.BATTERY_SERVICE) as BatteryManager
        val homePkg = ctx.packageManager.resolveActivity(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME), 0)?.activityInfo?.packageName
        val o = JSONObject().put("device_id", deviceId).put("manufacturer", Build.MANUFACTURER).put("model", Build.MODEL)
            .put("os_version", "Android ${Build.VERSION.RELEASE}").put("app_version", BuildConfig.VERSION_NAME)
            .put("battery", bm.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY)).put("wifi_ssid", "")
            .put("is_device_owner", isDeviceOwner()).put("is_default_launcher", homePkg == ctx.packageName)
            .put("mdm", if (BuildConfig.HMDM) "headwind" else if (runCatching { ctx.packageManager.getPackageInfo("com.hmdm.launcher", 0) }.isSuccess) "nexus+headwind" else "nexus")
        // installed apps: only when the list changed (or every 6 hours)
        val inv = AppControl.inventory(ctx)
        val hash = inv.toString().hashCode().toString()
        val last = store.get("inv_hash"); val lastAt = store.get("inv_at")?.toLongOrNull() ?: 0
        if (hash != last || System.currentTimeMillis() - lastAt > 6 * 3600_000L) { o.put("apps", inv); pendingInv = hash }
        location?.let { o.put("location", it) }
        return o
    }
    private var pendingInv: String? = null

    /** Called on start, after sign-in, every few minutes and from the background worker. Never throws. */
    suspend fun sync(location: JSONObject? = null) {
        if (BuildConfig.PLAIN) return          // the normal app is not a managed device: nothing is registered or reported
        runCatching {
            if (store.get("token") == null && store.get("enrol") != null) finishEnrol()
            val token = store.get("token")
            val body = telemetry(location)
            val signedIn = Net.auth.value is Auth.SignedIn
            val enrol = suspend { Net.post("/app/api/launcher/v2/enrol", body).also { store.put("token", it.optString("device_token")) } }
            val res = if (token != null) {
                try { Net.post("/app/api/launcher/v2/sync", body, mapOf("X-Device-Token" to token)) }
                catch (e: AuthExpired) {
                    // IT removed this device (or its token was replaced): drop the dead token and enrol again while someone is signed in
                    if (e.detail != "Device not enrolled") throw e
                    store.put("token", null)
                    if (signedIn) enrol() else return
                }
            } else if (signedIn) enrol()
            else return
            pendingInv?.let { store.put("inv_hash", it); store.put("inv_at", System.currentTimeMillis().toString()); pendingInv = null }
            store.put("policy", res.toString()); store.put("pin_hash", res.optString("pin_hash")); store.put("pin_salt", res.optString("pin_salt")); store.put("pin_iter", res.optInt("pin_iter", 120000).toString())
            _state.value = parse(res, enrolled = true)
            if (res.optBoolean("link_wanted")) runCatching { com.nexusgrid.workspace.remote.LinkService.wake(ctx) }
            AppControl.enforce(ctx, _state.value)
            LocationTracker.apply(ctx)
            com.nexusgrid.workspace.remote.LinkService.apply(ctx)
            if (isDeviceOwner()) { Provisioning.setupOwner(ctx); applyOwner(ctx) }
        }
    }

    /** The token from an enrolment QR, kept until the server has registered this phone. */
    fun setPendingEnrol(tok: String) { store.put("enrol", tok) }

    /** Registers a QR-enrolled phone (no person signed in). True when done (or nothing to do). */
    suspend fun finishEnrol(): Boolean {
        val enrol = store.get("enrol") ?: return true
        if (store.get("token") != null) { store.put("enrol", null); return true }
        return runCatching {
            val body = JSONObject().put("enrol", enrol).put("device_id", deviceId).put("manufacturer", Build.MANUFACTURER).put("model", Build.MODEL)
                .put("os_version", "Android ${Build.VERSION.RELEASE}").put("app_version", BuildConfig.VERSION_NAME).put("is_device_owner", isDeviceOwner())
            val res = Net.post("/app/api/launcher/v2/provision", body)
            store.put("token", res.optString("device_token")); store.put("enrol", null)
            store.put("policy", res.toString()); store.put("pin_hash", res.optString("pin_hash")); store.put("pin_salt", res.optString("pin_salt")); store.put("pin_iter", res.optInt("pin_iter", 120000).toString())
            _state.value = parse(res, enrolled = true)
            true
        }.getOrElse { e -> if (e is com.nexusgrid.workspace.data.ApiError && e.code == 403) store.put("enrol", null); false }
    }

    /** Device owner settings that need no activity (status bar / shade / quick settings). */
    fun applyOwner(c: Context) {
        if (BuildConfig.HMDM || !isDeviceOwner()) return
        val dpm = c.getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager
        val admin = ComponentName(c, NexusDeviceAdminReceiver::class.java)
        runCatching { dpm.setStatusBarDisabled(admin, _state.value.hideStatusBar || _state.value.allows("block_system_panel")) }
    }

    /** The per-device token (for the location uploads); null until enrolled. */
    fun deviceToken(): String? = if (::store.isInitialized) store.get("token") else null

    /** The kiosk PIN sent by the company's Google policy (managed configuration), checked offline. */
    private fun managedPinOk(pin: String): Boolean = runCatching {
        val r = (ctx.getSystemService(Context.RESTRICTIONS_SERVICE) as android.content.RestrictionsManager).applicationRestrictions
        val salt = r.getString("admin_pin_salt").orEmpty(); val want = r.getString("admin_pin_hash").orEmpty()
        if (salt.isBlank() || want.isBlank()) return false
        val iter = r.getString("admin_pin_iter")?.toIntOrNull() ?: 120000
        val h = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(PBEKeySpec(pin.toCharArray(), salt.chunked(2).map { it.toInt(16).toByte() }.toByteArray(), iter, 256)).encoded
        h.joinToString("") { "%02x".format(it) } == want
    }.getOrDefault(false)

    /** True when Google's policy gave this device a kiosk PIN. */
    fun hasManagedPin(): Boolean = runCatching {
        (ctx.getSystemService(Context.RESTRICTIONS_SERVICE) as android.content.RestrictionsManager).applicationRestrictions.getString("admin_pin_hash").isNullOrBlank().not()
    }.getOrDefault(false)

    /** Google-managed kiosk: the screen is locked to NEXUS-GRID but Google's app, not NEXUS-GRID, holds the lock. */
    fun googleKiosk(): Boolean = !isDeviceOwner() &&
        (ctx.getSystemService(Context.ACTIVITY_SERVICE) as android.app.ActivityManager).lockTaskModeState != android.app.ActivityManager.LOCK_TASK_MODE_NONE

    fun checkPin(pin: String): Boolean {
        if (managedPinOk(pin)) return true
        val salt = store.get("pin_salt") ?: return pin == "2468"      // not enrolled yet: factory default
        val want = store.get("pin_hash").orEmpty(); if (salt.isBlank() || want.isBlank()) return false      // enrolled, but IT set no PIN: nothing opens it
        return runCatching {
            val iter = store.get("pin_iter")?.toIntOrNull() ?: 120000
            val h = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(PBEKeySpec(pin.toCharArray(), salt.chunked(2).map { it.toInt(16).toByte() }.toByteArray(), iter, 256)).encoded
            java.security.MessageDigest.isEqual(h.joinToString("") { "%02x".format(it) }.toByteArray(), want.toByteArray())
        }.getOrDefault(false)
    }

    // ---- kiosk (lock task) ---------------------------------------------------------------------------------------------------
    fun isDeviceOwner(): Boolean = !BuildConfig.HMDM && !BuildConfig.PLAIN && (ctx.getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager).isDeviceOwnerApp(ctx.packageName)

    /** Packages allowed while locked: NEXUS-GRID, the browser used for sign-in, two-factor apps, and the apps IT shows on this device. */
    private fun lockTaskPackages(): Array<String> {
        val pm = ctx.packageManager
        val browser = pm.resolveActivity(Intent(Intent.ACTION_VIEW, android.net.Uri.parse("https://example.com")), 0)?.activityInfo?.packageName
        val s = _state.value
        val shown = AppControl.launchable(ctx).filter { s.appState(it) == "show" }
        return (listOf(ctx.packageName, "com.android.chrome") + listOfNotNull(browser) + AUTH_APPS + shown)
            .filter { it == ctx.packageName || runCatching { pm.getPackageInfo(it, 0) }.isSuccess }.distinct().toTypedArray()
    }

    fun applyKiosk(activity: Activity) {
        if (BuildConfig.HMDM || BuildConfig.PLAIN) return            // Headwind MDM owns the device: it does kiosk, status bar and restrictions
        val dpm = ctx.getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager
        val admin = ComponentName(ctx, NexusDeviceAdminReceiver::class.java)
        val owner = isDeviceOwner()
        // kiosk (lock task) is only applied when this app is the Device Owner (a managed tablet); a personal phone is never locked in
        val want = _state.value.kioskMode && owner
        if (owner) {
            runCatching { dpm.setLockTaskPackages(admin, lockTaskPackages()) }
            // inside kiosk: Home returns to NEXUS-GRID, power menu works, no notification shade / recents
            runCatching { if (Build.VERSION.SDK_INT >= 28) dpm.setLockTaskFeatures(admin, DevicePolicyManager.LOCK_TASK_FEATURE_HOME or DevicePolicyManager.LOCK_TASK_FEATURE_GLOBAL_ACTIONS or DevicePolicyManager.LOCK_TASK_FEATURE_KEYGUARD) }
            // the phone's own notification shade / quick settings: blocked only by policy; NEXUS-GRID's control centre stays available
            runCatching { dpm.setStatusBarDisabled(admin, _state.value.hideStatusBar || _state.value.allows("block_system_panel")) }
            applyRestrictions(dpm, admin)
        }
        if (want && !inKiosk) { inKiosk = true; runCatching { activity.startLockTask() } }
        if (!want && inKiosk) { inKiosk = false; runCatching { activity.stopLockTask() } }
    }

    private val RESTRICTIONS = mapOf(
        "sys_config_wifi" to listOf(android.os.UserManager.DISALLOW_CONFIG_WIFI), "sys_config_bluetooth" to listOf(android.os.UserManager.DISALLOW_CONFIG_BLUETOOTH),
        "sys_config_location" to listOf(android.os.UserManager.DISALLOW_CONFIG_LOCATION), "sys_config_tethering" to listOf(android.os.UserManager.DISALLOW_CONFIG_TETHERING),
        "sys_config_mobile" to listOf(android.os.UserManager.DISALLOW_CONFIG_MOBILE_NETWORKS), "sys_config_vpn" to listOf(android.os.UserManager.DISALLOW_CONFIG_VPN),
        "sys_config_datetime" to listOf(android.os.UserManager.DISALLOW_CONFIG_DATE_TIME), "sys_config_brightness" to listOf(android.os.UserManager.DISALLOW_CONFIG_BRIGHTNESS),
        "sys_adjust_volume" to listOf(android.os.UserManager.DISALLOW_ADJUST_VOLUME), "sys_usb_files" to listOf(android.os.UserManager.DISALLOW_USB_FILE_TRANSFER),
        "sys_external_media" to listOf(android.os.UserManager.DISALLOW_MOUNT_PHYSICAL_MEDIA), "sys_debugging" to listOf(android.os.UserManager.DISALLOW_DEBUGGING_FEATURES),
        "sys_factory_reset" to listOf(android.os.UserManager.DISALLOW_FACTORY_RESET), "sys_safe_boot" to listOf(android.os.UserManager.DISALLOW_SAFE_BOOT),
        "sys_add_user" to listOf(android.os.UserManager.DISALLOW_ADD_USER), "sys_accounts" to listOf(android.os.UserManager.DISALLOW_MODIFY_ACCOUNTS),
        "sys_calls" to listOf(android.os.UserManager.DISALLOW_OUTGOING_CALLS), "sys_sms" to listOf(android.os.UserManager.DISALLOW_SMS),
        "app_install" to listOf(android.os.UserManager.DISALLOW_INSTALL_APPS, android.os.UserManager.DISALLOW_INSTALL_UNKNOWN_SOURCES),
        "app_uninstall" to listOf(android.os.UserManager.DISALLOW_UNINSTALL_APPS), "app_control" to listOf(android.os.UserManager.DISALLOW_APPS_CONTROL),
    )

    /** Managed devices only: turn the dashboard's Block / Allow system rules into Android user restrictions. */
    private fun applyRestrictions(dpm: DevicePolicyManager, admin: ComponentName) {
        val s = _state.value
        RESTRICTIONS.forEach { (key, rs) ->
            // while NEXUS-GRID itself installs or removes an app IT asked for, keep that door open until the next sync
            val block = s.level(key) == "block" && !(key in setOf("app_install", "app_uninstall") && AppControl.busy)
            rs.forEach { r -> runCatching { if (block) dpm.addUserRestriction(admin, r) else dpm.clearUserRestriction(admin, r) } }
        }
        runCatching { dpm.setCameraDisabled(admin, s.level("sys_camera") == "block") }
        runCatching { dpm.setScreenCaptureDisabled(admin, s.level("sys_screen_capture") == "block") }
    }

    /** Leaves kiosk after the admin PIN; the next sync would re-apply it, so this only lasts until the next policy refresh. */
    fun exitKiosk(activity: Activity) {
        if (!isDeviceOwner()) {          // Google holds the kiosk: open Network & internet (Wi-Fi, mobile data, airplane mode) instead
            runCatching { activity.startActivity(Intent(android.provider.Settings.ACTION_WIRELESS_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
                .onFailure { runCatching { activity.startActivity(Intent(android.provider.Settings.ACTION_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) } }
            return
        }
        inKiosk = false; runCatching { activity.stopLockTask() }
    }
}

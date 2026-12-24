package com.nexusgrid.workspace.data

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.util.Base64
import androidx.browser.customtabs.CustomTabsIntent
import org.json.JSONObject
import java.math.BigInteger
import java.security.KeyFactory
import java.security.KeyPairGenerator
import java.security.SecureRandom
import java.security.interfaces.ECPrivateKey
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec
import java.security.spec.ECPoint
import java.security.spec.ECPublicKeySpec
import java.security.spec.PKCS8EncodedKeySpec
import javax.crypto.Cipher
import javax.crypto.KeyAgreement
import javax.crypto.Mac
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

/**
 * Sign-in in the phone's real browser (Custom Tab), session handed back to the app.
 * The app makes a one-time P-256 key; the server encrypts the hand-off to it (ECDH + HKDF-SHA256 + AES-GCM, bound to a random state),
 * so the nexusworkspace:// redirect is useless to anyone else.
 */
object Handoff {
    private lateinit var store: SecureStore
    private val SCHEME = if (com.nexusgrid.workspace.BuildConfig.PLAIN) "nexusapp" else "nexusworkspace"
    fun init(ctx: Context) { store = SecureStore(ctx, "nexus_handoff") }

    private fun b64e(b: ByteArray) = Base64.encodeToString(b, Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP)
    private fun b64d(s: String) = Base64.decode(s, Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP)
    private fun fixed(b: BigInteger): ByteArray { val a = b.toByteArray(); return when { a.size == 32 -> a; a.size > 32 -> a.copyOfRange(a.size - 32, a.size); else -> ByteArray(32 - a.size) + a } }

    fun start(ctx: Context) {
        val kp = KeyPairGenerator.getInstance("EC").apply { initialize(ECGenParameterSpec("secp256r1")) }.generateKeyPair()
        val w = (kp.public as ECPublicKey).w
        val pub = byteArrayOf(4) + fixed(w.affineX) + fixed(w.affineY)
        val state = b64e(ByteArray(24).also { SecureRandom().nextBytes(it) })
        store.put("state", state); store.put("key", b64e(kp.private.encoded)); store.put("pub", b64e(kp.public.encoded))
        val url = Uri.parse("${Net.BASE}/app/api/app-handoff?pub=${b64e(pub)}&state=$state" + if (com.nexusgrid.workspace.BuildConfig.PLAIN) "&to=app" else "")
        runCatching { CustomTabsIntent.Builder().setShowTitle(true).build().launchUrl(ctx, url) }
            .onFailure { ctx.startActivity(Intent(Intent.ACTION_VIEW, url).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
    }

    /** Returns true when [uri] was our sign-in hand-off and the session is now stored. */
    fun handle(uri: Uri?): Boolean {
        if (uri == null || uri.scheme != SCHEME || uri.host != "signin") return false
        val state = store.get("state") ?: return false
        if (uri.getQueryParameter("state") != state) return false
        return runCatching {
            val priv = KeyFactory.getInstance("EC").generatePrivate(PKCS8EncodedKeySpec(b64d(store.get("key")!!))) as ECPrivateKey
            val e = b64d(uri.getQueryParameter("epk")!!)
            val point = ECPoint(BigInteger(1, e.copyOfRange(1, 33)), BigInteger(1, e.copyOfRange(33, 65)))
            val serverPub = KeyFactory.getInstance("EC").generatePublic(ECPublicKeySpec(point, priv.params))
            val shared = KeyAgreement.getInstance("ECDH").apply { init(priv); doPhase(serverPub, true) }.generateSecret()
            // HKDF-SHA256 (extract with the state as salt, expand one block)
            val prk = Mac.getInstance("HmacSHA256").apply { init(SecretKeySpec(state.toByteArray(), "HmacSHA256")) }.doFinal(shared)
            val okm = Mac.getInstance("HmacSHA256").apply { init(SecretKeySpec(prk, "HmacSHA256")) }.doFinal("nexus-app-handoff-v1".toByteArray() + byteArrayOf(1))
            val c = Cipher.getInstance("AES/GCM/NoPadding").apply {
                init(Cipher.DECRYPT_MODE, SecretKeySpec(okm, "AES"), GCMParameterSpec(128, b64d(uri.getQueryParameter("n")!!))); updateAAD(state.toByteArray())
            }
            val o = JSONObject(String(c.doFinal(b64d(uri.getQueryParameter("ct")!!))))
            Net.setSession(o.getString("sid"), o.optString("cf"), o.optLong("max_age", 7 * 86400L))
            true
        }.getOrDefault(false).also { store.put("state", null); store.put("key", null); store.put("pub", null) }
    }
}

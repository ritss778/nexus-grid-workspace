package com.nexusgrid.workspace.data

import android.content.Context
import android.webkit.CookieManager
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.withContext
import okhttp3.Cookie
import okhttp3.CookieJar
import okhttp3.HttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.TimeUnit

class AuthExpired(val detail: String = "") : Exception("Sign in again")
class ApiError(val code: Int, msg: String) : Exception(msg)

data class Me(val username: String, val name: String, val role: String, val superadmin: Boolean, val hr: Boolean, val perms: Map<String, String>, val consoles: Set<String>,
              val division: String = "", val manager: Boolean = false) {
    private val rank = mapOf("none" to 0, "read" to 1, "modify" to 2, "full" to 3)
    fun can(area: String, need: String = "read") = superadmin || (rank[perms[area] ?: "none"] ?: 0) >= (rank[need] ?: 1)
}

sealed interface Auth { data object Unknown : Auth; data object SignedOut : Auth; data class SignedIn(val me: Me) : Auth }

/** One signed-in HTTP client: cookies (Cloudflare Access + dashboard session) kept encrypted, CSRF added on changes. */
object Net {
    const val HOST = "home.example.com"
    const val BASE = "https://$HOST"
    private lateinit var store: SecureStore
    private val cookies = HashMap<String, Cookie>()
    private var csrf = ""
    /** Started without reaching the dashboard, with a saved session. */
    val offline = MutableStateFlow(false)
    private val _auth = MutableStateFlow<Auth>(Auth.Unknown)
    val auth: StateFlow<Auth> = _auth

    val client: OkHttpClient by lazy {
        OkHttpClient.Builder().followRedirects(false).followSslRedirects(false)
            .connectTimeout(15, TimeUnit.SECONDS).readTimeout(45, TimeUnit.SECONDS)
            .cookieJar(object : CookieJar {
                override fun saveFromResponse(url: HttpUrl, cookies: List<Cookie>) { if (url.host != HOST) return; synchronized(this@Net) { cookies.forEach { this@Net.cookies[it.name] = it }; persist() } }
                override fun loadForRequest(url: HttpUrl): List<Cookie> = synchronized(this@Net) {
                    val now = System.currentTimeMillis()
                    cookies.values.filter { it.expiresAt > now && it.matches(url) }
                }
            })
            .apply { if (Demo.enabled) addInterceptor(Demo.interceptor) }     // demo edition: answered from the built-in dataset
            .build()
    }

    fun init(ctx: Context) {
        store = SecureStore(ctx, "nexus_net")
        runCatching {
            JSONArray(store.get("cookies") ?: "[]").let { a ->
                for (i in 0 until a.length()) a.getJSONObject(i).takeIf { it.getLong("e") > System.currentTimeMillis() }?.let { o ->
                    cookies[o.getString("n")] = Cookie.Builder().name(o.getString("n")).value(o.getString("v")).domain(HOST).path("/").secure().httpOnly()
                        .expiresAt(o.getLong("e")).build()
                }
            }
        }
    }

    private fun persist() {
        val a = JSONArray()
        cookies.values.forEach { a.put(JSONObject().put("n", it.name).put("v", it.value).put("e", it.expiresAt)) }
        store.put("cookies", a.toString())
    }

    /** Same as [exportToWebView] but waits until the WebView has really stored them (load the page only after this). */
    suspend fun exportToWebViewAwait() = kotlinx.coroutines.withContext(Dispatchers.Main) {
        val cm = CookieManager.getInstance(); cm.setAcceptCookie(true)
        val list = synchronized(this@Net) { cookies.values.toList() }
        list.forEach { c ->
            kotlinx.coroutines.withTimeoutOrNull(3000) {
                kotlinx.coroutines.suspendCancellableCoroutine<Unit> { k -> cm.setCookie(BASE, "${c.name}=${c.value}; Path=/; Secure; HttpOnly") { if (k.isActive) k.resumeWith(Result.success(Unit)) } }
            }
        }
        cm.flush()
    }

    /** Put our cookies into the WebView (so in-app pages open already signed in). */
    fun exportToWebView() {
        val cm = CookieManager.getInstance(); cm.setAcceptCookie(true)
        synchronized(this) { cookies.values.forEach { cm.setCookie(BASE, "${it.name}=${it.value}; Path=/; Secure; HttpOnly") } }
        cm.flush()
    }

    /** Session handed over from the browser sign-in: the dashboard session and (when present) the Cloudflare Access token. */
    fun setSession(sid: String, cf: String, maxAgeSec: Long) {
        val exp = System.currentTimeMillis() + maxAgeSec * 1000
        synchronized(this) {
            cookies["nexus_sid"] = Cookie.Builder().name("nexus_sid").value(sid).domain(HOST).path("/").secure().httpOnly().expiresAt(exp).build()
            if (cf.isNotBlank()) cookies["CF_Authorization"] = Cookie.Builder().name("CF_Authorization").value(cf).domain(HOST).path("/").secure().httpOnly()
                .expiresAt(System.currentTimeMillis() + 24 * 3600_000L).build()
            persist()
        }
    }

    fun signOutLocal() {
        synchronized(this) { cookies.clear(); csrf = ""; persist() }
        CookieManager.getInstance().removeAllCookies(null)
        _auth.value = Auth.SignedOut
    }

    /** Status + whole body, read off the main thread (a chunked/gzipped body is still streaming when execute() returns). */
    private class Res(val code: Int, val body: String)
    private suspend fun exec(req: Request): Res = withContext(Dispatchers.IO) { client.newCall(req).execute().use { Res(it.code, it.body.string()) } }

    private fun check(r: Res): String {
        val body = r.body
        if (r.code in 300..399 || r.code == 401) throw AuthExpired(runCatching { JSONObject(body).optString("detail") }.getOrDefault(""))
        if (r.code >= 400) {
            val msg = runCatching { JSONObject(body).optString("detail", body) }.getOrDefault(body).take(200)
            throw ApiError(r.code, msg.ifBlank { "Error ${r.code}" })
        }
        if (body.trimStart().startsWith("<")) throw AuthExpired()      // Cloudflare / login page instead of JSON
        return body
    }

    suspend fun get(path: String): String = check(exec(Request.Builder().url(BASE + path).header("Accept", "application/json").build()))
    suspend fun getObj(path: String) = JSONObject(get(path))
    /** Stream a file from the dashboard into [out] (phone storage); returns the bytes written. */
    suspend fun saveTo(path: String, out: java.io.File, headers: Map<String, String> = emptyMap()): Long = withContext(Dispatchers.IO) {
        val b = Request.Builder().url(BASE + path); headers.forEach { (k, v) -> b.header(k, v) }
        client.newCall(b.build()).execute().use { r ->
            if (r.code in 300..399 || r.code == 401) throw AuthExpired()
            if (r.code >= 400) throw ApiError(r.code, "Error ${r.code}")
            val tmp = java.io.File(out.parentFile, ".${out.name}.part")
            val n = try { r.body.byteStream().use { i -> tmp.outputStream().use { o -> i.copyTo(o, 64 * 1024) } } } catch (e: Throwable) { tmp.delete(); throw e }
            if (!tmp.renameTo(out)) { tmp.delete(); throw java.io.IOException("Couldn't save ${out.name}") }
            n
        }
    }
    suspend fun post(path: String, body: JSONObject = JSONObject(), headers: Map<String, String> = emptyMap()): JSONObject {
        val b = Request.Builder().url(BASE + path).header("Accept", "application/json").header("X-CSRF-Token", csrf)
        headers.forEach { (k, v) -> b.header(k, v) }
        val text = check(exec(b.post(body.toString().toRequestBody("application/json".toMediaType())).build()))
        return if (text.isBlank()) JSONObject() else JSONObject(text)
    }

    private suspend fun send(method: String, path: String, body: JSONObject?): JSONObject {
        val rb = (body ?: JSONObject()).toString().toRequestBody("application/json".toMediaType())
        val b = Request.Builder().url(BASE + path).header("Accept", "application/json").header("X-CSRF-Token", csrf).method(method, if (method == "DELETE" && body == null) null else rb)
        val text = check(exec(b.build()))
        return if (text.isBlank()) JSONObject() else runCatching { JSONObject(text) }.getOrDefault(JSONObject())
    }
    /** Raw bytes (a file upload) with extra headers; the answer as JSON (empty object when there is none). */
    suspend fun postBytes(path: String, bytes: ByteArray, contentType: String, headers: Map<String, String> = emptyMap()): JSONObject = postBody(path, bytes.toRequestBody(contentType.toMediaType()), headers)
    /** A big file, sent as it is read: never whole in memory. */
    suspend fun postStream(path: String, size: Long, contentType: String, headers: Map<String, String> = emptyMap(), open: () -> java.io.InputStream): JSONObject = postBody(path, object : okhttp3.RequestBody() {
        override fun contentType() = runCatching { contentType.toMediaType() }.getOrDefault("application/octet-stream".toMediaType())
        override fun contentLength() = size
        override fun writeTo(sink: okio.BufferedSink) { open().use { i -> val b = ByteArray(1 shl 16); while (true) { val n = i.read(b); if (n < 0) break; sink.write(b, 0, n) } } }
    }, headers)
    private suspend fun postBody(path: String, body: okhttp3.RequestBody, headers: Map<String, String>): JSONObject {
        val b = Request.Builder().url(BASE + path).header("Accept", "application/json").header("X-CSRF-Token", csrf)
        headers.forEach { (k, v) -> b.header(k, v) }
        val text = check(exec(b.post(body).build()))
        return if (text.isBlank()) JSONObject() else runCatching { JSONObject(text) }.getOrDefault(JSONObject())
    }
    suspend fun put(path: String, body: JSONObject = JSONObject()) = send("PUT", path, body)
    suspend fun delete(path: String) = send("DELETE", path, null)

    /** Ask the server who we are; updates [auth]. */
    suspend fun refreshMe(): Me? = try {
        val o = getObj("/app/api/me"); csrf = o.optString("csrf")
        val u = o.getJSONObject("user"); val p = o.optJSONObject("perms") ?: JSONObject(); val c = o.optJSONObject("consoles") ?: JSONObject()
        val me = Me(u.optString("username"), u.optString("name"), u.optString("role"), u.optBoolean("superadmin"), u.optBoolean("hr"),
            p.keys().asSequence().associateWith { p.optString(it) }, c.keys().asSequence().toSet(),
            u.optString("division").takeIf { it != "null" } ?: "", u.optBoolean("manager"))
        offline.value = false; _auth.value = Auth.SignedIn(me); me
    } catch (_: AuthExpired) { offline.value = false; _auth.value = Auth.SignedOut; null }
    catch (_: Exception) {
        // no network is not "signed out": the saved session stays, and the sign-in screen offers "Try again"
        if (_auth.value is Auth.Unknown) { if (com.nexusgrid.workspace.BuildConfig.PLAIN && synchronized(this) { cookies.containsKey("nexus_sid") }) offline.value = true else _auth.value = Auth.SignedOut }
        null
    }
}

fun JSONArray.objs(): List<JSONObject> = (0 until length()).mapNotNull { optJSONObject(it) }

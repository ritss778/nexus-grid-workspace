package com.nexusgrid.workspace.data

import android.content.Context
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import com.nexusgrid.workspace.BuildConfig
import okhttp3.Interceptor
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Protocol
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayInputStream

/**
 * Demo edition (build flavour "demo"): the app never talks to a server. Every API call is answered from the fictional
 * dataset in assets/demo/api.json (organisation "Aurora Trading Group"), and the web dashboard is served from
 * assets/web — so every screen works offline, anywhere, with nothing real in it. Changes are accepted but not kept.
 * The same matching rules are implemented in demo/build/serve.py (used to test the dataset in a browser).
 *
 * NEXUS-GRID WORKSPACE · Property of NEXUS-GRIDS · Author: Ritesh Vyas
 */
object Demo {
    val enabled: Boolean get() = BuildConfig.DEMO
    private lateinit var app: Context
    private val data: JSONObject by lazy { JSONObject(app.assets.open("demo/api.json").bufferedReader().use { it.readText() }) }
    private val routes: JSONObject by lazy { data.getJSONObject("routes") }
    private val patterns: JSONArray by lazy { data.optJSONArray("patterns") ?: JSONArray() }
    private const val SAVED = """{"ok":true,"demo":true,"message":"Demo mode — changes are not saved."}"""

    fun init(ctx: Context) { app = ctx.applicationContext }

    private val DATE = Regex("\\b(20\\d\\d)-(\\d\\d)-(\\d\\d)")
    private val shiftDays: Long by lazy {
        runCatching { java.time.temporal.ChronoUnit.DAYS.between(java.time.LocalDate.parse(data.optString("generated")), java.time.LocalDate.now()) }.getOrDefault(0L)
    }

    /** Every date moved forward by the days since the data was generated, so "upcoming" always means upcoming. */
    private fun fresh(text: String): String = if (shiftDays <= 0) text else DATE.replace(text) { m ->
        runCatching { java.time.LocalDate.of(m.groupValues[1].toInt(), m.groupValues[2].toInt(), m.groupValues[3].toInt()).plusDays(shiftDays).toString() }.getOrDefault(m.value)
    }

    /** (status, JSON text) for one API request. */
    fun api(method: String, pathAndQuery: String): Pair<Int, String> {
        if (method != "GET" && method != "HEAD") return 200 to SAVED
        val path = pathAndQuery.substringBefore('?')
        val exact = routes.opt("GET $pathAndQuery") ?: routes.opt("GET $path")
        if (exact != null) return 200 to fresh(exact.toString())
        routes.keys().asSequence().firstOrNull { it.startsWith("GET $path?") }?.let { return 200 to fresh(routes.get(it).toString()) }
        val segs = path.split('/')
        for (i in 0 until patterns.length()) {
            val p = patterns.getJSONArray(i)
            val ps = p.getString(1).split('/')
            if (ps.size == segs.size && ps.indices.all { ps[it] == "*" || ps[it] == segs[it] }) return 200 to fresh(p.get(2).toString())
        }
        return when {
            path.endsWith("/photo") || path.contains("/snap/") || path.endsWith(".png") || path.endsWith(".jpg") -> 404 to """{"detail":"No picture in demo mode"}"""
            path == "/app/api/prom/query" || path == "/app/api/prom/query_range" ->
                200 to """{"status":"success","data":{"resultType":"vector","result":[{"metric":{},"value":[${System.currentTimeMillis() / 1000},"${(20..80).random()}"]}]}}"""
            path.startsWith("/app/api/console/") -> 200 to (routes.opt("GET " + segs.take(5).joinToString("/") + "/overview")?.toString() ?: "[]")
            else -> 200 to "{}"
        }
    }

    /** A camera picture for CCTV snapshots and live views: one of the bundled demo scenes, by channel. */
    fun camera(path: String): ByteArray? {
        if (!(path.contains("/cctv/snap/") || path.contains("/cctv/mjpeg/"))) return null
        val ch = Regex("/(\\d+)").findAll(path).lastOrNull()?.groupValues?.get(1)?.toIntOrNull() ?: 1
        return runCatching { app.assets.open("demo/cam${(ch - 1).mod(4) + 1}.png").use { it.readBytes() } }.getOrNull()
    }

    /** OkHttp: answer every request to the workspace address from the dataset (native screens, pictures). */
    val interceptor = Interceptor { chain ->
        val req = chain.request()
        if (!enabled || req.url.host != Net.HOST) return@Interceptor chain.proceed(req)
        val pq = req.url.encodedPath + (req.url.encodedQuery?.let { "?$it" } ?: "")
        camera(pq)?.let { png ->
            return@Interceptor Response.Builder().request(req).protocol(Protocol.HTTP_1_1).code(200).message("OK")
                .body(png.toResponseBody("image/png".toMediaType())).build()
        }
        val (code, body) = if (pq.startsWith("/app/api/") || pq.startsWith("/api/") || pq.startsWith("/app/svc/") || pq.startsWith("/files/api/") || pq.startsWith("/portal/onboard")) api(req.method, pq.replaceFirst(Regex("^/api/"), "/app/api/"))
                           else 200 to "{}"
        Response.Builder().request(req).protocol(Protocol.HTTP_1_1).code(code).message(if (code == 200) "OK" else "Not Found")
            .body(body.toResponseBody("application/json".toMediaType())).build()
    }

    /** WebView: the web dashboard from assets/web, its API calls from the dataset. */
    fun intercept(r: WebResourceRequest?): WebResourceResponse? {
        if (!enabled || r == null || r.url.host != Net.HOST) return null
        val path = r.url.encodedPath ?: "/"
        val query = r.url.encodedQuery?.let { "?$it" } ?: ""
        camera(path)?.let { return WebResourceResponse("image/png", null, ByteArrayInputStream(it)) }
        if (path.startsWith("/app/api/") || path.startsWith("/app/auth/") || path.startsWith("/app/svc/") || path.startsWith("/portal/onboard") || path.startsWith("/files/api/")) {
            val (code, body) = if (path.startsWith("/app/auth/")) 204 to "" else api(r.method, path + query)
            return WebResourceResponse("application/json", "utf-8", code, if (code == 200) "OK" else if (code == 204) "No Content" else "Not Found",
                mapOf("Cache-Control" to "no-store"), ByteArrayInputStream(body.toByteArray()))
        }
        val file = when {
            path.startsWith("/app/") -> "web/" + path.removePrefix("/app/")
            path.matches(Regex("^/[^/]+\\.(svg|png|ico|webmanifest|js|json)$")) -> "web$path"
            else -> "web/index.html"                    // every page of the single-page app
        }
        val bytes = runCatching { app.assets.open(file).use { it.readBytes() } }.getOrNull()
            ?: runCatching { app.assets.open("web/index.html").use { it.readBytes() } }.getOrNull() ?: return null
        val mime = when (file.substringAfterLast('.', "")) {
            "html" -> "text/html"; "js" -> "text/javascript"; "css" -> "text/css"; "svg" -> "image/svg+xml"; "png" -> "image/png"
            "webp" -> "image/webp"; "json", "webmanifest" -> "application/json"; "woff2" -> "font/woff2"; "ico" -> "image/x-icon"; else -> "application/octet-stream"
        }
        return WebResourceResponse(mime, "utf-8", ByteArrayInputStream(bytes))
    }
}

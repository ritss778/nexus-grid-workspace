package com.nexusgrid.workspace.ui

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap

/**
 * Asks the dashboard page underneath a native screen to run an async function and waits for its answer.
 * Used by the native consoles: the page's window.GA_CON (frontend/src/lib/consoleBridge.ts) runs the console specs and
 * posts {ok, data | error, status} back with bridge op "res" (DashboardHost.handle → [done]).
 */
class WebCallError(val status: Int, msg: String) : Exception(msg)

object WebCall {
    private val pending = ConcurrentHashMap<String, CompletableDeferred<JSONObject>>()

    fun done(rid: String, r: JSONObject?) { pending.remove(rid)?.complete(r ?: JSONObject().put("ok", false).put("error", "No answer")) }

    /** Calls GA_CON.[fn](args…) in the page; returns its data (JSONObject, JSONArray, or null). Throws [WebCallError] (status 423 = console locked). */
    suspend fun con(nav: NativeNav, fn: String, vararg args: Any?, timeoutMs: Long = 90_000): Any? {
        val rid = UUID.randomUUID().toString()
        val d = CompletableDeferred<JSONObject>(); pending[rid] = d
        val a = JSONArray(); args.forEach { a.put(it ?: JSONObject.NULL) }
        val q = JSONObject.quote(rid)
        val js = "(()=>{if(window.GA_CON_CALL)return GA_CON_CALL($q,${JSONObject.quote(fn)},$a);" +
            "window.NexusLauncher&&NexusLauncher.postMessage(JSON.stringify({id:-1,op:'res',rid:$q,data:{ok:false,error:'The dashboard is still loading. Try again in a moment.'}}));return 0})()"
        try {
            withContext(Dispatchers.Main) { nav.js(js) }
            val r = withTimeout(timeoutMs) { d.await() }
            if (!r.optBoolean("ok")) throw WebCallError(r.optInt("status"), r.optString("error").ifBlank { "Something went wrong" })
            return r.opt("data").takeIf { it != JSONObject.NULL }
        } catch (e: kotlinx.coroutines.TimeoutCancellationException) {
            throw WebCallError(0, "The console did not answer in time. Try again.")
        } finally { pending.remove(rid) }
    }

    suspend fun obj(nav: NativeNav, fn: String, vararg args: Any?) = con(nav, fn, *args) as? JSONObject ?: JSONObject()
    suspend fun arr(nav: NativeNav, fn: String, vararg args: Any?) = con(nav, fn, *args) as? JSONArray ?: JSONArray()
}

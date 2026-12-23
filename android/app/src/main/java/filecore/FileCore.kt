package filecore

import org.json.JSONArray
import org.json.JSONObject

/** The shared file engine (Rust, folder filecore/): archives with passwords, bulk rename, comparing, disk usage, duplicates. Works on real paths of this device. */
object FileCore {
    val ready: Boolean = runCatching { System.loadLibrary("nexus_files"); true }.getOrDefault(false)
    @JvmStatic external fun call(input: String): String
    @JvmStatic external fun cancel(job: Long)
    @JvmStatic external fun progress(job: Long): String

    class Failed(message: String, val password: String) : Exception(message)

    /** Runs one operation; call it off the main thread. */
    fun run(op: String, vararg a: Pair<String, Any?>): JSONObject {
        if (!ready) throw Failed("This phone can't run the file engine.", "")
        val o = JSONObject().put("op", op); a.forEach { (k, v) -> if (v != null) o.put(k, if (v is Collection<*>) JSONArray(v) else v) }
        val r = JSONObject(call(o.toString()))
        if (!r.optBoolean("ok")) throw Failed(r.optString("error", "That didn't work."), r.optString("password"))
        return r.getJSONObject("data")
    }
}

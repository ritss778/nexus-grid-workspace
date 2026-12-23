package com.nexusgrid.workspace.ui.screens

import kotlinx.coroutines.runBlocking
import java.io.File

/** Debug builds only. Runs the file tools on the emulator's own storage: app_process -Djava.library.path=… / com.nexusgrid.workspace.ui.screens.FileSelfTest */
object FileSelfTest {
    private var bad = 0
    private fun ok(what: String, good: Boolean, more: Any? = "") { println((if (good) "ok   " else "FAIL ") + what + (if (good) "" else " $more")); if (!good) bad++ }
    @JvmStatic fun main(a: Array<String>) = runBlocking {
        @Suppress("DEPRECATION") val root = File(android.os.Environment.getExternalStorageDirectory(), "NexusTest").apply { deleteRecursively(); mkdirs() }
        val t = FileTool(true, "@phone"); val d = "NexusTest"
        try {
            File(root, "a/sub").mkdirs(); File(root, "b").mkdirs(); File(root, "a/one.txt").writeText("hello"); File(root, "a/sub/two é.txt").writeText("x".repeat(5000)); File(root, "b/one.txt").writeText("other!"); File(root, "copy.txt").writeText("x".repeat(5000))
            ok("engine loads", filecore.FileCore.ready)
            for ((f, pw) in listOf("zip" to "", "zip" to "secret1", "7z" to "secret1", "tar.gz" to "")) {
                val n = t.compress(d, listOf("a"), "t-$f-${pw.length}", f, 5, pw, 0); ok("compress $n", File(root, n).length() > 50); FileTool.forget()
                if (pw.isNotBlank()) { ok("$n asks", runCatching { t.listInside("$d/$n", "") }.exceptionOrNull() is Locked); ok("$n wrong", (runCatching { t.unlock("$d/$n", "nope") }.exceptionOrNull() as? Locked)?.wrong == true, runCatching { t.unlock("$d/$n", "nope") }); t.unlock("$d/$n", pw) }
                val l = t.listInside("$d/$n", "a").getJSONArray("items"); ok("$n opens like a folder", l.length() == 2, l)
                val x = t.extract("$d/$n", emptyList()); ok("$n extracts to $x", File(root, x).walkTopDown().any { it.name == "two é.txt" && it.length() == 5000L }, x); File(root, x).deleteRecursively()
            }
            val one = t.extract("$d/t-zip-0.zip", listOf("a/one.txt")); ok("one entry", File(root, "$one/a/one.txt").readTextOr() == "hello", one)
            t.compress(d, listOf("copy.txt"), "parts", "7z", 1, "", 10).let { ok("split 7z", File(root, "$it").exists() || root.list()!!.any { n -> n.startsWith("parts") }, root.list()!!.toList()) }
            t.duplicates(d).let { (w, g) -> ok("duplicates", g.any { it.second.containsAll(listOf("copy.txt", "a/sub/two é.txt")) } && w >= 5000, g) }
            t.usage(d).let { (n, r) -> ok("usage", n > 10000 && r.any { it.first == "a" && it.second }, r) }
            t.compare("$d/a", "$d/b", true).let { (n, r) -> ok("compare", n >= 2, r) }
            File(root, "r").mkdirs(); listOf("1.jpg", "2.jpg").forEach { File(root, "r/$it").writeText(it) }
            val items = listOf("1.jpg", "2.jpg").map { org.json.JSONObject().put("name", it).put("dir", false).put("mtime", 0) }
            val o = t.names(items, org.json.JSONObject().put("kind", "pattern").put("pattern", "Site {n:3}").put("start", 1), false, emptyList()); val s = o.getJSONArray("steps")
            t.rename("$d/r", emptyList(), (0 until s.length()).map { s.getJSONArray(it).let { p -> p.getString(0) to p.getString(1) } }); ok("bulk rename", File(root, "r").list()!!.sorted() == listOf("Site 001.jpg", "Site 002.jpg"), File(root, "r").list()!!.toList())
            ok("stays inside the storage", runCatching { t.usage("../../../data") }.isFailure)
        } catch (x: Throwable) { bad++; x.printStackTrace(System.out) } finally { root.deleteRecursively() }
        println(if (bad == 0) "ALL PASSED" else "$bad FAILED"); System.exit(if (bad == 0) 0 else 1)
    }
    private fun File.readTextOr() = runCatching { readText() }.getOrNull()
}

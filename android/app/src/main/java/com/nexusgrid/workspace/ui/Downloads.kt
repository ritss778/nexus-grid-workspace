package com.nexusgrid.workspace.ui

import android.content.ContentValues
import android.content.Context
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.util.Base64
import android.widget.Toast
import com.nexusgrid.workspace.policy.Policy
import java.io.File

/**
 * Saves a file the dashboard page built itself (a CSV export, a report…) into the phone's Downloads folder.
 * The page hands it over through the bridge because Android's download manager can only fetch real web addresses, not the page's
 * in-memory files (blob: / data:). Android 10+ needs no storage permission for this; older phones get the app's own Downloads folder.
 */
object Downloads {
    private const val MAX = 25 * 1024 * 1024

    /** Returns null when saved, else a message for the page. */
    fun save(ctx: Context, rawName: String, mime: String, b64: String): String? {
        if (!Policy.state.value.canChange("files_save")) return "Saving files is turned off on this device."
        val bytes = runCatching { Base64.decode(b64, Base64.DEFAULT) }.getOrNull() ?: return "The file could not be read."
        if (bytes.size > MAX) return "The file is too large to save here."
        val name = rawName.replace(Regex("[\\\\/:*?\"<>|\\u0000-\\u001f]"), "_").trim().trimStart('.').take(120).ifBlank { "download" }
        val type = mime.takeIf { Regex("^[\\w.+-]+/[\\w.+-]+$").matches(it) } ?: "application/octet-stream"
        val where = runCatching {
            if (Build.VERSION.SDK_INT >= 29) {
                val v = ContentValues().apply {
                    put(MediaStore.Downloads.DISPLAY_NAME, name); put(MediaStore.Downloads.MIME_TYPE, type)
                    put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS); put(MediaStore.Downloads.IS_PENDING, 1)
                }
                val uri = ctx.contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v) ?: error("no uri")
                runCatching { ctx.contentResolver.openOutputStream(uri)!!.use { it.write(bytes) } }.onFailure { runCatching { ctx.contentResolver.delete(uri, null, null) }; throw it }
                ctx.contentResolver.update(uri, ContentValues().apply { put(MediaStore.Downloads.IS_PENDING, 0) }, null, null)
                "Downloads"
            } else {
                val dir = ctx.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS) ?: error("no folder")
                File(dir, name).writeBytes(bytes)
                dir.absolutePath
            }
        }.getOrElse { return "Could not save the file." }
        android.os.Handler(android.os.Looper.getMainLooper()).post { Toast.makeText(ctx, "Saved $name to $where", Toast.LENGTH_LONG).show() }
        return null
    }

    /** A file the dashboard serves at [path] (signed-in), fetched by Android's download manager into Downloads. Null when started, else a message. */
    fun fetch(ctx: Context, path: String, rawName: String): String? {
        if (!Policy.state.value.canChange("files_save")) return "Saving files is turned off on this device."
        val url = if (path.startsWith("http")) path else com.nexusgrid.workspace.data.Net.BASE + (if (path.startsWith("/")) path else "/$path")
        if (!url.startsWith(com.nexusgrid.workspace.data.Net.BASE + "/")) return "Only files from the dashboard can be saved here."
        val name = rawName.replace(Regex("[\\\\/:*?\"<>|\\u0000-\\u001f]"), "_").trim().trimStart('.').take(120).ifBlank { "download" }
        return runCatching {
            val req = android.app.DownloadManager.Request(android.net.Uri.parse(url))
                .addRequestHeader("Cookie", android.webkit.CookieManager.getInstance().getCookie(url) ?: "")
                .setTitle(name).setNotificationVisibility(android.app.DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                .apply { if (Build.VERSION.SDK_INT >= 29 || !com.nexusgrid.workspace.BuildConfig.PLAIN) setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name) else setDestinationInExternalFilesDir(ctx, Environment.DIRECTORY_DOWNLOADS, name) }
            (ctx.getSystemService(Context.DOWNLOAD_SERVICE) as android.app.DownloadManager).enqueue(req)
            android.os.Handler(android.os.Looper.getMainLooper()).post { Toast.makeText(ctx, "Downloading $name…", Toast.LENGTH_SHORT).show() }
            null
        }.getOrElse { "Could not start the download." }
    }
}

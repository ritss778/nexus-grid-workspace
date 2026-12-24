package com.nexusgrid.workspace

import android.app.Application
import coil3.ImageLoader
import coil3.SingletonImageLoader
import coil3.network.okhttp.OkHttpNetworkFetcherFactory
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.policy.Policy

class NexusApp : Application(), SingletonImageLoader.Factory {
    override fun onCreate() {
        super.onCreate()
        val old = Thread.getDefaultUncaughtExceptionHandler()
        Thread.setDefaultUncaughtExceptionHandler { t, e -> runCatching { Failsafe.recordCrash(this) }
            runCatching { if (!BuildConfig.PLAIN && com.nexusgrid.workspace.policy.Policy.deviceToken().isNullOrBlank()) { com.nexusgrid.workspace.policy.Provisioning.report("crash", e); Thread.sleep(1500) } }
            old?.uncaughtException(t, e) }
        Net.init(this)
        com.nexusgrid.workspace.data.Demo.init(this)
        if (com.nexusgrid.workspace.data.Demo.enabled)
            android.widget.Toast.makeText(this, "NEXUS-GRID demo — all data is fictional", android.widget.Toast.LENGTH_LONG).show()
        com.nexusgrid.workspace.data.Handoff.init(this)
        com.nexusgrid.workspace.data.KiloStore.init(this)
        Policy.init(this)
        com.nexusgrid.workspace.ui.DashTheme.init(this)
        com.nexusgrid.workspace.ui.NativeRoutes.init(this)
        com.nexusgrid.workspace.data.Updater.start(this)
    }

    // pictures (CCTV snapshots, photos) go through the same signed-in HTTP client as the API
    override fun newImageLoader(context: android.content.Context): ImageLoader =
        ImageLoader.Builder(context).components { add(OkHttpNetworkFetcherFactory(callFactory = { Net.client })); add(coil3.svg.SvgDecoder.Factory()) }.build()
}

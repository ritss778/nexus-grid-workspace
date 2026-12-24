package com.nexusgrid.workspace.ui.kit

import androidx.compose.runtime.*
import com.nexusgrid.workspace.data.ApiError
import com.nexusgrid.workspace.data.AuthExpired
import com.nexusgrid.workspace.data.Net
import kotlinx.coroutines.delay

/** Data for a native screen: loads now, optionally every [every] ms, and again when [reload] is called. */
class Loaded<T>(val value: T?, val error: String?, val loading: Boolean, val reload: () -> Unit)

@Composable
fun <T> rememberLoad(key: Any? = Unit, every: Long = 0, block: suspend () -> T): Loaded<T> {
    var value by remember(key) { mutableStateOf<T?>(null) }
    var error by remember(key) { mutableStateOf<String?>(null) }
    var loading by remember(key) { mutableStateOf(value == null) }
    var tick by remember(key) { mutableIntStateOf(0) }
    // batch 65: "loading" (which pull-to-refresh spinners show) only for the first load and a refresh the person asked for, never for the quiet timed refresh
    var asked by remember(key) { mutableStateOf(false) }
    LaunchedEffect(key, tick) {
        while (true) {
            loading = value == null || asked
            try { value = block(); error = null }
            catch (_: AuthExpired) { error = "Your session ended - sign in again."; Net.refreshMe() }
            catch (e: ApiError) { error = if (e.code == 403) "This is not part of your access." else (e.message ?: "Something went wrong") }
            catch (e: kotlinx.coroutines.CancellationException) { throw e }
            catch (e: Exception) { if (value == null) error = "Can't reach the dashboard. Check the connection." }
            loading = false; asked = false
            if (every <= 0) break
            delay(every)
        }
    }
    return Loaded(value, error, loading) { asked = true; tick++ }
}

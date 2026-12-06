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
    var loading by remember(key) { mutableStateOf(true) }
    var tick by remember(key) { mutableIntStateOf(0) }
    LaunchedEffect(key, tick) {
        while (true) {
            loading = true
            try { value = block(); error = null }
            catch (_: AuthExpired) { error = "Your session ended - sign in again."; Net.refreshMe() }
            catch (e: ApiError) { error = if (e.code == 403) "This is not part of your access." else (e.message ?: "Something went wrong") }
            catch (e: Exception) { if (value == null) error = "Can't reach the dashboard. Check the connection." }
            loading = false
            if (every <= 0) break
            delay(every)
        }
    }
    return Loaded(value, error, loading) { tick++ }
}

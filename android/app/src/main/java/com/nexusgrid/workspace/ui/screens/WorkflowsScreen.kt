package com.nexusgrid.workspace.ui.screens

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.nexusgrid.workspace.data.Auth
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.data.objs
import com.nexusgrid.workspace.ui.NativeNav
import com.nexusgrid.workspace.ui.kit.*
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import java.net.URLEncoder

// Native version of Manage workflows (frontend/src/pages/admin/Workflows.tsx). Backend: workflows.py
// GET /app/api/wf/definitions, GET/PUT /app/api/wf/settings, PUT /app/api/wf/definitions, DELETE /app/api/wf/definitions/{key},
// GET/PUT /app/api/wf/delegate. The full flow/JSON editor hands over to n.web("/manage/workflows").

private fun wfAdmStr(o: JSONObject?, k: String, def: String = ""): String =
    if (o == null || o.isNull(k)) def else o.optString(k, def)

private fun wfAdmStrList(a: JSONArray?): List<String> =
    a?.let { (0 until it.length()).mapNotNull { i -> it.optString(i).takeIf { s -> s.isNotBlank() && s != "null" } } }.orEmpty()

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun WorkflowsScreen(n: NativeNav) {
    val scope = rememberCoroutineScope()
    val authState by Net.auth.collectAsState()
    val me = (authState as? Auth.SignedIn)?.me
    val isWfAdmin = me != null && (me.superadmin || me.can("feature:workflows_admin", "full"))

    val data = rememberLoad(key = isWfAdmin) {
        if (!isWfAdmin) null
        else coroutineScope {
            val d = async { Net.getObj("/app/api/wf/definitions") }
            val s = async { runCatching { Net.getObj("/app/api/wf/settings") }.getOrDefault(JSONObject()) }
            d.await() to s.await()
        }
    }

    var webhook by remember { mutableStateOf("") }
    var webhookInit by remember { mutableStateOf(false) }
    var webhookSaving by remember { mutableStateOf(false) }
    var togglingKey by remember { mutableStateOf<String?>(null) }
    var selectedDef by remember { mutableStateOf<JSONObject?>(null) }
    var deleteDef by remember { mutableStateOf<JSONObject?>(null) }
    var deleting by remember { mutableStateOf(false) }
    var clearWebhookConfirm by remember { mutableStateOf(false) }

    LaunchedEffect(data.value) {
        val pair = data.value ?: return@LaunchedEffect
        if (!webhookInit) {
            webhook = wfAdmStr(pair.second, "webhook")
            webhookInit = true
        }
    }

    GPage(
        "Manage workflows",
        "Define request forms, approval chains, SLAs, webhook automation and out-of-office delegation.",
        Icons.Outlined.FactCheck,
        G.p.accent to G.p.accent2,
        onBack = n::back,
        actions = {
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                GButton("Requests", small = true) { n.open("/requests") }
                if (isWfAdmin) GButton("Open full page", small = true, primary = true) { n.web("/manage/workflows") }
            }
        },
    ) {
        val v = data.value
        when {
            !isWfAdmin -> Column(Modifier.padding(14.dp)) {
                GCard(Modifier.fillMaxWidth()) {
                    Text("Not allowed", style = G.text(17, FontWeight.Bold, G.p.text))
                    Spacer(Modifier.height(6.dp))
                    GFaint("Only workflow admins can view or edit workflow definitions.")
                    Spacer(Modifier.height(12.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        GButton("Go to Requests", small = true, primary = true) { n.open("/requests") }
                        GButton("Back to Home", small = true) { n.open("/") }
                    }
                }
            }
            v == null && data.error != null -> GError(data.error, data.reload)
            v == null -> GSkeleton(4)
            else -> PullToRefreshBox(data.loading, data.reload, Modifier.fillMaxSize()) {
                val defs = v.first.optJSONArray("items")?.objs().orEmpty()
                val grouped = defs.groupBy { wfAdmStr(it.optJSONObject("spec"), "category").ifBlank { "Other" } }

                LazyColumn(
                    Modifier.fillMaxSize().imePadding(),
                    contentPadding = PaddingValues(14.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    item {
                        GCard(Modifier.fillMaxWidth()) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Column(Modifier.weight(1f)) {
                                    Text("Workflow editor", style = G.text(15, FontWeight.Bold, G.p.text))
                                    GFaint("Create workflows or edit form fields, steps, rules and raw JSON on the full web editor.")
                                }
                                Spacer(Modifier.width(8.dp))
                                GButton("Open full page", small = true, primary = true, icon = Icons.Outlined.OpenInBrowser) {
                                    n.web("/manage/workflows")
                                }
                            }
                        }
                    }

                    item {
                        GSection("Workflows", defs.size) {
                            if (defs.isEmpty()) {
                                GFaint("No workflow definitions yet.")
                            } else {
                                Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                                    grouped.forEach { (cat, items) ->
                                        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                            Text(cat, style = G.text(12, FontWeight.Bold, G.p.muted))
                                            items.forEach { d ->
                                                val key = wfAdmStr(d, "key")
                                                val spec = d.optJSONObject("spec") ?: JSONObject()
                                                val name = wfAdmStr(spec, "name").ifBlank { key }
                                                val openCount = d.optInt("open")
                                                val enabled = d.optBoolean("enabled")
                                                val sub = buildList {
                                                    add(key)
                                                    if (openCount > 0) add("$openCount open")
                                                    val fc = spec.optJSONArray("fields")?.length() ?: 0
                                                    val sc = spec.optJSONArray("steps")?.length() ?: 0
                                                    add("$fc field(s) · $sc step(s)")
                                                }.joinToString(" · ")

                                                GRow(
                                                    name,
                                                    sub,
                                                    onClick = { selectedDef = d },
                                                    trailing = {
                                                        Switch(
                                                            checked = enabled,
                                                            enabled = togglingKey != key,
                                                            colors = SwitchDefaults.colors(checkedTrackColor = G.p.accent),
                                                            onCheckedChange = { next ->
                                                                if (togglingKey != null) return@Switch
                                                                togglingKey = key
                                                                scope.launch {
                                                                    runCatching {
                                                                        Net.put(
                                                                            "/app/api/wf/definitions",
                                                                            JSONObject().put("key", key).put("spec", spec).put("enabled", next),
                                                                        )
                                                                    }.onSuccess {
                                                                        GToast.show("$name ${if (next) "enabled" else "disabled"}")
                                                                        data.reload()
                                                                    }.onFailure { GToast.show(it.message ?: "Failed") }
                                                                    togglingKey = null
                                                                }
                                                            },
                                                        )
                                                    },
                                                )
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }

                    item {
                        GSection("Automation webhook (n8n)") {
                            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                GField("Webhook URL", webhook, { webhook = it }, "https://n8n.example.com/webhook/…")
                                GFaint("Receives created, step, completed, rejected, returned, cancelled and escalated events.")
                                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                    GButton(if (webhookSaving) "Saving…" else "Save webhook", small = true, primary = true) {
                                        if (webhookSaving) return@GButton
                                        webhookSaving = true
                                        scope.launch {
                                            runCatching {
                                                Net.put("/app/api/wf/settings", JSONObject().put("webhook", webhook.trim()))
                                            }.onSuccess {
                                                GToast.show(if (webhook.isNotBlank()) "Webhook saved" else "Webhook cleared")
                                                data.reload()
                                            }.onFailure { GToast.show(it.message ?: "Failed") }
                                            webhookSaving = false
                                        }
                                    }
                                    if (webhook.isNotBlank()) {
                                        GButton("Clear", small = true) {
                                            if (!webhookSaving) clearWebhookConfirm = true
                                        }
                                    }
                                }
                            }
                        }
                    }

                    item { WfAdmDelegateCard() }

                    item { Spacer(Modifier.height(80.dp)) }
                }
            }
        }
    }

    selectedDef?.let { d ->
        val key = wfAdmStr(d, "key")
        val spec = d.optJSONObject("spec") ?: JSONObject()
        val name = wfAdmStr(spec, "name").ifBlank { key }
        val fields = spec.optJSONArray("fields")?.objs().orEmpty()
        val steps = spec.optJSONArray("steps")?.objs().orEmpty()

        GDialog(
            name,
            { selectedDef = null },
            footer = {
                GButton("Delete", icon = Icons.Outlined.Delete) {
                    selectedDef = null
                    deleteDef = d
                }
                GButton("Close") { selectedDef = null }
                GButton("Open full page", primary = true) {
                    selectedDef = null
                    n.web("/manage/workflows")
                }
            },
        ) {
            KvRow("Key", key, mono = true)
            KvRow("Category", wfAdmStr(spec, "category").ifBlank { "Other" })
            KvRow("Prefix", wfAdmStr(spec, "prefix"), mono = true)
            KvRow("Enabled", if (d.optBoolean("enabled")) "Yes" else "No")
            KvRow("Open requests", d.optInt("open"))
            wfAdmStr(spec, "description").takeIf { it.isNotBlank() }?.let { KvRow("Description", it) }
            if (fields.isNotEmpty()) {
                Text("Form fields (${fields.size})", style = G.text(12, FontWeight.Bold, G.p.muted))
                fields.forEach { f ->
                    val reqMark = if (f.optBoolean("required")) " *" else ""
                    GFaint("• ${wfAdmStr(f, "label").ifBlank { wfAdmStr(f, "key") }}$reqMark (${wfAdmStr(f, "type").ifBlank { "text" }})")
                }
            }
            if (steps.isNotEmpty()) {
                Text("Approval steps (${steps.size})", style = G.text(12, FontWeight.Bold, G.p.muted))
                steps.forEachIndexed { idx, s ->
                    val sla = if (!s.isNull("sla_hours")) " · ${s.opt("sla_hours")} h SLA" else ""
                    GFaint("${idx + 1}. ${wfAdmStr(s, "name").ifBlank { "Step ${idx + 1}" }} (${wfAdmStr(s, "kind").ifBlank { "approve" }}$sla)")
                }
            }
        }
    }

    deleteDef?.let { d ->
        val key = wfAdmStr(d, "key")
        GConfirm(
            "Delete workflow",
            "Delete workflow \"$key\"? (If it already has requests, it will be disabled instead to keep history.)",
            if (deleting) "Deleting…" else "Delete",
            danger = true,
            onDismiss = { if (!deleting) deleteDef = null },
        ) {
            if (deleting) return@GConfirm
            deleting = true
            scope.launch {
                runCatching { Net.delete("/app/api/wf/definitions/${URLEncoder.encode(key, "UTF-8")}") }
                    .onSuccess {
                        GToast.show("Removed $key")
                        deleteDef = null
                        data.reload()
                    }
                    .onFailure { GToast.show(it.message ?: "Failed") }
                deleting = false
            }
        }
    }

    if (clearWebhookConfirm) {
        GConfirm(
            "Clear webhook?",
            "Remove the n8n webhook URL? Workflow automation events will stop sending.",
            "Clear",
            danger = true,
            onDismiss = { clearWebhookConfirm = false },
        ) {
            clearWebhookConfirm = false
            webhookSaving = true
            scope.launch {
                runCatching { Net.put("/app/api/wf/settings", JSONObject().put("webhook", "")) }
                    .onSuccess { webhook = ""; GToast.show("Webhook cleared"); data.reload() }
                    .onFailure { GToast.show(it.message ?: "Failed") }
                webhookSaving = false
            }
        }
    }
}

@Composable
private fun WfAdmDelegateCard() {
    val scope = rememberCoroutineScope()
    val delData = rememberLoad { Net.getObj("/app/api/wf/delegate") }
    var toHits by remember { mutableStateOf<List<Hit>>(emptyList()) }
    var until by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }

    LaunchedEffect(delData.value) {
        val d = delData.value ?: return@LaunchedEffect
        val u = wfAdmStr(d, "to_user")
        toHits = if (u.isNotBlank()) listOf(Hit("user", u, u, "")) else emptyList()
        until = wfAdmStr(d, "until").take(10)
    }

    val d = delData.value
    val forMe = wfAdmStrList(d?.optJSONArray("for_me"))
    GSection("Out-of-office delegate") {
        GFaint("Someone else can approve for you while you're away")
        if (forMe.isNotEmpty()) {
            Spacer(Modifier.height(6.dp))
            Text("Currently covering approvals for: ${forMe.joinToString(", ")}", style = G.text(12, FontWeight.SemiBold, G.p.accent))
        }
        Spacer(Modifier.height(8.dp))
        if (d == null && delData.loading) {
            GFaint("Loading…")
        } else {
            val toUser = toHits.firstOrNull()?.key ?: ""
            GPersonPicker("Delegate to", toHits, { toHits = it }, single = true, placeholder = "Search colleague…")
            Spacer(Modifier.height(8.dp))
            GDateButton("Until (max 120 days)", until, { until = it }, allowClear = true)
            Spacer(Modifier.height(10.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                GButton(if (busy) "Saving…" else "Save delegate", small = true, primary = true) {
                    if (busy || toUser.isBlank() || until.isBlank()) {
                        if (toUser.isBlank() || until.isBlank()) GToast.show("Choose a colleague and end date")
                        return@GButton
                    }
                    busy = true
                    scope.launch {
                        runCatching { Net.put("/app/api/wf/delegate", JSONObject().put("to_user", toUser).put("until", until)) }
                            .onSuccess { GToast.show("Delegated approvals to $toUser"); delData.reload() }
                            .onFailure { GToast.show(it.message ?: "Failed") }
                        busy = false
                    }
                }
                if (toUser.isNotBlank()) {
                    GButton("Turn off", small = true) {
                        if (busy) return@GButton
                        busy = true
                        scope.launch {
                            runCatching { Net.put("/app/api/wf/delegate", JSONObject().put("to_user", "").put("until", "")) }
                                .onSuccess { toHits = emptyList(); until = ""; GToast.show("Out-of-office delegation cleared"); delData.reload() }
                                .onFailure { GToast.show(it.message ?: "Failed") }
                            busy = false
                        }
                    }
                }
            }
        }
    }
}

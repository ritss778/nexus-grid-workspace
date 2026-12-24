package com.nexusgrid.workspace.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.Send
import androidx.compose.material.icons.outlined.AutoAwesome
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.data.objs
import com.nexusgrid.workspace.ui.NativeNav
import com.nexusgrid.workspace.ui.kit.*
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject

// Native version of the dashboard's "Ask the assistant" (frontend/src/pages/Assistant.tsx). Backend: knowledge.py
// GET /app/api/knowledge/status, POST /app/api/knowledge/ask and /ask-docs {question, history} → {answer, sources[{title, kind, url}]}.
// Answers are shown as plain text with **bold** only — never raw HTML, like the web page.
private class Msg(val role: String, val content: String, val sources: List<JSONObject> = emptyList(), val pending: Boolean = false)
private val EXAMPLES = listOf("How do I send a task to a colleague?", "How do I open the ERP in my browser?", "How do I attach a screenshot to a ticket?", "Comment réinitialiser mon mot de passe ?")
private val DOC_EXAMPLES = listOf("When does the office lease expire?", "What was the total of the last Etisalat invoice?", "Find the contract with our auditor")
private fun bold(t: String) = buildAnnotatedString {
    var i = 0
    Regex("\\*\\*([^*]+)\\*\\*").findAll(t).forEach { m ->
        append(t.substring(i, m.range.first)); withStyle(SpanStyle(fontWeight = FontWeight.Bold)) { append(m.groupValues[1]) }; i = m.range.last + 1
    }
    append(t.substring(i))
}

@Composable
fun AssistantScreen(nav: NativeNav) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val status = rememberLoad { runCatching { Net.getObj("/app/api/knowledge/status") }.getOrDefault(JSONObject().put("ready", false)) }
    var mode by remember { mutableStateOf("guides") }
    val msgs = remember { mutableStateListOf<Msg>() }
    var q by remember { mutableStateOf("") }; var busy by remember { mutableStateOf(false) }
    val list = rememberLazyListState()
    LaunchedEffect(msgs.size) { if (msgs.isNotEmpty()) list.animateScrollToItem(msgs.size - 1) }
    fun ask(text: String) {
        val question = text.trim(); if (question.length < 2 || busy) return
        val history = JSONArray(msgs.filter { !it.pending }.map { JSONObject().put("role", it.role).put("content", it.content) })
        val pending = Msg("assistant", "Looking it up…", pending = true)
        val reqMode = mode
        msgs.add(Msg("user", question)); msgs.add(pending); q = ""; busy = true
        scope.launch {
            val r = runCatching { Net.post(if (reqMode == "docs") "/app/api/knowledge/ask-docs" else "/app/api/knowledge/ask", JSONObject().put("question", question).put("history", history)) }
            if (msgs.remove(pending) && mode == reqMode) {
                r.onSuccess { msgs.add(Msg("assistant", it.optString("answer"), it.optJSONArray("sources")?.objs().orEmpty())) }.onFailure { msgs.add(Msg("assistant", it.message ?: "Failed")) }
            }
            busy = false
        }
    }
    val st = status.value
    GPage("Ask the assistant", "Answers from the company's how-to guides and wiki, written by a private model on our own server.", Icons.Outlined.AutoAwesome,
        Color(0xFFBF5AF2) to Color(0xFF5E5CE6), onBack = nav::back) {
        Column(Modifier.fillMaxSize().imePadding()) {
            LazyColumn(Modifier.weight(1f).fillMaxWidth(), state = list, contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                if (st != null && !st.optBoolean("ready")) item { GCard(Modifier.fillMaxWidth()) { Text("The assistant's language model isn't running yet.", style = G.text(14, FontWeight.SemiBold, G.p.text)); GFaint("You can still use the How-to guides. IT can switch the model on.") } }
                if (st?.optBoolean("paperless") == true) item { GSegmented(listOf("guides" to "Guides & wiki", "docs" to "My documents"), mode) { mode = it; msgs.clear() } }
                if (msgs.isEmpty()) item {
                    GCard(Modifier.fillMaxWidth()) {
                        Text(if (mode == "docs") "What do you want to know from the documents?" else "What do you need to do?", style = G.text(17, FontWeight.SemiBold, G.p.text))
                        GFaint(if (mode == "docs") "I search the scanned documents in Paperless and answer from them." else if (st != null) "I can answer from ${st.optInt("documents")} guides${if (st.optInt("wiki") > 0) " and wiki pages" else ""} you have access to." else "")
                        Spacer(Modifier.height(8.dp))
                        (if (mode == "docs") DOC_EXAMPLES else EXAMPLES).forEach { x -> GRow(x, onClick = { ask(x) }) }
                    }
                }
                itemsIndexed(msgs) { _, m ->
                    val user = m.role == "user"
                    Box(Modifier.fillMaxWidth(), contentAlignment = if (user) Alignment.CenterEnd else Alignment.CenterStart) {
                        Column(Modifier.widthIn(max = 520.dp).fillMaxWidth(.92f).clip(RoundedCornerShape(16.dp))
                            .background(if (user) Brush.linearGradient(listOf(Color(0xFF0A84FF), Color(0xFF5E5CE6))) else Brush.linearGradient(listOf(G.p.card, G.p.card)))
                            .padding(horizontal = 14.dp, vertical = 10.dp).alpha(if (m.pending) .6f else 1f)) {
                            Text(bold(m.content), style = G.text(14, color = if (user) Color.White else G.p.text))
                            if (m.sources.isNotEmpty()) {
                                Spacer(Modifier.height(8.dp))
                                m.sources.forEach { s -> val u = s.optString("url")
                                    GButton(s.optString("title"), small = true) { if (u.startsWith("/wiki/") || u.startsWith("/app/api/")) openLink(ctx, nav, Net.BASE + u) else nav.open(u) } }
                            }
                        }
                    }
                }
                item { GFaint("Answers can be wrong. Check the guide shown under an answer, and ask IT if it doesn't solve your problem.") }
            }
            Row(Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                GField("", q, { q = it.take(500) }, "Ask in your own words — any language", modifier = Modifier.weight(1f))
                GButton(if (busy) "…" else "Ask", primary = true, icon = Icons.AutoMirrored.Outlined.Send) { ask(q) }
            }
            Spacer(Modifier.height(8.dp))
        }
    }
}

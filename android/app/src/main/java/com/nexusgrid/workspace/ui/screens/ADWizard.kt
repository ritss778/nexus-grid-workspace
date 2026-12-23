package com.nexusgrid.workspace.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.nexusgrid.workspace.data.ApiError
import com.nexusgrid.workspace.data.Net
import com.nexusgrid.workspace.data.objs
import com.nexusgrid.workspace.ui.kit.*
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import java.net.URLEncoder

/**
 * Batch 51: AD Manager → New user, natively (web consoles/ADTools.tsx → UserWizard): Person · Organisation · Account · Groups & Linux · Review.
 * Same console calls (they run with the person's own AD rights after the console unlock): list?q=&kind=user&sub=1 (is the username free?),
 * tree (folders), list?kind=group&sub=1 (groups), linuxgroups + nextids (POSIX), POST user/create.
 */
private fun ouPath(dn: String) = dn.split(",").filter { it.startsWith("OU=", true) || it.startsWith("CN=", true) }.map { it.substringAfter('=') }.reversed().joinToString(" / ").ifBlank { "Domain root" }
private fun genPw2(): String {
    val r = java.security.SecureRandom(); val a = "ABCDEFGHJKLMNPQRSTUVWXYZ"; val b = "abcdefghijkmnpqrstuvwxyz"; val c = "23456789"; val d = "!@#$%*-_+?"
    fun x(s: String) = s[r.nextInt(s.length)]
    return listOf(x(a), x(a), x(b), x(b), x(b), x(b), x(c), x(c), x(d), x(b), x(a), x(c), x(b), x(d)).shuffled(r).joinToString("")
}

@Composable
internal fun ADUserWizard(area: String, onLocked: () -> Unit, onClose: () -> Unit, onDone: () -> Unit) {
    val p = G.p; val scope = rememberCoroutineScope(); val clip = LocalClipboardManager.current
    fun path(r: String) = "/app/api/console/$area/$r"
    val f = remember { mutableStateMapOf<String, String>("company" to "your organisation") }
    var step by remember { mutableIntStateOf(0) }; var busy by remember { mutableStateOf(false) }; var err by remember { mutableStateOf("") }
    var pw by remember { mutableStateOf(genPw2()) }; var must by remember { mutableStateOf(true) }; var never by remember { mutableStateOf(false) }; var enabled by remember { mutableStateOf(true) }
    var taken by remember { mutableStateOf<Boolean?>(null) }
    var ou by remember { mutableStateOf("") }; var ouQ by remember { mutableStateOf("") }
    val picked = remember { mutableStateListOf<JSONObject>() }; var gq by remember { mutableStateOf("") }
    var linux by remember { mutableStateOf(false) }; var uid by remember { mutableStateOf("") }; var gid by remember { mutableStateOf("") }; var home by remember { mutableStateOf("") }; var shell by remember { mutableStateOf("/bin/bash") }
    fun s(k: String) = f[k] ?: ""
    val autoSam = { g: String, sn: String -> (if (g.isNotBlank() && sn.isNotBlank()) "${g[0]}$sn" else g + sn).lowercase().replace(Regex("[^a-z0-9._-]"), "").take(20) }
    suspend fun <T> guarded(b: suspend () -> T): T? = try { b() } catch (e: ApiError) { if (e.code == 423) { onClose(); onLocked() }; null } catch (_: Exception) { null }
    val folders = rememberLoad(area) { guarded { Net.getObj(path("tree")) }?.let { t -> listOf(JSONObject().put("dn", t.optString("root")).put("name", "Domain root")) +
        t.optJSONArray("nodes")?.objs().orEmpty().filter { it.optString("kind") in setOf("ou", "container") } }.orEmpty() }
    val groups = rememberLoad(area) { guarded { Net.getObj(path("list?kind=group&sub=1")).optJSONArray("items")?.objs().orEmpty() }.orEmpty() }
    val lgroups = rememberLoad(step >= 3) { if (step >= 3) guarded { org.json.JSONArray(Net.get(path("linuxgroups"))).objs() }.orEmpty() else emptyList() }
    LaunchedEffect(s("sam")) {                                    // is the username free? (same check as the web, 350 ms after typing stops)
        val sam = s("sam"); if (sam.isBlank()) { taken = null; return@LaunchedEffect }
        delay(350)
        taken = guarded { Net.getObj(path("list?q=${URLEncoder.encode(sam, "UTF-8")}&kind=user&sub=1")).optJSONArray("items")?.objs().orEmpty().any { it.optString("sam").equals(sam, true) } }
    }
    LaunchedEffect(step) { if (step == 3 && uid.isBlank()) guarded { Net.getObj(path("nextids")) }?.let { n -> uid = n.optString("uid"); if (home.isBlank()) home = "/home/${s("sam")}" } }
    val steps = listOf("Person", "Organisation", "Account", "Groups & Linux", "Review")
    val ok = listOf(s("givenName").isNotBlank() && s("sn").isNotBlank() && s("sam").isNotBlank() && taken == false, ou.isNotBlank(), pw.length >= 8, true, true)[step]
    val display = s("displayName").ifBlank { "${s("givenName")} ${s("sn")}".trim() }
    GDialogFull("New user", onClose) {
        Column(Modifier.fillMaxSize()) {
            Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 14.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                steps.forEachIndexed { i, l -> val on = i == step
                    Row(Modifier.defaultMinSize(minHeight = 48.dp).clip(CircleShape).background(if (on) p.accent.copy(alpha = .16f) else p.cardOnWall).clickable(enabled = i < step) { step = i }.padding(horizontal = 12.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text(if (i < step) "✓" else "${i + 1}", style = G.num(12, FontWeight.Bold, if (on) p.ink else p.muted)); Spacer(Modifier.width(6.dp)); Text(l, style = G.text(12, FontWeight.SemiBold, if (on) p.text else p.muted)) } }
            }
            LazyColumn(Modifier.weight(1f), contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                when (step) {
                    0 -> {
                        item { GField("First name *", s("givenName"), { v -> val auto = s("sam") == autoSam(s("givenName"), s("sn")); f["givenName"] = v; if (auto) f["sam"] = autoSam(v, s("sn")) }) }
                        item { GField("Last name *", s("sn"), { v -> val auto = s("sam") == autoSam(s("givenName"), s("sn")); f["sn"] = v; if (auto) f["sam"] = autoSam(s("givenName"), v) }) }
                        item { GField("Display name", s("displayName"), { f["displayName"] = it }, "${s("givenName")} ${s("sn")}".trim()) }
                        item { GField("Username (sign-in) *", s("sam"), { f["sam"] = it.lowercase().take(20) })
                            Text(when (taken) { true -> "Already taken"; false -> "Available · ${s("sam")}@corp.example.com"; else -> "Letters, digits, . _ -" }, style = G.text(12, color = when (taken) { true -> p.crit; false -> p.ok; else -> p.muted })) }
                        item { GField("E-mail", s("mail"), { f["mail"] = it }, if (s("sam").isNotBlank()) "${s("sam")}@example.com" else "") }
                        item { GField("Phone", s("telephoneNumber"), { f["telephoneNumber"] = it }) }
                    }
                    1 -> {
                        item { Text("Folder (OU) *", style = G.text(12, FontWeight.SemiBold, p.muted)); Text(if (ou.isBlank()) "— pick one below —" else ouPath(ou), style = G.text(15, FontWeight.SemiBold, if (ou.isBlank()) p.muted else p.text)) }
                        item { GSearch(ouQ, { ouQ = it }, "Type to search folders…", Modifier.fillMaxWidth()) }
                        item { GCard(Modifier.fillMaxWidth()) { Column(Modifier.heightIn(max = 260.dp).verticalScroll(rememberScrollState())) {
                            folders.value.orEmpty().filter { ouQ.isBlank() || ouPath(it.optString("dn")).contains(ouQ.trim(), true) }.take(60).forEach { n ->
                                GRow(ouPath(n.optString("dn")), onClick = { ou = n.optString("dn"); if (s("department").isBlank()) Regex("^OU=([^,]+)", RegexOption.IGNORE_CASE).find(ou)?.let { f["department"] = it.groupValues[1] } },
                                    leading = { Icon(if (ou == n.optString("dn")) Icons.Outlined.CheckCircle else Icons.Outlined.Folder, null, tint = if (ou == n.optString("dn")) p.ok else p.warn) }) }
                            if (folders.value == null) GSkeleton(1) } } }
                        listOf("title" to "Job title", "department" to "Department", "company" to "Company", "physicalDeliveryOfficeName" to "Office", "employeeID" to "Employee ID", "description" to "Description").forEach { (k, l) ->
                            item { GField(l, s(k), { f[k] = it }) } }
                    }
                    2 -> {
                        item { Text("First password *", style = G.text(12, FontWeight.SemiBold, p.muted))
                            SecretField(pw, { pw = it }, "First password", secret = false)
                            Row(horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.padding(top = 6.dp)) {
                                GButton("Generate", small = true, icon = Icons.Outlined.Refresh) { pw = genPw2() }
                                GButton("Copy", small = true, icon = Icons.Outlined.ContentCopy) { clip.setText(AnnotatedString(pw)); GToast.show("Copied") } }
                            GFaint("The domain policy decides what's accepted (Policy → Password policy).") }
                        item { GSwitch("Account enabled", enabled) { enabled = it } }
                        item { GSwitch("Must change password at first sign-in", must && !never, enabled = !never) { must = it } }
                        item { GSwitch("Password never expires (service accounts)", never) { never = it } }
                    }
                    3 -> {
                        item { Text("Groups", style = G.text(12, FontWeight.SemiBold, p.muted))
                            @OptIn(ExperimentalLayoutApi::class)
                            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                picked.forEach { g -> Row(Modifier.clip(CircleShape).background(p.accent.copy(alpha = .14f)).padding(start = 10.dp), verticalAlignment = Alignment.CenterVertically) {
                                    Text(g.optString("name"), style = G.text(12, FontWeight.SemiBold, p.ink)); IconButton(onClick = { picked.remove(g) }) { Icon(Icons.Outlined.Close, "Remove", Modifier.size(16.dp), tint = p.ink) } } } }
                            Spacer(Modifier.height(6.dp)); GSearch(gq, { gq = it }, "Type a group name…", Modifier.fillMaxWidth()) }
                        if (gq.isNotBlank()) items(groups.value.orEmpty().filter { g -> picked.none { it.optString("dn") == g.optString("dn") } && "${g.optString("name")} ${g.optString("description")}".contains(gq.trim(), true) }.take(12)) { g ->
                            GRow(g.optString("name"), g.optString("description").ifBlank { ouPath(g.optString("dn")) }, onClick = { picked.add(g); gq = "" }, leading = { Icon(Icons.Outlined.Group, null, tint = p.ink) }) }
                        item { GSwitch("Linux sign-in (POSIX attributes for servers and NAS)", linux) { linux = it } }
                        if (linux) {
                            item { GField("UID", uid, { uid = it.filter { c -> c.isDigit() } }) }
                            item { Text("Primary group", style = G.text(12, FontWeight.SemiBold, p.muted))
                                GChoice("", lgroups.value.orEmpty().map { it.optString("gid") to "${it.optString("name")} (${it.optString("gid")})" }, gid) { gid = it } }
                            item { GField("Home folder", home, { home = it }) }
                            item { GChoice("Shell", listOf("/bin/bash", "/bin/sh", "/usr/bin/zsh", "/usr/sbin/nologin").map { it to it }, shell) { shell = it } }
                        }
                    }
                    else -> item { GCard(Modifier.fillMaxWidth()) {
                        listOf("Name" to display, "Sign-in" to "${s("sam")}@corp.example.com", "E-mail" to s("mail"), "Folder" to ouPath(ou), "Title" to s("title"), "Department" to s("department"),
                            "Office" to s("physicalDeliveryOfficeName"), "Phone" to s("telephoneNumber"),
                            "Account" to ((if (enabled) "Enabled" else "Disabled") + (if (must && !never) " · changes password at first sign-in" else "") + if (never) " · never expires" else ""),
                            "Groups" to picked.joinToString(", ") { it.optString("name") }.ifBlank { "—" }, "Linux" to if (linux) "uid $uid · gid $gid · $shell" else "No").forEach { (k, v) -> KvRow(k, v.ifBlank { "—" }) }
                        Spacer(Modifier.height(8.dp)); Text("First password", style = G.text(12, FontWeight.SemiBold, p.muted))
                        Text(pw, style = G.text(16, FontWeight.Bold, p.text).copy(fontFamily = FontFamily.Monospace))
                    } }
                }
                if (err.isNotBlank()) item { Text(err, style = G.text(13, color = p.crit)) }
            }
            Row(Modifier.fillMaxWidth().background(p.cardOnWall).padding(12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End)) {
                GButton(if (step > 0) "Back" else "Cancel") { if (step > 0) step-- else onClose() }
                if (step < 4) GButton("Next", primary = true) { if (ok) step++ else GToast.show(listOf("Fill in first name, last name and a free username.", "Pick a folder (OU).", "The password needs at least 8 characters.", "", "")[step]) }
                else GButton(if (busy) "Creating…" else "Create user", primary = true, icon = Icons.Outlined.PersonAdd) {
                    if (busy) return@GButton; busy = true; err = ""
                    val body = JSONObject().put("ou", ou).put("password", pw).put("mustChange", must && !never).put("neverExpires", never).put("enabled", enabled)
                        .put("displayName", display).put("groups", JSONArray(picked.map { it.optString("dn") }))
                    f.forEach { (k, v) -> if (v.isNotBlank() && k != "displayName") body.put(k, v) }
                    if (linux) body.put("linux", JSONObject().put("enabled", true).put("uid", uid.toIntOrNull() ?: 0).put("gid", gid.toIntOrNull() ?: 0).put("home", home).put("shell", shell))
                    scope.launch {
                        try { Net.post(path("user/create"), body); GToast.show("$display created"); onDone() }
                        catch (e: ApiError) { if (e.code == 423) { onClose(); onLocked() } else err = e.message ?: "Failed" } catch (_: Exception) { err = "Can't reach the dashboard." }
                        busy = false
                    }
                }
            }
        }
    }
}

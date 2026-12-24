package com.nexusgrid.workspace.ui

import kotlinx.coroutines.launch
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp

/** First screen of the normal app while nobody is signed in (the launcher builds show the phone's home screen here instead). */
@Composable
fun PlainSignIn(checking: Boolean, onSignIn: () -> Unit) {
    val pal by DashTheme.palette.collectAsState()
    var about by remember { mutableStateOf(false) }
    Box(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.surface).windowInsetsPadding(WindowInsets.safeDrawing), Alignment.Center) {
        val offline by com.nexusgrid.workspace.data.Net.offline.collectAsState()
        val scope = rememberCoroutineScope(); var trying by remember { mutableStateOf(false) }
        if (checking && offline) {
            LaunchedEffect(Unit) { while (true) { kotlinx.coroutines.delay(8000); com.nexusgrid.workspace.data.Net.refreshMe() } }
            Column(Modifier.widthIn(max = 420.dp).padding(28.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                NexusMark(pal, 84.dp)
                Spacer(Modifier.height(22.dp))
                Text("No connection", style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.SemiBold, color = MaterialTheme.colorScheme.onSurface)
                Spacer(Modifier.height(8.dp))
                Text("KILO-Workspace can't reach the dashboard. You are still signed in, and it opens by itself when the connection is back.", style = MaterialTheme.typography.bodyLarge, color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.Center)
                Spacer(Modifier.height(26.dp))
                Button(onClick = { if (!trying) scope.launch { trying = true; com.nexusgrid.workspace.data.Net.refreshMe(); trying = false } }, Modifier.fillMaxWidth().heightIn(min = 52.dp)) { Text(if (trying) "Trying…" else "Try again") }
            }
        } else if (checking) CircularProgressIndicator() else Column(Modifier.widthIn(max = 420.dp).verticalScroll(rememberScrollState()).padding(28.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            NexusMark(pal, 84.dp)
            Spacer(Modifier.height(22.dp))
            Text("KILO-Workspace", style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.SemiBold, color = MaterialTheme.colorScheme.onSurface)
            Spacer(Modifier.height(8.dp))
            Text("Sign in with your company account to open the dashboard.", style = MaterialTheme.typography.bodyLarge, color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.Center)
            Spacer(Modifier.height(26.dp))
            Button(onClick = onSignIn, Modifier.fillMaxWidth().heightIn(min = 52.dp)) { Text("Sign in") }
            Spacer(Modifier.height(8.dp))
            TextButton(onClick = { about = true }) { Text("About and licences") }
        }
        if (about) AboutLicencesDialog { about = false }
    }
}

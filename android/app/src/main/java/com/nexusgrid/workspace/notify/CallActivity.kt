package com.nexusgrid.workspace.notify

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.animation.core.*
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Call
import androidx.compose.material.icons.rounded.CallEnd
import androidx.compose.material.icons.rounded.Videocam
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.scale
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/** The ringing screen, also over the lock screen: KILO says who it is; Decline and Answer. Shows the caller's name only. */
class CallActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setShowWhenLocked(true); setTurnScreenOn(true); enableEdgeToEdge()
        setContent {
            val r by NotifyService.ringing.collectAsState()
            LaunchedEffect(r) { if (r == null) finish() }
            r?.let { Screen(it) }
        }
    }

    @Composable
    private fun Screen(r: Ring) {
        val t = rememberInfiniteTransition(label = "ring")
        val pulse by t.animateFloat(1f, 1.12f, infiniteRepeatable(tween(700, easing = FastOutSlowInEasing), RepeatMode.Reverse), label = "p")
        val blink by t.animateFloat(0f, 1f, infiniteRepeatable(tween(3200, easing = LinearEasing)), label = "b")
        Column(Modifier.fillMaxSize().background(Brush.verticalGradient(listOf(Color(0xFF10204D), Color(0xFF0A0F22)))).systemBarsPadding().padding(28.dp),
            horizontalAlignment = Alignment.CenterHorizontally) {
            Spacer(Modifier.weight(1f))
            Box(contentAlignment = Alignment.Center) {
                Box(Modifier.size(190.dp).scale(pulse).clip(CircleShape).background(Color(0x223B82F6)))
                Kilo(Modifier.size(132.dp), blink > .95f)
            }
            Spacer(Modifier.height(28.dp))
            Text(r.name, color = Color.White, fontSize = 32.sp, fontWeight = FontWeight.SemiBold, textAlign = TextAlign.Center)
            if (r.group.isNotBlank()) Text(r.group, color = Color(0xFFB9C6EA), fontSize = 17.sp)
            Spacer(Modifier.height(14.dp))
            Text("“${r.text}”", color = Color(0xFFDCE5FF), fontSize = 17.sp, textAlign = TextAlign.Center,
                modifier = Modifier.clip(RoundedCornerShape(18.dp)).background(Color(0x1FFFFFFF)).padding(horizontal = 18.dp, vertical = 12.dp))
            Spacer(Modifier.weight(1.3f))
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceEvenly) {
                Round("Decline", Icons.Rounded.CallEnd, Color(0xFFE5484D)) { NotifyService.instance?.decline(r.id); finish() }
                Round(if (r.test) "OK" else "Answer", if (r.video) Icons.Rounded.Videocam else Icons.Rounded.Call, Color(0xFF1FA463)) { startActivity(NotifyService.answerIntent(this@CallActivity, r)); finish() }
            }
            Spacer(Modifier.height(24.dp))
        }
    }

    @Composable
    private fun Round(label: String, icon: ImageVector, c: Color, go: () -> Unit) = Column(horizontalAlignment = Alignment.CenterHorizontally) {
        Box(Modifier.size(76.dp).clip(CircleShape).background(c).clickable(role = Role.Button, onClickLabel = label, onClick = go), contentAlignment = Alignment.Center) { Icon(icon, label, tint = Color.White, modifier = Modifier.size(34.dp)) }
        Spacer(Modifier.height(8.dp)); Text(label, color = Color.White, fontSize = 14.sp)
    }

    /** KILO's face: white head, gold ears, dark visor, two blue eyes. */
    @Composable
    private fun Kilo(m: Modifier, closed: Boolean) = Canvas(m) {
        val w = size.width; val h = size.height
        drawLine(Color(0xFFB9C6EA), Offset(w * .5f, h * .16f), Offset(w * .5f, h * .03f), w * .025f); drawCircle(Color(0xFF59E0C5), w * .04f, Offset(w * .5f, h * .04f))
        drawRoundRect(Color(0xFFE0B354), Offset(0f, h * .42f), Size(w * .14f, h * .28f), CornerRadius(w * .07f)); drawRoundRect(Color(0xFFE0B354), Offset(w * .86f, h * .42f), Size(w * .14f, h * .28f), CornerRadius(w * .07f))
        drawRoundRect(Brush.verticalGradient(listOf(Color.White, Color(0xFFCFD8EC))), Offset(w * .07f, h * .15f), Size(w * .86f, h * .78f), CornerRadius(w * .36f))
        drawRoundRect(Color(0xFF101A33), Offset(w * .17f, h * .33f), Size(w * .66f, h * .38f), CornerRadius(w * .18f))
        val eye = Color(0xFF6FC3FF)
        for (x in listOf(.36f, .64f)) if (closed) drawLine(eye, Offset(w * (x - .06f), h * .52f), Offset(w * (x + .06f), h * .52f), w * .03f) else drawCircle(eye, w * .062f, Offset(w * x, h * .52f))
    }
}

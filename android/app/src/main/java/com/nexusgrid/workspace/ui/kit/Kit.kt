package com.nexusgrid.workspace.ui.kit

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.spring
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.horizontalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material.icons.outlined.Inbox
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.scale
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.nexusgrid.workspace.R
import com.nexusgrid.workspace.ui.DashPalette
import com.nexusgrid.workspace.ui.DashTheme
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.waitForUpOrCancellation
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import kotlinx.coroutines.launch

/*
 * NEXUS-GRID native kit: Compose building blocks that look like the web dashboard's "Studio" design
 * (Inter, white cards with a hairline border and soft shadow, 18 dp radius, gradient icon tiles, pill badges).
 * Colours always come from the dashboard's own theme (DashTheme), so a native screen matches the page it replaces.
 */

val Inter = FontFamily(Font(R.font.inter_regular, FontWeight.Normal), Font(R.font.inter_medium, FontWeight.Medium),
    Font(R.font.inter_semibold, FontWeight.SemiBold), Font(R.font.inter_bold, FontWeight.Bold))

object G {
    val p: DashPalette @Composable get() = DashTheme.palette.collectAsState().value
    val radius = 18.dp
    /** Same scale as the web's unify.css tokens: 4-pt spacing, radii, minimum touch target. */
    val sp1 = 4.dp; val sp2 = 8.dp; val sp3 = 12.dp; val sp4 = 16.dp; val sp6 = 24.dp
    val rSm = 10.dp; val rMd = 14.dp; val rXl = 24.dp
    val tap = 48.dp
    fun text(size: Int, weight: FontWeight = FontWeight.Normal, color: Color = Color.Unspecified) = TextStyle(fontFamily = Inter, fontSize = size.sp, fontWeight = weight, color = color)
    /** Numbers that tick (counters, timers, sizes): fixed-width digits so they don't jitter, like the web's tabular-nums. */
    fun num(size: Int, weight: FontWeight = FontWeight.Bold, color: Color = Color.Unspecified) = text(size, weight, color).copy(fontFeatureSettings = "tnum")
}

/** The dashboard wallpaper behind native pages (batch 65: all of the web's wallpapers, natively — kit/Wallpaper.kt), under the same
 *  scrim and "Backdrop dim" as the web so text stays readable. */
@Composable
fun GBackdrop(modifier: Modifier = Modifier) {
    val p = G.p
    Box(modifier.fillMaxSize().background(p.bg)) {
        if (!p.hasWall) return@Box
        val photo = p.wallKind.startsWith("media:") || p.wallKind.startsWith("url:") || p.wallKind == "slideshow"
        LiveWallpaper(p)
        // web: .st-wall-scrim over pictures and videos (light .25 white / dark .42 black); the drawn wallpapers are already soft
        if (photo) Box(Modifier.fillMaxSize().background(if (p.dark) Color.Black.copy(alpha = .42f) else Color.White.copy(alpha = .25f)))
        if (p.dim > 0f) Box(Modifier.fillMaxSize().background(Color.Black.copy(alpha = p.dim * .7f)))
        // soft wash under the header, where text is densest (web: content scrim)
        Box(Modifier.fillMaxWidth().height(220.dp).background(Brush.verticalGradient(listOf(p.bg.copy(alpha = .26f), Color.Transparent))))
    }
}

enum class Tone { Neutral, Info, Ok, Warn, Crit }

@Composable
fun toneColor(t: Tone): Color { val p = G.p; return when (t) { Tone.Info -> p.info; Tone.Ok -> p.ok; Tone.Warn -> p.warn; Tone.Crit -> p.crit; Tone.Neutral -> p.muted } }

/** The page header's ✕ goes Home, as the web's PageHeader Close (set by MainActivity). */
object PageClose { var home: (() -> Unit)? = null }

/** Page background + header card, as the web's PageHeader at phone width (components/ui.tsx + styles.css / next.css): outlined back button,
 *  the page's icon tile, the title (24 sp, 650), the ✕ that goes Home, and the action buttons on their own row under it (.phead-a order 3).
 *  The web hides the one-line description on phones, so [sub] is not shown here either (screens still pass it, for the record). */
@Composable
fun GPage(title: String, sub: String = "", icon: ImageVector? = null, colors: Pair<Color, Color> = Color(0xFF2563EB) to Color(0xFF7C3AED),
          onBack: (() -> Unit)? = null, actions: @Composable RowScope.() -> Unit = {}, content: @Composable ColumnScope.() -> Unit) {
    val p = G.p
    Column(Modifier.fillMaxSize().background(if (p.hasWall) Color.Transparent else p.bg)) {
        GCard(Modifier.fillMaxWidth().padding(start = 14.dp, end = 14.dp, top = 12.dp, bottom = 8.dp), padding = PaddingValues(horizontal = 12.dp, vertical = 12.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                if (onBack != null) {
                    HeadButton(Icons.AutoMirrored.Outlined.ArrowBack, "Back", onBack)
                    Spacer(Modifier.width(12.dp))
                }
                if (icon != null) {
                    Box(Modifier.size(40.dp).clip(RoundedCornerShape(10.dp)).background(p.bg.copy(alpha = .6f)).border(1.dp, p.line, RoundedCornerShape(10.dp)), Alignment.Center) {
                        Icon(icon, null, tint = p.text, modifier = Modifier.size(19.dp))
                    }
                    Spacer(Modifier.width(12.dp))
                }
                Text(title, style = G.text(if (androidx.compose.ui.platform.LocalConfiguration.current.screenWidthDp < 360) 19 else 24, FontWeight(650), p.text).copy(letterSpacing = (-.3).sp, lineHeight = if (androidx.compose.ui.platform.LocalConfiguration.current.screenWidthDp < 360) 23.sp else 28.sp), maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
                val home = PageClose.home
                if (onBack != null && home != null) { Spacer(Modifier.width(8.dp)); HeadButton(Icons.Outlined.Close, "Close", home) }
            }
            // the actions wrap onto their own row on phones
            Row(Modifier.fillMaxWidth()) { HeadActions(actions) }
        }
        Column(Modifier.fillMaxSize(), content = content)
    }
}

/** the header's outlined square buttons (.phead .ib) */
@Composable
private fun HeadButton(icon: ImageVector, desc: String, onClick: () -> Unit) {
    val p = G.p
    Box(Modifier.size(48.dp).clip(RoundedCornerShape(p.rCtl)).background(p.card).border(1.dp, p.line, RoundedCornerShape(p.rCtl)).clickable(onClick = onClick), Alignment.Center) {
        Icon(icon, desc, tint = p.text, modifier = Modifier.size(19.dp)) }
}

/** the header actions, with a gap above them only when there are any */
@Composable
private fun RowScope.HeadActions(actions: @Composable RowScope.() -> Unit) {
    @OptIn(ExperimentalLayoutApi::class)
    androidx.compose.ui.layout.Layout(content = { FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp), content = actions) }) { ms, c ->
        val pl = ms.map { it.measure(c) }
        val w = pl.maxOfOrNull { it.width } ?: 0; val h = pl.maxOfOrNull { it.height } ?: 0
        val gap = if (w > 0 && h > 0) 12.dp.roundToPx() else 0
        layout(w, if (h > 0) h + gap else 0) { pl.forEach { it.place(0, gap) } }
    }
}

/** The dashboard's card: card colour, hairline border, soft shadow, 18 dp corners. */
@Composable
fun GCard(modifier: Modifier = Modifier, padding: PaddingValues = PaddingValues(horizontal = 18.dp, vertical = 16.dp), onClick: (() -> Unit)? = null,
          content: @Composable ColumnScope.() -> Unit) {
    val p = G.p
    val src = remember { MutableInteractionSource() }
    val pressed by src.collectIsPressedAsState()
    val s by animateFloatAsState(if (pressed && onClick != null && p.motion) .97f else 1f, spring(dampingRatio = .55f, stiffness = 600f), label = "press")
    Column(modifier.scale(s).shadow(if (p.next || p.dark || p.hasWall || !p.motion) 0.dp else 6.dp, RoundedCornerShape(p.radius), ambientColor = Color(0x1A0F172A), spotColor = Color(0x220F172A))
        .clip(RoundedCornerShape(p.radius)).background(p.cardOnWall).border(1.dp, p.line, RoundedCornerShape(p.radius))
        .then(if (onClick != null) Modifier.clickable(src, localIndication(), onClick = onClick) else Modifier).padding(padding), content = content)
}

@Composable private fun localIndication() = androidx.compose.material3.ripple()

/** Card with a header line (title, count badge, optional "Open" link). */
@Composable
fun GSection(title: String, count: Int = 0, open: (() -> Unit)? = null, modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) {
    val p = G.p
    GCard(modifier) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(title, style = G.text(16, FontWeight.SemiBold, p.text), modifier = Modifier.weight(1f))
            if (count > 0) { GBadge(count.toString(), Tone.Info); Spacer(Modifier.width(8.dp)) }
            if (open != null) GButton("Open", small = true, onClick = open)
        }
        Spacer(Modifier.height(12.dp))
        content()
    }
}

@Composable
fun GBadge(text: String, tone: Tone = Tone.Neutral) {
    val c = toneColor(tone)
    Text(text, style = G.num(11, FontWeight.SemiBold, c), modifier = Modifier.clip(if (G.p.next) RoundedCornerShape(6.dp) else CircleShape).background(c.copy(alpha = .13f)).padding(horizontal = 9.dp, vertical = 3.dp), maxLines = 1)
}

@Composable
fun GButton(text: String, small: Boolean = false, primary: Boolean = false, icon: ImageVector? = null, onClick: () -> Unit) {
    val p = G.p
    val bg = if (primary) (if (p.next) SolidColor(p.accent) else Brush.linearGradient(listOf(p.accent, p.accent2))) else SolidColor(p.card)
    val fg = if (primary) p.onAccent else p.text
    Row(Modifier.defaultMinSize(minHeight = G.tap).clip(RoundedCornerShape(p.rCtl)).background(bg).border(1.dp, if (primary) Color.Transparent else p.line, RoundedCornerShape(p.rCtl))
        .clickable(onClick = onClick).padding(horizontal = if (small) 12.dp else 16.dp, vertical = if (small) 8.dp else 10.dp), verticalAlignment = Alignment.CenterVertically) {
        if (icon != null) { Icon(icon, null, Modifier.size(15.dp), tint = fg); Spacer(Modifier.width(6.dp)) }
        Text(text, style = G.text(if (small) 12 else 13, FontWeight.SemiBold, fg))
    }
}

/** One row inside a card: bold title, small muted line, optional trailing content. */
@Composable
fun GRow(title: String, sub: String = "", onClick: (() -> Unit)? = null, leading: (@Composable () -> Unit)? = null, trailing: (@Composable () -> Unit)? = null) {
    val p = G.p
    Row(Modifier.fillMaxWidth().defaultMinSize(minHeight = if (onClick != null) G.tap else 0.dp).clip(RoundedCornerShape(12.dp)).then(if (onClick != null) Modifier.clickable(onClick = onClick) else Modifier).padding(vertical = 8.dp, horizontal = 4.dp),
        verticalAlignment = Alignment.CenterVertically) {
        if (leading != null) { leading(); Spacer(Modifier.width(10.dp)) }
        Column(Modifier.weight(1f)) {
            Text(title, style = G.text(14, FontWeight.SemiBold, p.text), maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (sub.isNotBlank()) Text(sub, style = G.text(12, color = p.muted), maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        if (trailing != null) trailing()
    }
}

@Composable
fun GFaint(text: String) = Text(text, style = G.text(13, color = G.p.muted))

@Composable
fun GSearch(value: String, onChange: (String) -> Unit, placeholder: String, modifier: Modifier = Modifier) {
    val p = G.p
    Row(modifier.defaultMinSize(minHeight = G.tap).clip(RoundedCornerShape(if (p.next) 8.dp else 14.dp)).background(p.cardOnWall).border(1.dp, p.line, RoundedCornerShape(if (p.next) 8.dp else 14.dp)).padding(horizontal = 12.dp, vertical = 11.dp),
        verticalAlignment = Alignment.CenterVertically) {
        Icon(Icons.Outlined.Search, null, Modifier.size(17.dp), tint = p.muted); Spacer(Modifier.width(8.dp))
        Box(Modifier.weight(1f)) {
            if (value.isEmpty()) Text(placeholder, style = G.text(14, color = p.muted), maxLines = 1)
            BasicTextField(value, onChange, singleLine = true, textStyle = G.text(14, color = p.text), cursorBrush = SolidColor(p.accent), modifier = Modifier.fillMaxWidth())
        }
    }
}

/** Segmented pills (the dashboard's .seg). */
@Composable
fun GSegmented(options: List<Pair<String, String>>, selected: String, onSelect: (String) -> Unit) {
    val p = G.p
    // many options on a narrow phone scroll sideways instead of clipping a label
    // (only when the width is bounded: many screens already put it inside their own sideways scroller, and scrollers must not nest)
    val sc = androidx.compose.foundation.rememberScrollState()
    BoxWithConstraints {
    Row(Modifier.clip(RoundedCornerShape(if (p.next) 8.dp else 14.dp)).background(if (p.hasWall) p.cardOnWall else p.bg).border(1.dp, p.line, RoundedCornerShape(if (p.next) 8.dp else 14.dp))
        .then(if (constraints.hasBoundedWidth) Modifier.horizontalScroll(sc) else Modifier).padding(3.dp)) {
        options.forEach { (k, label) ->
            val on = k == selected
            Text(label, style = G.text(12, FontWeight.SemiBold, if (on) p.text else p.muted), maxLines = 1, softWrap = false,
                modifier = Modifier.defaultMinSize(minHeight = G.tap).clip(RoundedCornerShape(if (p.next) 6.dp else 11.dp)).background(if (on) p.card else Color.Transparent)
                    .clickable { onSelect(k) }.padding(horizontal = 12.dp).wrapContentHeight(Alignment.CenterVertically))
        }
    }
    }
}

/** Initials tile (same colour rule as the dashboard's Avatar) or the person's photo. */
@Composable
fun GAvatar(name: String, username: String = "", photo: String? = null, size: Dp = 44.dp, online: Boolean = false) {
    var h = 0; for (c in name.ifBlank { "?" }) h = (h * 31 + c.code) % 360
    val words = name.split(Regex("\\s+")).filter { it.isNotBlank() }
    val ini = ((words.firstOrNull()?.take(1) ?: "") + (if (words.size > 1) words.last().take(1) else "")).uppercase()
    Box(Modifier.size(size)) {
        Box(Modifier.fillMaxSize().clip(RoundedCornerShape(size / 3)).background(Brush.linearGradient(listOf(Color.hsl(h.toFloat(), .62f, .58f), Color.hsl(((h + 40) % 360).toFloat(), .62f, .48f)))),
            Alignment.Center) {
            if (!photo.isNullOrBlank() && username.isNotBlank())
                coil3.compose.AsyncImage("${com.nexusgrid.workspace.data.Net.BASE}/app/api/people/${java.net.URLEncoder.encode(username, "UTF-8")}/photo?v=$photo", name,
                    Modifier.fillMaxSize(), contentScale = androidx.compose.ui.layout.ContentScale.Crop)
            else Text(ini, style = G.text((size.value * .36f).toInt(), FontWeight.Bold, Color.White))
        }
        if (online) Box(Modifier.size(size / 4).align(Alignment.BottomEnd).clip(CircleShape).background(G.p.ok).border(2.dp, G.p.card, CircleShape))
    }
}

/** Loading placeholder cards. */
@Composable
fun GSkeleton(cards: Int = 4) {
    val p = G.p
    val pulse by androidx.compose.animation.core.rememberInfiniteTransition(label = "sk").animateFloat(.45f, .9f,
        androidx.compose.animation.core.infiniteRepeatable(androidx.compose.animation.core.tween<Float>(800), androidx.compose.animation.core.RepeatMode.Reverse), label = "a")
    val a = if (p.motion) pulse else .7f
    Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        repeat(cards) { Box(Modifier.fillMaxWidth().height(96.dp).clip(RoundedCornerShape(G.radius)).background(p.line.copy(alpha = a * .6f))) }
    }
}

@Composable
fun GError(msg: String, retry: (() -> Unit)? = null) {
    GCard(Modifier.padding(14.dp).fillMaxWidth()) {
        Text(msg, style = G.text(14, color = toneColor(Tone.Crit)))
        if (retry != null) { Spacer(Modifier.height(10.dp)); GButton("Try again", small = true, onClick = retry) }
    }
}

/** A dashboard-style dialog (the web app's Modal): title, content, footer buttons. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun GDialog(title: String, onDismiss: () -> Unit, footer: @Composable RowScope.() -> Unit, content: @Composable ColumnScope.() -> Unit) {
    val p = G.p
    BasicAlertDialog(onDismissRequest = onDismiss) {
        Column(Modifier.widthIn(max = 560.dp).clip(RoundedCornerShape(24.dp)).background(p.card).border(1.dp, p.line, RoundedCornerShape(24.dp)).padding(20.dp)) {
            Text(title, style = G.text(18, FontWeight.Bold, p.text))
            Spacer(Modifier.height(14.dp))
            Column(Modifier.weight(1f, fill = false).verticalScrollable(), verticalArrangement = Arrangement.spacedBy(12.dp), content = content)
            Spacer(Modifier.height(16.dp))
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End), verticalAlignment = Alignment.CenterVertically, content = footer)
        }
    }
}

@Composable
private fun Modifier.verticalScrollable(): Modifier = this.then(Modifier.verticalScroll(androidx.compose.foundation.rememberScrollState()))

/** Labelled text input (the web app's .field). */
@Composable
fun GField(label: String, value: String, onChange: (String) -> Unit, placeholder: String = "", lines: Int = 1, modifier: Modifier = Modifier.fillMaxWidth()) {
    val p = G.p
    Column(modifier) {
        if (label.isNotBlank()) { Text(label, style = G.text(12, FontWeight.SemiBold, p.muted)); Spacer(Modifier.height(4.dp)) }
        Box(Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(p.bg).border(1.dp, p.line, RoundedCornerShape(12.dp)).padding(horizontal = 12.dp, vertical = 10.dp)) {
            if (value.isEmpty() && placeholder.isNotBlank()) Text(placeholder, style = G.text(14, color = p.muted))
            BasicTextField(value, onChange, singleLine = lines == 1, minLines = lines, textStyle = G.text(14, color = p.text), cursorBrush = SolidColor(p.accent), modifier = Modifier.fillMaxWidth())
        }
    }
}

/** On/off switch row in the dashboard style. */
@Composable
fun GSwitch(label: String, checked: Boolean, enabled: Boolean = true, onChange: (Boolean) -> Unit) {
    val p = G.p
    Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).clickable(enabled = enabled) { onChange(!checked) }.padding(vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(label, style = G.text(14, color = if (enabled) p.text else p.muted), modifier = Modifier.weight(1f))
        Switch(checked, onChange, enabled = enabled, colors = SwitchDefaults.colors(checkedTrackColor = p.accent))
    }
}

/** Pick one of a few options as pills (used where the web app has a small <select>). */
@Composable
fun GChoice(label: String, options: List<Pair<String, String>>, selected: String, onSelect: (String) -> Unit) {
    val p = G.p
    Column {
        if (label.isNotBlank()) { Text(label, style = G.text(12, FontWeight.SemiBold, p.muted)); Spacer(Modifier.height(6.dp)) }
        @OptIn(ExperimentalLayoutApi::class)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            options.forEach { (k, l) ->
                val on = k == selected
                Text(l, style = G.text(13, FontWeight.SemiBold, if (on) p.onAccent else p.text),
                    modifier = Modifier.defaultMinSize(minHeight = G.tap).clip(CircleShape).background(if (on) p.accent else p.bg).border(1.dp, if (on) p.accent else p.line, CircleShape)
                        .clickable { onSelect(k) }.padding(horizontal = 14.dp, vertical = 12.dp))
            }
        }
    }
}

/** Small "are you sure?" dialog. */
@Composable
fun GConfirm(title: String, text: String, confirm: String = "Yes", danger: Boolean = false, onDismiss: () -> Unit, onConfirm: () -> Unit) {
    GDialog(title, onDismiss, footer = { GButton("Cancel", onClick = onDismiss); GButton(confirm, primary = !danger) { onConfirm() } }) { GFaint(text) }
}

/** A tile with a big number (the web app's Tile). */
@Composable
fun GTile(label: String, value: String, hint: String = "", modifier: Modifier = Modifier, tone: Tone = Tone.Neutral) {
    val p = G.p
    // the web tints warning / critical tiles (.kpi-tile.warn / .crit): a wash of the tone over the card and a tone-coloured edge
    val tc = if (tone == Tone.Warn || tone == Tone.Crit) toneColor(tone) else null
    val tinted = if (tc != null) modifier.clip(RoundedCornerShape(p.radius)).background(if (p.dark) p.card else Color.White).background(tc.copy(alpha = .09f)).border(1.dp, tc.copy(alpha = .35f), RoundedCornerShape(p.radius))
        .padding(horizontal = 14.dp, vertical = 12.dp) else null
    if (tinted != null) Column(tinted) {
        Text(label, style = G.text(12, FontWeight.SemiBold, p.muted), maxLines = 2, overflow = TextOverflow.Ellipsis)
        Text(value, style = G.num(if (value.length > 9) 16 else if (value.length > 6) 20 else 24, FontWeight.Bold, tc!!), maxLines = 1, overflow = TextOverflow.Ellipsis)
        if (hint.isNotBlank()) Text(hint, style = G.text(11, color = p.muted), maxLines = 2, overflow = TextOverflow.Ellipsis)
    } else GCard(modifier, padding = PaddingValues(horizontal = 14.dp, vertical = 12.dp)) {
        Text(label, style = G.text(12, FontWeight.SemiBold, p.muted), maxLines = 2, overflow = TextOverflow.Ellipsis)
        Text(value, style = G.num(if (value.length > 9) 16 else if (value.length > 6) 20 else 24, FontWeight.Bold, if (tone == Tone.Neutral) p.text else toneColor(tone)), maxLines = 1, overflow = TextOverflow.Ellipsis)
        if (hint.isNotBlank()) Text(hint, style = G.text(11, color = p.muted), maxLines = 2, overflow = TextOverflow.Ellipsis)
    }
}

/** The web's tile grid at phone width (.tiles: two equal columns, rows as tall as their tallest tile). Children are given the column
 *  width whatever width modifier they carry. */
@Composable
fun GTileGrid(cols: Int = 2, gap: Dp = 10.dp, modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    androidx.compose.ui.layout.Layout(content, modifier.fillMaxWidth()) { ms, c ->
        val g = gap.roundToPx(); val w = c.maxWidth; val cw = ((w - g * (cols - 1)) / cols).coerceAtLeast(0)
        val rows = ms.chunked(cols)
        var y = 0
        val placed = rows.map { row ->
            val h = row.maxOf { it.maxIntrinsicHeight(cw) }
            val pl = row.map { it.measure(androidx.compose.ui.unit.Constraints.fixed(cw, h)) }
            val top = y; y += h + g; top to pl
        }
        layout(w, (y - g).coerceAtLeast(0)) { placed.forEach { (top, pl) -> pl.forEachIndexed { i, it -> it.place(i * (cw + g), top) } } }
    }
}

/** Snackbar-like message used by native screens (the web app's toast). */
object GToast {
    private val _msg = kotlinx.coroutines.flow.MutableStateFlow<Pair<Long, String>?>(null)
    val msg: kotlinx.coroutines.flow.StateFlow<Pair<Long, String>?> = _msg
    fun show(text: String) { _msg.value = System.nanoTime() to text }
}

@Composable
fun GToastHost(modifier: Modifier = Modifier) {
    val p = G.p
    val m by GToast.msg.collectAsState()
    var shown by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(m) { m?.let { shown = it.second; kotlinx.coroutines.delay(3200); shown = null } }
    androidx.compose.animation.AnimatedVisibility(shown != null, modifier, enter = androidx.compose.animation.slideInVertically { it } + androidx.compose.animation.fadeIn(),
        exit = androidx.compose.animation.fadeOut()) {
        Text(shown ?: "", style = G.text(14, FontWeight.Medium, if (p.dark) p.bg else Color.White),
            modifier = Modifier.padding(16.dp).clip(RoundedCornerShape(14.dp)).background(if (p.dark) p.text else Color(0xEE0F172A)).padding(horizontal = 16.dp, vertical = 12.dp))
    }
}

/** One tab of [GTabs]: label, optional icon and count bubble (web .wf-tab / .wf-tab-badge; [quiet] = the grey "zero" bubble). */
class GTab(val key: String, val label: String, val icon: ImageVector? = null, val badge: Int? = null, val quiet: Boolean = false)

/** The web's underline tab strip (.wf-tabs / .ctabs2): scrolls sideways, the open tab in bold with an accent underline. */
@Composable
fun GTabs(tabs: List<GTab>, selected: String, modifier: Modifier = Modifier, onSelect: (String) -> Unit) {
    val p = G.p
    Row(modifier.fillMaxWidth().horizontalScroll(androidx.compose.foundation.rememberScrollState()).padding(horizontal = 6.dp), verticalAlignment = Alignment.Bottom) {
        tabs.forEach { t ->
            val on = t.key == selected
            Column(Modifier.width(IntrinsicSize.Max).clip(RoundedCornerShape(8.dp)).clickable { onSelect(t.key) }.padding(horizontal = 10.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                Row(Modifier.padding(vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                    if (t.icon != null) { Icon(t.icon, null, Modifier.size(16.dp), tint = if (on) p.text else p.muted); Spacer(Modifier.width(7.dp)) }
                    Text(t.label, style = G.text(15, if (on) FontWeight.SemiBold else FontWeight.Medium, if (on) p.text else p.muted), maxLines = 1)
                    if (t.badge != null) { Spacer(Modifier.width(7.dp))
                        val c = if (t.quiet || t.badge == 0) p.muted else p.accent
                        Text("${t.badge}", style = G.text(11, FontWeight.SemiBold, if (t.quiet || t.badge == 0) p.muted else Color.White),
                            modifier = Modifier.clip(CircleShape).background(if (t.quiet || t.badge == 0) p.line else c).padding(horizontal = 7.dp, vertical = 1.dp)) }
                }
                Box(Modifier.height(2.dp).fillMaxWidth().background(if (on) p.accent else Color.Transparent, RoundedCornerShape(1.dp)))
            }
        }
    }
}

/** A page's section tabs as the web draws them (underline tabs with icons above a hairline), padded to the page edges. */
@Composable
fun GSectionTabs(tabs: List<GTab>, selected: String, modifier: Modifier = Modifier, onSelect: (String) -> Unit) {
    Column(modifier.fillMaxWidth()) {
        GTabs(tabs, selected, Modifier.padding(horizontal = 8.dp), onSelect)
        Box(Modifier.padding(horizontal = 14.dp).fillMaxWidth().height(1.dp).background(G.p.line))
    }
}

/** Small uppercase group label outside the cards (web .group-title.sm / list section headings). */
@Composable
fun GLabel(text: String, modifier: Modifier = Modifier) = Text(text.uppercase(), style = G.text(12, FontWeight.SemiBold, G.p.muted).copy(letterSpacing = .6.sp), modifier = modifier.padding(start = 2.dp, top = 6.dp, bottom = 2.dp))

/** The quiet "nothing here" box inside a card (web .ta-empty / .nxa-empty): dashed outline, centred muted line. */
@Composable
fun GEmptyInline(text: String) {
    val p = G.p
    Box(Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(p.bg.copy(alpha = .35f))
        .drawBehind { drawRoundRect(p.line.copy(alpha = (p.line.alpha * 1.6f).coerceAtMost(1f)), style = androidx.compose.ui.graphics.drawscope.Stroke(1.2.dp.toPx(),
            pathEffect = androidx.compose.ui.graphics.PathEffect.dashPathEffect(floatArrayOf(5.dp.toPx(), 4.dp.toPx()))), cornerRadius = androidx.compose.ui.geometry.CornerRadius(12.dp.toPx())) }
        .padding(horizontal = 16.dp, vertical = 18.dp), Alignment.Center) {
        Text(text, style = G.text(14, color = p.muted), textAlign = androidx.compose.ui.text.style.TextAlign.Center)
    }
}

/** Empty state like the web's (.glass.empty in the current design): a dashed outline and a quiet centred line; with [title], the web's
 *  EmptyState (icon, bold title, the line under it). */
@Composable
fun GEmpty(text: String, icon: ImageVector = Icons.Outlined.Inbox, title: String? = null) {
    val p = G.p
    val r = p.radius
    Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(r)).background(p.cardOnWall)
        .then(if (title != null) Modifier.border(1.dp, p.line, RoundedCornerShape(r)) else Modifier)    // EmptyState sits in a plain glass card
        .drawBehind { if (title == null) drawRoundRect(p.line.copy(alpha = (p.line.alpha * 1.6f).coerceAtMost(1f)), style = androidx.compose.ui.graphics.drawscope.Stroke(1.5.dp.toPx(),
            pathEffect = androidx.compose.ui.graphics.PathEffect.dashPathEffect(floatArrayOf(6.dp.toPx(), 4.dp.toPx()))), cornerRadius = androidx.compose.ui.geometry.CornerRadius(r.toPx())) }
        .padding(horizontal = 20.dp, vertical = if (title != null) 30.dp else 26.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        if (title != null) {
            Icon(icon, null, Modifier.size(40.dp), tint = p.muted.copy(alpha = .8f)); Spacer(Modifier.height(12.dp))
            Text(title, style = G.text(16, FontWeight.SemiBold, p.text), textAlign = androidx.compose.ui.text.style.TextAlign.Center); Spacer(Modifier.height(6.dp))
        }
        Text(text, style = G.text(14, FontWeight.Normal, p.muted), textAlign = androidx.compose.ui.text.style.TextAlign.Center)
    }
}

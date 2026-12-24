package com.nexusgrid.workspace.ui

import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.scale
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.unit.Dp
import com.nexusgrid.workspace.R

/** The app's mark: KILO waving, the same picture as the launcher icon (its two layers, of which Android shows the middle two thirds). */
@Composable
fun NexusMark(@Suppress("UNUSED_PARAMETER") p: DashPalette, size: Dp, modifier: Modifier = Modifier) {
    Box(modifier.size(size).clip(RoundedCornerShape(percent = 28))) {
        Image(painterResource(R.drawable.kilo_wave_back), null, Modifier.fillMaxSize().scale(1.5f), contentScale = ContentScale.Crop)
        Image(painterResource(R.drawable.kilo_wave_front), null, Modifier.fillMaxSize().scale(1.5f), contentScale = ContentScale.Fit)
    }
}

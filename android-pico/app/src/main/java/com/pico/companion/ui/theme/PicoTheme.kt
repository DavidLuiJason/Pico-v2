package com.pico.companion.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp

private val PicoColorScheme = lightColorScheme(
    primary = Color(0xFF0F6270),
    onPrimary = Color.White,
    secondary = Color(0xFF3E5661),
    background = Color(0xFFF7F8FA),
    surface = Color.White,
    onBackground = Color(0xFF14181F),
    onSurface = Color(0xFF14181F),
    surfaceVariant = Color(0xFFEEF1F4),
    onSurfaceVariant = Color(0xFF525E6B),
    outline = Color(0xFFD7DDE3)
)

private val PicoTypography = Typography(
    titleLarge = TextStyle(fontSize = 22.sp, fontWeight = FontWeight.SemiBold, lineHeight = 28.sp),
    bodyLarge = TextStyle(fontSize = 17.sp, fontWeight = FontWeight.Normal, lineHeight = 25.sp),
    bodyMedium = TextStyle(fontSize = 15.sp, fontWeight = FontWeight.Normal, lineHeight = 22.sp),
    labelLarge = TextStyle(fontSize = 15.sp, fontWeight = FontWeight.Medium)
)

@Composable
fun PicoTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = PicoColorScheme,
        typography = PicoTypography,
        content = content
    )
}

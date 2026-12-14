package app.teachlink.ui

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

val Indigo = Color(0xFF4F46E5)
val IndigoDark = Color(0xFF312E81)
val Amber = Color(0xFFF59E0B)
val Mint = Color(0xFF10B981)
val Rose = Color(0xFFE11D48)

@Composable
fun TeachTheme(content: @Composable () -> Unit) {
    val dark = isSystemInDarkTheme()
    val scheme = if (dark) darkColorScheme(
        primary = Color(0xFFA5B4FC), onPrimary = Color(0xFF1E1B4B), primaryContainer = Color(0xFF3730A3),
        onPrimaryContainer = Color(0xFFE0E7FF), secondary = Amber, tertiary = Mint, error = Color(0xFFFB7185),
        background = Color(0xFF0F0E1A), surface = Color(0xFF0F0E1A), surfaceVariant = Color(0xFF1F1D33),
    ) else lightColorScheme(
        primary = Indigo, onPrimary = Color.White, primaryContainer = Color(0xFFE0E7FF),
        onPrimaryContainer = Color(0xFF1E1B4B), secondary = Amber, tertiary = Mint, error = Rose,
        background = Color(0xFFF7F7FC), surface = Color(0xFFF7F7FC), surfaceVariant = Color(0xFFECECF7),
    )
    MaterialTheme(colorScheme = scheme, content = content)
}

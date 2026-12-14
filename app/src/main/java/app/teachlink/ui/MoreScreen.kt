package app.teachlink.ui

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Intent
import android.content.pm.PackageManager
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Checkbox
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import androidx.core.graphics.drawable.toBitmap
import app.teachlink.data.Prefs

private data class AppRow(val pkg: String, val label: String, val icon: android.graphics.Bitmap?)

@Composable
fun MoreScreen(modifier: Modifier) {
    val ctx = LocalContext.current
    val allowed by Prefs.allowedApps.collectAsState()
    var name by remember { mutableStateOf(Prefs.deviceName) }
    var cloud by remember { mutableStateOf(Prefs.cloudUrl) }
    var filter by remember { mutableStateOf("") }
    var trusted by remember { mutableStateOf(Prefs.trustedPcs()) }
    var key by remember { mutableStateOf(Prefs.bridgeKey) }
    val apps = remember {
        val pm = ctx.packageManager
        pm.queryIntentActivities(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER), PackageManager.MATCH_ALL)
            .map { it.activityInfo.packageName }.distinct().filter { it != ctx.packageName }
            .map { p -> AppRow(p, runCatching { pm.getApplicationLabel(pm.getApplicationInfo(p, 0)).toString() }.getOrDefault(p),
                runCatching { pm.getApplicationIcon(p).toBitmap(64, 64) }.getOrNull()) }
            .sortedBy { it.label.lowercase() }
    }

    Column(modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
        Section("Apps the PC may open and control", "Ticked apps appear in the PC's app launcher, and (with \"Only in my allowed apps\") are the only apps the PC can tap or type in.") {
            OutlinedTextField(filter, { filter = it }, Modifier.fillMaxWidth(), placeholder = { Text("Search apps") }, singleLine = true)
            val shown = apps.filter { filter.isBlank() || it.label.contains(filter, true) }
                .sortedByDescending { it.pkg in allowed }
            shown.take(if (filter.isBlank()) 40 else 200).forEach { a ->
                Row(verticalAlignment = Alignment.CenterVertically) {
                    a.icon?.let { Image(it.asImageBitmap(), null, Modifier.size(32.dp)) }
                    Text(a.label, Modifier.weight(1f).padding(start = 10.dp))
                    Checkbox(a.pkg in allowed, { Prefs.setAllowed(a.pkg, it) })
                }
            }
        }

        Section("This phone") {
            OutlinedTextField(name, { name = it; Prefs.deviceName = it }, Modifier.fillMaxWidth(), label = { Text("Name shown on the PC") }, singleLine = true)
        }

        Section("Internet server", "Your free Cloudflare worker address, e.g. https://teachlink.yourname.workers.dev (see SETUP.md).") {
            OutlinedTextField(cloud, { cloud = it }, Modifier.fillMaxWidth(), singleLine = true, label = { Text("https://…workers.dev") })
            OutlinedButton(onClick = { Prefs.cloudUrl = cloud }) { Text("Save") }
        }

        Section("Trusted PCs", "These reconnect without a PIN (each USB's Firefox remembers its own id).") {
            if (trusted.isEmpty()) Text("None.", style = MaterialTheme.typography.bodySmall)
            trusted.forEach { t ->
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(t.name, Modifier.weight(1f))
                    TextButton(onClick = { Prefs.untrust(t.id); trusted = Prefs.trustedPcs() }) { Text("Forget") }
                }
            }
        }

        Section("GeckoBrowser bridge", "Paste this key into the TeachLink extension's settings in GeckoBrowser. Only apps on this phone can use it.") {
            Text(key, fontFamily = FontFamily.Monospace, style = MaterialTheme.typography.titleMedium)
            Row {
                TextButton(onClick = {
                    ctx.getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newPlainText("TeachLink key", key))
                }) { Text("Copy") }
                TextButton(onClick = { Prefs.resetBridgeKey(); key = Prefs.bridgeKey }) { Text("Make a new key") }
            }
            Text("Address: http://127.0.0.1:${Prefs.port}", style = MaterialTheme.typography.bodySmall)
        }
        Text("TeachLink ${app.teachlink.BuildConfig.VERSION_NAME}", Modifier.padding(20.dp), style = MaterialTheme.typography.bodySmall)
    }
}

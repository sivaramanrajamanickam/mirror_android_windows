package app.teachlink.ui

import android.content.Intent
import android.net.Uri
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Cast
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Share
import androidx.compose.material3.Button
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.core.content.FileProvider
import app.teachlink.MainActivity
import app.teachlink.data.Prefs
import app.teachlink.data.SharedFolder
import app.teachlink.drive.DriveSync
import app.teachlink.session.Transfers
import kotlinx.coroutines.launch

@Composable
fun FilesScreen(modifier: Modifier, act: MainActivity, onGoogleSignIn: () -> Unit) {
    val ctx = LocalContext.current
    val files by SharedFolder.files.collectAsState()
    val driveStatus by DriveSync.status.collectAsState()
    val needsSignIn by DriveSync.needsSignIn.collectAsState()
    var syncOn by remember { mutableStateOf(Prefs.driveSyncOn) }
    var convert by remember { mutableStateOf(Prefs.autoConvertOffice) }
    val scope = rememberCoroutineScope()
    val pick = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris ->
        uris.forEach { SharedFolder.import(ctx, it) }
        if (uris.isNotEmpty()) DriveSync.kick()
    }
    LaunchedEffect(Unit) { SharedFolder.refresh() }

    Column(modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
        Section("Shared folder", "The PC can open, download and upload files here. Location: " +
            if (SharedFolder.isPublic) "Internal storage/TeachLink" else "inside the app (allow All files access to use a normal folder)") {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Button(onClick = { pick.launch(arrayOf("*/*")) }) { Text("Add files") }
                if (!SharedFolder.isPublic) OutlinedButton(onClick = {
                    ctx.startActivity(Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION, Uri.parse("package:${ctx.packageName}"))
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                }) { Text("All files access") }
            }
            if (files.isEmpty()) Text("Empty. Add files here, share files to \"Show on PC\", or drop files onto the TeachLink page on the PC.",
                style = MaterialTheme.typography.bodySmall)
            files.forEach { f ->
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text(f.name, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        Text(size(f.size), style = MaterialTheme.typography.bodySmall)
                    }
                    IconButton(onClick = { Transfers.showFolderFile(f.name) }) { Icon(Icons.Default.Cast, "Show on PC") }
                    IconButton(onClick = {
                        val file = SharedFolder.resolve(f.name) ?: return@IconButton
                        val uri = FileProvider.getUriForFile(ctx, "${ctx.packageName}.files", file)
                        ctx.startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).setType(f.mime).putExtra(Intent.EXTRA_STREAM, uri)
                            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION), "Share").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                    }) { Icon(Icons.Default.Share, "Share") }
                    IconButton(onClick = { SharedFolder.delete(f.name); DriveSync.kick() }) { Icon(Icons.Default.Delete, "Delete") }
                }
            }
        }

        Section("Word, Excel & PowerPoint on the PC", "The phone can control Google versions (scroll, next slide). It can't control the PC's own Office programs.") {
            var mode by remember { mutableStateOf(Prefs.officeMode) }
            listOf(
                "auto" to "Auto: slides as Google Slides, others in the PC's Office if it has it",
                "google" to "Always the Google version (phone can control)",
                "local" to "Always the PC's own Office (no phone control)",
            ).forEach { (k, label) ->
                Row(verticalAlignment = Alignment.CenterVertically) {
                    androidx.compose.material3.RadioButton(mode == k, { mode = k; Prefs.officeMode = k; app.teachlink.session.Hub.broadcastStatus() })
                    Text(label, style = MaterialTheme.typography.bodyMedium)
                }
            }
        }

        Section("Google Drive sync", "Keeps this folder and \"TeachLink\" in your Drive the same, both ways. Open it on any PC at drive.google.com.") {
            if (!syncOn || needsSignIn) Button(onClick = onGoogleSignIn, Modifier.fillMaxWidth()) {
                Text(if (needsSignIn) "Sign in to Google again" else "Connect Google Drive")
            } else {
                Text("Account: ${Prefs.driveEmail ?: "Google"}", style = MaterialTheme.typography.bodySmall)
                Text(driveStatus, style = MaterialTheme.typography.bodySmall)
                val fid by DriveSync.folderId.collectAsState()
                val link = fid?.let { "https://drive.google.com/drive/folders/$it" }
                if (link == null) Text("The folder link appears here after the first sync. Tap Sync now.", style = MaterialTheme.typography.bodySmall)
                else {
                    Text(link, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.primary)
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Button(onClick = {
                            runCatching { ctx.startActivity(android.content.Intent(android.content.Intent.ACTION_VIEW, android.net.Uri.parse(link))) }
                        }) { Text("Open in Drive") }
                        OutlinedButton(onClick = {
                            ctx.getSystemService(android.content.ClipboardManager::class.java)
                                .setPrimaryClip(android.content.ClipData.newPlainText("TeachLink Drive folder", link))
                            android.widget.Toast.makeText(ctx, "Link copied", android.widget.Toast.LENGTH_SHORT).show()
                        }) { Text("Copy link") }
                    }
                }
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedButton(onClick = { scope.launch { DriveSync.syncNow(ctx) } }) { Text("Sync now") }
                    OutlinedButton(onClick = { Prefs.driveSyncOn = false; syncOn = false; DriveSync.cancel(ctx) }) { Text("Turn off") }
                }
            }
            SwitchRow("Make Google copies of Office files", convert, "Word → Docs, Excel → Sheets, PowerPoint → Slides. Edits in the Google copy come back to the phone.") {
                convert = it; Prefs.autoConvertOffice = it
            }
            act.driveMessage?.let { Text(it, style = MaterialTheme.typography.bodySmall) }
        }
    }
}

private fun size(b: Long) = when {
    b < 1024 -> "$b B"
    b < 1024 * 1024 -> "${b / 1024} KB"
    else -> String.format("%.1f MB", b / 1048576.0)
}

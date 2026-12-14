package app.teachlink

import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.widget.Toast
import androidx.activity.ComponentActivity
import app.teachlink.data.SharedFolder
import app.teachlink.drive.DriveSync
import app.teachlink.session.Commands
import app.teachlink.session.Hub
import app.teachlink.session.Transfers
import kotlinx.coroutines.runBlocking

/**
 * "Share > Show on PC" from any app: links (YouTube, Chrome, GeckoBrowser...) open on the PC,
 * files are copied into the shared folder and shown on the PC.
 */
class ShareActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val pcs = runBlocking(Hub.scope.coroutineContext) { Hub.connectedCount() }
        if (pcs == 0) {
            Toast.makeText(this, "No PC connected. Open TeachLink and start a session first.", Toast.LENGTH_LONG).show()
            startActivity(Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            finish(); return
        }
        val streams = streams(intent)
        if (streams.isNotEmpty()) {
            var n = 0
            var imported = 0
            streams.forEach { uri ->
                // Browser exports (bookmarks, history, passwords) go to Firefox's import, never into the
                // shared folder: passwords must not end up synced to Drive.
                val kind = browserExportKind(uri)
                if (kind != null) {
                    val bytes = contentResolver.openInputStream(uri)?.use { it.readBytes() } ?: return@forEach
                    Transfers.sendBytes(SharedFolder.displayName(this, uri) ?: "$kind.txt", "text/plain", bytes, "import-$kind")
                    imported++
                    return@forEach
                }
                // Keep a copy in the shared folder so the PC can open it again, and Drive can sync it.
                val f = SharedFolder.import(this, uri)
                if (f != null) { Transfers.showFolderFile(f.name); n++ } else Transfers.showUri(this, uri, intent.type)
            }
            if (n > 0) DriveSync.kick()
            Toast.makeText(this, if (imported > 0) "Sending browser data to the PC's Firefox" else "Sending ${streams.size} file(s) to the PC", Toast.LENGTH_SHORT).show()
        } else {
            val text = intent.getStringExtra(Intent.EXTRA_TEXT) ?: intent.getStringExtra(Intent.EXTRA_SUBJECT)
            if (text.isNullOrBlank()) Toast.makeText(this, "Nothing to show", Toast.LENGTH_SHORT).show()
            else {
                Hub.sendCommand(Commands.openSmart(text))
                Toast.makeText(this, "Showing on the PC", Toast.LENGTH_SHORT).show()
            }
        }
        finish()
    }

    /** Recognises GeckoBrowser / Chrome exports by their first few KB. */
    private fun browserExportKind(uri: Uri): String? {
        val head = runCatching {
            contentResolver.openInputStream(uri)?.use { i -> val b = ByteArray(4096); val n = i.read(b); if (n > 0) String(b, 0, n) else "" }
        }.getOrNull()?.lowercase() ?: return null
        val firstLine = head.lineSequence().firstOrNull()?.trim().orEmpty()
        return when {
            head.contains("netscape-bookmark-file") -> "bookmarks"
            head.trimStart().startsWith("{") && head.contains("\"geckobrowser-session\"") -> "history"
            firstLine.contains("url") && firstLine.contains("password") && firstLine.contains("username") -> "logins"
            else -> null
        }
    }

    @Suppress("DEPRECATION")
    private fun streams(i: Intent): List<Uri> = when (i.action) {
        Intent.ACTION_SEND -> listOfNotNull(
            if (Build.VERSION.SDK_INT >= 33) i.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java) else i.getParcelableExtra(Intent.EXTRA_STREAM)
        )
        Intent.ACTION_SEND_MULTIPLE ->
            (if (Build.VERSION.SDK_INT >= 33) i.getParcelableArrayListExtra(Intent.EXTRA_STREAM, Uri::class.java) else i.getParcelableArrayListExtra(Intent.EXTRA_STREAM))
                .orEmpty()
        else -> emptyList()
    }
}

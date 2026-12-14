package app.teachlink

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.IntentSenderRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Folder
import androidx.compose.material.icons.filled.Link
import androidx.compose.material.icons.filled.ScreenShare
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.TouchApp
import androidx.compose.material3.Icon
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.core.content.ContextCompat
import androidx.lifecycle.lifecycleScope
import app.teachlink.data.Prefs
import app.teachlink.drive.DriveSync
import app.teachlink.drive.GoogleAuth
import app.teachlink.session.SessionService
import app.teachlink.ui.ApprovalDialog
import app.teachlink.ui.ConnectScreen
import app.teachlink.ui.FilesScreen
import app.teachlink.ui.MoreScreen
import app.teachlink.ui.RemoteScreen
import app.teachlink.ui.ScreenShareScreen
import app.teachlink.ui.TeachTheme
import com.google.android.gms.auth.api.identity.AuthorizationResult
import kotlinx.coroutines.launch

class MainActivity : ComponentActivity() {

    private var tab by mutableIntStateOf(0)
    var driveMessage by mutableStateOf<String?>(null)
        private set

    private val projection = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { r ->
        val data = r.data
        if (r.resultCode == RESULT_OK && data != null) SessionService.mirror(this, data)
    }
    private val askAudio = registerForActivityResult(ActivityResultContracts.RequestPermission()) { startProjection() }
    private val askNotes = registerForActivityResult(ActivityResultContracts.RequestPermission()) {}
    private val google = registerForActivityResult(ActivityResultContracts.StartIntentSenderForResult()) { r ->
        runCatching { GoogleAuth.resultFromIntent(this, r.data) }.onSuccess { onGoogle(it) }
            .onFailure { driveMessage = "Google sign-in cancelled" }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        if (Build.VERSION.SDK_INT >= 33 &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) askNotes.launch(Manifest.permission.POST_NOTIFICATIONS)
        handle(intent)
        setContent {
            TeachTheme {
                Scaffold(bottomBar = {
                    NavigationBar {
                        listOf(
                            Triple("Connect", Icons.Default.Link, 0),
                            Triple("Remote", Icons.Default.TouchApp, 1),
                            Triple("Screen", Icons.Default.ScreenShare, 2),
                            Triple("Files", Icons.Default.Folder, 3),
                            Triple("More", Icons.Default.Settings, 4),
                        ).forEach { (label, icon, i) ->
                            NavigationBarItem(selected = tab == i, onClick = { tab = i },
                                icon = { Icon(icon, null) }, label = { Text(label) })
                        }
                    }
                }) { pad ->
                    val m = Modifier.padding(pad)
                    when (tab) {
                        0 -> ConnectScreen(m)
                        1 -> RemoteScreen(m)
                        2 -> ScreenShareScreen(m, onStartShare = ::requestMirror)
                        3 -> FilesScreen(m, this, onGoogleSignIn = ::signInGoogle)
                        else -> MoreScreen(m)
                    }
                    ApprovalDialog()
                }
            }
        }
    }

    override fun onNewIntent(intent: Intent) { super.onNewIntent(intent); handle(intent) }

    private fun handle(i: Intent?) {
        if (i?.action == ACTION_MIRROR) { tab = 2; requestMirror() }
    }

    /** Asks for the microphone first only if you turned on phone audio, then shows Android's screen-share dialog. */
    fun requestMirror() {
        val needAudio = Prefs.internalAudio || Prefs.micAudio
        if (needAudio && ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED)
            askAudio.launch(Manifest.permission.RECORD_AUDIO)
        else startProjection()
    }

    private fun startProjection() {
        val mpm = getSystemService(MediaProjectionManager::class.java)
        projection.launch(mpm.createScreenCaptureIntent())
    }

    fun signInGoogle() = lifecycleScope.launch {
        runCatching { GoogleAuth.authorize(this@MainActivity, Prefs.driveEmail) }
            .onSuccess { r ->
                val pi = r.pendingIntent
                if (r.hasResolution() && pi != null) google.launch(IntentSenderRequest.Builder(pi.intentSender).build())
                else onGoogle(r)
            }
            .onFailure { driveMessage = "Google sign-in failed: ${it.message}. See SETUP.md (Google sign-in key)." }
    }

    private fun onGoogle(r: AuthorizationResult) {
        GoogleAuth.emailOf(r)?.let { Prefs.driveEmail = it }
        Prefs.driveSyncOn = true
        DriveSync.schedule(this)
        driveMessage = "Google Drive connected"
        lifecycleScope.launch { DriveSync.syncNow(this@MainActivity) }
    }

    companion object { const val ACTION_MIRROR = "app.teachlink.MIRROR" }
}

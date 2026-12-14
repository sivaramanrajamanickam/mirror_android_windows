package app.teachlink.ui

import android.content.Intent
import android.provider.Settings
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import app.teachlink.control.RemoteControlService
import app.teachlink.data.Prefs
import app.teachlink.data.Quality
import app.teachlink.media.ScreenMirror
import app.teachlink.session.Hub
import app.teachlink.session.SessionService

/** Backup mode: show the phone screen on the PC and let the PC's mouse and keyboard drive it. */
@Composable
fun ScreenShareScreen(modifier: Modifier, onStartShare: () -> Unit) {
    val ctx = LocalContext.current
    val st by Hub.state.collectAsState()
    val control by Prefs.controlEnabled.collectAsState()
    val onlyAllowed by Prefs.onlyAllowedApps.collectAsState()
    val a11y by RemoteControlService.running.collectAsState()
    var quality by remember { mutableStateOf(Prefs.quality) }
    var internal by remember { mutableStateOf(Prefs.internalAudio) }
    var mic by remember { mutableStateOf(Prefs.micAudio) }

    Column(modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
        if (!st.running) NotRunningHint()
        Section("Screen sharing", "For phone-only apps. Android asks your permission every time; a notification shows while sharing.") {
            if (st.mirroring) {
                Text("Sharing now · ${st.stats.width}×${st.stats.height} · ${st.stats.fps.toInt()} fps · ${st.stats.kbps} kbps", color = Mint)
                Button(onClick = { SessionService.send(ctx, SessionService.ACTION_STOP_MIRROR) }, Modifier.fillMaxWidth(),
                    colors = ButtonDefaults.buttonColors(containerColor = Rose)) { Text("Stop sharing screen") }
            } else {
                if (st.mirrorAsked) Text("A PC asked to see your screen.", color = Amber)
                Button(onClick = onStartShare, Modifier.fillMaxWidth(), enabled = st.running) { Text("Start sharing screen") }
            }
        }

        Section("Quality") {
            Quality.entries.forEach { q ->
                Row(verticalAlignment = Alignment.CenterVertically) {
                    RadioButton(quality == q, { quality = q; Prefs.quality = q; if (st.mirroring) ScreenMirror.applyQuality(q) })
                    Text(q.label)
                }
            }
            Text("High needs a strong phone and network. Auto steps down when the link struggles.", style = MaterialTheme.typography.bodySmall)
        }

        Section("Sound to the PC") {
            SwitchRow("Phone sound (videos, apps)", internal, "Some apps block this, as Android allows") {
                internal = it; Prefs.internalAudio = it; ScreenMirror.setAudio(it, mic, false)
            }
            SwitchRow("Microphone", mic, "Your voice through the PC speakers") {
                mic = it; Prefs.micAudio = it; ScreenMirror.setAudio(internal, it, false)
            }
            Text("Changes take full effect the next time you start sharing.", style = MaterialTheme.typography.bodySmall)
        }

        if (app.teachlink.BuildConfig.PC_CONTROL) {
            Section("PC control", "Lets the PC mouse and keyboard tap, swipe and type on the phone while sharing.") {
                if (!a11y) {
                    Text("Step 1: switch on \"TeachLink PC control\" in Accessibility settings (Installed apps / Downloaded apps).", style = MaterialTheme.typography.bodySmall)
                    OutlinedButton(onClick = {
                        ctx.startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                    }) { Text("Open Accessibility settings") }
                } else Text("✓ Accessibility service is on", color = Mint)
                SwitchRow("Allow PC control now", control, if (control) "The PC can control the phone" else "PC input is ignored", enabled = a11y) {
                    Prefs.setControlEnabled(it); Hub.broadcastStatus()
                }
                SwitchRow("Only in my allowed apps", onlyAllowed, "Choose the apps in More > Apps the PC may control") {
                    Prefs.setOnlyAllowedApps(it)
                }
            }

            Section("Typing from the PC", "Most apps work automatically on Android 13+. If an app ignores typing, use the TeachLink keyboard.") {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedButton(onClick = {
                        ctx.startActivity(Intent(Settings.ACTION_INPUT_METHOD_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                    }) { Text("Enable keyboard") }
                    OutlinedButton(onClick = {
                        ctx.getSystemService(android.view.inputmethod.InputMethodManager::class.java).showInputMethodPicker()
                    }) { Text("Switch keyboard") }
                }
            }
        } else {
            Section("PC control", "This is TeachLink (standard). The PC can see your screen but not tap or type on it.") {
                Text("Google Play Protect blocks downloaded apps that can control the phone, so that part is in TeachLink Full. " +
                    "To get it, install the Full APK from a PC with a USB cable (adb install). The steps are in the setup guide. " +
                    "Commands, YouTube, files, the class camera and Drive all work here without it.",
                    style = MaterialTheme.typography.bodySmall)
            }
        }
        Text("Secure screens (banking apps, passwords, some video apps) stay black or blocked; that is Android protecting you.",
            Modifier.padding(20.dp), style = MaterialTheme.typography.bodySmall)
    }
}

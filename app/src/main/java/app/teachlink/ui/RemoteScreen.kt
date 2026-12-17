package app.teachlink.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.ArrowForward
import androidx.compose.material.icons.automirrored.filled.KeyboardReturn
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Fullscreen
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material.icons.filled.KeyboardArrowUp
import androidx.compose.material.icons.filled.Pause
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.ZoomIn
import androidx.compose.material.icons.filled.ZoomOut
import androidx.compose.material3.Button
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import app.teachlink.session.Commands
import app.teachlink.session.Hub

/**
 * Command mode: the PC does things itself (opens pages, plays YouTube, scrolls) - you just steer.
 */
@Composable
fun RemoteScreen(modifier: Modifier) {
    val st by Hub.state.collectAsState()
    var link by remember { mutableStateOf("") }
    var typed by remember { mutableStateOf("") }
    var blank by remember { mutableStateOf(false) }
    var lockBrowsers by remember { mutableStateOf(true) }
    var lockTabs by remember { mutableStateOf(false) }

    Column(modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
        if (!st.running) NotRunningHint()

        Section("Show on the PC", "Paste or type a link, YouTube link or search words. Tip: in any app, tap Share > \"Show on PC\".") {
            OutlinedTextField(
                link, { link = it }, Modifier.fillMaxWidth(), singleLine = true,
                placeholder = { Text("youtube.com/watch?v=…  or  photosynthesis video") },
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Go),
                keyboardActions = KeyboardActions(onGo = { if (link.isNotBlank()) sendCmd(Commands.openSmart(link)) }),
            )
            Button(onClick = { if (link.isNotBlank()) sendCmd(Commands.openSmart(link)) }, Modifier.fillMaxWidth()) { Text("Show on PC") }
        }

        Section("Video (YouTube player on the PC)") {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                PadButton("10s", Icons.AutoMirrored.Filled.ArrowBack, Modifier.weight(1f)) { sendCmd(Commands.yt("rel", -10.0)) }
                PadButton("", Icons.Default.PlayArrow, Modifier.weight(1f)) { sendCmd(Commands.yt("play")) }
                PadButton("", Icons.Default.Pause, Modifier.weight(1f)) { sendCmd(Commands.yt("pause")) }
                PadButton("10s", Icons.AutoMirrored.Filled.ArrowForward, Modifier.weight(1f)) { sendCmd(Commands.yt("rel", 10.0)) }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                PadButton("Vol −", null, Modifier.weight(1f)) { sendCmd(Commands.yt("vol", -10.0)) }
                PadButton("Vol +", null, Modifier.weight(1f)) { sendCmd(Commands.yt("vol", 10.0)) }
                PadButton("Mute", null, Modifier.weight(1f)) { sendCmd(Commands.yt("mute")) }
                PadButton("CC", null, Modifier.weight(1f)) { sendCmd(Commands.yt("cc")) }
            }
        }

        ScrollSection()

        Section("Page on the PC", "Needs the TeachLink add-on in the USB's Firefox for pages other than the TeachLink tab.") {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                PadButton("", Icons.AutoMirrored.Filled.ArrowBack, Modifier.weight(1f)) { sendCmd(Commands.tab("back")) }
                PadButton("", Icons.AutoMirrored.Filled.ArrowForward, Modifier.weight(1f)) { sendCmd(Commands.tab("forward")) }
                PadButton("", Icons.Default.Refresh, Modifier.weight(1f)) { sendCmd(Commands.tab("reload")) }
                PadButton("", Icons.Default.Fullscreen, Modifier.weight(1f)) { sendCmd(Commands.tab("fullscreen")) }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                PadButton("◀ Tab", null, Modifier.weight(1f)) { sendCmd(Commands.tab("prev")) }
                PadButton("Tab ▶", null, Modifier.weight(1f)) { sendCmd(Commands.tab("next")) }
                PadButton("TeachLink", null, Modifier.weight(1f)) { sendCmd(Commands.tab("home")) }
                PadButton("", Icons.Default.Close, Modifier.weight(1f)) { sendCmd(Commands.tab("close")) }
            }
        }

        MouseSection()

        Section("Type on the PC", "Goes into the box you clicked on the PC page. If no box is selected, it works like the address bar: press ⏎ to go to that website or search. (Firefox's own address bar can't take typing from the phone.)") {
            OutlinedTextField(
                typed, { typed = it }, Modifier.fillMaxWidth(),
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Send),
                keyboardActions = KeyboardActions(onSend = { sendCmd(Commands.type(typed)); typed = "" }),
            )
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                PadButton("Send text", null, Modifier.weight(2f)) { if (typed.isNotEmpty()) { sendCmd(Commands.type(typed)); typed = "" } }
                PadButton("⌫", null, Modifier.weight(1f)) { sendCmd(Commands.key("Backspace")) }
                PadButton("", Icons.AutoMirrored.Filled.KeyboardReturn, Modifier.weight(1f)) { sendCmd(Commands.key("Enter")) }
            }
            PadButton("Go to this website / search on the PC", null, Modifier.fillMaxWidth()) {
                if (typed.isNotBlank()) { sendCmd(Commands.go(typed.trim())); typed = "" }
            }
        }

        Section("Laser pointer", "Move your finger here: a red dot follows on the PC screen.") {
            LaserPad()
        }

        DrawSection()

        CameraSection()

        Section("Classroom") {
            SwitchRow("Hide the PC screen", blank, "Shows a calm blank screen until you switch it off") {
                blank = it; sendCmd(Commands.blank(it))
            }
            SwitchRow("Class lock: close other browsers", lockBrowsers,
                "Chrome, Edge and other browsers opened on the PC close within 2 seconds. On by default. Only TeachLink's Firefox can browse. Ends when it closes.") {
                lockBrowsers = it; sendCmd(Commands.lock(browsers = it))
            }
            SwitchRow("Class lock: only tabs I open", lockTabs, "New tabs in TeachLink's Firefox that you didn't open from the phone are closed.") {
                lockTabs = it; sendCmd(Commands.lock(tabs = it))
            }
        }
    }
}

/**
 * Touchpad for the PC pointer. Moves are batched (about 40 a second) with gentle acceleration,
 * so slow moves are precise and quick flicks cross the whole screen.
 */
@Composable
private fun LaserPad() {
    var last by remember { mutableLongStateOf(0L) }
    Box(
        Modifier.fillMaxWidth().height(200.dp).clip(RoundedCornerShape(18.dp)).background(Color(0xFF111827))
            .pointerInput(Unit) {
                detectDragGestures(
                    onDragStart = { o -> sendCmd(Commands.laser((o.x / size.width).toDouble(), (o.y / size.height).toDouble(), true)) },
                    onDragEnd = { sendCmd(Commands.laser(0.0, 0.0, false)) },
                    onDragCancel = { sendCmd(Commands.laser(0.0, 0.0, false)) },
                ) { change, _ ->
                    val now = System.currentTimeMillis()
                    if (now - last > 33) { // about 30 updates a second is plenty
                        last = now
                        val p = change.position
                        sendCmd(Commands.laser((p.x / size.width).toDouble().coerceIn(0.0, 1.0), (p.y / size.height).toDouble().coerceIn(0.0, 1.0), true))
                    }
                }
            }
            .pointerInput(Unit) { detectTapGestures { } },
        contentAlignment = Alignment.Center,
    ) { Text("Laser touchpad", color = Color(0xFF6B7280), style = MaterialTheme.typography.bodySmall) }
}

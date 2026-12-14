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

        Section("Page on the PC", "Needs the TeachLink add-on in the USB's Firefox for pages other than the TeachLink tab.") {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                PadButton("", Icons.Default.KeyboardArrowUp, Modifier.weight(1f)) { sendCmd(Commands.scroll(-1)) }
                PadButton("", Icons.Default.KeyboardArrowDown, Modifier.weight(1f)) { sendCmd(Commands.scroll(1)) }
                PadButton("", Icons.Default.ZoomOut, Modifier.weight(1f)) { sendCmd(Commands.zoom("out")) }
                PadButton("", Icons.Default.ZoomIn, Modifier.weight(1f)) { sendCmd(Commands.zoom("in")) }
            }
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
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                PadButton("Prev slide/page", null, Modifier.weight(1f)) { sendCmd(Commands.media("prev")) }
                PadButton("Next slide/page", null, Modifier.weight(1f)) { sendCmd(Commands.media("next")) }
            }
        }

        Section("Mouse pad", "Slide one finger to move the pointer on the PC. Tap = click, tap twice = double-click, " +
            "hold or two-finger tap = right-click, two fingers up/down = scroll. Click a text box, then type below.") {
            MousePad()
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                PadButton("Left", null, Modifier.weight(1f)) { sendCmd(Commands.mouseClick("left")) }
                PadButton("Double", null, Modifier.weight(1f)) { sendCmd(Commands.mouseClick("double")) }
                PadButton("Right", null, Modifier.weight(1f)) { sendCmd(Commands.mouseClick("right")) }
                PadButton("Center", null, Modifier.weight(1f)) { sendCmd(Commands.mouse("center")) }
            }
        }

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
private fun MousePad() {
    var speed by remember { mutableStateOf(1f) }
    var lastTapAt by remember { mutableLongStateOf(0L) }
    Box(
        Modifier.fillMaxWidth().height(260.dp).clip(RoundedCornerShape(18.dp)).background(Color(0xFF1E293B))
            .pointerInput(Unit) {
                val slop = viewConfiguration.touchSlop
                awaitEachGesture {
                    val first = awaitFirstDown(requireUnconsumed = false)
                    val startAt = first.uptimeMillis
                    var maxFingers = 1
                    var travelled = 0f
                    var accX = 0f; var accY = 0f; var accScroll = 0f
                    var lastSend = startAt
                    var lastMoveAt = startAt
                    var rightSent = false
                    while (true) {
                        val ev = awaitPointerEvent()
                        val down = ev.changes.filter { it.pressed }
                        if (down.isEmpty()) break
                        maxFingers = maxOf(maxFingers, down.size)
                        val now = ev.changes.first().uptimeMillis
                        if (down.size >= 2) {
                            val dy = down.map { it.position.y - it.previousPosition.y }.average().toFloat()
                            accScroll += dy; travelled += kotlin.math.abs(dy)
                        } else if (maxFingers == 1) {
                            val c = down.first()
                            val dx = c.position.x - c.previousPosition.x
                            val dy = c.position.y - c.previousPosition.y
                            val dist = kotlin.math.sqrt(dx * dx + dy * dy)
                            travelled += dist
                            val dt = (now - lastMoveAt).coerceAtLeast(1).toFloat()
                            lastMoveAt = now
                            val v = dist / density / dt                    // dp per ms
                            val gain = speed * (1f + (v * 1.6f).coerceAtMost(3f))
                            accX += dx / density * gain; accY += dy / density * gain
                            // Long press without moving = right-click.
                            if (!rightSent && travelled < slop && now - startAt > 650) {
                                rightSent = true; sendCmd(Commands.mouseClick("right"))
                            }
                        }
                        ev.changes.forEach { it.consume() }
                        if (now - lastSend >= 25) {
                            if (accX != 0f || accY != 0f) { sendCmd(Commands.mouseMove(accX, accY)); accX = 0f; accY = 0f }
                            if (kotlin.math.abs(accScroll) >= 2f) { sendCmd(Commands.mouseScroll(-accScroll / density * 2f)); accScroll = 0f }
                            lastSend = now
                        }
                    }
                    if (accX != 0f || accY != 0f) sendCmd(Commands.mouseMove(accX, accY))
                    if (kotlin.math.abs(accScroll) >= 2f) sendCmd(Commands.mouseScroll(-accScroll / density * 2f))
                    val end = System.currentTimeMillis()
                    val held = android.os.SystemClock.uptimeMillis() - startAt
                    if (!rightSent && travelled < slop * 1.5f && held < 400) {
                        if (maxFingers >= 2) sendCmd(Commands.mouseClick("right"))
                        else if (end - lastTapAt < 350) { sendCmd(Commands.mouseClick("double")); lastTapAt = 0L }
                        else { sendCmd(Commands.mouseClick("left")); lastTapAt = end }
                    }
                }
            },
        contentAlignment = Alignment.Center,
    ) { Text("Mouse pad", color = Color(0xFF64748B), style = MaterialTheme.typography.bodySmall) }
    Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
        Text("Pointer speed", style = MaterialTheme.typography.bodySmall)
        listOf("Slow" to 0.6f, "Normal" to 1f, "Fast" to 1.6f).forEach { (label, v) ->
            FilterChip(selected = speed == v, onClick = { speed = v }, label = { Text(label) })
        }
    }
}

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

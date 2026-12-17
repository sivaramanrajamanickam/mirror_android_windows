package app.teachlink.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.waitForUpOrCancellation
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import app.teachlink.session.Commands
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

private val PadBg = Color(0xFF1E293B)
private val Key = Color(0xFF334155)
private val KeyDown = Color(0xFF6366F1)
private val Locked = Color(0xFFF59E0B)

/** A button that acts once when pressed and keeps repeating while you hold it. */
@Composable
private fun RepeatKey(label: String, modifier: Modifier = Modifier, onFire: () -> Unit) {
    val scope = rememberCoroutineScope()
    val fire by rememberUpdatedState(onFire)
    var down by remember { mutableStateOf(false) }
    Box(
        modifier.height(54.dp).clip(RoundedCornerShape(14.dp)).background(if (down) KeyDown else Key)
            .pointerInput(Unit) {
                awaitEachGesture {
                    awaitFirstDown().consume()
                    down = true
                    val job = scope.launch { fire(); delay(380); while (true) { fire(); delay(110) } }
                    waitForUpOrCancellation()
                    job.cancel(); down = false
                }
            },
        contentAlignment = Alignment.Center,
    ) { Text(label, color = Color.White, fontWeight = FontWeight.SemiBold) }
}

/**
 * Scroll the PC page (web pages, Google Sheets, PDFs, pictures, Word/Docs): arrows scroll a little and
 * keep going while held; Page up/down move about a screen. Also zoom and next/previous page.
 */
@Composable
fun ScrollSection() {
    Section("Scroll and zoom", "Hold an arrow to keep scrolling. Works on web pages, Excel/Google Sheets, PDFs, pictures and Word/Google Docs. Left/right moves wide pages and spreadsheets sideways.") {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            // D-pad
            Column(Modifier.weight(1.3f), verticalArrangement = Arrangement.spacedBy(6.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                RepeatKey("▲", Modifier.width(70.dp)) { sendCmd(Commands.scroll(0, -1)) }
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    RepeatKey("◀", Modifier.width(70.dp)) { sendCmd(Commands.scroll(-1, 0)) }
                    RepeatKey("▶", Modifier.width(70.dp)) { sendCmd(Commands.scroll(1, 0)) }
                }
                RepeatKey("▼", Modifier.width(70.dp)) { sendCmd(Commands.scroll(0, 1)) }
            }
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                RepeatKey("Page ▲", Modifier.fillMaxWidth()) { sendCmd(Commands.scroll(0, -5)) }
                RepeatKey("Page ▼", Modifier.fillMaxWidth()) { sendCmd(Commands.scroll(0, 5)) }
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    RepeatKey("Top", Modifier.weight(1f)) { sendCmd(Commands.key("Home")) }
                    RepeatKey("End", Modifier.weight(1f)) { sendCmd(Commands.key("End")) }
                }
            }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            RepeatKey("−  Zoom", Modifier.weight(1f)) { sendCmd(Commands.zoom("out")) }
            RepeatKey("Fit", Modifier.weight(1f)) { sendCmd(Commands.zoom("reset")) }
            RepeatKey("Zoom  +", Modifier.weight(1f)) { sendCmd(Commands.zoom("in")) }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            RepeatKey("◀ Prev page / slide", Modifier.weight(1f)) { sendCmd(Commands.media("prev")) }
            RepeatKey("Next page / slide ▶", Modifier.weight(1f)) { sendCmd(Commands.media("next")) }
        }
    }
}

/**
 * Laptop-style touchpad: the pad moves the pointer (tap = click, two fingers = scroll in any
 * direction), with real Left and Right buttons underneath. Hold Left while moving on the pad to drag,
 * or switch on Click lock to keep the left button pressed hands-free (tap the pad or Left to let go).
 */
@Composable
fun MouseSection() {
    var speed by remember { mutableStateOf(1f) }
    var lastTapAt by remember { mutableLongStateOf(0L) }
    var leftDown by remember { mutableStateOf(false) }
    var locked by remember { mutableStateOf(false) }
    fun unlock() { if (locked || leftDown) sendCmd(Commands.mouseUp()); locked = false; leftDown = false }
    // Never leave the PC's button pressed when this screen goes away.
    DisposableEffect(Unit) { onDispose { if (locked) sendCmd(Commands.mouseUp()) } }
    val isLocked by rememberUpdatedState(locked)
    val dragging by rememberUpdatedState(locked || leftDown)

    Section("Mouse pad", "Like a laptop touchpad. One finger moves the pointer, tap = click, tap twice = double-click, " +
        "two fingers = scroll (up, down, left, right). Hold Left and move on the pad to drag, or use Click lock.") {
        Box(
            Modifier.fillMaxWidth().height(250.dp).clip(RoundedCornerShape(18.dp)).background(PadBg)
                .border(2.dp, if (locked) Locked else Color.Transparent, RoundedCornerShape(18.dp))
                .pointerInput(Unit) {
                    val slop = viewConfiguration.touchSlop
                    awaitEachGesture {
                        val first = awaitFirstDown(requireUnconsumed = false)
                        val startAt = first.uptimeMillis
                        var maxFingers = 1
                        var travelled = 0f
                        var accX = 0f; var accY = 0f; var accSx = 0f; var accSy = 0f
                        var lastSend = startAt; var lastMoveAt = startAt
                        var rightSent = false
                        while (true) {
                            val ev = awaitPointerEvent()
                            val down = ev.changes.filter { it.pressed }
                            if (down.isEmpty()) break
                            maxFingers = maxOf(maxFingers, down.size)
                            val now = ev.changes.first().uptimeMillis
                            if (down.size >= 2) {
                                val dx = down.map { it.position.x - it.previousPosition.x }.average().toFloat()
                                val dy = down.map { it.position.y - it.previousPosition.y }.average().toFloat()
                                accSx += dx; accSy += dy; travelled += kotlin.math.abs(dx) + kotlin.math.abs(dy)
                            } else if (maxFingers == 1) {
                                val c = down.first()
                                val dx = c.position.x - c.previousPosition.x
                                val dy = c.position.y - c.previousPosition.y
                                val dist = kotlin.math.sqrt(dx * dx + dy * dy)
                                travelled += dist
                                val dt = (now - lastMoveAt).coerceAtLeast(1).toFloat(); lastMoveAt = now
                                val v = dist / density / dt
                                // Slower, steadier pointer while dragging so you can aim.
                                val gain = speed * (if (dragging) 0.8f else 1f + (v * 1.6f).coerceAtMost(3f))
                                accX += dx / density * gain; accY += dy / density * gain
                                if (!dragging && !rightSent && travelled < slop && now - startAt > 650) {
                                    rightSent = true; sendCmd(Commands.mouseClick("right"))
                                }
                            }
                            ev.changes.forEach { it.consume() }
                            if (now - lastSend >= 25) {
                                if (accX != 0f || accY != 0f) { sendCmd(Commands.mouseMove(accX, accY)); accX = 0f; accY = 0f }
                                if (kotlin.math.abs(accSx) + kotlin.math.abs(accSy) >= 2f) {
                                    sendCmd(Commands.mouseScroll(-accSy / density * 2f, -accSx / density * 2f)); accSx = 0f; accSy = 0f
                                }
                                lastSend = now
                            }
                        }
                        if (accX != 0f || accY != 0f) sendCmd(Commands.mouseMove(accX, accY))
                        val end = System.currentTimeMillis()
                        val held = android.os.SystemClock.uptimeMillis() - startAt
                        if (!rightSent && travelled < slop * 1.5f && held < 400) {
                            when {
                                isLocked -> unlock()                                   // tap ends the click lock (drop)
                                maxFingers >= 2 -> sendCmd(Commands.mouseClick("right"))
                                end - lastTapAt < 350 -> { sendCmd(Commands.mouseClick("double")); lastTapAt = 0L }
                                else -> { sendCmd(Commands.mouseClick("left")); lastTapAt = end }
                            }
                        }
                    }
                },
            contentAlignment = Alignment.Center,
        ) {
            Text(if (locked) "Click lock ON: move to drag, tap to drop" else "Mouse pad",
                color = if (locked) Locked else Color(0xFF64748B), style = MaterialTheme.typography.bodySmall)
        }
        // The two mouse buttons, like under a laptop touchpad.
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            Box(
                Modifier.weight(1f).height(64.dp).clip(RoundedCornerShape(topStart = 6.dp, topEnd = 6.dp, bottomStart = 18.dp, bottomEnd = 6.dp))
                    .background(if (leftDown || locked) KeyDown else Key)
                    .pointerInput(Unit) {
                        awaitEachGesture {
                            awaitFirstDown().consume()
                            if (isLocked) { unlock(); waitForUpOrCancellation(); return@awaitEachGesture }
                            leftDown = true; sendCmd(Commands.mouseDown())
                            waitForUpOrCancellation()
                            if (leftDown) { leftDown = false; if (!locked) sendCmd(Commands.mouseUp()) }
                        }
                    },
                contentAlignment = Alignment.Center,
            ) { Text(if (locked) "Left (locked)" else "Left", color = Color.White, fontWeight = FontWeight.SemiBold) }
            Box(
                Modifier.weight(1f).height(64.dp).clip(RoundedCornerShape(topStart = 6.dp, topEnd = 6.dp, bottomStart = 6.dp, bottomEnd = 18.dp))
                    .background(Key)
                    .pointerInput(Unit) {
                        awaitEachGesture { awaitFirstDown().consume(); if (waitForUpOrCancellation() != null) sendCmd(Commands.mouseClick("right")) }
                    },
                contentAlignment = Alignment.Center,
            ) { Text("Right", color = Color.White, fontWeight = FontWeight.SemiBold) }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
            FilterChip(locked, {
                if (locked) unlock() else { locked = true; if (!leftDown) sendCmd(Commands.mouseDown()); leftDown = false }
            }, label = { Text(if (locked) "🔒 Click lock ON" else "🔓 Click lock") })
            FilterChip(false, { sendCmd(Commands.mouseClick("double")) }, label = { Text("Double") })
            FilterChip(false, { sendCmd(Commands.mouse("center")) }, label = { Text("Center") })
        }
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
            Text("Speed", style = MaterialTheme.typography.bodySmall)
            Spacer(Modifier.size(2.dp))
            listOf("Slow" to 0.6f, "Normal" to 1f, "Fast" to 1.6f).forEach { (label, v) ->
                FilterChip(selected = speed == v, onClick = { speed = v }, label = { Text(label) })
            }
        }
    }
}

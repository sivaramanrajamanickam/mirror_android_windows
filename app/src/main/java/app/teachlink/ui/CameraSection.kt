package app.teachlink.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.size
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CameraAlt
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.FiberManualRecord
import androidx.compose.material.icons.filled.Stop
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import app.teachlink.session.Commands
import app.teachlink.session.Hub

/**
 * Class camera: the PC's webcam records video and/or takes a photo every few minutes onto the USB.
 * The classroom screen shows a blinking red REC badge the whole time.
 */
@Composable
fun CameraSection() {
    val ev by Hub.lastPcEvent.collectAsState()
    var recording by remember { mutableStateOf(false) }
    var photos by remember { mutableStateOf(false) }
    var live by remember { mutableStateOf(false) }
    var camOn by remember { mutableStateOf(false) }
    var interval by remember { mutableIntStateOf(60) }
    var files by remember { mutableStateOf(emptyList<Triple<String, String, Long>>()) }
    var confirmAll by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }

    // The PC reports its camera state and the files on the USB.
    LaunchedEffect(ev) {
        val e = ev ?: return@LaunchedEffect
        if (e.optString("kind") != "camera") return@LaunchedEffect
        recording = e.optBoolean("recording"); photos = e.optBoolean("photos")
        live = e.optBoolean("live"); camOn = e.optBoolean("on", recording || photos || live)
        if (e.has("interval")) interval = e.optInt("interval", interval)
        error = e.optString("error").ifEmpty { null }
        e.optJSONArray("files")?.let { a ->
            files = (0 until a.length()).map { i -> a.getJSONObject(i).let { Triple(it.optString("id"), it.optString("name"), it.optLong("size")) } }
        }
    }

    Section("Class camera", "Uses the PC's webcam. The board shows a blinking ● REC while it's on. Files go to the USB (TeachLink/Recordings).") {
        if (recording || photos) Row(verticalAlignment = Alignment.CenterVertically) {
            Icon(Icons.Default.FiberManualRecord, null, tint = Rose, modifier = Modifier.size(14.dp))
            Text(if (recording) "  Recording video" + (if (photos) " + photos" else "") else "  Taking a photo every ${label(interval)}",
                color = Rose, fontWeight = FontWeight.SemiBold)
        }
        error?.let { Text(it, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall) }
        SwitchRow("Show camera live on the PC screen", live, "Big live picture from the webcam, e.g. to show a book or worksheet to the class. Nothing is saved.") {
            live = it; sendCmd(Commands.camera(if (it) "live-on" else "live-off"))
        }
        OutlinedButton(onClick = { sendCmd(Commands.camera("off")); live = false }, Modifier.fillMaxWidth(), enabled = camOn || recording || photos || live) {
            Text(if (camOn || recording || photos || live) "Turn the camera off" else "Camera is off")
        }

        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
            if (!recording) Button(onClick = { sendCmd(Commands.camera("video-start")) }, Modifier.weight(1f),
                colors = ButtonDefaults.buttonColors(containerColor = Rose)) {
                Icon(Icons.Default.FiberManualRecord, null); Text(" Record video")
            } else Button(onClick = { sendCmd(Commands.camera("video-stop")) }, Modifier.weight(1f)) {
                Icon(Icons.Default.Stop, null); Text(" Stop video")
            }
            OutlinedButton(onClick = { sendCmd(Commands.camera("snap")) }, Modifier.weight(1f)) {
                Icon(Icons.Default.CameraAlt, null); Text(" Photo now")
            }
        }

        Text("Timed photos", style = MaterialTheme.typography.labelLarge)
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            listOf(15, 30, 60, 120, 300, 600).forEach { s ->
                FilterChip(interval == s, { interval = s; if (photos) sendCmd(Commands.camera("photos-start", s)) }, label = { Text(label(s)) })
            }
        }
        if (!photos) OutlinedButton(onClick = { sendCmd(Commands.camera("photos-start", interval)) }, Modifier.fillMaxWidth()) {
            Text("Start a photo every ${label(interval)}")
        } else OutlinedButton(onClick = { sendCmd(Commands.camera("photos-stop")) }, Modifier.fillMaxWidth()) { Text("Stop timed photos") }

        Row(verticalAlignment = Alignment.CenterVertically) {
            Text("On the USB (${files.size})", style = MaterialTheme.typography.labelLarge, modifier = Modifier.weight(1f))
            TextButton(onClick = { sendCmd(Commands.camera("list")) }) { Text("Refresh") }
            if (files.isNotEmpty()) TextButton(onClick = { confirmAll = true }) { Text("Delete all", color = Rose) }
        }
        Column {
            files.take(30).forEach { (id, name, size) ->
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text("$name · ${size / 1024} KB", Modifier.weight(1f), style = MaterialTheme.typography.bodySmall)
                    IconButton(onClick = { sendCmd(Commands.camera("delete", file = id)) }) { Icon(Icons.Default.Delete, "Delete") }
                }
            }
        }
    }
    if (confirmAll) AlertDialog(
        onDismissRequest = { confirmAll = false },
        title = { Text("Delete all recordings?") },
        text = { Text("Removes every class-camera video and photo from the USB. This can't be undone.") },
        confirmButton = { TextButton(onClick = { sendCmd(Commands.camera("delete-all")); confirmAll = false }) { Text("Delete all", color = Rose) } },
        dismissButton = { TextButton(onClick = { confirmAll = false }) { Text("Cancel") } },
    )
}

private fun label(s: Int) = if (s < 60) "${s}s" else "${s / 60} min"

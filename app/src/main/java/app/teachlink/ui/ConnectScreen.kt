package app.teachlink.ui

import android.content.Intent
import android.provider.Settings
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Computer
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.teachlink.data.Prefs
import app.teachlink.session.Hub
import app.teachlink.session.SessionService
import app.teachlink.util.Qr
import kotlinx.coroutines.launch

@Composable
fun ConnectScreen(modifier: Modifier) {
    val ctx = LocalContext.current
    val st by Hub.state.collectAsState()
    var direct by rememberSaveable { mutableStateOf(true) }
    var internet by rememberSaveable { mutableStateOf(Prefs.cloudUrl.isNotBlank()) }

    Column(modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
        // Header
        val pcs = st.viewers.count { it.approved }
        Box(
            Modifier.fillMaxWidth().padding(16.dp).clip(RoundedCornerShape(28.dp))
                .background(Brush.linearGradient(listOf(Indigo, IndigoDark))).padding(22.dp)
        ) {
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text("TeachLink", color = Color.White, style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Bold)
                Text(
                    when {
                        !st.running -> "Your phone, on the classroom screen."
                        pcs > 0 -> "● $pcs PC connected" + (if (st.mirroring) " · screen shared" else "")
                        else -> "Waiting for a PC…"
                    },
                    color = Color(0xFFE0E7FF),
                )
                if (st.mirroring && st.stats.width > 0) Text(
                    "${st.stats.width}×${st.stats.height} · ${st.stats.fps.toInt()} fps · ${st.stats.kbps} kbps" +
                        (if (st.stats.rttMs >= 0) " · ${st.stats.rttMs} ms" else "") + (if (st.stats.relayed) " · relay" else ""),
                    color = Color(0xFFC7D2FE), style = MaterialTheme.typography.bodySmall,
                )
            }
        }

        if (!st.running) {
            Section("How will the PC connect?", "You can pick both.") {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    FilterChip(direct, { direct = !direct }, label = { Text("Direct (hotspot / USB cable)") })
                    FilterChip(internet, { internet = !internet }, label = { Text("Internet") })
                }
                Text(
                    if (direct) "Direct: turn on this phone's hotspot and join it from the laptop, or plug the phone into the PC and switch on USB tethering. No internet server needed."
                    else "Internet: works across different networks using your free Cloudflare server.",
                    style = MaterialTheme.typography.bodySmall,
                )
                if (internet && Prefs.cloudUrl.isBlank()) Text("Set your internet server address in More > Internet server first.",
                    color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedButton(onClick = { ctx.startActivity(Intent(Settings.ACTION_WIRELESS_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }) {
                        Text("Hotspot & tethering")
                    }
                }
            }
            Button(
                onClick = { SessionService.start(ctx, direct || !internet, internet && Prefs.cloudUrl.isNotBlank()) },
                modifier = Modifier.fillMaxWidth().padding(16.dp).height(56.dp),
                shape = RoundedCornerShape(18.dp),
            ) { Text("Start session", fontSize = 18.sp) }
            return@Column
        }

        // Running: pairing info
        Section("Pair a PC", "On the PC: run START_TEACHLINK from the USB. It finds the phone by itself, or scan / type below.") {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text("PIN", style = MaterialTheme.typography.labelMedium)
                    Text(st.pin.chunked(3).joinToString(" "), style = MaterialTheme.typography.displaySmall,
                        fontFamily = FontFamily.Monospace, fontWeight = FontWeight.Bold, color = MaterialTheme.colorScheme.primary)
                    Text("Valid 30 minutes", style = MaterialTheme.typography.bodySmall)
                }
                IconButton(onClick = { Hub.regeneratePin() }) { Icon(Icons.Default.Refresh, "New PIN") }
            }
            val qrUrl = st.directUrls.firstOrNull()?.let { "$it/?k=${st.token}" }
                ?: st.internetUrl.takeIf { it.isNotBlank() && st.internetStatus == "Online" }?.let { "$it&k=${st.token}" }
            if (qrUrl != null) {
                val bmp = remember(qrUrl) { Qr.bitmap(qrUrl) }
                Image(bmp.asImageBitmap(), "QR code", Modifier.size(200.dp).align(Alignment.CenterHorizontally).clip(RoundedCornerShape(12.dp)))
            }
            if (st.directUrls.isNotEmpty()) {
                Text("Direct address" + if (st.directUrls.size > 1) "es" else "", style = MaterialTheme.typography.labelMedium)
                st.directUrls.forEach { Text(it, fontFamily = FontFamily.Monospace) }
            } else if (st.direct) Text("No hotspot or USB tethering found yet. Turn one on, then tap refresh.", style = MaterialTheme.typography.bodySmall)
            if (st.internet) {
                Text("Internet: ${st.internetStatus}", style = MaterialTheme.typography.bodySmall)
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedButton(onClick = { Hub.scope.launch { Hub.refreshAddresses() } }) { Text("Refresh addresses") }
                OutlinedButton(onClick = { ctx.startActivity(Intent(Settings.ACTION_WIRELESS_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }) { Text("Hotspot") }
            }
            st.lastError?.let { Text(it, color = MaterialTheme.colorScheme.error) }
        }

        Section("Connected PCs") {
            if (st.viewers.isEmpty()) Text("None yet.", style = MaterialTheme.typography.bodySmall)
            st.viewers.forEach { v ->
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Icon(Icons.Default.Computer, null, tint = if (v.approved) Mint else Amber)
                    Column(Modifier.weight(1f).padding(start = 10.dp)) {
                        Text(v.name, fontWeight = FontWeight.SemiBold)
                        Text("${v.connection} · ${v.via}", style = MaterialTheme.typography.bodySmall)
                    }
                    TextButton(onClick = { Hub.kick(v.id) }) { Text("Disconnect") }
                }
            }
        }

        OutlinedButton(
            onClick = { SessionService.send(ctx, SessionService.ACTION_STOP) },
            modifier = Modifier.fillMaxWidth().padding(16.dp),
        ) { Text("End session (disconnect all)") }
    }
}


/** Pops up when a PC with the right PIN asks to connect. */
@Composable
fun ApprovalDialog() {
    val st by Hub.state.collectAsState()
    val p = st.viewers.firstOrNull { !it.approved } ?: return
    AlertDialog(
        onDismissRequest = {},
        title = { Text("Allow \"${p.name}\"?") },
        text = { Text("This PC entered your PIN (${p.via}). Allow it to receive what you send, and to control the phone when you switch PC control on?") },
        confirmButton = {
            Column(horizontalAlignment = Alignment.End) {
                TextButton(onClick = { Hub.approve(p.id, remember = true) }) { Text("Always allow this PC") }
                TextButton(onClick = { Hub.approve(p.id, remember = false) }) { Text("Allow once") }
            }
        },
        dismissButton = { TextButton(onClick = { Hub.deny(p.id) }) { Text("Deny") } },
    )
}

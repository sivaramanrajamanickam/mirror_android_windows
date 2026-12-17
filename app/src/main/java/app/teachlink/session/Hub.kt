package app.teachlink.session

import android.annotation.SuppressLint
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Canvas
import android.os.Build
import android.util.Base64
import android.util.Log
import androidx.core.app.NotificationCompat
import app.teachlink.MainActivity
import app.teachlink.TeachLinkApp
import app.teachlink.control.RemoteControlService
import app.teachlink.data.Ids
import app.teachlink.data.Prefs
import app.teachlink.data.SharedFolder
import app.teachlink.media.ScreenMirror
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import org.webrtc.MediaStreamTrack
import org.webrtc.PeerConnection
import java.io.ByteArrayOutputStream
import java.net.Inet4Address
import java.net.NetworkInterface

/** How a PC reaches the phone for signalling: a WebSocket to the phone itself, or via the cloud. */
interface SignalLink {
    val kind: String // "direct" or "internet"
    fun send(o: JSONObject)
    fun close()
    /** Bytes waiting to go out, so big relayed files can slow down instead of piling up in memory. */
    fun queued(): Long = 0
}

class Viewer(val id: String, var name: String, var link: SignalLink) {
    var approved = false
    var peer: Peer? = null
    var failedKeys = 0
    fun signal(o: JSONObject) = runCatching { link.send(o) }
    /** Commands go on the fast peer-to-peer channel when open, otherwise through signalling. */
    fun send(o: JSONObject) { if (peer?.sendCtl(o) != true) signal(o) }
    /** True when files can go on the fast peer-to-peer channel; otherwise they are relayed (internet mode). */
    val bulkOpen get() = peer?.bulkOpen == true
}

data class ViewerInfo(val id: String, val name: String, val via: String, val approved: Boolean, val connection: String)

data class Stats(
    val width: Int = 0, val height: Int = 0, val fps: Double = 0.0, val kbps: Int = 0,
    val rttMs: Int = -1, val relayed: Boolean = false, val lossPct: Double = 0.0,
)

data class HubState(
    val running: Boolean = false,
    val direct: Boolean = true,
    val internet: Boolean = false,
    val directUrls: List<String> = emptyList(),
    val internetStatus: String = "",
    val internetUrl: String = "",
    val pin: String = "",
    val token: String = "",
    val viewers: List<ViewerInfo> = emptyList(),
    val mirroring: Boolean = false,
    val mirrorAsked: Boolean = false,
    val stats: Stats = Stats(),
    val lastError: String? = null,
)

/**
 * The heart of a session: who is connected, who is approved, what is sent where.
 * Everything runs on one background thread ([scope]) so no locking is needed.
 */
@SuppressLint("StaticFieldLeak")
object Hub {
    @OptIn(ExperimentalCoroutinesApi::class)
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default.limitedParallelism(1))
    private const val TAG = "Hub"
    private lateinit var ctx: Context
    private val viewers = LinkedHashMap<String, Viewer>()
    private var server: LocalServer? = null
    private var cloud: CloudSignal? = null
    private var statsJob: Job? = null
    private var pinIssuedAt = 0L
    private var cloudIce: List<PeerConnection.IceServer> = emptyList()

    private val _state = MutableStateFlow(HubState())
    val state: StateFlow<HubState> = _state

    // ------------------------------------------------------------------ lifecycle

    fun start(context: Context, direct: Boolean, internet: Boolean) = scope.launch {
        ctx = context.applicationContext
        Rtc.init(ctx)
        if (_state.value.running) stopInternal()
        newPin()
        _state.update { it.copy(running = true, direct = direct, internet = internet, lastError = null) }
        // The phone's own server always runs: direct-mode PCs and the GeckoBrowser bridge use it.
        val port = Prefs.port
        runCatching { server = LocalServer(ctx, port).also { it.start(0, false) } }
            .onFailure { e -> _state.update { it.copy(lastError = "Couldn't open port $port: ${e.message}") } }
        refreshAddresses()
        if (internet) {
            val url = Prefs.cloudUrl
            if (url.isBlank()) _state.update { it.copy(internetStatus = "No internet server set (Settings)") }
            else cloud = CloudSignal(url).also { it.connect() }
        }
        statsJob = scope.launch { statsLoop() }
    }

    fun stop() = scope.launch { stopInternal() }

    private fun stopInternal() {
        statsJob?.cancel()
        viewers.values.forEach { v -> v.signal(JSONObject().put("t", "bye")); v.peer?.close(); v.link.close() }
        viewers.clear()
        server?.stop(); server = null
        cloud?.close(); cloud = null
        ScreenMirror.stopNow()
        _state.value = HubState()
        cancelApprovalNotes()
    }

    fun regeneratePin() = scope.launch { newPin() }

    fun newPin() {
        _state.update { it.copy(pin = Ids.pin(), token = Ids.random(20)) }
        pinIssuedAt = System.currentTimeMillis()
        cloud?.reRegister()
    }

    fun refreshAddresses() {
        val port = Prefs.port
        val ips = runCatching {
            NetworkInterface.getNetworkInterfaces().toList()
                .filter { it.isUp && !it.isLoopback }
                .flatMap { ni -> ni.inetAddresses.toList().filterIsInstance<Inet4Address>().map { ni.name to it.hostAddress!! } }
                // Hotspot (ap/wlan/swlan) and USB tethering (rndis/usb/ncm) first; mobile data (rmnet/ccmni) is never reachable.
                .filterNot { (n, _) -> n.startsWith("rmnet") || n.startsWith("ccmni") || n.startsWith("dummy") || n.startsWith("tun") }
                .sortedBy { (n, _) -> if (n.startsWith("ap") || n.startsWith("swlan") || n.startsWith("rndis") || n.startsWith("usb") || n.startsWith("ncm")) 0 else 1 }
                .map { (_, ip) -> "http://$ip:$port" }
        }.getOrDefault(emptyList())
        _state.update { it.copy(directUrls = ips) }
    }

    fun setInternetStatus(s: String, url: String = _state.value.internetUrl) =
        _state.update { it.copy(internetStatus = s, internetUrl = url) }

    fun setCloudIce(list: List<PeerConnection.IceServer>) { cloudIce = list }

    // ------------------------------------------------------------------ signalling from PCs

    /** First message from a PC. Decides: connect now (trusted / key ok), ask you, or refuse. */
    fun onHello(link: SignalLink, m: JSONObject): Viewer? {
        val vid = m.optString("vid").take(64)
        if (vid.length < 16) { link.send(JSONObject().put("t", "denied").put("why", "Invalid viewer")); link.close(); return null }
        val name = m.optString("name", "PC").take(40).ifBlank { "PC" }
        val key = m.optString("key")
        val v = viewers[vid]?.also { old ->
            if (old.link !== link) { old.peer?.close(); old.peer = null; old.link.close() }
            old.link = link; old.name = name
        }
            ?: Viewer(vid, name, link).also { viewers[vid] = it }
        val st = _state.value
        val pinFresh = System.currentTimeMillis() - pinIssuedAt < 30 * 60_000
        val keyOk = key.isNotEmpty() && (key == st.token || (pinFresh && key == st.pin))
        when {
            Prefs.isTrusted(vid) || v.approved -> { approveInternal(v, remember = false) }
            keyOk -> {
                v.signal(JSONObject().put("t", "waiting").put("device", Prefs.deviceName))
                notifyApproval(v)
            }
            else -> {
                v.failedKeys++
                link.send(JSONObject().put("t", "denied").put("why", if (key.isEmpty()) "Enter the PIN shown on the phone" else "Wrong or expired PIN"))
                if (v.failedKeys >= 5) newPin() // too many guesses: change the PIN
                viewers.remove(vid); link.close()
            }
        }
        publishViewers()
        return v
    }

    fun onSignal(v: Viewer, m: JSONObject) = scope.launch {
        when (m.optString("t")) {
            "answer" -> v.peer?.onAnswer(m.getString("sdp"))
            "ice" -> v.peer?.addIce(m.getJSONObject("c"))
            "restart" -> v.peer?.let { it.pc.restartIce() }
            "up-begin", "up-end", "up-cancel" -> Transfers.onBulkText(v, m)
            "up-chunk" -> Transfers.onRelayChunk(v, m)
            else -> if (v.approved) onCtl(v, m)
        }
    }

    fun onLinkClosed(link: SignalLink, vid: String?) = scope.launch {
        val v = viewers[vid ?: return@launch] ?: return@launch
        if (v.link !== link) return@launch
        // Keep an approved PC's peer connection: it may still be alive peer-to-peer and the
        // signalling link will come back. Forget unapproved ones.
        if (!v.approved) { viewers.remove(v.id); cancelApprovalNote(v.id) }
        else if (v.peer == null || v.peer?.ctlOpen != true) { v.peer?.close(); v.peer = null }
        publishViewers()
    }

    fun approve(vid: String, remember: Boolean) = scope.launch { viewers[vid]?.let { approveInternal(it, remember) } }

    fun deny(vid: String) = scope.launch {
        viewers.remove(vid)?.let { it.signal(JSONObject().put("t", "denied").put("why", "The phone said no")); it.link.close() }
        cancelApprovalNote(vid); publishViewers()
    }

    fun kick(vid: String) = scope.launch {
        viewers.remove(vid)?.let { it.signal(JSONObject().put("t", "bye")); it.peer?.close(); it.link.close() }
        publishViewers()
    }

    private fun approveInternal(v: Viewer, remember: Boolean) {
        v.approved = true
        if (remember) Prefs.trust(v.id, v.name)
        cancelApprovalNote(v.id)
        val ice = if (v.link.kind == "internet") cloudIce else emptyList()
        v.signal(JSONObject().put("t", "welcome").put("device", Prefs.deviceName).put("trusted", Prefs.isTrusted(v.id))
            .put("ice", iceJson(ice)))
        v.peer?.close()
        v.peer = runCatching { Peer(v, ice) }.onFailure { Log.e(TAG, "peer", it) }.getOrNull()
        scope.launch { v.peer?.negotiate() }
        publishViewers()
    }

    private fun iceJson(list: List<PeerConnection.IceServer>) = JSONArray().apply {
        list.forEach { s ->
            put(JSONObject().put("urls", JSONArray(s.urls)).apply {
                if (s.username.isNotEmpty()) put("username", s.username).put("credential", s.password)
            })
        }
    }

    fun onPeerState(v: Viewer) {
        publishViewers()
        if (v.peer?.ctlOpen == true) v.send(statusJson())
    }

    private fun publishViewers() {
        _state.update { st ->
            st.copy(viewers = viewers.values.map {
                val conn = when {
                    !it.approved -> "Waiting for you to approve"
                    it.peer?.ctlOpen == true -> if (_state.value.stats.relayed) "Connected (via relay)" else "Connected"
                    else -> "Connecting…"
                }
                ViewerInfo(it.id, it.name, it.link.kind, it.approved, conn)
            })
        }
    }

    // ------------------------------------------------------------------ messages from a PC (data channel)

    fun onCtl(v: Viewer, m: JSONObject) {
        if (!v.approved) return
        when (m.optString("t")) {
            "in" -> handleInput(v, m)
            "apps" -> v.send(JSONObject().put("t", "apps").put("list", appsJson()))
            "launch" -> {
                val svc = RemoteControlService.instance
                val err = if (svc == null) "Turn on \"TeachLink PC control\" in the phone's Accessibility settings"
                else svc.launch(m.optString("pkg"))
                v.send(JSONObject().put("t", "toast").put("ok", err == null).put("msg", err ?: "Opening app on the phone"))
            }
            "fs-list" -> { SharedFolder.refresh(); v.send(folderJson()) }
            "fs-del" -> { SharedFolder.delete(m.optString("name")); v.send(folderJson()) }
            "fs-get" -> Transfers.sendFile(v, m.optString("name"), m.optString("purpose", "download").takeIf { it == "sync" } ?: "download")
            "file-have" -> Transfers.onHave(v, m.optInt("xid"), m.optBoolean("have"))
            "mirror" -> if (m.optBoolean("on")) requestMirror(v) else ScreenMirror.stopNow()
            "status" -> v.send(statusJson())
            "gdoc" -> {
                val name = m.optString("name")
                kotlinx.coroutines.CoroutineScope(Dispatchers.IO).launch {
                    val r = runCatching { app.teachlink.drive.DriveSync.googleUrlFor(ctx, name) }
                    scope.launch {
                        v.send(r.fold(
                            { JSONObject().put("t", "gdoc").put("name", name).put("url", it) },
                            { err("Couldn't make a Google copy: ${it.message}") },
                        ))
                    }
                }
            }
            "pc" -> m.optJSONObject("ev")?.let { addPcEvent(v, it) }
            "hello-ext" -> v.send(JSONObject().put("t", "toast").put("ok", true).put("msg", "Firefox add-on ready"))
        }
    }

    private fun handleInput(v: Viewer, m: JSONObject) {
        val svc = RemoteControlService.instance
        if (svc == null) { v.send(err("Turn on \"TeachLink PC control\" in the phone's Accessibility settings")); return }
        val k = m.optString("k")
        // Navigation buttons always work while control is on; the app allow-list guards taps and typing.
        val gate = if (k == "global") (if (Prefs.controlEnabled.value) null else "PC control is switched off on the phone") else svc.checkAllowed()
        if (gate != null) { v.send(err(gate)); return }
        val x = m.optDouble("x", 0.5); val y = m.optDouble("y", 0.5)
        val ok = when (k) {
            "tap" -> svc.tap(x, y)
            "dbl" -> svc.doubleTap(x, y)
            "long" -> svc.longPress(x, y)
            "swipe" -> {
                val a = m.getJSONArray("pts")
                val pts = (0 until a.length()).map { a.getJSONArray(it).let { p -> p.getDouble(0) to p.getDouble(1) } }
                svc.swipe(pts, m.optLong("ms", 300))
            }
            "wheel" -> svc.wheel(x, y, m.optDouble("dy"))
            "global" -> svc.global(m.optString("a"))
            "text" -> {
                val how = svc.typeText(m.optString("s").take(5000))
                if (how == null) { v.send(err("This app's text box doesn't accept typing from the PC. Tap the box first, or pick \"TeachLink PC typing\" as the phone keyboard.")); return }
                true
            }
            "key" -> svc.key(m.optString("key"), m.optBoolean("ctrl"), m.optBoolean("shift"))
            else -> false
        }
        if (!ok && k != "key") v.send(err("The phone couldn't do that action"))
    }

    private fun err(msg: String) = JSONObject().put("t", "toast").put("ok", false).put("msg", msg)

    private fun appsJson(): JSONArray {
        val pm = ctx.packageManager
        val out = JSONArray()
        Prefs.allowedApps.value.forEach { pkg ->
            val info = runCatching { pm.getApplicationInfo(pkg, 0) }.getOrNull() ?: return@forEach
            if (pm.getLaunchIntentForPackage(pkg) == null) return@forEach
            out.put(JSONObject().put("pkg", pkg).put("label", pm.getApplicationLabel(info).toString())
                .put("icon", iconData(pm, pkg)))
        }
        return out
    }

    private fun iconData(pm: PackageManager, pkg: String): String = runCatching {
        val d = pm.getApplicationIcon(pkg)
        val bmp = Bitmap.createBitmap(72, 72, Bitmap.Config.ARGB_8888)
        d.setBounds(0, 0, 72, 72); d.draw(Canvas(bmp))
        val bos = ByteArrayOutputStream(); bmp.compress(Bitmap.CompressFormat.PNG, 100, bos)
        "data:image/png;base64," + Base64.encodeToString(bos.toByteArray(), Base64.NO_WRAP)
    }.getOrDefault("")

    fun folderJson(): JSONObject = JSONObject().put("t", "fs-list").put("files", JSONArray().apply {
        SharedFolder.files.value.forEach { put(JSONObject().put("name", it.name).put("size", it.size).put("modified", it.modified).put("mime", it.mime)) }
    }).put("public", SharedFolder.isPublic)

    fun statusJson(): JSONObject {
        val st = _state.value
        val (w, h) = RemoteControlService.instance?.screenSize() ?: (0 to 0)
        return JSONObject().put("t", "status").put("device", Prefs.deviceName)
            .put("mirroring", st.mirroring)
            .put("control", Prefs.controlEnabled.value && RemoteControlService.instance != null)
            .put("controlService", RemoteControlService.instance != null)
            .put("quality", Prefs.quality.label)
            .put("audio", JSONObject().put("internal", Prefs.internalAudio).put("mic", Prefs.micAudio))
            .put("screen", JSONObject().put("w", w).put("h", h))
            .put("android", Build.VERSION.RELEASE)
            .put("officeMode", Prefs.officeMode)
    }

    // ------------------------------------------------------------------ events from PCs (camera state, recordings list...)

    private val pcEvents = ArrayDeque<JSONObject>()
    private var pcSeq = 0
    private val _lastPcEvent = MutableStateFlow<JSONObject?>(null)
    val lastPcEvent: StateFlow<JSONObject?> = _lastPcEvent

    private fun addPcEvent(v: Viewer, ev: JSONObject) {
        ev.put("seq", ++pcSeq).put("pc", v.name)
        pcEvents.addLast(ev); while (pcEvents.size > 50) pcEvents.removeFirst()
        _lastPcEvent.value = ev
    }

    /** For the GeckoBrowser bridge: events newer than [since]. */
    fun pcEventsSince(since: Int): JSONArray = JSONArray().apply { pcEvents.filter { it.optInt("seq") > since }.forEach { put(it) } }

    // ------------------------------------------------------------------ phone -> PC commands

    /** Sends a command (open link, play video, scroll...) to every approved PC. Returns how many got it. */
    fun broadcast(cmd: JSONObject): Int {
        val o = if (cmd.has("t")) cmd else JSONObject().put("t", "cmd").put("cmd", cmd)
        var n = 0
        viewers.values.filter { it.approved }.forEach { it.send(o); n++ }
        return n
    }

    fun sendCommand(cmd: JSONObject) = scope.launch { broadcast(cmd) }

    fun connectedCount() = viewers.values.count { it.approved }

    fun approvedViewers(): List<Viewer> = viewers.values.filter { it.approved }

    fun broadcastStatus() = scope.launch { viewers.values.filter { it.approved }.forEach { it.send(statusJson()) } }

    // ------------------------------------------------------------------ mirroring

    private fun requestMirror(v: Viewer) {
        if (_state.value.mirroring) { v.send(statusJson()); return }
        _state.update { it.copy(mirrorAsked = true) }
        v.send(JSONObject().put("t", "toast").put("ok", true).put("msg", "Asked the phone to share its screen. Tap \"Start\" on the phone."))
        val i = Intent(ctx, MainActivity::class.java).setAction(MainActivity.ACTION_MIRROR)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        val pi = PendingIntent.getActivity(ctx, 7, i, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val n = NotificationCompat.Builder(ctx, TeachLinkApp.CHANNEL_ALERTS)
            .setSmallIcon(android.R.drawable.ic_menu_slideshow)
            .setContentTitle("${v.name} wants to see your screen")
            .setContentText("Tap to start sharing")
            .setContentIntent(pi).setAutoCancel(true)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .build()
        runCatching { ctx.getSystemService(NotificationManager::class.java).notify(7, n) }
    }

    fun mirrorTracks(): Pair<MediaStreamTrack?, MediaStreamTrack?>? =
        if (ScreenMirror.active) ScreenMirror.videoTrack to ScreenMirror.audioTrack else null

    /** Called by ScreenMirror on this thread. */
    fun onMirrorStarted() {
        _state.update { it.copy(mirroring = true, mirrorAsked = false) }
        viewers.values.filter { it.approved }.forEach { v ->
            v.peer?.attach(ScreenMirror.videoTrack, ScreenMirror.audioTrack)
            v.peer?.setVideoLimits(Prefs.quality.maxKbps, Prefs.quality.fps)
            v.send(statusJson())
        }
    }

    fun onMirrorStopped() {
        _state.update { it.copy(mirroring = false) }
        viewers.values.forEach { v -> v.peer?.detach(); if (v.approved) v.send(statusJson()) }
    }

    // ------------------------------------------------------------------ stats + automatic quality

    private suspend fun statsLoop() {
        var lowFor = 0; var highFor = 0
        while (scope.isActive) {
            delay(2000)
            val v = viewers.values.firstOrNull { it.peer?.ctlOpen == true } ?: continue
            val s = PeerStats.read(v.peer!!.pc) ?: continue
            _state.update { it.copy(stats = s) }
            if (ScreenMirror.active && Prefs.quality == app.teachlink.data.Quality.AUTO) {
                // Step resolution down when the link struggles, back up when it's healthy for a while.
                if (s.lossPct > 5 || (s.rttMs in 400..Int.MAX_VALUE)) { lowFor++; highFor = 0 } else { highFor++; lowFor = 0 }
                if (lowFor >= 2) { ScreenMirror.stepQuality(-1); lowFor = 0 }
                if (highFor >= 8) { ScreenMirror.stepQuality(+1); highFor = 0 }
            }
        }
    }

    // ------------------------------------------------------------------ approval notification

    private fun notifyApproval(v: Viewer) {
        val nm = ctx.getSystemService(NotificationManager::class.java)
        fun action(act: String, code: Int) = PendingIntent.getService(
            ctx, code, Intent(ctx, SessionService::class.java).setAction(act).putExtra("vid", v.id),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )
        val open = PendingIntent.getActivity(ctx, 1, Intent(ctx, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        val n = NotificationCompat.Builder(ctx, TeachLinkApp.CHANNEL_ALERTS)
            .setSmallIcon(android.R.drawable.ic_menu_share)
            .setContentTitle("\"${v.name}\" wants to connect")
            .setContentText("Allow this PC to see what you send and, if you switch it on, control the phone?")
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setContentIntent(open)
            .addAction(0, "Allow", action(SessionService.ACTION_APPROVE, v.id.hashCode()))
            .addAction(0, "Always allow", action(SessionService.ACTION_TRUST, v.id.hashCode() + 1))
            .addAction(0, "Deny", action(SessionService.ACTION_DENY, v.id.hashCode() + 2))
            .build()
        runCatching { nm.notify(v.id.hashCode(), n) }
    }

    private fun cancelApprovalNote(vid: String) =
        runCatching { ctx.getSystemService(NotificationManager::class.java).cancel(vid.hashCode()) }

    private fun cancelApprovalNotes() = viewers.keys.forEach { cancelApprovalNote(it) }
}

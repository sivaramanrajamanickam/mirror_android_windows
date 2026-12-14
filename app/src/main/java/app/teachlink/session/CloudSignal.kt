package app.teachlink.session

import android.util.Log
import app.teachlink.data.Prefs
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONArray
import org.json.JSONObject
import org.webrtc.PeerConnection
import java.util.concurrent.TimeUnit

/**
 * Internet mode: the phone keeps a WebSocket open to your free Cloudflare worker, which only passes
 * small setup messages between the phone and PCs. Video and files then go peer-to-peer (or through
 * Cloudflare TURN if you set it up). When a network blocks direct links and there is no TURN, commands
 * and files up to 25 MB are passed through this same WebSocket instead; only mirroring needs the direct link.
 */
class CloudSignal(private val base: String) {
    private val http = OkHttpClient.Builder().pingInterval(20, TimeUnit.SECONDS).readTimeout(0, TimeUnit.MILLISECONDS).build()
    private var ws: WebSocket? = null
    private var closed = false
    private var retry: Job? = null
    private var backoff = 1000L
    private val links = HashMap<String, Link>()

    inner class Link(val vid: String) : SignalLink {
        override val kind = "internet"
        override fun send(o: JSONObject) { ws?.send(JSONObject().put("t", "msg").put("to", vid).put("m", o).toString()) }
        override fun close() { ws?.send(JSONObject().put("t", "kick").put("vid", vid).toString()); links.remove(vid) }
        override fun queued(): Long = ws?.queueSize() ?: 0
    }

    fun connect() = Hub.scope.launch {
        Hub.setInternetStatus("Connecting to the internet server…", "$base/")
        val reg = runCatching { kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) { register() } }.getOrElse { e ->
            Hub.setInternetStatus("Server not reachable (${e.message}). Retrying…"); scheduleRetry(); return@launch
        }
        Hub.setCloudIce(parseIce(reg.optJSONArray("ice")))
        val wsUrl = base.replaceFirst("https://", "wss://").replaceFirst("http://", "ws://") +
            "/ws/phone?room=${Prefs.roomId}&secret=${Prefs.roomSecret}"
        ws = http.newWebSocket(Request.Builder().url(wsUrl).build(), object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) {
                backoff = 1000
                Hub.setInternetStatus("Online", "$base/?room=${Prefs.roomId}")
            }
            override fun onMessage(webSocket: WebSocket, text: String) {
                val m = runCatching { JSONObject(text) }.getOrNull() ?: return
                Hub.scope.launch { onServer(m) }
            }
            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) { lost("Disconnected") }
            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) { lost("Connection lost") }
        })
    }

    /** Tells the worker this phone's room and current PIN. */
    private fun register(): JSONObject {
        val st = Hub.state.value
        val body = JSONObject().put("room", Prefs.roomId).put("secret", Prefs.roomSecret)
            .put("pin", st.pin).put("token", st.token).put("name", Prefs.deviceName)
        val req = Request.Builder().url("$base/api/room")
            .post(body.toString().toRequestBody("application/json".toMediaType())).build()
        http.newCall(req).execute().use { r ->
            val txt = r.body?.string().orEmpty()
            if (!r.isSuccessful) error(runCatching { JSONObject(txt).optString("error") }.getOrNull() ?: "HTTP ${r.code}")
            return JSONObject(txt)
        }
    }

    fun reRegister() = Hub.scope.launch(kotlinx.coroutines.Dispatchers.IO) { runCatching { register() } }

    private fun onServer(m: JSONObject) {
        when (m.optString("t")) {
            "msg" -> {
                val vid = m.optString("from")
                val msg = m.optJSONObject("m") ?: return
                val link = links.getOrPut(vid) { Link(vid) }
                if (msg.optString("t") == "hello") Hub.onHello(link, msg)
                else findViewer(vid)?.let { Hub.onSignal(it, msg) }
            }
            "leave" -> links.remove(m.optString("vid"))?.let { Hub.onLinkClosed(it, it.vid) }
            "ice" -> Hub.setCloudIce(parseIce(m.optJSONArray("ice")))
        }
    }

    private fun findViewer(vid: String): Viewer? = Hub.approvedViewers().firstOrNull { it.id == vid }

    private fun lost(why: String) {
        if (closed) return
        Hub.setInternetStatus("$why. Reconnecting…")
        Hub.scope.launch { scheduleRetry() }
    }

    private fun scheduleRetry() {
        if (closed) return
        retry?.cancel()
        retry = Hub.scope.launch {
            delay(backoff); backoff = (backoff * 2).coerceAtMost(30_000)
            if (!closed) connect()
        }
    }

    fun close() {
        closed = true; retry?.cancel()
        ws?.close(1000, "bye"); ws = null
        http.dispatcher.executorService.shutdown()
    }

    companion object {
        fun parseIce(a: JSONArray?): List<PeerConnection.IceServer> {
            if (a == null) return listOf(PeerConnection.IceServer.builder("stun:stun.cloudflare.com:3478").createIceServer())
            return (0 until a.length()).mapNotNull { i ->
                val o = a.optJSONObject(i) ?: return@mapNotNull null
                val urls = o.opt("urls").let { u -> if (u is JSONArray) (0 until u.length()).map { u.getString(it) } else listOf(u.toString()) }
                runCatching {
                    PeerConnection.IceServer.builder(urls)
                        .setUsername(o.optString("username", "")).setPassword(o.optString("credential", ""))
                        .createIceServer()
                }.onFailure { Log.w("CloudSignal", "bad ice", it) }.getOrNull()
            }
        }
    }
}

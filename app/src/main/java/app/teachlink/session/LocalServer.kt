package app.teachlink.session

import android.content.Context
import android.util.Log
import app.teachlink.data.Prefs
import fi.iki.elonen.NanoHTTPD
import fi.iki.elonen.NanoWSD
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.io.IOException
import java.util.Timer
import kotlin.concurrent.timer

/**
 * The phone's own little web server for direct mode (hotspot or USB tethering).
 *  - "/"       the PC viewer page (bundled in the app)
 *  - "/ws"     the live connection to a PC
 *  - "/ping"   lets the USB start page find the phone on the network
 *  - "/bridge" local-only API for GeckoBrowser and other apps on this phone
 */
class LocalServer(private val ctx: Context, port: Int) : NanoWSD(port) {

    private val sockets = java.util.concurrent.CopyOnWriteArraySet<Socket>()
    private val pinger: Timer = timer("ws-ping", daemon = true, initialDelay = 20_000, period = 20_000) {
        sockets.forEach { runCatching { it.ping(byteArrayOf(1)) } }
    }

    override fun stop() { pinger.cancel(); super.stop() }

    override fun openWebSocket(handshake: IHTTPSession): WebSocket = Socket(handshake)

    inner class Socket(h: IHTTPSession) : WebSocket(h), SignalLink {
        override val kind = "direct"
        private var viewer: Viewer? = null
        override fun onOpen() { sockets.add(this) }
        override fun onClose(code: WebSocketFrame.CloseCode?, reason: String?, remote: Boolean) {
            sockets.remove(this); Hub.onLinkClosed(this, viewer?.id)
        }
        override fun onMessage(frame: WebSocketFrame) {
            val m = runCatching { JSONObject(frame.textPayload) }.getOrNull() ?: return
            if (m.optString("t") == "hello") Hub.scope.launch { viewer = Hub.onHello(this@Socket, m) }
            else viewer?.let { Hub.onSignal(it, m) }
        }
        override fun onPong(pong: WebSocketFrame?) {}
        override fun onException(e: IOException?) { Log.d("LocalServer", "ws error", e) }
        override fun send(o: JSONObject) { runCatching { send(o.toString()) } }
        override fun close() { runCatching { close(WebSocketFrame.CloseCode.NormalClosure, "bye", false) } }
    }

    override fun serveHttp(session: IHTTPSession): Response {
        val uri = session.uri
        val r = when {
            uri == "/ping" -> json(JSONObject().put("app", "teachlink").put("device", Prefs.deviceName).put("v", 1))
            uri.startsWith("/bridge") -> Bridge.handle(session)
            else -> asset(uri)
        }
        r.addHeader("Access-Control-Allow-Origin", "*")
        r.addHeader("Access-Control-Allow-Headers", "Content-Type, X-TeachLink-Key")
        r.addHeader("Cache-Control", "no-store")
        return r
    }

    private fun asset(uri: String): Response {
        val path = if (uri == "/" || uri.isEmpty()) "index.html" else uri.trimStart('/')
        if (path.contains("..")) return newFixedLengthResponse(Response.Status.FORBIDDEN, MIME_PLAINTEXT, "no")
        return runCatching {
            val input = ctx.assets.open("web/$path")
            newChunkedResponse(Response.Status.OK, mime(path), input)
        }.getOrElse { newFixedLengthResponse(Response.Status.NOT_FOUND, MIME_PLAINTEXT, "Not found") }
    }

    private fun mime(p: String) = when (p.substringAfterLast('.').lowercase()) {
        "html" -> "text/html; charset=utf-8"
        "js", "mjs" -> "text/javascript; charset=utf-8"
        "css" -> "text/css; charset=utf-8"
        "svg" -> "image/svg+xml"
        "png" -> "image/png"
        "json" -> "application/json"
        "wasm" -> "application/wasm"
        else -> "application/octet-stream"
    }

    companion object {
        fun json(o: JSONObject, status: NanoHTTPD.Response.Status = NanoHTTPD.Response.Status.OK): NanoHTTPD.Response =
            newFixedLengthResponse(status, "application/json", o.toString())
    }
}

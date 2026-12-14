package app.teachlink.session

import app.teachlink.data.Prefs
import fi.iki.elonen.NanoHTTPD
import fi.iki.elonen.NanoHTTPD.Response.Status
import kotlinx.coroutines.runBlocking
import org.json.JSONObject

/**
 * Local-only API used by the TeachLink extension in GeckoBrowser (or any app on this phone).
 * Only accepts calls from this phone itself (127.0.0.1) carrying the bridge key shown in TeachLink.
 *
 *  GET  /bridge/status              -> {"running":true,"pcs":1,"device":"..."}
 *  POST /bridge/cmd   {cmd}          -> forwards a command (open, scroll, type...) to every connected PC
 *  GET  /bridge/events?since=N    -> news from the PCs (camera on/off, recordings list, page info)
 *  POST /bridge/import {kind,name,data} -> sends browser data (bookmarks/history JSON, logins CSV) to the PC add-on
 */
object Bridge {
    private val allowedCmds = setOf("open", "tab", "scroll", "zoom", "type", "key", "click", "yt", "follow", "find", "media", "blank", "laser", "view", "camera")

    fun handle(s: NanoHTTPD.IHTTPSession): NanoHTTPD.Response {
        if (s.method == NanoHTTPD.Method.OPTIONS) return NanoHTTPD.newFixedLengthResponse(Status.NO_CONTENT, "text/plain", "")
        val ip = s.remoteIpAddress ?: ""
        if (ip != "127.0.0.1" && ip != "::1" && ip != "0:0:0:0:0:0:0:1") return err(Status.FORBIDDEN, "The bridge only answers apps on this phone")
        if (s.headers["x-teachlink-key"] != Prefs.bridgeKey) return err(Status.UNAUTHORIZED, "Wrong bridge key. Copy it from TeachLink > Settings.")
        return when (s.uri) {
            "/bridge/status" -> LocalServer.json(JSONObject().put("running", Hub.state.value.running)
                .put("pcs", runBlocking(Hub.scope.coroutineContext) { Hub.connectedCount() }).put("device", Prefs.deviceName))
            "/bridge/events" -> {
                val since = s.parameters["since"]?.firstOrNull()?.toIntOrNull() ?: 0
                LocalServer.json(JSONObject().put("events", runBlocking(Hub.scope.coroutineContext) { Hub.pcEventsSince(since) }))
            }
            "/bridge/cmd" -> {
                val body = body(s) ?: return err(Status.BAD_REQUEST, "Send JSON")
                val cmd = body.optJSONObject("cmd") ?: body
                if (cmd.optString("c") !in allowedCmds) return err(Status.BAD_REQUEST, "Unknown command")
                val n = runBlocking(Hub.scope.coroutineContext) { Hub.broadcast(cmd) }
                LocalServer.json(JSONObject().put("sent", n))
            }
            "/bridge/import" -> {
                val body = body(s) ?: return err(Status.BAD_REQUEST, "Send JSON")
                val kind = body.optString("kind")
                if (kind !in setOf("bookmarks", "history", "logins")) return err(Status.BAD_REQUEST, "kind must be bookmarks, history or logins")
                val data = body.optString("data")
                val mime = if (kind == "logins") "text/csv" else "application/json"
                Transfers.sendBytes(body.optString("name", "$kind.${if (kind == "logins") "csv" else "json"}"), mime, data.toByteArray(), "import-$kind")
                LocalServer.json(JSONObject().put("sent", true))
            }
            else -> err(Status.NOT_FOUND, "Unknown bridge call")
        }
    }

    private fun body(s: NanoHTTPD.IHTTPSession): JSONObject? = runCatching {
        val map = HashMap<String, String>()
        s.parseBody(map)
        JSONObject(map["postData"] ?: "")
    }.getOrNull()

    private fun err(st: Status, msg: String) = LocalServer.json(JSONObject().put("error", msg), st)
}

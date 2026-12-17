package app.teachlink.session

import android.net.Uri
import org.json.JSONObject

/**
 * Commands the phone sends to the PC (command mode). The PC's viewer page and Firefox add-on
 * carry them out with the PC's own browser, so the projector shows full-quality pages and video.
 */
object Commands {
    fun cmd(c: String, vararg kv: Pair<String, Any?>) = JSONObject().put("c", c).apply { kv.forEach { (k, v) -> put(k, v) } }

    /** Opens a link on the PC. YouTube links play in the large classroom player instead. */
    fun openSmart(text: String): JSONObject {
        val url = extractUrl(text) ?: return cmd("open", "url" to "https://www.google.com/search?q=" + Uri.encode(text.trim()))
        youtube(url)?.let { (id, start) -> return cmd("yt", "op" to "load", "id" to id, "start" to start) }
        return cmd("open", "url" to url)
    }

    fun tab(op: String) = cmd("tab", "op" to op)
    fun scroll(dy: Int) = cmd("scroll", "dy" to dy)
    /** Scroll in any direction: ±1 is a short step, ±5 about a screen. dx = left/right, dy = up/down. */
    fun scroll(dx: Int, dy: Int) = cmd("scroll", "dx" to dx, "dy" to dy)
    fun zoom(op: String) = cmd("zoom", "op" to op)
    fun type(text: String) = cmd("type", "text" to text)
    fun key(k: String) = cmd("key", "key" to k)
    /** Go to a website (or search) in the PC's current tab, like typing in the address bar. */
    fun go(text: String) = cmd("go", "text" to text)
    fun yt(op: String, value: Double? = null) = cmd("yt", "op" to op, "v" to value)
    fun media(op: String) = cmd("media", "op" to op)
    fun blank(on: Boolean) = cmd("blank", "on" to on)
    fun laser(x: Double, y: Double, on: Boolean) = cmd("laser", "x" to x, "y" to y, "on" to on)
    fun view(v: String) = cmd("view", "v" to v)
    /** Touchpad pointer on the PC page. op = move (dx, dy), click (b = left/right/double), scroll (dy), center, hide. */
    fun mouseMove(dx: Float, dy: Float) = cmd("mouse", "op" to "move", "dx" to Math.round(dx * 10) / 10.0, "dy" to Math.round(dy * 10) / 10.0)
    fun mouseClick(button: String) = cmd("mouse", "op" to "click", "b" to button)
    fun mouseScroll(dy: Float, dx: Float = 0f) = cmd("mouse", "op" to "scroll", "dy" to Math.round(dy).toInt(), "dx" to Math.round(dx).toInt())
    /** Press / release the left button (drag, select text, move sliders), like holding a real mouse button. */
    fun mouseDown() = cmd("mouse", "op" to "down", "b" to "left")
    fun mouseUp() = cmd("mouse", "op" to "up", "b" to "left")
    fun mouse(op: String) = cmd("mouse", "op" to op)
    /** Drawing layer on the PC: start (x, y fractions + tool/colour/width), move (batched points), end, undo, clear, hide, board. */
    fun drawStart(x: Float, y: Float, tool: String, color: String, width: Int) =
        cmd("draw", "op" to "start", "x" to r4(x), "y" to r4(y), "tool" to tool, "color" to color, "width" to width)
    fun drawMove(pts: List<Pair<Float, Float>>) =
        cmd("draw", "op" to "move", "pts" to org.json.JSONArray(pts.map { org.json.JSONArray().put(r4(it.first)).put(r4(it.second)) }))
    fun draw(op: String) = cmd("draw", "op" to op)
    /** Class lock on the PC: close other browsers (via the USB launcher) and/or close tabs the phone didn't open. */
    fun lock(browsers: Boolean? = null, tabs: Boolean? = null) = cmd("lock", "browsers" to browsers, "tabs" to tabs)
    fun drawBoard(color: String) = cmd("draw", "op" to "board", "color" to color)
    /** Where the board sits on the PC screen, as fractions (0..1). Full screen = 0, 0, 1, 1. */
    fun drawFrame(x: Float, y: Float, w: Float, h: Float) = cmd("draw", "op" to "frame", "x" to r4(x), "y" to r4(y), "w" to r4(w), "h" to r4(h))
    private fun r4(v: Float) = Math.round(v * 10000) / 10000.0
    /** Class camera on the PC: op = video-start, video-stop, photos-start, photos-stop, snap, list, delete, delete-all. */
    fun camera(op: String, intervalSec: Int? = null, file: String? = null) =
        cmd("camera", "op" to op, "interval" to intervalSec, "file" to file)

    fun extractUrl(text: String): String? {
        val m = Regex("""https?://[^\s<>"']+""").find(text)
        if (m != null) return m.value.trimEnd('.', ',', ')', ']')
        val t = text.trim()
        return if (Regex("""^[\w-]+(\.[\w-]+)+(/\S*)?$""").matches(t)) "https://$t" else null
    }

    /** Returns (videoId, startSeconds) for YouTube links: watch?v=, youtu.be/, shorts/, live/, embed/. */
    fun youtube(url: String): Pair<String, Int>? {
        val u = runCatching { java.net.URI(url) }.getOrNull() ?: return null
        val host = (u.host ?: return null).removePrefix("www.").removePrefix("m.").removePrefix("music.")
        val q = (u.rawQuery ?: "").split('&').mapNotNull { p -> p.split('=', limit = 2).takeIf { it.size == 2 }?.let { it[0] to it[1] } }.toMap()
        val path = u.path ?: ""
        val id = when {
            host == "youtu.be" -> path.trim('/').substringBefore('/')
            host == "youtube.com" || host == "youtube-nocookie.com" -> when {
                path == "/watch" -> q["v"]
                path.startsWith("/shorts/") || path.startsWith("/live/") || path.startsWith("/embed/") -> path.split('/').getOrNull(2)
                else -> null
            }
            else -> null
        } ?: return null
        if (!Regex("^[\\w-]{11}$").matches(id)) return null
        return id to parseTime(q["t"] ?: q["start"])
    }

    /** "90", "90s", "1m30s", "1h2m3s" -> seconds. */
    fun parseTime(t: String?): Int {
        if (t.isNullOrBlank()) return 0
        t.toIntOrNull()?.let { return it }
        var total = 0
        Regex("""(\d+)([hms])""").findAll(t).forEach { m ->
            val n = m.groupValues[1].toInt()
            total += when (m.groupValues[2]) { "h" -> n * 3600; "m" -> n * 60; else -> n }
        }
        return total
    }
}

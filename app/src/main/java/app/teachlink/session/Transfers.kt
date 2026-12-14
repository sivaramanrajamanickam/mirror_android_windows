package app.teachlink.session

import android.content.Context
import android.net.Uri
import app.teachlink.data.SharedFolder
import app.teachlink.drive.DriveSync
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.io.InputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicInteger

/**
 * File transfer over the "bulk" data channel.
 * Frames: a JSON "file-begin", binary chunks that start with a 4-byte transfer id, then "file-end".
 * Uploads from the PC use the same shape with "up-begin"/"up-end".
 */
object Transfers {
    private const val CHUNK = 16 * 1024
    private val io = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val nextId = AtomicInteger(1)

    private class Upload(val name: String, val size: Long, val tmp: File, val out: FileOutputStream, var got: Long = 0)
    private val uploads = ConcurrentHashMap<String, Upload>()

    /** Sends a file from the shared folder. purpose: "download" (PC saves it) or "show" (PC displays it). */
    fun sendFile(v: Viewer, name: String, purpose: String) {
        val f = SharedFolder.resolve(name)
        if (f == null || !f.isFile) { v.send(JSONObject().put("t", "toast").put("ok", false).put("msg", "File not found")); return }
        io.launch { stream(listOf(v), f.name, f.length(), SharedFolder.mimeOf(f.name), purpose) { f.inputStream() } }
    }

    /** Sends something shared from another app (Files, Drive, Gallery...) to every PC to display. */
    fun showUri(ctx: Context, uri: Uri, mime: String?) {
        val name = SharedFolder.displayName(ctx, uri) ?: "shared"
        val size = runCatching { ctx.contentResolver.openFileDescriptor(uri, "r")?.use { it.statSize } }.getOrNull() ?: -1L
        val type = mime ?: ctx.contentResolver.getType(uri) ?: SharedFolder.mimeOf(name)
        io.launch { stream(Hub.approvedViewers(), name, size, type, "show") { ctx.contentResolver.openInputStream(uri)!! } }
    }

    fun showFolderFile(name: String) {
        val f = SharedFolder.resolve(name) ?: return
        io.launch { stream(Hub.approvedViewers(), f.name, f.length(), SharedFolder.mimeOf(f.name), "show") { f.inputStream() } }
    }

    /** Sends small generated data (e.g. a browser-data export) to every PC. */
    fun sendBytes(name: String, mime: String, bytes: ByteArray, purpose: String) {
        io.launch { stream(Hub.approvedViewers(), name, bytes.size.toLong(), mime, purpose) { bytes.inputStream() } }
    }

    private fun stream(to: List<Viewer>, name: String, size: Long, mime: String, purpose: String, open: () -> InputStream) {
        to.forEach { v ->
            val peer = v.peer ?: return@forEach
            val xid = nextId.getAndIncrement()
            val begin = JSONObject().put("t", "file-begin").put("xid", xid).put("name", name)
                .put("size", size).put("mime", mime).put("purpose", purpose)
            if (!peer.sendBulk(begin.toString().toByteArray(), false)) return@forEach
            runCatching {
                open().use { input ->
                    val buf = ByteArray(CHUNK)
                    while (true) {
                        val n = input.read(buf)
                        if (n < 0) break
                        val frame = ByteBuffer.allocate(4 + n).order(ByteOrder.BIG_ENDIAN).putInt(xid).put(buf, 0, n).array()
                        if (!peer.sendBulk(frame, true)) error("channel closed")
                    }
                }
                peer.sendBulk(JSONObject().put("t", "file-end").put("xid", xid).toString().toByteArray(), false)
            }.onFailure {
                peer.sendBulk(JSONObject().put("t", "file-cancel").put("xid", xid).put("why", it.message).toString().toByteArray(), false)
            }
        }
    }

    // ---------------------------------------------------------------- uploads from the PC

    fun onBulkText(v: Viewer, m: JSONObject) {
        if (!v.approved) return
        val key = v.id + "/" + m.optInt("xid")
        when (m.optString("t")) {
            "up-begin" -> {
                val name = SharedFolder.safeName(m.optString("name")) ?: return
                val tmp = File(SharedFolder.dir, ".incoming-${System.nanoTime()}")
                uploads[key] = Upload(name, m.optLong("size"), tmp, FileOutputStream(tmp))
            }
            "up-end" -> uploads.remove(key)?.let { u ->
                u.out.close()
                val dest = SharedFolder.freshFile(u.name)
                val ok = u.tmp.renameTo(dest)
                SharedFolder.refresh()
                v.send(JSONObject().put("t", "toast").put("ok", ok).put("msg", if (ok) "Saved \"${dest.name}\" on the phone" else "Couldn't save the file"))
                Hub.scope.launch { Hub.approvedViewers().forEach { it.send(Hub.folderJson()) } }
                if (ok) DriveSync.kick(dest)
            }
            "up-cancel" -> uploads.remove(key)?.let { it.out.close(); it.tmp.delete() }
        }
    }

    fun onBinary(v: Viewer, data: ByteBuffer) {
        if (data.remaining() < 4) return
        val xid = data.order(ByteOrder.BIG_ENDIAN).int
        val u = uploads[v.id + "/" + xid] ?: return
        val bytes = ByteArray(data.remaining()); data.get(bytes)
        u.out.write(bytes); u.got += bytes.size
        if (u.got > 2L * 1024 * 1024 * 1024) { u.out.close(); u.tmp.delete(); uploads.remove(v.id + "/" + xid) }
    }
}

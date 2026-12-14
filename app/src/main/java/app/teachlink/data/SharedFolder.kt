package app.teachlink.data

import android.content.Context
import android.net.Uri
import android.os.Environment
import android.provider.OpenableColumns
import android.webkit.MimeTypeMap
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import java.io.File

data class SharedFile(val name: String, val size: Long, val modified: Long, val mime: String)

/**
 * The dedicated folder the PC can browse, download from and upload to.
 *
 * With "All files access" granted it is Internal storage/TeachLink (visible in any file manager);
 * otherwise it falls back to the app's own folder, which only TeachLink can see.
 */
object SharedFolder {
    private lateinit var app: Context
    private val _files = MutableStateFlow<List<SharedFile>>(emptyList())
    val files: StateFlow<List<SharedFile>> = _files

    fun init(ctx: Context) { app = ctx.applicationContext; refresh() }

    val isPublic: Boolean get() = Environment.isExternalStorageManager()

    val dir: File
        get() {
            val d = if (isPublic) File(Environment.getExternalStorageDirectory(), "TeachLink")
            else File(app.getExternalFilesDir(null), "TeachLink")
            d.mkdirs()
            return d
        }

    fun refresh() {
        _files.value = dir.listFiles().orEmpty()
            .filter { it.isFile && !it.name.startsWith(".") }
            .sortedByDescending { it.lastModified() }
            .map { SharedFile(it.name, it.length(), it.lastModified(), mimeOf(it.name)) }
    }

    /** Resolves a name sent by the PC to a file strictly inside the folder (no "../" tricks). */
    fun resolve(name: String): File? {
        val clean = safeName(name) ?: return null
        val f = File(dir, clean)
        return if (f.canonicalPath.startsWith(dir.canonicalPath + File.separator)) f else null
    }

    /** A name that doesn't clash with an existing file: "notes.docx" -> "notes (2).docx". */
    fun freshFile(name: String): File {
        val clean = safeName(name) ?: "file"
        var f = File(dir, clean)
        var i = 2
        val base = clean.substringBeforeLast('.', clean)
        val ext = clean.substringAfterLast('.', "").let { if (it.isEmpty() || it == clean) "" else ".$it" }
        while (f.exists()) f = File(dir, "$base ($i)$ext").also { i++ }
        return f
    }

    fun delete(name: String): Boolean {
        val ok = resolve(name)?.delete() == true
        refresh()
        return ok
    }

    /** Copies a file picked or shared on the phone into the folder. */
    fun import(ctx: Context, uri: Uri): File? = runCatching {
        val name = displayName(ctx, uri) ?: "shared-${System.currentTimeMillis()}"
        val out = freshFile(name)
        ctx.contentResolver.openInputStream(uri)!!.use { i -> out.outputStream().use { i.copyTo(it) } }
        refresh()
        out
    }.getOrNull()

    fun displayName(ctx: Context, uri: Uri): String? =
        ctx.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
            if (c.moveToFirst()) c.getString(0) else null
        } ?: uri.lastPathSegment?.substringAfterLast('/')

    fun mimeOf(name: String): String {
        val ext = name.substringAfterLast('.', "").lowercase()
        return MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext) ?: when (ext) {
            "md", "txt" -> "text/plain"
            else -> "application/octet-stream"
        }
    }

    fun safeName(name: String): String? {
        val n = name.substringAfterLast('/').substringAfterLast('\\').trim()
            .replace(Regex("[\\u0000-\\u001f<>:\"|?*]"), "_")
        return n.takeIf { it.isNotEmpty() && it != "." && it != ".." }
    }
}

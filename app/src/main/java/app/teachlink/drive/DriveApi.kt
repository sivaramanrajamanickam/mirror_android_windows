package app.teachlink.drive

import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.MultipartBody
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.RequestBody.Companion.asRequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.io.File
import java.time.Instant
import java.util.concurrent.TimeUnit

data class DriveFile(val id: String, val name: String, val mime: String, val modified: Long, val md5: String?, val origin: String?)

class AuthExpired : Exception("Google sign-in expired")

/** The few Google Drive v3 REST calls TeachLink needs. */
class DriveApi(private val token: String) {
    private val http = OkHttpClient.Builder().readTimeout(120, TimeUnit.SECONDS).writeTimeout(120, TimeUnit.SECONDS).build()
    private val api = "https://www.googleapis.com/drive/v3"
    private val upload = "https://www.googleapis.com/upload/drive/v3"
    private val fields = "id,name,mimeType,modifiedTime,md5Checksum,appProperties"

    private fun call(b: Request.Builder): okhttp3.Response {
        val r = http.newCall(b.header("Authorization", "Bearer $token").build()).execute()
        if (r.code == 401) { r.close(); throw AuthExpired() }
        if (!r.isSuccessful) { val t = r.body?.string(); r.close(); error("Drive error ${r.code}: ${t?.take(200)}") }
        return r
    }

    private fun json(b: Request.Builder) = call(b).use { JSONObject(it.body!!.string()) }

    private fun parse(o: JSONObject) = DriveFile(
        o.getString("id"), o.getString("name"), o.getString("mimeType"),
        runCatching { Instant.parse(o.getString("modifiedTime")).toEpochMilli() }.getOrDefault(0),
        o.optString("md5Checksum").ifEmpty { null },
        o.optJSONObject("appProperties")?.optString("teachlinkOrigin")?.ifEmpty { null },
    )

    fun ensureFolder(name: String): String {
        val q = "name = '${name.replace("'", "\\'")}' and mimeType = 'application/vnd.google-apps.folder' and 'root' in parents and trashed = false"
        val url = "$api/files".toHttpUrl().newBuilder().addQueryParameter("q", q).addQueryParameter("fields", "files(id)").build()
        val found = json(Request.Builder().url(url)).getJSONArray("files")
        if (found.length() > 0) return found.getJSONObject(0).getString("id")
        val meta = JSONObject().put("name", name).put("mimeType", "application/vnd.google-apps.folder")
        return json(Request.Builder().url("$api/files?fields=id").post(meta.toString().toRequestBody(JSON))).getString("id")
    }

    fun list(folder: String): List<DriveFile> {
        val out = ArrayList<DriveFile>()
        var page: String? = null
        do {
            val url = "$api/files".toHttpUrl().newBuilder()
                .addQueryParameter("q", "'$folder' in parents and trashed = false")
                .addQueryParameter("fields", "nextPageToken,files($fields)")
                .addQueryParameter("pageSize", "1000")
                .apply { page?.let { addQueryParameter("pageToken", it) } }.build()
            val o = json(Request.Builder().url(url))
            val a = o.getJSONArray("files")
            for (i in 0 until a.length()) out += parse(a.getJSONObject(i))
            page = o.optString("nextPageToken").ifEmpty { null }
        } while (page != null)
        return out
    }

    /** Uploads a new file. With [convertTo] Drive converts it (e.g. Word -> Google Docs). */
    fun create(folder: String, name: String, file: File, mime: String, convertTo: String? = null, origin: String? = null): DriveFile {
        val meta = JSONObject().put("name", name).put("parents", org.json.JSONArray().put(folder))
        convertTo?.let { meta.put("mimeType", it) }
        origin?.let { meta.put("appProperties", JSONObject().put("teachlinkOrigin", it)) }
        val body = MultipartBody.Builder().setType("multipart/related".toMediaType())
            .addPart(meta.toString().toRequestBody(JSON))
            .addPart(file.asRequestBody(mime.toMediaType()))
            .build()
        return parse(json(Request.Builder().url("$upload/files?uploadType=multipart&fields=$fields").post(body)))
    }

    /** Replaces a file's content. For a Google Doc/Sheet/Slides file, Drive re-imports the Office file. */
    fun update(id: String, file: File, mime: String): DriveFile =
        parse(json(Request.Builder().url("$upload/files/$id?uploadType=media&fields=$fields").patch(file.asRequestBody(mime.toMediaType()))))

    fun download(id: String, dest: File) = call(Request.Builder().url("$api/files/$id?alt=media")).use { r ->
        r.body!!.byteStream().use { i -> dest.outputStream().use { i.copyTo(it) } }
    }

    fun export(id: String, mime: String, dest: File) =
        call(Request.Builder().url("$api/files/$id/export".toHttpUrl().newBuilder().addQueryParameter("mimeType", mime).build())).use { r ->
            r.body!!.byteStream().use { i -> dest.outputStream().use { i.copyTo(it) } }
        }

    fun trash(id: String) {
        call(Request.Builder().url("$api/files/$id").patch(JSONObject().put("trashed", true).toString().toRequestBody(JSON))).close()
    }

    companion object { private val JSON = "application/json; charset=utf-8".toMediaType() }
}

@Suppress("unused")
private fun emptyBody(): RequestBody = ByteArray(0).toRequestBody(null)

package app.teachlink.drive

import android.content.Context
import android.util.Log
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import app.teachlink.data.Prefs
import app.teachlink.data.SharedFolder
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import org.json.JSONObject
import java.io.File
import java.text.DateFormat
import java.util.Date
import java.util.concurrent.TimeUnit

/**
 * Two-way sync between the phone's TeachLink folder and a "TeachLink" folder in your Google Drive.
 *
 *  - New/changed files on the phone are uploaded; new/changed files in Drive (e.g. added from the
 *    PC at drive.google.com) are downloaded.
 *  - Word, Excel and PowerPoint files also get a Google Docs/Sheets/Slides copy. When that Google
 *    copy is edited (say on the classroom PC), the Office file on the phone is refreshed from it.
 *  - Deleting on one side deletes (Drive: moves to trash) on the other.
 *  - If both sides changed the same file, both are kept: the phone's version is renamed "(phone copy)".
 */
object DriveSync {
    private const val TAG = "DriveSync"
    private val lock = Mutex()
    private val _status = MutableStateFlow("Not set up")
    val status: StateFlow<String> = _status
    private val _folderId = MutableStateFlow(Prefs.driveFolderId)
    /** The Drive folder's id (null until the first successful sync). */
    val folderId: StateFlow<String?> = _folderId
    private val _needsSignIn = MutableStateFlow(false)
    val needsSignIn: StateFlow<Boolean> = _needsSignIn

    /** Office type -> Google type it converts to, and the export type to bring edits back. */
    private val office = mapOf(
        "docx" to ("application/vnd.google-apps.document" to "application/vnd.openxmlformats-officedocument.wordprocessingml.document"),
        "doc" to ("application/vnd.google-apps.document" to "application/vnd.openxmlformats-officedocument.wordprocessingml.document"),
        "xlsx" to ("application/vnd.google-apps.spreadsheet" to "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"),
        "xls" to ("application/vnd.google-apps.spreadsheet" to "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"),
        "pptx" to ("application/vnd.google-apps.presentation" to "application/vnd.openxmlformats-officedocument.presentationml.presentation"),
        "ppt" to ("application/vnd.google-apps.presentation" to "application/vnd.openxmlformats-officedocument.presentationml.presentation"),
    )

    fun schedule(ctx: Context) {
        if (!Prefs.driveSyncOn) return
        val c = Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()
        WorkManager.getInstance(ctx).enqueueUniquePeriodicWork(
            "drive-sync", ExistingPeriodicWorkPolicy.KEEP,
            PeriodicWorkRequestBuilder<Job>(15, TimeUnit.MINUTES).setConstraints(c).build()
        )
    }

    fun cancel(ctx: Context) = WorkManager.getInstance(ctx).cancelUniqueWork("drive-sync")

    /** Sync soon (a file just arrived or changed). */
    fun kick(@Suppress("UNUSED_PARAMETER") changed: File? = null) {
        if (!Prefs.driveSyncOn) return
        val ctx = app.teachlink.TeachLinkApp.instance
        WorkManager.getInstance(ctx).enqueueUniqueWork(
            "drive-sync-now", ExistingWorkPolicy.REPLACE,
            OneTimeWorkRequestBuilder<Job>().setInitialDelay(5, TimeUnit.SECONDS)
                .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()).build()
        )
    }

    class Job(ctx: Context, p: WorkerParameters) : CoroutineWorker(ctx, p) {
        override suspend fun doWork(): Result = if (syncNow(applicationContext)) Result.success() else Result.retry()
    }

    /** Returns false when it should be retried later. */
    // Network calls must never run on the main thread ("Sync now" button, sign-in): always hop to IO.
    suspend fun syncNow(ctx: Context): Boolean = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) { syncLocked(ctx) }

    private suspend fun syncLocked(ctx: Context): Boolean = lock.withLock {
        if (!Prefs.driveSyncOn) return true
        val auth = runCatching { GoogleAuth.authorize(ctx, Prefs.driveEmail) }.getOrElse {
            _status.value = "Google sign-in failed: ${it.message ?: it.javaClass.simpleName}"; return false
        }
        if (auth.hasResolution()) { _needsSignIn.value = true; _status.value = "Sign in to Google again (tap Drive)"; return true }
        _needsSignIn.value = false
        val token = auth.accessToken ?: return false
        return try {
            _status.value = "Syncing…"
            val n = runSync(DriveApi(token))
            _status.value = "Synced ${DateFormat.getTimeInstance(DateFormat.SHORT).format(Date())}" + if (n > 0) " · $n change(s)" else ""
            SharedFolder.refresh()
            true
        } catch (e: AuthExpired) {
            GoogleAuth.clearToken(ctx, token); _status.value = "Sign-in expired, retrying"; false
        } catch (e: Exception) {
            Log.w(TAG, "sync failed", e); _status.value = "Sync failed: ${(e.message ?: e.javaClass.simpleName).take(80)}"; false
        }
    }

    /**
     * Link to the Google Docs/Sheets/Slides version of an Office file in the shared folder,
     * uploading and converting it first if needed. Used when the PC has no Microsoft Office.
     */
    suspend fun googleUrlFor(ctx: Context, name: String): String =
        kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) { googleUrlLocked(ctx, name) }

    private suspend fun googleUrlLocked(ctx: Context, name: String): String = lock.withLock {
        val lf = SharedFolder.resolve(name)?.takeIf { it.isFile } ?: error("File not found on the phone")
        val (gType, _) = office[extOf(name).trimStart('.').lowercase()] ?: error("Not a Word, Excel or PowerPoint file")
        val auth = GoogleAuth.authorize(ctx, Prefs.driveEmail)
        if (auth.hasResolution()) error("Sign in to Google Drive in TeachLink (Files tab) first")
        val api = DriveApi(auth.accessToken ?: error("No Google token"))
        val folder = api.ensureFolder("TeachLink")
        val state = load()
        val rec = state[name]
        val gId = rec?.gId ?: run {
            val g = api.create(folder, name.substringBeforeLast('.'), lf, SharedFolder.mimeOf(name), convertTo = gType, origin = name)
            if (rec != null) { rec.gId = g.id; rec.gMod = g.modified; save(state) }
            else if (Prefs.driveSyncOn) {
                val up = api.create(folder, name, lf, SharedFolder.mimeOf(name))
                state[name] = Rec(up.id, lf.lastModified(), up.modified, g.id, g.modified); save(state)
            }
            g.id
        }
        val kind = when (gType) {
            "application/vnd.google-apps.spreadsheet" -> "spreadsheets"
            "application/vnd.google-apps.presentation" -> "presentation"
            else -> "document"
        }
        "https://docs.google.com/$kind/d/$gId/edit"
    }

    // ---------------------------------------------------------------- the actual sync

    /** Per-file memory of the last agreed state, kept in the folder as a hidden file. */
    private data class Rec(var driveId: String, var localMod: Long, var driveMod: Long, var gId: String?, var gMod: Long)

    private fun stateFile() = File(SharedFolder.dir, ".teachlink-sync.json")

    private fun load(): MutableMap<String, Rec> {
        val f = stateFile()
        if (!f.exists()) return mutableMapOf()
        val o = runCatching { JSONObject(f.readText()) }.getOrElse { JSONObject() }
        return o.keys().asSequence().associateWith { k ->
            val r = o.getJSONObject(k)
            Rec(r.getString("d"), r.getLong("lm"), r.getLong("dm"), r.optString("g").ifEmpty { null }, r.optLong("gm"))
        }.toMutableMap()
    }

    private fun save(m: Map<String, Rec>) {
        val o = JSONObject()
        m.forEach { (k, r) -> o.put(k, JSONObject().put("d", r.driveId).put("lm", r.localMod).put("dm", r.driveMod).put("g", r.gId ?: "").put("gm", r.gMod)) }
        val tmp = File(stateFile().path + ".tmp")
        tmp.writeText(o.toString()); tmp.renameTo(stateFile()) // write-then-rename: never half-written
    }

    private fun runSync(api: DriveApi): Int {
        val folder = api.ensureFolder("TeachLink")
        if (Prefs.driveFolderId != folder) { Prefs.driveFolderId = folder; _folderId.value = folder }
        val state = load()
        val remote = api.list(folder)
        val byId = remote.associateBy { it.id }
        val local = SharedFolder.dir.listFiles().orEmpty().filter { it.isFile && !it.name.startsWith(".") }.associateBy { it.name }
        var changes = 0

        // 1. Files we knew about.
        for ((name, rec) in state.toMap()) {
            val lf = local[name]
            val df = byId[rec.driveId]
            when {
                lf == null && df == null -> state.remove(name)
                lf == null -> { // deleted on phone -> trash in Drive
                    api.trash(rec.driveId); rec.gId?.let { runCatching { api.trash(it) } }
                    state.remove(name); changes++
                }
                df == null -> { // deleted in Drive -> delete on phone
                    lf.delete(); rec.gId?.let { g -> if (byId.containsKey(g)) runCatching { api.trash(g) } }
                    state.remove(name); changes++
                }
                else -> {
                    val localChanged = lf.lastModified() != rec.localMod
                    val g = rec.gId?.let { byId[it] }
                    val googleChanged = g != null && g.modified > rec.gMod + 2000
                    val driveChanged = df.modified > rec.driveMod + 2000 || googleChanged
                    when {
                        localChanged && driveChanged -> { // conflict: keep both
                            val copy = SharedFolder.freshFile(name.substringBeforeLast('.') + " (phone copy)" + extOf(name))
                            lf.renameTo(copy)
                            pull(api, name, df, g, rec); changes++
                        }
                        localChanged -> {
                            val up = api.update(rec.driveId, lf, SharedFolder.mimeOf(name))
                            rec.driveMod = up.modified; rec.localMod = lf.lastModified()
                            if (rec.gId != null && byId.containsKey(rec.gId!!)) {
                                runCatching { api.update(rec.gId!!, lf, SharedFolder.mimeOf(name)) }
                                    .onSuccess { rec.gMod = it.modified }
                            }
                            changes++
                        }
                        driveChanged -> { pull(api, name, df, g, rec); changes++ }
                    }
                }
            }
        }

        // 2. New on the phone -> upload (+ Google copy for Office files).
        for ((name, lf) in local) {
            if (state.containsKey(name)) continue
            if (remote.any { it.name == name && it.origin == null && !it.mime.startsWith("application/vnd.google-apps") }) continue // handled below as Drive-new
            val up = api.create(folder, name, lf, SharedFolder.mimeOf(name))
            val rec = Rec(up.id, lf.lastModified(), up.modified, null, 0)
            convertIfOffice(api, folder, name, lf, rec)
            state[name] = rec; changes++
        }

        // 3. New in Drive (added from the PC) -> download. Google-native files stay in Drive (open them in the browser).
        val known = state.values.flatMap { listOfNotNull(it.driveId, it.gId) }.toSet()
        for (df in remote) {
            if (df.id in known || df.origin != null || df.mime.startsWith("application/vnd.google-apps")) continue
            // Same name on both sides at first sync: keep the phone's file as a "(phone copy)".
            local[df.name]?.takeIf { !state.containsKey(df.name) }?.let { lf ->
                lf.renameTo(SharedFolder.freshFile(df.name.substringBeforeLast('.') + " (phone copy)" + extOf(df.name)))
            }
            val dest = File(SharedFolder.dir, SharedFolder.safeName(df.name) ?: continue)
            val tmp = File(SharedFolder.dir, ".dl-${System.nanoTime()}")
            api.download(df.id, tmp); tmp.renameTo(dest)
            val rec = Rec(df.id, dest.lastModified(), df.modified, null, 0)
            convertIfOffice(api, folder, dest.name, dest, rec)
            state[dest.name] = rec; changes++
        }
        save(state)
        return changes
    }

    private fun convertIfOffice(api: DriveApi, folder: String, name: String, lf: File, rec: Rec) {
        if (!Prefs.autoConvertOffice) return
        val (gType, _) = office[extOf(name).trimStart('.').lowercase()] ?: return
        runCatching {
            val g = api.create(folder, name.substringBeforeLast('.'), lf, SharedFolder.mimeOf(name), convertTo = gType, origin = name)
            rec.gId = g.id; rec.gMod = g.modified
        }.onFailure { Log.w(TAG, "convert $name", it) }
    }

    /** Brings Drive's version to the phone. If the Google copy was edited, export it back to Office format. */
    private fun pull(api: DriveApi, name: String, df: DriveFile, g: DriveFile?, rec: Rec) {
        val tmp = File(SharedFolder.dir, ".dl-${System.nanoTime()}")
        val modern = extOf(name).lowercase() in setOf(".docx", ".xlsx", ".pptx")
        val fromGoogle = modern && g != null && g.modified > rec.gMod + 2000 && g.modified >= df.modified
        if (fromGoogle) {
            val exportType = office[extOf(name).trimStart('.').lowercase()]!!.second
            api.export(g!!.id, exportType, tmp)
        } else api.download(df.id, tmp)
        val dest = File(SharedFolder.dir, name)
        tmp.renameTo(dest)
        rec.localMod = dest.lastModified()
        if (fromGoogle) {
            // Keep the Drive original in step with the edited Google copy.
            val up = api.update(rec.driveId, dest, SharedFolder.mimeOf(name)); rec.driveMod = up.modified; rec.gMod = g!!.modified
        } else rec.driveMod = df.modified
    }

    private fun extOf(n: String) = n.substringAfterLast('.', "").let { if (it.isEmpty() || it == n) "" else ".$it" }
}

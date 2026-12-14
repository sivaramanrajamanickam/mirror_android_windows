package app.teachlink.data

import android.content.Context
import android.content.SharedPreferences
import android.os.Build
import app.teachlink.BuildConfig
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import org.json.JSONObject

/** Quality presets. Width/height are the SHORT side; the long side follows the phone's aspect ratio. */
enum class Quality(val label: String, val shortSide: Int, val fps: Int, val maxKbps: Int) {
    LOW("Low · 360p 15fps", 360, 15, 600),
    BALANCED("Balanced · 720p 24fps", 720, 24, 1800),
    HIGH("High · 1080p 30fps", 1080, 30, 4000),
    AUTO("Auto (adapts to network)", 720, 24, 2500),
}

data class TrustedPc(val id: String, val name: String)

/**
 * Small settings store. Everything is local to the phone; nothing here leaves it.
 */
object Prefs {
    private lateinit var sp: SharedPreferences

    fun init(ctx: Context) {
        sp = ctx.getSharedPreferences("teachlink", Context.MODE_PRIVATE)
        _allowed.value = sp.getStringSet("allowedApps", defaultAllowed)!!.toSet()
        _controlEnabled.value = sp.getBoolean("controlEnabled", false)
        _onlyAllowedApps.value = sp.getBoolean("onlyAllowedApps", true)
    }

    private val defaultAllowed = setOf(
        "com.google.android.youtube", "com.android.chrome", "com.google.android.apps.docs",
        "com.google.android.apps.classroom", "com.google.android.apps.docs.editors.slides",
        "com.google.android.apps.docs.editors.docs", "com.google.android.apps.docs.editors.sheets",
    )

    private val _allowed = MutableStateFlow<Set<String>>(emptySet())
    /** Apps the PC may open and control freely. */
    val allowedApps: StateFlow<Set<String>> = _allowed
    fun setAllowed(pkg: String, on: Boolean) {
        val s = _allowed.value.toMutableSet().apply { if (on) add(pkg) else remove(pkg) }
        _allowed.value = s
        sp.edit().putStringSet("allowedApps", s).apply()
    }

    private val _controlEnabled = MutableStateFlow(false)
    /** Master switch: when off, every input command from the PC is refused. */
    val controlEnabled: StateFlow<Boolean> = _controlEnabled
    fun setControlEnabled(on: Boolean) { _controlEnabled.value = on; sp.edit().putBoolean("controlEnabled", on).apply() }

    private val _onlyAllowedApps = MutableStateFlow(true)
    /** When on, taps/typing are only accepted while an allowed app (or the home screen) is in front. */
    val onlyAllowedApps: StateFlow<Boolean> = _onlyAllowedApps
    fun setOnlyAllowedApps(on: Boolean) { _onlyAllowedApps.value = on; sp.edit().putBoolean("onlyAllowedApps", on).apply() }

    var quality: Quality
        get() = runCatching { Quality.valueOf(sp.getString("quality", Quality.AUTO.name)!!) }.getOrDefault(Quality.AUTO)
        set(v) = sp.edit().putString("quality", v.name).apply()

    var internalAudio: Boolean
        get() = sp.getBoolean("internalAudio", true)
        set(v) = sp.edit().putBoolean("internalAudio", v).apply()

    var micAudio: Boolean
        get() = sp.getBoolean("micAudio", false)
        set(v) = sp.edit().putBoolean("micAudio", v).apply()

    var cloudUrl: String
        get() = sp.getString("cloudUrl", null)?.takeIf { it.isNotBlank() } ?: BuildConfig.DEFAULT_CLOUD_URL
        set(v) = sp.edit().putString("cloudUrl", v.trim().trimEnd('/')).apply()

    var deviceName: String
        get() = sp.getString("deviceName", null) ?: "${Build.MANUFACTURER} ${Build.MODEL}".trim()
        set(v) = sp.edit().putString("deviceName", v).apply()

    var port: Int
        get() = sp.getInt("port", 8765)
        set(v) = sp.edit().putInt("port", v).apply()

    /** Id of the "TeachLink" folder in Drive, saved after the first sync so the app can link to it. */
    var driveFolderId: String?
        get() = sp.getString("driveFolderId", null)
        set(v) = sp.edit().putString("driveFolderId", v).apply()

    var driveEmail: String?
        get() = sp.getString("driveEmail", null)
        set(v) = sp.edit().putString("driveEmail", v).apply()

    var driveSyncOn: Boolean
        get() = sp.getBoolean("driveSyncOn", false)
        set(v) = sp.edit().putBoolean("driveSyncOn", v).apply()

    /** How Office files open on the PC: "auto" (slides -> Google, others -> PC's Office if it has it), "google", "local". */
    var officeMode: String
        get() = sp.getString("officeMode", "auto")!!
        set(v) = sp.edit().putString("officeMode", v).apply()

    var autoConvertOffice: Boolean
        get() = sp.getBoolean("autoConvertOffice", true)
        set(v) = sp.edit().putBoolean("autoConvertOffice", v).apply()

    /** Stable internet-mode room for this phone, and the secret proving the phone owns it. */
    val roomId: String get() = stable("roomId", 20)
    val roomSecret: String get() = stable("roomSecret", 32)
    /** Key the GeckoBrowser extension (or any app on this phone) uses for the local bridge. */
    val bridgeKey: String get() = stable("bridgeKey", 16)
    fun resetBridgeKey() { sp.edit().remove("bridgeKey").apply() }
    private fun stable(k: String, len: Int): String =
        sp.getString(k, null) ?: Ids.random(len).also { sp.edit().putString(k, it).apply() }

    /** PCs that may reconnect without asking again (the USB's Firefox profile remembers its id). */
    fun trustedPcs(): List<TrustedPc> {
        val o = JSONObject(sp.getString("trusted", "{}")!!)
        return o.keys().asSequence().map { TrustedPc(it, o.getString(it)) }.toList()
    }
    fun isTrusted(id: String) = JSONObject(sp.getString("trusted", "{}")!!).has(id)
    fun trust(id: String, name: String) {
        val o = JSONObject(sp.getString("trusted", "{}")!!).put(id, name)
        sp.edit().putString("trusted", o.toString()).apply()
    }
    fun untrust(id: String) {
        val o = JSONObject(sp.getString("trusted", "{}")!!).apply { remove(id) }
        sp.edit().putString("trusted", o.toString()).apply()
    }
}

/** Random ids created once per install. */
object Ids {
    private val rnd = java.security.SecureRandom()
    private const val ALPHA = "abcdefghijkmnpqrstuvwxyz23456789"
    fun random(len: Int): String = buildString { repeat(len) { append(ALPHA[rnd.nextInt(ALPHA.length)]) } }
    fun pin(): String = (100000 + rnd.nextInt(900000)).toString()
}

package app.teachlink.session

import android.Manifest
import android.app.Notification
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import app.teachlink.MainActivity
import app.teachlink.TeachLinkApp
import app.teachlink.data.Prefs
import app.teachlink.media.ScreenMirror
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.launch

/**
 * Keeps a session running with a visible notification (Android requires it, and it means you
 * always know when a PC is connected or your screen is shared). "Stop" in the notification ends it.
 */
class SessionService : Service() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private var wake: PowerManager.WakeLock? = null
    private var mirrorType = false

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        goForeground(withProjection = false)
        scope.launch {
            combine(Hub.state, Prefs.controlEnabled) { s, c -> s to c }.collect { (s, c) ->
                if (s.running || s.mirroring) notifyState(s, c)
            }
        }
        wake = getSystemService(PowerManager::class.java)
            .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "TeachLink:session").apply { acquire(6 * 60 * 60_000L) }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_START -> Hub.start(this, intent.getBooleanExtra("direct", true), intent.getBooleanExtra("internet", false))
            ACTION_MIRROR -> {
                @Suppress("DEPRECATION")
                val data = if (Build.VERSION.SDK_INT >= 33) intent.getParcelableExtra("data", Intent::class.java) else intent.getParcelableExtra("data")
                if (data != null) {
                    // Android 14+ insists the service declares screen capture BEFORE capture starts.
                    goForeground(withProjection = true)
                    ScreenMirror.start(this, data)
                }
            }
            ACTION_STOP_MIRROR -> ScreenMirror.stop()
            ACTION_APPROVE -> intent.getStringExtra("vid")?.let { Hub.approve(it, remember = false) }
            ACTION_TRUST -> intent.getStringExtra("vid")?.let { Hub.approve(it, remember = true) }
            ACTION_DENY -> intent.getStringExtra("vid")?.let { Hub.deny(it) }
            ACTION_CONTROL_OFF -> Prefs.setControlEnabled(false).also { Hub.broadcastStatus() }
            ACTION_STOP -> { Hub.stop(); stopSelf() }
        }
        return START_NOT_STICKY
    }

    private fun goForeground(withProjection: Boolean) {
        mirrorType = withProjection
        var type = ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE
        if (withProjection) {
            type = type or ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION
            val audio = Prefs.internalAudio || Prefs.micAudio
            if (audio && ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED)
                type = type or ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
        }
        ServiceCompat.startForeground(this, NOTE_ID, build(Hub.state.value, Prefs.controlEnabled.value), type)
    }

    private fun notifyState(s: HubState, control: Boolean) {
        runCatching { getSystemService(android.app.NotificationManager::class.java).notify(NOTE_ID, build(s, control)) }
    }

    private fun build(s: HubState, control: Boolean): Notification {
        val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        fun act(a: String, code: Int) = PendingIntent.getService(this, code, Intent(this, SessionService::class.java).setAction(a), PendingIntent.FLAG_IMMUTABLE)
        val pcs = s.viewers.count { it.approved }
        val parts = buildList {
            add(if (pcs == 0) "Waiting for a PC · PIN ${s.pin}" else "$pcs PC connected")
            if (s.mirroring) add("Screen shared")
            if (control && s.mirroring) add("PC control ON")
        }
        return NotificationCompat.Builder(this, TeachLinkApp.CHANNEL_SESSION)
            .setSmallIcon(android.R.drawable.ic_menu_share)
            .setContentTitle(if (s.mirroring) "TeachLink · sharing your screen" else "TeachLink session on")
            .setContentText(parts.joinToString(" · "))
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setContentIntent(open)
            .apply {
                if (s.mirroring) addAction(0, "Stop screen", act(ACTION_STOP_MIRROR, 11))
                if (control) addAction(0, "Control off", act(ACTION_CONTROL_OFF, 13))
                addAction(0, "End session", act(ACTION_STOP, 12))
            }
            .build()
    }

    override fun onDestroy() {
        scope.cancel()
        runCatching { wake?.release() }
        super.onDestroy()
    }

    companion object {
        const val NOTE_ID = 42
        const val ACTION_START = "start"
        const val ACTION_STOP = "stop"
        const val ACTION_MIRROR = "mirror"
        const val ACTION_STOP_MIRROR = "stopMirror"
        const val ACTION_APPROVE = "approve"
        const val ACTION_TRUST = "trust"
        const val ACTION_DENY = "deny"
        const val ACTION_CONTROL_OFF = "controlOff"

        fun start(ctx: Context, direct: Boolean, internet: Boolean) =
            ContextCompat.startForegroundService(ctx, Intent(ctx, SessionService::class.java)
                .setAction(ACTION_START).putExtra("direct", direct).putExtra("internet", internet))

        fun mirror(ctx: Context, data: Intent) =
            ContextCompat.startForegroundService(ctx, Intent(ctx, SessionService::class.java).setAction(ACTION_MIRROR).putExtra("data", data))

        fun send(ctx: Context, action: String) =
            ctx.startService(Intent(ctx, SessionService::class.java).setAction(action))
    }
}

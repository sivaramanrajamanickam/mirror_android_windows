package app.teachlink

import android.app.Application
import android.app.NotificationChannel
import android.app.NotificationManager
import app.teachlink.data.Prefs
import app.teachlink.data.SharedFolder
import app.teachlink.drive.DriveSync

class TeachLinkApp : Application() {
    override fun onCreate() {
        super.onCreate()
        instance = this
        Prefs.init(this)
        SharedFolder.init(this)
        val nm = getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(
            NotificationChannel(CHANNEL_SESSION, "Sharing session", NotificationManager.IMPORTANCE_LOW).apply {
                description = "Shown while a PC is connected or your screen is shared"
            }
        )
        nm.createNotificationChannel(
            NotificationChannel(CHANNEL_ALERTS, "Connection requests", NotificationManager.IMPORTANCE_HIGH).apply {
                description = "A PC is asking to connect"
            }
        )
        DriveSync.schedule(this)
    }

    companion object {
        const val CHANNEL_SESSION = "session"
        const val CHANNEL_ALERTS = "alerts"
        lateinit var instance: TeachLinkApp
            private set
    }
}

package app.teachlink.media

import android.content.ComponentCallbacks
import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.media.projection.MediaProjection
import android.os.Build
import android.util.DisplayMetrics
import android.util.Log
import android.view.WindowManager
import app.teachlink.data.Prefs
import app.teachlink.data.Quality
import app.teachlink.session.Hub
import app.teachlink.session.Rtc
import kotlinx.coroutines.launch
import org.webrtc.AudioSource
import org.webrtc.AudioTrack
import org.webrtc.MediaConstraints
import org.webrtc.ScreenCapturerAndroid
import org.webrtc.SurfaceTextureHelper
import org.webrtc.VideoSource
import org.webrtc.VideoTrack

/**
 * Captures the phone screen with Android's MediaProjection (you approve it in the system dialog
 * every time) and feeds it, hardware-encoded where the phone supports it, to every connected PC.
 */
object ScreenMirror {
    @Volatile var active = false
        private set
    var videoTrack: VideoTrack? = null
        private set
    var audioTrack: AudioTrack? = null
        private set
    private var capturer: ScreenCapturerAndroid? = null
    private var helper: SurfaceTextureHelper? = null
    private var vSource: VideoSource? = null
    private var aSource: AudioSource? = null
    private var appCtx: Context? = null
    private var callbacks: ComponentCallbacks? = null
    private val levels = intArrayOf(360, 480, 720, 1080)
    private var shortSide = 720
    private var fps = 24
    private var lastLandscape: Boolean? = null

    /** All mirroring work runs on the session thread, so tracks are never freed while in use. */
    fun start(ctx: Context, projectionData: Intent) = Hub.scope.launch {
        runCatching { startNow(ctx, projectionData) }.onFailure {
            Log.e("ScreenMirror", "start failed", it); stopNow()
        }
    }

    fun stop() = Hub.scope.launch { stopNow() }

    private fun startNow(ctx: Context, projectionData: Intent) {
        if (active) stopNow()
        Rtc.init(ctx)
        val app = ctx.applicationContext
        appCtx = app
        val q = Prefs.quality
        fps = q.fps
        shortSide = q.shortSide
        val cap = ScreenCapturerAndroid(projectionData, object : MediaProjection.Callback() {
            override fun onStop() { stop() } // e.g. you tapped "Stop sharing" in Android's own controls
        })
        val h = SurfaceTextureHelper.create("screen", Rtc.egl.eglBaseContext)
        val src = Rtc.factory.createVideoSource(true)
        cap.initialize(h, app, src.capturerObserver)
        val (w, hh) = captureSize(app)
        cap.startCapture(w, hh, fps)
        capturer = cap; helper = h; vSource = src
        videoTrack = Rtc.factory.createVideoTrack("screen-video", src)

        AudioMixer.internal = Prefs.internalAudio
        AudioMixer.mic = Prefs.micAudio
        AudioMixer.muted = false
        if (Prefs.internalAudio || Prefs.micAudio) {
            val c = MediaConstraints().apply {
                // Music and videos sound wrong through voice-call processing, so turn it off.
                listOf("googEchoCancellation", "googAutoGainControl", "googNoiseSuppression", "googHighpassFilter")
                    .forEach { mandatory.add(MediaConstraints.KeyValuePair(it, "false")) }
            }
            aSource = Rtc.factory.createAudioSource(c)
            audioTrack = Rtc.factory.createAudioTrack("screen-audio", aSource)
            AudioMixer.attach(cap.mediaProjection)
        }

        callbacks = object : ComponentCallbacks {
            override fun onConfigurationChanged(newConfig: Configuration) { onRotate() }
            @Deprecated("") override fun onLowMemory() {}
        }.also { app.registerComponentCallbacks(it) }
        active = true
        Hub.onMirrorStarted()
    }

    /** Portrait/landscape change: re-create the capture at the new shape so nothing is squashed. */
    private fun onRotate() {
        val ctx = appCtx ?: return
        val (w, h) = captureSize(ctx)
        val land = w > h
        if (land == lastLandscape) return
        runCatching { capturer?.changeCaptureFormat(w, h, fps) }
        Hub.broadcastStatus()
    }

    /** Called on the session thread. */
    fun stepQuality(dir: Int) {
        val ctx = appCtx ?: return
        val cur = levels.indexOfFirst { it >= shortSide }.coerceAtLeast(0)
        val next = (cur + dir).coerceIn(0, levels.lastIndex)
        if (levels[next] == shortSide) return
        shortSide = levels[next]
        val (w, h) = captureSize(ctx)
        runCatching { capturer?.changeCaptureFormat(w, h, fps) }
    }

    fun applyQuality(q: Quality) = Hub.scope.launch {
        val ctx = appCtx ?: return@launch
        shortSide = q.shortSide; fps = q.fps
        val (w, h) = captureSize(ctx)
        runCatching { capturer?.changeCaptureFormat(w, h, fps) }
        Hub.approvedViewers().forEach { it.peer?.setVideoLimits(q.maxKbps, q.fps) }
    }

    fun setAudio(internal: Boolean, mic: Boolean, muted: Boolean) {
        AudioMixer.internal = internal; AudioMixer.mic = mic; AudioMixer.muted = muted
    }

    /** Never larger than the real screen; keeps the phone's exact aspect ratio; even numbers for the encoder. */
    private fun captureSize(ctx: Context): Pair<Int, Int> {
        val wm = ctx.getSystemService(WindowManager::class.java)
        val (rw, rh) = if (Build.VERSION.SDK_INT >= 30) wm.currentWindowMetrics.bounds.let { it.width() to it.height() }
        else DisplayMetrics().also { @Suppress("DEPRECATION") wm.defaultDisplay.getRealMetrics(it) }.let { it.widthPixels to it.heightPixels }
        val realShort = minOf(rw, rh)
        val target = minOf(shortSide, realShort)
        val scale = target.toDouble() / realShort
        lastLandscape = rw > rh
        fun even(v: Double) = (v.toInt() / 2) * 2
        return even(rw * scale) to even(rh * scale)
    }

    fun stopNow() {
        if (!active && capturer == null) return
        active = false
        appCtx?.let { c -> callbacks?.let { c.unregisterComponentCallbacks(it) } }
        callbacks = null
        runCatching { capturer?.stopCapture() }.onFailure { Log.w("ScreenMirror", "stop", it) }
        Hub.onMirrorStopped()
        AudioMixer.attach(null)
        runCatching { capturer?.dispose() }
        runCatching { videoTrack?.dispose() }; runCatching { audioTrack?.dispose() }
        runCatching { vSource?.dispose() }; runCatching { aSource?.dispose() }
        runCatching { helper?.dispose() }
        capturer = null; videoTrack = null; audioTrack = null; vSource = null; aSource = null; helper = null
    }
}

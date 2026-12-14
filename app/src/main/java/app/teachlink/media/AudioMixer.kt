package app.teachlink.media

import android.annotation.SuppressLint
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioPlaybackCaptureConfiguration
import android.media.AudioRecord
import android.media.projection.MediaProjection
import android.util.Log
import java.nio.ByteBuffer
import java.nio.ByteOrder

/**
 * Decides what sound goes to the PC. WebRTC records the microphone; every block passes through
 * [process] where we can replace it with (or mix in) the sound the phone is playing.
 *
 * Internal sound uses Android's AudioPlaybackCapture: apps that opt out (many banking, DRM or
 * call apps) are silent, and that is Android's rule, not something TeachLink can change.
 */
object AudioMixer {
    @Volatile var internal = false
    @Volatile var mic = false
    @Volatile var muted = false
    @Volatile private var projection: MediaProjection? = null
    private var rec: AudioRecord? = null
    private var recCh = 0
    private var recRate = 0
    private var tmp = ByteArray(0)

    fun attach(p: MediaProjection?) { projection = p; release() }

    fun release() { runCatching { rec?.stop(); rec?.release() }; rec = null }

    @SuppressLint("MissingPermission")
    private fun ensureRecorder(ch: Int, rate: Int): AudioRecord? {
        val p = projection ?: return null
        if (rec != null && recCh == ch && recRate == rate) return rec
        release()
        return runCatching {
            val cfg = AudioPlaybackCaptureConfiguration.Builder(p)
                .addMatchingUsage(AudioAttributes.USAGE_MEDIA)
                .addMatchingUsage(AudioAttributes.USAGE_GAME)
                .addMatchingUsage(AudioAttributes.USAGE_UNKNOWN)
                .build()
            val mask = if (ch == 2) AudioFormat.CHANNEL_IN_STEREO else AudioFormat.CHANNEL_IN_MONO
            val fmt = AudioFormat.Builder().setEncoding(AudioFormat.ENCODING_PCM_16BIT).setSampleRate(rate).setChannelMask(mask).build()
            val min = AudioRecord.getMinBufferSize(rate, mask, AudioFormat.ENCODING_PCM_16BIT)
            AudioRecord.Builder().setAudioFormat(fmt).setBufferSizeInBytes(maxOf(min * 4, rate / 5 * ch * 2))
                .setAudioPlaybackCaptureConfig(cfg).build().also { it.startRecording() }
        }.onFailure { Log.w("AudioMixer", "playback capture unavailable", it) }
            .getOrNull()?.also { rec = it; recCh = ch; recRate = rate }
    }

    /** Called by WebRTC on its audio thread for each 10 ms block of 16-bit PCM. */
    fun process(@Suppress("UNUSED_PARAMETER") format: Int, channels: Int, rate: Int, buf: ByteBuffer) {
        val n = buf.remaining()
        if (muted) { zero(buf, n); return }
        if (!internal) { if (!mic) zero(buf, n); return }
        val r = ensureRecorder(channels, rate)
        if (tmp.size < n) tmp = ByteArray(n)
        val got = r?.read(tmp, 0, n, AudioRecord.READ_NON_BLOCKING)?.coerceAtLeast(0) ?: 0
        if (got < n) java.util.Arrays.fill(tmp, got, n, 0)
        val pos = buf.position()
        if (!mic) {
            buf.put(tmp, 0, n); buf.position(pos)
        } else {
            val sb = buf.duplicate().order(ByteOrder.LITTLE_ENDIAN)
            val ib = ByteBuffer.wrap(tmp, 0, n).order(ByteOrder.LITTLE_ENDIAN)
            var i = 0
            while (i + 1 < n) {
                val a = sb.getShort(pos + i).toInt(); val b = ib.getShort(i).toInt()
                sb.putShort(pos + i, (a + b).coerceIn(-32768, 32767).toShort()); i += 2
            }
        }
    }

    private fun zero(buf: ByteBuffer, n: Int) {
        val pos = buf.position()
        for (i in 0 until n) buf.put(pos + i, 0)
    }
}

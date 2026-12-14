package app.teachlink.session

import android.util.Log
import kotlinx.coroutines.launch
import org.json.JSONObject
import org.webrtc.DataChannel
import org.webrtc.IceCandidate
import org.webrtc.MediaStream
import org.webrtc.MediaStreamTrack
import org.webrtc.PeerConnection
import org.webrtc.RtpParameters
import org.webrtc.RtpSender
import org.webrtc.SessionDescription
import java.nio.ByteBuffer

/**
 * The live link to one PC: two data channels ("ctl" for commands, "bulk" for files) and,
 * while mirroring, the screen video and optional audio. The phone always makes the offers.
 */
class Peer(
    private val viewer: Viewer,
    ice: List<PeerConnection.IceServer>,
) {
    private val tag = "Peer"
    val pc: PeerConnection
    val ctl: DataChannel
    val bulk: DataChannel
    private var videoSender: RtpSender? = null
    private var audioSender: RtpSender? = null
    private var negotiating = false
    private var renegotiate = false
    @Volatile var iceState: PeerConnection.IceConnectionState = PeerConnection.IceConnectionState.NEW
        private set
    private val bulkLock = Object()

    init {
        val observer = object : PeerConnection.Observer {
            override fun onSignalingChange(s: PeerConnection.SignalingState) {}
            override fun onIceConnectionChange(s: PeerConnection.IceConnectionState) {
                iceState = s
                Hub.scope.launch {
                    Hub.onPeerState(viewer)
                    if (s == PeerConnection.IceConnectionState.FAILED) {
                        // Network changed or dropped: try again with fresh addresses.
                        pc.restartIce()
                    }
                }
            }
            override fun onIceConnectionReceivingChange(b: Boolean) {}
            override fun onIceGatheringChange(s: PeerConnection.IceGatheringState) {}
            override fun onIceCandidate(c: IceCandidate) {
                viewer.signal(JSONObject().put("t", "ice").put("c", JSONObject()
                    .put("candidate", c.sdp).put("sdpMid", c.sdpMid).put("sdpMLineIndex", c.sdpMLineIndex)))
            }
            override fun onIceCandidatesRemoved(c: Array<out IceCandidate>) {}
            override fun onAddStream(s: MediaStream) {}
            override fun onRemoveStream(s: MediaStream) {}
            override fun onDataChannel(dc: DataChannel) {}
            override fun onRenegotiationNeeded() { Hub.scope.launch { negotiate() } }
        }
        pc = Rtc.factory.createPeerConnection(Rtc.config(ice), observer)
            ?: error("Could not create a WebRTC connection")
        ctl = pc.createDataChannel("ctl", DataChannel.Init().apply { ordered = true })
        bulk = pc.createDataChannel("bulk", DataChannel.Init().apply { ordered = true })
        ctl.registerObserver(object : DataChannel.Observer {
            override fun onBufferedAmountChange(p: Long) {}
            override fun onStateChange() { Hub.scope.launch { Hub.onPeerState(viewer) } }
            override fun onMessage(b: DataChannel.Buffer) {
                if (b.binary) return
                val text = utf8(b.data)
                Hub.scope.launch { runCatching { Hub.onCtl(viewer, JSONObject(text)) }.onFailure { Log.w(tag, "bad ctl", it) } }
            }
        })
        bulk.registerObserver(object : DataChannel.Observer {
            override fun onBufferedAmountChange(p: Long) { synchronized(bulkLock) { bulkLock.notifyAll() } }
            override fun onStateChange() {}
            override fun onMessage(b: DataChannel.Buffer) {
                // Handled right here (not on the hub thread) so big uploads don't hold up commands.
                if (b.binary) Transfers.onBinary(viewer, b.data)
                else runCatching { Transfers.onBulkText(viewer, JSONObject(utf8(b.data))) }
            }
        })
        Hub.mirrorTracks()?.let { (v, a) -> attach(v, a) }
    }

    suspend fun negotiate() {
        if (negotiating || pc.signalingState() != PeerConnection.SignalingState.STABLE) { renegotiate = true; return }
        negotiating = true
        try {
            val offer = pc.awaitOffer()
            pc.awaitSetLocal(offer)
            viewer.signal(JSONObject().put("t", "offer").put("sdp", offer.description))
        } catch (e: Exception) {
            Log.w(tag, "offer failed", e); negotiating = false
        }
    }

    suspend fun onAnswer(sdp: String) {
        runCatching { pc.awaitSetRemote(SessionDescription(SessionDescription.Type.ANSWER, sdp)) }
            .onFailure { Log.w(tag, "answer rejected", it) }
        negotiating = false
        if (renegotiate) { renegotiate = false; negotiate() }
    }

    fun addIce(c: JSONObject) {
        pc.addIceCandidate(IceCandidate(c.optString("sdpMid"), c.optInt("sdpMLineIndex"), c.getString("candidate")))
    }

    /** Adds the screen (and audio) tracks. Triggers a renegotiation automatically. */
    fun attach(video: MediaStreamTrack?, audio: MediaStreamTrack?) {
        if (video != null && videoSender == null) videoSender = pc.addTrack(video, listOf("screen"))
        if (audio != null && audioSender == null) audioSender = pc.addTrack(audio, listOf("screen"))
    }

    fun detach() {
        videoSender?.let { pc.removeTrack(it) }; videoSender = null
        audioSender?.let { pc.removeTrack(it) }; audioSender = null
    }

    fun setVideoLimits(maxKbps: Int, maxFps: Int) {
        val s = videoSender ?: return
        val p = s.parameters
        p.degradationPreference = RtpParameters.DegradationPreference.BALANCED
        p.encodings.forEach { it.maxBitrateBps = maxKbps * 1000; it.maxFramerate = maxFps }
        s.parameters = p
    }

    val ctlOpen get() = ctl.state() == DataChannel.State.OPEN
    val bulkOpen get() = bulk.state() == DataChannel.State.OPEN

    fun sendCtl(o: JSONObject): Boolean {
        if (!ctlOpen) return false
        return ctl.send(DataChannel.Buffer(ByteBuffer.wrap(o.toString().toByteArray()), false))
    }

    /** Sends on the bulk channel, waiting while too much is queued (keeps memory low on small phones). */
    fun sendBulk(data: ByteArray, binary: Boolean): Boolean {
        if (bulk.state() != DataChannel.State.OPEN) return false
        synchronized(bulkLock) {
            var waited = 0
            while (bulk.bufferedAmount() > 1_000_000 && waited < 30_000) { bulkLock.wait(200); waited += 200 }
        }
        return bulk.send(DataChannel.Buffer(ByteBuffer.wrap(data), binary))
    }

    fun close() {
        runCatching { ctl.unregisterObserver(); ctl.close(); ctl.dispose() }
        runCatching { bulk.unregisterObserver(); bulk.close(); bulk.dispose() }
        runCatching { pc.dispose() }
    }

    private fun utf8(b: ByteBuffer): String {
        val bytes = ByteArray(b.remaining()); b.get(bytes); return String(bytes)
    }
}

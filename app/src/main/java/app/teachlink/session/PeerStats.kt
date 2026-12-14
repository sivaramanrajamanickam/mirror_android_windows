package app.teachlink.session

import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withTimeoutOrNull
import org.webrtc.PeerConnection
import kotlin.coroutines.resume

/** Reads the numbers shown on the dashboard from WebRTC's statistics. */
object PeerStats {
    private var lastBytes = 0L
    private var lastTime = 0L
    private var lastLost = 0L
    private var lastSent = 0L

    suspend fun read(pc: PeerConnection): Stats? = withTimeoutOrNull(1500) {
        suspendCancellableCoroutine { c ->
            pc.getStats { report ->
                var w = 0; var h = 0; var fps = 0.0; var bytes = 0L; var packets = 0L
                var rtt = -1; var relayed = false; var lost = 0L
                var localId: String? = null; var remoteId: String? = null
                for (s in report.statsMap.values) {
                    val m = s.members
                    when (s.type) {
                        "outbound-rtp" -> if (m["kind"] == "video") {
                            w = (m["frameWidth"] as? Number)?.toInt() ?: w
                            h = (m["frameHeight"] as? Number)?.toInt() ?: h
                            fps = (m["framesPerSecond"] as? Number)?.toDouble() ?: fps
                            bytes += (m["bytesSent"] as? Number)?.toLong() ?: 0
                            packets += (m["packetsSent"] as? Number)?.toLong() ?: 0
                        }
                        "remote-inbound-rtp" -> if (m["kind"] == "video") lost += (m["packetsLost"] as? Number)?.toLong() ?: 0
                        "candidate-pair" -> if (m["nominated"] == true && m["state"] == "succeeded") {
                            rtt = (((m["currentRoundTripTime"] as? Number)?.toDouble() ?: -0.001) * 1000).toInt()
                            localId = m["localCandidateId"] as? String; remoteId = m["remoteCandidateId"] as? String
                        }
                    }
                }
                listOfNotNull(localId, remoteId).forEach { id ->
                    if (report.statsMap[id]?.members?.get("candidateType") == "relay") relayed = true
                }
                val now = System.currentTimeMillis()
                val kbps = if (lastTime > 0 && bytes >= lastBytes) ((bytes - lastBytes) * 8 / (now - lastTime).coerceAtLeast(1)).toInt() else 0
                val sentDelta = (packets - lastSent).coerceAtLeast(1)
                val loss = if (lastTime > 0) ((lost - lastLost).coerceAtLeast(0) * 100.0 / sentDelta) else 0.0
                lastBytes = bytes; lastTime = now; lastLost = lost; lastSent = packets
                if (c.isActive) c.resume(Stats(w, h, fps, kbps, rtt, relayed, loss))
            }
        }
    }
}

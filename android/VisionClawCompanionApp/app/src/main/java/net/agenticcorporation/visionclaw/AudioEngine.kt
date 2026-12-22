package net.agenticcorporation.visionclaw

import android.annotation.SuppressLint
import android.content.Context
import android.media.AudioAttributes
import android.media.AudioDeviceInfo
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioRecord
import android.media.AudioTrack
import android.media.MediaRecorder
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch

/**
 * Glasses/Bluetooth-first mic in (16 kHz PCM16 mono) and speaker out (24 kHz PCM16 mono).
 * Selects a connected Bluetooth communication device (HFP SCO or BLE headset) on Android 12+
 * instead of forcing the phone loudspeaker, falling back to the phone if no headset is paired.
 * Playback runs on a dedicated coroutine queue so WebSocket frames (e.g. toolCall) never block.
 */
class AudioEngine(
    context: Context,
    private val scope: CoroutineScope,
    private val onMicChunk: (ByteArray) -> Unit,
    private val onError: (String) -> Unit,
) {
    private val audioManager =
        context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    private var record: AudioRecord? = null
    private var track: AudioTrack? = null
    private var micJob: Job? = null
    private var playJob: Job? = null
    private var playChannel: Channel<ByteArray>? = null
    @Volatile var micMuted: Boolean = false

    @SuppressLint("MissingPermission") // caller checks RECORD_AUDIO first
    fun start() {
        stop()
        audioManager.mode = AudioManager.MODE_IN_COMMUNICATION

        // Route communication audio through paired Meta glasses (Bluetooth SCO / BLE headset)
        // when available, instead of forcing phone loudspeaker.
        val commDevices = audioManager.availableCommunicationDevices
        val btDevice = commDevices.firstOrNull {
            it.type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO ||
                it.type == AudioDeviceInfo.TYPE_BLE_HEADSET
        }
        if (btDevice != null) {
            val ok = audioManager.setCommunicationDevice(btDevice)
            if (!ok) onError("Bluetooth audio route unavailable; using phone audio")
        } else {
            // No Bluetooth headset connected — fall back to phone loudspeaker for usability
            commDevices.firstOrNull { it.type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER }
                ?.let { audioManager.setCommunicationDevice(it) }
        }

        val inBuf = AudioRecord.getMinBufferSize(
            IN_RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT,
        ).coerceAtLeast(IN_RATE / 2)
        val rec = AudioRecord(
            MediaRecorder.AudioSource.VOICE_COMMUNICATION,
            IN_RATE, AudioFormat.CHANNEL_IN_MONO,
            AudioFormat.ENCODING_PCM_16BIT, inBuf,
        )
        if (rec.state != AudioRecord.STATE_INITIALIZED) {
            onError("Microphone failed to initialize")
            rec.release()
            return
        }
        record = rec
        rec.startRecording()
        micJob = scope.launch(Dispatchers.IO) {
            val chunk = ByteArray(3200) // 100 ms at 16 kHz PCM16
            while (isActive) {
                val n = rec.read(chunk, 0, chunk.size)
                if (n > 0 && !micMuted) onMicChunk(chunk.copyOf(n))
                else if (n < 0) { onError("Mic read error $n"); break }
            }
        }

        val outBuf = AudioTrack.getMinBufferSize(
            OUT_RATE, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_16BIT,
        ).coerceAtLeast(OUT_RATE)
        val audioTrack = AudioTrack.Builder()
            .setAudioAttributes(
                AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                    .build(),
            )
            .setAudioFormat(
                AudioFormat.Builder()
                    .setSampleRate(OUT_RATE)
                    .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                    .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                    .build(),
            )
            .setBufferSizeInBytes(outBuf)
            .setTransferMode(AudioTrack.MODE_STREAM)
            .build()
            .also { it.play() }
        track = audioTrack

        val ch = Channel<ByteArray>(capacity = 64)
        playChannel = ch
        playJob = scope.launch(Dispatchers.IO) {
            for (pcm in ch) {
                runCatching { audioTrack.write(pcm, 0, pcm.size) }
            }
        }
    }

    fun playPcm24k(bytes: ByteArray) {
        // Non-blocking enqueue from WebSocket thread so toolCall frames are never delayed.
        playChannel?.trySend(bytes)
    }

    fun flushOutput() {
        // Barge-in: drain queued chunks and flush AudioTrack immediately.
        val ch = playChannel
        if (ch != null) {
            while (ch.tryReceive().isSuccess) { /* drain */ }
        }
        runCatching { track?.pause(); track?.flush(); track?.play() }
    }

    fun stop() {
        micJob?.cancel(); micJob = null
        playChannel?.close(); playChannel = null
        playJob?.cancel(); playJob = null
        runCatching { record?.stop() }
        record?.release(); record = null
        runCatching { track?.pause(); track?.flush(); track?.stop() }
        track?.release(); track = null
        runCatching { audioManager.clearCommunicationDevice() }
        audioManager.mode = AudioManager.MODE_NORMAL
    }

    private companion object {
        const val IN_RATE = 16_000
        const val OUT_RATE = 24_000
    }
}

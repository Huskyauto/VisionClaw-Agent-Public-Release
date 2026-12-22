package net.agenticcorporation.visionclaw

import android.Manifest
import android.app.Activity
import android.content.Context
import android.content.pm.PackageManager
import androidx.core.content.ContextCompat
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * Application-scoped session coordinator.
 * Owns GlassesController, AudioEngine, and GeminiLiveClient on a process-lifetime
 * CoroutineScope so active voice + glasses sessions continue uninterrupted when
 * MainActivity pauses, recreates, or the phone screen locks in a pocket.
 */
class VisionClawSessionManager(private val appContext: Context) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)

    val config = VisionClawConfig(appContext)
    val bridge = VisionClawBridge(config)

    private val _aiRunning = MutableStateFlow(false)
    val aiRunning: StateFlow<Boolean> = _aiRunning

    private val _serviceActive = MutableStateFlow(false)
    val serviceActive: StateFlow<Boolean> = _serviceActive

    private val _logLines = MutableStateFlow<List<String>>(emptyList())
    val logLines: StateFlow<List<String>> = _logLines

    private var gemini: GeminiLiveClient? = null
    private var startJob: Job? = null

    val glasses = GlassesController(
        scope = scope,
        onJpegFrame = { jpeg -> gemini?.sendJpeg(jpeg) },
        log = ::log,
    )

    val audio = AudioEngine(
        context = appContext,
        scope = scope,
        onMicChunk = { chunk -> gemini?.sendAudio(chunk) },
        onError = ::log,
    )

    private val geminiClient = GeminiLiveClient(
        scope = scope,
        bridge = bridge,
        listener = object : GeminiLiveClient.Listener {
            override fun onStatus(message: String) {
                log(message)
                if (_serviceActive.value) {
                    VisionClawSessionService.updateStatus(appContext, message.take(90))
                }
            }

            override fun onSetupComplete() {
                if (!_aiRunning.value) return
                log("Gemini ready. Talk.")
                glasses.showCard("VisionClaw", "Listening. Ask me anything.")
                if (_serviceActive.value) {
                    VisionClawSessionService.updateStatus(
                        appContext,
                        "Listening hands-free (screen-lock safe)",
                    )
                }
                scope.launch(Dispatchers.Main) {
                    if (!_aiRunning.value) return@launch
                    if (ContextCompat.checkSelfPermission(
                            appContext, Manifest.permission.RECORD_AUDIO,
                        ) == PackageManager.PERMISSION_GRANTED
                    ) {
                        audio.start()
                    } else {
                        log("RECORD_AUDIO not granted; mic off, use text box")
                    }
                }
            }

            override fun onAudioOut(pcm24k: ByteArray) = audio.playPcm24k(pcm24k)

            override fun onTranscript(who: String, text: String) = log("$who: $text")

            override fun onToolCall(name: String) {
                log("Tool call: $name")
                glasses.showCard("VisionClaw", "Running $name…")
                if (_serviceActive.value) {
                    VisionClawSessionService.updateStatus(appContext, "Running $name…")
                }
            }

            override fun onToolResult(name: String, ok: Boolean, summary: String) {
                log("Tool $name ok=$ok $summary")
                glasses.showCard(name, if (ok) summary else "Failed: $summary")
                if (_serviceActive.value) {
                    VisionClawSessionService.updateStatus(
                        appContext,
                        "Listening hands-free (screen-lock safe)",
                    )
                }
            }

            override fun onInterrupted() = audio.flushOutput()

            override fun onClosed(reason: String) {
                log(reason)
                scope.launch(Dispatchers.Main) {
                    _aiRunning.value = false
                    audio.stop()
                    VisionClawSessionService.stop(appContext)
                }
            }
        },
    ).also { gemini = it }

    fun log(message: String) {
        scope.launch(Dispatchers.Main.immediate) {
            val updated = buildList(capacity = (_logLines.value.size + 1).coerceAtMost(80)) {
                add(message)
                addAll(_logLines.value.take(79))
            }
            _logLines.value = updated
        }
    }

    fun setServiceActive(active: Boolean) {
        _serviceActive.value = active
    }

    fun registerGlasses(activity: Activity) = glasses.register(activity)

    suspend fun cameraPermissionGranted(): Boolean = glasses.cameraPermissionGranted()

    fun connectGlasses() = glasses.connect()

    fun disconnectGlasses() {
        glasses.disconnect()
        if (!_aiRunning.value) {
            VisionClawSessionService.stop(appContext)
        }
    }

    fun checkGatewayHealth() {
        scope.launch {
            bridge.health()
                .onSuccess { log("Health: ${it.take(160)}") }
                .onFailure { log("Health FAILED: ${it.message}") }
        }
    }

    fun startAi() {
        if (_aiRunning.value) return
        if (config.geminiApiKey.isBlank()) {
            log("Enter Gemini API key first")
            return
        }
        if (config.glassesKey.isBlank()) {
            log("Enter vc_glasses_ key first")
            return
        }
        _aiRunning.value = true
        // Promote to foreground service immediately while the Activity is in the foreground
        // so Android 12+ allows microphone + Bluetooth connectedDevice capture when screen locks.
        // VisionClawSessionService.start() pre-checks runtime permissions so Android 12+ never
        // throws ForegroundServiceDidNotStartInTimeException when permissions are missing.
        runCatching {
            val started = VisionClawSessionService.start(appContext, "Connecting to VisionClaw…")
            if (!started) {
                log("Foreground service skipped: grant RECORD_AUDIO or BLUETOOTH_CONNECT for screen-lock audio")
            }
        }.onFailure { err ->
            log("Could not start foreground service: ${err.message}")
        }
        startJob?.cancel()
        startJob = scope.launch {
            bridge.health()
                .onSuccess { log("Gateway health: ${it.take(120)}") }
                .onFailure {
                    log("Gateway health FAILED: ${it.message}")
                    withContext(Dispatchers.Main) {
                        _aiRunning.value = false
                        VisionClawSessionService.stop(appContext)
                    }
                    return@launch
                }
            if (!_aiRunning.value) return@launch
            bridge.fetchGeminiTools()
                .onSuccess { tools ->
                    if (!_aiRunning.value) return@onSuccess
                    val count = tools.optJSONObject(0)
                        ?.optJSONArray("functionDeclarations")?.length() ?: 0
                    log("Tools loaded: $count")
                    geminiClient.connect(config.geminiApiKey, config.geminiModel, tools)
                }
                .onFailure {
                    log("Tools FAILED: ${it.message}")
                    withContext(Dispatchers.Main) {
                        _aiRunning.value = false
                        VisionClawSessionService.stop(appContext)
                    }
                }
        }
    }

    fun stopAi(reason: String = "user stop", stopService: Boolean = true) {
        _aiRunning.value = false
        startJob?.cancel()
        startJob = null
        audio.stop()
        geminiClient.close(reason)
        glasses.showCard("VisionClaw", "AI stopped.")
        if (stopService) {
            VisionClawSessionService.stop(appContext)
        }
        log("AI stopped ($reason)")
    }

    fun sendText(text: String) {
        if (text.isNotBlank()) geminiClient.sendText(text)
    }
}

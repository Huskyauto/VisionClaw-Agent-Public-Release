package net.agenticcorporation.visionclaw

import android.app.Activity
import android.graphics.Bitmap
import com.meta.wearable.dat.camera.Camera
import com.meta.wearable.dat.camera.addCamera
import com.meta.wearable.dat.camera.types.StreamConfiguration
import com.meta.wearable.dat.camera.types.VideoQuality
import com.meta.wearable.dat.core.Wearables
import com.meta.wearable.dat.core.selectors.AutoDeviceSelector
import com.meta.wearable.dat.core.session.DeviceSession
import com.meta.wearable.dat.core.session.DeviceSessionState
import com.meta.wearable.dat.core.types.Permission
import com.meta.wearable.dat.core.types.PermissionStatus
import com.meta.wearable.dat.core.types.RegistrationState
import com.meta.wearable.dat.display.Display
import com.meta.wearable.dat.display.addDisplay
import com.meta.wearable.dat.display.types.DisplayState
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * DAT session lifecycle. Rules that matter:
 * - register first, wait RegistrationState.REGISTERED
 * - session.start() is fire-and-forget; attach camera/display only
 *   after DeviceSessionState.STARTED, each exactly once
 * - send display content only after DisplayState.STARTED
 * - stopped session/camera/stream are terminal; create fresh ones
 * Display is optional: on non-display glasses addDisplay fails and
 * voice+camera keep working.
 */
class GlassesController(
    private val scope: CoroutineScope,
    private val onJpegFrame: (ByteArray) -> Unit,
    private val log: (String) -> Unit,
) {
    private val _registration = MutableStateFlow("unknown")
    val registration: StateFlow<String> = _registration
    private val _sessionState = MutableStateFlow("idle")
    val sessionState: StateFlow<String> = _sessionState
    private val _streamState = MutableStateFlow("stopped")
    val streamState: StateFlow<String> = _streamState
    private val _displayState = MutableStateFlow("unavailable")
    val displayState: StateFlow<String> = _displayState
    private val _preview = MutableStateFlow<Bitmap?>(null)
    val preview: StateFlow<Bitmap?> = _preview

    private var session: DeviceSession? = null
    private var camera: Camera? = null
    private var display: Display? = null
    private var displayReady = false
    private var jobs = mutableListOf<Job>()
    @Volatile private var lastFrameSentMs = 0L
    @Volatile private var lastPreviewMs = 0L

    init {
        scope.launch {
            Wearables.registrationState.collect { state ->
                _registration.value = state.name
                log("Registration: ${state.name}")
            }
        }
        scope.launch {
            Wearables.devices.collect { devices ->
                log("Devices visible: ${devices.toString().take(160)}")
            }
        }
    }

    fun register(activity: Activity) {
        log("Starting DAT registration (Meta AI app)")
        Wearables.startRegistration(activity)
    }

    fun unregister(activity: Activity) {
        Wearables.startUnregistration(activity)
    }

    suspend fun cameraPermissionGranted(): Boolean {
        var granted = false
        Wearables.checkPermissionStatus(Permission.CAMERA)
            .onSuccess { status -> granted = status == PermissionStatus.Granted }
            .onFailure { error, _ -> log("Camera permission check: ${error.description}") }
        return granted
    }

    fun connect() {
        if (session != null) { log("Session already exists; disconnect first"); return }
        if (Wearables.registrationState.value != RegistrationState.REGISTERED) {
            log("Not registered yet. Tap Register, finish in Meta AI, then Connect.")
            return
        }
        Wearables.createSession(AutoDeviceSelector()).fold(
            onSuccess = { newSession ->
                session = newSession
                jobs += scope.launch {
                    newSession.errors.collect { error ->
                        log("Session error: ${error.description}")
                    }
                }
                jobs += scope.launch {
                    newSession.state.collect { state ->
                        _sessionState.value = state.name
                        log("Session: ${state.name}")
                        when (state) {
                            DeviceSessionState.STARTED -> attachCapabilities(newSession)
                            DeviceSessionState.STOPPED -> cleanupAfterStop()
                            else -> Unit
                        }
                    }
                }
                newSession.start()
            },
            onFailure = { error, _ -> log("createSession failed: ${error.description}") },
        )
    }

    private fun attachCapabilities(activeSession: DeviceSession) {
        if (camera == null) {
            activeSession.addCamera(
                StreamConfiguration(videoQuality = VideoQuality.MEDIUM, frameRate = 7),
            ).fold(
                onSuccess = { added ->
                    camera = added
                    jobs += scope.launch {
                        added.stream.state.collect { state ->
                            _streamState.value = state.name
                            log("Stream: ${state.name}")
                        }
                    }
                    jobs += scope.launch {
                        added.stream.errorStream.collect { error ->
                            log("Stream error: ${error.description}")
                        }
                    }
                    jobs += scope.launch(Dispatchers.Default) {
                        added.stream.videoStream.collect { frame ->
                            handleFrame(frame.buffer, frame.width, frame.height,
                                frame.isCompressed)
                        }
                    }
                    added.stream.start().onFailure { error, _ ->
                        log("Stream start failed: ${error.description}")
                    }
                },
                onFailure = { error, _ -> log("addCamera failed: ${error.description}") },
            )
        }
        if (display == null) {
            activeSession.addDisplay()
                .onSuccess { added ->
                    display = added
                    jobs += scope.launch {
                        added.state.collect { state ->
                            _displayState.value = state.name
                            displayReady = state == DisplayState.STARTED
                            log("Display: ${state.name}")
                            if (displayReady) {
                                showCard("VisionClaw", "Connected. Start AI, then just talk.")
                            }
                        }
                    }
                }
                .onFailure { error, _ ->
                    _displayState.value = "unavailable"
                    log("Display unavailable (voice+camera still work): ${error.description}")
                }
        }
    }

    private suspend fun handleFrame(
        buffer: java.nio.ByteBuffer, width: Int, height: Int, compressed: Boolean,
    ) {
        if (compressed) return // we requested raw I420
        val now = System.currentTimeMillis()
        val sendToAi = now - lastFrameSentMs >= 1_000
        val updatePreview = now - lastPreviewMs >= 500
        if (!sendToAi && !updatePreview) return
        withContext(Dispatchers.Default) {
            if (sendToAi) {
                FrameConverter.i420ToJpeg(buffer, width, height)?.let { jpeg ->
                    lastFrameSentMs = now
                    onJpegFrame(jpeg)
                }
            }
            if (updatePreview) {
                FrameConverter.i420ToBitmap(buffer, width, height)?.let { bmp ->
                    lastPreviewMs = now
                    _preview.value = bmp
                }
            }
        }
    }

    fun showCard(title: String, body: String) {
        val activeDisplay = display ?: return
        if (!displayReady) return
        scope.launch {
            runCatching {
                GlassesDisplayCard.showToolResult(
                    display = activeDisplay,
                    title = title,
                    body = body,
                    onError = { msg -> log(msg) },
                ) {
                    showCard("VisionClaw", "Listening…")
                }
            }.onFailure { log("Display send failed: ${it.message}") }
        }
    }

    fun disconnect() {
        jobs.forEach { it.cancel() }
        jobs.clear()
        runCatching { camera?.stop() }
        runCatching { session?.stop() }
        cleanupAfterStop()
        _sessionState.value = "idle"
        _streamState.value = "stopped"
        _displayState.value = "unavailable"
    }

    private fun cleanupAfterStop() {
        camera = null
        display = null
        displayReady = false
        session = null
    }
}

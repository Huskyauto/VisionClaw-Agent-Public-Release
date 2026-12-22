package net.agenticcorporation.visionclaw

import android.util.Base64
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit

/**
 * Gemini Live raw WebSocket client.
 * - Enables contextWindowCompression (slidingWindow) so audio+video sessions run past 2 min.
 * - Enables sessionResumption and automatically reconnects with the latest resumption handle
 *   when Gemini sends goAway or closes an active session unexpectedly.
 */
class GeminiLiveClient(
    private val scope: CoroutineScope,
    private val bridge: VisionClawBridge,
    private val listener: Listener,
) {
    interface Listener {
        fun onStatus(message: String)
        fun onSetupComplete()
        fun onAudioOut(pcm24k: ByteArray)
        fun onTranscript(who: String, text: String)
        fun onToolCall(name: String)
        fun onToolResult(name: String, ok: Boolean, summary: String)
        fun onInterrupted()
        fun onClosed(reason: String)
    }

    private val client = OkHttpClient.Builder()
        .pingInterval(20, TimeUnit.SECONDS)
        .readTimeout(0, TimeUnit.MILLISECONDS)
        .build()

    @Volatile private var socket: WebSocket? = null
    @Volatile var isSetupComplete: Boolean = false
        private set

    @Volatile private var activeDesired: Boolean = false
    @Volatile private var lastApiKey: String = ""
    @Volatile private var lastModel: String = ""
    @Volatile private var lastTools: JSONArray = JSONArray()
    @Volatile private var resumptionHandle: String? = null
    @Volatile private var reconnecting: Boolean = false
    private val inFlightToolCalls = ConcurrentHashMap<String, Job>()

    fun connect(apiKey: String, model: String, tools: JSONArray) {
        lastApiKey = apiKey.trim()
        lastModel = model
        lastTools = tools
        resumptionHandle = null
        activeDesired = true
        reconnecting = false
        openSocket(resumeHandle = null)
    }

    private fun openSocket(resumeHandle: String?) {
        socket?.close(1000, "reconnect")
        socket = null
        isSetupComplete = false

        val url = "wss://generativelanguage.googleapis.com/ws/" +
            "google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent" +
            "?key=" + lastApiKey

        val resumptionObj = JSONObject()
        if (!resumeHandle.isNullOrBlank()) {
            resumptionObj.put("handle", resumeHandle)
        }

        val setup = JSONObject().put(
            "setup",
            JSONObject()
                .put("model", lastModel)
                .put(
                    "generationConfig",
                    JSONObject().put("responseModalities", JSONArray().put("AUDIO")),
                )
                .put(
                    "systemInstruction",
                    JSONObject().put(
                        "parts",
                        JSONArray().put(
                            JSONObject().put(
                                "text",
                                "You are VisionClaw, Bob's hands-free assistant through " +
                                    "Meta glasses. You can see periodic camera frames and " +
                                    "hear the user. Use the provided tools for real actions: " +
                                    "search, memory, stocks, tasks, messages. Be brief, " +
                                    "speak naturally, confirm before anything irreversible. " +
                                    "Never invent tool results; if a tool fails, say so.",
                            ),
                        ),
                    ),
                )
                .put("tools", lastTools)
                .put("contextWindowCompression", JSONObject().put("slidingWindow", JSONObject()))
                .put("sessionResumption", resumptionObj)
                .put("inputAudioTranscription", JSONObject())
                .put("outputAudioTranscription", JSONObject()),
        )

        listener.onStatus(
            if (resumeHandle != null) "Resuming Gemini Live ($lastModel)…"
            else "Connecting to Gemini Live ($lastModel)",
        )

        val wsRef = client.newWebSocket(
            Request.Builder().url(url).build(),
            object : WebSocketListener() {
                override fun onOpen(webSocket: WebSocket, response: Response) {
                    if (socket !== webSocket) return
                    val sent = webSocket.send(setup.toString())
                    listener.onStatus(
                        if (sent) "Gemini socket open, setup sent"
                        else "Gemini socket open, setup send failed",
                    )
                }

                override fun onMessage(webSocket: WebSocket, text: String) {
                    if (socket !== webSocket) return
                    handleServerMessage(text)
                }

                override fun onMessage(webSocket: WebSocket, bytes: ByteString) {
                    if (socket !== webSocket) return
                    handleServerMessage(bytes.utf8())
                }

                override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                    if (socket !== webSocket) return
                    isSetupComplete = false
                    val safeMessage = (t.message ?: "connection error")
                        .replace(Regex("([?&]key=)[^&\\s]+", RegexOption.IGNORE_CASE), "$1[REDACTED]")
                    val reason = "Gemini socket failed: $safeMessage" +
                        (response?.let { " HTTP ${it.code}" } ?: "")
                    if (activeDesired && !resumptionHandle.isNullOrBlank() && !reconnecting) {
                        scheduleReconnect(reason)
                    } else {
                        activeDesired = false
                        listener.onClosed(reason)
                    }
                }

                override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
                    if (socket !== webSocket) return
                    isSetupComplete = false
                    if (activeDesired && !resumptionHandle.isNullOrBlank() && !reconnecting) {
                        scheduleReconnect("Gemini closed $code $reason")
                    } else {
                        activeDesired = false
                        listener.onClosed("Gemini closed $code $reason")
                    }
                }
            },
        )
        socket = wsRef
    }

    private fun scheduleReconnect(cause: String) {
        reconnecting = true
        listener.onStatus("$cause — reconnecting with session handle…")
        scope.launch(Dispatchers.IO) {
            delay(500)
            reconnecting = false
            if (activeDesired) openSocket(resumeHandle = resumptionHandle)
        }
    }

    fun sendAudio(pcm16k: ByteArray) {
        if (!isSetupComplete) return
        send(
            JSONObject().put(
                "realtimeInput",
                JSONObject().put(
                    "audio",
                    JSONObject()
                        .put("data", Base64.encodeToString(pcm16k, Base64.NO_WRAP))
                        .put("mimeType", "audio/pcm;rate=16000"),
                ),
            ),
        )
    }

    fun sendJpeg(jpeg: ByteArray) {
        if (!isSetupComplete) return
        send(
            JSONObject().put(
                "realtimeInput",
                JSONObject().put(
                    "video",
                    JSONObject()
                        .put("data", Base64.encodeToString(jpeg, Base64.NO_WRAP))
                        .put("mimeType", "image/jpeg"),
                ),
            ),
        )
    }

    fun sendText(text: String) {
        if (!isSetupComplete) return
        send(JSONObject().put("realtimeInput", JSONObject().put("text", text)))
    }

    fun close(reason: String) {
        activeDesired = false
        reconnecting = false
        isSetupComplete = false
        resumptionHandle = null
        inFlightToolCalls.values.forEach { it.cancel() }
        inFlightToolCalls.clear()
        socket?.close(1000, reason)
        socket = null
    }

    private fun send(json: JSONObject): Boolean {
        return socket?.send(json.toString()) == true
    }

    private fun handleServerMessage(text: String) {
        val msg = runCatching { JSONObject(text) }.getOrNull() ?: return
        when {
            msg.has("setupComplete") -> {
                isSetupComplete = true
                listener.onSetupComplete()
            }
            msg.has("sessionResumptionUpdate") -> {
                val upd = msg.optJSONObject("sessionResumptionUpdate")
                val resumable = upd?.optBoolean("resumable", false) == true
                val handle = upd?.optString("newHandle")?.takeIf { it.isNotBlank() }
                if (resumable && handle != null) resumptionHandle = handle
            }
            msg.has("goAway") -> {
                val timeLeft = msg.optJSONObject("goAway")?.optString("timeLeft") ?: ""
                if (activeDesired && !resumptionHandle.isNullOrBlank() && !reconnecting) {
                    scheduleReconnect("Gemini goAway ($timeLeft)")
                } else {
                    listener.onStatus("Gemini goAway ($timeLeft)")
                }
            }
            msg.has("toolCall") -> handleToolCall(msg.getJSONObject("toolCall"))
            msg.has("toolCallCancellation") -> handleToolCallCancellation(msg.getJSONObject("toolCallCancellation"))
            msg.has("serverContent") -> handleServerContent(msg.getJSONObject("serverContent"))
            msg.has("error") -> listener.onStatus("Gemini error: ${msg.get("error")}")
            else -> listener.onStatus("Gemini message: ${text.take(160)}")
        }
    }

    private fun handleToolCallCancellation(cancellation: JSONObject) {
        val ids = cancellation.optJSONArray("ids") ?: return
        val cancelled = mutableListOf<String>()
        for (i in 0 until ids.length()) {
            val id = ids.optString(i)
            if (id.isNotBlank()) {
                inFlightToolCalls.remove(id)?.cancel()
                cancelled.add(id)
            }
        }
        if (cancelled.isNotEmpty()) {
            listener.onStatus("Cancelled tool call(s): ${cancelled.joinToString(",")}")
        }
    }

    private fun handleServerContent(content: JSONObject) {
        if (content.optBoolean("interrupted")) listener.onInterrupted()
        content.optJSONObject("inputTranscription")?.optString("text")
            ?.takeIf { it.isNotBlank() }
            ?.let { listener.onTranscript("You", it) }
        content.optJSONObject("outputTranscription")?.optString("text")
            ?.takeIf { it.isNotBlank() }
            ?.let { listener.onTranscript("VisionClaw", it) }
        val parts = content.optJSONObject("modelTurn")?.optJSONArray("parts") ?: return
        for (i in 0 until parts.length()) {
            val part = parts.optJSONObject(i) ?: continue
            part.optJSONObject("inlineData")?.let { data ->
                val mime = data.optString("mimeType")
                if (mime.startsWith("audio/pcm")) {
                    val bytes = Base64.decode(data.optString("data"), Base64.DEFAULT)
                    if (bytes.isNotEmpty()) listener.onAudioOut(bytes)
                }
            }
            part.optString("text").takeIf { it.isNotBlank() }
                ?.let { listener.onTranscript("VisionClaw", it) }
        }
    }

    private fun handleToolCall(toolCall: JSONObject) {
        val calls = toolCall.optJSONArray("functionCalls") ?: return
        for (i in 0 until calls.length()) {
            val call = calls.optJSONObject(i) ?: continue
            val id = call.optString("id").takeIf { it.isNotBlank() }
            val name = call.optString("name")
            val args = call.optJSONObject("args") ?: JSONObject()
            if (name.isBlank()) continue
            listener.onToolCall(name)
            val job = scope.launch(Dispatchers.IO) {
                try {
                    val result = bridge.execute(name, args)
                    listener.onToolResult(
                        name,
                        result.ok,
                        (result.resultJson ?: result.error ?: "").take(280),
                    )
                    val sent = send(bridge.geminiToolResponseMessage(id, result))
                    if (!sent) {
                        listener.onStatus("Failed to send toolResponse for $name (socket closed)")
                    }
                } catch (e: CancellationException) {
                    throw e
                } finally {
                    if (id != null) inFlightToolCalls.remove(id)
                }
            }
            if (id != null) inFlightToolCalls[id] = job
        }
    }
}

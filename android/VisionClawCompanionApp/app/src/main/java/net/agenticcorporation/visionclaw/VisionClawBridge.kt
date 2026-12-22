package net.agenticcorporation.visionclaw

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL

/**
 * VisionClaw glasses gateway bridge. v2 fixes vs v1:
 *  - health() needs no auth and no key (server contract: GET /health is open).
 *    v1 sent a Bearer header and failed requireValid() before a key was set.
 *  - fetchGeminiToolsJson() converts the server catalog to Gemini Live shape.
 *    The catalog is OpenAI-shaped ({count, tools:[{type:function,function:{...}}]});
 *    handing it to Gemini verbatim does NOT work. Gemini wants
 *    [{functionDeclarations:[{name,description,parameters}]}].
 *  - geminiToolResponseMessage() builds the real Live wire shape:
 *    {toolResponse:{functionResponses:[{id,name,response:{result}}]}}
 *  - CancellationException is rethrown, not swallowed as a tool failure.
 *  - Error objects ({error:{message:...}}) are parsed, not blanked.
 *
 * Contract: GET /v1/glasses/health (no auth)
 *           GET /v1/glasses/tools  (Bearer chat-scope vc_glasses_ key)
 *           POST /v1/glasses/execute {name, arguments} -> {ok,tool,durationMs,result}
 */
class VisionClawBridge(private val config: VisionClawConfig) {

    data class ToolResult(
        val ok: Boolean,
        val tool: String,
        val durationMs: Long?,
        val resultJson: String?,
        val rawJson: String,
        val error: String?,
        val httpStatus: Int,
    )

    suspend fun health(): Result<String> =
        getWithOneRetry("/v1/glasses/health", auth = config.glassesKey.isNotBlank())

    suspend fun fetchToolsJson(): Result<String> = getWithOneRetry("/v1/glasses/tools", auth = true)

    /** Gemini Live setup "tools" array, converted from the server catalog. */
    suspend fun fetchGeminiTools(): Result<JSONArray> =
        fetchToolsJson().mapCatching { catalog -> GeminiToolConverter.convertCatalog(catalog) }

    /** Never auto-retried: create_memory etc. are not idempotent. */
    suspend fun execute(name: String, arguments: JSONObject): ToolResult {
        require(name.isNotBlank()) { "Tool name is blank" }
        val body = JSONObject().put("name", name).put("arguments", arguments).toString()
        return withContext(Dispatchers.IO) {
            try {
                val (status, text) = request("POST", "/v1/glasses/execute", body, EXECUTE_READ_TIMEOUT_MS, auth = true)
                parseExecuteResponse(name, status, text)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                ToolResult(false, name, null, null, "", e.message ?: e.javaClass.simpleName, -1)
            }
        }
    }

    /** Full Gemini Live toolResponse message. id must echo toolCall.functionCalls[].id. */
    fun geminiToolResponseMessage(callId: String?, result: ToolResult): JSONObject {
        val response = if (result.ok) {
            val parsed: Any = result.resultJson?.let { raw ->
                runCatching { JSONObject(raw) }.getOrElse {
                    runCatching { JSONArray(raw) }.getOrElse { raw }
                }
            } ?: JSONObject.NULL
            JSONObject().put("result", parsed)
        } else {
            JSONObject().put("error", result.error ?: "VisionClaw tool ${result.tool} failed (${result.httpStatus})")
        }
        val fn = JSONObject().put("name", result.tool).put("response", response)
        if (!callId.isNullOrBlank()) fn.put("id", callId)
        return JSONObject().put(
            "toolResponse",
            JSONObject().put("functionResponses", JSONArray().put(fn)),
        )
    }

    private fun parseExecuteResponse(tool: String, status: Int, text: String): ToolResult {
        val json = runCatching { JSONObject(text) }.getOrNull()
            ?: return ToolResult(false, tool, null, null, text,
                "Non-JSON response: ${text.take(200)}", status)
        val ok = status in 200..299 && json.optBoolean("ok", false)
        val errorText: String? = if (ok) null else when (val e = json.opt("error")) {
            is JSONObject -> e.optString("message").ifBlank { e.toString() }
            is String -> e.ifBlank { "HTTP $status" }
            null -> json.optString("message").ifBlank { "HTTP $status" }
            else -> e.toString()
        }
        return ToolResult(
            ok = ok,
            tool = json.optString("tool", tool),
            durationMs = if (json.has("durationMs") && !json.isNull("durationMs")) json.optLong("durationMs") else null,
            resultJson = if (json.has("result") && !json.isNull("result")) json.get("result").toString() else null,
            rawJson = text,
            error = errorText,
            httpStatus = status,
        )
    }

    private suspend fun getWithOneRetry(path: String, auth: Boolean): Result<String> =
        withContext(Dispatchers.IO) {
            var lastError: Exception? = null
            repeat(2) {
                try {
                    val (status, text) = request("GET", path, null, GET_READ_TIMEOUT_MS, auth)
                    if (status in 200..299) return@withContext Result.success(text)
                    return@withContext Result.failure(
                        IOException("GET $path failed: HTTP $status ${text.take(200)}"))
                } catch (e: CancellationException) {
                    throw e
                } catch (e: IllegalArgumentException) {
                    // Configuration/URL validation errors are permanent; fail cleanly without retrying.
                    return@withContext Result.failure(e)
                } catch (e: IOException) {
                    lastError = e
                }
            }
            Result.failure(lastError ?: IOException("GET $path failed"))
        }

    private fun request(method: String, path: String, body: String?,
                        readTimeoutMs: Int, auth: Boolean): Pair<Int, String> {
        if (auth) config.requireValid() else config.requireValidBaseUrl()
        val url = URL(config.baseUrl.trimEnd('/') + path)
        val connection = (url.openConnection() as HttpURLConnection).apply {
            requestMethod = method
            connectTimeout = CONNECT_TIMEOUT_MS
            readTimeout = readTimeoutMs
            setRequestProperty("Accept", "application/json")
            setRequestProperty("User-Agent", "VisionClawCompanion/2.0 Android")
            if (auth) setRequestProperty("Authorization", "Bearer ${config.glassesKey}")
            if (body != null) {
                doOutput = true
                setRequestProperty("Content-Type", "application/json")
            }
        }
        try {
            if (body != null) connection.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
            val status = connection.responseCode
            val stream = if (status in 200..299) connection.inputStream else connection.errorStream
            val text = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() } ?: ""
            return status to text
        } finally {
            connection.disconnect()
        }
    }

    private companion object {
        const val CONNECT_TIMEOUT_MS = 15_000
        const val GET_READ_TIMEOUT_MS = 30_000
        const val EXECUTE_READ_TIMEOUT_MS = 120_000
    }
}

/** OpenAI-shaped catalog -> Gemini Live functionDeclarations. Pure, unit-testable. */
object GeminiToolConverter {
    private val DROP_KEYS = setOf(
        "additionalProperties", "\$schema", "\$id", "examples", "default",
        "exclusiveMinimum", "exclusiveMaximum", "patternProperties",
    )

    fun convertCatalog(catalogJson: String): JSONArray {
        val root = JSONObject(catalogJson)
        val tools: JSONArray = when {
            root.has("data") -> root.getJSONArray("data")
            root.has("tools") -> root.getJSONArray("tools")
            root.has("functionDeclarations") -> return JSONArray().put(root)
            else -> throw IllegalArgumentException(
                "Catalog has no data/tools array; keys=${root.keys().asSequence().toList()}")
        }
        val declarations = JSONArray()
        for (i in 0 until tools.length()) {
            val entry = tools.getJSONObject(i)
            val fn = entry.optJSONObject("function") ?: entry
            val name = fn.optString("name")
            if (name.isBlank()) continue
            val decl = JSONObject()
                .put("name", name)
                .put("description", fn.optString("description", name))
            val params = fn.optJSONObject("parameters")
                ?: fn.optJSONObject("parametersJsonSchema")
                ?: fn.optJSONObject("input_schema")
            decl.put("parameters", sanitizeSchema(params) ?: emptyObjectSchema())
            declarations.put(decl)
        }
        require(declarations.length() > 0) { "Catalog contained zero named tools" }
        return JSONArray().put(JSONObject().put("functionDeclarations", declarations))
    }

    private fun emptyObjectSchema(): JSONObject =
        JSONObject().put("type", "OBJECT").put("properties", JSONObject())

    /** Sanitize a JSON-Schema `properties` map without mutating the map into a schema object. */
    private fun sanitizePropertiesMap(props: JSONObject): JSONObject {
        val out = JSONObject()
        val keys = props.keys()
        while (keys.hasNext()) {
            val propName = keys.next()
            val propSchema = props.optJSONObject(propName) ?: continue
            sanitizeSchema(propSchema)?.let { out.put(propName, it) }
        }
        return out
    }

    /** Gemini Schema: type enum is uppercase; unsupported JSON-Schema keys are dropped. */
    fun sanitizeSchema(schema: JSONObject?): JSONObject? {
        if (schema == null) return null
        val out = JSONObject()
        val keys = schema.keys()
        while (keys.hasNext()) {
            val key = keys.next()
            if (key in DROP_KEYS) continue
            val value = schema.get(key)
            out.put(key, when {
                key == "type" && value is String -> value.uppercase()
                key == "type" && value is JSONArray -> {
                    // ["string","null"] -> STRING + nullable
                    val first = (0 until value.length())
                        .map { value.optString(it) }.firstOrNull { it != "null" } ?: "string"
                    if ((0 until value.length()).any { value.optString(it) == "null" }) {
                        out.put("nullable", true)
                    }
                    first.uppercase()
                }
                key == "properties" && value is JSONObject -> sanitizePropertiesMap(value)
                value is JSONObject -> sanitizeSchema(value)
                value is JSONArray -> sanitizeArray(value)
                else -> value
            })
        }
        if (!out.has("type")) out.put("type", "OBJECT")
        if (out.optString("type") == "OBJECT") {
            val props = out.optJSONObject("properties") ?: JSONObject().also { out.put("properties", it) }
            val req = out.optJSONArray("required")
            if (req != null) {
                val filtered = JSONArray()
                for (i in 0 until req.length()) {
                    val name = req.optString(i)
                    if (name.isNotBlank() && props.has(name)) filtered.put(name)
                }
                if (filtered.length() > 0) out.put("required", filtered) else out.remove("required")
            }
        }
        return out
    }

    private fun sanitizeArray(arr: JSONArray): JSONArray {
        val out = JSONArray()
        for (i in 0 until arr.length()) {
            val v = arr.get(i)
            out.put(when (v) {
                is JSONObject -> sanitizeSchema(v)
                is JSONArray -> sanitizeArray(v)
                else -> v
            })
        }
        return out
    }
}

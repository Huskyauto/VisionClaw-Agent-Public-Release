package net.agenticcorporation.visionclaw

import android.content.Context

/**
 * Runtime config. v2 fix: prefs file renamed. v1 used "visionclaw_settings",
 * the same file upstream SettingsManager owns, so upstream and companion
 * values could overwrite each other. Old values are migrated once, read-only.
 */
class VisionClawConfig(context: Context) {
    private val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    init {
        if (!prefs.contains(KEY_BASE_URL)) {
            val old = context.getSharedPreferences(OLD_PREFS, Context.MODE_PRIVATE)
            val oldUrl = old.getString("gateway_base_url", null)
            if (!oldUrl.isNullOrBlank() && !oldUrl.contains("visionagents.app")) {
                prefs.edit().putString(KEY_BASE_URL, oldUrl).apply()
            }
        }
    }

    var baseUrl: String
        get() = prefs.getString(KEY_BASE_URL, DEFAULT_BASE_URL) ?: DEFAULT_BASE_URL
        set(value) = prefs.edit().putString(KEY_BASE_URL, value.trim().trimEnd('/')).apply()

    /** Chat-scope vc_glasses_ key only. Never an admin-scope key. */
    var glassesKey: String
        get() = prefs.getString(KEY_GLASSES_KEY, "") ?: ""
        set(value) = prefs.edit().putString(KEY_GLASSES_KEY, value.trim()).apply()

    var geminiApiKey: String
        get() = prefs.getString(KEY_GEMINI_KEY, "") ?: ""
        set(value) = prefs.edit().putString(KEY_GEMINI_KEY, value.trim()).apply()

    var geminiModel: String
        get() = prefs.getString(KEY_GEMINI_MODEL, DEFAULT_GEMINI_MODEL) ?: DEFAULT_GEMINI_MODEL
        set(value) = prefs.edit().putString(KEY_GEMINI_MODEL, value.trim()).apply()

    fun requireValidBaseUrl() {
        val url = baseUrl.trim()
        val isLocalDev = url.startsWith("http://localhost") ||
            url.startsWith("http://127.0.0.1") || url.startsWith("http://10.0.2.2")
        require(url.startsWith("https://") || isLocalDev) {
            "VisionClaw base URL must be https, got: $url"
        }
    }

    fun requireValid() {
        require(glassesKey.isNotBlank()) { "VisionClaw glasses key is not set" }
        require(!glassesKey.contains("REPLACE")) { "VisionClaw glasses key is still a placeholder" }
        requireValidBaseUrl()
    }

    private companion object {
        const val PREFS = "visionclaw_companion_settings"
        const val OLD_PREFS = "visionclaw_settings"
        const val KEY_BASE_URL = "gateway_base_url"
        const val KEY_GLASSES_KEY = "glasses_key"
        const val KEY_GEMINI_KEY = "gemini_api_key"
        const val KEY_GEMINI_MODEL = "gemini_model"
        const val DEFAULT_BASE_URL = "https://agenticcorporation.net"
        const val DEFAULT_GEMINI_MODEL =
            "models/gemini-2.5-flash-native-audio-preview-12-2025"
    }
}

package com.pico.companion.intelligence

/**
 * Honest compatibility report for Chrome built-in AI APIs (Gemini Nano / Prompt API).
 *
 * Verified fact from official Chrome for Developers documentation:
 *  - Chrome's built-in AI web APIs (`LanguageModel`, `Summarizer`, `Writer`, `Rewriter`)
 *    are NOT supported inside Android WebView.
 *  - On Android, native on-device Gemini Nano access requires Google's ML Kit GenAI Prompt API
 *    (`com.google.mlkit:genai-prompt`) and system-level AICore on high-end compliant hardware.
 *
 * PICO does NOT depend on Chrome AI and does NOT attempt unsupported workarounds.
 */
object ChromeAiStatus {
    const val SUPPORTED_IN_ANDROID_WEBVIEW: Boolean = false
    const val NATIVE_ALTERNATIVE: String = "ML Kit GenAI Prompt API (AICore-capable Android devices only)"
    const val SUMMARY: String =
        "Chrome built-in AI web APIs (Prompt API / Gemini Nano) are not supported inside Android WebView. Use the PICO desktop Chrome web companion to test optional browser AI, or keep using PICO offline intelligence and free-tier proxy."
}

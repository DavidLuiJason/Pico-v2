package com.pico.companion.intelligence

import com.pico.companion.core.ProposedAction
import com.pico.companion.learning.LearningEngine

/**
 * Local-first natural-language intent classification and entity extraction engine.
 * Handles everyday smartphone paraphrases offline with zero network dependency.
 */
class OfflineIntelligenceEngine(private val learningEngine: LearningEngine) {

    suspend fun classify(rawInput: String): ProposedAction? {
        val text = learningEngine.normalize(rawInput)
        if (text.isBlank()) return null

        // Flashlight
        if (Regex("\\b(flashlight|torch|light)\\b").containsMatchIn(text)) {
            val enable = !Regex("\\b(off|stop|disable|shut|close)\\b").containsMatchIn(text)
            return ProposedAction(
                actionId = "flashlight_toggle",
                arguments = mapOf("enabled" to enable.toString()),
                userFacingSummary = if (enable) "Turn on the flashlight" else "Turn off the flashlight"
            )
        }

        // Volume paraphrases ("turn the sound up", "make it louder", "I can barely hear anything")
        val wantsMute = Regex("\\b(mute|silence the phone|no sound)\\b").containsMatchIn(text)
        val wantsDown = Regex("\\b(down|lower|quieter|softer|decrease|too loud|reduce)\\b").containsMatchIn(text)
        val wantsUp = Regex("\\b(up|raise|louder|increase|boost|barely hear|cannot hear|can t hear|hard to hear)\\b").containsMatchIn(text)
        if (wantsMute || Regex("\\b(volume|sound|audio|speaker|louder|quieter|barely hear|too loud)\\b").containsMatchIn(text)) {
            val direction = when {
                wantsMute -> "mute"
                wantsDown -> "down"
                wantsUp -> "up"
                else -> "up"
            }
            return ProposedAction(
                actionId = "volume_adjust",
                arguments = mapOf("direction" to direction, "stream" to "media"),
                userFacingSummary = "Turn the volume $direction"
            )
        }

        // Brightness paraphrases
        if (Regex("\\b(brightness|too dim|too dark|too bright|brighter|dimmer)\\b").containsMatchIn(text)) {
            val dir = if (Regex("\\b(dimmer|too bright|lower|down)\\b").containsMatchIn(text)) "down" else "up"
            return ProposedAction(
                actionId = "brightness_adjust",
                arguments = mapOf("direction" to dir),
                userFacingSummary = "Adjust screen brightness $dir"
            )
        }

        // Alarm & timer
        if (Regex("\\b(alarm|wake me up|timer)\\b").containsMatchIn(text)) {
            val timeMatch = Regex("\\b(\\d{1,2})(?::(\\d{2}))?\\s*(am|pm)?\\b").find(text)
            val hour = when {
                timeMatch != null -> {
                    var h = timeMatch.groupValues[1].toIntOrNull() ?: 7
                    val ampm = timeMatch.groupValues[3]
                    if (ampm == "pm" && h < 12) h += 12
                    if (ampm == "am" && h == 12) h = 0
                    h.coerceIn(0, 23)
                }
                text.contains("morning") -> 7
                text.contains("evening") || text.contains("tonight") -> 19
                else -> 7
            }
            val minute = timeMatch?.groupValues?.get(2)?.toIntOrNull()?.coerceIn(0, 59) ?: 0
            return ProposedAction(
                actionId = "set_alarm",
                arguments = mapOf("hour" to hour.toString(), "minute" to minute.toString(), "label" to "PICO Alarm"),
                userFacingSummary = "Set an alarm for %02d:%02d".format(hour, minute)
            )
        }

        // Battery
        if (Regex("\\b(battery|charge|charging)\\b").containsMatchIn(text)) {
            return ProposedAction(actionId = "battery_info", userFacingSummary = "Check battery level")
        }

        // Call / Dial paraphrases
        Regex("^(?:call|dial|ring|phone|speak to|talk to|i want to speak to|i want to call)\\s+(.+)$").find(text)?.let { match ->
            val target = match.groupValues[1].trim()
            return ProposedAction(
                actionId = "lookup_contact",
                arguments = mapOf("query" to target, "intent" to "dial"),
                userFacingSummary = "Find contact $target and open the dialer"
            )
        }

        // Open app
        Regex("^(?:open|launch|start|go to)\\s+(.+)$").find(text)?.let { match ->
            val appName = match.groupValues[1].trim()
            return ProposedAction(
                actionId = "open_app",
                arguments = mapOf("appName" to appName),
                userFacingSummary = "Open $appName"
            )
        }

        // Connectivity settings
        if (Regex("\\b(wifi|wi fi|mobile data|cellular|bluetooth)\\b").containsMatchIn(text)) {
            val panel = when {
                text.contains("bluetooth") -> "bluetooth"
                text.contains("data") || text.contains("cellular") -> "internet"
                else -> "wifi"
            }
            return ProposedAction(
                actionId = "open_connectivity_settings",
                arguments = mapOf("panel" to panel),
                userFacingSummary = "Open $panel settings"
            )
        }

        // Search files / photos / downloads (extracts extra keywords like "christmas")
        Regex("\\b(find|search|show|open|locate)\\b.*\\b(pictures|photos|images|videos|documents|files|downloads|downloaded)\\b").find(text)?.let {
            val category = when {
                Regex("\\b(pictures|photos|images)\\b").containsMatchIn(text) -> "images"
                Regex("\\b(videos|clips)\\b").containsMatchIn(text) -> "videos"
                Regex("\\b(documents|pdf)\\b").containsMatchIn(text) -> "documents"
                text.contains("download") -> "downloads"
                else -> "all"
            }
            val keyword = text
                .replace(Regex("\\b(find|search|show|open|locate|my|the|from|in|pictures|photos|images|videos|documents|files|downloads|downloaded)\\b"), " ")
                .replace(Regex("\\s+"), " ")
                .trim()
            return ProposedAction(
                actionId = "search_local_files",
                arguments = mapOf("query" to keyword, "category" to category),
                userFacingSummary = if (keyword.isNotBlank()) "Search $category for $keyword" else "Search your $category"
            )
        }

        // Screen understanding paraphrases
        if (Regex("\\b(read this page|read screen|what is on my screen|explain my screen|describe screen|what am i looking at|do not understand what i am looking at|don t understand what i m looking at)\\b").containsMatchIn(text)) {
            return ProposedAction(
                actionId = "read_screen_text",
                userFacingSummary = "Read and help explain what is on your screen"
            )
        }

        // Safe arithmetic expression
        val calcText = text.replace(Regex("^(calculate|what is|how much is|compute|math)\\s+"), "")
            .replace("plus", "+")
            .replace("minus", "-")
            .replace("times", "*")
            .replace("divided by", "/")
            .trim()
        if (Regex("^[0-9.+\\-*/()\\s]+$").matches(calcText) && Regex("[+\\-*/]").containsMatchIn(calcText)) {
            return ProposedAction(
                actionId = "calculate",
                arguments = mapOf("expression" to calcText),
                userFacingSummary = "Calculate $calcText"
            )
        }

        // Check message read-aloud playback controls first (fast spoken commands)
        if (Regex("\\b(read that again|repeat message|say that again|repeat that)\\b").containsMatchIn(text)) {
            return ProposedAction("message_read_aloud_control", mapOf("command" to "repeat"), "Repeat the last read message")
        }
        if (Regex("\\b(stop reading|be quiet|silence reading)\\b").containsMatchIn(text)) {
            return ProposedAction("message_read_aloud_control", mapOf("command" to "stop"), "Stop reading messages aloud")
        }
        if (Regex("\\b(skip this message|skip message|skip that)\\b").containsMatchIn(text)) {
            return ProposedAction("message_read_aloud_control", mapOf("command" to "skip"), "Skip current message")
        }
        if (Regex("\\b(who sent it|who sent that|who was that from)\\b").containsMatchIn(text)) {
            return ProposedAction("message_read_aloud_control", mapOf("command" to "who"), "Identify the last message sender")
        }
        if (Regex("\\b(read the next message|next message)\\b").containsMatchIn(text)) {
            return ProposedAction("message_read_aloud_control", mapOf("command" to "next"), "Read the next queued message")
        }

        // Background message awareness & voice settings through chat
        if (Regex("\\b(read all (?:my )?incoming messages(?: aloud)?|turn on message read[- ]?aloud|enable message read[- ]?aloud)\\b").containsMatchIn(text)) {
            return ProposedAction("configure_message_awareness", mapOf("mode" to "read_all", "detail" to "full"), "Enable reading all incoming messages aloud")
        }
        if (Regex("\\b(announce incoming messages|announce sender only|sender only)\\b").containsMatchIn(text)) {
            return ProposedAction("configure_message_awareness", mapOf("mode" to "announce", "detail" to "sender_only"), "Announce incoming message senders only")
        }
        if (Regex("\\b(disable read[- ]?aloud|turn off read[- ]?aloud|stop reading incoming messages|message awareness off)\\b").containsMatchIn(text)) {
            return ProposedAction("configure_message_awareness", mapOf("mode" to "off"), "Disable background message awareness")
        }
        if (Regex("\\b(disable background listening|stop background listening|turn off wake word)\\b").containsMatchIn(text)) {
            return ProposedAction("configure_voice_settings", mapOf("command" to "disable_wake_word"), "Disable background wake-word listening")
        }
        if (Regex("\\b(show (?:my )?(?:current )?voice settings|what are my voice settings|my voice preferences)\\b").containsMatchIn(text)) {
            return ProposedAction("configure_voice_settings", mapOf("command" to "show"), "Show current voice settings")
        }
        Regex("\\b(?:speech speed|reading speed|speaking speed|voice speed)\\s*(?:to)?\\s*(\\d+(?:\\.\\d+)?)\\b", RegexOption.IGNORE_CASE).find(rawInput)?.let { m ->
            return ProposedAction("configure_voice_settings", mapOf("command" to "rate", "value" to m.groupValues[1]), "Change speech speed to ${m.groupValues[1]}")
        }

        // Transaction / airtime verification intelligence
        if (Regex("\\b(did i receive|have i received|was .* received|verify .* airtime|verify .* transaction|confirm .* airtime|check .* airtime|airtime confirmation)\\b").containsMatchIn(text)) {
            val topic = when {
                text.contains("airtime") || text.contains("credit") || text.contains("top up") || text.contains("topup") -> "airtime"
                text.contains("payment") -> "payment"
                text.contains("delivery") -> "delivery"
                else -> "transaction"
            }
            return ProposedAction("verify_transaction", mapOf("topic" to topic), "Verify $topic confirmation in local messages")
        }

        // Message search & intelligence
        if (Regex("\\b(message|messages|sms|text|texts)\\b").containsMatchIn(text) &&
            Regex("\\b(find|search|show|most recent|latest|last|check|did .* send|received today|containing|about|from|unread)\\b").containsMatchIn(text)
        ) {
            return ProposedAction("search_messages", mapOf("query" to rawInput), "Search local messages")
        }

        // Phone settings explanation & navigation
        if (Regex("\\b(what does|explain)\\b.*\\b(setting|bluetooth|wifi|wi fi|notification|accessibility|brightness|ringtone|text size|font size|mobile data)\\b").containsMatchIn(text)) {
            val spec = com.pico.companion.settings.PhoneSettingsIntelligence.matchNaturalLanguage(text)
            if (spec != null) {
                return ProposedAction("explain_device_setting", mapOf("settingId" to spec.id), "Explain ${spec.title} setting")
            }
        }
        if (Regex("\\b(text size|font size|bigger text|larger text|display settings|sound settings|ringtone|notification settings|disable notifications|accessibility settings|permission settings|security settings|turn on bluetooth|turn off bluetooth|open bluetooth)\\b").containsMatchIn(text)) {
            val spec = com.pico.companion.settings.PhoneSettingsIntelligence.matchNaturalLanguage(text)
            if (spec != null) {
                return ProposedAction("open_device_setting", mapOf("settingId" to spec.id), "Open ${spec.title} settings")
            }
        }

        // Check promoted learned concepts
        val learned = learningEngine.findLearnedIntent(rawInput)
        if (learned != null) {
            return ProposedAction(
                actionId = learned.canonicalIntent,
                userFacingSummary = "Run learned command"
            )
        }

        return null
    }
}

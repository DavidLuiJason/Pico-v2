package com.pico.companion.core

import kotlinx.serialization.Serializable

enum class RiskLevel { LOW, NORMAL, ELEVATED, HIGH, CRITICAL }

enum class ExecutionLifecycleState {
    REQUESTED,
    APPROVED,
    STARTED,
    COMPLETED,
    FAILED,
    UNVERIFIED
}

enum class ExecutionOutcome {
    SUCCESS,
    NEEDS_CONFIRMATION,
    BLOCKED_CRITICAL,
    PERMISSION_REQUIRED,
    RESTRICTED_BY_OS,
    FAILED
}

@Serializable
data class ActionDefinition(
    val id: String,
    val capabilityName: String,
    val description: String,
    val riskLevel: RiskLevel,
    val requiresPermission: String? = null,
    val supportedOffline: Boolean = true,
    val parameters: Map<String, String> = emptyMap(),
    val expectedResult: String = "",
    val verificationProcedure: String = ""
)

@Serializable
data class ProposedAction(
    val actionId: String,
    val arguments: Map<String, String> = emptyMap(),
    val userFacingSummary: String
)

data class ExecutionResult(
    val outcome: ExecutionOutcome,
    val lifecycleState: ExecutionLifecycleState,
    val userMessage: String,
    val actionId: String,
    val verifiedDetail: String? = null,
    val pendingAction: ProposedAction? = null
)

/**
 * Authoritative allowlist of operations PICO can execute.
 * External AI providers may only propose IDs present here; arbitrary code is never executed.
 */
class ActionRegistry {
    private val actions: Map<String, ActionDefinition> = listOf(
        ActionDefinition("calculate", "Offline Calculator", "Evaluate a mathematical expression locally", RiskLevel.LOW, parameters = mapOf("expression" to "Math expression"), expectedResult = "Numeric value", verificationProcedure = "Verify finite output"),
        ActionDefinition("unit_convert", "Unit Converter", "Convert common measurements locally", RiskLevel.LOW, parameters = mapOf("value" to "Number", "from" to "Source unit", "to" to "Target unit")),
        ActionDefinition("volume_adjust", "Volume Control", "Adjust media or ring volume via AudioManager", RiskLevel.LOW, parameters = mapOf("direction" to "up|down|mute|set", "stream" to "media|ring|alarm"), expectedResult = "Stream volume changed", verificationProcedure = "Compare stream level before and after"),
        ActionDefinition("brightness_adjust", "Brightness Control", "Adjust screen brightness or open Display Settings", RiskLevel.NORMAL, requiresPermission = "android.permission.WRITE_SETTINGS", parameters = mapOf("direction" to "up|down")),
        ActionDefinition("flashlight_toggle", "Flashlight Control", "Turn device torch on or off via CameraManager", RiskLevel.LOW, requiresPermission = "android.permission.CAMERA", parameters = mapOf("enabled" to "true|false")),
        ActionDefinition("open_app", "Open Installed App", "Launch an installed application by name", RiskLevel.LOW, parameters = mapOf("appName" to "Display name of the app")),
        ActionDefinition("lookup_contact", "Contact Lookup & Dialer", "Search contacts by name or relationship", RiskLevel.ELEVATED, requiresPermission = "android.permission.READ_CONTACTS", parameters = mapOf("query" to "Contact name")),
        ActionDefinition("open_dialer", "Open Dialer", "Open the phone dialer pre-filled with a number", RiskLevel.ELEVATED, parameters = mapOf("phoneNumber" to "Phone number to dial")),
        ActionDefinition("set_alarm", "Alarm & Timer", "Create an alarm or timer using AlarmClock intent", RiskLevel.LOW, parameters = mapOf("hour" to "0-23", "minute" to "0-59", "label" to "Optional label")),
        ActionDefinition("open_connectivity_settings", "Connectivity Settings", "Open Wi-Fi or internet settings panel (direct mobile data toggle is restricted on modern Android)", RiskLevel.NORMAL, parameters = mapOf("panel" to "wifi|internet|bluetooth")),
        ActionDefinition("battery_info", "Battery Info", "Read current battery level and charging state", RiskLevel.LOW),
        ActionDefinition("read_screen_text", "Screen Reading Help", "Inspect accessible non-sensitive text on the current screen", RiskLevel.NORMAL, requiresPermission = "ACCESSIBILITY_SERVICE"),
        ActionDefinition("search_local_files", "Local File Search", "Search user documents, downloads, and photos metadata", RiskLevel.NORMAL, parameters = mapOf("query" to "File term", "category" to "all|images|documents|downloads")),
        ActionDefinition("send_message_draft", "Message Draft", "Prepare a message draft for explicit user confirmation", RiskLevel.ELEVATED, parameters = mapOf("recipient" to "Contact", "body" to "Message text")),
        ActionDefinition("delete_record", "Delete Saved Record", "Delete a stored conversation, note, or media entry", RiskLevel.HIGH, parameters = mapOf("targetType" to "conversation|note|media", "targetId" to "Record ID")),
        ActionDefinition("search_messages", "Message Intelligence Search", "Search local SMS messages and active session notifications with permission", RiskLevel.NORMAL, requiresPermission = "android.permission.READ_SMS", parameters = mapOf("query" to "Natural language search request")),
        ActionDefinition("verify_transaction", "Transaction & Airtime Verification", "Check local messages for initiated vs completed vs confirmed receipt evidence", RiskLevel.NORMAL, requiresPermission = "android.permission.READ_SMS", parameters = mapOf("topic" to "Transaction or airtime topic")),
        ActionDefinition("message_read_aloud_control", "Message Read-Aloud Control", "Repeat, stop, skip, check sender, or read next queued message aloud", RiskLevel.LOW, parameters = mapOf("command" to "repeat|stop|skip|who|next")),
        ActionDefinition("configure_message_awareness", "Background Message Awareness Config", "Update opt-in incoming message read-aloud preferences and exclusions locally", RiskLevel.NORMAL, parameters = mapOf("mode" to "off|announce|read_all|selected_contacts|selected_apps", "detail" to "sender_only|full", "lockScreen" to "true|false", "excludeContact" to "Optional contact", "excludeApp" to "Optional package")),
        ActionDefinition("configure_voice_settings", "Voice Preferences Control", "Show or update PICO TTS voice, reading speed, and offline-first preferences", RiskLevel.LOW, parameters = mapOf("command" to "show|enable|disable|rate|disable_wake_word", "value" to "Optional numeric rate or setting value")),
        ActionDefinition("open_device_setting", "Phone Settings Navigation", "Open an Android settings page or panel honestly when direct modification is restricted", RiskLevel.NORMAL, parameters = mapOf("settingId" to "Catalog setting ID", "action" to "open|on|off")),
        ActionDefinition("explain_device_setting", "Phone Settings Explanation", "Explain what an Android setting does and how to change it safely", RiskLevel.LOW, parameters = mapOf("settingId" to "Catalog setting ID"))
    ).associateBy { it.id }

    fun find(actionId: String): ActionDefinition? = actions[actionId]
    fun listAll(): List<ActionDefinition> = actions.values.toList()
    fun isAllowed(actionId: String): Boolean = actions.containsKey(actionId)
}

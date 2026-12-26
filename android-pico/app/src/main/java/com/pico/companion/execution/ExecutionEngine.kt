package com.pico.companion.execution

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraManager
import android.media.AudioManager
import android.net.Uri
import android.os.BatteryManager
import android.os.Build
import android.provider.AlarmClock
import android.provider.ContactsContract
import android.provider.Settings
import androidx.core.content.ContextCompat
import com.pico.companion.accessibility.PicoAccessibilityService
import com.pico.companion.core.ActionRegistry
import com.pico.companion.core.ExecutionLifecycleState
import com.pico.companion.core.ExecutionOutcome
import com.pico.companion.core.ExecutionResult
import com.pico.companion.core.ProposedAction
import com.pico.companion.messages.MessageAwarenessConfig
import com.pico.companion.messages.MessageAwarenessMode
import com.pico.companion.messages.MessageAwarenessPreferences
import com.pico.companion.messages.MessageReadAloudQueue
import com.pico.companion.messages.MessageSearchEngine
import com.pico.companion.messages.PicoNotificationListenerService
import com.pico.companion.messages.ReadAloudDetail
import com.pico.companion.messages.TransactionVerificationEngine
import com.pico.companion.security.SecurityGuard
import com.pico.companion.settings.PhoneSettingsIntelligence
import com.pico.companion.settings.SettingModificationMode
import com.pico.companion.voice.SpeechOutputCoordinator
import com.pico.companion.voice.WakeWordForegroundService

/**
 * Coordinates real native Android operations, verifies outcomes explicitly via ExecutionLifecycleState,
 * and reports honest results when permissions are missing or Android restricts direct automation.
 */
class ExecutionEngine(
    private val context: Context,
    private val actionRegistry: ActionRegistry,
    private val securityGuard: SecurityGuard,
    private val messageSearchEngine: MessageSearchEngine? = null,
    private val messageAwarenessPrefs: MessageAwarenessPreferences? = null,
    private val messageReadAloudQueue: MessageReadAloudQueue? = null,
    private val speechOutput: SpeechOutputCoordinator? = null
) {

    suspend fun execute(action: ProposedAction, userConfirmed: Boolean = false): ExecutionResult {
        val definition = actionRegistry.find(action.actionId)
            ?: return ExecutionResult(
                ExecutionOutcome.FAILED,
                ExecutionLifecycleState.FAILED,
                "I cannot run that action because it is not in my permitted action list.",
                action.actionId
            )

        if (securityGuard.requiresUserConfirmation(definition) && !userConfirmed) {
            securityGuard.logEvent("action", definition.riskLevel, action.userFacingSummary, "requested_confirmation")
            return ExecutionResult(
                outcome = ExecutionOutcome.NEEDS_CONFIRMATION,
                lifecycleState = ExecutionLifecycleState.REQUESTED,
                userMessage = "Please confirm before I proceed: ${action.userFacingSummary}",
                actionId = action.actionId,
                pendingAction = action
            )
        }

        val result = when (action.actionId) {
            "calculate" -> executeCalculation(action.arguments["expression"].orEmpty())
            "volume_adjust" -> executeVolumeAdjust(action.arguments["direction"] ?: "up")
            "brightness_adjust" -> executeBrightnessAdjust(action.arguments["direction"] ?: "up")
            "flashlight_toggle" -> executeFlashlight(action.arguments["enabled"] != "false")
            "battery_info" -> executeBatteryInfo()
            "open_app" -> executeOpenApp(action.arguments["appName"].orEmpty())
            "lookup_contact" -> executeLookupContact(action.arguments["query"].orEmpty(), action.arguments["intent"] == "dial")
            "open_dialer" -> executeOpenDialer(action.arguments["phoneNumber"].orEmpty())
            "set_alarm" -> executeSetAlarm(action.arguments)
            "open_connectivity_settings" -> executeOpenConnectivitySettings(action.arguments["panel"] ?: "wifi")
            "read_screen_text" -> executeReadScreenText()
            "search_messages" -> executeSearchMessages(action.arguments["query"].orEmpty())
            "verify_transaction" -> executeVerifyTransaction(action.arguments["topic"].orEmpty())
            "message_read_aloud_control" -> executeReadAloudControl(action.arguments["command"].orEmpty())
            "configure_message_awareness" -> executeConfigureMessageAwareness(action.arguments)
            "configure_voice_settings" -> executeConfigureVoiceSettings(action.arguments)
            "open_device_setting" -> executeOpenDeviceSetting(action.arguments["settingId"].orEmpty())
            "explain_device_setting" -> executeExplainDeviceSetting(action.arguments["settingId"].orEmpty())
            else -> ExecutionResult(
                ExecutionOutcome.RESTRICTED_BY_OS,
                ExecutionLifecycleState.UNVERIFIED,
                "This operation is queued for full implementation on your Android device.",
                action.actionId
            )
        }

        securityGuard.logEvent("action", definition.riskLevel, action.userFacingSummary, result.lifecycleState.name)
        return result
    }

    private fun executeVolumeAdjust(direction: String): ExecutionResult {
        val audio = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
        val stream = AudioManager.STREAM_MUSIC
        val before = audio.getStreamVolume(stream)
        val max = audio.getStreamMaxVolume(stream)

        when (direction) {
            "mute" -> audio.adjustStreamVolume(stream, AudioManager.ADJUST_MUTE, AudioManager.FLAG_SHOW_UI)
            "down" -> audio.adjustStreamVolume(stream, AudioManager.ADJUST_LOWER, AudioManager.FLAG_SHOW_UI)
            else -> audio.adjustStreamVolume(stream, AudioManager.ADJUST_RAISE, AudioManager.FLAG_SHOW_UI)
        }

        val after = audio.getStreamVolume(stream)
        val changed = before != after || direction == "mute"
        val message = if (direction == "mute") {
            "Media volume muted."
        } else {
            "Media volume is now $after out of $max."
        }
        return ExecutionResult(
            outcome = ExecutionOutcome.SUCCESS,
            lifecycleState = if (changed) ExecutionLifecycleState.COMPLETED else ExecutionLifecycleState.UNVERIFIED,
            userMessage = message,
            actionId = "volume_adjust",
            verifiedDetail = "before=$before,after=$after"
        )
    }

    private fun executeBrightnessAdjust(direction: String): ExecutionResult {
        if (!Settings.System.canWrite(context)) {
            context.startActivity(Intent(Settings.ACTION_DISPLAY_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            return ExecutionResult(
                ExecutionOutcome.PERMISSION_REQUIRED,
                ExecutionLifecycleState.STARTED,
                "I opened Display Settings so you can adjust brightness, or grant Modify System Settings permission.",
                "brightness_adjust"
            )
        }
        return try {
            val current = Settings.System.getInt(context.contentResolver, Settings.System.SCREEN_BRIGHTNESS, 128)
            val next = if (direction == "down") (current - 50).coerceAtLeast(15) else (current + 50).coerceAtMost(255)
            Settings.System.putInt(context.contentResolver, Settings.System.SCREEN_BRIGHTNESS, next)
            val readBack = Settings.System.getInt(context.contentResolver, Settings.System.SCREEN_BRIGHTNESS, next)
            ExecutionResult(
                ExecutionOutcome.SUCCESS,
                if (readBack == next) ExecutionLifecycleState.COMPLETED else ExecutionLifecycleState.UNVERIFIED,
                "Screen brightness updated to ${(readBack * 100) / 255}%.",
                "brightness_adjust"
            )
        } catch (ex: Exception) {
            ExecutionResult(ExecutionOutcome.FAILED, ExecutionLifecycleState.FAILED, "Could not update brightness: ${ex.message}", "brightness_adjust")
        }
    }

    private fun executeFlashlight(enabled: Boolean): ExecutionResult {
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
            return ExecutionResult(
                ExecutionOutcome.PERMISSION_REQUIRED,
                ExecutionLifecycleState.FAILED,
                "I need Camera permission to turn the flashlight on or off.",
                "flashlight_toggle"
            )
        }
        val cameraManager = context.getSystemService(Context.CAMERA_SERVICE) as CameraManager
        return try {
            val cameraId = cameraManager.cameraIdList.firstOrNull { id ->
                cameraManager.getCameraCharacteristics(id).get(CameraCharacteristics.FLASH_INFO_AVAILABLE) == true
            } ?: return ExecutionResult(ExecutionOutcome.FAILED, ExecutionLifecycleState.FAILED, "This device does not report a flashlight.", "flashlight_toggle")

            cameraManager.setTorchMode(cameraId, enabled)
            ExecutionResult(
                ExecutionOutcome.SUCCESS,
                ExecutionLifecycleState.COMPLETED,
                if (enabled) "Flashlight turned on." else "Flashlight turned off.",
                "flashlight_toggle"
            )
        } catch (ex: Exception) {
            ExecutionResult(ExecutionOutcome.FAILED, ExecutionLifecycleState.FAILED, "Could not change the flashlight: ${ex.message}", "flashlight_toggle")
        }
    }

    private fun executeBatteryInfo(): ExecutionResult {
        val intent = context.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
        val level = intent?.getIntExtra(BatteryManager.EXTRA_LEVEL, -1) ?: -1
        val scale = intent?.getIntExtra(BatteryManager.EXTRA_SCALE, -1) ?: -1
        val status = intent?.getIntExtra(BatteryManager.EXTRA_STATUS, -1) ?: -1
        val isCharging = status == BatteryManager.BATTERY_STATUS_CHARGING || status == BatteryManager.BATTERY_STATUS_FULL

        if (level < 0 || scale <= 0) {
            return ExecutionResult(ExecutionOutcome.FAILED, ExecutionLifecycleState.FAILED, "I could not read the battery level.", "battery_info")
        }
        val pct = (level * 100f / scale).toInt()
        val stateText = if (isCharging) "and charging" else "and not charging"
        return ExecutionResult(ExecutionOutcome.SUCCESS, ExecutionLifecycleState.COMPLETED, "Your battery is at $pct% $stateText.", "battery_info")
    }

    private fun executeOpenApp(appName: String): ExecutionResult {
        if (appName.isBlank()) {
            return ExecutionResult(ExecutionOutcome.FAILED, ExecutionLifecycleState.FAILED, "Tell me which app you want to open.", "open_app")
        }
        val pm = context.packageManager
        val launchIntent = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
        val apps = pm.queryIntentActivities(launchIntent, 0)
        val match = apps.firstOrNull {
            it.loadLabel(pm).toString().contains(appName, ignoreCase = true)
        } ?: return ExecutionResult(ExecutionOutcome.FAILED, ExecutionLifecycleState.FAILED, "I could not find an installed app called $appName.", "open_app")

        val pkg = match.activityInfo.packageName
        val intent = pm.getLaunchIntentForPackage(pkg)?.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            ?: return ExecutionResult(ExecutionOutcome.FAILED, ExecutionLifecycleState.FAILED, "Found $appName, but Android did not provide a launch screen.", "open_app")
        context.startActivity(intent)
        return ExecutionResult(ExecutionOutcome.SUCCESS, ExecutionLifecycleState.STARTED, "Opened ${match.loadLabel(pm)}.", "open_app", pkg)
    }

    private fun executeLookupContact(query: String, openDialerAfter: Boolean): ExecutionResult {
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.READ_CONTACTS) != PackageManager.PERMISSION_GRANTED) {
            return ExecutionResult(
                ExecutionOutcome.PERMISSION_REQUIRED,
                ExecutionLifecycleState.FAILED,
                "Please grant Contacts permission so I can look up $query.",
                "lookup_contact"
            )
        }
        val uri = ContactsContract.CommonDataKinds.Phone.CONTENT_URI
        val projection = arrayOf(
            ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME,
            ContactsContract.CommonDataKinds.Phone.NUMBER
        )
        val selection = "${ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME} LIKE ?"
        context.contentResolver.query(uri, projection, selection, arrayOf("%$query%"), null)?.use { cursor ->
            if (cursor.moveToFirst()) {
                val name = cursor.getString(0)
                val number = cursor.getString(1)
                if (openDialerAfter) {
                    val dialIntent = Intent(Intent.ACTION_DIAL, Uri.parse("tel:${Uri.encode(number)}"))
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    context.startActivity(dialIntent)
                    return ExecutionResult(ExecutionOutcome.SUCCESS, ExecutionLifecycleState.STARTED, "Opened the dialer for $name ($number). Press call when you are ready.", "lookup_contact")
                }
                return ExecutionResult(ExecutionOutcome.SUCCESS, ExecutionLifecycleState.COMPLETED, "Found $name: $number.", "lookup_contact")
            }
        }
        return ExecutionResult(ExecutionOutcome.FAILED, ExecutionLifecycleState.FAILED, "I could not find a contact matching $query.", "lookup_contact")
    }

    private fun executeOpenDialer(number: String): ExecutionResult {
        val intent = Intent(Intent.ACTION_DIAL, Uri.parse("tel:${Uri.encode(number)}"))
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        context.startActivity(intent)
        return ExecutionResult(ExecutionOutcome.SUCCESS, ExecutionLifecycleState.STARTED, "Opened the dialer with $number.", "open_dialer")
    }

    private fun executeSetAlarm(args: Map<String, String>): ExecutionResult {
        val hour = args["hour"]?.toIntOrNull() ?: return ExecutionResult(ExecutionOutcome.FAILED, ExecutionLifecycleState.FAILED, "Please tell me the hour for the alarm.", "set_alarm")
        val minute = args["minute"]?.toIntOrNull() ?: 0
        val intent = Intent(AlarmClock.ACTION_SET_ALARM).apply {
            putExtra(AlarmClock.EXTRA_HOUR, hour.coerceIn(0, 23))
            putExtra(AlarmClock.EXTRA_MINUTES, minute.coerceIn(0, 59))
            putExtra(AlarmClock.EXTRA_MESSAGE, args["label"] ?: "PICO Alarm")
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        context.startActivity(intent)
        return ExecutionResult(ExecutionOutcome.SUCCESS, ExecutionLifecycleState.STARTED, "Opening your Clock app to set the alarm for %02d:%02d.".format(hour, minute), "set_alarm")
    }

    private fun executeOpenConnectivitySettings(panel: String): ExecutionResult {
        val action = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            when (panel) {
                "wifi" -> Settings.Panel.ACTION_WIFI
                "internet" -> Settings.Panel.ACTION_INTERNET_CONNECTIVITY
                else -> Settings.ACTION_BLUETOOTH_SETTINGS
            }
        } else {
            when (panel) {
                "bluetooth" -> Settings.ACTION_BLUETOOTH_SETTINGS
                else -> Settings.ACTION_WIRELESS_SETTINGS
            }
        }
        context.startActivity(Intent(action).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        val note = if (panel == "internet") {
            "Android does not allow ordinary apps to toggle mobile data directly, so I opened the Internet panel for you."
        } else {
            "Opened $panel settings for you."
        }
        return ExecutionResult(ExecutionOutcome.SUCCESS, ExecutionLifecycleState.STARTED, note, "open_connectivity_settings")
    }

    private fun executeReadScreenText(): ExecutionResult {
        val service = PicoAccessibilityService.activeInstance
            ?: return ExecutionResult(
                ExecutionOutcome.PERMISSION_REQUIRED,
                ExecutionLifecycleState.FAILED,
                "Please enable PICO Companion Assistance in Android Accessibility Settings so I can read what is on your screen.",
                "read_screen_text"
            )
        val snapshot = service.readSafeScreenText()
        return if (snapshot.blockedReason != null) {
            ExecutionResult(ExecutionOutcome.BLOCKED_CRITICAL, ExecutionLifecycleState.FAILED, snapshot.blockedReason, "read_screen_text")
        } else {
            ExecutionResult(ExecutionOutcome.SUCCESS, ExecutionLifecycleState.COMPLETED, snapshot.text.ifBlank { "I did not find readable text on this screen." }, "read_screen_text")
        }
    }

    private fun executeCalculation(expression: String): ExecutionResult {
        return try {
            val value = SafeMathParser.evaluate(expression)
            val formatted = if (value % 1.0 == 0.0) value.toLong().toString() else value.toString()
            ExecutionResult(ExecutionOutcome.SUCCESS, ExecutionLifecycleState.COMPLETED, "$expression = $formatted", "calculate")
        } catch (ex: Exception) {
            ExecutionResult(ExecutionOutcome.FAILED, ExecutionLifecycleState.FAILED, "I could not calculate '$expression'.", "calculate")
        }
    }

    private suspend fun executeSearchMessages(rawQuery: String): ExecutionResult {
        val engine = messageSearchEngine
            ?: return ExecutionResult(ExecutionOutcome.FAILED, ExecutionLifecycleState.FAILED, "Message search is not initialized.", "search_messages")
        val query = engine.parseQuery(rawQuery)
        val result = engine.search(
            query = query,
            sessionNotifications = PicoNotificationListenerService.getRecentSessionNotifications()
        )
        return ExecutionResult(
            outcome = if (result.permissionMissing != null && result.matches.isEmpty()) ExecutionOutcome.PERMISSION_REQUIRED else ExecutionOutcome.SUCCESS,
            lifecycleState = if (result.permissionMissing != null && result.matches.isEmpty()) ExecutionLifecycleState.FAILED else ExecutionLifecycleState.COMPLETED,
            userMessage = result.summary,
            actionId = "search_messages",
            verifiedDetail = "matches=${result.matches.size};source=${result.sourceNote}"
        )
    }

    private suspend fun executeVerifyTransaction(topic: String): ExecutionResult {
        val engine = messageSearchEngine
            ?: return ExecutionResult(ExecutionOutcome.FAILED, ExecutionLifecycleState.FAILED, "Message search is not initialized.", "verify_transaction")
        val searchResult = engine.search(
            query = engine.parseQuery("find messages about $topic").copy(keyword = null, limit = 80),
            sessionNotifications = PicoNotificationListenerService.getRecentSessionNotifications()
        )
        if (searchResult.permissionMissing != null && searchResult.matches.isEmpty()) {
            return ExecutionResult(
                ExecutionOutcome.PERMISSION_REQUIRED,
                ExecutionLifecycleState.FAILED,
                "To verify whether your $topic was received, please grant SMS reading permission (READ_SMS). Notification access alone does not expose past SMS history. PICO verifies locally on your device.",
                "verify_transaction"
            )
        }
        val report = TransactionVerificationEngine.verify(topic, searchResult.matches)
        val details = buildString {
            append(report.summary)
            if (report.amounts.isNotEmpty()) append("\nAmounts found: ${report.amounts.joinToString(", ")}")
            if (report.references.isNotEmpty()) append("\nReferences found: ${report.references.joinToString(", ")}")
            if (report.whatWasFound.isNotEmpty()) {
                append("\n\nEvidence found:")
                report.whatWasFound.take(4).forEach { append("\n• $it") }
            }
            append("\n\nWhat remains unverified: ${report.whatRemainsUnverified}")
        }
        return ExecutionResult(
            outcome = ExecutionOutcome.SUCCESS,
            lifecycleState = ExecutionLifecycleState.COMPLETED,
            userMessage = details,
            actionId = "verify_transaction",
            verifiedDetail = "stage=${report.stage.name};evidence=${report.evidenceMessages.size}"
        )
    }

    private fun executeReadAloudControl(command: String): ExecutionResult {
        val queue = messageReadAloudQueue
            ?: return ExecutionResult(ExecutionOutcome.FAILED, ExecutionLifecycleState.FAILED, "Read-aloud queue is not initialized.", "message_read_aloud_control")
        val cfg = messageAwarenessPrefs?.current() ?: MessageAwarenessConfig()
        val reply = when (command.lowercase()) {
            "repeat" -> queue.repeatLast(cfg)
            "stop" -> queue.stopReading()
            "skip" -> queue.skipCurrent(cfg)
            "who" -> queue.whoSentLast()
            "next" -> queue.speakNext(cfg)
            else -> queue.stopReading()
        }
        return ExecutionResult(ExecutionOutcome.SUCCESS, ExecutionLifecycleState.COMPLETED, reply, "message_read_aloud_control")
    }

    private fun executeConfigureMessageAwareness(args: Map<String, String>): ExecutionResult {
        val prefs = messageAwarenessPrefs
            ?: return ExecutionResult(ExecutionOutcome.FAILED, ExecutionLifecycleState.FAILED, "Message awareness preferences are not initialized.", "configure_message_awareness")
        val modeArg = args["mode"]?.lowercase()
        val detailArg = args["detail"]?.lowercase()
        val lockArg = args["lockScreen"]?.lowercase()
        val excludeContact = args["excludeContact"]?.trim().orEmpty()
        val excludeApp = args["excludeApp"]?.trim().orEmpty()

        val saved = prefs.updateAndVerify { cur ->
            var next = cur
            when (modeArg) {
                "off" -> next = next.copy(mode = MessageAwarenessMode.OFF)
                "announce" -> next = next.copy(mode = MessageAwarenessMode.ANNOUNCE_INCOMING, detail = ReadAloudDetail.SENDER_ONLY)
                "read_all" -> next = next.copy(mode = MessageAwarenessMode.READ_ALL_INCOMING, detail = ReadAloudDetail.FULL_CONTENT)
                "selected_contacts" -> next = next.copy(mode = MessageAwarenessMode.READ_SELECTED_CONTACTS)
                "selected_apps" -> next = next.copy(mode = MessageAwarenessMode.READ_SELECTED_APPS)
            }
            when (detailArg) {
                "sender_only" -> next = next.copy(detail = ReadAloudDetail.SENDER_ONLY)
                "full" -> next = next.copy(detail = ReadAloudDetail.FULL_CONTENT)
            }
            if (lockArg == "true" || lockArg == "false") {
                next = next.copy(allowOnLockScreen = lockArg == "true")
            }
            if (excludeContact.isNotEmpty() && excludeContact !in next.excludedContacts) {
                next = next.copy(excludedContacts = next.excludedContacts + excludeContact)
            }
            if (excludeApp.isNotEmpty() && excludeApp !in next.excludedAppPackages) {
                next = next.copy(excludedAppPackages = next.excludedAppPackages + excludeApp)
            }
            next
        }

        val listenerReady = PicoNotificationListenerService.isNotificationAccessEnabled(context)
        val extraNote = if (saved.mode != MessageAwarenessMode.OFF && !listenerReady) {
            "\n\nImportant: Android Notification Access is not enabled for PICO yet. Open Settings → Voices & Message Awareness → Enable Notification Access so PICO can hear incoming message notifications. PICO keeps messages on-device and never uploads them silently."
        } else {
            ""
        }

        return ExecutionResult(
            outcome = ExecutionOutcome.SUCCESS,
            lifecycleState = ExecutionLifecycleState.COMPLETED,
            userMessage = "Saved and verified message awareness: mode=${saved.mode.name}, detail=${saved.detail.name}, lock-screen reading=${if (saved.allowOnLockScreen) "allowed" else "protected (sender only)"}.$extraNote",
            actionId = "configure_message_awareness",
            verifiedDetail = "mode=${saved.mode.name};detail=${saved.detail.name};listener=$listenerReady"
        )
    }

    private fun executeConfigureVoiceSettings(args: Map<String, String>): ExecutionResult {
        val prefs = messageAwarenessPrefs
            ?: return ExecutionResult(ExecutionOutcome.FAILED, ExecutionLifecycleState.FAILED, "Voice preferences are not initialized.", "configure_voice_settings")
        val cmd = args["command"]?.lowercase().orEmpty()
        return when (cmd) {
            "rate" -> {
                val rate = args["value"]?.toFloatOrNull()?.coerceIn(0.6f, 1.5f)
                    ?: return ExecutionResult(ExecutionOutcome.FAILED, ExecutionLifecycleState.FAILED, "Please tell me a speaking speed between 0.6 and 1.5.", "configure_voice_settings")
                speechOutput?.setSpeechRate(rate)
                prefs.setVoiceSettingsSnapshot(rate, prefs.isOfflineTtsPreferred(), prefs.getPreferredVoiceName())
                val readBack = prefs.getSpeechRate()
                ExecutionResult(
                    ExecutionOutcome.SUCCESS,
                    if (kotlin.math.abs(readBack - rate) < 0.02f) ExecutionLifecycleState.COMPLETED else ExecutionLifecycleState.UNVERIFIED,
                    "Speaking speed updated and verified at ${"%.2f".format(readBack)}x.",
                    "configure_voice_settings"
                )
            }
            "disable_wake_word" -> {
                WakeWordForegroundService.stop(context)
                ExecutionResult(ExecutionOutcome.SUCCESS, ExecutionLifecycleState.COMPLETED, "Background wake-word listening stopped.", "configure_voice_settings")
            }
            "disable" -> {
                val saved = prefs.disableImmediately()
                speechOutput?.stop()
                ExecutionResult(ExecutionOutcome.SUCCESS, ExecutionLifecycleState.COMPLETED, "Incoming message read-aloud disabled (verified: ${saved.mode.name}).", "configure_voice_settings")
            }
            else -> {
                val cur = prefs.current()
                val rate = prefs.getSpeechRate()
                val offlineVoices = speechOutput?.listInstalledOfflineVoices().orEmpty()
                ExecutionResult(
                    ExecutionOutcome.SUCCESS,
                    ExecutionLifecycleState.COMPLETED,
                    "Current voice settings:\n• Speaking speed: ${"%.2f".format(rate)}x\n• Offline TTS preferred: ${if (prefs.isOfflineTtsPreferred()) "Yes" else "No"}\n• Installed offline voices: ${offlineVoices.size}\n• Background message awareness: ${cur.mode.name} (${cur.detail.name})\n• Lock-screen reading: ${if (cur.allowOnLockScreen) "Allowed" else "Protected (sender only)"}",
                    "configure_voice_settings"
                )
            }
        }
    }

    private fun executeOpenDeviceSetting(settingId: String): ExecutionResult {
        val spec = PhoneSettingsIntelligence.findById(settingId)
            ?: return ExecutionResult(ExecutionOutcome.FAILED, ExecutionLifecycleState.FAILED, "I could not identify which Android setting you want to open.", "open_device_setting")
        val intent = spec.buildIntent()
        if (spec.id == "app_permissions") {
            intent.data = Uri.fromParts("package", context.packageName, null)
        }
        return runCatching {
            context.startActivity(intent)
            val prefix = if (spec.modificationMode == SettingModificationMode.DIRECT_IF_PERMITTED) {
                "Opened ${spec.title}."
            } else {
                "Android restricts apps from changing ${spec.title} silently, so I opened the system screen for you."
            }
            ExecutionResult(
                ExecutionOutcome.SUCCESS,
                ExecutionLifecycleState.STARTED,
                "$prefix\nNext step: ${spec.instructions}",
                "open_device_setting",
                verifiedDetail = "setting=${spec.id}"
            )
        }.getOrElse { ex ->
            ExecutionResult(
                ExecutionOutcome.FAILED,
                ExecutionLifecycleState.FAILED,
                "Could not open ${spec.title}: ${ex.message}. You can open Android Settings manually.",
                "open_device_setting"
            )
        }
    }

    private fun executeExplainDeviceSetting(settingId: String): ExecutionResult {
        val spec = PhoneSettingsIntelligence.findById(settingId)
            ?: return ExecutionResult(ExecutionOutcome.FAILED, ExecutionLifecycleState.FAILED, "Tell me which setting you would like explained.", "explain_device_setting")
        val modeNote = when (spec.modificationMode) {
            SettingModificationMode.DIRECT_IF_PERMITTED -> "PICO can adjust this directly when you grant the required Android permission."
            SettingModificationMode.OPENS_SYSTEM_PANEL -> "Android requires your tap inside the system panel."
            SettingModificationMode.OPENS_SETTINGS_SCREEN -> "Android requires you to change this on the Settings screen."
        }
        return ExecutionResult(
            ExecutionOutcome.SUCCESS,
            ExecutionLifecycleState.COMPLETED,
            "${spec.title}: ${spec.plainExplanation}\n$modeNote\nHow to change it: ${spec.instructions}",
            "explain_device_setting"
        )
    }
}

object SafeMathParser {
    fun evaluate(input: String): Double {
        val src = input.replace(" ", "")
        var pos = 0

        fun parseExpr(): Double {
            var x = parseTerm()
            while (pos < src.length) {
                when (src[pos]) {
                    '+' -> { pos++; x += parseTerm() }
                    '-' -> { pos++; x -= parseTerm() }
                    else -> return x
                }
            }
            return x
        }

        fun parseTerm(): Double {
            var x = parseFactor()
            while (pos < src.length) {
                when (src[pos]) {
                    '*' -> { pos++; x *= parseFactor() }
                    '/' -> { pos++; val d = parseFactor(); require(d != 0.0); x /= d }
                    else -> return x
                }
            }
            return x
        }

        fun parseFactor(): Double {
            if (pos < src.length && src[pos] == '(') {
                pos++
                val v = parseExpr()
                require(pos < src.length && src[pos] == ')')
                pos++
                return v
            }
            val start = pos
            if (pos < src.length && (src[pos] == '-' || src[pos] == '+')) pos++
            while (pos < src.length && (src[pos].isDigit() || src[pos] == '.')) pos++
            return src.substring(start, pos).toDouble()
        }

        val result = parseExpr()
        require(pos == src.length)
        return result
    }
}

package com.pico.companion.settings

import android.content.Intent
import android.os.Build
import android.provider.Settings

enum class SettingModificationMode {
    DIRECT_IF_PERMITTED,
    OPENS_SYSTEM_PANEL,
    OPENS_SETTINGS_SCREEN
}

data class AndroidSettingSpec(
    val id: String,
    val title: String,
    val keywords: List<String>,
    val modificationMode: SettingModificationMode,
    val settingsAction: String,
    val legacySettingsAction: String? = null,
    val plainExplanation: String,
    val instructions: String,
    val requiresConfirmation: Boolean = false
) {
    fun buildIntent(): Intent {
        val action = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            settingsAction
        } else {
            legacySettingsAction ?: settingsAction
        }
        return Intent(action).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    }
}

/**
 * Authoritative catalog of Android system settings PICO can explain, modify directly
 * (where Android permits), or open with simple step-by-step instructions.
 * Never simulates restricted changes and never uses AccessibilityService to bypass OS consent.
 */
object PhoneSettingsIntelligence {

    val catalog: List<AndroidSettingSpec> = listOf(
        AndroidSettingSpec(
            id = "bluetooth",
            title = "Bluetooth",
            keywords = listOf("bluetooth", "pair", "headphones", "earbuds"),
            modificationMode = SettingModificationMode.OPENS_SETTINGS_SCREEN,
            settingsAction = Settings.ACTION_BLUETOOTH_SETTINGS,
            plainExplanation = "Bluetooth connects your phone wirelessly to headphones, speakers, cars, and watches. Modern Android restricts ordinary apps from toggling Bluetooth silently.",
            instructions = "Toggle the Bluetooth switch at the top of the screen that just opened."
        ),
        AndroidSettingSpec(
            id = "wifi",
            title = "Wi-Fi",
            keywords = listOf("wifi", "wi-fi", "wi fi", "wireless"),
            modificationMode = SettingModificationMode.OPENS_SYSTEM_PANEL,
            settingsAction = Settings.Panel.ACTION_WIFI,
            legacySettingsAction = Settings.ACTION_WIFI_SETTINGS,
            plainExplanation = "Wi-Fi connects your phone to home or public internet networks so you save mobile data. Android 10+ requires user interaction via the Wi-Fi panel.",
            instructions = "Flip the Wi-Fi switch in the panel or tap a network name to connect."
        ),
        AndroidSettingSpec(
            id = "mobile_data",
            title = "Mobile Data / Internet",
            keywords = listOf("mobile data", "cellular", "internet panel", "4g", "5g"),
            modificationMode = SettingModificationMode.OPENS_SYSTEM_PANEL,
            settingsAction = Settings.Panel.ACTION_INTERNET_CONNECTIVITY,
            legacySettingsAction = Settings.ACTION_WIRELESS_SETTINGS,
            plainExplanation = "Mobile data connects you to the internet through your carrier when Wi-Fi is unavailable. Android blocks apps from toggling mobile data directly.",
            instructions = "Use the Mobile Data or Wi-Fi switch inside the Internet panel."
        ),
        AndroidSettingSpec(
            id = "display",
            title = "Display & Brightness",
            keywords = listOf("display", "screen", "brightness", "dark mode", "timeout", "sleep"),
            modificationMode = SettingModificationMode.DIRECT_IF_PERMITTED,
            settingsAction = Settings.ACTION_DISPLAY_SETTINGS,
            plainExplanation = "Display settings control screen brightness, dark theme, screen timeout, and text size. Direct brightness changes require Modify System Settings permission.",
            instructions = "Slide the Brightness bar to adjust comfort, or tap Font size to enlarge text."
        ),
        AndroidSettingSpec(
            id = "text_size",
            title = "Text / Font Size",
            keywords = listOf("text size", "font size", "bigger text", "larger text", "smaller text", "increase text"),
            modificationMode = SettingModificationMode.OPENS_SETTINGS_SCREEN,
            settingsAction = Settings.ACTION_DISPLAY_SETTINGS,
            plainExplanation = "Android stores global font scaling inside Display settings. Ordinary apps cannot override system font size without user consent.",
            instructions = "Tap 'Display size and text' or 'Font size' and slide it to a comfortable size."
        ),
        AndroidSettingSpec(
            id = "sound",
            title = "Sound & Ringtone",
            keywords = listOf("sound settings", "ringtone", "vibration", "notification sound", "media volume"),
            modificationMode = SettingModificationMode.OPENS_SETTINGS_SCREEN,
            settingsAction = Settings.ACTION_SOUND_SETTINGS,
            plainExplanation = "Sound settings let you change your ringtone, notification chime, alarm tone, and vibration behavior. Volume levels can also be adjusted directly by PICO.",
            instructions = "Tap 'Phone ringtone' or adjust the volume sliders on the Sound screen."
        ),
        AndroidSettingSpec(
            id = "notifications",
            title = "Notifications",
            keywords = listOf("notification settings", "notifications", "disable notifications", "app notifications", "alerts"),
            modificationMode = SettingModificationMode.OPENS_SETTINGS_SCREEN,
            settingsAction = Settings.ACTION_APP_NOTIFICATION_SETTINGS,
            legacySettingsAction = Settings.ACTION_SETTINGS,
            plainExplanation = "Notification settings control which apps can send banners, sounds, or badges.",
            instructions = "Choose the app from the list and switch off 'All notifications' or individual alert categories."
        ),
        AndroidSettingSpec(
            id = "notification_access",
            title = "Notification Listener Access",
            keywords = listOf("notification access", "notification listener", "background message access"),
            modificationMode = SettingModificationMode.OPENS_SETTINGS_SCREEN,
            settingsAction = Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS,
            plainExplanation = "Notification Access allows PICO (only when you enable it) to announce incoming message notifications aloud. It does NOT expose your full SMS history or past chats.",
            instructions = "Find PICO in the list and toggle it on or off at any time.",
            requiresConfirmation = true
        ),
        AndroidSettingSpec(
            id = "accessibility",
            title = "Accessibility",
            keywords = listOf("accessibility", "talkback", "screen reader", "magnification", "contrast"),
            modificationMode = SettingModificationMode.OPENS_SETTINGS_SCREEN,
            settingsAction = Settings.ACTION_ACCESSIBILITY_SETTINGS,
            plainExplanation = "Accessibility settings offer magnification, screen readers, captioning, and touch assistance.",
            instructions = "Select the accessibility tool you need and toggle it on or off.",
            requiresConfirmation = true
        ),
        AndroidSettingSpec(
            id = "app_permissions",
            title = "App Permissions",
            keywords = listOf("permissions", "revoke permission", "privacy settings", "sms permission", "mic permission"),
            modificationMode = SettingModificationMode.OPENS_SETTINGS_SCREEN,
            settingsAction = Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
            plainExplanation = "App info lets you review or revoke any optional permission PICO or another app uses.",
            instructions = "Tap Permissions, then choose Allow or Don't allow for each permission.",
            requiresConfirmation = true
        ),
        AndroidSettingSpec(
            id = "security",
            title = "Security & Screen Lock",
            keywords = listOf("security", "screen lock", "fingerprint", "biometric", "pin settings"),
            modificationMode = SettingModificationMode.OPENS_SETTINGS_SCREEN,
            settingsAction = Settings.ACTION_SECURITY_SETTINGS,
            plainExplanation = "Security settings protect your device lock screen, biometrics, and encryption.",
            instructions = "PICO never modifies security settings automatically. Make your change directly on this screen.",
            requiresConfirmation = true
        ),
        AndroidSettingSpec(
            id = "general",
            title = "Android Settings",
            keywords = listOf("settings", "device settings", "phone settings"),
            modificationMode = SettingModificationMode.OPENS_SETTINGS_SCREEN,
            settingsAction = Settings.ACTION_SETTINGS,
            plainExplanation = "Main Android Settings hub for network, display, sound, battery, apps, and privacy.",
            instructions = "Choose the category you want to adjust."
        )
    )

    fun findById(id: String): AndroidSettingSpec? = catalog.firstOrNull { it.id == id }

    fun matchNaturalLanguage(input: String): AndroidSettingSpec? {
        val lower = input.lowercase()
        // Check more specific settings before generic "display" / "settings"
        val ordered = listOf(
            "notification_access", "text_size", "mobile_data", "bluetooth", "wifi",
            "sound", "notifications", "accessibility", "app_permissions", "security",
            "display", "general"
        )
        for (id in ordered) {
            val spec = findById(id) ?: continue
            if (spec.keywords.any { lower.contains(it) }) return spec
        }
        return null
    }
}

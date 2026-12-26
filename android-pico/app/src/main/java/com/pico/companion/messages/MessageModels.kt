package com.pico.companion.messages

import kotlinx.serialization.Serializable

/**
 * Direction of a message record returned by Android SMS/MMS provider or notification listener.
 */
enum class MessageDirection {
    INCOMING,
    OUTGOING,
    UNKNOWN
}

/**
 * Where a message record originated. PICO always reports the exact source honestly.
 */
enum class MessageSource {
    SMS_PROVIDER,
    NOTIFICATION_LISTENER,
    LOCAL_DEMO_IMPORT,
    UNKNOWN
}

/**
 * Normalized message record used strictly locally for search, verification, and read-aloud.
 * Never uploaded to external AI providers by default.
 */
data class PhoneMessageRecord(
    val id: String,
    val source: MessageSource,
    val direction: MessageDirection,
    val senderName: String,
    val senderAddress: String,
    val appPackage: String? = null,
    val appLabel: String? = null,
    val threadId: String? = null,
    val body: String,
    val timestampMs: Long,
    val isRead: Boolean? = null, // Nullable because NotificationListener does not expose SMS read flags
    val messageTypeLabel: String = "SMS"
)

/**
 * Structured filters extracted from natural-language message search requests.
 */
data class MessageSearchQuery(
    val senderQuery: String? = null,
    val phoneNumberQuery: String? = null,
    val keyword: String? = null,
    val amountQuery: String? = null,
    val providerQuery: String? = null,
    val startTimeMs: Long? = null,
    val endTimeMs: Long? = null,
    val direction: MessageDirection? = null,
    val unreadOnly: Boolean = false,
    val mostRecentOnly: Boolean = false,
    val limit: Int = 10
)

data class MessageSearchResult(
    val query: MessageSearchQuery,
    val matches: List<PhoneMessageRecord>,
    val permissionMissing: String? = null,
    val sourceNote: String,
    val summary: String
)

/**
 * Four-state evidence classification for transactions and airtime/benefit confirmations.
 */
enum class TransactionEvidenceStage {
    INITIATED_ONLY,
    TRANSACTION_COMPLETED,
    RECIPIENT_RECEIVED_CONFIRMED,
    INCONCLUSIVE_OR_MISSING
}

data class TransactionVerificationReport(
    val topic: String,
    val stage: TransactionEvidenceStage,
    val summary: String,
    val whatWasFound: List<String>,
    val whatRemainsUnverified: String,
    val references: List<String>,
    val amounts: List<String>,
    val evidenceMessages: List<PhoneMessageRecord>
)

/**
 * User-configurable background message awareness mode (strictly opt-in, defaults to OFF).
 */
@Serializable
enum class MessageAwarenessMode {
    OFF,
    ANNOUNCE_INCOMING,
    READ_ALL_INCOMING,
    READ_SELECTED_CONTACTS,
    READ_SELECTED_APPS
}

/**
 * Granular content depth for spoken notifications/messages.
 */
@Serializable
enum class ReadAloudDetail {
    SENDER_ONLY,
    FULL_CONTENT
}

@Serializable
data class MessageAwarenessConfig(
    val mode: MessageAwarenessMode = MessageAwarenessMode.OFF,
    val detail: ReadAloudDetail = ReadAloudDetail.SENDER_ONLY,
    val selectedContacts: List<String> = emptyList(),
    val selectedAppPackages: List<String> = emptyList(),
    val excludedContacts: List<String> = emptyList(),
    val excludedAppPackages: List<String> = emptyList(),
    val allowOnLockScreen: Boolean = false,
    val suppressWhenRingerSilent: Boolean = true,
    val suppressWhenInCall: Boolean = true,
    val redactBeforeExternalShare: Boolean = true
)

/**
 * Result of evaluating whether an incoming notification/message is eligible for read-aloud.
 */
data class ReadAloudDecision(
    val eligible: Boolean,
    val reason: String,
    val spokenText: String = "",
    val senderLabel: String = ""
)

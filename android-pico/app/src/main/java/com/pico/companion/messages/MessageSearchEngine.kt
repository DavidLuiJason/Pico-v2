package com.pico.companion.messages

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.provider.ContactsContract
import android.provider.Telephony
import androidx.core.content.ContextCompat
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale

/**
 * Local-only SMS/message search engine with strict permission checks, parameterized queries,
 * optional contact-name resolution, and source/date transparency.
 * Never uploads message contents to external AI providers.
 */
class MessageSearchEngine(private val context: Context) {

    fun hasReadSmsPermission(): Boolean =
        ContextCompat.checkSelfPermission(context, Manifest.permission.READ_SMS) == PackageManager.PERMISSION_GRANTED

    fun hasReadContactsPermission(): Boolean =
        ContextCompat.checkSelfPermission(context, Manifest.permission.READ_CONTACTS) == PackageManager.PERMISSION_GRANTED

    /**
     * Parses natural-language message queries into structured search filters.
     */
    fun parseQuery(rawInput: String, nowMs: Long = System.currentTimeMillis()): MessageSearchQuery {
        val text = rawInput.trim()
        val lower = text.lowercase(Locale.ROOT)

        val mostRecent = Regex("\\b(most recent|latest|last)\\b").containsMatchIn(lower)
        val unreadOnly = Regex("\\bunread\\b").containsMatchIn(lower)
        val direction = when {
            Regex("\\b(i sent|sent by me|outgoing|sent to)\\b").containsMatchIn(lower) -> MessageDirection.OUTGOING
            Regex("\\b(received|from|incoming|sent me)\\b").containsMatchIn(lower) -> MessageDirection.INCOMING
            else -> null
        }

        // Date range extraction
        val (startMs, endMs) = when {
            lower.contains("today") -> dayRange(nowMs, 0)
            lower.contains("yesterday") -> dayRange(nowMs, -1)
            lower.contains("this week") -> (nowMs - 7L * 86_400_000L) to nowMs
            lower.contains("last 24 hours") -> (nowMs - 86_400_000L) to nowMs
            else -> null to null
        }

        // Money amount extraction
        val amount = Regex("(?:[\\$\\u00A3\\u20AC\\u20A6\\u20B5]|\\b(?:usd|eur|gbp|kes|ngn|ghs|zar|jmd|ttd)\\s*)\\d+(?:[.,]\\d{1,2})?", RegexOption.IGNORE_CASE)
            .find(text)?.value?.trim()

        // Sender / contact name extraction
        val sender = Regex("\\b(?:from|by)\\s+([a-zA-Z][a-zA-Z0-9 ._-]{1,30}?)(?:\\s+(?:about|saying|containing|today|yesterday|on|in|for|with)|[?.!,]|$)", RegexOption.IGNORE_CASE)
            .find(text)?.groupValues?.get(1)?.trim()
            ?.takeUnless { it.lowercase() in setOf("my", "the", "a", "an", "anyone", "someone", "today", "yesterday") }

        val phone = Regex("\\+?\\d[\\d\\s-]{6,15}").find(text)?.value?.trim()

        // Keyword extraction
        val explicitAbout = Regex("\\b(?:about|containing|saying|mentioning|with word|with phrase)\\s+[\"']?([^\"'?.!]+?)[\"']?$", RegexOption.IGNORE_CASE)
            .find(text)?.groupValues?.get(1)?.trim()

        val inferredKeyword = explicitAbout ?: when {
            lower.contains("airtime") -> "airtime"
            lower.contains("recharge") -> "recharge"
            lower.contains("transaction") -> "transaction"
            lower.contains("confirmation") -> "confirm"
            lower.contains("appointment") -> "appointment"
            lower.contains("delivery") -> "delivery"
            lower.contains("payment") -> "payment"
            else -> null
        }

        val provider = listOf(
            "mtn", "airtel", "vodacom", "vodafone", "safaricom", "digicel", "flow",
            "lime", "glo", "orange", "t-mobile", "verizon", "at&t", "telkom", "econet"
        ).firstOrNull { lower.contains(it) }

        return MessageSearchQuery(
            senderQuery = sender,
            phoneNumberQuery = phone,
            keyword = inferredKeyword,
            amountQuery = amount,
            providerQuery = provider,
            startTimeMs = startMs,
            endTimeMs = endMs,
            direction = direction,
            unreadOnly = unreadOnly,
            mostRecentOnly = mostRecent,
            limit = if (mostRecent) 1 else 10
        )
    }

    /**
     * Searches permitted SMS messages on Dispatchers.IO using parameterized ContentResolver queries.
     * Also accepts optional in-memory notification items captured during the current opt-in session.
     */
    suspend fun search(
        query: MessageSearchQuery,
        sessionNotifications: List<PhoneMessageRecord> = emptyList()
    ): MessageSearchResult = withContext(Dispatchers.IO) {
        val smsAllowed = hasReadSmsPermission()
        val smsRecords = if (smsAllowed) querySmsProvider(query) else emptyList()
        val combined = (smsRecords + sessionNotifications)
            .distinctBy { "${it.source}:${it.id}" }

        val filtered = filterRecords(combined, query)
            .sortedByDescending { it.timestampMs }
            .take(query.limit)

        if (!smsAllowed && sessionNotifications.isEmpty()) {
            return@withContext MessageSearchResult(
                query = query,
                matches = emptyList(),
                permissionMissing = Manifest.permission.READ_SMS,
                sourceNote = "SMS history permission not granted; Notification Listener does not provide full past SMS history.",
                summary = "To search your past text messages, please grant SMS reading permission (READ_SMS). PICO searches strictly on your device and never uploads your messages."
            )
        }

        val sourceLabel = when {
            smsAllowed && sessionNotifications.isNotEmpty() -> "SMS provider + active notification session"
            smsAllowed -> "Android SMS provider (local only)"
            else -> "Active notification session only (grant READ_SMS for full SMS history)"
        }

        val summary = if (filtered.isEmpty()) {
            "I found no matching messages in $sourceLabel."
        } else {
            val fmt = SimpleDateFormat("MMM d, HH:mm", Locale.getDefault())
            val lines = filtered.mapIndexed { idx, msg ->
                val who = msg.senderName.ifBlank { msg.senderAddress.ifBlank { "Unknown" } }
                val dir = when (msg.direction) {
                    MessageDirection.INCOMING -> "Incoming"
                    MessageDirection.OUTGOING -> "Outgoing"
                    MessageDirection.UNKNOWN -> "Message"
                }
                val src = if (msg.source == MessageSource.SMS_PROVIDER) "SMS" else (msg.appLabel ?: "Notification")
                val dateStr = fmt.format(Date(msg.timestampMs))
                val readTag = when (msg.isRead) {
                    false -> " [Unread]"
                    else -> ""
                }
                val snippet = msg.body.replace(Regex("\\s+"), " ").trim().take(180)
                "${idx + 1}. [$src · $dir$readTag · $dateStr] $who: \"$snippet\""
            }
            "Found ${filtered.size} matching message(s) ($sourceLabel):\n" + lines.joinToString("\n")
        }

        MessageSearchResult(
            query = query,
            matches = filtered,
            permissionMissing = if (!smsAllowed) Manifest.permission.READ_SMS else null,
            sourceNote = sourceLabel,
            summary = summary
        )
    }

    /**
     * Pure in-memory filter exposed for isolated unit testing.
     */
    fun filterRecords(records: List<PhoneMessageRecord>, query: MessageSearchQuery): List<PhoneMessageRecord> {
        return records.filter { msg ->
            if (query.direction != null && msg.direction != query.direction) return@filter false
            if (query.unreadOnly && msg.isRead != false) return@filter false
            if (query.startTimeMs != null && msg.timestampMs < query.startTimeMs) return@filter false
            if (query.endTimeMs != null && msg.timestampMs > query.endTimeMs) return@filter false

            if (!query.senderQuery.isNullOrBlank()) {
                val s = query.senderQuery.lowercase(Locale.ROOT)
                val matchesSender = msg.senderName.lowercase(Locale.ROOT).contains(s) ||
                    msg.senderAddress.lowercase(Locale.ROOT).contains(s)
                if (!matchesSender) return@filter false
            }

            if (!query.phoneNumberQuery.isNullOrBlank()) {
                val targetDigits = query.phoneNumberQuery.filter { it.isDigit() }
                val addrDigits = msg.senderAddress.filter { it.isDigit() }
                if (targetDigits.isNotEmpty() && !addrDigits.contains(targetDigits)) return@filter false
            }

            if (!query.providerQuery.isNullOrBlank()) {
                val p = query.providerQuery.lowercase(Locale.ROOT)
                val hay = "${msg.senderName} ${msg.senderAddress} ${msg.body}".lowercase(Locale.ROOT)
                if (!hay.contains(p)) return@filter false
            }

            if (!query.keyword.isNullOrBlank()) {
                val k = query.keyword.lowercase(Locale.ROOT)
                val hay = "${msg.senderName} ${msg.body}".lowercase(Locale.ROOT)
                if (!hay.contains(k)) return@filter false
            }

            if (!query.amountQuery.isNullOrBlank()) {
                val digits = query.amountQuery.replace(Regex("[^0-9.]"), "")
                if (digits.isNotEmpty() && !msg.body.contains(digits)) return@filter false
            }

            true
        }
    }

    private fun querySmsProvider(query: MessageSearchQuery): List<PhoneMessageRecord> {
        val clauses = mutableListOf<String>()
        val args = mutableListOf<String>()

        if (query.startTimeMs != null) {
            clauses.add("${Telephony.Sms.DATE} >= ?")
            args.add(query.startTimeMs.toString())
        }
        if (query.endTimeMs != null) {
            clauses.add("${Telephony.Sms.DATE} <= ?")
            args.add(query.endTimeMs.toString())
        }
        if (query.direction == MessageDirection.INCOMING) {
            clauses.add("${Telephony.Sms.TYPE} = ?")
            args.add(Telephony.Sms.MESSAGE_TYPE_INBOX.toString())
        } else if (query.direction == MessageDirection.OUTGOING) {
            clauses.add("${Telephony.Sms.TYPE} = ?")
            args.add(Telephony.Sms.MESSAGE_TYPE_SENT.toString())
        }
        if (query.unreadOnly) {
            clauses.add("${Telephony.Sms.READ} = 0")
        }
        if (!query.keyword.isNullOrBlank()) {
            clauses.add("${Telephony.Sms.BODY} LIKE ?")
            args.add("%${query.keyword}%")
        }

        val selection = if (clauses.isEmpty()) null else clauses.joinToString(" AND ")
        val selectionArgs = if (args.isEmpty()) null else args.toTypedArray()
        val projection = arrayOf(
            Telephony.Sms._ID,
            Telephony.Sms.THREAD_ID,
            Telephony.Sms.ADDRESS,
            Telephony.Sms.BODY,
            Telephony.Sms.DATE,
            Telephony.Sms.TYPE,
            Telephony.Sms.READ
        )

        val contactCache = mutableMapOf<String, String>()
        val out = mutableListOf<PhoneMessageRecord>()
        runCatching {
            context.contentResolver.query(
                Telephony.Sms.CONTENT_URI,
                projection,
                selection,
                selectionArgs,
                "${Telephony.Sms.DATE} DESC"
            )?.use { cursor ->
                val maxScan = if (query.senderQuery != null || query.providerQuery != null) 250 else 80
                var scanned = 0
                while (cursor.moveToNext() && scanned < maxScan) {
                    scanned++
                    val id = cursor.getString(0).orEmpty()
                    val threadId = cursor.getString(1)
                    val address = cursor.getString(2).orEmpty()
                    val body = cursor.getString(3).orEmpty()
                    val dateMs = cursor.getLong(4)
                    val type = cursor.getInt(5)
                    val isRead = cursor.getInt(6) == 1
                    val resolvedName = contactCache.getOrPut(address) {
                        resolveContactName(address)
                    }
                    val direction = when (type) {
                        Telephony.Sms.MESSAGE_TYPE_INBOX -> MessageDirection.INCOMING
                        Telephony.Sms.MESSAGE_TYPE_SENT -> MessageDirection.OUTGOING
                        else -> MessageDirection.UNKNOWN
                    }
                    out.add(
                        PhoneMessageRecord(
                            id = id,
                            source = MessageSource.SMS_PROVIDER,
                            direction = direction,
                            senderName = resolvedName,
                            senderAddress = address,
                            threadId = threadId,
                            body = body,
                            timestampMs = dateMs,
                            isRead = isRead,
                            messageTypeLabel = "SMS"
                        )
                    )
                }
            }
        }
        return out
    }

    private fun resolveContactName(address: String): String {
        if (address.isBlank() || !hasReadContactsPermission()) return ""
        return runCatching {
            val lookupUri = ContactsContract.PhoneLookup.CONTENT_FILTER_URI
                .buildUpon()
                .appendPath(address)
                .build()
            context.contentResolver.query(
                lookupUri,
                arrayOf(ContactsContract.PhoneLookup.DISPLAY_NAME),
                null,
                null,
                null
            )?.use { c ->
                if (c.moveToFirst()) c.getString(0).orEmpty() else ""
            }.orEmpty()
        }.getOrDefault("")
    }

    private fun dayRange(nowMs: Long, dayOffset: Int): Pair<Long, Long> {
        val cal = Calendar.getInstance().apply {
            timeInMillis = nowMs
            add(Calendar.DAY_OF_YEAR, dayOffset)
            set(Calendar.HOUR_OF_DAY, 0)
            set(Calendar.MINUTE, 0)
            set(Calendar.SECOND, 0)
            set(Calendar.MILLISECOND, 0)
        }
        val start = cal.timeInMillis
        cal.add(Calendar.DAY_OF_YEAR, 1)
        val end = cal.timeInMillis - 1L
        return start to end
    }
}

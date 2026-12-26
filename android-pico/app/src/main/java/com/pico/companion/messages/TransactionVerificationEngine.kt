package com.pico.companion.messages

/**
 * Pure, deterministic transaction & airtime evidence evaluator.
 * Strictly separates:
 *  1. INITIATED_ONLY — sender/user said they sent or started a transaction.
 *  2. TRANSACTION_COMPLETED — provider confirmed a debit/purchase/transfer completed.
 *  3. RECIPIENT_RECEIVED_CONFIRMED — explicit confirmation that recipient received airtime/funds/delivery.
 *  4. INCONCLUSIVE_OR_MISSING — insufficient or ambiguous evidence.
 *
 * Never fabricates references, amounts, or delivery status.
 */
object TransactionVerificationEngine {

    private val refPattern = Regex(
        "\\b(?:ref(?:erence)?|txn|tx|trans(?:action)?\\s*(?:id|no|num(?:ber)?)|receipt|confirmation\\s*(?:code|no|id))\\s*[:#-]?\\s*([A-Z0-9-]{5,24})\\b",
        RegexOption.IGNORE_CASE
    )
    private val amountPattern = Regex(
        "(?:\\b(?:USD|EUR|GBP|KES|NGN|GHS|ZAR|UGX|TZS|RWF|BWP|XOF|XAF|MWK|ZMW|INR|PHP|CAD|AUD|JMD|TTD|BBD|GYD|SRD|EC\\$|S\\$|R)\\s*\\d+(?:[.,]\\d{1,2})?\\b|[\\$\\u00A3\\u20AC\\u20A6\\u20B5\\u20B9]\\s*\\d+(?:[.,]\\d{1,2})?\\b|\\b\\d+(?:[.,]\\d{1,2})?\\s*(?:dollars?|pounds?|euros?|shillings?|naira|cedis?|rands?|airtime|credit)\\b)",
        RegexOption.IGNORE_CASE
    )

    private val receivedEvidencePatterns = listOf(
        Regex("\\b(?:you have received|you received|credited to your|added to your|topped up|recharge successful.*your (?:account|number|balance)|new (?:airtime|main) balance|bundle activated|has been credited|delivered to you|arrived on your)\\b", RegexOption.IGNORE_CASE),
        Regex("\\b(?:airtime|credit|top[- ]?up|data)\\b.*\\b(?:received|credited|loaded|active|available)\\b", RegexOption.IGNORE_CASE)
    )

    private val completedPatterns = listOf(
        Regex("\\b(?:transaction (?:completed|successful|confirmed)|payment (?:successful|confirmed|complete)|purchase (?:successful|confirmed|complete)|successfully (?:sent|purchased|bought|recharged)|confirmed\\.)\\b", RegexOption.IGNORE_CASE),
        Regex("\\b(?:receipt|confirmation)\\b.*\\b(?:paid|sent|bought|completed)\\b", RegexOption.IGNORE_CASE)
    )

    private val initiatedOnlyPatterns = listOf(
        Regex("\\b(?:i sent|just sent|sending you|initiated|pending|processing|queued|submitted|trying to send|on the way|will send|have sent)\\b", RegexOption.IGNORE_CASE)
    )

    private val networkSenderHints = listOf(
        "mtn", "airtel", "vodacom", "vodafone", "safaricom", "mpesa", "m-pesa",
        "glo", "9mobile", "digicel", "flow", "lime", "t-mobile", "verizon",
        "at&t", "orange", "telecel", "telkom", "econet", "netone", "cellc",
        "carrier", "network", "recharge", "airtime", "topup", "top-up"
    )

    fun verify(topic: String, messages: List<PhoneMessageRecord>): TransactionVerificationReport {
        val normalizedTopic = topic.trim().ifBlank { "transaction" }
        val topicTerms = normalizedTopic.lowercase()
            .split(Regex("[^a-z0-9]+"))
            .filter { it.length >= 3 && it !in setOf("did", "the", "receive", "received", "got", "get", "my", "check", "for", "was", "has") }

        val relevant = messages
            .filter { msg ->
                val text = "${msg.senderName} ${msg.senderAddress} ${msg.body}".lowercase()
                if (topicTerms.isEmpty()) {
                    networkSenderHints.any { text.contains(it) } ||
                        amountPattern.containsMatchIn(msg.body) ||
                        text.contains("airtime") ||
                        text.contains("transaction") ||
                        text.contains("confirm")
                } else {
                    topicTerms.any { text.contains(it) } ||
                        (topicTerms.any { it.contains("airtime") || it.contains("credit") || it.contains("top") } &&
                            (text.contains("recharge") || text.contains("top-up") || text.contains("topup") ||
                                text.contains("bundle") || text.contains("balance") ||
                                networkSenderHints.any { text.contains(it) }))
                }
            }
            .sortedByDescending { it.timestampMs }

        if (relevant.isEmpty()) {
            return TransactionVerificationReport(
                topic = normalizedTopic,
                stage = TransactionEvidenceStage.INCONCLUSIVE_OR_MISSING,
                summary = "I could not find any messages mentioning $normalizedTopic, so I cannot confirm whether it was received.",
                whatWasFound = emptyList(),
                whatRemainsUnverified = "No matching provider notification, purchase receipt, or recipient confirmation was found in the permitted messages.",
                references = emptyList(),
                amounts = emptyList(),
                evidenceMessages = emptyList()
            )
        }

        val refs = mutableSetOf<String>()
        val amounts = mutableSetOf<String>()
        val foundNotes = mutableListOf<String>()

        var hasReceived = false
        var hasCompleted = false
        var hasInitiated = false

        relevant.take(10).forEach { msg ->
            val fromProvider = isLikelyNetworkOrProvider(msg)
            refPattern.findAll(msg.body).forEach { refs.add(it.groupValues[1]) }
            amountPattern.findAll(msg.body).forEach { amounts.add(it.value.trim()) }

            val body = msg.body
            val looksReceived = receivedEvidencePatterns.any { it.containsMatchIn(body) } &&
                (fromProvider || msg.direction == MessageDirection.INCOMING)
            val looksCompleted = completedPatterns.any { it.containsMatchIn(body) }
            val looksInitiated = initiatedOnlyPatterns.any { it.containsMatchIn(body) }

            val stageTag = when {
                looksReceived && fromProvider -> {
                    hasReceived = true
                    "Recipient receipt confirmed by provider"
                }
                looksCompleted -> {
                    hasCompleted = true
                    "Transaction completed notice"
                }
                looksInitiated -> {
                    hasInitiated = true
                    "Initiated / sender claim only"
                }
                looksReceived -> {
                    // Informal non-provider message claiming receipt is NOT definitive proof
                    hasInitiated = true
                    "Unverified mention of receipt (not a provider confirmation)"
                }
                else -> "Related message"
            }

            val sender = msg.senderName.ifBlank { msg.senderAddress.ifBlank { "Unknown sender" } }
            val snippet = body.replace(Regex("\\s+"), " ").trim().take(120)
            foundNotes.add("$stageTag — from $sender: \"$snippet\"")
        }

        val finalStage = when {
            hasReceived -> TransactionEvidenceStage.RECIPIENT_RECEIVED_CONFIRMED
            hasCompleted -> TransactionEvidenceStage.TRANSACTION_COMPLETED
            hasInitiated -> TransactionEvidenceStage.INITIATED_ONLY
            else -> TransactionEvidenceStage.INCONCLUSIVE_OR_MISSING
        }

        val summary: String
        val unverified: String
        when (finalStage) {
            TransactionEvidenceStage.RECIPIENT_RECEIVED_CONFIRMED -> {
                summary = "Yes — I found a provider confirmation indicating the $normalizedTopic was received or credited."
                unverified = "Verify your current phone balance directly if the message timestamp looks old."
            }
            TransactionEvidenceStage.TRANSACTION_COMPLETED -> {
                summary = "A transaction appears completed, but I did NOT find a separate confirmation proving the recipient balance received the $normalizedTopic."
                unverified = "Whether the recipient actually received the benefit remains unverified by provider balance/credit confirmation."
            }
            TransactionEvidenceStage.INITIATED_ONLY -> {
                summary = "I only found a message stating the $normalizedTopic was sent or initiated. That does NOT prove it was received."
                unverified = "No completed transaction receipt or network-provider credit confirmation was found."
            }
            TransactionEvidenceStage.INCONCLUSIVE_OR_MISSING -> {
                summary = "I found related messages, but they are inconclusive and do not prove whether the $normalizedTopic was received."
                unverified = "Need a network-provider confirmation, transaction reference, or balance update message."
            }
        }

        return TransactionVerificationReport(
            topic = normalizedTopic,
            stage = finalStage,
            summary = summary,
            whatWasFound = foundNotes,
            whatRemainsUnverified = unverified,
            references = refs.toList(),
            amounts = amounts.toList(),
            evidenceMessages = relevant.take(10)
        )
    }

    private fun isLikelyNetworkOrProvider(msg: PhoneMessageRecord): Boolean {
        val hay = "${msg.senderName} ${msg.senderAddress} ${msg.appLabel.orEmpty()}".lowercase()
        if (networkSenderHints.any { hay.contains(it) }) return true
        // Short numeric sender codes (e.g. 100, 121, 555, 8888) are commonly carrier/provider alerts
        val addr = msg.senderAddress.trim()
        return addr.matches(Regex("^\\d{3,6}$"))
    }
}

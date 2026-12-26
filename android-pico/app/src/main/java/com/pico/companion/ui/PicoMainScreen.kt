package com.pico.companion.ui

import android.Manifest
import android.content.Context
import android.graphics.Bitmap
import android.net.Uri
import android.provider.OpenableColumns
import android.util.Base64
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.ArrowUpward
import androidx.compose.material.icons.filled.AttachFile
import androidx.compose.material.icons.filled.AudioFile
import androidx.compose.material.icons.filled.CameraAlt
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Description
import androidx.compose.material.icons.filled.GraphicEq
import androidx.compose.material.icons.filled.Image
import androidx.compose.material.icons.filled.Menu
import androidx.compose.material.icons.filled.Mic
import androidx.compose.material.icons.filled.Pause
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Stop
import androidx.compose.material.icons.filled.VideoFile
import androidx.compose.material3.Button
import androidx.compose.material3.DrawerValue
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalDrawerSheet
import androidx.compose.material3.ModalNavigationDrawer
import androidx.compose.material3.NavigationDrawerItem
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.rememberDrawerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.core.content.FileProvider
import com.pico.companion.R
import com.pico.companion.attachments.AttachmentCategory
import com.pico.companion.attachments.AttachmentClassifier
import com.pico.companion.attachments.AttachmentProcessingStatus
import com.pico.companion.attachments.AttachmentStorage
import com.pico.companion.attachments.DocumentIntelligenceEngine
import com.pico.companion.attachments.MediaAnalysisEngine
import com.pico.companion.attachments.PendingAttachment
import com.pico.companion.attachments.StoredMessageAttachment
import com.pico.companion.core.PicoCore
import com.pico.companion.developer.DeveloperGestureDetector
import com.pico.companion.intelligence.InlineImagePayload
import com.pico.companion.messages.MessageAwarenessPreferences
import com.pico.companion.voice.LiveVoiceSessionState
import com.pico.companion.voice.SpeechOutputCoordinator
import com.pico.companion.voice.VoiceConversationManager
import com.pico.companion.voice.VoiceConversationState
import com.pico.companion.voice.VoiceModelManager
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.decodeFromString
import kotlinx.serialization.json.Json
import java.io.ByteArrayOutputStream
import java.io.File

private enum class PendingMicTarget {
    DICTATION,
    LIVE_VOICE
}

private data class PreviewRequest(
    val attachments: List<PendingAttachment>,
    val initialIndex: Int
)

private val attachmentJsonParser = Json { ignoreUnknownKeys = true }

/**
 * Primary accessible conversation screen for PICO Android.
 * Deliberately free of developer telemetry, routing JSON, or technical clutter.
 * Hidden Developer Settings gesture uses silent DeveloperGestureDetector (8 taps, 2000ms / 500ms).
 * Keeps the navigation drawer strictly to 5 everyday items; Voices & Offline Models opens from Settings.
 * Preserves the approved (+) attachment picker DropdownMenu identically.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PicoMainScreen(
    picoCore: PicoCore,
    voiceManager: VoiceConversationManager,
    speechOutput: SpeechOutputCoordinator,
    voiceModelManager: VoiceModelManager,
    documentEngine: DocumentIntelligenceEngine,
    mediaEngine: MediaAnalysisEngine,
    attachmentStorage: AttachmentStorage,
    messageAwarenessPrefs: MessageAwarenessPreferences? = null
) {
    val context = LocalContext.current
    val drawerState = rememberDrawerState(DrawerValue.Closed)
    val listState = rememberLazyListState()
    val composerScrollState = rememberScrollState()
    val scope = rememberCoroutineScope()

    val activeConvId by picoCore.activeConversationId.collectAsState()
    val messagesFlow = remember(activeConvId) {
        activeConvId?.let { picoCore.observeMessages(it) } ?: flowOf(emptyList())
    }
    val messages by messagesFlow.collectAsState(initial = emptyList())
    val pending by picoCore.pendingConfirmation.collectAsState()
    val isProcessing by picoCore.isProcessing.collectAsState()

    val voiceState by voiceManager.conversationState.collectAsState()
    val isDictating by voiceManager.isDictating.collectAsState()
    val draftTranscript by voiceManager.draftTranscript.collectAsState()
    val partialTranscript by voiceManager.partialTranscript.collectAsState()
    val statusMessage by voiceManager.statusMessage.collectAsState()
    val ttsAvailability by voiceManager.ttsAvailability.collectAsState()
    val currentSentence by voiceManager.currentSentenceIndex.collectAsState()
    val totalSentences by voiceManager.totalSentences.collectAsState()

    // Dedicated Live Voice-Chat state
    val liveSessionActive by voiceManager.liveSessionActive.collectAsState()
    val liveSessionState by voiceManager.liveSessionState.collectAsState()
    val liveUserTranscript by voiceManager.liveUserTranscript.collectAsState()
    val provisionalVoiceMessage by voiceManager.provisionalVoiceMessage.collectAsState()
    val liveSessionError by voiceManager.liveSessionError.collectAsState()
    val rmsDb by voiceManager.rmsDb.collectAsState()

    var showDeveloperSettings by remember { mutableStateOf(false) }
    var showVoiceSettings by remember { mutableStateOf(false) }
    var showAttachMenu by remember { mutableStateOf(false) }
    var pendingAttachments by remember { mutableStateOf<List<PendingAttachment>>(emptyList()) }
    var pendingCameraUri by remember { mutableStateOf<Uri?>(null) }
    var attachmentNotice by remember { mutableStateOf<String?>(null) }
    var previewRequest by remember { mutableStateOf<PreviewRequest?>(null) }
    var pendingMicTarget by remember { mutableStateOf(PendingMicTarget.DICTATION) }
    var logoTapTimestamps by remember { mutableStateOf(DeveloperGestureDetector.reset()) }

    fun ingestUris(uris: List<Uri>) {
        if (uris.isEmpty()) return
        attachmentNotice = null
        scope.launch {
            for (uri in uris) {
                val (displayName, sizeBytes, mimeType) = withContext(Dispatchers.IO) {
                    val (name, size) = queryFileMeta(context, uri)
                    val mime = context.contentResolver.getType(uri).orEmpty()
                    Triple(name, size, mime)
                }
                val category = AttachmentClassifier.classify(mimeType, displayName)
                val assetId = picoCore.nextMediaAssetId()

                val initial = PendingAttachment(
                    assetId = assetId,
                    uriString = uri.toString(),
                    displayName = displayName,
                    mimeType = mimeType,
                    sizeBytes = sizeBytes,
                    category = category,
                    status = AttachmentProcessingStatus.PROCESSING,
                    summaryNote = "Saving & inspecting locally…"
                )
                pendingAttachments = pendingAttachments + initial

                // Copy into PICO-managed filesDir/pico_media/ so previews persist across navigation & restarts.
                val persisted = attachmentStorage.persistAttachment(
                    sourceUri = uri,
                    assetId = assetId,
                    displayName = displayName,
                    mimeType = mimeType
                ).getOrNull()

                val durableUri = persisted?.providerUriString?.let { Uri.parse(it) } ?: uri
                val durablePath = persisted?.localPath.orEmpty()
                val finalSize = persisted?.sizeBytes ?: sizeBytes
                val withStorage = initial.copy(
                    uriString = durableUri.toString(),
                    localPath = durablePath,
                    sizeBytes = finalSize
                )

                val processed = when (category) {
                    AttachmentCategory.DOCUMENT, AttachmentCategory.ARCHIVE -> {
                        val result = documentEngine.extract(durableUri, displayName, mimeType)
                        withStorage.copy(
                            status = result.status,
                            extractedText = result.extractedText,
                            summaryNote = result.summaryNote,
                            metadata = result.metadata
                        )
                    }
                    AttachmentCategory.VIDEO -> {
                        val meta = mediaEngine.inspectMedia(durableUri, isVideo = true)
                        withStorage.copy(
                            status = AttachmentProcessingStatus.EXTRACTED,
                            summaryNote = meta.humanSummary
                        )
                    }
                    AttachmentCategory.AUDIO -> {
                        val meta = mediaEngine.inspectMedia(durableUri, isVideo = false)
                        withStorage.copy(
                            status = AttachmentProcessingStatus.UNSUPPORTED_PARSER,
                            summaryNote = meta.humanSummary
                        )
                    }
                    AttachmentCategory.IMAGE -> {
                        withStorage.copy(
                            status = AttachmentProcessingStatus.ATTACHED,
                            summaryNote = "Image ready (${formatReadableSize(finalSize)}). Tap to preview."
                        )
                    }
                    AttachmentCategory.OTHER -> {
                        withStorage.copy(
                            status = AttachmentProcessingStatus.UNSUPPORTED_PARSER,
                            summaryNote = "Attached safely (${formatReadableSize(finalSize)}). No local text parser for this type."
                        )
                    }
                }

                pendingAttachments = pendingAttachments.map {
                    if (it.assetId == assetId) processed else it
                }
            }
        }
    }

    val micPermissionLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestPermission()
    ) { granted ->
        if (granted) {
            when (pendingMicTarget) {
                PendingMicTarget.DICTATION -> voiceManager.startDictation()
                PendingMicTarget.LIVE_VOICE -> voiceManager.startVoiceSession()
            }
        } else {
            voiceManager.onPermissionDenied()
        }
    }

    val takePictureLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.TakePicture()
    ) { success ->
        val uri = pendingCameraUri
        pendingCameraUri = null
        if (success && uri != null) {
            ingestUris(listOf(uri))
        }
    }

    val cameraPermissionLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestPermission()
    ) { granted ->
        if (granted) {
            val uri = createTempCaptureUri(context)
            if (uri != null) {
                pendingCameraUri = uri
                takePictureLauncher.launch(uri)
            } else {
                attachmentNotice = "Could not create a temporary camera file."
            }
        } else {
            attachmentNotice = "Camera permission is required to take a picture."
        }
    }

    val pickImagesLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.PickMultipleVisualMedia(maxItems = 5)
    ) { uris -> ingestUris(uris) }

    val pickVideosLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.PickMultipleVisualMedia(maxItems = 3)
    ) { uris -> ingestUris(uris) }

    val openDocumentsLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.OpenMultipleDocuments()
    ) { uris -> ingestUris(uris) }

    fun submitMessage() {
        val text = draftTranscript.trim()
        val atts = pendingAttachments
        if (text.isEmpty() && atts.isEmpty()) return

        if (isDictating) {
            voiceManager.cancelDictation()
        }
        voiceManager.updateDraftTranscript("")
        pendingAttachments = emptyList()
        attachmentNotice = null

        scope.launch {
            val inlineImages = withContext(Dispatchers.IO) {
                atts.filter { it.category == AttachmentCategory.IMAGE }
                    .take(3)
                    .mapNotNull { att ->
                        encodeImageForProxy(
                            attachmentStorage = attachmentStorage,
                            uri = Uri.parse(att.uriString),
                            localPath = att.localPath
                        )
                    }
            }
            picoCore.handleUserInputWithAttachments(
                rawInput = text,
                attachments = atts,
                inlineImages = inlineImages,
                speakReply = true
            )
        }
    }

    // Keep latest message or growing provisional transcript visible
    LaunchedEffect(messages.size, provisionalVoiceMessage?.content) {
        val targetIndex = messages.size + (if (provisionalVoiceMessage != null) 1 else 0) - 1
        if (targetIndex >= 0) {
            listState.animateScrollToItem(targetIndex)
        }
    }

    // Always reset the hidden gesture sequence when the drawer closes.
    LaunchedEffect(drawerState.isOpen) {
        if (!drawerState.isOpen) {
            logoTapTimestamps = DeveloperGestureDetector.reset()
        }
    }

    if (showDeveloperSettings) {
        DeveloperSettingsScreen(onBack = { showDeveloperSettings = false })
        return
    }

    if (showVoiceSettings) {
        VoiceManagementScreen(
            speechOutput = speechOutput,
            modelManager = voiceModelManager,
            messageAwarenessPrefs = messageAwarenessPrefs,
            onBack = { showVoiceSettings = false }
        )
        return
    }

    fun closeDrawerAndResetGesture() {
        logoTapTimestamps = DeveloperGestureDetector.reset()
        scope.launch { drawerState.close() }
    }

    ModalNavigationDrawer(
        drawerState = drawerState,
        drawerContent = {
            ModalDrawerSheet {
                Column(modifier = Modifier.padding(16.dp)) {
                    // Silent, discreet 8-tap gesture — zero hints, zero counters, zero announcements.
                    Text(
                        text = stringResource(R.string.app_name),
                        style = MaterialTheme.typography.titleLarge,
                        modifier = Modifier.clickable(
                            interactionSource = remember { MutableInteractionSource() },
                            indication = null
                        ) {
                            val result = DeveloperGestureDetector.registerTap(
                                previousTimestamps = logoTapTimestamps,
                                nowMs = System.currentTimeMillis()
                            )
                            logoTapTimestamps = result.timestamps
                            if (result.triggered) {
                                logoTapTimestamps = DeveloperGestureDetector.reset()
                                showDeveloperSettings = true
                                scope.launch { drawerState.close() }
                            }
                        }
                    )
                    Spacer(Modifier.height(16.dp))
                    NavigationDrawerItem(
                        label = { Text("New conversation") },
                        selected = false,
                        onClick = {
                            logoTapTimestamps = DeveloperGestureDetector.reset()
                            pendingAttachments = emptyList()
                            scope.launch {
                                picoCore.startNewConversation()
                                drawerState.close()
                            }
                        }
                    )
                    NavigationDrawerItem(
                        label = { Text("Conversation history") },
                        selected = false,
                        onClick = { closeDrawerAndResetGesture() }
                    )
                    NavigationDrawerItem(
                        label = { Text("My files and media") },
                        selected = false,
                        onClick = { closeDrawerAndResetGesture() }
                    )
                    NavigationDrawerItem(
                        label = { Text("Settings") },
                        selected = false,
                        onClick = {
                            logoTapTimestamps = DeveloperGestureDetector.reset()
                            showVoiceSettings = true
                            scope.launch { drawerState.close() }
                        }
                    )
                    NavigationDrawerItem(
                        label = { Text("Help") },
                        selected = false,
                        onClick = { closeDrawerAndResetGesture() }
                    )
                    Spacer(Modifier.weight(1f))
                    Text(
                        stringResource(R.string.dedication_line),
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                    Text(
                        stringResource(R.string.creator_credit),
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                    Text(
                        stringResource(R.string.ai_credit),
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
            }
        }
    ) {
        Scaffold(
            topBar = {
                TopAppBar(
                    title = { Text(stringResource(R.string.app_name)) },
                    navigationIcon = {
                        IconButton(onClick = { scope.launch { drawerState.open() } }) {
                            Icon(Icons.Default.Menu, contentDescription = "Open menu")
                        }
                    }
                )
            }
        ) { innerPadding ->
            Column(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(innerPadding)
                    .imePadding()
            ) {
                LazyColumn(
                    state = listState,
                    modifier = Modifier
                        .weight(1f)
                        .fillMaxWidth(),
                    contentPadding = PaddingValues(16.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp)
                ) {
                    if (messages.isEmpty()) {
                        item {
                            Surface(
                                color = MaterialTheme.colorScheme.surface,
                                shape = RoundedCornerShape(16.dp)
                            ) {
                                Text(
                                    text = "Hello. Tell me what you would like to do, such as turning on the flashlight, checking the battery, doing a quick calculation, or tap + to attach photos and documents.",
                                    modifier = Modifier.padding(16.dp),
                                    style = MaterialTheme.typography.bodyLarge
                                )
                            }
                        }
                    } else {
                        items(messages, key = { it.id }) { msg ->
                            val isUser = msg.role == "user"
                            val parsedAttachments = remember(msg.id, msg.attachmentsJson) {
                                parseStoredAttachments(msg.attachmentsJson)
                            }
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = if (isUser) Arrangement.End else Arrangement.Start
                            ) {
                                Surface(
                                    color = if (isUser) {
                                        MaterialTheme.colorScheme.primaryContainer
                                    } else {
                                        MaterialTheme.colorScheme.surface
                                    },
                                    shape = RoundedCornerShape(16.dp)
                                ) {
                                    Column(modifier = Modifier.padding(14.dp)) {
                                        if (parsedAttachments.isNotEmpty()) {
                                            Column(
                                                verticalArrangement = Arrangement.spacedBy(6.dp),
                                                modifier = Modifier.padding(bottom = if (msg.content.isNotBlank()) 8.dp else 0.dp)
                                            ) {
                                                parsedAttachments.forEachIndexed { idx, att ->
                                                    SentAttachmentCard(
                                                        attachment = att,
                                                        onClick = {
                                                            previewRequest = PreviewRequest(
                                                                attachments = parsedAttachments,
                                                                initialIndex = idx
                                                            )
                                                        }
                                                    )
                                                }
                                            }
                                        }
                                        if (msg.content.isNotBlank()) {
                                            Text(
                                                text = msg.content,
                                                style = MaterialTheme.typography.bodyLarge
                                            )
                                        }
                                    }
                                }
                            }
                        }
                    }

                    // Incremental live voice transcript bubble (replaced into same ID on Room commit)
                    val provisional = provisionalVoiceMessage
                    if (provisional != null &&
                        provisional.content.isNotBlank() &&
                        messages.none { it.id == provisional.id }
                    ) {
                        item(key = "provisional_${provisional.id}") {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.End
                            ) {
                                Surface(
                                    color = MaterialTheme.colorScheme.primaryContainer.copy(alpha = 0.92f),
                                    shape = RoundedCornerShape(16.dp)
                                ) {
                                    Column(modifier = Modifier.padding(14.dp)) {
                                        val phaseLabel = when (provisional.phase) {
                                            "recovering" -> "Continuing…"
                                            "finalising" -> "Finalising…"
                                            "submitting" -> "Sending…"
                                            else -> "Listening…"
                                        }
                                        Text(
                                            text = phaseLabel,
                                            style = MaterialTheme.typography.labelSmall,
                                            color = Color(0xFF0F6270),
                                            fontWeight = FontWeight.Medium
                                        )
                                        Spacer(Modifier.height(4.dp))
                                        Text(
                                            text = provisional.content,
                                            style = MaterialTheme.typography.bodyLarge
                                        )
                                    }
                                }
                            }
                        }
                    }
                }

                pending?.let { confirmation ->
                    Surface(
                        color = MaterialTheme.colorScheme.surfaceVariant,
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 16.dp, vertical = 8.dp),
                        shape = RoundedCornerShape(14.dp)
                    ) {
                        Column(modifier = Modifier.padding(16.dp)) {
                            Text(confirmation.prompt, style = MaterialTheme.typography.bodyLarge)
                            Spacer(Modifier.height(12.dp))
                            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                                Button(onClick = { scope.launch { picoCore.confirmPendingAction(true) } }) {
                                    Text("Confirm")
                                }
                                OutlinedButton(onClick = { scope.launch { picoCore.confirmPendingAction(false) } }) {
                                    Text("Cancel")
                                }
                            }
                        }
                    }
                }

                // Subtle visual separation between scrollable message history and composer
                HorizontalDivider(thickness = 1.dp, color = Color(0xFFE0E5EB))

                // Dedicated Dictation Recording Bar (separate from Live Voice-Chat, calm PICO teal)
                if (isDictating && !liveSessionActive) {
                    Surface(
                        color = Color(0xFFE8F2F4),
                        border = BorderStroke(1.dp, Color(0xFFB7D6DC)),
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 16.dp, vertical = 6.dp),
                        shape = RoundedCornerShape(14.dp)
                    ) {
                        Column(modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp)) {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.SpaceBetween
                            ) {
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    modifier = Modifier.weight(1f)
                                ) {
                                    Box(
                                        modifier = Modifier
                                            .size(10.dp)
                                            .background(Color(0xFF0F6270), CircleShape)
                                    )
                                    Spacer(Modifier.width(8.dp))
                                    Text(
                                        text = "Recording dictation…",
                                        style = MaterialTheme.typography.labelLarge,
                                        color = Color(0xFF0F6270)
                                    )
                                }
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    TextButton(onClick = { voiceManager.cancelDictation() }) {
                                        Text("Cancel", color = Color(0xFF525E6B))
                                    }
                                    Button(
                                        onClick = { voiceManager.stopDictation() },
                                        contentPadding = PaddingValues(horizontal = 12.dp, vertical = 4.dp)
                                    ) {
                                        Icon(
                                            Icons.Default.Stop,
                                            contentDescription = "Stop dictation",
                                            modifier = Modifier.size(16.dp)
                                        )
                                        Spacer(Modifier.width(4.dp))
                                        Text("Stop")
                                    }
                                }
                            }
                            if (partialTranscript.isNotBlank()) {
                                Spacer(Modifier.height(4.dp))
                                Text(
                                    text = partialTranscript,
                                    style = MaterialTheme.typography.bodyMedium,
                                    color = Color(0xFF14181F)
                                )
                            }
                        }
                    }
                } else if (!liveSessionActive) {
                    // Honest TTS playback / voice status bar (hidden during active voice chat — no pause clutter)
                    val showStatusBar = voiceState == VoiceConversationState.SPEAKING ||
                        voiceState == VoiceConversationState.PAUSED ||
                        voiceState == VoiceConversationState.ERROR ||
                        voiceState == VoiceConversationState.PERMISSION_REQUIRED ||
                        !statusMessage.isNullOrBlank() ||
                        ttsAvailability.missingData

                    if (showStatusBar) {
                        Surface(
                            color = MaterialTheme.colorScheme.surfaceVariant,
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(horizontal = 16.dp, vertical = 4.dp),
                            shape = RoundedCornerShape(12.dp)
                        ) {
                            Column(modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp)) {
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.SpaceBetween
                                ) {
                                    val label = when (voiceState) {
                                        VoiceConversationState.SPEAKING ->
                                            if (totalSentences > 1) "Speaking (${currentSentence + 1}/$totalSentences)"
                                            else "Speaking"
                                        VoiceConversationState.PAUSED ->
                                            if (totalSentences > 1) "Paused (${currentSentence + 1}/$totalSentences)"
                                            else "Paused"
                                        VoiceConversationState.ERROR -> statusMessage ?: "Voice error"
                                        VoiceConversationState.PERMISSION_REQUIRED -> statusMessage ?: "Microphone permission required"
                                        else -> statusMessage ?: "Ready"
                                    }
                                    Text(
                                        text = label,
                                        style = MaterialTheme.typography.bodyMedium,
                                        modifier = Modifier.weight(1f)
                                    )
                                    Row(verticalAlignment = Alignment.CenterVertically) {
                                        if (voiceState == VoiceConversationState.SPEAKING) {
                                            IconButton(onClick = { voiceManager.pauseSpeech() }) {
                                                Icon(Icons.Default.Pause, contentDescription = "Pause speech")
                                            }
                                            IconButton(onClick = { voiceManager.stopSpeech() }) {
                                                Icon(Icons.Default.Stop, contentDescription = "Stop speech")
                                            }
                                        }
                                        if (voiceState == VoiceConversationState.PAUSED) {
                                            IconButton(onClick = { voiceManager.resumeSpeech() }) {
                                                Icon(Icons.Default.PlayArrow, contentDescription = "Resume speech")
                                            }
                                            IconButton(onClick = { voiceManager.stopSpeech() }) {
                                                Icon(Icons.Default.Stop, contentDescription = "Stop speech")
                                            }
                                        }
                                    }
                                }

                                if (ttsAvailability.missingData) {
                                    TextButton(
                                        onClick = {
                                            runCatching {
                                                context.startActivity(voiceManager.createInstallVoiceDataIntent())
                                            }
                                        }
                                    ) {
                                        Text("Install offline voice data")
                                    }
                                }
                            }
                        }
                    }
                }

                attachmentNotice?.let { notice ->
                    Text(
                        text = notice,
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.error,
                        modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp)
                    )
                }

                // Tappable removable preview chips for pending attachments
                if (pendingAttachments.isNotEmpty()) {
                    LazyRow(
                        modifier = Modifier.fillMaxWidth(),
                        contentPadding = PaddingValues(horizontal = 16.dp, vertical = 6.dp),
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        items(pendingAttachments, key = { it.assetId }) { att ->
                            Surface(
                                color = MaterialTheme.colorScheme.surfaceVariant,
                                shape = RoundedCornerShape(12.dp),
                                modifier = Modifier.clickable {
                                    val idx = pendingAttachments.indexOfFirst { it.assetId == att.assetId }
                                        .coerceAtLeast(0)
                                    previewRequest = PreviewRequest(
                                        attachments = pendingAttachments,
                                        initialIndex = idx
                                    )
                                }
                            ) {
                                Row(
                                    modifier = Modifier.padding(start = 10.dp, end = 4.dp, top = 6.dp, bottom = 6.dp),
                                    verticalAlignment = Alignment.CenterVertically
                                ) {
                                    Icon(
                                        imageVector = categoryIcon(att.category),
                                        contentDescription = null,
                                        tint = Color(0xFF0F6270),
                                        modifier = Modifier.size(18.dp)
                                    )
                                    Spacer(Modifier.width(8.dp))
                                    Column(modifier = Modifier.width(142.dp)) {
                                        Text(
                                            text = att.displayName,
                                            style = MaterialTheme.typography.labelMedium,
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis
                                        )
                                        Text(
                                            text = "${formatReadableSize(att.sizeBytes)} · Tap to preview",
                                            style = MaterialTheme.typography.bodySmall,
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis
                                        )
                                    }
                                    IconButton(
                                        onClick = {
                                            pendingAttachments = pendingAttachments.filterNot { it.assetId == att.assetId }
                                        },
                                        modifier = Modifier.size(32.dp)
                                    ) {
                                        Icon(
                                            Icons.Default.Close,
                                            contentDescription = "Remove ${att.displayName}",
                                            modifier = Modifier.size(16.dp)
                                        )
                                    }
                                }
                            }
                        }
                    }
                }

                // Approved (+) attachment picker — IDENTICAL in both normal chat and active voice chat
                val attachButtonWithMenu: @Composable () -> Unit = {
                    Box {
                        IconButton(
                            onClick = { showAttachMenu = true },
                            modifier = Modifier.size(40.dp)
                        ) {
                            Icon(
                                Icons.Default.Add,
                                contentDescription = "Attach photo, video, audio, or document",
                                tint = Color(0xFF14181F)
                            )
                        }
                        DropdownMenu(
                            expanded = showAttachMenu,
                            onDismissRequest = { showAttachMenu = false }
                        ) {
                            DropdownMenuItem(
                                text = { Text("Take a picture") },
                                leadingIcon = { Icon(Icons.Default.CameraAlt, contentDescription = null) },
                                onClick = {
                                    showAttachMenu = false
                                    cameraPermissionLauncher.launch(Manifest.permission.CAMERA)
                                }
                            )
                            DropdownMenuItem(
                                text = { Text("Choose image") },
                                leadingIcon = { Icon(Icons.Default.Image, contentDescription = null) },
                                onClick = {
                                    showAttachMenu = false
                                    pickImagesLauncher.launch(
                                        PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)
                                    )
                                }
                            )
                            DropdownMenuItem(
                                text = { Text("Choose video") },
                                leadingIcon = { Icon(Icons.Default.VideoFile, contentDescription = null) },
                                onClick = {
                                    showAttachMenu = false
                                    pickVideosLauncher.launch(
                                        PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.VideoOnly)
                                    )
                                }
                            )
                            DropdownMenuItem(
                                text = { Text("Choose audio") },
                                leadingIcon = { Icon(Icons.Default.AudioFile, contentDescription = null) },
                                onClick = {
                                    showAttachMenu = false
                                    openDocumentsLauncher.launch(arrayOf("audio/*"))
                                }
                            )
                            DropdownMenuItem(
                                text = { Text("Choose document") },
                                leadingIcon = { Icon(Icons.Default.Description, contentDescription = null) },
                                onClick = {
                                    showAttachMenu = false
                                    openDocumentsLauncher.launch(
                                        arrayOf(
                                            "application/pdf",
                                            "text/*",
                                            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                                            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                                            "application/vnd.openxmlformats-officedocument.presentationml.presentation",
                                            "application/vnd.oasis.opendocument.text",
                                            "application/json",
                                            "application/zip"
                                        )
                                    )
                                }
                            )
                            DropdownMenuItem(
                                text = { Text("Browse files") },
                                leadingIcon = { Icon(Icons.Default.AttachFile, contentDescription = null) },
                                onClick = {
                                    showAttachMenu = false
                                    openDocumentsLauncher.launch(arrayOf("*/*"))
                                }
                            )
                        }
                    }
                }

                // ONE unified rounded composer bubble that transforms in place during Voice Chat
                val canSend = (draftTranscript.isNotBlank() || pendingAttachments.isNotEmpty()) && !isProcessing
                Surface(
                    shape = RoundedCornerShape(26.dp),
                    color = Color.White,
                    border = BorderStroke(1.dp, Color(0xFFD5DCE4)),
                    shadowElevation = 1.dp,
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 12.dp, vertical = 10.dp)
                ) {
                    if (liveSessionActive) {
                        val canonicalState = liveSessionState.canonical()
                        Column(modifier = Modifier.fillMaxWidth()) {
                            // Subtle integrated voice-chat header (NO red button, NO pause button)
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(horizontal = 14.dp, vertical = 8.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.SpaceBetween
                            ) {
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    modifier = Modifier.weight(1f)
                                ) {
                                    val dotColor = when (canonicalState) {
                                        LiveVoiceSessionState.STARTING,
                                        LiveVoiceSessionState.LISTENING,
                                        LiveVoiceSessionState.USER_SPEAKING,
                                        LiveVoiceSessionState.USER_PAUSED,
                                        LiveVoiceSessionState.INTERRUPTING_ASSISTANT,
                                        LiveVoiceSessionState.RECOVERING_USER_UTTERANCE,
                                        LiveVoiceSessionState.FINALISING_TRANSCRIPT,
                                        LiveVoiceSessionState.SUBMITTING_USER_MESSAGE,
                                        LiveVoiceSessionState.PROCESSING,
                                        LiveVoiceSessionState.ASSISTANT_SPEAKING -> Color(0xFF0F6270)
                                        else -> Color(0xFF6B7785)
                                    }
                                    Box(
                                        modifier = Modifier
                                            .size(8.dp)
                                            .background(dotColor, CircleShape)
                                    )
                                    Spacer(Modifier.width(8.dp))
                                    val stateLabel = when (canonicalState) {
                                        LiveVoiceSessionState.STARTING -> "Starting…"
                                        LiveVoiceSessionState.USER_SPEAKING -> "Hearing you…"
                                        LiveVoiceSessionState.USER_PAUSED,
                                        LiveVoiceSessionState.LISTENING -> "Listening…"
                                        LiveVoiceSessionState.INTERRUPTING_ASSISTANT -> "Stopping reply…"
                                        LiveVoiceSessionState.RECOVERING_USER_UTTERANCE -> "Continuing your message…"
                                        LiveVoiceSessionState.FINALISING_TRANSCRIPT -> "Finalising…"
                                        LiveVoiceSessionState.SUBMITTING_USER_MESSAGE -> "Sending…"
                                        LiveVoiceSessionState.PROCESSING -> "Thinking…"
                                        LiveVoiceSessionState.ASSISTANT_SPEAKING -> "Speaking"
                                        LiveVoiceSessionState.MUTED -> "Muted"
                                        LiveVoiceSessionState.PERMISSION_REQUIRED -> "Mic permission needed"
                                        LiveVoiceSessionState.ERROR -> "Voice issue"
                                        LiveVoiceSessionState.ENDING -> "Ending…"
                                        else -> "Voice chat"
                                    }
                                    Text(
                                        text = stateLabel,
                                        style = MaterialTheme.typography.labelMedium,
                                        fontWeight = FontWeight.SemiBold,
                                        color = Color(0xFF0F6270)
                                    )
                                    val detail = liveSessionError ?: if (provisionalVoiceMessage == null) liveUserTranscript else ""
                                    if (detail.isNotBlank()) {
                                        Spacer(Modifier.width(8.dp))
                                        Text(
                                            text = detail,
                                            style = MaterialTheme.typography.bodySmall,
                                            color = Color(0xFF525E6B),
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis,
                                            modifier = Modifier.weight(1f)
                                        )
                                    }
                                }

                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    if (canonicalState == LiveVoiceSessionState.PERMISSION_REQUIRED) {
                                        TextButton(
                                            onClick = {
                                                pendingMicTarget = PendingMicTarget.LIVE_VOICE
                                                micPermissionLauncher.launch(Manifest.permission.RECORD_AUDIO)
                                            },
                                            contentPadding = PaddingValues(horizontal = 8.dp, vertical = 2.dp)
                                        ) {
                                            Text(
                                                text = "Allow mic",
                                                style = MaterialTheme.typography.labelMedium,
                                                color = Color(0xFF0F6270)
                                            )
                                        }
                                    }
                                    Surface(
                                        shape = RoundedCornerShape(16.dp),
                                        color = Color(0xFFEEF1F4),
                                        border = BorderStroke(1.dp, Color(0xFFD5DCE4)),
                                        modifier = Modifier.clickable { voiceManager.endVoiceSession() }
                                    ) {
                                        Row(
                                            modifier = Modifier.padding(horizontal = 10.dp, vertical = 5.dp),
                                            verticalAlignment = Alignment.CenterVertically
                                        ) {
                                            Icon(
                                                imageVector = Icons.Default.Close,
                                                contentDescription = null,
                                                tint = Color(0xFF14181F),
                                                modifier = Modifier.size(14.dp)
                                            )
                                            Spacer(Modifier.width(4.dp))
                                            Text(
                                                text = "End voice chat",
                                                style = MaterialTheme.typography.labelSmall,
                                                fontWeight = FontWeight.Medium,
                                                color = Color(0xFF14181F),
                                                maxLines = 1
                                            )
                                        }
                                    }
                                }
                            }

                            HorizontalDivider(thickness = 1.dp, color = Color(0xFFE0E5EB))

                            // Generously sized expandable text input ABOVE the waveform control row
                            Box(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .heightIn(min = 52.dp, max = 144.dp)
                                    .verticalScroll(composerScrollState)
                                    .padding(horizontal = 14.dp, vertical = 10.dp),
                                contentAlignment = Alignment.TopStart
                            ) {
                                if (draftTranscript.isEmpty()) {
                                    Text(
                                        text = "Type a message while talking…",
                                        style = MaterialTheme.typography.bodyLarge,
                                        color = Color(0xFF6B7785),
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis
                                    )
                                }
                                BasicTextField(
                                    value = draftTranscript,
                                    onValueChange = { voiceManager.updateDraftTranscript(it) },
                                    textStyle = MaterialTheme.typography.bodyLarge.copy(color = Color(0xFF14181F)),
                                    cursorBrush = SolidColor(Color(0xFF0F6270)),
                                    modifier = Modifier.fillMaxWidth()
                                )
                            }

                            // Active voice-chat row: [ + ] [ smooth curved waveform ] [ original ArrowUpward Send ]
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(horizontal = 8.dp, vertical = 6.dp),
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                attachButtonWithMenu()
                                Spacer(Modifier.width(6.dp))
                                CurvedVoiceWaveform(
                                    sessionState = canonicalState,
                                    rmsDb = rmsDb,
                                    modifier = Modifier.weight(1f),
                                    onInterruptClick = { voiceManager.interruptAndListen() }
                                )
                                Spacer(Modifier.width(6.dp))
                                IconButton(
                                    enabled = canSend,
                                    onClick = { submitMessage() },
                                    modifier = Modifier
                                        .size(40.dp)
                                        .background(
                                            color = if (canSend) Color(0xFF0F6270) else Color(0xFFEEF1F4),
                                            shape = CircleShape
                                        )
                                ) {
                                    Icon(
                                        imageVector = Icons.Default.ArrowUpward,
                                        contentDescription = "Send message",
                                        tint = if (canSend) Color.White else Color(0xFF6B7785),
                                        modifier = Modifier.size(20.dp)
                                    )
                                }
                            }
                        }
                    } else {
                        // Normal chat TWO-ROW cohesive composer:
                        // Top row: full-width expandable text input
                        // Bottom row: [ + | Record | Voice Chat ] ... [ original ArrowUpward Send ]
                        Column(modifier = Modifier.fillMaxWidth()) {
                            Box(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .heightIn(min = 44.dp, max = 144.dp)
                                    .verticalScroll(composerScrollState)
                                    .padding(start = 16.dp, end = 16.dp, top = 12.dp, bottom = 6.dp),
                                contentAlignment = Alignment.TopStart
                            ) {
                                if (draftTranscript.isEmpty()) {
                                    Text(
                                        text = if (isDictating) "Listening for dictation…" else "Ask PICO…",
                                        style = MaterialTheme.typography.bodyLarge,
                                        color = Color(0xFF6B7785),
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis
                                    )
                                }
                                BasicTextField(
                                    value = draftTranscript,
                                    onValueChange = { voiceManager.updateDraftTranscript(it) },
                                    textStyle = MaterialTheme.typography.bodyLarge.copy(color = Color(0xFF14181F)),
                                    cursorBrush = SolidColor(Color(0xFF0F6270)),
                                    modifier = Modifier.fillMaxWidth()
                                )
                            }

                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(horizontal = 8.dp, vertical = 6.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.SpaceBetween
                            ) {
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    attachButtonWithMenu()

                                    // Dedicated Dictation / Record button (dictation only, calm PICO teal)
                                    IconButton(
                                        onClick = {
                                            if (isDictating) {
                                                voiceManager.stopDictation()
                                            } else if (voiceManager.hasMicrophonePermission()) {
                                                voiceManager.startDictation()
                                            } else {
                                                pendingMicTarget = PendingMicTarget.DICTATION
                                                micPermissionLauncher.launch(Manifest.permission.RECORD_AUDIO)
                                            }
                                        },
                                        modifier = Modifier
                                            .size(40.dp)
                                            .background(
                                                color = if (isDictating) Color(0xFF0F6270) else Color.Transparent,
                                                shape = CircleShape
                                            )
                                    ) {
                                        Icon(
                                            imageVector = if (isDictating) Icons.Default.Stop else Icons.Default.Mic,
                                            contentDescription = if (isDictating) "Stop dictation" else "Record dictation",
                                            tint = if (isDictating) Color.White else Color(0xFF525E6B)
                                        )
                                    }

                                    // Dedicated Live Voice-Chat button (transforms composer in place)
                                    IconButton(
                                        onClick = {
                                            if (voiceManager.hasMicrophonePermission()) {
                                                voiceManager.startVoiceSession()
                                            } else {
                                                pendingMicTarget = PendingMicTarget.LIVE_VOICE
                                                micPermissionLauncher.launch(Manifest.permission.RECORD_AUDIO)
                                            }
                                        },
                                        modifier = Modifier.size(40.dp)
                                    ) {
                                        Icon(
                                            imageVector = Icons.Default.GraphicEq,
                                            contentDescription = "Start live voice chat",
                                            tint = Color(0xFF0F6270)
                                        )
                                    }
                                }

                                // Original PICO Send button (ArrowUpward in teal circle — never paper-plane)
                                IconButton(
                                    enabled = canSend,
                                    onClick = { submitMessage() },
                                    modifier = Modifier
                                        .size(40.dp)
                                        .background(
                                            color = if (canSend) Color(0xFF0F6270) else Color(0xFFEEF1F4),
                                            shape = CircleShape
                                        )
                                ) {
                                    Icon(
                                        imageVector = Icons.Default.ArrowUpward,
                                        contentDescription = "Send message",
                                        tint = if (canSend) Color.White else Color(0xFF6B7785),
                                        modifier = Modifier.size(20.dp)
                                    )
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    // Full-screen attachment preview & playback dialog
    previewRequest?.let { req ->
        AttachmentPreviewDialog(
            attachments = req.attachments,
            initialIndex = req.initialIndex,
            attachmentStorage = attachmentStorage,
            onDismiss = { previewRequest = null }
        )
    }
}

@Composable
private fun SentAttachmentCard(
    attachment: PendingAttachment,
    onClick: () -> Unit
) {
    Surface(
        shape = RoundedCornerShape(10.dp),
        color = Color(0xFFFFFFFF).copy(alpha = 0.85f),
        border = BorderStroke(1.dp, Color(0xFFD5DCE4)),
        modifier = Modifier
            .fillMaxWidth()
            .clickable(onClick = onClick)
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 10.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Icon(
                imageVector = categoryIcon(attachment.category),
                contentDescription = null,
                tint = Color(0xFF0F6270),
                modifier = Modifier.size(20.dp)
            )
            Spacer(Modifier.width(8.dp))
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = attachment.displayName,
                    style = MaterialTheme.typography.bodyMedium,
                    fontWeight = FontWeight.Medium,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
                Text(
                    text = "${formatReadableSize(attachment.sizeBytes)} · Tap to open",
                    style = MaterialTheme.typography.bodySmall,
                    color = Color(0xFF525E6B),
                    maxLines = 1
                )
            }
        }
    }
}

private fun categoryIcon(category: AttachmentCategory) = when (category) {
    AttachmentCategory.IMAGE -> Icons.Default.Image
    AttachmentCategory.VIDEO -> Icons.Default.VideoFile
    AttachmentCategory.AUDIO -> Icons.Default.AudioFile
    AttachmentCategory.DOCUMENT, AttachmentCategory.ARCHIVE -> Icons.Default.Description
    AttachmentCategory.OTHER -> Icons.Default.AttachFile
}

private fun parseStoredAttachments(raw: String): List<PendingAttachment> {
    if (raw.isBlank() || raw == "[]") return emptyList()
    return runCatching {
        attachmentJsonParser
            .decodeFromString<List<StoredMessageAttachment>>(raw)
            .map { it.toPendingAttachment() }
    }.getOrDefault(emptyList())
}

private fun createTempCaptureUri(context: Context): Uri? = runCatching {
    val dir = File(context.cacheDir, "captures").apply { mkdirs() }
    val file = File(dir, "pico_capture_${System.currentTimeMillis()}.jpg")
    FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file)
}.getOrNull()

private fun queryFileMeta(context: Context, uri: Uri): Pair<String, Long> {
    var name = uri.lastPathSegment?.substringAfterLast('/') ?: "attachment"
    var size = 0L
    runCatching {
        context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use { cursor ->
            if (cursor.moveToFirst()) {
                val nameIdx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                val sizeIdx = cursor.getColumnIndex(OpenableColumns.SIZE)
                if (nameIdx >= 0) cursor.getString(nameIdx)?.let { if (it.isNotBlank()) name = it }
                if (sizeIdx >= 0 && !cursor.isNull(sizeIdx)) size = cursor.getLong(sizeIdx)
            }
        }
    }
    return name to size
}

/**
 * Memory-safe image encoding for online image analysis proxy.
 * Uses two-pass sampled decoding with EXIF rotation via AttachmentStorage
 * and prefers the durable local copy when present.
 */
private suspend fun encodeImageForProxy(
    attachmentStorage: AttachmentStorage,
    uri: Uri,
    localPath: String
): InlineImagePayload? = runCatching {
    val sampled = attachmentStorage.decodeSampledBitmap(
        uri = uri,
        localPath = localPath,
        maxDimension = 1024
    ) ?: return null
    val out = ByteArrayOutputStream()
    sampled.compress(Bitmap.CompressFormat.JPEG, 80, out)
    sampled.recycle()
    InlineImagePayload(
        mimeType = "image/jpeg",
        dataBase64 = Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
    )
}.getOrNull()

private fun formatReadableSize(bytes: Long): String {
    if (bytes <= 0L) return "size unknown"
    if (bytes < 1024L) return "$bytes B"
    if (bytes < 1024L * 1024L) return "${bytes / 1024L} KB"
    return String.format("%.1f MB", bytes / (1024.0 * 1024.0))
}

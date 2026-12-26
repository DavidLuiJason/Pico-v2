package com.pico.companion.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Slider
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import android.content.Intent
import android.provider.Settings
import androidx.compose.material3.Switch
import com.pico.companion.messages.MessageAwarenessMode
import com.pico.companion.messages.MessageAwarenessPreferences
import com.pico.companion.messages.PicoNotificationListenerService
import com.pico.companion.messages.ReadAloudDetail
import com.pico.companion.voice.SpeechOutputCoordinator
import com.pico.companion.voice.VoiceModelManager
import com.pico.companion.voice.VoiceModelStatus
import com.pico.companion.voice.WakeWordForegroundService
import kotlinx.coroutines.launch

/**
 * Real Voice & Offline Model Management screen.
 * Lists only genuinely installed offline Android voices and real open-source model descriptors.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun VoiceManagementScreen(
    speechOutput: SpeechOutputCoordinator,
    modelManager: VoiceModelManager,
    messageAwarenessPrefs: MessageAwarenessPreferences? = null,
    onBack: () -> Unit
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val ttsAvailability by speechOutput.availability.collectAsState()
    val wakeState by WakeWordForegroundService.runtimeState.collectAsState()
    val wakeDetail by WakeWordForegroundService.statusDetail.collectAsState()
    val activeDownloadId by modelManager.activeDownloadId.collectAsState()
    val downloadProgress by modelManager.downloadProgress.collectAsState()

    var speechRate by remember { mutableFloatStateOf(0.95f) }
    var notice by remember { mutableStateOf<String?>(null) }
    val installedVoices = remember(ttsAvailability) { speechOutput.listInstalledOfflineVoices() }
    val models = remember(activeDownloadId, notice) { modelManager.listModels() }

    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text("Voices & Offline Models") },
                navigationIcon = {
                    IconButton(onClick = onBack) {
                        Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back")
                    }
                }
            )
        }
    ) { innerPadding ->
        LazyColumn(
            modifier = Modifier
                .fillMaxSize()
                .padding(innerPadding)
                .padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            item {
                Surface(
                    color = MaterialTheme.colorScheme.surface,
                    shape = RoundedCornerShape(16.dp),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Column(modifier = Modifier.padding(16.dp)) {
                        Text("Offline Voice Output (TTS)", style = MaterialTheme.typography.titleMedium)
                        Spacer(Modifier.height(6.dp))
                        Text(ttsAvailability.detail, style = MaterialTheme.typography.bodyMedium)
                        Spacer(Modifier.height(10.dp))
                        Text("Speaking speed: ${"%.2f".format(speechRate)}x")
                        Slider(
                            value = speechRate,
                            valueRange = 0.6f..1.5f,
                            onValueChange = {
                                speechRate = it
                                speechOutput.setSpeechRate(it)
                            }
                        )
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Button(onClick = {
                                speechOutput.speak("Hello. This is PICO speaking locally on your device.", requireOfflineVoice = true)
                            }) {
                                Text("Preview voice")
                            }
                            OutlinedButton(onClick = {
                                runCatching {
                                    context.startActivity(speechOutput.createInstallVoiceDataIntent())
                                }
                            }) {
                                Text("Install voices")
                            }
                        }
                        if (installedVoices.isNotEmpty()) {
                            Spacer(Modifier.height(10.dp))
                            Text("Installed offline voices (${installedVoices.size}):", style = MaterialTheme.typography.labelLarge)
                            installedVoices.take(8).forEach { name ->
                                Text("• $name", style = MaterialTheme.typography.bodySmall)
                            }
                        }
                    }
                }
            }

            item {
                Surface(
                    color = MaterialTheme.colorScheme.surface,
                    shape = RoundedCornerShape(16.dp),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Column(modifier = Modifier.padding(16.dp)) {
                        Text("Wake-Word Service ('PICO' / 'Hey PICO')", style = MaterialTheme.typography.titleMedium)
                        Spacer(Modifier.height(6.dp))
                        Text("State: $wakeState — $wakeDetail", style = MaterialTheme.typography.bodyMedium)
                        Spacer(Modifier.height(8.dp))
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Button(onClick = { WakeWordForegroundService.start(context) }) {
                                Text("Test start")
                            }
                            OutlinedButton(onClick = { WakeWordForegroundService.stop(context) }) {
                                Text("Stop")
                            }
                        }
                    }
                }
            }

            if (messageAwarenessPrefs != null) {
                item {
                    val awarenessConfig by messageAwarenessPrefs.config.collectAsState()
                    val listenerEnabled = PicoNotificationListenerService.isNotificationAccessEnabled(context)
                    Surface(
                        color = MaterialTheme.colorScheme.surface,
                        shape = RoundedCornerShape(16.dp),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                            Text("Background Message Awareness (Opt-In)", style = MaterialTheme.typography.titleMedium)
                            Text(
                                "Notification access only sees incoming notifications while enabled. It does NOT expose complete SMS history. Messages stay strictly on-device and are never uploaded silently.",
                                style = MaterialTheme.typography.bodySmall
                            )
                            Text(
                                "Current mode: ${awarenessConfig.mode.name} · Detail: ${awarenessConfig.detail.name} · Listener: ${if (listenerEnabled) "Enabled" else "Off in Android Settings"}",
                                style = MaterialTheme.typography.bodySmall
                            )
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                OutlinedButton(onClick = {
                                    messageAwarenessPrefs.updateAndVerify { it.copy(mode = MessageAwarenessMode.OFF) }
                                    notice = "Message read-aloud turned OFF immediately."
                                }) {
                                    Text("Off")
                                }
                                OutlinedButton(onClick = {
                                    messageAwarenessPrefs.updateAndVerify {
                                        it.copy(mode = MessageAwarenessMode.ANNOUNCE_INCOMING, detail = ReadAloudDetail.SENDER_ONLY)
                                    }
                                    notice = "Set to announce sender only."
                                }) {
                                    Text("Announce")
                                }
                                OutlinedButton(onClick = {
                                    messageAwarenessPrefs.updateAndVerify {
                                        it.copy(mode = MessageAwarenessMode.READ_ALL_INCOMING, detail = ReadAloudDetail.FULL_CONTENT)
                                    }
                                    notice = "Set to read all incoming messages aloud."
                                }) {
                                    Text("Read all")
                                }
                            }
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween
                            ) {
                                Text("Read full content when locked", style = MaterialTheme.typography.bodyMedium)
                                Switch(
                                    checked = awarenessConfig.allowOnLockScreen,
                                    onCheckedChange = { allowed ->
                                        messageAwarenessPrefs.updateAndVerify { it.copy(allowOnLockScreen = allowed) }
                                    }
                                )
                            }
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                Button(onClick = {
                                    runCatching {
                                        context.startActivity(
                                            Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS)
                                                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                                        )
                                    }
                                }) {
                                    Text("Notification Access")
                                }
                                OutlinedButton(onClick = {
                                    runCatching {
                                        val intent = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
                                            data = android.net.Uri.fromParts("package", context.packageName, null)
                                            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                                        }
                                        context.startActivity(intent)
                                    }
                                }) {
                                    Text("Manage Permissions")
                                }
                            }
                        }
                    }
                }
            }

            notice?.let { msg ->
                item {
                    Surface(
                        color = MaterialTheme.colorScheme.surfaceVariant,
                        shape = RoundedCornerShape(12.dp),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Text(msg, modifier = Modifier.padding(12.dp), style = MaterialTheme.typography.bodySmall)
                    }
                }
            }

            items(models) { model ->
                Surface(
                    color = MaterialTheme.colorScheme.surface,
                    shape = RoundedCornerShape(14.dp),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Column(modifier = Modifier.padding(14.dp)) {
                        Text("${model.displayName} (${model.kind.name})", style = MaterialTheme.typography.titleSmall)
                        Text(
                            "${model.engineFamily} · ${model.language} · ~${model.diskSizeMb} MB disk · ~${model.estimatedRamMb} MB RAM · ${model.license}",
                            style = MaterialTheme.typography.bodySmall
                        )
                        Spacer(Modifier.height(4.dp))
                        Text(model.notes, style = MaterialTheme.typography.bodySmall)
                        Spacer(Modifier.height(8.dp))
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            when (model.status) {
                                VoiceModelStatus.DOWNLOADING -> {
                                    OutlinedButton(onClick = { modelManager.cancelDownload() }) {
                                        Text("Cancel ($downloadProgress%)")
                                    }
                                }
                                VoiceModelStatus.INSTALLED_IDLE, VoiceModelStatus.LOADED -> {
                                    OutlinedButton(onClick = {
                                        modelManager.removeModel(model.id)
                                        notice = "Removed ${model.displayName}."
                                    }) {
                                        Text("Remove model")
                                    }
                                }
                                else -> {
                                    Button(
                                        enabled = model.downloadUrl != null && activeDownloadId == null,
                                        onClick = {
                                            scope.launch {
                                                val res = modelManager.downloadModel(model.id)
                                                notice = res.fold(
                                                    onSuccess = { "Downloaded ${model.displayName}." },
                                                    onFailure = { it.message ?: "Download failed." }
                                                )
                                            }
                                        }
                                    ) {
                                        Text(if (model.downloadUrl != null) "Download (~${model.diskSizeMb} MB)" else "Needs native AAR")
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

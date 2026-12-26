package com.pico.companion.ui

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CallEnd
import androidx.compose.material.icons.filled.GraphicEq
import androidx.compose.material.icons.filled.Mic
import androidx.compose.material.icons.filled.MicOff
import androidx.compose.material.icons.filled.Pause
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.scale
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.pico.companion.voice.LiveVoiceSessionState

/**
 * Dedicated full-screen Live Voice-Chat screen for PICO Android.
 * Deliberately separated from one-shot dictation and normal text chat.
 * Displays real state machine transitions, live RMS level indicator, captions,
 * mute/unmute, interrupt (barge-in), and end-session controls.
 */
@Composable
fun LiveVoiceChatScreen(
    sessionState: LiveVoiceSessionState,
    muted: Boolean,
    rmsDb: Float,
    userTranscript: String,
    assistantCaption: String,
    errorMessage: String?,
    engineLabel: String,
    onToggleMute: () -> Unit,
    onInterrupt: () -> Unit,
    onRequestMicPermission: () -> Unit,
    onEndSession: () -> Unit
) {
    val accent = when (sessionState.canonical()) {
        LiveVoiceSessionState.LISTENING,
        LiveVoiceSessionState.USER_SPEAKING -> Color(0xFF0F6270)
        LiveVoiceSessionState.ASSISTANT_SPEAKING -> Color(0xFF0B4E59)
        LiveVoiceSessionState.PROCESSING,
        LiveVoiceSessionState.USER_PAUSED -> Color(0xFF525E6B)
        LiveVoiceSessionState.INTERRUPTING_ASSISTANT,
        LiveVoiceSessionState.RECOVERING_USER_UTTERANCE -> Color(0xFF9A5B13)
        LiveVoiceSessionState.MUTED,
        LiveVoiceSessionState.ENDING -> Color(0xFF6B7785)
        LiveVoiceSessionState.ERROR,
        LiveVoiceSessionState.PERMISSION_REQUIRED -> Color(0xFFB42318)
        else -> Color(0xFF525E6B)
    }

    val stateLabel = when (sessionState.canonical()) {
        LiveVoiceSessionState.STARTING -> "Starting voice chat…"
        LiveVoiceSessionState.LISTENING -> "Listening…"
        LiveVoiceSessionState.USER_SPEAKING -> "Hearing you…"
        LiveVoiceSessionState.USER_PAUSED -> "Listening…"
        LiveVoiceSessionState.PROCESSING -> "Thinking…"
        LiveVoiceSessionState.ASSISTANT_SPEAKING -> "Speaking"
        LiveVoiceSessionState.INTERRUPTING_ASSISTANT,
        LiveVoiceSessionState.RECOVERING_USER_UTTERANCE -> "Continuing your message…"
        LiveVoiceSessionState.MUTED -> "Microphone muted"
        LiveVoiceSessionState.ERROR -> "Voice error"
        LiveVoiceSessionState.PERMISSION_REQUIRED -> "Microphone permission needed"
        LiveVoiceSessionState.ENDING -> "Ending…"
        else -> "Starting voice chat…"
    }

    val normalizedLevel = ((rmsDb + 2f) / 12f).coerceIn(0f, 1f)
    val ringScale by animateFloatAsState(
        targetValue = when (sessionState) {
            LiveVoiceSessionState.LISTENING -> 1f + normalizedLevel * 0.34f
            LiveVoiceSessionState.SPEAKING -> 1.18f
            LiveVoiceSessionState.PROCESSING -> 1.04f
            else -> 1f
        },
        animationSpec = tween(durationMillis = 120),
        label = "voice_level_ring"
    )

    Dialog(
        onDismissRequest = onEndSession,
        properties = DialogProperties(
            usePlatformDefaultWidth = false,
            dismissOnBackPress = true,
            dismissOnClickOutside = false
        )
    ) {
        Surface(
            modifier = Modifier.fillMaxSize(),
            color = Color(0xFFF7F8FA)
        ) {
            Column(
                modifier = Modifier
                    .fillMaxSize()
                    .statusBarsPadding()
                    .navigationBarsPadding()
                    .padding(horizontal = 24.dp, vertical = 20.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.SpaceBetween
            ) {
                // Header
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    Text(
                        text = "PICO Live Voice",
                        style = MaterialTheme.typography.titleLarge,
                        fontWeight = FontWeight.SemiBold,
                        color = Color(0xFF14181F)
                    )
                    Spacer(Modifier.height(4.dp))
                    Text(
                        text = engineLabel,
                        style = MaterialTheme.typography.bodySmall,
                        color = Color(0xFF525E6B)
                    )
                }

                // Visual state orb + captions
                Column(
                    modifier = Modifier
                        .weight(1f)
                        .fillMaxWidth()
                        .verticalScroll(rememberScrollState()),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.Center
                ) {
                    Box(
                        modifier = Modifier
                            .size(180.dp)
                            .semantics { contentDescription = stateLabel },
                        contentAlignment = Alignment.Center
                    ) {
                        Box(
                            modifier = Modifier
                                .size(152.dp)
                                .scale(ringScale)
                                .background(accent.copy(alpha = 0.14f), CircleShape)
                        )
                        Box(
                            modifier = Modifier
                                .size(116.dp)
                                .background(accent.copy(alpha = 0.22f), CircleShape)
                                .border(2.dp, accent.copy(alpha = 0.45f), CircleShape)
                        )
                        Box(
                            modifier = Modifier
                                .size(84.dp)
                                .background(accent, CircleShape),
                            contentAlignment = Alignment.Center
                        ) {
                            Icon(
                                imageVector = if (muted) Icons.Default.MicOff else Icons.Default.GraphicEq,
                                contentDescription = stateLabel,
                                tint = Color.White,
                                modifier = Modifier.size(38.dp)
                            )
                        }
                    }

                    Spacer(Modifier.height(24.dp))

                    Text(
                        text = stateLabel,
                        style = MaterialTheme.typography.titleMedium,
                        fontWeight = FontWeight.Medium,
                        color = accent
                    )

                    if (!errorMessage.isNullOrBlank()) {
                        Spacer(Modifier.height(12.dp))
                        Surface(
                            color = Color(0xFFFEF3F2),
                            shape = RoundedCornerShape(14.dp),
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Text(
                                text = errorMessage,
                                color = Color(0xFFB42318),
                                style = MaterialTheme.typography.bodyMedium,
                                textAlign = TextAlign.Center,
                                modifier = Modifier.padding(14.dp)
                            )
                        }
                    }

                    if (sessionState == LiveVoiceSessionState.PERMISSION_REQUIRED) {
                        Spacer(Modifier.height(12.dp))
                        Button(
                            onClick = onRequestMicPermission,
                            colors = ButtonDefaults.buttonColors(containerColor = Color(0xFF0F6270))
                        ) {
                            Text("Allow Microphone")
                        }
                    }

                    if (userTranscript.isNotBlank()) {
                        Spacer(Modifier.height(20.dp))
                        Surface(
                            color = Color(0xFFFFFFFF),
                            shape = RoundedCornerShape(16.dp),
                            modifier = Modifier
                                .fillMaxWidth()
                                .border(1.dp, Color(0xFFE3E7ED), RoundedCornerShape(16.dp))
                        ) {
                            Column(modifier = Modifier.padding(14.dp)) {
                                Text(
                                    text = "You",
                                    style = MaterialTheme.typography.labelSmall,
                                    color = Color(0xFF525E6B)
                                )
                                Spacer(Modifier.height(4.dp))
                                Text(
                                    text = userTranscript,
                                    style = MaterialTheme.typography.bodyLarge,
                                    color = Color(0xFF14181F)
                                )
                            }
                        }
                    }

                    if (assistantCaption.isNotBlank()) {
                        Spacer(Modifier.height(12.dp))
                        Surface(
                            color = Color(0xFFEEF1F4),
                            shape = RoundedCornerShape(16.dp),
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Column(modifier = Modifier.padding(14.dp)) {
                                Text(
                                    text = "PICO",
                                    style = MaterialTheme.typography.labelSmall,
                                    color = Color(0xFF0F6270)
                                )
                                Spacer(Modifier.height(4.dp))
                                Text(
                                    text = assistantCaption,
                                    style = MaterialTheme.typography.bodyLarge,
                                    color = Color(0xFF14181F)
                                )
                            }
                        }
                    }
                }

                // Bottom action controls
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    if (sessionState == LiveVoiceSessionState.SPEAKING) {
                        OutlinedButton(
                            onClick = onInterrupt,
                            modifier = Modifier.padding(bottom = 16.dp)
                        ) {
                            Icon(
                                imageVector = Icons.Default.Pause,
                                contentDescription = null,
                                modifier = Modifier.size(18.dp)
                            )
                            Spacer(Modifier.size(8.dp))
                            Text("Interrupt & Speak")
                        }
                    }

                    Row(
                        horizontalArrangement = Arrangement.spacedBy(24.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Column(horizontalAlignment = Alignment.CenterHorizontally) {
                            IconButton(
                                onClick = onToggleMute,
                                modifier = Modifier
                                    .size(64.dp)
                                    .background(
                                        color = if (muted) Color(0xFF14181F) else Color(0xFFEEF1F4),
                                        shape = CircleShape
                                    )
                            ) {
                                Icon(
                                    imageVector = if (muted) Icons.Default.MicOff else Icons.Default.Mic,
                                    contentDescription = if (muted) "Unmute microphone" else "Mute microphone",
                                    tint = if (muted) Color.White else Color(0xFF14181F),
                                    modifier = Modifier.size(28.dp)
                                )
                            }
                            Spacer(Modifier.height(6.dp))
                            Text(
                                text = if (muted) "Unmute" else "Mute",
                                style = MaterialTheme.typography.labelMedium,
                                color = Color(0xFF525E6B)
                            )
                        }

                        Column(horizontalAlignment = Alignment.CenterHorizontally) {
                            IconButton(
                                onClick = onEndSession,
                                modifier = Modifier
                                    .size(64.dp)
                                    .background(Color(0xFFB42318), CircleShape)
                            ) {
                                Icon(
                                    imageVector = Icons.Default.CallEnd,
                                    contentDescription = "End live voice chat",
                                    tint = Color.White,
                                    modifier = Modifier.size(28.dp)
                                )
                            }
                            Spacer(Modifier.height(6.dp))
                            Text(
                                text = "End",
                                style = MaterialTheme.typography.labelMedium,
                                color = Color(0xFFB42318)
                            )
                        }
                    }
                }
            }
        }
    }
}

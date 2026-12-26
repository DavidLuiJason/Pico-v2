package com.pico.companion.ui

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.pico.companion.voice.LiveVoiceSessionState
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.sin

/**
 * Smooth, curved, 3-strand animated audio waveform for PICO's integrated voice-chat composer.
 * Uses smooth Compose animations across amplitude, frequency, speed, opacity, stroke width,
 * and color so state transitions feel fluid and calm with zero abrupt jumps.
 * Strictly preserves 3 strands (no extra lines) and PICO's teal visual identity.
 */
@Composable
fun CurvedVoiceWaveform(
    sessionState: LiveVoiceSessionState,
    rmsDb: Float,
    modifier: Modifier = Modifier,
    onInterruptClick: (() -> Unit)? = null
) {
    val canonical = sessionState.canonical()
    val safeRms = if (rmsDb.isFinite()) rmsDb else 0f
    val normalizedLevel = ((safeRms + 1.5f) / 14f).coerceIn(0f, 1f)
    val smoothLevel by animateFloatAsState(
        targetValue = normalizedLevel,
        animationSpec = tween(durationMillis = 120),
        label = "pico_waveform_level"
    )

    val transition = rememberInfiniteTransition(label = "pico_waveform_phase")
    val phase by transition.animateFloat(
        initialValue = 0f,
        targetValue = (2.0 * PI).toFloat(),
        animationSpec = infiniteRepeatable(
            animation = tween(durationMillis = 2400, easing = LinearEasing),
            repeatMode = RepeatMode.Restart
        ),
        label = "pico_waveform_phase_value"
    )

    val targetColor = when (canonical) {
        LiveVoiceSessionState.MUTED,
        LiveVoiceSessionState.ENDING,
        LiveVoiceSessionState.ERROR,
        LiveVoiceSessionState.PERMISSION_REQUIRED -> Color(0xFF525E6B)
        else -> Color(0xFF0F6270)
    }
    val smoothColor by animateColorAsState(
        targetValue = targetColor,
        animationSpec = tween(durationMillis = 360),
        label = "pico_waveform_color"
    )

    val targetAmpFactor = when (canonical) {
        LiveVoiceSessionState.USER_SPEAKING -> (0.28f + smoothLevel * 0.72f).coerceIn(0.22f, 1f)
        LiveVoiceSessionState.LISTENING,
        LiveVoiceSessionState.STARTING -> (0.18f + smoothLevel * 0.62f).coerceIn(0.18f, 0.92f)
        LiveVoiceSessionState.USER_PAUSED -> (0.16f + smoothLevel * 0.28f).coerceIn(0.14f, 0.5f)
        LiveVoiceSessionState.INTERRUPTING_ASSISTANT,
        LiveVoiceSessionState.RECOVERING_USER_UTTERANCE -> (0.34f + smoothLevel * 0.44f).coerceIn(0.28f, 0.85f)
        LiveVoiceSessionState.FINALISING_TRANSCRIPT,
        LiveVoiceSessionState.SUBMITTING_USER_MESSAGE,
        LiveVoiceSessionState.PROCESSING -> 0.30f + 0.08f * sin(phase * 1.25f)
        LiveVoiceSessionState.ASSISTANT_SPEAKING -> 0.48f + 0.22f * abs(sin(phase * 1.2f))
        LiveVoiceSessionState.MUTED,
        LiveVoiceSessionState.ENDING -> 0.08f
        LiveVoiceSessionState.ERROR,
        LiveVoiceSessionState.PERMISSION_REQUIRED -> 0.12f
        else -> 0.18f
    }
    val smoothAmpFactor by animateFloatAsState(
        targetValue = targetAmpFactor,
        animationSpec = tween(durationMillis = 220),
        label = "pico_waveform_amp"
    )

    val targetFreq = when (canonical) {
        LiveVoiceSessionState.USER_SPEAKING -> 2.25f
        LiveVoiceSessionState.LISTENING, LiveVoiceSessionState.STARTING -> 2.05f
        LiveVoiceSessionState.USER_PAUSED -> 1.85f
        LiveVoiceSessionState.INTERRUPTING_ASSISTANT,
        LiveVoiceSessionState.RECOVERING_USER_UTTERANCE -> 2.3f
        LiveVoiceSessionState.FINALISING_TRANSCRIPT,
        LiveVoiceSessionState.SUBMITTING_USER_MESSAGE,
        LiveVoiceSessionState.PROCESSING -> 1.55f
        LiveVoiceSessionState.ASSISTANT_SPEAKING -> 2.45f
        LiveVoiceSessionState.MUTED, LiveVoiceSessionState.ENDING -> 1.25f
        LiveVoiceSessionState.ERROR, LiveVoiceSessionState.PERMISSION_REQUIRED -> 1.55f
        else -> 1.8f
    }
    val smoothFreq by animateFloatAsState(
        targetValue = targetFreq,
        animationSpec = tween(durationMillis = 360),
        label = "pico_waveform_freq"
    )

    val targetPrimaryAlpha = when (canonical) {
        LiveVoiceSessionState.USER_SPEAKING, LiveVoiceSessionState.ASSISTANT_SPEAKING -> 0.98f
        LiveVoiceSessionState.LISTENING, LiveVoiceSessionState.STARTING -> 0.92f
        LiveVoiceSessionState.INTERRUPTING_ASSISTANT,
        LiveVoiceSessionState.RECOVERING_USER_UTTERANCE -> 0.90f
        LiveVoiceSessionState.USER_PAUSED -> 0.84f
        LiveVoiceSessionState.FINALISING_TRANSCRIPT,
        LiveVoiceSessionState.SUBMITTING_USER_MESSAGE,
        LiveVoiceSessionState.PROCESSING -> 0.82f
        LiveVoiceSessionState.ERROR, LiveVoiceSessionState.PERMISSION_REQUIRED -> 0.62f
        LiveVoiceSessionState.MUTED, LiveVoiceSessionState.ENDING -> 0.54f
        else -> 0.75f
    }
    val smoothPrimaryAlpha by animateFloatAsState(
        targetValue = targetPrimaryAlpha,
        animationSpec = tween(durationMillis = 320),
        label = "pico_waveform_alpha"
    )

    val targetPrimaryWidth = when (canonical) {
        LiveVoiceSessionState.USER_SPEAKING -> 2.55f
        LiveVoiceSessionState.ASSISTANT_SPEAKING -> 2.50f
        LiveVoiceSessionState.LISTENING, LiveVoiceSessionState.STARTING -> 2.35f
        LiveVoiceSessionState.INTERRUPTING_ASSISTANT,
        LiveVoiceSessionState.RECOVERING_USER_UTTERANCE -> 2.35f
        LiveVoiceSessionState.MUTED, LiveVoiceSessionState.ENDING -> 1.90f
        else -> 2.15f
    }
    val smoothPrimaryWidth by animateFloatAsState(
        targetValue = targetPrimaryWidth,
        animationSpec = tween(durationMillis = 320),
        label = "pico_waveform_width"
    )

    val targetSpeedMul = when (canonical) {
        LiveVoiceSessionState.ASSISTANT_SPEAKING -> 2.1f
        LiveVoiceSessionState.USER_SPEAKING -> 1.6f
        LiveVoiceSessionState.INTERRUPTING_ASSISTANT,
        LiveVoiceSessionState.RECOVERING_USER_UTTERANCE -> 1.4f
        LiveVoiceSessionState.LISTENING, LiveVoiceSessionState.STARTING -> 1.15f
        LiveVoiceSessionState.FINALISING_TRANSCRIPT,
        LiveVoiceSessionState.SUBMITTING_USER_MESSAGE,
        LiveVoiceSessionState.PROCESSING -> 0.95f
        LiveVoiceSessionState.USER_PAUSED -> 0.85f
        LiveVoiceSessionState.MUTED, LiveVoiceSessionState.ENDING -> 0.25f
        LiveVoiceSessionState.ERROR, LiveVoiceSessionState.PERMISSION_REQUIRED -> 0.35f
        else -> 0.65f
    }
    val smoothSpeedMul by animateFloatAsState(
        targetValue = targetSpeedMul,
        animationSpec = tween(durationMillis = 380),
        label = "pico_waveform_speed"
    )

    val description = when (canonical) {
        LiveVoiceSessionState.USER_SPEAKING -> "Voice chat hearing your speech"
        LiveVoiceSessionState.USER_PAUSED -> "Voice chat holding during pause"
        LiveVoiceSessionState.LISTENING, LiveVoiceSessionState.STARTING -> "Voice chat listening waveform"
        LiveVoiceSessionState.FINALISING_TRANSCRIPT,
        LiveVoiceSessionState.SUBMITTING_USER_MESSAGE,
        LiveVoiceSessionState.PROCESSING -> "Voice chat thinking waveform"
        LiveVoiceSessionState.ASSISTANT_SPEAKING -> "Voice chat speaking waveform. Tap to interrupt."
        LiveVoiceSessionState.INTERRUPTING_ASSISTANT,
        LiveVoiceSessionState.RECOVERING_USER_UTTERANCE -> "Voice chat recovering your full message"
        LiveVoiceSessionState.MUTED -> "Voice chat muted"
        LiveVoiceSessionState.PERMISSION_REQUIRED -> "Microphone permission required"
        LiveVoiceSessionState.ERROR -> "Voice chat encountered an error"
        else -> "Voice chat ready"
    }

    val interactiveModifier =
        if (canonical == LiveVoiceSessionState.ASSISTANT_SPEAKING && onInterruptClick != null) {
            modifier
                .clip(RoundedCornerShape(22.dp))
                .clickable(onClick = onInterruptClick)
        } else {
            modifier
        }

    Canvas(
        modifier = interactiveModifier
            .fillMaxWidth()
            .height(44.dp)
            .semantics { contentDescription = description }
    ) {
        val width = size.width
        val height = size.height
        val midY = height / 2f
        val maxAmp = (height * 0.36f).coerceAtLeast(4f)
        val amp = maxAmp * smoothAmpFactor

        fun drawWaveLayer(
            layerAmp: Float,
            frequency: Float,
            phaseShift: Float,
            alpha: Float,
            strokeDp: Float
        ) {
            val steps = (width / 3.5f).toInt().coerceAtLeast(56)
            val path = Path()
            for (i in 0..steps) {
                val t = i.toFloat() / steps.toFloat()
                val x = t * width
                val envelope = sin(PI * t).toFloat()
                val shaped = envelope * envelope
                val y = midY +
                    sin(t * PI * 2.0 * frequency + phaseShift).toFloat() * layerAmp * shaped +
                    sin(t * PI * 4.0 * frequency - phaseShift * 0.65).toFloat() * layerAmp * 0.18f * shaped
                if (i == 0) path.moveTo(x, y) else path.lineTo(x, y)
            }
            drawPath(
                path = path,
                color = smoothColor.copy(alpha = alpha),
                style = Stroke(
                    width = strokeDp.dp.toPx(),
                    cap = StrokeCap.Round,
                    join = StrokeJoin.Round
                )
            )
        }

        val animatedPhase = phase * smoothSpeedMul
        // Gradual 3-strand layering: back softest, mid balanced, foreground crispest (exact 3 strands)
        drawWaveLayer(
            layerAmp = amp * 0.64f,
            frequency = smoothFreq * 0.88f,
            phaseShift = animatedPhase * 0.78f + 1.15f,
            alpha = (smoothPrimaryAlpha * 0.27f).coerceAtLeast(0.10f),
            strokeDp = smoothPrimaryWidth * 0.60f
        )
        drawWaveLayer(
            layerAmp = amp * 0.82f,
            frequency = smoothFreq * 1.10f,
            phaseShift = -animatedPhase * 0.88f + 0.55f,
            alpha = (smoothPrimaryAlpha * 0.54f).coerceAtLeast(0.18f),
            strokeDp = smoothPrimaryWidth * 0.78f
        )
        drawWaveLayer(
            layerAmp = amp,
            frequency = smoothFreq,
            phaseShift = animatedPhase,
            alpha = smoothPrimaryAlpha,
            strokeDp = smoothPrimaryWidth
        )
    }
}

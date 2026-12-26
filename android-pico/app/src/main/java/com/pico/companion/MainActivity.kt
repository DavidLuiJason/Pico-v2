package com.pico.companion

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.lifecycle.lifecycleScope
import com.pico.companion.ui.PicoMainScreen
import com.pico.companion.ui.theme.PicoTheme
import kotlinx.coroutines.launch

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()

        val app = application as PicoApplication
        lifecycleScope.launch {
            app.picoCore.initialize()
        }

        setContent {
            PicoTheme {
                PicoMainScreen(
                    picoCore = app.picoCore,
                    voiceManager = app.voiceConversationManager,
                    speechOutput = app.speechOutputCoordinator,
                    voiceModelManager = app.voiceModelManager,
                    documentEngine = app.documentEngine,
                    mediaEngine = app.mediaEngine,
                    attachmentStorage = app.attachmentStorage,
                    messageAwarenessPrefs = app.messageAwarenessPrefs
                )
            }
        }
    }

    override fun onStop() {
        super.onStop()
        (application as PicoApplication).voiceConversationManager.onBackgrounded()
    }

    override fun onDestroy() {
        super.onDestroy()
        (application as PicoApplication).voiceConversationManager.shutdown()
    }
}

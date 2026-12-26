package com.pico.companion.ui

import android.os.Build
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
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Tab
import androidx.compose.material3.TabRow
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.pico.companion.BuildConfig
import com.pico.companion.core.ActionRegistry
import com.pico.companion.developer.SourceExportManager

/**
 * Hidden Developer Settings screen on Android (unlocked via 8 rapid taps on the drawer logo).
 * Intentionally NOT listed in the ordinary NavigationDrawer menu.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun DeveloperSettingsScreen(
    onBack: () -> Unit
) {
    var selectedTab by remember { mutableIntStateOf(0) }
    val tabs = listOf("Source", "Learning", "Diagnostics", "Capabilities", "System")

    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text("Developer Settings") },
                navigationIcon = {
                    IconButton(onClick = onBack) {
                        Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back")
                    }
                }
            )
        }
    ) { innerPadding ->
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(innerPadding)
        ) {
            TabRow(selectedTabIndex = selectedTab) {
                tabs.forEachIndexed { index, label ->
                    Tab(
                        selected = selectedTab == index,
                        onClick = { selectedTab = index },
                        text = { Text(label) }
                    )
                }
            }

            LazyColumn(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                when (selectedTab) {
                    0 -> item {
                        Surface(
                            color = MaterialTheme.colorScheme.surface,
                            shape = RoundedCornerShape(16.dp),
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Column(modifier = Modifier.padding(16.dp)) {
                                Text("Application Source Export", style = MaterialTheme.typography.titleMedium)
                                Spacer(Modifier.height(8.dp))
                                Text(
                                    "A compiled Android APK does not bundle its own build-time Gradle/Kotlin source tree. " +
                                        "Use the PICO web companion or desktop repository to export the complete source ZIP. " +
                                        "SourceExportManager enforces allowlist/exclusion, symlink rejection, and secret scanning when given a source directory.",
                                    style = MaterialTheme.typography.bodyMedium
                                )
                                Spacer(Modifier.height(12.dp))
                                Button(onClick = {}, enabled = false) {
                                    Text("Export requires bundled source tree")
                                }
                                Spacer(Modifier.height(12.dp))
                                Text("Excluded categories:", style = MaterialTheme.typography.labelLarge)
                                SourceExportManager.DEFAULT_EXCLUDED_CATEGORIES.forEach { cat ->
                                    Text("• $cat", style = MaterialTheme.typography.bodySmall)
                                }
                            }
                        }
                    }

                    1 -> item {
                        Surface(
                            color = MaterialTheme.colorScheme.surface,
                            shape = RoundedCornerShape(16.dp),
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Column(modifier = Modifier.padding(16.dp)) {
                                Text("PICO Learning Store (Room)", style = MaterialTheme.typography.titleMedium)
                                Spacer(Modifier.height(8.dp))
                                Text(
                                    "Android learning uses LearningConceptEntity in PicoDatabase. " +
                                        "UI inspection/approval controls for Room entries are ready to wire to LearningDao once built and tested on an Android device.",
                                    style = MaterialTheme.typography.bodyMedium
                                )
                            }
                        }
                    }

                    2 -> item {
                        Surface(
                            color = MaterialTheme.colorScheme.surface,
                            shape = RoundedCornerShape(16.dp),
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Column(modifier = Modifier.padding(16.dp)) {
                                Text("Learning Diagnostics", style = MaterialTheme.typography.titleMedium)
                                Spacer(Modifier.height(8.dp))
                                Text("• Local Room learning is strictly separated from Gemini online responses.")
                                Text("• Conversation transcripts are stored in separate Room tables.")
                                Text("• Repeated observations must never bypass SecurityGuard.")
                                Text("• Android device persistence verification: NOT RUN in web container.")
                            }
                        }
                    }

                    3 -> {
                        val rules = remember { ActionRegistry().listAll() }
                        items(rules) { rule ->
                            Surface(
                                color = MaterialTheme.colorScheme.surface,
                                shape = RoundedCornerShape(12.dp),
                                modifier = Modifier.fillMaxWidth()
                            ) {
                                Column(modifier = Modifier.padding(14.dp)) {
                                    Row(
                                        modifier = Modifier.fillMaxWidth(),
                                        horizontalArrangement = Arrangement.SpaceBetween
                                    ) {
                                        Text(rule.capabilityName, style = MaterialTheme.typography.titleSmall)
                                        Text(rule.riskLevel.name, style = MaterialTheme.typography.labelMedium)
                                    }
                                    Text(
                                        "ID: ${rule.id} · Offline: ${rule.supportedOffline} · Permission: ${rule.requiresPermission ?: "None"}",
                                        style = MaterialTheme.typography.bodySmall
                                    )
                                }
                            }
                        }
                    }

                    4 -> item {
                        Surface(
                            color = MaterialTheme.colorScheme.surface,
                            shape = RoundedCornerShape(16.dp),
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Column(modifier = Modifier.padding(16.dp)) {
                                Text("System Information", style = MaterialTheme.typography.titleMedium)
                                Spacer(Modifier.height(8.dp))
                                Text("App ID: ${BuildConfig.APPLICATION_ID}")
                                Text("Version: ${BuildConfig.VERSION_NAME} (${BuildConfig.VERSION_CODE})")
                                Text("Android SDK: ${Build.VERSION.SDK_INT} (${Build.VERSION.RELEASE})")
                                Text("Device: ${Build.MANUFACTURER} ${Build.MODEL}")
                                Text("Private user content is never displayed here.")
                            }
                        }
                    }
                }
            }
        }
    }
}

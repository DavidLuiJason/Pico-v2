package com.pico.companion.ui

import android.content.Intent
import android.graphics.Bitmap
import android.graphics.pdf.PdfRenderer
import android.media.MediaPlayer
import android.net.Uri
import android.os.ParcelFileDescriptor
import android.widget.MediaController
import android.widget.VideoView
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ChevronLeft
import androidx.compose.material.icons.filled.ChevronRight
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Description
import androidx.compose.material.icons.filled.MusicNote
import androidx.compose.material.icons.filled.OpenInNew
import androidx.compose.material.icons.filled.Pause
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Share
import androidx.compose.material.icons.filled.ZoomIn
import androidx.compose.material.icons.filled.ZoomOut
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Slider
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.pico.companion.attachments.AttachmentCategory
import com.pico.companion.attachments.AttachmentStorage
import com.pico.companion.attachments.PendingAttachment
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext

/**
 * Full-screen accessible attachment preview & playback dialog for PICO Android.
 * Supports:
 *  - Images (pinch/double-tap zoom, pan, EXIF rotation, multi-image Prev/Next, Share)
 *  - Video (VideoView + MediaController play/pause/seek + external open option)
 *  - Audio (MediaPlayer + play/pause + SeekBar + elapsed/total duration)
 *  - PDF (native PdfRenderer page-by-page lazy viewer + zoom controls + external open)
 *  - Documents (scrollable extracted text / structured view + external ACTION_VIEW fallback)
 *  - Missing / revoked files (honest diagnostic message)
 */
@Composable
fun AttachmentPreviewDialog(
    attachments: List<PendingAttachment>,
    initialIndex: Int,
    attachmentStorage: AttachmentStorage,
    onDismiss: () -> Unit
) {
    val context = LocalContext.current
    var currentIndex by remember(attachments, initialIndex) {
        mutableIntStateOf(initialIndex.coerceIn(0, (attachments.size - 1).coerceAtLeast(0)))
    }
    val attachment = attachments.getOrNull(currentIndex) ?: return

    val resolvedUri = remember(attachment.assetId, attachment.localPath, attachment.uriString) {
        attachmentStorage.resolveOpenableUri(attachment.localPath, attachment.uriString)
    }

    val isPdf = remember(attachment.mimeType, attachment.displayName) {
        attachment.mimeType.equals("application/pdf", ignoreCase = true) ||
            attachment.displayName.endsWith(".pdf", ignoreCase = true)
    }

    fun openExternally(uri: Uri) {
        val intent = Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(uri, attachment.mimeType.ifBlank { "*/*" })
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        runCatching { context.startActivity(Intent.createChooser(intent, "Open with")) }
    }

    fun shareExternally(uri: Uri) {
        val intent = Intent(Intent.ACTION_SEND).apply {
            type = attachment.mimeType.ifBlank { "*/*" }
            putExtra(Intent.EXTRA_STREAM, uri)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        runCatching { context.startActivity(Intent.createChooser(intent, "Share ${attachment.displayName}")) }
    }

    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)
    ) {
        Surface(
            modifier = Modifier.fillMaxSize(),
            color = Color(0xFF0C1116)
        ) {
            Column(modifier = Modifier.fillMaxSize()) {
                // Top toolbar
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(Color(0xFF121820))
                        .padding(horizontal = 8.dp, vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Column(modifier = Modifier.weight(1f).padding(start = 8.dp)) {
                        Text(
                            text = attachment.displayName,
                            color = Color.White,
                            style = MaterialTheme.typography.titleMedium,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                        Text(
                            text = buildString {
                                append(attachment.category.name)
                                if (attachments.size > 1) append(" · ${currentIndex + 1} of ${attachments.size}")
                            },
                            color = Color(0xFFB3C0CC),
                            style = MaterialTheme.typography.bodySmall
                        )
                    }
                    if (resolvedUri != null) {
                        IconButton(onClick = { shareExternally(resolvedUri) }) {
                            Icon(Icons.Default.Share, contentDescription = "Share", tint = Color.White)
                        }
                        IconButton(onClick = { openExternally(resolvedUri) }) {
                            Icon(Icons.Default.OpenInNew, contentDescription = "Open in another app", tint = Color.White)
                        }
                    }
                    IconButton(onClick = onDismiss) {
                        Icon(Icons.Default.Close, contentDescription = "Close preview", tint = Color.White)
                    }
                }

                // Body
                Box(modifier = Modifier.weight(1f).fillMaxWidth()) {
                    when {
                        resolvedUri == null && attachment.extractedText.isBlank() -> {
                            MissingAttachmentNotice(displayName = attachment.displayName)
                        }

                        attachment.category == AttachmentCategory.IMAGE && resolvedUri != null -> {
                            ZoomableImageViewer(
                                uri = resolvedUri,
                                localPath = attachment.localPath,
                                contentDescription = attachment.displayName,
                                attachmentStorage = attachmentStorage
                            )
                        }

                        attachment.category == AttachmentCategory.VIDEO && resolvedUri != null -> {
                            VideoPlayerPreview(uri = resolvedUri)
                        }

                        attachment.category == AttachmentCategory.AUDIO && resolvedUri != null -> {
                            AudioPlayerPreview(
                                uri = resolvedUri,
                                displayName = attachment.displayName,
                                mimeType = attachment.mimeType
                            )
                        }

                        isPdf && resolvedUri != null -> {
                            PdfDocumentViewer(
                                uri = resolvedUri,
                                localPath = attachment.localPath,
                                onOpenExternally = { openExternally(resolvedUri) }
                            )
                        }

                        else -> {
                            DocumentTextPreview(
                                attachment = attachment,
                                resolvedUri = resolvedUri,
                                onOpenExternally = resolvedUri?.let { uri -> { openExternally(uri) } }
                            )
                        }
                    }

                    // Multi-attachment navigation controls
                    if (attachments.size > 1) {
                        if (currentIndex > 0) {
                            IconButton(
                                onClick = { currentIndex -= 1 },
                                modifier = Modifier
                                    .align(Alignment.CenterStart)
                                    .padding(8.dp)
                                    .background(Color(0x99000000), RoundedCornerShape(50))
                            ) {
                                Icon(Icons.Default.ChevronLeft, contentDescription = "Previous", tint = Color.White)
                            }
                        }
                        if (currentIndex < attachments.size - 1) {
                            IconButton(
                                onClick = { currentIndex += 1 },
                                modifier = Modifier
                                    .align(Alignment.CenterEnd)
                                    .padding(8.dp)
                                    .background(Color(0x99000000), RoundedCornerShape(50))
                            ) {
                                Icon(Icons.Default.ChevronRight, contentDescription = "Next", tint = Color.White)
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun ZoomableImageViewer(
    uri: Uri,
    localPath: String,
    contentDescription: String,
    attachmentStorage: AttachmentStorage
) {
    var bitmap by remember(uri, localPath) { mutableStateOf<Bitmap?>(null) }
    var loading by remember(uri, localPath) { mutableStateOf(true) }
    var scale by remember(uri) { mutableFloatStateOf(1f) }
    var offset by remember(uri) { mutableStateOf(Offset.Zero) }

    LaunchedEffect(uri, localPath) {
        loading = true
        bitmap = attachmentStorage.decodeSampledBitmap(uri, localPath, maxDimension = 2048)
        loading = false
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .pointerInput(uri) {
                detectTapGestures(onDoubleTap = {
                    if (scale > 1.1f) {
                        scale = 1f
                        offset = Offset.Zero
                    } else {
                        scale = 2.5f
                    }
                })
            }
            .pointerInput(uri) {
                detectTransformGestures { _, pan, zoom, _ ->
                    val nextScale = (scale * zoom).coerceIn(1f, 5f)
                    scale = nextScale
                    offset = if (nextScale > 1.05f) offset + pan else Offset.Zero
                }
            },
        contentAlignment = Alignment.Center
    ) {
        when {
            loading -> CircularProgressIndicator(color = Color.White)
            bitmap == null -> Text("Could not decode image.", color = Color.White)
            else -> Image(
                bitmap = bitmap!!.asImageBitmap(),
                contentDescription = contentDescription,
                contentScale = ContentScale.Fit,
                modifier = Modifier
                    .fillMaxSize()
                    .graphicsLayer(
                        scaleX = scale,
                        scaleY = scale,
                        translationX = offset.x,
                        translationY = offset.y
                    )
            )
        }
    }
}

@Composable
private fun VideoPlayerPreview(uri: Uri) {
    Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
        AndroidView(
            factory = { ctx ->
                VideoView(ctx).apply {
                    val controller = MediaController(ctx)
                    controller.setAnchorView(this)
                    setMediaController(controller)
                    setVideoURI(uri)
                    setOnPreparedListener { mp ->
                        mp.isLooping = false
                        start()
                    }
                }
            },
            modifier = Modifier.fillMaxWidth()
        )
    }
}

@Composable
private fun AudioPlayerPreview(uri: Uri, displayName: String, mimeType: String) {
    val context = LocalContext.current
    var isPlaying by remember(uri) { mutableStateOf(false) }
    var durationMs by remember(uri) { mutableIntStateOf(0) }
    var positionMs by remember(uri) { mutableIntStateOf(0) }
    var errorText by remember(uri) { mutableStateOf<String?>(null) }

    val player = remember(uri) {
        runCatching {
            MediaPlayer().apply {
                setDataSource(context, uri)
                prepare()
            }
        }.onFailure {
            errorText = it.message ?: "Unable to play audio file."
        }.getOrNull()
    }

    DisposableEffect(player) {
        durationMs = player?.duration?.coerceAtLeast(0) ?: 0
        player?.setOnCompletionListener {
            isPlaying = false
            positionMs = 0
        }
        onDispose {
            runCatching { player?.stop() }
            runCatching { player?.release() }
        }
    }

    LaunchedEffect(isPlaying, player) {
        while (isPlaying && player != null) {
            positionMs = runCatching { player.currentPosition }.getOrDefault(positionMs)
            delay(250L)
        }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(24.dp),
        verticalArrangement = Arrangement.Center,
        horizontalAlignment = Alignment.CenterHorizontally
    ) {
        Surface(
            color = Color(0xFF1A242D),
            shape = RoundedCornerShape(20.dp),
            modifier = Modifier.fillMaxWidth()
        ) {
            Column(modifier = Modifier.padding(24.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Icon(Icons.Default.MusicNote, contentDescription = null, tint = Color(0xFF5DC1D1), modifier = Modifier.size(36.dp))
                    Spacer(Modifier.width(12.dp))
                    Column(modifier = Modifier.weight(1f)) {
                        Text(displayName, color = Color.White, style = MaterialTheme.typography.titleMedium, maxLines = 2)
                        Text(mimeType.ifBlank { "Audio" }, color = Color(0xFFB3C0CC), style = MaterialTheme.typography.bodySmall)
                    }
                }

                if (errorText != null) {
                    Text(errorText!!, color = Color(0xFFFFB4AB), style = MaterialTheme.typography.bodyMedium)
                } else {
                    Slider(
                        value = positionMs.toFloat(),
                        onValueChange = { next ->
                            positionMs = next.toInt()
                            player?.seekTo(positionMs)
                        },
                        valueRange = 0f..durationMs.coerceAtLeast(1).toFloat()
                    )
                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                        Text(formatDurationMs(positionMs.toLong()), color = Color(0xFFB3C0CC), style = MaterialTheme.typography.bodySmall)
                        Text(formatDurationMs(durationMs.toLong()), color = Color(0xFFB3C0CC), style = MaterialTheme.typography.bodySmall)
                    }
                    Button(
                        onClick = {
                            val mp = player ?: return@Button
                            if (isPlaying) {
                                mp.pause()
                                isPlaying = false
                            } else {
                                mp.start()
                                isPlaying = true
                            }
                        },
                        modifier = Modifier.align(Alignment.CenterHorizontally)
                    ) {
                        Icon(if (isPlaying) Icons.Default.Pause else Icons.Default.PlayArrow, contentDescription = null)
                        Spacer(Modifier.width(8.dp))
                        Text(if (isPlaying) "Pause" else "Play")
                    }
                }
            }
        }
    }
}

@Composable
private fun PdfDocumentViewer(
    uri: Uri,
    localPath: String,
    onOpenExternally: () -> Unit
) {
    val context = LocalContext.current
    var zoom by remember(uri) { mutableFloatStateOf(1f) }
    var pageCount by remember(uri) { mutableIntStateOf(0) }
    var errorMsg by remember(uri) { mutableStateOf<String?>(null) }

    val rendererHolder = remember(uri, localPath) {
        runCatching {
            val pfd = if (localPath.isNotBlank()) {
                ParcelFileDescriptor.open(java.io.File(localPath), ParcelFileDescriptor.MODE_READ_ONLY)
            } else {
                context.contentResolver.openFileDescriptor(uri, "r")
            }
            pfd?.let { Pair(it, PdfRenderer(it)) }
        }.onFailure {
            errorMsg = it.message ?: "Unable to render PDF."
        }.getOrNull()
    }

    DisposableEffect(rendererHolder) {
        pageCount = rendererHolder?.second?.pageCount ?: 0
        onDispose {
            runCatching { rendererHolder?.second?.close() }
            runCatching { rendererHolder?.first?.close() }
        }
    }

    Column(modifier = Modifier.fillMaxSize()) {
        Row(
            modifier = Modifier.fillMaxWidth().background(Color(0xFF161F28)).padding(horizontal = 12.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween
        ) {
            Text(
                text = if (pageCount > 0) "$pageCount page(s)" else "PDF preview",
                color = Color(0xFFD0DAE3),
                style = MaterialTheme.typography.bodySmall
            )
            Row(verticalAlignment = Alignment.CenterVertically) {
                IconButton(onClick = { zoom = (zoom - 0.25f).coerceAtLeast(1f) }) {
                    Icon(Icons.Default.ZoomOut, contentDescription = "Zoom out", tint = Color.White)
                }
                Text("${(zoom * 100).toInt()}%", color = Color.White, style = MaterialTheme.typography.bodySmall)
                IconButton(onClick = { zoom = (zoom + 0.25f).coerceAtMost(2.5f) }) {
                    Icon(Icons.Default.ZoomIn, contentDescription = "Zoom in", tint = Color.White)
                }
            }
        }

        if (errorMsg != null || rendererHolder == null) {
            Column(
                modifier = Modifier.fillMaxSize().padding(24.dp),
                verticalArrangement = Arrangement.Center,
                horizontalAlignment = Alignment.CenterHorizontally
            ) {
                Text(errorMsg ?: "Could not open PDF locally.", color = Color.White)
                Spacer(Modifier.height(12.dp))
                OutlinedButton(onClick = onOpenExternally) {
                    Text("Open with PDF app", color = Color.White)
                }
            }
        } else {
            val renderer = rendererHolder.second
            LazyColumn(
                modifier = Modifier.fillMaxSize().padding(12.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                items(pageCount) { pageIndex ->
                    var pageBitmap by remember(pageIndex, renderer, zoom) { mutableStateOf<Bitmap?>(null) }
                    LaunchedEffect(pageIndex, renderer, zoom) {
                        pageBitmap = withContext(Dispatchers.IO) {
                            runCatching {
                                synchronized(renderer) {
                                    renderer.openPage(pageIndex).use { page ->
                                        val w = (page.width * 1.5f * zoom).toInt().coerceIn(320, 2200)
                                        val h = (page.height * (w.toFloat() / page.width)).toInt().coerceAtLeast(1)
                                        val bmp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
                                        page.render(bmp, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
                                        bmp
                                    }
                                }
                            }.getOrNull()
                        }
                    }

                    Surface(color = Color.White, shape = RoundedCornerShape(8.dp), modifier = Modifier.fillMaxWidth()) {
                        Column {
                            val bmp = pageBitmap
                            if (bmp != null) {
                                Image(
                                    bitmap = bmp.asImageBitmap(),
                                    contentDescription = "Page ${pageIndex + 1}",
                                    contentScale = ContentScale.FillWidth,
                                    modifier = Modifier.fillMaxWidth()
                                )
                            } else {
                                Box(modifier = Modifier.fillMaxWidth().height(200.dp), contentAlignment = Alignment.Center) {
                                    CircularProgressIndicator()
                                }
                            }
                            Text(
                                text = "Page ${pageIndex + 1} of $pageCount",
                                style = MaterialTheme.typography.labelSmall,
                                color = Color(0xFF525E6B),
                                modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp)
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun DocumentTextPreview(
    attachment: PendingAttachment,
    resolvedUri: Uri?,
    onOpenExternally: (() -> Unit)?
) {
    Surface(
        modifier = Modifier.fillMaxSize().padding(16.dp),
        color = Color.White,
        shape = RoundedCornerShape(16.dp)
    ) {
        Column(modifier = Modifier.fillMaxSize().padding(16.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Default.Description, contentDescription = null, tint = Color(0xFF0F6270))
                Spacer(Modifier.width(8.dp))
                Text(attachment.displayName, style = MaterialTheme.typography.titleMedium, modifier = Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            Spacer(Modifier.height(12.dp))
            if (attachment.extractedText.isNotBlank()) {
                Text(
                    text = attachment.extractedText,
                    style = MaterialTheme.typography.bodyMedium.copy(fontFamily = FontFamily.Monospace),
                    color = Color(0xFF14181F),
                    modifier = Modifier.weight(1f).verticalScroll(rememberScrollState())
                )
            } else {
                Column(
                    modifier = Modifier.weight(1f).fillMaxWidth(),
                    verticalArrangement = Arrangement.Center,
                    horizontalAlignment = Alignment.CenterHorizontally
                ) {
                    Text(
                        text = attachment.summaryNote.ifBlank {
                            "No built-in preview parser exists for this file type."
                        },
                        style = MaterialTheme.typography.bodyMedium,
                        color = Color(0xFF525E6B)
                    )
                    if (resolvedUri != null && onOpenExternally != null) {
                        Spacer(Modifier.height(16.dp))
                        Button(onClick = onOpenExternally) {
                            Icon(Icons.Default.OpenInNew, contentDescription = null)
                            Spacer(Modifier.width(8.dp))
                            Text("Open in another app")
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun MissingAttachmentNotice(displayName: String) {
    Column(
        modifier = Modifier.fillMaxSize().padding(28.dp),
        verticalArrangement = Arrangement.Center,
        horizontalAlignment = Alignment.CenterHorizontally
    ) {
        Text("File no longer available", color = Color.White, style = MaterialTheme.typography.titleMedium)
        Spacer(Modifier.height(8.dp))
        Text(
            text = "PICO still has the record for $displayName, but the underlying file could not be opened. Re-attach it if you need to view it again.",
            color = Color(0xFFB3C0CC),
            style = MaterialTheme.typography.bodyMedium
        )
    }
}

private fun formatDurationMs(ms: Long): String {
    val totalSecs = (ms / 1000L).coerceAtLeast(0L)
    val mins = totalSecs / 60L
    val secs = totalSecs % 60L
    return String.format("%d:%02d", mins, secs)
}

package com.pico.companion.developer

import android.content.Context
import android.net.Uri
import java.io.BufferedOutputStream
import java.io.File
import java.io.FileInputStream
import java.nio.file.Files
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream

/**
 * Application source export policy and streaming ZIP helper for Android.
 *
 * IMPORTANT HONESTY NOTE:
 * A compiled Android APK does not normally contain its own build-time Kotlin/Gradle
 * source tree. This manager NEVER fabricates an APK-only substitute ZIP. It exports
 * a real source archive ONLY when an explicit source workspace directory is provided
 * (for example, during developer testing or from an authorized SAF folder), and
 * otherwise reports that source export is unavailable on a standalone installed APK.
 */
object SourceExportManager {

    data class ExportReport(
        val success: Boolean,
        val archiveFilename: String?,
        val includedEntries: Int,
        val excludedEntries: Int,
        val bytesWritten: Long,
        val message: String,
        val excludedCategories: List<String> = DEFAULT_EXCLUDED_CATEGORIES
    )

    val DEFAULT_EXCLUDED_CATEGORIES = listOf(
        "build/, .gradle/, node_modules/, dist/, dist-server/, .git/",
        ".env files (except .env.example), API keys, keystores, .jks, .pem, .p12, local.properties",
        "User data (Room DB, DataStore, conversations, notes, reminders, media, learning records)",
        "Existing archives (*.zip, *.apk, *.aab) and SQLite files (*.db, *.sqlite)",
        "Symbolic links and paths outside the source root"
    )

    private val EXCLUDED_DIR_NAMES = setOf(
        "build", ".gradle", "node_modules", "dist", "dist-server", ".git", ".idea", ".kotlin", "tmp"
    )

    private val SECRET_EXTENSIONS = setOf("keystore", "jks", "pem", "p12", "pfx", "key", "crt", "cert", "der")
    private val ARCHIVE_EXTENSIONS = setOf("zip", "tar", "gz", "tgz", "apk", "aab")
    private val DB_EXTENSIONS = setOf("db", "db-wal", "db-shm", "sqlite", "sqlite3")

    private val SECRET_FILE_NAMES = setOf(
        "local.properties", "google-services.json", "keystore.properties", "signing.properties", "credentials.json"
    )

    private val SECRET_PATTERNS = listOf(
        Regex("AIza[0-9A-Za-z_-]{20,}"),
        Regex("\\bsk-[0-9A-Za-z]{20,}"),
        Regex("-----BEGIN (?:RSA |EC |DSA |OPENSSH )?PRIVATE KEY-----")
    )

    fun createTimestampedFilename(now: Date = Date()): String {
        val stamp = SimpleDateFormat("yyyyMMdd-HHmmss", Locale.US).format(now)
        return "pico-source-$stamp.zip"
    }

    /**
     * Streams a validated source archive to a SAF document URI created with
     * ActivityResultContracts.CreateDocument("application/zip").
     */
    fun exportFromSourceDirectory(
        context: Context,
        sourceRoot: File?,
        destinationUri: Uri
    ): ExportReport {
        if (sourceRoot == null || !sourceRoot.exists() || !sourceRoot.isDirectory) {
            return ExportReport(
                success = false,
                archiveFilename = null,
                includedEntries = 0,
                excludedEntries = 0,
                bytesWritten = 0L,
                message = "No build-time source tree is bundled inside this installed APK. Use the PICO web companion or desktop workspace to export the complete source ZIP."
            )
        }

        val canonicalRoot = sourceRoot.canonicalPath + File.separator
        val filename = createTimestampedFilename()
        val tempZip = File.createTempFile("pico-source-export-", ".zip", context.cacheDir)
        var included = 0
        var excluded = 0

        return try {
            val collected = mutableListOf<Pair<File, String>>()

            fun walk(dir: File) {
                val children = dir.listFiles()?.sortedBy { it.name } ?: return
                for (child in children) {
                    if (Files.isSymbolicLink(child.toPath())) {
                        excluded += 1
                        continue
                    }
                    val canonical = child.canonicalPath
                    if (!canonical.startsWith(canonicalRoot)) {
                        excluded += 1
                        continue
                    }
                    if (child.isDirectory) {
                        if (child.name in EXCLUDED_DIR_NAMES) {
                            excluded += 1
                        } else {
                            walk(child)
                        }
                    } else if (child.isFile) {
                        val lower = child.name.lowercase(Locale.US)
                        val ext = child.extension.lowercase(Locale.US)
                        val isEnvSecret = lower == ".env" || (lower.startsWith(".env.") && lower != ".env.example")
                        if (isEnvSecret || lower in SECRET_FILE_NAMES || ext in SECRET_EXTENSIONS || ext in DB_EXTENSIONS || ext in ARCHIVE_EXTENSIONS) {
                            excluded += 1
                            continue
                        }
                        if (containsPotentialSecret(child)) {
                            throw IllegalStateException("Export blocked: potential secret detected in ${child.name}.")
                        }
                        val relPath = canonical.removePrefix(canonicalRoot).replace(File.separatorChar, '/')
                        collected.add(child to relPath)
                    }
                }
            }

            walk(sourceRoot)

            if (collected.isEmpty()) {
                return ExportReport(
                    success = false,
                    archiveFilename = filename,
                    includedEntries = 0,
                    excludedEntries = excluded,
                    bytesWritten = 0L,
                    message = "Source directory contained no exportable source files."
                )
            }

            ZipOutputStream(BufferedOutputStream(tempZip.outputStream())).use { zos ->
                val buffer = ByteArray(16 * 1024)
                for ((file, relPath) in collected) {
                    zos.putNextEntry(ZipEntry(relPath))
                    FileInputStream(file).use { fis ->
                        while (true) {
                            val read = fis.read(buffer)
                            if (read <= 0) break
                            zos.write(buffer, 0, read)
                        }
                    }
                    zos.closeEntry()
                    included += 1
                }
            }

            context.contentResolver.openOutputStream(destinationUri)?.use { out ->
                FileInputStream(tempZip).use { fis ->
                    fis.copyTo(out)
                }
            } ?: throw IllegalStateException("Could not open destination URI for writing.")

            ExportReport(
                success = true,
                archiveFilename = filename,
                includedEntries = included,
                excludedEntries = excluded,
                bytesWritten = tempZip.length(),
                message = "Exported $included source file(s) ($filename)."
            )
        } catch (err: Exception) {
            ExportReport(
                success = false,
                archiveFilename = filename,
                includedEntries = included,
                excludedEntries = excluded,
                bytesWritten = 0L,
                message = err.message ?: "Source export failed."
            )
        } finally {
            if (tempZip.exists()) {
                tempZip.delete()
            }
        }
    }

    private fun containsPotentialSecret(file: File): Boolean {
        if (file.length() > 1024 * 1024) return false
        val lowerExt = file.extension.lowercase(Locale.US)
        if (lowerExt in setOf("png", "jpg", "jpeg", "webp", "gif", "ico", "ttf", "otf", "woff", "woff2")) {
            return false
        }
        val text = runCatching { file.readText(Charsets.UTF_8) }.getOrNull() ?: return false
        return SECRET_PATTERNS.any { it.containsMatchIn(text) }
    }
}

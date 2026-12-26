package com.pico.companion.attachments

import android.content.Context
import android.net.Uri
import android.util.Xml
import com.tom_roush.pdfbox.android.PDFBoxResourceLoader
import com.tom_roush.pdfbox.pdmodel.PDDocument
import com.tom_roush.pdfbox.text.PDFTextStripper
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.xmlpull.v1.XmlPullParser
import java.io.InputStream
import java.util.zip.ZipInputStream

/**
 * Local, zero-cost document parser and extractor for Android.
 *
 * Supported genuine local parsers:
 *  - PDF (via Apache-2.0 pdfbox-android: preserves page boundaries & detects scanned PDFs needing OCR)
 *  - TXT, MD, CSV, JSON, XML, HTML, source code (UTF-8 buffered reader)
 *  - DOCX, XLSX, PPTX, ODT, ODS, ODP (safe ZipInputStream + Android XmlPullParser)
 *  - ZIP archives (bounded entry listing without extraction or zip-bomb risk)
 *
 * Legacy binary Office (.doc/.xls/.ppt) are reported honestly as unsupported without a heavy parser.
 */
class DocumentIntelligenceEngine(private val context: Context) {

    @Volatile private var pdfBoxInitialized = false

    private fun ensurePdfBox() {
        if (!pdfBoxInitialized) {
            synchronized(this) {
                if (!pdfBoxInitialized) {
                    PDFBoxResourceLoader.init(context.applicationContext)
                    pdfBoxInitialized = true
                }
            }
        }
    }

    suspend fun extract(uri: Uri, fileName: String, mimeType: String): ExtractedDocumentResult =
        withContext(Dispatchers.IO) {
            val ext = fileName.substringAfterLast('.', "").lowercase()
            val category = AttachmentClassifier.classify(mimeType, fileName)

            try {
                when {
                    ext == "pdf" || mimeType == "application/pdf" -> extractPdf(uri)
                    ext == "docx" -> extractOfficeXml(uri, listOf("word/document.xml"), "DOCX")
                    ext == "xlsx" -> extractOfficeXml(uri, listOf("xl/sharedStrings.xml"), "XLSX", prefixMatch = "xl/worksheets/sheet")
                    ext == "pptx" -> extractOfficeXml(uri, emptyList(), "PPTX", prefixMatch = "ppt/slides/slide")
                    ext in setOf("odt", "ods", "odp") -> extractOfficeXml(uri, listOf("content.xml"), ext.uppercase())
                    ext == "zip" || mimeType == "application/zip" -> listZipEntries(uri)
                    ext in setOf("doc", "xls", "ppt") -> ExtractedDocumentResult(
                        category = category,
                        status = AttachmentProcessingStatus.UNSUPPORTED_PARSER,
                        extractedText = "",
                        pageOrSectionCount = 0,
                        summaryNote = "Legacy binary .$ext format is not parsed locally. Save as .${ext}x or .pdf for offline extraction."
                    )
                    category == AttachmentCategory.DOCUMENT || mimeType.startsWith("text/") -> extractPlainText(uri, ext)
                    else -> ExtractedDocumentResult(
                        category = category,
                        status = AttachmentProcessingStatus.UNSUPPORTED_PARSER,
                        extractedText = "",
                        pageOrSectionCount = 0,
                        summaryNote = "File attached safely, but no local text parser exists for this format."
                    )
                }
            } catch (err: Exception) {
                ExtractedDocumentResult(
                    category = category,
                    status = AttachmentProcessingStatus.ERROR,
                    extractedText = "",
                    pageOrSectionCount = 0,
                    summaryNote = "Could not parse file: ${err.message ?: "unknown error"}."
                )
            }
        }

    private fun extractPdf(uri: Uri): ExtractedDocumentResult {
        ensurePdfBox()
        val input = context.contentResolver.openInputStream(uri)
            ?: return ExtractedDocumentResult(
                AttachmentCategory.DOCUMENT,
                AttachmentProcessingStatus.ERROR,
                "",
                0,
                "Could not open PDF stream."
            )

        input.use { stream ->
            PDDocument.load(stream).use { doc ->
                val pageCount = doc.numberOfPages
                val stripper = PDFTextStripper()
                val builder = StringBuilder()
                val maxPages = pageCount.coerceAtMost(MAX_PDF_PAGES)
                var truncated = pageCount > MAX_PDF_PAGES

                for (page in 1..maxPages) {
                    stripper.startPage = page
                    stripper.endPage = page
                    val pageText = stripper.getText(doc).trim()
                    if (pageText.isNotEmpty()) {
                        builder.append("\n--- Page ").append(page).append(" ---\n")
                        builder.append(pageText).append("\n")
                    }
                    if (builder.length > MAX_EXTRACTED_CHARS) {
                        truncated = true
                        break
                    }
                }

                val text = builder.toString().trim().take(MAX_EXTRACTED_CHARS)
                val info = doc.documentInformation
                val meta = buildMap {
                    put("pages", pageCount.toString())
                    info?.title?.takeIf { it.isNotBlank() }?.let { put("title", it) }
                    info?.author?.takeIf { it.isNotBlank() }?.let { put("author", it) }
                }

                return if (text.isEmpty()) {
                    ExtractedDocumentResult(
                        category = AttachmentCategory.DOCUMENT,
                        status = AttachmentProcessingStatus.NEEDS_OCR,
                        extractedText = "",
                        pageOrSectionCount = pageCount,
                        summaryNote = "This PDF ($pageCount page(s)) contains no selectable text — it appears to be scanned images and requires OCR.",
                        metadata = meta
                    )
                } else {
                    ExtractedDocumentResult(
                        category = AttachmentCategory.DOCUMENT,
                        status = AttachmentProcessingStatus.EXTRACTED,
                        extractedText = text,
                        pageOrSectionCount = pageCount,
                        summaryNote = "Extracted text from $maxPages of $pageCount PDF page(s) locally." + if (truncated) " (Truncated at safe limit.)" else "",
                        metadata = meta,
                        truncated = truncated
                    )
                }
            }
        }
    }

    private fun extractPlainText(uri: Uri, ext: String): ExtractedDocumentResult {
        val stream = context.contentResolver.openInputStream(uri)
            ?: return ExtractedDocumentResult(
                AttachmentCategory.DOCUMENT,
                AttachmentProcessingStatus.ERROR,
                "",
                0,
                "Could not open text file."
            )
        stream.use { s ->
            val buf = ByteArray(MAX_EXTRACTED_CHARS)
            val read = s.read(buf)
            val text = if (read > 0) String(buf, 0, read, Charsets.UTF_8) else ""
            val lines = if (text.isEmpty()) 0 else text.count { it == '\n' } + 1
            val truncated = s.read() != -1
            return ExtractedDocumentResult(
                category = AttachmentCategory.DOCUMENT,
                status = AttachmentProcessingStatus.EXTRACTED,
                extractedText = text,
                pageOrSectionCount = lines,
                summaryNote = "Read $lines line(s) of ${ext.ifEmpty { "text" }} locally." + if (truncated) " (Truncated at safe limit.)" else "",
                metadata = mapOf("lines" to lines.toString()),
                truncated = truncated
            )
        }
    }

    private fun extractOfficeXml(
        uri: Uri,
        exactEntries: List<String>,
        label: String,
        prefixMatch: String? = null
    ): ExtractedDocumentResult {
        val stream = context.contentResolver.openInputStream(uri)
            ?: return ExtractedDocumentResult(
                AttachmentCategory.DOCUMENT,
                AttachmentProcessingStatus.ERROR,
                "",
                0,
                "Could not open $label file."
            )

        val builder = StringBuilder()
        var sections = 0
        var totalRead = 0L

        stream.use { raw ->
            ZipInputStream(raw).use { zis ->
                while (true) {
                    val entry = zis.nextEntry ?: break
                    val name = entry.name
                    val matched = name in exactEntries || (prefixMatch != null && name.startsWith(prefixMatch) && name.endsWith(".xml"))
                    if (matched && !entry.isDirectory) {
                        sections += 1
                        builder.append("\n--- ").append(name).append(" ---\n")
                        totalRead += extractXmlText(zis, builder, MAX_EXTRACTED_CHARS - builder.length)
                        if (totalRead > MAX_ZIP_UNCOMPRESSED_BYTES || builder.length >= MAX_EXTRACTED_CHARS) {
                            break
                        }
                    }
                    zis.closeEntry()
                }
            }
        }

        val text = builder.toString().trim().take(MAX_EXTRACTED_CHARS)
        return if (text.isEmpty()) {
            ExtractedDocumentResult(
                category = AttachmentCategory.DOCUMENT,
                status = AttachmentProcessingStatus.ERROR,
                extractedText = "",
                pageOrSectionCount = sections,
                summaryNote = "No readable text found inside this $label archive."
            )
        } else {
            ExtractedDocumentResult(
                category = AttachmentCategory.DOCUMENT,
                status = AttachmentProcessingStatus.EXTRACTED,
                extractedText = text,
                pageOrSectionCount = sections,
                summaryNote = "Extracted text from $sections $label section(s) locally.",
                metadata = mapOf("format" to label, "sections" to sections.toString()),
                truncated = builder.length >= MAX_EXTRACTED_CHARS
            )
        }
    }

    private fun extractXmlText(input: InputStream, out: StringBuilder, remainingBudget: Int): Long {
        if (remainingBudget <= 0) return 0L
        val parser = Xml.newPullParser()
        parser.setInput(input, "UTF-8")
        var bytes = 0L
        var event = parser.eventType
        while (event != XmlPullParser.END_DOCUMENT && out.length < MAX_EXTRACTED_CHARS) {
            if (event == XmlPullParser.TEXT) {
                val chunk = parser.text?.trim().orEmpty()
                if (chunk.isNotEmpty()) {
                    out.append(chunk).append(' ')
                    bytes += chunk.length.toLong()
                }
            }
            event = parser.next()
        }
        return bytes
    }

    private fun listZipEntries(uri: Uri): ExtractedDocumentResult {
        val stream = context.contentResolver.openInputStream(uri)
            ?: return ExtractedDocumentResult(
                AttachmentCategory.ARCHIVE,
                AttachmentProcessingStatus.ERROR,
                "",
                0,
                "Could not open ZIP archive."
            )
        val entries = mutableListOf<String>()
        var count = 0
        stream.use { raw ->
            ZipInputStream(raw).use { zis ->
                while (count < MAX_ZIP_LIST_ENTRIES) {
                    val entry = zis.nextEntry ?: break
                    count += 1
                    if (!entry.name.contains("..")) {
                        entries.add(entry.name)
                    }
                    zis.closeEntry()
                }
            }
        }
        return ExtractedDocumentResult(
            category = AttachmentCategory.ARCHIVE,
            status = AttachmentProcessingStatus.EXTRACTED,
            extractedText = entries.joinToString("\n"),
            pageOrSectionCount = count,
            summaryNote = "Listed $count archive entry(ies) safely without extracting.",
            metadata = mapOf("entries" to count.toString())
        )
    }

    companion object {
        const val MAX_PDF_PAGES = 40
        const val MAX_EXTRACTED_CHARS = 32_000
        const val MAX_ZIP_LIST_ENTRIES = 200
        const val MAX_ZIP_UNCOMPRESSED_BYTES = 8L * 1024L * 1024L
    }
}

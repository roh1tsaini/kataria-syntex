package com.katariasyntex.threads

import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.os.CancellationSignal
import android.os.Handler
import android.os.Looper
import android.os.ParcelFileDescriptor
import android.print.PageRange
import android.print.PrintAttributes
import android.print.PrintDocumentAdapter
import android.print.PrintDocumentInfo
import android.print.PrintManager
import android.util.Base64
import androidx.core.content.FileProvider
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

/** Prints and shares finished, app-generated PDFs. It draws nothing itself. */
@CapacitorPlugin(name = "DocumentPrint")
class DocumentPrintPlugin : Plugin() {
    private companion object {
        /** One message for every way a print can fail, so the dialog copy the
         *  renderer shows stays in one place. */
        const val PRINT_FAILED = "Could not open printing. Try again."
        const val SHARE_FAILED = "Could not share the PDF. Try again."

        /** Grace after the app resumes before a print job is released. A print
         *  service or OEM that never calls onFinish would otherwise refuse
         *  every later print for the life of the process. onFinish normally
         *  lands inside this window. */
        const val RESUME_GRACE_MS = 2_000L

        /** Largest PDF taken from the page, in base64 characters (20 MB). */
        const val MAX_DATA_CHARS = 28_000_000
        const val MAX_TITLE_CHARS = 200
        const val MAX_FILE_NAME_CHARS = 120

        /** The only folder the file provider can hand out (pdf_share_paths.xml). */
        const val SHARE_FOLDER = "shared-pdf"
        const val PDF_TYPE = "application/pdf"
        val PDF_HEADER = "%PDF-".toByteArray(Charsets.US_ASCII)
    }

    /** One open print dialog: the call that waits for it, settled once. */
    private class PrintJob(val call: PluginCall)

    /** The open job. Only the main thread reads or writes it. */
    private var printing: PrintJob? = null

    private val mainHandler = Handler(Looper.getMainLooper())

    /** The armed resume grace, or null once disarmed. */
    private var resumeGrace: Runnable? = null

    /** Writes shared files off the main thread. Created with the first share. */
    private var fileExecutor: ExecutorService? = null

    /** The PDF in `data`, or null when it is missing, too large or no PDF. */
    private fun readPdf(call: PluginCall): ByteArray? {
        val data = call.getString("data") ?: return null
        if (data.length > MAX_DATA_CHARS) return null
        val bytes = try {
            Base64.decode(data, Base64.DEFAULT)
        } catch (_: IllegalArgumentException) {
            return null
        }
        if (bytes.size < PDF_HEADER.size) return null
        return if (PDF_HEADER.indices.all { bytes[it] == PDF_HEADER[it] }) bytes else null
    }

    private fun readTitle(call: PluginCall): String? =
        call.getString("title")?.takeIf { it.isNotBlank() && it.length <= MAX_TITLE_CHARS }

    // Printing

    @PluginMethod
    fun printPdf(call: PluginCall) {
        val bytes = readPdf(call)
        val title = readTitle(call)
        val mediaSize = when (call.getString("paper")) {
            "a5-portrait" -> PrintAttributes.MediaSize.ISO_A5
            "a5-landscape" -> PrintAttributes.MediaSize.ISO_A5.asLandscape()
            "a4-portrait" -> PrintAttributes.MediaSize.ISO_A4
            "a4-landscape" -> PrintAttributes.MediaSize.ISO_A4.asLandscape()
            else -> null
        }
        if (bytes == null || title == null || mediaSize == null) {
            call.reject("Invalid print document")
            return
        }
        // Captured once: the bridge calls this on a worker, and posting to an
        // activity that is finishing or already destroyed throws instead of
        // rejecting the call.
        val currentActivity = activity
        if (currentActivity == null || currentActivity.isFinishing || currentActivity.isDestroyed) {
            call.reject(PRINT_FAILED)
            return
        }
        currentActivity.runOnUiThread {
            if (printing != null) {
                call.reject("Finish the current print dialog before printing again.")
                return@runOnUiThread
            }
            val job = PrintJob(call)
            printing = job
            try {
                val manager = currentActivity.getSystemService(Context.PRINT_SERVICE) as PrintManager
                val attributes = PrintAttributes.Builder()
                    .setMediaSize(mediaSize)
                    .setColorMode(PrintAttributes.COLOR_MODE_MONOCHROME)
                    // The pages already carry their own margins.
                    .setMinMargins(PrintAttributes.Margins.NO_MARGINS)
                    .build()
                manager.print(title, PdfAdapter(title, bytes) { finish(job) }, attributes)
            } catch (_: Exception) {
                finish(job, PRINT_FAILED)
            }
        }
    }

    /** Hands the finished bytes to the print service, page sizes unchanged. */
    private class PdfAdapter(
        private val title: String,
        private val bytes: ByteArray,
        private val onClosed: () -> Unit,
    ) : PrintDocumentAdapter() {
        override fun onLayout(
            oldAttributes: PrintAttributes?,
            newAttributes: PrintAttributes?,
            signal: CancellationSignal?,
            callback: LayoutResultCallback?,
            extras: Bundle?,
        ) {
            if (signal?.isCanceled == true) {
                callback?.onLayoutCancelled()
                return
            }
            // The service counts the pages itself from the bytes.
            val info = PrintDocumentInfo.Builder("$title.pdf")
                .setContentType(PrintDocumentInfo.CONTENT_TYPE_DOCUMENT)
                .setPageCount(PrintDocumentInfo.PAGE_COUNT_UNKNOWN)
                .build()
            // The content never depends on the chosen paper, so only the first
            // layout is new to the service.
            callback?.onLayoutFinished(info, oldAttributes == null)
        }

        override fun onWrite(
            pages: Array<out PageRange>?,
            destination: ParcelFileDescriptor?,
            signal: CancellationSignal?,
            callback: WriteResultCallback?,
        ) {
            if (signal?.isCanceled == true) {
                callback?.onWriteCancelled()
                return
            }
            if (destination == null) {
                callback?.onWriteFailed(PRINT_FAILED)
                return
            }
            try {
                // The descriptor belongs to the framework, which closes it.
                FileOutputStream(destination.fileDescriptor).write(bytes)
                callback?.onWriteFinished(arrayOf(PageRange.ALL_PAGES))
            } catch (_: Exception) {
                callback?.onWriteFailed(PRINT_FAILED)
            }
        }

        /** Runs once the dialog closes, printed or cancelled. */
        override fun onFinish() = onClosed()
    }

    /** Settles a job once. A late onFinish from an older job does nothing. */
    private fun finish(job: PrintJob, error: String? = null) {
        if (printing !== job) return
        printing = null
        cancelResumeGrace()
        if (error == null) job.call.resolve() else job.call.reject(error)
    }

    private fun cancelResumeGrace() {
        resumeGrace?.let { mainHandler.removeCallbacks(it) }
        resumeGrace = null
    }

    /** Releases a job once the app is back in front and onFinish has still not
     *  arrived; a second resume re-arms the grace from that moment. */
    override fun handleOnResume() {
        val job = printing
        if (job != null) {
            cancelResumeGrace()
            val grace = Runnable { finish(job) }
            resumeGrace = grace
            mainHandler.postDelayed(grace, RESUME_GRACE_MS)
        }
        super.handleOnResume()
    }

    // Sharing

    @PluginMethod
    fun sharePdf(call: PluginCall) {
        val bytes = readPdf(call)
        val title = readTitle(call)
        val fileName = call.getString("fileName")?.takeIf(::isSafeFileName)
        if (bytes == null || title == null || fileName == null) {
            call.reject("Invalid share document")
            return
        }
        executor().execute {
            val file = try {
                writeShareFile(fileName, bytes)
            } catch (_: Exception) {
                call.reject(SHARE_FAILED)
                return@execute
            }
            val currentActivity = activity
            if (currentActivity == null || currentActivity.isFinishing || currentActivity.isDestroyed) {
                call.reject(SHARE_FAILED)
                return@execute
            }
            currentActivity.runOnUiThread {
                try {
                    val uri = FileProvider.getUriForFile(
                        currentActivity,
                        "${currentActivity.packageName}.pdfshare",
                        file,
                    )
                    val send = Intent(Intent.ACTION_SEND).apply {
                        type = PDF_TYPE
                        putExtra(Intent.EXTRA_STREAM, uri)
                        putExtra(Intent.EXTRA_SUBJECT, title)
                        // The clip carries the read grant through the chooser.
                        clipData = ClipData.newRawUri(title, uri)
                        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                    }
                    currentActivity.startActivity(Intent.createChooser(send, title))
                    call.resolve()
                } catch (_: ActivityNotFoundException) {
                    call.reject(SHARE_FAILED)
                } catch (_: RuntimeException) {
                    call.reject(SHARE_FAILED)
                }
            }
        }
    }

    /** A plain file name: no folder, no hidden file, and only ever a PDF. */
    private fun isSafeFileName(name: String): Boolean =
        name.length in 5..MAX_FILE_NAME_CHARS &&
            name.endsWith(".pdf") &&
            !name.startsWith(".") &&
            name.none { it == '/' || it == '\\' || it.isISOControl() }

    /** The app that received the last share may still be reading it, so its file
     *  stays until the next share empties the folder. */
    private fun writeShareFile(fileName: String, bytes: ByteArray): File {
        val folder = File(context.cacheDir, SHARE_FOLDER)
        folder.deleteRecursively()
        if (!folder.mkdirs() && !folder.isDirectory) throw IOException("share folder")
        return File(folder, fileName).apply { writeBytes(bytes) }
    }

    @Synchronized
    private fun executor(): ExecutorService =
        fileExecutor ?: Executors.newSingleThreadExecutor().also { fileExecutor = it }

    override fun handleOnDestroy() {
        // A call still waiting for a dialog would otherwise never answer, and
        // would hold the PDF for the life of the app.
        printing?.let { finish(it, PRINT_FAILED) }
        synchronized(this) {
            fileExecutor?.shutdown()
            fileExecutor = null
        }
        super.handleOnDestroy()
    }
}

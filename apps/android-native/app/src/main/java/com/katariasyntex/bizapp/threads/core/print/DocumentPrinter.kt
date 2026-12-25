package com.katariasyntex.bizapp.threads.core.print

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import android.content.Intent
import android.graphics.pdf.PdfDocument
import android.os.Bundle
import android.os.CancellationSignal
import android.os.Handler
import android.os.Looper
import android.os.ParcelFileDescriptor
import android.print.PageRange
import android.print.PrintAttributes
import android.print.PrintDocumentAdapter
import android.print.PrintManager
import android.view.View
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.core.content.FileProvider
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import java.io.File
import java.io.FileOutputStream
import kotlin.coroutines.resume
import kotlin.math.ceil

fun Context.findActivity(): Activity? {
    var context: Context = this
    while (context is ContextWrapper) {
        if (context is Activity) return context
        context = context.baseContext
    }
    return null
}

object DocumentPrinter {
    private val mainHandler = Handler(Looper.getMainLooper())
    private var activeView: WebView? = null
    private var handedOff = false
    private var resumeGrace: Runnable? = null

    private fun mediaSize(paper: PrintPaper): PrintAttributes.MediaSize = when (paper) {
        PrintPaper.A5_LANDSCAPE -> PrintAttributes.MediaSize.ISO_A5.asLandscape()
        PrintPaper.A4_PORTRAIT -> PrintAttributes.MediaSize.ISO_A4
    }

    private fun attributes(paper: PrintPaper): PrintAttributes {
        val builder = PrintAttributes.Builder()
            .setMediaSize(mediaSize(paper))
            .setColorMode(PrintAttributes.COLOR_MODE_MONOCHROME)
        builder.setMinMargins(PrintAttributes.Margins.NO_MARGINS)
        return builder.build()
    }

    private fun createWebView(
        activity: Activity,
        html: String,
        onFinished: (WebView) -> Unit,
        onError: (WebView, String) -> Unit,
    ): WebView {
        val view = WebView(activity)
        view.setLayerType(View.LAYER_TYPE_SOFTWARE, null)
        view.settings.javaScriptEnabled = false
        view.settings.blockNetworkLoads = true
        view.settings.allowFileAccess = false
        view.settings.allowContentAccess = false
        var settled = false
        view.webViewClient = object : WebViewClient() {
            override fun onPageFinished(webView: WebView, url: String) {
                if (settled) return
                settled = true
                onFinished(webView)
            }

            override fun onReceivedError(webView: WebView, request: WebResourceRequest, error: WebResourceError) {
                if (!request.isForMainFrame || settled) return
                settled = true
                onError(webView, "Could not prepare the document.")
            }
        }
        view.loadDataWithBaseURL(null, html, "text/html", "UTF-8", null)
        return view
    }

    private fun release(view: WebView) {
        cancelResumeGrace()
        if (activeView === view) {
            activeView = null
            handedOff = false
        }
        mainHandler.post { runCatching { view.destroy() } }
    }

    private fun cancelResumeGrace() {
        resumeGrace?.let { mainHandler.removeCallbacks(it) }
        resumeGrace = null
    }

    fun onActivityResumed() {
        val view = activeView ?: return
        if (!handedOff) return
        cancelResumeGrace()
        val grace = Runnable {
            resumeGrace = null
            if (activeView === view && handedOff) release(view)
        }
        resumeGrace = grace
        mainHandler.postDelayed(grace, 2_000L)
    }

    suspend fun print(activity: Activity, document: PrintDocument): Result<Unit> = withContext(Dispatchers.Main) {
        if (activeView != null) {
            return@withContext Result.failure(IllegalStateException("Finish the current print dialog before printing again."))
        }
        suspendCancellableCoroutine { cont ->
            val view = createWebView(
                activity = activity,
                html = document.html,
                onFinished = { webView ->
                    try {
                        val manager = activity.getSystemService(Context.PRINT_SERVICE) as PrintManager
                        val delegate = webView.createPrintDocumentAdapter(document.title)
                        val adapter = object : PrintDocumentAdapter() {
                            override fun onStart() = delegate.onStart()

                            override fun onLayout(
                                oldAttributes: PrintAttributes?,
                                newAttributes: PrintAttributes?,
                                signal: CancellationSignal?,
                                callback: LayoutResultCallback?,
                                extras: Bundle?,
                            ) {
                                delegate.onLayout(oldAttributes, newAttributes, signal, callback, extras)
                            }

                            override fun onWrite(
                                pages: Array<out PageRange>?,
                                destination: ParcelFileDescriptor?,
                                signal: CancellationSignal?,
                                callback: WriteResultCallback?,
                            ) {
                                delegate.onWrite(pages, destination, signal, callback)
                            }

                            override fun onFinish() {
                                delegate.onFinish()
                                release(webView)
                            }
                        }
                        manager.print(document.title, adapter, attributes(document.paper))
                        activeView = webView
                        handedOff = true
                        if (cont.isActive) cont.resume(Result.success(Unit))
                    } catch (error: Exception) {
                        release(webView)
                        if (cont.isActive) cont.resume(Result.failure(error))
                    }
                },
                onError = { webView, message ->
                    release(webView)
                    if (cont.isActive) cont.resume(Result.failure(IllegalStateException(message)))
                },
            )
            activeView = view
            cont.invokeOnCancellation { release(view) }
        }
    }

    suspend fun sharePdf(activity: Activity, document: PrintDocument): Result<Unit> = withContext(Dispatchers.Main) {
        if (activeView != null) {
            return@withContext Result.failure(IllegalStateException("Finish the current print dialog before printing again."))
        }
        val directory = File(activity.cacheDir, "prints").apply { mkdirs() }
        val file = File(directory, document.fileName)
        val rendered = renderPdf(activity, document, file)
        if (rendered.isFailure) {
            return@withContext Result.failure(rendered.exceptionOrNull() ?: IllegalStateException("Could not create the PDF."))
        }
        try {
            val uri = FileProvider.getUriForFile(activity, "${activity.packageName}.fileprovider", file)
            val intent = Intent(Intent.ACTION_SEND).apply {
                type = "application/pdf"
                putExtra(Intent.EXTRA_STREAM, uri)
                putExtra(Intent.EXTRA_SUBJECT, document.title)
                putExtra(Intent.EXTRA_TITLE, document.title)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            activity.startActivity(Intent.createChooser(intent, "Share ${document.title}"))
            Result.success(Unit)
        } catch (error: Exception) {
            Result.failure(error)
        }
    }

    private suspend fun renderPdf(
        activity: Activity,
        document: PrintDocument,
        file: File,
    ): Result<Unit> = suspendCancellableCoroutine { cont ->
        val view = createWebView(
            activity = activity,
            html = document.html,
            onFinished = { webView ->
                mainHandler.postDelayed({
                    try {
                        val media = mediaSize(document.paper)
                        val widthPt = media.widthMils * 72f / 1000f
                        val heightPt = media.heightMils * 72f / 1000f
                        val scale = 96f / 72f
                        val widthPx = ceil(widthPt * scale).toInt()
                        val heightPx = ceil(heightPt * scale).toInt()
                        webView.measure(
                            View.MeasureSpec.makeMeasureSpec(widthPx, View.MeasureSpec.EXACTLY),
                            View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED),
                        )
                        val contentHeight = maxOf(webView.measuredHeight, webView.contentHeight, heightPx)
                        webView.layout(0, 0, widthPx, contentHeight)
                        val pdf = PdfDocument()
                        try {
                            val pages = ceil(contentHeight.toDouble() / heightPx).toInt().coerceAtLeast(1)
                            for (index in 0 until pages) {
                                val pageInfo = PdfDocument.PageInfo.Builder(widthPt.toInt(), heightPt.toInt(), index + 1).create()
                                val page = pdf.startPage(pageInfo)
                                val canvas = page.canvas
                                canvas.save()
                                canvas.scale(scale, scale)
                                canvas.clipRect(
                                    0f,
                                    (index * heightPx).toFloat(),
                                    widthPx.toFloat(),
                                    ((index + 1) * heightPx).toFloat(),
                                )
                                canvas.translate(0f, -(index * heightPx).toFloat())
                                webView.draw(canvas)
                                canvas.restore()
                                pdf.finishPage(page)
                            }
                            FileOutputStream(file).use { output -> pdf.writeTo(output) }
                        } finally {
                            pdf.close()
                        }
                        release(webView)
                        if (cont.isActive) cont.resume(Result.success(Unit))
                    } catch (error: Exception) {
                        release(webView)
                        if (cont.isActive) cont.resume(Result.failure(error))
                    }
                }, 150L)
            },
            onError = { webView, message ->
                release(webView)
                if (cont.isActive) cont.resume(Result.failure(IllegalStateException(message)))
            },
        )
        activeView = view
        cont.invokeOnCancellation { release(view) }
    }
}

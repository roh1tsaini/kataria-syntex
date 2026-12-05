package com.katariasyntex.bizapp

import android.content.Context
import android.os.Bundle
import android.os.CancellationSignal
import android.os.Handler
import android.os.Looper
import android.os.ParcelFileDescriptor
import android.print.PageRange
import android.print.PrintAttributes
import android.print.PrintDocumentAdapter
import android.print.PrintManager
import android.webkit.WebView
import android.webkit.WebViewClient
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin

/** Only renders app-generated documents; this WebView has no script or network access. */
@CapacitorPlugin(name = "DocumentPrint")
class DocumentPrintPlugin : Plugin() {
    private var printingView: WebView? = null

    @PluginMethod
    fun printDocument(call: PluginCall) {
        val html = call.getString("html")
        val title = call.getString("title")
        val paper = call.getString("paper") ?: "a5-portrait"
        val mediaSize = when (paper) {
            "a5-portrait" -> PrintAttributes.MediaSize.ISO_A5
            "a5-landscape" -> PrintAttributes.MediaSize.ISO_A5.asLandscape()
            "a4-portrait" -> PrintAttributes.MediaSize.ISO_A4
            "a4-landscape" -> PrintAttributes.MediaSize.ISO_A4.asLandscape()
            else -> null
        }
        if (html == null || html.length > 2_000_000 || title == null || title.length > 100 || mediaSize == null) {
            call.reject("Invalid print document")
            return
        }
        // Captured once: the bridge calls this on a worker, and posting to an
        // activity that is finishing or already destroyed throws instead of
        // rejecting the call.
        val currentActivity = activity
        if (currentActivity == null || currentActivity.isFinishing || currentActivity.isDestroyed) {
            call.reject("Could not open printing. Try again.")
            return
        }
        currentActivity.runOnUiThread {
            if (printingView != null) {
                call.reject("Finish the current print dialog before printing again.")
                return@runOnUiThread
            }
            val view = WebView(currentActivity)
            printingView = view
            view.settings.javaScriptEnabled = false
            view.settings.blockNetworkLoads = true
            view.settings.allowFileAccess = false
            view.settings.allowContentAccess = false
            var started = false
            view.webViewClient = object : WebViewClient() {
                override fun onPageFinished(webView: WebView, url: String) {
                    if (started) return
                    started = true
                    try {
                        val manager = currentActivity.getSystemService(Context.PRINT_SERVICE) as PrintManager
                        val delegate = webView.createPrintDocumentAdapter(title)
                        val adapter = object : PrintDocumentAdapter() {
                            override fun onStart() = delegate.onStart()
                            override fun onLayout(oldAttributes: PrintAttributes?, newAttributes: PrintAttributes?, signal: CancellationSignal?, callback: LayoutResultCallback?, extras: Bundle?) {
                                delegate.onLayout(oldAttributes, newAttributes, signal, callback, extras)
                            }
                            override fun onWrite(pages: Array<out PageRange>?, destination: ParcelFileDescriptor?, signal: CancellationSignal?, callback: WriteResultCallback?) {
                                delegate.onWrite(pages, destination, signal, callback)
                            }
                            override fun onFinish() {
                                delegate.onFinish()
                                webView.destroy()
                                printingView = null
                            }
                        }
                        val attributes = PrintAttributes.Builder()
                            .setMediaSize(mediaSize)
                            .setColorMode(PrintAttributes.COLOR_MODE_MONOCHROME)
                        // These fixed sheets already include their own insets.
                        if (paper == "a5-landscape" || paper == "a4-portrait") {
                            attributes.setMinMargins(PrintAttributes.Margins.NO_MARGINS)
                        }
                        manager.print(title, adapter, attributes.build())
                        call.resolve()
                    } catch (_: Exception) {
                        view.destroy()
                        printingView = null
                        call.reject("Could not open printing. Try again.")
                    }
                }
            }
            view.loadDataWithBaseURL(null, html, "text/html", "UTF-8", null)
        }
    }

    override fun handleOnDestroy() {
        // Take the reference here instead of inside the UI-thread runnable: the
        // activity may already be gone while the bridge tears plugins down, and
        // a runnable that never runs would leave the WebView (and its renderer
        // process) reachable for the life of the app.
        val view = printingView
        printingView = null
        if (view == null) return
        if (activity != null) {
            // Read again on purpose: the bridge can clear the activity between
            // the check and the call, so the call itself stays null-safe.
            activity?.runOnUiThread { view.destroy() }
            return
        }
        // No activity to post through, but the view still belongs to the main
        // thread: hand the destruction to the main looper so it always runs.
        Handler(Looper.getMainLooper()).post { view.destroy() }
    }
}

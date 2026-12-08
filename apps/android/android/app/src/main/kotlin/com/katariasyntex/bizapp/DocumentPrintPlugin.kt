package com.katariasyntex.bizapp

import android.annotation.TargetApi
import android.content.Context
import android.os.Build
import android.os.Bundle
import android.os.CancellationSignal
import android.os.Handler
import android.os.Looper
import android.os.ParcelFileDescriptor
import android.print.PageRange
import android.print.PrintAttributes
import android.print.PrintDocumentAdapter
import android.print.PrintManager
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin

/** Only renders app-generated documents; this WebView has no script or network access. */
@CapacitorPlugin(name = "DocumentPrint")
class DocumentPrintPlugin : Plugin() {
    private companion object {
        /** One message for every way the sheet can fail, so the dialog copy
         *  the renderer shows stays in one place. */
        const val PRINT_FAILED = "Could not open printing. Try again."
    }

    private var printingView: WebView? = null

    /** The call waiting for the page to render. Cleared the moment it settles,
     *  so a late page, error or teardown can never settle it twice. */
    private var pendingCall: PluginCall? = null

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
            call.reject(PRINT_FAILED)
            return
        }
        currentActivity.runOnUiThread {
            if (printingView != null) {
                call.reject("Finish the current print dialog before printing again.")
                return@runOnUiThread
            }
            val view = WebView(currentActivity)
            printingView = view
            pendingCall = call
            view.settings.javaScriptEnabled = false
            view.settings.blockNetworkLoads = true
            view.settings.allowFileAccess = false
            view.settings.allowContentAccess = false
            var started = false
            view.webViewClient = object : WebViewClient() {
                override fun onPageFinished(webView: WebView, url: String) {
                    // A page that already failed or was released must not open
                    // a print dialog, and one page prints once.
                    if (started || printingView !== webView) return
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
                                // The dialog is closed: the sheet is no longer
                                // needed, whatever ended it.
                                discard(webView)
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
                        settle()
                    } catch (_: Exception) {
                        discard(webView)
                        settle(PRINT_FAILED)
                    }
                }

                override fun onReceivedError(webView: WebView, request: WebResourceRequest, error: WebResourceError) {
                    // A lost sub-resource (a font, a badge) still leaves a
                    // printable sheet; only a lost main document is fatal. A
                    // settled call means the dialog is already open, and the
                    // adapter still needs this view.
                    if (!request.isForMainFrame || pendingCall == null) return
                    started = true
                    discard(webView)
                    settle(PRINT_FAILED)
                }

                // Added in API 26; minSdk is 24, where the framework never
                // calls it, so the override is inert there.
                @TargetApi(Build.VERSION_CODES.O)
                override fun onRenderProcessGone(webView: WebView, detail: RenderProcessGoneDetail): Boolean {
                    // The renderer died with the page, so nothing can print any
                    // more. Returning false lets WebView kill the app, so the
                    // view is always released here.
                    started = true
                    discard(webView)
                    settle(PRINT_FAILED)
                    return true
                }
            }
            view.loadDataWithBaseURL(null, html, "text/html", "UTF-8", null)
        }
    }

    /** Resolves or rejects the waiting call once; every later caller is a
     *  no-op, so an error after a handoff cannot settle the same call twice. */
    private fun settle(error: String? = null) {
        val call = pendingCall ?: return
        pendingCall = null
        if (error == null) call.resolve() else call.reject(error)
    }

    /** Drops a page this plugin still holds and destroys it once. */
    private fun discard(view: WebView) {
        // Identity, not just null: an error callback and the print adapter's
        // onFinish can both reach a view another path already released, and a
        // second destroy() on the same WebView throws.
        if (printingView !== view) return
        printingView = null
        // The view belongs to the main thread and that thread outlives the
        // activity, so the main looper - never `activity` - carries the
        // destroy when the plugin is torn down with the activity already gone.
        Handler(Looper.getMainLooper()).post { runCatching { view.destroy() } }
    }

    override fun handleOnDestroy() {
        // A call still waiting on a page would otherwise block every later
        // print and keep the WebView (and its renderer) reachable for the life
        // of the app.
        settle(PRINT_FAILED)
        // Take the reference here instead of inside the UI-thread runnable: the
        // activity may already be gone while the bridge tears plugins down, and
        // a runnable that never runs would leave the WebView (and its renderer
        // process) reachable for the life of the app.
        val view = printingView
        printingView = null
        if (view != null) {
            if (activity != null) {
                // Read again on purpose: the bridge can clear the activity
                // between the check and the call, so the call itself stays
                // null-safe.
                activity?.runOnUiThread { view.destroy() }
            } else {
                // No activity to post through, but the view still belongs to
                // the main thread: hand the destruction to the main looper so
                // it always runs.
                Handler(Looper.getMainLooper()).post { view.destroy() }
            }
        }
        super.handleOnDestroy()
    }
}

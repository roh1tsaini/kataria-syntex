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

        /** How long the page may take to render before the sheet is given
         *  up on. The timeout is disarmed the moment the system print
         *  dialog opens, so it never fires while a dialog is on screen. */
        const val PRINT_TIMEOUT_MS = 120_000L

        /** Grace after the app resumes before a handed-off job is released.
         *  A print service or OEM that never calls onFinish would otherwise
         *  keep the view, and with it every later print, wedged for the life
         *  of the process. onFinish normally lands inside this window. */
        const val RESUME_GRACE_MS = 2_000L
    }

    private var printingView: WebView? = null

    /** The call waiting for the page to render. Cleared the moment it settles,
     *  so a late page, error or teardown can never settle it twice. */
    private var pendingCall: PluginCall? = null

    /** True once the print service owns the view: the render timeout is gone
     *  and a page error no longer speaks for the job. Cleared with the view. */
    private var handedOff = false

    /** Carries the print timeout on the main looper, where the view lives. */
    private val timeoutHandler = Handler(Looper.getMainLooper())

    /** The armed timeout for the current job, or null once disarmed. */
    private var printTimeout: Runnable? = null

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
            handedOff = false
            startPrintTimeout()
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
                                // The dialog is closed — printed or cancelled,
                                // onFinish runs for both, which is exactly when
                                // Electron's print callback fires too. Settle
                                // here (error and timeout paths settle sooner),
                                // then the sheet is no longer needed.
                                discard(webView)
                                settle()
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
                        // The page rendered and the dialog is live, so the
                        // load timeout must not fire while it stays open: the
                        // adapter's onFinish owns the job from here and
                        // settles the call when the dialog closes. Marking
                        // the handoff also stops a late page error from
                        // destroying a view the print service still reads.
                        handedOff = true
                        cancelPrintTimeout()
                        // No settle at handoff either: onFinish settles.
                    } catch (_: Exception) {
                        discard(webView)
                        settle(PRINT_FAILED)
                    }
                }

                override fun onReceivedError(webView: WebView, request: WebResourceRequest, error: WebResourceError) {
                    // A lost sub-resource (a font, a badge) still leaves a
                    // printable sheet; only a lost main document is fatal.
                    // After the handoff the print service owns the view and
                    // still reads it, so the adapter's onFinish settles this
                    // job and a page error must not tear the view down.
                    if (!request.isForMainFrame || handedOff) return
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

    /** Arms the print timeout for the job that just became pending. */
    private fun startPrintTimeout() {
        cancelPrintTimeout()
        val timeout = Runnable {
            printTimeout = null
            // No call waiting means the job already settled; its timeout
            // was disarmed then, so this only fires for a live job.
            if (pendingCall == null) return@Runnable
            val view = printingView
            if (view != null) discard(view)
            settle(PRINT_FAILED)
        }
        printTimeout = timeout
        timeoutHandler.postDelayed(timeout, PRINT_TIMEOUT_MS)
    }

    /** Disarms the print timeout, if armed. */
    private fun cancelPrintTimeout() {
        printTimeout?.let { timeoutHandler.removeCallbacks(it) }
        printTimeout = null
    }

    /**
     * Releases a handed-off job once the app is back in front and onFinish has
     * still not arrived. Some print services and OEM skins never call it, and
     * the view would then stay for the life of the process: every later print
     * is refused as "a dialog is open" and the renderer waits forever.
     *
     * The grace is armed on the same handler as the render timeout, so
     * onFinish and discard() cancel it, and a second resume simply re-arms it
     * from that moment.
     */
    override fun handleOnResume() {
        val view = printingView
        if (handedOff && view != null) {
            cancelPrintTimeout()
            val grace = Runnable {
                printTimeout = null
                if (printingView !== view) return@Runnable
                // Nothing left to wait for: the dialog is gone and the print
                // service dropped its callback. Settle as onFinish would.
                discard(view)
                settle()
            }
            printTimeout = grace
            timeoutHandler.postDelayed(grace, RESUME_GRACE_MS)
        }
        super.handleOnResume()
    }

    /** Resolves or rejects the waiting call once; every later caller is a
     *  no-op, so an error after a handoff cannot settle the same call twice.
     *  Settling always disarms the timeout: the job is over either way. */
    private fun settle(error: String? = null) {
        cancelPrintTimeout()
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
        cancelPrintTimeout()
        printingView = null
        handedOff = false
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

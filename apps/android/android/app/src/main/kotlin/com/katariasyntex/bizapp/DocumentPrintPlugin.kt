package com.katariasyntex.bizapp

import android.content.Context
import android.os.Bundle
import android.os.CancellationSignal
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
        if (html == null || html.length > 2_000_000 || title == null || title.length > 100) {
            call.reject("Invalid print document")
            return
        }
        activity.runOnUiThread {
            if (printingView != null) {
                call.reject("Finish the current print dialog before printing again.")
                return@runOnUiThread
            }
            val view = WebView(activity)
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
                        val manager = activity.getSystemService(Context.PRINT_SERVICE) as PrintManager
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
                        manager.print(title, adapter, PrintAttributes.Builder()
                            .setMediaSize(PrintAttributes.MediaSize.ISO_A5)
                            .setColorMode(PrintAttributes.COLOR_MODE_MONOCHROME)
                            .build())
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
        activity.runOnUiThread {
            printingView?.destroy()
            printingView = null
        }
    }
}

package com.katariasyntex.threads

import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin

@CapacitorPlugin(name = "AppAppearance")
class AppAppearancePlugin : Plugin() {
    @PluginMethod
    fun setTheme(call: PluginCall) {
        val light = call.getBoolean("light")
        val background = call.getString("background")
        val color = if (background == null) null else LaunchAppearance.color(background)
        val storage = context
        if (light == null || background == null || color == null) {
            // Not a skin the shell can paint: drop the stored pair so the next
            // cold start returns to the bundled launch colors instead of
            // repainting a skin the page no longer uses.
            if (storage != null) LaunchAppearance.clear(storage)
            call.reject("invalid_appearance")
            return
        }
        val host = activity as? MainActivity
        if (host == null || storage == null) {
            // Teardown took the activity and the context away; nothing to
            // paint and nothing to store.
            call.reject("invalid_appearance")
            return
        }
        // Stored off the UI thread: the bridge runs this on its own thread and
        // apply() hands the disk write to a background thread, so the next
        // cold start paints this pair before the WebView exists. store() drops
        // a repeat, so an unchanged skin never touches the file.
        LaunchAppearance.store(storage, light, color)
        bridge.executeOnMainThread {
            host.setAppAppearance(light, color)
            call.resolve()
        }
    }
}

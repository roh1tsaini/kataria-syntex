package com.katariasyntex.bizapp

import android.graphics.Color
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin

@CapacitorPlugin(name = "AppAppearance")
class AppAppearancePlugin : Plugin() {
    @PluginMethod
    fun setTheme(call: PluginCall) {
        val host = activity as? MainActivity
        val light = call.getBoolean("light")
        val background = call.getString("background")
        if (host == null || light == null || background == null) {
            call.reject("invalid_appearance")
            return
        }
        val color = try {
            Color.parseColor(background)
        } catch (_: IllegalArgumentException) {
            call.reject("invalid_appearance")
            return
        }
        bridge.executeOnMainThread {
            host.setAppAppearance(light, color)
            call.resolve()
        }
    }
}

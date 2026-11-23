package com.katariasyntex.bizapp

import android.content.Context
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import java.util.concurrent.Executors

@CapacitorPlugin(name = "LocalCache")
class LocalCachePlugin : Plugin() {
    private val executor = Executors.newSingleThreadExecutor { task ->
        Thread(task, "LocalCache").apply { isDaemon = true }
    }

    @PluginMethod
    fun readAll(call: PluginCall) {
        executor.execute {
            try {
                val entries = JSObject()
                context.getSharedPreferences("CapacitorStorage", Context.MODE_PRIVATE).all.forEach { (key, value) ->
                    if (value is String) entries.put(key, value)
                }
                call.resolve(JSObject().put("entries", entries))
            } catch (e: Exception) {
                call.reject("local_cache_unavailable", e)
            }
        }
    }

    override fun handleOnDestroy() {
        executor.shutdown()
    }
}

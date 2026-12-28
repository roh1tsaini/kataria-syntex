package com.katariasyntex.threads

import android.content.Context
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import java.util.concurrent.Executors
import java.util.concurrent.RejectedExecutionException

@CapacitorPlugin(name = "LocalCache")
class LocalCachePlugin : Plugin() {
    private val executor = Executors.newSingleThreadExecutor { task ->
        Thread(task, "LocalCache").apply { isDaemon = true }
    }

    @PluginMethod
    fun readAll(call: PluginCall) {
        val task = Runnable {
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
        // The executor is shut down in teardown: a call that lands in that
        // window is answered instead of throwing on the bridge thread.
        try {
            executor.execute(task)
        } catch (_: RejectedExecutionException) {
            call.reject("local_cache_unavailable")
        }
    }

    override fun handleOnDestroy() {
        executor.shutdown()
    }
}

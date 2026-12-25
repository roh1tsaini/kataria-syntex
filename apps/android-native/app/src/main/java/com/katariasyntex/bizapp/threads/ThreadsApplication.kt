package com.katariasyntex.bizapp.threads

import android.app.Application
import com.katariasyntex.bizapp.threads.core.network.DeviceIdentity
import dagger.hilt.android.HiltAndroidApp
import kotlinx.coroutines.runBlocking
import javax.inject.Inject

@HiltAndroidApp
class ThreadsApplication : Application() {
    @Inject
    lateinit var deviceIdentity: DeviceIdentity

    override fun onCreate() {
        super.onCreate()
        runBlocking { deviceIdentity.ensureLoaded() }
    }
}

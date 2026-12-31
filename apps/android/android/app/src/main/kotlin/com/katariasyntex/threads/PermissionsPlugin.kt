package com.katariasyntex.threads

import android.Manifest
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.activity.result.ActivityResult
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import com.getcapacitor.JSObject
import com.getcapacitor.PermissionState
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.ActivityCallback
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback

@CapacitorPlugin(
    name = "Permissions",
    permissions = [Permission(alias = "camera", strings = [Manifest.permission.CAMERA])],
)
class PermissionsPlugin : Plugin() {
    private companion object {
        const val CAMERA = "camera"
        const val INSTALL_PACKAGES = "install_packages"
        const val PREFS_NAME = "threads_permissions_prefs"
        const val INSTALL_PACKAGES_ASKED = "install_packages_asked"

        const val GRANTED = "granted"
        const val PROMPT = "prompt"
        const val DENIED = "denied"
        const val UNAVAILABLE = "unavailable"

        val permissionKeys = listOf(CAMERA, INSTALL_PACKAGES)
    }

    // The Capacitor bridge receives calls on a worker, while Android results
    // arrive on the UI thread. The slot is owned by the UI thread.
    private var activeCall: PluginCall? = null

    /** The camera already read as denied when this request started. */
    private var cameraWasDenied = false

    private val preferences
        get() = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    @PluginMethod
    fun checkAll(call: PluginCall) {
        call.resolve(allPermissions())
    }

    @PluginMethod
    fun check(call: PluginCall) {
        val permission = readPermission(call) ?: return
        call.resolve(permissionResult(permission))
    }

    @PluginMethod
    fun request(call: PluginCall) {
        val permission = readPermission(call) ?: return
        launchPermissionAction(call) {
            val status = permissionStatus(permission)
            when (permission) {
                CAMERA -> when (status) {
                    GRANTED, UNAVAILABLE -> finish(call) { permissionResult(CAMERA) }
                    else -> {
                        // Closing Android's question without an answer reads
                        // as a denial too, so ask again every time. Android
                        // stays silent only when it is really blocked, and
                        // the callback then opens its settings.
                        cameraWasDenied = status == DENIED
                        requestPermissionForAlias(CAMERA, call, "onCameraPermissionResult")
                    }
                }
                INSTALL_PACKAGES -> if (status == GRANTED) {
                    finish(call) { permissionResult(INSTALL_PACKAGES) }
                } else {
                    launchSettings(call, INSTALL_PACKAGES)
                }
            }
        }
    }

    @PluginMethod
    fun openSettings(call: PluginCall) {
        launchPermissionAction(call) { launchSettings(call, call.getString("permission")) }
    }

    private fun readPermission(call: PluginCall): String? {
        val permission = call.getString("permission")
        if (permission != null && permission in permissionKeys) return permission
        call.reject("invalid_permission")
        return null
    }

    private fun permissionStatus(permission: String): String = when (permission) {
        CAMERA -> cameraStatus()
        INSTALL_PACKAGES -> when {
            Build.VERSION.SDK_INT < Build.VERSION_CODES.O -> GRANTED
            context.packageManager.canRequestPackageInstalls() -> GRANTED
            preferences.getBoolean(INSTALL_PACKAGES_ASKED, false) -> DENIED
            else -> PROMPT
        }
        else -> error("Unknown permission: $permission")
    }

    private fun cameraStatus(): String {
        if (!context.packageManager.hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY)) {
            return UNAVAILABLE
        }
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) ==
            PackageManager.PERMISSION_GRANTED
        ) return GRANTED

        // Android's live answer takes priority over Capacitor's saved denial.
        // The bridge calls this on a worker, and the activity may already be
        // gone (torn down, or cleared while the call was queued). The
        // framework's call is @NonNull, so it is only made while the activity
        // can still answer; anything else falls through to Capacitor's memory.
        val currentActivity = activity
        if (currentActivity != null &&
            !currentActivity.isFinishing &&
            !currentActivity.isDestroyed &&
            ActivityCompat.shouldShowRequestPermissionRationale(currentActivity, Manifest.permission.CAMERA)
        ) {
            return PROMPT
        }
        return if (getPermissionState(CAMERA) == PermissionState.DENIED) DENIED else PROMPT
    }

    private fun allPermissions(): JSObject {
        val permissions = JSObject()
        for (key in permissionKeys) permissions.put(key, permissionStatus(key))
        return JSObject().put("permissions", permissions)
    }

    private fun permissionResult(permission: String): JSObject =
        JSObject().put("permission", permission).put("status", permissionStatus(permission))

    private fun launchPermissionAction(call: PluginCall, action: () -> Unit) {
        // Captured once: the plugin can be torn down while the call is queued,
        // and posting to a destroyed activity throws instead of rejecting.
        val currentActivity = activity ?: run {
            call.reject("permission_action_failed")
            return
        }
        if (currentActivity.isFinishing || currentActivity.isDestroyed) {
            call.reject("permission_action_failed")
            return
        }
        currentActivity.runOnUiThread {
            if (activeCall != null) {
                call.reject("permission_in_progress")
                return@runOnUiThread
            }
            if (currentActivity.isFinishing || currentActivity.isDestroyed) {
                call.reject("permission_action_failed")
                return@runOnUiThread
            }
            activeCall = call
            try {
                action()
            } catch (e: Exception) {
                activeCall = null
                call.reject("permission_action_failed", e)
            }
        }
    }

    private fun launchSettings(call: PluginCall, permission: String?) {
        val packageUri = Uri.fromParts("package", context.packageName, null)
        if (permission == INSTALL_PACKAGES && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            try {
                val intent = Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, packageUri)
                startActivityForResult(call, intent, "onSettingsReturn")
                preferences.edit().putBoolean(INSTALL_PACKAGES_ASKED, true).apply()
                return
            } catch (_: ActivityNotFoundException) {
                // Some Android builds do not expose a per-source settings page.
            } catch (_: SecurityException) {
                // Managed devices may block the per-source page.
            }
        }
        val intent = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, packageUri)
        startActivityForResult(call, intent, "onSettingsReturn")
    }

    @PermissionCallback
    private fun onCameraPermissionResult(call: PluginCall?) {
        // After process recreation the answer arrives with no call to settle.
        if (call == null) {
            activeCall = null
            return
        }
        if (activeCall === call && cameraWasDenied && cameraStatus() == DENIED) {
            try {
                launchSettings(call, CAMERA)
            } catch (e: Exception) {
                activeCall = null
                call.reject("permission_action_failed", e)
            }
            return
        }
        finish(call) { permissionResult(CAMERA) }
    }

    @ActivityCallback
    @Suppress("UNUSED_PARAMETER")
    private fun onSettingsReturn(call: PluginCall?, result: ActivityResult) {
        // After process recreation Capacitor can deliver the result with no
        // call. The slot is owned by this thread, so clear it here; leaving
        // it set would wedge every later permission action in progress.
        if (call == null) {
            activeCall = null
            return
        }
        finish(call) {
            // Android settings do not supply the permission status in the result.
            if (call.methodName == "request") {
                val permission = checkNotNull(call.getString("permission"))
                permissionResult(permission)
            } else {
                allPermissions()
            }
        }
    }

    private fun finish(call: PluginCall, result: () -> JSObject) {
        if (activeCall !== call) return
        activeCall = null
        try {
            call.resolve(result())
        } catch (e: Exception) {
            call.reject("permission_action_failed", e)
        }
    }

    override fun handleOnDestroy() {
        val call = activeCall
        activeCall = null
        call?.reject("permission_action_failed")
        super.handleOnDestroy()
    }
}

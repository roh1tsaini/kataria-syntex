package com.katariasyntex.bizapp

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageInstaller
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.system.ErrnoException
import android.system.OsConstants
import android.util.Log
import androidx.activity.result.ActivityResult
import androidx.core.content.ContextCompat
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.ActivityCallback
import com.getcapacitor.annotation.CapacitorPlugin
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.IOException
import java.net.HttpURLConnection
import java.net.MalformedURLException
import java.net.URL
import java.security.MessageDigest

/**
 * In-app APK self-update. A WebView cannot fire the Android package
 * installer, so this plugin streams the release APK into app-private cache
 * and copies it into a PackageInstaller session the system owns. The
 * installer reads its own copy, so nothing between the app and the install
 * depends on a URI grant, an OEM intent route or a live process.
 *
 * Two steps, split on purpose:
 * - downloadApk stages bytes only. It never opens settings and never
 *   launches the installer, so the JS poller can call it from the background
 *   with no user gesture. The manifest must carry a SHA-256: bytes land on a
 *   .part file, are verified over the closed file, and only then renamed into
 *   the staged slot. Free space is checked before the first byte. Release
 *   builds accept only https on the build's own origin under /releases/;
 *   redirects are followed by hand so every hop is checked again.
 * - installApk re-checks the staged file against the size and checksum
 *   recorded at download time, then copies it into an installer-owned session
 *   and commits it. It is tap-driven only: the unknown-sources settings page
 *   opens exclusively from here. The system installer is asynchronous, so this
 *   resolves as soon as the confirmation screen opens; getInstalledVersion
 *   lets the renderer spot a cancelled or rejected install when the app
 *   resumes.
 *
 * Single-flight: a second op while one is live is rejected, so the JS store
 * never runs two downloads against one progress surface. Android may keep the
 * permission settings open for an unknown length of time, so the active call
 * stays pending until Android returns or destroys the activity.
 *
 * Cleanup: a failed .part is removed immediately, stale .part files and a
 * staged APK that is no longer newer than the running build are removed when
 * the plugin loads. That covers both a confirmed install (the app restarts on
 * the new version) and a newer artifact replacing an older staged one.
 */
@CapacitorPlugin(name = "Installer")
class InstallerPlugin : Plugin() {

    private companion object {
        const val BUFFER_SIZE = 64 * 1024
        const val PROGRESS_THROTTLE_MS = 200L
        const val DEFAULT_FILENAME = "ks-biz-app.apk"
        const val UPDATES_DIR = "updates"
        const val STAGED_VERSION_SUFFIX = ".version"
        const val RELEASE_PATH_PREFIX = "/releases/"
        const val MAX_REDIRECTS = 5

        // The session write name and the status broadcast. The install result
        // arrives on this broadcast because PackageInstaller.commit is
        // asynchronous; the action is app-private and the receiver is
        // registered not-exported.
        const val SESSION_APK_NAME = "base.apk"
        const val ACTION_INSTALL_STATUS = "com.katariasyntex.bizapp.INSTALL_STATUS"
        const val EXTRA_INSTALL_SESSION = "install_session_id"
        const val TAG = "InstallerPlugin"

        // Free space kept on top of the staged APK: the package installer
        // copies the same bytes into its own session before committing.
        const val STAGING_RESERVE = 8L * 1024 * 1024
        // Marker layout, one value per line: versionName / sha256 / size.
        const val MARKER_SHA256 = 1
        const val MARKER_SIZE = 2

        // Stable plugin codes. The renderer maps these to user copy; renaming
        // one silently turns it into a generic download failure.
        const val CODE_HOST_MISMATCH = "host_mismatch"
        const val CODE_ARTIFACT_MISSING = "artifact_missing"
        const val CODE_DOWNLOAD_FAILED = "download_failed"
        const val CODE_STORAGE_FULL = "storage_full"
        const val CODE_INTEGRITY_FAILED = "integrity_failed"
        const val CODE_NOT_STAGED = "not_staged"
        const val CODE_ALREADY_IN_PROGRESS = "already_in_progress"
        const val CODE_INSTALL_FAILED = "install_failed"
        const val CODE_INSTALL_BLOCKED = "install_blocked"
        const val CODE_STALLED = "stalled"
    }

    private var activeOp: PluginCall? = null
    /**
     * The call waiting on the unknown-sources settings page, if any. Only this
     * exact call may be released by an activity result that arrives without a
     * call, so a delayed result can never settle something that claimed the
     * slot afterwards.
     */
    private var unknownSourcesOp: PluginCall? = null
    private var pendingInstallSessionId: Int? = null

    /**
     * Terminates every session that did not end in STATUS_SUCCESS. A failed or
     * cancelled commit otherwise leaves the session in the installer's ledger,
     * and some OEM installers then reject every later install of this package -
     * including one started from a browser. Abandoning is best effort: the
     * system may have closed the session already.
     */
    private val installStatusReceiver = object : BroadcastReceiver() {
        override fun onReceive(ctx: Context, intent: Intent) {
            if (intent.action != ACTION_INSTALL_STATUS) return
            val status = intent.getIntExtra(
                PackageInstaller.EXTRA_STATUS,
                PackageInstaller.STATUS_PENDING_USER_ACTION,
            )
            val sessionId = intent.getIntExtra(EXTRA_INSTALL_SESSION, -1)
            if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
                val userAction = pendingUserAction(intent)
                if (sessionId < 0 || userAction == null) {
                    val error = IllegalStateException(
                        "PackageInstaller did not provide a confirmation intent",
                    )
                    Log.e(TAG, "install session $sessionId has no confirmation intent", error)
                    finishPendingInstallCall(sessionId, CODE_INSTALL_FAILED, error)
                    if (sessionId >= 0) {
                        runCatching { ctx.packageManager.packageInstaller.abandonSession(sessionId) }
                    }
                    return
                }
                try {
                    userAction.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    ctx.startActivity(userAction)
                    finishPendingInstallCall(sessionId, null, null)
                } catch (e: Exception) {
                    Log.e(TAG, "install session $sessionId confirmation screen did not open", e)
                    finishPendingInstallCall(sessionId, CODE_INSTALL_FAILED, e)
                    runCatching { ctx.packageManager.packageInstaller.abandonSession(sessionId) }
                }
                return
            }
            if (status == PackageInstaller.STATUS_SUCCESS) {
                finishPendingInstallCall(sessionId, null, null)
                return
            }
            // Only failure statuses are terminal here; unknown transient
            // statuses leave the committed session active.
            if (status < PackageInstaller.STATUS_FAILURE) return
            // The exact code is the only device-side evidence for a rejected
            // install that the system dialog only describes in words.
            Log.w(
                TAG,
                "install session $sessionId failed: status=$status " +
                    "message=${intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE)}",
            )
            finishPendingInstallCall(
                sessionId,
                CODE_INSTALL_FAILED,
                IllegalStateException("PackageInstaller failed with status $status"),
            )
            if (sessionId < 0) return
            runCatching { ctx.packageManager.packageInstaller.abandonSession(sessionId) }
        }
    }

    /** Serializes the staged-slot swap with startup cleanup. The download
     *  itself stays outside the lock; only the final rename and marker write
     *  need to be atomic with pruneStagedArtifact. */
    private val stagingLock = Any()

    /**
     * A call rejected with a stable code. Keeping expected failures typed
     * stops an arbitrary exception message from becoming a plugin code.
     */
    private class InstallerFailure(
        val code: String,
        cause: Throwable? = null,
    ) : Exception(code, cause)

    override fun load() {
        ContextCompat.registerReceiver(
            context,
            installStatusReceiver,
            IntentFilter(ACTION_INSTALL_STATUS),
            ContextCompat.RECEIVER_NOT_EXPORTED,
        )
        // File work stays off the main thread. This runs before the WebView
        // can call a plugin method, so no download can be active yet.
        execute { pruneStagedArtifact() }
    }

    /**
     * Claims the single-flight slot; rejects a second call while the first
     * download or installer permission flow is still active.
     */
    @Synchronized
    private fun claimOp(call: PluginCall): Boolean {
        val current = activeOp
        if (current != null) {
            call.reject(CODE_ALREADY_IN_PROGRESS)
            return false
        }
        activeOp = call
        return true
    }

    override fun handleOnDestroy() {
        runCatching { context.unregisterReceiver(installStatusReceiver) }
        // The plugin is going away - release the slot so the next launch can
        // stage and install again, and settle the call that was waiting.
        releaseStaleOp()
        super.handleOnDestroy()
    }

    /**
     * Clears the single-flight slot and rejects the call it held. Used when
     * the plugin is destroyed, where the slot must never keep a dead call, or
     * every later update would be rejected as already_in_progress.
     */
    private fun releaseStaleOp() {
        val pending = synchronized(this) {
            val p = activeOp
            activeOp = null
            unknownSourcesOp = null
            pendingInstallSessionId = null
            p
        }
        pending?.reject(CODE_STALLED)
    }

    /**
     * Settles the call that owned the unknown-sources settings page. Capacitor
     * passes a null call when the process was recreated while that page was
     * open, so the result cannot name its own op: only the tracked op may be
     * released, and only while it still holds the slot. A result delivered
     * late must never cancel an unrelated op that started meanwhile.
     */
    private fun releaseUnknownSourcesOp() {
        val pending = synchronized(this) {
            val target = unknownSourcesOp ?: return@synchronized null
            unknownSourcesOp = null
            val current = activeOp
            if (current === null || current !== target) return@synchronized null
            activeOp = null
            current
        }
        pending?.reject(CODE_STALLED)
    }

    private fun updatesDir(): File = File(context.cacheDir, UPDATES_DIR)

    private fun stagedFile(filename: String?): File {
        val name = filename?.takeIf { it.isNotEmpty() } ?: DEFAULT_FILENAME
        return File(updatesDir(), name)
    }

    private fun stagedMarker(apk: File): File = File(apk.path + STAGED_VERSION_SUFFIX)

    /**
     * The bare release hostname this build may install from, derived from
     * BuildConfig.APP_HOST. CI used to pass vars.APP_URL raw into -PAPP_HOST,
     * baking a scheme (https://host) into the constant while the URL being
     * compared carries only the bare host — so the strict string equality
     * below rejected every download and stale clients were locked out of the
     * API by the 426 floor with no way to update. Normalize once here: strip
     * scheme, userinfo, port and path, and lowercase. A value that cannot be
     * reduced to a bare host is a build misconfiguration and fails closed —
     * the boundary never widens from a malformed constant.
     */
    private val releaseHost: String? by lazy {
        val raw = BuildConfig.APP_HOST.trim()
        if (raw.isEmpty()) return@lazy null
        try {
            val parsed = URL(if (raw.contains("://")) raw else "https://$raw")
            parsed.host?.lowercase()?.takeIf { it.isNotEmpty() }
        } catch (_: MalformedURLException) {
            null
        }
    }

    /**
     * Only the app's own release origin under /releases/ may feed the system
     * installer. The JS side checks the path, but this is the boundary that
     * counts: a tampered renderer must not be able to point the installer at
     * an arbitrary APK. APP_HOST is the same FQDN the bundle bakes and CI
     * passes (app/build.gradle). Debug builds stay permissive so a local
     * server works, but no build may use a non-http(s) scheme.
     */
    private fun isReleaseUrl(url: String): Boolean {
        return try {
            val parsed = URL(url)
            val protocol = parsed.protocol.lowercase()
            val host = parsed.host
            if (host == null || host.isEmpty()) return false
            if (protocol != "https" && !(BuildConfig.DEBUG && protocol == "http")) {
                return false
            }
            if (BuildConfig.DEBUG) return true
            val expected = releaseHost ?: return false
            if (!host.equals(expected, ignoreCase = true)) return false
            if (parsed.userInfo != null) return false
            // APP_HOST is a bare FQDN: an explicit non-default port would
            // escape the origin the build was pinned to.
            if (parsed.port != -1 && parsed.port != parsed.defaultPort) return false
            parsed.path.startsWith(RELEASE_PATH_PREFIX)
        } catch (_: MalformedURLException) {
            false
        }
    }

    /** A caller-supplied name stays one .apk inside the staging directory. */
    private fun isSafeFilename(name: String?): Boolean {
        return name != null && name.endsWith(".apk") &&
            !name.contains("/") && !name.contains("\\") && !name.contains("..")
    }

    /**
     * Background staging: streams the release APK into app-private cache and
     * verifies the manifest SHA-256. Never opens settings, never launches the
     * installer. Rejects host_mismatch / artifact_missing / download_failed /
     * storage_full / integrity_failed / already_in_progress.
     */
    @PluginMethod
    fun downloadApk(call: PluginCall) {
        val url = call.getString("url")
        if (url == null || !isReleaseUrl(url)) {
            call.reject(CODE_HOST_MISMATCH)
            return
        }
        val filename = call.getString("filename", DEFAULT_FILENAME)
        // The explicit null check smart-casts filename to String for the rest
        // of the method (PluginCall.getString is @Nullable) - without it,
        // stageToCache below would not compile.
        if (filename == null || !isSafeFilename(filename)) {
            call.reject(CODE_ARTIFACT_MISSING)
            return
        }
        // The manifest always carries a checksum. Refusing an unverified APK
        // here keeps a compromised or buggy feed from skipping verification.
        val sha256 = normalizeSha256(call.getString("sha256", ""))
        if (sha256 == null) {
            call.reject(CODE_INTEGRITY_FAILED)
            return
        }
        // The published size drives the free-space pre-flight, bounds the
        // download stream, and pins the exact byte count. The publish
        // pipeline always records it, so a feed without one is refused here
        // instead of streaming unbounded bytes into the cache.
        val size = call.getLong("size")?.takeIf { it > 0 }
        if (size == null) {
            call.reject(CODE_ARTIFACT_MISSING)
            return
        }
        if (!claimOp(call)) return
        // Plugin.execute runs on the bridge background executor - the method
        // itself was called on the main thread, which must never block.
        execute {
            try {
                stageToCache(url, filename, sha256, size)
                finishCall(call, null, null)
            } catch (e: InstallerFailure) {
                finishCall(call, e.code, e)
            } catch (e: Exception) {
                finishCall(
                    call,
                    if (isStorageFull(e)) CODE_STORAGE_FULL else CODE_DOWNLOAD_FAILED,
                    e,
                )
            }
        }
    }

    /**
     * Tap-driven install: hands the staged APK to the system package
     * installer. Rejects not_staged when the cache no longer holds the file
     * (evicted since staging - the caller stages again, then retries),
     * install_blocked when the user must allow installs from this app first,
     * and install_failed / already_in_progress.
     *
     * The call resolves as soon as the installer screen opens. The system
     * installer is asynchronous and owns every signature, downgrade and parse
     * check from there; getInstalledVersion tells the renderer whether the
     * running build actually changed after a resume.
     */
    @PluginMethod
    fun installApk(call: PluginCall) {
        val filename = call.getString("filename", DEFAULT_FILENAME)
        // Same boundary as downloadApk: the name must stay one .apk in the
        // staging directory, so the installer can never be pointed at an
        // arbitrary path (File.getParentFile() is ignored for absolute names).
        if (!isSafeFilename(filename)) {
            call.reject(CODE_NOT_STAGED)
            return
        }
        val apk = stagedFile(filename)
        if (!apk.isFile) {
            call.reject(CODE_NOT_STAGED)
            return
        }
        if (!claimOp(call)) return
        if (!canInstallPackages()) {
            // Android 8+ gates installs on a per-app op. The settings page is
            // the exact screen; after the user allows it, pressing Update
            // again retries from the staged file (nothing re-downloads).
            openUnknownSourcesSettings(call)
            return
        }
        beginInstall(call, apk)
    }

    /**
     * Verified bytes at download time can be evicted, trimmed or replaced on
     * disk before the tap. Re-check the staged copy so a bad file fails with
     * copy the user can act on instead of the system's generic parse dialog.
     * Runs on the bridge executor - the main thread must not hash.
     */
    private fun beginInstall(call: PluginCall, apk: File) {
        execute {
            try {
                verifyStagedArtifact(apk)
                // installStatusReceiver resolves this call after opening the
                // system confirmation screen.
                installSession(apk)
            } catch (e: InstallerFailure) {
                finishCall(call, e.code, e)
            } catch (e: SecurityException) {
                finishCall(call, CODE_INSTALL_BLOCKED, e)
            } catch (e: Exception) {
                finishCall(call, CODE_INSTALL_FAILED, e)
            }
        }
    }

    /**
     * Running package version. The renderer compares this with the manifest
     * after resuming: installApk resolves before the system installer has
     * finished, so an unchanged version means the user cancelled or Android
     * rejected the APK.
     */
    @PluginMethod
    @Suppress("DEPRECATION")
    fun getInstalledVersion(call: PluginCall) {
        execute {
            try {
                val info = context.packageManager.getPackageInfo(context.packageName, 0)
                val data = JSObject()
                data.put("version", info.versionName ?: "")
                data.put(
                    "versionCode",
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                        info.longVersionCode
                    } else {
                        info.versionCode.toLong()
                    },
                )
                call.resolve(data)
            } catch (e: Exception) {
                call.reject(CODE_INSTALL_FAILED, e)
            }
        }
    }

    private fun canInstallPackages(): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return true
        val pm: PackageManager = context.packageManager
        return pm.canRequestPackageInstalls()
    }

    private fun openUnknownSourcesSettings(call: PluginCall) {
        try {
            val settings = Intent(
                Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.parse("package:" + context.packageName)
            )
            // Recorded before the page opens: the result can come back on some
            // OEM launchers before startActivityForResult returns.
            synchronized(this) { unknownSourcesOp = call }
            startActivityForResult(call, settings, "onUnknownSourcesReturn")
        } catch (e: Exception) {
            // Missing activity, a denied intent or a destroyed bridge all mean
            // the installer handoff could not start.
            finishCall(call, CODE_INSTALL_FAILED, e)
        }
    }

    @ActivityCallback
    @Suppress("UNUSED_PARAMETER")
    private fun onUnknownSourcesReturn(call: PluginCall?, result: ActivityResult) {
        // Capacitor passes a null call when the process was recreated while
        // the settings page was open, and Android re-delivers the result on
        // the main thread - a non-null parameter here throws instead of
        // settling the flow. Only the op that owned the page may be released.
        if (call == null) {
            releaseUnknownSourcesOp()
            return
        }
        // The live result settles this flow, so it no longer waits on settings.
        synchronized(this) { if (unknownSourcesOp === call) unknownSourcesOp = null }
        // The settings page never reports back a result - re-read the op and
        // either proceed or surface the allow-in-settings copy in the dialog.
        if (canInstallPackages()) {
            val filename = call.getString("filename", DEFAULT_FILENAME)
            if (!isSafeFilename(filename)) {
                finishCall(call, CODE_NOT_STAGED, null)
                return
            }
            val apk = stagedFile(filename)
            if (!apk.isFile) {
                finishCall(call, CODE_NOT_STAGED, null)
                return
            }
            beginInstall(call, apk)
        } else {
            finishCall(call, CODE_INSTALL_BLOCKED, null)
        }
    }

    /**
     * Streams the artifact into app-private cache and returns the staged file.
     *
     * The download lands on a .part file and is renamed into the staged name
     * only after the closed file matches the manifest checksum. A truncated
     * body is rejected against Content-Length and against the published size,
     * so a clean early close cannot pass as a complete APK. Free space is
     * checked before the first byte: a full disk is what silently truncates a
     * download. The old staged release is replaced in the same locked step;
     * the .part is always removed on failure.
     */
    private fun stageToCache(
        url: String,
        filename: String,
        expectedSha: String,
        expectedSize: Long,
    ): File {
        val dir = updatesDir()
        if (!dir.exists() && !dir.mkdirs()) {
            throw InstallerFailure(CODE_STORAGE_FULL)
        }
        // Room for the staged copy plus the installer's own copy of it.
        if (dir.usableSpace < expectedSize * 2 + STAGING_RESERVE) {
            throw InstallerFailure(CODE_STORAGE_FULL)
        }
        val target = File(dir, filename)
        // Unique per attempt: a plugin reload can prune an older attempt while
        // its stream is still open, and the two must never share a path.
        val partial = File(dir, "$filename.${System.nanoTime()}.part")
        try {
            val written = try {
                streamToFile(url, partial, expectedSize)
            } catch (e: IOException) {
                // ENOSPC arrives as an IOException from write() or open().
                // Without this mapping the UI never reaches its storage copy.
                if (isStorageFull(e)) throw InstallerFailure(CODE_STORAGE_FULL, e)
                throw e
            }
            if (written <= 0) throw InstallerFailure(CODE_DOWNLOAD_FAILED)
            // Content-Length is the wire size; the manifest size is the
            // published APK. Both must agree with what landed on disk.
            if (written != expectedSize) {
                throw InstallerFailure(CODE_DOWNLOAD_FAILED)
            }
            if (!verifySha256(partial, expectedSha)) {
                throw InstallerFailure(CODE_INTEGRITY_FAILED)
            }
            val stagedVersion = apkVersionName(partial)
            synchronized(stagingLock) {
                // rename replaces the previous release in one step on the
                // Android filesystem; if it refuses, drop the old file once
                // and retry so one stale APK cannot block the update.
                if (!partial.renameTo(target)) {
                    // A pruned .part (plugin reload) must not delete a newer
                    // staged file during the retry path.
                    if (!partial.exists()) throw InstallerFailure(CODE_DOWNLOAD_FAILED)
                    target.delete()
                    if (!partial.renameTo(target)) {
                        throw InstallerFailure(CODE_STORAGE_FULL)
                    }
                }
                val marker = stagedMarker(target)
                marker.delete()
                // One value per line: the version drives startup cleanup, the
                // checksum and size let the install step prove the file still
                // is the verified release before handing it on.
                try {
                    marker.writeText(
                        listOf(stagedVersion.orEmpty(), expectedSha, written.toString())
                            .joinToString("\n"),
                    )
                } catch (e: IOException) {
                    // A staged file without its marker is uninstallable: the
                    // install step refuses it as not staged, and startup
                    // cleanup keeps it forever. Drop the renamed file and fail
                    // loudly so the caller retries instead of holding an APK
                    // this app can never install.
                    target.delete()
                    marker.delete()
                    throw if (isStorageFull(e)) {
                        InstallerFailure(CODE_STORAGE_FULL, e)
                    } else {
                        InstallerFailure(CODE_DOWNLOAD_FAILED, e)
                    }
                }
            }
            return target
        } finally {
            // Covers every failure path and a verification return. A verified
            // file was renamed, so only an abandoned download is removed.
            if (partial.exists()) partial.delete()
        }
    }

    /**
     * Streams url into target, reporting progress; returns the bytes written.
     * The stream aborts as soon as the running total passes the manifest
     * size, so an oversized body never fills the cache before the integrity
     * checks run. Redirects are followed by hand so each hop is checked
     * against isReleaseUrl - HttpURLConnection would otherwise follow a
     * cross-host redirect without asking.
     */
    private fun streamToFile(url: String, target: File, expectedSize: Long): Long {
        if (!isReleaseUrl(url)) throw InstallerFailure(CODE_HOST_MISMATCH)
        var current = url
        var redirects = 0
        while (true) {
            val conn = URL(current).openConnection() as HttpURLConnection
            try {
                conn.instanceFollowRedirects = false
                conn.connectTimeout = 20_000
                conn.readTimeout = 60_000
                // Keep Content-Length equal to the bytes on the wire; a
                // transparent gzip decode would break the truncation check.
                conn.setRequestProperty("Accept-Encoding", "identity")
                conn.connect()
                val code = conn.responseCode
                if (code in 300..399) {
                    val location = conn.getHeaderField("Location")
                    if (location.isNullOrBlank() || redirects >= MAX_REDIRECTS) {
                        throw InstallerFailure(CODE_DOWNLOAD_FAILED)
                    }
                    val next = try {
                        URL(URL(current), location).toString()
                    } catch (_: MalformedURLException) {
                        throw InstallerFailure(CODE_DOWNLOAD_FAILED)
                    }
                    if (!isReleaseUrl(next)) {
                        throw InstallerFailure(CODE_HOST_MISMATCH)
                    }
                    current = next
                    redirects++
                    continue
                }
                if (code < 200 || code >= 300) {
                    throw InstallerFailure(CODE_DOWNLOAD_FAILED)
                }
                val total = conn.contentLengthLong
                var written = 0L
                var lastEmit = 0L
                conn.inputStream.use { input ->
                    FileOutputStream(target).use { output ->
                        val buffer = ByteArray(BUFFER_SIZE)
                        while (true) {
                            val read = input.read(buffer)
                            if (read == -1) break
                            written += read
                            if (written > expectedSize) {
                                throw InstallerFailure(CODE_DOWNLOAD_FAILED)
                            }
                            output.write(buffer, 0, read)
                            val now = System.currentTimeMillis()
                            if (now - lastEmit >= PROGRESS_THROTTLE_MS) {
                                lastEmit = now
                                emitProgress(written, total)
                            }
                        }
                    }
                }
                if (total >= 0 && written != total) {
                    // A clean EOF before Content-Length is a truncated body,
                    // not a complete download.
                    throw InstallerFailure(CODE_DOWNLOAD_FAILED)
                }
                emitProgress(written, total)
                return written
            } finally {
                conn.disconnect()
            }
        }
    }

    /** SHA-256 of a staged file, lowercase hex — compared against the manifest. */
    private fun verifySha256(apk: File, expected: String): Boolean {
        return try {
            val digest = MessageDigest.getInstance("SHA-256")
            FileInputStream(apk).use { input ->
                val buffer = ByteArray(BUFFER_SIZE)
                while (true) {
                    val read = input.read(buffer)
                    if (read == -1) break
                    digest.update(buffer, 0, read)
                }
            }
            val hex = digest.digest().joinToString("") { "%02x".format(it) }
            hex.equals(expected, ignoreCase = true)
        } catch (_: Exception) {
            false
        }
    }

    /** A manifest checksum is 64 hex characters; anything else is a bad feed. */
    private fun normalizeSha256(raw: String?): String? {
        val value = raw?.trim()?.lowercase().orEmpty()
        if (value.length != 64) return null
        if (!value.all { it in '0'..'9' || it in 'a'..'f' }) return null
        return value
    }

    /** True when the throwable chain reports the filesystem is out of space. */
    private fun isStorageFull(error: Throwable): Boolean {
        var current: Throwable? = error
        while (current != null) {
            if (current is ErrnoException && current.errno == OsConstants.ENOSPC) {
                return true
            }
            val message = current.message?.lowercase().orEmpty()
            if (message.contains("enospc") ||
                message.contains("no space left") ||
                message.contains("disk full")
            ) {
                return true
            }
            current = current.cause
        }
        return false
    }

    /**
     * Removes files that can no longer be used: .part files from a killed
     * process, and a staged APK whose version the running build already
     * matches or exceeds. The latter is the only reliable success signal -
     * a successful install restarts the app on the new version, while a
     * cancelled or rejected install leaves the old version running.
     */
    private fun pruneStagedArtifact() {
        val dir = updatesDir()
        // The listing is taken inside the lock: a download finishing its
        // rename+marker swap under the same lock must never be pruned (or
        // kept) from a list captured before the swap landed.
        synchronized(stagingLock) {
            val files = dir.listFiles() ?: return
            for (file in files) {
                if (file.name.endsWith(".part")) {
                    file.delete()
                    continue
                }
                if (file.name.endsWith(STAGED_VERSION_SUFFIX)) {
                    val apk = File(file.path.removeSuffix(STAGED_VERSION_SUFFIX))
                    if (!apk.isFile) file.delete()
                    continue
                }
                if (!file.name.endsWith(".apk")) continue
                val staged = try {
                    // First marker line is the version; the checksum and size
                    // follow for the pre-install re-verify.
                    stagedMarker(file).readText().lineSequence().firstOrNull()?.trim().orEmpty()
                } catch (_: IOException) {
                    continue
                }
                if (staged.isEmpty()) continue
                if (isVersionAtLeast(BuildConfig.VERSION_NAME, staged)) {
                    file.delete()
                    stagedMarker(file).delete()
                }
            }
        }
    }

    /** Numeric version comparison for the two-part versions this build uses. */
    private fun isVersionAtLeast(installed: String, staged: String): Boolean {
        val left = installed.split('.').map { it.toIntOrNull() ?: return false }
        val right = staged.split('.').map { it.toIntOrNull() ?: return false }
        for (index in 0 until maxOf(left.size, right.size)) {
            val a = left.getOrElse(index) { 0 }
            val b = right.getOrElse(index) { 0 }
            if (a != b) return a > b
        }
        return true
    }

    /**
     * Version name inside a downloaded APK. Used only for cleanup, so a parse
     * failure is not fatal - without a marker the file is simply kept.
     */
    @Suppress("DEPRECATION")
    private fun apkVersionName(apk: File): String? {
        return try {
            context.packageManager
                .getPackageArchiveInfo(apk.absolutePath, 0)
                ?.versionName
                ?.trim()
                ?.takeIf { it.isNotEmpty() }
        } catch (_: Exception) {
            null
        }
    }

    private fun emitProgress(bytes: Long, total: Long) {
        val data = JSObject()
        data.put("bytes", bytes)
        data.put("total", total)
        notifyListeners("progress", data)
    }

    /**
     * Re-checks the staged copy against the metadata written at download time.
     * A cache trim can leave a short file, and a swapped file must never reach
     * the installer; either way the file is dropped so the retry re-stages.
     * A missing marker (or a marker with no checksum) is refused as
     * `not_staged` too: without the download-time hash there is nothing to
     * verify against, so the caller re-stages and the bytes are verified
     * again instead of an unverified file reaching the installer.
     */
    private fun verifyStagedArtifact(apk: File) {
        val lines = try {
            stagedMarker(apk).readLines()
        } catch (_: IOException) {
            throw InstallerFailure(CODE_NOT_STAGED)
        }
        val size = lines.getOrNull(MARKER_SIZE)?.trim()?.toLongOrNull()
        if (size != null && apk.length() != size) {
            discardStaged(apk)
            throw InstallerFailure(CODE_NOT_STAGED)
        }
        val sha = lines.getOrNull(MARKER_SHA256)?.trim()?.takeIf { it.length == 64 }
            ?: throw InstallerFailure(CODE_NOT_STAGED)
        if (!verifySha256(apk, sha)) {
            discardStaged(apk)
            throw InstallerFailure(CODE_INTEGRITY_FAILED)
        }
    }

    private fun discardStaged(apk: File) {
        apk.delete()
        stagedMarker(apk).delete()
    }

    /**
     * Copies the staged APK into a session the package installer owns and
     * commits it. Copying here - on the bridge executor, while the app is still
     * foreground - is what makes the handoff reliable: the system then reads
     * its own copy, so a later process death, an unhonoured URI grant or an
     * OEM installer that re-dispatches the read cannot corrupt the install.
     * The status broadcast abandons the session when the user cancels or
     * Android rejects the APK.
     */
    private fun installSession(apk: File) {
        val installer = context.packageManager.packageInstaller
        // The installer copies the bytes into its own session; without room
        // for that copy the commit dies deep in the system.
        if (updatesDir().usableSpace < apk.length() + STAGING_RESERVE) {
            throw InstallerFailure(CODE_STORAGE_FULL)
        }
        var sessionId = -1
        try {
            val params = PackageInstaller.SessionParams(
                PackageInstaller.SessionParams.MODE_FULL_INSTALL
            )
            params.setSize(apk.length())
            sessionId = installer.createSession(params)
            installer.openSession(sessionId).use { session ->
                FileInputStream(apk).use { input ->
                    session.openWrite(SESSION_APK_NAME, 0, apk.length()).use { output ->
                        val buffer = ByteArray(BUFFER_SIZE)
                        while (true) {
                            val read = input.read(buffer)
                            if (read == -1) break
                            output.write(buffer, 0, read)
                        }
                        session.fsync(output)
                    }
                }
                // Register before commit because the status callback may arrive
                // before commit returns.
                synchronized(this) { pendingInstallSessionId = sessionId }
                session.commit(statusIntent(sessionId).intentSender)
            }
        } catch (e: Exception) {
            synchronized(this) {
                if (pendingInstallSessionId == sessionId) pendingInstallSessionId = null
            }
            abandon(installer, sessionId)
            throw e
        }
    }

    @Suppress("DEPRECATION")
    private fun pendingUserAction(intent: Intent): Intent? =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            intent.getParcelableExtra(Intent.EXTRA_INTENT, Intent::class.java)
        } else {
            intent.getParcelableExtra(Intent.EXTRA_INTENT)
        }

    /** Resolves the install call only after the system confirmation UI opens. */
    private fun finishPendingInstallCall(
        sessionId: Int,
        code: String?,
        error: Exception?,
    ) {
        val call = synchronized(this) {
            if (sessionId >= 0 && pendingInstallSessionId != sessionId) {
                return@synchronized null
            }
            if (pendingInstallSessionId == null) return@synchronized null
            pendingInstallSessionId = null
            activeOp
        } ?: return
        finishCall(call, code, error)
    }

    /**
     * Status PendingIntent for a committed session. Mutable so the installer
     * can fill in EXTRA_STATUS on the way back to this app's receiver; before
     * Android 12 every PendingIntent was mutable, so no flag is needed.
     */
    private fun statusIntent(sessionId: Int): PendingIntent {
        val intent = Intent(ACTION_INSTALL_STATUS).setPackage(context.packageName)
        intent.putExtra(EXTRA_INSTALL_SESSION, sessionId)
        val mutable = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            PendingIntent.FLAG_MUTABLE
        } else {
            0
        }
        return PendingIntent.getBroadcast(
            context,
            sessionId,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or mutable,
        )
    }

    private fun abandon(installer: PackageInstaller, sessionId: Int) {
        if (sessionId < 0) return
        runCatching { installer.abandonSession(sessionId) }
    }

    private fun finishCall(call: PluginCall, code: String?, e: Exception?) {
        val owned = synchronized(this) {
            val isActive = activeOp === call
            if (isActive) activeOp = null
            if (unknownSourcesOp === call) unknownSourcesOp = null
            isActive
        }
        // handleOnDestroy clears the slot and rejects the call. A late
        // activity callback must not settle the same call twice.
        if (!owned) return
        when {
            code == null -> call.resolve()
            e == null -> call.reject(code)
            else -> call.reject(code, e)
        }
    }
}

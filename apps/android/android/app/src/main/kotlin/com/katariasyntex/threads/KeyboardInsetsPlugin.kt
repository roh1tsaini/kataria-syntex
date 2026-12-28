package com.katariasyntex.threads

import android.os.Build
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsAnimationCompat
import androidx.core.view.WindowInsetsCompat
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin

/**
 * The APK shell's single IME inset channel. The window runs edge to edge
 * under adjustResize (AndroidManifest.xml): the soft-input mode keeps real
 * IME insets dispatching on API 24 to 29 and WindowInsetsAnimationCompat
 * progress on API 30 and above, while setDecorFitsSystemWindows(false)
 * here, SystemBars insetsHandling "disable" (capacitor.config.ts) and the
 * zeroed insets handed back below keep the WebView full-height without
 * resizing. This plugin reads every window inset dispatch, publishes the
 * keyboard height and the safe areas to the page as CSS px through plugin
 * events (the page's platform adapter is the only writer of the CSS
 * variables), and hands the WebView zeroed insets so it keeps filling the
 * window instead of deriving env() safe areas or padding of its own.
 */
@CapacitorPlugin(name = "KeyboardInsets")
class KeyboardInsetsPlugin : Plugin() {

    private data class Sample(
        val inset: Int,
        val safeTop: Int,
        val safeRight: Int,
        val safeBottom: Int,
        val safeLeft: Int,
    )

    /** API 30+ animates the IME inset per frame; below it, insets jump. */
    private val animated = Build.VERSION.SDK_INT >= Build.VERSION_CODES.R
    private var installed = false
    // The inset state is written on the main thread (insets dispatch and IME
    // animation) and read by get() on a bridge worker thread, so every field
    // get() publishes is volatile: without it the worker can be served a
    // stale value the compiler cached in a register.
    @Volatile private var inset = 0
    @Volatile private var safeTop = 0
    @Volatile private var safeRight = 0
    @Volatile private var safeBottom = 0
    /** Display density in one read: the IME animation path runs at 60-120 Hz
     *  and must not touch activity resources on every frame. */
    private var displayDensity = 1f

    /** The most recent bottom safe area read with no keyboard showing, kept
     *  so the animation frames restore it once the IME inset drops to 0. */
    private var settledSafeBottom = 0
    @Volatile private var safeLeft = 0

    /** Last event payload, so identical dispatches never spam the page. */
    private var last: Sample? = null

    override fun load() {
        // The bridge builds plugins during onCreate, before the window has
        // laid anything out; the listener waits for the main looper.
        bridge.executeOnMainThread { install() }
    }

    override fun handleOnStart() {
        install()
    }

    /** Idempotent: whichever lifecycle call lands first wins. */
    private fun install() {
        if (installed) return
        val activity = getActivity() ?: return
        installed = true
        refreshDensity()
        // The page owns its safe areas through this plugin's events, so the
        // window must not fit or pad itself around the system bars.
        WindowCompat.setDecorFitsSystemWindows(activity.window, false)
        val decor = activity.window.decorView
        decor.setPadding(0, 0, 0, 0)
        ViewCompat.setOnApplyWindowInsetsListener(decor) { view, insets ->
            // setPadding invalidates the root layout even when the values are
            // already zero, and this listener runs on every insets dispatch.
            if (
                view.paddingLeft != 0 ||
                view.paddingTop != 0 ||
                view.paddingRight != 0 ||
                view.paddingBottom != 0
            ) {
                view.setPadding(0, 0, 0, 0)
            }
            readState(insets)
            publish()
            zeroInsetsForWebView(insets)
        }
        if (animated) {
            // The settled dispatch only arrives after the animation, so the
            // page tracks the keyboard frame by frame through onProgress.
            ViewCompat.setWindowInsetsAnimationCallback(
                decor,
                object : WindowInsetsAnimationCompat.Callback(
                    WindowInsetsAnimationCompat.Callback.DISPATCH_MODE_CONTINUE_ON_SUBTREE
                ) {
                    override fun onProgress(
                        insets: WindowInsetsCompat,
                        runningAnimations: MutableList<WindowInsetsAnimationCompat>,
                    ): WindowInsetsCompat {
                        // The IME is the only animation this state tracks; a
                        // system bar or cutout animation passes untouched.
                        if (runningAnimations.none { isIme(it.typeMask) }) return insets
                        inset = cssPx(insets.getInsets(WindowInsetsCompat.Type.ime()).bottom)
                        safeBottom = if (inset > 0) 0 else settledSafeBottom
                        publish()
                        return insets
                    }

                    override fun onEnd(animation: WindowInsetsAnimationCompat) {
                        if (!isIme(animation.typeMask)) return
                        // The final apply dispatch follows, but an interrupted
                        // animation must still land its last sample.
                        publish(force = true)
                    }
                },
            )
        }
        // The activity's own first insets pass may already be over, so ask
        // for one: the page needs the initial safe areas immediately.
        ViewCompat.requestApplyInsets(decor)
    }

    /**
     * Detaches both insets hooks with the bridge. The decor outlives plugin
     * teardown by a frame, and an insets dispatch or a last IME animation
     * frame landing after it would publish to the WebView Capacitor has
     * already destroyed. A null activity means the bridge is already gone and
     * there is no decor left to clean.
     */
    override fun handleOnDestroy() {
        installed = false
        val activity = getActivity() ?: return
        val decor = activity.window.decorView
        ViewCompat.setOnApplyWindowInsetsListener(decor, null)
        if (animated) ViewCompat.setWindowInsetsAnimationCallback(decor, null)
    }

    /** Reads one settled insets dispatch into the published state. */
    private fun readState(insets: WindowInsetsCompat) {
        refreshDensity()
        val imeBottomPx = insets.getInsets(WindowInsetsCompat.Type.ime()).bottom
        val bars = insets.getInsets(
            WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
        )
        // isVisible(ime()) reads inaccurate below API 30; under adjustResize
        // a dispatched IME inset is the reliable signal there.
        val visible = if (animated) {
            insets.isVisible(WindowInsetsCompat.Type.ime()) && imeBottomPx > 0
        } else {
            imeBottomPx > 0
        }
        inset = if (visible) cssPx(imeBottomPx) else 0
        safeTop = cssPx(bars.top)
        safeRight = cssPx(bars.right)
        safeLeft = cssPx(bars.left)
        // The keyboard replaces the system bar as the bottom edge while it
        // shows; the published keyboard inset already carries that occlusion.
        settledSafeBottom = cssPx(bars.bottom)
        safeBottom = if (visible) 0 else settledSafeBottom
    }

    /** True when an animation or type mask involves the IME. */
    private fun isIme(mask: Int): Boolean =
        mask and WindowInsetsCompat.Type.ime() != 0

    private fun cssPx(rawPx: Int): Int = Math.round(rawPx / displayDensity)

    /** Re-reads the display density. A display or font-scale change arrives as
     *  a settled insets dispatch, so that pass refreshes the cached value and
     *  every animation frame in between reuses it. */
    private fun refreshDensity() {
        val density = getActivity()?.resources?.displayMetrics?.density
        if (density != null && density > 0f) displayDensity = density
    }

    /** The WebView derives env(safe-area-inset-*) from the insets it
     *  receives, so it must see zeros and keep filling the window. */
    private fun zeroInsetsForWebView(insets: WindowInsetsCompat): WindowInsetsCompat {
        val builder = WindowInsetsCompat.Builder(insets)
        builder.setInsets(
            WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout(),
            Insets.of(0, 0, 0, 0),
        )
        try {
            // Zeroing the IME type is refused below API 30; there the WebView
            // never animates it anyway.
            builder.setInsets(WindowInsetsCompat.Type.ime(), Insets.of(0, 0, 0, 0))
        } catch (_: IllegalArgumentException) {
        }
        return try {
            builder.build()
        } catch (_: Exception) {
            // Nothing may throw inside insets dispatch; consumed insets keep
            // the WebView full-height instead of a broken dispatch.
            WindowInsetsCompat.CONSUMED
        }
    }

    private fun sample() = Sample(inset, safeTop, safeRight, safeBottom, safeLeft)

    private fun publish(force: Boolean = false) {
        val current = sample()
        if (!force && current == last) return
        last = current
        val data = JSObject()
        data.put("inset", current.inset)
        data.put("animated", animated)
        data.put("safeTop", current.safeTop)
        data.put("safeRight", current.safeRight)
        data.put("safeBottom", current.safeBottom)
        data.put("safeLeft", current.safeLeft)
        notifyListeners("inset", data)
    }

    @PluginMethod
    fun get(call: PluginCall) {
        // The page syncs on load/reload; the "inset" event carries every
        // change from its subscription onward.
        val data = JSObject()
        data.put("inset", inset)
        data.put("animated", animated)
        data.put("safeTop", safeTop)
        data.put("safeRight", safeRight)
        data.put("safeBottom", safeBottom)
        data.put("safeLeft", safeLeft)
        call.resolve(data)
    }
}

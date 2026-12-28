package com.katariasyntex.threads

import android.content.res.Configuration
import android.graphics.drawable.ColorDrawable
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.webkit.WebSettings
import androidx.core.view.WindowCompat
import com.getcapacitor.BridgeActivity

class MainActivity : BridgeActivity() {
    private data class Appearance(val light: Boolean, val background: Int)

    private var appAppearance: Appearance? = null

    /** The pair the page stored on its last setTheme, read before the window
     *  draws so the first frame is already the user's skin. Null when nothing
     *  is stored (first run, or cleared app data): then the bundled launch
     *  resources decide, and those keep following the device night mode. The
     *  stored pair never does, because the user picked that skin in the app. */
    private var storedAppearance: Appearance? = null

    /** The appearance already pushed to both the window and the WebView, so a
     *  repeat does not reset decor and WebView colors and the bar light flags.
     *  Null until the WebView exists: its canvas color must never be skipped. */
    private var appliedAppearance: Appearance? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        // First statement on purpose: the stored skin owns the window
        // background and the system bar icons, so the first frame this window
        // draws is already the user's skin rather than the bundled Tokyo light
        // or dark default. Only the system starting window can still show a
        // bundled color, because the system draws it before any app code runs.
        storedAppearance = LaunchAppearance.read(this)?.let { Appearance(it.light, it.background) }
        // App-specific native code ships as registered plugin classes, so no
        // separate npm package for one screen's installer logic.
        registerPlugin(InstallerPlugin::class.java)
        // Session token at rest, encrypted with a keystore key.
        registerPlugin(SecureTokenPlugin::class.java)
        registerPlugin(DocumentPrintPlugin::class.java)
        registerPlugin(AppAppearancePlugin::class.java)
        registerPlugin(LocalCachePlugin::class.java)
        registerPlugin(PermissionsPlugin::class.java)
        // Signed web-bundle metadata verification and ready-version tracking.
        registerPlugin(UpdateSecurityPlugin::class.java)
        // IME height and safe areas for the page's keyboard handling: the
        // window draws edge to edge and never resizes for the keyboard.
        registerPlugin(KeyboardInsetsPlugin::class.java)
        super.onCreate(savedInstanceState)
        hardenWebView()

        // Android 15 enforces this for the app's target SDK. Earlier versions
        // can draw over both bars once they support dark navigation icons.
        if (Build.VERSION.SDK_INT in Build.VERSION_CODES.O until Build.VERSION_CODES.VANILLA_ICE_CREAM) {
            WindowCompat.enableEdgeToEdge(window)
        }
        applyAppearance()
        // Capacitor's SystemBars plugin queues a style pass during
        // super.onCreate (its load(), before a WebView exists) that repaints
        // the decor with the launch theme's bundled color and the device night
        // mode's bar icons. This pass is queued behind that one on the same
        // looper, so it lands before the first frame and the stored skin stays
        // the one the user sees.
        Handler(Looper.getMainLooper()).post { applyAppearance(force = true) }
    }

    /**
     * The bridge WebView only ever loads the bundle from https://localhost
     * (capacitor.config.ts androidScheme), so file and content access must not
     * stay open: on API 24 to 29 they are on by default, which would let a page
     * read app-private files. Mixed content is pinned to the strict mode the
     * shell relies on instead of inheriting a config default.
     */
    private fun hardenWebView() {
        bridge?.webView?.settings?.apply {
            allowFileAccess = false
            allowContentAccess = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
        }
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        // Capacitor's SystemBars resets the bar icons to the device theme here,
        // so this repeat has to re-assert them instead of being skipped.
        applyAppearance(force = true)
    }

    internal fun setAppAppearance(light: Boolean, background: Int) {
        appAppearance = Appearance(light, background)
        applyAppearance()
    }

    private fun applyAppearance(force: Boolean = false) {
        val appearance = appAppearance ?: storedAppearance ?: bundledAppearance()
        val webView = bridge?.webView
        // Without a WebView the call stays repeatable, so the page's canvas
        // color is applied as soon as the bridge has built one.
        if (!force && webView != null && appearance == appliedAppearance) return
        val decor = window.decorView
        // The window background comes from the launch theme, which only knows
        // the bundled colors: replace it, so no frame paints another skin's
        // color behind the decor.
        window.setBackgroundDrawable(ColorDrawable(appearance.background))
        // Older WebViews have native padding around the web canvas.
        decor.setBackgroundColor(appearance.background)
        // The page covers the whole window, so its surface stays opaque at the
        // same color instead of being composited with alpha on every frame.
        webView?.setBackgroundColor(appearance.background)
        WindowCompat.getInsetsController(window, decor).apply {
            isAppearanceLightStatusBars = appearance.light
            isAppearanceLightNavigationBars = appearance.light
        }
        appliedAppearance = if (webView != null) appearance else null
    }

    /** The bundled launch colors, still the first-run and post-clear look.
     *  Read per call, because the resource picks up a night mode change while
     *  the stored pair deliberately does not. */
    private fun bundledAppearance(): Appearance = Appearance(
        resources.getBoolean(R.bool.app_launch_light_bars),
        getColor(R.color.app_launch_background),
    )
}

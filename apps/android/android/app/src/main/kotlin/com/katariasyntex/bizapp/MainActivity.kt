package com.katariasyntex.bizapp

import android.content.res.Configuration
import android.os.Build
import android.os.Bundle
import android.webkit.WebSettings
import androidx.core.view.WindowCompat
import com.getcapacitor.BridgeActivity

class MainActivity : BridgeActivity() {
    private data class Appearance(val light: Boolean, val background: Int)

    private var appAppearance: Appearance? = null

    /** The appearance already pushed to both the window and the WebView, so a
     *  repeat does not reset decor and WebView colors and the bar light flags.
     *  Null until the WebView exists: its canvas color must never be skipped. */
    private var appliedAppearance: Appearance? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        // App-specific native code ships as registered plugin classes, so no
        // separate npm package for one screen's installer logic.
        registerPlugin(InstallerPlugin::class.java)
        // Session token at rest, encrypted with a keystore key.
        registerPlugin(SecureTokenPlugin::class.java)
        registerPlugin(DocumentPrintPlugin::class.java)
        registerPlugin(AppAppearancePlugin::class.java)
        registerPlugin(LocalCachePlugin::class.java)
        registerPlugin(PermissionsPlugin::class.java)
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
        val appearance = appAppearance ?: Appearance(
            resources.getBoolean(R.bool.app_launch_light_bars),
            getColor(R.color.app_launch_background),
        )
        val webView = bridge?.webView
        // Without a WebView the call stays repeatable, so the page's canvas
        // color is applied as soon as the bridge has built one.
        if (!force && webView != null && appearance == appliedAppearance) return
        val decor = window.decorView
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
}

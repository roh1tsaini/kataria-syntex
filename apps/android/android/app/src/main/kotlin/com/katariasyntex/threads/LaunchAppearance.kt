package com.katariasyntex.threads

import android.content.Context
import android.graphics.Color

/**
 * The skin and color mode the page last pushed through AppAppearance, kept for
 * the next cold start. MainActivity paints the window and the system bar icons
 * from this pair before the bridge builds a WebView, so a skin other than the
 * bundled default, or a light skin on a dark-mode phone (and the reverse), no
 * longer flashes the bundled look until the page mounts.
 *
 * Two keys in one small file: the launch read happens once, on the main thread
 * in onCreate, and has to finish before the window's first frame.
 */
internal object LaunchAppearance {
    private const val PREFS_NAME = "threads_launch_appearance"
    private const val KEY_BACKGROUND = "background"
    private const val KEY_LIGHT = "light"

    /** `#rrggbb` only: syncNativeAppearance in apps/app/src/main/lib/platform.ts
     *  normalizes the token color to that form before the bridge call, so an
     *  unreadable value here is a value nothing paints. */
    private val HEX = Regex("^#[0-9a-fA-F]{6}$")

    /** One skin as the window consumes it: the bar icon mode and the canvas. */
    data class Stored(val light: Boolean, val background: Int)

    /** Parses a bridge or stored color, null when the text is not `#rrggbb`. */
    fun color(value: String): Int? {
        if (!HEX.matches(value)) return null
        return try {
            Color.parseColor(value)
        } catch (_: IllegalArgumentException) {
            // A hand-edited or truncated preference: fall back to the bundled
            // launch colors instead of failing the cold start.
            null
        }
    }

    /** Null on a first run and after a cleared store, so the caller paints the
     *  bundled launch resources instead. */
    fun read(context: Context): Stored? {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        // Both keys or nothing: a half-written pair would paint the wrong bar
        // icons over the canvas.
        if (!prefs.contains(KEY_LIGHT) || !prefs.contains(KEY_BACKGROUND)) return null
        val background = color(prefs.getString(KEY_BACKGROUND, "") ?: "") ?: return null
        return Stored(prefs.getBoolean(KEY_LIGHT, false), background)
    }

    /**
     * Writes only a changed pair, and only the canonical `#rrggbb` form. The
     * bridge calls this on its own thread, never on the UI thread, and apply()
     * hands the disk write to a background thread.
     */
    fun store(context: Context, light: Boolean, background: Int) {
        val current = read(context)
        if (current != null && current.light == light && current.background == background) return
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY_BACKGROUND, hex(background))
            .putBoolean(KEY_LIGHT, light)
            .apply()
    }

    /** Drops the stored pair: a call the shell cannot paint is not a skin, so
     *  the next cold start returns to the bundled launch colors. */
    fun clear(context: Context) {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        if (prefs.all.isEmpty()) return
        prefs.edit().clear().apply()
    }

    /** The one stored shape: opaque, six lowercase hex digits. */
    private fun hex(color: Int): String = "#" + (color and 0xFFFFFF).toString(16).padStart(6, '0')
}

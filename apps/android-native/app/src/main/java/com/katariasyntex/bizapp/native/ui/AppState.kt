package com.katariasyntex.bizapp.native.ui

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.katariasyntex.bizapp.native.data.COMPANIES
import com.katariasyntex.bizapp.native.data.DemoRepo
import com.katariasyntex.bizapp.native.theme.ColorMode
import com.katariasyntex.bizapp.native.theme.SKINS
import com.katariasyntex.bizapp.native.theme.Skin

/** Back-stack destinations. Sheets/dialogs are screen-local state, so the
 *  system back closes the top sheet first, then pops one destination —
 *  matching the web phone behaviour. */
sealed interface Nav {
    data object Auth : Nav
    data object Home : Nav
    data object Devices : Nav
    data object Recycle : Nav
    data object QrScan : Nav
    data object Download : Nav
    data class Register(val key: String) : Nav
    data class JobWork(val tab: Int) : Nav
    data class Detail(val key: String, val id: String) : Nav
    data class Form(val key: String, val id: String?) : Nav
    data class History(val key: String, val id: String) : Nav
    data class SettingsSection(val section: String) : Nav
    data object SettingsList : Nav
}

class AppState(val repo: DemoRepo = DemoRepo()) {
    val stack = mutableStateListOf<Nav>(Nav.Auth)

    var drawerOpen by mutableStateOf(false)
    var searchOpen by mutableStateOf(false)
    var calcOpen by mutableStateOf(false)
    var toast by mutableStateOf<String?>(null)

    var skinId by mutableStateOf(SKINS[0].id)
    var colorMode by mutableStateOf(ColorMode.System)
    var textScale by mutableStateOf(1f)
    var company by mutableStateOf(COMPANIES[0])
    var searchCategory by mutableStateOf("All")
    var scrolledTitle by mutableStateOf("")

    // Permissions demo state (Settings > Permissions).
    var cameraGranted by mutableStateOf(false)
    var notificationsGranted by mutableStateOf(false)
    var filesGranted by mutableStateOf(false)

    val skin: Skin get() = SKINS.firstOrNull { it.id == skinId } ?: SKINS[0]
    val top: Nav get() = stack.lastOrNull() ?: Nav.Auth

    fun push(nav: Nav) { stack.add(nav) }
    fun pop(): Boolean {
        if (stack.size <= 1) return false
        stack.removeAt(stack.lastIndex)
        return true
    }
    fun goHome() {
        stack.clear()
        stack.add(Nav.Home)
        drawerOpen = false
    }
    fun enterApp() { goHome() }
    fun openRegister(key: String) {
        drawerOpen = false
        // Replace top-level destination so back from a register exits app
        // section rather than stacking every drawer tap.
        if (top is Nav.Register || top is Nav.JobWork || top is Nav.Home ||
            top is Nav.Devices || top is Nav.Recycle || top is Nav.SettingsList || top is Nav.SettingsSection
        ) {
            stack[stack.lastIndex] = Nav.Register(key)
        } else {
            push(Nav.Register(key))
        }
    }
    fun openJobWork(tab: Int = 0) {
        drawerOpen = false
        val dest = Nav.JobWork(tab)
        if (top is Nav.Register || top is Nav.JobWork || top is Nav.Home ||
            top is Nav.Devices || top is Nav.Recycle || top is Nav.SettingsList || top is Nav.SettingsSection
        ) {
            stack[stack.lastIndex] = dest
        } else push(dest)
    }
    fun showToast(msg: String) { toast = msg }

    /** Pages that own a Back circle instead of the menu circle. */
    fun topHasBack(): Boolean = when (top) {
        is Nav.Detail, is Nav.Form, is Nav.History,
        is Nav.SettingsSection, Nav.QrScan, Nav.Download -> true
        else -> false
    }
    fun topIsWorkPage(): Boolean = top is Nav.Form || top is Nav.Detail

    fun goBack() {
        when {
            searchOpen -> searchOpen = false
            calcOpen -> calcOpen = false
            drawerOpen -> drawerOpen = false
            else -> pop()
        }
    }
}

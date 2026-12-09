package com.katariasyntex.bizapp.native.ui

import android.Manifest
import android.content.pm.PackageManager
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.ChevronRight
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.DateRange
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Description
import androidx.compose.material.icons.filled.Devices
import androidx.compose.material.icons.filled.Download
import androidx.compose.material.icons.filled.FolderOpen
import androidx.compose.material.icons.filled.Home
import androidx.compose.material.icons.filled.Inventory
import androidx.compose.material.icons.filled.KeyboardArrowRight
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material.icons.filled.Notifications
import androidx.compose.material.icons.filled.Palette
import androidx.compose.material.icons.filled.Person
import androidx.compose.material.icons.filled.QrCodeScanner
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Security
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.Tune
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.TextButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.katariasyntex.bizapp.native.data.COMPANIES
import com.katariasyntex.bizapp.native.data.REGISTER_SPECS
import com.katariasyntex.bizapp.native.data.fmtKg
import com.katariasyntex.bizapp.native.theme.ColorMode
import com.katariasyntex.bizapp.native.theme.Dim
import com.katariasyntex.bizapp.native.theme.LocalKataria
import com.katariasyntex.bizapp.native.theme.SKINS
import kotlinx.coroutines.delay

@Composable
fun ScreenHost(state: AppState) {
    when (val top = state.top) {
        is Nav.Auth -> AuthScreen(state)
        is Nav.Home -> HomeScreen(state)
        is Nav.Register -> RegisterScreen(state, top.key)
        is Nav.JobWork -> JobWorkScreen(state, top.tab)
        is Nav.Detail -> DetailScreen(state, top.key, top.id)
        is Nav.Form -> FormScreen(state, top.key, top.id)
        is Nav.History -> HistoryScreen(state, top.key, top.id)
        is Nav.Devices -> DevicesScreen(state)
        is Nav.Recycle -> RecycleScreen(state)
        is Nav.QrScan -> QrScanScreen(state)
        is Nav.Download -> DownloadScreen(state)
        is Nav.SettingsList -> SettingsListScreen(state)
        is Nav.SettingsSection -> SettingsSectionScreen(state, top.section)
    }
}

/** Top padding that clears the floating header circles. */
fun Modifier.belowHeader(): Modifier = this.padding(top = 76.dp)

@Composable
fun PageHeading(title: String, description: String = "", countPill: (@Composable () -> Unit)? = null) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Text(
            title, fontSize = 28.sp, fontWeight = FontWeight.SemiBold, letterSpacing = (-0.02).sp,
            modifier = Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis,
        )
        if (countPill != null) countPill()
    }
    if (description.isNotBlank()) {
        Spacer(Modifier.height(4.dp))
        Text(description, fontSize = 14.sp, color = LocalKataria.current.mutedForeground)
    }
}

// ---------------------------------------------------------------------------
// Sign-in (demo: any tap enters; no real auth, no server)
// ---------------------------------------------------------------------------

@Composable
fun AuthScreen(state: AppState) {
    val colors = LocalKataria.current
    var step by remember { mutableStateOf("staff") }
    var staffName by remember { mutableStateOf("") }
    var staffCode by remember { mutableStateOf("") }
    var ownerCode by remember { mutableStateOf("") }
    var showQrHint by remember { mutableStateOf(false) }
    Box(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background)) {
        Column(
            Modifier
                .fillMaxSize()
                .verticalScroll(rememberScrollState())
                .statusBarsPadding()
                .padding(horizontal = Dim.gutter, vertical = Dim.space6),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Spacer(Modifier.height(28.dp))
            Surface(shape = CircleShape, color = MaterialTheme.colorScheme.primary, modifier = Modifier.size(56.dp)) {
                Box(contentAlignment = Alignment.Center) {
                    Icon(Icons.Filled.Inventory, contentDescription = null, tint = MaterialTheme.colorScheme.onPrimary, modifier = Modifier.size(28.dp))
                }
            }
            Spacer(Modifier.height(14.dp))
            Text("Kataria Syntex", fontSize = 26.sp, fontWeight = FontWeight.SemiBold, textAlign = TextAlign.Center)
            Spacer(Modifier.height(4.dp))
            Text("Yarn trading and dyeing — stock software", fontSize = 14.sp, color = colors.mutedForeground, textAlign = TextAlign.Center)
            Spacer(Modifier.height(8.dp))
            Surface(shape = RoundedCornerShape(Dim.radiusFull), color = colors.accent) {
                Text("Demo build — no sign-in, no server", color = colors.accentForeground, fontSize = 12.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(horizontal = 12.dp, vertical = 5.dp))
            }
            Spacer(Modifier.height(Dim.space6))

            SurfaceCard {
                Column {
                    when (step) {
                        "staff" -> {
                            Text("Sign in", fontSize = 20.sp, fontWeight = FontWeight.SemiBold)
                            Spacer(Modifier.height(4.dp))
                            Text("Use the account your owner set up for you.", fontSize = 14.sp, color = colors.mutedForeground)
                            Spacer(Modifier.height(Dim.space4))
                            KatariaTextField("Your name", staffName, { staffName = it }, hint = "e.g. Rohit Kataria")
                            Spacer(Modifier.height(Dim.space3))
                            KatariaTextField("Staff sign-in code", staffCode, { staffCode = it }, hint = "Code from your owner")
                            Spacer(Modifier.height(Dim.space4))
                            PrimaryButton("Sign in (demo)", { state.enterApp() }, Modifier.fillMaxWidth())
                            Spacer(Modifier.height(Dim.space3))
                            OutlineButton("Scan QR code", { state.push(Nav.QrScan) }, Modifier.fillMaxWidth())
                            Spacer(Modifier.height(Dim.space3))
                            Text(
                                "Owner sign in", color = MaterialTheme.colorScheme.primary, fontWeight = FontWeight.SemiBold,
                                fontSize = 15.sp,
                                modifier = Modifier.clickable { step = "owner" }.padding(8.dp).align(Alignment.CenterHorizontally),
                            )
                        }
                        "owner" -> {
                            Text("Owner sign in", fontSize = 20.sp, fontWeight = FontWeight.SemiBold)
                            Spacer(Modifier.height(4.dp))
                            Text("Only the owner can approve a new device.", fontSize = 14.sp, color = colors.mutedForeground)
                            Spacer(Modifier.height(Dim.space4))
                            KatariaTextField("Owner code", ownerCode, { ownerCode = it }, hint = "Demo: any code works")
                            Spacer(Modifier.height(Dim.space4))
                            PrimaryButton("Continue (demo)", { state.enterApp() }, Modifier.fillMaxWidth())
                            Spacer(Modifier.height(Dim.space2))
                            OutlineButton("Back to staff sign in", { step = "staff" }, Modifier.fillMaxWidth())
                            Spacer(Modifier.height(Dim.space3))
                            Text(
                                "Owner setup or recovery happens in the private Telegram chat.",
                                fontSize = 13.sp, color = colors.mutedForeground, textAlign = TextAlign.Center,
                                modifier = Modifier.align(Alignment.CenterHorizontally),
                            )
                        }
                    }
                }
            }

            Spacer(Modifier.height(Dim.space4))
            // Appearance quick switch, like the web sign-in theme select.
            Text("Appearance", fontWeight = FontWeight.SemiBold, fontSize = 15.sp)
            Spacer(Modifier.height(8.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                listOf(ColorMode.Light, ColorMode.Dark, ColorMode.System).forEach { mode ->
                    val selected = state.colorMode == mode
                    Surface(
                        shape = RoundedCornerShape(Dim.radiusFull),
                        color = if (selected) colors.accent else colors.card,
                        border = androidx.compose.foundation.BorderStroke(1.dp, if (selected) MaterialTheme.colorScheme.primary else colors.border),
                        modifier = Modifier.clip(RoundedCornerShape(Dim.radiusFull)).clickable { state.colorMode = mode },
                    ) {
                        Text(
                            mode.name, fontSize = 14.sp, fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal,
                            color = if (selected) colors.accentForeground else colors.secondaryForeground,
                            modifier = Modifier.padding(horizontal = 16.dp, vertical = 10.dp),
                        )
                    }
                }
            }
            if (showQrHint) {
                Spacer(Modifier.height(Dim.space3))
                Text("On the real phone app this opens the camera scanner.", fontSize = 13.sp, color = colors.mutedForeground)
            }
            Spacer(Modifier.height(Dim.space5))
            Row {
                Text(
                    "Download app", color = MaterialTheme.colorScheme.primary, fontWeight = FontWeight.SemiBold, fontSize = 14.sp,
                    modifier = Modifier.clickable { state.push(Nav.Download) }.padding(8.dp),
                )
                Text(
                    "About this demo", color = MaterialTheme.colorScheme.primary, fontWeight = FontWeight.SemiBold, fontSize = 14.sp,
                    modifier = Modifier.clickable { showQrHint = true }.padding(8.dp),
                )
            }
        }
    }
}

// ---------------------------------------------------------------------------
// Home
// ---------------------------------------------------------------------------

@Composable
fun HomeScreen(state: AppState) {
    val colors = LocalKataria.current
    val orders = state.repo.records("orders")
    val openOrders = orders.count { it.status == "Open" || it.status == "In progress" }
    val pendingKg = state.repo.records("jobwork").filter { it.section == "Open" }.sumOf { it.kg ?: 0.0 }
    val available = state.repo.records("raw").count { it.section == "Available" }
    val needsMatch = state.repo.records("arrivals").count { it.section == "Needs matching" }
    val recent = orders.sortedByDescending { it.date }.take(5)

    Box(Modifier.fillMaxSize()) {
        Column(
            Modifier
                .fillMaxSize()
                .verticalScroll(rememberScrollState())
                .statusBarsPadding()
                .padding(horizontal = Dim.gutter)
                .padding(top = 76.dp, bottom = 110.dp),
        ) {
            PageHeading("Overview", "Company process overview and pending work")
            Spacer(Modifier.height(Dim.space3))
            // Web home stat lines (from demo receipts).
            val rawAll = state.repo.records("raw")
            Text("Raw material receipts", fontSize = 14.sp, color = colors.mutedForeground)
            Spacer(Modifier.height(4.dp))
            Row {
                Text("${fmtKg(rawAll.sumOf { it.kg ?: 0.0 })} kg total received", fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
                Spacer(Modifier.width(16.dp))
                Text("${fmtInt(rawAll.size)} receipts", fontSize = 14.sp, color = colors.mutedForeground)
            }
            Text("${fmtInt(rawAll.count { it.section == "Available" })} available", fontSize = 14.sp, color = colors.mutedForeground)
            Spacer(Modifier.height(Dim.space2))
            Text("Needs action", fontSize = 16.sp, fontWeight = FontWeight.SemiBold)
            Spacer(Modifier.height(Dim.space4))
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                MetricTile(Modifier.weight(1f), "Open orders", fmtInt(openOrders), { state.openRegister("orders") })
                MetricTile(Modifier.weight(1f), "Job work pending", "${fmtKg(pendingKg)} kg", { state.openJobWork(0) })
            }
            Spacer(Modifier.height(10.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                MetricTile(Modifier.weight(1f), "Stock available", fmtInt(available), { state.openRegister("raw") })
                MetricTile(Modifier.weight(1f), "Needs matching", fmtInt(needsMatch), { state.openJobWork(1) })
            }

            Spacer(Modifier.height(Dim.space6))
            Text("Process overview", fontSize = 18.sp, fontWeight = FontWeight.SemiBold)
            Spacer(Modifier.height(4.dp))
            Text("Pending work across orders, dyeing and packing.", fontSize = 14.sp, color = colors.mutedForeground)
            Spacer(Modifier.height(Dim.space3))
            SurfaceCard {
                Column {
                    ProcessTaskRow("Check orders", "Review open party orders and due dates", Icons.Filled.Description) { state.openRegister("orders") }
                    HorizontalDividerSoft()
                    ProcessTaskRow("Send yarn to job worker", "Yarn waiting to go for dyeing", Icons.Filled.Inventory) { state.openJobWork(0) }
                    HorizontalDividerSoft()
                    ProcessTaskRow("Receive yarn", "Arrivals waiting to be matched", Icons.Filled.Download) { state.openJobWork(1) }
                    HorizontalDividerSoft()
                    ProcessTaskRow("Plan color program", "Planned shades against deliveries", Icons.Filled.Tune) { state.openJobWork(2) }
                    HorizontalDividerSoft()
                    ProcessTaskRow("Pack boxes", "Cartons still to pack", Icons.Filled.Check) { state.openRegister("packing") }
                }
            }

            Spacer(Modifier.height(Dim.space6))
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("Recent orders", fontSize = 18.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f))
                Text(
                    "See all", color = MaterialTheme.colorScheme.primary, fontWeight = FontWeight.SemiBold, fontSize = 14.sp,
                    modifier = Modifier.clickable { state.openRegister("orders") }.padding(8.dp),
                )
            }
            Spacer(Modifier.height(Dim.space3))
            recent.forEach { rec ->
                RecordCard(rec) { state.push(Nav.Detail("orders", rec.id)) }
                Spacer(Modifier.height(10.dp))
            }
            Text(
                "Company: ${state.company} · Demo data for the session only. Records reset when the app closes.",
                fontSize = 12.sp, color = colors.mutedForeground,
            )
        }

        FabAction(
            label = REGISTER_SPECS["raw"]!!.addLabel,
            icon = Icons.Filled.Add,
            onClick = { state.push(Nav.Form("raw", null)) },
            collapsed = false,
            modifier = Modifier.align(Alignment.BottomEnd).padding(end = Dim.gutter, bottom = Dim.space5),
        )
    }
}

@Composable
private fun MetricTile(modifier: Modifier, label: String, value: String, onClick: () -> Unit) {
    val colors = LocalKataria.current
    Surface(
        modifier = modifier.clip(RoundedCornerShape(Dim.radiusSurface)).clickable(onClick = onClick),
        shape = RoundedCornerShape(Dim.radiusSurface), color = colors.card,
        border = androidx.compose.foundation.BorderStroke(1.dp, colors.border),
    ) {
        Column(Modifier.padding(Dim.surfacePad)) {
            Text(label, fontSize = 13.sp, color = colors.mutedForeground, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Spacer(Modifier.height(4.dp))
            Text(value, fontSize = 20.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }
}

@Composable
private fun ProcessTaskRow(title: String, sub: String, icon: androidx.compose.ui.graphics.vector.ImageVector, onClick: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).clickable(onClick = onClick).padding(vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Surface(shape = RoundedCornerShape(12.dp), color = LocalKataria.current.muted) {
            Box(Modifier.size(44.dp), contentAlignment = Alignment.Center) {
                Icon(icon, contentDescription = null, tint = LocalKataria.current.secondaryForeground, modifier = Modifier.size(20.dp))
            }
        }
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Text(title, fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
            Text(sub, fontSize = 13.sp, color = LocalKataria.current.mutedForeground)
        }
        Icon(Icons.Filled.KeyboardArrowRight, contentDescription = null, tint = LocalKataria.current.mutedForeground)
    }
}

@Composable
fun HorizontalDividerSoft() {
    Box(Modifier.fillMaxWidth().height(1.dp).background(LocalKataria.current.border.copy(alpha = 0.55f)))
}

// ---------------------------------------------------------------------------
// Job work with four tabs (Sent / Received / Color program / Reconciliation)
// ---------------------------------------------------------------------------

@Composable
fun JobWorkScreen(state: AppState, initialTab: Int) {
    var tab by remember { mutableStateOf(initialTab.coerceIn(0, 3)) }
    val keys = listOf("jobwork", "arrivals", "colourprogram", "reconciliation")
    val labels = listOf("Sent yarn", "Received", "Color program", "Reconciliation")
    Column(Modifier.fillMaxSize().statusBarsPadding().padding(top = 76.dp)) {
        Column(Modifier.padding(horizontal = Dim.gutter)) {
            PageHeading("Job work", "Track yarn sent to and received from job workers")
            Spacer(Modifier.height(Dim.space3))
            // Segmented tabs (web job-work tabs, phone presentation).
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                labels.forEachIndexed { i, label ->
                    val selected = tab == i
                    Surface(
                        shape = RoundedCornerShape(Dim.radiusFull),
                        color = if (selected) MaterialTheme.colorScheme.primary else LocalKataria.current.card,
                        border = androidx.compose.foundation.BorderStroke(1.dp, if (selected) MaterialTheme.colorScheme.primary else LocalKataria.current.border),
                        modifier = Modifier.weight(1f).clip(RoundedCornerShape(Dim.radiusFull)).clickable { tab = i },
                    ) {
                        Text(
                            label, textAlign = TextAlign.Center, fontSize = 13.sp,
                            fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Medium,
                            color = if (selected) MaterialTheme.colorScheme.onPrimary else LocalKataria.current.secondaryForeground,
                            maxLines = 1, overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.padding(vertical = 10.dp, horizontal = 4.dp),
                        )
                    }
                }
            }
        }
        Box(Modifier.weight(1f)) {
            RegisterBody(state, keys[tab], showHeading = false)
        }
    }
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

@Composable
private fun SettingsRow(icon: androidx.compose.ui.graphics.vector.ImageVector, title: String, sub: String, onClick: () -> Unit) {
    val colors = LocalKataria.current
    SurfaceCard(onClick = onClick) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Surface(shape = RoundedCornerShape(12.dp), color = colors.muted) {
                Box(Modifier.size(44.dp), contentAlignment = Alignment.Center) {
                    Icon(icon, contentDescription = null, tint = colors.secondaryForeground, modifier = Modifier.size(20.dp))
                }
            }
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                Text(title, fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
                Text(sub, fontSize = 13.sp, color = colors.mutedForeground, maxLines = 2, overflow = TextOverflow.Ellipsis)
            }
            Icon(Icons.Filled.ChevronRight, contentDescription = null, tint = colors.mutedForeground)
        }
    }
}

@Composable
fun SettingsListScreen(state: AppState) {
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).statusBarsPadding()
            .padding(horizontal = Dim.gutter).padding(top = 76.dp, bottom = 110.dp),
    ) {
        PageHeading("Settings", "Appearance, updates and account security")
        Spacer(Modifier.height(Dim.space4))
        SettingsRow(Icons.Filled.Palette, "Appearance", "Color mode, theme and text size") { state.push(Nav.SettingsSection("appearance")) }
        Spacer(Modifier.height(10.dp))
        SettingsRow(Icons.Filled.Refresh, "Updates", "Check for a newer demo build") { state.push(Nav.SettingsSection("updates")) }
        Spacer(Modifier.height(10.dp))
        SettingsRow(Icons.Filled.Notifications, "Permissions", "Camera, notifications and files") { state.push(Nav.SettingsSection("permissions")) }
        Spacer(Modifier.height(10.dp))
        SettingsRow(Icons.Filled.Security, "Security", "PIN, two-step verification and devices") { state.push(Nav.SettingsSection("security")) }
        Spacer(Modifier.height(10.dp))
        SettingsRow(Icons.Filled.Home, "Company", "Active company: ${state.company}") { state.push(Nav.SettingsSection("company")) }
        Spacer(Modifier.height(Dim.space6))
        Text("Signed in as Rohit Kataria (demo). Sign out lives in Security.", fontSize = 13.sp, color = LocalKataria.current.mutedForeground)
    }
}

@Composable
fun SettingsSectionScreen(state: AppState, sectionRaw: String) {
    val section = sectionRaw.lowercase()
    when (section) {
        "appearance" -> AppearanceSettings(state)
        "updates" -> UpdatesSettings(state)
        "permissions" -> PermissionsSettings(state)
        "security" -> SecuritySettings(state)
        "company" -> CompanySettings(state)
        else -> SettingsListScreen(state)
    }
}

@Composable
private fun SettingsScaffold(title: String, description: String, content: @Composable () -> Unit) {
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).statusBarsPadding()
            .padding(horizontal = Dim.gutter).padding(top = 76.dp, bottom = 110.dp),
    ) {
        PageHeading(title, description)
        Spacer(Modifier.height(Dim.space4))
        content()
    }
}

@Composable
private fun AppearanceSettings(state: AppState) {
    val colors = LocalKataria.current
    var textLabel by remember { mutableStateOf("Default") }
    SettingsScaffold("Appearance", "Color mode, theme and text size") {
        Text("Color mode", fontSize = 16.sp, fontWeight = FontWeight.SemiBold)
        Spacer(Modifier.height(8.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            listOf(ColorMode.Light, ColorMode.Dark, ColorMode.System).forEach { mode ->
                val selected = state.colorMode == mode
                Surface(
                    shape = RoundedCornerShape(Dim.radiusFull),
                    color = if (selected) colors.accent else colors.card,
                    border = androidx.compose.foundation.BorderStroke(1.dp, if (selected) MaterialTheme.colorScheme.primary else colors.border),
                    modifier = Modifier.weight(1f).clip(RoundedCornerShape(Dim.radiusFull)).clickable { state.colorMode = mode },
                ) {
                    Text(mode.name, textAlign = TextAlign.Center, fontSize = 14.sp, fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal, color = if (selected) colors.accentForeground else colors.secondaryForeground, modifier = Modifier.padding(vertical = 11.dp))
                }
            }
        }
        Spacer(Modifier.height(Dim.space5))
        Text("Theme", fontSize = 16.sp, fontWeight = FontWeight.SemiBold)
        Spacer(Modifier.height(4.dp))
        Text("Skins from the web app, applied across the whole demo.", fontSize = 13.sp, color = colors.mutedForeground)
        Spacer(Modifier.height(8.dp))
        SKINS.forEach { skin ->
            val selected = skin.id == state.skinId
            SurfaceCard(onClick = { state.skinId = skin.id }) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                        Box(Modifier.size(18.dp).clip(CircleShape).background(skin.light.primary).border(1.dp, colors.border, CircleShape))
                        Box(Modifier.size(18.dp).clip(CircleShape).background(skin.light.accent).border(1.dp, colors.border, CircleShape))
                        Box(Modifier.size(18.dp).clip(CircleShape).background(skin.light.sidebar).border(1.dp, colors.border, CircleShape))
                    }
                    Spacer(Modifier.width(12.dp))
                    Text(skin.label, fontSize = 15.sp, fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal, modifier = Modifier.weight(1f))
                    if (selected) Icon(Icons.Filled.Check, contentDescription = null, tint = MaterialTheme.colorScheme.primary)
                }
            }
            Spacer(Modifier.height(8.dp))
        }
        Spacer(Modifier.height(Dim.space3))
        Text("Text size", fontSize = 16.sp, fontWeight = FontWeight.SemiBold)
        Spacer(Modifier.height(8.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            listOf("Default" to 1f, "Large" to 1.15f, "Extra large" to 1.3f).forEach { (label, scale) ->
                val selected = textLabel == label
                Surface(
                    shape = RoundedCornerShape(Dim.radiusFull),
                    color = if (selected) colors.accent else colors.card,
                    border = androidx.compose.foundation.BorderStroke(1.dp, if (selected) MaterialTheme.colorScheme.primary else colors.border),
                    modifier = Modifier.weight(1f).clip(RoundedCornerShape(Dim.radiusFull)).clickable {
                        textLabel = label; state.textScale = scale
                    },
                ) {
                    Text(label, textAlign = TextAlign.Center, fontSize = 14.sp, fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal, color = if (selected) colors.accentForeground else colors.secondaryForeground, modifier = Modifier.padding(vertical = 11.dp))
                }
            }
        }
        Spacer(Modifier.height(Dim.space4))
        Text("Preview", fontSize = 16.sp, fontWeight = FontWeight.SemiBold)
        Spacer(Modifier.height(8.dp))
        SurfaceCard {
            Column {
                Text("Sharma Traders — Navy Blue", fontWeight = FontWeight.SemiBold, fontSize = 15.sp)
                Text("Order 1042 · 30/1 · Due 28 Dec 2026", fontSize = 13.sp, color = colors.mutedForeground)
                Spacer(Modifier.height(8.dp))
                Row(verticalAlignment = Alignment.CenterVertically) {
                    StatusBadge("Open")
                    Spacer(Modifier.weight(1f))
                    Text("1,250.5 kg", fontWeight = FontWeight.SemiBold, fontSize = 15.sp)
                }
            }
        }
    }
}

@Composable
private fun UpdatesSettings(state: AppState) {
    var checking by remember { mutableStateOf(false) }
    var result by remember { mutableStateOf("") }
    LaunchedEffect(checking) {
        if (checking) {
            delay(900)
            checking = false
            result = "You are up to date (demo build 0.1)."
        }
    }
    SettingsScaffold("Updates", "Check for a newer build") {
        SurfaceCard {
            Column {
                Text("Kataria Native (Demo)", fontWeight = FontWeight.SemiBold, fontSize = 16.sp, modifier = Modifier.padding(bottom = 4.dp))
                Text("Version 0.1-demo (offline). This test build never phones home.", fontSize = 14.sp, color = LocalKataria.current.mutedForeground)
                if (result.isNotBlank()) {
                    Spacer(Modifier.height(10.dp))
                    Text(result, fontSize = 14.sp, color = LocalKataria.current.success)
                }
                Spacer(Modifier.height(Dim.space4))
                if (checking) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        CircularProgressIndicator(Modifier.size(20.dp))
                        Spacer(Modifier.width(10.dp))
                        Text("Checking…")
                    }
                } else {
                    PrimaryButton("Check for updates", { checking = true }, Modifier.fillMaxWidth())
                }
            }
        }
    }
}

@Composable
private fun PermissionsSettings(state: AppState) {
    val context = LocalContext.current
    var cameraDenied by remember { mutableStateOf(false) }
    val cameraLauncher = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        state.cameraGranted = granted
        cameraDenied = !granted
        state.showToast(if (granted) "Camera permission granted (demo)" else "Camera permission denied. The QR demo screen still works.")
    }
    SettingsScaffold("Permissions", "Camera, notifications and files") {
        PermissionRow(
            icon = Icons.Filled.QrCodeScanner, title = "Camera",
            sub = if (state.cameraGranted) "Granted — used by QR and weight scan demos." else "Needed for QR scan and Scan weight.",
            granted = state.cameraGranted,
        ) {
            if (context.checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
                state.cameraGranted = true
                state.showToast("Camera permission already granted")
            } else {
                cameraLauncher.launch(Manifest.permission.CAMERA)
            }
        }
        if (cameraDenied) Text("Camera denied. You can allow it later in system Settings.", fontSize = 13.sp, color = LocalKataria.current.destructive, modifier = Modifier.padding(top = 6.dp))
        Spacer(Modifier.height(10.dp))
        PermissionRow(
            icon = Icons.Filled.Notifications, title = "Notifications",
            sub = "Demo toggle — no notifications are sent in this build.",
            granted = state.notificationsGranted,
        ) { state.notificationsGranted = !state.notificationsGranted; state.showToast("Notifications ${if (state.notificationsGranted) "on" else "off"} (demo)") }
        Spacer(Modifier.height(10.dp))
        PermissionRow(
            icon = Icons.Filled.FolderOpen, title = "Files and storage",
            sub = "Demo toggle — this build stores nothing on disk.",
            granted = state.filesGranted,
        ) { state.filesGranted = !state.filesGranted; state.showToast("Files access ${if (state.filesGranted) "on" else "off"} (demo)") }
    }
}

@Composable
private fun PermissionRow(icon: androidx.compose.ui.graphics.vector.ImageVector, title: String, sub: String, granted: Boolean, onToggle: () -> Unit) {
    val colors = LocalKataria.current
    SurfaceCard {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Surface(shape = RoundedCornerShape(12.dp), color = colors.muted) {
                Box(Modifier.size(44.dp), contentAlignment = Alignment.Center) {
                    Icon(icon, contentDescription = null, tint = colors.secondaryForeground, modifier = Modifier.size(20.dp))
                }
            }
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                Text(title, fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
                Text(sub, fontSize = 13.sp, color = colors.mutedForeground)
            }
            Switch(checked = granted, onCheckedChange = { onToggle() })
        }
    }
}

@Composable
private fun SecuritySettings(state: AppState) {
    var showPin by remember { mutableStateOf(false) }
    var showTfa by remember { mutableStateOf(false) }
    var signOutConfirm by remember { mutableStateOf(false) }
    SettingsScaffold("Security", "PIN, two-step verification and devices") {
        SettingsRow(Icons.Filled.Lock, "Owner PIN", "Demo only — nothing is saved") { showPin = true }
        Spacer(Modifier.height(10.dp))
        SettingsRow(Icons.Filled.Security, "Two-step verification", "Demo row") { showTfa = true }
        Spacer(Modifier.height(10.dp))
        SettingsRow(Icons.Filled.Devices, "Connected devices", "Review your signed-in devices") { state.push(Nav.Devices) }
        Spacer(Modifier.height(10.dp))
        SettingsRow(Icons.Filled.Person, "Signed in as", "Rohit Kataria (demo owner)") { state.showToast("Demo account — Rohit Kataria (owner)") }
        Spacer(Modifier.height(Dim.space6))
        OutlineButton("Sign out (demo)", { signOutConfirm = true }, Modifier.fillMaxWidth(), destructive = true)
    }
    if (showPin) {
        ConfirmIslandTitleOnly("Owner PIN (demo)", "In the real app this asks for the current PIN and a new one. Here nothing is stored.", { showPin = false })
    }
    if (showTfa) {
        ConfirmIslandTitleOnly("Two-step verification (demo)", "In the real app this sets up an authenticator app. Here it is only a demo row.", { showTfa = true })
    }
    if (signOutConfirm) {
        ConfirmIsland(
            title = "Sign out?", body = "This demo will return to the sign-in screen. Demo records reset.",
            confirmText = "Sign out", destructive = true,
            onDismiss = { signOutConfirm = false },
            onConfirm = {
                signOutConfirm = false
                state.stack.clear(); state.stack.add(Nav.Auth)
                state.showToast("Signed out (demo)")
            },
        )
    }
}

@Composable
private fun ConfirmIslandTitleOnly(title: String, body: String, onDismiss: () -> Unit) {
    IslandSheet(onDismiss = onDismiss, title = title, onConfirm = null) {
        Text(body, fontSize = 15.sp, color = LocalKataria.current.secondaryForeground)
        Spacer(Modifier.height(Dim.space4))
        PrimaryButton("Done", onDismiss, Modifier.fillMaxWidth())
    }
}

@Composable
private fun CompanySettings(state: AppState) {
    SettingsScaffold("Company", "Choose the active company") {
        COMPANIES.forEach { name ->
            val selected = name == state.company
            SurfaceCard(onClick = {
                state.company = name
                state.showToast("Company: $name")
            }) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Surface(shape = CircleShape, color = MaterialTheme.colorScheme.primary, modifier = Modifier.size(36.dp)) {
                        Box(contentAlignment = Alignment.Center) {
                            Text(name.take(1), color = MaterialTheme.colorScheme.onPrimary, fontWeight = FontWeight.Bold)
                        }
                    }
                    Spacer(Modifier.width(12.dp))
                    Text(name, fontSize = 15.sp, fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal, modifier = Modifier.weight(1f))
                    if (selected) Icon(Icons.Filled.Check, contentDescription = null, tint = MaterialTheme.colorScheme.primary)
                }
            }
            Spacer(Modifier.height(10.dp))
        }
        Text("Masters (companies, parties, colors) are managed from the Masters register.", fontSize = 13.sp, color = LocalKataria.current.mutedForeground)
    }
}

// ---------------------------------------------------------------------------
// Connected devices
// ---------------------------------------------------------------------------

@Composable
fun DevicesScreen(state: AppState) {
    var selectedId by remember { mutableStateOf<String?>(null) }
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).statusBarsPadding()
            .padding(horizontal = Dim.gutter).padding(top = 76.dp, bottom = 110.dp),
    ) {
        PageHeading("Connected devices", "Review your signed-in devices")
        Spacer(Modifier.height(Dim.space4))
        state.repo.devices.forEach { dev ->
            RecordCard(dev) { selectedId = dev.id }
            Spacer(Modifier.height(10.dp))
        }
        Text("Demo devices only. “Sign out device” below does not end a real session.", fontSize = 13.sp, color = LocalKataria.current.mutedForeground)
    }
    val selected = state.repo.devices.firstOrNull { it.id == selectedId }
    if (selected != null) {
        IslandSheet(onDismiss = { selectedId = null }, title = "Device details", onConfirm = null) {
            SurfaceCard {
                Column {
                    selected.fields.forEach { (k, v) ->
                        Row(Modifier.fillMaxWidth().padding(vertical = 6.dp)) {
                            Text(k, color = LocalKataria.current.mutedForeground, fontSize = 14.sp, modifier = Modifier.weight(1f))
                            Text(v, fontSize = 14.sp, fontWeight = FontWeight.Medium)
                        }
                    }
                }
            }
            Spacer(Modifier.height(Dim.space4))
            OutlineButton("Sign out device (demo)", { selectedId = null; state.showToast("Device signed out (demo)") }, Modifier.fillMaxWidth(), destructive = true)
            Spacer(Modifier.height(8.dp))
            OutlineButton("Done", { selectedId = null }, Modifier.fillMaxWidth())
        }
    }
}

// ---------------------------------------------------------------------------
// Recycle bin
// ---------------------------------------------------------------------------

@Composable
fun RecycleScreen(state: AppState) {
    val deleted = state.repo.deletedRecords().sortedByDescending { it.date }
    var confirmDelete by remember { mutableStateOf<Pair<String, String>?>(null) }
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).statusBarsPadding()
            .padding(horizontal = Dim.gutter).padding(top = 76.dp, bottom = 110.dp),
    ) {
        PageHeading("Recycle bin", "Find and restore deleted records", countPill = { CountPill(deleted.size) })
        Spacer(Modifier.height(Dim.space4))
        if (deleted.isEmpty()) {
            EmptyState("Nothing deleted", "Deleted demo records will appear here so you can restore them.")
        } else {
            deleted.forEach { rec ->
                SurfaceCard {
                    Column {
                        Text(rec.title, fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
                        Text("${REGISTER_SPECS[rec.register]?.title ?: rec.register} · ${rec.line2}", fontSize = 13.sp, color = LocalKataria.current.mutedForeground)
                        Spacer(Modifier.height(10.dp))
                        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            PrimaryButton("Restore", {
                                state.repo.restore(rec.register, rec.id)
                                state.showToast("Record restored")
                            }, Modifier.weight(1f))
                            OutlineButton("Delete forever", { confirmDelete = rec.register to rec.id }, Modifier.weight(1f), destructive = true)
                        }
                    }
                }
                Spacer(Modifier.height(10.dp))
            }
        }
    }
    confirmDelete?.let { (key, id) ->
        ConfirmIsland(
            title = "Delete forever?", body = "This demo record will be removed for good. It cannot be restored.",
            confirmText = "Delete forever", destructive = true,
            onDismiss = { confirmDelete = null },
            onConfirm = {
                state.repo.hardDelete(key, id)
                confirmDelete = null
                state.showToast("Record deleted forever (demo)")
            },
        )
    }
}

// ---------------------------------------------------------------------------
// QR scan (demo placeholder viewfinder)
// ---------------------------------------------------------------------------

@Composable
fun QrScanScreen(state: AppState) {
    var code by remember { mutableStateOf("") }
    var scanned by remember { mutableStateOf(false) }
    Box(Modifier.fillMaxSize().background(Color(0xFF101115))) {
        Column(
            Modifier.fillMaxSize().statusBarsPadding().padding(horizontal = Dim.gutter).padding(top = 76.dp, bottom = 110.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Text("Scan QR code", color = Color.White, fontSize = 22.sp, fontWeight = FontWeight.SemiBold)
            Spacer(Modifier.height(6.dp))
            Text("Point at the QR code shown on the sign-in screen.", color = Color(0xFFB9BDCB), fontSize = 14.sp, textAlign = TextAlign.Center)
            Spacer(Modifier.height(Dim.space6))
            Box(Modifier.size(260.dp)) {
                // Corner frame.
                val corner = Color.White
                Box(Modifier.align(Alignment.TopStart).size(44.dp).border(4.dp, corner, RoundedCornerShape(topStart = 12.dp)))
                Box(Modifier.align(Alignment.TopEnd).size(44.dp).border(4.dp, corner, RoundedCornerShape(topEnd = 12.dp)))
                Box(Modifier.align(Alignment.BottomStart).size(44.dp).border(4.dp, corner, RoundedCornerShape(bottomStart = 12.dp)))
                Box(Modifier.align(Alignment.BottomEnd).size(44.dp).border(4.dp, corner, RoundedCornerShape(bottomEnd = 12.dp)))
                if (scanned) {
                    Column(Modifier.align(Alignment.Center), horizontalAlignment = Alignment.CenterHorizontally) {
                        Icon(Icons.Filled.QrCodeScanner, contentDescription = null, tint = Color.White, modifier = Modifier.size(64.dp))
                        Spacer(Modifier.height(10.dp))
                        Text(code.ifBlank { "KS-DEMO-1234" }, color = Color.White, fontWeight = FontWeight.SemiBold, fontSize = 16.sp)
                    }
                } else {
                    Icon(Icons.Filled.QrCodeScanner, contentDescription = null, tint = Color.White.copy(alpha = 0.7f), modifier = Modifier.align(Alignment.Center).size(64.dp))
                }
            }
            Spacer(Modifier.height(Dim.space5))
            Text(
                if (scanned) "Code ready. Approve to enter the demo." else "Demo camera — no real scanning in this build.",
                color = Color(0xFFB9BDCB), fontSize = 14.sp, textAlign = TextAlign.Center,
            )
            Spacer(Modifier.height(Dim.space4))
            if (!scanned) {
                PrimaryButton("Simulate scan", { code = "KS-DEMO-1234"; scanned = true }, Modifier.fillMaxWidth())
                Spacer(Modifier.height(10.dp))
                KatariaTextField("Or enter code manually", code, { code = it; if (it.isNotBlank()) scanned = true }, hint = "Type a code")
            } else {
                PrimaryButton("Approve and enter (demo)", { state.enterApp() }, Modifier.fillMaxWidth())
                Spacer(Modifier.height(10.dp))
                OutlineButton("Scan again", { scanned = false; code = "" }, Modifier.fillMaxWidth())
            }
            Spacer(Modifier.height(10.dp))
            TextButton(onClick = { state.pop() }) { Text("Cancel", color = Color.White) }
        }
    }
}

// ---------------------------------------------------------------------------
// Download page (web /download equivalent, demo)
// ---------------------------------------------------------------------------

@Composable
fun DownloadScreen(state: AppState) {
    SettingsScaffold("Download the app", "Install Kataria Syntex on this phone") {
        SurfaceCard {
            Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = Modifier.fillMaxWidth()) {
                Icon(Icons.Filled.Download, contentDescription = null, tint = MaterialTheme.colorScheme.primary, modifier = Modifier.size(40.dp))
                Spacer(Modifier.height(10.dp))
                Text("Android app", fontWeight = FontWeight.SemiBold, fontSize = 17.sp)
                Spacer(Modifier.height(4.dp))
                Text("Kataria Native (Demo) installs side-by-side with the current app so you can compare both.", fontSize = 14.sp, color = LocalKataria.current.mutedForeground, textAlign = TextAlign.Center)
                Spacer(Modifier.height(Dim.space4))
                PrimaryButton("Download Android app (demo)", { state.showToast("Demo: install the APK from Android Studio or adb — see the report.") }, Modifier.fillMaxWidth())
                Spacer(Modifier.height(8.dp))
                OutlineButton("Back to sign in", { state.pop() }, Modifier.fillMaxWidth())
            }
        }
        Spacer(Modifier.height(Dim.space4))
        Text("Steps: copy the demo APK to the phone, allow installs from this source, then tap the APK. The demo label is “Kataria Native (Demo)”.", fontSize = 13.sp, color = LocalKataria.current.mutedForeground)
    }
}

@Composable
fun NotFoundScreen(state: AppState) {
    Column(
        Modifier.fillMaxSize().statusBarsPadding().padding(horizontal = Dim.gutter).padding(top = 76.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        PageHeading("Page not found", "This page does not exist in the demo.")
        Spacer(Modifier.height(Dim.space5))
        PrimaryButton("Go to Home", { state.goHome() })
    }
}

// Icons kept in the demo set for consistency with the web nav.
@Suppress("unused")
private val screenIcons = listOf(Icons.Filled.DateRange, Icons.Filled.Settings, Icons.Filled.Check, Icons.Filled.Close, Icons.Filled.Delete, Icons.Filled.Person)

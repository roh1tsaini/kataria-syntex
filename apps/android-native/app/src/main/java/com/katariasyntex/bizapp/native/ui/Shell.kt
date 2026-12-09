package com.katariasyntex.bizapp.native.ui

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Assignment
import androidx.compose.material.icons.filled.AttachMoney
import androidx.compose.material.icons.filled.Book
import androidx.compose.material.icons.filled.Business
import androidx.compose.material.icons.filled.Chat
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Devices
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.FolderOpen
import androidx.compose.material.icons.filled.Home
import androidx.compose.material.icons.filled.Inventory
import androidx.compose.material.icons.filled.KeyboardArrowLeft
import androidx.compose.material.icons.filled.KeyboardArrowRight
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material.icons.filled.MenuBook
import androidx.compose.material.icons.filled.Notifications
import androidx.compose.material.icons.filled.People
import androidx.compose.material.icons.filled.Person
import androidx.compose.material.icons.filled.Print
import androidx.compose.material.icons.filled.QrCodeScanner
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Science
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.Share
import androidx.compose.material.icons.filled.Storage
import androidx.compose.material.icons.filled.TableChart
import androidx.compose.material.icons.filled.Tune
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.material3.TextButton
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.foundation.layout.widthIn
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.path
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.katariasyntex.bizapp.native.data.REGISTER_SPECS
import com.katariasyntex.bizapp.native.data.Rec
import com.katariasyntex.bizapp.native.data.fold
import com.katariasyntex.bizapp.native.data.fmtKg
import com.katariasyntex.bizapp.native.theme.Dim
import com.katariasyntex.bizapp.native.theme.LocalKataria
import kotlinx.coroutines.delay
import java.net.URLEncoder
import kotlin.math.roundToInt

// ---------------------------------------------------------------------------
// Custom glyphs (PanelLeft toggle + Calculator) drawn as vectors so the
// shell matches the web Lucide glyphs without extra assets.
// ---------------------------------------------------------------------------

@Composable
fun panelLeftIcon(filledBand: Boolean): ImageVector {
    return androidx.compose.runtime.remember(filledBand) {
        ImageVector.Builder(name = "PanelLeft", defaultWidth = 24.dp, defaultHeight = 24.dp, viewportWidth = 24f, viewportHeight = 24f).apply {
            path(fill = SolidColor(Color.Transparent), stroke = SolidColor(Color.Black), strokeLineWidth = 1.8f, strokeLineCap = StrokeCap.Round, strokeLineJoin = StrokeJoin.Round) {
                moveTo(4f, 5f)
                horizontalLineToRelative(16f)
                verticalLineToRelative(14f)
                horizontalLineToRelative(-16f)
                close()
            }
            if (filledBand) {
                path(fill = SolidColor(Color.Black)) {
                    moveTo(4f, 5f)
                    horizontalLineToRelative(6f)
                    verticalLineToRelative(14f)
                    horizontalLineToRelative(-6f)
                    close()
                }
            } else {
                path(fill = SolidColor(Color.Transparent), stroke = SolidColor(Color.Black), strokeLineWidth = 1.8f) {
                    moveTo(10f, 5f)
                    verticalLineToRelative(14f)
                }
            }
        }.build()
    }
}

val CalculatorIcon: ImageVector by lazy {
    ImageVector.Builder(name = "Calculator", defaultWidth = 24.dp, defaultHeight = 24.dp, viewportWidth = 24f, viewportHeight = 24f).apply {
        path(fill = SolidColor(Color.Transparent), stroke = SolidColor(Color.Black), strokeLineWidth = 1.8f, strokeLineCap = StrokeCap.Round, strokeLineJoin = StrokeJoin.Round) {
            moveTo(5f, 3f)
            horizontalLineToRelative(14f)
            verticalLineToRelative(18f)
            horizontalLineToRelative(-14f)
            close()
        }
        listOf(8f, 12f, 16f).forEach { x ->
            listOf(10f, 14f, 18f).forEach { y ->
                path(fill = SolidColor(Color.Black)) {
                    moveTo(x - 1f, y)
                    horizontalLineToRelative(2f)
                    verticalLineToRelative(2f)
                    horizontalLineToRelative(-2f)
                    close()
                }
            }
        }
    }.build()
}

// ---------------------------------------------------------------------------
// Native intents used by detail More actions (demo text payloads).
// ---------------------------------------------------------------------------

fun shareText(context: Context, subject: String, body: String, chooserTitle: String) {
    val intent = Intent(Intent.ACTION_SEND).apply {
        type = "text/plain"
        putExtra(Intent.EXTRA_SUBJECT, subject)
        putExtra(Intent.EXTRA_TEXT, body)
    }
    try {
        context.startActivity(Intent.createChooser(intent, chooserTitle))
    } catch (_: ActivityNotFoundException) {
        // Caller shows a toast when there is no share target.
    }
}

fun openWhatsApp(context: Context, body: String): Boolean {
    val url = "https://wa.me/?text=" + URLEncoder.encode(body, "UTF-8")
    return try {
        context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
        true
    } catch (_: ActivityNotFoundException) {
        false
    }
}

fun recordSummaryText(rec: Rec): String {
    val spec = REGISTER_SPECS[rec.register]
    val sb = StringBuilder()
    sb.append("${spec?.title ?: rec.register}: ${rec.title}\n")
    if (rec.line2.isNotBlank()) sb.append("${rec.line2}\n")
    if (rec.kg != null) sb.append("Weight: ${fmtKg(rec.kg)} kg\n")
    rec.fields.forEach { (k, v) -> if (v.isNotBlank()) sb.append("$k: $v\n") }
    rec.rows.forEach { row -> sb.append(row.entries.joinToString(" · ") { "${it.key}: ${it.value}" }).append("\n") }
    return sb.toString().trim()
}

// ---------------------------------------------------------------------------
// App root: sliding-page drawer shell (design.md Section 2.0 phone layout)
// ---------------------------------------------------------------------------

@Composable
fun KatariaApp(state: AppState) {
    val colors = LocalKataria.current
    val config = LocalConfiguration.current
    val screenW = config.screenWidthDp.dp
    val drawerW = minOf(Dim.phoneNavMaxW, screenW - Dim.phoneNavPeek)
    val pageOffset by animateDpAsState(
        targetValue = if (state.drawerOpen) drawerW else 0.dp,
        animationSpec = tween(durationMillis = 220),
        label = "drawer",
    )

    BackHandler(enabled = true) {
        // Sheets and search handle back first (screen-local), then the
        // shell-level drawer, then the nav stack. At the root the system
        // back exits (pop returns false).
        if (!state.goBackAndReportHandled()) {
            // Let the activity finish naturally by leaving the stack as-is;
            // calling pop at root does nothing and back exits the app.
            if (state.stack.size > 1) state.pop()
        }
    }

    // Toast auto-dismiss.
    val toastMsg = state.toast
    LaunchedEffectToast(toastMsg) { state.toast = null }

    Box(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background)) {
        if (state.top !is Nav.Auth) {
            // Drawer behind the sliding page.
            Box(
                Modifier
                    .width(drawerW)
                    .fillMaxHeight()
                    .background(colors.sidebar),
            ) {
                DrawerContent(state, drawerW)
            }
        }

        // Sliding page. Rounded left corners + shadow when open come from
        // the corner caps in web; Compose approximation: clip the sheet.
        Box(
            Modifier
                .fillMaxSize()
                .offset { IntOffset(pageOffset.roundToPx(), 0) }
                .shadow(if (state.drawerOpen) 12.dp else 0.dp, RoundedCornerShape(topStart = if (state.drawerOpen) 40.dp else 0.dp, bottomStart = if (state.drawerOpen) 40.dp else 0.dp))
                .clip(RoundedCornerShape(topStart = if (state.drawerOpen) 40.dp else 0.dp, bottomStart = if (state.drawerOpen) 40.dp else 0.dp))
                .background(MaterialTheme.colorScheme.background),
        ) {
            ScreenHost(state)

            if (state.drawerOpen) {
                // Tap the exposed page to dismiss (web behaviour).
                Box(
                    Modifier
                        .fillMaxSize()
                        .clickable { state.drawerOpen = false }
                        .semantics { contentDescription = "Close navigation" },
                )
            }
        }

        // Left-edge swipe to open the drawer (20dp swipe area, web value).
        if (state.top !is Nav.Auth && !state.drawerOpen) {
            var dragAccum by androidx.compose.runtime.remember { mutableStateOf(0f) }
            Box(
                Modifier
                    .width(24.dp)
                    .fillMaxHeight()
                    .pointerInput(Unit) {
                        detectHorizontalDragGestures(onDragEnd = {
                            if (dragAccum > 60f) state.drawerOpen = true
                            dragAccum = 0f
                        }) { change, dragAmount ->
                            change.consume()
                            dragAccum += dragAmount
                            if (dragAccum > 160f) state.drawerOpen = true
                        }
                    },
            )
        }

        // Floating header circles + scrolled title pill (pinned, never travel).
        if (state.top !is Nav.Auth) {
            HeaderChrome(state)
        }

        // Bottom-left Search circle (hidden while a work page owns the bar).
        if (state.top !is Nav.Auth && !state.searchOpen && !state.topIsWorkPage()) {
            Box(
                Modifier
                    .align(Alignment.BottomStart)
                    .statusBarsPadding()
                    .navigationBarsPadding()
                    .padding(start = Dim.gutter, bottom = Dim.space5)
                    .imePadding(),
            ) {
                GlassCircle(Icons.Filled.Search, "Search", onClick = { state.searchOpen = true })
            }
        }

        if (state.calcOpen) {
            CalculatorDialog(state)
        }

        if (state.searchOpen) {
            SearchPage(state)
        }

        AnimatedVisibility(
            visible = toastMsg != null,
            enter = fadeIn() + slideInVertically { it / 2 },
            exit = fadeOut(),
            modifier = Modifier.align(Alignment.BottomCenter).padding(bottom = 96.dp),
        ) {
            if (toastMsg != null) {
                Surface(shape = RoundedCornerShape(Dim.radiusFull), color = colors.popover, shadowElevation = 8.dp, border = androidx.compose.foundation.BorderStroke(1.dp, colors.border)) {
                    Text(
                        toastMsg, fontSize = 14.sp, fontWeight = FontWeight.Medium,
                        modifier = Modifier.padding(horizontal = Dim.space5, vertical = 10.dp),
                    )
                }
            }
        }
    }
}

@Composable
private fun LaunchedEffectToast(msg: String?, onDone: () -> Unit) {
    androidx.compose.runtime.LaunchedEffect(msg) {
        if (msg != null) {
            delay(2600)
            onDone()
        }
    }
}

/** Returns true when back was consumed by search/calc/drawer. */
private fun AppState.goBackAndReportHandled(): Boolean {
    return when {
        searchOpen -> { searchOpen = false; true }
        calcOpen -> { calcOpen = false; true }
        drawerOpen -> { drawerOpen = false; true }
        else -> false
    }
}

@Composable
private fun HeaderChrome(state: AppState) {
    val hasBack = state.topHasBack()
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .statusBarsPadding()
            .padding(horizontal = Dim.gutter, vertical = Dim.space3),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (hasBack) {
            GlassCircle(Icons.Filled.KeyboardArrowLeft, "Back", onClick = { state.goBack() })
        } else {
            GlassCircle(panelLeftIcon(filledBand = state.drawerOpen), "Open navigation", onClick = { state.drawerOpen = !state.drawerOpen })
        }
        Spacer(Modifier.weight(1f))
        // Scrolled-title pill slot: screens report their title through
        // AppState.scrolledTitle; a clean fade replaces the web morph flight.
        val title = state.scrolledTitle
        AnimatedVisibility(visible = title.isNotBlank() && !state.searchOpen, enter = fadeIn(tween(180)), exit = fadeOut(tween(120))) {
            val colors = LocalKataria.current
            Surface(
                shape = RoundedCornerShape(Dim.radiusFull), color = colors.glass,
                border = androidx.compose.foundation.BorderStroke(1.dp, colors.border.copy(alpha = 0.6f)),
                shadowElevation = 4.dp,
                modifier = Modifier.widthInMax(220.dp),
            ) {
                Text(
                    title, fontSize = 15.sp, fontWeight = FontWeight.SemiBold,
                    maxLines = 1, overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.padding(horizontal = Dim.space4, vertical = 9.dp),
                )
            }
        }
        Spacer(Modifier.weight(1f))
        GlassCircle(CalculatorIcon, "Calculator", onClick = { state.calcOpen = true })
    }
}

private fun Modifier.widthInMax(max: androidx.compose.ui.unit.Dp): Modifier =
    this.widthIn(max = max)

@Composable
private fun DrawerContent(state: AppState, drawerW: androidx.compose.ui.unit.Dp) {
    val colors = LocalKataria.current
    Column(
        Modifier
            .fillMaxHeight()
            .width(drawerW)
            .background(colors.sidebar)
            .verticalScroll(rememberScrollState())
            .statusBarsPadding()
            .padding(bottom = Dim.space6),
    ) {
        // Header: Close circle (same spot as the page toggle) + Company pill.
        Row(
            modifier = Modifier.padding(horizontal = Dim.gutter, vertical = Dim.space3),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            GlassCircle(panelLeftIcon(filledBand = true), "Close navigation", onClick = { state.drawerOpen = false })
            Spacer(Modifier.width(10.dp))
            CompanyPill(state)
        }

        // Search row directly beneath the top row.
        DrawerRow(Icons.Filled.Search, "Search", selected = false) {
            state.drawerOpen = false
            state.searchCategory = "All"
            state.searchOpen = true
        }

        Spacer(Modifier.height(Dim.space3))
        DrawerSectionLabel("Workspace")
        DrawerRow(Icons.Filled.Home, "Home", selected = state.top is Nav.Home) { state.goHome() }
        DrawerRow(Icons.Filled.Assignment, "Orders", selected = (state.top as? Nav.Register)?.key == "orders") { state.openRegister("orders") }
        DrawerRow(Icons.Filled.Inventory, "Raw material", selected = (state.top as? Nav.Register)?.key == "raw") { state.openRegister("raw") }
        DrawerRow(Icons.Filled.Refresh, "Job work", selected = state.top is Nav.JobWork || (state.top as? Nav.Register)?.key in listOf("jobwork", "arrivals", "colourprogram", "reconciliation")) { state.openJobWork(0) }
        DrawerRow(Icons.Filled.Check, "Packing", selected = (state.top as? Nav.Register)?.key == "packing") { state.openRegister("packing") }
        DrawerRow(Icons.Filled.TableChart, "Challans", selected = (state.top as? Nav.Register)?.key == "challans") { state.openRegister("challans") }
        DrawerRow(Icons.Filled.Science, "Color recipes", selected = (state.top as? Nav.Register)?.key == "recipes") { state.openRegister("recipes") }
        DrawerRow(Icons.Filled.Storage, "PVC tubes", selected = (state.top as? Nav.Register)?.key == "pvc") { state.openRegister("pvc") }

        Spacer(Modifier.height(Dim.space4))
        DrawerSectionLabel("Manage")
        DrawerRow(Icons.Filled.MenuBook, "Masters", selected = (state.top as? Nav.Register)?.key?.startsWith("masters") == true) { state.openRegister("masters-party") }
        DrawerRow(Icons.Filled.QrCodeScanner, "Worker arrivals", selected = (state.top as? Nav.Register)?.key == "arrivals") { state.openRegister("arrivals") }
        DrawerRow(Icons.Filled.Tune, "Job reconciliation", selected = (state.top as? Nav.Register)?.key == "reconciliation") { state.openRegister("reconciliation") }
        DrawerRow(Icons.Filled.Devices, "Connected devices", selected = state.top is Nav.Devices) {
            state.drawerOpen = false; state.push(Nav.Devices)
        }
        DrawerRow(Icons.Filled.Delete, "Recycle bin", selected = state.top is Nav.Recycle) {
            state.drawerOpen = false; state.push(Nav.Recycle)
        }

        Spacer(Modifier.height(Dim.space4))
        HorizontalDivider(color = colors.border, modifier = Modifier.padding(horizontal = Dim.gutter))
        Spacer(Modifier.height(Dim.space3))
        // Phone drawer footer holds Settings alone (Calculator stays in header).
        DrawerRow(Icons.Filled.Settings, "Settings", selected = state.top is Nav.SettingsList || state.top is Nav.SettingsSection) {
            state.drawerOpen = false
            if (state.top !is Nav.SettingsList && state.top !is Nav.SettingsSection) state.push(Nav.SettingsList)
        }
        Spacer(Modifier.height(Dim.space3))
        Text(
            "Demo build — no sign-in, no server.",
            fontSize = 12.sp, color = colors.mutedForeground,
            modifier = Modifier.padding(horizontal = Dim.gutter),
        )
    }
}

@Composable
fun CompanyPill(state: AppState, modifier: Modifier = Modifier) {
    val colors = LocalKataria.current
    var open by androidx.compose.runtime.remember { mutableStateOf(false) }
    Box(modifier) {
        Surface(
            shape = RoundedCornerShape(Dim.radiusFull), color = colors.card,
            border = androidx.compose.foundation.BorderStroke(1.dp, colors.border),
            modifier = Modifier
                .clip(RoundedCornerShape(Dim.radiusFull))
                .clickable { open = true }
                .semantics { contentDescription = "Company: ${state.company}" },
        ) {
            Row(
                modifier = Modifier.padding(start = 6.dp, end = 12.dp, top = 8.dp, bottom = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Surface(shape = CircleShape, color = MaterialTheme.colorScheme.primary, modifier = Modifier.size(28.dp)) {
                    Box(contentAlignment = Alignment.Center) {
                        Text(
                            state.company.take(1), color = MaterialTheme.colorScheme.onPrimary,
                            fontWeight = FontWeight.Bold, fontSize = 14.sp,
                        )
                    }
                }
                Spacer(Modifier.width(8.dp))
                Text(state.company, fontSize = 15.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Icon(Icons.Filled.KeyboardArrowRight, contentDescription = null, tint = colors.mutedForeground, modifier = Modifier.size(18.dp))
            }
        }
        if (open) {
            IslandSheet(onDismiss = { open = false }, title = "Choose a company", onConfirm = null) {
                com.katariasyntex.bizapp.native.data.COMPANIES.forEach { name ->
                    Row(
                        Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).clickable {
                            state.company = name; open = false; state.showToast("Company: $name")
                        }.padding(horizontal = 8.dp, vertical = 12.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(name, fontSize = 15.sp, modifier = Modifier.weight(1f), fontWeight = if (name == state.company) FontWeight.SemiBold else FontWeight.Normal)
                        if (name == state.company) Icon(Icons.Filled.Check, contentDescription = null, tint = MaterialTheme.colorScheme.primary)
                    }
                }
            }
        }
    }
}

@Composable
private fun DrawerSectionLabel(label: String) {
    Text(
        label.uppercase(), fontSize = 12.sp, fontWeight = FontWeight.SemiBold,
        color = LocalKataria.current.mutedForeground,
        modifier = Modifier.padding(horizontal = Dim.gutter, vertical = 6.dp),
    )
}

@Composable
private fun DrawerRow(icon: androidx.compose.ui.graphics.vector.ImageVector, label: String, selected: Boolean, onClick: () -> Unit) {
    val colors = LocalKataria.current
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 12.dp, vertical = 2.dp)
            .clip(RoundedCornerShape(Dim.radiusFull))
            .background(if (selected) colors.accent else Color.Transparent)
            .clickable(onClick = onClick)
            .padding(horizontal = Dim.space3, vertical = 13.dp)
            .semantics { contentDescription = label },
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(
            icon, contentDescription = null, modifier = Modifier.size(Dim.iconSize),
            tint = if (selected) colors.accentForeground else colors.secondaryForeground,
        )
        Spacer(Modifier.width(12.dp))
        Text(
            label, fontSize = 15.sp, maxLines = 2,
            fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal,
            color = if (selected) colors.accentForeground else MaterialTheme.colorScheme.onSurface,
        )
    }
}

// ---------------------------------------------------------------------------
// Calculator: working demo calculator in a bottom sheet island.
// ---------------------------------------------------------------------------

@Composable
fun CalculatorDialog(state: AppState) {
    var display by androidx.compose.runtime.remember { mutableStateOf("0") }
    var expression by androidx.compose.runtime.remember { mutableStateOf("") }
    var history by androidx.compose.runtime.remember { mutableStateOf<List<Pair<String, String>>>(emptyList()) }
    fun evaluate(expr: String): String {
        return try {
            val tokens = expr.replace("×", "*").replace("÷", "/").replace(",", "")
            val result = CalculatorParser(tokens).parse()
            if (result.isInfinite() || result.isNaN()) "Error"
            else {
                val s = fmtKg(result)
                s
            }
        } catch (_: Exception) { "Error" }
    }
    IslandSheet(onDismiss = { state.calcOpen = false }, title = "Calculator", onConfirm = null) {
        Text(expression, color = LocalKataria.current.mutedForeground, fontSize = 14.sp, modifier = Modifier.fillMaxWidth(), textAlign = androidx.compose.ui.text.style.TextAlign.End)
        Text(display, fontSize = 34.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.fillMaxWidth().padding(vertical = 8.dp), textAlign = androidx.compose.ui.text.style.TextAlign.End, maxLines = 1)
        val keys = listOf(
            listOf("C", "(", ")", "÷"),
            listOf("7", "8", "9", "×"),
            listOf("4", "5", "6", "-"),
            listOf("1", "2", "3", "+"),
            listOf("0", ".", "=", "⌫"),
        )
        keys.forEach { row ->
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                row.forEach { key ->
                    val isOp = key in listOf("÷", "×", "-", "+", "=", "C")
                    Surface(
                        modifier = Modifier.weight(1f).height(56.dp).clip(RoundedCornerShape(16.dp)).clickable {
                            when (key) {
                                "C" -> { display = "0"; expression = "" }
                                "⌫" -> {
                                    expression = expression.dropLast(1)
                                    display = if (expression.isEmpty()) "0" else evaluate(expression)
                                }
                                "=" -> {
                                    val r = evaluate(expression.ifBlank { display })
                                    history = listOf(expression.ifBlank { display } to r) + history
                                    display = r
                                    expression = r.replace(",", "")
                                }
                                else -> {
                                    expression += key
                                    display = evaluate(expression)
                                }
                            }
                        },
                        shape = RoundedCornerShape(16.dp),
                        color = when {
                            key == "=" -> MaterialTheme.colorScheme.primary
                            isOp -> LocalKataria.current.muted
                            else -> LocalKataria.current.card
                        },
                        border = androidx.compose.foundation.BorderStroke(1.dp, LocalKataria.current.border),
                    ) {
                        Box(contentAlignment = Alignment.Center) {
                            Text(
                                key, fontSize = 20.sp, fontWeight = FontWeight.SemiBold,
                                color = if (key == "=") MaterialTheme.colorScheme.onPrimary else MaterialTheme.colorScheme.onSurface,
                            )
                        }
                    }
                }
            }
            Spacer(Modifier.height(8.dp))
        }
        if (history.isNotEmpty()) {
            Spacer(Modifier.height(8.dp))
            Text("History", fontWeight = FontWeight.SemiBold, fontSize = 15.sp)
            history.take(6).forEach { (expr, value) ->
                Row(
                    Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).clickable {
                        expression = value.replace(",", ""); display = value
                    }.padding(vertical = 10.dp, horizontal = 4.dp),
                ) {
                    Text(expr, color = LocalKataria.current.mutedForeground, modifier = Modifier.weight(1f))
                    Text(value, fontWeight = FontWeight.SemiBold)
                }
            }
            TextButton(onClick = { history = emptyList() }) { Text("Clear history") }
        }
    }
}

/** Tiny recursive-descent evaluator: + - * / with parentheses. */
private class CalculatorParser(private val s: String) {
    private var pos = 0
    fun parse(): Double {
        val v = parseExpr()
        return v
    }
    private fun parseExpr(): Double {
        var v = parseTerm()
        while (pos < s.length) {
            skipSpaces()
            if (pos >= s.length) break
            when (s[pos]) {
                '+' -> { pos++; v += parseTerm() }
                '-' -> { pos++; v -= parseTerm() }
                else -> return v
            }
        }
        return v
    }
    private fun parseTerm(): Double {
        var v = parseFactor()
        while (pos < s.length) {
            skipSpaces()
            if (pos >= s.length) break
            when (s[pos]) {
                '*' -> { pos++; v *= parseFactor() }
                '/' -> { pos++; v /= parseFactor() }
                else -> return v
            }
        }
        return v
    }
    private fun parseFactor(): Double {
        skipSpaces()
        if (pos >= s.length) throw IllegalArgumentException("empty")
        return if (s[pos] == '(') {
            pos++
            val v = parseExpr()
            skipSpaces()
            if (pos < s.length && s[pos] == ')') pos++
            v
        } else if (s[pos] == '-') {
            pos++; -parseFactor()
        } else {
            val start = pos
            while (pos < s.length && (s[pos].isDigit() || s[pos] == '.')) pos++
            if (start == pos) throw IllegalArgumentException("bad token")
            s.substring(start, pos).toDouble()
        }
    }
    private fun skipSpaces() { while (pos < s.length && s[pos].isWhitespace()) pos++ }
}

// ---------------------------------------------------------------------------
// Full-screen phone Search page (bottom pill field + category chips).
// ---------------------------------------------------------------------------

val SEARCH_CATEGORIES = listOf("All", "Orders", "Receipts", "Job work", "Packing", "Challans", "Color recipes", "Masters", "Settings")

fun categoryRegisters(category: String): List<String> = when (category) {
    "Orders" -> listOf("orders")
    "Receipts" -> listOf("raw")
    "Job work" -> listOf("jobwork", "arrivals", "colourprogram")
    "Packing" -> listOf("packing")
    "Challans" -> listOf("challans")
    "Color recipes" -> listOf("recipes")
    "Masters" -> listOf("masters-company", "masters-party", "masters-color", "masters-quality", "masters-tare")
    else -> listOf("orders", "raw", "jobwork", "arrivals", "packing", "challans", "recipes", "colourprogram", "pvc", "masters-party", "masters-color")
}

fun categoryPlaceholder(category: String): String = when (category) {
    "All" -> "Search"
    "Orders" -> "Search orders"
    "Receipts" -> "Search receipts"
    "Job work" -> "Search job work"
    "Packing" -> "Search packing"
    "Challans" -> "Search challans"
    "Color recipes" -> "Search color recipes"
    "Masters" -> "Search masters"
    else -> "Search"
}

@Composable
fun SearchPage(state: AppState) {
    val colors = LocalKataria.current
    var query by androidx.compose.runtime.remember { mutableStateOf("") }
    val category = state.searchCategory
    val results: List<Pair<String, Rec>> = remember(query, category, state.repo.byRegister) {
        val q = fold(query)
        if (q.isEmpty()) emptyList()
        else categoryRegisters(category).flatMap { key ->
            state.repo.records(key).filter { rec ->
                fold(rec.title + " " + rec.line2 + " " + rec.line3 + " " + rec.fields.values.joinToString(" ") + " " + rec.status).contains(q)
            }.take(30).map { key to it }
        }
    }
    Box(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background)) {
        Column(Modifier.fillMaxSize()) {
            Column(
                Modifier
                    .weight(1f)
                    .verticalScroll(rememberScrollState())
                    .statusBarsPadding()
                    .padding(horizontal = Dim.gutter, vertical = Dim.space4),
            ) {
                Text("Search", fontSize = 28.sp, fontWeight = FontWeight.SemiBold, letterSpacing = (-0.02).sp)
                Spacer(Modifier.height(Dim.space3))
                // Category chips wrap on web; on phone use a wrapping row via
                // chunked rows so no label is cut off.
                SEARCH_CATEGORIES.chunked(3).forEach { rowCats ->
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.padding(vertical = 3.dp)) {
                        rowCats.forEach { cat ->
                            SectionChip(cat, selected = cat == category) { state.searchCategory = cat }
                        }
                    }
                }
                Spacer(Modifier.height(Dim.space4))
                if (query.isBlank()) {
                    if (category == "Settings") {
                        Text("Type to search settings.", color = colors.mutedForeground)
                    } else if (category == "Masters") {
                        Text("Type to search masters.", color = colors.mutedForeground)
                    } else if (category == "All") {
                        Text("Type to search orders, receipts, job work and more.", color = colors.mutedForeground)
                    } else {
                        Text("Type to search ${category.lowercase()}.", color = colors.mutedForeground)
                    }
                    Spacer(Modifier.height(Dim.space4))
                    // Quick actions always available, like the web palette.
                    Text("Quick actions", fontWeight = FontWeight.SemiBold, fontSize = 15.sp)
                    Spacer(Modifier.height(8.dp))
                    QuickActionRow("New order", Icons.Filled.Add) { state.searchOpen = false; state.push(Nav.Form("orders", null)) }
                    QuickActionRow("New receipt", Icons.Filled.Add) { state.searchOpen = false; state.push(Nav.Form("raw", null)) }
                    QuickActionRow("Send to job worker", Icons.Filled.Add) { state.searchOpen = false; state.push(Nav.Form("jobwork", null)) }
                    QuickActionRow("New color recipe", Icons.Filled.Science) { state.searchOpen = false; state.push(Nav.Form("recipes", null)) }
                    QuickActionRow("Settings", Icons.Filled.Settings) { state.searchOpen = false; state.push(Nav.SettingsList) }
                } else if (category == "Settings") {
                    val settingsHits = listOf("Appearance", "Updates", "Permissions", "Security", "Company").filter { fold(it).contains(fold(query)) }
                    if (settingsHits.isEmpty()) Text("No settings match “$query”.", color = colors.mutedForeground)
                    settingsHits.forEach { name ->
                        SearchResultRow(title = name, sub = "Settings", badge = "") {
                            state.searchOpen = false
                            state.push(Nav.SettingsSection(name.lowercase().replace(" ", "")))
                        }
                    }
                } else if (results.isEmpty()) {
                    Text("No matches for “$query”.", color = colors.mutedForeground)
                } else {
                    val grouped = results.groupBy { it.first }
                    grouped.forEach { (key, pairs) ->
                        Text(REGISTER_SPECS[key]?.title ?: key, fontWeight = FontWeight.SemiBold, fontSize = 15.sp, modifier = Modifier.padding(vertical = 8.dp))
                        SurfaceCard {
                            Column {
                                pairs.forEachIndexed { idx, (_, rec) ->
                                    if (idx > 0) HorizontalDivider(color = colors.border.copy(alpha = 0.6f))
                                    Row(
                                        Modifier.fillMaxWidth().clip(RoundedCornerShape(8.dp)).clickable {
                                            state.searchOpen = false
                                            state.push(Nav.Detail(key, rec.id))
                                        }.padding(vertical = 12.dp, horizontal = 4.dp),
                                        verticalAlignment = Alignment.CenterVertically,
                                    ) {
                                        Column(Modifier.weight(1f)) {
                                            Text(rec.title, fontWeight = FontWeight.Medium, fontSize = 15.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                            val sub = listOf(rec.line2, rec.status).filter { it.isNotBlank() }.joinToString(" · ")
                                            if (sub.isNotBlank()) Text(sub, fontSize = 13.sp, color = colors.mutedForeground, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                        }
                                        if (rec.kg != null) Text("${fmtKg(rec.kg)} kg", fontSize = 13.sp, color = colors.mutedForeground)
                                        Icon(Icons.Filled.KeyboardArrowRight, contentDescription = null, tint = colors.mutedForeground)
                                    }
                                }
                            }
                        }
                        Spacer(Modifier.height(Dim.space3))
                    }
                }
            }

            // Bottom bar: search pill + detached Exit circle, above keyboard.
            Row(
                Modifier
                    .fillMaxWidth()
                    .imePadding()
                    .navigationBarsPadding()
                    .padding(horizontal = Dim.gutter, vertical = Dim.space3),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box(Modifier.weight(1f)) {
                    SearchField(
                        value = query,
                        onValueChange = { query = it },
                        placeholder = categoryPlaceholder(category),
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
                Spacer(Modifier.width(10.dp))
                GlassCircle(Icons.Filled.Close, "Exit search", onClick = { state.searchOpen = false })
            }
        }
    }
}

@Composable
private fun QuickActionRow(label: String, icon: androidx.compose.ui.graphics.vector.ImageVector, onClick: () -> Unit) {
    val colors = LocalKataria.current
    Row(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).clickable(onClick = onClick).padding(vertical = 12.dp, horizontal = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Surface(shape = RoundedCornerShape(10.dp), color = colors.muted, border = androidx.compose.foundation.BorderStroke(1.dp, colors.border)) {
            Box(Modifier.size(36.dp), contentAlignment = Alignment.Center) {
                Icon(icon, contentDescription = null, tint = colors.secondaryForeground, modifier = Modifier.size(18.dp))
            }
        }
        Spacer(Modifier.width(12.dp))
        Text(label, fontSize = 15.sp, modifier = Modifier.weight(1f))
        Icon(Icons.Filled.KeyboardArrowRight, contentDescription = null, tint = colors.mutedForeground)
    }
}

@Composable
private fun SearchResultRow(title: String, sub: String, badge: String, onClick: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).clickable(onClick = onClick).padding(vertical = 12.dp, horizontal = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            Text(title, fontWeight = FontWeight.Medium, fontSize = 15.sp)
            Text(sub, fontSize = 13.sp, color = LocalKataria.current.mutedForeground)
        }
        Icon(Icons.Filled.KeyboardArrowRight, contentDescription = null, tint = LocalKataria.current.mutedForeground)
    }
}

// Keep these referenced so footer icons stay in the demo set.
@Suppress("unused")
private val shellFooterIcons = listOf(
    Icons.Filled.Person, Icons.Filled.People, Icons.Filled.Business, Icons.Filled.Book,
    Icons.Filled.Chat, Icons.Filled.Share, Icons.Filled.Print, Icons.Filled.Edit,
    Icons.Filled.Lock, Icons.Filled.Notifications, Icons.Filled.FolderOpen, Icons.Filled.AttachMoney,
)

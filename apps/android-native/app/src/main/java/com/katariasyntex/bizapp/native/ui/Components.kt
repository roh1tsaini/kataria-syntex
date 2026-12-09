package com.katariasyntex.bizapp.native.ui

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.KeyboardArrowLeft
import androidx.compose.material.icons.filled.KeyboardArrowRight
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.katariasyntex.bizapp.native.data.FieldSpec
import com.katariasyntex.bizapp.native.data.FieldType
import com.katariasyntex.bizapp.native.data.Rec
import com.katariasyntex.bizapp.native.data.fmtDay
import com.katariasyntex.bizapp.native.data.fmtKg
import com.katariasyntex.bizapp.native.theme.Dim
import com.katariasyntex.bizapp.native.theme.LocalKataria
import java.time.LocalDate
import java.time.YearMonth

// ---------------------------------------------------------------------------
// Buttons (phone heights: 44dp controls, 48dp primary row actions)
// ---------------------------------------------------------------------------

@Composable
fun PrimaryButton(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    icon: ImageVector? = null,
) {
    Button(
        onClick = onClick,
        enabled = enabled,
        modifier = modifier.heightIn(min = Dim.controlHLg),
        shape = RoundedCornerShape(Dim.radiusFull),
        contentPadding = PaddingValues(horizontal = Dim.space5, vertical = 10.dp),
        colors = ButtonDefaults.buttonColors(
            containerColor = MaterialTheme.colorScheme.primary,
            contentColor = MaterialTheme.colorScheme.onPrimary,
        ),
    ) {
        if (icon != null) {
            Icon(icon, contentDescription = null, modifier = Modifier.size(Dim.iconSize))
            Spacer(Modifier.width(8.dp))
        }
        Text(text, fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
    }
}

@Composable
fun OutlineButton(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    destructive: Boolean = false,
) {
    val colors = LocalKataria.current
    OutlinedButton(
        onClick = onClick,
        enabled = enabled,
        modifier = modifier.heightIn(min = Dim.controlH),
        shape = RoundedCornerShape(Dim.radiusFull),
        border = BorderStroke(1.dp, if (destructive) colors.destructive else colors.border),
        contentPadding = PaddingValues(horizontal = Dim.space4, vertical = 10.dp),
        colors = ButtonDefaults.outlinedButtonColors(
            contentColor = if (destructive) colors.destructive else MaterialTheme.colorScheme.onSurface,
        ),
    ) {
        Text(text, fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
    }
}

/** Frosted floating circle (translucent solid, no live blur). */
@Composable
fun GlassCircle(
    icon: ImageVector,
    description: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    size: androidx.compose.ui.unit.Dp = Dim.controlH,
) {
    val colors = LocalKataria.current
    Surface(
        modifier = modifier
            .size(size)
            .clip(CircleShape)
            .border(1.dp, colors.border.copy(alpha = 0.6f), CircleShape)
            .clickable(onClick = onClick)
            .semantics { contentDescription = description },
        shape = CircleShape,
        color = colors.glass,
        shadowElevation = 4.dp,
        tonalElevation = 0.dp,
    ) {
        Box(contentAlignment = Alignment.Center) {
            Icon(
                icon, contentDescription = description,
                modifier = Modifier.size(Dim.iconSize),
                tint = MaterialTheme.colorScheme.onSurface,
            )
        }
    }
}

@Composable
fun FabAction(
    label: String,
    icon: ImageVector,
    onClick: () -> Unit,
    collapsed: Boolean,
    modifier: Modifier = Modifier,
) {
    Surface(
        modifier = modifier
            .heightIn(min = Dim.controlHLg)
            .widthIn(max = 340.dp)
            .clip(RoundedCornerShape(Dim.radiusFull))
            .clickable(onClick = onClick)
            .semantics { contentDescription = label },
        shape = RoundedCornerShape(Dim.radiusFull),
        color = MaterialTheme.colorScheme.primary,
        shadowElevation = 8.dp,
    ) {
        Row(
            modifier = Modifier.padding(horizontal = if (collapsed) 14.dp else Dim.space5, vertical = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.Center,
        ) {
            Icon(icon, contentDescription = null, tint = MaterialTheme.colorScheme.onPrimary, modifier = Modifier.size(Dim.iconSize))
            if (!collapsed) {
                Spacer(Modifier.width(8.dp))
                Text(
                    label, color = MaterialTheme.colorScheme.onPrimary, fontSize = 15.sp,
                    fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis,
                )
            }
        }
    }
}

// ---------------------------------------------------------------------------
// Fields
// ---------------------------------------------------------------------------

@Composable
fun KatariaTextField(
    label: String,
    value: String,
    onValueChange: (String) -> Unit,
    modifier: Modifier = Modifier,
    error: String? = null,
    hint: String = "",
    keyboardType: KeyboardType = KeyboardType.Text,
    singleLine: Boolean = true,
    readOnly: Boolean = false,
    trailing: (@Composable () -> Unit)? = null,
    leadingIcon: ImageVector? = null,
    onClick: (() -> Unit)? = null,
) {
    val colors = LocalKataria.current
    Column(modifier.fillMaxWidth()) {
        if (label.isNotEmpty()) {
            Text(
                label, fontSize = 15.sp, fontWeight = FontWeight.Medium,
                color = MaterialTheme.colorScheme.onSurface,
                modifier = Modifier.padding(start = 4.dp, bottom = 6.dp),
            )
        }
        val fieldModifier = Modifier
            .fillMaxWidth()
            .heightIn(min = if (singleLine) Dim.controlH else 88.dp)
            .let { if (onClick != null) it.clickable(onClick = onClick) else it }
        OutlinedTextField(
            value = value,
            onValueChange = { if (!readOnly && onClick == null) onValueChange(it) },
            modifier = fieldModifier,
            placeholder = { if (hint.isNotEmpty()) Text(hint, color = colors.mutedForeground, fontSize = 15.sp) },
            isError = error != null,
            readOnly = readOnly || onClick != null,
            singleLine = singleLine,
            keyboardOptions = KeyboardOptions(keyboardType = keyboardType),
            shape = RoundedCornerShape(Dim.radiusControl),
            colors = OutlinedTextFieldDefaults.colors(
                focusedBorderColor = MaterialTheme.colorScheme.primary,
                unfocusedBorderColor = colors.inputEdge.copy(alpha = 0.55f),
                errorBorderColor = colors.destructive,
                focusedContainerColor = colors.card,
                unfocusedContainerColor = colors.card,
                disabledContainerColor = colors.card,
                cursorColor = MaterialTheme.colorScheme.primary,
            ),
            textStyle = MaterialTheme.typography.bodyLarge.copy(fontSize = 15.sp),
            trailingIcon = trailing,
            leadingIcon = if (leadingIcon != null) {
                { Icon(leadingIcon, contentDescription = null, tint = colors.mutedForeground, modifier = Modifier.size(Dim.iconSize)) }
            } else null,
        )
        if (error != null) {
            Text(
                error, color = colors.destructive, fontSize = 13.sp,
                modifier = Modifier.padding(start = 4.dp, top = 4.dp),
            )
        }
    }
}

@Composable
fun SearchField(
    value: String,
    onValueChange: (String) -> Unit,
    placeholder: String,
    modifier: Modifier = Modifier,
    onClearFocused: () -> Unit = {},
) {
    KatariaTextField(
        label = "",
        value = value,
        onValueChange = onValueChange,
        modifier = modifier,
        hint = placeholder,
        leadingIcon = Icons.Filled.Search,
        trailing = if (value.isNotEmpty()) {
            {
                IconButton(onClick = { onValueChange(""); onClearFocused() }) {
                    Icon(Icons.Filled.Close, contentDescription = "Clear search", tint = LocalKataria.current.mutedForeground)
                }
            }
        } else null,
    )
}

// ---------------------------------------------------------------------------
// Chips, badges, cards
// ---------------------------------------------------------------------------

@Composable
fun SectionChip(label: String, selected: Boolean, onClick: () -> Unit) {
    val colors = LocalKataria.current
    Surface(
        modifier = Modifier
            .heightIn(min = Dim.controlH)
            .clip(RoundedCornerShape(Dim.radiusFull))
            .clickable(onClick = onClick)
            .semantics { contentDescription = label },
        shape = RoundedCornerShape(Dim.radiusFull),
        color = if (selected) colors.accent else colors.card,
        border = BorderStroke(
            1.dp,
            if (selected) MaterialTheme.colorScheme.primary.copy(alpha = 0.4f) else colors.border,
        ),
    ) {
        Box(contentAlignment = Alignment.Center, modifier = Modifier.padding(horizontal = Dim.space4, vertical = 10.dp)) {
            Text(
                label, fontSize = 14.sp, fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Medium,
                color = if (selected) colors.accentForeground else colors.secondaryForeground,
                maxLines = 1,
            )
        }
    }
}

@Composable
fun StatusBadge(status: String) {
    if (status.isBlank()) return
    val colors = LocalKataria.current
    val (bg, fg) = remember(status) {
        when {
            status.contains("Completed", true) || status.contains("Matched", true) && !status.contains("Partly") ||
                status.contains("Available", true) || status.contains("Delivered", true) ||
                status.contains("Closed", true) || status == "Active" ->
                colors.success.copy(alpha = 0.14f) to colors.success
            status.contains("Cancelled", true) || status.contains("shortage", true) ||
                status.contains("reject", true) || status.contains("Stock check", true) ->
                colors.destructive.copy(alpha = 0.12f) to colors.destructive
            status.contains("Open", true) || status.contains("Pending", true) ||
                status.contains("Needs", true) || status.contains("unknown", true) ->
                colors.warning.copy(alpha = 0.16f) to colors.warning
            else -> colors.accent to colors.accentForeground
        }
    }
    Surface(shape = RoundedCornerShape(Dim.radiusFull), color = bg) {
        Text(
            status, color = fg, fontSize = 12.sp, fontWeight = FontWeight.SemiBold,
            modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp), maxLines = 1,
        )
    }
}

@Composable
fun CountPill(count: Int, kgTotal: Double? = null) {
    val colors = LocalKataria.current
    Surface(shape = RoundedCornerShape(Dim.radiusFull), color = colors.accent) {
        Text(
            text = if (kgTotal != null) "${fmtInt(count)} · ${fmtKg(kgTotal)} kg" else fmtInt(count),
            color = colors.accentForeground, fontSize = 13.sp, fontWeight = FontWeight.SemiBold,
            modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp),
        )
    }
}

fun fmtInt(v: Int): String = com.katariasyntex.bizapp.native.data.fmtInt(v)

@Composable
fun SurfaceCard(
    modifier: Modifier = Modifier,
    onClick: (() -> Unit)? = null,
    content: @Composable () -> Unit,
) {
    val colors = LocalKataria.current
    Surface(
        modifier = modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(Dim.radiusSurface))
            .let { if (onClick != null) it.clickable(onClick = onClick) else it },
        shape = RoundedCornerShape(Dim.radiusSurface),
        color = colors.card,
        border = BorderStroke(1.dp, colors.border),
        shadowElevation = 1.dp,
    ) {
        Box(Modifier.padding(Dim.surfacePad)) { content() }
    }
}

/** Phone register record card — same anatomy as the web receipt card. */
@Composable
fun RecordCard(rec: Rec, onClick: () -> Unit) {
    SurfaceCard(onClick = onClick) {
        Column {
            Row(verticalAlignment = Alignment.Top) {
                Column(Modifier.weight(1f)) {
                    Text(
                        rec.title, fontSize = 15.sp, fontWeight = FontWeight.SemiBold,
                        color = MaterialTheme.colorScheme.onSurface, maxLines = 2, overflow = TextOverflow.Ellipsis,
                    )
                    if (rec.line2.isNotBlank()) {
                        Spacer(Modifier.height(2.dp))
                        Text(
                            rec.line2, fontSize = 13.sp, color = LocalKataria.current.mutedForeground,
                            maxLines = 2, overflow = TextOverflow.Ellipsis,
                        )
                    }
                    if (rec.line3.isNotBlank()) {
                        Text(
                            rec.line3, fontSize = 13.sp, color = LocalKataria.current.mutedForeground,
                            maxLines = 1, overflow = TextOverflow.Ellipsis,
                        )
                    }
                }
                if (rec.kg != null) {
                    Column(horizontalAlignment = Alignment.End) {
                        Text(
                            "${fmtKg(rec.kg)} kg", fontSize = 15.sp, fontWeight = FontWeight.SemiBold,
                            color = MaterialTheme.colorScheme.onSurface,
                        )
                        Text(fmtDay(rec.date), fontSize = 12.sp, color = LocalKataria.current.mutedForeground)
                    }
                }
            }
            if (rec.status.isNotBlank()) {
                Spacer(Modifier.height(8.dp))
                StatusBadge(rec.status)
            }
        }
    }
}

@Composable
fun EmptyState(title: String, body: String) {
    val colors = LocalKataria.current
    Column(
        modifier = Modifier.fillMaxWidth().padding(horizontal = Dim.gutter, vertical = 40.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Text(title, fontSize = 16.sp, fontWeight = FontWeight.SemiBold, textAlign = TextAlign.Center)
        Spacer(Modifier.height(6.dp))
        Text(body, fontSize = 14.sp, color = colors.mutedForeground, textAlign = TextAlign.Center)
    }
}

@Composable
fun SkeletonCard() {
    val colors = LocalKataria.current
    Surface(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(Dim.radiusSurface),
        color = colors.card,
        border = BorderStroke(1.dp, colors.border),
    ) {
        Column(Modifier.padding(Dim.surfacePad)) {
            Box(Modifier.fillMaxWidth(0.6f).height(14.dp).clip(RoundedCornerShape(7.dp)).background(colors.border.copy(alpha = 0.6f)))
            Spacer(Modifier.height(8.dp))
            Box(Modifier.fillMaxWidth(0.85f).height(12.dp).clip(RoundedCornerShape(6.dp)).background(colors.border.copy(alpha = 0.45f)))
            Spacer(Modifier.height(8.dp))
            Box(Modifier.fillMaxWidth(0.4f).height(12.dp).clip(RoundedCornerShape(6.dp)).background(colors.border.copy(alpha = 0.45f)))
        }
    }
}

// ---------------------------------------------------------------------------
// Bottom sheet island with SheetTopBar (circular X, title, circular Tick)
// ---------------------------------------------------------------------------

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun IslandSheet(
    onDismiss: () -> Unit,
    title: String,
    onConfirm: (() -> Unit)? = null,
    confirmLabel: String = "Save",
    content: @Composable () -> Unit,
) {
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = sheetState,
        containerColor = LocalKataria.current.card,
        shape = RoundedCornerShape(topStart = Dim.radiusOverlay, topEnd = Dim.radiusOverlay),
        modifier = Modifier.padding(horizontal = Dim.sheetIslandGap),
    ) {
        SheetTopBar(title = title, onClose = onDismiss, onConfirm = onConfirm, confirmLabel = confirmLabel)
        Column(
            Modifier
                .verticalScroll(rememberScrollState())
                .padding(horizontal = Dim.space5, vertical = Dim.space3)
                .padding(bottom = Dim.space6),
        ) { content() }
    }
}

@Composable
fun SheetTopBar(
    title: String,
    onClose: () -> Unit,
    onConfirm: (() -> Unit)? = null,
    confirmLabel: String = "Save",
    confirmIcon: ImageVector? = Icons.Filled.Check,
    onBack: (() -> Unit)? = null,
) {
    Row(
        modifier = Modifier.fillMaxWidth().padding(horizontal = Dim.space5, vertical = Dim.space3),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (onBack != null) {
            GlassCircle(Icons.Filled.KeyboardArrowLeft, "Back", onBack)
        } else {
            GlassCircle(Icons.Filled.Close, "Close", onClose)
        }
        Text(
            title, fontSize = 16.sp, fontWeight = FontWeight.SemiBold,
            modifier = Modifier.weight(1f), textAlign = TextAlign.Center, maxLines = 1, overflow = TextOverflow.Ellipsis,
        )
        if (onConfirm != null) {
            // Circular tick in primary, mirroring the web SheetTopBar.
            val colors = LocalKataria.current
            Surface(
                modifier = Modifier.size(Dim.controlH).clip(CircleShape).clickable(onClick = onConfirm)
                    .semantics { contentDescription = confirmLabel },
                shape = CircleShape, color = MaterialTheme.colorScheme.primary, shadowElevation = 4.dp,
            ) {
                Box(contentAlignment = Alignment.Center) {
                    if (confirmIcon != null) {
                        Icon(confirmIcon, contentDescription = confirmLabel, tint = MaterialTheme.colorScheme.onPrimary, modifier = Modifier.size(Dim.iconSize))
                    } else {
                        Text(confirmLabel, color = MaterialTheme.colorScheme.onPrimary, fontWeight = FontWeight.SemiBold, fontSize = 13.sp)
                    }
                }
            }
        } else {
            Spacer(Modifier.size(Dim.controlH))
        }
    }
}

@Composable
fun ConfirmIsland(
    title: String,
    body: String,
    confirmText: String,
    onDismiss: () -> Unit,
    onConfirm: () -> Unit,
    destructive: Boolean = false,
) {
    val colors = LocalKataria.current
    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = colors.card,
        shape = RoundedCornerShape(Dim.radiusOverlay),
        title = { Text(title, fontWeight = FontWeight.SemiBold, fontSize = 17.sp) },
        text = { Text(body, fontSize = 15.sp, color = colors.secondaryForeground) },
        confirmButton = {
            TextButton(onClick = onConfirm) {
                Text(confirmText, color = if (destructive) colors.destructive else MaterialTheme.colorScheme.primary, fontWeight = FontWeight.SemiBold)
            }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    )
}

/** Choice island: lists options, adds a search field when there are more
 *  than 8 options (web rule). */
@Composable
fun ChoiceIsland(
    title: String,
    options: List<String>,
    selected: String,
    onDismiss: () -> Unit,
    onPick: (String) -> Unit,
) {
    var query by remember { mutableStateOf("") }
    val filtered = remember(options, query) {
        if (query.isBlank()) options else options.filter { it.contains(query, ignoreCase = true) }
    }
    IslandSheet(onDismiss = onDismiss, title = title, onConfirm = null) {
        if (options.size > 8) {
            SearchField(value = query, onValueChange = { query = it }, placeholder = "Search", modifier = Modifier.fillMaxWidth())
            Spacer(Modifier.height(Dim.space3))
        }
        if (filtered.isEmpty()) {
            Text("No matches. Try a different search.", color = LocalKataria.current.mutedForeground, modifier = Modifier.padding(vertical = 20.dp))
        }
        filtered.forEach { opt ->
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(12.dp))
                    .clickable { onPick(opt) }
                    .padding(horizontal = 8.dp, vertical = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box(
                    Modifier
                        .size(Dim.controlH)
                        .clip(CircleShape)
                        .background(if (opt == selected) LocalKataria.current.accent else Color.Transparent),
                    contentAlignment = Alignment.Center,
                ) {
                    if (opt == selected) {
                        Icon(Icons.Filled.Check, contentDescription = null, tint = LocalKataria.current.accentForeground, modifier = Modifier.size(Dim.iconSize))
                    }
                }
                Spacer(Modifier.width(8.dp))
                Text(opt, fontSize = 15.sp, modifier = Modifier.weight(1f), maxLines = 2, overflow = TextOverflow.Ellipsis)
            }
        }
    }
}

// ---------------------------------------------------------------------------
// Calendar + month sheets
// ---------------------------------------------------------------------------

@Composable
fun CalendarSheet(
    initial: LocalDate,
    onDismiss: () -> Unit,
    onPick: (LocalDate) -> Unit,
) {
    var month by remember { mutableStateOf(YearMonth.from(initial)) }
    val first = month.atDay(1)
    val blanks = (first.dayOfWeek.value + 6) % 7 // Monday-first
    val cells = remember(month) {
        List(blanks) { null } + (1..month.lengthOfMonth()).map { month.atDay(it) }
    }
    IslandSheet(onDismiss = onDismiss, title = "Choose date", onConfirm = null) {
        Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
            IconButton(onClick = { month = month.minusMonths(1) }) {
                Icon(Icons.Filled.KeyboardArrowLeft, contentDescription = "Previous month")
            }
            Text(
                month.format(java.time.format.DateTimeFormatter.ofPattern("MMMM yyyy", java.util.Locale.ENGLISH)),
                fontWeight = FontWeight.SemiBold, fontSize = 16.sp,
                modifier = Modifier.weight(1f), textAlign = TextAlign.Center,
            )
            IconButton(onClick = { month = month.plusMonths(1) }) {
                Icon(Icons.Filled.KeyboardArrowRight, contentDescription = "Next month")
            }
        }
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            listOf("Mo", "Tu", "We", "Th", "Fr", "Sa", "Su").forEach {
                Text(it, modifier = Modifier.weight(1f), textAlign = TextAlign.Center, color = LocalKataria.current.mutedForeground, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
            }
        }
        Spacer(Modifier.height(6.dp))
        LazyVerticalGrid(
            columns = GridCells.Fixed(7),
            modifier = Modifier.fillMaxWidth().height(296.dp),
            userScrollEnabled = false,
        ) {
            items(cells) { day: LocalDate? ->
                Box(
                    modifier = Modifier.height(44.dp),
                    contentAlignment = Alignment.Center,
                ) {
                    if (day != null) {
                        val selected = day == initial
                        Box(
                            modifier = Modifier
                                .size(40.dp)
                                .clip(CircleShape)
                                .background(if (selected) MaterialTheme.colorScheme.primary else Color.Transparent)
                                .clickable { onPick(day) },
                            contentAlignment = Alignment.Center,
                        ) {
                            Text(
                                day.dayOfMonth.toString(), fontSize = 15.sp,
                                color = if (selected) MaterialTheme.colorScheme.onPrimary else MaterialTheme.colorScheme.onSurface,
                                fontWeight = if (day == LocalDate.now()) FontWeight.Bold else FontWeight.Normal,
                            )
                        }
                    }
                }
            }
        }
        val a by animateFloatAsState(1f, tween(120))
        Spacer(Modifier.height(2.dp))
        Text(fmtDay(initial), color = LocalKataria.current.mutedForeground, fontSize = 13.sp, modifier = Modifier.alpha(a))
    }
}

@Composable
fun MonthSheet(
    initialYm: String,
    onDismiss: () -> Unit,
    onPick: (String) -> Unit,
) {
    var year by remember { mutableStateOf(initialYm.split("-").firstOrNull()?.toIntOrNull() ?: 2026) }
    val months = listOf("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")
    IslandSheet(onDismiss = onDismiss, title = "Choose month", onConfirm = null) {
        Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
            IconButton(onClick = { year -= 1 }) { Icon(Icons.Filled.KeyboardArrowLeft, contentDescription = "Previous year") }
            Text(year.toString(), fontWeight = FontWeight.SemiBold, fontSize = 16.sp, modifier = Modifier.weight(1f), textAlign = TextAlign.Center)
            IconButton(onClick = { year += 1 }) { Icon(Icons.Filled.KeyboardArrowRight, contentDescription = "Next year") }
        }
        Spacer(Modifier.height(8.dp))
        LazyVerticalGrid(columns = GridCells.Fixed(3), modifier = Modifier.fillMaxWidth().height(220.dp), userScrollEnabled = false) {
            items(months.indices.toList()) { idx ->
                val ym = "$year-${(idx + 1).toString().padStart(2, '0')}"
                val selected = ym == initialYm
                Surface(
                    modifier = Modifier.padding(4.dp).clip(RoundedCornerShape(14.dp)).clickable { onPick(ym) },
                    shape = RoundedCornerShape(14.dp),
                    color = if (selected) MaterialTheme.colorScheme.primary else LocalKataria.current.muted,
                ) {
                    Box(contentAlignment = Alignment.Center, modifier = Modifier.height(48.dp)) {
                        Text(
                            months[idx],
                            color = if (selected) MaterialTheme.colorScheme.onPrimary else MaterialTheme.colorScheme.onSurface,
                            fontWeight = FontWeight.SemiBold,
                        )
                    }
                }
            }
        }
    }
}

/**
 * One form field, dispatching to text / picker / date / month / choice.
 * Pickers and choices open islands owned by the caller via [openPicker].
 */
@Composable
fun FormFieldControl(
    spec: FieldSpec,
    value: String,
    error: String?,
    onChange: (String) -> Unit,
    onOpenPicker: (FieldSpec) -> Unit,
    onScanWeight: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val needsOptions = spec.options.isNotEmpty() && (spec.type == FieldType.CHOICE || spec.type == FieldType.PICKER)
    val isDate = spec.type == FieldType.DATE
    val isMonth = spec.type == FieldType.MONTH
    val display = when {
        isDate && value.isNotBlank() -> fmtDay(value)
        isMonth && value.isNotBlank() -> com.katariasyntex.bizapp.native.data.fmtMonth(value)
        else -> value
    }
    KatariaTextField(
        label = spec.label,
        value = display,
        onValueChange = onChange,
        modifier = modifier,
        error = error,
        hint = spec.hint.ifEmpty {
            when {
                isDate -> "Select date"
                isMonth -> "Select month"
                needsOptions -> "Select ${spec.label.lowercase()}"
                spec.type == FieldType.WEIGHT -> "0 kg"
                else -> spec.label
            }
        },
        keyboardType = when (spec.type) {
            FieldType.NUMBER, FieldType.WEIGHT -> KeyboardType.Decimal
            else -> KeyboardType.Text
        },
        singleLine = spec.type != FieldType.TEXTAREA,
        readOnly = needsOptions || isDate || isMonth,
        onClick = if (needsOptions || isDate || isMonth) ({ onOpenPicker(spec) }) else null,
        trailing = {
            Row {
                if (spec.scanWeight) {
                    TextButton(onClick = onScanWeight) { Text("Scan weight") }
                }
                if (needsOptions) {
                    Icon(Icons.Filled.KeyboardArrowRight, contentDescription = null, tint = LocalKataria.current.mutedForeground)
                }
            }
        },
    )
    // Keep a LaunchedEffect reference so date fields settle on first render.
    LaunchedEffect(spec.label) { }
}

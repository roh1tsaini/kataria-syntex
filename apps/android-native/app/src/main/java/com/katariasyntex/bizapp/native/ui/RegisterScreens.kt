package com.katariasyntex.bizapp.native.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Chat
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.DateRange
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.History
import androidx.compose.material.icons.filled.MoreHoriz
import androidx.compose.material.icons.filled.Print
import androidx.compose.material.icons.filled.QrCodeScanner
import androidx.compose.material.icons.filled.Scale
import androidx.compose.material.icons.filled.Share
import androidx.compose.material.icons.filled.Tune
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshots.SnapshotStateMap
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.katariasyntex.bizapp.native.data.FieldSpec
import com.katariasyntex.bizapp.native.data.FieldType
import com.katariasyntex.bizapp.native.data.MASTER_KINDS
import com.katariasyntex.bizapp.native.data.REGISTER_SPECS
import com.katariasyntex.bizapp.native.data.Rec
import com.katariasyntex.bizapp.native.data.RegisterSpec
import com.katariasyntex.bizapp.native.data.SORT_OPTIONS
import com.katariasyntex.bizapp.native.data.fold
import com.katariasyntex.bizapp.native.data.fmtDay
import com.katariasyntex.bizapp.native.data.fmtKg
import com.katariasyntex.bizapp.native.theme.Dim
import com.katariasyntex.bizapp.native.theme.LocalKataria
import kotlinx.coroutines.delay
import java.time.LocalDate
import kotlin.math.roundToInt

// ---------------------------------------------------------------------------
// Register screens
// ---------------------------------------------------------------------------

@Composable
fun RegisterScreen(state: AppState, key: String) {
    if (key.startsWith("masters-")) {
        Column(Modifier.fillMaxSize().statusBarsPadding().padding(top = 76.dp)) {
            Column(Modifier.padding(horizontal = Dim.gutter)) {
                PageHeading("Masters", "Companies, parties, colors, denier and tare details")
                Spacer(Modifier.height(Dim.space3))
                Row(
                    Modifier.horizontalScroll(rememberScrollState()),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    MASTER_KINDS.forEach { (mKey, label) ->
                        SectionChip(label, selected = mKey == key) {
                            state.stack[state.stack.lastIndex] = Nav.Register(mKey)
                        }
                    }
                }
                Spacer(Modifier.height(Dim.space2))
            }
            Box(Modifier.weight(1f)) { RegisterBody(state, key, showHeading = true, headingTitle = REGISTER_SPECS[key]?.title) }
        }
    } else {
        RegisterBody(state, key, showHeading = true)
    }
}

@Composable
fun RegisterBody(state: AppState, key: String, showHeading: Boolean = true, headingTitle: String? = null) {
    val spec = REGISTER_SPECS[key] ?: REGISTER_SPECS["orders"]!!
    val colors = LocalKataria.current
    var query by remember(key) { mutableStateOf("") }
    var section by remember(key) { mutableStateOf(spec.sections.firstOrNull() ?: "All") }
    var sort by remember(key) { mutableStateOf("Newest first") }
    var filterOpen by remember { mutableStateOf(false) }
    var loading by remember(key) { mutableStateOf(true) }
    LaunchedEffect(key) {
        loading = true
        delay(350)
        loading = false
    }

    val all = state.repo.records(key)
    val filtered = remember(all, query, section, sort, key) {
        val q = fold(query)
        var list = all.filter { rec ->
            val sectionOk = section.startsWith("All") || rec.section == section || rec.status == section ||
                (section == "Has reject boxes" && rec.line3.contains("reject", ignoreCase = true)) ||
                (section == "Has saved recipes" && rec.line3.contains("saved", ignoreCase = true))
            val searchOk = q.isEmpty() || fold("${rec.title} ${rec.line2} ${rec.line3} ${rec.status} ${rec.fields.values.joinToString(" ")}").contains(q)
            sectionOk && searchOk
        }
        list = when (sort) {
            "Oldest first" -> list.sortedBy { it.date }
            "Title: A to Z" -> list.sortedBy { fold(it.title) }
            "Title: Z to A" -> list.sortedByDescending { fold(it.title) }
            "Weight: high to low" -> list.sortedByDescending { it.kg ?: -1.0 }
            "Weight: low to high" -> list.sortedBy { it.kg ?: Double.MAX_VALUE }
            else -> list.sortedByDescending { it.date }
        }
        list
    }
    val totalKg = remember(filtered) { filtered.mapNotNull { it.kg }.sum().takeIf { filtered.any { it.kg != null } } }
    val listState = rememberLazyListState()
    val scrolled by remember {
        androidx.compose.runtime.derivedStateOf {
            listState.firstVisibleItemIndex > 0 || listState.firstVisibleItemScrollOffset > 180
        }
    }
    LaunchedEffect(scrolled, spec.title) {
        state.scrolledTitle = if (scrolled) spec.title else ""
    }
    DisposableEffect(key) {
        onDispose { if (state.scrolledTitle == spec.title) state.scrolledTitle = "" }
    }

    Box(Modifier.fillMaxSize()) {
        Column(Modifier.fillMaxSize()) {
            Column(
                Modifier
                    .padding(horizontal = Dim.gutter)
                    .padding(top = if (showHeading) 0.dp else Dim.space3),
            ) {
                if (showHeading) {
                    PageHeading(
                        title = headingTitle ?: spec.title,
                        description = spec.description,
                        countPill = { CountPill(filtered.size, totalKg) },
                    )
                    // Status summary lines like the web register headers.
                    if (key == "orders" || key == "raw" || key == "jobwork") {
                        Spacer(Modifier.height(Dim.space2))
                        val counts = spec.sections.drop(1).mapNotNull { s ->
                            val n = all.count { it.section == s || it.status == s }
                            if (n > 0) "$n ${s.lowercase()}" else null
                        }
                        if (counts.isNotEmpty()) {
                            Text(counts.joinToString("   "), fontSize = 13.sp, color = colors.mutedForeground, maxLines = 2)
                        }
                    }
                    Spacer(Modifier.height(Dim.space3))
                    SearchField(value = query, onValueChange = { query = it }, placeholder = spec.searchPlaceholder, modifier = Modifier.fillMaxWidth())
                    Spacer(Modifier.height(Dim.space3))
                    Row(
                        Modifier.horizontalScroll(rememberScrollState()),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        spec.sections.forEach { s ->
                            SectionChip(s, selected = s == section) { section = s }
                        }
                    }
                    Spacer(Modifier.height(Dim.space2))
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text(
                            "Filter and sort", fontSize = 14.sp, fontWeight = FontWeight.Medium,
                            color = MaterialTheme.colorScheme.primary,
                            modifier = Modifier.clip(RoundedCornerShape(12.dp)).clickable { filterOpen = true }.padding(horizontal = 6.dp, vertical = 10.dp),
                        )
                        Icon(Icons.Filled.Tune, contentDescription = null, tint = MaterialTheme.colorScheme.primary, modifier = Modifier.size(18.dp))
                        Spacer(Modifier.weight(1f))
                        Text(
                            sort, fontSize = 13.sp, color = colors.mutedForeground,
                            modifier = Modifier.padding(end = 4.dp),
                        )
                    }
                } else {
                    // Embedded in Job work tabs: heading lives on the tab screen.
                    SearchField(value = query, onValueChange = { query = it }, placeholder = spec.searchPlaceholder, modifier = Modifier.fillMaxWidth())
                    Spacer(Modifier.height(Dim.space3))
                    Row(
                        Modifier.horizontalScroll(rememberScrollState()),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        spec.sections.forEach { s ->
                            SectionChip(s, selected = s == section) { section = s }
                        }
                        CountPill(filtered.size, totalKg)
                    }
                    Spacer(Modifier.height(Dim.space2))
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text(
                            "Filter and sort", fontSize = 14.sp, fontWeight = FontWeight.Medium,
                            color = MaterialTheme.colorScheme.primary,
                            modifier = Modifier.clip(RoundedCornerShape(12.dp)).clickable { filterOpen = true }.padding(horizontal = 6.dp, vertical = 10.dp),
                        )
                        Spacer(Modifier.weight(1f))
                        Text(sort, fontSize = 13.sp, color = colors.mutedForeground)
                    }
                }
            }

            // One grouped card with divider rows, like the web phone
            // register list. The frame is drawn on the LazyColumn viewport
            // so rows stay virtualised; contentPadding keeps the last row
            // clear of the floating Search circle and FAB.
            val groupedShape = RoundedCornerShape(Dim.radiusSurface)
            LazyColumn(
                state = listState,
                modifier = Modifier.fillMaxSize().padding(horizontal = Dim.gutter)
                    .then(
                        if (!loading && filtered.isNotEmpty()) {
                            Modifier.clip(groupedShape).background(colors.card)
                                .border(1.dp, colors.border, groupedShape)
                        } else Modifier
                    ),
                contentPadding = androidx.compose.foundation.layout.PaddingValues(top = 4.dp, bottom = 120.dp),
                verticalArrangement = if (!loading && filtered.isNotEmpty()) Arrangement.spacedBy(0.dp) else Arrangement.spacedBy(10.dp),
            ) {
                if (loading) {
                    items(5) { SkeletonCard() }
                } else if (filtered.isEmpty()) {
                    item {
                        if (query.isNotBlank() || section != spec.sections.firstOrNull()) {
                            EmptyState("No matches", "Try a different search, or clear the filter and sort.")
                        } else {
                            EmptyState(spec.emptyTitle, spec.emptyBody)
                        }
                    }
                    item { Spacer(Modifier.height(80.dp)) }
                } else {
                    itemsIndexed(filtered, key = { _, rec -> rec.id }) { idx, rec ->
                        RegisterRow(
                            rec = rec,
                            onClick = { state.push(Nav.Detail(key, rec.id)) },
                            onStatusAction = { registerStatusAction(state, key, rec) },
                        )
                        if (idx < filtered.size - 1) {
                            Box(Modifier.fillMaxWidth().height(1.dp).background(colors.border.copy(alpha = 0.55f)))
                        }
                    }
                }
            }
        }

        FabAction(
            label = spec.addLabel,
            icon = Icons.Filled.Add,
            onClick = { state.push(Nav.Form(key, null)) },
            collapsed = scrolled,
            modifier = Modifier.align(Alignment.BottomEnd).padding(end = Dim.gutter, bottom = Dim.space5),
        )
    }

    if (filterOpen) {
        FilterSortSheet(
            sections = spec.sections,
            selectedSection = section,
            sort = sort,
            onSection = { section = it },
            onSort = { sort = it },
            onClear = {
                section = spec.sections.firstOrNull() ?: "All"
                sort = "Newest first"
                query = ""
            },
            onDismiss = { filterOpen = false },
        )
    }
}

/** Inline status capsule on a register row (web: Complete / Reopen /
 *  Receive / Match). Returns the capsule label, or null for none. */
fun rowStatusActionLabel(key: String, rec: Rec): String? = when (key) {
    "orders" -> when (rec.status) {
        "Completed", "Cancelled" -> "Reopen"
        else -> "Complete"
    }
    "jobwork" -> if (rec.section == "Closed") null else "Receive"
    "arrivals" -> if (rec.section == "Matched") null else "Match"
    "colourprogram" -> if (rec.section == "Delivered") null else "Record delivery"
    else -> null
}

fun registerStatusAction(state: AppState, key: String, rec: Rec) {
    when (key) {
        "orders" -> {
            val next = if (rec.status == "Completed" || rec.status == "Cancelled") "Open" else "Completed"
            state.repo.upsert(rec.copy(status = next, section = next))
            state.showToast(if (next == "Completed") "Order completed (demo)" else "Order reopened (demo)")
        }
        "jobwork", "colourprogram" -> state.push(Nav.Form("arrivals", null))
        "arrivals" -> state.push(Nav.Detail(key, rec.id))
        else -> state.push(Nav.Detail(key, rec.id))
    }
}

/** One row inside the grouped register card. */
@Composable
fun RegisterRow(rec: Rec, onClick: () -> Unit, onStatusAction: () -> Unit) {
    val colors = LocalKataria.current
    val actionLabel = rowStatusActionLabel(rec.register, rec)
    Column(
        Modifier.fillMaxWidth().clickable(onClick = onClick).padding(horizontal = Dim.surfacePad, vertical = 14.dp),
    ) {
        Text(
            rec.title, fontSize = 15.sp, fontWeight = FontWeight.SemiBold,
            color = MaterialTheme.colorScheme.onSurface, maxLines = 2, overflow = TextOverflow.Ellipsis,
        )
        if (rec.line2.isNotBlank()) {
            Spacer(Modifier.height(2.dp))
            Text(rec.line2, fontSize = 13.sp, color = colors.mutedForeground, maxLines = 2, overflow = TextOverflow.Ellipsis)
        }
        val line3 = listOfNotNull(
            rec.line3.takeIf { it.isNotBlank() },
            rec.kg?.let { "${fmtKg(it)} kg" },
        ).joinToString(" · ")
        if (line3.isNotBlank()) {
            Text(line3, fontSize = 13.sp, color = colors.mutedForeground, maxLines = 2, overflow = TextOverflow.Ellipsis)
        }
        Spacer(Modifier.height(8.dp))
        Row(verticalAlignment = Alignment.CenterVertically) {
            if (rec.status.isNotBlank()) StatusBadge(rec.status)
            Spacer(Modifier.weight(1f))
            if (actionLabel != null) {
                Surface(
                    shape = RoundedCornerShape(Dim.radiusFull), color = colors.muted,
                    modifier = Modifier.clip(RoundedCornerShape(Dim.radiusFull)).clickable(onClick = onStatusAction),
                ) {
                    Text(
                        actionLabel, fontSize = 13.sp, fontWeight = FontWeight.Medium,
                        color = colors.secondaryForeground,
                        modifier = Modifier.padding(horizontal = 14.dp, vertical = 8.dp), maxLines = 1,
                    )
                }
                Spacer(Modifier.width(8.dp))
            }
            Surface(
                shape = CircleShape, color = colors.muted,
                modifier = Modifier.size(36.dp).clip(CircleShape).clickable(onClick = onClick),
            ) {
                Box(contentAlignment = Alignment.Center) {
                    Icon(Icons.Filled.MoreHoriz, contentDescription = "More actions for ${rec.title}", tint = colors.secondaryForeground, modifier = Modifier.size(18.dp))
                }
            }
        }
    }
}

@Composable
private fun FilterSortSheet(
    sections: List<String>,
    selectedSection: String,
    sort: String,
    onSection: (String) -> Unit,
    onSort: (String) -> Unit,
    onClear: () -> Unit,
    onDismiss: () -> Unit,
) {
    IslandSheet(onDismiss = onDismiss, title = "Filter and sort", onConfirm = null) {
        Text("Section", fontWeight = FontWeight.SemiBold, fontSize = 16.sp)
        Spacer(Modifier.height(8.dp))
        Column {
            sections.forEach { s ->
                ChoiceRow(label = s, selected = s == selectedSection) { onSection(s) }
            }
        }
        Spacer(Modifier.height(Dim.space4))
        Text("Sort by", fontWeight = FontWeight.SemiBold, fontSize = 16.sp)
        Spacer(Modifier.height(8.dp))
        Column {
            SORT_OPTIONS.forEach { opt ->
                ChoiceRow(label = opt, selected = opt == sort) { onSort(opt) }
            }
        }
        Spacer(Modifier.height(Dim.space4))
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            OutlineButton("Clear all", { onClear() }, Modifier.weight(1f))
            PrimaryButton("Done", onDismiss, Modifier.weight(1f))
        }
    }
}

@Composable
fun ChoiceRow(label: String, selected: Boolean, onClick: () -> Unit) {
    val colors = LocalKataria.current
    Row(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).clickable(onClick = onClick).padding(horizontal = 8.dp, vertical = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(
            Modifier.size(Dim.controlH).clip(CircleShape).background(if (selected) colors.accent else Color.Transparent),
            contentAlignment = Alignment.Center,
        ) {
            if (selected) Icon(Icons.Filled.Check, contentDescription = null, tint = colors.accentForeground, modifier = Modifier.size(Dim.iconSize))
        }
        Spacer(Modifier.width(8.dp))
        Text(label, fontSize = 15.sp, modifier = Modifier.weight(1f), fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal, maxLines = 2, overflow = TextOverflow.Ellipsis)
    }
}

// ---------------------------------------------------------------------------
// Detail page
// ---------------------------------------------------------------------------

@Composable
fun DetailScreen(state: AppState, key: String, id: String) {
    val spec = REGISTER_SPECS[key] ?: REGISTER_SPECS["orders"]!!
    val rec = state.repo.find(key, id)
    var moreOpen by remember { mutableStateOf(false) }
    var deleteConfirm by remember { mutableStateOf(false) }
    var rowDetail by remember { mutableStateOf<Map<String, String>?>(null) }
    val context = LocalContext.current

    if (rec == null) {
        Column(Modifier.fillMaxSize().statusBarsPadding().padding(horizontal = Dim.gutter).padding(top = 76.dp)) {
            PageHeading("Record not found", "This demo record is no longer in the list.")
            Spacer(Modifier.height(Dim.space4))
            PrimaryButton("Back", { state.pop() })
        }
        return
    }

    Column(Modifier.fillMaxSize()) {
        Column(
            Modifier.weight(1f).verticalScroll(rememberScrollState()).statusBarsPadding()
                .padding(horizontal = Dim.gutter).padding(top = 76.dp, bottom = Dim.space4),
        ) {
            Row(verticalAlignment = Alignment.Top) {
                Column(Modifier.weight(1f)) {
                    Text(rec.title, fontSize = 24.sp, fontWeight = FontWeight.SemiBold, letterSpacing = (-0.02).sp)
                    if (rec.line2.isNotBlank()) {
                        Spacer(Modifier.height(4.dp))
                        Text(rec.line2, fontSize = 14.sp, color = LocalKataria.current.mutedForeground)
                    }
                }
                if (rec.status.isNotBlank()) StatusBadge(rec.status)
            }
            Spacer(Modifier.height(Dim.space4))

            SurfaceCard {
                Column {
                    DetailLine("Date", fmtDay(rec.date))
                    if (rec.kg != null) DetailLine("Weight", "${fmtKg(rec.kg)} kg")
                    if (rec.line3.isNotBlank()) DetailLine("Status note", rec.line3)
                    if (rec.status.isNotBlank()) DetailLine("Status", rec.status)
                }
            }

            val orderedFields = spec.fields.mapNotNull { f -> rec.fields[f.label]?.let { f.label to it } } +
                rec.fields.entries.filter { (k, _) -> spec.fields.none { it.label == k } }.map { it.key to it.value }
            if (orderedFields.isNotEmpty()) {
                Spacer(Modifier.height(Dim.space4))
                Text("Details", fontSize = 16.sp, fontWeight = FontWeight.SemiBold)
                Spacer(Modifier.height(8.dp))
                SurfaceCard {
                    Column {
                        orderedFields.forEachIndexed { idx, (k, v) ->
                            if (idx > 0) HorizontalDividerSoft()
                            Row(Modifier.fillMaxWidth().padding(vertical = 9.dp)) {
                                Text(k, fontSize = 14.sp, color = LocalKataria.current.mutedForeground, modifier = Modifier.weight(1f))
                                Text(
                                    if (k.contains("date", ignoreCase = true) && v.matches(Regex("\\d{4}-\\d{2}-\\d{2}"))) fmtDay(v) else v,
                                    fontSize = 14.sp, fontWeight = FontWeight.Medium, textAlign = androidx.compose.ui.text.style.TextAlign.End,
                                )
                            }
                        }
                    }
                }
            }

            if (rec.rows.isNotEmpty()) {
                Spacer(Modifier.height(Dim.space4))
                Text(spec.rowLabel ?: "Rows", fontSize = 16.sp, fontWeight = FontWeight.SemiBold)
                Spacer(Modifier.height(8.dp))
                rec.rows.forEach { row ->
                    SurfaceCard(onClick = { rowDetail = row }) {
                        Column {
                            Text(
                                rowSummary(row), fontSize = 15.sp, fontWeight = FontWeight.Medium,
                                maxLines = 2, overflow = TextOverflow.Ellipsis,
                            )
                            row.entries.take(4).forEach { (k, v) ->
                                if (v.isNotBlank()) {
                                    Text("$k: $v", fontSize = 13.sp, color = LocalKataria.current.mutedForeground, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                }
                            }
                        }
                    }
                    Spacer(Modifier.height(10.dp))
                }
            }

            Spacer(Modifier.height(Dim.space3))
            OutlineButton("Change history", { state.push(Nav.History(key, id)) }, Modifier.fillMaxWidth())
        }

        // Pinned bottom action bar (frosted phone bar surface).
        val colors = LocalKataria.current
        Surface(
            color = colors.phoneBar,
            border = androidx.compose.foundation.BorderStroke(1.dp, colors.border),
            modifier = Modifier.fillMaxWidth(),
        ) {
            Row(
                Modifier.navigationBarsPadding().imePadding().padding(horizontal = Dim.gutter, vertical = Dim.space3),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                PrimaryButton(primaryDetailLabel(spec, key), {
                    when (key) {
                        "jobwork" -> state.push(Nav.Form("arrivals", null))
                        "reconciliation" -> state.showToast(recSumForToast(rec))
                        else -> state.push(Nav.Form(key, id))
                    }
                }, Modifier.weight(1f))
                GlassCircleSize(Icons.Filled.MoreHoriz, "More actions", { moreOpen = true })
            }
        }
    }

    if (moreOpen) {
        IslandSheet(onDismiss = { moreOpen = false }, title = "More actions", onConfirm = null) {
            MoreActionRow(Icons.Filled.Edit, "Edit") { moreOpen = false; state.push(Nav.Form(key, id)) }
            MoreActionRow(Icons.Filled.History, "Change history") { moreOpen = false; state.push(Nav.History(key, id)) }
            MoreActionRow(Icons.Filled.Print, "Print") {
                moreOpen = false
                shareText(context, rec.title, recordSummaryText(rec), "Print (demo)")
                state.showToast("Print is a demo action here — pick a print app or save the text.")
            }
            MoreActionRow(Icons.Filled.Chat, "Share on WhatsApp") {
                moreOpen = false
                if (!openWhatsApp(context, recordSummaryText(rec))) {
                    state.showToast("WhatsApp is not installed on this phone (demo fallback).")
                }
            }
            MoreActionRow(Icons.Filled.Share, "Share") {
                moreOpen = false
                shareText(context, rec.title, recordSummaryText(rec), "Share")
            }
            MoreActionRow(Icons.Filled.Delete, "Delete", destructive = true) {
                moreOpen = false
                deleteConfirm = true
            }
        }
    }

    if (deleteConfirm) {
        ConfirmIsland(
            title = "Delete this record?", body = "It will move to the Recycle bin. Demo only — nothing leaves this phone.",
            confirmText = "Delete", destructive = true,
            onDismiss = { deleteConfirm = false },
            onConfirm = {
                deleteConfirm = false
                state.repo.softDelete(key, id)
                state.showToast("Moved to Recycle bin")
                state.pop()
            },
        )
    }

    rowDetail?.let { row ->
        IslandSheet(onDismiss = { rowDetail = null }, title = spec.rowLabel ?: "Row", onConfirm = null) {
            SurfaceCard {
                Column {
                    row.entries.forEachIndexed { idx, (k, v) ->
                        if (idx > 0) HorizontalDividerSoft()
                        Row(Modifier.fillMaxWidth().padding(vertical = 9.dp)) {
                            Text(k, fontSize = 14.sp, color = LocalKataria.current.mutedForeground, modifier = Modifier.weight(1f))
                            Text(v, fontSize = 14.sp, fontWeight = FontWeight.Medium)
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun DetailLine(label: String, value: String) {
    Row(Modifier.fillMaxWidth().padding(vertical = 4.dp)) {
        Text(label, fontSize = 14.sp, color = LocalKataria.current.mutedForeground, modifier = Modifier.weight(1f))
        Text(value, fontSize = 14.sp, fontWeight = FontWeight.Medium)
    }
}

@Composable
private fun MoreActionRow(icon: androidx.compose.ui.graphics.vector.ImageVector, label: String, destructive: Boolean = false, onClick: () -> Unit) {
    val colors = LocalKataria.current
    Row(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).clickable(onClick = onClick).padding(horizontal = 8.dp, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Surface(shape = RoundedCornerShape(10.dp), color = if (destructive) colors.destructive.copy(alpha = 0.12f) else colors.muted) {
            Box(Modifier.size(40.dp), contentAlignment = Alignment.Center) {
                Icon(icon, contentDescription = null, tint = if (destructive) colors.destructive else colors.secondaryForeground, modifier = Modifier.size(20.dp))
            }
        }
        Spacer(Modifier.width(12.dp))
        Text(label, fontSize = 15.sp, color = if (destructive) colors.destructive else MaterialTheme.colorScheme.onSurface, modifier = Modifier.weight(1f))
    }
}

@Composable
fun GlassCircleSize(icon: androidx.compose.ui.graphics.vector.ImageVector, description: String, onClick: () -> Unit) {
    GlassCircle(icon, description, onClick)
}

private fun primaryDetailLabel(spec: RegisterSpec, key: String): String = when (key) {
    "jobwork" -> "Receive"
    "arrivals" -> "Match arrival"
    "reconciliation" -> "View summary"
    "colourprogram" -> "Record delivery"
    "pvc" -> "Edit"
    else -> "Edit"
}

private fun recSumForToast(rec: Rec): String =
    listOf(rec.title, rec.line2, rec.line3, rec.fields["Sent to worker"]?.let { "Sent $it kg" } ?: "", rec.fields["Returned by worker"]?.let { "Returned $it kg" } ?: "")
        .filter { it.isNotBlank() }.joinToString(" · ")

fun rowSummary(row: Map<String, String>): String {
    val preferred = listOf("Lot number", "Color", "Shade name", "Dye / chemical", "Location name", "Original send")
    val first = preferred.firstOrNull { row[it].orEmpty().isNotBlank() }?.let { row[it] }
    val weight = row.entries.firstOrNull { it.key.contains("weight", ignoreCase = true) && it.value.isNotBlank() }
        ?.let { "${it.value} kg" }
    return listOfNotNull(first, weight).joinToString(" · ").ifBlank { row.values.firstOrNull { it.isNotBlank() } ?: "Row" }
}

// ---------------------------------------------------------------------------
// Entry / edit form page
// ---------------------------------------------------------------------------

@Composable
fun FormScreen(state: AppState, key: String, id: String?) {
    val spec = REGISTER_SPECS[key] ?: REGISTER_SPECS["orders"]!!
    val existing = id?.let { state.repo.find(key, it) }
    val colors = LocalKataria.current
    val context = LocalContext.current

    val values: SnapshotStateMap<String, String> = remember(key, id) {
        mutableStateMapOf<String, String>().apply {
            spec.fields.forEach { f ->
                val seed = existing?.fields?.get(f.label)
                put(f.label, seed ?: when (f.type) {
                    FieldType.DATE -> LocalDate.now().toString()
                    FieldType.MONTH -> "2026-12"
                    FieldType.CHOICE -> f.options.firstOrNull() ?: ""
                    else -> ""
                })
            }
        }
    }
    val rows = remember(key, id) { mutableStateListOf<Map<String, String>>().apply { addAll(existing?.rows.orEmpty()) } }
    // Orders: first item is inline (web exception). Keep its draft separately.
    val firstItemDraft: SnapshotStateMap<String, String> = remember(key, id) {
        mutableStateMapOf<String, String>().apply {
            if (key == "orders") {
                val first = existing?.rows?.firstOrNull()
                spec.rowFields.forEach { f -> put(f.label, first?.get(f.label) ?: "") }
            }
        }
    }
    val errors = remember(key, id) { mutableStateMapOf<String, String>() }

    var pickerFor by remember { mutableStateOf<FieldSpec?>(null) }
    var dateFor by remember { mutableStateOf<FieldSpec?>(null) }
    var monthFor by remember { mutableStateOf<FieldSpec?>(null) }
    var scanFor by remember { mutableStateOf<FieldSpec?>(null) }
    var rowSheetOpen by remember { mutableStateOf(false) }
    var editingRowIndex by remember { mutableStateOf<Int?>(null) }
    var rowDraft by remember { mutableStateOf<Map<String, String>>(emptyMap()) }
    var rowPickerFor by remember { mutableStateOf<FieldSpec?>(null) }
    var rowDateFor by remember { mutableStateOf<FieldSpec?>(null) }
    var rowScanFor by remember { mutableStateOf<FieldSpec?>(null) }
    var discardConfirm by remember { mutableStateOf(false) }
    var deleteConfirm by remember { mutableStateOf(false) }

    fun isDirty(): Boolean {
        val seeded = spec.fields.joinToString("|") { f ->
            existing?.fields?.get(f.label) ?: when (f.type) {
                FieldType.DATE -> LocalDate.now().toString()
                FieldType.MONTH -> "2026-12"
                FieldType.CHOICE -> f.options.firstOrNull() ?: ""
                else -> ""
            }
        }
        val current = spec.fields.joinToString("|") { values[it.label] ?: "" }
        return seeded != current || rows.toList() != existing?.rows.orEmpty() ||
            (key == "orders" && firstItemDraft.values.any { it.isNotBlank() } && existing == null)
    }

    BackHandler(enabled = true) {
        if (isDirty()) discardConfirm = true else state.pop()
    }

    fun openPickerFor(f: FieldSpec) {
        when (f.type) {
            FieldType.DATE -> dateFor = f
            FieldType.MONTH -> monthFor = f
            else -> pickerFor = f
        }
    }

    fun validateField(f: FieldSpec, v: String): String? {
        if (f.requiredMsg != null && v.isBlank()) return f.requiredMsg
        if (v.isBlank()) return null
        return when (f.type) {
            FieldType.WEIGHT -> {
                val d = v.replace(",", "").toDoubleOrNull()
                if (d == null || d <= 0) (f.requiredMsg ?: "Enter a valid weight above zero.") else null
            }
            FieldType.NUMBER -> {
                if (v.toIntOrNull() == null) "Enter a whole number." else null
            }
            else -> null
        }
    }

    fun validateAll(): Boolean {
        errors.clear()
        var ok = true
        spec.fields.forEach { f ->
            val err = validateField(f, values[f.label] ?: "")
            if (err != null) { errors[f.label] = err; ok = false }
        }
        if (key == "orders") {
            spec.rowFields.forEach { f ->
                val err = validateField(f, firstItemDraft[f.label] ?: "")
                if (err != null) { errors["item1:${f.label}"] = err; ok = false }
            }
        }
        return ok
    }

    fun save() {
        if (!validateAll()) {
            state.showToast("Please fix the highlighted fields.")
            return
        }
        val finalRows: List<Map<String, String>> = if (key == "orders") {
            val first = spec.rowFields.associate { it.label to (firstItemDraft[it.label] ?: "") }
            listOf(first) + rows.toList()
        } else rows.toList()

        val title = buildTitle(spec, values, finalRows, existing)
        val kgValue = firstWeightKg(spec, values) ?: finalRows.sumOf { row ->
            row.entries.firstOrNull { it.key.contains("Net weight", ignoreCase = true) || it.key.contains("Target weight", ignoreCase = true) }
                ?.value?.replace(",", "")?.toDoubleOrNull() ?: 0.0
        }.takeIf { it > 0 }
        val dateValue = values.entries.firstOrNull { it.key.contains("date", ignoreCase = true) }?.value
            ?.let { runCatching { LocalDate.parse(it) }.getOrNull() } ?: LocalDate.now()
        val section = buildSection(key, values, existing)
        val line2 = buildLine2(spec, values, finalRows)
        val line3 = buildLine3(key, values, finalRows)

        val rec = Rec(
            id = existing?.id ?: "demo-${System.currentTimeMillis()}",
            register = key,
            title = title,
            line2 = line2,
            line3 = line3,
            status = section,
            kg = kgValue,
            date = dateValue,
            section = section,
            fields = values.toMap(),
            rows = finalRows,
        )
        state.repo.upsert(rec)
        state.showToast(existing?.let { "Saved (demo)" } ?: "Added (demo)")
        state.pop()
    }

    Column(Modifier.fillMaxSize()) {
        Column(
            Modifier.weight(1f).verticalScroll(rememberScrollState()).statusBarsPadding()
                .padding(horizontal = Dim.gutter).padding(top = 76.dp, bottom = Dim.space4),
        ) {
            PageHeading(
                title = when {
                    existing != null && key == "arrivals" -> "Update worker arrival"
                    existing != null -> "Edit"
                    key == "arrivals" -> "Receive yarn"
                    key == "jobwork" && existing == null -> "Send to job worker"
                    else -> spec.addLabel
                },
                description = spec.description,
            )
            Spacer(Modifier.height(Dim.space4))

            spec.fields.forEach { f ->
                FormFieldControl(
                    spec = f,
                    value = values[f.label] ?: "",
                    error = errors[f.label],
                    onChange = { values[f.label] = it; errors.remove(f.label) },
                    onOpenPicker = { openPickerFor(f) },
                    onScanWeight = { scanFor = f },
                )
                Spacer(Modifier.height(Dim.space3))
            }

            if (key == "orders") {
                Text("Items", fontSize = 16.sp, fontWeight = FontWeight.SemiBold)
                Spacer(Modifier.height(8.dp))
                SurfaceCard {
                    Column {
                        Text("Item 1", fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = colors.mutedForeground)
                        Spacer(Modifier.height(Dim.space3))
                        spec.rowFields.forEach { f ->
                            FormFieldControl(
                                spec = f,
                                value = firstItemDraft[f.label] ?: "",
                                error = errors["item1:${f.label}"],
                                onChange = { firstItemDraft[f.label] = it; errors.remove("item1:${f.label}") },
                                onOpenPicker = { pickerFor = f },
                                onScanWeight = { scanFor = f },
                            )
                            Spacer(Modifier.height(Dim.space3))
                        }
                    }
                }
                Spacer(Modifier.height(Dim.space3))
            }

            if (spec.rowLabel != null && spec.rowFields.isNotEmpty()) {
                Text(spec.rowLabel, fontSize = 16.sp, fontWeight = FontWeight.SemiBold)
                Spacer(Modifier.height(8.dp))
                val displayRows = if (key == "orders") rows.toList() else rows.toList()
                if (displayRows.isEmpty() && key != "orders") {
                    Text("No rows yet. Add the first one below.", fontSize = 14.sp, color = colors.mutedForeground)
                    Spacer(Modifier.height(8.dp))
                }
                displayRows.forEachIndexed { idx, row ->
                    SurfaceCard(onClick = {
                        editingRowIndex = idx
                        rowDraft = row
                        rowSheetOpen = true
                    }) {
                        Column {
                            Text(rowSummary(row), fontSize = 15.sp, fontWeight = FontWeight.Medium, maxLines = 2, overflow = TextOverflow.Ellipsis)
                            row.entries.take(4).forEach { (k, v) ->
                                if (v.isNotBlank()) Text("$k: $v", fontSize = 13.sp, color = colors.mutedForeground, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            }
                        }
                    }
                    Spacer(Modifier.height(10.dp))
                }
                OutlineButton("Add row", {
                    editingRowIndex = null
                    rowDraft = spec.rowFields.associate { it.label to "" }
                    rowSheetOpen = true
                }, Modifier.fillMaxWidth())
                Spacer(Modifier.height(8.dp))
                Text("Tap a row to edit it. The tick in the sheet saves the row to this form.", fontSize = 12.sp, color = colors.mutedForeground)
            }
            Spacer(Modifier.height(Dim.space3))
        }

        // Pinned save bar: stays above the soft keyboard.
        Surface(color = colors.phoneBar, border = androidx.compose.foundation.BorderStroke(1.dp, colors.border), modifier = Modifier.fillMaxWidth()) {
            Row(
                Modifier.navigationBarsPadding().imePadding().padding(horizontal = Dim.gutter, vertical = Dim.space3),
                horizontalArrangement = Arrangement.spacedBy(10.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                if (existing != null) {
                    OutlineButton("Delete", { deleteConfirm = true }, destructive = true)
                }
                PrimaryButton(if (key == "recipes") "Save recipe" else "Save", { save() }, Modifier.weight(1f))
            }
        }
    }

    // --- Pickers / date / month for main fields ---
    pickerFor?.let { f ->
        val options = pickerOptionsFor(state, f, key)
        ChoiceIsland(
            title = f.label,
            options = options,
            selected = values[f.label] ?: "",
            onDismiss = { pickerFor = null },
            onPick = { values[f.label] = it; errors.remove(f.label); pickerFor = null },
        )
    }
    dateFor?.let { f ->
        val initial = runCatching { LocalDate.parse(values[f.label]) }.getOrElse { LocalDate.now() }
        CalendarSheet(initial = initial, onDismiss = { dateFor = null }) { picked ->
            values[f.label] = picked.toString(); errors.remove(f.label); dateFor = null
        }
    }
    monthFor?.let { f ->
        MonthSheet(initialYm = (values[f.label] ?: "").ifBlank { "2026-12" }, onDismiss = { monthFor = null }) { picked ->
            values[f.label] = picked; monthFor = null
        }
    }
    scanFor?.let { f ->
        ScanWeightSheet(fieldLabel = f.label, onDismiss = { scanFor = null }) { kgText ->
            // Orders inline first item writes into its draft.
            if (key == "orders" && spec.rowFields.any { it.label == f.label } && pickerFor == null && values[f.label] == null) {
                firstItemDraft[f.label] = kgText
            } else if (spec.fields.any { it.label == f.label }) {
                values[f.label] = kgText; errors.remove(f.label)
            } else {
                firstItemDraft[f.label] = kgText
            }
            scanFor = null
            state.showToast("Demo weight: $kgText kg")
        }
    }

    // --- Row bottom sheet ---
    if (rowSheetOpen) {
        RowSheetDialog(
            title = if (editingRowIndex != null) "Edit row" else "Add row",
            fields = spec.rowFields,
            draft = rowDraft,
            onDraftChange = { rowDraft = it },
            onDismiss = { rowSheetOpen = false },
            onCommit = {
                var ok = true
                val errs = mutableMapOf<String, String>()
                spec.rowFields.forEach { f ->
                    val err = validateField(f, rowDraft[f.label] ?: "")
                    if (err != null) { errs[f.label] = err; ok = false }
                }
                if (!ok) {
                    state.showToast(errs.values.first())
                } else {
                    val idx = editingRowIndex
                    if (idx != null && idx in rows.indices) rows[idx] = rowDraft else rows.add(rowDraft)
                    rowSheetOpen = false
                }
            },
            onRemove = if (editingRowIndex != null) {
                {
                    editingRowIndex?.let { if (it in rows.indices) rows.removeAt(it) }
                    rowSheetOpen = false
                    state.showToast("Row removed from this form")
                }
            } else null,
            pickerFor = rowPickerFor,
            onOpenPicker = { rowPickerFor = it },
            onPick = { f, v -> rowDraft = rowDraft + (f.label to v); rowPickerFor = null },
            onDismissPicker = { rowPickerFor = null },
            onOpenDate = { rowDateFor = it },
            dateFor = rowDateFor,
            onPickDate = { f, d -> rowDraft = rowDraft + (f.label to d.toString()); rowDateFor = null },
            onDismissDate = { rowDateFor = null },
            onScan = { rowScanFor = it },
            scanFor = rowScanFor,
            onScanResult = { f, kgText -> rowDraft = rowDraft + (f.label to kgText); rowScanFor = null },
        )
    }

    if (discardConfirm) {
        ConfirmIsland(
            title = "Discard changes?", body = "This demo form has unsaved changes. Going back will discard them.",
            confirmText = "Discard", destructive = true,
            onDismiss = { discardConfirm = false },
            onConfirm = { discardConfirm = false; state.pop() },
        )
    }
    if (deleteConfirm && existing != null) {
        ConfirmIsland(
            title = "Delete this record?", body = "It will move to the Recycle bin.",
            confirmText = "Delete", destructive = true,
            onDismiss = { deleteConfirm = false },
            onConfirm = {
                deleteConfirm = false
                state.repo.softDelete(key, existing.id)
                state.showToast("Moved to Recycle bin")
                // Pop form and (if present) its detail page.
                state.pop()
                if ((state.top as? Nav.Detail)?.id == existing.id) state.pop()
            },
        )
    }
}

@Composable
private fun RowSheetDialog(
    title: String,
    fields: List<FieldSpec>,
    draft: Map<String, String>,
    onDraftChange: (Map<String, String>) -> Unit,
    onDismiss: () -> Unit,
    onCommit: () -> Unit,
    onRemove: (() -> Unit)?,
    pickerFor: FieldSpec?,
    onOpenPicker: (FieldSpec) -> Unit,
    onPick: (FieldSpec, String) -> Unit,
    onDismissPicker: () -> Unit,
    onOpenDate: (FieldSpec) -> Unit,
    dateFor: FieldSpec?,
    onPickDate: (FieldSpec, LocalDate) -> Unit,
    onDismissDate: () -> Unit,
    onScan: (FieldSpec) -> Unit,
    scanFor: FieldSpec?,
    onScanResult: (FieldSpec, String) -> Unit,
) {
    // Nested choice/date/scan morph inside the same island on web; here they
    // stack as their own sheets above it (simplification noted in report).
    if (pickerFor != null) {
        ChoiceIsland(
            title = pickerFor.label,
            options = pickerOptionsForRow(pickerFor),
            selected = draft[pickerFor.label] ?: "",
            onDismiss = onDismissPicker,
            onPick = { onPick(pickerFor, it) },
        )
    }
    if (dateFor != null) {
        val initial = runCatching { LocalDate.parse(draft[dateFor.label]) }.getOrElse { LocalDate.now() }
        CalendarSheet(initial = initial, onDismiss = onDismissDate) { onPickDate(dateFor, it) }
    }
    if (scanFor != null) {
        ScanWeightSheet(fieldLabel = scanFor.label, onDismiss = { onScanResult(scanFor, draft[scanFor.label] ?: "") }) { kg ->
            onScanResult(scanFor, kg)
        }
    }
    IslandSheet(onDismiss = onDismiss, title = title, onConfirm = onCommit, confirmLabel = "Save row") {
        fields.forEach { f ->
            FormFieldControl(
                spec = f,
                value = draft[f.label] ?: "",
                error = null,
                onChange = { onDraftChange(draft + (f.label to it)) },
                onOpenPicker = { picked ->
                    when (picked.type) {
                        FieldType.DATE -> onOpenDate(picked)
                        else -> onOpenPicker(picked)
                    }
                },
                onScanWeight = { onScan(f) },
            )
            Spacer(Modifier.height(Dim.space3))
        }
        if (onRemove != null) {
            OutlineButton("Remove row", onRemove, Modifier.fillMaxWidth(), destructive = true)
        }
    }
}

@Composable
fun ScanWeightSheet(fieldLabel: String, onDismiss: () -> Unit, onResult: (String) -> Unit) {
    val demoKg = remember(fieldLabel) {
        val base = 40 + (kotlin.math.abs(fieldLabel.hashCode()) % 220)
        val tenths = kotlin.math.abs(fieldLabel.hashCode()) % 10
        "$base.$tenths"
    }
    IslandSheet(onDismiss = onDismiss, title = "Scan weight", onConfirm = null) {
        Box(
            Modifier.fillMaxWidth().height(220.dp).clip(RoundedCornerShape(Dim.radiusSurface)).background(Color(0xFF101115)),
            contentAlignment = Alignment.Center,
        ) {
            Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = Modifier.padding(Dim.space4)) {
                Icon(Icons.Filled.QrCodeScanner, contentDescription = null, tint = Color.White.copy(alpha = 0.8f), modifier = Modifier.size(52.dp))
                Spacer(Modifier.height(10.dp))
                Text("Demo scale camera", color = Color.White, fontWeight = FontWeight.SemiBold)
                Text("Point at the weighing scale display. This demo fills a fixed reading.", color = Color(0xFFB9BDCB), fontSize = 13.sp, textAlign = androidx.compose.ui.text.style.TextAlign.Center)
            }
        }
        Spacer(Modifier.height(Dim.space4))
        Row(verticalAlignment = Alignment.CenterVertically) {
            Icon(Icons.Filled.Scale, contentDescription = null, tint = MaterialTheme.colorScheme.primary)
            Spacer(Modifier.width(8.dp))
            Text("Demo reading: $demoKg kg", fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
        }
        Spacer(Modifier.height(Dim.space4))
        PrimaryButton("Use demo weight ($demoKg kg)", { onResult(demoKg) }, Modifier.fillMaxWidth())
        Spacer(Modifier.height(8.dp))
        OutlineButton("Cancel", onDismiss, Modifier.fillMaxWidth())
    }
}

private fun pickerOptionsFor(state: AppState, f: FieldSpec, registerKey: String): List<String> {
    // Arrival portions pick an original send from live job-work demo titles.
    if (f.label == "Original send") {
        return state.repo.records("jobwork").take(40).map { "${it.title} · ${it.line2}" }
    }
    return f.options
}

private fun pickerOptionsForRow(f: FieldSpec): List<String> = f.options

private fun firstWeightKg(spec: RegisterSpec, values: Map<String, String>): Double? {
    val weightField = spec.fields.firstOrNull { it.type == FieldType.WEIGHT && (values[it.label] ?: "").isNotBlank() }
        ?: spec.fields.firstOrNull { it.label.contains("Net", ignoreCase = true) }
    return weightField?.let { values[it.label]?.replace(",", "")?.toDoubleOrNull() }
}

private fun buildTitle(spec: RegisterSpec, values: Map<String, String>, rows: List<Map<String, String>>, existing: Rec?): String {
    val pick = { label: String -> values[label]?.takeIf { it.isNotBlank() } }
    return when (spec.key) {
        "orders" -> {
            val party = pick("Party") ?: "Order"
            val color = rows.firstOrNull()?.get("Color")?.takeIf { it.isNotBlank() }
            if (color != null) "$party — $color" else party
        }
        "recipes", "masters-color" -> pick("Shade name") ?: pick("Color book shade") ?: "Shade"
        "masters-company" -> pick("Company name") ?: "Company"
        "masters-party", "masters-quality", "masters-tare" -> pick("Name") ?: spec.title
        "pvc" -> pick("Supplier") ?: "PVC tubes"
        "reconciliation" -> pick("Worker") ?: "Reconciliation"
        else -> spec.fields.firstOrNull { it.type == FieldType.PICKER || it.type == FieldType.TEXT }
            ?.let { values[it.label]?.takeIf { v -> v.isNotBlank() } } ?: existing?.title ?: spec.title
    }
}

private fun buildSection(key: String, values: Map<String, String>, existing: Rec?): String = when (key) {
    "orders" -> existing?.section?.takeIf { it.isNotBlank() } ?: "Open"
    "raw" -> existing?.section?.takeIf { it.isNotBlank() } ?: "Available"
    "jobwork" -> "Open"
    "arrivals" -> existing?.section?.takeIf { it != "Matched" } ?: "Needs matching"
    "challans" -> values["Challan type"]?.takeIf { it.isNotBlank() } ?: "Delivery"
    "recipes" -> if (values["Dark color"] == "Dark") "Dark shades" else "Standard shades"
    "colourprogram" -> when {
        (values["Delivered weight (kg)"]?.toDoubleOrNull() ?: 0.0) > 0 -> "Delivered"
        else -> "Pending"
    }
    "pvc" -> values["Type"]?.takeIf { it.isNotBlank() } ?: "Inward"
    "masters-party" -> values["Type"]?.takeIf { it.isNotBlank() } ?: "Supplier"
    "masters-color" -> if (values["Dark color"] == "Dark") "Dark shades" else "Standard shades"
    else -> existing?.section ?: ""
}

private fun buildLine2(spec: RegisterSpec, values: Map<String, String>, rows: List<Map<String, String>>): String {
    val parts = mutableListOf<String>()
    values["Lot number"]?.takeIf { it.isNotBlank() }?.let { parts.add("Lot $it") }
    values["Denier / quality"]?.takeIf { it.isNotBlank() }?.let { parts.add(it) }
    values["Shade code"]?.takeIf { it.isNotBlank() }?.let { parts.add("Shade code $it") }
    values["Worker challan no"]?.takeIf { it.isNotBlank() }?.let { parts.add("Challan $it") }
    values["Challan type"]?.takeIf { it.isNotBlank() }?.let { parts.add(it) }
    values["Type"]?.takeIf { it.isNotBlank() && spec.key.startsWith("masters").not() }?.let { parts.add(it) }
    values["Tube size"]?.takeIf { it.isNotBlank() }?.let { parts.add(it) }
    values["Planned color"]?.takeIf { it.isNotBlank() }?.let { parts.add("$it planned") }
    if (parts.isEmpty()) rows.firstOrNull()?.entries?.firstOrNull { it.value.isNotBlank() }?.let { parts.add(it.value) }
    return parts.joinToString(" · ")
}

private fun buildLine3(key: String, values: Map<String, String>, rows: List<Map<String, String>>): String {
    val dateText = values.entries.firstOrNull { it.key.contains("date", ignoreCase = true) }?.value
        ?.let { runCatching { fmtDay(LocalDate.parse(it)) }.getOrNull() }
    val prefix = when (key) {
        "raw" -> "Receipt"
        "arrivals" -> "Arrival"
        "packing" -> "Packing"
        "challans" -> "Challan"
        "jobwork" -> "Send"
        "pvc" -> "Entry"
        "colourprogram" -> "Planned"
        "orders" -> values["Due / Delivery date"]?.let { runCatching { "Due " + fmtDay(LocalDate.parse(it)) }.getOrNull() }
        else -> null
    }
    val boxCount = if (key == "packing" && rows.isNotEmpty()) "${rows.size} boxes" else null
    val recipeNote = if (key == "recipes") "Recipe saved from this form" else null
    return listOfNotNull(
        if (key == "orders") prefix else if (dateText != null && prefix != null) "$prefix $dateText" else dateText,
        boxCount, recipeNote,
    ).joinToString(" · ")
}

// ---------------------------------------------------------------------------
// Change history page (demo timeline)
// ---------------------------------------------------------------------------

@Composable
fun HistoryScreen(state: AppState, key: String, id: String) {
    val rec = state.repo.find(key, id)
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).statusBarsPadding()
            .padding(horizontal = Dim.gutter).padding(top = 76.dp, bottom = 110.dp),
    ) {
        PageHeading("Change history", rec?.title ?: "Record")
        Spacer(Modifier.height(Dim.space4))
        if (rec == null) {
            EmptyState("Record not found", "This demo record is no longer in the list.")
            return@Column
        }
        val events = listOf(
            Triple("Created", fmtDay(rec.date), "Rohit Kataria created this demo record."),
            Triple("Updated", fmtDay(rec.date.plusDays(2)), "Status set to ${rec.status.ifBlank { "—" }}."),
            Triple("Updated", fmtDay(rec.date.plusDays(5)), "Weights and notes edited from the form."),
        )
        events.forEach { (title, whenText, body) ->
            SurfaceCard {
                Column {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Surface(shape = CircleShape, color = LocalKataria.current.muted, modifier = Modifier.size(40.dp)) {
                            Box(contentAlignment = Alignment.Center) {
                                Icon(Icons.Filled.History, contentDescription = null, tint = LocalKataria.current.secondaryForeground, modifier = Modifier.size(20.dp))
                            }
                        }
                        Spacer(Modifier.width(12.dp))
                        Column(Modifier.weight(1f)) {
                            Text(title, fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
                            Text(whenText, fontSize = 13.sp, color = LocalKataria.current.mutedForeground)
                        }
                    }
                    Spacer(Modifier.height(8.dp))
                    Text(body, fontSize = 14.sp, color = LocalKataria.current.secondaryForeground)
                }
            }
            Spacer(Modifier.height(10.dp))
        }
        Text("Demo history — the real app shows before-and-after field changes.", fontSize = 13.sp, color = LocalKataria.current.mutedForeground)
        Spacer(Modifier.height(Dim.space4))
        OutlineButton("Back", { state.pop() }, Modifier.fillMaxWidth())
    }
}

// Keep unused-form imports referenced for the demo icon set.
@Suppress("unused")
private val formIcons = listOf(Icons.Filled.DateRange, Icons.Filled.Close, Icons.Filled.Edit)

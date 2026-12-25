package com.katariasyntex.bizapp.threads.feature.home

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.katariasyntex.bizapp.threads.core.designsystem.CountPill
import com.katariasyntex.bizapp.threads.core.designsystem.EmptyState
import com.katariasyntex.bizapp.threads.core.designsystem.ErrorState
import com.katariasyntex.bizapp.threads.core.designsystem.LocalThreadsColors
import com.katariasyntex.bizapp.threads.core.designsystem.ScreenNotice
import com.katariasyntex.bizapp.threads.core.designsystem.SectionHeading
import com.katariasyntex.bizapp.threads.core.designsystem.SegmentedControl
import com.katariasyntex.bizapp.threads.core.designsystem.SkeletonList
import com.katariasyntex.bizapp.threads.core.designsystem.StatusBadge
import com.katariasyntex.bizapp.threads.core.designsystem.ThreadsCard
import com.katariasyntex.bizapp.threads.core.designsystem.ThreadsIcons
import com.katariasyntex.bizapp.threads.core.designsystem.ThreadsPullRefresh
import com.katariasyntex.bizapp.threads.core.designsystem.ThreadsTextField
import com.katariasyntex.bizapp.threads.core.designsystem.Tone
import com.katariasyntex.bizapp.threads.core.network.ChallanRecordDto
import com.katariasyntex.bizapp.threads.core.network.JobWorkSendRecordDto
import com.katariasyntex.bizapp.threads.core.network.OrderRecordDto
import com.katariasyntex.bizapp.threads.core.network.OverviewResponse
import com.katariasyntex.bizapp.threads.core.network.OverviewSummaryDto
import com.katariasyntex.bizapp.threads.core.util.Formats
import com.katariasyntex.bizapp.threads.feature.orders.OrderStatusSheet

sealed interface ProcessRow {
    val id: String

    data class Order(val order: OrderRecordDto) : ProcessRow {
        override val id: String get() = "order:${order.id}"
    }

    data class JobWork(val record: JobWorkSendRecordDto) : ProcessRow {
        override val id: String get() = "job_work:${record.id}"
    }

    data class Challan(val record: ChallanRecordDto) : ProcessRow {
        override val id: String get() = "challan:${record.id}"
    }
}

private fun orderStatusTone(status: String): Tone = when (status) {
    "open" -> Tone.Primary
    "in_progress" -> Tone.Warning
    "completed" -> Tone.Success
    else -> Tone.Secondary
}

private fun ProcessRow.searchText(): String = when (this) {
    is ProcessRow.Order -> listOf(
        Formats.formatOrderNumber(order.number),
        order.partyName,
        order.notes.orEmpty(),
        order.lines.joinToString(" ") { listOf(it.denier, it.colorName.orEmpty(), it.notes.orEmpty()).joinToString(" ") },
    ).joinToString(" ").lowercase()
    is ProcessRow.JobWork -> listOf(
        record.sendNo,
        record.jobWorkerName,
        record.orderNo.orEmpty(),
        record.remarks.orEmpty(),
    ).joinToString(" ").lowercase()
    is ProcessRow.Challan -> listOf(
        record.challanNo,
        record.partyName,
        record.orderNo.orEmpty(),
        record.remarks.orEmpty(),
    ).joinToString(" ").lowercase()
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun HomeScreen(
    companyId: String?,
    online: Boolean,
    onOpenOrder: (String) -> Unit,
    onOpenOrders: () -> Unit,
    onOpenMasters: () -> Unit,
    onAddCompany: () -> Unit,
    onOpenComingSoon: (String) -> Unit,
    viewModel: HomeViewModel = hiltViewModel(),
) {
    val colors = LocalThreadsColors.current
    val state by viewModel.state.collectAsStateWithLifecycle()
    val wide = LocalConfiguration.current.screenWidthDp >= 600
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)

    LaunchedEffect(companyId) { viewModel.load(companyId) }
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { viewModel.onResume(companyId) }
    LaunchedEffect(online) { if (online) viewModel.onBackOnline(companyId) }

    if (companyId == null) {
        if (state.loading) {
            SkeletonList(modifier = Modifier.padding(16.dp))
        } else {
            EmptyState(
                icon = ThreadsIcons.Domain,
                title = "Add a company first",
                description = "Orders and challans belong to a company.",
                actionLabel = "Add company",
                onAction = onAddCompany,
                modifier = Modifier.fillMaxSize(),
            )
        }
        return
    }

    val overview = state.overview
    val orders = remember(overview) {
        overview?.orders?.items.orEmpty().filter { it.status == "open" || it.status == "in_progress" }
    }
    val jobWork = remember(overview) { overview?.jobWork?.records.orEmpty() }
    val challans = remember(overview) { overview?.challans?.records.orEmpty() }
    val allRows = remember(orders, jobWork, challans) {
        buildList {
            orders.forEach { add(ProcessRow.Order(it)) }
            jobWork.forEach { add(ProcessRow.JobWork(it)) }
            challans.forEach { add(ProcessRow.Challan(it)) }
        }
    }
    val term = state.search.trim().lowercase()
    val filtered = remember(allRows, term) {
        if (term.isEmpty()) allRows else allRows.filter { it.searchText().contains(term) }
    }
    val sectionRows = remember(filtered, state.section) {
        when (state.section) {
            "orders" -> filtered.filterIsInstance<ProcessRow.Order>()
            "job_work" -> filtered.filterIsInstance<ProcessRow.JobWork>()
            "challans" -> filtered.filterIsInstance<ProcessRow.Challan>()
            else -> filtered
        }
    }
    val ordersCount = overview?.summary?.ordersCount ?: orders.size
    val jobWorkCount = overview?.summary?.jobWorkCount ?: jobWork.size
    val challansCount = overview?.summary?.challansCount ?: challans.size
    val totalCount = ordersCount + jobWorkCount + challansCount

    ThreadsPullRefresh(
        refreshing = state.refreshing,
        onRefresh = { viewModel.refresh(companyId) },
        modifier = Modifier.fillMaxSize(),
    ) {
        LazyColumn(
            modifier = Modifier.fillMaxSize(),
            contentPadding = PaddingValues(16.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            if (state.error != null && overview != null) {
                item(key = "error") {
                    ScreenNotice(
                        text = state.error ?: "",
                        actionLabel = "Try again",
                        onAction = { viewModel.refresh(companyId) },
                    )
                }
            }
            if (overview != null) {
                item(key = "summary") { SummaryStrip(overview.summary) }
            }
            item(key = "heading") {
                SectionHeading(
                    title = "Needs action",
                    count = if (overview != null) Formats.fmtInt(totalCount) else null,
                )
            }
            item(key = "search") {
                ThreadsTextField(
                    value = state.search,
                    onValueChange = { viewModel.onSearchChange(companyId, it) },
                    label = "Search overview",
                    leadingIcon = {
                        Icon(ThreadsIcons.Search, contentDescription = null, tint = colors.mutedForeground, modifier = Modifier.size(18.dp))
                    },
                    trailingIcon = if (state.search.isNotEmpty()) {
                        {
                            IconButton(onClick = { viewModel.onSearchChange(companyId, "") }) {
                                Icon(ThreadsIcons.Close, contentDescription = "Clear search", tint = colors.mutedForeground, modifier = Modifier.size(18.dp))
                            }
                        }
                    } else {
                        null
                    },
                )
            }
            if (overview != null) {
                if (wide) {
                    item(key = "view") {
                        SegmentedControl(
                            options = listOf("List", "Board"),
                            selectedIndex = if (state.view == HomeView.Board) 1 else 0,
                            onSelect = { index -> viewModel.setView(if (index == 1) HomeView.Board else HomeView.List) },
                        )
                    }
                } else {
                    item(key = "sections") {
                        Row(
                            modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            val sections = listOf(
                                Triple("all", "All", totalCount),
                                Triple("orders", "Active orders", ordersCount),
                                Triple("job_work", "With job workers", jobWorkCount),
                                Triple("challans", "Challans", challansCount),
                            )
                            sections.forEach { (key, label, count) ->
                                val selected = state.section == key
                                FilterChip(
                                    selected = selected,
                                    onClick = { viewModel.setSection(key) },
                                    label = { Text("$label (${Formats.fmtInt(count)})", style = MaterialTheme.typography.labelMedium) },
                                    leadingIcon = if (selected) {
                                        { Icon(ThreadsIcons.Check, contentDescription = null, modifier = Modifier.size(16.dp)) }
                                    } else {
                                        null
                                    },
                                    colors = FilterChipDefaults.filterChipColors(
                                        containerColor = colors.card,
                                        labelColor = colors.foreground,
                                        selectedContainerColor = colors.primary,
                                        selectedLabelColor = colors.onPrimary,
                                        selectedLeadingIconColor = colors.onPrimary,
                                    ),
                                )
                            }
                        }
                    }
                }
            }
            when {
                state.loading && overview == null -> item(key = "loading") { SkeletonList() }
                state.error != null && overview == null -> item(key = "error-full") {
                    ErrorState(message = state.error ?: "", onRetry = { viewModel.refresh(companyId) })
                }
                overview != null -> {
                    val searching = term.isNotEmpty()
                    if (sectionRows.isEmpty()) {
                        item(key = "empty") {
                            EmptyState(
                                icon = if (searching) ThreadsIcons.SearchOff else ThreadsIcons.CheckCircle,
                                title = when {
                                    searching -> "No matches"
                                    state.section == "all" -> "All caught up"
                                    else -> "Nothing in this section"
                                },
                                description = when {
                                    searching -> "Clear the search to see every record."
                                    state.section == "all" -> "No pending orders, job work or challans right now."
                                    else -> null
                                },
                                actionLabel = if (searching) "Clear search" else null,
                                onAction = if (searching) {
                                    { viewModel.onSearchChange(companyId, "") }
                                } else {
                                    null
                                },
                            )
                        }
                    } else if (wide && state.view == HomeView.Board) {
                        item(key = "board") {
                            ProcessBoard(
                                orders = sectionRows.filterIsInstance<ProcessRow.Order>(),
                                jobWork = sectionRows.filterIsInstance<ProcessRow.JobWork>(),
                                challans = sectionRows.filterIsInstance<ProcessRow.Challan>(),
                                onOpenOrder = onOpenOrder,
                                onOpenComingSoon = onOpenComingSoon,
                                onChangeStatus = viewModel::openStatusSheet,
                            )
                        }
                    } else {
                        items(sectionRows, key = { it.id }) { row ->
                            ProcessCard(
                                row = row,
                                onOpenOrder = onOpenOrder,
                                onOpenComingSoon = onOpenComingSoon,
                                onChangeStatus = viewModel::openStatusSheet,
                            )
                        }
                    }
                }
            }
            item(key = "spacer") { Spacer(Modifier.heightIn(min = 8.dp)) }
        }
    }

    val statusOrder = state.statusOrder
    if (statusOrder != null) {
        ModalBottomSheet(
            onDismissRequest = viewModel::closeStatusSheet,
            sheetState = sheetState,
            containerColor = colors.card,
        ) {
            OrderStatusSheet(
                order = statusOrder,
                saving = state.statusSaving,
                error = state.statusError,
                conflict = state.statusConflict,
                onDismiss = viewModel::closeStatusSheet,
                onSubmit = { status, reason, cancelScope ->
                    viewModel.submitStatus(companyId, status, reason, cancelScope)
                },
                onReload = { viewModel.reloadStatusOrder(companyId) },
            )
        }
    }
}

@Composable
private fun SummaryStrip(summary: OverviewSummaryDto) {
    Row(
        modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        summary.ordersCount?.let { count ->
            MetricCard(
                label = "Active orders",
                value = Formats.fmtInt(count),
                detail = null,
                modifier = Modifier.width(150.dp),
            )
        }
        summary.jobWorkCount?.let { count ->
            MetricCard(
                label = "With job workers",
                value = Formats.fmtInt(count),
                detail = summary.jobWorkPendingKg?.let { "${Formats.fmtKg(it)} kg pending" },
                modifier = Modifier.width(170.dp),
            )
        }
        summary.challansCount?.let { count ->
            MetricCard(
                label = "Challans",
                value = Formats.fmtInt(count),
                detail = summary.challansNetKg?.let { "${Formats.fmtKg(it)} kg on challans" },
                modifier = Modifier.width(170.dp),
            )
        }
    }
}

@Composable
private fun MetricCard(label: String, value: String, detail: String?, modifier: Modifier = Modifier) {
    val colors = LocalThreadsColors.current
    ThreadsCard(modifier = modifier, contentPadding = PaddingValues(14.dp)) {
        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(label, style = MaterialTheme.typography.labelMedium, color = colors.mutedForeground)
            Text(value, style = MaterialTheme.typography.headlineSmall, color = colors.foreground)
            if (detail != null) {
                Text(detail, style = MaterialTheme.typography.labelSmall, color = colors.mutedForeground)
            }
        }
    }
}

@Composable
private fun ProcessCard(
    row: ProcessRow,
    onOpenOrder: (String) -> Unit,
    onOpenComingSoon: (String) -> Unit,
    onChangeStatus: (OrderRecordDto) -> Unit,
    modifier: Modifier = Modifier,
) {
    val colors = LocalThreadsColors.current
    when (row) {
        is ProcessRow.Order -> {
            val order = row.order
            val today = remember { Formats.todayIso() }
            val overdue = order.dueDate != null && order.dueDate < today &&
                (order.status == "open" || order.status == "in_progress")
            val completed = order.lines.count { it.status == "completed" }
            ThreadsCard(
                modifier = modifier.fillMaxWidth(),
                onClick = { onOpenOrder(order.id) },
                contentPadding = PaddingValues(14.dp),
            ) {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        Text(
                            order.partyName,
                            style = MaterialTheme.typography.titleMedium,
                            color = colors.foreground,
                            modifier = Modifier.weight(1f),
                        )
                        StatusBadge(Formats.orderStatusLabel(order.status), orderStatusTone(order.status))
                    }
                    Text(
                        "${Formats.formatOrderNumber(order.number)} · ${Formats.fmtDay(order.date)} · " +
                            (order.dueDate?.let { "Due ${Formats.fmtDay(it)}" } ?: "No due date"),
                        style = MaterialTheme.typography.bodySmall,
                        color = colors.mutedForeground,
                    )
                    Text(
                        Formats.orderLineSummary(order),
                        style = MaterialTheme.typography.bodyMedium,
                        color = colors.foreground,
                    )
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        if (order.lines.size > 1) {
                            StatusBadge("$completed of ${order.lines.size} done", Tone.Secondary)
                        }
                        if (overdue) StatusBadge("Overdue", Tone.Destructive)
                        Spacer(Modifier.weight(1f))
                        TextButton(onClick = { onChangeStatus(order) }) {
                            Icon(ThreadsIcons.SwapVert, contentDescription = null, modifier = Modifier.size(16.dp))
                            Spacer(Modifier.width(4.dp))
                            Text("Change status", style = MaterialTheme.typography.labelMedium)
                        }
                    }
                }
            }
        }
        is ProcessRow.JobWork -> {
            val record = row.record
            val pendingKg = (record.totalNetKg - (record.receivedGoodKg ?: 0.0) - (record.receivedRejectKg ?: 0.0)).coerceAtLeast(0.0)
            val pendingCones = (record.totalCones - (record.receivedCones ?: 0)).coerceAtLeast(0)
            val detail = listOfNotNull(
                "${Formats.fmtInt(pendingCones)} ${if (pendingCones == 1) "cone" else "cones"} pending",
                record.orderNo?.let { "Order $it" },
                record.dueDate?.let { "Due ${Formats.fmtDay(it)}" },
            ).joinToString(" · ")
            ThreadsCard(
                modifier = modifier.fillMaxWidth(),
                onClick = { onOpenComingSoon("Job work") },
                contentPadding = PaddingValues(14.dp),
            ) {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        Text(
                            record.jobWorkerName,
                            style = MaterialTheme.typography.titleMedium,
                            color = colors.foreground,
                            modifier = Modifier.weight(1f),
                        )
                        StatusBadge(
                            text = if (record.pendingStatus == "partial") "Partly received" else "Pending",
                            tone = if (record.pendingStatus == "partial") Tone.Warning else Tone.Secondary,
                        )
                    }
                    Text(
                        "${record.sendNo} · ${Formats.fmtDay(record.date)}",
                        style = MaterialTheme.typography.bodySmall,
                        color = colors.mutedForeground,
                    )
                    Row(verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text("${Formats.fmtKg(pendingKg)} kg", style = MaterialTheme.typography.titleMedium, color = colors.foreground)
                        Text("Pending", style = MaterialTheme.typography.labelSmall, color = colors.mutedForeground)
                    }
                    if (detail.isNotEmpty()) {
                        Text(detail, style = MaterialTheme.typography.bodySmall, color = colors.mutedForeground)
                    }
                }
            }
        }
        is ProcessRow.Challan -> {
            val record = row.record
            val detail = listOfNotNull(
                "${record.totalRows} ${if (record.totalRows == 1) "row" else "rows"}",
                record.customHeading?.takeIf { it.isNotBlank() },
            ).joinToString(" · ")
            ThreadsCard(
                modifier = modifier.fillMaxWidth(),
                onClick = { onOpenComingSoon("Challans") },
                contentPadding = PaddingValues(14.dp),
            ) {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        Text(
                            record.partyName,
                            style = MaterialTheme.typography.titleMedium,
                            color = colors.foreground,
                            modifier = Modifier.weight(1f),
                        )
                        StatusBadge(Formats.challanTypeLabel(record.challanType), Tone.Secondary)
                    }
                    Text(
                        "${record.challanNo} · ${Formats.fmtDay(record.date)}",
                        style = MaterialTheme.typography.bodySmall,
                        color = colors.mutedForeground,
                    )
                    Row(verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text("${Formats.fmtKg(record.totalNetKg)} kg", style = MaterialTheme.typography.titleMedium, color = colors.foreground)
                        Text("Net", style = MaterialTheme.typography.labelSmall, color = colors.mutedForeground)
                    }
                    if (detail.isNotEmpty()) {
                        Text(detail, style = MaterialTheme.typography.bodySmall, color = colors.mutedForeground)
                    }
                }
            }
        }
    }
}

@Composable
private fun ProcessBoard(
    orders: List<ProcessRow.Order>,
    jobWork: List<ProcessRow.JobWork>,
    challans: List<ProcessRow.Challan>,
    onOpenOrder: (String) -> Unit,
    onOpenComingSoon: (String) -> Unit,
    onChangeStatus: (OrderRecordDto) -> Unit,
) {
    Row(
        modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        BoardColumn("Active orders", orders.size) {
            orders.forEach { row ->
                ProcessCard(row, onOpenOrder, onOpenComingSoon, onChangeStatus)
            }
        }
        BoardColumn("With job workers", jobWork.size) {
            jobWork.forEach { row ->
                ProcessCard(row, onOpenOrder, onOpenComingSoon, onChangeStatus)
            }
        }
        BoardColumn("Challans", challans.size) {
            challans.forEach { row ->
                ProcessCard(row, onOpenOrder, onOpenComingSoon, onChangeStatus)
            }
        }
    }
}

@Composable
private fun BoardColumn(title: String, count: Int, content: @Composable () -> Unit) {
    val colors = LocalThreadsColors.current
    Column(
        modifier = Modifier
            .width(300.dp)
            .heightIn(max = 520.dp)
            .verticalScroll(rememberScrollState()),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(title, style = MaterialTheme.typography.titleSmall, color = colors.foreground)
            CountPill(Formats.fmtInt(count))
        }
        content()
    }
}

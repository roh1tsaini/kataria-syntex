package com.katariasyntex.bizapp.threads.feature.jobwork

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExtendedFloatingActionButton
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
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.katariasyntex.bizapp.threads.core.designsystem.CountPill
import com.katariasyntex.bizapp.threads.core.designsystem.EmptyState
import com.katariasyntex.bizapp.threads.core.designsystem.ErrorState
import com.katariasyntex.bizapp.threads.core.designsystem.LoadingState
import com.katariasyntex.bizapp.threads.core.designsystem.LocalThreadsColors
import com.katariasyntex.bizapp.threads.core.designsystem.MetricStrip
import com.katariasyntex.bizapp.threads.core.designsystem.PrimaryButton
import com.katariasyntex.bizapp.threads.core.designsystem.ScreenNotice
import com.katariasyntex.bizapp.threads.core.designsystem.SecondaryButton
import com.katariasyntex.bizapp.threads.core.designsystem.SegmentedControl
import com.katariasyntex.bizapp.threads.core.designsystem.SkeletonList
import com.katariasyntex.bizapp.threads.core.designsystem.StatusBadge
import com.katariasyntex.bizapp.threads.core.designsystem.ThreadsCard
import com.katariasyntex.bizapp.threads.core.designsystem.ThreadsConfirmDialog
import com.katariasyntex.bizapp.threads.core.designsystem.ThreadsDateField
import com.katariasyntex.bizapp.threads.core.designsystem.ThreadsDropdown
import com.katariasyntex.bizapp.threads.core.designsystem.ThreadsIcons
import com.katariasyntex.bizapp.threads.core.designsystem.ThreadsPullRefresh
import com.katariasyntex.bizapp.threads.core.designsystem.ThreadsTextField
import com.katariasyntex.bizapp.threads.core.designsystem.Tone
import com.katariasyntex.bizapp.threads.core.network.JobWorkReceiveRecordDto
import com.katariasyntex.bizapp.threads.core.network.JobWorkSendRecordDto
import com.katariasyntex.bizapp.threads.core.util.Formats
import com.katariasyntex.bizapp.threads.core.util.JobWorkMath

fun sendStatusTone(tone: String): Tone = when (tone) {
    "success" -> Tone.Success
    "warning" -> Tone.Warning
    "info" -> Tone.Info
    else -> Tone.Secondary
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun JobWorkScreen(
    companyId: String?,
    online: Boolean,
    onOpenSend: (String) -> Unit,
    onOpenReceive: (String) -> Unit,
    onNewSend: () -> Unit,
    onNewReceive: () -> Unit,
    onReceiveBack: (String) -> Unit,
    onOpenSeries: () -> Unit,
    onAddCompany: () -> Unit,
    viewModel: JobWorkViewModel = hiltViewModel(),
) {
    val colors = LocalThreadsColors.current
    val state by viewModel.state.collectAsStateWithLifecycle()
    var filterSheetOpen by remember { mutableStateOf(false) }
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    var deleteTarget by remember { mutableStateOf<Pair<String, Any>?>(null) }
    var closeTarget by remember { mutableStateOf<Pair<JobWorkSendRecordDto, Boolean>?>(null) }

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
                description = "Job work records and their numbers belong to one company.",
                actionLabel = "Add company",
                onAction = onAddCompany,
                modifier = Modifier.fillMaxSize(),
            )
        }
        return
    }

    val sent = state.tab == "sent"
    val recordsCount = if (sent) state.sendRecords.size else state.receiveRecords.size
    val summaryCount = if (sent) state.sendSummary.count else state.receiveSummary.count
    val summaryTotal = if (sent) state.sendSummary.total else state.receiveSummary.total
    val hasFilters = if (sent) state.sendHasActiveFilters else state.receiveHasActiveFilters
    val nextCursor = if (sent) state.sendNext else state.receiveNext

    Box(modifier = Modifier.fillMaxSize()) {
        ThreadsPullRefresh(
            refreshing = state.refreshing,
            onRefresh = { viewModel.refresh(companyId) },
            modifier = Modifier.fillMaxSize(),
        ) {
            LazyColumn(
                modifier = Modifier.fillMaxSize(),
                contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 12.dp, bottom = 96.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                item(key = "tabs") {
                    SegmentedControl(
                        options = listOf("Sent", "Received"),
                        selectedIndex = if (sent) 0 else 1,
                        onSelect = { index -> viewModel.selectTab(companyId, if (index == 0) "sent" else "received") },
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
                item(key = "summary") {
                    if (sent) {
                        MetricStrip(
                            metrics = listOf(
                                Triple("Total net", Formats.fmtKg(state.sendSummary.totalNetKg), "kg"),
                                Triple("Pending", Formats.fmtKg(state.sendSummary.pendingKg), "kg"),
                                Triple("Saved sends", Formats.fmtInt(state.sendSummary.count), null),
                            ),
                        )
                    } else {
                        MetricStrip(
                            metrics = listOf(
                                Triple("Good kg", Formats.fmtKg(state.receiveSummary.totalGoodKg), "kg"),
                                Triple("Reject kg", Formats.fmtKg(state.receiveSummary.totalRejectKg), "kg"),
                                Triple("Saved receives", Formats.fmtInt(state.receiveSummary.count), null),
                            ),
                        )
                    }
                }
                item(key = "toolbar") {
                    Row(
                        modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        CountPill(
                            if (summaryCount == summaryTotal) {
                                "${Formats.fmtInt(summaryCount)} ${if (summaryCount == 1) "record" else "records"}"
                            } else {
                                "${Formats.fmtInt(summaryCount)} of ${Formats.fmtInt(summaryTotal)}"
                            },
                        )
                        SecondaryButton(
                            text = "Challan series",
                            onClick = onOpenSeries,
                            icon = ThreadsIcons.Settings,
                        )
                        SecondaryButton(
                            text = "Filter & sort",
                            onClick = { filterSheetOpen = true },
                            icon = ThreadsIcons.FilterList,
                        )
                    }
                }
                item(key = "search") {
                    ThreadsTextField(
                        value = if (sent) state.sendSearch else state.receiveSearch,
                        onValueChange = { value ->
                            if (sent) viewModel.onSendSearchChange(companyId, value)
                            else viewModel.onReceiveSearchChange(companyId, value)
                        },
                        label = if (sent) "Search job work challans" else "Search job work receives",
                        placeholder = if (sent) "Search challan no, worker or lot" else "Search receive no, worker or lot",
                        leadingIcon = {
                            Icon(ThreadsIcons.Search, contentDescription = null, tint = colors.mutedForeground, modifier = Modifier.size(18.dp))
                        },
                        trailingIcon = if ((if (sent) state.sendSearch else state.receiveSearch).isNotEmpty()) {
                            {
                                IconButton(
                                    onClick = {
                                        if (sent) viewModel.onSendSearchChange(companyId, "")
                                        else viewModel.onReceiveSearchChange(companyId, "")
                                    },
                                ) {
                                    Icon(ThreadsIcons.Close, contentDescription = "Clear search", tint = colors.mutedForeground, modifier = Modifier.size(18.dp))
                                }
                            }
                        } else {
                            null
                        },
                    )
                }
                if (hasFilters) {
                    item(key = "active-filters") {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            val active = buildList {
                                if (sent) {
                                    if (state.sendFilter.pendingOnly) add("Pending only")
                                    state.sendFilter.jobWorker?.let { id ->
                                        state.parties.firstOrNull { it.id == id }?.let { add("Job worker: ${it.name}") }
                                    }
                                    if (JobWorkFilters.periodActive(state.sendFilter.period)) {
                                        add("Date: ${JobWorkFilters.periodLabel(state.sendFilter.period)}")
                                    }
                                } else {
                                    state.receiveFilter.jobWorker?.let { id ->
                                        state.parties.firstOrNull { it.id == id }?.let { add("Job worker: ${it.name}") }
                                    }
                                    if (JobWorkFilters.periodActive(state.receiveFilter.period)) {
                                        add("Date: ${JobWorkFilters.periodLabel(state.receiveFilter.period)}")
                                    }
                                }
                            }
                            if (active.isNotEmpty()) {
                                Row(
                                    modifier = Modifier.weight(1f).horizontalScroll(rememberScrollState()),
                                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                                ) {
                                    active.forEach { StatusBadge(it, Tone.Secondary) }
                                }
                            }
                            TextButton(onClick = { viewModel.clearAll(companyId) }) {
                                Text("Clear", style = MaterialTheme.typography.labelLarge, color = colors.primary)
                            }
                        }
                    }
                }
                if (state.actionError != null) {
                    item(key = "action-error") {
                        ScreenNotice(
                            text = state.actionError ?: "",
                            actionLabel = "Dismiss",
                            onAction = viewModel::clearActionError,
                        )
                    }
                }
                if (state.error != null && recordsCount > 0) {
                    item(key = "error") {
                        ScreenNotice(
                            text = state.error ?: "",
                            actionLabel = "Try again",
                            onAction = { viewModel.refresh(companyId) },
                        )
                    }
                }
                when {
                    state.loading && recordsCount == 0 -> item(key = "loading") { SkeletonList() }
                    state.error != null && recordsCount == 0 -> item(key = "error-full") {
                        ErrorState(message = state.error ?: "", onRetry = { viewModel.refresh(companyId) })
                    }
                    recordsCount == 0 -> item(key = "empty") {
                        if (hasFilters) {
                            EmptyState(
                                icon = ThreadsIcons.SearchOff,
                                title = "No records match these filters",
                                actionLabel = "Clear filters",
                                onAction = { viewModel.clearAll(companyId) },
                            )
                        } else if (sent) {
                            EmptyState(
                                icon = ThreadsIcons.Send,
                                title = "No Job Work Challans yet",
                                actionLabel = "New Job Work Challan",
                                onAction = onNewSend,
                            )
                        } else {
                            EmptyState(
                                icon = ThreadsIcons.MoveToInbox,
                                title = "No job work receives yet",
                                actionLabel = "Receive from job worker",
                                onAction = onNewReceive,
                            )
                        }
                    }
                    sent -> {
                        items(state.sendRecords, key = { it.id }) { record ->
                            SendCard(
                                record = record,
                                busy = state.actionBusyId == record.id,
                                onClick = { onOpenSend(record.id) },
                                onReceiveBack = { onReceiveBack(record.id) },
                                onToggleClosed = {
                                    val closing = !record.closedManually
                                    val pendingKg = JobWorkMath.jobWorkSendPendingKg(record)
                                    if (pendingKg <= 0) {
                                        viewModel.closeSend(companyId, record, closing)
                                    } else {
                                        closeTarget = record to closing
                                    }
                                },
                                onDelete = { deleteTarget = "job_work_send" to record },
                            )
                        }
                    }
                    else -> {
                        items(state.receiveRecords, key = { it.id }) { record ->
                            ReceiveCard(
                                record = record,
                                busy = state.actionBusyId == record.id,
                                onClick = { onOpenReceive(record.id) },
                                onDelete = { deleteTarget = "job_work_receive" to record },
                            )
                        }
                    }
                }
                if (nextCursor != null && recordsCount > 0) {
                    item(key = "load-more") {
                        LaunchedEffect(nextCursor) { viewModel.loadMore(companyId) }
                        when {
                            state.loadingMore -> LoadingState("Loading more…")
                            state.loadMoreError != null -> ScreenNotice(
                                text = state.loadMoreError ?: "",
                                actionLabel = "Try again",
                                onAction = { viewModel.loadMore(companyId) },
                            )
                            else -> SkeletonList(rows = 1)
                        }
                    }
                }
            }
        }
        ExtendedFloatingActionButton(
            onClick = if (sent) onNewSend else onNewReceive,
            icon = { Icon(ThreadsIcons.Add, contentDescription = null) },
            text = { Text(if (sent) "New Job Work Challan" else "Receive from job worker") },
            containerColor = colors.primary,
            contentColor = colors.onPrimary,
            modifier = Modifier.align(Alignment.BottomEnd).padding(16.dp),
        )
    }

    if (filterSheetOpen) {
        var sheetWorker by remember { mutableStateOf(if (sent) state.sendFilter.jobWorker else state.receiveFilter.jobWorker) }
        var sheetPending by remember { mutableStateOf(if (sent) state.sendFilter.pendingOnly else false) }
        var sheetPeriod by remember {
            mutableStateOf(
                if (sent) state.sendFilter.period else state.receiveFilter.period,
            )
        }
        var sheetCustomFirst by remember {
            mutableStateOf(JobWorkFilters.periodBounds(if (sent) state.sendFilter.period else state.receiveFilter.period)?.first.orEmpty())
        }
        var sheetCustomLast by remember {
            mutableStateOf(JobWorkFilters.periodBounds(if (sent) state.sendFilter.period else state.receiveFilter.period)?.last.orEmpty())
        }
        var sheetSort by remember { mutableStateOf(if (sent) state.sendSort else state.receiveSort) }
        val sortOptions = if (sent) SEND_SORT_OPTIONS else RECEIVE_SORT_OPTIONS
        val workerOptions = remember(state.parties) {
            state.parties.sortedBy { it.name.lowercase() }.map { it.id to it.name }
        }
        ModalBottomSheet(
            onDismissRequest = { filterSheetOpen = false },
            sheetState = sheetState,
            containerColor = colors.card,
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 20.dp)
                    .padding(bottom = 28.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Text("Filter & sort", style = MaterialTheme.typography.titleLarge, color = colors.foreground)
                ThreadsDropdown(
                    label = "Job worker",
                    options = workerOptions,
                    selectedKey = sheetWorker,
                    onSelect = { sheetWorker = it },
                    placeholder = "All job workers",
                )
                if (sent) {
                    ThreadsDropdown(
                        label = "Pending",
                        options = listOf("yes" to "Pending only"),
                        selectedKey = if (sheetPending) "yes" else null,
                        onSelect = { sheetPending = it == "yes" },
                        placeholder = "All sends",
                    )
                }
                ThreadsDropdown(
                    label = if (sent) "Send date" else "Receive date",
                    options = JobWorkFilters.PERIOD_OPTIONS.map { (key, label) ->
                        if (key == "custom") "custom" to "Custom range" else key to label
                    },
                    selectedKey = if (sheetPeriod.startsWith("custom:")) "custom" else sheetPeriod,
                    onSelect = { key ->
                        sheetPeriod = when {
                            key == null -> "all"
                            key == "custom" -> JobWorkFilters.customPeriod(sheetCustomFirst, sheetCustomLast)
                            else -> key
                        }
                    },
                    placeholder = "Any date",
                )
                if (sheetPeriod.startsWith("custom:")) {
                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        ThreadsDateField(
                            label = "From",
                            value = sheetCustomFirst,
                            onChange = {
                                sheetCustomFirst = it
                                sheetPeriod = JobWorkFilters.customPeriod(it, sheetCustomLast)
                            },
                            optional = true,
                            modifier = Modifier.weight(1f),
                        )
                        ThreadsDateField(
                            label = "To",
                            value = sheetCustomLast,
                            onChange = {
                                sheetCustomLast = it
                                sheetPeriod = JobWorkFilters.customPeriod(sheetCustomFirst, it)
                            },
                            optional = true,
                            modifier = Modifier.weight(1f),
                        )
                    }
                }
                ThreadsDropdown(
                    label = "Sort",
                    options = sortOptions.map { "${it.key}:${it.direction}" to it.label },
                    selectedKey = "${sheetSort.key}:${sheetSort.direction}",
                    onSelect = { key ->
                        sortOptions.firstOrNull { "${it.key}:${it.direction}" == key }?.let { sheetSort = it }
                    },
                    placeholder = sortOptions.first().label,
                )
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    SecondaryButton(
                        text = "Clear filters",
                        onClick = {
                            if (sent) viewModel.clearSendFilters(companyId) else viewModel.clearReceiveFilters(companyId)
                            filterSheetOpen = false
                        },
                        modifier = Modifier.weight(1f),
                    )
                    PrimaryButton(
                        text = "Apply",
                        onClick = {
                            val filter = JobWorkFilter(
                                period = sheetPeriod,
                                jobWorker = sheetWorker,
                                pendingOnly = if (sent) sheetPending else false,
                            )
                            if (sent) viewModel.applySendFilter(companyId, filter, sheetSort)
                            else viewModel.applyReceiveFilter(companyId, filter, sheetSort)
                            filterSheetOpen = false
                        },
                        modifier = Modifier.weight(1f),
                    )
                }
            }
        }
    }

    val target = deleteTarget
    if (target != null) {
        ThreadsConfirmDialog(
            title = "Delete this job work entry?",
            text = "The entry moves to the Recycle bin and its linked order effects are reversed.",
            confirmLabel = "Delete",
            destructive = true,
            onConfirm = {
                deleteTarget = null
                when (val record = target.second) {
                    is JobWorkSendRecordDto -> viewModel.deleteSend(companyId, record)
                    is JobWorkReceiveRecordDto -> viewModel.deleteReceive(companyId, record)
                }
            },
            onDismiss = { deleteTarget = null },
        )
    }

    val closeRequest = closeTarget
    if (closeRequest != null) {
        val (record, closing) = closeRequest
        val pendingKg = JobWorkMath.jobWorkSendPendingKg(record)
        ThreadsConfirmDialog(
            title = "${if (closing) "Close" else "Reopen"} ${record.sendNo}?",
            text = JobWorkMath.jobWorkSendPendingWarning(pendingKg, closing),
            confirmLabel = if (closing) "Close Job Work Challan" else "Reopen Job Work Challan",
            onConfirm = {
                closeTarget = null
                viewModel.closeSend(companyId, record, closing)
            },
            onDismiss = { closeTarget = null },
        )
    }
}

@Composable
private fun SendCard(
    record: JobWorkSendRecordDto,
    busy: Boolean,
    onClick: () -> Unit,
    onReceiveBack: () -> Unit,
    onToggleClosed: () -> Unit,
    onDelete: () -> Unit,
) {
    val colors = LocalThreadsColors.current
    val status = JobWorkMath.sendStatus(record)
    val pendingKg = JobWorkMath.jobWorkSendPendingKg(record)
    var menuOpen by remember { mutableStateOf(false) }
    ThreadsCard(onClick = onClick, modifier = Modifier.fillMaxWidth(), contentPadding = PaddingValues(14.dp)) {
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(
                    "${record.sendNo} · ${record.jobWorkerName}",
                    style = MaterialTheme.typography.titleMedium,
                    color = colors.foreground,
                    modifier = Modifier.weight(1f),
                )
                Text(
                    "${Formats.fmtKg(record.totalNetKg)} kg",
                    style = MaterialTheme.typography.titleMedium,
                    color = colors.foreground,
                )
                Box {
                    IconButton(onClick = { menuOpen = true }, enabled = !busy) {
                        Icon(ThreadsIcons.MoreVert, contentDescription = "More actions for ${record.sendNo}", tint = colors.mutedForeground)
                    }
                    DropdownMenu(expanded = menuOpen, onDismissRequest = { menuOpen = false }) {
                        DropdownMenuItem(
                            text = { Text("Receive back") },
                            onClick = {
                                menuOpen = false
                                onReceiveBack()
                            },
                        )
                        DropdownMenuItem(
                            text = { Text(if (record.closedManually) "Reopen Job Work Challan" else "Close Job Work Challan") },
                            onClick = {
                                menuOpen = false
                                onToggleClosed()
                            },
                        )
                        DropdownMenuItem(
                            text = { Text("Delete") },
                            onClick = {
                                menuOpen = false
                                onDelete()
                            },
                        )
                    }
                }
            }
            Text(
                "${record.totalRows} ${if (record.totalRows == 1) "row" else "rows"}",
                style = MaterialTheme.typography.bodySmall,
                color = colors.mutedForeground,
            )
            val facts = buildList {
                add(Formats.fmtDay(record.date))
                add(record.financialYear.ifBlank { JobWorkMath.financialYearLabel(record.date) })
                record.orderNo?.takeIf { it.isNotBlank() }?.let { add(it) }
                if (record.totalCones > 0) add("${Formats.fmtInt(record.totalCones)} cones")
                if (pendingKg > 0) add("${Formats.fmtKg(pendingKg)} kg pending")
            }
            Text(
                facts.joinToString(" · "),
                style = MaterialTheme.typography.bodySmall,
                color = colors.mutedForeground,
            )
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                StatusBadge(status.label, sendStatusTone(status.tone))
            }
        }
    }
}

@Composable
private fun ReceiveCard(
    record: JobWorkReceiveRecordDto,
    busy: Boolean,
    onClick: () -> Unit,
    onDelete: () -> Unit,
) {
    val colors = LocalThreadsColors.current
    var menuOpen by remember { mutableStateOf(false) }
    ThreadsCard(onClick = onClick, modifier = Modifier.fillMaxWidth(), contentPadding = PaddingValues(14.dp)) {
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(
                    "${record.receiveNo} · ${record.jobWorkerName}",
                    style = MaterialTheme.typography.titleMedium,
                    color = colors.foreground,
                    modifier = Modifier.weight(1f),
                )
                Text(
                    "${Formats.fmtKg(record.totalGoodKg)} kg",
                    style = MaterialTheme.typography.titleMedium,
                    color = colors.foreground,
                )
                Box {
                    IconButton(onClick = { menuOpen = true }, enabled = !busy) {
                        Icon(ThreadsIcons.MoreVert, contentDescription = "More actions for ${record.receiveNo}", tint = colors.mutedForeground)
                    }
                    DropdownMenu(expanded = menuOpen, onDismissRequest = { menuOpen = false }) {
                        DropdownMenuItem(
                            text = { Text("Delete") },
                            onClick = {
                                menuOpen = false
                                onDelete()
                            },
                        )
                    }
                }
            }
            Text(
                "${record.totalRows} ${if (record.totalRows == 1) "row" else "rows"}",
                style = MaterialTheme.typography.bodySmall,
                color = colors.mutedForeground,
            )
            val facts = buildList {
                add(Formats.fmtDay(record.date))
                add(record.financialYear.ifBlank { JobWorkMath.financialYearLabel(record.date) })
                record.workerChallanNo.takeIf { it.isNotBlank() }?.let { add("Worker $it") }
                record.orderNo?.takeIf { it.isNotBlank() }?.let { add(it) }
                if (record.totalCones > 0) add("${Formats.fmtInt(record.totalCones)} cones")
                if (record.totalRejectKg > 0) add("${Formats.fmtKg(record.totalRejectKg)} kg reject")
            }
            Text(
                facts.joinToString(" · "),
                style = MaterialTheme.typography.bodySmall,
                color = colors.mutedForeground,
            )
        }
    }
}

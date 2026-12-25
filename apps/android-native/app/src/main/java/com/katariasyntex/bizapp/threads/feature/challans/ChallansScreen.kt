package com.katariasyntex.bizapp.threads.feature.challans

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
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
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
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
import com.katariasyntex.bizapp.threads.core.designsystem.SectionHeading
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
import com.katariasyntex.bizapp.threads.core.network.ChallanDraftDto
import com.katariasyntex.bizapp.threads.core.network.ChallanRecordDto
import com.katariasyntex.bizapp.threads.core.print.DocumentPrinter
import com.katariasyntex.bizapp.threads.core.print.findActivity
import com.katariasyntex.bizapp.threads.core.util.Formats
import com.katariasyntex.bizapp.threads.core.util.JobWorkMath
import com.katariasyntex.bizapp.threads.feature.jobwork.JobWorkFilters
import kotlinx.coroutines.launch

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ChallansScreen(
    companyId: String?,
    online: Boolean,
    onOpenChallan: (String) -> Unit,
    onNewChallan: () -> Unit,
    onOpenDraft: (String) -> Unit,
    onOpenSeries: () -> Unit,
    onAddCompany: () -> Unit,
    viewModel: ChallansViewModel = hiltViewModel(),
) {
    val colors = LocalThreadsColors.current
    val state by viewModel.state.collectAsStateWithLifecycle()
    val context = LocalContext.current
    val activity = remember(context) { context.findActivity() }
    val scope = rememberCoroutineScope()
    var filterSheetOpen by remember { mutableStateOf(false) }
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    var deleteTarget by remember { mutableStateOf<ChallanRecordDto?>(null) }
    var deleteDraftTarget by remember { mutableStateOf<ChallanDraftDto?>(null) }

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
                description = "Challan records and their numbers belong to one company.",
                actionLabel = "Add company",
                onAction = onAddCompany,
                modifier = Modifier.fillMaxSize(),
            )
        }
        return
    }

    val runPrint: (ChallanRecordDto, Boolean, Boolean) -> Unit = { record, triplicate, share ->
        scope.launch {
            val document = viewModel.buildPrintDocument(record, triplicate) ?: return@launch
            val currentActivity = activity
            if (currentActivity == null) {
                viewModel.reportPrintError("Printing is not available on this screen.")
                return@launch
            }
            val result = if (share) {
                DocumentPrinter.sharePdf(currentActivity, document)
            } else {
                DocumentPrinter.print(currentActivity, document)
            }
            result.exceptionOrNull()?.let { error ->
                viewModel.reportPrintError(error.message ?: "Could not open printing. Try again.")
            }
        }
    }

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
                item(key = "summary") {
                    MetricStrip(
                        metrics = listOf(
                            Triple("Total net", Formats.fmtKg(state.summary.totalNetKg), "kg"),
                            Triple("Saved challans", Formats.fmtInt(state.summary.count), null),
                            Triple("Total rows", Formats.fmtInt(state.summary.totalRows), null),
                        ),
                    )
                }
                item(key = "toolbar") {
                    Row(
                        modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        CountPill(
                            if (state.summary.count == state.summary.total) {
                                "${Formats.fmtInt(state.summary.count)} ${if (state.summary.count == 1) "record" else "records"}"
                            } else {
                                "${Formats.fmtInt(state.summary.count)} of ${Formats.fmtInt(state.summary.total)}"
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
                        value = state.search,
                        onValueChange = { viewModel.onSearchChange(companyId, it) },
                        label = "Search challan entries",
                        placeholder = "Search challan no, party or lot",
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
                if (state.hasActiveFilters) {
                    item(key = "active-filters") {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            val active = buildList {
                                state.filter.challanType?.let { type ->
                                    add("Type: ${CHALLAN_TYPE_ITEMS.firstOrNull { it.value == type }?.label ?: type}")
                                }
                                if (JobWorkFilters.periodActive(state.filter.period)) {
                                    add("Date: ${JobWorkFilters.periodLabel(state.filter.period)}")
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
                            TextButton(onClick = { viewModel.clearFilters(companyId) }) {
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
                if (state.printError != null) {
                    item(key = "print-error") {
                        ScreenNotice(
                            text = state.printError ?: "",
                            actionLabel = "Dismiss",
                            onAction = viewModel::clearPrintError,
                        )
                    }
                }
                if (state.drafts.isNotEmpty() || state.draftsError != null) {
                    item(key = "drafts-heading") {
                        SectionHeading(
                            title = "Drafts",
                            count = if (state.draftsError != null) null else state.drafts.size.toString(),
                        )
                    }
                    if (state.draftsError != null) {
                        item(key = "drafts-error") {
                            ScreenNotice(
                                text = state.draftsError ?: "",
                                actionLabel = "Try again",
                                onAction = { viewModel.refresh(companyId) },
                            )
                        }
                    } else {
                        items(state.drafts, key = { "draft-${it.id}" }) { draft ->
                            DraftRow(
                                draft = draft,
                                busy = state.actionBusyId == draft.id,
                                onOpen = { onOpenDraft(draft.id) },
                                onDelete = { deleteDraftTarget = draft },
                            )
                        }
                    }
                }
                if (state.error != null && state.records.isNotEmpty()) {
                    item(key = "error") {
                        ScreenNotice(
                            text = state.error ?: "",
                            actionLabel = "Try again",
                            onAction = { viewModel.refresh(companyId) },
                        )
                    }
                }
                when {
                    state.loading && state.records.isEmpty() -> item(key = "loading") { SkeletonList() }
                    state.error != null && state.records.isEmpty() -> item(key = "error-full") {
                        ErrorState(message = state.error ?: "", onRetry = { viewModel.refresh(companyId) })
                    }
                    state.records.isEmpty() -> item(key = "empty") {
                        if (state.hasActiveFilters) {
                            EmptyState(
                                icon = ThreadsIcons.SearchOff,
                                title = "No records match these filters",
                                actionLabel = "Clear filters",
                                onAction = { viewModel.clearFilters(companyId) },
                            )
                        } else {
                            EmptyState(
                                icon = ThreadsIcons.Description,
                                title = "No challans yet",
                                actionLabel = "New challan",
                                onAction = onNewChallan,
                            )
                        }
                    }
                    else -> {
                        items(state.records, key = { it.id }) { record ->
                            ChallanCard(
                                record = record,
                                busy = state.actionBusyId == record.id || state.printBusyId == record.id,
                                onClick = { onOpenChallan(record.id) },
                                onPrint = { runPrint(record, false, false) },
                                onPrintTriplicate = { runPrint(record, true, false) },
                                onShare = { runPrint(record, false, true) },
                                onDelete = { deleteTarget = record },
                            )
                        }
                    }
                }
                if (state.next != null && state.records.isNotEmpty()) {
                    item(key = "load-more") {
                        LaunchedEffect(state.next) { viewModel.loadMore(companyId) }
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
            onClick = onNewChallan,
            icon = { Icon(ThreadsIcons.Add, contentDescription = null) },
            text = { Text("New challan") },
            containerColor = colors.primary,
            contentColor = colors.onPrimary,
            modifier = Modifier.align(Alignment.BottomEnd).padding(16.dp),
        )
    }

    if (filterSheetOpen) {
        var sheetType by remember { mutableStateOf(state.filter.challanType) }
        var sheetPeriod by remember { mutableStateOf(state.filter.period) }
        var sheetCustomFirst by remember {
            mutableStateOf(JobWorkFilters.periodBounds(state.filter.period)?.first.orEmpty())
        }
        var sheetCustomLast by remember {
            mutableStateOf(JobWorkFilters.periodBounds(state.filter.period)?.last.orEmpty())
        }
        var sheetSort by remember { mutableStateOf(state.sort) }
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
                    label = "Challan type",
                    options = listOf("" to "All types") + CHALLAN_TYPE_ITEMS.map { it.value to it.label },
                    selectedKey = sheetType ?: "",
                    onSelect = { sheetType = it?.takeIf { value -> value.isNotEmpty() } },
                    placeholder = "All types",
                )
                ThreadsDropdown(
                    label = "Challan date",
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
                    options = CHALLAN_SORT_OPTIONS.map { "${it.key}:${it.direction}" to it.label },
                    selectedKey = "${sheetSort.key}:${sheetSort.direction}",
                    onSelect = { key ->
                        CHALLAN_SORT_OPTIONS.firstOrNull { "${it.key}:${it.direction}" == key }?.let { sheetSort = it }
                    },
                    placeholder = CHALLAN_SORT_OPTIONS.first().label,
                )
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    SecondaryButton(
                        text = "Clear filters",
                        onClick = {
                            viewModel.clearFilters(companyId)
                            filterSheetOpen = false
                        },
                        modifier = Modifier.weight(1f),
                    )
                    PrimaryButton(
                        text = "Apply",
                        onClick = {
                            viewModel.applyFilter(
                                companyId,
                                ChallanFilter(period = sheetPeriod, challanType = sheetType),
                                sheetSort,
                            )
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
            title = "Delete this challan entry?",
            text = "The entry moves to the Recycle bin and its order effects are reversed.",
            confirmLabel = "Delete",
            destructive = true,
            onConfirm = {
                deleteTarget = null
                viewModel.deleteChallan(companyId, target)
            },
            onDismiss = { deleteTarget = null },
        )
    }

    val draftTarget = deleteDraftTarget
    if (draftTarget != null) {
        ThreadsConfirmDialog(
            title = "Delete this draft?",
            text = "This removes the draft permanently. It is not moved to the Recycle bin.",
            confirmLabel = "Delete",
            destructive = true,
            onConfirm = {
                deleteDraftTarget = null
                viewModel.deleteDraft(companyId, draftTarget)
            },
            onDismiss = { deleteDraftTarget = null },
        )
    }
}

@Composable
private fun DraftRow(
    draft: ChallanDraftDto,
    busy: Boolean,
    onOpen: () -> Unit,
    onDelete: () -> Unit,
) {
    val colors = LocalThreadsColors.current
    ThreadsCard(modifier = Modifier.fillMaxWidth(), contentPadding = PaddingValues(14.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(
                    ChallanRules.draftTitle(draft),
                    style = MaterialTheme.typography.titleSmall,
                    color = colors.foreground,
                )
                val dateText = if (draft.date.isBlank()) "No date" else Formats.fmtDay(draft.date)
                val savedText = if (draft.updatedAt.isBlank()) "" else " · Last saved ${Formats.fmtDay(draft.updatedAt.take(10))}"
                Text(
                    "${ChallanRules.draftTypeLabel(draft)} · $dateText$savedText",
                    style = MaterialTheme.typography.bodySmall,
                    color = colors.mutedForeground,
                )
            }
            SecondaryButton(text = "Open", onClick = onOpen, enabled = !busy)
            IconButton(onClick = onDelete, enabled = !busy) {
                Icon(ThreadsIcons.Delete, contentDescription = "Delete draft ${ChallanRules.draftTitle(draft)}", tint = colors.mutedForeground)
            }
        }
    }
}

@Composable
private fun ChallanCard(
    record: ChallanRecordDto,
    busy: Boolean,
    onClick: () -> Unit,
    onPrint: () -> Unit,
    onPrintTriplicate: () -> Unit,
    onShare: () -> Unit,
    onDelete: () -> Unit,
) {
    val colors = LocalThreadsColors.current
    var menuOpen by remember { mutableStateOf(false) }
    ThreadsCard(onClick = onClick, modifier = Modifier.fillMaxWidth(), contentPadding = PaddingValues(14.dp)) {
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(
                    "${record.challanNo} · ${record.partyName}",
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
                        Icon(ThreadsIcons.MoreVert, contentDescription = "More actions for ${record.challanNo}", tint = colors.mutedForeground)
                    }
                    DropdownMenu(expanded = menuOpen, onDismissRequest = { menuOpen = false }) {
                        DropdownMenuItem(
                            text = { Text("Print") },
                            onClick = {
                                menuOpen = false
                                onPrint()
                            },
                        )
                        DropdownMenuItem(
                            text = { Text("Print 3 copies") },
                            onClick = {
                                menuOpen = false
                                onPrintTriplicate()
                            },
                        )
                        DropdownMenuItem(
                            text = { Text("Share PDF") },
                            onClick = {
                                menuOpen = false
                                onShare()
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
                add(ChallanRules.challanTypeTitle(record))
                if (record.totalCones > 0) add("${Formats.fmtInt(record.totalCones)} cones")
            }
            Text(
                facts.joinToString(" · "),
                style = MaterialTheme.typography.bodySmall,
                color = colors.mutedForeground,
            )
            if (record.deliveryLocationLabel.isNotBlank()) {
                Text(
                    record.deliveryLocationLabel,
                    style = MaterialTheme.typography.bodySmall,
                    color = colors.mutedForeground,
                )
            }
        }
    }
}

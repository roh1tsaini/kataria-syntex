package com.katariasyntex.bizapp.threads.feature.jobwork

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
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
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.katariasyntex.bizapp.threads.core.designsystem.DisclosureSection
import com.katariasyntex.bizapp.threads.core.designsystem.DiscardChangesDialog
import com.katariasyntex.bizapp.threads.core.designsystem.ErrorState
import com.katariasyntex.bizapp.threads.core.designsystem.LoadingState
import com.katariasyntex.bizapp.threads.core.designsystem.LocalThreadsColors
import com.katariasyntex.bizapp.threads.core.designsystem.PickerOption
import com.katariasyntex.bizapp.threads.core.designsystem.PrimaryButton
import com.katariasyntex.bizapp.threads.core.designsystem.ScreenNotice
import com.katariasyntex.bizapp.threads.core.designsystem.SecondaryButton
import com.katariasyntex.bizapp.threads.core.designsystem.SectionHeading
import com.katariasyntex.bizapp.threads.core.designsystem.ThreadsCard
import com.katariasyntex.bizapp.threads.core.designsystem.ThreadsCheckboxRow
import com.katariasyntex.bizapp.threads.core.designsystem.ThreadsConfirmDialog
import com.katariasyntex.bizapp.threads.core.designsystem.ThreadsDateField
import com.katariasyntex.bizapp.threads.core.designsystem.ThreadsIcons
import com.katariasyntex.bizapp.threads.core.designsystem.ThreadsPickerField
import com.katariasyntex.bizapp.threads.core.designsystem.ThreadsTextField
import com.katariasyntex.bizapp.threads.core.designsystem.Tone
import com.katariasyntex.bizapp.threads.core.designsystem.TotalsStrip
import com.katariasyntex.bizapp.threads.core.network.JobWorkSendRecordDto
import com.katariasyntex.bizapp.threads.core.network.TareItemSnapshotDto
import com.katariasyntex.bizapp.threads.core.util.Formats
import com.katariasyntex.bizapp.threads.core.util.JobWorkMath

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun JobWorkReceiveFormScreen(
    receiveId: String?,
    initialSendId: String?,
    companyId: String?,
    online: Boolean,
    onBack: () -> Unit,
    onSaved: () -> Unit,
    viewModel: JobWorkReceiveFormViewModel = hiltViewModel(),
) {
    val colors = LocalThreadsColors.current
    val state by viewModel.state.collectAsStateWithLifecycle()
    val wide = LocalConfiguration.current.screenWidthDp >= 600
    var showDiscard by remember { mutableStateOf(false) }
    var sheetRow by remember { mutableStateOf<ReceiveRowDraft?>(null) }
    var sheetIsNew by remember { mutableStateOf(false) }
    var sheetErrors by remember { mutableStateOf<Map<String, String>>(emptyMap()) }
    var sendFilter by remember { mutableStateOf("") }
    var linksExpanded by remember { mutableStateOf(false) }
    var tareExpanded by remember { mutableStateOf(false) }
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)

    LaunchedEffect(receiveId, initialSendId, companyId) {
        viewModel.load(receiveId, initialSendId, companyId, startWithRow = wide)
    }
    LaunchedEffect(state.saved) { if (state.saved) onSaved() }
    LaunchedEffect(state.sendLinks.size) { if (state.sendLinks.isNotEmpty()) linksExpanded = true }

    val requestBack: () -> Unit = {
        when {
            state.saving -> Unit
            state.dirty -> showDiscard = true
            else -> onBack()
        }
    }
    BackHandler { requestBack() }

    val workerOptions = remember(state.parties, state.savedWorkerId, state.savedWorkerName) {
        val options = state.parties
            .sortedBy { it.name.lowercase() }
            .map { PickerOption(it.id, it.name) }
            .toMutableList()
        val savedId = state.savedWorkerId
        if (savedId != null && options.none { it.id == savedId }) {
            options.add(0, PickerOption(savedId, state.savedWorkerName?.takeIf { it.isNotBlank() } ?: "Job worker"))
        }
        options
    }
    val selectedWorker = remember(state.parties, state.jobWorkerId) {
        state.parties.firstOrNull { it.id == state.jobWorkerId && (it.kind == "party" || it.kind == null) }
    }
    val savedLocationId = state.savedLocationId
    val savedLocationLabel = state.savedLocationLabel
    val locationOptions = remember(selectedWorker, state.jobWorkerId, state.savedWorkerId, savedLocationId, savedLocationLabel, state.deliveryLocationId) {
        val fromWorker = selectedWorker?.locations.orEmpty().map { PickerOption(it.id, it.address) }
        if (fromWorker.isNotEmpty()) {
            fromWorker
        } else if (
            savedLocationId != null &&
            state.jobWorkerId == state.savedWorkerId &&
            state.deliveryLocationId == savedLocationId &&
            !savedLocationLabel.isNullOrBlank()
        ) {
            listOf(PickerOption(savedLocationId, savedLocationLabel))
        } else {
            emptyList()
        }
    }
    val qualityOptions = remember(state.qualities) {
        state.qualities.map { PickerOption(it.name, it.name) }
    }
    val colorOptions = remember(state.colors, state.rows) {
        val options = state.colors
            .filter { it.kind == "color" || it.kind == null }
            .sortedBy { it.name.lowercase() }
            .map { PickerOption(it.id, it.name) }
            .toMutableList()
        state.rows.forEach { row ->
            val colorId = row.colorId
            val colorLabel = row.colorLabel
            if (colorId != null && colorLabel.isNotBlank() && options.none { it.id == colorId }) {
                options.add(0, PickerOption(colorId, colorLabel))
            }
        }
        options
    }
    val orderPickerOptions = remember(state.orderOptions, state.orderId, state.orderNo) {
        val options = state.orderOptions.map { order ->
            PickerOption(
                id = order.id,
                name = "${Formats.formatOrderNumber(order.number)} · ${order.partyName}",
                keywords = listOf(order.partyName),
            )
        }.toMutableList()
        val orderId = state.orderId
        if (orderId != null && options.none { it.id == orderId }) {
            options.add(0, PickerOption(orderId, state.orderNo.ifBlank { "Linked order" }))
        }
        options
    }
    val tareOptions = remember(state.tareOptions, state.tareItems) {
        val list = state.tareOptions.toMutableList()
        state.tareItems.forEach { item ->
            if (list.none { it.id == item.id }) list.add(item)
        }
        list
    }
    val filteredPendingSends = remember(state.pendingSends, sendFilter) {
        val needle = JobWorkMath.foldSearch(sendFilter.trim())
        if (needle.isEmpty()) {
            state.pendingSends
        } else {
            state.pendingSends.filter { send ->
                JobWorkMath.foldSearch(
                    listOf(
                        send.sendNo,
                        send.jobWorkerName,
                        send.rows.joinToString(" ") { it.lotNo },
                        send.rows.joinToString(" ") { it.denier },
                    ).joinToString(" "),
                ).contains(needle)
            }
        }
    }

    val totals = remember(state.rows, state.tareItems) {
        var goodKg = 0.0
        var rejectKg = 0.0
        var cones = 0
        var grossKg = 0.0
        var lessKg = 0.0
        var hasNegative = false
        state.rows.forEach { row ->
            val weights = JobWorkRules.receiveRowMetrics(row, state.tareItems)
            cones += weights.cones
            if (weights.grossKg == null || weights.netKg == null) return@forEach
            if (row.isReject) rejectKg += weights.netKg else goodKg += weights.netKg
            grossKg += weights.grossKg
            lessKg += weights.lessKg
            if (weights.negativeNet) hasNegative = true
        }
        ReceiveTotals(
            rows = state.rows.size,
            goodKg = JobWorkMath.roundKg3(goodKg),
            rejectKg = JobWorkMath.roundKg3(rejectKg),
            cones = cones,
            grossKg = JobWorkMath.roundKg3(grossKg),
            lessKg = JobWorkMath.roundKg3(lessKg),
            netKg = JobWorkMath.roundKg3(goodKg + rejectKg),
            hasNegativeNet = hasNegative,
        )
    }
    val hasRowValues = remember(state.rows) {
        state.rows.any { row ->
            !JobWorkMath.isBlankReceiveRow(
                row.boxNo, row.lotNo, row.denier, row.colorId, row.bags, row.cones,
                row.grossKg, row.baseTareKg, row.lessKg, row.isReject, row.rejectNote,
            )
        }
    }
    val sentKg = remember(state.linkedRecords) {
        JobWorkMath.roundKg3(state.linkedRecords.sumOf { it.totalNetKg })
    }
    val sentCones = remember(state.linkedRecords) { state.linkedRecords.sumOf { it.totalCones } }
    val linkedPendingKg = remember(state.linkedRecords) { JobWorkMath.receiveLinkedPendingKg(state.linkedRecords) }
    val savedCreditKg = remember(state.savedReceiveTotalNetKg, state.savedSendIds, state.linkedRecords) {
        if (state.savedReceiveTotalNetKg == null) {
            0.0
        } else {
            val savedIds = state.savedSendIds.toSet()
            val kept = state.linkedRecords.sumOf { record ->
                if (record.id in savedIds) {
                    (record.receivedGoodKg ?: 0.0) + (record.receivedRejectKg ?: 0.0)
                } else {
                    0.0
                }
            }
            val savedTotal = state.savedReceiveTotalNetKg
            if (savedTotal == null) 0.0 else JobWorkMath.roundKg3(minOf(savedTotal, kept))
        }
    }
    val pendingBeforeReceiveKg = JobWorkMath.roundKg3(linkedPendingKg + savedCreditKg)
    val stillPendingKg = JobWorkMath.roundKg3(maxOf(0.0, pendingBeforeReceiveKg - totals.netKg))
    val linksSettled = state.sendLinks.isEmpty() ||
        (!state.linkedRecordsLoading && !state.linkedRecordsError &&
            state.sendLinks.all { link -> state.linkedRecords.any { it.id == link.sendId } })
    val closeNeedsPendingCheck = state.closeLinkedSends && state.sendLinks.isNotEmpty() && !linksSettled
    val overReceived = linksSettled && state.sendLinks.isNotEmpty() &&
        (totals.netKg > pendingBeforeReceiveKg || totals.netKg > sentKg)
    val closeWithPending = linksSettled && state.closeLinkedSends && state.sendLinks.isNotEmpty() && stillPendingKg > 0
    val tareSummary = when {
        state.tareItems.isEmpty() -> "None"
        state.tareItems.size == 1 -> state.tareItems[0].label
        else -> "${state.tareItems.size} items"
    }

    Column(modifier = Modifier.fillMaxSize()) {
        Row(
            modifier = Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            IconButton(onClick = requestBack) {
                Icon(ThreadsIcons.ArrowBack, contentDescription = "Back", tint = colors.foreground)
            }
            Text(
                if (state.isNew) "Receive from job worker" else "Edit receive ${state.receiveNo}",
                style = MaterialTheme.typography.titleMedium,
                color = colors.foreground,
                modifier = Modifier.weight(1f),
            )
        }
        when {
            state.loading -> LoadingState("Loading receive…", modifier = Modifier.fillMaxWidth())
            state.loadError != null -> ErrorState(
                message = state.loadError ?: "",
                onRetry = viewModel::retryLoad,
                modifier = Modifier.fillMaxWidth(),
            )
            else -> Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.TopCenter) {
                Column(
                    modifier = Modifier
                        .fillMaxSize()
                        .widthIn(max = 1000.dp)
                        .verticalScroll(rememberScrollState())
                        .imePadding()
                        .padding(horizontal = 16.dp, vertical = 8.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    if (state.error != null) {
                        ScreenNotice(text = state.error ?: "")
                    }
                    if (wide) {
                        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            ThreadsDateField(
                                label = "Receive date",
                                value = state.date,
                                onChange = viewModel::onDateChange,
                                enabled = !state.saving,
                                isError = state.headerErrors["date"] != null,
                                errorText = state.headerErrors["date"],
                                modifier = Modifier.weight(1f),
                            )
                            ThreadsTextField(
                                value = state.workerChallanNo,
                                onValueChange = viewModel::onWorkerChallanNoChange,
                                label = "Worker challan no",
                                enabled = !state.saving,
                                modifier = Modifier.weight(1f),
                            )
                        }
                        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            ThreadsPickerField(
                                label = "Job worker",
                                selectedId = state.jobWorkerId,
                                options = workerOptions,
                                onSelect = viewModel::onJobWorkerChange,
                                placeholder = "Choose job worker",
                                enabled = !state.saving,
                                isError = state.headerErrors["jobWorkerId"] != null,
                                errorText = state.headerErrors["jobWorkerId"],
                                searchPlaceholder = "Search job workers",
                                modifier = Modifier.weight(1f),
                            )
                            ThreadsPickerField(
                                label = "Delivery address",
                                selectedId = state.deliveryLocationId.takeIf { it != JobWorkMath.NONE_LOCATION },
                                options = locationOptions,
                                onSelect = { viewModel.onDeliveryLocationChange(it ?: JobWorkMath.NONE_LOCATION) },
                                placeholder = if (state.jobWorkerId == null) "Choose job worker first" else if (locationOptions.isEmpty()) "No saved addresses" else "Use party address",
                                enabled = state.jobWorkerId != null && !state.saving,
                                optional = locationOptions.isNotEmpty(),
                                clearLabel = "Use party address",
                                searchPlaceholder = "Search addresses",
                                modifier = Modifier.weight(1f),
                            )
                        }
                        ThreadsPickerField(
                            label = "Order",
                            selectedId = state.orderId,
                            options = orderPickerOptions,
                            onSelect = viewModel::onOrderChange,
                            placeholder = "Link an order",
                            enabled = !state.saving,
                            optional = true,
                            clearLabel = "None",
                            searchPlaceholder = "Search orders",
                            hasMore = state.orderOptionsNext != null,
                            loadingMore = state.orderOptionsLoading,
                            onLoadMore = viewModel::loadMoreOrderOptions,
                            onSearchChange = viewModel::onOrderSearchChange,
                        )
                    } else {
                        ThreadsDateField(
                            label = "Receive date",
                            value = state.date,
                            onChange = viewModel::onDateChange,
                            enabled = !state.saving,
                            isError = state.headerErrors["date"] != null,
                            errorText = state.headerErrors["date"],
                        )
                        ThreadsPickerField(
                            label = "Job worker",
                            selectedId = state.jobWorkerId,
                            options = workerOptions,
                            onSelect = viewModel::onJobWorkerChange,
                            placeholder = "Choose job worker",
                            enabled = !state.saving,
                            isError = state.headerErrors["jobWorkerId"] != null,
                            errorText = state.headerErrors["jobWorkerId"],
                            searchPlaceholder = "Search job workers",
                        )
                        ThreadsPickerField(
                            label = "Delivery address",
                            selectedId = state.deliveryLocationId.takeIf { it != JobWorkMath.NONE_LOCATION },
                            options = locationOptions,
                            onSelect = { viewModel.onDeliveryLocationChange(it ?: JobWorkMath.NONE_LOCATION) },
                            placeholder = if (state.jobWorkerId == null) "Choose job worker first" else if (locationOptions.isEmpty()) "No saved addresses" else "Use party address",
                            enabled = state.jobWorkerId != null && !state.saving,
                            optional = locationOptions.isNotEmpty(),
                            clearLabel = "Use party address",
                            searchPlaceholder = "Search addresses",
                        )
                        ThreadsTextField(
                            value = state.workerChallanNo,
                            onValueChange = viewModel::onWorkerChallanNoChange,
                            label = "Worker challan no",
                            enabled = !state.saving,
                        )
                        ThreadsPickerField(
                            label = "Order",
                            selectedId = state.orderId,
                            options = orderPickerOptions,
                            onSelect = viewModel::onOrderChange,
                            placeholder = "Link an order",
                            enabled = !state.saving,
                            optional = true,
                            clearLabel = "None",
                            searchPlaceholder = "Search orders",
                            hasMore = state.orderOptionsNext != null,
                            loadingMore = state.orderOptionsLoading,
                            onLoadMore = viewModel::loadMoreOrderOptions,
                            onSearchChange = viewModel::onOrderSearchChange,
                        )
                    }

                    DisclosureSection(
                        title = if (state.sendLinks.isNotEmpty()) "Linked sends (${state.sendLinks.size})" else "Link pending sends",
                        expanded = linksExpanded,
                        onToggle = { linksExpanded = !linksExpanded },
                    ) {
                        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            if (state.sendLinks.isNotEmpty()) {
                                state.sendLinks.forEach { link ->
                                    Row(
                                        modifier = Modifier.fillMaxWidth(),
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                                    ) {
                                        Text(
                                            link.sendNo.ifBlank {
                                                state.linkedRecords.firstOrNull { it.id == link.sendId }?.sendNo ?: "Linked send"
                                            },
                                            style = MaterialTheme.typography.bodyMedium,
                                            color = colors.foreground,
                                            modifier = Modifier.weight(1f),
                                        )
                                        TextButton(
                                            onClick = {
                                                val record = state.linkedRecords.firstOrNull { it.id == link.sendId }
                                                if (record != null) {
                                                    viewModel.toggleSendLink(record)
                                                } else {
                                                    viewModel.toggleSendLink(
                                                        JobWorkSendRecordDto(
                                                            id = link.sendId,
                                                            sendNo = link.sendNo,
                                                            jobWorkerId = state.jobWorkerId.orEmpty(),
                                                            jobWorkerName = "",
                                                        ),
                                                    )
                                                }
                                            },
                                        ) {
                                            Text("Remove")
                                        }
                                    }
                                }
                            }
                            when {
                                state.jobWorkerId == null -> Text(
                                    "Choose a job worker to see pending sends.",
                                    style = MaterialTheme.typography.bodySmall,
                                    color = colors.mutedForeground,
                                )
                                state.pendingSendsLoading && state.pendingSends.isEmpty() -> Text(
                                    "Loading pending sends…",
                                    style = MaterialTheme.typography.bodySmall,
                                    color = colors.mutedForeground,
                                )
                                state.pendingSendsError != null && state.pendingSends.isEmpty() -> ScreenNotice(
                                    text = "Could not load pending sends.",
                                    actionLabel = "Try again",
                                    onAction = { viewModel.onJobWorkerChange(state.jobWorkerId) },
                                )
                                state.pendingSends.isEmpty() -> Text(
                                    "No pending sends at this job worker.",
                                    style = MaterialTheme.typography.bodySmall,
                                    color = colors.mutedForeground,
                                )
                                else -> {
                                    ThreadsTextField(
                                        value = sendFilter,
                                        onValueChange = { sendFilter = it.take(160) },
                                        label = "Filter pending sends",
                                        placeholder = "Filter by send no, lot or denier",
                                        leadingIcon = {
                                            Icon(ThreadsIcons.Search, contentDescription = null, tint = colors.mutedForeground, modifier = Modifier.size(18.dp))
                                        },
                                    )
                                    if (filteredPendingSends.isEmpty()) {
                                        Text(
                                            "No pending sends match this filter.",
                                            style = MaterialTheme.typography.bodySmall,
                                            color = colors.mutedForeground,
                                        )
                                    } else {
                                        filteredPendingSends.forEach { send ->
                                            PendingSendRow(
                                                send = send,
                                                checked = state.sendLinks.any { it.sendId == send.id },
                                                onToggle = { viewModel.toggleSendLink(send) },
                                            )
                                        }
                                    }
                                    if (state.pendingSendsNext != null) {
                                        SecondaryButton(
                                            text = if (state.pendingSendsLoading) "Loading…" else "Load more pending sends",
                                            onClick = viewModel::loadMorePendingSends,
                                            enabled = !state.pendingSendsLoading,
                                        )
                                    }
                                }
                            }
                            if (state.sendLinks.isNotEmpty()) {
                                ThreadsCheckboxRow(
                                    checked = state.closeLinkedSends,
                                    onCheckedChange = viewModel::onCloseLinkedSendsChange,
                                    label = "Close the linked sends after this receive",
                                )
                                if (closeNeedsPendingCheck) {
                                    if (state.linkedRecordsError) {
                                        ScreenNotice(text = "Could not check pending weight. Try again before closing the linked Job Work Challans.")
                                    } else {
                                        Text(
                                            "Checking pending weight…",
                                            style = MaterialTheme.typography.bodySmall,
                                            color = colors.mutedForeground,
                                        )
                                    }
                                }
                                if (closeWithPending) {
                                    ScreenNotice(
                                        tone = Tone.Warning,
                                        text = "${Formats.fmtKg(stillPendingKg)} kg will still be pending at the worker after this receive. Closing the linked Job Work Challans is allowed and asks for confirmation before saving.",
                                    )
                                }
                            }
                        }
                    }

                    DisclosureSection(
                        title = "Tare items: $tareSummary",
                        expanded = tareExpanded,
                        onToggle = { tareExpanded = !tareExpanded },
                    ) {
                        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                            if (tareOptions.isEmpty()) {
                                Text("No tare items.", style = MaterialTheme.typography.bodySmall, color = colors.mutedForeground)
                            } else {
                                tareOptions.forEach { item ->
                                    val checked = state.tareItems.any { it.id == item.id }
                                    ThreadsCheckboxRow(
                                        checked = checked,
                                        onCheckedChange = { next ->
                                            val updated = if (next) {
                                                state.tareItems + item
                                            } else {
                                                state.tareItems.filterNot { it.id == item.id }
                                            }
                                            viewModel.onTareItemsChange(updated)
                                        },
                                        label = "${item.label} · ${Formats.fmtKg(item.weightKg)} kg · ${if (item.appliesTo == "row") "Per row" else "Per cone"}",
                                    )
                                }
                            }
                            if (state.tareItems.isNotEmpty()) {
                                TextButton(onClick = { viewModel.onTareItemsChange(emptyList()) }) {
                                    Text("Clear")
                                }
                            }
                        }
                    }

                    if (state.sendLinks.isNotEmpty()) {
                        ThreadsCard(modifier = Modifier.fillMaxWidth(), contentPadding = PaddingValues(12.dp)) {
                            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                Text("Sent versus received", style = MaterialTheme.typography.titleSmall, color = colors.foreground)
                                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                                    SummaryCell("Sent", "${Formats.fmtKg(sentKg)} kg", "${Formats.fmtInt(sentCones)} cones", Modifier.weight(1f))
                                    SummaryCell("Received good", "${Formats.fmtKg(totals.goodKg)} kg", "${Formats.fmtInt(totals.cones)} cones", Modifier.weight(1f))
                                }
                                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                                    SummaryCell("Reject", "${Formats.fmtKg(totals.rejectKg)} kg", null, Modifier.weight(1f))
                                    SummaryCell(
                                        "Still pending",
                                        "${Formats.fmtKg(stillPendingKg)} kg",
                                        if (stillPendingKg == 0.0) "Nothing pending" else "At the worker",
                                        Modifier.weight(1f),
                                    )
                                }
                            }
                        }
                    }
                    if (overReceived) {
                        ScreenNotice(
                            tone = Tone.Warning,
                            text = "Received weight is above sent pending weight. Saving is allowed.",
                        )
                    }

                    SectionHeading(title = "Rows", count = state.rows.size.toString())
                    if (hasRowValues) {
                        TotalsStrip(
                            items = listOf(
                                "Rows" to Formats.fmtInt(totals.rows),
                                "Good" to "${Formats.fmtKg(totals.goodKg)} kg",
                                "Reject" to "${Formats.fmtKg(totals.rejectKg)} kg",
                                "Cones" to Formats.fmtInt(totals.cones),
                                "Gross" to "${Formats.fmtKg(totals.grossKg)} kg",
                                "Tare" to "${Formats.fmtKg(totals.lessKg)} kg",
                                "Total net" to "${Formats.fmtKg(totals.netKg)} kg",
                            ),
                            warning = if (totals.hasNegativeNet) "A row has a net weight below zero. Check its gross and tare weight." else null,
                        )
                    }
                    if (state.rowsError != null) {
                        Text(state.rowsError ?: "", style = MaterialTheme.typography.bodySmall, color = colors.destructive)
                    }
                    if (wide) {
                        state.rows.forEachIndexed { index, row ->
                            ReceiveRowCard(
                                row = row,
                                index = index,
                                canRemove = state.rows.size > 1,
                                enabled = !state.saving,
                                tareItems = state.tareItems,
                                qualityOptions = qualityOptions,
                                colorOptions = colorOptions,
                                errors = state.rowErrors[row.key].orEmpty(),
                                onChange = { updated -> viewModel.updateRow(row.key, updated) },
                                onRemove = { viewModel.removeRow(row.key) },
                            )
                        }
                    } else {
                        state.rows.forEachIndexed { index, row ->
                            ReceiveRowSummaryCard(
                                row = row,
                                index = index,
                                tareItems = state.tareItems,
                                colorOptions = colorOptions,
                                error = state.rowErrors[row.key]?.values?.firstOrNull(),
                                onEdit = {
                                    sheetRow = row
                                    sheetIsNew = false
                                    sheetErrors = state.rowErrors[row.key].orEmpty()
                                },
                                onRemove = { viewModel.removeRow(row.key) },
                            )
                        }
                    }
                    SecondaryButton(
                        text = "Add row",
                        onClick = {
                            if (wide) {
                                viewModel.addRow()
                            } else {
                                sheetRow = ReceiveRowDraft()
                                sheetIsNew = true
                                sheetErrors = emptyMap()
                            }
                        },
                        icon = ThreadsIcons.Add,
                        enabled = state.rows.size < 100 && !state.saving,
                    )
                    ThreadsTextField(
                        value = state.remarks,
                        onValueChange = viewModel::onRemarksChange,
                        label = "Remarks",
                        placeholder = "Shade splits, shortage or reject notes",
                        enabled = !state.saving,
                        singleLine = false,
                        maxLines = 3,
                    )
                    if (!state.isNew) {
                        ThreadsTextField(
                            value = state.reason,
                            onValueChange = viewModel::onReasonChange,
                            label = "Reason for changes",
                            placeholder = "What changed on this receive",
                            enabled = !state.saving,
                        )
                    }
                    Spacer(Modifier.size(4.dp))
                    PrimaryButton(
                        text = if (state.isNew) "Save receive" else "Save changes",
                        onClick = { viewModel.save() },
                        modifier = Modifier.fillMaxWidth(),
                        loading = state.saving,
                    )
                    Spacer(Modifier.size(16.dp))
                }
            }
        }
    }

    if (showDiscard) {
        DiscardChangesDialog(
            onDiscard = {
                showDiscard = false
                onBack()
            },
            onKeepEditing = { showDiscard = false },
        )
    }

    val pendingClose = state.pendingCloseConfirm
    if (pendingClose != null) {
        ThreadsConfirmDialog(
            title = "Close linked Job Work Challans?",
            text = "${Formats.fmtKg(pendingClose)} kg is still pending at the worker after this receive. Closing the linked Job Work Challans is still allowed.",
            confirmLabel = "Close and save receive",
            onConfirm = viewModel::confirmCloseAndSave,
            onDismiss = viewModel::dismissCloseConfirm,
        )
    }

    val draft = sheetRow
    if (draft != null) {
        ModalBottomSheet(
            onDismissRequest = { sheetRow = null },
            sheetState = sheetState,
            containerColor = colors.card,
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState())
                    .imePadding()
                    .padding(horizontal = 20.dp)
                    .padding(bottom = 24.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Text(
                    if (sheetIsNew) "Add row" else "Edit row ${state.rows.indexOfFirst { it.key == draft.key } + 1}",
                    style = MaterialTheme.typography.titleLarge,
                    color = colors.foreground,
                )
                ReceiveRowFields(
                    row = draft,
                    enabled = !state.saving,
                    tareItems = state.tareItems,
                    qualityOptions = qualityOptions,
                    colorOptions = colorOptions,
                    errors = sheetErrors,
                    onChange = { updated ->
                        sheetRow = updated
                        sheetErrors = sheetErrors - changedReceiveKeys(draft, updated)
                    },
                )
                PrimaryButton(
                    text = if (sheetIsNew) "Add row" else "Save changes",
                    onClick = {
                        val errors = JobWorkRules.validateReceiveRow(draft, state.tareItems)
                        if (errors.isNotEmpty()) {
                            sheetErrors = errors
                        } else {
                            if (sheetIsNew) viewModel.addRow(draft) else viewModel.updateRow(draft.key, draft)
                            sheetRow = null
                        }
                    },
                    modifier = Modifier.fillMaxWidth(),
                )
                if (sheetIsNew) {
                    SecondaryButton(
                        text = "Add & next",
                        onClick = {
                            val errors = JobWorkRules.validateReceiveRow(draft, state.tareItems)
                            if (errors.isNotEmpty()) {
                                sheetErrors = errors
                            } else {
                                viewModel.addRow(draft)
                                sheetRow = ReceiveRowDraft()
                                sheetErrors = emptyMap()
                            }
                        },
                        icon = ThreadsIcons.Add,
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
            }
        }
    }
}

private data class ReceiveTotals(
    val rows: Int,
    val goodKg: Double,
    val rejectKg: Double,
    val cones: Int,
    val grossKg: Double,
    val lessKg: Double,
    val netKg: Double,
    val hasNegativeNet: Boolean,
)

private fun changedReceiveKeys(before: ReceiveRowDraft, after: ReceiveRowDraft): Set<String> = buildSet {
    if (before.boxNo != after.boxNo) add("boxNo")
    if (before.lotNo != after.lotNo) add("lotNo")
    if (before.denier != after.denier) add("denier")
    if (before.bags != after.bags) add("bags")
    if (before.cones != after.cones) add("cones")
    if (before.grossKg != after.grossKg) {
        add("grossKg")
        add("netKg")
    }
    if (before.baseTareKg != after.baseTareKg) {
        add("baseTareKg")
        add("netKg")
    }
    if (before.lessKg != after.lessKg) {
        add("lessKg")
        add("netKg")
    }
    if (before.rejectNote != after.rejectNote) add("rejectNote")
}

@Composable
private fun SummaryCell(label: String, value: String, sub: String?, modifier: Modifier = Modifier) {
    val colors = LocalThreadsColors.current
    Column(modifier = modifier, verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Text(label, style = MaterialTheme.typography.labelSmall, color = colors.mutedForeground)
        Text(value, style = MaterialTheme.typography.titleSmall, color = colors.foreground)
        if (sub != null) {
            Text(sub, style = MaterialTheme.typography.labelSmall, color = colors.mutedForeground)
        }
    }
}

@Composable
private fun PendingSendRow(
    send: JobWorkSendRecordDto,
    checked: Boolean,
    onToggle: () -> Unit,
) {
    val colors = LocalThreadsColors.current
    val pendingKg = JobWorkMath.roundKg3(
        maxOf(0.0, send.totalNetKg - ((send.receivedGoodKg ?: 0.0) + (send.receivedRejectKg ?: 0.0))),
    )
    val lots = send.rows.map { it.lotNo }.filter { it.isNotBlank() }.distinct().joinToString(", ")
    val deniers = send.rows.map { it.denier }.filter { it.isNotBlank() }.distinct().joinToString(", ")
    ThreadsCheckboxRow(
        checked = checked,
        onCheckedChange = { onToggle() },
        label = "${send.sendNo} · ${send.jobWorkerName}",
    )
    val facts = listOfNotNull(
        Formats.fmtDay(send.date),
        "${Formats.fmtKg(send.totalNetKg)} kg sent",
        "${Formats.fmtKg(pendingKg)} kg pending",
        "${Formats.fmtInt(send.totalCones)} cones",
        lots.takeIf { it.isNotBlank() },
        deniers.takeIf { it.isNotBlank() },
    ).joinToString(" · ")
    Text(
        facts,
        style = MaterialTheme.typography.bodySmall,
        color = colors.mutedForeground,
        modifier = Modifier.padding(start = 40.dp, bottom = 4.dp),
    )
}

@Composable
private fun ReceiveRowFields(
    row: ReceiveRowDraft,
    enabled: Boolean,
    tareItems: List<TareItemSnapshotDto>,
    qualityOptions: List<PickerOption>,
    colorOptions: List<PickerOption>,
    errors: Map<String, String>,
    onChange: (ReceiveRowDraft) -> Unit,
) {
    val colors = LocalThreadsColors.current
    val metrics = remember(row, tareItems) { JobWorkRules.receiveRowMetrics(row, tareItems) }
    val breakdown = metrics.breakdown
    val tareValue = JobWorkRules.tareInputValue(row, breakdown)
    val netProblem = errors["netKg"] != null
    val grossInvalid = errors["grossKg"] != null || (netProblem && row.lessKg == null)
    val lessInvalid = errors["lessKg"] != null || (netProblem && row.lessKg != null)
    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        ThreadsTextField(
            value = row.boxNo,
            onValueChange = { onChange(row.copy(boxNo = it.take(32))) },
            label = "Box number",
            placeholder = "Optional",
            enabled = enabled,
            modifier = Modifier.weight(1f),
        )
        ThreadsTextField(
            value = row.lotNo,
            onValueChange = { onChange(row.copy(lotNo = it.take(60))) },
            label = "Lot number",
            placeholder = "e.g. KS-1048",
            enabled = enabled,
            isError = errors["lotNo"] != null,
            supportingText = errors["lotNo"],
            modifier = Modifier.weight(1f),
        )
    }
    ThreadsPickerField(
        label = "Denier / quality",
        selectedId = row.denier.takeIf { it.isNotBlank() },
        options = qualityOptions,
        onSelect = { id -> onChange(row.copy(denier = id.orEmpty())) },
        placeholder = "Choose denier",
        enabled = enabled,
        isError = errors["denier"] != null,
        errorText = errors["denier"],
        searchPlaceholder = "Search denier or quality",
    )
    ThreadsPickerField(
        label = "Color",
        selectedId = row.colorId,
        options = colorOptions,
        onSelect = { id ->
            val label = id?.let { colorId -> colorOptions.firstOrNull { it.id == colorId }?.name }.orEmpty()
            onChange(row.copy(colorId = id, colorLabel = label))
        },
        placeholder = "Undyed / Raw",
        enabled = enabled,
        optional = true,
        clearLabel = "Undyed / Raw",
        searchPlaceholder = "Search colors",
    )
    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        ThreadsTextField(
            value = row.grossKg,
            onValueChange = { onChange(row.copy(grossKg = it)) },
            label = "Gross weight",
            enabled = enabled,
            isError = grossInvalid,
            supportingText = errors["grossKg"],
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
            trailingIcon = { Text("kg", style = MaterialTheme.typography.labelMedium, color = colors.mutedForeground) },
            modifier = Modifier.weight(1f),
        )
        ThreadsTextField(
            value = row.baseTareKg,
            onValueChange = { onChange(row.copy(baseTareKg = it)) },
            label = "Base tare",
            placeholder = "0",
            enabled = enabled,
            isError = errors["baseTareKg"] != null,
            supportingText = errors["baseTareKg"],
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
            trailingIcon = { Text("kg", style = MaterialTheme.typography.labelMedium, color = colors.mutedForeground) },
            modifier = Modifier.weight(1f),
        )
    }
    ThreadsTextField(
        value = tareValue,
        onValueChange = { onChange(row.copy(lessKg = it)) },
        label = "Tare weight",
        placeholder = "0",
        enabled = enabled,
        isError = lessInvalid,
        supportingText = errors["lessKg"] ?: errors["netKg"],
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
        trailingIcon = { Text("kg", style = MaterialTheme.typography.labelMedium, color = colors.mutedForeground) },
    )
    if (breakdown.mode == "direct" && breakdown.formulaLessKg > 0) {
        TextButton(onClick = { onChange(row.copy(lessKg = null)) }, enabled = enabled) {
            Text("Use formula (${Formats.fmtKg(breakdown.formulaLessKg)} kg)")
        }
    } else if (breakdown.mode == "formula" && (breakdown.items.isNotEmpty() || breakdown.baseTareKg > 0)) {
        val parts = buildList {
            breakdown.items.forEach { item -> add("${item.label} ${Formats.fmtKg(item.totalKg)} kg") }
            if (breakdown.baseTareKg > 0) add("Base ${Formats.fmtKg(breakdown.baseTareKg)} kg")
        }
        Text(
            "Tare: ${parts.joinToString(", ")}",
            style = MaterialTheme.typography.bodySmall,
            color = colors.mutedForeground,
        )
    }
    ThreadsTextField(
        value = metrics.netKg?.let { Formats.fmtKg(it) } ?: "-",
        onValueChange = {},
        label = "Net weight",
        enabled = false,
        trailingIcon = { Text("kg", style = MaterialTheme.typography.labelMedium, color = colors.mutedForeground) },
    )
    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        ThreadsTextField(
            value = row.bags,
            onValueChange = { onChange(row.copy(bags = it)) },
            label = "Bags",
            enabled = enabled,
            isError = errors["bags"] != null,
            supportingText = errors["bags"],
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
            trailingIcon = { Text("bags", style = MaterialTheme.typography.labelMedium, color = colors.mutedForeground) },
            modifier = Modifier.weight(1f),
        )
        ThreadsTextField(
            value = row.cones,
            onValueChange = { onChange(row.copy(cones = it)) },
            label = "Cones",
            enabled = enabled,
            isError = errors["cones"] != null,
            supportingText = errors["cones"],
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
            trailingIcon = { Text("cones", style = MaterialTheme.typography.labelMedium, color = colors.mutedForeground) },
            modifier = Modifier.weight(1f),
        )
    }
    ThreadsCheckboxRow(
        checked = row.isReject,
        onCheckedChange = { onChange(row.copy(isReject = it)) },
        label = "Mark as reject",
        enabled = enabled,
    )
    if (row.isReject) {
        ThreadsTextField(
            value = row.rejectNote,
            onValueChange = { onChange(row.copy(rejectNote = it.take(160))) },
            label = "Reject note",
            placeholder = "e.g. oil stain",
            enabled = enabled,
            isError = errors["rejectNote"] != null,
            supportingText = errors["rejectNote"],
        )
    }
}

@Composable
private fun ReceiveRowCard(
    row: ReceiveRowDraft,
    index: Int,
    canRemove: Boolean,
    enabled: Boolean,
    tareItems: List<TareItemSnapshotDto>,
    qualityOptions: List<PickerOption>,
    colorOptions: List<PickerOption>,
    errors: Map<String, String>,
    onChange: (ReceiveRowDraft) -> Unit,
    onRemove: () -> Unit,
) {
    val colors = LocalThreadsColors.current
    ThreadsCard(modifier = Modifier.fillMaxWidth(), contentPadding = PaddingValues(14.dp)) {
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("Row ${index + 1}", style = MaterialTheme.typography.titleSmall, color = colors.foreground, modifier = Modifier.weight(1f))
                if (row.isReject) {
                    com.katariasyntex.bizapp.threads.core.designsystem.StatusBadge("Reject", Tone.Warning)
                }
                if (canRemove) {
                    IconButton(onClick = onRemove, enabled = enabled) {
                        Icon(ThreadsIcons.Delete, contentDescription = "Remove row ${index + 1}", tint = colors.mutedForeground)
                    }
                }
            }
            ReceiveRowFields(
                row = row,
                enabled = enabled,
                tareItems = tareItems,
                qualityOptions = qualityOptions,
                colorOptions = colorOptions,
                errors = errors,
                onChange = onChange,
            )
        }
    }
}

@Composable
private fun ReceiveRowSummaryCard(
    row: ReceiveRowDraft,
    index: Int,
    tareItems: List<TareItemSnapshotDto>,
    colorOptions: List<PickerOption>,
    error: String?,
    onEdit: () -> Unit,
    onRemove: () -> Unit,
) {
    val colors = LocalThreadsColors.current
    val weights = remember(row, tareItems) { JobWorkRules.receiveRowMetrics(row, tareItems) }
    val blank = JobWorkMath.isBlankReceiveRow(
        row.boxNo, row.lotNo, row.denier, row.colorId, row.bags, row.cones,
        row.grossKg, row.baseTareKg, row.lessKg, row.isReject, row.rejectNote,
    )
    val colorText = if (row.colorId != null) {
        colorOptions.firstOrNull { it.id == row.colorId }?.name ?: row.colorLabel
    } else {
        "Undyed / Raw"
    }
    ThreadsCard(onClick = onEdit, modifier = Modifier.fillMaxWidth(), contentPadding = PaddingValues(14.dp)) {
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("Row ${index + 1}", style = MaterialTheme.typography.titleSmall, color = colors.foreground, modifier = Modifier.weight(1f))
                if (row.isReject) {
                    com.katariasyntex.bizapp.threads.core.designsystem.StatusBadge("Reject", Tone.Warning)
                }
                if (!blank && weights.netKg != null) {
                    Text("${Formats.fmtKg(weights.netKg)} kg net", style = MaterialTheme.typography.titleSmall, color = colors.foreground)
                }
                IconButton(onClick = onRemove) {
                    Icon(ThreadsIcons.Delete, contentDescription = "Remove row ${index + 1}", tint = colors.mutedForeground)
                }
            }
            if (blank) {
                Text("Lot, denier and weight not entered yet", style = MaterialTheme.typography.bodySmall, color = colors.mutedForeground)
            } else {
                val facts = buildList {
                    if (row.boxNo.isNotBlank()) add("Box ${row.boxNo}")
                    if (row.lotNo.isNotBlank()) add("Lot ${row.lotNo}")
                    add(row.denier.ifBlank { "No denier" })
                    add(colorText)
                    if (weights.cones > 0) add("${weights.cones} cones")
                    if (row.isReject && row.rejectNote.isNotBlank()) add("Note: ${row.rejectNote.trim()}")
                }
                Text(facts.joinToString(" · "), style = MaterialTheme.typography.bodySmall, color = colors.mutedForeground)
            }
            if (error != null) {
                Text(error, style = MaterialTheme.typography.bodySmall, color = colors.destructive)
            }
        }
    }
}

package com.katariasyntex.bizapp.threads.feature.challans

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
import com.katariasyntex.bizapp.threads.core.designsystem.DiscardChangesDialog
import com.katariasyntex.bizapp.threads.core.designsystem.DisclosureSection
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
import com.katariasyntex.bizapp.threads.core.designsystem.ThreadsDateField
import com.katariasyntex.bizapp.threads.core.designsystem.ThreadsIcons
import com.katariasyntex.bizapp.threads.core.designsystem.ThreadsPickerField
import com.katariasyntex.bizapp.threads.core.designsystem.ThreadsTextField
import com.katariasyntex.bizapp.threads.core.designsystem.TotalsStrip
import com.katariasyntex.bizapp.threads.core.network.TareItemSnapshotDto
import com.katariasyntex.bizapp.threads.core.util.Formats
import com.katariasyntex.bizapp.threads.core.util.JobWorkMath

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ChallanFormScreen(
    challanId: String?,
    draftId: String?,
    initialOrderId: String?,
    companyId: String?,
    online: Boolean,
    onBack: () -> Unit,
    onSaved: (id: String, printAfterSave: Boolean) -> Unit,
    onDraftSaved: () -> Unit,
    viewModel: ChallanFormViewModel = hiltViewModel(),
) {
    val colors = LocalThreadsColors.current
    val state by viewModel.state.collectAsStateWithLifecycle()
    val wide = LocalConfiguration.current.screenWidthDp >= 600
    var showDiscard by remember { mutableStateOf(false) }
    var sheetRow by remember { mutableStateOf<ChallanRowDraft?>(null) }
    var sheetIsNew by remember { mutableStateOf(false) }
    var sheetErrors by remember { mutableStateOf<Map<String, String>>(emptyMap()) }
    var tareExpanded by remember { mutableStateOf(false) }
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)

    LaunchedEffect(challanId, draftId, initialOrderId, companyId) {
        viewModel.load(challanId, draftId, initialOrderId, companyId, startWithRow = wide)
    }
    LaunchedEffect(state.savedId) {
        state.savedId?.let { id -> onSaved(id, state.printAfterSave) }
    }
    LaunchedEffect(state.draftSaved) {
        if (state.draftSaved) onDraftSaved()
    }

    val requestBack: () -> Unit = {
        when {
            state.saving || state.draftSaving -> Unit
            state.dirty -> showDiscard = true
            else -> onBack()
        }
    }
    BackHandler { requestBack() }

    val partyOptions = remember(state.parties, state.savedPartyId, state.savedPartyName) {
        val options = state.parties
            .sortedBy { it.name.lowercase() }
            .map { PickerOption(it.id, it.name) }
            .toMutableList()
        val savedId = state.savedPartyId
        if (savedId != null && options.none { it.id == savedId }) {
            options.add(0, PickerOption(savedId, state.savedPartyName?.takeIf { it.isNotBlank() } ?: "Party"))
        }
        options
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
    val locationOptions = remember(state.parties, state.partyId, state.savedPartyId, state.savedLocationId, state.savedLocationLabel, state.deliveryLocationId, state.partyMastersLoaded) {
        state.partyLocations().map { PickerOption(it.id, it.address) }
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
    val typeOptions = remember(state.customSeriesSettings) {
        state.typeItems().map { (value, label) -> PickerOption(value, label) }
    }
    val tareOptions = remember(state.tareOptions, state.tareItems) {
        state.tareOptionsWithSelected()
    }
    val activeLocationId = state.activeLocationId()

    val totals = remember(state.rows, state.tareItems) {
        var totalBags = 0
        var totalCones = 0
        var totalGross = 0.0
        var totalLess = 0.0
        var totalNet = 0.0
        var hasNegative = false
        state.rows.forEach { row ->
            val metrics = ChallanRules.rowMetrics(row, state.tareItems)
            totalBags += metrics.bags
            totalCones += metrics.cones
            if (metrics.grossKg == null) return@forEach
            totalGross += metrics.grossKg
            totalLess += metrics.lessKg
            totalNet += metrics.netKg ?: 0.0
            if (metrics.negativeNet) hasNegative = true
        }
        ChallanTotals(
            rows = state.rows.size,
            bags = totalBags,
            cones = totalCones,
            grossKg = JobWorkMath.roundKg3(totalGross),
            lessKg = JobWorkMath.roundKg3(totalLess),
            netKg = JobWorkMath.roundKg3(totalNet),
            hasNegativeNet = hasNegative,
        )
    }
    val hasRowValues = remember(state.rows) { state.rows.any { !ChallanRules.isBlankRow(it) } }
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
                state.title,
                style = MaterialTheme.typography.titleMedium,
                color = colors.foreground,
                modifier = Modifier.weight(1f),
            )
        }
        when {
            state.loading -> LoadingState("Loading challan…", modifier = Modifier.fillMaxWidth())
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
                                label = "Challan date",
                                value = state.date,
                                onChange = viewModel::onDateChange,
                                enabled = !state.saving && !state.draftSaving,
                                isError = state.headerErrors["date"] != null,
                                errorText = state.headerErrors["date"],
                                modifier = Modifier.weight(1f),
                            )
                            ThreadsPickerField(
                                label = "Challan type",
                                selectedId = state.typeSelectValue(),
                                options = typeOptions,
                                onSelect = { value -> if (value != null) viewModel.onChallanTypeSelect(value) },
                                placeholder = "Choose challan type",
                                enabled = !state.isEditingChallan && !state.saving && !state.draftSaving,
                                searchable = false,
                                modifier = Modifier.weight(1f),
                            )
                        }
                        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            ThreadsPickerField(
                                label = "Party",
                                selectedId = state.partyId,
                                options = partyOptions,
                                onSelect = viewModel::onPartyChange,
                                placeholder = "Choose party",
                                enabled = !state.saving && !state.draftSaving,
                                isError = state.headerErrors["partyId"] != null,
                                errorText = state.headerErrors["partyId"],
                                searchPlaceholder = "Search parties",
                                modifier = Modifier.weight(1f),
                            )
                            ThreadsPickerField(
                                label = "Delivery address",
                                selectedId = activeLocationId.takeIf { it != ChallanRules.NONE_LOCATION },
                                options = locationOptions,
                                onSelect = { id -> viewModel.onDeliveryLocationChange(id ?: ChallanRules.NONE_LOCATION) },
                                placeholder = when {
                                    state.partyId == null -> "Choose party first"
                                    locationOptions.isEmpty() -> "No saved addresses"
                                    else -> "Use party address"
                                },
                                enabled = state.partyId != null && !state.saving && !state.draftSaving,
                                optional = locationOptions.isNotEmpty(),
                                clearLabel = "Use party address",
                                searchPlaceholder = "Search addresses",
                                modifier = Modifier.weight(1f),
                            )
                        }
                        if (state.challanType != "custom") {
                            ThreadsPickerField(
                                label = "Order",
                                selectedId = state.orderId,
                                options = orderPickerOptions,
                                onSelect = viewModel::onOrderChange,
                                placeholder = "Choose order",
                                enabled = !state.saving && !state.draftSaving,
                                optional = true,
                                clearLabel = "None",
                                searchPlaceholder = "Search orders",
                                hasMore = state.orderOptionsNext != null,
                                loadingMore = state.orderOptionsLoading,
                                onLoadMore = viewModel::loadMoreOrderOptions,
                                onSearchChange = viewModel::onOrderSearchChange,
                            )
                        }
                    } else {
                        ThreadsDateField(
                            label = "Challan date",
                            value = state.date,
                            onChange = viewModel::onDateChange,
                            enabled = !state.saving && !state.draftSaving,
                            isError = state.headerErrors["date"] != null,
                            errorText = state.headerErrors["date"],
                        )
                        ThreadsPickerField(
                            label = "Challan type",
                            selectedId = state.typeSelectValue(),
                            options = typeOptions,
                            onSelect = { value -> if (value != null) viewModel.onChallanTypeSelect(value) },
                            placeholder = "Choose challan type",
                            enabled = !state.isEditingChallan && !state.saving && !state.draftSaving,
                            searchable = false,
                        )
                        ThreadsPickerField(
                            label = "Party",
                            selectedId = state.partyId,
                            options = partyOptions,
                            onSelect = viewModel::onPartyChange,
                            placeholder = "Choose party",
                            enabled = !state.saving && !state.draftSaving,
                            isError = state.headerErrors["partyId"] != null,
                            errorText = state.headerErrors["partyId"],
                            searchPlaceholder = "Search parties",
                        )
                        ThreadsPickerField(
                            label = "Delivery address",
                            selectedId = activeLocationId.takeIf { it != ChallanRules.NONE_LOCATION },
                            options = locationOptions,
                            onSelect = { id -> viewModel.onDeliveryLocationChange(id ?: ChallanRules.NONE_LOCATION) },
                            placeholder = when {
                                state.partyId == null -> "Choose party first"
                                locationOptions.isEmpty() -> "No saved addresses"
                                else -> "Use party address"
                            },
                            enabled = state.partyId != null && !state.saving && !state.draftSaving,
                            optional = locationOptions.isNotEmpty(),
                            clearLabel = "Use party address",
                            searchPlaceholder = "Search addresses",
                        )
                        if (state.challanType != "custom") {
                            ThreadsPickerField(
                                label = "Order",
                                selectedId = state.orderId,
                                options = orderPickerOptions,
                                onSelect = viewModel::onOrderChange,
                                placeholder = "Choose order",
                                enabled = !state.saving && !state.draftSaving,
                                optional = true,
                                clearLabel = "None",
                                searchPlaceholder = "Search orders",
                                hasMore = state.orderOptionsNext != null,
                                loadingMore = state.orderOptionsLoading,
                                onLoadMore = viewModel::loadMoreOrderOptions,
                                onSearchChange = viewModel::onOrderSearchChange,
                            )
                        }
                    }
                    if (state.challanType == "custom") {
                        if (wide) {
                            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                                ThreadsTextField(
                                    value = state.customHeading,
                                    onValueChange = viewModel::onCustomHeadingChange,
                                    label = "Custom heading",
                                    placeholder = "e.g. Sample dispatch challan",
                                    enabled = !state.saving && !state.draftSaving,
                                    isError = state.headerErrors["customHeading"] != null,
                                    supportingText = state.headerErrors["customHeading"],
                                    modifier = Modifier.weight(1f),
                                )
                                ThreadsTextField(
                                    value = state.pickedSeries ?: state.customSeries,
                                    onValueChange = viewModel::onCustomSeriesChange,
                                    label = "Series code",
                                    placeholder = "e.g. SMP/26",
                                    enabled = !state.saving && !state.draftSaving && !state.isEditingChallan && state.pickedSeries == null,
                                    isError = state.headerErrors["customSeries"] != null,
                                    supportingText = state.headerErrors["customSeries"],
                                    modifier = Modifier.weight(1f),
                                )
                            }
                        } else {
                            ThreadsTextField(
                                value = state.customHeading,
                                onValueChange = viewModel::onCustomHeadingChange,
                                label = "Custom heading",
                                placeholder = "e.g. Sample dispatch challan",
                                enabled = !state.saving && !state.draftSaving,
                                isError = state.headerErrors["customHeading"] != null,
                                supportingText = state.headerErrors["customHeading"],
                            )
                            ThreadsTextField(
                                value = state.pickedSeries ?: state.customSeries,
                                onValueChange = viewModel::onCustomSeriesChange,
                                label = "Series code",
                                placeholder = "e.g. SMP/26",
                                enabled = !state.saving && !state.draftSaving && !state.isEditingChallan && state.pickedSeries == null,
                                isError = state.headerErrors["customSeries"] != null,
                                supportingText = state.headerErrors["customSeries"],
                            )
                        }
                    }

                    SectionHeading(title = "Challan items")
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
                                        enabled = !state.saving && !state.draftSaving,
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
                    if (hasRowValues) {
                        TotalsStrip(
                            items = listOf(
                                "Items" to Formats.fmtInt(totals.rows),
                                "Bags" to Formats.fmtInt(totals.bags),
                                "Cones" to Formats.fmtInt(totals.cones),
                                "Gross" to "${Formats.fmtKg(totals.grossKg)} kg",
                                "Tare" to "${Formats.fmtKg(totals.lessKg)} kg",
                                "Total net" to "${Formats.fmtKg(totals.netKg)} kg",
                            ),
                            warning = if (totals.hasNegativeNet) "An item has more tare weight than gross weight. Check its weights." else null,
                        )
                    }
                    if (state.rowsError != null) {
                        Text(state.rowsError ?: "", style = MaterialTheme.typography.bodySmall, color = colors.destructive)
                    }
                    if (wide) {
                        state.rows.forEachIndexed { index, row ->
                            ChallanRowCard(
                                row = row,
                                index = index,
                                canRemove = state.rows.size > 1,
                                enabled = !state.saving && !state.draftSaving,
                                qualityOptions = qualityOptions,
                                colorOptions = colorOptions,
                                tareItems = state.tareItems,
                                errors = state.rowErrors[row.key].orEmpty(),
                                onChange = { updated -> viewModel.updateRow(row.key, updated) },
                                onRemove = { viewModel.removeRow(row.key) },
                            )
                        }
                    } else {
                        state.rows.forEachIndexed { index, row ->
                            ChallanRowSummaryCard(
                                row = row,
                                index = index,
                                colorOptions = colorOptions,
                                tareItems = state.tareItems,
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
                        text = "Add item",
                        onClick = {
                            if (wide) {
                                viewModel.addRow()
                            } else {
                                sheetRow = ChallanRowDraft()
                                sheetIsNew = true
                                sheetErrors = emptyMap()
                            }
                        },
                        icon = ThreadsIcons.Add,
                        enabled = state.rows.size < 100 && !state.saving && !state.draftSaving,
                    )
                    ThreadsTextField(
                        value = state.remarks,
                        onValueChange = viewModel::onRemarksChange,
                        label = "Remarks",
                        placeholder = "Delivery instructions or notes",
                        enabled = !state.saving && !state.draftSaving,
                        singleLine = false,
                        maxLines = 3,
                    )
                    if (state.isEditingChallan) {
                        ThreadsTextField(
                            value = state.reason,
                            onValueChange = viewModel::onReasonChange,
                            label = "Reason for changes",
                            placeholder = "Explain what changed on this challan",
                            enabled = !state.saving && !state.draftSaving,
                            isError = state.headerErrors["reason"] != null,
                            supportingText = state.headerErrors["reason"],
                        )
                    }
                    if (!state.isEditingChallan) {
                        SecondaryButton(
                            text = if (state.draftSaving) "Saving draft…" else "Save draft",
                            onClick = viewModel::saveDraft,
                            enabled = !state.saving && !state.draftSaving,
                            loading = state.draftSaving,
                            modifier = Modifier.fillMaxWidth(),
                        )
                    }
                    SecondaryButton(
                        text = "Save & print",
                        onClick = { viewModel.save(printAfterSave = true) },
                        enabled = !state.saving && !state.draftSaving,
                        loading = state.saving && state.printAfterSave,
                        icon = ThreadsIcons.Print,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    PrimaryButton(
                        text = if (state.isEditingChallan) "Save changes" else "Save challan",
                        onClick = { viewModel.save(printAfterSave = false) },
                        modifier = Modifier.fillMaxWidth(),
                        loading = state.saving && !state.printAfterSave,
                        enabled = !state.saving && !state.draftSaving,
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
                    if (sheetIsNew) "Add item" else "Edit item ${state.rows.indexOfFirst { it.key == draft.key } + 1}",
                    style = MaterialTheme.typography.titleLarge,
                    color = colors.foreground,
                )
                ChallanRowFields(
                    row = draft,
                    enabled = !state.saving && !state.draftSaving,
                    qualityOptions = qualityOptions,
                    colorOptions = colorOptions,
                    tareItems = state.tareItems,
                    errors = sheetErrors,
                    onChange = { updated ->
                        sheetRow = updated
                        sheetErrors = sheetErrors - changedChallanKeys(draft, updated)
                    },
                )
                PrimaryButton(
                    text = if (sheetIsNew) "Add item" else "Save changes",
                    onClick = {
                        val errors = ChallanRules.validateRow(draft, state.tareItems)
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
                            val errors = ChallanRules.validateRow(draft, state.tareItems)
                            if (errors.isNotEmpty()) {
                                sheetErrors = errors
                            } else {
                                viewModel.addRow(draft)
                                sheetRow = ChallanRowDraft()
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

private data class ChallanTotals(
    val rows: Int,
    val bags: Int,
    val cones: Int,
    val grossKg: Double,
    val lessKg: Double,
    val netKg: Double,
    val hasNegativeNet: Boolean,
)

private fun changedChallanKeys(before: ChallanRowDraft, after: ChallanRowDraft): Set<String> = buildSet {
    if (before.boxNo != after.boxNo || before.lotNo != after.lotNo) add("lotNo")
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
}

@Composable
private fun ChallanRowFields(
    row: ChallanRowDraft,
    enabled: Boolean,
    qualityOptions: List<PickerOption>,
    colorOptions: List<PickerOption>,
    tareItems: List<TareItemSnapshotDto>,
    errors: Map<String, String>,
    onChange: (ChallanRowDraft) -> Unit,
) {
    val colors = LocalThreadsColors.current
    val metrics = remember(row, tareItems) { ChallanRules.rowMetrics(row, tareItems) }
    val breakdown = metrics.breakdown
    val tareValue = ChallanRules.tareInputValue(row, breakdown)
    val lessInvalid = errors["lessKg"] != null || errors["netKg"] != null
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
            isError = errors["grossKg"] != null,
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
        isError = errors["netKg"] != null,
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
}

@Composable
private fun ChallanRowCard(
    row: ChallanRowDraft,
    index: Int,
    canRemove: Boolean,
    enabled: Boolean,
    qualityOptions: List<PickerOption>,
    colorOptions: List<PickerOption>,
    tareItems: List<TareItemSnapshotDto>,
    errors: Map<String, String>,
    onChange: (ChallanRowDraft) -> Unit,
    onRemove: () -> Unit,
) {
    val colors = LocalThreadsColors.current
    ThreadsCard(modifier = Modifier.fillMaxWidth(), contentPadding = PaddingValues(14.dp)) {
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("Item ${index + 1}", style = MaterialTheme.typography.titleSmall, color = colors.foreground, modifier = Modifier.weight(1f))
                if (canRemove) {
                    IconButton(onClick = onRemove, enabled = enabled) {
                        Icon(ThreadsIcons.Delete, contentDescription = "Remove item ${index + 1}", tint = colors.mutedForeground)
                    }
                }
            }
            ChallanRowFields(
                row = row,
                enabled = enabled,
                qualityOptions = qualityOptions,
                colorOptions = colorOptions,
                tareItems = tareItems,
                errors = errors,
                onChange = onChange,
            )
        }
    }
}

@Composable
private fun ChallanRowSummaryCard(
    row: ChallanRowDraft,
    index: Int,
    colorOptions: List<PickerOption>,
    tareItems: List<TareItemSnapshotDto>,
    error: String?,
    onEdit: () -> Unit,
    onRemove: () -> Unit,
) {
    val colors = LocalThreadsColors.current
    val metrics = remember(row, tareItems) { ChallanRules.rowMetrics(row, tareItems) }
    val blank = ChallanRules.isBlankRow(row)
    val colorText = if (row.colorId != null) {
        colorOptions.firstOrNull { it.id == row.colorId }?.name ?: row.colorLabel
    } else {
        "Undyed / Raw"
    }
    ThreadsCard(onClick = onEdit, modifier = Modifier.fillMaxWidth(), contentPadding = PaddingValues(14.dp)) {
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("Item ${index + 1}", style = MaterialTheme.typography.titleSmall, color = colors.foreground, modifier = Modifier.weight(1f))
                if (metrics.netKg != null) {
                    Text("${Formats.fmtKg(metrics.netKg)} kg net", style = MaterialTheme.typography.titleSmall, color = colors.foreground)
                }
                IconButton(onClick = onRemove) {
                    Icon(ThreadsIcons.Delete, contentDescription = "Remove item ${index + 1}", tint = colors.mutedForeground)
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
                    if (metrics.bags > 0) add("${metrics.bags} bags")
                    if (metrics.cones > 0) add("${metrics.cones} cones")
                }
                Text(facts.joinToString(" · "), style = MaterialTheme.typography.bodySmall, color = colors.mutedForeground)
            }
            if (error != null) {
                Text(error, style = MaterialTheme.typography.bodySmall, color = colors.destructive)
            }
        }
    }
}

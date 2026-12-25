package com.katariasyntex.bizapp.threads.feature.orders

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
import com.katariasyntex.bizapp.threads.core.designsystem.ErrorState
import com.katariasyntex.bizapp.threads.core.designsystem.LoadingState
import com.katariasyntex.bizapp.threads.core.designsystem.LocalThreadsColors
import com.katariasyntex.bizapp.threads.core.designsystem.PickerOption
import com.katariasyntex.bizapp.threads.core.designsystem.PrimaryButton
import com.katariasyntex.bizapp.threads.core.designsystem.ScreenNotice
import com.katariasyntex.bizapp.threads.core.designsystem.SecondaryButton
import com.katariasyntex.bizapp.threads.core.designsystem.SectionHeading
import com.katariasyntex.bizapp.threads.core.designsystem.StatusBadge
import com.katariasyntex.bizapp.threads.core.designsystem.ThreadsCard
import com.katariasyntex.bizapp.threads.core.designsystem.ThreadsDateField
import com.katariasyntex.bizapp.threads.core.designsystem.ThreadsIcons
import com.katariasyntex.bizapp.threads.core.designsystem.ThreadsPickerField
import com.katariasyntex.bizapp.threads.core.designsystem.ThreadsTextField
import com.katariasyntex.bizapp.threads.core.designsystem.Tone
import com.katariasyntex.bizapp.threads.core.network.OrderRecordDto
import com.katariasyntex.bizapp.threads.core.util.Formats

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun OrderFormScreen(
    orderId: String?,
    companyId: String?,
    online: Boolean,
    onBack: () -> Unit,
    onSaved: (OrderRecordDto) -> Unit,
    viewModel: OrderFormViewModel = hiltViewModel(),
) {
    val colors = LocalThreadsColors.current
    val state by viewModel.state.collectAsStateWithLifecycle()
    val wide = LocalConfiguration.current.screenWidthDp >= 600
    var showDiscard by remember { mutableStateOf(false) }
    var sheetLine by remember { mutableStateOf<OrderLineDraft?>(null) }
    var sheetIsNew by remember { mutableStateOf(false) }
    var sheetErrors by remember { mutableStateOf<Map<String, String>>(emptyMap()) }
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)

    LaunchedEffect(orderId, companyId) { viewModel.load(orderId, companyId, startWithLine = wide) }
    LaunchedEffect(state.saved) {
        state.savedOrder?.let(onSaved)
    }

    val requestBack: () -> Unit = {
        when {
            state.saving -> Unit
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
            options.add(0, PickerOption(savedId, state.savedPartyName?.takeIf { it.isNotBlank() } ?: "Unknown party"))
        }
        options
    }
    val selectedParty = remember(state.parties, state.partyId) {
        state.parties.firstOrNull { it.id == state.partyId && (it.kind == "party" || it.kind == null) }
    }
    val savedLocationId = state.savedLocationId
    val savedLocationAddress = state.savedLocationAddress
    val locationOptions = remember(selectedParty, state.savedPartyId, savedLocationId, savedLocationAddress, state.partyId) {
        val fromParty = selectedParty?.locations.orEmpty().map { PickerOption(it.id, it.address) }
        if (fromParty.isNotEmpty()) {
            fromParty
        } else if (
            savedLocationId != null &&
            state.partyId == state.savedPartyId &&
            !savedLocationAddress.isNullOrBlank()
        ) {
            listOf(PickerOption(savedLocationId, savedLocationAddress))
        } else {
            emptyList()
        }
    }
    val qualityOptions = remember(state.qualities) {
        state.qualities.map { PickerOption(it.name, it.name) }
    }
    val colorOptions = remember(state.colors, state.lines) {
        val options = state.colors
            .filter { it.kind == "color" || it.kind == null }
            .sortedBy { it.name.lowercase() }
            .map { PickerOption(it.id, it.name) }
            .toMutableList()
        state.lines.forEach { line ->
            val colorId = line.colorId
            val colorName = line.colorName
            if (colorId != null && !colorName.isNullOrBlank() && options.none { it.id == colorId }) {
                options.add(0, PickerOption(colorId, colorName))
            }
        }
        options
    }
    val jobWorkerOptions = remember(state.parties, state.lines) {
        val options = state.parties
            .sortedBy { it.name.lowercase() }
            .map { PickerOption(it.id, it.name) }
            .toMutableList()
        state.lines.forEach { line ->
            val workerId = line.jobWorkerId
            val workerName = line.jobWorkerName
            if (workerId != null && !workerName.isNullOrBlank() && options.none { it.id == workerId }) {
                options.add(0, PickerOption(workerId, workerName))
            }
        }
        options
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
                if (state.isNew) "New order" else "Edit ${state.orderNumber?.let { Formats.formatOrderNumber(it) } ?: "order"}",
                style = MaterialTheme.typography.titleMedium,
                color = colors.foreground,
                modifier = Modifier.weight(1f),
            )
        }
        when {
            state.loading -> LoadingState("Loading order…", modifier = Modifier.fillMaxWidth())
            state.loadError != null -> ErrorState(
                message = state.loadError ?: "",
                onRetry = viewModel::retryLoad,
                modifier = Modifier.fillMaxWidth(),
            )
            else -> Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.TopCenter) {
                Column(
                    modifier = Modifier
                        .fillMaxSize()
                        .widthIn(max = 900.dp)
                        .verticalScroll(rememberScrollState())
                        .imePadding()
                        .padding(horizontal = 16.dp, vertical = 8.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    if (state.revisionConflict) {
                        ScreenNotice(
                            text = "This order changed elsewhere. Reload it before saving again. Your unsaved changes will be replaced.",
                            actionLabel = "Reload order",
                            onAction = viewModel::reloadOrder,
                        )
                    }
                    if (state.error != null) {
                        ScreenNotice(text = state.error ?: "")
                    }
                    if (wide) {
                        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            ThreadsDateField(
                                label = "Order date",
                                value = state.date,
                                onChange = viewModel::onDateChange,
                                isError = state.errors["date"] != null,
                                errorText = state.errors["date"],
                                enabled = !state.saving,
                                modifier = Modifier.weight(1f),
                            )
                            ThreadsDateField(
                                label = "Due / Delivery date",
                                value = state.dueDate,
                                onChange = viewModel::onDueDateChange,
                                optional = true,
                                isError = state.errors["dueDate"] != null,
                                errorText = state.errors["dueDate"],
                                enabled = !state.saving,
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
                                enabled = !state.saving,
                                isError = state.errors["partyId"] != null,
                                errorText = state.errors["partyId"],
                                searchPlaceholder = "Search parties",
                                modifier = Modifier.weight(1f),
                            )
                            ThreadsPickerField(
                                label = "Delivery address",
                                selectedId = state.deliveryLocationId,
                                options = locationOptions,
                                onSelect = viewModel::onLocationChange,
                                placeholder = deliveryPlaceholder(state.partyId, locationOptions.size),
                                enabled = state.partyId != null && !state.saving,
                                optional = locationOptions.isNotEmpty(),
                                clearLabel = "None",
                                searchPlaceholder = "Search addresses",
                                modifier = Modifier.weight(1f),
                            )
                        }
                    } else {
                        ThreadsDateField(
                            label = "Order date",
                            value = state.date,
                            onChange = viewModel::onDateChange,
                            isError = state.errors["date"] != null,
                            errorText = state.errors["date"],
                            enabled = !state.saving,
                        )
                        ThreadsPickerField(
                            label = "Party",
                            selectedId = state.partyId,
                            options = partyOptions,
                            onSelect = viewModel::onPartyChange,
                            placeholder = "Choose party",
                            enabled = !state.saving,
                            isError = state.errors["partyId"] != null,
                            errorText = state.errors["partyId"],
                            searchPlaceholder = "Search parties",
                        )
                        ThreadsPickerField(
                            label = "Delivery address",
                            selectedId = state.deliveryLocationId,
                            options = locationOptions,
                            onSelect = viewModel::onLocationChange,
                            placeholder = deliveryPlaceholder(state.partyId, locationOptions.size),
                            enabled = state.partyId != null && !state.saving,
                            optional = locationOptions.isNotEmpty(),
                            clearLabel = "None",
                            searchPlaceholder = "Search addresses",
                        )
                        ThreadsDateField(
                            label = "Due / Delivery date",
                            value = state.dueDate,
                            onChange = viewModel::onDueDateChange,
                            optional = true,
                            isError = state.errors["dueDate"] != null,
                            errorText = state.errors["dueDate"],
                            enabled = !state.saving,
                        )
                    }
                    if (state.duplicates.isNotEmpty()) {
                        ScreenNotice(
                            tone = Tone.Warning,
                            text = "Possible duplicate: " +
                                state.duplicates.joinToString(", ") { match ->
                                    "${Formats.formatOrderNumber(match.orderNumber)} · ${match.denier} · " +
                                        (match.colorName?.takeIf { it.isNotBlank() } ?: "Undyed / Raw")
                                } +
                                ". You can still save.",
                        )
                    }
                    SectionHeading(title = "Items", count = state.lines.size.toString())
                    if (state.errors["lines"] != null) {
                        Text(
                            state.errors["lines"] ?: "",
                            style = MaterialTheme.typography.bodySmall,
                            color = colors.destructive,
                        )
                    }
                    if (wide) {
                        state.lines.forEachIndexed { index, line ->
                            OrderLineCard(
                                line = line,
                                index = index,
                                canRemove = state.lines.size > 1,
                                enabled = !state.saving,
                                qualityOptions = qualityOptions,
                                colorOptions = colorOptions,
                                jobWorkerOptions = jobWorkerOptions,
                                errors = state.errors.filterKeys { it.startsWith("lines.$index.") }
                                    .mapKeys { it.key.removePrefix("lines.$index.") },
                                onChange = { updated -> viewModel.updateLine(line.key, updated) },
                                onRemove = { viewModel.removeLine(line.key) },
                            )
                        }
                    } else {
                        state.lines.forEachIndexed { index, line ->
                            val lineError = state.errors.entries
                                .firstOrNull { it.key.startsWith("lines.$index.") }
                                ?.value
                            OrderLineSummaryCard(
                                line = line,
                                index = index,
                                colorOptions = colorOptions,
                                error = lineError,
                                onEdit = {
                                    sheetLine = line
                                    sheetIsNew = false
                                    sheetErrors = state.errors
                                        .filterKeys { it.startsWith("lines.$index.") }
                                        .mapKeys { it.key.removePrefix("lines.$index.") }
                                },
                                onRemove = { viewModel.removeLine(line.key) },
                            )
                        }
                    }
                    SecondaryButton(
                        text = "Add item",
                        onClick = {
                            if (wide) {
                                val last = state.lines.lastOrNull()
                                viewModel.addLine(
                                    OrderFormViewModel.newLineDraft(last?.jobWorkerId, last?.jobWorkerName),
                                )
                            } else {
                                val last = state.lines.lastOrNull()
                                sheetLine = OrderFormViewModel.newLineDraft(last?.jobWorkerId, last?.jobWorkerName)
                                sheetIsNew = true
                                sheetErrors = emptyMap()
                            }
                        },
                        icon = ThreadsIcons.Add,
                        enabled = state.lines.size < 100 && !state.saving,
                    )
                    ThreadsTextField(
                        value = state.notes,
                        onValueChange = viewModel::onNotesChange,
                        label = "Notes",
                        enabled = !state.saving,
                        singleLine = false,
                        maxLines = 5,
                        isError = state.errors["notes"] != null,
                        supportingText = state.errors["notes"],
                    )
                    Spacer(Modifier.size(4.dp))
                    PrimaryButton(
                        text = if (state.isNew) "Save order" else "Save changes",
                        onClick = viewModel::save,
                        modifier = Modifier.fillMaxWidth(),
                        loading = state.saving,
                        enabled = !state.revisionConflict,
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

    val draft = sheetLine
    if (draft != null) {
        ModalBottomSheet(
            onDismissRequest = { sheetLine = null },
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
                    if (sheetIsNew) "Add item" else "Edit item ${state.lines.indexOfFirst { it.key == draft.key } + 1}",
                    style = MaterialTheme.typography.titleLarge,
                    color = colors.foreground,
                )
                OrderLineFields(
                    line = draft,
                    enabled = !state.saving,
                    qualityOptions = qualityOptions,
                    colorOptions = colorOptions,
                    jobWorkerOptions = jobWorkerOptions,
                    errors = sheetErrors,
                    onChange = { updated ->
                        sheetLine = updated
                        sheetErrors = sheetErrors - updatedFieldKeys(draft, updated)
                    },
                )
                PrimaryButton(
                    text = if (sheetIsNew) "Add item" else "Save changes",
                    onClick = {
                        val errors = OrderFormRules.validateLine(draft)
                        if (errors.isNotEmpty()) {
                            sheetErrors = errors
                        } else {
                            if (sheetIsNew) viewModel.addLine(draft) else viewModel.updateLine(draft.key, draft)
                            sheetLine = null
                        }
                    },
                    modifier = Modifier.fillMaxWidth(),
                )
                if (sheetIsNew) {
                    SecondaryButton(
                        text = "Add & next",
                        onClick = {
                            val errors = OrderFormRules.validateLine(draft)
                            if (errors.isNotEmpty()) {
                                sheetErrors = errors
                            } else {
                                viewModel.addLine(draft)
                                sheetLine = OrderFormViewModel.newLineDraft(draft.jobWorkerId, draft.jobWorkerName)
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

private fun deliveryPlaceholder(partyId: String?, locationCount: Int): String = when {
    partyId == null -> "Choose party first"
    locationCount == 0 -> "No saved addresses"
    else -> "None"
}

private fun updatedFieldKeys(before: OrderLineDraft, after: OrderLineDraft): Set<String> = buildSet {
    if (before.denier != after.denier) add("denier")
    if (before.kg != after.kg) add("targetKg")
    if (before.cones != after.cones) add("targetCones")
    if (before.notes != after.notes) add("notes")
}

@Composable
private fun OrderLineFields(
    line: OrderLineDraft,
    enabled: Boolean,
    qualityOptions: List<PickerOption>,
    colorOptions: List<PickerOption>,
    jobWorkerOptions: List<PickerOption>,
    errors: Map<String, String>,
    onChange: (OrderLineDraft) -> Unit,
) {
    ThreadsPickerField(
        label = "Denier / quality",
        selectedId = line.denier.takeIf { it.isNotBlank() },
        options = qualityOptions,
        onSelect = { id -> onChange(line.copy(denier = id.orEmpty())) },
        placeholder = "Choose denier",
        enabled = enabled,
        isError = errors["denier"] != null,
        errorText = errors["denier"],
        searchPlaceholder = "Search denier or quality",
    )
    ThreadsPickerField(
        label = "Color",
        selectedId = line.colorId,
        options = colorOptions,
        onSelect = { id ->
            val name = id?.let { colorId -> colorOptions.firstOrNull { it.id == colorId }?.name }
            onChange(line.copy(colorId = id, colorName = name))
        },
        placeholder = "Undyed / Raw",
        enabled = enabled,
        optional = true,
        clearLabel = "Undyed / Raw",
        searchPlaceholder = "Search colors",
    )
    ThreadsPickerField(
        label = "Job worker",
        selectedId = line.jobWorkerId,
        options = jobWorkerOptions,
        onSelect = { id ->
            val name = id?.let { workerId -> jobWorkerOptions.firstOrNull { it.id == workerId }?.name }
            onChange(line.copy(jobWorkerId = id, jobWorkerName = name))
        },
        placeholder = "None",
        enabled = enabled,
        optional = true,
        clearLabel = "None",
        searchPlaceholder = "Search job workers",
    )
    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        ThreadsTextField(
            value = line.kg,
            onValueChange = { onChange(line.copy(kg = it)) },
            label = "Target weight",
            enabled = enabled,
            isError = errors["targetKg"] != null,
            supportingText = errors["targetKg"],
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
            trailingIcon = { Text("kg", style = MaterialTheme.typography.labelMedium, color = LocalThreadsColors.current.mutedForeground) },
            modifier = Modifier.weight(1f),
        )
        ThreadsTextField(
            value = line.cones,
            onValueChange = { onChange(line.copy(cones = it)) },
            label = "Target cones",
            enabled = enabled,
            isError = errors["targetCones"] != null,
            supportingText = errors["targetCones"],
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
            trailingIcon = { Text("cones", style = MaterialTheme.typography.labelMedium, color = LocalThreadsColors.current.mutedForeground) },
            modifier = Modifier.weight(1f),
        )
    }
    ThreadsTextField(
        value = line.notes,
        onValueChange = { onChange(line.copy(notes = it.take(500))) },
        label = "Item note",
        enabled = enabled,
        isError = errors["notes"] != null,
        supportingText = errors["notes"],
    )
}

@Composable
private fun OrderLineCard(
    line: OrderLineDraft,
    index: Int,
    canRemove: Boolean,
    enabled: Boolean,
    qualityOptions: List<PickerOption>,
    colorOptions: List<PickerOption>,
    jobWorkerOptions: List<PickerOption>,
    errors: Map<String, String>,
    onChange: (OrderLineDraft) -> Unit,
    onRemove: () -> Unit,
) {
    val colors = LocalThreadsColors.current
    ThreadsCard(modifier = Modifier.fillMaxWidth(), contentPadding = PaddingValues(14.dp)) {
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("Item ${index + 1}", style = MaterialTheme.typography.titleSmall, color = colors.foreground)
                if (line.status != "open") {
                    StatusBadge(Formats.orderStatusLabel(line.status), orderStatusTone(line.status))
                }
                Spacer(Modifier.weight(1f))
                if (canRemove) {
                    IconButton(onClick = onRemove, enabled = enabled) {
                        Icon(ThreadsIcons.Delete, contentDescription = "Remove item ${index + 1}", tint = colors.mutedForeground)
                    }
                }
            }
            OrderLineFields(
                line = line,
                enabled = enabled,
                qualityOptions = qualityOptions,
                colorOptions = colorOptions,
                jobWorkerOptions = jobWorkerOptions,
                errors = errors,
                onChange = onChange,
            )
        }
    }
}

@Composable
private fun OrderLineSummaryCard(
    line: OrderLineDraft,
    index: Int,
    colorOptions: List<PickerOption>,
    error: String?,
    onEdit: () -> Unit,
    onRemove: () -> Unit,
) {
    val colors = LocalThreadsColors.current
    val blank = line.denier.isBlank() && line.colorId == null && line.jobWorkerId == null &&
        line.kg.isBlank() && line.cones.isBlank() && line.notes.isBlank()
    val colorName = line.colorId?.let { id -> colorOptions.firstOrNull { it.id == id }?.name ?: line.colorName } ?: "Undyed / Raw"
    ThreadsCard(onClick = onEdit, modifier = Modifier.fillMaxWidth(), contentPadding = PaddingValues(14.dp)) {
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(
                    "Item ${index + 1}" + if (line.status != "open") " · ${line.status.replace("_", " ")}" else "",
                    style = MaterialTheme.typography.titleSmall,
                    color = colors.foreground,
                    modifier = Modifier.weight(1f),
                )
                if (line.kg.isNotBlank()) {
                    Text("${line.kg.trim()} kg", style = MaterialTheme.typography.titleSmall, color = colors.foreground)
                }
                IconButton(onClick = onRemove) {
                    Icon(ThreadsIcons.Delete, contentDescription = "Remove item ${index + 1}", tint = colors.mutedForeground)
                }
            }
            if (blank) {
                Text("Not filled in yet", style = MaterialTheme.typography.bodySmall, color = colors.mutedForeground)
            } else {
                val facts = buildList {
                    add(line.denier.ifBlank { "No denier" })
                    add(colorName)
                    line.jobWorkerName?.takeIf { it.isNotBlank() }?.let { add("Job worker: $it") }
                    line.cones.trim().takeIf { it.isNotEmpty() }?.let { add("$it cones") }
                    line.notes.trim().takeIf { it.isNotEmpty() }?.let { add("Note: $it") }
                }
                Text(facts.joinToString(" · "), style = MaterialTheme.typography.bodySmall, color = colors.mutedForeground)
            }
            if (error != null) {
                Text(error, style = MaterialTheme.typography.bodySmall, color = colors.destructive)
            }
        }
    }
}

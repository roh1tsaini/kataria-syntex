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
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.katariasyntex.bizapp.threads.core.designsystem.DiscardChangesDialog
import com.katariasyntex.bizapp.threads.core.designsystem.ErrorState
import com.katariasyntex.bizapp.threads.core.designsystem.InfoRow
import com.katariasyntex.bizapp.threads.core.designsystem.LoadingState
import com.katariasyntex.bizapp.threads.core.designsystem.LocalThreadsColors
import com.katariasyntex.bizapp.threads.core.designsystem.PickerOption
import com.katariasyntex.bizapp.threads.core.designsystem.PrimaryButton
import com.katariasyntex.bizapp.threads.core.designsystem.ScreenNotice
import com.katariasyntex.bizapp.threads.core.designsystem.SecondaryButton
import com.katariasyntex.bizapp.threads.core.designsystem.SectionHeading
import com.katariasyntex.bizapp.threads.core.designsystem.StatusBadge
import com.katariasyntex.bizapp.threads.core.designsystem.ThreadsCard
import com.katariasyntex.bizapp.threads.core.designsystem.ThreadsCheckboxRow
import com.katariasyntex.bizapp.threads.core.designsystem.ThreadsIcons
import com.katariasyntex.bizapp.threads.core.designsystem.ThreadsPickerField
import com.katariasyntex.bizapp.threads.core.designsystem.ThreadsTextField
import com.katariasyntex.bizapp.threads.core.designsystem.Tone
import com.katariasyntex.bizapp.threads.core.util.JobWorkMath

@Composable
fun JobWorkSeriesScreen(
    companyId: String?,
    online: Boolean,
    onBack: () -> Unit,
    viewModel: JobWorkSeriesViewModel = hiltViewModel(),
) {
    val colors = LocalThreadsColors.current
    val state by viewModel.state.collectAsStateWithLifecycle()
    val wide = LocalConfiguration.current.screenWidthDp >= 600
    var confirmDiscard by remember { mutableStateOf(false) }
    val dirty = state.isDirty()
    val requestBack: () -> Unit = {
        if (dirty && !state.saving) confirmDiscard = true else onBack()
    }

    BackHandler(enabled = dirty && !state.saving) { confirmDiscard = true }
    LaunchedEffect(companyId) { viewModel.load(companyId) }
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { viewModel.onResume(companyId) }
    LaunchedEffect(online) { if (online) viewModel.onBackOnline(companyId) }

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
                "Challan series",
                style = MaterialTheme.typography.titleMedium,
                color = colors.foreground,
                modifier = Modifier.weight(1f),
            )
        }
        when {
            companyId == null -> Column(modifier = Modifier.padding(16.dp)) {
                ScreenNotice(text = SeriesRules.NO_COMPANY_NOTICE, tone = Tone.Warning)
            }
            state.loading && state.rows.isEmpty() -> LoadingState("Loading series…", modifier = Modifier.fillMaxWidth())
            state.error != null && state.rows.isEmpty() -> ErrorState(
                message = state.error ?: SeriesRules.LOAD_ERROR,
                onRetry = { viewModel.refresh(companyId) },
                modifier = Modifier.fillMaxWidth(),
            )
            else -> Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.TopCenter) {
                Column(
                    modifier = Modifier
                        .fillMaxSize()
                        .widthIn(max = if (wide) 820.dp else 720.dp)
                        .verticalScroll(rememberScrollState())
                        .imePadding()
                        .padding(horizontal = 16.dp, vertical = 8.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    Text(
                        "Choose a series to edit its numbering, prefix, suffix, terms and reset rule.",
                        style = MaterialTheme.typography.bodySmall,
                        color = colors.mutedForeground,
                    )
                    if (state.saveError != null) {
                        ScreenNotice(
                            text = state.saveError ?: "",
                            actionLabel = "Dismiss",
                            onAction = viewModel::clearSaveError,
                        )
                    }
                    if (state.savedNotice != null) {
                        ScreenNotice(
                            text = state.savedNotice ?: "",
                            tone = Tone.Success,
                            actionLabel = "Dismiss",
                            onAction = viewModel::clearSavedNotice,
                        )
                    }
                    if (state.error != null) {
                        ScreenNotice(
                            text = state.error ?: "",
                            actionLabel = "Try again",
                            onAction = { viewModel.refresh(companyId) },
                        )
                    }
                    if (!state.adding) {
                        ThreadsPickerField(
                            label = "Challan series",
                            selectedId = state.selectedCode,
                            options = state.seriesChoices(),
                            onSelect = { code -> if (code != null) viewModel.selectSeries(code) },
                            placeholder = "Choose a series",
                            enabled = !state.saving,
                            searchable = false,
                        )
                        SecondaryButton(
                            text = "Add custom series",
                            onClick = viewModel::beginAdd,
                            modifier = Modifier.fillMaxWidth(),
                            enabled = !state.saving,
                            icon = ThreadsIcons.Add,
                        )
                    }
                    val pending = if (state.adding) null else state.selectedPending()
                    val row = if (state.adding) null else state.selectedRow()
                    when {
                        state.adding -> AddSeriesEditor(state, viewModel)
                        pending != null -> PendingSeriesEditor(state, pending, viewModel)
                        row != null -> ExistingSeriesEditor(state, row, viewModel)
                    }
                    Row(
                        modifier = Modifier.fillMaxWidth().padding(top = 4.dp, bottom = 16.dp),
                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        SecondaryButton(
                            text = "Cancel",
                            onClick = requestBack,
                            enabled = !state.saving,
                            modifier = Modifier.weight(1f),
                        )
                        PrimaryButton(
                            text = "Save changes",
                            onClick = { viewModel.save(companyId) },
                            enabled = companyId != null && !state.loading && state.rows.isNotEmpty() && state.hasChanges() && !state.saving,
                            loading = state.saving,
                            modifier = Modifier.weight(1f),
                        )
                    }
                }
            }
        }
    }

    if (confirmDiscard) {
        DiscardChangesDialog(
            onDiscard = {
                confirmDiscard = false
                onBack()
            },
            onKeepEditing = { confirmDiscard = false },
        )
    }
}

@Composable
private fun ExistingSeriesEditor(
    state: JobWorkSeriesUiState,
    row: SeriesRow,
    viewModel: JobWorkSeriesViewModel,
) {
    val colors = LocalThreadsColors.current
    val reset = state.resetValue(row)
    val prefix = state.prefixValue(row)
    val suffix = state.suffixValue(row)
    val terms = state.termsValue(row)
    val preview = state.previewFor(row)
    val financialYear = JobWorkMath.financialYearDisplay(row.financialYear)
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        ThreadsCard(modifier = Modifier.fillMaxWidth()) {
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Text(
                        row.series,
                        style = MaterialTheme.typography.titleMedium,
                        fontWeight = FontWeight.SemiBold,
                        color = colors.foreground,
                    )
                    if (row.isCustom) StatusBadge("Custom", Tone.Secondary)
                }
                Text(
                    SeriesRules.displayLabel(row),
                    style = MaterialTheme.typography.bodySmall,
                    color = colors.mutedForeground,
                )
                Spacer(Modifier.size(4.dp))
                InfoRow("Numbering mode", if (reset) "Resets on 1 April" else "Continuous")
                InfoRow("Next number", row.nextNumber)
                InfoRow("Financial year", financialYear.ifBlank { "Not set" })
            }
        }
        SectionHeading(title = "Numbering")
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            ThreadsTextField(
                value = prefix,
                onValueChange = { viewModel.setPrefix(row.series, it) },
                label = "Prefix",
                placeholder = "e.g. KS/",
                enabled = !state.saving,
                modifier = Modifier.weight(1f),
            )
            ThreadsTextField(
                value = suffix,
                onValueChange = { viewModel.setSuffix(row.series, it) },
                label = "Suffix",
                placeholder = "e.g. /26",
                enabled = !state.saving,
                modifier = Modifier.weight(1f),
            )
        }
        PreviewCard(preview)
        ThreadsCheckboxRow(
            checked = reset,
            onCheckedChange = { viewModel.setReset(row.series, it) },
            label = "Reset on 1 April",
            enabled = !state.saving,
        )
        SectionHeading(title = "Terms")
        ThreadsTextField(
            value = terms,
            onValueChange = { viewModel.setTerms(row.series, it) },
            label = "Terms",
            enabled = !state.saving,
            singleLine = false,
            maxLines = 6,
        )
    }
}

@Composable
private fun PendingSeriesEditor(
    state: JobWorkSeriesUiState,
    draft: PendingSeriesDraft,
    viewModel: JobWorkSeriesViewModel,
) {
    val colors = LocalThreadsColors.current
    val preview = state.previewFor(draft)
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        ThreadsCard(modifier = Modifier.fillMaxWidth()) {
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Text(
                        draft.code,
                        style = MaterialTheme.typography.titleMedium,
                        fontWeight = FontWeight.SemiBold,
                        color = colors.foreground,
                    )
                    StatusBadge("New", Tone.Info)
                    StatusBadge(SeriesRules.challanTypeLabel(draft.challanType), Tone.Secondary)
                    Spacer(Modifier.weight(1f))
                    TextButton(
                        onClick = { viewModel.removePending(draft.code) },
                        enabled = !state.saving,
                        contentPadding = PaddingValues(horizontal = 8.dp, vertical = 0.dp),
                    ) {
                        Text("Remove", color = colors.destructive, style = MaterialTheme.typography.labelLarge)
                    }
                }
                Text(
                    draft.label,
                    style = MaterialTheme.typography.bodySmall,
                    color = colors.mutedForeground,
                )
                Spacer(Modifier.size(4.dp))
                InfoRow("Numbering mode", if (draft.resetOnFinancialYear) "Resets on 1 April" else "Continuous")
                InfoRow("Next number", preview)
            }
        }
        SectionHeading(title = "Numbering")
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            ThreadsTextField(
                value = draft.prefix,
                onValueChange = { value ->
                    viewModel.updatePending(draft.code) {
                        it.copy(prefix = value.take(SeriesRules.MAX_PREFIX_LENGTH))
                    }
                },
                label = "Prefix",
                placeholder = "e.g. KS/",
                enabled = !state.saving,
                modifier = Modifier.weight(1f),
            )
            ThreadsTextField(
                value = draft.suffix,
                onValueChange = { value ->
                    viewModel.updatePending(draft.code) {
                        it.copy(suffix = value.take(SeriesRules.MAX_SUFFIX_LENGTH))
                    }
                },
                label = "Suffix",
                placeholder = "e.g. /26",
                enabled = !state.saving,
                modifier = Modifier.weight(1f),
            )
        }
        PreviewCard(preview)
        ThreadsCheckboxRow(
            checked = draft.resetOnFinancialYear,
            onCheckedChange = { value ->
                viewModel.updatePending(draft.code) { it.copy(resetOnFinancialYear = value) }
            },
            label = "Reset on 1 April",
            enabled = !state.saving,
        )
        SectionHeading(title = "Terms")
        ThreadsTextField(
            value = draft.terms,
            onValueChange = { value ->
                viewModel.updatePending(draft.code) {
                    it.copy(terms = value.take(SeriesRules.MAX_TERMS_LENGTH))
                }
            },
            label = "Terms",
            enabled = !state.saving,
            singleLine = false,
            maxLines = 6,
        )
    }
}

@Composable
private fun AddSeriesEditor(state: JobWorkSeriesUiState, viewModel: JobWorkSeriesViewModel) {
    val draft = state.addDraft
    val preview = JobWorkMath.formatOperationNumber(draft.prefix, 1, draft.suffix)
    val typeOptions = remember {
        listOf(
            PickerOption("delivery", "Delivery"),
            PickerOption("custom", "Custom"),
        )
    }
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        SectionHeading(title = "Add custom series")
        if (state.addError != null) {
            ScreenNotice(text = state.addError ?: "")
        }
        SectionHeading(title = "Series details")
        ThreadsTextField(
            value = draft.code,
            onValueChange = { value ->
                viewModel.updateAddDraft {
                    it.copy(code = value.uppercase().take(SeriesRules.MAX_CODE_LENGTH))
                }
            },
            label = "Series code",
            placeholder = "e.g. EXP",
            enabled = !state.saving,
            isError = state.addError != null,
            keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Characters),
        )
        ThreadsTextField(
            value = draft.label,
            onValueChange = { value ->
                viewModel.updateAddDraft { it.copy(label = value.take(SeriesRules.MAX_LABEL_LENGTH)) }
            },
            label = "Name / heading",
            placeholder = "e.g. Export challan",
            enabled = !state.saving,
            isError = state.addError != null,
        )
        ThreadsPickerField(
            label = "Type",
            selectedId = draft.challanType,
            options = typeOptions,
            onSelect = { value ->
                if (value != null) viewModel.updateAddDraft { it.copy(challanType = value) }
            },
            enabled = !state.saving,
            searchable = false,
        )
        ThreadsCheckboxRow(
            checked = draft.resetOnFinancialYear,
            onCheckedChange = { value ->
                viewModel.updateAddDraft { it.copy(resetOnFinancialYear = value) }
            },
            label = "Reset on 1 April",
            enabled = !state.saving,
        )
        SectionHeading(title = "Numbering")
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            ThreadsTextField(
                value = draft.prefix,
                onValueChange = { value ->
                    viewModel.updateAddDraft { it.copy(prefix = value.take(SeriesRules.MAX_PREFIX_LENGTH)) }
                },
                label = "Prefix",
                placeholder = "e.g. KS/",
                enabled = !state.saving,
                modifier = Modifier.weight(1f),
            )
            ThreadsTextField(
                value = draft.suffix,
                onValueChange = { value ->
                    viewModel.updateAddDraft { it.copy(suffix = value.take(SeriesRules.MAX_SUFFIX_LENGTH)) }
                },
                label = "Suffix",
                placeholder = "e.g. /26",
                enabled = !state.saving,
                modifier = Modifier.weight(1f),
            )
        }
        PreviewCard(preview)
        SectionHeading(title = "Terms")
        ThreadsTextField(
            value = draft.terms,
            onValueChange = { value ->
                viewModel.updateAddDraft { it.copy(terms = value.take(SeriesRules.MAX_TERMS_LENGTH)) }
            },
            label = "Terms",
            enabled = !state.saving,
            singleLine = false,
            maxLines = 6,
        )
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            PrimaryButton(
                text = "Add series",
                onClick = viewModel::addSeries,
                enabled = !state.saving,
                icon = ThreadsIcons.Add,
                modifier = Modifier.weight(1f),
            )
            SecondaryButton(
                text = "Cancel",
                onClick = viewModel::cancelAdd,
                enabled = !state.saving,
                modifier = Modifier.weight(1f),
            )
        }
    }
}

@Composable
private fun PreviewCard(preview: String) {
    val colors = LocalThreadsColors.current
    ThreadsCard(modifier = Modifier.fillMaxWidth(), contentPadding = PaddingValues(12.dp)) {
        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text("Next number preview", style = MaterialTheme.typography.labelSmall, color = colors.mutedForeground)
            Text(
                preview,
                style = MaterialTheme.typography.titleMedium,
                fontWeight = FontWeight.SemiBold,
                color = colors.foreground,
            )
        }
    }
}

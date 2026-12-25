package com.katariasyntex.bizapp.threads.core.designsystem

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CheckboxDefaults
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import com.katariasyntex.bizapp.threads.core.util.Formats
import com.katariasyntex.bizapp.threads.core.util.JobWorkMath

data class PickerOption(
    val id: String,
    val name: String,
    val keywords: List<String> = emptyList(),
)

@Composable
private fun pickerFieldColors() = threadsTextFieldColors()

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ThreadsPickerField(
    label: String,
    selectedId: String?,
    options: List<PickerOption>,
    onSelect: (String?) -> Unit,
    modifier: Modifier = Modifier,
    placeholder: String = "Choose",
    enabled: Boolean = true,
    isError: Boolean = false,
    errorText: String? = null,
    optional: Boolean = false,
    clearLabel: String = "None",
    searchable: Boolean = true,
    searchPlaceholder: String = "Search",
    hasMore: Boolean = false,
    loadingMore: Boolean = false,
    onLoadMore: (() -> Unit)? = null,
    onSearchChange: ((String) -> Unit)? = null,
) {
    val colors = LocalThreadsColors.current
    var open by remember { mutableStateOf(false) }
    var query by remember { mutableStateOf("") }
    val selectedName = options.firstOrNull { it.id == selectedId }?.name
    val wide = LocalConfiguration.current.screenWidthDp >= 600

    Box(modifier = modifier.fillMaxWidth()) {
        OutlinedTextField(
            value = selectedName ?: "",
            onValueChange = {},
            readOnly = true,
            enabled = enabled,
            label = { Text(label) },
            placeholder = { Text(placeholder) },
            trailingIcon = {
                Icon(
                    ThreadsIcons.ArrowDropDown,
                    contentDescription = null,
                    tint = if (enabled) colors.mutedForeground else colors.mutedForeground.copy(alpha = 0.5f),
                )
            },
            isError = isError,
            supportingText = errorText?.let { { Text(it) } },
            shape = MaterialTheme.shapes.medium,
            colors = pickerFieldColors(),
            modifier = Modifier.fillMaxWidth(),
        )
        if (enabled) {
            Box(
                modifier = Modifier
                    .matchParentSize()
                    .clip(MaterialTheme.shapes.medium)
                    .clickable {
                        query = ""
                        onSearchChange?.invoke("")
                        open = true
                    },
            )
        }
    }

    if (open) {
        val filtered = remember(options, query) {
            val needle = JobWorkMath.foldSearch(query.trim())
            if (needle.isEmpty()) {
                options
            } else {
                options.filter { option ->
                    JobWorkMath.foldSearch(option.name).contains(needle) ||
                        option.keywords.any { JobWorkMath.foldSearch(it).contains(needle) }
                }
            }
        }
        val content: @Composable () -> Unit = {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 20.dp)
                    .padding(bottom = 20.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Text(label, style = MaterialTheme.typography.titleLarge, color = colors.foreground)
                if (searchable) {
                    ThreadsTextField(
                        value = query,
                        onValueChange = {
                            query = it
                            onSearchChange?.invoke(it)
                        },
                        label = searchPlaceholder,
                        leadingIcon = {
                            Icon(ThreadsIcons.Search, contentDescription = null, tint = colors.mutedForeground, modifier = Modifier.size(18.dp))
                        },
                        trailingIcon = if (query.isNotEmpty()) {
                            {
                                IconButton(
                                    onClick = {
                                        query = ""
                                        onSearchChange?.invoke("")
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
                LazyColumn(
                    modifier = Modifier.fillMaxWidth().heightIn(max = 420.dp),
                    verticalArrangement = Arrangement.spacedBy(2.dp),
                ) {
                    if (optional) {
                        item(key = "__clear__") {
                            PickerRow(
                                name = clearLabel,
                                selected = selectedId == null,
                                muted = true,
                                onClick = {
                                    onSelect(null)
                                    open = false
                                },
                            )
                        }
                    }
                    if (filtered.isEmpty()) {
                        item(key = "__empty__") {
                            Text(
                                "No matches.",
                                style = MaterialTheme.typography.bodyMedium,
                                color = colors.mutedForeground,
                                modifier = Modifier.padding(vertical = 16.dp),
                            )
                        }
                    } else {
                        items(filtered, key = { it.id }) { option ->
                            PickerRow(
                                name = option.name,
                                selected = option.id == selectedId,
                                onClick = {
                                    onSelect(option.id)
                                    open = false
                                },
                            )
                        }
                    }
                    if (hasMore && onLoadMore != null) {
                        item(key = "__more__") {
                            TextButton(
                                onClick = onLoadMore,
                                enabled = !loadingMore,
                                modifier = Modifier.fillMaxWidth(),
                            ) {
                                Text(if (loadingMore) "Loading…" else "Load more")
                            }
                        }
                    }
                }
            }
        }
        if (wide) {
            Dialog(onDismissRequest = { open = false }) {
                Surface(
                    shape = MaterialTheme.shapes.large,
                    color = colors.card,
                    border = BorderStroke(1.dp, colors.border),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Box(modifier = Modifier.padding(top = 20.dp)) { content() }
                }
            }
        } else {
            val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
            ModalBottomSheet(
                onDismissRequest = { open = false },
                sheetState = sheetState,
                containerColor = colors.card,
            ) {
                content()
            }
        }
    }
}

@Composable
private fun PickerRow(
    name: String,
    selected: Boolean,
    onClick: () -> Unit,
    muted: Boolean = false,
) {
    val colors = LocalThreadsColors.current
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(MaterialTheme.shapes.medium)
            .clickable(onClick = onClick)
            .padding(horizontal = 8.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Text(
            name,
            style = MaterialTheme.typography.bodyLarge,
            color = if (muted) colors.mutedForeground else colors.foreground,
            maxLines = 2,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f),
        )
        if (selected) {
            Icon(ThreadsIcons.Check, contentDescription = null, tint = colors.primary, modifier = Modifier.size(18.dp))
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ThreadsDateField(
    label: String,
    value: String,
    onChange: (String) -> Unit,
    modifier: Modifier = Modifier,
    optional: Boolean = false,
    enabled: Boolean = true,
    isError: Boolean = false,
    errorText: String? = null,
) {
    val colors = LocalThreadsColors.current
    var open by remember { mutableStateOf(false) }
    Box(modifier = modifier.fillMaxWidth()) {
        OutlinedTextField(
            value = if (value.isBlank()) "" else Formats.fmtDay(value),
            onValueChange = {},
            readOnly = true,
            enabled = enabled,
            label = { Text(label) },
            placeholder = { Text("Choose date") },
            leadingIcon = {
                Icon(ThreadsIcons.CalendarMonth, contentDescription = null, tint = colors.mutedForeground, modifier = Modifier.size(18.dp))
            },
            trailingIcon = if (optional && value.isNotBlank() && enabled) {
                {
                    IconButton(onClick = { onChange("") }) {
                        Icon(ThreadsIcons.Close, contentDescription = "Clear date", tint = colors.mutedForeground, modifier = Modifier.size(18.dp))
                    }
                }
            } else {
                null
            },
            isError = isError,
            supportingText = errorText?.let { { Text(it) } },
            shape = MaterialTheme.shapes.medium,
            colors = pickerFieldColors(),
            modifier = Modifier.fillMaxWidth(),
        )
        if (enabled) {
            Box(
                modifier = Modifier
                    .matchParentSize()
                    .clip(MaterialTheme.shapes.medium)
                    .clickable { open = true },
            )
        }
    }
    if (open) {
        val initial = remember(value) { Formats.isoDayToUtcMillis(value) }
        val state = rememberDatePickerState(initialSelectedDateMillis = initial)
        DatePickerDialog(
            onDismissRequest = { open = false },
            confirmButton = {
                TextButton(
                    onClick = {
                        state.selectedDateMillis?.let { onChange(Formats.utcMillisToIsoDay(it)) }
                        open = false
                    },
                ) {
                    Text("OK")
                }
            },
            dismissButton = {
                TextButton(onClick = { open = false }) { Text("Cancel") }
            },
        ) {
            DatePicker(state = state)
        }
    }
}

@Composable
fun ThreadsConfirmDialog(
    title: String,
    text: String?,
    confirmLabel: String,
    onConfirm: () -> Unit,
    onDismiss: () -> Unit,
    dismissLabel: String = "Cancel",
    destructive: Boolean = false,
    loading: Boolean = false,
) {
    val colors = LocalThreadsColors.current
    AlertDialog(
        onDismissRequest = { if (!loading) onDismiss() },
        containerColor = colors.card,
        title = { Text(title) },
        text = text?.let { { Text(it) } },
        confirmButton = {
            PrimaryButton(
                text = confirmLabel,
                onClick = onConfirm,
                destructive = destructive,
                loading = loading,
            )
        },
        dismissButton = {
            SecondaryButton(text = dismissLabel, onClick = onDismiss, enabled = !loading)
        },
    )
}

@Composable
fun DiscardChangesDialog(onDiscard: () -> Unit, onKeepEditing: () -> Unit) {
    ThreadsConfirmDialog(
        title = "Discard unsaved changes?",
        text = "The changes on this page are not saved yet.",
        confirmLabel = "Discard",
        onConfirm = onDiscard,
        onDismiss = onKeepEditing,
        destructive = true,
    )
}

@Composable
fun ThreadsCheckboxRow(
    checked: Boolean,
    onCheckedChange: (Boolean) -> Unit,
    label: String,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
) {
    val colors = LocalThreadsColors.current
    Row(
        modifier = modifier
            .fillMaxWidth()
            .clip(MaterialTheme.shapes.medium)
            .clickable(enabled = enabled) { onCheckedChange(!checked) }
            .padding(vertical = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Checkbox(
            checked = checked,
            onCheckedChange = onCheckedChange,
            enabled = enabled,
            colors = CheckboxDefaults.colors(
                checkedColor = colors.primary,
                uncheckedColor = colors.input,
                checkmarkColor = colors.onPrimary,
            ),
        )
        Text(label, style = MaterialTheme.typography.bodyMedium, color = colors.foreground)
    }
}

@Composable
fun TotalsStrip(
    items: List<Pair<String, String>>,
    modifier: Modifier = Modifier,
    warning: String? = null,
) {
    val colors = LocalThreadsColors.current
    ThreadsCard(modifier = modifier.fillMaxWidth(), contentPadding = androidx.compose.foundation.layout.PaddingValues(12.dp)) {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(
                modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(18.dp),
            ) {
                items.forEach { (label, value) ->
                    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        Text(label, style = MaterialTheme.typography.labelSmall, color = colors.mutedForeground)
                        Text(
                            value,
                            style = MaterialTheme.typography.titleSmall,
                            fontWeight = FontWeight.SemiBold,
                            color = if (warning != null && label == "Total net") colors.destructive else colors.foreground,
                        )
                    }
                }
            }
            if (warning != null) {
                Text(warning, style = MaterialTheme.typography.bodySmall, color = colors.destructive)
            }
        }
    }
}

@Composable
fun MetricStrip(
    metrics: List<Triple<String, String, String?>>,
    modifier: Modifier = Modifier,
) {
    val colors = LocalThreadsColors.current
    Row(
        modifier = modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        metrics.forEach { (label, value, unit) ->
            Surface(
                shape = MaterialTheme.shapes.large,
                color = colors.card,
                border = BorderStroke(1.dp, colors.border),
            ) {
                Column(
                    modifier = Modifier.padding(horizontal = 14.dp, vertical = 10.dp),
                    verticalArrangement = Arrangement.spacedBy(2.dp),
                ) {
                    Text(label, style = MaterialTheme.typography.labelSmall, color = colors.mutedForeground)
                    Row(verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                        Text(value, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold, color = colors.foreground)
                        if (!unit.isNullOrBlank()) {
                            Text(unit, style = MaterialTheme.typography.labelSmall, color = colors.mutedForeground, modifier = Modifier.padding(bottom = 2.dp))
                        }
                    }
                }
            }
        }
    }
}

@Composable
fun DisclosureSection(
    title: String,
    expanded: Boolean,
    onToggle: () -> Unit,
    modifier: Modifier = Modifier,
    content: @Composable () -> Unit,
) {
    val colors = LocalThreadsColors.current
    Column(modifier = modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Surface(
            onClick = onToggle,
            shape = MaterialTheme.shapes.medium,
            color = colors.card,
            border = BorderStroke(1.dp, colors.border),
            modifier = Modifier.fillMaxWidth(),
        ) {
            Row(
                modifier = Modifier.padding(horizontal = 14.dp, vertical = 12.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Text(title, style = MaterialTheme.typography.titleSmall, color = colors.foreground, modifier = Modifier.weight(1f))
                Icon(
                    ThreadsIcons.ExpandMore,
                    contentDescription = null,
                    tint = colors.mutedForeground,
                    modifier = Modifier.rotate(if (expanded) 180f else 0f),
                )
            }
        }
        if (expanded) content()
    }
}

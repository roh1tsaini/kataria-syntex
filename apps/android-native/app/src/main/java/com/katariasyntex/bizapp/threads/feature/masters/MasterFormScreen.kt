package com.katariasyntex.bizapp.threads.feature.masters

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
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
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.katariasyntex.bizapp.threads.core.designsystem.ErrorState
import com.katariasyntex.bizapp.threads.core.designsystem.LoadingState
import com.katariasyntex.bizapp.threads.core.designsystem.LocalThreadsColors
import com.katariasyntex.bizapp.threads.core.designsystem.PrimaryButton
import com.katariasyntex.bizapp.threads.core.designsystem.ScreenNotice
import com.katariasyntex.bizapp.threads.core.designsystem.SecondaryButton
import com.katariasyntex.bizapp.threads.core.designsystem.SegmentedControl
import com.katariasyntex.bizapp.threads.core.designsystem.ThreadsIcons
import com.katariasyntex.bizapp.threads.core.designsystem.ThreadsTextField

@Composable
fun MasterFormScreen(
    kind: String,
    id: String?,
    onBack: () -> Unit,
    onDone: () -> Unit,
    viewModel: MasterFormViewModel = hiltViewModel(),
) {
    val colors = LocalThreadsColors.current
    val state by viewModel.state.collectAsStateWithLifecycle()
    val info = masterKindInfo(kind)
    var confirmDelete by remember { mutableStateOf(false) }

    LaunchedEffect(kind, id) { viewModel.load(kind, id) }
    LaunchedEffect(state.saved, state.deleted) {
        if (state.saved || state.deleted) onDone()
    }

    Column(modifier = Modifier.fillMaxSize()) {
        Row(
            modifier = Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            IconButton(onClick = onBack) {
                Icon(ThreadsIcons.ArrowBack, contentDescription = "Back", tint = colors.foreground)
            }
            Text(
                if (state.isNew) info.addLabel else "Edit ${info.singular}",
                style = MaterialTheme.typography.titleMedium,
                color = colors.foreground,
            )
        }
        when {
            state.loading -> LoadingState("Loading…", modifier = Modifier.fillMaxWidth())
            state.loadError != null -> ErrorState(
                message = state.loadError ?: "",
                onRetry = viewModel::retryLoad,
                modifier = Modifier.fillMaxWidth(),
            )
            else -> Column(
                modifier = Modifier
                    .fillMaxSize()
                    .verticalScroll(rememberScrollState())
                    .imePadding()
                    .padding(horizontal = 16.dp, vertical = 8.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                ThreadsTextField(
                    value = state.name,
                    onValueChange = viewModel::onNameChange,
                    label = "Name",
                    enabled = !state.saving && !state.deleting,
                    isError = state.fieldErrors["name"] != null,
                    supportingText = state.fieldErrors["name"],
                )
                when (kind) {
                    "company" -> {
                        ThreadsTextField(
                            value = state.address,
                            onValueChange = viewModel::onAddressChange,
                            label = "Address",
                            enabled = !state.saving,
                            singleLine = false,
                            maxLines = 4,
                        )
                        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            state.phones.forEachIndexed { index, phone ->
                                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                                    ThreadsTextField(
                                        value = phone,
                                        onValueChange = { viewModel.onPhoneChange(index, it) },
                                        label = "Phone ${index + 1}",
                                        enabled = !state.saving,
                                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Phone),
                                        modifier = Modifier.weight(1f),
                                    )
                                    if (state.phones.size > 1) {
                                        IconButton(onClick = { viewModel.removePhone(index) }) {
                                            Icon(ThreadsIcons.Close, contentDescription = "Remove phone", tint = colors.mutedForeground)
                                        }
                                    }
                                }
                            }
                            if (state.fieldErrors["phones"] != null) {
                                Text(
                                    state.fieldErrors["phones"] ?: "",
                                    style = MaterialTheme.typography.bodySmall,
                                    color = colors.destructive,
                                )
                            }
                            if (state.phones.size < 10) {
                                TextButton(onClick = viewModel::addPhone) {
                                    Icon(ThreadsIcons.Add, contentDescription = null, modifier = Modifier.size(18.dp))
                                    Spacer(Modifier.size(6.dp))
                                    Text("Add phone")
                                }
                            }
                        }
                        ThreadsTextField(
                            value = state.email,
                            onValueChange = viewModel::onEmailChange,
                            label = "Email",
                            enabled = !state.saving,
                            isError = state.fieldErrors["email"] != null,
                            supportingText = state.fieldErrors["email"],
                            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email),
                        )
                        ThreadsTextField(
                            value = state.website,
                            onValueChange = viewModel::onWebsiteChange,
                            label = "Website",
                            enabled = !state.saving,
                            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri),
                        )
                        ThreadsTextField(
                            value = state.gstin,
                            onValueChange = viewModel::onGstinChange,
                            label = "GSTIN",
                            enabled = !state.saving,
                            isError = state.fieldErrors["gstin"] != null,
                            supportingText = state.fieldErrors["gstin"],
                        )
                        ThreadsTextField(
                            value = state.pan,
                            onValueChange = viewModel::onPanChange,
                            label = "PAN",
                            enabled = !state.saving,
                            isError = state.fieldErrors["pan"] != null,
                            supportingText = state.fieldErrors["pan"],
                        )
                    }
                    "party" -> {
                        ThreadsTextField(
                            value = state.address,
                            onValueChange = viewModel::onAddressChange,
                            label = "Address",
                            enabled = !state.saving,
                            singleLine = false,
                            maxLines = 4,
                        )
                        ThreadsTextField(
                            value = state.gstin,
                            onValueChange = viewModel::onGstinChange,
                            label = "GSTIN",
                            enabled = !state.saving,
                            isError = state.fieldErrors["gstin"] != null,
                            supportingText = state.fieldErrors["gstin"],
                        )
                        ThreadsTextField(
                            value = state.mobile,
                            onValueChange = viewModel::onMobileChange,
                            label = "Mobile",
                            enabled = !state.saving,
                            isError = state.fieldErrors["mobile"] != null,
                            supportingText = state.fieldErrors["mobile"],
                            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Phone),
                        )
                        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            ThreadsTextField(
                                value = state.city,
                                onValueChange = viewModel::onCityChange,
                                label = "City",
                                enabled = !state.saving,
                                modifier = Modifier.weight(1f),
                            )
                            ThreadsTextField(
                                value = state.state,
                                onValueChange = viewModel::onStateChange,
                                label = "State",
                                enabled = !state.saving,
                                modifier = Modifier.weight(1f),
                            )
                        }
                        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            state.locations.forEachIndexed { index, location ->
                                Row(verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                                    ThreadsTextField(
                                        value = location.address,
                                        onValueChange = { viewModel.onLocationChange(index, it) },
                                        label = "Delivery address ${index + 1}",
                                        enabled = !state.saving,
                                        singleLine = false,
                                        maxLines = 3,
                                        modifier = Modifier.weight(1f),
                                    )
                                    IconButton(onClick = { viewModel.removeLocation(index) }) {
                                        Icon(ThreadsIcons.Close, contentDescription = "Remove delivery address", tint = colors.mutedForeground)
                                    }
                                }
                            }
                            if (state.fieldErrors["locations"] != null) {
                                Text(
                                    state.fieldErrors["locations"] ?: "",
                                    style = MaterialTheme.typography.bodySmall,
                                    color = colors.destructive,
                                )
                            }
                            if (state.locations.size < 50) {
                                TextButton(onClick = viewModel::addLocation) {
                                    Icon(ThreadsIcons.Add, contentDescription = null, modifier = Modifier.size(18.dp))
                                    Spacer(Modifier.size(6.dp))
                                    Text("Add delivery address")
                                }
                            }
                        }
                    }
                    "tare_item" -> {
                        ThreadsTextField(
                            value = state.weightText,
                            onValueChange = viewModel::onWeightChange,
                            label = "Weight (kg)",
                            enabled = !state.saving,
                            isError = state.fieldErrors["weight"] != null,
                            supportingText = state.fieldErrors["weight"],
                            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                        )
                        Text("Applies to", style = MaterialTheme.typography.labelLarge, color = colors.foreground)
                        SegmentedControl(
                            options = listOf("Per cone", "Per row"),
                            selectedIndex = if (state.appliesTo == "row") 1 else 0,
                            onSelect = { index -> viewModel.onAppliesToChange(if (index == 1) "row" else "cone") },
                            modifier = Modifier.fillMaxWidth(),
                        )
                    }
                }
                if (state.error != null) {
                    ScreenNotice(text = state.error ?: "")
                }
                Spacer(Modifier.height(4.dp))
                PrimaryButton(
                    text = "Save",
                    onClick = viewModel::save,
                    modifier = Modifier.fillMaxWidth(),
                    loading = state.saving,
                    enabled = !state.deleting,
                )
                if (!state.isNew) {
                    SecondaryButton(
                        text = "Delete ${info.singular}",
                        onClick = { confirmDelete = true },
                        modifier = Modifier.fillMaxWidth(),
                        icon = ThreadsIcons.Delete,
                        destructive = true,
                        loading = state.deleting,
                        enabled = !state.saving,
                    )
                }
                Spacer(Modifier.height(16.dp))
            }
        }
    }

    if (confirmDelete) {
        AlertDialog(
            onDismissRequest = { if (!state.deleting) confirmDelete = false },
            containerColor = colors.card,
            title = { Text("Delete ${state.name}?") },
            text = { Text("The ${info.singular} moves to the Recycle bin. You can restore it from there.") },
            confirmButton = {
                PrimaryButton(
                    text = "Delete",
                    onClick = {
                        confirmDelete = false
                        viewModel.delete()
                    },
                    destructive = true,
                    loading = state.deleting,
                )
            },
            dismissButton = {
                SecondaryButton(
                    text = "Cancel",
                    onClick = { confirmDelete = false },
                    enabled = !state.deleting,
                )
            },
        )
    }
}

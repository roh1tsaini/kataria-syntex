package com.katariasyntex.bizapp.threads.feature.settings

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.RadioButton
import androidx.compose.material3.RadioButtonDefaults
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
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.katariasyntex.bizapp.threads.BuildConfig
import com.katariasyntex.bizapp.threads.core.data.AppSettings
import com.katariasyntex.bizapp.threads.core.data.ThemeMode
import com.katariasyntex.bizapp.threads.core.designsystem.InfoRow
import com.katariasyntex.bizapp.threads.core.designsystem.LoadingState
import com.katariasyntex.bizapp.threads.core.designsystem.LocalThreadsColors
import com.katariasyntex.bizapp.threads.core.designsystem.PrimaryButton
import com.katariasyntex.bizapp.threads.core.designsystem.ScreenNotice
import com.katariasyntex.bizapp.threads.core.designsystem.SecondaryButton
import com.katariasyntex.bizapp.threads.core.designsystem.SegmentedControl
import com.katariasyntex.bizapp.threads.core.designsystem.StatusBadge
import com.katariasyntex.bizapp.threads.core.designsystem.ThreadsCard
import com.katariasyntex.bizapp.threads.core.designsystem.ThreadsDropdown
import com.katariasyntex.bizapp.threads.core.designsystem.ThreadsIcons
import com.katariasyntex.bizapp.threads.core.designsystem.Tone
import com.katariasyntex.bizapp.threads.core.network.AuthUserDto
import com.katariasyntex.bizapp.threads.core.network.DeviceInfoDto
import com.katariasyntex.bizapp.threads.core.network.MasterRecordDto
import com.katariasyntex.bizapp.threads.core.util.Formats

@Composable
fun SettingsScreen(
    user: AuthUserDto,
    settings: AppSettings,
    online: Boolean,
    companies: List<MasterRecordDto>,
    activeCompanyId: String?,
    onSetTheme: (ThemeMode) -> Unit,
    onSetTextSize: (Int) -> Unit,
    onSelectCompany: (MasterRecordDto) -> Unit,
    onSignOut: () -> Unit,
    onScanDevice: () -> Unit,
    viewModel: SettingsViewModel = hiltViewModel(),
) {
    val colors = LocalThreadsColors.current
    val state by viewModel.state.collectAsStateWithLifecycle()
    var confirmRevoke by remember { mutableStateOf<DeviceInfoDto?>(null) }
    var confirmSignOut by remember { mutableStateOf(false) }

    LaunchedEffect(Unit) { viewModel.loadDevices() }
    LaunchedEffect(online) { if (online) viewModel.loadDevices() }

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        item(key = "appearance") {
            ThreadsCard(modifier = Modifier.fillMaxWidth()) {
                Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Text("Appearance", style = MaterialTheme.typography.titleMedium, color = colors.foreground)
                    Text("Theme", style = MaterialTheme.typography.labelLarge, color = colors.foreground)
                    SegmentedControl(
                        options = ThemeMode.entries.map { it.label },
                        selectedIndex = ThemeMode.entries.indexOf(settings.themeMode),
                        onSelect = { index -> onSetTheme(ThemeMode.entries[index]) },
                        modifier = Modifier.fillMaxWidth(),
                    )
                    ThreadsDropdown(
                        label = "Text size",
                        options = (AppSettings.MIN_TEXT_SIZE..AppSettings.MAX_TEXT_SIZE).map { it.toString() to "$it px" },
                        selectedKey = settings.textSize.toString(),
                        onSelect = { key -> key?.toIntOrNull()?.let(onSetTextSize) },
                        placeholder = "${settings.textSize} px",
                    )
                }
            }
        }
        item(key = "company") {
            ThreadsCard(modifier = Modifier.fillMaxWidth()) {
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text("Company", style = MaterialTheme.typography.titleMedium, color = colors.foreground)
                    if (companies.isEmpty()) {
                        Text("No companies yet", style = MaterialTheme.typography.bodySmall, color = colors.mutedForeground)
                    } else {
                        companies.forEach { company ->
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(4.dp),
                            ) {
                                RadioButton(
                                    selected = company.id == activeCompanyId,
                                    onClick = { onSelectCompany(company) },
                                    colors = RadioButtonDefaults.colors(
                                        selectedColor = colors.primary,
                                        unselectedColor = colors.input,
                                    ),
                                )
                                Text(company.name, style = MaterialTheme.typography.bodyMedium, color = colors.foreground)
                            }
                        }
                    }
                }
            }
        }
        item(key = "devices") {
            ThreadsCard(modifier = Modifier.fillMaxWidth()) {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        Text(
                            "Connected devices",
                            style = MaterialTheme.typography.titleMedium,
                            color = colors.foreground,
                            modifier = Modifier.weight(1f),
                        )
                        SecondaryButton(
                            text = "Sign in device",
                            onClick = onScanDevice,
                            icon = ThreadsIcons.QrCodeScanner,
                        )
                    }
                    if (state.revokeError != null) {
                        ScreenNotice(
                            text = state.revokeError ?: "",
                            actionLabel = "Dismiss",
                            onAction = viewModel::clearRevokeError,
                        )
                    }
                    when {
                        state.devicesLoading && state.devices.isEmpty() -> LoadingState("Loading devices…")
                        state.devicesError != null && state.devices.isEmpty() -> ScreenNotice(
                            text = state.devicesError ?: "",
                            actionLabel = "Try again",
                            onAction = viewModel::loadDevices,
                        )
                        state.devices.isEmpty() -> Text(
                            "No devices yet",
                            style = MaterialTheme.typography.bodySmall,
                            color = colors.mutedForeground,
                        )
                        else -> {
                            state.devices.forEach { device ->
                                DeviceRow(
                                    device = device,
                                    revoking = state.revokingId == device.id,
                                    onRevoke = { confirmRevoke = device },
                                )
                            }
                            if (state.devicesError != null) {
                                ScreenNotice(
                                    text = state.devicesError ?: "",
                                    actionLabel = "Try again",
                                    onAction = viewModel::loadDevices,
                                )
                            }
                        }
                    }
                }
            }
        }
        item(key = "account") {
            ThreadsCard(modifier = Modifier.fillMaxWidth()) {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("Account", style = MaterialTheme.typography.titleMedium, color = colors.foreground)
                    Text(user.name, style = MaterialTheme.typography.bodyLarge, color = colors.foreground)
                    val contact = listOfNotNull(
                        user.email?.takeIf { it.isNotBlank() },
                        user.phone.takeIf { it.isNotBlank() },
                    ).joinToString(" · ")
                    if (contact.isNotEmpty()) {
                        Text(contact, style = MaterialTheme.typography.bodySmall, color = colors.mutedForeground)
                    }
                    Spacer(Modifier.size(4.dp))
                    SecondaryButton(
                        text = "Sign out",
                        onClick = { confirmSignOut = true },
                        modifier = Modifier.fillMaxWidth(),
                        icon = ThreadsIcons.Logout,
                        destructive = true,
                    )
                }
            }
        }
        item(key = "about") {
            ThreadsCard(modifier = Modifier.fillMaxWidth()) {
                Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text("About", style = MaterialTheme.typography.titleMedium, color = colors.foreground)
                    InfoRow("Installed version", BuildConfig.APP_VERSION)
                    InfoRow("App", "threads. for Android")
                    InfoRow(
                        "Server",
                        BuildConfig.API_BASE_URL.removePrefix("https://").removePrefix("http://").substringBefore("/"),
                    )
                }
            }
        }
    }

    val revokeTarget = confirmRevoke
    if (revokeTarget != null) {
        AlertDialog(
            onDismissRequest = { confirmRevoke = null },
            containerColor = colors.card,
            title = { Text("Revoke ${revokeTarget.label}?") },
            text = { Text("That device will be signed out.") },
            confirmButton = {
                PrimaryButton(
                    text = "Revoke",
                    onClick = {
                        confirmRevoke = null
                        viewModel.revoke(revokeTarget)
                    },
                    destructive = true,
                )
            },
            dismissButton = {
                SecondaryButton(text = "Cancel", onClick = { confirmRevoke = null })
            },
        )
    }

    if (confirmSignOut) {
        AlertDialog(
            onDismissRequest = { confirmSignOut = false },
            containerColor = colors.card,
            title = { Text("Sign out?") },
            text = { Text("You will need to sign in again on this device.") },
            confirmButton = {
                PrimaryButton(
                    text = "Sign out",
                    onClick = {
                        confirmSignOut = false
                        onSignOut()
                    },
                    destructive = true,
                )
            },
            dismissButton = {
                SecondaryButton(text = "Cancel", onClick = { confirmSignOut = false })
            },
        )
    }
}

@Composable
private fun DeviceRow(
    device: DeviceInfoDto,
    revoking: Boolean,
    onRevoke: () -> Unit,
) {
    val colors = LocalThreadsColors.current
    Row(
        modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Text(device.label, style = MaterialTheme.typography.titleSmall, color = colors.foreground)
                if (device.isCurrent) StatusBadge("This device", Tone.Primary)
            }
            Text(
                "${Formats.devicePlatformLabel(device.platform)} · Last seen ${Formats.fmtRelative(device.lastSeenAt)}",
                style = MaterialTheme.typography.bodySmall,
                color = colors.mutedForeground,
            )
        }
        if (!device.isCurrent) {
            TextButton(onClick = onRevoke, enabled = !revoking) {
                Text(
                    if (revoking) "Revoking…" else "Revoke",
                    style = MaterialTheme.typography.labelLarge,
                    color = colors.destructive,
                )
            }
        }
    }
}

package com.katariasyntex.bizapp.threads.feature.auth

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
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.katariasyntex.bizapp.threads.core.designsystem.InfoRow
import com.katariasyntex.bizapp.threads.core.designsystem.LoadingState
import com.katariasyntex.bizapp.threads.core.designsystem.LocalThreadsColors
import com.katariasyntex.bizapp.threads.core.designsystem.PrimaryButton
import com.katariasyntex.bizapp.threads.core.designsystem.ScreenNotice
import com.katariasyntex.bizapp.threads.core.designsystem.SecondaryButton
import com.katariasyntex.bizapp.threads.core.designsystem.ThreadsCard
import com.katariasyntex.bizapp.threads.core.designsystem.ThreadsIcons
import com.katariasyntex.bizapp.threads.core.designsystem.ThreadsTextField
import com.katariasyntex.bizapp.threads.core.designsystem.Tone
import com.katariasyntex.bizapp.threads.core.util.Formats

@Composable
fun ScanApproveScreen(
    onClose: () -> Unit,
    viewModel: ScanApproveViewModel = hiltViewModel(),
) {
    val colors = LocalThreadsColors.current
    val state by viewModel.state.collectAsStateWithLifecycle()
    if (state.scannerOpen) {
        QrScannerView(
            onScanned = viewModel::onScanned,
            onClose = viewModel::closeScanner,
            onEnterCode = {
                viewModel.closeScanner()
                viewModel.chooseCode()
            },
        )
        return
    }
    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .imePadding()
            .padding(horizontal = 16.dp, vertical = 8.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            IconButton(onClick = onClose) {
                Icon(ThreadsIcons.ArrowBack, contentDescription = "Back", tint = colors.foreground)
            }
            Text("Sign in device", style = MaterialTheme.typography.titleMedium, color = colors.foreground)
        }
        val approved = state.approved
        if (approved != null) {
            val info = state.info
            val approvedAs = if (approved.grantedSelf) "you" else (approved.grantedName ?: "the account")
            ThreadsCard(modifier = Modifier.fillMaxWidth()) {
                Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Icon(ThreadsIcons.CheckCircle, contentDescription = null, tint = colors.success, modifier = Modifier.size(36.dp))
                    Text("Approved", style = MaterialTheme.typography.headlineSmall, color = colors.foreground)
                    Text(
                        "${info?.deviceLabel ?: "That device"} can now sign in as $approvedAs.",
                        style = MaterialTheme.typography.bodyMedium,
                        color = colors.mutedForeground,
                    )
                    PrimaryButton(text = "Go home", onClick = onClose, modifier = Modifier.fillMaxWidth())
                }
            }
            return@Column
        }
        if (state.step == ScanStep.Choose) {
            ThreadsCard(modifier = Modifier.fillMaxWidth()) {
                Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Text("Sign in another device?", style = MaterialTheme.typography.headlineSmall, color = colors.foreground)
                    Text(
                        "Scan the QR code on the other device, or enter its login code.",
                        style = MaterialTheme.typography.bodySmall,
                        color = colors.mutedForeground,
                    )
                    val error = state.error
                    if (error != null) ScreenNotice(text = error)
                    SecondaryButton(
                        text = "Scan QR code",
                        onClick = viewModel::openScanner,
                        modifier = Modifier.fillMaxWidth(),
                        icon = ThreadsIcons.QrCodeScanner,
                    )
                    SecondaryButton(
                        text = "Enter login code",
                        onClick = viewModel::chooseCode,
                        modifier = Modifier.fillMaxWidth(),
                        icon = ThreadsIcons.Keyboard,
                    )
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Icon(ThreadsIcons.Shield, contentDescription = null, tint = colors.mutedForeground, modifier = Modifier.size(16.dp))
                        Text(
                            "Only approve a device you're signing in to.",
                            style = MaterialTheme.typography.bodySmall,
                            color = colors.mutedForeground,
                        )
                    }
                }
            }
            return@Column
        }
        ThreadsCard(modifier = Modifier.fillMaxWidth()) {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                if (state.step == ScanStep.Scanned) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Icon(ThreadsIcons.Check, contentDescription = null, tint = colors.success, modifier = Modifier.size(18.dp))
                        Text("QR code scanned", style = MaterialTheme.typography.labelLarge, color = colors.success)
                    }
                } else {
                    ThreadsTextField(
                        value = state.code,
                        onValueChange = viewModel::onCodeChange,
                        label = "Login code",
                        placeholder = "XXXX-XXXX-XXXX-XXXX",
                        enabled = !state.busy,
                        keyboardOptions = KeyboardOptions(
                            keyboardType = KeyboardType.Ascii,
                            capitalization = KeyboardCapitalization.Characters,
                            imeAction = ImeAction.Done,
                        ),
                        textStyle = MaterialTheme.typography.bodyLarge.copy(fontFamily = FontFamily.Monospace),
                    )
                }
                val error = state.error
                if (error != null) ScreenNotice(text = error)
                when {
                    state.infoLoading -> LoadingState("Checking the device…")
                    state.infoError != null -> ScreenNotice(
                        text = state.infoError ?: "",
                        actionLabel = "Try again",
                        onAction = viewModel::retryInfo,
                    )
                    state.info != null -> {
                        val info = state.info!!
                        if (info.status != "pending") {
                            Text(
                                if (info.status == "approved") "Already approved" else "Code no longer valid",
                                style = MaterialTheme.typography.titleMedium,
                                color = colors.foreground,
                            )
                            Text(
                                "Show a fresh QR code on the other device and scan it again.",
                                style = MaterialTheme.typography.bodySmall,
                                color = colors.mutedForeground,
                            )
                            SecondaryButton(
                                text = "Scan again",
                                onClick = viewModel::openScanner,
                                modifier = Modifier.fillMaxWidth(),
                                icon = ThreadsIcons.QrCodeScanner,
                            )
                            SecondaryButton(
                                text = "Enter code instead",
                                onClick = viewModel::chooseCode,
                                modifier = Modifier.fillMaxWidth(),
                                icon = ThreadsIcons.Keyboard,
                            )
                        } else {
                            val deviceName = listOfNotNull(
                                info.deviceLabel?.takeIf { it.isNotBlank() } ?: "Unknown device",
                                info.platform?.let { Formats.devicePlatformLabel(it) },
                            ).joinToString(" · ")
                            Column {
                                InfoRow("Device", deviceName)
                                InfoRow("Signs in as", info.accountName ?: "your account")
                                InfoRow("Expires", info.expiresAt?.let { Formats.fmtDateTime(it) } ?: "Unknown")
                            }
                            if (state.step == ScanStep.Scanned) {
                                ThreadsTextField(
                                    value = state.suffix,
                                    onValueChange = viewModel::onSuffixChange,
                                    label = "Code ends in",
                                    enabled = !state.busy,
                                    keyboardOptions = KeyboardOptions(
                                        keyboardType = KeyboardType.Number,
                                        imeAction = ImeAction.Done,
                                    ),
                                    textStyle = MaterialTheme.typography.titleMedium.copy(fontFamily = FontFamily.Monospace),
                                )
                                PrimaryButton(
                                    text = "Approve login",
                                    onClick = viewModel::approve,
                                    modifier = Modifier.fillMaxWidth(),
                                    enabled = state.suffix.length == 4,
                                    loading = state.busy,
                                )
                            } else {
                                PrimaryButton(
                                    text = "Approve device",
                                    onClick = viewModel::approve,
                                    modifier = Modifier.fillMaxWidth(),
                                    loading = state.busy,
                                )
                            }
                        }
                    }
                    else -> Unit
                }
                if (state.step == ScanStep.Scanned) {
                    SecondaryButton(
                        text = "Enter full code instead",
                        onClick = viewModel::chooseCode,
                        modifier = Modifier.fillMaxWidth(),
                        icon = ThreadsIcons.Keyboard,
                    )
                } else {
                    SecondaryButton(
                        text = "Scan QR code instead",
                        onClick = viewModel::openScanner,
                        modifier = Modifier.fillMaxWidth(),
                        icon = ThreadsIcons.QrCodeScanner,
                    )
                }
            }
        }
        Spacer(Modifier.height(8.dp))
    }
}

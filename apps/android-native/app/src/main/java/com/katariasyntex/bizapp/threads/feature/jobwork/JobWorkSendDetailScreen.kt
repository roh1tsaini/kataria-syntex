package com.katariasyntex.bizapp.threads.feature.jobwork

import androidx.compose.foundation.clickable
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
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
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
import com.katariasyntex.bizapp.threads.core.designsystem.ErrorState
import com.katariasyntex.bizapp.threads.core.designsystem.InfoRow
import com.katariasyntex.bizapp.threads.core.designsystem.LoadingState
import com.katariasyntex.bizapp.threads.core.designsystem.LocalThreadsColors
import com.katariasyntex.bizapp.threads.core.designsystem.PrimaryButton
import com.katariasyntex.bizapp.threads.core.designsystem.ScreenNotice
import com.katariasyntex.bizapp.threads.core.designsystem.SecondaryButton
import com.katariasyntex.bizapp.threads.core.designsystem.SectionHeading
import com.katariasyntex.bizapp.threads.core.designsystem.StatusBadge
import com.katariasyntex.bizapp.threads.core.designsystem.ThreadsCard
import com.katariasyntex.bizapp.threads.core.designsystem.ThreadsConfirmDialog
import com.katariasyntex.bizapp.threads.core.designsystem.ThreadsIcons
import com.katariasyntex.bizapp.threads.core.designsystem.ThreadsPullRefresh
import com.katariasyntex.bizapp.threads.core.network.JobWorkSendRecordDto
import com.katariasyntex.bizapp.threads.core.print.DocumentPrinter
import com.katariasyntex.bizapp.threads.core.print.findActivity
import com.katariasyntex.bizapp.threads.core.util.Formats
import com.katariasyntex.bizapp.threads.core.util.JobWorkMath
import kotlinx.coroutines.launch

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun JobWorkSendDetailScreen(
    sendId: String,
    companyId: String?,
    online: Boolean,
    onBack: () -> Unit,
    onEdit: () -> Unit,
    onReceiveBack: () -> Unit,
    onOpenOrder: (String) -> Unit,
    viewModel: JobWorkSendDetailViewModel = hiltViewModel(),
) {
    val colors = LocalThreadsColors.current
    val state by viewModel.state.collectAsStateWithLifecycle()
    var confirmDelete by remember { mutableStateOf(false) }
    var confirmClose by remember { mutableStateOf<Boolean?>(null) }
    val context = LocalContext.current
    val activity = remember(context) { context.findActivity() }
    val scope = rememberCoroutineScope()
    val runPrint: (Boolean) -> Unit = { share ->
        scope.launch {
            val document = viewModel.buildPrintDocument() ?: return@launch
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

    LaunchedEffect(sendId, companyId) { viewModel.load(sendId, companyId) }
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { viewModel.onResume(sendId, companyId) }
    LaunchedEffect(online) { if (online) viewModel.onBackOnline(sendId, companyId) }
    LaunchedEffect(state.deleted) { if (state.deleted) onBack() }

    val record = state.record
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
                record?.let { "${it.sendNo} · ${it.jobWorkerName}" } ?: "Job Work Challan",
                style = MaterialTheme.typography.titleMedium,
                color = colors.foreground,
                modifier = Modifier.weight(1f),
            )
            if (record != null) {
                val status = JobWorkMath.sendStatus(record)
                StatusBadge(status.label, sendStatusTone(status.tone))
                Spacer(Modifier.size(8.dp))
            }
        }
        when {
            state.loading && record == null -> LoadingState("Loading Job Work Challan…", modifier = Modifier.fillMaxWidth())
            state.error != null && record == null -> ErrorState(
                message = state.error ?: "",
                onRetry = { viewModel.refresh(sendId, companyId) },
                modifier = Modifier.fillMaxWidth(),
            )
            record != null -> ThreadsPullRefresh(
                refreshing = state.refreshing,
                onRefresh = { viewModel.refresh(sendId, companyId) },
                modifier = Modifier.fillMaxSize(),
            ) {
                LazyColumn(
                    modifier = Modifier.fillMaxSize(),
                    contentPadding = PaddingValues(16.dp),
                    verticalArrangement = Arrangement.spacedBy(14.dp),
                ) {
                    if (state.error != null) {
                        item(key = "error") {
                            ScreenNotice(
                                text = state.error ?: "",
                                actionLabel = "Try again",
                                onAction = { viewModel.refresh(sendId, companyId) },
                            )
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
                    item(key = "summary") {
                        SendSummaryCard(
                            record = record,
                            onOpenOrder = onOpenOrder,
                        )
                    }
                    item(key = "rows-heading") {
                        SectionHeading(title = "Rows", count = record.rows.size.toString())
                    }
                    items(record.rows, key = { it.key.ifBlank { it.lotNo + it.boxNo } }) { row ->
                        SendRowDetailCard(row)
                    }
                    item(key = "actions") {
                        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                            PrimaryButton(
                                text = "Edit Job Work Challan",
                                onClick = onEdit,
                                modifier = Modifier.fillMaxWidth(),
                                icon = ThreadsIcons.Edit,
                            )
                            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                                SecondaryButton(
                                    text = "Print",
                                    onClick = { runPrint(false) },
                                    modifier = Modifier.weight(1f),
                                    icon = ThreadsIcons.Print,
                                    enabled = !state.printBusy,
                                )
                                SecondaryButton(
                                    text = "Share PDF",
                                    onClick = { runPrint(true) },
                                    modifier = Modifier.weight(1f),
                                    icon = ThreadsIcons.Share,
                                    enabled = !state.printBusy,
                                )
                            }
                            SecondaryButton(
                                text = "Receive back",
                                onClick = onReceiveBack,
                                modifier = Modifier.fillMaxWidth(),
                                icon = ThreadsIcons.SwapVert,
                            )
                            SecondaryButton(
                                text = if (record.closedManually) "Reopen Job Work Challan" else "Close Job Work Challan",
                                onClick = {
                                    val closing = !record.closedManually
                                    val pendingKg = JobWorkMath.jobWorkSendPendingKg(record)
                                    if (pendingKg <= 0) {
                                        viewModel.closeSend(sendId, companyId, closing)
                                    } else {
                                        confirmClose = closing
                                    }
                                },
                                modifier = Modifier.fillMaxWidth(),
                                icon = if (record.closedManually) ThreadsIcons.Undo else ThreadsIcons.CheckCircle,
                                loading = state.actionBusy,
                            )
                            SecondaryButton(
                                text = "Delete Job Work Challan",
                                onClick = { confirmDelete = true },
                                modifier = Modifier.fillMaxWidth(),
                                icon = ThreadsIcons.Delete,
                                destructive = true,
                                loading = state.actionBusy,
                            )
                        }
                    }
                }
            }
        }
    }

    if (confirmDelete && record != null) {
        ThreadsConfirmDialog(
            title = "Delete this job work entry?",
            text = "The entry moves to the Recycle bin and its linked order effects are reversed.",
            confirmLabel = "Delete",
            destructive = true,
            loading = state.actionBusy,
            onConfirm = {
                confirmDelete = false
                viewModel.deleteSend(sendId, companyId)
            },
            onDismiss = { confirmDelete = false },
        )
    }

    val closing = confirmClose
    if (closing != null && record != null) {
        val pendingKg = JobWorkMath.jobWorkSendPendingKg(record)
        ThreadsConfirmDialog(
            title = "${if (closing) "Close" else "Reopen"} ${record.sendNo}?",
            text = JobWorkMath.jobWorkSendPendingWarning(pendingKg, closing),
            confirmLabel = if (closing) "Close Job Work Challan" else "Reopen Job Work Challan",
            loading = state.actionBusy,
            onConfirm = {
                confirmClose = null
                viewModel.closeSend(sendId, companyId, closing)
            },
            onDismiss = { confirmClose = null },
        )
    }
}

@Composable
private fun SendSummaryCard(record: JobWorkSendRecordDto, onOpenOrder: (String) -> Unit) {
    val colors = LocalThreadsColors.current
    val status = JobWorkMath.sendStatus(record)
    val receivedGood = record.receivedGoodKg ?: 0.0
    val receivedReject = record.receivedRejectKg ?: 0.0
    val pendingKg = JobWorkMath.jobWorkSendPendingKg(record)
    val financialYear = record.financialYear.ifBlank { JobWorkMath.financialYearLabel(record.date) }
    ThreadsCard(modifier = Modifier.fillMaxWidth()) {
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text("Sent ${Formats.fmtDay(record.date)} · $financialYear", style = MaterialTheme.typography.bodySmall, color = colors.mutedForeground)
            Text("Net sent", style = MaterialTheme.typography.labelSmall, color = colors.mutedForeground)
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(
                    "${Formats.fmtKg(record.totalNetKg)} kg",
                    style = MaterialTheme.typography.headlineSmall,
                    color = colors.foreground,
                )
                Text(
                    "· ${Formats.fmtInt(record.totalRows)} ${if (record.totalRows == 1) "row" else "rows"}",
                    style = MaterialTheme.typography.bodySmall,
                    color = colors.mutedForeground,
                )
                StatusBadge(status.label, sendStatusTone(status.tone))
            }
            Text(
                "Gross ${Formats.fmtKg(record.totalGrossKg)} kg · Tare ${Formats.fmtKg(record.totalLessKg)} kg · ${Formats.fmtInt(record.totalCones)} cones",
                style = MaterialTheme.typography.bodySmall,
                color = colors.mutedForeground,
            )
            Spacer(Modifier.size(4.dp))
            InfoRow("Received good", "${Formats.fmtKg(receivedGood)} kg")
            InfoRow("Received reject", if (receivedReject > 0) "${Formats.fmtKg(receivedReject)} kg" else "None")
            InfoRow("Pending", if (pendingKg > 0) "${Formats.fmtKg(pendingKg)} kg" else "Nothing pending")
            val orderId = record.orderId
            val orderNo = record.orderNo.orEmpty()
            if (orderId != null) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clickable { onOpenOrder(orderId) }
                        .padding(vertical = 6.dp),
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    Text("Order", style = MaterialTheme.typography.bodySmall, color = colors.mutedForeground, modifier = Modifier.padding(end = 0.dp))
                    Text(
                        orderNo.ifBlank { "Open order" },
                        style = MaterialTheme.typography.bodyMedium,
                        color = colors.primary,
                        modifier = Modifier.weight(1f),
                    )
                }
            } else {
                InfoRow("Order", orderNo.ifBlank { "No order" })
            }
            if (record.deliveryLocationLabel.isNotBlank()) {
                InfoRow("Delivery address", record.deliveryLocationLabel)
            }
            InfoRow(
                "Received cones",
                if ((record.receivedCones ?: 0) > 0) Formats.fmtInt(record.receivedCones ?: 0) else "None",
            )
            if (!record.remarks.isNullOrBlank()) {
                InfoRow("Remarks", record.remarks.orEmpty())
            }
        }
    }
}

@Composable
private fun SendRowDetailCard(row: com.katariasyntex.bizapp.threads.core.network.JobWorkSendRowDto) {
    val colors = LocalThreadsColors.current
    val weights = remember(row) { JobWorkMath.directRowWeights(row.grossKg, row.lessKg) }
    ThreadsCard(modifier = Modifier.fillMaxWidth(), contentPadding = PaddingValues(14.dp)) {
        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text("Row", style = MaterialTheme.typography.titleSmall, color = colors.foreground)
            InfoRow("Box no", row.boxNo.ifBlank { "No box" })
            InfoRow("Lot no", row.lotNo.ifBlank { "No lot" })
            InfoRow("Denier / quality", row.denier.ifBlank { "Not recorded" })
            InfoRow("Color", row.colorLabel.ifBlank { "Undyed / Raw" })
            InfoRow("Bags", row.bags.ifBlank { "None" })
            InfoRow("Cones", row.cones.ifBlank { "None" })
            InfoRow("Gross weight", "${Formats.fmtKg(weights.grossKg)} kg")
            InfoRow("Tare weight", "${Formats.fmtKg(weights.lessKg)} kg")
            InfoRow("Net weight", "${Formats.fmtKg(weights.netKg)} kg")
        }
    }
}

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
import com.katariasyntex.bizapp.threads.core.designsystem.Tone
import com.katariasyntex.bizapp.threads.core.network.JobWorkReceiveRecordDto
import com.katariasyntex.bizapp.threads.core.network.JobWorkReceiveRowDto
import com.katariasyntex.bizapp.threads.core.print.DocumentPrinter
import com.katariasyntex.bizapp.threads.core.print.findActivity
import com.katariasyntex.bizapp.threads.core.util.Formats
import com.katariasyntex.bizapp.threads.core.util.JobWorkMath
import kotlinx.coroutines.launch

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun JobWorkReceiveDetailScreen(
    receiveId: String,
    companyId: String?,
    online: Boolean,
    onBack: () -> Unit,
    onEdit: () -> Unit,
    onOpenSend: (String) -> Unit,
    onOpenOrder: (String) -> Unit,
    viewModel: JobWorkReceiveDetailViewModel = hiltViewModel(),
) {
    val colors = LocalThreadsColors.current
    val state by viewModel.state.collectAsStateWithLifecycle()
    var confirmDelete by remember { mutableStateOf(false) }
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

    LaunchedEffect(receiveId, companyId) { viewModel.load(receiveId, companyId) }
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { viewModel.onResume(receiveId, companyId) }
    LaunchedEffect(online) { if (online) viewModel.onBackOnline(receiveId, companyId) }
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
                record?.let { "${it.receiveNo} · ${it.jobWorkerName}" } ?: "Job Work Receive",
                style = MaterialTheme.typography.titleMedium,
                color = colors.foreground,
                modifier = Modifier.weight(1f),
            )
        }
        when {
            state.loading && record == null -> LoadingState("Loading receive…", modifier = Modifier.fillMaxWidth())
            state.error != null && record == null -> ErrorState(
                message = state.error ?: "",
                onRetry = { viewModel.refresh(receiveId, companyId) },
                modifier = Modifier.fillMaxWidth(),
            )
            record != null -> ThreadsPullRefresh(
                refreshing = state.refreshing,
                onRefresh = { viewModel.refresh(receiveId, companyId) },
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
                                onAction = { viewModel.refresh(receiveId, companyId) },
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
                    val sentKg = state.linkedSendSentKg
                    val cumulative = state.linkedSendCumulativeReceivedKg
                    if (
                        record.sendLinks.isNotEmpty() &&
                        sentKg != null &&
                        cumulative != null &&
                        cumulative > sentKg
                    ) {
                        item(key = "over-receipt") {
                            ScreenNotice(
                                tone = Tone.Warning,
                                text = "Received ${Formats.fmtKg(cumulative)} kg across linked receives, above ${Formats.fmtKg(sentKg)} kg sent. Review linked receives or edit this entry.",
                            )
                        }
                    }
                    item(key = "summary") {
                        ReceiveSummaryCard(
                            record = record,
                            onOpenSend = onOpenSend,
                            onOpenOrder = onOpenOrder,
                        )
                    }
                    item(key = "rows-heading") {
                        SectionHeading(title = "Rows", count = record.rows.size.toString())
                    }
                    items(record.rows, key = { it.key.ifBlank { it.boxNo + it.lotNo } }) { row ->
                        ReceiveRowDetailCard(row, record)
                    }
                    item(key = "actions") {
                        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                            PrimaryButton(
                                text = "Edit receive",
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
                                text = "Delete receive",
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
                viewModel.deleteReceive(receiveId, companyId)
            },
            onDismiss = { confirmDelete = false },
        )
    }
}

@Composable
private fun ReceiveSummaryCard(
    record: JobWorkReceiveRecordDto,
    onOpenSend: (String) -> Unit,
    onOpenOrder: (String) -> Unit,
) {
    val colors = LocalThreadsColors.current
    val financialYear = record.financialYear.ifBlank { JobWorkMath.financialYearLabel(record.date) }
    ThreadsCard(modifier = Modifier.fillMaxWidth()) {
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text("Received ${Formats.fmtDay(record.date)} · $financialYear", style = MaterialTheme.typography.bodySmall, color = colors.mutedForeground)
            Text("Good received", style = MaterialTheme.typography.labelSmall, color = colors.mutedForeground)
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(
                    "${Formats.fmtKg(record.totalGoodKg)} kg",
                    style = MaterialTheme.typography.headlineSmall,
                    color = colors.foreground,
                )
                Text(
                    "· ${Formats.fmtInt(record.totalRows)} ${if (record.totalRows == 1) "row" else "rows"}",
                    style = MaterialTheme.typography.bodySmall,
                    color = colors.mutedForeground,
                )
            }
            Text(
                "Reject ${Formats.fmtKg(record.totalRejectKg)} kg · Net ${Formats.fmtKg(record.totalNetKg)} kg · ${Formats.fmtCount(record.totalCones, "cone", "cones")}",
                style = MaterialTheme.typography.bodySmall,
                color = colors.mutedForeground,
            )
            Spacer(Modifier.size(4.dp))
            InfoRow("Worker challan no", record.workerChallanNo.ifBlank { "Not recorded" })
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
                    Text("Order", style = MaterialTheme.typography.bodySmall, color = colors.mutedForeground)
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
            if (record.sendLinks.isEmpty()) {
                InfoRow("Linked sends", "No linked send")
            } else {
                Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text("Linked sends", style = MaterialTheme.typography.bodySmall, color = colors.mutedForeground)
                    Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        record.sendLinks.forEach { link ->
                            Text(
                                link.sendNo.ifBlank { "Send" },
                                style = MaterialTheme.typography.bodyMedium,
                                color = colors.primary,
                                modifier = Modifier.clickable { onOpenSend(link.sendId) },
                            )
                        }
                    }
                }
            }
            InfoRow(
                "Tare items",
                if (record.tareItems.isEmpty()) "None" else record.tareItems.joinToString(", ") { it.label },
            )
            if (!record.remarks.isNullOrBlank()) {
                InfoRow("Remarks", record.remarks.orEmpty())
            }
        }
    }
}

@Composable
private fun ReceiveRowDetailCard(row: JobWorkReceiveRowDto, record: JobWorkReceiveRecordDto) {
    val colors = LocalThreadsColors.current
    val weights = remember(row, record.tareItems) {
        JobWorkMath.boxWeights(row.cones, row.grossKg, row.baseTareKg, row.lessKg, record.tareItems)
    }
    val breakdown = remember(row, record.tareItems) {
        JobWorkMath.tareBreakdown(row.cones, row.grossKg, row.baseTareKg, row.lessKg, record.tareItems)
    }
    ThreadsCard(modifier = Modifier.fillMaxWidth(), contentPadding = PaddingValues(14.dp)) {
        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(
                    row.boxNo.ifBlank { "Row" },
                    style = MaterialTheme.typography.titleSmall,
                    color = colors.foreground,
                    modifier = Modifier.weight(1f),
                )
                if (row.isReject) StatusBadge("Reject", Tone.Warning)
            }
            InfoRow("Lot no", row.lotNo.ifBlank { "No lot" })
            InfoRow("Denier / quality", row.denier.ifBlank { "Not recorded" })
            InfoRow("Color", row.colorLabel.ifBlank { "Undyed / Raw" })
            InfoRow("Bags", row.bags.ifBlank { "None" })
            InfoRow("Cones", row.cones.ifBlank { "None" })
            InfoRow("Gross weight", "${Formats.fmtKg(weights.grossKg)} kg")
            InfoRow("Tare weight", "${Formats.fmtKg(weights.lessKg)} kg")
            if (breakdown.items.isNotEmpty() || breakdown.baseTareKg > 0) {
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
            InfoRow("Net weight", "${Formats.fmtKg(weights.netKg)} kg")
            if (row.isReject) {
                InfoRow("Reject note", row.rejectNote.ifBlank { "No note" })
            }
        }
    }
}

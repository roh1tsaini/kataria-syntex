package com.katariasyntex.bizapp.threads.feature.challans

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
import com.katariasyntex.bizapp.threads.core.network.ChallanRecordDto
import com.katariasyntex.bizapp.threads.core.network.ChallanRowDto
import com.katariasyntex.bizapp.threads.core.print.DocumentPrinter
import com.katariasyntex.bizapp.threads.core.print.findActivity
import com.katariasyntex.bizapp.threads.core.util.Formats
import com.katariasyntex.bizapp.threads.core.util.JobWorkMath
import kotlinx.coroutines.launch

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ChallanDetailScreen(
    challanId: String,
    companyId: String?,
    online: Boolean,
    autoPrint: Boolean = false,
    onBack: () -> Unit,
    onEdit: () -> Unit,
    onOpenOrder: (String) -> Unit,
    viewModel: ChallanDetailViewModel = hiltViewModel(),
) {
    val colors = LocalThreadsColors.current
    val state by viewModel.state.collectAsStateWithLifecycle()
    val context = LocalContext.current
    val activity = remember(context) { context.findActivity() }
    val scope = rememberCoroutineScope()
    var confirmDelete by remember { mutableStateOf(false) }
    var autoPrinted by remember { mutableStateOf(false) }

    LaunchedEffect(challanId, companyId) { viewModel.load(challanId, companyId) }
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { viewModel.onResume(challanId, companyId) }
    LaunchedEffect(online) { if (online) viewModel.onBackOnline(challanId, companyId) }
    LaunchedEffect(state.deleted) { if (state.deleted) onBack() }

    val record = state.record
    val runPrint: (Boolean, Boolean) -> Unit = { triplicate, share ->
        scope.launch {
            val document = viewModel.buildPrintDocument(triplicate) ?: return@launch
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

    LaunchedEffect(record?.id, autoPrint) {
        if (autoPrint && !autoPrinted && record != null) {
            autoPrinted = true
            runPrint(false, false)
        }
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
                record?.let { "${it.challanNo} · ${it.partyName}" } ?: "Challan",
                style = MaterialTheme.typography.titleMedium,
                color = colors.foreground,
                modifier = Modifier.weight(1f),
            )
            if (record != null) {
                StatusBadge(
                    if (record.challanType == "custom") "Custom" else "Delivery",
                    if (record.challanType == "custom") Tone.Secondary else Tone.Primary,
                )
                Spacer(Modifier.size(8.dp))
            }
        }
        when {
            state.loading && record == null -> LoadingState("Loading challan…", modifier = Modifier.fillMaxWidth())
            state.error != null && record == null -> ErrorState(
                message = state.error ?: "",
                onRetry = { viewModel.refresh(challanId, companyId) },
                modifier = Modifier.fillMaxWidth(),
            )
            record != null -> ThreadsPullRefresh(
                refreshing = state.refreshing,
                onRefresh = { viewModel.refresh(challanId, companyId) },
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
                                onAction = { viewModel.refresh(challanId, companyId) },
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
                        ChallanSummaryCard(record = record, onOpenOrder = onOpenOrder)
                    }
                    item(key = "rows-heading") {
                        SectionHeading(title = "Items", count = record.rows.size.toString())
                    }
                    items(record.rows, key = { it.key.ifBlank { it.lotNo + it.boxNo } }) { row ->
                        ChallanRowDetailCard(row, record)
                    }
                    item(key = "actions") {
                        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                            PrimaryButton(
                                text = "Edit challan",
                                onClick = onEdit,
                                modifier = Modifier.fillMaxWidth(),
                                icon = ThreadsIcons.Edit,
                            )
                            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                                SecondaryButton(
                                    text = "Print",
                                    onClick = { runPrint(false, false) },
                                    modifier = Modifier.weight(1f),
                                    icon = ThreadsIcons.Print,
                                    enabled = !state.printBusy,
                                )
                                SecondaryButton(
                                    text = "Print 3 copies",
                                    onClick = { runPrint(true, false) },
                                    modifier = Modifier.weight(1f),
                                    icon = ThreadsIcons.Print,
                                    enabled = !state.printBusy,
                                )
                            }
                            SecondaryButton(
                                text = "Share PDF",
                                onClick = { runPrint(false, true) },
                                modifier = Modifier.fillMaxWidth(),
                                icon = ThreadsIcons.Share,
                                enabled = !state.printBusy,
                            )
                            SecondaryButton(
                                text = "Delete challan",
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
            title = "Delete this challan entry?",
            text = "The entry moves to the Recycle bin and its order effects are reversed.",
            confirmLabel = "Delete",
            destructive = true,
            loading = state.actionBusy,
            onConfirm = {
                confirmDelete = false
                viewModel.deleteChallan(challanId, companyId)
            },
            onDismiss = { confirmDelete = false },
        )
    }
}

@Composable
private fun ChallanSummaryCard(record: ChallanRecordDto, onOpenOrder: (String) -> Unit) {
    val colors = LocalThreadsColors.current
    val financialYear = record.financialYear.ifBlank { JobWorkMath.financialYearLabel(record.date) }
    ThreadsCard(modifier = Modifier.fillMaxWidth()) {
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(
                "${ChallanRules.challanTypeTitle(record)} · ${Formats.fmtDay(record.date)} · ${JobWorkMath.financialYearDisplay(financialYear)}",
                style = MaterialTheme.typography.bodySmall,
                color = colors.mutedForeground,
            )
            Text("Total net", style = MaterialTheme.typography.labelSmall, color = colors.mutedForeground)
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
            }
            Text(
                "Gross ${Formats.fmtKg(record.totalGrossKg)} kg · Tare ${Formats.fmtKg(record.totalLessKg)} kg" +
                    if (record.totalCones > 0) " · ${Formats.fmtCount(record.totalCones, "cone", "cones")}" else "",
                style = MaterialTheme.typography.bodySmall,
                color = colors.mutedForeground,
            )
            Spacer(Modifier.size(4.dp))
            val orderId = record.orderId
            val orderNo = record.orderNo.orEmpty()
            if (record.challanType != "custom" && orderId != null) {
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
            }
            if (record.deliveryLocationLabel.isNotBlank()) {
                InfoRow("Delivery address", record.deliveryLocationLabel)
            }
            if (!record.remarks.isNullOrBlank()) {
                InfoRow("Remarks", record.remarks.orEmpty())
            }
        }
    }
}

@Composable
private fun ChallanRowDetailCard(row: ChallanRowDto, record: ChallanRecordDto) {
    val colors = LocalThreadsColors.current
    val weights = remember(row, record.tareItems) {
        JobWorkMath.boxWeights(row.cones, row.grossKg, row.baseTareKg, row.lessKg, record.tareItems)
    }
    val breakdown = remember(row, record.tareItems) {
        JobWorkMath.tareBreakdown(row.cones, row.grossKg, row.baseTareKg, row.lessKg, record.tareItems)
    }
    ThreadsCard(modifier = Modifier.fillMaxWidth(), contentPadding = PaddingValues(14.dp)) {
        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(
                row.boxNo.ifBlank { "Item" },
                style = MaterialTheme.typography.titleSmall,
                color = colors.foreground,
            )
            InfoRow("Box no", row.boxNo.ifBlank { "Not recorded" })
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
        }
    }
}

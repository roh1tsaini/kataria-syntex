package com.katariasyntex.bizapp.threads.feature.orders

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.AlertDialog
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
import com.katariasyntex.bizapp.threads.core.designsystem.ThreadsIcons
import com.katariasyntex.bizapp.threads.core.designsystem.ThreadsPullRefresh
import com.katariasyntex.bizapp.threads.core.designsystem.Tone
import com.katariasyntex.bizapp.threads.core.network.OrderLineDto
import com.katariasyntex.bizapp.threads.core.network.OrderLinkedRecordDto
import com.katariasyntex.bizapp.threads.core.network.OrderProgressDto
import com.katariasyntex.bizapp.threads.core.network.OrderRecordDto
import com.katariasyntex.bizapp.threads.core.print.DocumentPrinter
import com.katariasyntex.bizapp.threads.core.print.findActivity
import com.katariasyntex.bizapp.threads.core.util.Formats
import kotlinx.coroutines.launch

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun OrderDetailScreen(
    orderId: String,
    companyId: String?,
    online: Boolean,
    onBack: () -> Unit,
    onEdit: () -> Unit = {},
    viewModel: OrderDetailViewModel = hiltViewModel(),
) {
    val colors = LocalThreadsColors.current
    val state by viewModel.state.collectAsStateWithLifecycle()
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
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

    LaunchedEffect(orderId, companyId) { viewModel.load(orderId, companyId) }
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { viewModel.onResume(orderId, companyId) }
    LaunchedEffect(online) { if (online) viewModel.onBackOnline(orderId, companyId) }
    LaunchedEffect(state.deleted) { if (state.deleted) onBack() }

    val order = state.order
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
                order?.let { Formats.formatOrderNumber(it.number) } ?: "Order",
                style = MaterialTheme.typography.titleMedium,
                color = colors.foreground,
                modifier = Modifier.weight(1f),
            )
            if (order != null) {
                StatusBadge(Formats.orderStatusLabel(order.status), orderStatusTone(order.status))
                Spacer(Modifier.width(8.dp))
            }
        }
        when {
            state.loading && order == null -> LoadingState("Loading order…", modifier = Modifier.fillMaxWidth())
            state.error != null && order == null -> ErrorState(
                message = state.error ?: "",
                onRetry = { viewModel.refresh(orderId, companyId) },
                modifier = Modifier.fillMaxWidth(),
            )
            order != null -> ThreadsPullRefresh(
                refreshing = state.refreshing,
                onRefresh = { viewModel.refresh(orderId, companyId) },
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
                                onAction = { viewModel.refresh(orderId, companyId) },
                            )
                        }
                    }
                    if (state.deleteError != null) {
                        item(key = "delete-error") {
                            ScreenNotice(
                                text = state.deleteError ?: "",
                                actionLabel = "Dismiss",
                                onAction = viewModel::clearDeleteError,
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
                    item(key = "facts") {
                        ThreadsCard(modifier = Modifier.fillMaxWidth()) {
                            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                Text(order.partyName, style = MaterialTheme.typography.titleLarge, color = colors.foreground)
                                Text(
                                    "${Formats.formatOrderNumber(order.number)} · ${Formats.orderStatusLabel(order.status)}",
                                    style = MaterialTheme.typography.bodySmall,
                                    color = colors.mutedForeground,
                                )
                                Spacer(Modifier.size(6.dp))
                                InfoRow("Order date", Formats.fmtDay(order.date))
                                InfoRow("Due / Delivery date", order.dueDate?.let { Formats.fmtDay(it) } ?: "Not set")
                                if (!order.deliveryLocationAddress.isNullOrBlank()) {
                                    InfoRow("Delivery address", order.deliveryLocationAddress)
                                }
                                if (!order.statusReason.isNullOrBlank()) {
                                    InfoRow("Status reason", order.statusReason)
                                }
                                if (!order.notes.isNullOrBlank()) {
                                    InfoRow("Notes", order.notes)
                                }
                            }
                        }
                    }
                    item(key = "progress") {
                        ProgressCard(order.progress)
                    }
                    item(key = "items-heading") {
                        SectionHeading(
                            title = "Items",
                            count = order.lines.size.toString(),
                        )
                    }
                    items(order.lines, key = { it.id.ifEmpty { "line-${it.position}" } }) { line ->
                        LineCard(line)
                    }
                    item(key = "linked-heading") {
                        SectionHeading(
                            title = "Linked movements",
                            count = state.linkedRecords.size.toString(),
                        )
                    }
                    if (state.linkedRecords.isEmpty()) {
                        item(key = "linked-empty") {
                            Text(
                                "No linked movements yet.",
                                style = MaterialTheme.typography.bodySmall,
                                color = colors.mutedForeground,
                            )
                        }
                    } else {
                        items(state.linkedRecords, key = { "${it.kind}:${it.id}" }) { record ->
                            LinkedRecordCard(record)
                        }
                    }
                    item(key = "actions") {
                        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                            SecondaryButton(
                                text = "Edit order",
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
                                text = "Change status",
                                onClick = viewModel::openStatusSheet,
                                modifier = Modifier.fillMaxWidth(),
                                icon = ThreadsIcons.SwapVert,
                            )
                            SecondaryButton(
                                text = "Delete order",
                                onClick = { confirmDelete = true },
                                modifier = Modifier.fillMaxWidth(),
                                icon = ThreadsIcons.Delete,
                                destructive = true,
                                loading = state.deleting,
                            )
                        }
                    }
                }
            }
        }
    }

    if (confirmDelete && order != null) {
        AlertDialog(
            onDismissRequest = { if (!state.deleting) confirmDelete = false },
            containerColor = colors.card,
            title = { Text("Delete ${Formats.formatOrderNumber(order.number)}?") },
            text = { Text("The order moves to the Recycle bin. You can restore it from there.") },
            confirmButton = {
                PrimaryButton(
                    text = "Delete",
                    onClick = {
                        confirmDelete = false
                        viewModel.deleteOrder(orderId, companyId)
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

    val statusOrder = state.statusOrder
    if (statusOrder != null) {
        ModalBottomSheet(
            onDismissRequest = viewModel::closeStatusSheet,
            sheetState = sheetState,
            containerColor = colors.card,
        ) {
            OrderStatusSheet(
                order = statusOrder,
                saving = state.statusSaving,
                error = state.statusError,
                conflict = state.statusConflict,
                onDismiss = viewModel::closeStatusSheet,
                onSubmit = { status, reason, cancelScope ->
                    viewModel.submitStatus(orderId, companyId, status, reason, cancelScope)
                },
                onReload = { viewModel.reloadStatusOrder(orderId, companyId) },
            )
        }
    }
}

@Composable
private fun ProgressCard(progress: OrderProgressDto?) {
    val colors = LocalThreadsColors.current
    ThreadsCard(modifier = Modifier.fillMaxWidth()) {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text("Order progress", style = MaterialTheme.typography.titleMedium, color = colors.foreground)
            if (progress == null) {
                Text("No progress yet.", style = MaterialTheme.typography.bodySmall, color = colors.mutedForeground)
            } else {
                ProgressRow("Ordered", progress.orderedKg, progress.orderedCones)
                ProgressRow("Sent", progress.sentKg, progress.sentCones)
                ProgressRow("Received", progress.receivedKg, progress.receivedCones)
                ProgressRow("Dispatched", progress.dispatchedKg, progress.dispatchedCones)
            }
        }
    }
}

@Composable
private fun ProgressRow(label: String, kg: Double, cones: Int) {
    val colors = LocalThreadsColors.current
    Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Text(label, style = MaterialTheme.typography.bodySmall, color = colors.mutedForeground, modifier = Modifier.width(110.dp))
        Text("${Formats.fmtKg(kg)} kg", style = MaterialTheme.typography.bodyMedium, color = colors.foreground, modifier = Modifier.weight(1f))
        Text("${Formats.fmtInt(cones)} ${if (cones == 1) "cone" else "cones"}", style = MaterialTheme.typography.bodySmall, color = colors.mutedForeground)
    }
}

@Composable
private fun LineCard(line: OrderLineDto) {
    val colors = LocalThreadsColors.current
    ThreadsCard(modifier = Modifier.fillMaxWidth(), contentPadding = PaddingValues(14.dp)) {
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(line.denier, style = MaterialTheme.typography.titleMedium, color = colors.foreground, modifier = Modifier.weight(1f))
                StatusBadge(Formats.orderStatusLabel(line.status), orderStatusTone(line.status))
            }
            Text(
                line.colorName?.takeIf { it.isNotBlank() } ?: "Undyed",
                style = MaterialTheme.typography.bodyMedium,
                color = colors.foreground,
            )
            if (!line.jobWorkerName.isNullOrBlank()) {
                Text("Job worker: ${line.jobWorkerName}", style = MaterialTheme.typography.bodySmall, color = colors.mutedForeground)
            }
            val targets = buildList {
                line.targetKg?.let { add("Target about ${Formats.fmtKg(it)} kg") }
                line.targetCones?.let { add("Target ${Formats.fmtInt(it)} cones") }
            }
            Text(
                if (targets.isEmpty()) "No target set" else targets.joinToString(" · "),
                style = MaterialTheme.typography.bodySmall,
                color = colors.mutedForeground,
            )
            if (!line.notes.isNullOrBlank()) {
                Text(line.notes, style = MaterialTheme.typography.bodySmall, color = colors.mutedForeground)
            }
            if (!line.statusReason.isNullOrBlank()) {
                Text("Reason: ${line.statusReason}", style = MaterialTheme.typography.bodySmall, color = colors.mutedForeground)
            }
        }
    }
}

@Composable
private fun LinkedRecordCard(record: OrderLinkedRecordDto) {
    val colors = LocalThreadsColors.current
    val kindLabel = when (record.kind) {
        "job_work_send" -> "Job Work Challan"
        "job_work_receive" -> "Job Work Receive"
        "challan" -> "Challan"
        else -> record.kind
    }
    ThreadsCard(modifier = Modifier.fillMaxWidth(), contentPadding = PaddingValues(14.dp)) {
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(record.number, style = MaterialTheme.typography.titleSmall, color = colors.foreground, modifier = Modifier.weight(1f))
                StatusBadge(kindLabel, Tone.Secondary)
            }
            Text(
                listOfNotNull(
                    Formats.fmtDay(record.date),
                    record.partyName.takeIf { it.isNotBlank() },
                    "${Formats.fmtKg(record.netKg)} kg",
                    record.cones?.let { "${Formats.fmtInt(it)} ${if (it == 1) "cone" else "cones"}" },
                    record.status?.takeIf { it.isNotBlank() },
                ).joinToString(" · "),
                style = MaterialTheme.typography.bodySmall,
                color = colors.mutedForeground,
            )
        }
    }
}

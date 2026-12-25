package com.katariasyntex.bizapp.threads.feature.orders

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.katariasyntex.bizapp.threads.core.designsystem.LocalThreadsColors
import com.katariasyntex.bizapp.threads.core.designsystem.PrimaryButton
import com.katariasyntex.bizapp.threads.core.designsystem.ScreenNotice
import com.katariasyntex.bizapp.threads.core.designsystem.SecondaryButton
import com.katariasyntex.bizapp.threads.core.designsystem.ThreadsTextField
import com.katariasyntex.bizapp.threads.core.designsystem.Tone
import com.katariasyntex.bizapp.threads.core.network.OrderRecordDto
import com.katariasyntex.bizapp.threads.core.util.Formats
import com.katariasyntex.bizapp.threads.core.util.StatusChoice
import com.katariasyntex.bizapp.threads.core.util.appliesDirectly
import com.katariasyntex.bizapp.threads.core.util.confirmationDescription
import com.katariasyntex.bizapp.threads.core.util.confirmationTitle
import com.katariasyntex.bizapp.threads.core.util.orderPendingWarning
import com.katariasyntex.bizapp.threads.core.util.statusChoices

@Composable
fun OrderStatusSheet(
    order: OrderRecordDto,
    saving: Boolean,
    error: String?,
    conflict: Boolean,
    onDismiss: () -> Unit,
    onSubmit: (status: String, reason: String?, cancelScope: String?) -> Unit,
    onReload: () -> Unit,
) {
    val colors = LocalThreadsColors.current
    var choice by remember { mutableStateOf<StatusChoice?>(null) }
    var reason by remember { mutableStateOf("") }
    LaunchedEffect(order.id) {
        choice = null
        reason = ""
    }
    val choices = remember(order) { statusChoices(order) }
    val pendingKg = remember(order) { Formats.orderPendingKg(order) }
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 20.dp)
            .padding(bottom = 28.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Text(
            text = choice?.let { confirmationTitle(order, it) } ?: "Update order status",
            style = MaterialTheme.typography.titleLarge,
            color = colors.foreground,
        )
        Text(
            text = choice?.let { confirmationDescription(order, it) }
                ?: "${Formats.formatOrderNumber(order.number)} · ${order.partyName}",
            style = MaterialTheme.typography.bodySmall,
            color = colors.mutedForeground,
        )
        if (conflict) {
            ScreenNotice(
                text = "This order changed elsewhere. Reload it before trying again.",
                actionLabel = "Reload order",
                onAction = onReload,
            )
        }
        if (error != null) {
            ScreenNotice(text = error)
        }
        if (choice == null) {
            if (choices.isEmpty()) {
                Text(
                    "No status changes are available for this order.",
                    style = MaterialTheme.typography.bodyMedium,
                    color = colors.mutedForeground,
                )
            }
            choices.forEach { option ->
                SecondaryButton(
                    text = option.label,
                    onClick = {
                        if (appliesDirectly(option)) {
                            onSubmit(option.status, null, null)
                        } else {
                            choice = option
                        }
                    },
                    modifier = Modifier.fillMaxWidth(),
                    enabled = !saving && !conflict,
                    destructive = option.cancelScope != null,
                )
            }
            SecondaryButton(
                text = "Close",
                onClick = onDismiss,
                modifier = Modifier.fillMaxWidth(),
                enabled = !saving,
            )
        } else {
            val selected = choice!!
            val action = when {
                selected.status == "completed" -> "complete"
                selected.cancelScope != null -> "cancel"
                else -> "change"
            }
            if (pendingKg > 0 && (selected.status == "completed" || selected.cancelScope != null)) {
                ScreenNotice(
                    text = orderPendingWarning(pendingKg, action),
                    tone = Tone.Warning,
                )
            }
            ThreadsTextField(
                value = reason,
                onValueChange = { reason = it.take(1000) },
                label = "Reason",
                placeholder = "e.g. delivered 97 kg and party closed order",
                enabled = !saving,
                singleLine = false,
                maxLines = 4,
            )
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                SecondaryButton(
                    text = "Cancel",
                    onClick = { choice = null },
                    modifier = Modifier.weight(1f),
                    enabled = !saving,
                )
                PrimaryButton(
                    text = when {
                        selected.status == "completed" -> "Complete"
                        selected.cancelScope == "remaining" -> "Cancel remaining lines"
                        selected.cancelScope == "all" -> "Cancel order"
                        else -> selected.label
                    },
                    onClick = {
                        onSubmit(
                            selected.status,
                            reason.trim().takeIf { it.isNotEmpty() },
                            selected.cancelScope,
                        )
                    },
                    modifier = Modifier.weight(1f),
                    loading = saving,
                    enabled = !conflict,
                    destructive = selected.cancelScope != null,
                )
            }
        }
    }
}

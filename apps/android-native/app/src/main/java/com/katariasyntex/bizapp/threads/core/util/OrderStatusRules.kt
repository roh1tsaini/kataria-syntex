package com.katariasyntex.bizapp.threads.core.util

import com.katariasyntex.bizapp.threads.core.network.OrderRecordDto

data class StatusChoice(
    val key: String,
    val status: String,
    val label: String,
    val cancelScope: String? = null,
)

fun statusChoices(order: OrderRecordDto): List<StatusChoice> {
    val statuses = order.lines.map { it.status }
    val hasOpen = statuses.contains("open")
    val hasActive = statuses.any { it == "open" || it == "in_progress" }
    val hasCompleted = statuses.contains("completed")
    val active = order.status == "open" || order.status == "in_progress"
    val choices = mutableListOf<StatusChoice>()
    if (order.status == "open" && hasOpen) {
        choices += StatusChoice("in_progress", "in_progress", "Mark in progress")
    }
    if (active && hasActive) {
        choices += StatusChoice("completed", "completed", "Complete order")
    }
    if (active && hasCompleted) {
        choices += StatusChoice("remaining", "cancelled", "Cancel remaining lines", cancelScope = "remaining")
    }
    if (active && statuses.any { it != "cancelled" }) {
        choices += StatusChoice(
            key = "all",
            status = "cancelled",
            label = if (hasCompleted) "Cancel entire order" else "Cancel order",
            cancelScope = "all",
        )
    }
    if (!active) {
        choices += StatusChoice("open", "open", "Reopen order")
    }
    return choices
}

fun appliesDirectly(choice: StatusChoice): Boolean =
    choice.status == "in_progress" || choice.status == "open"

fun confirmationTitle(order: OrderRecordDto, choice: StatusChoice): String {
    return when {
        choice.status == "completed" -> "Complete ${Formats.formatOrderNumber(order.number)}?"
        choice.cancelScope == "remaining" -> "Cancel remaining lines?"
        else -> "Cancel ${Formats.formatOrderNumber(order.number)}?"
    }
}

fun confirmationDescription(order: OrderRecordDto, choice: StatusChoice): String {
    return when {
        choice.status == "completed" ->
            "Open and in-progress lines for ${order.partyName} will be marked completed."
        choice.cancelScope == "remaining" ->
            "Only the active lines for ${order.partyName} will be cancelled; completed lines stay as they are."
        order.lines.any { it.status == "completed" } ->
            "All lines for ${order.partyName}, including completed lines, will be cancelled."
        else -> "All active lines for ${order.partyName} will be cancelled."
    }
}

fun orderPendingWarning(pendingKg: Double, action: String): String =
    "${Formats.fmtKg(pendingKg)} kg is still pending on this order. You can still $action it."

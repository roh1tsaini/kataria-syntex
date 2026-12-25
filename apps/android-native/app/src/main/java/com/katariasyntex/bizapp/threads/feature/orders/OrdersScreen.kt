package com.katariasyntex.bizapp.threads.feature.orders

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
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
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExtendedFloatingActionButton
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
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
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.katariasyntex.bizapp.threads.core.designsystem.CountPill
import com.katariasyntex.bizapp.threads.core.designsystem.EmptyState
import com.katariasyntex.bizapp.threads.core.designsystem.ErrorState
import com.katariasyntex.bizapp.threads.core.designsystem.LoadingState
import com.katariasyntex.bizapp.threads.core.designsystem.LocalThreadsColors
import com.katariasyntex.bizapp.threads.core.designsystem.PrimaryButton
import com.katariasyntex.bizapp.threads.core.designsystem.ScreenNotice
import com.katariasyntex.bizapp.threads.core.designsystem.SecondaryButton
import com.katariasyntex.bizapp.threads.core.designsystem.SkeletonList
import com.katariasyntex.bizapp.threads.core.designsystem.StatusBadge
import com.katariasyntex.bizapp.threads.core.designsystem.ThreadsCard
import com.katariasyntex.bizapp.threads.core.designsystem.ThreadsDropdown
import com.katariasyntex.bizapp.threads.core.designsystem.ThreadsIcons
import com.katariasyntex.bizapp.threads.core.designsystem.ThreadsPullRefresh
import com.katariasyntex.bizapp.threads.core.designsystem.ThreadsTextField
import com.katariasyntex.bizapp.threads.core.designsystem.Tone
import com.katariasyntex.bizapp.threads.core.network.OrderRecordDto
import com.katariasyntex.bizapp.threads.core.util.Formats

@Composable
fun orderStatusTone(status: String): Tone = when (status) {
    "open" -> Tone.Primary
    "in_progress" -> Tone.Warning
    "completed" -> Tone.Success
    else -> Tone.Secondary
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun OrdersScreen(
    companyId: String?,
    online: Boolean,
    onOpenOrder: (String) -> Unit,
    onNewOrder: () -> Unit,
    onAddCompany: () -> Unit,
    viewModel: OrdersViewModel = hiltViewModel(),
) {
    val colors = LocalThreadsColors.current
    val state by viewModel.state.collectAsStateWithLifecycle()
    var filterSheetOpen by remember { mutableStateOf(false) }
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)

    LaunchedEffect(companyId) { viewModel.load(companyId) }
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { viewModel.onResume(companyId) }
    LaunchedEffect(online) { if (online) viewModel.onBackOnline(companyId) }

    if (companyId == null) {
        if (state.loading) {
            SkeletonList(modifier = Modifier.padding(16.dp))
        } else {
            EmptyState(
                icon = ThreadsIcons.Domain,
                title = "Add a company first",
                description = "Orders belong to a company.",
                actionLabel = "Add company",
                onAction = onAddCompany,
                modifier = Modifier.fillMaxSize(),
            )
        }
        return
    }

    Box(modifier = Modifier.fillMaxSize()) {
        ThreadsPullRefresh(
            refreshing = state.refreshing,
            onRefresh = { viewModel.refresh(companyId) },
            modifier = Modifier.fillMaxSize(),
        ) {
            LazyColumn(
                modifier = Modifier.fillMaxSize(),
                contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 16.dp, bottom = 96.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                item(key = "toolbar") {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        CountPill(
                            "${Formats.fmtInt(state.summary.totalMatching)} " +
                                if (state.summary.totalMatching == 1) "order" else "orders",
                        )
                        Spacer(Modifier.weight(1f))
                        SecondaryButton(
                            text = "Filter & sort",
                            onClick = { filterSheetOpen = true },
                            icon = ThreadsIcons.FilterList,
                        )
                    }
                }
                item(key = "status-chips") {
                    Row(
                        modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        val chips = listOf(
                            null to ("All" to state.summary.totalMatching),
                            "open" to ("Open" to state.summary.openCount),
                            "in_progress" to ("In progress" to state.summary.inProgressCount),
                            "completed" to ("Completed" to state.summary.completedCount),
                            "cancelled" to ("Cancelled" to state.summary.cancelledCount),
                        )
                        chips.forEach { (key, info) ->
                            val selected = state.filter.status == key
                            FilterChip(
                                selected = selected,
                                onClick = { viewModel.setStatus(companyId, key) },
                                label = {
                                    Text(
                                        "${info.first} (${Formats.fmtInt(info.second)})",
                                        style = MaterialTheme.typography.labelMedium,
                                    )
                                },
                                leadingIcon = if (selected) {
                                    { Icon(ThreadsIcons.Check, contentDescription = null, modifier = Modifier.size(16.dp)) }
                                } else {
                                    null
                                },
                                colors = FilterChipDefaults.filterChipColors(
                                    containerColor = colors.card,
                                    labelColor = colors.foreground,
                                    selectedContainerColor = colors.primary,
                                    selectedLabelColor = colors.onPrimary,
                                    selectedLeadingIconColor = colors.onPrimary,
                                ),
                            )
                        }
                    }
                }
                item(key = "search") {
                    ThreadsTextField(
                        value = state.search,
                        onValueChange = { viewModel.onSearchChange(companyId, it) },
                        label = "Search orders",
                        leadingIcon = {
                            Icon(ThreadsIcons.Search, contentDescription = null, tint = colors.mutedForeground, modifier = Modifier.size(18.dp))
                        },
                        trailingIcon = if (state.search.isNotEmpty()) {
                            {
                                IconButton(onClick = { viewModel.onSearchChange(companyId, "") }) {
                                    Icon(ThreadsIcons.Close, contentDescription = "Clear search", tint = colors.mutedForeground, modifier = Modifier.size(18.dp))
                                }
                            }
                        } else {
                            null
                        },
                    )
                }
                if (state.hasActiveFilters) {
                    item(key = "active-filters") {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            val active = buildList {
                                state.filter.status?.let { add("Status: ${Formats.orderStatusLabel(it)}") }
                                state.filter.partyId?.let { id -> state.parties.firstOrNull { it.id == id }?.let { add("Party: ${it.name}") } }
                                state.filter.denier?.let { id -> state.qualities.firstOrNull { it.id == id }?.let { add("Denier: ${it.name}") } }
                            }
                            if (active.isNotEmpty()) {
                                Row(
                                    modifier = Modifier.weight(1f).horizontalScroll(rememberScrollState()),
                                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                                ) {
                                    active.forEach { StatusBadge(it, Tone.Secondary) }
                                }
                            }
                            TextButton(onClick = { viewModel.clearFilters(companyId) }) {
                                Text("Clear", style = MaterialTheme.typography.labelLarge, color = colors.primary)
                            }
                        }
                    }
                }
                if (state.error != null && state.orders.isNotEmpty()) {
                    item(key = "error") {
                        ScreenNotice(
                            text = state.error ?: "",
                            actionLabel = "Try again",
                            onAction = { viewModel.refresh(companyId) },
                        )
                    }
                }
                when {
                    state.loading && state.orders.isEmpty() -> item(key = "loading") { SkeletonList() }
                    state.error != null && state.orders.isEmpty() -> item(key = "error-full") {
                        ErrorState(message = state.error ?: "", onRetry = { viewModel.refresh(companyId) })
                    }
                    state.orders.isEmpty() -> item(key = "empty") {
                        if (state.hasActiveFilters) {
                            EmptyState(
                                icon = ThreadsIcons.SearchOff,
                                title = "No orders match these filters",
                                actionLabel = "Clear filters",
                                onAction = { viewModel.clearFilters(companyId) },
                            )
                        } else {
                            EmptyState(
                                icon = ThreadsIcons.ReceiptLong,
                                title = "No orders yet",
                                actionLabel = "New order",
                                onAction = onNewOrder,
                            )
                        }
                    }
                    else -> {
                        items(state.orders, key = { it.id }) { order ->
                            OrderCard(order = order, onClick = { onOpenOrder(order.id) })
                        }
                        if (state.nextCursor != null) {
                            item(key = "load-more") {
                                LaunchedEffect(state.nextCursor) { viewModel.loadMore(companyId) }
                                when {
                                    state.loadingMore -> LoadingState("Loading more…")
                                    state.loadMoreError != null -> ScreenNotice(
                                        text = state.loadMoreError ?: "",
                                        actionLabel = "Try again",
                                        onAction = { viewModel.loadMore(companyId) },
                                    )
                                    else -> SkeletonList(rows = 1)
                                }
                            }
                        }
                    }
                }
            }
        }
        ExtendedFloatingActionButton(
            onClick = onNewOrder,
            icon = { Icon(ThreadsIcons.Add, contentDescription = null) },
            text = { Text("New order") },
            containerColor = colors.primary,
            contentColor = colors.onPrimary,
            modifier = Modifier.align(Alignment.BottomEnd).padding(16.dp),
        )
    }

    if (filterSheetOpen) {
        var sheetStatus by remember { mutableStateOf(state.filter.status) }
        var sheetParty by remember { mutableStateOf(state.filter.partyId) }
        var sheetDenier by remember { mutableStateOf(state.filter.denier) }
        var sheetSort by remember { mutableStateOf(state.sort) }
        ModalBottomSheet(
            onDismissRequest = { filterSheetOpen = false },
            sheetState = sheetState,
            containerColor = colors.card,
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 20.dp)
                    .padding(bottom = 28.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Text("Filter & sort", style = MaterialTheme.typography.titleLarge, color = colors.foreground)
                ThreadsDropdown(
                    label = "Status",
                    options = listOf(
                        "open" to "Open",
                        "in_progress" to "In progress",
                        "completed" to "Completed",
                        "cancelled" to "Cancelled",
                    ),
                    selectedKey = sheetStatus,
                    onSelect = { sheetStatus = it },
                    placeholder = "All statuses",
                )
                ThreadsDropdown(
                    label = "Party",
                    options = state.parties.map { it.id to it.name },
                    selectedKey = sheetParty,
                    onSelect = { sheetParty = it },
                    placeholder = "All parties",
                )
                ThreadsDropdown(
                    label = "Denier",
                    options = state.qualities.map { it.id to it.name },
                    selectedKey = sheetDenier,
                    onSelect = { sheetDenier = it },
                    placeholder = "All deniers",
                )
                ThreadsDropdown(
                    label = "Sort",
                    options = ORDER_SORT_OPTIONS.map { "${it.key}:${it.direction}" to it.label },
                    selectedKey = "${sheetSort.key}:${sheetSort.direction}",
                    onSelect = { key ->
                        ORDER_SORT_OPTIONS.firstOrNull { "${it.key}:${it.direction}" == key }?.let { sheetSort = it }
                    },
                    placeholder = "Date: newest first",
                )
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    SecondaryButton(
                        text = "Clear filters",
                        onClick = {
                            viewModel.clearFilters(companyId)
                            filterSheetOpen = false
                        },
                        modifier = Modifier.weight(1f),
                    )
                    PrimaryButton(
                        text = "Apply",
                        onClick = {
                            viewModel.applyFilter(companyId, sheetStatus, sheetParty, sheetDenier, sheetSort)
                            filterSheetOpen = false
                        },
                        modifier = Modifier.weight(1f),
                    )
                }
            }
        }
    }
}

@Composable
private fun OrderCard(order: OrderRecordDto, onClick: () -> Unit) {
    val colors = LocalThreadsColors.current
    val today = remember { Formats.todayIso() }
    val overdue = order.dueDate != null && order.dueDate < today &&
        (order.status == "open" || order.status == "in_progress")
    val pendingKg = Formats.orderPendingKg(order)
    ThreadsCard(
        onClick = onClick,
        modifier = Modifier.fillMaxWidth(),
        contentPadding = PaddingValues(14.dp),
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Text(
                    Formats.formatOrderNumber(order.number),
                    style = MaterialTheme.typography.titleMedium,
                    color = colors.foreground,
                )
                Spacer(Modifier.weight(1f))
                if (overdue) StatusBadge("Overdue", Tone.Destructive)
                StatusBadge(Formats.orderStatusLabel(order.status), orderStatusTone(order.status))
            }
            Text(order.partyName, style = MaterialTheme.typography.bodyLarge, color = colors.foreground)
            Text(
                "${Formats.fmtDay(order.date)} · " +
                    (order.dueDate?.let { "Due ${Formats.fmtDay(it)}" } ?: "No due date"),
                style = MaterialTheme.typography.bodySmall,
                color = colors.mutedForeground,
            )
            Text(
                Formats.orderLineSummary(order),
                style = MaterialTheme.typography.bodyMedium,
                color = colors.foreground,
            )
            if (pendingKg > 0 && (order.status == "open" || order.status == "in_progress")) {
                Text(
                    "${Formats.fmtKg(pendingKg)} kg pending",
                    style = MaterialTheme.typography.labelSmall,
                    color = colors.mutedForeground,
                )
            }
        }
    }
}

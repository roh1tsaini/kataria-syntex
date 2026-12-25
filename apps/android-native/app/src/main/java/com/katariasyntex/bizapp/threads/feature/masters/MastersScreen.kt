package com.katariasyntex.bizapp.threads.feature.masters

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
import androidx.compose.material3.ScrollableTabRow
import androidx.compose.material3.Tab
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.katariasyntex.bizapp.threads.core.designsystem.CountPill
import com.katariasyntex.bizapp.threads.core.designsystem.EmptyState
import com.katariasyntex.bizapp.threads.core.designsystem.ErrorState
import com.katariasyntex.bizapp.threads.core.designsystem.LocalThreadsColors
import com.katariasyntex.bizapp.threads.core.designsystem.ScreenNotice
import com.katariasyntex.bizapp.threads.core.designsystem.SecondaryButton
import com.katariasyntex.bizapp.threads.core.designsystem.SkeletonList
import com.katariasyntex.bizapp.threads.core.designsystem.ThreadsCard
import com.katariasyntex.bizapp.threads.core.designsystem.ThreadsIcons
import com.katariasyntex.bizapp.threads.core.designsystem.ThreadsPullRefresh
import com.katariasyntex.bizapp.threads.core.designsystem.ThreadsTextField
import com.katariasyntex.bizapp.threads.core.network.MasterRecordDto
import com.katariasyntex.bizapp.threads.core.util.Formats

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun MastersScreen(
    online: Boolean,
    onOpenMaster: (kind: String, id: String?) -> Unit,
    viewModel: MastersViewModel = hiltViewModel(),
) {
    val colors = LocalThreadsColors.current
    val state by viewModel.state.collectAsStateWithLifecycle()
    val info = masterKindInfo(state.kind)

    LaunchedEffect(Unit) { viewModel.loadCurrent() }
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { viewModel.onResume() }
    LaunchedEffect(online) { if (online) viewModel.onBackOnline() }

    val filtered = remember(state.records, state.search, state.sortAscending, state.kind) {
        val term = state.search.trim().lowercase()
        val list = if (term.isEmpty()) {
            state.records
        } else {
            state.records.filter { record ->
                listOf(
                    record.name,
                    record.address.orEmpty(),
                    record.city.orEmpty(),
                    record.state.orEmpty(),
                    record.mobile.orEmpty(),
                    record.gstin.orEmpty(),
                    record.email.orEmpty(),
                ).any { it.lowercase().contains(term) }
            }
        }
        list.sortedWith(
            if (state.sortAscending) {
                compareBy<MasterRecordDto> { it.name.lowercase() }
            } else {
                compareByDescending<MasterRecordDto> { it.name.lowercase() }
            },
        )
    }

    Column(modifier = Modifier.fillMaxSize()) {
        ScrollableTabRow(
            selectedTabIndex = MASTER_KINDS.indexOfFirst { it.kind == state.kind }.coerceAtLeast(0),
            containerColor = colors.background,
            contentColor = colors.primary,
            edgePadding = 12.dp,
            divider = {},
        ) {
            MASTER_KINDS.forEach { item ->
                Tab(
                    selected = item.kind == state.kind,
                    onClick = { viewModel.selectKind(item.kind) },
                    text = {
                        Text(
                            item.label,
                            style = MaterialTheme.typography.labelLarge,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    },
                    selectedContentColor = colors.primary,
                    unselectedContentColor = colors.mutedForeground,
                )
            }
        }
        ThreadsPullRefresh(
            refreshing = state.refreshing,
            onRefresh = viewModel::refresh,
            modifier = Modifier.fillMaxSize(),
        ) {
            LazyColumn(
                modifier = Modifier.fillMaxSize(),
                contentPadding = PaddingValues(16.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                item(key = "controls") {
                    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            ThreadsTextField(
                                value = state.search,
                                onValueChange = viewModel::onSearchChange,
                                label = info.searchPlaceholder,
                                modifier = Modifier.weight(1f),
                                leadingIcon = {
                                    Icon(ThreadsIcons.Search, contentDescription = null, tint = colors.mutedForeground, modifier = Modifier.size(18.dp))
                                },
                                trailingIcon = if (state.search.isNotEmpty()) {
                                    {
                                        IconButton(onClick = { viewModel.onSearchChange("") }) {
                                            Icon(ThreadsIcons.Close, contentDescription = "Clear search", tint = colors.mutedForeground, modifier = Modifier.size(18.dp))
                                        }
                                    }
                                } else {
                                    null
                                },
                            )
                            IconButton(onClick = viewModel::toggleSort) {
                                Icon(
                                    ThreadsIcons.SwapVert,
                                    contentDescription = if (state.sortAscending) "Sort Z to A" else "Sort A to Z",
                                    tint = colors.foreground,
                                )
                            }
                        }
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            CountPill(
                                "${Formats.fmtInt(filtered.size)} " +
                                    if (filtered.size == 1) "record" else "records",
                            )
                            Spacer(Modifier.weight(1f))
                            SecondaryButton(
                                text = info.addLabel,
                                onClick = { onOpenMaster(state.kind, null) },
                                icon = ThreadsIcons.Add,
                            )
                        }
                    }
                }
                if (state.error != null && state.records.isNotEmpty()) {
                    item(key = "error") {
                        ScreenNotice(
                            text = state.error ?: "",
                            actionLabel = "Try again",
                            onAction = viewModel::refresh,
                        )
                    }
                }
                when {
                    state.loading && state.records.isEmpty() -> item(key = "loading") { SkeletonList() }
                    state.error != null && state.records.isEmpty() -> item(key = "error-full") {
                        ErrorState(message = state.error ?: "", onRetry = viewModel::refresh)
                    }
                    filtered.isEmpty() -> item(key = "empty") {
                        if (state.search.isNotBlank()) {
                            EmptyState(
                                icon = ThreadsIcons.SearchOff,
                                title = "No matches",
                                actionLabel = "Clear search",
                                onAction = { viewModel.onSearchChange("") },
                            )
                        } else {
                            EmptyState(
                                icon = iconForKind(state.kind),
                                title = info.emptyTitle,
                                actionLabel = info.addLabel,
                                onAction = { onOpenMaster(state.kind, null) },
                            )
                        }
                    }
                    else -> items(filtered, key = { it.id }) { record ->
                        MasterRow(
                            record = record,
                            kind = state.kind,
                            onClick = { onOpenMaster(state.kind, record.id) },
                        )
                    }
                }
            }
        }
    }
}

private fun iconForKind(kind: String) = when (kind) {
    "company" -> ThreadsIcons.Domain
    "party" -> ThreadsIcons.Person
    "color" -> ThreadsIcons.Palette
    "quality" -> ThreadsIcons.Straighten
    else -> ThreadsIcons.Scale
}

private fun masterDetails(record: MasterRecordDto, kind: String): String {
    return when (kind) {
        "company" -> listOfNotNull(
            record.address?.lineSequence()?.firstOrNull()?.takeIf { it.isNotBlank() },
            record.phones.firstOrNull()?.takeIf { it.isNotBlank() },
            record.email?.takeIf { it.isNotBlank() },
            record.gstin?.takeIf { it.isNotBlank() }?.let { "GSTIN $it" },
        ).joinToString(" · ").ifEmpty { "No details" }
        "party" -> listOfNotNull(
            listOfNotNull(record.city?.takeIf { it.isNotBlank() }, record.state?.takeIf { it.isNotBlank() })
                .joinToString(", ").takeIf { it.isNotBlank() },
            record.mobile?.takeIf { it.isNotBlank() },
            record.locations.size.takeIf { it > 0 }?.let { "$it ${if (it == 1) "delivery address" else "delivery addresses"}" },
            record.gstin?.takeIf { it.isNotBlank() }?.let { "GSTIN $it" },
        ).joinToString(" · ").ifEmpty { "No details" }
        "color" -> "Color"
        "quality" -> "Denier / quality"
        else -> {
            val weight = record.weightKg?.let { "${Formats.fmtKg(it)} kg" } ?: "No weight"
            val applies = if (record.appliesTo == "row") "Per row" else "Per cone"
            "$weight · $applies"
        }
    }
}

@Composable
private fun MasterRow(record: MasterRecordDto, kind: String, onClick: () -> Unit) {
    val colors = LocalThreadsColors.current
    ThreadsCard(
        onClick = onClick,
        modifier = Modifier.fillMaxWidth(),
        contentPadding = PaddingValues(14.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(record.name, style = MaterialTheme.typography.titleSmall, color = colors.foreground)
                Text(
                    masterDetails(record, kind),
                    style = MaterialTheme.typography.bodySmall,
                    color = colors.mutedForeground,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            Icon(ThreadsIcons.ChevronRight, contentDescription = null, tint = colors.mutedForeground)
        }
    }
}

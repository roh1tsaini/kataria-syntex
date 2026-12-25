package com.katariasyntex.bizapp.threads.navigation

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.katariasyntex.bizapp.threads.core.designsystem.EmptyState
import com.katariasyntex.bizapp.threads.core.designsystem.LocalThreadsColors
import com.katariasyntex.bizapp.threads.core.designsystem.ThreadsIcons

@Composable
fun ComingSoonScreen(title: String, onBack: (() -> Unit)? = null) {
    val colors = LocalThreadsColors.current
    Column(modifier = Modifier.fillMaxSize()) {
        if (onBack != null) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 8.dp, vertical = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                IconButton(onClick = onBack) {
                    Icon(ThreadsIcons.ArrowBack, contentDescription = "Back", tint = colors.foreground)
                }
                Text(title, style = MaterialTheme.typography.titleMedium, color = colors.foreground)
            }
        }
        EmptyState(
            icon = ThreadsIcons.HourglassEmpty,
            title = "$title is coming soon",
            description = "This section arrives in a later update.",
            modifier = Modifier.fillMaxWidth().padding(top = 48.dp),
        )
    }
}

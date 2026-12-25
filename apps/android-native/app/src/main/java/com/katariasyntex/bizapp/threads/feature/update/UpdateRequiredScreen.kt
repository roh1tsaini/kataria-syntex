package com.katariasyntex.bizapp.threads.feature.update

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.katariasyntex.bizapp.threads.core.designsystem.LocalThreadsColors
import com.katariasyntex.bizapp.threads.core.designsystem.PrimaryButton
import com.katariasyntex.bizapp.threads.core.designsystem.ThreadsIcons

@Composable
fun UpdateRequiredScreen(
    minVersion: String,
    installedVersion: String,
    onRetry: () -> Unit,
) {
    val colors = LocalThreadsColors.current
    Surface(modifier = Modifier.fillMaxSize(), color = colors.background) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(28.dp),
            verticalArrangement = Arrangement.Center,
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Icon(
                ThreadsIcons.CloudUpload,
                contentDescription = null,
                tint = colors.update,
                modifier = Modifier.size(48.dp),
            )
            Spacer(Modifier.height(16.dp))
            Text("Update required", style = MaterialTheme.typography.headlineSmall, color = colors.foreground)
            Spacer(Modifier.height(8.dp))
            Text(
                "This version is no longer supported. Update the app to continue.",
                style = MaterialTheme.typography.bodyMedium,
                color = colors.mutedForeground,
                textAlign = TextAlign.Center,
            )
            Spacer(Modifier.height(16.dp))
            Text(
                "Installed version $installedVersion",
                style = MaterialTheme.typography.labelMedium,
                color = colors.mutedForeground,
            )
            if (minVersion != "unknown") {
                Text(
                    "Minimum version $minVersion",
                    style = MaterialTheme.typography.labelMedium,
                    color = colors.mutedForeground,
                )
            }
            Spacer(Modifier.height(24.dp))
            PrimaryButton(text = "Try again", onClick = onRetry)
        }
    }
}

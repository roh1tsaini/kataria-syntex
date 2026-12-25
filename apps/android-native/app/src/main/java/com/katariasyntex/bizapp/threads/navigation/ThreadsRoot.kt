package com.katariasyntex.bizapp.threads.navigation

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.size
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.katariasyntex.bizapp.threads.BuildConfig
import com.katariasyntex.bizapp.threads.core.auth.SessionStatus
import com.katariasyntex.bizapp.threads.core.designsystem.ComfortaaFamily
import com.katariasyntex.bizapp.threads.core.designsystem.LocalThreadsColors
import com.katariasyntex.bizapp.threads.core.designsystem.ThreadsTheme
import com.katariasyntex.bizapp.threads.feature.auth.AuthScreen
import com.katariasyntex.bizapp.threads.feature.update.UpdateRequiredScreen

@Composable
fun ThreadsRoot(viewModel: RootViewModel = hiltViewModel()) {
    val session by viewModel.session.collectAsStateWithLifecycle()
    val settings by viewModel.settings.collectAsStateWithLifecycle()
    val updateRequired by viewModel.updateRequired.collectAsStateWithLifecycle()
    val online by viewModel.online.collectAsStateWithLifecycle()

    LaunchedEffect(Unit) { viewModel.bootstrap() }

    ThreadsTheme(themeMode = settings.themeMode, textSize = settings.textSize) {
        val colors = LocalThreadsColors.current
        Surface(modifier = Modifier.fillMaxSize(), color = colors.background) {
            val required = updateRequired
            when {
                required != null -> UpdateRequiredScreen(
                    minVersion = required,
                    installedVersion = BuildConfig.APP_VERSION,
                    onRetry = viewModel::clearUpdateRequired,
                )
                session is SessionStatus.Loading -> SplashScreen()
                session is SessionStatus.SignedOut -> AuthScreen(
                    endedReason = (session as SessionStatus.SignedOut).endedReason,
                    themeMode = settings.themeMode,
                    onSetTheme = viewModel::setTheme,
                )
                session is SessionStatus.SignedIn -> MainShell(
                    user = (session as SessionStatus.SignedIn).user,
                    settings = settings,
                    online = online,
                    onSetTheme = viewModel::setTheme,
                    onSetTextSize = viewModel::setTextSize,
                    onSignOut = viewModel::signOut,
                )
            }
        }
    }
}

@Composable
private fun SplashScreen() {
    val colors = LocalThreadsColors.current
    Column(
        modifier = Modifier.fillMaxSize(),
        verticalArrangement = Arrangement.Center,
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Text(
            text = "threads.",
            style = MaterialTheme.typography.headlineMedium,
            fontFamily = ComfortaaFamily,
            fontWeight = FontWeight.Bold,
            color = colors.primary,
        )
        CircularProgressIndicator(
            color = colors.primary,
            strokeWidth = 3.dp,
            modifier = Modifier.size(24.dp),
        )
    }
}

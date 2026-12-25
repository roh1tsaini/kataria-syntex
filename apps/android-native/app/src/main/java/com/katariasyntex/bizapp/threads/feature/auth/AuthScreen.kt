package com.katariasyntex.bizapp.threads.feature.auth

import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.katariasyntex.bizapp.threads.core.data.ThemeMode
import com.katariasyntex.bizapp.threads.core.designsystem.ComfortaaFamily
import com.katariasyntex.bizapp.threads.core.designsystem.LocalThreadsColors
import com.katariasyntex.bizapp.threads.core.designsystem.LoadingState
import com.katariasyntex.bizapp.threads.core.designsystem.MonoText
import com.katariasyntex.bizapp.threads.core.designsystem.PrimaryButton
import com.katariasyntex.bizapp.threads.core.designsystem.ScreenNotice
import com.katariasyntex.bizapp.threads.core.designsystem.SecondaryButton
import com.katariasyntex.bizapp.threads.core.designsystem.ThreadsCard
import com.katariasyntex.bizapp.threads.core.designsystem.ThreadsIcons
import com.katariasyntex.bizapp.threads.core.designsystem.ThreadsTextField
import com.katariasyntex.bizapp.threads.core.designsystem.Tone
import com.katariasyntex.bizapp.threads.core.designsystem.WaitingDot
import com.katariasyntex.bizapp.threads.core.util.Formats

@Composable
fun AuthScreen(
    endedReason: String?,
    themeMode: ThemeMode,
    onSetTheme: (ThemeMode) -> Unit,
    viewModel: AuthViewModel = hiltViewModel(),
    qrViewModel: QrLoginViewModel = hiltViewModel(),
) {
    val colors = LocalThreadsColors.current
    val state by viewModel.state.collectAsStateWithLifecycle()
    val wide = LocalConfiguration.current.screenWidthDp >= 600
    val scroll = rememberScrollState()

    Surface(modifier = Modifier.fillMaxSize(), color = colors.background) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .verticalScroll(scroll)
                .imePadding()
                .padding(horizontal = 20.dp, vertical = 16.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Row(
                modifier = Modifier.fillMaxWidth().widthIn(max = 880.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    text = "threads.",
                    style = MaterialTheme.typography.headlineMedium,
                    fontFamily = ComfortaaFamily,
                    fontWeight = FontWeight.Bold,
                    color = colors.primary,
                )
                Spacer(Modifier.weight(1f))
                ThemeMenu(themeMode = themeMode, onSetTheme = onSetTheme)
            }
            Spacer(Modifier.height(20.dp))
            if (wide) {
                Row(
                    modifier = Modifier.fillMaxWidth().widthIn(max = 880.dp),
                    horizontalArrangement = Arrangement.spacedBy(16.dp),
                    verticalAlignment = Alignment.Top,
                ) {
                    SignInCard(
                        state = state,
                        endedReason = endedReason,
                        onIdentifierChange = viewModel::onIdentifierChange,
                        onCodeChange = viewModel::onCodeChange,
                        onContinue = viewModel::continueWithIdentifier,
                        onClaim = viewModel::claim,
                        onResend = viewModel::resend,
                        onStartOver = viewModel::startOver,
                        modifier = Modifier.weight(1f),
                    )
                    QrCard(qrViewModel = qrViewModel, modifier = Modifier.weight(1f))
                }
            } else {
                SignInCard(
                    state = state,
                    endedReason = endedReason,
                    onIdentifierChange = viewModel::onIdentifierChange,
                    onCodeChange = viewModel::onCodeChange,
                    onContinue = viewModel::continueWithIdentifier,
                    onClaim = viewModel::claim,
                    onResend = viewModel::resend,
                    onStartOver = viewModel::startOver,
                    modifier = Modifier.fillMaxWidth(),
                )
                Spacer(Modifier.height(16.dp))
                QrCard(qrViewModel = qrViewModel, modifier = Modifier.fillMaxWidth())
            }
            Spacer(Modifier.height(24.dp))
        }
    }
}

@Composable
private fun ThemeMenu(themeMode: ThemeMode, onSetTheme: (ThemeMode) -> Unit) {
    val colors = LocalThreadsColors.current
    var open by remember { mutableStateOf(false) }
    val icon = when (themeMode) {
        ThemeMode.System -> ThreadsIcons.BrightnessAuto
        ThemeMode.Light -> ThreadsIcons.LightMode
        ThemeMode.Dark -> ThreadsIcons.DarkMode
    }
    Box {
        IconButton(onClick = { open = true }) {
            Icon(icon, contentDescription = "Theme", tint = colors.foreground)
        }
        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            ThemeMode.entries.forEach { mode ->
                DropdownMenuItem(
                    text = { Text(mode.label) },
                    trailingIcon = {
                        if (mode == themeMode) {
                            Icon(ThreadsIcons.Check, contentDescription = null, tint = colors.primary)
                        }
                    },
                    onClick = {
                        onSetTheme(mode)
                        open = false
                    },
                )
            }
        }
    }
}

@Composable
private fun SignInCard(
    state: AuthUiState,
    endedReason: String?,
    onIdentifierChange: (String) -> Unit,
    onCodeChange: (String) -> Unit,
    onContinue: () -> Unit,
    onClaim: () -> Unit,
    onResend: () -> Unit,
    onStartOver: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val colors = LocalThreadsColors.current
    ThreadsCard(modifier = modifier, contentPadding = androidx.compose.foundation.layout.PaddingValues(20.dp)) {
        Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
            Text("Sign in", style = MaterialTheme.typography.headlineSmall, color = colors.foreground)
            Text(
                "Enter your email or phone to get a sign-in code.",
                style = MaterialTheme.typography.bodySmall,
                color = colors.mutedForeground,
            )
            if (endedReason == "expired") {
                ScreenNotice(
                    text = "Your session ended. Sign in again. Anything you had not saved was not kept.",
                    tone = Tone.Info,
                )
            }
            val challenge = state.challenge
            if (challenge == null) {
                ThreadsTextField(
                    value = state.identifier,
                    onValueChange = onIdentifierChange,
                    label = "Email or phone",
                    enabled = !state.busy,
                    isError = state.error != null,
                    keyboardOptions = KeyboardOptions(
                        keyboardType = KeyboardType.Email,
                        imeAction = ImeAction.Go,
                    ),
                    keyboardActions = KeyboardActions(onGo = { onContinue() }),
                )
                if (state.error != null) {
                    ScreenNotice(text = state.error)
                }
                PrimaryButton(
                    text = "Continue",
                    onClick = onContinue,
                    modifier = Modifier.fillMaxWidth(),
                    enabled = state.identifier.isNotBlank(),
                    loading = state.busy,
                )
            } else {
                val remaining = remember(challenge.expiresAt, state.now) {
                    val expires = Formats.parseDate(challenge.expiresAt)?.time ?: 0L
                    ((expires - state.now) / 1000L).coerceAtLeast(0L)
                }
                ThreadsTextField(
                    value = state.code,
                    onValueChange = onCodeChange,
                    label = "Code",
                    placeholder = "00000000",
                    enabled = !state.busy,
                    isError = state.error != null,
                    keyboardOptions = KeyboardOptions(
                        keyboardType = KeyboardType.NumberPassword,
                        imeAction = ImeAction.Go,
                    ),
                    keyboardActions = KeyboardActions(onGo = { onClaim() }),
                    textStyle = MaterialTheme.typography.titleMedium.copy(
                        fontFamily = FontFamily.Monospace,
                        letterSpacing = 4.sp,
                    ),
                )
                Text(
                    text = if (state.expired) "Code expired." else "Code expires in %d:%02d".format(remaining / 60, remaining % 60),
                    style = MaterialTheme.typography.labelMedium,
                    color = if (state.expired) colors.destructive else colors.mutedForeground,
                )
                if (state.error != null) {
                    ScreenNotice(text = state.error)
                }
                PrimaryButton(
                    text = "Sign in",
                    onClick = onClaim,
                    modifier = Modifier.fillMaxWidth(),
                    enabled = state.code.length == 8 && !state.expired,
                    loading = state.busy,
                )
                if (state.expired) {
                    SecondaryButton(
                        text = "Send a new code",
                        onClick = onResend,
                        modifier = Modifier.fillMaxWidth(),
                        loading = state.busy,
                    )
                }
                TextButton(onClick = onStartOver, enabled = !state.busy) {
                    Text("Start over", color = colors.mutedForeground)
                }
            }
        }
    }
}

@Composable
private fun QrCard(qrViewModel: QrLoginViewModel, modifier: Modifier = Modifier) {
    val colors = LocalThreadsColors.current
    ThreadsCard(modifier = modifier, contentPadding = androidx.compose.foundation.layout.PaddingValues(20.dp)) {
        Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
            Text("Log in via QR", style = MaterialTheme.typography.titleLarge, color = colors.foreground)
            Text(
                "Scan with a device that is already signed in.",
                style = MaterialTheme.typography.bodySmall,
                color = colors.mutedForeground,
            )
            QrLoginPanel(qrViewModel)
        }
    }
}

@Composable
fun QrLoginPanel(viewModel: QrLoginViewModel) {
    val colors = LocalThreadsColors.current
    val state by viewModel.state.collectAsStateWithLifecycle()
    val lifecycleOwner = LocalLifecycleOwner.current
    DisposableEffect(lifecycleOwner) {
        val observer = LifecycleEventObserver { _, event ->
            when (event) {
                Lifecycle.Event.ON_RESUME -> viewModel.setActive(true)
                Lifecycle.Event.ON_PAUSE -> viewModel.setActive(false)
                else -> Unit
            }
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }
    LaunchedEffect(Unit) { viewModel.start() }
    when (val current = state) {
        QrUiState.Idle, QrUiState.Starting -> LoadingState("Starting…")
        is QrUiState.Pending -> QrContent(current.challenge, current.qr, "pending", viewModel::restart)
        is QrUiState.Expired -> QrContent(current.challenge, current.qr, "expired", viewModel::restart)
        is QrUiState.NotFound -> QrContent(current.challenge, current.qr, "not_found", viewModel::restart)
        is QrUiState.Error -> Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            ScreenNotice(text = current.message)
            SecondaryButton(text = "Try again", onClick = viewModel::restart, modifier = Modifier.fillMaxWidth())
        }
    }
}

@Composable
private fun QrContent(
    challenge: com.katariasyntex.bizapp.threads.core.auth.QrChallenge,
    qr: androidx.compose.ui.graphics.ImageBitmap?,
    status: String,
    onRestart: () -> Unit,
) {
    val colors = LocalThreadsColors.current
    Column(
        modifier = Modifier.fillMaxWidth(),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Surface(
            shape = RoundedCornerShape(16.dp),
            color = Color.White,
            modifier = Modifier.size(220.dp),
        ) {
            if (qr != null) {
                Image(
                    bitmap = qr,
                    contentDescription = "Login QR code",
                    modifier = Modifier.padding(12.dp).fillMaxSize(),
                )
            } else {
                LoadingState("Starting…")
            }
        }
        Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text("Login code", style = MaterialTheme.typography.labelMedium, color = colors.mutedForeground)
            MonoText(text = challenge.code, fontSize = 18)
        }
        when (status) {
            "pending" -> Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                WaitingDot()
                Text(
                    "Waiting for approval. Keep this page open.",
                    style = MaterialTheme.typography.bodySmall,
                    color = colors.mutedForeground,
                )
            }
            "expired" -> {
                Text("Request expired. Start again.", style = MaterialTheme.typography.bodySmall, color = colors.foreground)
                SecondaryButton(text = "Start a new sign-in", onClick = onRestart, modifier = Modifier.fillMaxWidth())
            }
            else -> {
                Text("Request no longer exists.", style = MaterialTheme.typography.bodySmall, color = colors.foreground)
                SecondaryButton(text = "Start a new sign-in", onClick = onRestart, modifier = Modifier.fillMaxWidth())
            }
        }
    }
}

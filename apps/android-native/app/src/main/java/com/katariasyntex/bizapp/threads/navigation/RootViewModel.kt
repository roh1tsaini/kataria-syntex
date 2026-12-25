package com.katariasyntex.bizapp.threads.navigation

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.katariasyntex.bizapp.threads.core.auth.SessionStatus
import com.katariasyntex.bizapp.threads.core.auth.SessionStore
import com.katariasyntex.bizapp.threads.core.data.AppSettings
import com.katariasyntex.bizapp.threads.core.data.ConnectivityObserver
import com.katariasyntex.bizapp.threads.core.data.SettingsRepository
import com.katariasyntex.bizapp.threads.core.data.ThemeMode
import com.katariasyntex.bizapp.threads.core.network.SessionState
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import javax.inject.Inject

@HiltViewModel
class RootViewModel @Inject constructor(
    private val sessionStore: SessionStore,
    private val settingsRepository: SettingsRepository,
    private val sessionState: SessionState,
    connectivity: ConnectivityObserver,
) : ViewModel() {
    val session: StateFlow<SessionStatus> = sessionStore.status
    val settings: StateFlow<AppSettings> = settingsRepository.settings.stateIn(
        viewModelScope,
        SharingStarted.Eagerly,
        AppSettings(),
    )
    val updateRequired: StateFlow<String?> = sessionState.updateRequired
    val online: StateFlow<Boolean> = connectivity.online

    fun bootstrap() {
        viewModelScope.launch { sessionStore.bootstrap() }
    }

    fun signOut() {
        viewModelScope.launch { sessionStore.logout() }
    }

    fun setTheme(mode: ThemeMode) {
        viewModelScope.launch { settingsRepository.setThemeMode(mode) }
    }

    fun setTextSize(size: Int) {
        viewModelScope.launch { settingsRepository.setTextSize(size) }
    }

    fun clearUpdateRequired() {
        sessionState.clearUpdateRequired()
    }
}

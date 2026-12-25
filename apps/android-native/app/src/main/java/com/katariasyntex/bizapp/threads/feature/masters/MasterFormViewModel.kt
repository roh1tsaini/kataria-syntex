package com.katariasyntex.bizapp.threads.feature.masters

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.katariasyntex.bizapp.threads.core.data.MastersRepository
import com.katariasyntex.bizapp.threads.core.network.ApiResult
import com.katariasyntex.bizapp.threads.core.network.MasterRecordDto
import com.katariasyntex.bizapp.threads.core.network.PartyLocationDto
import com.katariasyntex.bizapp.threads.core.util.Formats
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.util.UUID
import javax.inject.Inject

data class MasterFormUiState(
    val kind: String = "color",
    val id: String? = null,
    val loading: Boolean = false,
    val saving: Boolean = false,
    val deleting: Boolean = false,
    val name: String = "",
    val address: String = "",
    val phones: List<String> = listOf(""),
    val email: String = "",
    val website: String = "",
    val gstin: String = "",
    val pan: String = "",
    val mobile: String = "",
    val locations: List<PartyLocationDto> = emptyList(),
    val city: String = "",
    val state: String = "",
    val weightText: String = "",
    val appliesTo: String = "cone",
    val error: String? = null,
    val fieldErrors: Map<String, String> = emptyMap(),
    val loadError: String? = null,
    val saved: Boolean = false,
    val deleted: Boolean = false,
) {
    val isNew: Boolean get() = id == null
}

private val PHONE_REGEX = Regex("^\\+?[\\d ()-]{7,24}$")
private val EMAIL_REGEX = Regex("^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$")
private val GSTIN_REGEX = Regex("^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$")
private val PAN_REGEX = Regex("^[A-Z]{5}[0-9]{4}[A-Z]$")

@HiltViewModel
class MasterFormViewModel @Inject constructor(
    private val mastersRepository: MastersRepository,
) : ViewModel() {
    private val _state = MutableStateFlow(MasterFormUiState())
    val state: StateFlow<MasterFormUiState> = _state.asStateFlow()
    private var loadedKey: String? = null

    fun load(kind: String, id: String?) {
        val key = "$kind:${id ?: "new"}"
        if (loadedKey == key) return
        loadedKey = key
        _state.value = MasterFormUiState(kind = kind, id = id, loading = id != null)
        if (id == null) return
        viewModelScope.launch {
            when (val result = mastersRepository.fetchMaster(kind, id)) {
                is ApiResult.Success -> {
                    val record = result.data
                    _state.update {
                        it.copy(
                            loading = false,
                            loadError = null,
                            name = record.name,
                            address = record.address.orEmpty(),
                            phones = record.phones.ifEmpty { listOf("") },
                            email = record.email.orEmpty(),
                            website = record.website.orEmpty(),
                            gstin = record.gstin.orEmpty(),
                            pan = record.pan.orEmpty(),
                            mobile = record.mobile.orEmpty(),
                            locations = record.locations,
                            city = record.city.orEmpty(),
                            state = record.state.orEmpty(),
                            weightText = Formats.formatKgInput(record.weightKg),
                            appliesTo = record.appliesTo ?: "cone",
                        )
                    }
                }
                is ApiResult.Failure -> _state.update { it.copy(loading = false, loadError = result.message) }
            }
        }
    }

    fun retryLoad() {
        val current = _state.value
        loadedKey = null
        load(current.kind, current.id)
    }

    fun onNameChange(value: String) = _state.update { it.copy(name = value.take(120), fieldErrors = it.fieldErrors - "name") }
    fun onAddressChange(value: String) = _state.update { it.copy(address = value.take(1000)) }
    fun onEmailChange(value: String) = _state.update { it.copy(email = value.take(254), fieldErrors = it.fieldErrors - "email") }
    fun onWebsiteChange(value: String) = _state.update { it.copy(website = value.take(254)) }
    fun onGstinChange(value: String) = _state.update { it.copy(gstin = value.uppercase().take(15), fieldErrors = it.fieldErrors - "gstin") }
    fun onPanChange(value: String) = _state.update { it.copy(pan = value.uppercase().take(10), fieldErrors = it.fieldErrors - "pan") }
    fun onMobileChange(value: String) = _state.update { it.copy(mobile = value.take(24), fieldErrors = it.fieldErrors - "mobile") }
    fun onCityChange(value: String) = _state.update { it.copy(city = value.take(60)) }
    fun onStateChange(value: String) = _state.update { it.copy(state = value.take(60)) }
    fun onWeightChange(value: String) = _state.update { it.copy(weightText = value.take(16), fieldErrors = it.fieldErrors - "weight") }
    fun onAppliesToChange(value: String) = _state.update { it.copy(appliesTo = value) }

    fun onPhoneChange(index: Int, value: String) {
        _state.update {
            val next = it.phones.toMutableList()
            if (index in next.indices) next[index] = value.take(24)
            it.copy(phones = next, fieldErrors = it.fieldErrors - "phones")
        }
    }

    fun addPhone() {
        _state.update { if (it.phones.size >= 10) it else it.copy(phones = it.phones + "") }
    }

    fun removePhone(index: Int) {
        _state.update {
            if (it.phones.size <= 1) it else it.copy(phones = it.phones.filterIndexed { i, _ -> i != index })
        }
    }

    fun onLocationChange(index: Int, value: String) {
        _state.update {
            val next = it.locations.toMutableList()
            if (index in next.indices) next[index] = next[index].copy(address = value.take(1000))
            it.copy(locations = next, fieldErrors = it.fieldErrors - "locations")
        }
    }

    fun addLocation() {
        _state.update {
            if (it.locations.size >= 50) {
                it
            } else {
                it.copy(locations = it.locations + PartyLocationDto(id = UUID.randomUUID().toString(), address = ""))
            }
        }
    }

    fun removeLocation(index: Int) {
        _state.update { it.copy(locations = it.locations.filterIndexed { i, _ -> i != index }) }
    }

    fun clearError() = _state.update { it.copy(error = null) }

    fun save() {
        val current = _state.value
        if (current.saving) return
        val errors = validate(current)
        if (errors.isNotEmpty()) {
            _state.update { it.copy(fieldErrors = errors) }
            return
        }
        viewModelScope.launch {
            _state.update { it.copy(saving = true, error = null, fieldErrors = emptyMap()) }
            val weightKg = if (current.kind == "tare_item" && current.weightText.trim().isNotEmpty()) {
                Formats.parseKg(current.weightText)
            } else {
                null
            }
            val body = mastersRepository.buildMasterBody(
                kind = current.kind,
                name = current.name,
                address = current.address,
                phones = current.phones,
                email = current.email,
                website = current.website,
                gstin = current.gstin,
                pan = current.pan,
                mobile = current.mobile,
                locations = current.locations,
                city = current.city,
                state = current.state,
                weightKg = weightKg,
                appliesTo = current.appliesTo,
            )
            when (val result = mastersRepository.saveMaster(current.kind, current.id, body)) {
                is ApiResult.Success -> _state.update { it.copy(saving = false, saved = true) }
                is ApiResult.Failure -> _state.update { it.copy(saving = false, error = result.message) }
            }
        }
    }

    fun delete() {
        val current = _state.value
        val id = current.id ?: return
        if (current.deleting) return
        viewModelScope.launch {
            _state.update { it.copy(deleting = true, error = null) }
            when (val result = mastersRepository.deleteMaster(current.kind, id)) {
                is ApiResult.Success -> _state.update { it.copy(deleting = false, deleted = true) }
                is ApiResult.Failure -> _state.update { it.copy(deleting = false, error = result.message) }
            }
        }
    }

    private fun validate(state: MasterFormUiState): Map<String, String> {
        val errors = mutableMapOf<String, String>()
        val name = state.name.trim()
        if (name.isEmpty()) errors["name"] = "Enter a name."
        if (name.length > 120) errors["name"] = "Keep the name to 120 characters or fewer."
        when (state.kind) {
            "company" -> {
                val email = state.email.trim()
                if (email.isNotEmpty() && !EMAIL_REGEX.matches(email)) errors["email"] = "Enter a valid email address"
                val gstin = state.gstin.trim().uppercase()
                if (gstin.isNotEmpty() && !GSTIN_REGEX.matches(gstin)) errors["gstin"] = "Enter a 15-character GSTIN."
                val pan = state.pan.trim().uppercase()
                if (pan.isNotEmpty() && !PAN_REGEX.matches(pan)) errors["pan"] = "Enter a 10-character PAN."
                val phones = state.phones.map { it.trim() }.filter { it.isNotEmpty() }
                if (phones.size > 10) errors["phones"] = "Keep at most 10 phone numbers."
                if (phones.any { !PHONE_REGEX.matches(it) }) errors["phones"] = "Enter a valid phone number."
            }
            "party" -> {
                val gstin = state.gstin.trim().uppercase()
                if (gstin.isNotEmpty() && !GSTIN_REGEX.matches(gstin)) errors["gstin"] = "Enter a 15-character GSTIN."
                val mobile = state.mobile.trim()
                if (mobile.isNotEmpty() && !PHONE_REGEX.matches(mobile)) errors["mobile"] = "Enter a valid mobile number."
                if (state.locations.size > 50) errors["locations"] = "Keep at most 50 delivery addresses."
                if (state.locations.any { it.address.trim().isEmpty() }) errors["locations"] = "Enter a delivery address."
            }
            "tare_item" -> {
                val text = state.weightText.trim()
                if (text.isNotEmpty()) {
                    if (Formats.isTooPreciseWeight(text)) {
                        errors["weight"] = "Enter up to 3 decimal places (kg)."
                    } else {
                        val value = text.toDoubleOrNull()
                        if (value == null || !value.isFinite() || value < 0) {
                            errors["weight"] = "Enter a weight of zero or more."
                        } else if (value > 100000) {
                            errors["weight"] = "Enter a weight up to 100000 kg."
                        }
                    }
                }
            }
        }
        return errors
    }
}

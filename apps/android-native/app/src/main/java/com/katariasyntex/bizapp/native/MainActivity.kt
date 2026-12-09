package com.katariasyntex.bizapp.native

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.Surface
import androidx.compose.ui.Modifier
import com.katariasyntex.bizapp.native.theme.KatariaTheme
import com.katariasyntex.bizapp.native.ui.AppState
import com.katariasyntex.bizapp.native.ui.KatariaApp

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val state = AppState()
        setContent {
            KatariaTheme(skin = state.skin, mode = state.colorMode, textScale = state.textScale) {
                Surface(modifier = Modifier.fillMaxSize()) {
                    KatariaApp(state)
                }
            }
        }
    }
}

package com.katariasyntex.bizapp.threads

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import com.katariasyntex.bizapp.threads.core.print.DocumentPrinter
import com.katariasyntex.bizapp.threads.navigation.ThreadsRoot
import dagger.hilt.android.AndroidEntryPoint

@AndroidEntryPoint
class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent {
            ThreadsRoot()
        }
    }

    override fun onResume() {
        super.onResume()
        DocumentPrinter.onActivityResumed()
    }
}

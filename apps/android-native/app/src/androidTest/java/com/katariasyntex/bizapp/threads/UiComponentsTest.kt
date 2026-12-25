package com.katariasyntex.bizapp.threads

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.katariasyntex.bizapp.threads.core.data.ThemeMode
import com.katariasyntex.bizapp.threads.core.designsystem.CountPill
import com.katariasyntex.bizapp.threads.core.designsystem.ErrorState
import com.katariasyntex.bizapp.threads.core.designsystem.PrimaryButton
import com.katariasyntex.bizapp.threads.core.designsystem.ScreenNotice
import com.katariasyntex.bizapp.threads.core.designsystem.SegmentedControl
import com.katariasyntex.bizapp.threads.core.designsystem.StatusBadge
import com.katariasyntex.bizapp.threads.core.designsystem.ThreadsTextField
import com.katariasyntex.bizapp.threads.core.designsystem.ThreadsTheme
import com.katariasyntex.bizapp.threads.core.designsystem.Tone
import com.katariasyntex.bizapp.threads.feature.update.UpdateRequiredScreen
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class UiComponentsTest {
    @get:Rule
    val compose = createComposeRule()

    @Test
    fun statusBadgeAndCountPillRenderText() {
        compose.setContent {
            ThreadsTheme(themeMode = ThemeMode.Light, textSize = 16) {
                StatusBadge(text = "Open", tone = Tone.Info)
                CountPill(text = "12")
            }
        }
        compose.onNodeWithText("Open").assertIsDisplayed()
        compose.onNodeWithText("12").assertIsDisplayed()
    }

    @Test
    fun screenNoticeActionInvokesCallback() {
        var clicked = false
        compose.setContent {
            ThreadsTheme(themeMode = ThemeMode.Light, textSize = 16) {
                ScreenNotice(
                    text = "Could not save",
                    actionLabel = "Try again",
                    onAction = { clicked = true },
                )
            }
        }
        compose.onNodeWithText("Could not save").assertIsDisplayed()
        compose.onNodeWithText("Try again").performClick()
        assertTrue(clicked)
    }

    @Test
    fun errorStateRetryInvokesCallback() {
        var retried = false
        compose.setContent {
            ThreadsTheme(themeMode = ThemeMode.Light, textSize = 16) {
                ErrorState(message = "Network unavailable", onRetry = { retried = true })
            }
        }
        compose.onNodeWithText("Could not load").assertIsDisplayed()
        compose.onNodeWithText("Network unavailable").assertIsDisplayed()
        compose.onNodeWithText("Try again").performClick()
        assertTrue(retried)
    }

    @Test
    fun primaryButtonClickInvokesCallback() {
        var clicked = false
        compose.setContent {
            ThreadsTheme(themeMode = ThemeMode.Light, textSize = 16) {
                PrimaryButton(text = "Sign in", onClick = { clicked = true })
            }
        }
        compose.onNodeWithText("Sign in").performClick()
        assertTrue(clicked)
    }

    @Test
    fun textFieldAcceptsInput() {
        compose.setContent {
            ThreadsTheme(themeMode = ThemeMode.Light, textSize = 16) {
                var value by remember { mutableStateOf("") }
                ThreadsTextField(
                    value = value,
                    onValueChange = { value = it },
                    label = "Login code",
                )
            }
        }
        compose.onNode(hasSetTextAction()).performTextInput("12345678")
        compose.onNodeWithText("12345678").assertIsDisplayed()
    }

    @Test
    fun segmentedControlSelectsOption() {
        var selected = 0
        compose.setContent {
            ThreadsTheme(themeMode = ThemeMode.Light, textSize = 16) {
                SegmentedControl(
                    options = listOf("List", "Board"),
                    selectedIndex = selected,
                    onSelect = { selected = it },
                )
            }
        }
        compose.onNodeWithText("Board").performClick()
        assertEquals(1, selected)
    }

    @Test
    fun updateRequiredScreenShowsVersionsAndRetry() {
        var retried = false
        compose.setContent {
            ThreadsTheme(themeMode = ThemeMode.Light, textSize = 16) {
                UpdateRequiredScreen(
                    minVersion = "1.70",
                    installedVersion = "1.69",
                    onRetry = { retried = true },
                )
            }
        }
        compose.onNodeWithText("Update required").assertIsDisplayed()
        compose.onNodeWithText("Installed version 1.69").assertIsDisplayed()
        compose.onNodeWithText("Minimum version 1.70").assertIsDisplayed()
        compose.onNodeWithText("Try again").performClick()
        assertTrue(retried)
    }
}

package com.katariasyntex.bizapp.threads

import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.katariasyntex.bizapp.threads.core.data.ThemeMode
import com.katariasyntex.bizapp.threads.core.designsystem.ThreadsTheme
import com.katariasyntex.bizapp.threads.core.network.OrderLineDto
import com.katariasyntex.bizapp.threads.core.network.OrderRecordDto
import com.katariasyntex.bizapp.threads.feature.orders.OrderStatusSheet
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class OrderStatusSheetTest {
    @get:Rule
    val compose = createComposeRule()

    private val openOrder = OrderRecordDto(
        id = "order-1",
        number = 12,
        partyName = "Sharma Textiles",
        status = "open",
        lines = listOf(
            OrderLineDto(id = "line-1", denier = "150", status = "open", targetKg = 100.0),
        ),
    )

    @Test
    fun directStatusChangeSubmitsWithoutConfirmation() {
        var submitted: Triple<String, String?, String?>? = null
        compose.setContent {
            ThreadsTheme(themeMode = ThemeMode.Light, textSize = 16) {
                OrderStatusSheet(
                    order = openOrder,
                    saving = false,
                    error = null,
                    conflict = false,
                    onDismiss = {},
                    onSubmit = { status, reason, scope -> submitted = Triple(status, reason, scope) },
                    onReload = {},
                )
            }
        }
        compose.onNodeWithText("Update order status").assertIsDisplayed()
        compose.onNodeWithText("ORD-12 · Sharma Textiles").assertIsDisplayed()
        compose.onNodeWithText("Mark in progress").performClick()
        assertEquals(Triple("in_progress", null, null), submitted)
    }

    @Test
    fun completeOrderRequiresConfirmationAndReason() {
        var submitted: Triple<String, String?, String?>? = null
        compose.setContent {
            ThreadsTheme(themeMode = ThemeMode.Light, textSize = 16) {
                OrderStatusSheet(
                    order = openOrder,
                    saving = false,
                    error = null,
                    conflict = false,
                    onDismiss = {},
                    onSubmit = { status, reason, scope -> submitted = Triple(status, reason, scope) },
                    onReload = {},
                )
            }
        }
        compose.onNodeWithText("Complete order").performClick()
        compose.onNodeWithText("Complete ORD-12?").assertIsDisplayed()
        assertNull(submitted)
        compose.onNode(hasSetTextAction()).performTextInput("Delivered to party")
        compose.onNodeWithText("Complete").performClick()
        assertEquals(Triple("completed", "Delivered to party", null), submitted)
    }

    @Test
    fun conflictShowsReloadAction() {
        var reloaded = false
        compose.setContent {
            ThreadsTheme(themeMode = ThemeMode.Light, textSize = 16) {
                OrderStatusSheet(
                    order = openOrder,
                    saving = false,
                    error = null,
                    conflict = true,
                    onDismiss = {},
                    onSubmit = { _, _, _ -> },
                    onReload = { reloaded = true },
                )
            }
        }
        compose.onNodeWithText("This order changed elsewhere. Reload it before trying again.").assertIsDisplayed()
        compose.onNodeWithText("Reload order").performClick()
        assertEquals(true, reloaded)
    }
}

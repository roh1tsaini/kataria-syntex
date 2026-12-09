package com.katariasyntex.bizapp.native.data

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import java.text.NumberFormat
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlin.random.Random

// ---- Formatting exactly as the web app (packages/shared/src/format.ts) ----
// fmtDay: en-IN, 2-digit day, short month, year  -> "05 Dec 2026"
// fmtKg: en-IN grouping, up to 3 decimals, trailing zeros trimmed
// fmtInt: en-IN grouping (Indian numbering)
private val kgFormat = NumberFormat.getInstance(Locale.US).apply {
    maximumFractionDigits = 3
    minimumFractionDigits = 0
}

/** Indian grouping (1,00,000) like Intl en-IN on web. Java's en-IN grouping
 *  differs by runtime, so the grouping is done by hand for both counts
 *  and kg figures. */
fun indianGroup(digits: String): String {
    val sign = if (digits.startsWith("-")) "-" else ""
    val d = digits.removePrefix("-").removePrefix("+")
    if (d.length <= 3) return sign + d
    val last3 = d.takeLast(3)
    var rest = d.dropLast(3)
    val parts = mutableListOf<String>()
    while (rest.length > 2) {
        parts.add(0, rest.takeLast(2))
        rest = rest.dropLast(2)
    }
    if (rest.isNotEmpty()) parts.add(0, rest)
    return sign + parts.joinToString(",") + "," + last3
}
private val dayFormat = DateTimeFormatter.ofPattern("dd MMM yyyy", Locale.ENGLISH)
private val monthFormat = DateTimeFormatter.ofPattern("MMM yyyy", Locale.ENGLISH)

fun fmtKg(kg: Double): String {
    val raw = kgFormat.format(kg).replace(",", "")
    val dot = raw.indexOf('.')
    return if (dot < 0) indianGroup(raw)
    else indianGroup(raw.substring(0, dot)) + raw.substring(dot)
}
fun fmtInt(v: Int): String = indianGroup(v.toString())
fun fmtDay(d: LocalDate): String = dayFormat.format(d)
fun fmtDay(iso: String): String =
    runCatching { fmtDay(LocalDate.parse(iso)) }.getOrElse { iso }
fun fmtMonth(ym: String): String {
    val parts = ym.split("-")
    if (parts.size != 2) return ym
    val m = parts[1].toIntOrNull() ?: return ym
    val months = listOf("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")
    return "${months.getOrElse(m - 1) { "" }} ${parts[0]}"
}
fun fold(s: String): String = s.lowercase(Locale.ROOT).trim()

// ---- Record model (demo only) ----
data class Rec(
    val id: String,
    val register: String,
    val title: String,
    val line2: String = "",
    val line3: String = "",
    val status: String = "",
    val kg: Double? = null,
    val date: LocalDate = LocalDate.now(),
    val section: String = "",
    val fields: Map<String, String> = emptyMap(),
    val rows: List<Map<String, String>> = emptyList(),
    val deleted: Boolean = false,
)

enum class FieldType { TEXT, NUMBER, WEIGHT, DATE, MONTH, CHOICE, PICKER, TEXTAREA }

data class FieldSpec(
    val label: String,
    val type: FieldType = FieldType.TEXT,
    val requiredMsg: String? = null,
    val options: List<String> = emptyList(),
    val hint: String = "",
    val scanWeight: Boolean = false,
)

data class RegisterSpec(
    val key: String,
    val title: String,
    val description: String,
    val addLabel: String,
    val searchPlaceholder: String,
    val sections: List<String>,
    val fields: List<FieldSpec>,
    val rowLabel: String? = null,
    val rowFields: List<FieldSpec> = emptyList(),
    val primaryAction: String = "Edit",
    val emptyTitle: String = "No records yet",
    val emptyBody: String = "Records you add here will appear in this list.",
)

val COMPANIES = listOf("Kataria Syntex", "Kataria Yarns", "KS Processors")
val PARTIES = listOf(
    "Sharma Traders", "Patel Yarn Co", "Agarwal Syntex", "Mehta Fibres", "Gupta Trading",
    "Rathi Yarns", "Jain Polymers", "Mittal Textiles", "Verma Dyehouse", "Kapoor Mills",
    "Singh Trading Co", "Oswal Yarns", "Bansal Syntex", "Khandelwal Fibres", "Choudhary Traders",
)
val WORKERS = listOf(
    "Ramesh Dyeing", "Suresh Job Works", "Green Shades Dyeing", "National Dyeing",
    "Om Sai Processors", "Shree Balaji Dyeing", "New India Process", "Primeground Dyeings",
)
val COLORS = listOf(
    "Navy Blue", "Maroon", "Olive Green", "Jet Black", "Mustard", "Wine Red", "Teal",
    "Grey Melange", "Bottle Green", "Royal Blue", "Rust", "Beige", "Pink", "Brown",
)
val DENIERS = listOf("30/1", "40/1", "30/2", "2/80s", "1/70", "20/1", "60s/2", "Rainbow 30s")
val BROKERS = listOf("—", "Mohan Broker", "Raju Broker", "Sanjay Broker")

val REGISTER_SPECS: Map<String, RegisterSpec> = listOf(
    RegisterSpec(
        key = "orders", title = "Orders",
        description = "Party orders, colors, deniers and delivery dates",
        addLabel = "New order", searchPlaceholder = "Search orders",
        sections = listOf("All", "Open", "In progress", "Completed", "Cancelled"),
        fields = listOf(
            FieldSpec("Party", FieldType.PICKER, "Select a party.", PARTIES),
            FieldSpec("Order date", FieldType.DATE, "Select the order date."),
            FieldSpec("Due / Delivery date", FieldType.DATE),
            FieldSpec("Order type", FieldType.CHOICE, options = listOf("Regular", "Urgent", "Sample")),
            FieldSpec("Party reference / PO", hint = "PO number from the party"),
            FieldSpec("Delivery location"),
            FieldSpec("Notes", FieldType.TEXTAREA),
        ),
        rowLabel = "Order items", primaryAction = "Add item",
        rowFields = listOf(
            FieldSpec("Denier / quality", FieldType.PICKER, "Select a denier / quality.", DENIERS),
            FieldSpec("Color", FieldType.PICKER, "Select a color.", COLORS),
            FieldSpec("Target weight (kg)", FieldType.WEIGHT, "Enter a valid weight above zero.", scanWeight = true),
            FieldSpec("Target cones", FieldType.NUMBER),
            FieldSpec("Item note"),
        ),
        emptyTitle = "No orders yet", emptyBody = "New party orders will appear here.",
    ),
    RegisterSpec(
        key = "raw", title = "Raw material",
        description = "Received yarn, suppliers and entry history",
        addLabel = "New receipt", searchPlaceholder = "Search receipts",
        sections = listOf("All", "Available", "No remaining stock", "Stock unavailable", "Stock check needed"),
        fields = listOf(
            FieldSpec("Sender", FieldType.PICKER, "Select a sender.", PARTIES),
            FieldSpec("Date", FieldType.DATE, "Select the date."),
            FieldSpec("Weight unit", FieldType.CHOICE, options = listOf("kg", "g")),
            FieldSpec("Gross weight", FieldType.WEIGHT, "Enter a valid gross weight.", scanWeight = true),
            FieldSpec("Tare weight", FieldType.WEIGHT, "Enter a valid tare weight."),
            FieldSpec("Net weight", FieldType.WEIGHT, "Enter a valid net weight.", scanWeight = true),
            FieldSpec("Lot number", requiredMsg = "Enter a lot number."),
            FieldSpec("Denier / quality", FieldType.PICKER, "Select a denier / quality.", DENIERS),
            FieldSpec("DO no"),
            FieldSpec("Godown challan no"),
            FieldSpec("Supplier invoice no"),
            FieldSpec("Bags", FieldType.NUMBER),
            FieldSpec("Cones", FieldType.NUMBER),
            FieldSpec("Boxes", FieldType.NUMBER),
            FieldSpec("Notes", FieldType.TEXTAREA),
        ),
        primaryAction = "Edit receipt",
        emptyTitle = "No receipts yet", emptyBody = "Received yarn entries will appear here.",
    ),
    RegisterSpec(
        key = "jobwork", title = "Job work",
        description = "Track yarn sent to and received from job workers",
        addLabel = "Send to job worker", searchPlaceholder = "Search sends",
        sections = listOf("All sends", "Open", "Closed", "Balance unknown"),
        fields = listOf(
            FieldSpec("Worker", FieldType.PICKER, "Select a worker.", WORKERS),
            FieldSpec("Send date", FieldType.DATE, "Select the send date."),
            FieldSpec("Yarn source", FieldType.CHOICE, options = listOf("Raw stock", "Party delivery")),
            FieldSpec("Yarn being sent", hint = "Lot or description"),
            FieldSpec("Weight unit", FieldType.CHOICE, options = listOf("kg", "g")),
            FieldSpec("Gross weight", FieldType.WEIGHT, "Enter a valid gross weight.", scanWeight = true),
            FieldSpec("Tube tare", FieldType.NUMBER),
            FieldSpec("Bag tare", FieldType.NUMBER),
            FieldSpec("Net sent (kg)", FieldType.WEIGHT, "Enter a valid weight above zero.", scanWeight = true),
            FieldSpec("Soft cones", FieldType.NUMBER),
            FieldSpec("Bags", FieldType.NUMBER),
            FieldSpec("Send allowance (expected excess)"),
            FieldSpec("Planned color", FieldType.PICKER, options = COLORS),
            FieldSpec("Planned kg (color program)", FieldType.WEIGHT),
            FieldSpec("Delivery party", FieldType.PICKER, options = PARTIES),
            FieldSpec("Broker", FieldType.CHOICE, options = BROKERS),
            FieldSpec("Remarks", FieldType.TEXTAREA),
        ),
        primaryAction = "Receive",
        emptyTitle = "No sends yet", emptyBody = "Yarn sent to job workers will appear here.",
    ),
    RegisterSpec(
        key = "arrivals", title = "Worker arrivals",
        description = "Yarn received back from job workers",
        addLabel = "Receive yarn", searchPlaceholder = "Search arrivals",
        sections = listOf("All", "Needs matching", "Partly matched", "Matched"),
        fields = listOf(
            FieldSpec("Worker", FieldType.PICKER, "Select a worker.", WORKERS),
            FieldSpec("Arrival date", FieldType.DATE, "Select the arrival date."),
            FieldSpec("Worker challan no"),
            FieldSpec("Worker invoice no"),
            FieldSpec("Gross weight", FieldType.WEIGHT, "Enter a valid gross weight.", scanWeight = true),
            FieldSpec("Tare weight", FieldType.WEIGHT, "Enter a valid tare weight."),
            FieldSpec("Net weight", FieldType.WEIGHT, "Enter a valid net weight.", scanWeight = true),
            FieldSpec("QC result", FieldType.CHOICE, options = listOf("OK", "Shade difference", "Short weight", "Damaged cones")),
            FieldSpec("Notes", FieldType.TEXTAREA),
        ),
        rowLabel = "Arrival portions", primaryAction = "Match arrival",
        rowFields = listOf(
            FieldSpec("Original send", FieldType.PICKER, "Select the original send.", emptyList()),
            FieldSpec("Returned share kg", FieldType.WEIGHT, "Enter a valid weight above zero.", scanWeight = true),
            FieldSpec("Color", FieldType.PICKER, options = COLORS),
            FieldSpec("Lot number"),
            FieldSpec("Denier / quality", FieldType.PICKER, options = DENIERS),
            FieldSpec("Cones", FieldType.NUMBER),
            FieldSpec("Bags", FieldType.NUMBER),
        ),
        emptyTitle = "No arrivals yet", emptyBody = "Yarn received from workers will appear here.",
    ),
    RegisterSpec(
        key = "packing", title = "Packing",
        description = "Pack cartons and boxes with gross, tare and net weights",
        addLabel = "New packing", searchPlaceholder = "Search packing",
        sections = listOf("All", "Saved batches", "Has reject boxes"),
        fields = listOf(
            FieldSpec("Packing date", FieldType.DATE, "Select the packing date."),
            FieldSpec("Stock source", FieldType.CHOICE, options = listOf("Raw stock", "Job work return")),
            FieldSpec("Customer", FieldType.PICKER, "Select a customer.", PARTIES),
            FieldSpec("Weight unit", FieldType.CHOICE, options = listOf("kg", "g")),
            FieldSpec("Remarks", FieldType.TEXTAREA),
        ),
        rowLabel = "Packing boxes", primaryAction = "Add box",
        rowFields = listOf(
            FieldSpec("Lot number", requiredMsg = "Enter a lot number or box number."),
            FieldSpec("Color", FieldType.PICKER, options = COLORS),
            FieldSpec("Denier / quality", FieldType.PICKER, options = DENIERS),
            FieldSpec("Gross weight", FieldType.WEIGHT, "Enter a valid gross weight.", scanWeight = true),
            FieldSpec("Tare weight", FieldType.WEIGHT, "Enter a valid tare weight."),
            FieldSpec("Net weight", FieldType.WEIGHT, "Enter a valid net weight.", scanWeight = true),
            FieldSpec("Cones", FieldType.NUMBER),
            FieldSpec("Boxes", FieldType.NUMBER),
        ),
        emptyTitle = "No packing entries yet", emptyBody = "Packed boxes will appear here.",
    ),
    RegisterSpec(
        key = "challans", title = "Challans",
        description = "Prepare delivery, return and custom challans",
        addLabel = "New challan", searchPlaceholder = "Search challans",
        sections = listOf("All", "Delivery", "Return", "Custom"),
        fields = listOf(
            FieldSpec("Challan date", FieldType.DATE, "Select the challan date."),
            FieldSpec("Challan type", FieldType.CHOICE, "Select a challan type.", listOf("Delivery", "Return", "Custom")),
            FieldSpec("Party", FieldType.PICKER, "Select a party.", PARTIES),
            FieldSpec("Custom heading"),
            FieldSpec("Series code"),
            FieldSpec("Delivery location"),
            FieldSpec("Through", FieldType.CHOICE, options = listOf("Transport", "Hand delivery", "Courier")),
            FieldSpec("Vehicle number"),
            FieldSpec("Driver"),
            FieldSpec("Broker", FieldType.CHOICE, options = BROKERS),
            FieldSpec("Consignee / deliver at"),
            FieldSpec("Invoice number"),
            FieldSpec("HSN code"),
            FieldSpec("Remarks", FieldType.TEXTAREA),
        ),
        rowLabel = "Challan items", primaryAction = "Add item",
        rowFields = listOf(
            FieldSpec("Box number"),
            FieldSpec("Lot number"),
            FieldSpec("Denier / quality", FieldType.PICKER, options = DENIERS),
            FieldSpec("Color", FieldType.PICKER, options = COLORS),
            FieldSpec("Gross weight", FieldType.WEIGHT, "Enter a valid gross weight.", scanWeight = true),
            FieldSpec("Tare weight", FieldType.WEIGHT, "Enter a valid tare weight."),
            FieldSpec("Net weight", FieldType.WEIGHT, "Enter a valid net weight.", scanWeight = true),
            FieldSpec("Bags", FieldType.NUMBER),
            FieldSpec("Cones", FieldType.NUMBER),
        ),
        emptyTitle = "No challans yet", emptyBody = "Challans you prepare will appear here.",
    ),
    RegisterSpec(
        key = "recipes", title = "Color recipes",
        description = "Shade recipes, bath settings and batch scaling",
        addLabel = "New color recipe", searchPlaceholder = "Search color book",
        sections = listOf("All shades", "Has saved recipes", "Needs recipe", "Dark shades", "Standard shades"),
        fields = listOf(
            FieldSpec("Denier / quality", FieldType.PICKER, "Select a denier / quality.", DENIERS),
            FieldSpec("Color book shade", FieldType.PICKER, options = COLORS),
            FieldSpec("Shade name", requiredMsg = "Enter a shade name."),
            FieldSpec("Shade code"),
            FieldSpec("Yarn type", FieldType.CHOICE, options = listOf("Polyester", "Viscose", "Acrylic", "Cotton blend")),
            FieldSpec("Dark color", FieldType.CHOICE, options = listOf("Standard", "Dark")),
            FieldSpec("Time (minutes)", FieldType.NUMBER),
            FieldSpec("Temperature (°C)", FieldType.NUMBER),
            FieldSpec("Liquor ratio"),
            FieldSpec("Bath pH"),
            FieldSpec("Target batch weight (kg)", FieldType.WEIGHT, scanWeight = true),
            FieldSpec("Dose unit", FieldType.CHOICE, options = listOf("gpl", "% owf", "g/kg")),
        ),
        rowLabel = "Ingredients", primaryAction = "Add ingredient",
        rowFields = listOf(
            FieldSpec("Dye / chemical", requiredMsg = "Enter a dye or chemical."),
            FieldSpec("Role", FieldType.CHOICE, options = listOf("Dye", "Chemical", "Auxiliary")),
            FieldSpec("Dose", requiredMsg = "Enter a dose."),
        ),
        emptyTitle = "No colors yet", emptyBody = "Color book shades will appear here.",
    ),
    RegisterSpec(
        key = "colourprogram", title = "Color program",
        description = "Track planned weight against deliveries per shade, delivery party and broker",
        addLabel = "Plan color program", searchPlaceholder = "Search color program",
        sections = listOf("All entries", "Pending", "Planned", "Delivered"),
        fields = listOf(
            FieldSpec("Date", FieldType.DATE, "Select the date."),
            FieldSpec("Worker", FieldType.PICKER, options = WORKERS),
            FieldSpec("Shade", FieldType.PICKER, "Select a shade.", COLORS),
            FieldSpec("Denier / quality", FieldType.PICKER, options = DENIERS),
            FieldSpec("Delivery party", FieldType.PICKER, options = PARTIES),
            FieldSpec("Broker", FieldType.CHOICE, options = BROKERS),
            FieldSpec("Planned weight (kg)", FieldType.WEIGHT, "Enter a planned weight above zero.", scanWeight = true),
            FieldSpec("Delivered weight (kg)", FieldType.WEIGHT),
            FieldSpec("Notes", FieldType.TEXTAREA),
        ),
        primaryAction = "Record delivery",
        emptyTitle = "No program entries yet", emptyBody = "Planned color entries will appear here.",
    ),
    RegisterSpec(
        key = "masters-company", title = "Companies",
        description = "Your company details and challan terms",
        addLabel = "Add company", searchPlaceholder = "Search companies",
        sections = listOf("All"),
        fields = listOf(
            FieldSpec("Company name", requiredMsg = "Enter the company name."),
            FieldSpec("Short name"),
            FieldSpec("Address", FieldType.TEXTAREA),
            FieldSpec("GST number"),
            FieldSpec("Phone"),
            FieldSpec("Challan terms", FieldType.TEXTAREA),
        ),
        emptyTitle = "No companies yet", emptyBody = "Your company details and challan terms.",
    ),
    RegisterSpec(
        key = "masters-party", title = "Parties",
        description = "Suppliers, customers and job workers, shared across companies",
        addLabel = "Add party", searchPlaceholder = "Search parties",
        sections = listOf("All", "Supplier", "Customer", "Job worker", "Broker"),
        fields = listOf(
            FieldSpec("Name", requiredMsg = "Enter a name."),
            FieldSpec("Type", FieldType.CHOICE, "Select a type.", listOf("Supplier", "Customer", "Job worker", "Broker")),
            FieldSpec("Phone"),
            FieldSpec("GST number"),
            FieldSpec("Address", FieldType.TEXTAREA),
            FieldSpec("Notes", FieldType.TEXTAREA),
        ),
        rowLabel = "Delivery locations", primaryAction = "Add location",
        rowFields = listOf(
            FieldSpec("Location name", requiredMsg = "Enter a location name."),
            FieldSpec("Address", FieldType.TEXTAREA),
            FieldSpec("Contact person"),
        ),
        emptyTitle = "No parties yet", emptyBody = "Suppliers, customers and job workers will appear here.",
    ),
    RegisterSpec(
        key = "masters-color", title = "Color book",
        description = "Party shades, notes and dye recipes, shared across companies",
        addLabel = "Add color", searchPlaceholder = "Search colors",
        sections = listOf("All", "Dark shades", "Standard shades"),
        fields = listOf(
            FieldSpec("Shade name", requiredMsg = "Enter a shade name."),
            FieldSpec("Shade code"),
            FieldSpec("Party", FieldType.PICKER, options = PARTIES),
            FieldSpec("Denier / quality", FieldType.PICKER, options = DENIERS),
            FieldSpec("Dark color", FieldType.CHOICE, options = listOf("Standard", "Dark")),
            FieldSpec("Notes", FieldType.TEXTAREA),
        ),
        emptyTitle = "No colors yet", emptyBody = "Party shades, notes and dye recipes will appear here.",
    ),
    RegisterSpec(
        key = "masters-quality", title = "Denier / quality",
        description = "The shared names picked in material entries",
        addLabel = "Add denier / quality", searchPlaceholder = "Search deniers",
        sections = listOf("All"),
        fields = listOf(
            FieldSpec("Name", requiredMsg = "Enter a denier / quality name."),
            FieldSpec("Notes", FieldType.TEXTAREA),
        ),
        emptyTitle = "No denier or quality names yet", emptyBody = "The shared names picked in material entries.",
    ),
    RegisterSpec(
        key = "masters-tare", title = "Tare items",
        description = "Tube, box and bag weights, shared across companies",
        addLabel = "Add tare item", searchPlaceholder = "Search tare items",
        sections = listOf("All"),
        fields = listOf(
            FieldSpec("Name", requiredMsg = "Enter a tare item name."),
            FieldSpec("Weight (kg)", FieldType.WEIGHT, "Enter a valid tare weight.", scanWeight = true),
            FieldSpec("Unit", FieldType.CHOICE, options = listOf("per tube", "per box", "per bag")),
            FieldSpec("Notes", FieldType.TEXTAREA),
        ),
        emptyTitle = "No tare items yet", emptyBody = "Tube, box and bag weights will appear here.",
    ),
    RegisterSpec(
        key = "pvc", title = "PVC tubes",
        description = "Tube supplier ledger with inward, outward and returns",
        addLabel = "New entry", searchPlaceholder = "Search PVC tubes",
        sections = listOf("All", "Inward", "Outward", "Returns"),
        fields = listOf(
            FieldSpec("Supplier", FieldType.PICKER, "Select a supplier.", PARTIES),
            FieldSpec("Date", FieldType.DATE, "Select the date."),
            FieldSpec("Type", FieldType.CHOICE, "Select a type.", listOf("Inward", "Outward", "Returns")),
            FieldSpec("Tube size", FieldType.PICKER, options = listOf("150mm", "200mm", "250mm", "300mm")),
            FieldSpec("Pieces", FieldType.NUMBER, "Enter a whole number of pieces."),
            FieldSpec("Pieces per bag", FieldType.NUMBER),
            FieldSpec("Weight per tube (kg)", FieldType.WEIGHT),
            FieldSpec("Outward allowance"),
            FieldSpec("Notes", FieldType.TEXTAREA),
        ),
        primaryAction = "Edit",
        emptyTitle = "No tube entries yet", emptyBody = "Supplier ledger entries will appear here.",
    ),
    RegisterSpec(
        key = "reconciliation", title = "Job reconciliation",
        description = "Sent, returned, gain and shortage per worker",
        addLabel = "View", searchPlaceholder = "Search workers",
        sections = listOf("All", "Goods shortage", "Surplus gain"),
        fields = listOf(
            FieldSpec("Worker", FieldType.PICKER, options = WORKERS),
            FieldSpec("Month", FieldType.MONTH, "Select a month."),
            FieldSpec("Notes", FieldType.TEXTAREA),
        ),
        primaryAction = "View",
        emptyTitle = "No reconciliation rows yet", emptyBody = "Worker balances will appear here.",
    ),
).associateBy { it.key }

val MASTER_KINDS = listOf(
    "masters-company" to "Companies",
    "masters-party" to "Parties",
    "masters-color" to "Color book",
    "masters-quality" to "Denier / quality",
    "masters-tare" to "Tare items",
)

val SORT_OPTIONS = listOf(
    "Newest first", "Oldest first", "Title: A to Z", "Title: Z to A",
    "Weight: high to low", "Weight: low to high", "Due date: earliest first",
)

// ---- In-memory demo repository ----
class DemoRepo {
    var byRegister by mutableStateOf<Map<String, List<Rec>>>(emptyMap())
        private set
    var devices by mutableStateOf<List<Rec>>(emptyList())
        private set

    init {
        byRegister = generateAll()
        devices = generateDevices()
    }

    fun records(key: String): List<Rec> = byRegister[key].orEmpty().filter { !it.deleted }
    fun deletedRecords(): List<Rec> = byRegister.values.flatten().filter { it.deleted }
    fun find(key: String, id: String): Rec? = records(key).firstOrNull { it.id == id } ?: deletedRecords().firstOrNull { it.id == id }

    fun upsert(rec: Rec) {
        val list = byRegister[rec.register].orEmpty().toMutableList()
        val idx = list.indexOfFirst { it.id == rec.id }
        if (idx >= 0) list[idx] = rec else list.add(0, rec)
        // Reassign map so Compose recomposes readers.
        byRegister = byRegister + (rec.register to list.toList())
    }

    fun softDelete(key: String, id: String) {
        val list = byRegister[key].orEmpty().map { if (it.id == id) it.copy(deleted = true) else it }
        byRegister = byRegister + (key to list)
    }

    fun restore(key: String, id: String) {
        val list = byRegister[key].orEmpty().map { if (it.id == id) it.copy(deleted = false) else it }
        byRegister = byRegister + (key to list)
    }

    fun hardDelete(key: String, id: String) {
        val list = byRegister[key].orEmpty().filterNot { it.id == id }
        byRegister = byRegister + (key to list)
    }

    fun allSearchable(): List<Rec> =
        byRegister.values.flatten().filter { !it.deleted && !it.register.startsWith("masters") } +
            byRegister[MASTER_KINDS[1].first].orEmpty().filter { !it.deleted }
}

private fun generateAll(): Map<String, List<Rec>> {
    val rnd = Random(20261209)
    val today = LocalDate.of(2026, 12, 9)
    fun kg(min: Double, max: Double) = kotlin.math.round(rnd.nextDouble(min, max) * 10) / 10.0
    fun daysAgo(range: Int) = today.minusDays(rnd.nextLong(0, range.toLong()))

    val out = mutableMapOf<String, List<Rec>>()

    out["orders"] = (1..120).map { i ->
        val party = PARTIES[rnd.nextInt(PARTIES.size)]
        val status = listOf("Open", "In progress", "Completed", "Open", "In progress")[rnd.nextInt(5)]
        val w = kg(120.0, 2400.0)
        val date = daysAgo(180)
        Rec(
            id = "ord-$i", register = "orders",
            title = "$party — ${COLORS[rnd.nextInt(COLORS.size)]}",
            line2 = "Order ${1000 + i} · ${DENIERS[rnd.nextInt(DENIERS.size)]}",
            line3 = "Due ${fmtDay(date.plusDays(rnd.nextLong(3, 40)))}",
            status = status, kg = w, date = date, section = status,
            fields = mapOf(
                "Party" to party, "Order date" to date.toString(),
                "Due / Delivery date" to date.plusDays(20).toString(),
                "Order type" to listOf("Regular", "Urgent")[rnd.nextInt(2)],
                "Party reference / PO" to "PO-${4000 + i}",
            ),
            rows = listOf(
                mapOf(
                    "Denier / quality" to DENIERS[rnd.nextInt(DENIERS.size)],
                    "Color" to COLORS[rnd.nextInt(COLORS.size)],
                    "Target weight (kg)" to w.toString(),
                    "Target cones" to rnd.nextInt(20, 300).toString(),
                )
            ),
        )
    }

    out["raw"] = (1..120).map { i ->
        val sender = PARTIES[rnd.nextInt(PARTIES.size)]
        val section = listOf("Available", "Available", "No remaining stock", "Stock check needed")[rnd.nextInt(4)]
        val net = kg(50.0, 1800.0)
        val date = daysAgo(240)
        Rec(
            id = "raw-$i", register = "raw",
            title = sender,
            line2 = "Lot L-${2400 + i} · ${DENIERS[rnd.nextInt(DENIERS.size)]}",
            line3 = "Receipt ${fmtDay(date)}",
            status = section, kg = net, date = date, section = section,
            fields = mapOf(
                "Sender" to sender, "Date" to date.toString(),
                "Gross weight" to (net + kg(5.0, 40.0)).toString(),
                "Tare weight" to kg(2.0, 20.0).toString(),
                "Net weight" to net.toString(),
                "Lot number" to "L-${2400 + i}",
                "Denier / quality" to DENIERS[rnd.nextInt(DENIERS.size)],
                "Bags" to rnd.nextInt(2, 30).toString(),
                "Cones" to rnd.nextInt(10, 400).toString(),
            ),
        )
    }

    out["jobwork"] = (1..120).map { i ->
        val worker = WORKERS[rnd.nextInt(WORKERS.size)]
        val section = listOf("Open", "Open", "Closed", "Balance unknown")[rnd.nextInt(4)]
        val sent = kg(80.0, 2000.0)
        val date = daysAgo(200)
        Rec(
            id = "job-$i", register = "jobwork",
            title = worker,
            line2 = "Send ${fmtDay(date)} · ${COLORS[rnd.nextInt(COLORS.size)]} planned",
            line3 = if (section == "Closed") "Balance settled" else "Pending ${fmtKg(sent * rnd.nextDouble(0.1, 0.9))} kg",
            status = section, kg = sent, date = date, section = section,
            fields = mapOf(
                "Worker" to worker, "Send date" to date.toString(),
                "Net sent (kg)" to sent.toString(),
                "Planned color" to COLORS[rnd.nextInt(COLORS.size)],
                "Delivery party" to PARTIES[rnd.nextInt(PARTIES.size)],
                "Broker" to BROKERS[rnd.nextInt(BROKERS.size)],
            ),
        )
    }

    out["arrivals"] = (1..110).map { i ->
        val worker = WORKERS[rnd.nextInt(WORKERS.size)]
        val section = listOf("Needs matching", "Partly matched", "Matched")[rnd.nextInt(3)]
        val net = kg(40.0, 1600.0)
        val date = daysAgo(180)
        Rec(
            id = "arr-$i", register = "arrivals",
            title = worker,
            line2 = "Arrival ${fmtDay(date)} · Challan WC-${700 + i}",
            line3 = when (section) {
                "Matched" -> "Matched to original send"
                "Partly matched" -> "Some portions still to match"
                else -> "Waiting to match with a send"
            },
            status = section, kg = net, date = date, section = section,
            fields = mapOf(
                "Worker" to worker, "Arrival date" to date.toString(),
                "Net weight" to net.toString(),
                "Worker challan no" to "WC-${700 + i}",
                "QC result" to listOf("OK", "OK", "Shade difference")[rnd.nextInt(3)],
            ),
        )
    }

    out["packing"] = (1..110).map { i ->
        val cust = PARTIES[rnd.nextInt(PARTIES.size)]
        val hasReject = rnd.nextInt(6) == 0
        val net = kg(60.0, 1500.0)
        val date = daysAgo(150)
        Rec(
            id = "pack-$i", register = "packing",
            title = cust,
            line2 = "Packing ${fmtDay(date)} · ${rnd.nextInt(4, 40)} boxes",
            line3 = if (hasReject) "Has reject boxes" else "Saved batch",
            status = if (hasReject) "Has reject boxes" else "Saved batches",
            kg = net, date = date, section = if (hasReject) "Has reject boxes" else "Saved batches",
            fields = mapOf(
                "Packing date" to date.toString(), "Customer" to cust,
                "Stock source" to "Raw stock",
            ),
            rows = (1..rnd.nextInt(2, 6)).map { b ->
                mapOf(
                    "Lot number" to "L-${2300 + i * 3 + b}",
                    "Color" to COLORS[rnd.nextInt(COLORS.size)],
                    "Denier / quality" to DENIERS[rnd.nextInt(DENIERS.size)],
                    "Net weight (kg)" to kg(15.0, 120.0).toString(),
                    "Cones" to rnd.nextInt(10, 120).toString(),
                )
            },
        )
    }

    out["challans"] = (1..110).map { i ->
        val party = PARTIES[rnd.nextInt(PARTIES.size)]
        val type = listOf("Delivery", "Delivery", "Return", "Custom")[rnd.nextInt(4)]
        val net = kg(50.0, 2200.0)
        val date = daysAgo(240)
        Rec(
            id = "chal-$i", register = "challans",
            title = party,
            line2 = "Challan KS/${2026}/${100 + i} · $type",
            line3 = "Challan ${fmtDay(date)} · ${listOf("Transport", "Hand delivery")[rnd.nextInt(2)]}",
            status = type, kg = net, date = date, section = type,
            fields = mapOf(
                "Challan date" to date.toString(), "Challan type" to type,
                "Party" to party, "Invoice number" to "INV-${800 + i}",
                "Vehicle number" to "RJ14-GV-${1000 + i}",
            ),
            rows = listOf(
                mapOf(
                    "Lot number" to "L-${2200 + i}", "Net weight (kg)" to net.toString(),
                    "Bags" to rnd.nextInt(2, 25).toString(),
                )
            ),
        )
    }

    out["recipes"] = (1..110).map { i ->
        val shade = COLORS[rnd.nextInt(COLORS.size)]
        val dark = shade in listOf("Navy Blue", "Maroon", "Jet Black", "Bottle Green", "Wine Red")
        val hasRecipe = rnd.nextInt(4) != 0
        Rec(
            id = "rec-$i", register = "recipes",
            title = shade,
            line2 = "${DENIERS[rnd.nextInt(DENIERS.size)]} · Shade code SC-${100 + i}",
            line3 = if (hasRecipe) "Recipe saved" else "Needs recipe",
            status = if (hasRecipe) "Has saved recipes" else "Needs recipe",
            kg = null, date = today.minusDays(rnd.nextLong(0, 300)),
            section = if (dark) "Dark shades" else "Standard shades",
            fields = mapOf(
                "Shade name" to shade, "Shade code" to "SC-${100 + i}",
                "Denier / quality" to DENIERS[rnd.nextInt(DENIERS.size)],
                "Dark color" to if (dark) "Dark" else "Standard",
                "Yarn type" to listOf("Polyester", "Viscose", "Acrylic")[rnd.nextInt(3)],
            ),
            rows = (1..rnd.nextInt(2, 6)).map { r ->
                mapOf(
                    "Dye / chemical" to listOf("Reactive Navy", "Disperse Black", "Caustic soda", "Acetic acid", "Levelling agent")[rnd.nextInt(5)],
                    "Role" to listOf("Dye", "Chemical", "Auxiliary")[rnd.nextInt(3)],
                    "Dose" to "${rnd.nextInt(1, 40)} gpl",
                )
            },
        )
    }

    out["colourprogram"] = (1..110).map { i ->
        val worker = WORKERS[rnd.nextInt(WORKERS.size)]
        val section = listOf("Pending", "Planned", "Delivered", "Pending")[rnd.nextInt(4)]
        val planned = kg(100.0, 1800.0)
        val date = daysAgo(120)
        Rec(
            id = "cprog-$i", register = "colourprogram",
            title = COLORS[rnd.nextInt(COLORS.size)],
            line2 = "$worker · ${PARTIES[rnd.nextInt(PARTIES.size)]}",
            line3 = "Planned ${fmtDay(date.plusDays(rnd.nextLong(1, 30)))}",
            status = section, kg = planned, date = date, section = section,
            fields = mapOf(
                "Date" to date.toString(), "Worker" to worker,
                "Planned weight (kg)" to planned.toString(),
                "Shade" to COLORS[rnd.nextInt(COLORS.size)],
            ),
        )
    }

    out["masters-company"] = COMPANIES.mapIndexed { i, name ->
        Rec(
            id = "comp-$i", register = "masters-company", title = name,
            line2 = "GST 08AAKCK${1000 + i}P · Jaipur", line3 = "Company details and challan terms",
            date = today.minusDays(300L), section = "All",
            fields = mapOf(
                "Company name" to name, "Short name" to name.split(" ").first(),
                "GST number" to "08AAKCK${1000 + i}P", "Phone" to "98290 ${10000 + i * 137}",
                "Address" to "Plot ${12 + i}, RIICO Industrial Area, Jaipur 302013",
            ),
        )
    }

    out["masters-party"] = (1..45).map { i ->
        val type = listOf("Supplier", "Customer", "Job worker", "Broker")[(i - 1) % 4]
        val name = if (type == "Job worker") WORKERS[i % WORKERS.size]
        else if (type == "Broker") listOf("Mohan Broker", "Raju Broker", "Sanjay Broker", "Imran Broker")[(i - 1) % 4]
        else PARTIES[i % PARTIES.size] + if (i > PARTIES.size) " ${i / PARTIES.size + 1}" else ""
        Rec(
            id = "party-$i", register = "masters-party",
            title = name.trim(), line2 = type,
            line3 = "Phone 98${10000000 + i * 7919}",
            status = type, date = today.minusDays(rnd.nextLong(0, 400)), section = type,
            fields = mapOf(
                "Name" to name.trim(), "Type" to type,
                "Phone" to "98${10000000 + i * 7919}",
                "GST number" to "08AAECP${2000 + i}K",
            ),
            rows = listOf(mapOf("Location name" to "Head office", "Contact person" to "Owner")),
        )
    }

    out["masters-color"] = (1..60).map { i ->
        val shade = COLORS[i % COLORS.size] + if (i > COLORS.size) " ${i / COLORS.size + 1}" else ""
        Rec(
            id = "mcol-$i", register = "masters-color",
            title = shade.trim(),
            line2 = "Shade code SC-${200 + i} · ${DENIERS[i % DENIERS.size]}",
            line3 = PARTIES[i % PARTIES.size],
            date = today.minusDays(rnd.nextLong(0, 400)),
            section = if (i % 3 == 0) "Dark shades" else "Standard shades",
            fields = mapOf(
                "Shade name" to shade.trim(), "Shade code" to "SC-${200 + i}",
                "Party" to PARTIES[i % PARTIES.size],
                "Denier / quality" to DENIERS[i % DENIERS.size],
            ),
        )
    }

    out["masters-quality"] = DENIERS.mapIndexed { i, name ->
        Rec(
            id = "qual-$i", register = "masters-quality", title = name,
            line2 = "Denier / quality", line3 = "Shared name for material entries",
            date = today.minusDays(200L), section = "All",
            fields = mapOf("Name" to name),
        )
    } + (1..14).map { i ->
        Rec(
            id = "qual-x$i", register = "masters-quality",
            title = listOf("30s Rainbow", "40s Combed", "50s/2", "70s/1", "100s combed", "Raw white 30/1", "Dyed 40/1", "Melange 30s", "Slub yarn", "Core spun", "Fancy yarn", "Dope dyed", "Space dyed", "Linen blend")[(i - 1) % 14],
            line2 = "Denier / quality", line3 = "Shared name for material entries",
            date = today.minusDays(rnd.nextLong(30, 400)), section = "All",
            fields = mapOf("Name" to "Quality $i"),
        )
    }

    out["masters-tare"] = listOf(
        "PVC tube 150mm" to 0.18, "PVC tube 200mm" to 0.24, "PVC tube 250mm" to 0.31,
        "Carton box 10kg" to 0.65, "Carton box 20kg" to 0.95, "PP bag 25kg" to 0.12,
        "PP bag 50kg" to 0.20, "Jute bag" to 0.45, "Plastic cone" to 0.08, "Paper cone" to 0.05,
    ).mapIndexed { i, (name, w) ->
        Rec(
            id = "tare-$i", register = "masters-tare", title = name,
            line2 = "${fmtKg(w)} kg ${if (i < 3) "per tube" else if (i < 5) "per box" else "per bag"}",
            line3 = "Tube, box and bag weights",
            kg = w, date = today.minusDays(250L), section = "All",
            fields = mapOf("Name" to name, "Weight (kg)" to w.toString()),
        )
    } + (1..15).map { i ->
        val w = kg(0.05, 1.2)
        Rec(
            id = "tare-x$i", register = "masters-tare", title = "Tare item ${i + 10}",
            line2 = "${fmtKg(w)} kg per piece", line3 = "Tube, box and bag weights",
            kg = w, date = today.minusDays(rnd.nextLong(10, 400)), section = "All",
            fields = mapOf("Name" to "Tare item ${i + 10}", "Weight (kg)" to w.toString()),
        )
    }

    out["pvc"] = (1..110).map { i ->
        val section = listOf("Inward", "Outward", "Returns", "Inward")[rnd.nextInt(4)]
        val date = daysAgo(300)
        Rec(
            id = "pvc-$i", register = "pvc",
            title = PARTIES[rnd.nextInt(PARTIES.size)],
            line2 = "${listOf("150mm", "200mm", "250mm", "300mm")[rnd.nextInt(4)]} · $section",
            line3 = "Entry ${fmtDay(date)}",
            status = section, kg = null, date = date, section = section,
            fields = mapOf(
                "Supplier" to PARTIES[rnd.nextInt(PARTIES.size)],
                "Date" to date.toString(), "Type" to section,
                "Pieces" to rnd.nextInt(50, 3000).toString(),
            ),
        )
    }

    out["reconciliation"] = WORKERS.mapIndexed { i, worker ->
        val sent = kg(3000.0, 20000.0)
        val returned = sent * rnd.nextDouble(0.82, 0.99)
        val diff = sent - returned
        val section = if (diff < 40) "Surplus gain" else "Goods shortage"
        Rec(
            id = "recon-$i", register = "reconciliation",
            title = worker,
            line2 = "Sent ${fmtKg(sent)} kg · Returned ${fmtKg(returned)} kg",
            line3 = if (section == "Surplus gain") "Gain ${fmtKg(diff)} kg" else "Shortage ${fmtKg(diff)} kg",
            status = section, kg = diff, date = today.minusDays(15L), section = section,
            fields = mapOf(
                "Worker" to worker, "Month" to "2026-12",
                "Sent to worker" to fmtKg(sent), "Returned by worker" to fmtKg(returned),
            ),
        )
    } + (1..40).map { i ->
        val worker = WORKERS[rnd.nextInt(WORKERS.size)]
        val month = 12 - (i % 11)
        Rec(
            id = "recon-x$i", register = "reconciliation",
            title = worker,
            line2 = "2026-${month.toString().padStart(2, '0')} · Sent ${fmtKg(kg(1000.0, 9000.0))} kg",
            line3 = "",
            status = if (i % 4 == 0) "Surplus gain" else "Goods shortage",
            kg = kg(5.0, 300.0), date = today.minusDays(rnd.nextLong(20, 330)),
            section = if (i % 4 == 0) "Surplus gain" else "Goods shortage",
            fields = mapOf("Worker" to worker, "Month" to "2026-${month.toString().padStart(2, '0')}"),
        )
    }

    // A few deleted rows so Recycle bin is not empty.
    val deletedSeeds = mutableMapOf<String, List<Rec>>()
    listOf("orders", "raw", "jobwork", "challans", "packing").forEach { key ->
        deletedSeeds[key] = out[key].orEmpty().take(4).map { it.copy(deleted = true) }
    }
    deletedSeeds.forEach { (k, v) -> out[k] = out[k].orEmpty() + v }

    return out
}

private fun generateDevices(): List<Rec> {
    val now = LocalDate.of(2026, 12, 9)
    return listOf(
        Rec("dev-1", "devices", "Rohit — Owner phone", "Android · This device", "Active now", "Active now", date = now,
            fields = mapOf("Device" to "Rohit — Owner phone", "Platform" to "Android", "Last active" to "Active now")),
        Rec("dev-2", "devices", "Factory PC — Office", "Windows · Desktop app", "2 hr ago", "Active", date = now.minusDays(1),
            fields = mapOf("Device" to "Factory PC — Office", "Platform" to "Windows", "Last active" to "2 hr ago")),
        Rec("dev-3", "devices", "Staff phone — Godown", "Android", "Yesterday", "Active", date = now.minusDays(2),
            fields = mapOf("Device" to "Staff phone — Godown", "Platform" to "Android", "Last active" to "Yesterday")),
        Rec("dev-4", "devices", "Old phone — Retired", "Android · Not signed in", "19 Nov 2026", "Inactive",
            fields = mapOf("Device" to "Old phone — Retired", "Platform" to "Android", "Last active" to "19 Nov 2026")),
    )
}

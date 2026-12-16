# Assumptions for Rohit to review

Rohit handed over full control of the app to build, simplify and finish. This file lists every decision taken without asking him. It is the only place these assumptions are listed. Where a decision became a rule, the rule lives in its owning file (`apps/app/spec.md`, `apps/app/design.md` or `apps/web/design.md`), and the entry below links to it.

How to read each entry:

- **Decision:** what was chosen.
- **Why:** the short reason.
- **Undo:** what changes if Rohit disagrees.

Keep one short plain-English entry per decision under the right heading, newest last. Never remove a recorded decision; if one is reversed, edit its entry to say so.

## Working method

- **Decision:** work runs across parallel build and review workers rather than one person doing everything sequentially.
  - **Why:** Rohit asked for fast parallel progress with independent checks before changes are kept.
  - **Undo:** none needed.
- **Decision:** the deferred "App simplification options" in `apps/app/backlog.md` are treated as approved, choosing the simpler option each time.
  - **Why:** Rohit asked to remove extra complexity and make the app easier to use without waiting for answers.
  - **Undo:** each individual simplification is listed separately below.
- **Decision:** when one model hits its usage limit, its unfinished work moves to the fallback model at the highest thinking level and is checked by the next review pass instead of pausing.
  - **Current status:** active under [AI models](AI-MODELS.md), where work moves to the fallback model at the highest thinking level when the primary model fails, is unavailable, or hits its usage limit; if both models fail or hit their limits, work pauses and Rohit is asked.
  - **Why:** Rohit asked for uninterrupted progress without stopping to ask about model switches.
  - **Undo:** pause work whenever a model hits its limit.

## Navigation and screens

- **Decision:** Job work opens on Sent. Received has its own link, and both open in the same desktop work tab. See [App specification](apps/app/spec.md#navigation).
  - **Why:** one workspace makes it easier to check both sides of a job.
  - **Undo:** give both registers their own sidebar entry and desktop work tab.
- **Decision:** Settings links open the full Connected devices and Recycle bin pages. See [Settings](apps/app/design.md#settings).
  - **Why:** each page keeps enough room for its list and actions.
  - **Undo:** put both lists inside Settings.
- **Decision:** save the List or Board choice separately for each focused register on the current device; a link can override it for that visit.
  - **Why:** each register opens the way staff last used it.
  - **Undo:** always open the default view unless the link specifies one.
- **Decision:** Search filter chips match the workspace names in navigation, giving **Packing**, **Challans** and **Color recipes** their own chips while **Job work** covers job-work sends and worker arrivals together (so **Challans** means only the challan register). See [Search launcher](apps/app/design.md#20-two-presentations).
  - **Why:** those three registers could not be searched before, two separate Challans chips sent staff to the wrong place, and clear workspace names fit cleanly without cutting off on phones.
  - **Undo:** remove the extra chips in `apps/app/src/main/ui/components/choice-page.tsx` and restore the old Challans and Arrivals chips.
- **Decision:** index **Open PVC tubes** and **New PVC tube** in universal search (`Ctrl/Cmd K`). See [Raw yarn, PVC cones and dyeing](apps/app/spec.md#raw-yarn-pvc-cones-and-dyeing).
  - **Why:** staff can jump straight to the PVC tube ledger from search just like other registers.
  - **Undo:** remove the PVC shortcuts from universal search.

## Forms and workflows

### Receipts and stock checks

- **Decision:** after a confirmed new receipt, remember its weight unit and place its sender first in that company's picker for the account session. See [Receipt entry](apps/app/spec.md#raw-yarn-pvc-cones-and-dyeing).
  - **Why:** repeat receipts take fewer taps while staff still confirm who sent each delivery.
  - **Undo:** start every receipt in kilograms and keep the sender picker in its usual order.
- **Decision:** **Opening stock** on Raw material opens the same receipt form with Sender, linked purchase references and the Credit-note checkbox hidden, and labels saved rows **Opening stock** across registers, search, overview, recycle bin and history. See [Raw yarn, PVC cones and dyeing](apps/app/spec.md#raw-yarn-pvc-cones-and-dyeing).
  - **Why:** staff can enter opening balances without learning a second screen or typing fake `OPENING STOCK` challans that corrupt party balances.
  - **Undo:** build a separate opening-stock form or allow purchase fields on opening entries.
- **Decision:** entering **Bags** and **Each bag weight** fills **Net weight** automatically (`bags × each-bag weight`) unless both **Gross weight** and **Tare weight** are filled. See [Raw yarn, PVC cones and dyeing](apps/app/spec.md#raw-yarn-pvc-cones-and-dyeing).
  - **Why:** merchant deliveries bill by bag count times standard bag weight, while weighed mill deliveries still need gross minus tare to win.
  - **Undo:** add a manual mode switch between direct weighing and bag-weight calculation.
- **Decision:** keep **Net** first with **Gross** and **Tare** optional on weight-entry screens, while printing `Gross Wt.`, `Tare Wt.`, `Net Wt.` left to right on challans and carton stickers. See [Raw yarn, PVC cones and dyeing](apps/app/spec.md#raw-yarn-pvc-cones-and-dyeing).
  - **Why:** daily working sheets enter a single net weight, while printed challans and stickers expect Gross, Tare and Net from left to right.
  - **Undo:** change entry screens to Gross-first or change printed forms to Net-first.
- **Decision:** calculate default tare from `(cones × per-cone weight) + cover weight` (for example `0.08 kg` per cone plus a variable carton or bag cover around `1.85 kg`), keeping manual tare entry and per-box variation without fixed carton sizes. See [Raw yarn, PVC cones and dyeing](apps/app/spec.md#raw-yarn-pvc-cones-and-dyeing) and [Packing, challans and color recipes](apps/app/spec.md#packing-challans-and-color-recipes).
  - **Why:** the shop calculates package tare line by line with this formula, and real cover weight varies with carton fill.
  - **Undo:** use only flat tare items without the per-cone plus cover formula.
- **Decision:** use separate focused pages for stock count and weight correction. Show **Count needed** when further movement is on hold and **None** when all material has been marked moved. See [Physical stock checks and retained evidence](apps/app/spec.md#physical-stock-checks-and-retained-evidence).
  - **Why:** counting the yarn and fixing the receipt are different tasks, and a held receipt can still have yarn left.
  - **Undo:** keep both actions together on the stock page and show the held balance beside its warning.
- **Decision:** **Stock by quality** opens from the Raw material header, groups remaining factory stock by denier/quality and owner with on-screen physical count inputs, and links each contributing batch straight into its per-receipt **Stock** page. See [Monthly stock check](apps/app/spec.md#monthly-stock-check).
  - **Why:** staff can compare total quality balances against physical counts without inventing an unconfirmed bulk settlement ledger yet.
  - **Undo:** add a bulk shortage/surplus settlement action on the quality-stock page once confirmed.

### Firms, trade words and numbering

- **Decision:** allow two or more active own legal firms to bill concurrently from the same premises with separate registration details and document series (`G-`, `S-`), while keeping `(JOB)` and `-RETURN` books as document types inside a firm rather than separate companies. See [Business scope and firms](apps/app/spec.md#business-scope-and-firms).
  - **Why:** the business bills under two firms at once, while splitting job or return books into separate companies fragments stock and reports.
  - **Undo:** restrict billing to one firm or treat job and return books as separate companies.
- **Decision:** keep continuous per-firm per-series numbering as the default, add an optional per-series 1 April financial-year reset (`resetOnFinancialYear`) in a **Series settings** dialog on **Challans** (never reusing an issued number within a year, even if soft-deleted), and store and print the financial year (`FY YYYY-YY`) alongside every document and box number. See [Packing, challans and color recipes](apps/app/spec.md#packing-challans-and-color-recipes).
  - **Why:** real series reset every April and can repeat across years, challan staff do not always hold Masters permission, and continuous numbering avoids duplicates unless opted into.
  - **Undo:** always reset sequences on 1 April, move the setting into Masters, or omit the financial year from printed papers.
- **Decision:** use standard professional wording across screens and printed documents (`Tare` / `Tare Wt.`, `Cones`, `Net` / `Net Wt.`, `Reconciliation`, `Color program`, and `Tube ledger`) while keeping the trade terms `Carton No.`, `Box No.`, `Bori` and `Bag`, `Sh.`, `Through`, `P/P / R.R / M.R. No.`, `PVC`, and `Denier / quality`. See [Packing, challans and color recipes](apps/app/spec.md#packing-challans-and-color-recipes).
  - **Why:** documents go to customers, transporters and mills and should read professionally, as the owner asked.
  - **Undo:** switch labels back to shop words.

### PVC tubes

- **Decision:** track PVC tubes in their own separate stocked consumable ledger (supplier, tube size such as `57x170`, pieces per bag such as `350`, per-piece weight, outward/inward challans, configurable 2%–3% outward loss allowance, yearly opening balance, and `RETURN PVC` returns) completely outside yarn stock weights. See [Raw yarn, PVC cones and dyeing](apps/app/spec.md#raw-yarn-pvc-cones-and-dyeing).
  - **Why:** the shop keeps a dedicated PVC tube ledger workbook per tube supplier, which yarn tare masters alone cannot replace.
  - **Undo:** treat PVC tubes only as non-stock tare items.
- **Decision:** count returned used tubes in the PVC-tube balance (`opening + in + returned − (out − allowance)`) rather than as a separate memo count. See [Raw yarn, PVC cones and dyeing](apps/app/spec.md#raw-yarn-pvc-cones-and-dyeing).
  - **Why:** returned tubes can be issued again, so leaving them out would overstate loss.
  - **Undo:** show returned tubes as a memo count only and exclude them from the balance.
- **Decision:** calculate PVC per-tube weight as inward kg divided by inward pieces rather than a typed master number, and save each outward row's loss-allowance percentage on that row so later percentage changes or row corrections never rewrite historical allowances. See [Raw yarn, PVC cones and dyeing](apps/app/spec.md#raw-yarn-pvc-cones-and-dyeing).
  - **Why:** the workbook derives per-piece weight from the supplier bill, and changing an allowance later must not alter past months.
  - **Undo:** type a fixed per-tube weight on the item and recalculate saved outward rows whenever the percentage changes.
- **Decision:** let staff correct a saved PVC movement in place (date, challan, bags, pieces, weight) from the supplier ledger, keeping the same row. See [Raw yarn, PVC cones and dyeing](apps/app/spec.md#raw-yarn-pvc-cones-and-dyeing).
  - **Why:** paper workbooks are corrected in place, and a wrong weight would otherwise sit in the balance permanently.
  - **Undo:** make PVC movement rows read-only after saving.
- **Decision:** treat tube sizes that differ only in spaces or capital letters (`57 X 170`, `57X170`) as the same size, shown as `57x170`. See [Raw yarn, PVC cones and dyeing](apps/app/spec.md#raw-yarn-pvc-cones-and-dyeing).
  - **Why:** a supplier has one tube of a size, and a second spelling would split its tube ledger balance.
  - **Undo:** keep exact typed spellings and allow separate rows per spelling.

### Job work, balances and reconciliation

- **Decision:** keep the first received portion inline on phone and wide layouts, and place extra portions inside an optional section (edited in a bottom sheet on phone). See [Job work](apps/app/design.md#job-work-send-receive-and-pending-stock).
  - **Why:** staff can enter a normal single-portion return straight away without opening a popup.
  - **Undo:** edit the first phone portion inside a bottom sheet.
- **Decision:** place send tare, soft cones and planned colors in separate collapsible rows, and group responsibility actions under **Close or report missing** on send details.
  - **Why:** staff can find extra fields or responsibility actions by name without scanning past them on every send.
  - **Undo:** show the full send form expanded and put responsibility actions back in separate places.
- **Decision:** keep **Receive yarn** as the main action for both open and closed sends, preselecting recovered yarn on closed sends.
  - **Why:** one familiar button leads to the right return form either way.
  - **Undo:** show a separate **Record recovered yarn** button on closed sends.
- **Decision:** hide next-step badges for unfinished allocation, redye and onward movement while keeping the recorded **Recovered yarn** fact visible in arrival details.
  - **Why:** staff only see actions that actually work today.
  - **Undo:** show the next-step badges once those follow-up actions are built.
- **Decision:** keep a job send's planned cone and color rows working with counts and color only, and add optional `plannedKg`, delivery party and broker fields on those rows to feed the **Color program** (`planned kg − delivered kg = pending kg`), leaving count-only sends untouched. See [Worker-return balances](apps/app/spec.md#worker-return-balances).
  - **Why:** the Color program plans kilograms per shade, buyer and dyer without inventing kg from cone counts or requiring a second form after sending.
  - **Undo:** remove Color program fields from send shade rows or make Color program a separate entry step.
- **Decision:** add optional `allowanceKg` (deliberate extra yarn such as 20 kg sent with a lot) on job sends and a worker quality-wise running ledger (`Opening + Out − Returned = Closing`, showing negative over-returns visually with editable per-worker+quality openings defaulting to `0 kg`) alongside the zero-floored send pending balance. See [Worker-return balances](apps/app/spec.md#worker-return-balances).
  - **Why:** real sends deliberately include extra yarn expected back, and dyers track quality-wise opening, out and closing balances on their own challans.
  - **Undo:** track all differences only at the send level with no allowance or worker quality ledger.
- **Decision:** capture optional worker challan and invoice numbers on arrivals, and record excess returned yarn as quantity-only **Gain yarn (kg)** (up to the portion's net kg, with no money rates) so monthly **Reconciliation** balances each dyer quality using `Closing = Opening + Out + Gain yarn + Surplus settled − Returned − Shortage settled` without making send pending negative or editing sent weights. See [Worker-return balances](apps/app/spec.md#worker-return-balances).
  - **Why:** dyers absorb moisture or oil during dyeing and list Gain yarn separately from shrinking qualities, while physical send weights and godown stock stay truthful.
  - **Undo:** leave `gainKg` unused or adjust whether Gain yarn adds to or subtracts from dyer closing.
- **Decision:** record monthly worker shortage and surplus settlements per worker, calendar month (`YYYY-MM`), yarn quality and optional shade under `job_work.settle` with an append-only audit log and explicit reversal (requiring a note), instead of editing past send weights or adding fake return entries. See [Worker-return balances](apps/app/spec.md#worker-return-balances) and [Physical stock checks and retained evidence](apps/app/spec.md#physical-stock-checks-and-retained-evidence).
  - **Why:** monthly shortage write-offs need clear accountability and safe reversal without altering physical challan history.
  - **Undo:** reverse recorded monthly settlements from the **Reconciliation** audit section; underlying sends and returns stay untouched.
- **Decision:** include quantity-only comparison inputs on the monthly **Reconciliation** page (`/job-work/reconciliation`) for the dyer's report reference, invoice numbers, optional oil/chemical kg and reported weights (computing `dyer minus ours` differences live), plus the A4 reconciliation report and CSV download (`job-work-reconciliation-…`) without rates or rupees. See [Worker-return balances](apps/app/spec.md#worker-return-balances).
  - **Why:** comparing our challans and returns directly against the dyer's monthly report catches weight mismatches quickly while keeping pricing out of scope.
  - **Undo:** adjust the comparison table or A4 report once rates or extra columns are wanted.
- **Decision:** make routine per-return QC optional on worker arrivals (defaulting to `Not recorded` inside a collapsible row) so normal returns can move to packing and dispatch, while keeping the full `Good` / `Failed` / `Still failed` redye workflow whenever QC failure is recorded. See [Worker-return balances](apps/app/spec.md#worker-return-balances) and [QC-failed yarn and redyeing](apps/app/spec.md#qc-failed-yarn-and-redyeing).
  - **Why:** daily dyer return sheets do not record Good/Failed on every arrival, so forcing QC every time would create fake defaults.
  - **Undo:** require explicit `Good` or `Failed` QC sign-off before returned stock can be packed or dispatched.

### Packing, challans and printing

- **Decision:** packing moves measured net weight from one factory stock source into numbered boxes and keeps rejects separate, with an optional `Grade` (`A`, `B`, `C`, `PDI`, blank by default) and optional free-text `Lot No.` (blank by default, never auto-numbered, never a stock key). See [Packing, challans and color recipes](apps/app/spec.md#packing-challans-and-color-recipes).
  - **Why:** each box keeps its real owner and source without inventing weight differences, while matching real grade labels and optional lot numbers.
  - **Undo:** support multiple sources per packing entry, drop Grade, or require lot numbers.
- **Decision:** delivery challans move linked stock while the other challan types act as supporting documents.
  - **Why:** Job work already records worker stock movements.
  - **Undo:** link supporting challan types to their own stock movements when agreed.
- **Decision:** adopt the C5 "Reference classic" two-up A5 landscape challan (`Original`/`Duplicate`, plus optional `Triplicate`) with real transport and reference fields (`Broker`, `Through`, `P/P / R.R / M.R. No.`, `L.R. No.`, `Vehicle`, `Driver`, `E-way bill`, `Consignee / Delivery At`, `Buyer's Order No.`, optional Tally `Invoice No.`, QR code), the S6 plain heavy-frame six-up A4 carton sticker with the exact `Please do not mix this lot no. with any other lot no.` line, the R3 `Date- and party-wise sales challan report` as the primary dispatch record (no separate packing-list or dispatch-list documents), and a per-party `printNameOnDocument` flag (`NAME JAYGA / NAME NAHI JAYGA`, default on). See [Packing, challans and color recipes](apps/app/spec.md#packing-challans-and-color-recipes).
  - **Why:** C5, S6 and R3 match the shop's physical paperwork, transport pads and internal dispatch register without inventing unfamiliar forms.
  - **Undo:** choose a different print layout or add separate packing-list and dispatch-list documents.
- **Decision:** give each challan row two print buttons: **Print** (Original and Duplicate on one A5 sheet) and **Print 3 copies** (adds a Triplicate on a second sheet). See [Packing, challans and color recipes](apps/app/spec.md#packing-challans-and-color-recipes).
  - **Why:** the usual two copies take one tap while the occasional third copy needs no extra settings popup.
  - **Undo:** print three copies by default or ask for a copy count every time.
- **Decision:** store an optional customer (`customerId`) on packing entries so **Stickers** defaults **Party on stickers** to that customer (falling back to the session's last picked party, or leaving the line blank if cleared or flagged "name will not go"). Reject boxes never get a sticker.
  - **Why:** buyer-specific runs print labels immediately without re-picking, while general stock runs keep quick session memory.
  - **Undo:** remove customer from packing entries and ask for the party every time.
- **Decision:** group challan transport and reference fields inside one collapsible **Transport and references** section (open automatically when editing a challan that already has them), and connect saved challans to the shared link and QR viewer (`shared_document_links` and `apps/docs`). See [Packing, challans and color recipes](apps/app/spec.md#packing-challans-and-color-recipes) and [Shared documents](apps/app/spec.md#shared-documents).
  - **Why:** keeps quick dispatch entry uncluttered while storing every printed field and letting QR codes open the exact two-up A5 challan.
  - **Undo:** show all transport fields expanded all the time or turn off operation-challan share links.
- **Decision:** paper prints the plain box number (`1596`, not `BOX-1596`), counts rows sent by weight using their bag count in `Total Box`, always prints write-in lines for `Through`, `P/P / R.R / M.R. No.`, `L.R. No.` and `Vehicle` even when empty, and prints the firm's own Masters terms in place of the two default lines when set.
  - **Why:** cartons, pads and transporters use plain running numbers and often fill those four transport lines by pen.
  - **Undo:** print the `BOX-` prefix, count only boxes, or hide empty transport lines.
- **Decision:** the sales challan report covers delivery challans matching the Challans search and dates and always prints party names.
  - **Why:** it is an internal register; the "name will not go" setting is only for documents leaving the business.
  - **Undo:** hide flagged party names on the report too or add a separate party filter.

### Masters and color recipes

- **Decision:** Masters edit forms keep **Save changes** enabled all the time, like every other form, showing field errors if something is wrong instead of greying the button out. See [Masters and change history](apps/app/spec.md#masters-and-change-history).
  - **Why:** a greyed-out button looked like missing permission, and every other form stays clickable.
  - **Undo:** disable **Save changes** again until a field changes.
- **Decision:** extend **Denier / quality** with optional structured fields (`family`, `denierOrCount`, `ply` like `2/40`, `qualityName`, `hsnCode`, `tubeColor` nose ring colour and search aliases) while keeping one fused display/print name (`300 LICHI`, `2/40 SPUN`), auto-building the name until hand-edited, and blocking canonical spelling duplicates (`2-40 spun` = `2/40 SPUN`, `40s` = `40/1`, `300D` = `300`). See [Masters management](apps/app/spec.md#masters-management).
  - **Why:** challans and stickers print one fused name while invoicing, search and shed work need HSN, ply and tube colours without duplicate spellings splitting records.
  - **Undo:** keep qualities as a single plain name string only.
- **Decision:** support all three real shade systems (`RAJ card`, `block code`, plain/lab-dip names), store `code` and `name` separately while displaying and searching them together (`1152 COFFEE`, `OFF WHITE -8012`), auto-suggest `shadeSystem` and RAJ `depth` (`LL`/`L`/base/`D`/`DD`) with manual override, add `isDark`, optional `defaultQualityId` and Hindi/spelling aliases (`लाल`, `MEHNDI`/`MEHANDI`), and clear inactive transporter-only or tube-only fields on save. See [Masters management](apps/app/spec.md#masters-management).
  - **Why:** real records use all three systems and dyers reconcile using `code + name`, while inactive role fields should not linger in history or search.
  - **Undo:** keep shades as one free-text string with `isDark` only, or keep hidden fields across saves.
- **Decision:** save recipes and bath settings directly in the shared Color book, starting with **Denier / quality** picked from the quality list (saved by name in `yarnName`, keeping older free-text names selectable; picking a Color book shade fills its default quality or last recipe's quality), then **Shade**. See [Packing, challans and color recipes](apps/app/spec.md#packing-challans-and-color-recipes).
  - **Why:** Masters, Job work and Color recipes share one recipe book, and real dye cards are headed by quality first.
  - **Undo:** store quality IDs instead of names or separate recipe fields from the Color book.
- **Decision:** keep canonical storage in `gramsPerKg` while opening recipe doses in **% on weight** with three decimals (`0.500%`), offering a remembered **% on weight / g per kg** switch per device, reading card input `0.000.500` as `0.500%`, and keeping the Color book form in Masters on **% on weight**. See [Packing, challans and color recipes](apps/app/spec.md#packing-challans-and-color-recipes).
  - **Why:** physical dye cards write three-decimal percent on weight, while a remembered switch helps staff who think in grams per kg.
  - **Undo:** default to `g per kg` or remove the unit switch.
- **Decision:** keep **Lab-dip reference** on a recipe as optional free text (such as `115/10`).
  - **Why:** the card line `115/10 Mint.` may mean 115 °C for 10 minutes or a lab-dip code, and Time and Temperature still hold bath settings separately.
  - **Undo:** rename the field or move its values into Temperature and Time.
- **Decision:** build the 186 dyes from the August 2022 Colourtex disperse-dye price list (code, name, strength and form, but no prices) into the app with automatic shop short-name matching (ignoring dots, spaces, leading zeros and brand/strength words, expanding `Y`, `N`, `T`, `VOILET`, `GODEN`, `GRAY`, mapping `YELLOW 2RFL` to `CORALENE YELLOW BROWN 2RFL`, offering both `RED 2BN 150%` and `DARK RED 2B` for `RED 2B`, and never guessing ambiguous names like `RED2BX`). A dye defaults to powder unless named liquid or grains. See [Dye suggestions for recipes](apps/app/spec.md#dye-suggestions-for-recipes).
  - **Why:** the shop writes about 30 dyes in 33 different ways, and matching rules cover most of them without staff maintaining an alias table.
  - **Undo:** add a staff-editable dye alias list in Masters.

## Design and look

- **Decision:** the Receive from job worker form keeps four clearly named optional rows (**Gross and tare**, **Original sends and yarn**, **Extra portions and combined weight**, and **Challan and notes**) instead of six rows all starting with `Add details`. See [Job work](apps/app/design.md#job-work-send-receive-and-pending-stock).
  - **Why:** six identical prefixes hid the fields staff usually want, and each name now says what it opens.
  - **Undo:** restore the six separate rows and their `Add details:` prefix.
  - **Changed by Rohit:** he chose to split **Original sends and yarn** into **Yarn details** and **More sends and recovery**, under a **This arrival** heading for the arrival rows; the current rule is in [Job work](apps/app/design.md#job-work-send-receive-and-pending-stock).
- **Decision:** every weight field names the measurement in its label (`Net weight`, `Gross weight`, `Tare weight`) and shows its unit inside the box. See [Weight scan](apps/app/design.md#weight-scan).
  - **Why:** different forms placed the unit in different places, making the same weight box look inconsistent.
  - **Undo:** move units back into field labels such as `Gross (kg)`.
- **Decision:** on phone, a row sheet holds the **Scan weight** pill's gap until the tap leaving the weight field has landed, so tapping the sheet's Tick right after typing a weight never misses. See [Weight scan](apps/app/design.md#weight-scan).
  - **Why:** the sheet used to drop as the keyboard closed, moving the Tick away under the finger.
  - **Undo:** collapse the gap immediately on blur in `apps/app/src/main/ui/components/weight-input.tsx`.
- **Decision:** phone popups put their actions in a top bar (X on the left, title in the middle, Tick on the right) instead of a bottom footer, keeping the responsive bottom footer only for delete and other field-free confirmations. See [Shared components](apps/app/design.md#30-shared-components).
  - **Why:** Rohit confirmed the top-bar pattern; only the confirmation-dialog exception is an assumption.
  - **Undo:** move confirmation dialogs to the top bar too.
- **Decision:** the phone **Filter and sort** sheet closes with the top-bar X (**Close**) and keeps only **Clear filters** at the bottom, removing the bottom **Done** button; X reads **Close** when nothing is discarded and **Cancel** when a draft is discarded. See [Shared components](apps/app/design.md#30-shared-components).
  - **Why:** filters apply live as staff tap them, so Done duplicated X and left an unnecessary footer.
  - **Undo:** restore a bottom Done button under phone filter fields.
- **Decision:** signing in another device uses the same phone top bar (**Close** or Back chevron on the left, **Approve device** Tick on the right) instead of a full-width bottom button. See [Shared components](apps/app/design.md#30-shared-components).
  - **Why:** typing a login code opened the keyboard right over the old bottom button.
  - **Undo:** put **Approve device** back beneath the phone code field.
- **Decision:** every register summary strip (including Raw material) shows the exact same layout and weight precision on phone and PC: label above figure, unit on the figure line, and tile notes (such as `1 cancelled`) under their own tile. See [Register chrome](apps/app/design.md#register-chrome) and [Raw material and receipt form](apps/app/design.md#raw-material-and-receipt-form).
  - **Why:** phone used to flip labels below figures and round weights differently from PC, so the two screens never matched.
  - **Undo:** return phone strips to compact rounded figures with labels underneath.
- **Decision:** sign-in, downloads and scan approval show the building app mark beside the business name instead of the letter K tile. See [Sign-in and downloads](apps/app/design.md#sign-in-and-downloads).
  - **Why:** the signed-in app sidebar already uses the building mark, so signed-out screens now match.
  - **Undo:** restore the K tile on signed-out headers.
- **Decision:** the downloads page lists only platforms that have a published installer, and replaces the cards with a **Check again** notice when release info cannot load. See [Sign-in and downloads](apps/app/design.md#sign-in-and-downloads).
  - **Why:** empty platform cards with no download button looked broken.
  - **Undo:** show every platform with an Unavailable button when missing.
- **Decision:** unify raw-material receipt wording everywhere: Overview and Raw material both start with **New receipt**, the form saves with **Save receipt**, and Overview captions its summary strip **Raw material receipts**. See [Home](apps/app/design.md#home) and [Raw material and receipt form](apps/app/design.md#raw-material-and-receipt-form).
  - **Why:** the same form had four different button labels (`Receive raw yarn`, `New entry`, `New receipt`, `Add entry`).
  - **Undo:** restore the older mixed button labels and uncaptioned Overview strip.
- **Decision:** the receipt stock page shows the separate paper balance, last check and difference only after a physical check exists or the paper balance differs from **Left here**. See [Receipt stock checks and corrections](apps/app/design.md#receipt-stock-checks-and-corrections).
  - **Why:** before any count, the extra card simply repeated the **Left here** number twice.
  - **Undo:** always show the paper balance card under the stock actions.
- **Decision:** printed documents use black ink rules and bold text with no background fills, so the C5 challan's column header prints as bold text over a heavy rule. See [Packing, Challans and Color recipes](apps/app/design.md#packing-challans-and-color-recipes).
  - **Why:** desktop printing omits background fills by default, which would turn white-on-black headers invisible.
  - **Undo:** enable background printing on every shell and restore the solid black header band.
- **Decision:** Job work, Masters and phone board column tabs all share one wrapping outlined-chip style (`.section-chips`), keeping sliding segmented controls for short switches such as List/Board and `kg`/`g`. See [Focus, keyboard and motion](apps/app/design.md#32-focus-keyboard-and-motion).
  - **Why:** the three screens used three different switchers, and wrapping chips keep every tab visible on narrow phones without cutting labels off.
  - **Undo:** restore the segmented control on Job work or horizontal scrolling on narrow strips.
- **Decision:** phone registers show their section heading and record count above the toolbar just like PC, and Masters uses the same phone **Filter and sort** sheet as every other register. See [Register chrome](apps/app/design.md#register-chrome).
  - **Why:** every register opens with the same layout and controls on both phone and PC.
  - **Undo:** hide phone register headings or place a separate sort picker under Masters search.
- **Decision:** in-card and record-row shortcuts (such as **View arrivals**, **Set opening weight** and phone card pills) use soft tinted `secondary` buttons, while toolbar, filter, dialog and standalone secondary buttons use `outline`. See [Shared components](apps/app/design.md#30-shared-components).
  - **Why:** one consistent rule stops tinted and outlined secondary buttons appearing side by side for the same role.
  - **Undo:** switch in-card shortcuts in `apps/app/src/main/ui/components/job-work-details.tsx` back to `outline`.
- **Decision:** wide entry forms (`width="form"`) align to the left page gutter instead of centering, Orders shows party name first with order number and dates on the second line across every view, and clicking anywhere on a wide table row opens its details. See [Density and type](apps/app/design.md#22-density-and-type) and [Orders and order form](apps/app/design.md#orders-and-order-form).
  - **Why:** page titles stop jumping sideways between registers and forms, Orders matches Home and Job work, and wide rows open as easily as phone cards.
  - **Undo:** re-center `.page-layout[data-width="form"]` in `apps/app/src/main/ui/components/shell.css`, move `ORD-N` back to the Orders title, or remove row click handling in `apps/app/src/main/ui/components/register-card.tsx`.

## Data, server and performance

- **Decision:** give Packing and Challans their own separate work permissions, and use **Manage masters** for recipe edits.
  - **Why:** Rohit can assign staff only the exact work they handle.
  - **Undo:** move those actions to different permissions.
- **Decision:** log active staff-code reveals as one non-secret `staff.codes.reveal` event per staff member only when active codes are actually shown, and log `owner.enrollment.issue` and `owner.otp.issue` with only the request ID (never OTP values).
  - **Why:** the active-code screen refreshes every 15 seconds while open, so logging empty polls would waste free-tier database writes, and storing only IDs guarantees codes never enter audit logs.
  - **Undo:** log empty polls or add extra audit columns in a migration.
- **Decision:** require **Manage receipts** write authority inside the transaction for expired-intent `not_saved` checks on `GET /api/raw-material/operations/:id?createdAt=...`, while keeping query-free committed receipt lookups open to **View stock**.
  - **Why:** only accounts that can create raw receipts should hold write locks against an in-flight create, while stock viewers keep read access to committed receipts.
  - **Undo:** let `stock.view` run the locked `not_saved` check or restrict all operation lookups to `receipts.manage`.
- **Decision:** on Android, keep the app window edge to edge under the soft keyboard: `windowSoftInputMode="adjustResize"` in `apps/android/android/app/src/main/AndroidManifest.xml` (so Android dispatches the keyboard insets on every supported API level), `WindowCompat.setDecorFitsSystemWindows(window, false)` and `KeyboardInsetsPlugin.kt` reporting the keyboard inset and safe areas to the page, and `SystemBars` with `insetsHandling: "disable"` in `apps/android/capacitor.config.ts`; the web app sets `interactive-widget=resizes-content` in its viewport meta tag ([spec.md](apps/app/spec.md) Section 5.1). The unused Capacitor status-bar plugin stays out. See [Soft keyboard](apps/app/design.md#soft-keyboard). Physical Android API 24 to 36 verification stays pending until tested on devices.
  - **Why:** one shared keyboard measurement in every shell keeps sheets lifting only the minimum, the save bar pinned above the keyboard and the **Scan weight** action reachable, and the app controls status-bar colours itself.
  - **Undo:** drop the `SystemBars` `insetsHandling` setting and remove `KeyboardInsetsPlugin.kt`, so Capacitor's SystemBars pads the window and the WebView resizes for the keyboard again (the web `visualViewport` path stays).
- **Decision:** Home loads the process overview in one permission-checked server request with company-wide raw-material totals, full lane counts and up to 20 active records per permitted lane, then loads 50-record pages on demand (`maxPages: 5`).
  - **Why:** one request fills Board and List right away without over-fetching full registers or hiding summary totals.
  - **Undo:** fetch each overview lane separately on mount or flatten all four sources into one date-sorted feed.
- **Decision:** register search also matches the displayed status and date words (`in progress`, `partly matched`, `awaiting qc`, `5 Jan`) in Orders and Received, matching Home.
  - **Why:** searching the same words in Home and in the register it opens should find the same records.
  - **Undo:** remove status and date terms from `apps/app/src/server/modules/orders.ts`, `apps/app/src/server/modules/worker-arrival-data.ts` and their demo routes.
- **Decision:** in the local sample demo, **Sign out** ends the sample session and the sign-in screen shows a demo-only **Open the sample workspace** button to start a fresh one.
  - **Why:** the demo has no real accounts or OTP codes, so without that button signing out would strand the user until cookies were cleared.
  - **Undo:** remove the button from `apps/app/src/main/ui/pages/auth.tsx` and `/api/auth/demo/session` from `apps/app/scripts/demo/api.ts`.
- **Decision:** job-send, worker-arrival and matching forms load `GET /api/job-work/stock`, pending send lists and Masters pickers lazily when a form opens instead of during initial register browsing.
  - **Why:** browsing a register stays fast and avoids loading stock and picker lists staff did not open.
  - **Undo:** prefetch send stock and master pickers when the register mounts.
- **Decision:** Job work **Received** shows a three-figure **Received summary** strip matching **Sent** (received net kg, number of arrivals, and how many still need matching) from full-dataset server figures, keeping its zeros when empty. See [App UI](apps/app/spec.md#10-app-ui).
  - **Why:** switching between Sent and Received keeps the same page layout, and an empty tab looks consistent with Packing.
  - **Undo:** hide the strip until an arrival exists and remove `summary` from `GET /api/job-work/arrivals`.

## Website

- **Decision:** the public yarn range lists only the seven qualities the business actually trades: `300 LICHI`, `300 CATONIC` and `255 NEPS` (DTY), `2/40`, `40/1` and `3/20` (Spun polyester), and Jari covering 75, 100 and 150 denier on one page. Unconfirmed cotton lines, Ne count ranges, "D" suffixes, MOQ, packing, export claims and fabric-use lists are removed; each quality states only its denier or count, yarn, ply where applicable and form. See [Website reference](apps/web/APP.md).
  - **Why:** the site should reflect the exact qualities on the shop's own weighment sheets, recipe cards and jari list without publishing unconfirmed claims.
  - **Undo:** edit `packages/shared/src/products.ts` (and `apps/web/src/content/product-images.ts` if adding a new photo).
- **Decision:** the Jari page omits the dyed-shade band and shade-card prompt, keeping those on the DTY and Spun polyester pages only.
  - **Why:** jari comes in gold and silver rather than custom-dyed shades from the shade card.
  - **Undo:** remove the `dyeable` check in `apps/web/src/app/(main)/products/[slug]/page.tsx`.
- **Decision:** the public website uses the recommended Ink blue brand (deep ink type, one strong blue action colour, pale blue paper), the Open K wordmark, Manrope for headings and body, and the K-on-ink browser tab icon. See [Website design](apps/web/design.md).
  - **Why:** Rohit asked for the recommended brand direction to be applied without waiting, and all brand tokens sit in one preset block.
  - **Undo:** change the preset in `apps/web/src/app/brand.css`, the wordmark outlines and `apps/web/src/app/icon.svg`.

## Not done because it needs Rohit or real devices

- **Live TiDB setup and private secrets:** create the TiDB Cloud Starter Free databases (`kataria_syntex` and `kataria_syntex_dev`), add GitHub/Worker secrets and variables (`TIDB_DATABASE_URL`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`, `TELEGRAM_ADMIN_ID`, `TELEGRAM_GROUP_ID`, `TOTP_ENCRYPTION_KEY`, `APP_URL`, `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `STATUS_PROBE_TOKEN`, Android release keystore secrets), check existing R2 free-tier usage, and authorize the first live migration and deployment ([DEPLOY.md](DEPLOY.md)).
- **Website Turnstile keys:** create the Cloudflare Turnstile widget and store `TURNSTILE_SITE_KEY` (GitHub variable) and `TURNSTILE_SECRET_KEY` (Worker secret) so live website inquiries are accepted ([DEPLOY.md](DEPLOY.md#website-inquiry-security)).
- **Android keyboard on a real phone:** check the edge-to-edge APK keyboard flow (`adjustResize`, `SystemBars` `insetsHandling: "disable"` and `KeyboardInsetsPlugin.kt`) on Android API 24 to 29, 30 to 34 and 35 to 36, and the phone feel of minimal-lift sheets, the in-card **Scan weight** strip and the pinned save bar above the keyboard. `user-verified pending`.
- **Camera weight scan on real factory scales:** test reading accuracy, lock speed and glare handling on the shop's green and red LED scales using Android phones and any office webcam in normal and bright light. `user-verified pending`.
- **Physical printing and label fit:** print and check real paper proofs from desktop and Android for the two-up A5 landscape delivery challan (including 3-copy Triplicate and continuation pages), six-up A4 carton stickers on real label stock, A5 job-work challans, the A4 sales challan report and the A4 reconciliation report. `user-verified pending`.
- **QR code scanning on real phones:** test scanning printed challan QR codes (opening `docs.katariasyntex.workers.dev`) and device sign-in QR codes with real phone cameras. `user-verified pending`.
- **App installation, updates and motion on real devices:** install the signed Android APK and packaged desktop builds, and verify Android permissions setup, in-place updates, sliding phone drawer motion, touch scrolling and persistent sign-in across app and device restarts. `user-verified pending`.
- **Unconfirmed website facts and product photos:** confirm whether to name the RAJ shade card publicly, confirm the seven qualities and partner dyeing / lab-dip copy, supply any confirmed packing, MOQ, count-range, fabric-use, market/export, testimonial or social-link details, check physical shade-card colour names, and replace the three shared yarn photos with per-product photos ([backlog.md](apps/app/backlog.md#website-redesign-backlog)).

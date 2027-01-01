**Design comparison index**

**Scope**

- Scratch galleries, separate from product templates and live UI.
- Never source UI values, layout, business facts or code from these files.
- Pending decisions live only in [backlog.md](../apps/app/backlog.md).
- Public-website brand rules belong to [website design](../apps/web/design.md); internal business-app UI and brand rules belong to [app design](../apps/app/design.md), and the business contract to [spec.md](../apps/app/spec.md).
- Product print requirements: [spec.md](../apps/app/spec.md#printing) Part 1 Printing and Challans.

**Files**

| Gallery        | File                                                       | Contents                                                                                                                                                                                                                                                                                                             |
| -------------- | ---------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Yarn cones     | [yarn-cone-compare.html](yarn-cone-compare.html)           | Canvas winding selected. Tune fullness, thread density and thread thickness at large and small sizes.                                                                                                                                                                                                                |
| App logo | [app-logo-compare.html](app-logo-compare.html) | Ten wordmarks for `threads`, each with and without its thread, and ten stitched app icons, with color, icon and background switches |
| App logo, joined letters | [app-logo-mix.html](app-logo-mix.html) | A joined blue `threads` wordmark with its thread and the stitched app icon, at real sizes |
| App logo, separate letters | [app-logo-separate.html](app-logo-separate.html) | Four blue `threads` wordmarks with letters that do not touch: woven, twisted yarn, wound and loose ends (chosen), each with a stitched app icon |
| Brand identity | [brand-identity-compare.html](brand-identity-compare.html) | One self-contained brand studio: 15 directions across Trade, Editorial, Heritage and Contemporary with category filters, 14 logo styles (mixed-case, bespoke cuts, serifs and tracked caps), 16 font pairings from 14 embedded OFL fonts, cards, website layouts, 1-colour print proofs, stationery and a live mixer |
| Challan        | [challan-styles-compare.html](challan-styles-compare.html) | Six A5 landscape layouts, C1–C6; includes Reference classic and Refined classic based on the supplied challan PDF                                                                                                                                                                                                    |
| Carton sticker | [sticker-styles-compare.html](sticker-styles-compare.html) | Six label layouts, S1–S6; includes Black header and Heavy frame; six labels on A4                                                                                                                                                                                                                                    |
| Sales report   | [report-styles-compare.html](report-styles-compare.html)   | Four A4 layouts, R1–R4: Ledger, Editorial, Grouped register and Daybook; portrait and landscape                                                                                                                                                                                                                      |

- Open gallery files directly in a browser.
- A gallery's samples do not approve its geometry, labels or data fields for production.
- Physical printing and label-stock alignment remain user-verified pending.
- The brand studio is the single viewing file. Fonts, images, logos and licences are embedded, so it opens offline after copying that HTML alone. [Source asset notes](brand-assets/README.md) document the editable source files. Viewer selections are drafts; they do not approve or publish a brand.

## Astra print comparisons

| Gallery                                           | Paper and layouts                                                   |
| ------------------------------------------------- | ------------------------------------------------------------------- |
| [Astra challans](astra-challan-compare.html)      | A5 landscape dispatch documents with the 16-carton reference sample |
| [Astra carton labels](astra-sticker-compare.html) | Black-header and framed labels, six per A4 sheet                    |
| [Astra sales reports](astra-report-compare.html)  | A4 sales statements in landscape or portrait                        |

**Reviewing print designs**

- Each print gallery is self-contained, including its font; it works offline and links to the other two categories.
- All options appear together. Inspect opens the full document; labels also show their A4 sheet. Escape returns to the comparison.
- The viewing canvas has light/dark modes. Printed output uses black and white. C5/C6 have black table headers; S5 has a black identification band with white type, while S6 uses a heavy unfilled frame. Solid black areas request exact print colours so their white text stays legible.
- Print/PDF outputs only the chosen design at its stated paper size. Use 100% / Actual size, disable browser headers/footers and select the matching paper in the print dialog. Background graphics can stay off.
- The sample selector includes long names and 35 cartons to review wrapping and continuation pages. Challans also offer `Your PDF · 16 cartons`, transcribed from the supplied `sre-1-4.pdf`: challan 1, dated 1 April 2026. The original challan gallery opens with 11 cartons. The Astra challan gallery opens with the 16-carton reference. Each sample's net weights, page totals and grand totals are calculated from its rows in integer grams. These are review records, not verified live stock.
- C5 retains the reference's serif company name, vertical column rules and Less/Nett wording. C6 keeps the form structure with horizontal row rules, aligned weights and Tare/Net wording. Both identify all-page challan totals separately from page quantities and repeat the document identity on continuation pages. The source PDF is not packaged in the gallery.
- Label dimensions and the six-up arrangement are proposals, not an approved stock specification. The detail view lists the exact margins and gaps for a physical alignment check.
- Marking a preference saves a local draft for up to 30 days where browser storage is available. It does not approve a direction or change the app; pending owner decisions remain in the backlog.

**Applying an owner pick**

- Implement the chosen presentation in the matching shared product template.
- Preserve approved data and print requirements from the spec.
- Verify exact page sizes, clipping, multi-page output and physical-sheet alignment.
- Remove the resolved backlog decision and comparison index entry.
- Delete comparison files only within the authority in [AGENTS.md](../AGENTS.md) Section 4.1.

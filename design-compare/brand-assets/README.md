# Brand studio source assets

Open [the complete brand studio](../brand-identity-compare.html). That single HTML
embeds every font, image, logo and font licence required for viewing. It can be
copied elsewhere and opened offline without this directory. The earlier separate
logo viewer has been consolidated into it.

This directory keeps editable lettering and original font files; it is not a
second viewing workflow. The owning brief is [website design](../../apps/web/design.md).
Pending owner decisions belong to the backlog. No study is approved by a viewer
control, copied selection or exported draft.

## Lettering sources

Each full name and short form reference the same actual vector K and S. The studio
shares glyph definitions, and standalone SVGs include their required definitions.
Lettering exports have no font dependency.

- Geometric custom-detail studies (`open-k`, `lifted-k`, `split-s`): outlined Manrope at weight 750 with the indicated K or S change.
- Humanist and classic serif studies (`humanist`, `serif`): IBM Plex Sans at weight 650; Source Serif 4 at weight 650 and optical size 32.
- Uppercase foundry studies (`jakarta`, `sora`, `archivo`, `lora`): Plus Jakarta Sans, Sora, Archivo and Lora at weight 650, with optical size 32 where supported.
- Mixed-case and tracked display studies (`bricolage`, `fraunces`, `space-grotesk`, `geist`, `instrument`):
  - `bricolage`: mixed-case `Kataria Syntex`, Bricolage Grotesque (`wght=700`, `opsz=48`, `wdth=100`, tight display tracking).
  - `fraunces`: mixed-case `Kataria Syntex`, Fraunces (`wght=650`, `opsz=72`, `SOFT=50`, `WONK=0`, editorial spacing).
  - `space-grotesk`: uppercase `KATARIA SYNTEX`, Space Grotesk (`wght=700`, tight tracking).
  - `geist`: mixed-case `Kataria Syntex`, Geist (`wght=650`, tight studio tracking).
  - `instrument`: uppercase `KATARIA SYNTEX`, Instrument Sans (`wght=600`, `wdth=100`, wide architectural tracking).

| Lettering     | Full name                              | Short form                 |
| ------------- | -------------------------------------- | -------------------------- |
| Open K        | [Wordmark](open-k-wordmark.svg)        | [KS](open-k-ks.svg)        |
| Lifted K      | [Wordmark](lifted-k-wordmark.svg)      | [KS](lifted-k-ks.svg)      |
| Split S       | [Wordmark](split-s-wordmark.svg)       | [KS](split-s-ks.svg)       |
| Humanist      | [Wordmark](humanist-wordmark.svg)      | [KS](humanist-ks.svg)      |
| Serif         | [Wordmark](serif-wordmark.svg)         | [KS](serif-ks.svg)         |
| Jakarta       | [Wordmark](jakarta-wordmark.svg)       | [KS](jakarta-ks.svg)       |
| Sora          | [Wordmark](sora-wordmark.svg)          | [KS](sora-ks.svg)          |
| Archivo       | [Wordmark](archivo-wordmark.svg)       | [KS](archivo-ks.svg)       |
| Lora          | [Wordmark](lora-wordmark.svg)          | [KS](lora-ks.svg)          |
| Bricolage     | [Wordmark](bricolage-wordmark.svg)     | [KS](bricolage-ks.svg)     |
| Fraunces      | [Wordmark](fraunces-wordmark.svg)      | [KS](fraunces-ks.svg)      |
| Space Grotesk | [Wordmark](space-grotesk-wordmark.svg) | [KS](space-grotesk-ks.svg) |
| Geist         | [Wordmark](geist-wordmark.svg)         | [KS](geist-ks.svg)         |
| Instrument    | [Wordmark](instrument-wordmark.svg)    | [KS](instrument-ks.svg)    |

These are concepts. Final optical spacing, favicon treatment, card details,
one-colour print proofs and owner selection remain open. Screen swatches imply
no Pantone match or CMYK conversion; printing requires a physical proof.

## Fonts and content

| Font                | Source                                                                                  | Bundled licence                    |
| ------------------- | --------------------------------------------------------------------------------------- | ---------------------------------- |
| Manrope             | [Google Fonts source](https://github.com/google/fonts/tree/main/ofl/manrope)            | [OFL](manrope-OFL.txt)             |
| IBM Plex Sans       | [IBM source](https://github.com/IBM/plex)                                               | [OFL](plex-sans-OFL.txt)           |
| Source Serif 4      | [Adobe source](https://github.com/adobe-fonts/source-serif)                             | [OFL](source-serif-OFL.txt)        |
| DM Sans             | [Google Fonts source](https://github.com/google/fonts/tree/main/ofl/dmsans)             | [OFL](dm-sans-OFL.txt)             |
| Plus Jakarta Sans   | [Google Fonts source](https://github.com/google/fonts/tree/main/ofl/plusjakartasans)    | [OFL](plus-jakarta-sans-OFL.txt)   |
| Sora                | [Google Fonts source](https://github.com/google/fonts/tree/main/ofl/sora)               | [OFL](sora-OFL.txt)                |
| Archivo             | [Google Fonts source](https://github.com/google/fonts/tree/main/ofl/archivo)            | [OFL](archivo-OFL.txt)             |
| Lora                | [Google Fonts source](https://github.com/google/fonts/tree/main/ofl/lora)               | [OFL](lora-OFL.txt)                |
| Source Sans 3       | [Google Fonts source](https://github.com/google/fonts/tree/main/ofl/sourcesans3)        | [OFL](source-sans-3-OFL.txt)       |
| Bricolage Grotesque | [Google Fonts source](https://github.com/google/fonts/tree/main/ofl/bricolagegrotesque) | [OFL](bricolage-grotesque-OFL.txt) |
| Fraunces            | [Google Fonts source](https://github.com/google/fonts/tree/main/ofl/fraunces)           | [OFL](fraunces-OFL.txt)            |
| Space Grotesk       | [Google Fonts source](https://github.com/google/fonts/tree/main/ofl/spacegrotesk)       | [OFL](space-grotesk-OFL.txt)       |
| Geist               | [Google Fonts source](https://github.com/google/fonts/tree/main/ofl/geist)              | [OFL](geist-OFL.txt)               |
| Instrument Sans     | [Google Fonts source](https://github.com/google/fonts/tree/main/ofl/instrumentsans)     | [OFL](instrument-sans-OFL.txt)     |

Latin variable WOFF2 subsets were downloaded from Google's font distribution.
Their notices are embedded in the HTML and kept here with the source files. Keep
those licences with redistributed fonts. The viewer makes no runtime asset
requests.

The three product photographs come from `apps/web/public/images/` and retain their
original colours. They are illustrative repository assets, not colour-accurate
shade references or evidence of Kataria's facilities. Names use only the cotton,
polyester and dyed-yarn categories; unconfirmed catalogue specifications are not
presented. Contact details come from `COMPANY_DETAILS` in
`packages/shared/src/index.ts`, which remains their owner. The studio's mail links
open a draft and send nothing automatically.

## Verification

- Copied the standalone HTML away from its source assets: all 14 embedded OFL fonts (verified `wOF2` binaries and SIL OFL 1.1 notices), images and 14 shared K/S SVG wordmark pairs load with zero external requests or browser errors. Native board summaries also open without JavaScript.
- Checked 320, 360, 390, 768, 850, 1440 and 1920px in light and dark with all 15 boards open; zero horizontal overflow, zero clipped text and zero overlapping card captions.
- Verified all 14 shared K/S pairs (`#<key>-K` / `#<key>-S`), unique SVG IDs, resolved glyph references, all 4 categories and category filter buttons, all 15 presets and palettes, 16 font pairings, 14 logo choices, 5 card styles, 5 website layouts, 1-colour print proofs, one-tap "Use in mixer" buttons, phone/wide previews, keyboard focus, copy fallback and SVG/text downloads.
- Sample text/background pairs across all 15 palettes, 5 layouts, 5 card styles, overview tiles and boards measured at least 5.57:1 in both themes. This is not a full accessibility audit or physical print verification.

# Business app backlog

Open questions, assumptions, planned work and live checks. Confirmed rules live in [spec.md](spec.md) and [order-flow.md](order-flow.md), setup in [DEPLOY.md](../../DEPLOY.md). Live setup, migrations and purges wait for Rohit's go-ahead.

## Open decisions

**Orders, Job Work and Delivery**

- **Closing an order:** today a Delivery Challan closes it. Should that stay, should the app only suggest it, or should it always be by hand?
- **A return changed after its rejects went out again:** the app allows the edit or delete and shows 0 rejects available. Should it be refused instead?
- **Order and Job Work links** when a linked challan is cancelled or corrected: which weights move back?
- **Stock reservation** next to the order links, and the cards, linked boards and production columns of a Process board (Question 83): needed at all?
- **Start-weight hint** on an order from the expected gain: which formula, and whose gain?

**Firms and stock**

- May yarn or records move between own firms?
- Party-owned yarn: is it always processed and returned, never sold, with **Change owner** for a transfer?

**Challans, printing and reports**

- Which fields may a row without a box have, and which other details should print, such as columns?
- **Printed challan:** Rohit has his own format and will send it. The paper is rebuilt to it, the width for long lot numbers included.
- **Labels for a row of bags without a number:** such a row gives one label without a carton number, also when it holds several bags. Should it give one for each bag, or none?
- Statutory challans: fields and number of copies, with Rohit's adviser.
- **Non-tare deduction note:** what it means, whether it changes a weight, and whether it prints.
- **Reports:** `Date-Denier`, `Date-Party-Denier` and `Date-Wise`, and what the remarks on a party report mean.
- **Lists:** sort orders by more than the newest date?

**Money and records outside the app**

The app shows no money ([spec.md](spec.md#firms-and-money)). Real papers also hold yarn rates, discounts, GST, outstanding and broker ledgers (Tally), dye and chemical rates, a fabric price list by the metre, and staff attendance and wages. Do these stay out for good?

**Words and lists**

- Trade names seen in old papers: `300 LICHI`, `300 CATONIC`, `255 NEPS`; spun `2/40`, `40/1`, `3/20`; jari `75`, `100`, `150`, `.80 FLORA`. Which belong in Masters?

**Scanning**

- Reading a paper challan on the phone: which tool, and may a free service help? How long are its photos kept?

**Safety**

- **Independent backup:** Rohit wants a daily encrypted copy outside the database provider, on a free service. Where, for how long, and how is it restored?
- **When Cloudflare or TiDB is down** or its free allowance is used up: what do staff do meanwhile?
- **WhatsApp:** the tab runs the official site and attaches only on a click, but WhatsApp may still treat that as unofficial use and log out or limit the number. Does Rohit accept that? When WhatsApp changes its page, attaching fails and **Show file** is the way around until it is updated.
- **More WhatsApp files** than challan PDFs, such as reports, spreadsheets and photos?

**AI connections**

- Masters is open. Color recipes, Orders, Job Work and Challans each need Rohit's go-ahead ([spec.md](spec.md#ai-connections)).

**Yarn pictures**

- Cone style: canvas winding is chosen; fullness, thread density and thickness are still to tune in [yarn-cone-compare.html](../../design-compare/yarn-cone-compare.html).
- Review the yarn textures in [sol.html](../web/design-compare/sol.html) and check their trade names against samples before they are used.

### Open owner questions

Chosen without asking. Rohit can change any of them.

- Return books and custom books are document types inside a firm, not separate firms.
- On paper: `Tare`, `Cones` and `Net`, with `Box No.`, `Bori`, `PVC` and `Denier / quality` as the trade writes them. Box numbers are plain numbers such as `1596`. No transporter, L.R. or vehicle line.
- **Save changes** never looks switched off; it says what is wrong.
- The download page lists only computers and phones with an installer.
- Website: only the seven yarns traded, with no cotton, minimum order or export claims; no shade card for jari; Ink blue, the Open K wordmark and Manrope.

## Planned work

- **Saves across a restart:** a save whose answer was lost is not recovered after the app closes, and a few smaller writes have no receipt yet.
- **Error reports:** capture on the device, a place for the developer to read them, and alerts when something recovers. Setting up their database waits for Rohit.
- **Masters:** fewer separate reads behind one screen.
- **Android:** every staff phone runs a recent Android, so move to the next Capacitor version, which needs Android 8, once it is stable.
- **Printing by an AI app:** Rohit will ask for it later. A server-side caller can already use the print desk ([client.ts](src/server/print/client.ts)); there is no tool for it.
- **Release floor:** raise `minAppVersion` with the first release that breaks older apps.
- **R2:** answer known release names only, and refuse a release that would pass the free allowance ([S16](../../SECURITY-REVIEW.md#s16---budget-verification-gap-bound-r2-storage-and-operations-within-the-free-allowance)).

### Remaining security and reliability gaps

Targets until they are measured on the live system: 50 rows a batch; one retry for a failed read and none for a save; 16 KiB for a sign-in request and 128 KiB for a record; 1,000 stored error reports a day, 10,000 rows, 30 days and 100 MiB; 30 alerts a day, one for each problem in 10 minutes. The limit for a single device is set only after measuring real work, and never signs anyone out.

### Free signed-update design

Android web bundles are signed. The same idea is planned for the desktop installers and the APK.

- CI signs the version, date, file paths, sizes and hashes with ECDSA P-256 and SHA-256. The app carries the public key and never takes one from the release address.
- The main process on a PC and native code on Android check the signature and the downloaded file before installing. A lower version is refused.
- A new key is announced in a release signed by the old one. The signing key stays apart from the R2 keys.
- It does not cover the very first install, a stolen signing key, or someone holding updates back, and it does not remove the unsigned-app warnings of Windows and macOS.

## TiDB launch work

**Rohit sets up**

- The app's Turnstile widget and its two keys ([DEPLOY.md](../../DEPLOY.md#app-sign-in-turnstile)).
- The TiDB instance with its two empty databases ([DEPLOY.md](../../DEPLOY.md#database-setup)).

**Checked on the live system**

- **Database:** create the schema, then sign-in, two claims at once, limits, repeated saves, locking and rollback. The sign-in limit relies on columns being set from left to right (`bun run test:db`). Two changes at once must not remove the last admin.
- **Columns dropped by `20270101014507_drop_unused_order_columns`:** the Worker before it still writes them, so a save in the minute between the migration and the new Worker would fail. Release when nobody is saving.
- **Sign-in:** browser, PC and phone, blocked and removed people, and 50 people in one office against 30 starts in 15 minutes for one address.
- **Telegram:** every button in the private chat and the group, who receives which code, refused anonymous posts, confirmations and alerts. A Telegram failure must not touch sign-in or saves.
- **AI:** connect Claude and add, change, delete and restore one record. Only protocol version 2026-07-28 is spoken.
- **Printing line:** the first deploy makes its class, a PC stays in the list for a working day, and the dashboard's Durable Object requests and duration against the estimate ([DEPLOY.md](../../DEPLOY.md#printing-line)).
- **Cost and growth:** Worker time, database use, R2 use and 10 to 20 years of records inside the free allowance, and a snapshot restored once.
- **Website:** its files, headers and inquiry form on the live address.

**Checked by Rohit on real devices**

- **PC:** an installed app updating itself and staying signed in, printing, and attaching in WhatsApp.
- **Phone:** installing and updating, permissions, camera and QR, yarn color under factory light, the keyboard on Android 7 to 16 ([Soft keyboard](design.md#soft-keyboard)), pinch zoom, sharing a PDF, and how it feels.
- **Printing on another PC:** on a real Windows PC with the Brother and one other printer: the list without PDF writers and fax, paper sizes, two-sided and color as the printer has them; an entry added twice with another tray keeps that tray; an A5 challan and A4 labels at their real size by ruler, without a cut edge; A5 on A4; two-sided turning on the right edge; a job from the tray, behind the lock screen, and just after sleep; a PC behind an antivirus that checks secure traffic; and the script's time with a printer that is off.
- **Paper:** the A5 challan, two on a page, and the A4 report.

## Website backlog

- **Waiting for facts from Rohit:** markets and export countries, customer quotes, social accounts, packing, minimum order, count ranges and fabric uses, whether "RAJ" may be named, whether the seven yarns and dyeing through partner houses match real supply, and whether every dyeing order gets a lab dip.
- **Shade names** come from the color on screen; check them and the yarn pictures against a real shade card.
- **Photos:** three shared yarn photos stand in for real ones of each product.
- **Turnstile:** the inquiry form stays closed until its two keys are set ([DEPLOY.md](../../DEPLOY.md#website-inquiry-security)).
- **On real phones:** the scrolling thread and touch.
- [APP.md](../web/APP.md) Section 8 links to a heading of this file that no longer exists; the website document waits for Rohit's OK.

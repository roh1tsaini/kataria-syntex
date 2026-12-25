# threads. native Android app

Native Android client for Kataria Syntex, built with Kotlin, Jetpack Compose and Material 3. Phase 1 built the foundation: sign-in, app shell, Home, Orders, Masters, Settings and cached reads. Phase 2 added the new and edit order form, job work registers, forms and detail screens, and challan series settings. Phase 3 adds the Challans register, drafts, new and edit challan form, challan detail, and print and share for challans, orders and job work. It is separate from the Capacitor shell in `apps/android` and does not replace it yet.

## Status

- Phase 1, Phase 2 and Phase 3 screens and data layer are built and compile into a debug APK.
- Unit tests, the opt-in demo endpoint check, lint and the debug build run from Gradle.
- Compose UI tests are written under `app/src/androidTest` and compile, but no emulator or physical device was attached to run them.
- Print and share PDF actions are built for challans, orders, Job Work Challan and Job Work Receive. The system print dialog and share sheet still need a real-device check.
- Visual checks on a real phone, camera QR scanning on a device and release signing are still pending.

## Requirements

- JDK 17 or newer.
- Android SDK with platform 36 and build-tools 36.0.0.
- A device or emulator with Android 7.0 (API 24) or newer.
- The Gradle wrapper downloads Gradle 8.14.3 on first use.

Create `local.properties` in this folder with the SDK location (it is gitignored):

```properties
sdk.dir=/path/to/android-sdk
```

## Build and run

Run commands from `apps/android-native`:

| Command                                        | Purpose                                                |
| ---------------------------------------------- | ------------------------------------------------------ |
| `./gradlew :app:assembleDebug`                 | Build the debug APK                                    |
| `./gradlew :app:installDebug`                  | Install the debug APK on a connected device            |
| `./gradlew :app:testDebugUnitTest`             | Run JVM unit tests                                     |
| `./gradlew :app:lintDebug`                     | Run Android lint                                       |
| `./gradlew :app:compileDebugAndroidTestKotlin` | Compile Compose UI tests                               |
| `./gradlew :app:connectedDebugAndroidTest`     | Run Compose UI tests on a connected device or emulator |

The debug APK is written to `app/build/outputs/apk/debug/app-debug.apk`.

### API base URL

The default base URL is the seeded demo endpoint:

```text
https://instabox-agent67.tail7ba5e5.ts.net:10000
```

Override it at build time with a Gradle property. The URL must use `https://` because cleartext traffic is disabled:

```bash
./gradlew :app:assembleDebug -PAPI_BASE_URL=https://your-api-host.example
```

The value is compiled into `BuildConfig.API_BASE_URL`. The app also sends `X-App-Version`, `X-Platform: android`, `X-Device-Label` and `X-Device-Fingerprint` on requests, and adds `X-Operation-Id` and `X-Operation-Created-At` to write requests so a retried write keeps the same operation id.

### Version

`versionName` is read from `apps/app/package.json` at build time. `versionCode` is `major * 1000000 + minor * 1000`; for version `1.73` that is `1073000`. Do not edit `apps/app/package.json` from this module.

## Package names

- `applicationId`: `com.katariasyntex.bizapp.native`
- `namespace` and Kotlin package: `com.katariasyntex.bizapp.threads`

Android Gradle Plugin rejects `native` as a namespace segment because it is a Java keyword, so the namespace and Kotlin package use `threads` while the application id keeps the requested value.

## Architecture

One activity (`MainActivity`) hosts a Compose navigation graph. Hilt provides dependencies; Retrofit, OkHttp and kotlinx.serialization handle the API; Room caches reads; DataStore stores appearance and the active company; Android Keystore encrypts the session token.

| Area                 | Location                                              | Responsibility                                                |
| -------------------- | ----------------------------------------------------- | ------------------------------------------------------------- |
| App entry            | `app/src/main/java/com/katariasyntex/bizapp/threads/` | `ThreadsApplication`, `MainActivity`                          |
| Dependency injection | `di/`                                                 | Hilt modules, qualifiers, OkHttp and Retrofit setup           |
| Network              | `core/network/`                                       | API interface, DTOs, client, device identity, error mapping   |
| Auth                 | `core/auth/`                                          | Token cipher and store, session state machine                 |
| Data                 | `core/data/`                                          | Room database, repositories, settings, connectivity           |
| Utilities            | `core/util/`                                          | Formatting, order status rules, QR payload parsing, base64url |
| Design system        | `core/designsystem/`                                  | Theme tokens, shared components, Material Symbols icons       |
| Print and share      | `core/print/`                                         | Print HTML builders, WebView printing and PDF sharing         |
| Navigation           | `navigation/`                                         | Root gate, shell, routes, coming soon screens                 |
| Features             | `feature/`                                            | Auth, Home, Orders, Job work, Challans, Masters, Settings     |

### Session and offline behavior

- The root gate shows the update screen on HTTP 426, a splash while the saved session is checked, the sign-in screen when signed out, and the shell when signed in.
- Sign-in supports phone/email plus login code, QR sign-in from another device, and approving another device by scanning its QR code or entering its login code.
- Reads fall back to Room cache when the network fails: overview, default order list, order detail, masters, companies, default job work send and receive lists, job work details, default challan list, challan detail, challan drafts, draft detail and challan series settings. The shell shows an offline banner and screens offer retry.
- Writes (order create/update/status/delete, job work send and receive save/delete/close, challan create/update/delete, challan draft save/delete, challan series save, master create/update/delete, device revoke) require the network. There is no offline write queue yet.
- A 401 clears the session and returns to sign-in. A 426 shows the update required screen with the minimum version.

### Screens

- **Sign in**: code sign-in, QR sign-in panel, theme menu.
- **Shell**: phone bottom navigation with Home, Orders, Job work, Challans and a More sheet; wide navigation rail with every section; top bar with company switcher, search, calculator and overflow menu (Masters, Settings, Sign out).
- **Home**: summary strip, Needs action, search, list and board views, order status sheet, pull to refresh, cached overview.
- **Orders**: cursor pagination, search, status chips, filter and sort sheet, order cards, new order action.
- **Order form**: new and edit order with order date, due date, party, delivery address, item lines (denier, color, job worker, target kg, target cones, notes), duplicate order warning, revision conflict reload and discard guard. Phone uses a row sheet with Add and next; wide shows inline item cards.
- **Order detail**: status change sheet with confirmation and reason, edit order, print and share PDF, delete with confirmation, progress, items and linked movements.
- **Job work**: Sent and Received tabs, summary strip, search, filter and sort sheet (job worker, pending only, period or custom dates, sort), cards with row actions (Receive back, Close or Reopen, Delete), cursor pagination and pull to refresh.
- **Job Work Challan form**: new and edit send with send date, due date, job worker, delivery address, order picker, rows (box, lot, denier, color, gross, tare, net, bags, cones), totals strip, remarks, change reason on edit and discard guard.
- **Job Work Receive form**: new and edit receive with receive date, job worker, delivery address, worker challan number, order picker, linked pending sends, close linked sends with pending confirmation, tare items, rows with tare formula or override, reject marking and note, totals strip, remarks, change reason and discard guard.
- **Job Work Challan detail**: summary with received and pending weights, rows, edit, print and share PDF, receive back, close or reopen with pending warning, delete with confirmation.
- **Job Work Receive detail**: over-receipt notice, summary with linked sends and tare items, rows with tare breakdown, edit, print and share PDF, and delete with confirmation.
- **Challans**: summary strip, search, type and period chips, filter and sort sheet, drafts section, challan cards with row actions (Print, Print 3 copies, Share PDF, Delete), cursor pagination, pull to refresh and a New challan action. The series action opens the shared Challan series screen.
- **Challan form**: new, edit and draft resume with challan date, type (delivery, custom or a custom series), party, delivery address, order picker, custom heading and series code, tare items, rows (box, lot, denier, color, gross, base tare, tare, net, bags, cones), totals strip, remarks, change reason on edit, Save draft, Save and print, Save challan and discard guard. Phone uses a row sheet with Add and next; wide shows inline row cards.
- **Challan detail**: summary with totals, order link, delivery address and remarks, item cards with tare breakdown, edit, print, print 3 copies, share PDF and delete with confirmation. Save and print opens the print dialog after the saved challan loads.
- **Challan series**: pick a series (DC1, CH1, JW1, JWR or custom), edit prefix, suffix, next number preview, 1 April reset and terms; add or remove a custom series before saving; save sends only changed series.
- **Masters**: tabs for party, company, color, quality and tare item; cached list with local filter and sort; create, edit and delete forms with validation.
- **Settings**: theme (System, Light, Dark), text size (12 to 20), active company, connected devices with revoke, sign in another device, sign out, version and about.
- **Update required**: shown when the server requires a newer version.
- **Coming soon**: Match & Analysis, Color recipes, Recycle bin, Search and Calculator.

### API endpoints used

- Auth: `POST api/auth/login/start`, `POST api/auth/login/claim`, `POST api/auth/qr/start`, `POST api/auth/qr/status`, `GET api/auth/qr/info`, `POST api/auth/qr/approve`, `GET api/auth/me`, `POST api/auth/logout`, `GET api/auth/devices`, `DELETE api/auth/devices/{id}`.
- Companies and masters: `GET api/companies`, `GET api/parties`, `GET api/qualities`, `GET api/masters/{kind}`, `GET api/masters/{kind}/{id}`, `POST api/masters/{kind}`, `PUT api/masters/{kind}/{id}`, `DELETE api/masters/{kind}/{id}`.
- Overview and orders: `GET api/overview`, `GET api/orders`, `GET api/orders/{id}`, `POST api/orders/{id}/status`, `DELETE api/orders/{id}`, `GET api/orders/options`, `GET api/orders/duplicate-check`, `POST api/orders`, `PUT api/orders/{id}`.
- Job work: `GET api/job-work/sends`, `GET api/job-work/sends/{id}`, `POST api/job-work/sends`, `PUT api/job-work/sends/{id}`, `DELETE api/job-work/sends/{id}`, `POST api/job-work/sends/{id}/close`, `GET api/job-work/receives`, `GET api/job-work/receives/{id}`, `POST api/job-work/receives`, `PUT api/job-work/receives/{id}`, `DELETE api/job-work/receives/{id}`.
- Challans: `GET api/challans`, `GET api/challans/{id}`, `POST api/challans`, `PUT api/challans/{id}`, `DELETE api/challans/{id}`, `GET api/challans/drafts`, `GET api/challans/drafts/{id}`, `POST api/challans/drafts`, `PUT api/challans/drafts/{id}`, `DELETE api/challans/drafts/{id}`, `GET api/challans/series-settings`, `PUT api/challans/series-settings`.

## Tests

- `app/src/test`: JVM unit tests for the API client and error mapping, token store, session store, formatting, Home view model, Orders view model, Order form view model, Job work register view model, Job Work Challan and Receive form view models, Challans register, form and detail view models, Challan series view model, job work math, print format helpers, delivery challan HTML and print view builders, request body builders, new API endpoints and the opt-in demo endpoint check.
- `app/src/androidTest`: Compose UI tests for shared components, the update screen and the order status sheet. They compile here but need a device or emulator to run.
- The demo endpoint check is skipped unless `THREADS_DEMO_URL` is set, so no demo URL or token is stored in the repository:

```bash
THREADS_DEMO_URL=https://instabox-agent67.tail7ba5e5.ts.net:10000 ./gradlew :app:testDebugUnitTest --tests 'com.katariasyntex.bizapp.threads.DemoEndpointTest'
```

## Built in Phase 1

- Kotlin, Compose, Material 3, Hilt, Retrofit, OkHttp, kotlinx.serialization, Room, DataStore, Keystore token storage, CameraX with ML Kit QR scanning and Coil.
- Sign-in with code, QR and scan approve.
- Shell for phone and wide layouts.
- Home, Orders list and detail, Masters list and forms, Settings, update required and coming soon placeholders.
- Room cache for reads, offline banner and retry.
- Unit tests, Compose UI test sources, lint configuration and debug build.

## Built in Phase 2

- New and edit order form with duplicate warning, revision conflict reload and discard guard.
- Job work register with Sent and Received tabs, search, filters, sort, pagination and row actions.
- Job Work Challan and Job Work Receive forms with row sheets, tare formula or override, linked sends, close with pending confirmation and change reason.
- Job Work Challan and Job Work Receive detail screens.
- Challan series settings with custom series, prefix and suffix preview, 1 April reset and terms.
- Room cache for job work lists, details and series settings; unit tests for the new view models, math, bodies and endpoints; demo endpoint check extended to the new endpoints.

## Built in Phase 3

- Challans register with summary strip, search, type and period chips, filter and sort sheet, drafts section, cursor pagination, pull to refresh and row actions.
- Challan form for new, edit and draft resume with delivery, custom and custom series types, order picker, delivery address, tare items, row sheet or inline cards, totals strip, change reason on edit, Save draft, Save and print and discard guard.
- Challan detail with summary, item cards, edit, print, print 3 copies, share PDF and delete.
- Print and share PDF for challans and Job Work Challan using the shared A5 landscape delivery challan layout (two copies by default, three copies on request), and for orders and Job Work Receive using a clean A4 portrait document. Printing opens the Android print dialog; sharing renders a PDF into the app cache and opens the system share sheet through a FileProvider.
- Room cache for challan lists, details, drafts and draft details; unit tests for the new view models, print helpers and HTML builders; demo endpoint check extended to challan list, detail, drafts and validation errors.

## Next phases

- Match & Analysis, Color recipes, Recycle bin, Search and Calculator.
- Job Work Challan draft support in the native form.
- Offline write queue and conflict handling for edits made without a connection.
- Photo and document attachments.
- Push notifications and background sync.
- Real-device checks for camera scanning, motion, install and layout.
- Release signing, store listing and a staged switch from the Capacitor shell.

## Build notes

- Kotlin 2.4.20 with Hilt 2.58 needs `kotlin-metadata-jvm` 2.4.20 on the Hilt annotation processor path; the dependency is declared in `app/build.gradle.kts`. Hilt 2.60 and newer require Android Gradle Plugin 9, so the project stays on Hilt 2.58 with AGP 8.13.0.
- Compose 1.12 changed `ImageVector.Builder.addGroup` to return the builder and added `clearGroup()`; the generated icon file uses that API.
- The project uses Gradle 8.14.3, Android Gradle Plugin 8.13.0, compileSdk and targetSdk 36, minSdk 24.

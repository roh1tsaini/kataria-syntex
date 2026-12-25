# threads. native Android app

Native Android client for Kataria Syntex, built with Kotlin, Jetpack Compose and Material 3. This folder is the Phase 1 foundation: sign-in, app shell, Home, Orders, Masters, Settings and cached reads. It is separate from the Capacitor shell in `apps/android` and does not replace it yet.

## Status

- Phase 1 screens and data layer are built and compile into a debug APK.
- Unit tests, the opt-in demo endpoint check, lint and the debug build run from Gradle.
- Compose UI tests are written under `app/src/androidTest` and compile, but no emulator or physical device was attached to run them.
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
| Navigation           | `navigation/`                                         | Root gate, shell, routes, coming soon screens                 |
| Features             | `feature/`                                            | Auth, Home, Orders, Masters, Settings, update required        |

### Session and offline behavior

- The root gate shows the update screen on HTTP 426, a splash while the saved session is checked, the sign-in screen when signed out, and the shell when signed in.
- Sign-in supports phone/email plus login code, QR sign-in from another device, and approving another device by scanning its QR code or entering its login code.
- Reads fall back to Room cache when the network fails: overview, default order list, order detail, masters and companies. The shell shows an offline banner and screens offer retry.
- Writes (order status, order delete, master create/update/delete, device revoke) require the network. There is no offline write queue in Phase 1.
- A 401 clears the session and returns to sign-in. A 426 shows the update required screen with the minimum version.

### Screens

- **Sign in**: code sign-in, QR sign-in panel, theme menu.
- **Shell**: phone bottom navigation with Home, Orders, Job work, Challans and a More sheet; wide navigation rail with every section; top bar with company switcher, search, calculator and overflow menu (Masters, Settings, Sign out).
- **Home**: summary strip, Needs action, search, list and board views, order status sheet, pull to refresh, cached overview.
- **Orders**: cursor pagination, search, status chips, filter and sort sheet, order cards, new order placeholder.
- **Order detail**: status change sheet with confirmation and reason, delete with confirmation, progress, items and linked movements.
- **Masters**: tabs for party, company, color, quality and tare item; cached list with local filter and sort; create, edit and delete forms with validation.
- **Settings**: theme (System, Light, Dark), text size (12 to 20), active company, connected devices with revoke, sign in another device, sign out, version and about.
- **Update required**: shown when the server requires a newer version.
- **Coming soon**: Job work, Challans, Match & Analysis, Color recipes, Recycle bin, Search, Calculator and New order.

### API endpoints used

- Auth: `POST api/auth/login/start`, `POST api/auth/login/claim`, `POST api/auth/qr/start`, `POST api/auth/qr/status`, `GET api/auth/qr/info`, `POST api/auth/qr/approve`, `GET api/auth/me`, `POST api/auth/logout`, `GET api/auth/devices`, `DELETE api/auth/devices/{id}`.
- Companies and masters: `GET api/companies`, `GET api/parties`, `GET api/qualities`, `GET api/masters/{kind}`, `GET api/masters/{kind}/{id}`, `POST api/masters/{kind}`, `PUT api/masters/{kind}/{id}`, `DELETE api/masters/{kind}/{id}`.
- Overview and orders: `GET api/overview`, `GET api/orders`, `GET api/orders/{id}`, `POST api/orders/{id}/status`, `DELETE api/orders/{id}`.

## Tests

- `app/src/test`: JVM unit tests for the API client and error mapping, token store, session store, formatting, Home view model, Orders view model and the opt-in demo endpoint check.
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

## Next phases

- Job work, Challans, Match & Analysis, Color recipes, Recycle bin, Search, Calculator and New order.
- Offline write queue and conflict handling for edits made without a connection.
- Photo and document attachments, printing and sharing.
- Push notifications and background sync.
- Real-device checks for camera scanning, motion, install and layout.
- Release signing, store listing and a staged switch from the Capacitor shell.

## Build notes

- Kotlin 2.4.20 with Hilt 2.58 needs `kotlin-metadata-jvm` 2.4.20 on the Hilt annotation processor path; the dependency is declared in `app/build.gradle.kts`. Hilt 2.60 and newer require Android Gradle Plugin 9, so the project stays on Hilt 2.58 with AGP 8.13.0.
- Compose 1.12 changed `ImageVector.Builder.addGroup` to return the builder and added `clearGroup()`; the generated icon file uses that API.
- The project uses Gradle 8.14.3, Android Gradle Plugin 8.13.0, compileSdk and targetSdk 36, minSdk 24.

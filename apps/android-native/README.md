# Kataria Native (Demo)

Standalone Kotlin + Jetpack Compose test build of the phone UI. It exists
only to compare a native Android phone app against the current Capacitor
WebView app side by side. It is **not** the production Android app:

- No server, no sign-in, no backend calls, no secrets, no `.env` files.
- All data is in-memory demo data generated on launch (100+ rows per
  register). Add/edit/delete last for the session only.
- Application id `com.katariasyntex.bizapp.native`, label
  "Kataria Native (Demo)", so it installs next to the Capacitor app
  (`com.katariasyntex.bizapp`).
- `minSdk` 24 matches `apps/android`. The manifest has no INTERNET
  permission, so the APK opens fully offline.

## Scrapping this test

Delete this folder and revert the commits that added it. Nothing outside
`apps/android-native/` was changed for this test, so the Capacitor app,
web and Electron are untouched. The restore point recorded before work
started is in the final report for this task.

## Build

```bash
# Needs JDK 17+, Android SDK platform 35 and build-tools 35.
# Point local.properties (gitignored) or ANDROID_HOME at your SDK.
./gradlew assembleDebug
# APK: app/build/outputs/apk/debug/app-debug.apk
```

Install on a phone with USB debugging:

```bash
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

## Layout

| File                    | Owns                                                                                                  |
| ----------------------- | ----------------------------------------------------------------------------------------------------- |
| `theme/Theme.kt`        | Five web skins (light/dark) from `globals.css`, phone geometry from `design.md` Section 2.0           |
| `data/DemoData.kt`      | Register specs, field specs, deterministic demo repo, web formatting                                  |
| `ui/Components.kt`      | Buttons, fields, glass circles, chips, badges, record cards, island sheets, calendar and month sheets |
| `ui/Shell.kt`           | Sliding drawer shell, header circles, company pill, full-screen Search, calculator                    |
| `ui/AppState.kt`        | Back stack and app-wide demo state                                                                    |
| `ui/Screens.kt`         | Sign-in, Home, Job work tabs, Settings, devices, recycle bin, QR, download                            |
| `ui/RegisterScreens.kt` | Generic register list, detail page, entry/edit forms, row sheets, scan-weight demo, history           |

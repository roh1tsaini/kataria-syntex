# Dependency security findings

What the advisory audit reports for the current `bun.lock`, and what it means here. Main review: [SECURITY-REVIEW.md](SECURITY-REVIEW.md).

- **Command:** `bun --no-env-file audit --json` from the repository root. It reads the lockfile and installs nothing. Run it again after every dependency change.
- A match is a registry record for a version range, not a proven hole in this app. A clean result does not prove that sign-in, access or rate limits are right.
- Only one open record concerns code that ships: `semver` inside the desktop app's updater. The web app, the Worker, the website and the APK carry none of the packages below.

## Open records

| Package                                                | Worst severity | Where it is used                                       | Why it stays                                                                      |
| ------------------------------------------------------ | -------------- | ------------------------------------------------------ | --------------------------------------------------------------------------------- |
| `tar` 7                                                | high           | `electron-builder`, packaging the desktop app          | The builder asks for version 7. It opens only toolchain archives                  |
| `tar` 8                                                | moderate       | `@capacitor/cli`                                       | The newest version in range. It opens only Capacitor's own templates              |
| `ws`                                                   | high           | `miniflare`, inside `wrangler`, the local Worker       | `miniflare` pins it. The local server listens on this computer only               |
| `minimatch`, `glob`, `@isaacs/nonrecursive-glob-match` | moderate       | Build tools, matching this repository's own file names | No outside text reaches them                                                      |
| `semver` 7.7                                           | moderate       | `electron-updater`, inside the desktop app             | The updater pins it. It compares only the versions in this app's own release feed |

## Rules for updates

- Take the newest stable version that is at least two weeks old: `bun install --minimum-release-age=1209600`.
- Read the official migration notes before a new major version, and run the type, lint, test and build gates after it.
- The root `sharp` override keeps one image library version for Next.js, `wrangler` and the icon script.
- `drizzle-orm` and `drizzle-kit` are pinned to one exact release candidate, because a caret range also matches their test builds.
- `@capgo/capacitor-updater` is pinned exactly: it is native code inside the APK.

## Held back

| Package                                   | Kept at        | Reason                                                                                                                                                                         |
| ----------------------------------------- | -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Capacitor and its plugins, Capgo updater  | 8              | Version 9 drops Android 7 and needs Node 24, Gradle 9 and Android SDK 37. Staff phones on Android 7 would stop getting the app ([backlog](apps/app/backlog.md#open-decisions)) |
| Gradle, Android Gradle plugin, target SDK | 8.14, 8.13, 36 | Capacitor 8 builds with these                                                                                                                                                  |
| `androidx.core`                           | 1.18           | Newer versions need Android SDK 37                                                                                                                                             |
| ESLint                                    | 9              | `eslint-plugin-react` and `eslint-plugin-jsx-a11y` do not support version 10                                                                                                   |
| `@types/node`                             | 24             | Matches the Node version in use                                                                                                                                                |

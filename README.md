# Lingua Scripter for Android

[Download signed APKs](https://github.com/ilikewebnovels/lingua-scripter-android-version/releases/latest). Choose release for new installations. For updates, keep the same build type to preserve your library.

Open a chapter, tap **Translate chapter** and choose **OpenAI-compatible**. Enter your provider's HTTPS base URL (for example `https://example.org/v1`) or full `/chat/completions` URL, model ID and API key. A bare host defaults to `/v1`. Check the displayed destination before sending chapters. Single chapters and background batches use the same endpoint. Saved keys are encrypted separately for each endpoint.

Install Node.js 22 and run `npm ci`, then `npm run mobile:test`. Use `npm run mobile:dev` for a preview with an isolated IndexedDB library. Native SQLite, sharing and provider requests require Android. The [Windows app](https://github.com/ilikewebnovels/lingua-scripter-pc-version) is optional.

## Build an APK

**Auto Glossary** (1.5): Under Translate chapter, turn on Auto Glossary to add new terms that appear at least three times in the original chapter or across the selected batch. Off by default. Manual editing works in either mode. Keep the app open for preparation: each chapter and matching term names go to the translation model or your separate glossary model in one extra request before translation. Provider fees may apply. Scans cover places, organizations, abilities, techniques, items, artifacts, ranks, titles and other special terms. Existing terms and character names are skipped. Choose or skip conflicting translations for new terms. Additions are saved with the book and included in sync. Background translation starts after review.

Starting with 1.4, the library checks the latest stable GitHub release at launch and every six hours while active. Matching APKs download automatically on unmetered networks. Tap Download to use mobile data, or Install to review the Android prompt. If asked, allow this app to install updates and tap Install again. The app verifies the GitHub digest, package, higher version code and matching signing certificate. Keep publishing `vX.Y` or `vX.Y.Z` releases with both `Lingua-Scripter-X.Y-release.apk` and `Lingua-Scripter-X.Y-debug.apk` using the original keys.

On Windows use JDK 21, Android SDK platform 35 and Build Tools 35.0.0, with JAVA_HOME and ANDROID_HOME set. Run `npm run android:build`. The debug APK is `android/app/build/outputs/apk/debug/app-debug.apk`. Alternatively use `npm run android:sync` then `npx cap open android` to run on a device through Android Studio.

Once this code is on the default GitHub branch, run **Actions → Android debug APK → Run workflow**. Download and unzip **Lingua-Scripter-Android** from that run. Debug builds are for testing; separate runners can generate different signing keys. Export books before uninstalling or replacing a build. Use a stable private signing key for distributed updates.

## Transfer a book

1. On the PC project screen, expand **Book sync · Android**, choose a book and export it. Transfer the `.lingua.json` file privately. This is plain text, separate from full backups.
2. Tap **+** in the Android library and choose that file. You can also open TXT or EPUB files as new books. Reimport the sync file to merge changes by ID.
3. Share a book from the library and import the returned JSON in the PC Book sync panel. Keep clocks synchronized: the more recent chapter wins, extra chapters remain, and the incoming chapter position is adopted. Incoming glossary and character lists replace local lists if included. Back up first. Covers, settings and keys stay on each device. Mobile input is limited to 48 MiB; PC requests are limited to 50 MiB.

Clearing app data or uninstalling removes the local library. Export all books before switching from debug to release: their certificates differ and Android requires an uninstall.

## SQLite in Android 1.2

Install the same signing variant over the old app. Export books before updating. First launch imports the existing IndexedDB library into Android SQLite and verifies chapter IDs and both texts. The old IndexedDB data stays as a migration snapshot. Uninstalling clears both. New changes are stored in SQLite, including reading position and per-book notes. Provider keys remain in the Android Keystore-backed vault.

## Wi-Fi sync

Open the Windows app. On the same private network select a nonempty book under Book sync, enable Wi-Fi sync and privately copy the code into Android Book sync. Anyone with the code can read and edit this book for up to an hour. The PC uses the first private IPv4 interface, TCP 39471, with a temporary TLS certificate pinned by the code. Keep the PC panel open and avoid concurrent edits. The phone checks once a minute while the library is visible and no batch is running. Return to the library to send changes. Stop on the PC to revoke access and refresh. Conflicting notes require manual reconciliation. Phone disconnect alone does not revoke the code.

## Translation and signing

Under Glossary & characters save the names and terms to include when matched. Translation sends matching notes and chapter text to the chosen provider. Save key uses Android Keystore-backed encryption; Forget key removes that provider's stored key. Background batches require a saved key and process 1–20 untranslated chapters sequentially. Allow notifications for progress and cancellation. Completed translations are collected on resume. Android may stop unfinished work; rerun the batch to skip saved chapters.

On this Windows installation run `npm run android:sync` then `powershell -File android/build-local.ps1` with the local toolchain in `node_modules/.lingua-build`. A clean npm install can remove that toolchain. The release identity is stored outside Git in `%USERPROFILE%\.android\lingua-scripter`. Protect the keystore and maintain a recoverable password backup: the DPAPI password file depends on the original Windows user profile. Future updates need the same signing key and a higher version code.

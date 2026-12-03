# Personal OS — Android foundation

A local-first Kotlin/Compose personal app with persistent Money, hybrid Today, the approved blue/Inter design system, versioned backup/restore, subscriptions, Schedule and an offline movie/TV/game/book Library. Library includes manual CRUD, progress, ratings, notes, local covers, bounded browsing and Quick Add.

Current Library behavior and verification: [Phase 4 handover](docs/phase-4-handover.md). Scheduling and notification policies: [Phase 3 handover](docs/phase-3-handover.md). Current exports use backup format 4; formats 1–3 remain readable. Local artwork is excluded. Android notification permission is contextual; no backend or exact-time delivery guarantee.

Earlier Subscription policies and verification: [Phase 2 handover](docs/phase-2-handover.md). Recovery security foundations: [Phase 1.7 handover](docs/phase-1.7-handover.md). Backups are unencrypted and need trusted storage.

Start with [the Phase 1.5 handover](docs/phase-1.5-handover.md), [Phase 1 history](docs/phase-1-handover.md), [product specification](docs/product-specification.md), [architecture](docs/architecture.md), [data model](docs/data-model.md), [UX specification](docs/ux-specification.md), and [widget strategy](docs/widget-strategy.md).

The finished native design tokens and component conventions are in [DESIGN.md](docs/DESIGN.md).

New accounts and budgets default to IDR. IDR uses Indonesian presentation (`Rp25.000`); actual USD records retain dollar formatting. Currency changes never convert financial history. See the handover for the root cause, safe correction policy and executed verification.

## Build

Requires JDK 17 or 21, Android SDK platform 36/build tools 36.0.0, and internet for the first dependency resolution. The wrapper pins Gradle 8.14. Set `JAVA_HOME` to a compatible JDK and `ANDROID_HOME` to the SDK, or create an ignored `local.properties` containing `sdk.dir=C:/Users/your-name/AppData/Local/Android/sdk`.

PowerShell, from this directory:

```powershell
$env:JAVA_HOME = 'C:\path\to\jdk-21'
$env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\sdk"
.\gradlew.bat assembleDebug
.\gradlew.bat installDebug
& "$env:ANDROID_HOME\platform-tools\adb.exe" shell am start -n com.jevon.personalos.dev/com.jevon.personalos.MainActivity
```

On this workstation an isolated JDK is available in `.tools/`; the convenience script finds it without changing system Java:

```powershell
rtk proxy powershell -NoProfile -ExecutionPolicy Bypass -File tools/gradle.ps1 assembleDebug --console plain
```

If a compatible JDK is absent, `tools/bootstrap-jdk.ps1` downloads Microsoft OpenJDK 21 into the ignored workspace `.tools/`. It does not install Java globally. Android Studio can open the project root; select JDK 21 for Gradle. Release APKs require a permanent local signing key. See [build identities and release signing](docs/release-signing.md) for private setup, cross-PC certificate verification and the later data transition.

## Run and test

Debug APK: `app/build/outputs/apk/debug/app-debug.apk`. Debug and release start in Personal mode, reading real Room data. The debug-only Developer previews app-bar action offers Populated / Empty / Personal Today previews. Fixtures never seed a database; Money always uses real storage. Default categories are ordinary editable catalog records. Production is Poros (com.jevon.personalos), and debug is Poros DEV (com.jevon.personalos.dev) with independent storage and a DEV launcher badge. Existing local alert permissions and scheduling apply independently in each app.

```powershell
# Use an authorized, unlocked physical phone. Phone Link alone does not enable ADB.
rtk proxy powershell -NoProfile -ExecutionPolicy Bypass -File tools/device.ps1 devices -l
# Select one authorized transport when ADB lists more than one:
$env:ANDROID_SERIAL = 'YOUR_AUTHORIZED_PHONE_SERIAL'
rtk proxy powershell -NoProfile -ExecutionPolicy Bypass -File tools/gradle.ps1 assembleDebug assembleDebugAndroidTest --console plain
rtk proxy powershell -NoProfile -ExecutionPolicy Bypass -File tools/run-device-tests.ps1 -CapturePrefix physical
```

Instrumented tests cover navigation, empty rendering and transaction integrity, and capture native review images in the debug app's external files `review/` directory. The runner targets the current Android user, preserves app data with install `-r`, and accepts `-DeviceSerial` or `ANDROID_SERIAL`. Keep the phone unlocked during UI tests. Screenshots from recorded validation are under `docs/screenshots/`; `physical-*` captures are distinct from historical emulator images. Pure unit tests cover finance/date/recurrence rules. Report paths and exact results are in the handover.

Do not launch or use an emulator during recovery from the reported Windows graphics crash. The existing `start-emulator.ps1` helper is historical and was not used in recovery. No GPU drivers or Windows/device display settings need to be changed.

Android data and widgets work offline. Settings supports explicit portable backup and validated full-replacement restore through Android's document picker. Files are unencrypted and should be stored in trusted locations. Automatic Android backup remains disabled. See [Phase 1.7 recovery contract and evidence](docs/phase-1.7-handover.md).

Phase 6 is complete. Poros 0.2.2 (versionCode 6) supports optional offline-first
synchronization in production. The [Poros Cloud server](server/README.md)
provides identity, device sessions, and the [sync API](docs/phase-6.2-sync.md).
Android users can review both datasets and explicitly link one under
**Settings → Poros Cloud → Cloud connection**. The production server and
local Poros DEV remain independent. See the [activation checklist and
verification record](docs/phase-6.4c-activation.md).
The release also supports [private iCalendar subscriptions](docs/phase-6.5-calendar.md).
The production integration was verified with synchronized Poros events in
Glassline Today.

## Poros Web

[Poros Web](https://poros.jevoncl.com) is live. Sign in with your existing
Poros Cloud account, or install the site as an app from Chrome or Edge.
Today, Money, Schedule, Subscriptions, and Library use the existing sync
service. Settings manages connected devices, calendar subscriptions, and
appearance. Web editing requires an active connection.

1. Start the [local DEV API](server/README.md#local-development) with Node 26 and
   set `BROWSER_ORIGIN=http://127.0.0.1:5173` in `server/.env`. Use a local
   database and enable registration to create a disposable DEV account.
2. From the repository root, run `pnpm --dir web install --frozen-lockfile`
   and `pnpm --dir web dev`. Open `http://127.0.0.1:5173` and sign in.
   If you choose a different Vite port, match it in `BROWSER_ORIGIN`
   and restart the DEV API.

Run `pnpm --dir web build` to produce the installable static app in `web/dist/`.
[Architecture](docs/architecture.md#poros-web) · [Production deployment](docs/phase-6.4b-production.md#p0710-production-rollout)

# Poros Cloud on Android

Open **Settings → Poros Cloud → Cloud connection** to sign in, create an
account when the API permits it, see the current device, revoke other sessions,
or sign out. Opening the cloud screen is the first network action. Android
stores local records independently of the connected account.

## Poros DEV

Use the [local backend setup](../server/README.md) with `NODE_ENV=development`,
`HOST=127.0.0.1`, `PORT=3026`, and a dedicated DEV database and signing key.
Set `ALLOW_REGISTRATION=true` for private DEV signup.

Build `assembleDebug` for `com.jevon.personalos.dev`. With an authorized
Samsung connected, run the following against its selected ADB transport.

```powershell
rtk proxy powershell -NoProfile -ExecutionPolicy Bypass -File tools/device.ps1 reverse tcp:3026 tcp:3026
```

The debug client connects to `http://127.0.0.1:3026` on the phone. ADB reverse
forwards that port to the workstation. Only the debug network policy allows
cleartext, and its exception covers only `127.0.0.1`. Release takes its HTTPS
origin from the optional Gradle property `porosProductionCloudUrl`. Cloud is
unavailable in release builds with an empty origin. Both builds check the
server's reported environment before making authentication or device requests.

## Sessions and linking handoff

OkHttp uses the account and device API with redirects and automatic retries
disabled. The capability endpoint supplies the environment and signup policy.
Passwords live only for the form submission. Access tokens are memory-only.
Android Keystore AES-GCM protects the refresh credential and connection metadata
in the app's no-backup directory. The production and DEV app sandboxes keep
their credentials separate.

One process-wide coordinator handles authenticated requests. It atomically
replaces the stored refresh token with a recovery marker before rotation, and
commits the replacement token before releasing the next request. If the server
cannot be reached during the preflight, the saved session remains available for
later. An ambiguous rotation or rejected refresh requires signing in again.
Local sign-out clears the saved credential before attempting server logout.
The screen distinguishes a confirmed revocation from local-only sign-out.

The encrypted metadata records the origin, server user UUID and device session
UUID. It can identify an account change for a later linking decision. Phase 6.3B
still needs durable operations, authenticated push and pull, and atomic local
apply with a recoverable cursor. Phase 6.3C owns explicit dataset linking and
reconciliation.

## Focused verification

The Android session tests use an in-memory store. Set
`POROS_CLOUD_INTEGRATION=true` to opt in to the Android HTTP integration test
against the disposable loopback DEV backend with registration enabled.

```powershell
rtk proxy powershell -NoProfile -ExecutionPolicy Bypass -File tools/gradle.ps1 assembleDebug testDebugUnitTest --tests com.jevon.personalos.cloud.CloudSessionsTest --tests com.jevon.personalos.cloud.CloudBackendTest --console plain
```

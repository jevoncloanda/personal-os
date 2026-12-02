# Poros production activation

The current release updates `com.jevon.personalos` in place to version 0.2.1
(versionCode 5). It removes the debug-only gate that hid **Dataset sync** in
production 0.2.0. It uses the existing production signing identity and
`https://poros-api.jevoncl.com`. Poros DEV keeps its separate package,
storage, signing key, and loopback API configuration.

## Samsung update result

The owner confirmed a successful portable export. ADB installed the existing
signed APK in place, and the app reopened with the migrated data. Visible
values on Today, transaction history, monthly budgets, preferences and Quick
Expense presets matched the pre-update checks. The three placed production
widgets kept their IDs and providers. Poros DEV remained on versionCode 3.
The signed-out Cloud connection screen rendered successfully without a
public signup control. The owner later signed in, reviewed both datasets and
confirmed the initial upload. Phase 6 production activation is complete.

On 2 December 2026, the Samsung reported production versionCode 5. The owner
reported **Up to date**, which the app shows after initialization finishes
with no pending changes or unresolved conflicts and a successful sync. A
read-only production check confirmed completed initialization, matching cloud
table and sync-index counts across all supported domains, and successful
summary, push and pull responses.

## Before installation

1. In the existing production installation, open **Settings → Backup &
   restore → Export backup**. Keep the portable JSON in trusted storage outside
   the app and wait for export success. Compare expected totals and counts
   privately. Portable exports exclude artwork files, local preferences and
   presets, and launcher widget configuration. The in-place update preserves
   the app storage that holds these items.
2. Compare the existing Samsung APK's package, version and signer with the
   intended release. Confirm the APK has versionCode 5, is signed with the
   same certificate, and has a non-debuggable production manifest with four
   widget providers.
3. Update the existing package with `adb install -r`. Launch it and allow
   Room's existing migrations to finish. Verify data, settings, cover artwork,
   presets and home-screen widgets with the device owner. Keep the export.

## Account and linking

Provision the account on the VPS with the operator CLI over an interactive SSH
session. Enter the chosen credentials locally. The Bash subshell keeps the
password in memory and sends it via standard input. Use 8–128 characters,
including at least one letter and one number. Uppercase and special characters
are optional.

```bash
cd ~/poros-cloud && (
  IFS= read -r -p 'Poros email: ' poros_email &&
  IFS= read -r -s -p 'Poros password: ' poros_password &&
  printf '\n' &&
  printf '%s' "$poros_password" |
    docker compose --env-file .env.deploy -f compose.deploy.yaml exec -T api-prod \
      node dist/provision.js "$poros_email"
)
```

The public capabilities endpoint should report `production` with registration
disabled. Health and readiness are internal. Confirm Cloudflare **Full (strict)**
before sending personal records.

Open **Settings → Poros Cloud → Cloud connection → Sign in** and enter the
credentials personally.
Sign-in creates a device session. An unlinked installation has no sync binding.
**Review datasets** reads local counts and an authenticated cloud summary.
For a populated phone and a fresh account, the review should show local records,
an empty cloud dataset and **Upload local records**. Stop if the cloud dataset
has records or prior sync history. The owner personally confirms the upload in
the app.

After linking, check that setup completes with zero pending changes and zero
unexpected conflicts. Compare supported record counts with the cloud summary.
Check that financial totals, remaining budget, widgets and local-only preferences
and artwork match the pre-update state. Keep actual amounts and private details
out of logs and reports. If setup pauses, preserve local data, the saved binding
and pending operations for recovery.

## Limitations

Independently populated datasets require reconciliation. Linked payment conflicts
can require separate review. Portable restore into a bound installation remains
restricted. Library cover images stay on each device. VPS-local database backups
share the VPS disk-loss risk.

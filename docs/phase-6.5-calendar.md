# Private calendar subscriptions

Poros exposes one optional, read-only calendar subscription per cloud
account. In a supported build, sign in and open **Settings → Poros Cloud →
Cloud connection → Calendar integration**. Events and reminders start
selected. Renewals start unselected. Choose what to include, explicitly
enable the subscription, then copy its URL into a calendar app. The URL
stays off-screen and is marked sensitive on the Android clipboard.

Anyone with the URL can read the included titles and dates. Disable the
subscription or regenerate the URL to block subsequent requests using the
old URL. A calendar app can retain entries it has already downloaded.

## API and feed

Authenticated management uses `GET`, `PUT` and `DELETE` on
`/v1/calendar/subscription`, with `POST` on
`/v1/calendar/subscription/regenerate`. `PUT` enables the feed or changes
its three inclusion flags without changing an enabled URL. Management
returns a relative `feedPath` for an enabled subscription. Android
resolves it against the same verified server origin. Sessions authorize
management. The feed token only authorizes its read-only endpoint.

The feed is `text/calendar; charset=utf-8` with CRLF, escaped text and
UTF-8-safe folding at 75 octets. Each occurrence has a stable opaque UID,
a UTC DTSTAMP and a SEQUENCE based on the synchronized record revision.
Events have an exclusive end. All-day events use date values. Timed events
and reminders resolve in their Poros timezone and are serialized in UTC.
DST gaps shift forward and overlaps use the earlier offset, as in Android.
[RFC 5545](https://www.rfc-editor.org/rfc/rfc5545.html)

The feed expands occurrences in a rolling UTC window from 30 days ago
through 180 days ahead, including events that overlap either boundary.
Expansion preserves Poros month-end clamping and recurring reminder
completions without sending duplicate RRULE entries. Completed one-time
reminders, completed recurring occurrences and undated reminders are
omitted. Reminders use VEVENT with their actual due time or date and no
invented duration. The feed has no VALARM because alert behavior is local
to Poros and external notification delivery depends on the calendar client.

Optional renewals include active, unpaid occurrences from the current date
through the feed horizon. They contain the subscription name and due date.
The feed also omits schedule notes, event locations, amounts, balances,
transaction details and payment information. The feed rejects results that
exceed 2,500 occurrences, 768 KiB, 1,000 source series per selected kind,
or 20,000 relevant completion or payment rows. Requests are rate-limited.

## Token storage and deployment

The server generates 32 random bytes for each newly enabled or regenerated
URL. PostgreSQL stores a SHA-256 lookup digest and an AES-256-GCM encrypted
copy bound to the user. An authenticated device can recover the existing
URL. Enabling creates the token on demand. Disabling clears both stored
values, and regeneration atomically replaces them. The API returns
`Cache-Control: private, no-store` and an `X-Robots-Tag` that forbids indexing.

For local DEV, set `CALENDAR_TOKEN_KEY` to 32 independently generated
random bytes in base64url format. Keep it separate from the JWT signing key.
The API advertises calendar subscription support only when this key is
configured. Android works offline and against earlier servers.

Prepare these items before production activation.

1. Take the normal PostgreSQL backup and apply additive migration
   `0002_calendar_subscriptions`. Provision the independent
   `prod-calendar` file in the protected secrets directory and deploy the
   matching API image. Keep a protected copy of the key outside the database
   backup. The previous image can run with the added table during rollback.
2. Validate and apply the Caddy template change that skips access logs for
   `/cal/*`. Keep Fastify request logging on route templates. Verify the
   Cloudflare hostname uses Full (strict) and add a cache bypass rule for
   `/cal/*` on the Poros hostname. Keep full request paths out of any CDN
   logs, Logpush destinations, tracing or uptime monitoring for this route.
3. Verify a disposable feed through the real HTTPS proxy before enabling
   an account with personal records. If restoring an older database backup,
   revoke restored calendar subscriptions before reopening the endpoint.
   A restored digest could otherwise reactivate a URL revoked after that
   backup. Rotation of the encryption key alone leaves lookup digests valid.

## Production rollout

On 2 December 2026, the production database backup was verified before
migration `0002_calendar_subscriptions` was applied under
`poros_prod_migrate`. The image pinned as
`poros-cloud:6.5b-calendar-1` passed internal health and readiness. The
existing initialized account and its active session remained present. Baso
stayed healthy.

The independent key resides in `~/poros-cloud/secrets/prod-calendar`.
Keep the file read-only for the API container and the parent directory
private. Include an encrypted off-host copy of this key in the protected
disaster-recovery set alongside the database backup. The database archive
does not contain the key. If it is lost, revoke existing subscriptions and
issue new URLs using the replacement key.

The public HTTPS disposable account test verified management, a timed
event, private no-store responses, rotation, rejection of the old URL and
revocation. Its account, calendar and dependent sync and session records
were removed. Neither token appeared in the API logs or visible Caddy
journal. Live Poros access logging was off at verification time. The
calendar-specific logging exclusion was staged and validated separately.

To apply the staged exclusion, connect to the VPS and run the existing
installer. It backs up the configuration, validates the candidate and
reloads Caddy.

```sh
ssh -t cloudra-vps01 "cd ~/poros-cloud && sudo sh deploy/install-caddy.sh poros-cloudflare-calendar.Caddyfile poros-cloudflare.Caddyfile"
```

In the Cloudflare zone, create a Cache Rule with **Cache eligibility →
Bypass cache** and the following expression. Ensure no later matching
rule overrides bypass.

```text
(http.host eq "poros-api.jevoncl.com" and (starts_with(http.request.uri.path, "/cal/") or http.request.uri.path eq "/v1/calendar/subscription" or starts_with(http.request.uri.path, "/v1/calendar/subscription/")))
```

Cache bypass limits CDN storage of feed responses. CDN request telemetry,
reverse-proxy and diagnostic logging, and calendar client settings or
backups can still retain the URL. Exclude these request paths from
URL-bearing export and logging where configurable. Rotate any URL whose
exposure is suspected.

The Samsung was updated in place to signed Poros 0.2.2 (versionCode 6).
Its three placed production widgets kept their IDs and providers and the
DEV package remained on versionCode 3. The phone was locked for the
calendar screen walkthrough. Personal calendar activation remains with
the account owner.

On 3 December 2026, the owner confirmed the Cloudflare cache bypass,
enabled their private subscription and verified synchronized Poros events
in Glassline Today. A read-only production check found the Caddy `/cal/*`
access-log exclusion active and confirmed API health, an active session
and completed synchronization initialization. The latest logged calendar
fetch and sync push and pull returned HTTP 200. Verification used aggregate
state and route names to keep the feed URL and personal records private.

## Local verification

The focused test applied the migrations to disposable PostgreSQL and checked
the iCalendar output, owner isolation, management authentication and URL
revocation. The Poros DEV APK built successfully. The disposable emulator
timed out during boot, so the Android controls were verified at build time.

Glassline documents URL subscriptions in **Settings → Control Center →
Calendars**, with the events appearing in Today. Use **Copy subscription
URL** and paste it there after production activation. In local verification,
Glassline subscribed to a loopback endpoint serving a disposable Poros DEV
feed and reported one event. The disposable subscription was removed.
The disposable production HTTPS feed was verified separately.
[Glassline calendar subscription guide](https://glassline.refura.pl/blog/add-google-calendar-windows-11-taskbar-clock)

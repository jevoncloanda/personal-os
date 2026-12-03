# Poros Cloud production infrastructure

The API origin is `https://poros-api.jevoncl.com`. The existing host Caddy
serves HTTPS and forwards to the Fastify container over a private bridge.
Production runs one API limited to 256 MiB and 0.5 CPU, and one dedicated
PostgreSQL 18.7 container limited to 384 MiB and 1 CPU. PostgreSQL has a
persistent named volume and a separate internal network. Neither Poros
container publishes a host port. Baso keeps its own stack.

On 26 November 2026, the private production deployment passed both migrations,
internal health and readiness, and a synthetic login and sync exercise through
the trusted bridge. A second account could neither read nor overwrite the
owner's test record. Both accounts and the dependent rows were removed before
the first backup. On 2 December 2026, an external client repeated the same
checks through Cloudflare and Caddy over certificate-valid HTTPS. The
disposable accounts and dependent rows were removed again.

DEV still uses `server/compose.yaml` and the Android debug origin
`http://127.0.0.1:3026` via `adb reverse tcp:3026 tcp:3026`. The release build
reads `porosProductionCloudUrl` from Gradle properties, validates HTTPS and
requires the API to identify itself as production. The release signing and
application identity use the established Android configuration.
`poros.jevoncl.com` is reserved for the future web app.

## VPS layout and maintenance

Run Compose commands from `~/poros-cloud` on the VPS under the authorized
Docker operator. The deployment directory, secrets directory and backup
directory use mode `0700`. The environment file uses mode `0600` and contains
the immutable image tag, HTTPS origin, bridge addresses and secret file path.
The secret files are mounted read-only from the protected directory and are
independently generated for PostgreSQL administration, API role, migration role
and JWT signing. The API role can read and write Poros tables. The migration
role owns schema changes. Public registration is disabled and Fastify restricts
the forwarded HTTPS requests to the bridge gateway.

```sh
cd ~/poros-cloud
poros() { docker compose --env-file .env.deploy -f compose.deploy.yaml "$@"; }

poros up -d --wait postgres
poros run --rm --no-deps -T migrate-prod
poros up -d --wait api-prod
```

For an update, record the current image and migration level, take a protected
backup, review compatibility, then set `PROD_IMAGE` to the new immutable tag
or digest and run the migration before recreating `api-prod`. Verify internal
health and readiness and the public capabilities response before admitting
clients. If the previous image supports the current schema, select that pin
and recreate only the API to roll back the image. A schema or data rewind
requires the recovery and client reconciliation procedure described in the
[Phase 6.4A recovery notes](phase-6.4a-deployment.md#backups-and-recovery).

## DNS and Caddy

In the Cloudflare `jevoncl.com` zone, `poros-api` is a proxied A record that
points to `103.155.224.177`. Use Full (strict) origin TLS for this hostname.
Cloudflare manages the edge certificate. Caddy manages the origin certificate,
which was verified directly with hostname and chain validation. The observed
Let's Encrypt certificate is valid through 2 March 2027. Keep Caddy's
certificate storage persistent and writable by the service. For HTTP-01,
allow port 80 and let `/.well-known/acme-challenge/*` reach Caddy without
Cloudflare cache or challenge rules. TLS-ALPN-01 depends on end-to-end TLS and
cannot reach Caddy through the Cloudflare HTTPS proxy. DNS-01 is an alternative
if HTTP-01 becomes unavailable. The Cloudflare dashboard's SSL mode and an
actual renewal were unverified.

The original VPS site file is `~/poros-cloud/poros.Caddyfile`. It forwards
to the reserved API address `172.30.246.4:3026` from the bridge gateway
`172.30.246.1`. The production handler requires the configured host and HTTPS
forwarding scheme. The active `poros-cloudflare.Caddyfile` only accepts
`CF-Connecting-IP` from Cloudflare's
published proxy ranges and uses the immediate address for direct connections.
It overwrites `X-Forwarded-For` in both cases. Fastify applies the login limit
of 10 per minute and session limit of 60 per minute by visitor IP. Keep the
published ranges current. The initial replacement used the following command
from an interactive SSH session with Caddy administration rights.

```sh
cd ~/poros-cloud
sudo sh deploy/install-caddy.sh poros-cloudflare.Caddyfile poros.Caddyfile
```

The installer backs up the current configuration, replaces only the exact
previous Poros block, validates the candidate and reloads Caddy. A failed
reload restores the previous file. After reloading, verify a certificate-valid request
to `/v1/auth/capabilities` returns `environment: production` and
`registrationAllowed: false`. Both health routes are verified from inside
the API container and intentionally return 404 through the proxy. Caddy passes
the path unchanged. Auth and sync responses set `Cache-Control: no-store`.
Public capabilities returned `cf-cache-status: DYNAMIC`. Exclude this
hostname from any Cloudflare rule that overrides cache eligibility or TTL.

Post-reload verification on 2 December 2026 confirmed that the running Caddy
configuration contains the Cloudflare peer matcher. Three credential-free
requests from the same client went through Cloudflare, directly to the origin,
and directly with spoofed forwarding headers. All decremented the same Fastify
rate-limit bucket. Public capabilities returned 200, while health and readiness
returned 404 publicly and 200 on container loopback. Both Baso containers were
healthy and Baso's API health check returned 200.

## Backups

The production operator's cron runs the backup wrapper daily at 03:23 host
time. The wrapper calls the verified custom-format PostgreSQL backup helper,
prunes Poros archives older than seven days only after a successful dump and
logs success or failure with the `poros-cloud-backup` tag. Archives stay
in `~/poros-cloud/backups` with mode `0600`. Run a manual backup with
`sh deploy/daily-backup.sh "$PWD/backups"`.
The initial backup was created and its archive catalog was readable. The host
timezone is UTC.

The VPS-local backup protects against some database and deployment failures.
Loss of the VPS or its disk can also destroy the backups. Keep an encrypted
off-host copy before relying on the service for permanent data.

## Phase 6.4C handoff

Follow the [production activation checklist](phase-6.4c-activation.md) for the
portable backup, signed Android update, account provisioning and first sync.

## Poros Web deployment preparation

The web build is a static release artifact. Build with `pnpm --dir web build`
and stage `web/dist/` in its own release directory. Update the existing Fastify
image and keep the current Android API origin, proxy allowlist and private
calendar configuration. The browser routes use the same database and require
no schema change.

Set `PROD_BROWSER_ORIGIN=https://poros.jevoncl.com` only after the HTTPS origin is
ready. The API expects the exact web Host, HTTPS forwarded by the trusted proxy,
and the Poros browser request header. Preserve the same trusted-proxy and
client-IP handling used by the Android ingress. Store runtime secrets on the
server. Use Full (strict) TLS through the CDN and bypass CDN caching on
`/api/*`. Keep the public calendar feed on its existing origin.

This candidate site block documents the routing and headers to validate during
deployment. Set `POROS_API_UPSTREAM` to the existing private Fastify upstream
and add the same trusted client-IP handling used by the existing site block.

```caddyfile
poros.jevoncl.com {
    header {
        Content-Security-Policy "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; connect-src 'self'; worker-src 'self'; manifest-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
        X-Content-Type-Options nosniff
        Referrer-Policy no-referrer
    }

    handle /api/v1/* {
        uri strip_prefix /api
        reverse_proxy {$POROS_API_UPSTREAM} {
            header_up Host {host}
            header_up X-Forwarded-Proto https
            header_up -X-Forwarded-Host
        }
    }

    handle /api/* {
        respond 404
    }

    handle /assets/* {
        root * /srv/poros-web/current
        header Cache-Control "public, max-age=31536000, immutable"
        file_server
    }

    handle {
        root * /srv/poros-web/current
        header Cache-Control "no-cache"
        file_server
    }
}
```

Validate with an isolated dataset before enabling the production web origin.
Check Android health and calendar behavior, browser Host and Origin enforcement,
cookie attributes, cache headers, account isolation and worker updates. Keep the
previous static release and backend image available. To roll back, restore the
previous static directory or remove the web ingress, unset
`PROD_BROWSER_ORIGIN`, and return to the prior API image if needed.

### P07.7 rollout record

The production API uses `poros-cloud:7.7-web-20261203-1` with
`PROD_BROWSER_ORIGIN=https://poros.jevoncl.com` and signup disabled. The new
image and production database had the same three migrations. The pre-rollout
backup is `backups/poros-prod-20261203T063816Z-SSu4Ht.dump`. Its archive catalog
was verified on the VPS.

Release `releases/p07.7-20261203-1` contains the static build, the full validated
Caddy candidate, and protected snapshots of the previous configuration and
API pin. The activation script copies the static files to a versioned directory
and installs the reviewed site through the existing Caddy installer.

In Cloudflare DNS, create a proxied A record for `poros` pointing to
`103.155.224.177` with TTL Auto. Use Full (strict) TLS for this hostname and
set **Bypass cache** on this expression.

```text
(http.host eq "poros.jevoncl.com" and (http.request.uri.path eq "/api" or starts_with(http.request.uri.path, "/api/")))
```

```sh
ssh -t cloudra-vps01 "cd ~/poros-cloud && sudo sh releases/p07.7-20261203-1/activate-web.sh"
```

On 3 December 2026, the public origin served the app and manifest over HTTPS.
Caddy served the SPA fallback for a page path and returned 404 for an unknown
API path. The browser smoke check verified secure cookies, a budget save and
reload, one refresh across two tabs, and shared logout. Cloudflare returned
`DYNAMIC` with `Cache-Control: no-store` for the authenticated API. Android
bearer sync isolation, the private iCalendar feed, and Baso health passed.
Both disposable accounts and their dependent records were removed.

If rollback is needed after Caddy activation, restore the previous Poros site
block through the existing installer, then restore the previous API pin and
Compose file from the protected release directory. Compare with the active
configuration first if other changes have landed.

```sh
cd ~/poros-cloud
release=releases/p07.7-20261203-1
sudo sh deploy/install-caddy.sh "$release/poros-before.Caddyfile" "$release/poros-with-web.Caddyfile"
cp -p "$release/env.before" .env.deploy
cp -p "$release/compose.before.yaml" compose.deploy.yaml
docker compose --env-file .env.deploy -f compose.deploy.yaml up -d --no-deps --pull never --wait api-prod
```

The previous image was `poros-cloud:6.5b-calendar-1`. Both versions support the
same schema, so an API rollback uses the current database.

### P07.8 static release

The P07.8 build opens a dedicated sign-in screen and restores the requested
protected page after authentication. The production bundle contains no
synthetic dashboard fixtures. Release `releases/p07.8-20261203-1` is staged on
the VPS with verified asset checksums. Activate it with the operator command
below, which only replaces the static release pointer.

```sh
ssh -t cloudra-vps01 "cd ~/poros-cloud && sudo sh releases/p07.8-20261203-1/poros-activate-p078.sh"
```

The previous P07.7 release remains available for a static rollback. Existing
tabs and installed app windows may continue to use the old service worker
until all Poros windows are closed.

### P07.9 deployment preparation

Calendar Settings uses the existing owner-scoped endpoints. Browser responses
now include the configured calendar feed origin so the web app can copy the
existing Android-hosted URL. The Android response shape and calendar feed
remain compatible. The production Caddy routes and cache bypass already cover
these requests. No PostgreSQL migration is required.

After approval, ship a new immutable API image first using the protected
backup and API-only replacement procedure above. Keep the existing production
calendar key and browser origin. Then stage the verified web build in a new
versioned directory and atomically switch the static release pointer as in
P07.8. Smoke-test with disposable data. A rollback can restore the previous
static pointer and API image against the current schema.

### P07.10 production rollout

The production API uses `poros-cloud:7.10-web-20261203-1`. The protected
pre-rollout dump `backups/poros-prod-20261203T131550Z-LRirF2.dump` passed the
archive catalog check. The new image matches the existing migration level.
Only the API image pin changed. A disposable Android session, browser session,
synced event, and calendar URL all survived the image replacement. The
disposable account and records were removed after verification.

The static release `p07.10-20261203-1` is active and approved. The public
site served the expected release on 3 December 2026. A disposable browser
session verified responsive Money, synced budget and expense data, and the
Month and Week views. Calendar Settings returned an uncached response from
the web API and copied the exact URL hosted by the Android API. Opening
Settings and copying sent only a read request and preserved the URL.

Android bearer push and pull succeeded, the disposable iCalendar feed
returned the seeded event, and Baso returned HTTP 200. The disposable
account and its records were removed. Personal account and calendar records
were outside the verification scope.

```sh
ssh -t cloudra-vps01 "cd ~/poros-cloud && sudo sh releases/p07.10-20261203-1/activate-web-p0710.sh"
```

The prior web release is `/srv/poros-web/releases/p07.8-20261203-1`.
For rollback, atomically switch the static pointer back to that directory,
then restore `releases/p07.10-20261203-1/env.before` and recreate only
`api-prod` with the previous image pin. Both API versions use the same
database schema.

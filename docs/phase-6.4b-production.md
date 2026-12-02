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

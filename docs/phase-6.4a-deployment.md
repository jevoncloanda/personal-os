# Poros Cloud deployment preparation

This document records the Phase 6.4A pilot design and local restore exercise.
Use the [Phase 6.4B runbook](phase-6.4b-production.md) for current production
configuration and commands.

## VPS assessment

The read-only snapshot on 26 November 2026 showed two vCPUs, 1.9 GiB of RAM
with 1.4 GiB available, 2 GiB of swap with 46 MiB in use, and 19 GiB available
on the 30 GiB root disk. Docker Engine is 29.9.2. Baso's API was using
approximately 47 MiB of memory and its PostgreSQL 17 container 26 MiB. CPU use
was effectively idle for both during the sample. Baso's API binds to host
loopback on port 3000. Host Caddy already serves ports 80 and 443. Nginx is
inactive. Port 3026 had no host listener, and Poros can route through the bridge
without publishing it.

Start with a measured DEV pilot behind the existing Caddy. The Poros API and
PostgreSQL limits total 640 MiB for that pilot. Adding the production API
would bring the configured steady-state container memory limits to 896 MiB,
excluding short-lived jobs and host overhead. Track both applications' memory,
swap, CPU, disk growth and response times through a representative period before
making a production capacity decision. Prefer to build the release image off
the VPS.

## Deployment layout

Run these commands from `server/` on the deployment host after the infrastructure
review. The image uses Node 26.13.1, pnpm 11.11.0 and the existing lockfile. It
runs the compiled API as the non-root `node` user with production dependencies.
Compose uses an init process and gives Fastify time to close its listener and
database pool on SIGTERM. The readiness check reaches PostgreSQL through the
API's runtime role and verifies that the sync schema exists.

`compose.deploy.yaml` defines a Poros-only PostgreSQL 18.7 instance with a
named volume and two databases. Each environment has separate API and migration
roles, separate secrets and separate Docker networks for its database and proxy
traffic. The API role has table-level DML grants and cannot apply DDL or connect
to the other Poros database. Its read-only container publishes no host ports.
The PostgreSQL socket stays inside its container and port 5432 stays on the
internal networks. The `dev` and `prod` profiles activate their APIs separately.
Both disable signup.

1. Copy `.env.deploy.example` to `.env.deploy`. Set the immutable release image
   tags or digests in `DEV_IMAGE` and `PROD_IMAGE`, two distinct HTTPS origins,
   and the reserved address settings.
   Build from `server/` with `docker build -t poros-cloud:RELEASE .`, then
   transfer or pull the selected image. The example origins are
   `https://api.poros.jevoncl.com` and `https://api-dev.poros.jevoncl.com`.
2. Choose nonoverlapping Docker bridge subnets after inspecting host routes and
   existing Docker networks. Create the external proxy bridge for each API you
   activate. Reserve that API's IP and the exact trusted proxy IP. Keep unrelated
   workloads off these bridges.
3. Set `POROS_SECRETS_DIR` to a dedicated absolute path outside the checkout.
   On rootful Linux Docker without user-namespace remapping, use a root-owned
   directory with mode `0700`. Store each of the seven independently generated
   secrets as its own root-owned file with mode `0444`. The directory restricts
   host traversal. The files are mounted read-only and must be readable by the
   non-root container users selected by the images. Restrict Docker access to
   authorized operators. Use 32 random bytes encoded as base64url for each file.
   Generate each directly into its file using a trusted CSPRNG such as
   `node -p "require('node:crypto').randomBytes(32).toString('base64url')"`
   where Node is available. The filenames are `postgres-admin`, `prod-api-db`,
   `dev-api-db`, `prod-migrate-db`, `dev-migrate-db`, `prod-signing` and
   `dev-signing`. PostgreSQL initializes both databases and their role grants on
   the first boot with an empty volume. If initialization fails, inspect the
   failure and repair the initialization before serving traffic. Preserve any
   volume whose contents or ownership are uncertain. Changing a mounted password
   file later requires a coordinated PostgreSQL role-password change.

Deployed APIs require their HTTPS origin, the exact proxy IPv4 peer, and
file-based credentials. Production enforces the production database and role
names and rejects enabled registration. DEV uses the same Node image with the
development environment identity and its own database and signing key.

## Reverse proxy

For host Caddy, use the corresponding API's reserved bridge address on port
3026 as the upstream and set `*_TRUSTED_PROXY_IP` to that bridge's gateway
address. Verify the gateway is the actual source address from the API container's
perspective. Substitute the reserved DEV API address in this Caddy site block.

```caddyfile
api-dev.poros.jevoncl.com {
    reverse_proxy <DEV_API_IP>:3026 {
        header_up Host {host}
        header_up X-Forwarded-For {http.request.remote.host}
        header_up X-Forwarded-Proto https
        header_up -X-Forwarded-Host
    }
}
```

If Nginx Proxy Manager is used later, attach its container to each activated
environment's proxy bridge with a reserved IPv4 address and set the corresponding
`*_TRUSTED_PROXY_IP` to that address. Give each Proxy Host its own HTTPS domain
and use HTTP upstream port 3026. In its generated location, preserve
`Host $host`, set `X-Forwarded-For $remote_addr` and
`X-Forwarded-Proto $scheme`, and clear any client `X-Forwarded-Host`.
Verify the rendered Nginx configuration and the effective headers, avoiding
duplicate header directives. Require HTTPS at the edge. Caddy can remain the
edge on this VPS. Nginx Proxy Manager would require a separate decision about
ownership of ports 80 and 443.

Fastify checks the immediate proxy peer, public host and HTTPS scheme. It only
serves `/v1/health` and `/v1/ready` over container loopback. From the proxy,
verify `/v1/auth/capabilities` returns the expected environment and
`registrationAllowed: false`, and probe readiness inside the container.
Android release builds use the configured public HTTPS origin and check the
server's production identity. The DEV app accepts the DEV HTTPS origin and
checks the development identity.

## Start, migrate and provision

Define a convenience function from `server/`:

```sh
poros() { docker compose --env-file .env.deploy -f compose.deploy.yaml "$@"; }

poros up -d --wait postgres
poros run --rm --no-deps -T migrate-dev
poros up -d --wait api-dev
```

Use `migrate-prod` and `api-prod` at the later production cutover. Each migration
uses the same image as its API, a separate database owner, and a database-scoped
advisory lock to serialize migration jobs. Verify the expected entries in
`drizzle.__drizzle_migrations` and check Compose's health status. For an explicit
liveness and readiness check, run inside the corresponding API container:

```sh
poros exec -T api-dev node -e 'Promise.all(["health","ready"].map(async route => {
  const response = await fetch("http://127.0.0.1:3026/v1/" + route);
  if (!response.ok) throw new Error(route + " returned " + response.status);
  console.log(route, await response.json());
})).catch(error => { console.error(error.message); process.exitCode = 1; })'
```

An authorized operator provisions an account after migration using the one-shot
CLI. In Bash, pass the password through standard input without echoing it,
writing it to a file, or passing it as a process argument:

```bash
read -r -s -p 'New Poros password: ' poros_password
printf '\n'
printf '%s' "$poros_password" |
  poros exec -T api-prod node dist/provision.js operator@example.com
unset poros_password
```

Use a unique strong password of 12–128 characters. The command normalizes the
email, uses the API's Argon2id implementation, and fails on a duplicate email.
For the later DEV pilot use `api-dev` and a separate disposable test account.

## Updates and image rollback

1. Review the migration SQL against the running image and document the downgrade
   compatibility. Record the current image digest and migration level. Take a
   backup of the target environment. Quiesce its API before the backup if the
   snapshot must include every write accepted before the cutover. Keep the other
   environment online.
2. Update the target environment's image pin in `.env.deploy`, then run only its
   migration job. Stop on migration failure and inspect the migration journal
   and database state before retrying.
3. Recreate only the target API with `poros up -d --wait --no-deps api-dev` (or
   `api-prod`). Check health, readiness and the HTTPS capabilities response
   before resuming client traffic. Keep the previous image and verified backup.
4. For an image rollback, use the previous digest only if that image supports
   the current schema and data. Otherwise keep the public route closed and
   favor a forward migration fix or a planned database restore. Reverting an
   image leaves the database migration applied.

## Backups and recovery

Use a protected backup directory on a volume with sufficient free space. Make
an independent dump per environment before each migration and on the later
backup schedule. The script takes a consistent PostgreSQL logical snapshot,
uses a private temporary file and only publishes a completed archive.

```sh
sh deploy/postgres-backup.sh backup dev /secure/backups/poros/dev
sh deploy/postgres-backup.sh backup prod /secure/backups/poros/prod
sh deploy/postgres-backup.sh verify-restore /secure/backups/poros/dev/SELECTED.dump poros_restore_dev_check
```

Only an authorized Docker operator should run these commands, using a trusted
Poros archive. The custom dump contains user and session data, the migration
journal, domain tables, sync receipts, tombstones, revisions and change history.
Treat it as sensitive. Store an encrypted copy off-host and start with seven
daily snapshots and four weekly snapshots per environment, plus each
pre-migration backup until the release has stabilized. Review disk use before
making a verification copy on the VPS.

Verification creates a fresh database with no runtime role access. It restores
without applying original object ownership or grants, in one transaction. Check
representative users and domain rows, exact numeric values, the migration
journal, receipts, current record revisions and tombstones, and ordered
change history against the intended snapshot. Compare `sync_state.cursor` and
initialization state for each recovered user. Retain the database while
investigating a failed restore, then remove that named verification database
after review.

An approved recovery should stage a clean database with the target environment's
original role names and least-privilege grants. Restore using the source archive
and inspect the resulting owners and grants. Database-global roles and passwords
are provisioned separately. Preserve the current database and take a fresh dump
if it is readable before considering a cutover. A logical dump can recover only
through its snapshot, and the current phase has no point-in-time recovery setup.

Keep the API closed throughout a rewind. Before admitting clients, revoke all
restored device sessions, clear their refresh-token digests and replace that
environment's JWT signing key. Preserve users and sync metadata. Clients may
carry a cursor, revisions, pending mutations or receipts newer than the backup.
A cursor below the restored head can also appear valid even if its history has
diverged. Signing in again preserves the Android binding and supplies no proof
that the cursor is compatible. Preserve local records and queued edits, export
where appropriate, and compare affected devices against the restored history.
Reopen only after operators verify compatible client state or supervise
reconciliation and a fresh link for every affected dataset. A synthetic DEV
client can start from a fresh sandbox after its test data is discarded. The
current protocol lacks a rollback epoch or automatic reconciliation after a
server rewind.

Local verification applied both migrations to both databases and exercised
one synthetic DEV backup and isolated restore. The restored user, exact ledger
balance, tombstone, revisions, change history, receipts and cursor matched the
source. Database privileges denied both API roles access across environments
and denied the DEV API role access to the verification database.

## Phase 6.4B prerequisites

- Select the DEV HTTPS origin and approve the Caddy route and TLS/DNS work.
- Reserve the DEV bridge subnet, API IP and Caddy gateway IP after checking host
  routes; leave the production profile inactive.
- Stage the verified image by immutable tag or digest and provision fresh Poros
  secrets and protected backup storage.
- Choose a DEV test account, disposable Android dataset and a representative
  observation window for resource use and Baso response times.
- Verify the proxy route and capabilities before pointing the DEV app at it.

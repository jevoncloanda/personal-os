# Poros Cloud

The standalone Fastify API manages accounts, device sessions, and synchronized Poros data in PostgreSQL.
Start it from this directory with Node 26 LTS, pnpm 11.11.0, and Docker Compose.
The Android project has its own build and storage.

## Local development

Copy `.env.example` to `.env`. Generate a fresh value for each secret with
`node -p "require('node:crypto').randomBytes(32).toString('base64url')"`.
Fill in `POSTGRES_PASSWORD` and `ACCESS_TOKEN_SECRET`, then set `DATABASE_URL` to
`postgresql://poros_dev:PASSWORD@127.0.0.1:55432/poros_cloud_dev` using the local
database password. Set `ALLOW_REGISTRATION=true` for private local signup.

```sh
pnpm install --frozen-lockfile
docker compose up -d --wait
pnpm db:migrate
pnpm build
pnpm start
```

Check `http://127.0.0.1:3026/v1/health` for liveness and `/v1/ready` for database
readiness. Run `pnpm db:generate` after editing the schema and review the generated
SQL before applying it. For focused tests, set `POROS_TEST_DATABASE_URL` to a
migrated disposable loopback database whose name ends in `_test`, then run
`pnpm test` after compilation. Test data stays in that disposable database.

## API

| Method and path | Input | Success |
| --- | --- | --- |
| `GET /v1/auth/capabilities` | Public | 200 with `environment` and `registrationAllowed` |
| `POST /v1/auth/register` | `email`, `password`, `deviceName` | 201 with session tokens |
| `POST /v1/auth/login` | `email`, `password`, `deviceName` | 200 with session tokens |
| `POST /v1/auth/refresh` | `refreshToken` | 200 with rotated tokens |
| `POST /v1/auth/logout` | Bearer access token | 204 and revokes current device session |
| `GET /v1/auth/me` | Bearer access token | 200 with public user fields |
| `GET /v1/devices` | Bearer access token | 200 with the caller's active device sessions |
| `DELETE /v1/devices/:deviceId` | Bearer access token | 204 and revokes an owned device session |
| `POST /v1/sync/push` | Bearer access token and a batch of typed operations | 200 with operation receipts |
| `GET /v1/sync/pull` | Bearer access token and optional cursor parameters | 200 with an ordered change page |
| `GET /v1/sync/summary` | Bearer access token | 200 with the current cursor and live record counts |

Token responses contain `accessToken`, `refreshToken`, `expiresIn` in seconds,
and the server-assigned `deviceId`. New passwords require 8–128 characters
including a letter and a number. Uppercase and special characters are optional.
Each login starts a new device session. Access tokens last 10 minutes
and each request checks the current session and user status. Device sessions last
up to 30 days from creation. A refresh token can be used once. Reusing a consumed
token revokes the whole session, so a client must serialize refreshes and persist
the replacement promptly. If it loses the response, sign in again. Passwords use
Argon2id and only SHA-256 digests of the random refresh tokens are persisted.

Register and login are limited to 10 requests per minute per IP. Session routes
use 60 requests per minute per IP. Limits are in process. Device listing and
revocation use the user from the verified session. Unknown, unowned and inactive
device IDs get the same 404 response.

## Environment separation

Run production and DEV with separate PostgreSQL instances or databases, roles,
credentials and JWT signing keys. Keep each environment's values in its own
secret store. Production rejects enabled registration. Bind the API behind a
TLS-terminating proxy and set `TRUSTED_PROXY_IP` to its immediate IP. The proxy
must overwrite client forwarding headers and the API listener must be private.
Use verified TLS for remote PostgreSQL, a dedicated migration role, and runtime
permissions limited to the Poros tables. Coordinate enforcement of auth rate
limits at the edge before scaling to multiple API processes.

See the [Phase 6.2 sync protocol](../docs/phase-6.2-sync.md) and the
[Android data-model analysis](../docs/phase-6.1-sync.md).
For the container deployment and recovery procedure, see the
[production runbook](../docs/phase-6.4b-production.md).
For private calendar feed configuration and deployment requirements, see
the [calendar subscriptions guide](../docs/phase-6.5-calendar.md).
For the server-side integration, see the [two-way Google Calendar setup](../docs/google-calendar-sync.md).

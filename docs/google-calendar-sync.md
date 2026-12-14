# Google Calendar sync

Poros syncs events and dated reminders with one Google account's primary calendar. The server
checks Google every five minutes and queues Android calendar changes as soon as the API commits
them. The first pull imports supported Google events ending within the prior 30 days or later.
After that, Poros uses Google's incremental cursor. Connect after the first Android upload if
the account will start from an existing local dataset.

## Google Cloud setup

1. Enable **Google Calendar API** in the Google Cloud project.
2. Configure the app's branding and audience in **Google Auth Platform**. During testing, add the
   authorizing Google account as a test user if the audience is External. External apps in Testing
   receive refresh tokens that expire after seven days for this scope. Use the production publishing
   status and complete any verification Google requires for continuous use. [Google token expiration](https://developers.google.com/identity/protocols/oauth2#expiration)
3. Configure the `https://www.googleapis.com/auth/calendar.events` scope. The OAuth request also
   uses `openid` to identify the linked Google account and keep reconnection tied to it.
4. Create an OAuth client of type **Web application**. Add this exact Authorized redirect URI
   for Poros production.

   ```text
   https://poros-api.jevoncl.com/api/integrations/google-calendar/callback
   ```

   For local development on the default port, use
   `http://127.0.0.1:3026/api/integrations/google-calendar/callback` with a separate client.
   [Google web server OAuth setup](https://developers.google.com/identity/protocols/oauth2/web-server)

## Migrate and enable

For local development, set the four Google variables in `server/.env`
using [the environment example](../server/.env.example). Generate the 64-character hex key with
`node -p "require('node:crypto').randomBytes(32).toString('hex')"` and keep it with your deployment
secrets so restored databases can still decrypt Google tokens. Run from `server/`.

```sh
pnpm db:migrate
pnpm build
pnpm start
```

In production, follow the [production runbook](phase-6.4b-production.md#vps-layout-and-maintenance)
and point `PROD_IMAGE` at the release that includes migration `0003_google_calendar_sync`.
Set `GOOGLE_CLIENT_ID` and `GOOGLE_REDIRECT_URI` in `.env.deploy`. Place the OAuth client secret
and hex encryption key in `prod-google-client-secret` and `prod-google-token-key` under
`POROS_SECRETS_DIR`, respectively. Use the same permissions as the API's existing mounted
secret files. Apply the migration before enabling the worker.

```sh
docker compose --env-file .env.deploy -f compose.deploy.yaml run --rm --no-deps -T migrate-prod
docker compose --env-file .env.deploy -f compose.deploy.yaml -f compose.google-calendar.yaml up -d --wait api-prod
```

Apply the updated [Caddy site](../server/deploy/poros-cloudflare.Caddyfile) with the production
runbook's installer so access logs omit the callback query string. Keep the callback uncached
and allow outbound HTTPS from the API container to Google's OAuth and Calendar endpoints.

## Connect and verify both directions

1. With a Poros bearer access token, call the connect endpoint and open the returned
   `authorizationUrl` in a browser. Approve access with the intended Google account. The callback
   returns HTTP 202 after saving the connection and queueing the first sync.

   ```sh
   curl -fsS -H "Authorization: Bearer $POROS_ACCESS_TOKEN" \
     https://poros-api.jevoncl.com/api/integrations/google-calendar/connect
   ```

2. In Poros Android, create a timed event and a dated reminder, then run Cloud Sync. Confirm that
   both appear in Google Calendar and that the timed reminder occupies 30 minutes. Rename the
   event, sync again, and confirm Google updates the same event. Delete it and confirm Google
   removes it.
3. In Google Calendar, create a two-day all-day event. Run the next command or wait for the
   five-minute server poll, then pull Cloud Sync on Android. Confirm the event spans the same two
   calendar days. Repeat after editing and deleting it in Google Calendar. The manual endpoint
   returns HTTP 202 when it queues the run.

   ```sh
   curl -fsS -X POST -H "Authorization: Bearer $POROS_ACCESS_TOKEN" \
     https://poros-api.jevoncl.com/api/integrations/google-calendar/sync
   ```

If the verification fails, check `sync_status`, `last_error`, and `last_synced_at` in
`google_calendar_connections` for that user. A revoked or expired Google grant can be renewed
through the connect endpoint with the same Google account.

Google events created independently enter Poros as events. A Google event linked to an existing
Poros reminder continues to update that reminder's title, notes, and due time. Reminders without a
date have no Google event. Poros supports a subset of Google recurrence rules and skips unsupported
rules, individual recurrence exceptions, and special event types such as focus time and birthdays.

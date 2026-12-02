# Poros Cloud sync protocol

The sync endpoints require a bearer access token backed by an active device session.
Ownership and the originating device come from authentication. Each domain table
has an owner-scoped key, and composite foreign keys keep references within that
owner. The same seeded IDs can exist independently in different accounts.

`GET /v1/sync/summary` returns a committed `cursor` and live record counts by
kind. Counts and cursor share one database snapshot. Android uses this endpoint
to review a possible link before fetching records or starting an import.

## Push

Send `POST /v1/sync/push` with `{ operations, initialization? }`. A request can
carry at most 20 operations and 1 MiB. Operations run in order in one PostgreSQL
transaction. A rejection rolls back all new records, revisions, change rows and
receipts in the batch. Previously committed receipts still apply.

- Each operation has a lowercase UUID `operationId`, a `kind`, a stable string
  `id` and an `action`. A `put` carries the complete typed `data` object and
  `expectedRevision`. Use `null` for a new identity or the last known decimal
  revision string for an update. A `delete` requires the current revision string.
  Keep each operation ID and its original request durable until acknowledged.
- Records follow Android field names and nullable fields. Dates use epoch days,
  instants use epoch milliseconds, and the wire format supports years 1–9999.
  Monetary amounts and opening balances use exact signed 64-bit minor units
  serialized as decimal strings. The server performs no currency conversion.
  Money, budgets and subscriptions retain their Android currency and date
  semantics, including already-stored historical budget intervals on import.
- Kinds are `accounts`, `categories`, `entries`, `budgets`, `subscriptions`,
  `subscriptionPayments`, `events`, `reminders`, `reminderCompletions` and
  `libraryItems`. Accounts and categories are archived, and subscriptions are
  deactivated. A normal expense referencing an unused `poros:budget:<currency>`
  ID creates the internal account in the same transaction. This account is
  reserved for budget-only expenses and excluded from real balance projections.
- A `subscriptionPayments` operation uses `record`, `correct` or `undo`.
  `record` takes `data` containing the plan ID, due epoch day and new entry ID
  (`subscriptionId`, `dueEpochDay`, `entryId`), as well as `expense` and
  `expectedSubscriptionRevision`. `correct` takes the full `expense`, the payment
  `expectedRevision` and `expectedEntryRevision`. It preserves the IDs and updates the
  linked expense. `undo` takes the payment `expectedRevision`, `expectedEntryRevision`
  and `expectedSubscriptionRevision`. Recording and undoing also update the plan
  when its renewal state changes. Ordinary entry operations reject changes to
  linked expenses. Earlier financial versions remain in the change history.
- Event and reminder payloads carry the Android series `revision` in addition to
  the server's outer record revision. For regular writes, new series start at
  zero and edits that change the schedule advance the series revision by one.
  A completion's `id` is the unpadded base64url UTF-8 reminder ID followed by
  `.<seriesRevision>.<occurrenceEpochDay>`. A current occurrence can be completed
  again after undo by supplying the exact tombstone revision. Other deleted IDs
  stay deleted. Deleting a reminder records tombstones for its completion history
  in the same push.

A successful push returns `{ cursor, results }`. Each result contains its
`operationId`, the primary record's resulting `revision`, and the last change
`cursor` from that operation. An identical retry returns the original result
even after later writes or across devices. The top-level cursor reflects the
account's committed position. It does not acknowledge downloaded changes.
Reusing an ID with a different operation returns HTTP 409 `operation_id_reused`.
Stale expectations return HTTP 409 `revision_conflict` with the caller-visible
record revision and tombstone status. Other domain conflicts return a short error
code and include the failing operation ID when the failure is specific to one
operation. Fetch changes and resolve the conflict before issuing a new operation.

## Pull

Call `GET /v1/sync/pull?after=0&limit=50` for the first page. Cursors are decimal
strings. `limit` defaults to 50 and accepts 1–100. The response contains `cursor`,
`through`, `more` and `changes`. Every change has `cursor`, `commitCursor`,
`kind`, `recordId`, `revision` and `data`. Null `data` is a deletion tombstone.

Page with the returned `cursor` as `after` and carry the original `through` until
`more` is false. Begin the next window by omitting `through`. The first window
from zero can rebuild the cloud snapshot by replaying its changes in order.
Changes with the same `commitCursor` are one committed push. A page can end
inside that group. Buffer the group and advance the applied checkpoint only
after applying it atomically. On interruption, resume from that checkpoint or
from durable staging. The push cursor is never a substitute for a pull checkpoint.

Every push locks the account's `sync_state` row before allocating positions and
holds the lock through commit. A later writer cannot publish a higher position
first. Pull captures a committed watermark in a repeatable-read transaction and
filters all pages to that boundary. Change rows, operation receipts and
tombstones have no automatic expiry in this phase. Any future retention policy
must define when a device needs a new snapshot and which old mutations can still
be retried safely.

## First-time linking

- **Local empty, cloud populated** — Replay pull from zero through a fixed
  watermark into an empty local dataset. Continue from its applied cursor.
- **Local populated, cloud empty** — Save a generated initialization UUID,
  operation UUIDs and import progress locally. Begin pushing batches with
  `initialization: { id, complete: false }`. Upload referenced accounts and
  categories before entries, budgets and subscriptions, then upload existing
  payment links via `subscriptionPayments.import` with `data`. Upload reminders
  before completion history. Archived references and historical payments can
  be imported as they exist in the backup. Retry using the same IDs and mark
  the final batch `complete: true`, or send an empty final batch. Pulls and other
  pushes wait until finalization. Initialization opens only at cursor zero.
- **Both populated** — Stop and present an explicit reconciliation choice in the
  future client. The server rejects starting a new initialization on an account
  with existing change history. Phase 6.3 must handle matching seeded IDs and
  abandoned imports whose local initialization ID has been lost.

Phase 6.3 also needs a durable Android outbox and pull checkpoint, local
transaction grouping for payments and dependent changes, and conflict review
that preserves unsent changes through sign-out and restore. Library artwork,
notification delivery state and preference sync remain device-local.

# Poros Cloud Android sync engine

Phase 6.3B provides replication for a dataset with an explicit binding. Ordinary
app operation and cloud sign-in create no binding. The only binding callers in
this phase are isolated tests. The engine checks the bound origin and server
user UUID inside the existing cloud session mutex before granting a sync
transport. Account changes and sign-out leave the bound dataset, outbox and
staged data available to its owner.

## Local persistence

Room 5 → 6 adds five metadata tables and keeps the existing domain tables.
The singleton binding stores owner, origin, dataset ID, checkpoints and last
successful sync. Outbox groups store their immutable request and expected
effects. Indexed group references track dependencies, and separate revision and
inbox tables keep server versions, partial pulls and unresolved remote state.

The Money, Subscription, Schedule and Library DAOs capture their sync intent
inside the same Room transaction as each write. Quick Expense uses the Money
DAO for both recording and Undo. Transfers use one entry. Payment recording,
correction and undo use the server's compound actions, with any newly created
budget-only account in the same push. Local-only settings, alerts configuration,
artwork and widget state stay out of the protocol.

The portable backup format is still v4. Exports carry domain records as before.
Replacing a bound dataset from backup is blocked pending the explicit recovery
workflow in Phase 6.3C. Local-only restores retain their existing behavior.

## Push and pull

- Each outgoing transaction is one push. The persisted operation UUIDs, payloads
  and expected revisions survive retries, including a lost response after the
  server commits. Unsent edits anchor to known or preceding projected revisions.
  A dependent group waits until the earlier receipt has been observed in the
  feed. Oversized or incompatible groups remain available for review.
- A push receipt identifies the matching commit group. The client pulls that
  group and checks the server's data and revisions against the expected effects.
  Matching receipts update revisions while preserving newer optimistic edits.
  A different effect is retained for review.
- The fetched cursor and fixed watermark commit with each staged page. The
  contiguous applied cursor advances only past groups applied locally or
  reconciled with their own receipt. A page ending inside a group leaves that
  group invisible in the domain tables until all its changes arrive. Pull
  applies a complete group in Room's foreign-key order as sent by the feed,
  with exact amounts and tombstones. The remote apply path bypasses outbox
  capture and uses normal Room invalidation.
- Server rejections and overlapping inbound changes retain the original local
  intent, server details or staged payload, and group identity. Read-only
  references to common records do not conflict with each other. Unrelated
  operations can proceed while conflicting or dependent groups wait for review.

WorkManager schedules unique network-constrained work at startup, on return to
the foreground, after durable local changes and when the matching account
reconnects. An internal trigger uses the same queue. Each worker does bounded
work and uses exponential backoff on transient failures. Without a valid
binding and session no cloud data requests are sent.

Phase 6.3C owns first-time linking, explicit reconciliation of populated
datasets, review and replay of preserved conflicts, and recovery decisions for
replacing or disconnecting a bound dataset.

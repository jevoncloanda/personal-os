# Poros Cloud sync readiness

The Android model already persists stable string IDs. Most new records use UUIDs.
Seeded categories and internal budget accounts have deterministic IDs, so IDs can
repeat across independent users and installations. Money and most related rows
lack mutation timestamps or history. Schedule revisions describe recurrence
changes, and Library timestamps are device-generated. Neither is a sync cursor.

| Area | Existing behavior to preserve |
| --- | --- |
| Money | Entries link to accounts and categories with restricted deletes. Corrections update the same entry ID and deletes remove the row. Balances derive from opening balances and same-currency ledger entries in integer minor units. |
| Accounts and categories | Real accounts and editable categories can be archived. The internal `poros:budget:<currency>` account is identified by its reserved ID and marker. It contributes expenses to budgets and stays outside real balances. |
| Budgets | A stable ID identifies each budget. The DAO enforces non-overlapping periods for the same currency and category scope, including uncategorized budgets. Legacy intervals can be edited in place. Deletes remove the row. |
| Subscriptions | Plans can be deactivated. Payments link a plan and an expense with restricted FKs, one payment per plan occurrence and one payment per entry. Recording, correcting and undoing a payment group the ledger and subscription changes in a Room transaction. |
| Schedule | Events and reminders store bounded recurrence with zone and date semantics. Completion keys combine reminder ID, series revision and occurrence day. Deleting a parent cascades to dependent completions and alert preferences. Delivery state is local and derived. |
| Library | Stable IDs and per-kind provider identity support deduplication. Local added/updated timestamps describe item history. Deleting a record removes the row. Cover paths point to device-local files. |
| Preferences and backups | UI, widget and notification settings are device choices by default. Backup v4 reads v1–v3 and validates then atomically replaces Room data. It carries domain IDs, recurrence completions and record-level alert preferences. Cover files/paths and delivery state are excluded. A restore is a local replacement, not an instruction to delete cloud data. |

## Protocol for Phase 6.2

- Scope each table and query to the authenticated user. Use typed domain tables with
  `(user_id, record_id)` keys and composite FKs for user-owned relationships.
  Preserve existing string IDs and serialize signed 64-bit money as decimal strings.
  Phase 6.1 enforces ownership through session-scoped application queries and
  database keys. Revisit row-level security if additional database access paths
  need a database-enforced ownership boundary.
- Upload typed domain operations with client-generated UUIDs and expected record
  versions. Store receipts keyed by `(user_id, operation_id)` in the same transaction
  as the mutation. Identical retries return the recorded outcome across reinstalls.
  Reject reuse with a different payload. Recording or undoing a subscription
  payment is one operation with atomic changes to all affected rows.
- Allocate monotonically increasing change positions through a per-user database
  counter locked until the transaction commits. Read changes in position order,
  with a snapshot watermark for bootstrap and bounded pages thereafter. Apply each
  page and save its cursor atomically on the client. Carry versioned tombstones
  so offline clients see deletes. A cursor older than retained history requires a
  new snapshot.
- Reject stale financial revisions and show the conflicting versions for review.
  Keep stable identities through corrections, check all related invariants and
  reject duplicate payment occurrences. Represent budget-only bookkeeping as an
  explicit domain distinction and keep real balances derived.
- For account linking, compare the local inventory to a consistent cloud snapshot
  and ask before importing or merging two populated datasets. Detect collisions
  for seeded IDs and show ambiguous matches. A fresh install signs in as a new
  session and starts from a snapshot. Keep unsent local changes through sign-out
  or restore and ask before reconciling them with cloud data.

Phase 6.2 must settle financial correction and audit semantics, linking and seed
deduplication rules, conflict UI, receipt/tombstone retention, and whether alert
preferences, other preferences or artwork should sync. Domain tables and sync
endpoints are deferred.

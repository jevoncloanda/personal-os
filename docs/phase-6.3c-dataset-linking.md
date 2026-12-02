# Poros DEV dataset linking

In Settings → Poros Cloud, sign in and choose **Review datasets**. This reads
local counts and an authenticated count-only cloud summary. Confirming a link
is a separate action.

| This device | Cloud account | Action |
| --- | --- | --- |
| Has records | Empty and has no sync history | Upload local records |
| Empty | Has records or previous sync history | Download the cloud dataset |
| Empty | Empty and has no sync history | Connect for future changes |
| Has records | Has records or previous sync history | Keep both datasets and export a local backup before reconciliation |

Unedited starter categories alone count as empty. Initial download can remove
those starter categories with no references before applying the cloud dataset.
Edited or additional categories count as local records. First-time linking is
available in Poros DEV. A previously linked installation resumes for the same
server origin and user UUID.

## Interrupted setup

An upload captures a validated portable snapshot and its import batches in one
Room transaction. It uses the portable snapshot limits. The saved identifiers
and exact request bodies can be replayed after a lost receipt or app restart.
Local edits during upload enter the normal outbox, which waits until the
server finalizes the snapshot. Once finalized, pull starts after the last
confirmed import receipt. A persisted import that the server rejects stays
paused with the local records and queued edits available for backup and recovery.

A download uses the reviewed cloud watermark. Room applies complete commit
groups while local saves continue. Initial setup finishes when the applied
checkpoint covers the reviewed watermark. Network errors and expired sessions
preserve progress. Sign in again with the same account to resume.

## Conflict review and backups

Standalone expense edits with consistent account and category references can
be reviewed side by side. **Keep local changes** queues a fresh operation
against the observed cloud revision. **Use cloud version** applies the staged
change through the same Room transaction path as normal sync. **Review later**
leaves both versions available. Linked payments, related queued operations,
deletions and other compound cases stay preserved for review.

Portable exports remain available. To restore a backup, use an unlinked
installation. A linked dataset has outbox and checkpoint history that a
portable restore cannot reconcile. For two populated datasets, use an empty
installation to access the cloud copy and keep a separate local export.

The DEV sync card shows status, pending changes, conflicts needing review and
last synchronization. Trusted device management and local or confirmed remote
sign-out share the existing session controls.

Phase 6.4 still needs separated deployment credentials and databases, an HTTPS
API origin, migration and rollback procedures, and a tested server backup and
restore process before production activation.

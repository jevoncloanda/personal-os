# Architecture

Phase 4 adds one shared Library DAO/model/ViewModel/editor for movies, series, games and books. LibraryDao extends ScheduleDao in the existing DAO chain; bounded Room queries return 60 collection rows plus one lookahead, four highlights per status and three recently updated active items for Today. Search/filter/sort and selection live in SavedStateHandle; editor drafts survive Activity recreation. No network client or backend is required. Room is v5 with an explicit 4→5 migration. Backup format 4 reads formats 1–3 and includes portable Library information while excluding private cover images. See [Phase 4 handover](phase-4-handover.md) for semantics, provider decisions and actual proof.

## Phase 3 scheduling and shared alerts

`ScheduleDao` extends the existing DAO chain. Events/reminders keep their original identities and timestamp fields, with notes, reminder zone/date-only semantics and schedule revisions added by Room 3→4. `reminder_completions` uniquely records reminder/revision/nominal-date completion. Schedule edits preserve old history while starting a new revision; title/notes changes preserve occurrence identity. One-off completion stays on the reminder. Legacy repeating-template completion means its first occurrence, not every future occurrence.

`ScheduleModel` owns direct calendar seeking, bounded event/reminder projections and explicit DST gap/overlap behavior. Subscriptions delegate calendar seeking to the same helper and Schedule calls existing `upcomingRenewals`. `ScheduleViewModel` reads coherent Room ranges; dated, overdue and undated reminder candidates are bounded separately so old completed history cannot hide current work. Today carries exact occurrence keys and observes completion invalidation. Schedule offers agenda and month selection; editors and notification settings reuse the existing native design system.

One shared `alert_preferences` table has exactly one event/reminder/subscription owner, enforced by DAO/backup validation and real foreign keys. `LocalAlerts` reconciles next alerts against Room, using a private nonportable `alert_state` ledger and a single stable inexact AlarmManager wakeup. Explicit immutable broadcast/activity PendingIntents carry stable identities. Delivery revalidates current owners, revision, completion/payment and preferences. Runtime permission and channel checks precede posting. Source invalidation, app start/resume, boot/package replacement, time/zone broadcasts and restore drive reconciliation; no continuously running service or exact-alarm permission is used. Restore clears derived runtime state atomically and invalidation rebuilds it. There is no transaction spanning SQLite and Android NotificationManager; stable tags/onlyAlertOnce reduce replay effects but are not a universal exactly-once delivery guarantee.

Backup format 3/schema mapping 4 includes completion history and notification preferences, with explicit readers for formats 1 and 2. OS alarm identities, notification receipts and device permission state are excluded. Old all-day/date-only calendar meaning derives in the stored zone; timed recurrence retains wall-clock times in that zone. Full policies and actual verification are recorded in [Phase 3 handover](phase-3-handover.md). Prior phase sections below remain historical where superseded.

## Phase 2 subscriptions

`SubscriptionDao` extends `MoneyDao` and is inherited by `PersonalDao`. It owns subscription validation, occurrence uniqueness, expense/payment-link transactions, correction and undo. Recording delegates to the ordinary ledger writer inside the same Room transaction; corrections temporarily detach/reinsert the same link within that transaction. Direct Money edit/delete stays blocked for linked expenses, with a route hint. No shadow balance or automatic debit exists.

Room v3 adds description/notes and nullable account/category foreign keys through explicit 2→3 ALTER statements; 1→2 remains registered. Account currency changes are also blocked while referenced by a subscription. Archiving preserves references but new payments require active accounts/categories. `SubscriptionModel` owns anchored dates, bounded forecast generation and exact rational cost equivalents. `SubscriptionViewModel` observes subscription/payment/ledger/catalog invalidation. Today observes payment links too and shows at most four unpaid approaching/overdue renewals. Navigation keeps subscriptions under Money; Quick Add opens its real editor.

Backup format 2/schema mapping 3 includes every added field and validates references. Format 1/schema mapping 2 remains readable with empty description/notes and null defaults. Expanded subscription text participates in the snapshot preflight. Restore clears subscriptions before their account/category parents, retaining FK enforcement and the single replacement transaction. Phase 1.7 sections below describe the prior version; current compatibility and verification are in [Phase 2 handover](phase-2-handover.md).

## Phase 1.7 backup and recovery

`BackupStore` owns the single-Room consistency boundary. A bounded `BackupDao` snapshot reads all nine persisted tables in one transaction. Restore validates the full historical dataset before clearing anything, then deletes children before parents and inserts parents before children in one `withTransaction`, with foreign keys enabled. Failed inserts/cancellation roll back the whole replacement. Room invalidation refreshes existing Money and Today projections after commit; no process restart is required. Schema remains v2 with the existing nondestructive 1→2 migration.

`BackupCodec` explicitly maps the version-1 application-owned JSON contract, independently of Room file paths and entity reflection. `BackupJson` uses Gson's strict streaming reader with document/depth/node/text/record limits and an explicit canonical writer. SHA-256 covers the canonical envelope excluding its integrity field. This detects accidental changes but authenticates no author and encrypts nothing. `BackupData` validates the complete historical graph and exact BigInteger aggregate/balance bounds, allowing archived references and existing legacy budget intervals. Current editor-only selection restrictions are not imposed on historical restore.

`BackupViewModel` runs provider/database/codec work off the main thread. SAF create/open contracts in `BackupScreen` supply transient document access without broad permissions. Preview is held in memory; process death requires reselecting/revalidating and confirming again. Export cleanup is owned before cancellable IO dispatch; cleanup and terminal feedback have a noncancelable boundary. If a provider refuses deletion, the UI explicitly reports possible incomplete output. The confirmed database commit is noncancelable from the UI; process interruption still has SQLite's atomic old-or-new outcome. Cancellation of reading/export remains available. No cross-store transaction is claimed: appearance DataStore preferences are deliberately excluded and unchanged.

Debug-only nonexported `BackupReviewActivity` and `BackupFailureProvider` use disposable in-memory data/private cache and do not access `PersonalOsApplication.database`. They support actual SAF round-trip and provider-failure tests without replacing live personal records. Production entry is Settings → Backup & restore. See [Phase 1.7 handover](phase-1.7-handover.md) for the exact format, limits and executed evidence. Automatic Android backup remains disabled.

## Phase 1.6 visual-system refinement

Theme.kt now owns a complete Inter-based Material type scale, loading one bundled variable TTF with explicit weight/optical-size instances. AppIcons.kt owns the small licensed native-vector outline subset; no icon runtime dependency or network font loading is introduced. The unused extended Material icon dependency was removed. VisualSystem.kt retains the shared tone/border approach and focused-window system-bar policy, with quieter panel elevation and smaller decorative badges. Money's composition, tabs, native choices and navigation proportions consume these shared roles. No persistence, schema, financial command, calculation or formatter changed in this phase.

## Phase 1.5 presentation extension

No financial schema/write invariant changed. `MoneyPresentation.kt` owns pure currency-separated active balance totals and category chart slices. Presentation-only balance aggregation uses BigInteger so multiple valid Long account balances cannot wrap when combined; storage stays Long minor units. A month-bounded SQL GROUP BY supplies actual expense-category totals in the same transactional Money snapshot. The chart uses all selected-currency spending as its denominator, with a tail grouped as Other categories, and does not fabricate a trend line.

`VisualSystem.kt` supplies the shared atmosphere, frosted-looking native panels, icon badges, adaptive ledger rows and progress treatment. Native Material components retain interaction behavior. Static gradients and alpha surfaces approximate frosting without backdrop blur or continuous GPU effects. Theme secondary roles can follow wallpaper; blue primary and atmosphere stay fixed. Formatting remains centralized in `TodayModel.kt`, with currency-aware default locales and explicit locale overrides; no stored record is relabeled or converted.

## Phase 1 financial ownership

`PersonalDao` inherits the concrete Money operations in `MoneyDao`. All account/category/entry/budget editor writes go through transactional validation there. A transfer remains one row. `MoneyViewModel` owns filters, save/error state and commands; `MoneyScreen` renders overview/history/accounts/budgets/categories with focused full-screen native editors. SavedStateHandle retains month and filters; saveable draft fields survive Activity recreation. Cancel/Back dismisses a draft without a write.

`MoneyQueries.kt` uses Room invalidation flows and `withTransaction` to read each complete financial snapshot consistently. SQL computes balances, month totals and budget spending; no ledger table is collected into Compose. History is month-bounded and fetched 51 rows at a time (50 visible plus next-page detection). Account/category catalogs remain full metadata lists. Today reads one exact-calendar-month overall budget, bounded schedule/reminder/forecast/library lists and its expense sum in one transaction. Its clock rebuilds the date bounds every 30 seconds. Nonfinancial Phase 0 observation methods remain for compatibility/tests, but the personal Today path no longer combines unrelated full-table flows.

Money operations deliberately retain a checked lifetime currency/kind aggregate and checked per-account inflow/outflow sums before committing. This conservative signed-64-bit aggregate limit prevents SQLite integer overflow in later projections. It scans financial aggregates on writes; very large ledgers should replace these integrity scans with tested incremental totals before claiming high-volume performance. No benchmark or background widget optimization is claimed.

Room is version 2 with explicit `MIGRATION_1_2`; both exported schemas are retained. The sections below describe the original foundation where noted; the Phase 1 handover records current executed checks.

## Foundation shape

One Gradle app module, organized by responsibility. `MainActivity` enables edge-to-edge and creates the Compose tree. `PersonalOsApplication` lazily owns one Room database and one DataStore. `TodayViewModel` owns lifecycle-aware state, current time, debug mode and retry. `TodayModel` contains pure aggregation/formatting rules. Composables render state and emit navigation/settings actions.

```text
MainActivity -> PersonalOsTheme -> PersonalOsApp -> TodayScreen
                                     |
                              TodayViewModel
                           /         |        \
                  PersonalDao   SettingsStore   debug DemoCatalog
                       |              |           (memory only)
                     Room          DataStore
```

The graph uses simple application ownership. Hilt is unnecessary for two local dependencies; add it when real composition complexity warrants it. There is no repository interface with one implementation, generic CRUD framework, domain service layer, or speculative multi-module build. Kapt generates Room code; its maintenance-mode tradeoff is acceptable for this bounded foundation, with KSP migration available later.

## State and failure boundaries

Room provides Flow queries; a small snapshot combines domain reads. Loading, ready and failure are explicit Today states. A retry resubscribes after storage/mapping errors. The database is never reset on failure. Kotlin integer overflow is checked in monetary sums so corrupted totals fail rather than wrap. DataStore handles read IO failures with system defaults; write failures produce a snackbar. Preferences are not financial truth.

Appearance mutations update one DataStore key per atomic edit (`setTheme`, `setDynamicColor`). UI callbacks pass the changed value, not a copied snapshot of both settings. This prevents a fast theme/color sequence from overwriting a choice that has not yet flowed back to Compose. A physical-device regression test covers concurrent independent edits; screenshot tests await the requested persisted combination before capture.

The clock refreshes while the UI is subscribed, every 30 seconds. Date and timezone are re-read each tick, covering midnight, time changes and daylight-saving transitions while active. This is adequate for a foreground overview, not an alarm engine. Room queries currently observe full tables; implement bounded SQL projections and atomic multi-query snapshots as datasets grow, before performance-sensitive widgets ship. One emitted snapshot can briefly mix independent Flow updates; no financial decisions or writes occur from it.

Debug fixtures live under `src/debug`; the release source set has an empty, unavailable catalog. No fixture has a DAO reference. Mode lives in SavedStateHandle, never in user storage. Personal mode reads the actual empty database; empty demo does not substitute the database. Application IDs differ so installed debug data cannot silently become release data.

## Navigation and background responsibilities

Navigation Compose owns the four primary routes and the Money/subscriptions child. Primary destination state is restored; system Back follows the back stack. Quick Add is a native sheet routing to foundation screens and explicitly explains that forms are not available yet. No fake save buttons or successful transaction claims.

Do not instantiate WorkManager merely as an unused dependency. V1 uses it for tolerant background reconciliation/widget refresh and notification preparation, with durable due records and unique work. Precise user-visible reminders need a separate AlarmManager/permission decision. Glance reads the same validated Room projections, never a ViewModel or fixture catalog.

## Compatibility and release boundaries

Compile/target SDK 36, min SDK 26; Gradle 8.14, AGP 8.11.1, Kotlin/Compose compiler 2.2.20; Compose BOM 2025.09.01; Room 2.8.1. These are pinned stable versions verified available, not a claim to be the newest release. JDK 21 runs Gradle; emitted JVM bytecode targets 17. Dependency upgrades need a clean build, Room schema review and smoke test.

Database version 1 exports JSON schema. No destructive fallback. Every schema change needs an explicit migration, old-data fixture, migration test, index/foreign-key checks and data-preservation proof. Don't downgrade installed user databases; roll back by forward-compatible application patch or tested export/restore, not a destructive database reset.

Future sync may use existing stable string IDs, but there is no outbox, remote API, timestamp conflict policy or tombstone machinery tonight. Design synchronization only with explicit ownership, deletion and conflict requirements. Offline correctness remains authoritative.

## Poros Web

### Web application

`web/` owns its pnpm lockfile, strict TypeScript configuration and Vite build.
`src/App.tsx` owns the shell and hash navigation, `src/styles.css` owns shared
appearance tokens, and `src/today/` renders projections of the signed-in account.
The web logo is a 96 px resize of the approved Android in-app mark. Inter ships
with the build. Browser storage holds appearance and pending session-action
markers. Credentials and private records stay out of browser storage.

Run `pnpm --dir web install --frozen-lockfile` and `pnpm --dir web dev` from
the repository root. The preview needs no backend. For future API work, follow
the [local Poros Cloud workflow](../server/README.md#local-development).
Vite binds to loopback and forwards only `/api/v1/*` to the fixed DEV listener
at `127.0.0.1:3026`, stripping `/api`. Set `BROWSER_ORIGIN` on the DEV API to
the exact Vite origin. Sign-in and cloud sync use that proxy.

### Browser session

- Serve the future static build at `poros.jevoncl.com`. Caddy should route
  matching `/api/v1/*` requests before static handling and strip the `/api`
  prefix. Add browser-specific handlers to the existing Fastify service and
  reuse its principals, device sessions, rotation and database. Keep current
  Android bearer endpoints and the Android API hostname operational. Enable
  browser cookie handling only on the verified web ingress.
- Use host-only `__Host-` cookies with `Secure`, `HttpOnly`, `Path=/` and
  `SameSite=Strict` for browser access and refresh credentials. Match server
  token and session lifetimes. Keep credentials out of JavaScript, browser
  storage and response bodies. Mark session and private API responses
  `Cache-Control: no-store` and bypass CDN caches for the API.
- Browser requests require the configured host and `X-Poros-Browser`. Mutations
  require the exact Origin, and a cross-origin fetch cannot add the header without
  CORS. Authenticated requests additionally bind to the verified device ID
  through `X-Poros-Session`, preventing old tabs from writing under new cookies.
  Use a restrictive CSP for the static app.
- Serialize login, refresh and logout across tabs with an origin-wide Web Lock.
  After acquiring it for refresh, first recheck the access session in case
  another tab already rotated the cookie. Publish only session-change signals
  over BroadcastChannel and revalidate on focus or resume. If a refresh response
  is lost, probe session state and require sign-in when ambiguous. The current
  server treats reuse of a consumed token as session revocation. Browsers
  without Web Locks and BroadcastChannel show the signed-out interface.
- Logout should revoke the browser device session and clear cookies even when
  access has expired, using a validated refresh credential to identify the
  session without rotating it. The existing device list and revocation model
  remain authoritative. On logout, revocation or account change, cancel
  outstanding requests, clear private state across tabs and discard late
  responses from the previous session.

### Synchronization and cache

- Start online-first with a disposable, memory-only snapshot keyed by verified
  account and session. Validate the identity before showing private records and
  rebuild from zero after reload. Confirm initial replay size with synthetic
  DEV data before adding persistent storage. An IndexedDB design would need
  account-isolated stores, authentication before reads and coordinated closure
  and purge on logout or account switch. Never cache private API data in a
  service worker or shared HTTP cache.
- Pull via the existing versioned contract. Hold `through` fixed across pages,
  apply each complete `commitCursor` group and tombstones atomically, then
  advance the applied cursor. Keep revision and cursor strings lossless.
  Preserve exact minor units and currency boundaries, budget date intervals,
  subscription payment/expense linkage, and schedule occurrence semantics.
  Renewals remain forecasts until a linked expense is recorded. [Sync contract](phase-6.2-sync.md) · [Money invariants](data-model.md#money-invariants)
- Prefer online saves with visible pending state. Keep the original operation
  ID and payload for an ambiguous retry in the active session. Pull after an
  acknowledgement. On a revision conflict, pull and show the server version
  beside the pending draft for explicit reconciliation. A revised save gets a
  new operation ID. Reload drops unresolved in-memory drafts, so subsequent
  sessions must reconcile against the server snapshot before offering a new save.
- Build schedule views from synced records. Keep the separate private calendar
  feed for external consumers and resolve any future export against the
  verified API origin. Feed URLs carry credentials and stay out of fixtures,
  browser storage, logs and analytics. [Calendar contract](phase-6.5-calendar.md)

If replays or interrupted saves prove costly, agree on the cache and outbox
lifecycle before introducing persistent private storage.

### Web domain and installation

- Today chooses an exact-month overall budget in the selected currency. Web
  arithmetic uses BigInt and ISO minor-unit precision. Money supports budget
  and expense editing. Subscription payments use the existing linked payment
  operations, including correction and undo.
- Schedule projects timed series in their stored zone and date-only records on
  their nominal dates. The Temporal polyfill provides Java-compatible gap and
  overlap behavior on browsers without native Temporal. Recurrence is sought
  from the anchor within the visible date window. Agenda supports a week or a
  month, with up to twelve overdue reminders from the last thirty days. Native
  device alerts, Library artwork and provider lookups remain outside web sync.
- The installable production build registers a worker that precaches a versioned
  allowlist of public shell files. It leaves API requests on the network. Private
  records and pending writes stay in tab memory. Reloading offline shows the
  sign-in screen once session restoration fails.

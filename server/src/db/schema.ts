import { sql } from 'drizzle-orm';
import {
  boolean,
  char,
  check,
  index,
  pgEnum,
  pgTable,
  timestamp,
  text,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';

const instant = (name: string) => timestamp(name, { withTimezone: true, precision: 3 });

export const accountStatus = pgEnum('account_status', ['active', 'disabled']);

export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  email: varchar('email', { length: 254 }).notNull().unique(),
  passwordHash: varchar('password_hash', { length: 255 }).notNull(),
  status: accountStatus('status').notNull().default('active'),
  createdAt: instant('created_at').notNull().defaultNow(),
}, (table) => [
  check('users_normalized_email', sql`${table.email} = lower(btrim(${table.email}))`),
]);

export const deviceSessions = pgTable('device_sessions', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  deviceName: varchar('device_name', { length: 80 }).notNull(),
  createdAt: instant('created_at').notNull().defaultNow(),
  lastUsedAt: instant('last_used_at').notNull().defaultNow(),
  expiresAt: instant('expires_at').notNull(),
  revokedAt: instant('revoked_at'),
}, (table) => [
  index('device_sessions_owner_active_idx').on(table.userId, table.revokedAt, table.expiresAt),
  index('device_sessions_expiry_idx').on(table.expiresAt),
]);

export const refreshTokens = pgTable('refresh_tokens', {
  digest: char('digest', { length: 64 }).primaryKey(),
  sessionId: uuid('session_id').notNull().references(() => deviceSessions.id, { onDelete: 'cascade' }),
  consumedAt: instant('consumed_at'),
}, (table) => [
  index('refresh_tokens_session_idx').on(table.sessionId),
  uniqueIndex('refresh_tokens_current_session_idx').on(table.sessionId)
    .where(sql`${table.consumedAt} IS NULL`),
]);

export const calendarSubscriptions = pgTable('calendar_subscriptions', {
  userId: uuid('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  includeEvents: boolean('include_events').notNull().default(true),
  includeReminders: boolean('include_reminders').notNull().default(true),
  includeRenewals: boolean('include_renewals').notNull().default(false),
  tokenDigest: char('token_digest', { length: 64 }).unique(),
  encryptedToken: text('encrypted_token'),
  createdAt: instant('created_at').notNull().defaultNow(),
}, (table) => [
  check('calendar_token_pair', sql`(${table.tokenDigest} IS NULL) = (${table.encryptedToken} IS NULL)`),
]);

export const googleCalendarConnections = pgTable('google_calendar_connections', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().unique().references(() => users.id, { onDelete: 'cascade' }),
  googleSubject: text('google_subject').notNull(),
  calendarId: text('calendar_id').notNull().default('primary'),
  accessToken: text('access_token').notNull(),
  refreshToken: text('refresh_token').notNull(),
  tokenExpiresAt: instant('token_expires_at').notNull(),
  syncToken: text('sync_token'),
  lastSyncedAt: instant('last_synced_at'),
  syncStatus: text('sync_status').$type<'idle' | 'syncing' | 'error'>().notNull().default('idle'),
  lastError: text('last_error'),
  createdAt: instant('created_at').notNull().defaultNow(),
  updatedAt: instant('updated_at').notNull().defaultNow(),
}, (table) => [
  check('google_calendar_sync_status', sql`${table.syncStatus} IN ('idle', 'syncing', 'error')`),
]);

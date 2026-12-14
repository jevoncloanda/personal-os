import { and, eq, or } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import type pg from 'pg';
import { activeSession } from '../auth/sessions.js';
import { decryptToken, encryptToken } from '../calendar/tokens.js';
import type { GoogleCalendarConfig } from '../config.js';
import type { Database } from '../db/client.js';
import { deviceSessions, googleCalendarConnections as connections, users } from '../db/schema.js';
import { syncRecords, syncState } from '../db/sync-schema.js';
import { createGoogleClient, GoogleApiError, type TokenResponse } from './google.js';
import { applyGoogleEvent, pullGoogleEvents, reconcileGoogleEvents } from './inbound.js';
import { pushGoogleSchedules } from './outbound.js';

const intervalMillis = 5 * 60_000;
type Connection = typeof connections.$inferSelect;

export function createGoogleCalendarSync(
  db: Database,
  pool: pg.Pool,
  config: GoogleCalendarConfig,
  signingKey: Buffer,
  warn: (message: string) => void,
  request = fetch,
) {
  const client = createGoogleClient(config, signingKey, request);
  const shutdown = new AbortController();
  const queue = new Map<string, boolean>();
  let timer: NodeJS.Timeout | undefined;
  let draining: Promise<void> | undefined;
  let listing: Promise<void> | undefined;

  async function withUserLock<T>(userId: string, action: (lockedDb: Database) => Promise<T>) {
    const connection = await pool.connect();
    let locked = false;
    let discard = false;
    const key = 'poros-google-calendar:' + userId;
    const onError = () => { discard = true; };
    connection.on('error', onError);
    try {
      const result = await connection.query<{ locked: boolean }>(
        'select pg_try_advisory_lock(hashtextextended($1, 0)) as locked', [key],
      );
      locked = result.rows[0].locked;
      return locked ? await action(drizzle(connection)) : undefined;
    } finally {
      try {
        if (locked && !discard) {
          await connection.query('select pg_advisory_unlock(hashtextextended($1, 0))', [key]);
        }
      } catch {
        discard = true;
      } finally {
        connection.off('error', onError);
        connection.release(discard);
      }
    }
  }

  const tokenContext = (userId: string, type: 'access' | 'refresh') =>
    `google-calendar:${userId}:${type}`;

  function storedTokens(userId: string, tokens: TokenResponse, previousRefresh?: string) {
    const refreshToken = tokens.refresh_token
      ? encryptToken(config.encryptionKey, tokenContext(userId, 'refresh'), tokens.refresh_token)
      : previousRefresh;
    if (!refreshToken) throw new Error('Google did not issue an offline refresh token');
    return {
      accessToken: encryptToken(config.encryptionKey, tokenContext(userId, 'access'), tokens.access_token),
      refreshToken,
      tokenExpiresAt: new Date(Date.now() + tokens.expires_in * 1000),
      updatedAt: new Date(),
    };
  }

  async function getValidAccessToken(
    lockedDb: Database, row: Connection, forceRefresh = false,
  ) {
    if (!forceRefresh && row.tokenExpiresAt.getTime() > Date.now() + intervalMillis) {
      return decryptToken(config.encryptionKey, tokenContext(row.userId, 'access'), row.accessToken);
    }
    const refreshToken = decryptToken(config.encryptionKey, tokenContext(row.userId, 'refresh'), row.refreshToken);
    const tokens = await client.refresh(refreshToken);
    await lockedDb.update(connections).set(storedTokens(row.userId, tokens, row.refreshToken))
      .where(eq(connections.id, row.id));
    return tokens.access_token;
  }

  async function connectAccount(userId: string, sessionId: string, code: string, state: string) {
    return withUserLock(userId, async (lockedDb) => {
      const [session] = await lockedDb.select({ id: deviceSessions.id }).from(deviceSessions)
        .innerJoin(users, eq(deviceSessions.userId, users.id)).where(and(
          eq(deviceSessions.id, sessionId), eq(deviceSessions.userId, userId),
          activeSession(), eq(users.status, 'active'),
        ));
      if (!session) return 'unauthorized';
      const tokens = await client.exchange(code, state);
      const googleSubject = await client.account(tokens.access_token);
      return lockedDb.transaction(async (tx) => {
        await tx.insert(syncState).values({ userId }).onConflictDoNothing();
        await tx.select().from(syncState).where(eq(syncState.userId, userId)).for('update');
        const [old] = await tx.select().from(connections).where(eq(connections.userId, userId));
        if (old && old.googleSubject !== googleSubject) return 'account_mismatch';
        const data = storedTokens(userId, tokens, old?.refreshToken);
        await tx.insert(connections).values({ userId, googleSubject, ...data })
          .onConflictDoUpdate({ target: connections.userId, set: {
            ...data, syncStatus: 'idle', lastError: null,
          } });
        if (!old) {
          await tx.update(syncRecords).set({ googlePending: true }).where(and(
            eq(syncRecords.userId, userId), eq(syncRecords.deleted, false),
            or(eq(syncRecords.kind, 'events'), eq(syncRecords.kind, 'reminders')),
          ));
        }
        return 'connected';
      });
    });
  }

  async function syncGoogleCalendarForUser(userId: string, pull = true) {
    await withUserLock(userId, async (lockedDb) => {
      const [row] = await lockedDb.select({ connection: connections }).from(connections)
        .innerJoin(users, eq(users.id, connections.userId)).where(and(
          eq(connections.userId, userId), eq(users.status, 'active'),
        ));
      if (!row) return;
      const connection = row.connection;
      const where = eq(connections.id, connection.id);
      let lastError: string | null = null;
      // The session lock also lets this run recover a stale status after a process exits.
      await lockedDb.update(connections).set({ syncStatus: 'syncing', updatedAt: new Date() }).where(where);
      try {
        const [initialization] = await lockedDb.select().from(syncState).where(eq(syncState.userId, userId));
        if (initialization?.initializationId && !initialization.initializationComplete) return;
        let cursor = connection.syncToken;
        const run = async (accessToken: string) => {
          const api = client.events(accessToken, connection.calendarId);
          if (pull || !cursor) {
            const next = await pullGoogleEvents(api, cursor, async () => {
              cursor = null;
              await lockedDb.update(connections).set({ syncToken: null }).where(where);
            }, async (event) => {
              shutdown.signal.throwIfAborted();
              await applyGoogleEvent(lockedDb, userId, event);
            }, async (seen) => {
              await reconcileGoogleEvents(lockedDb, userId, api, seen, shutdown.signal);
            }, Date.now(), connection.lastSyncedAt !== null);
            await lockedDb.update(connections).set({ syncToken: next, lastSyncedAt: new Date() }).where(where);
            cursor = next;
          }
          await pushGoogleSchedules(lockedDb, userId, api, shutdown.signal);
        };
        const accessToken = await getValidAccessToken(lockedDb, connection);
        try {
          await run(accessToken);
        } catch (error) {
          if (!(error instanceof GoogleApiError) || error.status !== 401) throw error;
          const [current] = await lockedDb.select().from(connections).where(where);
          await run(await getValidAccessToken(lockedDb, current, true));
        }
      } catch (error) {
        if (!shutdown.signal.aborted) {
          lastError = error instanceof GoogleApiError ? error.message : 'Calendar sync could not finish';
          warn(lastError);
        }
      } finally {
        await lockedDb.update(connections).set({
          syncStatus: lastError ? 'error' : 'idle',
          lastError: shutdown.signal.aborted ? connection.lastError : lastError,
          updatedAt: new Date(),
        }).where(where);
      }
    });
  }

  function enqueue(userId: string, pull = true) {
    if (shutdown.signal.aborted) return;
    queue.set(userId, pull || queue.get(userId) === true);
    draining ??= Promise.resolve().then(async () => {
      try {
        for (const [next, pullNext] of queue) {
          queue.delete(next);
          if (shutdown.signal.aborted) break;
          await syncGoogleCalendarForUser(next, pullNext).catch(() => warn('Google Calendar worker failed'));
        }
      } finally {
        draining = undefined;
      }
    });
  }

  function poll() {
    listing ??= db.select({ userId: connections.userId }).from(connections)
      .innerJoin(users, and(eq(connections.userId, users.id), eq(users.status, 'active')))
      .then((rows) => rows.forEach(({ userId }) => enqueue(userId)))
      .catch(() => warn('Could not list Google Calendar connections'))
      .finally(() => { listing = undefined; });
  }

  return {
    client,
    connectAccount,
    syncGoogleCalendarForUser,
    enqueue,
    start() {
      timer = setInterval(poll, intervalMillis);
      timer.unref();
      poll();
    },
    async stop() {
      clearInterval(timer);
      shutdown.abort();
      queue.clear();
      await Promise.all([listing, draining]);
    },
  };
}

export type GoogleCalendarSync = ReturnType<typeof createGoogleCalendarSync>;

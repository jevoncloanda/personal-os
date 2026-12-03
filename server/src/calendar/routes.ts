import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { and, eq, isNotNull, sql } from 'drizzle-orm';
import { Type } from 'typebox';
import { createAuthenticator } from '../auth/authenticate.js';
import { isBrowserRequest } from '../auth/browser.js';
import { createTokenService } from '../auth/tokens.js';
import type { Config } from '../config.js';
import type { Database } from '../db/client.js';
import { calendarSubscriptions as subscriptions, users } from '../db/schema.js';
import { calendarFeed } from './feed.js';
import { calendarDigest, issueCalendarToken, recoverCalendarToken } from './tokens.js';

const options = {
  includeEvents: Type.Boolean(),
  includeReminders: Type.Boolean(),
  includeRenewals: Type.Boolean(),
};
const settings = Type.Object({
  enabled: Type.Boolean(),
  ...options,
  feedPath: Type.Union([Type.String(), Type.Null()]),
  feedOrigin: Type.Optional(Type.String()),
});
const defaults = { includeEvents: true, includeReminders: true, includeRenewals: false };
const management = '/v1/calendar/subscription';
const limit = { rateLimit: { max: 30, timeWindow: '1 minute', groupId: 'calendar-management' } };

export const calendarRoutes: FastifyPluginAsyncTypebox<{
  config: Config; db: Database; calendarKey: Buffer;
}> = async (app, { config, db, calendarKey }) => {
  const authenticate = createAuthenticator(db, createTokenService(config.signingKey));
  const response = { 200: settings };
  const feedOrigin = config.publicHost
    ? `https://${config.publicHost}`
    : `http://127.0.0.1:${config.port}`;

  function describe(row: typeof subscriptions.$inferSelect | undefined, browser: boolean) {
    const token = row?.encryptedToken
      ? recoverCalendarToken(calendarKey, row.userId, row.encryptedToken)
      : null;
    return {
      includeEvents: row?.includeEvents ?? defaults.includeEvents,
      includeReminders: row?.includeReminders ?? defaults.includeReminders,
      includeRenewals: row?.includeRenewals ?? defaults.includeRenewals,
      enabled: token !== null,
      feedPath: token === null ? null : '/cal/' + token + '.ics',
      ...(browser && { feedOrigin }),
    };
  }
  app.addHook('onRequest', async (_request, reply) => {
    reply.header('Cache-Control', 'private, no-store').header('X-Robots-Tag', 'noindex, nofollow, noarchive');
  });

  app.get(management, { config: limit, schema: { response } }, async (request) => {
    const { userId } = await authenticate(request);
    const [row] = await db.select().from(subscriptions).where(eq(subscriptions.userId, userId));
    return describe(row, isBrowserRequest(request));
  });
  app.put(management, {
    config: limit,
    schema: { body: Type.Object(options, { additionalProperties: false }), response },
  }, async (request) => {
    const { userId } = await authenticate(request);
    const token = issueCalendarToken(calendarKey, userId);
    const [row] = await db.insert(subscriptions).values({ userId, ...request.body, ...token })
      .onConflictDoUpdate({
        target: subscriptions.userId,
        set: {
          ...request.body,
          tokenDigest: sql`coalesce(${subscriptions.tokenDigest}, excluded.token_digest)`,
          encryptedToken: sql`coalesce(${subscriptions.encryptedToken}, excluded.encrypted_token)`,
        },
      }).returning();
    return describe(row, isBrowserRequest(request));
  });
  app.post(management + '/regenerate', {
    config: limit,
    schema: { response: { ...response, 404: Type.Object({ error: Type.String() }) } },
  }, async (request, reply) => {
    const { userId } = await authenticate(request);
    const [row] = await db.update(subscriptions).set(issueCalendarToken(calendarKey, userId))
      .where(and(eq(subscriptions.userId, userId), isNotNull(subscriptions.tokenDigest))).returning();
    if (!row) return reply.code(404).send({ error: 'Not found' });
    return describe(row, isBrowserRequest(request));
  });
  app.delete(management, { config: limit, schema: { response } }, async (request) => {
    const { userId } = await authenticate(request);
    const [row] = await db.update(subscriptions).set({ tokenDigest: null, encryptedToken: null })
      .where(eq(subscriptions.userId, userId)).returning();
    return describe(row, isBrowserRequest(request));
  });

  app.get('/cal/:file', {
    config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
    schema: { params: Type.Object({ file: Type.String() }) },
  }, async (request, reply) => {
    reply.header('Referrer-Policy', 'no-referrer').header('X-Content-Type-Options', 'nosniff');
    const token = /^([A-Za-z0-9_-]{43})\.ics$/.exec(request.params.file)?.[1];
    if (!token) return reply.code(404).send({ error: 'Not found' });
    const feed = await db.transaction(async (tx) => {
      const [owner] = await tx.select({ subscription: subscriptions }).from(subscriptions)
        .innerJoin(users, eq(users.id, subscriptions.userId))
        .where(and(eq(subscriptions.tokenDigest, calendarDigest(token)), eq(users.status, 'active')));
      return owner ? calendarFeed(tx, owner.subscription) : null;
    }, { isolationLevel: 'repeatable read', accessMode: 'read only' });
    if (feed === null) return reply.code(404).send({ error: 'Not found' });
    if (feed === undefined) return reply.code(503).send({ error: 'Calendar exceeds feed limits' });
    return reply.type('text/calendar; charset=utf-8').send(feed);
  });
};

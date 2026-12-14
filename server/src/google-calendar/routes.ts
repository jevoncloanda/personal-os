import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { eq } from 'drizzle-orm';
import { Type } from 'typebox';
import { createAuthenticator } from '../auth/authenticate.js';
import { createTokenService } from '../auth/tokens.js';
import { googleCalendarPath, type Config } from '../config.js';
import type { Database } from '../db/client.js';
import { googleCalendarConnections as connections } from '../db/schema.js';
import type { GoogleCalendarSync } from './service.js';

const rateLimit = { max: 20, timeWindow: '1 minute' };

export const googleCalendarRoutes: FastifyPluginAsyncTypebox<{
  config: Config; db: Database; googleCalendar: GoogleCalendarSync;
}> = async (app, { config, db, googleCalendar }) => {
  const authenticate = createAuthenticator(db, createTokenService(config.signingKey));
  app.addHook('onRequest', async (_request, reply) => {
    reply.header('Cache-Control', 'no-store').header('Referrer-Policy', 'no-referrer');
  });

  app.get(googleCalendarPath + '/connect', { config: { rateLimit } }, async (request) => {
    const { userId, sessionId } = await authenticate(request);
    return { authorizationUrl: await googleCalendar.client.authorizationUrl(userId, sessionId) };
  });

  app.get(googleCalendarPath + '/callback', {
    config: { rateLimit },
    schema: { querystring: Type.Object({
      state: Type.String({ maxLength: 2048 }),
      code: Type.Optional(Type.String({ minLength: 1, maxLength: 2048 })),
      error: Type.Optional(Type.String({ maxLength: 128 })),
    }) },
  }, async (request, reply) => {
    const { state, code, error } = request.query;
    const principal = await googleCalendar.client.verifyState(state).catch(() => null);
    if (!principal || !code || error) {
      return reply.code(400).send({ error: 'Google Calendar authorization failed' });
    }
    try {
      const result = await googleCalendar.connectAccount(principal.userId, principal.sessionId, code, state);
      if (result === 'unauthorized') return reply.code(401).send({ error: 'Poros session expired' });
      if (result === 'account_mismatch') {
        return reply.code(409).send({ error: 'Authorize the Google account already linked to Poros' });
      }
      if (!result) return reply.code(409).send({ error: 'Calendar sync in progress. Reload to retry.' });
      googleCalendar.enqueue(principal.userId);
      return reply.code(202).type('text/plain').send('Google Calendar is connected. Initial sync is queued.');
    } catch {
      request.log.warn('Google Calendar authorization could not finish');
      return reply.code(502).send({ error: 'Could not complete Google Calendar authorization' });
    }
  });

  app.post(googleCalendarPath + '/sync', { config: { rateLimit } }, async (request, reply) => {
    const { userId } = await authenticate(request);
    const [row] = await db.select({ id: connections.id }).from(connections)
      .where(eq(connections.userId, userId));
    if (!row) return reply.code(404).send({ error: 'Google Calendar is not connected' });
    googleCalendar.enqueue(userId);
    return reply.code(202).send({ status: 'queued' });
  });
};

import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import type { FastifyReply } from 'fastify';
import { Type } from 'typebox';
import { createAuthenticator } from '../auth/authenticate.js';
import { createTokenService } from '../auth/tokens.js';
import type { Config } from '../config.js';
import type { GoogleCalendarSync } from '../google-calendar/service.js';
import type { Database } from '../db/client.js';
import { SyncConflict } from './conflict.js';
import { counter, pullQuery, pullResponse, pushBody, pushResponse } from './contract.js';
import { recordKinds } from './records.js';
import { pull, push, summarize } from './service.js';

const conflictResponse = Type.Object({
  error: Type.String(),
  operationId: Type.Optional(Type.String()),
  kind: Type.Optional(Type.Enum(recordKinds)),
  recordId: Type.Optional(Type.String()),
  revision: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  deleted: Type.Optional(Type.Boolean()),
});
const syncLimit = { max: 120, timeWindow: '1 minute', groupId: 'sync' };
const summaryResponse = Type.Object({
  cursor: counter,
  counts: Type.Array(Type.Object({
    kind: Type.Enum(recordKinds),
    count: Type.Integer({ minimum: 1 }),
  })),
});

function replyConflict(error: unknown, reply: FastifyReply) {
  if (!(error instanceof SyncConflict)) throw error;
  return reply.code(409).send({ error: error.code, ...error.details });
}

export const syncRoutes: FastifyPluginAsyncTypebox<{
  db: Database; config: Config; googleCalendar?: GoogleCalendarSync;
}> = async (
  app,
  { db, config, googleCalendar },
) => {
  const authenticate = createAuthenticator(db, createTokenService(config.signingKey));
  app.addHook('onRequest', async (_request, reply) => {
    reply.header('Cache-Control', 'no-store');
  });

  app.post('/sync/push', {
    bodyLimit: 1024 * 1024,
    config: { rateLimit: syncLimit },
    schema: { body: pushBody, response: { 200: pushResponse, 409: conflictResponse } },
  }, async (request, reply) => {
    const principal = await authenticate(request);
    try {
      const result = await push(db, principal, request.body);
      if (request.body.initialization?.complete || request.body.operations.some(
        ({ kind }) => kind === 'events' || kind === 'reminders',
      )) {
        googleCalendar?.enqueue(principal.userId, false);
      }
      return reply.send(result);
    } catch (error) {
      return replyConflict(error, reply);
    }
  });

  app.get('/sync/pull', {
    config: { rateLimit: syncLimit },
    schema: { querystring: pullQuery, response: { 200: pullResponse, 409: conflictResponse } },
  }, async (request, reply) => {
    const { userId } = await authenticate(request);
    try {
      return reply.send(await pull(db, userId, request.query));
    } catch (error) {
      return replyConflict(error, reply);
    }
  });

  app.get('/sync/summary', {
    config: { rateLimit: syncLimit },
    schema: { response: { 200: summaryResponse, 409: conflictResponse } },
  }, async (request, reply) => {
    const { userId } = await authenticate(request);
    try {
      return reply.send(await summarize(db, userId));
    } catch (error) {
      return replyConflict(error, reply);
    }
  });
};

import rateLimit from '@fastify/rate-limit';
import { sql } from 'drizzle-orm';
import Fastify, { LogController } from 'fastify';
import { Type } from 'typebox';
import { authRoutes } from './auth/routes.js';
import { browserRequestAllowed, isBrowserRequest } from './auth/browser.js';
import { calendarRoutes } from './calendar/routes.js';
import type { Config } from './config.js';
import type { connectDatabase } from './db/client.js';
import { googleCalendarRoutes } from './google-calendar/routes.js';
import { createGoogleCalendarSync } from './google-calendar/service.js';
import { syncRoutes } from './sync/routes.js';

export function createApp(config: Config, db: ReturnType<typeof connectDatabase>['db'], logger = true) {
  const app = Fastify({
    logger,
    logController: new LogController({ disableRequestLogging: true }),
    trustProxy: config.proxy ? [config.proxy] : false,
    bodyLimit: 4_096,
    requestTimeout: 15_000,
    ajv: { customOptions: { coerceTypes: false, removeAdditional: false } },
  });

  app.addHook('onRequest', async (request, reply) => {
    if (!isBrowserRequest(request)) return;
    reply.header('Cache-Control', 'no-store');
    if (!config.browserOrigin || !browserRequestAllowed(request, config.browserOrigin)) {
      return reply.code(403).send({ error: 'Browser request denied' });
    }
  });

  if (config.publicHost) {
    app.addHook('onRequest', async (request, reply) => {
      const peer = request.raw.socket.remoteAddress?.replace(/^::ffff:/, '');
      const path = request.routeOptions.url;
      const health = path === '/v1/health' || path === '/v1/ready';
      const permitted = health
        ? peer === '127.0.0.1' || peer === '::1'
        : peer === config.proxy && request.protocol === 'https' && (
          request.headers.host?.toLowerCase() === config.publicHost ||
          (isBrowserRequest(request) && path?.startsWith('/v1/'))
        );
      if (!permitted) return reply.code(404).send({ error: 'Not found' });
    });
  }

  app.addHook('onResponse', async (request, reply) => {
    request.log.info({
      method: request.method,
      route: request.routeOptions.url ?? 'unmatched',
      status: reply.statusCode,
      durationMs: reply.elapsedTime,
    }, 'Request complete');
  });

  app.setErrorHandler((error, request, reply) => {
    const status = typeof error === 'object' && error !== null && 'statusCode' in error
      ? error.statusCode
      : undefined;
    switch (status) {
      case 400:
      case 413:
      case 415:
        return reply.code(status).send({ error: 'Invalid request' });
      case 401:
        return reply.code(401).header('WWW-Authenticate', 'Bearer')
          .send({ error: 'Authentication failed' });
      case 404:
        return reply.code(404).send({ error: 'Not found' });
      case 409:
        return reply.code(409).send({ error: 'Registration failed' });
      case 429:
        return reply.code(429).send({ error: 'Too many requests' });
      default:
        request.log.error({ route: request.routeOptions.url }, 'Unhandled request failure');
        return reply.code(500).send({ error: 'Internal server error' });
    }
  });
  app.setNotFoundHandler((_request, reply) => reply.code(404).send({ error: 'Not found' }));
  app.register(rateLimit, { global: false });
  app.register(authRoutes, { prefix: '/v1', config, db });
  const googleCalendar = config.googleCalendar && createGoogleCalendarSync(
    db, db.$client, config.googleCalendar, config.signingKey, (message) => app.log.warn(message),
  );
  app.register(syncRoutes, { prefix: '/v1', config, db, googleCalendar });
  if (googleCalendar) {
    app.register(googleCalendarRoutes, { config, db, googleCalendar });
    app.addHook('onListen', async () => googleCalendar.start());
    app.addHook('preClose', () => googleCalendar.stop());
  }
  if (config.calendarKey) app.register(calendarRoutes, { db, config, calendarKey: config.calendarKey });

  const ok = Type.Object({ status: Type.Literal('ok') });
  app.get('/v1/health', { schema: { response: { 200: ok } } }, async () => ({ status: 'ok' }));
  app.get('/v1/ready', {
    schema: { response: { 200: ok, 503: Type.Object({ status: Type.Literal('unavailable') }) } },
  }, async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    try {
      await db.execute(sql`SELECT 1 FROM sync_state LIMIT 0`);
      if (config.calendarKey) await db.execute(sql`SELECT 1 FROM calendar_subscriptions LIMIT 0`);
      if (googleCalendar) await db.execute(sql`SELECT 1 FROM google_calendar_connections LIMIT 0`);
      return reply.send({ status: 'ok' });
    } catch {
      request.log.warn('Database readiness check failed');
      return reply.code(503).send({ status: 'unavailable' });
    }
  });

  return app;
}

import { createError } from '@fastify/error';
import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { and, desc, eq } from 'drizzle-orm';
import { Type } from 'typebox';
import type { Config } from '../config.js';
import type { Database } from '../db/client.js';
import { deviceSessions, users } from '../db/schema.js';
import { createAuthenticator, Unauthorized } from './authenticate.js';
import { browserRefresh, isBrowserRequest, setBrowserCookies } from './browser.js';
import { createCredentials, normalizeEmail } from './credentials.js';
import {
  capabilitiesResponse,
  deviceListResponse,
  deviceParams,
  loginBody,
  refreshBody,
  registerBody,
  tokenResponse,
  userResponse,
} from './schemas.js';
import { activeSession, revokeRefreshSession, revokeSession, rotateSession, startSession } from './sessions.js';
import { createTokenService, digestRefresh, uuidPattern } from './tokens.js';

const RegistrationConflict = createError('REGISTRATION_FAILED', 'Registration failed', 409);
const MissingDevice = createError('DEVICE_NOT_FOUND', 'Not found', 404);
const passwordLimit = { max: 10, timeWindow: '1 minute', groupId: 'password' };
const sessionLimit = { max: 60, timeWindow: '1 minute', groupId: 'session' };
const sessionIdPattern = new RegExp(uuidPattern);
const browserLogin = Type.Object({ deviceId: tokenResponse.properties.deviceId });
const loginResponse = Type.Union([tokenResponse, browserLogin]);
const browserIdentity = Type.Object({
  user: userResponse,
  deviceId: tokenResponse.properties.deviceId,
});

export const authRoutes: FastifyPluginAsyncTypebox<{ db: Database; config: Config }> = async (
  app,
  { db, config },
) => {
  const credentials = await createCredentials();
  const tokens = createTokenService(config.signingKey);
  const authenticate = createAuthenticator(db, tokens);

  app.addHook('onRequest', async (_request, reply) => {
    reply.header('Cache-Control', 'no-store');
  });

  app.get('/auth/capabilities', {
    schema: { response: { 200: capabilitiesResponse } },
  }, async (_request, reply) => reply.send({
    environment: config.environment === 'production' ? 'production' : 'development',
    registrationAllowed: config.allowRegistration,
    ...(config.calendarKey && { calendarSubscriptions: true as const }),
  }));

  if (config.allowRegistration) {
    app.post('/auth/register', {
      config: { rateLimit: passwordLimit },
      schema: { body: registerBody, response: { 201: loginResponse } },
    }, async (request, reply) => {
      const { body } = request;
      const email = normalizeEmail(body.email);
      const passwordHash = await credentials.hashPassword(body.password);
      const result = await db.transaction(async (tx) => {
        const [user] = await tx.insert(users).values({ email, passwordHash })
          .onConflictDoNothing({ target: users.email }).returning({ id: users.id });
        if (!user) throw new RegistrationConflict();
        const session = await startSession(tx, user.id, body.deviceName);
        return tokens.issue(user.id, session.sessionId, session.refreshToken);
      });
      if (isBrowserRequest(request)) {
        setBrowserCookies(reply, result);
        return reply.code(201).send({ deviceId: result.deviceId });
      }
      return reply.code(201).send(result);
    });
  }

  app.post('/auth/login', {
    config: { rateLimit: passwordLimit },
    schema: { body: loginBody, response: { 200: loginResponse } },
  }, async (request, reply) => {
    const { body } = request;
    const email = normalizeEmail(body.email);
    const [user] = await db.select({
      id: users.id,
      passwordHash: users.passwordHash,
    }).from(users).where(and(eq(users.email, email), eq(users.status, 'active')));
    const valid = await credentials.verifyPassword(body.password, user?.passwordHash);
    if (!valid || !user) throw new Unauthorized();

    const result = await db.transaction(async (tx) => {
      const [active] = await tx.select({ id: users.id }).from(users)
        .where(and(eq(users.id, user.id), eq(users.status, 'active'))).for('share');
      if (!active) throw new Unauthorized();
      const session = await startSession(tx, user.id, body.deviceName);
      return tokens.issue(user.id, session.sessionId, session.refreshToken);
    });
    if (isBrowserRequest(request)) {
      setBrowserCookies(reply, result);
      return reply.send({ deviceId: result.deviceId });
    }
    return reply.send(result);
  });

  app.post('/auth/refresh', {
    config: { rateLimit: sessionLimit },
    schema: { body: refreshBody, response: { 200: tokenResponse } },
  }, async ({ body }) => {
    const result = await rotateSession(db, digestRefresh(body.refreshToken));
    if (!result) throw new Unauthorized();
    return tokens.issue(result.userId, result.sessionId, result.refreshToken);
  });

  if (config.browserOrigin) {
    app.get('/auth/browser/session', {
      config: { rateLimit: sessionLimit },
      schema: { response: { 200: browserIdentity } },
    }, async (request) => {
      if (!isBrowserRequest(request)) throw new Unauthorized();
      const { user, sessionId } = await authenticate(request, true);
      return {
        user: { ...user, status: 'active' as const, createdAt: user.createdAt.toISOString() },
        deviceId: sessionId,
      };
    });

    app.post('/auth/browser/refresh', {
      config: { rateLimit: sessionLimit },
      schema: { response: { 200: browserLogin } },
    }, async (request, reply) => {
      if (!isBrowserRequest(request)) throw new Unauthorized();
      const refresh = browserRefresh(request);
      const expected = request.headers['x-poros-session'];
      if (!refresh || expected !== undefined &&
          (typeof expected !== 'string' || !sessionIdPattern.test(expected))) throw new Unauthorized();
      const result = await rotateSession(db, digestRefresh(refresh), expected);
      if (!result) throw new Unauthorized();
      setBrowserCookies(reply, await tokens.issue(result.userId, result.sessionId, result.refreshToken));
      return { deviceId: result.sessionId };
    });

    app.post('/auth/browser/logout', {
      config: { rateLimit: sessionLimit },
    }, async (request, reply) => {
      if (!isBrowserRequest(request)) throw new Unauthorized();
      const refresh = browserRefresh(request);
      const expected = request.headers['x-poros-session'];
      if (refresh && (typeof expected !== 'string' || !sessionIdPattern.test(expected))) {
        throw new Unauthorized();
      }
      if (refresh && typeof expected === 'string') {
        if (!await revokeRefreshSession(db, digestRefresh(refresh), expected)) throw new Unauthorized();
      } else if (typeof expected === 'string') {
        const { userId, sessionId } = await authenticate(request);
        await revokeSession(db, userId, sessionId);
      }
      setBrowserCookies(reply);
      return reply.code(204).send();
    });
  }

  app.post('/auth/logout', {
    config: { rateLimit: sessionLimit },
  }, async (request, reply) => {
    const { userId, sessionId } = await authenticate(request);
    await revokeSession(db, userId, sessionId);
    return reply.code(204).send();
  });

  app.get('/auth/me', {
    config: { rateLimit: sessionLimit },
    schema: { response: { 200: userResponse } },
  }, async (request) => {
    const { user } = await authenticate(request);
    return { ...user, status: 'active' as const, createdAt: user.createdAt.toISOString() };
  });

  app.get('/devices', {
    config: { rateLimit: sessionLimit },
    schema: { response: { 200: deviceListResponse } },
  }, async (request) => {
    const { userId, sessionId } = await authenticate(request);
    const devices = await db.select({
      id: deviceSessions.id,
      deviceName: deviceSessions.deviceName,
      createdAt: deviceSessions.createdAt,
      lastUsedAt: deviceSessions.lastUsedAt,
      expiresAt: deviceSessions.expiresAt,
    }).from(deviceSessions).where(and(eq(deviceSessions.userId, userId), activeSession()))
      .orderBy(desc(deviceSessions.lastUsedAt), deviceSessions.id);

    return devices.map((device) => ({
      ...device,
      current: device.id === sessionId,
      createdAt: device.createdAt.toISOString(),
      lastUsedAt: device.lastUsedAt.toISOString(),
      expiresAt: device.expiresAt.toISOString(),
    }));
  });

  app.delete('/devices/:deviceId', {
    config: { rateLimit: sessionLimit },
    schema: { params: deviceParams },
  }, async (request, reply) => {
    const { userId } = await authenticate(request);
    if (!await revokeSession(db, userId, request.params.deviceId)) throw new MissingDevice();
    return reply.code(204).send();
  });
};

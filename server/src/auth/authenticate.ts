import { createError } from '@fastify/error';
import { and, eq } from 'drizzle-orm';
import type { FastifyRequest } from 'fastify';
import type { Database } from '../db/client.js';
import { deviceSessions, users } from '../db/schema.js';
import { browserAccess, isBrowserRequest } from './browser.js';
import { activeSession, publicUser } from './sessions.js';
import { createTokenService } from './tokens.js';

export const Unauthorized = createError('UNAUTHORIZED', 'Authentication failed', 401);

export function createAuthenticator(db: Database, tokens: ReturnType<typeof createTokenService>) {
  return async (request: FastifyRequest, bootstrapBrowser = false) => {
    const match = /^Bearer ([A-Za-z0-9_.-]+)$/i.exec(request.headers.authorization ?? '');
    const browser = isBrowserRequest(request);
    const token = browser ? browserAccess(request) : match?.[1];
    if (!token) throw new Unauthorized();
    const principal = await tokens.verify(token).catch(() => undefined);
    if (!principal) throw new Unauthorized();
    if (browser && !bootstrapBrowser && request.headers['x-poros-session'] !== principal.sessionId) {
      throw new Unauthorized();
    }

    const [user] = await db.select(publicUser).from(deviceSessions)
      .innerJoin(users, eq(deviceSessions.userId, users.id))
      .where(and(
        eq(deviceSessions.id, principal.sessionId),
        eq(deviceSessions.userId, principal.userId),
        activeSession(),
        eq(users.status, 'active'),
      ));
    if (!user) throw new Unauthorized();
    return { ...principal, user };
  };
}

import { createError } from '@fastify/error';
import { and, eq } from 'drizzle-orm';
import type { FastifyRequest } from 'fastify';
import type { Database } from '../db/client.js';
import { deviceSessions, users } from '../db/schema.js';
import { activeSession, publicUser } from './sessions.js';
import { createTokenService } from './tokens.js';

export const Unauthorized = createError('UNAUTHORIZED', 'Authentication failed', 401);

export function createAuthenticator(db: Database, tokens: ReturnType<typeof createTokenService>) {
  return async (request: FastifyRequest) => {
    const match = /^Bearer ([A-Za-z0-9_.-]+)$/i.exec(request.headers.authorization ?? '');
    if (!match) throw new Unauthorized();
    const principal = await tokens.verify(match[1]).catch(() => undefined);
    if (!principal) throw new Unauthorized();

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

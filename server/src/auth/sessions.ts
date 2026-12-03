import { and, eq, gt, isNull, sql } from 'drizzle-orm';
import type { Database, DatabaseTransaction } from '../db/client.js';
import { deviceSessions, refreshTokens, users } from '../db/schema.js';
import { newRefreshToken, sessionLifetimeMs } from './tokens.js';

export const publicUser = {
  id: users.id,
  email: users.email,
  status: users.status,
  createdAt: users.createdAt,
};

export function activeSession() {
  return and(
    isNull(deviceSessions.revokedAt),
    gt(deviceSessions.expiresAt, sql`clock_timestamp()`),
  );
}

export async function startSession(tx: DatabaseTransaction, userId: string, deviceName: string) {
  const refresh = newRefreshToken();
  const [session] = await tx.insert(deviceSessions).values({
    userId,
    deviceName: deviceName.trim(),
    expiresAt: new Date(Date.now() + sessionLifetimeMs),
  }).returning({ id: deviceSessions.id });
  await tx.insert(refreshTokens).values({ digest: refresh.digest, sessionId: session.id });
  return { sessionId: session.id, refreshToken: refresh.token };
}

export async function rotateSession(db: Database, digest: string, expectedSession?: string) {
  return db.transaction(async (tx) => {
    // Serialize refresh, reuse detection and revocation on the same session row.
    const [session] = await tx
      .select({ id: deviceSessions.id, userId: deviceSessions.userId })
      .from(refreshTokens)
      .innerJoin(deviceSessions, eq(refreshTokens.sessionId, deviceSessions.id))
      .innerJoin(users, eq(deviceSessions.userId, users.id))
      .where(and(
        eq(refreshTokens.digest, digest),
        activeSession(),
        eq(users.status, 'active'),
        expectedSession ? eq(deviceSessions.id, expectedSession) : undefined,
      ))
      .for('update', { of: deviceSessions });
    if (!session) return undefined;

    // Read the token again after locking, because another refresh may have consumed it.
    const [token] = await tx.select({ consumedAt: refreshTokens.consumedAt })
      .from(refreshTokens).where(eq(refreshTokens.digest, digest));
    const now = new Date();
    if (token.consumedAt) {
      await tx.update(deviceSessions).set({ revokedAt: now }).where(eq(deviceSessions.id, session.id));
      return undefined;
    }

    const refresh = newRefreshToken();
    await tx.update(refreshTokens).set({ consumedAt: now }).where(eq(refreshTokens.digest, digest));
    await tx.insert(refreshTokens).values({ digest: refresh.digest, sessionId: session.id });
    await tx.update(deviceSessions).set({ lastUsedAt: now }).where(eq(deviceSessions.id, session.id));
    return { userId: session.userId, sessionId: session.id, refreshToken: refresh.token };
  }, { isolationLevel: 'read committed' });
}

export async function revokeSession(db: Database, userId: string, sessionId: string) {
  const [revoked] = await db.update(deviceSessions).set({ revokedAt: new Date() })
    .where(and(eq(deviceSessions.id, sessionId), eq(deviceSessions.userId, userId), activeSession()))
    .returning({ id: deviceSessions.id });
  return Boolean(revoked);
}

export async function revokeRefreshSession(db: Database, digest: string, sessionId: string) {
  const [matched] = await db.update(deviceSessions)
    .set({ revokedAt: sql`coalesce(${deviceSessions.revokedAt}, clock_timestamp())` })
    .where(and(
      eq(deviceSessions.id, sessionId),
      sql`exists (select 1 from ${refreshTokens}
        where ${refreshTokens.sessionId} = ${deviceSessions.id}
        and ${refreshTokens.digest} = ${digest})`,
    )).returning({ id: deviceSessions.id });
  return Boolean(matched);
}

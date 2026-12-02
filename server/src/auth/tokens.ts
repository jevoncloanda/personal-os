import { createHash, randomBytes } from 'node:crypto';
import { jwtVerify, SignJWT } from 'jose';

const accessSeconds = 600;
const issuer = 'poros-cloud';
const audience = 'poros-cloud-api';
const tokenType = 'at+jwt';
export const uuidPattern = '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
export const refreshPattern = '^[A-Za-z0-9_-]{43}$';
const uuid = new RegExp(uuidPattern);

export const sessionLifetimeMs = 30 * 24 * 60 * 60 * 1_000;

export function digestRefresh(token: string) {
  return createHash('sha256').update(token, 'ascii').digest('hex');
}

export function createTokenService(signingKey: Uint8Array) {
  return {
    async issue(userId: string, sessionId: string, refreshToken: string) {
      const accessToken = await new SignJWT({ sid: sessionId })
        .setProtectedHeader({ alg: 'HS256', typ: tokenType })
        .setIssuer(issuer)
        .setAudience(audience)
        .setSubject(userId)
        .setIssuedAt()
        .setExpirationTime(`${accessSeconds}s`)
        .sign(signingKey);
      return { accessToken, refreshToken, expiresIn: accessSeconds, deviceId: sessionId };
    },

    async verify(token: string) {
      const { payload } = await jwtVerify(token, signingKey, {
        algorithms: ['HS256'],
        issuer,
        audience,
        typ: tokenType,
        requiredClaims: ['sub', 'exp', 'iat', 'sid'],
      });
      if (!payload.sub || !uuid.test(payload.sub) ||
          typeof payload.sid !== 'string' || !uuid.test(payload.sid)) {
        throw new Error('Invalid token claims');
      }
      return { userId: payload.sub, sessionId: payload.sid };
    },
  };
}

export function newRefreshToken() {
  const token = randomBytes(32).toString('base64url');
  return { token, digest: digestRefresh(token) };
}

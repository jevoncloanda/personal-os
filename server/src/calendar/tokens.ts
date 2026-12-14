import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

export function calendarDigest(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

export function issueCalendarToken(key: Buffer, userId: string) {
  const token = randomBytes(32).toString('base64url');
  return { tokenDigest: calendarDigest(token), encryptedToken: encryptToken(key, userId, token) };
}

export function encryptToken(key: Buffer, context: string, token: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(context));
  const ciphertext = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString('base64url');
}

export function decryptToken(key: Buffer, context: string, encrypted: string) {
  const bytes = Buffer.from(encrypted, 'base64url');
  const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12));
  decipher.setAAD(Buffer.from(context));
  decipher.setAuthTag(bytes.subarray(12, 28));
  return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString('utf8');
}

export const recoverCalendarToken = decryptToken;

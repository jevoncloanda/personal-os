import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

export function calendarDigest(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

export function issueCalendarToken(key: Buffer, userId: string) {
  const token = randomBytes(32).toString('base64url');
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(userId));
  const ciphertext = Buffer.concat([cipher.update(token, 'ascii'), cipher.final()]);
  return {
    tokenDigest: calendarDigest(token),
    encryptedToken: Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString('base64url'),
  };
}

export function recoverCalendarToken(key: Buffer, userId: string, encrypted: string) {
  const bytes = Buffer.from(encrypted, 'base64url');
  const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12));
  decipher.setAAD(Buffer.from(userId));
  decipher.setAuthTag(bytes.subarray(12, 28));
  return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString('ascii');
}

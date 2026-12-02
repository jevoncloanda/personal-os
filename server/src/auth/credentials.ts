import { randomBytes } from 'node:crypto';
import { Algorithm, hash, verify } from '@node-rs/argon2';
import { createError } from '@fastify/error';

const passwordOptions = {
  algorithm: Algorithm.Argon2id,
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
};
const Busy = createError('AUTH_BUSY', 'Too many requests', 429);
const InvalidEmail = createError('INVALID_EMAIL', 'Invalid request', 400);
const emailLocalPart = /^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*$/;
const domainLabel = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

export const newPasswordMinimum = 8;
export const passwordMaximum = 128;
export const newPasswordPattern = String.raw`^(?=[\s\S]*\p{L})(?=[\s\S]*\p{Nd})`;
const newPasswordComposition = new RegExp(newPasswordPattern, 'u');

export function newPasswordError(password: string) {
  const length = Array.from(password).length;
  if (length < newPasswordMinimum || length > passwordMaximum) {
    return `Use ${newPasswordMinimum}–${passwordMaximum} characters for the password.`;
  }
  if (!newPasswordComposition.test(password)) {
    return 'Include at least one letter and one number in the password.';
  }
}

export function normalizeEmail(value: string) {
  const email = value.trim().toLowerCase();
  const [local, domain, extra] = email.split('@');
  if (extra !== undefined || local.length > 64 || !emailLocalPart.test(local) ||
      !domain?.includes('.') || !domain.split('.').every((label) => domainLabel.test(label))) {
    throw new InvalidEmail();
  }
  return email;
}

export async function createCredentials() {
  const dummyHash = await hash(randomBytes(32), passwordOptions);
  let running = 0;

  async function run<T>(work: () => Promise<T>): Promise<T> {
    if (running >= 4) throw new Busy();
    running += 1;
    try {
      return await work();
    } finally {
      running -= 1;
    }
  }

  return {
    hashPassword: (password: string) => run(() => hash(password, passwordOptions)),
    verifyPassword: (password: string, storedHash?: string) =>
      run(() => verify(storedHash ?? dummyHash, password)),
  };
}

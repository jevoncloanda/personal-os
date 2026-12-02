import {
  createCredentials,
  newPasswordError,
  normalizeEmail,
  passwordMaximum,
} from './auth/credentials.js';
import { readConfig } from './config.js';
import { connectDatabase } from './db/client.js';
import { users } from './db/schema.js';

class ProvisionError extends Error {}

async function readPassword() {
  if (process.stdin.isTTY) {
    throw new ProvisionError('Pipe the password through standard input with Compose exec -T.');
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    const bytes = Buffer.from(chunk);
    size += bytes.length;
    if (size > passwordMaximum * 4) {
      throw new ProvisionError(`Use at most ${passwordMaximum} characters for the password.`);
    }
    chunks.push(bytes);
  }
  if (size === 0) throw new ProvisionError('No password was received on standard input.');
  let password: string;
  try {
    password = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(Buffer.concat(chunks));
  } catch {
    throw new ProvisionError('The password input must be valid UTF-8.');
  }
  const issue = newPasswordError(password);
  if (issue) throw new ProvisionError(issue);
  return password;
}

async function provision() {
  if (process.argv.length !== 3) {
    throw new ProvisionError('Pass exactly one email address as the command argument.');
  }
  let email: string;
  try {
    email = normalizeEmail(process.argv[2]);
  } catch {
    throw new ProvisionError('Enter a valid email address, such as name@example.com.');
  }
  if (email.length > 254) {
    throw new ProvisionError('The email address must be at most 254 characters.');
  }

  let config: ReturnType<typeof readConfig>;
  try {
    config = readConfig();
  } catch {
    throw new ProvisionError('The API configuration is invalid. Check container readiness and secret mounts.');
  }
  if (!config.publicHost) {
    throw new ProvisionError('Run this command inside the deployed Poros API container.');
  }

  const password = await readPassword();
  let passwordHash: string;
  try {
    const credentials = await createCredentials();
    passwordHash = await credentials.hashPassword(password);
  } catch {
    throw new ProvisionError('Password hashing failed. Check the API container health and memory.');
  }

  const { db, pool } = connectDatabase(config.databaseUrl);
  let created: boolean;
  try {
    const [account] = await db.insert(users).values({ email, passwordHash })
      .onConflictDoNothing({ target: users.email }).returning({ id: users.id });
    created = Boolean(account);
  } catch {
    throw new ProvisionError('Could not write the account. Check database connectivity, migrations and runtime role grants.');
  } finally {
    await pool.end();
  }
  if (!created) throw new ProvisionError('An account with that email already exists. Sign in with it.');
  process.stdout.write('Poros account provisioned\n');
}

provision().catch((error: unknown) => {
  const message = error instanceof ProvisionError
    ? error.message
    : 'An unexpected error occurred. Check the API container health and standard input.';
  process.stderr.write(`Account provisioning failed. ${message}\n`);
  process.exitCode = 1;
});

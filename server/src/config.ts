import { readFileSync } from 'node:fs';
import { isIP } from 'node:net';

function fileSecret(path: string | undefined, name: string) {
  if (!path) throw new Error(`${name} is required for deployment`);
  let value: string;
  try {
    value = readFileSync(path, 'utf8').replace(/\r?\n$/, '');
  } catch {
    throw new Error(`Could not read ${name}`);
  }
  if (!value || /[\r\n\0]/.test(value)) throw new Error(`Invalid ${name} contents`);
  return value;
}

const deployment = (env: NodeJS.ProcessEnv) =>
  env.NODE_ENV === 'production' || Boolean(env.PUBLIC_API_ORIGIN);

export function readDatabaseUrl(
  env: NodeJS.ProcessEnv = process.env,
  purpose: 'api' | 'migrate' = 'api',
) {
  const database = URL.parse(env.DATABASE_URL ?? '');
  if (!database || !['postgres:', 'postgresql:'].includes(database.protocol) ||
      !database.hostname || !database.username || database.pathname.length < 2) {
    throw new Error('DATABASE_URL must identify a PostgreSQL database');
  }
  const production = env.NODE_ENV === 'production';
  if (!production && (database.pathname === '/poros_cloud_prod' ||
      database.username.startsWith('poros_prod_'))) {
    throw new Error('Only the production environment can use the production database and roles');
  }
  if (deployment(env)) {
    const environment = production ? 'prod' : 'dev';
    if (database.pathname !== `/poros_cloud_${environment}` ||
        database.username !== `poros_${environment}_${purpose}` ||
        database.password || database.search || database.hash) {
      throw new Error('Deployed DATABASE_URL must use the matching database and role without a password');
    }
    // Encode every byte that a URI parser could interpret as already escaped.
    database.password = encodeURIComponent(fileSecret(env.DATABASE_PASSWORD_FILE, 'DATABASE_PASSWORD_FILE'));
  }
  return database.toString();
}

export const googleCalendarPath = '/api/integrations/google-calendar';

function googleCalendarConfig(env: NodeJS.ProcessEnv, origin: string, deployed: boolean) {
  const clientId = env.GOOGLE_CLIENT_ID;
  const clientSecret = env.GOOGLE_CLIENT_SECRET_FILE
    ? fileSecret(env.GOOGLE_CLIENT_SECRET_FILE, 'GOOGLE_CLIENT_SECRET_FILE')
    : env.GOOGLE_CLIENT_SECRET;
  const redirectUri = env.GOOGLE_REDIRECT_URI;
  const key = env.GOOGLE_TOKEN_ENCRYPTION_KEY_FILE
    ? fileSecret(env.GOOGLE_TOKEN_ENCRYPTION_KEY_FILE, 'GOOGLE_TOKEN_ENCRYPTION_KEY_FILE')
    : env.GOOGLE_TOKEN_ENCRYPTION_KEY;
  if (!clientId && !clientSecret && !redirectUri && !key) return undefined;
  if (deployed && (!env.GOOGLE_CLIENT_SECRET_FILE || !env.GOOGLE_TOKEN_ENCRYPTION_KEY_FILE)) {
    throw new Error('Use Google Calendar secret files for deployment');
  }
  if (!clientId || !clientSecret || !key || !/^[a-f0-9]{64}$/i.test(key) ||
      redirectUri !== origin + googleCalendarPath + '/callback') {
    throw new Error('Google Calendar requires a client ID, secret, 32-byte hex key and exact callback URI');
  }
  return { clientId, clientSecret, redirectUri, encryptionKey: Buffer.from(key, 'hex') };
}

export function readConfig(env: NodeJS.ProcessEnv = process.env) {
  const environment = env.NODE_ENV ?? 'development';
  if (!['development', 'test', 'production'].includes(environment)) {
    throw new Error('NODE_ENV must be development, test or production');
  }
  const registration = env.ALLOW_REGISTRATION ?? 'false';
  if (registration !== 'true' && registration !== 'false') {
    throw new Error('ALLOW_REGISTRATION must be true or false');
  }
  if (environment === 'production' && registration === 'true') {
    throw new Error('Registration is disabled in production');
  }

  const host = env.HOST ?? '127.0.0.1';
  const port = Number(env.PORT ?? 3026);
  if (!isIP(host) || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('HOST and PORT must be an IP address and a valid TCP port');
  }
  const proxy = env.TRUSTED_PROXY_IP || undefined;
  if (proxy && !isIP(proxy)) throw new Error('TRUSTED_PROXY_IP must be an IP address');
  const deployed = deployment(env);
  const origin = env.PUBLIC_API_ORIGIN ? URL.parse(env.PUBLIC_API_ORIGIN) : null;
  if (deployed && (!origin || origin.protocol !== 'https:' || origin.username ||
      origin.password || origin.port || origin.pathname !== '/' || origin.search || origin.hash ||
      origin.hostname === 'localhost' || !origin.hostname.includes('.') || isIP(origin.hostname))) {
    throw new Error('Deployment requires a named HTTPS PUBLIC_API_ORIGIN');
  }
  if (deployed && (!proxy || isIP(proxy) !== 4 || proxy.startsWith('127.') || proxy === '0.0.0.0')) {
    throw new Error('Deployment requires the exact trusted reverse-proxy IPv4 address');
  }

  const browserOrigin = env.BROWSER_ORIGIN ? URL.parse(env.BROWSER_ORIGIN) : null;
  if (env.BROWSER_ORIGIN && (!browserOrigin || env.BROWSER_ORIGIN !== browserOrigin.origin ||
      (deployed
        ? browserOrigin.protocol !== 'https:' || browserOrigin.host === origin?.host ||
          Boolean(browserOrigin.port) || isIP(browserOrigin.hostname) !== 0 ||
          !browserOrigin.hostname.includes('.')
        : browserOrigin.protocol !== 'http:' || browserOrigin.hostname !== '127.0.0.1'))) {
    throw new Error('BROWSER_ORIGIN must be the exact web origin (HTTPS in deployment, loopback in DEV)');
  }

  if (deployed && env.ACCESS_TOKEN_SECRET !== undefined) {
    throw new Error('Use ACCESS_TOKEN_SECRET_FILE for deployment');
  }
  const secret = deployed
    ? fileSecret(env.ACCESS_TOKEN_SECRET_FILE, 'ACCESS_TOKEN_SECRET_FILE')
    : env.ACCESS_TOKEN_SECRET ?? '';
  const signingKey = Buffer.from(secret, 'base64url');
  if (signingKey.length < 32 || signingKey.toString('base64url') !== secret) {
    throw new Error('ACCESS_TOKEN_SECRET must be at least 32 random bytes in base64url format');
  }
  if (deployed && env.CALENDAR_TOKEN_KEY !== undefined) {
    throw new Error('Use CALENDAR_TOKEN_KEY_FILE for deployment');
  }
  const calendarSecret = deployed
    ? env.CALENDAR_TOKEN_KEY_FILE && fileSecret(env.CALENDAR_TOKEN_KEY_FILE, 'CALENDAR_TOKEN_KEY_FILE')
    : env.CALENDAR_TOKEN_KEY;
  const calendarKey = calendarSecret === undefined ? undefined : Buffer.from(calendarSecret, 'base64url');
  if (calendarKey && (calendarKey.length !== 32 || calendarKey.toString('base64url') !== calendarSecret ||
      calendarKey.equals(signingKey))) {
    throw new Error('Calendar token encryption requires a separate 32-byte base64url key');
  }

  const googleCalendar = googleCalendarConfig(env, origin?.origin ?? `http://127.0.0.1:${port}`, deployed);
  if (googleCalendar && (googleCalendar.encryptionKey.equals(signingKey) ||
      (calendarKey && googleCalendar.encryptionKey.equals(calendarKey)))) {
    throw new Error('Google Calendar token encryption requires an independent key');
  }

  return {
    environment,
    host,
    port,
    proxy,
    databaseUrl: readDatabaseUrl(env),
    publicHost: origin?.host,
    browserOrigin: browserOrigin?.origin,
    signingKey,
    calendarKey,
    googleCalendar,
    allowRegistration: registration === 'true',
  };
}

export type Config = ReturnType<typeof readConfig>;
export type GoogleCalendarConfig = NonNullable<Config['googleCalendar']>;

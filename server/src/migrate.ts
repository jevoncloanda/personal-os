import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import { readDatabaseUrl } from './config.js';

async function applyMigrations() {
  const client = new pg.Client({
    connectionString: readDatabaseUrl(process.env, 'migrate'),
    connectionTimeoutMillis: 3_000,
    statement_timeout: 300_000,
  });
  try {
    await client.connect();
    const { rows } = await client.query<{ acquired: boolean }>(
      'SELECT pg_try_advisory_lock(729560264) AS acquired',
    );
    if (!rows[0].acquired) throw new Error('A Poros migration is already running');
    await migrate(drizzle(client), {
      migrationsFolder: fileURLToPath(new URL('../drizzle', import.meta.url)),
    });
    process.stdout.write('Poros database migrations applied\n');
  } finally {
    // Closing this connection releases the database-scoped advisory lock.
    await client.end();
  }
}

applyMigrations().catch(() => {
  process.stderr.write('Poros migration failed. Check database access and migration state.\n');
  process.exitCode = 1;
});

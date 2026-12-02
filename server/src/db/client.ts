import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';

export function connectDatabase(connectionString: string) {
  const pool = new pg.Pool({
    connectionString,
    connectionTimeoutMillis: 3_000,
    statement_timeout: 5_000,
  });
  return { pool, db: drizzle(pool) };
}

export type Database = ReturnType<typeof connectDatabase>['db'];
export type DatabaseTransaction = Parameters<Parameters<Database['transaction']>[0]>[0];

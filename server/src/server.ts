import { createApp } from './app.js';
import { readConfig } from './config.js';
import { connectDatabase } from './db/client.js';

async function main(config: ReturnType<typeof readConfig>) {
  const { db, pool } = connectDatabase(config.databaseUrl);
  const app = createApp(config, db);
  pool.on('error', () => app.log.error('Idle database connection failed'));
  app.addHook('onClose', () => pool.end());

  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => {
      app.close().catch(() => {
        app.log.error('Server shutdown failed');
        process.exitCode = 1;
      });
    });
  }

  try {
    await app.listen({ host: config.host, port: config.port });
  } catch {
    app.log.error('Server startup failed');
    await app.close();
    process.exitCode = 1;
  }
}

try {
  void main(readConfig()).catch(() => {
    process.stderr.write('Server startup failed\n');
    process.exitCode = 1;
  });
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : 'Invalid configuration'}\n`);
  process.exitCode = 1;
}

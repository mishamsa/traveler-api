import { createApp } from './app.js';
import { createPool } from './db.js';

const pool = createPool();
const app = createApp(pool, { logger: { level: process.env.LOG_LEVEL ?? 'warn' } });

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, async () => {
    await app.close();
    await pool.end();
  });
}

await app.listen({ port: Number(process.env.PORT ?? 4567), host: process.env.HOST ?? '0.0.0.0' });

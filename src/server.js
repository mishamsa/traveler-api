import { createApp } from './app.js';
import { createStorage } from './storage.js';

const storage = createStorage();
const app = createApp(storage, { logger: { level: process.env.LOG_LEVEL ?? 'warn' } });

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, async () => {
    await app.close();
    await storage.close();
  });
}

await app.listen({ port: Number(process.env.PORT ?? 4567), host: process.env.HOST ?? '0.0.0.0' });

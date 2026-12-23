import { readdir, readFile } from 'node:fs/promises';
import { createPool } from './db.js';

/** Застосовує всі файли db/migrations за іменем. Сценарії можна запускати повторно. */
export async function migrate(pool) {
  const dir = new URL('../db/migrations/', import.meta.url);
  for (const file of (await readdir(dir)).filter((name) => name.endsWith('.sql')).sort()) {
    await pool.query(await readFile(new URL(file, dir), 'utf8'));
  }
}

if (import.meta.filename === process.argv[1]) {
  const pool = createPool();
  await migrate(pool);
  await pool.end();
  console.log('Migrations applied');
}

#!/usr/bin/env node
/**
 * Застосовує SQL-сценарій до всіх 16 баз: або до кожної, або до жодної.
 *   node tools/shard-sql.js script.sql        з файлу
 *   node tools/shard-sql.js - < script.sql    зі стандартного введення
 * Змінні: SHARD_MAP (типово config/mapping.json), DB_USER, DB_PASSWORD.
 */
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { readMapping } from '../src/storage.js';

const [file] = process.argv.slice(2);
if (!file) {
  console.error('Використання: node tools/shard-sql.js <файл.sql | ->');
  process.exit(64);
}
const sql = readFileSync(file === '-' ? 0 : file, 'utf8');
const mapping = readMapping(process.env.SHARD_MAP ?? new URL('../config/mapping.json', import.meta.url));

const shards = Object.entries(mapping).map(([key, target]) => ({
  name: target.database,
  key,
  client: new pg.Client({ ...target, user: process.env.DB_USER, password: process.env.DB_PASSWORD }),
}));
const currentTransaction = async (client) => (await client.query('SELECT pg_current_xact_id()::text AS id')).rows[0].id;

/** Виконує дію в усіх базах одночасно й повертає список помилок. */
async function everywhere(action) {
  const results = await Promise.allSettled(shards.map(action));
  return results.flatMap((result, i) => (result.status === 'rejected'
    ? [`${shards[i].name}: ${result.reason.message || result.reason.code}`] : []));
}

let exitCode = 0;
let errors = await everywhere(async ({ client }) => {
  client.on('error', () => {}); // про обрив з'єднання повідомить наступний запит
  await client.connect();
  await client.query('BEGIN');
  const before = await currentTransaction(client);
  await client.query(sql);
  if (await currentTransaction(client) !== before) {
    throw new Error('сценарій сам завершив транзакцію (COMMIT або ROLLBACK), так робити не можна');
  }
});

if (errors.length > 0) {
  await everywhere(({ client }) => client.query('ROLLBACK'));
  console.error(`Помилка в ${errors.length} з ${shards.length} баз, зміни скасовано:\n  ${errors.join('\n  ')}`);
  exitCode = 1;
} else {
  // Відмова саме тут можлива лише за обриву зв'язку; тоді список показує, які бази треба перевірити
  errors = await everywhere(({ client }) => client.query('COMMIT'));
  if (errors.length > 0) {
    console.error(`COMMIT не підтверджено, перевірте вручну:\n  ${errors.join('\n  ')}`);
    exitCode = 2;
  } else {
    console.log(`Сценарій застосовано до ${shards.length} баз: ${shards.map(({ name }) => name).join(', ')}`);
  }
}
await everywhere(({ client }) => client.end());
process.exit(exitCode);

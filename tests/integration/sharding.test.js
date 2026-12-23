import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { promisify } from 'node:util';
import { createApp } from '../../src/app.js';
import { createPool } from '../../src/db.js';
import { migrate } from '../../src/migrate.js';
import { readMapping, shardedStorage } from '../../src/storage.js';

// 16 тимчасових баз на тому самому сервері, що й основна тестова
const admin = new URL(process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL);
const run = promisify(execFile);
const keys = [...'0123456789abcdef'];
const credentials = { user: admin.username, password: admin.password };
let adminPool; let storage; let app; let dir; let env;

before(async () => {
  adminPool = createPool(admin.href);
  const mapping = Object.fromEntries(keys.map((key) =>
    [key, { host: admin.hostname, port: Number(admin.port || 5432), database: `test_db_${key}` }]));
  for (const { database } of Object.values(mapping)) {
    await adminPool.query(`DROP DATABASE IF EXISTS ${database}`);
    await adminPool.query(`CREATE DATABASE ${database}`);
  }
  dir = await mkdtemp(join(tmpdir(), 'shards-'));
  await writeFile(join(dir, 'mapping.json'), JSON.stringify(mapping));
  env = { ...process.env, SHARD_MAP: join(dir, 'mapping.json'), DB_USER: credentials.user, DB_PASSWORD: credentials.password };
  storage = shardedStorage(readMapping(env.SHARD_MAP), { ...credentials, max: 2 });
  await Promise.all(storage.pools.map(migrate));
  app = createApp(storage);
});
after(async () => {
  await app.close();
  await storage.close();
  for (const key of keys) await adminPool.query(`DROP DATABASE test_db_${key}`);
  await adminPool.end();
});

const post = async (url, payload) => (await app.inject({ method: 'POST', url, payload })).json();
const applySql = async (sql) => {
  const file = join(dir, 'script.sql');
  await writeFile(file, sql);
  return run('node', ['tools/shard-sql.js', file], { env }).then(
    (result) => ({ code: 0, ...result }), (error) => error);
};

test('план і його локації лежать в одній базі, яку визначає остання цифра id', async () => {
  const plans = await Promise.all(Array.from({ length: 64 }, (_, i) => post('/api/travel-plans', { title: `План ${i}` })));
  for (const plan of plans.slice(0, 20)) {
    const location = await post(`/api/travel-plans/${plan.id}/locations`, { name: 'Paris' });
    assert.equal(location.id.at(-1), plan.id.at(-1));
    const updated = await app.inject({ method: 'PUT', url: `/api/locations/${location.id}`, payload: { notes: 'ok', version: 1 } });
    assert.equal(updated.statusCode, 200);
    const { rows } = await storage.forId(plan.id).query(
      'SELECT current_database() AS db FROM travel_plans p JOIN locations l ON l.travel_plan_id = p.id WHERE p.id = $1', [plan.id]);
    assert.deepEqual(rows, [{ db: `test_db_${plan.id.at(-1)}` }]);
  }
  assert.ok(new Set(plans.map((plan) => plan.id.at(-1))).size > 8, 'плани мають розподілятися між базами');
});

test('список збирається з усіх баз у правильному порядку', async () => {
  const get = async (query) => (await app.inject(`/api/travel-plans?${query}`)).json();
  const all = await get('limit=60');
  assert.equal(all.length, 60);
  assert.deepEqual(all.map((p) => p.created_at), all.map((p) => p.created_at).sort().reverse());
  assert.deepEqual((await get('limit=10&offset=20')).map((p) => p.id), all.slice(20, 30).map((p) => p.id));
});

test('CLI застосовує сценарій до всіх баз', async () => {
  const result = await applySql('CREATE TABLE demo (id int); INSERT INTO demo VALUES (1);');
  assert.equal(result.code, 0);
  for (const pool of storage.pools) assert.equal((await pool.query('SELECT id FROM demo')).rowCount, 1);
});

test('CLI скасовує зміни всюди, якщо сценарій не вдався в одній базі', async () => {
  await storage.pools[7].query('CREATE TABLE conflict (id int)');
  const result = await applySql('CREATE TABLE before_conflict (id int); CREATE TABLE conflict (id int);');
  assert.equal(result.code, 1);
  assert.match(result.stderr, /Помилка в 1 з 16 баз/);
  for (const pool of storage.pools) {
    assert.equal((await pool.query("SELECT to_regclass('before_conflict') AS t")).rows[0].t, null);
  }
});

test('CLI відхиляє сценарій із власним COMMIT', async () => {
  const result = await applySql('SELECT 1; COMMIT; SELECT 2;');
  assert.equal(result.code, 1);
  assert.match(result.stderr, /завершив транзакцію/);
});

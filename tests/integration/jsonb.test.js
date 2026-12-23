import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createApp } from '../../src/app.js';
import { createPool } from '../../src/db.js';
import { migrate } from '../../src/migrate.js';
import { singleStorage } from '../../src/storage.js';

// Повторюємо всі тести API для варіанта з JSONB
process.env.LOCATIONS_STORAGE = 'jsonb';
await import('./api.test.js');

const pool = createPool(process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL);
after(() => pool.end());

test('міграція переносить локації з таблиці без втрат', async () => {
  await migrate(pool);
  const relational = createApp(singleStorage(pool), { locations: 'relational' });
  const jsonb = createApp(singleStorage(pool), { locations: 'jsonb' });
  const plan = (await relational.inject({ method: 'POST', url: '/api/travel-plans', payload: { title: 'Перенесення' } })).json();
  for (const payload of [{ name: 'Paris', budget: 25.5, arrival_date: '2026-05-01T09:00:00Z' }, { name: 'Rome', notes: "it's" }]) {
    await relational.inject({ method: 'POST', url: `/api/travel-plans/${plan.id}/locations`, payload });
  }
  await pool.query('ALTER TABLE travel_plans DROP COLUMN locations');
  await migrate(pool);

  const [before, afterwards] = await Promise.all([relational, jsonb].map(async (app) => {
    const body = (await app.inject(`/api/travel-plans/${plan.id}`)).json();
    // created_at у PostgreSQL має мікросекунди, у JavaScript мілісекунди
    return { ...body, locations: body.locations.map((l) => ({ ...l, created_at: Math.floor(new Date(l.created_at)), arrival_date: l.arrival_date && +new Date(l.arrival_date) })) };
  }));
  assert.deepEqual(afterwards, before);
});

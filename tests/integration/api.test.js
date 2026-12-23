import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createApp } from '../../src/app.js';
import { createPool } from '../../src/db.js';
import { migrate } from '../../src/migrate.js';
import { singleStorage } from '../../src/storage.js';

const pool = createPool(process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL);
// Той самий набір перевіряє обидва способи зберігання локацій: див. jsonb.test.js
const app = createApp(singleStorage(pool));
const MISSING = '00000000-0000-4000-8000-000000000000';

before(() => migrate(pool));
after(async () => {
  await app.close();
  await pool.end();
});

async function call(method, url, payload) {
  const response = await app.inject({ method, url, payload });
  return { status: response.statusCode, body: response.body ? response.json() : null };
}
const newPlan = async (fields = {}) =>
  (await call('POST', '/api/travel-plans', { title: 'Європа', budget: 2000, currency: 'EUR', ...fields })).body;
const addLocation = async (plan, name) =>
  (await call('POST', `/api/travel-plans/${plan.id}/locations`, { name })).body;
const order = async (plan) =>
  (await call('GET', `/api/travel-plans/${plan.id}`)).body.locations.map((l) => `${l.name}:${l.visit_order}`);

test('CRUD плану', async () => {
  const created = await call('POST', '/api/travel-plans', { title: 'Рим', start_date: '2026-05-01', end_date: '2026-05-07' });
  assert.equal(created.status, 201);
  assert.equal(created.body.version, 1);
  assert.equal(created.body.start_date, '2026-05-01');
  const url = `/api/travel-plans/${created.body.id}`;
  const updated = await call('PUT', url, { title: 'Рим і Флоренція', version: 1 });
  assert.equal(updated.status, 200);
  assert.equal(updated.body.version, 2);
  assert.equal(updated.body.start_date, '2026-05-01');
  assert.equal((await call('DELETE', url)).status, 204);
  assert.equal((await call('GET', url)).status, 404);
});

test('DELETE приймає порожнє тіло з Content-Type: application/json', async () => {
  const plan = await newPlan();
  const headers = { 'content-type': 'application/json' };
  assert.equal((await app.inject({ method: 'DELETE', url: `/api/travel-plans/${plan.id}`, headers })).statusCode, 204);
  assert.equal((await app.inject({ method: 'POST', url: '/api/travel-plans', headers })).statusCode, 400);
});

test('видалення плану видаляє локації', async () => {
  const plan = await newPlan();
  const location = await addLocation(plan, 'Paris');
  await call('DELETE', `/api/travel-plans/${plan.id}`);
  assert.equal((await call('DELETE', `/api/locations/${location.id}`)).status, 404);
});

test('некоректні дані дають 400', async () => {
  for (const body of [{}, { title: '' }, { title: '   ' }, { title: 'x'.repeat(201) }, { title: 'A', budget: -1 },
    { title: 'A', budget: '100' }, { title: 'A', budget: 1000.123 }, { title: 'A', currency: 'EURO' },
    { title: 'A', start_date: '2026-05-07', end_date: '2026-05-01' }, { title: 'A\u0000' }]) {
    assert.equal((await call('POST', '/api/travel-plans', body)).status, 400, JSON.stringify(body));
  }
  const plan = await newPlan();
  assert.equal((await call('PUT', `/api/travel-plans/${plan.id}`, { title: 'Без версії' })).status, 400);
  assert.equal((await call('GET', '/api/travel-plans/abc')).status, 400);
  assert.equal((await call('POST', `/api/travel-plans/${plan.id}/locations`, { name: 'A', latitude: 91 })).status, 400);
  const broken = await app.inject({ method: 'POST', url: '/api/travel-plans', payload: '{', headers: { 'content-type': 'application/json' } });
  assert.equal(broken.statusCode, 400);
});

test('відсутні записи дають 404', async () => {
  assert.equal((await call('GET', `/api/travel-plans/${MISSING}`)).status, 404);
  assert.equal((await call('PUT', `/api/travel-plans/${MISSING}`, { version: 1 })).status, 404);
  assert.equal((await call('POST', `/api/travel-plans/${MISSING}/locations`, { name: 'A' })).status, 404);
  assert.equal((await call('DELETE', `/api/locations/${MISSING}`)).status, 404);
});

test('дати локації зберігаються в UTC, порожні поля повертаються як null', async () => {
  const plan = await newPlan();
  const { body } = await call('POST', `/api/travel-plans/${plan.id}/locations`,
    { name: 'Paris', arrival_date: '2026-05-01T12:00:00+03:00', latitude: 48.8584 });
  assert.equal(body.arrival_date, '2026-05-01T09:00:00.000Z');
  assert.equal(body.latitude, 48.8584);
  assert.equal(body.notes, null);
  assert.equal(body.travel_plan_id, plan.id);
  const wrong = await call('PUT', `/api/locations/${body.id}`, { departure_date: '2026-05-01T08:00:00Z', version: 1 });
  assert.equal(wrong.status, 400);
});

test('SQL у назві зберігається як текст', async () => {
  const title = "'); DROP TABLE locations; --";
  assert.equal((await newPlan({ title })).title, title);
  assert.equal((await call('GET', '/api/travel-plans')).status, 200);
});

test('проблема 1: друге оновлення плану зі старою версією дає 409', async () => {
  const plan = await newPlan();
  const url = `/api/travel-plans/${plan.id}`;
  assert.equal((await call('PUT', url, { budget: 2500, version: 1 })).status, 200);
  const late = await call('PUT', url, { title: 'Супер Європа', version: 1 });
  assert.equal(late.status, 409);
  assert.equal(late.body.current_version, 2);
  assert.equal((await call('GET', url)).body.budget, 2500);
});

test('проблема 1: з 20 одночасних оновлень проходить одне', async () => {
  const plan = await newPlan();
  const results = await Promise.all(Array.from({ length: 20 }, (_, i) =>
    call('PUT', `/api/travel-plans/${plan.id}`, { budget: i, version: 1 })));
  assert.equal(results.filter((r) => r.status === 200).length, 1);
  assert.equal(results.filter((r) => r.status === 409).length, 19);
});

test('проблема 2: одночасно додані локації отримують різні номери', async () => {
  const plan = await newPlan();
  const added = await Promise.all(Array.from({ length: 30 }, (_, i) => addLocation(plan, `Місто ${i}`)));
  assert.deepEqual(added.map((l) => l.visit_order).sort((a, b) => a - b), Array.from({ length: 30 }, (_, i) => i + 1));
});

test('проблема 3: одночасне оновлення локації не губить зміни', async () => {
  const plan = await newPlan();
  const location = await addLocation(plan, 'Paris');
  const url = `/api/locations/${location.id}`;
  assert.equal((await call('PUT', url, { budget: 75 })).status, 400);
  const results = await Promise.all([
    call('PUT', url, { budget: 75, version: 1 }),
    call('PUT', url, { notes: 'Tickets booked!', version: 1 }),
  ]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);

  // Користувач, який отримав 409, повторює зміну з новою версією
  const loser = results[0].status === 409 ? { budget: 75 } : { notes: 'Tickets booked!' };
  const conflict = results.find((r) => r.status === 409);
  const retry = await call('PUT', url, { ...loser, version: conflict.body.current_version });
  assert.equal(retry.status, 200);
  assert.equal(retry.body.budget, 75);
  assert.equal(retry.body.notes, 'Tickets booked!');
  assert.equal(retry.body.version, 3);
});

test('одночасні зміни порядку, додавання та видалення лишають номери унікальними', async () => {
  const plan = await newPlan();
  const items = [];
  for (let i = 0; i < 10; i++) items.push(await addLocation(plan, `L${i}`));
  const results = await Promise.all([
    ...items.map((l, i) => call('PUT', `/api/locations/${l.id}`, { visit_order: 10 - i, version: 1 })),
    ...items.slice(0, 5).map((l) => call('PUT', `/api/locations/${l.id}`, { notes: 'x', version: 1 })),
    ...Array.from({ length: 5 }, () => call('POST', `/api/travel-plans/${plan.id}/locations`, { name: 'N' })),
    call('DELETE', `/api/locations/${items[9].id}`),
  ]);
  assert.deepEqual(results.filter((r) => r.status >= 500), []);
  const { locations } = (await call('GET', `/api/travel-plans/${plan.id}`)).body;
  assert.equal(new Set(locations.map((l) => l.visit_order)).size, locations.length);
  assert.equal(locations.length, 14);
});

test('зміна порядку зсуває сусідні локації', async () => {
  const plan = await newPlan();
  const [a, , , d] = [await addLocation(plan, 'A'), await addLocation(plan, 'B'), await addLocation(plan, 'C'), await addLocation(plan, 'D')];
  assert.equal((await call('PUT', `/api/locations/${d.id}`, { visit_order: 2, version: d.version })).status, 200);
  assert.deepEqual(await order(plan), ['A:1', 'D:2', 'B:3', 'C:4']);
  await call('PUT', `/api/locations/${a.id}`, { visit_order: 3, version: a.version });
  assert.deepEqual(await order(plan), ['D:1', 'B:2', 'A:3', 'C:4']);
});

test('метрики групуються за маршрутом, а не за окремим планом', async () => {
  const plan = await newPlan();
  await call('GET', `/api/travel-plans/${plan.id}`);
  const { body } = await app.inject('/metrics');
  assert.match(body, /http_request_duration_seconds_count\{method="GET",route="\/api\/travel-plans\/:id",status="200"\} \d+/);
  assert.match(body, /optimistic_lock_conflicts_total [1-9]/);
  assert.match(body, /db_pool_connections\{state="waiting"\} 0/);
  assert.ok(!body.includes(plan.id));
});

test('health: 503 без бази', async () => {
  assert.equal((await call('GET', '/health')).status, 200);
  const deadPool = createPool('postgres://nobody@127.0.0.1:1/none');
  const broken = createApp(singleStorage(deadPool));
  assert.equal((await broken.inject('/health')).statusCode, 503);
  await broken.close();
});

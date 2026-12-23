import { ConflictError, NotFoundError } from '../errors.js';
import { PLAN_FIELDS } from '../schemas.js';

// Без locations: цей стовпець потрібен лише варіанту з JSONB
export const PLAN_COLUMNS = [
  'id', ...PLAN_FIELDS, 'version', 'created_at', 'updated_at',
].join(', ');

/** Бере з тіла запиту лише дозволені поля: назви стовпців ніколи не приходять від клієнта. */
export function pick(body, fields) {
  return fields.filter((field) => body[field] !== undefined).map((field) => [field, body[field]]);
}

/**
 * Список збираємо з усіх баз: кожна повертає свої найновіші плани, далі результати об'єднуються.
 * Кожна база має віддати offset + limit рядків, бо заздалегідь невідомо, де лежать потрібні.
 */
export async function mergeLists(pools, { limit, offset }, select) {
  const [take, skip] = [Number(limit), Number(offset)];
  if (pools.length === 1) return select(pools[0], take, skip);
  const parts = await Promise.all(pools.map((pool) => select(pool, take + skip, 0)));
  return parts.flat()
    .sort((a, b) => b.created_at - a.created_at || (a.id < b.id ? -1 : 1))
    .slice(skip, skip + take);
}

export function listPlans(pools, page) {
  return mergeLists(pools, page, async (db, limit, offset) => (await db.query(
    `SELECT ${PLAN_COLUMNS}, (SELECT COUNT(*)::int FROM locations l WHERE l.travel_plan_id = p.id) AS location_count
     FROM travel_plans p ORDER BY created_at DESC, id LIMIT $1 OFFSET $2`, [limit, offset])).rows);
}

export async function getPlan(db, id) {
  const { rows: [plan] } = await db.query(`SELECT ${PLAN_COLUMNS} FROM travel_plans WHERE id = $1`, [id]);
  if (!plan) throw new NotFoundError('Travel plan not found');
  const { rows } = await db.query(
    'SELECT * FROM locations WHERE travel_plan_id = $1 ORDER BY visit_order', [id]);
  return { ...plan, locations: rows };
}

export async function createPlan(db, id, body) {
  const entries = [['id', id], ...pick(body, PLAN_FIELDS)];
  const { rows } = await db.query(
    `INSERT INTO travel_plans (${entries.map(([field]) => field).join(', ')})
     VALUES (${entries.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING ${PLAN_COLUMNS}`,
    entries.map(([, value]) => value));
  return rows[0];
}

/** Оптимістичне блокування: рядок змінюється, лише якщо версія збігається з прочитаною клієнтом. */
export async function updatePlan(db, id, body) {
  const entries = pick(body, PLAN_FIELDS);
  const assignments = entries.map(([field], i) => `${field} = $${i + 3}`);
  const { rows: [plan] } = await db.query(
    `UPDATE travel_plans SET ${[...assignments, 'version = version + 1'].join(', ')}
     WHERE id = $1 AND version = $2 RETURNING ${PLAN_COLUMNS}`,
    [id, body.version, ...entries.map(([, value]) => value)]);
  if (plan) return plan;

  // 0 змінених рядків: або плану немає, або його версія вже інша
  const { rows: [current] } = await db.query('SELECT version FROM travel_plans WHERE id = $1', [id]);
  throw current ? new ConflictError(current.version) : new NotFoundError('Travel plan not found');
}

export async function deletePlan(db, id) {
  const { rowCount } = await db.query('DELETE FROM travel_plans WHERE id = $1', [id]);
  if (rowCount === 0) throw new NotFoundError('Travel plan not found');
}

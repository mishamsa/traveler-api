import { transaction } from '../db.js';
import { ConflictError, NotFoundError } from '../errors.js';
import { pick } from './plans.js';
import { LOCATION_FIELDS } from '../schemas.js';

/** Блокує рядок плану: зміни порядку в межах одного плану виконуються по черзі. */
async function lockPlan(client, planId) {
  const { rowCount } = await client.query('SELECT 1 FROM travel_plans WHERE id = $1 FOR UPDATE', [planId]);
  if (rowCount === 0) throw new NotFoundError('Travel plan not found');
}

export function addLocation(pool, planId, id, body) {
  const entries = pick(body, LOCATION_FIELDS);
  return transaction(pool, async (client) => {
    await lockPlan(client, planId);
    const { rows } = await client.query(
      `INSERT INTO locations (id, travel_plan_id, visit_order, ${entries.map(([field]) => field).join(', ')})
       SELECT $2, $1, COALESCE(MAX(visit_order), 0) + 1, ${entries.map((_, i) => `$${i + 3}`).join(', ')}
       FROM locations WHERE travel_plan_id = $1 RETURNING *`,
      [planId, id, ...entries.map(([, value]) => value)]);
    return rows[0];
  });
}

/** Оптимістичне блокування за версією локації, як і для плану. */
export function updateLocation(pool, id, body) {
  const entries = pick(body, [...LOCATION_FIELDS, 'visit_order']);
  return transaction(pool, async (client) => {
    if (body.visit_order !== undefined) await makeRoom(client, id, body);
    const assignments = entries.map(([field], i) => `${field} = $${i + 3}`);
    const { rows: [location] } = await client.query(
      `UPDATE locations SET ${[...assignments, 'version = version + 1'].join(', ')}
       WHERE id = $1 AND version = $2 RETURNING *`,
      [id, body.version, ...entries.map(([, value]) => value)]);
    if (location) return location;
    const { rows: [current] } = await client.query('SELECT version FROM locations WHERE id = $1', [id]);
    throw current ? new ConflictError(current.version) : new NotFoundError('Location not found');
  });
}

/**
 * Зсуває сусідні локації, щоб потрібний номер звільнився. Версії сусідів не змінюються:
 * їхній вміст не редагували, тож це не конфлікт для інших користувачів.
 */
async function makeRoom(client, id, { version, visit_order: target }) {
  const { rows: [found] } = await client.query('SELECT travel_plan_id FROM locations WHERE id = $1', [id]);
  if (!found) throw new NotFoundError('Location not found');
  await lockPlan(client, found.travel_plan_id);
  // Номер і версію читаємо вже після блокування плану, бо вони могли змінитися
  const { rows: [location] } = await client.query(
    'SELECT visit_order, version FROM locations WHERE id = $1 FOR UPDATE', [id]);
  if (!location) throw new NotFoundError('Location not found');
  if (location.version !== version) throw new ConflictError(location.version);
  const old = location.visit_order;
  if (target < old) {
    await client.query(
      `UPDATE locations SET visit_order = visit_order + 1
       WHERE travel_plan_id = $1 AND visit_order >= $2 AND visit_order < $3`,
      [found.travel_plan_id, target, old]);
  } else if (target > old) {
    await client.query(
      `UPDATE locations SET visit_order = visit_order - 1
       WHERE travel_plan_id = $1 AND visit_order > $2 AND visit_order <= $3`,
      [found.travel_plan_id, old, target]);
  }
}

export async function deleteLocation(pool, id) {
  const { rowCount } = await pool.query('DELETE FROM locations WHERE id = $1', [id]);
  if (rowCount === 0) throw new NotFoundError('Location not found');
}

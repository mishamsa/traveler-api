import { transaction } from '../db.js';
import { ConflictError, NotFoundError, ValidationError } from '../errors.js';
import { LOCATION_FIELDS } from '../schemas.js';
import { PLAN_COLUMNS, mergeLists, pick } from './plans.js';

export { createPlan, deletePlan, updatePlan } from './plans.js';

/**
 * Локації зберігаються масивом у рядку плану. План читається одним запитом без JOIN,
 * але обмеження, які для таблиці перевіряла база, тут перевіряє застосунок.
 */

const NULLABLE = Object.fromEntries(LOCATION_FIELDS.map((field) => [field, null]));

const toResponse = (planId, { id, ...location }) => ({ id, travel_plan_id: planId, ...NULLABLE, ...location });

/** Зводить дати до UTC і перевіряє те, що раніше робив CHECK. */
function normalize(location) {
  const result = { ...location };
  for (const field of ['arrival_date', 'departure_date']) {
    if (result[field]) result[field] = new Date(result[field]).toISOString();
  }
  if (result.arrival_date && result.departure_date && result.departure_date < result.arrival_date) {
    throw new ValidationError('location_dates_order');
  }
  return result;
}

export async function listPlans(pools, page) {
  return mergeLists(pools, page, async (db, limit, offset) => (await db.query(
    `SELECT ${PLAN_COLUMNS}, jsonb_array_length(locations) AS location_count
     FROM travel_plans ORDER BY created_at DESC, id LIMIT $1 OFFSET $2`, [limit, offset])).rows);
}

export async function getPlan(db, id) {
  const { rows: [plan] } = await db.query(
    `SELECT ${PLAN_COLUMNS}, locations FROM travel_plans WHERE id = $1`, [id]);
  if (!plan) throw new NotFoundError('Travel plan not found');
  return { ...plan, locations: plan.locations.map((location) => toResponse(id, location)) };
}

/** Один UPDATE атомарно рахує наступний номер і додає елемент: рядок плану на цей час заблоковано. */
export async function addLocation(db, planId, id, body) {
  const location = normalize({
    id, ...Object.fromEntries(pick(body, LOCATION_FIELDS)), version: 1, created_at: new Date().toISOString(),
  });
  const { rows: [added] } = await db.query(
    `UPDATE travel_plans SET locations = locations || jsonb_build_array($2::jsonb || jsonb_build_object('visit_order',
       COALESCE((SELECT MAX((item ->> 'visit_order')::int) FROM jsonb_array_elements(locations) item), 0) + 1))
     WHERE id = $1 RETURNING locations -> -1 AS location`,
    [planId, JSON.stringify(location)]);
  if (!added) throw new NotFoundError('Travel plan not found');
  return toResponse(planId, added.location);
}

/** Знаходить план за id локації та блокує його рядок. */
async function lockPlanOf(client, id) {
  const { rows: [plan] } = await client.query(
    'SELECT id, locations FROM travel_plans WHERE locations @> $1::jsonb FOR UPDATE', [JSON.stringify([{ id }])]);
  if (!plan) throw new NotFoundError('Location not found');
  return plan;
}

const save = (client, planId, locations) =>
  client.query('UPDATE travel_plans SET locations = $2::jsonb WHERE id = $1', [planId, JSON.stringify(locations)]);

export function updateLocation(pool, id, body) {
  return transaction(pool, async (client) => {
    const plan = await lockPlanOf(client, id);
    const current = plan.locations.find((location) => location.id === id);
    if (current.version !== body.version) throw new ConflictError(current.version);

    const updated = normalize({
      ...current, ...Object.fromEntries(pick(body, [...LOCATION_FIELDS, 'visit_order'])), version: current.version + 1,
    });
    const others = plan.locations.filter((location) => location !== current)
      .map((location) => shift(location, current.visit_order, updated.visit_order));
    await save(client, plan.id, [...others, updated].sort((a, b) => a.visit_order - b.visit_order));
    return toResponse(plan.id, updated);
  });
}

/** Звільняє номер to так само, як це робить реляційний варіант. */
function shift(location, from, to) {
  const order = location.visit_order;
  if (order >= to && order < from) return { ...location, visit_order: order + 1 };
  if (order > from && order <= to) return { ...location, visit_order: order - 1 };
  return location;
}

export function deleteLocation(pool, id) {
  return transaction(pool, async (client) => {
    const plan = await lockPlanOf(client, id);
    await save(client, plan.id, plan.locations.filter((location) => location.id !== id));
  });
}

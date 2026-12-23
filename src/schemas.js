const nullable = (schema) => ({ ...schema, type: [schema.type, 'null'] });
const text = { type: 'string', maxLength: 10000 };
const name = { type: 'string', minLength: 1, maxLength: 200, pattern: '\\S' };
const money = { type: 'number', minimum: 0, maximum: 99999999.99, multipleOf: 0.01 };
const version = { type: 'integer', minimum: 1 };

const plan = {
  title: name,
  description: nullable(text),
  start_date: nullable({ type: 'string', format: 'date' }),
  end_date: nullable({ type: 'string', format: 'date' }),
  budget: nullable(money),
  currency: { type: 'string', pattern: '^[A-Z]{3}$' },
  is_public: { type: 'boolean' },
};

const location = {
  name,
  address: nullable(text),
  latitude: nullable({ type: 'number', minimum: -90, maximum: 90 }),
  longitude: nullable({ type: 'number', minimum: -180, maximum: 180 }),
  arrival_date: nullable({ type: 'string', format: 'date-time' }),
  departure_date: nullable({ type: 'string', format: 'date-time' }),
  budget: nullable(money),
  notes: nullable(text),
};

export const PLAN_FIELDS = Object.keys(plan);
export const LOCATION_FIELDS = Object.keys(location);

export const params = {
  type: 'object',
  properties: { id: { type: 'string', format: 'uuid' } },
};
export const listQuery = {
  type: 'object',
  properties: {
    limit: { type: 'string', pattern: '^([1-9]\\d?|100)$', default: '50' },
    offset: { type: 'string', pattern: '^\\d{1,9}$', default: '0' },
  },
};
export const createPlan = { type: 'object', required: ['title'], properties: plan };
export const updatePlan = { type: 'object', required: ['version'], properties: { ...plan, version } };
export const createLocation = { type: 'object', required: ['name'], properties: location };
export const updateLocation = {
  type: 'object',
  required: ['version'],
  properties: { ...location, version, visit_order: { type: 'integer', minimum: 1, maximum: 1000000 } },
};

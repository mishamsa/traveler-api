import Fastify from 'fastify';
import { ValidationError } from './errors.js';
import { registerMetrics } from './metrics.js';
import * as jsonb from './repositories/jsonb.js';
import * as relational from './repositories/relational.js';
import * as schemas from './schemas.js';

// Порушення обмежень бази, спричинені даними клієнта
const CLIENT_DATA_ERRORS = new Set(['23502', '23514', '22001', '22003', '22007', '22008', '22021', '22P02']);

export function createApp(storage, { logger = false, locations = process.env.LOCATIONS_STORAGE ?? 'relational' } = {}) {
  const repository = { relational, jsonb }[locations];
  if (!repository) throw new Error(`Невідоме сховище локацій: ${locations}`);
  // Типи не перетворюються: рядок "100" не є числом
  const app = Fastify({ logger, ajv: { customOptions: { coerceTypes: false, multipleOfPrecision: 6 } } });

  // DELETE часто надсилають із Content-Type: application/json, але без тіла
  const parseJson = app.getDefaultJsonParser('error', 'error');
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (request, body, done) =>
    (body === '' ? done(null, undefined) : parseJson(request, body, done)));

  app.addHook('onSend', async (request, reply) => {
    reply.header('X-Content-Type-Options', 'nosniff');
  });

  app.setNotFoundHandler((request, reply) => reply.code(404).send({ error: 'Not found' }));

  app.setErrorHandler((error, request, reply) => {
    if (error.validation) {
      return reply.code(400).send({ error: 'Validation error', details: [error.message] });
    }
    if (error instanceof ValidationError) {
      return reply.code(400).send({ error: error.message, details: [error.rule] });
    }
    if (CLIENT_DATA_ERRORS.has(error.code)) {
      return reply.code(400).send({ error: 'Validation error', details: [error.constraint ?? 'Invalid value'] });
    }
    if (error.statusCode === 409) {
      return reply.code(409).send({ error: error.message, current_version: error.currentVersion });
    }
    if (error.statusCode >= 400 && error.statusCode < 500) {
      return reply.code(error.statusCode).send({ error: error.message });
    }
    request.log.error(error);
    return reply.code(500).send({ error: 'Internal server error' });
  });

  registerMetrics(app, storage);

  app.get('/health', async (request, reply) => {
    const started = performance.now();
    let status = 'healthy';
    try {
      await Promise.all(storage.pools.map((pool) => pool.query('SELECT 1')));
    } catch (error) {
      request.log.error(error);
      status = 'unhealthy';
    }
    return reply.code(status === 'healthy' ? 200 : 503).send({
      status,
      timestamp: new Date().toISOString(),
      uptime: Math.round(process.uptime() * 1000),
      database: { status, responseTime: Math.round(performance.now() - started) },
    });
  });

  const { params } = schemas;
  const dbFor = (request) => storage.forId(request.params.id);
  app.get('/api/travel-plans', { schema: { querystring: schemas.listQuery } },
    (request) => repository.listPlans(storage.pools, request.query));
  app.post('/api/travel-plans', { schema: { body: schemas.createPlan } },
    async (request, reply) => {
      const id = storage.newPlanId();
      return reply.code(201).send(await repository.createPlan(storage.forId(id), id, request.body));
    });
  app.get('/api/travel-plans/:id', { schema: { params } },
    (request) => repository.getPlan(dbFor(request), request.params.id));
  app.put('/api/travel-plans/:id', { schema: { params, body: schemas.updatePlan } },
    (request) => repository.updatePlan(dbFor(request), request.params.id, request.body));
  app.delete('/api/travel-plans/:id', { schema: { params } }, async (request, reply) => {
    await repository.deletePlan(dbFor(request), request.params.id);
    return reply.code(204).send();
  });

  app.post('/api/travel-plans/:id/locations', { schema: { params, body: schemas.createLocation } },
    async (request, reply) => reply.code(201).send(
      await repository.addLocation(dbFor(request), request.params.id,
        storage.newLocationId(request.params.id), request.body)));
  app.put('/api/locations/:id', { schema: { params, body: schemas.updateLocation } },
    (request) => repository.updateLocation(dbFor(request), request.params.id, request.body));
  app.delete('/api/locations/:id', { schema: { params } }, async (request, reply) => {
    await repository.deleteLocation(dbFor(request), request.params.id);
    return reply.code(204).send();
  });

  return app;
}

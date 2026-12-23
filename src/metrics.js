import client from 'prom-client';

/** Метрики у форматі Prometheus: запити, пул з'єднань, стан процесу Node.js. */
export function registerMetrics(app, storage) {
  const registry = new client.Registry();
  client.collectDefaultMetrics({ register: registry });

  const duration = new client.Histogram({
    name: 'http_request_duration_seconds',
    help: 'Тривалість HTTP-запитів',
    // Маршрут із :id, а не повний шлях, інакше кожен план створив би окрему серію
    labelNames: ['method', 'route', 'status'],
    buckets: [0.001, 0.0025, 0.005, 0.01, 0.025, 0.05, 0.1, 0.2, 0.5, 1, 2, 5],
    registers: [registry],
  });
  const conflicts = new client.Counter({
    name: 'optimistic_lock_conflicts_total',
    help: 'Оновлення, відхилені через застарілу версію',
    registers: [registry],
  });
  new client.Gauge({
    name: 'db_pool_connections',
    help: "З'єднання пулу за станом; waiting показує запити, які чекають на з'єднання",
    labelNames: ['state'],
    registers: [registry],
    collect() {
      const sum = (field) => storage.pools.reduce((total, pool) => total + pool[field], 0);
      this.set({ state: 'total' }, sum('totalCount'));
      this.set({ state: 'idle' }, sum('idleCount'));
      this.set({ state: 'waiting' }, sum('waitingCount'));
    },
  });

  app.addHook('onResponse', async (request, reply) => {
    const route = request.routeOptions.url ?? 'unknown';
    if (route === '/metrics') return;
    duration.observe({ method: request.method, route, status: reply.statusCode }, reply.elapsedTime / 1000);
    if (reply.statusCode === 409) conflicts.inc();
  });
  app.get('/metrics', async (request, reply) => reply.type(registry.contentType).send(await registry.metrics()));
}

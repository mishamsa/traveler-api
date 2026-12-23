/**
 * Спільна частина сценаріїв: етапи навантаження, дії користувача та підсумок за етапами.
 * Кожен запит отримує тег stage, тому видно, як змінюються метрики протягом тесту.
 */
import http from 'k6/http';
import exec from 'k6/execution';
import { check, sleep } from 'k6';
import { ENDPOINTS } from '../config/endpoints.js';

const SEED_PLANS = 200;
const OPERATIONS = ['GET plan', 'GET plans', 'POST plan', 'PUT plan', 'DELETE plan', 'POST location', 'DELETE location'];
const JSON_HEADERS = { 'Content-Type': 'application/json' };

/** stages: [{ name, duration (секунди), target }] */
export function buildOptions(stages) {
  const thresholds = {};
  stages.forEach((_, i) => {
    // Порогові умови, які завжди виконуються: завдяки ним k6 рахує метрики окремо для кожного етапу
    thresholds[`http_req_duration{stage:${i}}`] = ['max>=0'];
    thresholds[`http_req_failed{stage:${i}}`] = ['rate>=0'];
    thresholds[`http_reqs{stage:${i}}`] = ['count>=0'];
  });
  OPERATIONS.forEach((name) => { thresholds[`http_req_duration{name:${name}}`] = ['max>=0']; });
  return {
    setupTimeout: '2m',
    teardownTimeout: '2m',
    scenarios: {
      users: {
        executor: 'ramping-vus',
        startVUs: 0,
        gracefulRampDown: '10s',
        gracefulStop: '10s',
        stages: stages.map(({ duration, target }) => ({ duration: `${duration}s`, target })),
      },
    },
    thresholds,
    summaryTrendStats: ['avg', 'med', 'p(95)', 'p(99)', 'max'],
    systemTags: ['status', 'method', 'name', 'expected_response'],
    discardResponseBodies: false,
  };
}

function send(method, url, body, name, expected, tags = {}) {
  const response = http.request(method, url, body ? JSON.stringify(body) : null, {
    headers: JSON_HEADERS,
    timeout: '15s',
    tags: { ...tags, name },
    responseCallback: http.expectedStatuses(...expected),
  });
  check(response, { 'очікуваний статус': (r) => expected.includes(r.status) }, tags);
  return response;
}

export function setup() {
  const ids = [];
  for (let i = 0; i < SEED_PLANS; i++) {
    const plan = send('POST', ENDPOINTS.TRAVEL_PLANS, { title: `Базовий план ${i}`, budget: 1000 }, 'setup', [201]).json();
    for (let j = 0; j < 3; j++) {
      send('POST', ENDPOINTS.LOCATIONS_FOR_PLAN(plan.id), { name: `Локація ${j}`, budget: 50 }, 'setup', [201]);
    }
    ids.push(plan.id);
  }
  return ids;
}

export function teardown(ids) {
  ids.forEach((id) => send('DELETE', ENDPOINTS.TRAVEL_PLAN_BY_ID(id), null, 'teardown', [204]));
}

/** Одна дія користувача: 75% читання, 25% запис, далі пауза 0,5-1,5 с. */
export function createUser(stages) {
  const ends = [];
  stages.reduce((sum, { duration }) => { ends.push(sum + duration); return sum + duration; }, 0);

  return (ids) => {
    const elapsed = (Date.now() - exec.scenario.startTime) / 1000;
    const index = ends.findIndex((end) => elapsed < end);
    const tags = { stage: String(index === -1 ? stages.length - 1 : index) };
    const id = ids[Math.floor(Math.random() * ids.length)];
    const dice = Math.random();

    if (dice < 0.6) {
      send('GET', ENDPOINTS.TRAVEL_PLAN_BY_ID(id), null, 'GET plan', [200], tags);
    } else if (dice < 0.75) {
      send('GET', ENDPOINTS.TRAVEL_PLANS, null, 'GET plans', [200], tags);
    } else if (dice < 0.85) {
      const plan = send('POST', ENDPOINTS.TRAVEL_PLANS, { title: 'План із навантажувального тесту', budget: 500 }, 'POST plan', [201], tags);
      if (plan.status === 201) {
        send('DELETE', ENDPOINTS.TRAVEL_PLAN_BY_ID(plan.json('id')), null, 'DELETE plan', [204], tags);
      }
    } else if (dice < 0.95) {
      const plan = send('GET', ENDPOINTS.TRAVEL_PLAN_BY_ID(id), null, 'GET plan', [200], tags);
      if (plan.status === 200) {
        // 409 тут не помилка: план міг змінити інший віртуальний користувач
        send('PUT', ENDPOINTS.TRAVEL_PLAN_BY_ID(id), { budget: Math.floor(Math.random() * 5000), version: plan.json('version') },
          'PUT plan', [200, 409], tags);
      }
    } else {
      const location = send('POST', ENDPOINTS.LOCATIONS_FOR_PLAN(id), { name: 'Тимчасова локація' }, 'POST location', [201], tags);
      if (location.status === 201) {
        send('DELETE', ENDPOINTS.LOCATION_BY_ID(location.json('id')), null, 'DELETE location', [204], tags);
      }
    }
    sleep(0.5 + Math.random());
  };
}

/** Таблиця за етапами в консоль і ті самі дані у JSON. */
export function createSummary(title, stages) {
  return (data) => {
    const value = (metric, i, key) => data.metrics[`${metric}{stage:${i}}`]?.values[key] ?? 0;
    const rows = stages.map((stage, i) => ({
      ...stage,
      rps: value('http_reqs', i, 'count') / stage.duration,
      avg: value('http_req_duration', i, 'avg'),
      p95: value('http_req_duration', i, 'p(95)'),
      p99: value('http_req_duration', i, 'p(99)'),
      max: value('http_req_duration', i, 'max'),
      failed: value('http_req_failed', i, 'rate') * 100,
    }));
    const operations = Object.fromEntries(OPERATIONS.map((name) => {
      const { values } = data.metrics[`http_req_duration{name:${name}}`];
      return [name, { avg: values.avg, p95: values['p(95)'] }];
    }));
    const total = {
      requests: data.metrics.http_reqs.values.count,
      avg: data.metrics.http_req_duration.values.avg,
      p95: data.metrics.http_req_duration.values['p(95)'],
      failed: data.metrics.http_req_failed.values.rate * 100,
    };
    const cell = (text, width) => String(text).padStart(width);
    const table = [
      `\n${title}`,
      `${'Етап'.padEnd(24)}${cell('VU', 6)}${cell('Запитів/с', 12)}${cell('avg, мс', 10)}${cell('p95, мс', 10)}${cell('p99, мс', 10)}${cell('max, мс', 10)}${cell('Помилки', 10)}`,
      ...rows.map((r) => r.name.padEnd(24) + cell(r.target, 6) + cell(r.rps.toFixed(0), 12) + cell(r.avg.toFixed(1), 10)
        + cell(r.p95.toFixed(1), 10) + cell(r.p99.toFixed(1), 10) + cell(r.max.toFixed(0), 10) + cell(`${r.failed.toFixed(2)}%`, 10)),
      `За операціями (avg / p95, мс): ${OPERATIONS.map((name) => `${name} ${operations[name].avg.toFixed(1)}/${operations[name].p95.toFixed(1)}`).join('; ')}`,
      `Усього запитів: ${total.requests}, http_req_duration avg=${total.avg.toFixed(1)} мс, p95=${total.p95.toFixed(1)} мс, http_req_failed=${total.failed.toFixed(2)}%\n`,
    ].join('\n');
    return {
      stdout: `${table}\n`,
      [__ENV.REPORT || '/dev/null']: JSON.stringify({ title, stages: rows, operations, total }, null, 2),
    };
  };
}

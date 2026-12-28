/**
 * Спільна частина сценаріїв: етапи навантаження, дії користувача та підсумок за етапами.
 * Кожен запит отримує тег stage, тому видно, як змінюються метрики протягом тесту.
 */
import http from 'k6/http';
import exec from 'k6/execution';
import { check, sleep } from 'k6';
import { Rate } from 'k6/metrics';
import { ENDPOINTS } from '../config/endpoints.js';

const SEED_PLANS = 1000;
/** Частка PUT, які отримали 409, бо план змінив інший користувач, поки цей редагував. */
const putConflicts = new Rate('put_conflicts');
const pause = (min, max) => sleep(min + Math.random() * (max - min));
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
    thresholds[`put_conflicts{stage:${i}}`] = ['rate>=0'];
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

/**
 * Одна дія користувача: 60% перегляд плану, 15% список, 10% створення й видалення плану,
 * 10% редагування плану, 5% додавання й видалення локації. Після кожної дії пауза 0,5-1,5 с.
 *
 * Між читанням плану і PUT користувач 2-5 с редагує форму. За цей час план може змінити хтось інший,
 * тоді PUT отримує 409, а користувач перечитує план і повторює зміну.
 */
export function createUser(stages) {
  const ends = [];
  stages.reduce((sum, { duration }) => { ends.push(sum + duration); return sum + duration; }, 0);

  // Етап визначається перед кожним запитом, бо за час паузи він міг змінитися
  const stageTags = () => {
    const elapsed = (Date.now() - exec.scenario.startTime) / 1000;
    const index = ends.findIndex((end) => elapsed < end);
    return { stage: String(index === -1 ? stages.length - 1 : index) };
  };
  const call = (method, url, body, name, expected) => send(method, url, body, name, expected, stageTags());

  const editPlan = (id) => {
    const url = ENDPOINTS.TRAVEL_PLAN_BY_ID(id);
    const budget = Math.floor(Math.random() * 5000);
    for (let attempt = 0; attempt < 2; attempt++) {
      const plan = call('GET', url, null, 'GET plan', [200]);
      if (plan.status !== 200) return;
      if (attempt === 0) pause(2, 5); // заповнення форми
      else pause(1, 2); // перегляд чужих змін перед повтором
      const response = call('PUT', url, { budget, version: plan.json('version') }, 'PUT plan', [200, 409]);
      putConflicts.add(response.status === 409, stageTags());
      if (response.status !== 409) return;
    }
  };

  return (ids) => {
    const id = ids[Math.floor(Math.random() * ids.length)];
    const dice = Math.random();

    if (dice < 0.6) {
      call('GET', ENDPOINTS.TRAVEL_PLAN_BY_ID(id), null, 'GET plan', [200]);
    } else if (dice < 0.75) {
      call('GET', ENDPOINTS.TRAVEL_PLANS, null, 'GET plans', [200]);
    } else if (dice < 0.85) {
      const plan = call('POST', ENDPOINTS.TRAVEL_PLANS, { title: 'План із навантажувального тесту', budget: 500 }, 'POST plan', [201]);
      if (plan.status === 201) {
        pause(1, 3);
        call('DELETE', ENDPOINTS.TRAVEL_PLAN_BY_ID(plan.json('id')), null, 'DELETE plan', [204]);
      }
    } else if (dice < 0.95) {
      editPlan(id);
    } else {
      const location = call('POST', ENDPOINTS.LOCATIONS_FOR_PLAN(id), { name: 'Тимчасова локація' }, 'POST location', [201]);
      if (location.status === 201) {
        pause(1, 3);
        call('DELETE', ENDPOINTS.LOCATION_BY_ID(location.json('id')), null, 'DELETE location', [204]);
      }
    }
    pause(0.5, 1.5);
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
      conflicts: value('put_conflicts', i, 'rate') * 100,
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
      puts: (data.metrics.put_conflicts?.values.passes ?? 0) + (data.metrics.put_conflicts?.values.fails ?? 0),
      conflicts: data.metrics.put_conflicts?.values.passes ?? 0,
    };
    const cell = (text, width) => String(text).padStart(width);
    const table = [
      `\n${title}`,
      `${'Етап'.padEnd(24)}${cell('VU', 6)}${cell('Запитів/с', 12)}${cell('avg, мс', 10)}${cell('p95, мс', 10)}${cell('p99, мс', 10)}${cell('max, мс', 10)}${cell('Помилки', 10)}${cell('PUT 409', 10)}`,
      ...rows.map((r) => r.name.padEnd(24) + cell(r.target, 6) + cell(r.rps.toFixed(0), 12) + cell(r.avg.toFixed(1), 10)
        + cell(r.p95.toFixed(1), 10) + cell(r.p99.toFixed(1), 10) + cell(r.max.toFixed(0), 10) + cell(`${r.failed.toFixed(2)}%`, 10)
        + cell(`${r.conflicts.toFixed(1)}%`, 10)),
      `За операціями (avg / p95, мс): ${OPERATIONS.map((name) => `${name} ${operations[name].avg.toFixed(1)}/${operations[name].p95.toFixed(1)}`).join('; ')}`,
      `Усього запитів: ${total.requests}, http_req_duration avg=${total.avg.toFixed(1)} мс, p95=${total.p95.toFixed(1)} мс, http_req_failed=${total.failed.toFixed(2)}%`,
      `PUT plan: ${total.puts}, з них 409 через одночасне редагування: ${total.conflicts} (${(100 * total.conflicts / (total.puts || 1)).toFixed(1)}%)\n`,
    ].join('\n');
    return {
      stdout: `${table}\n`,
      [__ENV.REPORT || '/dev/null']: JSON.stringify({ title, stages: rows, operations, total }, null, 2),
    };
  };
}

# Traveler API

> Код, тести та сценарії в цьому репозиторії написано з використанням ШІ (Claude, Anthropic).

REST API для спільного планування подорожей. Кілька користувачів можуть одночасно змінювати один план без втрати даних.

## Засоби

- Node.js 22, Fastify
- PostgreSQL 16+, драйвер `pg`, SQL-запити з параметрами
- Тести: `node:test`, Hurl

## Структура

| Шлях | Вміст |
|---|---|
| `src/server.js` | Запуск сервера |
| `src/app.js` | Маршрути, перевірка даних, обробка помилок |
| `src/repositories/` | Плани й локації: `relational` (окрема таблиця) і `jsonb` (масив у рядку плану) |
| `src/schemas.js` | JSON-схеми запитів |
| `src/db.js`, `src/migrate.js` | Пул з'єднань, транзакції, міграції |
| `db/migrations/` | SQL-сценарії схеми |
| `src/storage.js` | Вибір бази: одна або 16 секцій |
| `tools/shard-sql.js` | SQL-сценарій для всіх секцій |
| `docs/` | Опис API у форматі OpenAPI, схема бази |
| `tests/*.hurl` | HTTP-тести |
| `tests/integration/` | Тести конкурентного доступу |

## Запуск

```bash
npm ci
cp .env.example .env      # вкажіть адресу своєї бази
node --env-file=.env src/migrate.js
node --env-file=.env src/server.js
```

Перевірка: http://localhost:4567/health

## Запуск у Docker

```bash
cp .env.example .env      # змініть DB_PASSWORD
docker compose up --build
```

## Реплікація PostgreSQL

| Варіант | Команда |
|---|---|
| Логічна | `docker compose -f docker-compose.yml -f compose.logical.yml up --build` |
| Фізична асинхронна, 2 репліки | `docker compose -f docker-compose.yml -f compose.physical.yml up --build` |
| Фізична синхронна | те саме з додатковим `-f compose.sync.yml` |

Master доступний на порту 5432, репліки на 55432 і 55433. Перед зміною варіанта видаліть томи: `docker compose down -v`.

## Шардинг

```bash
docker compose -f compose.sharding.yml up --build
```

Чотири вузли PostgreSQL містять по чотири бази. План і його локації лежать в одній базі, її визначає остання цифра UUID за файлом `config/mapping.json`. Застосувати SQL-сценарій до всіх 16 баз або до жодної:

```bash
docker compose -f compose.sharding.yml exec -T app node tools/shard-sql.js - < script.sql
```

## Зберігання локацій у JSONB

Міграція `003_locations_jsonb.sql` переносить локації в стовпець `travel_plans.locations`. Спосіб зберігання вибирає змінна `LOCATIONS_STORAGE`: `relational` або `jsonb`. Під час роботи дані між варіантами не синхронізуються, тому перемикати їх на заповненій базі треба разом із перенесенням.

## Моніторинг

```bash
docker compose -f docker-compose.yml -f compose.monitoring.yml up --build
```

Застосунок віддає метрики на `/metrics`, Prometheus збирає їх щоп'ять секунд. Grafana з готовою панеллю «Traveler API»: http://localhost:3000, користувач `admin`, пароль зі змінної `GRAFANA_PASSWORD`. Правила сповіщень описано в `monitoring/alerts.yml`.

## Тести

```bash
npm test                                                            # потрібна змінна DATABASE_URL
hurl --test tests/*.hurl --variables-file tests/variables.properties  # потрібен запущений сервер
```

Опис API в `docs/travel_api_swagger.json` можна переглянути у Swagger Editor.

## Навантажувальні тести k6

Сценарії викладача лежать у `tests/performance-tests/tests`, власні в `tests/performance-tests/scenarios`.

```bash
k6 run tests/performance-tests/tests/smoke-test.js
k6 run tests/performance-tests/scenarios/load.js        # також stress.js, spike.js, endurance.js
```

Адресу сервера задає змінна `API_URL`, файл для результатів у JSON змінна `REPORT`.

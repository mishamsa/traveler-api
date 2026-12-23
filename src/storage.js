import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createPool } from './db.js';

/**
 * Сховище визначає, у якій базі лежить план. Решта коду працює однаково
 * і з однією базою, і з 16 секціями.
 */

/** Одна база для всіх планів. */
export function singleStorage(pool) {
  return {
    pools: [pool],
    forId: () => pool,
    newPlanId: () => randomUUID(),
    newLocationId: () => randomUUID(),
    close: () => pool.end(),
  };
}

/** Читає mapping.json: { "0": { host, port, database }, ..., "f": {...} }. */
export function readMapping(file) {
  const mapping = JSON.parse(readFileSync(file, 'utf8'));
  const keys = Object.keys(mapping).sort().join('');
  if (keys !== '0123456789abcdef') throw new Error(`${file} має описувати 16 баз: 0-9 та a-f`);
  return mapping;
}

/** 16 віртуальних вузлів: базу визначає остання шістнадцяткова цифра UUID. */
export function shardedStorage(mapping, { user, password, max = 4 }) {
  const pools = Object.fromEntries(Object.entries(mapping).map(([key, target]) =>
    [key, createPool({ ...target, user, password, max })]));
  return {
    pools: Object.values(pools),
    forId: (id) => pools[id.at(-1).toLowerCase()],
    // id створює застосунок, а не база: він потрібен, щоб вибрати базу для INSERT
    newPlanId: () => randomUUID(),
    // Остання цифра збігається з планом, тож локацію можна знайти за її власним id
    newLocationId: (planId) => randomUUID().slice(0, -1) + planId.at(-1).toLowerCase(),
    close: () => Promise.all(Object.values(pools).map((pool) => pool.end())),
  };
}

export function createStorage(env = process.env) {
  if (!env.SHARD_MAP) return singleStorage(createPool());
  return shardedStorage(readMapping(env.SHARD_MAP), {
    user: env.DB_USER, password: env.DB_PASSWORD, max: Number(env.SHARD_POOL ?? 4),
  });
}

/** Spike: різкий сплеск зі 100 до 3000 користувачів за 5 секунд. */
import { buildOptions, createSummary, createUser } from './common.js';

const stages = [
  { name: 'Звичайний рівень', duration: 60, target: 100 },
  { name: 'Сплеск', duration: 5, target: 3000 },
  ...[1, 2, 3, 4, 5, 6].map((i) => ({ name: `Пік ${i * 10} с`, duration: 10, target: 3000 })),
  { name: 'Різкий спад', duration: 5, target: 100 },
  ...[1, 2, 3, 4, 5, 6].map((i) => ({ name: `Після спаду ${i * 10} с`, duration: 10, target: 100 })),
];

export { setup, teardown } from './common.js';
export const options = buildOptions(stages);
export const handleSummary = createSummary('Spike testing', stages);
export default createUser(stages);

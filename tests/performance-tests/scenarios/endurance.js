/** Endurance: помірне навантаження протягом 30 хвилин. */
import { buildOptions, createSummary, createUser } from './common.js';

const stages = [
  { name: 'Наростання', duration: 30, target: 200 },
  ...[1, 2, 3, 4, 5, 6].map((i) => ({ name: `Хвилини ${i * 5 - 5}-${i * 5}`, duration: 300, target: 200 })),
  { name: 'Зниження', duration: 20, target: 0 },
];

export { setup, teardown } from './common.js';
export const options = buildOptions(stages);
export const handleSummary = createSummary('Endurance testing', stages);
export default createUser(stages);

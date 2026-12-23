/** Load: поступове зростання до 1000 користувачів і стабільне навантаження. */
import { buildOptions, createSummary, createUser } from './common.js';

const stages = [
  { name: 'Наростання', duration: 60, target: 1000 },
  { name: 'Утримання 1', duration: 80, target: 1000 },
  { name: 'Утримання 2', duration: 80, target: 1000 },
  { name: 'Утримання 3', duration: 80, target: 1000 },
  { name: 'Зниження', duration: 30, target: 0 },
];

export { setup, teardown } from './common.js';
export const options = buildOptions(stages);
export const handleSummary = createSummary('Load testing', stages);
export default createUser(stages);

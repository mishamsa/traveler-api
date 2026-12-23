/** Stress: ступінчасте збільшення навантаження до відмови, потім перевірка відновлення. */
import { buildOptions, createSummary, createUser } from './common.js';

const stages = [500, 1000, 1500, 2000, 3000, 4000, 5000].flatMap((target) => [
  { name: `Перехід до ${target}`, duration: 15, target },
  { name: `Утримання ${target}`, duration: 40, target },
]).concat([
  { name: 'Спад до 500', duration: 15, target: 500 },
  { name: 'Відновлення 1', duration: 20, target: 500 },
  { name: 'Відновлення 2', duration: 20, target: 500 },
]);

export { setup, teardown } from './common.js';
export const options = buildOptions(stages);
export const handleSummary = createSummary('Stress testing', stages);
export default createUser(stages);

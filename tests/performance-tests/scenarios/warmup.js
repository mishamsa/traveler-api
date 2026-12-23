/** Короткий прогрів перед вимірюванням: заповнює пул з'єднань і дає рушію JavaScript оптимізувати код. */
import { buildOptions, createSummary, createUser } from './common.js';

const stages = [{ name: 'Прогрів', duration: 20, target: 300 }];

export { setup, teardown } from './common.js';
export const options = buildOptions(stages);
export const handleSummary = createSummary('Warm-up', stages);
export default createUser(stages);

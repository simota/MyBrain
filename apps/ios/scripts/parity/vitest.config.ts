import { defineConfig } from 'vitest/config';

// Runs only the web-parity fixture generator (see generate_web_parity.test.ts).
export default defineConfig({
  root: __dirname,
  test: { environment: 'node', include: ['generate_web_parity.test.ts'] },
});

import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'jsdom',
    setupFiles: './src/setupTests.ts',
    globals: true,
    include: ['src/**/*.{test,spec}.{ts,tsx}'],
    // The App mounts a large tree and runs a chain of async invokes; the
    // default 5s is tight on a loaded CI runner (the a11y test already asks
    // for 10s inside the test).
    testTimeout: 15000,
    hookTimeout: 15000,
    // The App tests mount a large tree; running all 76 jsdom files in
    // parallel starves them and produces load-dependent timeouts (they pass
    // in isolation and with two workers).
    maxWorkers: 2,
  },
});

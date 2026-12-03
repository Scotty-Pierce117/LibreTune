import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // The engine is pure TypeScript + canvas-API types. No DOM is needed at
    // runtime: tests draw into recording proxies and stub contexts, never a
    // real rasterizer (see src/golden/recordingContext.ts).
    environment: 'node',
    globals: true,
    include: ['src/**/*.{test,spec}.ts'],
  },
});

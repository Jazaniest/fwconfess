import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.js'],
    exclude: ['node_modules/**', '.claude/**'],
    globalSetup: ['./tests/global-setup.js'],
    setupFiles: ['./tests/setup.js'],
    // Test DB (MySQL) dipakai bersama, jadi file test berjalan berurutan.
    fileParallelism: false,
    coverage: {
      provider: 'v8',
      reportOnFailure: true,
      include: ['src/**/*.js', 'server.js'],
      reporter: ['text-summary', 'html'],
    },
  },
});

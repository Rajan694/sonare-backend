import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    globalSetup: ['./test/globalSetup.ts'],
    setupFiles: ['./test/setup.ts'],
    include: ['test/**/*.test.ts'],
    testTimeout: 10000,
    hookTimeout: 10000,
    fileParallelism: false,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'html'],
      include: ['src/**/*.ts'],
      exclude: [
        'src/server.ts',
        'src/db/create.ts',
        'src/db/migrate.ts',
        'src/services/peaks.ts',
        'src/db/index.ts',
        'src/db/schema.ts',
      ],
      thresholds: {
        lines: 90,
        branches: 70,
      },
    },
    env: {
      NODE_ENV: 'test',
      // Never send real mail from tests, even when .env has a Resend key (dotenv keeps this).
      RESEND_API_KEY: '',
      // Nor reach a real AI provider: tests add their own with a stubbed fetch.
      OPENROUTER_API_KEY: '',
      GEMINI_API_KEY: '',
      // Nor send the real Piped key anywhere: tests that need one set config.PIPED_KEY themselves.
      PIPED_KEY: '',
      REDIS_URL: 'redis://127.0.0.1:6379/15',
      JWT_SECRET: 'test_secret_for_vitest_runner_sonare',
      PORT: '3099',
    },
  },
});

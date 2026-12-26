import path from 'node:path'
import { storybookTest } from '@storybook/addon-vitest/vitest-plugin'
import { playwright } from '@vitest/browser-playwright'
import { defineConfig } from 'vitest/config'
import { mouse } from './tests/field/mouse.ts'
import { leavesPartsOutOfTheGraph, notesPartsAsked } from './tests/lib/parts-asked.ts'

export const storybookProject = {
  plugins: [storybookTest({ configDir: path.resolve(import.meta.dirname, '.storybook'), initialGlobals: { exercise: true } })],
  test: {
    name: 'storybook',
    testTimeout: 60_000,
    provide: { theme: 'light' as const },
    setupFiles: ['./tests/storybook/theme.ts'],
    browser: { enabled: true, headless: true, provider: playwright(), instances: [{ browser: 'chromium' as const }] },
  },
}

const selecting = process.env.EMUL_SELECTING_TESTS === 'yes'

export default defineConfig({
  plugins: [selecting ? leavesPartsOutOfTheGraph() : notesPartsAsked()],
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, './src'),
    },
  },
  test: {
    environment: 'node',
    pool: 'forks',
    ...(!process.env.CI && { maxWorkers: '50%' }),
    testTimeout: 60_000,
    hookTimeout: 600_000,
    tags: [{ name: 'slow', timeout: 600_000 }, { name: 'timed' }, ...['core', 'hal', 'avr', 'stm32', 'pic', 'arduino', 'stm32duino'].map(images => ({ name: `needs-${images}` }))],
    setupFiles: [
      './tests/setup.ts',
      ...(process.env.EMUL_WORKERS ? ['./scripts/lib/workers-preload.ts'] : []),
      ...(process.env.EMUL_TIMING === 'adaptive' ? ['./scripts/lib/adaptive-preload.ts'] : []),
    ],
    projects: [
      { extends: true, test: { name: 'sim', globalSetup: './tests/global-setup.ts', include: ['tests/sim/**/*.test.ts'] } },
      { extends: true, test: { name: 'firmware', globalSetup: './tests/global-setup.ts', include: ['tests/firmware/**/*.test.ts'] } },
      { extends: false, resolve: { alias: { '@': path.resolve(import.meta.dirname, 'src') } }, test: { name: 'storybook-docs', maxWorkers: 4, maxConcurrency: 16, include: ['tests/storybook/**/*.test.ts'], testTimeout: 30_000, hookTimeout: 30_000, expect: { poll: { timeout: 5000 } } } },
      { extends: false, resolve: { alias: { '@': path.resolve(import.meta.dirname, 'src') } }, test: { name: 'app', include: ['tests/app/**/*.test.ts'], testTimeout: 60_000, hookTimeout: 30_000, expect: { poll: { timeout: 10_000 } } } },
      { extends: './vite.ui.ts', ...storybookProject },
      {
        extends: './vite.ui.ts',
        optimizeDeps: { entries: ['src/main.tsx', 'tests/field/**/*.test.{ts,tsx}'] },
        test: {
          name: 'field',
          setupFiles: ['./tests/field/setup.ts'],
          include: ['tests/field/**/*.test.{ts,tsx}'],
          testTimeout: 30_000,
          browser: { enabled: true, commands: { mouse }, headless: true, provider: playwright(), instances: [{ browser: 'chromium' }] },
        },
      },
      {
        extends: './vite.ui.ts',
        optimizeDeps: { entries: ['src/main.tsx', 'tests/storage/**/*.test.{ts,tsx}'] },
        test: {
          name: 'storage',
          include: ['tests/storage/**/*.test.{ts,tsx}'],
          fileParallelism: false,
          testTimeout: 30_000,
          browser: { enabled: true, headless: true, provider: playwright(), instances: [{ browser: 'chromium' }] },
        },
      },
    ],
  },
})

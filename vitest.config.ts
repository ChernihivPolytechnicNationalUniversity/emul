import path from 'node:path'
import { storybookTest } from '@storybook/addon-vitest/vitest-plugin'
import { playwright } from '@vitest/browser-playwright'
import { defineConfig } from 'vitest/config'
import { mouse, swipeUp } from './tests/field/mouse.ts'
import { holdPartFiles, letPartFiles, partFilesAsked } from './tests/storage/part-files.ts'
import { limitsCases } from './tests/lib/cases-per-file.ts'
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

/** What the tests are about, a folder each: how things work, and how parts and boards are drawn and described. */
const works = ['boards', 'chips', 'editor', 'net', 'parts', 'projects', 'solver', 'tools', 'wires']
const standards = ['looks', 'standards']
const inFolders = (folders: string[]) => folders.map(folder => `tests/${folder}/*.test.ts`)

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
    ...(!selecting && { reporters: ['default', ...(process.env.GITHUB_ACTIONS ? ['github-actions'] : []), limitsCases()] }),
    testTimeout: process.env.CI ? 20_000 : 10_000, // GitHub's machines are slower
    hookTimeout: 600_000,
    expect: { requireAssertions: true }, // a loop over nothing proves nothing
    tags: [{ name: 'slow', timeout: 600_000 }, { name: 'timed' }, ...['core', 'hal', 'avr', 'stm32', 'pic', 'arduino', 'stm32duino', 'esp8266'].map(images => ({ name: `needs-${images}` }))],
    setupFiles: [
      './tests/setup.ts',
      ...(process.env.EMUL_WORKERS ? ['./scripts/lib/workers-preload.ts'] : []),
      ...(process.env.EMUL_TIMING === 'adaptive' ? ['./scripts/lib/adaptive-preload.ts'] : []),
    ],
    projects: [
      { extends: true, test: { name: 'sim', globalSetup: './tests/global-setup.ts', include: inFolders(works) } },
      { extends: true, test: { name: 'standards', globalSetup: './tests/global-setup.ts', include: inFolders(standards) } },
      { extends: true, test: { name: 'compilers', globalSetup: './tests/global-setup.ts', include: ['tests/compilers/*.test.ts'] } },
      { extends: false, resolve: { alias: { '@': path.resolve(import.meta.dirname, 'src') } }, test: { name: 'app', include: ['tests/app/**/*.test.ts'], testTimeout: 60_000, hookTimeout: 30_000, expect: { requireAssertions: true, poll: { timeout: 10_000 } } } },
      { extends: './vite.ui.ts', ...storybookProject },
      {
        extends: './vite.ui.ts',
        optimizeDeps: { entries: ['src/main.tsx', '.storybook/preview.tsx', 'tests/field/**/*.test.{ts,tsx}'] },
        test: {
          name: 'field',
          expect: { requireAssertions: true },
          setupFiles: ['./tests/field/setup.ts'],
          include: ['tests/field/**/*.test.{ts,tsx}'],
          testTimeout: 30_000,
          browser: { enabled: true, commands: { mouse, swipeUp }, headless: true, provider: playwright(), instances: [{ browser: 'chromium' }] },
        },
      },
      {
        extends: './vite.ui.ts',
        optimizeDeps: { entries: ['src/main.tsx', 'tests/storage/**/*.test.{ts,tsx}'] },
        test: {
          name: 'storage',
          expect: { requireAssertions: true },
          include: ['tests/storage/**/*.test.{ts,tsx}'],
          testTimeout: 30_000,
          browser: { enabled: true, commands: { holdPartFiles, partFilesAsked, letPartFiles }, headless: true, provider: playwright(), instances: [{ browser: 'chromium' }] },
        },
      },
    ],
  },
})

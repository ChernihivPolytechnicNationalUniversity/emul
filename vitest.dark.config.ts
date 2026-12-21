import path from 'node:path'
import { storybookTest } from '@storybook/addon-vitest/vitest-plugin'
import { defineConfig, mergeConfig } from 'vitest/config'
import ui from './vite.ui.ts'
import { storybookProject } from './vitest.config.ts'

export default mergeConfig(
  ui,
  defineConfig({
    plugins: [storybookTest({ configDir: path.resolve(import.meta.dirname, '.storybook'), initialGlobals: { theme: 'dark', exercise: true } })],
    test: { ...storybookProject.test, name: 'storybook-dark', provide: { theme: 'dark' } },
  }),
)

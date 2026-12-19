import path from 'node:path'
import { defineMain } from '@storybook/react-vite/node'
import { mergeConfig } from 'vite'

export default defineMain({
  framework: {
    name: '@storybook/react-vite',
    options: { strictMode: true, builder: { viteConfigPath: path.resolve(import.meta.dirname, '../vite.ui.ts') } },
  },
  stories: ['../src/**/*.mdx', '../src/**/*.stories.tsx'],
  storySorts: [{ order: ['Introduction', 'Foundations', 'Field', 'UI'] }],
  addons: ['@storybook/addon-docs', '@storybook/addon-a11y', '@storybook/addon-themes', '@storybook/addon-vitest'],
  staticDirs: [{ from: '../public/loader', to: '/loader' }],
  core: { disableTelemetry: true, disableWhatsNewNotifications: true, crossOriginIsolated: true },
  features: { sidebarOnboardingChecklist: false, menuOnboardingChecklist: false },
  viteFinal: (config) => mergeConfig(config, { build: { chunkSizeWarningLimit: 4096 } }),
})

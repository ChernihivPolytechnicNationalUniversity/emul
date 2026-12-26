import path from 'node:path'
import { storybookTest } from '@storybook/addon-vitest/vitest-plugin'
import { playwright } from '@vitest/browser-playwright'
import { defineConfig, mergeConfig } from 'vitest/config'
import { runningInVisualContainer, VISUAL_IN_CONTAINER_ENV, VISUAL_WS_ENDPOINT_ENV } from './scripts/lib/visual-browser.ts'
import ui from './vite.ui.ts'

const wsEndpoint = process.env[VISUAL_WS_ENDPOINT_ENV]
if (!wsEndpoint && !runningInVisualContainer()) {
  throw new Error(`Run the visual pass with \`pnpm test:visual\`: it starts the browser in the pinned Playwright container, or set ${VISUAL_IN_CONTAINER_ENV}=1 inside that image.`)
}

const THEMES = ['light', 'dark'] as const
const configDir = path.resolve(import.meta.dirname, '.storybook')
const baselineDir = path.resolve(import.meta.dirname, 'tests/visual')
const diffDir = path.resolve(import.meta.dirname, '.vitest/visual')

type ScreenshotPathData = { arg: string; ext: string; browserName: string; testFileDirectory: string; testFileName: string }

const imageIn =
  (dir: string) =>
  ({ arg, ext, browserName, testFileDirectory, testFileName }: ScreenshotPathData) =>
    path.join(dir, testFileDirectory, testFileName, `${arg}-${browserName}${ext}`)

export default mergeConfig(
  ui,
  defineConfig({
    test: {
      maxWorkers: 2,
      attachmentsDir: '.vitest/attachments',
      projects: THEMES.map((theme) => ({
        extends: true,
        plugins: [storybookTest({ configDir, initialGlobals: { theme, visual: true }, tags: { skip: ['overlay'] } })],
        test: {
          name: `visual-${theme}`,
          setupFiles: ['./tests/storybook/theme.ts', './tests/storybook/visual.ts'],
          provide: { theme },
          browser: {
            enabled: true,
            headless: true,
            api: { allowWrite: true },
            provider: playwright(wsEndpoint ? { connectOptions: { wsEndpoint, exposeNetwork: '<loopback>' } } : {}),
            instances: [{ browser: 'chromium' as const }],
            expect: {
              toMatchScreenshot: {
                resolveScreenshotPath: imageIn(baselineDir),
                resolveDiffPath: imageIn(diffDir),
              },
            },
          },
        },
      })),
    },
  }),
)

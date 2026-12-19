import { addons } from 'storybook/manager-api'
import { create } from 'storybook/theming'

const preferredBase = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'

addons.setConfig({ theme: create({ base: preferredBase, brandTitle: 'εmul components' }) })

import { restoreSelection } from '../src/docs/selection'
import { RESET_STORY_ARGS, STORY_ARGS_UPDATED } from 'storybook/internal/core-events'
import { addons } from 'storybook/manager-api'
import { create } from 'storybook/theming'

const preferredBase = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'

addons.setConfig({ theme: create({ base: preferredBase, brandTitle: 'εmul components' }) })

addons.register('emul/control-defaults', api => {
  let pending: string | undefined
  let revision = 0
  api.on(RESET_STORY_ARGS, ({ storyId, argNames }: { storyId: string; argNames?: string[] }) => {
    if (argNames?.length || api.getCurrentStoryData()?.id !== storyId) return
    pending = storyId
    for (const file of document.querySelectorAll<HTMLInputElement>('.docblock-argstable input[type=file]')) file.value = ''
  })
  api.on(STORY_ARGS_UPDATED, ({ storyId }: { storyId: string }) => {
    if (pending !== storyId) return
    pending = undefined
    void api.setAddonState('emul/control-defaults', { storyId, revision: ++revision })
  })
  document.addEventListener('change', event => {
    if (!(event.target instanceof HTMLSelectElement)) return
    const story = api.getCurrentStoryData()
    if (story?.type === 'story') restoreSelection(event.target, story)
  }, true)
})

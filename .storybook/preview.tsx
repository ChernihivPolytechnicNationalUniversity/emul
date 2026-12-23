import a11y from '@storybook/addon-a11y'
import docs from '@storybook/addon-docs'
import { DocsContainer, type DocsContainerProps } from '@storybook/addon-docs/blocks'
import themes, { withThemeByClassName } from '@storybook/addon-themes'
import { definePreview } from '@storybook/react-vite'
import { type PropsWithChildren, useLayoutEffect, useSyncExternalStore } from 'react'
import { GLOBALS_UPDATED, SET_GLOBALS, RESET_STORY_ARGS } from 'storybook/internal/core-events'
import type { Globals } from 'storybook/internal/types'
import { addons, useArgs, useEffect, useState } from 'storybook/preview-api'
import { themes as docsThemes } from 'storybook/theming'
import { Comparison } from '../src/docs/comparison'
import { guides } from '../src/docs/component-guides'
import { ComponentDocs } from '../src/docs/ComponentDocs'
import { liveArgs } from '../src/docs/live-args'
import '../src/index.css'
import './preview.css'
import '../src/docs/pages.css'

type Channel = DocsContainerProps['context']['channel']
type GlobalsPayload = { globals: Globals }

const isDark = (globals: Globals | undefined) => globals?.theme === 'dark'

function currentGlobals(channel: Channel): Globals | undefined {
  const [payload]: (GlobalsPayload | undefined)[] = channel.last(GLOBALS_UPDATED) ?? channel.last(SET_GLOBALS) ?? []
  return payload?.globals
}

type ThemeStore = { subscribe: (notify: () => void) => () => void; isDark: () => boolean }

const themeStores = new WeakMap<Channel, ThemeStore>()

function themeStoreOf(channel: Channel): ThemeStore {
  const known = themeStores.get(channel)
  if (known) return known
  let dark = isDark(currentGlobals(channel))
  const store: ThemeStore = {
    subscribe(notify) {
      const follow = ({ globals }: GlobalsPayload) => {
        dark = isDark(globals)
        notify()
      }
      channel.on(SET_GLOBALS, follow)
      channel.on(GLOBALS_UPDATED, follow)
      dark = isDark(currentGlobals(channel))
      return () => {
        channel.off(SET_GLOBALS, follow)
        channel.off(GLOBALS_UPDATED, follow)
      }
    },
    isDark: () => dark,
  }
  themeStores.set(channel, store)
  return store
}

function ThemedDocsContainer(props: PropsWithChildren<DocsContainerProps>) {
  const store = themeStoreOf(props.context.channel)
  const dark = useSyncExternalStore(store.subscribe, store.isDark)

  useLayoutEffect(() => {
    document.documentElement.classList.toggle('dark', dark)
  }, [dark])

  return <DocsContainer {...props} theme={dark ? docsThemes.dark : docsThemes.light} />
}

function ResettableStory({ id, onReset, children }: PropsWithChildren<{ id: string; onReset: () => void }>) {
  useLayoutEffect(() => {
    const channel = addons.getChannel()
    function reset({ storyId, argNames }: { storyId: string; argNames?: string[] }) {
      if (storyId === id && !argNames?.length) onReset()
    }
    channel.on(RESET_STORY_ARGS, reset)
    return () => { channel.off(RESET_STORY_ARGS, reset) }
  }, [id, onReset])
  return <Comparison.Provider value={id.endsWith('--comparison')}>{children}</Comparison.Provider>
}

export default definePreview({
  addons: [docs(), a11y(), themes()],
  tags: ['autodocs'],
  argTypesEnhancers: [({ argTypes, initialArgs, title }) => {
    const groups = Object.entries(guides[title.split('/').at(-1)!]?.controls ?? {})
    const rows = { ...argTypes }
    for (const key of Object.keys({ ...initialArgs, ...argTypes })) {
      const row = argTypes[key] ?? { name: key }
      rows[key] = {
        ...row,
        table: {
          ...row.table,
          category: groups.length > 1 ? groups.find(([, labels]) => labels.includes(row.name ?? key))?.[0] : row.table?.category,
          // @ts-expect-error Storybook 11 keeps the inferred summary for undefined and omits it for null.
          type: { summary: null },
        },
      }
    }
    return rows
  }],
  parameters: { controls: { disableSaveFromUI: true }, a11y: { test: 'error' }, docs: { container: ThemedDocsContainer, page: ComponentDocs }, layout: 'centered' },
  decorators: [
    withThemeByClassName({ themes: { light: '', dark: 'dark' }, defaultTheme: 'light' }),
    (Story, { id }) => {
      const [revision, remount] = useState(0)
      const primary = id.startsWith('field-') && id.endsWith('--playground')
      return <ResettableStory key={revision} id={id} onReset={() => remount(value => value + 1)}>
        {primary ? <div className="story-subject"><Story /></div> : <Story />}
      </ResettableStory>
    },
    (Story, { id, initialArgs, unmappedArgs }) => {
      const [args, , resetArgs] = useArgs()
      const cleared = Object.keys(initialArgs).filter(key =>
        initialArgs[key] != null && (unmappedArgs ?? args)[key] === undefined)
      useEffect(() => {
        const live = liveArgs(id, unmappedArgs ?? args)
        const stillCleared = cleared.filter(key => live[key] === undefined)
        if (stillCleared.length) resetArgs(stillCleared)
      })
      if (!cleared.length) return <Story />
      const defaults = Object.fromEntries(cleared.map(key => [key, initialArgs[key]]))
      return <Story args={{ ...args, ...defaults }} />
    },
  ],
  afterEach: ({ globals, canvasElement }) => {
    if (globals.visual === true) canvasElement.dataset.visualCanvas = ''
  },
})

import a11y from '@storybook/addon-a11y'
import docs from '@storybook/addon-docs'
import { Controls, DocsContainer, type DocsContainerProps, DocsPage, Primary, Stories, Title, useOf } from '@storybook/addon-docs/blocks'
import themes, { withThemeByClassName } from '@storybook/addon-themes'
import { definePreview } from '@storybook/react-vite'
import { type PropsWithChildren, useLayoutEffect, useSyncExternalStore } from 'react'
import { GLOBALS_UPDATED, SET_GLOBALS } from 'storybook/internal/core-events'
import type { Globals } from 'storybook/internal/types'
import { themes as docsThemes } from 'storybook/theming'
import '../src/index.css'
import './preview.css'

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

function ComponentDocs() {
  const { story } = useOf('story', ['story'])
  if (!story.title.startsWith('Field/')) return <DocsPage />
  return (
    <>
      <Title />
      <Primary />
      <div className="field-controls">
        <Controls />
      </div>
      <Stories includePrimary={false} />
    </>
  )
}

export default definePreview({
  addons: [docs(), a11y(), themes()],
  tags: ['autodocs'],
  argTypesEnhancers: [({ title, argTypes, initialArgs }) => {
    if (!title.startsWith('Field/')) return argTypes
    const rows = { ...argTypes }
    for (const key of Object.keys({ ...initialArgs, ...argTypes })) {
      const row = argTypes[key] ?? { name: key }
      rows[key] = {
        ...row,
        table: {
          ...row.table,
          // @ts-expect-error Storybook 11 keeps the inferred summary for undefined and omits it for null.
          type: { summary: null },
        },
      }
    }
    return rows
  }],
  parameters: { a11y: { test: 'error' }, docs: { container: ThemedDocsContainer, page: ComponentDocs }, layout: 'centered' },
  decorators: [withThemeByClassName({ themes: { light: '', dark: 'dark' }, defaultTheme: 'light' })],
  afterEach: ({ globals, canvasElement }) => {
    if (globals.visual === true) canvasElement.dataset.visualCanvas = ''
  },
})

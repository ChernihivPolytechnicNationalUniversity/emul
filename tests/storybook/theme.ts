import { aroundEach, assert, inject } from 'vitest'

declare module 'vitest' {
  export interface ProvidedContext {
    theme: 'light' | 'dark'
  }
}

aroundEach(async (story) => {
  await story()
  assert.equal(document.documentElement.classList.contains('dark'), inject('theme') === 'dark', 'the story rendered in the theme this run is for')
})

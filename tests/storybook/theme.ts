import { afterEach, expect, inject } from 'vitest'

declare module 'vitest' {
  export interface ProvidedContext {
    theme: 'light' | 'dark'
  }
}

afterEach(() => {
  expect(document.documentElement.classList.contains('dark'), 'the story rendered in the theme this run is for').toBe(inject('theme') === 'dark')
})

import { afterEach, expect, inject } from 'vitest'
import { page } from 'vitest/browser'

const storyFrame = window.frameElement as HTMLIFrameElement | null
const baselineScale = 720 / 900
if (storyFrame?.parentElement) {
  storyFrame.style.backgroundColor = 'transparent'
  storyFrame.parentElement.style.transformOrigin = 'top left'
  storyFrame.parentElement.style.transform = `scale(${baselineScale})`
}

function storyIdOf(context: object): string {
  const story: unknown = 'story' in context ? context.story : undefined
  if (typeof story !== 'function' || !('id' in story) || typeof story.id !== 'string') {
    throw new Error('A visual test runs only on a Storybook story.')
  }
  return story.id
}

const PIXELS_THAT_DIFFER_BETWEEN_PROCESSORS: Partial<Record<string, number>> = {
  'field-mechanical-instrumentcase--zoom': 24,
}

afterEach(async (context) => {
  const marked = [...document.querySelectorAll<HTMLElement>('[data-visual-canvas]')]
  try {
    const state = context.task.result?.state
    if (state === 'fail' || state === 'skip') return

    const storyId = storyIdOf(context)
    if (marked.length !== 1) throw new Error(`Expected Storybook's afterEach to mark one canvas for "${storyId}", found ${marked.length}.`)
    const [canvas] = marked
    canvas.getBoundingClientRect()
    await document.fonts.ready

    await expect.element(page.elementLocator(canvas)).toMatchScreenshot(`${storyId}-${inject('theme')}`, {
      comparatorOptions: { allowedMismatchedPixels: PIXELS_THAT_DIFFER_BETWEEN_PROCESSORS[storyId] ?? 0 },
    })
  } finally {
    for (const canvas of marked) delete canvas.dataset.visualCanvas
  }
})

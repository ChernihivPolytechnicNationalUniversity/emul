import type { Page } from "playwright"

type Phase = { newPhase: string }
type Channel = { on: (event: "storyRenderPhaseChanged", seen: (change: Phase) => void) => void }
type Preview = { storyRenders?: { rerenderEnqueued?: boolean }[] }

declare global {
  interface Window { rendersSettled: () => boolean }
}

function countRenders() {
  let channel: Channel | undefined
  let started = 0
  let finished = 0
  Object.defineProperty(window, "__STORYBOOK_ADDONS_CHANNEL__", {
    configurable: true,
    get: () => channel,
    set(next: Channel) {
      if (next === channel) return
      channel = next
      next.on("storyRenderPhaseChanged", ({ newPhase }) => {
        if (newPhase === "loading") started++
        if (newPhase === "finished") finished++
      })
    },
  })
  window.rendersSettled = () => {
    const { __STORYBOOK_PREVIEW__: preview } = window as unknown as { __STORYBOOK_PREVIEW__?: Preview }
    return started > 0 && started === finished && !preview?.storyRenders?.some(render => render.rerenderEnqueued)
  }
}

export const trackRenders = (page: Page) => page.addInitScript(countRenders)
export const settled = (page: Page) => page.waitForFunction(() => window.rendersSettled())

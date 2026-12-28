import { beforeEach, describe, expect, it, vi } from "vitest"

/** Umami's own script, which the page loads from outside. */
const track = vi.fn()

const store = new Map<string, string>()
const opened = vi.fn()

/** A page just loaded: the module's own memory is gone, the browser's storage is not. */
async function page() {
  vi.resetModules()
  ;(await import("@/lib/analytics")).startAnalytics()
  return import("@/lib/star")
}

describe("asking for a star", () => {
  beforeEach(() => {
    store.clear()
    track.mockClear()
    opened.mockClear()
    vi.stubGlobal("localStorage", { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) })
    vi.stubGlobal("window", { open: opened, umami: { track } })
    vi.stubGlobal("location", new URL("http://localhost/"))
  })

  it("asks once per browser, whatever went well next", async () => {
    const show = vi.fn()
    expect((await page()).askForStar("ran", show)).toBe(true)
    expect((await page()).askForStar("shared", show)).toBe(false)
    expect(show).toHaveBeenCalledTimes(1)
    expect(track.mock.calls).toEqual([["star-prompt", { action: "shown", reason: "ran" }]])
  })

  it("never asks someone who has clicked the star", async () => {
    ;(await page()).starClicked("help")
    expect((await page()).askForStar("compiled", vi.fn())).toBe(false)
    expect(track.mock.calls).toEqual([["star-click", { place: "help" }]])
  })

  it("counts a click with its reason, and not as a dismissal when the toast then closes", async () => {
    ;(await page()).askForStar("compiled", ({ open, dismissed }) => {
      open()
      dismissed()
    })
    expect(opened).toHaveBeenCalledOnce()
    expect(track.mock.calls.slice(1)).toEqual([["star-click", { place: "prompt", reason: "compiled" }]])
  })

  it("counts one dismissal", async () => {
    ;(await page()).askForStar("shared", ({ dismissed }) => {
      dismissed()
      dismissed()
    })
    expect(track.mock.calls.slice(1)).toEqual([["star-prompt", { action: "dismissed", reason: "shared" }]])
  })

  it("adds up the running time of every visit", async () => {
    expect((await page()).addRunning(20_000)).toBe(20_000)
    const later = await page()
    expect(later.addRunning(10_000)).toBe(later.RAN_ENOUGH_MS)
  })

  it("without storage, asks once until the page reloads", async () => {
    vi.stubGlobal("localStorage", { getItem: () => { throw new Error("off") }, setItem: () => { throw new Error("off") } })
    const { askForStar } = await page()
    expect(askForStar("ran", vi.fn())).toBe(true)
    expect(askForStar("ran", vi.fn())).toBe(false)
  })
})

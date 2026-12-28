import { describe, expect, it, vi } from "vitest"
import { lampsNow } from "@/components/field/board/live-board"
import { SimStore } from "@/sim/sim-store"

type Readout = Parameters<SimStore["push"]>[0]

const readout = (level: number, live = true) =>
  ({ live, parts: { "U1:LED": { on: true, level }, "U2:LED": { on: true, level } }, damage: {}, digital: () => ({ colors: [0xff0000] }), display: () => undefined, readings: () => [] }) as unknown as Readout

function shown(store: SimStore, id: string) {
  const feed = lampsNow(store, id)
  if (!feed) return undefined
  const [levels, pixels]: [number[], unknown[]] = [[], []]
  feed.subscribe("LED", (level) => levels.push(level))
  feed.watch((live) => pixels.push(live.pixels))
  return { levels, pixels }
}

describe("simulation store", () => {
  it("a picture gets the lamps of a board nobody is watching, as they are at that moment", () => {
    const store = new SimStore()
    expect(shown(store, "U1")).toBeUndefined()
    store.push(readout(0.25))
    store.push(readout(0.75))
    expect(store.viewOf("U1").live).toBe(false)
    expect(shown(store, "U1")).toEqual({ levels: [0.75], pixels: [[0xff0000]] })
    store.push(readout(0, false))
    expect(shown(store, "U1")).toBeUndefined()
  })

  it("taking a picture wakes no part of the field and leaves nothing listening", () => {
    const store = new SimStore()
    const redraw = vi.fn()
    store.push(readout(0.5))
    store.subscribe("U2", redraw)
    redraw.mockClear()
    const before = store.viewOf("U2")
    shown(store, "U1")
    shown(store, "U2")
    store.push(readout(0.5))
    expect(redraw).not.toHaveBeenCalled()
    expect(store.viewOf("U2")).toBe(before)
    expect(store.viewOf("U1").live).toBe(false)
  })
})

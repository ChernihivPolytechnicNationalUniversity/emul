import { afterEach, describe, expect, it } from "vitest"
import type { PartState } from "@/schematic/types"
import { showBoard, unmountAll } from "./board"

function pressedGlass() {
  const seen: PartState[] = []
  const board = showBoard("lcd7-f", 30, { onPart: (part, state) => {
    seen.push(state)
    if (glass.isConnected) board.set({ [part]: state })
  } })
  const glass = board.host.querySelector<SVGRectElement>("[data-touch]")!
  const captured = new Set<number>()
  glass.setPointerCapture = (id) => void captured.add(id)
  glass.hasPointerCapture = (id) => captured.has(id)
  const box = glass.getBoundingClientRect()
  const send = (type: string, target: EventTarget = glass, more: PointerEventInit = {}) =>
    target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 7, isPrimary: true, pointerType: "touch", button: 0, clientX: box.x + box.width / 2, clientY: box.y + box.height / 2, ...more }))
  send("pointerdown")
  expect(seen.at(-1)).toMatchObject({ pressed: true })
  return { board, seen, send, glass, captured }
}

const releases = (seen: PartState[]) => seen.filter(({ pressed }) => !pressed).length

describe("the touch glass lets go of a finger", () => {
  afterEach(unmountAll)

  it.each(["pointerup", "pointercancel", "lostpointercapture"])("on %s", (type) => {
    const { seen, send } = pressedGlass()
    send(type)
    expect(seen.at(-1)).toMatchObject({ pressed: false })
  })

  it("once, though a lift is followed by the lost capture", () => {
    const { seen, send } = pressedGlass()
    send("pointerup")
    send("lostpointercapture")
    expect(releases(seen)).toBe(1)
  })

  it("when a pinch swallows the lift and only the capture is lost", () => {
    const { seen, send } = pressedGlass()
    const swallow = (event: Event) => event.stopPropagation()
    window.addEventListener("pointerup", swallow, true)
    send("pointerup")
    window.removeEventListener("pointerup", swallow, true)
    send("lostpointercapture")
    expect(seen.at(-1)).toMatchObject({ pressed: false })
  })

  it("when the window loses focus", () => {
    const { seen } = pressedGlass()
    window.dispatchEvent(new Event("blur"))
    expect(seen.at(-1)).toMatchObject({ pressed: false })
  })

  it("when the board leaves the field", () => {
    const { seen, board } = pressedGlass()
    board.unmount()
    expect(releases(seen)).toBe(1)
  })

  it("and ignores another finger's lift, and moves after its own", () => {
    const { seen, send } = pressedGlass()
    send("pointerup", undefined, { pointerId: 8, isPrimary: false })
    expect(releases(seen)).toBe(0)
    send("pointermove")
    expect(seen.at(-1)).toMatchObject({ pressed: true })
    send("pointerup")
    const after = seen.length
    send("pointermove")
    expect(seen).toHaveLength(after)
  })
})

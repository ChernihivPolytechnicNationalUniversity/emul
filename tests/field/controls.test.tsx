import "@/index.css"
import { flushSync } from "react-dom"
import { createRoot } from "react-dom/client"
import { commands } from "vitest/browser"
import { afterEach, describe, it, vi } from "vitest"
import { frames } from "../lib/frames"
import * as joystick from "@/components/field/Joystick.stories"
import * as membraneKey from "@/components/field/MembraneKey.stories"
import * as pushButton from "@/components/field/PushButton.stories"
import * as pushEncoder from "@/components/field/PushEncoder.stories"
import * as slideSwitch from "@/components/field/SlideSwitch.stories"
import * as trimmer from "@/components/field/Trimmer.stories"

const CONTROLS = [
  ["button", pushButton.Playground.Component, "[data-push-button]"],
  ["encoder", pushEncoder.Playground.Component, "[data-push-encoder]"],
  ["membrane key", membraneKey.Playground.Component, "[data-membrane-key]"],
  ["trimmer", trimmer.Playground.Component, "[data-trimmer]"],
  ["slide switch", slideSwitch.Playground.Component, "[data-slide-switch]"],
  ["joystick", joystick.Playground.Component, ".joystick"],
] as const

let close = () => {}

describe("a control under a finger", () => {
  afterEach(() => close())

  // The stories bring an `expect` of their own into the page: the assertions are counted on the test's.
  // WCAG 2.5.2: a press belongs to the control it began on until the finger lifts.
  it.for(CONTROLS)("a finger that slides off a %s keeps it, and the page does not scroll away", async ([, Control, selector], { expect }) => {
    const host = document.body.appendChild(document.createElement("div"))
    host.style.cssText = "height: 3600px; padding: 200px 100px"
    const root = createRoot(host)
    close = () => { root.unmount(); host.remove(); scrollTo(0, 0) }
    flushSync(() => root.render(<Control />))
    const control = await vi.waitUntil(() => host.querySelector(selector))
    const cancelled = vi.fn()
    control.addEventListener("pointercancel", cancelled)
    const box = control.getBoundingClientRect()
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2]
    expect(control.contains(document.elementFromPoint(x, y)), "the finger lands on the control").toBe(true)

    // A finger lands on a page that has been painted: only then does the browser know what may scroll.
    await frames(3)
    await commands.swipeUp(x, y, 120)
    expect(scrollY, "the page stays").toBe(0)
    expect(cancelled, "the press is not taken away").not.toHaveBeenCalled()

    await commands.swipeUp(20, y + 150, 120)
    await vi.waitFor(() => expect(scrollY, "beside the control the same swipe scrolls").toBeGreaterThan(0))
    // The page glides on after the finger: left moving, it would scroll under the next test's.
    await vi.waitUntil(async () => {
      const at = scrollY
      await frames(10)
      return scrollY === at
    })
  })
})

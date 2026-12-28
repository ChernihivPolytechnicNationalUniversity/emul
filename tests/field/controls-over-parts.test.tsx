import "@/index.css"
import { flushSync } from "react-dom"
import { createRoot } from "react-dom/client"
import { page } from "vitest/browser"
import { afterEach, describe, expect, it } from "vitest"
import { SimControls } from "@/components/field/SimControls"
import { ZoomControls } from "@/components/field/ZoomControls"
import { TooltipProvider } from "@/components/ui/tooltip"
import type { SimReadout } from "@/sim/use-simulation"

const nothing = () => {}
const sim = { running: true, rate: 1, time: 0 } as SimReadout
const ink = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!

function opaque(color: string) {
  ink.clearRect(0, 0, 1, 1)
  ink.fillStyle = color
  ink.fillRect(0, 0, 1, 1)
  return ink.getImageData(0, 0, 1, 1).data[3] === 255
}

const controls = {
  zoom: <ZoomControls scale={1} onZoomIn={nothing} onZoomOut={nothing} onReset={nothing} />,
  run: <SimControls sim={sim} speed={1} started onToggle={nothing} onRestart={nothing} onSpeedChange={nothing} />,
}

describe("the controls that float over the field", () => {
  let unmount = nothing
  afterEach(() => {
    unmount()
    document.documentElement.classList.remove("dark")
  })

  it.each(Object.entries(controls))("%s buttons keep their own ground, whatever part lies under them", async (_, control) => {
    for (const theme of ["light", "dark"]) for (const width of [1200, 390]) {
      await page.viewport(width, 700)
      document.documentElement.classList.toggle("dark", theme === "dark")
      const host = document.body.appendChild(document.createElement("div"))
      const root = createRoot(host)
      unmount = () => { root.unmount(); host.remove() }
      flushSync(() => root.render(<TooltipProvider>{control}</TooltipProvider>))
      const buttons = [...host.querySelectorAll("button")].filter((button) => button.checkVisibility())
      expect(buttons.length, `${theme} ${width}`).toBeGreaterThan(0)
      for (const button of buttons) {
        const grounds: string[] = []
        for (let node: Element | null = button; node && node !== host; node = node.parentElement) grounds.push(getComputedStyle(node).backgroundColor)
        expect.soft(grounds.some(opaque), `${theme}, ${width} px, ${button.getAttribute("aria-label") ?? button.textContent}: ${grounds.join(" < ")}`).toBe(true)
      }
      unmount()
      unmount = nothing
    }
  })
})

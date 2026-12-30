import { afterEach, describe, expect, it } from "vitest"
import { flushSync } from "react-dom"
import { LiveView } from "@/components/field/live-view"
import { padsOpacity } from "@/components/field/board/board-scale"
import { boardLayoutOf } from "@/schematic/boards/board-def"
import { focusOpacities } from "@/schematic/boards/focus"
import { sourceFor } from "@/schematic/boards/model"
import { GRID } from "@/schematic/grid"
import { MM_PER_CELL } from "@/schematic/usb-connectors"
import { showBoard, unmountAll } from "./board"

const SIZE = { width: 1200, height: 800 }
const cells = Array.from({ length: 90 }, (_, i) => 2 * 1.04 ** i)

describe("a board as the view zooms", () => {
  afterEach(unmountAll)

  it.each([["arduino-uno", "[data-led=L]"], ["led-ring-12", "[data-addressable-led]"]])("%s paints the halo between detail changes and restores its original size", (id, selector) => {
    const live = new LiveView({ x: 0, y: 0, scale: 1 })
    const board = showBoard(id, GRID, { live })
    board.report({ levels: { L: 1 }, digital: { colors: [0xff0000] } })
    const at = (cellPx: number, tier: string) => {
      flushSync(() => live.show({ x: 0, y: 0, scale: cellPx / GRID }, SIZE, true))
      const led = board.host.querySelector(selector)!
      expect(led.getAttribute("data-tier")).toBe(tier)
      const halo = led.querySelector<SVGCircleElement>(".led-halo")!
      expect(halo.r.baseVal.value > 24, `the halo is enlarged at ${cellPx} px`).toBe(cellPx < GRID)
      expect(Number(getComputedStyle(halo).opacity)).toBeCloseTo(.26)
      return halo
    }
    expect(at(24, "full").getAttribute("r")).toBe("24")
    const full = at(7.2, "full")
    const before = full.r.baseVal.value
    expect(at(7.5, "full")).toBe(full)
    expect(full.r.baseVal.value).toBeLessThan(before)
    at(5, "full")
    at(4.99, "simple")
    at(3, "simple")
    at(2.4, "silhouette")
    at(4.99, "simple")
    at(5, "full")
    expect(at(24, "full").getAttribute("r")).toBe("24")
    expect(at(48, "full").getAttribute("r")).toBe("24")
  })

  it("leaves a stopped halo alone during zoom and sizes it when the lamp feed starts", () => {
    const live = new LiveView({ x: 0, y: 0, scale: 1 })
    const board = showBoard("arduino-uno", GRID, { live })
    const halo = () => board.host.querySelector<SVGCircleElement>("[data-led=L] .led-halo")!
    const initial = halo().r.baseVal.value
    flushSync(() => live.show({ x: 0, y: 0, scale: .3 }, SIZE, true))
    expect(halo().r.baseVal.value).toBe(initial)
    board.report({ levels: { L: 1 } })
    expect(halo().r.baseVal.value).toBeGreaterThan(initial)
    expect(Number(getComputedStyle(halo()).opacity)).toBeCloseTo(.26)
  })

  it.each([["stm32f4-discovery", "LD3", "LD5"], ["led-stick-8", "D2", "D1"]])("%s keeps the glow clear of its dark neighbour at 10%%", (id, lit, dark) => {
    const board = showBoard(id, GRID / 10)
    board.report({ levels: { LD3: 1 }, digital: { colors: [0, 0xff0000] } })
    const halo = (ref: string) => board.host.querySelector<SVGCircleElement>(`[data-ref="${ref}"] .led-halo`)!
    const a = halo(lit), b = halo(dark)
    expect(Number(getComputedStyle(a).opacity)).toBeCloseTo(.26)
    expect(getComputedStyle(b).opacity).toBe("0")
    const start = a.getScreenCTM()!, end = b.getScreenCTM()!
    const radius = a.getBoundingClientRect().width / 2
    expect(radius).toBeGreaterThan(2)
    expect(radius).toBeLessThan(Math.hypot(start.e - end.e, start.f - end.f))
  })

  function zoomable(id: string) {
    const live = new LiveView({ x: 0, y: 0, scale: cells[0] / GRID })
    const { host } = showBoard(id, cells[0], { live })
    const nodes = () => new Map([...host.querySelectorAll("[data-ref]")].map((node) => [node.getAttribute("data-ref")!, Number(getComputedStyle(node).opacity)]))
    const pads = () => {
      const node = host.querySelector("[data-mating]")
      return node && Number(getComputedStyle(node).opacity)
    }
    return {
      at(cellPx: number) {
        live.show({ x: 0, y: 0, scale: cellPx / GRID }, SIZE, true)
        return { parts: nodes(), pads: pads() }
      },
      pan(x: number, cellPx: number) {
        live.show({ x, y: 0, scale: cellPx / GRID }, SIZE, true)
        return { parts: nodes(), pads: pads() }
      },
      rest(x: number, cellPx: number) {
        live.show({ x, y: 0, scale: cellPx / GRID }, SIZE, false)
        return { parts: nodes(), pads: pads() }
      },
    }
  }

  describe.each([["arduino-uno", false], ["stm32f4-discovery", false], ["open746i-c", true]] as const)("%s: the opacity on the screen", (id, hasPads) => {
    const source = sourceFor(id)
    const wanted = (cellPx: number) => new Map(focusOpacities(boardLayoutOf(source)!, source, cellPx / MM_PER_CELL))

    function expectSchedule({ parts, pads }: ReturnType<ReturnType<typeof zoomable>["at"]>, cellPx: number) {
      const plan = wanted(cellPx)
      const off = [...parts].filter(([ref, opacity]) => plan.has(ref) && Math.abs(opacity - plan.get(ref)!) > 1e-4)
      expect(off, `at ${cellPx.toFixed(2)} px per cell`).toEqual([])
      const padsOff = (pads ?? 0) - (hasPads ? padsOpacity(cellPx / MM_PER_CELL) : 0)
      expect([pads !== null, Math.abs(padsOff) < 1e-4], "the pads it mates with a module").toEqual([hasPads, true])
    }

    it("follows the schedule at every step in and back out, and ends where it began", () => {
      const board = zoomable(id)
      const first = board.at(cells[0])
      for (const cellPx of cells) expectSchedule(board.at(cellPx), cellPx)
      for (const cellPx of cells.toReversed()) expectSchedule(board.at(cellPx), cellPx)
      expect(board.at(cells[0])).toEqual(first)
      const changing = [...first.parts].filter(([ref, opacity]) => opacity !== wanted(cells.at(-1)!).get(ref))
      expect(changing.length, "parts that fade over this range").toBeGreaterThan(3)
    })

    it("holds still while the board is out of view and catches up at rest", () => {
      const board = zoomable(id)
      const seen = board.at(8)
      expect(board.pan(-1e6, 30)).toEqual(seen)
      expectSchedule(board.rest(-1e6, 30), 30)
    })
  })
})

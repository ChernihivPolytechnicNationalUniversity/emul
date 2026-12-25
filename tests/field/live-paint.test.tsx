import { afterEach, describe, expect, it } from "vitest"
import { LiveView } from "@/components/field/live-view"
import { padsOpacity } from "@/components/field/board/board-scale"
import { boardLayoutOf } from "@/schematic/boards/board-def"
import { focusOpacities } from "@/schematic/boards/focus"
import { sourceFor } from "@/schematic/boards/model"
import { GRID } from "@/schematic/grid"
import { MM_PER_CELL } from "@/schematic/usb-connectors"
import { showBoard, unmountAll } from "./board"

afterEach(unmountAll)

const SIZE = { width: 1200, height: 800 }
const cells = Array.from({ length: 90 }, (_, i) => 2 * 1.04 ** i)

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

describe.each(["arduino-uno", "stm32f4-discovery", "open746i-c"])("%s: the opacity on the screen", (id) => {
  const source = sourceFor(id)
  const wanted = (cellPx: number) => new Map(focusOpacities(boardLayoutOf(source)!, source, cellPx / MM_PER_CELL))

  function expectSchedule({ parts, pads }: ReturnType<ReturnType<typeof zoomable>["at"]>, cellPx: number) {
    const plan = wanted(cellPx)
    const off = [...parts].filter(([ref, opacity]) => plan.has(ref) && Math.abs(opacity - plan.get(ref)!) > 1e-4)
    expect(off, `at ${cellPx.toFixed(2)} px per cell`).toEqual([])
    if (pads !== null) expect(pads).toBeCloseTo(padsOpacity(cellPx / MM_PER_CELL), 4)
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

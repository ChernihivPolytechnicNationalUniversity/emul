import { afterEach, describe, expect, it } from "vitest"
import { flushSync } from "react-dom"
import { createRoot } from "react-dom/client"
import { StagedBoard } from "@/components/field/board/board-picture"
import { SymbolPreview } from "@/components/parts/PartFacts"
import { assemblyLamps } from "@/docs/assembly-lamps"
import { boardLayoutOf } from "@/schematic/boards/board-def"
import { GRID } from "@/schematic/grid"
import { need } from "@/schematic/registry"
import { partKey, type PartState } from "@/schematic/types"
import { showBoard, unmountAll } from "./board"
import "@/index.css"

const PIXELS = 1.5
const hosts: HTMLElement[] = []

function stage(def: string, part: string, state: PartState) {
  const host = document.createElement("div")
  document.body.append(host)
  hosts.push(host)
  const board = StagedBoard.mount(host, { id: "B", def, x: 0, y: 0, props: {} }, GRID, { parts: { [partKey("B", part)]: state }, lampsOf: () => undefined })!
  return { host, board }
}

async function pixelsOf(board: StagedBoard) {
  const canvas = (await board.paint(PIXELS)).image as HTMLCanvasElement
  return canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height).data
}

function differing(a: Uint8ClampedArray, b: Uint8ClampedArray) {
  let count = 0
  for (let i = 0; i < a.length; i += 4) if ([0, 1, 2, 3].some((k) => Math.abs(a[i + k] - b[i + k]) > 8)) count++
  return count
}

function writeMovesAsAttributes(host: Element) {
  const moved = [...host.querySelectorAll<SVGElement>("[style*='translateX']")]
  for (const node of moved) {
    const by = Number(/translateX\((-?[\d.]+)px\)/.exec(node.style.transform)![1])
    node.style.transform = ""
    node.style.transition = "none"
    node.setAttribute("transform", `translate(${by} 0)`)
  }
  return moved.length
}

describe("the picture of a board", () => {
  afterEach(() => {
    hosts.splice(0).forEach((host) => host.remove())
    unmountAll()
  })

  it.each(["nodemcu-devkit", "nodemcu-v3", "d1-mini", "d1-r1", "d1-r2"])("%s uses the same placements on the field, in the card and in PNG export", async id => {
    const def = need(id)
    const layout = boardLayoutOf(def)!
    const expected = layout.parts.map(p => [p.ref, p.kind, `translate(${p.x} ${p.y})`]).sort()
    const field = showBoard(id, 96)
    const preview = document.createElement("div")
    const card = createRoot(preview)
    const { host, board } = stage(id, "USB", { on: true })
    try {
      flushSync(() => card.render(<SymbolPreview def={def} size={200} />))
      expect([...preview.querySelectorAll("[data-tier]")].filter(node => node.getAttribute("data-tier") !== "full").map(node => node.outerHTML.slice(0, 80)), "the card draws every part in full").toEqual([])
      for (const root of [field.host, preview, host]) {
        const parts = root.querySelectorAll<SVGGElement>("[data-face] [data-part][data-ref]")
        expect([...parts].map(p => [p.dataset.ref, p.dataset.part, p.getAttribute("transform")]).sort(), `${root.id}`).toEqual(expected)
      }
      expect((await pixelsOf(board)).some(value => value > 0)).toBe(true)
    } finally {
      card.unmount()
      board.remove()
    }
  })

  it("exports the original halo only when its lamp is lit", async () => {
    const host = document.createElement("div")
    document.body.append(host)
    hosts.push(host)
    const lamps = assemblyLamps("L")
    const board = StagedBoard.mount(host, { id: "B", def: "arduino-uno", x: 0, y: 0 }, GRID, { parts: {}, lampsOf: () => lamps })!
    const halo = host.querySelector<SVGCircleElement>("[data-led=L] .led-halo")!
    expect(halo.getAttribute("r")).toBe("24")
    const lit = await pixelsOf(board)
    halo.style.opacity = "0"
    expect(differing(lit, await pixelsOf(board))).toBeGreaterThan(0)
    lamps.toggle!("L")
    const dark = await pixelsOf(board)
    halo.style.removeProperty("opacity")
    expect(differing(dark, await pixelsOf(board))).toBe(0)
  })

  it.each([
    ["an unplugged USB plug", "arduino-uno", "USB", { on: false }],
    ["a plugged USB plug", "arduino-uno", "USB", { on: true }],
    ["an unplugged DC plug", "netduino-plus-2", "DC", { on: false }],
    ["a switch at its first stop", "open746i-c", "S2", { on: false }],
    ["a switch at its second stop", "open746i-c", "S2", { on: true }],
  ] as const)("the exported picture leaves %s where the field shows it", async (_, def, part, state) => {
    const { host, board } = stage(def, part, state)
    const exported = await pixelsOf(board)
    expect(writeMovesAsAttributes(host)).toBeGreaterThan(0)
    const expected = await pixelsOf(board)
    expect(exported.some((value) => value > 0)).toBe(true)
    expect(differing(exported, expected)).toBe(0)
  })
})

import { afterEach, describe, expect, it } from "vitest"
import { boardLayoutOf } from "@/schematic/boards/board-def"
import { boardSources, moduleSources } from "@/schematic/boards/model"
import { showBoard, unmountAll } from "./board"

const lampsOf = (source: (typeof boardSources)[number]) => boardLayoutOf(source)!.parts.flatMap((part) => (part.kind === "SmdLed" ? [part.bind] : []))
const withLamps = [...boardSources, ...moduleSources].filter((source) => lampsOf(source).length)

const sizes = [["silhouette", 2], ["simple", 8], ["full", 60]] as const

describe("the LEDs of a stopped board", () => {
  afterEach(unmountAll)

  it.each(withLamps.map((source) => [source.id, lampsOf(source)] as const))("%s keeps every one dark and out of reach of a click, at every size", (id, lamps) => {
    for (const [tier, cellPx] of sizes) {
      const turned: string[] = []
      let grabbed = 0
      const board = showBoard(id, cellPx, { onPart: (part) => void turned.push(part), onBody: () => void grabbed++ })
      const drawn = (lamp: string) => board.host.querySelector(`[data-led="${lamp}"]`)!
      const look = () => lamps.map((lamp) => [drawn(lamp), ...drawn(lamp).querySelectorAll("*")].map((node) => {
        const { fill, opacity } = getComputedStyle(node)
        return `${fill} ${opacity}`
      }))

      board.report({ levels: Object.fromEntries(lamps.map((lamp) => [lamp, 0])) })
      const dark = look()
      board.stop()
      expect(look(), `${tier}: stopped`).toEqual(dark)
      board.set(Object.fromEntries(lamps.map((lamp) => [lamp, { on: true }])))
      expect(look(), `${tier}: a state an earlier click saved lights nothing`).toEqual(dark)

      for (const lamp of lamps) {
        expect.soft(drawn(lamp).getAttribute("data-tier"), lamp).toBe(tier)
        expect.soft([...drawn(lamp).querySelectorAll(".led-halo")].map((halo) => getComputedStyle(halo).opacity), `${tier}: the halo of ${lamp}`).toEqual(tier === "full" ? ["0"] : [])
        expect.soft(drawn(lamp).closest("[role=button]"), `${tier}: ${lamp} is not a button`).toBeNull()
        const target = drawn(lamp).querySelector("rect") ?? drawn(lamp)
        target.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }))
        target.dispatchEvent(new MouseEvent("click", { bubbles: true }))
      }
      expect(turned, tier).toEqual([])
      expect(grabbed, `${tier}: a press on an LED takes hold of the board`).toBe(lamps.length)
      board.unmount()
    }
  })
})

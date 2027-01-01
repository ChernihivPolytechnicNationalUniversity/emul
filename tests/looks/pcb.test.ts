import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { PCB } from "@/components/field/PCB"
import { boardProfiles, sampleBoard, sampleShapes, shapeBoard, shieldRoom } from "@/schematic/boards/pcb-examples"
import { outlinePoints } from "@/schematic/outline-points"
import { workingProfile } from "@/schematic/boards/profile"
import { layouts } from "@/schematic/boards/layouts"
import { cut, openingKinds, openingTier, pcb, roundedBox, through, platedRing } from "@/schematic/pcb"

describe("PCB profiles in millimetres", () => {
  it("keeps the Open746I-C envelope and all eight mounting positions", () => {
    const board = boardProfiles["Open746I-C"]
    expect.soft([board.width, board.height]).toEqual([185, 135])
    expect.soft(board.openings.map(h => [h.x, h.y])).toEqual([
      [14.1, 8.4], [171.1, 8.3], [14.3, 123.2], [171, 123.2], [110.9, 8.35], [159.2, 8.35], [110.9, 97.2], [159.2, 97.2],
    ])
    expect.soft(board.openings.every(h => h.size === 3.2 && h.kind === "Mount")).toBe(true)
  })

  it("preserves the Uno CAD pattern and the Nucleo break line", () => {
    expect.soft(boardProfiles["Arduino Uno"].openings.map(({ x, y }) => ({ x, y }))).toEqual([
      { x: 66.04, y: 17.78 }, { x: 66.04, y: 45.72 }, { x: 15.24, y: 2.54 }, { x: 13.97, y: 50.8 },
    ])
    const nucleo = boardProfiles["Nucleo-F429ZI"]
    const [left, right] = nucleo.openings.filter(h => h.kind === "Edge slot")
    expect.soft(left.x - left.length / 2).toBeLessThan(0)
    expect.soft(right.x + right.length / 2).toBeGreaterThan(nucleo.width)
    expect.soft(nucleo.openings.filter(h => h.y === 25)).toHaveLength(4)
  })

  it("gives a shield the edge of the Uno at the step a layout stores", () => {
    const { width, height, shieldStep } = layouts["arduino-uno"]
    const shield = (step?: number, size = { width, height }) => shapeBoard({ shape: "Shield", radius: 0, ...size, shieldStep: step }, []).outline
    expect.soft(shield(shieldStep)).toBe(workingProfile(layouts["arduino-uno"]).outline)
    expect.soft(shield(30)).not.toBe(shield(shieldStep))
    expect.soft(shield(0)).toBe(shield(shieldRoom.top))
    expect.soft(shield(height)).toBe(shield(height - shieldRoom.bottom))
    expect.soft(shield(20, { width: 60, height: 9 })).toBe(shield(undefined, { width: 60, height: 9 }))
  })

  it("accepts independent closed contours, rotated cuts and intersections", () => {
    const outline = "M0 0H30V15Q0 15 0 0Z"
    const slot = cut("Slot", 10, 5, 2, { length: 7, angle: -35 })
    const route = cut("Window", 10, 5, 2, { path: "M-1 0L1 0L0 1Z" })
    const board = pcb(30, 15, [slot, route], outline)
    expect.soft(board.outline).toBe(outline)
    expect.soft(board.openings[0].angle).toBe(-35)
    expect.soft(board.openings[1].path).toBe("M-1 0L1 0L0 1Z")
    expect.soft(roundedBox(10, 4, 7)).toBe(roundedBox(10, 4, 2))
  })

  it("rejects unusable dimensions and non-finite placement", () => {
    for (const n of [0, -1, NaN, Infinity]) {
      expect(() => pcb(n, 10), `${n}`).toThrow(RangeError)
      expect(() => cut("Via", 0, 0, n), `${n}`).toThrow(RangeError)
    }
    expect(() => cut("Mount", Infinity, 4, 2)).toThrow(RangeError)
    expect(() => cut("Slot", 1, 1, 2, { length: 1 })).toThrow(RangeError)
  })

  it("keeps the bore round on a square land and the recess outside the through cut", () => {
    const bore = cut("Mount", 0, 0, 2).path
    for (const kind of ["Square land", "Counterbore", "Countersink"] as const) expect.soft(cut(kind, 0, 0, 2).path, `${kind}`).toBe(bore)
    expect.soft(openingKinds.filter(k => !through(cut(k, 0, 0, 1)))).toEqual(["Blind via", "Tented via"])
  })

  it("switches detail at 2 and 7 screen pixels in both directions", () => {
    const hole = cut("Slot", 0, 0, 2, { length: 9, angle: 38 })
    expect([.99, 1, 3.49, 3.5, 3.49, 1, .99].map(px => openingTier(hole, px))).toEqual([
      "silhouette", "simple", "simple", "full", "simple", "simple", "silhouette",
    ])
  })

  it("resizes the outline in millimetres without scaling or dropping editable cuts", () => {
    const slot = cut("Slot", 38, 19, 4, { length: 16, angle: -20 })
    const dimensions = { width: 28.25, height: 42.5, radius: 3 }
    const rounded = shapeBoard({ ...dimensions, shape: "Rounded" }, [slot])
    expect.soft(rounded.outline).toBe(roundedBox(28.25, 42.5, 3))
    expect.soft(rounded.openings).toEqual([slot])
    expect.soft(shapeBoard({ ...dimensions, shape: "Rounded" }, []).openings).toEqual([])
    for (const shape of ["Disc", "Ring"] as const) {
      const board = shapeBoard({ ...dimensions, shape }, [slot])
      expect.soft([board.width, board.height], `${shape}`).toEqual([42.5, 42.5])
      expect.soft(board.openings[0], `${shape}`).toEqual(slot)
      expect.soft(board.openings.slice(1).map(({ kind, x, y }) => [kind, x, y]), `${shape}`).toEqual(shape === "Ring" ? [["Unplated bore", 21.25, 21.25]] : [])
    }
    const castellated = shapeBoard({ ...dimensions, shape: "Castellated" }, [])
    expect.soft(castellated.openings).toHaveLength(16)
    expect.soft(castellated.openings.at(-1)?.x).toBe(28.25)
  })

  it("builds every example without degenerate paths", () => {
    expect.soft(sampleShapes).toHaveLength(11)
    expect.soft(openingKinds).toHaveLength(21)
    expect.soft(Object.keys(boardProfiles)).toHaveLength(10)
    for (const shape of sampleShapes) for (const kind of openingKinds) {
      const board = sampleBoard({ shape, kind, width: 64, height: 42, radius: 4, size: 3.2, angle: 25, dx: 0, dy: 0 })
      for (const path of [board.outline, ...board.openings.map(h => h.path)]) {
        expect(path, `${shape} ${kind} ${path}`).toMatch(/^M.+Z$/)
        expect(path, `${shape} ${kind} ${path}`).not.toMatch(/NaN|Infinity|undefined/)
      }
    }
  })
})

describe("PCB", () => {
  it("uses vector clipping for separate round mounts and keeps a union mask for overlapping or routed cuts", () => {
    const render = (profile: ReturnType<typeof pcb>) => renderToStaticMarkup(createElement(PCB,{ profile,pxPerMm:10 }))
    const open = render(boardProfiles["Open746I-C"])
    expect(open).not.toContain("<mask")
    expect(open).toContain('clip-rule="evenodd"')
    expect(open.match(/data-opening="Mount"/g)).toHaveLength(8)
    expect(render(pcb(30,20))).not.toContain("<mask")
    for (const other of [cut("Mount",10.5,10,3), cut("Window",20,10,3), cut("Mount",20,10,3,{ path:"M0 0H2V2H0Z" })])
      expect(render(pcb(30,20,[cut("Mount",10,10,3),other])), `${other.kind}`).toContain("<mask")
  })

  it("selection belongs to the perimeter and never adds a second stroke to any opening", () => {
    for (const kind of openingKinds) for (const pxPerMm of [.5,2,10]) {
      const edge = kind === "Edge slot" || kind === "Castellation"
      const profile = pcb(30,20,[cut(kind,edge ? 0 : 15,10,2)])
      const render = (selected: boolean) => renderToStaticMarkup(createElement(PCB,{ profile,pxPerMm,selected }))
      const selected = render(true)
      expect.soft(selected,kind).toContain('data-perimeter="" fill="var(--card)" stroke="var(--selection)"')
      expect.soft(selected.split("data-opening=")[1],kind).toEqual(render(false).split("data-opening=")[1])
    }
  })

  it("gives every plated hole the same copper ring, narrower only in a hole too small for it", () => {
    expect([1, 1.1, 3.28].map(platedRing)).toEqual([.3, .3, .3])
    expect(platedRing(.4)).toBe(.2)
  })

  it("reads outline numbers written with an exponent", () => {
    const arch = outlinePoints("M0 0C0 4 4 4 4 0")
    expect(arch.at(-1)).toEqual({ x: 4, y: 0 })
    expect(Math.max(...arch.map(({ y }) => y))).toBeCloseTo(3, 8)
    expect(outlinePoints("m1 1c0 4 4 4 4 0").at(-1)).toEqual({ x: 5, y: 1 })
    expect(outlinePoints("M1e1 0L2E+1 5e-1L-1.5e-7 2")).toEqual([{ x: 10, y: 0 }, { x: 20, y: .5 }, { x: -1.5e-7, y: 2 }])
  })

  it.each(["arduino-uno", "netduino-plus-2"] as const)("keeps the %s shield step in place when a hole near the edge moves", (id) => {
    const layout = layouts[id]
    const inland = { ...layout, mounts: layout.mounts!.map(([, y]): [number, number] => [layout.width / 2, y]) }
    expect(workingProfile(inland).outline).toBe(workingProfile(layout).outline)
  })
})

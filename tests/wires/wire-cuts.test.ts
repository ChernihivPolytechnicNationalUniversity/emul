import { describe, expect, it } from "vitest"
import { netCuts } from "@/components/field/wire-cuts"
import { GRID, type Point, type RoutedWire } from "@/schematic/geometry"

const at = (x: number, y: number): Point => ({ x: x * GRID, y: y * GRID })
const route = (id: string, ...pts: Point[]): RoutedWire => ({ id, pts }) as RoutedWire

describe("crossing gaps between nets", () => {
  it("cost one or two references a net among 1000 nested nets that never cross", () => {
    const n = 1000
    const groups = Array.from({ length: n }, (_, i) => ({ wires: [route(`w${i}`, at(i, 0), at(i, n - i), at(n + 1, n - i))] }))
    const cuts = netCuts(groups, GRID)
    const references = cuts.cutBy.reduce((sum, later) => sum + later.length, 0)
    expect.soft(references, "references stay linear in the nets, not n²/2 = 499 500").toBeLessThanOrEqual(2 * n)
  })

  it("cut the earlier of two crossing nets by the later, never the other way round", () => {
    const cuts = netCuts([{ wires: [route("h", at(0, 5), at(10, 5))] }, { wires: [route("v", at(5, 0), at(5, 10))] }], GRID)
    expect.soft(cuts.cutBy, "net 0 cut by net 1 only").toEqual([[1], []])
  })

  it("cut nothing for two nets far apart inside each other's box", () => {
    const cuts = netCuts([{ wires: [route("l", at(0, 0), at(0, 20), at(20, 20))] }, { wires: [route("s", at(10, 5), at(12, 5))] }], GRID)
    expect.soft(cuts.cutBy, "no mask at all").toEqual([[], []])
  })

  it("cut a diagonal that crosses with no end near the other wire", () => {
    const cuts = netCuts([{ wires: [route("d", at(0, 0), at(20, 20))] }, { wires: [route("h", at(0, 10), at(20, 10))] }], GRID)
    expect.soft(cuts.cutBy, "net 0 cut by net 1").toEqual([[1], []])
  })

  it("cut a wire near which a later one ends, and not one it ends short of", () => {
    const ends = (y: number) => netCuts([{ wires: [route("h", at(2, 5), at(12, 5))] }, { wires: [route("v", at(9, 0), at(9, y))] }], GRID).cutBy
    expect.soft(ends(4.5), "half a cell away").toEqual([[1], []])
    expect.soft(ends(3), "two cells away").toEqual([[], []])
  })
})

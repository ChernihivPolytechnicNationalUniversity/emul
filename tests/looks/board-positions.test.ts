import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { layouts } from "@/schematic/boards/layouts"
import type { BoardLayout, Placement } from "@/schematic/boards/model"

type Block = { why: string; shift: number[]; parts: Record<string, number[]> }

const measured: Record<string, Block[]> = JSON.parse(readFileSync("tests/data/board-centres.json", "utf8"))
const farthest = .3
const placedByContacts = new Set(["PinHeader", "Pin", "TemporaryRibbon"])
const onItsPosts = new Set(["core:POWER JMP"])

const hundredths = (mm: number) => Math.round(mm * 100) / 100

function misplaced({ parts, soon }: BoardLayout, blocks: readonly Block[]) {
  return blocks.flatMap(({ shift, parts: real }) => Object.entries(real).flatMap(([ref, [x, y, angle = 0]]) => {
    const placed = parts.find(p => p.ref === ref), part = placed ?? soon.find(p => p.ref === ref)
    if (!part) return [`${ref} is not on the board`]
    const right = hundredths(part.x - x - shift[0]), down = hundredths(part.y - y - shift[1]), turned = placed ? ((placed.angle ?? 0) - angle + 360) % 360 : 0
    return [
      ...Math.max(Math.abs(right), Math.abs(down)) > farthest ? [`${ref} is ${right} mm right and ${down} mm below its place`] : [],
      ...turned ? [`${ref} is turned by ${turned}`] : [],
    ]
  }))
}

function unmeasured({ parts }: BoardLayout, blocks: readonly Block[]) {
  const known = new Set(blocks.flatMap(block => Object.keys(block.parts)))
  return parts.filter(p => !placedByContacts.has(p.kind) && !onItsPosts.has(p.ref) && !known.has(p.ref)).map(p => p.ref)
}

describe("part positions", () => {
  it.each(Object.entries<BoardLayout>(layouts))("%s has a measured place for every part and puts it there", (board, layout) => {
    const blocks = measured[board] ?? []
    expect.soft(misplaced(layout, blocks), "off its place").toEqual([])
    expect.soft(unmeasured(layout, blocks), "without a measured place").toEqual([])
  })

  it("gives a reason for every shift", () => {
    for (const board of Object.keys(layouts)) expect.soft((measured[board] ?? []).filter(({ why }) => !why.trim()), board).toEqual([])
  })

  const nucleo = layouts["nucleo-f429zi"]
  const changed = (ref: string, patch: Partial<Placement>): BoardLayout =>
    ({ ...nucleo, parts: nucleo.parts.map(p => p.ref === ref ? { ...p, ...patch } as Placement : p) })

  it("notices a displaced, a turned, a lost and an unmeasured part", () => {
    const blocks = measured["nucleo-f429zi"], { x, y } = nucleo.parts.find(p => p.ref === "C31")!
    expect(misplaced(changed("C31", { y: y + .5 }), blocks)).toEqual([expect.stringContaining("C31 is ")])
    expect(misplaced(changed("C31", { angle: 45 }), blocks)).toEqual([expect.stringContaining("C31 is turned by ")])
    expect(misplaced({ ...nucleo, parts: nucleo.parts.filter(p => p.ref !== "C31") }, blocks)).toEqual(["C31 is not on the board"])
    expect(unmeasured({ ...nucleo, parts: [...nucleo.parts, { kind: "ChipCapacitor", ref: "C99", x, y, width: 1, height: .5 }] }, blocks)).toEqual(["C99"])
  })
})

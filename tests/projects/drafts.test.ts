import { describe, expect, it } from "vitest"
import type { SourceFile } from "emul-shared/source"
import { join, split } from "@/collab/cells"
import { draftOpened, startedFrom } from "@/project/drafts"
import { normalizeDrafts } from "@/project/files"
import { startersFor } from "@/project/starters"
import { edited, startingWith, undone } from "@/schematic/history"
import type { PlacedObject, Schematic } from "@/schematic/types"

const starters = startersFor("stm32f429zi")
const of = (id: string) => starters.find((s) => s.id === id)!.files
const typed = (files: SourceFile[], text: string) => files.map((f, i) => (i === files.length - 1 ? { ...f, content: f.content + text } : f))
const kept = (code: Pick<PlacedObject, "drafts">) => Object.values(code.drafts ?? {}).map((d) => d.files)

describe("another language keeps the code of the one before", () => {
  const mine = typed(of("c/blink"), "/* mine */")

  it("sets edited code aside and gives it back as it was", () => {
    const inRust = startedFrom({ project: mine }, starters, of("rust/blink"), 1, "a")
    expect(inRust.project).toEqual(of("rust/blink"))
    expect(kept(inRust)).toEqual([mine])
    const back = draftOpened(inRust, starters, "a", 2, "b")!
    expect(back.project).toEqual(mine)
    expect(kept(back)).toEqual([])
  })

  it("keeps both sides when both were edited, however often they are switched", () => {
    const rust = typed(of("rust/blink"), "// mine")
    const first = startedFrom({ project: mine }, starters, of("rust/blink"), 1, "a")
    const second = draftOpened({ ...first, project: rust }, starters, "a", 2, "b")!
    expect([second.project, kept(second)]).toEqual([mine, [rust]])
    const third = startedFrom(second, starters, of("cpp/blink"), 3, "c")
    expect(kept(third)).toEqual([rust, mine])
  })

  it("keeps no untouched starting program, no empty project and no second copy", () => {
    expect(kept(startedFrom({ project: of("c/blink") }, starters, of("rust/blink"), 1, "a"))).toEqual([])
    expect(kept(startedFrom({ project: [{ path: "main.c", content: " \n" }] }, starters, of("rust/blink"), 1, "a"))).toEqual([])
    const drafts = { a: { at: 1, files: mine } }
    expect(startedFrom({ project: mine, drafts }, starters, of("rust/blink"), 2, "b").drafts).toEqual(drafts)
  })

  it("comes through a saved file, a shared room and undo", () => {
    const board: PlacedObject = { id: "u", def: "nucleo-f429zi", x: 0, y: 0, props: {}, project: mine }
    const before: Schematic = { objects: [board], wires: [], parts: {} }
    const after: Schematic = { ...before, objects: [{ ...board, ...startedFrom(board, starters, of("rust/blink"), 1, "a") }] }
    expect(normalizeDrafts(JSON.parse(JSON.stringify(after.objects[0]!.drafts)))).toEqual(after.objects[0]!.drafts)
    expect(join(split(after)).objects[0]).toEqual(after.objects[0])
    const back = undone(edited(startingWith(before), after, { slice: "project", key: "u" })).present.objects[0]!
    expect([back.project, kept(back)]).toEqual([mine, []])
  })
})

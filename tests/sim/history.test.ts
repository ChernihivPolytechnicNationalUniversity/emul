import { describe, expect, it } from "vitest"
import { DEFAULT_NETWORK, without } from "@/net/doc"
import { edited, followed, moduleEdit, partEdit, projectEdit, redone, startingWith, undone, unrecorded, type History, type SinceThen } from "@/schematic/history"
import type { PlacedObject, Schematic } from "@/schematic/types"

const board = (id: string, extra: Partial<PlacedObject> = {}): PlacedObject => ({ id, def: "nodemcu-devkit", x: 0, y: 0, ...extra })
const doc = (extra: Partial<Schematic> = {}): Schematic => ({ objects: [board("a", { project: [{ path: "main.ino", content: "" }] })], wires: [], parts: {}, ...extra }) as Schematic
const file = (content: string) => [{ path: "main.ino", content }]
const typed = (h: History, content: string, at: number) => {
  const edit = projectEdit(h.present.objects[0]!, file(content), at)
  return edit && edit !== "same" ? edited(h, { ...h.present, objects: h.present.objects.map((o) => ({ ...o, project: file(content) })) }, edit) : h
}
const code = (h: History) => h.present.objects[0]?.project?.[0]?.content

describe("one history for everything", () => {
  it("keeps a peer's edit between two local typing bursts through undo and redo", () => {
    const origin = {}
    const peer: SinceThen = {
      in: (d) => ({ ...d, objects: d.objects.map((o) => ({ ...o, x: 24 })) }),
      and: (later) => later,
    }
    const local = typed(startingWith(doc()), "a", 0)
    const shared = followed(local, ({ doc }) => ({ doc: peer.in(doc), origin, since: peer }))
    const both = typed(shared, "ab", 100)
    const once = undone(both)
    const twice = undone(once)
    expect([code(once), code(twice), code(redone(redone(twice)))]).toEqual(["a", "", "ab"])
    expect(twice.origin).toBe(origin)
    expect(twice.present.objects[0].x).toBe(24)
  })
  it("steps back through the bench, the network, a knob and the code in the order they were changed", () => {
    let h = startingWith(doc())
    h = edited(h, { ...h.present, objects: [...h.present.objects, board("b")] })
    h = edited(h, { ...h.present, network: without(DEFAULT_NETWORK, DEFAULT_NETWORK.devices[0]!.id) }, { slice: "network" })
    h = edited(h, { ...h.present, parts: { "a:sw": { on: true } } }, partEdit("a:sw", { on: true }, 0)!)
    h = typed(h, "int x;", 0)
    const end = h.present
    h = undone(h)
    expect([code(h), h.present.parts["a:sw"]?.on]).toEqual(["", true])
    h = undone(h)
    expect([h.present.parts["a:sw"], h.present.network?.devices.length]).toEqual([undefined, DEFAULT_NETWORK.devices.length - 1])
    h = undone(h)
    expect([h.present.network, h.present.objects.length]).toEqual([undefined, 2])
    h = undone(h)
    expect(h.present.objects.length).toBe(1)
    expect(undone(h)).toBe(h)
    for (let i = 0; i < 4; i++) h = redone(h)
    expect(h.present).toEqual(end)
  })

  it("takes a burst of typing as one step and a pause as the next", () => {
    let h = startingWith(doc())
    for (const [text, at] of [["a", 0], ["ab", 200], ["abc", 900], ["abcd", 5000]] as const) h = typed(h, text, at)
    h = undone(h)
    expect(code(h)).toBe("abc")
    h = undone(h)
    expect(code(h)).toBe("")
    expect(code(redone(h))).toBe("abc")
  })

  it("does not add typing after an undo to the step before it", () => {
    let h = startingWith(doc())
    h = typed(typed(h, "a", 0), "ab", 5000)
    h = typed(undone(h), "ax", 5100)
    expect(code(undone(h))).toBe("a")
  })

  it("keeps what changed by itself: a held button, a build", () => {
    expect(partEdit("a:btn", { pressed: true }, 0)).toBeNull()
    const module = { id: "hdl:1", name: "m", files: file("x") }
    expect(moduleEdit(module, { ...module, built: "job" }, 0)).toBeNull()
    let h = startingWith(doc({ library: [module] }))
    h = edited(h, { ...h.present, library: [{ ...module, files: file("y") }] }, moduleEdit(module, { ...module, files: file("y") }, 0)!)
    h = unrecorded(h, { ...h.present, library: [{ ...h.present.library![0]!, built: "job" }] })
    expect(undone(h).present.library).toEqual([{ ...module, built: "job", top: undefined, generics: undefined }])
  })

  it("brings a removed board back with its switches, and a cleared bench with its network", () => {
    let h = startingWith(doc({ parts: { "a:sw": { on: true } }, network: DEFAULT_NETWORK }))
    const start = h.present
    h = undone(edited(h, { ...h.present, objects: [], parts: {} }))
    expect(h.present.parts).toEqual({ "a:sw": { on: true } })
    h = undone(edited(h, { objects: [], wires: [], parts: {} } as unknown as Schematic, { slice: "all" }))
    expect(h.present.network).toBe(start.network)
  })
})

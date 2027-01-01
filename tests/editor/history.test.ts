import { describe, expect, it } from "vitest"
import { DEFAULT_NETWORK, without } from "@/net/doc"
import { edited, followed, moduleEdit, partEdit, projectEdit, redone, startingWith, throughout, undone, unrecorded, type History, type SinceThen } from "@/schematic/history"
import { settingOf } from "@/schematic/part-settings"
import { getDef } from "@/schematic/registry"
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
    const oneCap = {}
    for (const [link, on] of [["a:U5V", false], ["a:VIN", true]] as const) h = edited(h, { ...h.present, parts: { ...h.present.parts, [link]: { on } } }, partEdit(link, { on }, 0, oneCap)!)
    const end = h.present
    h = undone(h)
    expect(h.present.parts, "a jumper cap moves off one pair and onto another in one step").toEqual({ "a:sw": { on: true } })
    h = undone(h)
    expect([code(h), h.present.parts["a:sw"]?.on]).toEqual(["", true])
    h = undone(h)
    expect([h.present.parts["a:sw"], h.present.network?.devices.length]).toEqual([undefined, DEFAULT_NETWORK.devices.length - 1])
    h = undone(h)
    expect([h.present.network, h.present.objects.length]).toEqual([undefined, 2])
    h = undone(h)
    expect(h.present.objects).toHaveLength(1)
    expect(undone(h)).toBe(h)
    for (let i = 0; i < 5; i++) h = redone(h)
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

const charger: PlacedObject = { id: "M1", def: "lx-lcbst", x: 0, y: 0, props: { ref: "M1", vout: "5 V" } }
const chargerBench: Schematic = { objects: [charger, { id: "R1", def: "resistor", x: 480, y: 480, props: { ref: "R1" } }], wires: [], parts: {} }

const withChargerProps = (doc: Schematic, props: Record<string, string>): Schematic => ({ ...doc, objects: doc.objects.map((o) => (o.id === "M1" ? { ...o, props: { ...o.props, ...props } } : o)) })
const turned = (h: History, value: number): History => ({ ...h, present: withChargerProps(h.present, settingOf(getDef("lx-lcbst"), "RV1", { value })!) })
const voltageTyped = (h: History, vout: string) => edited(h, withChargerProps(h.present, { vout }))
const moved = (h: History, x: number) => edited(h, { ...h.present, objects: h.present.objects.map((o) => (o.id === "M1" ? { ...o, x } : o)) })
const chargerIn = (h: History) => h.present.objects.find((o) => o.id === "M1")!
const vout = (h: History) => chargerIn(h).props!.vout
const { vout: twelve } = settingOf(getDef("lx-lcbst"), "RV1", { value: 42 })!

describe("a trimmer turned between edits", () => {
  it("stays where it was turned to when an earlier move is undone, redone and undone again", () => {
    let h = turned(moved(startingWith(chargerBench), 240), 42)
    h = undone(h)
    expect.soft([chargerIn(h).x, vout(h)]).toEqual([0, twelve])
    h = redone(h)
    expect.soft([chargerIn(h).x, vout(h)]).toEqual([240, twelve])
    h = undone(h)
    expect.soft([chargerIn(h).x, vout(h)]).toEqual([0, twelve])
  })

  it("stays through every step of a longer history, whichever way it is walked", () => {
    let h = turned(moved(moved(moved(startingWith(chargerBench), 24), 48), 72), 42)
    for (const step of [undone, undone, redone, undone, undone, redone, redone, redone]) {
      h = step(h)
      expect.soft(vout(h), `${step.name}`).toBe(twelve)
    }
    expect(chargerIn(h).x).toBe(72)
  })

  it("turned after an undo, stays when the undone move is made again", () => {
    const h = redone(turned(undone(moved(startingWith(chargerBench), 240)), 42))
    expect([chargerIn(h).x, vout(h)]).toEqual([240, twelve])
  })

  it("is not an edit of its own", () => {
    const h = turned(startingWith(chargerBench), 42)
    expect(undone(h)).toBe(h)
  })

  it("a voltage typed in the inspector is undone and redone, back to what the trimmer had set before it", () => {
    let h = voltageTyped(turned(startingWith(chargerBench), 42), "9 V")
    h = undone(h)
    expect.soft(vout(h)).toBe(twelve)
    h = redone(h)
    expect.soft(vout(h)).toBe("9 V")
  })

  it("a voltage typed before a move is still undone after the trimmer was turned", () => {
    const h = undone(turned(moved(voltageTyped(startingWith(chargerBench), "9 V"), 240), 42))
    expect.soft(vout(h)).toBe(twelve)
    expect.soft(vout(undone(h))).toBe("5 V")
  })

  it("a module that was deleted comes back as it was set", () => {
    const h = edited(turned(moved(startingWith(chargerBench), 240), 42), { ...chargerBench, objects: [chargerBench.objects[1]] })
    expect.soft(vout(undone(h))).toBe(twelve)
    expect.soft(vout(undone(undone(h)))).toBe(twelve)
  })
})

describe("a value replaced throughout the history", () => {
  const swapped = (h: History) => throughout(h, (doc) => ({ ...doc, objects: doc.objects.map((o) => (o.id === "M1" ? { ...o, props: { ...o.props, firmwareData: "with debug" } } : o)) }))
  const image = (h: History) => chargerIn(h).props!.firmwareData

  it("is there after every undo and redo, is not an edit, and leaves the other changes", () => {
    let h = swapped(undone(moved(moved(startingWith(chargerBench), 240), 480)))
    expect.soft([h.past.length, h.future.length]).toEqual([1, 1])
    expect.soft([chargerIn(h).x, image(h)]).toEqual([240, "with debug"])
    expect.soft([chargerIn(undone(h)).x, image(undone(h))]).toEqual([0, "with debug"])
    h = redone(h)
    expect.soft([chargerIn(h).x, image(h)]).toEqual([480, "with debug"])
  })
})

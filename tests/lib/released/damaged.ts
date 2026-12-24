import type { SchematicCode } from "./code"
import type { Saved } from "./documents"
import type { Finding } from "./findings"
import type { Random } from "./random"

type Loose = Record<string, unknown>
type Text = { objects: Loose[]; wires: Loose[]; parts: Record<string, unknown> } & Loose

const partsIn = ({ objects }: Text): Loose[] => (objects.length ? objects : [{}])

const DAMAGE: Record<string, (doc: Text, random: Random) => void> = {
  "no parts": (doc) => void delete (doc as Loose).parts,
  "no wires": (doc) => void delete (doc as Loose).wires,
  "no objects": (doc) => void delete (doc as Loose).objects,
  "objects is null": (doc) => void Object.assign(doc, { objects: null }),
  "wires is null": (doc) => void Object.assign(doc, { wires: null }),
  "nothing in it": (doc) => void Object.assign(doc, { objects: [], wires: [], parts: {} }),
  "wires alone": (doc) => void Object.assign(doc, { objects: [] }),
  "version as text": (doc) => void Object.assign(doc, { version: String(doc.version) }),
  "a fraction for a version": (doc) => void Object.assign(doc, { version: 5.5 }),
  "version 0": (doc) => void Object.assign(doc, { version: 0 }),
  "an unknown part": (doc, { pick }) => void Object.assign(pick(partsIn(doc)), { def: "no-such-part" }),
  "an unknown part on wires": (doc) => doc.objects.forEach((o, i) => i % 2 && Object.assign(o, { def: "gone-part" })),
  "a part without a place": (doc, { pick }) => void delete pick(partsIn(doc)).x,
  "a place that is null": (doc, { pick }) => void Object.assign(pick(partsIn(doc)), { y: null }),
  "a place as text": (doc, { pick }) => void Object.assign(pick(partsIn(doc)), { x: "240" }),
  "a place very far away": (doc, { pick }) => void Object.assign(pick(partsIn(doc)), { x: 24e4 }),
  "a turn of 37 degrees": (doc, { pick }) => void Object.assign(pick(partsIn(doc)), { rotation: 37 }),
  "two parts with one id": (doc, { pick }) => void Object.assign(pick(partsIn(doc)), { id: partsIn(doc)[0].id }),
  "a part twice": (doc, { pick }) => void doc.objects.push({ ...pick(partsIn(doc)) }),
  "props that are null": (doc) => doc.objects.forEach((o) => Object.assign(o, { props: null })),
  "props that are numbers": (doc) => doc.objects.forEach((o) => Object.assign(o, { props: { ref: 7, value: { a: 1 } } })),
  "a part that is null": (doc) => void (doc.objects as unknown[]).push(null),
  "a wire that is null": (doc) => void (doc.wires as unknown[]).push(null),
  "a wire without an end": (doc) => void (doc.wires[0] && delete doc.wires[0].b),
  "a wire of no length": (doc) => void (doc.wires[0]?.a && doc.wires.push({ id: "still", a: doc.wires[0].a, b: doc.wires[0].a })),
  "wires with one id": (doc) => doc.wires.forEach((w) => Object.assign(w, { id: "same" })),
  "a wire off the grid": (doc) => void (doc.wires[0]?.a && Object.assign(doc.wires[0], { a: { x: 7.3, y: 11.9 } })),
  "a colour that is not there": (doc) => doc.wires.forEach((w) => Object.assign(w, { color: "chartreuse" })),
  "states of parts that are gone": (doc) => void Object.assign(doc.parts, { "gone:S1": { on: true }, broken: null }),
  "a state that is null": (doc) => doc.objects.forEach((o) => Object.assign(doc.parts, { [`${o.id}:JMP5_A5`]: null, [`${o.id}:SW1`]: 3 })),
  "a broken library": (doc) => void Object.assign(doc, { library: [{ id: "hdl:x" }, null] }),
}

export const damages = Object.keys(DAMAGE)

export function damaged(saved: Saved, damage: string, random: Random): string {
  const doc = JSON.parse(JSON.stringify(saved)) as Text
  DAMAGE[damage](doc, random)
  return JSON.stringify(doc)
}

type Opened = { said: "opened"; ids: string[]; wires: number; parts: number } | { said: "refused" } | { said: "threw"; error: string }

async function opening(code: SchematicCode, text: string): Promise<Opened> {
  try {
    const read = (await code.parseProject(text)) as { doc: Saved } | null
    return read ? { said: "opened", ids: read.doc.objects.map((o) => o?.id), wires: read.doc.wires.length, parts: Object.keys(read.doc.parts ?? {}).length } : { said: "refused" }
  } catch (error) {
    return { said: "threw", error: String((error as Error).stack).split("\n").slice(0, 3).join(" | ") }
  }
}

export async function checkDamaged(released: SchematicCode, current: SchematicCode, text: string): Promise<Finding[]> {
  const [was, is] = [await opening(released, text), await opening(current, text)]
  if (was.said !== "opened") return []
  if (is.said !== "opened") return [{ property: "damaged document no longer opens", detail: is.said === "threw" ? is.error : "refused" }]
  const found: Finding[] = []
  if (was.ids.join() !== is.ids.join()) found.push({ property: "damaged document loses parts", detail: `${was.ids.length} -> ${is.ids.length}` })
  if (was.wires && !is.wires) found.push({ property: "damaged document loses its wires", detail: `${was.wires} -> 0` })
  if (is.parts < was.parts) found.push({ property: "damaged document loses states", detail: `${was.parts} -> ${is.parts}` })
  return found
}

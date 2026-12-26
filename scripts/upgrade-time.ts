import type { PlacedObject, Schematic } from "@/schematic/types"
import { currentCode, releasedCode, type SchematicCode } from "../tests/lib/released/code"
import type { Saved } from "../tests/lib/released/documents"
import { generated } from "../tests/lib/released/documents"
import { copy } from "../tests/lib/released/findings"
import { savedByReleases } from "../tests/lib/released/recorded"

const [released, current] = [await releasedCode(), await currentCode()]
const APART = 200 * current.GRID

function tiled(doc: Schematic, copies: number): Saved {
  const at = (i: number) => ({ x: (i % 8) * APART, y: Math.floor(i / 8) * APART })
  const named = (id: string, i: number) => `${id}#${i}`
  const indices = Array.from({ length: copies }, (_, i) => i)
  return copy({
    version: 5,
    objects: indices.flatMap((i) => doc.objects.map((o) => ({ ...o, id: named(o.id, i), x: o.x + at(i).x, y: o.y + at(i).y }))),
    wires: indices.flatMap((i) => doc.wires.map((w) => ({ ...w, id: named(w.id, i), a: { x: w.a.x + at(i).x, y: w.a.y + at(i).y }, b: { x: w.b.x + at(i).x, y: w.b.y + at(i).y } }))),
    parts: Object.fromEntries(indices.flatMap((i) => Object.entries(doc.parts).map(([key, state]) => [key.replace(":", `#${i}:`), state]))),
  }) as Saved
}

function chain(length: number): Saved {
  const board: PlacedObject = { id: "U1", def: "arduino-nano", x: 0, y: 0, props: { ref: "U1" } }
  const objects = [board]
  let end = released.pinsOf([board]).find((p) => p.key === "U1:J1-1")!.at
  for (let i = 0; i < length; i++) {
    const part: PlacedObject = { id: `R${i}`, def: "resistor", x: 0, y: 0, props: { ref: `R${i}` } }
    const [first, second] = released.pinsOf([part]).map((p) => p.at)
    objects.push({ ...part, x: end.x - first.x, y: end.y - first.y })
    end = { x: end.x + second.x - first.x, y: end.y + second.y - first.y }
  }
  return copy({ version: 5, objects, wires: [], parts: {} }) as Saved
}

function timeOf(code: SchematicCode, saved: Saved): number {
  const input = copy(saved)
  const started = performance.now()
  code.upgraded(input)
  return Math.round(performance.now() - started)
}

const examples = savedByReleases("examples.json.br").filter(({ saved }) => saved.version === 5)
const example = (name: string) => examples.findLast((e) => e.name === name)!.saved as unknown as Schematic
const row = (name: string, saved: Saved) => console.log(`${name.padEnd(28)} ${String(saved.objects.length).padStart(5)} parts ${String(saved.wires.length).padStart(5)} wires   released ${String(timeOf(released, saved)).padStart(6)} ms   now ${String(timeOf(current, saved)).padStart(6)} ms`)

timeOf(current, tiled(example("nucleo-blink"), 2))
timeOf(released, tiled(example("nucleo-blink"), 2))
for (const name of ["nucleo-spi", "open746-lcd", "metronome"]) for (const copies of [1, 2, 4, 8, 16]) row(`${name} × ${copies}`, tiled(example(name), copies))
for (const length of [100, 200, 400, 800]) row(`${length} parts in a chain`, chain(length))
for (const seed of [0, 1, 2, 3]) row(`large, seed ${seed}`, generated(released, seed, "large").saved)

import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { parseProject } from "@/project/project-store"
import { SCHEMATIC_VERSION, versionOf } from "@/schematic/migrate"
import { wirePins } from "@/schematic/migrate-wires"
import { partKey, pinKey, type Schematic } from "@/schematic/types"
import { pinPartition, wireNets } from "@/schematic/wires/graph"
import { SimLoop } from "@/sim/loop"

const DATA = join(import.meta.dirname, "..", "data", "before-the-dc-jack")
const load = async (file: string) => (await parseProject(readFileSync(join(DATA, file), "utf8")))!

function rail(doc: Schematic, board: string, pin: string) {
  const b = doc.objects.find((o) => o.def === board)!
  const loop = new SimLoop()
  loop.setDoc(doc)
  loop.setParts(doc.parts)
  loop.setRunning(true)
  for (let t = 0; t <= 200; t += 20) loop.advance(t)
  return loop.snapshot()!.pinVoltage[pinKey(b.id, pin)] ?? 0
}

describe("a project saved before the DC jack: the plug takes the jack pin's place", () => {
  for (const [file, board, volts, pin, want] of [
    ["uno-jack-wired.json", "arduino-uno", "12 V", "POWER-5", 5],
    ["open746-5vdc-wired.json", "open746i-c", "5 V", "P23-1", 3.3],
  ] as const) {
    it(`${board}: plugged in at the supply's ${volts}, said so, and still powered`, async () => {
      const saved = JSON.parse(readFileSync(join(DATA, file), "utf8"))
      expect(versionOf(saved)).toBeLessThan(SCHEMATIC_VERSION)
      const { doc, notes } = await load(file)
      const b = doc.objects.find((o) => o.def === board)!
      expect(doc.parts[partKey(b.id, "DC")]).toEqual({ on: true })
      expect(b.props?.dcVolts).toBe(volts)
      expect(notes).toHaveLength(1)
      expect(notes[0]).toContain(volts)
      expect(rail(doc, board, pin)).toBeCloseTo(want, 1)
    })
  }
})

describe("a project saved before the USB connectors: wires on the moved VCP pins still reach them", () => {
  it("every VCP-TX and VCP-RX of the Nano, the Uno and the Nucleo is on its terminal's net, and nothing else joined", async () => {
    const { doc, notes } = await load("vcp-wired.json")
    expect(notes).toEqual([])
    const def = new Map(doc.objects.map((o) => [o.id, o.def]))
    const named = (key: string) => `${def.get(key.split(":")[0])}:${key.split(":")[1]}`
    const nets = pinPartition(wireNets(doc.wires, wirePins(doc.objects))).map((n) => n.map(named).sort())
    expect(nets.sort()).toEqual(
      ["arduino-nano", "arduino-uno", "nucleo-f429zi"]
        .flatMap((b) => [[`${b}:VCP-RX`, "serial-terminal:TX"], [`${b}:VCP-TX`, "serial-terminal:RX"]])
        .sort(),
    )
  })
})

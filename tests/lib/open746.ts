import { assert, vi } from "vitest"
import { parseElf } from "@/mcu/elf"
import { builder, connect, connections } from "@/schematic/builder"
import { lab1Board } from "@/schematic/examples"
import { GRID } from "@/schematic/geometry"
import { partKey, type PartState, type PlacedObject } from "@/schematic/types"
import { SimLoop, type Snapshot } from "@/sim/loop"
import { buffer, example } from "./firmware"

const JUMPERS = ["JMP2_1", "JMP2_2", "JMP2_3", "JMP2_4", "JMP3_1", "JMP3_2", "JMP3_3", "JMP3_4", "JMP4_1", "JMP4_2", "JMP4_3", "JMP4_4", "JMP4_5", "JMP5_A4", "JMP5_A5", "JMP6", "OTG_VBUS", "OTG_PWR", "OTG_FLG"]

/** Every jumper of the Open746I-C open but those in `keep`, so nothing on the board hangs on a pad. */
export const openJumpers = (keep: string[] = []): Record<string, PartState> => Object.fromEntries(JUMPERS.filter((j) => !keep.includes(j)).map((j) => [j, { on: false }]))

/** An Open746I-C running an image of firmware/examples, with what `wire` adds around it. */
export function open746(elf: string, wire: (u: PlacedObject, b: ReturnType<typeof builder>) => void = () => {}, states: Record<string, PartState> = {}) {
  const image = example(elf)
  const doc = lab1Board.build(GRID)
  const u = doc.objects.find((o) => o.def === "open746i-c")!
  u.props = { ...u.props, firmware: elf, firmwareData: image.toString("base64") }
  const added = builder(GRID)
  wire(u, added)
  doc.objects.push(...added.doc.objects)
  connect(doc, ...connections(added.doc))
  const loop = new SimLoop()
  loop.setDoc(doc)
  /** The board's parts by name, over the drawing's own; what is not named goes back to it. */
  const setParts = (parts: Record<string, PartState>) => loop.setParts({ ...doc.parts, ...Object.fromEntries(Object.entries(parts).map(([part, state]) => [partKey(u.id, part), state])) })
  setParts(states)
  loop.setRunning(true)
  let clock = 0
  loop.advance(clock)
  return {
    doc,
    u,
    loop,
    setParts,
    started: () => vi.waitUntil(() => !loop.booting, { interval: 10, timeout: 60_000 }),
    /** Advance by `ms`, at most `step` of them at once. */
    run(ms: number, step = 1, each?: (snap: Snapshot) => void) {
      for (const end = clock + ms; clock < end; ) {
        loop.advance((clock = Math.min(end, clock + step)))
        each?.(loop.snapshot()!)
      }
      return loop.snapshot()!
    },
    address(name: string) {
      const symbol = parseElf(buffer(image)).symbols.find((s) => s.name === name)
      assert(symbol, `${elf} has ${name}`)
      return symbol.value
    },
    async words(addr: number, count: number) {
      const { bytes } = (await loop.inspect(u.id, { ranges: [{ addr, size: 4 * count }] }))!.memory[0]
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
      return Array.from({ length: count }, (_, i) => view.getUint32(4 * i, true))
    },
    write: (words: [addr: number, value: number][]) => loop.inspect(u.id, { write: words.map(([addr, value]) => ({ kind: "memory", addr, bytes: new Uint8Array(new Uint32Array([value >>> 0]).buffer) })) }),
  }
}

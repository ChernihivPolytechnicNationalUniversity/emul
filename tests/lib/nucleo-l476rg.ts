import { LogicStore } from "@/components/logic/logic-store"
import { partKey, pinKey, type PlacedObject, type Schematic } from "@/schematic/types"
import { SimLoop } from "@/sim/loop"

const POWER_UP = 0.001

export function nucleoL476(doc: Schematic, board: PlacedObject, elf: Buffer, probes: Record<string, string> = {}) {
  board.props = { ...board.props, firmware: "firmware.elf", firmwareData: elf.toString("base64") }
  const loop = new SimLoop()
  loop.setDoc(doc)
  loop.setParts(doc.parts)
  loop.setProbes(Object.entries(probes).map(([id, pin]) => ({ id, a: pinKey(board.id, pin), b: null })))
  loop.setLogic(true)
  loop.setRunning(true)
  const port = `${board.id}:VCP-RX`
  const logic = new LogicStore()
  let clock = 0
  let until = 0
  let printed = ""
  const run = (seconds: number) => {
    until += seconds
    while ((loop.snapshot()?.time ?? 0) < until) {
      loop.advance((clock += 1))
      const seen = loop.snapshot()!
      if (seen.logic) logic.push(seen.logic, seen.traceProbes)
      for (const chunk of seen.serial[port] ?? []) if (chunk.kind === "rx") printed += new TextDecoder().decode(Uint8Array.from(chunk.bytes))
    }
  }
  run(POWER_UP)
  loop.setPortLines(port, { open: true, dtr: true, rts: true })
  const snapshot = () => loop.snapshot()!
  const lit = (led: string) => snapshot().parts[partKey(board.id, led)]?.on
  const press = (held = 0.15, released = 0.25) => {
    loop.setParts({ [partKey(board.id, "B1")]: { pressed: true } })
    run(held)
    loop.setParts({ [partKey(board.id, "B1")]: { pressed: false } })
    run(released)
  }
  const edges = (probe: string) => logic.edges(probe)!
  const pulses = (probe: string) => {
    const { times, levels, count } = edges(probe)
    const rises = [...levels].flatMap((level, i) => (level && i + 1 < count ? [i] : []))
    return rises.slice(0, -1).map((rise, k) => ({ high: times[rise + 1]! - times[rise]!, low: times[rises[k + 1]!]! - times[rise + 1]!, period: times[rises[k + 1]!]! - times[rise]! }))
  }
  return { run, snapshot, mcu: () => snapshot().mcus[board.id]!, lines: () => printed.split("\r\n"), lit, press, edges, pulses }
}
